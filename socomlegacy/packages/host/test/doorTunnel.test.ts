import { afterEach, describe, expect, it } from 'vitest';
import { createServer, get, request, type IncomingMessage, type Server } from 'node:http';
import type { AssetSource } from '@s2u/archive';
import { WebSocket } from 'ws';
import { MatchServer } from '../../match/src/server';
import { VOICE_REPORT_PATH } from '../../match/src/reportBounds';
import { doorEnv, startDoor, type Door, type DoorOptions } from '../src/door';
import { CLOUDFLARE_REQUEST_HEADERS, DOOR_FRONT_ADAPTATION, doorFront } from '../src/doorAddress';
import { attempt, rawValues, startStubMatch, until, type StubMatch } from './helpers/stubMatch';
import { startTunnelFront, type TunnelFront, type TunnelFrontMode } from './helpers/tunnelFront';

/**
 * SA-12b TUNNEL-FORM (the server split, SA.R15, SA.R25; product track, an adaptation: no original had community hosts):
 * **the door behind a Cloudflare tunnel**, `cloudflared` on the loopback the supervisor shares with it, measured against
 * a stand-in front (`helpers/tunnelFront.ts`: what Cloudflare documents its edge and `cloudflared` send; the real tunnel
 * is the owner's check). Under `DOOR_FRONT=tunnel` (`DOOR_FRONT_ADAPTATION`): `CF-Connecting-IP` is read first from a
 * front; a game's upgrade from a front without a valid one is refused (`front`, before the bucket); any other request
 * from a front carrying a proxy's or Cloudflare's header without one is refused; `/metrics` is refused to any request
 * carrying Cloudflare's headers, the bearer's included. Unset or `caddy`: today's rule (`doorAddress.ts`), unchanged.
 * Documentation addresses throughout (RFC 5737); every server is the test's own, on the loopback, port 0.
 */

const doors: Door[] = [];
const stubs: StubMatch[] = [];
const fronts: TunnelFront[] = [];
const servers: MatchServer[] = [];
const fakes: Server[] = [];

afterEach(async () => {
  for (const f of fronts.splice(0)) await f.stop();
  for (const d of doors.splice(0)) await d.stop();
  for (const s of stubs.splice(0)) await s.stop();
  for (const s of servers.splice(0)) await s.stop();
  for (const s of fakes.splice(0)) await new Promise<void>((r) => s.close(() => r()));
});

const A = '198.51.100.10';
const B = '203.0.113.20';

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
const front = async (d: Door, mode?: TunnelFrontMode): Promise<TunnelFront> => {
  const f = await startTunnelFront({ door: d.port, ...(mode ? { mode } : {}) });
  fronts.push(f);
  return f;
};
const via = (f: TunnelFront, path: string): string => `ws://127.0.0.1:${f.port}${path}`;
const visitor = (ip: string, more: Record<string, string> = {}): { headers: Record<string, string> } => ({ headers: { 'X-Test-Visitor': ip, ...more } });

/** The one `X-Forwarded-For` the door wrote to the game's process for its last upgrade. */
const lastXff = (s: StubMatch): string[] => rawValues(s.upgrades.at(-1)!.rawHeaders, 'x-forwarded-for');

function httpGet(port: number, path: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, headers, agent: false }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); }).on('error', reject);
  });
}

describe('SA-12b: DOOR_FRONT, the door\'s front (DOOR_FRONT_ADAPTATION)', () => {
  it('caddy or tunnel; unset or empty is caddy (today\'s rule); anything else throws, naming the variable', () => {
    expect(DOOR_FRONT_ADAPTATION).toEqual(['caddy', 'tunnel']);
    expect(doorFront(undefined)).toBe('caddy');
    expect(doorFront('')).toBe('caddy');
    expect(doorFront('caddy')).toBe('caddy');
    expect(doorFront('tunnel')).toBe('tunnel');
    expect(() => doorFront('cloudflared')).toThrow(/DOOR_FRONT/);
    expect(() => doorFront('Tunnel')).toThrow(/DOOR_FRONT/);
  });

  it('doorEnv: DOOR_FRONT=tunnel sets the door\'s front; unset or caddy leaves the options as they were', () => {
    expect(doorEnv({ DOOR_FRONT: 'tunnel' })).toMatchObject({ front: 'tunnel' });
    expect('front' in doorEnv({})).toBe(false);
    expect('front' in doorEnv({ DOOR_FRONT: 'caddy' })).toBe(false);
    expect(() => doorEnv({ DOOR_FRONT: 'nope' })).toThrow(/DOOR_FRONT/);
  });

  it('Cloudflare\'s request headers, as the door names them (lower case; CF-Connecting-IP among them)', () => {
    expect(CLOUDFLARE_REQUEST_HEADERS).toContain('cf-connecting-ip');
    expect(CLOUDFLARE_REQUEST_HEADERS).toContain('cf-ray');
    for (const h of CLOUDFLARE_REQUEST_HEADERS) expect(h).toBe(h.toLowerCase());
  });
});

describe('SA-12b: behind the stand-in tunnel, each visitor is their own address', () => {
  for (const front_ of ['caddy', 'tunnel'] as const) {
    it(`${front_}: two visitors reach the game's process as two addresses; a visitor's own headers move nothing`, async () => {
      const s = await stub('s');
      const d = await door(front_ === 'tunnel' ? { front: 'tunnel' } : {});
      d.route(1, s.port);
      const f = await front(d);
      expect(await attempt(via(f, '/g/1'), visitor(A))).toMatchObject({ kind: 'open' });
      expect(lastXff(s)).toEqual([A]);
      expect(await attempt(via(f, '/g/1'), visitor(B))).toMatchObject({ kind: 'open' });
      expect(lastXff(s)).toEqual([B]);
      // A visitor's own X-Forwarded-For and CF-Connecting-IP: the edge appends after the one and replaces the other.
      expect(await attempt(via(f, '/g/1'), visitor(A, { 'X-Forwarded-For': '192.0.2.66', 'CF-Connecting-IP': '192.0.2.77' }))).toMatchObject({ kind: 'open' });
      expect(lastXff(s)).toEqual([A]);
      expect(d.stats().addresses).toBe(2);
    });
  }

  it('tunnel: the per-address socket cap counts each visitor apart', async () => {
    const s = await stub('s');
    const d = await door({ front: 'tunnel', limits: { socketsPerAddress: 2 } });
    d.route(1, s.port);
    const f = await front(d);
    expect((await attempt(via(f, '/g/1'), visitor(A))).kind).toBe('open');
    expect((await attempt(via(f, '/g/1'), visitor(A))).kind).toBe('open');
    expect(await attempt(via(f, '/g/1'), visitor(A))).toEqual({ kind: 'refused', status: 503 });
    expect((await attempt(via(f, '/g/1'), visitor(B))).kind).toBe('open');
    expect(d.stats().refused.sockets_address).toBe(1);
  });

  it('tunnel: the request bucket is each visitor\'s own', async () => {
    const d = await door({ front: 'tunnel', limits: { httpRate: 0.001, httpBurst: 2 } });
    const f = await front(d);
    expect(await httpGet(f.port, '/health', { 'X-Test-Visitor': A })).toBe(200);
    expect(await httpGet(f.port, '/health', { 'X-Test-Visitor': A })).toBe(200);
    expect(await httpGet(f.port, '/health', { 'X-Test-Visitor': A })).toBe(429);
    expect(await httpGet(f.port, '/health', { 'X-Test-Visitor': B })).toBe(200);
  });

  it('tunnel: a voice report reaches the game\'s process with the visitor\'s address', async () => {
    const got: string[][] = [];
    const fake = createServer((req: IncomingMessage, res) => { got.push(rawValues(req.rawHeaders, 'x-forwarded-for')); req.resume(); req.on('end', () => { res.writeHead(204); res.end(); }); });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    fakes.push(fake);
    const port = (fake.address() as { port: number }).port;
    const d = await door({ front: 'tunnel', voiceReport: true });
    d.route(5, port);
    const f = await front(d);
    const body = '{"kind":"voice"}';
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: f.port, path: `/g/5${VOICE_REPORT_PATH}`, method: 'POST', agent: false,
        headers: { 'X-Test-Visitor': B, 'content-type': 'text/plain', 'content-length': String(body.length) } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
      req.on('error', reject);
      req.end(body);
    });
    expect(status).toBe(204);
    expect(got).toEqual([[B]]);
  });

  it('tunnel: today\'s MatchServer behind the door keys the socket on the visitor (the vote ban\'s key, room.ts banned)', async () => {
    const lines: Record<string, unknown>[] = [];
    const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, trustProxy: true, log: (l) => { lines.push(l); } });
    servers.push(server);
    const port = await server.start();
    const d = await door({ front: 'tunnel' });
    d.route(12, port);
    const f = await front(d);
    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const w = new WebSocket(via(f, '/g/12'), visitor(A, { 'X-Forwarded-For': '192.0.2.66' }));
      w.once('open', () => resolve(w));
      w.once('error', reject);
    });
    ws.close(1000);
    await until(() => lines.some((l) => l['msg'] === 'closed before welcome'));
    expect(lines.find((l) => l['msg'] === 'closed before welcome')!['address']).toBe(A);
  });
});

describe('SA-12b: what only the tunnel form refuses', () => {
  it('a front appending its own peer after the visitor: tunnel reads CF-Connecting-IP first; caddy\'s rule would key everyone on the loopback', async () => {
    const s = await stub('s');
    const t = await door({ front: 'tunnel' });
    t.route(1, s.port);
    expect(await attempt(via(await front(t, 'appends-loopback'), '/g/1'), visitor(A))).toMatchObject({ kind: 'open' });
    expect(lastXff(s)).toEqual([A]);
    const c = await door();
    c.route(1, s.port);
    expect(await attempt(via(await front(c, 'appends-loopback'), '/g/1'), visitor(A))).toMatchObject({ kind: 'open' });
    expect(lastXff(s)).toEqual(['127.0.0.1']);                      // the hazard the tunnel form closes
  });

  it('the zone strips the visitor\'s address: the game\'s upgrade refused 403 before the bucket, counted front, warned once', async () => {
    const lines: Record<string, unknown>[] = [];
    const s = await stub('s');
    const d = await door({ front: 'tunnel', log: (l) => { lines.push(l); }, limits: { httpRate: 0.001, httpBurst: 1 } });
    d.route(1, s.port);
    const f = await front(d, 'stripped');
    expect(await attempt(via(f, '/g/1'), visitor(A))).toEqual({ kind: 'refused', status: 403 });
    expect(await attempt(via(f, '/g/1'), visitor(B))).toEqual({ kind: 'refused', status: 403 });
    expect(s.upgrades).toEqual([]);
    expect(d.stats().refused.front).toBe(2);
    expect(d.stats().refused.http_rate).toBe(0);                    // unmetered: the box's own bucket is never spent
    expect(lines.filter((l) => l['level'] === 'warn' && /CF-Connecting-IP/.test(String(l['msg'])))).toHaveLength(1);
    // Its other requests too (they would share the loopback's address); the box's own header-less /health still answers.
    expect(await httpGet(f.port, '/health', { 'X-Test-Visitor': A })).toBe(403);
    expect(await httpGet(d.port, '/health')).toBe(200);
  });

  it('the two refusals warn apart: a box upgrade refused first leaves the stripped edge\'s own warning to come', async () => {
    const lines: Record<string, unknown>[] = [];
    const s = await stub('s');
    const d = await door({ front: 'tunnel', log: (l) => { lines.push(l); } });
    d.route(1, s.port);
    const warns = (re: RegExp): Record<string, unknown>[] => lines.filter((l) => l['level'] === 'warn' && re.test(String(l['msg'])));
    expect(await attempt(`ws://127.0.0.1:${d.port}/g/1`)).toEqual({ kind: 'refused', status: 403 });
    expect(await attempt(`ws://127.0.0.1:${d.port}/g/1`)).toEqual({ kind: 'refused', status: 403 });
    expect(warns(/upgrade from the box itself/)).toHaveLength(1);
    expect(warns(/without CF-Connecting-IP/)).toHaveLength(0);
    const f = await front(d, 'stripped');
    expect(await attempt(via(f, '/g/1'), visitor(A))).toEqual({ kind: 'refused', status: 403 });
    expect(await attempt(via(f, '/g/1'), visitor(B))).toEqual({ kind: 'refused', status: 403 });
    expect(warns(/without CF-Connecting-IP/)).toHaveLength(1);
    expect(warns(/upgrade from the box itself/)).toHaveLength(1);
    expect(d.stats().refused.front).toBe(4);
  });

  it('a game\'s upgrade from the box itself (the loopback, no header) is refused under tunnel; caddy keeps it', async () => {
    const s = await stub('s');
    const t = await door({ front: 'tunnel' });
    t.route(1, s.port);
    expect(await attempt(`ws://127.0.0.1:${t.port}/g/1`)).toEqual({ kind: 'refused', status: 403 });
    expect(await attempt(`ws://127.0.0.1:${t.port}/g/1`, { headers: { 'X-Forwarded-For': A } })).toEqual({ kind: 'refused', status: 403 });
    const c = await door();
    c.route(1, s.port);
    expect(await attempt(`ws://127.0.0.1:${c.port}/g/1`)).toMatchObject({ kind: 'open' });
  });

  it('a peer that is no trusted front is its own address under tunnel too (no header read, nothing refused for it)', async () => {
    const s = await stub('s');
    const d = await door({ front: 'tunnel', fronts: [] });
    d.route(1, s.port);
    expect(await attempt(`ws://127.0.0.1:${d.port}/g/1`, { headers: { 'CF-Connecting-IP': A } })).toMatchObject({ kind: 'open' });
    expect(lastXff(s)).toEqual(['127.0.0.1']);
  });

  it('/metrics: refused through the tunnel, the bearer\'s included; the box\'s own request answered', async () => {
    const word = 'door-tunnel-test-word';                           // the test's own, no secret
    const d = await door({ front: 'tunnel', metricsToken: word });
    const f = await front(d);
    expect(await httpGet(f.port, '/metrics', { 'X-Test-Visitor': A, Authorization: `Bearer ${word}` })).toBe(403);
    expect(await httpGet(f.port, '/metrics', { 'X-Test-Visitor': A })).toBe(403);
    expect(await httpGet(d.port, '/metrics', { Authorization: `Bearer ${word}` })).toBe(200);
    // Any one of Cloudflare's headers is enough: here without CF-Connecting-IP, so the front's refusal comes first.
    expect(await httpGet(d.port, '/metrics', { Authorization: `Bearer ${word}`, 'CF-Ray': '0-TST' })).toBe(403);
    const open = await door({ front: 'tunnel' });
    expect(await httpGet(open.port, '/metrics')).toBe(200);
    expect(d.stats().refused.metrics).toBe(2);
    expect(d.stats().refused.front).toBe(1);
  });

  it('caddy (unset): the bearer still opens /metrics with Cloudflare\'s headers, as today', async () => {
    const word = 'door-tunnel-test-word';
    const d = await door({ metricsToken: word });
    expect(await httpGet(d.port, '/metrics', { Authorization: `Bearer ${word}`, 'CF-Ray': '0-TST' })).toBe(200);
  });
});
