import { describe, expect, it } from 'vitest';
import { UiCommandHost } from '../../src/uiCommands';
import { UiVarManager, type UiVarValue } from '../../src/uiVars';
import { ValveStore } from '../../src/valves';
import {
  GameLobbyCommands, LOBBY_COMING_BACK_COLOR_ADAPTATION, SEAL_LIST_VAR, SPECTATOR_LIST_VAR, TERRORIST_LIST_VAR,
  type GameLobbySeat, type GameLobbyView,
} from '../../src/screens/gameLobbyCommands';

/**
 * LOBBY_COMING_BACK_ADAPTATION (the owner, 2026-12-24; OT.R312, LATER 3609; product track, no original): the game lobby
 * draws the name of a player who still holds a place and is not here fainter, and nothing else: `awaited`, whose place is kept
 * over a map change, after the seats of their side with no ready dot, no medal and no tag; a seat `away`, held in the lobby
 * itself, in its own row. READY, START, the both-sides check and the counts read neither. Unit tests; no socket, no browser.
 */
const seat = (id: number, name: string, team: GameLobbySeat['team'], extra: Partial<GameLobbySeat> = {}): GameLobbySeat => ({ id, name, team, ready: false, host: id === 1, readyIn: 0, ...extra });
const view = (seats: GameLobbySeat[], extra: Partial<GameLobbyView> = {}): GameLobbyView => ({ seats, countdown: null, launched: false, ...extra });

function lobby() {
  const uiVars = new UiVarManager(), valves = new ValveStore(), host = new UiCommandHost();
  const c = new GameLobbyCommands({ uiVars, valves: () => valves, games: () => [], voice: { button: () => undefined, recording: () => false, holder: () => null } });
  c.register(host);
  c.welcomed(1);
  const lists = () => [SEAL_LIST_VAR, TERRORIST_LIST_VAR, SPECTATOR_LIST_VAR].map((name): UiVarValue => uiVars.find(name)!.value);
  const rows = (name: string): UiVarValue[][] => {
    const v = uiVars.find(name)?.value;
    return v?.type === 'array' ? v.value.map((x) => (x.type === 'array' ? [...x.value] : [x])) : [];
  };
  return { c, lists, rows, valve: (n: string) => valves.find(n)?.value, valves: () => valves.all().map((v) => [v.name, v.value]) };
}
const str = (value: string): UiVarValue => ({ type: 'string', value });
const int = (value: number): UiVarValue => ({ type: 'int', value });
const faint = (name: string): UiVarValue => ({
  type: 'array', value: [str('VALUE'), str(name), str('COLOR'), { type: 'array', value: LOBBY_COMING_BACK_COLOR_ADAPTATION.map((value) => ({ type: 'real' as const, value })) }],
});
const TWO = [seat(1, 'host', 'seal'), seat(2, 'socomc', 'terrorist')];

describe('the lobby draws who is coming back fainter', () => {
  it('fainter is a grey under the list\'s own white', () => {
    const [r, g, b] = LOBBY_COMING_BACK_COLOR_ADAPTATION;
    expect([r === g, g === b, r < 128, r >= 64]).toEqual([true, true, true, true]);
  });

  it('after the seats of their side: the name fainter, no medal, a blank dot, no tag; a watcher by the name alone', () => {
    const l = lobby();
    l.c.gameLobby(view(TWO, { awaited: [{ name: 'rook', team: 'seal' }, { name: 'ABCDEFGHIJKLMNOPQ', team: 'terrorist' }, { name: 'papa', team: null }] }));
    expect(l.rows(SEAL_LIST_VAR).map((r) => r[0])).toEqual([str('host'), faint('rook')]);
    expect(l.rows(TERRORIST_LIST_VAR).map((r) => r[0])).toEqual([str('socomc'), faint('ABCDEFGHIJKLMN')]);   // LOBBY_NAME_CUT_14_ADAPTATION
    expect(l.rows(SPECTATOR_LIST_VAR)).toEqual([[faint('papa')]]);
    const [, medal, dot, tag, ...more] = l.rows(SEAL_LIST_VAR)[1]!;
    expect([medal, dot, more]).toEqual([int(0), int(0), []]);
    expect(tag).toMatchObject({ type: 'array', value: [str('VALUE'), str(''), str('COLOR'), {}] });
  });

  it('back: one row, as any other; the place given up: no row', () => {
    const l = lobby();
    l.c.gameLobby(view(TWO, { awaited: [{ name: 'rook', team: 'seal' }] }));
    l.c.gameLobby(view([...TWO, seat(3, 'rook', 'seal')]));
    expect(l.rows(SEAL_LIST_VAR).map((r) => r[0])).toEqual([str('host'), str('rook')]);
    l.c.gameLobby(view(TWO));
    expect(l.rows(SEAL_LIST_VAR).map((r) => r[0])).toEqual([str('host')]);
  });

  it('a seat held in the lobby with no page behind it: its own row, only the name fainter', () => {
    const l = lobby();
    l.c.gameLobby(view([...TWO, seat(3, 'rook', 'seal', { ready: true })]));
    const here = l.rows(SEAL_LIST_VAR)[1]!;
    l.c.gameLobby(view([...TWO, seat(3, 'rook', 'seal', { ready: true, away: true })]));
    expect(l.rows(SEAL_LIST_VAR)[1]).toEqual([faint('rook'), ...here.slice(1)]);
  });
});

describe('a name coming back changes nothing else on the page', () => {
  /** Every valve the page holds after the view: what the lobby's scripts and buttons go by. */
  const state = (extra: Partial<GameLobbyView>, seats = [seat(1, 'host', 'seal')]) => {
    const l = lobby();
    l.c.gameLobby(view(seats, extra));
    expect(l.valves().map(([name]) => name)).toEqual(expect.arrayContaining(['mp_team_unbalance', 'player_team', 'mp_minor_game_state']));
    return l.valves();
  };

  it('the whole other side only on its way back: START still reads the sides as unbalanced', () => {
    const l = lobby();
    l.c.gameLobby(view([seat(1, 'host', 'seal')], { awaited: [{ name: 'socomc', team: 'terrorist' }] }));
    expect(l.valve('mp_team_unbalance')).toBe(1);
    l.c.gameLobby(view(TWO));
    expect(l.valve('mp_team_unbalance')).toBe(0);
  });

  it('every state the lobby\'s controls read is the same with and without names', () => {
    const awaited = [{ name: 'rook', team: 'seal' as const }, { name: 'socomc', team: 'terrorist' as const }];
    expect(state({ awaited })).toEqual(state({}));
    expect(state({ awaited, countdown: 5 }, TWO)).toEqual(state({ countdown: 5 }, TWO));
    expect(state({ awaited, launched: true }, TWO)).toEqual(state({ launched: true }, TWO));
  });

  it('an older server sends no list, and a list not of the shape is no list: the lobby as before', () => {
    const before = lobby();
    before.c.gameLobby(view(TWO));
    for (const awaited of [undefined, null, 7, 'rook', {}, [], [null], [{ team: 'seal' }], [{ name: 5, team: 'seal' }], [{ name: 'rook', team: 'blue' }]]) {
      const l = lobby();
      expect(() => { l.c.gameLobby(view(TWO, { awaited } as never)); }, JSON.stringify(awaited)).not.toThrow();
      expect(l.lists(), JSON.stringify(awaited)).toEqual(before.lists());
    }
  });
});
