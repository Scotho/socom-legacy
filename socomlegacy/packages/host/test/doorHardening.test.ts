import { afterEach, describe, expect, it } from 'vitest';
import { get } from 'node:http';
import { connect } from 'node:net';
import { WebSocket } from 'ws';
import { Duplex } from 'node:stream';
import { DOOR_ENDED_MAX_PAYLOAD, DOOR_MAX_HEADERS, DOOR_NODE_MAX_HEADERS, doorEnv, refuseDoorUpgrade, startDoor, type Door, type DoorOptions } from '../src/door';
import { attempt, rawUpgrade, rawValues, startStubMatch, until, type StubMatch } from './helpers/stubMatch';

/**
 * SA-7b's adversarial review (2026-10-18, FAIL high; product track): the door's hardening, each finding held by a test.
 * (1) Node 22.23 answers 431 itself when the header count exceeds `maxHeadersCount` and never calls the handler. The door's
 * count sits above `DOOR_MAX_HEADERS` so the handler sees the request and refuses 431 at the cut: a client's junk headers
 * cannot push the door's `X-Forwarded-For` (or a trusted front's own) past it. (2) A refused upgrade is
 * destroyed once its answer is flushed (or after a bound), every refusal spends the address's bucket, and `stop` lets
 * every upgraded socket go. (3) A link the process closed is let go though the page holds its half open. (4) The
 * ended-games answer takes no compression and only a close-sized frame. (5) The log names the Cloudflare table's
 * source truly. (7) A slow reader holds the door's buffers to the streams' marks: the backlog stays in the process.
 * (8) #317's two holes, on the door's refusal (main's `refuseUpgrade`, `match/src/server.ts`, B69): an error during or
 * before the flush is held and the stream destroyed; a client's reset throws nothing and the next refusal is answered.
 * Over the loopback, port 0; every server here is the test's own.
 */

const doors: Door[] = [];
const stubs: StubMatch[] = [];

afterEach(async () => {
  for (const d of doors.splice(0)) await d.stop();
  for (const s of stubs.splice(0)) await s.stop();
});

const door = async (o: Partial<DoorOptions> = {}): Promise<Door> => {
  const d = await startDoor({ port: 0, host: '127.0.0.1', log: () => undefined, ...o });
  doors.push(d);
  return d;
};
const stub = async (): Promise<StubMatch> => {
  const s = await startStubMatch('s');
  stubs.push(s);
  return s;
};
const url = (d: Door, path: string): string => `ws://127.0.0.1:${d.port}${path}`;
const junk = (n: number): Record<string, string> => Object.fromEntries(Array.from({ length: n }, (_, i) => [`A-${i}`, 'x']));
const statusOf = (response: string): number => Number(/^HTTP\/1\.1 (\d{3})/.exec(response)?.[1] ?? 0);
const within = <T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> =>
  Promise.race([p, new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms))]);

describe('SA-7b review (1): the header cut', () => {
  it('a request whose headers reach DOOR_MAX_HEADERS is refused 431; nothing reaches the process', async () => {
    const s = await stub();
    const d = await door();
    d.route(7, s.port);
    expect(DOOR_MAX_HEADERS).toBe(100);
    expect(DOOR_NODE_MAX_HEADERS).toBeGreaterThan(DOOR_MAX_HEADERS);
    expect(await attempt(url(d, '/g/7'), { headers: junk(1000) })).toEqual({ kind: 'refused', status: 431 });
    expect(s.upgrades).toEqual([]);
  });

  it('a trusted front\'s X-Forwarded-For after 1000 others is refused 431, never silently ignored', async () => {
    const s = await stub();
    const d = await door();
    d.route(7, s.port);
    expect(await attempt(url(d, '/g/7'), { headers: { ...junk(1000), 'X-Forwarded-For': '203.0.113.9' } })).toEqual({ kind: 'refused', status: 431 });
    expect(await attempt(url(d, '/g/7'), { headers: { ...junk(1000), 'CF-Connecting-IP': '198.51.100.1' } })).toEqual({ kind: 'refused', status: 431 });
    expect(s.upgrades).toEqual([]);
  });

  it('under the cut: the door\'s X-Forwarded-For is the first header the process reads, and the only one', async () => {
    const s = await stub();
    const d = await door();
    d.route(7, s.port);
    const a = await attempt(url(d, '/g/7'), { headers: { ...junk(DOOR_MAX_HEADERS - 20), 'X-Forwarded-For': '203.0.113.9' } });
    expect(a.kind).toBe('open');
    const raw = s.upgrades[0]!.rawHeaders;
    expect(raw[0]!.toLowerCase()).toBe('x-forwarded-for');
    expect(rawValues(raw, 'x-forwarded-for')).toEqual(['203.0.113.9']);
  });

  it('a plain request past the cut is refused too: 431 by the door, or 400 by Node when the cut took its Host', async () => {
    const d = await door();
    // Host first, the junk after: the door's handler sees the cut and answers 431.
    const raw = connect({ port: d.port, host: '127.0.0.1' });
    raw.write(`GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n${Object.keys(junk(1000)).map((k) => `${k}: x\r\n`).join('')}\r\n`);
    const first = await new Promise<string>((resolve) => raw.once('data', (b: Buffer) => resolve(b.toString('latin1'))));
    raw.destroy();
    expect(statusOf(first)).toBe(431);
    // Node's client writes Host among the headers. With the count above the cut the door sees them and answers 431.
    // A Node that still drops Host past the count answers 400 for the missing Host before the handler.
    const status = await new Promise<number>((resolve, reject) => {
      const req = get({ host: '127.0.0.1', port: d.port, path: '/health', headers: junk(1000) }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on('error', reject);
    });
    expect([431, 400]).toContain(status);
  });
});

describe('SA-7b review (2): a refused upgrade is let go', () => {
  it('a refused client holding its half open is closed by the door within a bound', async () => {
    const d = await door();
    for (const path of ['/nope', '/g/7']) {
      const r = rawUpgrade(d.port, path, { halfOpen: true });
      expect(statusOf(await r.response)).toBe(404);
      expect(await within(r.ended, 2000)).not.toBe('timeout');
    }
    const origin = await door({ allowedOrigins: ['https://socom2legacy.com'] });
    const r = rawUpgrade(origin.port, '/g/7', { halfOpen: true, headers: { Origin: 'https://evil.example' } });
    expect(statusOf(await r.response)).toBe(403);
    expect(await within(r.ended, 2000)).not.toBe('timeout');
    await until(() => d.stats().upgrades === 0 && origin.stats().upgrades === 0);
  });

  it('stop() resolves with refused clients still holding their half open', async () => {
    const d = await door();
    const held = Array.from({ length: 5 }, () => rawUpgrade(d.port, '/nope', { halfOpen: true }));
    for (const r of held) expect(statusOf(await r.response)).toBe(404);
    expect(await within(d.stop(), 3000)).not.toBe('timeout');
    doors.splice(doors.indexOf(d), 1);
    for (const r of held) r.socket.destroy();
  });

  it('every refusal spends the address\'s bucket: refused upgrades from one address meet it', async () => {
    const d = await door({ limits: { httpRate: 0.001, httpBurst: 3 }, allowedOrigins: ['https://socom2legacy.com'] });
    const statuses: number[] = [];
    for (const [path, headers] of [['/nope', {}], ['/g/abc', {}], ['/g/7', { Origin: 'https://evil.example' }], ['/nope', {}], ['/g/7', {}]] as const) {
      const r = rawUpgrade(d.port, path, { headers: { ...headers } });
      statuses.push(statusOf(await r.response));
      r.socket.destroy();
    }
    expect(statuses).toEqual([404, 404, 403, 503, 503]);
    expect(d.stats().refused.http_rate).toBe(2);
  });
});

describe('SA-7b review (3): a link the process closed', () => {
  it('is let go within a bound though the page holds its half open; the counts come back', async () => {
    const s = await stub();
    const d = await door({ lingerMs: 200 });
    d.route(7, s.port);
    const r = rawUpgrade(d.port, '/g/7', { halfOpen: true });
    expect(statusOf(await r.response)).toBe(101);
    await until(() => s.sockets.size === 1);
    expect(d.stats().sockets).toBe(1);
    for (const ws of s.sockets) ws.terminate();
    await until(() => d.stats().sockets === 0 && d.stats().upgrades === 0, 2000);
    expect(await within(r.ended, 2000)).not.toBe('timeout');
    r.socket.destroy();
  });
});

describe('SA-7b review (4): the ended-games answer', () => {
  it('negotiates no compression and closes 4007', async () => {
    const d = await door();
    d.ended(9);
    const seen = await new Promise<{ extensions: string; code: number }>((resolve) => {
      const ws = new WebSocket(url(d, '/g/9'));            // ws offers permessage-deflate by default
      let extensions = '';
      ws.on('open', () => { extensions = ws.extensions; });
      ws.on('close', (code) => resolve({ extensions, code }));
      ws.on('error', () => undefined);
    });
    expect(seen).toEqual({ extensions: '', code: 4007 });
  });

  it('reads no frame past DOOR_ENDED_MAX_PAYLOAD: a larger one is the frame-size refusal (the page still sees the 4007 sent first)', async () => {
    const d = await door();
    d.ended(9);
    expect(DOOR_ENDED_MAX_PAYLOAD).toBe(125);
    const code = await new Promise<number>((resolve) => {
      const ws = new WebSocket(url(d, '/g/9'));
      ws.on('open', () => ws.send(Buffer.alloc(DOOR_ENDED_MAX_PAYLOAD + 75, 1)));
      ws.on('close', (c) => resolve(c));
      ws.on('error', () => undefined);
    });
    expect(code).toBe(4007);
    await until(() => d.stats().refused.frame_size === 1);
  });

  it('an ended-game socket that never answers the close is let go within the linger, not ws\'s 30 s', async () => {
    const d = await door({ lingerMs: 200 });
    d.ended(9);
    const r = rawUpgrade(d.port, '/g/9', { halfOpen: true });
    expect(statusOf(await r.response)).toBe(101);
    await until(() => d.stats().upgrades === 0, 1500);
    expect(await within(r.ended, 1500)).not.toBe('timeout');
    r.socket.destroy();
  });
});

describe('SA-7b re-review (1): a request at the header cut is refused before the bucket', () => {
  it('cut requests from behind a front leave the front\'s (the loopback\'s) bucket untouched', async () => {
    const d = await door({ limits: { httpRate: 0.001, httpBurst: 5 } });
    for (let i = 0; i < 6; i++) {
      const r = rawUpgrade(d.port, '/g/7', { headers: { ...junk(DOOR_MAX_HEADERS), 'X-Forwarded-For': '203.0.113.9' } });
      expect(statusOf(await r.response)).toBe(431);
      r.socket.destroy();
    }
    expect(d.stats().refused.headers).toBe(6);
    expect(d.stats().refused.http_rate).toBe(0);
    const health = await new Promise<number>((resolve, reject) => {
      const req = get({ host: '127.0.0.1', port: d.port, path: '/health' }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on('error', reject);
    });
    expect(health).toBe(200);
  });
});

describe('SA-7b review (5): the log names the Cloudflare table\'s source truly', () => {
  it('"built-in" unless DOOR_CLOUDFLARE_RANGES is set; doorEnv passes a table only when it is', async () => {
    const lines: Record<string, unknown>[] = [];
    await door({ log: (l) => { lines.push(l); }, ...doorEnv({}), port: 0 });
    await door({ log: (l) => { lines.push(l); }, ...doorEnv({ DOOR_CLOUDFLARE_RANGES: '198.51.100.0/24' }), port: 0 });
    expect(lines.filter((l) => l['msg'] === 'door listening').map((l) => l['cloudflareRanges'])).toEqual(['built-in', 'override']);
    expect('cloudflare' in doorEnv({})).toBe(false);
    expect('cloudflare' in doorEnv({ DOOR_CLOUDFLARE_RANGES: '  ' })).toBe(false);
  });
});

describe("the ad6e4de827 review's close: the door's start line and its listen error carry no address (DOOR_HOST is the operator's own)", () => {
  it("the start line says loopback and the port, never the host", async () => {
    const lines: Record<string, unknown>[] = [];
    const d = await door({ log: (l) => { lines.push(l); } });                          // host 127.0.0.1, port 0
    const start = lines.find((l) => l['msg'] === 'door listening')!;
    expect(start['bind']).toBe('loopback');
    expect(start['port']).toBe(d.port);
    expect('host' in start).toBe(false);
    expect(JSON.stringify(start)).not.toContain('127.0.0.1');
  });

  it("a listen that fails is told by its code only, never the address and port Node puts in its message", async () => {
    const marker = '203.0.113.7';                                                       // no interface of this box holds it
    let err: (Error & { code?: string }) | null = null;
    try { await door({ host: marker }); } catch (e) { err = e as Error & { code?: string }; }
    expect(err).not.toBeNull();
    expect(err!.message).toMatch(/^door: listen failed: E[A-Z]+$/);
    expect(err!.message).toContain(err!.code!);
    expect(err!.message).not.toContain(marker);
  });
});

describe('SA-7b review (7): backpressure', () => {
  it('a page that stops reading holds the door\'s buffers to the streams\' marks; the backlog stays in the process', async () => {
    const s = await stub();
    const d = await door();
    d.route(7, s.port);
    const r = rawUpgrade(d.port, '/g/7');
    expect(statusOf(await r.response)).toBe(101);
    r.socket.pause();                                       // the page reads nothing more
    await until(() => s.sockets.size === 1);
    const ws = [...s.sockets][0]!;
    for (let i = 0; i < 48; i++) ws.send(Buffer.alloc(1024 * 1024, 7), { binary: true });
    await until(() => ws.bufferedAmount > 0, 10_000);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(d.stats().buffered).toBeLessThan(1024 * 1024);
    r.socket.destroy();
  }, 20_000);
});

describe('SA-7b review (8): #317 on the door -- a refusal holds its stream\'s errors', () => {
  const holding = async (body: () => Promise<void>): Promise<unknown[]> => {
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown): void => { uncaught.push(e); };
    process.on('uncaughtException', onUncaught);
    try { await body(); } finally { process.off('uncaughtException', onUncaught); }
    return uncaught;
  };

  it('a stream that errors before its refusal flushes ends destroyed, and nothing reaches the process', async () => {
    // A socket whose write never completes and then errors -- a reset arriving before the answer is written.
    const stuck = new Duplex({ read() {}, write(_chunk, _enc, done) { setTimeout(() => done(new Error('ECONNRESET')), 10); } });
    expect(await holding(async () => {
      refuseDoorUpgrade(stuck, 403, 2000);
      await new Promise((ok) => setTimeout(ok, 100));
    })).toEqual([]);
    expect(stuck.destroyed).toBe(true);
  });

  it('a stream that errors outright, before any write completes, is destroyed and the error is held', async () => {
    const s = new Duplex({ read() {}, write(_c, _e, done) { setTimeout(done, 50); } });
    expect(await holding(async () => {
      refuseDoorUpgrade(s, 503, 2000);
      s.emit('error', new Error('ECONNRESET'));
      await new Promise((ok) => setTimeout(ok, 100));
    })).toEqual([]);
    expect(s.destroyed).toBe(true);
  });

  it('a stream whose write never completes is destroyed at the linger', async () => {
    const never = new Duplex({ read() {}, write() { /* the answer never leaves */ } });
    refuseDoorUpgrade(never, 404, 100);
    await new Promise((ok) => setTimeout(ok, 250));
    expect(never.destroyed).toBe(true);
  });

  it('a client resetting a refused upgrade throws nothing on the door, and the door answers the next one', async () => {
    const d = await door({ allowedOrigins: ['https://socom2legacy.com'] });
    expect(await holding(async () => {
      const r = rawUpgrade(d.port, '/g/7', { halfOpen: true, headers: { Origin: 'https://evil.example' } });
      expect(statusOf(await r.response)).toBe(403);
      r.socket.resetAndDestroy();                    // an RST, not a FIN
      await new Promise((ok) => setTimeout(ok, 300));
      const next = rawUpgrade(d.port, '/nope');
      expect(statusOf(await next.response)).toBe(404);
      next.socket.destroy();
    })).toEqual([]);
    await until(() => d.stats().upgrades === 0);
  });
});
