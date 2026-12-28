import { afterEach, describe, expect, it } from 'vitest';
import { request } from 'node:http';
import { MatchServer, NO_DISC_SOURCE, type ServerOptions } from '../src/server';

/**
 * LR-41 (LATER 569; the box's run 3: mobileMatchOverlay's console-clean check read "Access to fetch at
 * 'http://127.0.0.1:5351/health' from origin 'http://localhost:5303' has been blocked by CORS policy"): the launcher reads
 * central's version from its public `/health` (LR-33, viewer `src/console/adapters/centralVersion.ts`), from the page's
 * origin, which with `?server=` (dev, LAN, the e2e runs) is another. `/health` answers a GET and a HEAD with
 * `Access-Control-Allow-Origin: *` and no credentials (its JSON is public: uptime, counts, the release names), as `/rooms`
 * already does; a preflight `OPTIONS` on it is answered 204 with the same origin and its two methods. No other route gains
 * the header. Product track: an adaptation (the original's servers had no `/health`); a live server's response headers.
 */
const servers: MatchServer[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.stop(); });

/** A stand-in for an account route a page reaches with its own origin list (central's handlers), answering no CORS of its own. */
const accountRoute: NonNullable<ServerOptions['http']>[number] = (req, res) => {
  if (!(req.url ?? '').startsWith('/account/')) return false;
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end('{}');
  return true;
};

async function start(): Promise<number> {
  const s = new MatchServer({ source: NO_DISC_SOURCE, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => {}, http: [accountRoute] });
  servers.push(s);
  return s.start();
}

function ask(port: number, path: string, method = 'GET', headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { body += c; });
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
}
const PAGE = { origin: 'http://localhost:5303' };

describe('LR-41: /health is readable from another origin', () => {
  it('GET from another origin: 200, its JSON, Access-Control-Allow-Origin * and no credentials', async () => {
    const port = await start();
    const r = await ask(port, '/health', 'GET', PAGE);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toMatchObject({ ok: true });
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(r.headers['access-control-allow-credentials']).toBeUndefined();
  });
  it('HEAD: the same header', async () => {
    const port = await start();
    const r = await ask(port, '/health', 'HEAD', PAGE);
    expect(r.status).toBe(200);
    expect(r.headers['access-control-allow-origin']).toBe('*');
  });
  it('a preflight OPTIONS: 204, the origin *, GET and HEAD only, no body', async () => {
    const port = await start();
    const r = await ask(port, '/health', 'OPTIONS', { ...PAGE, 'access-control-request-method': 'GET' });
    expect(r.status).toBe(204);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(r.headers['access-control-allow-methods']).toBe('GET, HEAD');
    expect(r.headers['access-control-allow-credentials']).toBeUndefined();
    expect(r.body).toBe('');
  });
  it('a POST to /health gains no CORS header (only the two reads are shared)', async () => {
    const port = await start();
    const r = await ask(port, '/health', 'POST', PAGE);
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('LR-41: no other route gains the header', () => {
  it('/rooms keeps its own (`roomsHeaders`, unchanged); an account route, /metrics and an unknown path get none', async () => {
    const port = await start();
    expect((await ask(port, '/rooms', 'GET', PAGE)).headers['access-control-allow-origin']).toBe('*');
    for (const path of ['/account/login', '/metrics', '/nothing-here', '/health/x', '/health?x=1']) {
      const r = await ask(port, path, 'GET', PAGE);
      expect(r.headers['access-control-allow-origin'], path).toBeUndefined();
    }
    expect((await ask(port, '/account/login', 'OPTIONS', PAGE)).headers['access-control-allow-origin']).toBeUndefined();
  });
});
