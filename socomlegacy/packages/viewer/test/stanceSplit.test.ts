// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StancePress } from '../src/controllerInput';
import { STANCE_FULL_PRESS_READING, STANCE_PRESS_ACTIVE_PLACEHOLDER, STANCE_PRESS_REARM_READING } from '../src/stanceButton';
import {
  STANCE_SPLIT_BOUNDS_ADAPTATION, STANCE_SPLIT_KEY, controllerStanceSplit, resetControllerStanceSplit, savePreference, setControllerStanceSplit,
} from '../src/startupSettings';

/**
 * OT.R177 (the owner, 2026-11-29 ~23:00Z, seat redotcom-53; a labelled departure, a browser adaptation): the crouch /
 * prone split -- how firm a pressure press must be to be the full press (prone) -- is a player setting, stored in this
 * browser, defaulting to the original's `STANCE_FULL_PRESS_READING` (0.3; `FUN_00594cf0` D:L453336-453341; research 373
 * section 1, reading pending review), which stays the named reading. `StancePress` reads the setting in place of the
 * constant; nothing else of the stance changes. Unit tests over synthetic pressure timelines only.
 */
beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); vi.resetModules(); });

/** Steps a press through `values` (one game frame each); answers every frame's decision. */
const run = (p: StancePress, values: readonly (number | 'cancel')[]): ('light' | 'full' | null)[] =>
  values.map((v) => (v === 'cancel' ? p.step(0, true) : p.step(v)));
/** One press from rest: armed, rising to `peak`, then falling. */
const press = (peak: number): number[] => [0, 0, peak / 2, peak, peak / 2, 0, 0];
const decided = (out: readonly ('light' | 'full' | null)[]): 'light' | 'full' | null => out.find((x) => x !== null) ?? null;

/** The step as it was with the constant (frozen here, our own code before OT.R177), the default's oracle. */
class ConstantStancePress {
  private armed = false; private peak = 0; private rest = Infinity;
  step(pressure: number, cancelled = false): 'light' | 'full' | null {
    const v = Number.isFinite(pressure) ? Math.max(0, Math.min(1, pressure)) : 0;
    if (cancelled) { this.armed = false; this.peak = 0; return null; }
    this.rest = v <= STANCE_PRESS_ACTIVE_PLACEHOLDER ? this.rest + 1 : 0;
    if (!this.armed) { this.armed = this.rest > STANCE_PRESS_REARM_READING; return null; }
    let done = false;
    if (v > this.peak) { this.peak = v; done = v >= STANCE_FULL_PRESS_READING; } else if (v < this.peak) done = true;
    if (!done) return null;
    const out = this.peak < STANCE_FULL_PRESS_READING ? 'light' : 'full';
    this.armed = false; this.peak = 0;
    return out;
  }
}

describe('the setting', () => {
  it('its bounds: 5%-95% in 5% steps, a labelled adaptation', () => {
    expect(STANCE_SPLIT_BOUNDS_ADAPTATION).toEqual({ min: 0.05, max: 0.95, step: 0.05 });
  });
  it('the default IS the original reading, exactly', () => {
    expect(controllerStanceSplit()).toBe(STANCE_FULL_PRESS_READING);
    expect(STANCE_FULL_PRESS_READING).toBe(0.3);
  });
  it('set, clamped to the bounds and rounded to the step', () => {
    setControllerStanceSplit(0.5); expect(controllerStanceSplit()).toBe(0.5);
    setControllerStanceSplit(0.33); expect(controllerStanceSplit()).toBe(0.35);
    setControllerStanceSplit(0.99); expect(controllerStanceSplit()).toBe(0.95);
    setControllerStanceSplit(0); expect(controllerStanceSplit()).toBe(0.05);
  });
  it('a stored value off the grid or out of range reads as the default', () => {
    for (const bad of ['abc', '0.33', '2', '-1', '', '0']) {
      savePreference(STANCE_SPLIT_KEY, bad);
      expect(controllerStanceSplit()).toBe(STANCE_FULL_PRESS_READING);
    }
  });
  it('the reset restores 0.3', () => {
    setControllerStanceSplit(0.7);
    resetControllerStanceSplit();
    expect(controllerStanceSplit()).toBe(STANCE_FULL_PRESS_READING);
  });
  it('survives a reload', async () => {
    setControllerStanceSplit(0.6);
    vi.resetModules();
    const fresh = await import('../src/startupSettings');
    expect(fresh.controllerStanceSplit()).toBe(0.6);
  });
});

describe('StancePress reads it', () => {
  it('at the default, every decision is the constant\'s, over many timelines (the existing cases\' kinds among them)', () => {
    let seed = 7;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const LEVELS = [0, 0, 0.05, 0.1, 0.2, 0.25, 0.29, 0.3, 0.31, 0.5, 0.8, 1];
    for (let n = 0; n < 400; n++) {
      const values = Array.from({ length: 40 }, () => (rnd() < 0.03 ? 'cancel' as const : LEVELS[Math.floor(rnd() * LEVELS.length)]!));
      expect(run(new StancePress(), values)).toEqual(run(new ConstantStancePress() as unknown as StancePress, values));
    }
  });
  it('a moved split changes the decision both ways', () => {
    expect(decided(run(new StancePress(), press(0.25)))).toBe('light');
    setControllerStanceSplit(0.2);
    expect(decided(run(new StancePress(), press(0.25)))).toBe('full');
    resetControllerStanceSplit();
    expect(decided(run(new StancePress(), press(0.4)))).toBe('full');
    setControllerStanceSplit(0.5);
    expect(decided(run(new StancePress(), press(0.4)))).toBe('light');
  });
  it('a moved split is read at once, by a press already made (no reload)', () => {
    const p = new StancePress();
    setControllerStanceSplit(0.9);
    expect(decided(run(p, press(0.6)))).toBe('light');
  });
  it('an injected split wins (the tests\' and the walkthrough\'s readout)', () => {
    expect(decided(run(new StancePress(() => 0.1), press(0.15)))).toBe('full');
  });
});
