import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, HostLink, type LinkPort } from '../src/link';
import type { MatchChild } from '../src/games';
import { TUNNEL_DOWN_REFUSAL, startLocalSupervisor, type Supervisor, type SupervisorOptions } from '../src/supervisor';
import { TUNNEL_PROBE_INTERVAL_MS_ADAPTATION, TUNNEL_START_BOUND_MS_ADAPTATION, startTunnelGuard } from '../src/tunnelReady';
import type { DownMessage, UpMessage } from '../../match/src/pipe';
import { fakeFetch, fakeTimers, flush, type FakeAnswer, type FakeFetch, type FakeTimers } from './helpers/tunnelFakes';

/**
 * DD-2 "door down = not placeable" (product track, an adaptation; nothing the game does changes): the supervisor's
 * refusal `tunnel down` while its tunnel guard refuses (`tunnelReady.ts`), checked after `draining` (a draining host
 * still answers `draining`) and again after the placement's wait on the key document; a placement refused for the tunnel
 * changes nothing else -- no drain, no stop, a running match and a standing room untouched; the door's `/health` names
 * the guard (`tunnel`); the supervisor's stop stops the guard. The guard is the real one over a fake fetch and fake
 * timers (no network to any cloudflared); the link is driven by hand; each game and room process is a fake child.
 */

const RELEASE = '20261111-dd2test';
const ORIGINS = ['https://site.test'];
const DOC = { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'x', kid: 'k1', alg: 'EdDSA', use: 'sig' }], maxAge: 300 };
const ROOM = 'MP2/classic';
const INTERVAL = TUNNEL_PROBE_INTERVAL_MS_ADAPTATION;

const root = mkdtempSync(join(tmpdir(), 'dd2-sup-'));
mkdirSync(join(root, 'RUN'), { recursive: true });
for (const f of ['RUN/MP2.ZDB', 'RUN/MP7.ZDB', 'RUN/READERC.ZAR']) writeFileSync(join(root, f), f);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(5);
  }
}

/** A fake game or room process: what it was sent, every kill asked of it, and its up messages at the test's word. */
interface Fake extends MatchChild { got: DownMessage[]; kills: (string | undefined)[]; up(m: UpMessage): void; exit(code: number): void }
function fake(): Fake {
  const handlers: ((m: UpMessage | null) => void)[] = [];
  const exits: ((code: number | null, signal: string | null) => void)[] = [];
  const f: Fake = {
    pid: 1, exited: false, got: [], kills: [],
    send(m) { if (!f.exited) f.got.push(m); },
    onMessage(h) { handlers.push(h); },
    onExit(h) { exits.push(h); },
    kill(signal?: string) { f.kills.push(signal); f.exit(0); },
    up(m) { for (const h of handlers) h(m); },
    exit(code) { if (f.exited) return; (f as { exited: boolean }).exited = true; for (const h of exits) h(code, null); },
  };
  return f;
}

function recorder(): LinkPort & { sent: Record<string, unknown>[] } {
  const p = { sent: [] as Record<string, unknown>[], send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); }, close() { /* the test's */ } };
  return p;
}
const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const record = (game: number) => ({
  game, map: 'MP2', rulesSet: 0, rounds: 3, roundSeconds: 60, spectatorSlots: 2, weaponRestriction: 0, maxPlayers: 10, playerSeats: 8,
  host: 101, genericField3: 0, password: false, seats: [{ account: 101, name: 'Alfa', join: 0 }],
});

interface Up {
  sup: Supervisor; link: HostLink; p: ReturnType<typeof recorder>; games: Fake[]; rooms: Fake[]; logs: Record<string, unknown>[];
  t: FakeTimers; f: FakeFetch;
}
const live: Up[] = [];
afterEach(async () => {
  for (const u of live.splice(0)) { for (const f of [...u.games, ...u.rooms]) f.exit(0); await u.sup.stop(); }
});

/** A welcomed supervisor; with `guard` (the default) a real tunnel guard whose first probe answered `first`. */
async function up(o: { guard?: boolean; first?: FakeAnswer; logBody?: boolean; over?: Partial<SupervisorOptions> } = {}): Promise<Up> {
  const pair = keygen();
  const logs: Record<string, unknown>[] = [];
  const games: Fake[] = [];
  const rooms: Fake[] = [];
  const t = fakeTimers();
  const f = fakeFetch(o.first ?? 200);
  const tunnel = o.guard === false ? undefined : startTunnelGuard({ log: (l) => logs.push(l), fetch: f.fetch, timers: t, logBody: o.logBody === true });
  await flush();
  let link!: HostLink;
  const sup = await startLocalSupervisor({
    central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 2, disc: root,
    log: (l) => logs.push(l), connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
    door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
    childEnv: { ...process['env'], NODE_KEY_FILE: '/never', CENTRAL_CONTROL_URL: 'ws://x', DOOR_PORT: '1' },
    spawn: () => { const g = fake(); games.push(g); return g; },
    spawnStanding: () => { const r = fake(); rooms.push(r); return r; },
    fetchKeys: async () => DOC,
    standing: [ROOM],
    ...(tunnel ? { tunnel } : {}),
    ...o.over,
  });
  const p = recorder();
  link.opened(p);
  link.receive(msg({ t: 'challenge', nonce: 'n' }));
  link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: ORIGINS }));
  const u: Up = { sup, link, p, games, rooms, logs, t, f };
  live.push(u);
  return u;
}

const answers = (u: Up, game: number) => u.p.sent.filter((m) => (m.t === 'placed' || m.t === 'placeRefused') && m.game === game);
/** Central's `place`; a process forked for it is made ready at once. The host's answer. */
async function place(u: Up, game: number): Promise<Record<string, unknown>> {
  const n = u.games.length;
  const had = answers(u, game).length;
  u.link.receive(msg({ t: 'place', game, record: record(game) }));
  await until(() => answers(u, game).length > had || u.games.length > n);
  if (u.games.length > n) u.games[n]!.up({ t: 'ready', game, port: 40000 + game });
  await until(() => answers(u, game).length > had);
  return answers(u, game).at(-1)!;
}
/** The guard's next probe, answered `answer`. */
async function probe(u: Up, answer: FakeAnswer): Promise<void> {
  u.f.answer = answer;
  u.t.run(INTERVAL);
  await flush();
}
const sent = (u: Up, t: string) => u.p.sent.filter((m) => m.t === t);
const health = async (u: Up): Promise<Record<string, unknown>> => (await (await fetch(`http://127.0.0.1:${u.sup.door!.port}/health`)).json()) as Record<string, unknown>;

describe('DD-2: the refusal `tunnel down`', () => {
  it('the reason, in the style of the others', () => {
    expect(TUNNEL_DOWN_REFUSAL).toBe('tunnel down');
  });

  it('refused while the tunnel answers not-ready (no process forked); placed once it answers ready', async () => {
    const u = await up({ first: 503 });
    expect(await place(u, 41)).toEqual({ v: CONTROL_PROTOCOL_VERSION, t: 'placeRefused', game: 41, reason: 'tunnel down' });
    expect(u.games).toHaveLength(0);
    await probe(u, 200);
    expect(await place(u, 42)).toMatchObject({ t: 'placed', game: 42 });
  }, 20_000);

  it('case 1: nothing answers yet, inside the start bound -- refused; case 2: the bound passed with no answer -- placed', async () => {
    const u = await up({ first: 'refused' });
    expect(await place(u, 41)).toMatchObject({ t: 'placeRefused', reason: 'tunnel down' });
    u.t.run(TUNNEL_START_BOUND_MS_ADAPTATION);
    expect(await place(u, 42)).toMatchObject({ t: 'placed' });
  }, 20_000);

  it('case 3: after a 200, two refused connections in a row refuse; one alone does not', async () => {
    const u = await up({ first: 200 });
    await probe(u, 'refused');
    expect(await place(u, 41)).toMatchObject({ t: 'placed' });
    await probe(u, 'refused');
    expect(await place(u, 42)).toMatchObject({ t: 'placeRefused', reason: 'tunnel down' });
  }, 20_000);

  it('the guard off (no guard handed): placed whatever, and /health has no tunnel field', async () => {
    const u = await up({ guard: false });
    expect(await place(u, 41)).toMatchObject({ t: 'placed' });
    expect(await health(u)).not.toHaveProperty('tunnel');
  }, 20_000);

  it('draining wins over tunnel down: central drained the host, its tunnel not ready -- answered draining', async () => {
    const u = await up({ first: 503 });
    u.link.receive(msg({ t: 'drain', reason: 'revoke' }));
    expect(await place(u, 41)).toMatchObject({ t: 'placeRefused', reason: 'draining' });
  }, 20_000);

  it('checked again after the wait on the key document: a tunnel that went down meanwhile refuses, nothing forked', async () => {
    let release!: () => void;
    let asked = 0;
    const held = new Promise<void>((ok) => { release = ok; });
    const u = await up({ first: 200, over: { fetchKeys: async () => { asked++; await held; return DOC; } } });
    u.link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => asked > 0);
    await sleep(20);
    await probe(u, 503);
    release();
    await until(() => answers(u, 41).length > 0);
    expect(answers(u, 41)).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'placeRefused', game: 41, reason: 'tunnel down' }]);
    expect(u.games).toHaveLength(0);
  }, 20_000);
});

describe('DD-2: a placement refused for the tunnel touches nothing else', () => {
  it('a running match and a standing room: no drain, no kill, still routed and reported; no close, no bye, not draining', async () => {
    const u = await up({ first: 200 });
    await until(() => u.rooms.length === 1);
    u.rooms[0]!.up({ t: 'standingReady', room: ROOM, port: 40001 });
    expect(await place(u, 41)).toMatchObject({ t: 'placed' });
    const routes = u.sup.door!.stats().routes;
    await probe(u, 503);
    expect(await place(u, 42)).toMatchObject({ t: 'placeRefused', reason: 'tunnel down' });
    await probe(u, 503);
    await sleep(50);
    for (const c of [u.games[0]!, u.rooms[0]!]) {
      expect(c.got.filter((m) => m.t === 'drain')).toEqual([]);
      expect(c.kills).toEqual([]);
      expect(c.exited).toBe(false);
    }
    expect(u.games).toHaveLength(1);                                     // nothing forked for the refused one
    expect(u.sup.games()).toEqual([{ game: 41, ready: true, pid: 1 }]);
    expect(u.sup.state().standing.map((r) => r.room)).toEqual([ROOM]);
    expect(u.sup.door!.stats().routes).toBe(routes);
    expect(sent(u, 'gameClosed')).toEqual([]);
    expect(sent(u, 'bye')).toEqual([]);
    expect(u.link.phase).toBe('live');
    const h = await health(u);
    expect(h).not.toHaveProperty('draining');
    expect(h).toMatchObject({ ok: true, tunnel: { state: 'not-ready', refuses: true } });
    await probe(u, 200);
    expect(await place(u, 43)).toMatchObject({ t: 'placed' });           // the cap's second seat was never spent
  }, 20_000);
});

describe('DD-2: the health surface and the stop', () => {
  it('/health names the guard last: its state, since when, the refusal, the flags and the last status', async () => {
    const u = await up({ first: 503 });
    const h = await health(u);
    expect(Object.keys(h).at(-1)).toBe('tunnel');
    expect(h.tunnel).toMatchObject({ state: 'not-ready', refuses: true, misses: 0, notUpAtStart: false, noMetrics: false, status: 503 });
    expect(typeof (h.tunnel as { since: unknown }).since).toBe('string');
  }, 20_000);

  for (const logBody of [false, true]) {
    it(`the review F1 as ruled: nothing of the /ready body on /health (anyone at the door reads it); in the log only with the debug switch (${logBody ? 'on' : 'off'})`, async () => {
      const connector = '0d15ea5e-feed-4ace-b0b0-c0ffee5ca1ab';
      const marker = 'quartzpelican';
      const u = await up({ first: 200, logBody });
      u.f.body = `{"status":503,"readyConnections":0,"connectorId":"${connector}","note":"${marker}"}`;
      await probe(u, 503);
      const text = await (await fetch(`http://127.0.0.1:${u.sup.door!.port}/health`)).text();
      for (const piece of [connector, marker, 'connectorId']) expect(text, piece).not.toContain(piece);
      const tunnel = (JSON.parse(text) as { tunnel: Record<string, unknown> }).tunnel;
      expect(Object.keys(tunnel).sort()).toEqual(['misses', 'noMetrics', 'notUpAtStart', 'refuses', 'since', 'state', 'status']);
      const logged = JSON.stringify(u.logs);
      for (const piece of [connector, marker]) expect(logged.includes(piece), piece).toBe(logBody);
    }, 20_000);
  }

  it('the supervisor stop stops the guard: no probe left pending', async () => {
    const u = await up({ first: 200 });
    expect(u.t.pending().length).toBeGreaterThan(0);
    for (const f of [...u.games, ...u.rooms]) f.exit(0);                // no stop wait spent on a fake that ignores its drain
    await u.sup.stop();
    expect(u.t.pending()).toEqual([]);
  }, 20_000);
});

describe('DD-2: main.ts wires the guard by rule (a)', () => {
  it('reads DOOR_TUNNEL_GUARD (the tier handed, not read: off unless on) and DOOR_TUNNEL_DEBUG_BODY, refuses a bad value, and hands the guard only when on', () => {
    const main = readFileSync(new URL('../src/hostMain.ts', import.meta.url), 'utf8');
    expect(main).toContain("tunnelGuardOn(process.env[TUNNEL_GUARD_ENV], s.tier ?? 'trusted')");
    expect(main).toContain('tunnelDebugBodyOn(process.env[TUNNEL_DEBUG_BODY_ENV])');
    expect(main).toContain('guard.on ? startTunnelGuard({ log, logBody: debugBody.on }) : undefined');
    const call = main.slice(main.indexOf('sup = await startSupervisor('), main.indexOf('} catch (e) {', main.indexOf('sup = await startSupervisor(')));
    expect(call).toMatch(/\.\.\.\(tunnel \? \{ tunnel \} : \{\}\)/);
  });
});
