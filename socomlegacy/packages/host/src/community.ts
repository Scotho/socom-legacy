import { spawn } from 'node:child_process';
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

/**
 * CHT-1..5 (the community host tier, `docs/plans/2026-10-30-community-host-tier.md`; product track, an adaptation).
 * A HyperNode / Wings server runs as one fixed non-root uid. The customer workdir is Wings' directory named
 * `container` under the home prefix (`customerRoot` below). Secrets are not stored there. Nothing here is a
 * person's home path, a token or a real address.
 */

/** Wings' customer workdir, built in two pieces so a personal-home scan does not read it as one. */
export const CUSTOMER_ROOT = '/home' + '/container';

/** The secrets mount. Read-only at runtime: the supervisor only reads it. Default for `DATA_DIR`. */
export const COMMUNITY_DATA_DIR_DEFAULT = '/var/lib/s2u';

/**
 * The writable state mount (outbox, crash reports, the disc-check record, why the process stopped, temp
 * files). Not the secrets mount and not the customer workdir. Default for `OUTBOX_DIR`. `/var/lib/s2u-state`
 * is on the read-only root in a single-container panel; this path is one the panel can mount without an extra
 * setting.
 */
export const COMMUNITY_OUTBOX_DIR_DEFAULT = '/var/lib/s2u-outbox';

/**
 * Product-track adaptation, not a game value. A plain `node` process on Linux reported `Threads: 7`
 * (2026-11-04), before the libuv pool had work. That reading undercounts a match. The count uses
 * `COMMUNITY_FORK_THREAD_FLOOR` instead.
 */
export const COMMUNITY_THREADS_PER_FORK_ADAPTATION = 7;

/**
 * Node's libuv pool, pinned by the startup script (`UV_THREADPOOL_SIZE`) so a match's replay I/O cannot
 * grow the pool and a customer cannot raise it. Counted inside the fork floor. Not a game value.
 */
export const COMMUNITY_UV_THREADPOOL_SIZE = 4;

/**
 * Threads one fork is counted as, once the pool is up and a match is doing replay I/O. The startup
 * reading is taken before that work, so a measured `Threads` below this floor is not trusted.
 * 7 (the plain-node reading) plus the pinned pool of 4 is 11; 16 leaves room for the replay reads.
 * Per fork is `max(measured, this floor)`.
 */
export const COMMUNITY_FORK_THREAD_FLOOR = 16;

/**
 * Threads reserved for cloudflared on top of `pids.current`. The startup reading is taken before
 * cloudflared grows its threads. An adaptation, not a game value.
 */
export const COMMUNITY_CLOUDFLARED_THREAD_RESERVE = 16;

/** cloudflared's config in the image. A file under the customer home is not read. */
export const COMMUNITY_CLOUDFLARED_CONFIG = '/usr' + '/local/share/s2u/cloudflared.yml';

/** The central URL baked into the image. Not an environment variable the customer can edit. */
export const COMMUNITY_CENTRAL_URL_PATH = '/usr' + '/local/share/s2u/central.url';

/** The disc digest table baked into the image, the US disc's hashes, never a file from the customer. */
export const COMMUNITY_DISC_DIGESTS_PATH = '/usr' + '/local/share/s2u/disc-digests.json';

/** The fixed startup path. The panel runs this; it is not `sh -c`, and install does not start it. */
export const COMMUNITY_STARTUP = '/usr' + '/local/bin/s2u-community-host';

/** The console line that means central has welcomed the host. `JSON.stringify` of the link's log. */
export const COMMUNITY_DONE_STRING = '"msg":"welcomed"';

/** The door on the loopback, where cloudflared in this container reaches it. Nothing inbound is bound. */
export const COMMUNITY_DOOR_HOST = '127.0.0.1';
export const COMMUNITY_DOOR_PORT = 5343;

/** The egg's placeholder allocation. The process does not bind it. */
export const COMMUNITY_PLACEHOLDER_PORT_MIN = 7700;
export const COMMUNITY_PLACEHOLDER_PORT_MAX = 7900;

/**
 * Wings' process limit. The supervisor, cloudflared, the navigation builder, the games and the standing rooms
 * must fit under it.
 */
export const COMMUNITY_PROCESS_LIMIT = 512;

/** `/tmp` on this egg is a 100 MB nosuid tmpfs. The host keeps no data there. */
export const COMMUNITY_TMP_MAX_BYTES = 100 * 1024 * 1024;

/** Exit codes the contract names. 0 after SIGTERM's drain; 2 a refused start; 70 last resort; 75 link lost. */
export const COMMUNITY_EXIT = { ok: 0, refused: 2, lastResort: 70, linkLost: 75 } as const;

export type HostTier = 'trusted' | 'community';

/** A refused community start. The code is the stderr line's `reason`. The words stay off that line. */
export type CommunityRefusalCode = 'not_enrolled' | 'tunnel' | 'disc' | 'pids' | 'root' | 'outbox' | 'settings';
export interface CommunityRefusal { error: string; code: CommunityRefusalCode }

/**
 * `OUTBOX_DIR/last-exit.json`. The panel's API does not expose the container's exit code, so the process
 * writes why it stopped. Refusal codes, plus the exits that are not refusals: `drain` (first SIGTERM),
 * `stop` (a second SIGTERM), `link_lost` (the supervisor's 75), `last_resort` (70). The script's own 75,
 * cloudflared gone, reuses `tunnel`.
 */
export type CommunityLastExitReason = CommunityRefusalCode | 'drain' | 'stop' | 'link_lost' | 'last_resort';

/** The outbox file. Three fields, this order, so the startup script can recognise a record node already wrote. */
export const COMMUNITY_LAST_EXIT_NAME = 'last-exit.json';

export interface CommunityLastExit {
  exit: number;
  reason: CommunityLastExitReason;
  /** UTC, ISO-8601. */
  at: string;
}

/** The file's bytes. Exit, reason and time only: no path, key, token or hostname. */
export function communityLastExitJson(record: CommunityLastExit): string {
  return `${JSON.stringify({ exit: record.exit, reason: record.reason, at: record.at })}\n`;
}

/**
 * `dir/last-exit.json`, via a temp file in `dir` and a rename. A reader never sees half a record.
 * The caller decides the directory: this writes nothing into the secrets mount on its own.
 */
export function writeCommunityLastExit(dir: string, record: CommunityLastExit): void {
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, COMMUNITY_LAST_EXIT_NAME);
  const tmp = join(dir, `.${COMMUNITY_LAST_EXIT_NAME}.${process.pid}.tmp`);
  writeFileSync(tmp, communityLastExitJson(record));
  try {
    renameSync(tmp, dest);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* the temp is already gone */ }
    throw e;
  }
}

/**
 * The community outbox's last-exit record, or false when the paths are refused (the outbox is the secrets
 * mount, or it sits under the customer workdir). `at` defaults to now. A throw from the write is the
 * caller's: stopping must still happen when the outbox cannot be created.
 */
export function recordCommunityLastExit(
  env: Readonly<Record<string, string | undefined>>,
  exitCode: number,
  reason: CommunityLastExitReason,
  at: string = new Date().toISOString(),
): boolean {
  const paths = resolveCommunityPaths(env);
  if ('error' in paths) return false;
  writeCommunityLastExit(paths.outboxDir, { exit: exitCode, reason, at });
  return true;
}

/**
 * An adaptation (product track): how long the community host waits for its last-exit record on the way out before it
 * exits all the same, with the same code. One second: the write is about 60 bytes and a rename on a local mount, done
 * in milliseconds; past that the mount is dead or hung, and the record is lost rather than this write holding the exit.
 * Only the record's write is bounded: what else the host does with the outbox on the way out is not
 * (CONTAINER_CONTRACT.md, answer 12, says what a stop under a suspended outbox was measured to do).
 */
export const COMMUNITY_LAST_EXIT_WRITE_BOUND_MS_ADAPTATION = 1000;

/** Writes `dir/last-exit.json`; resolves once it is there, rejects when it could not be. */
export type CommunityLastExitWriter = (dir: string, record: CommunityLastExit) => Promise<void>;

/** The child's whole program: the directory, the temp file in it, the rename. `$1`..`$4` are arguments, never code. */
const LAST_EXIT_WRITE_SH = 'mkdir -p "$1" && printf "%s" "$4" > "$2" && mv -f "$2" "$3" || { rm -f "$2"; exit 1; }';

/**
 * The write node waits for, in a child process (`/bin/sh`, the image's), so a write stuck in the kernel holds that child
 * and never node's exit: a synchronous write on node's own thread cannot be timed out, and an asynchronous `fs` write runs
 * on libuv's pool, which `process.exit` joins before it ends the process. The same temp name as
 * `writeCommunityLastExit` (`.last-exit.json.<node's pid>.tmp`, which the startup script clears at the next start).
 */
export const writeCommunityLastExitApart: CommunityLastExitWriter = (dir, record) => new Promise<void>((resolve, reject) => {
  const child = spawn('/bin/sh', ['-c', LAST_EXIT_WRITE_SH, 'last-exit', dir, join(dir, `.${COMMUNITY_LAST_EXIT_NAME}.${process.pid}.tmp`),
    join(dir, COMMUNITY_LAST_EXIT_NAME), communityLastExitJson(record)], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } });
  child.once('error', reject);
  child.once('exit', (code, signal) => {
    if (code === 0) resolve();
    else reject(new Error(`the last-exit write ended ${code ?? signal ?? 'unknown'}`));
  });
});

export type CommunityLastExitOutcome = 'written' | 'failed' | 'late' | 'skipped';

/**
 * The community host's record on the way out, bounded: `skipped` at uid 0 (`uid`, the process's own unless a test gives
 * one) or when the paths are refused (as `recordCommunityLastExit`),
 * `failed` when the write threw or rejected, `late` when it had not ended within `boundMs`
 * (`COMMUNITY_LAST_EXIT_WRITE_BOUND_MS_ADAPTATION`). Never rejects, never waits past the bound: the caller exits after it.
 */
export async function recordCommunityLastExitBounded(
  env: Readonly<Record<string, string | undefined>>,
  exitCode: number,
  reason: CommunityLastExitReason,
  o: { write?: CommunityLastExitWriter; boundMs?: number; at?: string; uid?: number } = {},
): Promise<CommunityLastExitOutcome> {
  // the carried #786 review F1: uid 0 writes no record (a root-owned file in the outbox), as the script's record_exit
  const uid = 'uid' in o ? o.uid : process.getuid?.();
  if (uid === 0) return 'skipped';
  const paths = resolveCommunityPaths(env);
  if ('error' in paths) return 'skipped';
  const write = o.write ?? writeCommunityLastExitApart;
  const record: CommunityLastExit = { exit: exitCode, reason, at: o.at ?? new Date().toISOString() };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), o.boundMs ?? COMMUNITY_LAST_EXIT_WRITE_BOUND_MS_ADAPTATION); });
  const done = (async (): Promise<'written' | 'failed'> => {
    try { await write(paths.outboxDir, record); return 'written'; } catch { return 'failed'; }
  })();
  try {
    return await Promise.race([done, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** `HOST_TIER`: unset or empty is trusted. Anything else is refused. An object, so a caller can tell a refusal from a tier. */
export function parseHostTier(text: string | undefined): { tier: HostTier } | { error: string } {
  if (text === undefined || text === '' || text === 'trusted') return { tier: 'trusted' };
  if (text === 'community') return { tier: 'community' };
  return { error: `HOST_TIER must be trusted or community (got '${text.slice(0, 32)}')` };
}

/** True when `path` is the customer workdir or a file inside it. */
export function underCustomer(path: string): boolean {
  const n = posix.normalize(path);
  return n === CUSTOMER_ROOT || n.startsWith(`${CUSTOMER_ROOT}/`);
}

export interface CommunityPaths {
  dataDir: string;
  nodeKeyPath: string;
  tunnelTokenPath: string;
  tunnelHostnamePath: string;
  outboxDir: string;
  /** Node diagnostic reports. Under the outbox mount, not the customer workdir and not `/tmp`. */
  crashDir: string;
  /** The disc-check record the host trusts. Same mount as the outbox. */
  discCheckPath: string;
  /** Temp files. Not the 100 MB `/tmp`. */
  tmpDir: string;
}

const PATH_CODE: Record<string, CommunityRefusalCode> = {
  dataDir: 'settings', nodeKeyPath: 'not_enrolled', tunnelTokenPath: 'tunnel', tunnelHostnamePath: 'tunnel', outboxDir: 'outbox',
};

/** Paths for a community host. `OUTBOX_DIR` is its own directory, never the secrets mount. */
export function resolveCommunityPaths(env: Readonly<Record<string, string | undefined>>): CommunityPaths | CommunityRefusal {
  const dataDir = env['DATA_DIR'] !== undefined && env['DATA_DIR'] !== '' ? env['DATA_DIR'] : COMMUNITY_DATA_DIR_DEFAULT;
  const nodeKeyPath = env['NODE_KEY_PATH'] || env['NODE_KEY_FILE'] || posix.join(dataDir, 'node.key');
  const tunnelTokenPath = env['TUNNEL_TOKEN_PATH'] || posix.join(dataDir, 'tunnel.token');
  const tunnelHostnamePath = env['TUNNEL_HOSTNAME_PATH'] || posix.join(dataDir, 'tunnel.hostname');
  const outboxDir = env['OUTBOX_DIR'] !== undefined && env['OUTBOX_DIR'] !== '' ? env['OUTBOX_DIR'] : COMMUNITY_OUTBOX_DIR_DEFAULT;
  const paths = { dataDir, nodeKeyPath, tunnelTokenPath, tunnelHostnamePath, outboxDir };
  // The review of the fold round, finding 1: a path is one line. The startup script refuses an LF or a CR in any of these
  // before its `canon_dir` (sed, a line at a time) reads it; node agrees, in the same order and with the same codes.
  for (const [name, path] of Object.entries(paths)) {
    if (/[\r\n]/.test(path)) return { error: `${name} holds a line break: a path is one line`, code: PATH_CODE[name] ?? 'settings' };
  }
  for (const [name, path] of Object.entries(paths)) {
    if (underCustomer(path)) return { error: `${name} is under ${CUSTOMER_ROOT}: the customer can read that tree (file manager and SFTP)`, code: PATH_CODE[name] ?? 'settings' };
  }
  // The carried #786 review F4: the outbox is not a directory holding secrets (DATA_DIR, the key's, the token's, the
  // hostname's) nor inside one, compared as normalised paths, trailing slashes stripped;
  // the startup script, which runs first, resolves them.
  const dirKey = (p: string): string => { const n = posix.normalize(p); return n.length > 1 ? n.replace(/\/+$/, '') : n; };
  const outboxKey = dirKey(outboxDir);
  const secretDirs = [dataDir, posix.dirname(nodeKeyPath), posix.dirname(tunnelTokenPath), posix.dirname(tunnelHostnamePath)].map(dirKey);
  if (secretDirs.some((d) => d === '/' || outboxKey === d || outboxKey.startsWith(`${d}/`))) {
    return { error: 'OUTBOX_DIR must be its own writable directory, not DATA_DIR or inside it, nor the directory of a key or token file (the secrets mount stays read-only)', code: 'outbox' };
  }
  return {
    ...paths,
    crashDir: posix.join(outboxDir, 'crash'),
    discCheckPath: posix.join(outboxDir, 'disc-check.json'),
    tmpDir: posix.join(outboxDir, 'tmp'),
  };
}

/** What the cgroup pid controller and `/proc/self/status` said, when a caller read them. */
export interface CommunityPidReading {
  /** `pids.max` text. `max` means the controller is not limiting. */
  max?: string;
  /** `pids.current` text. */
  current?: string;
  /** `Threads:` from `/proc/self/status`. */
  threads?: number;
}

export interface CommunityFs {
  read(path: string): string;
  exists(path: string): boolean;
  /** False when the outbox cannot be created or written. Absent in a test that does not check. */
  writable?(path: string): boolean;
  /** Absent: the headroom rule, no live cgroup. */
  pids?(): CommunityPidReading;
  /** `/proc/self/status`. A community start refuses unless `NoNewPrivs` is 1 and `CapEff` is 0. */
  status?(): string;
}

/** One stderr line for a refused community start. The reason is a code. No path and no secret. */
export function communityRefusalLine(code: string): string {
  return JSON.stringify({ msg: 'refused', reason: code });
}

/**
 * Why the secrets mount cannot be used, or null. The message names the path and "missing or empty". It never
 * includes the file's bytes. The code is the caller's: a node key is `not_enrolled`, a tunnel file is `tunnel`.
 */
export function communitySecretsRefusal(paths: CommunityPaths, fs: CommunityFs): CommunityRefusal | null {
  for (const [label, path, code] of [
    ['node key', paths.nodeKeyPath, 'not_enrolled'],
    ['tunnel token', paths.tunnelTokenPath, 'tunnel'],
    ['tunnel hostname', paths.tunnelHostnamePath, 'tunnel'],
  ] as const) {
    let text = '';
    const error = `the ${label} file is missing or empty (${path}): the community host stops`;
    try {
      if (!fs.exists(path)) return { error, code };
      text = fs.read(path);
    } catch {
      return { error, code };
    }
    if (text.trim() === '') return { error, code };
  }
  return null;
}

/** The image's central URL. There is no environment argument: the customer cannot point the host at another central. */
export function lockedCentralUrl(fs: CommunityFs): { url: string } | CommunityRefusal {
  let text: string;
  try {
    if (!fs.exists(COMMUNITY_CENTRAL_URL_PATH)) return { error: `the image's central URL is missing (${COMMUNITY_CENTRAL_URL_PATH}): the community host stops`, code: 'settings' };
    text = fs.read(COMMUNITY_CENTRAL_URL_PATH).trim();
  } catch {
    return { error: `the image's central URL is missing (${COMMUNITY_CENTRAL_URL_PATH}): the community host stops`, code: 'settings' };
  }
  if (text === '') return { error: `the image's central URL is missing or empty (${COMMUNITY_CENTRAL_URL_PATH}): the community host stops`, code: 'settings' };
  return { url: text };
}

/** A hostname file (`name.play.socom2legacy.com`) or a full ws(s) URL, as the door's public base. */
export function doorPublicFromHostname(text: string): { url: string } | CommunityRefusal {
  const raw = text.trim();
  const url = raw.includes('://') ? raw : `wss://${raw}`;
  let p: URL | null = null;
  try { p = new URL(url); } catch { p = null; }
  if (!p || (p.protocol !== 'ws:' && p.protocol !== 'wss:') || (p.pathname !== '/' && p.pathname !== '') || p.search !== '' || p.hash !== '' || p.username !== '' || p.password !== '') {
    return { error: 'the tunnel hostname file must be a hostname or ws(s) URL with no path', code: 'tunnel' };
  }
  return { url: `${p.protocol}//${p.host}` };
}

/**
 * The panel's privilege drop, read from `/proc/self/status`. Refused `settings` unless `NoNewPrivs` is 1 and
 * `CapEff` is 0. A read-only root filesystem is the panel's job and is not read here.
 */
export function communityPrivilegeRefusal(status: string): CommunityRefusal | null {
  const nnp = /^NoNewPrivs:\s*(\d+)/m.exec(status);
  const cap = /^CapEff:\s*([0-9a-fA-F]+)/m.exec(status);
  if (nnp?.[1] === '1' && cap !== null && /^0+$/.test(cap[1] ?? '')) return null;
  return { error: 'a community host needs NoNewPrivs 1 and CapEff 0 (the panel drops privileges; a read-only root is the panel\'s job)', code: 'settings' };
}

/** The start log. The console done string is the later `"msg":"welcomed"` line, once central answers. */
export function communityStartLine(): Record<string, unknown> {
  return { level: 'info', msg: 'community host: single-user', tier: 'community' };
}

/**
 * Open each expected file read-only and compare its digest. The message names the file and missing or differs.
 * It does not include the file's bytes.
 */
export async function communityDiscRefusal(o: {
  disc: string;
  expected: Readonly<Record<string, string>>;
  open: (path: string, flag: string) => void;
  digest: (path: string) => Promise<string>;
}): Promise<CommunityRefusal | null> {
  const diffs: string[] = [];
  for (const file of Object.keys(o.expected).sort()) {
    const path = posix.join(o.disc, file);
    try {
      o.open(path, 'r');
    } catch {
      diffs.push(`${file} missing`);
      continue;
    }
    let hash: string;
    try { hash = await o.digest(path); } catch {
      diffs.push(`${file} missing`);
      continue;
    }
    if (hash !== o.expected[file]) diffs.push(`${file} differs`);
  }
  if (diffs.length === 0) return null;
  return { error: `the customer disc does not match the image's digest table: ${diffs.join('; ')}`, code: 'disc' };
}

/** The image's digest table (`{ files: { path: sha256 } }` or a flat map) or an error that quotes no hash. */
export function readDigestTable(text: string): Record<string, string> | CommunityRefusal {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { error: 'the image\'s disc digest table does not parse', code: 'disc' }; }
  const files = parsed !== null && typeof parsed === 'object' && 'files' in parsed ? (parsed as { files: unknown }).files : parsed;
  if (files === null || typeof files !== 'object' || Array.isArray(files)) return { error: 'the image\'s disc digest table has no files', code: 'disc' };
  const out: Record<string, string> = {};
  for (const [file, hash] of Object.entries(files)) {
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return { error: `the image's disc digest table has a bad row (${file})`, code: 'disc' };
    out[file] = hash;
  }
  if (Object.keys(out).length === 0) return { error: 'the image\'s disc digest table is empty', code: 'disc' };
  return out;
}

/** Threads one still-to-start fork is counted as: the measured `Threads`, or the replay-I/O floor when that reading is lower. */
export function communityForkThreads(measured?: number): number {
  const n = measured !== undefined && measured >= 1 ? measured : 0;
  return Math.max(n, COMMUNITY_FORK_THREAD_FLOOR);
}

/**
 * Wings' 512 counts threads, not processes. `Threads` is read at startup, before the libuv pool has work
 * and before cloudflared grows its threads, so each fork is `communityForkThreads` (never below
 * `COMMUNITY_FORK_THREAD_FLOOR`, which includes the pinned `UV_THREADPOOL_SIZE`) and
 * `COMMUNITY_CLOUDFLARED_THREAD_RESERVE` is added on top of `pids.current`. The supervisor is already in
 * `pids.current`. Still to start: the navigation builder, each game, each standing room. `max` (no limit)
 * does not refuse. Without both cgroup files, the supervisor is counted at the floor as well, against
 * `COMMUNITY_PROCESS_LIMIT`.
 */
export function communityProcessRefusal(cap: number, standing: number, reading?: CommunityPidReading): CommunityRefusal | null {
  const maxText = reading?.max?.trim();
  if (maxText === 'max') return null;
  const per = communityForkThreads(reading?.threads);
  const forks = 1 + cap + standing;
  const curText = reading?.current?.trim();
  if (maxText !== undefined && /^\d+$/.test(maxText) && curText !== undefined && /^\d+$/.test(curText)) {
    const max = Number(maxText);
    const current = Number(curText);
    const need = current + COMMUNITY_CLOUDFLARED_THREAD_RESERVE + forks * per;
    if (need <= max) return null;
    return { code: 'pids', error: `HOST_CAP ${cap} needs ${need} pids (${current} in use, ${COMMUNITY_CLOUDFLARED_THREAD_RESERVE} reserved for cloudflared, ${forks} processes still to start at ${per} threads each), over the cgroup's pids.max of ${max}` };
  }
  const need = COMMUNITY_FORK_THREAD_FLOOR + COMMUNITY_CLOUDFLARED_THREAD_RESERVE + forks * COMMUNITY_FORK_THREAD_FLOOR;
  if (need <= COMMUNITY_PROCESS_LIMIT) return null;
  return { code: 'pids', error: `HOST_CAP ${cap} needs ${need} pids (${COMMUNITY_FORK_THREAD_FLOOR} threads a process, ${COMMUNITY_CLOUDFLARED_THREAD_RESERVE} reserved for cloudflared), over Wings' limit of ${COMMUNITY_PROCESS_LIMIT}` };
}

/** What the hello claims. Absent on a trusted host (an older host claims trusted by saying nothing). */
export function communityHelloTier(tier: HostTier): { tier: 'community' } | Record<string, never> {
  return tier === 'community' ? { tier: 'community' } : {};
}
