import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, HostLink, type LinkPort } from '../src/link';
import { forkMatch, type MatchChild } from '../src/games';
import { startLocalSupervisor, type Supervisor, type SupervisorOptions } from '../src/supervisor';

/**
 * WM-43a (LATER 367; product track, an adaptation): the supervisor's wiring of its watchdog (`watchdog.ts`) -- a placed
 * game's process watched from its `ready` at the port it named, unwatched at its exit, the hung count on the door's
 * `/metrics` as `s2u_host_games_hung`, and nothing ended. The probe is scripted (alive per port) so the test steps it;
 * the match process is the stub (`helpers/stubMatchProcess.mjs`); the link is driven by hand; the door on 127.0.0.1:0.
 */

const here = dirname(fileURLToPath(import.meta.url));
const STUB = resolve(here, 'helpers/stubMatchProcess.mjs');
const RELEASE = '20261115-wm43atest';
const DOC = { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'x', kid: 'k1', alg: 'EdDSA', use: 'sig' }], maxAge: 300 };
const root = mkdtempSync(join(tmpdir(), 'wm43a-sup-'));
mkdirSync(join(root, 'RUN'), { recursive: true });
for (const f of ['RUN/MP2.ZDB', 'RUN/READERC.ZAR']) writeFileSync(join(root, f), f);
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

const sups: Supervisor[] = [];
afterEach(async () => { for (const s of sups.splice(0)) await s.stop(); });

async function up(probe: SupervisorOptions['watchdog']) {
  const pair = keygen();
  const logs: Record<string, unknown>[] = [];
  const sent: Record<string, unknown>[] = [];
  const children: MatchChild[] = [];
  let link!: HostLink;
  let fetched = false;
  const sup = await startLocalSupervisor({
    central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 2, disc: root,
    log: (l) => logs.push(l), connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
    door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
    childEnv: { ...process['env'], NODE_KEY_FILE: '/never', CENTRAL_CONTROL_URL: 'ws://x', DOOR_PORT: '1' },
    spawn: (vars) => { const c = forkMatch({ entry: STUB, execArgv: [], env: { ...vars, STUB_MODE: 'ok' }, onLine: () => undefined }); children.push(c); return c; },
    fetchKeys: async () => { fetched = true; return DOC; },
    watchdog: probe,
  });
  sups.push(sup);
  const port: LinkPort = { send(t: string) { sent.push(JSON.parse(t) as Record<string, unknown>); }, close() { /* the test's */ } };
  link.opened(port);
  link.receive(msg({ t: 'challenge', nonce: 'n' }));
  link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: [] }));
  await until(() => fetched);
  const place = async (game: number): Promise<void> => {
    link.receive(msg({ t: 'place', game, record: record(game) }));
    await until(() => sent.some((m) => m.t === 'placed' && m.game === game));
  };
  return { sup, logs, sent, children, place };
}

async function hungLine(sup: Supervisor): Promise<string | undefined> {
  const body = await (await fetch(`http://127.0.0.1:${sup.door!.port}/metrics`)).text();
  return body.split('\n').find((l) => l.startsWith('s2u_host_games_hung '));
}

describe('WM-43a: the supervisor watches its ready match processes', () => {
  it('a placed game is asked at the port it named; silent past the age, it is hung on /metrics and said; never ended', async () => {
    const asked: number[] = [];
    let alive = true;
    const u = await up({ probe: async (p) => { asked.push(p); return alive; }, periodMs: 20, hungMs: 120 });
    expect(await hungLine(u.sup)).toBe('s2u_host_games_hung 0');
    await u.place(41);
    await until(() => asked.length >= 2);
    expect(new Set(asked).size).toBe(1);                                  // the one port its ready named
    alive = false;
    await until(() => u.logs.some((l) => l['level'] === 'warn' && /not answering/.test(String(l['msg']))));
    expect(await hungLine(u.sup)).toBe('s2u_host_games_hung 1');
    expect(u.children[0]!.exited).toBe(false);                            // detect and say only: the process is not ended
    expect(u.sent.filter((m) => m.t === 'gameClosed')).toEqual([]);
    alive = true;
    await until(() => u.logs.some((l) => /answering again/.test(String(l['msg']))));
    expect(await hungLine(u.sup)).toBe('s2u_host_games_hung 0');
  }, 20_000);

  it('a process that answers is never hung', async () => {
    const u = await up({ probe: async () => true, periodMs: 20, hungMs: 120 });
    await u.place(42);
    await sleep(400);
    expect(await hungLine(u.sup)).toBe('s2u_host_games_hung 0');
    expect(u.logs.filter((l) => /not answering/.test(String(l['msg'])))).toEqual([]);
  }, 20_000);
});
