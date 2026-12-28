import type { IncomingMessage, ServerResponse } from 'node:http';
import { ITEM_OF_UI } from '../../viewer/src/armoryState';
import { parseJson, readBody } from './accountHttp';
import { FIRST_RELEASE_MAPS, type LobbyPlayer } from './lobby';
import { clientAddress } from '../../match/src/server';
import { originGate } from './originGate';
import type { LoadoutProfile, LoadoutSide, LoadoutStore } from './loadoutStore';
import { StoreError } from './serviceStore';

/**
 * SVC-24's endpoint (OT.R36, the owner: "loadouts saved server side"; web research 167): the ARMORY's records on the
 * account, beside SVC-06's `/lobby/*` and mounted with it (`createServices`), so the match server's door holds it to the
 * same HTTP flood limits (`limits.ts`: the per-address request rate, the declared body's bound).
 *
 * The original uploads and downloads the whole `WeapProfile_<accountId>.dat` through the Medius file service
 * (`CharacterProfile` modes 3 / 4 and 5 / 6, `FUN_0033eb70`, `FUN_0033e7f0`, `FUN_0033ea10`, `FUN_0033e850`; research
 * 204 §2). Under OT.R27 the transport is ours (`LOADOUT_HTTP_ADAPTATION`): a `GET` answers every record of the
 * bearer's account, a `PUT` keeps one side's record of one mission; the records and what the screens do with them are
 * the original's. The account is the session's (`identify`, `lobbyHttp.ts`'s contract), never a field of the body.
 *
 * | method | body | answer |
 * |---|---|---|
 * | `GET /lobby/loadout` | none | `{ loadouts: LoadoutRecord[] }` |
 * | `PUT /lobby/loadout` | `{ mission, side, profile: { charSet, items[5], valid } }` | `{ status: 0 }`; 400 a record refused, 409 the table full, 413 past the bound, 429 past the account's write allowance, 503 the store closed or locked |
 *
 * **Never trust the page**: a record is kept only when the mission is a map this server offers, the side is the SEALs or
 * the terrorists (`FUN_002fb470` refuses a spectator, its side 2, D:L198763), `MpCharSet` is one of that side's four
 * (1-4 SEAL, 5-8 terrorist) and every item is a UI index the game's table lists (`FUN_003d3230` D:L325704-325934,
 * `ITEM_OF_UI`) -- the client's revalidation's first test (`readProfile`). Whether the map admits an item to the side
 * (its `Enable_` valve, the slot's rules) is the room's test at the launch (`Room.storedProfile`), as the original's
 * `EquipCharacterProfileSeal/Merc` re-choose each item on the map.
 */
export const LOADOUT_PATH = '/lobby/loadout';

/**
 * LOADOUT_HTTP_ADAPTATION (OT.R27): the Medius file service's create, upload and download of the whole profile file
 * become a bearer-authenticated `GET` (every record) and `PUT` (one side of one mission) on the account. A browser
 * adaptation of the transport; the record is the original's.
 */
export const LOADOUT_HTTP_ADAPTATION = 'GET every record, PUT one side of one mission, with the bearer' as const;

/**
 * The `PUT` body's bound (OT.R26: harden the online infrastructure, decisions at their defaults): a record is 0x24 bytes
 * in the original (`FUN_002fb610`); its JSON is under 120. A server policy.
 */
export const LOADOUT_BODY_MAX_BYTES = 256;

/**
 * NET-STORE (OT.R26: harden now; research 223 §5): the writes one account may make in a row before its `PUT`s are refused
 * 429. The
 * page's own stores come one per `StoringLoadout` (`SaveCharacterProfile`'s modes 3 and 4) and mode 7's that follows a
 * default -- a few in a row at most. A server policy with no original (the console's uploads went to Sony's file
 * service, whose limits are unobservable); a stand-in, listed in research 223 §5.
 */
export const LOADOUT_PUT_BURST_PLACEHOLDER = 4;
/** NET-STORE: once the burst is spent, one write an account each this many ms (the brief's "one per 2-5 s"). A stand-in. */
export const LOADOUT_PUT_INTERVAL_MS_PLACEHOLDER = 3000;

/**
 * The per-account write allowance: a bucket of `burst` writes, one back each `interval` ms (whole ms, no float drift). An
 * account whose bucket is full again is forgotten, at most once an interval, so the map holds only the accounts writing now.
 */
class WriteAllowance {
  private readonly buckets = new Map<number, { tokens: number; at: number }>();
  private lastSweep = -Infinity;

  constructor(private readonly burst: number, private readonly interval: number, private readonly now: () => number) {}

  take(accountId: number): boolean {
    const now = this.now();
    if (now - this.lastSweep >= this.interval) {
      for (const [k, b] of this.buckets) if (b.tokens + (now - b.at) / this.interval >= this.burst) this.buckets.delete(k);
      this.lastSweep = now;
    }
    const b = this.buckets.get(accountId) ?? { tokens: this.burst, at: now };
    b.tokens = Math.min(this.burst, b.tokens + (now - b.at) / this.interval);
    b.at = now;
    this.buckets.set(accountId, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
}

export interface LoadoutHttpOptions {
  allowedOrigins: readonly string[];
  log: (entry: Record<string, unknown>) => void;
  trustProxy?: boolean;
  /** The account a request is made for, from its server-side session (`bearerIdentify`); null: 401; a throw: 500. */
  identify: (req: IncomingMessage) => LobbyPlayer | null;
  /** The map stems this server offers (`MAPS`; empty: every first-release map, as `RoomService.offersLevel`): a record names one of them. */
  maps: readonly string[];
  /** NB-7's served rule: the lobby's own narrowing (`RoomServiceOptions.offered`): a record's mission is one of the four in it (OT.R58); absent, `maps`'s. */
  offered?: () => readonly string[];
  /** BAM.R4: same opt-in map scope as CREATE GAME, still bounded by played maps. */
  allCreateGameMaps?: boolean;
  /** The clock of the per-account write allowance, ms (tests set it; default `performance.now`). */
  now?: () => number;
}

/** A `PUT` body as kept, or null when any part of it is refused (the rules above). */
export function checkLoadout(body: unknown, maps: readonly string[], offered?: () => readonly string[], allCreateGameMaps = false): { mission: string; side: LoadoutSide; profile: LoadoutProfile } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const mission = typeof b['mission'] === 'string' ? b['mission'].toUpperCase() : null;
  // The lobby's own offer (`RoomService.offersLevel`): a first-release map on every host (OT.R58), and MAPS's when it
  // names any (unset: all); with the served rule's `offered` (NB-7; central's on every start) one the server plays.
  if (mission === null || !/^MP\d{1,2}$/.test(mission) || (!allCreateGameMaps && !(FIRST_RELEASE_MAPS as readonly string[]).includes(mission))) return null;
  if (offered ? !offered().some((m) => m.toUpperCase() === mission)
    : maps.length > 0 && !maps.some((m) => m.toUpperCase() === mission)) return null;
  const side = b['side'];
  if (side !== 'seal' && side !== 'terrorist') return null;
  const p = b['profile'] as Partial<LoadoutProfile> | null;
  if (typeof p !== 'object' || p === null || typeof p.valid !== 'boolean' || !Number.isInteger(p.charSet)) return null;
  const first = side === 'seal' ? 1 : 5;
  if (p.charSet! < first || p.charSet! > first + 3) return null;
  if (!Array.isArray(p.items) || p.items.length !== 5 || !p.items.every((i) => Number.isInteger(i) && ITEM_OF_UI.has(i))) return null;
  return { mission, side, profile: { charSet: p.charSet!, items: [...p.items] as LoadoutProfile['items'], valid: p.valid } };
}

/** The handler a `MatchServer`'s `http` list takes: true when the path is its own. */
export function loadoutHandler(store: LoadoutStore, opts: LoadoutHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(opts.allowedOrigins);
  const writes = new WriteAllowance(LOADOUT_PUT_BURST_PLACEHOLDER, LOADOUT_PUT_INTERVAL_MS_PLACEHOLDER, opts.now ?? (() => performance.now()));
  return (req, res) => {
    if ((req.url ?? '').split('?')[0] !== LOADOUT_PATH) return false;
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy ?? false);
    const method = req.method ?? '';
    const line = (http: number): void => { opts.log({ level: 'info', msg: 'loadout', method, http, address }); };
    // MU-S2: the shared origin decision -- an allowed Origin, or the page's own same-origin GET (`originGate.ts`).
    const cors = originGate(req, allowed);
    if (cors === null) {
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      req.resume();
      line(403);
      return true;
    }
    const reply = (http: number, body: unknown = null): void => {
      res.writeHead(http, body === null ? cors : { ...cors, 'content-type': 'application/json' });
      res.end(body === null ? undefined : JSON.stringify(body));
      line(http);
    };
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET, PUT', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '600' });
      res.end();
      return true;
    }
    if (method !== 'GET' && method !== 'PUT') { req.resume(); reply(405); return true; }
    if (Number(req.headers['content-length'] ?? 0) > LOADOUT_BODY_MAX_BYTES) { req.resume(); reply(413); return true; }
    let player: LobbyPlayer | null;
    try {
      player = opts.identify(req);
    } catch (e: unknown) {
      req.resume();
      reply(500);
      opts.log({ level: 'error', msg: 'loadout', error: e instanceof Error ? e.name : 'unknown' });
      return true;
    }
    if (!player) { req.resume(); reply(401); return true; }
    const who = player;
    if (method === 'GET') { req.resume(); reply(200, { loadouts: store.loadouts(who.accountId) }); return true; }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) { req.resume(); reply(415); return true; }
    void readBody(req).then((raw) => {
      if (raw === null || Buffer.byteLength(raw, 'utf8') > LOADOUT_BODY_MAX_BYTES) { reply(413); return; }
      const r = checkLoadout(raw.trimStart().startsWith('[') ? null : parseJson(raw), opts.maps, opts.offered, opts.allCreateGameMaps === true);
      if (!r) { reply(400); return; }
      // The account's write allowance, taken only by a record that would be written (a refused one never reaches the
      // store). Past it, 429 with no body: the page's save fails silently (LOADOUT_SAVE_FAILURE_SILENT_READING); the page
      // keeps every refused record (`ArmoryProfileCommands`' dirty set) and sends it again with its next store and at the
      // ARMORY's next entry (research 223 §5.3).
      if (!writes.take(who.accountId)) { reply(429); return; }
      try {
        store.setLoadout(who.accountId, r.mission, r.side, r.profile);
      } catch (e) {
        // LOW-5 round 2 (research 223 s6): 409 is only the table full, which lasts (the page stops resending it); a
        // closed or locked store is 503, temporary (the page keeps the record and sends it again).
        if (e instanceof StoreError && e.code === 'full') { reply(409); return; }
        if (e instanceof StoreError && (e.code === 'state' || e.code === 'busy')) { reply(503); return; }
        throw e;
      }
      reply(200, { status: 0 });
    }).catch((e: unknown) => {
      if (!res.headersSent) reply(500);
      opts.log({ level: 'error', msg: 'loadout', error: e instanceof Error ? e.name : 'unknown' });
    });
    return true;
  };
}
