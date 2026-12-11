/**
 * LATER 1798 stage 1 (the leaderboards refactor; product track, OT.R53, a browser adaptation): the stats pages' shared
 * figure formatters, gathered from the leaderboard's own copies (`leaderboardPage.ts`' `int`, `hsText`, `accText`, `kd`,
 * `stillUrl`). Each figure reads exactly as the board drew it before, so the page's look does not move with the refactor.
 */
import { describe, expect, it } from 'vitest';
import { accText, hsText, int, kdText, stillUrl } from '../../src/site/statFormat';

describe('statFormat', () => {
  it('int: rounded, with the en-US thousands separator', () => {
    expect(int(0)).toBe('0');
    expect(int(1234567)).toBe('1,234,567');
    expect(int(2.5)).toBe('3');
    expect(int(-1.4)).toBe('-1');
  });

  it('hsText: one decimal and a percent sign, so a column aligns', () => {
    expect(hsText(0)).toBe('0.0%');
    expect(hsText(12.345)).toBe('12.3%');
    expect(hsText(100)).toBe('100.0%');
  });

  it('accText: a whole percent', () => {
    expect(accText(41.6)).toBe('42%');
    expect(accText(0)).toBe('0%');
  });

  it('kdText: two decimals', () => {
    expect(kdText(1)).toBe('1.00');
    expect(kdText(2.345)).toBe('2.35');
    expect(kdText(0)).toBe('0.00');
  });

  it('stillUrl: a map still under the API base, the variant a path segment when given', () => {
    expect(stillUrl('/api/', 'MP5')).toBe('/api/maps/MP5/still.png');
    expect(stillUrl('/api/', 'MP5', 'day')).toBe('/api/maps/MP5/day/still.png');
    expect(stillUrl('/x/api/', 'MP8', undefined)).toBe('/x/api/maps/MP8/still.png');
  });
});
