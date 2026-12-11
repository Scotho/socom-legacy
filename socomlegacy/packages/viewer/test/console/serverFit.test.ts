import { describe, expect, it } from 'vitest';
import { SERVER_STATUS_DESC } from '../../src/console/render/server';
import { at, declIn, fontSizeOf, must, PAGE_RULES, rem, side, value, type At } from './cascade';

/**
 * LUI-6, the real render of 2026-12-09 at 1280x720 (a dev build in Chrome, the coordinator's): two faults of the Server
 * status screen, held here by the stylesheet's rules (jsdom has no layout; the rendered check is a box's browser run).
 * 1. The top of the hero's state word ("ONLINE") was cut. The card is the room drawer (`cx-drawer`, a flex column) whose
 *    picture box (`cx-drawer__map`, 15rem, overflow hidden) may shrink when the card's body is tall, while the name sits
 *    in it absolutely at its foot with a line-height of 1: at 720p the box shrank under the word and clipped its top. On
 *    this screen the hero is sized by its word (no picture): it does not shrink, does not clip, the word sits in the flow
 *    with a line-height that holds its capitals, and the card body scrolls instead.
 * 2. The shared empty block's sub-line was in the page but 0 px tall at opacity 0: the list items' reveal-on-focus rule
 *    (`.cx-item__sub` closed until its item is focused) reached it too. The line is meant to show (it says what to do,
 *    "Press Square to try again."), so the empty block's sub-line is always open -- on Browse rooms and Replays as well.
 * A browser adaptation: the launcher look, nothing of the game.
 */
const SCR = '.cx-screen[data-key="server"]';
const W = 1280;

describe('LUI-6: the Server status hero holds its word at 1280x720', () => {
  it('the hero box does not shrink, takes its height from its word and does not clip', () => {
    expect(value([`${SCR} .cx-drawer__map`], 'flex', W)).toBe('none');
    expect(value([`${SCR} .cx-drawer__map`], 'height', W)).toBe('auto');
    expect(value([`${SCR} .cx-drawer__map`], 'overflow', W)).toBe('visible');
  });

  it('the word is in the flow, its line-height at least 1.1 (its capitals held)', () => {
    expect(value([`${SCR} .cx-drawer__name`], 'position', W)).toBe('relative');
    const lh = Number(value([`${SCR} .cx-drawer__name`], 'line-height', W));
    expect(lh).toBeGreaterThanOrEqual(1.1);
  });

  it('a tall card body scrolls inside the card rather than pressing on the hero', () => {
    expect(value([`${SCR} .cx-drawer__body`], 'min-height', W)).toBe('0');
    expect(value([`${SCR} .cx-drawer__body`], 'overflow-y', W)).toBe('auto');
  });
});

describe('LUI-6: the shared empty block shows its sub-line', () => {
  it('open and visible, from an unlayered rule that outranks the list items reveal rule', () => {
    expect(value(['.cx-empty .cx-item__sub'], 'opacity', W)).toBe('1');
    expect(value(['.cx-empty .cx-item__sub'], 'max-height', W)).toBe('none');
    const mine = PAGE_RULES.filter((r) => r.sel.includes('.cx-empty .cx-item__sub'));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => !r.layered && r.media.length === 0)).toBe(true);
    // the rule it answers: the reveal-on-focus close, in a layer (so an unlayered rule wins whatever its specificity)
    expect(PAGE_RULES.some((r) => r.layered && r.sel.includes('.cx-item__sub') && /max-height:\s*0/.test(r.body))).toBe(true);
  });
});

/**
 * LUI-6, the re-render of 2026-12-09 at 1280x720: the card scrolled and the announcement text sat below the fold, only its
 * title shown. The announcement is the one thing on this screen the operator needs every player to read, so the card
 * fits at 1280x720 and 1920x1080 with a one- or two-line announcement and no scroll: the three figures on one row (they
 * were two to a row with an empty fourth slot), the universe on one tight line, the card sizes the LUI-6 block names.
 * The room is computed from the rules as LUI-7 computes the Replays card (`replaysBrowseFit.test.ts`): the viewport less
 * the frame's padding, the header's and the legend's least heights, the screen's padding, the panel head (its crumb,
 * title and description at one line per 40 characters) and the body's margin; 2rem to spare, since the header and the
 * legend may draw taller than their least. A browser adaptation; the rendered check is a box's browser run.
 */
/** The LUI-6 block's value of `prop` for `<the Server status screen> <sel>`, unlayered and outside any media query. */
function mine(sel: string, prop: string): string {
  let v: string | null = null;
  for (const r of PAGE_RULES) if (!r.layered && r.media.length === 0 && r.sel.includes(`${SCR} ${sel}`)) { const d = declIn(r.body, prop); if (d) v = d; }
  expect(v, `${SCR} ${sel} ${prop}`).not.toBeNull();
  return v!;
}
/** A line of `sel` in the block, in rem: its font size times its line-height. */
const line = (sel: string, a: At): number => rem(mine(sel, 'font-size'), a) * Number(mine(sel, 'line-height'));
const vpad = (sel: string, a: At): number => rem(side(mine(sel, 'padding'), 0), a) + rem(side(mine(sel, 'padding'), 2), a);
const hpad = (sel: string, a: At): number => rem(side(mine(sel, 'padding'), 1), a) + rem(side(mine(sel, 'padding'), 3), a);
const fontLine = (sel: string, a: At): number => { const f = must([sel], 'font', a.w); return rem(fontSizeOf(f)!, a) * Number(/\/([\d.]+)/.exec(f)![1]); };

/** The room the stage leaves the screen body (the card's height), in rem. */
function room(a: At): number {
  const w = a.w;
  const lines = Math.ceil(SERVER_STATUS_DESC.length / 40);
  const head = fontLine('.cx-screen .cx-crumb', a) + 2 * rem(must(['.cx-screen .cx-screenhead__text'], 'gap', w), a)
    + fontLine('.cx-screen .cx-screenhead .cx-title', a) + lines * fontLine('.cx-screen .cx-screenhead__desc', a);
  return a.h / a.px - rem(must(['.cx-app'], 'padding-top', w), a) - rem(must(['.cx-app'], 'padding-bottom', w), a)
    - rem(must(['.cx-header'], 'min-height', w), a) - rem(must(['.cx-legend'], 'min-height', w), a)
    - rem(must(['.cx-screen'], 'padding-top', w), a) - head - rem(must(['.cx-screen__body'], 'margin-top', w), a);
}

/**
 * The card with a two-line announcement, in rem: the hero; the body's padding; the universe line; one row of figures; the
 * announcement card; the body's two gaps; and the gap the card keeps above the legend (the re-render of fe6a5f1c36: the
 * card ended exactly on the legend's top).
 */
function cardNeed(a: At): number {
  const hero = vpad('.cx-drawer__map', a) + line('.cx-drawer__name', a);
  const gap = rem(mine('.cx-drawer__body', 'gap'), a);
  const universe = Math.max(line('.cx-facts', a), fontLine('.cx-facts dt', a));
  const figures = vpad('.cx-side', a) + line('.cx-side__name', a) + rem(mine('.cx-side', 'gap'), a) + line('.cx-side__n', a);
  const cardGap = rem(mine('.cx-readout', 'gap'), a);
  const announcement = vpad('.cx-readout', a) + line('.cx-readout__head', a) + 2 * cardGap + 2 * line('.cx-readout__line', a);
  return hero + vpad('.cx-drawer__body', a) + universe + figures + announcement + 2 * gap + rem(mine('.cx-drawer', 'margin-bottom'), a);
}

describe('LUI-6: the Server status card fits with its announcement, no scroll', () => {
  it('the three figures sit on one row; the universe is one tight line', () => {
    expect(mine('.cx-sides', 'grid-template-columns')).toBe('repeat(3, minmax(0, 1fr))');
    expect(mine('.cx-facts', 'grid-template-columns')).toBe('auto minmax(0, 1fr)');
    expect(mine('.cx-facts dd', 'white-space')).toBe('nowrap');
    expect(mine('.cx-facts dd', 'text-overflow')).toBe('ellipsis');
  });

  for (const [w, h] of [[1280, 720], [1920, 1080]] as const) {
    it(`at ${w}x${h}: the hero, the universe, one row of figures and a two-line announcement fit, 2rem to spare`, () => {
      const a = at(w, h, 0);
      expect(room(a) - cardNeed(a), `${w}x${h}: ${room(a).toFixed(2)}rem of room, ${cardNeed(a).toFixed(2)}rem of card`).toBeGreaterThanOrEqual(2);
    });
  }

  it('at 1280x720 each of the three tiles holds its longest word and figure (PLAYERS, 256/256)', () => {
    const a = at(1280, 720, 0);
    const body = rem(must(['.cx-drawer'], 'width', 1280), a) - hpad('.cx-drawer__body', a);
    const tile = (body - 2 * rem(mine('.cx-sides', 'gap'), a)) / 3 - hpad('.cx-side', a);
    const label = 'PLAYERS'.length * (0.6 + 0.18) * rem(mine('.cx-side__name', 'font-size'), a);
    const figure = '256/256'.length * 0.6 * rem(mine('.cx-side__n', 'font-size'), a);
    expect(tile, `${tile.toFixed(2)}rem a tile`).toBeGreaterThanOrEqual(Math.max(label, figure));
  });
});

describe('LUI-6: the card keeps a gap above the legend, and one focus ring', () => {
  it('the card ends 0.5rem (8 design px) above the legend, counted in the fit above', () => {
    expect(rem(mine('.cx-drawer', 'margin-bottom'), at(1280, 720, 0))).toBeGreaterThanOrEqual(0.5);
  });

  it('the focused announcement card draws the focus ring the rows of this screen draw, no second style of its own', () => {
    const own = PAGE_RULES.filter((r) => r.sel.some((x) => x.startsWith(`${SCR} `) && x.includes('.is-focused')));
    expect(own.map((r) => r.sel.join(', '))).toEqual([]);
  });
});
