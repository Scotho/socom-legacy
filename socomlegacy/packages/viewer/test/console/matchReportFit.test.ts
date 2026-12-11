// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPORT_DESC, REPORT_FACTS_MAX } from '../../src/console/render/report';
import { at, bare, declIn, fontSizeOf, here, must, rem, rulesOf, side, words, type At } from './cascade';

/**
 * LUI-19 (docs/plans/2026-12-09-launcher-submenus.md, "Match report"): the Match report screen fits the stage at 1280x720,
 * 1920x1080 and 2560x1440 (Interface 100 %) and at Interface 115 % on 1920x1080, computed from the rules as
 * `./replaysBrowseFit.test.ts` computes the Replays screen (jsdom has no layout): the viewport less the frame padding,
 * the header and the legend at their least, the screen padding, the panel head and the body margin; the card at the
 * least of its hero (its block in `src/console/replay.css` lets the hero give way first) and its whole body (every fact
 * at its two-line clamp), 2rem spare so nothing sits under the legend. The card carries no action (Back is Circle on
 * the bar). A player row keeps its line at 1280x720 with the longest plausible words. A browser adaptation.
 */

const SCR = '.cx-screen[data-key="report"]';
/** The report block is console.css's (after LUI-0's Browse block); the Replays block it is compared with is replay.css's. */
const SHEET = [
  ...rulesOf(bare(readFileSync(resolve(here, '../../src/console/console.css'), 'utf-8'))),
  ...rulesOf(bare(readFileSync(resolve(here, '../../src/console/replay.css'), 'utf-8'))),
];
/** The LUI-19 block value of `prop` for `<the Match report screen> <sel>`, outside any media query. */
function mine(sel: string, prop: string): string {
  let v: string | null = null;
  for (const r of SHEET) if (r.media.length === 0 && r.sel.includes(`${SCR} ${sel}`)) { const d = declIn(r.body, prop); if (d) v = d; }
  expect(v, `${SCR} ${sel} ${prop}`).not.toBeNull();
  return v!;
}
const lineRem = (font: string, a: At): number => rem(fontSizeOf(font)!, a) * Number(/\/([\d.]+)/.exec(font)![1]);
const font = (sel: string, a: At): number => lineRem(must([sel], 'font', a.w), a);

/** The room the stage leaves the screen body, in rem (as the Replays fit test reads it). */
function room(a: At): number {
  const w = a.w;
  const lines = Math.ceil(REPORT_DESC.length / 40);
  const head = font('.cx-screen .cx-crumb', a) + 2 * rem(must(['.cx-screen .cx-screenhead__text'], 'gap', w), a)
    + font('.cx-screen .cx-screenhead .cx-title', a) + lines * font('.cx-screen .cx-screenhead__desc', a);
  return a.h / a.px - rem(must(['.cx-app'], 'padding-top', w), a) - rem(must(['.cx-app'], 'padding-bottom', w), a)
    - rem(must(['.cx-header'], 'min-height', w), a) - rem(must(['.cx-legend'], 'min-height', w), a)
    - rem(must(['.cx-screen'], 'padding-top', w), a) - head - rem(must(['.cx-screen__body'], 'margin-top', w), a);
}

/** The card body at its most: its padding, every fact at its clamp, the row gaps between them. */
function bodyNeed(a: At): number {
  const pad = mine('.cx-browse__body', 'padding');
  const clamp = Number(mine('.cx-browse__facts dd', '-webkit-line-clamp'));
  const facts = REPORT_FACTS_MAX * clamp * font('.cx-tv-name', a) + (REPORT_FACTS_MAX - 1) * rem(must(['.cx-browse__facts'], 'row-gap', a.w), a);
  return rem(side(pad, 0), a) + rem(side(pad, 2), a) + facts;
}
const heroLeast = (a: At): number => rem(mine('.cx-browse__hero', 'min-height'), a);

describe("LUI-19: the Match report card fits the stage", () => {
  it("the hero gives way before the body, down to a least that holds its kicker and its title", () => {
    const a = at(1920, 1080, 0);
    const [grow, shrink] = words(mine('.cx-browse__hero', 'flex'));
    expect(grow).toBe('0');
    expect(Number(shrink)).toBeGreaterThanOrEqual(100);
    const pad = mine('.cx-browse__herotext', 'padding');
    const text = rem(side(pad, 0), a) + rem(side(pad, 2), a) + font('.cx-tv-cap', a)
      + rem(must(['.cx-browse__herotext'], 'gap', 1920), a) + font('.cx-tv-hero', a);
    expect(heroLeast(a)).toBeGreaterThanOrEqual(text);
  });

  for (const [w, h, ui] of [[1280, 720, 0], [1920, 1080, 0], [2560, 1440, 0], [1920, 1080, 1]] as const) {
    it(`at ${w}x${h}, Interface ${ui ? '115' : '100'} %: the hero at its least and the whole body fit, 2rem to spare`, () => {
      const a = at(w, h, ui);
      expect(room(a) - heroLeast(a) - bodyNeed(a), `${w}x${h}: ${room(a).toFixed(2)}rem of room`).toBeGreaterThanOrEqual(2);
    });
  }

  it("every fact is held to two lines, so a long room name never pushes the card past the stage", () => {
    expect(Number(mine('.cx-browse__facts dd', '-webkit-line-clamp'))).toBe(2);
    expect(mine('.cx-browse__facts dd', 'overflow')).toBe('hidden');
  });
});

/**
 * The Replays card (LUI-7) gains a second action where the match is stored: Match report beside Watch. Both stay on one
 * line in the card body (so the LUI-7 fit, which counts one line of actions, still holds) with the longest Watch words.
 */
describe("LUI-19: the Replays card keeps Watch and Match report on one line", () => {
  it("the longest pair fits the card body width at the action size", () => {
    const a = at(1920, 1080, 0);
    const replaysPad = (() => {
      let v: string | null = null;
      for (const r of SHEET) if (r.media.length === 0 && r.sel.includes('.cx-screen[data-key="replays"] .cx-browse__body')) { const d = declIn(r.body, 'padding'); if (d) v = d; }
      expect(v).not.toBeNull();
      return v!;
    })();
    const card = rem(words(must(['.cx-browse__card'], 'flex', 1920))[2]!, a);
    const inner = card - rem(side(replaysPad, 1), a) - rem(side(replaysPad, 3), a);
    const size = rem(fontSizeOf(must(['.cx-browse__action'], 'font', 1920))!, a);
    const glyph = rem(must(['.cx-btn'], 'height', 1920), a);                       // the glyph is round: its width is its height
    const inGap = rem(must(['.cx-browse__action'], 'gap', 1920), a);
    const between = rem(words(must(['.cx-browse__actions'], 'gap', 1920))[1]!, a);
    const one = (label: string): number => glyph + inGap + label.length * (GLYPH + 0.06) * size;
    expect(one('Watch after the round') + between + one('Match report'), `${inner.toFixed(2)}rem`).toBeLessThanOrEqual(inner);
  });
});

/**
 * A player row at 1280x720: the name and its two lines (the side and a bot; head shots and the hit share) beside four
 * figures (Kills, Deaths, Score, Assists with its Ours mark), each figure as wide as its caption or its value (3 digits),
 * glyphs at 0.6 of the size as the Replays fit test counts them; every line with 0.5rem to spare. The box run at
 * a3f27e4999 caught the first layout (all four on one line) 11rem over at 1280x720.
 */
const GLYPH = 0.6;
const CAP_TRACK = 0.18;
describe("LUI-19: a player row keeps its line at 1280x720", () => {
  it("the longest plausible name and lines fit the text column beside the four figures, 0.5rem to spare", () => {
    const a = at(1280, 720, 0);
    const size = (sel: string): number => rem(fontSizeOf(must([sel], 'font', 1280))!, a);
    const cap = (wordsOf: string): number => wordsOf.length * (GLYPH + CAP_TRACK) * size('.cx-tv-cap');
    const list = a.bar - rem(words(must(['.cx-browse__card'], 'flex', 1280))[2]!, a) - rem(must(['.cx-browse'], 'gap', 1280), a);
    const pad = 2 * rem(side(must(['.cx-browse__row'], 'padding', 1280), 1), a);
    const gap = rem(must(['.cx-browse__row'], 'gap', 1280), a);
    const figGap = rem(must(['.cx-browse__figs'], 'gap', 1280), a);
    const ours = 'OURS'.length * (GLYPH + CAP_TRACK) * size('.cx-tv-cap') + 1;   // the mark and its margin, generously
    // the widest value: 3 digits, or a negative score as the match page draws it (the review of 437b7f9e4d)
    const fig = (caption: string, values: readonly string[]): number => Math.max(cap(caption), ...values.map((v) => v.length * GLYPH * size('.cx-tv-fig')));
    // the counts at 3 digits; the score signed, down to a four-character -100 (the reviewer LATER on d2d02861cb)
    const figs = fig('KILLS', ['999']) + fig('DEATHS', ['999']) + fig('SCORE', ['999', '-12', '-100']) + fig('ASSISTS', ['999']) + ours + 3 * figGap;
    const text = list - pad - gap - figs;
    const sub = (line: string): number => line.length * GLYPH * size('.cx-tv-sub');
    expect(sub('Terrorists · Bot') + 0.5, `${text.toFixed(2)}rem`).toBeLessThanOrEqual(text);
    expect(sub('12 head shots · 100% hit') + 0.5, `${text.toFixed(2)}rem`).toBeLessThanOrEqual(text);
    expect('WWWWWWWWWWWWWWWW'.length * GLYPH * size('.cx-tv-name') + 0.5, `${text.toFixed(2)}rem`).toBeLessThanOrEqual(text);
    // the one line it replaces did not fit: the red the box run showed
    expect(sub('Terrorists · Bot · 12 head shots · 100% hit')).toBeGreaterThan(text);
  });
});
