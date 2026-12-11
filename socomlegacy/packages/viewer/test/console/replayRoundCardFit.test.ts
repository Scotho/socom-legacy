// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rootFontPx } from '../../src/console/fit';
import { at, bare, declIn, fontSizeOf, here, must, rem, rulesOf, side, words, type At, type Rule } from './cascade';
import { fit, shortRoom } from './replayViewerRoom';

/**
 * LUI-18 (docs/plans/2026-12-09-launcher-submenus.md, "Round summary"): the round summary card over the replay world
 * (`src/modern/replays/roundCard.ts`, its sheet the LUI-18 block at the end of `src/console/replay.css`) fits the world box
 * LUI-16 lays out, at 1280x720, 1920x1080 and 2560x1440 in the wide layout and at 844x390 in the short landscape.
 * - Wide: its least height -- the round line with the pause toggle, the winner, how it ended beside the score, one kill,
 *   the actions -- stands inside the world less its inset, so the actions are always drawn and the kill list is what
 *   scrolls; every line holds its words on one line.
 * - The phone and the short landscape (the world about 386x217 px at 844x390): the compact card -- the round line with the
 *   pause toggle, the winner, the score, the actions; the kills and how the round ended are not drawn there (one kill
 *   row in a scroll box the pad cannot scroll is no use), and the line under the winner holds the score alone.
 * It never reaches past the world (so never under the legend, which LUI-16 keeps 8 px clear).
 *
 * jsdom has no layout: the room is LUI-16 own model (`./replayViewerRoom`, moved there from `./replayViewerFit.test.ts`
 * so it is the same sums, never a copy): the wide world box from `fit`, the short landscape world box from `shortRoom`.
 * Widths of words are counted at 0.6 of the size per glyph plus the tracking, as the sibling tests count them. A browser
 * adaptation: the launcher look, nothing of the game.
 */

const VIEWER = rulesOf(bare(readFileSync(resolve(here, '../../src/console/replay.css'), 'utf-8')));
const CARD = '[data-cx-viewer] .cx-replay-round';
const PHONE = '(width <= 760px), (max-height: 550px) and (orientation: landscape)';
const GLYPH = 0.6;
/** The longest words each line must hold. */
const LONGEST_ROUND = 'Round 12 of 12';
const LONGEST_ENDING = 'Terrorists eliminated';
const LONGEST_SCORE = 'SEALs 12 – 12 Terrorists';
const LONGEST_WEAPON = 'MGL-140 · HS';
const PAUSE_WORDS = 'Pause at round end';
const ACTIONS = ['Next round', 'Replay round', 'Match report'];
/** The least width a kill row leaves each name. */
const NAME_LEAST = 4;

/** The value of `prop` on the rule named exactly `sel` in `sheet` under `media` (`null`: outside any), the last declared. */
function ruleProp(sheet: Rule[], sel: string, prop: string, media: string | null): string | null {
  let v: string | null = null;
  for (const r of sheet) {
    const inside = media === null ? r.media.length === 0 : r.media.length === 1 && r.media[0] === media;
    if (!inside || !r.sel.includes(sel)) continue;
    const d = declIn(r.body, prop) ?? (prop === 'font-size' ? fontSizeOf(declIn(r.body, 'font') ?? '') : null);
    if (d) v = d;
  }
  return v;
}
/** The card sheet value of `<CARD><part> prop`, the phone rules over the base where `phone`. */
function card(part: string, prop: string, phone = false): string {
  const sel = `${CARD}${part}`;
  const v = (phone ? ruleProp(VIEWER, sel, prop, PHONE) : null) ?? ruleProp(VIEWER, sel, prop, null);
  expect(v, `${sel} ${prop}${phone ? ' (phone)' : ''}`).not.toBeNull();
  return v!;
}
const em = (v: string): number => Number.parseFloat(v);
const size = (part: string, a: At, phone: boolean): number => rem(card(part, 'font-size', phone), a);
const lineH = (part: string, a: At, phone: boolean): number => size(part, a, phone) * Number(/\/([\d.]+)/.exec(card(part, 'font'))![1]);
const text = (s: string, part: string, a: At, phone: boolean): number => {
  const track = ruleProp(VIEWER, `${CARD}${part}`, 'letter-spacing', null);
  return s.length * (GLYPH + (track ? em(track) : 0)) * size(part, a, phone);
};

interface Room { worldW: number; worldH: number }

/**
 * The wide world box, as LUI-16 lays it out and its fit test computes it (`./replayViewerRoom` `fit`, the transport under
 * it and the rail beside it): its height and width in rem.
 */
function wideWorld(a: At): Room {
  const f = fit(a);
  return { worldH: f.worldH, worldW: f.worldW };
}

/** The short landscape world box (`./replayViewerRoom` `shortRoom`: the stage row less the head, beside the transport). */
function shortWorld(w: number, h: number): { a: At; room: Room } {
  const a: At = { w, h, ui: 0, px: rootFontPx(w, h, 0), bar: 0 };
  const r = shortRoom(w, h, a);
  return { a, room: { worldH: r.body, worldW: r.col } };
}

interface Fit { least: number; room: number; inner: number; top: number; line: number; lineW: number; actions: number; kill: number }

function fitIn(world: Room, a: At, phone: boolean): Fit {
  const inset = rem(card('', 'inset', phone), a);
  const pad = card('', 'padding', phone);
  const padY = rem(side(pad, 0), a), padX = rem(side(pad, 1), a);
  const gap = rem(card('', 'gap', phone), a);
  const hit = rem('var(--s2u-hit-min)', a);
  const width = Math.min(36, world.worldW - 2 * inset);
  const inner = width - 2 * padX;

  // the round line: the round, the Ours mark (console.css `.cx-ours`), the pause toggle with its box
  const oursF = must(['.cx-ours'], 'font', a.w);
  const ours = rem(must(['.cx-ours'], 'margin-left', a.w), a) + 2 * rem(side(must(['.cx-ours'], 'padding', a.w), 1), a) + 2 / a.px
    + 'Ours'.length * (GLYPH + em(must(['.cx-ours'], 'letter-spacing', a.w))) * rem(fontSizeOf(oursF)!, a);
  const pausePad = 2 * rem(side(card('__pause', 'padding'), 1), a);
  const pause = pausePad + rem(card('__pause::before', 'width'), a) + rem(card('__pause', 'gap'), a) + text(PAUSE_WORDS, '__pause', a, phone);
  const top = text(LONGEST_ROUND, '__round', a, phone) + ours + rem(card('__top', 'gap'), a) + pause;

  // how it ended beside the score (the score alone in the compact card), one line where it fits, else two
  const score = text(LONGEST_SCORE, '__score', a, phone);
  const lineW = phone ? score : text(LONGEST_ENDING, '__line', a, phone) + rem(side(card('__line', 'gap'), 1), a) + score;
  const line = lineW <= inner ? 1 : 2;

  // the actions, one line
  const actPad = 2 * rem(side(card('__act', 'padding', phone), 1), a);
  const actions = ACTIONS.reduce((n, s) => n + actPad + text(s, '__act', a, phone), 0) + (ACTIONS.length - 1) * rem(side(card('__actions', 'gap'), 1), a);

  // a kill row (wide only): its fixed columns, the weapon, two names at their least
  const cols = words(card('__kill', 'grid-template-columns'));
  const kill = phone ? 0 : rem(cols[0]!, a) + rem(cols[4]!, a) + 4 * rem(card('__kill', 'column-gap'), a) + 2 * rem(side(card('__kill', 'padding'), 1), a)
    + text(LONGEST_WEAPON, '__weapon', a, phone) + 2 * NAME_LEAST;

  const rows = Math.max(hit, rem(card('__top', 'min-height'), a)) + lineH('__title', a, phone) + line * lineH('__line', a, phone) + hit;
  const least = phone ? 2 * padY + rows + 3 * gap : 2 * padY + rows + rem(card('__kills', 'min-height'), a) + 4 * gap;
  return { least, room: world.worldH - 2 * inset, inner, top, line, lineW, actions, kill };
}

/** The rules of the compact card (the phone media query) for `<CARD><part>`. */
const compact = (part: string, prop: string): string | null => ruleProp(VIEWER, `${CARD}${part}`, prop, PHONE);

describe("LUI-18: the round summary card fits the replay world", () => {
  it("over the world and its HUD, inside it: its inset on every side, no taller than the world less the inset", () => {
    expect(card('', 'position')).toBe('absolute');
    expect(Number(card('', 'z-index'))).toBeGreaterThan(1);              // over the HUD (z-index 1)
    for (const phone of [false, true]) {
      const inset = card('', 'inset', phone);
      expect(card('', 'max-height', phone)).toBe(`calc(100% - 2 * ${inset})`);
      expect(card('', 'width', phone)).toContain(`calc(100% - 2 * ${inset})`);
    }
    expect(card('', 'overflow')).toBe('hidden');
    expect(card('__kills', 'overflow-y')).toBe('auto');                 // the kill list is what scrolls
    expect(words(card('__kills', 'flex'))[0]).toBe('1');
    for (const part of ['__top', '__title', '__line', '__actions']) expect(words(card(part, 'flex'))[0], part).toBe('none');
  });

  it("the compact card on the phone and the short landscape: no kills and no ending line, the winner, the score, the actions", () => {
    for (const part of ['__kills', '__none', '__ending']) expect(compact(part, 'display'), part).toBe('none');
    for (const part of ['__top', '__title', '__line', '__actions']) expect(compact(part, 'display'), part).toBeNull();
  });

  it("every rule of the block under the viewer own selector; none under the launcher full-stage layer", () => {
    // LUI-17 mend: the card's own rules (the HUD clock's rule that only reads the card's state, `:has(> .cx-replay-round...)`,
    // is LUI-16's full-stage layout's and is held by the case at the end of this file)
    const mine = VIEWER.filter((r) => r.sel.some((s) => s.includes('.cx-replay-round') && !s.endsWith('.cx-replay-hud__clock')));
    expect(mine.length).toBeGreaterThan(10);
    for (const r of mine) for (const s of r.sel) {
      expect(s.startsWith('[data-cx-viewer] '), s).toBe(true);
      expect(s.includes('[data-full-stage]'), s).toBe(false);
    }
  });

  for (const [w, h] of [[1280, 720], [1920, 1080], [2560, 1440], [844, 390]] as const) {
    const phone = w === 844;
    it(`at ${w}x${h}: the card least height stands in the world box, its lines one line each, the actions drawn`, () => {
      const { a, room } = phone ? shortWorld(w, h) : { a: at(w, h, 0), room: wideWorld(at(w, h, 0)) };
      const f = fitIn(room, a, phone);
      const px = (n: number): number => Number((n * a.px).toFixed(1));
      const say = JSON.stringify({ world: [px(room.worldW), px(room.worldH)], ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Number(v.toFixed(2))])) });
      expect(f.least, say).toBeLessThanOrEqual(f.room);
      expect(f.top, say).toBeLessThanOrEqual(f.inner);
      expect(f.actions, say).toBeLessThanOrEqual(f.inner);
      expect(f.kill, say).toBeLessThanOrEqual(f.inner);
      expect(f.line, say).toBe(1);
    });
  }

  it("at 844x390 the world box is the one LUI-16 computes (about 386x217 px), and the compact card stands in it", () => {
    const { a, room } = shortWorld(844, 390);
    expect(room.worldW * a.px).toBeGreaterThan(300);
    expect(room.worldH * a.px).toBeGreaterThan(180);
    expect(room.worldH * a.px).toBeLessThan(260);
    expect(fitIn(room, a, true).least).toBeLessThanOrEqual(room.worldH - 2 * rem(card('', 'inset', true), a));
  });

  it("at 1920x1080 the card is its full width and leaves the world around it", () => {
    const a = at(1920, 1080, 0);
    const world = wideWorld(a);
    expect(world.worldW - 2 * rem(card('', 'inset'), a)).toBeGreaterThan(36);
    expect(fitIn(world, a, false).least).toBeLessThan(world.worldH * 0.6);
  });
});

/**
 * LUI-17 mend, after LUI-16 8872231664 moved the HUD ROUND TIME box under the score pill at the world top right (wide,
 * full stage): the round card is centred in the world, up to 36rem wide, and grows to the world less its inset -- so where
 * the world is narrow (1280x720 at Interface 115 %, about 49rem: the card right edge about 42.6rem, the clock from about
 * 41.3rem) a tall card would lie over the clock. The round has ended under the card, so the clock is not drawn while the
 * card is up there (`.cx-replay__world:has(> .cx-replay-round:not([hidden]))`). Measured by LUI-16 own room model.
 */
describe('LUI-17 mend: the round card and the moved ROUND TIME box are never both drawn where they can meet', () => {
  const HIDE = '[data-cx-viewer][data-full-stage] .cx-replay[data-layout="wide"] .cx-replay__world:has(> .cx-replay-round:not([hidden])) .cx-replay-hud__clock';
  const hidden = (): string | null => ruleProp(VIEWER, HIDE, 'display', null);

  it('the wide full-stage sheet hides the clock while the card is up', () => {
    expect(hidden()).toBe('none');
  });

  for (const [w, h, ui] of [[1280, 720, 0], [1280, 720, 1], [1920, 1080, 0], [2560, 1440, 0]] as const) {
    it(`at ${w}x${h}, Interface ${ui === 1 ? '115' : '100'} %: where the card can reach the clock column, the clock is hidden`, () => {
      const a = at(w, h, ui);
      const room = wideWorld(a);
      const inset = rem(card('', 'inset'), a);
      const cardRight = (room.worldW + Math.min(36, room.worldW - 2 * inset)) / 2;
      // the clock: its right inset, its padding twice, its widest line (ROUND TIME at its label size and tracking)
      const label = 'ROUND TIME'.length * (GLYPH + 0.18) * 0.625 * 1.08;
      const clockLeft = room.worldW - 0.875 - 2 * 0.875 - label;
      if (cardRight > clockLeft) expect(hidden(), JSON.stringify({ worldW: room.worldW, cardRight, clockLeft })).toBe('none');
      else expect(clockLeft - cardRight).toBeGreaterThan(0);
    });
  }
});
