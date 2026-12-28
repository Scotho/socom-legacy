// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { liveRemap, remapAdapter } from '../../src/console/adapters/remap';
import { prompts } from '../../src/console/render/legend';
import { RESTORE_CONFIRM } from '../../src/console/render/overlay';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAD_ART } from '../../src/console/render/padArt';
import { TEACH_CANCELLED_WORDS, TEACH_SKIPPED_WORDS, draftMissingLine, remapLock, remapActionRow, REMAP_ASKING_WORDS, REMAP_CROUCH_ROW, remapDeadRightRow, remapDeadRow, REMAP_PRONE_ROW, REMAP_STANCE_ROW, padTeachMarks, remapOwnRows, type PadTeachMark } from '../../src/console/render/remap';
import { TEACH_STEPS } from '../../src/padLayout';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { HOME_CATEGORY, REMAP_ROW, type Adapters } from '../../src/console/state';
import { captureLauncher } from '../../src/console/history';
import { pageList } from '../../src/console/grammar';
import { PadBinding, resetPadVisit, teachDeclinedKey, teachDraftKey } from '../../src/padBinding';
import { ControllerInput } from '../../src/controllerInput';
import { PAGE_FEATURES } from '../../src/padExtras';
import { PAD_SELECTION_KEY } from '../../src/setupPad';
import { SETUP_KEY, controllerStanceMode, defaultController, parseController, setControllerStanceMode } from '../../src/startupSettings';
import { mountShell } from './shell';

/**
 * CX-14 (the console launcher plan; CX.R13, OT.R60): button mapping as a console screen. Options > Controller's Button
 * mapping row pushes it, as Rooms and Replays are pushed; it drives `../../src/padBinding` (the machine the setup page's
 * Controller view drives too) and draws in the console's own parts -- an ActionList row per action with its bound
 * button's glyph, the Confirm for a conflict (Swap / Replace / Cancel) and for Restore defaults (Triangle), Options'
 * tuners for the dead zone and the crouch shortcut, the legend. The console's pad walker stands down while a binding is
 * listened for. A browser adaptation with no original (OT.R28); nothing of the game's behaviour.
 */
const pad = (id = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', mapping = 'standard') => ({
  index: 0, id, connected: true, mapping, timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })),
});
type Pad = ReturnType<typeof pad>;
const hold = (p: Pad, ...down: number[]): void => { p.buttons.forEach((b, i) => { b.pressed = down.includes(i); b.value = b.pressed ? 1 : 0; }); };
const stored = (): ReturnType<typeof parseController> | null => {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (k.startsWith(`${SETUP_KEY}.pad.`) && k !== PAD_SELECTION_KEY) return parseController(localStorage.getItem(k));
  }
  return null;
};

let page: ConsolePage | null = null;
let pads: Pad[] = [];
let t = 10_000;
let frame: ((now: number) => void) | null = null;
const realRaf = window.requestAnimationFrame;
const realCaf = window.cancelAnimationFrame;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  mountShell(document);
  pads = [];
  t = 10_000;
  frame = null;
  // The page's frame by hand: the console's pad poll is run one frame at a time (`tick`).
  window.requestAnimationFrame = ((cb: (now: number) => void) => { frame = cb; return 1; }) as typeof window.requestAnimationFrame;
  window.cancelAnimationFrame = (() => { frame = null; }) as typeof window.cancelAnimationFrame;
  Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
});
afterEach(() => {
  page?.dispose(); page = null;
  window.requestAnimationFrame = realRaf;
  window.cancelAnimationFrame = realCaf;
  localStorage.clear();
  resetPadVisit();                                                      // S1: the page load's visit store, per test
  vi.useRealTimers();
});

/** The sample adapters with a remap adapter over the shimmed pads and clock. */
function boot(o: { keymap?: boolean; withPad?: Pad | null; holdMs?: number } = {}) {
  const p = o.withPad === undefined ? pad() : o.withPad;
  if (p) pads = [p];
  // `holdMs: 0` but where a test names it: these pin the screen's rules with the press taken at once (LATER 380's hold
  // has its own test below and in `../padTeach.test.ts`).
  const remap = remapAdapter(() => new PadBinding({ pads: { getGamepads: () => pads }, now: () => t, holdMs: o.holdMs ?? 0 }));
  const a: Adapters = { ...sampleAdapters(), remap };
  page = bootConsole(document, window, a, { keymap: o.keymap ?? true });
  // `p` is null only under `withPad: null`, whose test never reads it (the type checker's view of the helpers).
  return { ctl: page.ctl, A: a, remap, p: p as Pad };
}
/** One frame of the page's pad poll at the next clock tick. */
const tick = (): void => { t += 16; const f = frame; frame = null; f?.(t); };
/** Options > Controller, the Button mapping row focused, Cross: the screen pushed. */
function openScreen(ctl: ConsolePage['ctl']): void {
  ctl.doAct('opt:controller');
  ctl.S.opt.row = ctl.A.options.categories()[ctl.S.opt.cat]!.rows.findIndex((r) => r.id === REMAP_ROW);
  ctl.press('cross');
}
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#stage [data-act="remaprow"]')];
const rowTitle = (i: number): string => rows()[i]!.querySelector('.cx-item__title, .cx-roller__label')!.textContent!;
const rowSub = (i: number): string => rows()[i]!.querySelector('.cx-item__sub')?.textContent ?? '';
const rowValue = (i: number): string => rows()[i]!.querySelector('.cx-roller__value')!.textContent!;
const glyph = (i: number): Element => rows()[i]!.querySelector('.cx-item__state')!;
/** STANCE-TOP: action `i`'s row (the Stance mode is row 0, DEAD-UP's dead zone 1, the actions from `remapActionRow()`). */
const A = (i: number): number => remapActionRow() + i;
const said = (ctl: ConsolePage['ctl']): [string, string][] => prompts(ctl.S, ctl.A).map((x) => [x.k, x.label]);

describe('the grammar opens and closes the screen', () => {
  it('Options > Controller > Button mapping pushes it; Circle goes back to that row', () => {
    const { ctl, remap } = boot();
    openScreen(ctl);
    const at = { ...ctl.S.opt };
    expect(ctl.S.screen).toBe('remap');
    expect(remap.current()).not.toBeNull();
    expect(document.querySelector('#stage section')!.getAttribute('aria-label')).toBe('Button mapping');
    expect(document.querySelector('#stage .cx-title')!.textContent).toBe('Button mapping');
    expect(document.querySelector('#stage .cx-back__label')!.textContent).toBe('Controller');
    expect(document.querySelector('#stage .cx-back')!.getAttribute('aria-label')).toBe('Back to Controller');
    expect(document.getElementById('backdrop')!.classList.contains('is-deep')).toBe(true);
    ctl.press('down');
    expect(ctl.S.rm.row).toBe(A(1));                     // STANCE-TOP: it opens on Cross, the Stance mode above it
    ctl.press('circle');
    expect(ctl.S.screen).toBe('options');
    expect(ctl.S.opt).toEqual(at);
    expect(remap.current()).toBeNull();
  });

  it('browser Back closes the binding machine', async () => {
    const { ctl, remap } = boot();
    ctl.doAct('opt:controller');
    page!.render();
    openScreen(ctl);
    expect(ctl.S.screen).toBe('remap');
    expect(remap.current()).not.toBeNull();
    window.history.back();
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(10);
    expect(ctl.S.screen).toBe('options');
    expect(remap.current()).toBeNull();
  });

  it('Cross on the row opens the screen: no toast, no "until CX-14"', () => {
    const { ctl } = boot();
    ctl.doAct('opt:controller');
    page!.render();
    expect(document.getElementById('stage')!.textContent).not.toMatch(/CX-14|In the overlay/);
    openScreen(ctl);
    expect(ctl.S.toast).toBe('');
  });

  it('without a remap adapter the screen is not pushed (the row\'s own action instead)', () => {
    page = bootConsole(document, window, sampleAdapters(), { keymap: true });
    openScreen(page.ctl);
    expect(page.ctl.S.screen).toBe('options');
  });
});

describe('Cross listens, and the pad walker stands down', () => {
  it('the row says the seconds left; the legend says L1 + R1 to cancel; a press for the binding neither moves nor acts', () => {
    const { ctl, remap, p } = boot();
    openScreen(ctl);
    tick();
    // The pad's Cross on the first row (Cross): the walker's press starts the listen.
    hold(p, 0); tick();
    expect(remap.current()!.listening()).toBe(0);
    expect(ctl.capturing()).toBe(true);
    expect(rowSub(A(0))).toBe('Release all buttons… 12 s');
    expect(said(ctl)).toEqual([['L1 R1', 'Cancel']]);
    hold(p); tick();
    expect(rowSub(A(0))).toBe('Hold a button or press a key… 12 s');   // LATER 380: a binding is a hold; BIND-COLUMN: or a key
    t += 4000; tick();
    expect(rowSub(A(0))).toBe('Hold a button or press a key… 8 s');
    // Down and Circle together: not a binding (two at once), and neither moves the focus nor closes the screen.
    hold(p, 13, 1); tick(); tick();
    expect(ctl.S.rm.row).toBe(A(0));
    expect(ctl.S.screen).toBe('remap');
    expect(ctl.capturing()).toBe(true);
    // The one button (16, the PS button, bound to nothing) is taken; held through the next frames it is no press of the walker's.
    hold(p); tick();
    hold(p, 16); tick();
    expect(ctl.capturing()).toBe(false);
    expect(stored()!.bindings[0]).toBe(16);
    expect(ctl.S.toast).toBe('Cross now uses PS.');
    tick(); tick();
    expect(ctl.S.rm.row).toBe(A(0));
    expect(ctl.S.screen).toBe('remap');
    expect(glyph(A(0)).textContent).toBe('PS');
    // Released, the walker reads the pad again: Down moves the focus.
    hold(p); tick();
    hold(p, 13); tick();
    expect(ctl.S.rm.row).toBe(A(1));
  });

  it('the question of a conflict frees the walker: the pad answers the Confirm', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    tick();
    hold(p, 0); tick();
    hold(p); tick();
    hold(p, 13); tick();                                 // Down's button, for Cross: the question
    expect(ctl.S.overlay).toBe('confirm');
    expect(ctl.S.confirmKind).toBe('conflict');
    expect(ctl.capturing()).toBe(false);
    tick();                                              // still held: no press
    // WM-9: D-pad down is a button the menus need, so the Confirm opens on Swap (Replace unavailable, its reason said);
    // a conflict onto any other action still opens on Cancel (OT.R60).
    expect(ctl.S.confirmRow).toBe(0);
    hold(p); tick();
    hold(p, 13); tick();                                 // Down: past the unavailable Replace, to Cancel
    expect(ctl.S.confirmRow).toBe(2);
    hold(p); tick();
    hold(p, 12); tick();                                 // Up: Swap again
    expect(ctl.S.confirmRow).toBe(0);
    hold(p); tick();
    hold(p, 0); tick();                                  // Cross: answered
    expect(ctl.S.overlay).toBeNull();
    expect(stored()!.bindings[0]).toBe(13);
    expect(stored()!.bindings[13]).toBe(0);
  });

  it('a release build keyboard is the menu keys only (CX.R6, LR-30): Enter is Cross and starts a listen, and while a button is awaited no key listens or cancels', () => {
    // Was (CX.R6): with no keymap a key neither listened nor cancelled. LR.R24 puts Enter on Cross in every build; the
    // capture itself stays the pad's (a key binds nothing), so Escape while listening is not read.
    const { ctl, remap, p } = boot({ keymap: false });
    openScreen(ctl);
    tick();
    expect(remap.current()!.listening()).toBe(-1);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const row = remap.current()!.listening();
    expect(row).toBeGreaterThanOrEqual(0);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(remap.current()!.listening()).toBe(row);
    hold(p, 0); tick();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(remap.current()!.listening()).toBe(row);               // the pad press is the first half of a bind; the key cancels nothing
  });
});

describe('a conflict reaches the Confirm, each answer stored', () => {
  /** Listen on row `i` and press `physical` by the machine's frame (no walker). */
  function ask(ctl: ConsolePage['ctl'], p: Pad, i: number, physical: number): void {
    ctl.S.rm.row = A(i);
    ctl.press('cross');
    hold(p); ctl.remapFrame(t += 16);
    hold(p, physical); ctl.remapFrame(t += 16);
    hold(p);
  }

  it("the seat's fold (OVERLAY-CONSOLE): while the Confirm asks, the listened row says to answer it, no countdown behind it", () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ctl.S.rm.row = A(4);
    ctl.press('cross');
    hold(p); ctl.remapFrame(t += 16);
    expect(rowSub(A(4))).toMatch(/^Hold a button or press a key… \d+ s$/);
    hold(p, 7); ctl.remapFrame(t += 16);                 // L1 to R2's button: the question
    hold(p);
    expect(ctl.S.confirmKind).toBe('conflict');
    for (let i = 0; i < 5; i++) { t += 1000; ctl.remapFrame(t); }
    expect(rowSub(A(4))).toBe(REMAP_ASKING_WORDS);
    expect(document.getElementById('stage')!.textContent).not.toMatch(/Hold a button|Release all buttons…|\d+ s/);
    ctl.press('cross');                                  // Cancel
    expect(ctl.S.overlay).toBeNull();
    expect(rowSub(A(4))).not.toBe(REMAP_ASKING_WORDS);
  });

  it('Swap, Replace, Cancel; Replace refused on Cross with the reason in the dialog, the question kept', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ask(ctl, p, 4, 7);                                   // L1 to R2's button
    expect(ctl.S.overlay).toBe('confirm');
    const dialog = (): string => document.querySelector('#overlay .cx-dialog')!.textContent!;
    expect(document.querySelector('#overlay [data-key="confirm-conflict"]')).not.toBeNull();
    expect([...document.querySelectorAll('#overlay .cx-toggle')].map((b) => b.textContent)).toEqual(['Swap', 'Replace', 'Cancel']);
    // The controller's button and the action apart (the merge controller's wording, 2026-10-16): "R2 is already bound
    // to R2" read as one thing twice.
    expect(dialog()).toContain('R2 is already used for R2. Swap them, replace it, or cancel.');
    // Cancel first and focused, as every console Confirm starts on its safe answer (OT.R60's one design; the
    // merge controller's call, 2026-10-16): the setup page's view focused Swap.
    expect(ctl.S.confirmRow).toBe(2);
    expect(document.querySelector('#overlay .cx-toggle.is-focused')!.textContent).toBe('Cancel');
    ctl.press('up'); ctl.press('up');                    // Swap
    expect(ctl.S.confirmRow).toBe(0);
    ctl.press('cross');
    expect(ctl.S.overlay).toBeNull();
    expect(stored()!.bindings.slice(4, 8)).toEqual([7, 5, 6, 4]);
    expect(ctl.S.toast).toBe('L1 now uses R2.');

    ask(ctl, p, 5, 6);                                   // R1 to L2's button: Replace
    ctl.press('up');                                     // from Cancel
    ctl.press('cross');
    expect(stored()!.bindings.slice(4, 8)).toEqual([7, 6, -1, 4]);
    expect(glyph(A(6)).textContent).toBe('Unbound');

    const before = stored();
    ask(ctl, p, 3, 0);                                   // Triangle to Cross's button: Cancel by Circle
    ctl.press('circle');
    expect(ctl.S.overlay).toBeNull();
    expect(ctl.capturing()).toBe(false);
    expect(ctl.S.toast).toBe('Binding cancelled.');
    expect(stored()).toEqual(before);

    // WM-9: Replace onto Cross is never chosen and refused -- it is unavailable, and the pad passes over it.
    ask(ctl, p, 3, 0);
    expect(ctl.S.confirmRow).toBe(0);                    // Swap first
    ctl.press('down');                                   // past Replace
    expect(ctl.S.confirmRow).toBe(2);
    ctl.press('cross');                                  // Cancel
    expect(ctl.S.overlay).toBeNull();
    expect(stored()).toEqual(before);
  });

  it("the machine's backstop stands: a Replace that would unbind a menu button is still refused in resolveConflict's words", () => {
    const { ctl, p, remap } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    const before = stored();
    ask(ctl, p, 3, 0);
    remap.current()!.answer('replace');                  // the dialog never offers it; the machine refuses it all the same
    ctl.render();
    expect(document.querySelector('#overlay .cx-field__error')!.textContent).toBe('Cross must stay bound: the menus need it. Swap instead, or cancel.');
    expect(stored()).toEqual(before);
  });

  it('a click answers too (the Confirm\'s rows)', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ask(ctl, p, 2, 3);
    document.querySelectorAll<HTMLElement>('#overlay .cx-toggle')[0]!.click();
    expect(stored()!.bindings.slice(2, 4)).toEqual([3, 2]);
  });
});

describe('Triangle restores the defaults, behind a Confirm', () => {
  it('No first and focused; Yes writes defaultController()', () => {
    const { ctl } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ctl.S.rm.row = remapDeadRow();
    ctl.press('right');
    // LATER 1962: the left stick's row writes the left stick's field only; `deadZone` stays as stored
    expect([stored()!.deadZoneLeft, stored()!.deadZoneRight, stored()!.deadZone]).toEqual([0.06, undefined, 0.05]);   // WM-PAD-DEADZONE: one step up from the default, 5 percent
    ctl.press('triangle');
    expect(ctl.S.overlay).toBe('confirm');
    expect(ctl.S.confirmKind).toBe('restore');
    expect(ctl.S.confirmRow).toBe(0);
    expect(document.querySelector('#overlay .cx-dialog__title')!.textContent).toBe('Restore the defaults?');
    ctl.press('cross');                                  // No
    expect(ctl.S.overlay).toBeNull();
    expect(stored()!.deadZoneLeft).toBe(0.06);                  // LATER 1962: the left stick's field
    ctl.press('triangle');
    ctl.press('down');
    ctl.press('cross');                                  // Yes
    expect(stored()).toEqual(defaultController());
    expect(ctl.S.toast).toBe('Default bindings and dead zone restored.');
    expect(ctl.S.screen).toBe('remap');
    expect(ctl.S.toast).not.toBe('');
    expect(ctl.S.cat).toBe(HOME_CATEGORY);               // Triangle is not the account here
  });
});

describe('Circle cancels a listen first, then goes back', () => {
  it('the first Circle (a key or the legend\'s prompt) cancels; the second leaves', () => {
    const { ctl, remap } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ctl.press('cross');
    expect(remap.current()!.listening()).toBe(0);
    ctl.press('down');                                   // not the walker's while listening: nothing
    expect(ctl.S.rm.row).toBe(A(0));
    ctl.press('circle');
    expect(remap.current()!.listening()).toBe(-1);
    expect(ctl.S.screen).toBe('remap');
    expect(ctl.S.toast).toBe('Binding cancelled.');
    ctl.press('cross');
    document.querySelector<HTMLElement>('#legend [data-act="press"][data-b="circle"]')!.click();
    expect(remap.current()!.listening()).toBe(-1);
    ctl.press('circle');
    expect(ctl.S.screen).toBe('options');
  });

  it('L1 + R1 cancel on the pad; 12 s without a press ends it on the warn line', () => {
    const { ctl, remap, p } = boot();
    openScreen(ctl);
    tick();
    hold(p, 0); tick();
    hold(p); tick();
    hold(p, 4, 5); tick();
    expect(remap.current()!.listening()).toBe(-1);
    expect(ctl.S.toast).toBe('Binding cancelled.');
    hold(p); tick();
    hold(p, 0); tick();
    hold(p); tick();
    t += 12_000; tick();
    expect(remap.current()!.listening()).toBe(-1);
    expect(ctl.S.legendError).toBe('No button received. Select a binding to try again.');
  });
});

describe('the live adapter', () => {
  it('one machine at a time; a lost window ends its listen; each change has the console\'s pad read the profile again', () => {
    const p = pad();
    pads = [p];
    const selected: string[] = [];
    const livePad = { connected: () => true, setConnected() {}, read: () => [], deadZone: () => 0.15, setDeadZone() {}, select(k: string) { selected.push(k); } };
    const remap = liveRemap(window, livePad, { pads: { getGamepads: () => pads }, now: () => t });
    const b = remap.open();
    expect(remap.open()).toBe(b);
    b.frame(t += 16);
    b.listen(1);
    window.dispatchEvent(new Event('blur'));
    expect(b.listening()).toBe(-1);
    window.dispatchEvent(new Event('focus'));
    b.setDeadZone('left', 0.2);   // LATER 1962: one zone per stick
    expect(selected).toEqual(['auto']);
    remap.close();
    expect(remap.current()).toBeNull();
    b.listen(1);
    window.dispatchEvent(new Event('blur'));             // closed: its listeners are gone
    expect(b.listening()).toBe(1);
  });
});

describe('the render: the rows and their glyphs', () => {
  // STM-1 (STM.R1, 2026-10-30; was OBF-11's 19 rows): in SEPARATE the Stance mode, the dead zone (DEAD-UP, the owner,
  // 2026-11-03: "can we move stick dead zone up below stance mode"), the actions; SEP-ROWS (the owner, 2026-11-11): Crouch
  // and Prone directly under the Stance mode, above the dead zone (COMBINED shows neither: `remapStanceModes.test.ts`).
  it('the Stance mode first (STANCE-TOP), Crouch and Prone under it (SEPARATE, SEP-ROWS), the dead zone (DEAD-UP), sixteen actions with the console\'s glyphs; the pad named at the top', () => {
    setControllerStanceMode('separate');
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    expect(rows()).toHaveLength(remapOwnRows('separate') + PAGE_FEATURES.length + 2); // BIND-COLUMN: the Page features; DS3-SXS: Pressure controller setup; OBF-13: Finish, the last row
    expect(remapOwnRows('separate')).toBe(21);                    // LATER 1962: two dead-zone rows (was 20)
    expect([REMAP_STANCE_ROW, REMAP_CROUCH_ROW, REMAP_PRONE_ROW, remapDeadRow(), remapDeadRightRow(), remapActionRow()]).toEqual([0, 1, 2, 3, 4, 5]);
    expect([0, 1, 2, 3, 4, 5].map(rowTitle)).toEqual(['Stance mode', 'Crouch', 'Prone', 'Left stick dead zone (this browser)', 'Right stick dead zone (this browser)', 'Cross']);   // LATER 1962: left then right
    expect(rowTitle(REMAP_STANCE_ROW)).toBe('Stance mode');
    expect(rows().slice(A(0), A(16)).map((_, i) => rowTitle(A(i)))).toEqual(['Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Select', 'Start', 'L3', 'R3', 'Up', 'Down', 'Left', 'Right']);
    for (const [i, k] of [[0, 'cross'], [1, 'circle'], [2, 'square'], [3, 'triangle']] as const) expect(glyph(A(i)).querySelector(`.cx-btn--${k}`)).not.toBeNull();
    expect(glyph(A(4)).querySelector('.cx-shoulder')!.textContent).toBe('L1');
    expect(glyph(A(7)).querySelector('.cx-shoulder.is-trigger')!.textContent).toBe('R2');
    expect(glyph(A(9)).textContent).toBe('Options');                // OBF-10: the PlayStation pad's own print (the action stays Start)
    expect(rows()[A(0)]!.classList.contains('is-focused')).toBe(true);   // STANCE-TOP: it opens on Cross
    expect([rowTitle(remapDeadRow()), rowValue(remapDeadRow())]).toEqual(['Left stick dead zone (this browser)', '5%']);   // WM-PAD-DEADZONE: the default
    expect([rowTitle(remapDeadRightRow()), rowValue(remapDeadRightRow())]).toEqual(['Right stick dead zone (this browser)', '5%']);   // LATER 1962: the right stick's row
    expect([rowTitle(REMAP_CROUCH_ROW), glyph(REMAP_CROUCH_ROW).textContent]).toEqual(['Crouch', 'Unbound']);
    // The review's F1 (a): a SEPARATE reached through storage (saved, not stepped on the row) clones nothing -- Prone shows
    // Unbound, and Triangle keeps its stance until Prone is bound (`ControllerInput.poll`; `../stanceModes.test.ts`).
    expect([rowTitle(REMAP_PRONE_ROW), glyph(REMAP_PRONE_ROW).textContent]).toEqual(['Prone', 'Unbound']);
    expect([rowTitle(REMAP_STANCE_ROW), rowValue(REMAP_STANCE_ROW)]).toEqual(['Stance mode', 'SEPARATE']);
    expect(document.querySelector('#stage [data-remap-pad]')!.textContent).toBe(p!.id);
    // A swap shows on both rows, the changed one marked.
    ctl.S.rm.row = A(2);
    ctl.press('cross');
    hold(p!); ctl.remapFrame(t += 16);
    hold(p!, 3); ctl.remapFrame(t += 16);
    ctl.press('up'); ctl.press('up');                    // from Cancel to Swap
    ctl.press('cross');
    expect(glyph(A(2)).querySelector('.cx-btn--triangle')).not.toBeNull();
    expect(glyph(A(3)).querySelector('.cx-btn--square')).not.toBeNull();
    expect(rowSub(A(2))).toBe('Changed from the default');
    expect(rowSub(A(0))).toBe('');
  });

  // STM-1: in SEPARATE (Crouch and Prone shown); SEP-ROWS: Crouch and Prone right under the Stance mode (the first row,
  // STANCE-TOP), the dead zone under them (DEAD-UP), Cross right after it.
  it('the tuners: the dead zone steps 1 % and Square resets it; Crouch and Prone listen, Square unbinds; the Stance mode steps', () => {
    setControllerStanceMode('separate');
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ctl.S.rm.row = remapDeadRow();
    ctl.press('right'); ctl.press('right');
    expect(rowValue(remapDeadRow())).toBe('7%');
    // LATER 1962: the left row steps the left stick only; the right row its own
    expect([rowValue(remapDeadRightRow()), stored()!.deadZoneLeft, stored()!.deadZoneRight]).toEqual(['5%', 0.07, undefined]);
    // Codex cx-pad-deadzone finding 2: each dead-zone row is a tuner in the legend (Left / Right change it, Square resets).
    const leftLegend = said(ctl);
    ctl.press('down');
    expect(ctl.S.rm.row).toBe(remapDeadRightRow());             // LATER 1962: the right stick's row under the left's
    expect(said(ctl)).toEqual(leftLegend);
    expect(said(ctl).map(([, w]) => w)).not.toContain('Unbind');
    ctl.press('left');
    expect([rowValue(remapDeadRow()), rowValue(remapDeadRightRow()), stored()!.deadZoneLeft, stored()!.deadZoneRight]).toEqual(['7%', '4%', 0.07, 0.04]);
    ctl.press('square');
    // WM-PAD-DEADZONE: Square writes the default, 5 percent; LATER 1962: to both sticks, from either row
    expect([stored()!.deadZoneLeft, stored()!.deadZoneRight]).toEqual([0.05, 0.05]);
    expect(ctl.S.toast).toBe('Both sticks’ dead zones reset to 5%');
    ctl.press('down');
    expect(ctl.S.rm.row).toBe(A(0));                            // DEAD-UP: Cross under the dead zone (LATER 1962: the right row)
    ctl.S.rm.row = REMAP_STANCE_ROW;                            // SEP-ROWS: Crouch directly under the Stance mode
    ctl.press('down');
    expect(ctl.S.rm.row).toBe(REMAP_CROUCH_ROW);
    expect(document.querySelector('#stage .cx-aside')!.textContent).toContain('Unbound by default.');
    ctl.press('cross');                                         // listen, as an action's row
    hold(p); ctl.remapFrame(t += 16);
    hold(p, 11); ctl.remapFrame(t += 16);
    hold(p); ctl.remapFrame(t += 16);
    expect(stored()!.crouch).toBe(11);
    expect(glyph(REMAP_CROUCH_ROW).textContent).toBe('R3');
    expect(document.querySelector('#stage .cx-aside')!.textContent).toContain('Replaces R3.');
    ctl.press('down');
    expect(ctl.S.rm.row).toBe(REMAP_PRONE_ROW);
    // The batch review's F2: a bind row's legend is Cross to change it and Square to unbind it, not a tuner's.
    expect(said(ctl)).toEqual([['cross', 'Change'], ['circle', 'Back'], ['square', 'Unbind'], ['triangle', 'Restore defaults']]);
    ctl.press('cross');
    hold(p); ctl.remapFrame(t += 16);
    hold(p, 10); ctl.remapFrame(t += 16);
    hold(p); ctl.remapFrame(t += 16);
    expect(stored()!).toMatchObject({ crouch: 11, prone: 10 });
    ctl.press('square');                                        // Square unbinds the row
    expect(stored()!.prone).toBe(-1);
    expect(glyph(REMAP_PRONE_ROW).textContent).toBe('Unbound');
    ctl.press('down');                                          // SEP-ROWS: the dead zone under Prone
    expect(ctl.S.rm.row).toBe(remapDeadRow());
    ctl.S.rm.row = A(15);                                       // Right, the last of the screen's own; OBF-13: Finish is
    ctl.press('down');
    expect(ctl.S.rm.row).toBe(remapOwnRows());
    expect(rowTitle(remapOwnRows())).toBe('Streamer mode');     // BIND-COLUMN: the Page features first (h59U9CLb's Extra binds' place), then Finish
    expect(rowTitle(remapOwnRows() + PAGE_FEATURES.length)).toBe('Pressure controller');        // DS3-SXS: always present, before Finish
    expect(rowTitle(remapOwnRows() + PAGE_FEATURES.length + 1)).toBe('Finish');
    expect(controllerStanceMode()).toBe('separate');
  });

  // LATER 208's spec found it: the conflict's Confirm named the occupied action by `actions()`, so a bind's (16, 17)
  // read empty ("R3 is already used for . Swap them ..."); it names the bind (`PadBinding.bindName`).
  it('Prone onto Crouch\'s button: the Confirm names CROUCH; Restore defaults\' words name the two binds', () => {
    setControllerStanceMode('separate');                        // STM.R1: the bind rows are SEPARATE's
    const { ctl, p, remap } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    remap.current()!.setCrouch(11);
    ctl.S.rm.row = REMAP_PRONE_ROW;
    ctl.press('cross');
    hold(p); ctl.remapFrame(t += 16);
    hold(p, 11); ctl.remapFrame(t += 16);
    expect(document.querySelector('#overlay .cx-dialog__lead')!.textContent).toBe('R3 is already used for CROUCH. Swap them, replace it, or cancel.');
    expect(RESTORE_CONFIRM.lead).toContain('the Crouch and Prone binds');
  });

  it('no pad: "Press any button on your controller", every row locked with its line, nothing listens', () => {
    setControllerStanceMode('separate');                        // STM.R1: the bind rows are SEPARATE's
    const { ctl, remap } = boot({ withPad: null });
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    expect(document.querySelector('#stage [data-remap-pad]')!.textContent).toBe('Press any button on your controller');
    expect(rows().slice(A(0), A(16)).every((r) => r.classList.contains('is-disabled'))).toBe(true);
    expect(rows()[remapDeadRow()]!.classList.contains('is-locked')).toBe(true);
    // PP-5: the Crouch and Prone binds are the pad's (locked as an action's); the Stance mode the browser's (never locked).
    expect([REMAP_CROUCH_ROW, REMAP_PRONE_ROW].every((i) => rows()[i]!.classList.contains('is-disabled'))).toBe(true);
    expect(rowValue(remapDeadRow())).toBe('Connect a controller');
    ctl.press('cross');
    expect(remap.current()!.listening()).toBe(-1);
    expect(ctl.S.legendError).toBe('Connect a controller, then press a button.');
    ctl.S.rm.row = remapDeadRow();
    ctl.press('right');
    expect(stored()).toBeNull();
  });

  // LATER 380: a pad of another layout is no longer refused -- it is taught here (`teachHtml`), the rows waiting for it.
  it('a pad of another layout: named, and the screen asks to teach it (Start, Back)', () => {
    const { ctl } = boot({ withPad: pad('Some HID pad', '') });
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    expect(document.querySelector('#stage [data-remap-pad]')!.textContent).toBe('Some HID pad');
    expect(document.querySelector('#stage [data-key="teach"] .cx-teach__ask')!.textContent).toBe('Teach this controller');
    expect(rows()).toHaveLength(0);
    expect(said(ctl)).toEqual([['cross', 'Start'], ['circle', 'Back']]);
  });

  /**
   * The batch A review's F1: the walker drops the press that completes a binding (`standDown`, read before the
   * machine's frame). On the Cross row, Cross listens; Cross again is taken as its own binding -- and must not reach the
   * walker as a fresh Cross, which would start a second listen at once.
   */
  it('review F1: the press that completes a binding never reaches the walker (no second listen)', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    tick();
    expect(ctl.S.rm.row).toBe(A(0));                     // Cross's row
    hold(p!, 0); tick();                                 // Cross: listen
    expect(ctl.capturing()).toBe(true);
    hold(p!); tick();                                    // let go
    hold(p!, 0); tick();                                 // Cross again: taken as Cross's own binding
    expect(ctl.capturing()).toBe(false);
    tick(); tick();                                      // still held: no press, no listen
    expect(ctl.capturing()).toBe(false);
    expect(ctl.S.screen).toBe('remap');
    expect(stored()!.bindings[0]).toBe(0);
  });

  /**
   * The batch A review's F2: the conflicting button held through the question walks nothing. On the Square row, Cross
   * listens; d-pad Up (Up's own button) asks the conflict, which opens on Cancel; Up held on past the repeat delay must
   * not step the Confirm off Cancel -- only a fresh press does.
   */
  it('the conflict names the controller button apart from the action: a d-pad button says "D-pad"', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    tick();
    ctl.S.rm.row = A(2);                                 // Square's row
    hold(p, 0); tick();                                  // Cross: listen
    hold(p); tick();
    hold(p, 12); tick();                                 // d-pad Up, Up's own: the question
    const lead = document.querySelector('#overlay .cx-dialog__lead')!.textContent;
    expect(lead).toBe('D-pad Up is already used for UP. D-pad up must stay bound: the menus need it, so swap them (D-pad up moves to Square) or cancel.');
  });

  it('review F2: the conflicting button held through the question never walks the Confirm off its first answer', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    tick();
    ctl.S.rm.row = A(2);                                 // Square's row
    hold(p!, 0); tick();                                 // Cross: listen
    hold(p!); tick();
    hold(p!, 13); tick();                                // d-pad Down, Down's own: the question (WM-9: Swap first)
    expect(ctl.S.overlay).toBe('confirm');
    expect(ctl.S.confirmKind).toBe('conflict');
    expect(ctl.S.confirmRow).toBe(0);
    for (let k = 0; k < 60; k++) tick();                 // ~1 s held: past the walker's repeat delay
    expect(ctl.S.confirmRow).toBe(0);
    hold(p!); tick();                                    // let go, then a fresh Down: the walker moves it (past Replace)
    hold(p!, 13); tick();
    expect(ctl.S.confirmRow).toBe(2);
  });

});

// CX-12: the mapping's rows are a list L2 / R2 page when it overflows its pane -- never while a binding is listened for,
// when every pad button is the binding's (the grammar's `pageList`; the page itself is `grammar.test.ts`'s).
describe('CX-12: the mapping\'s rows are a paged list', () => {
  it('pageList holds its rows and moves its focus; none while a binding is listened for', () => {
    const { ctl, remap } = boot();
    openScreen(ctl);
    const list = pageList(ctl.S, ctl.A)!;
    expect([list.at, list.count]).toEqual([A(0), remapOwnRows('pop') + PAGE_FEATURES.length + 2]);   // STANCE-TOP: open on Cross; BIND-COLUMN: the Page features; DS3-SXS: the setup row; OBF-13: and Finish (STM-1: COMBINED's rows)
    expect(rows()).toHaveLength(remapOwnRows('pop') + PAGE_FEATURES.length + 2);
    list.set(4);
    expect(ctl.S.rm.row).toBe(4);
    ctl.S.rm.row = A(0);
    ctl.press('cross');                                                         // the first action: listen for its button
    expect(remap.current()!.listening()).toBeGreaterThanOrEqual(0);
    expect(pageList(ctl.S, ctl.A)).toBeNull();
  });
});

/**
 * LATER 380 (the owner's word, 2026-10-23: "more visual and cohesive ... the ps4 controller the socom2legacy-teaser had and
 * hold button style remapping with as many button icons reused as possile and a clean and pleasing ui"): the screen drawn
 * round the controller (`../../src/console/render/padArt`, one swappable drawing), the action and its button lit both
 * ways, the hold's ring, and a pad of another layout taught on the same screen at its first connect.
 */
describe('LATER 380: the screen drawn round the controller', () => {
  const key = (i: number): Element => document.querySelector(`#stage [data-pad-key="${i}"]`)!;
  const click = (el: Element): void => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); };

  it("the drawing: its sixteen buttons, the focused row's button lit, a button clicked focusing its row", () => {
    const { ctl } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    expect(document.querySelector('#stage svg.cx-pad image')!.getAttribute('href')).toMatch(/dualshock4/);
    expect(document.querySelectorAll('#stage [data-pad-key]')).toHaveLength(16);
    expect(key(0).classList.contains('is-lit')).toBe(true);           // Cross's row, Cross's button
    ctl.press('down'); ctl.press('down');
    expect(key(2).classList.contains('is-lit')).toBe(true);           // Square
    expect(key(0).classList.contains('is-lit')).toBe(false);
    click(key(5));                                                     // R1 on the drawing: R1's row
    expect(ctl.S.rm.row).toBe(A(5));
    expect(key(5).classList.contains('is-lit')).toBe(true);
    expect(glyph(A(12)).querySelector('.cx-dpad')).not.toBeNull();         // the d-pad's rows wear the d-pad's glyph
  });

  it('a button held lights on the drawing and on the row it drives', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    tick();
    hold(p, 7); ctl.remapFrame(t += 16);                               // R2 held (no walker press: R2 pages nothing here)
    expect(key(7).classList.contains('is-down')).toBe(true);
    expect(rows()[A(7)]!.classList.contains('is-live')).toBe(true);
    hold(p); ctl.remapFrame(t += 16);
    expect(key(7).classList.contains('is-down')).toBe(false);
  });

  it('the hold: the ring fills round the button held, and the binding is taken once it is full', () => {
    setControllerStanceMode('separate');                        // STM.R1: the Crouch row is SEPARATE's
    const { ctl, p } = boot({ holdMs: 800 });
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    // Crouch (PP-5): it takes an action's button without the Swap / Replace question (the match masks it), so the hold
    // alone decides -- every button 0-15 an action holds by default would ask instead.
    ctl.S.rm.row = REMAP_CROUCH_ROW;
    ctl.press('cross');
    hold(p); ctl.remapFrame(t += 16);
    for (let e = 0; e < 400; e += 16) { hold(p, 10); ctl.remapFrame(t += 16); }
    const ring = document.querySelector('#stage [data-pad-key="10"] .cx-pad__ring')!;
    const dash = Number(ring.getAttribute('stroke-dasharray')!.split(' ')[0]);
    expect(dash).toBeGreaterThan(35);
    expect(dash).toBeLessThan(65);
    expect(stored()?.crouch ?? -1).toBe(-1);
    for (let e = 0; e < 480; e += 16) { hold(p, 10); ctl.remapFrame(t += 16); }
    expect(stored()!.crouch).toBe(10);
    expect(document.querySelector('#stage .cx-pad__ring')).toBeNull();
    expect(document.querySelector('#stage [data-pad-key="10"] .cx-pad__bind')!.textContent).toBe('C');   // the bind it carries
  });

  it('first connect of a pad of another layout: the screen opens, its first press begins the pass, Skip is the panel\'s', () => {
    const { ctl } = boot({ withPad: null });
    const odd = pad('Twin USB Joystick (Vendor: 0810 Product: 0001)', '');
    pads = [odd];
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: odd }));
    expect(ctl.S.screen).toBe('remap');
    ctl.remapFrame(t += 16);
    expect(document.querySelector('#stage [data-key="teach"]')).not.toBeNull();
    hold(odd, 2); ctl.remapFrame(t += 16);                             // any press begins it (let go first)
    hold(odd); ctl.remapFrame(t += 16);
    expect(document.querySelector('#stage .cx-teach__count')!.textContent).toBe('Step 1 of 20');
    expect(document.querySelector('#stage .cx-teach__ask')!.textContent).toBe('Hold Cross');
    expect(key(0).classList.contains('is-lit')).toBe(true);           // the step's button glows on the drawing
    // #491's review, 3: a required step has no prompt (Circle on the pad would be the step's own input), and its line says
    // the ways out; 5: Escape is not the pass's (the page's keydown never reaches a pad being taught).
    // LATER 2019: Skip on any step, a required one too -- the legend's Circle, the panel's Skip; "Not now" is gone (one action).
    expect(said(ctl)).toEqual([['circle', 'Skip']]);
    expect(document.querySelector('#stage .cx-teach__line')!.textContent).toBe('Hold it until the ring fills. The menus need it. To stop, choose Skip, or leave the controller for 20 seconds.');
    expect(document.querySelector('#stage [data-act="teachcancel"]')).toBeNull();
    expect(ctl.capturing()).toBe(true);
    expect(ctl.escape()).toBe(false);
    click(document.querySelector('#stage [data-act="teachskip"]')!);   // the panel's Skip: the whole pass left
    expect(document.querySelector('#stage [data-key="teach"]')).toBeNull();
    expect(document.querySelector('#stage [data-key="remap-rows"]')).not.toBeNull();   // the Button mapping list
    expect(document.querySelector('#stage [data-extra="teach"] .cx-item__title')!.textContent).toBe('Teach this controller');
    hold(odd, 2); ctl.remapFrame(t += 16);                             // Skipped: a press does not begin it again
    expect(document.querySelector('#stage [data-key="teach"]')).toBeNull();
    expect(ctl.A.remap!.current()!.teachState()).toBeNull();
  });

  it("a step that may be skipped: the legend's Cross is Next and its Circle Skip, which ends the pass keeping what is taught", () => {
    const { ctl } = boot({ withPad: null });
    const odd = pad('Twin USB Joystick (Vendor: 0810 Product: 0001)', '');
    pads = [odd];
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: odd }));
    ctl.remapFrame(t += 16);
    const count = (): string => document.querySelector('#stage .cx-teach__count')!.textContent!;
    const step = (input: () => void): void => {
      hold(odd); odd.axes = [0, 0, 0, 0]; ctl.remapFrame(t += 16); ctl.remapFrame(t += 16);
      input(); ctl.remapFrame(t += 16); ctl.remapFrame(t += 16);
    };
    hold(odd, 2); ctl.remapFrame(t += 16);                             // any press begins it
    // The required eleven (holdMs 0 here): seven buttons, then each stick's two directions on the four axes.
    for (const b of [0, 1, 9, 12, 13, 14, 15]) step(() => hold(odd, b));
    for (const [axis, v] of [[0, 1], [1, 1], [2, 1], [3, 1]] as const) step(() => { hold(odd); odd.axes = [0, 0, 0, 0].map((x, i) => (i === axis ? v : x)); });
    hold(odd); odd.axes = [0, 0, 0, 0]; ctl.remapFrame(t += 16);
    expect(count()).toBe('Step 12 of 20');
    expect(said(ctl)).toEqual([['cross', 'Next'], ['circle', 'Skip']]);
    expect(document.querySelector('#stage .cx-teach__line')!.textContent).toBe('Hold it until the ring fills, or tap Cross for the next one. Tap Circle to finish here.');
    expect(document.querySelector('#stage [data-act="teachnext"]')!.textContent).toBe('Next');
    ctl.press('cross');                                                 // the prompt's Cross: Next
    ctl.remapFrame(t += 16);
    expect(count()).toBe('Step 13 of 20');
    ctl.press('circle');                                                // the prompt's Circle: Skip -- the required eleven kept
    ctl.remapFrame(t += 16);
    expect(ctl.A.remap!.current()!.teachState()).toBeNull();
    expect(ctl.S.toast).toBe('Controller taught. Its buttons now work in the menus and in a match.');
    expect(document.querySelector('#stage [data-key="remap-rows"]')).not.toBeNull();
    expect(document.querySelector('#stage [data-extra="teach"] .cx-item__title')!.textContent).toBe('Teach again');
  });

  // #491's re-read, 1: the screen's Back (and the overlay's close) send Circle, which is Skip during the pass -- so on this
  // screen during the pass they are Not now, never a Skip and never nothing.
  it("the screen's Back during the pass is Skip", () => {
    const { ctl } = boot({ withPad: null });
    const odd = pad('Twin USB Joystick (Vendor: 0810 Product: 0001)', '');
    pads = [odd];
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: odd }));
    ctl.remapFrame(t += 16);
    hold(odd, 2); ctl.remapFrame(t += 16);
    hold(odd); ctl.remapFrame(t += 16);
    expect(document.querySelector('#stage .cx-teach__count')!.textContent).toBe('Step 1 of 20');
    click(document.querySelector('#stage [data-act="press"][data-b="circle"]')!);   // the header's Back
    expect(document.querySelector('#stage [data-key="teach"]')).toBeNull();
    expect(document.querySelector('#stage [data-key="remap-rows"]')).not.toBeNull();
    expect(ctl.S.toast).toBe(TEACH_SKIPPED_WORDS);
    expect(ctl.S.screen).toBe('remap');
  });

  // #491's re-read, 2: Browser Back mid-pass closes the machine; the next visit's ends are a listen's, not the pass's.
  it("Browser Back mid-pass leaves no pass behind: the next visit's cancel is a binding's", () => {
    const { ctl } = boot({ withPad: null });
    ctl.doAct('opt:controller');
    ctl.S.opt.row = ctl.A.options.categories()[ctl.S.opt.cat]!.rows.findIndex((r) => r.id === REMAP_ROW);
    const options = captureLauncher(ctl.S, ctl.A);
    const odd = pad('Twin USB Joystick (Vendor: 0810 Product: 0001)', '');
    pads = [odd];
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: odd }));
    ctl.remapFrame(t += 16);
    hold(odd, 2); ctl.remapFrame(t += 16);
    hold(odd); ctl.remapFrame(t += 16);
    expect(document.querySelector('#stage .cx-teach__count')!.textContent).toBe('Step 1 of 20');
    ctl.applySnap(options);                                             // Browser Back to Options
    expect(ctl.S.screen).toBe('options');
    const std = pad();
    pads = [std];
    ctl.press('cross');                                                 // Button mapping again, a standard pad now
    expect(ctl.S.screen).toBe('remap');
    ctl.remapFrame(t += 16);
    ctl.press('cross');                                                 // listen on Cross's row
    ctl.press('circle');                                                // and cancel it
    expect(ctl.S.toast).toBe('Binding cancelled.');
  });

  it('a standard pad connecting opens nothing: the toast only', () => {
    const { ctl } = boot({ withPad: null });
    const std = pad();
    pads = [std];
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: std }));
    expect(ctl.S.screen).not.toBe('remap');
  });

  it("the drawing is the screen's hero: the body under Sony's lines, which take the text token, never inverted", () => {
    const { ctl } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    const svg = document.querySelector('#stage svg.cx-pad')!;
    expect(svg.querySelector('mask#cx-pad-art image')!.getAttribute('href')).toMatch(/dualshock4/);
    expect(svg.querySelector('rect.cx-pad__art')!.getAttribute('mask')).toBe('url(#cx-pad-art)');
    const body = svg.querySelector('path.cx-pad__body')!;
    expect(body.getAttribute('d')).toBe(PAD_ART.body.d);
    // The body under the lines, the lines under the buttons.
    expect(body.compareDocumentPosition(svg.querySelector('.cx-pad__art')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(svg.querySelector('.cx-pad__art')!.compareDocumentPosition(svg.querySelector('[data-pad-key]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/console/console.css'), 'utf8');
    expect(/\.cx-pad__art\s*\{([^}]*)\}/.exec(css)![1]).toMatch(/fill:\s*var\(--s2u-text\)/);
    expect(/\.cx-pad__body\s*\{([^}]*)\}/.exec(css)![1]).toMatch(/fill:\s*var\(--s2u-highlight\);\s*fill-opacity:\s*0\.45/);
    expect(css).not.toMatch(/\.cx-pad__art[^{]*\{[^}]*invert/);
  });

  it('the line art reads against its panel and the body (3:1 or better for a graphic, WCAG 1.4.11)', () => {
    // WCAG 2's relative luminance and contrast ratio over the Briefing tokens' hex literals.
    const tokens = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../shared/ds/tokens.css'), 'utf8');
    const rgb = (n: string): number[] => {
      const hex = new RegExp(`${n}:\\s*#([0-9a-f]{6});`, 'i').exec(tokens)![1]!;
      return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    };
    const lum = (c: number[]): number => {
      const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: number[], b: number[]): number => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
    const panel = rgb('--s2u-panel');
    const body = rgb('--s2u-highlight').map((v, i) => v * 0.45 + panel[i]! * 0.55);   // the body's fill-opacity over the panel
    expect(ratio(rgb('--s2u-text'), panel)).toBeGreaterThanOrEqual(3);
    expect(ratio(rgb('--s2u-text'), body)).toBeGreaterThanOrEqual(3);
    expect(ratio(panel, rgb('--s2u-ground'))).toBeGreaterThan(1.2);       // the panel lifted off the page
  });

  it("each button's chip wears the glyph of the action it drives: a moved action on its new button, the old one free", () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    expect(key(0).querySelector('.cx-pad__glyph.cx-btn--cross')).not.toBeNull();   // the console's own marks
    // The d-pad's arrows: the console's chevron turned to each arm (the review of the first shots: a lone arm sat lopsided).
    expect(key(12).querySelector('.cx-pad__glyph.is-dpad path')!.getAttribute('transform')).toBe('rotate(-90 12 12)');
    expect(key(15).querySelector('.cx-pad__glyph.is-dpad path')!.getAttribute('transform')).toBe('rotate(0 12 12)');
    expect(key(8).querySelector('rect.cx-pad__chip')).not.toBeNull();     // SELECT's pill, its whole word
    expect(key(8).querySelector('.cx-pad__word')!.textContent).toBe('SELECT');
    const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/console/console.css'), 'utf8');
    // The face glyphs in their own colours; the printed buttons' chips hidden at every width unless the print is wrong.
    expect(css).toMatch(/\.cx-pad__glyph\.cx-btn--square \{ color: var\(--s2u-glyph-square\); \}/);
    const printed = css.split('\n').find((l) => l.includes("[data-p='8']") && l.includes('display: none'))!;
    expect(printed.startsWith(':root[data-console]')).toBe(true);        // top level, not inside the phone rule
    expect(printed).toContain(':not(.is-moved, .is-free, .is-lit, .is-down, .is-teach)');
    expect(key(4).querySelector('.cx-pad__word')!.textContent).toBe('L1');
    expect(key(10).querySelector('.cx-pad__word')!.textContent).toBe('L3');
    expect(document.querySelectorAll('#stage .cx-pad__key.is-moved, #stage .cx-pad__key.is-free')).toHaveLength(0);
    ctl.S.rm.row = A(5);                                                // R1 to L2's button: Replace
    ctl.press('cross');
    hold(p); ctl.remapFrame(t += 16);
    hold(p, 6); ctl.remapFrame(t += 16);
    hold(p);
    ctl.press('up');
    ctl.press('cross');
    ctl.remapFrame(t += 16);
    expect(key(6).classList.contains('is-moved')).toBe(true);
    expect(key(6).querySelector('.cx-pad__word')!.textContent).toBe('R1');
    expect(key(5).classList.contains('is-free')).toBe(true);
    expect(key(5).querySelector('.cx-pad__glyph, .cx-pad__word')).toBeNull();
  });

  it('the teach pass on the drawing: the button asked now glows, taught ones ticked, skipped plain, the rest outlined', () => {
    const at = (step: number, taught: number[]): PadTeachMark[] => padTeachMarks({ step, taught: TEACH_STEPS.map((_, i) => taught.includes(i)) });
    expect(padTeachMarks(null).filter((m) => m === 'todo')).toHaveLength(16);       // before the pass: every button
    const m = at(3, [0, 1, 2]);                                         // D-pad up asked; Cross, Circle, START taught
    expect([m[0], m[1], m[9], m[12], m[13]]).toEqual(['taught', 'taught', 'taught', 'now', 'todo']);
    const stick = TEACH_STEPS.findIndex((x) => x.kind === 'axis');
    expect(at(stick, [0, 1, 2, 3, 4, 5, 6])[10]).toBe('now');            // a stick's steps are its cap's
    const skippedAt = TEACH_STEPS.findIndex((x) => !x.required);
    const skipped = at(skippedAt + 1, TEACH_STEPS.map((_, i) => i).filter((i) => i < skippedAt));
    expect(skipped[TEACH_STEPS[skippedAt]!.target]).toBe('');            // skipped: neither ticked nor outlined
    const { ctl } = boot({ withPad: null });
    const odd = pad('Twin USB Joystick (Vendor: 0810 Product: 0001)', '');
    pads = [odd];
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: odd }));
    ctl.remapFrame(t += 16);
    hold(odd, 2); ctl.remapFrame(t += 16);
    hold(odd); ctl.remapFrame(t += 16);
    expect(key(0).classList.contains('is-now')).toBe(true);
    expect(key(0).querySelector('.cx-pad__halo')).not.toBeNull();
    expect(key(1).classList.contains('is-todo')).toBe(true);
    expect(document.querySelector('#stage .cx-pad__glyph:not(.is-tick)')).toBeNull();   // no action glyphs in the pass
  });
});

/**
 * WM-9 (the weekend sprint's UI lane; a browser adaptation, the product track): the owner's report "START is not mappable"
 * on a PlayStation 4 pad. (a) A rebind onto a button the menus need (START, Cross, Circle, the d-pad): the Confirm opens
 * on Swap, its lead says why, Replace is drawn unavailable (never chosen and then refused); a conflict onto any other action
 * opens on Cancel as before (OT.R60). (b) A pad of another layout not yet taught: every way of asking for a binding says
 * so in words and begins the teach pass, never nothing.
 */
describe('WM-9: a rebind onto a menu button, and a listen asked of an untaught pad', () => {
  function ask(ctl: ConsolePage['ctl'], p: Pad, i: number, physical: number): void {
    ctl.S.rm.row = A(i);
    ctl.press('cross');
    hold(p); ctl.remapFrame(t += 16);
    hold(p, physical); ctl.remapFrame(t += 16);
    hold(p);
  }
  const toggles = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#overlay .cx-toggle')];
  const lead = (): string => document.querySelector('#overlay .cx-dialog__lead')!.textContent!;
  const click = (el: Element): void => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); };

  it('Square onto Options (START): Swap focused, the lead says why, Replace unavailable; Swap moves START to Square', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ask(ctl, p, 2, 9);
    expect(ctl.S.confirmKind).toBe('conflict');
    expect(ctl.S.confirmRow).toBe(0);
    expect(document.querySelector('#overlay .cx-toggle.is-focused')!.textContent).toBe('Swap');
    expect(lead()).toBe('Options is already used for START. START must stay bound: the menus need it, so swap them (START moves to Square) or cancel.');
    const replace = toggles()[1]!;
    expect(replace.getAttribute('aria-disabled')).toBe('true');
    expect(replace.textContent).toBe('Replace (unavailable)');
    expect(replace.getAttribute('title')).toBe('START must stay bound: the menus need it.');
    expect(toggles()[0]!.getAttribute('aria-disabled')).toBeNull();
    expect(toggles()[2]!.getAttribute('aria-disabled')).toBeNull();
    ctl.press('cross');                                  // Swap
    expect(ctl.S.overlay).toBeNull();
    expect(stored()!.bindings[2]).toBe(9);
    expect(stored()!.bindings[9]).toBe(2);
  });

  it('Cross held to bind Square onto Cross never answers the Swap it now opens on; a fresh Cross does', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    tick();
    ctl.S.rm.row = A(2);                                 // Square's row
    hold(p, 0); tick();                                  // Cross: listen
    hold(p); tick();
    hold(p, 0); tick();                                  // Cross held for Square: the question, Swap first
    expect(ctl.S.confirmKind).toBe('conflict');
    expect(ctl.S.confirmRow).toBe(0);
    const before = stored();
    for (let k = 0; k < 60; k++) tick();                 // still held: no press reaches the Confirm
    expect(ctl.S.overlay).toBe('confirm');
    expect(stored()).toEqual(before);
    hold(p); tick();
    hold(p, 0); tick();                                  // a fresh Cross: Swap
    expect(ctl.S.overlay).toBeNull();
    expect(stored()!.bindings.slice(0, 3)).toEqual([2, 1, 0]);
  });

  it('the unavailable Replace clicked does nothing: no answer, no refusal, the question kept', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ask(ctl, p, 2, 9);
    const before = stored();
    click(toggles()[1]!);
    expect(ctl.S.overlay).toBe('confirm');
    expect(ctl.S.confirmKind).toBe('conflict');
    expect(document.querySelector('#overlay .cx-field__error')).toBeNull();
    expect(stored()).toEqual(before);
    expect(ctl.S.confirmRow).not.toBe(1);
  });

  // The answers move a stance that shares the button with its action (`PadBinding.answer`), so the question names it.
  it('SEPARATE, Triangle\'s button asked for: the question names the stances that share it', () => {
    const { ctl, p, remap } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    expect(remap.current()!.enterSeparate()).toBe(true);
    expect(remap.current()!.prone()).toBe(3);
    ask(ctl, p, 4, 3);                                   // L1 to Triangle's button
    expect(lead()).toBe('Triangle is already used for TRIANGLE and PRONE. Swap them, replace it, or cancel. Replace leaves PRONE without a button.');
    ctl.press('circle');
    remap.current()!.setCrouch(3);                        // a pressure pad's light press
    ask(ctl, p, 4, 3);
    expect(lead()).toBe('Triangle is already used for TRIANGLE, CROUCH and PRONE. Swap them, replace it, or cancel. Replace leaves CROUCH and PRONE without a button.');
  });

  it('a conflict onto an action the menus do not need keeps Cancel focused and every answer available (OT.R60)', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ask(ctl, p, 4, 7);                                   // L1 to R2's button
    expect(ctl.S.confirmRow).toBe(2);
    expect(lead()).toBe('R2 is already used for R2. Swap them, replace it, or cancel.');
    expect(toggles().map((b) => b.textContent)).toEqual(['Swap', 'Replace', 'Cancel']);
    expect(toggles().every((b) => b.getAttribute('aria-disabled') === null)).toBe(true);
  });

  it('an action with no button to give onto START: Cancel focused, the reason in the lead, Swap and Replace unavailable', () => {
    const { ctl, p } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    ask(ctl, p, 5, 6);                                   // R1 to L2's button: Replace leaves L2 unbound
    ctl.press('up');
    ctl.press('cross');
    expect(stored()!.bindings[6]).toBe(-1);
    ask(ctl, p, 6, 9);                                   // L2 (unbound) onto Options
    expect(ctl.S.confirmKind).toBe('conflict');
    expect(ctl.S.confirmRow).toBe(2);
    expect(lead()).toBe('Options is already used for START. START must stay bound: the menus need it, and L2 has no button to give it, so they cannot be swapped. Cancel, then choose another button.');
    expect(toggles()[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(toggles()[1]!.getAttribute('aria-disabled')).toBe('true');
    ctl.press('up');                                     // nothing above Cancel to reach
    expect(ctl.S.confirmRow).toBe(2);
    ctl.press('cross');
    expect(ctl.S.overlay).toBeNull();
    expect(stored()!.bindings[9]).toBe(9);
  });

  it('an untaught pad of another layout, Skip chosen: a button clicked on the drawing says to teach it, and begins the pass', () => {
    const { ctl } = boot({ withPad: null });
    const odd = pad('Twin USB Joystick (Vendor: 0810 Product: 0001)', '');
    pads = [odd];
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: odd }));
    ctl.remapFrame(t += 16);
    click(document.querySelector('#stage [data-act="teachstart"]')!);
    click(document.querySelector('#stage [data-act="teachskip"]')!);   // Skip
    expect(document.querySelector('#stage [data-key="teach"]')).toBeNull();
    click(document.querySelector('#stage [data-pad-key="9"]')!);       // START on the drawing
    expect(ctl.S.toast).toBe('This controller uses another layout: teach it its buttons first.');
    expect(remapTeaching(ctl)).toBe(true);
    expect(document.querySelector('#stage .cx-teach__count')!.textContent).toBe('Step 1 of 20');
  });

  it('a binding row asked of a pad that turned out untaught says to teach it and begins the pass (no silent lock)', () => {
    const { ctl, remap } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    const row = rows()[A(9)]!;                           // START's row, drawn for the standard pad
    const odd = pad('Twin USB Joystick (Vendor: 0810 Product: 0001)', '');
    pads = [odd];
    remap.current()!.poll();                             // the pad changed under the drawn row
    click(row);
    expect(ctl.S.toast).toBe('This controller uses another layout: teach it its buttons first.');
    expect(remap.current()!.teachState()).not.toBeNull();
  });

  it('the review F-WM9-3: a pass that does not begin is not said to have begun', () => {
    const { ctl, remap } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    const row = rows()[A(9)]!;
    pads = [pad('Twin USB Joystick (Vendor: 0810 Product: 0001)', '')];
    remap.current()!.poll();
    remap.current()!.teach = () => false;               // the machine refuses the pass
    const before = ctl.S.toast;
    click(row);
    expect(ctl.S.toast).toBe(before);
  });

  it('a listen the machine refuses is said in words, never dropped', () => {
    const { ctl, remap } = boot();
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    vi.spyOn(remap.current()!, 'listen').mockReturnValue(false);
    ctl.S.rm.row = A(9);
    ctl.press('cross');
    expect(ctl.S.legendError).toBe('Finish teaching this controller first, or choose Skip.');
  });

  const remapTeaching = (ctl: ConsolePage['ctl']): boolean => ctl.A.remap!.current()!.teachState() !== null;
});

/**
 * LATER 2019 (R509 part B, half 1; product track, a browser adaptation, OT.R28): an unrecognised pad's pass is a one-time
 * wizard -- Skip on any step leaves it for the Button mapping list, "declined" is kept per pad, so a later visit (a fresh
 * page) neither opens the screen at its connect nor begins the pass at its first press; the Teach this controller row
 * re-enters it. Another pad is offered its own pass.
 */
describe('LATER 2019: the unrecognised pad\'s one-time wizard', () => {
  const click = (el: Element): void => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); };
  const ODD = 'Twin USB Joystick (Vendor: 0810 Product: 0001)';
  const connect = (p: Pad): void => { pads = [p]; window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: p })); };
  const skipOnce = (): void => {
    const { ctl } = boot({ withPad: null });
    const odd = pad(ODD, '');
    connect(odd);
    expect(ctl.S.screen).toBe('remap');
    ctl.remapFrame(t += 16);
    hold(odd, 2); ctl.remapFrame(t += 16);
    hold(odd); ctl.remapFrame(t += 16);
    ctl.press('circle');                                                // Circle on a required step: Skip
    expect(ctl.A.remap!.current()!.teachState()).toBeNull();
    expect(ctl.S.toast).toBe(TEACH_SKIPPED_WORDS);
    page!.dispose(); page = null;
  };

  it('declined is kept: a fresh page opens nothing at the same pad\'s connect, and its screen is the list, the pass not begun by a press', () => {
    skipOnce();
    const { ctl } = boot({ withPad: null });
    const odd = pad(ODD, '');
    connect(odd);
    expect(ctl.S.screen).not.toBe('remap');
    expect(ctl.S.toast).toBe('Controller connected');
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    expect(document.querySelector('#stage [data-key="teach"]')).toBeNull();
    expect(document.querySelector('#stage [data-key="remap-rows"]')).not.toBeNull();
    hold(odd, 2); ctl.remapFrame(t += 16);
    hold(odd); ctl.remapFrame(t += 16);
    expect(ctl.A.remap!.current()!.teachState()).toBeNull();
    // the walk reaches the Teach this controller row, whose Cross begins the pass again
    const at = [...document.querySelectorAll<HTMLElement>('#stage [data-act="remaprow"]')].findIndex((e) => e.dataset['extra'] === 'teach');
    expect(at).toBeGreaterThan(0);
    ctl.S.rm.row = at;
    ctl.press('cross');
    expect(ctl.A.remap!.current()!.teachState()).toMatchObject({ step: 0 });
  });

  // The fresh review of e8dcf57e84, SF-4: with storage refusing every write (blocked site data), Skip still sticks for this
  // page load -- the screen keeps its own mark (`S.rm.teachDeclined`) beside the machine's -- so the next press does not
  // begin the pass again, and the list's rows are open for drafting.
  it('SF-4: storage refusing every write -- after Skip the next press does not begin the pass again; the rows draft', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('denied', 'QuotaExceededError'); });
    try {
      const { ctl } = boot({ withPad: null });
      const odd = pad(ODD, '');
      connect(odd);
      ctl.remapFrame(t += 16);
      hold(odd, 2); ctl.remapFrame(t += 16);
      hold(odd); ctl.remapFrame(t += 16);
      expect(ctl.A.remap!.current()!.teachState()).toMatchObject({ step: 0 });
      ctl.press('circle');                                              // Skip
      expect(ctl.S.toast).toBe(TEACH_SKIPPED_WORDS);
      expect(ctl.S.rm.teachDeclined, 'the screen\'s own mark for this visit').toBe(true);
      expect(localStorage.length).toBe(0);
      hold(odd, 2); ctl.remapFrame(t += 16);
      hold(odd); ctl.remapFrame(t += 16);
      expect(ctl.A.remap!.current()!.teachState(), 'not begun again').toBeNull();
      expect(document.querySelector('#stage [data-key="teach"]')).toBeNull();
      expect(ctl.A.remap!.current()!.drafting(), 'the rows draft in memory').toBe(true);
    } finally { vi.restoreAllMocks(); }
  });

  // The delta review of aa57ac6f9b, S1: the visit's marks hold for the page load, not only while Button mapping stays open
  // -- the screen closed and opened again (a new PadBinding) neither begins the pass again nor loses the drafted rows.
  it('S1: storage refusing every write -- Skip, two rows drafted, the screen closed and opened again: no pass, the rows kept', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('denied', 'QuotaExceededError'); });
    try {
      const { ctl } = boot({ withPad: null });
      const odd = pad(ODD, '');
      connect(odd);
      ctl.remapFrame(t += 16);
      hold(odd, 2); ctl.remapFrame(t += 16);
      hold(odd); ctl.remapFrame(t += 16);
      ctl.press('circle');                                              // Skip
      ctl.remapFrame(t += 16);
      const draftRow = (row: number, button: number): void => {
        ctl.S.rm.row = row; ctl.press('cross');
        ctl.remapFrame(t += 16);
        hold(odd, button); ctl.remapFrame(t += 16);
        hold(odd); ctl.remapFrame(t += 16);
      };
      draftRow(A(0), 2);
      draftRow(A(1), 1);
      const before = ctl.A.remap!.current()!;
      expect(before.draft().buttons.slice(0, 2)).toEqual([{ button: 2 }, { button: 1 }]);
      ctl.closeRemap();
      expect(ctl.S.screen).not.toBe('remap');
      openScreen(ctl);
      const m = ctl.A.remap!.current()!;
      expect(m, 'a new machine').not.toBe(before);
      ctl.remapFrame(t += 16);
      hold(odd, 2); ctl.remapFrame(t += 16);
      hold(odd); ctl.remapFrame(t += 16);
      expect(m.teachState(), 'the pass not begun again').toBeNull();
      expect(m.teachDeclined()).toBe(true);
      expect(m.drafting(), 'the rows still draft').toBe(true);
      expect(m.draft().buttons.slice(0, 2), 'the drafted rows kept').toEqual([{ button: 2 }, { button: 1 }]);
      expect(localStorage.length).toBe(0);
    } finally { vi.restoreAllMocks(); }
  });

  // The delta review of aa57ac6f9b, S3: Skip on a re-teach (the pad already has a layout) only cancels -- the toast says the
  // controller keeps its buttons, not "teach it later"; an untaught pad's Skip keeps TEACH_SKIPPED_WORDS (skipOnce above).
  it('S3: Skip on a re-teach toasts TEACH_CANCELLED_WORDS; the pad keeps its layout', () => {
    const GAMESIR = 'GameSir-G7 HE Controller for Xbox (Vendor: 3537 Product: 1082)';
    const gs: Pad = { ...pad(GAMESIR, ''), axes: Array.from({ length: 10 }, () => 0), buttons: Array.from({ length: 15 }, () => ({ pressed: false, touched: false, value: 0 })) };
    const { ctl } = boot({ withPad: gs });
    openScreen(ctl);
    ctl.remapFrame(t += 16);
    const m = ctl.A.remap!.current()!;
    expect(m.usable()).toBe(true);
    const at = rows().findIndex((e) => e.dataset['extra'] === 'teach');
    expect(at).toBeGreaterThan(0);
    ctl.S.rm.row = at;
    ctl.press('cross');
    expect(m.teachState()).toMatchObject({ step: 0 });
    ctl.press('circle');                                                // Skip
    expect(m.teachState()).toBeNull();
    expect(m.usable(), 'the layout kept').toBe(true);
    expect(TEACH_CANCELLED_WORDS).toBe('Teaching cancelled. The controller keeps the buttons it had.');
    expect(ctl.S.toast).toBe(TEACH_CANCELLED_WORDS);
  });

  it('declined is per pad: another unrecognised pad is offered its own pass', () => {
    skipOnce();
    const { ctl } = boot({ withPad: null });
    connect(pad('Generic USB Gamepad (Vendor: 0079 Product: 0006)', ''));
    expect(ctl.S.screen).toBe('remap');
    ctl.remapFrame(t += 16);
    expect(document.querySelector('#stage [data-key="teach"]')).not.toBeNull();
  });

  it('the list after Skip: the rows are not locked (LATER 2019 half 2), the Teach this controller row\'s Cross begins the pass', () => {
    const { ctl } = boot({ withPad: null });
    const odd = pad(ODD, '');
    connect(odd);
    ctl.remapFrame(t += 16);
    click(document.querySelector('#stage [data-act="teachstart"]')!);
    click(document.querySelector('#stage [data-act="teachskip"]')!);
    ctl.remapFrame(t += 16);
    const list = [...document.querySelectorAll<HTMLElement>('#stage [data-act="remaprow"]')];
    const action = list[A(9)]!;
    expect(action.classList.contains('is-disabled')).toBe(false);
    expect(remapLock(ctl.A.remap!.current()!)).toBeNull();
    ctl.press('down');                                                  // the list walks (no Start / Back short-cut)
    expect(ctl.S.rm.row).toBe(A(1));
    const at = list.findIndex((e) => e.dataset['extra'] === 'teach');
    click(list[at]!);
    expect(ctl.A.remap!.current()!.teachState()).toMatchObject({ step: 0 });
  });

  /**
   * LATER 2019 half 2 (the owner's "bind rows directly"; R523's draft): after Skip each row's primary binds the pad's RAW
   * button, the stick directions have rows of their own, a line names what the menus still need, and the eleven set make
   * the draft the pad's layout.
   */
  const skipped = () => {
    const r = boot({ withPad: null });
    const odd = pad(ODD, '');
    connect(odd);
    r.ctl.remapFrame(t += 16);
    click(document.querySelector('#stage [data-act="teachstart"]')!);
    click(document.querySelector('#stage [data-act="teachskip"]')!);
    r.ctl.remapFrame(t += 16);
    return { ...r, odd };
  };
  const missingLine = (): string => document.querySelector('#stage [data-draft-missing]')?.textContent ?? '';
  const REQUIRED = TEACH_STEPS.filter((s) => s.required).map((s) => s.name);

  it('a row\'s primary captures the raw press into the draft: said, drawn, and struck from the missing line', () => {
    const { ctl, odd } = skipped();
    expect(missingLine()).toBe(draftMissingLine(REQUIRED));
    ctl.S.rm.row = A(0);
    ctl.press('cross');
    expect(ctl.A.remap!.current()!.listening()).toBe(0);
    ctl.remapFrame(t += 16);
    hold(odd, 2); ctl.remapFrame(t += 16);
    hold(odd); ctl.remapFrame(t += 16);
    expect(ctl.A.remap!.current()!.listening()).toBe(-1);
    expect(ctl.S.toast).toBe('Cross set to Button 3.');
    expect(rows()[A(0)]!.querySelector('.cx-remap__slot')!.textContent).toBe('Button 3');
    expect(missingLine()).toBe(draftMissingLine(REQUIRED.slice(1)));
    expect(stored()?.layout ?? null, 'no layout written half-made').toBeNull();
  });

  it('the stick directions have rows of their own for the drafting pad, which bind a stick axis', () => {
    const { ctl, odd } = skipped();
    const sticks = rows().filter((e) => e.dataset['extra']?.startsWith('stick:'));
    expect(sticks.map((e) => e.querySelector('.cx-item__title')!.textContent)).toEqual(TEACH_STEPS.filter((s) => s.kind === 'axis').map((s) => s.name));
    ctl.S.rm.row = rows().indexOf(sticks[0]!);
    ctl.press('cross');
    ctl.remapFrame(t += 16);
    odd.axes[0] = 1; ctl.remapFrame(t += 16);
    odd.axes[0] = 0; ctl.remapFrame(t += 16);
    expect(ctl.A.remap!.current()!.draft().axes[0]).toEqual({ axis: 0, invert: false });
  });

  it('the eleven set: the draft becomes the layout, the pad taught, the stick rows and the missing line gone', () => {
    const { ctl, odd } = skipped();
    const m = ctl.A.remap!.current()!;
    const press = (row: number, input: () => void): void => {
      ctl.S.rm.row = row; ctl.press('cross');
      ctl.remapFrame(t += 16);
      input(); ctl.remapFrame(t += 16);
      hold(odd); odd.axes = [0, 0, 0, 0]; ctl.remapFrame(t += 16);
    };
    press(A(0), () => hold(odd, 2));
    press(A(1), () => hold(odd, 1));
    press(A(9), () => hold(odd, 9));
    press(A(12), () => hold(odd, 12));
    press(A(13), () => hold(odd, 13));
    press(A(14), () => hold(odd, 14));
    press(A(15), () => hold(odd, 15));
    const stickRow = (k: number): number => rows().findIndex((e) => e.dataset['extra'] === `stick:${k}`);
    press(stickRow(0), () => { odd.axes[0] = 1; });
    press(stickRow(1), () => { odd.axes[1] = 1; });
    press(stickRow(2), () => { odd.axes[2] = 1; });
    expect(stored()?.layout ?? null).toBeNull();
    press(stickRow(3), () => { odd.axes[3] = 1; });
    expect(ctl.S.toast).toBe('Controller taught. Its buttons now work in the menus and in a match.');
    expect(m.usable()).toBe(true);
    expect(stored()!.layout!.buttons[0]).toEqual({ button: 2 });
    expect(rows().some((e) => e.dataset['extra']?.startsWith('stick:'))).toBe(false);
    expect(missingLine()).toBe('');
  });
});

/**
 * LATER 2019: a recognised pad -- one of the standard layout, or one whose layout is built in (`padKnownLayouts`) -- is
 * untouched by the one-time wizard: a "declined" record stored under its own key changes nothing the screen draws, the
 * legend says, the rows offered, or what its reader (`ControllerInput`, what the match reads) gives.
 */
describe('LATER 2019: a recognised pad is unchanged', () => {
  const GAMESIR = 'GameSir-G7 HE Controller for Xbox (Vendor: 3537 Product: 1082)';
  const gamesir = (): Pad => ({ ...pad(GAMESIR, ''), axes: Array.from({ length: 10 }, () => 0), buttons: Array.from({ length: 15 }, () => ({ pressed: false, touched: false, value: 0 })) });
  for (const [name, make] of [['a standard pad', () => pad()], ['a pad with a built-in layout', gamesir]] as const) {
    it(`${name}: the screen, the legend, the rows and the reader's view are the same with a declined record stored`, () => {
      const p = make();
      const look = (): { html: string; said: [string, string][]; rows: number; view: string } => {
        const { ctl } = boot({ withPad: p });
        openScreen(ctl);
        hold(p, 0); ctl.remapFrame(t += 16);
        const html = document.querySelector('#stage section')!.outerHTML;
        const out = { html, said: said(ctl), rows: rows().length, view: '' };
        const input = new ControllerInput();
        input.waitForRest = false;
        out.view = JSON.stringify(input.poll({ getGamepads: () => [p] }));
        hold(p);
        page!.dispose(); page = null;
        return out;
      };
      const before = look();
      localStorage.setItem(teachDeclinedKey(p), '1');
      // LATER 2019 half 2: a draft stored under the pad's key changes nothing for a recognised pad either.
      localStorage.setItem(teachDraftKey(p), JSON.stringify({ version: 1, buttons: [{ button: 5 }, ...Array.from({ length: 16 }, () => null)], axes: [null, null, null, null] }));
      const after = look();
      expect(after).toEqual(before);
      expect(before.html).not.toContain('Teach this controller');
      expect(before.html).not.toContain('data-extra="stick:');
      expect(before.html).not.toContain('data-draft-missing');
    });
  }
});
