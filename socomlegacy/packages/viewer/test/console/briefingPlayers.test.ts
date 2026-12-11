// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsoleController, handledKeys, type Host } from '../../src/console/grammar';
import {
  BRIEFING_CARD_VIEWS, BRIEFING_PLAYERS_WORDS, BRIEFING_SIDE_ROWS, briefingCardView, lobbyRoomHtml,
} from '../../src/console/render/lobbies';
import { prompts } from '../../src/console/render/legend';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, type Adapters, type LobbyGameView, type LobbyRoomView, type LobbySeat } from '../../src/console/state';

/**
 * LUI-12 (docs/plans/2026-12-09-launcher-submenus.md, "Briefing room"; LUI.R4; the owner: "while hovering a briefing
 * room allow l2/r2 to swithc the cards area, with the new view being the players on each side and the spectators above
 * or below"): on the briefing room, with a game focused, L2 / R2 switch the card between Details and Players -- each
 * side's names in its own column with its count, the spectators in a line below, a seat with no side under Joining --
 * and the view is remembered while the room is open. A browser adaptation: the launcher look, nothing of the game.
 */

const ROOM: LobbyRoomView = {
  kind: 'ok', id: 'r1', name: 'US EAST', locked: false, full: false,
  facts: [{ kind: 'fact', label: 'Players', value: '3/64' }, { kind: 'fact', label: 'Ranks', value: 'Every rank' }],
  games: [
    { id: 'g1', name: 'Bravo', sub: 'Frostfire · Suppression · 4/16 players', locked: false, inProgress: false, full: false },
    { id: 'g2', name: 'Charlie', sub: 'Crossroads · 1/8 players · Password', locked: true, inProgress: true, full: false },
  ],
  players: { kind: 'names', names: ['HUSH', 'Kilo'] },
};
const XSS = '<img src=x onerror=alert(1)>';
const SEATS: LobbySeat[] = [
  { name: 'HUSH', side: 'seal', spectator: false }, { name: XSS, side: 'terrorist', spectator: false },
  { name: 'Mike', side: 'seal', spectator: true }, { name: 'Nova', side: null, spectator: false },
];
const GAME: LobbyGameView = {
  kind: 'ok', id: 'g1', name: 'Bravo', room: 'r1', roomName: 'US EAST', locked: false, full: false, inProgress: false, stem: 'MP7',
  facts: [{ kind: 'fact', label: 'Players', value: '3/16' }, { kind: 'fact', label: 'Spectators', value: '1/4' }],
  details: [{ kind: 'fact', label: 'Map', value: 'Frostfire' }, { kind: 'fact', label: 'Mode', value: 'Suppression' }],
  players: { kind: 'names', names: SEATS.map((x) => x.name) }, seats: SEATS,
};
/** A password game whose names the wire withholds: counts only, its lock line. */
const GAME2: LobbyGameView = {
  kind: 'ok', id: 'g2', name: 'Charlie', room: 'r1', roomName: 'US EAST', locked: true, full: false, inProgress: true,
  facts: [{ kind: 'fact', label: 'Players', value: '1/8' }, { kind: 'fact', label: 'Status', value: 'In progress' }, { kind: 'fact', label: 'Spectators', value: '0/2' }],
  details: [{ kind: 'fact', label: 'Map', value: 'Crossroads' }],
  players: { kind: 'note', line: 'Private game: names are shown to its members only', private: true },
};

function setup(game: LobbyGameView = GAME) {
  const A: Adapters = sampleAdapters();
  A.rooms = {
    ...A.rooms,
    room: (id: string) => (id === 'r1' ? ROOM : { kind: 'gone' }),
    game: (id: string) => (id === 'g1' ? game : id === 'g2' ? GAME2 : { kind: 'gone' }),
  };
  const S = createState(A);
  S.screen = 'room'; S.lb.room = 'r1'; S.lb.row = 0;
  const host: Host = { render: vi.fn(), announce: vi.fn(), fit: vi.fn() };
  const c = new ConsoleController(S, A, host);
  return { A, S, c };
}
const draw = (html: string): HTMLElement => { const box = document.createElement('div'); box.innerHTML = html; return box; };
const cardOf = (S: ReturnType<typeof setup>['S'], A: Adapters): HTMLElement => draw(lobbyRoomHtml(S, A)).querySelector<HTMLElement>('.cx-browse__card')!;
const heads = (card: HTMLElement): string[] => [...card.querySelectorAll('.cx-bplayers__head')].map((x) => x.textContent!.replace(/\s+/g, ' ').trim());
const column = (card: HTMLElement, side: string): string[] => [...card.querySelectorAll(`.cx-bplayers__side.is-${side} li`)].map((x) => x.textContent!);
const line = (card: HTMLElement, kind: string): string => card.querySelector(`.cx-bplayers__line.is-${kind} .cx-bplayers__who`)?.textContent ?? '';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("LUI-12: L2 / R2 switch the briefing room card between Details and Players", () => {
  it("the card has two views by name, Details first", () => {
    expect([...BRIEFING_CARD_VIEWS]).toEqual(['details', 'players']);
  });

  it("on a game R2 shows Players and L2 shows Details again; either button switches", () => {
    const { S, c } = setup();
    expect(briefingCardView(S)).toBe('details');
    c.press('r2');
    expect(briefingCardView(S)).toBe('players');
    c.press('l2');
    expect(briefingCardView(S)).toBe('details');
    c.press('l2');
    expect(briefingCardView(S)).toBe('players');
  });

  it("L2 / R2 no longer move the focus on the room (the list scrolls by focus); the focused row stays", () => {
    const { S, c } = setup();
    S.lb.row = 1;
    c.press('r2');
    expect(S.lb.row).toBe(1);
    c.press('l2');
    expect(S.lb.row).toBe(1);
  });

  it("on a player row L2 / R2 do nothing and are not offered: the card stays the room", () => {
    const { A, S, c } = setup();
    S.lb.row = 2;
    const before = JSON.stringify(S);
    c.press('r2');
    expect(JSON.stringify(S)).toBe(before);
    const keys = handledKeys(S, A)!;
    expect([keys.l2, keys.r2]).toEqual([undefined, undefined]);
    expect(prompts(S, A).some((p) => p.k === 'L2 R2')).toBe(false);
  });

  it("the table holds L2 / R2 on a game, and the hint bar names the view they switch to", () => {
    const { A, S, c } = setup();
    const keys = handledKeys(S, A)!;
    expect([keys.l2, keys.r2]).toEqual(['card-view', 'card-view']);
    const hint = (): string | undefined => prompts(S, A).find((p) => p.k === 'L2 R2')?.label;
    expect(hint()).toBe('Players');
    c.press('r2');
    expect(hint()).toBe('Details');
    expect(prompts(S, A).some((p) => p.label === 'Page')).toBe(false);
  });

  it("the view is remembered while the room is open: across rows, and into a game and back", () => {
    const { S, c } = setup();
    c.press('r2');
    c.press('down');
    expect([S.lb.row, briefingCardView(S)]).toEqual([1, 'players']);
    S.lb.row = 0;
    c.press('cross');
    expect(S.screen).toBe('game');
    c.press('circle');
    expect(S.screen).toBe('room');
    expect(briefingCardView(S)).toBe('players');
  });

  it("leaving the room forgets it: opened again, the card shows Details", () => {
    const { S, c } = setup();
    c.press('r2');
    c.press('circle');
    expect(S.screen).toBe('rooms');
    S.screen = 'room'; S.lb.room = 'r1'; S.lb.row = 0;
    expect(briefingCardView(S)).toBe('details');
  });
});

describe("LUI-12: the players view of the focused game", () => {
  const players = (game: LobbyGameView = GAME) => { const t = setup(game); t.c.press('r2'); return t; };

  it("each side in its own column with its count, the spectators below, a seat with no side under Joining", () => {
    const { A, S } = players();
    const card = cardOf(S, A);
    expect(card.getAttribute('aria-label')).toBe('Game Bravo, players');
    expect(card.querySelector('h2')!.textContent).toBe('Bravo');
    expect(heads(card)).toEqual(['SEALs 1', 'Terrorists 1', 'Spectators 1', 'Joining 1']);
    expect(column(card, 'seal')).toEqual(['HUSH']);
    expect(column(card, 'terrorist')).toEqual([XSS]);
    expect(line(card, 'spectators')).toBe('Mike');
    expect(line(card, 'joining')).toBe('Nova');
    expect(card.querySelector('.cx-browse__facts')).toBeNull();
  });

  it("the spectators sit below the two sides (LUI.R4), in the order SEALs, Terrorists, Spectators", () => {
    const { A, S } = players();
    const parts = [...cardOf(S, A).querySelectorAll('.cx-bplayers > *')].map((x) => x.className);
    expect(parts).toEqual(['cx-bplayers__sides', 'cx-bplayers__line is-spectators', 'cx-bplayers__line is-joining']);
  });

  it("every name is escaped: a name that looks like markup is text, never an element", () => {
    const { A, S } = players();
    const card = cardOf(S, A);
    expect(card.querySelectorAll('img')).toHaveLength(1);                         // the map still alone
    expect(card.querySelector('.cx-bplayers')!.textContent).toContain(XSS);
    expect(lobbyRoomHtml(S, A)).not.toContain('<img src=x');
  });

  it("an empty side is said plainly; with no spectators the line says so; no Joining line without such a seat", () => {
    const { A, S } = players({ ...GAME, seats: [{ name: 'HUSH', side: 'seal', spectator: false }] } as LobbyGameView);
    const card = cardOf(S, A);
    expect(column(card, 'seal')).toEqual(['HUSH']);
    expect(column(card, 'terrorist')).toEqual([BRIEFING_PLAYERS_WORDS.emptySide]);
    expect(line(card, 'spectators')).toBe(BRIEFING_PLAYERS_WORDS.noSpectators);
    expect(card.querySelector('.cx-bplayers__line.is-joining')).toBeNull();
    expect(heads(card)).toEqual(['SEALs 1', 'Terrorists 0', 'Spectators 0']);
  });

  it("8 v 8 with 4 spectators: every name drawn, no more line", () => {
    const seats: LobbySeat[] = [
      ...Array.from({ length: 8 }, (_, i): LobbySeat => ({ name: `Seal${i + 1}`, side: 'seal', spectator: false })),
      ...Array.from({ length: 8 }, (_, i): LobbySeat => ({ name: `Terr${i + 1}`, side: 'terrorist', spectator: false })),
      ...Array.from({ length: 4 }, (_, i): LobbySeat => ({ name: `Spec${i + 1}`, side: null, spectator: true })),
    ];
    const { A, S } = players({ ...GAME, seats } as LobbyGameView);
    const card = cardOf(S, A);
    expect(BRIEFING_SIDE_ROWS).toBe(8);
    expect(column(card, 'seal')).toHaveLength(8);
    expect(column(card, 'terrorist')).toHaveLength(8);
    expect(line(card, 'spectators')).toBe('Spec1 · Spec2 · Spec3 · Spec4');
    expect(card.textContent).not.toContain('more');
    expect(card.querySelector('.cx-browse__action')).not.toBeNull();
  });

  it("a side longer than its column draws its first names and a +N more row; the heading counts them all", () => {
    const seats = Array.from({ length: 11 }, (_, i): LobbySeat => ({ name: `Seal${i + 1}`, side: 'seal', spectator: false }));
    const { A, S } = players({ ...GAME, seats } as LobbyGameView);
    const card = cardOf(S, A);
    const names = column(card, 'seal');
    expect(names).toHaveLength(BRIEFING_SIDE_ROWS);
    expect(names.slice(0, -1)).toEqual(seats.slice(0, BRIEFING_SIDE_ROWS - 1).map((x) => x.name));
    expect(names[names.length - 1]).toBe(`+${11 - (BRIEFING_SIDE_ROWS - 1)} more`);
    expect(heads(card)[0]).toBe('SEALs 11');
  });

  it("names withheld by the wire: the counts it gives and its line, no columns", () => {
    const { A, S, c } = players();
    c.press('down');
    const card = cardOf(S, A);
    expect(card.querySelector('.cx-bplayers__sides')).toBeNull();
    expect([...card.querySelectorAll('.cx-browse__facts > dt')].map((x) => x.textContent)).toEqual(['Players', 'Spectators']);
    expect([...card.querySelectorAll('.cx-browse__facts > dd')].map((x) => x.textContent)).toEqual(['1/8', '0/2']);
    expect(card.querySelector('.cx-browse__note')!.textContent).toBe('Private game: names are shown to its members only');
  });

  it("an older central with names but no seats: one Players list, no side columns, no Joining", () => {
    const old = { ...GAME } as LobbyGameView & { seats?: unknown };
    delete old.seats;
    const { A, S } = players(old as LobbyGameView);
    const card = cardOf(S, A);
    expect(card.querySelector('.cx-bplayers__side.is-seal, .cx-bplayers__side.is-terrorist')).toBeNull();
    expect(column(card, 'all')).toEqual(SEATS.map((x) => x.name));
    expect(card.querySelector('.cx-bplayers__line.is-joining')).toBeNull();
  });

  // The review F1: with no seat naming a side, the columns would both say "No players yet" beside a full Joining line.
  it("5 players and no side named: one list headed Players 5, neither side drawn, no empty-side words", () => {
    const seats = ['A1', 'A2', 'A3', 'A4', 'A5'].map((name): LobbySeat => ({ name, side: null, spectator: false }));
    const { A, S } = players({ ...GAME, seats } as LobbyGameView);
    const card = cardOf(S, A);
    expect(heads(card)).toEqual(['Players 5', 'Spectators 0']);
    expect(column(card, 'all')).toEqual(['A1', 'A2', 'A3', 'A4', 'A5']);
    expect(card.querySelector('.cx-bplayers__side.is-seal, .cx-bplayers__side.is-terrorist')).toBeNull();
    expect(card.textContent).not.toContain(BRIEFING_PLAYERS_WORDS.emptySide);
    expect(card.querySelector('.cx-bplayers__line.is-joining')).toBeNull();
  });

  it("a spectator with no side named still has its own line beside the one Players list", () => {
    const seats: LobbySeat[] = [{ name: 'A1', side: null, spectator: false }, { name: 'W1', side: null, spectator: true }];
    const { A, S } = players({ ...GAME, seats } as LobbyGameView);
    const card = cardOf(S, A);
    expect(heads(card)).toEqual(['Players 1', 'Spectators 1']);
    expect(line(card, 'spectators')).toBe('W1');
  });

  it("no players at all: No players yet said once", () => {
    const { A, S } = players({ ...GAME, seats: [], players: { kind: 'note', line: 'Nobody here yet', private: false } } as LobbyGameView);
    const card = cardOf(S, A);
    expect(heads(card)).toEqual(['Players 0', 'Spectators 0']);
    expect(card.textContent!.split(BRIEFING_PLAYERS_WORDS.emptySide)).toHaveLength(2);
  });

  it("3 with sides and 2 without: the two columns, and Joining 2 for the rest", () => {
    const seats: LobbySeat[] = [
      { name: 'S1', side: 'seal', spectator: false }, { name: 'S2', side: 'seal', spectator: false }, { name: 'T1', side: 'terrorist', spectator: false },
      { name: 'J1', side: null, spectator: false }, { name: 'J2', side: null, spectator: false },
    ];
    const { A, S } = players({ ...GAME, seats } as LobbyGameView);
    const card = cardOf(S, A);
    expect(heads(card)).toEqual(['SEALs 2', 'Terrorists 1', 'Spectators 0', 'Joining 2']);
    expect(column(card, 'seal')).toEqual(['S1', 'S2']);
    expect(column(card, 'terrorist')).toEqual(['T1']);
    expect(line(card, 'joining')).toBe('J1 · J2');
    expect(card.querySelector('.cx-bplayers__side.is-all')).toBeNull();
  });

  it("one list longer than its two columns draws its first names and a +N more row; the heading counts them all", () => {
    const seats = Array.from({ length: 20 }, (_, i): LobbySeat => ({ name: `P${i + 1}`, side: null, spectator: false }));
    const { A, S } = players({ ...GAME, seats } as LobbyGameView);
    const card = cardOf(S, A);
    const names = column(card, 'all');
    expect(names).toHaveLength(2 * BRIEFING_SIDE_ROWS);
    expect(names[names.length - 1]).toBe(`+${20 - (2 * BRIEFING_SIDE_ROWS - 1)} more`);
    expect(heads(card)[0]).toBe('Players 20');
  });

  it("the action stays: Cross opens the game from the players view too", () => {
    const { A, S } = players();
    const acts = [...cardOf(S, A).querySelectorAll<HTMLElement>('.cx-browse__action')];
    expect(acts).toHaveLength(1);
    expect(acts[0]!.textContent).toBe('Open this game');
    expect([acts[0]!.dataset['act'], acts[0]!.dataset['i']]).toEqual(['lbrow', '0']);
  });

  it("on a player row the card is the room, whichever view is remembered", () => {
    const { A, S } = players();
    S.lb.row = 2;
    const card = cardOf(S, A);
    expect(card.getAttribute('aria-label')).toBe('Briefing room US EAST');
    expect(card.querySelector('.cx-bplayers')).toBeNull();
  });
});
