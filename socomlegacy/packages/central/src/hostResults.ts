import { createHash, verify, type KeyObject } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { HOST_CLOCK_SKEW_MAX_MS, type LinkResults, type ResultOutcome, type RoundResultIn } from './controlLink';
import type { HostTierRead } from './directory';
import { isGuestId } from './guestId';
import type { HostResultFacts, HostResultKey, ServiceStore, SplitGame, SplitPlacement } from './serviceStore';
import { RESULT_ROUND_MIN_MS, type HostBlock, type ResultGame, type ResultsWorker } from './stats/results';
import { BOMB_RESULT_DELAY_READING, BREACH_DETONATION_HOLD_READING, FUSE_S } from '../../viewer/src/net/objective';
import { TICK_HZ } from '../../viewer/src/net/protocol';
import {
  BREACH_TIMEOUT_HOLD_READING, ELIMINATED_HOLD_S, ELIMINATED_HOLD_UNREAD_MAP_S, ESCORT_ELIMINATION_HOLD_READING,
  ESCORT_TIMEOUT_HOLD_READING, HOSTAGE_KILL_WIN_HOLD_READING, RESCUE_WIN_HOLD_READING,
} from '../../viewer/src/net/rules';
import { clientBuildOf, clientBuiltAtOf, clientPageOf, ENGINE_READ_S, ROUND_COMPLETE_S } from '../../match/src/room';
import type { MatchBlock, Side } from '../../match/src/stats/accountStats';
import type { HandOver, MatchId, RoomMatchResult, RoomMatchSeat, RoomRatingSeat, RoomRoundResult, SeatSignals } from '../../match/src/stats/roomResults';
import { REWIND_AGE_BUCKETS, REWIND_CLASSES, RTT_SAMPLES_MAX_ADAPTATION, SHOWN_LEAD_BUCKETS_ADAPTATION } from '../../match/src/stats/roomResults';
import { humansCounted, humansOnSides } from '../../match/src/stats/ladderHumans';

/**
 * SA-8a RESULT-ONCE (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R23 (1) and (4), SA.R5): **central's
 * intake of a host's results** -- what a `roundResult` on the control link becomes before the results worker takes it.
 * In order:
 * 1. the supervisor's signature over the raw report (`resultSignatureInput`), against the host's validated public key
 *    (`Directory.verifyKey`): failed, the result is dead-lettered (`results.dead`, with its host block) and acked
 *    `refused`, and no key is noted (an unverified key is no one's);
 * 2. the raw report read strictly (`readHostReport`: every member copied, nothing else passes) and the envelope held to
 *    it -- its game, match and key the raw's, the raw's result's own room and match the same, its key the result's round
 *    or `'end'`: otherwise dead and refused, no key noted;
 * 3. the seen key (`(hostId, game, serial, startedAt, round | 'end')`, `ResultsWorker.seen`): decided before, acked `seen`
 *    and nothing else -- a resend is never submitted again;
 * 4. a result naming a guest refused with no line (OT.R55), its key noted -- the reader takes a guest's negative id as
 *    an account so this branch is reached (the review's F2: a refusal there before wrote the raw, the guest named);
 * 5. SA-8b (SA.R23 (2)-(3), as amended at SA-8's step 1) -- **central's facts**, from its placement history and ever-held
 *    set (`ServiceStore`'s split rows, written by `Placement`): placed on this host; not ended for its host gone, nor
 *    ended normally longer than `RESULTS_ACCEPT_MS` ago; every seat an account held there; the account lists by side at
 *    the match's start and the round's (`starts`) each an account held there as a player, each holding the result's own
 *    seats; the per-game sequence (`sequenceRefusal`); the round's length within [`RESULT_ROUND_MIN_MS`, the record's
 *    round seconds + `RESULT_ROUND_POST_CLOCK_MS`]; then the game the worker takes is central's -- `password` the record's,
 *    `playersAtStart` and `sidesAtStart` counted from the lists (OT.R85, LATER 1573: `playersAtStart` the greater of round
 *    1's start lists and round 1's seats on a side) -- the host's figures logged where they differ, never used.
 *    A failed check is dead-lettered (its raw kept, `results.dead`) and acked `refused`, no key noted;
 *    SA-33 RESULT-TIME (the release review's B2): and for time, not order alone (`timeRefusal`) -- the match's start
 *    inside `[placedAt - skew, now + skew]`, and the game's play time (its accepted rounds' `roundMs`, this one included,
 *    across its matches) within `now - placedAt + skew` -- `now` an ended game's end, its close or its link's loss --
 *    `skew` SA-23's clock bound (`HOST_CLOCK_SKEW_MAX_MS`); SA-44 RESTART-RESULTS (SA-8b's Q2 amended): a game ended for
 *    its host restarted counts, inside the window, only a result whose match's rounds -- its start and their lengths, this
 *    one's included -- ended within the skew of the link's loss;
 *    SA-52 RESULT-BOUNDS (the whole-lane review's central tier): each round at least `EMPTIED_ROUND_FLOOR_MS_ADAPTATION`
 *    in that play time, an emptied round its match's last (the sequence), and a match result's seats bounded by its rounds
 *    (`MATCH_SEAT_BOUNDS_ADAPTATION`, `matchSeatRefusal`);
 * 6. `ResultsWorker.submit` with the host block: journaled (the line synced, its seen row written or owed), acked
 *    `counted`; not journaled, no ack (the host's outbox resends).
 * The ack is the control link's (`resultAck`), sent only on an outcome this answers. Nothing reaches this live before
 * SA-8's last part wires it into central's process (`createServices`).
 *
 * SA-8c RESULT-RESEND (the seat's calls of 2026-10-19; its review's F1-F4): a result refused for a game placed on this
 * host -- an unreadable report, or a facts check -- **holds** the game (`ServiceStore.holdForResend`: its rows kept
 * `RESULTS_RESEND_KEEP_MS_ADAPTATION` past its first refusal), so a fix at central can be followed by the host operator's
 * resend (`roundResult`'s `resend: true`, `host/src/cli/results.ts`). A resend is judged again only while its game is
 * held, the accept window (`RESULTS_ACCEPT_MS`) waived for it, the hold's own bound standing in:
 * - a key refused at the facts check (its row `refused`) only with the bytes refused (`resultSigDigest`, on its own row:
 *   F1), judged with the key left out of its match's refused keys in memory only (F2: its row is replaced only when the
 *   resend is counted, or consumed for a guest; refused again, or retried, the row stays exactly as it was);
 * - a key with no row (F3) only where central's own record of that held game allows it; anything else refused;
 * - a `journaled` or a guest's key answered `seen` (a counted row is never cleared; FG-28).
 * A plain send of a refused key is `seen` as before, answered before the row is read (F4): only the operator's command
 * judges a refused key again. A bad signature, a mismatched envelope (F1: the host's own fault, its bytes unlocking
 * nothing), a game not placed on this host, one ended for its host gone, a guest's round and a refusal past the dead
 * letters' bound hold nothing.
 *
 * **Product track, an adaptation throughout** (OT.R27; no original had community hosts): the ladder's arithmetic is the
 * worker's, untouched.
 */

/** The signed report's context: it keeps a result's signature from standing for a hello (`s2u-host-hello`) or anything else. */
export const RESULT_SIGNATURE_CONTEXT = 's2u-host-result';
/**
 * The signed form's own version (not the link's): a journaled signature is re-verified at the journal's replay, so it
 * must not change with the control link's protocol.
 */
export const RESULT_SIGNATURE_VERSION = 1;

/** The bytes the supervisor signs (SA.R23 (4)): `"s2u-host-result\n1\n" + hostId + "\n" + raw`, UTF-8. */
export function resultSignatureInput(hostId: string, raw: string): Buffer {
  return Buffer.from(`${RESULT_SIGNATURE_CONTEXT}\n${RESULT_SIGNATURE_VERSION}\n${hostId}\n${raw}`, 'utf8');
}

/** A report's most seats (a match's result keeps its leavers): as the link's account lists (`controlLink.ts` `isAccounts`). */
export const REPORT_SEATS_MAX = 256;

/**
 * An adaptation (SA.R23 (3); the seat's word at SA-8's step 1): how long after a placed game's normal close -- its host's
 * `gameClosed`, central's own end, or central's restart -- its late results still count: the last round's result can
 * follow the close (the match process sends `gameClosed` at once and its results after the tick, `match/src/game.ts`),
 * and a link drop delays it by the host's reconnect (`HOST_RECONNECT_MAX_MS`, 30 s) and central's grace
 * (`HOST_GONE_GRACE_MS`, 20 s). Two minutes is above both with room. A game ended for its host gone counts none.
 */
export const RESULTS_ACCEPT_MS = 120_000;

/**
 * An adaptation (SA-8c, the seat's call 2026-10-19): how long a game whose host's result central refused keeps its split
 * rows for the operator's resend after a fix -- 72 hours from its first refusal. A fix and its release fit in three
 * days; and it bounds how late, out of the matches' order, a resent round can be counted (the mark compares the queue's
 * counter, `stats/results.ts`: once, never twice).
 */
export const RESULTS_RESEND_KEEP_MS_ADAPTATION = 72 * 3_600_000;

/** SA-8c: a result's signature digest as a resend hold keeps it -- SHA-256 of the signature's text, hex. */
export function resultSigDigest(sig: string): string {
  return createHash('sha256').update(sig, 'utf8').digest('hex');
}

/**
 * The re-check: one step of the room's clock (`TICK_HZ`, 60 Hz), rounded up to the millisecond -- the margin for the
 * room's order within a step (a plant landing on the clock's own last tick, its fuse and hold then running a tick past
 * the reading's sum), so the round's bound never refuses an honest round by a tick.
 */
export const RESULT_ROUND_TICK_MARGIN_MS = Math.ceil(1000 / TICK_HZ);

/**
 * SA.R23 (3) as amended at P3's review (F1): the most a placed game's round runs past its clock. A placed game is
 * classic (`match/src/game.ts` `roomOptions`, `rules: 'classic'`), where a decided round plays on to its result for
 * its decided phase's hold (`room.ts`'s `decided`): an elimination's `eliminatedHoldS` (`ELIMINATED_HOLD_S`, 21 s on the
 * maps without the result wait, `ELIMINATED_HOLD_UNREAD_MAP_S`; `viewer/src/net/rules.ts`), a bomb outcome's
 * `BOMB_RESULT_DELAY_READING` (`objective.ts`), EXTRACTION's `RESCUE_WIN_HOLD_READING` / `HOSTAGE_KILL_WIN_HOLD_READING`;
 * ESCORT's elimination and time-out holds and BREACH's time-out hold (`ESCORT_ELIMINATION_HOLD_READING`,
 * `ESCORT_TIMEOUT_HOLD_READING`, `BREACH_TIMEOUT_HOLD_READING`, B87: a time-out win holds its `*_success` line before
 * the round's end, no longer ending it at once); BREACH's bomb's `BREACH_DETONATION_HOLD_READING` (B90, LATER 149: its plant
 * stops the clock and its fuse is `FUSE_S`, the shared bomb's); and where a plant stops the clock (`plantedStopsClock`, `room.ts`) the
 * fuse runs first (`FUSE_S`). **The maximum across modes** -- the fuse and the longest hold -- while the placement record carries only
 * the map's stem; a record that carries the mode tightens it per mode. Computed from those figures, never a literal.
 * (The non-classic `expired` phase's `EXPIRED_PLAY_S` + `RESULT_S` was the bound before the review.) The re-check:
 * plus `RESULT_ROUND_TICK_MARGIN_MS`, one step of the room's clock.
 */
export const RESULT_ROUND_POST_CLOCK_MS = (FUSE_S + Math.max(
  ELIMINATED_HOLD_S, ELIMINATED_HOLD_UNREAD_MAP_S, BOMB_RESULT_DELAY_READING.defused, BOMB_RESULT_DELAY_READING.detonated,
  RESCUE_WIN_HOLD_READING, HOSTAGE_KILL_WIN_HOLD_READING,
  ESCORT_ELIMINATION_HOLD_READING, ESCORT_TIMEOUT_HOLD_READING, BREACH_TIMEOUT_HOLD_READING,
  BREACH_DETONATION_HOLD_READING,
)) * 1000 + RESULT_ROUND_TICK_MARGIN_MS;

/**
 * SA-52 RESULT-BOUNDS (the whole-lane review's central tier, its first high), an adaptation: the least a round counts in
 * a game's play time (`timeRefusal`). An emptied round is waived the 15 s minimum (`facts`: it is reported at the leave, or never began),
 * and its own length may be 0 ms. Every round now counts at least this floor; a counted round other than an emptied one is
 * `RESULT_ROUND_MIN_MS` or more, so the floor binds the emptied rounds only.
 * The read (pending review): the original ends no round on a leave -- its departure handler `FUN_002bc530`
 * (D:L161111-161146) clears the slot and counts the occupied ones with no side test, then with the late flag +0xcc clear
 * only refreshes the game's record (`FUN_002c00f0`), set and below three abandons that console (`FUN_002a47b0`); what its
 * round does with a side emptied is unread (research 315 §3.3; the room's stand-ins `ABANDON_TRIGGER_READING` and
 * `CLASSIC_WAITING_PLACEHOLDER`, research 101). The emptied round is the port's own (an unpublished note, research 264 §1.3):
 * `Room.reportEmptied`, then `abandon` -- it ends its match (`handOverOf` hands it alone: no match result; the next
 * round is a new match's), and a match may be that round alone. Its value: the room's own least time before a round that
 * no round's length counts -- the round before it held on ROUND COMPLETE (`ENGINE_READ_S` + `ROUND_COMPLETE_S`, 8 s;
 * a match's last round longer, FINAL ROUND and GAME COMPLETE), and a match's first round after its launch's load
 * barrier and `ROUND1_AFTER_BARRIER_S_READING`'s half second, with the lobby's time and the placement's before it.
 */
export const EMPTIED_ROUND_FLOOR_MS_ADAPTATION = (ENGINE_READ_S + ROUND_COMPLETE_S) * 1000;

/**
 * SA-52 RESULT-BOUNDS (the review's second high; SA.R5), an adaptation: a classic match result's seats bounded by its
 * rounds, `R` its rounds played -- held to its accepted rounds by the sequence (`sequenceRefusal`: rounds 1..R-1 counted,
 * round R handed after it) -- and `P` the accounts central's ever-held set holds as players in the game (`SplitGame.held`,
 * "a player once is a player": every body that could die in it, a seat since demoted or gone too). From the room's own
 * counters (`match/src/room.ts` `kill`, `endRound`, `matchSeat`, `matchSeats`): a classic body has one life a round (a seat
 * taken in play is a ghost, not alive), so each other account dies at most once a round -- kills and team kills together
 * at most R x (P - 1) -- and a seat's deaths at most R, its suicides among them; a head shot is counted only on a kill or
 * a team kill (`killer !== victim`); a seat's rounds won, lost and drawn one a round it played, at most R; its time
 * (`playedMs`, each round's from the later of the round's start and its seat's) at most the rounds' lengths -- rounds
 * 1..R-1 as central counted them (one with no length kept, a guest's consumed, at its most) and round R's most
 * (`RESULT_ROUND_POST_CLOCK_MS` past the record's clock), a tick's margin a round for the rounding (`RESULT_ROUND_TICK_MARGIN_MS`; a seat left and taken again has two pieces of one
 * round). A leaver's kept match (`stood`) and an account seated twice (its two seats summed, `matchSeats`) hold the same
 * bounds. The ladder takes no respawn match (`excludedBy`).
 */
export const MATCH_SEAT_BOUNDS_ADAPTATION = 'kills + team kills <= R(P-1); deaths <= R; suicides <= deaths; head shots <= kills + team kills; rounds <= R; played <= the rounds' as const;

/**
 * SA-52: why a classic match result's seat is past `MATCH_SEAT_BOUNDS_ADAPTATION`, or null; `players` the game's held
 * players, `earlierMs` its rounds 1..R-1's lengths, `roundSeconds` the record's clock.
 */
export function matchSeatRefusal(r: RoomMatchResult, players: number, earlierMs: number, roundSeconds: number): string | null {
  if (r.respawn) return null;
  const rounds = r.roundsPlayed;
  const kills = rounds * Math.max(0, players - 1);
  const most = earlierMs + roundSeconds * 1000 + RESULT_ROUND_POST_CLOCK_MS + rounds * RESULT_ROUND_TICK_MARGIN_MS;
  for (const s of r.seats) {
    const b = s.block, a = s.account, k = b.kills + b.teamKills;
    if (k > kills) return `account ${a}: ${k} kills and team kills in ${rounds} rounds of ${players} players held, over ${kills}`;
    if (b.deaths > rounds) return `account ${a}: ${b.deaths} deaths in ${rounds} rounds, over ${rounds}`;
    if (b.suicides > b.deaths) return `account ${a}: ${b.suicides} suicides over its ${b.deaths} deaths`;
    if (b.headShots > k) return `account ${a}: ${b.headShots} head shots over its ${k} kills and team kills`;
    if (s.playedMs > most) return `account ${a}: ${s.playedMs} ms played, over the match's ${most}`;
    const tallies = s.roundsWon + s.roundsLost + s.roundsDrawn;
    if (tallies > rounds) return `account ${a}: ${tallies} rounds won, lost and drawn in ${rounds} rounds`;
  }
  return null;
}

/**
 * BOTS-LAND (OT.R81; H315's defence in depth), an adaptation: the facts check's reason for a result of a match during
 * which its host reported CPUs (`ReportedGame.bots` > 0 in a launched report naming that `match`; the serials on the
 * game's split row, `SplitGame.bots`) -- dead-lettered, nothing counted, after the other facts checks and in their shape.
 * H315: a match with bots counts toward no ladder and no stats (a respawn game's results are already not counted; this
 * stands beside that rule).
 */
export const HOST_RESULT_BOTS_REFUSAL = 'bots' as const;

/** SA-8b: accounts by side, as the match process sends them (`match/src/pipe.ts` `SideLists`). */
export interface SideLists { seal: number[]; terrorist: number[] }
/** SA-8b: the start lists (`match/src/pipe.ts` `ResultStarts`): the match's start, and a round's. */
export interface ResultStarts { match: SideLists; round?: SideLists }

/** The room's counts (`SeatSignals`) a report is taken without when they are not whole (`readSignals`). */
type CountName = 'trade' | 'unheardPop';

/**
 * The signed report, read: its own key, the result, what the game knew of it, and (SA-8b) the start lists if sent;
 * `dropped`, the names of the counts (`CountName`) some seat's signals held not whole, only when there are any.
 */
export interface HostReport {
  game: number; match: { serial: number; startedAt: number }; key: number | 'end'; result: HandOver; info: ResultGame; starts: ResultStarts | null;
  dropped?: CountName[];
}

/**
 * An adaptation (the review's F5): the most dead letters one host writes to `results.dead` in an hour's window. Past it a
 * refusal is still refused and acked (the host keeps the entry aside) but its raw is not written -- one log line a window
 * says so -- so a broken or hostile host cannot fill central's disk. A hundred an hour is far past an honest host's (a
 * refusal is a bug or a forgery, and a full host plays a few hundred rounds an hour).
 */
export const HOST_DEAD_LETTERS_PER_HOUR_ADAPTATION = 100;
/** The dead letters' window (F5): an hour. */
const DEAD_LETTER_WINDOW_MS = 3_600_000;

/**
 * SA-46b HOST-VISIBILITY (product track, an adaptation): where the intake's outcomes (null: `unacked`) and dead letters
 * (`body` kept, or `bounded` past the hour's bound) are counted, by host (`hostMetrics.ts` `HostCounters`).
 */
export interface HostResultCounter {
  result(hostId: string, outcome: ResultOutcome | null): void;
  deadLetter(hostId: string, kept: 'body' | 'bounded'): void;
}

export interface HostResultsOptions {
  /** The validated hosts' keys (`Directory`): a revoked or unknown host's is null. */
  directory: { verifyKey(hostId: string): KeyObject | null; tierOf(hostId: string): HostTierRead };   // CMV-1: the derived tier
  /** The results worker (`ResultsWorker`): the seen gate, the journal, the dead letters, its pending host lines. */
  results: Pick<ResultsWorker, 'seen' | 'submit' | 'deadHost' | 'pendingHost' | 'consumeGuest'>;
  /**
   * SA-8b: the placement history and ever-held set (`ServiceStore`'s split rows); SA-8c the resend hold and a refused
   * row's clearing (absent: nothing held, a resend refused).
   */
  games: Pick<ServiceStore, 'splitGame'> & Partial<Pick<ServiceStore, 'holdForResend' | 'noteResendHold' | 'splitRowUnread'>>;
  log?: (line: Record<string, unknown>) => void;
  /** Central's clock (`Date.now` by default): the dead letters' window. */
  now?: () => number;
  /** `HOST_DEAD_LETTERS_PER_HOUR_ADAPTATION` unless a test hands a smaller one. */
  deadLettersPerHour?: number;
  /**
   * Tests only (SA-8c): the raw report's reader, `readHostReport` by default -- a test hands a broken one to stand for a
   * reader bug central fixes later.
   */
  read?: (raw: string) => HostReport | null;
  /**
   * SA-26 INTAKE-OFF-LOOP: the group commit the link's results are taken in (`queue`) -- central's services hand the
   * results worker's batch around the store's (`ResultsWorker.batch`, `ServiceStore.batch`): every write of the batch's
   * results in one transaction, one fsync. Absent: each result's writes their own transactions, as `roundResult`'s.
   */
  batch?: <T>(fn: () => T) => T;
  /** SA-46b: the outcomes and dead letters counted, on commit only (`runBatch`); absent, none. */
  counters?: HostResultCounter;
}

/**
 * SA-26 INTAKE-OFF-LOOP (the mid-lane review's 2.5), an adaptation: the most results one group commit takes (`queue`).
 * Measured (the plan's Log, 2026-10-19): a result's checks and writes, its own transactions, cost the loop 11.5 ms -- two
 * synced commits and two connections' reads; in a batch its reads and writes share one connection and one fsync, so a
 * batch of 64 holds a turn of the loop some tens of ms, and a fleet's reconnect (50 hosts x 32) is 25 commits, not 3 200.
 */
export const INTAKE_BATCH_MAX_ADAPTATION = 64;

/**
 * SA-26's review F2, an adaptation: the most results one control link may have waiting for their batch (`queue`). A host
 * keeps at most `HOST_RESULTS_IN_FLIGHT_ADAPTATION` (32, `host/src/link.ts`) unacked, so twice that is room to spare;
 * past it the link is a flood and is closed (`CONTROL_CLOSE.flood`), its host's outbox resending at its next welcome.
 */
export const INTAKE_WAITING_PER_LINK_MAX_ADAPTATION = 64;

/**
 * SA-8 P4 (SA.R23 (4), SA.R5's audit trail): the journal's replay re-verification of a host line (`ResultsOptions
 * .checkHost`) -- the signature over its raw (`resultSignatureInput`) against the host's key, revoked since or not
 * (`Directory.publicKeyOf`: a revoke stops new results, it does not unsign the old), and the journaled result equal to
 * the one its signed raw holds (read as the intake read it). Why it fails, or null.
 */
export function hostLineCheck(
  directory: { publicKeyOf(hostId: string): KeyObject | null }, games?: Pick<ServiceStore, 'splitGame'>,
): (line: { result: HandOver; host?: HostBlock }) => string | null {
  return ({ result, host }) => {
    // P4's review L1: a line with no host block is the local path's -- never for a game placed on a host
    if (!host) return games?.splitGame(result.match.room)?.placement ? 'a line with no host block for a placed game' : null;
    const key = directory.publicKeyOf(host.hostId);
    if (!key) return 'an unknown host at the replay';
    let good = false;
    try { good = verify(null, resultSignatureInput(host.hostId, host.raw), key, Buffer.from(host.sig, 'base64url')); } catch { good = false; }
    if (!good) return 'bad signature at the replay';
    const report = readHostReport(host.raw);
    if (!report) return 'an unreadable report at the replay';
    return isDeepStrictEqual(report.result, result) ? null : 'the journaled result is not its signed report';
  };
}

/** Central's intake of a host's results (`LinkResults`, the control link's `results`). */
export class HostResults implements LinkResults {
  /** F5: each host's dead letters in its current window, and whether the window's line was logged. */
  private readonly deadWindows = new Map<string, { start: number; count: number; told: boolean }>();
  /** SA-46b: the dead letters of the judging under way, counted once it commits (as `deadWindows` are kept), else dropped. */
  private pendingDead: { hostId: string; kept: 'body' | 'bounded' }[] | null = null;

  constructor(private readonly o: HostResultsOptions) {
    // SA-26: queued only with a batch to take them in (central's services); without one the link calls `roundResult`
    this.queue = o.batch
      ? (hostId, m, from) => new Promise((done) => {
        this.waiting.push({ hostId, m, from, done });
        this.nextBatch();
      })
      : undefined;
  }

  /** SA-26: the link's results waiting for their batch, in arrival order (each host's own order kept), each with its link. */
  private readonly waiting: { hostId: string; m: RoundResultIn; from: object | undefined; done: (outcome: ResultOutcome | null) => void }[] = [];
  /** SA-26: a batch's turn scheduled. */
  private batchScheduled = false;

  /**
   * SA-26 INTAKE-OFF-LOOP: a host's result as the control link hands it -- queued, judged with the results around it in a
   * group commit of at most `INTAKE_BATCH_MAX_ADAPTATION` (`roundResult` each, in arrival order, inside `batch`), on the
   * loop's next turn; the promise its outcome once that batch is durable (SA-8a: no ack before), null when the batch did
   * not commit (the link closes; the host resends). A turn of the loop runs one batch, so the rooms and the logins are
   * served between them however many results arrive at once.
   */
  readonly queue: ((hostId: string, m: RoundResultIn, from?: object) => Promise<ResultOutcome | null>) | undefined;

  /** SA-26's review F2: how many results a link (`from`) has waiting for their batch. */
  waitingFrom(from: object): number {
    return this.waiting.filter((w) => w.from === from).length;
  }

  /**
   * SA-26's review F2: a link closed -- its results still waiting are dropped, never judged, each answered null (no ack
   * goes on a closed link; its host resends them at its next welcome). A revoke's close drops a revoked host's too.
   */
  drop(from: object): void {
    for (let i = this.waiting.length - 1; i >= 0; i--) {
      const w = this.waiting[i]!;
      if (w.from !== from) continue;
      this.waiting.splice(i, 1);
      w.done(null);
    }
  }

  private nextBatch(): void {
    if (this.batchScheduled) return;
    this.batchScheduled = true;
    setImmediate(() => { this.batchScheduled = false; this.runBatch(); });
  }

  /** SA-26: one group commit: the oldest waiting results judged in order inside one transaction, then answered. */
  private runBatch(): void {
    const items = this.waiting.splice(0, INTAKE_BATCH_MAX_ADAPTATION);
    if (items.length === 0) return;
    const judge = (): (ResultOutcome | null)[] => items.map((it) => {
      try {
        return this.judge(it.hostId, it.m);
      } catch (e) {
        this.o.log?.({ level: 'error', msg: 'a host result\'s intake failed in its batch: not acked', hostId: it.hostId, game: it.m.game, error: String(e) });
        return null;
      }
    });
    let outcomes: (ResultOutcome | null)[];
    // the review's F3: the dead letters' windows as they were, put back if the batch does not commit (counted on commit only)
    const windows = new Map([...this.deadWindows].map(([k, v]) => [k, { ...v }]));
    const dead: { hostId: string; kept: 'body' | 'bounded' }[] = [];
    this.pendingDead = dead;
    let committed = true;
    try {
      outcomes = this.o.batch ? this.o.batch(judge) : judge();
    } catch (e) {
      // the batch not committed: nothing of it is durable -- each link closed, each host resends at its next welcome
      this.o.log?.({ level: 'error', msg: 'a batch of host results not committed: none acked', results: items.length, error: String(e) });
      outcomes = items.map(() => null);
      this.deadWindows.clear();
      for (const [k, v] of windows) this.deadWindows.set(k, v);
      committed = false;
    } finally {
      this.pendingDead = null;
    }
    // SA-46b: counted on commit only -- each result's outcome by its host (null: unacked), the batch's dead letters
    if (committed) this.tally(items.map((it, i) => [it.hostId, outcomes[i] ?? null] as const), dead);
    items.forEach((it, i) => it.done(outcomes[i] ?? null));
    if (this.waiting.length > 0) this.nextBatch();
  }

  /** The link's own call (no batch: a test's, or central without one): judged, its writes their own transactions, counted at once. */
  roundResult(hostId: string, m: RoundResultIn): ResultOutcome | null {
    const dead: { hostId: string; kept: 'body' | 'bounded' }[] = [];
    this.pendingDead = dead;
    let out: ResultOutcome | null;
    try { out = this.judge(hostId, m); } finally { this.pendingDead = null; }
    this.tally([[hostId, out]], dead);
    return out;
  }

  /**
   * LATER 3425 (HS-008): a result whose game's history could not be read. Where the game's own saved row is what does not
   * read, waiting mends nothing -- the host would send it at every welcome and lose its link each time -- so it goes to the
   * dead letters and is answered (no seen row: it would be written in that same row). Any other failure: not taken, as before;
   * nor past the host's bound of dead letters, where no text would be kept: the host keeps it and sends it again.
   */
  private unread(hostId: string, block: HostBlock, game: number): ResultOutcome | null {
    let row = false;
    try { row = this.o.games.splitRowUnread?.(game) === true; } catch { /* the store's own failure: not durable */ }
    const w = this.deadWindows.get(hostId), full = w !== undefined && (this.o.now ?? Date.now)() - w.start < DEAD_LETTER_WINDOW_MS
      && w.count >= (this.o.deadLettersPerHour ?? HOST_DEAD_LETTERS_PER_HOUR_ADAPTATION);
    return row && !full ? this.refuse(`the saved row of game ${game} does not read`, hostId, block, null) : null;
  }

  /** SA-46b: one result judged (the body `roundResult` was), its dead letters held in `pendingDead` for the caller to count. */
  private judge(hostId: string, m: RoundResultIn): ResultOutcome | null {
    const block: HostBlock = { hostId, sig: m.sig, raw: m.raw };
    const key = this.o.directory.verifyKey(hostId);
    let good = false;
    try { good = key !== null && verify(null, resultSignatureInput(hostId, m.raw), key, Buffer.from(m.sig, 'base64url')); } catch { good = false; }
    if (!good) return this.refuse('bad signature', hostId, block, null);
    // CHT-2: a community host's results count nothing, whatever the report says. Dead-lettered, ladder and stats untouched.
    // CMV-1: nor any host not trusted -- the reason its tier's word (`community`, `modded`; a tier not known, `tier unknown`)
    const tier = this.o.directory.tierOf(hostId);
    if (tier !== 'trusted') return this.refuse(tier === 'unknown' ? 'tier unknown' : tier, hostId, block, null);
    // SA-8c: a refusal for a game placed on this host holds it for the operator's resend (the envelope's game: the report
    // did not read; the store holds only a game placed on this host)
    const digest = resultSigDigest(m.sig);
    const resend = m.resend === true;
    const report = (this.o.read ?? readHostReport)(m.raw);
    if (!report) return this.refuse('an unreadable report', hostId, block, null, { game: m.game, unread: digest });
    // the review's F1: a mismatched envelope holds nothing (the host's own fault; and its bytes must unlock nothing)
    if (!envelopeIsReport(m, report)) return this.refuse('the envelope does not match its signed report', hostId, block, null);
    const seenKey: HostResultKey = { hostId, game: report.game, serial: report.match.serial, startedAt: report.match.startedAt, key: report.key };
    const seen = this.o.results.seen(seenKey);
    if (seen === null) return this.unread(hostId, block, report.game);
    // the review's F4: a plain send of a seen key answered before the game's row is read (a failed read drops no `seen`)
    if (seen && !resend) {
      this.o.log?.({ level: 'info', msg: 'a host result seen before: acked, not taken again', hostId, game: seenKey.game, key: seenKey.key });
      return 'seen';
    }
    // SA-8b: central's facts -- where and when, those players, the sequence, the round's length -- then central's figures
    let row: SplitGame | null;
    try { row = this.o.games.splitGame(report.game); } catch (e) {
      this.o.log?.({ level: 'error', msg: 'a placed game\'s history not read: nothing taken', hostId, game: report.game, error: String(e) });
      return this.unread(hostId, block, report.game);
    }
    // SA-8c: the operator's resend -- judged again only while its game is held, a refused key only with its own bytes and
    // (the review's F2) left out of its match's refused keys in memory only, its row untouched until it is counted
    let except: HostResultKey | null = null;
    let release = false;
    if (resend) {
      // the gap's predecessor of this key: round N-1 for round N, and for the match result its last round's before
      const r = report.result;
      const before = r.kind === 'round' ? r.round - 1 : r.roundsPlayed - 1;
      const gate = this.resendGate(hostId, seenKey, seen, row, digest, block, before >= 1 ? before : null);
      if (gate === null || typeof gate === 'string') return gate;
      except = gate.judge;
      release = gate.release;
    }
    if ((report.result.seats as readonly { account: number }[]).some((s) => isGuestId(s.account))) {
      // OT.R55 (FG-28's guard, as the worker's `submit`): refused whole, no line names a guest. P3's review F3: in its
      // place in the sequence -- before it, retried; out of order, refused (its key noted); else consumed (its facts kept,
      // no account), so the rounds after it count
      this.o.log?.({ level: 'warn', msg: 'a host result names a guest: not taken', hostId, game: seenKey.game });
      // the re-check: where and when first -- a game not placed on this host, or past its window, is refused, never consumed
      const where = this.whereRefusal(hostId, row, resend);
      if (where) return this.refuse(where, hostId, null, null);
      const order = sequenceRefusal(this.accepted(hostId, report.game, row), report.result, this.refusedIn(hostId, row, report.game, except));
      if (order?.gap) return this.retry(hostId, seenKey, row, digest);
      if (order) return this.refuse(order.why, hostId, null, seenKey);
      return this.o.results.consumeGuest(seenKey, report.result) ? 'refused' : null;
    }
    // P4's re-check N1: where and when first -- a game not placed on this host, or past its window, refused with no key
    // noted (no row for a game id a host names), its dead line within the bound
    const where = this.whereRefusal(hostId, row, resend);
    if (where) return this.refuse(where, hostId, block, null);
    const facts = this.facts(hostId, report, row, resend, except);
    if ('retry' in facts) {
      this.o.log?.({ level: 'info', msg: 'a host result before its predecessor: retry', hostId, game: report.game, key: report.key, why: facts.retry });
      return this.retry(hostId, seenKey, row, digest);
    }
    // P4's review M1: a facts-check refusal notes its key (reason `refused`, no account named) -- its match ends there
    if ('refused' in facts) return this.refuse(facts.refused, hostId, block, seenKey, { game: report.game });
    this.tellDifferences(hostId, report, facts.game);
    if (!this.o.results.submit(report.result, facts.game, block)) return null;
    // A count not whole was dropped, the result taken: said once for the report -- no account, no value
    if (report.dropped) {
      this.o.log?.({ level: 'warn', msg: 'a host result\'s counts not whole: dropped, the result taken', hostId, game: report.game, match: { ...report.match }, key: report.key, members: report.dropped });
    }
    // the re-check's finding 1: every key a resend counted is recovered (a retried key behind it may follow); the review's
    // F3: a resend counted after a refusal releases the rounds set aside behind it in its match
    if (resend) this.mark(hostId, report.game, { recovered: { serial: seenKey.serial, startedAt: seenKey.startedAt, key: seenKey.key } });
    if (release) this.mark(hostId, report.game, { released: { serial: seenKey.serial, startedAt: seenKey.startedAt, key: seenKey.key } });
    return 'counted';
  }

  /**
   * SA-8c (the review's F3): a `retry` answered -- recorded, with the bytes' digest, on the game's hold when it is held,
   * so the operator's resend of that key (set aside past its retries) is taken; else nothing written.
   */
  private retry(hostId: string, key: HostResultKey, row: SplitGame | null, digest: string): ResultOutcome {
    if (row?.resend) this.mark(hostId, key.game, { retried: { serial: key.serial, startedAt: key.startedAt, key: key.key, digest } });
    return 'retry';
  }

  /** SA-8c: a mark on a held game's hold (`ServiceStore.noteResendHold`); a failure logged (that key's resend then refused). */
  private mark(hostId: string, game: number, m: Parameters<ServiceStore['noteResendHold']>[2]): void {
    try {
      if (this.o.games.noteResendHold && !this.o.games.noteResendHold(game, hostId, m)) {
        this.o.log?.({ level: 'warn', msg: 'a resend hold\'s mark not kept (no hold, or past its bound)', hostId, game });
      }
    } catch (e) {
      this.o.log?.({ level: 'error', msg: 'a resend hold\'s mark not written', hostId, game, error: String(e) });
    }
  }

  /**
   * SA-8c: the operator's resend, before it is judged: refused while its game is not held for a resend (on this host);
   * `seen` for a key central counted, or a guest's (FG-28: it stays refused); a key refused at the facts check only with
   * the bytes central refused (their digest on its row), judged with that key left out of the refused keys (`judge` the
   * key; its row is never touched here, the review's F2); a key with no row judged as it comes (`judge: null`).
   */
  private resendGate(hostId: string, key: HostResultKey, seen: boolean, row: SplitGame | null, digest: string, block: HostBlock, before: number | null):
    ResultOutcome | null | { judge: HostResultKey | null; release: boolean } {
    // a key central decided -- counted (its row, or its line still journaled), or a guest's -- is answered as before, held or not
    const mine = row?.seen.find((x) => x.key.hostId === hostId && x.key.serial === key.serial && x.key.startedAt === key.startedAt && x.key.key === key.key) ?? null;
    if ((seen && !mine) || (mine && (mine.seen.outcome === 'journaled' || mine.seen.reason !== 'refused'))) {
      this.o.log?.({ level: 'info', msg: 'a host result\'s resend seen before: acked, not taken again', hostId, game: key.game, key: key.key });
      return 'seen';
    }
    const held = row?.resend ?? null;
    if (!row || !held || row.placement?.hostId !== hostId) return this.refuse('a resend for a game with no held refusal', hostId, block, null);
    if (!mine) {
      // the review's F3: a key with no row only as central saw it -- the bytes it could not read, the bytes it asked to
      // retry for that key, or a round following, in its match, a refused key whose resend was counted
      if (held.unread[digest] !== undefined) return { judge: null, release: false };   // its successors were retried, not refused
      // the re-check's finding 1: a retried key only behind a predecessor a resend counted
      if (held.retried[`${key.serial} ${key.startedAt} ${key.key}`] === digest && before !== null
        && (held.recovered[`${key.serial} ${key.startedAt}`] ?? []).includes(before)) return { judge: null, release: false };
      const follows = (k: number | 'end', before: number | 'end'): boolean => (before === 'end' ? k !== 'end' : (k === 'end' || k > before));
      if ((held.released[`${key.serial} ${key.startedAt}`] ?? []).some((b) => follows(key.key, b))) return { judge: null, release: false };
      return this.refuse('a resend of a result central never refused nor asked to retry', hostId, block, null);
    }
    // the review's F1: only the key's own refused bytes (their digest on its row) -- never another refusal's
    if (mine.seen.sig !== digest) return this.refuse('a resend not of the bytes central refused', hostId, block, null);
    this.o.log?.({ level: 'warn', msg: 'a refused host result resent by its operator: judged again', hostId, game: key.game, key: key.key });
    return { judge: key, release: true };
  }

  /** SA-8b: the checks of SA.R23 (2)-(3) in order, and the game the worker takes -- central's figures -- or the first refusal. */
  /** P4's review M1: the keys of this host's results of the game a facts check refused (each ends its match). */
  /**
   * SA-8c (the review's F2): `except`, a resent key judged again, left out in memory only; and a key the worker holds
   * journaled (`pendingHost`: its seen row still owed) is no refused key, whatever its row still reads.
   */
  private refusedIn(hostId: string, row: SplitGame | null, game?: number, except: HostResultKey | null = null): HostResultKey[] {
    const same = (a: HostResultKey, b: HostResultKey): boolean => a.hostId === b.hostId && a.serial === b.serial && a.startedAt === b.startedAt && a.key === b.key;
    const pending = game === undefined ? [] : this.o.results.pendingHost(game).map((x) => x.key);
    return (row?.seen ?? []).filter((x) => x.key.hostId === hostId && x.seen.outcome === 'refused' && x.seen.reason === 'refused')
      .map((x) => x.key).filter((k) => !(except && same(k, except)) && !pending.some((p) => same(k, p)));
  }

  /**
   * SA.R23 (3)'s where and when: placed on this host by the history, not ended for its host gone nor past the window.
   * SA-8c: an operator's resend for a held game is past no window (the hold's `RESULTS_RESEND_KEEP_MS_ADAPTATION` bounds it).
   * SA-44: a game ended for its host restarted has the normal close's window; which of its rounds count is `timeRefusal`'s.
   */
  private whereRefusal(hostId: string, row: SplitGame | null, resend = false): string | null {
    const placed = row?.placement ?? null;
    if (!row || !placed || placed.hostId !== hostId) return 'not placed on this host';
    if (placed.endedAt !== undefined) {
      if (placed.endReason === 'host gone') return 'its game ended for its host gone: a late result not counted';
      if (resend && row.resend) return null;
      if ((this.o.now ?? Date.now)() - placed.endedAt > RESULTS_ACCEPT_MS) return 'past RESULTS_ACCEPT_MS after its game\'s close';
    }
    return null;
  }

  /**
   * The host's results of the game central has taken, for the sequence: those journaled (their facts), those still in
   * the worker's journal, and (P3's review F3) the rounds refused for a guest's seat, consumed. SA-33: each key once -- a
   * line journaled has its seen row from its submit and stays in the worker's queue until applied, so a queued key whose
   * row is read already is not taken again (the sequence read the larger of the two; the play time sums them).
   */
  private accepted(hostId: string, game: number, row: SplitGame | null): { key: HostResultKey; facts: HostResultFacts }[] {
    const text = (k: HostResultKey): string => `${k.serial} ${k.startedAt} ${k.key}`;
    const seen = (row?.seen ?? []).filter((x) => x.key.hostId === hostId && x.seen.facts && (x.seen.outcome === 'journaled' || x.seen.reason === 'guest'))
      .map((x) => ({ key: x.key, facts: x.seen.facts! }));
    const have = new Set(seen.map((x) => text(x.key)));
    return [...seen, ...this.o.results.pendingHost(game).filter((x) => x.key.hostId === hostId && !have.has(text(x.key)))];
  }

  private facts(hostId: string, report: HostReport, row: SplitGame | null, resend = false, except: HostResultKey | null = null): { game: ResultGame } | { refused: string } | { retry: string } {
    const r = report.result;
    const where = this.whereRefusal(hostId, row, resend);
    if (where) return { refused: where };
    const placed = row!.placement!;
    const held = row!.held;
    if ((r.seats as readonly { account: number }[]).some((s) => held[String(s.account)] === undefined)) return { refused: 'an account never held in this game on this host' };
    // P3's review F4: a seat on a side is a player's -- held as one there, even a ghost or one joined in progress (whom
    // the start lists' containment below excepts)
    if ((r.seats as readonly { account: number; side: string | null }[]).some((s) => s.side !== null && held[String(s.account)] !== 0)) {
      return { refused: 'a seat on a side not held as a player in this game' };
    }
    const starts = report.starts;
    if (!starts || (r.kind === 'round' && !starts.round)) return { refused: 'no account lists at the start' };
    const lists = [starts.match, ...(starts.round ? [starts.round] : [])];
    for (const l of lists) {
      if (new Set([...l.seal, ...l.terrorist]).size !== l.seal.length + l.terrorist.length) return { refused: 'an account twice in the start lists' };
    }
    for (const l of lists) {
      if ([...l.seal, ...l.terrorist].some((a) => held[String(a)] !== 0)) return { refused: 'an account at the start not held as a player in this game' };
    }
    // each list holds the result's own seats: a round's seat on its side at the round's start (a ghost -- seated after it,
    // `room.ts` `ghostOf` -- excepted), and every seat there since the match's start (not joined in progress) at the match's.
    // A respawn round's seat joined in progress is excepted from the round's list as a ghost is (product track, central's
    // own check): `ghostOf` is classic's only, so a respawn joiner plays at once, not a ghost, and is in no list taken at
    // the round's start. Held as a player above, and every other line here, still bind it.
    const atMatch = new Set([...starts.match.seal, ...starts.match.terrorist]);
    if (r.kind === 'round') {
      for (const s of r.seats) {
        const lateRespawn = r.respawn && s.joinedInProgress;
        if (s.side && !s.ghost && !lateRespawn && !starts.round![s.side].includes(s.account)) return { refused: 'a seat not in its side\'s list at the round\'s start' };
        if (s.side && !s.joinedInProgress && !atMatch.has(s.account)) return { refused: 'a seat at the match\'s start not in its list' };
      }
    } else {
      for (const s of r.seats) if (!s.joinedInProgress && !atMatch.has(s.account)) return { refused: 'a seat at the match\'s start not in its list' };
    }
    const accepted = this.accepted(hostId, report.game, row);
    const order = sequenceRefusal(accepted, r, this.refusedIn(hostId, row, report.game, except));
    // P3's review F3: only a gap -- an earlier round not journaled yet -- is retried; any other break of the sequence is dead
    if (order) return order.gap ? { retry: order.why } : { refused: order.why };
    if (r.kind === 'round') {
      const ms = report.info.roundMs;
      if (ms === undefined) return { refused: 'a round with no length' };
      if (!r.emptied && ms < RESULT_ROUND_MIN_MS) return { refused: `a round of ${ms} ms, under ${RESULT_ROUND_MIN_MS}` };
      const most = placed.roundSeconds * 1000 + RESULT_ROUND_POST_CLOCK_MS;
      if (ms > most) return { refused: `a round of ${ms} ms, over ${most}` };
    } else {
      // SA-52 (the review's second high): the match's seats bounded by its rounds -- the sequence above held it between
      // its round R-1 and round R, so its accepted rounds are 1..R-1; the review's fold 1: a round with no length kept (a
      // guest's, consumed, `hostResultFactsOf` without the game) at its most, the generous side
      const roundMost = placed.roundSeconds * 1000 + RESULT_ROUND_POST_CLOCK_MS;
      let earlier = 0;
      for (const a of accepted) {
        if (a.key.key !== 'end' && a.key.serial === r.match.serial && a.key.startedAt === r.match.startedAt) earlier += a.facts.roundMs ?? roundMost;
      }
      const players = Object.values(held).filter((h) => h === 0).length;
      const bound = matchSeatRefusal(r, players, earlier, placed.roundSeconds);
      if (bound) return { refused: bound };
    }
    // SA-33 (the release review's B2), SA-44: for time, not order alone
    const late = this.timeRefusal(report, placed, accepted);
    if (late) return { refused: late };
    // BOTS-LAND (H315's defence in depth): a match its host reported CPUs in (`SplitGame.bots`, `Placement`'s `noteBots`)
    if (row!.bots?.includes(r.match.serial)) return { refused: HOST_RESULT_BOTS_REFUSAL };
    // central's figures (SA.R23 (2)): the password the record's; the players and sides at the start counted from the lists.
    // The signed raw of every result counted is kept (SA.R5's audit trail).
    // OT.R85 (LATER 1573; the owner's rule, product track): the humans counted are the greater of round 1's start (the
    // start lists) and its end (round 1's own seats on a side, each checked above held as a player) -- for round 1's own
    // result its seats, for every later result of its match round 1's accepted figure (`HostResultFacts.humans`); a
    // round 1 with none (a guest's, consumed; an older build's row) or not accepted falls back to the start lists
    const info = report.info;
    const atStart = starts.match.seal.length + starts.match.terrorist.length;
    const atRound1End = r.kind === 'round' && r.round === 1 ? humansOnSides(r)
      : accepted.find((a) => a.key.key === 1 && a.key.serial === r.match.serial && a.key.startedAt === r.match.startedAt)?.facts.humans ?? null;
    const game: ResultGame = {
      playersAtStart: humansCounted(atStart, atRound1End), password: passwordFlagOf(placed),
      ...(info.roundMs !== undefined ? { roundMs: info.roundMs } : {}),
      ...(info.roundKills !== undefined ? { roundKills: info.roundKills } : {}),
      ...(r.kind === 'round' ? { sidesAtStart: { seal: starts.round!.seal.length, terrorist: starts.round!.terrorist.length } } : {}),
      ...(info.signals !== undefined ? { signals: info.signals } : {}),
    };
    return { game };
  }

  /**
   * SA-33 RESULT-TIME (the release review's B2): a result is held to its game's time as well as to its order. Why a result is
   * refused for time, or null, `skew` SA-23's bound on a host's clock (`HOST_CLOCK_SKEW_MAX_MS`: its `startedAt` is the
   * host's clock, `room.ts`'s `matchStartedAt`): its match started before `placedAt - skew` or after `now + skew`; or
   * the game's play time -- its accepted rounds' `roundMs` (`HostResultFacts.roundMs`, a row without it counted 0), this
   * one's included, across its matches -- past `now - placedAt + skew`, the rounds of one game played one after another;
   * the review's findings 1-2: an ended game's `now` is its end -- its close (`endedAt`), or for a host restarted its
   * link's loss (`lostAt`).
   * 
   * SA-44 RESTART-RESULTS (SA-18's cut case 2a; SA-8b's Q2 amended by the seat): a game ended for its host restarted
   * counts only a result whose round ended before its host was lost (`SplitPlacement.lostAt`: its link's loss, or its
   * first hello after central's own restart), the end bounded as
   * the play time is -- its match's start plus its accepted rounds' `roundMs`, this one's included -- within the skew of
   * the loss; one with no time of the loss counts none. (A match result adds no length: its match's last round's end.)
   */
  private timeRefusal(report: HostReport, placed: SplitPlacement, accepted: readonly { key: HostResultKey; facts: HostResultFacts }[]): string | null {
    const now = (this.o.now ?? Date.now)();
    const skew = HOST_CLOCK_SKEW_MAX_MS;
    const { serial, startedAt } = report.match;
    if (startedAt < placed.placedAt - skew) return 'a match started before its game was placed';
    if (startedAt > now + skew) return 'a match started after central\'s clock';
    // SA-52: each round at least `EMPTIED_ROUND_FLOOR_MS_ADAPTATION` in the game's play time (binding the emptied rounds
    // only: any other is 15 s or more); a match's end for SA-44 by its lengths as reported (the generous side of the loss)
    const atLeast = (ms: number): number => Math.max(ms, EMPTIED_ROUND_FLOOR_MS_ADAPTATION);
    const own = report.result.kind === 'round' ? report.info.roundMs ?? 0 : 0;
    let played = report.result.kind === 'round' ? atLeast(own) : 0, inMatch = own;
    for (const a of accepted) {
      if (a.key.key === 'end') continue;
      const ms = a.facts.roundMs ?? 0;
      played += a.facts.roundMs === undefined ? 0 : atLeast(ms);
      if (a.key.serial === serial && a.key.startedAt === startedAt) inMatch += ms;
    }
    const restarted = placed.endReason === 'host restarted';
    if (restarted) {
      if (placed.lostAt === undefined) return 'its game ended for its host restarted with no time of the link\'s loss';
      const ended = startedAt + inMatch;
      if (ended > placed.lostAt + skew) return `a round ended after its host was lost: ${ended - placed.lostAt} ms after it`;
    }
    // the review's findings 1-2: an ended game's play time ends with it -- at its close, or at its host's link's loss -- so
    // an operator's resend hours later (`RESULTS_RESEND_KEEP_MS_ADAPTATION`) finds no more time, and after a loss a later
    // match back-dated to the placement finds none past the loss
    const until = restarted ? placed.lostAt! : placed.endedAt;
    const ended = until !== undefined && until < now;
    const since = (ended ? until : now) - placed.placedAt;
    const span = !ended ? 'since its placement' : restarted ? 'from its placement to its host\'s link\'s loss' : 'from its placement to its close';
    if (played > since + skew) return `the game's rounds ${played} ms, past the ${since} ms ${span}`;
    return null;
  }

  /** SA-8b: the host's own figures logged where they differ from central's (never used). */
  private tellDifferences(hostId: string, report: HostReport, game: ResultGame): void {
    const host = report.info;
    const sidesDiffer = (host.sidesAtStart?.seal ?? null) !== (game.sidesAtStart?.seal ?? null) || (host.sidesAtStart?.terrorist ?? null) !== (game.sidesAtStart?.terrorist ?? null);
    if (host.playersAtStart === game.playersAtStart && host.password === game.password && !sidesDiffer) return;
    this.o.log?.({
      level: 'warn', msg: 'a host\'s figures differ from central\'s: central\'s used', hostId, game: report.game, key: report.key,
      host: { playersAtStart: host.playersAtStart, password: host.password, ...(host.sidesAtStart ? { sidesAtStart: host.sidesAtStart } : {}) },
      central: { playersAtStart: game.playersAtStart, password: game.password, ...(game.sidesAtStart ? { sidesAtStart: game.sidesAtStart } : {}) },
    });
  }

  /**
   * A refusal: its dead line (with `block`; none for a guest's, OT.R55) and, with `key` -- given only once the result's
   * game is placed on this host inside its window (P4's re-check N1) -- its seen row, one row of one game. F5: past the
   * host's bound in this window no body is kept (no dead line), the window logged once; SA-8e: but the key's minimal row
   * is (refused, its digest, marked bounded with its reason; a key already refused keeps its row; at most
   * `SPLIT_BOUNDED_ROWS_MAX_ADAPTATION` a game), and the hold below. SA-8c: with `hold`, the game held for the operator's
   * resend (`holdForResend`: only a game placed on this host; at most `SPLIT_RESEND_UNREAD_MAX_ADAPTATION` unread
   * digests), a failed hold logged (the refusal stands; its resend is then refused).
   */
  private refuse(why: string, hostId: string, block: HostBlock | null, key: HostResultKey | null, hold?: { game: number; unread?: string }): ResultOutcome | null {
    const now = (this.o.now ?? Date.now)();
    let w = this.deadWindows.get(hostId);
    if (!w || now - w.start >= DEAD_LETTER_WINDOW_MS) this.deadWindows.set(hostId, (w = { start: now, count: 0, told: false }));
    const pastBound = w.count >= (this.o.deadLettersPerHour ?? HOST_DEAD_LETTERS_PER_HOUR_ADAPTATION);
    if (pastBound) {
      if (!w.told) {
        w.told = true;
        this.o.log?.({ level: 'error', msg: 'a host\'s dead letters past the hour\'s bound: refused with no body (a bounded row only)', hostId, why });
      }
    } else {
      w.count++;
    }
    // SA-8c (the review's F1): a key's refused row keeps the digest of the bytes refused. SA-8e (the mid-lane review's
    // 3.3): past the bound no body is kept, but the key's minimal row is (bounded, with its reason), and the game's hold,
    // so an operator's resend is judged as any refused key's -- the rows capped a game (SPLIT_BOUNDED_ROWS_MAX_ADAPTATION)
    if (!this.o.results.deadHost(why, block, key, key && block ? resultSigDigest(block.sig) : undefined, pastBound)) {
      // the SA-11c review's finding 4: not durable (unacked, the host resends) -- its place in the bound given back
      if (!pastBound) w.count--;
      return null;
    }
    // SA-46b: a dead letter (a host block: none for a guest's, OT.R55) -- its body kept, or past the bound its row only
    if (block) this.deadLettered(hostId, pastBound ? 'bounded' : 'body');
    if (hold && this.o.games.holdForResend) {
      try { this.o.games.holdForResend(hold.game, hostId, now, hold.unread); } catch (e) {
        this.o.log?.({ level: 'error', msg: 'a refused host result\'s game not held for a resend', hostId, game: hold.game, error: String(e) });
      }
    }
    return 'refused';
  }

  /** SA-46b: a dead letter held for the judging's commit (`pendingDead`), or counted at once outside one. */
  private deadLettered(hostId: string, kept: 'body' | 'bounded'): void {
    if (this.pendingDead) this.pendingDead.push({ hostId, kept });
    else this.o.counters?.deadLetter(hostId, kept);
  }

  /** SA-46b: committed outcomes and dead letters counted. */
  private tally(outcomes: readonly (readonly [string, ResultOutcome | null])[], dead: readonly { hostId: string; kept: 'body' | 'bounded' }[]): void {
    const c = this.o.counters;
    if (!c) return;
    for (const [hostId, o] of outcomes) c.result(hostId, o);
    for (const d of dead) c.deadLetter(d.hostId, d.kept);
  }
}

/**
 * A placed game's password flag (`SplitPlacement.password`, a boolean), exactly as stored. Read through a call for
 * the shipped bundle's sake only (a release-tooling adaptation, product track; nothing it does changes).
 */
function passwordFlagOf(placement: SplitPlacement): boolean {
  return placement.password;
}

/**
 * SA-8b (SA.R23 (3)): why a result is out of its game's sequence on this host, or null. `accepted` are the host's results
 * of the game central journaled (their keys and facts). In a match: rounds one after another from 1; the wins never
 * fall; a decided round's winner one more and the other side none (`room.ts` counts the win at its decision); a draw
 * moves none; an emptied round's winner one more or none (`reportEmptied`, `reportNotBegun`: the wins as they stand; until
 * 2026-12-22 a decided round could be the emptied one, its win counted); the match result between round N-1 and round N (the room hands `[final, round]`,
 * `handOverOf`), its wins at most one past round N-1's, and round N then its wins exactly; nothing after round N. A
 * result of a match older than the game's latest is refused. P3's review F3: `gap` marks the one break that time can
 * mend -- a round (or the match result) ahead of a round not journaled yet -- answered `retry`; every other break is
 * dead. `accepted` holds the journaled results and the guest-consumed rounds.
 */
export function sequenceRefusal(
  accepted: readonly { key: HostResultKey; facts: HostResultFacts }[], r: HandOver, refused: readonly HostResultKey[] = [],
): { why: string; gap: boolean } | null {
  // P4's review M1 (the strict reading the seat accepted): a refused round ends its match -- every later round of it, and
  // its match result, refused (never retried: its predecessor will not be journaled)
  const m = r.match;
  const ended = refused.filter((k) => k.serial === m.serial && k.startedAt === m.startedAt);
  if (ended.some((k) => k.key === 'end' || r.kind === 'match' || (r.kind === 'round' && (k.key as number) < r.round))) {
    return { why: 'a result after a refused round of its match', gap: false };
  }
  const why = sequenceWhy(accepted, r);
  return why === null ? null : { why: why.why, gap: why.gap };
}

function sequenceWhy(accepted: readonly { key: HostResultKey; facts: HostResultFacts }[], r: HandOver): { why: string; gap: boolean } | null {
  const no = (w: string): { why: string; gap: boolean } => ({ why: w, gap: false });
  const m = r.match;
  let latest: { serial: number; startedAt: number } | null = null;
  for (const a of accepted) {
    if (!latest || a.key.serial > latest.serial || (a.key.serial === latest.serial && a.key.startedAt > latest.startedAt)) latest = { serial: a.key.serial, startedAt: a.key.startedAt };
  }
  const same = latest !== null && latest.serial === m.serial && latest.startedAt === m.startedAt;
  if (latest && !same && m.serial <= latest.serial) return no('a match older than the game\'s latest');
  let last = 0;
  let wins = { seal: 0, terrorist: 0 };
  let end: HostResultFacts | null = null;
  let emptied = false;
  if (same) {
    for (const a of accepted) {
      if (a.key.serial !== m.serial || a.key.startedAt !== m.startedAt) continue;
      if (a.key.key === 'end') end = a.facts;
      else {
        if (a.facts.emptied) emptied = true;
        if (a.key.key > last) { last = a.key.key; wins = { seal: a.facts.seal, terrorist: a.facts.terrorist }; }
      }
    }
  }
  // SA-52: an emptied round ends its match (`Room.reportEmptied`, then `abandon`; `handOverOf` hands it alone): nothing of
  // its match after it, and never after its match result
  if (emptied) return no(r.kind === 'match' ? 'the match result after the emptied round of its match' : `round ${r.round} after the emptied round of its match`);
  if (end && r.kind === 'round' && r.emptied) return no('an emptied round after its match result');
  const sealUp = r.sealRoundWins - wins.seal, terroristUp = r.terroristRoundWins - wins.terrorist;
  const between = `the match result not between round ${r.roundsPlayed - 1} and round ${r.roundsPlayed}`;
  if (r.kind === 'match') {
    if (end) return no('a second match result');
    if (r.roundsPlayed > last + 1) return { why: between, gap: true };          // round N-1 not journaled yet: retried
    if (r.roundsPlayed !== last + 1) return no(between);
    if (sealUp < 0 || terroristUp < 0) return no('the round wins fell');
    if (sealUp + terroristUp > 1) return no('the round wins rose by more than one');
    return null;
  }
  if (end && r.round > end.roundsPlayed) return no(`round ${r.round} after the match's last`);
  if (r.round > last + 1) return { why: `round ${r.round} after round ${last}`, gap: true };   // a round before it not journaled yet
  if (r.round !== last + 1) return no(`round ${r.round} after round ${last}`);
  if (end && (r.sealRoundWins !== end.seal || r.terroristRoundWins !== end.terrorist)) return no('the last round not the match result\'s');
  if (sealUp < 0 || terroristUp < 0) return no('the round wins fell');
  if (r.winner === null) return sealUp === 0 && terroristUp === 0 ? null : no('a draw that moved the round wins');
  const mine = r.winner === 'seal' ? sealUp : terroristUp, theirs = r.winner === 'seal' ? terroristUp : sealUp;
  if (theirs !== 0 || !(mine === 1 || (r.emptied && mine === 0))) return no('the winner\'s round wins did not rise by one');
  return null;
}

/** Whether the envelope is its signed report's: the game, the match and the key, and the result's own room and match. */
function envelopeIsReport(m: RoundResultIn, r: HostReport): boolean {
  const own: MatchId = r.result.match;
  return m.game === r.game && m.match.serial === r.match.serial && m.match.startedAt === r.match.startedAt && m.key === r.key
    && own.room === r.game && own.serial === r.match.serial && own.startedAt === r.match.startedAt
    && r.key === (r.result.kind === 'round' ? r.result.round : 'end');
}

// ---- the strict reader ----
//
// The review's F1 (SA-8a's fold): every bound below is the producer's own, read where the match process makes the value
// -- `match/src/room.ts` (`Room.handOverOf`, `ratingSeat`, `matchSeat`, `matchSeats`, `roundReport`, `dropped`),
// `match/src/stats/roomResults.ts` (`roundResultOf`), `match/src/stats/signalsOf.ts` and `match/src/game.ts`
// (`noteResults`) -- never one narrower than what they produce. Where a producer sets no bound, the reader takes any safe
// integer of the value's sign (the link's message bound, `CONTROL_MAX_MESSAGE_BYTES`, bounds the whole).

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (n: unknown, min: number, max: number): n is number => Number.isSafeInteger(n) && (n as number) >= min && (n as number) <= max;
/** A count the room keeps by `++` / `+=` of non-negatives (its counters, `playedMs` by `Math.round` of ticks): a safe integer >= 0. */
const isCount = (n: unknown, max = Number.MAX_SAFE_INTEGER): n is number => isInt(n, 0, max);
const isId = (n: unknown): n is number => isInt(n, 1, Number.MAX_SAFE_INTEGER);
/** Any safe integer: a score (`p.score`, the room's +/- per event, never clamped, `room.ts` `ratingSeat` / `matchSeat`). */
const isSigned = (n: unknown): n is number => Number.isSafeInteger(n);
const isBool = (b: unknown): b is boolean => typeof b === 'boolean';
const isSide = (s: unknown): s is Side => s === 'seal' || s === 'terrorist';
const isWinner = (s: unknown): s is Side | null => s === null || isSide(s);
/**
 * A round's number (`Room.round`, from 1): no cap -- tiebreakers go past the GameStats byte (`viewer/src/net/rules.ts`
 * `isMatchOver`: a round at or past the most with the wins unequal), so any safe integer from 1.
 */
const isRound = (n: unknown): n is number => isId(n);
/** A side's round wins (`Room.wins`, `++` at each decided round): a count. */
const isWins = (n: unknown): n is number => isCount(n);

function readMatchId(x: unknown): MatchId | null {
  // `handOverOf`: the room the game's id, the serial `++` from 1 at each match, the start the room's clock in ms (`opts.now()`)
  if (!isObject(x) || !isId(x.room) || !isId(x.serial) || !isCount(x.startedAt)) return null;
  return { room: x.room, serial: x.serial, startedAt: x.startedAt };
}

/** A record of values by key (`keyOk`), at most `max` keys; copied. */
function readRecord(x: unknown, keyOk: (k: string) => boolean, valueOk: (v: unknown) => v is number, max: number): Record<string, number> | null {
  if (!isObject(x)) return null;
  const entries = Object.entries(x);
  if (entries.length > max) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of entries) {
    if (!keyOk(k) || !valueOk(v)) return null;
    out[k] = v;
  }
  return out;
}

/**
 * An account's id: a stored account's from 1, or a guest's, negative (`guestId.ts`, OT.R55) -- read as valid here so the
 * intake's guest branch refuses it with no line naming it (the review's F2); never 0.
 */
const isAccount = (n: unknown): n is number => Number.isSafeInteger(n) && n !== 0;
/** An account's id as a record's key: `String(account)` (`game.ts` `noteResults`, `signalsOf`), a guest's with its sign. */
const ACCOUNT_KEY = /^-?[1-9][0-9]{0,15}$/;
const isAccountKey = (k: string): boolean => ACCOUNT_KEY.test(k) && Number.isSafeInteger(Number(k));

/**
 * LATER 1781 (b), the fresh Fable review's F2: a seat's join mark agrees with its own flag -- -1 for a seat not joined in
 * progress, the rounds completed at its seating (0 or more) for one that did (`joinMarkOf`); any other pair is refused.
 */
export function joinMarkConsistent(joinedInProgress: boolean, joinMark: number): boolean {
  return joinedInProgress ? joinMark >= 0 : joinMark === -1;
}

function readRatingSeat(x: unknown): RoomRatingSeat | null {
  // `ratingSeat`: id String(account), side the player's team, score p.score, spectator false, ghost `ghostOf`; `left` only
  // under `roundResultOf`'s 'counted' branch
  if (!isObject(x) || !isAccount(x.account) || x.id !== String(x.account) || !(x.side === null || isSide(x.side)) || !isSigned(x.score)
    || !isBool(x.joinedInProgress) || !isBool(x.spectator) || !isBool(x.ghost) || !(x.left === undefined || x.left === true)) return null;
  // LATER 1781 (b): the join mark (`joinMarkOf`: -1, or the rounds completed at the seating, `Math.max(0, ...)`); absent
  // from an older host build: its match takes no ante, rated as live (`RATING_HISTORY_ABSENT_ADAPTATION`, R307)
  if (x.joinMark !== undefined && !(isInt(x.joinMark, -1, Number.MAX_SAFE_INTEGER) && joinMarkConsistent(x.joinedInProgress, x.joinMark))) return null;
  // the room's own key order (`ratingSeat`: the mark after joinedInProgress), so a result read back is the room's byte for byte
  // (SA-7a's matchProcessReplay compares the audit's text)
  return {
    id: x.id, account: x.account, side: x.side, score: x.score, joinedInProgress: x.joinedInProgress,
    ...(x.joinMark !== undefined ? { joinMark: x.joinMark } : {}), spectator: x.spectator, ghost: x.ghost,
    ...(x.left === true ? { left: true as const } : {}),
  };
}

/** The match block's fourteen counters (`MatchBlock`, `matchSeat`'s from the room's counters), each a count but the score (p.score). */
const BLOCK_KEYS: Record<keyof MatchBlock, true> = {
  headShots: true, hits: true, shots: true, kills: true, deaths: true, suicides: true, teamKills: true, escorteesKilled: true,
  escorteesBroughtOut: true, primaryObjectives: true, bonusObjectives: true, bombsDefused: true, bombsPlanted: true, score: true,
};

function readBlock(x: unknown): MatchBlock | null {
  if (!isObject(x) || Object.keys(x).length !== Object.keys(BLOCK_KEYS).length) return null;
  const out: Partial<MatchBlock> = {};
  for (const k of Object.keys(BLOCK_KEYS) as (keyof MatchBlock)[]) {
    const v = x[k];
    if (k === 'score' ? !isSigned(v) : !isCount(v)) return null;
    out[k] = v as number;
  }
  return out as MatchBlock;
}

function readMatchSeat(x: unknown): RoomMatchSeat | null {
  // `matchSeat`: playedMs `+=` Math.round of ticks; the rounds won, lost and drawn `++` (`endRound`); `stood` at a leave
  // (`noteLeaver`: the rounds played `Math.max(0, ...)`, the wins as they stood)
  if (!isObject(x) || !isAccount(x.account) || !isSide(x.side) || !isBool(x.joinedInProgress) || !isCount(x.playedMs)
    || !isCount(x.roundsWon) || !isCount(x.roundsLost) || !isCount(x.roundsDrawn)) return null;
  const block = readBlock(x.block);
  if (!block) return null;
  let stood: RoomMatchSeat['stood'];
  if (x.stood !== undefined) {
    const s = x.stood;
    if (!isObject(s) || !isCount(s.roundsPlayed) || !isWins(s.sealRoundWins) || !isWins(s.terroristRoundWins)) return null;
    stood = { roundsPlayed: s.roundsPlayed, sealRoundWins: s.sealRoundWins, terroristRoundWins: s.terroristRoundWins };
  }
  return {
    account: x.account, side: x.side, joinedInProgress: x.joinedInProgress, playedMs: x.playedMs, roundsWon: x.roundsWon,
    roundsLost: x.roundsLost, roundsDrawn: x.roundsDrawn, block, ...(stood ? { stood } : {}),
  };
}

/**
 * A result's seats: the room's players (at most `GAME_PLAYERS_MAX`, 16, `lobby.ts`), and for a match its leavers too
 * (`matchSeats`); `REPORT_SEATS_MAX` is room past both.
 */
function readSeats<T>(x: unknown, seat: (s: unknown) => T | null): T[] | null {
  if (!Array.isArray(x) || x.length > REPORT_SEATS_MAX) return null;
  const out: T[] = [];
  for (const s of x) {
    const r = seat(s);
    if (r === null) return null;
    out.push(r);
  }
  return out;
}

/** A `HandOver` read member by member (`roomResults.ts`'s two shapes); null for anything else. */
export function readHandOver(x: unknown): HandOver | null {
  if (!isObject(x)) return null;
  const match = readMatchId(x.match);
  if (!match || !isBool(x.respawn) || !isWins(x.sealRoundWins) || !isWins(x.terroristRoundWins)) return null;
  if (x.kind === 'round') {
    if (!isRound(x.round) || x.roundsPlayed !== x.round || !isBool(x.emptied) || !isWinner(x.winner)) return null;
    const seats = readSeats(x.seats, readRatingSeat);
    if (!seats) return null;
    // LATER 1781 (b): the match's end (`roundResultOf`: a boolean, never true for an emptied round); absent from an older producer
    if (!(x.matchOver === undefined || isBool(x.matchOver)) || (x.matchOver === true && x.emptied === true)) return null;
    const r: RoomRoundResult = {
      kind: 'round', match, round: x.round, respawn: x.respawn, emptied: x.emptied, roundsPlayed: x.round,
      sealRoundWins: x.sealRoundWins, terroristRoundWins: x.terroristRoundWins, winner: x.winner, seats,
      ...(x.matchOver !== undefined ? { matchOver: x.matchOver } : {}),
    };
    return r;
  }
  if (x.kind === 'match') {
    // `handOverOf`: the game type the map's (`this.map.gameType ?? 0`), the rounds played `this.round`
    if (!isCount(x.gameType) || !isRound(x.roundsPlayed)) return null;
    const seats = readSeats(x.seats, readMatchSeat);
    if (!seats) return null;
    const r: RoomMatchResult = {
      kind: 'match', match, gameType: x.gameType, respawn: x.respawn, roundsPlayed: x.roundsPlayed,
      sealRoundWins: x.sealRoundWins, terroristRoundWins: x.terroristRoundWins, seats,
    };
    return r;
  }
  return null;
}

/** An integer as a record's key (`String(n)`): a hit's part (`PART`, `viewer/src/net/damage.ts`, and -1 a shell), a burst's size. */
const INT_KEY = /^-?[0-9]{1,15}$/;
const isIntKey = (k: string): boolean => INT_KEY.test(k) && Number.isSafeInteger(Number(k));
/**
 * A refusal's tally key: `Room.dropped`'s `${kind}: ${why}` (`room.ts`), free text -- `fire: rate`, `fire: cone: <verdict>`,
 * `throw: c4 <why>`, `hostageOrder: no hostages`, ... -- some past 32 characters. Any non-empty text up to
 * `REFUSED_KEY_MAX` characters (the room's longest is a few dozen).
 */
export const REFUSED_KEY_MAX = 256;
const isRefusedKey = (k: string): boolean => k.length > 0 && k.length <= REFUSED_KEY_MAX;
/**
 * The most keys a signals record holds: the room's distinct refusal reasons (`dropped`'s ~100 call sites), its burst sizes
 * (a step's commands, `CREDIT_MAX` 60 and its jitter) and its parts (7) are each well under it.
 */
export const SIGNALS_KEYS_MAX = 1_024;

/** a number in [0, 1] (the shot-centring statistic's mean and share). */
const isUnit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** NCW-1 / NCW-6: a rewind count's key, `class:bucket` (`REWIND_CLASSES`, `REWIND_AGE_BUCKETS`): 30 keys, no other. */
const REWIND_KEYS: ReadonlySet<string> = new Set(REWIND_CLASSES.flatMap((c) => REWIND_AGE_BUCKETS.map((b) => `${c}:${b}`)));
const isRewindKey = (k: string): boolean => REWIND_KEYS.has(k);
/** NCW-17: a lead count's key, one of `SHOWN_LEAD_BUCKETS_ADAPTATION`: 7 keys, no other. */
const SHOWN_LEAD_KEYS: ReadonlySet<string> = new Set(SHOWN_LEAD_BUCKETS_ADAPTATION);
const isShownLeadKey = (k: string): boolean => SHOWN_LEAD_KEYS.has(k);
/** NCW-1: a finite number at least 0 (the largest rewind age, in ticks, unrounded). */
const isNonNegative = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function readSignals(x: unknown, dropped: Set<CountName>): SeatSignals | null {
  // `roundReport`'s signals: the seat its room id; shots, hits, bursts and commands `++` / `+=` (`room.ts`); input a flag
  if (!isObject(x) || !isCount(x.seat) || !isCount(x.shots) || !isCount(x.hits) || !isCount(x.bursts) || !isCount(x.commands) || !isBool(x.input)) return null;
  const hitsByPart = readRecord(x.hitsByPart, isIntKey, isCount, SIGNALS_KEYS_MAX);
  const refused = readRecord(x.refused, isRefusedKey, isCount, SIGNALS_KEYS_MAX);
  const burstSizes = readRecord(x.burstSizes, isIntKey, isCount, SIGNALS_KEYS_MAX);
  if (!hitsByPart || !refused || !burstSizes) return null;
  // the room's shot-centring statistic (`noteCentring`), optional -- a room before it sends none:
  // the rounds a count, the mean and the share each in [0, 1]; anything else refuses the report, as any member does.
  let centring: Pick<SeatSignals, 'centring'> = {};
  if (x.centring !== undefined) {
    const c = x.centring;
    if (!isObject(c) || !isCount(c.rounds) || !isUnit(c.mean) || !isUnit(c.centred10)) return null;
    centring = { centring: { rounds: c.rounds, mean: c.mean, centred10: c.centred10 } };
  }
  // SIMDROP-INSTR (an instrument): the page's health, optional (an older host's report has none); present, it must be whole.
  const arrivalLate = x.arrivalLate === undefined ? undefined : readRecord(x.arrivalLate, isIntKey, isCount, SIGNALS_KEYS_MAX);
  if (arrivalLate === null || (x.arrivalGapMaxMs !== undefined && !isCount(x.arrivalGapMaxMs)) || (x.staleFires !== undefined && !isCount(x.staleFires))) return null;
  // NCW-1 / NCW-6 (instruments; nothing judged reads them), each optional (an older host's report has none); present, whole:
  // the rewind counts keyed by `REWIND_CLASSES` x `REWIND_AGE_BUCKETS` (30 keys at most), the largest rewind age (ticks,
  // fractional), the round trips' summary (`rttSummary`: 1..`RTT_SAMPLES_MAX_ADAPTATION` samples, whole ms), the commands
  // received and the seat's wall time in the round, and the stale rounds on a dropped command.
  const rewind = x.rewind === undefined ? undefined : readRecord(x.rewind, isRewindKey, isCount, REWIND_KEYS.size);
  if (rewind === null || (x.rewindAgeMax !== undefined && !isNonNegative(x.rewindAgeMax))) return null;
  let rtt: Pick<SeatSignals, 'rtt'> = {};
  if (x.rtt !== undefined) {
    const t = x.rtt;
    if (!isObject(t) || !isCount(t.samples, RTT_SAMPLES_MAX_ADAPTATION) || t.samples < 1 || !isCount(t.medianMs) || !isCount(t.maxMs) || !isCount(t.lastMs)) return null;
    rtt = { rtt: { samples: t.samples, medianMs: t.medianMs, maxMs: t.maxMs, lastMs: t.lastMs } };
  }
  if ((x.commandsReceived !== undefined && !isCount(x.commandsReceived)) || (x.wallMs !== undefined && !isCount(x.wallMs))
    || (x.staleAfterDrop !== undefined && !isCount(x.staleAfterDrop))) return null;
  // NCW-10 (an instrument): the page's build and build time, each optional; present, checked as the room keeps them
  if ((x.build !== undefined && clientBuildOf(x.build) === undefined) || (x.builtAt !== undefined && clientBuiltAtOf(x.builtAt) === undefined)) return null;
  // LATER 2031 (an instrument): the page kind, optional; kept only when exactly 'lite' or 'standard' as the room keeps it,
  // an unknown or malformed one DROPPED, never a refused report -- nothing judges it, and a future third kind sent to this
  // central must not lose a round's results (the fresh review's SHOULD-FIX 2)
  const page = clientPageOf(x.page);
  // NCW-17 (an instrument): the rounds by the claim's lead over the picture, keyed by `SHOWN_LEAD_BUCKETS_ADAPTATION`
  // (7 keys at most), and the misses at the claim that hit at the displayed tick, a count -- each optional; present, whole
  const shownLead = x.shownLead === undefined ? undefined : readRecord(x.shownLead, isShownLeadKey, isCount, SHOWN_LEAD_KEYS.size);
  if (shownLead === null || (x.shownMiss !== undefined && !isCount(x.shownMiss))) return null;
  // Two more of the host's counts (instruments; nothing judged reads them), each optional; one not whole DROPPED and its
  // name noted for central's log, never a refused report: it must not lose a round's results
  const counts: Pick<SeatSignals, CountName> = {};
  const t = x.trade, u = x.unheardPop;
  if (isObject(t) && isCount(t.decided) && isCount(t.refused)) counts.trade = { decided: t.decided, refused: t.refused };
  else if (t !== undefined) dropped.add('trade');
  if (isObject(u) && isCount(u.windows) && isCount(u.full) && isCount(u.taken)) counts.unheardPop = { windows: u.windows, full: u.full, taken: u.taken };
  else if (u !== undefined) dropped.add('unheardPop');
  return {
    seat: x.seat, shots: x.shots, hits: x.hits, hitsByPart, refused, bursts: x.bursts, burstSizes, commands: x.commands, input: x.input,
    ...(arrivalLate ? { arrivalLate } : {}), ...(x.arrivalGapMaxMs !== undefined ? { arrivalGapMaxMs: x.arrivalGapMaxMs as number } : {}),
    ...(x.staleFires !== undefined ? { staleFires: x.staleFires as number } : {}),
    ...(rewind ? { rewind } : {}), ...(x.rewindAgeMax !== undefined ? { rewindAgeMax: x.rewindAgeMax as number } : {}), ...rtt,
    ...(x.commandsReceived !== undefined ? { commandsReceived: x.commandsReceived as number } : {}),
    ...(x.wallMs !== undefined ? { wallMs: x.wallMs as number } : {}),
    ...(x.staleAfterDrop !== undefined ? { staleAfterDrop: x.staleAfterDrop as number } : {}),
    ...(x.build !== undefined ? { build: x.build as string } : {}), ...(x.builtAt !== undefined ? { builtAt: x.builtAt as string } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(shownLead ? { shownLead } : {}), ...(x.shownMiss !== undefined ? { shownMiss: x.shownMiss as number } : {}),
    ...centring, ...counts,
  };
}

/** What the game knew of the result (`ResultGame`, the match process's `ResultInfo`), read member by member; `dropped` told the counts left out. */
export function readResultGame(x: unknown, dropped: Set<CountName> = new Set()): ResultGame | null {
  // `game.ts` `noteResults`: playersAtStart the room's `stats().players` at round 1, password the record's, roundMs
  // `roundReport`'s Math.round of ticks, roundKills a seat's own kills this round (the room's `RoundOverSeat.roundKills`;
  // signed still: a host built before 2026-11-03 sent its kills less its seat id's last, negative for a seat id another
  // player took over), sidesAtStart the seats on each side at the round's start
  if (!isObject(x) || !isCount(x.playersAtStart) || !isBool(x.password)) return null;
  const out: ResultGame = { playersAtStart: x.playersAtStart, password: x.password };
  if (x.roundMs !== undefined) {
    if (!isCount(x.roundMs)) return null;
    out.roundMs = x.roundMs;
  }
  if (x.roundKills !== undefined) {
    const k = readRecord(x.roundKills, isAccountKey, isSigned, REPORT_SEATS_MAX);
    if (!k) return null;
    out.roundKills = k;
  }
  if (x.sidesAtStart !== undefined) {
    const s = x.sidesAtStart;
    if (!isObject(s) || !isCount(s.seal) || !isCount(s.terrorist)) return null;
    out.sidesAtStart = { seal: s.seal, terrorist: s.terrorist };
  }
  if (x.signals !== undefined) {
    if (!isObject(x.signals) || Object.keys(x.signals).length > REPORT_SEATS_MAX) return null;
    const signals: Record<string, SeatSignals> = {};
    for (const [k, v] of Object.entries(x.signals)) {
      const s = isAccountKey(k) ? readSignals(v, dropped) : null;
      if (!s) return null;
      signals[k] = s;
    }
    out.signals = signals;
  }
  return out;
}

/**
 * The signed report (`raw`), read strictly: `{ game, match: { serial, startedAt }, key, result, info }`, each member
 * copied, nothing else taken; null for any other text.
 */
export function readHostReport(raw: string): HostReport | null {
  let x: unknown;
  try { x = JSON.parse(raw); } catch { return null; }
  if (!isObject(x) || !isId(x.game) || !isObject(x.match) || !isId(x.match.serial) || !isCount(x.match.startedAt)) return null;
  if (!(x.key === 'end' || isRound(x.key))) return null;
  const result = readHandOver(x.result);
  const dropped = new Set<CountName>();
  const info = readResultGame(x.info, dropped);
  if (!result || !info) return null;
  let starts: ResultStarts | null = null;
  if (x.starts !== undefined) {
    starts = readStarts(x.starts);
    if (!starts) return null;
  }
  return { game: x.game, match: { serial: x.match.serial, startedAt: x.match.startedAt }, key: x.key, result, info, starts, ...(dropped.size > 0 ? { dropped: [...dropped].sort() } : {}) };
}

/** SA-8b: a side's lists (`game.ts` `roundStarted`: the seated accounts by their side), each an account's id. */
function readSides(x: unknown): SideLists | null {
  const ok = (a: unknown): a is number[] => Array.isArray(a) && a.length <= REPORT_SEATS_MAX && a.every(isAccount);
  if (!isObject(x) || !ok(x.seal) || !ok(x.terrorist)) return null;
  return { seal: [...x.seal], terrorist: [...x.terrorist] };
}

/** SA-8b: the start lists (`game.ts` `noteResults`): the match's, and a round's. */
function readStarts(x: unknown): ResultStarts | null {
  if (!isObject(x)) return null;
  const match = readSides(x.match);
  if (!match) return null;
  if (x.round === undefined) return { match };
  const round = readSides(x.round);
  return round ? { match, round } : null;
}
