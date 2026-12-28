/**
 * SVC-13a (web sprint 10, W10.R2; research 261 §8, research 155 §2.1 R155.5-R155.7): the rating's change at a round's
 * end, computed as the original's client computes it -- the client's Elo over the two teams, no server formula. Pure:
 * no store, no room, no clock; nobody calls it yet (SVC-13 and SVC-07 wire it).
 *
 * Sources: the retail decompilation `socom2_game.elf.decomp.c` (`D:L<n>`), cited, never pasted; the ELF's instructions
 * read by address where the decompiled text leaves a precision or an order open (0x2253c0-0x2256ec, 0x2397f0-0x239b84,
 * 0x239d40-0x23a020, 0x2c2dc0-0x2c2e24).
 *
 * - **When.** The exit state's leave (`FUN_002232a0`) calls `FUN_002253c0` with respawn off (game +0xdc) and
 *   `ComeFromLan` 0 (D:L75798), and writes a result above 0 into the record's +0x04 and posts it (D:L75801-75804): every
 *   round's end, the game over included (research 261 §3; research 155 §4.1 for the order beside the career fold).
 *   Deciding that is the caller's; this module computes the round. LATER 1781 (research 261 s8.7; R305 / R307): the
 *   server posts every round's result through `ratingsPosted`, which adds r0004's ante, floor and cap to it (r0004 itself
 *   posts the calculator only at the match's end; the per-round posting with the ante is ours, `RATING_ANTE_PER_ROUND_OWNER`);
 *   `ratingsAfterRound` stays r0001's calculator.
 * - **The calculator** (`FUN_002253c0` D:L76661-76768): nothing for a local spectator (D:L76690-76691); two sides, the
 *   SEALs (id 0) with game +0x120's round wins and the Terrorists (id 8) with +0x124's, the winner flag "game +0x128 is 0"
 *   on the SEALs and its opposite on the Terrorists (D:L76699-76704) -- so a round with no winner is scored as a
 *   Terrorist win; the rounds played, game +0x11c (D:L76700); every player of the list on a side who is not a ghost of
 *   the round (actor +0xfd2, D:L76717; the side tests D:L76719-76721), with his published rating (`FUN_002c3500`
 *   D:L164888-164910, converted `cvt.s.w`, ELF 0x225580) and his match score (actor +0x580, a signed short floored at 0,
 *   D:L76734-76737, ELF 0x225558-0x225564); no result unless both sides hold a player (D:L76747).
 * - **The arithmetic** (`FUN_00239d40` D:L86199-86280): `ratingsAfterRound`'s steps, each cited where it is done.
 * - **The local result** (D:L76752-76759): the player's own new rating, rounded `(int)(new + 0.5)`; halved toward the
 *   record's rating for a join in progress -- `localRating`.
 *
 * The team mode (the calculator's byte +8: one rating a side, K 50, the sides from 1118.0 and 982.0, D:L76703-76704,
 * D:L86256-86270, D:L86062-86069) is dead: the constructor clears the byte (`FUN_0023a2c0` D:L86400) and the caller
 * clears it again (D:L76702); nothing sets it. It is not transcribed.
 *
 * `FUN_001b3620` (D:L32990-32996) is a fabs -- the sign bit cleared. `FUN_00239d40` calls it twice, on the shares' sum
 * less the pot (D:L86263) and on the sum of the changes (D:L86276), and uses neither result: an assertion's remains, no
 * effect on any rating. No stand-in is needed; nothing here computes it.
 */

import { f32 as chop } from '@s2u/scene';
import type { Side } from './accountStats';

/** The floor of a new rating (`FUN_002397f0` D:L86052-86055; ELF 0x2398f4 loads 200.0, 0x23991c `c.olt.s`). */
export const RATING_FLOOR = 200;

/** K = 3 x the players in the calculator (`FUN_00239d40` D:L86266; ELF 0x239f80-0x239f88). */
export const RATING_K_PER_PLAYER = 3;

/**
 * RATING_ROUNDING_READING: every single-precision step of the calculator (`add.s`, `sub.s`, `mul.s`, `div.s`, `cvt.s.w`;
 * ELF 0x239df8-0x239f60, 0x239824-0x239828, 0x239888-0x239950, 0x2399e0-0x239a60, 0x239ab8-0x239b10, 0x225618,
 * 0x225694-0x225698) is rounded toward zero, the EE FPU's rounding as research 111 §1.4 reads it -- the same reading as
 * the fold's `STATS_FOLD_ROUNDING_READING`, not measured on these functions. An ordinary round depends on it: one SEAL
 * against two Terrorists, all at 1000, round 1, the Terrorists winning with match scores 3 and 6 -- the score-3
 * Terrorist's new rating is 1001.4999 under chop (1001 posted) and 1001.5 to nearest (1002). That round played on the
 * local stack and its posts read (ONL-32) would settle it.
 */
export const RATING_ROUNDING_READING = 'chop' as const;

/**
 * RATING_EXPECTATION_SOFTFLOAT_READING: the expectation's power, add and divide are done in double precision by the
 * soft-float helpers `FUN_002397f0` calls (D:L86040-86044; ELF 0x239834-0x23986c): `FUN_001a0720` (single to double),
 * `FUN_001b3898` with 10.0 (0x4024000000000000) and the exponent, `FUN_001a0b58` with 1.0, `FUN_001a0ea0` with 1.0,
 * `FUN_001a12d8` (double to single) -- read as `pow(10, d)`, `1 + x`, `1 / x` and the conversion by their shape and their
 * constants only, not traced through (research 155 §9). Transcribed as IEEE double steps rounded to nearest (JavaScript's
 * own `Math.pow`, `+`, `/`) and `Math.fround` for the conversion. The s4 trace fixes E = 0.5 at equal means (R155.6);
 * nothing measures an unequal pair -- a round between unequal ratings posted by the original (ONL-32), or a call trace
 * of the helpers, would: e.g. one against one at 1400 and 1000, round 1, the 1400 side winning, posts 1401 and 999.
 */
export const RATING_EXPECTATION_SOFTFLOAT_READING = 'double, to nearest' as const;

/**
 * RATING_SPECTATOR_OUT_PLACEHOLDER: a spectator is in no side of the calculator and gets no result -- a stand-in for an
 * unread fact. The original's own spectator test is on the local player only (`FUN_002c2fd0` D:L76690-76691, the player
 * state's bit 0x10000 or the valve at 0x44f370, D:L164609-164645); the calculator takes every player whom the side tests
 * (`FUN_002c31d0` / `FUN_002c30b0`, the team word against 0x40000001 / 0x80000100, D:L164723-164767, D:L164662-164706)
 * put on a side. Whether a spectator's team word answers either test on the other consoles is not read. Our rooms seat
 * no spectator on a side today (SVC-07a's watchers), so the choice changes no rating the server computes now. Settled by
 * a read of who writes a spectator's team word, or by ONL-32's per-round posts from a round with a spectator seated.
 */
export const RATING_SPECTATOR_OUT_PLACEHOLDER = 'out' as const;

/** One seat of the round, as the calculator reads it (research 155 §4.2's `RoundResult`). */
export interface RatingSeat {
  /** The caller's key for the seat (an account, a room id). */
  id: string;
  /** The side (`FUN_002c31d0` SEAL / `FUN_002c30b0` Terrorist), or null on neither. */
  side: Side | null;
  /**
   * The rating: the published one the calculator reads (the player state's +8, `FUN_002c3500`), which each client
   * refreshes from its own record (`FUN_002c5360` D:L166208-166209), and the record's +0x04 the half reads
   * (D:L76758-76759) -- one value on our server, which holds one rating an account.
   */
  rating: number;
  /** The match score (actor +0x580, the match block's +0x3c): a signed short, floored at 0 (D:L76734-76737). */
  score: number;
  /** Joined the game in progress: the player state's +0x43 is not -1 (`FUN_002c2dc0` D:L164486-164513). */
  joinedInProgress: boolean;
  /** Spectates: no result (D:L76690-76691) and out of the sides (`RATING_SPECTATOR_OUT_PLACEHOLDER`). */
  spectator: boolean;
  /** A ghost of this round (actor +0xfd2, the exit state's copy of +0xfd1, D:L76148): out of the calculator (D:L76717). */
  ghost: boolean;
}

/** What a round's end hands the rating (research 155 §4.2). */
export interface RoundResult {
  /** Game +0x11c: the rounds played, this one included (D:L150648-150649; D:L76700). */
  roundsPlayed: number;
  /** Game +0x120 / +0x124: each side's round wins (D:L76703-76704). */
  sealRoundWins: number;
  terroristRoundWins: number;
  /** Game +0x128: the round's winner -- 0 the SEALs, 8 the Terrorists, any other value none (research 91 §9). */
  winner: Side | null;
  /**
   * LATER 1781 (4), ours: the round a leave emptied, or one that never began (`RoomRoundResult.emptied`); absent, not emptied.
   * No calculator, the ante alone.
   */
  emptied?: boolean;
  /** Every player of the game's list, in its order (the order of the float sums, D:L76713-76746). */
  seats: readonly RatingSeat[];
}

/** One seat's rating after the round. */
export interface SeatRating {
  id: string;
  /** The rating before the round (the seat's). */
  before: number;
  /** The seat's share of its side's part (`FUN_00239980`), or null when it is not in the calculator. */
  share: number | null;
  /** The new rating in single precision, floored (`FUN_002397f0` +0x14), or null when it is not in the calculator. */
  computed: number | null;
  /** `FUN_002253c0`'s return for this seat: the local result, 0 for none. */
  result: number;
  /** The rating after the round: the result when above 0 (D:L75801), else the rating before. */
  rating: number;
}

/**
 * The two roundings `RATING_ROUNDING_READING` chooses between: toward zero (the reading) and to nearest (the other
 * hypothesis it names). Only PROVE-1's scorer (`tools/prove-results.ts`, research 267) asks for `'nearest'`, to show the
 * other mode's value beside a post; every caller of the server takes the reading.
 */
export type RatingRounding = 'chop' | 'nearest';

/** The rounding of the call in progress: `ratingsAfterRound` sets it for its own duration and restores it. */
let rounding: RatingRounding = RATING_ROUNDING_READING;

/**
 * `x` to single precision rounded toward zero (`RATING_ROUNDING_READING`; `@s2u/scene` `f32`, LATER 1857 phase 1), or
 * to nearest when the call asks it.
 */
function f32(x: number): number {
  return rounding === 'nearest' ? Math.fround(x) : chop(x);
}

/** `cvt.s.w`: a signed 32-bit integer to single precision. */
const i2f = (n: number): number => f32(n | 0);

/** An unsigned 32-bit integer to single precision as the compiler converts it (ELF 0x225648-0x225674: halved, odd bit kept, doubled). */
function u2f(n: number): number {
  const u = n >>> 0;
  if (u < 0x80000000) return f32(u);
  const half = f32((u >>> 1) | (u & 1));
  return f32(half + half);
}

/** `cvt.w.s`: truncation toward zero. */
const toInt = (x: number): number => Math.trunc(x) | 0;

const F_HALF = 0.5;               // 0x3f000000 (ELF 0x239df8, 0x2399ac, 0x22560c, 0x22567c)
const F_400 = 400;                // 0x43c80000 (ELF 0x2397f4)
const F_FLOOR = RATING_FLOOR;     // 0x43480000 (ELF 0x239884, 0x2398f4)

/**
 * The factor by rounds played (`FUN_00239d40` D:L86234-86252): 11 -> 0.05, 9 -> 0.07, 7 -> 0.10, 5 -> 0.16, 3 -> 0.35,
 * any other count 0.05 -- the single-precision constants the ELF loads (0x239e78-0x239ef8: 0x3d4ccccd, 0x3d8f5c29,
 * 0x3dcccccd, 0x3e23d70a, 0x3eb33333).
 */
export function roundFactor(roundsPlayed: number): number {
  switch (roundsPlayed) {
    case 11: return Math.fround(0.05);
    case 9: return Math.fround(0.07);
    case 7: return Math.fround(0.1);
    case 5: return Math.fround(0.16);
    case 3: return Math.fround(0.35);
    default: return Math.fround(0.05);
  }
}

/**
 * A side's expectation (`FUN_002397f0` D:L86040-86044): `E = 1 / (1 + 10^((other mean - own mean) / 400))`, the
 * difference and the division in single precision (ELF 0x239824-0x239828), the rest the soft-float double steps
 * (`RATING_EXPECTATION_SOFTFLOAT_READING`).
 */
export function expectation(ownMean: number, otherMean: number): number {
  const d = f32(f32(otherMean - ownMean) / F_400);
  return Math.fround(1 / (1 + Math.pow(10, d)));
}

/**
 * The local result (`FUN_002253c0` D:L76754-76759): `(int)(new + 0.5)` in single precision (ELF 0x225608-0x225620);
 * for a join in progress, `old + (int)((float)(that - old) x 0.5)`, `old` the record's rating converted unsigned to
 * single and truncated back (ELF 0x225648-0x2256a8) -- the half truncated toward zero.
 */
export function localRating(computed: number, joinedInProgress: boolean, recordRating: number): number {
  const rounded = toInt(f32(F_HALF + computed));
  if (!joinedInProgress) return rounded;
  const old = toInt(u2f(recordRating));
  return (old + toInt(f32(F_HALF * i2f((rounded - old) | 0)))) | 0;
}

interface Entry { seat: RatingSeat; index: number; rating: number; score: number; share: number; computed: number }
interface Team { entries: Entry[]; wins: number; winner: boolean }

/** A side's sum of scores, an integer (`FUN_00239b20` D:L86124-86137). */
const scoreSum = (t: Team): number => t.entries.reduce((s, e) => (s + e.score) | 0, 0);

/** A side's mean rating: the ratings summed in the list's order, divided by the count (`FUN_00239a70` D:L86105-86121; ELF 0x239aa8-0x239b10). */
function meanRating(t: Team): number {
  let sum = 0;
  for (const e of t.entries) sum = f32(sum + e.rating);
  return f32(sum / u2f(t.entries.length));
}

/**
 * Each player's share of his side's part (`FUN_00239980` D:L86075-86102; ELF 0x239980-0x239a6c): 0 for every player of
 * a side whose scores sum under 1; on the losing side `(part x score) / S`; on the winning side
 * `0.5 + (score x (part - n x 0.5)) / S`.
 */
function shareOut(t: Team, part: number): void {
  const S = scoreSum(t);
  const n = t.entries.length;
  for (const e of t.entries) {
    if (S < 1) e.share = 0;
    else if (!t.winner) e.share = f32(f32(part * i2f(e.score)) / i2f(S));
    else e.share = f32(F_HALF + f32(f32(i2f(e.score) * f32(part - f32(F_HALF * i2f(n)))) / i2f(S)));
  }
}

/**
 * Each player's new rating (`FUN_002397f0` D:L86046-86059; ELF 0x2398c8-0x239950): `R + K x (share - E)`, E the side's
 * expectation against the other side's mean, floored at 200.
 */
function rateOut(t: Team, otherMean: number, K: number): void {
  const E = expectation(meanRating(t), otherMean);
  const k = i2f(K);
  for (const e of t.entries) {
    const v = f32(e.rating + f32(k * f32(e.share - E)));
    e.computed = v < F_FLOOR ? F_FLOOR : v;
  }
}

/**
 * Every seat's rating after a round, as each seat's own console computes its own (`FUN_002253c0`, `FUN_00239d40`):
 *
 * 1. the sides: the SEALs with their round wins and the winner flag `winner === 'seal'`, the Terrorists with theirs and
 *    the opposite flag -- a round with no winner is a Terrorist win (D:L76699-76704);
 * 2. every seat on a side, not a ghost (D:L76717) and not a spectator (`RATING_SPECTATOR_OUT_PLACEHOLDER`), with its rating
 *    and its score floored at 0 (D:L76734-76739); no result for anyone unless both sides hold one (D:L76747);
 * 3. the pot `0.5 x N` (D:L86232; ELF 0x239e10-0x239e20);
 * 4. the losing side's part `L = f x (pot x its round wins)` -- the ELF's order, pot times wins first (0x239f0c-0x239f18);
 *    the winning side's `W = pot - L` (D:L86253-86254);
 * 5. the shares (`shareOut`; the winners' first, D:L86261-86262);
 * 6. `K = 3 x N` (D:L86266);
 * 7. the winners' new ratings against the losers' mean, then the losers' against the winners' (`rateOut`,
 *    D:L86271-86274);
 * 8. each seat's local result (`localRating`, D:L76752-76759) -- 0 for a seat out of the calculator (D:L76688,
 *    `FUN_00239ca0` D:L86179-86196 not finding it) -- applied only above 0 (D:L75801).
 *
 * `mode` is the single-precision rounding of every step: the reading by default; `'nearest'` only for PROVE-1's report
 * of the other mode (`RatingRounding`).
 */
export function ratingsAfterRound(round: RoundResult, mode: RatingRounding = RATING_ROUNDING_READING): SeatRating[] {
  const was = rounding;
  rounding = mode;
  try {
    return rate(round);
  } finally {
    rounding = was;
  }
}

function rate(round: RoundResult): SeatRating[] {
  const seal: Team = { entries: [], wins: round.sealRoundWins | 0, winner: round.winner === 'seal' };
  const terrorist: Team = { entries: [], wins: round.terroristRoundWins | 0, winner: round.winner !== 'seal' };
  round.seats.forEach((seat, index) => {
    if (seat.ghost || seat.spectator || seat.side === null) return;
    const score = Math.max(0, (seat.score << 16) >> 16);
    const entry: Entry = { seat, index, rating: i2f(seat.rating), score, share: 0, computed: 0 };
    (seat.side === 'seal' ? seal : terrorist).entries.push(entry);
  });

  const inCalculator = new Map<number, Entry>();
  // Ours: an emptied round is nobody's to win. It can name both sides: a seat its player gave up on one side and came back from on the other.
  if (round.emptied !== true && seal.entries.length > 0 && terrorist.entries.length > 0) {
    const [winners, losers] = terrorist.winner ? [terrorist, seal] : [seal, terrorist];
    const N = seal.entries.length + terrorist.entries.length;
    const pot = f32(F_HALF * i2f(N));
    const L = f32(roundFactor(round.roundsPlayed | 0) * f32(pot * i2f(losers.wins)));
    const W = f32(pot - L);
    shareOut(winners, W);
    shareOut(losers, L);
    const K = (RATING_K_PER_PLAYER * N) | 0;
    const winnersMean = meanRating(winners), losersMean = meanRating(losers);
    rateOut(winners, losersMean, K);
    rateOut(losers, winnersMean, K);
    for (const e of [...seal.entries, ...terrorist.entries]) inCalculator.set(e.index, e);
  }

  return round.seats.map((seat, index) => {
    const e = inCalculator.get(index);
    const result = e ? localRating(e.computed, seat.joinedInProgress, seat.rating) : 0;
    return {
      id: seat.id,
      before: seat.rating,
      share: e ? e.share : null,
      computed: e ? e.computed : null,
      result,
      rating: result > 0 ? result : seat.rating,
    };
  });
}

// ---- LATER 1781: r0004's ante, floor and cap on the per-round posting (research 261 s8.7; R305 / R307) ----

/**
 * RATING_ANTE_PER_ROUND_OWNER (the owner's choice; ruling
 * R305; research 261 s6): A DEPARTURE, OURS -- neither r0001's nor r0004's rule. r0001 posts the calculator's result every
 * round with no ante (`FUN_002253c0`, D:L75801-75804); r0004 posts it only at the match's end, with the ante, the floor and
 * the cap (`FUN_002d4790`'s gate, 0x2d47c0-0x2d4818). The port keeps r0001's per-round posting and adds r0004's ante, floor and cap to it: `ratingsPosted` without r0004's gate.
 */
export const RATING_ANTE_PER_ROUND_OWNER = 'per round, with the ante' as const;

/**
 * The ante (research 261 s8.7; r0004 `FUN_002d4690`, its argument -15 at 0x2d4304 in the delay slot of the jal at 0x2d4300,
 * D4:L182942; returned as is at 0x2d473c / 0x2d4750, negated at 0x2d4764, D4:L183076): an INTEGER, -15 at a seat's first
 * round end of the match and +15 at the match's end -- no win or loss term, no float.
 */
export const RATING_ANTE = 15;
/** The floor of a non-zero posted rating when the ante is 0 or -15 (r0004 `FUN_002d4280` 0x2d4614 `slti` 85, 0x2d4624; D4:L183029-183031). */
export const RATING_POST_FLOOR = 85;
/** The floor of a non-zero posted rating when the ante is +15 (r0004 0x2d462c `slti` 100, 0x2d4638; D4:L183034-183035). */
export const RATING_POST_FLOOR_ANTE_PAID = 100;
/** The cap of a posted rating: at or above 1,000,000,000 it is 0x3b9ac9ff (r0004 0x2d4640-0x2d4654; D4:L183037-183038). */
export const RATING_CAP = 999_999_999;

/**
 * RATING_MATCH_OVER_STATE_READING (research 261 s8.7, s6): which leave of the exit state is the match's end. r0004 opens
 * the gate (`FUN_002d4790` 0x2d47cc-0x2d4818, D4:L183094-183113) and sets the ante's match-over flag (0x2d42b8-0x2d42f8,
 * D4:L182933-182941) when game +0x117 is 6, or 1 with the local actor not a ghost; the exit state's tick leaves on 1 and on
 * 3 / 5 (`FUN_00223680` D4:L82036-82060), so the ordinary leave is read as 3 / 5 and the match-over leave as 1 -- state 1's
 * meaning taken from its setters (D4:L132653, D4:L168057) and r0001's research (159, 203, 315), not traced. The port takes
 * its own match end (`Room.endRound`'s `matchOver`, not a round a leave emptied) as that leave: the round whose posting
 * takes the +15 (the per-round posting has no gate, `RATING_ANTE_PER_ROUND_OWNER`). Settled by a trace of game +0x117 at
 * 0x2232f0 across a match on the local stack, or an r0004 match's per-round posts (ONL-32): -15 after round 1, nothing
 * between, one move at the end.
 */
export const RATING_MATCH_OVER_STATE_READING = 'the room\'s match end' as const;

/**
 * RATING_LEAVE_COUNTERS_READING (research 261 s8.7, s6): game +0x120 / +0x124 / +0x128 (the rounds played and the sides'
 * round wins) and each actor's +0x580 (the match score) still hold the match's totals at the match-over leave. The resets
 * read (D4:L157733-157736, D4:L159384-159387) zero +0x120 with state 0, not 1; the state-1 setter `FUN_0027dc00`'s callees
 * are not walked. The port hands the chain its match's totals at its match end (`Room.handOverOf`: `this.round`,
 * `this.wins`, each seat's `score` since `resetMatch`). If the counters were zero at the leave a non-joiner's +15 would be
 * lost (-1 == rounds - 1) and the key would be 0. Settled by the same trace as `RATING_MATCH_OVER_STATE_READING`.
 */
export const RATING_LEAVE_COUNTERS_READING = 'the match\'s totals' as const;

/**
 * RATING_DEATH_CAUSE6_READING (research 261 s8.7, s6): `FUN_002d4690` pays no ante to a local actor whose death cause byte
 * (+0xfb0, research 91's vocabulary) is 6 (0x2d46d0-0x2d46d8, D4:L183060); what cause 6 is, and whether it survives to the
 * leave, is not read (research 322 and 368 cite the byte, neither names 6). The port's rooms keep no such cause, so no seat
 * is held out of the ante on it (`'never set'`). Settled by a read of +0xfb0's writers for 6 in D4 (leads: D4:L499680,
 * D4:L481158, D4:L90037, the review of the read).
 */
export const RATING_DEATH_CAUSE6_READING = 'never set' as const;

/** Whether the join mark survives to the match-over leave (`'kept'`) or is -1 there (`'reset'`): `RATING_JOIN_MARK_READING`. */
export type JoinMarkAtEnd = 'kept' | 'reset';

/**
 * RATING_JOIN_MARK_READING (research 261 s8.7, s6; the review of the read, F1): the join mark's VALUE at the leave, which
 * both the ante (mark == rounds - 1) and the half (mark != -1) read (`FUN_002c4a30`, the persona's +0x43 `lb` at 0x2c4a74,
 * -1 at 0x2c4a78 / 0x2c4a88). Its writer `FUN_002c2290` (D4:L171953-171958) writes the rounds played when game +0xd1 is set,
 * else -1; but `FUN_0027dc00` ("SetMenuState") writes it -1 (D4:L132646) seven lines before it writes state 1 on the
 * session's master (D4:L132653), so on the master the mark is -1 at a state-1 leave -- the half skipped and the +15 paid
 * even for a last-round joiner. On a client the order of its own SetMenuState against its leave is not read. The server
 * computes every seat as a client of it, so the default keeps the seat's mark (`'kept'`); `'reset'` is the master's order.
 * The room's mark is the rounds completed when it seated the seat in progress (`roomResults.ts` `joinMarkOf`). Settled by
 * the trace that settles `RATING_MATCH_OVER_STATE_READING` (the mark byte at 0x2232f0), or a joiner's posts in ONL-32.
 */
export const RATING_JOIN_MARK_READING: JoinMarkAtEnd = 'kept';

/** Whether the -15 is repaid at the room's abandon of an emptied match (`'repaid'`, ours) or kept (`'kept'`, r0004's). */
export type AnteOnAbandon = 'repaid' | 'kept';

/**
 * ANTE_REPAID_ON_ABANDON_OWNER (LATER 1781 (4); the controller's ruling R305 (4), on the owner's choice; research 261 s6): A DEPARTURE, OURS -- not r0004's. When the room abandons a match a leave emptied
 * (its emptied round, `Room.reportEmptied`, reported before the abandon), each seat still present that paid the -15 is
 * repaid +15, and a seat whose first round is the emptied one pays and is repaid at once (0): the ante of an emptied round
 * is r0004's not-over ante plus 15 for a seat in it (not a ghost, not a spectator, as r0004's ante). r0004 keeps the -15
 * (`FUN_002d4690` reads no abandon; `'kept'`). The floor and the cap follow as for any ante. A side emptied BETWEEN rounds,
 * or after a round's decision, is reported at the next round's start -- at the last leave when nobody is left -- as a round
 * that never began (`Room.reportNotBegun`, LATER 3320, 2026-12-22), naming who was there when the side emptied, so the same
 * row repays it there. Its own commit, so it can be dropped.
 */
export const ANTE_REPAID_ON_ABANDON_OWNER: AnteOnAbandon = 'repaid';

/**
 * ANTE_RETURN_PAID_ONLY_OWNER (LATER 1781; the controller's rulings R309, R314; research 261 s6): whether the +15 at the
 * match's end goes ONLY to a seat that paid the -15 in that match (`true`, A DEPARTURE, OURS) or to every seat
 * `matchAdjustment` gives it (`false`, r0004's rule as read: `FUN_002d4690` 0x2d4758-0x2d4764 reads no payment, so a seat
 * that never paid still takes the +15 at the end, and a one-round match pays +15 with no -15). `true` by THE OWNER's word,
 * 2026-12-01T04:39:24Z (R314), verbatim: "only for players who paid the -15 in that match (recommended)". Who paid is
 * central's (the account's `anteOpen`, `stats/results.ts`), handed to the chain as each seat's final ante
 * (`PostingRound.anteOverride`); `false` is the tested off case, which removes only the paid requirement.
 */
export const ANTE_RETURN_PAID_ONLY_OWNER: boolean = true;

/** A seat of the posting chain: `RatingSeat` and its join mark -- the rounds played when it joined in progress, -1 otherwise. */
export interface PostingSeat extends RatingSeat {
  joinMark: number;
}

/** A seat's posted rating: the calculator's `SeatRating`, its posted `result` / `rating`, and the ante it took (0 for none). */
export interface PostedRating extends SeatRating {
  ante: number;
}

/** What the posting chain reads: the round, its seats with their marks, and whether the match is over (`RATING_MATCH_OVER_STATE_READING`). */
export interface PostingRound extends Omit<RoundResult, 'seats'> {
  matchOver: boolean;
  /**
   * LATER 1781 (the Fable review's F3, R309): per seat, whether it paid the -15 earlier in the match and has not had it
   * back; absent, every seat is taken as having paid. Central passes none since LATER 1781's design v3.2: it decides each
   * seat's final ante itself (`anteOverride`).
   */
  paidBefore?: readonly boolean[];
  /**
   * LATER 1781 (design v3.2 s3, F2; ours): per seat, central's decision of the seat's FINAL ante (-15, 0 or +15), which
   * REPLACES `matchAdjustment`, the paid-only veto and the emptied repay for that seat; an entry undefined, or the field
   * absent, leaves the chain exactly as reviewed. The floor, the cap, the half and r0004's order are unchanged.
   */
  anteOverride?: readonly (number | undefined)[];
  seats: readonly PostingSeat[];
}

/**
 * The ante (`FUN_002d4690` D4:L183045-183081; research 261 s8.7): 0 for a spectator (0x2d46c0-0x2d46c8) or a ghost of the
 * round (0x2d4710-0x2d4714) -- respawn and LAN are the caller's, as before; cause 6 is `RATING_DEATH_CAUSE6_READING`.
 * Match not over: -15 when the mark is -1 and the rounds played are 1 (0x2d4720-0x2d473c), or the mark is rounds - 1
 * (0x2d4740-0x2d4750); match over: +15 unless the mark is rounds - 1 (0x2d4758-0x2d4764). 32-bit equality compares only.
 */
export function matchAdjustment(seat: Pick<PostingSeat, 'joinMark' | 'spectator' | 'ghost'>, roundsPlayed: number, matchOver: boolean): number {
  if (seat.spectator || seat.ghost) return 0;
  const mark = seat.joinMark | 0, rounds = roundsPlayed | 0, last = (rounds - 1) | 0;
  if (!matchOver) {
    if (mark === -1) return rounds === 1 ? -RATING_ANTE : 0;
    return mark === last ? -RATING_ANTE : 0;
  }
  return mark === last ? 0 : RATING_ANTE;
}

/**
 * The chain's ante before any of ours (LATER 1781, design v3.2 F7: one helper, read by `ratingsPosted` and by central's
 * `ResultsWorker`): `matchAdjustment` with the join mark -1 at a match-over leave under `'reset'`
 * (`RATING_JOIN_MARK_READING`), the seat's own mark otherwise.
 */
export function anteAdjustment(round: Pick<PostingRound, 'roundsPlayed' | 'matchOver'>, seat: Pick<PostingSeat, 'joinMark' | 'spectator' | 'ghost'>,
  markAtEnd: JoinMarkAtEnd = RATING_JOIN_MARK_READING): number {
  return matchAdjustment({ ...seat, joinMark: round.matchOver && markAtEnd === 'reset' ? -1 : seat.joinMark | 0 }, round.roundsPlayed, round.matchOver);
}

/**
 * Every seat's posted rating at a round's end: r0001's per-round result with r0004's ante, floor and cap, in r0004's
 * `FUN_002d4280` order (research 261 s8.7; D4:L182899-183042) less its match-only gate (`RATING_ANTE_PER_ROUND_OWNER`):
 *
 * 1. the ante (`matchAdjustment`; the mark -1 at a match-over leave under `'reset'`, `RATING_JOIN_MARK_READING`; + 15 in an
 *    emptied round, ours, `ANTE_REPAID_ON_ABANDON_OWNER`) -- or, for a seat central decided, its `anteOverride` whole;
 * 2. a spectator: 0, nothing more (0x2d4310-0x2d4318 -> 0x2d4608);
 * 3. the calculator (`ratingsAfterRound`'s, r0001's rule unchanged, the 200.0 floor inside), its result taken EVERY round
 *    (r0004 takes it only when the match is over, `FUN_002d4790` 0x2d47c0-0x2d4818 -- not ported): `(int)(0.5 + new)`
 *    (0x2d4528-0x2d4540), halved toward the record for a mark not -1 (0x2d454c-0x2d45c8, `localRating`); 0 for a seat out
 *    of the calculator;
 * 4. a non-zero ante: a zero result takes the record's rating as an integer (0x2d45e8-0x2d45f8), then + the ante (`addu`
 *    0x2d4600);
 * 5. a non-zero result: floored (strict) at 100 when the ante is above 0, else at 85 (0x2d4608-0x2d463c); then capped at
 *    999,999,999 when at or above 1,000,000,000 (0x2d4640-0x2d4654);
 * 6. posted when above 0 (the caller `FUN_002232a0` D4:L81921-81927): `rating` is the result above 0, else the rating before.
 *
 * `share` and `computed` are the calculator's (run whenever both sides hold a seat, 0x2d44e0 / 0x2d44e8). With no ante
 * and a result of 200 or more (the calculator's floor) the floor and the cap change nothing: a mid round posts the
 * calculator's result exactly.
 */
export function ratingsPosted(round: PostingRound, mode: RatingRounding = RATING_ROUNDING_READING, markAtEnd: JoinMarkAtEnd = RATING_JOIN_MARK_READING,
  onAbandon: AnteOnAbandon = ANTE_REPAID_ON_ABANDON_OWNER, returnPaidOnly: boolean = ANTE_RETURN_PAID_ONLY_OWNER): PostedRating[] {
  const markOf = (s: PostingSeat): number => (round.matchOver && markAtEnd === 'reset' ? -1 : s.joinMark | 0);
  const calc = ratingsAfterRound({ ...round, seats: round.seats.map((s) => ({ ...s, joinedInProgress: markOf(s) !== -1 })) }, mode);
  // LATER 1781 (the Fable review's F3, R309): whether the seat paid the -15 earlier in the match -- the caller's `paidBefore`
  // (absent, every seat is taken as having paid: the chain alone keeps no memory)
  const paidBefore = (i: number): boolean => (round.paidBefore ? round.paidBefore[i] === true : true);
  return round.seats.map((seat, i) => {
    const c = calc[i]!;
    // LATER 1781 (design v3.2 F2): central's decision is the seat's final ante -- nothing of the chain's own is added
    const given = round.anteOverride?.[i];
    if (given !== undefined) {
      const result = seat.spectator ? 0 : postedResult(c.result, seat.rating, given);
      return { ...c, result, rating: result > 0 ? result : seat.rating, ante: given };
    }
    let due = anteAdjustment(round, seat, markAtEnd);
    // R309, ours behind its constant: the +15 at the match's end only to a seat that paid (ANTE_RETURN_PAID_ONLY_OWNER)
    if (round.matchOver && due > 0 && returnPaidOnly && !paidBefore(i)) due = 0;
    // LATER 1781 (4), ours: an emptied round repays the -15 to a seat in it that paid it -- earlier, or in this round
    // (ANTE_REPAID_ON_ABANDON_OWNER; the Fable review's F3: never to a seat that did not pay)
    const repay = round.emptied === true && !round.matchOver && onAbandon === 'repaid' && !seat.spectator && !seat.ghost && (due < 0 || paidBefore(i));
    const ante = repay ? due + RATING_ANTE : due;
    // every round: no gate (RATING_ANTE_PER_ROUND_OWNER)
    const result = seat.spectator ? 0 : postedResult(c.result, seat.rating, ante);
    return { ...c, result, rating: result > 0 ? result : seat.rating, ante };
  });
}

/**
 * `ratingsPosted`'s steps 4 and 5 for one seat not a spectator (r0004 `FUN_002d4280` 0x2d45e8-0x2d4654; research 261 s8.7):
 * a non-zero ante on a zero result takes the record's rating as an integer, then adds the ante; a non-zero result is
 * floored (100 when the ante is above 0, else 85) and capped at 999,999,999.
 */
export function postedResult(calculated: number, recordRating: number, ante: number): number {
  let result = calculated;
  if (ante !== 0) {
    if (result === 0) result = recordRating | 0;                               // the record's word, `lw` (0x2d45f8)
    result = (result + ante) | 0;                                              // `addu` (0x2d4600)
  }
  if (result !== 0) {
    if (ante > 0) { if (result < RATING_POST_FLOOR_ANTE_PAID) result = RATING_POST_FLOOR_ANTE_PAID; }
    else if (result < RATING_POST_FLOOR) result = RATING_POST_FLOOR;
    if (result >= RATING_CAP + 1) result = RATING_CAP;                         // `slt` against 1,000,000,000 (0x2d4648)
  }
  return result;
}

/**
 * LATER 1781 (R307, Codex's review F1; `RATING_HISTORY_ABSENT_ADAPTATION`): a report that lacks the ante's members in a
 * match whose ante is on closes it -- its round rated as live (`ratingsAfterRound`, r0001's calculator), and each seat
 * `repaid(i)` names (one that paid the -15 and has not had it back, in the round, not a spectator or a ghost, as
 * `matchAdjustment` reads them) takes +15 through the same floor and cap (`postedResult`), so no seat keeps a -15 because
 * of a host's build. Ours, not r0004's: r0004 reads no host build. LATER 1781 (design v3.2 N2, row A): a seat's
 * `anteOverride` entry is its ante whole, a ghost's or a spectator's too (central repays every payer present).
 */
export function ratingsRepaid(round: RoundResult & Pick<PostingRound, 'anteOverride'>, repaid: (index: number) => boolean,
  mode: RatingRounding = RATING_ROUNDING_READING): PostedRating[] {
  const calc = ratingsAfterRound(round, mode);
  return round.seats.map((seat, i) => {
    const c = calc[i]!;
    const given = round.anteOverride?.[i];
    const ante = given !== undefined ? given : !seat.spectator && !seat.ghost && repaid(i) ? RATING_ANTE : 0;
    if (ante === 0) return { ...c, ante };
    const result = postedResult(c.result, seat.rating, ante);
    return { ...c, result, rating: result > 0 ? result : seat.rating, ante };
  });
}
