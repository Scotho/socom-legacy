import { CROSSROADS_XMAS, isMapVariant, type MapVariant } from '@s2u/archive/mapNames';
import { validRotation, type MapRotation } from '../../match/src/playlist';
import { randomBytes, verify } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { HOST_CAP_DEFAULT_ADAPTATION, HOST_SILENCE_MS, isRegion, type Directory, type LiveLink } from './directory';
import { isoMs } from '../../match/src/replay/retention';
import { REPLAY_ID_PATTERN, resultOf, type ReplayResult } from '../../match/src/replay/sidecar';
import { readForgeHostLeft, readForgeKicked, readForgeLocked, readForgeSeats, readForgeState, type ForgeHostLeftWire } from '../../match/src/pipe';   // SA-7i P5: one reader of a forge lobby's report
import { checkPackRef, readDeclaredPacks, type DeclaredPack, type PackRef } from '../../match/src/pipe';   // CMV-3: the declared-packs contract, re-exported
import { TOKEN_SKEW_MS } from '../../match/src/ticket';
import type { MatchRecordPart } from '../../match/src/stats/matchRecord';
import { INTAKE_WAITING_PER_LINK_MAX_ADAPTATION } from './hostResults';                 // SA-26's review F2: a link's waiting bound

/**
 * SA-5 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R5, SA.R13, SA.R16, SA.R18, SA.R21 (b)):
 * central's side of the **control link** -- the WebSocket a host's supervisor opens outward to central. A state
 * machine over messages (`CentralLink`, no socket inside it) and a thin `ws` adapter beside it (`controlLinkServer`).
 * The host's side is `packages/host/src/link.ts`; the packages share no code, so the wire's constants are written on
 * both sides and `test/controlLink.test.ts` pins them equal.
 *
 * **Product track, an adaptation throughout** (OT.R27: the services' wire is not the original's). Nothing the game
 * does changes here.
 *
 * The wire: one JSON object per message, `{ v: 4, t: <type>, ... }` (version 4 since SA-8a; 3 since SA-7c; 2 since SA-6).
 * - On open central sends `challenge { nonce }` (32 random bytes, base64url).
 * - The host answers `hello { hostId, sig, ...HostState }`; `sig` is its node key's Ed25519 signature over
 *   `"s2u-host-hello\n<CONTROL_PROTOCOL_VERSION>\n<nonce>\n<hostId>\n<version>"` (`...\n4\n...` since SA-8a; the host's
 *   `keys.ts` signs the same). Refused, closed with a named reason (`CONTROL_CLOSE`), when
 *   the message is malformed or at another protocol version, the host is unknown or revoked, or the signature does not
 *   verify against the validated public key; and when no hello comes within `HOST_HELLO_WAIT_MS`.
 * - Central answers `welcome { hostId, name, region, release, digests, reportMs, origins }`: the host as validated,
 *   central's release and the expected digests, so the supervisor logs why it is not placed (SA.R8, SA.R16), and (SA-7c,
 *   version 3) central's page origins, which the host's door and match processes check (SA-7b's ruling). SA-49
 *   (version 7, unreleased, additive): `grace { release, ms }` while central's release grace runs (SA.R8 as amended) --
 *   the release before central's and the time left -- so a host at it says placeable as central places it.
 * - Then `report { ...HostState }` every `HOST_REPORT_MS` and on change; `seatHeld { account, game, guest? }` and
 *   `seatReleased { account, game }` (SA.R18), a hold of an account held elsewhere answered `seatRefused { account,
 *   game, reason }`; `bye`. A host silent for `HOST_SILENCE_MS` is closed; a revoke closes its link (`Directory`).
 * - SA-6 (version 2): central sends `place { game, record }` (the game's record, whole: SA.R13) and the host answers
 *   `placed { game, door }` or `placeRefused { game, reason }`; central's pushes to a placed game (SA.R19) --
 *   `seatFreed`, `gameEnded`, `worldChanged`, `loadoutChanged`, `ignoreChanged` -- and the host's `hostHandOver { game,
 *   host }` (SA.R13: the hand-over is the match server's, central's record its mirror). Central's handling of `placed`,
 *   `placeRefused` and `hostHandOver` is the placement's (`placement.ts`, through `CentralLinkOptions.games`).
 * - SA-8a (version 4; SA.R23): the host's `roundResult { game, match: { serial, startedAt }, key, raw, sig }` -- `key` the
 *   round or `'end'` (the match's result), `raw` the report string its supervisor signed, `sig` that signature -- goes to
 *   the results intake (`CentralLinkOptions.results`, `hostResults.ts`), and once its outcome is durable central answers
 *   `resultAck { game, match, key, outcome }` (`'counted'` journaled for the results worker, `'seen'` decided before,
 *   `'refused'` dead-lettered). With no intake (the live wiring is SA-8's last part) a result is logged, never acked.
 * - SA-23 (protocol 7, unreleased, so no bump): the hello's and every report's `now`, the host's clock in ms when it sends
 *   them. At the hello central compares it with its own around the challenge's round trip (`hostClockOffset`) and refuses
 *   a host whose clock is surely more than `HOST_CLOCK_SKEW_MAX_MS` off -- its game tokens would be refused by its match
 *   servers -- closing with `CONTROL_CLOSE.clock`, the offset named in the reason. A slow hello widens the interval, so a
 *   host may get in up to `HOST_CLOCK_SKEW_MAX_MS` plus the hello's round trip off (at most about 15 s: the hello waits
 *   `HOST_HELLO_WAIT_MS`, checked each `CONTROL_TICK_MS`). The review's (a), (b): every report is checked too
 *   (`reportClockBound`), so such a host -- and one whose clock drifts on a live link -- is closed at its first report
 *   that proves it (within `HOST_REPORT_MS`, 5 s): ahead at once, behind once two reports in a row prove it. A hello or a
 *   report without `now` is malformed.
 * - SA-28 HOST-DRAIN (SA.R21 (e); protocol 7, unreleased, so no bump): central's `drain { reason }` built -- a revoke
 *   drains first (`Directory.revokeDraining`): the host refuses placements and drains its games (each match server refuses
 *   new hellos, lets a running round finish and closes), and the welcome carries `drain` while it lasts, so a reconnect
 *   stays drained.
 * - SA-8c (protocol 7, unreleased, so no bump): `roundResult`'s `resend: true` -- the host operator's resend of a result
 *   its supervisor kept aside (`host/src/cli/results.ts`), which the intake judges again (`hostResults.ts`); any other
 *   value of `resend` is malformed.
 * - SA-40 DRAIN-OUTBOX (protocol 7, unreleased, so no bump): the hello's and every report's `outbox`, the results the
 *   host's outbox holds unacked -- a drain completes only once it is 0; absent (an older host), as before; any other value
 *   is malformed.
 * - LATER 531 (protocol 7 unchanged, additive, as OT.R71's `respawn`): the hello's and every report's `navMaps`, the maps
 *   whose bot navigation graph the host's release holds, finished (`[]` while it builds) -- an FF lobby is placed only
 *   where it names the lobby's map; absent (an older host), placed as before; anything but a list of stems is malformed.
 * - LATER 537 (protocol 7 unchanged, additive, as `navMaps`): `gameClosed`'s and the hello's `closed` entries' optional
 *   `detail { code, signal, fatal? }` (`GameCloseDetail`), the exit of a process that ended with no close of its own --
 *   logged with the close and kept with a `crashed` or `failed` placement's end (`endDetail`); absent (an older host, or
 *   the process's own close), as before; a malformed one is dropped and the close taken (`readCloseDetail`).
 * - P537-F1 (protocol 7 unchanged, additive, as BOTS-LAND's `bots` and `match`): a report's game's `unranked: true`, the
 *   match under way a bot match (BTL.R10: a bot setting at its launch or a CPU at any point, CPUs seated now or not) --
 *   with `match`, its serial recorded and its results refused (`Placement.noteBots`, `hostResults.ts`); absent (an older
 *   host, or a match without bots), as before; any other value is malformed.
 * - LCM-3 (protocol 7 unchanged, additive, as `parked` and `unranked`; the LIVE cards plan): a report's game's `roster`
 *   (each seat's side and watcher flag, its seats the game's own), `rounds` (each side's wins, the round, the wins that end
 *   the match; null in respawn), `respawnScore` (a respawn match's side totals), `nextMap` (the playlist's next stem) and
 *   `matchStartedAt` -- central's live view's (`RoomService.liveRoster` and the rest); absent (an older host), its readers
 *   answer null; a malformed one refuses the report.
 * - CMV-3 (protocol 7 unchanged, additive; the community-mods plan): a hello may carry `declaredPacks`, the packs a modded
 *   host runs. Read only from a host whose DERIVED tier is `modded`, after the tier judgment (`readDeclaredPacks`; absent,
 *   none); an invalid one closes the link `CONTROL_CLOSE.malformed`. From any other host it is never read, kept or
 *   logged. Kept on the live link alone, in memory -- laid over each report's state (`HostState.declaredPacks`; reports do
 *   not carry it) and gone with the link; nothing is written to a kept file.
 * - The other families are declared (`CONTROL_MESSAGES`, `implemented: false`): a declared message is logged and
 *   ignored; a type the protocol does not name closes the link.
 * - The release review's M1 (no protocol change): a welcomed host's frames are bounded -- frames and bytes, a burst and a
 *   rate, kept per host across its links (`linkBudget`, `LinkRates`) -- and past the bound the link is closed
 *   `CONTROL_CLOSE.rate`; the link's own log lines are windowed (`LINK_LOG_LINES_PER_WINDOW_ADAPTATION`).
 */

/**
 * The control link's protocol version: every message carries it as `v`. As the host's. 2 since SA-6 (the placement, its
 * answers, central's pushes and the host's hand-over implemented; `placed` and `placeRefused` new); 1 was SA-5's. 3 since
 * SA-7c1: the welcome carries `origins`; SA-7c2 implements the host's `gameClosed { game, reason }` and `voteBan { game,
 * account }` (`since: 3`), heard by the placement (`LinkGames`). 4 since SA-8a: `roundResult` implemented in its signed
 * shape (SA.R23 (4)) and central's `resultAck` new (`since: 4`). 5 since P3's review F2: the hello's `closed` -- the games
 * the host closed in its last `HOST_CLOSED_KEEP_MS_ADAPTATION`, `{ game, reason }`, at most `HELLO_CLOSED_MAX` -- so a game
 * closed while the link was down ends as a normal close (`LinkGames.welcomed`), not as its host gone. 6 since SA-9 (SA.R24):
 * the host's replays -- `replay { row }` implemented (declared at 1 as `{ game, replayId }`, too thin), `replayGone { ids }`
 * and the inventory `replays { door, rows, first, done }` new, all to `CentralLinkOptions.replays`. 7 since SA-7h (SA.R14):
 * the hello's and report's `standing` are the host's standing rooms, each with its `door` (`<base>/r/<room>`), and their
 * seats are held by the room's key (`seatHeld`, `seatReleased`, central's `seatRefused` of one) -- no new message type;
 * and SA-8c's `roundResult` `resend: true` (the operator's resend, judged again); and SA-29's review F1 (unreleased,
 * so no bump; a new message a host at 7 must take): central's `keysChanged {}` at each rotation of its token key, to
 * every live host (`Directory.tellLive`), which refetches the key document at once.
 */
export const CONTROL_PROTOCOL_VERSION = 7;

/** P3's review F2: the most closed games a hello lists (the host's `HOST_CLOSED_IN_HELLO_MAX`, pinned equal). */
export const HELLO_CLOSED_MAX = 256;

/** The control link's path on central's hostname (SA.R3's routing names it with the API paths when it is wired). */
export const CONTROL_PATH = '/hosts/control';

/** The plan's (SA-5's row): a host reports every 5 s, and on change. An adaptation. As the host's. */
export const HOST_REPORT_MS = 5_000;

/**
 * An adaptation: how long central waits for the hello after its challenge -- a host answers at once, so ten seconds
 * covers a slow link and bounds a socket that never speaks.
 */
export const HOST_HELLO_WAIT_MS = 10_000;

/** An adaptation: how often the adapter checks the links' silence and hello waits. */
export const CONTROL_TICK_MS = 1_000;

/**
 * SA-24 (LINK-LIVENESS; the mid-lane review's 2.3), an adaptation: central pings each host's link every report interval
 * and, no pong within two of them, terminates the socket -- the host leaves the live view (its gone grace starts) within
 * a ping and a deadline (15 s at worst), before its silence bound (`HOST_SILENCE_MS`, 20 s, still the backstop of a link
 * that answers pings but sends nothing). Terminated, not closed: no close handshake waits on a dead path.
 */
export const CONTROL_PING_MS_ADAPTATION = HOST_REPORT_MS;
export const CONTROL_PONG_DEADLINE_MS_ADAPTATION = 2 * HOST_REPORT_MS;

/** An adaptation: the longest message either side accepts, in bytes. As the host's. */
export const CONTROL_MAX_MESSAGE_BYTES = 262_144;

/**
 * The batch review's F4: the longest `gameClosed` reason central reads (`isText`), and so the longest the host sends (it
 * cuts to it). Its reasons are a close's names (`empty`, `crashed`), a few letters; 32 is room past them. As the host's.
 */
export const GAME_CLOSED_REASON_MAX = 32;
/**
 * The batch review's F4: the longest `placeRefused` reason central keeps (it cuts to it, never refuses), and the host
 * sends. CMV-3 (the community-mods plan; a wire bound of ours, additive in effect): 64 -> 96, so a pack refusal
 * `pack:<id>` -- a pack id up to 72 characters (`checkPackRef`), 77 with its prefix -- comes through whole; an id is never
 * cut. An older central still cuts at 64, harmlessly: it keeps the `pack:` prefix and the id's start. As the host's.
 */
export const PLACE_REFUSED_REASON_MAX = 96;

/**
 * LATER 537 (product track, an adaptation: our wire; nothing the game does changes): a host's close of a process that
 * ended with no `gameClosed` of its own -- its exit `code` and `signal`, and `fatal`, a short identifier of what killed it
 * (`heap` for V8's heap abort, else the class the match's last resort names). Never a message, a stack or a path. As the
 * host's (`host/src/link.ts`).
 */
export interface GameCloseDetail { code: number | null; signal: string | null; fatal?: string }
/** LATER 537: a detail's signal -- a signal's name (`SIGABRT`), nothing else. As the host's. */
export const GAME_CLOSE_SIGNAL_PATTERN = /^SIG[A-Z0-9]{1,12}$/;
/** LATER 537: a detail's `fatal` -- an identifier (`heap`, an error's class), nothing else. As the host's. */
export const GAME_CLOSE_FATAL_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** LATER 537: the largest exit code a detail carries, by magnitude (a Windows status is a 32-bit word). As the host's. */
export const GAME_CLOSE_CODE_MAX = 0xffff_ffff;

/**
 * LATER 537: a close's detail as the link reads it, copied member by member -- `undefined` when absent (an older host, or
 * the process's own close) and `null` when malformed. A malformed one is dropped and its close still taken, unlike the
 * state's optional fields (`outbox`, `respawn`, `navMaps`), whose malformed value closes the link: those steer central (a
 * drain, a placement), this only describes a close that has happened -- refusing it would lose the close itself, and in a
 * hello's `closed` list would refuse the host's every reconnect for `HOST_CLOSED_KEEP_MS_ADAPTATION`.
 */
export function readCloseDetail(d: unknown): GameCloseDetail | null | undefined {
  if (d === undefined) return undefined;
  if (!isObject(d)) return null;
  const codeOk = d.code === null || (Number.isSafeInteger(d.code) && Math.abs(d.code as number) <= GAME_CLOSE_CODE_MAX);
  const signalOk = d.signal === null || (typeof d.signal === 'string' && GAME_CLOSE_SIGNAL_PATTERN.test(d.signal));
  const fatalOk = d.fatal === undefined || (typeof d.fatal === 'string' && GAME_CLOSE_FATAL_PATTERN.test(d.fatal));
  if (!codeOk || !signalOk || !fatalOk) return null;
  return { code: d.code as number | null, signal: d.signal as string | null, ...(d.fatal !== undefined ? { fatal: d.fatal as string } : {}) };
}
/** SA-28: the longest drain reason either side reads (`drain { reason }`, the welcome's `drain`). As the host's. */
export const DRAIN_REASON_MAX = 32;

/** Each close central sends, with its code and reason. As the host's. */
export const CONTROL_CLOSE = {
  malformed: { code: 4000, reason: 'malformed' },
  protocol: { code: 4001, reason: 'protocol version' },
  unknown: { code: 4002, reason: 'unknown host' },
  revoked: { code: 4003, reason: 'revoked' },
  badSignature: { code: 4004, reason: 'bad signature' },
  helloTimeout: { code: 4005, reason: 'hello timeout' },
  silent: { code: 4006, reason: 'silent' },
  replaced: { code: 4007, reason: 'replaced' },
  /**
   * SA-8a's re-check N1: a host result whose outcome central could not make durable (an unwritable journal, an unreadable
   * seen row, a failed dead letter): the link closed, so the host's outbox resends it -- and every result after it, in
   * order -- at its next welcome, instead of the result holding an in-flight slot (and its successors refused out of
   * sequence) on a link that stays open.
   */
  notDurable: { code: 4008, reason: 'result not durable' },
  /**
   * SA-23: the host's clock is surely past `HOST_CLOCK_SKEW_MAX_MS` from central's at its hello. The close's reason is
   * this one followed by the offset (`clock skew: host +6000 ms ...`), so the host's log says by how much.
   */
  clock: { code: 4009, reason: 'clock skew' },
  /**
   * SA-26's review F2: more results waiting on this link than `INTAKE_WAITING_PER_LINK_MAX_ADAPTATION` (`hostResults.ts`):
   * a flood, closed; an honest host never has that many unacked, and its outbox resends at its next welcome.
   */
  flood: { code: 4010, reason: 'too many results waiting' },
  /**
   * The release review's M1: the host sent more frames, or more bytes, than its budget (`linkBudget`, `LinkRates`): closed;
   * it waits `HOST_RATE_WAIT_MS_ADAPTATION` (`host/src/link.ts`), a whole refill, and its next links find its bucket as
   * this one left it, refilled by the time between.
   */
  rate: { code: 4011, reason: 'over its message rate' },
  /** CHT-2: the hello's tier is not the record's. The record decides. */
  tier: { code: 4012, reason: 'tier' },
  stopping: { code: 1001, reason: 'central stopping' },
} as const;

/**
 * SA-46b HOST-VISIBILITY (product track, an adaptation): why a control link closed, as `/metrics` counts it -- a
 * `CONTROL_CLOSE` key (by its code, `linkCloseReason`), the host's `bye`, its socket closed by the peer, a missed pong
 * (SA-24's terminate), or `other` (a code no key names; none is sent today).
 */
export type LinkCloseReason = keyof typeof CONTROL_CLOSE | 'bye' | 'peer' | 'pong' | 'other';
export const LINK_CLOSE_REASONS: readonly LinkCloseReason[] = [...(Object.keys(CONTROL_CLOSE) as (keyof typeof CONTROL_CLOSE)[]), 'bye', 'peer', 'pong', 'other'];
/** SA-46b: a close's name by its code -- every close central sends (`shut`), the directory's revoke and replace among them. */
export function linkCloseReason(code: number): LinkCloseReason {
  if (code === 1000) return 'bye';
  return (Object.keys(CONTROL_CLOSE) as (keyof typeof CONTROL_CLOSE)[]).find((k) => CONTROL_CLOSE[k].code === code) ?? 'other';
}
/**
 * SA-46b: where a link's closes are counted (`hostMetrics.ts` `HostCounters`): at the hello with no host (its id is not
 * proven there), live with its welcomed host's id.
 */
export interface LinkCloseCounter { linkClosed(reason: LinkCloseReason, phase: 'hello' | 'live', hostId: string | null): void }

/**
 * SA-23 CLOCK-OFFSET (the mid-lane review's §2.2), an adaptation: the margin kept under the game tokens' skew
 * (`TOKEN_SKEW_MS`, `match/src/ticket.ts`, kept at 5 s) when a host's clock is checked -- a clock drifts between hellos,
 * and a token is checked a little after it is minted -- so a host is refused before its players' tokens are.
 */
export const HOST_CLOCK_MARGIN_MS_ADAPTATION = 1_000;
/** SA-23: the most a host's clock may be off central's at its hello: the tokens' skew less the margin (4 s). */
export const HOST_CLOCK_SKEW_MAX_MS = TOKEN_SKEW_MS - HOST_CLOCK_MARGIN_MS_ADAPTATION;

/**
 * SA-23: a host's clock offset from central's, from its hello's `now` (`hostNow`), the challenge's send (`challengedAt`)
 * and the hello's arrival (`receivedAt`), both central's. The hello was sent somewhere inside the challenge's round
 * trip, so the offset lies in `[hostNow - receivedAt, hostNow - challengedAt]`: `offsetMs` is its middle, `halfRttMs`
 * how far it may be from it, and `past` whether every offset in it is beyond `HOST_CLOCK_SKEW_MAX_MS` -- a slow link
 * never refuses a host whose clock may be right.
 */
export function hostClockOffset(hostNow: number, challengedAt: number, receivedAt: number): { offsetMs: number; halfRttMs: number; past: boolean } {
  const low = hostNow - receivedAt, high = hostNow - challengedAt;
  const nearest = low > 0 ? low : high < 0 ? -high : 0;
  return { offsetMs: Math.round((low + high) / 2), halfRttMs: Math.round((high - low) / 2), past: nearest > HOST_CLOCK_SKEW_MAX_MS };
}

/**
 * SA-23 (the review's (a), (b)): what one report proves of a live host's clock offset. A message one way gives a lower
 * bound -- it was sent no later than it arrived: `offset >= hostNow - receivedAt` -- so a host ahead past the bound is
 * proven at once (`ahead`). The upper bound needs the message's delay: `offset <= hostNow - receivedAt + delayMs`, the
 * delay bounded by the link's round trip (`delayMs`: the larger of the hello's and SA-24's latest ping's), so `behind`
 * is only as sure as that bound -- a report held up longer than the round trip looks behind -- and the link closes for
 * it only when two reports in a row prove it. `boundMs`: the bound nearest central's clock, the offset named.
 */
export function reportClockBound(hostNow: number, receivedAt: number, delayMs: number): { ahead: boolean; behind: boolean; boundMs: number } {
  const low = hostNow - receivedAt, high = low + Math.max(0, delayMs);
  if (low > HOST_CLOCK_SKEW_MAX_MS) return { ahead: true, behind: false, boundMs: low };
  if (high < -HOST_CLOCK_SKEW_MAX_MS) return { ahead: false, behind: true, boundMs: high };
  return { ahead: false, behind: false, boundMs: low > 0 ? low : high < 0 ? high : 0 };
}

/**
 * LATER 1990 (product track; a browser-era server's own check, no original): how far apart, by the host's clock, two
 * reports must have been sent for the second to be a second proof that the host is behind. A state change's report goes
 * out at once (host/src/link.ts `changed`), so a burst can be read together however its clock stands.
 */
export const HOST_CLOCK_PROOF_SPAN_MS_ADAPTATION = 1_000;

/**
 * LATER 1990: whether a second report proving the host behind was read at its own pace after the first -- sent at least
 * `HOST_CLOCK_PROOF_SPAN_MS_ADAPTATION` later by the host's clock, and read no sooner after the first than that span less
 * the delay bound. Reports that queued behind central's own event-loop stall are read back to back (live 2026-12-03: a
 * ~5 s stall after central's restart read as -4822 / -5286 ms of skew and closed both hosts), so they fail it; a clock
 * truly behind sends its reports at its pace and they are read at it.
 */
export function behindProofPaced(first: { hostNow: number; readAt: number }, hostNow: number, readAt: number, delayMs: number): boolean {
  const sent = hostNow - first.hostNow;
  // the review's F1: never less than the span itself -- a delay bound a stall inflated (the hello's round trip) must not
  // let two frames read back to back pass
  return sent >= HOST_CLOCK_PROOF_SPAN_MS_ADAPTATION
    && readAt - first.readAt >= Math.max(HOST_CLOCK_PROOF_SPAN_MS_ADAPTATION, sent - Math.max(0, delayMs));
}

/**
 * LATER 1990 (Codex 2; product track): how long central remembers a stall of its own event loop. A report read in a
 * stall's shadow has its delay bound widened by it, for this long after: two separate stalls each holding one report
 * (no on-time report between) cannot prove a right host behind. 30 s: six reports' time, past the gone grace.
 */
export const LOOP_LAG_WINDOW_MS_ADAPTATION = 30_000;

/**
 * LATER 1990: central's own event-loop lag, as the control clock sees it -- each tick's lateness past `CONTROL_TICK_MS`,
 * the longest kept for `LOOP_LAG_WINDOW_MS_ADAPTATION`, or the tick overdue right now (a stall whose tick has not yet
 * run: frames read in the same turn of the loop come before it). `now` is central's clock.
 */
export class LoopLag {
  private last: number;
  private late: { at: number; ms: number }[] = [];
  constructor(private readonly now: () => number) { this.last = now(); }
  tick(): void {
    const t = this.now();
    const ms = t - this.last - CONTROL_TICK_MS;
    this.last = t;
    if (ms > 0) this.late.push({ at: t, ms });
    this.late = this.late.filter((l) => t - l.at <= LOOP_LAG_WINDOW_MS_ADAPTATION);
  }
  ms(): number {
    const t = this.now();
    let most = Math.max(0, t - this.last - CONTROL_TICK_MS);
    for (const l of this.late) if (t - l.at <= LOOP_LAG_WINDOW_MS_ADAPTATION) most = Math.max(most, l.ms);
    return most;
  }
}

// ---- M1: the link's rate bound and its log window ----

/**
 * The release review's M1 (`docs/plans/briefs/2026-10-19-sa-release-review.md`; the plan's SA-42a), an adaptation: **a
 * welcomed host's frames are bounded** -- a token bucket of frames and one of bytes, each a burst and a rate a second, kept
 * per host across its links (`LinkRates`: a reconnect does not refill it, so a host closed for its rate is not handed a
 * new burst at each welcome) and sized by the host's games `G` (`linkGames`). Past either, the link is closed
 * `CONTROL_CLOSE.rate` and the host waits out a whole refill before it asks again (`host/src/link.ts`
 * `HOST_RATE_WAIT_MS_ADAPTATION`; below). The hello and every frame
 * after it are counted but one: a `roundResult` the intake's queue takes (SA-26, the live wiring), which central paces
 * itself -- the host keeps at most `HOST_RESULTS_IN_FLIGHT_ADAPTATION` (32) unacked and sends the next as each ack returns,
 * central acks from its group commit, and past `INTAKE_WAITING_PER_LINK_MAX_ADAPTATION` (64) waiting the link is closed
 * `flood` -- so a reconnect's whole outbox (up to the host's 10 000, `host/src/outbox.ts`) drains at central's own pace and
 * is never refused for its rate. Without the queue (no intake, or a test's synchronous one) a result is counted as any frame.
 *
 * Sized for the honest peak with margin (a false refusal costs more than a missed bound). A game here is a game or a standing room, each at most 24 seats (16 players and 8 watchers).
 * **Each burst holds two whole welcomes** at the readers' bounds (the re-check's 1): a link dropped just after its
 * welcome -- the bucket that welcome spent not yet refilled -- still has its next whole.
 *
 * Frames:
 * - Burst, the base: a welcome's, the whole host's -- the hello, 1; every vote ban told again, at most
 *   `HOST_VOTE_BANS_MAX_ADAPTATION` 1 024 (`host/src/link.ts` `welcome`); the results in flight, 32 (when counted); the
 *   replays inventory, 10 000 rows (`REPLAY_INVENTORY_ROWS_MAX`) at the readers' bounds (at most 8 KiB each) cut under
 *   `CONTROL_MAX_MESSAGE_BYTES`, about 320 parts; a `replayGone` and a few reports -- about 1 380; two: 2 760: **4 096**.
 * - Burst, each game: a welcome's -- its seats re-asserted, 24; its distinct states reported as they change, at most 32;
 *   SA-38's welcome resync (`placement.ts` `resync`, 3M+4 frames central to host, M <= 24 members: 76), counted as though
 *   each drew a frame back (each is idempotent where it lands, so few do); its round's and its match's results, 2 -- 134;
 *   two, and a whole game's join after them (24 `seatHeld` and 24 reports): 316: **384**.
 * - Rate, the base: the periodic report (one each `HOST_REPORT_MS`, 0.2/s), a replay row at each finish, and the base
 *   burst refilled within about a minute (4 096 / 64 = 64 s): **64/s**.
 * - Rate, each game: a forge lobby's or a standing room's status at most once a second (their one-second timers,
 *   `match/src/forgeProcess.ts`, `match/src/standing.ts` `STANDING_STATUS_MS`), a report each; seat churn, a whole game's
 *   seats leaving and joining once a minute with a report each, under 2/s; a round's result, under one a minute -- about
 *   3/s: **8/s**.
 *
 * Bytes (a report carries the host's whole state, so it grows with `G`: `linkReportBytes`, the base fields at most 8 KiB
 * -- the disc's 37 digests about 3.4 KiB, the stems, the release -- and each game at most 6 KiB: 24 seats and a forge
 * lobby's detail of 24 seats each named at 31 bytes, about 4.1 KiB):
 * - Burst: a welcome's inventory at the readers' bounds (10 000 x 8 KiB, 78 MiB), 80 MiB; two: **160 MiB**; and each
 *   game's whole reports, 32 a welcome, two, and 24 for a join after them: 88: **96 whole reports a game**.
 * - Rate: the base's frames and an inventory refilled: **2 MiB/s**; the periodic report and its margin, **one whole report
 *   a second**; and **four whole reports a game a second** (its status and seat churn above, about two, doubled).
 *
 * At the default cap (8 games, no standing room): 7 168 frames at once and 128/s, 202 MiB at once and 3.8 MiB/s. A host
 * in a loop of small frames at line rate is closed within about a second, one of 256 KiB frames within about two
 * seconds, and its reconnects find the bucket as it was left. `test/controlLinkRate.test.ts` drives the peak above.
 *
 * The review's F1: a host closed for its rate waits `HOST_RATE_WAIT_MS_ADAPTATION` (`host/src/link.ts`) before it asks
 * again -- past the longest whole refill of both buckets (`linkRefillMs`: the frames' 4 096 / 64 = 64 s at no games,
 * towards 384 / 8 = 48 s as G grows; the bytes' 160 MiB at 2 MiB/s + 8 KiB/s, 79.7 s at no games, towards 96 / 4 = 24 s;
 * the longest 79.7 s, at G = 0), so the welcome after the wait finds a full bucket -- two whole welcomes -- and a drop
 * just after it still has its next; an ordinary 1 s reconnect into a bucket its last welcomes drained would be closed
 * again at every welcome. (The host also skips the reset of its backoff's count at that welcome -- a count of one, so a
 * drop just after it waits 2 s, not 1 s; the wait is what does the work.) The buckets and the log window run on a
 * monotonic clock (`CentralLinkOptions.monotonic`, the review's F4 (b)): a wall clock stepped back freezes no refill.
 *
 * A result the queue paces is bounded by central's own pace (32 in flight a host, 64 waiting a link, a group commit of at
 * most 64 a turn), not by a rate.
 */
export const LINK_FRAMES_BURST_BASE_ADAPTATION = 4_096;
export const LINK_FRAMES_BURST_PER_GAME_ADAPTATION = 384;
export const LINK_FRAMES_PER_SEC_BASE_ADAPTATION = 64;
export const LINK_FRAMES_PER_SEC_PER_GAME_ADAPTATION = 8;
/** M1: a report's honest size -- its base fields, and each game's (see the bound's comment above). */
export const LINK_REPORT_BASE_BYTES_ADAPTATION = 8 * 1_024;
export const LINK_REPORT_GAME_BYTES_ADAPTATION = 6 * 1_024;
export const LINK_BYTES_BURST_BASE_ADAPTATION = 160 * 1_048_576;
export const LINK_BYTES_BURST_REPORTS_PER_GAME_ADAPTATION = 96;
export const LINK_BYTES_PER_SEC_BASE_ADAPTATION = 2 * 1_048_576;
export const LINK_BYTES_PER_SEC_REPORTS_PER_GAME_ADAPTATION = 4;
/** M1: the standing rooms a host's games count (the host's `STANDING_MAPS_MAX_ADAPTATION`, `host/src/games.ts`; pinned equal). */
export const LINK_STANDING_ROOMS_MAX = 16;

/** M1: a whole report's honest size at `games` games (`LINK_REPORT_*`). */
export function linkReportBytes(games: number): number {
  return LINK_REPORT_BASE_BYTES_ADAPTATION + LINK_REPORT_GAME_BYTES_ADAPTATION * games;
}

/** M1: the link's budget at `games` games -- each bucket's burst and its rate a second (the arithmetic above). */
export function linkBudget(games: number): { frames: { burst: number; perSec: number }; bytes: { burst: number; perSec: number } } {
  const g = Math.max(0, games);
  const report = linkReportBytes(g);
  return {
    frames: { burst: LINK_FRAMES_BURST_BASE_ADAPTATION + LINK_FRAMES_BURST_PER_GAME_ADAPTATION * g, perSec: LINK_FRAMES_PER_SEC_BASE_ADAPTATION + LINK_FRAMES_PER_SEC_PER_GAME_ADAPTATION * g },
    bytes: {
      burst: LINK_BYTES_BURST_BASE_ADAPTATION + LINK_BYTES_BURST_REPORTS_PER_GAME_ADAPTATION * g * report,
      perSec: LINK_BYTES_PER_SEC_BASE_ADAPTATION + (1 + LINK_BYTES_PER_SEC_REPORTS_PER_GAME_ADAPTATION * g) * report,
    },
  };
}

/**
 * M1: the games a host's budget is sized by -- central's maximum for it (its record's cap, else
 * `HOST_CAP_DEFAULT_ADAPTATION`: the trusted value), or the games it reports when more, up to the larger of twice that
 * maximum (twice the default, for a cap under it) and `placed`, the games central itself has placed on the host and not
 * ended (`LinkGames.placedCount`: central's own records, the trusted count -- a cap lowered while its games still run,
 * the re-check's 2) -- the review's F2: a report claiming 1 024 games never sizes the bound past them -- and its standing
 * rooms (at most `LINK_STANDING_ROOMS_MAX`). Read at the hello and at each report.
 */
export function linkGames(recordCap: number | undefined, s: HostState, placed = 0): number {
  const cap = recordCap ?? HOST_CAP_DEFAULT_ADAPTATION;
  const ceiling = Math.max(2 * Math.max(cap, HOST_CAP_DEFAULT_ADAPTATION), placed);
  const games = Math.max(cap, Math.min(s.games.length, ceiling));
  return games + Math.min(s.standing.length, LINK_STANDING_ROOMS_MAX);
}

/** The review's F1: how long both buckets take to refill whole from empty at `games` games, in ms (`linkBudget`). */
export function linkRefillMs(games: number): number {
  const b = linkBudget(games);
  return Math.ceil(1_000 * Math.max(b.frames.burst / b.frames.perSec, b.bytes.burst / b.bytes.perSec));
}

/**
 * M1: the hosts' buckets and log windows, one a host, across its links (the adapter keeps one book; a link built alone,
 * its own). Held for each host welcomed since central started -- the validated list's size at most. Its clock is the
 * link's monotonic one (the review's F4 (b)).
 */
export class LinkRates {
  private readonly hosts = new Map<string, { frames: number; bytes: number; at: number }>();
  private readonly windows = new Map<string, LinkLogWindow>();

  /** The review's F4 (a): the host's log window, shared by its links (a reconnect gets no fresh lines inside it). */
  window(hostId: string): LinkLogWindow {
    let w = this.windows.get(hostId);
    if (!w) this.windows.set(hostId, (w = new LinkLogWindow()));
    return w;
  }

  /** A frame of `bytes` from `hostId` at `now`, its budget at `games` games: null when admitted (and spent), else why not. */
  charge(hostId: string, games: number, bytes: number, now: number): string | null {
    const b = linkBudget(games);
    let s = this.hosts.get(hostId);
    if (!s) this.hosts.set(hostId, (s = { frames: b.frames.burst, bytes: b.bytes.burst, at: now }));
    const sec = Math.max(0, now - s.at) / 1_000;                       // a clock stepped back refills nothing
    s.at = Math.max(s.at, now);
    s.frames = Math.min(b.frames.burst, s.frames + sec * b.frames.perSec);
    s.bytes = Math.min(b.bytes.burst, s.bytes + sec * b.bytes.perSec);
    if (s.frames < 1) return `frames: past ${b.frames.burst} at once and ${b.frames.perSec}/s at ${games} games`;
    if (s.bytes < bytes) return `bytes: past ${b.bytes.burst} at once and ${Math.round(b.bytes.perSec)}/s at ${games} games`;
    s.frames -= 1;
    s.bytes -= bytes;
    return null;
  }
}

/**
 * M1, an adaptation: the most log lines one link writes in a window of `LINK_LOG_WINDOW_MS_ADAPTATION` (a minute, as
 * SA-6e's `IGNORED_REPORT_LOG_WINDOW_MS` and `controlRoute.ts`'s refusals); past it each is counted, and one line says how
 * many (`suppressed`) once its window has ended (at the next line, or the link's clock, `tick`) or the link closes. A
 * close's own line -- its refusal, its clock, a bye, the failure that closes it -- is never held back. Sixteen: an honest
 * link writes a few in its life.
 */
export const LINK_LOG_LINES_PER_WINDOW_ADAPTATION = 16;
export const LINK_LOG_WINDOW_MS_ADAPTATION = 60_000;

/**
 * M1: a log window (`LINK_LOG_*`) -- a host's, shared by its links (`LinkRates.window`), or a link's own before its hello.
 * Each call is handed the link's clock (monotonic) and its log.
 */
type LogOut = (line: Record<string, unknown>) => void;
class LinkLogWindow {
  private at: number | null = null;
  private count = 0;
  private suppressed = 0;

  /** A line: written while its window has room, else counted. */
  line(l: Record<string, unknown>, now: number, out: LogOut, who: string | null): void {
    if (this.at === null || now - this.at >= LINK_LOG_WINDOW_MS_ADAPTATION) { this.flush(out, who); this.at = now; this.count = 0; }
    if (this.count < LINK_LOG_LINES_PER_WINDOW_ADAPTATION) { this.count++; out(l); } else this.suppressed++;
  }

  /** The link's clock: a window ended with lines held back says so. */
  due(now: number, out: LogOut, who: string | null): void {
    if (this.at !== null && now - this.at >= LINK_LOG_WINDOW_MS_ADAPTATION && this.suppressed > 0) { this.flush(out, who); this.at = null; this.count = 0; }
  }

  /** What was held back, said (before a close's line, and at the window's end); the window itself runs on. */
  flush(out: LogOut, who: string | null): void {
    if (this.suppressed === 0) return;
    out({ level: 'warn', msg: 'control link: log lines suppressed', hostId: who, suppressed: this.suppressed, windowMs: LINK_LOG_WINDOW_MS_ADAPTATION });
    this.suppressed = 0;
  }
}

/**
 * Every message type of protocol 1, who sends it, whether this version implements it, and the version that declared
 * it. As the host's. The reasons: SA.R13 (the game's two directions), SA.R18 (custody), SA.R19 (the pushes), SA.R20
 * (the tell), SA.R21 (the drain); each declared family's task is named beside it.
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
  muteChanged: { from: 'central', implemented: true, since: 7 },      // LATER 1682: a seated account's chat gate, behind the hello's `modMutes`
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
  roundResult: { from: 'host', implemented: true, since: 1 },          // SA-8a (v4): a round's or a match's result, signed
  replay: { from: 'host', implemented: true, since: 1 },               // SA-9 (v6): a replay a process finished, its row (SA.R24)
  replayGone: { from: 'host', implemented: true, since: 6 },           // SA-9: the replays its retention swept, by id
  replays: { from: 'host', implemented: true, since: 6 },              // SA-9: the host's inventory after each welcome, in parts
  matchRecord: { from: 'host', implemented: true, since: 7 },          // MS-3 (MS.R4, MS.R6): a match record's part, behind the welcome's `matchRecords`
} as const;

export type ControlMessageType = keyof typeof CONTROL_MESSAGES;

// ---- the messages' shapes ----

/** A game the host runs (SA.R13, SA.R21 (b)). */
export interface ReportedGame {
  rotation?: MapRotation;
  game: number; map: string; rules: string; round: number; players: number; spectators: number;
  /** Launched (its match under way): with `seats`, the mirror of launched-with-seats. */
  launched: boolean;
  /** The game's host's account, or null. */
  host: number | null;
  /** Every seated account, players and watchers. */
  seats: number[];
  /**
   * BOTS-LAND (OT.R81): the game's CPU players, counted in `players` (a CPU's seat is a player's); each a seat a joining
   * human replaces (`CPU_SEAT_REPLACEABLE_ADAPTATION`, `lobby.ts`). Optional: an older host omits it (0).
   */
  bots?: number;
  /**
   * BOTS-LAND (H315's defence in depth): the room's match now (`Room.currentMatch().serial`; 0 before its first). A launched
   * report naming `bots > 0` marks that serial's results refused (`Placement.onReport`, `hostResults.ts`). Optional: an
   * older host omits it.
   */
  match?: number;
  /**
   * P537-F1, BTL.R10 (the owner, 2026-10-31: "No bot matches count as ranked"): the match under way is a bot match --
   * launched with a bot setting on or a CPU seated at any point (`BotLobby.unranked`), CPUs seated now or not. A launched
   * report naming it and `match` marks that serial's results refused, as `bots > 0` does. Optional: absent otherwise
   * and from an older host.
   */
  unranked?: true;
  /**
   * LOGIN-CRASH (`accounts.ts` PARKED_SEAT_NOT_HOLDING_ADAPTATION; product track, additive, protocol 7 unchanged): the
   * seated accounts whose socket closed without the page's `bye` and whose seat the room holds parked for its retry
   * (NET-RES.R4) -- a subset of `seats`. The directory's `holdLive` reads it: such a hold no longer holds the session
   * against a login. Absent: none parked, or an older host (its holds hold as before).
   */
  parked?: number[];
  /**
   * LCM-3 (the LIVE cards plan; product track, an adaptation; protocol 7 unchanged, additive -- an older host omits them and
   * central's live view readers answer null): the match process's live report (match `game.ts` `liveReportOf`) -- each
   * seat's side (null: none yet, or a watcher) and watcher flag, its seats among `seats`; a classic match's wins per side,
   * its round now (0 before its first) and the wins that end it (null in respawn); a respawn match's side totals (null in
   * classic); the playlist's next map's stem (null with no rotation); the match's start on the host's clock (null before
   * its first round).
   */
  roster?: { seat: number; team: 'seal' | 'terrorist' | null; spectator: boolean }[];
  rounds?: { seal: number; terrorist: number; current: number; toWin: number } | null;
  respawnScore?: { seal: number; terrorist: number } | null;
  nextMap?: string | null;
  matchStartedAt?: number | null;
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

/** A standing room (SA.R14), keyed by its room (`MP2/classic`). */
export interface ReportedStanding {
  room: string; map: string; rules: string; round: number; players: number; spectators: number; seats: number[];
  /** SA-7h (protocol 7): the room's door, `<the doors' base>/r/<room>` -- central hands it to a page only when it is one it accepts. */
  door: string;
}

/** What a host reports, whole, in its hello and each report. */
export interface HostState {
  version: string; region: string; cap: number; stems: string[]; digests: Record<string, string>;
  games: ReportedGame[]; standing: ReportedStanding[]; users: number;
  /**
   * SA-40 DRAIN-OUTBOX (the release review's H6; protocol 7, unreleased, so no bump): the results the host's outbox holds
   * unacked (its `outbox.ts` depth) -- a drain completes only once it is 0 (`Directory.sweep`). Absent: a host that does not
   * report it (an older one), the drain's rule as before.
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
   * graph the host's release holds, finished (the host's `navigation.ts` `HOST_NAV_MAPS`) -- `[]` while it builds after an
   * update, or when its build failed or was refused; an additive field (protocol 7 unchanged), as `respawn`, a list of
   * stems bounded as `stems`. Absent: a host that does not say (the release before), placed as before. An FF lobby is
   * placed only on a host whose `navMaps`, when reported, names its map (`Directory.eligible`'s `needsNav`), so no FF lobby is
   * seeded onto a host still building and refused there (`RoomBots.for` null, `FfLobbyRefused`).
   */
  navMaps?: string[];
  /**
   * CHT-2 (protocol 7 unchanged, additive): `community` or `trusted`. Absent is a trusted claim (a host from before
   * the field). The record decides: a claim that differs is refused (`CONTROL_CLOSE.tier`). CMV-1: or `modded`, judged
   * against the record's derived tier (`Directory.tierOf`); no host build sends it yet.
   */
  tier?: 'trusted' | 'community' | 'modded';
  /**
   * CMV-3 (the community-mods plan; never on the wire as a report's member): the packs a MODDED host declared on its hello,
   * canonical (`readDeclaredPacks`: sorted, each `kinds` in `PACK_KINDS` order), kept by its live link in memory and laid
   * over every report's state (`CentralLink`), so the live view always has it; `[]` when its hello named none. Absent for
   * every host that is not modded (its hello's member is never read). The `sides` and `kinds` in it are the HOST'S claim:
   * central decides by identity alone (CMV-16, `checkDeclaredAgainstManifest`). Read through `declaredPacksOf`.
   */
  declaredPacks?: readonly DeclaredPack[];
}

const NO_DECLARED_PACKS: readonly DeclaredPack[] = Object.freeze([]);

/**
 * CMV-3: the packs a live host's state declares (`HostState.declaredPacks`), `[]` when it declares none or is not modded --
 * the reader CMV-5's placement takes. Pure; nothing outside the tests calls it yet.
 */
export function declaredPacksOf(state: HostState): readonly DeclaredPack[] {
  return state.declaredPacks ?? NO_DECLARED_PACKS;
}

type Msg<T extends string, B = {}> = { v: 2; t: T } & B;
type Place = number | string;

/** central -> host, implemented. */
export type Challenge = Msg<'challenge', { nonce: string }>;
export type Welcome = Msg<'welcome', { hostId: string; name: string; region: string; release: string; digests: Record<string, string>; reportMs: number; origins: string[]; drain?: string; grace?: { release: string; ms: number }; matchRecords?: true; seatClaims?: true }>;   // SA-7c (v3): origins; SA-28: drain; SA-49: grace; MS-3: matchRecords; SEAT_CLAIM: seatClaims
export type SeatRefused = Msg<'seatRefused', { account: number; game: Place; reason: string }>;
/** host -> central, implemented. */
export type Hello = Msg<'hello', { hostId: string; sig: string } & HostState>;
export type Report = Msg<'report', HostState>;
export type SeatHeld = Msg<'seatHeld', { account: number; game: Place; guest?: boolean }>;
export type SeatReleased = Msg<'seatReleased', { account: number; game: Place; left?: boolean }>;   // SA-7a: left -- the lobby seat too
export type Bye = Msg<'bye'>;

/** A seat of a game's record: who, and as what (0 a player, 1 a watcher), in join order. */
export interface PlacementSeat { account: number; name: string; join: 0 | 1 }

/**
 * SA-6 (SA.R13): the game's record, whole, as central hands it to the host at placement -- everything today's
 * `GameBridge.roomOptions` and the hello read from the lobby's record (`bridge.ts` `roomOptions`, `join`), so the match
 * server never reaches back for it. `rounds` and `roundSeconds` are resolved: a 0 in GameStats bytes 1 and 2 is the
 * original's load-time 9 rounds / 300 s (LATER 660, `placement.ts` `ORIGINAL_ZERO_VALVE_ROUNDS`), so every host plays the same game.
 */
/**
 * SA-7i P3 (SA.R14; FG.R19): a **forge lobby's** placement record -- the lobby's game id, its base's stem (`map`, for the
 * host's log), and `forge`: the layout's sha256 (`forgeLayout.ts` `forgeLayoutDigest`) and its length, which the host
 * fetches by itself (`GET /hosts/forge-layout/<game>`: the layout is past the link's cap), and the archives it reads.
 */
export interface ForgePlacementRecord {
  game: number;
  map: string;
  /**
   * CMV-3: `packs`, when present -- the packs the layout needs (`layoutPackNeeds`), each by exact identity; the host refuses
   * the placement `pack:<id>` unless it declares every one. CMV-5: central names it for a pack lobby alone (`bridge.ts`).
   */
  forge: { digest: string; bytes: number; archives: string[]; packs?: PackRef[] };
}

export interface PlacementRecord {
  playlist?: string[];
  rotation?: MapRotation;
  game: number;
  /** The map's stem (`MP2`). */
  map: string;
  /** RulesSet (bit 0 friendly fire, FRIENDLY-FIRE). */
  rulesSet: number;
  /** The rounds of the match (GameStats byte 1, or central's default). */
  rounds: number;
  /** The round's length in seconds (GameStats byte 2 x 60, or central's default). */
  roundSeconds: number;
  /** The spectator slots (GameStats byte 4). */
  spectatorSlots: number;
  /** The weapon restriction (GameStats byte 5, EQlimit; 0 none). */
  weaponRestriction: number;
  maxPlayers: number;
  /** The players the game seats (`RoomService.playerSeats`). */
  playerSeats: number;
  /** The game's host's account. */
  host: number;
  /** GenericField3, the clan rule. */
  genericField3: number;
  /** A game password is set (SecurityLevel bit 1): the results' exclusion. */
  password: boolean;
  /** The seats so far, in join order. */
  seats: PlacementSeat[];
  /**
   * FF-1 (FF.R3, `docs/plans/2026-10-27-ff-respawn-247-lobby.md`; an adaptation, product track): an FF lobby's keep-alive
   * flag -- the game central made itself (`RoomService.createSystemGame`), hosted by the system account
   * (`FF_SYSTEM_HOST_ACCOUNT_ADAPTATION`, `host` above, never a seat). An additive field, `true` or absent; absent on
   * every other game's record. What the match server does with it is FF-2's.
   */
  ffLobby?: true;
  /**
   * OPL (`docs/plans/2026-11-07-operator-lobby.md`; product track, an operator tool with no original): an operator's
   * lobby's flag -- the game the operator's `op open` made (`RoomService.createOperatorGame`), hosted by the system
   * account as an FF lobby is, on any disc map, with no CPUs. Additive, `true` or absent, never beside `ffLobby`; the
   * match server keeps it as it keeps an FF lobby (`match/src/game.ts` `kept`). A host of the release before refuses the
   * record (its pipe reads a host of 0 only beside `ffLobby`), so an operator's lobby goes only to a host at central's
   * release (`Placement.place`).
   */
  opLobby?: true;
  /**
   * DAY-5b (DAY.R6, `docs/plans/2026-11-23-day-mode.md`; an adaptation, product track): the 0-based positions in
   * `playlist ?? [map]` played as their map's `@s2u/archive` `MAP_VARIANTS` row (`GameRecord.variants`). Additive,
   * absent on a plain game's record; a host of the release before drops it, so such a game goes only to a host at
   * central's release (`Placement.place`).
   */
  variants?: number[];
  /**
   * ROOM-BANS (`ROOM_BANS_ADAPTATION`): the game's banned items and grenade limit (`GameRecord.bans`). Additive, absent
   * on a game with none; a host of the release before drops it, so such a game goes only to a host at central's
   * release (`Placement.place`).
   */
  bans?: { items: number[]; grenades: number };
}

/** A side's stored record as `loadoutChanged` and the token's seeds carry it (`profile` null for none). */
export interface SideLoadout { side: 'seal' | 'terrorist'; profile: unknown }

/** central -> host, implemented in protocol 2 (SA-6). */
export type PlaceGame = Msg<'place', { game: number; record: PlacementRecord }>;                          // SA-6 (SA.R13)
export type SeatFreed = Msg<'seatFreed', { game: number; account: number; close: number }>;            // SA-6 (SEAT_FREED_CLOSE)
export type GameEnded = Msg<'gameEnded', { game: number }>;                                           // SA-6
/** LATER 1682: a seated account's chat gate -- `muted` true while the edition refuses the account's chat; sent only to a host whose hello said `modMutes: true`. */
export type MuteChanged = Msg<'muteChanged', { game: number; account: number; muted: boolean }>;
/**
 * DRAIN-ENDS-ROTATION (LATER 2550; product track, a service adaptation): a placed game's close at its match's end -- the
 * match process's OBF-4 signal (`updatePending`, relayed down its pipe as the supervisor's own) -- told for a game on a host
 * whose record's cap is 0 (the operator's hand drain); sent only to a host whose hello said `updatePushes: true`.
 */
export type UpdatePending = Msg<'updatePending', { game: number; pending: boolean }>;
export type WorldChanged = Msg<'worldChanged', { game: number; genericField3?: number; gameStats?: string; weaponRestriction?: number }>;   // SA.R19; SA-7a: byte 5 decoded
export type LoadoutChanged = Msg<'loadoutChanged', { game: number; account: number; loadouts: SideLoadout[]; factsSeq: number }>;   // SA.R19
export type IgnoreChanged = Msg<'ignoreChanged', { game: number; account: number; ignore: number[]; factsSeq: number }>;       // SA.R19
/** host -> central, implemented in protocol 2 (SA-6). */
export type Placed = Msg<'placed', { game: number; door: string }>;
export type PlaceRefused = Msg<'placeRefused', { game: number; reason: string }>;
export type HostHandOver = Msg<'hostHandOver', { game: number; host: number }>;                       // SA.R13, mirrored
/** central -> host, **declared**, for the tasks named. Their fields are the plan's; each task settles its own. */
export type Admit = Msg<'admit', { game: number; account: number; name: string; join: 0 | 1; told?: { account: number; rating: number; medal: number; factsSeq: number }[]; /** Carried for the edition (`edition.ts`): present (true) or absent; server to server only, additive (an older host's pipe drops it). */ observed?: true; /** HS-033: present (true) only for a watcher central would not let in as a player (`RoomService.mayPlay`): no place from the waiting line. Additive as `observed`. */ watchOnly?: true }>;   // SA-7a
export type HostChanged = Msg<'hostChanged', { game: number; host: number }>;                         // SA-7a
export type SeatsTold = Msg<'seatsTold', { game: number; match: { serial: number; startedAt: number }; round: number; told: { account: number; rating: number; medal: number; factsSeq: number }[] }>;   // SA.R13, SA.R20; SA-7a
/** SA-7a: every seat's told pair as central holds it now, pushed before a placed seat's re-token answer (its reconnect). */
export type ToldRefresh = Msg<'toldRefresh', { game: number; account: number; told: { account: number; rating: number; medal: number; factsSeq: number }[] }>;   // SA-7c3: account
export type Drain = Msg<'drain', { reason?: string }>;                                                 // SA.R21 (e)
/** host -> central, **declared**. */
export type WorldStatus = Msg<'worldStatus', { game: number; status: number }>;                       // SA-7c
export type VoteBan = Msg<'voteBan', { game: number; account: number }>;                              // SA-7c
/** SEAT_CLAIM_ADAPTATION (protocol 7 kept, behind the welcome's `seatClaims`): a seat the room's queue made a player. */
export type SeatPlaying = Msg<'seatPlaying', { game: number; account: number }>;
export type GameClosed = Msg<'gameClosed', { game: number; reason: string; detail?: GameCloseDetail }>;   // SA-7c2 (v3); LATER 537: detail
/** SA-8a (v4; SA.R23 (4)): a host's result -- its key, the raw report its supervisor signed and the signature. */
export type RoundResult = Msg<'roundResult', RoundResultIn>;
/** The `roundResult`'s envelope, as the link reads it (`readRoundResult`) and the intake takes it. */
export interface RoundResultIn {
  game: number; match: { serial: number; startedAt: number }; key: number | 'end'; raw: string; sig: string;
  /** SA-8c: the host operator's resend of a result kept aside, judged again (`hostResults.ts`). */
  resend?: true;
}
/**
 * SA-8a: a host result's outcome as central acks it. P3's review F3: `retry` -- refused only for its sequence (an earlier
 * round of its game not journaled yet): the host keeps it and resends it after its next ack or welcome, bounded.
 */
export type ResultOutcome = 'counted' | 'seen' | 'refused' | 'retry';
/** SA-8a (v4): central's ack of a host result, once its outcome is durable. */
export type ResultAck = Msg<'resultAck', { game: number; match: { serial: number; startedAt: number }; key: number | 'end'; outcome: ResultOutcome }>;
/**
 * SA-9 (v6; SA.R24): a replay as its host reports it -- its sidecar's public fields, its `accounts` (who may see it, as
 * today's listing filters) and `bytes`; never a path, a ticket or an address. As the host's `replays.ts` `HostedReplayRow`.
 */
export interface HostedReplayRow {
  id: string; room: string; map: string; rules: string; startedAt: string; endedAt: string; ticks: number;
  /** DAY-VARIANT-REPLAYS (an adaptation, additive): the sidecar's `variant`, absent for a plain room's replay; `map` stays the stem. */
  variant?: MapVariant;
  players: { name: string; team: 'seal' | 'terrorist' | null }[];
  result?: ReplayResult;
  accounts: number[];
  bytes: number;
}
/** SA-9: a replay a process on the host finished. */
export type Replay = Msg<'replay', { row: HostedReplayRow }>;
/** SA-9: the replays the host's retention swept, by id (at most `REPLAY_GONE_IDS_MAX` a message). */
export type ReplayGone = Msg<'replayGone', { ids: string[] }>;
/**
 * SA-9: the host's inventory after each welcome, cut under `CONTROL_MAX_MESSAGE_BYTES`: `first` on its first part, `done` on
 * its last (one part may be both); `door` the host's door base (`ws(s)://<host>[:port]`), whose `/replays/<id>` serves them.
 */
export type ReplaysInventory = Msg<'replays', { door: string; rows: HostedReplayRow[]; first: boolean; done: boolean }>;

export type CentralToHost = Challenge | Welcome | SeatRefused | PlaceGame | Admit | SeatFreed | GameEnded | MuteChanged | UpdatePending | HostChanged | WorldChanged
  | LoadoutChanged | IgnoreChanged | SeatsTold | ToldRefresh | ResultAck | Drain;
export type HostToCentral = Hello | Report | SeatHeld | SeatReleased | Bye | Placed | PlaceRefused | WorldStatus | HostHandOver | VoteBan
  | GameClosed | RoundResult | Replay | ReplayGone | ReplaysInventory;

// ---- validation ----

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (n: unknown, max = 1_000_000): n is number => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= max;
const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;
const isText = (s: unknown, max: number): s is string => typeof s === 'string' && s.length > 0 && s.length <= max;
const isStem = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(s);
const isPlace = (g: unknown): g is Place => isId(g) || (typeof g === 'string' && /^[A-Za-z0-9_]{1,16}(\/[a-z]{1,16})?$/.test(g));
const isList = <T>(a: unknown, item: (x: unknown) => x is T, max: number): a is T[] => Array.isArray(a) && a.length <= max && a.every(item);
const isAccounts = (a: unknown): a is number[] => isList(a, isId, 256);
const LIST_MAX = 1_024;

function isGame(g: unknown): g is ReportedGame {
  return isObject(g) && isId(g.game) && isStem(g.map) && isText(g.rules, 16) && isCount(g.round) && isCount(g.players) && isCount(g.spectators)
    && typeof g.launched === 'boolean' && (g.host === null || isId(g.host)) && isAccounts(g.seats)
    // BOTS-LAND: the CPUs a count among the players, the match a count; both optional (an older host omits them)
    && (g.bots === undefined || (isCount(g.bots) && g.bots <= (g.players as number))) && (g.match === undefined || isCount(g.match))
    && (g.unranked === undefined || g.unranked === true)                // P537-F1, BTL.R10: optional, true only
    // LOGIN-CRASH: optional, the game's own seats only
    && (g.parked === undefined || (isAccounts(g.parked) && g.parked.every((a) => (g.seats as number[]).includes(a))))
    && (g.rotation === undefined || validRotation(g.rotation))
    && isLiveReport(g)                                                  // LCM-3: the live fields, each optional
    && (g.forge === undefined || isForgeDetail(g.forge));               // SA-7i P5: a forge lobby's state (protocol 7)
}

/** LCM-3: a live report's side total -- a whole number within a million either way (a round's points may go below 0). */
const isTotal = (n: unknown): n is number => Number.isSafeInteger(n) && Math.abs(n as number) <= 1_000_000;
const isSideOrNone = (t: unknown): boolean => t === null || t === 'seal' || t === 'terrorist';

/** LCM-3: a reported game's live fields, each absent or well formed (a roster's seats the game's own). */
function isLiveReport(g: Record<string, unknown>): boolean {
  const seats = g.seats as number[];
  const r = g.rounds, t = g.respawnScore;
  return (g.roster === undefined || isList(g.roster, (x): x is unknown => isObject(x) && isId(x.seat) && seats.includes(x.seat)
      && isSideOrNone(x.team) && typeof x.spectator === 'boolean', 256))
    && (r === undefined || r === null || (isObject(r) && isCount(r.seal) && isCount(r.terrorist) && isCount(r.current) && isCount(r.toWin)))
    && (t === undefined || t === null || (isObject(t) && isTotal(t.seal) && isTotal(t.terrorist)))
    && (g.nextMap === undefined || g.nextMap === null || isStem(g.nextMap))
    && (g.matchStartedAt === undefined || g.matchStartedAt === null || (Number.isSafeInteger(g.matchStartedAt) && (g.matchStartedAt as number) >= 0));
}

/** LCM-3: a validated game's live fields copied member by member (the stem in capitals), only those it carries. */
function copyLive(g: ReportedGame): Pick<ReportedGame, 'roster' | 'rounds' | 'respawnScore' | 'nextMap' | 'matchStartedAt'> {
  return {
    ...(g.roster !== undefined ? { roster: g.roster.map((x) => ({ seat: x.seat, team: x.team, spectator: x.spectator })) } : {}),
    ...(g.rounds !== undefined ? { rounds: g.rounds && { seal: g.rounds.seal, terrorist: g.rounds.terrorist, current: g.rounds.current, toWin: g.rounds.toWin } } : {}),
    ...(g.respawnScore !== undefined ? { respawnScore: g.respawnScore && { seal: g.respawnScore.seal, terrorist: g.respawnScore.terrorist } } : {}),
    ...(g.nextMap !== undefined ? { nextMap: g.nextMap && g.nextMap.toUpperCase() } : {}),
    ...(g.matchStartedAt !== undefined ? { matchStartedAt: g.matchStartedAt } : {}),
  };
}

/** SA-7i P5: a forge lobby's reported detail (the match process's `forgeStatus`, read by `pipe.ts`'s readers). */
function isForgeDetail(f: unknown): boolean {
  return isObject(f) && readForgeState(f.state) !== null && readForgeSeats(f.seats) !== null
    && (f.pending === undefined || f.pending === null || readForgeHostLeft(f.pending) !== undefined)
    && (f.handed === undefined || isCount(f.handed));
}

function isStanding(r: unknown): r is ReportedStanding {
  return isObject(r) && isPlace(r.room) && typeof r.room === 'string' && isStem(r.map) && isText(r.rules, 16) && isCount(r.round)
    && isCount(r.players) && isCount(r.spectators) && isAccounts(r.seats) && isText(r.door, 256);   // SA-7h: its door (protocol 7)
}

/**
 * SA-8a: a `roundResult`'s envelope, copied member by member; null when malformed (the link closes). The raw report is
 * read by the intake (`hostResults.ts`), which holds the envelope to it; here only its kind and length (the message's own
 * bound, `CONTROL_MAX_MESSAGE_BYTES`, covers it).
 */
export function readRoundResult(m: Record<string, unknown>): RoundResultIn | null {
  const match = m.match;
  if (!isId(m.game) || !isObject(match) || !isId(match.serial) || !Number.isSafeInteger(match.startedAt) || (match.startedAt as number) < 0) return null;
  if (!(m.key === 'end' || isId(m.key)) || !isText(m.raw, CONTROL_MAX_MESSAGE_BYTES) || !isText(m.sig, 128)) return null;
  if (m.resend !== undefined && m.resend !== true) return null;     // SA-8c: the operator's mark, `true` or absent
  return {
    game: m.game, match: { serial: match.serial, startedAt: match.startedAt as number }, key: m.key, raw: m.raw, sig: m.sig,
    ...(m.resend === true ? { resend: true as const } : {}),
  };
}

/** A host's state from a hello or a report, copied member by member; null when anything is malformed. */
export function readHostState(m: Record<string, unknown>): HostState | null {
  if (!isText(m.version, 64) || !/^[A-Za-z0-9._+-]+$/.test(m.version)) return null;
  if (!isRegion(m.region)) return null;
  if (!isCount(m.cap, 1_024)) return null;
  if (!isList(m.stems, isStem, LIST_MAX)) return null;
  const d = m.digests;
  if (!isObject(d) || Object.keys(d).length > LIST_MAX) return null;
  for (const [file, hash] of Object.entries(d)) {
    if (!/^RUN\/[A-Za-z0-9_.]{1,32}$/.test(file) || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return null;
  }
  if (!isList(m.games, isGame, LIST_MAX) || !isList(m.standing, isStanding, LIST_MAX)) return null;
  if (!isCount(m.users)) return null;
  const outbox = m.outbox === undefined ? undefined : isCount(m.outbox) ? m.outbox : null;   // SA-40: a count, or absent (an older host)
  if (outbox === null) return null;
  if (m.respawn !== undefined && m.respawn !== true) return null;     // OT.R71: true, or absent (an older host)
  const navMaps = m.navMaps === undefined ? undefined : isList(m.navMaps, isStem, LIST_MAX) ? m.navMaps : null;   // LATER 531: stems, or absent (an older host)
  if (navMaps === null) return null;
  if (m.tier !== undefined && m.tier !== 'trusted' && m.tier !== 'community' && m.tier !== 'modded') return null;   // CHT-2: those two, or absent; CMV-1: or modded
  return {
    version: m.version, region: m.region, cap: m.cap, stems: m.stems.map((s) => s.toUpperCase()), digests: { ...(d as Record<string, string>) },
    games: m.games.map((g) => ({ ...g, map: g.map.toUpperCase(), seats: [...g.seats], ...(g.parked ? { parked: [...g.parked] } : {}), ...copyLive(g) })),
    standing: m.standing.map((r) => ({ ...r, map: r.map.toUpperCase(), seats: [...r.seats] })),
    users: m.users,
    ...(outbox !== undefined ? { outbox } : {}),
    ...(m.respawn === true ? { respawn: true as const } : {}),
    ...(navMaps !== undefined ? { navMaps: navMaps.map((s) => s.toUpperCase()) } : {}),
    ...(m.tier === 'trusted' || m.tier === 'community' || m.tier === 'modded' ? { tier: m.tier } : {}),
  };
}

/** SA-9: the most players a hosted replay's row names (a game's 16 seats and 8 watchers, with room for those who left). As the host's. */
export const REPLAY_ROW_PLAYERS_MAX = 64;
/** SA-9: the longest player name a row carries (an account's name is 31 bytes at most; room for a name the room shows). As the host's. */
export const REPLAY_ROW_NAME_MAX = 64;
/** SA-9: the most accounts a row names (as `REPLAY_ROW_PLAYERS_MAX`). As the host's. */
export const REPLAY_ROW_ACCOUNTS_MAX = 64;
/** SA-9: the most ids one `replayGone` carries (a sweep's pass deletes at most `REPLAYS_SWEEP_CAP_PLACEHOLDER`, 2 000). As the host's. */
export const REPLAY_GONE_IDS_MAX = 4_096;

const isTeam = (t: unknown): t is 'seal' | 'terrorist' | null => t === null || t === 'seal' || t === 'terrorist';
/** A replay's time in the form the server writes (`isoMs`): the listing's cursor reads only that form. */
const isTime = (s: unknown): s is string => typeof s === 'string' && isoMs(s) !== null;

/**
 * SA-9: a hosted replay's row, copied field by field; null for anything else -- the id's form, a game room's key
 * (`game/<MAP>/<game id>`: a standing room's replays are never reported, SA.R24), the times in the server's form, the
 * bounds, and at least one account, every one a stored account's (positive; never a guest's, OT.R55). The accounts are
 * taken as the host reports them -- **a named residual trust** (the seat's answer Q2 to SA-9's step 1): central's own
 * facts of who held a game are pruned soon after its close (`RESULTS_ACCEPT_MS`), so a validated host could list a
 * replay it keeps for an account that never played there; the worst it can do is show that account its own file. And
 * (the review's F5) a validated host can list a row for any account, and serve any bytes for it: the page treats a
 * hosted replay's bytes as untrusted (SA-9b).
 */
export function readHostedReplayRow(x: unknown): HostedReplayRow | null {
  if (!isObject(x)) return null;
  if (typeof x.id !== 'string' || !REPLAY_ID_PATTERN.test(x.id)) return null;
  if (typeof x.room !== 'string' || !/^game\/[A-Za-z0-9_]{1,16}\/[1-9][0-9]{0,15}$/.test(x.room)) return null;
  if (!isStem(x.map) || !isText(x.rules, 32) || !isTime(x.startedAt) || !isTime(x.endedAt)) return null;
  if (!isCount(x.ticks, Number.MAX_SAFE_INTEGER) || !isCount(x.bytes, Number.MAX_SAFE_INTEGER)) return null;
  const players = x.players;
  if (!Array.isArray(players) || players.length > REPLAY_ROW_PLAYERS_MAX
    || !players.every((p) => isObject(p) && isText(p.name, REPLAY_ROW_NAME_MAX) && isTeam(p.team))) return null;
  const accounts = x.accounts;
  if (!Array.isArray(accounts) || accounts.length === 0 || accounts.length > REPLAY_ROW_ACCOUNTS_MAX || !accounts.every(isId)) return null;
  let result: ReplayResult | null = null;
  if (x.result !== undefined) {
    result = resultOf(x.result);
    if (!result) return null;
  }
  // An unknown optional word is ignored. The Christmas event is specific to Crossroads.
  const variant = isMapVariant(x.variant) && (x.variant !== 'xmas' || x.map === CROSSROADS_XMAS.stem) ? x.variant : null;
  return {
    id: x.id, room: x.room, map: x.map, rules: x.rules, startedAt: x.startedAt, endedAt: x.endedAt, ticks: x.ticks,
    ...(variant ? { variant } : {}),
    players: (players as { name: string; team: 'seal' | 'terrorist' | null }[]).map((p) => ({ name: p.name, team: p.team })),
    ...(result ? { result } : {}),
    accounts: [...(accounts as number[])],
    bytes: x.bytes,
  };
}

// ---- the machine ----

/** What the hello's signature covers (as the host's `keys.ts`): the context, the protocol version, the nonce, the id, the release. */
export function helloSignatureInput(nonce: string, hostId: string, version: string): Buffer {
  return Buffer.from(`s2u-host-hello\n${CONTROL_PROTOCOL_VERSION}\n${nonce}\n${hostId}\n${version}`, 'utf8');
}

/** The socket, as the machine sees it. */
export interface LinkPort { send(text: string): void; close(code: number, reason: string): void }

/** SA-6: the host's answers about games, handed to the placement (`placement.ts`). */
export interface LinkGames {
  /**
   * The review's F2: a host's link welcomed, with the state its hello reported -- after the welcome is sent, so central's
   * messages reach a live host: the placement reconciles what the host still runs with central's record.
   */
  welcomed?(hostId: string, state: HostState, closed?: readonly { game: number; reason: string; detail?: GameCloseDetail }[]): void;
  /**
   * LATER 1682 (product track, an adaptation): what the host's hello said of `modMutes` -- additive at
   * protocol 7 (as `publicReplays`): true when its match processes take `muteChanged`; false for a hello without it (a
   * host from before) or with any value but true, never a close. Called before `welcomed`.
   */
  modMutes?(hostId: string, on: boolean): void;
  /**
   * DRAIN-ENDS-ROTATION (LATER 2550; product track, an adaptation): what the host's hello said of `updatePushes` -- additive
   * at protocol 7 (as `modMutes`): true when its link relays `updatePending` to its games; false for a hello without it (a
   * host from before, which would close the link on a message it does not know) or with any value but true, never a
   * close. Called before `welcomed`.
   */
  updatePushes?(hostId: string, on: boolean): void;
  placed(hostId: string, game: number, door: string): void;
  placeRefused(hostId: string, game: number, reason: string): void;
  hostHandOver(hostId: string, game: number, host: number): void;
  /** SA-7a (the seat's ruling 3): a seat of `game` left on its host (`seatReleased` with `left`): the lobby seat freed. */
  seatLeft?(hostId: string, game: number, account: number): void;
  /**
   * SA-7c2 (protocol 3): `game`'s process ended on its host (`gameClosed`, its reason as the host names it). LATER 537:
   * with its exit's `detail` when the host's supervisor reported the close (none of the process's own).
   */
  gameClosed?(hostId: string, game: number, reason: string, detail?: GameCloseDetail): void;
  /** SA-7c2 (protocol 3): a passed team vote removed `account` from `game` on its host (`voteBan`). */
  voteBan?(hostId: string, game: number, account: number): void;
  /**
   * SEAT_CLAIM_ADAPTATION (the owner's word, 2026-11-24): a seat the room's queue made a player in `game` on its host
   * (`seatPlaying`: a watcher's claim, or a playing joiner past the players). Its presence is what the welcome
   * advertises (`seatClaims: true`).
   */
  seatPlaying?(hostId: string, game: number, account: number): void;
  /** SA-7i's re-check: a placed forge lobby's host gone or leaving, on its host -- its seats for central's choice (`forgeHostLeft`). */
  forgeHostLeft?(hostId: string, game: number, left: ForgeHostLeftWire): void;
  /** SA-7i's last review F2: a placed forge lobby's kick judged by its host (`forgeKicked`). */
  forgeKicked?(hostId: string, game: number, req: number, answer: 'ok' | 'seat' | 'self', account: number | null): void;
  /** SA-7i's last re-check: a placed forge lobby's lock as its host holds it -- its rev, the accounts seated at it (`forgeLocked`). */
  forgeLocked?(hostId: string, game: number, rev: number, seated: number[]): void;
  /** M1 (the re-check's 2): the games central has placed on `hostId` (or is placing there) and not ended -- its own count. */
  placedCount?(hostId: string): number;
}

/**
 * SA-8a: the host's results, handed to central's intake (`hostResults.ts`): the outcome to ack, or null when it is not
 * durable yet (nothing acked: the host resends).
 */
export interface LinkResults {
  roundResult(hostId: string, m: RoundResultIn): ResultOutcome | null;
  /**
   * SA-26 INTAKE-OFF-LOOP: the result queued for a group commit (`HostResults.queue`), its outcome once durable. Present,
   * the link takes its results through it and acks each from its completion; absent, `roundResult` as before.
   */
  queue?(hostId: string, m: RoundResultIn, from?: object): Promise<ResultOutcome | null>;
  /** SA-26's review F2: how many results the link `from` has waiting (its bound), and its waiting dropped at its close. */
  waitingFrom?(from: object): number;
  drop?(from: object): void;
}

/**
 * SA-9 (v6): a host's replays, handed to central's index (`replays.ts` `HostedReplays`). Each row has been read
 * (`readHostedReplayRow`); a row that does not read is dropped and logged, the link kept -- one odd sidecar on a host
 * must not close its link at every welcome.
 */
export interface LinkReplays {
  replay(hostId: string, row: HostedReplayRow): void;
  replayGone(hostId: string, ids: readonly string[]): void;
  /** False: the host is past the inventory's bounds (the review's F1) -- the link closes it as malformed. */
  inventory(hostId: string, part: { door: string; rows: HostedReplayRow[]; first: boolean; done: boolean }): boolean;
  /**
   * MS-6 (MS.R2; product track, an adaptation): what the host's hello said of `publicReplays` -- additive at protocol 7,
   * true when its door's verifier takes central's public grants; false for a hello without it (a host from before) or
   * with any value but true (the review's F3: never a close).
   */
  publicReplays?(hostId: string, on: boolean): void;
}

/**
 * MS-3 (MS.R4, MS.R6; product track, an adaptation): where a host's match records go -- central's intake (MS-4's). Its
 * presence is what the welcome advertises (`matchRecords: true`): a central without one never says it, so no host
 * sends it a record (the plan's review focus: a half-done deploy).
 */
export interface LinkMatchRecords {
  matchRecord(hostId: string, part: MatchRecordIn): void;
}

/**
 * MS-3: a match record's part as the link reads it -- its kind, its game and its match's identity checked, the rest as
 * the host sent it (the intake reads the parts' bodies: MS-4); the frame is already under `CONTROL_MAX_MESSAGE_BYTES`.
 */
export type MatchRecordIn = MatchRecordPart;

/** MS-3: a match record's part, its envelope checked; null for anything else. */
export function readMatchRecordPart(m: Record<string, unknown>): MatchRecordIn | null {
  const match = m.match;
  if ((m.part !== 'open' && m.part !== 'round' && m.part !== 'close') || !isId(m.game) || !isObject(match)
    || typeof match.room !== 'string' || match.room.length === 0 || match.room.length > 32
    || !Number.isSafeInteger(match.serial) || (match.serial as number) < 0 || !Number.isSafeInteger(match.startedAt) || (match.startedAt as number) < 0) return null;
  const { v: _v, ...part } = m;
  return part as unknown as MatchRecordIn;
}

export interface CentralLinkOptions {
  directory: Directory;
  /**
   * LATER 1990 (Codex 2): central's own event-loop lag lately (ms; `LoopLag`, set by `controlLinkServer`), added to a
   * report's delay bound -- a report read late because central was stalled proves nothing of the host's clock. Absent, 0.
   */
  loopLagMs?: () => number;
  /** MS-3: where a host's match records go (MS-4's intake); absent, the welcome does not advertise them and any that comes is logged and dropped. */
  matchRecords?: LinkMatchRecords;
  /** SA-9: where a host's replays go (central's index); absent (no split), each is logged and ignored. */
  replays?: LinkReplays;
  /** SA-6: where `placed`, `placeRefused` and `hostHandOver` go; absent, each is logged and ignored. */
  games?: LinkGames;
  /**
   * SA-8a: where a host's `roundResult` goes; absent, each is logged, never counted and never acked (until SA-8's last
   * part wires the intake into central's process).
   */
  results?: LinkResults;
  /** Central's release (SA.R8): told to the host in the welcome; placement compares the host's version with it. */
  release: string;
  /** The expected digests (`discDigests.json`'s `files`, SA.R16): told to the host in the welcome. */
  expected: Readonly<Record<string, string>>;
  /**
   * SA-7c (protocol 3): central's page origins (`ALLOWED_ORIGINS`), told to the host in the welcome -- its door and its
   * match processes check a page's Origin against them (SA-7b's ruling). Absent: none told (`[]`, any origin).
   */
  origins?: readonly string[];
  now: () => number;
  /** The challenge's nonce; 32 random bytes unless a test hands its own. */
  nonce?: () => string;
  /** SA-24: the adapter's liveness (`CONTROL_PING_MS_ADAPTATION`, `CONTROL_PONG_DEADLINE_MS_ADAPTATION` unless a test hands its own). */
  liveness?: { pingMs?: number; pongDeadlineMs?: number };
  /** M1: the hosts' buckets (`LinkRates`), one book for every link of the adapter; absent, a link keeps its own. */
  rates?: LinkRates;
  /** The review's F4 (b): the buckets' and log windows' clock, monotonic (`performance.now` unless a test hands its own). */
  monotonic?: () => number;
  /** SA-46b: the links' closes counted (`HostCounters`); absent, none. */
  counters?: LinkCloseCounter;
  log?: (line: Record<string, unknown>) => void;
}

export type CentralLinkPhase = 'challenged' | 'live' | 'closed';

/** Central's machine for one socket. */
export class CentralLink {
  phase: CentralLinkPhase = 'challenged';
  hostId: string | null = null;
  private nonce = '';
  private openedAt = 0;
  /** SA-23: the hello's round trip (the challenge to the hello), and SA-24's latest ping's -- a report's delay bound. */
  private helloRttMs = 0;
  private pingRttMs = 0;
  /** LATER 1990: the first report of the run that proved the host behind -- its clock and when central read it. */
  private behindFirst: { hostNow: number; readAt: number } | null = null;
  /** SA-23: the reports in a row that proved the host's clock behind past the bound (two close the link). */
  private behindProofs = 0;
  private readonly handle: LiveLink;
  /** M1: the hosts' buckets, and the games this host's budget is sized by (`linkGames`: at the hello, then each report). */
  private readonly rates: LinkRates;
  private games = 0;
  /** M1: the log window -- the link's own until its hello, then its host's (the review's F4 (a)). */
  private logs = new LinkLogWindow();
  /** CMV-3: a modded host's declared packs, read off this link's hello; null for any other host. Gone with the link. */
  private declared: readonly DeclaredPack[] | null = null;
  /** The review's F4 (b): the buckets' and the window's clock. */
  private readonly mono: () => number;
  private readonly out: LogOut;

  constructor(private readonly port: LinkPort, private readonly opts: CentralLinkOptions) {
    this.handle = { close: (code, reason) => this.shut({ code, reason }), send: (body) => this.send(body) };
    this.rates = opts.rates ?? new LinkRates();
    this.mono = opts.monotonic ?? (() => performance.now());
    this.out = (line) => this.opts.log?.(line);
  }

  /** The socket is open: the challenge. */
  open(): void {
    this.openedAt = this.opts.now();
    this.nonce = this.opts.nonce ? this.opts.nonce() : randomBytes(32).toString('base64url');
    this.send({ t: 'challenge', nonce: this.nonce });
  }

  /** SA-24's ping answered after `ms` (the adapter's measure): SA-23's bound on a report's delay. */
  roundTrip(ms: number): void {
    if (Number.isFinite(ms) && ms >= 0) this.pingRttMs = ms;
  }

  /** A message from the host. */
  receive(text: string): void {
    if (this.phase === 'closed') return;
    let m: unknown = null;
    const bytes = typeof text === 'string' ? Buffer.byteLength(text, 'utf8') : 0;
    if (typeof text === 'string' && bytes <= CONTROL_MAX_MESSAGE_BYTES) {
      try { m = JSON.parse(text); } catch { m = null; }
    }
    if (!isObject(m) || typeof m.t !== 'string') { this.refuse(CONTROL_CLOSE.malformed, 'not a message'); return; }
    if (m.v !== CONTROL_PROTOCOL_VERSION) { this.refuse(CONTROL_CLOSE.protocol, `v ${String(m.v)}`); return; }
    if (this.phase === 'challenged') {
      if (m.t !== 'hello') { this.refuse(CONTROL_CLOSE.malformed, `${m.t} before the hello`); return; }
      this.hello(m, bytes);
      return;
    }
    const hostId = this.hostId!;
    const dir = this.opts.directory;
    // M1: every frame counted against the host's budget, but a result the intake's queue paces (SA-26: see `linkBudget`)
    if (!(m.t === 'roundResult' && this.opts.results?.queue)) {
      const over = this.rates.charge(hostId, this.games, bytes, this.mono());
      if (over !== null) { this.refuse(CONTROL_CLOSE.rate, over); return; }
    }
    switch (m.t) {
      case 'report': {
        const s = readHostState(m);
        if (!s || !Number.isSafeInteger(m.now) || (m.now as number) < 0) { this.refuse(CONTROL_CLOSE.malformed, 'report'); return; }
        if (this.clockPast(m.now as number)) return;                     // SA-23 (the review's (a), (b)): closed for its clock
        this.games = linkGames(dir.get(hostId)?.cap, s, this.opts.games?.placedCount?.(hostId) ?? 0);   // M1: the budget follows its games
        dir.report(hostId, this.handle, this.withDeclared(s), this.opts.now());   // CMV-3: the hello's declaration laid over it
        return;
      }
      case 'seatHeld': {
        if (!isId(m.account) || !isPlace(m.game) || (m.guest !== undefined && typeof m.guest !== 'boolean')) { this.refuse(CONTROL_CLOSE.malformed, 'seatHeld'); return; }
        this.heard();
        const got = dir.seatHeld(hostId, this.handle, { account: m.account, game: m.game, ...(m.guest === true ? { guest: true } : {}) });
        if ('refused' in got) this.send({ t: 'seatRefused', account: m.account, game: m.game, reason: got.refused });
        return;
      }
      case 'seatReleased': {
        if (!isId(m.account) || !isPlace(m.game) || (m.left !== undefined && typeof m.left !== 'boolean')) { this.refuse(CONTROL_CLOSE.malformed, 'seatReleased'); return; }
        this.heard();
        dir.seatReleased(hostId, this.handle, { account: m.account, game: m.game });
        // SA-7a (ruling 3): the seat left its game on the host -- today's leave frees the lobby seat too (`bridge.ts` `leave`).
        if (m.left === true && typeof m.game === 'number') this.opts.games?.seatLeft?.(hostId, m.game, m.account);
        return;
      }
      case 'placed': {
        if (!isId(m.game) || !isText(m.door, 256)) { this.refuse(CONTROL_CLOSE.malformed, 'placed'); return; }
        this.heard();
        if (this.opts.games) this.opts.games.placed(hostId, m.game, m.door);
        else this.log({ level: 'info', msg: 'placed, and no placement to hear it', hostId, game: m.game });
        return;
      }
      case 'placeRefused': {
        if (!isId(m.game) || typeof m.reason !== 'string') { this.refuse(CONTROL_CLOSE.malformed, 'placeRefused'); return; }
        this.heard();
        if (this.opts.games) this.opts.games.placeRefused(hostId, m.game, m.reason.slice(0, PLACE_REFUSED_REASON_MAX));
        else this.log({ level: 'info', msg: 'placement refused, and no placement to hear it', hostId, game: m.game });
        return;
      }
      case 'hostHandOver': {
        if (!isId(m.game) || !isId(m.host)) { this.refuse(CONTROL_CLOSE.malformed, 'hostHandOver'); return; }
        this.heard();
        this.opts.games?.hostHandOver(hostId, m.game, m.host);
        return;
      }
      case 'gameClosed': {
        if (!isId(m.game) || !isText(m.reason, GAME_CLOSED_REASON_MAX)) { this.refuse(CONTROL_CLOSE.malformed, 'gameClosed'); return; }
        this.heard();
        // LATER 537: its detail, when it reads; a malformed one dropped (said, its values never logged), the close taken
        const detail = readCloseDetail(m.detail);
        if (detail === null) this.log({ level: 'warn', msg: 'a gameClosed detail that does not read: dropped, the close taken', hostId, game: m.game });
        this.opts.games?.gameClosed?.(hostId, m.game, m.reason, detail ?? undefined);
        return;
      }
      case 'voteBan': {
        if (!isId(m.game) || !isId(m.account)) { this.refuse(CONTROL_CLOSE.malformed, 'voteBan'); return; }
        this.heard();
        this.opts.games?.voteBan?.(hostId, m.game, m.account);
        return;
      }
      case 'seatPlaying': {                                                // SEAT_CLAIM_ADAPTATION
        if (!isId(m.game) || !isId(m.account)) { this.refuse(CONTROL_CLOSE.malformed, 'seatPlaying'); return; }
        this.heard();
        this.opts.games?.seatPlaying?.(hostId, m.game, m.account);
        return;
      }
      case 'forgeKicked': {                                                // SA-7i's last review F2
        const k = isId(m.game) ? readForgeKicked(m) : null;
        if (!k) { this.refuse(CONTROL_CLOSE.malformed, 'forgeKicked'); return; }
        this.heard();
        this.opts.games?.forgeKicked?.(hostId, m.game as number, k.req, k.answer, k.account);
        return;
      }
      case 'forgeLocked': {                                                // SA-7i's last review F1
        const k = isId(m.game) ? readForgeLocked(m) : null;
        if (!k) { this.refuse(CONTROL_CLOSE.malformed, 'forgeLocked'); return; }
        this.heard();
        this.opts.games?.forgeLocked?.(hostId, m.game as number, k.rev, k.seated);
        return;
      }
      case 'forgeHostLeft': {                                              // SA-7i's re-check: its seats, an OT.R55 guest's negative id too
        const left = readForgeHostLeft(m);
        if (!isId(m.game) || !left) { this.refuse(CONTROL_CLOSE.malformed, 'forgeHostLeft'); return; }
        this.heard();
        this.opts.games?.forgeHostLeft?.(hostId, m.game, left);
        return;
      }
      case 'roundResult': {
        const r = readRoundResult(m);
        if (!r) { this.refuse(CONTROL_CLOSE.malformed, 'roundResult'); return; }
        this.heard();
        if (!this.opts.results) { this.log({ level: 'info', msg: 'a round result, and no results intake: not counted, not acked', hostId, game: r.game, key: r.key }); return; }
        if (this.opts.results.queue) {
          // SA-26's review F2: a link's waiting results bounded -- past it, a flood: closed (its outbox resends at its welcome)
          if ((this.opts.results.waitingFrom?.(this) ?? 0) >= INTAKE_WAITING_PER_LINK_MAX_ADAPTATION) {
            this.refuse(CONTROL_CLOSE.flood, `more than ${INTAKE_WAITING_PER_LINK_MAX_ADAPTATION} results waiting`);
            return;
          }
          // SA-26: taken in a group commit, acked from its completion (a link closed meanwhile: the host resends it)
          this.opts.results.queue(hostId, r, this).then((o) => this.resultAnswered(r, o), (e: unknown) => {
            this.logClose({ level: 'error', msg: 'a host result\'s intake failed: the link closed (not durable)', hostId, game: r.game, key: r.key, error: String(e) });
            this.resultAnswered(r, null);
          });
          return;
        }
        let outcome: ResultOutcome | null;
        try { outcome = this.opts.results.roundResult(hostId, r); } catch (e) {
          // the re-check: no durable outcome however the intake fails -- the link closed, the host's welcome resends
          this.logClose({ level: 'error', msg: 'a host result\'s intake failed: the link closed (not durable)', hostId, game: r.game, key: r.key, error: String(e) });
          outcome = null;
        }
        // SA-8a's re-check N1: no durable outcome -- the link closed (logged), the host's next welcome resends from its outbox
        if (outcome === null) { this.refuse(CONTROL_CLOSE.notDurable, `game ${r.game} key ${r.key}`); return; }
        // SA-8a (SA.R23 (1)): the ack only once the outcome is durable -- the journal's synced line or the dead letter
        this.send({ t: 'resultAck', game: r.game, match: { ...r.match }, key: r.key, outcome });
        return;
      }
      case 'replay': {
        if (!isObject(m.row)) { this.refuse(CONTROL_CLOSE.malformed, 'replay'); return; }
        this.heard();
        if (!this.opts.replays) { this.log({ level: 'info', msg: 'a hosted replay, and no index to keep it', hostId }); return; }
        const row = readHostedReplayRow(m.row);
        if (!row) { this.log({ level: 'warn', msg: 'a hosted replay row that does not read: dropped', hostId }); return; }
        this.opts.replays.replay(hostId, row);
        return;
      }
      case 'replayGone': {
        if (!isList(m.ids, (s): s is string => typeof s === 'string' && REPLAY_ID_PATTERN.test(s), REPLAY_GONE_IDS_MAX)) { this.refuse(CONTROL_CLOSE.malformed, 'replayGone'); return; }
        this.heard();
        if (!this.opts.replays) { this.log({ level: 'info', msg: 'a hosted replay gone, and no index to keep it', hostId }); return; }
        this.opts.replays.replayGone(hostId, [...m.ids]);
        return;
      }
      case 'replays': {
        if (!isText(m.door, 256) || !Array.isArray(m.rows) || typeof m.first !== 'boolean' || typeof m.done !== 'boolean') { this.refuse(CONTROL_CLOSE.malformed, 'replays'); return; }
        this.heard();
        if (!this.opts.replays) { this.log({ level: 'info', msg: 'a hosted replays inventory, and no index to keep it', hostId }); return; }
        const rows: HostedReplayRow[] = [];
        for (const x of m.rows as unknown[]) {
          const row = readHostedReplayRow(x);
          if (row) rows.push(row); else this.log({ level: 'warn', msg: 'a hosted replay row that does not read: dropped', hostId });
        }
        if (!this.opts.replays.inventory(hostId, { door: m.door, rows, first: m.first, done: m.done })) {
          // the review's F1: an inventory past its bounds (rows or parts without its done) grows central no further
          this.logClose({ level: 'warn', msg: 'a hosted replays inventory past its bound: the link closed', hostId });
          this.refuse(CONTROL_CLOSE.malformed, 'replays past its bound');
        }
        return;
      }
      case 'matchRecord': {
        const part = readMatchRecordPart(m);
        if (!part) { this.refuse(CONTROL_CLOSE.malformed, 'matchRecord'); return; }
        this.heard();
        // CMV-1 (the owner's row H449 (d)'s default): a modded host's match records count nothing -- refused here, never
        // handed to the intake, in the intake's own refusal's words (`stats/matchRecords.ts` `intake`); a community host's
        // are taken as before. The link is kept: a record is no result, and no refusal is told to the host.
        if (dir.tierOf(hostId) === 'modded') { this.log({ level: 'warn', msg: 'a match record refused', hostId, game: part.game, part: part.part, why: 'its host is modded' }); return; }
        if (!this.opts.matchRecords) { this.log({ level: 'info', msg: 'a match record, and no intake to take it', hostId, game: part.game }); return; }
        this.opts.matchRecords.matchRecord(hostId, part);
        return;
      }
      case 'bye':
        this.logClose({ level: 'info', msg: 'host said bye', hostId });
        // SA-6: a bye releases the host's seats at once (a drop keeps them for the grace) -- unless central itself drains (LATER 1922: then a drop).
        this.opts.directory.detach(hostId, this.handle, this.opts.now(), true);
        this.shut({ code: 1000, reason: 'bye' });
        return;
      default: {
        const known = (CONTROL_MESSAGES as Record<string, { from: string; implemented: boolean }>)[m.t];
        if (known && known.from === 'host' && !known.implemented) {
          this.heard();
          this.log({ level: 'info', msg: 'declared, not implemented', t: m.t, hostId });
          return;
        }
        this.refuse(CONTROL_CLOSE.malformed, `type ${m.t.slice(0, 32)}`);
      }
    }
  }

  /** The adapter's clock: the hello's wait, and the silence once live. */
  tick(): void {
    if (this.phase === 'closed') return;
    this.logs.due(this.mono(), this.out, this.hostId);                // M1: a window's held-back lines said
    const now = this.opts.now();
    if (this.phase === 'challenged') {
      if (now - this.openedAt >= HOST_HELLO_WAIT_MS) this.refuse(CONTROL_CLOSE.helloTimeout, 'no hello');
      return;
    }
    const heard = this.opts.directory.heardAt(this.hostId!, this.handle);
    if (heard === null || now - heard >= HOST_SILENCE_MS) this.refuse(CONTROL_CLOSE.silent, `not heard for ${heard === null ? '?' : now - heard} ms`);
  }

  /**
   * The socket closed (either side): the host leaves the live view and its holds are released. SA-46b: a close central
   * did not send (`shut` counted its own) counted once, as `why` -- the peer's, a missed pong's, central stopping.
   */
  closed(why: 'peer' | 'pong' | 'stopping' = 'peer'): void {
    this.logs.flush(this.out, this.hostId);                            // M1: what the window held back, said at the close
    if (this.phase !== 'closed') this.countClose(why);
    if (this.phase === 'live' && this.hostId) this.opts.directory.detach(this.hostId, this.handle, this.opts.now());
    this.phase = 'closed';
    this.opts.results?.drop?.(this);                                   // SA-26's review F2: its waiting results never judged
  }

  private hello(m: Record<string, unknown>, bytes: number): void {
    const dir = this.opts.directory;
    if (!isText(m.hostId, 64) || !isText(m.sig, 128)) { this.refuse(CONTROL_CLOSE.malformed, 'hello'); return; }
    const state = readHostState(m);
    if (!state) { this.refuse(CONTROL_CLOSE.malformed, 'hello state'); return; }
    // P3's review F2 (protocol 5): the games the host closed lately, each a game id and a close's reason
    const closed = m.closed === undefined ? [] : m.closed;
    if (!Array.isArray(closed) || closed.length > HELLO_CLOSED_MAX
      || !closed.every((c: unknown) => isObject(c) && isId(c.game) && isText(c.reason, GAME_CLOSED_REASON_MAX))) { this.refuse(CONTROL_CLOSE.malformed, 'hello closed'); return; }
    if (!Number.isSafeInteger(m.now) || (m.now as number) < 0) { this.refuse(CONTROL_CLOSE.malformed, 'hello now'); return; }   // SA-23
    const record = dir.get(m.hostId);
    if (!record) { this.refuse(CONTROL_CLOSE.unknown, 'unknown hostId'); return; }
    if (record.revoked !== undefined) { this.refuse(CONTROL_CLOSE.revoked, record.name); return; }
    const key = dir.verifyKey(m.hostId);
    const input = helloSignatureInput(this.nonce, m.hostId, state.version);
    let good = false;
    try { good = key !== null && verify(null, input, key, Buffer.from(m.sig, 'base64url')); } catch { good = false; }
    if (!good) { this.refuse(CONTROL_CLOSE.badSignature, record.name); return; }
    // CHT-2: the record's tier decides. Absent on either side is trusted. A community host that names none is refused.
    // CMV-1: the record's DERIVED tier (`Directory.tierOf`, `hostTierOf`), never its `tier` field -- a modded record holds
    // `tier: 'community'` on file, which would welcome a community claim; a tier not known matches no claim
    const claimed = state.tier ?? 'trusted';
    const recorded = dir.tierOf(m.hostId);
    if (claimed !== recorded) { this.refuse(CONTROL_CLOSE.tier, record.name); return; }
    // CMV-3: a MODDED host's declared packs, read after the tier judgment and from no other host (never read, kept or
    // logged otherwise); absent, none. An invalid one is a malformed hello -- fail closed, no new close code
    let declared: readonly DeclaredPack[] | null = null;
    if (recorded === 'modded') {
      const read = readDeclaredPacks(m.declaredPacks === undefined ? [] : m.declaredPacks);
      if (!read.ok) { this.refuseDeclared(m.hostId, m.declaredPacks, read.diagnostics[0]?.code ?? 'declared'); return; }
      declared = read.packs;
    }
    // SA-23: the host's clock, checked at every hello -- one surely past the bound would refuse its players' tokens
    const clock = hostClockOffset(m.now as number, this.openedAt, this.opts.now());
    if (clock.past) {
      const sign = clock.offsetMs >= 0 ? '+' : '-';
      const reason = `${CONTROL_CLOSE.clock.reason}: host ${sign}${Math.abs(clock.offsetMs)} ms from central (+/-${clock.halfRttMs}), past ${HOST_CLOCK_SKEW_MAX_MS}: set its time (NTP)`;
      this.logClose({
        level: 'warn', msg: 'control link refused', reason: CONTROL_CLOSE.clock.reason, detail: record.name, hostId: m.hostId,
        offsetMs: clock.offsetMs, halfRttMs: clock.halfRttMs, maxMs: HOST_CLOCK_SKEW_MAX_MS,
      });
      this.shut({ code: CONTROL_CLOSE.clock.code, reason });
      return;
    }
    // M1: the hello is the host's first frame counted -- a host closed for its rate meets the same bucket at its reconnect
    this.games = linkGames(record.cap, state, this.opts.games?.placedCount?.(m.hostId) ?? 0);
    const over = this.rates.charge(m.hostId, this.games, bytes, this.mono());
    if (over !== null) { this.refuse(CONTROL_CLOSE.rate, `${record.name}: ${over}`); return; }
    this.logs.flush(this.out, null);                                   // the review's F4 (a): from here, the host's window
    this.logs = this.rates.window(m.hostId);
    this.helloRttMs = this.opts.now() - this.openedAt;                 // SA-23: a report's delay bound until a ping is answered
    this.behindProofs = 0;
    this.behindFirst = null;
    this.hostId = m.hostId;
    this.phase = 'live';
    this.declared = declared;
    const kept = this.withDeclared(state);                             // CMV-3: a modded host's declaration on its live state
    dir.attach(m.hostId, this.handle, kept, this.opts.now());
    // SA-49 RELEASE-GRACE (SA.R8 as amended; protocol 7, unreleased, additive): the release before central's and the time
    // its grace has left, while it runs -- so the host's door says placeable as the directory places it
    const grace = dir.releaseGraceAt(this.opts.now());
    this.send({
      t: 'welcome', hostId: record.hostId, name: record.name, region: record.region, release: this.opts.release, digests: { ...this.opts.expected }, reportMs: HOST_REPORT_MS, origins: [...(this.opts.origins ?? [])],
      ...(record.draining !== undefined ? { drain: 'revoke' } : {}),       // SA-28: a drained host stays drained across a reconnect
      ...(grace ? { grace } : {}),
      ...(this.opts.matchRecords ? { matchRecords: true } : {}),          // MS-3 (MS.R4): additive, protocol 7 kept
      ...(this.opts.games?.seatPlaying ? { seatClaims: true } : {}),      // SEAT_CLAIM_ADAPTATION: additive, protocol 7 kept
    });
    // the review's F2: what the host missed, told now; P3's review F2: with the games it closed meanwhile
    // LATER 537: each with its detail when it reads; its review F4 (b): a malformed one dropped with a warn, as
    // `gameClosed`'s (its values never logged), the hello welcomed
    const hostId = m.hostId;
    // MS-6 (MS.R2): additive, protocol 7 kept; anything but true reads off, never a close (the review's F3: a later
    // opt-out, LATER 757, may say false -- no reason to drop the host from the fleet)
    this.opts.replays?.publicReplays?.(hostId, m.publicReplays === true);
    this.opts.games?.modMutes?.(hostId, (m as { modMutes?: unknown }).modMutes === true);   // additive, protocol 7 kept
    this.opts.games?.updatePushes?.(hostId, (m as { updatePushes?: unknown }).updatePushes === true);   // LATER 2550: additive, protocol 7 kept
    this.opts.games?.welcomed?.(hostId, kept, (closed as { game: number; reason: string; detail?: unknown }[]).map((c) => {
      const detail = readCloseDetail(c.detail);
      if (detail === null) this.log({ level: 'warn', msg: 'a hello closed entry detail that does not read: dropped, the close taken', hostId, game: c.game });
      return { game: c.game, reason: c.reason, ...(detail ? { detail } : {}) };
    }));
  }

  /**
   * SA-23 (the review's (a), (b)): a live host's report proves its clock past the bound -- ahead at once, behind at the
   * second report in a row (`reportClockBound`): the link closed with `CONTROL_CLOSE.clock`, the bound named, as a drop
   * (`shut`: the host detached, its holds kept through the gone grace, its games running); its reconnect is refused at the
   * hello until its time is set. Answers whether it closed.
   */
  private clockPast(hostNow: number): boolean {
    const readAt = this.opts.now();
    const delayMs = Math.max(this.helloRttMs, this.pingRttMs) + Math.max(0, this.opts.loopLagMs?.() ?? 0);   // LATER 1990
    const b = reportClockBound(hostNow, readAt, delayMs);
    if (!b.behind) { this.behindProofs = 0; this.behindFirst = null; }
    else if (this.behindFirst === null) { this.behindProofs = 1; this.behindFirst = { hostNow, readAt }; }
    else if (behindProofPaced(this.behindFirst, hostNow, readAt, delayMs)) this.behindProofs = 2;
    // else LATER 1990: read back to back with the first proof (a burst, or frames queued behind central's own stall): not a second
    if (!b.ahead && this.behindProofs < 2) return false;
    const sign = b.boundMs >= 0 ? '+' : '-';
    const reason = `${CONTROL_CLOSE.clock.reason}: host at least ${sign}${Math.abs(b.boundMs)} ms from central, past ${HOST_CLOCK_SKEW_MAX_MS}: set its time (NTP)`;
    this.logClose({ level: 'warn', msg: 'control link closed: the host\'s clock', reason: CONTROL_CLOSE.clock.reason, hostId: this.hostId, offsetMs: b.boundMs, maxMs: HOST_CLOCK_SKEW_MAX_MS });
    this.shut({ code: CONTROL_CLOSE.clock.code, reason });
    return true;
  }

  /**
   * SA-26: a queued result's outcome on this link -- null closes it (not durable: the host's welcome resends), else the
   * ack; nothing once the link has closed (the next link's welcome resends what was not acked).
   */
  private resultAnswered(r: RoundResultIn, outcome: ResultOutcome | null): void {
    if (this.phase !== 'live') return;
    if (outcome === null) { this.refuse(CONTROL_CLOSE.notDurable, `game ${r.game} key ${r.key}`); return; }
    this.send({ t: 'resultAck', game: r.game, match: { ...r.match }, key: r.key, outcome });
  }

  /** A message other than a report still says the host is there: only the time it was heard changes. */
  private heard(): void {
    this.opts.directory.touch(this.hostId!, this.handle, this.opts.now());
  }

  /** CMV-3: the state as the live view keeps it -- the hello's declaration laid over it for a modded host, else as read. */
  private withDeclared(s: HostState): HostState {
    return this.declared === null ? s : { ...s, declaredPacks: this.declared };
  }

  /**
   * CMV-3: a modded host's invalid declaration refuses its hello as malformed. Logged with the diagnostic's code, the
   * entry count (or `not a list`) and at most the first entry's id when that id is a pack id (`checkPackRef`'s rule, the
   * id alone tested) -- never the list, never another value: an untrusted list is no door into the log.
   */
  private refuseDeclared(hostId: string, raw: unknown, code: string): void {
    const first = Array.isArray(raw) && raw.length > 0 && isObject(raw[0]) ? raw[0].id : undefined;
    const probe: PackRef = { id: typeof first === 'string' ? first : '', version: '0.0.0', hash: '0'.repeat(64) };
    const firstId = typeof first === 'string' && checkPackRef(probe) === null ? first : undefined;
    this.logClose({
      level: 'warn', msg: 'control link refused', reason: CONTROL_CLOSE.malformed.reason, detail: 'hello declaredPacks', hostId,
      code, count: Array.isArray(raw) ? raw.length : 'not a list', ...(firstId !== undefined ? { firstId } : {}),
    });
    this.shut(CONTROL_CLOSE.malformed);
  }

  private refuse(why: { code: number; reason: string }, detail: string): void {
    this.logClose({ level: 'warn', msg: 'control link refused', reason: why.reason, detail, hostId: this.hostId });
    this.shut(why);
  }

  private shut(why: { code: number; reason: string }): void {
    if (this.phase === 'closed') return;
    this.countClose(linkCloseReason(why.code));                        // SA-46b: before the phase changes
    if (this.phase === 'live' && this.hostId) this.opts.directory.detach(this.hostId, this.handle, this.opts.now());
    this.phase = 'closed';
    this.opts.results?.drop?.(this);                                   // SA-26's review F2: its waiting results never judged
    this.port.close(why.code, why.reason);
  }

  /** SA-46b: one close counted -- at the hello with no host, or live with its host's id. */
  private countClose(reason: LinkCloseReason): void {
    const live = this.phase === 'live';
    this.opts.counters?.linkClosed(reason, live ? 'live' : 'hello', live ? this.hostId : null);
  }

  private send(body: Record<string, unknown>): void {
    if (this.phase === 'closed') return;
    const v = CONTROL_PROTOCOL_VERSION;
    this.port.send(JSON.stringify(Object.assign({ v }, body, { v })));   // first in the text, and no member of `body` replaces it
  }

  /** M1: a line of the link's, through its window (`LINK_LOG_LINES_PER_WINDOW_ADAPTATION`). */
  private log(line: Record<string, unknown>): void {
    this.logs.line(line, this.mono(), this.out, this.hostId);
  }

  /** M1: a close's own line, never held back -- what the window held back said first. */
  private logClose(line: Record<string, unknown>): void {
    this.logs.flush(this.out, this.hostId);
    this.opts.log?.(line);
  }
}

// ---- the ws adapter ----

export interface ControlLinkServer {
  /**
   * Hands an HTTP upgrade on `CONTROL_PATH` to the link (`controlRoute.ts`, on central's listener). SA-7c (the batch
   * review's F2): `onWelcomed`, told once when its link is welcomed (it leaves the route's unwelcomed count).
   */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, onWelcomed?: () => void): void;
  /** Closes every link (`central stopping`) and the clock. */
  close(): void;
}

/** The thin `ws` adapter: one `CentralLink` per socket, a clock for the silence and the hello's wait. */
export function controlLinkServer(given: CentralLinkOptions): ControlLinkServer {
  const lag = new LoopLag(given.now);                                // LATER 1990: central's own stalls, seen by the clock
  const opts: CentralLinkOptions = { loopLagMs: () => lag.ms(), ...given, rates: given.rates ?? new LinkRates() };   // M1: one book of the hosts' buckets
  const wss = new WebSocketServer({ noServer: true, maxPayload: CONTROL_MAX_MESSAGE_BYTES, perMessageDeflate: false });
  const links = new Map<WebSocket, CentralLink>();
  /** SA-7c: each socket's `onWelcomed`, until its link is live. */
  const welcomes = new WeakMap<WebSocket, () => void>();
  // SA-6: the clock also ends the grace of a gone host's seats (`Directory.sweep`).
  // HS-035: central's own pause told to the directory first, before any host is judged silent.
  const clock = setInterval(() => { lag.tick(); opts.directory.pauseSeen(opts.now()); for (const l of links.values()) l.tick(); opts.directory.sweep(opts.now()); }, CONTROL_TICK_MS);
  clock.unref?.();
  const pingMs = opts.liveness?.pingMs ?? CONTROL_PING_MS_ADAPTATION;
  const pongDeadlineMs = opts.liveness?.pongDeadlineMs ?? CONTROL_PONG_DEADLINE_MS_ADAPTATION;
  wss.on('connection', (ws: WebSocket) => {
    const link = new CentralLink({
      send: (text) => { if (ws.readyState === ws.OPEN) ws.send(text); },
      close: (code, reason) => ws.close(code, reason),
    }, opts);
    links.set(ws, link);
    // SA-24: a ping each interval, one at a time; no pong by the deadline -- the path is dead: terminated (the close event
    // that follows detaches the host)
    let deadline: ReturnType<typeof setTimeout> | null = null;
    let pingedAt = 0;
    let paused = false;                                               // HS-035: this ping's deadline came late and was given again: no round trip
    let lost: 'pong' | null = null;                                   // SA-46b: a missed pong's close counted as such
    const pinger = setInterval(() => {
      if (deadline || ws.readyState !== ws.OPEN) return;
      pingedAt = opts.now();                                            // SA-23: the round trip, a report's delay bound
      paused = false;
      ws.ping();
      arm();
    }, pingMs);
    const arm = (): void => {
      const armedAt = opts.now();
      deadline = setTimeout(() => {
        // HS-035: a tick or more late, central itself stood still and a pong may wait unread in the socket: the deadline once
        // more, and once only a ping -- the sockets are read before it ends, however late that is
        if (!paused && opts.now() - armedAt - pongDeadlineMs >= CONTROL_TICK_MS) { paused = true; arm(); return; }
        opts.log?.({ level: 'warn', msg: 'control link: no pong within its deadline: terminated', hostId: link.hostId, deadlineMs: pongDeadlineMs });
        lost = 'pong';
        ws.terminate();
      }, pongDeadlineMs);
      deadline.unref?.();
    };
    pinger.unref?.();
    ws.on('pong', () => {
      if (deadline) { clearTimeout(deadline); if (!paused) link.roundTrip(opts.now() - pingedAt); }
      deadline = null;
    });
    ws.on('close', () => { clearInterval(pinger); if (deadline) clearTimeout(deadline); deadline = null; });
    ws.on('message', (data, isBinary) => {
      link.receive(isBinary ? '' : data.toString());
      const welcomed = welcomes.get(ws);
      if (welcomed && link.phase === 'live') { welcomes.delete(ws); welcomed(); }
    });
    ws.on('error', () => { /* the close that follows is the link's */ });
    ws.on('close', () => { links.delete(ws); link.closed(lost ?? 'peer'); });
    link.open();
  });
  return {
    upgrade: (req, socket, head, onWelcomed) => wss.handleUpgrade(req, socket, head, (ws) => {
      if (onWelcomed) welcomes.set(ws, onWelcomed);
      wss.emit('connection', ws, req);
    }),
    close: () => {
      clearInterval(clock);
      for (const [ws, link] of links) { link.closed('stopping'); ws.close(CONTROL_CLOSE.stopping.code, CONTROL_CLOSE.stopping.reason); }
      links.clear();
      wss.close();
    },
  };
}
