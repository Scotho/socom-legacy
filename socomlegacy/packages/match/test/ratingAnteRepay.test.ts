// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ANTE_REPAID_ON_ABANDON_OWNER, matchAdjustment, ratingsPosted, type PostingRound, type PostingSeat } from '../src/stats/rating';

/**
 * LATER 1781 (4), OUR OWN CHOICE -- A DEPARTURE, not r0004's (the controller's ruling R305 (4); the owner's choice): when the room abandons a match a leave emptied (its emptied round, `Room.reportEmptied`,
 * reported before the abandon), every seat still present that paid the -15 has it repaid (+15); a seat whose first round is
 * the emptied one pays and is repaid at once (0). r0004 keeps the -15 (`FUN_002d4690` reads no abandon). The floor and the
 * cap follow in r0004's order as for any ante (`ratingsPosted`). Hand-derived: a seat alone on a side is out of the
 * calculator (no result, D:L76747), so its record's rating takes the ante. A transcription test of our rule.
 */

let next = 0;
function seat(over: Partial<PostingSeat> = {}): PostingSeat {
  const s = { id: `p${next++}`, side: 'seal' as const, rating: 1000, score: 5, joinMark: -1, spectator: false, ghost: false, ...over };
  return { ...s, joinedInProgress: s.joinMark !== -1 };
}
/** The room's emptied round: one side left, never `matchOver`. */
const emptied = (roundsPlayed: number, seats: PostingSeat[]): PostingRound & { emptied: boolean } =>
  ({ roundsPlayed, sealRoundWins: 0, terroristRoundWins: 0, winner: 'seal', matchOver: false, emptied: true, seats });
const results = (r: PostingRound, how?: 'repaid' | 'kept'): number[] => ratingsPosted(r, undefined, undefined, how).map((s) => s.result);

describe('ANTE_REPAID_ON_ABANDON_OWNER (our departure: the -15 repaid when the room abandons an emptied match)', () => {
  it('the default repays', () => {
    expect(ANTE_REPAID_ON_ABANDON_OWNER).toBe('repaid');
  });
  it('emptied round 2: the seat paid at round 1 (988 stored) gets its 15 back -> 1003; r0004 ("kept") posts nothing, 988 stays', () => {
    const r = emptied(2, [seat({ rating: 988 })]);
    expect(results(r)).toEqual([1003]);
    expect(results(r, 'kept')).toEqual([0]);
    expect(ratingsPosted(r)[0]!.ante).toBe(15);
  });
  it('emptied round 1: the -15 and its repayment at once -> no post, 1000 stays; r0004 takes it: 985', () => {
    const r = emptied(1, [seat()]);
    expect(results(r)).toEqual([0]);
    expect(ratingsPosted(r)[0]!.rating).toBe(1000);
    expect(results(r, 'kept')).toEqual([985]);
  });
  it('joiners: mark 1 paid at round 2 -> repaid at an emptied round 3 (+15); mark 2 seated in round 3 -> 0', () => {
    expect(results(emptied(3, [seat({ joinMark: 1, rating: 990 })]))).toEqual([1005]);
    expect(results(emptied(3, [seat({ joinMark: 2, rating: 990 })]))).toEqual([0]);
  });
  it('a ghost or a spectator of the emptied round: no ante, as r0004 (0x2d4710, 0x2d46c0)', () => {
    expect(results(emptied(2, [seat({ ghost: true }), seat({ side: null, spectator: true })]))).toEqual([0, 0]);
  });
  it('the floor after a repaid ante is r0004\'s for an ante above 0: 80 + 15 = 95 -> 100', () => {
    expect(results(emptied(2, [seat({ rating: 80 })]))).toEqual([100]);
  });
  it('an emptied round with a seat of either side in it moves no rating but the ante', () => {
    const r = { ...emptied(2, [seat({ rating: 988 }), seat({ side: 'terrorist', rating: 988 })]) };
    expect(ratingsPosted(r).map((s) => [s.result, s.computed])).toEqual([[1003, null], [1003, null]]);
    expect(ratingsPosted({ ...r, anteOverride: [15, 0] }).map((s) => s.rating)).toEqual([1003, 988]);
    expect(ratingsPosted({ ...r, emptied: false }).every((s) => s.computed !== null)).toBe(true);
  });
  it('only an emptied round: an ordinary round and the match\'s end are r0004\'s ante unchanged', () => {
    expect(matchAdjustment(seat(), 2, false)).toBe(0);
    expect(results({ roundsPlayed: 2, sealRoundWins: 0, terroristRoundWins: 0, winner: 'seal', matchOver: false, seats: [seat({ rating: 988 })] })).toEqual([0]);
    expect(results({ roundsPlayed: 3, sealRoundWins: 3, terroristRoundWins: 0, winner: 'seal', matchOver: true, seats: [seat({ rating: 988 })] })).toEqual([1003]);
  });
});
