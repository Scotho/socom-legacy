import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseJson, readBody } from './accountHttp';
import { ALREADY_SEATED } from './bridge';
import { HOST_NAME, type Directory } from './directory';
import type { LobbyPlayer } from './lobby';
import { DEV_DOOR_PORTS, DOOR_ZONE } from './placement';
import { ROOM_KEY, ROOM_TOKEN_LIFETIME_ADAPTATION, ROOM_TOKEN_NAME_MAX, type TicketKeys } from './tickets';

/**
 * SA-7h S4 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R14, SA.R18, SA.R22 (3)-(4)): **the room
 * pass** -- `POST /lobby/room-pass`, a page's seat in a host's **standing room** (the test room's map rooms, `?mp`, run
 * by the hosts' supervisors under `STANDING_MAPS`), on the page's own origin as the lobby's routes are:
 *
 * | request | body | answer |
 * |---|---|---|
 * | the login's bearer | exactly `{ room }` (`MP<n>/classic`) | 200 `{ status: 0, door, token, expiresAt }`: an account's room token (its id and persona name) |
 * | no `Authorization` | exactly `{ room, name }` (the typed name, 1-`ROOM_TOKEN_NAME_MAX` printable ASCII, not blank) | 200 the same, a typed-name guest's token: the name, **no account** |
 *
 * Refused: another page's origin 403 (none given: 403, as the replay grant's), a method but POST 405, no JSON type 415,
 * a body of another shape 400, a bearer of no session 401 (an OT.R55 forge guest's ticket is none here: its guests are the
 * forge's only, FG.R21 -- the page asks again as a typed-name guest), an account in a timeout 403
 * `{ refused: 'timeout' }` (LATER 1684), an account seated elsewhere 409
 * `{ refused: 'already seated' }` (the review's F4: `ALREADY_SEATED`'s meaning -- a host holds its seat in a game or
 * another room, or central seats it in a game, a lobby game or its own map room), no **placeable** host running the room
 * 404 (SA-14 P1's `isPlaceable`: central's release and every expected digest), the room's door one central does not hand
 * out 503 (`roomDoorAccepted`). Of the placeable hosts running it, the host already holding the account in that room (a
 * reconnect; that host not placeable now: 409 as above, nothing recorded), else the room holding the most players (ties
 * by the host's name), so players meet. The token
 * (`TicketKeys.signRoomToken`) names the room's host (the review's F2) and lives `ROOM_TOKEN_LIFETIME_ADAPTATION`; every
 * connect asks a pass first. An account's pass is recorded (`RoomPasses`): a host holds that account's seat in that room
 * only for it (the review's F1, `roomAdmits`). Mounted with the split only.
 *
 * **Product track, an adaptation** (OT.R27: no original had community hosts or a pass); nothing a room does changes.
 */

export const ROOM_PASS_PATH = '/lobby/room-pass';

/**
 * Whether a host's reported standing room door is one central hands a page (SA.R22 (3), as `placement.ts`
 * `doorAccepted` for a game's): exactly `wss://<hostName lower-cased>.play.socom2legacy.com/r/<room>`, or with
 * `devDoors` `ws://127.0.0.1:<5343-5349>/r/<room>`. Nothing else.
 */
export function roomDoorAccepted(door: string, room: string, hostName: string, devDoors: boolean): boolean {
  if (HOST_NAME.test(hostName) && door === `wss://${hostName.toLowerCase()}.${DOOR_ZONE}/r/${room}`) return true;
  return devDoors && DEV_DOOR_PORTS.some((port) => door === `ws://127.0.0.1:${port}/r/${room}`);
}

/**
 * The review's F1, an adaptation: how long after a pass's token expires its hold may still arrive -- the token's check
 * at the hello (its skew, five seconds), the room's seat, then the host's `seatHeld` over its link. Thirty seconds.
 */
export const ROOM_PASS_SEAT_WINDOW_MS_ADAPTATION = 30_000;

/** The review's F1, an adaptation: the passes kept at most (the oldest forgotten past it; each is a few dozen bytes). */
export const ROOM_PASSES_MAX_ADAPTATION = 65_536;

/**
 * SA-7h, the review's F1 (SA-6 F2's rule, binding for standing rooms: a host holds no account central did not seat there):
 * the account passes central issued -- `(account, host, room)` and until when a hold may follow it
 * (`ROOM_TOKEN_LIFETIME_ADAPTATION` + `ROOM_PASS_SEAT_WINDOW_MS_ADAPTATION` from the pass). In memory: **a central restart
 * loses them** -- a standing seat a host still holds then is refused at the host's next hello and its page re-passes on
 * its reconnect (accepted by the seat, 2026-10-19). A typed-name guest's pass holds no seat, so none is kept.
 */
export class RoomPasses {
  private readonly passes = new Map<string, number>();

  /** An account's pass to `room` on `hostId` at `at`. */
  issue(account: number, hostId: string, room: string, at: number): void {
    const key = `${account} ${hostId} ${room}`;
    this.passes.delete(key);
    this.passes.set(key, at + ROOM_TOKEN_LIFETIME_ADAPTATION + ROOM_PASS_SEAT_WINDOW_MS_ADAPTATION);
    if (this.passes.size > ROOM_PASSES_MAX_ADAPTATION) this.sweep(at);
    while (this.passes.size > ROOM_PASSES_MAX_ADAPTATION) this.passes.delete(this.passes.keys().next().value as string);
  }

  /** Whether a pass of `account` to `room` on `hostId` still admits its hold at `at`. */
  admits(account: number, hostId: string, room: string, at: number): boolean {
    const until = this.passes.get(`${account} ${hostId} ${room}`);
    return until !== undefined && at <= until;
  }

  /** The passes kept now (the tests'). */
  size(): number { return this.passes.size; }

  private sweep(at: number): void {
    for (const [key, until] of this.passes) if (until < at) this.passes.delete(key);
  }
}

/**
 * SA-7h (SA.R18; `DirectoryOptions.admitsRoom`; the review's F1): whether a host may hold `account`'s seat in its
 * standing room `room` -- a pass central issued that account to that room on that host, its window still open
 * (`RoomPasses`), or a hold that host already has there (its reconnect: the hold kept in the directory's custody). The
 * directory has already refused a room the host does not report.
 */
export function roomAdmits(directory: Pick<Directory, 'heldBy'>, passes: RoomPasses, now: () => number): (hostId: string, room: string, account: number) => boolean {
  return (hostId, room, account) => {
    const held = directory.heldBy(account);
    if (held && held.hostId === hostId && held.game === room) return true;
    return passes.admits(account, hostId, room, now());
  };
}

export interface RoomPassOptions {
  directory: Pick<Directory, 'placeableHosts' | 'heldBy' | 'drainingHost' | 'tierOf'>;
  keys: Pick<TicketKeys, 'signRoomToken'>;
  /** The review's F1: an account's pass recorded here (`roomAdmits` reads it). */
  passes: RoomPasses;
  /**
   * The review's F4: whether central seats the account elsewhere now -- its own game or map room, or a lobby game
   * (`GameBridge.holdsLocally`, `RoomService.gameOf`); absent, none.
   */
  seatedElsewhere?: (account: number) => boolean;
  /** HS-085: a place kept for the account in a match whose seat is parked, given up for a room somebody runs (`GameBridge.leaveKept`). */
  leaveKept?: (account: number) => void;
  /** LATER 1684: whether the account is in a timeout now (`EntryRules.playRefused`): it gets no pass (403). Absent, none is. */
  timedOut?: (account: number) => boolean;
  /** The bearer's session (the lobby's `bearerIdentify`): null for a stale one. */
  identify: (req: IncomingMessage) => LobbyPlayer | null;
  allowedOrigins: readonly string[];
  /** The server's rule (`RegistrationRule.guests`): false, a typed name gets no pass, 403 `{ refused: 'closed' }`. Absent: true. */
  guests?: boolean;
  /** SA.R22 (3): the dev loopback doors (`SPLIT_DEV_DOORS=1`) handed out too. */
  devDoors?: boolean;
  now?: () => number;
  log?: (entry: Record<string, unknown>) => void;
}

/** A typed guest name: 1-`ROOM_TOKEN_NAME_MAX` printable ASCII, not blank. */
const GUEST_NAME = new RegExp(`^[\\x20-\\x7e]{1,${ROOM_TOKEN_NAME_MAX}}$`);

/** The handler a `MatchServer`'s `http` list takes: true when the path is its own. */
export function roomPassHandler(o: RoomPassOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(o.allowedOrigins);
  const now = o.now ?? Date.now;
  return (req, res) => {
    if ((req.url ?? '').split('?')[0] !== ROOM_PASS_PATH) return false;
    const line = (http: number): void => o.log?.({ level: 'info', msg: 'lobby', op: 'room-pass', http });
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || !allowed.has(origin)) {
      req.resume();
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      line(403);
      return true;
    }
    const cors = { 'access-control-allow-origin': origin, vary: 'Origin', 'cache-control': 'no-store' };
    const reply = (http: number, body: unknown = null): void => {
      res.writeHead(http, body === null ? cors : { ...cors, 'content-type': 'application/json' });
      res.end(body === null ? undefined : JSON.stringify(body));
      line(http);
    };
    if (req.method === 'OPTIONS') {
      req.resume();
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '600' });
      res.end();
      return true;
    }
    if (req.method !== 'POST') { req.resume(); reply(405); return true; }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) { req.resume(); reply(415); return true; }
    const bearer = req.headers.authorization !== undefined;
    let who: LobbyPlayer | null = null;
    if (bearer) {
      try { who = o.identify(req); } catch (e: unknown) {
        req.resume();
        reply(500);
        o.log?.({ level: 'error', msg: 'lobby', op: 'room-pass', error: e instanceof Error ? e.name : 'unknown' });
        return true;
      }
      if (!who) { req.resume(); reply(401); return true; }
    }
    const account = who;
    void readBody(req).then((raw) => {
      const body = raw === null ? null : parseJson(raw);
      if (!body) { reply(400); return; }
      const keys = Object.keys(body).sort().join(',');
      const room = body.room;
      if (typeof room !== 'string' || !ROOM_KEY.test(room)) { reply(400); return; }
      let name: string;
      if (account) {
        if (keys !== 'room') { reply(400); return; }
        name = account.name;
      } else {
        const typed = body.name;
        if (o.guests === false) { reply(403, { refused: 'closed' }); return; }
        if (keys !== 'name,room' || typeof typed !== 'string' || !GUEST_NAME.test(typed) || typed.trim() === '') { reply(400); return; }
        name = typed;
      }
      if (account && o.timedOut?.(account.accountId) === true) { reply(403, { refused: 'timeout' }); return; }   // LATER 1684: as a forge lobby's
      const at = now();
      if (account && o.directory.placeableHosts(at).some((h) => h.state.standing.some((s) => s.room === room))) o.leaveKept?.(account.accountId);
      // the review's F4: an account seated elsewhere -- a host's game or another room, central's own -- gets no pass
      const held = account ? o.directory.heldBy(account.accountId) : null;
      if (account && ((held && held.game !== room) || o.seatedElsewhere?.(account.accountId) === true)) { reply(409, { refused: ALREADY_SEATED }); return; }
      // CHT-3 (#668's review 3): never a community host's room -- its own report (the players it says it holds) pulls no pass
      const trusted = (hostId: string): boolean => o.directory.tierOf(hostId) === 'trusted';   // CMV-1: nor a modded host's
      const running = o.directory.placeableHosts(at).filter((h) => trusted(h.hostId))
        .map((h) => ({ h, r: h.state.standing.find((s) => s.room === room) }))
        .filter((x): x is { h: typeof x.h; r: NonNullable<typeof x.r> } => x.r !== undefined);
      // a reconnect: the host already holding the account in this room -- and while that host is not placeable (its drop's
      // grace, another release), 409 as F4's (the re-check: a pass to another host would only see its hold refused), nothing
      // recorded; else the room with the most players (ties: by name)
      // SA-28's review 3: the holding host drained (a revoke under way) -- its seated account re-passes to its own room there,
      // as a seated account re-joins a draining host's game (`bridge.ts` `joinGame`); a newcomer is never passed to it
      const draining = held && trusted(held.hostId) ? o.directory.drainingHost(held.hostId, at) : null;
      const own = draining ? draining.state.standing.find((s) => s.room === room) : undefined;
      const mine = held ? running.find((x) => x.h.hostId === held.hostId) ?? (draining && own ? { h: draining, r: own } : undefined) : undefined;
      if (held && !mine) { reply(409, { refused: ALREADY_SEATED }); return; }
      if (running.length === 0 && !mine) { reply(404); return; }
      const best = mine ?? running.reduce((a, b) => (b.r.players > a.r.players ? b : a));
      if (!roomDoorAccepted(best.r.door, room, best.h.name, o.devDoors === true)) { reply(503); return; }
      const token = o.keys.signRoomToken({ room, host: best.h.hostId, name, ...(account ? { acct: account.accountId } : {}) }, at);
      if (account) o.passes.issue(account.accountId, best.h.hostId, room, at);   // F1: the hold this pass admits
      reply(200, { status: 0, door: best.r.door, token, expiresAt: at + ROOM_TOKEN_LIFETIME_ADAPTATION });
    }).catch((e: unknown) => {
      if (!res.headersSent) reply(500);
      o.log?.({ level: 'error', msg: 'lobby', op: 'room-pass', error: e instanceof Error ? e.name : 'unknown' });
    });
    return true;
  };
}
