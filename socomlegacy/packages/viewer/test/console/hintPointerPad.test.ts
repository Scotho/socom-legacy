// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { MODS_CHOOSER_POINTER_WORDS } from '../../src/console/grammar';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, MODS_DROP_ROW, homeItems, type ModsAdapter, type ModsView } from '../../src/console/state';
import { OSK_HOLD_MS_ADAPTATION } from '../../src/console/input';
import { mountShell } from './shell';

/**
 * LUI-16, the box render at b030d8f860 (844x390, a pad player): a pointer click on the hint bar Close did nothing, while
 * the pad Circle closed the viewer. At the phone rule and the short landscape the hint bar is drawn for the pad only
 * (`src/console/console.css` `.cx-prompts`, `[data-input="pad"]`; shared/ds `components.css` the same at 760 px), and the
 * capture `pointerdown` (`src/console/input.ts`) turned the page to the pointer AT THE PRESS: the hint vanished under the
 * pointer, the release landed on another element, the click on their common parent named no act. A wide window keeps the
 * hints for a pointer, so the click worked at 1280. Now a press on a shown hint keeps the mode for that press, so its
 * click does what the button does at every size; a press anywhere else turns the page to the pointer as before. jsdom
 * draws no CSS: the mode is what decides whether the hint stays drawn, and that is what is held here. A browser
 * adaptation, nothing of the game.
 */
let page: ConsolePage | null = null;
beforeEach(() => { vi.useFakeTimers(); mountShell(document); page = bootConsole(document, window, sampleAdapters(), { keymap: true }); });
afterEach(() => { page?.dispose(); page = null; vi.useRealTimers(); });
const ctl = () => page!.ctl;
const down = (el: Element): void => { el.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true })); };

describe("LUI-16: a pointer press on a shown hint keeps the pad mode, so the hint takes its own click", () => {
  it("in pad mode a press on the Circle hint keeps the mode; its click is the Circle press", () => {
    ctl().S.input = 'pad';
    document.documentElement.dataset.input = 'pad';
    ctl().openSignIn();
    ctl().render();
    const hint = document.querySelector<HTMLElement>('#legend .cx-prompts [data-act="press"][data-b="circle"]');
    expect(hint, "the Circle hint drawn").not.toBeNull();
    down(hint!);
    expect(document.documentElement.dataset.input).toBe('pad');
    expect(ctl().S.input).toBe('pad');
    const still = document.querySelector<HTMLElement>('#legend .cx-prompts [data-act="press"][data-b="circle"]')!;
    still.click();
    expect(document.documentElement.dataset.press).toBe('circle');
  });

  it("a press anywhere else still turns the page to the pointer", () => {
    ctl().S.input = 'pad';
    document.documentElement.dataset.input = 'pad';
    ctl().render();
    down(document.querySelector('#stage') ?? document.body);
    expect(document.documentElement.dataset.input).toBe('pointer');
    expect(ctl().S.input).toBe('pointer');
  });
});

/**
 * The review of 8872231664 (its fix-before-landing): with the mode kept at the press, the click that follows ran as a pad
 * press, and every act that needs a real user activation (a file chooser, a new tab: `grammar.ts` `gesture()`) refused it
 * with its use-the-pointer words. The click on a hint the pointer pressed IS a user activation: it runs with `keyGesture`
 * set and cleared around it, as a key press does (`input.ts` `onKey`). Only that click: a pad press, and a click no
 * pointer press on the hint began (a script's), stay refused.
 */
function modsAdapter(): ModsAdapter & { calls: string[] } {
  const calls: string[] = [];
  const v: ModsView = { ready: true, busy: null, message: null, storePage: null, texture: null,
    textures: [{ id: null, label: 'Original' }], rows: [] };
  return { calls, open: () => { calls.push('open'); }, view: () => v, choose: () => { calls.push('choose'); }, drop: () => { calls.push('drop'); },
    toggle: () => {}, remove: () => {}, move: () => {}, setTexture: () => {} };
}
describe("LUI-16, the review of 8872231664: a pointer click on a hint is a user gesture; a pad press is not", () => {
  let m: ReturnType<typeof modsAdapter>;
  const openModsDropRow = (): void => {
    page?.dispose();
    m = modsAdapter();
    page = bootConsole(document, window, { ...sampleAdapters(), mods: m }, { keymap: true });
    const S = ctl().S;
    S.cat = CATS.findIndex((x) => x.id === 'experiments');
    S.item[S.cat] = homeItems('experiments', S, ctl().A).findIndex((x) => x.act === 'mods');
    ctl().press('cross');
    expect(S.screen).toBe('mods');
    S.md.row = MODS_DROP_ROW;
    S.input = 'pad';
    document.documentElement.dataset.input = 'pad';
    S.legendError = '';
    ctl().render();
  };
  const crossHint = (): HTMLElement => {
    const h = document.querySelector<HTMLElement>('#legend .cx-prompts [data-act="press"][data-b="cross"]');
    expect(h, "the Cross hint drawn on the drop row").not.toBeNull();
    return h!;
  };

  it("pad mode, the drop row: a pointer press and click on the Cross hint opens the chooser, the mode kept", () => {
    openModsDropRow();
    const hint = crossHint();
    down(hint);
    hint.click();
    expect(m.calls).toContain('choose');
    expect(ctl().S.legendError).not.toBe(MODS_CHOOSER_POINTER_WORDS);
    expect(document.documentElement.dataset.input).toBe('pad');
    expect(ctl().keyGesture).toBe(false);                                        // cleared after the click
  });

  it("pad mode, the drop row: the pad Cross is still refused with the use-the-pointer words", () => {
    openModsDropRow();
    ctl().padPress('cross');
    expect(m.calls).not.toContain('choose');
    expect(ctl().S.legendError).toBe(MODS_CHOOSER_POINTER_WORDS);
  });

  it("pad mode, the drop row: a click on the hint no pointer press began is refused too, and leaves nothing behind", () => {
    openModsDropRow();
    crossHint().click();
    expect(m.calls).not.toContain('choose');
    expect(ctl().S.legendError).toBe(MODS_CHOOSER_POINTER_WORDS);
    ctl().S.legendError = '';
    ctl().padPress('cross');                                                   // a later pad press: still no gesture
    expect(m.calls).not.toContain('choose');
  });
});

/**
 * The coordinator at cefdf3645a: a finger. A mouse click comes at once after its release; a tap click comes a frame or two
 * later (`src/console/input.ts`, the on-screen keyboard hold note), and on a phone the hint bar is drawn for the pad only,
 * so the taps on hints are the case. The pressed hint is kept `OSK_HOLD_MS_ADAPTATION` after its release, the same bound
 * as that hold, and its click is still the only reader: a pad press inside the bound never reads it.
 */
describe("LUI-16, a finger: the tap click on a pad-mode hint arrives within the hold bound", () => {
  let m: ReturnType<typeof modsAdapter>;
  const open = (): HTMLElement => {
    page?.dispose();
    m = modsAdapter();
    page = bootConsole(document, window, { ...sampleAdapters(), mods: m }, { keymap: true });
    const S = ctl().S;
    S.cat = CATS.findIndex((x) => x.id === 'experiments');
    S.item[S.cat] = homeItems('experiments', S, ctl().A).findIndex((x) => x.act === 'mods');
    ctl().press('cross');
    S.md.row = MODS_DROP_ROW;
    S.input = 'pad';
    document.documentElement.dataset.input = 'pad';
    S.legendError = '';
    ctl().render();
    const h = document.querySelector<HTMLElement>('#legend .cx-prompts [data-act="press"][data-b="cross"]');
    expect(h, "the Cross hint drawn on the drop row").not.toBeNull();
    return h!;
  };
  const touch = (el: Element, type: 'pointerdown' | 'pointerup'): void => {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'pointerType', { value: 'touch' });
    el.dispatchEvent(ev);
  };

  it("a tap: its click 50 ms after the release opens the chooser", () => {
    const hint = open();
    touch(hint, 'pointerdown');
    touch(hint, 'pointerup');
    vi.advanceTimersByTime(50);
    hint.click();
    expect(m.calls).toContain('choose');
    expect(ctl().keyGesture).toBe(false);
  });

  it("a tap whose click comes after the bound: refused", () => {
    const hint = open();
    touch(hint, 'pointerdown');
    touch(hint, 'pointerup');
    vi.advanceTimersByTime(OSK_HOLD_MS_ADAPTATION + 1);
    hint.click();
    expect(m.calls).not.toContain('choose');
    expect(ctl().S.legendError).toBe(MODS_CHOOSER_POINTER_WORDS);
  });

  it("a pad Cross inside the bound after a tap on the hint: refused", () => {
    const hint = open();
    touch(hint, 'pointerdown');
    touch(hint, 'pointerup');
    vi.advanceTimersByTime(50);
    ctl().padPress('cross');
    expect(m.calls).not.toContain('choose');
    expect(ctl().S.legendError).toBe(MODS_CHOOSER_POINTER_WORDS);
  });
});
