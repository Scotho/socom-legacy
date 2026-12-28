import { describe, expect, it } from 'vitest';
import {
  AUTOPLAY_CLEAR_PLAYER_FILTER, AUTOPLAY_CLEAR_ROOM_FILTER, CHAT_POLL_MS_ADAPTATION, GAME_LIST_QUERY, LOBBY_WORLD_FILTER, MEDIUS_LOBBY_NAME_VAR, ROOM_PLAYER_LIST_VAR,
  UiCommandHost, UiVarManager, VALVE_TYPE, ValveStore, lobbySessionStart, type ZAnimUiCommand,
} from '@s2u/ui';
import { ChatService } from '../../central/src/chat';
import {
  BRIEFING_ROOM_SESSION_LOST, chatLinesOf, connectBriefingRoom, fetchBriefingRoomService, gameListOf, roomPlayerListOf, sessionBriefingRoom, type BriefingRoomTransport,
} from '../src/briefingRoomHost';

/**
 * ONL-12's page half (web research 162 §4): the briefing room's four requests -- `/lobby/join-channel`,
 * `/lobby/set-filter`, `/lobby/leave-channel`, `/lobby/game-list` (SVC-06, research 154 §1) -- at the page's own origin
 * with the session's ticket as the bearer; a 401 is the session lost, handed to the lobby client; any other refusal a
 * request never answered; no ticket, no request.
 */
type Call = { url: string; init: RequestInit };
const fetching = (status: number, body: unknown, calls: Call[] = []) =>
  (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
const stats = '44'.padEnd(512, '0');
const entry = (gameName: string, o: Record<string, unknown> = {}) => ({
  status: 0, mediusWorldId: 7, playerCount: 1, minPlayers: 2, maxPlayers: 24, gameLevel: 51, playerSkillLevel: 0, rulesSet: 0, genericField1: 1,
  genericField2: 65000, genericField3: 0, securityLevel: 0, worldStatus: 1, gameHostType: 0, gameName, gameStats: stats, endOfList: true, ...o,
});

describe('fetchBriefingRoomService', () => {
  it('posts each request as JSON to its path with the bearer, no credentials, not cached', async () => {
    const calls: Call[] = [];
    const t = fetchBriefingRoomService('https://socom.example', fetching(200, { status: 0, mediusWorldId: 1, filterId: 10 }, calls));
    expect(await t.joinChannel({ mediusWorldId: 1, lobbyChannelPassword: '' }, 'T1')).toEqual({ status: 0, mediusWorldId: 1 });
    expect(await t.setGameListFilter({ ...LOBBY_WORLD_FILTER }, 'T1')).toEqual({ status: 0, filterId: 10 });
    expect(await t.leaveChannel('T1')).toEqual({ status: 0 });
    expect(calls.map((c) => [c.url, c.init.method, String(c.init.body), (c.init.headers as Record<string, string>)['authorization'], c.init.credentials, c.init.cache])).toEqual([
      ['https://socom.example/lobby/join-channel', 'POST', '{"mediusWorldId":1,"lobbyChannelPassword":""}', 'Bearer T1', 'omit', 'no-store'],
      ['https://socom.example/lobby/set-filter', 'POST', '{"filterField":10,"comparisonOperator":0,"baselineValue":0}', 'Bearer T1', 'omit', 'no-store'],
      ['https://socom.example/lobby/leave-channel', 'POST', '{}', 'Bearer T1', 'omit', 'no-store'],
    ]);
  });

  it('ONL-15: AUTOPLAY\'s ClearGameListFilter0 to /lobby/clear-filter with the bearer; the session\'s service carries it', async () => {
    const calls: Call[] = [];
    const t = fetchBriefingRoomService('https://socom.example', fetching(200, { status: 0 }, calls));
    expect(await t.clearGameListFilter!({ ...AUTOPLAY_CLEAR_ROOM_FILTER }, 'T1')).toEqual({ status: 0 });
    expect(await sessionBriefingRoom(t, () => 'T2', () => {}).clearGameListFilter({ ...AUTOPLAY_CLEAR_PLAYER_FILTER })).toEqual({ status: 0 });
    expect(calls.map((c) => [c.url, String(c.init.body), (c.init.headers as Record<string, string>)['authorization']])).toEqual([
      ['https://socom.example/lobby/clear-filter', '{"filterId":10}', 'Bearer T1'],
      ['https://socom.example/lobby/clear-filter', '{"filterId":1}', 'Bearer T2'],
    ]);
  });

  it('ONL-15: the mount\'s AUTOPLAY (connectBriefingRoom\'s autoplay.start) sends clear-filter 10 first, with the session\'s bearer', async () => {
    const calls: Call[] = [];
    const m = connectBriefingRoom(new UiCommandHost({}), {
      uiVars: new UiVarManager(), valves: () => new ValveStore(), lobby: null, rooms: () => [], inputString: () => null, event: () => {},
      service: fetchBriefingRoomService('https://socom.example', fetching(200, { status: 0, filterId: 1 }, calls)), ticket: () => 'T3', sessionLost: () => {},
    });
    m.autoplay.start();
    for (let i = 0; i < 20 && calls.length < 2; i++) await new Promise((r) => setTimeout(r, 0));
    expect(calls.slice(0, 2).map((c) => [c.url, String(c.init.body), (c.init.headers as Record<string, string>)['authorization']])).toEqual([
      ['https://socom.example/lobby/clear-filter', '{"filterId":10}', 'Bearer T3'],
      ['https://socom.example/lobby/set-filter', '{"filterField":1,"comparisonOperator":3,"baselineValue":1}', 'Bearer T3'],
    ]);
  });

  it('CLAN-ID-WIRE: the mount\'s AUTOPLAY reads the client\'s clan id -- a clan game of clan 12 is a candidate for a member of 12 only (FUN_002e9940 against DAT_0044f59c)', async () => {
    const pick = async (clanId: number | undefined, genericField3: number): Promise<string[]> => {
      const found: string[] = [];
      const answer = (async (url: string) => new Response(JSON.stringify(url.endsWith('/lobby/game-list')
        ? { entries: [entry('clan12$~Alpha', { genericField3: genericField3 | 0, endOfList: true })] } : { status: 0, filterId: 1 }), { status: 200 })) as unknown as typeof fetch;
      const valves = new ValveStore();                                           // one registry: the launch's seed and the filters AUTOPLAY reads
      for (const [n, v] of [['GameSpeedFilter', 65000], ['FF_FILTER', 2]] as const) valves.set(n, v, VALVE_TYPE.PERM);   // the list's filters open to the game
      const m = connectBriefingRoom(new UiCommandHost({}), {
        uiVars: new UiVarManager(), valves: () => valves, lobby: null, rooms: () => [], inputString: () => null, event: () => {},
        service: fetchBriefingRoomService('https://socom.example', answer), ticket: () => 'T4', sessionLost: () => {}, found: (g) => { found.push(g.gameName); },
        ...(clanId === undefined ? {} : { clanId: () => clanId }),
      });
      m.autoplay.start();
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      return found;
    };
    expect(await pick(undefined, 0)).toEqual(['clan12$~Alpha']);                 // an open game: the chain admits it
    expect(await pick(12, 0xc000000c)).toEqual(['clan12$~Alpha']);              // the member's own clan game
    expect(await pick(13, 0xc000000c)).toEqual([]);                             // another clan's
    expect(await pick(-1, 0xc000000c)).toEqual([]);                             // in no clan
    expect(await pick(undefined, 0xc000000c)).toEqual([]);                      // no clan reader: as in no clan
  });

  it('the game list: { pageId: 1, pageSize: 256 }, its entries checked field by field', async () => {
    const calls: Call[] = [];
    const r = await fetchBriefingRoomService('http://own', fetching(200, { entries: [entry('test$~Channel 1')] }, calls)).gameList({ ...GAME_LIST_QUERY }, 'T1');
    expect(r).toEqual([entry('test$~Channel 1')]);
    expect(String(calls[0]!.init.body)).toBe('{"pageId":1,"pageSize":256}');
    expect(() => gameListOf({ entries: [entry('x', { gameStats: 7 })] })).toThrow();
    expect(() => gameListOf({ entries: [entry('x', { playerCount: '1' })] })).toThrow();
    expect(() => gameListOf({})).toThrow();
  });

  // B138 (dot's review 1; central's CPU_SEAT_REPLACEABLE_ADAPTATION): the CPU seats a joining player may take reach the
  // page's join checks (`playerJoinFull`); sent only when above 0, kept only as a positive integer, never a throw.
  it('B138: the game list keeps `replaceable` as a positive integer and drops any other value', () => {
    expect(gameListOf({ entries: [entry('x', { playerCount: 16, replaceable: 15 })] })[0]).toMatchObject({ playerCount: 16, replaceable: 15 });
    for (const bad of [0, -1, 1.5, '15', null, true]) expect(gameListOf({ entries: [entry('x', { replaceable: bad })] })[0], String(bad)).not.toHaveProperty('replaceable');
    expect(gameListOf({ entries: [entry('x')] })[0]).not.toHaveProperty('replaceable');
  });

  it('keeps community only when the payload says the host is community', () => {
    expect(gameListOf({ entries: [entry('Night', { community: true })] })[0]).toMatchObject({ community: true, gameName: 'Night' });
    expect(gameListOf({ entries: [entry('Day')] })[0]).not.toHaveProperty('community');
    expect(gameListOf({ entries: [entry('Day', { community: false })] })[0]).not.toHaveProperty('community');
  });

  it('LOBBY-ROUND-SCORE: keeps a launched game\'s `round` (an integer from 1); drops anything else, and any `nextMap`', () => {
    const live = gameListOf({ entries: [entry('Live', { round: 5, nextMap: 'Crossroads' })] })[0]!;
    expect(live).toMatchObject({ gameName: 'Live', round: 5 });
    expect(live).not.toHaveProperty('nextMap');
    expect(gameListOf({ entries: [entry('Day')] })[0]).not.toHaveProperty('round');
    for (const bad of [0, -1, 1.5, '5', null, true]) {
      expect(gameListOf({ entries: [entry('Live', { round: bad })] })[0], String(bad)).not.toHaveProperty('round');
    }
  });

  it('GAME-DETAILS-POPUP: keeps `maps` (1-32 short names) and `mapAt` (a position in them); drops anything else', () => {
    const maps = ['Frostfire', 'Vigilance', 'Desert Glory (Night)'];
    expect(gameListOf({ entries: [entry('Live', { maps, mapAt: 2 })] })[0]).toMatchObject({ maps, mapAt: 2 });
    const lobby = gameListOf({ entries: [entry('Lobby', { maps })] })[0]!;
    expect(lobby.maps).toEqual(maps);
    expect(lobby).not.toHaveProperty('mapAt');
    for (const bad of [[], 'Frostfire', [7], ['Two\nLines'], [''], ['x'.repeat(65)], Array.from({ length: 33 }, () => 'Frostfire'), null]) {
      const e = gameListOf({ entries: [entry('Live', { maps: bad, mapAt: 0 })] })[0]!;
      expect(e, JSON.stringify(bad)).not.toHaveProperty('maps');
      expect(e, JSON.stringify(bad)).not.toHaveProperty('mapAt');   // a position needs the list it is in
    }
    for (const bad of [-1, 3, 1.5, '1', null]) {
      expect(gameListOf({ entries: [entry('Live', { maps, mapAt: bad })] })[0], String(bad)).not.toHaveProperty('mapAt');
    }
  });

  it('ROOM-BANS: keeps `bans` as the room reads them (bannable ids, a limit of 9, 6 or 3); none set or anything else, no key', () => {
    expect(gameListOf({ entries: [entry('Custom', { bans: { items: [64, 60], grenades: 6 } })] })[0]!.bans).toEqual({ items: [60, 64], grenades: 6 });
    expect(gameListOf({ entries: [entry('Limit', { bans: { items: [], grenades: 3 } })] })[0]!.bans).toEqual({ items: [], grenades: 3 });
    for (const bad of [{ items: [], grenades: 9 }, { items: [60], grenades: 5 }, { items: ['60'], grenades: 9 }, { items: 60, grenades: 9 }, 'M14', null]) {
      expect(gameListOf({ entries: [entry('Live', { bans: bad })] })[0], JSON.stringify(bad)).not.toHaveProperty('bans');
    }
  });

  it('a 401 is the session lost; 403, 404, 429, 5xx and another shape are a request never answered', async () => {
    expect(await fetchBriefingRoomService('http://x', fetching(401, {})).joinChannel({ mediusWorldId: 1, lobbyChannelPassword: '' }, 'T')).toBe(BRIEFING_ROOM_SESSION_LOST);
    expect(await fetchBriefingRoomService('http://x', fetching(401, {})).gameList({ ...GAME_LIST_QUERY }, 'T')).toBe(BRIEFING_ROOM_SESSION_LOST);
    for (const status of [403, 404, 429, 500]) await expect(fetchBriefingRoomService('http://x', fetching(status, {})).joinChannel({ mediusWorldId: 1, lobbyChannelPassword: '' }, 'T'), String(status)).rejects.toThrow();
    await expect(fetchBriefingRoomService('http://x', fetching(200, { status: 'ok' })).joinChannel({ mediusWorldId: 1, lobbyChannelPassword: '' }, 'T')).rejects.toThrow();
  });
});

describe('SVC-15: the room\'s PLAYER LIST over /lobby/room-player-list (GetLobbyPlayerNames_ExtraInfo, Lobby 0xdc -> 0xdd)', () => {
  const STATE = { connectStatus: 2, lobbyWorldId: 1, gameWorldId: -1, lobbyName: 'Alpha', gameName: '' };
  const player = (accountId: number, accountName: string, endOfList: boolean) => ({ status: 0, accountId, accountName, onlineState: STATE, endOfList });

  it('posts { mediusWorldId } with the bearer, no credentials, not cached; the rows checked field by field', async () => {
    const calls: Call[] = [];
    const t = fetchBriefingRoomService('https://socom.example', fetching(200, { entries: [player(41, 'Kilo', false), player(42, 'Lima', true)] }, calls));
    expect(await t.roomPlayerList!({ mediusWorldId: 1 }, 'T1')).toEqual([player(41, 'Kilo', false), player(42, 'Lima', true)]);
    expect(calls.map((c) => [c.url, c.init.method, String(c.init.body), (c.init.headers as Record<string, string>)['authorization'], c.init.credentials, c.init.cache])).toEqual([
      ['https://socom.example/lobby/room-player-list', 'POST', '{"mediusWorldId":1}', 'Bearer T1', 'omit', 'no-store'],
    ]);
    expect(() => roomPlayerListOf({ entries: [{ ...player(1, 'a', true), accountId: '1' }] })).toThrow();
    expect(() => roomPlayerListOf({ entries: [{ ...player(1, 'a', true), onlineState: { ...STATE, gameName: 3 } }] })).toThrow();
    expect(() => roomPlayerListOf({ entries: [{ ...player(1, 'a', true), endOfList: 1 }] })).toThrow();
    expect(() => roomPlayerListOf({ rows: [] })).toThrow();
  });

  it('a 401 is the session lost, handed to sessionLost; another refusal a request never answered', async () => {
    expect(await fetchBriefingRoomService('http://x', fetching(401, {})).roomPlayerList!({ mediusWorldId: 1 }, 'T')).toBe(BRIEFING_ROOM_SESSION_LOST);
    await expect(fetchBriefingRoomService('http://x', fetching(500, {})).roomPlayerList!({ mediusWorldId: 1 }, 'T')).rejects.toThrow();
    const lost: string[] = [];
    const s = sessionBriefingRoom(fetchBriefingRoomService('http://own', fetching(401, {})), () => 'T7', (t) => { lost.push(t); });
    await expect(s.roomPlayerList!({ mediusWorldId: 1 })).rejects.toThrow();
    expect(lost).toEqual(['T7']);
  });

  it('the mount: RefreshRoomPlayerList in the room asks the list with the session\'s bearer and draws ROOMPLAYERLISTVAR', async () => {
    const calls: Call[] = [];
    const uiVars = new UiVarManager();
    lobbySessionStart(uiVars);
    const host = new UiCommandHost({});
    const room = { status: 0, mediusWorldId: 1, playerCount: 1, maxPlayers: 64, securityLevel: 0, genericField1: 0, lobbyName: 'Alpha', endOfList: true };
    const m = connectBriefingRoom(host, {
      uiVars, valves: () => new ValveStore(), lobby: { up: true, state: () => 11, queueState: () => {}, setHandler: () => {} }, rooms: () => [room],
      inputString: () => null, event: () => {}, ticket: () => 'T4', sessionLost: () => {}, now: () => 0,
      service: fetchBriefingRoomService('https://socom.example', fetching(200, { entries: [player(41, 'Kilo', true)] }, calls)),
    });
    const cmd = (fn: string, arg: string): ZAnimUiCommand => ({ anim: 'refresh_gamelist', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn, arg, loc: 0, bytes: new Uint8Array(0x10) });
    expect(host.dispatch(cmd('JoinMPRoom', 'Alpha'))).toMatchObject({ kind: 'table', answer: true });   // the room's world id kept (DAT_0066a538)
    expect(host.dispatch(cmd('RefreshRoomPlayerList', 'NA'))).toMatchObject({ kind: 'table', answer: true });
    for (let i = 0; i < 10 && calls.length < 1; i++) await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.map((c) => [c.url, String(c.init.body), (c.init.headers as Record<string, string>)['authorization']])).toEqual([
      ['https://socom.example/lobby/room-player-list', '{"mediusWorldId":1}', 'Bearer T4'],
    ]);
    const v = uiVars.find(ROOM_PLAYER_LIST_VAR)!.value;
    expect(v.type === 'array' ? v.value.length : -1).toBe(1);
  });
});

describe('NET-DRAIN: a refusal that carries its status (the drain\'s 503) is passed on, not taken as never answered', () => {
  it('join-channel answered 503 { status: -966 } resolves the status (the room\'s join failure shown at once); a 5xx with no status still rejects', async () => {
    const q = { mediusWorldId: 1, lobbyChannelPassword: '' };
    expect(await fetchBriefingRoomService('http://x', fetching(503, { status: -966 })).joinChannel(q, 'T')).toEqual({ status: -966, mediusWorldId: 0 });
    expect(await sessionBriefingRoom(fetchBriefingRoomService('http://x', fetching(503, { status: -966 })), () => 'T', () => undefined).joinChannel(q)).toEqual({ status: -966, mediusWorldId: 0 });
    await expect(fetchBriefingRoomService('http://x', fetching(500, {})).joinChannel(q, 'T')).rejects.toThrow();
    await expect(fetchBriefingRoomService('http://x', fetching(503, { status: 'no' })).joinChannel(q, 'T')).rejects.toThrow();
    const notJson = (async () => new Response('<html>busy</html>', { status: 502 })) as unknown as typeof fetch;
    await expect(fetchBriefingRoomService('http://x', notJson).joinChannel(q, 'T')).rejects.toThrow();
  });
});

describe('sessionBriefingRoom (the client\'s service over the transport)', () => {
  it('the session\'s ticket read at each request; a 401 hands that ticket to sessionLost and rejects', async () => {
    const lost: string[] = [];
    let ticket: string | null = 'T1';
    const s = sessionBriefingRoom(fetchBriefingRoomService('http://own', fetching(401, {})), () => ticket, (t) => { lost.push(t); });
    await expect(s.joinChannel({ mediusWorldId: 1, lobbyChannelPassword: '' })).rejects.toThrow();
    ticket = 'T2';
    await expect(s.leaveChannel()).rejects.toThrow();
    expect(lost).toEqual(['T1', 'T2']);
  });

  it('no ticket: no request is sent, the promise rejects (a request never answered)', async () => {
    const calls: Call[] = [];
    const s = sessionBriefingRoom(fetchBriefingRoomService('http://own', fetching(200, { status: 0, mediusWorldId: 1 }, calls)), () => null, () => {});
    await expect(s.joinChannel({ mediusWorldId: 1, lobbyChannelPassword: '' })).rejects.toThrow();
    await expect(s.gameList({ ...GAME_LIST_QUERY })).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

// ---- ONL-23 (web research 266 §1): the lobby server's chat over SVC-18's three paths ----

describe('ONL-23: the chat\'s three requests (fetchBriefingRoomService)', () => {
  it('/lobby/find-player { name } and its reply checked; /lobby/chat answered 204 with no body; /lobby/chat-lines { lines } checked line by line', async () => {
    const calls: Call[] = [];
    const answers: [number, string | null][] = [
      [200, JSON.stringify({ status: 0, accountId: 42, accountName: 'bob' })], [204, null],
      [200, JSON.stringify({ lines: [{ originatorAccountId: 7, originatorAccountName: 'bob', messageType: 0, message: 'hi' }] })],
    ];
    const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); const [status, body] = answers.shift()!; return new Response(body, { status }); }) as unknown as typeof fetch;
    const t = fetchBriefingRoomService('https://socom.example', f);
    expect(await t.findPlayer!({ name: 'bob' }, 'T1')).toEqual({ status: 0, accountId: 42, accountName: 'bob' });
    expect(await t.chat!({ messageType: 0, targetId: -1, message: 'hi' }, 'T1')).toBeUndefined();
    expect(await t.chatLines!('T1')).toEqual([{ originatorAccountId: 7, originatorAccountName: 'bob', messageType: 0, message: 'hi' }]);
    expect(calls.map((c) => [c.url, String(c.init.body), (c.init.headers as Record<string, string>)['authorization']])).toEqual([
      ['https://socom.example/lobby/find-player', '{"name":"bob"}', 'Bearer T1'],
      ['https://socom.example/lobby/chat', '{"messageType":0,"targetId":-1,"message":"hi"}', 'Bearer T1'],
      ['https://socom.example/lobby/chat-lines', '{}', 'Bearer T1'],
    ]);
    expect(() => chatLinesOf({ lines: [{ originatorAccountId: 7, originatorAccountName: 'bob', messageType: '0', message: 'hi' }] })).toThrow();
    expect(() => chatLinesOf({})).toThrow();
    expect(await fetchBriefingRoomService('http://x', fetching(401, {})).chatLines!('T')).toBe(BRIEFING_ROOM_SESSION_LOST);
  });
});

const ALPHA = { status: 0, mediusWorldId: 1, playerCount: 3, maxPlayers: 64, securityLevel: 0, genericField1: 0, lobbyName: 'Alpha', endOfList: true };

/** A page's briefing room mounted over a transport, its lobby logged in and standing in state 11, its room Alpha. */
function page(transport: BriefingRoomTransport, name: string) {
  const uiVars = new UiVarManager();
  lobbySessionStart(uiVars);
  uiVars.set(uiVars.add(MEDIUS_LOBBY_NAME_VAR, null, 2), { type: 'string', value: 'Alpha' });
  const host = new UiCommandHost({});
  let now = 0;
  const lobby = { up: true, state: () => 11, queueState: () => {}, setHandler: () => {}, account: () => name };
  const m = connectBriefingRoom(host, {
    uiVars, valves: () => new ValveStore(), lobby, rooms: () => [ALPHA], inputString: () => null, event: () => {},
    service: transport, ticket: () => `T-${name}`, sessionLost: () => {}, now: () => now,
  });
  /** The disc's `send_chat`: CHATMESSAGE typed, `SendMediusChat(CHATMESSAGE)` with MsgPlayer_Recipient at +0x10. */
  const say = (text: string): void => {
    uiVars.set(uiVars.add('CHATMESSAGE', null, 2), { type: 'string', value: text });
    const bytes = new Uint8Array(0x30);
    for (let i = 0; i < 'MsgPlayer_Recipient'.length; i++) bytes[0x10 + i] = 'MsgPlayer_Recipient'.charCodeAt(i);
    host.dispatch({ anim: 'send_chat', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'SendMediusChat', arg: 'CHATMESSAGE', loc: 0, bytes });
  };
  const poll = async (): Promise<void> => { now += CHAT_POLL_MS_ADAPTATION; m.frame(); for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
  const panel = (): string[] => { const v = uiVars.find('MEDIUS_CHAT_RECV_VAR')?.value; return v?.type === 'array' ? v.value.map((e) => (e.type === 'string' ? e.value : '')) : []; };
  return { m, say, poll, panel };
}

describe('ONL-23: the mount\'s chat (connectBriefingRoom\'s chat and frame)', () => {
  it('frame() polls /lobby/chat-lines with the bearer once a CHAT_POLL_MS_ADAPTATION; the lines drawn on MEDIUS_CHAT_RECV_VAR', async () => {
    const calls: Call[] = [];
    const p = page(fetchBriefingRoomService('https://socom.example', fetching(200, { lines: [{ originatorAccountId: 7, originatorAccountName: 'bob', messageType: 0, message: 'hi' }] }, calls)), 'me');
    await p.poll();
    expect(calls.map((c) => [c.url, (c.init.headers as Record<string, string>)['authorization']])).toEqual([['https://socom.example/lobby/chat-lines', 'Bearer T-me']]);
    expect(p.panel()).toEqual(['#C\x80\x80\x80bob: hi']);
    p.m.frame();
    expect(calls).toHaveLength(1);                                                  // not before the period
  });

  it('the ignore filter\'s effect, from what the server sends (SVC-18\'s ChatService with SVC-17\'s receives rule): the ignorer\'s panel lacks the line, a third\'s shows it', async () => {
    const players = [{ accountId: 1, name: 'pest' }, { accountId: 2, name: 'ignorer' }, { accountId: 3, name: 'third' }];
    const ignored = new Map<number, number[]>([[2, [1]]]);
    const svc = new ChatService({
      roomMembers: () => players.map((p) => p.accountId), roomOf: () => 1, gameOf: () => null,
      accountByName: (n) => players.find((p) => p.name.toLowerCase() === n.toLowerCase()) ?? null,
    }, { receives: (from, to) => !(ignored.get(to) ?? []).includes(from), muted: () => false });   // IgnoreService.receives' rule (ignore.ts)
    const over = (who: { accountId: number; name: string }): BriefingRoomTransport => ({
      joinChannel: () => new Promise(() => {}), setGameListFilter: () => new Promise(() => {}), leaveChannel: () => new Promise(() => {}), gameList: () => new Promise(() => {}),
      findPlayer: (q) => Promise.resolve(svc.findPlayer(q.name)),
      chat: (q) => { svc.send(who, q); return Promise.resolve(); },
      chatLines: () => Promise.resolve(svc.lines(who.accountId)),
    });
    const [pest, ignorer, third] = players.map((who) => page(over(who), who.name));
    pest!.say('buy gold');
    await ignorer!.poll(); await third!.poll();
    expect([ignorer!.panel(), third!.panel()]).toEqual([[], ['#C\x80\x80\x80pest: buy gold']]);
    expect(pest!.panel()).toEqual(['#C\x80\x80\x80 pest: buy gold']);           // its own, drawn at the send
    third!.say('hello all');
    await ignorer!.poll(); await pest!.poll();
    expect([ignorer!.panel(), pest!.panel().at(-1)]).toEqual([['#C\x80\x80\x80third: hello all'], '#C\x80\x80\x80third: hello all']);   // one way: the pest still hears
  });
});
