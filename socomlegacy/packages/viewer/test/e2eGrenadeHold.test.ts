import { describe, expect, it } from 'vitest';
import { GAME_FRAME_DT, stepHeldThrowPower, THROW_PARAMS, THROW_POWER_DEAD_FRAMES_READING, throwAnim } from '@s2u/scene';
import { FAST_FRAME_MS, measureHold, mustSeparate, mustToss, shorterHold, THROW_POWER_STEP_MAX_S, type HoldFrame } from '../e2e/grenadeHold';
import { THROW_POWER_STEP_MAX_S as GAME_STEP_MAX_S } from '../src/grenade';

/**
 * The grenade-flow spec's hold measure (`../e2e/grenadeHold`; a test instrument, product track): a simulated page whose
 * game frame steps the held power in real seconds the way `GrenadeHand.update` does (substeps of at most
 * `THROW_POWER_STEP_MAX_S`, `stepHeldThrowPower` at pressure 1 -- LATER 1302: the hold's two dead game frames first, as the
 * page's), and a probe that samples after the game in the same frame:
 * `t` the probe's `performance.now()`, the game's clock read plus that frame's work (under the next frame's read).
 */
function simulate(realMs: number[], pressFrame: number, releaseFrame: number, opts: { work?: number[] } = {}) {
  const frames: HoldFrame[] = [];
  let now = 1000, power = 0, held = 0, phase = 'ready', thrown = false;
  for (let i = 0; i < realMs.length; i++) {
    const work = Math.min(opts.work?.[i % opts.work.length] ?? 5, (realMs[i + 1] ?? Infinity) - 1);
    now += realMs[i]!;                         // the game's clock read this frame
    const real = i === 0 ? 0 : realMs[i]! / 1000;
    if (i === pressFrame) phase = 'holding';
    if (i === releaseFrame && phase === 'holding') { phase = 'throwing'; thrown = true; }
    else if (phase === 'holding') {
      const n = Math.max(1, Math.ceil(real / GAME_STEP_MAX_S - 1e-9));
      for (let k = 0; k < n; k++) ({ power, held } = stepHeldThrowPower(power, 1, real / n, held));
    }
    frames.push({ t: now + work, phase, power, thrown });
  }
  return { frames, power };
}

/** LATER 1302: the hold's dead time from the press, seconds. */
const DEAD_S = THROW_POWER_DEAD_FRAMES_READING * GAME_FRAME_DT;

describe('the grenade-flow spec measures each hold as the game counted it', () => {
  it('carries the game step bound it cites', () => {
    expect(THROW_POWER_STEP_MAX_S).toBe(GAME_STEP_MAX_S);
  });

  it('brackets a steady 60 fps hold and finds its power inside the bracket', () => {
    const { frames, power } = simulate(Array(60).fill(1000 / 60), 5, 25);
    const h = measureHold(frames, power);
    // LATER 1302: 20 frames held, the first 4.004 dead (two game frames): 16 raising frames (the first barely), the chase's
    // own time 20/60 - 2G.
    const live = 20 / 60 - DEAD_S;
    expect(h.counted).toBe(16);
    expect(h.heldLowS).toBeLessThanOrEqual(live);
    expect(h.heldHighS).toBeGreaterThanOrEqual(live);
    expect(h.matches).toBe(true);
  });

  it('brackets a slow, uneven host (SwiftShader-like: 40-300 ms frames, long in-frame work)', () => {
    const realMs = [16, 40, 120, 300, 85, 210, 60, 140, 95, 250, 70, 40];
    const { frames, power } = simulate(realMs, 2, 9, { work: [15, 150, 60, 5] });
    const h = measureHold(frames, power);
    const truth = realMs.slice(3, 9).reduce((a, b) => a + b, 0) / 1000 - DEAD_S;   // LATER 1302: the chase's own time
    expect(h.heldLowS).toBeLessThanOrEqual(truth);
    expect(h.heldHighS).toBeGreaterThanOrEqual(truth);
    expect(h.matches).toBe(true);
    expect(power).toBeGreaterThan(0.85);       // the short hold's overshoot the RC1 red saw (0.9029)
  });

  it('LATER 1302: a short hold whose first raising frame is almost all dead time is still bracketed (the low bound leaves it out)', () => {
    // 60 fps from the press: the two dead game frames end 0.07 ms into the fifth held frame, which raises the power by a
    // hair. A guard, not a red: the continuous lower curve's margin (3 against the law's 3.161 a second) already covered
    // these at 60 fps before the low bound left that frame out; leaving it out keeps a slower host's first frame covered.
    for (const release of [11, 12, 13, 14]) {
      const { frames, power } = simulate(Array(40).fill(1000 / 60), 5, release);
      expect(measureHold(frames, power).matches, `release ${release}`).toBe(true);
    }
  });

  it('refuses a thrown power the counted time cannot give', () => {
    const { frames, power } = simulate(Array(60).fill(1000 / 60), 5, 25);
    expect(measureHold(frames, power * 0.8).matches).toBe(false);
    expect(measureHold(frames, Math.min(1, power * 1.25)).matches).toBe(false);
  });

  it('refuses a trace with no counted hold', () => {
    const { frames } = simulate(Array(10).fill(16), 20, 30);
    expect(measureHold(frames, 0.5).matches).toBe(false);
  });

  it('returns (never hangs) when the first raising frame is the trace\'s second sample: no upper bound', () => {
    // LATER 1302: a 100 ms press frame, so the power rises on it past the two dead game frames (index 1).
    const realMs = Array(30).fill(1000 / 60); realMs[1] = 100;
    const { frames, power } = simulate(realMs, 1, 20);
    const h = measureHold(frames, power);
    expect(h.heldHighS).toBe(Infinity);
    expect(h.powerHigh).toBe(1);
    expect(h.matches).toBe(true);
  });

  it('caps the upper bound\'s step at the longest frame the trace allows (a fast host\'s short hold is bracketed tight)', () => {
    const { frames, power } = simulate(Array(40).fill(1000 / 60), 5, 16);   // LATER 1302: 11 frames (7 past the dead ones), was 7
    const h = measureHold(frames, power);
    expect(h.stepCapS).toBeLessThan(0.05);
    expect(h.matches).toBe(true);
    expect(measureHold(frames, power * 1.15).matches).toBe(false);
  });

  it('reads the trace\'s median frame interval', () => {
    expect(measureHold(simulate(Array(30).fill(20), 5, 20).frames, 0).frameMs).toBeCloseTo(20, 6);
    expect(measureHold(simulate([16, 300, 300, 16, 300], 1, 4).frames, 0).frameMs).toBeCloseTo(300, 6);
  });

  it('demands a measured separation only of a short hold with no stall in its counted frames', () => {
    const fast = measureHold(...pair(simulate(Array(40).fill(1000 / 60), 5, 12)));
    expect(fast.longestFrameMs).toBeLessThan(FAST_FRAME_MS);
    expect(mustSeparate(fast)).toBe(true);
    // One 450 ms stall inside the short hold (a first-use compile, a late touch): the median stays fast, the rule waives.
    const realMs = Array(40).fill(1000 / 60); realMs[8] = 450;
    const stalled = measureHold(...pair(simulate(realMs, 5, 12)));
    expect(stalled.frameMs).toBeLessThan(FAST_FRAME_MS);
    expect(stalled.longestFrameMs).toBeGreaterThanOrEqual(450);
    expect(mustSeparate(stalled)).toBe(false);
    // A stall outside the counted run is not the hold's.
    const after = Array(40).fill(1000 / 60); after[20] = 450;
    expect(mustSeparate(measureHold(...pair(simulate(after, 5, 12))))).toBe(true);
    expect(mustSeparate(measureHold(simulate(Array(10).fill(16), 20, 30).frames, 0))).toBe(false);
  });

  it('#1086: a stall in the frame before the first counted frame is the hold\'s, and waives the separation', () => {
    // The box red (box-place8 0369a354c1 run 10: counted 5, heldHighS 0.667, stepCapS 0.1, longestFrameMs 44.6; box-place7
    // 1c3f64ca90 run 1: counted 4, heldHighS 0.650, longestFrameMs 27.5): a 550 ms stall inside a frame's work, after its
    // clock read and before the probe's sample, on a frame whose own credit was still dead time. The next frame -- the
    // first counted -- is credited the stall (`now_i - now_(i-1)`), and its own probe interval `t_i - t_(i-1)` is short:
    // the stall lies in `t_(i-1) - t_(i-2)`, inside the high bracket and outside every counted frame's own interval.
    const stalledAt = (press: number, stallFrame: number) => {
      const realMs = Array(40).fill(1000 / 60), work = Array(40).fill(5);
      work[stallFrame] = 550; realMs[stallFrame + 1] = 1000 / 60 + 550;
      return measureHold(...pair(simulate(realMs, press, stallFrame + 5, { work })));
    };
    // The full hold as the boxes held it (about 0.85: 39 counted frames, heldLowS 0.62).
    const full = measureHold(...pair(simulate(Array(80).fill(1000 / 60), 5, 46)));
    expect(full.heldLowS).toBeGreaterThan(0.55);
    expect(full.heldLowS).toBeLessThan(0.65);
    // The press frame's own work stalls (its credit all dead time), and the frame before the press (the press frame then
    // credited the stall from the previous clock read): the same trace either way.
    for (const [press, stall] of [[5, 5], [6, 5]] as const) {
      const h = stalledAt(press, stall);
      expect(h.matches, `press ${press}`).toBe(true);
      expect(h.counted, `press ${press}`).toBeLessThanOrEqual(5);
      expect(h.heldHighS, `press ${press}`).toBeGreaterThan(0.55);       // the bracket holds the stall
      expect(h.thrownPower, `press ${press}`).toBeGreaterThan(0.7);       // a "short" hold thrown long, as on the boxes
      expect(shorterHold(h, full), `press ${press}`).toBe(false);         // so the pair cannot be told apart...
      expect(h.longestFrameMs, `press ${press}`).toBeGreaterThanOrEqual(550);   // ...and the stall measure sees why
      expect(mustSeparate(h), `press ${press}`).toBe(false);
    }
    // A stall before the hold's bracket is not the hold's: the separation is still demanded.
    const realMs = Array(40).fill(1000 / 60), work = Array(40).fill(5);
    work[1] = 450; realMs[2] = 1000 / 60 + 450;
    const early = measureHold(...pair(simulate(realMs, 5, 12, { work })));
    expect(early.longestFrameMs).toBeLessThan(FAST_FRAME_MS);
    expect(mustSeparate(early)).toBe(true);
  });

  it('compares two holds only when one was measurably the shorter', () => {
    const short = measureHold(...pair(simulate(Array(60).fill(1000 / 60), 5, 15)));
    const full = measureHold(...pair(simulate(Array(80).fill(1000 / 60), 5, 50)));
    expect(shorterHold(short, full)).toBe(true);
    const slowShort = measureHold(...pair(simulate([16, 16, 16, 300, 300, 300, 16], 2, 6)));
    const slowFull = measureHold(...pair(simulate([16, 16, 16, 300, 300, 300, 16], 2, 6)));
    expect(shorterHold(slowShort, slowFull)).toBe(false);
  });

  it('demands a toss only where the counted time cannot reach the toss threshold', () => {
    const short = measureHold(...pair(simulate(Array(60).fill(1000 / 60), 5, 15)));
    expect(short.powerHigh).toBeLessThan(THROW_PARAMS.tossPowerThreshold);
    expect(mustToss(short, 'stand')).toBe(true);
    const slow = measureHold(...pair(simulate([16, 16, 16, 300, 300, 300, 16], 2, 6)));
    expect(mustToss(slow, 'stand')).toBe(false);
  });

  it('demands a toss only from a stance the game has a toss clip for: never crouched', () => {
    const short = measureHold(...pair(simulate(Array(60).fill(1000 / 60), 5, 15)));
    // The game's own chooser (`GetThrowAnim`): a crouched thrower standing still has one clip, whatever the power.
    expect(throwAnim(short.thrownPower, 0, 'crouch').clip).toBe('seal_crouch_throwgrenade');
    expect({ stand: mustToss(short, 'stand'), crouch: mustToss(short, 'crouch'), prone: mustToss(short, 'prone') })
      .toEqual({ stand: true, crouch: false, prone: true });
  });
});

function pair(s: { frames: HoldFrame[]; power: number }): [HoldFrame[], number] { return [s.frames, s.power]; }
