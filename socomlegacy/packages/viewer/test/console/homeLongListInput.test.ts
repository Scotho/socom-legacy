// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, type Adapters } from '../../src/console/state';
import { LONG_LIST_SELECTOR, overLongList } from '../../src/console/wheelTabs';
import { mountShell } from './shell';

/**
 * LUI-2 (the real render at f31f580234, a driven mouse): the long Settings column (`fitHomeList`, `data-long`) is a
 * scroll box, but the page Home wheel handler (`src/console/input.ts`) prevented every wheel over it and turned only
 * every third notch into one focus step, so an ordinary notched wheel never scrolled it. Over a long list the wheel is
 * now the browser own scroll: not prevented, no category and no focus moved. Over a list that fits it does what it did at
 * the base (a vertical-row step every three notches, each notch prevented). And a resize re-fits the long list (and the
 * theme list) a frame later, with no press. A browser adaptation: the launcher input, nothing of the game.
 */
const LEGEND = 608, BODY = 303, PITCH = 70;
let page: ConsolePage | null = null;
let legendTop = LEGEND;
const size = { w: window.innerWidth, h: window.innerHeight };
beforeEach(() => {
  localStorage.clear();
  mountShell(document);
  legendTop = LEGEND;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  const rect = (top: number, h: number): DOMRect => ({ top, bottom: top + h, left: 0, right: 560, width: 560, height: h, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.id === 'legend') return rect(legendTop, 112);
    if (this.matches('.cx-home__body')) return rect(BODY, 400);
    if (this.matches('.cx-home__body > .cx-list > li')) return rect(BODY + PITCH * [...this.parentElement!.children].indexOf(this), PITCH - 4);
    return rect(0, 0);
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.matches('.cx-home__body > .cx-list') ? this.querySelectorAll(':scope > li').length * PITCH : 0;
  });
});
afterEach(() => {
  page?.dispose(); page = null;
  vi.restoreAllMocks();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: size.w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: size.h });
  document.documentElement.style.removeProperty('--cx-list-room');
  localStorage.clear();
});

const home = (cat: string): ConsolePage => {
  page = bootConsole(document, window, sampleAdapters() as Adapters, { keymap: true });
  page.ctl.S.cat = CATS.findIndex((c) => c.id === cat);
  page.ctl.S.item[page.ctl.S.cat] = 0;
  page.render();
  return page;
};
const list = (): HTMLElement => document.querySelector<HTMLElement>('#stage .cx-home__body > .cx-list')!;
const wheelOn = (el: Element, deltaY: number): WheelEvent => {
  const e = new WheelEvent('wheel', { deltaY, deltaMode: 0, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};
const frame = (): Promise<void> => new Promise((r) => setTimeout(r, 60));

describe('LUI-2: the wheel over a long page list', () => {
  it('overLongList answers for a target inside a list marked data-long, and for nothing else', () => {
    expect(LONG_LIST_SELECTOR).toBe('.cx-list[data-long]');
    const target = (inside: boolean) => ({ closest: (sel: string) => (inside && sel === LONG_LIST_SELECTOR ? {} : null) });
    expect(overLongList(target(true))).toBe(true);
    expect(overLongList(target(false))).toBe(false);
    expect(overLongList(null)).toBe(false);
    expect(overLongList({})).toBe(false);
  });

  it('a notch of 100px over the long Settings column is not prevented and moves no category and no focus', () => {
    const p = home('options');
    expect(list().hasAttribute('data-long')).toBe(true);
    const cat = p.ctl.S.cat, item = p.ctl.S.item[cat];
    const row = list().querySelector('.cx-item')!;
    for (let k = 0; k < 6; k++) expect(wheelOn(row, 100).defaultPrevented, `notch ${k}`).toBe(false);
    expect(p.ctl.S.cat).toBe(cat);
    expect(p.ctl.S.item[cat]).toBe(item);
  });

  it('over a list that fits (Online) each notch is still the page own: prevented, a row step every three notches as at the base', () => {
    const p = home('online');
    expect(list().hasAttribute('data-long')).toBe(false);
    const cat = p.ctl.S.cat;
    const row = list().querySelector('.cx-item')!;
    expect(wheelOn(row, 100).defaultPrevented).toBe(true);
    expect(wheelOn(row, 100).defaultPrevented).toBe(true);
    expect(p.ctl.S.item[cat]).toBe(0);
    expect(wheelOn(row, 100).defaultPrevented).toBe(true);
    expect(p.ctl.S.item[cat]).toBe(1);
    expect(p.ctl.S.cat).toBe(cat);
  });
});

describe('LUI-2: a resize re-fits the long list with no press', () => {
  it('a window made shorter marks the column long a frame later; made taller again, it is unmarked', async () => {
    legendTop = 1000;                                                  // a tall window: the column fits
    home('options');
    expect(list().hasAttribute('data-long')).toBe(false);
    legendTop = LEGEND;
    window.dispatchEvent(new Event('resize'));
    await frame();
    expect(list().hasAttribute('data-long')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--cx-list-room')).not.toBe('');
    legendTop = 1000;
    window.dispatchEvent(new Event('resize'));
    await frame();
    expect(list().hasAttribute('data-long')).toBe(false);
  });
});
