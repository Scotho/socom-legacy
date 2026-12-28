import { createServer, type IncomingMessage, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';

/**
 * SA-7b's tests: a stand-in for a game's match process behind the door -- an HTTP server on the loopback (port 0) whose
 * WebSocket is at `/ws`, as `packages/match/src/server.ts`'s `WS_PATH`. It records every upgrade it is asked for (the path
 * and the raw headers), greets each socket with `hello <name>`, echoes text and binary frames, and closes a socket with
 * the code a `close:<code>` frame names. Started and stopped by the test that owns it.
 */
export interface StubMatch {
  name: string;
  port: number;
  upgrades: { url: string; rawHeaders: string[] }[];
  sockets: Set<WebSocket>;
  stop(): Promise<void>;
}

export async function startStubMatch(name: string): Promise<StubMatch> {
  const wss = new WebSocketServer({ noServer: true });
  const http: Server = createServer((_req, res) => { res.writeHead(404); res.end(); });
  const raw = new Set<Socket>();
  http.on('connection', (s: Socket) => { raw.add(s); s.on('close', () => raw.delete(s)); });
  const stub: StubMatch = {
    name, port: 0, upgrades: [], sockets: new Set(),
    stop: async () => {
      for (const ws of stub.sockets) ws.terminate();
      for (const s of raw) s.destroy();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
  http.on('upgrade', (req: IncomingMessage, socket, head) => {
    stub.upgrades.push({ url: req.url ?? '', rawHeaders: [...req.rawHeaders] });
    if (req.url !== '/ws') { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      stub.sockets.add(ws);
      ws.on('close', () => stub.sockets.delete(ws));
      ws.send(`hello ${name}`);
      ws.on('message', (data, isBinary) => {
        const text = isBinary ? null : String(data);
        const close = text ? /^close:(\d{4})$/.exec(text) : null;
        if (close) { ws.close(Number(close[1]), 'stub close'); return; }
        ws.send(data, { binary: isBinary });
      });
    });
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const a = http.address();
  stub.port = typeof a === 'object' && a ? a.port : 0;
  return stub;
}

/** The values of a header in a raw header list (`IncomingMessage.rawHeaders`), case-insensitive. */
export function rawValues(rawHeaders: readonly string[], name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) if (rawHeaders[i]!.toLowerCase() === name) out.push(rawHeaders[i + 1]!);
  return out;
}

/** What a client's attempt came to: open (with its first frame), refused before the handshake (its status), or closed. */
export type Attempt =
  | { kind: 'open'; ws: WebSocket; first: string }
  | { kind: 'refused'; status: number }
  | { kind: 'closed'; code: number; reason: string };

/** Opens a socket at `url` and waits for its first frame, its refusal, or its close. */
export function attempt(url: string, o: { headers?: Record<string, string>; origin?: string } = {}): Promise<Attempt> {
  return new Promise<Attempt>((resolve) => {
    let settled = false;
    const done = (a: Attempt): void => { if (!settled) { settled = true; resolve(a); } };
    const ws = new WebSocket(url, { ...(o.headers ? { headers: o.headers } : {}), ...(o.origin ? { origin: o.origin } : {}) });
    ws.on('unexpected-response', (req, res) => { done({ kind: 'refused', status: res.statusCode ?? 0 }); req.destroy(); });
    ws.on('error', () => { /* a refusal's or a close's: settled by its own event */ });
    ws.once('message', (data) => done({ kind: 'open', ws, first: String(data) }));
    ws.on('close', (code, reason) => done({ kind: 'closed', code, reason: String(reason) }));
  });
}

/** The next frame on an open socket, as text. */
export function nextFrame(ws: WebSocket): Promise<{ data: Buffer; isBinary: boolean }> {
  return new Promise((resolve) => ws.once('message', (data, isBinary) => resolve({ data: Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer), isBinary })));
}

/** The close of a socket: its code and reason. */
export function closed(ws: WebSocket): Promise<{ code: number; reason: string }> {
  if (ws.readyState === ws.CLOSED) return Promise.resolve({ code: 1006, reason: '' });
  return new Promise((resolve) => ws.once('close', (code, reason) => resolve({ code, reason: String(reason) })));
}

/** Waits until `check` holds (polled), or throws after `ms`. */
export async function until(check: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/**
 * A raw TCP client's upgrade (no WebSocket library): the request line and headers written by hand, so a test can hold
 * the socket half open (`allowHalfOpen`) or stop reading. `response` resolves with the first bytes the door answers.
 */
export function rawUpgrade(port: number, path: string, o: { headers?: Record<string, string>; halfOpen?: boolean } = {}): { socket: Socket; response: Promise<string>; ended: Promise<void> } {
  const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: o.halfOpen === true });
  const lines = [`GET ${path} HTTP/1.1`, `Host: 127.0.0.1:${port}`, 'Upgrade: websocket', 'Connection: Upgrade',
    `Sec-WebSocket-Key: ${Buffer.from('the sample nonce').toString('base64')}`, 'Sec-WebSocket-Version: 13', ...Object.entries(o.headers ?? {}).map(([k, v]) => `${k}: ${v}`)];
  socket.write(`${lines.join('\r\n')}\r\n\r\n`);
  const response = new Promise<string>((resolve) => socket.once('data', (d: Buffer) => resolve(d.toString('latin1'))));
  const ended = new Promise<void>((resolve) => { socket.once('end', () => resolve()); socket.once('close', () => resolve()); });
  socket.on('error', () => { /* the door's destroy may reset it */ });
  return { socket, response, ended };
}
