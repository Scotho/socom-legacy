// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { BRIEFING_SIDE_ROWS, lobbyRoomHtml } from '../../src/console/render/lobbies';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, type Adapters, type LobbyGameView, type LobbyRoomView } from '../../src/console/state';
import { PAGE_RULES, at, declIn, fontSizeOf, must, rem, side, words, type At } from './cascade';

/**
 * LUI-9, the render fold (a real render of c76ee3d318 in Chrome): the briefing room card clipped at every size -- at
 * 1280x720 only Map and Rounds showed, at 1920x1080 Spectators was cut by 2 px, at 2560x1440 the note and the action
 * were outside the card -- because LUI-0's card draws its hero at 16:9 of 40rem (22.5rem) and a fact a row, and the
 * card hides what overflows. On this screen (`src/console/console.css`, the LUI-9 block) the hero gives way first, down
 * to the least that holds its kicker and title; the facts stand in two pairs a row, one line each; the note at most two
 * lines; the action pinned to the card foot (never the part that gives way); past all that (a larger Interface size)
 * the facts scroll, the action still in view.
 *
 * jsdom has no layout: the room is computed from the rules (`./cascade`, as LUI-7 computes its Replays card): the
 * viewport less the frame padding, the header and legend least heights, the screen padding, the panel head (the taller
 * of its crumb and title and its checks, at most four: Players, Ranks, Password, Launch target), and the body margin.
 * The card must hold the hero at its least and the whole body with 2rem to spare (borders: the card has only a left
 * one; the hero and the body none). A browser adaptation: the launcher look, nothing of the game. The rendered check is
 * a box browser run.
 */

const SCR = '.cx-screen[data-key="lobby-room"]';
/** The LUI-9 block value of `prop` for `<the room screen> <sel>`, outside any media query. */
function mine(sel: string, prop: string): string {
  let v: string | null = null;
  for (const r of PAGE_RULES) if (r.media.length === 0 && r.sel.includes(`${SCR} ${sel}`)) { const d = declIn(r.body, prop); if (d) v = d; }
  expect(v, `${SCR} ${sel} ${prop}`).not.toBeNull();
  return v!;
}
/** A `font` shorthand line, in rem: its size times its line-height. */
const lineRem = (font: string, a: At): number => rem(fontSizeOf(font)!, a) * Number(/\/([\d.]+)/.exec(font)![1]);
const font = (sel: string, a: At): number => lineRem(must([sel], 'font', a.w), a);

/** The most facts a game card draws: GAME DETAILS (Map, Mode, Rounds, Round time, Friendly fire, Respawn, Weapons), Players, Spectators. */
const FACTS_MAX = 9;
/** The most checks the room head draws: Players, Ranks, Password, Launch target (asserted on the render below). */
const CHECKS_MAX = 4;

/** The panel head height, in rem: the taller of its text (crumb, gap, title) and its checks column. */
function head(a: At): number {
  const w = a.w;
  const text = font('.cx-screen .cx-crumb', a) + rem(must(['.cx-screen .cx-screenhead__text'], 'gap', w), a) + font('.cx-screen .cx-screenhead .cx-title', a);
  const check = Math.max(font('.cx-check', a), rem(must(['.cx-check .cx-ico'], 'height', w), a));
  const checks = CHECKS_MAX * check + (CHECKS_MAX - 1) * rem(must(['.cx-checks'], 'gap', w), a);
  return Math.max(text, checks);
}
/** The room the stage leaves the screen body (the card height), in rem. */
function room(a: At): number {
  const w = a.w;
  return a.h / a.px - rem(must(['.cx-app'], 'padding-top', w), a) - rem(must(['.cx-app'], 'padding-bottom', w), a)
    - rem(must(['.cx-header'], 'min-height', w), a) - rem(must(['.cx-legend'], 'min-height', w), a)
    - rem(must(['.cx-screen'], 'padding-top', w), a) - head(a) - rem(must(['.cx-screen__body'], 'margin-top', w), a);
}
/** The facts rows: two pairs a row (four grid columns), each one line of the value type, the row gaps between. */
function factsNeed(a: At): number {
  const rows = Math.ceil(FACTS_MAX / 2);
  return rows * font('.cx-tv-name', a) + (rows - 1) * rem(mine('.cx-browse__facts', 'row-gap'), a);
}
/** The card body least height: its padding, the facts, the note at its clamp, the action (its words or its button), two gaps. */
function bodyNeed(a: At): number {
  const pad = mine('.cx-browse__body', 'padding');
  const note = Number(mine('.cx-browse__note', '-webkit-line-clamp')) * font('.cx-browse__note', a);
  const action = Math.max(font('.cx-browse__action', a), rem(must(['.cx-btn'], 'height', a.w), a));
  return rem(side(pad, 0), a) + rem(side(pad, 2), a) + factsNeed(a) + note + action + 2 * rem(mine('.cx-browse__body', 'gap'), a);
}
const heroLeast = (a: At): number => rem(mine('.cx-browse__hero', 'min-height'), a);

const SIZES = [[1280, 720, 0], [1920, 1080, 0], [2560, 1440, 0], [1920, 1080, 1]] as const;

describe("LUI-9: the briefing room card fits the stage, its action always in view", () => {
  it("the hero gives way before the body, down to a least that holds its kicker and its title", () => {
    const a = at(1920, 1080, 0);
    const [grow, shrink] = words(mine('.cx-browse__hero', 'flex'));
    expect(grow).toBe('0');
    expect(Number(shrink)).toBeGreaterThanOrEqual(100);
    const pad = mine('.cx-browse__herotext', 'padding');
    const text = rem(side(pad, 0), a) + rem(side(pad, 2), a) + font('.cx-tv-cap', a)
      + rem(must(['.cx-browse__herotext'], 'gap', 1920), a) + font('.cx-tv-hero', a);
    expect(heroLeast(a)).toBeGreaterThanOrEqual(text);
    expect(must(['.cx-browse__hero'], 'overflow', 1920)).toBe('hidden');
  });

  it("the action is pinned to the card foot: the facts are the part that gives way, the note and the action never", () => {
    expect(mine('.cx-browse__body', 'overflow')).toBe('hidden');
    expect(words(mine('.cx-browse__facts', 'flex'))).toEqual(['0', '1', 'auto']);
    expect(mine('.cx-browse__facts', 'min-height')).toBe('0');
    expect(mine('.cx-browse__facts', 'overflow-y')).toBe('auto');
    expect(mine('.cx-browse__note', 'flex')).toBe('none');
    expect(mine('.cx-browse__actions', 'flex')).toBe('none');
  });

  it("the facts stand two pairs a row, each value one line (cut with an ellipsis, never wrapped)", () => {
    expect(words(mine('.cx-browse__facts', 'grid-template-columns'))).toEqual(['auto', 'minmax(0, 1fr)', 'auto', 'minmax(0, 1fr)']);
    expect(mine('.cx-browse__facts dd', 'white-space')).toBe('nowrap');
    expect(mine('.cx-browse__facts dd', 'overflow')).toBe('hidden');
    expect(mine('.cx-browse__facts dd', 'text-overflow')).toBe('ellipsis');
    expect(mine('.cx-browse__facts dt', 'white-space')).toBe('nowrap');
  });

  for (const [w, h, ui] of SIZES) {
    it(`at ${w}x${h}, Interface ${ui === 0 ? 100 : 115} %: the hero at its least, every fact row whole, the note and the action fit, 2rem to spare`, () => {
      const a = at(w, h, ui);
      const left = room(a) - heroLeast(a) - bodyNeed(a);
      expect(left, `${w}x${h} ui ${ui}: room ${room(a).toFixed(2)}rem, hero ${heroLeast(a).toFixed(2)}, body ${bodyNeed(a).toFixed(2)}`).toBeGreaterThanOrEqual(2);
    });
  }

  // LUI-12: the players view in the same card -- the two sides in two columns of at most BRIEFING_SIDE_ROWS names each
  // (8 v 8 drawn whole; past that a "+N more" row), the spectators line and a Joining line below, the action at the foot.
  // Each name one line, cut with an ellipsis; the part gives way before the action, never past it.
  it("LUI-12: the players part: two equal columns, each name one line cut with an ellipsis, the part giving way before the action", () => {
    expect(words(mine('.cx-bplayers__sides', 'grid-template-columns'))).toEqual(['minmax(0, 1fr)', 'minmax(0, 1fr)']);
    expect(words(mine('.cx-bplayers', 'flex'))).toEqual(['0', '1', 'auto']);
    expect(mine('.cx-bplayers', 'min-height')).toBe('0');
    expect(mine('.cx-bplayers', 'overflow')).toBe('hidden');
    for (const sel of ['.cx-bplayers__names li', '.cx-bplayers__line']) {
      expect(mine(sel, 'white-space')).toBe('nowrap');
      expect(mine(sel, 'overflow')).toBe('hidden');
      expect(mine(sel, 'text-overflow')).toBe('ellipsis');
    }
  });

  /**
   * The card body's least height with the players part, in rem: a column's heading and its rows, then its lines -- the
   * taller of 8 rows with the spectators line, and 7 rows with the spectators and Joining lines (a column draws one row
   * fewer while Joining is drawn, `render/lobbies.ts` `BRIEFING_SIDE_ROWS`).
   */
  function playersNeed(a: At): number {
    const headGap = rem(mine('.cx-bplayers__head', 'margin-bottom'), a);
    const row = lineRem(mine('.cx-bplayers__names li', 'font'), a);
    const line = rem(mine('.cx-bplayers', 'gap'), a) + lineRem(mine('.cx-bplayers__line', 'font'), a);
    const column = lineRem(mine('.cx-bplayers__head', 'font'), a) + headGap;
    const lines = Math.max(BRIEFING_SIDE_ROWS * row + line, (BRIEFING_SIDE_ROWS - 1) * row + 2 * line);
    const pad = mine('.cx-browse__body', 'padding');
    const action = Math.max(font('.cx-browse__action', a), rem(must(['.cx-btn'], 'height', a.w), a));
    return rem(side(pad, 0), a) + rem(side(pad, 2), a) + column + lines + action + rem(mine('.cx-browse__body', 'gap'), a);
  }

  for (const [w, h, ui] of SIZES) {
    it(`LUI-12 at ${w}x${h}, Interface ${ui === 0 ? 100 : 115} %: the players view of 8 v 8 with spectators and Joining fits whole beside the action, 2rem to spare`, () => {
      const a = at(w, h, ui);
      const left = room(a) - heroLeast(a) - playersNeed(a);
      expect(left, `${w}x${h} ui ${ui}: room ${room(a).toFixed(2)}rem, hero ${heroLeast(a).toFixed(2)}, players ${playersNeed(a).toFixed(2)}`).toBeGreaterThanOrEqual(2);
    });
  }

  it("the head the room counts: at most four checks (Players, Ranks, Password, Launch target)", () => {
    const A: Adapters = sampleAdapters();
    const ROOM: LobbyRoomView = {
      kind: 'ok', id: 'r1', name: 'US CENTRAL', locked: true, full: false,
      facts: [{ kind: 'fact', label: 'Players', value: '7/256' }, { kind: 'fact', label: 'Ranks', value: 'Every rank' }],
      games: [{ id: 'g1', name: 'CAPTURE ROOM', sub: 'Frostfire', locked: false, inProgress: false, full: false }],
      players: { kind: 'names', names: ['HUSH'] },
    };
    const GAME: LobbyGameView = {
      kind: 'ok', id: 'g1', name: 'CAPTURE ROOM', room: 'r1', roomName: 'US CENTRAL', locked: false, full: false, inProgress: false, stem: 'MP7',
      facts: [{ kind: 'fact', label: 'Players', value: '7/8' }, { kind: 'fact', label: 'Spectators', value: '0/8' }],
      details: ['Map', 'Mode', 'Rounds', 'Round time', 'Friendly fire', 'Respawn', 'Weapons'].map((label) => ({ kind: 'fact' as const, label, value: 'x' })),
      players: { kind: 'names', names: ['HUSH'] },
    };
    A.rooms = { ...A.rooms, room: () => ROOM, game: () => GAME };
    const S = createState(A);
    S.screen = 'room'; S.lb.room = 'r1'; S.lb.row = 0; S.rooms.selected = 'r1';
    const box = document.createElement('div');
    box.innerHTML = lobbyRoomHtml(S, A);
    expect(box.querySelectorAll('.cx-screenhead .cx-check')).toHaveLength(CHECKS_MAX);
    expect(box.querySelectorAll('.cx-browse__card .cx-browse__facts > dt')).toHaveLength(FACTS_MAX);
  });
});
