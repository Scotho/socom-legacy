// @vitest-environment jsdom
// (jsdom: it reads `startTick` and `clockText` from their own modules, which the viewer's DOM tests load under jsdom)
import { describe, expect, it } from 'vitest';
import { formatReplayTime, parseReplayStart, REPLAY_LINK_TIME_ADAPTATION, replayStartTick } from '../../src/replay/linkTime';
import { startTick } from '../../src/replay/embed';
import { clockText } from '../../src/modern/replays/transport';

/**
 * REPLAY-LINK-TIME (a browser adaptation, product track: SOCOM II shares no replay and opens none at a time): a replay
 * link's start, `tick=<n>` (the test room's rule, `../../src/replay/embed` `startTick`) or the readable `t=` (`14m16s`,
 * `14:16`, `1h02m03s`, `1:02:03`, `856`, `856s`) -- the match clock from the replay's start, the clock the viewer's seek
 * toast prints (`../../src/modern/replays/transport` `clockText`). Generated values only.
 */

describe('REPLAY-LINK-TIME: parseReplayStart', () => {
  it('is a named adaptation', () => {
    expect(REPLAY_LINK_TIME_ADAPTATION).toMatch(/adaptation|link/i);
  });

  it('tick=: a non-negative whole number written as one, by the test room\'s own rule (startTick)', () => {
    for (const ok of ['0', '7', '1234', String(Number.MAX_SAFE_INTEGER)]) {
      expect(parseReplayStart(`?tick=${ok}`), ok).toEqual({ tick: Number(ok) });
      expect(startTick(`?tick=${ok}`), ok).toBe(Number(ok));
    }
    for (const bad of ['', '-1', '1.5', '01', '+3', ' 3', '3 ', 'abc', '1e3', '0x10', '99999999999999999999']) {
      expect(parseReplayStart(`?tick=${encodeURIComponent(bad)}`), bad).toEqual({});
      expect(startTick(`?tick=${encodeURIComponent(bad)}`), bad).toBeNull();
    }
  });

  it('t=: every readable form, as seconds from the replay\'s start', () => {
    const cases: [string, number][] = [
      ['14m16s', 856], ['14:16', 856], ['1h02m03s', 3723], ['1:02:03', 3723], ['856', 856], ['856s', 856],
      ['0', 0], ['0s', 0], ['0:00', 0], ['2m', 120], ['1h', 3600], ['1h5s', 3605], ['90m', 5400], ['2m05s', 125], ['59:59', 3599],
    ];
    for (const [t, s] of cases) expect(parseReplayStart(`?t=${encodeURIComponent(t)}`), t).toEqual({ seconds: s });
  });

  it('t=: a bad value is ignored -- empty, negative, fractional, junk, a part out of range, overflow', () => {
    for (const bad of ['', '-5', '-1m', '1.5', '1.5s', '14m16', 'm', 's', 'h', 'abc', '14:6', '14:60', '1:60:00', '1:2:03', ':16', '14:',
      '1h60m', '1m60s', '1m100s', '14M16S', '14m 16s', '1d', '1:02:03:04', '9'.repeat(30), `${'9'.repeat(25)}h`]) {
      expect(parseReplayStart(`?t=${encodeURIComponent(bad)}`), bad).toEqual({});
    }
  });

  it('tick= wins over t= when both are good; a bad tick= leaves a good t=', () => {
    expect(parseReplayStart('?t=14m16s&tick=500')).toEqual({ tick: 500 });
    expect(parseReplayStart('?tick=500&t=14:16')).toEqual({ tick: 500 });
    expect(parseReplayStart('?tick=-3&t=14:16')).toEqual({ seconds: 856 });
    expect(parseReplayStart('?tick=&t=bad')).toEqual({});
  });

  it('reads beside the page\'s other keys, the first of a repeated key, a search with or without its ?, and refuses nothing', () => {
    expect(parseReplayStart('?match=MP2%2Fclassic-1&t=14%3A16')).toEqual({ seconds: 856 });
    expect(parseReplayStart('match=x&tick=9&tick=10')).toEqual({ tick: 9 });
    expect(parseReplayStart('')).toEqual({});
    expect(parseReplayStart('?%zz=1&t=14m16s')).toEqual({});              // a query that does not decode: nothing, no throw
    expect(parseReplayStart('?time=856&ticks=5')).toEqual({});           // only `tick` and `t`
  });
});

describe('REPLAY-LINK-TIME: formatReplayTime', () => {
  it('writes the h/m/s form, two-digit parts after the first', () => {
    expect(formatReplayTime(856)).toBe('14m16s');
    expect(formatReplayTime(3723)).toBe('1h02m03s');
    expect(formatReplayTime(45)).toBe('45s');
    expect(formatReplayTime(0)).toBe('0s');
    expect(formatReplayTime(120)).toBe('2m00s');
    expect(formatReplayTime(3600)).toBe('1h00m00s');
  });

  it('whole seconds, as the toast\'s clock floors them; a negative or non-finite value is 0s', () => {
    expect(formatReplayTime(856.9)).toBe('14m16s');
    expect(formatReplayTime(-4)).toBe('0s');
    expect(formatReplayTime(Number.NaN)).toBe('0s');
  });

  it('round-trips through the parser', () => {
    for (const s of [0, 1, 59, 60, 61, 599, 856, 3599, 3600, 3723, 86_399, 400_000]) {
      expect(parseReplayStart(`?t=${formatReplayTime(s)}`), String(s)).toEqual({ seconds: s });
    }
  });
});

describe('REPLAY-LINK-TIME: replayStartTick', () => {
  const span = { start: 300, end: 30_300 };

  it('a tick as given (the client\'s own seek clamps it, as every viewer seek is clamped)', () => {
    expect(replayStartTick({ tick: 1234 }, span, 30)).toBe(1234);
    expect(replayStartTick({ tick: 0 }, span, 30)).toBe(0);
  });

  it('seconds from the replay\'s start at the recording\'s own tick rate -- the toast\'s clock then prints that time', () => {
    expect(replayStartTick({ seconds: 856 }, span, 30)).toBe(300 + 856 * 30);
    expect(replayStartTick({ seconds: 856 }, span, 20)).toBe(300 + 856 * 20);
    expect(clockText(replayStartTick({ seconds: 856 }, span, 30)! - span.start, 30)).toBe('14:16');
    expect(clockText(replayStartTick({ seconds: 3723 }, span, 30)! - span.start, 30)).toBe('1:02:03');
  });

  it('a rate of none or less reads as 1, as the toast\'s clock reads it; no start is null', () => {
    expect(replayStartTick({ seconds: 10 }, span, 0)).toBe(310);
    expect(replayStartTick({}, span, 30)).toBeNull();
  });
});
