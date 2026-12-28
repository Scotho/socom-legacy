// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import type { Host } from '../../src/console/grammar';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, type Adapters, type Overlay, type Screen } from '../../src/console/state';
import { WHEEL_COOLDOWN_MS_ADAPTATION, WHEEL_GESTURE_IDLE_MS_ADAPTATION } from '../../src/console/wheelTabs';
import { MENU_WHEEL_IDLE_RESET_MS_ADAPTATION } from '../../src/menuWheel';
import { mountShell } from './shell';

/**
 * LATER 335 (Scotho's ask, 2026-10-22: "scroll wheel anywhere on the core launcher ui should go between tabs at a graceful
 * pace ... except for when scrolling scrollable regions that have overflowed content ..., and for areas like settings or
 * any submenus like replays etc."): the wheel as `console/input.ts` attaches it, through `bootConsole`. A notch is an
 * L1 / R1 press entered as the keymap enters one (the forge seat 02's guidance), so the shoulders' grammar answers it --
 * the wrap, the move cue, the announcement (CX-20, CX.R12) -- in pointer mode too (the wheel is the pointer's: the input
 * mode stays `pointer`). "Anywhere on the core launcher" is every top-level tab: the six are Home's crossbar
 * (`S.screen` `home`, `S.cat` the tab). A browser adaptation with no original (OT.R28).
 *
 * The owner's ask of 2026-12-08 (a browser adaptation; it replaces R908 (2) and amends LATER 335): "scroll should change
 * back to scrolling the nested menus instead of going between menu options. scroll should only scroll menu items in the
 * launched game or on the launchers main menu ... when the mouse is over the horizontal row, it should scroll between
 * horizontal items. when the mouse is anywhere else (besides within a popup that has a scrollable region), it should
 * scroll up and down between the menu items in the vertical row". So the tabs' notch is taken only over the crossbar
 * (`.cx-crossbar`); anywhere else on Home it is one step of the vertical list (the game menus' gate, three notches a
 * step, `../../src/menuWheel`); a nested screen's wheel is the browser's own.
 */

let page: ConsolePage | null = null;
let A: Adapters;
let selection: ReturnType<typeof vi.fn>;
let announce: ReturnType<typeof vi.spyOn>;
const LAST = CATS.length - 1;
/** Past the cooldown and a gesture's end: the next notch is a new gesture. */
const PAUSE = Math.max(WHEEL_COOLDOWN_MS_ADAPTATION, WHEEL_GESTURE_IDLE_MS_ADAPTATION) + 50;

beforeEach(() => {
  vi.useFakeTimers();
  mountShell(document);
  A = sampleAdapters();
  selection = vi.fn();
  A.cue = { selection };
  page = bootConsole(document, window, A, { keymap: false });
  // Exercise wheel boundary/accumulator behavior from the first category, independently of Home's default index.
  page.ctl.S.cat = 0; page.render();
  announce = vi.spyOn((page.ctl as unknown as { host: Host }).host, 'announce');
});
afterEach(() => { page?.dispose(); page = null; vi.useRealTimers(); });

/** A wheel event at `target` (the document by default): answers whether it was prevented. */
function wheel(init: WheelEventInit, target: EventTarget = document): boolean {
  const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}
const S = () => page!.ctl.S;
/** The crossbar's row as Home draws it (`render/home.ts` `nav.cx-crossbar`): fresh each time, the draw may replace it. */
const bar = (): Element => document.querySelector('#stage .cx-crossbar')!;
/** A category in the crossbar: the wheel over one of its buttons is over the row. */
const catButton = (): Element => document.querySelector('#stage .cx-crossbar .cx-cat')!;
/** The vertical list's first row on Home: "anywhere else". */
const listRow = (): Element => document.querySelector('#stage .cx-home__body .cx-list .cx-item')!;
/** Past the column's idle reset and its step's dead time: the next notches start from nothing. */
const REST = MENU_WHEEL_IDLE_RESET_MS_ADAPTATION + 100;
/** Three Chromium notches 40 ms apart (the game menus' gate: one step), after a rest; each one's prevented flag. */
function threeNotches(dy: number, target: () => EventTarget = () => document): boolean[] {
  vi.advanceTimersByTime(REST);
  const out: boolean[] = [];
  for (let i = 0; i < 3; i++) { vi.advanceTimersByTime(40); out.push(wheel({ deltaY: dy }, target())); }
  return out;
}

describe('LATER 335, amended 2026-12-08: the wheel OVER THE CROSSBAR moves between the launcher\'s tabs, as L1 / R1', () => {
  // Was (LATER 335): a notch anywhere on Home -- the events here were dispatched at the document. Since the owner's ask of
  // 2026-12-08 only a notch over the horizontal row is a tab: each event below is dispatched at the crossbar.
  it('a notch follows the same bounded category grammar as the shoulders -- in pointer mode, the cue and the announcement once a move', () => {
    expect(S().input).toBe('pointer');
    let moves = 0;
    for (let i = 0; i <= LAST; i++) {
      S().cat = i; page!.render();
      vi.advanceTimersByTime(PAUSE);
      expect(wheel({ deltaY: 100 }, catButton())).toBe(true);
      expect(S().cat).toBe(Math.min(i + 1, LAST));                       // LR.R3: the last stops, no wrap
      if (i < LAST) { moves++; expect(announce).toHaveBeenLastCalledWith(CATS[i + 1]!.label); }
      expect.soft(announce, `announcements after down from ${CATS[i]!.id}`).toHaveBeenCalledTimes(moves);
      S().cat = i; page!.render();
      vi.advanceTimersByTime(PAUSE);
      expect(wheel({ deltaY: -100 }, catButton())).toBe(true);
      expect(S().cat).toBe(Math.max(0, i - 1));                          // LR.R3: the first stops, no wrap
      if (i > 0) { moves++; expect(announce).toHaveBeenLastCalledWith(CATS[i - 1]!.label); }
      expect.soft(announce, `announcements after up from ${CATS[i]!.id}`).toHaveBeenCalledTimes(moves);
      expect(selection).toHaveBeenCalledTimes(moves);                    // CX.R12's sound clause, kept by LR.R3
    }
    expect(moves).toBe(LAST * 2);
    expect(S().input).toBe('pointer');                                   // the wheel is the pointer's
    expect(document.documentElement.dataset.input).toBe('pointer');
  });

  it('right is the next and left the previous', () => {
    wheel({ deltaX: 100 }, bar());
    expect(S().cat).toBe(1);
    vi.advanceTimersByTime(PAUSE);
    wheel({ deltaX: -100 }, bar());
    expect(S().cat).toBe(0);
  });

  it('a fast spin moves one tab, and so does a trackpad swipe with its inertial tail', () => {
    for (let i = 0; i < 10; i++) { wheel({ deltaY: 100 }, catButton()); vi.advanceTimersByTime(20); }
    expect(S().cat).toBe(1);
    vi.advanceTimersByTime(PAUSE);
    for (let i = 0; i < 60; i++) { wheel({ deltaY: 4 }, catButton()); vi.advanceTimersByTime(16); }
    expect(S().cat).toBe(2);
    expect(selection).toHaveBeenCalledTimes(2);
  });

  it('a spin on a slow page begun in a popup\'s scrolling list stays the list\'s to its end: nothing steps when it ends mid-spin', () => {
    // The fresh review's F1 (B193-E2E-70): the page's own gesture must be timed from its handled time too, or a slow
    // page splits the spin and the notch after the list's end steps. Was: any list that could scroll (LATER 335); since
    // 2026-12-08 only a popup with a scrollable region keeps the wheel on the main menu (a `role="dialog"` here).
    const FRAME = 350;
    const list = document.createElement('div');
    list.setAttribute('role', 'dialog');
    list.style.overflowY = 'auto';
    Object.defineProperty(list, 'scrollHeight', { value: 500, configurable: true });
    Object.defineProperty(list, 'clientHeight', { value: 200, configurable: true });
    Object.defineProperty(list, 'scrollTop', { value: 0, writable: true, configurable: true });
    const row = document.createElement('div');
    list.appendChild(row);
    document.body.appendChild(list);
    vi.advanceTimersByTime(PAUSE);
    for (let i = 0; i < 6; i++) {
      const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });   // made now
      vi.advanceTimersByTime(FRAME);                                                  // delivered at the next frame
      row.dispatchEvent(e);
      expect(e.defaultPrevented, `notch ${i}`).toBe(false);                           // the list's, natively
      list.scrollTop = Math.min(300, list.scrollTop + 100);                           // the browser scrolls it; its end at 3
    }
    expect(S().cat).toBe(0);                                                          // no tab: the gesture was the list's
    expect(S().item[0] ?? 0).toBe(0);                                                 // and no row
  });

  it('a spin on a slow page (each event waits a frame for the page, each move a long draw) is one tab', () => {
    // wheelTabs.spec.ts:54 on the box (B193 at a8089b5ef): six -100 notches from Experiments ended on Profile. Each wheel
    // event is made once the page has handled the last, then waits a frame to be delivered, and the tab's move takes
    // its own draw: the events are made a frame apart, so the gesture must be timed from when the page last handled one.
    const FRAME = 350;
    S().cat = LAST; page!.render();
    vi.advanceTimersByTime(PAUSE);
    selection.mockImplementation(() => { vi.advanceTimersByTime(FRAME / 2); });     // the move's own draw
    for (let i = 0; i < 6; i++) {
      const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 });   // made now
      vi.advanceTimersByTime(FRAME);                                                  // delivered at the next frame
      catButton().dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    }
    expect(S().cat).toBe(LAST - 1);                                                   // one tab, not six
    vi.advanceTimersByTime(PAUSE + FRAME);
    wheel({ deltaY: -100 }, catButton());
    expect(S().cat).toBe(LAST - 2);                                                   // the next gesture, the next tab
  });

  it('a Firefox notch (3 lines) is one tab', () => {
    wheel({ deltaY: 3, deltaMode: 1 }, catButton());
    expect(S().cat).toBe(1);
  });

  it('every modifier is left alone, over the crossbar and anywhere else: no tab, no row, not prevented (Ctrl is the zoom)', () => {
    for (const m of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const) {
      vi.advanceTimersByTime(PAUSE);
      expect(wheel({ deltaY: 100, [m]: true }, catButton()), m).toBe(false);
      expect(S().cat, m).toBe(0);
      expect(threeNotches(100).some((p) => p), `${m}: unmodified, the column's own notches`).toBe(true);
      S().item[0] = 0; page!.render();
      vi.advanceTimersByTime(REST);
      for (let i = 0; i < 3; i++) { vi.advanceTimersByTime(40); expect(wheel({ deltaY: 100, [m]: true }), m).toBe(false); }
      expect(S().item[0] ?? 0, m).toBe(0);
    }
  });

  it('a popup with a scrollable region keeps the wheel at either end and for the whole gesture; a field keeps it', () => {
    // Was (LATER 335): any list that could still scroll that way kept the gesture, and a new gesture at its end was a tab.
    // Since 2026-12-08 the owner's one exception is a popup that has a scrollable region: it scrolls natively and nothing
    // steps, at its end too (a plain list on Home does not keep the wheel: the next describe).
    const pop = document.createElement('div');
    pop.className = 'cx-dropup';
    const list = document.createElement('div');
    list.style.overflowY = 'auto';
    Object.defineProperty(list, 'scrollHeight', { value: 500, configurable: true });
    Object.defineProperty(list, 'clientHeight', { value: 200, configurable: true });
    const row = document.createElement('div');
    list.appendChild(row);
    pop.appendChild(list);
    document.body.appendChild(pop);
    Object.defineProperty(list, 'scrollTop', { value: 0, writable: true, configurable: true });
    expect(wheel({ deltaY: 100 }, row)).toBe(false);                     // down: the list scrolls natively
    list.scrollTop = 300;                                                // the list reached its end mid-gesture
    vi.advanceTimersByTime(20);
    expect(wheel({ deltaY: 100 }, row)).toBe(false);
    expect(threeNotches(100, () => row)).toEqual([false, false, false]); // a new gesture at its end: still the popup's
    expect(threeNotches(-100, () => pop)).toEqual([false, false, false]);
    expect(S().cat).toBe(0);
    expect(S().item[0] ?? 0).toBe(0);
    const field = document.createElement('input');
    document.body.appendChild(field);
    expect(threeNotches(100, () => field)).toEqual([false, false, false]);
    expect(S().cat).toBe(0);
    expect(S().item[0] ?? 0).toBe(0);
  });

  it('every pushed screen and every dialog or layer never take it: no tab, not prevented', () => {
    // Was: Options and Button mapping left out here (R908 (2) took the wheel there as a list); since 2026-12-08 every
    // nested screen's wheel is the browser's own.
    for (const screen of ['options', 'remap', 'replays', 'rooms', 'server', 'loadouts', 'persona'] as Screen[]) {
      S().screen = screen;
      vi.advanceTimersByTime(PAUSE);
      expect(wheel({ deltaY: 100 }), screen).toBe(false);
      expect(wheel({ deltaY: 100 }, document.querySelector('#stage .cx-crossbar') ?? document), `${screen}, over the crossbar's place`).toBe(false);
      expect(S().cat, screen).toBe(0);
    }
    S().screen = 'home';
    for (const overlay of ['signin', 'confirm', 'search', 'news', 'viewer', 'extract', 'field'] as Overlay[]) {
      S().overlay = overlay;
      vi.advanceTimersByTime(PAUSE);
      expect(wheel({ deltaY: 100 }), String(overlay)).toBe(false);
      expect(S().cat, String(overlay)).toBe(0);
    }
    S().overlay = null;
    // Was (LATER 335): the disc source dropdown open, the wheel not taken. Since 2026-12-08 it is a popup over the main
    // menu with no scrollable region, so the owner's exception does not hold: over the crossbar a tab (L1 / R1, which
    // close it and do their own work), anywhere else the vertical step (Down, which walks its rows, as the key does).
    S().src.open = true; page!.render();
    vi.advanceTimersByTime(PAUSE);
    expect(wheel({ deltaY: 100 }, catButton())).toBe(true);
    expect(S().cat).toBe(1);
    expect(S().src.open).toBe(false);
  });

  it('disposed, the page hears no wheel', () => {
    const p = page!;
    p.dispose();
    page = null;
    expect(wheel({ deltaY: 100 })).toBe(false);
    expect(p.ctl.S.cat).toBe(0);
  });
});

/**
 * The owner's ask of 2026-12-08 (a browser adaptation; it REPLACES R908 (2)): "scroll should change back to scrolling the
 * nested menus instead of going between menu options." On a settings list (Options and its tabs, Button mapping) and on
 * every other screen opened from Home, the wheel is the browser's: it scrolls the region under the pointer, is never
 * prevented, and moves no selection. Was (R908 (2), the owner's R764): three notches one row, as DOWN / UP, the native
 * scroll prevented -- each assertion below was its opposite (`toBe(true)` prevented; the row 1, 2, back to 2; remap's
 * notches prevented).
 */
describe('2026-12-08: on a nested launcher screen the wheel scrolls natively and moves no selection', () => {
  it('Options: three notches, and three more, move no row; the tab stays; nothing is prevented', () => {
    S().screen = 'options'; S().opt.zone = 'rows'; S().opt.row = 0; page!.render();
    expect(threeNotches(100)).toEqual([false, false, false]);
    expect(S().opt.row).toBe(0);
    expect(threeNotches(100)).toEqual([false, false, false]);
    expect(S().opt.row).toBe(0);
    expect(S().cat).toBe(0);
  });
  it('Options: three notches up move no row back', () => {
    S().screen = 'options'; S().opt.zone = 'rows'; S().opt.row = 3; page!.render();
    expect(threeNotches(-100)).toEqual([false, false, false]);
    expect(S().opt.row).toBe(3);
  });
  it('Options over its own rows (the scroll box under the pointer): not prevented, no row', () => {
    S().screen = 'options'; S().opt.zone = 'rows'; S().opt.row = 0; page!.render();
    const rows = (document.querySelector('#stage .cx-rows') ?? document.querySelector('#stage'))!;
    expect(threeNotches(100, () => rows)).toEqual([false, false, false]);
    expect(S().opt.row).toBe(0);
  });
  it('Button mapping (remap): not prevented, no row, never a tab', () => {
    S().screen = 'remap'; S().rm.row = 0; page!.render();
    expect(threeNotches(100)).toEqual([false, false, false]);
    expect(S().rm.row).toBe(0);
    expect(S().cat).toBe(0);
  });
  it('Options or Button mapping with a dialog or layer open: not prevented, the row unchanged', () => {
    for (const screen of ['options', 'remap'] as Screen[]) {
      for (const overlay of ['confirm', 'search', 'field'] as Overlay[]) {
        S().screen = screen; S().overlay = overlay; S().opt.row = 0; page!.render();
        expect(threeNotches(100), `${screen} ${String(overlay)}`).toEqual([false, false, false]);
        expect(S().opt.row, `${screen} ${String(overlay)}`).toBe(0);
      }
    }
    S().overlay = null;
  });
  it('a modified wheel (Ctrl, the zoom) is left alone on the list too', () => {
    S().screen = 'options'; S().opt.row = 0; page!.render();
    expect(wheel({ deltaY: 100, ctrlKey: true })).toBe(false);
  });
});

/**
 * The owner's ask of 2026-12-08: "when the mouse is anywhere else (besides within a popup that has a scrollable region), it
 * should scroll up and down between the menu items in the vertical row". On Home with nothing open over it, the wheel away
 * from the crossbar is the vertical list's Up / Down, entered as the keys enter it (so it clamps exactly as they do:
 * LP.R13's ends kept, no wrap, Down stopping before the community links, `padRows`), at the game menus' pace
 * (`../../src/menuWheel` `MenuWheelSteps`: three notches a step, the owner's "3 notches for scroll"); prevented; the
 * input mode stays the pointer's.
 */
describe("2026-12-08: anywhere else on the main menu the wheel steps the vertical row, as Up / Down", () => {
  const ONLINE = CATS.findIndex((c) => c.id === 'online');
  const row = (): number => S().item[S().cat] ?? 0;
  /** What the key does from `r`: the grammar's own Up / Down, then the row put back. */
  const keyFrom = (r: number, b: 'up' | 'down'): number => {
    S().item[S().cat] = r; page!.render();
    page!.ctl.press(b);
    const out = row();
    S().item[S().cat] = r; page!.render();
    return out;
  };

  it('three notches down are one row down, three up one row up; prevented; no tab; the pointer\'s mode kept', () => {
    S().cat = ONLINE; S().item[ONLINE] = 0; page!.render();
    expect(threeNotches(100, listRow)).toEqual([true, true, true]);
    expect(row()).toBe(1);
    expect(threeNotches(100)).toEqual([true, true, true]);              // at the document: anywhere else too
    expect(row()).toBe(2);
    expect(threeNotches(-100, listRow)).toEqual([true, true, true]);
    expect(row()).toBe(1);
    expect(S().cat).toBe(ONLINE);
    expect(S().input).toBe('pointer');
    expect(document.documentElement.dataset.input).toBe('pointer');
  });

  it('two notches are nothing yet; a horizontal tilt away from the crossbar is not the column\'s (not prevented)', () => {
    S().cat = ONLINE; S().item[ONLINE] = 0; page!.render();
    vi.advanceTimersByTime(REST);
    wheel({ deltaY: 100 }); vi.advanceTimersByTime(40); wheel({ deltaY: 100 });
    expect(row()).toBe(0);
    vi.advanceTimersByTime(REST);
    expect(wheel({ deltaX: 100 })).toBe(false);
    expect(S().cat).toBe(ONLINE);
  });

  it('it lands exactly where the Up / Down key lands, from every row of every category: the ends clamp, no wrap', () => {
    for (let c = 0; c <= LAST; c++) {
      S().cat = c; page!.render();
      const n = document.querySelectorAll('#stage .cx-home__body .cx-list > li').length;
      for (let r = 0; r < n; r++) {
        for (const [dy, b] of [[100, 'down'], [-100, 'up']] as const) {
          const want = keyFrom(r, b);
          threeNotches(dy);
          expect(row(), `${CATS[c]!.id} row ${r} ${b}`).toBe(want);
          S().item[c] = r; page!.render();
        }
      }
    }
  });

  it('a popup with no scrollable region is no exception: the vertical step, inside it and outside it', () => {
    S().cat = ONLINE; S().item[ONLINE] = 0; page!.render();
    const pop = document.createElement('div');
    pop.setAttribute('role', 'dialog');
    const inner = document.createElement('div');
    pop.appendChild(inner);
    document.body.appendChild(pop);
    expect(threeNotches(100, () => inner)).toEqual([true, true, true]);
    expect(row()).toBe(1);
  });

  it('a plain list on the main menu that could scroll does not keep the wheel (only a popup\'s does)', () => {
    S().cat = ONLINE; S().item[ONLINE] = 0; page!.render();
    const list = document.createElement('div');
    list.style.overflowY = 'auto';
    Object.defineProperty(list, 'scrollHeight', { value: 500, configurable: true });
    Object.defineProperty(list, 'clientHeight', { value: 200, configurable: true });
    Object.defineProperty(list, 'scrollTop', { value: 0, writable: true, configurable: true });
    const inner = document.createElement('div');
    list.appendChild(inner);
    document.body.appendChild(list);
    expect(threeNotches(100, () => inner)).toEqual([true, true, true]);
    expect(row()).toBe(1);
  });

  it('a spin begun over the crossbar stays the crossbar\'s when the pointer slides onto the list mid-gesture', () => {
    S().cat = ONLINE; S().item[ONLINE] = 0; page!.render();
    vi.advanceTimersByTime(PAUSE);
    wheel({ deltaY: 100 }, catButton());
    for (let i = 0; i < 6; i++) { vi.advanceTimersByTime(20); wheel({ deltaY: 100 }, listRow()); }
    expect(S().cat).toBe(ONLINE + 1);
    expect(S().item[ONLINE] ?? 0).toBe(0);
  });
});

/**
 * The owner's ask of 2026-12-08, (a)'s "moves NO selection" on a nested screen. THE RULE: a hover moves the focus only
 * when the pointer itself moved (its client position differs from the last position at which a hover was honoured or a
 * move was seen), never when only the content under it moved -- for every event the hover path hears (`mousemove`,
 * `mouseover`), in whatever order the browser sends them. The box's wheelTabs.spec.ts:118 at 3ea12df84b (Chromium):
 * after native wheel scrolls on Options with the pointer resting, the focus went from row 3 to row 5 -- the guard then
 * was keyed on a scroll event heard before the mouseover, and Chromium's hover update came first. Was (3ea12df84b's own
 * test): the scroll event dispatched before the still mouseover, and the move dispatched at the document. A browser
 * adaptation.
 */
describe('2026-12-08: a scroll under a still pointer moves no focus (the hover follows the pointer, not the content)', () => {
  const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#stage [data-act="optrow"]')];
  const mouse = (type: 'mousemove' | 'mouseover', el: Element, x: number, y: number): void => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
    page!.render();
  };
  /** The native scroll of the Options list: its scroll event (no bubble; the document hears it in capture, if it listens). */
  const scrolled = (): void => { (document.querySelector('#stage [data-scroll]') ?? document).dispatchEvent(new Event('scroll')); };
  /** A wheel over the list, which the nested screen leaves to the browser. */
  const wheeled = (el: Element): boolean => wheel({ deltaY: 100 }, el);
  const open = (): void => {
    page!.ctl.doAct('opt:display');
    S().input = 'pointer'; page!.render();
    expect(rows().length).toBeGreaterThan(5);
  };

  it('the pointer moved onto a row: it hovers (by its move, its mouseover, or both)', () => {
    open();
    mouse('mousemove', rows()[3]!, 100, 200);                           // a real move: the row under it
    expect(S().opt.row).toBe(3);
    mouse('mouseover', rows()[4]!, 100, 240);                           // the boundary event first (Chromium's order)
    mouse('mousemove', rows()[4]!, 100, 240);
    expect(S().opt.row).toBe(4);
  });

  it("Chromium's sequence -- wheel, scroll, then a mousemove AND a mouseover at the unchanged point -- moves no focus", () => {
    open();
    mouse('mousemove', rows()[3]!, 100, 200);
    expect(S().opt.row).toBe(3);
    expect(wheeled(rows()[3]!)).toBe(false);                            // native: not prevented
    scrolled();
    mouse('mousemove', rows()[5]!, 100, 200);                           // the row that slid under the still pointer
    mouse('mouseover', rows()[5]!, 100, 200);
    expect(S().opt.row).toBe(3);
  });

  it('the hover update arriving BEFORE the scroll event (the red seen on the box) moves no focus either; the order does not matter', () => {
    open();
    mouse('mousemove', rows()[3]!, 100, 200);
    wheeled(rows()[3]!);
    mouse('mouseover', rows()[5]!, 100, 200);                           // before the scroll event
    mouse('mousemove', rows()[5]!, 100, 200);
    scrolled();
    mouse('mouseover', rows()[4]!, 100, 200);                           // a second frame's slide
    expect(S().opt.row).toBe(3);
    for (const dy of [100, 100, -100, -100, 300, -300]) { vi.advanceTimersByTime(600); wheel({ deltaY: dy }, rows()[3]!); scrolled(); mouse('mouseover', rows()[(dy > 0 ? 5 : 1)]!, 100, 200); }
    expect(S().opt.row).toBe(3);                                        // the spec's six notches: still row 3
  });

  it('then a real move by one pixel hovers the row now under the pointer -- by the move alone (no mouseover inside one row)', () => {
    open();
    mouse('mousemove', rows()[3]!, 100, 200);
    wheeled(rows()[3]!);
    scrolled();
    mouse('mouseover', rows()[5]!, 100, 200);
    expect(S().opt.row).toBe(3);
    mouse('mousemove', rows()[5]!, 101, 200);                           // the pointer moves a pixel, inside row 5
    expect(S().opt.row).toBe(5);
  });

  it('with no move heard yet a mouseover hovers as before (CX-51; a synthetic one, one from a test included)', () => {
    open();
    mouse('mouseover', rows()[2]!, 0, 0);
    expect(S().opt.row).toBe(2);
    mouse('mouseover', rows()[1]!, 0, 0);
    expect(S().opt.row).toBe(1);
  });

  it('in pad mode a move hovers nothing (the hover belongs to the pointer), and is still the last place of the pointer', () => {
    open();
    S().input = 'pad'; S().opt.row = 0; page!.render();
    mouse('mousemove', rows()[3]!, 100, 200);
    expect(S().opt.row).toBe(0);
  });
});
