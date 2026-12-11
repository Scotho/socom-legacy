// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ControllerInput } from '../src/controllerInput';
import { PadBinding, TEACH_DECLINED_PREFIX, teachDeclinedKey, type BindingEvent } from '../src/padBinding';
import { HOLD_TO_BIND_MS_ADAPTATION, TEACH_STEPS } from '../src/padLayout';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import { SETUP_KEY, parseController } from '../src/startupSettings';

/**
 * LATER 2019 (R509 part B, half 1; product track, a browser adaptation, OT.R28 -- nothing of the game): an unrecognised
 * pad's teach pass is a one-time wizard. Skip on ANY step leaves the whole pass (a pass whose required steps are all
 * taught keeps them); "declined" is kept per pad profile, so the pass is offered once per pad; a step that may be skipped
 * is passed by Next (the panel's, or a tap of the taught Cross); a tap of the taught Circle is Skip.
 */
const HAT_REST = 3.2857;
const HAT = [-1, -1 + 2 / 7, -1 + 4 / 7, -1 + 6 / 7, -1 + 8 / 7, -1 + 10 / 7, -1 + 12 / 7, 1];
const adapter = (index = 0, id = 'Twin USB Joystick (Vendor: 0810 Product: 0001)') => ({
  index, id, connected: true, mapping: '',
  axes: [0, 0, 0, 0, 0, 0, HAT_REST], buttons: Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })),
});
type Pad = ReturnType<typeof adapter>;
const set = (p: Pad, o: { buttons?: number[]; axes?: Record<number, number> } = {}): void => {
  p.buttons.forEach((b, i) => { b.pressed = (o.buttons ?? []).includes(i); b.value = b.pressed ? 1 : 0; });
  p.axes = [0, 0, 0, 0, 0, 0, HAT_REST].map((v, i) => o.axes?.[i] ?? v);
};
const profile = (): ReturnType<typeof parseController> | null => {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (k.startsWith(`${SETUP_KEY}.pad.[`)) return parseController(localStorage.getItem(k));
  }
  return null;
};
const TEACH_INPUT: Record<string, Parameters<typeof set>[1]> = {
  Cross: { buttons: [2] }, Circle: { buttons: [1] }, START: { buttons: [9] },
  'D-pad up': { axes: { 6: HAT[0]! } }, 'D-pad down': { axes: { 6: HAT[4]! } }, 'D-pad left': { axes: { 6: HAT[6]! } }, 'D-pad right': { axes: { 6: HAT[2]! } },
  'Left stick right': { axes: { 0: 1 } }, 'Left stick down': { axes: { 1: 1 } }, 'Right stick right': { axes: { 3: 1 } }, 'Right stick down': { axes: { 2: -1 } },
  Square: { buttons: [3] }, Triangle: { buttons: [0] },
};

function rig(pads: Pad[], start = 10_000) {
  let t = start;
  const b = new PadBinding({ pads: { getGamepads: () => pads }, now: () => t });
  const events: BindingEvent[] = [];
  b.onChange((e) => { events.push(e); });
  const hold = (o: Parameters<typeof set>[1], ms: number): void => { for (let e = 0; e < ms; e += 16) { set(pads[0]!, o); b.frame(t += 16); } };
  const rest = (): void => hold({}, 64);
  const teachRequired = (): void => { for (const s of TEACH_STEPS.filter((x) => x.required)) { rest(); hold(TEACH_INPUT[s.name]!, HOLD_TO_BIND_MS_ADAPTATION + 32); } rest(); };
  return { b, events, hold, rest, teachRequired, kinds: () => events.map((e) => e.kind) };
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('Skip leaves the whole pass, on any step', () => {
  it('Skip on a required step: the pass ends, nothing is saved, the pad is declined', () => {
    const r = rig([adapter()]);
    r.rest();
    expect(r.b.teachDeclined()).toBe(false);
    r.b.teach();
    r.hold(TEACH_INPUT['Cross']!, HOLD_TO_BIND_MS_ADAPTATION + 32);
    r.rest();
    expect(r.b.teachState()).toMatchObject({ name: 'Circle', required: true });
    expect(r.b.skipPass()).toBe(true);
    expect(r.b.teachState()).toBeNull();
    expect(r.events.at(-1)).toMatchObject({ kind: 'end', why: 'cancelled' });
    expect(profile()).toBeNull();
    expect(r.b.usable()).toBe(false);
    expect(r.b.teachDeclined()).toBe(true);
    expect(r.b.skipPass(), 'no pass: nothing to skip').toBe(false);
  });

  it('Skip once the required steps are taught keeps them: the layout is saved, the pad usable, not declined', () => {
    const r = rig([adapter()]);
    r.rest();
    r.b.teach();
    r.teachRequired();
    expect(r.b.teachState()).toMatchObject({ name: 'Square', required: false });
    expect(r.b.skipPass()).toBe(true);
    expect(r.b.teachState()).toBeNull();
    expect(r.kinds()).toContain('taught');
    expect(profile()!.layout!.buttons[0]).toEqual({ button: 2 });
    expect(profile()!.layout!.buttons[2]).toBeNull();
    expect(r.b.usable()).toBe(true);
    expect(r.b.teachDeclined()).toBe(false);
  });

  it('a tap of the taught Circle is Skip on a required step too; a tap of the taught Cross is Next on a step that may be skipped', () => {
    const r = rig([adapter()]);
    r.rest();
    r.b.teach();
    r.teachRequired();
    expect(r.b.teachState()).toMatchObject({ name: 'Square' });
    r.hold(TEACH_INPUT['Cross']!, 200);                          // a tap of the taught Cross: Next
    r.rest();
    expect(r.b.teachState()).toMatchObject({ name: 'Triangle' });
    r.hold(TEACH_INPUT['Cross']!, HOLD_TO_BIND_MS_ADAPTATION + 32);   // a hold of it: refused as already Cross
    expect((r.events.at(-1) as { words?: string }).words).toMatch(/already Cross/);
    r.rest();
    r.hold(TEACH_INPUT['Circle']!, 200);                         // a tap of the taught Circle: Skip (kept: required done)
    r.rest();
    expect(r.b.teachState()).toBeNull();
    expect(r.kinds()).toContain('taught');

    localStorage.clear();
    const q = rig([adapter()]);
    q.rest();
    q.b.teach();
    for (const n of ['Cross', 'Circle', 'START']) { q.rest(); q.hold(TEACH_INPUT[n]!, HOLD_TO_BIND_MS_ADAPTATION + 32); }
    q.rest();
    expect(q.b.teachState()).toMatchObject({ name: 'D-pad up', required: true });
    q.hold(TEACH_INPUT['Cross']!, 200);                          // Cross's tap on a required step: nothing
    q.rest();
    expect(q.b.teachState()).toMatchObject({ name: 'D-pad up' });
    q.hold(TEACH_INPUT['Circle']!, 200);                         // Circle's tap on a required step: the pass left
    q.rest();
    expect(q.b.teachState()).toBeNull();
    expect(q.events.at(-1)).toMatchObject({ kind: 'end', why: 'cancelled' });
    expect(profile()).toBeNull();
    expect(q.b.teachDeclined()).toBe(true);
  });

  it('Next (skipStep) still passes only a step that may be skipped', () => {
    const r = rig([adapter()]);
    r.rest();
    r.b.teach();
    expect(r.b.skipStep()).toBe(false);
    r.teachRequired();
    expect(r.b.skipStep()).toBe(true);
    expect(r.b.teachState()).toMatchObject({ name: 'Triangle' });
  });
});

describe('declined is kept per pad profile', () => {
  it('a fresh machine for the same pad reads it declined; another pad does not', () => {
    const r = rig([adapter()]);
    r.rest();
    r.b.teach();
    r.b.skipPass();
    expect(r.b.teachDeclined()).toBe(true);
    const same = rig([adapter()], 50_000);
    same.rest();
    expect(same.b.teachDeclined()).toBe(true);
    const other = rig([adapter(0, 'Generic USB Gamepad (Vendor: 0079 Product: 0006)')], 90_000);
    other.rest();
    expect(other.b.teachDeclined()).toBe(false);
    expect(new PadBinding({ pads: { getGamepads: () => [] } }).teachDeclined(), 'no pad: never declined').toBe(false);
  });

  it("its key is the pad profile's identity under a prefix of its own, listed in the page's inventory", () => {
    const p = adapter();
    const input = new ControllerInput();
    input.poll({ getGamepads: () => [p] });
    input.save();
    const profileKey = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).find((k) => k.startsWith(`${SETUP_KEY}.pad.[`))!;
    expect(teachDeclinedKey(p)).toBe(TEACH_DECLINED_PREFIX + profileKey.slice(`${SETUP_KEY}.pad.`.length));
    expect(TEACH_DECLINED_PREFIX.startsWith(`${SETUP_KEY}.pad.`), 'not read as a pad profile').toBe(false);
    expect(PAGE_SETTING_KEYS).toContain(TEACH_DECLINED_PREFIX.slice(0, -1));
  });

  it('a pass begun again and taught leaves the pad usable (declined then reads nothing)', () => {
    const r = rig([adapter()]);
    r.rest();
    r.b.teach();
    r.b.skipPass();
    r.rest();
    expect(r.b.teach()).toBe(true);
    r.teachRequired();
    r.b.skipPass();
    expect(r.b.usable()).toBe(true);
  });
});

/**
 * The fresh review of the pad batch (e8dcf57e84), SF-1 (product track, a browser adaptation): a pad already taught (its
 * layout stored) and taught again, then Skip -- the panel's, or a tap of the taught Circle -- CANCELS the pass and keeps the
 * old layout exactly: config.layout and the stored profile byte for byte, its optional buttons still bound. Only a pass
 * that runs to its end replaces the layout. An untaught pad's Skip keeps its draft, as before (`./padTeachDraft.test.ts`).
 */
describe('Skip on a re-teach keeps the layout the pad had', () => {
  const ALL: Record<string, Parameters<typeof set>[1]> = {
    ...TEACH_INPUT, L1: { buttons: [4] }, R1: { buttons: [5] }, L2: { buttons: [6] }, R2: { buttons: [7] }, SELECT: { buttons: [8] }, L3: { buttons: [10] }, R3: { buttons: [11] },
  };
  const profileText = (): string | null => {
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (k.startsWith(`${SETUP_KEY}.pad.[`)) return localStorage.getItem(k); }
    return null;
  };
  const taughtAll = () => {
    const r = rig([adapter()]);
    r.rest();
    r.b.teach();
    for (const s of TEACH_STEPS) { r.rest(); r.hold(ALL[s.name]!, HOLD_TO_BIND_MS_ADAPTATION + 32); }
    r.rest();
    expect(r.kinds()).toContain('taught');
    expect(TEACH_STEPS.every((s) => (s.kind === 'button' ? profile()!.layout!.buttons[s.target] : profile()!.layout!.axes[s.target]) !== null), 'all 20 set').toBe(true);
    return r;
  };

  for (const how of ['the panel\'s Skip', 'a tap of the taught Circle'] as const) {
    it(`a fully taught pad taught again, the eleven held, then ${how}: the layout unchanged, its optional buttons bound`, () => {
      const r = taughtAll();
      const before = profileText();
      const layout = JSON.stringify(r.b.input.config.layout);
      r.events.length = 0;
      expect(r.b.teach()).toBe(true);
      r.teachRequired();
      expect(r.b.teachState()).toMatchObject({ name: 'Square' });
      if (how === 'the panel\'s Skip') expect(r.b.skipPass()).toBe(true);
      else { r.hold(TEACH_INPUT['Circle']!, 200); r.rest(); }
      expect(r.b.teachState()).toBeNull();
      expect(r.events.at(-1)).toMatchObject({ kind: 'end', why: 'cancelled' });
      expect(r.kinds()).not.toContain('taught');
      expect(JSON.stringify(r.b.input.config.layout)).toBe(layout);
      expect(profileText()).toBe(before);
      expect(profile()!.layout!.buttons[2], 'Square still bound').toEqual({ button: 3 });
      expect(profile()!.layout!.buttons[11], 'R3 still bound').toEqual({ button: 11 });
      expect(r.b.usable()).toBe(true);
    });
  }

  it('Skip on a required step of a re-teach keeps the layout too, and writes no declined record or draft', () => {
    const r = taughtAll();
    const before = profileText();
    const keys = localStorage.length;
    r.b.teach();
    r.rest(); r.hold(TEACH_INPUT['Cross']!, HOLD_TO_BIND_MS_ADAPTATION + 32); r.rest();
    expect(r.b.skipPass()).toBe(true);
    expect(profileText()).toBe(before);
    expect(localStorage.length, 'nothing new stored').toBe(keys);
    expect(r.b.usable()).toBe(true);
  });

  it('a re-teach run to its end still replaces the layout', () => {
    const r = taughtAll();
    r.b.teach();
    // every step again, Square on a new raw button (Triangle's old one moved: Triangle then on L1's)
    const again: Record<string, Parameters<typeof set>[1]> = { ...ALL, Square: { buttons: [0] }, Triangle: { buttons: [3] } };
    for (const s of TEACH_STEPS) { r.rest(); r.hold(again[s.name]!, HOLD_TO_BIND_MS_ADAPTATION + 32); }
    r.rest();
    expect(r.kinds().filter((k) => k === 'taught').length).toBe(2);
    expect(profile()!.layout!.buttons[2]).toEqual({ button: 0 });
    expect(profile()!.layout!.buttons[3]).toEqual({ button: 3 });
  });
});
