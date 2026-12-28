import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SIDE_ROUNDS_MAX_ADAPTATION, sideRounds, type SideRoundsSeat } from '../src/stats/sideRounds';

/**
 * HS-041 (product track, an adaptation): the one rule for a match's rounds won and lost by a side, shared by central and
 * the site. A match with every round stored reads by them; with a report missing, by its seats' own tallies.
 */
const seat = (side: number | null, roundsWon: number, roundsLost: number): SideRoundsSeat => ({ side, roundsWon, roundsLost });
const stored = (seals: number, terrorists: number): (number | null)[] => [...Array<number>(seals).fill(0), null, ...Array<number>(terrorists).fill(1)];
const both = (winners: (number | null)[], seats: SideRoundsSeat[]): [number, number] => {
  const seal = sideRounds(0, winners, seats), terrorist = sideRounds(1, winners, seats);
  expect([terrorist.won, terrorist.lost]).toEqual([seal.lost, seal.won]);   // one side's is the other's mirror
  return [seal.won, seal.lost];
};

describe('HS-041: sideRounds', () => {
  it('every round stored: the stored rounds, whatever part of the match each seat was there for; no seats, or none with a tally, the same', () => {
    expect(both(stored(6, 5), [seat(0, 6, 5), seat(1, 5, 6), seat(0, 2, 0), seat(1, 1, 3)])).toEqual([6, 5]);
    expect(both(stored(6, 5), [])).toEqual([6, 5]);
    expect(both(stored(5, 5), [{ side: 0 }, { side: 1 }])).toEqual([5, 5]);
  });

  it('reports missing: the seats with the most rounds decide; a tally with fewer of a side\'s rounds than are stored, or a seat with no side, does not', () => {
    expect(both(stored(4, 5), [seat(0, 5, 5), seat(0, 6, 5), seat(1, 5, 6)])).toEqual([6, 5]);
    expect(both(stored(6, 3), [seat(0, 3, 8)])).toEqual([6, 3]);
    expect(both(stored(5, 5), [seat(null, 6, 5)])).toEqual([5, 5]);
    expect(both([], [seat(0, 6, 2), seat(1, 2, 6)])).toEqual([6, 2]);
  });

  it('the seats with the most rounds disagreeing: the score most of them give, a tie the first', () => {
    expect(both(stored(4, 5), [seat(0, 5, 6), seat(0, 6, 5), seat(1, 5, 6)])).toEqual([6, 5]);
    expect(both(stored(4, 5), [seat(0, 5, 6), seat(0, 6, 5)])).toEqual([5, 6]);
  });

  it('only those seats have a say: one seat a round longer than the rest decides alone', () => {
    expect(both(stored(4, 5), [seat(0, 5, 6), seat(0, 5, 5), seat(1, 5, 5)])).toEqual([5, 6]);
  });

  it('a tally longer than any match can have is passed over; one of the limit itself is read', () => {
    expect(SIDE_ROUNDS_MAX_ADAPTATION).toBe(300);
    expect(both(stored(5, 5), [seat(0, 296, 5)])).toEqual([5, 5]);
    expect(both(stored(5, 5), [seat(0, 295, 5)])).toEqual([295, 5]);
    expect(both(stored(5, 5), [seat(0, 10_000, 5), seat(0, 6, 5)])).toEqual([6, 5]);
    expect(both(stored(5, 5), [seat(0, Number.NaN, 5), seat(0, Number.POSITIVE_INFINITY, 5)])).toEqual([5, 5]);
  });

  it('imports nothing: a page may load it', () => {
    expect(readFileSync(join(__dirname, '../src/stats/sideRounds.ts'), 'utf8')).not.toMatch(/^\s*import\b|\bfrom\s+['"]|\brequire\(/m);
  });
});
