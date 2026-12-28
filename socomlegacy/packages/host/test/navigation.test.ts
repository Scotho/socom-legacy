import type { ChildProcess, ForkOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MATCH_GID, MATCH_UID, NAVIGATION_ENTRY, type MatchChild, type Separation } from '../src/games';
import {
  HOST_NAV_DIR, NAVIGATION_HEAP_MB_ADAPTATION, hostNavigationDir, navigationExecArgv, startHostNavigation, type NavigationFs,
} from '../src/navigation';

/** A graph as the builder writes it: enough for the supervisor's held check (version 2, nodes). */
const GRAPH = JSON.stringify({ version: 2, map: 'MP2', nodes: [{ at: [0, 0, 0], edges: [] }] });

/**
 * LATER 389 (product track, a deploy adaptation): each host builds its own bot navigation graph from its own disc, once a
 * release, in the background, into `<HOST_DATA_DIR>/nav/<release>` -- the directory every game reads. The file system
 * and the fork are the test's own; the builder itself is `match/test/navigationBuild.test.ts`'s.
 */

const RELEASE = '20261024-abcdef0';
const DATA = '/data';
const DIR = join(DATA, HOST_NAV_DIR, RELEASE);

function world(o: { held?: boolean; content?: string; others?: string[]; mkdirFails?: boolean; listFails?: boolean } = {}) {
  const calls: string[] = [];
  const file = o.content ?? (o.held === true ? GRAPH : undefined);
  const fs: NavigationFs = {
    mkdir: (p) => { if (o.mkdirFails) throw Object.assign(new Error('no'), { code: 'EACCES' }); calls.push(`mkdir ${p}`); },
    chown: (p, uid, gid) => { calls.push(`chown ${p} ${uid} ${gid}`); },
    chmod: (p, mode) => { calls.push(`chmod ${p} ${mode.toString(8)}`); },
    list: () => { if (o.listFails) throw Object.assign(new Error('no'), { code: 'EIO' }); return [RELEASE, ...(o.others ?? [])]; },
    remove: (p) => { calls.push(`remove ${p}`); },
    // DGR A3 (OT.R137): a held release holds every one of `HOST_NAV_MAPS` -- MP2, MP51 and MP6 -- each graph its own map's
    read: (p) => {
      if (p === join(DIR, 'MP2.json')) return file !== undefined ? file : null;
      const other = o.held === true ? ['MP51', 'MP6'].find((m) => p === join(DIR, `${m}.json`)) : undefined;
      return other ? GRAPH.replace('MP2', other) : null;
    },
  };
  const logs: Record<string, unknown>[] = [];
  const forks: Record<string, string>[] = [];
  let exit: ((code: number | null, signal: string | null) => void) | null = null;
  const fork = (env: Record<string, string>): MatchChild => {
    forks.push(env);
    return { pid: 1, exited: false, send: () => undefined, onMessage: () => undefined, onExit: (h: (code: number | null, signal: string | null) => void) => { exit = h; }, kill: () => undefined } as unknown as MatchChild;
  };
  return { fs, calls, logs, forks, fork, log: (l: Record<string, unknown>) => logs.push(l), exit: (code: number | null) => exit?.(code, null) };
}

const SEPARATED: Separation = { uid: 10002, gid: MATCH_GID, privileged: (f) => f(), asMatch: (f) => f() };

describe('LATER 389: the host builds its bot navigation once a release, from its own disc, never waited on', () => {
  it('the release\'s directory under the data directory is the one handed to the games', () => {
    expect(hostNavigationDir(DATA, RELEASE)).toBe(DIR);
    const w = world();
    expect(startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null }).dir).toBe(DIR);
  });

  it('no graph for this release: the builder is forked with the disc, the directory and no secret of the host\'s', () => {
    const w = world();
    const env = { PATH: '/bin', NODE_ENV: 'production', NODE_KEY_FILE: '/keys/node.key', TUNNEL_TOKEN: 't', CENTRAL_CONTROL_URL: 'wss://c', RELEASE_NAME: RELEASE };
    const nav = startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null, env });
    expect(nav.building).toBe(true);
    expect(w.forks).toEqual([{ SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: DIR, S2U_BOT_NAV_MAPS: 'MP2,MP51,MP6', PATH: '/bin', NODE_ENV: 'production', RELEASE_NAME: RELEASE }]);
    expect(w.calls).toContain(`mkdir ${DIR}`);
  });

  it('a graph held for this release: nothing forked', () => {
    const w = world({ held: true });
    const nav = startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null });
    expect(nav).toEqual({ dir: DIR, building: false });
    expect(w.forks).toEqual([]);
  });

  it('other releases\' graphs are removed, this one\'s kept', () => {
    const w = world({ held: true, others: ['20261023-1111111', 'unreleased'] });
    startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null });
    expect(w.calls.filter((c) => c.startsWith('remove'))).toEqual([`remove ${join(DATA, HOST_NAV_DIR, '20261023-1111111')}`, `remove ${join(DATA, HOST_NAV_DIR, 'unreleased')}`]);
  });

  it('separated (SA-39): nav/ 0710 and the release\'s directory 2770, both the match group\'s -- the builder writes, the games read', () => {
    const w = world();
    startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: SEPARATED });
    const root = join(DATA, HOST_NAV_DIR);
    expect(w.calls).toEqual(expect.arrayContaining([`chown ${root} -1 ${MATCH_GID}`, `chmod ${root} 710`, `chown ${DIR} -1 ${MATCH_GID}`, `chmod ${DIR} 2770`]));
  });

  it('a builder that exits without a graph is one warning; the host plays on', () => {
    const w = world();
    startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null });
    w.exit(0);
    // LATER 531's review F1: an exit 0 with no graph held is one warning too (was: none); an exit 0 with a held graph is
    // silent (navigationReport.test.ts)
    expect(w.logs.filter((l) => l['level'] === 'warn').map((l) => l['msg']))
      .toEqual(['nav build refused: the bot navigation builder exited 0 without all requested graphs; no bot-ready maps on this host']);
    w.exit(1);
    expect(w.logs.some((l) => l['level'] === 'warn' && String(l['msg']).includes('before all graphs were ready'))).toBe(true);
  });

  it('a fork that throws, or a directory that cannot be made: a warning, never a throw, nothing forked after', () => {
    const w = world();
    const failing = (): MatchChild => { throw new Error('EAGAIN'); };
    expect(startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: failing, separation: null }).building).toBe(false);
    const m = world({ mkdirFails: true });
    expect(startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: m.log, fs: m.fs, fork: m.fork, separation: null }).building).toBe(false);
    expect(m.forks).toEqual([]);
    expect(m.logs.some((l) => l['level'] === 'warn' && l['error'] === 'EACCES')).toBe(true);
  });

  it('the builder runs with its own heap in place of a game\'s and V8 on its one thread (the nice it takes holds all its work), the games\' other arguments kept', () => {
    expect(navigationExecArgv(['--enable-source-maps', '--max-old-space-size=512'])).toEqual(['--enable-source-maps', `--max-old-space-size=${NAVIGATION_HEAP_MB_ADAPTATION}`, '--single-threaded']);
    expect(navigationExecArgv(['--import', 'tsx', '--max-old-space-size=512'])).toEqual(['--import', 'tsx', `--max-old-space-size=${NAVIGATION_HEAP_MB_ADAPTATION}`, '--single-threaded']);
  });

  // The review of 528119884, finding 1: a clean-up that throws (readdir) is never the supervisor's exit 70
  it('a clean-up that cannot list nav/: no throw, the build still started', () => {
    const w = world({ listFails: true });
    expect(startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null }).building).toBe(true);
    expect(w.forks).toHaveLength(1);
  });

  // Finding 4: a graph left empty or cut short (a crash before the disk held it) is never "held" for the whole release
  // dot's narrow re-check of c65614822: the held check is the match validator's structure (a node that is null, a point
  // that is not three finite numbers, an edge out of range), so no such file is held for the release either
  it.each([['empty', ''], ['cut short', GRAPH.slice(0, 20)], ['no nodes', JSON.stringify({ version: 2, map: 'MP2', nodes: [] })], ['another version', JSON.stringify({ version: 1, nodes: [{}] })],
    ['a null node', JSON.stringify({ version: 2, map: 'MP2', nodes: [null] })],
    ['a point of two numbers', JSON.stringify({ version: 2, map: 'MP2', nodes: [{ at: [0, 0], edges: [] }] })],
    ['an edge out of range', JSON.stringify({ version: 2, map: 'MP2', nodes: [{ at: [0, 0, 0], edges: [1] }] })],
    ['another map', JSON.stringify({ version: 2, map: 'MP7', nodes: [{ at: [0, 0, 0], edges: [] }] })]])(
    'a graph file that is %s is removed and built again', (_kind, content) => {
      const w = world({ content });
      expect(startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null }).building).toBe(true);
      expect(w.calls).toContain(`remove ${join(DIR, 'MP2.json')}`);
      expect(w.forks).toHaveLength(1);
    });

  // Finding 5: the real fork, separated -- the builder runs as the match user, with its own arguments
  it('separated, the builder is forked by forkMatch as the match user (uid and gid), uid 0 taken back for the fork alone', () => {
    const w = world();
    let privileged = 0;
    const separation: Separation = { uid: MATCH_UID, gid: MATCH_GID, privileged: (f) => { privileged++; return f(); }, asMatch: (f) => f() };
    const forked: { entry: string; options: ForkOptions }[] = [];
    const forkProcess = (entry: string, _args: readonly string[], options: ForkOptions): ChildProcess => {
      forked.push({ entry, options });
      return Object.assign(new EventEmitter(), { pid: 7, stdout: null, stderr: null, connected: false, kill: () => true }) as unknown as ChildProcess;
    };
    const ownOom = { read: () => '0', write: () => undefined };
    const nav = startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, separation, forkProcess, ownOom });
    expect(nav.building).toBe(true);
    expect(forked).toHaveLength(1);
    expect(forked[0]!.entry).toBe(NAVIGATION_ENTRY);
    expect(forked[0]!.options).toMatchObject({ uid: MATCH_UID, gid: MATCH_GID });
    expect(forked[0]!.options.execArgv).toEqual(expect.arrayContaining([`--max-old-space-size=${NAVIGATION_HEAP_MB_ADAPTATION}`, '--single-threaded']));
    expect(forked[0]!.options.env).toMatchObject({ SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: DIR });
    expect(privileged).toBe(1);
  });

  // Finding 5: main.ts starts the build only once the supervisor holds its data directory -- a refused lock exits first
  it('main.ts forks the builder only after startSupervisor succeeded (a second supervisor refused the lock exits 2 first)', () => {
    const main = readFileSync(new URL('../src/hostMain.ts', import.meta.url), 'utf8');
    const started = main.indexOf('sup = await startSupervisor('), build = main.indexOf('startHostNavigation({');
    expect(started).toBeGreaterThan(0);
    expect(build).toBeGreaterThan(started);
    expect(main.slice(started, build)).toMatch(/\} catch \(e\) \{[\s\S]*?process\.exit\(2\);\s*\}/);
    // the re-check's finding 3: the memory guard (dot's review B, P1) is handed to it, from the real cap, rooms and limit
    expect(main.slice(build, build + 300)).toMatch(/memoryRefusal: navigationMemoryRefusal\(\{ cap: s\.cap, standing: s\.standing\.length, limit \}\)/);
  });

  // The re-check's finding 1: a memory refusal withholds the build only -- the clean-up and a held graph still run
  it('a memory refusal: no fork and its warning when nothing is held; a held graph still held; the clean-up runs either way', () => {
    const refusal = 'bot navigation not built: the container\'s memory limit is 3055 MB, under the 3056 MB ...';
    const w = world({ others: ['20261023-1111111'] });
    expect(startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: w.log, fs: w.fs, fork: w.fork, separation: null, memoryRefusal: refusal }).building).toBe(false);
    expect(w.forks).toEqual([]);
    // LATER 531: the refusal's text inside the one warning (was: the refusal's text alone)
    expect(w.logs.some((l) => l['level'] === 'warn' && l['msg'] === `nav build refused: ${refusal}; no bot-ready maps on this host`)).toBe(true);
    expect(w.calls).toContain(`remove ${join(DATA, HOST_NAV_DIR, '20261023-1111111')}`);
    const h = world({ held: true });
    startHostNavigation({ dataDir: DATA, version: RELEASE, disc: '/disc', log: h.log, fs: h.fs, fork: h.fork, separation: null, memoryRefusal: refusal });
    expect(h.forks).toEqual([]);
    expect(h.logs.some((l) => l['msg'] === 'bot navigation held for this release')).toBe(true);
    expect(h.logs.some((l) => l['level'] === 'warn')).toBe(false);
  });
});
