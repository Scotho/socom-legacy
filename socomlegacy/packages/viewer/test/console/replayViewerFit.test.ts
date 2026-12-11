// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { rootFontPx } from '../../src/console/fit';
import { at, rem, side, words, type At } from './cascade';
import { bar, css, decl, fit, frameH, frameRows, FS, LAYER, layerBox, layerGrid, lui, PHONE, shortRoom, VIEWER } from './replayViewerRoom';

/**
 * LUI-16 (docs/plans/2026-12-09-launcher-submenus.md, "Replay viewer", the Full screen template), scoped to its layout:
 * the launcher's replay viewer fills the stage inside the safe margins. Before it the viewer drew its head over the whole
 * stage, the roster in a 15rem column beside the world and the transport under the world only, so the match was about
 * 1020x575 px at 1920x1080 and about 365x205 px at 1280x720. Now (`src/console/replay.css`, the LUI-16 block) the world
 * takes the stage left of a 24rem rail, from the top of the stage to the transport; the rail holds the head (Back, the map,
 * the facts, Share, Keys, the score) over the roster; the transport (the timeline, the buttons, the names control) runs
 * the whole width at the bottom, 8 px clear of the legend. The HUD stays over the world where RB-34 put it.
 *
 * jsdom has no layout: the room is computed from the rules (`./cascade`, as `./replaysBrowseFit.test.ts` computes its
 * stage): the stage row is the viewport less the frame's padding and the header's and the legend's least heights; widths
 * of words are counted at 0.6 of the size per glyph (wider than the faces' average) plus the tracking. The header and the
 * legend may draw taller than their least, so the rail must hold its head and one player with 2rem to spare. The
 * transient lines (Link copied for four seconds, the address to copy by hand) are not counted: the roster scroll box
 * gives way to them. A browser adaptation: the launcher's look, nothing of the game. The rendered check is a box run.
 */


describe("LUI-16: the launcher's replay viewer fills the stage, its parts in their places", () => {
  it("the world fills the stage left of the rail, from its top to the transport; the transport runs the whole width", () => {
    expect(lui('', 'display')).toBe('grid');
    expect(words(lui('', 'grid-template-columns'))[0]).toBe('minmax(0, 1fr)');
    expect(words(lui('', 'grid-template-rows'))).toEqual(['auto', 'minmax(0, 1fr)', 'auto']);
    expect(lui('.cx-replay__body:not(.is-state)', 'display')).toBe('contents');
    expect(lui('.cx-replay__main', 'display')).toBe('contents');
    expect([lui('.cx-replay__world', 'grid-column'), lui('.cx-replay__world', 'grid-row')]).toEqual(['1', '1 / 3']);
    expect([lui('.cx-replay__transport', 'grid-column'), lui('.cx-replay__transport', 'grid-row')]).toEqual(['1 / -1', '3']);
    expect([lui('.cx-replay__head', 'grid-column'), lui('.cx-replay__head', 'grid-row')]).toEqual(['2', '1']);
    expect([lui('.cx-replay__aside', 'grid-column'), lui('.cx-replay__aside', 'grid-row')]).toEqual(['2', '2']);
  });

  it("the head wraps in the rail: its text the whole row, Share and Keys under it, the score under them", () => {
    expect(lui('.cx-replay__head', 'flex-wrap')).toBe('wrap');
    expect(words(lui('.cx-replay__head .cx-screenhead__text', 'flex'))[2]).toBe('100%');
    expect(words(lui('.cx-replay__score', 'flex'))[2]).toBe('100%');
    expect(lui('.cx-replay__share-field', 'max-width')).toBe('100%');                   // the address to copy stays in the rail
  });

  it("only the launcher's layer: every rule of the block under it, none in a media query; the grid's under its wide layout", () => {
    const mine = VIEWER.filter((r) => r.sel.some((s) => s.startsWith(LAYER)));
    expect(mine.length).toBeGreaterThan(8);
    for (const r of mine) {
      expect(r.media, r.sel.join(', ')).toEqual([]);
      for (const s of r.sel) expect(s === LAYER || s === PHONE || s.startsWith(FS), s).toBe(true);
    }
  });

  it("the names control is drawn as its segmented group on the wide layout, its cycle button not", () => {
    expect(bar('.cx-replay-seg__cycle', 'display')).toBe('none');
  });

  for (const [w, h, ui] of [[1280, 720, 0], [1920, 1080, 0], [2560, 1440, 0], [1920, 1080, 1]] as const) {
    const label = `${w}x${h}${ui ? ' at Interface 115 %' : ''}`;
    it(`at ${label}: the transport lines fit the width; the rail holds its head and one player, 2rem to spare`, () => {
      const f = fit(at(w, h, ui));
      const say = JSON.stringify(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Number(v.toFixed(2))])));
      expect(f.buttons, say).toBeLessThanOrEqual(f.W);
      expect(f.readout, say).toBeLessThanOrEqual(f.W);
      expect(f.lines, say).toBeLessThanOrEqual(2);
      expect(f.head + rem(lui('', 'row-gap'), at(w, h, ui)) + f.roster + 2, say).toBeLessThanOrEqual(f.worldH);
      expect(f.shareRow, say).toBeLessThanOrEqual(f.R);
      expect(f.tally, say).toBeLessThanOrEqual(f.R);
      expect(f.crumb, say).toBeLessThanOrEqual(f.R);
    });

    it(`at ${label}: the match takes at least three fifths of the stage height, and stays 8 px clear of the legend`, () => {
      const a = at(w, h, ui);
      const f = fit(a);
      expect(frameH(f) / f.room).toBeGreaterThanOrEqual(0.6);
      expect(f.bottom * a.px).toBeGreaterThanOrEqual(8);
      // the side padding holds the band's focus ring (its width and its 2 px offset) inside the layer
      expect(f.sides).toBeGreaterThanOrEqual(rem('calc(var(--s2u-focus-w) + 2px)', a));
    });
  }

  it("at 1920x1080 the match is larger than RV2-04's frame: more than 700 px tall (was about 575)", () => {
    const a = at(1920, 1080, 0);
    expect(frameH(fit(a)) * a.px).toBeGreaterThan(700);
  });

  it("at 1280x720 at Interface 115 % the head still fits the rail whole (the roster scrolls under it)", () => {
    const f = fit(at(1280, 720, 1));
    expect(f.head).toBeLessThanOrEqual(f.worldH);
    expect(frameH(f) / f.room).toBeGreaterThanOrEqual(0.6);
  });
});

/**
 * LUI-16, the render at adc5dd83b7 (a real GPU at 1280x720, 1920x1080 and 2560x1440): the layer ran to the window bottom,
 * over the legend, and the fits above passed. Its placement (`src/console/console.css`, `[data-cx-viewer]`, CX-15:
 * `grid-row: 2; grid-column: 1`) names one grid line on each axis; an absolutely placed grid child resolves the other,
 * auto, to the grid container padding edge, so its box was the stage row, the legend row and the frame bottom padding
 * (and the right safe margin). The fits above take the layer to be the stage row and nothing held it. Here: the launcher
 * layer names both lines (`src/console/replay.css`, the LUI-16 block), so it is the stage row and its bottom is the
 * legend row top at every size; the legend row is read from the same rules the page lays it out by (the frame grid
 * rows: auto, at least the legend least height, wide; 52px at the short landscape).
 */

describe("LUI-16, the render at adc5dd83b7: the viewer stops at the legend row, the hint bar stays seen", () => {
  it("the launcher layer names both grid lines: the stage row, the stage column, never the legend row", () => {
    expect(decl(VIEWER, LAYER, 'grid-row')).toBe('2 / 3');
    expect(decl(VIEWER, LAYER, 'grid-column')).toBe('1 / 2');
  });

  // The bundle review F3: the text above is a pin; the guard is the cascade as it stands. The viewer sheet has no @layer, so
  // its rule is unlayered; the console base rule (`console.css`, CX-15: `grid-row: 2; grid-column: 1`) sits in `s2u.base`;
  // an unlayered rule beats a layered one whatever the specificity. A layering change to either sheet fails here.
  it("by the cascade as it stands, the viewer sheet unlayered rule beats the console base rule in s2u.base, at every size", () => {
    for (const [w, h] of [[1280, 720], [1920, 1080], [2560, 1440], [844, 390]] as const) {
      for (const prop of ['grid-row', 'grid-column'] as const) {
        const won = layerGrid(prop, { w, h });
        expect([won.sheet, won.layered, won.sel], `${w}x${h} ${prop}`).toEqual(['replay.css', false, LAYER]);
      }
    }
    const base = layerGrid('grid-row', { w: 1920, h: 1080 });
    expect(base.value).toBe('2 / 3');
    expect(VIEWER.some((r) => r.layered), 'replay.css holds no @layer').toBe(false);
  });

  for (const [w, h] of [[1280, 720], [1920, 1080], [2560, 1440], [844, 390]] as const) {
    it(`at ${w}x${h}: the viewer bottom is the legend top; the viewer content ends 8 px above it`, () => {
      const a: At = { w, h, ui: 0, px: rootFontPx(w, h, 0), bar: 0 };
      // the bundle review F3: the layer box from its own winning grid lines against the frame rows (`layerBox`), so a layer
      // that named one line, or rows that moved, lands past the legend top here
      const box = layerBox(w, h, a);
      const f = box.rows;
      const legendTop = h / a.px - f.bottom - f.legend;
      expect(box.bottom, `${w}x${h}: the layer bottom`).toBeLessThanOrEqual(legendTop + 1e-9);
      expect(box.top, `${w}x${h}: the layer top is the stage top`).toBeCloseTo(f.top + f.header, 9);
      expect(box.right, `${w}x${h}: the layer stays inside the right safe margin`).toBeLessThan(w / a.px - 1e-9);
      expect(f.stage).toBeGreaterThan(0);
      const wide = w > 760 && h > 550;
      const pad = wide ? side(lui('', 'padding'), 2) : decl(VIEWER, PHONE, 'padding-bottom');
      expect(rem(pad, a) * a.px, `${w}x${h}: the bottom padding in px`).toBeGreaterThanOrEqual(8);
    });
  }

  it("at 844x390 (the short landscape): the frame keeps 16:9 beside the transport and three fifths of the stage row", () => {
    const a: At = { w: 844, h: 390, ui: 0, px: rootFontPx(844, 390, 0), bar: 0 };
    const f = frameRows(844, 390, a);
    const { body, col } = shortRoom(844, 390, a);   // the room helpers (`./replayViewerRoom`), the same sums as before
    const frame = Math.min(body, (col * 9) / 16);
    expect(frame / f.stage, `the frame ${((frame * 16) / 9 * a.px).toFixed(0)}x${(frame * a.px).toFixed(0)} px`).toBeGreaterThanOrEqual(0.6);
  });
});

/**
 * LUI-16, the box render at b030d8f860 (1280x720): the followed player name of the world own HUD, at the frame lower
 * right, was cut behind the viewer HUD ROUND TIME box (`src/modern/replays/hud.ts`, `src/console/replay.css` RB-34
 * `.cx-replay-hud__clock`, bottom right of the world box). Before LUI-16 that box sat in the world box side letterbox,
 * clear of the frame (about 19rem each side at 1280x720, 11rem at 1920x1080); LUI-16 sizes the world column near the
 * frame (about 2rem, 0.8rem), so the box came onto the frame over the world own HUD. In the wide full-stage layout the
 * box now stands under the score pill at the top right (the plan design puts the round clock with the score), in each
 * of the pill three places: no camera strip, under the strip, under the strip status line.
 */
describe("LUI-16, the render at b030d8f860: the ROUND TIME box leaves the frame lower right to the world own HUD", () => {
  const a = at(1280, 720, 0);
  /** The score pill height: its padding and its count line (the pill line-height 1, the count larger than its label). */
  const pill = (): number => 2 * rem(side(css('.cx-replay-hud__score', 'padding'), 0), a)
    + rem(css('.cx-replay-hud__count', 'font-size'), a) * Number(/\/([\d.]+)/.exec(css('.cx-replay-hud__score', 'font'))![1]);
  const cases: readonly (readonly [string, string])[] = [
    ['', '.cx-replay-hud__score'],
    ['.cx-replay__world:has(> .cx-replay__cameras) ', '.cx-replay__world:has(> .cx-replay__cameras) .cx-replay-hud__score'],
    ['.cx-replay__world:has(> .cx-replay__camera-note:not([hidden])) ', '.cx-replay__world:has(> .cx-replay__camera-note:not([hidden])) .cx-replay-hud__score'],
  ];
  for (const [world, score] of cases) {
    it(`the box under the pill: ${score}`, () => {
      const box = `${world}.cx-replay-hud__clock`;
      expect(lui(box, 'top') === '' ? null : 'set').toBe('set');
      if (world === '') expect(lui(box, 'bottom')).toBe('auto');
      const top = rem(lui(box, 'top'), a);
      expect(top).toBeGreaterThanOrEqual(rem(css(score, 'top'), a) + pill());
    });
  }
});
