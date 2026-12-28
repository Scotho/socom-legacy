import { chmodSync, chownSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { lastResortHandler } from '../../match/src/lastResort';
import { replaysRetentionEnv, type ReplayRetention } from '../../match/src/replay/files';
import {
  COMMUNITY_DISC_DIGESTS_PATH, COMMUNITY_DOOR_HOST, COMMUNITY_DOOR_PORT, type CommunityFs, type CommunityLastExitReason, type CommunityLastExitWriter, type CommunityRefusal, type CommunityRefusalCode, type HostTier,
  communityDiscRefusal, communityPrivilegeRefusal, communityProcessRefusal, communityRefusalLine, communitySecretsRefusal, communityStartLine, doorPublicFromHostname, lockedCentralUrl,
  parseHostTier, readDigestTable, recordCommunityLastExitBounded, resolveCommunityPaths, underCustomer,
} from './community';
import { parseDrainMaxMs } from '../../match/src/server';
import { fileDigest } from './discDigest';
import { releaseBuiltAt } from '../../match/src/releaseStamp';
import { doorEnv, type DoorOptions } from './door';
import type { HostEdition } from './edition';
import { NodeKey, keygen } from './keys';
import { hostNavigationDir, startHostNavigation } from './navigation';
import {
  BUILT, HOST_UID, entriesFor, entriesRefusal, holdSeparation, parseStandingMaps, separateIdentity, separationRefusal, shareDataDir,
  type IdentityCalls, type Separation,
} from './games';
import { hostNoticeMain } from './cli/notice';
import { resultsMain } from './cli/results';
import { supervisorFor, type SupervisorOptions } from './supervisor';
import { TUNNEL_DEBUG_BODY_ENV, TUNNEL_GUARD_ENV, startTunnelGuard, tunnelDebugBodyOn, tunnelGuardOn } from './tunnelReady';

/**
 * SA-7c2 (the server split, `docs/plans/2026-10-17-server-split.md`; the brief's 7c, the env names fixed there): the host's
 * process, `node --import tsx packages/host/src/main.ts [keygen [--force] | results list | results resend <n>... |
 * notice restart <minutes>|now]`. PSYNC-3: this is its shared body; the file that is started hands it its edition's parts
 * (`./edition.ts`): `main.ts` ours, `publicMain.ts` the public ones. Nothing here chooses between them or starts itself.
 *
 *   keygen [--force]  writes a node key pair's private half to NODE_KEY_FILE (mode 0600 -- honoured on POSIX only: on
 *                     Windows the file takes its directory's ACL, so keep the key in a directory only the host's
 *                     service user can read; the batch review's F3, HAZARDS "server") and prints its public half
 *                     only, for the owner's `host add`. A key already there is never overwritten without --force: its
 *                     public half is printed and the exit is 0 (the local stack re-runs its setup)
 *   results list | results resend <n>...  SA-8c: the results kept aside in HOST_DATA_DIR (`cli/results.ts`), with the
 *                     supervisor stopped -- listed, and the chosen ones moved back to the outbox marked resend
 *   notice restart <minutes>|now  SA-43c Part 2: a restart notice into HOST_DATA_DIR's host-notices.json (`cli/notice.ts`),
 *                     which the running supervisor tells its games; update-host.sh runs it before a swap
 *   (no argument)     the supervisor, from the environment:
 *     CENTRAL_CONTROL_URL  central's control link (ws:// or wss://<central>/hosts/control)            required
 *                          SA-51: wss:// only on a released host (RELEASE_NAME set: ws:// is exit 2), the key
 *                          document and forge layouts fetched over https from it; ws:// in development
 *     NODE_KEY_FILE        the node key's private half (keygen's file; never logged, never a child's)  required
 *     HOST_REGION          the host's region (as validated on central)                               required
 *     HOST_CAP             its cap of games at once (a positive integer)                              required
 *     SOCOM_DISC           the disc directory holding RUN/ (each match process's)                     required
 *     DOOR_PORT, DOOR_HOST, DOOR_TRUSTED_PROXIES, DOOR_CLOUDFLARE_RANGES, SOCKETS_PER_ADDRESS, METRICS_TOKEN, DOOR_FRONT
 *                          the door's (`door.ts` `doorEnv`): 5343 and 127.0.0.1 by default
 *     DOOR_PUBLIC_URL      the doors' base a placement answers: wss://<the host's name, lower       required (SA-27)
 *                          case>.play.socom2legacy.com, ws://127.0.0.1:5343 on the local stack; unset or
 *                          empty, the supervisor refuses to start (no fallback to the name), exit 2
 *     RELEASE_NAME, GIT_COMMIT  the release (SA.R8; unset: UNRELEASED_VERSION_ADAPTATION) and the commit
 *     RELEASE_BUILT_AT     NCW-13: the image's build time, UTC to the minute (`match/src/releaseStamp.ts`'s form): the
 *                          door's /health `builtAt` beside `release` (unset or another form: null)
 *     HOST_DATA_DIR        the supervisor's data directory: its results outbox (SA-8a,      required (SA-25)
 *                          `outbox.ts`), on disk whenever it is named; unset, the supervisor refuses to start, exit 2
 *     OUTBOX               SA-25: `memory` -- the outbox in memory, one warning (development and   unset
 *                          tests; a restart loses the unacked). Refused on a released host (with
 *                          RELEASE_NAME: exit 2), and never set by the image or compose; unset or
 *                          empty: on disk in HOST_DATA_DIR
 *     REPLAYS_BUDGET_MB, REPLAYS_KEEP_DAYS  SA-9: the replays' retention under HOST_DATA_DIR/replays  8192, 30
 *                          (`replaysRetentionEnv`); unset or empty: the defaults (LATER 900: disk-bound, >= 2048)
 *     STANDING_MAPS        SA-7h (SA.R14): the standing rooms started at boot, `MP<n>/classic` comma-  unset
 *                          separated (`games.ts` `parseStandingMaps`); unset or empty: none
 *     DOOR_TUNNEL_GUARD    DD-2 (an adaptation): `on` or `off`, the tunnel guard (`tunnelReady.ts`:   off
 *                          new placements refused `tunnel down` while cloudflared's /ready says the
 *                          tunnel is not up); unset or empty: off on every tier (it ships switched
 *                          off; an operator turns it on); anything else refuses the start, exit 2
 *     DOOR_TUNNEL_DEBUG_BODY  the review's F1 (an adaptation): `on` puts the first 200 characters of      off
 *                          cloudflared's /ready body in the guard's change line (the log only, never
 *                          /health: it may carry the tunnel's connector id); unset, empty or `off`:
 *                          its length only; anything else refuses the start, exit 2
 *   SIGTERM / SIGINT: the drain (placements refused, each game's round finished, then bye); a second: the stop.
 *   Exits: 0 after the drain or the stop; 2 a refused start; 70 the last resort (SA-35); 75 `LINK_LOST_EXIT` (SA-34: the
 *   control link has not reached central for `HOST_LINK_LOST_EXIT_MS_ADAPTATION`, `supervisor.ts`) -- compose restarts it.
 *
 * **Product track, an adaptation.** The private key is read from its file and handed to the supervisor alone.
 *
 * SA-39 KEY-UID (the release review's H5): on Linux started as root (the image), the first act of every command is the
 * drop to `s2uhost` (`games.ts` `separateIdentity`), so the key is read once, as the supervisor, and held in memory; each
 * game is then forked as `s2umatch`, which can read neither the key nor the outbox. A released host that could not drop
 * refuses to start (`separationRefusal`, exit 2).
 */

/**
 * An adaptation (as central's `splitEnv.ts`, pinned equal): the release a host names when `RELEASE_NAME` is unset or not a
 * release -- a development host and a development central agree, and a released central never places it (SA.R8).
 */
export const UNRELEASED_VERSION_ADAPTATION = 'unreleased';

/** The batch review's F4: the longest `HOST_REGION` taken (central's regions are a dozen letters, `directory.ts` `HOST_REGIONS`). */
export const HOST_REGION_MAX_LENGTH = 32;
/**
 * SA-12c P3, an adaptation: the memory a forked process is counted at when the supervisor checks its container's limit
 * (MB) -- SA-0's largest resident set, 534 MB (MP51; the whole process before the split, an upper bound), rounded up.
 */
export const HOST_GAME_MEMORY_MB_ADAPTATION = 600;

/** SA-12c P3, an adaptation: the supervisor's own share of the container's memory (MB): its door, link and outbox. */
export const HOST_SUPERVISOR_MEMORY_MB_ADAPTATION = 256;

/** SA-12c P3: cgroup v1's "no limit" is the largest page-aligned 63-bit value; anything this large is none. */
const CGROUP_NO_LIMIT = 2 ** 62;

/**
 * SA-12c P3: the container's memory limit in bytes, read back from its cgroup -- v2's `memory.max`, else v1's
 * `memory.limit_in_bytes` -- or null for none (`max`, v1's no-limit value, neither file, or a value that does not read).
 */
export function cgroupMemoryLimit(read: (path: string) => string): number | null {
  for (const path of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
    let text: string;
    try { text = read(path).trim(); } catch { continue; }
    if (!/^\d+$/.test(text)) return null;
    const n = Number(text);
    return n >= CGROUP_NO_LIMIT ? null : n;
  }
  return null;
}

/**
 * SA-12c P3: why the supervisor will not start under its container's limit -- `HOST_CAP`'s games and the standing rooms
 * (one process each, `HOST_GAME_MEMORY_MB_ADAPTATION`) and its own share do not fit, both numbers named -- or null (they
 * fit, or there is no limit: development, a bare machine).
 */
export function memoryRefusal(o: { cap: number; standing: number; limit: number | null }): string | null {
  if (o.limit === null) return null;
  const need = (o.cap + o.standing) * HOST_GAME_MEMORY_MB_ADAPTATION + HOST_SUPERVISOR_MEMORY_MB_ADAPTATION;
  const have = Math.floor(o.limit / 2 ** 20);
  if (need <= have) return null;
  const rooms = o.standing > 0 ? ` and ${o.standing} standing room${o.standing === 1 ? '' : 's'}` : '';
  return `the container's memory limit is ${have} MB, under the ${need} MB that HOST_CAP's ${o.cap} games${rooms} need `
    + `(${HOST_GAME_MEMORY_MB_ADAPTATION} MB each, ${HOST_SUPERVISOR_MEMORY_MB_ADAPTATION} MB for the supervisor): raise HOST_MEM_LIMIT or lower HOST_CAP`;
}

/**
 * LATER 389, an adaptation, measured (dot's review B of 528119884, P1): the bot navigation builder's share of the
 * container's memory (MB) while it runs -- Frostfire's build peaked at 370-389 MB of RSS over four builds on the owner's
 * machine (2026-10-24; its heap bounded by `navigation.ts` `NAVIGATION_HEAP_MB_ADAPTATION`, the rest native), rounded up.
 */
export const NAVIGATION_MEMORY_MB_ADAPTATION = 400;

/**
 * LATER 389 (dot's review B of 528119884, P1): why this host does not build its bot navigation -- the limit does not
 * also hold the builder's peak beside the most it admits (`memoryRefusal`'s games, standing rooms and supervisor), both
 * numbers named -- or null. The worst case, so the builder never takes a game's memory however many run; never a refused
 * start (a host whose limit holds its games still plays, without bots), and the builder is the kernel's first kill
 * besides (`match/src/navigationProcess.ts`, OOM score 1000).
 */
export function navigationMemoryRefusal(o: { cap: number; standing: number; limit: number | null }): string | null {
  if (o.limit === null) return null;
  const need = (o.cap + o.standing) * HOST_GAME_MEMORY_MB_ADAPTATION + HOST_SUPERVISOR_MEMORY_MB_ADAPTATION + NAVIGATION_MEMORY_MB_ADAPTATION;
  const have = Math.floor(o.limit / 2 ** 20);
  if (need <= have) return null;
  return `bot navigation not built: the container's memory limit is ${have} MB, under the ${need} MB that HOST_CAP's ${o.cap} games, `
    + `the standing rooms and the supervisor need with the builder's ${NAVIGATION_MEMORY_MB_ADAPTATION} MB (no bots on this host): raise HOST_MEM_LIMIT or lower HOST_CAP`;
}

/** The batch review's F4: the largest `HOST_CAP` taken -- far past what one machine runs (SA-0: a game is 16-23% of a core). */
export const HOST_CAP_MAX = 9_999;

export interface HostCliIo { out: (line: string) => void; err: (line: string) => void }
const CONSOLE: HostCliIo = { out: (l) => console.log(l), err: (l) => console.error(l) };

/**
 * Codex's P2 on #717: whether two paths name one file however spelt -- `./` and `..` (resolved), a symlink (its real
 * path), a hard link (the same device and inode), or, while one of them does not exist yet, an alias of its directory
 * (the directory's real path and the file's name).
 */
export function sameFile(a: string, b: string): boolean {
  if (resolve(a) === resolve(b)) return true;
  const real = (p: string): string | undefined => { try { return realpathSync(p); } catch { return undefined; } };
  const ra = real(a);
  const rb = real(b);
  if (ra !== undefined && rb !== undefined) {
    if (ra === rb) return true;
    try {
      const sa = statSync(a, { bigint: true });
      const sb = statSync(b, { bigint: true });
      return sa.ino !== 0n && sa.dev === sb.dev && sa.ino === sb.ino;
    } catch { return false; }
  }
  const where = (p: string): string => {
    const dir = real(dirname(resolve(p)));
    return dir === undefined ? resolve(p) : join(dir, basename(p));
  };
  return where(a) === where(b);
}

/**
 * `keygen [--force] [--public-file <path>]`: the exit code (0 written or kept, 1 a file that is no key without
 * --force, 2 no key path, or the path is in the customer workdir). The private half goes to `NODE_KEY_PATH` or
 * `NODE_KEY_FILE`. Stdout is the public half only. `--public-file` writes that same public half and nothing else.
 */
export function keygenMain(argv: readonly string[], env: { NODE_KEY_FILE?: string | undefined; NODE_KEY_PATH?: string | undefined }, io: HostCliIo = CONSOLE): number {
  const file = env.NODE_KEY_PATH || env.NODE_KEY_FILE;
  if (!file) { io.err('keygen: NODE_KEY_FILE is not set (the file the private half is written to)'); return 2; }
  if (underCustomer(file)) { io.err(`keygen: the private key must not be written under ${file}`); return 2; }
  let publicFile: string | undefined;
  const at = argv.indexOf('--public-file');
  if (at >= 0) {
    publicFile = argv[at + 1];
    if (publicFile === undefined || publicFile.startsWith('--')) { io.err('keygen: --public-file needs a path'); return 2; }
  }
  const aliasesKey = (): boolean => {
    if (publicFile === undefined || !sameFile(publicFile, file)) return false;
    io.err(`keygen: --public-file names the private key's file (${publicFile}); nothing is written to it`);
    return true;
  };
  if (aliasesKey()) return 2;
  const force = argv.includes('--force');
  const publish = (publicKey: string): number => {
    if (aliasesKey()) return 2;                                                   // a link made to the key it just wrote
    if (publicFile !== undefined) writeFileSync(publicFile, `${publicKey}\n`, { mode: 0o644 });
    io.out(publicKey);
    return 0;
  };
  if (existsSync(file) && !force) {
    let key: NodeKey;
    try { key = NodeKey.import(readFileSync(file, 'utf8').trim()); } catch {
      io.err('keygen: NODE_KEY_FILE holds no node key; it is left as it is -- keygen --force replaces it');
      return 1;
    }
    return publish(key.publicKey);
  }
  const pair = keygen();
  mkdirSync(dirname(file), { recursive: true });
  const part = `${file}.part`;
  writeFileSync(part, `${pair.privateKey}\n`, { mode: 0o600 });                // POSIX only; Windows: the directory's ACL
  renameSync(part, file);
  return publish(pair.publicKey);
}

export interface HostSettings {
  central: string; privateKey: string; region: string; cap: number; disc: string; version: string; commit: string | null;
  /** NCW-13: `RELEASE_BUILT_AT`, the image's build time (the Dockerfile's build argument), or null; the door's `builtAt`. */
  builtAt: string | null;
  door: Omit<DoorOptions, 'log'>; doorPublic: string;
  /** SA-8a: `HOST_DATA_DIR`, the results outbox's directory; undefined only with `OUTBOX=memory`. */
  dataDir: string | undefined;
  /** SA-25: where the results outbox lives -- on disk in `dataDir`, or in memory by an explicit `OUTBOX=memory`. */
  outbox: 'durable' | 'memory';
  /** SA-9 (SA.R9): `REPLAYS_BUDGET_MB` and `REPLAYS_KEEP_DAYS`, the replays' retention (unset or empty: the defaults, `budgetDefault`). */
  replays: ReplayRetention;
  /** SA-7h: `STANDING_MAPS`, the standing rooms' keys (none by default). */
  standing: string[];
  /** CHT-1: `community` on a community host. Absent on a trusted host (the default). */
  tier?: HostTier;
  /** CHT: community drain cap in ms. Absent on a trusted host (the match default stands). */
  drainMaxMs?: number;
}

function readMaybe(path: string): string | undefined {
  try { return readFileSync(path, 'utf8'); } catch { return undefined; }
}

const nodeFs: CommunityFs = {
  read: (path) => readFileSync(path, 'utf8'),
  exists: existsSync,
  writable: (path) => {
    const probe = join(path, `.s2u-write-${process.pid}`);
    try {
      mkdirSync(path, { recursive: true });
      writeFileSync(probe, 'ok');
      try { unlinkSync(probe); } catch { /* the directory accepted a file */ }
      return true;
    } catch { return false; }
  },
  pids: () => {
    const max = readMaybe('/sys/fs/cgroup/pids.max') ?? readMaybe('/sys/fs/cgroup/pids/pids.max');
    const current = readMaybe('/sys/fs/cgroup/pids.current') ?? readMaybe('/sys/fs/cgroup/pids/pids.current');
    const status = readMaybe('/proc/self/status');
    const found = status === undefined ? null : /^Threads:\s+(\d+)/m.exec(status);
    return { max, current, threads: found ? Number(found[1]) : undefined };
  },
  status: () => {
    const text = readMaybe('/proc/self/status');
    if (text === undefined) throw new Error('no status');
    return text;
  },
};

/**
 * CHT-1: a community host. The central URL is the image's file, not `CENTRAL_CONTROL_URL`. The door is the loopback
 * port cloudflared uses, never the egg's placeholder port. The outbox is `OUTBOX_DIR`, not the secrets mount.
 */
function settingsRefusal(error: string): CommunityRefusal {
  return { error, code: 'settings' };
}

function communityHostEnv(env: Readonly<Record<string, string | undefined>>, fs: CommunityFs): HostSettings | CommunityRefusal {
  const paths = resolveCommunityPaths(env);
  if ('error' in paths) return paths;
  let statusText: string;
  try {
    if (fs.status === undefined) return settingsRefusal('a community host needs NoNewPrivs 1 and CapEff 0');
    statusText = fs.status();
  } catch {
    return settingsRefusal('a community host needs NoNewPrivs 1 and CapEff 0');
  }
  const privilege = communityPrivilegeRefusal(statusText);
  if (privilege !== null) return privilege;
  if (fs.writable !== undefined && !fs.writable(paths.outboxDir)) {
    return { error: `OUTBOX_DIR is not writable (${paths.outboxDir}): the community host stops`, code: 'outbox' };
  }
  const secrets = communitySecretsRefusal(paths, fs);
  if (secrets !== null) return secrets;
  const locked = lockedCentralUrl(fs);
  if ('error' in locked) return locked;
  let url: URL | null = null;
  try { url = new URL(locked.url); } catch { url = null; }
  if (!url || (url.protocol !== 'ws:' && url.protocol !== 'wss:')) return settingsRefusal(`the image's central URL must be ws:// or wss:// (got '${locked.url}')`);
  let privateKey: string;
  try { privateKey = fs.read(paths.nodeKeyPath).trim(); NodeKey.import(privateKey); } catch { return { error: 'the node key file holds no node key that reads (run keygen)', code: 'not_enrolled' }; }
  const region = env['HOST_REGION'] ?? '';
  if (region === '' || region.length > HOST_REGION_MAX_LENGTH) return settingsRefusal('HOST_REGION is not set (the region central validated the host in)');
  const capText = env['HOST_CAP'] ?? '';
  if (!/^[1-9]\d*$/.test(capText) || Number(capText) > HOST_CAP_MAX) return settingsRefusal(`HOST_CAP must be a positive integer up to ${HOST_CAP_MAX} (got '${capText}')`);
  const disc = env['SOCOM_DISC'];
  if (!disc) return settingsRefusal('SOCOM_DISC is not set: the directory that holds RUN/');
  let door: Omit<DoorOptions, 'log'>;
  try {
    const doorInput: Record<string, string | undefined> = Object.assign({}, env);
    doorInput['DOOR_HOST'] = COMMUNITY_DOOR_HOST;
    doorInput['DOOR_PORT'] = String(COMMUNITY_DOOR_PORT);
    doorInput['DOOR_FRONT'] = 'tunnel';
    door = doorEnv(doorInput);
  } catch (e) { return settingsRefusal((e as Error).message); }
  let hostText: string;
  try { hostText = fs.read(paths.tunnelHostnamePath); } catch { return { error: 'the tunnel hostname file is missing or empty', code: 'tunnel' }; }
  const doorPublic = doorPublicFromHostname(hostText);
  if ('error' in doorPublic) return doorPublic;
  const release = env['RELEASE_NAME'] ?? '';
  const commit = env['GIT_COMMIT'] ?? '';
  const outboxText = env['OUTBOX'] ?? '';
  if (outboxText !== '' && outboxText !== 'memory') return settingsRefusal(`OUTBOX must be unset or memory (got '${outboxText.slice(0, 32)}')`);
  if (release !== '' && outboxText === 'memory') return settingsRefusal('OUTBOX=memory is refused on a released host (RELEASE_NAME is set): its results outbox stays on disk in OUTBOX_DIR');
  if (release !== '' && url.protocol !== 'wss:') return settingsRefusal(`the image's central URL must be wss:// on a released host (got '${locked.url}')`);
  const replays = replaysRetentionEnv({ REPLAYS_BUDGET_MB: env['REPLAYS_BUDGET_MB'], REPLAYS_KEEP_DAYS: env['REPLAYS_KEEP_DAYS'] });
  if ('error' in replays) return settingsRefusal(replays.error);
  const standing = parseStandingMaps(env['STANDING_MAPS']);
  if ('error' in standing) return settingsRefusal(standing.error);
  // CHT-3 (#668's review 3): no standing room on a community host -- a room pass would follow its own report of players
  if (standing.length > 0) return settingsRefusal('STANDING_MAPS is refused on a community host: its standing rooms take no players (leave it unset)');
  const procs = communityProcessRefusal(Number(capText), standing.length, fs.pids?.());
  if (procs !== null) return procs;
  const drainMaxMs = parseDrainMaxMs(env['DRAIN_MAX_MS']);
  if (typeof drainMaxMs !== 'number') return settingsRefusal(drainMaxMs.error);
  return {
    central: locked.url, privateKey, region, cap: Number(capText), disc, door, doorPublic: doorPublic.url,
    dataDir: paths.outboxDir, outbox: 'durable', replays, standing, tier: 'community', drainMaxMs,
    version: /^\d{8}-[0-9a-f]{7,40}$/.test(release) ? release : UNRELEASED_VERSION_ADAPTATION,
    commit: /^[0-9a-f]{7,40}$/.test(commit) ? commit : null,
    builtAt: releaseBuiltAt(env['RELEASE_BUILT_AT']),
  };
}

/** The supervisor's settings from the environment, or an error naming the variable to fix (never a key's bytes). */
export function hostEnv(env: Readonly<Record<string, string | undefined>>, io?: CommunityFs): HostSettings | { error: string; code?: CommunityRefusalCode } {
  const tierParsed = parseHostTier(env['HOST_TIER']);
  if ('error' in tierParsed) return tierParsed;
  if (tierParsed.tier === 'community') return communityHostEnv(env, io ?? nodeFs);
  const central = env['CENTRAL_CONTROL_URL'] ?? '';
  let url: URL | null = null;
  try { url = new URL(central); } catch { url = null; }
  if (!url || (url.protocol !== 'ws:' && url.protocol !== 'wss:')) return { error: `CENTRAL_CONTROL_URL must be ws:// or wss://<central>/hosts/control (got '${central}')` };
  const keyFile = env['NODE_KEY_FILE'];
  if (!keyFile) return { error: 'NODE_KEY_FILE is not set (run keygen first)' };
  let privateKey: string;
  try { privateKey = readFileSync(keyFile, 'utf8').trim(); NodeKey.import(privateKey); } catch { return { error: 'NODE_KEY_FILE holds no node key that reads (run keygen)' }; }
  const region = env['HOST_REGION'] ?? '';
  if (region === '' || region.length > HOST_REGION_MAX_LENGTH) return { error: 'HOST_REGION is not set (the region central validated the host in)' };
  const capText = env['HOST_CAP'] ?? '';
  if (!/^[1-9]\d*$/.test(capText) || Number(capText) > HOST_CAP_MAX) return { error: `HOST_CAP must be a positive integer up to ${HOST_CAP_MAX} (got '${capText}')` };
  const disc = env['SOCOM_DISC'];
  if (!disc) return { error: 'SOCOM_DISC is not set: the directory that holds RUN/' };
  let door: Omit<DoorOptions, 'log'>;
  try { door = doorEnv(env); } catch (e) { return { error: (e as Error).message }; }
  const publicText = env['DOOR_PUBLIC_URL'];
  // SA-27 DOOR-CONFIG (the mid-lane review's 2.6): the doors' base named, never guessed from the host's name
  if (publicText === undefined || publicText === '') {
    return { error: 'DOOR_PUBLIC_URL is not set: the doors\' base a placement answers, wss://<your host\'s name, lower case>.play.socom2legacy.com (the local stack: ws://127.0.0.1:<door port>)' };
  }
  let p: URL | null = null;
  try { p = new URL(publicText); } catch { p = null; }
  if (!p || (p.protocol !== 'ws:' && p.protocol !== 'wss:') || (p.pathname !== '/' && p.pathname !== '') || p.search !== '' || p.hash !== '' || p.username !== '' || p.password !== '') {
    return { error: `DOOR_PUBLIC_URL must be ws:// or wss://<host>[:port] with no path (got '${publicText}')` };
  }
  const doorPublic = `${p.protocol}//${p.host}`;
  const release = env['RELEASE_NAME'] ?? '';
  const commit = env['GIT_COMMIT'] ?? '';
  // SA-8a (the seat's answer 6 to SA-8's step 1): a released host keeps its unacked results on disk, or does not start
  const dataText = env['HOST_DATA_DIR'];
  const dataDir = dataText !== undefined && dataText !== '' ? dataText : undefined;
  if (release !== '' && dataDir === undefined) {
    return { error: 'HOST_DATA_DIR is not set: a host with RELEASE_NAME keeps its results outbox there (results.outbox)' };
  }
  // SA-25 OUTBOX-DURABLE (the mid-lane review's 2.4): the outbox on disk whenever HOST_DATA_DIR is named, whatever the
  // release; in memory only by an explicit OUTBOX=memory (development and tests; the image and compose never set it);
  // neither: refused, so a host never loses its unacked results to a crash for a setting left out
  const outboxText = env['OUTBOX'] ?? '';
  if (outboxText !== '' && outboxText !== 'memory') return { error: `OUTBOX must be unset or memory (got '${outboxText.slice(0, 32)}')` };
  const outbox = outboxText === 'memory' ? 'memory' as const : 'durable' as const;
  // SA-25's review F1: never on a released host, its data directory named or not (the env table's word)
  if (release !== '' && outbox === 'memory') {
    return { error: 'OUTBOX=memory is refused on a released host (RELEASE_NAME is set): its results outbox stays on disk in HOST_DATA_DIR' };
  }
  if (dataDir === undefined && outbox !== 'memory') {
    return { error: 'HOST_DATA_DIR is not set: the supervisor keeps its results outbox there (results.outbox); OUTBOX=memory runs it in memory instead (development only: a restart loses the unacked)' };
  }
  // SA-51 TLS-ONLY (the release review's M9, widened by the whole-lane review's host tier): a released host speaks to
  // central over TLS only, read as the OUTBOX=memory refusal reads the release. The control link, the key document
  // (`keysDocument.ts` `keysUrl`: a forged one would mean forged game tokens taken) and a forge lobby's layout
  // (`forgeLayout.ts` `forgeLayoutUrl`) all follow CENTRAL_CONTROL_URL, so this one refusal holds the three; development
  // (no RELEASE_NAME) keeps ws:// (the local stack's ws://127.0.0.1). DOOR_PUBLIC_URL is the players' door, not this link.
  if (release !== '' && url.protocol !== 'wss:') {
    return { error: `CENTRAL_CONTROL_URL must be wss://<central>/hosts/control on a released host (RELEASE_NAME is set): its control link, key document and forge layouts go to central over TLS only (got '${central}')` };
  }
  // SA-9 (SA.R9): today's retention, read as central reads it -- unset or empty (compose's `${NAME:-}`) the defaults
  const replays = replaysRetentionEnv({ REPLAYS_BUDGET_MB: env['REPLAYS_BUDGET_MB'], REPLAYS_KEEP_DAYS: env['REPLAYS_KEEP_DAYS'] });
  if ('error' in replays) return replays;
  const standing = parseStandingMaps(env['STANDING_MAPS']);                // SA-7h
  if ('error' in standing) return standing;
  return {
    central, privateKey, region, cap: Number(capText), disc, door, doorPublic, dataDir, outbox, replays, standing,
    version: /^\d{8}-[0-9a-f]{7,40}$/.test(release) ? release : UNRELEASED_VERSION_ADAPTATION,
    commit: /^[0-9a-f]{7,40}$/.test(commit) ? commit : null,
    builtAt: releaseBuiltAt(env['RELEASE_BUILT_AT']),
  };
}

/**
 * SA-35 (the release review's H1): the supervisor's last resort, the match process's (`match/src/lastResort.ts`
 * `lastResortHandler`, reused): a throw nothing caught, or a rejection nobody waits on, is one fatal line (its kind and the
 * error's class, never its message) and exit `LAST_RESORT_EXIT` (70), so compose's `restart: unless-stopped` starts the
 * supervisor again -- never a silent death. In the container (compose's `init: true`: tini is process 1, the supervisor
 * its one child) every game's process goes with it, as at any crash before this: its replay left a `.part`, no 4007
 * frame sent; the durable outbox (SA-25) keeps every result not yet acked that is on disk, resent at the next welcome --
 * but not the results SA-42 holds in memory after a failed append (a full disk): a crash loses those with no line of its
 * own (only an orderly stop logs what it loses, `Outbox.close`), the streak's first error line their trace. Its events
 * and its exit are the process's unless a test hands its own.
 */
export function installHostLastResort(
  log: (entry: Record<string, unknown>) => void,
  target: { on(event: 'uncaughtException' | 'unhandledRejection', handler: (error: unknown) => void): unknown } = process,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  const handle = lastResortHandler(log, exit);
  target.on('uncaughtException', (e) => handle('uncaughtException', e));
  target.on('unhandledRejection', (e) => handle('unhandledRejection', e));
}

/** The process's ways out, with the community tier's last-exit record (`hostExits`). */
export interface HostExits {
  /** Exit with `code`. On the community tier the bounded record first; one way out only, the first asked. */
  leave(code: number, reason: CommunityLastExitReason): void;
  /** A refused start: the tier's line on stderr, then exit 2. Settles only if `exit` returns (a test's). */
  refuse(message: string, code?: CommunityRefusalCode): Promise<void>;
  /** SIGTERM and SIGINT: the first drains, the second stops at once; each then exits 0 (`drain`, `stop`). */
  signal(sup: { drain(): Promise<unknown>; stop(): Promise<unknown> }): () => void;
  /**
   * SA-35's last resort (70): `last_resort`. HOST-LAST-RESORT: the held supervisor's placements refused first (`hold`),
   * before the community tier's bounded record -- else a placement could start a game in the second the record may take.
   */
  lastResort(code: number): void;
  /** HOST-LAST-RESORT: the supervisor whose placements the last resort refuses, once it has started. */
  hold(sup: { refusePlacements(): void }): void;
  /** SA-34's exit after the control link stayed down (75): `link_lost`, community only; trusted keeps the supervisor's own. */
  supervisorExit: ((code: number) => void) | undefined;
}

/**
 * Fuse's #786 (product track, an adaptation): `OUTBOX_DIR/last-exit.json` on the community tier, for the provider or the
 * operator reading the outbox mount by hand -- the panel cannot read it, and nothing in the project's stack does. A
 * trusted host exits as before: `exit(code)` at once, nothing written. A community host writes the record in a child
 * process raced against `COMMUNITY_LAST_EXIT_WRITE_BOUND_MS_ADAPTATION` (`recordCommunityLastExitBounded`), then exits
 * with the same code whatever the write did: a write that fails, or one held by a hung outbox mount, costs the record
 * and does not itself hold the exit. Only the record's write is bounded; what else the host does with the outbox on the
 * way out is not (CONTAINER_CONTRACT.md, answer 12). The process's exit, its stderr line and the writer are injected by
 * the tests.
 */
export function hostExits(o: {
  tier: HostTier;
  env: Readonly<Record<string, string | undefined>>;
  exit: (code: number) => void;
  error?: (line: string) => void;
  write?: CommunityLastExitWriter;
  boundMs?: number;
  /** The process's uid unless a test gives one: at 0 no record is written. */
  uid?: number;
}): HostExits {
  const error = o.error ?? ((line: string): void => { console.error(line); });
  let leaving: Promise<void> | null = null;
  const leaveThen = (code: number, reason: CommunityLastExitReason): Promise<void> => {
    if (o.tier !== 'community') { o.exit(code); return Promise.resolve(); }
    leaving ??= recordCommunityLastExitBounded(o.env, code, reason, {
      ...(o.write ? { write: o.write } : {}), ...(o.boundMs !== undefined ? { boundMs: o.boundMs } : {}),
      ...('uid' in o ? { uid: o.uid } : {}),
    }).then(() => { o.exit(code); });
    return leaving;
  };
  const leave = (code: number, reason: CommunityLastExitReason): void => { void leaveThen(code, reason); };
  let held: { refusePlacements(): void } | null = null;
  return {
    leave,
    refuse: (message, code) => {
      if (o.tier !== 'community') { error(JSON.stringify({ level: 'fatal', msg: message })); o.exit(2); return Promise.resolve(); }
      const reason = code ?? 'settings';
      error(communityRefusalLine(reason));
      return leaveThen(2, reason);
    },
    signal: (sup) => {
      let signals = 0;
      return () => {
        signals += 1;
        const first = signals === 1;
        const done = first ? sup.drain() : sup.stop();
        void done.then(() => { leave(0, first ? 'drain' : 'stop'); });
      };
    },
    lastResort: (code) => {
      // HOST-LAST-RESORT: refused before the record; a supervisor that throws here (it may be the broken part) costs nothing
      try { held?.refusePlacements(); } catch { /* the way out goes on */ }
      leave(code, 'last_resort');
    },
    hold: (sup) => { held = sup; },
    supervisorExit: o.tier === 'community' ? (code) => { leave(code, 'link_lost'); } : undefined,
  };
}

/**
 * SA-39's review F6: the drop to `s2uhost` as the start makes it (`separateIdentity`). A root start whose drop is refused
 * -- no SETGID or SETUID, a compose that lost its `cap_add` -- is the named error, its code with it, so the start prints
 * one fatal line and exits 2, never a stack trace.
 */
export function dropIdentity(o: { platform: string; calls: IdentityCalls; release: string; built?: boolean; tier?: HostTier }): { separation: Separation | null } | { error: string } {
  try {
    return { separation: separateIdentity(o) };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? (e instanceof Error ? e.constructor.name : typeof e);
    return { error: `the drop to s2uhost (uid ${HOST_UID}) was refused (${code}): a released host starts as root with SETUID and SETGID (compose's cap_add)` };
  }
}

/** The host whole, as its entries run it (`main.ts`, `publicMain.ts`). */
export async function startHost(edition: HostEdition): Promise<void> {
  // PSYNC-3: the edition's service is asked for at composition, before a file, a door or the control link
  const startSupervisor = supervisorFor(edition.service);
  const forks = entriesFor(edition.match);
  // CHT-1: community is one fixed non-root uid (no drop). Trusted is SA-39's drop, unchanged.
  const tierParsed = parseHostTier(process.env['HOST_TIER']);
  if ('error' in tierParsed) { console.error(JSON.stringify({ level: 'fatal', msg: tierParsed.error })); process.exit(2); }
  const tier = tierParsed.tier;
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  // Fuse's #786: the community tier's last-exit record, bounded, on every way out; a trusted host exits as before
  const exits = hostExits({ tier, env: process.env, exit: (code) => process.exit(code) });
  // SA-39 KEY-UID: before any file is read or written -- keygen's, the results' and the supervisor's alike -- the drop to
  // s2uhost, on Linux as root with a release or as the image's bundle only (F5: Windows, a development user or container fork
  // as before, no uid); F6: a refused drop is one fatal line, exit 2. A community host makes no identity calls.
  const dropped = dropIdentity({ platform: process.platform, calls: process as unknown as IdentityCalls, release: process.env['RELEASE_NAME'] ?? '', built: BUILT, tier });
  // A community refusal is one line, `{"msg":"refused","reason":"<code>"}`, and nothing else. A trusted refusal stays the fatal line.
  // `refused` exits itself (trusted at once, community after its bounded record); the `process.exit(2)` after it is not reached.
  const refused = exits.refuse;
  if ('error' in dropped) { await refused(dropped.error, tier === 'community' ? 'settings' : undefined); process.exit(2); }
  const separation = dropped.separation;
  holdSeparation(separation);
  const argv = process.argv.slice(2);
  if (argv[0] === 'keygen') process.exit(keygenMain(argv, process.env));
  // SA-8c: the operator's list and resend of the results kept aside, the supervisor stopped (`cli/results.ts`)
  if (argv[0] === 'results') process.exit(resultsMain(argv.slice(1), process.env));
  // SA-43c Part 2: the restart notice into HOST_DATA_DIR's host-notices.json, as s2uhost (after the drop: the supervisor's
  // file in its own directory), for the running supervisor to tell its games (`cli/notice.ts`); update-host.sh runs it
  if (argv[0] === 'notice') process.exit(hostNoticeMain(argv, process.env));
  const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
  installHostLastResort(log, process, exits.lastResort);                  // SA-35: exit 70, restarted by compose
  // SA-12c P1: an image whose built match entries are not all beside the supervisor's bundle forks no game: refused, named
  const entries = entriesRefusal(forks);
  if (entries !== null) { await refused(entries, tier === 'community' ? 'settings' : undefined); process.exit(2); }
  // SA-39: a released host whose games would run as its own uid, beside the key, never starts (before the key is read)
  const apart = separationRefusal({ platform: process.platform, separated: separation !== null, release: process.env['RELEASE_NAME'] ?? '', built: BUILT, tier, uid });
  if (apart !== null) { await refused(apart, tier === 'community' ? 'root' : undefined); process.exit(2); }
  if (tier === 'community') log(communityStartLine());
  const s = hostEnv(process.env);
  if ('error' in s) { await refused(s.error, s.code); process.exit(2); }
  // CHT-1: the customer's RUN/ is untrusted. Open it read-only and refuse a digest that is not the image's table.
  if (tier === 'community') {
    let tableText: string;
    try { tableText = readFileSync(COMMUNITY_DISC_DIGESTS_PATH, 'utf8'); } catch {
      await refused(`the image's disc digest table is missing (${COMMUNITY_DISC_DIGESTS_PATH})`, 'disc');
      process.exit(2);
    }
    const table = readDigestTable(tableText);
    if ('error' in table) { await refused(table.error, 'disc'); process.exit(2); }
    const discWhy = await communityDiscRefusal({
      disc: s.disc, expected: table,
      open: (path, flag) => { const fd = openSync(path, flag); closeSync(fd); },
      digest: fileDigest,
    });
    if (s.dataDir !== undefined) {
      try {
        mkdirSync(join(s.dataDir, 'crash'), { recursive: true });
        writeFileSync(join(s.dataDir, 'disc-check.json'), `${JSON.stringify({ ok: discWhy === null, ...(discWhy !== null ? { detail: discWhy.error } : {}) })}\n`);
      } catch { /* a directory the outbox cannot use is reported when the outbox opens */ }
    }
    if (discWhy !== null) { await refused(discWhy.error, discWhy.code); process.exit(2); }
  }
  // SA-39: the match group passes through HOST_DATA_DIR to its replays alone; a directory that is not s2uhost's: no start
  if (separation !== null && s.dataDir !== undefined) {
    try {
      shareDataDir(s.dataDir, { mkdir: (path) => { mkdirSync(path, { recursive: true }); }, chown: chownSync, chmod: chmodSync });
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? 'error';
      await refused(`HOST_DATA_DIR (${s.dataDir}) is not the supervisor's to share with its games (${code}): it must be s2uhost's (uid ${HOST_UID})`);
      process.exit(2);
    }
  }
  // SA-12c P3: the container's memory limit (compose's mem_limit, HOST_MEM_LIMIT) holds the games, or no start
  const limit = process.platform === 'linux' ? cgroupMemoryLimit((path) => readFileSync(path, 'utf8')) : null;
  const memory = memoryRefusal({ cap: s.cap, standing: s.standing.length, limit });
  if (memory !== null) { await refused(memory, tier === 'community' ? 'settings' : undefined); process.exit(2); }
  // LATER 389: this release's bot navigation directory, each game's; a host without a data directory has none
  const navDir = s.dataDir !== undefined ? hostNavigationDir(s.dataDir, s.version) : undefined;
  // DD-2 (product track, an adaptation; rule (a)): the tunnel guard, OFF by default on every tier, on where an operator
  // set DOOR_TUNNEL_GUARD=on; started before the supervisor so its first probe has answered by the first placement
  const guard = tunnelGuardOn(process.env[TUNNEL_GUARD_ENV], s.tier ?? 'trusted');
  if ('error' in guard) { await refused(guard.error, tier === 'community' ? 'settings' : undefined); process.exit(2); }
  const debugBody = tunnelDebugBodyOn(process.env[TUNNEL_DEBUG_BODY_ENV]);   // the review's F1: the body's text in the log only when asked
  if ('error' in debugBody) { await refused(debugBody.error, tier === 'community' ? 'settings' : undefined); process.exit(2); }
  const tunnel = guard.on ? startTunnelGuard({ log, logBody: debugBody.on }) : undefined;
  let sup: Awaited<ReturnType<typeof startSupervisor>>;
  try {
    sup = await startSupervisor({
      central: s.central, privateKey: s.privateKey, version: s.version, region: s.region, cap: s.cap, disc: s.disc, log,
      door: { ...s.door, build: { release: s.version === UNRELEASED_VERSION_ADAPTATION ? null : s.version, builtAt: s.builtAt, commit: s.commit } },
      doorPublic: s.doorPublic, dataDir: s.dataDir, outbox: s.outbox, replaysRetention: s.replays, standing: s.standing,
      navDir, matchEntry: forks.match, crossroadsXmasOffered: edition.offersSeasonalMap, ...(s.tier === 'community' ? { tier: 'community' as const } : {}),
      ...(s.drainMaxMs !== undefined ? { drainMaxMs: s.drainMaxMs } : {}),
      ...(tunnel ? { tunnel } : {}),
      ...(exits.supervisorExit ? { exit: exits.supervisorExit } : {}),
      // what the edition decides is required here: a line lost above does not compile
    } satisfies SupervisorOptions & Required<Pick<SupervisorOptions, 'matchEntry' | 'crossroadsXmasOffered'>>);
  } catch (e) {
    // the review's F6: a HOST_DATA_DIR another supervisor holds (its message names it), or a start that failed otherwise
    await refused((e as Error).message, tier === 'community' ? 'settings' : undefined);
    process.exit(2);
  }
  exits.hold(sup);                                                        // HOST-LAST-RESORT: its placements refused first
  // LATER 389: the graph built in the background from the host's own disc when this release does not hold it yet, once the
  // supervisor holds its data directory (never waited on: a game made before it is written offers no bots)
  // dot's review B (P1): built only where the limit also holds the builder's peak beside the most rooms admitted; the
  // clean-up and a graph already held run whatever it says (the re-check's finding 1)
  if (s.dataDir !== undefined) {
    startHostNavigation({
      dataDir: s.dataDir, version: s.version, disc: s.disc, log,
      memoryRefusal: navigationMemoryRefusal({ cap: s.cap, standing: s.standing.length, limit }),
      // LATER 531: the maps whose graph is held, into the supervisor's reports (central places an FF lobby only there)
      onHeld: (maps) => sup.navMapsReady(maps),
    });
  }
  // the first signal drains, the second stops at once; each then exits 0 (on the community tier after its record)
  const onSignal = exits.signal(sup);
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);
}
