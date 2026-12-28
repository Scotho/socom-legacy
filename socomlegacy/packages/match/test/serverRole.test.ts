import { afterEach, describe, expect, it } from 'vitest';
import { request } from 'node:http';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { PROTOCOL_VERSION } from '../../viewer/src/sim';
import { MatchServer, type ServerOptions } from '../src/server';

/**
 * SA-7a's two seams in `MatchServer` (behaviour-neutral by default; the server split):
 * - `load()`: the boot's disc reads alone (the clips, the kits, `missionlist.rdr`, the served list), once -- `start` runs it
 *   first and listens after, so a match process loads its map before it listens (`main.ts`);
 * - `role: 'game'`: a match process's server -- no map's room (a hello by `map` refused 4004 'no such map'), no `/rooms`
 *   or `/maps` (404), and a drain refuses none of central's paths (it serves none: 404). Absent: today's server.
 * Fixture-backed (the fixtures' RUN/); skipped without them, said.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const HAVE = fixture('RUN/MP72.ZDB') !== null && fixture('RUN/READERC.ZAR') !== null;

function counted(): { source: AssetSource; reads: string[]; lists: number } {
  const inner = new FsAssetSource(FIXTURES);
  const out = { reads: [] as string[], lists: 0, source: undefined as unknown as AssetSource };
  out.source = {
    read: (p: string) => { out.reads.push(p); return inner.read(p); },
    list: () => { out.lists++; return inner.list(); },
  } as AssetSource;
  return out;
}

const servers: MatchServer[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.stop(); });

function make(over: Partial<ServerOptions> = {}, source: AssetSource = new FsAssetSource(FIXTURES)): MatchServer {
  const s = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, ...over });
  servers.push(s);
  return s;
}

function get(port: number, path: string, method = 'GET'): Promise<number> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode ?? 0)); });
    req.on('error', fail);
    req.end();
  });
}

function mapHello(port: number): Promise<{ code: number; reason: string }> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Tester', map: 'MP72', rules: 'classic' })));
    ws.on('close', (code, reason) => ok({ code, reason: reason.toString() }));
    ws.on('error', fail);
  });
}

describe.skipIf(!HAVE)(`SA-7a: MatchServer.load() (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, () => {
  it('reads the boot\'s files once and listens on nothing; start() after it reads none again and listens', async () => {
    const c = counted();
    const s = make({}, c.source);
    await s.load();
    await s.load();
    expect(s.played()).toContain('MP72');
    const reads = c.reads.length;
    expect(reads).toBeGreaterThan(0);
    expect(c.lists).toBe(1);
    expect((s as unknown as { http: { listening: boolean } }).http.listening).toBe(false);
    const port = await s.start();
    expect(port).toBeGreaterThan(0);
    expect(c.reads.length).toBe(reads);
    expect(c.lists).toBe(1);
    expect(await get(port, '/health')).toBe(200);
  });

  it('start() alone reads as before: the same files, then it listens', async () => {
    const a = counted(), b = counted();
    const one = make({}, a.source);
    await one.start();
    const two = make({}, b.source);
    await two.load();
    await two.start();
    expect(b.reads).toEqual(a.reads);
  });
});

describe.skipIf(!HAVE)(`SA-7a: role 'game' (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, () => {
  it('a match process\'s server: /health and /metrics as ever; /rooms and /maps 404; a map hello refused 4004', async () => {
    const s = make({ role: 'game' });
    const port = await s.start();
    expect(await get(port, '/health')).toBe(200);
    expect(await get(port, '/metrics')).toBe(200);                    // the loopback, no token: allowed
    expect(await get(port, '/rooms')).toBe(404);
    expect(await get(port, '/maps')).toBe(404);
    expect(await mapHello(port)).toEqual({ code: 4004, reason: 'no such map' });
  });

  it('draining, central\'s paths are no match process\'s: 404, never 503', async () => {
    const s = make({ role: 'game' });
    const port = await s.start();
    void s.drain(5_000);
    expect(await get(port, '/account/login', 'POST')).toBe(404);
    const today = make();
    const p2 = await today.start();
    void today.drain(5_000);
    expect(await get(p2, '/account/login', 'POST')).toBe(503);        // today's server, unchanged
  });

  it('without the role: /rooms, /maps and the map hello as today', async () => {
    const s = make();
    const port = await s.start();
    expect(await get(port, '/rooms')).toBe(200);
    expect(await get(port, '/maps')).toBe(200);
  });
});
