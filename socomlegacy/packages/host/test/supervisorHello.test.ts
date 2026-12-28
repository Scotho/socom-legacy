import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, HostLink, type LinkPort } from '../src/link';
import { forkMatch, type MatchChild } from '../src/games';
import { startLocalSupervisor, type Supervisor } from '../src/supervisor';

/**
 * SA-7c3 (the server split; SA-6d, the brief's 7c ordering duty; product track): across a link's drop and reconnect, the
 * supervisor's next hello lists every placed game whose process still runs and none that ended -- one that closed while
 * the link was live, and one whose process went while it was down (its `gameClosed` dropped then: central ends it at this
 * hello, SA-6d). The stub match process (`helpers/stubMatchProcess.mjs`), each child the test's own, stopped by its handle.
 */

const here = dirname(fileURLToPath(import.meta.url));
const STUB = resolve(here, 'helpers/stubMatchProcess.mjs');
const RELEASE = '20261018-sa7c3test';
const root = mkdtempSync(join(tmpdir(), 'sa7c3-hello-'));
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
const recorder = (): LinkPort & { sent: Record<string, unknown>[] } => {
  const p = { sent: [] as Record<string, unknown>[], send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); }, close() { /* the test's */ } };
  return p;
};
const record = (game: number) => ({
  game, map: 'MP2', rulesSet: 0, rounds: 3, roundSeconds: 60, spectatorSlots: 2, weaponRestriction: 0, maxPlayers: 10, playerSeats: 8,
  host: 101, genericField3: 0, password: false, seats: [{ account: 101, name: 'Alfa', join: 0 }],
});

const running: Supervisor[] = [];
afterEach(async () => { for (const s of running.splice(0)) await s.stop(); });

describe('SA-7c3: the hello after a link\'s drop lists the games still running', () => {
  it('every placed game whose process runs, none that ended (closed while live, or gone while the link was down)', async () => {
    const pair = keygen();
    let link!: HostLink;
    const children = new Map<number, MatchChild>();
    const sup = await startLocalSupervisor({
      central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 4, disc: root,
      connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
      door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
      spawn: (env, rec) => { const c = forkMatch({ entry: STUB, execArgv: [], env, onLine: () => undefined }); children.set(rec.game, c); return c; },
      fetchKeys: async () => ({ keys: [{ kid: 'k1' }], maxAge: 300 }),
    });
    running.push(sup);
    const welcome = (p: ReturnType<typeof recorder>): void => {
      link.opened(p);
      link.receive(msg({ t: 'challenge', nonce: 'n' }));
      link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: [] }));
    };
    const first = recorder();
    welcome(first);
    for (const g of [41, 42, 43]) {
      link.receive(msg({ t: 'place', game: g, record: record(g) }));
      await until(() => first.sent.some((m) => m.t === 'placed' && m.game === g));
    }
    link.receive(msg({ t: 'gameEnded', game: 42 }));                     // closed while the link is live
    await until(() => !sup.games().some((g) => g.game === 42));
    link.closed(1006, '');                                               // the link drops; the supervisor runs on
    children.get(43)!.kill();                                            // a process gone while it is down, by its own handle
    await until(() => !sup.games().some((g) => g.game === 43));
    const second = recorder();
    welcome(second);
    const hello = second.sent.find((m) => m.t === 'hello') as { games: { game: number; map: string }[] } | undefined;
    expect(hello?.games.map((g) => g.game)).toEqual([41]);
    expect(hello?.games[0]).toMatchObject({ game: 41, map: 'MP2', rules: 'classic' });
    expect(first.sent.filter((m) => m.t === 'gameClosed').map((m) => m.game)).toEqual([42]);   // 43's was dropped with the link
    expect(second.sent.filter((m) => m.t === 'gameClosed')).toEqual([]);
  }, 30_000);
});
