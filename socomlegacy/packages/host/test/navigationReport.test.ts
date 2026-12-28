import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type MatchChild } from '../src/games';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, HostLink, type LinkPort } from '../src/link';
import { HOST_NAV_DIR, startHostNavigation, type NavigationFs } from '../src/navigation';
import { startLocalSupervisor, type Supervisor } from '../src/supervisor';

/**
 * LATER 531 (product track, an adaptation: the host<->central wire and central's placement; nothing the game does
 * changes): after a host update each host builds its bot navigation graph for the release in the background
 * (`navigation.ts` `startHostNavigation`, never waited on), and an FF lobby placed meanwhile was refused (no graph:
 * `RoomBots.for` null, `FfLobbyRefused`) and seeded again. The host now says which maps' graphs this release holds,
 * finished (`navMaps`, an additive field of its hello and reports, as `respawn`): `[]` while it builds, `['MP2']` once the
 * graph is held, a report at once when it changes. Central's half is `central/test/ffNavigationReady.test.ts`. The file
 * system and the fork are the test's own; the supervisor places no game.
 */

const RELEASE = '20261027-l531test';
const DATA = '/data';
const DIR = join(DATA, HOST_NAV_DIR, RELEASE);
/** A graph as the builder writes it: enough for the held check (version 2, Frostfire, nodes). */
const GRAPH = JSON.stringify({ version: 2, map: 'MP2', nodes: [{ at: [0, 0, 0], edges: [] }] });

/** A data directory whose graph file reads `file.text` (null: absent), and a fork whose exit the test drives. */
function world(text: string | null) {
  const file = { text };
  const fs: NavigationFs = {
    mkdir: () => undefined, chown: () => undefined, chmod: () => undefined, list: () => [RELEASE], remove: () => undefined,
    // DGR A3 (OT.R137): the host's maps are MP2, MP51 and MP6 (`HOST_NAV_MAPS`); each held graph names its own map
    read: (p) => {
      if (p === join(DIR, 'MP2.json')) return file.text;
      const other = ['MP51', 'MP6'].find((m) => p === join(DIR, `${m}.json`));
      return other ? file.text?.replace('MP2', other) ?? null : null;
    },
  };
  let exit: ((code: number | null, signal: string | null) => void) | null = null;
  const fork = (): MatchChild => ({
    pid: 1, exited: false, send: () => undefined, onMessage: () => undefined, kill: () => undefined,
    onExit: (h: (code: number | null, signal: string | null) => void) => { exit = h; },
  }) as unknown as MatchChild;
  const held: string[][] = [];
  const logs: Record<string, unknown>[] = [];
  return {
    fs, file, fork, held, logs, log: (l: Record<string, unknown>) => { logs.push(l); },
    onHeld: (maps: readonly string[]) => { held.push([...maps]); },
    exit: (code: number | null) => exit?.(code, null),
  };
}

describe('LATER 531: startHostNavigation says when this release\'s graph is held, finished (onHeld)', () => {
  it('a graph held already for this release: onHeld([\'MP2\']) at once, nothing forked', () => {
    const w = world(GRAPH);
    const nav = startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null, onHeld: w.onHeld });
    expect(nav).toEqual({ dir: DIR, building: false });
    expect(w.held).toEqual([['MP2', 'MP51', 'MP6']]);
  });

  it('a build: nothing said while it runs; onHeld([\'MP2\']) once the builder exits 0 and its graph is held', () => {
    const w = world(null);
    expect(startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null, onHeld: w.onHeld }).building).toBe(true);
    expect(w.held).toEqual([]);
    w.file.text = GRAPH;                                                   // the builder's rename, then its exit
    w.exit(0);
    expect(w.held).toEqual([['MP2', 'MP51', 'MP6']]);
    expect(w.logs.filter((l) => l['level'] === 'warn'), 'an exit 0 with a held graph is no warning').toEqual([]);
  });

  it('a build that fails (exit 1), or exits 0 with no graph held (absent, cut short): nothing said, one warning', () => {
    const failed = world(null);
    startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: failed.log, fs: failed.fs, fork: failed.fork, separation: null, onHeld: failed.onHeld });
    failed.exit(1);
    expect(failed.held).toEqual([]);
    for (const left of [null, GRAPH.slice(0, 20)]) {
      const w = world(null);
      startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null, onHeld: w.onHeld });
      w.file.text = left;
      w.exit(0);
      expect(w.held, String(left)).toEqual([]);
      // the review's F1: no held graph after an exit 0 is no FF lobby either -- one warning, as a failed build's
      expect(w.logs.filter((l) => l['level'] === 'warn').map((l) => l['msg']), String(left))
        .toEqual(['nav build refused: the bot navigation builder exited 0 without all requested graphs; no bot-ready maps on this host']);
    }
  });

  it('a build refused (memory) or not started (the fork throws): nothing said, and one warning naming no FF lobby', () => {
    const refused = world(null);
    startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: refused.log, fs: refused.fs, fork: refused.fork, separation: null, memoryRefusal: 'not built: memory', onHeld: refused.onHeld });
    expect(refused.held).toEqual([]);
    expect(refused.logs.filter((l) => l['level'] === 'warn').map((l) => l['msg'])).toEqual(['nav build refused: not built: memory; no bot-ready maps on this host']);
    const thrown = world(null);
    const failing = (): MatchChild => { throw new Error('EAGAIN'); };
    startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: thrown.log, fs: thrown.fs, fork: failing, separation: null, onHeld: thrown.onHeld });
    expect(thrown.held).toEqual([]);
    expect(thrown.logs.filter((l) => l['level'] === 'warn')).toEqual([{ level: 'warn', msg: 'nav build refused: the builder did not start (Error); no bot-ready maps on this host', error: 'Error' }]);
  });

  it('a build that fails (exit 1): onHeld not called, one warning naming no FF lobby, its code kept', () => {
    const w = world(null);
    startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null, onHeld: w.onHeld });
    w.exit(1);
    expect(w.held).toEqual([]);
    expect(w.logs.filter((l) => l['level'] === 'warn')).toEqual([{ level: 'warn', msg: 'nav build refused: the bot navigation builder exited before all graphs were ready; no bot-ready maps on this host', code: 1, signal: null }]);
  });

  it('main.ts hands the supervisor what is held (onHeld -> sup.navMapsReady)', () => {
    const main = readFileSync(new URL('../src/hostMain.ts', import.meta.url), 'utf8');
    const build = main.indexOf('startHostNavigation({');
    expect(build).toBeGreaterThan(0);
    expect(main.slice(build, build + 400)).toMatch(/onHeld: \(maps\) => sup\.navMapsReady\(maps\)/);
  });
});

const root = mkdtempSync(join(tmpdir(), 'l531-nav-'));
mkdirSync(join(root, 'RUN'), { recursive: true });
for (const f of ['RUN/MP2.ZDB', 'RUN/READERC.ZAR']) writeFileSync(join(root, f), f);
afterAll(() => rmSync(root, { recursive: true, force: true }));
const running: Supervisor[] = [];
afterEach(async () => { for (const s of running.splice(0)) await s.stop(); });

const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const recorder = (): LinkPort & { sent: Record<string, unknown>[] } => {
  const p = { sent: [] as Record<string, unknown>[], send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); }, close() { /* the test's */ } };
  return p;
};

/** A supervisor, its link welcomed by hand (no game placed). */
async function up(navDir: string | undefined): Promise<{ sup: Supervisor; port: ReturnType<typeof recorder> }> {
  const pair = keygen();
  let link!: HostLink;
  const sup = await startLocalSupervisor({
    central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 2, disc: root,
    connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
    door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
    fetchKeys: async () => ({ keys: [{ kid: 'k1' }], maxAge: 300 }), outbox: 'memory',
    ...(navDir !== undefined ? { navDir } : {}),
  });
  running.push(sup);
  const port = recorder();
  link.opened(port);
  link.receive(msg({ t: 'challenge', nonce: 'n' }));
  link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: [] }));
  return { sup, port };
}

describe('LATER 531: the host reports the maps whose graph it holds (HostState.navMaps)', () => {
  it('with a navigation directory: the hello says navMaps [] while it builds; navMapsReady([\'MP2\']) reports navMaps [\'MP2\'] at once, once', async () => {
    const { sup, port } = await up(join(root, 'nav', RELEASE));
    expect(port.sent.find((m) => m.t === 'hello')).toMatchObject({ navMaps: [] });
    expect(sup.state().navMaps).toEqual([]);
    const before = port.sent.length;
    sup.navMapsReady(['MP2']);
    const reports = port.sent.slice(before).filter((m) => m.t === 'report');
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ navMaps: ['MP2'] });
    expect(sup.state().navMaps).toEqual(['MP2']);
    sup.navMapsReady(['MP2']);                                                // no change: no report
    expect(port.sent.slice(before).filter((m) => m.t === 'report')).toHaveLength(1);
  }, 30_000);

  it('no navigation directory (development: the host\'s own S2U_BOT_NAV_DIR, unknown here): no navMaps on the wire, as an older host', async () => {
    const { sup, port } = await up(undefined);
    expect(port.sent.find((m) => m.t === 'hello')).not.toHaveProperty('navMaps');
    expect(sup.state()).not.toHaveProperty('navMaps');
  }, 30_000);
});
