import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAGE, PAGE_RULES, at, bare, declIn, here, rem, rulesOf, value, words } from './cascade';

/**
 * LUI-0 (docs/plans/2026-12-09-launcher-submenus.md; LUI.R3, the house look): the Browse template and its parts drawn at
 * the launcher TV sizes, read from the sheet (`src/console/console.css`, the LUI-0 block at its end) as the cascade
 * resolves it (`./cascade`; jsdom has no layout). Rows of 84 design px, 96 with a map still of 150x84; a card of 640 of
 * 1920; 22 px body text through the launcher text token (LR-46); one gold focus (a 4 px gold bar, a lit fill, a 1.5 px
 * gold edge); the block, the tabs and the Ours mark. Every class of the block is new, so no rule above it changes. A
 * browser adaptation: the launcher look, nothing of the game.
 */

const TV = 1920;
const A = (): ReturnType<typeof at> => at(1920, 1080, 0);
const SCALE = 1.08;
const px = (n: number): number => n / 16;              // design px in rem (1rem = 16 design px)
const len = (sel: string, prop: string, w = TV): number => {
  const v = value([sel], prop, w);
  expect(v, `${sel} ${prop}`).not.toBeNull();
  return rem(v!, A());
};
const MARK = 'LUI-0 (docs/plans/2026-12-09-launcher-submenus.md';
/** The sheet as written, its comments kept (`PAGE` has them stripped): the block is found by its opening comment. */
const RAW = readFileSync(resolve(here, '../../src/console/console.css'), 'utf-8');

describe("LUI-0: the rows, the still and the card at the TV sizes", () => {
  it("a row is 84 design px at least, 96 with a map still", () => {
    expect(len('.cx-browse__row', 'min-height')).toBeCloseTo(px(84), 5);
    expect(len('.cx-browse__row.has-still', 'min-height')).toBeCloseTo(px(96), 5);
  });

  it("the map still is 150 by 84 design px", () => {
    expect(len('.cx-browse__still', 'width')).toBeCloseTo(px(150), 5);
    expect(len('.cx-browse__still', 'height')).toBeCloseTo(px(84), 5);
  });

  it("the card takes 640 design px of the 1920 stage, the list the rest", () => {
    const card = words(value(['.cx-browse__card'], 'flex', TV)!);
    expect(card.slice(0, 2)).toEqual(['0', '1']);
    expect(rem(card[2]!, A())).toBeCloseTo(px(640), 5);
    expect(words(value(['.cx-browse__main'], 'flex', TV)!)).toEqual(['1', '1', '0']);
    expect(value(['.cx-browse'], 'display', TV)).toBe('flex');
  });

  it("at the phone rule the card goes under the list", () => {
    expect(value(['.cx-browse'], 'flex-direction', 600)).toBe('column');
    expect(value(['.cx-browse'], 'flex-direction', TV)).toBeNull();
  });
});

describe("LUI-0: the type roles, through the text token", () => {
  const ROLES: [string, number, 'body' | 'mono'][] = [
    ['.cx-tv-name', 22, 'body'], ['.cx-tv-sub', 17, 'body'], ['.cx-tv-fig', 22, 'mono'], ['.cx-tv-cap', 12, 'mono'], ['.cx-tv-hero', 34, 'body'],
  ];
  for (const [sel, size, face] of ROLES) {
    it(`${sel}: ${size} design px times the token, in the ${face} face`, () => {
      const v = value([sel], 'font-size', TV)!;
      expect(v).toContain('var(--cx-text-scale)');
      expect(rem(v, A())).toBeCloseTo(px(size) * SCALE, 5);
      expect(value([sel], 'font', TV)).toContain(face === 'mono' ? 'var(--s2u-font-mono)' : 'var(--s2u-font-body)');
    });
  }

  it("the figures are tabular; the captions mono capitals in the section blue", () => {
    expect(value(['.cx-tv-fig'], 'font-variant-numeric', TV)).toBe('tabular-nums');
    expect(value(['.cx-tv-cap'], 'text-transform', TV)).toBe('uppercase');
    expect(value(['.cx-tv-cap'], 'color', TV)).toBe('var(--s2u-lx-section)');
  });
});

describe("LUI-0: the one gold focus", () => {
  it("a 4 design px gold bar and a 1.5 design px gold edge, over a lit gold fill, and no second ring", () => {
    const shadow = value(['.cx-focus-gold.is-focused'], 'box-shadow', TV)!;
    expect(shadow).toContain('inset var(--cx-focus-bar) 0 0 var(--s2u-lx-accent)');
    expect(shadow).toContain('inset 0 0 0 var(--cx-focus-edge) var(--s2u-lx-accent)');
    expect(rem('var(--cx-focus-bar)', A())).toBeCloseTo(px(4), 5);
    expect(rem('var(--cx-focus-edge)', A())).toBeCloseTo(px(1.5), 5);
    expect(value(['.cx-focus-gold.is-focused'], 'background', TV)).toBe('var(--cx-focus-fill)');
    expect(PAGE).toMatch(/--cx-focus-fill:\s*color-mix\(in srgb, var\(--s2u-lx-accent\)/);
    expect(value(['.cx-focus-gold.is-focused'], 'outline', TV)).toBe('none');
  });

  it("the keyboard focus wears the same gold, not another ring", () => {
    const rule = PAGE_RULES.find((r) => !r.layered && r.media.length === 0 && r.sel.includes('.cx-focus-gold:focus-visible'));
    expect(rule).toBeDefined();
    expect(rule!.sel).toContain('.cx-focus-gold.is-focused');
  });

  it("in forced colours, where shadows are not drawn, the focus is an outline", () => {
    const forced = PAGE_RULES.filter((r) => r.media.includes('(forced-colors: active)') && r.sel.includes('.cx-focus-gold.is-focused'));
    expect(forced).toHaveLength(1);
    expect(declIn(forced[0]!.body, 'outline')).toBe('2px solid CanvasText');
  });

  it("under reduced motion the focus does not ease in", () => {
    const still = PAGE_RULES.filter((r) => r.media.includes('(prefers-reduced-motion: reduce)') && r.sel.includes('.cx-focus-gold'));
    expect(still).toHaveLength(1);
    expect(declIn(still[0]!.body, 'transition')).toBe('none');
  });
});

describe("LUI-0: the card, the tabs, the block and the Ours mark", () => {
  it("the hero is the still at 16:9 under a shade; the primary action in the bright gold", () => {
    expect(value(['.cx-browse__hero'], 'aspect-ratio', TV)).toBe('16 / 9');
    expect(value(['.cx-browse__shade'], 'background', TV)).toContain('linear-gradient');
    expect(value(['.cx-browse__action.is-primary'], 'color', TV)).toBe('var(--s2u-lx-accent-hi)');
  });

  it("the current tab is underlined in gold", () => {
    expect(value(['.cx-browse__tab.is-current::after'], 'background', TV)).toBe('var(--s2u-lx-accent)');
  });

  it("the block: a bar at its left in its kind (bad for an error, the section blue while loading)", () => {
    expect(value(['.cx-state--error'], 'box-shadow', TV)).toContain('var(--s2u-lx-bad)');
    expect(value(['.cx-state--loading'], 'box-shadow', TV)).toContain('var(--s2u-lx-section)');
    expect(value(['.cx-state'], 'display', TV)).toBe('flex');
  });

  it("the Ours mark is a small plain chip", () => {
    const v = value(['.cx-ours'], 'font-size', TV)!;
    expect(v).toContain('var(--cx-text-scale)');
    expect(value(['.cx-ours'], 'text-transform', TV)).toBe('uppercase');
  });
});

describe("LUI-0: the block touches nothing above it", () => {
  it("every rule of the LUI-0 block names only its own new classes (or declares its own sizes on the root)", () => {
    const at0 = RAW.lastIndexOf('/*', RAW.indexOf(MARK));
    expect(RAW.indexOf(MARK)).toBeGreaterThan(0);
    const mine = rulesOf(bare(RAW.slice(at0)));
    expect(mine.length).toBeGreaterThan(10);
    const own = /\.cx-(browse|focus-gold|tv-|state|ours)/;
    const off = mine.flatMap((r) => r.sel).filter((s) => s !== ':root[data-console]' && !own.test(s));
    expect(off).toEqual([]);
    // and no class of the block is named above it
    const above = bare(RAW.slice(0, at0));
    expect(above).not.toMatch(/\.cx-(browse|focus-gold|tv-|state|ours)\b/);
  });
});
