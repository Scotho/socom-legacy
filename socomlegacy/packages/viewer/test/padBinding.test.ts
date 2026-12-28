// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { padKey } from '../src/controllerInput';
import { CROUCH_BIND, FEATURE_BIND_BASE, LISTEN_MS, PRONE_BIND, PadBinding, reopenPressurePad, type BindingEvent, type PadBindingStore } from '../src/padBinding';
import { PRESSURE_PAD_ID, PRESSURE_PAD_INDEX, pressurePad } from '../src/pressurePad';
import { bindHooks, FEATURE_BINDS_KEY, featureBindsRecord, PAGE_FEATURES, parseFeatureBinds, storedFeatureBinds } from '../src/padExtras';
import { GamePad, PAD_SELECTION_KEY } from '../src/setupPad';
import { PAD_BUTTON_NAMES, SETUP_KEY, defaultController, parseController, setControllerStanceMode } from '../src/startupSettings';

/**
 * CX-14: `../src/padBinding`, the pad-binding machine lifted out of the setup page's Controller view
 * (`mountControllerView`, retired with CX-26: its machine was its one live part) so the console's
 * button mapping screen drives it too. Its own rules, with no DOM: the events it says, the profile it writes, the
 * device choice through the store it is given, the listen's clock. A browser adaptation (MU.R1, OT.R28).
 */
const pad = (id = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', n = 18, mapping = 'standard') => ({
  index: 0, id, connected: true, mapping,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: n }, () => ({ pressed: false, value: 0 })),
});
type Pad = ReturnType<typeof pad>;
const hold = (p: Pad, ...down: number[]): void => { p.buttons.forEach((b, i) => { b.pressed = down.includes(i); b.value = b.pressed ? 1 : 0; }); };
const profile = (): ReturnType<typeof parseController> | null => {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (k.startsWith(`${SETUP_KEY}.pad.`) && k !== PAD_SELECTION_KEY) return parseController(localStorage.getItem(k));
  }
  return null;
};
const memoryStore = (): PadBindingStore & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, read: (k) => m.get(k) ?? null, save: (k, v) => { m.set(k, v); } };
};

function rig(o: { p?: Pad; store?: PadBindingStore } = {}) {
  const p = o.p ?? pad();
  let t = 5000;
  let pads: Pad[] = [p];
  // `holdMs: 0`: these tests pin the listen's rules with the press taken at once; the hold (LATER 380) has its own below.
  const b = new PadBinding({ pads: { getGamepads: () => pads }, now: () => t, holdMs: 0, ...(o.store ? { store: o.store } : {}) });
  const events: BindingEvent[] = [];
  b.onChange((e) => { events.push(e); });
  const step = (...down: number[]): void => { hold(p, ...down); b.frame(t += 16); };
  return { p, b, events, step, kinds: () => events.map((e) => e.kind), at: (v: number) => { t = v; }, now: () => t, lose: () => { pads = []; }, back: () => { pads = [p]; } };
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('padBinding: the listen', () => {
  it('waits for every button released, takes the one button pressed, and writes it under the profile', () => {
    const r = rig();
    r.b.frame(r.now());
    hold(r.p, 0);                                        // Cross held from the press that chose the action
    expect(r.b.listen(2)).toBe(true);
    expect(r.b.capturing()).toBe(true);
    expect(r.b.released()).toBe(false);
    r.step(0);
    expect(r.kinds()).toEqual(['listen']);
    r.step();
    expect(r.b.released()).toBe(true);
    expect(r.kinds()).toEqual(['listen', 'released']);
    r.step(16, 3);                                       // two at once: not taken
    expect(r.b.capturing()).toBe(true);
    r.step(16);
    expect(r.events.at(-1)).toEqual({ kind: 'bound', action: 2, physical: 16 });
    expect(r.b.capturing()).toBe(false);
    expect(r.b.listening()).toBe(-1);
    expect(profile()!.bindings[2]).toBe(16);
    expect(r.b.actions()[2]).toEqual({ index: 2, name: 'Square', physical: 16, custom: true });
    expect(r.b.actions()[0]).toEqual({ index: 0, name: 'Cross', physical: 0, custom: false });
    expect(r.b.label(16)).toBe('PS');                     // OBF-10: a PlayStation pad's own print
  });

  it('the clock: 12 s left at the start, still listening at 12000 ms, ended "timeout" past it', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(8);
    const start = r.now();
    expect(r.b.remaining()).toBe(LISTEN_MS);
    expect(LISTEN_MS).toBe(12000);
    r.at(start + 4500);
    expect(r.b.remaining()).toBe(7500);
    r.b.frame(start + 12000);
    expect(r.b.capturing()).toBe(true);
    r.b.frame(start + 12001);
    expect(r.events.at(-1)).toEqual({ kind: 'end', action: 8, why: 'timeout' });
    expect(r.b.remaining()).toBe(0);
    expect(profile()).toBeNull();
  });

  it('L1 + R1 together cancel, before any release; a pad lost ends it "disconnected"; a non-standard pad is refused', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(9);
    r.step(4, 5);
    expect(r.events.at(-1)).toEqual({ kind: 'end', action: 9, why: 'cancelled' });
    r.b.listen(10);
    r.lose();
    r.b.frame(r.now() + 16);
    expect(r.events.at(-1)).toEqual({ kind: 'end', action: 10, why: 'disconnected' });
    expect(r.b.standard()).toBe(false);
    expect(r.b.listen(10)).toBe(false);
    const odd = rig({ p: pad('Some HID pad', 12, '') });
    odd.b.frame(odd.now());
    expect(odd.b.raw).not.toBeNull();
    expect(odd.b.standard()).toBe(false);
    expect(odd.b.listen(0)).toBe(false);
    expect(odd.events).toEqual([]);
  });

  it('a lost window ends a listen ("idle"); stop ends one and is nothing without one; cancel always says "cancelled"', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(1);
    r.b.blur();
    expect(r.events.at(-1)).toEqual({ kind: 'end', action: 1, why: 'idle' });
    r.b.focus();
    r.b.listen(1);
    r.b.stop();
    expect(r.events.at(-1)).toEqual({ kind: 'end', action: 1, why: 'idle' });
    const n = r.events.length;
    r.b.stop();
    expect(r.events).toHaveLength(n);
    r.b.cancel();
    expect(r.events.at(-1)).toEqual({ kind: 'end', action: -1, why: 'cancelled' });
  });
});

describe('padBinding: the conflict', () => {
  const ask = (r: ReturnType<typeof rig>, action: number, physical: number): void => {
    r.step();
    r.b.listen(action);
    r.step();
    r.step(physical);
  };

  it('Swap: the two exchange; the walker is not held back while the question is asked', () => {
    const r = rig();
    r.b.frame(r.now());
    ask(r, 4, 7);
    expect(r.b.question()).toEqual({ action: 4, physical: 7, occupied: 7, refused: null });
    expect(r.b.capturing()).toBe(false);
    expect(r.b.listening()).toBe(4);
    r.step(7);                                           // the question waits: frames take nothing
    expect(r.kinds().at(-1)).toBe('conflict');
    r.b.answer('swap');
    expect(r.events.at(-1)).toEqual({ kind: 'bound', action: 4, physical: 7 });
    expect(profile()!.bindings.slice(4, 8)).toEqual([7, 5, 6, 4]);
    expect(r.b.question()).toBeNull();
  });

  it('Replace leaves the other unbound; Replace on Cross, Circle or START is refused and the question stays; Cancel stores nothing', () => {
    const r = rig();
    r.b.frame(r.now());
    ask(r, 5, 6);
    r.b.answer('replace');
    expect(profile()!.bindings.slice(5, 7)).toEqual([6, -1]);
    expect(r.b.label(-1)).toBe('Unbound');
    const before = profile();
    for (const occupied of [0, 1, 9]) {
      ask(r, 3, occupied);
      r.b.answer('replace');
      const words = `${['Cross', 'Circle', 'START'][[0, 1, 9].indexOf(occupied)]} must stay bound: the menus need it. Swap instead, or cancel.`;
      expect(r.events.at(-1)).toEqual({ kind: 'refused', question: { action: 3, physical: occupied, occupied, refused: words }, words });
      expect(r.b.question()?.refused).toBe(words);
      expect(profile()).toEqual(before);
      r.b.answer('cancel');
      expect(r.events.at(-1)).toEqual({ kind: 'end', action: 3, why: 'cancelled' });
      expect(r.b.question()).toBeNull();
    }
    expect(profile()).toEqual(before);
    r.b.answer('swap');                                  // no question: nothing
    expect(profile()).toEqual(before);
  });

  // Task W2ibPC6c: the START menu's confirms reach YES only by d-pad Left (`../src/startMenu`), so the menus need the d-pad
  // as they need Cross, Circle and START: Replace on a direction is refused, Swap (every action kept bound) is not.
  it('Replace on a d-pad direction is refused and the question stays; Swap onto it binds and keeps the direction bound', () => {
    const names = ['D-pad up', 'D-pad down', 'D-pad left', 'D-pad right'];
    for (const occupied of [12, 13, 14, 15]) {
      localStorage.clear();
      const r = rig();
      r.b.frame(r.now());
      ask(r, 3, occupied);
      const before = profile();
      r.b.answer('replace');
      const words = `${names[occupied - 12]} must stay bound: the menus need it. Swap instead, or cancel.`;
      expect(r.events.at(-1), String(occupied)).toEqual({ kind: 'refused', question: { action: 3, physical: occupied, occupied, refused: words }, words });
      expect(profile()).toEqual(before);
      r.b.answer('swap');
      expect(r.events.at(-1)).toEqual({ kind: 'bound', action: 3, physical: occupied });
      expect([profile()!.bindings[3], profile()!.bindings[occupied]]).toEqual([occupied, 3]);
    }
  });

  it('a pad lost while the question is asked ends it "disconnected"', () => {
    const r = rig();
    r.b.frame(r.now());
    ask(r, 2, 3);
    r.lose();
    r.b.frame(r.now() + 16);
    expect(r.events.at(-1)).toEqual({ kind: 'end', action: 2, why: 'disconnected' });
    expect(r.b.question()).toBeNull();
  });
});

describe('padBinding: no lock-out by a Swap from an unbound action (the batch review\'s F2)', () => {
  it('fire mode onto R3\'s button by Replace (R3 unbound), then R3 onto d-pad Left\'s button: Swap refused, the question kept', () => {
    const L3 = 10, R3 = 11, LEFT = 14;
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(L3); r.step(); r.step(R3);
    r.b.answer('replace');
    expect(r.b.actions()[R3]!.physical).toBe(-1);
    r.b.listen(R3); r.step(); r.step(LEFT);
    expect(r.b.question()).toMatchObject({ action: R3, occupied: LEFT });
    r.b.answer('swap');
    expect(r.events.at(-1)!.kind).toBe('refused');
    expect(r.b.question()?.refused).toContain('must stay bound');
    expect(r.b.actions()[LEFT]!.physical).toBe(LEFT);
    expect(r.b.actions()[R3]!.physical).toBe(-1);
    r.b.answer('cancel');
    expect(r.b.question()).toBeNull();
  });
  it('a Swap from a bound action onto a menu button still works', () => {
    const SQUARE = 2, LEFT = 14;
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(SQUARE); r.step(); r.step(LEFT);
    r.b.answer('swap');
    expect([r.b.actions()[SQUARE]!.physical, r.b.actions()[LEFT]!.physical]).toEqual([LEFT, SQUARE]);
  });
});

describe('padBinding: the settings beside the bindings', () => {
  it('Restore defaults writes defaultController() (a listen ended first); the dead zone clamps to 0-0.4; the crouch saves', () => {
    const r = rig();
    r.b.frame(r.now());
    // LATER 1962: one zone per stick, each its own field; `deadZone` left as stored (the default here).
    r.b.setDeadZone('left', 0.3);
    expect(profile()!.deadZoneLeft).toBe(0.3);
    expect(profile()!.deadZone).toBe(defaultController().deadZone);
    r.b.setDeadZone('right', 0.9);
    expect(r.b.deadZones()).toEqual([0.3, 0.4]);
    r.b.setDeadZone('left', -1);
    expect(r.b.deadZones()).toEqual([0, 0.4]);
    r.b.resetDeadZones();
    expect(r.b.deadZones()).toEqual([defaultController().deadZone, defaultController().deadZone]);
    r.b.setCrouch(10);
    expect(profile()!.crouch).toBe(10);
    expect(r.b.crouch()).toBe(10);
    r.b.listen(0);
    r.b.restoreDefaults();
    expect(r.kinds().slice(-2)).toEqual(['end', 'restored']);
    expect(profile()).toEqual(defaultController());
    expect(profile()!.deadZone).toBe(0.05);                     // WM-PAD-DEADZONE: Restore defaults writes the default, 5 percent
  });

  // PP-5 (OT.R67; PP.R1: "bind prone and crouch as two separate keybinds, as those who use emulators do"): Crouch (the
  // crouch shortcut's field, its saved values kept) and Prone are listened for and bound as the sixteen are.
  it('Crouch and Prone listen and bind like a button; a button an action uses is taken without a question (it is masked)', () => {
    const r = rig();
    r.b.frame(r.now());
    expect([r.b.bindName(CROUCH_BIND), r.b.bindName(PRONE_BIND), r.b.bindName(3)]).toEqual(['Crouch', 'Prone', 'Triangle']);
    expect(r.b.listen(CROUCH_BIND)).toBe(true);
    r.step();
    r.step(11);
    expect(r.b.crouch()).toBe(11);
    expect(profile()!.crouch).toBe(11);
    expect(r.events.at(-1)).toEqual({ kind: 'bound', action: CROUCH_BIND, physical: 11 });
    r.step();
    expect(r.b.listen(PRONE_BIND)).toBe(true);
    r.step();
    r.step(10);                                          // L3: the logical L3's button, taken over (masked)
    expect(r.b.prone()).toBe(10);
    expect(profile()!).toMatchObject({ crouch: 11, prone: 10 });
    expect(r.b.actions()[10]!.physical).toBe(10);          // the action keeps its binding; the match masks the button
  });

  it('Prone on Crouch\'s button asks; Swap trades them, Replace unbinds Crouch, Cancel keeps both', () => {
    for (const [answer, want] of [['swap', { crouch: 12, prone: 11 }], ['replace', { crouch: -1, prone: 11 }], ['cancel', { crouch: 11, prone: 12 }]] as const) {
      localStorage.clear();
      const r = rig();
      r.b.frame(r.now());
      r.b.setCrouch(11);
      r.b.setProne(12);
      r.b.listen(PRONE_BIND);
      r.step();
      r.step(11);
      expect(r.b.question(), answer).toMatchObject({ action: PRONE_BIND, physical: 11, occupied: CROUCH_BIND });
      r.b.answer(answer);
      expect({ crouch: r.b.crouch(), prone: r.b.prone() }, answer).toEqual(want);
    }
  });

  // The batch review's F1: the menus need Cross, Circle and START (`resolveConflict`'s rule), so no bind takes them.
  // Task W2ibPC6c: and the d-pad, which the START menu's confirms need (a bind masks its button in the match).
  it('Crouch or Prone on Cross, Circle, START or a d-pad direction is refused, the listen kept; another button then binds', () => {
    for (const menu of [0, 1, 9, 12, 13, 14, 15]) {
      localStorage.clear();
      const r = rig();
      r.b.frame(r.now());
      r.b.listen(PRONE_BIND);
      r.step();
      r.step(menu);
      expect(r.b.prone(), String(menu)).toBe(-1);
      expect(r.events.at(-1)).toMatchObject({ kind: 'refused' });
      expect((r.events.at(-1) as { words: string }).words).toMatch(/must stay a menu button/);
      expect((r.events.at(-1) as { words: string }).words).toMatch(/cannot take Cross, Circle, START or the d-pad/);
      expect(r.b.listening()).toBe(PRONE_BIND);
      r.step();
      r.step(11);
      expect(r.b.prone()).toBe(11);
    }
  });

  // The batch review's F4: an action listened onto a bind's button asks, as onto another action's.
  it('an action onto a bind\'s button asks; Swap gives the bind the action\'s old button, Replace unbinds it', () => {
    for (const [answer, want] of [['swap', 10], ['replace', -1]] as const) {
      localStorage.clear();
      const r = rig();
      r.b.frame(r.now());
      r.b.setCrouch(16);                                  // the centre button, no action's
      r.b.listen(10);                                     // L3
      r.step();
      r.step(16);                                         // Crouch's button
      expect(r.b.question(), answer).toMatchObject({ action: 10, physical: 16, occupied: CROUCH_BIND });
      r.b.answer(answer);
      expect([r.b.actions()[10]!.physical, r.b.crouch()], answer).toEqual([16, want]);
    }
  });

  // SEPARATE puts Prone on Triangle's button (`enterSeparate`): a question about Triangle moves Prone with it, or the
  // action that took the button would be masked by Prone in a match (`ControllerInput`).
  it('SEPARATE: a rebind that takes, or gives, Triangle\'s button moves the Prone bind that shares it', () => {
    for (const [listening, held, answer, want] of [
      [0, 3, 'swap', { bound: 3, triangle: 0, prone: 0 }], [2, 3, 'swap', { bound: 3, triangle: 2, prone: 2 }],
      [2, 3, 'replace', { bound: 3, triangle: -1, prone: -1 }],
      [3, 2, 'swap', { bound: 2, triangle: 2, prone: 2 }], [3, 0, 'swap', { bound: 0, triangle: 0, prone: 0 }],
    ] as const) {
      localStorage.clear();
      const r = rig(), how = `${listening} onto ${held}, ${answer}`;
      r.b.frame(r.now());
      expect(r.b.enterSeparate(), how).toBe(true);
      expect(r.b.prone(), how).toBe(3);
      r.b.listen(listening);
      r.step();
      r.step(held);
      expect(r.b.question(), how).toMatchObject({ action: listening, physical: held });
      r.b.answer(answer);
      expect({ bound: r.b.actions()[listening]!.physical, triangle: r.b.actions()[3]!.physical, prone: r.b.prone() }, how).toEqual(want);
      expect(profile()!.prone, how).toBe(want.prone);
    }
  });

  it('setProne saves under the profile; Restore defaults unbinds both', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.setCrouch(10);
    r.b.setProne(6);
    expect(profile()!).toMatchObject({ crouch: 10, prone: 6 });
    r.b.restoreDefaults();
    expect(profile()!).toMatchObject({ crouch: -1, prone: -1 });
  });

  it('an Xbox layout names its buttons in its own words', () => {
    const r = rig({ p: pad('Xbox 360 Controller (XInput STANDARD GAMEPAD)', 17) });
    r.b.frame(r.now());
    expect([0, 4, 9, 12].map((i) => r.b.label(i))).toEqual(['A / Cross', 'LB', 'Menu', 'Up']);
    expect(r.b.label(16)).toBe('Guide');                 // OBF-10: the centre button, as the overlay's binding names it
  });

  it('the device choice: read from the store it is given, written there on select (a listen ended, then "device")', () => {
    const store = memoryStore();
    const p = pad();
    store.m.set(PAD_SELECTION_KEY, padKey(p));
    const r = rig({ p, store });
    expect(r.b.selection()).toBe(padKey(p));
    r.b.frame(r.now());
    r.b.listen(0);
    r.b.select('auto');
    expect(r.kinds().slice(-2)).toEqual(['end', 'device']);
    expect(store.m.get(PAD_SELECTION_KEY)).toBe('auto');
    expect(localStorage.getItem(PAD_SELECTION_KEY)).toBeNull();
    expect(r.b.selection()).toBe('auto');
  });

  it('the sixteen actions are the standard order\'s, and the machine names no DOM', () => {
    const r = rig();
    expect(r.b.actions().map((a) => a.name)).toEqual([...PAD_BUTTON_NAMES]);
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/padBinding.ts'), 'utf-8');
    expect(src).not.toMatch(/\b(?:document|window)\s*\.|\bHTML[A-Za-z]*Element\b|addEventListener/);
  });
});

/**
 * BIND-COLUMN (product track; a browser adaptation, OT.R28, OT.R169): the second column's listens, replacing h59U9CLb's
 * extra binds' -- each logical button's two slots (`listen(action, slot)`): the primary as before, the second a pad button
 * held, a held combo (one button held, then another with it, the hold's time on the second), or a keyboard key (the
 * first pressed); a key in the primary stands in for its pad button (never a menu button's, never Enter). A key or a
 * trigger another slot holds asks the conflict's question. A slot is cleared by `clearSlot` (a menu button's primary
 * refused). The page features' slots listen too, with no pad needed for a key. Saved under the profile's key, version 2.
 */
describe('padBinding: the second column (BIND-COLUMN)', () => {
  const SQUARE = 2, CROSS = 0, L1 = 4, R1 = 5, R3 = 11, PS = 16;
  it('BXR-2: only Open start menu can capture Escape and edits to other rows preserve its binding', () => {
    const r = rig();
    r.b.frame(r.now());
    const start = FEATURE_BIND_BASE + PAGE_FEATURES.findIndex(f => f.id === 'startMenu');
    expect(r.b.bindName(start)).toBe('Open start menu');
    r.b.listen(start, 0); key('KeyP');
    expect(r.b.slotName(start, 0)).toBe('Key P');
    r.b.listen(start, 0); key('Escape');
    expect(r.b.slotTrigger(start, 0)).toEqual({ kind: 'key', code: 'Escape' });
    r.b.listen(MIC, 0); key('Escape');
    expect(r.b.listening()).toBe(MIC);
    key('KeyM');
    expect(storedFeatureBinds().startMenu[0]).toEqual({ kind: 'key', code: 'Escape' });
  });
  const MIC = FEATURE_BIND_BASE + PAGE_FEATURES.findIndex((f) => f.id === 'mic');
  const stored = (): { version: number; second: unknown[]; primaryKeys: unknown[]; notCarried: unknown[] } | null => {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k.startsWith(`${SETUP_KEY}.pad.extras.[`)) return JSON.parse(localStorage.getItem(k)!);
    }
    return null;
  };
  const key = (code: string, o: KeyboardEventInit = {}): void => { document.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...o })); };
  it('the second slot: released first, then the one button held -- saved, the button keeping its own action', () => {
    const r = rig();
    r.b.frame(r.now());
    hold(r.p, 0);
    expect(r.b.listen(R1, 1)).toBe(true);
    expect([r.b.listening(), r.b.listeningSlot()]).toEqual([R1, 1]);
    expect(r.b.capturing()).toBe(true);
    r.step(0);
    expect(r.b.slotTrigger(R1, 1)).toBeNull();
    r.step();
    r.step(SQUARE);
    expect(r.events.at(-1)).toEqual({ kind: 'slot', action: R1, slot: 1 });
    expect(r.b.listening()).toBe(-1);
    expect(r.b.slotTrigger(R1, 1)).toEqual({ kind: 'button', button: SQUARE });
    expect(stored()?.version).toBe(2);
    expect(stored()?.second[R1]).toEqual({ kind: 'button', button: SQUARE });
    expect(r.b.actions()[SQUARE]!.physical).toBe(SQUARE);                // Square still jumps
    expect(r.b.slotTrigger(R1, 0)).toEqual({ kind: 'button', button: R1 });
  });
  it('a held combo: one button held, then another with it held the hold\'s time; a same-thumb pair kept with its warning', () => {
    let t = 5000;
    const p = pad();
    const b = new PadBinding({ pads: { getGamepads: () => [p] }, now: () => t, holdMs: 100 });
    const step = (ms: number, ...down: number[]): void => { hold(p, ...down); b.frame(t += ms); };
    b.frame(t);
    b.listen(R1, 1);
    step(16);
    step(16, L1);
    step(16, L1, SQUARE);
    step(120, L1, SQUARE);
    expect(b.slotTrigger(R1, 1)).toEqual({ kind: 'combo', modifier: L1, button: SQUARE });
    b.listen(SQUARE, 1);
    step(16); step(16, R3); step(16, R3, SQUARE); step(120, R3, SQUARE);
    expect(b.slotTrigger(SQUARE, 1)).toEqual({ kind: 'combo', modifier: R3, button: SQUARE, warning: 'same-thumb' });
    b.listen(L1, 1);
    step(16); step(16, R3); step(120, R3);                              // the first held alone its time: the button itself
    expect(b.slotTrigger(L1, 1)).toEqual({ kind: 'button', button: R3 });
  });
  it('the overlay\'s button is refused, the listen kept; SEPARATE\'s held bind is no modifier; L1 and R1 together cancel', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(R1, 1);
    r.step();
    r.step(PS);
    expect(r.events.at(-1)!.kind).toBe('refused');
    expect(r.b.listening()).toBe(R1);
    r.step();
    r.step(L1, R1);
    expect(r.events.at(-1)).toEqual({ kind: 'end', action: R1, why: 'cancelled' });
    expect(r.b.slotTrigger(R1, 1)).toBeNull();
    setControllerStanceMode('separate');
    r.b.setProne(R3);
    let t = r.now();
    const p = pad();
    const b = new PadBinding({ pads: { getGamepads: () => [p] }, now: () => t, holdMs: 100 });
    const events: BindingEvent[] = [];
    b.onChange((e) => { events.push(e); });
    const step = (ms: number, ...down: number[]): void => { hold(p, ...down); b.frame(t += ms); };
    b.frame(t);
    b.listen(R1, 1);
    step(16); step(16, R3); step(16, R3, SQUARE); step(120, R3, SQUARE);
    expect(events.some((e) => e.kind === 'refused')).toBe(true);
    expect(b.slotTrigger(R1, 1)).toBeNull();
  });
  it('a key: the first pressed takes the slot; in the primary it stands in for the pad button', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(R1, 1);
    key('KeyF');
    expect(r.b.slotTrigger(R1, 1)).toEqual({ kind: 'key', code: 'KeyF' });
    expect(r.b.listening()).toBe(-1);
    r.b.listen(L1, 0);
    expect(bindHooks.listening).toBe(true);                             // no feature bind fires while a key is listened for
    key('KeyQ', { shiftKey: true });                                    // a game slot keeps the key alone
    expect(bindHooks.listening).toBe(false);
    expect(r.b.slotTrigger(L1, 0)).toEqual({ kind: 'key', code: 'KeyQ' });
    expect(r.b.input.config.bindings[L1]).toBe(-1);
    expect(r.b.slotName(L1, 0)).toBe('Key Q');
    expect(stored()?.primaryKeys[L1]).toEqual({ kind: 'key', code: 'KeyQ' });
  });
  // Fix round 3 (the controller's ruling, a product-track taste call logged for the owner; MODAL-CLOSE's pin, OT.R62,
  // 130b6b9fba): while a slot listens Escape is not read -- not taken, not default-prevented, the listen kept. A listen
  // ends by L1 + R1, a bind or its timeout; Escape stays unbindable.
  it('never Escape (not taken: the listen kept, the key not prevented); Enter only in the second slot; a menu button\'s primary takes no key', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(R1, 1);
    const esc = new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(false);
    expect(r.b.listening()).toBe(R1);
    expect(r.b.slotTrigger(R1, 1)).toBeNull();
    r.b.cancel();
    r.b.listen(R1, 0);
    key('Enter');
    expect(r.events.at(-1)!.kind).toBe('refused');
    expect(r.b.listening()).toBe(R1);
    r.b.cancel();
    // LATER 2020: Enter is open text chat's default (a page feature's slot, so a conflict); with that row cleared it is free
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...parseFeatureBinds(null), chatAll: [null, null] }));
    r.b.listen(R1, 1);
    key('Enter');
    expect(r.b.slotTrigger(R1, 1)).toEqual({ kind: 'key', code: 'Enter' });
    r.b.listen(CROSS, 0);
    key('KeyX');
    expect(r.events.at(-1)!.kind).toBe('refused');
    expect(r.b.input.config.bindings[CROSS]).toBe(CROSS);
  });
  it('a key another slot holds asks the conflict\'s question: Replace clears that slot, Swap gives it this slot\'s old one', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(R1, 1); key('KeyF');
    r.b.listen(SQUARE, 1); key('KeyF');
    const q = r.b.question()!;
    expect(q).toMatchObject({ action: SQUARE, occupied: R1, slot: 1, occupiedSlot: 1 });
    expect(r.b.label(q.physical)).toBe('Key F');
    r.b.answer('replace');
    expect(r.b.slotTrigger(R1, 1)).toBeNull();
    expect(r.b.slotTrigger(SQUARE, 1)).toEqual({ kind: 'key', code: 'KeyF' });
    r.b.listen(R1, 1); key('KeyG');
    r.b.listen(R1, 1); key('KeyF');
    r.b.answer('swap');
    expect(r.b.slotTrigger(R1, 1)).toEqual({ kind: 'key', code: 'KeyF' });
    expect(r.b.slotTrigger(SQUARE, 1)).toEqual({ kind: 'key', code: 'KeyG' });
  });
  it('clearSlot: the second emptied; a primary left unbound; a menu button\'s primary refused in today\'s words', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.listen(R1, 1); key('KeyF');
    expect(r.b.clearSlot(R1, 1)).toBeNull();
    expect(r.b.slotTrigger(R1, 1)).toBeNull();
    expect(r.b.clearSlot(R1, 0)).toBeNull();
    expect(r.b.input.config.bindings[R1]).toBe(-1);
    expect(r.b.slotName(R1, 0)).toBe('Unbound');
    expect(r.b.clearSlot(CROSS, 0)).toBe('Cross must stay bound: the menus need it.');
    expect(r.b.input.config.bindings[CROSS]).toBe(CROSS);
  });
  it('a page feature\'s slot: a key with its modifiers, no pad needed; a modifier alone waits for the key', () => {
    const r = rig();
    r.lose();
    r.b.frame(r.now());
    expect(r.b.listen(MIC, 0)).toBe(true);
    key('ControlLeft', { ctrlKey: true });
    expect(r.b.listening()).toBe(MIC);
    key('KeyM', { ctrlKey: true });
    expect(r.b.slotTrigger(MIC, 0)).toEqual({ kind: 'key', code: 'KeyM', ctrl: true });
    expect(r.b.slotName(MIC, 0)).toBe('Ctrl+M');
    expect(parseFeatureBinds(localStorage.getItem(FEATURE_BINDS_KEY)).mic[0]).toEqual({ kind: 'key', code: 'KeyM', ctrl: true });
    expect(r.b.bindName(MIC)).toBe('Microphone in game');
    expect(r.b.listen(R1, 1)).toBe(false);                              // a game slot still needs the pad
  });
  it('Restore defaults clears both columns\' extra slots and the primary keys, the not-carried list kept; none stored, none written', () => {
    const r = rig();
    r.b.frame(r.now());
    r.b.restoreDefaults();
    expect(stored()).toBeNull();
    r.b.listen(R1, 1); key('KeyF');
    r.b.listen(L1, 0); key('KeyQ');
    r.b.restoreDefaults();
    expect(stored()?.second.every((x) => x === null)).toBe(true);
    expect(stored()?.primaryKeys.every((x) => x === null)).toBe(true);
    expect(r.b.input.config.bindings[L1]).toBe(L1);
  });
});

/** A Sony 48-byte USB report 1 (`../src/pressurePad` `pressureReport`): sticks centred, and Triangle pressed firmly or nothing down. */
function ds3Report(down?: 'triangle'): DataView {
  const d = new DataView(new ArrayBuffer(48));
  for (const i of [5, 6, 7, 8]) d.setUint8(i, 128);
  if (down) { d.setUint8(21, 0xff); d.setUint8(2, 0x10); }
  return d;
}

/**
 * LATER 2013 (i) (DS3-SXS-ROWS; product track, a browser adaptation, OT.R28): on load a DualShock 3 this origin was
 * already granted is re-opened (`pressurePad.reopen`, `getDevices()`, no chooser) and re-selected as the page's pad the
 * way Connect selects it (`connectPressure`: the pressure pad's key kept under `PAD_SELECTION_KEY`, the page's reader told).
 */
describe('padBinding: the granted DualShock 3 re-opened on load (LATER 2013 (i))', () => {
  const ds3 = () => ({
    vendorId: 0x054c, productId: 0x0268, opened: false,
    send: (_e: { reportId: number; data: DataView }): void => {},
    async open() { this.opened = true; }, async close() { this.opened = false; },
    addEventListener(_t: string, cb: (e: { reportId: number; data: DataView }) => void) { this.send = cb; }, removeEventListener() {},
    async receiveFeatureReport() { return new DataView(new ArrayBuffer(8)); }, async sendReport() {},
  });
  const access = (devices: unknown[]) => {
    let requested = 0;
    return { hid: { requestDevice: async () => { requested++; return []; }, getDevices: async () => devices, addEventListener() {}, removeEventListener() {} } as never, requested: () => requested };
  };
  afterEach(async () => { await pressurePad.disconnect(); });

  it('re-opens it and selects it as Connect does, never through the chooser', async () => {
    const store = memoryStore();
    store.save(PAD_SELECTION_KEY, 'auto');
    const selected: string[] = [];
    const device = ds3();
    const a = access([device]);
    expect(await reopenPressurePad({ access: a.hid, store, pad: { select: (k) => { selected.push(k); } } })).toBe(true);
    const key = `${PRESSURE_PAD_INDEX}:${PRESSURE_PAD_ID}`;
    expect(store.m.get(PAD_SELECTION_KEY)).toBe(key);
    expect(selected).toEqual([key]);
    expect(a.requested()).toBe(0);
    expect(pressurePad.status()).not.toBe('none');
    // the page's reader picks it, once it has given a readable report (B251; before one the normal pad is read, below): a new
    // machine over the same store reads the pressure pad as its chosen pad
    device.send({ reportId: 1, data: ds3Report('triangle') });
    device.send({ reportId: 1, data: ds3Report() });
    const b = new PadBinding({ pads: { getGamepads: () => [] }, now: () => 0, store });
    b.frame(0);
    expect(b.raw?.id).toBe(PRESSURE_PAD_ID);
  });

  // The fresh review's finding 1: a pad the player chose (Options > Controller saves its key, `'auto'` its "Automatic
  // selection") is never overridden at load; the DS3's reader still opens. Only no choice -- absent, '' or 'auto', as
  // `GamePad.poll` and `PadBinding` read them (`setupPad` `|| 'auto'`) -- or the DS3's own key is re-selected.
  it('another pad chosen: the choice is left alone, nothing selected, the reader still open', async () => {
    const store = memoryStore();
    store.save(PAD_SELECTION_KEY, '0:Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)');
    const selected: string[] = [];
    expect(await reopenPressurePad({ access: access([ds3()]).hid, store, pad: { select: (k) => { selected.push(k); } } })).toBe(true);
    expect(store.m.get(PAD_SELECTION_KEY)).toBe('0:Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)');
    expect(selected).toEqual([]);
    expect(pressurePad.status()).not.toBe('none');
  });

  it.each([
    ['nothing stored', undefined],
    ['an empty choice', ''],
    ['Automatic selection', 'auto'],
    ['the DS3 already chosen', `${PRESSURE_PAD_INDEX}:${PRESSURE_PAD_ID}`],
  ])('%s: the DS3 is re-selected', async (_name, stored) => {
    const store = memoryStore();
    if (stored !== undefined) store.save(PAD_SELECTION_KEY, stored);
    const selected: string[] = [];
    expect(await reopenPressurePad({ access: access([ds3()]).hid, store, pad: { select: (k) => { selected.push(k); } } })).toBe(true);
    const key = `${PRESSURE_PAD_INDEX}:${PRESSURE_PAD_ID}`;
    expect(store.m.get(PAD_SELECTION_KEY)).toBe(key);
    expect(selected).toEqual([key]);
  });

  it('with nothing granted, or no WebHID, the choice stays as it was and nothing throws', async () => {
    const store = memoryStore();
    store.save(PAD_SELECTION_KEY, '0:Some pad');
    const selected: string[] = [];
    expect(await reopenPressurePad({ access: access([]).hid, store, pad: { select: (k) => { selected.push(k); } } })).toBe(false);
    expect(await reopenPressurePad({ access: undefined, store })).toBe(false);
    expect(store.m.get(PAD_SELECTION_KEY)).toBe('0:Some pad');
    expect(selected).toEqual([]);
    expect(pressurePad.status()).toBe('none');
  });
});

/**
 * B251 (product track, a browser adaptation, OT.R28 -- nothing of the game): Connect kept the player's pad dead while the
 * WebHID reader had no readable frame, because its all-zero stand-in counted as a pad. The stand-in steps back in the
 * pad list until the first readable frame, and after a long silence when the same pad is plainly there as a normal one.
 */
describe('B251: a pressure connection that gives nothing leaves the normal pad working', () => {
  const KEY = `${PRESSURE_PAD_INDEX}:${PRESSURE_PAD_ID}`;
  const DS3_ID = 'PLAYSTATION(R)3 Controller (Vendor: 054c Product: 0268)';
  let t = 1000;
  beforeEach(() => { t = 1000; vi.spyOn(performance, 'now').mockImplementation(() => t); });
  afterEach(async () => { vi.unstubAllGlobals(); await pressurePad.disconnect(); vi.restoreAllMocks(); });

  /** A granted 054c:0268 device: silent until `send`. */
  const device = (o: { collections?: unknown; feature?: () => Promise<DataView> } = {}) => ({
    vendorId: 0x054c, productId: 0x0268, opened: false, ...(o.collections ? { collections: o.collections } : {}),
    send: (_e: { reportId: number; data: DataView }): void => {},
    async open() { this.opened = true; }, async close() { this.opened = false; },
    addEventListener(_t: string, cb: (e: { reportId: number; data: DataView }) => void) { this.send = cb; }, removeEventListener() {},
    receiveFeatureReport: o.feature ?? (async () => new DataView(new ArrayBuffer(8))), async sendReport() {},
  });
  const hidOf = (d: unknown) => ({ requestDevice: async () => [d], getDevices: async () => [d], addEventListener() {}, removeEventListener() {} } as never);
  /** The same pad as the browser lists it, Cross held. */
  const normal = (o: { id?: string; index?: number; mapping?: string; down?: number[] } = {}) => {
    const p = { ...pad(o.id ?? DS3_ID, 17, o.mapping ?? 'standard'), index: o.index ?? 0 };
    hold(p, ...(o.down ?? [0]));
    return p;
  };
  const listed = (...pads: Pad[]) => ({ getGamepads: () => pads });
  const game = () => new GamePad({ waitForRest: false });
  const allZero = (p: { buttons: readonly { pressed: boolean; value: number }[]; axes: readonly number[] }): boolean => p.buttons.every((b) => !b.pressed && b.value === 0) && p.axes.every((a) => a === 0);

  it('nothing sent, the pressure pad chosen: the game reads the normal pad', async () => {
    localStorage.setItem(PAD_SELECTION_KEY, KEY);
    await pressurePad.connect(hidOf(device()));
    const p = game().poll(listed(normal()))!;
    expect(p.index).toBe(0);
    expect(p.buttons[0]!.pressed).toBe(true);
  });
  it('nothing sent, Automatic, and the browser lists the pad without the standard mapping: still the normal pad', async () => {
    localStorage.setItem(PAD_SELECTION_KEY, 'auto');
    await pressurePad.connect(hidOf(device()));
    const g = game();
    g.poll(listed(normal({ mapping: '' })));
    expect(g.input.raw?.index).toBe(0);
  });
  it('through Connect itself: the mapping screen reads the normal pad and the choice stays the pressure pad', async () => {
    vi.stubGlobal('navigator', { hid: hidOf(device()) });
    const b = new PadBinding({ pads: listed(normal()), now: () => t });
    expect(await b.connectPressure()).toBe(true);
    b.poll();
    expect(b.raw?.index).toBe(0);
    expect(b.selection()).toBe(KEY);
    expect(localStorage.getItem(PAD_SELECTION_KEY)).toBe(KEY);
  });
  it('reports arriving with the button order not known: the normal pad, until the firm Triangle that settles it', async () => {
    localStorage.setItem(PAD_SELECTION_KEY, KEY);
    const d = device(), g = game(), pads = listed(normal());
    await pressurePad.connect(hidOf(d));
    d.send({ reportId: 1, data: ds3Report() });
    expect(g.poll(pads)!.index).toBe(0);
    d.send({ reportId: 1, data: ds3Report('triangle') });
    const p = g.poll(pads)!;
    expect(p.id).toBe(PRESSURE_PAD_ID);
    expect(p.buttons[3]!.pressed).toBe(true);
  });
  it.each([
    ['a DsHidMini mode this reader cannot read', { collections: [{ inputReports: [{ reportId: 2 }], featureReports: [] }] }],
    ['SXS with feature reads of a wrong length', { collections: [{ inputReports: [{ reportId: 0 }], featureReports: [{ reportId: 0 }] }] }],
    ['SXS with refused feature reads', { collections: [{ inputReports: [{ reportId: 0 }], featureReports: [{ reportId: 0 }] }], feature: async () => { throw new Error('refused'); } }],
  ])('%s: the normal pad, though reports arrive', async (_name, o) => {
    localStorage.setItem(PAD_SELECTION_KEY, KEY);
    const d = device(o);
    await pressurePad.connect(hidOf(d));
    for (let i = 0; i < 3; i++) { d.send({ reportId: 0, data: new DataView(new ArrayBuffer(12)) }); await new Promise((r) => setTimeout(r, 0)); }
    const p = game().poll(listed(normal()))!;
    expect(p.index).toBe(0);
    expect(p.buttons[0]!.pressed).toBe(true);
  });
  it('a short stall keeps the zero pad; a long one hands over to the same pad; back only at rest', async () => {
    localStorage.setItem(PAD_SELECTION_KEY, KEY);
    const d = device(), g = game(), pads = listed(normal());
    await pressurePad.connect(hidOf(d));
    d.send({ reportId: 1, data: ds3Report('triangle') });
    d.send({ reportId: 1, data: ds3Report() });
    expect(g.poll(pads)!.id).toBe(PRESSURE_PAD_ID);
    t += 251;
    const stalled = g.poll(pads)!;
    expect(stalled.id).toBe(PRESSURE_PAD_ID);
    expect(allZero(stalled)).toBe(true);
    t += 2748;                                            // 2999 ms after the last frame
    expect(g.poll(pads)!.id).toBe(PRESSURE_PAD_ID);
    t += 2;                                               // 3001 ms
    expect(g.poll(pads)!.index).toBe(0);
    d.send({ reportId: 1, data: ds3Report('triangle') });  // reports are back, a button held
    expect(g.poll(pads)!.index).toBe(0);
    d.send({ reportId: 1, data: ds3Report() });
    expect(g.poll(pads)!.id).toBe(PRESSURE_PAD_ID);
  });
  it.each([
    ['another person\'s pad alone', () => [normal({ id: 'Other pad', down: Array.from({ length: 17 }, (_, i) => i) })]],
    ['two DualShock 3s, so neither is known to be it', () => [normal(), normal({ index: 1 })]],
  ])('a long stall with %s: the zero pad stays', async (_name, pads) => {
    localStorage.setItem(PAD_SELECTION_KEY, KEY);
    const d = device(), g = game(), source = listed(...pads());
    await pressurePad.connect(hidOf(d));
    d.send({ reportId: 1, data: ds3Report('triangle') });
    d.send({ reportId: 1, data: ds3Report() });
    g.poll(source);
    t += 3001;
    const p = g.poll(source)!;
    expect(p.id).toBe(PRESSURE_PAD_ID);
    expect(allZero(p)).toBe(true);
  });
  it('re-opened on load with nothing sent: the normal pad, beside another person\'s standard pad too', async () => {
    expect(await reopenPressurePad({ access: hidOf(device()) })).toBe(true);
    expect(localStorage.getItem(PAD_SELECTION_KEY)).toBe(KEY);
    expect(game().poll(listed(normal()))!.index).toBe(0);
    const p = game().poll(listed(normal({ id: 'Other pad', down: [] }), normal({ index: 1 })))!;
    expect(p.id).toBe(DS3_ID);
    expect(p.buttons[0]!.pressed).toBe(true);
  });
  it('a listen under way ends when the pad read changes: no binding lands under the other pad\'s profile', async () => {
    const d = device(), p = normal({ down: [] });
    vi.stubGlobal('navigator', { hid: hidOf(d) });
    const b = new PadBinding({ pads: listed(p), now: () => t, holdMs: 0 });
    await b.connectPressure();
    b.frame(t);
    expect(b.listen(2)).toBe(true);
    b.frame(t += 16);
    d.send({ reportId: 1, data: ds3Report('triangle') });
    b.frame(t += 16);
    expect(b.raw?.id).toBe(PRESSURE_PAD_ID);
    expect(b.listening()).toBe(-1);
    expect(b.input.config.bindings).toEqual(defaultController().bindings);
  });
});
