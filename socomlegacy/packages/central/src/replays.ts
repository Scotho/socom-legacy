import type { IncomingMessage, ServerResponse } from 'node:http';
import { REPLAY_ID_PATTERN } from '../../match/src/replay/sidecar';
import { parseJson, readBody } from './accountHttp';
import type { HostedReplayRow, LinkReplays } from './controlLink';
import type { ReplaysPersist } from './stats/matchRecords';
import { HOST_NAME } from './directory';
import { DEV_DOOR_PORTS, DOOR_ZONE } from './placement';
import { REPLAY_GRANT_LIFETIME_ADAPTATION, type TicketKeys } from './tickets';

/**
 * SA-9 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R9, SA.R24): **central's index of hosted replays**
 * -- the replays the validated hosts keep, as their control links report them (`controlLink.ts`, protocol 6), which
 * central's `GET /replays` lists beside its own and `POST /replays/grant` grants a fetch of. **Product track, an
 * adaptation** (OT.R27; REPLAY_ADAPTATION): nothing a game does changes; nothing is counted from a row.
 *
 * - **Keyed `(host, id)`**: a replay's id is unique within one host's directory only (standing rooms with one key and one
 *   start give one id on two hosts; a restored store can reuse a game id), so two hosts' equal ids are two rows.
 * - **The rows of a host** are its `replay`s (one a finish) less its `replayGone`s (one a sweep), and are replaced whole
 *   by its inventory (`replays`, sent in parts after each welcome) at the inventory's last part: a `replay` or a
 *   `replayGone` lost while the link was down is repaired there. A `replay` or `replayGone` that comes during an
 *   inventory applies to the rows standing and to the inventory being gathered, so the swap loses neither.
 * - **In memory here, and in central's store too** since MS-4 (`persistTo`): the public listing keeps a host's replays across
 *   central's restart.
 * - **Bounded**: at most `HOSTED_REPLAYS_PER_HOST_ADAPTATION` rows a host, the newest kept (by `startedAt`); a host's own
 *   retention keeps far fewer. The review's F1: an inventory under way is bounded too -- at most that many rows staged,
 *   in at most that many parts and one -- and a host past either is refused (`inventory` answers false: the link closes
 *   it as malformed), the rows listed before untouched; a new `first` replaces the stage, so firsts never accumulate.
 * - **A revoked host** (the review's F2): its rows are dropped at the revoke (`dropHost`, the directory's `onRevoked`),
 *   and, as a belt, never listed nor granted while the directory marks it revoked (`revoked`).
 * - **Who sees a row**: the accounts it names (`visibleTo`), as today's listing filters its own sidecars; the operator all.
 *   MS-6 (MS.R2, the owner 2026-11-07): under the public routes (`replay/http.ts` `public`) every row is anyone's (`all`).
 * - **MS-6: the hosts that take public grants** (`publicReplays`, `publicOf`): what each host's last hello said of
 *   `publicReplays` (additive at protocol 7; `controlLink.ts`), kept per host in memory -- a host from before says
 *   nothing and is false, as is a host not seen since central started; the public fetch 302s only to a host that said it.
 *   And the rows of one id across hosts (`withId`), indexed, for the fetch's resolution.
 */

/**
 * An adaptation: the most rows central keeps for one host -- far above what a host's retention keeps (`REPLAYS_BUDGET_MB`,
 * 8 192 MB by default since LATER 900, at hundreds of KB a match), so only a host misconfigured or misbehaving reaches it;
 * past it the oldest go.
 */
export const HOSTED_REPLAYS_PER_HOST_ADAPTATION = 10_000;

/** A row with its host. */
export interface HostedReplay { hostId: string; row: HostedReplayRow }

export interface HostedReplaysOptions {
  /** `HOSTED_REPLAYS_PER_HOST_ADAPTATION` unless a test shrinks it. */
  perHostMax?: number;
  /** The review's F2: whether the directory marks a host revoked -- its rows then never listed nor got (and dropped). */
  revoked?: (hostId: string) => boolean;
  log?: (line: Record<string, unknown>) => void;
}

const keyOf = (hostId: string, id: string): string => `${hostId} ${id}`;

export class HostedReplays implements LinkReplays {
  private readonly perHostMax: number;
  /** Every row, by `(host, id)`. */
  private readonly rows = new Map<string, HostedReplay>();
  /** Each host's rows' keys. */
  private readonly byHost = new Map<string, Set<string>>();
  /** Each account's rows' keys (the listing's filter, without a scan of every row). */
  private readonly byAccount = new Map<number, Set<string>>();
  /** An inventory being gathered, a host's: its rows by id, and its parts so far (the review's F1: both bounded). */
  private readonly staging = new Map<string, Map<string, HostedReplayRow>>();
  private readonly stagedParts = new Map<string, number>();
  /** Each host's door base, from its last inventory (`ws(s)://<host>[:port]`). */
  private readonly doors = new Map<string, string>();
  /** MS-6: each id's rows' keys, across hosts (the public fetch's candidates, without a scan of every row). */
  private readonly byId = new Map<string, Set<string>>();
  /** MS-6: the hosts whose last hello said `publicReplays: true`. */
  private readonly publicHosts = new Set<string>();

  /** MS-4 (the spec's B2): where each `replay` message's row, a host's swept ids and a host's whole inventory are persisted. */
  private persist: ReplaysPersist | null = null;

  constructor(private readonly o: HostedReplaysOptions = {}) {
    this.perHostMax = o.perHostMax ?? HOSTED_REPLAYS_PER_HOST_ADAPTATION;
  }

  /** MS-4: the rows persisted beside the memory kept here (`MatchRecords.replays`; main.ts wires it). */
  persistTo(p: ReplaysPersist): void {
    this.persist = p;
  }

  // ---- the link's (LinkReplays) ----

  replay(hostId: string, row: HostedReplayRow): void {
    this.persist?.replay(hostId, row);                                  // MS-4: never throws (the port logs its failure)
    this.put(hostId, row);
    const stage = this.staging.get(hostId);
    if (stage && (stage.has(row.id) || stage.size < this.perHostMax)) stage.set(row.id, row);   // F1: never past the bound
  }

  replayGone(hostId: string, ids: readonly string[]): void {
    this.persist?.gone(hostId, ids);                                    // MS-4
    const stage = this.staging.get(hostId);
    for (const id of ids) {
      this.remove(keyOf(hostId, id));
      stage?.delete(id);
    }
  }

  /**
   * One part of a host's inventory; false when the host is past the bounds (the review's F1: more than `perHostMax` rows
   * staged, or more than `perHostMax + 1` parts) -- the stage let go, the rows listed untouched, the link to close it.
   */
  inventory(hostId: string, part: { door: string; rows: HostedReplayRow[]; first: boolean; done: boolean }): boolean {
    let stage = this.staging.get(hostId);
    if (part.first) {
      stage = new Map();
      this.staging.set(hostId, stage);
      this.stagedParts.set(hostId, 0);
      this.doors.set(hostId, part.door);
    }
    if (!stage) { this.o.log?.({ level: 'warn', msg: 'a hosted replays inventory part with no first part: ignored', hostId }); return true; }
    const parts = (this.stagedParts.get(hostId) ?? 0) + 1;
    this.stagedParts.set(hostId, parts);
    for (const row of part.rows) stage.set(row.id, row);
    if (stage.size > this.perHostMax || parts > this.perHostMax + 1) {
      this.staging.delete(hostId);
      this.stagedParts.delete(hostId);
      return false;
    }
    if (!part.done) return true;
    this.staging.delete(hostId);
    this.stagedParts.delete(hostId);
    this.doors.set(hostId, part.door);
    for (const key of [...(this.byHost.get(hostId) ?? [])]) this.remove(key);
    const newest = [...stage.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
    for (const row of newest.slice(0, this.perHostMax)) this.put(hostId, row);
    this.persist?.inventory(hostId, newest.slice(0, this.perHostMax));   // MS-4 review F3: the store's rows the same as the listing's
    if (newest.length > this.perHostMax) this.o.log?.({ level: 'warn', msg: 'a host past HOSTED_REPLAYS_PER_HOST_ADAPTATION: its oldest unlisted', hostId, rows: newest.length });
    return true;
  }

  /** MS-6: what a host's hello said of `publicReplays` (the link's, at every hello; `controlLink.ts`). */
  publicReplays(hostId: string, on: boolean): void {
    if (on) this.publicHosts.add(hostId); else this.publicHosts.delete(hostId);
  }

  /** The rows a host's inventory under way has staged (0: none under way). */
  stagedOf(hostId: string): number {
    return this.staging.get(hostId)?.size ?? 0;
  }

  /** F2's belt: whether a host's rows are withheld (the directory marks it revoked); dropped when seen so. */
  private withheld(hostId: string): boolean {
    if (!this.o.revoked?.(hostId)) return false;
    if (this.byHost.has(hostId) || this.staging.has(hostId)) this.dropHost(hostId);
    return true;
  }

  // ---- the listing's and the grant's ----

  /** The rows naming `accountId`. */
  visibleTo(accountId: number): HostedReplay[] {
    const rows = [...(this.byAccount.get(accountId) ?? [])].map((k) => this.rows.get(k)).filter((r): r is HostedReplay => r !== undefined);
    return rows.filter((r) => !this.withheld(r.hostId));
  }

  /** Every row (the operator's listing). */
  all(): HostedReplay[] {
    return [...this.rows.values()].filter((r) => !this.withheld(r.hostId));
  }

  /** MS-6: every host's row of the id `id` (the public fetch resolves its host among them). */
  withId(id: string): HostedReplay[] {
    const rows = [...(this.byId.get(id) ?? [])].map((k) => this.rows.get(k)).filter((r): r is HostedReplay => r !== undefined);
    return rows.filter((r) => !this.withheld(r.hostId));
  }

  /** MS-6: whether a host's last hello said `publicReplays: true` (false for a host from before, or not seen). */
  publicOf(hostId: string): boolean {
    return this.publicHosts.has(hostId) && !this.withheld(hostId);
  }

  /** A host's rows. */
  rowsOf(hostId: string): HostedReplayRow[] {
    if (this.withheld(hostId)) return [];
    return [...(this.byHost.get(hostId) ?? [])].map((k) => this.rows.get(k)!.row);
  }

  /** The row `(host, id)`, or null. */
  get(hostId: string, id: string): HostedReplayRow | null {
    if (this.withheld(hostId)) return null;
    return this.rows.get(keyOf(hostId, id))?.row ?? null;
  }

  /** A host's door base as its last inventory named it, or null before one. */
  doorOf(hostId: string): string | null {
    return this.doors.get(hostId) ?? null;
  }

  /** A host forgotten (revoked): its rows, its inventory under way and its door. */
  dropHost(hostId: string): void {
    this.persist?.inventory(hostId, []);                                 // MS-4 review F3: a revoked host's persisted rows too
    for (const key of [...(this.byHost.get(hostId) ?? [])]) this.remove(key);
    this.byHost.delete(hostId);
    this.staging.delete(hostId);
    this.stagedParts.delete(hostId);
    this.doors.delete(hostId);
    this.publicHosts.delete(hostId);                                      // MS-6
  }

  private put(hostId: string, row: HostedReplayRow): void {
    const key = keyOf(hostId, row.id);
    this.remove(key);
    let mine = this.byHost.get(hostId);
    if (!mine) this.byHost.set(hostId, (mine = new Set()));
    if (mine.size >= this.perHostMax) {
      // the oldest of this host's rows goes (by its start), so the newest are the ones kept
      let oldest: HostedReplay | null = null;
      for (const k of mine) {
        const r = this.rows.get(k)!;
        if (!oldest || r.row.startedAt.localeCompare(oldest.row.startedAt) < 0) oldest = r;
      }
      if (oldest) {
        if (oldest.row.startedAt.localeCompare(row.startedAt) > 0) return;      // the new one is the oldest: not kept
        this.remove(keyOf(hostId, oldest.row.id));
      }
    }
    this.rows.set(key, { hostId, row });
    mine.add(key);
    let same = this.byId.get(row.id);
    if (!same) this.byId.set(row.id, (same = new Set()));
    same.add(key);
    for (const a of row.accounts) {
      let set = this.byAccount.get(a);
      if (!set) this.byAccount.set(a, (set = new Set()));
      set.add(key);
    }
  }

  private remove(key: string): void {
    const had = this.rows.get(key);
    if (!had) return;
    this.rows.delete(key);
    this.byHost.get(had.hostId)?.delete(key);
    const same = this.byId.get(had.row.id);
    same?.delete(key);
    if (same && same.size === 0) this.byId.delete(had.row.id);
    for (const a of had.row.accounts) {
      const set = this.byAccount.get(a);
      set?.delete(key);
      if (set && set.size === 0) this.byAccount.delete(a);
    }
  }
}

// ---- POST /replays/grant ----

/** SA-9 (SA.R24): the grant's path, on central's origin (Pages routes `/replays/` to the box, `deploy/pages/routes.json`). */
export const REPLAY_GRANT_PATH = '/replays/grant';

/** The grant's answer when it is granted, or a local entry's (`{ status: 0 }` alone: fetched as today). */
export const REPLAY_GRANT_OK = 0;

/** A hostId's form (RFC 7638's thumbprint, `directory.ts`): 43 base64url characters. */
const HOST_ID = /^[A-Za-z0-9_-]{43}$/;

export interface ReplayGrantOptions {
  hosted: Pick<HostedReplays, 'get' | 'doorOf'>;
  /** Central's token keys (SA-4): the grant is signed by the active one (`TicketKeys.signReplayGrant`). */
  keys: Pick<TicketKeys, 'signReplayGrant'>;
  /** The hosts' directory: a host revoked or unknown is a 404, one with no live link a 503. */
  directory: { get(hostId: string): { hostId: string; name: string; revoked?: number } | null; isLive(hostId: string, now: number): boolean };
  /** The login bearer's account (`lobbyHttp` `bearerIdentify`), or null: 401. */
  identify: (req: IncomingMessage) => { accountId: number } | null;
  allowedOrigins: readonly string[];
  /** SA.R22 (3): the dev loopback doors (`SPLIT_DEV_DOORS=1`) handed out too. */
  devDoors?: boolean;
  /**
   * PR #753 fourth pass (MS.R2: every replay public, as `mountReplays`' `public`; the split's wiring, `bridge.ts`): a
   * signed-in account not among the replay's participants is granted too -- a public grant (`mintPublicGrant`), since the
   * door refuses an account's grant for an account not among the replay's -- on a host whose hello said `publicReplays`
   * (`publicOf`), else 404 `{ reason: 'host-not-updated' }` as the public fetch. Absent: W36.R2's participants only.
   */
  public?: { keys: Pick<TicketKeys, 'signPublicReplayGrant'>; publicOf(hostId: string): boolean };
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
}

/**
 * MS-6 (the match stats plan; MS.R2, the owner 2026-11-07; the spec's B4): a **public grant** of the replay `id` on the
 * host `host`, minted at `now` for any caller by central's public fetch (`replay/http.ts`) -- the existing 60 s grant
 * (`REPLAY_GRANT_LIFETIME_ADAPTATION`) with `public: true` in place of the `acct` claim (`TicketKeys.signPublicReplayGrant`).
 * `POST /replays/grant` (below) hands it too, to a logged-in page's account not among the replay's (its `public`, PR #753's
 * fourth pass). **Product track, an adaptation** (OT.R27).
 */
export function mintPublicGrant(keys: Pick<TicketKeys, 'signPublicReplayGrant'>, host: string, id: string, now: number): { grant: string; expiresAt: number } {
  return { grant: keys.signPublicReplayGrant({ host, rid: id }, now), expiresAt: now + REPLAY_GRANT_LIFETIME_ADAPTATION };
}

/**
 * The replay's url at its host's door (SA.R24; SA-9b's pinned replay door): `https://<name, lower case>.play.socom2legacy.com
 * /replays/<id>` when the host's inventory named its production door, or -- with `devDoors` -- `http://127.0.0.1:<5343-5349>
 * /replays/<id>` when it named a dev loopback door; null for anything else (no door central hands out: 503).
 */
export function replayUrlOf(door: string | null, hostName: string, id: string, devDoors: boolean): string | null {
  if (door === null) return null;
  if (HOST_NAME.test(hostName) && door === `wss://${hostName.toLowerCase()}.${DOOR_ZONE}`) return `https://${hostName.toLowerCase()}.${DOOR_ZONE}/replays/${id}`;
  const port = devDoors ? DEV_DOOR_PORTS.find((p) => door === `ws://127.0.0.1:${p}`) : undefined;
  return port === undefined ? null : `http://127.0.0.1:${port}/replays/${id}`;
}

/**
 * `POST /replays/grant` (SA.R21 (d), SA.R24; SA-9b's brief): the page's Watch of a listed replay. The page's origin
 * only (403 another, as central's other routes), `application/json`, the login bearer; the body exactly `{ id }` or
 * `{ host, id }`:
 * - no `host` (a local entry): `{ status: 0 }` alone -- the page fetches `<central>/replays/<id>` as today;
 * - `{ host, id }`, a hosted replay listed for the bearer's account on a host neither revoked nor unknown: on a live
 *   link, `{ status: 0, url, grant, expiresAt }` -- the url `replayUrlOf`, the grant `typ s2u-replay` for that host,
 *   replay and account, `expiresAt` its `exp` (`REPLAY_GRANT_LIFETIME_ADAPTATION` on); no live link, or no door central
 *   hands out, 503 (the page's "did not open");
 * - 401 no live session (the signed-out path), 404 a replay not listed, not the account's, or on a host revoked or
 *   unknown (never 403: whether it exists is not said), 400 a body not of the form, 405 another method, 415 not JSON;
 * - with `public` (PR #753 fourth pass, MS.R2): a replay not the account's is granted all the same, by a public grant
 *   (the door's verifier takes it as the bearer), or 404 `{ reason: 'host-not-updated' }` on a host from before MS-6.
 * Mounted only with the split (`bridge.ts`), ahead of `/replays/<id>`'s handler. One log line an answer, never the
 * grant, the id or the account. **Product track, an adaptation** (OT.R27).
 */
export function replayGrantHandler(o: ReplayGrantOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(o.allowedOrigins);
  const now = o.now ?? Date.now;
  return (req, res) => {
    if ((req.url ?? '').split('?')[0] !== REPLAY_GRANT_PATH) return false;
    const line = (http: number): void => o.log?.({ level: 'info', msg: 'replays', op: 'grant', http });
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
    let who: { accountId: number } | null;
    try { who = o.identify(req); } catch (e: unknown) {
      req.resume();
      reply(500);
      o.log?.({ level: 'error', msg: 'replays', op: 'grant', error: e instanceof Error ? e.name : 'unknown' });
      return true;
    }
    if (!who) { req.resume(); reply(401); return true; }
    const account = who.accountId;
    void readBody(req).then((raw) => {
      const body = raw === null ? null : parseJson(raw);
      if (!body) { reply(400); return; }
      const id = body.id, host = body.host;
      if (typeof id !== 'string' || !REPLAY_ID_PATTERN.test(id) || !Object.keys(body).every((k) => k === 'id' || k === 'host')) { reply(400); return; }
      if (host === undefined) { reply(200, { status: REPLAY_GRANT_OK }); return; }        // a local entry: fetched as today
      if (typeof host !== 'string' || !HOST_ID.test(host)) { reply(400); return; }
      const record = o.directory.get(host);
      const row = o.hosted.get(host, id);
      if (!record || record.revoked !== undefined || !row) { reply(404); return; }
      const mine = row.accounts.includes(account);
      if (!mine && !o.public) { reply(404); return; }                                   // W36.R2: not the account's
      if (!mine && !o.public!.publicOf(host)) { reply(404, { reason: 'host-not-updated' }); return; }   // MS.R2, as the public fetch
      const at = now();
      const url = replayUrlOf(o.hosted.doorOf(host), record.name, id, o.devDoors === true);
      if (!o.directory.isLive(host, at) || url === null) { reply(503); return; }
      const grant = mine ? o.keys.signReplayGrant({ host, rid: id, acct: account }, at) : mintPublicGrant(o.public!.keys, host, id, at).grant;
      reply(200, { status: REPLAY_GRANT_OK, url, grant, expiresAt: at + REPLAY_GRANT_LIFETIME_ADAPTATION });
    }).catch((e: unknown) => {
      if (!res.headersSent) reply(500);
      o.log?.({ level: 'error', msg: 'replays', op: 'grant', error: e instanceof Error ? e.name : 'unknown' });
    });
    return true;
  };
}
