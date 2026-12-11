import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect } from 'vitest';
import { REPLAY_EXTRA } from '../../src/modern/replays/extra';
import { bare, declIn, declsOf, fontSizeOf, here, mediaHolds, must, PAGE_RULES, rem, rulesOf, side, TIERS, words, type At, type MediaEnv, type Rule } from './cascade';

/**
 * The launcher replay viewer room, computed from its rules (`./cascade`), for the tests that place things in it: LUI-16
 * (`./replayViewerFit.test.ts`, which owns the model and its doc) and LUI-18 (`./replayRoundCardFit.test.ts`, the round
 * card over the world). Moved here unchanged from `./replayViewerFit.test.ts` (LUI-18 wiring round) so the card reads the
 * same room, never a copy of it; `shortRoom` is that file 844x390 case, its sums unchanged, as a function. A browser
 * adaptation: the launcher look, nothing of the game.
 */


export const VIEWER = rulesOf(bare(readFileSync(resolve(here, '../../src/console/replay.css'), 'utf-8')));
export const BAR = rulesOf(bare(readFileSync(resolve(here, '../../src/console/replay-transport.css'), 'utf-8')));
/** The layer the launcher opens the viewer in (`adapters/replays.ts` `VIEWER_FULL_STAGE`). */
export const LAYER = '[data-cx-viewer][data-full-stage]';
/** The viewer box in the phone layout and the short landscape (`view.ts` `applyLayout`). */
export const PHONE = '[data-cx-viewer][data-full-stage] .cx-replay[data-layout="phone"]';
/** The layer the launcher opens the viewer in, in the wide layout (`view.ts` `applyLayout`). */
export const FS ='[data-cx-viewer][data-full-stage] .cx-replay[data-layout="wide"]';
/** The viewer box itself, while it draws the world (a state view keeps its column). */
export const WRAP = `${FS}:has(> .cx-replay__body:not(.is-state))`;
/** Each glyph at 0.6 of its size, as `./replaysBrowseFit.test.ts` counts them. */
export const GLYPH = 0.6;
/** The longest words each place must hold: an hour-long recording, twelve rounds, the longest facts line. */
export const LONGEST_TIME = '1:02:34 / 1:02:34';
export const LONGEST_ROUND = 'ROUND 12 OF 12';
export const LONGEST_FACTS = 'Dec 31, 2026, 12:59 PM · 1:02:34 · suppression rules · 16 players';

/** The value of `prop` on the rule named exactly `sel` in `sheet`, outside any media query (the last one declared). */
export function decl(sheet: Rule[], sel: string, prop: string): string {
  let v: string | null = null;
  for (const r of sheet) if (r.media.length === 0 && r.sel.includes(sel)) { const d = declIn(r.body, prop); if (d) v = d; }
  expect(v, `${sel} ${prop}`).not.toBeNull();
  return v!;
}
/** The viewer sheet's own rule for `[data-cx-viewer] <sel>`. */
export const css = (sel: string, prop: string): string => decl(VIEWER, `[data-cx-viewer] ${sel}`, prop);
/** The LUI-16 block's rule for `<the layer, wide> <sel>`; the viewer box itself for an empty `sel`. */
export const lui = (sel: string, prop: string): string => decl(VIEWER, sel === '' ? WRAP : `${FS} ${sel}`, prop);
/** The transport sheet's rule for `<sel>`. */
export const bar = (sel: string, prop: string): string => decl(BAR, sel, prop);

/** A `font` shorthand's size, in rem. */
export const size = (font: string, a: At): number => rem(fontSizeOf(font)!, a);
/** A `font` shorthand's line, in rem: its size times its line-height. */
export const line = (font: string, a: At): number => size(font, a) * Number(/\/([\d.]+)/.exec(font)![1]);
/** A letter-spacing in em. */
export const em = (v: string): number => Number.parseFloat(v);
/** The width of `s` in the face of `font` with `track` em of tracking, in rem. */
export const width = (s: string, font: string, track: number, a: At): number => s.length * (GLYPH + track) * size(font, a);

export interface Fit {
  /** The stage row (the layer's height) and the viewer box's inner width and height. */
  room: number; W: number; H: number;
  /** The rail's width, the world's column. */
  R: number; worldW: number; worldH: number;
  /** The transport: its buttons line, its readout line (time, round, speed, the names control), how many lines, its height. */
  buttons: number; readout: number; lines: number; transport: number;
  /** The rail: the head's height, the roster's least (its heading and one player), and the widths of its rows. */
  head: number; roster: number; shareRow: number; tally: number; crumb: number;
  /** The bottom padding and the side padding, in rem. */
  bottom: number; sides: number;
}

export function fit(a: At): Fit {
  const w = a.w;
  const hit = rem('var(--s2u-hit-min)', a);
  const room = a.h / a.px - rem(must(['.cx-app'], 'padding-top', w), a) - rem(must(['.cx-app'], 'padding-bottom', w), a)
    - rem(must(['.cx-header'], 'min-height', w), a) - rem(must(['.cx-legend'], 'min-height', w), a);
  const pad = lui('', 'padding');
  const sides = rem(side(pad, 1), a);
  const bottom = rem(side(pad, 2), a);
  const W = a.bar - sides - rem(side(pad, 3), a);
  const H = room - rem(side(pad, 0), a) - bottom;
  const rowGap = rem(lui('', 'row-gap'), a);
  const R = rem(words(lui('', 'grid-template-columns'))[1]!, a);

  // The transport, the whole width: the buttons line (to the start, back 10 s, previous round, play, next round, on 10 s, to
  // the end; the divider; the two snapshot steps), then the readout (the time, the round, the speed, the names control).
  const btn = rem(bar('.cx-replay-btn', 'min-width'), a);
  const playW = rem(bar('.cx-replay-btn--play', 'width'), a) + 2 * rem(side(bar('.cx-replay-btn--play', 'margin'), 1), a);
  const divW = rem(bar('.cx-replay-controls__divider', 'width'), a) + 2 * rem(side(bar('.cx-replay-controls__divider', 'margin'), 1), a);
  const buttons = 8 * btn + playW + divW + 9 * rem(side(bar('.cx-replay-controls__buttons', 'gap'), 1), a);
  const time = rem(bar('.cx-replay-time', 'margin-left'), a) + width(LONGEST_TIME, bar('.cx-replay-time', 'font'), 0, a);
  const chip = rem(bar('.cx-replay-chip', 'margin-left'), a)
    + width(LONGEST_ROUND, bar('.cx-replay-chip', 'font'), em(bar('.cx-replay-chip', 'letter-spacing')), a);
  const speed = 2 * btn + rem(bar('.cx-replay-speed__value', 'min-width'), a) + 2 * rem(bar('.cx-replay-speed', 'gap'), a);
  let names = 0;
  let items = 3;
  if (REPLAY_EXTRA) {                                    // the names control: drawn where the build has it (`./extra`)
    const optF = bar('.cx-replay-seg__opt', 'font');
    const optPad = 2 * rem(side(bar('.cx-replay-seg__opt', 'padding'), 1), a);
    const track = em(bar('.cx-replay-seg__opt', 'letter-spacing'));
    const icon = bar('.cx-replay-seg__icon', 'margin');
    names = rem(bar('.cx-replay-seg', 'margin-left'), a) + rem(bar('.cx-replay-seg__icon', 'width'), a)
      + rem(side(icon, 1), a) + rem(side(icon, 3), a)
      + REPLAY_EXTRA.states.reduce((n, s) => n + optPad + width(s.text, optF, track, a), 0);
    items = 4;
  }
  const readout = time + chip + speed + names + (items - 1) * rem(side(bar('.cx-replay-controls__readout', 'gap'), 1), a);
  const controlsGap = bar('.cx-replay-controls', 'gap');
  const lines = buttons + rem(side(controlsGap, 1), a) + readout <= W ? 1 : 2;
  const play = rem(bar('.cx-replay-btn--play', 'height'), a);
  const controls = lines === 1 ? play : play + rem(side(controlsGap, 0), a) + hit;
  const tpad = lui('.cx-replay__transport .cx-replay-transport', 'padding');
  // the worst: the status line drawn (the recording loading or held), so two gaps
  const transport = rem(side(tpad, 0), a) + rem(side(tpad, 2), a) + line(bar('.cx-replay-transport__status', 'font'), a)
    + 2 * rem(bar('.cx-replay-transport', 'gap'), a) + rem(bar('.cx-replay-band', 'height'), a) + controls;
  const worldH = H - rowGap - transport;
  const worldW = W - rem(lui('', 'column-gap'), a) - R;

  // The rail's head: the crumb (Back, a 44 px target), the map with its chips wrapped under it (the worst), the facts at
  // the rail's width; Share and Keys; the score.
  const textGap = rem(css('.cx-replay__head .cx-screenhead__text', 'gap'), a);
  const crumbH = Math.max(rem(css('.cx-replay__head .cx-back', 'min-height'), a), line(css('.cx-replay__head .cx-crumb', 'font'), a));
  const title = line(lui('.cx-replay__head .cx-title', 'font'), a) + rem(lui('.cx-replay__titleline', 'row-gap'), a)
    + rem(css('.cx-replay__chip-tag', 'height'), a);
  const descF = css('.cx-replay__head .cx-screenhead__desc', 'font');
  const descLines = Math.ceil(width(LONGEST_FACTS, descF, 0, a) / R);
  const text = crumbH + textGap + title + textGap + descLines * line(descF, a);
  const headGap = lui('.cx-replay__head', 'gap');
  const shareH = Math.max(rem(css('.cx-replay__keys-open', 'min-height'), a), hit);
  const score = line(css('.cx-replay__result', 'font'), a) + rem(css('.cx-replay__score', 'gap'), a)
    + rem(css('.cx-replay__tally-count', 'font-size'), a) * Number(css('.cx-replay__tally-count', 'line-height'));
  const head = text + 2 * rem(side(headGap, 0), a) + shareH + score;

  // The roster's least: the aside's padding, its heading, its gap and one player's tile.
  const apad = lui('.cx-replay__aside', 'padding');
  const tile = Math.max(rem(css('.cx-replay__player', 'min-height'), a),
    line(css('.cx-replay__player .cx-player__name', 'font'), a) + line(css('.cx-replay__side', 'font'), a)
    + 2 * rem(side(css('.cx-replay__player', 'padding'), 0), a));
  const roster = rem(side(apad, 0), a) + rem(side(apad, 2), a) + line(css('.cx-replay__aside-head', 'font'), a)
    + rem(side(css('.cx-replay__aside-head', 'margin'), 2), a) + rem(css('.cx-replay__aside', 'gap'), a) + tile;

  // The rail's widths: Share and Include time (one rule for both buttons) and Keys; the score; the crumb.
  const sb = '[data-cx-viewer] :is(.cx-replay__share-btn';
  const sbF = decl(VIEWER, sb, 'font');
  const sbPad = 2 * rem(side(decl(VIEWER, sb, 'padding'), 1), a);
  const sbGap = rem(decl(VIEWER, sb, 'gap'), a);
  const sbTrack = em(decl(VIEWER, sb, 'letter-spacing'));
  const share = sbPad + rem(css('.cx-replay__share-btn .cx-ico', 'width'), a) + sbGap + width('Share', sbF, sbTrack, a)
    + rem(side(css('.cx-replay__share', 'gap'), 1), a)
    + sbPad + rem(css('.cx-replay__share-time::before', 'width'), a) + sbGap + width('Include time', sbF, sbTrack, a);
  const keys = 2 * rem(side(css('.cx-replay__keys-open', 'padding'), 1), a)
    + width('Keys', css('.cx-replay__keys-open', 'font'), em(css('.cx-replay__keys-open', 'letter-spacing')), a);
  const shareRow = share + rem(side(headGap, 1), a) + keys;
  const sideSize = rem(css('.cx-replay__tally-side', 'font-size'), a);
  const tally = ('SEALs'.length + 'Terrorists'.length) * (GLYPH + em(css('.cx-replay__tally-side', 'letter-spacing'))) * sideSize
    + 2 * 2 * GLYPH * rem(css('.cx-replay__tally-count', 'font-size'), a) + GLYPH * rem(css('.cx-replay__tally-dash', 'font-size'), a)
    + 4 * rem(css('.cx-replay__tally', 'gap'), a);
  const crumbF = css('.cx-replay__head .cx-crumb', 'font');
  const crumb = rem(css('.cx-replay__head .cx-back .cx-back__chevron', 'width'), a) + rem(css('.cx-replay__head .cx-back', 'gap'), a)
    + width('Replays / Replay', crumbF, em(css('.cx-replay__head .cx-crumb', 'letter-spacing')), a);

  return { room, W, H, R, worldW, worldH, buttons, readout, lines, transport, head, roster, shareRow, tally, crumb, bottom, sides };
}

/** The world's drawn frame, 16:9 in its column (`.cx-replay__world[data-world="drawn"] > :first-child`): its height, in rem. */
export const frameH = (f: Fit): number => Math.min(f.worldH, (f.worldW * 9) / 16);

/** Whether every condition `r` sits under holds at `env`, a comma list read as its alternatives. */
export const holds = (r: Rule, env: MediaEnv): boolean => r.media.every((m) => m.split(',').some((p) => mediaHolds(p.trim(), env)));
/** The value of `prop` on `sel` at a window `env`: the page tiers strongest first (`./cascade` `TIERS`), each media query read. */
export function pageAt(sel: string, prop: string, env: MediaEnv): string {
  for (const tier of TIERS) {
    let v: string | null = null;
    for (const r of tier) if (r.sel.includes(sel) && holds(r, env)) { const d = declIn(r.body, prop); if (d) v = d; }
    if (v) return v;
  }
  throw new Error(`no ${prop} for ${sel} at ${env.w}x${env.h}`);
}
/** The viewer sheet value of `prop` on `[data-cx-viewer] <sel>` at a window `env`, each media query read. */
export function viewerAt(sel: string, prop: string, env: MediaEnv): string {
  let v: string | null = null;
  for (const r of VIEWER) if (r.sel.includes(`[data-cx-viewer] ${sel}`) && holds(r, env)) { const d = declIn(r.body, prop); if (d) v = d; }
  expect(v, `${sel} ${prop} at ${env.w}x${env.h}`).not.toBeNull();
  return v!;
}
/** The frame: its padding, its header row and its legend row (each row its fixed size, or its least where it is auto), in rem. */
export function frameRows(w: number, h: number, a: At): { top: number; header: number; stage: number; legend: number; bottom: number } {
  const env = { w, h };
  const rows = words(pageAt('.cx-app', 'grid-template-rows', env));
  const row = (n: 0 | 2, sel: string): number => (rows[n] === 'auto' ? rem(pageAt(sel, 'min-height', env), a) : rem(rows[n]!, a));
  /** One edge of the frame padding: the strongest tier that sets it, its shorthand or its longhand, the later one winning. */
  const pad = (edge: 'top' | 'bottom'): number => {
    for (const tier of TIERS) {
      let v: string | null = null;
      for (const r of tier) {
        if (!r.sel.includes('.cx-app') || !holds(r, env)) continue;
        for (const [k, d] of declsOf(r.body)) if (k === 'padding') v = side(d, edge === 'top' ? 0 : 2); else if (k === `padding-${edge}`) v = d;
      }
      if (v) return rem(v, a);
    }
    throw new Error(`no padding-${edge} for .cx-app at ${w}x${h}`);
  };
  const top = pad('top');
  const bottom = pad('bottom');
  const header = row(0, '.cx-header');
  const legend = row(2, '.cx-legend');
  return { top, header, legend, bottom, stage: h / a.px - top - bottom - header - legend };
}

/**
 * The bundle review F3 (at 5535273230): where the launcher layer sits, from its OWN winning grid lines, never assumed. The
 * layer (`[data-cx-viewer]` with LUI-16 mark `[data-full-stage]`) takes `grid-row` and `grid-column` by the cascade as
 * it stands: an unlayered rule beats a layered one whatever their specificity, so the viewer sheet (`replay.css`, no
 * `@layer`) and the console sheet unlayered rules come first, the console `s2u.base` rule (`console.css`, CX-15) last;
 * within a tier the more specific selector (the mark), then the later rule. Each winning value is read against the
 * frame grid (`frameRows`): `a / b` spans from line a to line b; a lone `a` leaves the end auto, and an absolutely placed
 * grid child resolves an auto line to the frame padding edge (the window edge), as the render at adc5dd83b7 showed.
 */
export interface LayerSource { value: string; sheet: 'replay.css' | 'console.css'; layered: boolean; sel: string }
export function layerGrid(prop: 'grid-row' | 'grid-column', env: MediaEnv): LayerSource {
  const sels = [LAYER, '[data-cx-viewer]'];
  const tiers: { rules: Rule[]; sheet: 'replay.css' | 'console.css'; layered: boolean }[][] = [
    [{ rules: VIEWER.filter((r) => !r.layered), sheet: 'replay.css', layered: false }, { rules: PAGE_RULES.filter((r) => !r.layered), sheet: 'console.css', layered: false }],
    [{ rules: VIEWER.filter((r) => r.layered), sheet: 'replay.css', layered: true }, { rules: PAGE_RULES.filter((r) => r.layered), sheet: 'console.css', layered: true }],
  ];
  for (const tier of tiers) {
    for (const sel of sels) {                                  // the more specific selector first
      let found: LayerSource | null = null;
      for (const { rules, sheet, layered } of tier) {
        for (const r of rules) {
          if (!r.sel.includes(sel) || !holds(r, env)) continue;
          const d = declIn(r.body, prop);
          if (d) found = { value: d, sheet, layered, sel };
        }
      }
      if (found) return found;
    }
  }
  throw new Error(`no ${prop} for the launcher layer at ${env.w}x${env.h}`);
}
/** The layer box against the frame, in rem from the window top-left: its top and bottom, its left and right. */
export function layerBox(w: number, h: number, a: At): { top: number; bottom: number; left: number; right: number; rows: ReturnType<typeof frameRows> } {
  const env = { w, h };
  const f = frameRows(w, h, a);
  const rowLines = [f.top, f.top + f.header, f.top + f.header + f.stage, f.top + f.header + f.stage + f.legend];
  const padSide = (n: 1 | 3): number => {
    for (const tier of TIERS) {
      let v: string | null = null;
      for (const r of tier) {
        if (!r.sel.includes('.cx-app') || !holds(r, env)) continue;
        for (const [k, d] of declsOf(r.body)) if (k === 'padding') v = side(d, n); else if (k === (n === 1 ? 'padding-right' : 'padding-left')) v = d;
      }
      if (v) return rem(v, a);
    }
    throw new Error(`no side padding for .cx-app at ${w}x${h}`);
  };
  const colLines = [padSide(3), w / a.px - padSide(1)];       // the frame one column (`.cx-app` grid-template-columns)
  const span = (value: string, lines: number[], edge: number): [number, number] => {
    const [s, e] = value.split('/').map((x) => x.trim());
    const at = (n: string): number => {
      const k = Number(n);
      if (!Number.isInteger(k) || k < 1 || k > lines.length) throw new Error(`a grid line the model does not read: ${n}`);
      return lines[k - 1]!;
    };
    return [at(s!), e === undefined || e === 'auto' ? edge : at(e)];
  };
  const [top, bottom] = span(layerGrid('grid-row', env).value, rowLines, h / a.px);
  const [left, right] = span(layerGrid('grid-column', env).value, colLines, w / a.px);
  return { top, bottom, left, right, rows: f };
}

/**
 * The short landscape (the phone layout at a short landscape window): the stage row (`frameRows`), the viewer padding, its
 * head (one line of 44 px targets: Back, the chips) and its gap; the body under them, the world beside the transport in
 * the main grid. `body` and `col` are the world box (its height and width), in rem.
 */
export function shortRoom(w: number, h: number, a: At): { stage: number; body: number; col: number } {
  const env = { w, h };
  const f = frameRows(w, h, a);
  const pad = viewerAt('.cx-replay', 'padding', env);
  const hit = rem('var(--s2u-hit-min)', a);
  const body = f.stage - rem(side(pad, 0), a) - rem(decl(VIEWER, PHONE, 'padding-bottom'), a) - hit - rem(viewerAt('.cx-replay', 'gap', env), a);
  const layerW = w / a.px - rem(side(pageAt('.cx-app', 'padding', env), 1), a) - rem(side(pageAt('.cx-app', 'padding', env), 3), a);
  const inner = layerW - 2 * rem(side(pad, 1), a);
  const cols = words(viewerAt('.cx-replay__main', 'grid-template-columns', env));
  expect(cols[0]).toBe('minmax(0, 1fr)');
  const share = Number(/minmax\(0, ([\d.]+)%\)/.exec(cols[1]!)![1]) / 100;
  const col = inner - rem(viewerAt('.cx-replay__main', 'gap', env), a) - share * inner;
  return { stage: f.stage, body, col };
}
