import { describe, expect, it } from 'vitest';
import { connect, type Socket } from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { AssetSource } from '@s2u/archive';
import { WebSocket, WebSocketServer } from 'ws';
import { MatchServer, type ServerOptions } from '../src/server';

/**
 * SA-7c (the server split; product track, an adaptation): the match server's `upgrades` -- an upgrade on a path another
 * part of the process owns (central's `/hosts/control`) is handed to its owner on the same listener, after the
 * address's request bucket (metered as every upgrade is), its errors held from the hand-over's own tick (#317's lesson),
 * a path no owner claims refused with `refuseUpgrade`, and every socket handed over let go by `stop()`. With no `upgrades`
 * a path other than `/ws` is destroyed at once, exactly as before. Everything here is on 127.0.0.1 port 0 and stopped by
 * the test that started it.
 */

const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };
const CLOSE_BOUND_MS = 2000;
const STOP_BOUND_MS = 3000;
const OWNED = '/owned';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** An owner like central's control route: its own WebSocket server for `OWNED`, every socket it opened kept. */
function owner(): { hook: NonNullable<ServerOptions['upgrades']>[number]; sockets: WebSocket[]; close(): void } {
  const wss = new WebSocketServer({ noServer: true });
  const sockets: WebSocket[] = [];
  return {
    sockets,
    hook: (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (req.url !== OWNED) return false;
      wss.handleUpgrade(req, socket, head, (ws) => {
        sockets.push(ws);
        ws.on('error', () => undefined);
        ws.send('owned');
      });
      return true;
    },
    close: () => wss.close(),
  };
}

async function started(extra: Partial<ServerOptions>): Promise<{ server: MatchServer; port: number }> {
  const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, ...extra });
  return { server, port: await server.start() };
}

async function bounded(server: MatchServer): Promise<'stopped' | 'hung'> {
  return Promise.race([server.stop().then(() => 'stopped' as const), sleep(STOP_BOUND_MS).then(() => 'hung' as const)]);
}

/** A raw client: one upgrade on `path`, its answer and whether its socket died. */
async function raw(port: number, path: string): Promise<{ socket: Socket; response: () => string; closed: () => boolean }> {
  const socket = connect({ host: '127.0.0.1', port, allowHalfOpen: true });
  let response = '';
  let closed = false;
  socket.setEncoding('latin1');
  socket.on('data', (d: string) => { response += d; });
  socket.on('error', () => { closed = true; });
  socket.on('close', () => { closed = true; });
  let ended = false;                                             // the server's FIN: no more answer is coming
  socket.on('end', () => { ended = true; });
  await new Promise<void>((ok, fail) => { socket.once('connect', ok); socket.once('error', fail); });
  socket.write([
    `GET ${path} HTTP/1.1`, `Host: 127.0.0.1:${port}`, 'Upgrade: websocket', 'Connection: Upgrade',
    `Sec-WebSocket-Key: ${Buffer.from('the sample nonce').toString('base64')}`, 'Sec-WebSocket-Version: 13', '', '',
  ].join('\r\n'));
  const end = Date.now() + CLOSE_BOUND_MS;
  while (!response.includes('\r\n\r\n') && !closed && !ended && Date.now() < end) await sleep(10);
  return { socket, response: () => response, closed: () => closed };
}

async function droppedWithin(c: { socket: Socket; closed: () => boolean }): Promise<boolean> {
  const end = Date.now() + CLOSE_BOUND_MS;
  while (!c.closed() && Date.now() < end) {
    if (!c.socket.destroyed && c.socket.writable) c.socket.write('x');
    await sleep(100);
  }
  return c.closed();
}

function opened(port: number, path: string): Promise<{ ws: WebSocket; first: string }> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    ws.once('message', (d) => ok({ ws, first: d.toString() }));
    ws.once('error', fail);
    ws.once('close', (code) => fail(new Error(`closed ${code}`)));
  });
}

describe('SA-7c: the match server\'s upgrades (another owner\'s path on the same listener)', () => {
  it('with no upgrades, a path other than /ws is destroyed at once, with no answer -- exactly as before', async () => {
    const { server, port } = await started({});
    const c = await raw(port, OWNED);
    try {
      expect(c.response()).toBe('');
      expect(await droppedWithin(c)).toBe(true);
    } finally {
      c.socket.destroy();
      expect(await bounded(server)).toBe('stopped');
    }
  }, 10_000);

  it('an owned path is handed to its owner: the owner\'s socket opens and speaks', async () => {
    const o = owner();
    const { server, port } = await started({ upgrades: [o.hook] });
    try {
      const { ws, first } = await opened(port, OWNED);
      expect(first).toBe('owned');
      ws.close();
    } finally {
      expect(await bounded(server)).toBe('stopped');
      o.close();
    }
  }, 10_000);

  it('an owned path takes the address\'s request bucket: an empty bucket refuses 503 before the owner sees it', async () => {
    const o = owner();
    let asked = 0;
    const { server, port } = await started({ upgrades: [(req, s, h) => { asked++; return o.hook(req, s, h); }], limits: { httpRate: 0, httpBurst: 0 } });
    const c = await raw(port, OWNED);
    try {
      expect(c.response()).toMatch(/^HTTP\/1\.1 503 /);
      expect(asked).toBe(0);
      expect(await droppedWithin(c)).toBe(true);
    } finally {
      c.socket.destroy();
      expect(await bounded(server)).toBe('stopped');
      o.close();
    }
  }, 10_000);

  it('with upgrades, a path no owner claims is refused 404 (refuseUpgrade) and dropped within the bound', async () => {
    const o = owner();
    const { server, port } = await started({ upgrades: [o.hook] });
    const c = await raw(port, '/nobody');
    try {
      expect(c.response()).toMatch(/^HTTP\/1\.1 404 /);
      expect(await droppedWithin(c)).toBe(true);
    } finally {
      c.socket.destroy();
      expect(await bounded(server)).toBe('stopped');
      o.close();
    }
  }, 10_000);

  it('an owner that only takes the socket (no listener of its own yet): a client reset reaches no uncaught handler', async () => {
    const errors: unknown[] = [];
    const onError = (e: unknown): void => { errors.push(e); };
    process.on('uncaughtException', onError);
    let taken: Duplex | null = null;
    const { server, port } = await started({ upgrades: [(req, socket) => { if (req.url !== OWNED) return false; taken = socket; return true; }] });
    try {
      const c = await raw(port, OWNED);
      const end = Date.now() + CLOSE_BOUND_MS;
      while (!taken && Date.now() < end) await sleep(10);
      expect(taken).not.toBeNull();
      c.socket.resetAndDestroy();                                // an RST into a socket nobody but the server listens on
      await sleep(300);
      expect(errors).toEqual([]);
    } finally {
      process.off('uncaughtException', onError);
      expect(await bounded(server)).toBe('stopped');
    }
  }, 10_000);

  it('stop() resolves within the bound while an owned socket is still open, and lets that socket go', async () => {
    const o = owner();
    const { server, port } = await started({ upgrades: [o.hook] });
    const { ws } = await opened(port, OWNED);
    const gone = new Promise<void>((ok) => ws.once('close', () => ok()));
    ws.on('error', () => undefined);
    const how = await bounded(server);
    ws.terminate();                                              // the client lets go, so a hung stop ends too
    expect(how).toBe('stopped');
    await gone;
    o.close();
  }, 10_000);
});
