// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { ConsoleController } from '../../src/console/grammar';
import { attachInput, DEAD, KEYMAP, PAD_REPEAT_ATTR, PAD_REPEAT_EVENT, PADMAP, REPEAT_DELAY, REPEAT_EVERY, padFrame, printable, type Held, type PadLike } from '../../src/console/input';
import { SAMPLE_OPT_CATS, sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, createState, HOME_CATEGORY, type Button } from '../../src/console/state';
import { mountShell } from './shell';

/**
 * The console launcher's inputs (the S2U Briefing design system's prototype: KEYMAP, the pointer handlers, `pollPads`;
 * its "Controller UI" section 1): the page keeps an input mode, the last device used, on `<html data-input>`; the pad is
 * polled with the standard mapping, a circular 0.24 dead zone, 400 ms then 100 ms repeat on directions, triggers above
 * 0.6. A browser adaptation with no original (OT.R28); the keyboard map is a development build's only (OT.R29).
 */
let page: ConsolePage | null = null;
beforeEach(() => { vi.useFakeTimers(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; vi.useRealTimers(); });

const pad = (axes: number[] = [0, 0], pressed: Record<number, number> = {}): PadLike => ({
  axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (pressed[i] ?? 0) >= 1, value: pressed[i] ?? 0 })),
});

describe('the input mode on <html data-input>', () => {
  it('starts as the page says, turns pad on a mapped key and pointer on a pointerdown', () => {
    page = bootConsole(document, window, sampleAdapters(), { keymap: true });
    expect(document.documentElement.dataset.input).toBe('pointer');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(document.documentElement.dataset.input).toBe('pad');
    expect(CATS[page.ctl.S.cat]?.id).toBe('online');
    document.dispatchEvent(new Event('pointerdown'));
    expect(document.documentElement.dataset.input).toBe('pointer');
  });

  // LATER 1083: the capture-phase `pointerdown` (src/console/input.ts :376-378) flips <html data-input> to pointer at the
  // press, while the arrows act on its `click` (grammar.ts :2691 optstep), so pad-only CSS reflows between press and click.
  // jsdom has no layout: this pins the mode at the press (the layout the press was hit-tested in), not the miss itself.
  it.fails('a press after keys leaves the mode pad until its click; the click steps the value once and turns it pointer (LATER 1083)', () => {
    page = bootConsole(document, window, sampleAdapters(), { keymap: true });
    page.ctl.doAct('opt:display');
    page.render();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(document.documentElement.dataset.input).toBe('pad');
    const res = SAMPLE_OPT_CATS.find((c) => c.id === 'display')!.rows.find((r) => r.id === 'res')!;   // 4 values, at index 2
    const select = (): HTMLElement => [...document.querySelectorAll<HTMLElement>('#stage [data-key="options"] .cx-r--select')]
      .find((r) => r.querySelector('.cx-r__label')?.textContent === res.label)!;
    const value = (): string => select().querySelector('.cx-r__choice')!.textContent!;
    expect(value()).toBe(res.values![res.def!]);
    const arrow = select().querySelector<HTMLElement>('[data-act="optstep"][data-d="1"]')!;
    arrow.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(document.documentElement.dataset.input).toBe('pad');
    arrow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(value()).toBe(res.values![res.def! + 1]);   // one step, not two
    expect(document.documentElement.dataset.input).toBe('pointer');
  });

  it('without the keyboard map (a release build, OT.R29) only the menu keys act (LR-30, LR.R24); the others do nothing', () => {
    // Was: a key did nothing. LR-30: the arrows, WASD, Enter / Space and Escape / Backspace drive the launcher's menus on
    // every build (test/console/lr30Keys.test.ts); the dev map's other keys (q, e, f, t, z, c) stay a development build's.
    page = bootConsole(document, window, sampleAdapters(), { keymap: false });
    for (const k of ['q', 'e', 'f', 't', 'z', 'c']) window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
    expect(page.ctl.S.cat).toBe(HOME_CATEGORY);
    expect(document.documentElement.dataset.input).toBe('pointer');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(page.ctl.S.cat).toBe(HOME_CATEGORY + 1);
    expect(document.documentElement.dataset.input).toBe('pad');
  });

  it('the keyboard map is the prototype\'s', () => {
    expect(KEYMAP).toEqual({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'cross', ' ': 'cross', Escape: 'circle', Backspace: 'circle', w: 'up', s: 'down', a: 'left', d: 'right', f: 'square', t: 'triangle', q: 'l1', e: 'r1', z: 'l2', c: 'r2', o: 'options' });
  });
});

describe('the pointer', () => {
  // LR-28 (fact 3): the launcher page's Home list takes no hover at any size (LR-24 above the phone rule, now the phones
  // too); a click focuses and opens the row. Was: the hover moved the focus to the item.
  it('in pointer mode hover moves no focus on the page\'s Home list; a click does its verb', () => {
    page = bootConsole(document, window, sampleAdapters(), { keymap: true });
    page.ctl.press('right');
    page.ctl.S.input = 'pointer';
    page.render();
    const items = document.querySelectorAll<HTMLElement>('#stage .cx-item');
    items[2]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(page.ctl.S.item[CATS.findIndex((c) => c.id === 'online')]).toBe(0);
    expect(items[2]!.classList.contains('is-focused')).toBe(false);
    items[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(page.ctl.S.screen).toBe('rooms');
  });

  // LATER 2078 (probe 2, three runs alike on a box): at the phone rule the stage is one scrolling column with the help
  // panel under the list, and the panel's height follows the focused row (126 / 158 / 189 px measured). A hover that
  // moved the focus changed that height, the scrolled stage re-clamped, the rows moved ~31 px under a pointer that had
  // not moved, the NEXT row took the hover, and the focus flipped between the two every frame; the press then landed on
  // whichever was there (a slider's track took a value). As the Home list since LR-28: where the draw of the new focus
  // moves the rows, the hover moves no focus -- at the phone rule no list takes it; a press focuses the row it lands on.
  it('at the phone rule a hover moves no focus on a list; above it the hover still does (LATER 2078)', () => {
    const width = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    try {
      page = bootConsole(document, window, sampleAdapters(), { keymap: true });
      page.ctl.doAct('opt:display');
      page.ctl.S.input = 'pointer';
      page.render();
      const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#stage [data-key="options"] [data-act="optrow"]')];
      const focused = (): number => rows().findIndex((r) => r.classList.contains('is-focused'));
      expect(rows().length).toBeGreaterThan(2);
      rows()[2]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      page.render();
      expect(focused()).toBe(2);                              // above the rule: CX-51's hover stands
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      rows()[1]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      page.render();
      expect(focused()).toBe(2);                              // at the rule: the hover moved nothing
      // The rule's own edge (`NARROW_PX`, 760): at 760 the list is the phone's and takes no hover; at 761 it does.
      Object.defineProperty(window, 'innerWidth', { value: 760, configurable: true });
      rows()[0]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      page.render();
      expect(focused()).toBe(2);
      Object.defineProperty(window, 'innerWidth', { value: 761, configurable: true });
      rows()[0]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      page.render();
      expect(focused()).toBe(0);
    } finally {
      if (width) Object.defineProperty(window, 'innerWidth', width); else delete (window as unknown as { innerWidth?: number }).innerWidth;
    }
  });

  it('in pad mode hover does not move focus', () => {
    page = bootConsole(document, window, sampleAdapters(), { keymap: true });
    page.ctl.S.input = 'pad';
    page.render();
    document.querySelectorAll('#stage .cx-item')[1]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));   // LR-37 (4): Home is three rows
    expect(page.ctl.S.item[HOME_CATEGORY]).toBe(0);
  });

  it('a click on a category makes it current; on a legend prompt presses its button', () => {
    page = bootConsole(document, window, sampleAdapters(), { keymap: true });
    const settings = CATS.findIndex((c) => c.id === 'options');
    (document.querySelectorAll('#stage .cx-cat')[settings] as HTMLElement).click();
    expect(page.ctl.S.cat).toBe(settings);
    (document.querySelector('#legend [data-act="press"][data-b="cross"]') as HTMLElement).click();
    expect(page.ctl.S.screen).toBe('options');
  });
});

/**
 * The launcher's mouse on every list (the owner's order: "roll in a broader mouse works for all ui through the menus"; a
 * browser adaptation, product track). Two holes the source showed: the mouseover handler's row selector left out the rows
 * `hoverNow` already knows -- Server Information's (`svrow`), Mods' (`mdrow`), the Pressure controller setup's steps
 * (`pssrow`), Button mapping's slots (`remapslot`) -- and the Replays list (`replay`) had no hover at all; and a press
 * whose rows moved before its release (a focus drawn between them) did the Cross of whatever row the release found. Now
 * every list's row takes the hover above the phone rule (none at it, LATER 2078), and a click is the pressed row's: where
 * the row at the release is not the row at the press, the pressed row takes the focus and nothing is crossed.
 */
describe('the launcher\'s mouse on every list', () => {
  type Screen = ReturnType<typeof createState>['screen'];
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  let detach: (() => void) | undefined;
  let ctl: ConsoleController | undefined;
  afterEach(() => {
    detach?.(); ctl?.dispose(); detach = ctl = undefined;
    document.getElementById('mouse-rows')?.remove();
    if (width) Object.defineProperty(window, 'innerWidth', width); else delete (window as unknown as { innerWidth?: number }).innerWidth;
  });
  const setWidth = (px: number): void => { Object.defineProperty(window, 'innerWidth', { value: px, configurable: true }); };

  /** A controller on `screen` in pointer mode, the page's inputs attached, and three rows of `act` (no renderer: the rows are the input's). */
  function rig(screen: Screen, act: string, boxClass = '') {
    const A = sampleAdapters();
    const S = createState(A);
    const c = new ConsoleController(S, A, { render() {}, announce() {}, fit() {} });
    ctl = c;
    detach = attachInput(document, window, c, { keymap: false, frame: { request() { return 1; }, cancel() {} } });
    S.screen = screen;
    S.input = 'pointer';
    const box = document.createElement('div');
    box.id = 'mouse-rows';
    if (boxClass) box.className = boxClass;
    for (let i = 0; i < 3; i++) {
      const r = document.createElement('div');
      r.dataset.act = act; r.dataset.i = String(i);
      if (act === 'remapslot') r.dataset.c = '0';
      box.append(r);
    }
    document.body.append(box);
    return { S, c, rows: [...box.children] as HTMLElement[] };
  }
  const over = (el: HTMLElement): void => { el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); };

  const LISTS: [string, Screen, string, (S: ReturnType<typeof createState>) => number][] = [
    ['Server Information', 'server', 'svrow', (S) => S.sv.row],
    ['Mods', 'mods', 'mdrow', (S) => S.md.row],
    ['the Pressure controller setup', 'pressureSetup', 'pssrow', (S) => S.ps.row],
    ['Replays', 'replays', 'replay', (S) => S.rp.row],
    ['Button mapping\'s slots', 'remap', 'remapslot', (S) => S.rm.row],
  ];
  // box-ml1 at 05076dd763: these two read the list's row in the state after the hover, but every draw normalizes it to
  // the rows its data holds (`normalize`, state.ts: Server Information, Mods, Replays and Button mapping by their data;
  // the Pressure controller setup to a fixed 7), and this rig draws three rows the sample data does not hold, so a hover
  // on row 2 snapped back. What the input owns is the call it makes: which list's row, at which width. The grammar's
  // own move (`hoverNow`, `pressedRowFocus`) is held by grammar.test.ts and by the move-cue case below.
  it.each(LISTS)('a hover focuses a row of %s above the phone rule (761 px) and none at it (760 px)', (_name, screen, act) => {
    const { c, rows } = rig(screen, act);
    const hovers = vi.spyOn(c, 'hover').mockImplementation(() => {});
    setWidth(760);
    over(rows[2]!);
    expect(hovers).not.toHaveBeenCalled();                        // at the rule: LATER 2078's, unchanged
    setWidth(761);
    over(rows[2]!);
    over(rows[1]!);
    expect(hovers.mock.calls).toEqual([[act, 2], [act, 1]]);
  });

  it('a click whose row at the release is not the row at the press focuses the pressed row and crosses nothing', () => {
    const { c, rows } = rig('server', 'svrow');
    const presses = vi.spyOn(c, 'press').mockImplementation(() => {});
    const focuses = vi.spyOn(c, 'pressedRowFocus').mockImplementation(() => {});
    setWidth(1024);
    rows[0]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    rows[2]!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));   // the rows moved under the pointer
    rows[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    expect(focuses.mock.calls).toEqual([['svrow', 0]]);
    expect(presses).not.toHaveBeenCalled();
    // At the phone rule too: the press's row, not the release's (the hover's narrow return is the hover's only).
    setWidth(390);
    rows[1]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    rows[0]!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    rows[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    expect(focuses.mock.calls).toEqual([['svrow', 0], ['svrow', 1]]);
    expect(presses).not.toHaveBeenCalled();
  });

  it('a click whose release is on the pressed row is that row\'s Cross, as before; a click no press began is its own row\'s', () => {
    const { S, c, rows } = rig('server', 'svrow');
    const presses = vi.spyOn(c, 'press').mockImplementation(() => {});
    rows[1]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    rows[1]!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    rows[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    expect(S.sv.row).toBe(1);
    expect(presses.mock.calls).toEqual([['cross']]);
    rows[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));   // synthetic: no press of its own
    expect(S.sv.row).toBe(2);
    expect(presses.mock.calls).toEqual([['cross'], ['cross']]);
  });

  // The review's fold (1): the pressed row's focus is a click's focus move, so it plays the move cue a click's move plays
  // (CX-51, `pointer`), once, and no act's cue (nothing is crossed).
  it('a click whose rows moved plays the move cue once for the pressed row\'s focus, and no confirm', () => {
    const { S, c, rows } = rig('server', 'svrow');
    const played: string[] = [];
    c.A.cue = { selection: () => { played.push('move'); }, play: (k) => { played.push(k); } };
    const presses = vi.spyOn(c, 'press');
    setWidth(1024);
    S.sv.row = 2;
    rows[0]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    rows[2]!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    rows[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    expect(S.sv.row).toBe(0);
    expect(presses).not.toHaveBeenCalled();
    expect(played).toEqual(['move']);
  });

  // The review's fold (2): a release anywhere inside the pressed row is that row's -- on Button mapping a slot sits inside
  // its row (`render/remap.ts`), so a press on the slot released on the row's own label is the row's Cross as before.
  function remapRows() {
    const t = rig('remap', 'remaprow');
    for (const r of t.rows) {
      const label = document.createElement('span'); label.className = 'label';
      const slot = document.createElement('span'); slot.dataset.act = 'remapslot'; slot.dataset.i = r.dataset.i!; slot.dataset.c = '0';
      r.append(label, slot);
    }
    const acts = vi.spyOn(t.c as unknown as { remapAct: () => void }, 'remapAct').mockImplementation(() => {});
    const part = (row: number, sel: string): HTMLElement => t.rows[row]!.querySelector<HTMLElement>(sel)!;
    const click = (down: HTMLElement, up: HTMLElement): void => {
      down.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      up.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
      up.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    };
    return { ...t, acts, part, click };
  }
  it('on Button mapping a press on a row\'s slot released on that row\'s label is one Cross of that row', () => {
    const { S, acts, part, click } = remapRows();
    click(part(1, '[data-act="remapslot"]'), part(1, '.label'));
    expect(S.rm.row).toBe(1);
    expect(acts).toHaveBeenCalledTimes(1);
  });
  it('on Button mapping a press on one row\'s slot released on another row\'s label focuses the pressed row, no Cross', () => {
    const { S, acts, part, click } = remapRows();
    S.rm.row = 2;
    click(part(0, '[data-act="remapslot"]'), part(2, '.label'));
    expect(S.rm.row).toBe(0);
    expect(acts).not.toHaveBeenCalled();
  });

  it('the page\'s Home list still takes no hover (LR-24 / LR-28)', () => {
    const { S, rows } = rig('home', 'item', 'cx-home is-page');
    setWidth(1024);
    const at = S.item[S.cat] ?? 0;
    over(rows[2]!);
    expect(S.item[S.cat] ?? 0).toBe(at);
  });
});

describe('the gamepad poll', () => {
  it('maps the standard indices', () => {
    expect(PADMAP).toEqual({ 0: 'cross', 1: 'circle', 2: 'square', 3: 'triangle', 4: 'l1', 5: 'r1', 6: 'l2', 7: 'r2', 9: 'options', 12: 'up', 13: 'down', 14: 'left', 15: 'right' });
    expect([DEAD, REPEAT_DELAY, REPEAT_EVERY]).toEqual([0.24, 400, 100]);
  });

  it('the dead zone is circular: each axis under 0.24 still moves when the magnitude is over it', () => {
    expect(padFrame([pad([0.2, 0.1])], {}, 0)).toEqual([]);
    expect(padFrame([pad([-0.22, 0.1])], {}, 0)).toEqual(['left']);
    expect(padFrame([pad([0.2, 0.2])], {}, 0)).toEqual(['down']);
    expect(padFrame([pad([0.05, -0.5])], {}, 0)).toEqual(['up']);
  });

  it('a held direction moves once, then after 400 ms every 100 ms; a held face button presses once', () => {
    const held: Held = {};
    const at = (t: number) => padFrame([pad([0, 0], { 13: 1, 0: 1 })], held, t);
    expect(at(0)).toEqual(['cross', 'down']);
    expect(at(300)).toEqual([]);
    expect(at(401)).toEqual(['down']);
    expect(at(450)).toEqual([]);
    expect(at(502)).toEqual(['down']);
    expect(padFrame([pad()], held, 520)).toEqual([]);
    expect(Object.keys(held)).toEqual([]);
  });

  it('a trigger counts above 0.6', () => {
    expect(padFrame([pad([0, 0], { 6: 0.5 })], {}, 0)).toEqual([]);
    expect(padFrame([pad([0, 0], { 7: 0.7 })], {}, 0)).toEqual(['r2']);
  });

  it('a connected pad says so, and the footer status follows the connection', () => {
    const A = sampleAdapters();
    A.pad.setConnected(false);
    page = bootConsole(document, window, A, { keymap: true });
    expect(document.querySelector('#legend .cx-mark[data-mark="pad"]')!.getAttribute('aria-label')).toContain('No controller connected');   // LR-24 (was: [data-device=pad])
    window.dispatchEvent(new Event('gamepadconnected'));
    expect(page.ctl.S.toast).toBe('Controller connected');
    expect(document.querySelector('#legend .cx-mark[data-mark="pad"]')!.getAttribute('aria-label')).toContain('Controller connected');   // LR-24 (was: [data-device=pad])
    expect(document.querySelector('#toast .cx-toast')!.textContent).toBe('Controller connected');
  });
});

/**
 * RVK-A (LATER 966, V21.R7; the owner, 2026-11-12: "the << and >> buttons should be able to be held to page through"):
 * the pad delivers presses, not holds -- Cross presses the focused control once however long it is held (`REPEATS`).
 * A control that asks for it (`PAD_REPEAT_ATTR`: the replay transport's two jumps) takes the held Cross the way the D-pad's
 * hold is done: the first press as before (`padPress`), then after `REPEAT_DELAY` every `REPEAT_EVERY` one
 * `PAD_REPEAT_EVENT` on that control. Every other control, and every other screen, as before. A browser adaptation.
 */
describe('RVK-A: the pad\'s held Cross on a control that repeats', () => {
  const originalPads = Object.getOwnPropertyDescriptor(window.navigator, 'getGamepads');
  let detach: (() => void) | undefined;
  let ctl: ConsoleController | undefined;
  afterEach(() => {
    detach?.(); ctl?.dispose(); detach = ctl = undefined;
    if (originalPads) Object.defineProperty(window.navigator, 'getGamepads', originalPads);
    else Reflect.deleteProperty(window.navigator, 'getGamepads');
    vi.restoreAllMocks();
  });

  function rig(target: HTMLElement) {
    const pads: PadLike[] = [pad()];
    Object.defineProperty(window.navigator, 'getGamepads', { configurable: true, value: () => pads });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const A = sampleAdapters();
    const c = new ConsoleController(createState(A), A, { render() {}, announce() {}, fit() {} });
    ctl = c;
    const presses = vi.spyOn(c, 'padPress').mockImplementation(() => {});      // the press's route is the grammar's (held elsewhere)
    let next: ((now: number) => void) | undefined;
    detach = attachInput(document, window, c, { keymap: false, frame: { request(cb) { next = cb; return 1; }, cancel() { next = undefined; } } });
    const repeats: number[] = [];
    let now = 0;
    target.addEventListener(PAD_REPEAT_EVENT, () => { repeats.push(now); });
    const step = (t: number, cross: boolean): void => { now = t; pads[0] = cross ? pad([0, 0], { 0: 1 }) : pad(); next?.(t); };
    return { presses, repeats, step };
  }

  it('padFrame repeats a button named beside REPEATS, at the same cadence; Cross alone presses once', () => {
    const held: Held = {};
    const at = (t: number, extra?: readonly Button[]) => padFrame([pad([0, 0], { 0: 1 })], held, t, undefined, extra);
    expect(at(0, ['cross'])).toEqual(['cross']);
    expect(at(300, ['cross'])).toEqual([]);
    expect(at(401, ['cross'])).toEqual(['cross']);
    expect(at(450, ['cross'])).toEqual([]);
    expect(at(502)).toEqual([]);                                                // not named: no repeat
    expect(at(603, ['cross'])).toEqual(['cross']);
  });

  it('on a focused [data-pad-repeat] control: the first press is the press, each repeat one PAD_REPEAT_EVENT there', () => {
    const b = document.createElement('button');
    b.setAttribute(PAD_REPEAT_ATTR, '');
    document.body.append(b);
    b.focus();
    const { presses, repeats, step } = rig(b);
    step(0, true);
    expect(presses.mock.calls).toEqual([['cross']]);
    step(300, true);
    step(401, true);
    step(450, true);
    step(502, true);
    expect(repeats).toEqual([401, 502]);
    expect(presses).toHaveBeenCalledTimes(1);
    step(520, false);                                                           // let go: no more
    step(1200, false);
    expect(repeats).toEqual([401, 502]);
    b.remove();
  });

  it('on any other control a held Cross presses once, as before (no repeat, no event)', () => {
    const b = document.createElement('button');
    document.body.append(b);
    b.focus();
    const { presses, repeats, step } = rig(b);
    for (const t of [0, 300, 401, 502, 603]) step(t, true);
    expect(presses.mock.calls).toEqual([['cross']]);
    expect(repeats).toEqual([]);
    b.remove();
  });
});

/**
 * LATER 1268 (v0.4.27's field, two pages: "Cannot read properties of undefined (reading 'length')" at `printable`): a
 * keydown with no `key` -- Chromium's autofill and password-manager fills send one, an extension can -- is no character.
 * A browser adaptation; product track.
 */
describe('LATER 1268: a keydown with no key', () => {
  it('is not printable, and never throws', () => {
    const keyless = new Event('keydown') as KeyboardEvent;
    expect(() => printable(keyless, false)).not.toThrow();
    expect(printable(keyless, true)).toBe(false);
    expect(printable(new KeyboardEvent('keydown', { key: 'a' }), false)).toBe(true);
  });

  it('reaching the page with the sign-in dialog open raises no error', () => {
    page = bootConsole(document, window, sampleAdapters(), { keymap: true });
    page.ctl.S.overlay = 'signin';
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent): void => { errors.push(e.error ?? e.message); e.preventDefault(); };
    window.addEventListener('error', onError);
    try {
      document.dispatchEvent(new Event('keydown'));
      window.dispatchEvent(new Event('keydown'));
      page.ctl.S.overlay = null;
      page.ctl.S.accountOpen = true;                                     // the account menu's own key hold
      document.dispatchEvent(new Event('keydown'));
      window.dispatchEvent(new Event('keydown'));
    } finally { window.removeEventListener('error', onError); }
    expect(errors).toEqual([]);
  });
});
