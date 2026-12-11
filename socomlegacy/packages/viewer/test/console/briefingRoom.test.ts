// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsoleController, handledKeys, type Host } from '../../src/console/grammar';
import { BRIEFING_CARD_VIEWS, BRIEFING_CROSS_WORDS, BRIEFING_TABS, briefingCardHtml, lobbyRoomHtml, roomTabOf, roomTabRows } from '../../src/console/render/lobbies';
import { roomsHtml } from '../../src/console/render/rooms';
import { overlayHtml } from '../../src/console/render/overlay';
import { promptButtons, prompts } from '../../src/console/render/legend';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, type Adapters, type LobbyGameView, type LobbyRoomView } from '../../src/console/state';

/**
 * LUI-9 (docs/plans/2026-12-09-launcher-submenus.md, "Briefing room"; LUI.R3): the briefing room on the Browse template
 * (`render/browse.ts`, LUI-0) -- a list with its Games and Players tabs (L1 / R1), and a full-height card for the game
 * the focus is on: the map still as its hero, the GAME DETAILS words, the players and spectators as counts, its Cross.
 * Browse rooms keeps its filter, now under Triangle as "Search and filter" (L2 / R2 freed for LUI-12). A browser
 * adaptation: the launcher look, nothing of the game.
 */

const ROOM: LobbyRoomView = {
  kind: 'ok', id: 'r1', name: 'US EAST', locked: false, full: false,
  facts: [{ kind: 'fact', label: 'Players', value: '3/64' }, { kind: 'fact', label: 'Ranks', value: 'Every rank' }],
  games: [
    { id: 'g1', name: 'Bravo', sub: 'Frostfire · Suppression · 2/16 players', locked: false, inProgress: false, full: false },
    { id: 'g2', name: 'Charlie', sub: 'Crossroads · 1/8 players · Password', locked: true, inProgress: true, full: false },
  ],
  players: { kind: 'names', names: ['HUSH', 'Kilo'] },
};
const GAME: LobbyGameView = {
  kind: 'ok', id: 'g1', name: 'Bravo', room: 'r1', roomName: 'US EAST', locked: false, full: false, inProgress: false,
  stem: 'MP7',
  facts: [
    { kind: 'fact', label: 'Players', value: '2/16' }, { kind: 'fact', label: 'Status', value: 'In the game lobby' },
    { kind: 'fact', label: 'Spectators', value: '1/4' }, { kind: 'fact', label: 'Ping', value: 'Good' }, { kind: 'fact', label: 'Room', value: 'US EAST' },
  ],
  details: [
    { kind: 'fact', label: 'Map', value: 'Frostfire' }, { kind: 'fact', label: 'Mode', value: 'Suppression' },
    { kind: 'fact', label: 'Rounds', value: '6' }, { kind: 'fact', label: 'Round time', value: '4 min' },
    { kind: 'fact', label: 'Friendly fire', value: 'Off' }, { kind: 'fact', label: 'Respawn', value: 'Off' },
  ],
  players: { kind: 'names', names: ['HUSH', 'Kilo'] },
};
/** The second game: no stem, no spectators seats, before the disc (the note), a round under way. */
const GAME2: LobbyGameView = {
  kind: 'ok', id: 'g2', name: 'Charlie', room: 'r1', roomName: 'US EAST', locked: true, full: false, inProgress: true,
  facts: [{ kind: 'fact', label: 'Players', value: '1/8' }, { kind: 'fact', label: 'Status', value: 'In progress' }],
  details: [{ kind: 'fact', label: 'Map', value: 'Crossroads' }, { kind: 'note', label: 'The map name and the mode are read from your disc', value: '' }],
  players: { kind: 'note', line: 'Private game: names are shown to its members only', private: true },
};

function setup() {
  const A: Adapters = sampleAdapters();
  A.rooms = {
    ...A.rooms,
    room: (id: string) => (id === 'r1' ? ROOM : { kind: 'gone' }),
    game: (id: string) => (id === 'g1' ? GAME : id === 'g2' ? GAME2 : { kind: 'gone' }),
  };
  const S = createState(A);
  S.screen = 'room'; S.lb.room = 'r1'; S.lb.row = 0;
  const host: Host = { render: vi.fn(), announce: vi.fn(), fit: vi.fn() };
  const c = new ConsoleController(S, A, host);
  return { A, S, c };
}
const draw = (html: string): HTMLElement => { const box = document.createElement('div'); box.innerHTML = html; return box; };
const said = (ps: { k: string; label: string }[]): [string, string][] => ps.map((p) => [p.k, p.label]);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("LUI-9: the briefing room on the Browse template", () => {
  it("draws the template: the Games and Players tabs over the list, the card at the right", () => {
    const { A, S } = setup();
    const box = draw(lobbyRoomHtml(S, A));
    const t = box.querySelector('.cx-browse')!;
    expect(t).not.toBeNull();
    expect(box.querySelector('.cx-rlist')).toBeNull();
    expect([...t.children].map((c) => c.className)).toEqual(['cx-browse__main', 'cx-browse__card']);
    const tabs = [...box.querySelectorAll<HTMLElement>('.cx-browse__tab')];
    expect(tabs.map((x) => x.textContent)).toEqual([...BRIEFING_TABS]);
    expect(tabs.map((x) => x.dataset['act'])).toEqual(['lbtab', 'lbtab']);
    expect(tabs.map((x) => x.classList.contains('is-current'))).toEqual([true, false]);
  });

  it("the Games tab lists the games alone, each a row with its line, its click the old row click and its index", () => {
    const { A, S } = setup();
    S.lb.row = 1;
    const rows = [...draw(lobbyRoomHtml(S, A)).querySelectorAll<HTMLElement>('.cx-browse__row')];
    expect(rows.map((r) => r.querySelector('.cx-tv-name')!.textContent)).toEqual(['Bravo', 'Charlie']);
    expect(rows.map((r) => r.querySelector('.cx-tv-sub')!.textContent)).toEqual(['Frostfire · Suppression · 2/16 players', 'Crossroads · 1/8 players · Password']);
    expect(rows.map((r) => [r.dataset['act'], r.dataset['i']])).toEqual([['lbrow', '0'], ['lbrow', '1']]);
    expect(rows.map((r) => r.classList.contains('is-focused'))).toEqual([false, true]);
    expect(rows.every((r) => r.classList.contains('cx-focus-gold'))).toBe(true);
  });

  it("the Players tab lists the names alone, read only (muted), at their own indexes", () => {
    const { A, S } = setup();
    S.lb.row = 3;
    const box = draw(lobbyRoomHtml(S, A));
    expect([...box.querySelectorAll('.cx-browse__tab')].map((x) => x.classList.contains('is-current'))).toEqual([false, true]);
    const rows = [...box.querySelectorAll<HTMLElement>('.cx-browse__row')];
    expect(rows.map((r) => r.querySelector('.cx-tv-name')!.textContent)).toEqual(['HUSH', 'Kilo']);
    expect(rows.map((r) => r.dataset['i'])).toEqual(['2', '3']);
    expect(rows.map((r) => r.getAttribute('aria-disabled'))).toEqual(['true', 'true']);
    expect(rows[1]!.classList.contains('is-focused')).toBe(true);
  });

  it("a room with no games says so in its Games tab, as one read-only row", () => {
    const { A, S } = setup();
    const empty: LobbyRoomView = { ...ROOM, games: [] } as LobbyRoomView;
    A.rooms = { ...A.rooms, room: () => empty };
    const box = draw(lobbyRoomHtml(S, A));
    const rows = [...box.querySelectorAll<HTMLElement>('.cx-browse__row')];
    expect(rows.map((r) => r.querySelector('.cx-tv-name')!.textContent)).toEqual(['No games yet']);
    expect(rows[0]!.getAttribute('aria-disabled')).toBe('true');
  });
});

describe("LUI-9: the details card of the game the focus is on", () => {
  it("the map still as its hero, the game name over it, the room above", () => {
    const { A, S } = setup();
    const card = draw(lobbyRoomHtml(S, A)).querySelector<HTMLElement>('.cx-browse__card')!;
    expect(card.getAttribute('aria-label')).toBe('Game Bravo');
    const img = card.querySelector<HTMLImageElement>('.cx-browse__hero > img')!;
    expect(img.getAttribute('src')).toBe('/api/maps/MP7/still.png');
    expect(img.getAttribute('alt')).toBe('Frostfire');
    expect(img.dataset['mapStill']).toBe('MP7');
    expect(card.querySelector('h2')!.textContent).toBe('Bravo');
    expect(card.querySelector('.cx-browse__herotext .cx-tv-cap')!.textContent).toBe('In the game lobby');
  });

  it("the facts: GAME DETAILS in their order, then the players and the spectators as counts", () => {
    const { A, S } = setup();
    const card = draw(lobbyRoomHtml(S, A)).querySelector<HTMLElement>('.cx-browse__card')!;
    const dts = [...card.querySelectorAll('.cx-browse__facts > dt')].map((x) => x.textContent);
    const dds = [...card.querySelectorAll('.cx-browse__facts > dd')].map((x) => x.textContent);
    expect(dts).toEqual(['Map', 'Mode', 'Rounds', 'Round time', 'Friendly fire', 'Respawn', 'Players', 'Spectators']);
    expect(dds).toEqual(['Frostfire', 'Suppression', '6', '4 min', 'Off', 'Off', '2/16', '1/4']);
  });

  it("its Cross opens the game, a click on it the same row click", () => {
    const { A, S } = setup();
    const acts = [...draw(lobbyRoomHtml(S, A)).querySelectorAll<HTMLElement>('.cx-browse__card .cx-browse__action')];
    expect(acts).toHaveLength(1);
    expect(acts[0]!.querySelector('.cx-btn--cross')).not.toBeNull();
    expect(acts[0]!.textContent).toBe('Open this game');
    expect([acts[0]!.dataset['act'], acts[0]!.dataset['i']]).toEqual(['lbrow', '0']);
  });

  it("its words say what Cross does: open and set as target where it will set one; else open only (in the overlay, the target already, full, no row)", () => {
    const { A, S } = setup();
    const words = (): string => draw(lobbyRoomHtml(S, A)).querySelector('.cx-browse__card .cx-browse__action')!.textContent!;
    const legendCross = (): string | undefined => prompts(S, A).find((p) => p.k === 'cross')?.label;
    expect(words()).toBe('Open this game');                                    // the sample: no row, so no target is set
    expect(legendCross()).toBe(words());
    const open = { id: 'g1', name: 'Bravo', map: 'Frostfire', n: 2, cap: 16 };
    A.rooms = { ...A.rooms, row: (id: string) => (id === 'g1' ? open : null) };
    expect(words()).toBe(BRIEFING_CROSS_WORDS.target);
    expect(legendCross()).toBe(BRIEFING_CROSS_WORDS.target);
    S.rooms.selected = 'g1';
    expect(words()).toBe(BRIEFING_CROSS_WORDS.open);
    S.rooms.selected = null;
    A.rooms = { ...A.rooms, row: () => ({ ...open, n: 16 }) };
    expect(words()).toBe(BRIEFING_CROSS_WORDS.open);
    A.rooms = { ...A.rooms, row: () => open };
    S.mode = 'overlay';
    expect(words()).toBe(BRIEFING_CROSS_WORDS.open);
    expect(BRIEFING_CROSS_WORDS).toEqual({ open: 'Open this game', target: 'Open and set as target' });
  });

  it("nothing the data lacks: no stem, no picture (the map name in words); no spectators, no such fact; a note its line", () => {
    const { A, S } = setup();
    S.lb.row = 1;
    const card = draw(lobbyRoomHtml(S, A)).querySelector<HTMLElement>('.cx-browse__card')!;
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('.cx-browse__guide')!.textContent).toBe('Crossroads');
    expect([...card.querySelectorAll('.cx-browse__facts > dt')].map((x) => x.textContent)).toEqual(['Map', 'Players']);
    expect(card.querySelector('.cx-browse__note')!.textContent).toBe('The map name and the mode are read from your disc');
    expect(card.querySelector('.cx-browse__herotext .cx-tv-cap')!.textContent).toBe('In progress');
  });

  it("on the Players tab the card is the room: its name, its facts, no picture and no action", () => {
    const { A, S } = setup();
    S.lb.row = 2;
    const card = draw(lobbyRoomHtml(S, A)).querySelector<HTMLElement>('.cx-browse__card')!;
    expect(card.getAttribute('aria-label')).toBe('Briefing room US EAST');
    expect(card.querySelector('h2')!.textContent).toBe('US EAST');
    expect(card.querySelector('.cx-browse__hero img, .cx-browse__guide')).toBeNull();
    expect([...card.querySelectorAll('.cx-browse__facts > dt')].map((x) => x.textContent)).toEqual(['Players', 'Ranks', 'Games']);
    expect(card.querySelector('.cx-browse__action')).toBeNull();
  });

  it("the card area takes a view by name: Details, and Players (LUI-12); the room draws Details until L2 / R2 switch it", () => {
    const { A, S } = setup();
    expect([...BRIEFING_CARD_VIEWS]).toEqual(['details', 'players']);
    const box = draw(lobbyRoomHtml(S, A));
    expect(box.querySelector('.cx-browse__card')!.outerHTML).toBe(draw(briefingCardHtml(S, A, 'details')).querySelector('.cx-browse__card')!.outerHTML);
  });
});

describe("LUI-9: the tabs answer L1 / R1 and the pointer", () => {
  it("each tab is its range of rows; a row tells its tab", () => {
    const { A } = setup();
    expect(roomTabRows(A, 'r1', 0)).toEqual([0, 1]);
    expect(roomTabRows(A, 'r1', 1)).toEqual([2, 3]);
    expect([0, 1, 2, 3].map((r) => roomTabOf(A, 'r1', r))).toEqual([0, 0, 1, 1]);
  });

  it("R1 goes to the Players tab on its first row, L1 back to the Games tab on its first; the ends stay", () => {
    const { S, c } = setup();
    S.lb.row = 1;
    c.press('r1');
    expect(S.lb.row).toBe(2);
    c.press('r1');
    expect(S.lb.row).toBe(2);
    c.press('l1');
    expect(S.lb.row).toBe(0);
    c.press('l1');
    expect(S.lb.row).toBe(0);
  });

  it("Up and Down stay inside the tab shown", () => {
    const { S, c } = setup();
    S.lb.row = 1;
    c.press('down');
    expect(S.lb.row).toBe(1);
    S.lb.row = 2;
    c.press('up');
    expect(S.lb.row).toBe(2);
    c.press('down'); c.press('down');
    expect(S.lb.row).toBe(3);
  });

  it("L1 on the room is the tabs now, not Clear target: the launch target stays", () => {
    const { S, c } = setup();
    S.rooms.selected = 'r1';
    S.lb.row = 2;
    c.press('l1');
    expect(S.rooms.selected).toBe('r1');
    expect(S.lb.row).toBe(0);
  });

  it("a click on a tab shows it", () => {
    const { S, c } = setup();
    c.pointer('lbtab', { i: '1' });
    expect(S.lb.row).toBe(2);
    c.pointer('lbtab', { i: '0' });
    expect(S.lb.row).toBe(0);
  });

  it("the legend names the tabs and no Clear target on the room", () => {
    const { A, S } = setup();
    S.rooms.selected = 'r1';
    const ps = said(prompts(S, A));
    expect(ps).toContainEqual(['L1 R1', 'Games or players']);
    expect(ps.map((p) => p[1])).not.toContain('Clear target');
  });
});

describe("LUI-9: the room filter under Triangle, as Search and filter", () => {
  const toRooms = () => { const t = setup(); t.S.screen = 'rooms'; t.S.rooms.row = 0; return t; };

  it("Triangle opens Search and filter on Browse rooms, with or without a name search", () => {
    const { S, A, c } = toRooms();
    expect(A.rooms.search).toBeFalsy();
    c.press('triangle');
    expect(S.overlay).toBe('search');
  });

  it("L2 / R2 no longer step the filter on Browse rooms (freed for the players view)", () => {
    const { S, c } = toRooms();
    c.press('r2');
    c.press('l2');
    expect(S.rooms.filter).toBe(0);
  });

  it("in the dialog L1 / R1 step the filter (wrapping), the focus to the first row", () => {
    const { S, A, c } = toRooms();
    const n = A.rooms.filters().length;
    S.rooms.row = 2;
    c.press('triangle');
    c.press('r1');
    expect([S.rooms.filter, S.rooms.row]).toEqual([1, 0]);
    c.press('l1');
    c.press('l1');
    expect(S.rooms.filter).toBe(n - 1);
    expect(S.overlay).toBe('search');
  });

  it("the dialog is titled Search and filter and draws the filters, the one shown pressed", () => {
    const { S, A, c } = toRooms();
    c.press('triangle');
    c.press('r1');
    const box = draw(overlayHtml(S, A));
    expect(box.querySelector('#sq-title')!.textContent).toContain('Search and filter');
    const chips = [...box.querySelectorAll<HTMLElement>('.cx-dialog .cx-filter[data-act="filter"]')];
    expect(chips.map((x) => x.textContent)).toEqual(A.rooms.filters().map((f) => f.label));
    expect(chips.map((x) => x.getAttribute('aria-pressed'))).toEqual(A.rooms.filters().map((_, i) => String(i === 1)));
  });

  it("Browse rooms names Triangle for it, on the head and in the legend; no L2 R2 Filter", () => {
    const { S, A } = toRooms();
    const box = draw(roomsHtml(S, A));
    const go = box.querySelector<HTMLElement>('.cx-filters [data-act="search"]')!;
    expect(go.textContent).toContain('Search and filter');
    expect(box.querySelector('.cx-filters')!.textContent).not.toMatch(/\bL2\b|\bR2\b/);
    const ps = said(prompts(S, A));
    expect(ps).toContainEqual(['triangle', 'Search and filter']);
    expect(ps.map((p) => p[1])).not.toContain('Filter');
  });

  it("the dialog legend names L1 R1 for the filter", () => {
    const { S, A, c } = toRooms();
    c.press('triangle');
    expect(said(prompts(S, A))).toContainEqual(['L1 R1', 'Filter']);
  });
});

describe("LUI-9 with LUI-1: the handled-keys table says what these screens take now", () => {
  const PRESSES = ['cross', 'circle', 'square', 'triangle', 'l1', 'r1', 'l2', 'r2'] as const;

  it("Browse rooms: Triangle is Search and filter always; no L2 R2; L1 clears only while a target is set", () => {
    const { S, A } = setup();
    S.screen = 'rooms'; S.rooms.row = 0;
    const keys = handledKeys(S, A)!;
    expect(keys.triangle).toBe('search-and-filter');
    expect([keys.l2, keys.r2]).toEqual([undefined, undefined]);
    expect(keys.l1).toBeUndefined();
  });

  it("the room: L1 R1 are its tabs, never Clear target; Cross opens, or opens and sets the target, as its words say", () => {
    const { S, A } = setup();
    S.rooms.selected = 'r1';
    let keys = handledKeys(S, A)!;
    expect([keys.l1, keys.r1]).toEqual(['tab', 'tab']);
    expect(keys.cross).toBe('open');
    expect([keys.l2, keys.r2]).toEqual(['card-view', 'card-view']);                 // LUI-12: the card view on a game
    A.rooms = { ...A.rooms, row: (id: string) => (id === 'g1' ? { id: 'g1', name: 'Bravo', map: 'Frostfire', n: 2, cap: 16 } : null) };
    keys = handledKeys(S, A)!;
    expect(keys.cross).toBe('open-and-target');
    S.lb.row = 2;
    expect(handledKeys(S, A)!.cross).toBeUndefined();
    expect([handledKeys(S, A)!.l2, handledKeys(S, A)!.r2]).toEqual([undefined, undefined]);   // LUI-12: a player row, no card view
    const shown = said(prompts(S, A));
    expect(shown).toContainEqual(['L1 R1', 'Games or players']);
    expect(shown.map((p) => p[1])).not.toContain('Clear target');
  });

  it("the game screen keeps Clear target on L1 while a target is set", () => {
    const { S, A } = setup();
    A.rooms = { ...A.rooms, row: (id: string) => (id === 'g1' ? { id: 'g1', name: 'Bravo', map: 'Frostfire', n: 2, cap: 16 } : null) };
    S.screen = 'game'; S.lb.game = 'g1'; S.lb.from = 'room'; S.rooms.selected = 'g1';
    expect(handledKeys(S, A)!.l1).toBe('clear');
  });

  for (const row of [0, 2]) {
    it(`the room on row ${row}: every hint a handled button, and a button outside the table changes nothing`, async () => {
      for (const b of PRESSES) {
        const { S, A, c } = setup();
        S.lb.row = row;
        const keys = handledKeys(S, A)!;
        for (const p of prompts(S, A)) expect(promptButtons(p).some((x) => keys[x] !== undefined), `${p.k} ${p.label}`).toBe(true);
        const before = JSON.stringify(S);
        c.press(b);
        await Promise.resolve();
        if (keys[b] === undefined) expect(JSON.stringify(S), `${b} is not in the table`).toBe(before);
      }
    });
  }
});
