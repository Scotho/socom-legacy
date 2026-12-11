// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, homeItems, type Adapters } from '../../src/console/state';
import { mountShell } from './shell';

/** HINT-BAR-FIT meets LATER 2350: `fitLegend` counted as it runs, its own work unchanged (a pass-through). */
const legendRuns = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../src/console/render/legend', async (orig) => {
  const m = await orig<typeof import('../../src/console/render/legend')>();
  return { ...m, fitLegend: (doc: Document): void => { legendRuns.n++; m.fitLegend(doc); } };
});

/**
 * LATER 2350 (the Settings rail, OT.R232; PRODUCT track, a browser adaptation: the launcher look, nothing of the game).
 * Three view-state gaps the rail left, each mended at its root for every list the rail fits:
 * (1) after a re-fit (a resize) the focused row of the long page list, and the open Theme list focused option, are
 *     brought back into view by the same step a press uses, with no press;
 * (2) a re-fit also runs when the fonts finish loading (`document.fonts`: `ready`, `loadingdone`) and when the stage box
 *     changes size with no window resize (a ResizeObserver on `#stage`), a re-fit with an unchanged stage size running
 *     nothing more (no loop);
 * (3) the wheel over a long list is its native scroll and moves no focus (LUI-2, as every launcher list: CX-11), and the
 *     next pad press brings the focused row back into view even where it moves no focus (an end bump).
 * The rig: rows every 70px down from the list body at 303, the legend top movable (a tall window fits the column).
 */
const BODY = 303, PITCH = 70, LEGEND = 608, TALL = 1000;
let page: ConsolePage | null = null;
let legendTop = LEGEND;
const size = { w: window.innerWidth, h: window.innerHeight };
const rect = (top: number, h: number): DOMRect => ({ top, bottom: top + h, left: 0, right: 560, width: 560, height: h, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
const roomPx = (name: string): number => parseFloat(document.documentElement.style.getPropertyValue(name));
const list = (): HTMLElement => document.querySelector<HTMLElement>('#stage .cx-home__body > .cx-list')!;
const rowIndex = (el: Element): number => {
  const li = el.closest('.cx-home__body > .cx-list > li');
  return li ? [...li.parentElement!.children].indexOf(li) : -1;
};
/** The theme list rig: its row at 146..200, the list a gap below, its options every 34px, 32px tall, 245px natural. */
const ROW_TOP = 146, ROW_H = 54, NATURAL = 245, OPT_PITCH = 34, OPT_H = 32;
const dropTop = (): number => ROW_TOP + ROW_H + 0.375 * (parseFloat(document.documentElement.style.fontSize) || 16);

beforeEach(() => {
  localStorage.clear();
  mountShell(document);
  legendTop = LEGEND;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.id === 'legend') return rect(legendTop, 112);
    if (this.matches('.cx-dropup-row')) return rect(ROW_TOP, ROW_H);
    if (this.matches('.cx-dropup')) {
      const cap = roomPx('--cx-dropup-max');
      return rect(dropTop(), Number.isFinite(cap) ? Math.min(cap, NATURAL) : NATURAL);
    }
    const up = this.closest('.cx-dropup') as HTMLElement | null;
    const k = Number((this as HTMLElement).dataset?.['i']);
    if (up && this.matches('.cx-dropup__opt') && Number.isFinite(k)) return rect(dropTop() + 6 + OPT_PITCH * k - up.scrollTop, OPT_H);
    if (this.matches('.cx-home__body')) return rect(BODY, 400);
    if (this.matches('.cx-home__body > .cx-list')) {
      const room = roomPx('--cx-list-room');
      const long = this.hasAttribute('data-long') && Number.isFinite(room);
      return rect(BODY, long ? room : this.querySelectorAll(':scope > li').length * PITCH);
    }
    const i = rowIndex(this);
    if (i >= 0) return rect(BODY + PITCH * i - list().scrollTop, PITCH - 4);
    return rect(0, 0);
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.matches('.cx-dropup')) return NATURAL;
    return this.matches('.cx-home__body > .cx-list') ? this.querySelectorAll(':scope > li').length * PITCH : 0;
  });
});
afterEach(() => {
  page?.dispose(); page = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (document as { fonts?: unknown }).fonts;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: size.w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: size.h });
  document.documentElement.style.removeProperty('--cx-list-room');
  document.documentElement.style.removeProperty('--cx-dropup-max');
  localStorage.clear();
});

const frame = (): Promise<void> => new Promise((r) => setTimeout(r, 60));
const settings = (): number => CATS.findIndex((c) => c.id === 'options');
/** Settings drawn in pad mode with its item `at` focused (`last`: the column last row). */
const showSettings = (at: number | 'last'): ConsolePage => {
  page = bootConsole(document, window, sampleAdapters() as Adapters, { keymap: true });
  const S = page.ctl.S;
  S.input = 'pad';
  S.cat = settings();
  page.render();
  const n = list().querySelectorAll(':scope > li').length;
  S.item[S.cat] = at === 'last' ? n - 1 : at;
  page.render();
  return page;
};
const focusedInView = (): boolean => {
  const f = document.querySelector<HTMLElement>('#stage .cx-home__body > .cx-list .is-focused')!;
  const b = list().getBoundingClientRect(), r = f.getBoundingClientRect();
  return r.top >= b.top - 0.01 && r.bottom <= b.bottom + 0.01;
};
const openThemes = (): ConsolePage => {
  page = bootConsole(document, window, sampleAdapters() as Adapters, { keymap: true });
  const { ctl } = page;
  ctl.S.input = 'pad';
  ctl.S.cat = settings();
  ctl.S.item[ctl.S.cat] = homeItems('options', ctl.S, ctl.A).findIndex((x) => x.act === 'themes');
  page.render();
  ctl.press('cross');
  return page;
};
const optInView = (): boolean => {
  const up = document.querySelector<HTMLElement>('#stage .cx-dropup')!;
  const f = up.querySelector<HTMLElement>('.cx-dropup__opt.is-focused')!;
  const b = up.getBoundingClientRect(), r = f.getBoundingClientRect();
  return r.top >= b.top - 0.01 && r.bottom <= b.bottom + 0.01;
};

describe('LATER 2350 (1): a re-fit brings the focused row back into view with no press', () => {
  it('a window made shorter: the column turns long a frame later and its focused last row is scrolled into the room', async () => {
    legendTop = TALL;
    showSettings('last');
    expect(list().hasAttribute('data-long')).toBe(false);
    expect(focusedInView()).toBe(true);
    legendTop = LEGEND;
    window.dispatchEvent(new Event('resize'));
    await frame();
    expect(list().hasAttribute('data-long')).toBe(true);
    expect(focusedInView(), `scrollTop ${list().scrollTop}`).toBe(true);
    expect(list().scrollTop).toBeGreaterThan(0);
  });

  it('the open Theme list focused option is scrolled into its new cap after a re-fit', async () => {
    legendTop = TALL;
    const p = openThemes();
    p.ctl.S.thm.row = 6;
    p.render();
    expect(optInView()).toBe(true);
    legendTop = 400;                                                   // the cap now 400 - 8 - the list top: under 245px
    window.dispatchEvent(new Event('resize'));
    await frame();
    expect(roomPx('--cx-dropup-max')).toBeLessThan(NATURAL);
    expect(optInView(), `scrollTop ${document.querySelector<HTMLElement>('#stage .cx-dropup')!.scrollTop}`).toBe(true);
  });

  it('in pointer mode a re-fit scrolls nothing, as a draw scrolls nothing there', async () => {
    legendTop = TALL;
    const p = showSettings('last');
    p.ctl.S.input = 'pointer';
    p.render();
    legendTop = LEGEND;
    window.dispatchEvent(new Event('resize'));
    await frame();
    expect(list().hasAttribute('data-long')).toBe(true);
    expect(list().scrollTop).toBe(0);
  });
});

describe('LATER 2350 (2): a re-fit on a late font load and on a stage size change', () => {
  const fakeFonts = (): EventTarget & { ready: Promise<unknown>; settle: () => void } => {
    let settle = (): void => undefined;
    const ready = new Promise<unknown>((r) => { settle = () => { r(undefined); }; });
    const t = new EventTarget() as EventTarget & { ready: Promise<unknown>; settle: () => void };
    t.ready = ready;
    t.settle = () => { settle(); };
    return t;
  };

  it('the fonts ready promise re-fits: a legend grown by a late font marks the column long', async () => {
    const fonts = fakeFonts();
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    legendTop = TALL;
    showSettings(0);
    expect(list().hasAttribute('data-long')).toBe(false);
    legendTop = LEGEND;
    fonts.settle();
    await frame();
    expect(list().hasAttribute('data-long')).toBe(true);
  });

  it('a loadingdone event re-fits too, and none does once the page is disposed', async () => {
    const fonts = fakeFonts();
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    legendTop = TALL;
    const p = showSettings(0);
    legendTop = LEGEND;
    fonts.dispatchEvent(new Event('loadingdone'));
    await frame();
    expect(list().hasAttribute('data-long')).toBe(true);
    legendTop = TALL;
    p.dispose(); page = null;
    fonts.dispatchEvent(new Event('loadingdone'));
    await frame();
    expect(list().hasAttribute('data-long')).toBe(true);
  });

  it('with no document.fonts and no ResizeObserver the page boots and re-fits on a resize as before', async () => {
    vi.stubGlobal('ResizeObserver', undefined);
    Object.defineProperty(document, 'fonts', { configurable: true, value: undefined });
    legendTop = TALL;
    showSettings(0);
    legendTop = LEGEND;
    window.dispatchEvent(new Event('resize'));
    await frame();
    expect(list().hasAttribute('data-long')).toBe(true);
  });

  it('the stage is observed; a new stage size re-fits, an unchanged one runs nothing, and the observer ends with the page', async () => {
    const seen: { cb: ResizeObserverCallback; targets: Element[]; off: boolean }[] = [];
    class FakeObserver {
      private rec: { cb: ResizeObserverCallback; targets: Element[]; off: boolean };
      constructor(cb: ResizeObserverCallback) { this.rec = { cb, targets: [], off: false }; seen.push(this.rec); }
      observe(el: Element): void { this.rec.targets.push(el); }
      unobserve(): void { /* unused */ }
      disconnect(): void { this.rec.off = true; }
    }
    vi.stubGlobal('ResizeObserver', FakeObserver);
    legendTop = TALL;
    const p = showSettings(0);
    const obs = seen.find((o) => o.targets.some((t) => t.id === 'stage'));
    expect(obs, 'no ResizeObserver on #stage').toBeDefined();
    const entry = (h: number): ResizeObserverEntry => ({ target: document.getElementById('stage')!, contentRect: rect(0, h) } as unknown as ResizeObserverEntry);
    const fire = (h: number): void => { obs!.cb([entry(h)], obs as unknown as ResizeObserver); };
    fire(500);                                                         // the first notice of the size the page booted at
    await frame();
    legendTop = LEGEND;
    fire(500);                                                         // the same size again: no re-fit (no loop)
    await frame();
    expect(list().hasAttribute('data-long')).toBe(false);
    fire(420);                                                         // the stage shorter with no window resize
    await frame();
    expect(list().hasAttribute('data-long')).toBe(true);
    p.dispose(); page = null;
    expect(obs!.off).toBe(true);
  });
});

describe('LATER 2350 (2) with HINT-BAR-FIT: the hint bar is re-fitted by the same re-fit, once a frame', () => {
  it('the fonts ready promise and two loadingdone events in one frame run fitLegend once, and nothing after', async () => {
    let settle = (): void => undefined;
    const fonts = Object.assign(new EventTarget(), { ready: new Promise<unknown>((r) => { settle = () => { r(undefined); }; }) });
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    showSettings(0);
    await frame();
    legendRuns.n = 0;
    settle();
    fonts.dispatchEvent(new Event('loadingdone'));
    fonts.dispatchEvent(new Event('loadingdone'));
    await frame();
    expect(legendRuns.n).toBe(1);
    await frame(); await frame();
    expect(legendRuns.n, 'a re-fit started no other').toBe(1);
  });

  it('a stage size notice runs fitLegend once; the same size again runs nothing; no loop follows', async () => {
    const seen: { cb: ResizeObserverCallback; targets: Element[] }[] = [];
    class FakeObserver {
      private rec: { cb: ResizeObserverCallback; targets: Element[] };
      constructor(cb: ResizeObserverCallback) { this.rec = { cb, targets: [] }; seen.push(this.rec); }
      observe(el: Element): void { this.rec.targets.push(el); }
      unobserve(): void { /* unused */ }
      disconnect(): void { /* unused */ }
    }
    vi.stubGlobal('ResizeObserver', FakeObserver);
    showSettings(0);
    const obs = seen.find((o) => o.targets.some((t) => t.id === 'stage'))!;
    const fire = (h: number): void => {
      obs.cb([{ target: document.getElementById('stage')!, contentRect: rect(0, h) } as unknown as ResizeObserverEntry], obs as unknown as ResizeObserver);
    };
    await frame();
    legendRuns.n = 0;
    fire(500);
    await frame();
    expect(legendRuns.n).toBe(1);
    fire(500);
    await frame();
    expect(legendRuns.n, 'a size already seen').toBe(1);
    fire(420);
    await frame(); await frame();
    expect(legendRuns.n).toBe(2);
  });
});

describe('LATER 2350 (3): after a wheel the next pad press brings the focused row back', () => {
  it('a redraw with no press keeps the wheel scroll; a press that moves no focus (the first row Up bump) scrolls back', async () => {
    const p = showSettings(0);
    expect(list().hasAttribute('data-long')).toBe(true);
    list().scrollTop = 200;                                            // the wheel native scroll: the first row out of view
    p.render();
    expect(list().scrollTop).toBe(200);
    expect(focusedInView()).toBe(false);
    p.ctl.press('up');
    expect(p.ctl.S.item[p.ctl.S.cat]).toBe(0);
    expect(focusedInView(), `scrollTop ${list().scrollTop}`).toBe(true);
    await new Promise((r) => setTimeout(r, 200));                      // the press mark gone
    list().scrollTop = 200;
    p.render();
    expect(list().scrollTop, 'a redraw after the mark is no new press').toBe(200);
  });

  it('the Theme list the same: a wheel scroll kept by a redraw, its end bump scrolls the focused option back', () => {
    legendTop = 400;
    const p = openThemes();
    p.ctl.S.thm.row = 0;
    p.render();
    const up = document.querySelector<HTMLElement>('#stage .cx-dropup')!;
    expect(roomPx('--cx-dropup-max')).toBeLessThan(NATURAL);
    up.scrollTop = 60;
    p.render();
    expect(up.scrollTop).toBe(60);
    p.ctl.press('up');
    expect(p.ctl.S.thm.row).toBe(0);
    expect(optInView(), `scrollTop ${up.scrollTop}`).toBe(true);
  });
});
