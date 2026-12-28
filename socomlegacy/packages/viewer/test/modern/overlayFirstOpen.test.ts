// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mountOverlay, overlayRamp, type Overlay, type OverlayOptions } from '../../src/modern/overlay/index';
import { FIRST_LOAD_LIMIT_MS_ADAPTATION, FIRST_LOAD_MARK_DELAY_MS_ADAPTATION } from '../../src/firstLoadVeil';
import type { PadLike } from '../../src/gamepad';
import { fakeLauncher, fakeSession } from './lobbies/fixtures';

/**
 * FIRST-LOAD-VEIL (LATER 3151), its second case: the overlay's first open -- the Xbox (Guide) button, the round's START
 * menu's SHOW LAUNCHER, the touch Menu, PLAYER NAME's profiles for a new name (the owner's "new account or press
 * xbox menu"). The frame is made at that open and its sheets are links just put into it, so the console stood unstyled
 * and unplaced over the game until they came, while the open's 220 ms fade ran out under it. Now the game behind dims and
 * blurs at the press as before, and the console stays out of sight until its sheets and fonts are in and it has been laid
 * out with them; then the open's own fade runs, whole. An open after that waits for nothing. A browser adaptation with no
 * original (OT.R28, OT.R60).
 */
const HOME = 16;
const OPEN_DONE = overlayRamp('open', 0, false).ms;
const CLOSE_DONE = overlayRamp('closed', 1, false).ms;
const FRAMES = 16 * 4;

interface FakePad extends PadLike { buttons: { pressed: boolean; value: number; touched: boolean }[]; axes: number[] }
const fakePad = (): FakePad => ({
  id: 'Test pad (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })),
} as FakePad);

let overlay: Overlay | null = null;
let pad: FakePad;
let sheet: HTMLLinkElement;
/** The overlay's own rules, put in the page as Vite's development server puts them: the frame copies them at its making. */
const OVERLAY_CSS = readFileSync(resolve(import.meta.dirname, '../../src/modern/overlay/overlay.css'), 'utf-8');
let rules: HTMLStyleElement;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', (async () => new Response('{}', { status: 503 })) as typeof fetch);
  document.body.innerHTML = '<canvas id="front-end"></canvas>';
  // The game page's own sheet: its copy in the frame is a link of its own, not in until it says so (jsdom fetches none).
  sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = '/assets/styles-abc.css';
  document.head.append(sheet);
  rules = document.createElement('style');
  rules.textContent = OVERLAY_CSS;
  document.head.append(rules);
  pad = fakePad();
  localStorage.clear();
});
afterEach(() => { overlay?.dispose(); overlay = null; sheet.remove(); rules.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ''; localStorage.clear(); });

const mount = (o: Partial<OverlayOptions> = {}): Overlay =>
  (overlay = mountOverlay(document, { nav: { getGamepads: () => [pad] }, session: fakeSession('signed-out'), state: fakeLauncher('in-game'), frame: () => 0, cancelFrame: () => {}, now: () => Date.now(), ...o }));
const frame = (): HTMLIFrameElement => document.querySelector<HTMLIFrameElement>('iframe.mu-overlay-frame')!;
const inner = (): Document => frame().contentDocument!;
const consolePhase = (): string | undefined => inner().documentElement.dataset['overlayPhase'];
/**
 * Out of sight in the frame being drawn, by what the document computes: transparent, and with no transition on its way there
 * (the overlay's own rule fades the body, which showed it bare for 220 ms: PC 3's 13 frames, 2026-12-22).
 */
const concealed = (): boolean => {
  const s = inner().defaultView!.getComputedStyle(inner().body);
  return s.opacity === '0' && s.transition === 'none';
};
const veil = (): HTMLElement | null => document.querySelector('.mu-overlay-veil');
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
/** The frame's copy of the page's sheet arrives (or fails). */
const arrive = (type: 'load' | 'error' = 'load'): void => {
  const copy = inner().querySelector<HTMLLinkElement>('link[href="/assets/styles-abc.css"]')!;
  if (type === 'load') Object.defineProperty(copy, 'sheet', { configurable: true, value: {} });
  copy.dispatchEvent(new Event(type));
};

describe('the overlay\'s first open waits for its own look', () => {
  it('the press dims the game at once; the console stays out of sight until its sheets are in, then fades in whole', async () => {
    const o = mount();
    o.open();
    expect(o.isOpen()).toBe(true);
    expect(frame().dataset['phase']).toBe('opening');                          // the blur and the dim: the press answered
    expect(inner().querySelector('#stage .cx-crossbar')).not.toBeNull();       // drawn, unstyled
    expect(concealed()).toBe(true);
    expect(inner().body.style.pointerEvents).toBe('none');                     // nothing unseen can be pressed
    expect(consolePhase()).toBe('closed');
    await pass(OPEN_DONE + 500);
    expect(concealed()).toBe(true);                                            // the open's length alone shows nothing
    expect(consolePhase()).toBe('closed');
    arrive();
    await pass(FRAMES);
    expect(concealed()).toBe(false);
    expect(inner().defaultView!.getComputedStyle(inner().body).transition).toMatch(/^opacity /);   // it comes back by the open's own fade
    expect(inner().body.style.pointerEvents).toBe('');
    expect(consolePhase()).toBe('opening');                                    // its own fade, from its start
    await pass(OPEN_DONE);
    expect(consolePhase()).toBe('open');
    expect(veil()).toBeNull();
  });

  it('it shows as soon as its sheets are in: no frame is counted after them', async () => {
    mount().open();
    arrive();
    await pass(0);
    expect(concealed()).toBe(false);
    expect(consolePhase()).toBe('opening');
  });

  it('the spinner only once the wait is worth one, said to a screen reader, gone with the wait; the pointer passes it', async () => {
    mount().open();
    await pass(FIRST_LOAD_MARK_DELAY_MS_ADAPTATION - 20);
    expect(document.querySelector('.mu-overlay-veil__ring')).toBeNull();
    await pass(20);
    expect(document.querySelector('.mu-overlay-veil__ring')!.getAttribute('aria-hidden')).toBe('true');
    expect(veil()!.getAttribute('role')).toBe('status');
    expect(veil()!.textContent).toBe('Loading');
    arrive();
    await pass(FRAMES);
    expect(veil()).toBeNull();
  });

  it('the console is drawn again with its look on before it shows, so what it measures is measured with it', async () => {
    const o = mount();
    o.open();
    const render = vi.spyOn(o.console()!, 'render');
    await pass(300);
    expect(render).not.toHaveBeenCalled();
    render.mockImplementation(() => { expect(concealed()).toBe(true); });
    arrive();
    await pass(FRAMES);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('a sheet that fails, and one that never answers: it opens all the same, the second at the limit', async () => {
    mount().open();
    arrive('error');
    await pass(FRAMES);
    expect(concealed()).toBe(false);
    overlay!.dispose();
    mount().open();
    await pass(FIRST_LOAD_LIMIT_MS_ADAPTATION - 50);
    expect(concealed()).toBe(true);
    await pass(50 + OPEN_DONE);
    expect(concealed()).toBe(false);
    expect(consolePhase()).toBe('open');
  });

  it('every open after it is as it was: no wait, no spinner', async () => {
    const o = mount();
    o.open();
    arrive('error');                                                           // no sheet to show for it, and still never waited for again
    await pass(FRAMES + OPEN_DONE);
    o.close();
    await pass(CLOSE_DONE);
    o.open();
    expect(concealed()).toBe(false);
    expect(consolePhase()).toBe('opening');
    expect(veil()).toBeNull();
    await pass(OPEN_DONE);
    expect(consolePhase()).toBe('open');
  });

  it('closed while it waits: the game is the player\'s again after the close, no spinner left, and the next open waits again', async () => {
    const o = mount();
    o.open();
    await pass(FIRST_LOAD_MARK_DELAY_MS_ADAPTATION + 100);
    o.close();
    expect(veil()).toBeNull();
    expect(concealed()).toBe(true);                                            // never shown on its way out either
    await pass(CLOSE_DONE);
    expect(frame().hidden).toBe(true);
    arrive();
    await pass(FIRST_LOAD_LIMIT_MS_ADAPTATION);
    expect(o.console()).toBeNull();                                            // the wait that was ended opens nothing
    expect(frame().hidden).toBe(true);
    o.open();
    await pass(OPEN_DONE);
    expect(consolePhase()).toBe('open');
  });

  it('closed and opened again within the close: it waits on, and shows once the sheets are in', async () => {
    const o = mount();
    o.open();
    await pass(300);
    o.close();
    await pass(30);
    o.open();
    expect(concealed()).toBe(true);
    arrive();
    await pass(FRAMES + OPEN_DONE);
    expect(concealed()).toBe(false);
    expect(consolePhase()).toBe('open');
  });

  it('the pad is the console\'s only once the open has completed, the wait included', async () => {
    const o = mount();
    o.open();
    const S = o.console()!.ctl.S;
    const press = (b: number, on: boolean): void => { pad.buttons[b] = { pressed: on, value: on ? 1 : 0, touched: on }; o.poll(); };
    o.poll();
    press(13, true); press(13, false);
    expect(S.item[S.cat]).toBe(0);
    press(HOME, true); press(HOME, false);                                     // the opening button still closes it
    expect(o.isOpen()).toBe(false);
  });

  it('taken down while it waits: nothing is left on the page', async () => {
    mount().open();
    await pass(FIRST_LOAD_MARK_DELAY_MS_ADAPTATION + 10);
    overlay!.dispose();
    expect(veil()).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    await pass(FIRST_LOAD_LIMIT_MS_ADAPTATION);
    expect(veil()).toBeNull();
  });
});
