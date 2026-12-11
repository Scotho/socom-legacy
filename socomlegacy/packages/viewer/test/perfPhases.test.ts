import { describe, expect, it } from 'vitest';
import {
  PERF_PHASE_BLAST_WINDOW_MS_ADAPTATION, PERF_PHASE_COUNT_MAX, PERF_PHASE_FIRING_WINDOW_MS_ADAPTATION, PERF_PHASE_KEYS, PERF_PHASE_ROUND_START_WINDOW_MS_ADAPTATION,
  PerfPhases,
} from '../src/perfPhases';

/**
 * LATER 1327 (b) (product track, a telemetry adaptation with no original): the match's frames counted by what was
 * happening -- quiet, firing (a shot heard in the last second), a blast, a round's start -- for the perf report's
 * `phases`, each `[frames, p95 ms or null, over33, mean work ms or null]`, as central's intake takes them
 * (`packages/central/src/clientErrorsHttp.ts` `PERF_PHASE_KEYS`, LATER 1327 (a)). No browser, no server.
 */
describe('perfPhases: the frames by what was happening (LATER 1327 b)', () => {
  it('the four keys, in central\'s order; the windows are named', () => {
    expect(PERF_PHASE_KEYS).toEqual(['quiet', 'firing', 'blast', 'roundStart']);
    expect(PERF_PHASE_FIRING_WINDOW_MS_ADAPTATION).toBe(1000);
    expect(PERF_PHASE_BLAST_WINDOW_MS_ADAPTATION).toBe(2000);
    expect(PERF_PHASE_ROUND_START_WINDOW_MS_ADAPTATION).toBe(5000);
  });

  it('a frame is the phase of its end: a blast over firing over a round start over quiet', () => {
    const p = new PerfPhases();
    expect(p.phaseAt(0)).toBe('quiet');
    p.roundStart(1000);
    expect(p.phaseAt(1500)).toBe('roundStart');
    p.shot(2000);
    expect(p.phaseAt(2500)).toBe('firing');                                // a shot inside the round's start
    p.detonate(2600);
    expect(p.phaseAt(2700)).toBe('blast');
    expect(p.phaseAt(4600)).toBe('blast');                                 // the blast's 2 s, inclusive
    expect(p.phaseAt(4601)).toBe('roundStart');                            // firing's 1 s over; the round's 5 s not yet
    expect(p.phaseAt(6001)).toBe('quiet');
  });

  it('the summary: frames, nearest-rank p95 to the 0.5 ms bucket, frames over 33 ms, the mean work; none is null, not 0', () => {
    const p = new PerfPhases();
    for (let i = 0; i < 19; i++) p.frame(1000 + i, 16, 4);                // quiet: 19 frames of 16 ms, 4 ms work
    p.frame(1019, 40, 12);                                                 // and one of 40 ms
    p.shot(5000);
    p.frame(5100, 20, null);                                               // firing: work not read
    const s = p.summary();
    expect(Object.keys(s)).toEqual(['quiet', 'firing', 'blast', 'roundStart']);
    expect(s.quiet).toEqual([20, 40, 1, 4.4]);                           // nearest rank: floor(0.95 x 20) = 19, the 40 ms frame
    expect(s.firing).toEqual([1, 20, 0, null]);
    expect(s.blast).toEqual([0, null, 0, null]);
    expect(s.roundStart).toEqual([0, null, 0, null]);
  });

  it('with 100 frames the p95 is the 96th: 99 of 16 ms and one of 40 read 16', () => {
    const p = new PerfPhases();
    for (let i = 0; i < 99; i++) p.frame(i, 16, null);
    p.frame(99, 40, null);
    expect(p.summary().quiet).toEqual([100, 16, 1, null]);
  });

  it('an interval past the fine histogram is kept at its own length for the p95; nothing over central\'s 60 s bound', () => {
    const p = new PerfPhases();
    p.frame(0, 900, 1);
    p.frame(1, 90_000, 1);
    const [, p95] = p.summary().quiet;
    expect(p95).toBe(60_000);
    expect(p.summary().quiet[0]).toBe(2);
  });

  it("a non-finite, negative or 0 ms interval is not counted (the sampler's rule: its frames and these agree); a non-finite work is none", () => {
    const p = new PerfPhases();
    p.frame(0, Number.NaN, 1);
    p.frame(0, -1, 1);
    p.frame(0, 0, 1);                                                      // the first frame after the attach: no interval (review F2)
    p.frame(0, 16, Number.POSITIVE_INFINITY);
    expect(p.summary().quiet).toEqual([1, 16, 0, null]);
  });

  it("a phase's counts are held at central's bound (100,000,000), so a long-lived page is never refused whole (review F3)", () => {
    expect(PERF_PHASE_COUNT_MAX).toBe(100_000_000);
    const p = new PerfPhases();
    p.frame(0, 40, 1);
    const q = (p as unknown as { phases: { quiet: { frames: number; over33: number } } }).phases.quiet;
    q.frames = 2e8; q.over33 = 3e8;
    const [frames, , over33] = p.summary().quiet;
    expect(frames).toBe(100_000_000);
    expect(over33).toBe(100_000_000);
  });
});
