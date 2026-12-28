// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { anteAdjustment, matchAdjustment, ratingsPosted, ratingsRepaid, type PostingRound, type PostingSeat } from '../src/stats/rating';

/**
 * LATER 1781 (design v3.2 s3, "Where the decision is applied"; F2, F7, N2): the chain's one optional per-seat input, the
 * ante override (`PostingRound.anteOverride`), central's decision of the seat's FINAL ante -- when given it replaces
 * `matchAdjustment`, the paid-only veto and the emptied repay inside `ratingsPosted`; absent, the chain is exactly as
 * reviewed. In `ratingsRepaid` (a report without the members, row A) the override's +15 is not held out of a ghost or a
 * spectator. `anteAdjustment` is the chain's own `adj` (the 'reset' mark at the end included), which central reads too.
 * Hand-derived: a seat alone on a side is out of the calculator (no result, D:L76747), so its record's rating takes the
 * ante through the floor and cap (`postedResult`). A transcription test of our rule; accounts invented.
 */

let next = 0;
function seat(over: Partial<PostingSeat> = {}): PostingSeat {
  const s = { id: `o${next++}`, side: 'seal' as const, rating: 1000, score: 5, joinMark: -1, spectator: false, ghost: false, ...over };
  return { ...s, joinedInProgress: s.joinMark !== -1 };
}
const round = (over: Partial<PostingRound>, seats: PostingSeat[]): PostingRound =>
  ({ roundsPlayed: 2, sealRoundWins: 1, terroristRoundWins: 0, winner: 'seal', matchOver: false, ...over, seats });

describe('anteAdjustment: the chain\'s adj, read by central and the chain', () => {
  it("equals matchAdjustment under 'kept'; under 'reset' the mark is -1 at the match's end (a final-round joiner takes +15)", () => {
    const joiner = seat({ joinMark: 2 });
    expect(anteAdjustment({ roundsPlayed: 3, matchOver: true }, joiner)).toBe(matchAdjustment(joiner, 3, true));
    expect(anteAdjustment({ roundsPlayed: 3, matchOver: true }, joiner)).toBe(0);              // mark 2 == rounds - 1: kept, 0
    expect(anteAdjustment({ roundsPlayed: 3, matchOver: true }, joiner, 'reset')).toBe(15);    // the master's order
    expect(anteAdjustment({ roundsPlayed: 3, matchOver: false }, seat({ joinMark: 2 }), 'reset')).toBe(-15);   // not over: the mark kept
    expect(anteAdjustment({ roundsPlayed: 1, matchOver: false }, seat())).toBe(-15);
    expect(anteAdjustment({ roundsPlayed: 1, matchOver: false }, seat({ ghost: true }))).toBe(0);
  });
});

describe('ratingsPosted with the ante override: the seat\'s FINAL ante', () => {
  it('absent: exactly the chain as reviewed (every member equal to a call without the field)', () => {
    const r = round({ roundsPlayed: 1 }, [seat({ side: 'seal' }), seat({ side: 'terrorist', score: 2 })]);
    expect(ratingsPosted({ ...r, anteOverride: undefined })).toEqual(ratingsPosted(r));
  });
  it('replaces matchAdjustment: a seat alone at round 2 (adj 0) with an override of -15 posts 1000 - 15 = 985', () => {
    const r = round({}, [seat()]);
    expect(ratingsPosted(r)[0]!.result).toBe(0);                                              // no ante, no result: nothing
    const out = ratingsPosted({ ...r, anteOverride: [-15] })[0]!;
    expect([out.result, out.rating, out.ante]).toEqual([985, 985, -15]);
  });
  it('replaces the paid-only veto: the end, paidBefore false, returnPaidOnly true -- the override +15 posts 988 + 15 = 1003', () => {
    const r = round({ roundsPlayed: 3, matchOver: true, paidBefore: [false] }, [seat({ rating: 988 })]);
    expect(ratingsPosted(r, undefined, undefined, undefined, true)[0]!.result).toBe(0);       // the veto: no +15
    expect(ratingsPosted({ ...r, anteOverride: [15] }, undefined, undefined, undefined, true)[0]!.result).toBe(1003);
  });
  it('replaces the emptied repay: an emptied round 2, the seat stored 988 -- the chain repays (1003); an override of 0 posts nothing', () => {
    const r = round({ emptied: true }, [seat({ rating: 988 })]);
    expect(ratingsPosted(r)[0]!.result).toBe(1003);
    const out = ratingsPosted({ ...r, anteOverride: [0] })[0]!;
    expect([out.result, out.rating, out.ante]).toEqual([0, 988, 0]);
  });
  it('the floor and the cap still follow the override: 80 + 15 = 95 -> 100; 999,999,990 + 15 -> 999,999,999; 90 - 15 = 75 -> 85', () => {
    const r = round({}, [seat({ rating: 80 }), seat({ rating: 999_999_990 }), seat({ rating: 90 })]);
    expect(ratingsPosted({ ...r, anteOverride: [15, 15, -15] }).map((s) => s.result)).toEqual([100, 999_999_999, 85]);
  });
  it('a seat whose override entry is undefined takes the chain\'s own ante; a spectator posts nothing whatever its override', () => {
    const r = round({ roundsPlayed: 1 }, [seat(), seat({ side: null, spectator: true })]);
    expect(ratingsPosted({ ...r, anteOverride: [undefined, 15] }).map((s) => [s.result, s.ante])).toEqual([[985, -15], [0, 15]]);
  });
});

describe('ratingsRepaid with the ante override (row A): the +15 to a ghost or a spectator that paid', () => {
  const r = { roundsPlayed: 2, sealRoundWins: 1, terroristRoundWins: 0, winner: 'seal' as const,
    seats: [seat({ ghost: true, rating: 989 }), seat({ side: null, spectator: true, rating: 979 })] };
  it('without it: the ghost and the spectator are held out (0)', () => {
    expect(ratingsRepaid(r, () => true).map((s) => s.ante)).toEqual([0, 0]);
  });
  it('with it: each takes +15 on its record -- 989 + 15 = 1004, 979 + 15 = 994 (out of the calculator)', () => {
    expect(ratingsRepaid({ ...r, anteOverride: [15, 15] }, () => false).map((s) => [s.result, s.rating, s.ante])).toEqual([[1004, 1004, 15], [994, 994, 15]]);
  });
});
