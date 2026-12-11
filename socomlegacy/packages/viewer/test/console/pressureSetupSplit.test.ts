// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { remapAdapter } from '../../src/console/adapters/remap';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { REMAP_ROW, remapExtras, remapOwnRows, type Adapters } from '../../src/console/state';
import {
  PRESSURE_SPLIT_LABEL, PRESSURE_SPLIT_PS2_MARK, PRESSURE_SPLIT_RESET, pressureSetupHtml, type PressureSetupEnv,
} from '../../src/console/render/pressureSetup';
import { pressurePad } from '../../src/pressurePad';
import { PadBinding } from '../../src/padBinding';
import { pressureDetector } from '../../src/pressureDetect';
import { controllerStanceSplit, setControllerStanceMode, setControllerStanceSplit } from '../../src/startupSettings';
import type { PadLike } from '../../src/gamepad';
import { mountShell } from './shell';

/**
 * OT.R177 (the owner, 2026-11-29 ~23:00Z: "Allow the pressure sens to be adjusted in this UI, as in how much of a tap can
 * read as a crouch (keep the original line as how it worked on ps2 as a ref)"; a labelled departure, a browser
 * adaptation): the Test step's crouch / prone split -- a slider of 5% stops (the d-pad's Left / Right on the step, a click
 * on a stop), the player's line and a FIXED "PS2: 30%" mark on the Triangle meter, the last press's readout by the
 * player's split, and "Reset to PS2 (30%)".
 */
const DS3 = 'Sony PLAYSTATION(R)3 Controller (STANDARD GAMEPAD Vendor: 054c Product: 0268)';
const TEST_ROW = 6;
const base: PressureSetupEnv = {
  hid: true, windows: true, padIds: [DS3], status: 'pressure', mode: 'sxs', triangle: 0, r1: 0, stance: 'separate', diag: '',
  split: 0.3, lastPress: null,
};
const dom = (html: string): HTMLElement => { const d = document.createElement('div'); d.innerHTML = html; return d; };

describe('the Test step\'s split (drawn)', () => {
  it('a slider of 5% stops, 5-95, at the player\'s split', () => {
    const d = dom(pressureSetupHtml({ ...base, split: 0.45 }, TEST_ROW));
    const slider = d.querySelector<HTMLElement>('.cx-pss__detail [role="slider"]')!;
    expect(slider.getAttribute('aria-label')).toBe(PRESSURE_SPLIT_LABEL);
    expect(PRESSURE_SPLIT_LABEL).toBe('Crouch / prone split');
    expect(slider.getAttribute('aria-valuenow')).toBe('45');
    expect([slider.getAttribute('aria-valuemin'), slider.getAttribute('aria-valuemax')]).toEqual(['5', '95']);
    const stops = [...slider.querySelectorAll<HTMLElement>('[data-act="pssplit"]')].map((b) => b.dataset.v);
    expect(stops).toEqual(Array.from({ length: 19 }, (_, i) => String(5 + 5 * i)));
  });
  it('the Triangle meter: the player\'s line at the split, and the PS2 mark fixed at 30% whatever the split', () => {
    for (const split of [0.3, 0.6, 0.1]) {
      const meter = dom(pressureSetupHtml({ ...base, split }, TEST_ROW)).querySelector<HTMLElement>('[role="meter"][aria-label="Triangle pressure"]')!;
      expect(meter.querySelector('.cx-pss__mark.is-firm')!.getAttribute('style')).toContain(`left:${Math.round(split * 100)}%`);
      const ps2 = meter.querySelector<HTMLElement>('.cx-pss__mark.is-ps2')!;
      expect(ps2.getAttribute('style')).toContain('left:30%');
      expect(ps2.textContent).toBe(PRESSURE_SPLIT_PS2_MARK);
    }
    expect(PRESSURE_SPLIT_PS2_MARK).toBe('PS2: 30%');
  });
  it('the last press, by the player\'s split', () => {
    expect(dom(pressureSetupHtml({ ...base, lastPress: 'light' }, TEST_ROW)).textContent).toContain('Last press: Crouch (light)');
    expect(dom(pressureSetupHtml({ ...base, lastPress: 'full' }, TEST_ROW)).textContent).toContain('Last press: Prone (firm)');
    expect(dom(pressureSetupHtml(base, TEST_ROW)).textContent).toContain('Last press: none yet');
  });
  it('the reset action, named for the PS2 value', () => {
    const b = dom(pressureSetupHtml({ ...base, split: 0.5 }, TEST_ROW)).querySelector('[data-act="pssreset"]');
    expect(b?.textContent).toBe(PRESSURE_SPLIT_RESET);
    expect(PRESSURE_SPLIT_RESET).toBe('Reset to PS2 (30%)');
  });
});

/* ---------- on the console ---------- */
let page: ConsolePage | null = null;
let pads: ReturnType<typeof pad>[] = [];
let t = 10_000;
const realRaf = window.requestAnimationFrame;
const pad = (id: string) => ({ index: 0, id, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) });
beforeEach(() => {
  localStorage.clear(); pressureDetector.clear(); mountShell(document); pads = []; t = 10_000;
  window.requestAnimationFrame = (() => 1) as typeof window.requestAnimationFrame;
  Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
});
afterEach(async () => {
  page?.dispose(); page = null; window.requestAnimationFrame = realRaf; vi.restoreAllMocks();
  await pressurePad.disconnect(); localStorage.clear();
});
function openTest() {
  pads = [pad(DS3)];
  setControllerStanceMode('separate');
  const remap = remapAdapter(() => new PadBinding({ pads: { getGamepads: () => pads }, now: () => t, holdMs: 0 }));
  page = bootConsole(document, window, { ...sampleAdapters(), remap } as Adapters, { keymap: true });
  const ctl = page.ctl;
  ctl.doAct('opt:controller');
  ctl.S.opt.row = ctl.A.options.categories()[ctl.S.opt.cat]!.rows.findIndex((r) => r.id === REMAP_ROW);
  ctl.press('cross');
  ctl.S.rm.row = remapOwnRows('separate') + remapExtras(ctl.A.remap!.current()!).indexOf('pressureSetup');
  page.render();
  ctl.press('cross');
  ctl.S.ps.row = TEST_ROW; page.render();
  return ctl;
}
const value = (): string | null => document.querySelector('#stage .cx-pss__detail [role="slider"]')?.getAttribute('aria-valuenow') ?? null;

describe('the split on the console', () => {
  it('Right and Left on the Test step move it 5% at a time, saved; it stops at the bounds', () => {
    const ctl = openTest();
    expect(value()).toBe('30');
    ctl.press('right');
    expect(controllerStanceSplit()).toBe(0.35);
    expect(value()).toBe('35');
    ctl.press('left'); ctl.press('left');
    expect(controllerStanceSplit()).toBe(0.25);
    for (let i = 0; i < 30; i++) ctl.press('left');
    expect(controllerStanceSplit()).toBe(0.05);
    for (let i = 0; i < 30; i++) ctl.press('right');
    expect(controllerStanceSplit()).toBe(0.95);
  });
  it('Left / Right on another step move nothing', () => {
    const ctl = openTest();
    ctl.S.ps.row = 4; page!.render();
    ctl.press('right');
    expect(controllerStanceSplit()).toBe(0.3);
  });
  it('a click on a stop sets it; the reset (a click, or Square on the step) restores 30%', () => {
    const ctl = openTest();
    document.querySelector<HTMLElement>('#stage [data-act="pssplit"][data-v="60"]')!.click();
    expect(controllerStanceSplit()).toBe(0.6);
    expect(value()).toBe('60');
    document.querySelector<HTMLElement>('#stage [data-act="pssreset"]')!.click();
    expect(controllerStanceSplit()).toBe(0.3);
    setControllerStanceSplit(0.8); page!.render();
    ctl.press('square');
    expect(controllerStanceSplit()).toBe(0.3);
  });
  it('the legend names the step\'s keys', () => {
    openTest();
    const legend = document.querySelector('#legend')!.textContent!;
    expect(legend).toContain('Split');
    expect(legend).toContain('Reset to PS2');
  });
  it('the readout follows the player\'s split: the same light press reads Prone once the split is under it', () => {
    vi.spyOn(pressurePad, 'status').mockReturnValue('pressure');
    vi.spyOn(pressurePad, 'mode').mockReturnValue('sxs');
    let tri = 0;
    const frame = (): PadLike => ({ id: 'x', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 3 && tri > 0, value: i === 3 ? tri : 0 })) });
    vi.spyOn(pressurePad, 'peek').mockImplementation(() => frame());
    const ctl = openTest();
    const pressAt = (peak: number): void => { for (const v of [0, 0, peak / 2, peak, peak / 2, 0, 0]) { tri = v; ctl.remapFrame(t += 34); } };
    pressAt(0.2);
    expect(document.querySelector('#stage .cx-pss__detail')!.textContent).toContain('Last press: Crouch (light)');
    setControllerStanceSplit(0.15);
    pressAt(0.2);
    expect(document.querySelector('#stage .cx-pss__detail')!.textContent).toContain('Last press: Prone (firm)');
  });
});

describe('review F4: opening the screen again forgets the last press', () => {
  it('a press read, Back, open again: none yet', () => {
    vi.spyOn(pressurePad, 'status').mockReturnValue('pressure');
    vi.spyOn(pressurePad, 'mode').mockReturnValue('sxs');
    let tri = 0;
    vi.spyOn(pressurePad, 'peek').mockImplementation(() => ({ id: 'x', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 3 && tri > 0, value: i === 3 ? tri : 0 })) }));
    const ctl = openTest();
    for (const v of [0, 0, 0.1, 0.2, 0.1, 0, 0]) { tri = v; ctl.remapFrame(t += 34); }
    expect(document.querySelector('#stage .cx-pss__detail')!.textContent).toContain('Last press: Crouch (light)');
    ctl.press('circle');
    ctl.press('cross');   // the Pressure controller row again
    ctl.S.ps.row = TEST_ROW; page!.render();
    expect(document.querySelector('#stage .cx-pss__detail')!.textContent).toContain('Last press: none yet');
  });
});

/**
 * seat-merge's grant (input.ts, slideTo's drag routing only): the split's track drags through the console's one slider
 * drag (`../console/input` `slideTo`), snapping to the stop under the pointer within STANCE_SPLIT_BOUNDS_ADAPTATION.
 */
describe('the split drags with the mouse or a touch', () => {
  const TRACK = { left: 100, width: 190 };   // 19 stops of 10 px
  const ev = (type: string, x: number, id = 1): Event => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0 });
    Object.defineProperties(e, { pointerId: { value: id }, pointerType: { value: 'mouse' } });
    return e;
  };
  const track = (): HTMLElement => document.querySelector<HTMLElement>('#stage .cx-pss__split-track')!;
  const mockTrack = (): void => {
    const real = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.isConnected && this.classList.contains('cx-pss__split-track')
        ? { left: TRACK.left, right: TRACK.left + TRACK.width, top: 0, bottom: 20, width: TRACK.width, height: 20, x: TRACK.left, y: 0, toJSON() {} } as DOMRect
        : real.call(this);
    });
  };
  it('a press and a drag on the track set the split to the stop under the pointer, every move', () => {
    mockTrack();
    openTest();
    track().dispatchEvent(ev('pointerdown', 100 + 10 * 10 + 4));   // stop 11: 55%
    expect(controllerStanceSplit()).toBe(0.55);
    document.dispatchEvent(ev('pointermove', 100 + 2 * 10 + 6));   // stop 3: 15%
    expect(controllerStanceSplit()).toBe(0.15);
    document.dispatchEvent(ev('pointermove', 500));                // past the end: the last stop, 95%
    expect(controllerStanceSplit()).toBe(0.95);
    document.dispatchEvent(ev('pointermove', 0));                  // before it: the first, 5%
    expect(controllerStanceSplit()).toBe(0.05);
    document.dispatchEvent(ev('pointerup', 0));
    document.dispatchEvent(ev('pointermove', 100 + 9 * 10 + 5));   // released: no longer dragged
    expect(controllerStanceSplit()).toBe(0.05);
  });
});

describe('codex F2: Reset to PS2 by the keyboard and the pad', () => {
  for (const key of ['Enter', ' ']) {
    it(`${key === ' ' ? 'Space' : 'Enter'} on the focused Reset button resets the split to 30%`, () => {
      openTest();
      setControllerStanceSplit(0.5); page!.render();
      const b = document.querySelector<HTMLElement>('#stage [data-act="pssreset"]')!;
      b.focus();
      b.dispatchEvent(new KeyboardEvent('keydown', { key, code: key === ' ' ? 'Space' : 'Enter', bubbles: true, cancelable: true }));
      expect(controllerStanceSplit()).toBe(0.3);
    });
  }
  it('the pad\'s Cross on the Test step resets it too, and the legend says so', () => {
    const ctl = openTest();
    setControllerStanceSplit(0.7); page!.render();
    // review round 2 (2): the prompt is Cross's (its key), not only the words
    const label = [...document.querySelectorAll<HTMLElement>('#legend .cx-label')].find((l) => l.textContent === 'Reset to PS2');
    const prompt = label?.closest<HTMLElement>('[data-b]');
    expect(prompt?.dataset.b).toBe('cross');                    // the press it acts on (the prompt's `act`)
    // LATER 1897: and the glyph it DRAWS is Cross (the prompt's `k`, `../../src/console/icons` `btn` -> data-menu-glyph) --
    // a Square glyph acting on Cross would pass the line above alone
    expect(prompt?.querySelector<HTMLElement>('[data-menu-glyph]')?.dataset.menuGlyph).toBe('cross');
    ctl.press('cross');
    expect(controllerStanceSplit()).toBe(0.3);
  });
});
