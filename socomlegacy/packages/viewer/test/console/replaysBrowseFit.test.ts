// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPLAY_PLAYERS_CHARS, REPLAYS_DESC } from '../../src/console/render/replays';
import { at, bare, declIn, fontSizeOf, here, must, rem, rulesOf, side, value, words, type At } from './cascade';

/**
 * LUI-7 (docs/plans/2026-12-09-launcher-submenus.md, "Replays list"): the Replays screen fits the stage at 1280x720,
 * 1920x1080 and 2560x1440 (Interface 100 %). A real render at 1280x720 showed the old drawer taller than its stage, the
 * map title cut off and the picture lost: the fit's 0.8 floor (`src/console/fit.ts`) leaves a stage of 56.25rem there,
 * against 67.5 at 1920x1080 and 2560x1440 (the same rem, a larger root). The Browse card (LUI-0) draws its hero at 16:9
 * of its 40rem, 22.5rem, and its body under it; on this screen (`src/console/replay.css`, the LUI-7 block) the hero
 * gives way first, never under the least that holds its kicker and title, and the body keeps the facts, the result and
 * Watch.
 *
 * jsdom has no layout: the room is computed from the rules (`./cascade`, as `./homeList.test.ts` computes its stage): the
 * viewport less the frame's padding, the header's and the legend's least heights, the screen's padding, the panel head
 * (its crumb, title and description, the description counted at one line per 40 characters, more than its 48ch holds)
 * and the body's margin. The header and the legend may draw taller than their least, so the card must fit with 2rem to
 * spare. A browser adaptation: the launcher look, nothing of the game. The rendered check is a box's browser run.
 */

const SCR = '.cx-screen[data-key="replays"]';
const SHEET = rulesOf(bare(readFileSync(resolve(here, '../../src/console/replay.css'), 'utf-8')));
/** The LUI-7 block's value of `prop` for `<the Replays screen> <sel>`, outside any media query. */
function mine(sel: string, prop: string): string {
  let v: string | null = null;
  for (const r of SHEET) if (r.media.length === 0 && r.sel.includes(`${SCR} ${sel}`)) { const d = declIn(r.body, prop); if (d) v = d; }
  expect(v, `${SCR} ${sel} ${prop}`).not.toBeNull();
  return v!;
}
/** A `font` shorthand's line, in rem: its size times its line-height. */
const lineRem = (font: string, a: At): number => rem(fontSizeOf(font)!, a) * Number(/\/([\d.]+)/.exec(font)![1]);
const font = (sel: string, a: At): number => lineRem(must([sel], 'font', a.w), a);

/** The room the stage leaves the screen body (the card's height), in rem. */
function room(a: At): number {
  const w = a.w;
  const lines = Math.ceil(REPLAYS_DESC.length / 40);
  const head = font('.cx-screen .cx-crumb', a) + 2 * rem(must(['.cx-screen .cx-screenhead__text'], 'gap', w), a)
    + font('.cx-screen .cx-screenhead .cx-title', a) + lines * font('.cx-screen .cx-screenhead__desc', a);
  return a.h / a.px - rem(must(['.cx-app'], 'padding-top', w), a) - rem(must(['.cx-app'], 'padding-bottom', w), a)
    - rem(must(['.cx-header'], 'min-height', w), a) - rem(must(['.cx-legend'], 'min-height', w), a)
    - rem(must(['.cx-screen'], 'padding-top', w), a) - head - rem(must(['.cx-screen__body'], 'margin-top', w), a);
}

/**
 * The card body's least height, in rem: its padding; the facts (Recorded and You one line each, Players at most its
 * clamp) with their row gaps; the result (the strip, its gap, the result line at most its clamp); Watch (its words or
 * its button, the taller); the two gaps between the three.
 */
function bodyNeed(a: At): number {
  const w = a.w;
  const pad = mine('.cx-browse__body', 'padding');
  const clamp = Number(mine('.cx-browse__facts dd', '-webkit-line-clamp'));
  const facts = (2 + clamp) * font('.cx-tv-name', a) + 2 * rem(must(['.cx-browse__facts'], 'row-gap', w), a);
  const result = rem(mine('.cx-replays__strip', 'height'), a) + rem(mine('.cx-replays__result', 'gap'), a)
    + Number(mine('.cx-replays__words', '-webkit-line-clamp')) * font('.cx-tv-sub', a);
  const watch = Math.max(font('.cx-browse__action', a), rem(must(['.cx-btn'], 'height', w), a));
  return rem(side(pad, 0), a) + rem(side(pad, 2), a) + facts + result + watch + 2 * rem(mine('.cx-browse__body', 'gap'), a);
}
/** The hero's least: the rule's, which must hold the kicker and the title in the hero's padding. */
const heroLeast = (a: At): number => rem(mine('.cx-browse__hero', 'min-height'), a);
/** The hero at 16:9 of the card's width (LUI-0: 40rem of 1920). */
const heroFull = (a: At): number => (rem(words(must(['.cx-browse__card'], 'flex', a.w))[2]!, a) * 9) / 16;

describe("LUI-7: the Replays card fits the stage", () => {
  it("the hero gives way before the body, down to a least that holds its kicker and its title", () => {
    const a = at(1920, 1080, 0);
    const [grow, shrink] = words(mine('.cx-browse__hero', 'flex'));
    expect(grow).toBe('0');
    expect(Number(shrink)).toBeGreaterThanOrEqual(100);                                  // the body's shrink is 1 (LUI-0)
    expect(words(must(['.cx-browse__body'], 'flex', 1920))[1]).toBe('1');
    const pad = mine('.cx-browse__herotext', 'padding');
    const text = rem(side(pad, 0), a) + rem(side(pad, 2), a) + font('.cx-tv-cap', a)
      + rem(must(['.cx-browse__herotext'], 'gap', 1920), a) + font('.cx-tv-hero', a);
    expect(heroLeast(a)).toBeGreaterThanOrEqual(text);
    expect(must(['.cx-browse__hero'], 'overflow', 1920)).toBe('hidden');                // the picture cropped, never spilled
  });

  for (const [w, h] of [[1280, 720], [1920, 1080], [2560, 1440]] as const) {
    it(`at ${w}x${h}: the hero at its least and the whole body fit, 2rem to spare`, () => {
      const a = at(w, h, 0);
      expect(room(a) - heroLeast(a) - bodyNeed(a), `${w}x${h}: ${room(a).toFixed(2)}rem of room`).toBeGreaterThanOrEqual(2);
    });
  }

  it("at 1920x1080 and 2560x1440 the hero keeps nine tenths of its 16:9 or more; at 1280x720 it keeps more than its least", () => {
    for (const [w, h] of [[1920, 1080], [2560, 1440]] as const) {
      const a = at(w, h, 0);
      expect(Math.min(heroFull(a), room(a) - bodyNeed(a)), `${w}x${h}`).toBeGreaterThanOrEqual(0.9 * heroFull(a));
    }
    const small = at(1280, 720, 0);
    expect(room(small) - bodyNeed(small)).toBeGreaterThan(heroLeast(small));
  });

  it("at Interface 115 % on 1920x1080 it still fits; past that the body scrolls, as the template body does", () => {
    const a = at(1920, 1080, 1);
    expect(room(a) - heroLeast(a) - bodyNeed(a)).toBeGreaterThanOrEqual(2);
    expect(must(['.cx-browse__body'], 'overflow-y', 1920)).toBe('auto');
    expect(must(['.cx-browse__body'], 'min-height', 1920)).toBe('0');
  });

  it("the rounds strip: a cell per round in the side colours, a round with no winner the ink", () => {
    expect(mine('.cx-replays__round[data-side="seal"]', 'background')).toBe('var(--s2u-lx-section)');
    expect(mine('.cx-replays__round[data-side="terrorist"]', 'background')).toBe('var(--s2u-lx-bad)');
    expect(mine('.cx-replays__round', 'background')).toContain('var(--s2u-lx-ink)');
    expect(value(['.cx-replays__round'], 'background', 1920)).toBeNull();                // no console.css rule: this sheet only
  });
});

/**
 * LUI-7, the coordinator's clip 1 (a real render at 1280x720: the row's one line, rules, rounds, when and length, was cut and
 * the length lost): the row says two lines under the map, by priority -- the rules, then the rounds; the length, then the
 * date alone (the time is the card's Recorded fact and the row's spoken label) -- and each must fit the text column at
 * 1280x720 with the longest plausible words. Widths from the rules, the glyphs counted at 0.6 of the size (wider than the
 * body face's average; the mono face's own advance), the figures at their longest ("LOST 12-13", "PLAYERS" over "16").
 */
const GLYPH = 0.6;
const CAP_TRACK = 0.18;
describe("LUI-7: a Replays row keeps its rules, rounds, length and date at 1280x720 (the coordinator clip 1)", () => {
  const a = at(1280, 720, 0);
  const size = (sel: string): number => rem(fontSizeOf(must([sel], 'font', 1280))!, a);
  /** The row's text column, in rem: the list column (the stage less the card and the gap), less the row's padding, the still, the two gaps and the figures. */
  const textWidth = (): number => {
    const list = a.bar - rem(words(must(['.cx-browse__card'], 'flex', 1280))[2]!, a) - rem(must(['.cx-browse'], 'gap', 1280), a);
    const pad = rem(must(['.cx-browse__row.has-still'], 'padding-left', 1280), a) + rem(side(must(['.cx-browse__row'], 'padding', 1280), 1), a);
    const gap = rem(must(['.cx-browse__row'], 'gap', 1280), a);
    const result = 'LOST 12-13'.length * GLYPH * size('.cx-tv-fig');
    const count = 'PLAYERS'.length * (GLYPH + CAP_TRACK) * size('.cx-tv-cap');
    const figs = result + rem(must(['.cx-browse__figs'], 'gap', 1280), a) + count;
    return list - pad - rem(must(['.cx-browse__still'], 'width', 1280), a) - 2 * gap - figs;
  };
  const fits = (words: string): boolean => words.length * GLYPH * size('.cx-tv-sub') <= textWidth();

  it("the first line, a long rules name and 12 rounds; the second, the longest length and the date", () => {
    expect(fits('Suppression · 12 rounds'), `${textWidth().toFixed(2)}rem`).toBe(true);
    expect(fits('1:02:34 · 2026-10-03')).toBe(true);
    // the one line it replaces did not fit: the clip the render showed
    expect(fits('Suppression · 12 rounds · 2026-10-03 21:30 UTC · 1:02:34')).toBe(false);
  });

  it("the name and the two lines stay inside the 96 design px row with a still", () => {
    const line = (sel: string, lh: number): number => size(sel) * lh;
    const subLh = Number(mine('.cx-browse__text .cx-tv-sub', 'line-height'));
    const nameLh = Number(/\/([\d.]+)/.exec(must(['.cx-tv-name'], 'font', 1280))![1]);
    const pad = must(['.cx-browse__row'], 'padding', 1280);
    const h = rem(side(pad, 0), a) + rem(side(pad, 2), a) + line('.cx-tv-name', nameLh) + 2 * line('.cx-tv-sub', subLh)
      + 2 * rem(mine('.cx-browse__text', 'gap'), a);
    expect(h).toBeLessThanOrEqual(rem(must(['.cx-browse__row.has-still'], 'min-height', 1280), a));
  });
});

/**
 * LUI-7, the coordinator's clip 2: the card's Players fact is drawn at most two lines (the clamp above); the renderer cuts
 * the list to REPLAY_PLAYERS_CHARS with "+N more", the account's name first, so the clamp never hides it. That budget
 * must fit the two lines of the fact's column at the card's width, glyphs at 0.6 of the size, a tenth spare for the words'
 * breaks.
 */
describe("LUI-7: the Players budget fits the fact two lines (the coordinator clip 2)", () => {
  it("two lines of the fact column hold the budget and a tenth more", () => {
    const a = at(1920, 1080, 0);
    const card = rem(words(must(['.cx-browse__card'], 'flex', 1920))[2]!, a);
    const pad = mine('.cx-browse__body', 'padding');
    const dt = 'RECORDED'.length * (GLYPH + CAP_TRACK) * rem(fontSizeOf(must(['.cx-tv-cap'], 'font', 1920))!, a);
    const column = card - rem(side(pad, 1), a) - rem(side(pad, 3), a) - dt - rem(must(['.cx-browse__facts'], 'column-gap', 1920), a);
    const perLine = Math.floor(column / (GLYPH * rem(fontSizeOf(must(['.cx-tv-name'], 'font', 1920))!, a)));
    expect(Number(mine('.cx-browse__facts dd', '-webkit-line-clamp'))).toBe(2);
    expect(2 * perLine).toBeGreaterThanOrEqual(Math.ceil(REPLAY_PLAYERS_CHARS * 1.1));
  });
});
