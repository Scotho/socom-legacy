import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as games from '../src/games';
import { PUBLIC_HOST } from '../src/publicEdition';
import { PLAY_ZONE, childEnv, closeReasonOfExit, doorBase, doorUrl, roomDoorUrl } from '../src/games';

/**
 * SA-7c2 (the server split; product track, an adaptation): the pure parts of the supervisor's process table -- the
 * environment a match process is forked with, the door a placement answers, and how a process's exit is told to central.
 */

describe('SA-7c2: a match process\'s environment', () => {
  it('never passes the page server identity on to a match, including Windows spelling variants', () => {
    const env = childEnv({ S2U_PAGE_SERVER_WORD: 'unused', s2u_page_server_word: 'unused', PATH: '/bin' },
      { disc: '/disc', origins: [] });
    expect(Object.keys(env).some((name) => name.toUpperCase() === 'S2U_PAGE_SERVER_WORD')).toBe(false);
    expect(env.PATH).toBe('/bin');
  });

  // OT.R71: S2U_DEV_RESPAWN is read by nothing now (the development gate is gone); the child's environment still passes an
  // inherited variable and NODE_ENV through, as it does any other. Was: "RSP-9: preserves the explicit development opt-in".
  it('an inherited variable and NODE_ENV pass through to the loopback match child (S2U_DEV_RESPAWN unread since OT.R71)', () => {
    const env = childEnv({ S2U_DEV_RESPAWN: '1', NODE_ENV: 'development', HOST: '0.0.0.0' }, { disc: '/disc', origins: [] });
    expect(env).toMatchObject({ S2U_DEV_RESPAWN: '1', NODE_ENV: 'development', HOST: '127.0.0.1' });
    expect(childEnv({ NODE_ENV: 'production' }, { disc: '/disc', origins: [] })).not.toHaveProperty('S2U_DEV_RESPAWN');
  });

  it('the host\'s own secrets and door settings removed; the loopback, port 0, TRUST_PROXY=1, central\'s origins, the disc', () => {
    const base = {
      NODE_KEY_FILE: '/k', CENTRAL_CONTROL_URL: 'wss://c/hosts/control', DOOR_PORT: '5343', DOOR_HOST: '0.0.0.0', DOOR_PUBLIC_URL: 'ws://x',
      DOOR_TRUSTED_PROXIES: '203.0.113.0/24', HOST: '0.0.0.0', PORT: '8787', TRUST_PROXY: '0', ALLOWED_ORIGINS: 'https://other.test',
      SOCOM_DISC: '/elsewhere', REPLAYS_DIR: '/r', RELEASE_NAME: '20261018-abcdef0', PATH: '/bin', UNSET: undefined,
    };
    const env = childEnv(base, { disc: '/disc', origins: ['https://site.test', 'http://127.0.0.1:5342'] });
    expect(env).toEqual({
      HOST: '127.0.0.1', PORT: '0', TRUST_PROXY: '1', ALLOWED_ORIGINS: 'https://site.test,http://127.0.0.1:5342', SOCOM_DISC: '/disc',
      REPLAYS_DIR: '/r', RELEASE_NAME: '20261018-abcdef0', PATH: '/bin',
    });
    expect(childEnv({}, { disc: '/disc', origins: [] }).ALLOWED_ORIGINS).toBe('');
  });

  it('LATER 389: S2U_BOT_NAV_DIR is the supervisor\'s release directory when it keeps one, whatever the host\'s says; else the host\'s passes', () => {
    expect(childEnv({ S2U_BOT_NAV_DIR: '/elsewhere' }, { disc: '/disc', origins: [], navDir: '/data/nav/20261024-abcdef0' }).S2U_BOT_NAV_DIR).toBe('/data/nav/20261024-abcdef0');
    expect(childEnv({ S2U_BOT_NAV_DIR: '/dev/nav' }, { disc: '/disc', origins: [] }).S2U_BOT_NAV_DIR).toBe('/dev/nav');
    expect(childEnv({}, { disc: '/disc', origins: [] })).not.toHaveProperty('S2U_BOT_NAV_DIR');
  });

  it('keeps the node key, the outbox, central\'s URL and the tunnel token out of a match child, and the plugin flag off unless this child is community', () => {
    const base = {
      NODE_KEY_FILE: '/k', NODE_KEY_PATH: '/k', OUTBOX_DIR: '/var/lib/s2u-outbox', OUTBOX: '/o',
      CENTRAL_CONTROL_URL: 'wss://c/hosts/control', TUNNEL_TOKEN: 'x', DATA_DIR: '/var/lib/s2u',
      S2U_COMMUNITY_PLUGINS: '1', HOST_TIER: 'community', PATH: '/bin',
    };
    const trusted = childEnv(base, { disc: '/disc', origins: [], tier: 'trusted' });
    for (const name of ['NODE_KEY_FILE', 'NODE_KEY_PATH', 'OUTBOX_DIR', 'OUTBOX', 'CENTRAL_CONTROL_URL', 'TUNNEL_TOKEN', 'DATA_DIR', 'HOST_TIER', 'S2U_COMMUNITY_PLUGINS', 'S2U_MATCH_TIER']) {
      expect(trusted, name).not.toHaveProperty(name);
    }
    const community = childEnv(base, { disc: '/disc', origins: [], tier: 'community' });
    expect(community.S2U_MATCH_TIER).toBe('community');
    expect(community.S2U_COMMUNITY_PLUGINS).toBe('1');
    expect(community).not.toHaveProperty('TUNNEL_TOKEN');
    expect(community).not.toHaveProperty('NODE_KEY_FILE');
    expect(community).not.toHaveProperty('OUTBOX_DIR');
    expect(community).not.toHaveProperty('CENTRAL_CONTROL_URL');
    const quiet = childEnv({ PATH: '/bin', S2U_COMMUNITY_PLUGINS: '1' }, { disc: '/disc', origins: [], tier: 'community' });
    expect(quiet.S2U_COMMUNITY_PLUGINS).toBe('1');
    const off = childEnv({ PATH: '/bin' }, { disc: '/disc', origins: [], tier: 'community' });
    expect(off).not.toHaveProperty('S2U_COMMUNITY_PLUGINS');
    expect(off.S2U_MATCH_TIER).toBe('community');
  });

  it('SA-12b: the tunnel\'s token never reaches a match process, even when the supervisor\'s environment holds it', () => {
    const env = childEnv({ TUNNEL_TOKEN: 'x', PATH: '/bin' }, { disc: '/disc', origins: [] });
    expect(env).not.toHaveProperty('TUNNEL_TOKEN');
    expect(env.PATH).toBe('/bin');
  });
});

describe('SA-7c2: the door a placement answers', () => {
  it('DOOR_PUBLIC_URL\'s base; SA-27: no fallback to the welcome\'s name -- with none, every door refused, naming DOOR_PUBLIC_URL', () => {
    expect(PLAY_ZONE).toBe('play.socom2legacy.com');
    expect(doorUrl('ws://127.0.0.1:5343', 'LOCAL', 41)).toBe('ws://127.0.0.1:5343/g/41');
    expect(doorUrl('ws://127.0.0.1:5343/', 'LOCAL', 41)).toBe('ws://127.0.0.1:5343/g/41');
    expect(doorUrl('wss://firehuge.play.socom2legacy.com', 'FIREHUGE', 7)).toBe('wss://firehuge.play.socom2legacy.com/g/7');
    expect(roomDoorUrl('wss://firehuge.play.socom2legacy.com', 'FIREHUGE', 'MP2/classic')).toBe('wss://firehuge.play.socom2legacy.com/r/MP2/classic');
    for (const none of [undefined, '']) {
      expect(() => doorUrl(none, 'FIREHUGE', 7), String(none)).toThrow(/DOOR_PUBLIC_URL/);
      expect(() => doorBase(none, 'FIREHUGE'), String(none)).toThrow(/DOOR_PUBLIC_URL/);
      expect(() => roomDoorUrl(none, 'FIREHUGE', 'MP2/classic'), String(none)).toThrow(/DOOR_PUBLIC_URL/);
    }
  });
});

describe('SA-7c2: a process\'s exit as central hears it', () => {
  it('70 is "failed" (the game ended); any other exit with no gameClosed before it is "crashed"', () => {
    expect(closeReasonOfExit(70, null)).toBe('failed');
    expect(closeReasonOfExit(3, null)).toBe('crashed');
    expect(closeReasonOfExit(0, null)).toBe('crashed');
    expect(closeReasonOfExit(null, 'SIGKILL')).toBe('crashed');
  });
});

describe('LATER 537: what a dead child\'s lines say of its death, a bounded identifier only', () => {
  const fatalOfLine = (games as Record<string, unknown>)['fatalOfLine'] as ((line: string) => string | null) | undefined;
  const fatalWatch = (games as Record<string, unknown>)['fatalWatch'] as (() => { line(l: string): void; readonly fatal: string | null }) | undefined;

  it('V8\'s heap abort is "heap"; the last resort\'s uncaught line its class; anything else nothing', () => {
    expect(fatalOfLine).toBeTypeOf('function');
    expect(fatalOfLine!('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory')).toBe('heap');
    expect(fatalOfLine!('FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory')).toBe('heap');
    expect(fatalOfLine!(JSON.stringify({ t: '2026-10-27T15:29:33.000Z', level: 'fatal', msg: 'uncaught', kind: 'uncaughtException', error: 'TypeError' }))).toBe('TypeError');
    expect(fatalOfLine!(JSON.stringify({ level: 'fatal', msg: 'uncaught', kind: 'unhandledRejection', error: 'object' }))).toBe('object');
    // never a message, a path or a stack: a class outside the bound is nothing
    expect(fatalOfLine!(JSON.stringify({ level: 'fatal', msg: 'uncaught', error: '/srv/app/x.js:1' }))).toBeNull();
    expect(fatalOfLine!(JSON.stringify({ level: 'fatal', msg: 'uncaught', error: 'E'.repeat(33) }))).toBeNull();
    // a line that only quotes the words (a player's name in a log line) is not the abort
    expect(fatalOfLine!(JSON.stringify({ level: 'info', msg: 'joined', name: 'JavaScript heap out of memory' }))).toBeNull();
    expect(fatalOfLine!('{"stub":"got","t":"boot"}')).toBeNull();
    expect(fatalOfLine!('<--- Last few GCs --->')).toBeNull();
  });

  it('the watch keeps "heap" over a class (the abort is the death), and a class while no abort was seen', () => {
    expect(fatalWatch).toBeTypeOf('function');
    const w = fatalWatch!();
    expect(w.fatal).toBeNull();
    w.line(JSON.stringify({ level: 'fatal', msg: 'uncaught', error: 'RangeError' }));
    expect(w.fatal).toBe('RangeError');
    w.line('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory');
    expect(w.fatal).toBe('heap');
    w.line(JSON.stringify({ level: 'fatal', msg: 'uncaught', error: 'TypeError' }));
    expect(w.fatal).toBe('heap');
  });

  it('review F4 (a): the FATAL words mid-line, not at its start, are not the abort -- the prefix gate pinned', () => {
    expect(fatalOfLine).toBeTypeOf('function');
    expect(fatalOfLine!('worker 3: FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory')).toBeNull();
    expect(fatalOfLine!(' FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory')).toBeNull();
    expect(fatalOfLine!('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory')).toBe('heap');
  });

  it('review F1: forkMatch tells its exit at once and the end of its streams apart -- a line written after the exit is still read before the end', async () => {
    const forkMatch = games.forkMatch as unknown as (o: Record<string, unknown>) => games.MatchChild & { onStreamsEnd?: (h: () => void) => void };
    const child = Object.assign(new EventEmitter(), { pid: 92, stdout: new PassThrough(), stderr: new PassThrough(), connected: false, send: () => true, kill: () => true });
    const lines: string[] = [];
    const order: string[] = [];
    const c = forkMatch({ entry: '/app/match.mjs', execArgv: [], env: {}, onLine: (l: string) => lines.push(l), separation: null, raiseOom: () => undefined, fork: () => child, log: () => undefined });
    expect(c.onStreamsEnd).toBeTypeOf('function');
    c.onExit((code, signal) => order.push(`exit ${code} ${signal}`));
    c.onStreamsEnd!(() => order.push(`streams ${lines.length}`));
    child.emit('exit', null, 'SIGABRT');
    expect(order).toEqual(['exit null SIGABRT']);                            // the exit told at once, as before
    child.stderr.write('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n');
    child.stderr.end();
    for (let i = 0; i < 3; i++) await new Promise((ok) => setImmediate(ok));
    expect(order).toEqual(['exit null SIGABRT']);                            // one stream still open
    child.stdout.end();
    for (let i = 0; i < 3; i++) await new Promise((ok) => setImmediate(ok));
    expect(order).toEqual(['exit null SIGABRT', 'streams 1']);              // its line read before the end is told
    const late: string[] = [];
    c.onStreamsEnd!(() => late.push('now'));                                 // asked after the end: at once
    expect(late).toEqual(['now']);
  });
});

describe('SA-12c P1: the forked entries -- the built ones beside the image\'s bundle, the sources in development', () => {
  type Entries = { match: string; forge: string; standing: string; navigation: string; execArgv: readonly string[]; missing: readonly string[] };
  const forkEntries = (games as Record<string, unknown>)['forkEntries'] as ((o: { built: boolean; selfUrl: string; exists: (path: string) => boolean; match: string }) => Entries) | undefined;
  const entriesRefusal = (games as Record<string, unknown>)['entriesRefusal'] as ((e: Entries) => string | null) | undefined;
  const bundle = pathToFileURL('/app/host.mjs').href;                     // the supervisor's bundle in the image
  const beside = (file: string): string => fileURLToPath(new URL(`./${file}`, bundle));
  const sourceOf = (path: string): string => fileURLToPath(new URL(path, new URL('../src/games.ts', import.meta.url)));

  it('built: the four bundles beside the supervisor\'s (LATER 389: the navigation builder\'s too), forked by node itself (no tsx)', () => {
    expect(typeof forkEntries).toBe('function');
    const e = forkEntries!({ built: true, selfUrl: bundle, exists: () => true, match: PUBLIC_HOST.match });
    expect([e.match, e.forge, e.standing, e.navigation]).toEqual([beside('match.mjs'), beside('forge.mjs'), beside('standing.mjs'), beside('navigation.mjs')]);
    expect(e.execArgv).not.toContain('tsx');
    expect(e.execArgv).not.toContain('--import');
    expect(e.missing).toEqual([]);
  });

  it('source: the match package\'s TypeScript entries, through tsx', () => {
    const e = forkEntries!({ built: false, selfUrl: new URL('../src/games.ts', import.meta.url).href, exists: () => false, match: PUBLIC_HOST.match });
    expect([e.match, e.forge, e.standing, e.navigation]).toEqual([sourceOf('../../match/src/publicMain.ts'), sourceOf('../../match/src/forgeProcess.ts'), sourceOf('../../match/src/standing.ts'), sourceOf('../../match/src/navigationProcess.ts')]);
    expect(e.execArgv.slice(0, 2)).toEqual(['--import', 'tsx']);
    expect(e.missing).toEqual([]);
  });

  it('built with a bundle missing: named, and the supervisor refuses to start on it', () => {
    const e = forkEntries!({ built: true, selfUrl: bundle, exists: (path) => !path.endsWith('forge.mjs'), match: PUBLIC_HOST.match });
    expect(e.missing).toEqual([beside('forge.mjs')]);
    expect(entriesRefusal!(e)).toMatch(/forge\.mjs/);
    expect(entriesRefusal!(forkEntries!({ built: true, selfUrl: bundle, exists: () => true, match: PUBLIC_HOST.match }))).toBeNull();
    // LATER 389: an image without the navigation builder is incomplete too
    expect(entriesRefusal!(forkEntries!({ built: true, selfUrl: bundle, exists: (path) => !path.endsWith('navigation.mjs'), match: PUBLIC_HOST.match }))).toMatch(/navigation\.mjs/);
  });

  it('in development (this run: no build) the entries the supervisor forks are the sources, through tsx', () => {
    expect((games as Record<string, unknown>)['BUILT']).toBe(false);
    expect(games.entriesFor(PUBLIC_HOST.match).match).toBe(sourceOf('../../match/src/publicMain.ts'));   // ours: private/hostedRequired.test.ts
    expect(games.FORGE_ENTRY).toBe(sourceOf('../../match/src/forgeProcess.ts'));
    expect(games.STANDING_ENTRY).toBe(sourceOf('../../match/src/standing.ts'));
    expect(games.MATCH_EXEC_ARGV.slice(0, 2)).toEqual(['--import', 'tsx']);
  });
});

describe('SA-12c P3: a fork\'s heap bounded; under the container\'s limit a game, not the supervisor, is the kernel\'s first kill', () => {
  const g = games as Record<string, unknown>;
  type Entries = { execArgv: readonly string[] };
  const forkEntries = g['forkEntries'] as (o: { built: boolean; selfUrl: string; exists: (path: string) => boolean; match: string }) => Entries;

  it('HOST_CHILD_HEAP_MB_ADAPTATION is 512 (SA-0\'s heap peak, 285 MB, before the split, about 1.8 times) and every fork carries it', () => {
    expect(g['HOST_CHILD_HEAP_MB_ADAPTATION']).toBe(512);
    const flag = '--max-old-space-size=512';
    expect(forkEntries({ built: true, selfUrl: pathToFileURL('/app/host.mjs').href, exists: () => true, match: PUBLIC_HOST.match }).execArgv).toContain(flag);
    expect(forkEntries({ built: false, selfUrl: new URL('../src/games.ts', import.meta.url).href, exists: () => false, match: PUBLIC_HOST.match }).execArgv).toContain(flag);
    expect(games.MATCH_EXEC_ARGV).toContain(flag);
  });

  it('raiseOomScore: CHILD_OOM_SCORE_ADJ_ADAPTATION (500) to /proc/<pid>/oom_score_adj on Linux; nothing elsewhere; a refused write is false, never a throw', () => {
    expect(g['CHILD_OOM_SCORE_ADJ_ADAPTATION']).toBe(500);
    const raise = g['raiseOomScore'] as (pid: number | undefined, o: { platform: string; write: (path: string, text: string) => void }) => boolean;
    const writes: [string, string][] = [];
    expect(raise(4242, { platform: 'linux', write: (p, t) => { writes.push([p, t]); } })).toBe(true);
    expect(writes).toEqual([['/proc/4242/oom_score_adj', '500']]);
    expect(raise(4242, { platform: 'win32', write: () => { throw new Error('never'); } })).toBe(false);
    expect(raise(undefined, { platform: 'linux', write: () => { throw new Error('never'); } })).toBe(false);
    expect(raise(4242, { platform: 'linux', write: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } })).toBe(false);
  });

  it('forkMatch raises each child\'s score as it forks it (the supervisor\'s stays as it was)', async () => {
    const seen: (number | undefined)[] = [];
    const stub = fileURLToPath(new URL('./helpers/stubMatchProcess.mjs', import.meta.url));
    const fork = games.forkMatch as unknown as (o: Record<string, unknown>) => games.MatchChild;
    const c = fork({ entry: stub, execArgv: [], env: { PATH: process.env['PATH'] ?? '', STUB_MODE: 'ok' }, onLine: () => undefined, raiseOom: (pid: number | undefined) => { seen.push(pid); } });
    const exited = new Promise<void>((ok) => c.onExit(() => ok()));
    c.kill('SIGKILL');
    await exited;
    expect(seen).toEqual([c.pid]);
    expect(typeof c.pid).toBe('number');
  });
});

/**
 * SA-39 KEY-UID (the release review's H5; product track, a deploy adaptation): a match process parses untrusted WebSocket
 * input, so it runs as a second, unprivileged uid that can read neither the node key nor the supervisor's data directory.
 * The image starts as root with only SETUID and SETGID (compose); the supervisor drops itself to `s2uhost` at once (its
 * effective uid, its gid, the match processes' group beside its own, umask 007) and takes uid 0 back only around a fork,
 * so a child is forked as `s2umatch` and the kernel clears every capability at its setuid. On Windows, or a Linux user
 * that is not root (a development host), nothing changes and a fork carries no uid, as before.
 */
describe('SA-39 KEY-UID: the match processes run as a second uid', () => {
  const g = games as Record<string, unknown>;
  type Separation = { uid: number; gid: number; privileged<T>(f: () => T): T; asMatch<T>(f: () => T): T };
  type Calls = { getuid(): number; setgroups(groups: number[]): void; setgid(id: number): void; seteuid(id: number): void; umask(mask: number): number };
  const separateIdentity = g['separateIdentity'] as ((o: { platform: string; calls: Calls; release: string; built?: boolean }) => Separation | null) | undefined;
  const matchForkOptions = g['matchForkOptions'] as ((o: { execArgv: readonly string[]; env: Record<string, string>; separation: Separation | null }) => Record<string, unknown>) | undefined;

  /** A process's identity calls, each recorded in order. */
  function calls(uid: number): { calls: Calls; seen: string[] } {
    const seen: string[] = [];
    return {
      seen,
      calls: {
        getuid: () => uid,
        setgroups: (groups) => { seen.push(`setgroups ${groups.join(',')}`); },
        setgid: (id) => { seen.push(`setgid ${id}`); },
        seteuid: (id) => { seen.push(`seteuid ${id}`); },
        umask: (mask) => { seen.push(`umask ${mask.toString(8)}`); return 0o022; },
      },
    };
  }

  it('the re-check\'s medium 1: the held separation is read back (the door\'s replays name its uid as their owner); none by default', () => {
    const held = g['heldSeparation'] as (() => Separation | null) | undefined;
    const hold = g['holdSeparation'] as (s: Separation | null) => void;
    expect(typeof held).toBe('function');
    expect(held!()).toBeNull();
    const sep = { uid: 10002, gid: 10002, privileged: <T>(f: () => T): T => f(), asMatch: <T>(f: () => T): T => f() };
    try {
      hold(sep);
      expect(held!()).toBe(sep);
    } finally {
      hold(null);
    }
    expect(held!()).toBeNull();
  });

  it('the image\'s ids: the supervisor s2uhost 10001, the match processes s2umatch 10002', () => {
    expect([g['HOST_UID'], g['HOST_GID'], g['MATCH_UID'], g['MATCH_GID']]).toEqual([10001, 10001, 10002, 10002]);
  });

  it('on Linux started as root: the match group beside its own, gid 10001, umask 007, then euid 10001; each fork carries uid and gid 10002', () => {
    expect(typeof separateIdentity).toBe('function');
    const c = calls(0);
    const sep = separateIdentity!({ platform: 'linux', calls: c.calls, release: '20261019-abcdef0' });
    expect(sep).not.toBeNull();
    expect(c.seen).toEqual(['setgroups 10002', 'setgid 10001', 'umask 7', 'seteuid 10001']);
    const options = matchForkOptions!({ execArgv: ['--x'], env: { PATH: '/bin' }, separation: sep });
    expect(options).toMatchObject({ uid: 10002, gid: 10002, execArgv: ['--x'], env: { PATH: '/bin' }, serialization: 'json' });
    expect(options['stdio']).toEqual(['ignore', 'pipe', 'pipe', 'ipc']);
  });

  it('Windows, or a Linux user that is not root (a development host): nothing changed, and a fork carries no uid, as before', () => {
    expect(typeof separateIdentity).toBe('function');
    for (const [platform, uid] of [['win32', 0], ['linux', 1000], ['darwin', 0]] as const) {
      const c = calls(uid);
      const sep = separateIdentity!({ platform, calls: c.calls, release: '20261019-abcdef0' });
      expect(sep, `${platform} ${uid}`).toBeNull();
      expect(c.seen, `${platform} ${uid}`).toEqual([]);
      const options = matchForkOptions!({ execArgv: [], env: {}, separation: sep });
      expect(options).not.toHaveProperty('uid');
      expect(options).not.toHaveProperty('gid');
    }
  });

  it('the review\'s F5: Linux as root with no release (a root development container, a sudo run) is unchanged: no drop, no uid', () => {
    expect(typeof separateIdentity).toBe('function');
    const c = calls(0);
    expect(separateIdentity!({ platform: 'linux', calls: c.calls, release: '' })).toBeNull();
    expect(c.seen).toEqual([]);
    // the image's own bundle (games.ts BUILT) built with no RELEASE_NAME is still the image: it drops
    const b = calls(0);
    expect(separateIdentity!({ platform: 'linux', calls: b.calls, release: '', built: true })).not.toBeNull();
    expect(b.seen).toEqual(['setgroups 10002', 'setgid 10001', 'umask 7', 'seteuid 10001']);
  });

  it('forkMatch, separated: uid 0 taken back for the fork alone, the child forked as 10002, its OOM score given by inheritance', () => {
    expect(typeof separateIdentity).toBe('function');
    const c = calls(0);
    const sep = separateIdentity!({ platform: 'linux', calls: c.calls, release: '20261019-abcdef0' })!;
    c.seen.length = 0;
    let options: Record<string, unknown> | null = null;
    const fake = Object.assign(new EventEmitter(), { pid: 77, stdout: null, stderr: null, connected: false, send: () => true, kill: () => true });
    const fork = (_entry: string, _args: string[], o: Record<string, unknown>): unknown => { c.seen.push('fork'); options = o; return fake; };
    const own = { read: () => { c.seen.push('read own score'); return '0\n'; }, write: (text: string) => { c.seen.push(`own score ${text}`); } };
    const raised: (number | undefined)[] = [];
    const forkMatch = games.forkMatch as unknown as (o: Record<string, unknown>) => games.MatchChild;
    const child = forkMatch({ entry: '/app/match.mjs', execArgv: [], env: {}, onLine: () => undefined, separation: sep, fork, ownOom: own, raiseOom: (pid: number | undefined) => { raised.push(pid); } });
    expect(c.seen).toEqual(['seteuid 0', 'read own score', 'own score 500', 'fork', 'own score 0', 'seteuid 10001']);
    expect(options).toMatchObject({ uid: 10002, gid: 10002 });
    expect(raised).toEqual([]);                                             // the child's /proc file is its uid's, never written
    expect(child.pid).toBe(77);
  });

  it('forkMatch, separated: a kill is sent as the match processes\' own user, a refused one too, and the host\'s user comes back after it', () => {
    const c = calls(0);
    const sep = separateIdentity!({ platform: 'linux', calls: c.calls, release: '20261019-abcdef0' })!;
    let refuse = false;
    const kill = (signal: string): boolean => { c.seen.push(`kill ${signal}`); if (refuse) throw new Error('refused'); return true; };
    const fake = Object.assign(new EventEmitter(), { pid: 77, stdout: null, stderr: null, connected: false, send: () => true, kill });
    const forkMatch = games.forkMatch as unknown as (o: Record<string, unknown>) => games.MatchChild;
    const child = forkMatch({ entry: '/app/match.mjs', execArgv: [], env: {}, onLine: () => undefined, separation: sep, fork: () => fake, ownOom: { read: () => '0\n', write: () => undefined } });
    c.seen.length = 0;
    child.kill('SIGKILL');
    const as = ['seteuid 0', 'seteuid 10002', 'kill SIGKILL', 'seteuid 0', 'seteuid 10001'];
    expect(c.seen).toEqual(as);
    c.seen.length = 0;
    refuse = true;
    expect(() => child.kill('SIGKILL')).toThrow('refused');
    expect(c.seen).toEqual(as);
  });

  it('forkMatch: a kill the kernel refuses is logged with its code, and the process is not taken for ended', () => {
    const logged: Record<string, unknown>[] = [];
    const fake = Object.assign(new EventEmitter(), { pid: 77, stdout: null, stderr: null, connected: false, send: () => true, kill: () => false });
    const forkMatch = games.forkMatch as unknown as (o: Record<string, unknown>) => games.MatchChild;
    const child = forkMatch({ entry: '/app/match.mjs', execArgv: [], env: {}, onLine: () => undefined, separation: null, fork: () => fake, raiseOom: () => true, log: (l: Record<string, unknown>) => { logged.push(l); } });
    fake.emit('error', Object.assign(new Error('kill EPERM'), { code: 'EPERM', syscall: 'kill' }));
    expect(logged).toEqual([expect.objectContaining({ level: 'warn', pid: 77, code: 'EPERM', call: 'kill' })]);
    expect(child.exited).toBe(false);
  });

  it('a released Linux host that could not separate refuses to start, naming why; Windows, a development host or a separated one start', () => {
    const refusal = g['separationRefusal'] as ((o: { platform: string; separated: boolean; release: string; built?: boolean }) => string | null) | undefined;
    expect(typeof refusal).toBe('function');
    expect(refusal!({ platform: 'linux', separated: false, release: '20261019-abcdef0' })).toMatch(/root[^]*s2umatch/);
    expect(refusal!({ platform: 'linux', separated: true, release: '20261019-abcdef0' })).toBeNull();
    expect(refusal!({ platform: 'linux', separated: false, release: '' })).toBeNull();
    expect(refusal!({ platform: 'linux', separated: false, release: '', built: true })).toMatch(/root[^]*s2umatch/);   // F5: the image, unreleased
    expect(refusal!({ platform: 'win32', separated: false, release: '20261019-abcdef0' })).toBeNull();
  });

  it("the data directory: the match group may pass through it (0710) and write only its replays and notes (2770); the rest is the supervisor's", () => {
    const share = g['shareDataDir'] as ((dir: string, fs: { mkdir(path: string): void; chown(path: string, uid: number, gid: number): void; chmod(path: string, mode: number): void }) => void) | undefined;
    expect(typeof share).toBe('function');
    const seen: string[] = [];
    share!('/data', {
      mkdir: (p) => { seen.push(`mkdir ${p}`); },
      chown: (p, u, gid) => { seen.push(`chown ${p} ${u} ${gid}`); },
      chmod: (p, m) => { seen.push(`chmod ${p} ${m.toString(8)}`); },
    });
    expect(seen).toEqual([
      'mkdir /data/replays', 'chown /data -1 10002', 'chmod /data 710', 'chown /data/replays -1 10002', 'chmod /data/replays 2770',
      'mkdir /data/notes', 'chown /data/notes -1 10002', 'chmod /data/notes 2770',
    ]);
  });

  it("the data directory's second folder: notes made, given the match group (MATCH_GID) and mode 2770, as replays is", () => {
    const share = g['shareDataDir'] as ((dir: string, fs: { mkdir(path: string): void; chown(path: string, uid: number, gid: number): void; chmod(path: string, mode: number): void }) => void) | undefined;
    const made: string[] = [], groups = new Map<string, number>(), modes = new Map<string, number>();
    share!('/srv/host-data', {
      mkdir: (p) => { made.push(p); },
      chown: (p, _u, gid) => { groups.set(p, gid); },
      chmod: (p, m) => { modes.set(p, m); },
    });
    expect(made).toContain('/srv/host-data/notes');
    expect(groups.get('/srv/host-data/notes')).toBe(g['MATCH_GID']);
    expect(modes.get('/srv/host-data/notes')).toBe(0o2770);
    expect(made.indexOf('/srv/host-data/notes')).toBeGreaterThan(made.indexOf('/srv/host-data/replays'));   // after the first, as its own folder
  });

  it('the seat\'s widening: HOST_DATA_DIR (and every HOST_ setting), OUTBOX and METRICS_TOKEN never reach a match process', () => {
    const env = childEnv({
      HOST_DATA_DIR: '/data', HOST_REGION: 'us-east', HOST_CAP: '4', OUTBOX: 'memory', METRICS_TOKEN: 'x', PATH: '/bin',
    }, { disc: '/disc', origins: [] });
    for (const name of ['HOST_DATA_DIR', 'HOST_REGION', 'HOST_CAP', 'OUTBOX', 'METRICS_TOKEN']) expect(env, name).not.toHaveProperty(name);
    expect(env.HOST).toBe('127.0.0.1');
    expect(env.PATH).toBe('/bin');
  });
});

/**
 * The release review's L6 (product track, an adaptation): a child's partial output line is bounded, and a refused OOM
 * score raise is said once, not swallowed.
 */
describe('the release review\'s L6: a child\'s output buffer bounded; a refused OOM score said once', () => {
  const g = games as Record<string, unknown>;
  type Log = Record<string, unknown>;
  const forkMatch = games.forkMatch as unknown as (o: Record<string, unknown>) => games.MatchChild;
  /** A fake child whose stdout and stderr the test writes. */
  const fakeChild = () => Object.assign(new EventEmitter(), { pid: 91, stdout: new PassThrough(), stderr: new PassThrough(), connected: false, send: () => true, kill: () => true });
  const flush = (): Promise<void> => new Promise((ok) => setImmediate(ok));

  it('a partial line past HOST_CHILD_LINE_MAX_ADAPTATION (64 KiB) is dropped whole -- its tail too -- and logged once a child', async () => {
    expect(g['HOST_CHILD_LINE_MAX_ADAPTATION'], 'games.ts HOST_CHILD_LINE_MAX_ADAPTATION (L6)').toBe(65_536);
    const child = fakeChild();
    const lines: string[] = [];
    const logs: Log[] = [];
    forkMatch({ entry: '/app/match.mjs', execArgv: [], env: {}, onLine: (l: string) => lines.push(l), separation: null, raiseOom: () => undefined, fork: () => child, log: (l: Log) => logs.push(l) });
    child.stdout.write('first\n');
    child.stdout.write('x'.repeat(40_000));
    child.stdout.write('y'.repeat(40_000));                                   // 80 000 characters, no newline: past the bound
    await flush();
    child.stdout.write('the long line\'s tail\nnext\n');
    await flush();
    expect(lines).toEqual(['first', 'next']);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ level: 'warn', pid: 91, max: 65_536 });
    child.stderr.write('z'.repeat(70_000));                                   // a second one: dropped, not logged again
    child.stderr.write('\nafter\n');
    await flush();
    expect(lines).toEqual(['first', 'next', 'after']);
    expect(logs).toHaveLength(1);
  });

  it('a line just under the bound still passes whole', async () => {
    const child = fakeChild();
    const lines: string[] = [];
    const logs: Log[] = [];
    forkMatch({ entry: '/app/match.mjs', execArgv: [], env: {}, onLine: (l: string) => lines.push(l), separation: null, raiseOom: () => undefined, fork: () => child, log: (l: Log) => logs.push(l) });
    child.stdout.write(`${'a'.repeat(65_536)}\n`);
    await flush();
    expect(lines).toEqual(['a'.repeat(65_536)]);
    expect(logs).toEqual([]);
  });

  it('raiseOomScore: a refused write told to `refused` (with its error); the noter logs the first only', () => {
    const raise = g['raiseOomScore'] as (pid: number | undefined, o: { platform: string; write: (path: string, text: string) => void; refused?: (e: unknown) => void }) => boolean;
    const errs: unknown[] = [];
    const eacces = Object.assign(new Error('EACCES'), { code: 'EACCES' });
    expect(raise(4242, { platform: 'linux', write: () => { throw eacces; }, refused: (e) => errs.push(e) })).toBe(false);
    expect(errs).toEqual([eacces]);
    expect(raise(4242, { platform: 'win32', write: () => undefined, refused: (e) => errs.push(e) })).toBe(false);   // not a refusal
    expect(errs).toHaveLength(1);
    const noter = g['oomRefusalNoter'] as ((log: (l: Log) => void) => (e: unknown, how: string) => void) | undefined;
    expect(noter, 'games.ts oomRefusalNoter (L6)').toBeTypeOf('function');
    const logs: Log[] = [];
    const note = noter!((l) => logs.push(l));
    note(eacces, 'the child\'s');
    note(eacces, 'the child\'s');
    note(new Error('other'), 'inherited');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ level: 'warn', code: 'EACCES', how: 'the child\'s' });
  });

  it('forkMatch, separated: a refused raise of its own score told (the noter logs it once), the fork still made', () => {
    const sep = { uid: 10002, gid: 10002, privileged: <T>(f: () => T): T => f(), asMatch: <T>(f: () => T): T => f() };
    const child = fakeChild();
    const refusals: [unknown, string][] = [];
    const own = { read: () => '0\n', write: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } };
    const c = forkMatch({ entry: '/app/match.mjs', execArgv: [], env: {}, onLine: () => undefined, separation: sep, fork: () => child, ownOom: own, oomRefused: (e: unknown, how: string) => refusals.push([e, how]) });
    expect(c.pid).toBe(91);
    expect(refusals).toHaveLength(1);
    expect((refusals[0]![0] as { code: string }).code).toBe('EACCES');
  });
});
