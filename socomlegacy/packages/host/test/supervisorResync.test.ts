import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, type HostLink, type LinkPort } from '../src/link';
import { forkMatch } from '../src/games';
import { startLocalSupervisor, type Supervisor } from '../src/supervisor';

/**
 * SA-38 WELCOME-RESYNC (the release review's H4; the server split, product track): central sends a placed game's state
 * again at every welcome (`placement.ts` `resync`). Every push is idempotent at the match process but a round's tell
 * (`seatsTold`), which tells every socket again (`match/src/game.ts` `seatsTold`): the supervisor relays one tell of a
 * game's match and round once, so a tell sent again after a reconnect that had reached the game is not told twice, and
 * one the reconnect lost is told. The other pushes are relayed as they come. A stub match process
 * (`helpers/stubMatchProcess.mjs`) prints what it receives; the link is driven by hand; keys are generated here.
 */

const here = dirname(fileURLToPath(import.meta.url));
const STUB = resolve(here, 'helpers/stubMatchProcess.mjs');
const RELEASE = '20261020-sa38test';
const DOC = { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'x', kid: 'k1', alg: 'EdDSA', use: 'sig' }], maxAge: 300 };

const root = mkdtempSync(join(tmpdir(), 'sa38-sup-'));
mkdirSync(join(root, 'RUN'), { recursive: true });
writeFileSync(join(root, 'RUN/MP2.ZDB'), 'RUN/MP2.ZDB');
afterAll(() => rmSync(root, { recursive: true, force: true }));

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

const started: Supervisor[] = [];
afterEach(async () => { for (const s of started.splice(0)) await s.stop(); });

async function up(): Promise<{ link: HostLink; p: LinkPort & { sent: Record<string, unknown>[] }; logs: Record<string, unknown>[] }> {
  const logs: Record<string, unknown>[] = [];
  let link!: HostLink;
  let fetched = false;
  const sup = await startLocalSupervisor({
    central: 'ws://127.0.0.1:1/hosts/control', privateKey: keygen().privateKey, version: RELEASE, region: 'us-east', cap: 2, disc: root,
    log: (l) => logs.push(l), connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
    door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
    childEnv: { ...process['env'], NODE_KEY_FILE: '/never', CENTRAL_CONTROL_URL: 'ws://x', DOOR_PORT: '1' },
    spawn: (vars, rec) => forkMatch({ entry: STUB, execArgv: [], env: { ...vars, STUB_MODE: 'ok' }, onLine: (line) => logs.push({ game: rec.game, line }) }),
    fetchKeys: async () => { fetched = true; return DOC; },
    outbox: 'memory',
  });
  started.push(sup);
  const p = { sent: [] as Record<string, unknown>[], send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); }, close() { /* the test's */ } };
  link.opened(p);
  link.receive(msg({ t: 'challenge', nonce: 'n' }));
  link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: [] }));
  await until(() => fetched);
  return { link, p, logs };
}

/** What the stub process of `game` printed it received, of type `t`. */
const got = (logs: Record<string, unknown>[], game: number, t: string) => logs.flatMap((l) => {
  if (l.game !== game || typeof l.line !== 'string') return [];
  try { const m = JSON.parse(l.line) as { stub?: string; t?: string }; return m.stub === 'got' && m.t === t ? [m as Record<string, unknown>] : []; } catch { return []; }
});

const told = (game: number, round: number, serial = 1) => ({
  t: 'seatsTold', game, match: { serial, startedAt: 9_000 }, round, told: [{ account: 101, rating: 1_200 + round, medal: 1, factsSeq: 10 + round }],
});

describe('SA-38: the supervisor relays a round\'s tell once', () => {
  it('a seatsTold sent again (a welcome\'s resync) is not relayed twice; the next round\'s and another match\'s are', async () => {
    const { link, p, logs } = await up();
    link.receive(msg({ t: 'place', game: 41, record: record(41) }));
    await until(() => p.sent.some((m) => m.t === 'placed' && m.game === 41));
    link.receive(msg(told(41, 1)));
    link.receive(msg(told(41, 1)));                                         // the resync's: reached the game already
    link.receive(msg({ t: 'hostChanged', game: 41, host: 101 }));            // relayed as it comes (idempotent at the game)
    link.receive(msg({ t: 'hostChanged', game: 41, host: 101 }));
    link.receive(msg(told(41, 2)));
    link.receive(msg(told(41, 1, 2)));                                       // another match's round 1
    await until(() => got(logs, 41, 'seatsTold').length >= 3);
    await until(() => got(logs, 41, 'hostChanged').length >= 2);
    expect(got(logs, 41, 'seatsTold').map((m) => [(m.match as { serial: number }).serial, m.round])).toEqual([[1, 1], [1, 2], [2, 1]]);
  }, 20_000);
});
