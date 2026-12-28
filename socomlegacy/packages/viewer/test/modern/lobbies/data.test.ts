import { MAP_TABLE, mapLabel } from '@s2u/archive/mapNames';
import { ownerRespawnMap } from '@s2u/archive/respawnMaps';
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import * as ui from '@s2u/ui';
import type { MissionRecord } from '@s2u/ui';
import { accountServiceBase } from '../../../src/connectHost';
import { FORGE_LOBBY_PARAM, lobbyIdOf } from '../../../src/forge/lobbyClient';
import { discAssetsOf } from '../../../src/modern/discAssets';
import { FORGE_SEGMENT, isForgeAddress } from '../../../src/pageEntry';
import { devMode, devSwitches } from '../../../src/source';
import { channelListOf } from '../../../src/worldOfSocomHost';
import { gameListOf } from '../../../src/briefingRoomHost';
import {
  CUSTOM_MATCHES_PATH, LobbyLoadError, MU_CUSTOM_MATCHES_OPTIONAL_ADAPTATION, MU_LOBBY_WORLD_ACTIVE, customMatchAddress, customMatchMap, customMatchesOf,
  fetchCustomMatchSource, fetchLobbySource, gameMapName, lobbyGameDetails, lobbyViewOf, membersOf, publicRoomsOf,
} from '../../../src/modern/lobbies/data';
import { BASE, NO_GAMES, NO_ROOMS, PUBLIC_ROOMS, TICKET, XSS_NAME, fakeFetch, game, lobbyFixture, room, signedInRoutes, type Answer } from './fixtures';

/**
 * MU-3's data (`src/modern/lobbies/data.ts`): the three routes read through the original page's own clients
 * (`fetchRoomListService`, `fetchBriefingRoomService`) and the modern members route, merged by world id.
 */
describe('the lobby view from the routes', () => {
  it('rooms in the original list\'s order and filter, with counts, the lock and the members\' names', () => {
    const f = lobbyFixture();
    const v = lobbyViewOf(channelListOf(f.channels), gameListOf(f.games), membersOf(f.members));
    // FUN_002e3f80's order (GF1's high half, the name's length, the name); "Medius..." not drawn (FUN_002e3cc0).
    expect(v.rooms.map((r) => r.name)).toEqual(['Veterans', 'Channel 1', 'Channel 2']);
    const ch1 = v.rooms.find((r) => r.id === 100)!;
    expect(ch1).toMatchObject({ players: 2, max: 64, locked: false, private: false, names: ['Alpha', XSS_NAME], ranks: [1, 2, 3, 4] });
    const vets = v.rooms.find((r) => r.id === 102)!;
    expect(vets).toMatchObject({ players: 1, locked: true, private: true, names: [] });
    expect(v.names).toBe(true);
  });
  it('games with the original row\'s columns: the name cut at "$~", IN/MAX, SPEC, PING, PASS, CLAN, the map', () => {
    const f = lobbyFixture();
    const v = lobbyViewOf(channelListOf(f.channels), gameListOf(f.games), membersOf(f.members));
    const g = v.games.find((x) => x.id === 500)!;
    expect(g).toMatchObject({ name: 'test', room: 100, inPlayers: 2, maxIn: 12, spectators: 0, maxSpectators: 4, ping: 2, locked: false, clan: false, map: 'MP2', names: ['Alpha', XSS_NAME] });
    const s = v.games.find((x) => x.id === 501)!;
    expect(s).toMatchObject({ locked: true, private: true, names: [], inPlayers: 1 });
  });
  it('the order is the roomOrder of @s2u/ui (FUN_002e3f80), not a copy', () => {
    const { roomOrder, caseless } = ui as unknown as Record<string, unknown>;
    expect(typeof roomOrder).toBe('function');
    expect(typeof caseless).toBe('function');
    const f = lobbyFixture();
    const sorted = [...channelListOf(f.channels)].sort(roomOrder as (a: unknown, b: unknown) => number).map((e) => e.lobbyName).filter((n) => !n.startsWith('Medius'));
    expect(lobbyViewOf(channelListOf(f.channels), [], null).rooms.map((r) => r.name)).toEqual(sorted);
  });
  it('an empty server: no rooms, no games (the NoResult entries are not rows)', () => {
    const v = lobbyViewOf(channelListOf(NO_ROOMS), gameListOf(NO_GAMES), { rooms: [], games: [] });
    expect(v.rooms).toEqual([]);
    expect(v.games).toEqual([]);
  });
  it('without the members route the counts stand and the names are unknown (null), never empty', () => {
    const f = lobbyFixture();
    const v = lobbyViewOf(channelListOf(f.channels), gameListOf(f.games), null);
    expect(v.names).toBe(false);
    expect(v.rooms.every((r) => r.names === null)).toBe(true);
    expect(v.rooms.find((r) => r.id === 100)!.players).toBe(2);
  });
  it('the members answer is checked: a name is text, anything else is refused', () => {
    expect(() => membersOf({ rooms: [{ mediusWorldId: 1, name: 'x', players: [{ name: 3 }] }], games: [] })).toThrow();
    expect(() => membersOf({ rooms: 'no' })).toThrow();
    expect(membersOf({ rooms: [], games: [] })).toEqual({ rooms: [], games: [] });
  });
  it('the public rooms answer: map, rules and counts; another shape is refused', () => {
    expect(publicRoomsOf(PUBLIC_ROOMS)).toEqual(PUBLIC_ROOMS);
    expect(() => publicRoomsOf({ rooms: [] })).toThrow();
    expect(() => publicRoomsOf([{ map: 'MP2' }])).toThrow();
  });
  it('a room with players past its maximum keeps its count (the bar is clamped by the view, not the data)', () => {
    const v = lobbyViewOf([room(1, 'Full', 70, 64)], [], null);
    expect(v.rooms[0]!.players).toBe(70);
  });
});

/**
 * LUI-11 (the launcher submenus plan; a labelled adaptation): the members route adds each game seat side and spectator
 * flag, and a password room count for a caller outside it. Read here; every new field may be absent (an older central).
 */
describe('LUI-11: the seats and the withheld count', () => {
  const answer = {
    rooms: [
      { mediusWorldId: 100, name: 'Channel 1', players: [{ name: 'Alpha' }] },
      { mediusWorldId: 102, name: 'Veterans', private: true, players: [], count: 3 },
    ],
    games: [{
      mediusWorldId: 500, name: 'test$~Channel 1', room: 100,
      players: [{ name: 'Alpha', side: 'seal' }, { name: XSS_NAME, side: 'terrorist' }, { name: 'Bravo', spectator: true }, { name: 'Delta' }],
    }],
  };

  it("a game's seats carry each side and spectator flag; a seat with neither has no side and is no spectator", () => {
    expect(membersOf(answer).games[0]!.seats).toEqual([
      { name: 'Alpha', side: 'seal', spectator: false },
      { name: XSS_NAME, side: 'terrorist', spectator: false },
      { name: 'Bravo', side: null, spectator: true },
      { name: 'Delta', side: null, spectator: false },
    ]);
    expect(membersOf(answer).games[0]!.players).toEqual(['Alpha', XSS_NAME, 'Bravo', 'Delta']);
  });

  it('an older central (names only): every seat reads no side and no spectator, nothing refused', () => {
    const older = membersOf({ rooms: [], games: [{ mediusWorldId: 500, name: 'g', room: 100, players: [{ name: 'Alpha' }] }] });
    expect(older.games[0]!.seats).toEqual([{ name: 'Alpha', side: null, spectator: false }]);
  });

  it("LUI-12 (the review F2): a seat with an empty name is dropped, from the names and the seats alike, never counted", () => {
    const blank = membersOf({ rooms: [{ mediusWorldId: 100, name: 'r', players: [{ name: '' }, { name: 'Alpha' }] }], games: [{ mediusWorldId: 500, name: 'g', room: 100, players: [{ name: '', side: 'seal' }, { name: 'Bravo', side: 'terrorist' }] }] });
    expect(blank.rooms[0]!.players).toEqual(['Alpha']);
    expect(blank.games[0]!.players).toEqual(['Bravo']);
    expect(blank.games[0]!.seats).toEqual([{ name: 'Bravo', side: 'terrorist', spectator: false }]);
  });

  it('an unknown side word or a spectator not true is dropped, never refused', () => {
    const odd = membersOf({ rooms: [], games: [{ mediusWorldId: 500, name: 'g', room: 100, players: [{ name: 'Alpha', side: 'blue', spectator: 'yes' }] }] });
    expect(odd.games[0]!.seats).toEqual([{ name: 'Alpha', side: null, spectator: false }]);
  });

  it("a password room's count is read when it is a whole number; absent or anything else, there is none", () => {
    expect(membersOf(answer).rooms.map((r) => r.count)).toEqual([undefined, 3]);
    for (const count of [-1, 1.5, '3', null]) {
      const r = membersOf({ rooms: [{ mediusWorldId: 102, name: 'Veterans', private: true, players: [], count }], games: [] }).rooms[0]!;
      expect(r, JSON.stringify(count)).not.toHaveProperty('count');
    }
  });

  it('the view: a game carries its seats, a withheld room its count; an older central leaves both absent', () => {
    const f = lobbyFixture();
    const v = lobbyViewOf(channelListOf(f.channels), gameListOf(f.games), membersOf(answer));
    expect(v.games.find((g) => g.id === 500)!.seats).toEqual(membersOf(answer).games[0]!.seats);
    expect(v.rooms.find((r) => r.id === 102)).toMatchObject({ private: true, names: [], withheld: 3 });
    expect(v.rooms.find((r) => r.id === 100)).not.toHaveProperty('withheld');
    const old = lobbyViewOf(channelListOf(f.channels), gameListOf(f.games), membersOf(f.members));
    expect(old.rooms.find((r) => r.id === 102)).not.toHaveProperty('withheld');
    expect(old.games.find((g) => g.id === 500)!.seats!.every((s) => s.side === null && !s.spectator)).toBe(true);
    // Without the members route there are no seats, as there are no names.
    expect(lobbyViewOf(channelListOf(f.channels), gameListOf(f.games), null).games.find((g) => g.id === 500)).not.toHaveProperty('seats');
  });
});

describe('the lobby source over fetch', () => {
  it('signed in: the two lists posted and the members read, each with the ticket as the bearer', async () => {
    const f = fakeFetch(signedInRoutes());
    const v = await fetchLobbySource(BASE, f.fetch).lobby(TICKET, new AbortController().signal);
    expect(v.rooms).toHaveLength(3);
    const byPath = Object.fromEntries(f.calls.map((c) => [c.url.slice(BASE.length), c]));
    expect(byPath['/lobby/channel-list']).toMatchObject({ method: 'POST', auth: `Bearer ${TICKET}` });
    expect(byPath['/lobby/game-list']).toMatchObject({ method: 'POST', auth: `Bearer ${TICKET}` });
    expect(byPath['/modern/lobby-members']).toMatchObject({ method: 'POST', auth: `Bearer ${TICKET}`, type: 'application/json', body: '{}' });
  });
  it('signed out: only the anonymous /rooms, no bearer', async () => {
    const f = fakeFetch(signedInRoutes());
    expect(await fetchLobbySource(BASE, f.fetch).publicRooms(new AbortController().signal)).toEqual(PUBLIC_ROOMS);
    expect(f.calls).toEqual([{ url: `${BASE}/rooms`, method: 'GET', auth: null }]);
  });
  it('no answer is "unreachable"; a 401 is "session-lost"; another refusal is "refused"', async () => {
    const kind = async (routes: Parameters<typeof fakeFetch>[0]): Promise<string> => {
      try { await fetchLobbySource(BASE, fakeFetch(routes).fetch).lobby(TICKET, new AbortController().signal); return 'ok'; }
      catch (e) { return e instanceof LobbyLoadError ? e.kind : 'other'; }
    };
    expect(await kind({ ...signedInRoutes(), '/lobby/channel-list': 'reject' })).toBe('unreachable');
    expect(await kind({ ...signedInRoutes(), '/lobby/game-list': { status: 401 } })).toBe('session-lost');
    expect(await kind({ ...signedInRoutes(), '/modern/lobby-members': { status: 401 } })).toBe('session-lost');
    expect(await kind({ ...signedInRoutes(), '/lobby/channel-list': { status: 500 } })).toBe('refused');
    expect(await kind({ ...signedInRoutes(), '/lobby/channel-list': { body: { nope: 1 } } })).toBe('refused');
  });
  it('the members route refused (not mounted, origin, fault): the lists stand, names unknown', async () => {
    const f = fakeFetch({ ...signedInRoutes(), '/modern/lobby-members': { status: 403 } });
    const v = await fetchLobbySource(BASE, f.fetch).lobby(TICKET, new AbortController().signal);
    expect(v.names).toBe(false);
    expect(v.rooms).toHaveLength(3);
  });
  it('an abort is passed to every request', async () => {
    const f = fakeFetch({ ...signedInRoutes(), '/lobby/channel-list': 'hang' });
    const ac = new AbortController();
    const p = fetchLobbySource(BASE, f.fetch).lobby(TICKET, ac.signal);
    ac.abort();
    await expect(p).rejects.toMatchObject({ kind: 'unreachable' });
  });
});

/**
 * CX-LOBBIES: the data cases of the retired section's tests, kept beside the module they read (`data.ts` stays: the
 * console's rooms and Custom matches adapters, Home and the Server view read it). From `custom.test.ts` (FG-46, FG-48a),
 * `details.test.ts` (MU-13d) and `kinds.test.ts` (MU2-5), unchanged.
 */
describe('GAME DETAILS\' data (MU-13d)', () => {
  const MISSIONS_D: MissionRecord[] = [{ number: 2, name: 'Map <b>B</b>', type: 5, multiplayer: true }, { number: 72, name: 'Map C', type: 1, multiplayer: true }];
  it('decodes as the original\'s reader does: the same function, the record the list carries', () => {
    const f = lobbyFixture();
    f.channels = { entries: [room(100, 'Channel 1', 1)] };
    f.games = { entries: [{ ...game(600, 'set$~Channel 1', 100, 1, { level: 2, list: [72], rounds: 11, minutes: 6, eq: 1, rulesSet: 3 }), endOfList: true }] };
    f.members = { rooms: [{ mediusWorldId: 100, name: 'Channel 1', players: [{ name: 'Alpha' }] }], games: [{ mediusWorldId: 600, name: 'set$~Channel 1', room: 100, players: [{ name: 'Alpha' }] }] };
    const entries = gameListOf(f.games);
    const g = lobbyViewOf(channelListOf(f.channels), entries, membersOf(f.members)).games[0]!;
    expect(lobbyGameDetails(g, null)).toEqual(ui.gameDetails(entries[0]!, null));
    // OT.R282: the same reader given the owner's respawn rule, as the original-style lobby gives it (`briefingRoomHost.ts` `respawnAlso`).
    const respawnAlso = (n: number, type: number, variant?: string): boolean => ownerRespawnMap(`MP${n}`, type, variant);
    expect(lobbyGameDetails(g, MISSIONS_D)).toEqual(ui.gameDetails(entries[0]!, MISSIONS_D, respawnAlso));
    expect(lobbyGameDetails(g, MISSIONS_D)).toMatchObject({ rounds: 11, roundMinutes: 6, friendlyFire: true, respawn: true, equipment: 1, mission: { typeWord: 'SUPPRESSION' } });
    // OT.R282: with respawn on (`rulesSet` 3) every map of the list plays SUPPRESSION; *was* MEDLEY, map 72 keeping its own type.
    // The same list with respawn off (1) is a medley still.
    f.games = { entries: [{ ...game(600, 'set$~Channel 1', 100, 1, { level: 2, list: [72], rounds: 11, minutes: 6, eq: 1, rulesSet: 1 }), endOfList: true }] };
    const classic = lobbyViewOf(channelListOf(f.channels), gameListOf(f.games), membersOf(f.members)).games[0]!;
    expect(lobbyGameDetails(classic, MISSIONS_D)).toMatchObject({ respawn: false, mission: { typeWord: 'MEDLEY' } });
  });

  it('the disc\'s mission table through the image\'s readers (`readMissions`), read once', async () => {
    const missions = vi.fn(async () => MISSIONS_D);
    const assets = discAssetsOf({ read: async () => new Uint8Array(0) } as never, { valves: async () => [], itemNames: async () => new Map(), missions });
    expect(await assets.readMissions!()).toEqual(MISSIONS_D);
    await assets.readMissions!();
    expect(missions).toHaveBeenCalledTimes(1);
  });
});

describe('a round in progress (MU2-5)', () => {
  it('the data: WorldActive (2) is a round in progress, Staging (1) a game lobby', () => {
    expect(MU_LOBBY_WORLD_ACTIVE).toBe(2);
    const v = lobbyViewOf([room(100, 'Channel 1', 2)], [game(500, 'staging', 100, 2), game(502, 'underway', 100, 8, { worldStatus: 2 })], null);
    expect(v.games.map((g) => [g.id, g.inProgress])).toEqual([[500, false], [502, true]]);
  });
});

/** A lobby as the server lists it (`forgeLobby.ts` `ForgeLobbySummary`). */
const forgeLobby = (id: string, name: string, base: string, players: number, max: number, o: { inMatch?: boolean; listed?: boolean; locked?: boolean } = {}) => ({
  id, name, base, players, max, settings: { players: max, rounds: 3, roundSeconds: 300, friendlyFire: false }, created: 1,
  listed: o.listed ?? true, inMatch: o.inMatch ?? false, ...(o.locked !== undefined ? { locked: o.locked } : {}),
});
const LISTED = { lobbies: [forgeLobby('L1', 'Crate maze', 'MP72', 3, 16), forgeLobby('L2', XSS_NAME, 'blank:MP2', 8, 8, { inMatch: true })] };
const MISSIONS_C: MissionRecord[] = [{ number: 72, name: 'Frostfire', type: 1, multiplayer: true }, { number: 2, name: 'Blizzard', type: 2, multiplayer: true }];

describe('Custom matches: the data (FG-46)', () => {
  it('the summary\'s fields: id, name, base, players, seats, in match; a lobby not listed (a server before FG-45) is dropped', () => {
    expect(customMatchesOf(LISTED)).toEqual([
      { id: 'L1', name: 'Crate maze', base: 'MP72', players: 3, max: 16, inMatch: false, locked: false },
      { id: 'L2', name: XSS_NAME, base: 'blank:MP2', players: 8, max: 8, inMatch: true, locked: false },
    ]);
    const old = { lobbies: [{ ...forgeLobby('L3', 'Old', 'MP2', 1, 16), listed: undefined }, forgeLobby('L4', 'Hidden', 'MP2', 1, 16, { listed: false })] };
    expect(customMatchesOf(old)).toEqual([]);
    expect(customMatchesOf({ lobbies: [] })).toEqual([]);
  });

  // CMV-6 (the community-mods plan's row CMV-6; product track): the CONTROLS, green before CMV-6's reader and after it
  it('CONTROL (CMV-6): an old body -- no modded, provider or packs -- reads as today; a community lobby keeps its flag alone', () => {
    const community = { ...forgeLobby('L6', 'Night op', 'MP72', 2, 8), community: true };
    expect(customMatchesOf({ lobbies: [forgeLobby('L5', 'Old', 'MP72', 2, 8), community] })).toEqual([
      { id: 'L5', name: 'Old', base: 'MP72', players: 2, max: 8, inMatch: false, locked: false },
      { id: 'L6', name: 'Night op', base: 'MP72', players: 2, max: 8, inMatch: false, locked: false, community: true },
    ]);
  });

  it('CONTROL (CMV-6): a lobby not marked modded -- its provider and packs are never read (the community tier keeps today\'s words)', () => {
    const odd = { ...forgeLobby('L7', 'Night op', 'MP72', 2, 8), community: true, provider: 'Somebody', packs: [{ id: 'alpha.props', version: '1.2.0', hash: 'a'.repeat(64) }] };
    expect(customMatchesOf({ lobbies: [odd] })).toEqual([{ id: 'L7', name: 'Night op', base: 'MP72', players: 2, max: 8, inMatch: false, locked: false, community: true }]);
  });

  it('CMV-6: a modded host\'s lobby -- modded, its provider and its packs (full references, fresh copies) read', () => {
    const ALPHA = { id: 'alpha.props', version: '1.2.0', hash: 'a'.repeat(64) };
    const raw = { ...forgeLobby('L8', 'Mods night', 'MP72', 2, 8), community: true, modded: true, provider: 'Acme Hosting', packs: [ALPHA] };
    const [m] = customMatchesOf({ lobbies: [raw] });
    expect(m).toEqual({ id: 'L8', name: 'Mods night', base: 'MP72', players: 2, max: 8, inMatch: false, locked: false, community: true, modded: true, provider: 'Acme Hosting', packs: [ALPHA] });
    expect(m!.packs![0]).not.toBe(ALPHA);
  });

  it('CMV-6: a malformed member is dropped and the lobby kept -- packs not references or past the bound, a provider not text, empty or with a control character', () => {
    const ALPHA = { id: 'alpha.props', version: '1.2.0', hash: 'a'.repeat(64) };
    const base = { ...forgeLobby('L8', 'Mods night', 'MP72', 2, 8), community: true, modded: true };
    for (const packs of ['alpha', [{ id: 'alpha.props', version: '1.2.0' }], [{ ...ALPHA, sides: 'client' }], [{ ...ALPHA, hash: 'nothex' }], Array.from({ length: 65 }, () => ALPHA)]) {
      const [m] = customMatchesOf({ lobbies: [{ ...base, provider: 'Acme', packs }] });
      expect(m, JSON.stringify(packs).slice(0, 80)).toMatchObject({ id: 'L8', modded: true, provider: 'Acme' });
      expect(m).not.toHaveProperty('packs');
    }
    for (const provider of [7, '', '   ', 'Acme\nHosting', 'Acme\u0000']) {
      const [m] = customMatchesOf({ lobbies: [{ ...base, provider, packs: [ALPHA] }] });
      expect(m, JSON.stringify(provider)).toMatchObject({ modded: true, packs: [ALPHA] });
      expect(m).not.toHaveProperty('provider');
    }
    const [notTrue] = customMatchesOf({ lobbies: [{ ...base, modded: 'yes', provider: 'Acme', packs: [ALPHA] }] });
    expect(notTrue).toEqual({ id: 'L8', name: 'Mods night', base: 'MP72', players: 2, max: 8, inMatch: false, locked: false, community: true });
  });

  it('CMV-6: a provider past 64 characters is cut to 64 (the record\'s own bound)', () => {
    const raw = { ...forgeLobby('L8', 'Mods night', 'MP72', 2, 8), modded: true, provider: 'P'.repeat(70) };
    expect(customMatchesOf({ lobbies: [raw] })[0]!.provider).toBe('P'.repeat(64));
  });

  it('the answer is checked field by field: anything else is refused', () => {
    const one = forgeLobby('L1', 'x', 'MP2', 1, 16);
    for (const bad of [
      [], { lobbies: 'no' }, { lobbies: [{ ...one, id: 'not an id' }] }, { lobbies: [{ ...one, name: 7 }] }, { lobbies: [{ ...one, base: null }] },
      { lobbies: [{ ...one, players: -1 }] }, { lobbies: [{ ...one, players: 1.5 }] }, { lobbies: [{ ...one, max: 0 }] }, { lobbies: [{ ...one, inMatch: 'yes' }] },
    ]) expect(() => customMatchesOf(bad), JSON.stringify(bad)).toThrow();
  });

  it('the read: GET /lobby/forge/lobbies at the base with no bearer; any refusal, no answer or another shape is none (null)', async () => {
    const ok = fakeFetch({ [CUSTOM_MATCHES_PATH]: { body: LISTED } });
    const ac = new AbortController();
    expect(await fetchCustomMatchSource(BASE, ok.fetch).customMatches(ac.signal)).toHaveLength(2);
    expect(ok.calls).toEqual([{ url: `${BASE}/lobby/forge/lobbies`, method: 'GET', auth: null }]);
    for (const a of [{ status: 404 }, { status: 401 }, { status: 403 }, { status: 500, body: {} }, { body: { rooms: [] } }, 'reject'] as Answer[]) {
      const f = fakeFetch({ [CUSTOM_MATCHES_PATH]: a });
      expect(await fetchCustomMatchSource(BASE, f.fetch).customMatches(ac.signal), JSON.stringify(a)).toBeNull();
    }
    expect(MU_CUSTOM_MATCHES_OPTIONAL_ADAPTATION).toMatch(/unavailable/);
  });

  it('the map: a multiplayer map by the disc\'s mission name when it is in, else its display name (OT.R113), never its stem; a blank floor said as one', () => {
    expect(customMatchMap('MP72', null)).toBe('Crossroads');                     // MN-1 (OT.R113): the name table, not the stem
    expect(customMatchMap('MP72', MISSIONS_C)).toBe('Frostfire');
    expect(customMatchMap('blank:MP2', null)).toBe('Blank floor (Frostfire)');
    expect(customMatchMap('blank:MP2', MISSIONS_C)).toBe('Blank floor (Blizzard)');
    expect(customMatchMap('M51', MISSIONS_C)).toBe('M51');                          // a campaign mission: its stem
    expect(customMatchMap('MP9', MISSIONS_C)).toBe('Bitter Jungle');                // not in the disc's table: the name table's (MN-1)
    expect(customMatchMap('MP99', null)).toBe('Unknown map');                       // off every table: never the code
  });

  it('JOIN\'s address: the forge\'s lobby link (`/forge/lobby/<id>`); under devmode the switch and the list\'s server, nothing else', () => {
    expect(customMatchAddress('L1', { devmode: false, server: null }, '/')).toBe('/forge/lobby/L1');
    expect(customMatchAddress('L1', { devmode: false, server: null }, '/s2u')).toBe('/s2u/forge/lobby/L1');
    expect(customMatchAddress('L1', { devmode: false, server: 'http://other.test' }, '/')).toBe('/forge/lobby/L1');   // server= only under devmode
    expect(customMatchAddress('L1', { devmode: true, server: null }, '/')).toBe('/forge/lobby/L1?devmode');
    const dev = customMatchAddress('Ab_-9', { devmode: true, server: 'http://host.test:8787' }, '/');
    expect(dev).toBe('/forge/lobby/Ab_-9?devmode&server=http%3A%2F%2Fhost.test%3A8787');
    // The dev-tools switch on its own carries server= as devmode does, under its own word (connectHost's switch; PR #333 review).
    expect(customMatchAddress('L1', { devmode: false, devtools: true, server: null }, '/')).toBe('/forge/lobby/L1?devtools');
    expect(customMatchAddress('L1', { devmode: false, devtools: true, server: 'http://host.test:8787' }, '/')).toBe('/forge/lobby/L1?devtools&server=http%3A%2F%2Fhost.test%3A8787');
    expect(customMatchAddress('L1', { devmode: true, devtools: true, server: null }, '/')).toBe('/forge/lobby/L1?devmode');   // devmode already includes it
    // N03-RECOVERY-ON review F1 (2026-11-25): a player's explicit graphicsrecovery is carried, devmode or not, so an
    // explicit notice is never dropped into the reload default on joining; absent or unknown, nothing is written.
    expect(customMatchAddress('L1', { devmode: false, server: null, graphicsrecovery: 'notice' }, '/')).toBe('/forge/lobby/L1?graphicsrecovery=notice');
    expect(customMatchAddress('L1', { devmode: false, server: null, graphicsrecovery: 'reload' }, '/')).toBe('/forge/lobby/L1?graphicsrecovery=reload');
    expect(customMatchAddress('L1', { devmode: true, server: 'http://host.test:8787', graphicsrecovery: 'notice' }, '/'))
      .toBe('/forge/lobby/L1?devmode&server=http%3A%2F%2Fhost.test%3A8787&graphicsrecovery=notice');
    expect(customMatchAddress('L1', { devmode: false, server: null, graphicsrecovery: null }, '/')).toBe('/forge/lobby/L1');
    expect(customMatchAddress('L1', { devmode: false, server: null, graphicsrecovery: 'yes' }, '/')).toBe('/forge/lobby/L1');
    // The forge reads it as its own link: its page, its lobby, and the same server the console's requests go to.
    expect(FORGE_SEGMENT).toBe('forge');
    expect(FORGE_LOBBY_PARAM).toBe('lobby');
    expect(isForgeAddress(dev, '/')).toBe(true);
    expect(lobbyIdOf(dev.slice(dev.indexOf('?')), dev.slice(0, dev.indexOf('?')))).toBe('Ab_-9');
    const loc = { protocol: 'https:', host: 'play.test', origin: 'https://play.test' };
    for (const page of ['?devmode&server=ws://host.test:8787', '?devmode', '', '?server=ws://other.test', '?devtools&server=ws://host.test:8787', '?devtools']) {
      // the list's base as the console takes it (`src/console/adapters/rooms.ts` `lobbyBase`: the account requests' base), and the address it makes
      const listBase = accountServiceBase(page, loc, true, false);
      const forge = customMatchAddress('L1', { devmode: devMode(page), devtools: devSwitches(page, true).tools, server: listBase !== loc.origin ? listBase : null }, '/');
      expect(accountServiceBase(forge.slice(forge.indexOf('?')), loc, true, false), page).toBe(listBase);
    }
  });

  it('FG-48a: `locked` read (absent, false); anything but a boolean refused', () => {
    expect(customMatchesOf({ lobbies: [forgeLobby('L1', 'Locked', 'MP72', 1, 16, { locked: true }), forgeLobby('L2', 'Open', 'MP72', 1, 16, { locked: false })] }).map((m) => m.locked)).toEqual([true, false]);
    expect(customMatchesOf({ lobbies: [forgeLobby('L3', 'Old', 'MP72', 1, 16)] })[0]!.locked).toBe(false);
    for (const bad of ['yes', 1, null]) expect(() => customMatchesOf({ lobbies: [{ ...forgeLobby('L1', 'x', 'MP2', 1, 16), locked: bad }] }), JSON.stringify(bad)).toThrow();
  });
});

// The owner, 2026-12-20: no rank word added beside a lobby's map; every map's name as at b16d48870a.
it.each(MAP_TABLE.map((m) => m.stem))('a lobby on %s is named by its map alone', (stem) => {
  expect(gameMapName({ map: stem }, mapLabel(stem))).toBe(mapLabel(stem));
});

describe('Two ranked maps sharing MP72', () => {
  const names = ['Crossroads', 'Frostroads'];
  const listed = (mapAt: number, variants: unknown) => gameListOf({ entries: [{
    ...game(31, 'December', 12, 4, { level: 72, list: [72] }), maps: names, mapAt, variants,
  }] });
  it('uses the rotation slot even when members are absent, with no change to the actual game name', () => {
    const current = (i: number) => lobbyViewOf([], listed(i, [1]), null).games[0]!;
    expect(gameMapName(current(0), 'Crossroads')).toBe('Crossroads');
    expect(current(1)).toMatchObject({ name: 'December', variant: 'xmas' });
    expect(gameMapName(current(1), 'Crossroads')).toBe(names[1]);
    expect(gameMapName({ map: 'MP5', variant: 'day' }, 'Abandoned')).toBe('Abandoned (Day)');
    expect(gameMapName({ map: 'MP8', variant: 'day' }, "Rat's Nest")).toBe("Rat's Nest (Day)");
  });
  it('reports SUPPRESSION for a respawn game on either version (OT.R282; *was* the Christmas one alone), and Crossroads\' own type with respawn off', () => {
    const missions = [{ number: 72, name: 'CROSSROADS', type: 2, multiplayer: true }];
    const details = (variants: number[], rulesSet = 2) => lobbyGameDetails(lobbyViewOf([], [{
      ...game(31, 'December', 12, 4, { level: 72, rulesSet }), variants, mapAt: 0, maps: [names[variants.length]!],
    }], null).games[0]!, missions).mission;
    expect(details([0])).toMatchObject({ typeWord: 'SUPPRESSION', mapName: 'FROSTROADS' });
    expect(details([0])?.text).not.toContain('UNRANKED');
    expect(details([])).toMatchObject({ typeWord: 'SUPPRESSION', mapName: 'CROSSROADS' });
    expect(details([], 0)).toMatchObject({ typeWord: 'DEMOLITION', mapName: 'CROSSROADS' });
    expect(details([0], 0)).toMatchObject({ typeWord: 'DEMOLITION', mapName: 'FROSTROADS' });
    expect(details([])?.text).not.toContain('UNRANKED');
  });
  it('accepts the new members word and discards invalid slot indices', () => {
    const answer = membersOf({ rooms: [], games: [{ mediusWorldId: 31, name: 'December', players: [], variant: 'xmas' }] });
    expect(answer.games[0]?.variant).toBe('xmas');
    for (const bad of [[-1], [1, 2], ['1'], [0.5], [1, 1]]) expect(listed(1, bad)[0]?.variants).toBeUndefined();
  });
});
