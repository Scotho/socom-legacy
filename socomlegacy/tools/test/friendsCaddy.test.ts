import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The friends' setting files in a real Caddy, before a stand-in for the game server that writes down what arrives (product
 * track; guarded). Needs `CADDY_BIN`, the program's path: without it every case is skipped, and a skip is no pass.
 */
const CADDY = process.env['CADDY_BIN'] ?? '';
const FRIENDS = join(import.meta.dirname, '../../friends');
const WORD = 'ab'.repeat(32), NAME = 'localhost';
type Way = 'domain' | 'tunnel';
type Seen = { url: string; method: string; headers: Record<string, string[]> };
type Answer = { status: number; body: string; headers: IncomingMessage['headers'] };

const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createNetServer().once('error', fail);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => { ok(port); }); });
});
const byName = (raw: readonly string[]): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (let i = 0; i < raw.length; i += 2) (out[raw[i]!.toLowerCase()] ??= []).push(raw[i + 1]!);
  return out;
};

describe.skipIf(CADDY === '').each(['domain', 'tunnel'] as Way[])('the friends\' setting in a real Caddy, by the %s', (way) => {
  let dir: string, caddy: ChildProcess, central: Server, port: number, host: string;
  const seen: Seen[] = [];
  let log = '';

  /** One request as a visitor writes it: the path as it stands, a header more than once where it is a list. */
  const ask = (path: string, headers: Record<string, string | string[]> = {}, o: { method?: string; from?: string; host?: string; known?: boolean } = {}): Promise<Answer> => new Promise((ok, fail) => {
    const known = way === 'tunnel' && o.known !== false ? { 'cf-connecting-ip': '203.0.113.7' } : {};
    const options = { host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { host: o.host ?? host, ...known, ...headers }, agent: false as const, ...(o.from ? { localAddress: o.from } : {}) };
    const got = (res: IncomingMessage): void => { let t = ''; res.on('data', (d) => { t += String(d); }).on('end', () => { ok({ status: res.statusCode ?? 0, body: t, headers: res.headers }); }); };
    const req = way === 'domain' ? httpsRequest({ ...options, servername: NAME, rejectUnauthorized: false }, got) : httpRequest(options, got);
    req.on('upgrade', (res, socket) => { socket.destroy(); ok({ status: res.statusCode ?? 0, body: '', headers: res.headers }); });
    req.on('error', fail).end();
  });
  const arrived = async (...a: Parameters<typeof ask>): Promise<Seen> => {
    seen.length = 0;
    const r = await ask(...a);
    expect([seen.length, r.status], r.body).toEqual([1, r.headers['upgrade'] === undefined ? 200 : 101]);
    return seen[0]!;
  };
  const kept = async (...a: Parameters<typeof ask>): Promise<Answer> => {
    seen.length = 0;
    const r = await ask(...a);
    expect(seen, `${a[0]} reached the game server`).toEqual([]);
    return r;
  };
  const visitor = way === 'domain' ? '127.0.0.1' : '203.0.113.7';
  const UPGRADE = { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': randomBytes(16).toString('base64') };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'friends-caddy-'));
    central = createServer((req, res) => { seen.push({ url: req.url ?? '', method: req.method ?? '', headers: byName(req.rawHeaders) }); res.end('central'); });
    central.on('upgrade', (req, socket) => {
      seen.push({ url: req.url ?? '', method: 'UPGRADE', headers: byName(req.rawHeaders) });
      const accept = createHash('sha1').update(`${String(req.headers['sec-websocket-key'])}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');   // RFC 6455, 4.2.2
      socket.end(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    });
    await new Promise<void>((ok) => { central.listen(0, '127.0.0.1', ok); });
    port = await freePort();
    const plain = await freePort();
    host = way === 'domain' ? `${NAME}:${port}` : NAME;
    cpSync(FRIENDS, join(dir, 'friends'), { recursive: true });
    // the ports are this run's, and no certificate goes into this machine's list; the rest is the file as it is shipped
    const file = join(dir, 'friends', `Caddyfile.${way}`), text = readFileSync(file, 'utf8');
    const ours = way === 'domain' ? text.replace('\tadmin off\n', `\tadmin off\n\tskip_install_trust\n\thttp_port ${plain}\n\thttps_port ${port}\n\tstorage file_system ${JSON.stringify(join(dir, 'store'))}\n`)
      : text.replace('http://:5344', `http://:${port}`);
    expect(ours).not.toBe(text);
    writeFileSync(file, ours);
    writeFileSync(join(dir, 'friends', 'friends.env'), `S2U_NAME=${NAME}\nPORT=${(central.address() as AddressInfo).port}\nS2U_PAGE_SERVER_WORD=${WORD}\n`);
    const put = (path: string, body: string): void => { const f = join(dir, 'dist/viewer', path); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, body); };
    put('index.html', 'the page'); put('setup/index.html', 'the setup page'); put('news/index.html', 'the news'); put('leaderboard/player/index.html', 'a player'); put('leaderboard/match/index.html', 'a match'); put('assets/app-1a2b.js', 'code'); put('sw.js', 'worker');
    put('maps/MP2.ZDB', 'DISC'); put('maps/index.json', 'DISC'); put('assets/x.zar', 'DISC'); put('MOVIE.PSS', 'DISC');
    writeFileSync(join(dir, 'secret.txt'), 'OUTSIDE');
    caddy = spawn(CADDY, ['run', '--config', `friends/Caddyfile.${way}`, '--adapter', 'caddyfile', '--envfile', 'friends/friends.env'], { cwd: dir, env: { PATH: process.env['PATH'] ?? '', HOME: dir, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir } });
    caddy.stderr?.on('data', (d) => { log += String(d); });
    for (let i = 0; ; i++) {
      const up = await ask('/').then((r) => r.status === 200, () => false);
      if (up) break;
      if (i > 100 || caddy.exitCode !== null) throw new Error(`Caddy does not answer:\n${log.slice(-3000)}`);
      await new Promise((ok) => { setTimeout(ok, 100); });
    }
  }, 30_000);
  afterAll(async () => {
    if (caddy && caddy.exitCode === null) { const gone = new Promise((ok) => { caddy.once('exit', ok); }); caddy.kill(); await gone; }
    await new Promise<void>((ok) => { central.close(() => { ok(); }); central.closeAllConnections(); });
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it.each([['a request', {}], ['a socket', UPGRADE]] as const)('%s: one address, the visitor\'s, and this start\'s word, whatever the visitor wrote', async (what, more) => {
    const path = what === 'a socket' ? '/ws?room=1' : '/account/options';
    const lies: Record<string, string | string[]>[] = [{}, { 'x-s2u-page-server': 'mine' }, { 'x-s2u-page-server': ['mine', WORD] }];
    for (const lie of lies) {
      const s = await arrived(path, { ...more, ...lie });
      expect(s.url).toBe(path);
      expect(s.headers['x-forwarded-for']).toEqual([visitor]);
      expect(s.headers['x-s2u-page-server']).toEqual([WORD]);
      expect(s.headers['host']).toEqual([host]);
    }
  });

  it.each([['a request', {}], ['a socket', UPGRADE]] as const)('%s with a forwarding header of its own: refused, or gone', async (what, more) => {
    const path = what === 'a socket' ? '/ws' : '/account/login';
    for (const [name, value] of [['x-forwarded-for', '198.51.100.9'], ['x-forwarded-for', ['198.51.100.9', '192.0.2.4']], ['x-forwarded-for', ''], ['x-real-ip', '198.51.100.9'], ['forwarded', 'for=198.51.100.9'], ['via', '1.1 x']] as const) {
      const lie = { ...more, [name]: typeof value === 'string' ? value : [...value] };
      if (way === 'domain') { expect((await kept(path, lie)).status, name).toBe(403); continue; }
      const s = await arrived(path, lie);
      expect([s.headers['x-forwarded-for'], s.headers['x-real-ip'], s.headers['forwarded']], name).toEqual([[visitor], undefined, undefined]);
    }
  });

  it.runIf(way === 'domain')('two visitors are two addresses', async () => {
    expect((await arrived('/account/options', {}, { from: '127.0.0.2' })).headers['x-forwarded-for']).toEqual(['127.0.0.2']);
    expect((await arrived('/ws', UPGRADE, { from: '127.0.0.3' })).headers['x-forwarded-for']).toEqual(['127.0.0.3']);
    for (const name of ['cf-connecting-ip', 'true-client-ip', 'x-forwarded-host', 'x-forwarded-proto']) expect((await kept('/account/options', { [name]: 'x' })).status, name).toBe(403);
  });

  it.runIf(way === 'tunnel')('the tunnel\'s address, one and whole, or nobody gets in', async () => {
    for (const from of ['198.51.100.9', '2001:db8::7']) for (const more of [{}, UPGRADE]) {
      expect((await arrived(more === UPGRADE ? '/ws' : '/rooms', { ...more, 'cf-connecting-ip': from })).headers['x-forwarded-for']).toEqual([from]);
    }
    for (const path of ['/', '/account/options', '/assets/app-1a2b.js', '/ws']) {
      const more = path === '/ws' ? UPGRADE : {};
      expect((await kept(path, more, { known: false })).status, `${path}, none`).toBe(403);
      for (const bad of [['203.0.113.7', '198.51.100.9'], '203.0.113.7, 198.51.100.9', '', 'localhost', '{env.HOME}']) expect((await kept(path, { ...more, 'cf-connecting-ip': bad })).status, `${path}, ${String(bad)}`).toBe(403);
    }
    expect((await kept('/account/options', {}, { host: 'other.example.com' })).status).toBe(403);
  });

  it('passes on the routes it names, and no others', async () => {
    for (const path of ['/account/login', '/lobby/games', '/modern/account', '/rooms', '/health', '/texts/a', '/replays', '/api/ladder', '/clan/invitations', '/maps', '/maps?x=1']) expect((await arrived(path)).url).toBe(path);
    expect((await arrived('/account/create', {}, { method: 'POST' })).method).toBe('POST');
    for (const path of ['/hosts/control', '/hosts/forge-layout/1', '/metrics', '/operator', '/operator/x', '/.well-known/s2u-keys', '/client-errors', '/accounts', '/wsx', '//hosts/control',
      '/account/../hosts/control', '/account/%2e%2e/hosts/control', '/lobby/..%2fhosts/control', '/HOSTS/control', '/hosts%2fcontrol']) {
      seen.length = 0;
      const r = await ask(path);
      // a path that climbs may only arrive as the server itself would refuse to climb it: never as a host's route
      for (const s of seen) expect(new URL(s.url, 'http://x').pathname, path).not.toMatch(/^\/+(?:hosts|metrics|operator)/i);
      expect(r.body, path).not.toBe('OUTSIDE');
    }
    for (const more of ['/hosts/control', '/metrics']) await kept(more, UPGRADE);
  });

  it('serves the page and no disc file, in any spelling', async () => {
    for (const [path, body, cache] of [['/', 'the page', 'no-cache'], ['/main/lobby', 'the page', 'no-cache'], ['/setup', 'the setup page', 'no-cache'], ['/testroom/x', 'the setup page', 'no-cache'], ['/player/Alfa', 'a player', 'no-cache'], ['/player/A.B1', 'a player', 'no-cache'], ['/match/7-1', 'a match', 'no-cache'], ['/player', 'the page', 'no-cache'], ['/news', 'the news', 'no-cache'],
      ['/assets/app-1a2b.js', 'code', 'public, max-age=31536000, immutable'], ['/sw.js', 'worker', 'no-cache']] as const) {
      const r = await kept(path);
      expect([path, r.status, r.body, r.headers['cache-control']]).toEqual([path, 200, body, cache]);
    }
    for (const path of ['/maps/MP2.ZDB', '/maps/index.json', '/maps/', '/MAPS/MP2.ZDB', '/maps%2fMP2.ZDB', '/x/../maps/MP2.ZDB', '//maps/MP2.ZDB', '/assets/x.zar', '/assets/x.ZAR', '/assets/x%2ezar', '/MOVIE.PSS', '/movie.pss',
      '/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/assets/none.js', '/none.txt']) {
      const r = await ask(path);
      expect(r.body, path).not.toMatch(/DISC|OUTSIDE/);
      if (/\.\w+$/.test(path)) expect(r.status, path).toBeGreaterThanOrEqual(400);
    }
  });
});
