// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, type Adapters } from '../../src/console/state';
import { HOME_LIST_CLEAR } from '../../src/console/render/home';
import { mountShell } from './shell';

/**
 * LUI-2 (the Settings rail; the box specs at 0b9de8241b, `e2e/launcherPolish.spec.ts:216`): the Settings column lists the
 * seven rail tabs, then Theme, so on the page Home at 1280x720 its sixth item lay under the hint bar, and the page list
 * (moved by the focus only, the mockup's `--cx-list-shift`, no scroll and no hover) gave a mouse or a finger no way to
 * reach it. Where a category's list is taller than the room above the legend, it is a scroll box bounded a gap above the
 * legend (`fitHomeList`, `src/console/render/home.ts`, marking it `data-long` and setting `--cx-list-room`); a list that
 * fits keeps the mockup's shift. A browser adaptation: the launcher's look, nothing of the game.
 */
const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/console/console.css'), 'utf8');
const LONG = '.cx-home.is-page .cx-home__body > .cx-list[data-long]';

describe('LUI-2: the CSS of a long page list', () => {
  const rule = (): string => css.split('\n').find((l) => l.includes(`${LONG} {`)) ?? '';

  it('is a scroll box bounded by the measured room, with no shift, the focus ring room kept', () => {
    const r = rule();
    expect(r, 'no rule for a long page list').not.toBe('');
    expect(r).toMatch(/overflow-y:\s*auto/);
    expect(r).toMatch(/transform:\s*none/);
    expect(r).toMatch(/max-height:\s*calc\(var\(--cx-list-room\)/);
    // The real render at f31f580234: the ring had 0px to spare inside the box; the padding is the ring and its offset, and 2px.
    const ring = /calc\(var\(--s2u-focus-w\) \+ var\(--s2u-focus-offset\) \+ 2px\)/;
    expect(r).toMatch(new RegExp(`[ ;{]padding:\\s*${ring.source}`));
    expect(r).toMatch(new RegExp(`scroll-padding-block:\\s*${ring.source}`));
  });

  it('shows every row while it scrolls (no row hidden as the shift would hide it)', () => {
    const shown = css.split('\n').find((l) => l.includes(`${LONG} .cx-item.is-above {`)) ?? '';
    expect(shown).toMatch(/opacity:\s*1/);
    expect(shown).toMatch(/pointer-events:\s*auto/);
  });
});

describe('LUI-2: fitHomeList measures the room above the legend', () => {
  const LEGEND = 608, BODY = 303, PITCH = 70;
  let page: ConsolePage | null = null;
  const size = { w: window.innerWidth, h: window.innerHeight };
  beforeEach(() => {
    localStorage.clear();
    mountShell(document);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
    const rect = (top: number, h: number): DOMRect => ({ top, bottom: top + h, left: 0, right: 560, width: 560, height: h, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.id === 'legend') return rect(LEGEND, 112);
      if (this.matches('.cx-home__body')) return rect(BODY, 400);
      // each row 66px tall every 70px down from the list's top (the page list's pitch)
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
  const show = (cat: string): HTMLElement => {
    page ??= bootConsole(document, window, sampleAdapters() as Adapters, { keymap: true });
    page.ctl.S.cat = CATS.findIndex((c) => c.id === cat);
    page.render();
    return document.querySelector<HTMLElement>('#stage .cx-home__body > .cx-list')!;
  };

  it('the Settings column (the rail tabs, then Theme) runs past the legend: marked long, its room whole rows above the legend', () => {
    const list = show('options');
    expect(list.querySelectorAll(':scope > li').length).toBeGreaterThan(5);
    expect(list.hasAttribute('data-long')).toBe(true);
    // The gap above the legend is 297px (608 - 8 - 303); the room is floored to the last whole row in it (the real render
    // at f31f580234: a row ran 1px past the box foot): four rows, the fourth ending at 3 x 70 + 66 = 276px.
    expect(LEGEND - HOME_LIST_CLEAR - BODY).toBe(297);
    expect(document.documentElement.style.getPropertyValue('--cx-list-room')).toBe('276px');
  });

  it('a list that fits keeps the mockup shift: not marked, the room cleared', () => {
    show('options');
    const list = show('online');
    expect(list.querySelectorAll(':scope > li').length * PITCH).toBeLessThanOrEqual(LEGEND - HOME_LIST_CLEAR - BODY);
    expect(list.hasAttribute('data-long')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--cx-list-room')).toBe('');
  });

  it('with no layout to measure (no legend box) nothing is marked', () => {
    vi.restoreAllMocks();
    const list = show('options');
    expect(list.hasAttribute('data-long')).toBe(false);
  });
});
