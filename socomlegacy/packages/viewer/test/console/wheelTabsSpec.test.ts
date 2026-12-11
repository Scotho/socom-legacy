import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { declsOf, here, mediaHolds, PAGE_RULES } from './cascade';

/**
 * The rendered wheel spec (`e2e/wheelTabs.spec.ts`, LATER 335) against the page's rules, read without a browser
 * (`./cascade`). The box's B193 e2e (a8089b5ef; red the same at aeae3e91b, 2026-10-30) failed wheelTabs.spec.ts:85:
 * Settings' Home list at 1280x720 computed `overflow-y: visible`, the spec expected `auto`. The cause was LR-23 (LR.R22,
 * the owner, 2026-10-27: the mockup's list, "adopted wholesale"): above the phone rule the page's Home list slides by the
 * focused row (`--cx-list-shift`) and does not scroll (`overflow: visible`, pinned by `./lr23Home.test.ts`).
 *
 * LR.R22 as amended by the owner 2026-12-09 (option A: a list taller than the room above the legend scrolls): the LUI-2
 * Settings rail made the Settings column taller than that room at 1280x720, so there it is marked `data-long`
 * (`src/console/render/home.ts` `fitHomeList`) and is a scroll box ending 8px above the legend; a list that fits is exactly
 * as LR.R22 says. The spec now expects both cases at its 1280x720: Settings `auto`, a short category (Online) `visible`.
 * A browser launcher adaptation: nothing of the game.
 */

const SPEC = readFileSync(resolve(here, '../../e2e/wheelTabs.spec.ts'), 'utf-8');
const LIST = '.cx-home.is-page .cx-home__body > .cx-list';

/** The page's own last `overflow` / `overflow-y` for a selector ending `tail` at `w` x `h` (unlayered rules, in order). */
function overflowY(tail: string, w: number, h: number): string | null {
  let v: string | null = null;
  for (const r of PAGE_RULES) {
    if (r.layered || !r.sel.some((s) => s.endsWith(tail)) || !r.media.every((m) => mediaHolds(m, { w, h }))) continue;
    for (const [n, val] of declsOf(r.body)) if (n === 'overflow' || n === 'overflow-y') v = val.split(/\s+/).at(-1)!;
  }
  return v;
}

describe("wheelTabs.spec.ts: the page Home list at the spec's 1280x720, LR.R22 as amended by the owner 2026-12-09 (option A)", () => {
  it('the spec opens the page at 1280x720', () => {
    expect(SPEC).toMatch(/setViewportSize\(\{ width: 1280, height: 720 \}\)/);
  });

  it('a list that fits is no scroll box (LR.R22): the base rule, read without data-long, stays visible', () => {
    expect(overflowY(LIST, 1280, 720)).toBe('visible');
  });

  it('a list marked data-long (taller than the room above the legend) is a scroll box: the amended case', () => {
    expect(overflowY(`${LIST}[data-long]`, 1280, 720)).toBe('auto');
  });

  it('the spec expects exactly the two cases: Settings (long at 1280x720) auto, a short category visible', () => {
    const expected = [...SPEC.matchAll(/expect\((\w+)\.oy\)\.toBe\('([^']+)'\)/g)].map((m) => [m[1], m[2]]);
    expect(expected).toEqual([['gLong', overflowY(`${LIST}[data-long]`, 1280, 720)], ['gShort', overflowY(LIST, 1280, 720)]]);
  });
});
