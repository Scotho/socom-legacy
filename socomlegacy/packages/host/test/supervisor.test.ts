import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createPublicKey, verify } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, HostLink, PLACE_REFUSED_REASON_MAX, type LinkPort, type ReportedGame } from '../src/link';
import { readHostState } from '../../central/src/controlLink';
import { forkMatch, type MatchChild } from '../src/games';
import { HOST_DATA_DIR_LOCK_FILE, HOST_OUTBOX_FILE } from '../src/outbox';
import {
  GAME_TOKEN_ISSUER, SPAWN_READY_WAIT_MS_ADAPTATION, SUPERVISOR_KILL_WAIT_MS_ADAPTATION, SUPERVISOR_STOP_WAIT_MS_ADAPTATION, startLocalSupervisor,
  type Supervisor, type SupervisorOptions,
} from '../src/supervisor';
import type { UpMessage } from '../../match/src/pipe';

/**
 * SA-7c2 (the server split, SA.R6, SA.R13, SA.R18, SA.R21 (e); product track, an adaptation): the host's supervisor --
 * central's `place` answered by forking the game's match process (a stub here, `helpers/stubMatchProcess.mjs`, speaking
 * the pipe by hand) with its record, the door routed at its `ready` and `placed { door }` answered; the pipe relayed both
 * ways; a process's end told to central (`gameClosed`: its own, else 70 `failed`, any other exit `crashed`); the drain
 * and the stop over the pipe, a process that does not go killed by its own handle; the hello's and the reports' games
 * from the process table. The link is driven by hand over a recording port; the door listens on 127.0.0.1 port 0. Every
 * child is the test's own, stopped by its own handle; keys are generated here.
 */

const here = dirname(fileURLToPath(import.meta.url));
const STUB = resolve(here, 'helpers/stubMatchProcess.mjs');
const RELEASE = '20261018-sa7c2test';
const ORIGINS = ['https://site.test'];
const DOC = { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'x', kid: 'k1', alg: 'EdDSA', use: 'sig' }], maxAge: 300 };

const root = mkdtempSync(join(tmpdir(), 'sa7c2-sup-'));
mkdirSync(join(root, 'RUN'), { recursive: true });
for (const f of ['RUN/MP2.ZDB', 'RUN/MP7.ZDB', 'RUN/MP72.ZDB', 'RUN/READERC.ZAR']) writeFileSync(join(root, f), f);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(10);
  }
}

function recorder(): LinkPort & { sent: Record<string, unknown>[] } {
  const p = { sent: [] as Record<string, unknown>[], send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); }, close() { /* the test's */ } };
  return p;
}

const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const record = (game: number, map = 'MP2') => ({
  game, map, rulesSet: 0, rounds: 3, roundSeconds: 60, spectatorSlots: 2, weaponRestriction: 0, maxPlayers: 10, playerSeats: 8,
  host: 101, genericField3: 0, password: false, seats: [{ account: 101, name: 'Alfa', join: 0 }],
});

interface Up {
  sup: Supervisor; link: HostLink; p: ReturnType<typeof recorder>; logs: Record<string, unknown>[]; fetches: () => number;
  clock: { t: number }; envs: Record<number, Record<string, string>>; children: MatchChild[];
  /** SA-8a: the node key pair the supervisor runs with (its public half verifies a result's signature). */
  pair: { publicKey: string; privateKey: string };
}

const live: Up[] = [];
afterEach(async () => {
  for (const u of live.splice(0)) await u.sup.stop();
});

async function up(o: Partial<SupervisorOptions> & { modes?: Record<number, string> } = {}): Promise<Up> {
  const fresh = keygen();
  const pair = o.privateKey ? { publicKey: '', privateKey: o.privateKey } : fresh;
  const logs: Record<string, unknown>[] = [];
  const clock = { t: 1_000_000 };
  let fetches = 0;
  let link!: HostLink;
  const envs: Record<number, Record<string, string>> = {};
  const children: MatchChild[] = [];
  const { modes, ...rest } = o;
  const sup = await startLocalSupervisor({
    central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 2, disc: root,
    log: (l) => logs.push(l), connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
    door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
    childEnv: { ...process['env'], NODE_KEY_FILE: '/never', CENTRAL_CONTROL_URL: 'ws://x', DOOR_PORT: '1' },
    spawn: (vars, rec) => {
      envs[rec.game] = vars;
      const c = forkMatch({ entry: STUB, execArgv: [], env: { ...vars, STUB_MODE: modes?.[rec.game] ?? 'ok' }, onLine: (line) => logs.push({ game: rec.game, line }) });
      children.push(c);
      return c;
    },
    fetchKeys: async () => { fetches++; return DOC; },
    now: () => clock.t,
    ...rest,
  });
  const p = recorder();
  link.opened(p);
  link.receive(msg({ t: 'challenge', nonce: 'n' }));
  link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: ORIGINS }));
  const u: Up = { sup, link, p, logs, fetches: () => fetches, clock, envs, children, pair };
  live.push(u);
  await until(() => fetches > 0);
  return u;
}

const answers = (u: Up, game: number) => u.p.sent.filter((m) => (m.t === 'placed' || m.t === 'placeRefused') && m.game === game);
async function place(u: Up, game: number, map = 'MP2'): Promise<Record<string, unknown>> {
  u.link.receive(msg({ t: 'place', game, record: record(game, map) }));
  await until(() => answers(u, game).length > 0);
  return answers(u, game)[0]!;
}
/** What the stub process of `game` printed it received, of type `t` (its `{"stub":"got",...}` lines, re-logged). */
const got = (u: Up, game: number, t: string) => u.logs.filter((l) => {
  if (l.game !== game || typeof l.line !== 'string') return false;
  try { const m = JSON.parse(l.line) as { stub?: string; t?: string }; return m.stub === 'got' && m.t === t; } catch { return false; }
});
const sent = (u: Up, t: string) => u.p.sent.filter((m) => m.t === t);

describe('SA-7c2: the supervisor places a game', () => {
  it('place: the process forked with its record, the keys and the issuer; at its ready the door routes it and placed { door } is answered', async () => {
    const u = await up();
    expect(await place(u, 41)).toEqual({ v: CONTROL_PROTOCOL_VERSION, t: 'placed', game: 41, door: 'ws://127.0.0.1:5343/g/41' });
    expect(u.sup.door!.stats().routes).toBe(1);
    const boot = JSON.parse(got(u, 41, 'boot')[0]!.line as string) as { record: { game: number }; keys: unknown; iss: string };
    expect(boot.record.game).toBe(41);
    expect(boot.keys).toEqual(DOC);
    expect(boot.iss).toBe(GAME_TOKEN_ISSUER);
    expect(GAME_TOKEN_ISSUER).toBe('s2u-central');
  }, 20_000);

  it('BOP-3b (operator instrument): at a placed game\'s ready the log names its game and port, so the perf runner finds the child\'s /metrics', async () => {
    const u = await up();
    await place(u, 41);
    const l = u.logs.filter((x) => x.msg === 'match ready');
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ level: 'info', game: 41 });
    expect(Number.isInteger(l[0]!.port) && (l[0]!.port as number) > 0).toBe(true);
  }, 20_000);

  // OT.R251 (a deploy adaptation): Frostroads, the fan map on MP72's alternate slot, only on a host that offers it -- the
  // map open and its two files beside the host's bundles (`match/src/crossroadsXmasFiles.ts`); plain MP72 either way.
  it.each([false, true, undefined])('a Frostroads slot is placed only where the host offers the map (offered %s; not said: no); plain MP72 always', async (offered) => {
    const u = await up({ cap: 3, ...(offered === undefined ? {} : { crossroadsXmasOffered: () => offered }) });
    const ask = async (game: number, extra: Record<string, unknown>) => {
      u.link.receive(msg({ t: 'place', game, record: { ...record(game, 'MP72'), ...extra } }));
      await until(() => answers(u, game).length > 0);
      return answers(u, game)[0]!;
    };
    expect((await ask(51, {})).t).toBe('placed');
    const event = await ask(52, { playlist: ['MP2', 'MP72'], variants: [1] });
    if (offered) expect(event.t).toBe('placed');
    else expect(event).toMatchObject({ t: 'placeRefused', reason: 'map not served' });
  }, 20_000);

  it('refused: a map not served, a game already here, the cap reached', async () => {
    const u = await up({ cap: 1 });
    expect(await place(u, 41, 'MP9')).toMatchObject({ t: 'placeRefused', reason: 'map not served' });
    expect((await place(u, 42)).t).toBe('placed');
    u.link.receive(msg({ t: 'place', game: 42, record: record(42) }));
    await until(() => answers(u, 42).length > 1);
    expect(answers(u, 42)[1]).toMatchObject({ t: 'placeRefused', reason: 'already here' });
    expect(await place(u, 43)).toMatchObject({ t: 'placeRefused', reason: 'full' });
  }, 20_000);

  it('refused: a map that will not load (bootFailed), a process gone before its ready, one too slow (killed by its own handle)', async () => {
    const u = await up({ modes: { 41: 'bootFailed', 42: 'early', 43: 'slow' }, spawnReadyWaitMs: 400 });
    expect(await place(u, 41)).toMatchObject({ t: 'placeRefused', reason: 'map failed to load' });
    expect(await place(u, 42)).toMatchObject({ t: 'placeRefused', reason: 'exited before ready' });
    expect(await place(u, 43)).toMatchObject({ t: 'placeRefused', reason: 'slow start' });
    await until(() => u.sup.games().length === 0);
    expect(u.sup.door!.stats().routes).toBe(0);
    expect(sent(u, 'gameClosed')).toEqual([]);                          // never placed: nothing to close on central
    expect(SPAWN_READY_WAIT_MS_ADAPTATION).toBe(7_000);
  }, 20_000);

  it('with no door, every placement is refused', async () => {
    const u = await up({ door: undefined });
    expect(await place(u, 41)).toMatchObject({ t: 'placeRefused', reason: 'no door' });
  }, 20_000);

  it('a match process\'s environment: the restricted one (the loopback, port 0, TRUST_PROXY=1, central\'s origins, the disc)', async () => {
    const u = await up();
    await place(u, 41);
    const env = u.envs[41]!;
    expect(env).toMatchObject({ HOST: '127.0.0.1', PORT: '0', TRUST_PROXY: '1', ALLOWED_ORIGINS: ORIGINS.join(','), SOCOM_DISC: root });
    expect(env).not.toHaveProperty('NODE_KEY_FILE');
    expect(env).not.toHaveProperty('CENTRAL_CONTROL_URL');
    expect(env).not.toHaveProperty('DOOR_PORT');
  }, 20_000);

  it('the door takes central\'s page origins from the welcome: another origin refused 403', async () => {
    const u = await up();
    const s = connect({ host: '127.0.0.1', port: u.sup.door!.port });
    let answer = '';
    s.setEncoding('latin1');
    s.on('data', (d: string) => { answer += d; });
    s.on('error', () => undefined);
    await new Promise<void>((ok) => s.once('connect', () => ok()));
    s.write(['GET /g/41 HTTP/1.1', 'Host: x', 'Upgrade: websocket', 'Connection: Upgrade', 'Origin: https://evil.test',
      `Sec-WebSocket-Key: ${Buffer.from('the sample nonce').toString('base64')}`, 'Sec-WebSocket-Version: 13', '', ''].join('\r\n'));
    await until(() => answer.includes('\r\n\r\n'));
    s.destroy();
    expect(answer).toMatch(/^HTTP\/1\.1 403 /);
  }, 20_000);
});

describe('SA-7c2: the relay and the process table', () => {
  it('every report lists the games ready and running, from the process table; the users their players and spectators', async () => {
    const u = await up({ modes: { 42: 'slow' }, spawnReadyWaitMs: 5_000 });
    await place(u, 41);
    u.link.receive(msg({ t: 'place', game: 42, record: record(42) }));
    await until(() => got(u, 42, 'boot').length > 0);
    const s = u.sup.state();
    expect(s.games.map((g) => g.game)).toEqual([41]);                    // 42 is not ready: not listed
    expect(s.games[0]).toMatchObject({ game: 41, map: 'MP2', rules: 'classic', players: 1, host: 101 });
    expect(s.users).toBe(1);
    expect(u.sup.games().map((g) => g.game).sort()).toEqual([41, 42]);
  }, 20_000);

  it('central\'s pushes go to that game\'s process only; its seat, hand-over and vote-ban messages go up', async () => {
    const u = await up();
    await place(u, 41);
    await place(u, 42);
    u.link.receive(msg({ t: 'admit', game: 41, account: 7, name: 'Bravo', join: 0 }));
    await until(() => sent(u, 'seatHeld').length > 0);
    expect(got(u, 41, 'admit')).toHaveLength(1);
    expect(got(u, 42, 'admit')).toHaveLength(0);
    expect(sent(u, 'seatHeld')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'seatHeld', account: 7, game: 41 }]);
    u.link.receive(msg({ t: 'seatFreed', game: 41, account: 7, close: 4008 }));
    await until(() => sent(u, 'seatReleased').length > 0);
    expect(sent(u, 'seatReleased')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'seatReleased', account: 7, game: 41, left: true }]);
    u.link.receive(msg({ t: 'hostChanged', game: 41, host: 9 }));
    await until(() => sent(u, 'voteBan').length > 0);
    expect(sent(u, 'hostHandOver')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'hostHandOver', game: 41, host: 9 }]);
    expect(sent(u, 'voteBan')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'voteBan', game: 41, account: 9 }]);
  }, 20_000);

  it('a message for another game, or a malformed one, is logged and not relayed', async () => {
    const u = await up();
    await place(u, 41);
    u.link.receive(msg({ t: 'ignoreChanged', game: 41, account: 7, ignore: [], factsSeq: 1 }));
    await until(() => u.logs.some((l) => l.msg === 'a pipe message that does not read: ignored'));
    await until(() => u.logs.some((l) => l.msg === 'a pipe message for another game: ignored'));
    expect(sent(u, 'seatHeld')).toEqual([]);
  }, 20_000);

  it('roundResult reaches onResult (SA-8a\'s outbox) and replay onReplay (SA-9); keysWanted refetches once a window, keys to every process', async () => {
    const results: unknown[] = [], replays: unknown[] = [];
    const u = await up({ onResult: (m) => results.push(m), onReplay: (m) => replays.push(m) });
    await place(u, 41);
    await place(u, 42);
    u.link.receive(msg({ t: 'worldChanged', game: 41 }));
    await until(() => results.length > 0 && replays.length > 0);
    expect(results[0]).toMatchObject({ t: 'roundResult', game: 41 });
    expect(replays[0]).toEqual({ t: 'replay', game: 41, id: 'abc123' });
    await sleep(100);
    expect(u.fetches()).toBe(1);                                          // the welcome's; this ask is inside the window
    u.clock.t += 10_000;
    u.link.receive(msg({ t: 'worldChanged', game: 41 }));
    await until(() => u.fetches() === 2);
    await until(() => got(u, 41, 'keys').length > 0 && got(u, 42, 'keys').length > 0);
  }, 20_000);

  it('SA-8a: a round result with no match id is logged and not kept', async () => {
    const u = await up({ dataDir: join(root, `out-bad-${Date.now()}`) });
    await place(u, 41);
    u.link.receive(msg({ t: 'worldChanged', game: 41, gameStats: 'bad' }));
    await until(() => u.logs.some((l) => l.msg === 'a round result that does not read: not kept'));
    expect(sent(u, 'roundResult')).toEqual([]);
  }, 20_000);

  it('SA-8a: the default onResult signs the raw report over s2u-host-result with the node key, keeps it in the outbox, sends it', async () => {
    const dataDir = join(root, `out-sign-${Date.now()}`);
    const u = await up({ dataDir });
    await place(u, 41);
    u.link.receive(msg({ t: 'worldChanged', game: 41, genericField3: 2 }));
    await until(() => sent(u, 'roundResult').length > 0);
    const m = sent(u, 'roundResult')[0]!;
    expect(m).toMatchObject({ t: 'roundResult', game: 41, match: { serial: 1, startedAt: 9000 }, key: 2 });
    const raw = m.raw as string;
    expect(JSON.parse(raw)).toEqual({
      game: 41, match: { serial: 1, startedAt: 9000 }, key: 2,
      result: { kind: 'round', match: { room: 41, serial: 1, startedAt: 9000 }, round: 2 }, info: { playersAtStart: 2, password: false },
    });
    const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: u.pair.publicKey.slice('s2u-node-pub.'.length) }, format: 'jwk' });
    const input = Buffer.from(`s2u-host-result\n1\n${u.sup.hostId}\n${raw}`, 'utf8');
    expect(verify(null, input, pub, Buffer.from(m.sig as string, 'base64url'))).toBe(true);
    const onDisk = readFileSync(join(dataDir, HOST_OUTBOX_FILE), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(onDisk).toEqual([{ hostId: u.sup.hostId, game: 41, match: { serial: 1, startedAt: 9000 }, key: 2, raw, sig: m.sig }]);
    u.link.receive(msg({ t: 'resultAck', game: 41, match: { serial: 1, startedAt: 9000 }, key: 2, outcome: 'counted' }));
    await u.sup.stop();                                                    // the review's F3: the stop flushes the batched acks
    live.splice(live.indexOf(u), 1);
    expect(readFileSync(join(dataDir, HOST_OUTBOX_FILE), 'utf8')).toBe('');
  }, 20_000);

  it('SA-8a fold F6: a second supervisor on the same HOST_DATA_DIR refuses to start, naming it; a stale lock is replaced', async () => {
    const dataDir = join(root, `out-lock-${Date.now()}`);
    const a = await up({ dataDir });
    await expect(up({ dataDir })).rejects.toThrow(new RegExp(`HOST_DATA_DIR.*${dataDir.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
    expect(JSON.parse(readFileSync(join(dataDir, HOST_DATA_DIR_LOCK_FILE), 'utf8'))).toMatchObject({ pid: process.pid });   // N2: { pid, start }
    await a.sup.stop();
    live.splice(live.indexOf(a), 1);
    const b = await up({ dataDir });                                       // the first gone: the lock released
    await b.sup.stop();
    live.splice(live.indexOf(b), 1);
    writeFileSync(join(dataDir, HOST_DATA_DIR_LOCK_FILE), '2147483646\n');   // a supervisor that died without its release
    const c = await up({ dataDir });
    expect(c.logs.some((l) => l.msg === 'HOST_DATA_DIR: a stale lock replaced' && l.pid === 2147483646)).toBe(true);
  }, 30_000);

  it('SA-8a: a supervisor restart resends every unacked result in order', async () => {
    const dataDir = join(root, `out-restart-${Date.now()}`);
    const a = await up({ dataDir });
    await place(a, 41);
    a.link.receive(msg({ t: 'worldChanged', game: 41, genericField3: 1 }));
    await until(() => sent(a, 'roundResult').length === 1);
    a.link.receive(msg({ t: 'worldChanged', game: 41, genericField3: 2 }));
    await until(() => sent(a, 'roundResult').length === 2);
    const first = sent(a, 'roundResult');
    a.link.receive(msg({ t: 'resultAck', game: 41, match: { serial: 1, startedAt: 9000 }, key: 1, outcome: 'counted' }));
    await a.sup.stop();                                                    // unacked: round 2
    live.splice(live.indexOf(a), 1);
    const b = await up({ dataDir, privateKey: a.pair.privateKey });        // the same host, restarted
    expect(sent(b, 'roundResult')).toEqual([first[1]]);
    expect(b.logs.some((l) => l.msg === 'results outbox in memory only (no HOST_DATA_DIR): a supervisor restart loses the unacked')).toBe(false);
  }, 30_000);
});

describe('SA-42: a failed outbox append -- the result held and sent, the error logged, the door\'s /health says outboxFailing', () => {
  const health = async (u: Up): Promise<Record<string, unknown>> => (await (await fetch(`http://127.0.0.1:${u.sup.door!.port}/health`)).json()) as Record<string, unknown>;

  it('a round\'s result the disk refuses: logged with its game and round, sent to central anyway; outboxFailing true, then absent once written', async () => {
    const dataDir = join(root, `out-failing-${Date.now()}`);
    const u = await up({ dataDir });
    await place(u, 41);
    expect(await health(u)).not.toHaveProperty('outboxFailing');
    mkdirSync(join(dataDir, HOST_OUTBOX_FILE));                            // the failure injected: no write reaches the file
    u.link.receive(msg({ t: 'worldChanged', game: 41, genericField3: 1 }));
    await until(() => sent(u, 'roundResult').length === 1);               // held in memory: sent, not dropped
    expect(sent(u, 'roundResult')[0]).toMatchObject({ game: 41, match: { serial: 1, startedAt: 9000 }, key: 1 });
    const failed = u.logs.filter((l) => l.level === 'error' && l.file === HOST_OUTBOX_FILE);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ game: 41, match: 1, key: 1 });
    expect(JSON.stringify(failed[0])).not.toContain(dataDir.replace(/\\/g, '\\\\'));
    const h = await health(u);
    expect(h).toMatchObject({ ok: true, outboxFailing: true });
    expect(Object.keys(h)).not.toContain('error');
    rmSync(join(dataDir, HOST_OUTBOX_FILE), { recursive: true, force: true });   // the disk takes writes again
    u.link.receive(msg({ t: 'worldChanged', game: 41, genericField3: 2 }));
    await until(() => sent(u, 'roundResult').length === 2);
    expect(await health(u)).not.toHaveProperty('outboxFailing');
    const onDisk = readFileSync(join(dataDir, HOST_OUTBOX_FILE), 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { key: number }).key);
    expect(onDisk).toEqual([1, 2]);                                        // the held one written first, in order
  }, 20_000);

  it('SA-46a: /health\'s outbox is the outbox\'s depth -- 1 while a round\'s result is unacked, 0 after its ack', async () => {
    const u = await up({ dataDir: join(root, `out-depth-${Date.now()}`) });
    await place(u, 41);
    expect(await health(u)).toMatchObject({ outbox: 0 });
    u.link.receive(msg({ t: 'worldChanged', game: 41, genericField3: 1 }));
    await until(() => sent(u, 'roundResult').length === 1);
    expect(await health(u)).toMatchObject({ outbox: 1 });
    u.link.receive(msg({ t: 'resultAck', game: 41, match: { serial: 1, startedAt: 9000 }, key: 1, outcome: 'counted' }));
    expect(await health(u)).toMatchObject({ outbox: 0 });
  }, 20_000);
});

describe('SA-25 OUTBOX-DURABLE: the outbox on disk whenever a data directory is named, in memory only when asked', () => {
  it('a supervisor with a data directory and no release name (unreleased) writes its outbox file at the first result', async () => {
    const dataDir = join(root, `out-unreleased-${Date.now()}`);
    const a = await up({ dataDir, version: 'unreleased' });
    await place(a, 41);
    a.link.receive(msg({ t: 'worldChanged', game: 41, genericField3: 1 }));
    await until(() => sent(a, 'roundResult').length === 1);
    const file = join(dataDir, 'results.outbox');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8').split('\n').filter(Boolean)).toHaveLength(1);
  }, 30_000);

  it('OUTBOX=memory (the supervisor\'s outbox: \'memory\'): in memory with its warning, no outbox file, the data directory kept for the rest', async () => {
    const dataDir = join(root, `out-memory-${Date.now()}`);
    const a = await up({ dataDir, outbox: 'memory' } as Partial<SupervisorOptions>);
    expect(a.logs.some((l) => l.msg === 'results outbox in memory only (OUTBOX=memory): a supervisor restart loses the unacked')).toBe(true);
    await place(a, 41);
    a.link.receive(msg({ t: 'worldChanged', game: 41, genericField3: 1 }));
    await until(() => sent(a, 'roundResult').length === 1);
    expect(existsSync(join(dataDir, 'results.outbox'))).toBe(false);
  }, 30_000);
});

describe('SA-27 DOOR-CONFIG: a door with no public base is refused at the start', () => {
  it('a supervisor with a door and no doorPublic (DOOR_PUBLIC_URL) refuses to start, naming it -- no fallback to the welcome\'s name', async () => {
    await expect(up({ doorPublic: undefined })).rejects.toThrow(/DOOR_PUBLIC_URL/);
  }, 30_000);

  it('the review\'s F2: a supervisor with a data directory and no door starts, and reports no replays (none can be served)', async () => {
    const dataDir = join(root, `no-door-${Date.now()}`);
    const a = await up({ dataDir, door: undefined, doorPublic: undefined });
    await new Promise((r) => setTimeout(r, 200));                      // the welcome's inventory, had there been one
    expect(sent(a, 'replays')).toEqual([]);
  }, 30_000);
});

describe('OBF-4: an update pending told to the games (a welcome whose release is not this host\'s, as central\'s hostLags)', () => {
  it('told true to each game at such a welcome and at a later boot; false once a welcome names this release again; nothing at this release', async () => {
    const u = await up();
    await place(u, 41);
    await sleep(100);
    expect(got(u, 41, 'updatePending')).toHaveLength(0);                // welcomed at this host's release: nothing told
    const pendings = (game: number): boolean[] => got(u, game, 'updatePending').map((l) => (JSON.parse(l.line as string) as { pending: boolean }).pending);
    const rewelcome = (release: string): void => {
      u.link.closed(1006, '');
      u.p = recorder();
      u.link.opened(u.p);
      u.link.receive(msg({ t: 'challenge', nonce: 'n2' }));
      u.link.receive(msg({ t: 'welcome', hostId: u.sup.hostId, name: 'FIREHUGE', region: 'us-east', release, digests: {}, reportMs: 5000, origins: ORIGINS }));
    };
    rewelcome('20261030-newer');
    await until(() => pendings(41).length > 0);
    expect(pendings(41)).toEqual([true]);
    await place(u, 42);                                                 // placed while the update is pending: told after its boot
    await until(() => pendings(42).length > 0);
    expect(pendings(42)).toEqual([true]);
    rewelcome('20261030-newer');                                        // the same again: nothing more
    rewelcome(RELEASE);
    await until(() => pendings(41).length > 1 && pendings(42).length > 1);
    expect(pendings(41)).toEqual([true, false]);
    expect(pendings(42)).toEqual([true, false]);
  }, 20_000);
});

describe('SA-7c2: a game\'s end', () => {
  it('gameEnded: the process\'s own gameClosed relayed once, the door told, its holds released, the table emptied', async () => {
    const u = await up();
    await place(u, 41);
    u.link.receive(msg({ t: 'admit', game: 41, account: 7, name: 'Bravo', join: 0 }));
    await until(() => sent(u, 'seatHeld').length > 0);
    u.link.receive(msg({ t: 'gameEnded', game: 41 }));
    await until(() => u.sup.games().length === 0);
    expect(sent(u, 'gameClosed')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 41, reason: 'ended' }]);
    expect(u.sup.door!.stats().routes).toBe(0);
    expect(u.link.holds()).toEqual([]);
    expect(u.sup.state().games).toEqual([]);
  }, 20_000);

  it('exit 70 with no gameClosed: told "failed"; any other exit: "crashed"', async () => {
    const u = await up();
    await place(u, 41);
    await place(u, 42);
    u.link.receive(msg({ t: 'loadoutChanged', game: 41, account: 70, loadouts: [], factsSeq: 1 }));
    u.link.receive(msg({ t: 'loadoutChanged', game: 42, account: 3, loadouts: [], factsSeq: 1 }));
    await until(() => sent(u, 'gameClosed').length === 2);
    expect(sent(u, 'gameClosed')).toEqual(expect.arrayContaining([
      // LATER 537: with the exit's detail (the stub prints no fatal line)
      { v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 41, reason: 'failed', detail: { code: 70, signal: null } },
      { v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 42, reason: 'crashed', detail: { code: 3, signal: null } },
    ]));
  }, 20_000);

  it('LATER 537: a child that aborts on its heap (SIGABRT, no close of its own) is told "crashed" with { code, signal, fatal: "heap" }; one that closes itself carries none', async () => {
    const made: { tell: (m: UpMessage | null) => void; exit: (code: number | null, signal: string | null) => void; line: (l: string) => void }[] = [];
    const fake = (onLine?: (line: string) => void): MatchChild => {
      const f = { tell: (_m: UpMessage | null) => undefined as void, exit: (_c: number | null, _s: string | null) => undefined as void, line: onLine ?? (() => undefined) };
      made.push(f);
      return { pid: undefined, exited: false, send: () => undefined, onMessage: (h) => { f.tell = h; }, onExit: (h) => { f.exit = h; }, kill: () => undefined };
    };
    const spawn = ((_vars: Record<string, string>, _rec: unknown, onLine?: (line: string) => void) => fake(onLine)) as unknown as SupervisorOptions['spawn'];
    const u = await up({ spawn, cap: 3 });
    for (const [i, game] of [41, 42, 43].entries()) {
      const placing = place(u, game);
      await until(() => made.length > i);
      made[i]!.tell({ t: 'ready', game, port: 4000 + game });
      expect((await placing).t).toBe('placed');
    }
    // 41: V8's abort on stderr, then SIGABRT
    made[0]!.line(JSON.stringify({ level: 'info', msg: 'round', name: 'Alfa' }));
    made[0]!.line('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory');
    made[0]!.exit(null, 'SIGABRT');
    // 42: the last resort's line, then exit 70
    made[1]!.line(JSON.stringify({ level: 'fatal', msg: 'uncaught', kind: 'uncaughtException', error: 'TypeError' }));
    made[1]!.exit(70, null);
    // 43: its own close, then a clean exit
    made[2]!.tell({ t: 'gameClosed', game: 43, reason: 'empty' } as UpMessage);
    made[2]!.exit(0, null);
    await until(() => sent(u, 'gameClosed').length === 3);
    expect(sent(u, 'gameClosed')).toEqual([
      { v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 41, reason: 'crashed', detail: { code: null, signal: 'SIGABRT', fatal: 'heap' } },
      { v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 42, reason: 'failed', detail: { code: 70, signal: null, fatal: 'TypeError' } },
      { v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 43, reason: 'empty' },
    ]);
    // the supervisor's own line names the fatal too, never the child's text
    const said = u.logs.filter((l) => l.msg === 'a match process ended with no close of its own');
    expect(said.map((l) => [l.game, l.fatal])).toEqual([[41, 'heap'], [42, 'TypeError']]);
  }, 20_000);

  /**
   * LATER 537's review F1: a child's 'exit' can come before its stdio has drained, and V8 writes its FATAL line just before
   * abort() -- a fake child whose streams end when the test says (`onStreamsEnd`), its lines written after its exit.
   */
  type LateChild = { tell: (m: UpMessage | null) => void; exit: (code: number | null, signal: string | null) => void; line: (l: string) => void; streamsEnd: () => void };
  async function lateUp(o: Partial<SupervisorOptions> = {}): Promise<{ u: Up; made: LateChild[] }> {
    const made: LateChild[] = [];
    const spawn = ((_vars: Record<string, string>, _rec: unknown, seen?: (line: string) => void) => {
      const ends: (() => void)[] = [];
      let ended = false;
      const f: LateChild = {
        tell: () => undefined, exit: () => undefined, line: seen ?? (() => undefined),
        streamsEnd: () => { ended = true; for (const h of ends.splice(0)) h(); },
      };
      made.push(f);
      const child = {
        pid: undefined, exited: false, send: () => undefined, kill: () => undefined,
        onMessage: (h: (m: UpMessage | null) => void) => { f.tell = h; },
        onExit: (h: (code: number | null, signal: string | null) => void) => { f.exit = h; },
        onStreamsEnd: (h: () => void) => { if (ended) h(); else ends.push(h); },
      };
      return child as unknown as MatchChild;
    }) as unknown as SupervisorOptions['spawn'];
    const u = await up({ spawn, ...o });
    return { u, made };
  }
  async function readyOn(u: Up, made: LateChild[], game: number): Promise<LateChild> {
    const n = made.length;
    const placing = place(u, game);
    await until(() => made.length > n);
    const c = made[n]!;
    c.tell({ t: 'ready', game, port: 4000 + game });
    expect((await placing).t).toBe('placed');
    return c;
  }
  const HEAP = 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory';

  it('LATER 537 F1: the FATAL line after the exit still names "heap" -- the close waits for the streams, the table and the door do not', async () => {
    const { u, made } = await lateUp();
    const c = await readyOn(u, made, 41);
    c.exit(null, 'SIGABRT');                                               // the exit first: the streams still draining
    expect(u.sup.games()).toEqual([]);                                     // the table at once, as before
    expect(u.sup.door!.stats().routes).toBe(0);                            // the door at once, as before
    expect(sent(u, 'gameClosed')).toEqual([]);                             // the close waits for the streams' end
    c.line(HEAP);
    c.streamsEnd();
    await until(() => sent(u, 'gameClosed').length === 1);
    expect(sent(u, 'gameClosed')).toEqual([
      { v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 41, reason: 'crashed', detail: { code: null, signal: 'SIGABRT', fatal: 'heap' } },
    ]);
  }, 20_000);

  it('LATER 537 F1: streams that never end hold the close no longer than its bound; a stop sends a held close before its bye', async () => {
    const { u, made } = await lateUp({ closeDetailWaitMs: 30 } as Partial<SupervisorOptions>);
    const c = await readyOn(u, made, 41);
    c.exit(null, 'SIGKILL');
    await until(() => sent(u, 'gameClosed').length === 1, 2_000);
    expect(sent(u, 'gameClosed')[0]).toEqual({ v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 41, reason: 'crashed', detail: { code: null, signal: 'SIGKILL' } });
    // a held close at the stop: sent at once, before the bye, the stop not held by it
    const v = await lateUp({ closeDetailWaitMs: 600_000 } as Partial<SupervisorOptions>);
    const d = await readyOn(v.u, v.made, 42);
    d.exit(null, 'SIGKILL');
    expect(sent(v.u, 'gameClosed')).toEqual([]);
    const t0 = Date.now();
    await v.u.sup.stop();
    expect(Date.now() - t0).toBeLessThan(5_000);
    const i = v.u.p.sent.findIndex((m) => m.t === 'gameClosed');
    const bye = v.u.p.sent.findIndex((m) => m.t === 'bye');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(bye).toBeGreaterThan(i);
    expect(v.u.p.sent[i]).toMatchObject({ game: 42, reason: 'crashed', detail: { code: null, signal: 'SIGKILL' } });
  }, 20_000);

  it('LATER 537 F1 re-look: a close held across a drop goes in the hello\'s closed list once, with its detail, and is never sent again live', async () => {
    const { u, made } = await lateUp({ closeDetailWaitMs: 200 } as Partial<SupervisorOptions>);
    const c = await readyOn(u, made, 41);
    c.line(HEAP);
    c.exit(null, 'SIGABRT');                                               // its streams still open: the close held
    expect(sent(u, 'gameClosed')).toEqual([]);
    u.link.closed(1006, '');                                               // the link drops while it is held
    const p2 = recorder();
    u.link.opened(p2);
    u.link.receive(msg({ t: 'challenge', nonce: 'n2' }));                 // the hello: the held close told first
    const hellos = p2.sent.filter((m) => m.t === 'hello') as { closed: { game: number; reason: string; detail?: unknown }[] }[];
    expect(hellos).toHaveLength(1);
    expect(hellos[0]!.closed.filter((x) => x.game === 41)).toEqual([
      { game: 41, reason: 'crashed', detail: { code: null, signal: 'SIGABRT', fatal: 'heap' } },
    ]);
    u.link.receive(msg({ t: 'welcome', hostId: u.sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: ORIGINS }));
    expect(u.link.phase).toBe('live');
    c.streamsEnd();                                                        // the streams end later: nothing more told
    await sleep(400);                                                      // past the 200 ms wait: its timer told nothing either
    expect(p2.sent.filter((m) => m.t === 'gameClosed')).toEqual([]);
    expect(sent(u, 'gameClosed')).toEqual([]);                             // nor on the dropped link
    expect(u.logs.filter((l) => l.msg === 'a match process ended with no close of its own')).toHaveLength(1);
  }, 20_000);

  it('HOST-LAST-RESORT: refusePlacements refuses a new placement `draining` at once and touches nothing else', async () => {
    const u = await up();
    await place(u, 41);
    u.sup.refusePlacements();
    const refused = await place(u, 42);
    expect(refused).toMatchObject({ t: 'placeRefused', reason: 'draining' });
    expect(String(refused['reason']).length).toBeLessThanOrEqual(PLACE_REFUSED_REASON_MAX);
    expect(got(u, 41, 'drain')).toHaveLength(0);                          // the running game is not told to drain
    expect(u.sup.games().map((g) => g.game)).toEqual([41]);
    expect(u.link.phase).toBe('live');                                     // no bye: the link is kept
    await u.sup.stop();
  }, 20_000);

  it('the drain: placements refused, drain sent over the pipe, each gameClosed relayed, then bye', async () => {
    const u = await up();
    await place(u, 41);
    const drained = u.sup.drain();
    expect(await place(u, 42)).toMatchObject({ t: 'placeRefused', reason: 'draining' });
    await drained;
    expect(got(u, 41, 'drain')).toHaveLength(1);
    expect(sent(u, 'gameClosed')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 41, reason: 'drain' }]);
    expect(u.p.sent.at(-1)).toMatchObject({ t: 'bye' });
    expect(u.link.phase).toBe('stopped');
  }, 20_000);

  it('the stop: drain twice over the pipe; a process still there after the stop wait is killed by its own handle', async () => {
    const u = await up({ modes: { 41: 'deaf' }, spawnReadyWaitMs: 5_000, stopWaitMs: 300 });
    u.link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => got(u, 41, 'boot').length > 0);
    const child = u.children[0]!;
    let exited = false;
    child.onExit(() => { exited = true; });
    await u.sup.stop();
    expect(exited).toBe(true);
    expect(got(u, 41, 'drain').length).toBeGreaterThanOrEqual(1);
    expect(u.sup.games()).toEqual([]);
    expect(SUPERVISOR_STOP_WAIT_MS_ADAPTATION).toBe(5_000);
  }, 20_000);

  it('the batch review\'s F1: the stop\'s last resort is SIGKILL (a match process traps SIGTERM as a drain), and the stop ends even if no exit comes', async () => {
    const kills: (string | undefined)[] = [];
    const never: MatchChild = { pid: undefined, exited: false, send: () => undefined, onMessage: () => undefined, onExit: () => undefined, kill: (signal?: NodeJS.Signals) => { kills.push(signal); } };
    const u = await up({ spawn: () => never, spawnReadyWaitMs: 60_000, stopWaitMs: 50, killWaitMs: 50 });
    u.link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => u.sup.games().length === 1);
    const t0 = Date.now();
    await u.sup.stop();
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(kills).toEqual(['SIGKILL']);
    expect(u.logs.some((l) => l.msg === 'a match process not reaped after its kill: the stop goes on' && l.game === 41)).toBe(true);
    expect(u.p.sent.at(-1)).toMatchObject({ t: 'bye' });
    expect(SUPERVISOR_KILL_WAIT_MS_ADAPTATION).toBe(2_000);
  }, 20_000);

  it('the batch review\'s F1: a real process that traps SIGTERM and ignores the drain still goes at the stop', async () => {
    const u = await up({ modes: { 41: 'deaf' }, spawnReadyWaitMs: 60_000, stopWaitMs: 300, childEnv: { ...process['env'], STUB_TRAP_TERM: '1' } });
    u.link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => got(u, 41, 'boot').length > 0);
    let exited = false;
    u.children[0]!.onExit(() => { exited = true; });
    await u.sup.stop();
    expect(exited).toBe(true);
  }, 20_000);

  it('the batch review\'s F5: the slow-start wait refuses the placement at once; a ready after it answers nothing and routes nothing', async () => {
    let tell: ((m: UpMessage | null) => void) | null = null;
    const kills: (string | undefined)[] = [];
    const late: MatchChild = { pid: undefined, exited: false, send: () => undefined, onMessage: (h) => { tell = h; }, onExit: () => undefined, kill: (s?: NodeJS.Signals) => { kills.push(s); } };
    const u = await up({ spawn: () => late, spawnReadyWaitMs: 50, stopWaitMs: 10, killWaitMs: 10 });
    expect(await place(u, 41)).toMatchObject({ t: 'placeRefused', game: 41, reason: 'slow start' });
    expect(kills.length).toBe(1);
    tell!({ t: 'ready', game: 41, port: 4321 });
    await sleep(20);
    expect(answers(u, 41)).toHaveLength(1);
    expect(u.sup.door!.stats().routes).toBe(0);
    expect(u.sup.state().games).toEqual([]);
  }, 20_000);

  it('SA-35 (the release review\'s H1): a throw while handling one process\'s message ends that game only, logged; the others play on', async () => {
    let tell: ((m: UpMessage | null) => void) | null = null;
    const kills: (string | undefined)[] = [];
    const exits: ((code: number | null, signal: string | null) => void)[] = [];
    const bad: MatchChild = {
      pid: undefined, exited: false, send: () => undefined, onMessage: (h) => { tell = h; }, onExit: (h) => { exits.push(h); },
      kill: (s?: NodeJS.Signals) => { kills.push(s); (bad as { exited: boolean }).exited = true; for (const h of exits) h(null, s ?? 'SIGTERM'); },
    };
    // game 41's process a fake the test speaks for; any other the stub process, as `up`'s own
    let u!: Up;
    u = await up({
      spawnReadyWaitMs: 5_000,
      spawn: (vars, rec) => rec.game === 41 ? bad : forkMatch({ entry: STUB, execArgv: [], env: { ...vars, STUB_MODE: 'ok' }, onLine: (line) => u.logs.push({ game: rec.game, line }) }),
    });
    const logs = u.logs;
    await place(u, 42);                                                     // a live game
    expect(u.sup.door!.stats().routes).toBe(1);
    u.link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => tell !== null);
    // a ready naming port 0, past the parse (a child's bug, or a compromised one): the door's route throws on it
    expect(() => tell!({ t: 'ready', game: 41, port: 0 })).not.toThrow();
    await until(() => answers(u, 41).length > 0);
    expect(answers(u, 41)).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'placeRefused', game: 41, reason: 'pipe fault' }]);
    expect(kills).toEqual(['SIGKILL']);                                     // ended by its own handle, as the stop's last resort
    expect(logs).toContainEqual(expect.objectContaining({ level: 'error', msg: 'a pipe message the supervisor could not handle: its game ended', game: 41, t: 'ready', error: 'Error' }));
    expect(u.sup.games().map((g) => g.game)).toEqual([42]);
    expect(u.sup.door!.stats().routes).toBe(1);                             // the other game still routed
    expect(sent(u, 'gameClosed')).toEqual([]);                              // 41 was never placed; 42 untouched
    // the other plays on: its seat relayed as before
    u.link.receive(msg({ t: 'admit', game: 42, account: 7, name: 'Bravo', join: 0 }));
    await until(() => sent(u, 'seatHeld').length > 0);
    expect(sent(u, 'seatHeld')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'seatHeld', account: 7, game: 42 }]);
  }, 20_000);
});

describe('SA-28 HOST-DRAIN: central\'s drain', () => {
  const health = async (u: Up): Promise<Record<string, unknown>> => (await (await fetch(`http://127.0.0.1:${u.sup.door!.port}/health`)).json()) as Record<string, unknown>;

  it('central\'s drain: placements refused, drain sent down the pipe once, the game\'s own close relayed (a normal end), the link kept, /health draining', async () => {
    const u = await up();
    await place(u, 41);
    u.link.receive(msg({ t: 'drain', reason: 'revoke' }));
    expect(await place(u, 42)).toMatchObject({ t: 'placeRefused', reason: 'draining' });
    await until(() => sent(u, 'gameClosed').length === 1);
    expect(got(u, 41, 'drain')).toHaveLength(1);                         // the process's own drain: its round finishes, then it closes
    expect(sent(u, 'gameClosed')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'gameClosed', game: 41, reason: 'drain' }]);
    expect(sent(u, 'bye')).toEqual([]);                                   // the supervisor stays: central closes when it is done
    expect(u.link.phase).toBe('live');
    expect(await health(u)).toMatchObject({ draining: true });
    expect(u.logs).toContainEqual(expect.objectContaining({ msg: 'drained by central', reason: 'revoke' }));
  }, 20_000);

  it('a drained host re-welcomed is still drained: the welcome carries it', async () => {
    const u = await up();
    u.link.closed(1006, 'dropped');
    const p2 = recorder();
    u.link.opened(p2);
    u.link.receive(msg({ t: 'challenge', nonce: 'n2' }));
    u.link.receive(msg({ t: 'welcome', hostId: u.sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: ORIGINS, drain: 'revoke' }));
    expect(u.link.phase).toBe('live');
    u.p = p2 as typeof u.p;
    expect(await place(u, 43)).toMatchObject({ t: 'placeRefused', reason: 'draining' });
    expect(await health(u)).toMatchObject({ draining: true });
  }, 20_000);

  it('the operator\'s stop after central\'s drain sends no second drain down the pipe (a second would stop the round at once)', async () => {
    const u = await up({ modes: { 41: 'playing' } });
    await place(u, 41);
    u.link.receive(msg({ t: 'drain', reason: 'revoke' }));
    await until(() => got(u, 41, 'drain').length === 1);
    void u.sup.drain();
    await sleep(200);
    expect(got(u, 41, 'drain')).toHaveLength(1);
  }, 20_000);
});

/** SA-29's review F1: central rotated (its `keysChanged`): the document fetched at once, past the ask's window, and pushed. */
describe("SA-29's review F1: central's keysChanged", () => {
  it('refetches at once -- inside the keysWanted window -- and pushes the keys to every process; the link stays up', async () => {
    const u = await up();
    await place(u, 41);
    await place(u, 42);
    const before = got(u, 41, 'keys').length + got(u, 42, 'keys').length;
    expect(u.fetches()).toBe(1);                                          // the welcome's
    u.link.receive(msg({ t: 'keysChanged' }));
    await until(() => u.fetches() === 2);
    await until(() => got(u, 41, 'keys').length > 0 && got(u, 42, 'keys').length > 0 && got(u, 41, 'keys').length + got(u, 42, 'keys').length > before);
    expect(u.logs.filter((l) => l.msg === 'control link refused a message')).toEqual([]);
    u.link.receive(msg({ t: 'keysChanged', extra: 1 }));                  // a stray field: still only a refetch
    await until(() => u.fetches() === 3);
  }, 20_000);
});

/**
 * SA-29's re-check L1: central rotated while the link was down (its keysChanged lost with it) and the host's last fetch
 * was inside the keysWanted window -- the welcome fetches the document anyway, so the new key's first token is seated.
 */
describe("SA-29's re-check L1: the welcome fetches the key document whatever the window", () => {
  it('a rotation during an outage under 10 s: the welcome refetches and pushes the new document to every process', async () => {
    const u = await up();
    await place(u, 41);
    u.link.closed(1006, 'dropped');                                       // the outage; central rotates meanwhile
    DOC.keys.push({ kty: 'OKP', crv: 'Ed25519', x: 'y', kid: 'k2', alg: 'EdDSA', use: 'sig' });   // the document central serves now
    try {
      u.clock.t += 2_000;                                                 // well inside the 10 s window
      u.link.opened(recorder());
      u.link.receive(msg({ t: 'challenge', nonce: 'n2' }));
      u.link.receive(msg({ t: 'welcome', hostId: u.sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: ORIGINS }));
      await until(() => u.fetches() === 2);
      await until(() => got(u, 41, 'keys').some((l) => String(l.line).includes('"k2"')));
    } finally { DOC.keys.pop(); }
  }, 20_000);
});

/**
 * BOTS-LAND item 5 (OT.R81; H315's defence in depth): a game's `bots` (its CPUs, counted in `players`) and `match` (the
 * room's match serial) reach central as the match process reports them -- the pipe's `status`, the supervisor's table,
 * the link's report -- and one that omits them arrives without them (an older process). The host's `users` count people:
 * a game's CPUs are taken out of it.
 */
describe('BOTS-LAND: the host relays a game\'s CPUs and match to central', () => {
  const lastReport = (u: Up) => { u.link.report(); return sent(u, 'report').at(-1) as { games: Record<string, unknown>[]; users: number }; };

  it('a status carrying `bots: 2, match: 3` arrives in the link\'s report with both; one without them arrives without them', async () => {
    const u = await up({ modes: { 41: 'bots' } });
    expect((await place(u, 41)).t).toBe('placed');
    expect((await place(u, 42)).t).toBe('placed');
    const games = lastReport(u).games;
    expect(games.find((g) => g.game === 41)).toMatchObject({ players: 3, bots: 2, match: 3, launched: true, rules: 'respawn' });
    const older = games.find((g) => g.game === 42)!;
    expect('bots' in older || 'match' in older).toBe(false);
  }, 20_000);

  // P537-F1, BTL.R10 (the review's finding 1): an all-human bot match's `unranked` relayed as the process reports it --
  // the pipe's `status`, the supervisor's table, the link's report -- and read by central's own reader (`readHostState`)
  // unchanged, so placement's `noteBots` sees it; a game without it arrives without it
  it('a status carrying `unranked: true` with `bots: 0` arrives in the link\'s report, and central reads it unchanged', async () => {
    const u = await up({ modes: { 41: 'unranked' } });
    expect((await place(u, 41)).t).toBe('placed');
    expect((await place(u, 42)).t).toBe('placed');
    u.link.report();
    const report = sent(u, 'report').at(-1) as Record<string, unknown> & { games: Record<string, unknown>[] };
    const relayed = report.games.find((g) => g.game === 41)!;
    expect(relayed).toMatchObject({ players: 2, bots: 0, match: 4, unranked: true, launched: true, rules: 'respawn' });
    expect('unranked' in report.games.find((g) => g.game === 42)!).toBe(false);
    const read = readHostState(JSON.parse(JSON.stringify(report)) as Record<string, unknown>);
    expect(read, 'central reads the host\'s report').not.toBeNull();
    expect(read!.games.find((g) => g.game === 41)).toMatchObject({ bots: 0, match: 4, unranked: true });
    const typed: ReportedGame = { game: 41, map: 'MP2', rules: 'respawn', round: 1, players: 2, spectators: 0, launched: true, host: 1, seats: [1], unranked: true };
    expect(typed.unranked).toBe(true);                                        // the host's type declares it (finding 1)
  }, 20_000);

  it('passes the plugin flag only to a community child, and never the node key, outbox, central URL or tunnel token', async () => {
    const secrets = {
      PATH: '/bin', NODE_KEY_FILE: '/k', OUTBOX_DIR: '/var/lib/s2u-outbox',
      CENTRAL_CONTROL_URL: 'wss://c/hosts/control', TUNNEL_TOKEN: 'x', S2U_COMMUNITY_PLUGINS: '1',
    };
    const community = await up({ tier: 'community', childEnv: secrets });
    expect((await place(community, 41)).t).toBe('placed');
    expect(community.envs[41]?.S2U_MATCH_TIER).toBe('community');
    expect(community.envs[41]?.S2U_COMMUNITY_PLUGINS).toBe('1');
    for (const name of ['NODE_KEY_FILE', 'OUTBOX_DIR', 'CENTRAL_CONTROL_URL', 'TUNNEL_TOKEN']) expect(community.envs[41], name).not.toHaveProperty(name);
    const trusted = await up({ childEnv: secrets });
    expect((await place(trusted, 42)).t).toBe('placed');
    expect(trusted.envs[42]).not.toHaveProperty('S2U_COMMUNITY_PLUGINS');
    expect(trusted.envs[42]).not.toHaveProperty('S2U_MATCH_TIER');
    expect(trusted.envs[42]).not.toHaveProperty('TUNNEL_TOKEN');
  }, 20_000);

  it('passes DRAIN_MAX_MS only to a community child', async () => {
    const community = await up({ tier: 'community', drainMaxMs: 540_000, childEnv: { PATH: '/bin', DRAIN_MAX_MS: '1' } });
    expect((await place(community, 41)).t).toBe('placed');
    expect(community.envs[41]?.['DRAIN_MAX_MS']).toBe('540000');
    const trusted = await up({ drainMaxMs: 540_000, childEnv: { PATH: '/bin', DRAIN_MAX_MS: '1' } });
    expect((await place(trusted, 42)).t).toBe('placed');
    expect(trusted.envs[42]).not.toHaveProperty('DRAIN_MAX_MS');
  }, 20_000);

  it('`users` counts people: a game\'s CPUs taken out of its players, its watchers counted', async () => {
    let tell: ((m: UpMessage | null) => void) | null = null;
    const child: MatchChild = { pid: undefined, exited: false, send: () => undefined, onMessage: (h) => { tell = h; }, onExit: () => undefined, kill: () => undefined };
    const u = await up({ spawn: () => child });
    const placing = place(u, 41);
    await until(() => tell !== null);
    tell!({ t: 'status', game: { game: 41, map: 'MP2', rules: 'respawn', round: 1, players: 3, spectators: 1, launched: true, host: 101, seats: [101, 102], bots: 2, match: 3 } } as UpMessage);
    tell!({ t: 'ready', game: 41, port: 4321 });
    expect((await placing).t).toBe('placed');
    const report = lastReport(u);
    expect(report.games[0]).toMatchObject({ players: 3, bots: 2, match: 3 });
    expect(report.users).toBe(2);                                          // one human player and one watcher
  }, 20_000);
});

/**
 * MS-3 (MS.R4; product track, an adaptation): central's welcome flag passed down to each game's process at its start
 * (`matchRecords` after `boot`), and the process's `matchRecord` parts forwarded to the link -- which sends them only
 * while central's welcome takes them. The child is in-process (no fork).
 */
describe('MS-3: the supervisor passes the flag down and forwards the record', () => {
  const part = { t: 'matchRecord' as const, part: 'open' as const, game: 41, match: { room: '41', serial: 1, startedAt: 9_000 }, map: 'MP2', mode: 'SUPPRESSION', gameType: 5,
    settings: { roundSeconds: 60, maxRounds: 3, friendlyFire: false, maxPlayers: 8, teamSize: 8, eqLimit: 0 }, lobbyName: '', host: '101', seats: [] };
  async function placed(flag: boolean) {
    let tell: ((m: UpMessage | null) => void) | null = null;
    const down: { t: string }[] = [];
    const child: MatchChild = { pid: undefined, exited: false, send: (m) => { down.push(m); }, onMessage: (h) => { tell = h; }, onExit: () => undefined, kill: () => undefined };
    const u = await up({ spawn: () => child });
    // a second link, welcomed with (or without) the flag: the supervisor's `welcomed` is the newest
    u.link.closed(1006, 'drop');
    u.p = recorder();
    u.link.opened(u.p);
    u.link.receive(msg({ t: 'challenge', nonce: 'n2' }));
    u.link.receive(msg({ t: 'welcome', hostId: u.sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: ORIGINS, ...(flag ? { matchRecords: true } : {}) }));
    const placing = place(u, 41);
    await until(() => tell !== null);
    tell!({ t: 'ready', game: 41, port: 4321 });
    expect((await placing).t).toBe('placed');
    return { u, down, tell: tell! };
  }

  it('MS-3: the hello flag is read and matchRecord forwarded', async () => {
    const { u, down, tell } = await placed(true);
    expect(down.map((m) => m.t).slice(0, 2)).toEqual(['boot', 'matchRecords']);
    tell(part);
    expect(sent(u, 'matchRecord')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, ...part }]);
  }, 20_000);

  it('MS-3: without the flag the process is not told, and a record that comes is not sent', async () => {
    const { u, down, tell } = await placed(false);
    expect(down.map((m) => m.t)).not.toContain('matchRecords');
    tell(part);
    expect(sent(u, 'matchRecord')).toEqual([]);
  }, 20_000);
});
