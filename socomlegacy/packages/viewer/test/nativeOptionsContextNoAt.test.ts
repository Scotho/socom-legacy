import { describe, expect, it } from 'vitest';
import { CardSlots } from '@s2u/card';
import { OptionGlobals, UiVarManager, ValveStore, VALVE_TYPE } from '@s2u/ui';
import { connectNativeOptions, liveOptionValue } from '../src/nativeOptionsContext';
import type { NativeOptionsState } from '../src/nativeOptionsHost';

/**
 * A field fault (product track, a browser adaptation): `[...].at is not a function` on older browsers, from
 * `liveOptionValue`. The last native Options context is read by index, so the page works without `Array.prototype.at`.
 * The contexts are mounted as test/settingsDiag.test.ts mounts them.
 */

const memory = (): CardSlots => {
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } };
  return new CardSlots(() => storage as unknown as Storage, () => undefined, { now: () => 5_000 });
};

const state = (invert: number): NativeOptionsState => {
  const valves = new ValveStore();
  valves.set('INVERT_PITCH_CONTROLLER', invert, VALVE_TYPE.PERSIST);
  const globals = new OptionGlobals();
  globals.store({ find: (k) => valves.find(k) });
  return { valves, globals, uiVars: new UiVarManager(), config: { contents: () => ({ data: {} }), restore: () => true } } as unknown as NativeOptionsState;
};

/** Runs `fn` with `Array.prototype.at` removed, as an older browser has it; restored in a finally. */
function withoutAt<T>(fn: () => T): T {
  const proto = Array.prototype as { at?: unknown };
  const saved = Object.getOwnPropertyDescriptor(Array.prototype, 'at');
  delete proto.at;
  try { return fn(); } finally { if (saved) Object.defineProperty(Array.prototype, 'at', saved); }
}

describe('liveOptionValue without Array.prototype.at', () => {
  it('reads the last mounted context, the same value as with at present, and does not throw', () => {
    const slots = memory();
    const first = connectNativeOptions(slots, state(0));
    const last = connectNativeOptions(slots, state(1));
    try {
      const withAt = liveOptionValue(slots, 'valve', 'INVERT_PITCH_CONTROLLER');
      expect(withAt).toBe(1);
      let without: number | undefined;
      expect(() => { without = withoutAt(() => liveOptionValue(slots, 'valve', 'INVERT_PITCH_CONTROLLER')); }).not.toThrow();
      expect(without).toBe(withAt);
      expect(typeof Array.prototype.at).toBe('function');   // restored
    } finally { last.dispose?.(); first.dispose?.(); }
  });

  it('with no context mounted it answers undefined and does not throw', () => {
    const slots = memory();
    let value: number | undefined = 0;
    expect(() => { value = withoutAt(() => liveOptionValue(slots, 'valve', 'INVERT_PITCH_CONTROLLER')); }).not.toThrow();
    expect(value).toBeUndefined();
  });
});
