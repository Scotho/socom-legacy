import { describe, expect, it } from 'vitest';
import { PIECE_FLOOR_GAP, seatAt } from '../../src/forge/validate';

/**
 * Row 48 of the Forge review of 2026-12-22 (a browser adaptation, FG.R2; the editor's own Map check): how a piece's
 * lowest point sits on the floors under one sample. The check took the nearest floor BELOW the piece and stopped, so it
 * never saw a floor just above the piece's bottom: a crate sunk 2 units into a platform 20 units up was judged against
 * the ground and reported "floating off the floor", while the same crate sunk into the ground passed.
 */
describe('row 48: a piece seated in an upper floor is not floating', () => {
  it('the case: floors at 0 and 20, the bottom at 18 -- sunk 2 into the platform, seated', () => {
    expect(PIECE_FLOOR_GAP).toBeGreaterThanOrEqual(2);
    expect(seatAt([0, 20], 18)).toBe('ok');
    expect(seatAt([20, 0], 18)).toBe('ok');
  });

  it('a floor within the gap, above or below the bottom, is support', () => {
    expect(seatAt([0], 0)).toBe('ok');
    expect(seatAt([0], PIECE_FLOOR_GAP)).toBe('ok');
    expect(seatAt([0], -PIECE_FLOOR_GAP)).toBe('ok');
    expect(seatAt([0, 20], 20 + PIECE_FLOOR_GAP)).toBe('ok');
  });

  it('no floor within the gap: floating where a floor lies below, buried where floors lie only above', () => {
    expect(seatAt([0], PIECE_FLOOR_GAP + 1)).toBe('float');
    expect(seatAt([0, 100], 50)).toBe('float');                // one hanging under a roof is floating, not buried
    expect(seatAt([20], 20 - PIECE_FLOOR_GAP - 1)).toBe('buried');
    expect(seatAt([20, 40], 0)).toBe('buried');
  });

  it('no floor at all under the sample: floating, as before', () => {
    expect(seatAt([], 0)).toBe('float');
  });
});
