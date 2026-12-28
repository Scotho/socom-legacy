import { describe, expect, it } from 'vitest';
import { NO_BANS } from '../src/roomBans';
import { CLOSED_CLAN_GAME_TEXT, GameLobbyCommands, TOO_MANY_PLAYERS_TEXT, TOO_MANY_SPECTATORS_TEXT, UiCommandHost, UiVarManager, ValveStore, type GameLobbyMatchStart, type GameLobbyView, type ZAnimUiCommand } from '@s2u/ui';
import { ChatService } from '../../central/src/chat';
import { medalOf, publishedMedal } from '../../central/src/ladder';
import { CLOSED_CLAN_GAME, TOO_MANY_PLAYERS, TOO_MANY_SPECTATORS } from '../../match/src/room';
import { pinnedGameDoor, pinnedMatchSocket, matchSocketUrl, type GameSeatProvider } from '../src/connectHost';
import { connectGameLobby, GameSocketHost, fetchGameLobbyService, sessionGameLobby, sessionLoadouts, type GameLobbyHandOff, type GameSocketFeed, type GameSocketHostOptions } from '../src/gameLobbyHost';
import type { WebSocketLike } from '../src/net/client';
import { JOIN_FAILED_CLOSE, type ServerEvent } from '../src/net/protocol';

/**
 * ONL-16a's page half (web research 165 §4): the game socket opened only through the pinned URL, its hello carrying the
 * game and the ticket; `socketHolds(true)` at the accepted hello and `false` at every close; a close the server made for
 * good (4006 / 4007 / 4008 / 1011) or a refused hello the seat's end, never retried; a drop and 4010 opened again; the
 * bridge's messages and the page's three requests; the hand-off with the socket open; the three lobby requests with the
 * bearer. A fake socket stands in for the match server; no server is contacted (R293).
 */

const LOC = { protocol: 'https:', host: 'site.test', origin: 'https://site.test' };
const PINNED = pinnedMatchSocket('?mp&server=wss://evil.example/ws', LOC, false);

type Sock = WebSocketLike & { sent: string[]; url: string; closed: number[] };
function rig(o: { ticket?: string | null; placed?: Pick<GameSocketHostOptions, 'retoken' | 'provider'> } = {}) {
  const sockets: Sock[] = [];
  const holds: boolean[] = [];
  const fed: string[] = [];
  const maps: (string | undefined)[] = [];
  const handOffs: GameLobbyHandOff[] = [];
  let t = 0;
  const feed: GameSocketFeed = {
    welcomed: (id, map) => { fed.push(`welcomed ${id}`); maps.push(map); },
    gameLobby: (v: GameLobbyView) => { fed.push(`gameLobby ${v.seats.length} ${v.launched}`); },
    roundStart: () => { fed.push('roundStart'); },
    seatEnded: (code, refusal) => { fed.push(refusal ? `seatEnded ${code} ${refusal}` : `seatEnded ${code}`); },
    dropped: () => { fed.push('dropped'); },
    chatLine: (ev) => { fed.push(`chatLine ${ev.sender} ${ev.name} ${ev.text}${ev.team ? ' (team)' : ''}`); },
    seatTold: (seats) => { fed.push(`seatTold ${[...seats].map(([id, e]) => `${id}:${e.medal}`).join(',')}`); },   // ONL-34
  };
  const host = new GameSocketHost({
    pinned: PINNED, ticket: () => (o.ticket === undefined ? 'tkt' : o.ticket), holds: (h) => { holds.push(h); }, name: () => 'socomc', now: () => t,
    socket: (url) => {
      const sent: string[] = [], closed: number[] = [];
      const s = { url, binaryType: '', readyState: 1, sent, closed, send: (d: string) => { sent.push(d); }, close: (code?: number) => { closed.push(code ?? 0); } } as unknown as Sock;
      sockets.push(s);
      return s;
    },
    matchStart: (h) => { handOffs.push(h); }, ...o.placed,
  });
  host.attach(feed);
  const socket = (): Sock => sockets.at(-1)!;
  const server = (ev: ServerEvent): void => { socket().onmessage?.({ data: JSON.stringify(ev) }); };
  const closeWith = (code: number): void => { socket().onclose?.({ code, reason: '' }); };
  const welcome = (id = 2): void => server({ type: 'welcome', id, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'terrorist', queue: 0, name: 'socomc', players: [], rules: 'classic', round: 0, rounds: 11, ghost: false } as unknown as ServerEvent);
  const advance = (ms: number): void => { for (let i = 0; i < 10; i++) { t += ms / 10; host.frame(); } };
  return { host, sockets, holds, fed, maps, handOffs, socket, server, closeWith, welcome, advance };
}

describe('the game socket (GameSocketHost)', () => {
  it('rotation close reconnects the same game with a new client and forwards the authoritative mission', () => {
    const r = rig(); r.host.open(7); r.socket().onopen?.({}); r.welcome();
    const previous = r.socket();
    r.closeWith(4021); r.advance(3500);
    expect(r.socket()).not.toBe(previous);
    r.socket().onopen?.({});
    expect(JSON.parse(r.socket().sent[0]!)).toMatchObject({ type: 'hello', game: 7, ticket: 'tkt' });
    r.server({ type: 'welcome', id: 3, version: 9, map: 'MP72', tick: 0, role: 'player', team: 'terrorist', queue: 0, name: 'socomc', players: [], rules: 'classic', round: 0, rounds: 11, ghost: false } as unknown as ServerEvent);
    expect(r.maps).toEqual(['MP2', 'MP72']);
    expect(r.fed.some(s => s.startsWith('seatEnded'))).toBe(false);
  });

  it('opens only a pinned URL: any other is refused at the construction', () => {
    expect(() => new GameSocketHost({ pinned: { url: 'wss://evil.example/ws' } as never, ticket: () => 't', holds: () => {} })).toThrow(TypeError);
    expect(() => new GameSocketHost({ pinned: matchSocketUrl('', LOC, false) as never, ticket: () => 't', holds: () => {} })).toThrow(/pinned/);
  });

  it('the hello carries the game and the ticket, at the pinned URL (never the address\'s server=); no ticket, nothing is opened', () => {
    const r = rig();
    expect(r.host.open(7)).toBe(true);
    r.socket().onopen?.({});
    expect(r.socket().url).toBe(PINNED.url);
    expect(r.socket().url).not.toContain('evil');
    expect(JSON.parse(r.socket().sent[0]!)).toMatchObject({ type: 'hello', game: 7, ticket: 'tkt' });
    const none = rig({ ticket: null });
    expect([none.host.open(7), none.sockets.length]).toEqual([false, 0]);
  });

  it('socketHolds: true at the accepted hello (welcome), false at every close -- a drop, a final close, the page\'s own BACK', () => {
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    expect(r.holds).toEqual([]);
    r.welcome();
    expect(r.holds).toEqual([true]);
    r.closeWith(1006);
    r.advance(100);
    expect(r.holds).toEqual([true, false]);
    r.advance(3000);                                                               // the backoff, then a new socket
    r.socket().onopen?.({});
    r.welcome();
    r.closeWith(4007);
    r.advance(100);
    expect(r.holds).toEqual([true, false, true, false]);
    r.host.open(7);
    r.socket().onopen?.({});
    r.welcome();
    r.host.close();
    expect(r.holds).toEqual([true, false, true, false, true, false]);
  });

  it('each final close (4006, 4007, 4008, 1011) and a refused hello end the seat once, never retried; a drop and 4010 are opened again', () => {
    for (const code of [4006, 4007, 4008, 1011]) {
      const r = rig();
      r.host.open(7);
      r.socket().onopen?.({});
      r.welcome();
      r.closeWith(code);
      r.advance(70_000);
      expect([r.fed.filter((f) => f.startsWith('seatEnded')), r.sockets.length], String(code)).toEqual([[`seatEnded ${code}`], 1]);
    }
    const refused = rig();
    refused.host.open(7);
    refused.socket().onopen?.({});
    refused.server({ type: 'refused', reason: 'no seat in that game' });
    refused.closeWith(4003);
    refused.advance(70_000);
    expect([refused.fed, refused.sockets.length]).toEqual([['seatEnded 4003 no seat in that game'], 1]);   // SVC-23f: its reason handed on
    for (const code of [JOIN_FAILED_CLOSE.code, 1006]) {
      const r = rig();
      r.host.open(7);
      r.socket().onopen?.({});
      r.closeWith(code);
      r.advance(70_000);
      expect([r.fed[0], r.sockets.length >= 2], String(code)).toEqual(['dropped', true]);
    }
  });

  it('CLAN-JOIN (research 308 §3.2-§3.3): a hello refused "Closed clan game" (the bridge, 4003) or "Too many players" (the room, 4000) ends the seat with that reason, for MP_EJECT_SPECTATOR', () => {
    expect([CLOSED_CLAN_GAME_TEXT, TOO_MANY_PLAYERS_TEXT]).toEqual([CLOSED_CLAN_GAME, TOO_MANY_PLAYERS]);   // the server's own texts (S:0x3f24f0, S:0x3f24d0)
    expect([CLOSED_CLAN_GAME, TOO_MANY_PLAYERS]).toEqual(['Closed clan game', 'Too many players']);
    for (const [reason, code] of [[CLOSED_CLAN_GAME, 4003], [TOO_MANY_PLAYERS, 4000]] as const) {
      const r = rig();
      r.host.open(7);
      r.socket().onopen?.({});
      r.server({ type: 'refused', reason });
      r.closeWith(code);
      r.advance(70_000);
      expect([r.fed, r.sockets.length], reason).toEqual([[`seatEnded ${code} ${reason}`], 1]);
    }
  });

  it('SVC-23f: a hello refused "Too many spectators" (the room\'s TOO_MANY_SPECTATORS after VOTE ALL\'s eject) ends the seat with that reason, for MP_EJECT_SPECTATOR', () => {
    expect(TOO_MANY_SPECTATORS_TEXT).toBe(TOO_MANY_SPECTATORS);   // the page's reading of the reason is the room's own (S:0x3f24b0)
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.server({ type: 'refused', reason: TOO_MANY_SPECTATORS });
    r.closeWith(4000);
    r.advance(70_000);
    expect([r.fed, r.sockets.length]).toEqual([[`seatEnded 4000 ${TOO_MANY_SPECTATORS}`], 1]);
    // A final close with no refusal before it carries none.
    const f = rig();
    f.host.open(7); f.socket().onopen?.({}); f.welcome(); f.closeWith(4007); f.advance(70_000);
    expect(f.fed.filter((x) => x.startsWith('seatEnded'))).toEqual(['seatEnded 4007']);
  });

  it('the bridge\'s messages reach the lobby; the three requests go only on an open socket', () => {
    const r = rig();
    r.host.open(7);
    r.host.send('lobbyReady');
    r.socket().onopen?.({});
    r.welcome(5);
    r.server({ type: 'gameLobby', seats: [{ id: 5, name: 'socomc', team: 'seal', ready: false, host: true, readyIn: 30 }], countdown: null, launched: false });
    r.server({ type: 'roundStart', round: 1, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 1, startTick: 0 });
    for (const t of ['lobbyReady', 'switchTeams', 'launch'] as const) r.host.send(t);
    expect(r.fed).toEqual(['welcomed 5', 'gameLobby 1 false', 'roundStart']);
    expect(r.socket().sent.slice(1).map((s) => JSON.parse(s).type)).toEqual(['lobbyReady', 'switchTeams', 'launch']);
  });

  it('FBA-2: bot target requests use the game socket only while it is open', () => {
    const r = rig();
    r.host.bots('seal', 'fill');
    r.host.open(7);
    r.host.bots('terrorist', 8);
    expect(r.socket().sent).toEqual([]);
    r.socket().onopen?.({});
    r.welcome(5);
    r.host.bots('seal', 'fill');
    r.host.bots('terrorist', 3);
    expect(r.socket().sent.slice(1).map((s) => JSON.parse(s))).toEqual([
      { type: 'lobbyBots', team: 'seal', setting: 'fill' }, { type: 'lobbyBots', team: 'terrorist', setting: 3 },
    ]);
  });

  it('the hand-off (GAME_LOBBY_MATCH_START): the open client, the session still held, the socket never closed, this host no longer listening', () => {
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.welcome();
    const m: GameLobbyMatchStart = { mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: false };
    r.host.handOff(m);
    expect(r.handOffs.map((h) => [h.mediusWorldId, h.mission, h.held, h.client.state, h.ticket, h.welcome?.id])).toEqual([[7, 'mp2', true, 'open', 'tkt', 2]]);
    expect([r.socket().closed, r.holds]).toEqual([[], [true]]);
    r.server({ type: 'gameLobby', seats: [], countdown: null, launched: true });
    r.closeWith(1006);
    r.advance(70_000);
    expect([r.fed, r.holds]).toEqual([['welcomed 2'], [true]]);
  });

  it('joined (ROUTE-GUARD, HISTORY_TRAP_IN_GAME_ADAPTATION): from the welcome through a drop\'s reopen; not after the hand-off, again at the adopt; never after a close', () => {
    const r = rig();
    expect(r.host.joined()).toBe(false);
    r.host.open(7);
    expect(r.host.joined()).toBe(false);                                           // the socket asked open: not joined yet
    r.socket().onopen?.({});
    expect(r.host.joined()).toBe(false);                                           // accepted, no welcome (abort_join's case): not joined
    r.welcome();
    expect(r.host.joined()).toBe(true);                                            // the welcome: the game lobby joined
    r.closeWith(1006);                                                             // a drop: opened again, still the game
    expect(r.host.joined()).toBe(true);
    r.advance(3500);
    expect(r.host.joined()).toBe(true);                                            // the reopen, before its welcome: still joined
    r.socket().onopen?.({});
    r.welcome();
    r.host.handOff({ mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: false });
    expect(r.host.joined()).toBe(false);                                           // the match's now (LobbyMatch.phase)
    r.host.adopt(r.handOffs[0]!.client);                                           // the match's end: the same game's lobby
    expect(r.host.joined()).toBe(true);
    r.host.close();                                                                // BACK (DisconnectFromGameServer)
    expect(r.host.joined()).toBe(false);
    r.host.open(7);
    r.socket().onopen?.({});
    r.welcome();
    r.closeWith(4007);                                                             // a final close: the seat's end
    r.advance(100);
    expect(r.host.joined()).toBe(false);
    const none = rig({ ticket: null });                                            // no ticket: nothing opened, no game
    expect([none.host.open(7), none.host.joined()]).toEqual([false, false]);
  });

  it('MENU-SIDE: the hand-off\'s welcome names the seat\'s side as the lobby last showed it -- a SWITCH TEAMS after the welcome', () => {
    // The owner's playtest of main 50a98582c ("the terrorist player spawned as a SEAL with SEAL weapons"): the match
    // replays the hand-off's welcome, so a welcome still naming the side the seat left seats the match's page there.
    const m: GameLobbyMatchStart = { mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: false };
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.server({ type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', char: 0, queue: 0, name: 'socomc', players: [], rules: 'classic', round: 0, rounds: 11, ghost: false } as unknown as ServerEvent);
    r.server({ type: 'gameLobby', seats: [{ id: 2, name: 'socomc', team: 'terrorist', ready: false, host: true, readyIn: 0 }, { id: 3, name: 'b', team: 'seal', ready: false, host: false, readyIn: 0 }], countdown: null, launched: false });
    r.host.handOff(m);
    const h = r.handOffs[0]!;
    expect([h.client.team, h.welcome?.team, h.welcome?.id, h.welcome?.role]).toEqual(['terrorist', 'terrorist', 2, 'player']);
    // The type the welcome named was the old side's seat; the new side's comes with the room's spawn (`Room.switchTeam`).
    expect(h.welcome && 'char' in h.welcome).toBe(false);
    // No switch: the welcome handed on as the room sent it.
    const same = rig();
    same.host.open(7);
    same.socket().onopen?.({});
    same.server({ type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'terrorist', char: 1, queue: 0, name: 'socomc', players: [], rules: 'classic', round: 0, rounds: 11, ghost: false } as unknown as ServerEvent);
    same.server({ type: 'gameLobby', seats: [{ id: 2, name: 'socomc', team: 'terrorist', ready: false, host: false, readyIn: 0 }], countdown: null, launched: false });
    same.host.handOff(m);
    expect(same.handOffs[0]!.welcome).toMatchObject({ team: 'terrorist', char: 1 });
  });

  it('MENU-SIDE review: the hand-off\'s welcome names every seat\'s side as the room\'s last view has it -- the others\' switches and later joiners too', () => {
    // The welcome's `players` is the room as it was at this seat's join; the lobby's `left` / `joined` since are not
    // replayed into the match, and a body of an id the page has no side for is drawn a SEAL (`RemotePlayers`).
    const m: GameLobbyMatchStart = { mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: false };
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.server({
      type: 'welcome', id: 3, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'terrorist', char: 0, queue: 0, name: 'b', rules: 'classic', round: 0, rounds: 11, ghost: false,
      players: [{ id: 2, name: 'a', team: 'seal', kit: [1, 2, 3, 4, 5], char: 1 }, { id: 4, name: 'gone', team: 'seal' }],
    } as unknown as ServerEvent);
    const seat = (id: number, name: string, team: 'seal' | 'terrorist' | null) => ({ id, name, team, ready: true, host: id === 2, readyIn: 0 });
    // A to the Terrorists, B to the SEALs, 'gone' left, C joined, W watches.
    r.server({ type: 'gameLobby', seats: [seat(2, 'a', 'terrorist'), seat(3, 'b', 'seal'), seat(5, 'c', 'terrorist'), seat(6, 'w', null)], countdown: null, launched: true });
    expect(r.handOffs).toHaveLength(0);                                            // the lobby's rows start the match (none fed here)
    r.host.handOff(m);
    const w = r.handOffs[0]!.welcome!;
    expect(w.team).toBe('seal');
    expect(w.players).toEqual([{ id: 2, name: 'a', team: 'terrorist' }, { id: 5, name: 'c', team: 'terrorist' }]);
    // A seat whose side did not change keeps the kit and type the room named for it.
    const s = rig();
    s.host.open(7);
    s.socket().onopen?.({});
    s.server({
      type: 'welcome', id: 3, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'terrorist', queue: 0, name: 'b', rules: 'classic', round: 0, rounds: 11, ghost: false,
      players: [{ id: 2, name: 'a', team: 'seal', kit: [1, 2, 3, 4, 5], char: 1 }],
    } as unknown as ServerEvent);
    s.server({ type: 'gameLobby', seats: [seat(2, 'a', 'seal'), seat(3, 'b', 'terrorist')], countdown: null, launched: false });
    s.host.handOff(m);
    expect(s.handOffs[0]!.welcome!.players).toEqual([{ id: 2, name: 'a', team: 'seal', kit: [1, 2, 3, 4, 5], char: 1 }]);
  });

  it('SPECTATOR-ROSTER: a watcher\'s hand-off names every seat as the room\'s last view has it -- the players who joined after it too', () => {
    // A player's report, 2026-11-30 ("spectating a game right now and everyone is a seal", the names "Player1 2 3"): a
    // watcher in the GAME LOBBY before the players took its welcome's `players` (the room at its join) into the match
    // unchanged, so every later joiner had no side (drawn a SEAL, `RemotePlayers`) and no name (`NetPage.nameOf`'s
    // `Player<id>`). A CPU seat's id in the view is its room id (`game.ts` `tell`: `-accountId` of `-b.id`).
    const m: GameLobbyMatchStart = { mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: false };
    const seat = (id: number, name: string, team: 'seal' | 'terrorist' | null) => ({ id, name, team, ready: true, host: id === 2, readyIn: 0 });
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.server({
      type: 'welcome', id: 4, version: 9, map: 'MP2', tick: 0, role: 'spectator', team: null, queue: 0, name: 'w', rules: 'classic', round: 0, rounds: 11, ghost: false,
      players: [{ id: 2, name: 'a', team: 'seal', kit: [1, 2, 3, 4, 5], char: 1 }],
    } as unknown as ServerEvent);
    // A stays; C, D and a CPU joined after the watcher; W2 watches too.
    r.server({ type: 'gameLobby', seats: [seat(2, 'a', 'seal'), seat(4, 'w', null), seat(5, 'c', 'terrorist'), seat(6, 'd', 'seal'), { ...seat(7, 'CPU', 'terrorist'), bot: true as const }, seat(8, 'w2', null)], countdown: null, launched: true });
    r.host.handOff(m);
    const w = r.handOffs[0]!.welcome!;
    expect([w.id, w.role, w.team, w.name]).toEqual([4, 'spectator', null, 'w']);
    expect(w.players).toEqual([
      { id: 2, name: 'a', team: 'seal', kit: [1, 2, 3, 4, 5], char: 1 },
      { id: 5, name: 'c', team: 'terrorist' }, { id: 6, name: 'd', team: 'seal' }, { id: 7, name: 'CPU', team: 'terrorist' },
    ]);
    // No view heard: the welcome's own players are kept, as a player's are.
    const none = rig();
    none.host.open(7);
    none.socket().onopen?.({});
    none.server({
      type: 'welcome', id: 4, version: 9, map: 'MP2', tick: 0, role: 'spectator', team: null, queue: 0, name: 'w', rules: 'classic', round: 0, rounds: 11, ghost: false,
      players: [{ id: 2, name: 'a', team: 'seal' }],
    } as unknown as ServerEvent);
    none.host.handOff(m);
    expect(none.handOffs[0]!.welcome!.players).toEqual([{ id: 2, name: 'a', team: 'seal' }]);
  });
});

/**
 * LATE-WATCH's review F1 (W19.R12; research 314 §4.2): a late seat is handed off on its READY (ui
 * `READY_LOADS_LATE_JOINER_READING`), apart from any round's start, so the clock must come from the host's timer as it
 * stands -- the room's `score` (its `timeLeft`, sent at the seat's hello and at each change), kept by the lobby's socket and
 * handed on less the time it waited -- and a `roundStart` heard in the lobby is handed on only while its round runs (no
 * `roundOver` of that round since): an older round's start would restart the clock and post that round's banner.
 */
describe('LATE-WATCH F1: the late hand-off carries the host\'s clock, not an old round\'s start', () => {
  const m = (lateJoiner: boolean): GameLobbyMatchStart => ({ mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner });
  const score = (timeLeft: number | null): ServerEvent => ({ type: 'score', rows: [], timeLeft, spectators: [], wins: { seal: 0, terrorist: 0 } });
  const start = (round: number): ServerEvent => ({ type: 'roundStart', round, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: round, startTick: 0 });
  const over = (round: number): ServerEvent => ({ type: 'roundOver', round, winner: 'seal', wins: { seal: 1, terrorist: 0 }, matchOver: false } as unknown as ServerEvent);
  const seated = (): ReturnType<typeof rig> => { const r = rig(); r.host.open(7); r.socket().onopen?.({}); r.welcome(); return r; };

  it('a READY mid-round with no roundStart: the kept score handed on, its timeLeft less the lobby\'s wait', () => {
    const r = seated();
    r.server(score(200));
    r.advance(30_000);
    r.host.handOff(m(true));
    const h = r.handOffs[0]!;
    expect([h.roundStart, h.score?.type, h.score?.timeLeft]).toEqual([null, 'score', 170]);
  });

  it('a roundStart heard in the lobby: handed on while its round runs (the score after it sets the clock); dropped once that round is over', () => {
    let r = seated();
    r.server(start(2));
    r.advance(10_000);
    r.server(score(340));
    r.advance(30_000);
    r.host.handOff(m(true));
    expect([r.handOffs[0]!.roundStart?.round, r.handOffs[0]!.score?.timeLeft]).toEqual([2, 310]);
    r = seated();
    r.server(start(2));
    r.server(over(2));
    r.server(score(null));
    r.host.handOff(m(true));
    expect([r.handOffs[0]!.roundStart, r.handOffs[0]!.score?.timeLeft]).toEqual([null, null]);
  });

  it('a score older than the round handed on (heard before its roundStart): that round\'s total less its time run', () => {
    const r = seated();
    r.server(score(20));
    r.advance(5000);
    r.server(start(3));
    r.advance(30_000);
    r.host.handOff(m(true));
    expect([r.handOffs[0]!.roundStart?.round, r.handOffs[0]!.score?.timeLeft]).toEqual([3, 330]);
  });

  it('a launch that is no late join hands on no lobby score (its round 1 starts with it)', () => {
    const r = seated();
    r.server(score(360));
    r.host.handOff(m(false));
    expect(r.handOffs[0]!.score ?? null).toBe(null);
  });
});

/**
 * LATER 80 (the gameplay seat's PAR-94d notice): the match's page posts the round banner at the replayed welcome from its
 * `round`, so the handed-on welcome names the room's round counter as it stands -- as a welcome the room sent now would
 * (`room.ts` `hello`: `round: this.round`) -- not as it stood at this seat's hello. The counter moves at a round's start
 * (`startRound`: `this.round++`, told by its `roundStart`), not at its end (`endRound` leaves it; the `roundOver` names
 * it), and goes back to 1 at the room's abandon (`abandon`, told by `abandoned`) and at its return to the game's lobby
 * after a game over (`returnToLobby`, told by the bridge's view not launched). The original's console posts its level
 * init's banner with the current round count (`FUN_002a7d40` D:L50946 -> `FUN_001fb420` D:L57632-57649).
 */
describe('LATER 80: the handed-on welcome names the room\'s round as it stands, not the round of the seat\'s hello', () => {
  const m = (lateJoiner: boolean): GameLobbyMatchStart => ({ mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner });
  const start = (round: number): ServerEvent => ({ type: 'roundStart', round, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: round, startTick: 0 });
  const over = (round: number, matchOver = false): ServerEvent => ({ type: 'roundOver', round, winner: 'seal', wins: { seal: 1, terrorist: 0 }, matchOver, screens: [] } as unknown as ServerEvent);
  const seatedAt = (round: number, role: 'player' | 'spectator' = 'player'): ReturnType<typeof rig> => {
    const r = rig(); r.host.open(7); r.socket().onopen?.({});
    r.server({ type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role, team: role === 'player' ? 'terrorist' : null, queue: 0, name: 'socomc', players: [], rules: 'classic', round, rounds: 11, ghost: false, phase: 'play' } as unknown as ServerEvent);
    return r;
  };

  it('a welcome in round 2, then round 3 begun and ended in the lobby (no roundStart handed on): the welcome names round 3', () => {
    const r = seatedAt(2);
    r.server(start(3));
    r.server(over(3));
    r.host.handOff(m(true));
    const h = r.handOffs[0]!;
    expect([h.roundStart, h.welcome?.round]).toEqual([null, 3]);
    // A watcher's too (PAR-94d: a spectator's welcome into a round under way posts the banner).
    const w = seatedAt(2, 'spectator');
    w.server(start(3)); w.server(over(3));
    w.host.handOff(m(true));
    expect([w.handOffs[0]!.welcome?.role, w.handOffs[0]!.welcome?.round]).toEqual(['spectator', 3]);
  });

  it('a roundStart handed on: the welcome names its round', () => {
    const r = seatedAt(2);
    r.server(over(2));
    r.server(start(3));
    r.host.handOff(m(true));
    expect([r.handOffs[0]!.roundStart?.round, r.handOffs[0]!.welcome?.round]).toEqual([3, 3]);
  });

  it('a welcome in round 2, then round 2 ended: still round 2 -- the room counts a round at its start, not at its end', () => {
    const r = seatedAt(2);
    r.server(over(2));
    r.host.handOff(m(true));
    expect(r.handOffs[0]!.welcome?.round).toBe(2);
  });

  it('the room\'s abandon, and its return to the game\'s lobby after a game over, put the round back to 1', () => {
    const a = seatedAt(4);
    a.server({ type: 'abandoned' } as ServerEvent);
    a.host.handOff(m(false));
    expect(a.handOffs[0]!.welcome?.round).toBe(1);
    const g = seatedAt(10);
    g.server(start(11));
    g.server(over(11, true));
    g.server({ type: 'gameLobby', seats: [], countdown: null, launched: false });
    g.host.handOff(m(false));
    expect(g.handOffs[0]!.welcome?.round).toBe(1);
  });

  it('nothing heard since the welcome: the welcome handed on with its own round', () => {
    const r = seatedAt(5);
    r.host.handOff(m(true));
    expect(r.handOffs[0]!.welcome?.round).toBe(5);
  });

  it('a welcome into a round under way on the lobby\'s own new socket, handed on by a launched view: a late seat\'s hand-off, with the clock; after the room\'s return it is none', () => {
    const r = seatedAt(2);
    r.server({ type: 'score', rows: [], timeLeft: 200, spectators: [], wins: { seal: 0, terrorist: 0 } });
    r.server({ type: 'gameLobby', seats: [], countdown: null, launched: true });
    r.host.handOff(m(false));
    expect(r.handOffs[0]).toMatchObject({ lateJoiner: true, score: { type: 'score' }, welcome: { phase: 'play', round: 2 } });
    const back = seatedAt(2);
    back.server({ type: 'gameLobby', seats: [], countdown: null, launched: false });
    back.host.handOff(m(false));
    expect(back.handOffs[0]).toMatchObject({ lateJoiner: false, welcome: { phase: 'waiting' } });
  });

  it('the review\'s F1: a hello during GAME COMPLETE (the game\'s last roundOver never heard), then the room\'s return, then the next launch: round 1', () => {
    // The game's lobby not launched is a room at round 1 (`room.ts`: the constructor, `abandon`, `returnToLobby`).
    const r = seatedAt(7);
    r.server({ type: 'gameLobby', seats: [], countdown: null, launched: false });
    r.host.handOff(m(false));
    expect(r.handOffs[0]!.welcome?.round).toBe(1);
  });

  it('the review\'s F1: the client back from its match (adopt, the room\'s return): the next launch\'s welcome names round 1', () => {
    const r = seatedAt(3);
    r.host.handOff(m(true));
    r.host.adopt(r.handOffs[0]!.client);
    r.host.handOff(m(false));
    expect(r.handOffs[1]!.welcome?.round).toBe(1);
  });
});

/**
 * The review's row (b): the room's abandon (`room.ts` `abandon`: `resetMatch`, `round = 1`, the waiting room, every seat
 * spawned again after it) leaves the level -- a round of the abandoned match, its clock or the seat's spawn of it is not
 * handed on with a later launch.
 */
/**
 * B138's BTL.R8 (`gameLobbyHost.ts` `queuedWelcome`): a promotion or a demotion heard in the lobby is the welcome the
 * match replays -- `promoted` and `demoted` are not replayed into the match, so a spectator's welcome handed on over a
 * promoted seat flew its walk and its respawn never turned ready (botsLand.spec, 5 of 6 rendered runs).
 */
describe('B138 BTL.R8: the handed-on welcome follows a promotion or a demotion heard in the lobby', () => {
  const m: GameLobbyMatchStart = { mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: true };
  const welcomed = (role: 'player' | 'spectator'): ReturnType<typeof rig> => {
    const r = rig(); r.host.open(7); r.socket().onopen?.({});
    r.server({ type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role, team: role === 'player' ? 'seal' : null, queue: role === 'player' ? 0 : 1, name: 'socomc', players: [], rules: 'respawn', round: 1, rounds: 1, ghost: false, phase: 'play', ...(role === 'player' ? { char: 2 } : {}) } as unknown as ServerEvent);
    return r;
  };

  it("a queued spectator promoted into a CPU's place: a player's welcome on that side, its type, out of the queue", () => {
    const r = welcomed('spectator');
    r.server({ type: 'promoted', team: 'terrorist', ghost: false, char: 0 } as unknown as ServerEvent);
    r.host.handOff(m);
    expect(r.handOffs[0]!.welcome).toMatchObject({ id: 2, role: 'player', team: 'terrorist', queue: 0, ghost: false, char: 0, rules: 'respawn' });
    // A classic round in play seats it a ghost, and an ARMORY seat says so, as the welcome would.
    const g = welcomed('spectator');
    g.server({ type: 'promoted', team: 'seal', ghost: true, armory: true } as unknown as ServerEvent);
    g.host.handOff(m);
    expect(g.handOffs[0]!.welcome).toMatchObject({ role: 'player', team: 'seal', ghost: true, armory: true });
    expect(g.handOffs[0]!.welcome).not.toHaveProperty('char');
  });

  it('a player moved out to the queue: a spectator\'s welcome at its place, no side, no type', () => {
    const r = welcomed('player');
    r.server({ type: 'demoted', position: 3 } as unknown as ServerEvent);
    r.host.handOff(m);
    expect(r.handOffs[0]!.welcome).toMatchObject({ id: 2, role: 'spectator', team: null, queue: 3, ghost: false });
    expect(r.handOffs[0]!.welcome).not.toHaveProperty('char');
  });
});

describe('an abandon heard in the lobby: nothing of the abandoned match handed on', () => {
  it('a roundStart, a score and the seat\'s own spawn before the room\'s abandoned: none handed on', () => {
    const r = rig(); r.host.open(7); r.socket().onopen?.({}); r.welcome();
    r.server({ type: 'roundStart', round: 3, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 3, startTick: 0 });
    r.server({ type: 'score', rows: [], timeLeft: 200, spectators: [], wins: { seal: 0, terrorist: 0 } });
    r.server({ type: 'spawn', id: 2, at: [1, 2, 3], yaw: 0, after: 0, kit: [1, 2, 3, 4, 5], char: 0 });
    r.server({ type: 'abandoned' } as ServerEvent);
    r.host.handOff({ mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: true });
    const h = r.handOffs[0]!;
    expect([h.roundStart, h.score ?? null, h.spawn ?? null, h.roundOver ?? null, h.welcome?.round]).toEqual([null, null, null, null, 1]);
  });
});

describe('the lobby\'s requests (fetchGameLobbyService, sessionGameLobby)', () => {
  it('join-game, leave-game and world-report posted with the bearer at the base; a 401 is the session lost', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 200;
    const fetchFn = ((url: string, init: RequestInit) => { calls.push({ url, init }); return Promise.resolve(new Response(JSON.stringify({ status: 0, mediusWorldId: 7 }), { status })); }) as unknown as typeof fetch;
    const lost: string[] = [];
    const svc = sessionGameLobby(fetchGameLobbyService('https://site.test', fetchFn), () => 'tkt', (t) => { lost.push(t); });
    expect(await svc.joinGame({ mediusWorldId: 7, joinType: 0, gamePassword: '' })).toEqual({ status: 0, mediusWorldId: 7 });
    await svc.leaveGame();
    await svc.worldReport!({ mediusWorldId: 7, gameName: 'g$~A', minPlayers: 2, maxPlayers: 8, gameLevel: 2, rulesSet: 0, genericField1: 1, genericField2: 65000, genericField3: 0, gameStats: '44' });
    expect(calls.map((c) => [c.url, (c.init.headers as Record<string, string>)['authorization'], c.init.credentials])).toEqual([
      ['https://site.test/lobby/join-game', 'Bearer tkt', 'omit'], ['https://site.test/lobby/leave-game', 'Bearer tkt', 'omit'], ['https://site.test/lobby/world-report', 'Bearer tkt', 'omit'],
    ]);
    status = 401;
    await expect(svc.joinGame({ mediusWorldId: 7, joinType: 0, gamePassword: '' })).rejects.toThrow(/session lost/);
    expect(lost).toEqual(['tkt']);
  });
});

describe('NET-DRAIN: join-game refused with its status (the drain\'s 503) is passed on, not taken as never answered', () => {
  it('503 { status: -966 } resolves the status, so JOIN GAME shows MP_MEDIUS_JOIN_GAME_FAILURE at once; a 5xx with no status still rejects', async () => {
    const answer = (status: number, body: string) => ((() => Promise.resolve(new Response(body, { status }))) as unknown as typeof fetch);
    const q = { mediusWorldId: 7, joinType: 0, gamePassword: '' };
    expect(await fetchGameLobbyService('https://site.test', answer(503, '{"status":-966}')).joinGame(q, 'tkt')).toEqual({ status: -966, mediusWorldId: 0 });
    expect(await sessionGameLobby(fetchGameLobbyService('https://site.test', answer(503, '{"status":-966}')), () => 'tkt', () => undefined).joinGame(q)).toEqual({ status: -966, mediusWorldId: 0 });
    await expect(fetchGameLobbyService('https://site.test', answer(500, '{}')).joinGame(q, 'tkt')).rejects.toThrow();
    await expect(fetchGameLobbyService('https://site.test', answer(502, '<html>')).joinGame(q, 'tkt')).rejects.toThrow();
  });
});

describe('PW-TRIES-LINE: join-game refused by central\'s password tries limiter (429) is passed on as the limiter\'s, not as a wrong password', () => {
  it('429 { status: -978 } resolves the status with passwordTries; a compared wrong password (200) and the drain\'s 503 carry none', async () => {
    const answer = (status: number, body: string) => ((() => Promise.resolve(new Response(body, { status }))) as unknown as typeof fetch);
    const q = { mediusWorldId: 7, joinType: 0, gamePassword: 'guess' };
    expect(await fetchGameLobbyService('https://site.test', answer(429, '{"status":-978,"gameHostType":0,"mediusWorldId":-1}')).joinGame(q, 'tkt')).toEqual({ status: -978, mediusWorldId: 0, passwordTries: true });
    expect(await sessionGameLobby(fetchGameLobbyService('https://site.test', answer(429, '{"status":-978}')), () => 'tkt', () => undefined).joinGame(q)).toEqual({ status: -978, mediusWorldId: 0, passwordTries: true });
    expect(await fetchGameLobbyService('https://site.test', answer(200, '{"status":-978,"mediusWorldId":-1}')).joinGame(q, 'tkt')).toEqual({ status: -978, mediusWorldId: -1 });
    expect(await fetchGameLobbyService('https://site.test', answer(503, '{"status":-966}')).joinGame(q, 'tkt')).toEqual({ status: -966, mediusWorldId: 0 });
    // the review's 1: both are needed -- a 429 with another status, and -978 under another HTTP code, are not the limiter's
    expect(await fetchGameLobbyService('https://site.test', answer(429, '{"status":-966}')).joinGame(q, 'tkt')).toEqual({ status: -966, mediusWorldId: 0 });
    expect(await fetchGameLobbyService('https://site.test', answer(503, '{"status":-978}')).joinGame(q, 'tkt')).toEqual({ status: -978, mediusWorldId: 0 });
    await expect(fetchGameLobbyService('https://site.test', answer(429, '{}')).joinGame(q, 'tkt')).rejects.toThrow();   // the door's own 429 (no status): never answered, as before
  });
});

describe('ONL-17 / SVC-24: the ARMORY\'s records (sessionLoadouts over fetchGameLobbyService; connectGameLobby\'s mount)', () => {
  const PROFILE = { charSet: 2, items: [20, 75, 36, 42, 35] as [number, number, number, number, number], valid: true };
  function svc(answer: () => Response) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = ((url: string, init: RequestInit) => { calls.push({ url, init }); return Promise.resolve(answer()); }) as unknown as typeof fetch;
    const lost: string[] = [];
    return { calls, lost, s: sessionLoadouts(fetchGameLobbyService('https://site.test', fetchFn), () => 'tkt', (t) => { lost.push(t); }) };
  }

  it('signals Skip menu only for a successful profile read on the same login', async () => {
    let held = 'first', reads = 0, status = 200;
    const client = fetchGameLobbyService('', async () => Response.json({ loadouts: [] }, { status }));
    const service = sessionLoadouts(client, () => held, () => {}, () => { reads++; });
    const old = service.load();
    held = 'second';
    await old;
    expect(reads).toBe(0);
    status = 401;
    await expect(service.load()).rejects.toThrow(/session lost/);
    expect(reads).toBe(0);
    status = 200;
    await service.load();
    expect(reads).toBe(1);
  });

  it('load is GET /lobby/loadout and save PUT, each with the bearer at the page\'s base, never a cookie', async () => {
    const r = svc(() => new Response(JSON.stringify({ loadouts: [{ mission: 'MP2', seal: PROFILE, terrorist: null }], status: 0 }), { status: 200 }));
    expect(await r.s.load()).toEqual([{ mission: 'MP2', seal: PROFILE, terrorist: null }]);
    await r.s.save('MP2', 'seal', PROFILE);
    expect(r.calls.map((c) => [c.url, c.init.method, (c.init.headers as Record<string, string>)['authorization'], c.init.credentials])).toEqual([
      ['https://site.test/lobby/loadout', 'GET', 'Bearer tkt', 'omit'], ['https://site.test/lobby/loadout', 'PUT', 'Bearer tkt', 'omit'],
    ]);
    expect(JSON.parse(r.calls[1]!.init.body as string)).toEqual({ mission: 'MP2', side: 'seal', profile: PROFILE });
  });

  it('a 401 is the session lost (research 157): sessionLost told, the request rejected', async () => {
    const r = svc(() => new Response(null, { status: 401 }));
    await expect(r.s.save('MP2', 'seal', PROFILE)).rejects.toThrow(/session lost/);
    await expect(r.s.load()).rejects.toThrow(/session lost/);
    expect(r.lost).toEqual(['tkt', 'tkt']);
  });

  it('a refused or failed save rejects (the rows show nothing: LOADOUT_SAVE_FAILURE_SILENT_READING); a malformed answer to load rejects', async () => {
    await expect(svc(() => new Response(null, { status: 400 })).s.save('MP2', 'seal', PROFILE)).rejects.toThrow(/HTTP 400/);
    // LOW-5 (research 223 s6): the refusal carries its status, so the ARMORY's copy drops a 409 (the table full) as lasting.
    await expect(svc(() => new Response(null, { status: 409 })).s.save('MP9', 'seal', PROFILE)).rejects.toMatchObject({ status: 409 });
    await expect(svc(() => new Response(null, { status: 429 })).s.save('MP9', 'seal', PROFILE)).rejects.toMatchObject({ status: 429 });
    await expect(svc(() => new Response(JSON.stringify({ loadouts: [{ mission: 7 }] }), { status: 200 })).s.load()).rejects.toThrow(/shape/);
  });

  it('connectGameLobby mounts CharacterProfile and InitializeOnlineArmory beside the lobby\'s rows', () => {
    const handlers: string[] = [];
    const host = { setHandler: (n: string) => { handlers.push(n); }, setBindingGate: () => {} } as unknown as Parameters<typeof connectGameLobby>[0];
    connectGameLobby(host, { uiVars: {} as never, valves: () => ({}) as never, lobby: null, games: () => [], roomWorldId: () => -1, inputString: () => null, event: () => {}, switchMenu: () => {} });
    expect(handlers).toEqual(expect.arrayContaining(['JoinMPGame', 'CharacterProfile', 'InitializeOnlineArmory']));
  });

  it('CLAN-ID-WIRE: the mount\'s ClanGameClosed reads the client\'s clan id (FUN_002f8c60 with FUN_002e9940 against DAT_0044f59c)', () => {
    const stats = '44'.padEnd(512, '0');
    const game = (gameName: string, genericField3: number) => ({
      status: 0, mediusWorldId: 7, playerCount: 1, minPlayers: 2, maxPlayers: 24, gameLevel: 2, playerSkillLevel: 0, rulesSet: 0, genericField1: 1,
      genericField2: 65000, genericField3: genericField3 | 0, securityLevel: 0, worldStatus: 1, gameHostType: 0, gameName, gameStats: stats, endOfList: false,
    });
    const games = [game('own$~Alpha', 0xc000000c), game('other$~Alpha', 0xc000000d)];
    const closed = (clanId?: number): (boolean | undefined)[] => {
      const host = new UiCommandHost({});
      connectGameLobby(host, {
        uiVars: new UiVarManager(), valves: () => new ValveStore(), lobby: null, games: () => games, roomWorldId: () => -1, inputString: () => null, event: () => {},
        switchMenu: () => {}, ...(clanId === undefined ? {} : { clanId: () => clanId }),
      });
      const row = (arg: string): ZAnimUiCommand => ({ anim: 'aux_join_game', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'ClanGameClosed', arg, loc: 0, bytes: new Uint8Array(16) });
      return ['own', 'other'].map((n) => host.dispatch(row(n)).answer);
    };
    expect(closed(12)).toEqual([false, true]);
    expect(closed(13)).toEqual([true, false]);
    expect(closed(-1)).toEqual([true, true]);
    expect(closed()).toEqual([true, true]);
  });

  it('LOBBY-MAPNAME: the mount hands missionVars to the rows -- AdvanceMPMission adds the mission\'s UiVars when the page\'s read resolves (MISSION_VARS_ASYNC_ADAPTATION)', async () => {
    const host = new UiCommandHost({});
    const uiVars = new UiVarManager();
    const asked: string[] = [];
    const { commands } = connectGameLobby(host, {
      uiVars, valves: () => new ValveStore(), lobby: null, games: () => [], roomWorldId: () => -1, inputString: () => null, event: () => {}, switchMenu: () => {},
      missionVars: (m) => { asked.push(m); return Promise.resolve([{ name: 'mission_title', value: { type: 'string', value: 'FROSTFIRE' } }]); },
    });
    commands.welcomed(2, 'MP2');
    const row: ZAnimUiCommand = { anim: 'check_loop', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'AdvanceMPMission', arg: 'NA', loc: 0, bytes: new Uint8Array(16) };
    expect(host.dispatch(row).answer).toBe(true);
    await Promise.resolve();
    expect(asked).toEqual(['mp2']);
    expect([uiVars.find('mission_title')?.value, uiVars.find('mission_title')?.longevity]).toEqual([{ type: 'string', value: 'FROSTFIRE' }, 1]);
  });

  it('AS-17 / L98: the mount forwards suspendMenuInput to the rows -- create_game\'s ConnectToGameServer pauses menu input 0.75 s (FUN_001f3bb0)', () => {
    const host = new UiCommandHost({});
    const uiVars = new UiVarManager();
    uiVars.set(uiVars.add('PLAYLISTVAR', null, 1), { type: 'array', value: [{ type: 'string', value: 'MP2' }] } as never);
    const paused: number[] = [];
    connectGameLobby(host, {
      uiVars, valves: () => new ValveStore(), lobby: null, games: () => [], roomWorldId: () => -1, inputString: () => null, event: () => {}, switchMenu: () => {},
      suspendMenuInput: (s) => { paused.push(s); },
    });
    const row: ZAnimUiCommand = { anim: 'create_game', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'ConnectToGameServer', arg: 'NA', loc: 0, bytes: new Uint8Array(16) };
    host.dispatch(row);
    expect(paused).toEqual([0.75]);
  });
});

// ---- ONL-23 (web research 266 §1): the game lobby's line on the game socket ----

describe('ONL-23: the game lobby\'s text chat over the game socket', () => {
  it('chat(text) sends { type: "chat", text } only on an open socket; the bridge\'s chat (sender, name, text) reaches the lobby\'s chatLine', () => {
    const r = rig();
    r.host.open(7);
    r.host.chat('early');                                                          // not open yet: nothing
    r.socket().onopen?.({});
    r.welcome(5);
    r.host.chat('gg all');
    r.server({ type: 'chat', sender: 1, name: 'host', text: 'hi' });
    expect(r.socket().sent.slice(1).map((s) => JSON.parse(s))).toEqual([{ type: 'chat', text: 'gg all' }]);
    expect(r.fed).toEqual(['welcomed 5', 'chatLine 1 host hi']);
  });

  it('SVC-19: chat(text, true) -- the keyboard\'s TEAM (ChatRecipient) -- sends { type: "chat", text, team: true }; the relay\'s team line reaches chatLine with its team', () => {
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.welcome(5);
    r.host.chat('flank left', true);
    r.host.chat('gg all', false);
    r.server({ type: 'chat', sender: 1, name: 'host', text: 'on it', team: true });
    expect(r.socket().sent.slice(1).map((s) => JSON.parse(s))).toEqual([{ type: 'chat', text: 'flank left', team: true }, { type: 'chat', text: 'gg all' }]);
    expect(r.fed).toEqual(['welcomed 5', 'chatLine 1 host on it (team)']);
  });

  it('the ignore filter\'s effect, from what the server sends (ChatService.gameLine with SVC-17\'s receives rule): the ignorer\'s panel gets no line, a third\'s draws it', () => {
    const players = [{ accountId: 1, name: 'pest' }, { accountId: 2, name: 'ignorer' }, { accountId: 3, name: 'third' }];
    const ignored = new Map<number, number[]>([[2, [1]]]);
    const svc = new ChatService({ roomMembers: () => [], roomOf: () => null, gameOf: () => 9, accountByName: () => null },
      { receives: (from, to) => !(ignored.get(to) ?? []).includes(from), muted: () => false });   // IgnoreService.receives' rule (ignore.ts)
    const relay = svc.gameLine(players[0]!, 'buy gold', players.map((p) => p.accountId))!;
    const pages = players.map(() => {
      const uiVars = new UiVarManager();
      return { uiVars, lobby: new GameLobbyCommands({ uiVars, valves: () => new ValveStore(), games: () => [] }) };
    });
    for (const to of relay.to) pages[to - 1]!.lobby.chatLine({ sender: 1, name: 'pest', text: relay.message });   // the bridge's chat to each seat it goes to
    const panel = (i: number): unknown => pages[i]!.uiVars.find('BCHATLISTVAR')?.value ?? null;
    expect([relay.to, panel(1), panel(2)]).toEqual([[3], null, { type: 'array', value: [{ type: 'string', value: '#C\x80\x80\x80pest (All): buy gold\n' }] }]);
  });
});

describe('ONL-34: SEAT-TOLD into the game lobby\'s two lists (W18.R7; research 269 §4.4)', () => {
  const told = (seats: { id: number; medal: number }[]): ServerEvent => ({ type: 'seatTold', seats: seats.map((x) => ({ ...x, rating: 1000 })) }) as ServerEvent;

  it('each seatTold reaches the lobby as the client\'s board holds it (SeatToldBoard, replaced whole), after a round the next one', () => {
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.welcome(2);
    r.server(told([{ id: 1, medal: 5 }, { id: 2, medal: 5 }]));
    r.server(told([{ id: 1, medal: 4 }, { id: 2, medal: 1 }]));
    r.server(told([{ id: 1, medal: 9 }]));                                         // a medal out of 0-5: dropped by the board
    expect(r.fed).toEqual(['welcomed 2', 'seatTold 1:5,2:5', 'seatTold 1:4,2:1', 'seatTold ']);
  });

  it('the match\'s rounds told while the match holds the client: the lobby given the board at the way back (adopt)', () => {
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.welcome(2);
    r.host.handOff({ mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: false });
    r.server(told([{ id: 1, medal: 3 }, { id: 2, medal: 2 }]));                    // a round's event, heard by the match's client only
    expect(r.fed).toEqual(['welcomed 2']);
    r.host.adopt(r.handOffs[0]!.client);
    expect(r.fed).toEqual(['welcomed 2', 'seatTold 1:3,2:2']);
  });

  it('a ladder under 12 gives every player the star, as the server publishes it -- the oop9 name its 4 (H189) -- and the page draws what it is told', () => {
    const uiVars = new UiVarManager();
    const lobby = new GameLobbyCommands({ uiVars, valves: () => new ValveStore(), games: () => [] });
    const r = rig();
    r.host.attach(lobby);
    r.host.open(7);
    r.socket().onopen?.({});
    r.welcome(2);
    const seats = [{ id: 1, name: 'host', team: 'seal' as const }, { id: 2, name: 'socomc', team: 'terrorist' as const }, { id: 3, name: 'oop9', team: 'seal' as const }];
    r.server({ type: 'gameLobby', seats: seats.map((x) => ({ ...x, ready: false, host: x.id === 1, readyIn: 30 })), countdown: null, launched: false });
    const total = 5;                                                                // ranked accounts on the board: under 12
    r.server(told(seats.map((x, i) => ({ id: x.id, medal: publishedMedal(x.name, medalOf(i + 1, total)) }))));   // the bridge's seatsTold values
    const medals = (name: string): number[] => {
      const v = uiVars.find(name)?.value;
      return v?.type === 'array' ? v.value.map((row) => (row.type === 'array' && row.value[1]?.type === 'int' ? row.value[1].value : -1)) : [];
    };
    expect([medals('BSEALLISTVAR'), medals('BTERRLISTVAR')]).toEqual([[5, 4], [5]]);
  });
});

describe('ARMORY-SAVE: the lobby ARMORY\'s choice on the game socket (GameSocketHost.loadout; research 167 §7)', () => {
  const sentLoadouts = (s: Sock): unknown[] => s.sent.map((d) => JSON.parse(d) as { type: string }).filter((e) => e.type === 'loadout');
  const choice = { char: 1, picks: [{ slot: 0, id: 54 }] };

  it('sends the choice as the seat\'s loadout request (char, picks) by a player of that side only; a reconnect\'s welcome sends it again', () => {
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.welcome();                                                              // a Terrorist seat
    r.host.loadout('seal', choice);                                           // another side's: not sent
    expect(sentLoadouts(r.socket())).toEqual([]);
    r.host.loadout('terrorist', choice);
    expect(sentLoadouts(r.socket())).toEqual([{ type: 'loadout', picks: [{ slot: 0, id: 54 }], char: 1 }]);
    r.closeWith(1006);                                                        // a drop: the new seat is a new one
    r.advance(3000);
    r.socket().onopen?.({});
    r.welcome();
    expect(sentLoadouts(r.socket())).toEqual([{ type: 'loadout', picks: [{ slot: 0, id: 54 }], char: 1 }]);
  });

  it('forgets the choice when the seat\'s side changes (SWITCH TEAMS re-arms from the record) and at the hand-off (the match\'s load)', () => {
    const switched = rig();
    switched.host.open(7);
    switched.socket().onopen?.({});
    switched.welcome();
    switched.host.loadout('terrorist', choice);
    switched.server({ type: 'gameLobby', seats: [{ id: 2, name: 'socomc', team: 'seal', ready: false, host: true, readyIn: 0 }], countdown: null, launched: false });
    switched.closeWith(1006);
    switched.advance(3000);
    switched.socket().onopen?.({});
    switched.welcome();                                                       // back on the Terrorists after a drop: nothing resent
    expect(sentLoadouts(switched.socket())).toEqual([]);
    const launched = rig();
    launched.host.open(7);
    launched.socket().onopen?.({});
    launched.welcome();
    launched.host.loadout('terrorist', choice);
    const m: GameLobbyMatchStart = { mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: false };
    launched.host.handOff(m);
    launched.host.adopt(launched.handOffs[0]!.client);                        // back from the match on the same client
    launched.welcome();
    expect(sentLoadouts(launched.socket())).toHaveLength(1);                  // only the lobby's first send
  });
});

describe('ARMORY-SAVE F1: a game left forgets the lobby ARMORY\'s choice (OnBriefingRoomstart zeroes IDFromBriefing, P:L4293)', () => {
  it('a choice made in game A, BACK, game B joined on the same side: B\'s welcome sends nothing', () => {
    const r = rig();
    r.host.open(7);
    r.socket().onopen?.({});
    r.welcome();                                                              // a Terrorist seat in game 7
    r.host.loadout('terrorist', { char: 1, picks: [{ slot: 0, id: 54 }] });
    r.host.close();                                                           // BACK (DisconnectFromGameServer)
    r.host.open(8);                                                           // another game, the same session's host
    r.socket().onopen?.({});
    r.welcome();                                                              // a Terrorist seat again
    expect(r.socket().sent.map((d) => JSON.parse(d) as { type: string }).filter((e) => e.type === 'loadout')).toEqual([]);
  });
});

/**
 * LATER 734 (LATER 726's review F1): the room's `kitHeld` (`room.ts` `tellKitHeld`, a unicast) told on the lobby's socket
 * -- a kept record's picks after its welcome or promotion -- is handed on with the client, the last one per side in the
 * order heard, so the match's page replays it after the welcome (`LobbyMatch.start`). A takeover reload whose old socket is
 * still open is not marked late: its own `loaded` is refused outside a hold, so the room tells it nowhere else, and
 * WEAPON EXCHANGE opened on the type's kit.
 */
describe('LATER 734: the hand-off carries the last kitHeld heard in the lobby', () => {
  const m = (lateJoiner: boolean): GameLobbyMatchStart => ({ mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner });
  const held = (team: 'seal' | 'terrorist', char: number, id: number): ServerEvent => ({ type: 'kitHeld', team, char, picks: [{ slot: 0, id }], kit: [id, 2, 3, 4, 5] });
  const seated = (): ReturnType<typeof rig> => { const r = rig(); r.host.open(7); r.socket().onopen?.({}); r.welcome(); return r; };

  it('a launch that is no late join (the takeover reload): the kitHeld after the welcome handed on', () => {
    const r = seated();
    r.server(held('terrorist', 1, 40));
    r.host.handOff(m(false));
    expect(r.handOffs[0]!.kitHeld).toEqual([held('terrorist', 1, 40)]);
  });

  it('the last per side, in the order heard: a newer one of a side replaces its older', () => {
    const r = seated();
    r.server(held('terrorist', 1, 40));
    r.server(held('seal', 0, 41));
    r.server(held('terrorist', 2, 42));
    r.host.handOff(m(true));
    expect(r.handOffs[0]!.kitHeld).toEqual([held('seal', 0, 41), held('terrorist', 2, 42)]);
  });

  it('none heard, none handed on; a new socket, and the client back from its match, forget the kept ones', () => {
    const r = seated();
    r.host.handOff(m(false));
    expect(r.handOffs[0]!.kitHeld).toBeUndefined();
    r.host.adopt(r.handOffs[0]!.client);
    r.host.handOff(m(false));
    expect(r.handOffs[1]!.kitHeld).toBeUndefined();
    const s = seated();
    s.server(held('terrorist', 1, 40));
    s.closeWith(1006);
    s.advance(70_000);
    expect(s.sockets.length).toBeGreaterThan(1);                         // a new socket, its own welcome
    s.socket().onopen?.({}); s.welcome();
    s.host.handOff(m(false));
    expect(s.handOffs[0]!.kitHeld).toBeUndefined();
  });
});

describe('ROOM-BANS: the game socket keeps the room\'s bans for the lobby ARMORY', () => {
  it('from the welcome, then each staging push; none before', () => {
    const r = rig(); r.host.open(7); r.socket().onopen?.({});
    expect(r.host.bans()).toEqual(NO_BANS);
    r.server({ type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'terrorist', queue: 0, name: 'socomc', players: [], rules: 'classic', round: 0, rounds: 11, ghost: false, bans: { items: [54], grenades: 6 } } as unknown as ServerEvent);
    expect(r.host.bans()).toEqual({ items: [54], grenades: 6 });
    r.server({ type: 'gameLobby', seats: [], countdown: null, launched: false, bans: { items: [62], grenades: 3 } } as unknown as ServerEvent);
    expect(r.host.bans()).toEqual({ items: [62], grenades: 3 });
  });

  // LATER 2834 (1): the bans are the room's this socket is in, never an earlier one's.
  const welcomeWith = (bans?: { items: number[]; grenades: number }): ServerEvent => ({ type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'terrorist', queue: 0, name: 'socomc', players: [], rules: 'classic', round: 0, rounds: 11, ghost: false, ...(bans ? { bans } : {}) } as unknown as ServerEvent);
  const seated = (game: number, bans?: { items: number[]; grenades: number }) => { const r = rig(); r.host.open(game); r.socket().onopen?.({}); r.server(welcomeWith(bans)); return r; };
  const launch = (r: ReturnType<typeof rig>): void => { r.host.handOff({ mediusWorldId: 7, mission: 'mp2', lateJoiner: false } as unknown as GameLobbyMatchStart); };

  it('LATER 2834: another game names none until its own welcome, opened from a seat or in an outage', () => {
    const r = seated(7, { items: [54], grenades: 6 });
    r.host.open(8); r.socket().onopen?.({});                                       // its welcome still to come
    expect(r.host.bans()).toEqual(NO_BANS);
    r.server(welcomeWith());                                                       // a room with none
    expect(r.host.bans()).toEqual(NO_BANS);

    const out = seated(7, { items: [54], grenades: 6 });
    out.closeWith(1006); out.advance(3500);                                        // game 7's reconnect, not welcomed
    out.host.open(8); out.socket().onopen?.({});
    expect(out.host.bans()).toEqual(NO_BANS);
  });

  // A room's bans are fixed when it is made (`match/src/room.ts` `setRoomBans`): the same game's next socket has the same.
  it('LATER 2834: a reconnect to the same game still names its bans before its welcome, and then what the welcome says', () => {
    const r = seated(7, { items: [54], grenades: 6 });
    r.closeWith(1006); r.host.frame();
    expect([r.fed.at(-1), r.sockets.length]).toEqual(['dropped', 1]);
    expect(r.host.bans()).toEqual({ items: [54], grenades: 6 });                   // before the next socket
    r.advance(3500);
    expect(r.sockets.length).toBe(2);
    expect(r.host.bans()).toEqual({ items: [54], grenades: 6 });                   // the new socket, not welcomed
    r.socket().onopen?.({});
    expect(r.host.bans()).toEqual({ items: [54], grenades: 6 });
    r.server(welcomeWith());                                                       // the room's own word is the last
    expect(r.host.bans()).toEqual(NO_BANS);
  });

  it('LATER 2834: a second retry, the first one failed before any welcome, still names them', () => {
    const r = seated(7, { items: [54], grenades: 6 });
    r.closeWith(1006); r.advance(3500);
    expect(r.sockets.length).toBe(2);
    r.closeWith(1006); r.advance(30_000);                                          // the first retry failed: never welcomed
    expect(r.sockets.length).toBe(3);
    expect(r.host.bans()).toEqual({ items: [54], grenades: 6 });
    r.socket().onopen?.({}); r.server(welcomeWith({ items: [54], grenades: 6 }));
    expect(r.host.bans()).toEqual({ items: [54], grenades: 6 });
  });

  it('LATER 2834: a placed game\'s reconnect through its re-token still names them', async () => {
    const door = 'wss://firehuge.play.socom2legacy.com/g/7', token = ['aGVhZGVy', 'Y2xhaW1z', 'c2ln'].join('.');   // invented
    const provider: GameSeatProvider = { game: 7, reseat: () => Promise.resolve({ kind: 'open', seat: { pinned: pinnedGameDoor(door, 7, false)!, token } }) } as GameSeatProvider;
    const r = rig({ placed: { retoken: { ask: () => Promise.reject(new Error('the provider answers')), sessionLost: () => {} }, provider: () => provider } });
    expect(r.host.open(7, { door, token })).toBe(true);
    r.socket().onopen?.({}); r.server(welcomeWith({ items: [54], grenades: 6 }));
    r.closeWith(1006); r.advance(3500);
    for (let i = 0; i < 20; i++) await Promise.resolve();                          // the re-token's answer
    expect([r.sockets.length, r.socket().url]).toEqual([2, door]);
    expect(r.host.bans()).toEqual({ items: [54], grenades: 6 });
  });

  it('LATER 2834: after adopt, the bans of the room the client is in, though this host never saw its welcome', () => {
    const from = seated(7, { items: [54], grenades: 6 }); launch(from);
    const client = from.handOffs[0]!.client;
    const fresh = rig();                                                           // a host that heard no room at all
    fresh.host.adopt(client);
    expect(fresh.host.bans()).toEqual({ items: [54], grenades: 6 });
    const other = seated(9, { items: [62], grenades: 3 });                         // a host whose last room was another
    other.host.adopt(client);
    expect(other.host.bans()).toEqual({ items: [54], grenades: 6 });
    // and the room's pushes after it, on the client adopted
    from.server({ type: 'gameLobby', seats: [], countdown: null, launched: false, bans: { items: [57], grenades: 9 } } as unknown as ServerEvent);
    expect(other.host.bans()).toEqual({ items: [57], grenades: 9 });
  });

  it('LATER 2834: none once the room is left -- BACK (close), the seat\'s end, the hand-off to the match', () => {
    const back = seated(7, { items: [54], grenades: 6 });
    back.host.close();
    expect(back.host.bans()).toEqual(NO_BANS);
    const ended = seated(7, { items: [54], grenades: 6 });
    ended.closeWith(4007); ended.advance(100);
    expect(ended.fed.at(-1)).toBe('seatEnded 4007');
    expect(ended.host.bans()).toEqual(NO_BANS);
    const launched = seated(7, { items: [54], grenades: 6 }); launch(launched);
    expect(launched.host.bans()).toEqual(NO_BANS);
    launched.host.adopt(launched.handOffs[0]!.client);                             // the match's end: the same room again
    expect(launched.host.bans()).toEqual({ items: [54], grenades: 6 });
  });
});

describe('HS-033: back from a match the room has left for its next map (`adopt`, the welcome the match heard)', () => {
  const HOSTAGE = (character: string, at: [number, number, number], over: Record<string, unknown> = {}) =>
    ({ id: 240, name: 'Hostage', character, at, yaw: 0, alive: true, ai: 0x17, leader: null, rescuer: null, opacity: 1, ...over });
  const word = (id: number, map: string, over: Record<string, unknown> = {}): ServerEvent => ({
    type: 'welcome', id, version: 9, map, tick: 0, role: 'player', team: 'terrorist', queue: 0, name: 'socomc', players: [], rules: 'classic',
    round: 0, rounds: 11, ghost: false, phase: 'waiting', env: { revision: 0, epoch: 0, states: [] }, epoch: 0, ...over,
  } as unknown as ServerEvent);
  const go: GameLobbyMatchStart = { mediusWorldId: 7, gameName: 'test$~Alpha', mission: 'mp2', lateJoiner: false };
  /** Welcomed in the lobby by `first`, launched, `heard` on the match's connection, back in the lobby; then the next launch's welcome. */
  function back(first: ServerEvent, heard: ServerEvent) {
    const r = rig();
    r.host.open(7); r.socket().onopen?.({}); r.server(first);
    r.host.handOff(go);
    const client = r.handOffs[0]!.client, told = r.fed.length;
    r.server(heard);                                                               // the match's own socket: the client's, not the lobby's
    r.host.adopt(client, [heard]);
    const fed = r.fed.slice(told).filter((f) => f.startsWith('welcomed'));
    r.host.handOff(go);
    return { fed, map: r.maps.at(-1), next: r.handOffs[1]!.welcome! };
  }

  it('another map: its version, its game type, its rules and its hostages are the next match\'s', () => {
    const { next, fed, map } = back(
      word(2, 'MP2', { gameType: 5, bans: { items: [54], grenades: 6 } }),
      word(3, 'MP5', { variant: 'day', gameType: 3, eqLimit: 1, hostages: [HOSTAGE('mp_fem1', [1, 2, 3])] }));
    expect(next).toMatchObject({ id: 3, map: 'MP5', variant: 'day', gameType: 3, eqLimit: 1, ghost: false, phase: 'waiting' });
    expect(next.hostages?.map((h) => h.character)).toEqual(['mp_fem1']);
    expect(next.bans).toBeUndefined();
    expect([fed, map]).toEqual([['welcomed 3'], 'MP5']);
  });

  it('the same map in its other version: that version', () => {
    expect(back(word(2, 'MP5'), word(2, 'MP5', { variant: 'day' })).next.variant).toBe('day');
    expect(back(word(2, 'MP5', { variant: 'day' }), word(2, 'MP5')).next.variant).toBeUndefined();
  });

  it('the same room, the player lost and back in the middle of the match: the lobby\'s own welcome stands, nothing told', () => {
    const { next, fed } = back(
      word(2, 'MP2', { hostages: [HOSTAGE('mp_fem1', [1, 2, 3])] }),
      word(2, 'MP2', { phase: 'round', round: 3, resumed: true, epoch: 3, env: { revision: 9, epoch: 3, states: [] }, hostages: [HOSTAGE('mp_fem1', [40, 2, 60], { ai: 1 })] }));
    expect(next.hostages?.map((h) => h.at)).toEqual([[1, 2, 3]]);
    expect(next.epoch).toBe(0);
    expect(fed).toEqual([]);
  });

  it('the same room, another seat number: the lobby is told it', () => {
    expect(back(word(2, 'MP2'), word(6, 'MP2', { phase: 'round', round: 3 })).fed).toEqual(['welcomed 6']);
  });
});
