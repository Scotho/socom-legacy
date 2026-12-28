import type { MapRotation } from '../../match/src/playlist';
import type { MatchRecordPart } from '../../match/src/stats/matchRecord';
import { readDeclaredPacks, type DeclaredPack, type PackRef } from '../../match/src/pipe';
import { WebSocket } from 'ws';
import { compareDigests } from './discDigest';
import type { NodeKey } from './keys';
import { MATCH_RECORD_SLICE_BYTES_ADAPTATION, MATCH_RECORD_SLICE_MS_ADAPTATION, MatchRecordQueue } from './matchRecordQueue';
import type { HostedReplayRow } from './replays';

export * from './matchRecordQueue';

/**
 * SA-5 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R5, SA.R13, SA.R16, SA.R18, SA.R21 (b)): the
 * host's side of the **control link** -- a WebSocket the host's supervisor opens outward to central, so a host needs
 * no inbound port but its players' door. A state machine over messages (`HostLink`, no socket inside it) and a thin
 * `ws` adapter beside it (`connectHostLink`). Central's side is `packages/central/src/controlLink.ts`; the packages
 * share no code, so the wire's constants are written on both sides and a test pins them equal.
 *
 * **Product track, an adaptation throughout** (OT.R27: the services' wire is not the original's). Nothing the game
 * does changes here.
 *
 * The wire: one JSON object per message, `{ v: 4, t: <type>, ... }` (4 since SA-8a: `roundResult`'s signed shape and
 * central's `resultAck`, handed to `HostLinkOptions.onResultAck`; 3 since SA-7c: the welcome's `origins`). On open
 * central sends `challenge { nonce }`; the host answers `hello { hostId, sig, ...HostState }`, `sig` its node key's Ed25519 signature over the nonce, its id and
 * its release (`keys.ts` `helloSignatureInput`); central answers `welcome` or closes with a named reason
 * (`CONTROL_CLOSE`). Then the host sends `report { ...HostState }` every `HOST_REPORT_MS` and on change, `seatHeld` /
 * `seatReleased` as its seats are taken and given back (SA.R18), and `bye` when it stops. After a drop it reconnects
 * with a capped backoff and, once welcomed again, re-asserts every seat it still holds (central released them at the
 * drop). SA-6 (version 2): central's `place { game, record }` is answered `placed { game, door }` or `placeRefused { game,
 * reason }` through `HostLinkOptions.onPlace` (a host with none -- SA-5's supervisor -- refuses every placement, so
 * central keeps the game in its own process); central's pushes to a placed game (`seatFreed`, `gameEnded`,
 * `worldChanged`, `loadoutChanged`, `ignoreChanged`) go to `onGame` (the match server's handling is SA-7's; absent, each
 * is logged and ignored); `handOver` tells central the game's host changed (SA.R13). The other families
 * (`CONTROL_MESSAGES`, `implemented: false`) are declared with their version and wait for SA-7..SA-9.
 */

/**
 * The control link's protocol version: every message carries it as `v`; a change of the wire is a new version. 3 since
 * SA-7c1 (the welcome carries central's page origins; SA-7c2 the host's `gameClosed` and `voteBan`); 2 was SA-6's (the placement, its answers, central's pushes and the
 * hand-over); 1 was SA-5's. 4 since SA-8a (`roundResult { game, match, key, raw, sig }`, central's `resultAck`). 5 since
 * P3's review F2: the hello's `closed`, the games this host closed in the last `HOST_CLOSED_KEEP_MS_ADAPTATION` (one
 * closed while the link was down is a normal close at central, not a host gone). 6 since SA-9 (SA.R24): the host's
 * replays -- `replay { row }`, `replayGone { ids }` and, after each welcome, the inventory `replays { door, rows, first,
 * done }`. 7 since SA-7h (SA.R14): the standing rooms in `standing`, each with its `door`, their seats held by the room's
 * key; and SA-8c (the seat's call: protocol 7 is unreleased, so no bump) `roundResult`'s `resend: true`, the operator's
 * resend of a result kept aside (`cli/results.ts`), which central judges again; and SA-29's review F1 (unreleased, so
 * no bump; required of a host at 7): central's `keysChanged {}` at a rotation of its token key -- the supervisor
 * refetches the key document at once (`HostLinkOptions.onKeysChanged`); and SA-40 (unreleased, so no bump) the hello's and
 * each report's `outbox`, the results outbox's unacked count, on which central's drain waits; and LATER 531 (protocol 7
 * unchanged, additive, as OT.R71's `respawn`) the hello's and each report's `navMaps`, the maps whose bot navigation graph
 * this release holds, finished (`[]` while it builds), where central places an FF lobby; and LATER 537 (protocol 7
 * unchanged, additive, as `navMaps`) `gameClosed`'s and the hello's `closed` entries' optional `detail { code, signal,
 * fatal? }` (`GameCloseDetail`) on a close the supervisor reports for a process that ended with none of its own. As central's.
 */
export const CONTROL_PROTOCOL_VERSION = 7;

/**
 * An adaptation (P3's review F2): how long the host lists a game it closed in its hellos -- as central's
 * `RESULTS_ACCEPT_MS` (pinned equal), after which central counts none of its late results anyway.
 */
export const HOST_CLOSED_KEEP_MS_ADAPTATION = 120_000;
/** P3's review F2: the most closed games a hello lists (the newest); as central's `HELLO_CLOSED_MAX`. */
export const HOST_CLOSED_IN_HELLO_MAX = 256;

/** The plan's (SA-5's row): a host reports every 5 s, and on change. An adaptation. */
export const HOST_REPORT_MS = 5_000;

/**
 * SA-24 (LINK-LIVENESS; the mid-lane review's 2.3), an adaptation: the host pings central every report interval and, no
 * pong within two of them, terminates the socket -- a path that died without a close (a NAT's mapping dropped) is found
 * within a ping and a deadline (15 s at worst), under central's silence bound (`HOST_SILENCE_MS`, 20 s); the reconnect and
 * the outbox's resend at the next welcome cover the rest. Terminated, not closed: no close handshake waits on a dead path.
 */
export const HOST_PING_MS_ADAPTATION = HOST_REPORT_MS;
export const HOST_PONG_DEADLINE_MS_ADAPTATION = 2 * HOST_REPORT_MS;

/**
 * SA-24 (the mid-lane review's 3.1), an adaptation: the vote bans the host keeps, each until its game closes (told at once
 * while live and again at every welcome: a ban sent into a dead socket before its cut was found is not lost; central's
 * `banFromGame` is a set's add, so a ban told again is harmless). Bounded: a ban needs a passed team vote, so a host's open
 * games hold a handful; past the bound the oldest is let go, logged.
 */
export const HOST_VOTE_BANS_MAX_ADAPTATION = 1_024;

/**
 * An adaptation: the reconnect's backoff after a drop -- `HOST_RECONNECT_BASE_MS` doubled per failed try, capped at
 * `HOST_RECONNECT_MAX_MS`, reset once welcomed. One second first, so a central restart costs a host about a second; the
 * cap at 30 s, beyond central's silence (`HOST_SILENCE_MS`, 20 s), so a host refused (unknown, revoked, a bad
 * signature: waits the cap at once) or a central down for long asks about twice a minute. The ws adapter spreads the
 * backoff's wait +-20% (`HOST_RECONNECT_JITTER_ADAPTATION`, the release review's L6: 24 s to 36 s at the cap, still
 * beyond the silence); a refusal's cap is not spread.
 */
export const HOST_RECONNECT_BASE_MS = 1_000;
export const HOST_RECONNECT_MAX_MS = 30_000;

/**
 * An adaptation: the longest message either side accepts, in bytes (the `ws` adapters' `maxPayload`, and the machines'
 * own check). A report holds at most a host's cap of games and its standing rooms, each a few hundred bytes.
 */
export const CONTROL_MAX_MESSAGE_BYTES = 262_144;

/**
 * The batch review's F4: the longest `gameClosed` reason central reads (`isText`), and so the longest the host sends (it
 * cuts to it). Its reasons are a close's names (`empty`, `crashed`), a few letters; 32 is room past them. As central's.
 */
export const GAME_CLOSED_REASON_MAX = 32;

/**
 * LATER 537 (product track, an adaptation: our wire; nothing the game does changes): a close the supervisor reports for a
 * process that ended with no `gameClosed` of its own -- its exit `code` and `signal`, and `fatal`, a short identifier of
 * what killed it (`heap` for V8's heap abort, else the class the match's last resort names; `games.ts` `fatalOfLine`).
 * Never a message, a stack or a path. Optional on `gameClosed` and on the hello's `closed` entries (protocol 7 unchanged,
 * additive, as OT.R71's `respawn`). As central's.
 */
export interface GameCloseDetail { code: number | null; signal: string | null; fatal?: string }
/** LATER 537: a detail's signal -- a signal's name (`SIGABRT`), nothing else. As central's. */
export const GAME_CLOSE_SIGNAL_PATTERN = /^SIG[A-Z0-9]{1,12}$/;
/** LATER 537: a detail's `fatal` -- an identifier (`heap`, an error's class), nothing else. As central's. */
export const GAME_CLOSE_FATAL_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** LATER 537: the largest exit code a detail carries, by magnitude (a Windows status is a 32-bit word). As central's. */
export const GAME_CLOSE_CODE_MAX = 0xffff_ffff;

/** LATER 537: a close's detail inside its bounds -- a code, signal or fatal outside its form dropped (null, or absent). */
export function gameCloseDetail(code: unknown, signal: unknown, fatal?: unknown): GameCloseDetail {
  return {
    code: Number.isSafeInteger(code) && Math.abs(code as number) <= GAME_CLOSE_CODE_MAX ? code as number : null,
    signal: typeof signal === 'string' && GAME_CLOSE_SIGNAL_PATTERN.test(signal) ? signal : null,
    ...(typeof fatal === 'string' && GAME_CLOSE_FATAL_PATTERN.test(fatal) ? { fatal } : {}),
  };
}

/**
 * The batch review's F4: the longest `placeRefused` reason central keeps (it cuts to it, never refuses), and the host
 * sends. CMV-3 (the community-mods plan; a wire bound of ours, additive in effect): 64 -> 96, so a pack refusal
 * `pack:<id>` -- a pack id up to 72 characters (`checkPackRef`), 77 with its prefix -- comes through whole; an id is never
 * cut. An older central still cuts at 64, harmlessly: it keeps the `pack:` prefix and the id's start. As central's.
 */
export const PLACE_REFUSED_REASON_MAX = 96;

/** Each close central may send, with its code (4000-4999, the application's range) and reason. As central's. */
export const CONTROL_CLOSE = {
  malformed: { code: 4000, reason: 'malformed' },
  protocol: { code: 4001, reason: 'protocol version' },
  unknown: { code: 4002, reason: 'unknown host' },
  revoked: { code: 4003, reason: 'revoked' },
  badSignature: { code: 4004, reason: 'bad signature' },
  helloTimeout: { code: 4005, reason: 'hello timeout' },
  silent: { code: 4006, reason: 'silent' },
  replaced: { code: 4007, reason: 'replaced' },
  /** SA-8a's re-check N1: a result central could not make durable -- reconnect as after a drop; the welcome resends it. */
  notDurable: { code: 4008, reason: 'result not durable' },
  /** SA-23: this host's clock is too far from central's (the close's reason names the offset): set its time (NTP). */
  clock: { code: 4009, reason: 'clock skew' },
  /** SA-26's review F2: too many results waiting on one link (central's `CONTROL_CLOSE.flood`); the outbox resends at the next welcome. */
  flood: { code: 4010, reason: 'too many results waiting' },
  /**
   * The release review's M1: this host sent more frames or bytes than central's budget for it (central's `linkBudget`):
   * the host waits `HOST_RATE_WAIT_MS_ADAPTATION`, a whole refill, before it asks again; the outbox resends at the next welcome.
   */
  rate: { code: 4011, reason: 'over its message rate' },
  /** CHT-2: the hello's tier is not the record's. As central's. */
  tier: { code: 4012, reason: 'tier' },
  stopping: { code: 1001, reason: 'central stopping' },
} as const;

/**
 * Every message type of protocol 1, who sends it, and whether this version implements it; `since` is the version
 * that declared it. As central's (pinned by `packages/central/test/controlLink.test.ts`). The reasons are the plan's:
 * SA.R13 (the game's two directions), SA.R18 (custody), SA.R19 (the pushes), SA.R20 (the tell), SA.R21 (the drain).
 */
export const CONTROL_MESSAGES = {
  // central -> host
  challenge: { from: 'central', implemented: true, since: 1 },
  welcome: { from: 'central', implemented: true, since: 1 },
  seatRefused: { from: 'central', implemented: true, since: 1 },
  place: { from: 'central', implemented: true, since: 1 },             // SA-6: the game's record, whole (SA.R13)
  admit: { from: 'central', implemented: true, since: 1 },             // SA-7a: a join's admission, in central's join order
  seatFreed: { from: 'central', implemented: true, since: 1 },         // SA-6: a seat's close (SEAT_FREED_CLOSE)
  gameEnded: { from: 'central', implemented: true, since: 1 },         // SA-6: the game ended on central's list
  hostChanged: { from: 'central', implemented: true, since: 1 },       // SA-7a: central's own host decision, mirrored
  worldChanged: { from: 'central', implemented: true, since: 1 },      // SA.R19: a world report's change (GF3, GameStats)
  loadoutChanged: { from: 'central', implemented: true, since: 1 },    // SA.R19: both sides' stored loadouts for the map
  ignoreChanged: { from: 'central', implemented: true, since: 1 },     // SA.R19: an ignore list
  seatsTold: { from: 'central', implemented: true, since: 1 },         // SA-7a (SA.R13/SA.R20): ratings and medals, with the MatchId
  toldRefresh: { from: 'central', implemented: true, since: 2 },       // SA-7a: every seat's pair before a re-token (a reconnect)
  resultAck: { from: 'central', implemented: true, since: 4 },         // SA-8a: a host result's durable outcome (SA.R23 (1))
  forgeKick: { from: 'central', implemented: true, since: 7 },         // SA-7i P5: a placed forge lobby's kick, its account barred
  forgeLeave: { from: 'central', implemented: true, since: 7 },        // SA-7i P5: a placed forge lobby's host's LEAVE
  forgeHandOn: { from: 'central', implemented: true, since: 7 },       // SA-7i's re-check: central's choice of a forge lobby's successor
  forgeActive: { from: 'central', implemented: true, since: 7 },       // SA-7i's row review N2: activity central saw (a password changed)
  forgeLock: { from: 'central', implemented: true, since: 7 },         // SA-7i's last re-check: a forge lobby's lock, state pushed whole
  muteChanged: { from: 'central', implemented: true, since: 7 },      // MODERATION-CORE (LATER 1682): a seated account's chat gate, behind the hello's `modMutes`
  updatePending: { from: 'central', implemented: true, since: 7 },    // DRAIN-ENDS-ROTATION (LATER 2550): a game closed at its match's end (the host's cap 0), behind the hello's `updatePushes`
  keysChanged: { from: 'central', implemented: true, since: 7 },       // SA-29's review F1: central rotated its token key -- refetch the document
  drain: { from: 'central', implemented: true, since: 1 },             // SA.R21 (e); SA-28: built (a revoke drains first)
  // host -> central
  hello: { from: 'host', implemented: true, since: 1 },
  report: { from: 'host', implemented: true, since: 1 },
  seatHeld: { from: 'host', implemented: true, since: 1 },
  seatReleased: { from: 'host', implemented: true, since: 1 },
  bye: { from: 'host', implemented: true, since: 1 },
  placed: { from: 'host', implemented: true, since: 2 },               // SA-6: the game runs, at its door
  placeRefused: { from: 'host', implemented: true, since: 2 },         // SA-6: not placed here (central tries the next)
  worldStatus: { from: 'host', implemented: false, since: 1 },         // SA-7c: a game's world status
  hostHandOver: { from: 'host', implemented: true, since: 1 },         // SA-6: the host's seat handed on (SA.R13), mirrored
  voteBan: { from: 'host', implemented: true, since: 3 },              // SA-7c2: a vote ban (the room's onRemoved), banFromGame
  seatPlaying: { from: 'host', implemented: true, since: 7 },          // SEAT_CLAIM_ADAPTATION: a queue's promotion, behind the welcome's `seatClaims`
  forgeHostLeft: { from: 'host', implemented: true, since: 7 },        // SA-7i's re-check: a forge lobby's host gone, its seats for central
  forgeKicked: { from: 'host', implemented: true, since: 7 },          // SA-7i's last review F2: the host's judgment of a forge kick
  forgeLocked: { from: 'host', implemented: true, since: 7 },          // SA-7i's last re-check: a forge lock's rev and the accounts seated at it
  gameClosed: { from: 'host', implemented: true, since: 3 },           // SA-7c2: the game's close on its host, ended on the list
  roundResult: { from: 'host', implemented: true, since: 1 },          // SA-8a (v4): a round's or a match's result, signed (its sender, the outbox, SA-8a's P2)
  replay: { from: 'host', implemented: true, since: 1 },               // SA-9 (v6): a replay a process finished, its row (SA.R24)
  replayGone: { from: 'host', implemented: true, since: 6 },           // SA-9: the replays its retention swept, by id
  replays: { from: 'host', implemented: true, since: 6 },              // SA-9: the host's inventory after each welcome, in parts
  matchRecord: { from: 'host', implemented: true, since: 7 },          // MS-3 (MS.R4, MS.R6): a match record's part, behind the welcome's `matchRecords`
} as const;

/** SA-9: the most players a replay's row names. As central's (`controlLink.ts`, pinned equal). */
export const REPLAY_ROW_PLAYERS_MAX = 64;
/** SA-9: the longest player name a row carries. As central's. */
export const REPLAY_ROW_NAME_MAX = 64;
/** SA-9: the most accounts a row names. As central's. */
export const REPLAY_ROW_ACCOUNTS_MAX = 64;
/** SA-9: the most ids one `replayGone` carries. As central's. */
export const REPLAY_GONE_IDS_MAX = 4_096;
/**
 * SA-9's review F1: the most rows an inventory carries -- central's `HOSTED_REPLAYS_PER_HOST_ADAPTATION` (pinned equal),
 * past which central refuses an inventory and closes the link; the host sends its newest that many, the rest logged.
 */
export const REPLAY_INVENTORY_ROWS_MAX = 10_000;
/**
 * An adaptation: when a replay the host could not read is tried again, in ms after the try before -- a moment's failure is
 * over in seconds, a disk that wants an operator is not -- then at the last step for as long as the link is live. A try reads
 * only the rooms that failed again (`SidecarIndex` keeps the others).
 */
export const REPLAYS_REREAD_MS_ADAPTATION: readonly number[] = [5_000, 30_000, 120_000, 600_000];
/** An adaptation: the most replays a later try tells one by one; more go as a whole inventory, one message in place of many. */
export const REPLAYS_REREAD_ROWS_ADAPTATION = 50;
/** An adaptation: the most unread files one log line names (the count is whole). */
const UNREAD_NAMED_ADAPTATION = 5;
/** SA-9: the room an inventory part leaves under `CONTROL_MAX_MESSAGE_BYTES` for its envelope (`v`, `t`, `door`, the flags). */
const INVENTORY_ENVELOPE_BYTES = 1_024;

/**
 * SA-9: whether a row is within the wire's bounds (central drops one that is not, logged; the host sends none it would
 * drop): its players, their names, its accounts (at least one, every one positive).
 */
export function rowFitsTheWire(r: HostedReplayRow): boolean {
  return r.players.length <= REPLAY_ROW_PLAYERS_MAX && r.players.every((p) => p.name.length > 0 && p.name.length <= REPLAY_ROW_NAME_MAX)
    && r.accounts.length > 0 && r.accounts.length <= REPLAY_ROW_ACCOUNTS_MAX && r.accounts.every((a) => Number.isSafeInteger(a) && a > 0);
}

/** A game the host runs, as its report carries it (SA.R13, SA.R21 (b)). */
export interface ReportedGame {
  rotation?: MapRotation;
  game: number; map: string; rules: string; round: number; players: number; spectators: number;
  /** Launched (its match under way) -- with `seats`, the mirror of launched-with-seats. */
  launched: boolean;
  /** The game's host's account, or null. */
  host: number | null;
  /** Every seated account, players and watchers. */
  seats: number[];
  /**
   * BOTS-LAND (OT.R81): the game's CPU players, counted in `players` (central's `ReportedGame.bots`); relayed from the
   * match process's `status` unchanged. Optional: a process that does not report them omits it.
   */
  bots?: number;
  /** BOTS-LAND (H315's defence in depth): the room's match now (`currentMatch().serial`), relayed unchanged. Optional. */
  match?: number;
  /**
   * P537-F1, BTL.R10 ("No bot matches count as ranked"): the match under way is a bot match, CPUs seated or not (central's
   * `ReportedGame.unranked`); relayed from the match process's `status` unchanged. Optional: absent otherwise.
   */
  unranked?: true;
  /**
   * LOGIN-CRASH (central's `ReportedGame.parked`): the seats parked by an unannounced close, relayed from the match
   * process's `status` unchanged. Optional: absent when none is parked.
   */
  parked?: number[];
  /**
   * SA-7i P5: a forge lobby's (a game placed by `ForgePlacementRecord`) -- its pre-match's state and each seat's account
   * (an OT.R55 guest's negative id too: never in `seats`), creator and star, for central's summary, `get` and kick.
   */
  forge?: {
    state: { seats: { id: number; name: string; team: 'seal' | 'terrorist' | null; ready: boolean; host: boolean }[]; countdown: number | null; launched: boolean };
    seats: { id: number; account: number | null; creator: boolean; hostSeat: boolean }[];
    /** SA-7i's re-check: a hand-on waiting on central's choice (its host gone or leaving), or none. */
    pending?: ForgeHostLeftWire | null;
    /** The redesign's review F3: the last hand-on number the lobby answered (0: none yet). */
    handed?: number;
  };
}

/**
 * SA-7i's re-check: a forge lobby's host gone or leaving (`forgeHostLeft`, and a report's `pending`) -- why, the leaving
 * seat's room id (null: none held the star), every seat in join order (the match pipe's `ForgeHostLeftWire`, its shape).
 */
export interface ForgeHostLeftWire {
  seq: number;
  why: 'leave' | 'left'; except: number | null;
  seats: { id: number; account: number | null; name: string; creator: boolean; player: boolean }[];
}

/** A standing room the host runs (SA.R14): keyed by its room (`MP2/classic`). */
export interface ReportedStanding {
  room: string; map: string; rules: string; round: number; players: number; spectators: number; seats: number[];
  /** SA-7h (protocol 7): the room's door, `<the doors' base>/r/<room>` -- central hands it to a page only when it is one it accepts. */
  door: string;
}

/** What a host reports: in its hello and in each report, whole. */
export interface HostState {
  /** The release the host runs (SA.R8: the image's tag). */
  version: string;
  region: string;
  /** Its cap of games at once (`MAX_GAMES`, SA.R10). */
  cap: number;
  /** The map stems it serves (SA.R16). */
  stems: string[];
  /** Each `RUN/` file's SHA-256 (`discDigest.ts`, SA.R16). */
  digests: Record<string, string>;
  games: ReportedGame[];
  standing: ReportedStanding[];
  /** The users on the host's games and rooms (SA.R21 (b): the universe's user count). */
  users: number;
  /**
   * SA-40 DRAIN-OUTBOX (the release review's H6; protocol 7, unreleased, so no bump): the results the outbox holds unacked
   * (`ResultOutboxPort.depth`), added by the link to its hello and every report -- central completes a drain only once it
   * is 0. Absent with no outbox (the older shape). As central's.
   */
  outbox?: number;
  /**
   * OT.R71: this host's games play a placed record's selected respawn (RulesSet bit 1) -- an additive field (protocol 7
   * unchanged), `true` or absent. Absent: a host of the release before, whose game process played every game classic
   * (`MatchGame.roomOptions` hard-coded `rules: 'classic'`); central places a respawn game only where it is `true`.
   */
  respawn?: true;
  /**
   * LATER 531 (product track, an adaptation: the wire's; nothing the game does changes): the maps whose bot navigation
   * graph this release holds, finished (`navigation.ts` `HOST_NAV_MAPS`) -- `[]` while it builds, or when its build failed
   * or was refused; an additive field (protocol 7 unchanged), as `respawn`. Absent: a host that does not say (the release
   * before, or one with no navigation directory). Central places an FF lobby only where it names the lobby's map.
   */
  navMaps?: string[];
  /**
   * CHT-2 (protocol 7 unchanged, additive): this host's tier. Absent claims trusted. As central's. CMV-1: `modded` in
   * the type only, as central reads it -- nothing on the host sets it yet.
   */
  tier?: 'trusted' | 'community' | 'modded';
}

/** A seat the host holds (SA.R18): an account in a game (its id) or a standing room (its key, `MP2/classic`). */
export interface SeatHold { account: number; game: number | string; guest?: boolean }

/**
 * Central's welcome: the host as central validated it, central's release and the expected digests (SA.R8, SA.R16), and
 * (SA-7c, version 3) central's page origins (`ALLOWED_ORIGINS`), which the door and the match processes check.
 */
export interface Welcome {
  hostId: string; name: string; region: string; release: string; digests: Record<string, string>; reportMs: number; origins: string[];
  /** SA-28 (protocol 7, unreleased): this host is drained, and why (`revoke`) -- a reconnect stays drained. */
  drain?: string;
  /**
   * SA-49 RELEASE-GRACE (protocol 7, unreleased, additive; SA.R8 as amended): while central's release grace runs, the
   * release before central's and the milliseconds it has left -- a host at it is placed as one at central's release.
   */
  grace?: { release: string; ms: number };
  /**
   * MS-3 (MS.R4; protocol 7 unchanged, additive): central takes the match records (`matchRecord`) -- the host sends them
   * only while its last welcome said so (an older central, which would close the link on the type, never does).
   */
  matchRecords?: true;
  /**
   * SEAT_CLAIM_ADAPTATION (protocol 7 unchanged, additive; the owner's word, 2026-11-24): central takes `seatPlaying` --
   * the host sends it only while its last welcome said so (an older central, which would close the link on the type,
   * never does).
   */
  seatClaims?: true;
}

/**
 * SA-14 P1, SA-49: whether central places this host, as its welcome says -- every expected digest equal (SA.R16), and
 * central's release the host's, or (the release grace) the graced release the host's with time left.
 */
export function placedByWelcome(w: Welcome, version: string, digests: Readonly<Record<string, string>>): boolean {
  if (compareDigests(w.digests, digests).length > 0) return false;
  return w.release === version || (w.grace !== undefined && w.grace.ms > 0 && w.grace.release === version);
}

/** SA-49: a welcome's `grace` as it reads -- a release's text and a whole number of milliseconds, 0 or more. */
const isGrace = (g: unknown): g is { release: string; ms: number } => typeof g === 'object' && g !== null && !Array.isArray(g)
  && isText((g as { release?: unknown }).release, 64) && Number.isSafeInteger((g as { ms?: unknown }).ms) && (g as { ms: number }).ms >= 0;

/** SA-28: the longest drain reason either side reads. As central's. */
export const DRAIN_REASON_MAX = 32;

/** A hold central refused (SA.R18: the account is held elsewhere). */
export interface SeatRefusal { account: number; game: number | string; reason: string }

/**
 * SA-6: the game's record central hands at placement (as central's `controlLink.ts` `PlacementRecord`; the packages share
 * no code). The match server's use of it is SA-7's.
 */
/**
 * SA-7i P3 (SA.R14): a forge lobby's placement record (as central's `controlLink.ts` `ForgePlacementRecord`): its game
 * id, its base's stem, the layout's sha256 and length and the archives it reads -- the layout is fetched by itself
 * (`forgeLayout.ts`).
 */
export interface ForgePlacementRecord {
  game: number; map: string;
  /** CMV-3: `packs`, when present, the packs the layout needs; the supervisor refuses the placement unless this host declares each. */
  forge: { digest: string; bytes: number; archives: string[]; packs?: PackRef[] };
}

export interface PlacementRecord {
  playlist?: string[];
  rotation?: MapRotation;
  game: number; map: string; rulesSet: number; rounds: number; roundSeconds: number; spectatorSlots: number; weaponRestriction: number;
  maxPlayers: number; playerSeats: number; host: number; genericField3: number; password: boolean;
  seats: { account: number; name: string; join: 0 | 1 }[];
  /**
   * FF-2 (product track, a browser/server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R3/FF.R8): an FF lobby's keep-alive flag, as central's record has it (FF-1),
   * `true` or absent -- its `host` then the system account (0). The link and the supervisor pass the record whole
   * (`place`, the `boot` message); the match process's pipe reads it (`match/src/pipe.ts` `readRecord`).
   */
  ffLobby?: true;
  /**
   * OPL (`docs/plans/2026-11-07-operator-lobby.md`; product track, an operator tool with no original): an operator's
   * lobby's flag, as central's record has it, `true` or absent, never beside `ffLobby` -- its `host` then the system
   * account (0). Passed whole as `ffLobby` is; the match process's pipe reads it.
   */
  opLobby?: true;
  /**
   * DAY-6 (DAY.R6, `docs/plans/2026-11-23-day-mode.md`; an adaptation, product track): the variant positions in
   * `playlist ?? [map]`, as central's record has them (DAY-5b), absent on a plain game's. Passed whole; the match
   * process's pipe reads it (`match/src/pipe.ts` `readRecord`).
   */
  variants?: number[];
  /** ROOM-BANS: the game's bans, as central's record has them; absent for none. Passed whole; the pipe reads it. */
  bans?: { items: number[]; grenades: number };
}

/**
 * SA-8a: a host result's outcome as central acks it (as central's `ResultOutcome`). P3's review F3: `retry` -- central
 * took it out of its game's order (a round before it not journaled yet): kept, resent after the next other ack or the
 * next welcome.
 */
export type ResultOutcome = 'counted' | 'seen' | 'refused' | 'retry';
const RESULT_OUTCOMES: ReadonlySet<string> = new Set<ResultOutcome>(['counted', 'seen', 'refused', 'retry']);

/**
 * An adaptation (P3's review F3): how many times central may answer one result `retry` before the host keeps it aside
 * (`results.outbox.aside`, logged, for the operator): a round waits on its predecessors, so a few resends cover any
 * honest reordering; eight is far past it, and bounds a result whose predecessor never comes.
 */
export const HOST_RESULT_RETRIES_ADAPTATION = 8;

/** SA-8a (v4): central's ack of a result this host sent -- its natural key and the outcome, durable at central. */
export interface ResultAck { game: number; match: { serial: number; startedAt: number }; key: number | 'end'; outcome: ResultOutcome }

/**
 * SA-8a: a result as the supervisor's outbox keeps it and the link sends it (`roundResult`): the node key's id it was signed
 * with, its natural key, the raw report string and the signature over it (`keys.ts` `resultSignatureInput`).
 */
export interface ResultEntry {
  hostId: string; game: number; match: { serial: number; startedAt: number }; key: number | 'end'; raw: string; sig: string;
  /** SA-8c: the operator's resend of an entry kept aside (`cli/results.ts`), sent with `resend: true`. */
  resend?: true;
}

/**
 * SA-8c: why an entry was kept aside (`results.outbox.aside`): central refused it, central asked it to retry past
 * `HOST_RESULT_RETRIES_ADAPTATION`, or a round before it in its match was refused.
 */
export type AsideReason = 'refused' | 'retries' | 'match refused';

/**
 * An adaptation (the review's F3): the most results the link has sent and central not yet acked, on one link. After a
 * welcome the unacked are sent in order up to it, the next as each ack returns -- so a long outbox drains at the pace of
 * central's journal (an ack follows its sync) without one burst of thousands of messages on either side.
 */
export const HOST_RESULTS_IN_FLIGHT_ADAPTATION = 32;

/** SA-8a: the outbox as the link sees it (`outbox.ts` `Outbox`): what is still unacked, in order, and an ack to apply. */
export interface ResultOutboxPort {
  pending(): ResultEntry[];
  /** SA-40: how many entries are unacked now (the hello's and the reports' `outbox`); absent, none reported. */
  depth?(): number;
  acked(ack: ResultAck): void;
  /** P3's review F3: an entry kept aside (past its retries), removed from the outbox, the reason logged; SA-8c: and written. */
  setAside(key: { game: number; match: { serial: number; startedAt: number }; key: number | 'end' }, why: string, reason?: AsideReason): void;
}

/** SA-6: a placement's answer -- the game runs at `door`, or it is refused here. */
export type PlaceAnswer = { door: string } | { refused: string };

/** SA-6: central's pushes to a placed game, as `onGame` receives them (the message, `v` and `t` with it). */
export type GameMessageType = 'seatFreed' | 'gameEnded' | 'worldChanged' | 'loadoutChanged' | 'ignoreChanged' | 'admit' | 'hostChanged' | 'seatsTold' | 'toldRefresh'
  | 'forgeKick' | 'forgeLeave' | 'forgeHandOn' | 'forgeActive' | 'forgeLock' | 'muteChanged' | 'updatePending';
const GAME_MESSAGES: ReadonlySet<string> = new Set<GameMessageType>([
  'seatFreed', 'gameEnded', 'worldChanged', 'loadoutChanged', 'ignoreChanged', 'admit', 'hostChanged', 'seatsTold', 'toldRefresh',   // SA-7a: the last four
  'forgeKick', 'forgeLeave', 'forgeHandOn', 'forgeActive', 'forgeLock',                                                         // SA-7i P5, its reviews
  'muteChanged',                                                                                                                // MODERATION-CORE (LATER 1682)
  'updatePending',                                                                                                              // DRAIN-ENDS-ROTATION (LATER 2550)
]);

/** The socket, as the machine sees it. HS-234: `buffered`, the bytes sent that it still holds; absent, none are said. */
export interface LinkPort { send(text: string): void; close(code: number, reason: string): void; buffered?(): number }

export type HostLinkPhase = 'idle' | 'waiting' | 'hello' | 'live' | 'stopped';

export interface HostLinkOptions {
  key: NodeKey;
  /** The host's state now (the supervisor's). */
  state: () => HostState;
  log?: (line: Record<string, unknown>) => void;
  onSeatRefused?: (refusal: SeatRefusal) => void;
  onWelcome?: (welcome: Welcome) => void;
  /** SA-14 P1's fold: the link closed (a drop, a refusal, central stopping): what the last welcome said is no longer known. */
  onClosed?: () => void;
  /**
   * SA-34 (the release review's B3): a socket to central opened -- the host's network reaches central, whatever central
   * answers next (a welcome or a refusal). The supervisor's bound on a link that never reaches central runs from the last.
   */
  onOpened?: () => void;
  /** SA-6: a placement to answer (SA-7's match process starts the game; a test double answers a door). Absent: refused. */
  onPlace?: (record: PlacementRecord) => Promise<PlaceAnswer> | PlaceAnswer;
  /** SA-6: central's pushes to a placed game (SA.R19). Absent: logged and ignored. */
  onGame?: (message: Record<string, unknown> & { t: GameMessageType; game: number }) => void;
  /** SA-8a: central's `resultAck`, told after the outbox took it. With neither: logged. */
  onResultAck?: (ack: ResultAck) => void;
  /**
   * SA-28 HOST-DRAIN (SA.R21 (e)): central drained this host (`drain`, or a welcome carrying it), with its reason -- the
   * supervisor refuses placements and drains its games (each finishes its round and closes), staying connected until
   * central closes the link. Told again at every welcome while central keeps it drained. Absent: logged.
   */
  onDrain?: (reason: string) => void;
  /** SA-29's review F1: central rotated its token key (`keysChanged`): the supervisor refetches the key document. Absent: logged. */
  onKeysChanged?: () => void;
  /** SA-8a: the supervisor's results outbox: every unacked entry resent after each welcome, each ack applied to it. */
  outbox?: ResultOutboxPort;
  /** P3's review F2: the clock of the closed list's keep; SA-23: and the hello's `now`, which central checks (`Date.now` by default). */
  now?: () => number;
  /**
   * SA-9: the host's replays (the supervisor's `HostReplays`): after each welcome, its rows are sent whole as the
   * inventory, with the door they are served at; what `rows` could not read it names to `unread`. Absent: no inventory (a host keeping no replays).
   */
  replays?: { rows(unread?: (files: readonly { path: string; code: string }[]) => void): Promise<HostedReplayRow[]>; door(): string };
  /**
   * CMV-3 (the community-mods plan; our control link, additive at protocol 7): the packs this host runs, as the seam an
   * operator's pack reader plugs into (the spec's CM-15: operator-installed, hash-pinned packs read from the server's own
   * disk; nothing here reads a disk). Asked at each hello, and the hello carries the list as `declaredPacks` ONLY when the
   * host's own tier claim (`HostState.tier`) is `modded` -- never in a report (central keeps the hello's on the live link,
   * `controlLink.ts`). Absent (the default; every host build today): no declaration. A central that does not know the
   * member ignores it (`readHostState` copies known members only); central reads it only from a host it derives modded.
   */
  declaredPacks?: () => readonly DeclaredPack[];
}

/** A result's natural key as text (its game, match and round or `end`): the in-flight set's. */
/**
 * CMV-3 (the fresh review's findings 1 and 2): the packs this host HOLDS, from its operator's reader (the spec's CM-15) --
 * no reader, `[]`; the reader called inside a try, a throw `[]`; its result read by `readDeclaredPacks`, a refused list
 * `[]`; else the validated, sorted, canonical copy. Fail closed: a host whose reader is broken holds NO pack (its hello
 * declares none and the supervisor refuses every placement that names one, `pack:<id>`). Reporting WHY a reader failed is
 * the reader's own job (CM-15), not the link's: nothing of its error or its list is logged or sent here.
 */
export function heldPacks(read: (() => readonly DeclaredPack[]) | undefined): DeclaredPack[] {
  if (!read) return [];
  let raw: unknown;
  try { raw = read(); } catch { return []; }
  const got = readDeclaredPacks(raw);
  return got.ok ? got.packs : [];
}

const resultKeyText = (r: { game: number; match: { serial: number; startedAt: number }; key: number | 'end' }): string =>
  `${r.game} ${r.match.serial} ${r.match.startedAt} ${r.key}`;

/** The reconnect's delay after `attempt` failed tries (0 the first): doubling from the base, capped. */
export function reconnectDelay(attempt: number): number {
  return Math.min(HOST_RECONNECT_MAX_MS, HOST_RECONNECT_BASE_MS * 2 ** Math.min(Math.max(0, attempt), 30));
}

/**
 * The release review's L6, an adaptation: the spread of the backoff's wait, +-20% -- a fleet of hosts dropped together
 * (a central restart) does not reconnect in step. The ws adapter spreads only the backoff's waits (`HostLink.backingOff`):
 * a refusal's cap and the rate's wait are never shortened. `closed()` answers, and logs, the unspread wait.
 */
export const HOST_RECONNECT_JITTER_ADAPTATION = 0.2;

/** A backoff's wait spread +-`HOST_RECONNECT_JITTER_ADAPTATION` by `random` (in [0, 1]; held to it). */
export function jitterReconnect(ms: number, random: () => number = Math.random): number {
  const r = Math.min(1, Math.max(0, random()));
  return Math.round(ms * (1 + HOST_RECONNECT_JITTER_ADAPTATION * (2 * r - 1)));
}

/**
 * The release review's M1 (the review's F1; the re-check's 1), an adaptation: the wait after central closes this host for
 * its message rate (`CONTROL_CLOSE.rate`) -- at least central's longest whole refill of the host's budget (its
 * `linkRefillMs`: the bytes' 160 MiB at 2 MiB/s + 8 KiB/s at no games, 79.7 s, the longest at any size; the frames' 64 s
 * at most), so the next welcome finds a full bucket, two whole welcomes, and a drop just after it still has its next. The
 * wait is what does the work: a host closed for its rate never loops on 1 s reconnects into an empty bucket. 80 s: the
 * smallest whole ten seconds past 79.7 s (the hello comes after the wait and the connect, so central's refill is at least
 * the wait); pinned against central's figure by `central/test/controlLinkRate.test.ts`.
 */
export const HOST_RATE_WAIT_MS_ADAPTATION = 80_000;

/**
 * The closes after which a quick retry is pointless: the owner must act first. SA-23: a clock central refused too -- the
 * host asks again at the cap (`HOST_RECONNECT_MAX_MS`, twice a minute), so it is back within that once its time is set,
 * and never hammers central meanwhile.
 */
/**
 * LATER 1990 (product track): a live link closed for its clock retries quickly at most once in this long (by the host's
 * clock); another inside it waits the cap -- so a host let in by a lenient hello and closed by its reports never loops,
 * and a host refused once long ago still gets the quick retry its games need inside central's grace.
 */
export const HOST_CLOCK_QUICK_EVERY_MS_ADAPTATION = 2 * HOST_RECONNECT_MAX_MS;

const REFUSALS: ReadonlySet<number> = new Set([CONTROL_CLOSE.unknown.code, CONTROL_CLOSE.revoked.code, CONTROL_CLOSE.badSignature.code, CONTROL_CLOSE.clock.code]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;
const isPlace = (g: unknown): g is number | string => isId(g) || (typeof g === 'string' && g.length > 0 && g.length <= 64);
const isText = (s: unknown, max = 128): s is string => typeof s === 'string' && s.length > 0 && s.length <= max;
/** SA-7c: the welcome's page origins -- at most 32, each a non-empty text of at most 256 characters. */
const isOrigins = (o: unknown): o is string[] => Array.isArray(o) && o.length <= 32 && o.every((x) => isText(x, 256));
const isDigests = (d: unknown): d is Record<string, string> =>
  isObject(d) && Object.entries(d).every(([k, v]) => k.length <= 64 && typeof v === 'string' && /^[0-9a-f]{64}$/.test(v));

/** The host's machine: one per supervisor, across reconnects. */
export class HostLink {
  phase: HostLinkPhase = 'idle';
  /** Central's last welcome. */
  welcomed: Welcome | null = null;
  /** How the last link ended. */
  lastClose: { code: number; reason: string } | null = null;
  /** LATER 1990: when this host last took the quick retry after a live link's clock close (its own clock), else null. */
  private clockQuickAt: number | null = null;
  /** SA-28: central's drain of this host, by its reason; null while not drained. */
  drainedBy: string | null = null;
  private port: LinkPort | null = null;
  private attempts = 0;
  private lastSent = '';
  private readonly held = new Map<number, SeatHold>();
  /** The review's F3: this link's results to send, in order (the welcome's unacked, then each new one), and those in flight. */
  private resultQueue: ResultEntry[] = [];
  private readonly inFlight = new Map<string, ResultEntry>();
  /** P3's review F3: results central answered `retry`, to resend after its next other ack; and each one's count of retries. */
  private retryLater: ResultEntry[] = [];
  private readonly retries = new Map<string, number>();
  /** P3's review F2: the games this host closed lately, with their reasons, for the hello (live or not when they closed). */
  private recentClosed: { game: number; reason: string; detail?: GameCloseDetail; at: number }[] = [];
  /**
   * M1 (the review's F1): the last close was central's for this host's rate -- the next welcome skips the reset of the
   * backoff's count (one, after a single rate close: a drop just after that welcome waits 2 s, not 1 s). A small extra;
   * the rate wait is what does the work.
   */
  private rateClosed = false;
  /** The release review's L6: the last `closed()` answered the backoff's wait (not a refusal's cap nor the rate's wait). */
  backingOff = false;

  /** HS-234: the match records' parts waiting for central, and those just sent; the next slice's timer while live. */
  private readonly records: MatchRecordQueue;
  private recordsTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly opts: HostLinkOptions) {
    this.records = new MatchRecordQueue(opts.now ?? Date.now, (line) => this.log(line));
  }

  /** The seats this host holds, as it will re-assert them. */
  holds(): SeatHold[] { return [...this.held.values()].map((h) => ({ ...h })); }

  /** The socket is open: wait for the challenge. */
  opened(port: LinkPort): void {
    if (this.phase === 'stopped') { port.close(1000, 'bye'); return; }
    this.port = port;
    this.phase = 'waiting';
    this.opts.onOpened?.();                                        // SA-34: central reached
  }

  /** A message from central. */
  receive(text: string): void {
    if (!this.port || this.phase === 'idle' || this.phase === 'stopped') return;
    let m: unknown;
    try { m = text.length > CONTROL_MAX_MESSAGE_BYTES ? null : JSON.parse(text); } catch { m = null; }
    if (!isObject(m) || m.v !== CONTROL_PROTOCOL_VERSION || typeof m.t !== 'string') { this.shut(CONTROL_CLOSE.malformed); return; }
    const t = m.t;
    if (t === 'challenge' && this.phase === 'waiting') {
      if (!isText(m.nonce)) { this.shut(CONTROL_CLOSE.malformed); return; }
      const s = this.stateNow();
      this.lastSent = JSON.stringify(s);
      // P3's review F2 (protocol 5): the games closed lately -- one closed while the link was down never told central
      // SA-23 (protocol 7, unreleased): the host's clock, which central checks against its own at every hello
      // MODERATION-CORE (LATER 1682): `modMutes: true`, additive at protocol 7 -- this host's match processes take `muteChanged`
      // DRAIN-ENDS-ROTATION (LATER 2550): `updatePushes: true`, additive at protocol 7 -- this link relays central's per-game
      // `updatePending` (a hand drain's close at the match's end) to its games, as the supervisor's own
      // MS-6 (MS.R2; product track, an adaptation): `publicReplays: true`, additive at protocol 7 -- this host's door takes
      // central's public replay grants (`replays.ts`); a central that does not know the member ignores it
      // CMV-3: a modded claim's declared packs, when the host was given its reader -- the hello's only, never a report's
      const declared = s.tier === 'modded' && this.opts.declaredPacks ? { declaredPacks: heldPacks(this.opts.declaredPacks) } : {};   // the fold: fail closed
      this.send({ t: 'hello', hostId: this.opts.key.hostId, ...s, ...declared, closed: this.closedSince(), now: this.clock(), publicReplays: true, modMutes: true, updatePushes: true, sig: this.opts.key.signHello(m.nonce, s.version) });
      this.phase = 'hello';
      return;
    }
    if (t === 'welcome' && this.phase === 'hello') {
      const w = m as unknown as Welcome;
      if (w.hostId !== this.opts.key.hostId || !isText(w.name, 64) || !isText(w.region, 32) || !isText(w.release, 64)
        || !isDigests(w.digests) || !Number.isSafeInteger(w.reportMs) || !isOrigins(w.origins)
        || (w.drain !== undefined && !isText(w.drain, DRAIN_REASON_MAX))
        || (w.grace !== undefined && !isGrace(w.grace))                                                   // SA-49: the grace
        || (w.matchRecords !== undefined && w.matchRecords !== true)                                     // MS-3
        || (w.seatClaims !== undefined && w.seatClaims !== true)) { this.shut(CONTROL_CLOSE.malformed); return; }   // SEAT_CLAIM
      this.welcome({
        hostId: w.hostId, name: w.name, region: w.region, release: w.release, digests: { ...w.digests }, reportMs: w.reportMs, origins: [...w.origins],
        ...(w.drain !== undefined ? { drain: w.drain } : {}),
        ...(w.grace !== undefined ? { grace: { release: w.grace.release, ms: w.grace.ms } } : {}),
        ...(w.matchRecords === true ? { matchRecords: true as const } : {}),   // MS-3
        ...(w.seatClaims === true ? { seatClaims: true as const } : {}),       // SEAT_CLAIM_ADAPTATION
      });
      return;
    }
    if (t === 'drain' && this.phase === 'live') {
      // SA-28: central's drain (SA.R21 (e)) -- a revoke's, first of all
      const reason = m.reason === undefined ? 'drain' : m.reason;
      if (!isText(reason, DRAIN_REASON_MAX)) { this.shut(CONTROL_CLOSE.malformed); return; }
      this.drained(reason);
      return;
    }
    if (t === 'seatRefused' && this.phase === 'live') {
      if (!isId(m.account) || !isPlace(m.game) || typeof m.reason !== 'string') { this.shut(CONTROL_CLOSE.malformed); return; }
      const refusal: SeatRefusal = { account: m.account, game: m.game, reason: m.reason };
      const have = this.held.get(refusal.account);
      if (have && have.game === refusal.game) this.held.delete(refusal.account);
      this.log({ level: 'warn', msg: 'seat refused', ...refusal });
      this.opts.onSeatRefused?.(refusal);
      return;
    }
    if (t === 'place' && this.phase === 'live') {
      const record = m.record;
      if (!isId(m.game) || !isObject(record) || record.game !== m.game || typeof record.map !== 'string') { this.shut(CONTROL_CLOSE.malformed); return; }
      this.place(m.game, record as unknown as PlacementRecord);   // SA-7i P3: a forge lobby's too (its `forge`, the supervisor's to read)
      return;
    }
    if (t === 'resultAck' && this.phase === 'live') {
      const match = m.match;
      if (!isId(m.game) || !isObject(match) || !isId(match.serial) || !Number.isSafeInteger(match.startedAt) || (match.startedAt as number) < 0
        || !(m.key === 'end' || isId(m.key)) || typeof m.outcome !== 'string' || !RESULT_OUTCOMES.has(m.outcome)) { this.shut(CONTROL_CLOSE.malformed); return; }
      const ack: ResultAck = { game: m.game, match: { serial: match.serial, startedAt: match.startedAt as number }, key: m.key, outcome: m.outcome as ResultOutcome };
      const k = resultKeyText(ack);
      const sent = this.inFlight.get(k);
      this.inFlight.delete(k);
      if (ack.outcome === 'retry') {
        // P3's review F3: kept; resent after the next other ack (or the next welcome), at most HOST_RESULT_RETRIES_ADAPTATION times
        const n = (this.retries.get(k) ?? 0) + 1;
        this.retries.set(k, n);
        if (n > HOST_RESULT_RETRIES_ADAPTATION) {
          this.retries.delete(k);
          this.opts.outbox?.setAside(ack, 'central kept asking a result to retry: kept aside', 'retries');
        } else if (sent) this.retryLater.push(sent);
        this.fillResults();
      } else {
        this.retries.delete(k);
        this.opts.outbox?.acked(ack);
        // P4's review M1: a refused round ends its match at central -- its waiting retries after it set aside now, not left
        // waiting (P4's re-check N2: only those after it -- a later round, or the match result, which follows round N-1;
        // a round before it central still counts). A refused match result sets none aside: its round N is refused on its own
        if (ack.outcome === 'refused' && ack.key !== 'end') {
          const refusedRound = ack.key;
          const sameMatch = (e: ResultEntry): boolean => e.game === ack.game && e.match.serial === ack.match.serial && e.match.startedAt === ack.match.startedAt
            && (e.key === 'end' || e.key > refusedRound);
          for (const e of this.retryLater.filter(sameMatch)) {
            this.retries.delete(resultKeyText(e));
            this.opts.outbox?.setAside(e, 'a round of its match refused: kept aside', 'match refused');
          }
          this.retryLater = this.retryLater.filter((e) => !sameMatch(e));
        }
        // an ack of its own game and match came: what central asked to retry there may follow now -- ahead of the queue,
        // in its order (the re-check: another game's ack says nothing of this one's missing round, and must not spend
        // its budget); a welcome resends every unacked entry anyway
        const own = this.retryLater.filter((e) => e.game === ack.game && e.match.serial === ack.match.serial && e.match.startedAt === ack.match.startedAt);
        if (own.length > 0) {
          this.retryLater = this.retryLater.filter((e) => !own.includes(e));
          this.resultQueue.unshift(...own);
        }
        this.fillResults();
      }
      if (this.opts.onResultAck) this.opts.onResultAck(ack);
      else if (!this.opts.outbox) this.log({ level: 'info', msg: 'a result ack, and no outbox to take it', game: ack.game, key: ack.key, outcome: ack.outcome });
      // SA-40 (the release review's H6): the ack that empties the outbox reported at once -- a drain waits on it -- not at
      // the next report's tick; one that leaves entries waits for that tick (no report an ack)
      if (this.opts.outbox?.depth?.() === 0) this.changed();
      return;
    }
    if (t === 'keysChanged' && this.phase === 'live') {                // SA-29's review F1: no fields of its own
      if (this.opts.onKeysChanged) this.opts.onKeysChanged();
      else this.log({ level: 'info', msg: 'keys changed, and no supervisor to refetch them' });
      return;
    }
    if (GAME_MESSAGES.has(t) && this.phase === 'live') {
      if (!isId(m.game)) { this.shut(CONTROL_CLOSE.malformed); return; }
      if (this.opts.onGame) this.opts.onGame(m as Record<string, unknown> & { t: GameMessageType; game: number });
      else this.log({ level: 'info', msg: 'a game message, and no game to take it', t, game: m.game });
      return;
    }
    const known = (CONTROL_MESSAGES as Record<string, { from: string; implemented: boolean }>)[t];
    if (known && known.from === 'central' && !known.implemented && this.phase === 'live') {
      this.log({ level: 'info', msg: 'declared, not implemented', t });
      return;
    }
    this.shut(CONTROL_CLOSE.malformed);
  }

  /** The periodic report (every `HOST_REPORT_MS`, the adapter's timer): sent whenever live, changed or not. */
  report(): void {
    if (this.phase !== 'live') return;
    const s = this.stateNow();
    this.lastSent = JSON.stringify(s);
    this.send({ t: 'report', ...s, now: this.clock() });               // SA-23: central checks the clock on every report
  }

  /**
   * The host's state as the hello and each report carry it: the supervisor's, SA-40 its outbox's depth when it has one,
   * and OT.R71 `respawn: true` -- this release's game process plays a record's selected respawn -- unless the state names
   * `respawn` itself (a test's older host, `undefined`: nothing on the wire).
   */
  private stateNow(): HostState {
    const s = this.opts.state();
    const depth = this.opts.outbox?.depth?.();
    const own: HostState = 'respawn' in s ? s : { ...s, respawn: true };
    return depth === undefined ? own : { ...own, outbox: depth };
  }

  /** SA-23: this host's clock, as the hello and every report carry it (ms, whole). */
  private clock(): number {
    return Math.floor((this.opts.now ?? Date.now)());
  }

  /** The host's state may have changed: reported at once if it did. */
  changed(): void {
    if (this.phase !== 'live') return;
    const s = this.stateNow();
    const text = JSON.stringify(s);
    if (text === this.lastSent) return;
    this.lastSent = text;
    this.send({ t: 'report', ...s, now: this.clock() });
  }

  /** A seat taken on this host (SA.R18): kept, and told to central when live (else at the next welcome). */
  hold(h: SeatHold): void {
    const hold: SeatHold = { account: h.account, game: h.game, ...(h.guest ? { guest: true } : {}) };
    this.held.set(hold.account, hold);
    if (this.phase === 'live') this.send({ t: 'seatHeld', ...hold });
  }

  /** A seat given back. */
  release(account: number, game: number | string, left?: boolean): void {
    // SEAT_CLAIM_ADAPTATION (a fresh review's finding, 2026-11-25): a promotion is kept for the welcomes to come only
    // while its account is in the game -- one that left and came back to watch is not told a player again
    if (left === true) this.playing.delete(`${game}/${account}`);
    const have = this.held.get(account);
    // HS-033: a seat given back at a map change (`left` false) and never taken again: its later `left` goes up all the same,
    // or central keeps the player on the game's list past every hold
    if (!have && left === true && this.phase === 'live') this.send({ t: 'seatReleased', account, game, left });
    if (!have || have.game !== game) return;
    this.held.delete(account);
    // SA-7a (the seat's ruling 3): `left`, the seat left its game (central frees the lobby seat too); absent, custody only.
    if (this.phase === 'live') this.send({ t: 'seatReleased', account, game, ...(left !== undefined ? { left } : {}) });
  }

  /**
   * SA-24 (the mid-lane review's 3.1): the vote bans kept, by game and account, until their game closes -- told at once
   * while live and again at every welcome; never dropped but past `HOST_VOTE_BANS_MAX_ADAPTATION` (the oldest, logged).
   */
  private readonly bans = new Map<string, { game: number; account: number }>();

  /** SA-24: the adapter found no pong within its deadline and terminated the socket. */
  pongMissed(): void {
    this.log({ level: 'warn', msg: 'control link: no pong within its deadline: terminated', deadlineMs: HOST_PONG_DEADLINE_MS_ADAPTATION });
  }

  /** SA-6 (SA.R13): the game's host seat handed on, told to central (its record a mirror); dropped when not live. */
  handOver(game: number, host: number): void {
    if (this.phase === 'live') this.send({ t: 'hostHandOver', game, host });
  }

  /**
   * SA-7c2 (protocol 3): the game's process ended -- its own `gameClosed`, or the supervisor's for an exit with none
   * (70 `failed`, any other `crashed`). Dropped when not live: central's welcome reconcile ends a placed game the next
   * hello does not list (SA-6d). LATER 537: the supervisor's carries the exit's `detail` (`GameCloseDetail`, bounded here
   * again), sent and kept for the hellos with it; a process's own close carries none.
   */
  gameClosed(game: number, reason: string, detail?: GameCloseDetail): void {
    const why = reason.slice(0, GAME_CLOSED_REASON_MAX);
    const d = detail === undefined ? undefined : gameCloseDetail(detail.code, detail.signal, detail.fatal);
    const extra = d === undefined ? {} : { detail: d };
    // P3's review F2: kept for the hellos of the next HOST_CLOSED_KEEP_MS_ADAPTATION, the newest HOST_CLOSED_IN_HELLO_MAX
    this.recentClosed = [...this.recentClosed.filter((c) => c.game !== game), { game, reason: why, ...extra, at: (this.opts.now ?? Date.now)() }].slice(-HOST_CLOSED_IN_HELLO_MAX);
    if (this.phase === 'live') this.send({ t: 'gameClosed', game, reason: why, ...extra });
    for (const [k, b] of this.bans) if (b.game === game) this.bans.delete(k);   // SA-24: its bans end with it
    for (const [k, b] of this.playing) if (b.game === game) this.playing.delete(k);   // SEAT_CLAIM: its promotions too
  }

  /** P3's review F2: the games closed in the last HOST_CLOSED_KEEP_MS_ADAPTATION, as the hello lists them. */
  private closedSince(): { game: number; reason: string; detail?: GameCloseDetail }[] {
    const since = (this.opts.now ?? Date.now)() - HOST_CLOSED_KEEP_MS_ADAPTATION;
    this.recentClosed = this.recentClosed.filter((c) => c.at > since);
    return this.recentClosed.map((c) => ({ game: c.game, reason: c.reason, ...(c.detail ? { detail: c.detail } : {}) }));   // LATER 537
  }

  /** SA-7c2 (protocol 3): a passed team vote removed `account` from `game` (the room's `onRemoved`); dropped when not live. */
  voteBan(game: number, account: number): void {
    // SA-24 (3.1): kept until its game closes, so a link down now, or found dead later, still tells it at the next welcome
    const key = `${game}/${account}`;
    if (!this.bans.has(key)) {
      this.bans.set(key, { game, account });
      let over = 0;
      while (this.bans.size > HOST_VOTE_BANS_MAX_ADAPTATION) { this.bans.delete(this.bans.keys().next().value!); over++; }
      if (over > 0) this.log({ level: 'warn', msg: 'vote bans past their bound: the oldest let go', count: over });
    }
    if (this.phase === 'live') this.send({ t: 'voteBan', game, account });
  }

  /**
   * SEAT_CLAIM_ADAPTATION: the promotions kept, by game and account, until their game closes -- told again at each
   * welcome that takes them, as the vote bans are (SA-24), so a link down at the promotion still reaches central.
   */
  private readonly playing = new Map<string, { game: number; account: number }>();

  /**
   * SEAT_CLAIM_ADAPTATION (a service adaptation with no original; the owner's word, 2026-11-24): a seat the room's queue
   * made a player in `game` (the room's `onPromoted`), for central's record (`Placement.seatPlaying`): sent while live
   * to a central whose last welcome said `seatClaims`, kept (bounded as the vote bans) and told again at the next.
   */
  seatPlaying(game: number, account: number): void {
    const key = `${game}/${account}`;
    if (!this.playing.has(key)) {
      this.playing.set(key, { game, account });
      while (this.playing.size > HOST_VOTE_BANS_MAX_ADAPTATION) this.playing.delete(this.playing.keys().next().value!);
    }
    if (this.phase === 'live' && this.welcomed?.seatClaims === true) this.send({ t: 'seatPlaying', game, account });
  }

  /**
   * SA-7i's re-check: a forge lobby's host gone or leaving, its seats for central's choice; dropped when not live (its
   * report's `pending` says it again at the next welcome).
   */
  forgeHostLeft(game: number, left: ForgeHostLeftWire): void {
    if (this.phase === 'live') this.send({ t: 'forgeHostLeft', game, ...left });
  }

  /** SA-7i's last review F2: the host driver's judgment of central's kick `req` (dropped when not live: central answers 503). */
  forgeKicked(game: number, req: number, answer: 'ok' | 'seat' | 'self', account: number | null): void {
    if (this.phase === 'live') this.send({ t: 'forgeKicked', game, req, answer, account });
  }

  /** SA-7i's last re-check: the lock's rev and the accounts seated at it (dropped when not live: central pushes it again at the welcome). */
  forgeLocked(game: number, rev: number, seated: number[]): void {
    if (this.phase === 'live') this.send({ t: 'forgeLocked', game, rev, seated });
  }

  /**
   * SA-8a (protocol 4): a result kept in the outbox, sent when live; when not, the next welcome sends it with every other
   * unacked entry (`welcome`). An entry signed by another key than this link's is never sent (the outbox sets it aside).
   */
  result(e: ResultEntry): void {
    if (this.phase !== 'live') return;
    this.resultQueue.push(e);
    this.fillResults();
  }

  /**
   * The review's F3 (b): while an inventory is read, what is written and swept meanwhile -- the read may have missed the
   * one and still hold the other, and central replaces this host's rows with the inventory at its end.
   */
  private reading: { added: Map<string, HostedReplayRow>; gone: Set<string> } | null = null;

  /** SA-9 (protocol 6): a replay a process finished, sent when live (else the next welcome's inventory carries it). */
  replay(row: HostedReplayRow): void {
    if (this.reading) { this.reading.gone.delete(row.id); this.reading.added.set(row.id, row); }
    if (this.phase !== 'live') return;
    if (!rowFitsTheWire(row)) { this.log({ level: 'warn', msg: 'a replay past the wire\'s bounds: not reported' }); return; }
    this.send({ t: 'replay', row });
  }

  /**
   * MS-3 (MS.R4, MS.R6; product track, an adaptation): a match record's part from a game's process, sent when live and
   * only while central's last welcome advertised `matchRecords` (a live central without it gets none, and none is kept).
   * HS-234 (MS.R7 amended by OT.R268): handed over while the link is not live, or while earlier parts still wait, it
   * waits behind them in the host's memory (`matchRecordQueue.ts`) for the next welcome that takes it.
   */
  matchRecord(part: MatchRecordPart): void {
    if (this.phase === 'stopped') return;
    const live = this.phase === 'live';
    if (live && this.welcomed?.matchRecords !== true) return;
    const text = JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...part });
    if (!live || this.records.size > 0) { this.records.push(part.part, text); return; }
    this.records.handed(part.part, text);
    this.port?.send(text);
  }

  /** HS-234: how many of the match records' parts wait for central (the supervisor's exit waits for them, bounded). */
  get recordsWaiting(): number { return this.records.size; }

  /**
   * HS-234: one slice of the records that wait, unless the socket still holds more than a slice's bytes unsent: on a slow
   * uplink the pings and the results would wait behind them, and the link be cut for its silence.
   */
  private sendSlice(): void {
    if ((this.port?.buffered?.() ?? 0) > MATCH_RECORD_SLICE_BYTES_ADAPTATION) return;
    for (const text of this.records.slice()) this.port?.send(text);
  }

  /** HS-234: the next slice, and while any part is left another look a slice's interval later, on this link alone. */
  private sendRecords(): void {
    this.sendSlice();
    if (this.records.size === 0) return;
    this.recordsTimer = setTimeout(() => { this.recordsTimer = null; this.sendRecords(); }, MATCH_RECORD_SLICE_MS_ADAPTATION);
    this.recordsTimer.unref?.();
  }

  private stopRecords(): void {
    if (this.recordsTimer) clearTimeout(this.recordsTimer);
    this.recordsTimer = null;
  }

  /** SA-9 (protocol 6): replays the retention swept, sent when live (else the next welcome's inventory leaves them out). */
  replayGone(ids: readonly string[]): void {
    if (this.reading) for (const id of ids) { this.reading.added.delete(id); this.reading.gone.add(id); }
    if (this.phase !== 'live') return;
    for (let i = 0; i < ids.length; i += REPLAY_GONE_IDS_MAX) this.send({ t: 'replayGone', ids: ids.slice(i, i + REPLAY_GONE_IDS_MAX) });
  }

  /**
   * SA-9: the inventory after a welcome -- every row the host reports, in parts each under `CONTROL_MAX_MESSAGE_BYTES`
   * (`first` on the first, `done` on the last; an empty one is one part, both), on the link it was asked on: a link gone
   * meanwhile sends nothing (the next welcome asks again). Rows past the wire's bounds are left out, logged. A file that could
   * not be read costs its own row alone and is tried again while the link is live (`REPLAYS_REREAD_MS_ADAPTATION`), as is a
   * directory that could not be read at all, for which no inventory goes: central keeps the rows it has. `tries` and `told`
   * are a later try's: the tries before it, and the ids an inventory on this link has carried (null: none went).
   */
  private async inventory(tries = 0, told: ReadonlySet<string> | null = null): Promise<void> {
    const source = this.opts.replays;
    if (!source) return;
    const port = this.port;
    let unread: string[] = [];
    const reading = { added: new Map<string, HostedReplayRow>(), gone: new Set<string>() };
    this.reading = reading;
    let rows: HostedReplayRow[];
    try { rows = await source.rows((files) => { unread = files.map((f) => `${f.path} (${f.code})`); }); } catch (e) {
      if (this.reading === reading) this.reading = null;
      this.reread(port, tries, told, [String(e)]);
      return;
    } finally { if (this.reading === reading) this.reading = null; }
    // the review's F3 (b): what was swept during the read left out, what was written during it put in (the newest, first)
    rows = [...reading.added.values(), ...rows.filter((r) => !reading.gone.has(r.id) && !reading.added.has(r.id))];
    // the review's F1: never past central's bound (the rows come newest first)
    if (rows.length > REPLAY_INVENTORY_ROWS_MAX) {
      this.log({ level: 'warn', msg: 'replays past the inventory\'s bound: the oldest not reported', count: rows.length - REPLAY_INVENTORY_ROWS_MAX });
      rows = rows.slice(0, REPLAY_INVENTORY_ROWS_MAX);
    }
    if (this.port !== port || this.phase !== 'live') return;
    const late = told ? rows.filter((r) => !told.has(r.id) && !reading.added.has(r.id)) : [];   // one written meanwhile has been told
    const whole = !told || late.length > REPLAYS_REREAD_ROWS_ADAPTATION;
    this.reread(port, tries, new Set([...(whole ? [] : told!), ...rows.map((r) => r.id)]), unread);
    if (late.length > 0) this.log({ level: 'info', msg: 'replays read at a later try', count: late.length });
    if (!whole) { for (const r of late) this.replay(r); return; }
    const door = source.door();
    const room = CONTROL_MAX_MESSAGE_BYTES - INVENTORY_ENVELOPE_BYTES - Buffer.byteLength(door, 'utf8');
    const parts: HostedReplayRow[][] = [];
    let part: HostedReplayRow[] = [], size = 0, skipped = 0;
    for (const r of rows) {
      const bytes = Buffer.byteLength(JSON.stringify(r), 'utf8') + 1;
      if (!rowFitsTheWire(r) || bytes > room) { skipped++; continue; }
      if (size + bytes > room && part.length > 0) { parts.push(part); part = []; size = 0; }
      part.push(r);
      size += bytes;
    }
    parts.push(part);
    if (skipped > 0) this.log({ level: 'warn', msg: 'replays past the wire\'s bounds: not reported', count: skipped });
    parts.forEach((p, i) => this.send({ t: 'replays', door, rows: p, first: i === 0, done: i === parts.length - 1 }));
  }

  /** The replays' next try on this link, when `unread` names any; said at the first try and once more at the last step. */
  private reread(port: LinkPort | null, tries: number, told: ReadonlySet<string> | null, unread: readonly string[]): void {
    if (unread.length === 0 || this.port !== port || this.phase !== 'live') return;
    const last = REPLAYS_REREAD_MS_ADAPTATION.length - 1, retryMs = REPLAYS_REREAD_MS_ADAPTATION[Math.min(tries, last)]!;
    if (tries === 0 || tries === last) {
      this.log({ level: 'warn', msg: 'replays not read, left out of the inventory until they are', files: unread.slice(0, UNREAD_NAMED_ADAPTATION), count: unread.length, retryMs });
    }
    if (this.rereading) clearTimeout(this.rereading);
    this.rereading = setTimeout(() => {
      this.rereading = null;
      if (this.port === port && this.phase === 'live') void this.inventory(tries + 1, told);
    }, retryMs);
    this.rereading.unref?.();
  }

  private rereading: ReturnType<typeof setTimeout> | null = null;

  /** The review's F3: the queue's next results sent while fewer than `HOST_RESULTS_IN_FLIGHT_ADAPTATION` are unacked. */
  private fillResults(): void {
    while (this.phase === 'live' && this.inFlight.size < HOST_RESULTS_IN_FLIGHT_ADAPTATION && this.resultQueue.length > 0) {
      const e = this.resultQueue.shift()!;
      const k = resultKeyText(e);
      if (this.inFlight.has(k)) continue;
      if (e.hostId !== this.opts.key.hostId) { this.log({ level: 'warn', msg: 'a result of another node key: not sent', game: e.game, key: e.key }); continue; }
      this.inFlight.set(k, e);
      this.send({
        t: 'roundResult', game: e.game, match: { serial: e.match.serial, startedAt: e.match.startedAt }, key: e.key, raw: e.raw, sig: e.sig,
        ...(e.resend ? { resend: true } : {}),                     // SA-8c: the operator's resend, judged again at central
      });
    }
  }

  /** SA-6: a placement answered -- by `onPlace`, else refused -- on the link it came by (a later link never hears it). */
  private place(game: number, record: PlacementRecord): void {
    const port = this.port;
    const answer = (a: PlaceAnswer): void => {
      if (this.port !== port || this.phase !== 'live') return;           // the link went meanwhile: central times it out
      if ('door' in a) this.send({ t: 'placed', game, door: a.door });
      else this.send({ t: 'placeRefused', game, reason: a.refused.slice(0, PLACE_REFUSED_REASON_MAX) });
    };
    if (!this.opts.onPlace) { answer({ refused: 'not placing' }); return; }
    let got: Promise<PlaceAnswer> | PlaceAnswer;
    try { got = this.opts.onPlace(record); } catch { answer({ refused: 'failed' }); return; }
    void Promise.resolve(got).then(answer, () => answer({ refused: 'failed' }));
  }

  /** The socket closed: answers the delay before the next connect, or null once stopped. */
  closed(code: number, reason: string): number | null {
    // LATER 1990: a LIVE link closed for its clock (central's reports' proof, not its hello's) retries at the backoff's
    // first step -- central's gone grace (20 s) is shorter than the refused hosts' wait (30 s), and live 2026-12-03 a
    // false proof (central's own stall) ended both hosts' games before their retries. The hello checks the clock again
    // on its own round trip, so a clock truly off is refused there and waits the cap; a second clock close in a row waits
    // it too, so a host let in by a lenient hello and closed by its reports never loops at the backoff.
    // The review's F4: "in a row" is a window, not for ever -- one quick retry per HOST_CLOCK_QUICK_EVERY_MS_ADAPTATION
    const at = (this.opts.now ?? Date.now)();
    const clockLive = code === CONTROL_CLOSE.clock.code && this.phase === 'live'
      && (this.clockQuickAt === null || at - this.clockQuickAt >= HOST_CLOCK_QUICK_EVERY_MS_ADAPTATION);
    if (clockLive) this.clockQuickAt = at;
    this.lastClose = { code, reason };
    this.port = null;
    if (this.rereading) clearTimeout(this.rereading);
    this.rereading = null;
    this.resultQueue = [];                                         // the next welcome takes the outbox's unacked afresh
    this.inFlight.clear();
    this.retryLater = [];                                          // (the retried among them; their counts kept)
    this.stopRecords();
    if (this.phase === 'stopped') return null;
    // HS-234: the records sent just before the drop wait again, ahead of the rest -- but none after a close for a message
    // central could not take (malformed, or 1009, too long): it may be one of them, and sent again would close every link
    this.records.closed(code !== CONTROL_CLOSE.malformed.code && code !== 1009);
    this.phase = 'idle';
    const rate = code === CONTROL_CLOSE.rate.code;                 // M1 (the review's F1): wait out central's refill
    const delay = clockLive ? reconnectDelay(this.attempts)
      : REFUSALS.has(code) ? HOST_RECONNECT_MAX_MS : rate ? HOST_RATE_WAIT_MS_ADAPTATION : reconnectDelay(this.attempts);
    this.backingOff = clockLive || (!REFUSALS.has(code) && !rate); // L6: the adapter spreads only these
    this.attempts += 1;
    if (rate) this.rateClosed = true;
    // SA-23: a clock refusal said for what it is -- the reason names the offset central measured
    const msg = code === CONTROL_CLOSE.clock.code
      ? 'central refused this host\'s clock: set its time (NTP: chrony or systemd-timesyncd, or the container host\'s)'
      : rate ? 'central closed this host for its message rate: waiting for its budget to refill' : 'control link closed';
    this.log({ level: REFUSALS.has(code) ? 'error' : 'warn', msg, code, reason, retryMs: delay });
    this.opts.onClosed?.();
    return delay;
  }

  /**
   * The supervisor stops: `bye` when live, then a normal close; no reconnect after. HS-234: one more slice of the records
   * that wait goes before the `bye` when live, with no wait for the rest: what is left is lost with the process, and said.
   */
  bye(): void {
    const port = this.port;
    const live = this.phase === 'live';
    this.stopRecords();
    if (live) this.sendSlice();
    if (this.records.size > 0) this.log({ level: 'warn', msg: 'match records not sent: the host stops', ...this.records.told });
    this.records.clear();
    this.phase = 'stopped';
    if (!port) return;
    if (live) port.send(JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, t: 'bye' }));
    port.close(1000, 'bye');
  }

  private welcome(w: Welcome): void {
    this.phase = 'live';
    // M1 (the review's F1): the welcome after a rate close skips the reset of the backoff's count (one: 2 s, not 1 s)
    if (this.rateClosed) this.rateClosed = false;
    else this.attempts = 0;
    this.welcomed = w;
    const s = this.opts.state();
    const files = compareDigests(w.digests, s.digests);
    if (!placedByWelcome(w, s.version, s.digests)) {
      // SA.R16: the operator sees why central does not place this host.
      this.log({ level: 'warn', msg: 'not placeable', release: w.release, version: s.version, files });
    } else if (w.release !== s.version) {
      // SA-49: placed in central's release grace -- the operator sees how long is left to pull central's release
      this.log({ level: 'info', msg: "welcomed in the release grace: pull central's release", name: w.name, region: w.region, release: w.release, version: s.version, graceMs: w.grace?.ms ?? 0 });
    } else {
      this.log({ level: 'info', msg: 'welcomed', name: w.name, region: w.region, release: w.release });
    }
    for (const h of this.held.values()) this.send({ t: 'seatHeld', ...h });
    for (const b of this.bans.values()) this.send({ t: 'voteBan', game: b.game, account: b.account });   // SA-24 (3.1): told again
    // SEAT_CLAIM_ADAPTATION: the promotions kept, told again to a central that takes them (central's mark is idempotent)
    if (this.welcomed?.seatClaims === true) for (const b of this.playing.values()) this.send({ t: 'seatPlaying', game: b.game, account: b.account });
    // SA-8a (SA.R23 (1)): every result central has not acked, in order, after the seats (central dedupes a resend by its
    // key) -- paced (the review's F3): this link's queue, at most HOST_RESULTS_IN_FLIGHT_ADAPTATION in flight
    this.resultQueue = this.opts.outbox?.pending() ?? [];
    this.inFlight.clear();
    this.retryLater = [];
    this.fillResults();
    // HS-234: then the match records kept while the link was down, a slice at a time; an older central takes none, and
    // they are let go (it keeps no records, and each part would close its link)
    if (this.records.size > 0) this.log({ level: 'info', msg: w.matchRecords === true ? 'match records kept while central was unreachable: sending' : 'match records dropped: this central takes none', ...this.records.told });
    if (w.matchRecords === true) this.sendRecords();
    else this.records.clear();
    this.opts.onWelcome?.(w);
    if (w.drain !== undefined) this.drained(w.drain);                // SA-28: still drained after a reconnect
    void this.inventory();                                          // SA-9: after the welcome (its door's name is known)
  }

  /** SA-28: central drained this host (`drain`, or a welcome carrying it): its reason kept and told. */
  private drained(reason: string): void {
    this.drainedBy = reason;
    if (this.opts.onDrain) this.opts.onDrain(reason);
    else this.log({ level: 'warn', msg: 'drained by central, and no supervisor to drain', reason });
  }

  private send(body: Record<string, unknown>): void {
    this.port?.send(JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...body }));
  }

  private shut(why: { code: number; reason: string }): void {
    const port = this.port;
    if (!port) return;
    this.log({ level: 'warn', msg: 'control link refused a message', reason: why.reason });
    port.close(why.code, why.reason);
  }

  private log(line: Record<string, unknown>): void {
    this.opts.log?.(line);
  }
}

/** A running adapter: `stop` says bye, closes, and cancels the reconnect and the report's timer. */
export interface HostLinkConnection { stop(): void }

/** SA-24: the adapter's liveness, overridable for a test (the adaptations' values otherwise). */
export interface HostLinkLiveness {
  pingMs?: number; pongDeadlineMs?: number;
  /** The release review's L6: the backoff's spread's source (`Math.random` by default; a test's fixed value). */
  random?: () => number;
}

/**
 * The thin `ws` adapter: connects `link` to central's control URL (`wss://<central>/hosts/control`), feeds it the
 * socket's events, reports every `HOST_REPORT_MS`, and reconnects after `link.closed`'s delay. SA-24: it pings central
 * every `HOST_PING_MS_ADAPTATION` and terminates the socket when no pong comes within `HOST_PONG_DEADLINE_MS_ADAPTATION`.
 */
export function connectHostLink(url: string, link: HostLink, liveness: HostLinkLiveness = {}): HostLinkConnection {
  const pingMs = liveness.pingMs ?? HOST_PING_MS_ADAPTATION;
  const pongDeadlineMs = liveness.pongDeadlineMs ?? HOST_PONG_DEADLINE_MS_ADAPTATION;
  let ws: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const ticker = setInterval(() => link.report(), HOST_REPORT_MS);
  ticker.unref?.();
  const connect = (): void => {
    retry = null;
    if (stopped) return;
    const socket = new WebSocket(url, { maxPayload: CONTROL_MAX_MESSAGE_BYTES, perMessageDeflate: false, handshakeTimeout: 10_000 });
    ws = socket;
    // SA-24: a ping each interval while open, one at a time; no pong by the deadline -- the path is dead: terminated
    let pinger: ReturnType<typeof setInterval> | null = null;
    let deadline: ReturnType<typeof setTimeout> | null = null;
    socket.on('open', () => {
      link.opened({
        send: (text) => { if (socket.readyState === WebSocket.OPEN) socket.send(text); },
        close: (code, reason) => socket.close(code, reason),
        buffered: () => socket.bufferedAmount,
      });
      pinger = setInterval(() => {
        if (deadline || socket.readyState !== WebSocket.OPEN) return;
        socket.ping();
        deadline = setTimeout(() => { link.pongMissed(); socket.terminate(); }, pongDeadlineMs);
        deadline.unref?.();
      }, pingMs);
      pinger.unref?.();
    });
    socket.on('pong', () => { if (deadline) clearTimeout(deadline); deadline = null; });
    socket.on('message', (data, isBinary) => link.receive(isBinary ? '' : data.toString()));
    socket.on('error', () => { /* the close that follows is the link's */ });
    socket.on('close', (code, reason) => {
      if (pinger) clearInterval(pinger);
      if (deadline) clearTimeout(deadline);
      pinger = null;
      deadline = null;
      if (ws === socket) ws = null;
      const delay = link.closed(code, reason.toString());
      // the release review's L6: the backoff's wait spread +-20%; a refusal's and the rate's as they are
      const wait = delay !== null && link.backingOff ? jitterReconnect(delay, liveness.random) : delay;
      if (!stopped && wait !== null) { retry = setTimeout(connect, wait); retry.unref?.(); }
    });
  };
  connect();
  return {
    stop(): void {
      stopped = true;
      clearInterval(ticker);
      if (retry) clearTimeout(retry);
      retry = null;
      link.bye();
      if (ws && ws.readyState === WebSocket.CONNECTING) ws.terminate();
    },
  };
}
