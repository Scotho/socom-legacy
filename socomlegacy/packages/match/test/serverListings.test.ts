import { afterEach, describe, expect, it } from 'vitest';
import { request } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import * as server from '../src/server';
import { MatchServer, roomsHeaders, type ServerOptions } from '../src/server';

/**
 * SA-7e CENTRAL-NO-LOCAL-HOST (the server split, SA.R2, SA.R3, SA.R16; product track, an adaptation): two seams in
 * `MatchServer`, both absent by default:
 * - `listings`: central's `/rooms` and `/maps` bodies from elsewhere (its directory) with today's headers (`roomsHeaders`:
 *   CORS `*`, the ETag and its 304); absent, today's bodies -- the server's map rooms and the maps it plays;
 * - the source `NO_DISC_SOURCE`: the boot reads nothing and logs the one line `NO_DISC_BOOT_LINE` in place of the
 *   missing files' warnings; any other source -- an empty one included -- boots as today.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const HAVE = fixture('RUN/MP2.ZDB') !== null && fixture('RUN/READERC.ZAR') !== null;

const servers: MatchServer[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.stop(); });

function make(over: Partial<ServerOptions>, source: AssetSource, logs: Record<string, unknown>[] = []): MatchServer {
  const s = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (l) => { logs.push(l); }, ...over });
  servers.push(s);
  return s;
}

function get(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { body += c; });
      res.on('end', () => ok({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on('error', fail);
    req.end();
  });
}

/** A source that holds nothing and refuses every read -- not `NO_DISC_SOURCE`. */
const EMPTY: AssetSource = { list: () => Promise.resolve([]), read: (p) => Promise.reject(new Error(`${p}: none`)) };

const ROOMS = JSON.stringify([{ map: 'MP2', rules: 'classic', players: 3, spectators: 0, round: 2 }]);
const MAPS = JSON.stringify({ maps: ['MP2', 'MP72'] });

describe('SA-7e: MatchServer listings (central\'s /rooms and /maps from its directory)', () => {
  it('with listings: /rooms and /maps answer its bodies, read at each request, with today\'s headers and 304', async () => {
    let rooms = ROOMS;
    const s = make({ listings: { rooms: () => rooms, maps: () => MAPS } }, server.NO_DISC_SOURCE);
    const port = await s.start();
    const r = await get(port, '/rooms');
    expect([r.status, r.body]).toEqual([200, ROOMS]);
    expect(r.headers).toMatchObject({ 'content-type': 'application/json', ...roomsHeaders(ROOMS) });
    const m = await get(port, '/maps');
    expect([m.status, m.body]).toEqual([200, MAPS]);
    expect(m.headers).toMatchObject(roomsHeaders(MAPS));
    expect((await get(port, '/maps', { 'if-none-match': roomsHeaders(MAPS).etag })).status).toBe(304);
    rooms = '[]';
    expect((await get(port, '/rooms')).body).toBe('[]');
  });
});

describe('SA-7e: NO_DISC_SOURCE boots with no read and one line', () => {
  it('the one line in place of the warnings; nothing played; /health ok', async () => {
    expect(server.NO_DISC_BOOT_LINE).toBe('no disc: central serves no rooms of its own');
    const logs: Record<string, unknown>[] = [];
    const s = make({}, server.NO_DISC_SOURCE, logs);
    const port = await s.start();
    expect(logs.filter((l) => l['level'] === 'warn' || l['level'] === 'error')).toEqual([]);
    expect(logs.filter((l) => l['msg'] === server.NO_DISC_BOOT_LINE)).toEqual([{ level: 'info', msg: server.NO_DISC_BOOT_LINE }]);
    expect(s.played()).toEqual([]);
    expect((await get(port, '/health')).status).toBe(200);
  });

  it('any other source holding nothing boots as today: its warnings, not the line', async () => {
    const logs: Record<string, unknown>[] = [];
    await make({}, EMPTY, logs).start();
    expect(logs.filter((l) => l['level'] === 'warn').length).toBeGreaterThan(0);
    expect(logs.some((l) => l['msg'] === server.NO_DISC_BOOT_LINE)).toBe(false);
  });
});

describe.skipIf(!HAVE)(`SA-7e: without listings /rooms and /maps are today's (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, () => {
  it('/maps the maps played with the served offer (LATER 66), /rooms the server\'s map rooms (none yet)', async () => {
    const s = make({}, new FsAssetSource(FIXTURES));
    const port = await s.start();
    const m = await get(port, '/maps');
    expect(s.played()).toContain('MP2');
    expect(m.body).toBe(JSON.stringify({ maps: s.played(), offer: 'served' }));
    expect((await get(port, '/rooms')).body).toBe('[]');
  });
});
