// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { remapAdapter } from '../../src/console/adapters/remap';
import { prompts } from '../../src/console/render/legend';
import { FEATURE_ABOUT, FEATURE_NOTE, SLOT_ABOUT, REMAP_COLUMN_WORDS, REMAP_FEATURES_GROUP, UNBIND_HOLD_MS_ADAPTATION, remapActionRow } from '../../src/console/render/remap';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { REMAP_ROW, type Adapters } from '../../src/console/state';
import { PadBinding } from '../../src/padBinding';
import { PAGE_FEATURES } from '../../src/padExtras';
import { SETUP_KEY } from '../../src/startupSettings';
import { mountShell } from './shell';

/**
 * BIND-COLUMN (product track; a browser adaptation, OT.R28, OT.R169; the owner, 2026-11-29: "get rid of our old extra
 * binds ui and turn it into a new second column in the button mapping UI ... Allow keyboard binds to all buttons now as
 * well. add a new feature to unbind an item by clicking on the row and unholding escape"): Button mapping keeps its name;
 * each action row has two slots (Primary, Second) chosen with Left / Right; Cross listens for the slot (a pad button, a
 * held combo in Second, or a key); the "Page features" group has the same two slots; Escape or Circle held on a slot
 * about 1 s clears it, a tap is Back. h59U9CLb's Extra binds rows are gone, its stored extras migrated (one toast).
 */
const pad = () => ({
  index: 0, id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', connected: true, mapping: 'standard', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })),
});
type Pad = ReturnType<typeof pad>;
const extrasKey = (p: Pad): string => `${SETUP_KEY}.pad.extras.${JSON.stringify([p.id, p.mapping, p.buttons.length, p.axes.length])}`;
const SQUARE = 2, CIRCLE = 1, R1 = 5, L1 = 4;
const ACTIONS = ['Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Select', 'Start', 'L3', 'R3', 'Up', 'Down', 'Left', 'Right'];
const FEATURES = PAGE_FEATURES.map((f) => f.name);

let page: ConsolePage | null = null;
let pads: Pad[] = [];
let t = 10_000;
const realRaf = window.requestAnimationFrame;
const realCaf = window.cancelAnimationFrame;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  mountShell(document);
  pads = [];
  t = 10_000;
  window.requestAnimationFrame = (() => 1) as typeof window.requestAnimationFrame;
  window.cancelAnimationFrame = (() => undefined) as typeof window.cancelAnimationFrame;
  Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
});
afterEach(() => {
  page?.dispose(); page = null;
  window.requestAnimationFrame = realRaf;
  window.cancelAnimationFrame = realCaf;
  localStorage.clear();
  vi.useRealTimers();
});

function openMapping(o: { withPad?: boolean; before?: (p: Pad) => void } = {}) {
  const p = pad();
  o.before?.(p);
  pads = o.withPad === false ? [] : [p];
  const remap = remapAdapter(() => new PadBinding({ pads: { getGamepads: () => pads }, now: () => t, holdMs: 0 }));
  page = bootConsole(document, window, { ...sampleAdapters(), remap } as Adapters, { keymap: true });
  const ctl = page.ctl;
  ctl.doAct('opt:controller');
  ctl.S.opt.row = ctl.A.options.categories()[ctl.S.opt.cat]!.rows.findIndex((r) => r.id === REMAP_ROW);
  ctl.press('cross');
  ctl.remapFrame(t += 16);
  return { ctl, p };
}
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#stage [data-act="remaprow"]')];
const titles = (): string[] => rows().map((r) => r.querySelector('.cx-item__title, .cx-roller__label')!.textContent!);
const rowAt = (title: string): number => titles().indexOf(title);
/** A row's two slots' words (their labels: a face button is drawn as its glyph). */
const slots = (i: number): string[] => [...rows()[i]!.querySelectorAll<HTMLElement>('.cx-remap__slot')].map((x) => x.getAttribute('aria-label')!.replace(/^[^:]+: /, ''));
const said = (ctl: ConsolePage['ctl']): [string, string][] => prompts(ctl.S, ctl.A).map((x) => [x.k, x.label]);
const hold = (ctl: ConsolePage['ctl'], p: Pad, ...down: number[]): void => {
  p.buttons.forEach((b, i) => { b.pressed = down.includes(i); b.value = b.pressed ? 1 : 0; });
  ctl.remapFrame(t += 16);
};
const key = (type: 'keydown' | 'keyup', code: string, k = code): void => {
  document.dispatchEvent(new KeyboardEvent(type, { code, key: k, bubbles: true, cancelable: true }));
  page?.render();
};
const stored = (p: Pad): { version: number; second: unknown[]; primaryKeys: unknown[] } | null => JSON.parse(localStorage.getItem(extrasKey(p)) ?? 'null');

describe('BIND-COLUMN: the screen, Button mapping still', () => {
  it('two slots on every action row; the Page features group; no Extra binds rows', () => {
    const { ctl } = openMapping();
    expect(document.querySelector('#stage .cx-remap')?.getAttribute('aria-label')).toBe('Button mapping');
    expect(titles()).toEqual(['Stance mode', 'Left stick dead zone (this browser)', 'Right stick dead zone (this browser)', ...ACTIONS,   // LATER 1962: a row per stick
      ...FEATURES, 'Pressure controller', 'Finish']);
    expect(titles()).not.toContain('Extra binds');
    expect(document.querySelector('#stage .cx-remap__cols')?.textContent).toBe(REMAP_COLUMN_WORDS.join(''));
    expect(document.querySelector('#stage .cx-remap__group')?.textContent).toBe(REMAP_FEATURES_GROUP);
    expect(slots(remapActionRow() + R1)).toEqual(['R1', 'None']);
    expect(slots(rowAt('Streamer mode'))).toEqual(['Ctrl+Shift+S', 'None']);
    ctl.S.rm.row = remapActionRow() + R1; page!.render();
    expect(said(ctl)).toEqual([['dpad-h', 'Slot'], ['cross', 'Change'], ['circle', 'Back · hold to clear'], ['triangle', 'Restore defaults']]);
  });
  it('Right chooses the second slot; Cross listens; a button held fills it, said; the primary is unchanged', () => {
    const { ctl, p } = openMapping();
    ctl.S.rm.row = remapActionRow() + R1; page!.render();
    ctl.press('right');
    expect(ctl.S.rm.col).toBe(1);
    expect(rows()[ctl.S.rm.row]!.querySelector('.cx-remap__slot--second')!.classList.contains('is-chosen')).toBe(true);
    ctl.press('cross');
    hold(ctl, p);
    hold(ctl, p, SQUARE);
    hold(ctl, p);
    expect(slots(remapActionRow() + R1)).toEqual(['R1', 'Square']);
    expect(ctl.S.toast).toBe('R1 (second) now uses Square.');
    expect(stored(p)?.second[R1]).toEqual({ kind: 'button', button: SQUARE });
  });
  it('a key: the first pressed takes the slot (the primary\'s too, in place of its pad button)', () => {
    const { ctl } = openMapping();
    ctl.S.rm.row = remapActionRow() + L1; ctl.S.rm.col = 0; page!.render();
    ctl.press('cross');
    key('keydown', 'KeyQ', 'q');
    expect(slots(remapActionRow() + L1)).toEqual(['Key Q', 'None']);
    expect(ctl.S.toast).toBe('L1 now uses Key Q.');
  });
  it('a slot\'s click focuses its row and slot and listens', () => {
    const { ctl } = openMapping();
    const row = remapActionRow() + R1;
    rows()[row]!.querySelector<HTMLElement>('.cx-remap__slot--second')!.click();
    expect([ctl.S.rm.row, ctl.S.rm.col]).toEqual([row, 1]);
    expect(page!.ctl.A.remap!.current()!.listening()).toBe(R1);
  });
});

describe('BIND-COLUMN: Escape or Circle held on a slot clears it; a tap is Back', () => {
  function withSecond() {
    const r = openMapping();
    r.ctl.S.rm.row = remapActionRow() + R1; r.ctl.S.rm.col = 1; page!.render();
    r.ctl.press('cross');
    key('keydown', 'KeyF', 'f');
    return r;
  }
  it('Escape held the hold\'s time clears the chosen slot, said; the screen stays', () => {
    const { ctl } = withSecond();
    expect(slots(remapActionRow() + R1)).toEqual(['R1', 'Key F']);
    key('keydown', 'Escape');
    expect(ctl.S.screen).toBe('remap');
    ctl.remapFrame(t += UNBIND_HOLD_MS_ADAPTATION / 2);
    expect(rows()[ctl.S.rm.row]!.querySelector('.cx-remap__unbind')).not.toBeNull();   // the hold's bar
    ctl.remapFrame(t += UNBIND_HOLD_MS_ADAPTATION);
    expect(slots(remapActionRow() + R1)).toEqual(['R1', 'None']);
    expect(ctl.S.toast).toBe('R1 (second) cleared.');
    key('keyup', 'Escape');
    ctl.remapFrame(t += 16);
    expect(ctl.S.screen).toBe('remap');
  });
  it('Escape let go sooner is Back, as before', () => {
    const { ctl } = withSecond();
    key('keydown', 'Escape');
    ctl.remapFrame(t += 100);
    key('keyup', 'Escape');
    ctl.remapFrame(t += 16);
    expect(ctl.S.screen).toBe('options');
  });
  it('the pad\'s Circle held does the same; a menu button\'s primary is refused in today\'s words', () => {
    const { ctl, p } = openMapping();
    ctl.S.rm.row = remapActionRow() + 0; ctl.S.rm.col = 0; page!.render();     // Cross's primary
    hold(ctl, p, CIRCLE);
    ctl.press('circle');
    hold(ctl, p, CIRCLE);
    t += UNBIND_HOLD_MS_ADAPTATION;
    hold(ctl, p, CIRCLE);
    expect(ctl.S.legendError).toBe('Cross must stay bound: the menus need it.');
    expect(slots(remapActionRow())[0]).toBe('Cross');
    ctl.S.rm.row = remapActionRow() + R1; ctl.S.rm.col = 0; page!.render();
    hold(ctl, p);
    hold(ctl, p, CIRCLE);
    ctl.press('circle');
    t += UNBIND_HOLD_MS_ADAPTATION;
    hold(ctl, p, CIRCLE);
    expect(slots(remapActionRow() + R1)[0]).toBe('Unbound');
    expect(ctl.S.toast).toBe('R1 unbound.');
  });
  it('a press with nothing held (the prompt\'s click) is Back at once', () => {
    const { ctl } = openMapping();
    ctl.press('circle');
    expect(ctl.S.screen).toBe('options');
  });
});

describe('BIND-COLUMN: the page features\' rows and the migration\'s toast', () => {
  it('a feature\'s slot takes a key with its modifiers; its aside says it is a browser adaptation', () => {
    const { ctl } = openMapping();
    ctl.S.rm.row = rowAt('Microphone in game'); ctl.S.rm.col = 0; page!.render();
    expect(document.querySelector('#stage .cx-aside')?.textContent).toMatch(/browser adaptation/i);
    ctl.press('cross');
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', key: 'm', ctrlKey: true, bubbles: true, cancelable: true }));
    page!.render();
    expect(slots(rowAt('Microphone in game'))).toEqual(['Ctrl+M', 'None']);
  });
  it('a feature\'s row works with no controller (a key needs none)', () => {
    const { ctl } = openMapping({ withPad: false });
    ctl.S.rm.row = rowAt('Range readout'); ctl.S.rm.col = 1; page!.render();
    ctl.press('cross');
    key('keydown', 'KeyR', 'r');
    expect(slots(rowAt('Range readout'))).toEqual(['Unbound', 'Key R']);
  });
  it('today\'s extras are migrated into the second column, and what was not carried is said once', () => {
    const { ctl } = openMapping({ before: (p) => {
      localStorage.setItem(extrasKey(p), JSON.stringify({ version: 1, doubles: [{ button: SQUARE, action: 'fire' }, { button: 17, action: 'crouch' }], combos: [] }));
    } });
    ctl.remapFrame(t += 16);
    expect(slots(remapActionRow() + R1)).toEqual(['R1', 'Square']);
    expect(ctl.S.toast).toMatch(/not carried/i);
    expect(ctl.S.toast).toMatch(/Crouch/);
  });
});

describe('BIND-COLUMN review fold: the conflict\'s words for a slot (N2), and the hold spent once it clears (N3)', () => {
  it('N2: a key L1\'s primary holds, pressed for R1\'s second (which holds Square): Swap is not offered in the words, and no "null"', () => {
    const { ctl, p } = openMapping();
    ctl.S.rm.row = remapActionRow() + L1; ctl.S.rm.col = 0; page!.render();
    ctl.press('cross');
    key('keydown', 'KeyF', 'f');
    ctl.S.rm.row = remapActionRow() + R1; ctl.S.rm.col = 1; page!.render();
    ctl.press('cross');
    hold(ctl, p); hold(ctl, p, SQUARE); hold(ctl, p);
    expect(slots(remapActionRow() + R1)).toEqual(['R1', 'Square']);
    ctl.press('cross');                                     // R1's second listened for again, now with the key L1 holds
    key('keydown', 'KeyF', 'f');
    hold(ctl, p);
    expect(ctl.S.confirmKind).toBe('conflict');
    const dialog = document.querySelector('[data-key="confirm-conflict"]')!;
    expect(dialog.textContent).toContain('Key F is already used for L1');
    expect(dialog.textContent).not.toMatch(/Swap them/);
    expect(dialog.innerHTML).not.toMatch(/null/);
  });
  it('N3: Escape held past the clear, then its autorepeat: the hold is spent, and the release does not go Back', () => {
    const { ctl } = openMapping();
    ctl.S.rm.row = remapActionRow() + R1; ctl.S.rm.col = 1; page!.render();
    ctl.press('cross');
    key('keydown', 'KeyF', 'f');
    key('keydown', 'Escape');
    ctl.remapFrame(t += UNBIND_HOLD_MS_ADAPTATION + 50);
    expect(slots(remapActionRow() + R1)).toEqual(['R1', 'None']);
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', repeat: true, bubbles: true, cancelable: true }));
    ctl.remapFrame(t += 16);
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', repeat: true, bubbles: true, cancelable: true }));
    ctl.remapFrame(t += 100);
    key('keyup', 'Escape');                                 // let go soon after a repeat: no Back
    ctl.remapFrame(t += 16);
    expect(ctl.S.screen).toBe('remap');
    key('keydown', 'Escape');                               // a fresh press after the release: Back again on a tap
    key('keyup', 'Escape');
    ctl.remapFrame(t += 16);
    expect(ctl.S.screen).toBe('options');
  });
});

/**
 * LATER 2020 (MISSION OT.R192): a letter, a digit, a symbol or Space no longer types in an online round unless the chat
 * line was opened by its page bind, so BIND-COLUMN R1's "works offline only" warning (and the features' note's words of
 * it) no longer holds and is gone; the four new rows show their defaults and their words.
 */
describe('LATER 2020: no typing-key warning; the four new page rows', () => {
  const aside = (): string => document.querySelector('#stage .cx-aside')?.textContent ?? '';
  it('a letter, a digit, Minus or Numpad 5 in a slot: no "offline only" on the aside; the features\' note says nothing of typing in chat', () => {
    const { ctl } = openMapping();
    for (const [row, code] of [[R1, 'KeyF'], [L1, 'Digit4'], [R1, 'Minus'], [L1, 'Numpad5']] as const) {
      ctl.S.rm.row = remapActionRow() + row; ctl.S.rm.col = 1; page!.render();
      ctl.press('cross');
      key('keydown', code, code);
      key('keyup', code, code);
      expect(aside(), code).not.toMatch(/offline only/);
      expect(document.querySelector('#stage [data-typing-key]'), code).toBeNull();
    }
    ctl.S.rm.row = rowAt('Microphone in game'); page!.render();
    expect(aside()).not.toMatch(/type in chat instead|offline only/);
    expect(aside()).toMatch(/browser adaptation/i);
  });
  it('BXR-2: Open start menu defaults to Escape, can be changed and can capture Escape again', () => {
    const { ctl } = openMapping({ withPad: false });
    const row = rowAt('Open start menu');
    ctl.S.rm.row = row; ctl.S.rm.col = 0; page!.render();
    expect(slots(row)).toEqual(['Escape', 'None']);
    expect(aside()).toContain(FEATURE_ABOUT.startMenu);
    ctl.press('cross');
    key('keydown', 'KeyP', 'p');
    key('keyup', 'KeyP', 'p');
    expect(slots(row)).toEqual(['Key P', 'None']);
    ctl.press('cross');
    key('keydown', 'Escape');
    key('keyup', 'Escape');
    expect(slots(row)).toEqual(['Escape', 'None']);
    expect(ctl.S.screen).toBe('remap');
  });
  it('Show scoreboard, Open text chat, Open team chat, Damage report: their defaults in the primary slot, their words on the aside', () => {
    const { ctl } = openMapping({ withPad: false });
    expect(slots(rowAt('Show scoreboard'))).toEqual(['Tab', 'None']);
    expect(slots(rowAt('Open text chat'))).toEqual(['Enter', 'None']);
    expect(slots(rowAt('Open team chat'))).toEqual(['Slash', 'None']);
    expect(slots(rowAt('Damage report'))).toEqual(['Key D', 'None']);
    for (const [title, id] of [['Show scoreboard', 'scoreboard'], ['Open text chat', 'chatAll'], ['Open team chat', 'chatTeam'], ['Damage report', 'damageReport']] as const) {
      ctl.S.rm.row = rowAt(title); page!.render();
      expect(aside(), title).toContain(FEATURE_ABOUT[id]);
    }
  });
  // The fresh review of e8dcf57e84, SF-3: those four rows take a keyboard key only -- their aside never says a controller
  // button binds or works there; the other feature rows' aside keeps the controller words.
  it('the four key-read rows\' aside says keyboard keys, not a controller button; Microphone in game keeps its words', () => {
    const { ctl } = openMapping({ withPad: false });
    for (const title of ['Show scoreboard', 'Open text chat', 'Open team chat', 'Damage report']) {
      ctl.S.rm.row = rowAt(title); page!.render();
      expect(aside(), title).toMatch(/keyboard key/i);
      expect(aside(), title).not.toContain(SLOT_ABOUT);
      expect(aside(), title).not.toContain(FEATURE_NOTE);
      expect(aside(), title).not.toMatch(/controller button works/);
    }
    ctl.S.rm.row = rowAt('Microphone in game'); page!.render();
    expect(aside()).toContain(SLOT_ABOUT);
    expect(aside()).toContain(FEATURE_NOTE);
  });
});

