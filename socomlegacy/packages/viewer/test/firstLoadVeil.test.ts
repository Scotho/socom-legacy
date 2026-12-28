// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootConsole, type ConsolePage } from '../src/console/app';
import { sampleAdapters } from '../src/console/sampleAdapters';
import {
  dropFirstLoadVeil, FIRST_LOAD_FADE_MS_ADAPTATION, FIRST_LOAD_LIMIT_MS_ADAPTATION, FIRST_LOAD_MARK_DELAY_MS_ADAPTATION, FIRST_LOAD_VEIL_ID,
  firstLayoutPending, holdKeysUnderFirstLoadVeil,
} from '../src/firstLoadVeil';

/**
 * FIRST-LOAD-VEIL (LATER 3151; the owner, 2026-12-21: "a brief and mor eintentional first load of the web ui, maybe a
 * permant loading spin bundled into a soft fade in because as things are the first load gets all assets on the screen
 * unpositionined and snap jaringly", "i.e new account or press xbox menu"), its first case: a first visit with nothing
 * cached. The launcher's page (`index.html`) drew nothing until its scripts were in, then everything at once in the
 * fallback type, laid out again when the fonts came. Its veil is up from the page's first paint and goes once the
 * launcher's first drawing has its fonts. A returning visit, its files in the browser's cache, meets nothing of it: PC 3
 * timed 948 to 1105 ms to the launcher where it had been 311 to 399, the spinner on every visit (2026-12-22); the wait had
 * been counting frames, and the launcher's first ones are its slowest. The second case (the overlay's first open, and
 * START's hand-over) is `./modern/overlayFirstOpen.test.ts`'s and `./console/launch.test.ts`'s. A browser
 * adaptation with no original (OT.R28): nothing of the game. jsdom lays nothing out and runs no animation: what a
 * browser shows is `../e2e/consoleFirstLoad.spec.ts`'s.
 */
const here = dirname(fileURLToPath(import.meta.url));
const VIEWER = resolve(here, '..');
const HTML = readFileSync(resolve(VIEWER, 'index.html'), 'utf-8');
const parsed = new DOMParser().parseFromString(HTML, 'text/html');
const STYLE = (parsed.querySelector('head > style')?.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '');

const veil = (): HTMLElement | null => document.getElementById(FIRST_LOAD_VEIL_ID);
/**
 * The document's fonts, held: the face being fetched is in at `arrive()`, and `ask()` asks for another (a later draw's). The
 * set's own word, `status` and `ready`, never comes here: a browser gives it after its next layout, which at the launcher's
 * first frames was 22 to 69 ms behind the faces (2026-12-22), so nothing may wait on it.
 */
function heldFonts(): { arrive(): void; ask(): void } {
  let into: () => void = () => {};
  const faces: { status: string; loaded: Promise<void> }[] = [];
  const fonts = Object.assign(new EventTarget(), {
    status: 'loading', ready: new Promise<void>(() => {}),
    forEach: (f: (face: { status: string; loaded: Promise<void> }) => void): void => { faces.forEach((x) => f(x)); },
  });
  const ask = (): void => {
    const face = { status: 'loading', loaded: new Promise<void>((r) => { into = () => { face.status = 'loaded'; r(); }; }) };
    faces.push(face);
  };
  ask();
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  return { arrive: () => { into(); }, ask };
}
/** Whether the browser had drawn the spinner yet (its delay past), which jsdom's missing animations cannot say. */
const spinnerDrawn = (on: boolean): void => { veil()!.querySelector<HTMLElement>('.first-load-veil__mark')!.style.visibility = on ? 'visible' : 'hidden'; };
/** How the page's sheets came, by the browser's own record: over the network whole, asked about and unchanged, or kept. */
const sheetsCame = (how: 'fetched' | 'unchanged' | 'kept'): void => {
  const transferSize = { fetched: 21_734, unchanged: 300, kept: 0 }[how];
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ name: 'http://localhost/assets/console-abc.css', encodedBodySize: 21_434, transferSize } as PerformanceResourceTiming]);
};
/** The browser's word that the veil's fade has run, which jsdom never gives. */
const faded = (): void => { veil()!.dispatchEvent(new Event('transitionend')); };
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const FRAME = 16;

let page: ConsolePage | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = parsed.body.innerHTML;
  document.documentElement.setAttribute('data-console', '');
  sheetsCame('fetched');
});
afterEach(() => {
  page?.dispose(); page = null;
  delete (document as unknown as { fonts?: unknown }).fonts;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.innerHTML = '';
});
const boot = (): void => { page = bootConsole(document, window, sampleAdapters(), { keymap: false }); };

describe('the page carries the veil itself (index.html)', () => {
  it('the first thing in the body, a status a screen reader is told of, its spinner no part of the words', () => {
    const v = parsed.body.firstElementChild!;
    expect(v.id).toBe(FIRST_LOAD_VEIL_ID);
    expect(v.getAttribute('role')).toBe('status');
    expect(v.textContent!.trim()).toBe('Loading');
    expect(v.querySelector('.first-load-veil__ring')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('its rules are in the page, before every sheet; nothing is fetched for it and no script is inline', () => {
    const head = [...parsed.head.children];
    const style = head.findIndex((e) => e.tagName === 'STYLE');
    expect(style).toBeGreaterThanOrEqual(0);
    expect(style).toBeLessThan(head.findIndex((e) => e.matches('link[rel="stylesheet"]')));
    expect(STYLE).toContain(`#${FIRST_LOAD_VEIL_ID}`);
    expect(STYLE).not.toMatch(/url\(|@import|https?:/);
    expect([...parsed.querySelectorAll('script')].map((s) => s.getAttribute('src'))).toEqual(['/src/console/main.ts']);
  });

  it('the spinner waits its delay; the page lifts the veil by its own rules if no script ever does, under reduced motion too', () => {
    // Several times what a page whose files are all in the cache takes from its first paint to its launcher (70 to 145 ms, 2026-12-22).
    expect(FIRST_LOAD_MARK_DELAY_MS_ADAPTATION).toBeGreaterThanOrEqual(800);
    expect(FIRST_LOAD_MARK_DELAY_MS_ADAPTATION).toBeLessThanOrEqual(1_500);
    expect(STYLE).toMatch(new RegExp(`\\.first-load-veil__mark \\{[^}]*visibility: hidden;[^}]*animation: first-load-veil-mark [\\w.]+ ease ${FIRST_LOAD_MARK_DELAY_MS_ADAPTATION}ms forwards !important`));
    expect(STYLE).toMatch(/animation: first-load-veil-limit 1ms linear 20s forwards !important/);
    expect(STYLE).toMatch(/@keyframes first-load-veil-limit \{ to \{ opacity: 0; visibility: hidden; \} \}/);
    // shared/ds base.css stops every animation under reduced motion with an !important of its own, in a layer; an
    // !important wins from the layer declared first, so the veil's is one, declared before the system's sheets.
    expect(STYLE.trim()).toMatch(/^@layer first-load-veil \{/);
    expect(readFileSync(resolve(VIEWER, '../../../shared/ds/base.css'), 'utf-8')).toContain('animation: none !important');
  });

  it('the launcher\'s two faces are asked for with the page\'s sheets, not at its first drawing, and by nothing a screen reader reads', () => {
    expect(STYLE).toMatch(/\.first-load-veil__word \{[^}]*font-family: var\(--s2u-font-label, /);
    expect(STYLE).toMatch(/\.first-load-veil__face::before \{ content: '0'; font-family: var\(--s2u-font-mono, /);
    const face = parsed.querySelector(`#${FIRST_LOAD_VEIL_ID} > .first-load-veil__face`)!;
    expect(face.getAttribute('aria-hidden')).toBe('true');
    expect(face.textContent).toBe('');
  });

  it('going, it takes no pointer; its fade is the script\'s length', () => {
    expect(STYLE).toMatch(new RegExp(`#${FIRST_LOAD_VEIL_ID}\\.is-leaving \\{ opacity: 0; pointer-events: none; transition: opacity ${FIRST_LOAD_FADE_MS_ADAPTATION}ms`));
  });

  it('its two colours are the design system\'s, and it stands under the page\'s own notices', () => {
    const tokens = readFileSync(resolve(VIEWER, '../../../shared/ds/tokens.css'), 'utf-8');
    for (const [, name, value] of STYLE.matchAll(/var\((--s2u-[\w-]+), (#[0-9a-f]{6})\)/g)) expect(tokens).toContain(`${name}: ${value};`);
    const z = Number(/z-index: (\d+)/.exec(STYLE)![1]);
    const notices = ['src/pageLine.ts', 'src/pwa/update.ts'].map((f) => Number(/position:fixed;z-index:(\d+)/.exec(readFileSync(resolve(VIEWER, f), 'utf-8'))![1]));
    for (const n of notices) expect(z).toBeLessThan(n);
  });
});

describe('a first visit: the veil stands until the launcher\'s first drawing has settled', () => {
  it('up while the fonts load, then a soft fade, then gone from the page', async () => {
    const fonts = heldFonts();
    boot();
    spinnerDrawn(true);
    expect(document.querySelector('#stage .cx-crossbar')).not.toBeNull();       // the launcher is drawn under it
    await pass(1_000);
    expect(veil()!.classList.contains('is-leaving')).toBe(false);
    fonts.arrive();
    await pass(0);                                                             // with the fonts, no frame counted after them
    expect(veil()!.classList.contains('is-leaving')).toBe(true);
    faded();
    expect(veil()).toBeNull();
  });

  it('it fades whether or not the spinner was ever needed: a quick first visit is as calm', async () => {
    boot();
    spinnerDrawn(false);
    expect(veil()!.classList.contains('is-leaving')).toBe(true);
    await pass(FIRST_LOAD_FADE_MS_ADAPTATION);
    expect(veil()).not.toBeNull();                                             // the fade's end is the browser's to say: its first frame may be late
    await pass(FIRST_LOAD_FADE_MS_ADAPTATION * 4);
    expect(veil()).toBeNull();                                                 // and never left there without it
  });

  it('a face asked for as the first ones come in is waited for as well', async () => {
    const fonts = heldFonts();
    boot();
    spinnerDrawn(true);
    fonts.arrive();
    fonts.ask();
    await pass(500);
    expect(veil()!.classList.contains('is-leaving')).toBe(false);
    fonts.arrive();
    await pass(FRAME);
    expect(veil()!.classList.contains('is-leaving')).toBe(true);
  });

  it('it waits for nothing the first drawing does not need: no picture, no sheet of a part loaded after it', () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
    const late = document.createElement('link');
    late.rel = 'stylesheet';
    late.href = '/assets/late-abc.css';
    document.head.append(late);
    try {
      boot();
      expect(veil()!.classList.contains('is-leaving')).toBe(true);
    } finally { late.remove(); }
  });

  it('a font that never arrives: the limit lifts it', async () => {
    heldFonts();
    boot();
    spinnerDrawn(true);
    await pass(FIRST_LOAD_LIMIT_MS_ADAPTATION - 50);
    expect(veil()!.classList.contains('is-leaving')).toBe(false);
    await pass(50);
    expect(veil()!.classList.contains('is-leaving')).toBe(true);
  });

  it('reduced motion: gone at once, no fade', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduced-motion'), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    boot();
    expect(veil()).toBeNull();
  });
});

describe('a returning visit: its files are in the browser\'s cache', () => {
  it.each(['kept', 'unchanged'] as const)('sheets %s, fonts in: the veil is gone with the first drawing, before any frame of it, and nothing fades', (how) => {
    sheetsCame(how);
    spinnerDrawn(false);
    boot();
    expect(document.querySelector('#stage .cx-crossbar')).not.toBeNull();
    expect(veil()).toBeNull();
  });

  it('a font still on its way out of the cache: gone the moment it is in', async () => {
    sheetsCame('kept');
    spinnerDrawn(false);
    const fonts = heldFonts();
    boot();
    await pass(10);
    expect(veil()).not.toBeNull();
    fonts.arrive();
    await pass(0);
    expect(veil()).toBeNull();
  });

  it('the fonts in, the set not yet saying so: gone with the first drawing', () => {
    sheetsCame('kept');
    spinnerDrawn(false);
    heldFonts().arrive();
    boot();
    expect(veil()).toBeNull();
  });

  it('a font that came after the drawing: the launcher is fitted to it in the frame that first shows it', async () => {
    sheetsCame('kept');
    spinnerDrawn(false);
    const fonts = heldFonts();
    boot();
    await pass(200);
    const frame = vi.spyOn(window, 'requestAnimationFrame');
    fonts.arrive();
    await pass(0);
    expect(veil()).toBeNull();
    expect(frame).toHaveBeenCalledTimes(1);
  });
});

/**
 * The first reader's finding 4 (2026-12-22) and the controller's cure: the launcher under the veil heard the pad and the
 * keyboard, so a press nobody could see was carried out -- for a remembered player at worst Accept on the user agreement.
 */
describe('a press while the veil stands does nothing, and one held as it lifts counts once let go and pressed again', () => {
  const CROSS = 0, DOWN = 13;
  const originalPads = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  afterEach(() => {
    if (originalPads) Object.defineProperty(navigator, 'getGamepads', originalPads);
    else Reflect.deleteProperty(navigator, 'getGamepads');
  });
  /** The launcher as its page starts it (`../src/console/main.ts`: the keys held first of all), and what it is told to press. */
  function start(): { keys: string[]; pads: string[] } {
    holdKeysUnderFirstLoadVeil(document, window);
    boot();
    const keys: string[] = [], pads: string[] = [];
    vi.spyOn(page!.ctl, 'press').mockImplementation((b) => { keys.push(b); });
    vi.spyOn(page!.ctl, 'padPress').mockImplementation((b) => { pads.push(b); });
    return { keys, pads };
  }
  /** One keyboard event on what has the focus; whether the browser still does its own part of it. */
  const key = (type: 'keydown' | 'keyup', k: string, init: KeyboardEventInit = {}): boolean => (document.activeElement ?? document.body)
    .dispatchEvent(new KeyboardEvent(type, { key: k, code: k === ' ' ? 'Space' : k, bubbles: true, cancelable: true, ...init }));
  /** A standard pad whose held buttons the test sets; none in the browser's list while `there` is false. */
  function pad(there = true): { there: boolean; held: Set<number> } {
    const p = { there, held: new Set<number>() };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => (p.there
      ? [{ index: 0, id: 'Test pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: p.held.has(i), value: p.held.has(i) ? 1 : 0 })) }]
      : []) });
    return p;
  }
  const frames = (n: number): Promise<unknown> => pass(n * FRAME);

  it('keys: neither the launcher nor the button in focus hears one under the veil; the next press after it counts', async () => {
    const fonts = heldFonts();
    const { keys } = start();
    const accept = document.createElement('button');
    document.body.append(accept);
    accept.focus();
    for (const k of ['ArrowDown', 'Enter', ' ', 'Escape', 'Tab', 'o']) {
      expect(key('keydown', k), `${k} down`).toBe(false);
      expect(key('keyup', k), `${k} up`).toBe(false);
    }
    expect(keys).toEqual([]);
    fonts.arrive();
    await pass(0);
    expect(veil()!.classList.contains('is-leaving')).toBe(true);
    key('keydown', 'ArrowDown');
    key('keyup', 'ArrowDown');
    expect(keys).toEqual(['down']);
  });

  it('a key held as the veil lifts: its repeats and its release do nothing, its next press counts', async () => {
    const fonts = heldFonts();
    const { keys } = start();
    key('keydown', 'ArrowDown');
    fonts.arrive();
    await pass(0);
    expect(key('keydown', 'ArrowDown', { repeat: true })).toBe(false);
    expect(key('keyup', 'ArrowDown')).toBe(false);
    expect(keys).toEqual([]);
    key('keydown', 'ArrowDown');
    key('keydown', 'ArrowDown', { repeat: true });
    expect(keys, 'a hold begun in sight repeats as ever').toEqual(['down', 'down']);
  });

  it('a key already down before the page\'s script ran is no press either; another key pressed meanwhile is', () => {
    const { keys } = start();                                                  // the fonts in: the veil lifts with the first drawing
    expect(key('keydown', 'ArrowDown', { repeat: true })).toBe(false);
    expect(keys).toEqual([]);
    key('keydown', 'ArrowUp');
    expect(keys).toEqual(['up']);
    key('keyup', 'ArrowUp');
    expect(key('keyup', 'ArrowDown')).toBe(false);
    key('keydown', 'ArrowDown');
    expect(keys).toEqual(['up', 'down']);
  });

  it('the browser\'s own keys stay its own under the veil: reload, the developer tools, a chord', () => {
    heldFonts();
    start();
    expect(key('keydown', 'F5')).toBe(true);
    expect(key('keydown', 'F12')).toBe(true);
    expect(key('keydown', 'r', { ctrlKey: true })).toBe(true);
  });

  it('pad: a press under the veil does nothing; one held through its lift neither, nor repeats; pressed again it counts', async () => {
    const fonts = heldFonts();
    const p = pad();
    const { pads } = start();
    p.held.add(CROSS);
    await frames(3);
    p.held.delete(CROSS);
    await frames(3);
    p.held.add(DOWN);
    p.held.add(CROSS);
    await frames(3);
    expect(pads).toEqual([]);
    fonts.arrive();
    await frames(60);                                                          // well past the held direction's repeat (400 ms)
    expect(veil()?.classList.contains('is-leaving') ?? true).toBe(true);
    expect(pads).toEqual([]);
    p.held.clear();
    await frames(2);
    p.held.add(CROSS);
    await frames(2);
    expect(pads).toEqual(['cross']);
  });

  it('pad: a returning visit, its button down as the launcher arrives: no press until it is let go', async () => {
    sheetsCame('kept');
    spinnerDrawn(false);
    const p = pad();
    p.held.add(CROSS);
    const { pads } = start();
    expect(veil()).toBeNull();
    await frames(5);
    expect(pads).toEqual([]);
    p.held.clear();
    await frames(2);
    p.held.add(CROSS);
    await frames(2);
    expect(pads).toEqual(['cross']);
  });

  it('pad: a browser shows it only at its first press: made in sight, that press counts', async () => {
    const p = pad(false);
    const { pads } = start();
    await frames(10);
    p.held.add(CROSS);
    p.there = true;
    await frames(2);
    expect(pads).toEqual(['cross']);
  });

  it('a veil the page put away itself, at its last limit, holds nothing', async () => {
    heldFonts();
    const p = pad();
    const { keys, pads } = start();
    await frames(2);
    veil()!.style.visibility = 'hidden';                                       // `first-load-veil-limit`, which jsdom does not run
    await frames(2);
    key('keydown', 'ArrowDown');
    p.held.add(CROSS);
    await frames(2);
    expect(keys).toEqual(['down']);
    expect(pads).toEqual(['cross']);
  });

  it('the page\'s entry holds the keys before anything of it can listen for one', () => {
    const main = readFileSync(resolve(VIEWER, 'src/console/main.ts'), 'utf-8');
    const first = main.split('\n').find((l) => /^\w/.test(l) && !l.startsWith('import'));
    expect(first).toMatch(/^holdKeysUnderFirstLoadVeil\(document, window\);/);
  });
});

describe('what the veil never stands over', () => {
  it('a start that broke: taken away at once, so the page\'s own words show', () => {
    dropFirstLoadVeil(document);
    expect(veil()).toBeNull();
    dropFirstLoadVeil(document);                                               // none left: nothing
    // The launcher's entry takes it away on each boot that rejects, before the failure goes on to be said.
    const main = readFileSync(resolve(VIEWER, 'src/console/main.ts'), 'utf-8');
    expect(main).toMatch(/const failed = \(e: unknown\): void => \{ dropFirstLoadVeil\(document\); bootFailure\(e\); \};/);
    expect(main.match(/\.catch\(failed\)/g)).toHaveLength(2);
    expect(main).not.toMatch(/\.catch\(bootFailure\)/);
  });

  it('the pages that are not the launcher\'s carry none (the Forge, the test room and the old page are setup/index.html)', () => {
    expect(readFileSync(resolve(VIEWER, 'setup/index.html'), 'utf-8')).not.toContain(FIRST_LOAD_VEIL_ID);
  });

  it('a replay link lifts it after its own first drawing', () => {
    expect(readFileSync(resolve(VIEWER, 'src/console/render/replayPublic.ts'), 'utf-8')).toMatch(/mountReplayPage\(doc, win, route\);\s*liftFirstLoadVeil\(doc\);/);
  });
});

describe('firstLayoutPending: whether anything the drawing needs is still coming', () => {
  it('a sheet not in yet; a face loading; else no', () => {
    expect(firstLayoutPending(document)).toBe(false);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    document.head.append(link);
    expect(firstLayoutPending(document)).toBe(false);                          // no address: nothing is coming
    link.href = '/x.css';
    expect(firstLayoutPending(document)).toBe(true);
    link.remove();
    const fonts = heldFonts();
    expect(firstLayoutPending(document)).toBe(true);
    fonts.arrive();
    expect(firstLayoutPending(document)).toBe(false);
  });
});
