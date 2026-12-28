import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { PROTOCOL_VERSION, type ServerEvent } from '../../viewer/src/sim';
import { MatchServer, playedMaps, ROOMS_MAX_AGE, servedStems } from '../src/server';

/**
 * MAPS-4 (OT.R45, the owner 2026-10-12; his playtest's 4004 "no such map" on MP6 and MP10): the server plays any map in
 * its served set -- the `RUN/MP<n>.ZDB` archives its source holds -- whatever the default list (`FIRST_RELEASE_MAPS`,
 * what CREATE GAME offers); `MAPS`, when set, narrows it. A stem the source does not hold is refused 4004 at the hello,
 * never left to fail its load. `GET /maps` names the stems played, upper case as `/rooms`' `map`, in `missionlist.rdr`'s
 * order (the original's mission table, `FUN_00274940` D:L121473-121555), with `/rooms`' headers (`roomsHeaders`): CORS
 * `*`, a strong ETag answered 304, `Cache-Control: public, max-age=10`. The fixtures hold MP2, MP6, MP11, MP71 and MP72 (MP71 since DF-2, MP11 since LATER 1230), not MP51.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const HAVE = fixture('RUN/MP2.ZDB') !== null && fixture('RUN/MP6.ZDB') !== null && fixture('RUN/MP72.ZDB') !== null && fixture('RUN/READERC.ZAR') !== null;

interface Peer { ws: WebSocket; events: ServerEvent[]; closed: number | null }

function hello(port: number, map: string): Promise<Peer> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const peer: Peer = { ws, events: [], closed: null };
    ws.on('message', (data, binary) => { if (!binary) peer.events.push(JSON.parse(data.toString()) as ServerEvent); });
    ws.on('close', (code) => { peer.closed = code; });
    ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Tester', map, rules: 'classic' })); ok(peer); });
    ws.on('error', fail);
  });
}

const until = async (test: () => boolean, ms = 20_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const answered = (p: Peer): boolean => p.events.some((e) => e.type === 'welcome' || e.type === 'refused') || p.closed !== null;

describe('playedMaps: the served stems, narrowed by MAPS, in missionlist.rdr\'s order', () => {
  // The disc's multiplayer missions in the file's order (`parseMissionList`; createGameCommands.test.ts reads it off the disc).
  const missions = new Map(['MP51', 'MP52', 'MP72', 'MP1', 'MP2', 'MP6', 'MP7'].map((s) => [s, null]));

  it('MAPS unset: every served stem, in the mission table\'s order; a stem the table does not name after, by its number', () => {
    expect(playedMaps(['MP2', 'MP6', 'MP72'], [], missions)).toEqual(['MP72', 'MP2', 'MP6']);
    expect(playedMaps(['MP99', 'MP7', 'MP40', 'MP51'], [], missions)).toEqual(['MP51', 'MP7', 'MP40', 'MP99']);
  });

  it('MAPS set: only the listed stems the source holds (a listed stem not served is not played)', () => {
    expect(playedMaps(['MP2', 'MP6', 'MP72'], ['MP6', 'MP51', 'MP2'], missions)).toEqual(['MP2', 'MP6']);
  });

  it('no mission list read: the stems by their number', () => {
    expect(playedMaps(['MP72', 'MP6', 'MP2'], [], new Map())).toEqual(['MP2', 'MP6', 'MP72']);
  });
});

describe("CMV-0 (LATER 963): the served set holds only the disc's map archives", () => {
  it('RUN/MP2.ZDB, RUN/mp72.zdb, RUN/MP99.ZDB, RUN/MP54.ZDB, RUN/MP3.ZDB: MP2 and MP72', () => {
    expect([...servedStems(['RUN/MP2.ZDB', 'RUN/mp72.zdb', 'RUN/MP99.ZDB', 'RUN/MP54.ZDB', 'RUN/MP3.ZDB'])].sort()).toEqual(['MP2', 'MP72']);
  });
});

describe.skipIf(!HAVE)(`the served set over a real socket${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let open: MatchServer, narrow: MatchServer, port = 0, narrowPort = 0;
  const log: Record<string, unknown>[] = [], narrowLog: Record<string, unknown>[] = [];
  beforeAll(async () => {
    open = new MatchServer({ source: new FsAssetSource(FIXTURES), port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => log.push(e) });
    port = await open.start();
    narrow = new MatchServer({ source: new FsAssetSource(FIXTURES), port: 0, host: '127.0.0.1', maps: ['MP2', 'MP51'], room: {}, log: (e) => narrowLog.push(e) });
    narrowPort = await narrow.start();
  }, 60_000);
  afterAll(async () => { await open.stop(); await narrow.stop(); });

  it('MAPS unset: a served map (MP6, DESERT GLORY; outside the default list until DF-14) is played by a direct hello', async () => {
    const p = await hello(port, 'MP6');
    await until(() => answered(p));
    expect(p.events.find((e) => e.type === 'welcome' || e.type === 'refused')).toMatchObject({ type: 'welcome', map: 'MP6', rules: 'classic' });
    p.ws.close();
  }, 60_000);

  it('MAPS unset: a stem the source does not hold (MP51) is refused 4004 "no such map" at the hello, not left to its load', async () => {
    const p = await hello(port, 'MP51');
    await until(() => p.closed !== null);
    // REFUSED-MAP (the merge controller's note for TR-2): the refused frame names the hello's map, not the log alone.
    expect(p.events[0]).toEqual({ type: 'refused', reason: 'no such map', map: 'MP51' });
    expect(p.closed).toBe(4004);
    expect(log.find((e) => e.msg === 'refused' && e.map === 'MP51')).toMatchObject({ code: 4004, reason: 'no such map' });
    expect(log.some((e) => e.msg === 'room load failed')).toBe(false);
    await expect(open.makeRoom('MP51', {})).rejects.toThrow(/map not offered: MP51/);
  }, 60_000);

  it('REFUSED-MAP: a hello whose map is no string (5, or none) is refused 4004 with no map on the frame -- never "5" or "undefined"; the log keeps it', async () => {
    const raw = (map: unknown): Promise<Peer> => new Promise((ok, fail) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const peer: Peer = { ws, events: [], closed: null };
      ws.on('message', (data, binary) => { if (!binary) peer.events.push(JSON.parse(data.toString()) as ServerEvent); });
      ws.on('close', (code) => { peer.closed = code; });
      ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Tester', rules: 'classic', ...(map === undefined ? {} : { map }) })); ok(peer); });
      ws.on('error', fail);
    });
    for (const map of [5, undefined]) {
      const p = await raw(map);
      await until(() => p.closed !== null);
      expect([p.events[0], p.closed], String(map)).toEqual([{ type: 'refused', reason: 'no such map' }, 4004]);
      expect(log.some((e) => e.msg === 'refused' && e.map === String(map)), String(map)).toBe(true);
    }
  }, 60_000);

  it('MAPS set still narrows: a served map it does not name (MP6) is refused 4004; one it names (MP2) is played', async () => {
    const no = await hello(narrowPort, 'MP6');
    await until(() => no.closed !== null);
    expect([no.events[0], no.closed]).toEqual([{ type: 'refused', reason: 'no such map', map: 'MP6' }, 4004]);
    const yes = await hello(narrowPort, 'MP2');
    await until(() => answered(yes));
    expect(yes.events.find((e) => e.type === 'welcome' || e.type === 'refused')).toMatchObject({ type: 'welcome', map: 'MP2' });
    yes.ws.close();
  }, 60_000);

  it('GET /maps, MAPS unset: the served set, upper case, in missionlist.rdr\'s order, `offer: "served"` (LATER 66), with /rooms\' headers and its 304', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/maps`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/json');
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(r.headers.get('cache-control')).toBe(`public, max-age=${ROOMS_MAX_AGE}`);
    // LATER 1230: the fixtures hold MP11 too (test-fixtures only: a deployed server's source is its disc, never this tree).
    expect(await r.json()).toEqual({ maps: ['MP71', 'MP72', 'MP2', 'MP6', 'MP11'], offer: 'served' });
    const etag = r.headers.get('etag')!;
    expect(etag).toMatch(/^"[\w-]{16}"$/);
    const again = await fetch(`http://127.0.0.1:${port}/maps`, { headers: { 'if-none-match': etag } });
    expect(again.status).toBe(304);
    expect(again.headers.get('access-control-allow-origin')).toBe('*');
    expect(again.headers.get('etag')).toBe(etag);
  });

  it('GET /maps, MAPS set: the listed stems the source holds (MP51 is not on the fixtures), never an unserved one', async () => {
    const r = await fetch(`http://127.0.0.1:${narrowPort}/maps`);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(await r.json()).toEqual({ maps: ['MP2'], offer: 'served' });
  });
});
