import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { TICK_HZ } from '../../../viewer/src/sim';
import { originGate } from '../originGate';
import { safeRoomKey } from '../../../match/src/replay/files';
import { isoMs } from '../../../match/src/replay/retention';
import { REPLAYS_STREAM_IDLE_PLACEHOLDER, serveReplayFile } from '../../../match/src/replay/serve';
import { REPLAY_ID_PATTERN, REPLAY_ID_PLACEHOLDER, type ReplaySidecar } from '../../../match/src/replay/sidecar';
import { SidecarIndex, type ReplaysReadFs } from '../../../match/src/replay/sidecarIndex';
import type { HostedReplayRow } from '../controlLink';
import { clientAddress } from '../../../match/src/server';
import { limitAddressKey } from '../hostAddresses';
import { parseCookies } from '../accountHttp';
import { mintPublicGrant, replayUrlOf } from '../replays';
import type { ReplayRowOut } from '../serviceStore';
import { hostTierOf, type HostRecord } from '../directory';
import { REPLAY_JOIN_TOLERANCE_MS_ADAPTATION } from '../stats/matchRecords';
import type { TicketKeys } from '../tickets';

// SA-9 P1 (the server split, SA.R24): the index and the fetch's stream live in the match package now, shared with a
// host's door; their names are answered here as before, so this route's importers are unchanged.
export { NODE_REPLAYS_FS, REPLAYS_INDEX_RACY_MS, type ReplaysDirent, type ReplaysReadFs } from '../../../match/src/replay/sidecarIndex';
export { REPLAYS_STREAM_IDLE_PLACEHOLDER } from '../../../match/src/replay/serve';

/**
 * `/replays` and `/replays/<id>`: the listing of the kept replays and the fetch of one (web sprint 36, PT-26; W36.R2,
 * W36.R4; spec 4.9; research 245 §4; MS-6, MS.R2).
 *
 * REPLAY_ADAPTATION (`../../../match/src/replay/format`): a replay instrument with no original in SOCOM II -- the game keeps no match -- so
 * nothing here is read from the disc or the decompilation, and nothing here changes a game value or behaviour (PT.R3).
 * `main.ts` mounts it as one of the server's `http` handlers only when `REPLAYS_DIR` is set; unset, neither path exists
 * (the server's own 404).
 *
 * | request | answer |
 * |---|---|
 * | `GET /replays?room=<key>&limit=<n>&before=<cursor>` | 200 `{ replays: [{ id, room, map, rules, startedAt, seconds, players: [{ name, team }], result? }], next? }`, newest first (`startedAt`), only the replays the caller may see, at most `limit` (1.., capped at `REPLAYS_LIST_MAX_PLACEHOLDER`; absent, the cap); `room` an exact room key (`MP2/classic`, `game/MP2/7`); `before` a `next` this route answered (RV-4, below). A `limit` not a positive whole number, or a `before` not of a cursor's form: 400 |
 * | `GET /replays/<id>` | 200, the closed `.s2r` as stored (gzipped), `application/octet-stream`; 404 for anything else |
 * | the operator's `GET /replays` | the same, and `orphans: [{ id, file, bytes, modifiedAt }]` (RE-8, below) |
 * | `OPTIONS` either | 204, the preflight (`GET`; the `authorization` header) |
 * | MS-6, with `public`: `GET /replays` | every replay, for any caller (no bearer, no `Origin`): the local sidecars, the hosted index and the persisted `replays` table |
 * | REPLAYS-MINE: `GET /replays?mine=1` (with `room`, `limit`, `before` as above) | 200, the same entries narrowed to the bearer's own account: the local sidecars and hosted rows whose `accounts` hold it, with or without `public`; never the persisted table's; nobody (no bearer or a bad one) and the operator (no account): `{ replays: [] }`. `mine` anything but `1`: 400 (below) |
 * | LANE-D D4: `GET /account/replays?limit=<n>&before=<cursor>&profile=<id>` (and `room` as above), the bearer and this browser's remember cookies (credentials included) | 200 `{ replays: [...], next?, profiles: [{ id, name }] }`: the listing's entries of the signed-in profile and the profiles saved in this browser, each with `profiles` (below); no bearer, a bad one, a guest's and the operator's: `{ replays: [], profiles: [] }`; `profile` not of an id's form: the 400 a malformed `limit` is |
 * | MS-6, with `public`: `GET /replays/<id>` | a local file as above; else 302 to `<the host's door>/replays/<id>?grant=<public grant>`; 404 for an id no row names; 404 `{ reason: 'host-not-updated' }` for a host whose hello did not say `publicReplays`; 503 for a host whose door central cannot name; 429 past the public routes' limiter. LCM-RP (RB-11, Q4): the replay page's signed-out fetch is this answer -- any `Origin`, no bearer -- followed to the door; no route of its own |
 *
 * **Every replay is public, down to the host's door** (MS.R2, the owner's word, 2026-11-07; the match stats plan's MS-6,
 * the spec's B4; it replaces W36.R2 / H157's participants-only interim, H157 answered). With `public` given (central's
 * split wiring: the token keys, the hosts' directory, the store): the listing answers **every caller** -- no bearer, any
 * `Origin` or none -- with every replay, local, hosted (`HostedReplays`) and persisted (MS-4's `replays` table, so a
 * host's rows stay listed across central's restart until its inventory comes again); the bearer is read only to
 * recognise the operator, whose listing alone adds `orphans`. The fetch answers **every caller** with a 302 to the host's
 * door (`replayUrlOf`: `https://<host>.play.socom2legacy.com/replays/<id>`) and a fresh public grant in the query
 * (`mintPublicGrant`: the 60 s grant with `public: true` in place of `acct`; the door's verifier takes it without an
 * Origin, `host/src/replays.ts`). When two hosts hold the id (a replay's id is unique within its host only), the host is
 * the row nearest the start of the match a `match` query names (`matches.started_at`; `matches.replay_id` is the bare
 * id), else the newest row. A host whose last hello did not say `publicReplays` (one from before MS-6, whose door would
 * answer 404 to a public grant) is a 404 with `{ reason: 'host-not-updated' }`; central does not probe a door (a host
 * down or draining still gets its 302). Both answers are under **the public routes' existing limiter only**
 * (`REPLAYS_PUBLIC_RATE`: `LOBBY_LINK_RATE_ADAPTATION`'s 30 requests per 10 s per address) and **no bound of its own**
 * (the owner: "no bound"). CORS: a page origin echoed as below; any
 * other `Origin`, or none, `*` (the preflight keeps the page-origin rule, so the operator's bearer is sent from the
 * page or a non-browser client only). Without `public` (no split wiring) the W36.R2 rule below stands as it was.
 *
 * **REPLAYS-MINE: the bearer's own** (the owner, 2026-11-12, seat 2f: "having access to all replays is fine. Your Replays
 * should show Your Accounts Replays"; a product-track adaptation, additive). `mine=1` narrows the listing to the
 * replays whose `accounts` hold the bearer's account (a login ticket, `sessionOf`) -- the local sidecars by the account
 * test W36.R2's rule uses, the hosted rows by `HostedReplays.visibleTo` -- before the room, the cursor and the limit, so a
 * page is the caller's own and `next` pages them. The persisted `replays` table has no accounts column (MS-4), so with
 * `mine` it is skipped; its cost: a host offline since central's last restart (its rows held only in the table until its
 * inventory comes again) has its replays missing from a `mine` listing until it reconnects. No bearer, a bad one, and the
 * operator -- who has no player account -- get 200 `{ replays: [] }` (never a 401; the operator's `orphans` belong to no
 * account and are not added). `mine` is `1` or absent: any other value (`0`, empty, `true`) is the 400 a malformed
 * `limit` is, before the bearer is read, so a later value (an "all" toggle's) is free to be given a meaning. Without
 * `mine` nothing changes. A central from before this ignores `mine` (a new page then shows the whole list, as before).
 *
 * **LANE-D D4: My Replays over the profiles saved in this browser** (v0.4.41; the owner's ruling, "Profiles saved in this
 * browser"; a product-track adaptation, additive -- `/replays` and `/replays/<id>` are unchanged). The store has no account
 * that owns several profiles: each profile is its own account, and the only link is the remember cookies a browser holds
 * (`__Host-s2u_remember_<id>`, HttpOnly, SameSite=Strict, `Path=/`: `accountHttp.ts`). The route was put under `/account`
 * (ACCOUNT_REPLAYS_PATH) when the cookie was `s2u_remember_<id>` on `Path=/account`, the only path the browser sent it to;
 * since R3216 the browser sends it to every path of the host, and the route stays where it is
 * (the page's request, the services' `/account/` prefix): nothing of it changed. The profile set P is the bearer's account (a login ticket,
 * `sessionOf`: required) and every account whose cookie carries a live token of one of that account's own chains
 * (`AccountService.rememberedProfiles`: read-only -- nothing rotated, touched, dropped or set; a forged, mismatched,
 * rotated-out, idle or capped cookie adds nothing). The rows are those whose `accounts` meet P -- the local sidecars by the
 * set (the account test above, over a set), the hosted rows by `HostedListing.visibleTo` once per member, a row two members
 * share listed once (by its host and id) -- never the persisted table's (it names no accounts) and never every hosted row,
 * with or without `public`. Each entry is the listing's entry and `profiles`: the members of P it names, in P's order (the
 * signed-in profile first, then by id), each `{ id, name }` with the store's name -- never another account. The answer's
 * `profiles` is P, the filter's options. `profile=<id>` narrows the rows to one member; an id outside P -- another's, or
 * none -- answers the empty list with the same P, exactly as a member with no replays would: never a 403, nothing that says
 * the id exists. The room, the cursor and the limit are the listing's (RV-4), applied after the filter, so a page is P's
 * and `next` pages them. No bearer, a bad one, a guest's and the operator's (no account) answer `{ replays: [], profiles:
 * [] }` whatever cookies come with them: a cookie alone opens nothing. CORS is `accountHttp.ts`' with credentials: an
 * allowed Origin echoed with `access-control-allow-credentials: true` (the preflight too), or the page's own same-origin
 * GET (`originGate`); any other Origin is the 403, `public` or not -- never `*`. Under the split, the public routes'
 * limiter. The path is this handler's only when the accounts can name the profiles (`ReplaysAccounts.rememberedProfiles`);
 * without them (no services) it is the server's 404, as on a central from before it, and the page falls back to `mine=1`.
 * No address is read: a shared address is not an account.
 *
 * **Who may see a replay without `public`** (W36.R2, the interim MS.R2 replaced). The request's `Authorization: Bearer <x>`: `x` equal to `METRICS_TOKEN` (compared
 * in constant time, as `/metrics`'s) is the operator, who sees every replay; else `x` is a login ticket, resolved by
 * `AccountService.sessionOf` -- a live session's account sees the replays whose sidecar's `accounts` holds it. Anyone
 * else -- no bearer, a garbage, expired or logged-out ticket, another scheme, `METRICS_TOKEN` unset and any bearer --
 * sees nothing: an empty listing and 404 on every fetch, the same 404 as an id no sidecar names (review focus 4: never a
 * 403, which would say the replay exists). A dedicated room's replay (`accounts []`) is the operator's only. No
 * loopback trust: an address alone makes nobody the operator. A `sessionOf` that throws (the store down) is a 500 with no body, its class logged.
 *
 * **The fetch resolves through the sidecars, never a path built from the request** (review focus 3). `<id>` must be
 * exactly `REPLAY_ID_PLACEHOLDER` lower-case hex digits (`REPLAY_ID_PATTERN`) on the raw, undecoded path, so `..`,
 * `%2e%2e`, a backslash, a drive letter, a NUL, a second '/', a query-less suffix or an upper-case or short id is 404
 * before any file is touched. A well-formed id is then looked up among the sidecars the scan finds; the file served is
 * the one the scan found beside it, by the names `readdir` gave.
 *
 * **The scan** (the index; review focus 5). Each request reads `REPLAYS_DIR`'s room directories and, in each, every
 * `<name>.s2r.json` whose `<name>.s2r` stands beside it as a regular file -- never a replay file's bytes, never a `.part`
 * (`<x>.s2r.part` ends in neither; a sidecar named for one is no `.s2r.json`), never a `.tmp`, a symbolic link or a file
 * at the top level. A sidecar counts only if `readSidecar` accepts its shape and its `id` is `replayId` of the path the
 * scan found it at (`<room dir>/<name>.s2r`), so a sidecar copied beside another file names nothing.
 *
 * **The index is cached by each directory's mtime** (PT-26's review, F2; `SidecarIndex`). A request stats
 * `REPLAYS_DIR` and each room directory it holds (1 + R stats) and re-reads -- `readdir` and its sidecars -- only a
 * directory whose mtime moved since it was read: a sidecar is written through a `.tmp` and a rename (PT-24), and the
 * retention sweep unlinks (PT-25), and either changes its directory's mtime, so a new sidecar is listed at the next
 * request and a swept one is gone from it. The mtime is taken before the read, so a change during the read leaves a
 * newer mtime and is read again next time. A file system's mtime has a resolution (FAT's is 2 s): a directory read
 * less than `REPLAYS_INDEX_RACY_MS` after its mtime is read again at every request until it is older, so a change in
 * the same tick as the read is never missed. Unchanged, a listing reads no sidecar and no directory; the cost then is
 * the stats, asynchronous on libuv's pool and one at a time, never on the room's tick. Requests arriving while a walk
 * runs share it (single-flight), so the listings hold at most one of the pool's threads whatever the request rate --
 * the recorders' writes keep the others.
 *
 * **The operator's orphans** (web sprint 38, RE-8; research 245 §7; additive to the listing, W38.R1). A closed `.s2r`
 * with no sidecar beside it -- its sidecar failed to be written (PT-24) -- names no room key, no players and no
 * accounts, so no participant ever sees it. The operator's listing alone adds `orphans`, each `{ id, file, bytes,
 * modifiedAt }`: the id its path would carry (`replayId`), its path relative to `REPLAYS_DIR` (the operator's own box,
 * the form the sweep's log line names), its size and its mtime -- newest first, `room` matching its directory
 * (`safeRoomKey` of the key) and `limit` holding as for `replays`. A `.s2r` being finished -- its sidecar mid-rename
 * (`.s2r.json.tmp` beside it) or its `.part` still beside it -- is no orphan; one in the instant between its `.part`'s
 * removal and its sidecar's `.tmp` may be named for that instant (its directory's next change re-reads it). The fetch
 * is unchanged: an orphan is not served (no sidecar names it); the sweep counts and ages it (`../../../match/src/replay/retention`).
 *
 * **The fetch's stream** (PT-26's review, F1) is joined to the response by `pipeline`, so whatever ends the response --
 * a client that aborts mid-body, a read error -- destroys the stream and releases its descriptor. An error before the
 * file opened (swept between the scan and the read) is a 404; one after the headers cuts the response (the client sees
 * it short of its `content-length`), with no second answer, and logs one error line.
 *
 * **A stalled download is cut** (the sprint 36 close, review A). The response's socket carries an idle
 * timeout (`res.setTimeout`, `streamIdleMs`, default `REPLAYS_STREAM_IDLE_PLACEHOLDER`): when no byte has moved on it for
 * that long, the stream and the response are destroyed and one `stalled` line is logged. After the response, Node's own
 * keep-alive timeout replaces it. This bounds a stalled fetch's hold on `stop()` by the timeout.
 *
 * **Paging** (web sprint 39, RV-4; W39.R2, additive; research 245 §8). A listing with more of the caller's replays after
 * its last entry carries `next`, an opaque cursor; `before=<next>` asks for the page after it. The cursor is the last
 * entry's place in the listing's order -- its `startedAt`, `endedAt` and id, base64url (`replaysCursor`) -- not a count
 * or an offset, so a page is the caller's visible replays (and `room`) ordered and taken strictly after that place: the
 * filter by who asks runs before the limit, a replay added or swept between pages moves no later page, and a cursor
 * names only the caller's own last entry (another's cursor, or a forged one, is a place in the order and tells nothing
 * of whose replays lie around it). `next` is absent when nothing visible follows, and when the last entry's times are not
 * in the server's form (a hand-written sidecar's), since its cursor would not read back. A `before` not of the cursor's form
 * (`readReplaysCursor`: the base64url of two times in the server's form, `isoMs`, and an id, `REPLAY_ID_PATTERN`) is
 * the 400 a bad `limit` is, for anyone, before the bearer is read. The operator's `orphans` are not paged: every page
 * carries the newest `limit` (RE-8's key, unchanged).
 *
 * **The result** (RV-4): an entry carries `result` -- `{ round, winner, wins: { seal, terrorist }, matchOver }`, the
 * sidecar's (`../../../match/src/replay/sidecar` `ReplayResult`) -- when its sidecar holds one; an older sidecar's entry has none.
 *
 * **SA-9 (the server split, SA.R24): the hosted replays.** With `hosted` (the validated hosts' replays, `../replays.ts`),
 * the listing names them beside the local ones -- the same filter (the accounts a row names; the operator all), the room,
 * the cursor and the limit over both, newest first, an equal place broken by the host (a local one first). A hosted entry
 * carries `host`, its hostId; a local one none, so a local-only listing answers exactly as before. A hosted cursor's place
 * carries the host (`|<host>` after the id); a local one is today's. A hosted replay is fetched at its host's door with a
 * grant (`POST /replays/grant`, `../replays.ts`; with the split's `public`, granted to any signed-in account for a replay
 * listed here -- PR #753 fourth pass, MS.R2), never here: `/replays/<id>` serves the local files only, and with no
 * `REPLAYS_DIR` (`dir` null, the split's) none.
 *
 * **CORS** is `lobbyHttp`'s rule (W36.R4): the `Origin` must be one of `ALLOWED_ORIGINS` -- echoed with `Vary: Origin`,
 * never `*` -- or the answer is 403 with no CORS header (a request with no `Origin`, a non-browser client's, included:
 * the operator's `curl` sends an allowed one). The one exception (MU-S2, `../originGate.ts`): the page's own GET behind
 * the one-origin deploy carries no `Origin` but `Sec-Fetch-Site: same-origin`, and passes with no CORS header. Every answer is `Cache-Control: no-store`. One log line per answer:
 * the operation and the status, never the bearer, the id or a name.
 */

/**
 * The most entries one `/replays` listing returns (`limit` is capped at it; absent, it is the limit): a page of a list
 * no original has, chosen so a listing stays one small answer however many replays the budget keeps. A chosen size
 * (REPLAY_ADAPTATION). Settles: the owner's row on where replays appear in the front end (its list's page), or PT-27's
 * use of the listing. [placeholder]
 */
export const REPLAYS_LIST_MAX_PLACEHOLDER = 100;

/** The paths this handler answers, as the deploy's public set names them (`deployEnv.test.ts`, `deploy/README.md`). */
export const REPLAYS_ROUTES = ['/replays', '/replays/<id>'] as const;

/**
 * LANE-D D4: the profiles' listing (`GET /account/replays`, the doc above) -- under `/account`, the remember cookies' path
 * when it was chosen (they are `Path=/` since R3216, so sent here as anywhere on the host); sent to central by the
 * services' `/account/` prefix (`deploy/pages/routes.json`). Not in
 * REPLAYS_ROUTES: it is answered only with the services (`ReplaysAccounts.rememberedProfiles`), never on the public set alone.
 */
export const ACCOUNT_REPLAYS_PATH = '/account/replays';

/** LANE-D D4: `profile=<id>`'s form -- an account id as a remember cookie's name carries it (`accounts.ts` `REMEMBER_COOKIE`). */
const PROFILE_ID = /^[1-9]\d{0,15}$/;

/**
 * MS-6: the public routes' limiter the public listing and fetch answer under (MS.R2: "no bound" of their own) -- the
 * same rule as `lobbyLinkHttp.ts`'s (`LOBBY_LINK_RATE_ADAPTATION`, pinned equal by `replayHostedListing.test.ts`): a
 * browser adaptation's own bound, not a reading.
 */
export const REPLAYS_PUBLIC_RATE = { limit: 30, windowMs: 10_000 } as const;

/** MS-6: what the public routes read of the store (`ServiceStore`, schema 9's `replays` and `matches`). */
export interface PublicReplaysStore {
  /** Every host's persisted row of one id. */
  replaysWithId(id: string): ReplayRowOut[];
  /** Newest first: with `beforeStartedAt`, every row started then and `limit` rows started before it; else the newest `limit`. */
  replaysNewest(o: { room: string | null; beforeStartedAt: number | null; limit: number }): ReplayRowOut[];
  /**
   * A match's row (its host and start resolve two hosts' equal replay ids: PR #753 fold review F2), or null. E1a: its
   * `room` (the game id as text) and `map` name the room a successor's row must (`resolvePublicReplay`); absent, none does.
   */
  matchRow(id: string): { startedAt: number; hostId: string; room?: string; map?: string | null } | null;
  /** Lane NAMES: a host's row's players as served (`ReplayPlayersRelabel`, `ServiceStore.relabelReplayPlayers`); absent, as held. */
  relabelReplayPlayers?: ReplayPlayersRelabel;
  /** Lane NAMES: a stored row withheld from the public (`DELETED_STORED_REPLAY_WITHHELD_ADAPTATION`); absent, none is. */
  storedReplayWithheld?(row: { room: string; startedAt: number; players: unknown }): boolean;
}

/**
 * Lane NAMES (`../deletedNames.ts`; a service adaptation): a replay's players as central serves them -- a deleted
 * profile's name, in a replay naming that account (`accounts`) and started before its deletion, as its label
 * (`ServiceStore.relabelReplayPlayers`, `DELETED_REPLAY_BY_ACCOUNT_ADAPTATION`); `startedAt` in ms, null when not known.
 * Central's own sidecars and the hosts' rows are served through it (each carries its `accounts`); central's stored copy
 * carries none and is served as stored -- the store relabelled it at the deletion and relabels every intake.
 */
export type ReplayPlayersRelabel = <P extends { name: string }>(players: readonly P[], startedAt: number | null, accounts: readonly number[]) => readonly P[];

/** Lane NAMES: `players` as served (`ReplayPlayersRelabel`), started at `startedAt` (ISO or ms), naming `accounts`; as they are with none. */
function servedPlayers<P extends { name: string }>(players: P[], startedAt: string | number, accounts: readonly number[], relabel: ReplayPlayersRelabel | undefined): P[] {
  return relabel ? [...relabel(players, typeof startedAt === 'number' ? startedAt : isoMs(startedAt), accounts)] : players;
}

/** Lane NAMES: the store's relabel as a function (the method called on its store), or none. */
function relabelOf(store: PublicReplaysStore | null | undefined): ReplayPlayersRelabel | undefined {
  return store?.relabelReplayPlayers ? (players, startedAt, accounts) => store.relabelReplayPlayers!(players, startedAt, accounts) : undefined;
}

/**
 * MS-6: the hosts as the public routes read them -- a record's name names its door; a revoked or unknown host has none.
 * E1a: `operator`, `tier` and `modded` as the record holds them (`Directory.get` answers a revoked record too), read for
 * the successor fallback (`resolvePublicReplay`); the tier only through `hostTierOf`, the one derivation.
 */
export interface PublicReplaysDirectory {
  get(hostId: string): ({ hostId: string; name: string; revoked?: number } & Partial<Pick<HostRecord, 'operator' | 'tier' | 'modded'>>) | null;
}

/** MS-6 (MS.R2): the public listing and fetch's wiring (central's split: `services.split`'s keys and directory, the store). */
export interface PublicReplaysOptions {
  /** Central's token keys: each 302's public grant (`mintPublicGrant`). */
  keys: Pick<TicketKeys, 'signPublicReplayGrant'>;
  directory: PublicReplaysDirectory;
  /** The persisted replays and matches (MS-4); absent, the hosted index alone. */
  store?: PublicReplaysStore | null;
  /** `TRUST_PROXY=1`: the limiter keys by the front's forwarded address (`clientAddress`). */
  trustProxy?: boolean;
  /** SA.R22 (3): the dev loopback doors handed out too (`replayUrlOf`). */
  devDoors?: boolean;
  /** The grant's and the limiter's clock (`Date.now` unless a test hands its own). */
  now?: () => number;
}

/** LANE-D D4: a member of `/account/replays`' profile set -- an account's id and its name as the store holds it. */
export interface ReplayProfile { id: number; name: string }

/** LANE-D D4: the profiles a browser holds beside the signed-in account (`AccountService.rememberedProfiles`). */
type ProfilesOf = (accountId: number, cookies: Readonly<Record<string, string>>) => ReplayProfile[];

/**
 * What the handler asks of the accounts: `AccountService.sessionOf` (null: no data directory, no accounts). LANE-D D4: and,
 * for `/account/replays`, `AccountService.rememberedProfiles` (read-only); absent, that path is not this handler's.
 */
export interface ReplaysAccounts {
  sessionOf(ticket: string): { accountId: number } | null;
  rememberedProfiles?(accountId: number, cookies: Readonly<Record<string, string>>): ReplayProfile[];
}

export interface ReplaysHttpOptions {
  /** `ALLOWED_ORIGINS`: the page origins answered (`lobbyHttp`'s rule). */
  allowedOrigins: readonly string[];
  /** `METRICS_TOKEN`: its bearer is the operator's, who sees every replay; unset or empty, nobody is. */
  metricsToken: string | undefined;
  /** `REPLAYS_DIR`; SA-9: null under the split with none (central records nothing; the hosted replays alone are listed). */
  dir: string | null;
  /**
   * SA-9 (SA.R24): the validated hosts' replays (`../replays.ts` `HostedReplays`), listed beside the local ones, each
   * entry with its `host`; absent, none (today's listing). They are fetched at their host's door, never here.
   */
  hosted?: HostedListing;
  /** How long a fetch's response may move no byte before it is cut (ms); absent, `REPLAYS_STREAM_IDLE_PLACEHOLDER`. */
  streamIdleMs?: number;
  /** MS-6 (MS.R2): every replay public -- the listing for anyone, the fetch's 302; absent, the W36.R2 rule (the header). */
  public?: PublicReplaysOptions;
  /** Lane NAMES: the listing's players as served (`ReplayPlayersRelabel`); absent, `public.store`'s, else as stored. */
  relabel?: ReplayPlayersRelabel;
  log?: (entry: Record<string, unknown>) => void;
}

/** SA-9: the hosted replays as the listing reads them: the rows naming an account, or every row (the operator's). */
export interface HostedListing {
  visibleTo(accountId: number): { hostId: string; row: HostedReplayRow }[];
  all(): { hostId: string; row: HostedReplayRow }[];
  /** MS-6: every host's row of one id (`HostedReplays.withId`). */
  withId?(id: string): { hostId: string; row: HostedReplayRow }[];
  /** MS-6: whether a host's last hello said `publicReplays` (`HostedReplays.publicOf`). */
  publicOf?(hostId: string): boolean;
  /** A host's door base from its last inventory (`HostedReplays.doorOf`). */
  doorOf?(hostId: string): string | null;
}

/** MS-6: where the public fetch and `publicReplayUrlFor` look a replay up. */
export interface PublicReplaySource {
  hosted?: HostedListing | undefined;
  store?: PublicReplaysStore | null | undefined;
  directory: PublicReplaysDirectory;
}

/**
 * MS-6: the host a public fetch of `id` goes to -- among every host holding the id (the hosted index and the persisted
 * rows; a revoked or unknown host none), the row nearest the start of the match `matchId` names, else the newest row
 * (then the host, for one answer) -- or `host-not-updated` when that host's hello did not say `publicReplays`, or null
 * when no row names the id. PR #753 fold review F2: a match `matchId` names takes only its own host's row (`host_id`),
 * never another host's however near its start -- null when its host holds none.
 *
 * E1a (LATER 1281, the mega sprint's tier 1 row 2; product track, an adaptation of our own servers' bookkeeping --
 * nothing the game does changes): a host renamed by revoke-and-add holds its
 * replays under its new id while its old matches name the revoked one, for ever. So when the match's own host is
 * REVOKED -- its record still on file, its operator read from it -- and holds no row, a live host's row of the id is
 * taken instead only when (a) that host is trusted (`hostTierOf`) and of the revoked record's `operator`, (b) the row
 * names the match's room (`game/<map>/<room>`, as `joinReplay` matches them) and (c) it starts within
 * `REPLAY_JOIN_TOLERANCE_MS_ADAPTATION` of the match's start. A live match host, a host with no record, or a match with
 * no map is today's F2 rule exactly.
 */
export function resolvePublicReplay(src: PublicReplaySource, id: string, matchId: string | null = null): { hostId: string } | { reason: 'host-not-updated' } | null {
  const starts = new Map<string, number>();
  const rooms = new Map<string, string>();                              // E1a: the room of the row each start is
  for (const h of src.hosted?.withId?.(id) ?? []) {
    const t = isoMs(h.row.startedAt);
    if (t !== null) { starts.set(h.hostId, t); rooms.set(h.hostId, h.row.room); }
  }
  for (const r of src.store?.replaysWithId(id) ?? []) if (!starts.has(r.host)) { starts.set(r.host, r.startedAt); rooms.set(r.host, r.room); }
  for (const hostId of [...starts.keys()]) {
    const rec = src.directory.get(hostId);
    if (!rec || rec.revoked !== undefined) starts.delete(hostId);
  }
  const match = matchId === null ? null : src.store?.matchRow(matchId) ?? null;
  if (match !== null) {
    const candidates = new Map(starts);
    for (const hostId of [...starts.keys()]) if (hostId !== match.hostId) starts.delete(hostId);
    // E1a: the revoked match host's successor (the doc above; LATER 1281) -- a product-track adaptation
    const gone = starts.size === 0 ? src.directory.get(match.hostId) : null;
    if (gone && gone.revoked !== undefined && typeof gone.operator === 'string' && gone.operator !== ''
      && typeof match.map === 'string' && typeof match.room === 'string') {
      const room = `game/${match.map}/${match.room}`;
      for (const [hostId, t] of candidates) {
        const rec = src.directory.get(hostId);
        if (rec && hostTierOf(rec as HostRecord) === 'trusted' && rec.operator === gone.operator   // hostTierOf reads `tier` and `modded` alone
          && rooms.get(hostId) === room && Math.abs(t - match.startedAt) <= REPLAY_JOIN_TOLERANCE_MS_ADAPTATION) starts.set(hostId, t);
      }
    }
  }
  if (starts.size === 0) return null;
  const near = (t: number): number => (match === null ? 0 : Math.abs(t - match.startedAt));
  const [hostId] = [...starts].sort(([ha, ta], [hb, tb]) => near(ta) - near(tb) || tb - ta || ha.localeCompare(hb))[0]!;
  return src.hosted?.publicOf?.(hostId) ? { hostId } : { reason: 'host-not-updated' };
}

/**
 * MS-6 (for MS-5's match route, the spec's B3 `replay`): central's public path of the replay `replayId` --
 * `/replays/<id>`, with `?match=<matchId>` when one is named (so two hosts' equal ids resolve to the match's) -- or null
 * when no host holds it or its host's hello did not say `publicReplays` (the spec's `available: false`).
 */
export function publicReplayUrlFor(src: PublicReplaySource, replayId: string, matchId?: string): string | null {
  if (!REPLAY_ID_PATTERN.test(replayId)) return null;
  const hit = resolvePublicReplay(src, replayId, matchId ?? null);
  if (hit === null || !('hostId' in hit)) return null;
  return `/replays/${replayId}${matchId !== undefined ? `?match=${encodeURIComponent(matchId)}` : ''}`;
}

/**
 * RB-6 (the replay batch; LCM-RP, a product-track adaptation): the public entry of the replay `id` -- the row of the host
 * `resolvePublicReplay` names (its hosted row, else its persisted one), written as the public listing writes it
 * (`hostedEntryOf`, `persistedEntryOf`: never `accounts`, `bytes`, a door or a host's name) -- or null exactly where the
 * public fetch is a 404 (no host holds it, or its host's hello did not say `publicReplays`). `statsApiHttp.ts` serves it.
 */
export function publicReplayEntry(src: PublicReplaySource, id: string, matchId: string | null = null): Record<string, unknown> | null {
  if (!REPLAY_ID_PATTERN.test(id)) return null;
  const hit = resolvePublicReplay(src, id, matchId);
  if (hit === null || !('hostId' in hit)) return null;
  const relabel = relabelOf(src.store);                                  // lane NAMES: as every listing serves them
  const h = src.hosted?.withId?.(id).find((x) => x.hostId === hit.hostId);
  if (h) return hostedEntryOf(h.hostId, h.row, relabel);
  const r = src.store?.replaysWithId(id).find((x) => x.host === hit.hostId);
  // lane NAMES: relabelled by the store, as stored; one it cannot attribute that still carries a deleted name, withheld
  return r && src.store?.storedReplayWithheld?.(r) !== true ? persistedEntryOf(r) : null;
}

/** MS-6: the longest `match` a fetch reads (a match row's id, `<room>-<serial>-<startedAt>`, is far shorter). */
const MATCH_ID_MAX = 128;

/**
 * Newest first by `startedAt`, then `endedAt`, then the id (a stable order for equal times); SA-9: then the host, a local
 * replay (no host) first, so two hosts' equal ids have one order. A local-only listing's order is today's.
 */
const newestFirst = (a: Place, b: Place): number =>
  b.startedAt.localeCompare(a.startedAt) || b.endedAt.localeCompare(a.endedAt) || a.id.localeCompare(b.id) || (a.host ?? '').localeCompare(b.host ?? '');

/** A listing's entry: the sidecar's public fields, never `accounts`, `bytes`, a path or the file's name. */
function entryOf(s: ReplaySidecar, relabel?: ReplayPlayersRelabel): Record<string, unknown> {
  const r = s.result;
  return {
    id: s.id, room: s.room, map: s.map, rules: s.rules, startedAt: s.startedAt, seconds: Math.round(s.ticks / TICK_HZ),
    ...(s.variant ? { variant: s.variant } : {}),              // DAY-VARIANT-REPLAYS: the sidecar's, absent for a plain room
    players: servedPlayers(s.players.map((p) => ({ name: p.name, team: p.team })), s.startedAt, s.accounts, relabel),   // lane NAMES
    // RV-4: the sidecar's result, field by field; absent in an older sidecar.
    ...(r ? { result: { round: r.round, winner: r.winner, wins: { seal: r.wins.seal, terrorist: r.wins.terrorist }, matchOver: r.matchOver } } : {}),
  };
}

/**
 * SA-9: a hosted replay's entry -- its row's public fields as a local entry's (`entryOf`), and `host`, its hostId; never
 * its `accounts` or `bytes`, nor its host's door (the grant's answer names that, SA.R24).
 */
function hostedEntryOf(hostId: string, r: HostedReplayRow, relabel?: ReplayPlayersRelabel): Record<string, unknown> {
  const x = r.result;
  return {
    id: r.id, room: r.room, map: r.map, rules: r.rules, startedAt: r.startedAt, seconds: Math.round(r.ticks / TICK_HZ),
    ...(r.variant ? { variant: r.variant } : {}),              // DAY-VARIANT-REPLAYS: the hosted row's, absent for a plain room
    players: servedPlayers(r.players.map((p) => ({ name: p.name, team: p.team })), r.startedAt, r.accounts, relabel),   // lane NAMES
    ...(x ? { result: { round: x.round, winner: x.winner, wins: { seal: x.wins.seal, terrorist: x.wins.terrorist }, matchOver: x.matchOver } } : {}),
    host: hostId,
  };
}

/** MS-6: a persisted row's entry (MS-4's `replays` table), as a hosted one's (`hostedEntryOf`): its times back in the server's form. */
function persistedEntryOf(r: ReplayRowOut): Record<string, unknown> {
  // lane NAMES: as stored -- the store relabels its copy at a deletion and at every intake (`DELETED_REPLAY_BY_ACCOUNT_ADAPTATION`)
  const players = Array.isArray(r.players) ? (r.players as unknown[]).filter((p): p is { name: unknown; team: unknown } => typeof p === 'object' && p !== null)
    .map((p) => ({ name: String(p.name), team: p.team === 'seal' || p.team === 'terrorist' ? p.team : null })) : [];
  const x = typeof r.result === 'object' && r.result !== null ? r.result as { round: unknown; winner: unknown; wins?: { seal?: unknown; terrorist?: unknown }; matchOver: unknown } : null;
  return {
    id: r.id, room: r.room, map: r.map, rules: r.rules, startedAt: new Date(r.startedAt).toISOString(), seconds: Math.round(r.ticks / TICK_HZ), players,
    ...(x ? { result: { round: x.round, winner: x.winner, wins: { seal: x.wins?.seal, terrorist: x.wins?.terrorist }, matchOver: x.matchOver } } : {}),
    ...(r.variant ? { variant: r.variant } : {}),              // REPLAY-MAP-VARIANT: the joined match's, absent for a plain match
    host: r.host,
  };
}

/** A place in the listing's order (`newestFirst`): what a cursor carries. SA-9: `host`, a hosted replay's hostId. */
interface Place { startedAt: string; endedAt: string; id: string; host?: string }

/** A hostId's form (RFC 7638's thumbprint, `directory.ts`): 43 base64url characters. */
const HOST_ID = /^[A-Za-z0-9_-]{43}$/;

/**
 * RV-4: the cursor after `s` -- its place, `<startedAt>|<endedAt>|<id>` as base64url; SA-9: `|<host>` after them for a
 * hosted replay's place (a local one's cursor is today's).
 */
export function replaysCursor(s: Place): string {
  return Buffer.from(`${s.startedAt}|${s.endedAt}|${s.id}${s.host !== undefined ? `|${s.host}` : ''}`, 'utf8').toString('base64url');
}

/**
 * The longest cursor: two times in the server's form (`isoMs`: 24 characters) and an id (`REPLAY_ID_PLACEHOLDER`), as
 * base64url. Not a chosen bound but the form's own length; a longer `before` is refused before it is decoded.
 */
const CURSOR_MAX = replaysCursor({ startedAt: '0000-00-00T00:00:00.000Z', endedAt: '0000-00-00T00:00:00.000Z', id: '0'.repeat(REPLAY_ID_PLACEHOLDER), host: '0'.repeat(43) }).length;

/**
 * RV-4: the place a `before` names, or null when it is not of a cursor's form: the canonical base64url of two times in
 * the server's form (`isoMs`) and an id (`REPLAY_ID_PATTERN`), '|' between. A sidecar whose times are not in the
 * server's form (none the server writes) cannot be a cursor's place (research 245 §8).
 */
export function readReplaysCursor(text: string): Place | null {
  if (text.length > CURSOR_MAX || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const parts = Buffer.from(text, 'base64url').toString('utf8').split('|');
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [startedAt, endedAt, id, host] = parts as [string, string, string, string | undefined];
  if (isoMs(startedAt) === null || isoMs(endedAt) === null || !REPLAY_ID_PATTERN.test(id)) return null;
  if (host !== undefined && !HOST_ID.test(host)) return null;
  const place: Place = host === undefined ? { startedAt, endedAt, id } : { startedAt, endedAt, id, host };
  return replaysCursor(place) === text ? place : null;          // one spelling per place
}

/** Whether `s` comes strictly after `place` in the listing's order (`newestFirst`). */
const after = (s: Place, place: Place): boolean => newestFirst(place, s) < 0;

const digest = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();

/** Who asks: the operator, an account, or nobody. */
type Viewer = { operator: true } | { operator: false; accountId: number | null };
const NOBODY: Viewer = { operator: false, accountId: null };

/** The `opts.http` handler of `/replays` and `/replays/<id>`; true when the path is its own. */
export function mountReplays(files: ReplaysReadFs, accounts: ReplaysAccounts | null, opts: ReplaysHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(opts.allowedOrigins);
  const operator = opts.metricsToken ? digest(opts.metricsToken) : null;
  // lane NAMES: every listing's players as served (ReplayPlayersRelabel) -- the option, else the public store's
  const relabel = opts.relabel ?? relabelOf(opts.public?.store);
  const log = opts.log ?? (() => undefined);
  const idleMs = opts.streamIdleMs ?? REPLAYS_STREAM_IDLE_PLACEHOLDER;
  const index = opts.dir === null ? null : new SidecarIndex(files, opts.dir);
  const hosted = opts.hosted;
  // MS-6 (MS.R2): the public routes -- their limiter is the public routes' rule (`REPLAYS_PUBLIC_RATE`), and none other
  const pub = opts.public ?? null;
  const pubNow = pub?.now ?? Date.now;
  const hits = new Map<string, number[]>();
  let swept = 0;
  const allow = (address: string, at: number): boolean => {
    if (at - swept >= REPLAYS_PUBLIC_RATE.windowMs) {
      swept = at;
      for (const [k, ts] of hits) if (at - ts[ts.length - 1]! >= REPLAYS_PUBLIC_RATE.windowMs) hits.delete(k);
    }
    const prev = (hits.get(address) ?? []).filter((t) => at - t < REPLAYS_PUBLIC_RATE.windowMs);
    if (prev.length >= REPLAYS_PUBLIC_RATE.limit) { hits.set(address, prev); return false; }
    prev.push(at);
    hits.set(address, prev);
    return true;
  };

  const viewerOf = (req: IncomingMessage): Viewer => {
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    if (!m) return NOBODY;
    if (operator && timingSafeEqual(digest(m[1]!), operator)) return { operator: true };
    const who = accounts?.sessionOf(m[1]!) ?? null;
    return who ? { operator: false, accountId: who.accountId } : NOBODY;
  };
  // REPLAYS-MINE: with `own` (`mine=1`) only the account test -- the operator and nobody are answered before the scan
  const sees = (v: Viewer, s: ReplaySidecar, own: boolean): boolean =>
    v.operator ? !own : (!own && pub !== null) || (v.accountId !== null && s.accounts.includes(v.accountId));

  /**
   * MS-6: a hosted replay's public fetch -- the host resolved (`resolvePublicReplay`), its door named (`replayUrlOf`), a
   * public grant minted: 302; 404 no row, 404 `host-not-updated`, 503 no door central can name.
   */
  const publicFetch = (id: string, query: string, reply: (http: number, body?: unknown, extra?: Record<string, string>) => void): void => {
    const p = pub!;
    const m = new URLSearchParams(query).get('match');
    const hit = resolvePublicReplay({ hosted, store: p.store, directory: p.directory }, id, m !== null && m.length > 0 && m.length <= MATCH_ID_MAX ? m : null);
    if (hit === null) { reply(404); return; }
    if (!('hostId' in hit)) { reply(404, { reason: hit.reason }); return; }
    const rec = p.directory.get(hit.hostId);
    const door = replayUrlOf(hosted?.doorOf?.(hit.hostId) ?? null, rec?.name ?? '', id, p.devDoors === true);
    if (door === null) { reply(503); return; }
    const { grant } = mintPublicGrant(p.keys, hit.hostId, id, pubNow());
    reply(302, null, { location: `${door}?grant=${grant}` });
  };

  // LANE-D D4: the profiles a browser holds (`AccountService.rememberedProfiles`); absent, `/account/replays` is not this handler's
  const remembered: ProfilesOf | null = accounts?.rememberedProfiles?.bind(accounts) ?? null;

  /**
   * LANE-D D4: `GET /account/replays` (the doc above, "My Replays over the profiles saved in this browser") -- the profile set
   * P from the bearer and the cookies, the rows whose accounts meet it, each entry's members of P, P itself; the listing's
   * room, cursor and limit after the filter.
   */
  const profilesRoute = (req: IncomingMessage, res: ServerResponse, profilesOf: ProfilesOf, url: string, q: number): void => {
    const op = 'profiles';
    // `accountHttp.ts`' rule with credentials: an allowed Origin, or the page's own same-origin GET; else 403, never `*`
    const gate = originGate(req, allowed);
    if (gate === null) {
      req.resume();
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      log({ level: 'info', msg: 'replays', op, http: 403 });
      return;
    }
    const cors: Record<string, string> = 'access-control-allow-origin' in gate ? { ...gate, 'access-control-allow-credentials': 'true' } : gate;
    const reply = (http: number, body: unknown = null): void => {
      res.writeHead(http, body === null ? cors : { ...cors, 'content-type': 'application/json' });
      res.end(body === null ? undefined : JSON.stringify(body));
      log({ level: 'info', msg: 'replays', op, http });
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET', 'access-control-allow-headers': 'authorization', 'access-control-max-age': '600' });
      res.end();
      return;
    }
    req.resume();
    if (req.method !== 'GET') { reply(405); return; }
    if (pub !== null && !allow(limitAddressKey(clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, pub.trustProxy === true)), pubNow())) { reply(429); return; }
    // The query, before the bearer is read (one answer for anyone): the listing's `limit`, `room` and `before`, and `profile`.
    const query = new URLSearchParams(q < 0 ? '' : url.slice(q + 1));
    let limit = REPLAYS_LIST_MAX_PLACEHOLDER, cursor: Place | null = null, only: number | null = null;
    const l = query.get('limit');
    if (l !== null) {
      if (!/^[1-9]\d{0,8}$/.test(l)) { reply(400); return; }
      limit = Math.min(Number(l), REPLAYS_LIST_MAX_PLACEHOLDER);
    }
    const room = query.get('room') || null;
    const b = query.get('before');
    if (b !== null) {
      cursor = readReplaysCursor(b);
      if (cursor === null) { reply(400); return; }
    }
    const asked = query.get('profile');
    if (asked !== null) {
      if (!PROFILE_ID.test(asked) || !Number.isSafeInteger(Number(asked))) { reply(400); return; }
      only = Number(asked);
    }
    // P: the bearer's account (required) and the profiles its browser's cookies hold -- nobody, a guest and the operator none
    let profiles: ReplayProfile[];
    try {
      const viewer = viewerOf(req);
      profiles = viewer.operator || viewer.accountId === null ? [] : profilesOf(viewer.accountId, parseCookies(req.headers.cookie));
    } catch (e: unknown) {
      reply(500);
      log({ level: 'error', msg: 'replays', op, error: e instanceof Error ? e.name : 'unknown' });
      return;
    }
    // `profile` outside P: the empty set, answered as a member with no replays is -- no file is read for it
    const want = new Set(profiles.filter((x) => only === null || x.id === only).map((x) => x.id));
    if (want.size === 0) { reply(200, { replays: [], profiles }); return; }
    const membersOf = (accts: readonly number[]): ReplayProfile[] => profiles.filter((x) => accts.includes(x.id));
    void (index ? index.all() : Promise.resolve({ found: [], orphans: [] })).then(({ found }) => {
      const items: { place: Place; room: string; entry: () => Record<string, unknown> }[] = [];
      // the local sidecars whose accounts meet the set (W36.R2's account test, over a set)
      for (const f of found) {
        if (!f.side.accounts.some((a) => want.has(a))) continue;
        items.push({ place: f.side as Place, room: f.side.room, entry: () => ({ ...entryOf(f.side, relabel), profiles: membersOf(f.side.accounts) }) });
      }
      // the hosted rows, asked per member (`visibleTo`), a row two members share once (its host and id)
      const listed = new Set<string>();
      for (const accountId of want) {
        for (const h of hosted?.visibleTo(accountId) ?? []) {
          const key = `${h.hostId} ${h.row.id}`;
          if (listed.has(key)) continue;
          listed.add(key);
          items.push({
            place: { startedAt: h.row.startedAt, endedAt: h.row.endedAt, id: h.row.id, host: h.hostId }, room: h.row.room,
            entry: () => ({ ...hostedEntryOf(h.hostId, h.row, relabel), profiles: membersOf(h.row.accounts) }),
          });
        }
      }
      // RV-4: the room, then the place after the cursor -- and only then the limit (the listing's own)
      const at = cursor;
      const rest = items.filter((x) => (room === null || x.room === room) && (at === null || after(x.place, at))).sort((x, y) => newestFirst(x.place, y.place));
      const list = rest.slice(0, limit);
      const replays = list.map((x) => x.entry());
      const last = list[list.length - 1];
      const next = rest.length > list.length && last ? replaysCursor(last.place) : null;
      reply(200, next !== null && readReplaysCursor(next) !== null ? { replays, next, profiles } : { replays, profiles });
    }).catch((e: unknown) => {
      if (!res.headersSent) reply(500); else res.destroy();
      log({ level: 'error', msg: 'replays', op, error: e instanceof Error ? e.name : 'unknown' });
    });
  };

  return (req, res) => {
    const url = req.url ?? '';
    const q = url.indexOf('?');
    const path = q < 0 ? url : url.slice(0, q);
    // LANE-D D4: the profiles' listing, beside the replays' routes -- this handler's only with accounts that can name them
    if (path === ACCOUNT_REPLAYS_PATH && remembered !== null) { profilesRoute(req, res, remembered, url, q); return true; }
    if (path !== '/replays' && !path.startsWith('/replays/')) return false;
    const op = path === '/replays' ? 'list' : 'fetch';
    // MU-S2: the shared origin decision -- an allowed Origin, or the page's own same-origin GET (`../originGate.ts`).
    // MS-6: with `public`, any other GET is answered too, `*` (the preflight keeps the gate).
    const gate = originGate(req, allowed);
    const cors = gate ?? (pub !== null && req.method === 'GET' ? { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } : null);
    if (cors === null) {
      req.resume();
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      log({ level: 'info', msg: 'replays', op, http: 403 });
      return true;
    }
    const reply = (http: number, body: unknown = null, extra: Record<string, string> = {}): void => {
      res.writeHead(http, body === null ? { ...cors, ...extra } : { ...cors, ...extra, 'content-type': 'application/json' });
      res.end(body === null ? undefined : JSON.stringify(body));
      log({ level: 'info', msg: 'replays', op, http });
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET', 'access-control-allow-headers': 'authorization', 'access-control-max-age': '600' });
      res.end();
      return true;
    }
    req.resume();
    if (req.method !== 'GET') { reply(405); return true; }
    // MS-6: the public routes' limiter, before anything is read
    if (pub !== null && !allow(limitAddressKey(clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, pub.trustProxy === true)), pubNow())) { reply(429); return true; }

    // The fetch's id, on the raw path, before anything else is read: exactly the id's form, or 404 (review focus 3).
    const id = op === 'fetch' ? path.slice('/replays/'.length) : null;
    if (id !== null && !REPLAY_ID_PATTERN.test(id)) { reply(404); return true; }
    // The listing's query.
    let room: string | null = null, limit = REPLAYS_LIST_MAX_PLACEHOLDER, cursor: Place | null = null, own = false;
    if (id === null) {
      const query = new URLSearchParams(q < 0 ? '' : url.slice(q + 1));
      const l = query.get('limit');
      if (l !== null) {
        if (!/^[1-9]\d{0,8}$/.test(l)) { reply(400); return true; }
        limit = Math.min(Number(l), REPLAYS_LIST_MAX_PLACEHOLDER);
      }
      room = query.get('room') || null;
      // RV-4: a cursor's form, or the bad request a bad `limit` is (before the bearer: one answer for anyone).
      const b = query.get('before');
      if (b !== null) {
        cursor = readReplaysCursor(b);
        if (cursor === null) { reply(400); return true; }
      }
      // REPLAYS-MINE: `mine=1` or absent; anything else the bad request a bad `limit` is (before the bearer)
      const m = query.get('mine');
      if (m !== null) {
        if (m !== '1') { reply(400); return true; }
        own = true;
      }
    }
    let viewer: Viewer;
    try {
      viewer = viewerOf(req);
    } catch (e: unknown) {
      reply(500);
      log({ level: 'error', msg: 'replays', op, error: e instanceof Error ? e.name : 'unknown' });
      return true;
    }
    // Nobody sees nothing: no file is read for them (W36.R2; MS-6: with `public`, anyone sees every replay).
    if (pub === null && !viewer.operator && viewer.accountId === null) {
      if (id === null) reply(200, { replays: [] }); else reply(404);
      return true;
    }
    // REPLAYS-MINE: the bearer's own -- nobody and the operator (no account) own none; no file is read for them
    if (own && (viewer.operator || viewer.accountId === null)) { reply(200, { replays: [] }); return true; }

    void (index ? index.all() : Promise.resolve({ found: [], orphans: [] })).then(async ({ found, orphans }) => {
      const mine = found.filter((f) => sees(viewer, f.side, own));
      if (id === null) {
        // SA-9: the hosted replays beside the local ones -- the rows naming who asks (the operator's, all), each its host's
        // (REPLAYS-MINE: with `own`, the account's rows only -- `own` has an account here, answered above otherwise)
        const theirs = !hosted ? [] : !own && (viewer.operator || pub !== null) ? hosted.all() : viewer.operator || viewer.accountId === null ? [] : hosted.visibleTo(viewer.accountId);
        const items: { place: Place; room: string; entry: () => Record<string, unknown> }[] = [
          ...mine.map((f) => ({ place: f.side as Place, room: f.side.room, entry: () => entryOf(f.side, relabel) })),
          ...theirs.map((h) => ({
            place: { startedAt: h.row.startedAt, endedAt: h.row.endedAt, id: h.row.id, host: h.hostId }, room: h.row.room,
            entry: () => hostedEntryOf(h.hostId, h.row, relabel),
          })),
        ];
        // MS-6: the persisted rows the hosted index does not hold (a host not re-inventoried since central started), from
        // the cursor's time on, one past the limit (so `next` is known); a revoked or unknown host's none
        // REPLAYS-MINE: skipped with `own` -- the table names no accounts (the header)
        if (pub?.store && !own) {
          const held = new Set(theirs.map((h) => `${h.hostId} ${h.row.id}`));
          const rows = pub.store.replaysNewest({ room, beforeStartedAt: cursor === null ? null : isoMs(cursor.startedAt), limit: limit + 1 });
          for (const r of rows) {
            const rec = pub.directory.get(r.host);
            if (held.has(`${r.host} ${r.id}`) || !rec || rec.revoked !== undefined) continue;
            // lane NAMES (DELETED_STORED_REPLAY_WITHHELD_ADAPTATION): a stored game row central cannot attribute that still
            // carries a deleted name
            if (pub.store.storedReplayWithheld?.(r) === true) continue;
            const place: Place = { startedAt: new Date(r.startedAt).toISOString(), endedAt: new Date(r.endedAt).toISOString(), id: r.id, host: r.host };
            items.push({ place, room: r.room, entry: () => persistedEntryOf(r) });
          }
        }
        // RV-4: who asks (`mine`, `theirs`), then the room, then the place after the cursor -- and only then the limit.
        const at = cursor;
        const rest = items.filter((x) => (room === null || x.room === room) && (at === null || after(x.place, at))).sort((a, b) => newestFirst(a.place, b.place));
        const list = rest.slice(0, limit);
        const replays = list.map((x) => x.entry());
        // `next` only when it reads back: a hand-written sidecar's time not in the server's form would make one the route
        // refuses (research 245 §8.1), so such a page is the last one.
        const last = list[list.length - 1];
        const next = rest.length > list.length && last ? replaysCursor(last.place) : null;
        const page = next !== null && readReplaysCursor(next) !== null ? { replays, next } : { replays };
        if (!viewer.operator) { reply(200, page); return; }
        // RE-8: the operator's listing adds the orphans (additive, W38.R1); a participant's never carries the key.
        const dirOf = room === null ? null : safeRoomKey(room);
        const lone = orphans.filter((o) => dirOf === null || o.dir === dirOf)
          .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.file.localeCompare(b.file)).slice(0, limit)
          .map((o) => ({ id: o.id, file: o.file, bytes: o.bytes, modifiedAt: o.modifiedAt }));
        reply(200, { ...page, orphans: lone });
        return;
      }
      const hit = mine.find((f) => f.side.id === id);
      if (!hit && pub !== null) { publicFetch(id, q < 0 ? '' : url.slice(q + 1), reply); return; }
      if (!hit) { reply(404); return; }
      // SA-9 P1: the file's stream (`serve.ts`, shared with a host's door): 404 when it is gone between the scan and the
      // read, a client that left meanwhile opens nothing, the idle cut, the descriptor always released.
      await serveReplayFile(files, hit.file, res, {
        headers: cors, idleMs,
        missing: () => reply(404),
        opened: () => log({ level: 'info', msg: 'replays', op, http: 200 }),
        stalled: () => log({ level: 'warn', msg: 'replays', op, error: 'stalled' }),
        failed: (err) => log({ level: 'error', msg: 'replays', op, error: err.name }),
      });
    }).catch((e: unknown) => {
      if (!res.headersSent) reply(500); else res.destroy();
      log({ level: 'error', msg: 'replays', op, error: e instanceof Error ? e.name : 'unknown' });
    });
    return true;
  };
}
