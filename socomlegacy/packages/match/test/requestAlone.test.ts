import { afterEach, describe, expect, it } from 'vitest';
import { request, type IncomingHttpHeaders } from 'node:http';
import { connect } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { PROTOCOL_VERSION } from '../../viewer/src/sim';
import { MatchServer, NO_DISC_SOURCE, type ServerOptions } from '../src/server';

/**
 * A request is answered alone (a server policy, no original): a handler that fails ends its own request with a plain
 * error and the server goes on. Real sockets against a real server; only the running match needs the fixtures' map
 * (skipped without them, said).
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const HAVE = fixture('RUN/MP72.ZDB') !== null && fixture('RUN/READERC.ZAR') !== null;

const servers: MatchServer[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.stop(); });

const MARK = 'text-that-must-stay-inside';
interface Got { status: number; body: string; headers: IncomingHttpHeaders; cut: boolean }

async function start(over: Partial<ServerOptions>): Promise<{ port: number; log: Record<string, unknown>[]; server: MatchServer }> {
  const log: Record<string, unknown>[] = [];
  const server = new MatchServer({ source: NO_DISC_SOURCE, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e: Record<string, unknown>) => { log.push(e); }, ...over });
  servers.push(server);
  return { port: await server.start(), log, server };
}

function ask(port: number, path: string, body?: string): Promise<Got> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST' }, (res) => {
      let text = '';
      const done = (cut: boolean): void => ok({ status: res.statusCode ?? 0, body: text, headers: res.headers, cut });
      res.on('data', (c: Buffer) => { text += c.toString('utf8'); });
      res.on('end', () => done(false));
      res.on('error', () => done(true));
    });
    req.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'ECONNRESET') ok({ status: 0, body: '', headers: {}, cut: true }); else fail(e); });
    req.end(body);
  });
}

type Handler = NonNullable<ServerOptions['http']>[number];
const direct: Handler = (req, res) => {
  if (req.url?.split('?')[0] !== '/direct') return false;
  res.setHeader('set-cookie', MARK);
  res.setHeader('access-control-allow-origin', 'https://page.test');
  throw new TypeError(MARK);
};
/** Takes every path no route before it took. */
const later: Handler = async (req) => { await new Promise((ok) => setTimeout(ok, 5)); throw new RangeError(`${MARK} ${req.url}`); };
const begun: Handler = (req, res) => {
  if (req.url !== '/begun') return false;
  res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '100' });
  res.write('half');
  throw new Error(MARK);
};
const ended: Handler = (req, res) => {
  if (req.url !== '/ended') return false;
  res.writeHead(200); res.end('whole');
  throw new Error(MARK);
};
const twice: Handler = (req, res) => {
  if (req.url !== '/twice') return false;
  res.writeHead(200); res.end('whole'); res.write('more');
  return true;
};

async function alive(port: number): Promise<void> { expect((await ask(port, '/health')).status).toBe(200); }

describe('a request that fails is answered alone', () => {
  it('a handler that fails at once: 500, nothing of the error out, the next request served', async () => {
    const { port, log } = await start({ http: [direct] });
    const got = await ask(port, '/direct?key=1');
    expect(got.status).toBe(500);
    expect(got.body).toBe('');
    expect(got.headers['set-cookie']).toBeUndefined();
    expect(got.headers['cache-control']).toBe('no-store');
    expect(got.headers['access-control-allow-origin']).toBe('https://page.test');   // so a page can read the status
    await alive(port);
    expect(log).toContainEqual({ level: 'error', msg: 'request failed', error: 'TypeError', route: '/direct' });
    expect(JSON.stringify(log)).not.toContain(MARK);
  });

  it('a handler whose handed-back work fails: the same, answered while the body is still on its way', async () => {
    const { port, log } = await start({ http: [later] });
    const status = await new Promise<number>((ok, fail) => {
      const req = request({ host: '127.0.0.1', port, path: '/later', method: 'POST', headers: { 'content-length': '500' } }, (res) => { res.resume(); ok(res.statusCode ?? 0); req.destroy(); });
      req.on('error', fail);
      req.write('x'.repeat(100));                                // the rest is never sent: the answer does not wait for it
    });
    expect(status).toBe(500);
    await alive(port);
    expect(log).toContainEqual({ level: 'error', msg: 'request failed', error: 'RangeError', route: '/later' });
    expect(JSON.stringify(log)).not.toContain(MARK);
  });

  it('the log has the first part of the path only', async () => {
    const { port, log } = await start({ http: [later] });
    expect((await ask(port, `/later/${MARK}?key=${MARK}`)).status).toBe(500);
    expect(log.filter((e) => e['msg'] === 'request failed')).toEqual([{ level: 'error', msg: 'request failed', error: 'RangeError', route: '/later' }]);
  });

  it('an answer already begun is ended, never begun again; a finished one stays as it is', async () => {
    const { port } = await start({ http: [begun, ended, twice] });
    const half = await ask(port, '/begun');
    expect(half.cut).toBe(true);                                 // its connection closed: before or after the first part arrived
    expect([0, 200]).toContain(half.status);
    expect(half.body).not.toContain(MARK);
    expect(await ask(port, '/ended')).toMatchObject({ status: 200, body: 'whole', cut: false });
    expect(await ask(port, '/twice')).toMatchObject({ status: 200, body: 'whole' });
    await alive(port);
  });

  it('an open game socket stays open and answered through failing requests', async () => {
    const { port } = await start({ http: [direct, begun, later] });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((ok, fail) => { ws.once('open', () => ok()); ws.once('error', fail); });
    for (const path of ['/direct', '/begun', '/later']) await ask(port, path);
    const pong = new Promise<void>((ok) => ws.once('pong', () => ok()));
    ws.ping();
    await pong;
    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.terminate();
  });

  it('an upgrade that fails ends its own socket, nothing of it stays counted, and the next one opens', async () => {
    const { port, log, server } = await start({});
    const inner = server as unknown as { connect: (...a: unknown[]) => void };
    const was = inner.connect;
    inner.connect = (...a) => { was.apply(server, a); throw new TypeError(MARK); };   // after the real one counted it
    await new Promise<void>((ok) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      ws.on('error', () => undefined);
      ws.on('close', () => ok());
    });
    inner.connect = was;
    await alive(port);
    await expect.poll(async () => (await ask(port, '/metrics')).body).toMatch(/^s2u_connections 0$/m);
    expect((await ask(port, '/metrics')).body).toMatch(/^s2u_connection_addresses 0$/m);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((ok, fail) => { ws.once('open', () => ok()); ws.once('error', fail); });
    ws.terminate();
    expect(log).toContainEqual({ level: 'error', msg: 'upgrade failed', error: 'TypeError' });
    expect(JSON.stringify(log)).not.toContain(MARK);
  });

  it('a caller gone before the failure harms nothing', async () => {
    const { port, log } = await start({ http: [later] });
    await new Promise<void>((ok) => { const s = connect(port, '127.0.0.1', () => { s.write('GET /gone HTTP/1.1\r\nhost: x\r\n\r\n', () => { s.destroy(); ok(); }); }); });
    await expect.poll(() => log.some((e) => e['msg'] === 'request failed')).toBe(true);
    await alive(port);
  });
});

describe.skipIf(!HAVE)(`a running match through failing requests (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, () => {
  it('the seated player keeps the seat and goes on receiving the match', async () => {
    const { port } = await start({ source: new FsAssetSource(FIXTURES), http: [direct, begun, later] });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    let welcomed = false, frames = 0, closed = false;
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Tester', map: 'MP72', rules: 'respawn' })));
    ws.on('message', (data, binary) => { if (binary) frames++; else if ((JSON.parse(String(data)) as { type?: string }).type === 'welcome') welcomed = true; });
    ws.on('close', () => { closed = true; });
    await expect.poll(() => welcomed && frames > 0, { timeout: 30_000 }).toBe(true);
    for (const path of ['/direct', '/begun', '/later']) await ask(port, path);
    const before = frames;
    await expect.poll(() => frames, { timeout: 10_000 }).toBeGreaterThan(before + 5);
    expect(closed).toBe(false);
    ws.terminate();
  }, 60_000);
});
