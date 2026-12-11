// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RECORD_DESC } from '../../src/console/render/profile';
import { MORE, TABS } from '../../src/leaderboard/model';
import { at, fontSizeOf, must, rem, side, words, type At } from './cascade';

/**
 * LUI-14 (docs/plans/2026-12-09-launcher-submenus.md, "Service record"): the Service record fits the stage at 1280x720,
 * 1920x1080 and 2560x1440 (Interface 100 %) and at Interface 115 % on 1920x1080, as test/console/replaysBrowseFit.test.ts
 * holds the Replays card. The record card has no picture: its hero is only as tall as the name (the LUI-14 block of
 * `src/console/console.css`), and its body holds three facts (Clan, Ranking, Score), the rank line and Refresh.
 *
 * jsdom has no layout: the room is computed from the rules (`./cascade`): the viewport less the frame padding, the
 * header and legend least heights, the screen padding, the panel head (its crumb, title and description, the
 * description counted at one line per 40 characters) and the body margin. The header and the legend may draw taller
 * than their least, so the card must fit with 2rem to spare, and never less than 8 px clear of the legend. The list is
 * a scroll box (OT.R232), so only its rows are held: a board row keeps its name and its three places at 1280x720. A
 * browser adaptation: the launcher look, nothing of the game. The rendered check is a box browser run.
 */

const SCR = '.cx-screen[data-key="record"]';
/** A `font` shorthand line, in rem: its size times its line-height. */
const lineRem = (font: string, a: At): number => rem(fontSizeOf(font)!, a) * Number(/\/([\d.]+)/.exec(font)![1]);
const font = (sel: string, a: At): number => lineRem(must([sel], 'font', a.w), a);

/** The room the stage leaves the screen body (the card height), in rem. */
function room(a: At): number {
  const w = a.w;
  const lines = Math.ceil(RECORD_DESC.length / 40);
  const head = font('.cx-screen .cx-crumb', a) + 2 * rem(must(['.cx-screen .cx-screenhead__text'], 'gap', w), a)
    + font('.cx-screen .cx-screenhead .cx-title', a) + lines * font('.cx-screen .cx-screenhead__desc', a);
  return a.h / a.px - rem(must(['.cx-app'], 'padding-top', w), a) - rem(must(['.cx-app'], 'padding-bottom', w), a)
    - rem(must(['.cx-header'], 'min-height', w), a) - rem(must(['.cx-legend'], 'min-height', w), a)
    - rem(must(['.cx-screen'], 'padding-top', w), a) - head - rem(must(['.cx-screen__body'], 'margin-top', w), a);
}

/** The hero: the rule least height, which must hold the name in the hero padding. */
const hero = (a: At): number => rem(must([`${SCR} .cx-browse__hero`], 'min-height', a.w), a);

/**
 * The card body, in rem: its padding; the three facts (one line each; a clan name is at most 16 characters, a ranking
 * and a score a few figures) with their row gaps; the rank line; Refresh (its words or its button, the taller); the
 * two gaps between the three parts.
 */
function bodyNeed(a: At): number {
  const w = a.w;
  const pad = must(['.cx-browse__body'], 'padding', w);
  const facts = 3 * font('.cx-tv-name', a) + 2 * rem(must(['.cx-browse__facts'], 'row-gap', w), a);
  const rank = Math.max(font('.cx-tv-name', a), rem(must([`${SCR} .cx-record__rank .cx-ico`], 'height', w), a));
  const action = Math.max(font('.cx-browse__action', a), rem(must(['.cx-btn'], 'height', w), a));
  return rem(side(pad, 0), a) + rem(side(pad, 2), a) + facts + rank + action + 2 * rem(must(['.cx-browse__body'], 'gap', w), a);
}

describe('LUI-14: the Service record card fits the stage', () => {
  it('the hero is as tall as its name, not the 16:9 of a picture the card does not have', () => {
    const a = at(1920, 1080, 0);
    expect(must([`${SCR} .cx-browse__hero`], 'aspect-ratio', 1920)).toBe('auto');
    const pad = must(['.cx-browse__herotext'], 'padding', 1920);
    expect(hero(a)).toBeGreaterThanOrEqual(rem(side(pad, 0), a) + rem(side(pad, 2), a) + font('.cx-tv-hero', a));
    expect(must(['.cx-browse__hero'], 'overflow', 1920)).toBe('hidden');
  });

  for (const [w, h, ui] of [[1280, 720, 0], [1920, 1080, 0], [2560, 1440, 0], [1920, 1080, 1]] as const) {
    it(`at ${w}x${h}, Interface ${ui ? '115' : '100'} %: the hero and the whole body fit, Refresh in view, 2rem and 8 px clear of the legend`, () => {
      const a = at(w, h, ui);
      const spare = room(a) - hero(a) - bodyNeed(a);
      expect(spare, `${w}x${h}: ${room(a).toFixed(2)}rem of room`).toBeGreaterThanOrEqual(2);
      expect(spare * a.px).toBeGreaterThanOrEqual(8);
    });
  }
});

/** Widths from the rules, the glyphs counted at 0.6 of the size (the mono advance), the caps with their tracking. */
const GLYPH = 0.6;
const CAP_TRACK = 0.18;
describe('LUI-14: a board row keeps its name and its three places at 1280x720', () => {
  // The box at 724d25a429: with the template figure gap the name column was 0.063rem short of Respawn kills; the
  // record screen sets its figures closer (the LUI-14 block), and every board name the page can show keeps 0.25rem spare.
  it('every board name, with 999 of 999 in each period, fits the list column beside the card, 0.25rem spare', () => {
    const a = at(1280, 720, 0);
    const size = (sel: string): number => rem(fontSizeOf(must([sel], 'font', 1280))!, a);
    const list = a.bar - rem(words(must(['.cx-browse__card'], 'flex', 1280))[2]!, a) - rem(must(['.cx-browse'], 'gap', 1280), a);
    const pad = must(['.cx-browse__row'], 'padding', 1280);
    const fig = Math.max('999 of 999'.length * GLYPH * size('.cx-tv-fig'), 'THIS WEEK'.length * (GLYPH + CAP_TRACK) * size('.cx-tv-cap'));
    const figs = 3 * fig + 2 * rem(must([`${SCR} .cx-browse__figs`], 'gap', 1280), a);
    const text = list - rem(side(pad, 1), a) - rem(side(pad, 3), a) - rem(must(['.cx-browse__row'], 'gap', 1280), a) - figs;
    const names = [...TABS, ...MORE].map((b) => b.label);
    expect(names).toContain('Respawn kills');
    for (const n of names) expect(n.length * GLYPH * size('.cx-tv-name') + 0.25, `${n}: ${text.toFixed(2)}rem for the name`).toBeLessThanOrEqual(text);
  });
});

/**
 * LUI-14, the render of 6885ac6167: a Browse row draws its name and lines on one line each, cut with an ellipsis; a
 * record note is a sentence (the friends hint, the no-counted-match line), so on the record screen a note row lets its
 * words break instead of losing their end. A row with figures keeps one line.
 */
describe('LUI-14: a record note row wraps its words, never cut', () => {
  it('the muted row text breaks on the record screen only', () => {
    expect(must([`${SCR} .cx-browse__row.is-muted .cx-browse__text > *`], 'white-space', 1280)).toBe('normal');
    expect(must(['.cx-browse__text > *'], 'white-space', 1280)).toBe('nowrap');
  });
});
