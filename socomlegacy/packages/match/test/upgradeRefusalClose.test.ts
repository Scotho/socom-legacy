import { describe, expect, it } from 'vitest';
import { connect, type Socket } from 'node:net';
import type { AssetSource } from '@s2u/archive';
import { Duplex } from 'node:stream';
import { MatchServer, refuseUpgrade, type ServerOptions } from '../src/server';

/**
 * UPGRADE-REFUSAL-CLOSE (product track: our match server's hardening, OT.R26; no game value, the game's behaviour is
 * unchanged). An upgrade the server refuses before the handshake -- the origin (403), the address's request bucket
 * (503) or the socket caps (503) -- must not leave the refused client holding a socket: Node's HTTP server lets a
 * socket stay half open, and an upgraded socket is outside its request and header timeouts, so a refusal that only
 * ends the server's side (`socket.end(...)`) leaves the socket open for as long as the client keeps its own side open,
 * uncounted by the caps, and `stop()` (`http.close`) waits on it. The path miss (`socket.destroy()`) is the control.
 *
 * The client here keeps its side open (`allowHalfOpen`: it never answers the server's FIN), reads the refusal, then
 * pokes a byte every POKE_MS: a socket the server has destroyed answers with a reset or a close inside the bound.
 */

const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };

/** How long the server has to drop its side of a refused upgrade (ms; the test's bound, not a server value). */
const CLOSE_BOUND_MS = 2000;
/** How long `stop()` may take with a refused client still connected (ms; the test's bound). */
const STOP_BOUND_MS = 3000;
const POKE_MS = 100;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function withServer(extra: Partial<ServerOptions>, body: (port: number, server: MatchServer) => Promise<void>): Promise<void> {
  const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, ...extra });
  const port = await server.start();
  try {
    await body(port, server);
  } finally {
    // Bounded: a refused socket the server left open and holding unread bytes (the pokes) is never read again, so it
    // never sees the client's own close either, and `stop()` would wait on it for ever (the last case's hang, worse).
    await Promise.race([server.stop(), sleep(STOP_BOUND_MS)]);
  }
}

function upgradeRequest(port: number, path: string, origin?: string): string {
  return [
    `GET ${path} HTTP/1.1`, `Host: 127.0.0.1:${port}`, 'Upgrade: websocket', 'Connection: Upgrade',
    `Sec-WebSocket-Key: ${Buffer.from('the sample nonce').toString('base64')}`, 'Sec-WebSocket-Version: 13',
    ...(origin === undefined ? [] : [`Origin: ${origin}`]), '', '',
  ].join('\r\n');
}

interface Refused { socket: Socket; response: () => string; closed: () => boolean }

/** A raw client that sends one upgrade, keeps its side open, and records what came back and whether its socket died. */
async function refusedClient(port: number, path: string, origin?: string): Promise<Refused> {
  const socket = connect({ host: '127.0.0.1', port, allowHalfOpen: true });
  let response = '';
  let closed = false;
  socket.setEncoding('latin1');
  socket.on('data', (d: string) => { response += d; });
  socket.on('error', () => { closed = true; });
  socket.on('close', () => { closed = true; });
  let ended = false;                                            // the server's FIN: no more answer is coming
  socket.on('end', () => { ended = true; });
  await new Promise<void>((ok, fail) => { socket.once('connect', ok); socket.once('error', fail); });
  socket.write(upgradeRequest(port, path, origin));
  const end = Date.now() + CLOSE_BOUND_MS;
  while (!response.includes('\r\n\r\n') && !closed && !ended && Date.now() < end) await sleep(10);
  return { socket, response: () => response, closed: () => closed };
}

/** Whether the server dropped the refused socket inside the bound: poked every POKE_MS until it resets or closes. */
async function droppedWithin(c: Refused, ms = CLOSE_BOUND_MS): Promise<boolean> {
  const end = Date.now() + ms;
  while (!c.closed() && Date.now() < end) {
    if (!c.socket.destroyed && c.socket.writable) c.socket.write('x');
    await sleep(POKE_MS);
  }
  return c.closed();
}

const ORIGIN = 'https://allowed.example';

describe('UPGRADE-REFUSAL-CLOSE: a refused upgrade is closed by the server, not left half open', () => {
  it('the path miss (control): destroyed at once', async () => {
    await withServer({}, async (port) => {
      const c = await refusedClient(port, '/nope');
      try {
        expect(await droppedWithin(c)).toBe(true);
      } finally { c.socket.destroy(); }
    });
  });

  it('the origin refused (403): the server drops its side within the bound', async () => {
    await withServer({ allowedOrigins: [ORIGIN] }, async (port) => {
      const c = await refusedClient(port, '/ws', 'https://other.example');
      try {
        expect(c.response()).toMatch(/^HTTP\/1\.1 403 /);
        expect(await droppedWithin(c)).toBe(true);
      } finally { c.socket.destroy(); }
    });
  }, 10_000);

  it('the request bucket empty (503): the server drops its side within the bound', async () => {
    await withServer({ limits: { httpRate: 0, httpBurst: 0 } }, async (port) => {
      const c = await refusedClient(port, '/ws');
      try {
        expect(c.response()).toMatch(/^HTTP\/1\.1 503 /);
        expect(await droppedWithin(c)).toBe(true);
      } finally { c.socket.destroy(); }
    });
  }, 10_000);

  it.each([
    ['sockets_total', { socketsTotal: 0 }],
    ['sockets_address', { socketsPerAddress: 0 }],
  ])('the socket cap %s full (503): the server drops its side within the bound', async (_cap, limits) => {
    await withServer({ limits }, async (port) => {
      const c = await refusedClient(port, '/ws');
      try {
        expect(c.response()).toMatch(/^HTTP\/1\.1 503 /);
        expect(await droppedWithin(c)).toBe(true);
      } finally { c.socket.destroy(); }
    });
  }, 10_000);

  it('a client resetting a refused upgrade throws nothing on the server, and the server answers the next one', async () => {
    await withServer({ allowedOrigins: [ORIGIN] }, async (port) => {
      const errors: unknown[] = [];
      const onError = (e: unknown): void => { errors.push(e); };
      process.on('uncaughtException', onError);
      try {
        const c = await refusedClient(port, '/ws', 'https://other.example');
        expect(c.response()).toMatch(/^HTTP\/1\.1 403 /);
        c.socket.resetAndDestroy();                               // an RST, not a FIN
        await sleep(300);
        const next = await refusedClient(port, '/ws', 'https://other.example');
        expect(next.response()).toMatch(/^HTTP\/1\.1 403 /);
        next.socket.destroy();
        expect(errors).toEqual([]);
      } finally { process.off('uncaughtException', onError); }
    });
  }, 10_000);

  it('stop() resolves within the bound while a refused client is still connected', async () => {
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, allowedOrigins: [ORIGIN] });
    const port = await server.start();
    const c = await refusedClient(port, '/ws', 'https://other.example');
    expect(c.response()).toMatch(/^HTTP\/1\.1 403 /);
    const stopping = server.stop();
    const how = await Promise.race([stopping.then(() => 'stopped' as const), sleep(STOP_BOUND_MS).then(() => 'hung' as const)]);
    c.socket.destroy();                                         // the client lets go, so a hung stop ends too
    await stopping;
    expect(how).toBe('stopped');
  }, 10_000);
});

describe('#317: refuseUpgrade holds an error raised during the flush (the security review F1)', () => {
  it('a stream that errors before its refusal flushes ends destroyed, and nothing reaches the process', async () => {
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown): void => { uncaught.push(e); };
    process.on('uncaughtException', onUncaught);
    try {
      // A socket whose write never completes and then errors -- a reset arriving before the answer is written.
      const stuck = new Duplex({ read() {}, write(_chunk, _enc, done) { setTimeout(() => done(new Error('ECONNRESET')), 10); } });
      refuseUpgrade(stuck, 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      await new Promise((ok) => setTimeout(ok, 100));
      expect(stuck.destroyed).toBe(true);
      expect(uncaught).toEqual([]);
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });
  it('a stream that errors outright, before any write, is destroyed and the error is held', async () => {
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown): void => { uncaught.push(e); };
    process.on('uncaughtException', onUncaught);
    try {
      const s = new Duplex({ read() {}, write(_c, _e, done) { setTimeout(done, 50); } });
      refuseUpgrade(s, 'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      s.emit('error', new Error('ECONNRESET'));
      await new Promise((ok) => setTimeout(ok, 100));
      expect(s.destroyed).toBe(true);
      expect(uncaught).toEqual([]);
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });
});
