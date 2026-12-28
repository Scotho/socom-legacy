import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { TicketKeys, memoryKeyStore } from '../../central/src/tickets';
import { replayId, writeSidecar, type ReplaySidecar } from '../../match/src/replay/sidecar';
import { forkMatch } from '../src/games';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, HostLink, type LinkPort } from '../src/link';
import { HOST_REPLAYS_DIR } from '../src/replays';
import { GAME_TOKEN_ISSUER, startLocalSupervisor, type Supervisor, type SupervisorOptions } from '../src/supervisor';

/**
 * SA-9 P3 (the server split, SA.R9, SA.R24; product track, an adaptation): the supervisor keeps its games' replays --
 * each match process writes under `<HOST_DATA_DIR>/replays`, the supervisor sweeps it at its start and after each replay
 * a process finishes (the processes never sweep), and its door serves `/replays/<id>` behind central's grant, checked
 * against the key document the supervisor holds and central's page origins from the welcome. The link is driven by hand;
 * the children are the stub match process (`helpers/stubMatchProcess.mjs`); every one is the test's own.
 */

const here = dirname(fileURLToPath(import.meta.url));
const STUB = resolve(here, 'helpers/stubMatchProcess.mjs');
const RELEASE = '20261018-sa9test';
const ORIGIN = 'https://site.test';
const BODY = gzipSync(Buffer.from('a game recorded on this host'));
const NOW = Date.parse('2026-10-18T12:00:00.000Z');
// The replays' dates are set against the clock the supervisor's retention sweep reads (its `now`, `Date.now` here: the
// same option also judges the door's grants and the key document, so it is left real), never fixed. Fixed dates made
// these tests fail by the calendar once they were older than the sweep's `keepDays` (30 by default) -- on
// 2026-11-17 for 2026-10-18 (product track: a test's own clock; the sweep's rule unchanged and still under test below).
const DAY = 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const stamp = (ms: number): string => iso(ms).replace(/:/g, '-');
const RECENT = Date.now() - 2 * 3_600_000;                    // inside any keepDays: a kept replay
const LONG_AGO = Date.now() - 60 * DAY;                       // past the 7 days the retention case below sets

const dirs: string[] = [];
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 'sa9-sup-')); dirs.push(d); return d; };
const disc = tempDir();
mkdirSync(join(disc, 'RUN'), { recursive: true });
for (const f of ['RUN/MP2.ZDB', 'RUN/READERC.ZAR']) writeFileSync(join(disc, f), f);
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(10);
  }
}
const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const record = (game: number) => ({
  game, map: 'MP2', rulesSet: 0, rounds: 3, roundSeconds: 60, spectatorSlots: 2, weaponRestriction: 0, maxPlayers: 10, playerSeats: 8,
  host: 101, genericField3: 0, password: false, seats: [{ account: 101, name: 'Alfa', join: 0 }],
});
const side = (rel: string, over: Partial<ReplaySidecar> = {}): ReplaySidecar => ({
  id: replayId(rel), room: 'game/MP2/41', kind: 'game', map: 'MP2', rules: 'classic', gameType: '5',
  startedAt: iso(RECENT - 20 * 60_000), endedAt: iso(RECENT), ticks: 72_000, bytes: BODY.byteLength, reason: 'match-over',
  players: [{ name: 'Alfa', team: 'seal' }], accounts: [101], ...over,
});
async function plant(dir: string, rel: string, s: ReplaySidecar): Promise<string> {
  const file = join(dir, ...rel.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, BODY);
  await writeSidecar(file, s);
  return file;
}

interface Up { sup: Supervisor; link: HostLink; sent: Record<string, unknown>[]; envs: Record<number, Record<string, string>>; keys: TicketKeys; logs: Record<string, unknown>[] }
const live: Up[] = [];
afterEach(async () => { for (const u of live.splice(0)) await u.sup.stop(); });

async function up(o: Partial<SupervisorOptions> = {}): Promise<Up> {
  const pair = keygen();
  const keys = TicketKeys.open(memoryKeyStore(), NOW, GAME_TOKEN_ISSUER);
  const envs: Record<number, Record<string, string>> = {};
  const logs: Record<string, unknown>[] = [];
  let link!: HostLink;
  let fetched = 0;
  const sup = await startLocalSupervisor({
    central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 2, disc,
    log: (l) => logs.push(l), connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
    door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
    childEnv: { ...process['env'], REPLAYS_DIR: '/somewhere/else' },
    spawn: (vars, rec) => { envs[rec.game] = vars; return forkMatch({ entry: STUB, execArgv: [], env: { ...vars, STUB_MODE: 'ok' }, onLine: () => undefined }); },
    fetchKeys: async () => { fetched++; return keys.publicKeys(Date.now()); },
    ...o,
  });
  const sent: Record<string, unknown>[] = [];
  const port: LinkPort = { send: (t) => { sent.push(JSON.parse(t) as Record<string, unknown>); }, close: () => undefined };
  link.opened(port);
  link.receive(msg({ t: 'challenge', nonce: 'n' }));
  link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'host-a', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: [ORIGIN] }));
  await until(() => fetched > 0);
  const u = { sup, link, sent, envs, keys, logs };
  live.push(u);
  return u;
}

function fetchReplay(sup: Supervisor, id: string, grant: string): Promise<{ status: number; body: Buffer }> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: sup.door!.port, path: `/replays/${id}`, headers: { origin: ORIGIN, authorization: `Bearer ${grant}` }, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail);
    req.end();
  });
}

const R41 = `game_MP2_41/${stamp(RECENT - 20 * 60_000)}.s2r`;
const OLD = `game_MP2_40/${stamp(LONG_AGO - 20 * 60_000)}.s2r`;

describe('SA-9: the supervisor keeps its games\' replays (SA.R9, SA.R24)', () => {
  it('each match process writes under <HOST_DATA_DIR>/replays (the host\'s own REPLAYS_DIR is not passed on)', async () => {
    const data = tempDir();
    const u = await up({ dataDir: data });
    u.link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => u.envs[41] !== undefined);
    expect(u.envs[41]!['REPLAYS_DIR']).toBe(join(data, HOST_REPLAYS_DIR));
    expect(existsSync(join(data, HOST_REPLAYS_DIR))).toBe(true);
  }, 20_000);

  it('LATER 389: each match process reads this release\'s bot navigation directory (navDir), not the host\'s own', async () => {
    const data = tempDir(), navDir = join(data, 'nav', RELEASE);
    const u = await up({ dataDir: data, navDir, childEnv: { ...process['env'], S2U_BOT_NAV_DIR: '/somewhere/else' } });
    u.link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => u.envs[41] !== undefined);
    expect(u.envs[41]!['S2U_BOT_NAV_DIR']).toBe(navDir);
  }, 20_000);

  it('the door serves a kept replay to a grant for this host, and 404s a grant for another', async () => {
    const data = tempDir();
    await plant(join(data, HOST_REPLAYS_DIR), R41, side(R41));
    const u = await up({ dataDir: data });
    const id = replayId(R41);
    const mine = u.keys.signReplayGrant({ host: u.sup.hostId, rid: id, acct: 101 }, Date.now());
    const got = await fetchReplay(u.sup, id, mine);
    expect(got.status).toBe(200);
    expect(got.body.equals(BODY)).toBe(true);
    const theirs = u.keys.signReplayGrant({ host: 'B'.repeat(43), rid: id, acct: 101 }, Date.now());
    expect((await fetchReplay(u.sup, id, theirs)).status).toBe(404);
  }, 20_000);

  it('the retention sweeps at the start and after each replay a process finishes; the processes never do', async () => {
    const data = tempDir();
    const dir = join(data, HOST_REPLAYS_DIR);
    const before = await plant(dir, OLD, side(OLD, { room: 'game/MP2/40', startedAt: iso(LONG_AGO - 20 * 60_000), endedAt: iso(LONG_AGO) }));
    const KEPT = `game_MP2_39/${stamp(RECENT - 20 * 60_000)}.s2r`;            // its own room: game 41 is placed below
    const kept = await plant(dir, KEPT, side(KEPT, { room: 'game/MP2/39' }));  // inside the 7 days: the sweep keeps it
    const u = await up({ dataDir: data, replaysRetention: { keepDays: 7 } });
    await until(() => !existsSync(before));                                    // the start's sweep
    expect(existsSync(kept)).toBe(true);
    u.link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => u.sent.some((m) => m.t === 'placed' && m.game === 41));
    const later = await plant(dir, OLD, side(OLD, { room: 'game/MP2/40', startedAt: iso(LONG_AGO - 20 * 60_000), endedAt: iso(LONG_AGO) }));
    await sleep(50);
    expect(existsSync(later)).toBe(true);                                      // nothing sweeps between finishes
    u.link.receive(msg({ t: 'worldChanged', game: 41 }));                      // the stub then sends `replay`
    await until(() => !existsSync(later));
    expect(existsSync(kept)).toBe(true);                                       // the finish's sweep keeps it too
  }, 20_000);

  it('with no HOST_DATA_DIR (development), the host\'s REPLAYS_DIR passes as before and the door serves no replay', async () => {
    const u = await up();
    u.link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => u.envs[41] !== undefined);
    expect(u.envs[41]!['REPLAYS_DIR']).toBe('/somewhere/else');
    const g = u.keys.signReplayGrant({ host: u.sup.hostId, rid: replayId(R41), acct: 101 }, Date.now());
    expect((await fetchReplay(u.sup, replayId(R41), g)).status).toBe(404);
  }, 20_000);
});
