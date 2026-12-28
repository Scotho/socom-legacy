import { join } from 'node:path';
import { CROSSROADS_XMAS } from '@s2u/archive/mapNames';
import type { ReplayRetention } from '../../match/src/replay/files';
import { PIPE_SEAT_REFUSED_REASON_MAX, type DownMessage, type ForgeRecord, type PlacementRecord as PipeRecord, type ReportedGame as PipeGame, type UpMessage } from '../../match/src/pipe';
import { checkDeclaredPacks, readForgePacks, type DeclaredPack } from '../../match/src/pipe';   // CMV-3: a forge record's packs against the host's declaration
import { communityHelloTier, type HostTier } from './community';
import { discDigests, servedStems } from './discDigest';
import { startDoor, type Door, type DoorOptions } from './door';
import { MATCH_EXEC_ARGV, childEnv, closeReasonOfExit, doorBase, doorUrl, fatalWatch, forkMatch, heldSeparation, type MatchChild } from './games';
import { NodeKey } from './keys';
import { KeysDocument, httpKeysFetcher, keysUrl } from './keysDocument';
import {
  CONTROL_MAX_MESSAGE_BYTES, CONTROL_PROTOCOL_VERSION, HOST_REPORT_MS, HostLink, PLACE_REFUSED_REASON_MAX, connectHostLink, gameCloseDetail, heldPacks, placedByWelcome, type GameMessageType, type HostLinkConnection,
  type ForgePlacementRecord, type HostState, type PlaceAnswer, type PlacementRecord, type ReportedGame, type ResultEntry, type SeatRefusal, type Welcome,
} from './link';
import { Outbox, lockDataDir } from './outbox';
import { HOST_REPLAYS_DIR, HostReplays, replayRoute, rowOf } from './replays';
import { STANDING_ENTRY, roomDoorUrl } from './games';
import { FORGE_ENTRY } from './games';
import { fetchForgeLayout, forgeLayoutUrl } from './forgeLayout';
import { Notices, noticeHeldAt, watchNoticeFile, type Notice } from '../../match/src/notices';
import { HOST_NOTICES_FILE } from './cli/notice';
import type { TunnelGuard } from './tunnelReady';
import { startWatchdog, type Watchdog, type WatchdogOptions } from './watchdog';

/**
 * SA-5's skeleton, grown by SA-7c2 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R6, SA.R13, SA.R18,
 * SA.R21 (e); the brief's 7c): **the host's supervisor**. It reads its disc's digests and served stems, owns the control
 * link, the door and one match process per placed game:
 * - central's `place` is answered by forking the game's process (`games.ts`) with its record, central's key document and
 *   issuer (`boot`); at its `ready { port }` the door routes `/g/<game>` to it and `placed { door }` is answered
 *   (`DOOR_PUBLIC_URL`'s base; SA-27: required with a door, never guessed); refused -- `draining`, `no door`, `already
 *   here`, `full` (the cap), `map not served`, `no keys`, the process's `bootFailed` reason, `exited before ready`, `slow
 *   start` (no ready within `SPAWN_READY_WAIT_MS_ADAPTATION`, the process killed by its own handle), `tunnel down` (DD-2:
 *   its tunnel guard refuses, `TUNNEL_DOWN_REFUSAL`), `pipe fault` (SA-35: a
 *   throw while handling its message, the process killed by its own handle -- that game only, at any point of its life);
 * - the pipe relayed both ways: central's pushes to that game's process only (SA-38: a round's tell once, `onGame`); up,
 *   the seat holds and releases, the hand-over, the vote ban and the close to central, `status` into the report, `keysWanted` a refetch of the key document
 *   (`keys` to every process), `roundResult` signed and kept in the results outbox (SA-8a: `resultEntry`, `outbox.ts`;
 *   sent when live, resent after every welcome until central acks it), `replay` a sweep of the replays' retention (SA-9, `replays.ts`); a message for another
 *   game, or one that does not read, logged and dropped;
 * - a process's end: the door told the game ended, its holds released, central told `gameClosed` (its own, else 70
 *   `failed` and any other exit `crashed`, LATER 537 with the exit's `detail`: its code, signal and `fatal`, `fatalWatch`)
 *   -- only for a game it answered `placed` for;
 * - every hello and report list the games ready and still running, from the process table (a link's drop keeps them; a
 *   supervisor's own restart ends them, each process closing its game when its channel goes);
 * - the drain refuses placements and sends `drain` down the pipe (each game finishes its round and closes), then says
 *   bye; the stop sends it twice (the stop at once) and kills by its own handle a process still there after
 *   `SUPERVISOR_STOP_WAIT_MS_ADAPTATION`.
 * - SA-9: the games' replays under `<HOST_DATA_DIR>/replays` (`replays.ts`): each process's `REPLAYS_DIR`, swept here at
 *   the start and after each finish, served by the door at `/replays/<id>` behind central's replay grant.
 * - SA-7h (SA.R14): the **standing rooms** (`STANDING_MAPS`, `standing`): one standing process each (`STANDING_ENTRY`,
 *   `packages/match/src/standing.ts`), started once central has welcomed the host and the key document is held (central's
 *   origins in its env, no replays' directory: a standing room records none); `bootStanding` down; at its
 *   `standingReady` the door routes `/r/<room>` and the room is reported in `standing` with its door; its `standing`
 *   status, its seats held and released by the room's key, central's refusal of one down as `roomRefused`; the key
 *   document to it as to the games; the drain and the stop to it as to the games; its exit unroutes it, releases its
 *   holds, and is logged -- it is not restarted. It is not counted in the cap of games. A standing map the disc does not
 *   serve stops the start, named.
 * - SA-34 (the release review's B3): the door's `/health` is unhealthy while the control link is not welcomed; and a link
 *   that has not reached central for `HOST_LINK_LOST_EXIT_MS_ADAPTATION`, no player on the door, stops the supervisor and
 *   exits it `LINK_LOST_EXIT`, for compose to start it again in its front's current network namespace (HS-234: later, at
 *   `HOST_LINK_LOST_RECORDS_HOLD_MS_ADAPTATION`, while match records wait for central).
 * - SA-43c RESTART-NOTICE, Part 2: the operator's restart notices -- HOST_DATA_DIR's `host-notices.json`, written by
 *   `host.mjs notice restart` (`cli/notice.ts`), which `deploy/host/update-host.sh` runs before a swap -- polled
 *   (`match/src/notices.ts` `watchNoticeFile`) and each one written since this supervisor's start told once down every
 *   ready game's and standing room's pipe as `system` (its process tells every seat, the page draws the server's system
 *   message). The drain says nothing (the controller's ruling 1 of 2026-10-21: a `compose stop` or a box's shutdown is no
 *   restart); a notice written before the start is never told. The controller's ruling 2, built by LATER 261: the
 *   latest notice told is kept and sent again down a process's pipe at its `ready` while it holds (`noticeHeldAt`: a
 *   lead until its `restartAt`, a "now" `NOTICE_NOW_KEPT_MS_ADAPTATION`) -- no page is connected then, but its rooms
 *   keep it and tell each connection after its welcome, a lead's minutes as they stand.
 * Product track, an adaptation throughout.
 */

/**
 * An adaptation: how long a placement waits for its process's `ready` before the process is killed and the placement
 * refused (`slow start`). Under central's `PLACEMENT_WAIT_MS` (8 000), so the refusal reaches central before its own wait
 * ends and central tries the next host at once; SA-0 measured a map's load at 114-135 ms, so seven seconds is a process's
 * start and a slow disk with room to spare.
 */
export const SPAWN_READY_WAIT_MS_ADAPTATION = 7_000;

/**
 * An adaptation (XMAS-START-LIMIT; the owner's decision of 2026-12-21 in the main controller's seat: "Also give
 * Frostroads games alone a 15 s start limit on hosts, with central waiting to match. Stock maps unchanged."): the ready
 * wait of a Frostroads slot's match process -- a record whose `variants` name MP72 in its play list, as the OT.R251
 * check of `place` reads it. A Frostroads game took about 5-5.5 s from start to room on a fast PC, against the stock
 * 7 s. Under central's `EVENT_PLACEMENT_WAIT_MS_ADAPTATION` (16 000) by the stock pair's margin. Every other game keeps
 * `SPAWN_READY_WAIT_MS_ADAPTATION`.
 */
export const FROSTROADS_SPAWN_READY_WAIT_MS_ADAPTATION = 15_000;

/** The ready wait a record's process is given: Frostroads' (a variant position on MP72) or the stock one. */
export function spawnReadyWaitFor(record: { map: string; playlist?: readonly string[]; variants?: readonly number[] }): number {
  const maps = record.playlist ?? [record.map];
  return record.variants?.some((i) => maps[i]?.toUpperCase() === CROSSROADS_XMAS.stem)
    ? FROSTROADS_SPAWN_READY_WAIT_MS_ADAPTATION : SPAWN_READY_WAIT_MS_ADAPTATION;
}

/**
 * An adaptation: how long the stop waits, after its two drains down the pipe, for the processes to exit before it kills
 * those left by their own handles. A process told to stop at once closes its game and exits in well under a second.
 */
export const SUPERVISOR_STOP_WAIT_MS_ADAPTATION = 5_000;

/**
 * An adaptation (the batch review's F1): how long the stop waits, after its last resort (SIGKILL, which no process can
 * trap -- a ready match process traps SIGTERM as a drain, `match/src/main.ts`), for the exits; then it finishes anyway,
 * each process not reaped logged, so a stop is bounded even when an exit never arrives. Two seconds: a kill's exit comes
 * within milliseconds.
 */
export const SUPERVISOR_KILL_WAIT_MS_ADAPTATION = 2_000;

/**
 * LATER 537's review F1 (product track, an adaptation: our wire; nothing the game does changes): how long a close the
 * supervisor reports for a process that ended with none of its own waits, after the exit, for the process's stdout and
 * stderr to end (`MatchChild.onStreamsEnd`) -- Node's 'exit' can come before they drain, and V8 writes its heap abort's
 * line just before abort(), so the close's `fatal` is read once they have. Only `gameClosed` waits: the table, the door,
 * the holds and every wait on the exit (the ready wait, the drain, the stop) go on at the exit, as before; a stop sends a
 * held close before its bye. Half a second: the streams of an exited process end within milliseconds, but a stream held
 * open by anything else must not hold the close.
 */
export const SUPERVISOR_CLOSE_DETAIL_WAIT_MS_ADAPTATION = 500;

/**
 * SA-34 HOST-FRONT-HEALTH (the release review's B3), an adaptation: how long the control link may go without reaching
 * central -- no socket opened, from the supervisor's start or the link's last drop -- before the supervisor exits
 * `LINK_LOST_EXIT` for compose to start it again. The supervisor shares its front's network namespace (cloudflared's, or
 * Caddy's, `deploy/host/compose*.yaml`); a front that crashes and restarts gets a new one and leaves the supervisor on the
 * dead one, where no socket opens again, and only a restart of the supervisor joins the new one. Two minutes: four times
 * the reconnect backoff's cap (`HOST_RECONNECT_MAX_MS`, 30 s) and eight times SA-24's dead-path bound (15 s at worst), so
 * a central restart (seconds, SA-21) or a few failed tries never trips it; a socket central refuses (unknown, revoked, a
 * clock) still reached it, and a restart would not change a refusal, so it resets the bound.
 */
export const HOST_LINK_LOST_EXIT_MS_ADAPTATION = 120_000;

/**
 * HS-234 (OT.R268; product track, an adaptation): how long after the drop that exit is held while match records wait for
 * central. They are in this process's memory alone (`matchRecordQueue.ts`), so the exit would lose them, as it does not
 * the results (on disk, SA-25). Ten minutes: past an ordinary outage of central's, and still an end, since a supervisor
 * left on a dead front's namespace comes back only by its restart. With none waiting nothing is held.
 */
export const HOST_LINK_LOST_RECORDS_HOLD_MS_ADAPTATION = 600_000;

/**
 * SA-34: the supervisor's exit when its control link stayed down past `HOST_LINK_LOST_EXIT_MS_ADAPTATION` with no player
 * on its door -- 75, sysexits' `EX_TEMPFAIL` (a temporary failure: try again), apart from a refused start's 2 and the last
 * resort's 70 (`main.ts`). compose's `restart: unless-stopped` starts it again in its front's current namespace; its
 * durable outbox (SA-25) keeps every result central has not acked, resent at the next welcome.
 */
export const LINK_LOST_EXIT = 75;

/**
 * DD-2 "door down = not placeable" (product track, an adaptation: a host's own guard, nothing the game does changes): the
 * placement refusal while the host's tunnel guard refuses (`tunnelReady.ts`) -- checked after `draining` (a draining host
 * answers `draining`) and `no door`, and again after the placement's wait. It refuses new placements only: no drain, no
 * stop, no running match or standing room touched, no other state changed. Central reads a refusal's reason as free
 * text and asks the next host at once (`central/src/placement.ts` `placeRefused`).
 */
export const TUNNEL_DOWN_REFUSAL = 'tunnel down';

/** Central's game-token issuer, as each process verifies tokens against it (central's `GAME_TOKEN_ISSUER`, pinned). */
export const GAME_TOKEN_ISSUER = 's2u-central';

export type RoundResultUp = Extract<UpMessage, { t: 'roundResult' }>;
export type ReplayUp = Extract<UpMessage, { t: 'replay' }>;

/**
 * The review's F2 (OT.R55: a guest is "never in persisted stats or results"): why the supervisor keeps a result in no
 * outbox -- one naming a guest (a negative id, as central's `guestId.ts`; a lobby game seats none, so none is expected),
 * refused here, before any file holds it, and never sent (central would refuse it too) -- or null.
 */
export function resultRefusal(m: RoundResultUp): string | null {
  const seats = (m.result as unknown as { seats?: unknown }).seats;
  if (Array.isArray(seats) && seats.some((s) => Number.isInteger((s as { account?: unknown } | null)?.account) && ((s as { account: number }).account < 0))) {
    return 'names a guest';
  }
  return null;
}

/**
 * SA-8a (SA.R23 (4)): a match process's result as the outbox keeps it -- the raw report string made once,
 * `JSON.stringify({ game, match: { serial, startedAt }, key, result, info })` (`key` the round, `'end'` for the match's
 * result; SA-8b: and `starts`, the account lists by side, when the match process sent them), and the node key's
 * signature over it (`NodeKey.signResult`). Null for a result with no readable match id, or
 * one whose message would pass the link's bound (`CONTROL_MAX_MESSAGE_BYTES`): logged by the caller, never kept.
 */
export function resultEntry(key: NodeKey, m: RoundResultUp): ResultEntry | null {
  if (resultRefusal(m) !== null) return null;
  const r = m.result as unknown as { kind?: unknown; round?: unknown; match?: { room?: unknown; serial?: unknown; startedAt?: unknown } };
  const match = r.match;
  if (typeof match !== 'object' || match === null || match.room !== m.game) return null;
  const { serial, startedAt } = match;
  if (!Number.isSafeInteger(serial) || (serial as number) < 1 || !Number.isSafeInteger(startedAt) || (startedAt as number) < 0) return null;
  let k: number | 'end';
  if (r.kind === 'match') k = 'end';
  else if (r.kind === 'round' && Number.isSafeInteger(r.round) && (r.round as number) >= 1) k = r.round as number;
  else return null;
  const at = { serial: serial as number, startedAt: startedAt as number };
  // SA-8b: the start lists by side, when the match process sent them, signed with the rest (central counts from them)
  const raw = JSON.stringify({ game: m.game, match: at, key: k, result: m.result, info: m.info, ...(m.starts ? { starts: m.starts } : {}) });
  const e: ResultEntry = { hostId: key.hostId, game: m.game, match: at, key: k, raw, sig: key.signResult(raw) };
  const wire = JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, t: 'roundResult', game: e.game, match: e.match, key: e.key, raw: e.raw, sig: e.sig });
  return Buffer.byteLength(wire, 'utf8') <= CONTROL_MAX_MESSAGE_BYTES ? e : null;
}

export interface SupervisorOptions {
  /** OT.R251: whether this host offers Frostroads, as its edition says (`edition.ts` `offersSeasonalMap`); absent: it does not. */
  crossroadsXmasOffered?: () => boolean;
  /** Central's control URL (`wss://<central>/hosts/control`). */
  central: string;
  /** The node key's private text (`s2u-node-key.<d>`, the host's key file). Never logged. */
  privateKey: string;
  /** The release this host runs (SA.R8: the image's tag; `UNRELEASED_VERSION_ADAPTATION` unreleased). */
  version: string;
  region: string;
  /** Its cap of games at once (`HOST_CAP`, sized by SA-0's measure, SA.R10). */
  cap: number;
  /** The disc's root, the directory holding `RUN/` (each process's `SOCOM_DISC`). */
  disc: string;
  log?: (line: Record<string, unknown>) => void;
  /** The adapter; `connectHostLink` unless a test hands its own. */
  connect?: (url: string, link: HostLink) => HostLinkConnection;
  onSeatRefused?: (refusal: SeatRefusal) => void;
  /** SA-7c2: the door's settings (`doorEnv`'s); absent, no door and every placement refused. */
  door?: Omit<DoorOptions, 'log'> | undefined;
  /** SA-7c2: `DOOR_PUBLIC_URL`, the doors' base a placement answers; SA-27: required with a door (the start refuses without it). */
  doorPublic?: string | undefined;
  /** SA-7c2: the environment each process's is made from (`childEnv`); the supervisor's own unless a test hands one. */
  childEnv?: Readonly<Record<string, string | undefined>>;
  /**
   * SA-7c2: how a process is started; `forkMatch` over the match process's entry unless a test hands its own. LATER 537:
   * `seen` takes each line the process writes (the close's detail reads them, `fatalWatch`).
   */
  spawn?: (env: Record<string, string>, record: PipeRecord | ForgeRecord, seen: (line: string) => void) => MatchChild;
  /** PSYNC-3: the match process's entry `forkMatch` starts for a game, which the host's edition names (`hostMain.ts`). None: a game is not forked (it throws), never another edition's. */
  matchEntry?: string;
  /**
   * SA-7i P3: a placed forge lobby's layout -- fetched from central with the node key and checked at `place`'s digest
   * (`forgeLayout.ts`) unless a test hands its own; a throw is the placement's `layout` refusal.
   */
  fetchForgeLayout?: (game: number, digest: string) => Promise<string>;
  /** SA-7c2: the key document's fetch; over HTTP from central's control URL unless a test hands its own. */
  fetchKeys?: () => Promise<unknown>;
  /**
   * SA-7c2, SA-8a's seam: a round's result up the pipe. Absent (the supervisor's own): signed, kept in the outbox and sent
   * (`resultEntry`); a test hands its own to see the message alone.
   */
  onResult?: (m: RoundResultUp) => void;
  /**
   * SA-8a: the supervisor's data directory (`HOST_DATA_DIR`), where the results outbox lives (`outbox.ts`). Absent
   * (`main.ts` refuses that unless `OUTBOX=memory`, SA-25): the outbox in memory, one warning.
   */
  dataDir?: string | undefined;
  /** CHT-2: claimed on the hello. Absent is trusted (no field). */
  tier?: HostTier;
  /** CHT: community drain cap passed to each match process. Absent: the process default. */
  drainMaxMs?: number;
  /**
   * LATER 389: this release's bot navigation directory (`navigation.ts` `startHostNavigation`, under `dataDir`), each game's
   * `S2U_BOT_NAV_DIR`; absent, the host's own environment's passes through (development).
   */
  navDir?: string | undefined;
  /**
   * SA-25: `memory` -- the results outbox in memory even with a data directory (`OUTBOX=memory`: development and tests),
   * its warning naming why; else (`durable`, the default) on disk in `dataDir` when one is named.
   */
  outbox?: 'durable' | 'memory';
  /** SA-7c2, SA-9's seam: a replay written. Absent: the supervisor's own (SA-9: its retention swept after it). */
  onReplay?: (m: ReplayUp) => void;
  /**
   * SA-9 (SA.R9): the replays' retention (`REPLAYS_BUDGET_MB`, `REPLAYS_KEEP_DAYS`) over `<dataDir>/replays`. Absent, or
   * with no `budgetMb`: the default budget, as `hostEnv`'s unset one (LATER 900: 8192, bounded by the disk, R3136's floor,
   * R3139's spare); a `budgetMb` without `budgetDefault: true` is a set budget, as today's.
   */
  replaysRetention?: Partial<ReplayRetention>;
  now?: () => number;
  /** `spawnReadyWaitFor`'s wait (stock or Frostroads) and `SUPERVISOR_STOP_WAIT_MS_ADAPTATION` unless a test shortens them. */
  spawnReadyWaitMs?: number;
  stopWaitMs?: number;
  /** LATER 537's review F1: `SUPERVISOR_CLOSE_DETAIL_WAIT_MS_ADAPTATION` unless a test changes it. */
  closeDetailWaitMs?: number;
  /** `SUPERVISOR_KILL_WAIT_MS_ADAPTATION` unless a test shortens it. */
  killWaitMs?: number;
  /** SA-7h: the standing rooms' keys (`STANDING_MAPS`, `games.ts` `parseStandingMaps`); absent or empty, none. */
  standing?: readonly string[];
  /** SA-7h: how a standing room's process is started; `forkMatch` over `STANDING_ENTRY` unless a test hands its own. */
  spawnStanding?: (env: Record<string, string>, room: string) => MatchChild;
  /** SA-34: `HOST_LINK_LOST_EXIT_MS_ADAPTATION` unless a test shortens it. */
  linkLostExitMs?: number;
  /** HS-234: `HOST_LINK_LOST_RECORDS_HOLD_MS_ADAPTATION` unless a test shortens it. */
  linkLostRecordsHoldMs?: number;
  /** SA-34: the process's exit (`LINK_LOST_EXIT`, after the stop) unless a test hands its own. */
  exit?: (code: number) => void;
  /** SA-43c Part 2: how often `host-notices.json` is polled; `NOTICES_FILE_POLL_MS_ADAPTATION` (1 s) unless a test shortens it. */
  noticePollMs?: number;
  /** WM-43a: the watchdog's probe, period and hung age (`watchdog.ts`) unless a test changes them. */
  watchdog?: Pick<WatchdogOptions, 'probe' | 'periodMs' | 'hungMs' | 'probeTimeoutMs' | 'now'>;
  /**
   * DD-2: the tunnel guard (`tunnelReady.ts` `startTunnelGuard`, started by `main.ts` where rule (a) turns it on): while it
   * refuses, a placement is refused `TUNNEL_DOWN_REFUSAL`; the door's `/health` names it (`tunnel`); the stop stops it.
   * Absent (the guard off): nothing is refused for the tunnel and `/health` has no `tunnel`.
   */
  tunnel?: Pick<TunnelGuard, 'refusing' | 'health' | 'stop'>;
  /**
   * CMV-3 (the community-mods plan; the seam an operator's pack reader plugs into, the spec's CM-15 -- nothing here reads a
   * disk): the packs this host runs. Handed to the link (its hello declares them only on a `modded` claim, which no host
   * build makes yet: CMV-4), and held against a placed forge record's `packs` -- a need not declared exactly refuses the
   * placement `pack:<id>`. Absent (every host today): it holds none, so any record naming a pack is refused here.
   */
  declaredPacks?: () => readonly DeclaredPack[];
}

export interface Supervisor {
  hostId: string;
  link: HostLink;
  door: Door | null;
  state(): HostState;
  /**
   * LATER 531 (an adaptation: the wire's): the maps whose bot navigation graph this release now holds, finished
   * (`navigation.ts` `startHostNavigation`'s `onHeld`) -- into `HostState.navMaps`, reported at once when it changed. Only
   * with a navigation directory (`navDir`); without one the host reports no `navMaps`.
   */
  navMapsReady(maps: readonly string[]): void;
  /** Every process in the table: ready (placed) or still starting. */
  games(): { game: number; ready: boolean; pid: number | undefined }[];
  /** The drain (SA.R21 (e)): resolves once every process has gone and the link said bye. A second call is the stop. */
  drain(): Promise<void>;
  /** The stop: drain twice down the pipe, then kills by handle, then bye and the door closed. */
  stop(): Promise<void>;
  /**
   * HOST-LAST-RESORT (the close review's finding on the community tier's bounded last-exit record): every new placement
   * refused `draining` from now on -- the flag the drain, the stop and central's drain set, which `place` already reads --
   * and no game told to drain, no link closed, the door as it was. What else reads the flag reads it as for a draining
   * host: a standing room starts no more, and a drain of central's in the window skips its door and its log line (the
   * games are still told; the process exits within its bound). The last resort's, before its record (the review's F1).
   */
  refusePlacements(): void;
}

interface Proc {
  game: number;
  /** A lobby game's record, or SA-7i P3 a forge lobby's (`forge`). */
  record: PlacementRecord | ForgePlacementRecord;
  /** SA-7i P5: a forge lobby's last `forgeStatus`, its report's (`ReportedGame.forge`); null before one. */
  forge: Extract<UpMessage, { t: 'forgeStatus' }> | null;
  child: MatchChild;
  ready: boolean;
  status: ReportedGame | null;
  /** The process's own `gameClosed` came up (relayed once). */
  closed: boolean;
  /** LATER 537: what its lines said of its death so far (`fatalWatch`), for the close's detail. */
  fatal: ReturnType<typeof fatalWatch>;
  /** The placement's answer, while it waits. */
  answer: ((a: PlaceAnswer) => void) | null;
  /** SA-38: the last round's tell relayed down (`seatsTold`: its match's serial and start, and its round), or null. */
  told: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  exitedP: Promise<void>;
}

/** SA-7h: a standing room's process. */
interface RoomProc {
  room: string;
  child: MatchChild;
  ready: boolean;
  status: Extract<UpMessage, { t: 'standing' }>['room'] | null;
  exitedP: Promise<void>;
}

/**
 * SA-7i P3: a forge lobby's record, told apart by its `forge` member -- the link hands every record as a game's (its shape
 * checked as a game's: an id, a map) -- or null.
 */
function forgeRecordOf(record: PlacementRecord | ForgePlacementRecord): ForgePlacementRecord | null {
  return 'forge' in record ? record : null;
}

/**
 * CMV-3: a placed forge record's `packs` (untrusted until read) against what this host declares -- null to go on, else the
 * refusal: absent or empty, null (as before CMV-3); not a list, more than 64, or an entry `checkPackRef` refuses,
 * `packs:malformed` (`readForgePacks`); else the first need `checkDeclaredPacks` finds not declared exactly (id, version,
 * hash; its `expected` is `id@version#hash`, an id holding no `@`), `pack:<id>`, the whole id (`PLACE_REFUSED_REASON_MAX`
 * is 96; an id is at most 72).
 */
export function forgePackRefusal(raw: unknown, declared: readonly DeclaredPack[]): string | null {
  if (raw === undefined) return null;
  const packs = readForgePacks(raw);
  if (packs === null) return 'packs:malformed';
  const first = checkDeclaredPacks(declared, packs)[0];
  if (first === undefined) return null;
  const key = first.expected ?? '';
  const at = key.indexOf('@');
  return `pack:${at > 0 ? key.slice(0, at) : packs[0]!.id}`;
}

type StartService = (context: {
  env: Readonly<Record<string, string | undefined>>;
  dataDir: string | undefined;
  log: (line: Record<string, unknown>) => void;
}) => { stop(): void };

/** PSYNC-3, a service adaptation. The entry selects the edition once, independently of runtime settings. */
export function supervisorFor(edition: { kind: 'local' } | { kind: 'hosted'; start: StartService }) {
  if (edition?.kind === 'local') return (opts: SupervisorOptions) => runSupervisor(opts, null);
  if (edition?.kind !== 'hosted') throw new Error('Missing supervisor edition');
  const start = edition.start;
  if (typeof start !== 'function') throw new Error('Missing hosted supervisor service');
  return (opts: SupervisorOptions) => runSupervisor(opts, start);
}

/** Only local callers opt in here. The hosted entry must supply its service. */
export const startLocalSupervisor = supervisorFor({ kind: 'local' });

/** Reads the disc, starts the door, then opens the control link. Throws on a private key that will not import (naming none of it). */
async function runSupervisor(opts: SupervisorOptions, startService: StartService | null): Promise<Supervisor> {
  // SA-27 DOOR-CONFIG: a door answers placements at DOOR_PUBLIC_URL's base only -- none named, no start (no fallback)
  if (opts.door && (opts.doorPublic === undefined || opts.doorPublic === '')) {
    throw new Error('DOOR_PUBLIC_URL is not set: a supervisor with a door answers its placements at that base, never a guess from its name');
  }
  const key = NodeKey.import(opts.privateKey);
  const digests = await discDigests(opts.disc);
  const stems = servedStems(Object.keys(digests));
  const xmasOffered = opts.crossroadsXmasOffered?.() ?? false;   // OT.R251: read once, at the start
  // SA-7h: a standing room on a map this disc does not serve stops the start, before the door or the link
  const unserved = (opts.standing ?? []).filter((room) => !stems.includes(room.split('/')[0]!));
  if (unserved.length > 0) throw new Error(`STANDING_MAPS names a map the disc does not serve: ${unserved.join(', ')}`);
  const log = (line: Record<string, unknown>): void => opts.log?.(line);
  const now = opts.now ?? Date.now;
  const startedAt = now();                                                // SA-43c Part 2: a notice older than this is never told
  const procs = new Map<number, Proc>();
  /** LATER 537's review F1: each close held for its process's streams, by game -- sent now by its entry (the stop's). */
  const heldCloses = new Map<number, () => void>();
  const rooms = new Map<string, RoomProc>();                              // SA-7h: the standing rooms' processes
  let standingStarted = false;
  let origins: readonly string[] = [];
  let welcomed: Welcome | null = null;
  let draining = false;
  /** SA-28: the processes told `drain` once -- by central's drain, or the operator's -- never told it again but to stop. */
  const toldDrain = new WeakSet<MatchChild>();
  let stopping = false;
  let lastKeys = '';
  /**
   * LATER 531: the maps whose bot navigation graph this release holds, finished (`navMapsReady`) -- `[]` until told; null
   * with no navigation directory (development: the host's own `S2U_BOT_NAV_DIR`, not known here), no `navMaps` reported.
   */
  let navMaps: string[] | null = opts.navDir !== undefined ? [] : null;

  // SA-8a: the results outbox, read back before the link opens (its first welcome resends what a restart left unacked);
  // the review's F6: its directory locked first -- a second supervisor on it refuses to start, naming it
  const lock = opts.dataDir ? lockDataDir(opts.dataDir, log) : null;
  let route: ReturnType<typeof replayRoute> | null = null;
  let outbox: Outbox;
  let door: Door | null;
  let replays: HostReplays | null;
  let watchdog: Watchdog | null = null;                                  // WM-43a: made with the door's readers, below
  try {
    outbox = opts.outbox === 'memory'
      ? Outbox.open({ dir: undefined, hostId: key.hostId, log, memoryReason: 'OUTBOX=memory' })   // SA-25: said, never a default
      // SA-42: a result the disk refuses is held in memory and sent (`holdUnwritten`), retried, and the door's /health
      // says `outboxFailing` while the outbox fails (the door is started below; no append runs before it)
      : Outbox.open({ dir: opts.dataDir, hostId: key.hostId, log, holdUnwritten: true, onFailing: (failing) => door?.outboxFailing(failing) });
    // SA-9 (SA.R9, SA.R24): the games' replays under the data directory -- each process writes there, this supervisor
    // alone sweeps it (at the start, after each finish) and its door serves it behind central's grant. No data directory
    // (development): the host's own REPLAYS_DIR passes to the processes as before, and the door serves none.
    replays = opts.dataDir ? new HostReplays({
      dir: join(opts.dataDir, HOST_REPLAYS_DIR), log, now,
      // SA-39's narrow re-check, medium 1: separated, every replay served is the match user's file (one link, its uid)
      owner: heldSeparation()?.uid,
      ...(opts.replaysRetention ? { retention: opts.replaysRetention } : {}),
      // SA-9 P4: told to central when live; else the next welcome's inventory leaves them out
      onGone: (ids) => { log({ level: 'info', msg: 'replays swept', count: ids.length }); link.replayGone(ids); },
    }) : null;
    // SA-9: the door's replays' route, set below once the key document and the replays' directory are held
    door = opts.door ? await startDoor({ ...opts.door, log, replays: (req, res, ctx) => route?.(req, res, ctx) ?? false }) : null;
  } catch (err) {
    lock?.release();
    throw err;
  }
  const keys = new KeysDocument({ fetch: opts.fetchKeys ?? httpKeysFetcher(keysUrl(opts.central)), now, log });
  if (replays) {
    route = replayRoute({ replays, hostId: key.hostId, iss: GAME_TOKEN_ISSUER, keys: () => keys.current(), refreshKeys: () => keys.refresh(), now, log });
  }

  const reported = (): ReportedGame[] => [...procs.values()].filter((p) => p.ready && !p.child.exited).map((p) => (p.forge ? {
    // SA-7i P5: a forge lobby's report -- its players and launch in the game's own fields, its seats' accounts in `forge`
    game: p.game, map: p.record.map, rules: 'classic', round: 0, players: p.forge.players, spectators: p.forge.spectators, launched: p.forge.launched,
    host: null, seats: [], forge: { state: p.forge.state, seats: p.forge.seats, pending: p.forge.pending, handed: p.forge.handed },
  } : p.status ?? {
    game: p.game, map: p.record.map, rules: 'classic', round: 0, players: 0, spectators: 0, launched: false, host: 'forge' in p.record ? null : p.record.host, seats: [],
  }));
  const state = (): HostState => {
    const games = reported();
    return {
      version: opts.version, region: opts.region, cap: opts.cap, stems: [...stems], digests: { ...digests }, games, standing: standingNow(),
      // SA-7h: the rooms' too. BOTS-LAND (OT.R81): a game's CPUs are counted in its `players` (central's list counts every
      // seat) but are no users -- the universe's count is people, so they are taken out here
      users: [...games, ...standingNow()].reduce((n, g) => n + g.players - ((g as { bots?: number }).bots ?? 0) + g.spectators, 0),
      // LATER 531: with this release's navigation directory, the maps whose graph it holds ([] while it builds)
      ...(navMaps !== null ? { navMaps: [...navMaps] } : {}),
      ...communityHelloTier(opts.tier ?? 'trusted'),
    };
  };
  const navMapsReady = (maps: readonly string[]): void => {
    if (navMaps === null) return;                                          // no navigation directory: nothing said
    navMaps = [...maps];
    link.changed();                                                        // reported at once when it changed (the link compares)
  };
  log({ level: 'info', msg: 'supervisor', hostId: key.hostId, version: opts.version, region: opts.region, cap: opts.cap, stems, files: Object.keys(digests).length, door: door?.port ?? null });

  /** Sends the key document to every process: when it changed since the last sent, or always (`force`, a `keysWanted`). */
  const pushKeys = (doc: unknown, force = false): void => {
    if (doc === null) return;
    const text = JSON.stringify(doc);
    if (text !== lastKeys || force) {
      lastKeys = text;
      for (const p of procs.values()) p.child.send({ t: 'keys', keys: doc });
      for (const r of rooms.values()) r.child.send({ t: 'keys', keys: doc });   // SA-7h
    }
    if (welcomed && !standingStarted) startStanding(doc);                 // SA-7h: after the first welcome, booted with it
  };

  // ---- SA-43c RESTART-NOTICE, Part 2: the operator's restart notices told to the games ----

  /** LATER 261 (ruling 2): the latest notice told, for a process ready while it holds; null before any. */
  let activeNotice: Notice | null = null;
  /** A notice's `system` down the pipe: its lead's `restartAt` with it, for the rooms to keep (LATER 261). */
  const systemOf = (severity: number, text: string, restartAt: number | undefined): DownMessage =>
    ({ t: 'system', severity, text, ...(restartAt !== undefined ? { restartAt } : {}) });
  /**
   * A notice down every ready process's pipe -- each game's, each standing room's -- as `system`. A process not ready yet
   * has no seat to tell (its match process drops it before it listens): it is told at its ready (`tellActive`). Never
   * called by the drain or the stop (the controller's ruling 1).
   */
  function tellSystem(n: Notice): void {
    activeNotice = n;
    const m = systemOf(n.severity, n.text, n.restartAt);
    for (const p of procs.values()) if (p.ready && !p.child.exited) p.child.send(m);
    for (const r of rooms.values()) if (r.ready && !r.child.exited) r.child.send(m);
  }
  /**
   * LATER 261 (the controller's ruling 2, its gap closed): a process ready while the latest notice holds
   * (`noticeHeldAt`) is told it at its ready -- no page is connected yet, but its rooms keep it and tell each connection
   * after its welcome (`Room.tellSystem`, `hello`), a lead's minutes recomputed there from `restartAt`. The text sent is
   * the one holding now.
   */
  function tellActive(child: MatchChild): void {
    const n = activeNotice;
    const held = n ? noticeHeldAt(n, now()) : null;
    if (n && held) child.send(systemOf(held.severity, held.text, n.restartAt));
  }

  const settle = (p: Proc, a: PlaceAnswer): void => {
    if (p.timer) clearTimeout(p.timer);
    p.timer = null;
    const answer = p.answer;
    p.answer = null;
    answer?.(a);
  };

  /** One message up a process's pipe. */
  const up = (p: Proc, m: UpMessage | null): void => {
    if (m === null) { log({ level: 'warn', msg: 'a pipe message that does not read: ignored', game: p.game }); return; }
    if ('game' in m && m.t !== 'status' && m.game !== p.game) { log({ level: 'warn', msg: 'a pipe message for another game: ignored', game: p.game, t: m.t, named: m.game }); return; }
    switch (m.t) {
      case 'ready': {
        if (p.ready || !door) return;
        // the batch review's F5: a ready after its placement was refused (the slow start) answers nothing and routes nothing
        if (!p.answer) { log({ level: 'warn', msg: 'a ready after its placement was refused: ignored', game: p.game }); return; }
        door.route(p.game, m.port);
        watchdog?.watch(p.game, m.port);                                  // WM-43a: asked for its /health from now
        log({ level: 'info', msg: 'match ready', game: p.game, port: m.port });   // BOP-3b: an operator instrument (the perf runner's way to the child's /metrics)
        p.ready = true;
        settle(p, { door: doorUrl(opts.doorPublic, welcomed?.name ?? '', p.game) });
        tellActive(p.child);                                              // LATER 261 (ruling 2): placed while a notice holds
        link.changed();
        return;
      }
      case 'bootFailed': settle(p, { refused: m.reason.slice(0, PLACE_REFUSED_REASON_MAX) }); return;
      case 'status': {
        if (m.game.game !== p.game) { log({ level: 'warn', msg: 'a pipe message for another game: ignored', game: p.game, t: m.t, named: m.game.game }); return; }
        p.status = m.game as PipeGame;
        link.changed();
        return;
      }
      case 'forgeStatus': p.forge = m; link.changed(); return;          // SA-7i P5: a forge lobby's state, into its report
      case 'forgeKicked': link.forgeKicked(p.game, m.req, m.answer, m.account); return;   // SA-7i's last review F2
      case 'forgeLocked': link.forgeLocked(p.game, m.rev, m.seated); return;               // SA-7i's last re-check
      case 'forgeHostLeft': { const { t: _t, game: _g, ...left } = m; link.forgeHostLeft(p.game, left); return; }   // SA-7i's re-check
      case 'seatHeld': link.hold({ account: m.account, game: p.game }); return;
      case 'seatReleased': link.release(m.account, p.game, m.left); return;
      case 'hostHandOver': link.handOver(p.game, m.host); return;
      case 'voteBan': link.voteBan(p.game, m.account); return;
      case 'seatPlaying': link.seatPlaying(p.game, m.account); return;   // SEAT_CLAIM_ADAPTATION: a queue's promotion, for central
      case 'gameClosed': {
        if (p.closed) return;
        p.closed = true;
        if (p.ready) { door?.ended(p.game); link.gameClosed(p.game, m.reason); }
        return;
      }
      case 'roundResult': {
        if (opts.onResult) { opts.onResult(m); return; }
        // SA-8a (SA.R23 (1), (4)): signed once, appended and synced, then sent when live (else at the next welcome); SA-42:
        // one the disk refuses is held in memory and sent all the same (central's ack its only keeping), false only past the cap
        const refusal = resultRefusal(m);
        if (refusal !== null) { log({ level: 'warn', msg: 'a round result not kept', why: refusal, game: p.game }); return; }   // no ids logged
        const e = resultEntry(key, m);
        if (!e) { log({ level: 'error', msg: 'a round result that does not read: not kept', game: p.game, kind: (m.result as { kind?: unknown }).kind }); return; }
        if (outbox.add(e)) link.result(e);
        return;
      }
      case 'replay':
        if (opts.onReplay) { opts.onReplay(m); return; }
        // SA-9: a finish -- its row told to central (when live; else the next welcome's inventory carries it), then the
        // retention, as today's server sweeps after each finish
        log({ level: 'info', msg: 'a replay written', game: p.game });
        if (replays) {
          const r = replays;
          void r.find(m.id).then((hit) => { if (hit) link.replay(rowOf(hit.side)); }, () => undefined).finally(() => r.sweep());
        }
        return;
      case 'matchRecord': link.matchRecord(m); return;                  // MS-3 (MS.R4): to central, while its welcome takes them
      case 'keysWanted':
        // the refetch at most once a KEYS_REFETCH_MIN_MS_ADAPTATION (`KeysDocument`); the document held sent to every process
        void keys.refresh().then((doc) => pushKeys(doc, true));
        return;
      default:
        return;
    }
  };

  /**
   * SA-35 (the release review's H1): a throw while handling one process's message (a `ready` port the door will not route,
   * say) ends that game only, never the supervisor with every game: its placement refused if it still waits (`pipe
   * fault`), the process killed by its own handle -- SIGKILL, as the stop's last resort (a ready process traps SIGTERM as
   * a drain) -- and its exit (`gone`) does the rest, as for any process's end. Logged with the message's type and the
   * error's class only (as `lastResort`: never its message).
   */
  const faulted = (p: Proc, m: UpMessage | null, e: unknown): void => {
    log({ level: 'error', msg: 'a pipe message the supervisor could not handle: its game ended', game: p.game, t: m?.t ?? null, error: e instanceof Error ? e.constructor.name : typeof e });
    settle(p, { refused: 'pipe fault' });
    p.child.kill('SIGKILL');
  };

  /** A process's exit: its answer refused, the door told, its holds released, central told when it had no close of its own. */
  const gone = (p: Proc, code: number | null, signal: string | null): void => {
    if (p.answer) settle(p, { refused: p.timer === null ? 'slow start' : 'exited before ready' });
    if (p.timer) clearTimeout(p.timer);
    procs.delete(p.game);
    watchdog?.unwatch(p.game);                                            // WM-43a: gone, no longer asked or counted
    if (p.ready) {
      door?.ended(p.game);
      for (const h of link.holds()) if (h.game === p.game) link.release(h.account, p.game);
      if (!p.closed) {
        p.closed = true;
        const reason = closeReasonOfExit(code, signal);
        // LATER 537: central told the exit's detail too -- its code, its signal and what its lines named (never their text);
        // its review F1: once the process's streams have ended (its last lines read), or past the wait, or at the stop
        let timer: ReturnType<typeof setTimeout> | null = null;
        let told = false;
        const tell = (): void => {
          if (told) return;
          told = true;
          if (timer) clearTimeout(timer);
          if (heldCloses.get(p.game) === tell) heldCloses.delete(p.game);
          const detail = gameCloseDetail(code, signal, p.fatal.fatal ?? undefined);
          log({ level: reason === 'failed' ? 'warn' : 'error', msg: 'a match process ended with no close of its own', game: p.game, code, signal, reason, fatal: detail.fatal ?? null });
          link.gameClosed(p.game, reason, detail);
        };
        if (p.child.onStreamsEnd) {
          heldCloses.set(p.game, tell);
          timer = setTimeout(tell, opts.closeDetailWaitMs ?? SUPERVISOR_CLOSE_DETAIL_WAIT_MS_ADAPTATION);
          p.child.onStreamsEnd(tell);
        } else tell();
      }
    }
    log({ level: 'info', msg: 'match process exited', game: p.game, code, signal });
    link.changed();
  };

  const place = async (record: PlacementRecord): Promise<PlaceAnswer> => {
    if (draining || stopping) return { refused: 'draining' };
    if (!door) return { refused: 'no door' };
    if (opts.tunnel?.refusing()) return { refused: TUNNEL_DOWN_REFUSAL };   // DD-2: new placements only, nothing else changed
    if (procs.has(record.game)) return { refused: 'already here' };
    if (procs.size >= opts.cap) return { refused: 'full' };
    // SA-7i P3: a forge lobby's archives must all be on this disc (its base named, so central reads the base's refusal)
    const forge = forgeRecordOf(record);
    if (forge) {
      const missing = forge.forge.archives.find((a) => !Object.prototype.hasOwnProperty.call(digests, `RUN/${a.toUpperCase()}.ZDB`));
      if (missing !== undefined) return { refused: `base:${missing.toUpperCase()}`.slice(0, PLACE_REFUSED_REASON_MAX) };
      // CMV-3: the packs it names, each declared by this host exactly -- before the layout is fetched (none without a declaration)
      const packs = forgePackRefusal((forge.forge as { packs?: unknown }).packs, heldPacks(opts.declaredPacks));   // the fold: a broken reader holds none
      if (packs !== null) return { refused: packs.slice(0, PLACE_REFUSED_REASON_MAX) };
    } else if (!(record.playlist ?? [record.map]).every(map => stems.includes(map.toUpperCase()))) return { refused: 'map not served' };
    // OT.R251 (a deploy adaptation): Frostroads, MP72's alternate slot, only where this host offers it -- open, and its two
    // files beside the bundles (`match/src/crossroadsXmasFiles.ts`); central then asks another host. Plain MP72 as before.
    else if (record.variants?.some((i) => (record.playlist ?? [record.map])[i]?.toUpperCase() === CROSSROADS_XMAS.stem) && !xmasOffered) {
      return { refused: 'map not served' };
    }
    const doc = keys.current() ?? await keys.refresh();
    if (doc === null) return { refused: 'no keys' };
    // SA-7i P4: a forge lobby's layout, fetched from central with the node key at `place`'s digest
    let layout = '';
    if (forge) {
      try {
        layout = await (opts.fetchForgeLayout ?? ((game, digest) => fetchForgeLayout({ url: forgeLayoutUrl(opts.central, game), key, game, digest, now })))(forge.game, forge.forge.digest);
      } catch (e) {
        log({ level: 'warn', msg: 'a forge lobby\'s layout not taken: refused', game: forge.game, error: e instanceof Error ? e.message.slice(0, 120) : typeof e });
        return { refused: 'layout' };
      }
    }
    if (draining || stopping) return { refused: 'draining' };
    if (opts.tunnel?.refusing()) return { refused: TUNNEL_DOWN_REFUSAL };   // DD-2: a tunnel gone down during the wait
    if (procs.has(record.game)) return { refused: 'already here' };
    if (procs.size >= opts.cap) return { refused: 'full' };
    // the batch review's F7: a running game's ALLOWED_ORIGINS are fixed at its spawn (central's at that welcome); today
    // central's cannot change without its restart, which welcomes every host again for the games spawned after
    // SA-7i P3: a forge room records nothing (FG.R20), so a forge process has no replays' directory
    const made = childEnv(opts.childEnv ?? process.env, { disc: opts.disc, origins, navDir: opts.navDir, tier: opts.tier ?? 'trusted', ...(replays && !forge ? { replaysDir: replays.dir } : {}) });
    if (opts.tier === 'community' && opts.drainMaxMs !== undefined) made.DRAIN_MAX_MS = String(opts.drainMaxMs);
    const { REPLAYS_DIR: _forgeReplays, ...forgeVars } = made;
    const env = forge ? forgeVars : made;
    const pipeRecord = record as unknown as PipeRecord | ForgeRecord;
    const matchEntry = (): string => {
      if (opts.matchEntry === undefined) throw new Error('no match entry: the host names the one its edition runs (matchEntry)');
      return opts.matchEntry;
    };
    const fatal = fatalWatch();                                          // LATER 537: each line seen, for the close's detail
    const child = (opts.spawn ?? ((e, _r, seen) => forkMatch({
      entry: forge ? FORGE_ENTRY : matchEntry(), execArgv: MATCH_EXEC_ARGV, env: e, onLine: (line) => { seen(line); log({ game: record.game, line }); },
    })))(env, pipeRecord, (line) => fatal.line(line));
    let resolveExit!: () => void;
    const p: Proc = {
      game: record.game, record, forge: null, child, ready: false, status: null, closed: false, fatal, answer: null, timer: null, told: null,
      exitedP: new Promise<void>((ok) => { resolveExit = ok; }),
    };
    procs.set(record.game, p);
    const answered = new Promise<PlaceAnswer>((ok) => { p.answer = ok; });
    const readyWait = opts.spawnReadyWaitMs ?? spawnReadyWaitFor(record);   // XMAS-START-LIMIT: Frostroads' 15 s, else 7 s
    p.timer = setTimeout(() => {
      log({ level: 'warn', msg: 'a match process not ready in time: killed', game: p.game, ms: readyWait });
      settle(p, { refused: 'slow start' });                              // the batch review's F5: refused now, not at its exit
      child.kill();
    }, readyWait);
    child.onMessage((m) => { try { up(p, m); } catch (e) { faulted(p, m, e); } });   // SA-35: that game only
    child.onExit((code, signal) => { gone(p, code, signal); resolveExit(); });
    if (forge) child.send({ t: 'bootForge', record: forge, layout, keys: doc, iss: GAME_TOKEN_ISSUER, host: key.hostId });   // SA-7i P3
    else {
      child.send({ t: 'boot', record: pipeRecord as PipeRecord, keys: doc, iss: GAME_TOKEN_ISSUER, host: key.hostId });   // SA-29
      if (updatePending) child.send({ t: 'updatePending', pending: true });   // OBF-4: placed while this host's update is pending
      if (welcomed?.matchRecords === true) child.send({ t: 'matchRecords' });   // MS-3 (MS.R4): central's hello flag, at the start
      if (seatClaimsTold) child.send({ t: 'seatClaims', on: true });           // SEAT_CLAIM_ADAPTATION: central takes `seatPlaying`; the room's claims open with it
    }
    lastKeys = lastKeys || JSON.stringify(doc);
    return answered;
  };

  // ---- SA-7h: the standing rooms ----

  /** Each standing room's state as reported (its door added), once its process listens. */
  function standingNow(): HostState['standing'] {
    return [...rooms.values()].filter((r) => r.ready && !r.child.exited).map((r) => ({
      ...(r.status ?? { room: r.room, map: r.room.split('/')[0]!, rules: 'classic', round: 0, players: 0, spectators: 0, seats: [] }),
      door: roomDoorUrl(opts.doorPublic, welcomed?.name ?? '', r.room),
    }));
  }

  /** One message up a standing room's pipe. */
  const upRoom = (r: RoomProc, m: UpMessage | null): void => {
    if (m === null) { log({ level: 'warn', msg: 'a pipe message that does not read: ignored', room: r.room }); return; }
    const named = m.t === 'standing' ? m.room.room : 'room' in m && typeof m.room === 'string' ? m.room : r.room;
    if (named !== r.room) { log({ level: 'warn', msg: 'a pipe message for another room: ignored', room: r.room, t: m.t }); return; }
    switch (m.t) {
      case 'standingReady':
        if (r.ready || !door) return;
        door.routeRoom(r.room, m.port);
        watchdog?.watch(r.room, m.port);                                  // WM-43a, the batch review's B2: a room's process too
        r.ready = true;
        log({ level: 'info', msg: 'standing room ready', room: r.room });
        tellActive(r.child);                                              // LATER 261 (ruling 2): ready while a notice holds
        link.changed();
        return;
      case 'standing': r.status = m.room; link.changed(); return;
      case 'roomHeld': link.hold({ account: m.account, game: r.room }); return;
      case 'roomReleased': link.release(m.account, r.room, m.left); return;
      case 'keysWanted': void keys.refresh().then((doc) => pushKeys(doc, true)); return;
      default: log({ level: 'warn', msg: 'a message a standing room does not send: ignored', room: r.room, t: m.t }); return;
    }
  };

  /** Starts every standing room's process, once (after the first welcome, with the key document). */
  function startStanding(doc: unknown): void {
    standingStarted = true;
    if (!door || draining || stopping) return;
    for (const room of opts.standing ?? []) {
      // a standing room records no replay (SA.R24): the host's own replays' directory is not passed on
      const { REPLAYS_DIR: _replays, ...vars } = childEnv(opts.childEnv ?? process.env, { disc: opts.disc, origins, navDir: opts.navDir, tier: opts.tier ?? 'trusted' });
      if (opts.tier === 'community' && opts.drainMaxMs !== undefined) vars.DRAIN_MAX_MS = String(opts.drainMaxMs);
      const child = (opts.spawnStanding ?? ((e) => forkMatch({
        entry: STANDING_ENTRY, execArgv: MATCH_EXEC_ARGV, env: e, onLine: (line) => log({ room, line }),
      })))(vars, room);
      let resolveExit!: () => void;
      const r: RoomProc = { room, child, ready: false, status: null, exitedP: new Promise<void>((ok) => { resolveExit = ok; }) };
      rooms.set(room, r);
      // SA-35 (the release review's H1): a throw while handling its message ends this room's process only (its exit below
      // does the rest), logged as a game's (`faulted`)
      child.onMessage((m) => {
        try { upRoom(r, m); } catch (e) {
          log({ level: 'error', msg: 'a pipe message the supervisor could not handle: its room ended', room, t: m?.t ?? null, error: e instanceof Error ? e.constructor.name : typeof e });
          child.kill('SIGKILL');
        }
      });
      child.onExit((code, signal) => {
        rooms.delete(room);
        watchdog?.unwatch(room);                                          // WM-43a: gone, no longer asked or counted
        door?.roomEnded(room);
        for (const h of link.holds()) if (h.game === room) link.release(h.account, room);
        log({ level: r.ready ? 'warn' : 'error', msg: "a standing room's process exited", room, code, signal });
        link.changed();
        resolveExit();
      });
      child.send({ t: 'bootStanding', room, host: key.hostId, keys: doc, iss: GAME_TOKEN_ISSUER });   // F2: its host's id
    }
  }

  /**
   * Central's push to a placed game: down that game's pipe, `v` dropped (the pipe adds its own). SA-38 WELCOME-RESYNC (the
   * release review's H4): central sends each placed game's state again at every welcome (`placement.ts` `resync`); every
   * push is idempotent at the match process but a round's tell, which tells every socket again (`match/src/game.ts`
   * `seatsTold`) -- so a tell of the match and round last relayed is relayed once, and one a reconnect lost goes down.
   */
  const onGame = (m: Record<string, unknown> & { t: GameMessageType; game: number }): void => {
    const p = procs.get(m.game);
    if (!p) { log({ level: 'info', msg: 'a push for a game this host does not run', t: m.t, game: m.game }); return; }
    if (m.t === 'seatsTold') {
      const match = m.match as { serial?: unknown; startedAt?: unknown } | null | undefined;
      const told = `${String(match?.serial)} ${String(match?.startedAt)} ${String(m.round)}`;
      if (told === p.told) { log({ level: 'info', msg: "a round's tell relayed already: not told twice", game: m.game, round: m.round }); return; }
      p.told = told;
    }
    const { v: _v, ...body } = m;
    p.child.send(body as unknown as DownMessage);
  };

  const onSeatRefused = (r: SeatRefusal): void => {
    const p = typeof r.game === 'number' ? procs.get(r.game) : undefined;
    p?.child.send({ t: 'seatRefused', game: p.game, account: r.account, reason: r.reason.slice(0, PIPE_SEAT_REFUSED_REASON_MAX) });
    const room = typeof r.game === 'string' ? rooms.get(r.game) : undefined;   // SA-7h: a standing room's hold
    room?.child.send({ t: 'roomRefused', room: room.room, account: r.account, reason: r.reason.slice(0, PIPE_SEAT_REFUSED_REASON_MAX) });
    opts.onSeatRefused?.(r);
  };

  /**
   * OBF-4 (OBF.R4, the owner 2026-10-30; product track, an adaptation): this host's update is pending while central's
   * welcome names a release that is not this host's (`opts.version`) -- central's own test (`Placement.hostLags`, by which
   * FF-7 ends its bot lobbies at their match's end), the release grace included. Told to every game's process
   * (`updatePending`) when a welcome changes it, and to a game placed while it holds, after its boot: the game then closes
   * at its match's end instead of returning to its lobby, so the host empties for `update-host.sh` (which skips while games
   * run). Not told to a forge lobby's process or a standing room's (neither has the match's end it acts on).
   */
  /**
   * SEAT_CLAIM_ADAPTATION: whether central's last welcome said `seatClaims` (it takes `seatPlaying`), told to each game's
   * process after its boot while it holds and to every one when a welcome changes it -- a central rolled back to one
   * before it closes the rooms' claims, whose promotions it would not record (a fresh re-check's finding, 2026-11-25).
   * Not told to a forge lobby's process or a standing room's (neither takes claims).
   */
  let seatClaimsTold = false;
  const tellSeatClaims = (on: boolean): void => {
    if (on === seatClaimsTold) return;
    seatClaimsTold = on;
    for (const p of procs.values()) if (!forgeRecordOf(p.record)) p.child.send({ t: 'seatClaims', on });
  };
  let updatePending = false;
  const tellUpdatePending = (pending: boolean): void => {
    if (pending === updatePending) return;
    updatePending = pending;
    log({ level: 'info', msg: pending ? "update pending: each game closes at its match's end" : 'update no longer pending', games: procs.size });
    for (const p of procs.values()) if (!forgeRecordOf(p.record)) p.child.send({ t: 'updatePending', pending });
  };

  // SA-49 RELEASE-GRACE: the end of the grace a welcome told (central's directory stops placing this host then)
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  const graceOff = (): void => { if (graceTimer) clearTimeout(graceTimer); graceTimer = null; };
  /**
   * SA-46a (the fresh review's low): when the link was last live -- the end of its last welcomed link, or the supervisor's
   * start before any welcome; null while live. `/health`'s `linkDownS` counts from it, so a host refused at each hello
   * (4003, 4004, a protocol mismatch) shows its whole time refused. SA-34's `downSince` (cleared at every socket open)
   * stays its exit bound's own.
   */
  let notLiveSince: number | null = Date.now();
  const onWelcome = (w: Welcome): void => {
    notLiveSince = null;
    welcomed = w;
    tellUpdatePending(w.release !== opts.version);                        // OBF-4
    tellSeatClaims(w.seatClaims === true);                                // SEAT_CLAIM_ADAPTATION: central's flag, told again on a change
    origins = [...w.origins];
    door?.allow(origins);
    for (const r of rooms.values()) r.child.send({ t: 'origins', origins: [...origins] });   // SA-7h F3: the rooms' too
    // SA-14 P1: the door's /health says whether central places games here, as the welcome's `welcomed` / `not placeable`
    // SA-49: or at the release before central's while its grace runs, as central's directory places it -- not after
    graceOff();
    const placed = placedByWelcome(w, opts.version, state().digests);
    door?.placeable(placed);
    if (placed && w.release !== opts.version && w.grace) {
      graceTimer = setTimeout(() => {
        graceTimer = null;
        log({ level: 'warn', msg: "not placeable: central's release grace is over", release: w.release, version: opts.version });
        door?.placeable(false);
      }, w.grace.ms);
      graceTimer.unref?.();
    }
    door?.linked(true);                                                   // SA-34: /health healthy while welcomed
    // SA-29's re-check L1: forced -- a rotation's keysChanged is lost with the link, and a fetch inside the window would
    // keep the old document through the reconnect
    void keys.refresh(true).then((doc) => pushKeys(doc));
  };

  // ---- SA-34 HOST-FRONT-HEALTH (the release review's B3): a control link that no longer reaches central ----

  const linkLostMs = opts.linkLostExitMs ?? HOST_LINK_LOST_EXIT_MS_ADAPTATION;
  const recordsHoldMs = opts.linkLostRecordsHoldMs ?? HOST_LINK_LOST_RECORDS_HOLD_MS_ADAPTATION;
  /** When the link last stopped reaching central (the start, or its last drop); null while a socket to central is open. */
  let downSince: number | null = Date.now();
  let lostTimer: ReturnType<typeof setTimeout> | null = null;
  let lostFired = false;
  let lostHeldSaid = false;
  let lostRecordsSaid = false;
  const armLost = (ms: number): void => {
    if (lostTimer) clearTimeout(lostTimer);
    lostTimer = setTimeout(lostCheck, ms);
    lostTimer.unref?.();
  };
  /** A socket to central opened: the bound stops. */
  const linkReached = (): void => {
    downSince = null;
    lostHeldSaid = false;
    lostRecordsSaid = false;
    if (lostTimer) clearTimeout(lostTimer);
    lostTimer = null;
  };
  /** The link dropped (a close of any kind): the bound runs from now. */
  const linkDropped = (): void => {
    if (downSince !== null || lostFired) return;
    downSince = Date.now();
    armLost(linkLostMs);
  };
  /**
   * The bound passed with no socket to central since: the supervisor stops (its games told to stop, the outbox's acks
   * written, the data directory freed) and exits `LINK_LOST_EXIT`, once. Held while a player's socket is still on its door
   * -- its front is alive, central is what is down, and the games play on, each result kept in the outbox -- looked at
   * again each report interval; never while the operator's drain or stop is under way. HS-234: held too while match
   * records wait for central, up to `HOST_LINK_LOST_RECORDS_HOLD_MS_ADAPTATION` since the drop -- this exit alone: a stop
   * or a drain that was asked for goes at once as ever, and a host central has drained is not held.
   */
  function lostCheck(): void {
    lostTimer = null;
    const since = downSince;
    if (since === null || lostFired || stopping || drained !== null) return;
    const players = door?.stats().sockets ?? 0;
    if (players > 0) {
      if (!lostHeldSaid) {
        lostHeldSaid = true;
        log({ level: 'warn', msg: 'the control link has not reached central past its bound; players are still on the door: the exit waits for them', downMs: Date.now() - since, boundMs: linkLostMs, players });
      }
      armLost(Math.min(linkLostMs, HOST_REPORT_MS));
      return;
    }
    const records = link.recordsWaiting, heldFor = recordsHoldMs - (Date.now() - since);
    if (records > 0 && heldFor > 0 && !draining) {
      if (!lostRecordsSaid) {
        lostRecordsSaid = true;
        log({ level: 'warn', msg: 'the control link has not reached central past its bound; match records wait for it: the exit waits for them, up to its hold', downMs: Date.now() - since, boundMs: linkLostMs, holdMs: recordsHoldMs, records });
      }
      armLost(Math.min(linkLostMs, HOST_REPORT_MS, heldFor));
      return;
    }
    lostFired = true;
    log({
      level: 'error', msg: 'the control link has not reached central past its bound: the supervisor exits for a restart (its front\'s network namespace may be gone)',
      code: LINK_LOST_EXIT, downMs: Date.now() - since, boundMs: linkLostMs,
    });
    const exit = opts.exit ?? ((code: number): void => process.exit(code));
    void stop().then(() => exit(LINK_LOST_EXIT), () => exit(LINK_LOST_EXIT));
  }
  armLost(linkLostMs);
  door?.linked(false);                                                    // /health unhealthy until the first welcome

  // LATER 537's review F1: a hello (the link not live) tells every held close first -- its `closed` list then carries
  // it, never a game neither listed running nor closed (central would end it as its host restarted)
  const linkState = (): HostState => {
    if (link.phase !== 'live') for (const tell of [...heldCloses.values()]) tell();
    return state();
  };
  const link = new HostLink({
    key, state: linkState, log, onSeatRefused, onWelcome, onPlace: place, onGame, outbox,
    // SA-29's review F1: central rotated -- the document fetched at once and pushed to every process (a token by the new key may be on its way)
    onKeysChanged: () => { void keys.refresh(true).then((doc) => pushKeys(doc, true)); },
    onClosed: () => {
      graceOff();
      door?.placeable(null);                                              // SA-14 P1's fold: not known while the link is down
      door?.linked(false);                                                // SA-34: /health unhealthy until the next welcome
      linkDropped();
      notLiveSince ??= Date.now();                                        // SA-46a: a live link's end; a hello's close keeps the first
    },
    onOpened: () => linkReached(),                                        // SA-34: central reached, whatever it answers
    onDrain: (reason) => centralDrain(reason),                         // SA-28: central's drain (a revoke's first)
    // SA-9 P4: after each welcome, the inventory of the replays kept here, with the doors' base that serves them. SA-27's
    // review F2: none with no door -- nothing could serve them, and the base (DOOR_PUBLIC_URL) is a door's to name
    ...(replays && door ? { replays: { rows: (unread) => replays!.rows(unread), door: () => doorBase(opts.doorPublic, welcomed?.name ?? '') } } : {}),
    ...(opts.declaredPacks ? { declaredPacks: opts.declaredPacks } : {}),   // CMV-3: declared on a modded claim's hello only
  });
  // SA-46a HOST-VISIBILITY (OPS-3; an adaptation): the door's /health names the link's phase, its last close's code (never
  // its reason) and the whole seconds since the link was last live, or since the start (`notLiveSince`), and the outbox's depth
  door?.linkState(() => ({
    phase: link.phase,
    closed: link.lastClose?.code ?? null,
    downS: link.phase === 'live' || notLiveSince === null ? null : Math.max(0, Math.floor((Date.now() - notLiveSince) / 1000)),
  }));
  door?.outboxDepth(() => outbox.depth());
  // WM-43a (LATER 367): the watchdog over the ready match processes -- detect and say only, never a kill
  if (door) {
    const dog = startWatchdog({ log, ...opts.watchdog });
    watchdog = dog;
    door.gamesHung(() => dog.hung());
  }
  if (opts.tunnel) { const tunnel = opts.tunnel; door?.tunnelState(() => tunnel.health()); }   // DD-2: /health's `tunnel`
  replays?.sweep();                                                       // SA-9: the start's sweep, once the link can hear its gone
  // SA-43c Part 2: host-notices.json in the data directory, polled; each notice written since the start told once to every
  // ready process and kept as the active one (LATER 261: told again at a later ready while it holds). No data directory
  // (development, OUTBOX=memory): no notices.
  const noticeWatch = opts.dataDir ? watchNoticeFile(join(opts.dataDir, HOST_NOTICES_FILE), new Notices(), {
    since: startedAt, log, now, msg: 'notice told to the games', ...(opts.noticePollMs !== undefined ? { intervalMs: opts.noticePollMs } : {}),
    told: (n) => { tellSystem(n); },
  }) : null;
  let service: ReturnType<StartService> | undefined;
  let conn: HostLinkConnection | undefined;

  /** Waits for every process to exit, or `ms`; answers the processes left. */
  const waitAll = async (ms: number): Promise<Proc[]> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((ok) => { timer = setTimeout(ok, ms); });
    await Promise.race([Promise.all([...procs.values(), ...rooms.values()].map((p) => p.exitedP)), limit]);   // SA-7h: the rooms too
    clearTimeout(timer);
    return [...procs.values()];
  };

  let finished: Promise<void> | null = null;
  const finish = async (): Promise<void> => {
    for (const tell of [...heldCloses.values()]) tell();                  // LATER 537's review F1: before the bye (a stop's)
    if (lostTimer) clearTimeout(lostTimer);                               // SA-34: a stopped supervisor never exits on it
    lostTimer = null;
    noticeWatch?.close();                                                 // SA-43c Part 2: no notice told past the stop
    service?.stop();
    opts.tunnel?.stop();                                                  // DD-2: no probe past the stop
    watchdog?.stop();                                                     // WM-43a: no probe past the stop
    outbox.close();                                                      // the review's F3: the batched acks written; SA-42: the held results' last try
    conn?.stop();
    await door?.stop();
    await replays?.idle();                                                // SA-9: a sweep under way, bounded
    lock?.release();                                                      // the review's F6: the data directory free
  };

  /**
   * SA-28 HOST-DRAIN (SA.R21 (e)): central drained this host -- placements refused (`draining`), the door's `/health` says
   * so, and each game's and standing room's process told `drain` once: its match server refuses every new hello
   * (`SERVER_CLOSING_REFUSAL`, 4003), lets a round running finish and then closes its game (`gameClosed 'drain'`, a normal
   * close at central). The supervisor stays: no bye, the link kept until central closes it (its revoke completed), the
   * operator's own drain or stop still the way out. Told again at each welcome while drained: once is enough.
   */
  const centralDrain = (reason: string): void => {
    if (!draining) {
      draining = true;
      door?.drain();
      log({ level: 'warn', msg: 'drained by central', reason, games: procs.size });
    }
    for (const p of [...procs.values(), ...rooms.values()]) if (!toldDrain.has(p.child)) { toldDrain.add(p.child); p.child.send({ t: 'drain' }); }
  };

  let drained: Promise<void> | null = null;
  const drain = (): Promise<void> => {
    if (drained) return stop();
    draining = true;
    door?.drain();
    log({ level: 'info', msg: 'draining', games: procs.size });
    // SA-7h: the rooms too; SA-28: a process central's drain told already is not told twice (a second is the stop at once)
    for (const p of [...procs.values(), ...rooms.values()]) if (!toldDrain.has(p.child)) { toldDrain.add(p.child); p.child.send({ t: 'drain' }); }
    drained = (async () => {
      await Promise.all([...procs.values(), ...rooms.values()].map((p) => p.exitedP));
      finished ??= finish();
      await finished;
    })();
    return drained;
  };

  const stop = (): Promise<void> => {
    if (stopping) return finished ?? Promise.resolve();
    stopping = true;
    draining = true;
    graceOff();                                                        // SA-49
    for (const p of [...procs.values(), ...rooms.values()]) { p.child.send({ t: 'drain' }); p.child.send({ t: 'drain' }); }   // the second: the stop at once
    if (procs.size === 0 && rooms.size === 0) { finished ??= finish(); return finished; }
    finished = (async () => {
      await waitAll(opts.stopWaitMs ?? SUPERVISOR_STOP_WAIT_MS_ADAPTATION);
      // SA-7h: a standing room still there killed by its own handle; its exit is not waited for below
      for (const r of [...rooms.values()]) { log({ level: 'warn', msg: "a standing room's process still there at the stop: killed", room: r.room }); r.child.kill('SIGKILL'); }
      const left = [...procs.values()];
      // the batch review's F1: SIGKILL (SIGTERM is a ready process's drain), then a bounded wait: the stop always ends
      for (const p of left) { log({ level: 'warn', msg: 'a match process still there at the stop: killed', game: p.game }); p.child.kill('SIGKILL'); }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<void>((ok) => { timer = setTimeout(ok, opts.killWaitMs ?? SUPERVISOR_KILL_WAIT_MS_ADAPTATION); });
      await Promise.race([Promise.all(left.map((p) => p.exitedP)), limit]);
      clearTimeout(timer);
      for (const p of left) if (!p.child.exited) log({ level: 'error', msg: 'a match process not reaped after its kill: the stop goes on', game: p.game, pid: p.child.pid });
      await finish();
    })();
    return finished;
  };

  try {
    if (startService !== null) {
      const running = startService({ env: opts.childEnv ?? process.env, dataDir: opts.dataDir, log });
      if (typeof running?.stop !== 'function') throw new Error('Invalid supervisor service handle');
      service = running;
    }
    conn = (opts.connect ?? connectHostLink)(opts.central, link);
  } catch (error) {
    await finish();
    throw error;
  }

  return {
    hostId: key.hostId, link, door, state, navMapsReady,
    games: () => [...procs.values()].map((p) => ({ game: p.game, ready: p.ready, pid: p.child.pid })),
    drain, stop,
    refusePlacements: () => { draining = true; },
  };
}
