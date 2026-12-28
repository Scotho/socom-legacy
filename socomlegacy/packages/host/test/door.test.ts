import { afterEach, describe, expect, it } from 'vitest';
import { get, request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import type { AssetSource } from '@s2u/archive';
import { WebSocket } from 'ws';
import { MatchServer } from '../../match/src/server';
import { D9_SOCKETS_TOTAL_PLACEHOLDER } from '../../match/src/limits';
import {
  DOOR_ENDED_GAMES_MAX, DOOR_PING_PATH, DOOR_SOCKETS_A_GAME, DOOR_PORT_DEFAULT, GAME_ENDED_CLOSE, doorEnv, doorSocketsTotal,
  startDoor,
  type Door, type DoorOptions,
} from '../src/door';
import { edgeIn, edgeIn6 } from './helpers/edges';
import { attempt, closed, nextFrame, rawValues, startStubMatch, until, type StubMatch } from './helpers/stubMatch';

/**
 * SA-7b (the server split, SA.R15 as corrected, SA.R22 (3), the seat's rulings of 2026-10-18; product track, an
 * adaptation: no original had community hosts): **the door** -- one listener a host, `/g/<gameId>` spliced to that game's
 * process at its `/ws`, Origin and the host-wide caps checked at the door, and the client's address written as the one
 * `X-Forwarded-For` the match process reads. Over the loopback, port 0, real `ws` clients; every server here is the
 * test's own and stopped by it.
 */

const doors: Door[] = [];
const stubs: StubMatch[] = [];
const servers: MatchServer[] = [];

afterEach(async () => {
  for (const d of doors.splice(0)) await d.stop();
  for (const s of stubs.splice(0)) await s.stop();
  for (const s of servers.splice(0)) await s.stop();
});

const door = async (o: Partial<DoorOptions> = {}): Promise<Door> => {
  const d = await startDoor({ port: 0, host: '127.0.0.1', log: () => undefined, ...o });
  doors.push(d);
  return d;
};
const stub = async (name: string): Promise<StubMatch> => {
  const s = await startStubMatch(name);
  stubs.push(s);
  return s;
};
const url = (d: Door, path: string): string => `ws://127.0.0.1:${d.port}${path}`;

function httpGet(d: Door, path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; headers: IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = get({ host: '127.0.0.1', port: d.port, path, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on('error', reject);
  });
}

/** LATER 455: one plain request by `method` (HEAD's answer has no body to read). */
function httpAsk(d: Door, path: string, method: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; headers: IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port: d.port, path, method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function freePort(): Promise<number> {
  const s = createNetServer();
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  const a = s.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}

describe('SA-7b: the door routes /g/<gameId> to its game\'s process', () => {
  it('each game\'s socket reaches its own process, at the match server\'s /ws', async () => {
    const [seven, eight] = [await stub('seven'), await stub('eight')];
    const d = await door();
    d.route(7, seven.port);
    d.route(8, eight.port);
    const a = await attempt(url(d, '/g/7'));
    const b = await attempt(url(d, '/g/8'));
    expect(a).toMatchObject({ kind: 'open', first: 'hello seven' });
    expect(b).toMatchObject({ kind: 'open', first: 'hello eight' });
    expect(seven.upgrades.map((u) => u.url)).toEqual(['/ws']);
    expect(eight.upgrades.map((u) => u.url)).toEqual(['/ws']);
    expect(d.stats()).toMatchObject({ routes: 2, sockets: 2 });
  });

  it('frames pass both ways unchanged, text and binary; the process\'s close code reaches the page', async () => {
    const s = await stub('s');
    const d = await door();
    d.route(41, s.port);
    const a = await attempt(url(d, '/g/41'));
    if (a.kind !== 'open') throw new Error('not open');
    a.ws.send('text frame');
    expect(await nextFrame(a.ws)).toEqual({ data: Buffer.from('text frame'), isBinary: false });
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    a.ws.send(bytes);
    expect(await nextFrame(a.ws)).toEqual({ data: bytes, isBinary: true });
    const end = closed(a.ws);
    a.ws.send('close:4007');
    expect(await end).toEqual({ code: 4007, reason: 'stub close' });
    await until(() => d.stats().sockets === 0);
  });

  it('the page\'s close reaches the process, and the door lets the link go', async () => {
    const s = await stub('s');
    const d = await door();
    d.route(5, s.port);
    const a = await attempt(url(d, '/g/5'));
    if (a.kind !== 'open') throw new Error('not open');
    a.ws.close(1000, 'bye');
    await until(() => s.sockets.size === 0 && d.stats().sockets === 0);
  });

  it('an unknown game is refused 404 before any handshake, and no process is asked', async () => {
    const s = await stub('s');
    const d = await door();
    d.route(7, s.port);
    expect(await attempt(url(d, '/g/8'))).toEqual({ kind: 'refused', status: 404 });
    expect(s.upgrades).toEqual([]);
    expect(d.stats().refused.unknown_game).toBe(1);
  });

  it('an ended game answers the handshake and closes 4007 game ended; past the memory, an old one is unknown', async () => {
    const s = await stub('s');
    const d = await door({ endedMax: 2 });
    for (const g of [1, 2, 3]) d.route(g, s.port);
    for (const g of [1, 2, 3]) d.ended(g);
    expect(d.stats().routes).toBe(0);
    expect(await attempt(url(d, '/g/3'))).toEqual({ kind: 'closed', code: GAME_ENDED_CLOSE.code, reason: GAME_ENDED_CLOSE.reason });
    expect(await attempt(url(d, '/g/2'))).toMatchObject({ kind: 'closed', code: 4007 });
    expect(await attempt(url(d, '/g/1'))).toEqual({ kind: 'refused', status: 404 });
    expect(s.upgrades).toEqual([]);
    expect(GAME_ENDED_CLOSE).toEqual({ code: 4007, reason: 'game ended' });
    expect(DOOR_ENDED_GAMES_MAX).toBeGreaterThanOrEqual(256);
  });

  it('a path that is not exactly /g/<a positive game id> is refused 404', async () => {
    const s = await stub('s');
    const d = await door();
    d.route(7, s.port);
    for (const path of ['/ws', '/g/0', '/g/07', '/g/7/', '/g/7?x=1', '/g/abc', '/g/', '/g/99999999999999999', '/G/7', '/g/7/ws']) {
      expect(await attempt(url(d, path)), path).toEqual({ kind: 'refused', status: 404 });
    }
    expect(s.upgrades).toEqual([]);
  });

  it('a game whose process is gone (the route still held): 502 before the handshake', async () => {
    const d = await door();
    d.route(9, await freePort());
    expect(await attempt(url(d, '/g/9'))).toEqual({ kind: 'refused', status: 502 });
    expect(d.stats().refused.upstream).toBe(1);
    expect(d.stats().sockets).toBe(0);
  });

  it('a route is a positive game id and a port; anything else throws', async () => {
    const d = await door();
    expect(() => d.route(0, 5343)).toThrow();
    expect(() => d.route(1.5, 5343)).toThrow();
    expect(() => d.route(7, 0)).toThrow();
    expect(() => d.route(7, 70000)).toThrow();
  });
});

describe('SA-7b: Origin at the door (ALLOWED_ORIGINS)', () => {
  it('a listed page passes with its Origin forwarded; another is refused 403; no Origin (no browser) passes', async () => {
    const s = await stub('s');
    const d = await door({ allowedOrigins: ['https://socom2legacy.com'] });
    d.route(7, s.port);
    expect(await attempt(url(d, '/g/7'), { origin: 'https://socom2legacy.com' })).toMatchObject({ kind: 'open' });
    expect(rawValues(s.upgrades[0]!.rawHeaders, 'origin')).toEqual(['https://socom2legacy.com']);
    expect(await attempt(url(d, '/g/7'), { origin: 'https://evil.example' })).toEqual({ kind: 'refused', status: 403 });
    expect(await attempt(url(d, '/g/7'))).toMatchObject({ kind: 'open' });
    expect(s.upgrades.length).toBe(2);
    expect(d.stats().refused.origin).toBe(1);
  });

  it('no list: every Origin passes', async () => {
    const s = await stub('s');
    const d = await door();
    d.route(7, s.port);
    expect(await attempt(url(d, '/g/7'), { origin: 'https://anywhere.example' })).toMatchObject({ kind: 'open' });
  });
});

describe('SA-7b: the client address the process is told', () => {
  const seen = async (headers: Record<string, string>, o: Partial<DoorOptions> = {}): Promise<{ xff: string[]; others: string[] }> => {
    const s = await stub('s');
    const d = await door(o);
    d.route(7, s.port);
    const a = await attempt(url(d, '/g/7'), { headers });
    expect(a.kind).toBe('open');
    const raw = s.upgrades.at(-1)!.rawHeaders;
    return {
      xff: rawValues(raw, 'x-forwarded-for'),
      others: ['cf-connecting-ip', 'x-real-ip', 'forwarded', 'true-client-ip'].flatMap((h) => rawValues(raw, h)),
    };
  };

  it('exactly one X-Forwarded-For, the rule\'s address; the proxy headers stripped', async () => {
    const r = await seen({ 'X-Forwarded-For': '203.0.113.9', 'CF-Connecting-IP': '198.51.100.1', 'X-Real-IP': '192.0.2.5', Forwarded: 'for=192.0.2.6', 'True-Client-IP': '192.0.2.7' });
    expect(r).toEqual({ xff: ['203.0.113.9'], others: [] });   // a spoofed CF header from a non-Cloudflare hop: ignored
  });

  it('the hop a Cloudflare edge: CF-Connecting-IP', async () => {
    expect((await seen({ 'X-Forwarded-For': `192.0.2.1, ${edgeIn(0)}`, 'CF-Connecting-IP': '198.51.100.1' })).xff).toEqual(['198.51.100.1']);
  });

  it('the tunnel with no X-Forwarded-For: CF-Connecting-IP', async () => {
    expect((await seen({ 'CF-Connecting-IP': '198.51.100.1' })).xff).toEqual(['198.51.100.1']);
  });

  it('no header: the peer (a request from the box)', async () => {
    expect((await seen({})).xff).toEqual(['127.0.0.1']);
  });

  it('a peer that is no trusted front: its headers are not read', async () => {
    expect((await seen({ 'X-Forwarded-For': '203.0.113.9', 'CF-Connecting-IP': '198.51.100.1' }, { fronts: [] })).xff).toEqual(['127.0.0.1']);
  });

  it('the override table (DOOR_CLOUDFLARE_RANGES) decides which hops are edges', async () => {
    const r = await seen({ 'X-Forwarded-For': edgeIn(0), 'CF-Connecting-IP': '198.51.100.1' }, { cloudflare: ['192.0.2.0/24'] });
    expect(r.xff).toEqual([edgeIn(0)]);
  });

  it('today\'s MatchServer behind the door (TRUST_PROXY=1) keys the socket on the door\'s address', async () => {
    const lines: Record<string, unknown>[] = [];
    const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, trustProxy: true, log: (l) => { lines.push(l); } });
    servers.push(server);
    const port = await server.start();
    const d = await door();
    d.route(12, port);
    const closedBefore = (): Record<string, unknown>[] => lines.filter((l) => l['msg'] === 'closed before welcome');
    for (const [headers, address] of [
      [{ 'X-Forwarded-For': '203.0.113.9', 'CF-Connecting-IP': '198.51.100.1' }, '203.0.113.9'],
      [{ 'X-Forwarded-For': `203.0.113.77, ${edgeIn6(1)}`, 'CF-Connecting-IP': '198.51.100.1' }, '198.51.100.1'],
      [{}, '127.0.0.1'],
    ] as const) {
      const n = closedBefore().length;
      const ws = await new Promise<WebSocket>((resolve, reject) => {
        const w = new WebSocket(url(d, '/g/12'), { headers });
        w.once('open', () => resolve(w));
        w.once('error', reject);
      });
      ws.close(1000);
      await until(() => closedBefore().length === n + 1);
      expect(closedBefore().at(-1)!['address']).toBe(address);
    }
  });
});

describe('SA-7b: the host-wide caps at the door', () => {
  it('sockets per address count across every game; past the cap 503 before the handshake; a close frees one', async () => {
    const [a, b] = [await stub('a'), await stub('b')];
    const d = await door({ limits: { socketsPerAddress: 2 } });
    d.route(1, a.port);
    d.route(2, b.port);
    const one = await attempt(url(d, '/g/1'));
    const two = await attempt(url(d, '/g/2'));
    expect([one.kind, two.kind]).toEqual(['open', 'open']);
    expect(await attempt(url(d, '/g/1'))).toEqual({ kind: 'refused', status: 503 });
    expect(await attempt(url(d, '/g/2'))).toEqual({ kind: 'refused', status: 503 });
    expect(a.upgrades.length + b.upgrades.length).toBe(2);
    expect(d.stats().refused.sockets_address).toBe(2);
    // Another address (a front's word) has its own count.
    expect(await attempt(url(d, '/g/1'), { headers: { 'X-Forwarded-For': '203.0.113.9' } })).toMatchObject({ kind: 'open' });
    if (one.kind !== 'open') throw new Error('not open');
    one.ws.close(1000);
    await until(() => d.stats().sockets === 2);
    expect(await attempt(url(d, '/g/2'))).toMatchObject({ kind: 'open' });
  });

  it('sockets in all: past the total 503', async () => {
    const s = await stub('s');
    const d = await door({ limits: { socketsTotal: 2 } });
    d.route(1, s.port);
    expect(await attempt(url(d, '/g/1'), { headers: { 'X-Forwarded-For': '203.0.113.1' } })).toMatchObject({ kind: 'open' });
    expect(await attempt(url(d, '/g/1'), { headers: { 'X-Forwarded-For': '203.0.113.2' } })).toMatchObject({ kind: 'open' });
    expect(await attempt(url(d, '/g/1'), { headers: { 'X-Forwarded-For': '203.0.113.3' } })).toEqual({ kind: 'refused', status: 503 });
    expect(d.stats().refused.sockets_total).toBe(1);
  });

  it('one request bucket an address for every door request: an upgrade past it 503, a plain request 429', async () => {
    const s = await stub('s');
    const d = await door({ limits: { httpRate: 0.001, httpBurst: 2 } });
    d.route(1, s.port);
    expect(await attempt(url(d, '/g/1'))).toMatchObject({ kind: 'open' });
    expect(await attempt(url(d, '/g/77'))).toEqual({ kind: 'refused', status: 404 });   // a probe spends the bucket too
    expect(await attempt(url(d, '/g/1'))).toEqual({ kind: 'refused', status: 503 });
    expect((await httpGet(d, '/health')).status).toBe(429);
    expect(d.stats().refused.http_rate).toBe(2);
    // Another address has its own bucket.
    expect((await httpGet(d, '/health', { 'X-Forwarded-For': '203.0.113.9' })).status).toBe(200);
  });

  it('the total: 512 (D9), or 24 a game times HOST_CAP when that is lower (the seat\'s ruling, an adaptation)', () => {
    expect(D9_SOCKETS_TOTAL_PLACEHOLDER).toBe(512);
    expect(DOOR_SOCKETS_A_GAME).toBe(24);
    expect(doorSocketsTotal(undefined)).toBe(512);
    expect(doorSocketsTotal(4)).toBe(96);
    expect(doorSocketsTotal(21)).toBe(504);
    expect(doorSocketsTotal(22)).toBe(512);
    expect(doorSocketsTotal(100)).toBe(512);
  });
});

describe('SA-7b: what the door serves besides the games', () => {
  it('/health: ok, uptime, the games routed, the build, draining once drained; no game id', async () => {
    const s = await stub('s');
    const d = await door({ build: { release: '20261018-abc1234', commit: 'abc1234' } });
    d.route(31, s.port);
    const h = await httpGet(d, '/health');
    expect(h.status).toBe(200);
    expect(JSON.parse(h.body)).toEqual({ ok: true, uptime: expect.any(Number), games: 1, release: '20261018-abc1234', commit: 'abc1234' });
    expect(h.body).not.toContain('31');
    d.drain();
    expect(JSON.parse((await httpGet(d, '/health')).body)).toMatchObject({ ok: true, draining: true });
    // A drain refuses nothing at the door: a game's process answers its own hellos.
    expect(await attempt(url(d, '/g/31'))).toMatchObject({ kind: 'open' });
  });

  it('NCW-13: a build with its time names `builtAt` beside `release` (null kept as null); a build without it unchanged', async () => {
    const read = async (d: Awaited<ReturnType<typeof door>>): Promise<Record<string, unknown>> => JSON.parse((await httpGet(d, '/health')).body) as Record<string, unknown>;
    const stamped = await door({ build: { release: '20261105-abc1234', builtAt: '2026-11-05T01:32Z', commit: 'abc1234' } });
    let h = await read(stamped);
    expect(Object.keys(h)).toEqual(['ok', 'uptime', 'games', 'release', 'builtAt', 'commit']);
    expect(h).toMatchObject({ release: '20261105-abc1234', builtAt: '2026-11-05T01:32Z', commit: 'abc1234' });
    const unstamped = await door({ build: { release: '20261105-abc1234', builtAt: null, commit: 'abc1234' } });
    h = await read(unstamped);
    expect(Object.keys(h)).toEqual(['ok', 'uptime', 'games', 'release', 'builtAt', 'commit']);
    expect(h['builtAt']).toBeNull();
  });

  it('SA-46a: the link\'s state and the outbox depth, after the existing keys, only once their readers are registered', async () => {
    const d = await door({ build: { release: '20261018-abc1234', commit: 'abc1234' } });
    let state: { phase: string; closed: number | null; downS: number | null } = { phase: 'idle', closed: null, downS: 12 };
    let depth = 3;
    d.linkState(() => state);
    d.outboxDepth(() => depth);
    const read = async (): Promise<Record<string, unknown>> => JSON.parse((await httpGet(d, '/health')).body) as Record<string, unknown>;
    let h = await read();
    expect(h).toEqual({ ok: true, uptime: expect.any(Number), games: 0, release: '20261018-abc1234', commit: 'abc1234', linkPhase: 'idle', linkDownS: 12, outbox: 3 });
    expect(Object.keys(h)).toEqual(['ok', 'uptime', 'games', 'release', 'commit', 'linkPhase', 'linkDownS', 'outbox']);
    // the last close's code while not live; the existing keys stay first, in their order
    state = { phase: 'waiting', closed: 4003, downS: 0 };
    depth = 0;
    d.linked(false);
    d.placeable(false);
    d.outboxFailing(true);
    d.drain();
    h = await read();
    expect(Object.keys(h)).toEqual(['ok', 'uptime', 'games', 'release', 'commit', 'draining', 'placeable', 'link', 'outboxFailing', 'linkPhase', 'linkClosed', 'linkDownS', 'outbox']);
    expect(h).toMatchObject({ linkPhase: 'waiting', linkClosed: 4003, linkDownS: 0, outbox: 0 });
    // live: no close and no down time, whatever the reader still holds
    state = { phase: 'live', closed: 4003, downS: 7 };
    h = await read();
    expect(h).toMatchObject({ linkPhase: 'live', outbox: 0 });
    expect(h).not.toHaveProperty('linkClosed');
    expect(h).not.toHaveProperty('linkDownS');
  });

  it('/metrics: the loopback with no proxy header, or the bearer token; the door\'s counts', async () => {
    const d = await door();
    const m = await httpGet(d, '/metrics');
    expect(m.status).toBe(200);
    expect(m.body).toMatch(/^s2u_door_routes 0$/m);
    expect(m.body).toMatch(/^s2u_door_sockets 0$/m);
    expect(m.body).toMatch(/^s2u_door_refused_total\{reason="origin"\} 0$/m);
    expect(m.body).toMatch(/^s2u_door_limit_total\{limit="sockets_address"\} 0$/m);
    expect((await httpGet(d, '/metrics', { 'X-Forwarded-For': '203.0.113.9' })).status).toBe(403);
    const word = 'door-test-word';                          // the test's own, no secret
    const t = await door({ metricsToken: word });
    expect((await httpGet(t, '/metrics')).status).toBe(403);
    expect((await httpGet(t, '/metrics', { Authorization: `Bearer ${word}` })).status).toBe(200);
  });

  it('LATER 455 (OT.R84, PST-3; an adaptation): GET and HEAD /ping 204, no body, CORS and Timing-Allow-Origin, no-store', async () => {
    const d = await door();
    for (const method of ['GET', 'HEAD']) {
      const r = await httpAsk(d, '/ping', method, { Origin: 'https://door-a.example' });
      expect(r.status).toBe(204);
      expect(r.body).toBe('');
      expect(r.headers['access-control-allow-origin']).toBe('*');
      expect(r.headers['timing-allow-origin']).toBe('*');
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers['content-type']).toBeUndefined();
    }
    expect(DOOR_PING_PATH).toBe('/ping');
  });

  it('LATER 455: /ping by another method 405 (still CORS-readable); the path exact, as /health\'s', async () => {
    const d = await door();
    const post = await httpAsk(d, '/ping', 'POST');
    expect(post.status).toBe(405);
    expect(post.headers.allow).toBe('GET, HEAD');
    expect(post.headers['access-control-allow-origin']).toBe('*');
    expect((await httpGet(d, '/ping/')).status).toBe(404);
  });

  it('LATER 455 (PST-3): /ping spends the address\'s one request bucket -- 429 past it, another address its own', async () => {
    const d = await door({ limits: { httpRate: 0.001, httpBurst: 2 } });
    expect((await httpGet(d, '/ping')).status).toBe(204);
    expect((await httpGet(d, '/ping')).status).toBe(204);
    const third = await httpGet(d, '/ping');
    expect(third.status).toBe(429);
    expect(third.headers['access-control-allow-origin']).toBeUndefined();
    expect(d.stats().refused.http_rate).toBe(1);
    expect((await httpGet(d, '/ping', { 'X-Forwarded-For': '203.0.113.9' })).status).toBe(204);
  });

  it('a plain request for a game is 426; any other path 404', async () => {
    const d = await door();
    expect((await httpGet(d, '/g/7')).status).toBe(426);
    expect((await httpGet(d, '/ws')).status).toBe(404);
    expect((await httpGet(d, '/rooms')).status).toBe(404);
  });

  it('stop: the listener closed and every link let go', async () => {
    const s = await stub('s');
    const d = await door();
    d.route(1, s.port);
    const a = await attempt(url(d, '/g/1'));
    if (a.kind !== 'open') throw new Error('not open');
    const end = closed(a.ws);
    await d.stop();
    doors.splice(doors.indexOf(d), 1);
    expect((await end).code).toBe(1006);
    expect(d.stats().sockets).toBe(0);
    await until(() => s.sockets.size === 0);
  });
});

describe('SA-7b: the door\'s environment', () => {
  it('DOOR_PORT, DOOR_HOST, DOOR_TRUSTED_PROXIES, DOOR_CLOUDFLARE_RANGES, SOCKETS_PER_ADDRESS, HOST_CAP, METRICS_TOKEN', () => {
    expect(DOOR_PORT_DEFAULT).toBe(5343);
    expect(doorEnv({})).toEqual({ port: 5343, host: '127.0.0.1', fronts: ['127.0.0.0/8', '::1/128'], limits: { socketsTotal: 512 } });
    const e = doorEnv({
      DOOR_PORT: '5344', DOOR_HOST: '::', DOOR_TRUSTED_PROXIES: '192.0.2.0/24', DOOR_CLOUDFLARE_RANGES: '198.51.100.0/24',
      SOCKETS_PER_ADDRESS: '40', HOST_CAP: '4', METRICS_TOKEN: 'tok',
    });
    expect(e).toEqual({
      port: 5344, host: '::', fronts: ['127.0.0.0/8', '::1/128', '192.0.2.0/24'], cloudflare: ['198.51.100.0/24'],
      limits: { socketsPerAddress: 40, socketsTotal: 96 }, metricsToken: 'tok',
    });
    expect(() => doorEnv({ DOOR_PORT: 'x' })).toThrow(/DOOR_PORT/);
    expect(() => doorEnv({ DOOR_TRUSTED_PROXIES: 'nope' })).toThrow(/DOOR_TRUSTED_PROXIES/);
    expect(() => doorEnv({ DOOR_CLOUDFLARE_RANGES: 'nope' })).toThrow(/DOOR_CLOUDFLARE_RANGES/);
    expect(() => doorEnv({ HOST_CAP: '0' })).toThrow(/HOST_CAP/);
  });

  it("the aa2d306e00 review's close: a bad range is named by its setting and index, its text never echoed", () => {
    for (const setting of ['DOOR_TRUSTED_PROXIES', 'DOOR_CLOUDFLARE_RANGES'] as const) {
      let text = "(nothing thrown)";
      try { doorEnv({ [setting]: "192.0.2.0/24, 198.51.100.0/24, 203.0.113.7/99" }); } catch (e) { text = (e as Error).message; }
      expect(text).toBe(`${setting}: entry 3 is not a CIDR range`);
      expect(text).not.toContain("203.0.113.7");
    }
  });
});
