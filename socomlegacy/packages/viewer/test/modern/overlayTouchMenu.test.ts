// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MENU_BELOW_BAR_CLASS, mountOverlay, TOUCH_MENU_BAR_GAP_ADAPTATION, type Overlay } from '../../src/modern/overlay/index';
import { overlayAdapters } from '../../src/console/adapters';
import { fakeLauncher, fakeSession } from './lobbies/fixtures';
import { decodeLayout, MOBILE_LAYOUT_KEY, readMobileLayout, saveMobileLayout } from '../../src/mobileLayout';
import type { PadLike } from '../../src/gamepad';
import { OVERLAY_HOME_BUTTON, saveOverlayButton } from '../../src/modern/overlay/binding';

/**
 * The touch Menu button against the page's `#site-links` bar (the merge controller's B61 re-read; the forge / front-end
 * seat's #site-links row, 2026-10-18). On the test room's page the bar sits along the top, and the Menu button, fixed at
 * the top, sat over its links at every touch size measured (390x844, 844x390, 1024x768). A shown bar the button would
 * cover now pushes the button below it, measured at the mount and again at each resize; a page with no bar, or a hidden
 * one, keeps the button where the overlay's sheet puts it. A browser adaptation (OT.R28): nothing of the game.
 */
const offline = vi.fn(async () => new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json' } }));
let overlay: Overlay | null = null;
/** The fake ResizeObserver's instances: the callback, what it watches, and whether it was disconnected. */
const observers: { cb: () => void; watched: Element[]; disconnected: boolean }[] = [];
class FakeResizeObserver {
  private readonly o: { cb: () => void; watched: Element[]; disconnected: boolean };
  constructor(cb: () => void) { this.o = { cb, watched: [], disconnected: false }; observers.push(this.o); }
  observe(el: Element): void { this.o.watched.push(el); }
  unobserve(): void {}
  disconnect(): void { this.o.disconnected = true; }
}
const rect = (x: number, y: number, w: number, h: number): DOMRect =>
  ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', offline);
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('coarse'), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
  document.body.innerHTML = '<canvas id="front-end"></canvas>';
  observers.length = 0;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});
afterEach(() => {
  overlay?.dispose(); overlay = null; localStorage.clear();
  vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = '';
});

function mount(): HTMLButtonElement {
  overlay = mountOverlay(document, {
    nav: { getGamepads: () => [] }, session: fakeSession(), state: fakeLauncher('in-game'),
    adapters: (d, r) => overlayAdapters(d, window, r), frame: () => 0, cancelFrame: () => {}, motion: false,
  });
  const menu = document.querySelector<HTMLButtonElement>('.mu-touch-menu');
  expect(menu, 'the touch Menu button, shown on a touch page').not.toBeNull();
  return menu!;
}

/** A `#site-links` bar along the top (the test room's: 8 px from the top, 38 px tall) and the Menu button's box. */
function layout(bar: DOMRect | null, menuBox: DOMRect): void {
  if (bar) {
    const nav = document.createElement('nav');
    nav.id = 'site-links';
    nav.getBoundingClientRect = () => bar;
    document.body.prepend(nav);
  }
  vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLButtonElement) {
    return this.classList.contains('mu-touch-menu') ? menuBox : rect(0, 0, 0, 0);
  });
}

describe('the touch Menu button keeps clear of the page\'s #site-links bar', () => {
  it('over a shown bar it would cover, it drops below the bar by the gap', () => {
    layout(rect(8, 8, 618, 38), rect(310, 8, 56, 44));                 // the landscape phone's measure
    const menu = mount();
    expect(menu.style.top).toBe(`${8 + 38 + TOUCH_MENU_BAR_GAP_ADAPTATION}px`);
  });

  it('with no bar on the page, it stays where the sheet puts it', () => {
    layout(null, rect(310, 8, 56, 44));
    expect(mount().style.top).toBe('');
  });

  it('with a hidden bar (no box), it stays where the sheet puts it', () => {
    layout(rect(0, 0, 0, 0), rect(310, 8, 56, 44));
    expect(mount().style.top).toBe('');
  });

  it('beside a bar it does not cover, it stays where the sheet puts it', () => {
    layout(rect(8, 8, 200, 38), rect(310, 8, 56, 44));
    expect(mount().style.top).toBe('');
  });

  it('a resize measures again: a bar that grows under the button pushes it down; one that shrinks away lets it back', () => {
    const bar = { box: rect(8, 8, 200, 38) };
    const nav = document.createElement('nav');
    nav.id = 'site-links';
    nav.getBoundingClientRect = () => bar.box;
    document.body.prepend(nav);
    let menuBox = rect(310, 8, 56, 44);
    vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLButtonElement) {
      return this.classList.contains('mu-touch-menu') ? menuBox : rect(0, 0, 0, 0);
    });
    const menu = mount();
    expect(menu.style.top).toBe('');
    bar.box = rect(8, 8, 618, 38);
    window.dispatchEvent(new Event('resize'));
    expect(menu.style.top).toBe(`${46 + TOUCH_MENU_BAR_GAP_ADAPTATION}px`);
    // Measured again from the sheet's place: the button's own top is put back before it is read.
    menuBox = rect(310, 8, 56, 44);
    bar.box = rect(8, 8, 200, 38);
    window.dispatchEvent(new Event('resize'));
    expect(menu.style.top).toBe('');
  });

  it('the dispose removes the same resize listener it added, and disconnects the bar\'s observer (review F4)', () => {
    layout(rect(8, 8, 618, 38), rect(310, 8, 56, 44));
    const on = vi.spyOn(window, 'addEventListener');
    const off = vi.spyOn(window, 'removeEventListener');
    mount();
    const added = on.mock.calls.find(([type]) => type === 'resize')?.[1];
    expect(added, 'a resize listener on a touch page with the bar').toBeDefined();
    overlay!.dispose(); overlay = null;
    expect(off.mock.calls.some(([type, fn]) => type === 'resize' && fn === added)).toBe(true);
    expect(observers.map((o) => o.disconnected)).toEqual([true]);
    expect(document.querySelector('.mu-touch-menu')).toBeNull();
  });

  it('a touch page without a bar watches layout resizing without creating a bar observer', () => {
    layout(null, rect(310, 8, 56, 44));
    const on = vi.spyOn(window, 'addEventListener');
    mount();
    expect(on.mock.calls.filter(([type]) => type === 'resize')).toHaveLength(1);
    expect(observers).toEqual([]);
  });

  it('a bar that grows after the mount, with no resize (the map dropdown shown late), is measured again (review F1)', () => {
    const bar = { box: rect(8, 8, 200, 38) };
    const nav = document.createElement('nav');
    nav.id = 'site-links';
    nav.getBoundingClientRect = () => bar.box;
    document.body.prepend(nav);
    vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLButtonElement) {
      return this.classList.contains('mu-touch-menu') ? rect(310, 8, 56, 44) : rect(0, 0, 0, 0);
    });
    const menu = mount();
    expect(menu.style.top).toBe('');
    expect(observers.length).toBe(1);
    expect(observers[0]!.watched).toEqual([nav]);
    bar.box = rect(8, 8, 618, 38);                                   // the dropdown shown: the bar now runs under the button
    observers[0]!.cb();
    expect(menu.style.top).toBe(`${46 + TOUCH_MENU_BAR_GAP_ADAPTATION}px`);
  });

  it('the touch layer moving the button (the mobile dock, `mobileControls.css`), with no resize, is measured again', async () => {
    // Browser adaptation (the mobile-controls rework's merge with this rule): the dock places the button at the bottom while
    // the touch layer walks (`.touch.is-walking:not(.pad-on)` on the body, or `#menu-touch`'s), at the top otherwise -- a
    // class change, no resize. A stale push would pin the button's inline top over the dock's bottom (stretched between).
    const bar = rect(8, 8, 618, 38);
    const nav = document.createElement('nav');
    nav.id = 'site-links';
    nav.getBoundingClientRect = () => bar;
    document.body.prepend(nav);
    const menuTouch = document.createElement('div');
    menuTouch.id = 'menu-touch';
    menuTouch.hidden = true;
    document.body.append(menuTouch);
    const docked = (): boolean => document.body.classList.contains('is-walking') || !menuTouch.hidden;
    vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLButtonElement) {
      if (!this.classList.contains('mu-touch-menu')) return rect(0, 0, 0, 0);
      return docked() ? rect(306, 231, 56, 44) : rect(310, 8, 56, 44);
    });
    const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
    const menu = mount();
    const pushed = `${8 + 38 + TOUCH_MENU_BAR_GAP_ADAPTATION}px`;
    expect(menu.style.top).toBe(pushed);
    document.body.classList.add('touch', 'is-walking');                // the test room's walk: the dock
    await settle();
    expect(menu.style.top).toBe('');
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(false);
    document.body.classList.remove('is-walking');                      // back to the fly camera: the top again
    await settle();
    expect(menu.style.top).toBe(pushed);
    menuTouch.hidden = false;                                          // the front end's menu pad shown: the dock
    await settle();
    expect(menu.style.top).toBe('');
    overlay!.dispose(); overlay = null;
    menuTouch.hidden = true;
    await settle();
    expect(menu.style.top).toBe('');                                   // the dispose stops the watch
  });

  it('F2 (the merge controller\'s rule): pushed below the bar, the page\'s panel, controls and tip start below the button', () => {
    layout(rect(8, 8, 618, 38), rect(310, 8, 56, 44));
    const menu = mount();
    const pushedTop = 8 + 38 + TOUCH_MENU_BAR_GAP_ADAPTATION;
    expect(menu.style.top).toBe(`${pushedTop}px`);
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(true);
    // The button's box as placed (its height kept): the panel and the rest start one gap under its bottom.
    expect(document.documentElement.style.getPropertyValue('--mu-touch-menu-clear')).toBe(`${pushedTop + 44 + TOUCH_MENU_BAR_GAP_ADAPTATION}px`);
  });

  it('F2: not pushed (no bar, or one it does not cover), nothing on the page moves; the dispose takes the class away', () => {
    layout(rect(8, 8, 200, 38), rect(310, 8, 56, 44));
    mount();
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--mu-touch-menu-clear')).toBe('');
    overlay!.dispose(); overlay = null;
    document.body.innerHTML = '<canvas id="front-end"></canvas>';
    layout(rect(8, 8, 618, 38), rect(310, 8, 56, 44));
    mount();
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(true);
    overlay!.dispose(); overlay = null;
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--mu-touch-menu-clear')).toBe('');
  });

  it('the review\'s F1: on a sideways phone the panel\'s body keeps the page\'s limit too -- the smaller of the two', () => {
    const css = readFileSync(resolve(fileURLToPath(import.meta.url), '../../../src/modern/overlay/overlay.css'), 'utf-8');
    const block = /@media[^{]*\(pointer: coarse\)[^{]*\(orientation: landscape\)[^{]*\(max-height: 500px\)[^{]*\{([\s\S]*?)\n\}/.exec(css);
    expect(block, 'a sideways-phone block in overlay.css').not.toBeNull();
    // LATER 209: only while the touch layer is drawn -- with a pad connected (`.pad-on`) there is no row to clear.
    expect(block![1]).toMatch(new RegExp(`body\\.${MENU_BELOW_BAR_CLASS}:not\\(\\.pad-on\\) #panel \\.s2u-overlay__body[^{]*\\{[^}]*max-height:\\s*min\\(`));
    expect(block![1]).toMatch(/55vh - var\(--mu-touch-menu-clear\)/);
    expect(css, 'the height under the Menu holds with a pad too').toMatch(new RegExp(`\\nbody\\.${MENU_BELOW_BAR_CLASS} #panel \\.s2u-overlay__body, body\\.${MENU_BELOW_BAR_CLASS} #controls \\.s2u-overlay__body \\{ max-height: calc\\(100dvh - var\\(--mu-touch-menu-clear\\) - 16px\\); \\}`));
  });

  // LATER 198 (the merge controller's product-track call, 2026-10-21): pushed below the bar on a short sideways phone while
  // flying, the panel kept 92 px between the button's clear line (106) and the touch layer's row (55vh - 8: 198); the
  // button docks there as it does walking, so the panel keeps the bar's foot.
  it('LATER 198: on a short sideways phone the test room\'s flying touch Menu docks in the bottom band, as walking', () => {
    const css = readFileSync(resolve(fileURLToPath(import.meta.url), '../../../src/mobileControls.css'), 'utf-8');
    const block = /@media[^{]*\(pointer: coarse\)[^{]*\(orientation: landscape\)[^{]*\(max-height: 500px\)[^{]*\{([\s\S]*?)\n\}/.exec(css);
    expect(block, 'a sideways-phone block in mobileControls.css').not.toBeNull();
    expect(block![1]).toMatch(/body\.test-room\.touch:not\(\.is-walking\):not\(\.pad-on\) > \.mu-touch-menu[^{]*\{[^}]*top: auto;[^}]*bottom: calc\(var\(--tw-b, 0px\) \+ var\(--mobile-controls-height\) - 60px\)/);
    // The review's F1: right of the centre, clear of the fly stick zone (the left half's bottom 45vh, `../../src/styles.css`).
    expect(block![1]).toMatch(/left: calc\(50% \+ 8px\);\s*transform: none;/);
  });

  // LATER 176 (the merge controller's product-track call, 2026-10-21): on a narrow screen the forge's docks are drawers
  // over the viewport, and the touch Menu pushed below the toolbar sat over the left one's top; there the docks start
  // at the overlay's clear line. Wide screens keep the docks under the toolbar (no rule outside the narrow block).
  it('LATER 176: in the forge\'s narrow layout the docks start below the pushed touch Menu, and only there', () => {
    const css = readFileSync(resolve(fileURLToPath(import.meta.url), '../../../src/forge/forge.css'), 'utf-8').replace(/\r\n/g, '\n');
    const block = /@media \(max-width: 760px\) \{([\s\S]*?)\n\}/.exec(css);
    expect(block, 'the forge\'s 760 px block').not.toBeNull();
    expect(block![1]).toMatch(new RegExp(`body\\.${MENU_BELOW_BAR_CLASS} \\.fx-dock \\{ top: var\\(--mu-touch-menu-clear\\); \\}`));
    expect(css.replace(block![0], ''), 'nothing outside the narrow block').not.toMatch(new RegExp(`${MENU_BELOW_BAR_CLASS}[^{]*\\.fx-dock`));
  });

  it('F2: the sheet starts #panel, #controls and #mobile-tip at the clear line under the class, over the page\'s own tops', () => {
    const css = readFileSync(resolve(fileURLToPath(import.meta.url), '../../../src/modern/overlay/overlay.css'), 'utf-8');
    for (const id of ['panel', 'controls', 'mobile-tip']) {
      expect(css).toMatch(new RegExp(`body\\.${MENU_BELOW_BAR_CLASS} #${id}[^{]*\\{[^}]*top:\\s*var\\(--mu-touch-menu-clear\\)`));
    }
  });
});

/**
 * A page's own top bar marked `data-mu-top-bar` (the forge's toolbar, `header.fx-top`) is kept clear as `#site-links` is:
 * B103's slot, where the forge's Save sat under the Menu on a host whose browser reports touch points (`maxTouchPoints`
 * 10, a fine pointer), so `forgeEditor.spec`'s download click was intercepted. A browser adaptation (OT.R28).
 */
describe('the touch Menu button keeps clear of a page\'s marked top bar', () => {
  function markedBar(box: { box: DOMRect }): HTMLElement {
    const header = document.createElement('header');
    header.setAttribute('data-mu-top-bar', '');
    header.getBoundingClientRect = () => box.box;
    document.body.prepend(header);
    vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLButtonElement) {
      return this.classList.contains('mu-touch-menu') ? rect(310, 8, 56, 44) : rect(0, 0, 0, 0);
    });
    return header;
  }

  it('over a marked bar it would cover, it drops below the bar by the gap', () => {
    markedBar({ box: rect(0, 0, 1280, 52) });                           // the forge's toolbar, the full width
    expect(mount().style.top).toBe(`${52 + TOUCH_MENU_BAR_GAP_ADAPTATION}px`);
  });

  it('the marked bar is watched: hidden (no box) the button goes back, shown again it drops', () => {
    const bar = { box: rect(0, 0, 1280, 52) };
    const header = markedBar(bar);
    const menu = mount();
    expect(observers.map((o) => o.watched)).toEqual([[header]]);
    bar.box = rect(0, 0, 0, 0);
    observers[0]!.cb();
    expect(menu.style.top).toBe('');
    bar.box = rect(0, 0, 1280, 52);
    observers[0]!.cb();
    expect(menu.style.top).toBe(`${52 + TOUCH_MENU_BAR_GAP_ADAPTATION}px`);
  });

  it('the forge marks its toolbar', () => {
    const page = readFileSync(resolve(fileURLToPath(import.meta.url), '../../../src/forge/page.ts'), 'utf-8');
    expect(page).toMatch(/const top = el\(doc, 'header', 'fx-top'\);\s*\n\s*top\.setAttribute\('data-mu-top-bar', ''\);/);
  });
});

describe('saved touch Menu placement', () => {
  beforeEach(() => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(600);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(800);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600);
    layout(null, rect(310, 8, 56, 44));
  });
  it('applies a saved Menu position on mount and follows Save and Reset without remounting', () => {
    saveMobileLayout(decodeLayout(JSON.stringify({ version: 1, landscape: { 'touch-menu': { x: 0.5, y: 0.25 } } })));
    const menu = mount();
    expect(menu.id).toBe('touch-menu');
    expect(menu.style.left).toBe('372px');
    expect(menu.style.top).toBe('185px');
    const next = readMobileLayout();
    next.landscape['touch-menu'] = { x: 1, y: 1 };
    saveMobileLayout(next);
    expect(menu.style.left).toBe('736px');
    expect(menu.style.top).toBe('548px');
    saveMobileLayout(decodeLayout(null));
    expect(menu.style.left).toBe('');
    expect(menu.style.top).toBe('');
  });
  it("reads another frame's save through storage and switches orientations on resize", () => {
    const menu = mount();
    localStorage.setItem(MOBILE_LAYOUT_KEY, JSON.stringify({ version: 1, landscape: { 'touch-menu': { x: 0, y: 0 } }, portrait: { 'touch-menu': { x: 1, y: 1 } } }));
    window.dispatchEvent(new StorageEvent('storage', { key: MOBILE_LAYOUT_KEY }));
    expect(menu.style.left).toBe('8px');
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(600);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    window.dispatchEvent(new Event('resize'));
    expect(menu.style.left).toBe('736px');
    expect(menu.style.top).toBe('548px');
  });
});

/**
 * A player's report (2026-12-09, a photo of the briefing room on a touch-screen laptop played with a controller): the
 * touch Menu sat over the game list with no way to clear it -- the browser reports touch points, so the button is shown,
 * and a connected pad hid only the touch pad, never the button. Hiding it while a pad that HAS the opening button is
 * connected was the first answer; its review's finding: having the button is not its reaching the page (on Windows the
 * Xbox Guide button is the Game Bar's), so on the report's own set-up that hid the only way in. The rule now (the
 * controller's product-track call): the last input surface used decides -- hidden only while a pad with the opening
 * button is connected and the last input was a pad button going down on such a pad; any pointer on the page (touch, pen
 * or mouse) shows it again. A browser adaptation (OT.R28): nothing of the game.
 */
describe('the touch Menu button follows the last input surface used', () => {
  /**
   * A connected standard pad of `count` buttons, `held` down: 17 has the centre button (16, the opening button's
   * default), 16 has none.
   */
  const pad = (count = 17, ...held: number[]): PadLike => ({
    id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: count }, (_, j) => (held.includes(j) ? { pressed: true, value: 1 } : { pressed: false, value: 0 })),
  });
  /** A connected standard pad at `index` of `count` buttons, `held` down (value 1), and `set` buttons given as they are. */
  const padAt = (index: number, count: number, held: number[], set: Record<number, { pressed: boolean; value: number }> = {}): PadLike => ({
    ...pad(count, ...held), index,
    buttons: pad(count, ...held).buttons.map((b, j) => set[j] ?? b),
  });
  let pads: PadLike[] = [];
  function mountWithPads(): HTMLButtonElement {
    overlay = mountOverlay(document, {
      nav: { getGamepads: () => pads }, session: fakeSession(), state: fakeLauncher('in-game'),
      adapters: (d, r) => overlayAdapters(d, window, r), frame: () => 0, cancelFrame: () => {}, motion: false,
    });
    const menu = document.querySelector<HTMLButtonElement>('.mu-touch-menu');
    expect(menu, 'the touch Menu button, in a touch page').not.toBeNull();
    return menu!;
  }
  /** A `pointerdown` of `type` on the page's canvas (jsdom has no PointerEvent: a MouseEvent given a `pointerType`). */
  function pointer(type: 'touch' | 'pen' | 'mouse'): void {
    const e = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'pointerType', { value: type });
    document.getElementById('front-end')!.dispatchEvent(e);
  }
  /** One frame with `next` as the pads' read. */
  function frame(next: PadLike[]): void { pads = next; overlay!.poll(); }
  beforeEach(() => { pads = []; });

  it('shown with no controller; still shown once one is connected; hidden at its first button press; shown when unplugged', () => {
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    frame([]);
    expect(menu.hidden).toBe(false);
    frame([pad()]);
    expect(menu.hidden, 'connected, no press yet').toBe(false);
    frame([pad(17, 0)]);
    expect(menu.hidden, 'a pad button went down').toBe(true);
    frame([]);
    expect(menu.hidden).toBe(false);
  });

  it('the trap: a pad with the opening button connected but no pad button pressed yet keeps the touch Menu shown', () => {
    // On the report's own set-up the Guide button is the system's (Game Bar), so the pad cannot open the overlay; the
    // pad's having that button is no reason to take the screen's way in away.
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    for (let i = 0; i < 5; i++) frame([pad()]);
    expect(menu.hidden).toBe(false);
  });

  it('a controller already connected at the mount: the button starts shown, hides at the first press, shows when it goes', () => {
    layout(null, rect(310, 8, 56, 44));
    pads = [pad()];
    const menu = mountWithPads();
    expect(menu.isConnected).toBe(true);
    expect(menu.hidden, 'no pad press seen yet').toBe(false);
    frame([pad()]);
    expect(menu.hidden).toBe(false);
    frame([pad(17, 3)]);
    expect(menu.hidden).toBe(true);
    frame([]);
    expect(menu.hidden).toBe(false);
  });

  it('a pad button going down hides it -- any button, not only the opening one', () => {
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    frame([pad()]);
    expect(menu.hidden).toBe(false);
    frame([pad(17, 12)]);                                              // the d-pad's up
    expect(menu.hidden).toBe(true);
  });

  it('a touch on the page shows it again (a page handler stopping the event cannot swallow it); the next pad press hides it again', () => {
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    const canvas = document.getElementById('front-end')!;
    const swallow = (e: Event): void => { e.stopPropagation(); };
    canvas.addEventListener('pointerdown', swallow);
    frame([pad()]);
    frame([pad(17, 0)]);
    expect(menu.hidden).toBe(true);
    pointer('touch');
    expect(menu.hidden, 'shown at once, before the next frame').toBe(false);
    frame([pad(17, 0)]);                                               // the same button still held: no new press
    expect(menu.hidden).toBe(false);
    frame([pad()]);
    frame([pad(17, 0)]);                                               // pressed again
    expect(menu.hidden).toBe(true);
    canvas.removeEventListener('pointerdown', swallow);
  });

  it('the review\'s F1: a mouse is an input surface too -- a mouse pointerdown shows it, as a pen\'s does', () => {
    // A page that is a touch page only by `maxTouchPoints` (a touch-screen laptop used by its trackpad), a pad whose centre
    // button the system takes: a pad press hid the Menu, and a mouse player had no way back but a reload.
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    frame([pad()]);
    frame([pad(17, 0)]);
    expect(menu.hidden).toBe(true);
    pointer('mouse');
    expect(menu.hidden, 'a mouse pointerdown').toBe(false);
    frame([pad()]);
    frame([pad(17, 0)]);
    expect(menu.hidden).toBe(true);
    pointer('pen');
    expect(menu.hidden).toBe(false);
  });

  it('the review\'s F3: only a press on a pad that has the opening button hides it, not one on a pad beside it without', () => {
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    const both = (small: number[], big: number[]): PadLike[] => [padAt(0, 16, small), padAt(1, 17, big)];
    frame(both([], []));
    expect(menu.hidden).toBe(false);
    frame(both([0], []));                                             // the 16-button pad: it cannot open the overlay
    expect(menu.hidden, 'a press on the pad without the opening button').toBe(false);
    frame(both([], []));
    frame(both([], [0]));                                             // the 17-button pad
    expect(menu.hidden).toBe(true);
  });

  it('the review\'s F2: an analogue button flickering at a fraction (1/255) never hides it; a firm analogue press does', () => {
    // The WebHID pressure pad (`src/pressurePad.ts` `pressureReport`) reports `pressed: value > 0` on its pressure channels.
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    const flick = (on: boolean): PadLike => padAt(0, 17, [], { 7: on ? { pressed: true, value: 1 / 255 } : { pressed: false, value: 0 } });
    frame([pad()]);
    frame([pad(17, 0)]);
    expect(menu.hidden).toBe(true);
    pointer('touch');
    expect(menu.hidden).toBe(false);
    for (let i = 0; i < 6; i++) {
      frame([flick(i % 2 === 0)]);
      expect(menu.hidden, `the flicker's frame ${i}`).toBe(false);
    }
    frame([padAt(0, 17, [], { 7: { pressed: true, value: 1 } })]);  // a firm press on the same button
    expect(menu.hidden).toBe(true);
  });

  it('a button already held at the mount, then a touch: shown, and no re-hide while it stays held', () => {
    layout(null, rect(310, 8, 56, 44));
    pads = [pad(17, 0)];
    const menu = mountWithPads();
    frame([pad(17, 0)]);
    expect(menu.hidden, 'held since the mount: no press').toBe(false);
    pointer('touch');
    for (let i = 0; i < 3; i++) frame([pad(17, 0)]);
    expect(menu.hidden).toBe(false);
    frame([pad()]);
    frame([pad(17, 0)]);                                              // let go and pressed again: a press
    expect(menu.hidden).toBe(true);
  });

  it('a touch on the page while the overlay is open: shown once the overlay closes', () => {
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    frame([pad()]);
    frame([pad(17, 0)]);
    frame([pad()]);
    expect(menu.hidden).toBe(true);
    overlay!.open();
    expect(overlay!.isOpen()).toBe(true);
    pointer('touch');
    frame([pad()]);
    overlay!.close();
    expect(overlay!.isOpen()).toBe(false);
    frame([pad()]);
    expect(menu.hidden).toBe(false);
  });

  it('the pad unplugged: shown, and a re-plug starts shown until a press', () => {
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    frame([pad()]);
    frame([pad(17, 0)]);
    expect(menu.hidden).toBe(true);
    frame([]);
    expect(menu.hidden).toBe(false);
    frame([pad()]);
    expect(menu.hidden, 're-plugged: the last press forgotten').toBe(false);
    frame([pad(17, 1)]);
    expect(menu.hidden).toBe(true);
  });

  it('a controller with no opening button (no centre button: 16 buttons) leaves the button shown, pressed or not', () => {
    layout(null, rect(310, 8, 56, 44));
    pads = [pad(16)];
    const menu = mountWithPads();
    frame([pad(16)]);
    expect(menu.hidden).toBe(false);
    frame([pad(16, 0)]);
    expect(menu.hidden).toBe(false);
  });

  it('the opening button rebound beyond the pad\'s buttons: shown at once; rebound back, shown until the next press', () => {
    layout(null, rect(310, 8, 56, 44));
    const menu = mountWithPads();
    frame([pad()]);
    frame([pad(17, 0)]);
    expect(menu.hidden).toBe(true);
    saveOverlayButton(17);                                             // a button this pad has not: it cannot open the overlay
    expect(menu.hidden, 'the binding change re-evaluated, no frame needed').toBe(false);
    saveOverlayButton(OVERLAY_HOME_BUTTON);
    expect(menu.hidden).toBe(false);
    frame([pad()]);
    frame([pad(17, 0)]);
    expect(menu.hidden).toBe(true);
  });

  it('pushed below a bar: hidden, the page\'s panel goes back up; shown again (unplugged or touched), pushed below the bar again', () => {
    layout(rect(8, 8, 618, 38), rect(310, 8, 56, 44));
    const menu = mountWithPads();
    const pushedTop = 8 + 38 + TOUCH_MENU_BAR_GAP_ADAPTATION;
    expect(menu.style.top).toBe(`${pushedTop}px`);
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(true);
    frame([pad()]);
    frame([pad(17, 0)]);
    expect(menu.hidden).toBe(true);
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--mu-touch-menu-clear')).toBe('');
    frame([]);
    expect(menu.hidden).toBe(false);
    expect(menu.style.top).toBe(`${pushedTop}px`);
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(true);
    frame([pad()]);
    frame([pad(17, 0)]);
    expect(menu.hidden).toBe(true);
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(false);
    pointer('touch');
    expect(menu.hidden).toBe(false);
    expect(menu.style.top).toBe(`${pushedTop}px`);
    expect(document.body.classList.contains(MENU_BELOW_BAR_CLASS)).toBe(true);
  });

  it('the dispose removes the page\'s touch listener it added (capture phase)', () => {
    layout(null, rect(310, 8, 56, 44));
    const on = vi.spyOn(document, 'addEventListener');
    const off = vi.spyOn(document, 'removeEventListener');
    mountWithPads();
    const added = on.mock.calls.find(([type, , o]) => type === 'pointerdown' && (o === true || (typeof o === 'object' && o?.capture === true)));
    expect(added, 'a capture-phase pointerdown listener on a touch page').toBeDefined();
    overlay!.dispose(); overlay = null;
    expect(off.mock.calls.some(([type, fn, o]) => type === 'pointerdown' && fn === added![1] && (o === true || (typeof o === 'object' && o?.capture === true)))).toBe(true);
  });

  it('a page with no touch (a fine pointer, no touch points) has no button and listens for no touch, controller or not', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    const on = vi.spyOn(document, 'addEventListener');
    overlay = mountOverlay(document, {
      nav: { getGamepads: () => pads }, session: fakeSession(), state: fakeLauncher('in-game'),
      adapters: (d, r) => overlayAdapters(d, window, r), frame: () => 0, cancelFrame: () => {}, motion: false,
    });
    overlay.poll();
    expect(document.querySelector('.mu-touch-menu')).toBeNull();
    frame([pad()]);
    frame([pad(17, 0)]);
    frame([]);
    pointer('touch');
    expect(document.querySelector('.mu-touch-menu')).toBeNull();
    expect(on.mock.calls.some(([type]) => type === 'pointerdown')).toBe(false);
  });
});
