// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FULLSCREEN_BAR_VAR, FULLSCREEN_WORDS, REPLAY_FULLSCREEN_REACH_PX_ADAPTATION, REPLAY_FULLSCREEN_SHOW_MS_ADAPTATION,
  fullScreenSupported, mountFullScreen, type FullScreen,
} from '../../../src/modern/replays/fullScreen';

/**
 * REPLAY-FULLSCREEN (`src/modern/replays/fullScreen.ts`; a browser adaptation, product track): the button asks the
 * browser for full screen on the viewer's main column and leaves it again; the state is the document's (the browser's
 * own Escape included); in full screen the bar and the camera strip are marked hidden unless the pointer reaches them, a
 * key was just pressed, the focus is inside, or the caller holds them. jsdom has no full screen and lays nothing out:
 * the test plays the document's part and the boxes.
 */

/** The document's full-screen part, played: `fullscreenElement`, `fullscreenEnabled`, the two requests and the event. */
function playFullScreen(enabled = true): { el: () => Element | null; request: ReturnType<typeof vi.fn>; exit: ReturnType<typeof vi.fn>; refuse: (on: boolean) => void } {
  let current: Element | null = null;
  let refused = false;
  const change = (to: Element | null): Promise<void> => {
    if (refused) return Promise.reject(new TypeError('refused'));
    current = to;
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  };
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => enabled });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => current });
  const exit = vi.fn(() => change(null));
  const request = vi.fn(function (this: Element) { return change(this); });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { configurable: true, value: request });
  return { el: () => current, request, exit, refuse: (on) => { refused = on; } };
}

const box = (left: number, top: number, right: number, bottom: number): DOMRect =>
  ({ left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top }) as DOMRect;
const SHOW = REPLAY_FULLSCREEN_SHOW_MS_ADAPTATION, REACH = REPLAY_FULLSCREEN_REACH_PX_ADAPTATION;

describe('the full screen', () => {
  let main: HTMLElement;
  let bar: HTMLElement;
  let strip: HTMLElement;
  let fs: FullScreen;
  let page: ReturnType<typeof playFullScreen>;
  let clock: number;
  let hold: boolean;
  let holdBar: boolean;
  const marks = (): string[] => ['data-fullscreen', 'data-bar-hidden', 'data-top-hidden', 'data-still'].filter((m) => main.hasAttribute(m));
  const point = (x: number, y: number, type = 'pointermove'): void => { main.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y })); };
  /** Into full screen with the entry's showing run out, the pointer nowhere: both hidden. */
  const enterQuiet = (): void => { fs.toggle(); clock += SHOW; fs.render(); };

  beforeEach(() => {
    document.body.innerHTML = '<div class="cx-replay__main"><div class="strip"><button>Free</button></div><div class="bar"><button>Play</button></div></div>';
    main = document.body.firstElementChild as HTMLElement;
    strip = main.querySelector<HTMLElement>('.strip')!;
    bar = main.querySelector<HTMLElement>('.bar')!;
    // a 1600 x 1000 screen: the bar the last 140 px, the strip a box at the top right
    main.getBoundingClientRect = () => box(0, 0, 1600, 1000);
    bar.getBoundingClientRect = () => box(0, 860, 1600, 1000);
    strip.getBoundingClientRect = () => box(1200, 16, 1584, 60);
    page = playFullScreen();
    clock = 10_000;
    hold = false;
    holdBar = false;
    fs = mountFullScreen(main, { now: () => clock, hold: () => hold, holdBar: () => holdBar, bar, top: strip });
    bar.append(fs.button);
  });
  afterEach(() => {
    fs.dispose();
    for (const k of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen'] as const) delete (document as unknown as Record<string, unknown>)[k];
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)['requestFullscreen'];
  });

  it('supported only where the document allows it and the element can ask', () => {
    expect(fullScreenSupported(main)).toBe(true);
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => false });
    expect(fullScreenSupported(main)).toBe(false);
  });

  it('the button asks for full screen on the column and leaves it again; its words and pressed state follow', () => {
    expect(fs.button.type).toBe('button');
    expect(fs.button.hasAttribute('data-fullscreen')).toBe(true);
    expect(fs.button.getAttribute('aria-label')).toBe(FULLSCREEN_WORDS.enter);
    expect(fs.button.title).toBe(FULLSCREEN_WORDS.enter);
    expect(fs.button.getAttribute('aria-pressed')).toBe('false');
    fs.button.click();
    expect(page.request).toHaveBeenCalledTimes(1);
    expect(page.el()).toBe(main);
    fs.render();
    expect(fs.active()).toBe(true);
    expect(fs.button.getAttribute('aria-label')).toBe(FULLSCREEN_WORDS.leave);
    expect(fs.button.getAttribute('aria-pressed')).toBe('true');
    expect(main.hasAttribute('data-fullscreen')).toBe(true);
    fs.button.click();
    expect(page.exit).toHaveBeenCalledTimes(1);
    fs.render();
    expect(fs.active()).toBe(false);
    expect(fs.button.getAttribute('aria-label')).toBe(FULLSCREEN_WORDS.enter);
    expect(marks()).toEqual([]);
  });

  it('a mouse press on the button takes no focus, as the transport\'s buttons', () => {
    const press = new MouseEvent('mousedown', { cancelable: true });
    fs.button.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  it('the browser\'s own Escape: the state is read from the document, never kept apart from it', async () => {
    fs.toggle();
    fs.render();
    expect(fs.active()).toBe(true);
    await document.exitFullscreen();                          // the browser leaves it, not this page
    fs.render();
    expect(fs.active()).toBe(false);
    expect(fs.button.getAttribute('aria-pressed')).toBe('false');
    expect(marks()).toEqual([]);
  });

  it('a refusal leaves the page as it was, and throws nothing', async () => {
    page.refuse(true);
    expect(() => fs.toggle()).not.toThrow();
    await Promise.resolve();
    fs.render();
    expect(fs.active()).toBe(false);
    expect(marks()).toEqual([]);
    const hint = main.querySelector<HTMLElement>('[data-fullscreen-hint]')!;
    expect(hint?.textContent).toContain('Click or tap');
    expect(hint.getAttribute('role')).toBe('status');
    clock += SHOW;
    fs.render();
    expect(hint.isConnected).toBe(false);
  });

  it('out of full screen nothing is ever hidden, however long nothing moves', () => {
    clock += SHOW * 10;
    fs.render();
    expect(marks()).toEqual([]);
  });

  it('entering shows the bar and the strip for a moment, then both hide and the still pointer is not drawn', () => {
    fs.toggle();
    fs.render();
    expect(marks()).toEqual(['data-fullscreen']);
    clock += SHOW - 1;
    fs.render();
    expect(marks()).toEqual(['data-fullscreen']);
    clock += 1;
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden', 'data-top-hidden', 'data-still']);
  });

  it('the bar shows while the pointer is within reach of its top, the strip while within reach of its box; each alone', () => {
    enterQuiet();
    point(800, 860 - REACH - 1);                              // one pixel short of the bar's reach
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden', 'data-top-hidden']);   // moved: the pointer is drawn
    point(800, 860 - REACH);
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-top-hidden']);
    point(800, 990);                                          // on the bar itself
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-top-hidden']);
    point(1300, 40);                                          // on the strip
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden']);
    point(1200 - REACH, 60 + REACH);                          // the reach's corner
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden']);
    point(1200 - REACH - 1, 40);                              // left of it: the top edge alone does not show the strip
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden', 'data-top-hidden']);
  });

  it('keeps an out-of-flow clip picker reachable above an inset bar until the pointer leaves it', () => {
    enterQuiet();
    bar.getBoundingClientRect = () => box(360, 820, 1240, 960);
    const choice = document.createElement('button');
    bar.append(choice);
    point(800, 900);
    fs.render();
    expect(main.hasAttribute('data-bar-hidden')).toBe(false);
    choice.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 800, clientY: 520 }));
    clock += SHOW;
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-top-hidden']);
    point(200, 520);
    fs.render();
    expect(main.hasAttribute('data-bar-hidden')).toBe(true);
    point(800, 820 - REACH);
    fs.render();
    expect(main.hasAttribute('data-bar-hidden')).toBe(false);
  });

  it('a press counts as the pointer; the pointer leaving the column hides both', () => {
    enterQuiet();
    point(800, 900, 'pointerdown');
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-top-hidden']);
    main.dispatchEvent(new MouseEvent('pointerleave'));
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden', 'data-top-hidden']);
  });

  it('only a key in the viewer shows both for a moment, so a seek or a camera\'s key shows where it landed', () => {
    enterQuiet();
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ' }));
    fs.render();
    expect(main.hasAttribute('data-bar-hidden')).toBe(true);
    bar.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ', bubbles: true }));
    fs.render();
    expect(marks()).toEqual(['data-fullscreen']);
    clock += SHOW;
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden', 'data-top-hidden', 'data-still']);
  });

  it('the focus inside the bar or the strip keeps that one shown (a key\'s or the pad\'s walk)', () => {
    enterQuiet();
    bar.querySelector('button')!.focus();
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-top-hidden']);
    strip.querySelector('button')!.focus();
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden']);
  });

  it('the caller\'s hold shows both (a touch screen); its bar hold the bar alone (a clip exporting)', () => {
    enterQuiet();
    hold = true;
    fs.render();
    expect(marks()).toEqual(['data-fullscreen']);
    hold = false;
    holdBar = true;
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-top-hidden']);
    holdBar = false;
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden', 'data-top-hidden', 'data-still']);
  });

  it('the pointer is drawn again when it moves; a move at the same place is the browser\'s own and is no movement', () => {
    enterQuiet();
    point(800, 400);
    fs.render();
    expect(main.hasAttribute('data-still')).toBe(false);
    clock += SHOW;
    fs.render();
    expect(main.hasAttribute('data-still')).toBe(true);
    point(800, 400);                                          // what lies under a resting pointer changed: not a movement
    fs.render();
    expect(main.hasAttribute('data-still')).toBe(true);
    point(801, 400);
    fs.render();
    expect(main.hasAttribute('data-still')).toBe(false);
  });

  it('without a bar or a strip to measure: the screen\'s foot and its top edge', () => {
    fs.dispose();
    fs = mountFullScreen(main, { now: () => clock });
    enterQuiet();
    point(800, 1000 - REACH);
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-top-hidden']);
    point(800, REACH);
    fs.render();
    expect(marks()).toEqual(['data-fullscreen', 'data-bar-hidden']);
  });

  it('the bar\'s height is set on the column as it changes, and taken away with it', () => {
    let seen: (() => void) | null = null;
    const observed: Element[] = [];
    const disconnect = vi.fn();
    (window as unknown as Record<string, unknown>)['ResizeObserver'] = class {
      constructor(run: () => void) { seen = run; }
      observe(el: Element): void { observed.push(el); }
      disconnect(): void { disconnect(); }
    };
    try {
      const withBar = mountFullScreen(main, { bar });
      expect(observed).toEqual([bar]);
      seen!();
      expect(main.style.getPropertyValue(FULLSCREEN_BAR_VAR)).toBe('140px');
      bar.getBoundingClientRect = () => box(0, 795.6, 1600, 1000);   // the clip panel opened
      seen!();
      expect(main.style.getPropertyValue(FULLSCREEN_BAR_VAR)).toBe('204px');
      withBar.dispose();
      expect(disconnect).toHaveBeenCalled();
      expect(main.style.getPropertyValue(FULLSCREEN_BAR_VAR)).toBe('');
    } finally {
      delete (window as unknown as Record<string, unknown>)['ResizeObserver'];
    }
  });

  it('dispose leaves full screen, takes the button and the marks away, and hears nothing more', () => {
    enterQuiet();
    expect(marks()).toHaveLength(4);
    fs.dispose();
    expect(page.exit).toHaveBeenCalledTimes(1);
    expect(page.el()).toBeNull();
    expect(fs.button.isConnected).toBe(false);
    expect(marks()).toEqual([]);
    fs.toggle();
    fs.button.click();
    expect(page.request).toHaveBeenCalledTimes(1);
    point(800, 990);
    fs.render();
    expect(marks()).toEqual([]);
  });

  it('dispose out of full screen asks the browser for nothing', () => {
    fs.dispose();
    expect(page.exit).not.toHaveBeenCalled();
  });
});
