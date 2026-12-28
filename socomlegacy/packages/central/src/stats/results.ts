/**
 * SVC-07 (web sprint 22, W22.R1-W22.R3; research 155 §4.1-§4.4, an unpublished note, research 264 §2): the results applied
 * -- the services' half of the results path. The room counts and hands over (SVC-12d: `RoomRoundResult`,
 * `RoomMatchResult`, the bridge's `GameBridge.results`); this module is the queue's consumer and the **only writer of the
 * career record** (W22.R2: SVC-12c's writer at the game over, `matchEndStats.ts`, is retired into it -- one count of the
 * bombs, one fold, the mark and the audit entry beside it).
 *
 * Sources: the retail decompilation `socom2_game.elf.decomp.c` (`D:L<n>`, `FUN_<addr>`), cited, never pasted.
 *
 * - **The flow** (research 155 §4.1): each result journaled as it is handed over (`results.journal`, SA-11c: a line in
 *   the store's `results_lines`, deleted in the transaction that applies it, replayed in order at open), applied by one worker after
 *   the room's tick (the bridge's drain), one store change at a time (`ServiceStore.applyResult`): for a round its
 *   seats' ratings (SVC-13a's `ratingsAfterRound` over the stored ratings, `withRatings`, every round -- with r0004's ante,
 *   floor and cap through `ratingsPosted` as each seat's committed `anteOpen` decides, LATER 1781, R305 / R307 / R314,
 *   `anteRowOf`; +0x04 written when the result is above 0, D:L75801-75804), for the match its seats' records folded (SVC-12a's `applyMatch`, the exit state's enter,
 *   `FUN_00223970` D:L76078-76082), each with its account's mark and last audit entry and (SA-11c P2) its audit lines;
 *   then the ladder's order marked stale, each seat's new rating and medal computed and told to the game's sockets
 *   (`SEAT_TOLD_BETWEEN_ROUNDS_READING`).
 * - **Which results count** (W22.R3, applied before a result is computed): the original's two conditions -- respawn off
 *   (game +0xdc, D:L75798, D:L76080) and no LAN game (`ComeFromLan`, `FUN_003045b0` D:L204495-204507;
 *   `COME_FROM_LAN_ADAPTATION`) -- then the owner's: OT.R33's minimum at the match's start, by its start (four from the store's recorded cutoff, five before: `countsForLadderAt`, H168, OWNER-QUEUE 25),
 *   a password game as `LADDER_PASSWORD_GAMES_PLACEHOLDER` says (H86 call 2), a leaver as the owner ruled (OT.R33 call 7 (b),
 *   `LEAVE_COST_OWNER`: in no later rating, its match kept and folded at the end as it stood, SVC-12d's hand-over). A result that does not count changes nothing and sets no mark.
 *   SVC-23a (research 264 §3): it leaves a ledger line saying which limit excluded it and why (`excludedBy`, `ExcludedLine`).
 *   First of all: a result of a match voided already is left out whole, with such a line (`limit: 'voided'`; ours, the
 *   void takes the whole match, `stats/void.ts`): not rated, folded, repaid or dead-lettered, whatever else holds of it.
 *   Its rounds' signals are still written and their flags raised (but `rating-rise` and `meetings`, which stand on what was
 *   counted): they are kept with the match. Not a round another limit leaves out.
 * - **The board's entry** (SVC-23a; OT.R33 call 5 (b), `LADDER_ENTRY_OWNER`): a round's change sets each seat's one-way
 *   rated-once flag when the calculator rated it above 0 (`ResultChange.rated`: a seat on a side, not a ghost, D:L76717;
 *   only such a result is written, D:L75801), in the same change as its mark; the round's entry says which result set it
 *   (`firstRated`), and each entry whether the account's stored record was one the server had written (`blank` when not),
 *   so a void can put it back exactly (`stats/void.ts`).
 * - **Once only** (research 155 §4.2): each account's high-water mark (`ResultMark`); a result is refused whole when any
 *   of its accounts holds a mark at or above it (`markRefuses`) -- so a result handed over twice, or replayed from the
 *   journal after it was committed, is harmless, and one out of order is refused. The order is the queue's counter
 *   (`seq`), never the clock (an unpublished note), and within a match the rounds with the fold between the last round's
 *   predecessor and the last round (the original's order at the match's end, research 155 §4.1).
 * - **The three failures** (research 155 §4.2): `stale` -- the store re-read in place (`reload`) and the result retried;
 *   an I/O failure -- the result kept at the head, retried after a growing delay, later results waiting, the operator
 *   told by a log line; `format` (and any other refusal of the change itself) -- the result to the dead-letter file
 *   (`results.dead`), the operator told, the next applied.
 * - **The bounds** (an unpublished note, `RESULT_BOUNDS_ADAPTATION`): even the room's own result is refused to the
 *   dead-letter file when an account holds two seats, a seat killed more than the opposing side seated at the round's
 *   start, or a classic round ended under `RESULT_ROUND_MIN_MS`.
 * - **The audit ledger** (`results.audit`, research 155 §4.2): one line a result and account; the game never reads it.
 *   Each account keeps the line's entry as its `lastAudit`; SA-11c P2: the line is written in the same commit (the
 *   store's `results_lines`), and the open appends any entry an older build's crash cut off after its commit
 *   (`reconcile`).
 * - **The signals and the flags** (SVC-23b, research 264 §5; `stats/signals.ts`): a counted round's per-seat signals
 *   (journaled with the result in its `ResultGame`) written to the ledger with the result's lines, one a seat; the flags
 *   the operator's thresholds raise written to `results.flags` after the commit, in their own transaction. A flag never
 *   acts: it is computed after the commit and only written down.
 * - **The counter after a restore** (SVC-23b; research 264 §7): at open the counter starts above every stored mark, every
 *   journaled result **and every counter the ledger holds** -- a restore puts older marks back, and a counter reused
 *   would give the ledger two lines at one counter, the newer dropped by `readLedger` as a duplicate.
 * - **The restore's marker** (SVC-23g; research 264 §5.6, §7): the open's reconciliation first appends any restore marker
 *   the store still owes (`ServiceStore.settleRestores`: a crash between the restore's commit and its append), once; the
 *   counter rule above is unchanged (the abandoned lines' counters still count).
 * - **A host's result** (SA-8a, the server split, SA.R23 (1); product track): the intake (`hostResults.ts`) asks `seen`
 *   before `submit`, which journals the line with its host block and writes its seen row -- SA-11c P2: in one
 *   transaction (`ServiceStore.changeResults`), so neither is ever owed; the open's replay seeds a row only for a journal
 *   an older build left. Known, recorded (the seat's answer 8 to SA-8's step 1): the mark compares this queue's counter, so a host's
 *   result first taken after an account's newer match (a resend inside SA-8b's accept window) is applied once but after
 *   it -- once, never twice; out of the matches' order.
 * - **A host's applied results stay findable** (SA-8d HOST-AUDIT, SA.R5's audit trail; product track): each ledger line of
 *   a host's result -- an account's entry, an excluded line -- names its host (`host`), so the entry kept as the account's
 *   `lastAudit` names it too and the open's reconciliation restores it with a cut line; and the bytes the host signed are
 *   kept in `results.hosts` (`RESULTS_HOSTS_FILE`, `HostProofLine`, `HOST_AUDIT_RETENTION_ADAPTATION`), one line a host
 *   result journaled, written with its journal line (SA-11c P2: one transaction) -- and added by the open's replay for a
 *   journaled line an older build left without one (a crash between the two). The split rows that named
 *   the game's host are pruned soon after its close (`RESULTS_ACCEPT_MS`); these two outlive them, so a host revoked for
 *   abuse can still be listed and voided (`stats/void.ts` `voidHost`).
 */
import { isGuestId } from '../guestId';
import { countsForLadderAt, medalOf } from '../ladder';
import { ladderMinimumAt } from '../ladderMinimum';
import {
  RESULTS_AUDIT_FILE, resultsLinesIn, StoreError, type AuditEntry, type HostResultFacts, type HostResultKey, type HostSeenNote, type ResultChange,
  type ResultMark, type ResultsChange, type ServiceStore,
} from '../serviceStore';
import { applyMatch, RECORD_VERSION_E, uploadsAfter, type AccountStatsRecord, type MatchOutcome } from '../../../match/src/stats/accountStats';
import { decodeAccountStats, encodeAccountStats } from './accountStatsCodec';
import { ANTE_REPAID_ON_ABANDON_OWNER, ANTE_RETURN_PAID_ONLY_OWNER, anteAdjustment, postedResult, RATING_ANTE, ratingsAfterRound, ratingsPosted, ratingsRepaid, type SeatRating } from '../../../match/src/stats/rating';
import { anteCarried, withRatings, type HandOver, type MatchId, type RoomMatchResult, type RoomRoundResult, type SeatSignals } from '../../../match/src/stats/roomResults';
import type { RoundRecorder, Rounds } from '../edition';

/** The results journal beside the store (research 155 §4.2, §4.4 (4)): the results handed over and not yet applied, in order. */
export const RESULTS_JOURNAL_FILE = 'results.journal';
/**
 * The audit ledger beside the store (research 155 §4.2): one line a result and account, append-only; the game never reads
 * it. SVC-23a: also one line a result the limits excluded (`ExcludedLine`) and one a void (`stats/void.ts`); neither has an
 * account and a mark at its top level, so the open's reconciliation passes them by. The name is the store's (its version 3
 * migration reads the ledger), re-exported here.
 */
export { RESULTS_AUDIT_FILE };
/** The dead-letter file beside the journal (research 155 §4.2): a result the store refused as malformed, or out of bounds. */
export const RESULTS_DEAD_FILE = 'results.dead';
/**
 * SA-8d HOST-AUDIT (SA.R5's audit trail): the host results' proof beside the ledger -- one `HostProofLine` a host result
 * journaled, append-only, synced. The ledger's lines say what each result did (by its counter, `seq`); this file keeps
 * the bytes its host signed, so a host's matches can be proven its own after its game's split rows are gone.
 */
export const RESULTS_HOSTS_FILE = 'results.hosts';
/**
 * An adaptation (SA-8d, the seat's call 2026-10-18): how long `results.hosts` keeps its lines -- as the ledger keeps
 * `results.audit`, append-only and never pruned. A line is about its raw report's size (a few KB a round, the outbox's
 * figure, `host/src/outbox.ts`), so the file grows with the ledger, at about a third of its rate.
 */
export const HOST_AUDIT_RETENTION_ADAPTATION = 'append-only, never pruned: kept as results.audit is' as const;

/**
 * MATCH_CLOCK_TOTAL_READING (research 261 §5, §6; moved from SVC-12c's retired writer): the clock total the fold reads
 * (game +0xf0, D:L76642) is the sum of the match's rounds' clocks. +0xf0 is added the round's +0xe8 when the net state
 * turns to the round's end (4) or the game over (6) (`FUN_002a9b30` D:L150661-150669; `FUN_002aa490` D:L151127-151133)
 * and zeroed after the game over's fold (`FUN_00223970` D:L76128-76133) and at the game's creation (`FUN_002ad290`
 * D:L152597); +0xe8 is the clock's milliseconds since +0xe4 while +0xf4 and +0xf5 are set (`FUN_002aa490`
 * D:L151092-151100), +0xe4 the clock at the round's start plus a count of seconds (`FUN_002a6b90` D:L149005-149008). The
 * room counts it per seat since SVC-12d (`RoomMatchSeat.playedMs`, `SEAT_PLAYED_MS_READING`): each round's ticks from its
 * start (or the seat's seating) to its end, in ms -- the rounds' clocks for a seat seated through the match -- and the
 * fold takes it as +0xf0. Read, not measured: when +0xf4 / +0xf5 stop the clock (`FUN_002a6b90` D:L149009; `FUN_002c1c30`
 * D:L163937) against the room's round end -- the decided round's hold counted or not (the room counts it: an elimination's,
 * a bomb's, an extraction's and, since LATER 127 / 138, an ESCORT or BREACH time-out's) -- and the count of seconds +0xe4
 * starts after. Settled by a record's TOTAL PLAYING TIME read back after a match of known rounds on the local stack
 * (PLAT-36's PEEK) or ONL-32's post.
 */
export const MATCH_CLOCK_TOTAL_READING = 'the sum of the rounds\' clocks, start to end' as const;

/**
 * MATCH_BOMB_COUNTS_READING (research 261 §5, §6; research 264 §1.1, §2): the bombs planted (match block +0x38) and
 * defused (+0x36), per player. The plant adds 1 to the planter's own round block's +0x38 (`FUN_005455d0`
 * D:L411611-411613, called with the actor's block, `FUN_002c1c30` D:L163947), the defuse 1 to the defuser's +0x36
 * (`FUN_00545650` D:L411642, D:L163934); the round block is summed into the match block at the round's end (`FUN_00223970`
 * D:L76057-76058). Since SVC-07 one count: the room's (SVC-12d), where PF-14b scores the bomb's transitions
 * (`Room.scoreObjective`, `plant` / `defuse`), to the actor's seat, zeroed with the match and carried by a takeover --
 * the fold reads it from the `RoomMatchResult`; SVC-12c's second count by account is retired with its writer. Read, not
 * measured: the room's transition stands for the original's net message (`FUN_002c1c30`'s states 3 and 4). Settled by a
 * record read back after a match with a plant and a defuse (PLAT-36's PEEK) or ONL-32's post.
 */
export const MATCH_BOMB_COUNTS_READING = 'the bomb\'s plant and defuse, to the actor\'s seat (the room\'s one count)' as const;

/**
 * COME_FROM_LAN_ADAPTATION (research 261 §5, §6; moved from SVC-12c's retired writer): the valve `ComeFromLan`
 * (S:0x3f6328, `FUN_003045b0` D:L204495-204507) for the match server's rooms: never set. The valve is the client's -- a
 * console that came from a LAN game posts nothing (D:L76081, D:L75798) -- and our server runs no LAN game (its game rooms
 * are the online lobby's), so the upload rule reduces to respawn off. A labelled adaptation of where the rule is decided
 * (the server, not the client), not a value standing in for an unknown.
 */
export const COME_FROM_LAN_ADAPTATION = false;

/** Whether a game with a password counts for the ladder and the record (H86 call 2, the sprint's H-next a). */
export type PasswordGames = 'counted' | 'not counted';

/**
 * LADDER_PASSWORD_GAMES_PLACEHOLDER (research 264 §2, §6; research 155 §4.5, §6 call 2; the sprint's H-next a): a game
 * with a player password (`SecurityLevel` PlayerPassword, `RoomService`'s record) counts as any other -- `'counted'`, as
 * the original, which counts every online game with respawn off (R155.3; nothing in the upload rule reads the game's
 * security, D:L76080-76081, D:L75798). The other value, `'not counted'`, is the queue's one branch. Settled by the owner's answer to H86 call 2.
 */
export const LADDER_PASSWORD_GAMES_PLACEHOLDER: PasswordGames = 'counted';

/**
 * SEAT_TOLD_BETWEEN_ROUNDS_READING (SVC-07c SEAT-TOLD; research 264 §2, §6; research 155 §2.3, §4.1, §4.4): each seat's
 * new rating and medal after a round is applied -- computed here (`SeatTold`: the rating the store committed, the medal
 * `medalOf` at the account's standing on the order just marked stale) and handed to `ResultsOptions.tell` -- are sent,
 * in `createServices`, through the bridge (`GameBridge.seatsTold`) to the game's room, which tells every socket of the
 * game one `seatTold` server event (`Room.tellRatings`; the protocol's additive kind under 11): the seats by their room
 * ids, once per counted round (a respawn round is not counted, so none), a seat whose account left the game named in
 * none; SVC-07c's review 2: and at each seat's join to the game (research 155 §4.4's refresh "when a seat joins"), each
 * event naming every account seated in the game -- the round's told ones at these values, the rest at their stored pair
 * (`seatToldOf`). The values are the original's in-game player state's (+8 the rating, refreshed from the record, and +0x42 the
 * medal, `medalOf`'s `FUN_002eaee0`: `FUN_002c5360` D:L166208-166209 and D:L166200-166201; the `oop9` name's forced 4,
 * D:L166202-166205, applied by the bridge where the seat's name is known, `publishedMedal`). What stays unread is the
 * original's own carriage of them between rounds -- which message each console publishes its player state in, and
 * when after the round's post or the join (the block's Unknowns: the lobby's refresh or the game session's) -- so the
 * event's timing, at once after the round is applied and at once after the seat's hello, is a server rule, not a
 * transcription. Settled by ONL-32's transcript of what each console publishes
 * between rounds (research 261 §8.5's published rating). [reading]
 */
export const SEAT_TOLD_BETWEEN_ROUNDS_READING = 'at each counted round applied and at each join: one seatTold to every socket of the game' as const;

/**
 * SEAT_TOLD_PLAYERS_ONLY_READING (SVC-07c's re-review A; research 264 §6): a `seatTold` names the game's players only
 * (the room lobby's role `player`, `GameBridge.tellSeats`), never a watcher: the pages know a watcher by name only
 * (`score.spectators`), and whether the original publishes a player state (+8, +0x42) for a spectator's console is
 * unread (`FUN_002c5360` reads the console's own slot record, D:L166194-166196, with no role test there). Every socket,
 * a watcher's too, still hears the event. Settled by ONL-32's transcript of a game with a spectator. [reading]
 */
export const SEAT_TOLD_PLAYERS_ONLY_READING = 'the players of the room, never a watcher' as const;

/**
 * RESULT_BOUNDS_ADAPTATION (an unpublished note; research 264 §2): the services bound what they accept even from their own
 * room -- a result naming one account on two seats (a seat on both sides), a classic round's seat with more kills than
 * the opposing side seated at the round's start (a classic round kills each opponent once at most), or a classic
 * round, not emptied by a leave, ended under `RESULT_ROUND_MIN_MS` -- goes to the dead-letter file, never the ladder.
 * No original: the console trusted its own result. A server's check, in one process a catch for bugs.
 */
export const RESULT_BOUNDS_ADAPTATION = 'two seats, kills above the opposing seats, a classic round under 15 s: dead-lettered' as const;

/**
 * The shortest classic round the services accept (an unpublished note: "a round shorter than the 15 s the round's own
 * script watches nothing in"; the room's watches 13-15 s by game type, `room.ts` PF-12, and a decided round's hold after
 * them). A server's bound (`RESULT_BOUNDS_ADAPTATION`), not the original's.
 */
export const RESULT_ROUND_MIN_MS = 15_000;

/**
 * SA-26 INTAKE-OFF-LOOP, an adaptation: the slice of the event loop the results worker takes before it yields
 * (`ResultsOptions.sliceMs`). A result's apply is one synced commit, some 4-5 ms (measured, the plan's Log 2026-10-19), so a
 * slice applies two or three; a turn of the loop is never held much past it.
 */
export const RESULTS_PUMP_SLICE_MS_ADAPTATION = 10;

/** The first retry after an I/O failure of the store, ms; doubled each failure up to `RESULTS_RETRY_MAX_MS`. A server policy. */
export const RESULTS_RETRY_FIRST_MS = 1_000;
/** The longest wait between two retries of a failing store, ms. A server policy. */
export const RESULTS_RETRY_MAX_MS = 60_000;

/**
 * What the bridge knows of a result's game when it is handed over (journaled with it, so a replay at open needs no live
 * room): the players seated at its match's start (OT.R33's count), whether it has a player password, and for a round its
 * length, each account's kills in it and each side's seats at its start (the bounds). OT.R85 (LATER 1573): from round 1's
 * report on, `playersAtStart` is the greater of the humans at round 1's start and those on a side at its end
 * (`match/src/stats/ladderHumans.ts`) -- the name kept, the journal's and the wire's.
 */
export interface ResultGame {
  playersAtStart: number;
  password: boolean;
  roundMs?: number;
  roundKills?: Record<string, number>;
  sidesAtStart?: { seal: number; terrorist: number };
  /**
   * SVC-23b (research 264 §5): a round's per-seat signals by account (`signalsOf` over the room's report), journaled with
   * the result so a replay keeps them; the ledger's signals lines are made of them. Never in an audit entry's `game`.
   */
  signals?: Record<string, SeatSignals>;
}

/** The game as an audit entry or an excluded line keeps it: the signals stand on their own lines (SVC-23b). */
function ledgerGame(game: ResultGame): ResultGame {
  const { signals: _signals, ...rest } = game;
  return rest;
}

/** A seat's new rating and medal after a round (`SEAT_TOLD_BETWEEN_ROUNDS_READING`). */
export interface SeatTold { account: number; rating: number; medal: number }

/**
 * An account's pair as the server holds it now (`SEAT_TOLD_BETWEEN_ROUNDS_READING`): the stored rating (+0x04) and the
 * medal `medalOf` at its standing, 0 off the board (the console's "no answer yet", research 155 §2.3). The queue's after a
 * round, and the bridge's at a seat's join (SVC-07c, the review's 2).
 */
export function seatToldOf(store: Pick<ResultsStore, 'accountStats' | 'resultRecord'>, ladder: Pick<ResultsLadder, 'standing'> | undefined, account: number): SeatTold {
  const rating = decodeAccountStats(store.resultRecord?.(account).stats ?? store.accountStats(account)).rating;
  return seatToldAt(ladder, account, rating);
}

function seatToldAt(ladder: Pick<ResultsLadder, 'standing'> | undefined, account: number, rating: number): SeatTold {
  const standing = ladder?.standing(account) ?? null;
  return { account, rating, medal: standing ? medalOf(standing.position, standing.total) : 0 };
}

/** Product adaptation. Only the match ledger can address an account after retirement. */
export function scoringRecord(store: Pick<ResultsStore, 'account' | 'accountStats' | 'resultRecord'>, id: number) {
  if (store.resultRecord) {
    try {
      return store.resultRecord(id);
    } catch (e) {
      // SQLite leaves I/O faults in their native form. Distinguish a failed read
      // from a malformed result, whose computation still belongs in dead letters.
      if (e instanceof StoreError) throw e;
      throw new StoreError('state', `could not read scoring record ${id}: ${String(e)}`);
    }
  }
  const account = store.account(id);
  if (!account) throw new StoreError('not-found', `account ${id}`);
  return { stats: store.accountStats(id), lastResult: account.lastResult, ratedOnce: account.ratedOnce };
}

interface ResultPlan {
  changes: ResultChange[];
  entries: AuditEntry[];
  /** The ratings actually written or retained for a round, in seat order. */
  ratings: number[];
}

/** What the queue needs of the store (`ServiceStore`). */
export type ResultsStore = Pick<ServiceStore, 'account' | 'accountStats' | 'accountsResults' | 'applyResult' | 'reload' | 'ladderFourFromMs'>
  /** SA-11c P2: the results' lines in the store (schema 7): read with their ids, and changed in one transaction. */
  & Pick<ServiceStore, 'resultsRows' | 'changeResults'>
  /** SVC-23g: the owed restore markers appended at open (absent on a store with none to owe). */
  & Partial<Pick<ServiceStore, 'settleRestores' | 'resultRecord'>>
  /** SA-8a: a host result's seen rows (absent on a store that takes no host's result: the local path). */
  & Partial<Pick<ServiceStore, 'hostResultSeen' | 'noteHostResults' | 'forgetHostResults'>>
  /** MS-4 (MS.R4): a counted match's row marked counted (`matchRecords.ts`; absent on a store with no match rows). */
  & Partial<Pick<ServiceStore, 'markMatchCounted'>>
  /** LATER 1781 (design v3.2 s3, V): the voids made, read once a report (absent on a store with none: nothing voided). */
  & Partial<Pick<ServiceStore, 'voids'>>;

/**
 * SA-8a (the server split, SA.R23 (1), (4); SA.R5's audit trail): a host result's origin, journaled beside it -- the host's
 * id, the supervisor's signature and the raw report string it signed (`hostResults.ts`). A local result has none, and its
 * journal line is as before.
 */
export interface HostBlock { hostId: string; sig: string; raw: string }

/**
 * SA-8d: a host result's proof (`RESULTS_HOSTS_FILE`): the queue's counter its ledger lines carry, when it was written, the
 * host, the match (the room is the game) and the round or `'end'`, the supervisor's signature and the raw report it signed
 * (`hostResults.ts` `resultSignatureInput`: verifiable with the host's public key, revoked since or not).
 */
export interface HostProofLine { seq: number; at: number; hostId: string; match: MatchId; key: number | 'end'; sig: string; raw: string }

/** SA-8d: the proof's lines (`RESULTS_HOSTS_FILE` beside the store in `dir`; SA-11c: the store's), each that reads. */
export function readHostProofs(dir: string): HostProofLine[] {
  return proofsOf(resultsLinesIn(dir, RESULTS_HOSTS_FILE));
}

/** SA-8d: the proof lines among `lines` that read (an unreadable one passed by). */
function proofsOf(lines: readonly string[]): HostProofLine[] {
  const out: HostProofLine[] = [];
  for (const line of lines) {
    let x: Partial<HostProofLine>;
    try { x = JSON.parse(line) as Partial<HostProofLine>; } catch { continue; }
    if (!Number.isSafeInteger(x.seq) || typeof x.hostId !== 'string' || typeof x.sig !== 'string' || typeof x.raw !== 'string' || typeof x.match !== 'object' || x.match === null) continue;
    out.push(x as HostProofLine);
  }
  return out;
}

const proofOf = (p: Pending, at: number): HostProofLine => ({
  seq: p.seq, at, hostId: p.host!.hostId, match: { ...p.result.match }, key: p.result.kind === 'round' ? p.result.round : 'end', sig: p.host!.sig, raw: p.host!.raw,
});
/** SA-8d: a proof's identity -- its counter and its natural key (a counter alone could repeat after a journal lost). */
const proofKey = (l: Pick<HostProofLine, 'seq' | 'hostId' | 'match' | 'key'>): string =>
  `${l.seq} ${l.hostId} ${l.match.room} ${l.match.serial} ${l.match.startedAt} ${l.key}`;

/**
 * SA-8d (the review's L3): how many host lines in `dir`'s journal have no proof in `results.hosts` -- which the void's
 * refusal names. SA-11c P2: a line and its proof are written in one transaction, so only a journal an older build left
 * (imported at schema 7) can hold one; the worker's open adds its proof.
 */
export function hostProofsOwed(dir: string): number {
  const held = new Set(readHostProofs(dir).map(proofKey));
  let owed = 0;
  for (const line of resultsLinesIn(dir, RESULTS_JOURNAL_FILE)) {
    let p: Partial<Pending>;
    try { p = JSON.parse(line) as Partial<Pending>; } catch { continue; }
    if (!Number.isSafeInteger(p.seq) || !isHostBlock(p.host) || !p.result?.match) continue;
    if (!held.has(proofKey(proofOf(p as Pending, 0)))) owed++;
  }
  return owed;
}

/** SA-8a: a host result's natural key from its host and the result (SA.R23 (1)): the game is the result's room. */
export function hostResultKeyOf(hostId: string, r: HandOver): HostResultKey {
  return { hostId, game: r.match.room, serial: r.match.serial, startedAt: r.match.startedAt, key: r.kind === 'round' ? r.round : 'end' };
}

/**
 * SA-8b: a result's place in its match -- the rounds played and each side's wins after it -- for the per-game sequence.
 * SA-33 (the release review's B2): with `game`, a round's length as central took it (`roundMs`), for the game's play time.
 * SA-52: an emptied round marked (`emptied`), so nothing of its match is taken after it. OT.R85 (LATER 1573): with `game`,
 * round 1's humans counted (`humans`).
 */
export function hostResultFactsOf(r: HandOver, game?: ResultGame): HostResultFacts {
  const facts: HostResultFacts = { roundsPlayed: r.roundsPlayed, seal: r.sealRoundWins, terrorist: r.terroristRoundWins };
  if (r.kind === 'round' && game?.roundMs !== undefined) facts.roundMs = game.roundMs;
  if (r.kind === 'round' && r.emptied) facts.emptied = true;                   // SA-52: its match ends there
  // OT.R85 (LATER 1573): round 1's count as central took it, for the later results of its match (`hostResults.ts`)
  if (r.kind === 'round' && r.round === 1 && game) facts.humans = game.playersAtStart;
  return facts;
}

const sameHostKey = (a: HostResultKey, b: HostResultKey): boolean =>
  a.hostId === b.hostId && a.game === b.game && a.serial === b.serial && a.startedAt === b.startedAt && a.key === b.key;

/** What the queue needs of the ladder (`LadderService`): the order marked stale, and a standing for the medal. */
export interface ResultsLadder {
  markStale(): void;
  standing(accountId: number): { position: number; total: number } | null;
}

export interface ResultsOptions {
  /** The data directory: the store's, where the journal, the ledger and the dead letters live. */
  dir: string;
  store: ResultsStore;
  /** PSYNC-2: the edition's own lines beside a round's (`../edition.ts`). Required: an edition that keeps none says so. */
  rounds: Rounds;
  log?: (entry: Record<string, unknown>) => void;
  /** Ms now, for the audit entries (people's time; never the order). */
  now?: () => number;
  ladder?: ResultsLadder;
  /** Each seat's new rating and medal after a round applied (`SEAT_TOLD_BETWEEN_ROUNDS_READING`; the bridge's `seatsTold`). */
  tell?: (told: SeatTold[], result: RoomRoundResult) => void;
  /** H86 call 2: `LADDER_PASSWORD_GAMES_PLACEHOLDER` by default. */
  passwordGames?: PasswordGames;
  /** LATER 1781 (R309, R314): `ANTE_RETURN_PAID_ONLY_OWNER` by default (true, the owner's); false is the tested off case. */
  anteReturnPaidOnly?: boolean;
  /** A retry's timer (`setTimeout`, unref'd, by default). */
  timer?: (fn: () => void, ms: number) => { cancel(): void };
  /** When the worker runs after a hand-over: at once by default (the bridge's drain is already after the tick). */
  schedule?: (pump: () => void) => void;
  /** Tests only: called after a result's commit (its lines and its journal line's delete in it, SA-11c P2), before its flags (a crash's point). */
  afterCommit?: () => void;
  /**
   * SA-26 INTAKE-OFF-LOOP: the longest the worker applies results in one turn of the event loop before it yields
   * (`setImmediate`) and goes on -- a host's burst applied in slices, the rooms and the logins served between them.
   * Absent (the tests' default): the queue applied whole at once, as before. Central's services set
   * `RESULTS_PUMP_SLICE_MS_ADAPTATION`.
   */
  sliceMs?: number;
  /**
   * SA-8 P4 (SA.R23 (4), SA.R5's audit trail): a host line re-verified at the journal's replay (`hostResults.ts`
   * `hostLineCheck`: the signature against the host's key, revoked since or not, and the result the signed raw's) --
   * why it fails, or null. A failing line is dead-lettered (its host block kept), never applied; P4's review L2: its seen
   * row forgotten (a genuine resend is taken again), and the line kept in the journal while its dead letter cannot be
   * written. P4's review L1: called for a host-less line too (refused when its game was placed). Absent (the local
   * path): none checked.
   */
  checkHost?: (line: { result: HandOver; host?: HostBlock }) => string | null;
}

/**
 * One result in the queue: the queue's counter, the result, its game, and (SA-8a) a host's result its origin. A journal
 * line is one of these as JSON; a local one has no `host` key.
 */
interface Pending { seq: number; result: HandOver; game: ResultGame; host?: HostBlock }

const isHostBlock = (h: unknown): h is HostBlock => {
  const b = h as Partial<HostBlock> | null;
  return typeof b === 'object' && b !== null && typeof b.hostId === 'string' && typeof b.sig === 'string' && typeof b.raw === 'string';
};

/** The store's refusals of a change itself (a bug, or an account gone): the result to the dead letters, never retried. */
const DEAD_CODES = new Set(['format', 'width', 'not-found', 'taken', 'full']);

const sameMatch = (a: MatchId, b: MatchId): boolean => a.room === b.room && a.serial === b.serial && a.startedAt === b.startedAt;

/** A mark's place within its match: round r at 2r, the fold of an N-round match at 2N - 1 (before the last round's rating). */
const within = (m: Pick<ResultMark, 'round' | 'roundsPlayed'>): number => (m.round === 'end' ? 2 * m.roundsPlayed - 1 : 2 * m.round);

/**
 * Whether an account's stored mark refuses a result's (research 155 §4.2: "at or above it"): in the same match, a place at
 * or below the stored one (a result handed over twice, a replay, a round out of order); in another match, a counter at or
 * below the stored one (a result older than the account's last).
 */
export function markRefuses(stored: ResultMark | null, next: ResultMark): boolean {
  if (stored === null) return false;
  if (sameMatch(stored.match, next.match)) return within(next) <= within(stored);
  return next.seq <= stored.seq;
}

/** The result's mark under the queue's counter. */
export function markOf(seq: number, r: HandOver): ResultMark {
  return r.kind === 'round'
    ? { seq, match: { ...r.match }, round: r.round, roundsPlayed: r.roundsPlayed }
    : { seq, match: { ...r.match }, round: 'end', roundsPlayed: r.roundsPlayed };
}

/**
 * The limits applied before a result is computed (W22.R3; research 264 §3), each named in its ledger line: `respawn` --
 * the original's own condition, respawn on or a LAN game (game +0xdc, D:L75798, D:L76080; `ComeFromLan`, never set for the
 * server's rooms, `COME_FROM_LAN_ADAPTATION`); `players` -- OT.R33's minimum (OT.R85: the greater of round 1's start and end), by its start (`countsForLadderAt`: four from `fourFromMs`, the store's recorded cutoff -- the first start of the release carrying it, OWNER-QUEUE 25 -- five before; the owner's B4, 2026-11-21, not retroactive);
 * `password` -- a password game under `LADDER_PASSWORD_GAMES_PLACEHOLDER`'s other value (the ruling counts it, OT.R33);
 * `voided` -- a result that arrives after its match's void (`step`'s own test, the store's voids; not `excludedBy`'s).
 */
export type LimitName = 'respawn' | 'players' | 'password' | 'voided';

/** Which limit excludes a result and why (W22.R3), or null when it counts. */
export function excludedBy(r: HandOver, game: ResultGame, fourFromMs: number, passwordGames: PasswordGames = LADDER_PASSWORD_GAMES_PLACEHOLDER): { limit: LimitName; why: string } | null {
  if (!uploadsAfter({ respawn: r.respawn, comeFromLan: COME_FROM_LAN_ADAPTATION })) {
    return { limit: 'respawn', why: r.respawn ? 'respawn on (game +0xdc, D:L75798, D:L76080)' : 'a LAN game (ComeFromLan, D:L75798, D:L76081)' };
  }
  // OT.R85 (LATER 1573): `playersAtStart` is the count the producer took -- the greater of round 1's start and its end
  if (!countsForLadderAt(game.playersAtStart, r.match.startedAt, fourFromMs)) return { limit: 'players', why: `${game.playersAtStart} humans (the greater of round 1's start and end), under OT.R85's minimum of ${ladderMinimumAt(r.match.startedAt, fourFromMs)}` };
  if (game.password && passwordGames === 'not counted') return { limit: 'password', why: 'a password game (LADDER_PASSWORD_GAMES_PLACEHOLDER)' };
  return null;
}

/** Why a result does not count (W22.R3), or null when it does (`excludedBy`'s reason). */
export function notCounted(r: HandOver, game: ResultGame, fourFromMs: number, passwordGames: PasswordGames = LADDER_PASSWORD_GAMES_PLACEHOLDER): string | null {
  return excludedBy(r, game, fourFromMs, passwordGames)?.why ?? null;
}

/**
 * SVC-23a (research 264 §3): the ledger line of a result the limits excluded -- the queue's counter, which result (its kind,
 * match and round), the limit and why, the accounts it named and the game as journaled. No account or mark at its top
 * level: it is no result's entry, and nothing was written.
 */
export interface ExcludedLine {
  kind: 'excluded';
  seq: number;
  result: HandOver['kind'];
  match: MatchId;
  round: number | 'end';
  limit: LimitName;
  why: string;
  accounts: number[];
  game: ResultGame;
  at: number;
  /** SA-8d: a host's result's host (`HostBlock.hostId`); absent on the local path. */
  host?: string;
}

/** Why a counted result is out of bounds (`RESULT_BOUNDS_ADAPTATION`), or null. */
export function outOfBounds(r: HandOver, game: ResultGame): string | null {
  const accounts = (r.seats as readonly { account: number }[]).map((s) => s.account);
  if (new Set(accounts).size !== accounts.length) return 'an account on two seats';
  if (r.kind !== 'round' || r.respawn) return null;
  if (!r.emptied && game.roundMs !== undefined && game.roundMs < RESULT_ROUND_MIN_MS) return `a classic round of ${game.roundMs} ms, under ${RESULT_ROUND_MIN_MS}`;
  if (game.roundKills && game.sidesAtStart) {
    for (const s of r.seats) {
      const kills = game.roundKills[String(s.account)] ?? 0;
      const opposing = s.side === 'seal' ? game.sidesAtStart.terrorist : s.side === 'terrorist' ? game.sidesAtStart.seal : 0;
      if (kills > opposing) return `account ${s.account}: ${kills} kills in a round against ${opposing} seated`;
    }
  }
  return null;
}

/** The fold's counters an audit line keeps before-values and amounts of (research 155 §4.2 "What a line holds"). */
export const SUMS = ['kills', 'deaths', 'suicides', 'bombsPlanted', 'bombsDefused', 'headShots', 'hostagesRescued', 'vipsRescued', 'vipsKilled',
  'secondsPlayed', 'roundsWon', 'roundsLost'] as const satisfies readonly (keyof AccountStatsRecord)[];

/**
 * The results queue's consumer (research 155 §4.1-§4.2): `open` it once beside the store (it reconciles the ledger and
 * replays the journal), then `submit` each result the bridge hands over.
 *
 * SA-11c P2 (RESULTS-IN-THE-STORE; product track): the five files are the store's lines (`results_lines`, schema 7), and
 * each step is one transaction -- a result's records, marks and ledger lines with its journal line's delete
 * (`ServiceStore.applyResult`'s results change); an excluded line, a dead letter or a refusal with the delete
 * (`ServiceStore.changeResults`); a host result's journal line with its seen row and its proof. No line is ever owed: a
 * transaction that fails leaves everything as it was, and the result waits at the head (or, at the intake, is not
 * taken). The flags (`results.flags`) are written after their result's commit, in their own transaction: the
 * evaluator's populations move as it computes them (`FlagWatch`), so a retried commit must not compute them twice.
 */
/**
 * ANTE_OPEN_MATCHES_CAP (LATER 1781, design v3.2 s2; AN ADAPTATION, memory hygiene with a stated rating effect, no
 * original): the most matches an account's `anteOpen` holds. At the cap an entry keeps its place from `paid` to `closed`;
 * a NEW `closed` never evicts a `paid` (it is then not stored); first the oldest `closed` goes, then the oldest `paid`. "Oldest" is the
 * list's order (the transitions'), so the rule is deterministic and replay-invariant; no clock.
 */
export const ANTE_OPEN_MATCHES_CAP = 4;

/**
 * ANTE_CHARGED_IN_FIRST_ROUND_ONLY_OWNER (LATER 1781, design v3.2 s3 W; A DEPARTURE FROM r0004, THE OWNER'S RULING; R359): a seat is charged the -15 only in its match's FIRST round (a report carrying the
 * members, `roundsPlayed` 1, the chain's ante -15, the match not voided); a seat that joins in progress is never charged,
 * and under `ANTE_RETURN_PAID_ONLY_OWNER` never returned either: net 0. r0004 charges a late joiner at its own first round
 * (`FUN_002d4690`, the join mark; R305 (2)). It makes R307 match-wide by construction: a match whose round 1 lacked
 * the members charges nobody, ever.
 */
export const ANTE_CHARGED_IN_FIRST_ROUND_ONLY_OWNER: boolean = true;

/**
 * LATER 1781 (design v3.2 s2): one match's ante state on an account's audit entry -- `paid`: the seat paid this match's
 * -15 (posted) and has not had it back; `closed`: the match's ante is over for the seat, nothing more charged or returned.
 * Keyed by the result's `MatchId` (the key `markRefuses` uses), so the state follows the match across hosts.
 */
export interface AnteOpen { match: MatchId; state: 'paid' | 'closed' }

/**
 * LATER 1781 (design v3.2 s1, s2): the account's list as its committed entry (`lastAudit`) holds it -- anything that is not
 * an array (none, or the reviewed per-seat numeric `ante`) is none; an element that does not read is passed by.
 */
export function anteOpenOf(entry: AuditEntry | null | undefined): AnteOpen[] {
  const raw = entry ? (entry as Record<string, unknown>)['anteOpen'] : undefined;
  if (!Array.isArray(raw)) return [];
  const out: AnteOpen[] = [];
  for (const x of raw as unknown[]) {
    const e = x as Partial<AnteOpen> | null;
    const m = e?.match as Partial<MatchId> | undefined;
    if (!e || (e.state !== 'paid' && e.state !== 'closed') || !m || typeof m.room !== 'number' || typeof m.serial !== 'number' || typeof m.startedAt !== 'number') continue;
    out.push({ match: { room: m.room, serial: m.serial, startedAt: m.startedAt }, state: e.state });
  }
  return out;
}

/** LATER 1781 (design v3.2 s2): the list after `match` turns `state` -- in place when listed, else by the drop rule at the cap. */
export function anteOpenAfter(list: readonly AnteOpen[], match: MatchId, state: AnteOpen['state']): AnteOpen[] {
  const out = list.map((e) => ({ match: { ...e.match }, state: e.state }));
  const at = out.findIndex((e) => sameMatch(e.match, match));
  if (at >= 0) { out[at]!.state = state; return out; }
  if (out.length >= ANTE_OPEN_MATCHES_CAP) {
    const closed = out.findIndex((e) => e.state === 'closed');
    if (closed >= 0) out.splice(closed, 1);                      // first the oldest closed
    else if (state === 'closed') return out;                     // a new closed never evicts a paid: not stored
    else out.splice(0, 1);                                       // then the oldest paid: that seat keeps its -15 (stated)
  }
  out.push({ match: { ...match }, state });
  return out;
}

/** LATER 1781 (design v3.2 s3): the row that decides a seat's ante, its final ante, and its entry after (null: unchanged). */
export interface AnteDecision {
  row: 'V' | 'A' | "A'" | 'C' | 'H' | 'H0' | 'F' | 'F0' | 'E' | 'D' | 'D0' | 'G';
  ante: number;
  state: AnteOpen['state'] | null;
  /** Row D: `paid` only when the -15 was actually posted (a calculated 0 is not written, so no `paid`; D6). */
  paidIfPosted?: true;
}

/** What `anteRowOf` reads of a seat of a report R of match M. */
export interface AnteSeatFacts {
  /** R carries `matchOver` and every joined seat's `joinMark` (`anteCarried`). */
  members: boolean;
  /** M is among the store's voids (never so from `plan`: `step` has left such a result out). */
  voided: boolean;
  emptied: boolean;
  matchOver: boolean;
  roundsPlayed: number;
  /** The chain's own ante (`anteAdjustment`): a spectator's and a ghost's 0. */
  adj: number;
  ghostOrSpectator: boolean;
  /** `E(s, M)`: the account's entry for M. */
  entry: AnteOpen['state'] | undefined;
  /** Some seat of R has an entry for M (row A'). */
  anyState: boolean;
  /** `ANTE_RETURN_PAID_ONLY_OWNER` (R314). */
  paidOnly: boolean;
  /** `ANTE_CHARGED_IN_FIRST_ROUND_ONLY_OWNER` (W). */
  firstRoundOnly: boolean;
  /** `ANTE_REPAID_ON_ABANDON_OWNER` is `'repaid'` (H, H0). */
  repaidOnAbandon: boolean;
}

/**
 * LATER 1781 (design v3.2 s3): the first row that matches, in the order V, A / A', C, H / H0, F / F0, E / D / D0, G --
 * V a voided match (nothing charged or returned; closed; since 2026-12-22 the worker leaves its results out before any row
 * is asked, `step`, so V holds only for a caller without that test); A / A' a report without the members (a payer +15 through the
 * floor and cap, a ghost and a spectator included; any other seat closed where M has state in R, else unchanged); C closed
 * (0); H / H0 an emptied report (+15 to a payer, 0 to a seat paying in it -- the -15 and its return at once -- or any other;
 * a ghost or spectator 0; closed); F / F0 the match's end (+15 where the chain's own ante is +15 -- the join-mark and the
 * ghost rules kept -- and the seat paid, the paid requirement only under `ANTE_RETURN_PAID_ONLY_OWNER`; else 0; closed);
 * E a payer the chain would charge again (0, paid); D the charge, only at round 1 under W; D0 a later charge (0); G 0.
 */
export function anteRowOf(x: AnteSeatFacts): AnteDecision {
  if (x.voided) return { row: 'V', ante: 0, state: 'closed' };
  if (!x.members) {
    if (x.entry === 'paid') return { row: 'A', ante: RATING_ANTE, state: 'closed' };
    return { row: "A'", ante: 0, state: x.anyState ? 'closed' : null };
  }
  if (x.entry === 'closed') return { row: 'C', ante: 0, state: 'closed' };
  if (x.emptied && x.repaidOnAbandon) {
    if (x.ghostOrSpectator) return { row: 'H0', ante: 0, state: 'closed' };
    return { row: 'H', ante: x.entry === 'paid' ? RATING_ANTE : 0, state: 'closed' };
  }
  if (x.matchOver) {
    if (x.adj > 0 && (x.entry === 'paid' || !x.paidOnly)) return { row: 'F', ante: RATING_ANTE, state: 'closed' };
    return { row: 'F0', ante: 0, state: 'closed' };
  }
  if (x.adj < 0) {
    if (x.entry === 'paid') return { row: 'E', ante: 0, state: 'paid' };
    if (x.entry === undefined && (x.roundsPlayed === 1 || !x.firstRoundOnly)) return { row: 'D', ante: -RATING_ANTE, state: 'paid', paidIfPosted: true };
    return { row: 'D0', ante: 0, state: null };
  }
  return { row: 'G', ante: 0, state: null };
}

/** LATER 1781 (design v3.2 s3, V): a match's key in the void set (`VoidRecord.match`: room, serial, start). */
const voidKey = (m: MatchId): string => `${m.room}:${m.serial}:${m.startedAt}`;

export class ResultsWorker {
  private readonly queue: Pending[] = [];
  /** The review's finding 2: the replayed host lines' seen rows and proof still to write (`settleHostLines`) before any line applies. */
  private hostLinesOwed = false;
  /** SA-11c P2: each queued result's journal line (its id in the store), deleted in the transaction that settles it. */
  private readonly rows = new Map<Pending, number>();
  private nextSeq = 1;
  private retry: { cancel(): void } | null = null;
  private failures = 0;
  private pumping = false;
  private closed = false;
  /** SVC-23b: the highest counter the ledger holds, read at open (`reconcile`); the counter starts above it. */
  private ledgerTop = 0;
  /** PSYNC-2: what the edition keeps of a round beside its result (`../edition.ts`), made as the worker opens. */
  readonly recorder: RoundRecorder;
  private readonly log: (entry: Record<string, unknown>) => void;
  private readonly now: () => number;

  private constructor(private readonly o: ResultsOptions) {
    this.log = o.log ?? (() => undefined);
    this.now = o.now ?? Date.now;
    this.recorder = o.rounds({ dir: o.dir, store: o.store, log: this.log });
  }

  /** The worker beside the store in `o.dir`: the ledger reconciled with the accounts' last entries, then the journal replayed. */
  static open(o: ResultsOptions): ResultsWorker {
    const w = new ResultsWorker(o);
    w.reconcile();
    w.replay();
    return w;
  }

  /** Results waiting (the journal's lines). */
  get pending(): number { return this.queue.length; }

  /**
   * A result handed over (the bridge's `applyResult`, after the room's tick): given the queue's next counter, its journal
   * line written (one transaction), queued, and the worker run (`schedule`). A journal that cannot be written keeps the
   * result in memory only, the operator told. Answers whether the line was journaled (SA-8a; the local path reads nothing
   * of it).
   *
   * SA-8a (`host`, a host's result from `hostResults.ts`, its key checked unseen first, `seen`): the line carries the host
   * block, and its seen row (`journaled`) and (SA-8d) its proof (`results.hosts`) are written in the same transaction
   * (SA-11c P2); a transaction that fails takes nothing (no counter kept in memory: the host resends, unacked).
   */
  submit(result: HandOver, game: ResultGame, host?: HostBlock): boolean {
    // FG-28 (OT.R55: a guest is "never in persisted stats or results"; a product-track guard): a result that names a
    // guest's seat (`guestId.ts`) is not taken -- no journal line, no change, no ledger or dead-letter line, no counter
    // drawn; one log line without the ids. No game of the lobby seats a guest (the bridge's `join` refuses it, and the
    // forge's rooms hand over no result), so none arrives; the guard keeps any that did from being applied in part or
    // written down. Taken whole or not at all, so every result applied is the one the room computed.
    if ((result.seats as readonly { account: number }[]).some((s) => isGuestId(s.account))) {
      this.log({ level: 'warn', msg: 'result names a guest: not taken', kind: result.kind, match: result.match });
      return false;
    }
    const p: Pending = host ? { seq: this.nextSeq, result, game, host: { hostId: host.hostId, sig: host.sig, raw: host.raw } } : { seq: this.nextSeq, result, game };
    this.nextSeq++;
    let journaled = true;
    try {
      const add: { file: typeof RESULTS_JOURNAL_FILE | typeof RESULTS_HOSTS_FILE; lines: string[] }[] = [{ file: RESULTS_JOURNAL_FILE, lines: [JSON.stringify(p)] }];
      let seen: HostSeenNote[] = [];
      if (host) {
        // SA-8b: a journaled result's place in its match (the per-game sequence's), from the result itself
        seen = [{ key: hostResultKeyOf(host.hostId, result), outcome: 'journaled', at: this.now(), facts: hostResultFactsOf(result, game) }];
        add.push({ file: RESULTS_HOSTS_FILE, lines: [JSON.stringify(proofOf(p, this.now()))] });
      }
      const [ids] = this.o.store.changeResults({ add, seen });
      this.rows.set(p, ids![0]!);
    } catch (e) {
      journaled = false;
      if (host) {
        this.log({ level: 'error', msg: 'results journal not written: the host\'s result not taken (unacked, it is resent)', seq: p.seq, hostId: host.hostId, error: String(e) });
        return false;
      }
      this.log({ level: 'error', msg: 'results journal not written: the result is held in memory only', seq: p.seq, error: String(e) });
    }
    if (this.closed) return journaled;                         // stopping: journaled for the next open, not applied now
    if (this.staging) { this.staging.push(p); return journaled; }   // SA-26: queued once its batch has committed
    this.queue.push(p);
    (this.o.schedule ?? ((f: () => void) => f()))(() => this.pump());
    return journaled;
  }

  /** SA-26: the results a batch journaled, held until it commits (`batch`); null outside one. */
  private staging: Pending[] | null = null;
  /** SA-26: a pump's next slice scheduled (`sliceMs`). */
  private sliceScheduled = false;

  /**
   * SA-26 INTAKE-OFF-LOOP: the intake's group commit (`HostResults.queue` -> `ServiceStore.batch` inside `fn`): every result
   * `submit` journals meanwhile is held (`staging`) until `fn` returns -- the batch committed -- and only then queued and the
   * worker run (in slices); `fn` throwing (the batch not committed), they are dropped, their journal lines rolled back with
   * it. Nested: the outer batch's.
   */
  batch<T>(fn: () => T): T {
    if (this.staging) return fn();
    this.staging = [];
    let out: T;
    try {
      out = fn();
    } catch (e) {
      for (const p of this.staging) this.rows.delete(p);
      this.staging = null;
      throw e;
    }
    const staged = this.staging;
    this.staging = null;
    if (staged.length > 0 && !this.closed) {
      this.queue.push(...staged);
      (this.o.schedule ?? ((f: () => void) => f()))(() => this.pump());
    }
    return out;
  }

  /**
   * SA-8a: whether central has decided on a host result already -- its seen row in the store, or its line still queued
   * here. Null when the store cannot be read: the caller takes nothing and sends no ack (the host resends).
   */
  seen(key: HostResultKey): boolean | null {
    const here = (p: Pending): boolean => p.host !== undefined && sameHostKey(hostResultKeyOf(p.host.hostId, p.result), key);
    if (this.queue.some(here)) return true;
    if (!this.o.store.hostResultSeen) return false;
    try {
      return this.o.store.hostResultSeen(key) !== null;
    } catch (e) {
      this.log({ level: 'error', msg: 'a host result\'s seen row not read: nothing taken', hostId: key.hostId, game: key.game, error: String(e) });
      return null;
    }
  }

  /**
   * SA-8a (SA.R23 (4): "a failed check is logged, kept (`results.dead`) and not counted"): a host's result the intake
   * refused, to the dead letters with its host block -- none for a guest's (OT.R55: no line names one) -- and, when its
   * key is known (the signature verified, the envelope its raw's), its seen row `refused`, so a resend is answered without
   * a second line; SA-11c P2: both in one transaction. Answers whether the refusal is durable (written, or nothing owed).
   */
  deadHost(why: string, host: HostBlock | null, key: HostResultKey | null, sig?: string, bounded = false): boolean {
    // SA-8e (the mid-lane review's 3.3): past the host's dead-letter bound -- no body, no line a refusal (the intake logs the
    // window once), only the key's minimal row, marked bounded with its reason
    if (!bounded) this.log({ level: 'error', msg: 'host result dead-lettered', why, hostId: host?.hostId ?? key?.hostId, game: key?.game, key: key?.key });
    const t = this.deadHostChange(why, bounded ? null : host, key, sig, bounded);
    if (!t.add && !t.seen) return true;
    try {
      this.o.store.changeResults(t);
    } catch (e) {
      this.log({ level: 'error', msg: 'dead-letter line not written', hostId: host?.hostId ?? key?.hostId, error: String(e) });
      return false;
    }
    return true;
  }

  /** SA-11c P2: a host refusal's change -- its dead letter (with a host block) and its key's `refused` seen row. */
  private deadHostChange(why: string, host: HostBlock | null, key: HostResultKey | null, sig?: string, bounded = false): ResultsChange {
    const t: { add?: ResultsChange['add']; seen?: HostSeenNote[] } = {};
    if (host) t.add = [{ file: RESULTS_DEAD_FILE, lines: [JSON.stringify({ at: this.now(), why, host: { hostId: host.hostId, sig: host.sig, raw: host.raw } })] }];
    if (key && this.o.store.noteHostResults) {
      // P4's review M1: reason `refused` -- the match ends at this round for the sequence (no account named)
      // SA-8c (the review's F1): with the refused signature's digest, the one a resend of the key must carry
      t.seen = [{ key, outcome: 'refused', at: this.now(), reason: 'refused', ...(sig ? { sig } : {}), ...(bounded ? { bounded: why } : {}) }];
    }
    return t;
  }

  /**
   * P3's review F3: a host's round seating a guest, refused whole (as `submit`'s FG-28 guard refuses a local one), consumed
   * for its game's sequence: its key noted `refused` with the reason `guest` and its place in the match (no account
   * named), so the rounds after it count. Answers whether the row was written (the ack waits on it).
   */
  consumeGuest(key: HostResultKey, r: HandOver): boolean {
    if (!this.o.store.noteHostResults) return false;
    try {
      this.o.store.noteHostResults([{ key, outcome: 'refused', at: this.now(), facts: hostResultFactsOf(r), reason: 'guest' }]);
      return true;
    } catch (e) {
      this.log({ level: 'error', msg: 'a guest\'s round not noted: not acked (resent)', hostId: key.hostId, game: key.game, error: String(e) });
      return false;
    }
  }

  /**
   * SA-8b: the host results of `game` still queued here, with their facts -- the per-game sequence reads them beside the
   * store's seen rows.
   */
  pendingHost(game: number): { key: HostResultKey; facts: HostResultFacts }[] {
    const out: { key: HostResultKey; facts: HostResultFacts }[] = [];
    for (const p of this.queue) {
      if (!p.host || p.result.match.room !== game) continue;
      const key = hostResultKeyOf(p.host.hostId, p.result);
      if (!out.some((x) => sameHostKey(x.key, key))) out.push({ key, facts: hostResultFactsOf(p.result, p.game) });
    }
    return out;
  }

  /** The worker: the head applied, then the next, one change at a time, until the queue is empty or the store fails. */
  pump(): void {
    if (this.pumping || this.retry || this.closed) return;
    this.pumping = true;
    const began = performance.now();
    try {
      if (this.hostLinesOwed && this.queue.length > 0) {
        // the review's finding 2: the replayed host lines' seen rows and proof first; not written, nothing is applied
        const failed = this.settleHostLines();
        if (failed !== null) { this.wait(this.queue[0]!, failed); return; }
        this.hostLinesOwed = false;
      }
      while (this.queue.length > 0) {
        // SA-26: past its slice the worker yields a turn of the loop and goes on after it
        if (this.o.sliceMs !== undefined && performance.now() - began >= this.o.sliceMs) { this.nextSlice(); return; }
        if (this.step(this.queue[0]!) === 'wait') return;
        this.rows.delete(this.queue.shift()!);
      }
    } finally {
      this.pumping = false;
    }
  }

  /** SA-26: the pump's next slice, after the loop's other work (`setImmediate`, unref'd: never what keeps a process up). */
  private nextSlice(): void {
    if (this.sliceScheduled) return;
    this.sliceScheduled = true;
    const t = setImmediate(() => { this.sliceScheduled = false; this.pump(); });
    t.unref?.();
  }

  /** No more work: a pending retry cancelled (the server's stop). The journal keeps what was not applied. */
  close(): void {
    this.closed = true;
    this.retry?.cancel();
    this.retry = null;
  }

  // ---- one result ----

  /** SA-11c P2: the journal line `p` settles, to delete in the transaction that settles it (none for one held in memory). */
  private journalRow(p: Pending): number[] {
    const row = this.rows.get(p);
    return row === undefined ? [] : [row];
  }

  private step(p: Pending, staleRetried = false): 'done' | 'wait' {
    const r = p.result;
    // LATER 1781 (design v3.2 s3, V): the store's voids, read ONCE for this report
    let voidSet: Set<string> | undefined;
    const voided = (): Set<string> => (voidSet ??= new Set((this.o.store.voids?.() ?? []).map((v) => voidKey(v.match))));
    // A void takes the whole match: what arrives after it is left out, before any other test of it (the void gave the ante
    // back, so nothing is repaid either: `repayRejectedEnd` passes a voided match by)
    const limited = excludedBy(r, p.game, this.o.store.ladderFourFromMs(), this.o.passwordGames);   // OWNER-QUEUE 25: the store's cutoff
    const excluded = voided().has(voidKey(r.match)) ? { limit: 'voided' as const, why: 'the match was voided before this result arrived' } : limited;
    if (excluded !== null) {
      // LATER 1781 (design v3.2 s4): an excluded final or emptied end's +15, committed before its excluded line
      const owed = this.repayRejectedEnd(p, voided, 'excluded last round');
      if (owed !== null) return this.wait(p, owed);
      this.log({ level: 'info', msg: 'result not counted', kind: r.kind, match: r.match, seq: p.seq, why: excluded.why });
      const at = this.now();
      // A voided match's round keeps its signals (the void line of its match in the same ledger says it was voided)
      const signals = excluded.limit === 'voided' && limited === null && r.kind === 'round' ? this.recorder.lines(p.seq, r, p.game, at) : [];
      const line: ExcludedLine = {
        kind: 'excluded', seq: p.seq, result: r.kind, match: { ...r.match }, round: r.kind === 'round' ? r.round : 'end', ...excluded,
        accounts: (r.seats as readonly { account: number }[]).map((s) => s.account), game: ledgerGame(p.game), at,
        ...(p.host ? { host: p.host.hostId } : {}),
      };
      try {
        this.o.store.changeResults({ add: [{ file: RESULTS_AUDIT_FILE, lines: [line, ...signals].map((e) => JSON.stringify(e)) }], remove: this.journalRow(p) });
      } catch (e) {
        return this.wait(p, e);                                  // SA-11c P2: the line and the delete wait together
      }
      if (signals.length > 0) this.recorder.written(p.seq, r, signals, [], at, p.host?.hostId);
      return 'done';
    }
    const bound = outOfBounds(r, p.game);
    if (bound !== null) return this.deadEnd(p, voided, bound);  // LATER 1781 (design v3.2 s4)
    let plan: ResultPlan | 'refused';
    try {
      plan = this.plan(p, voided);
    } catch (e) {
      // A retired seat may require a database read. Busy storage is retriable, exactly as for a write.
      if (e instanceof StoreError && !DEAD_CODES.has(e.code)) return this.wait(p, e);
      return this.deadEnd(p, voided, `not applicable: ${String(e)}`);
    }
    if (plan === 'refused') {
      this.log({ level: 'info', msg: 'result already applied or out of order: refused whole', kind: r.kind, match: r.match, seq: p.seq });
      const remove = this.journalRow(p);
      if (remove.length > 0) {
        try {
          this.o.store.changeResults({ remove });
        } catch (e) {
          // nothing of it to write: its line stays, and the next open's replay refuses it again
          this.log({ level: 'error', msg: 'a refused result\'s journal line not deleted (refused again at the next open)', seq: p.seq, error: String(e) });
        }
      }
      return 'done';
    }
    // SVC-23b: a counted round's signals, one line a seat, with its entries (research 264 §5); SA-11c P2: in its commit
    const at = this.now();
    const signals = r.kind === 'round' ? this.recorder.lines(p.seq, r, p.game, at) : [];
    try {
      this.o.store.applyResult(plan.changes, {
        add: [{ file: RESULTS_AUDIT_FILE, lines: [...plan.entries, ...signals].map((e) => JSON.stringify(e)) }], remove: this.journalRow(p),
      });
    } catch (e) {
      if (e instanceof StoreError && e.code === 'stale' && !staleRetried) {
        this.log({ level: 'warn', msg: 'results store stale: re-read and retried', seq: p.seq });
        try {
          this.o.store.reload();
        } catch (re) {
          return this.wait(p, re);
        }
        return this.step(p, true);
      }
      if (e instanceof StoreError && DEAD_CODES.has(e.code)) return this.deadEnd(p, voided, `the store refused the change: ${e.message}`);
      return this.wait(p, e);
    }
    this.failures = 0;
    this.o.afterCommit?.();
    // MS-4 (MS.R4, the spec's B2): the fold's join -- the match row its room + serial + startedAt names counted; never the record
    if (r.kind === 'match' && this.o.store.markMatchCounted) {
      try { this.o.store.markMatchCounted(r.match); } catch (e) { this.log({ level: 'error', msg: "a counted match's row not marked counted", match: r.match, error: String(e) }); }
    }
    this.recorder.written(p.seq, r, signals, plan.entries, at, p.host?.hostId);
    this.o.ladder?.markStale();
    if (r.kind === 'round' && this.o.tell) {
      // These values were committed together. A second read could fail after the journal row was removed.
      this.o.tell(r.seats.map((s, i) => seatToldAt(this.o.ladder, s.account, plan.ratings[i]!)), r);
    }
    this.log({ level: 'info', msg: 'result applied', kind: r.kind, match: r.match, round: r.kind === 'round' ? r.round : 'end', seq: p.seq });
    return 'done';
  }

  /** An I/O failure (or an unknown one): the result kept at the head, a retry after a growing delay, the operator told. */
  private wait(p: Pending, e: unknown): 'wait' {
    this.failures++;
    const delay = Math.min(RESULTS_RETRY_FIRST_MS * 2 ** (this.failures - 1), RESULTS_RETRY_MAX_MS);
    this.log({ level: 'error', msg: 'results store failing: the result kept at the head, later results waiting', seq: p.seq, retryMs: delay, failures: this.failures, error: String(e) });
    const timer = this.o.timer ?? ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return { cancel: () => clearTimeout(t) };
    });
    this.retry = timer(() => { this.retry = null; this.pump(); }, delay);
    return 'wait';
  }

  /**
   * A result to the dead letters, its journal line deleted in the same transaction (SA-11c P2), the operator told; the
   * queue goes on. Answers whether it was written (not: the result waits at the head, `step`).
   */
  private dead(p: Pending, why: string): boolean {
    this.log({ level: 'error', msg: 'result dead-lettered', kind: p.result.kind, match: p.result.match, seq: p.seq, why });
    try {
      this.o.store.changeResults({ add: [{ file: RESULTS_DEAD_FILE, lines: [JSON.stringify({ at: this.now(), why, ...p })] }], remove: this.journalRow(p) });
      return true;
    } catch (e) {
      this.log({ level: 'error', msg: 'dead-letter line not written', seq: p.seq, error: String(e) });
      return false;
    }
  }

  /**
   * The result's change and its audit entries, or `'refused'` when an account's mark refuses it (research 155 §4.2). An
   * genuinely unknown account throws (`not-found`): the result is dead-lettered, never applied in part.
   */
  private plan(p: Pending, voided: () => Set<string>): ResultPlan | 'refused' {
    const r = p.result;
    const mark = markOf(p.seq, r);
    const records = new Map<number, AccountStatsRecord>();
    /** SVC-23a: whether each account was rated once already, and whether its stored record is one the server wrote. */
    const flags = new Map<number, { ratedOnce: boolean; blank: boolean }>();
    /** LATER 1781 (design v3.2 s1): each account's list, from its committed `lastAudit` (the record already loaded). */
    const lists = new Map<number, AnteOpen[]>();
    for (const s of r.seats) {
      const account = scoringRecord(this.o.store, s.account);
      if (markRefuses(account.lastResult, mark)) return 'refused';
      const stats = account.stats;
      records.set(s.account, decodeAccountStats(stats));
      flags.set(s.account, { ratedOnce: account.ratedOnce === true, blank: stats[0] !== RECORD_VERSION_E });
      // main's d8e1472710: `scoringRecord` carries no `lastAudit`; the list is the live account's (a retired one holds none)
      // A voided match's entry goes: the void gave its ante back, and no result of it comes here to close it
      lists.set(s.account, anteOpenOf(this.o.store.account(s.account)?.lastAudit).filter((e) => !voided().has(voidKey(e.match))));
    }
    // An entry's two SVC-23a marks, present only when true (research 264 §3): the record was not the server's before it.
    const blank = (id: number): { blank?: true } => (flags.get(id)!.blank ? { blank: true } : {});
    // LATER 1781 (design v3.2 s2): the list copied whole onto every entry, any match, any kind, once it holds any state
    const listed = (list: readonly AnteOpen[]): { anteOpen?: AnteOpen[] } => (list.length > 0 ? { anteOpen: list.map((e) => ({ match: { ...e.match }, state: e.state })) } : {});
    const at = this.now();
    // SA-8d: a host's result names its host on each entry (the ledger's line and the account's `lastAudit`)
    const host = p.host ? { host: p.host.hostId } : {};
    const ratings: number[] = [];
    const changes: ResultChange[] = [];
    const entries: AuditEntry[] = [];
    if (r.kind === 'round') {
      // LATER 1781 (R305 / R307 / R314; design v3.2 s3): r0001's per-round result every round; each seat's ante decided by
      // its account's committed `anteOpen` (`anteRowOf`) and handed to the chain as its final ante (`anteOverride`)
      const members = anteCarried(r);
      const posting = withRatings(r, (a) => records.get(a)!.rating);
      const entryOf = (s: { account: number }): AnteOpen['state'] | undefined => lists.get(s.account)!.find((e) => sameMatch(e.match, r.match))?.state;
      const anyState = r.seats.some((s) => entryOf(s) !== undefined);
      const isVoided = voided().has(voidKey(r.match));           // false here (`step` left a voided match's result out); row V's guard
      const decisions = posting.seats.map((s, i) => anteRowOf({
        members, voided: isVoided, emptied: r.emptied === true, matchOver: posting.matchOver, roundsPlayed: r.roundsPlayed,
        adj: anteAdjustment(posting, s), ghostOrSpectator: s.ghost || s.spectator, entry: entryOf(r.seats[i]!), anyState,
        paidOnly: this.o.anteReturnPaidOnly ?? ANTE_RETURN_PAID_ONLY_OWNER, firstRoundOnly: ANTE_CHARGED_IN_FIRST_ROUND_ONLY_OWNER,
        repaidOnAbandon: ANTE_REPAID_ON_ABANDON_OWNER === 'repaid',
      }));
      const anteOverride = decisions.map((d) => d.ante);
      // a report with the members: the chain with every seat's final ante (rows V, C-G); without them: live (A'), with a
      // payer's +15 through the floor and cap (A, a ghost's and a spectator's too: `ratingsRepaid`'s override)
      const rated: (SeatRating & { ante?: number })[] = members
        ? ratingsPosted({ ...posting, anteOverride })
        : anteOverride.some((x) => x !== 0)
          ? ratingsRepaid({ ...posting, anteOverride }, () => false)
          : ratingsAfterRound(posting);
      r.seats.forEach((s, i) => {
        const out = rated[i]!;
        const before = records.get(s.account)!;
        const { account: _account, id: _id, ...seat } = s;
        // SVC-23a: rated above 0 -- a seat on a side, not a ghost (D:L76717) -- sets the one-way flag; the entry says so once.
        const ratedAbove0 = out.result > 0;
        ratings.push(ratedAbove0 ? out.rating : before.rating);
        // LATER 1781 (design v3.2 s2, D6): the seat's list after its row; `paid` only when the -15 was posted (written)
        const d = decisions[i]!;
        const list = d.state === null || (d.paidIfPosted && !ratedAbove0) ? lists.get(s.account)! : anteOpenAfter(lists.get(s.account)!, r.match, d.state);
        lists.set(s.account, list);
        const audit: AuditEntry = {
          mark, account: s.account, kind: 'round', at, ...host, game: ledgerGame(p.game),
          input: {
            roundsPlayed: r.roundsPlayed, sealRoundWins: r.sealRoundWins, terroristRoundWins: r.terroristRoundWins, winner: r.winner, emptied: r.emptied,
            ...(r.matchOver !== undefined ? { matchOver: r.matchOver } : {}), seat,
          },
          rating: { before: before.rating, after: out.rating, result: out.result },
          ...(members ? { ante: out.ante ?? 0 } : out.ante ? { ante: out.ante } : {}),   // LATER 1781: the seat's ante
          ...listed(list),
          ...(ratedAbove0 && !flags.get(s.account)!.ratedOnce ? { firstRated: true } : {}), ...blank(s.account),
        };
        // The local result above 0 is written into +0x04 (D:L75801-75804); 0 (out of the calculator) leaves the record.
        changes.push({ accountId: s.account, ...(ratedAbove0 ? { stats: encodeAccountStats({ ...before, rating: out.rating }), rated: true } : {}), mark, audit });
        entries.push(audit);
      });
      return { changes, entries, ratings };
    }
    for (const s of r.seats) {
      const before = records.get(s.account)!;
      const outcome: MatchOutcome = {
        side: s.side, spectator: false, gameType: r.gameType, respawn: r.respawn, comeFromLan: COME_FROM_LAN_ADAPTATION,
        clockMs: s.playedMs, block: s.block,
        // A leaver's match as it stood when it left (LEAVE_COST_OWNER), else the match's end.
        roundsPlayed: (s.stood ?? r).roundsPlayed, sealRoundWins: (s.stood ?? r).sealRoundWins, terroristRoundWins: (s.stood ?? r).terroristRoundWins,
      };
      const after = applyMatch(before, outcome);
      const counters: Record<string, { before: number; added: number }> = {};
      for (const k of SUMS) counters[k] = { before: before[k], added: after[k] - before[k] };
      const { account: _account, ...seat } = s;
      const audit: AuditEntry = {
        mark, account: s.account, kind: 'match', at, ...host, game: ledgerGame(p.game),
        input: { gameType: r.gameType, roundsPlayed: r.roundsPlayed, sealRoundWins: r.sealRoundWins, terroristRoundWins: r.terroristRoundWins, seat },
        counters,
        // The bonus objectives (a 10-bit sum since r0004, LATER 1776), the hit percentage (a running mean) and the games.
        before: { bonusObjectives: before.bonusObjectives, hitPercent: before.hitPercent, games: before.games },
        after: { bonusObjectives: after.bonusObjectives, hitPercent: after.hitPercent, games: after.games },
        ...listed(lists.get(s.account)!),                        // LATER 1781 (design v3.2 s3): no ante; the list unchanged
        ...blank(s.account),
      };
      changes.push({ accountId: s.account, stats: encodeAccountStats(after), mark, audit });
      entries.push(audit);
    }
    return { changes, entries, ratings };
  }

  /**
   * LATER 1781 (design v3.2 s4): a result dead-lettered in `step` -- a final or emptied end's +15 first
   * (`repayRejectedEnd`), then its dead letter; an I/O failure of the repay keeps it at the head.
   */
  private deadEnd(p: Pending, voided: () => Set<string>, why: string): 'done' | 'wait' {
    const owed = this.repayRejectedEnd(p, voided, 'dead last round');
    if (owed !== null) return this.wait(p, owed);
    return this.dead(p, why) ? 'done' : this.wait(p, 'the dead letter not written');
  }

  /**
   * LATER 1781 (design v3.2 s4; ours, `RATING_HISTORY_ABSENT_ADAPTATION`): a final (`matchOver`) or emptied round that reaches
   * the worker at its place in the queue and is dead-lettered or excluded -- each seat gets the +15 that row F (a final:
   * the chain's own ante +15 and, under `ANTE_RETURN_PAID_ONLY_OWNER`, `paid`) or row H (an emptied end: `paid`) would have
   * posted, not a ghost or a spectator, the match not voided (V), at that round's own mark; no new entitlement (a seat that
   * would have paid in it pays nothing). One store change, kind 'round' with `input.anteRepay`, the seat's entry `closed`,
   * no other seat written; the exclusions: an account gone is skipped, an account on two seats repaid once, a store refusal
   * with a dead code lets the dead letter proceed (the -15 kept, logged). Answers the I/O failure to wait on, or null.
   */
  private repayRejectedEnd(p: Pending, voided: () => Set<string>, why: string): unknown {
    const r = p.result;
    if (r.kind !== 'round' || !(r.matchOver === true || r.emptied)) return null;
    if (voided().has(voidKey(r.match))) return null;
    if (r.emptied && ANTE_REPAID_ON_ABANDON_OWNER !== 'repaid') return null;
    const mark = markOf(p.seq, r);
    const paidOnly = this.o.anteReturnPaidOnly ?? ANTE_RETURN_PAID_ONLY_OWNER;
    const at = this.now();
    const host = p.host ? { host: p.host.hostId } : {};
    const changes: ResultChange[] = [];
    const done = new Set<number>();
    for (const s of r.seats) {
      if (s.spectator || s.ghost || done.has(s.account)) continue;
      const account = this.o.store.account(s.account);
      if (!account || markRefuses(account.lastResult, mark)) continue;          // gone, or applied already
      const list = anteOpenOf(account.lastAudit);
      const e = list.find((x) => sameMatch(x.match, r.match))?.state;
      const owed = r.emptied
        ? e === 'paid'
        : e !== 'closed' && anteAdjustment({ roundsPlayed: r.roundsPlayed, matchOver: true }, { joinMark: s.joinMark ?? -1, spectator: false, ghost: false }) > 0
          && (e === 'paid' || !paidOnly);
      if (!owed) continue;
      done.add(s.account);
      const before = decodeAccountStats(this.o.store.accountStats(s.account));
      const result = postedResult(0, before.rating, RATING_ANTE);
      const after = result > 0 ? result : before.rating;
      const audit: AuditEntry = {
        mark, account: s.account, kind: 'round', at, ...host, input: { anteRepay: why },
        rating: { before: before.rating, after, result }, ante: RATING_ANTE, anteOpen: anteOpenAfter(list, r.match, 'closed'),
      };
      changes.push({ accountId: s.account, ...(result > 0 ? { stats: encodeAccountStats({ ...before, rating: after }) } : {}), mark, audit });
    }
    if (changes.length === 0) return null;
    try {
      this.o.store.applyResult(changes, { add: [{ file: RESULTS_AUDIT_FILE, lines: changes.map((c) => JSON.stringify(c.audit)) }] });
    } catch (e) {
      if (e instanceof StoreError && DEAD_CODES.has(e.code)) {
        this.log({ level: 'error', msg: 'ante repay refused by the store: the -15 kept', why, seq: p.seq, accounts: changes.map((c) => c.accountId), error: String(e) });
        return null;
      }
      if (e instanceof StoreError && e.code === 'stale') {
        try { this.o.store.reload(); } catch { /* the retry re-reads */ }
      }
      this.log({ level: 'error', msg: 'an ante repay not committed: the result kept at the head', why, seq: p.seq, error: String(e) });
      return e ?? new Error('the ante repay not committed');
    }
    this.o.ladder?.markStale();
    this.log({ level: 'info', msg: 'ante repaid', why, seq: p.seq, accounts: changes.map((c) => c.accountId) });
    return null;
  }

  // ---- the journal and the ledger ----

  /**
   * At open (research 155 §4.2): every account whose last audit entry's mark the ledger does not hold for it has that
   * entry appended -- the line a crash between the commit and the append cut off (SA-11c P2: only an older build's, its
   * ledger imported; the worker now writes both in one commit) -- so the ledger holds each line exactly once. SVC-23b:
   * "holds" anywhere, not only as its last line -- after a restore an account's entry is an older line under the abandoned
   * history's, already there (research 264 §7); the ledger's highest counter is kept for the counter's start (`replay`),
   * and its lines (and the flags') seed the flags' evaluator. SVC-23g: first, a restore's marker the store still owes (a
   * crash after the restore's commit) is appended, once (`settleRestores`); "holds" needs no marker -- a restored
   * account's entry is at its restored mark, a counter no abandoned line of it holds (research 264 §5.6).
   */
  private reconcile(): void {
    const markers = this.o.store.settleRestores?.() ?? 0;
    if (markers > 0) this.log({ level: 'warn', msg: 'restore marker appended to the audit ledger at open (a crash cut it after the restore)', markers });
    const held = new Set<string>();
    const key = (account: number, m: ResultMark): string => `${account}:${m.seq}:${m.match.room}:${m.match.serial}:${m.match.startedAt}:${m.round}`;
    let top = 0;
    const now = this.now();                                      // the flags' window: older lines seed no meeting, rise or flag
    for (const { line } of this.o.store.resultsRows(RESULTS_AUDIT_FILE)) {
      try {
        const x = JSON.parse(line) as Record<string, unknown>;
        const e = x as unknown as AuditEntry;
        const seq = x['seq'];
        if (typeof e.account === 'number' && e.mark && typeof e.mark.seq === 'number') {
          held.add(key(e.account, e.mark));
          top = Math.max(top, e.mark.seq);
        } else if (typeof seq === 'number') {
          top = Math.max(top, seq);                              // an excluded line's, a signals line's counter
        }
        this.recorder.seed(x, now);
      } catch { /* a line no entry: the ledger is the operator's to read; it is never rewritten */ }
    }
    const owed = this.o.store.accountsResults()
      .filter((a) => !held.has(key(a.id, a.lastResult)))
      .sort((x, y) => x.lastResult.seq - y.lastResult.seq || x.id - y.id);
    if (owed.length > 0) {
      this.o.store.changeResults({ add: [{ file: RESULTS_AUDIT_FILE, lines: owed.map((a) => JSON.stringify(a.lastAudit)) }] });
      for (const a of owed) this.recorder.seed(a.lastAudit, now);
      this.log({ level: 'warn', msg: 'audit ledger reconciled at open', lines: owed.length });
    }
    for (const a of this.o.store.accountsResults()) top = Math.max(top, a.lastResult.seq);
    this.ledgerTop = top;
    this.recorder.seeded(now);
  }

  /**
   * At open: the journal's results queued again in order and applied (the mark makes a replay of an applied one
   * harmless); the counter set above every stored mark, every journaled result and (SVC-23b) every counter the ledger
   * holds (`reconcile`'s `ledgerTop`). An unreadable line (SA-11c: a torn one an older build's file held, imported) goes
   * to the dead letters, its line deleted in the same transaction.
   */
  private replay(): void {
    let top = this.ledgerTop;
    for (const { id, line } of this.o.store.resultsRows(RESULTS_JOURNAL_FILE)) {
      let p: Pending;
      try {
        p = JSON.parse(line) as Pending;
        if (!Number.isSafeInteger(p.seq) || !p.result || !p.game) throw new Error('not a journal line');
        if (p.host !== undefined && (!isHostBlock(p.host) || !p.result.match)) throw new Error('not a host result\'s journal line');
      } catch (e) {
        this.log({ level: 'error', msg: 'results journal: an unreadable line dead-lettered', error: String(e) });
        try {
          this.o.store.changeResults({ add: [{ file: RESULTS_DEAD_FILE, lines: [JSON.stringify({ at: this.now(), why: 'an unreadable journal line', line })] }], remove: [id] });
        } catch (we) {
          this.log({ level: 'error', msg: 'an unreadable journal line not dead-lettered: kept (the next open tries again)', error: String(we) });
        }
        continue;
      }
      // SA-8 P4: a host line re-verified before it is applied -- its signature and its result the signed raw's (L1: a
      // host-less line checked too, under the split)
      const why = this.o.checkHost ? this.o.checkHost(p.host ? { result: p.result, host: p.host } : { result: p.result }) : null;
      top = Math.max(top, p.seq);
      if (why !== null) {
        if (!p.host) {
          this.rows.set(p, id);
          // P4's review L2: its dead letter not written -- the line kept in the journal (the next open checks it again)
          this.dead(p, why);
          this.rows.delete(p);
          continue;
        }
        this.log({ level: 'error', msg: 'host result dead-lettered', why, hostId: p.host.hostId, game: p.result.match.room, key: p.result.kind === 'round' ? p.result.round : 'end' });
        // its seen row forgotten in the same transaction: the journal's line was not the host's, so the host's own resend
        // is taken again; P4's review L2: not written, the line kept in the journal (the next open checks it again)
        try {
          this.o.store.changeResults({ ...this.deadHostChange(why, p.host, null), remove: [id], forget: [hostResultKeyOf(p.host.hostId, p.result)] });
        } catch (e) {
          this.log({ level: 'error', msg: 'dead-letter line not written', hostId: p.host.hostId, error: String(e) });
        }
        continue;
      }
      this.queue.push(p);
      this.rows.set(p, id);
    }
    this.nextSeq = top + 1;
    this.hostLinesOwed = this.queue.some((p) => p.host !== undefined);  // settled by the first pump, before any line
    if (this.queue.length > 0) {
      this.log({ level: 'info', msg: 'results journal replayed at open', results: this.queue.length });
      this.pump();
    }
  }

  /**
   * SA-8a, SA-8d: every host line journaled has its seen row and its proof. The worker writes the three in one
   * transaction (`submit`), so only a journal an older build left (imported at schema 7, a crash between its line and
   * the two after it) can lack one; the open adds them, once, in one transaction, before any line is applied. The
   * review's finding 2: not written, the operator is told and nothing is applied -- the queue waits, retried as an I/O
   * failure (`pump`), so no host line is applied without its seen row and its proof. Answers the failure, or null.
   */
  private settleHostLines(): unknown {
    const hosts = this.queue.filter((p) => p.host !== undefined);
    if (hosts.length === 0) return null;
    const at = this.now();
    try {
      const held = new Set(proofsOf(this.o.store.resultsRows(RESULTS_HOSTS_FILE).map((r) => r.line)).map(proofKey));
      const missing = hosts.filter((p) => !held.has(proofKey(proofOf(p, 0))));
      const seen: HostSeenNote[] = this.o.store.noteHostResults
        ? hosts.map((p) => ({ key: hostResultKeyOf(p.host!.hostId, p.result), outcome: 'journaled', at, facts: hostResultFactsOf(p.result, p.game) }))
        : [];
      this.o.store.changeResults({ ...(missing.length > 0 ? { add: [{ file: RESULTS_HOSTS_FILE, lines: missing.map((p) => JSON.stringify(proofOf(p, at))) }] } : {}), seen });
      if (missing.length > 0) this.log({ level: 'warn', msg: 'host results\' proof added at open (a crash cut it after the journal\'s line)', results: missing.length });
      return null;
    } catch (e) {
      this.log({ level: 'error', msg: 'host results\' seen rows and proof not written at open: the queue waits', results: hosts.length, error: String(e) });
      return e ?? new Error('the host lines not settled');
    }
  }
}
