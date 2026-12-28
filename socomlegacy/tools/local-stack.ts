/**
 * The local stack: one command for a local two-window playtest (issue #100; LOCAL-STACK, web sprint 41).
 *
 *   npm run playtest:local [-- --port 5340] [--dev-port 5342] [--data <dir>]  (from the repository root)
 *   npm run local [-- --port 5340] [--dev-port 5342] [--data <dir>]          (from socomlegacy/; the same command)
 *   npm run local -- --split [--door-port 5343]                               (the server split, SA-7c4)
 *   npm run local -- --respawn                                               (accepted, changes nothing since OT.R71)
 *   npm run local -- --split [--hosts 2] [--caps 1,3] [--control-url ws://127.0.0.1:<p>/hosts/control] [--no-dev]
 *                                                                              (SA-18's acceptance runs)
 *   npm run local -- --split --ff                                             (FF-8: also seed the FF lobby, opt-in; none by default)
 *
 * **LOCAL_STACK_ADAPTATION** -- a developer tool (OT.R27), no original; it changes nothing the game does. The default
 * mode runs `packages/central/src/publicMain.ts` with embedded Match and the page server,
 * both spawned as children of this command and bound to the IPv4 loopback `127.0.0.1` (Vite's default host, `localhost`,
 * bound `[::1]` alone on the owner's host while the server's default bound IPv4 alone: #100's piece 1), with:
 * - Central and the page use one browser origin. Only the running pair shares a per-start identity.
 *   Central accepts forwarded addresses from the local page server. The host, setup commands and
 *   direct runs without a page have no page identity.
 * - a data directory kept between runs (`socomlegacy/.local-stack/public/data`, git-ignored, made if missing).
 *   To move it, point `--data` at a private directory outside the project and any served files.
 * - the ports 5340 (the server) and 5342 (the dev server), the split's, so the link has one shape; each by a flag;
 * - the readiness waits: each port checked free on 127.0.0.1 before anything is spawned (a foreign server's `/health`
 *   must never stand in for ours), then `GET /health` answering `ok: true` and the dev server's page answering 200,
 *   polled every `LOCAL_STACK_POLL_MS` up to `LOCAL_STACK_READY_MS` (chosen limits, no original); a child that exits
 *   first fails the start at once (`watchChildStart`, the session's own watch);
 * - one printed link, `http://localhost:5342/?devmode`, and a line on one account
 *   per window (an account logs in once). `devmode` reads the served extract `public/maps` (`npm run extract-maps`),
 *   not `SOCOM_DISC` (the match server reads that, the folder that contains `RUN/`). Missing `public/maps/index.json`
 *   is `NO_MAPS_LINE` and exit 2, with nothing spawned. A start that fails after a child has started prints
 *   `NO_STACK_LINK_LINE` after the reason, so Vite's own URL is not the link. No disc is `NO_DISC_LINE` and exit 2,
 *   with nothing spawned (the seat's ruling, 2026-10-18: no offline mode here);
 * - own-tree stops only: Ctrl+C, or a child that stops by itself, stops the children this command spawned, each by its
 *   own handle (`stopMatchServer`: kill, then its exit waited for) -- never a process looked up by port or by parent. A
 *   child still running after that wait gets a second signal (on Unix the first SIGTERM is central's drain, up to its
 *   rounds' end; its second stops it at once; review F2). An interrupt during the start is awaited to its end before
 *   the command returns, so every child is stopped before the process exits (review F1);
 * - **terminating this process itself** (Task Manager, `taskkill` on its pid, a harness killing it) runs no handler on
 *   Windows and leaves both children running; the next run then refuses on the busy port. Stop it with Ctrl+C in its
 *   own console, or the harness that started it owns the stop (review F3; SA-18 starts it so).
 * It is not a recording playtest session: that stays the playtest skill's `start --online`.
 *
 * **LOCAL_STACK_SPLIT_ENV_ADAPTATION** -- `--split`, the server split's local stack (redotcom-01's shape; SA-18 calls
 * this script), live since SA-7c4. `splitReady: false` takes the tests back to the one line `SPLIT_NOOP_LINE`.
 * `splitPlan` uses the public entries for both setup and play. The direct `--no-dev` harness uses the hosted pair.
 * - Central on 5340 with `DATA_DIR` (`.local-stack/public/split/central`), `ALLOWED_ORIGINS`,
 *   `SPLIT=1` and `SPLIT_DEV_DOORS=1` (the loopback doors accepted), `HOST=127.0.0.1`, and
 *   `SPLIT_LOCAL_HOST=0` with the shell's `SOCOM_DISC` **removed** (SA-7e CENTRAL-NO-LOCAL-HOST, SA.R2: central holds
 *   no disc): no local host, so a game the supervisor does not take is refused, never made in central's process -- the
 *   disc is the host's alone (the stack still asks the shell for it, `NO_DISC_LINE`, for the host);
 * - the supervisor runs `packages/host/src/publicMain.ts` with its door on 5343 (`--door-port`, readiness at the door's
 *   `/health`) -- `CENTRAL_CONTROL_URL=ws://127.0.0.1:5340/hosts/control`, `NODE_KEY_FILE`
 *   (`.local-stack/public/split/node.key`, never in git), `HOST_REGION=us-central`, `HOST_CAP` (`LOCAL_STACK_HOST_CAP`), `STANDING_MAPS` (`LOCAL_STACK_STANDING_MAPS`, SA-7h),
 *   `SOCOM_DISC`, and the door's names (`SPLIT_HOST_NAMES`): `DOOR_PORT`, `DOOR_HOST=127.0.0.1`,
 *   `DOOR_PUBLIC_URL=ws://127.0.0.1:<door>` (the door central accepts with `SPLIT_DEV_DOORS`, 5343-5349). No
 *   `DOOR_TRUSTED_PROXIES` (nothing fronts the door here), and the shell's
 *   `PORT`, `HOST`, `TRUST_PROXY`, `DATA_DIR` and `ALLOWED_ORIGINS` removed: the supervisor reads none, and its match
 *   processes' are its own (`host/src/games.ts` `childEnv`: the loopback, an ephemeral port routed by each process's
 *   `ready`, central's origins from the welcome) -- so no 5341 listener and no match-port range;
 * - the dev server on 5342, as the default mode's;
 * - once per data directory, **before central starts** (`host add` writes central's `hosts.json`, which central reads at
 *   its start and, while it runs, polls every `HOSTS_FILE_POLL_MS_ADAPTATION` (2 s) and re-reads on a change -- SA-32,
 *   `packages/central/src/hostStore.ts` `watch`, `Directory.reload`; so the host is known before its first hello):
 *   `host keygen` (the supervisor's own entry, with an existing key kept and its public half printed, never
 *   overwritten without `--force`), then `host add LOCAL --region us-central --operator local --address 127.0.0.1/32
 *   --allow-private --key <the printed public key>` (SA-7f: the host's own address, its link on central's known share;
 *   a loopback range, so allowed on purpose) over central's
 *   `DATA_DIR` (the same entry as the running Central), then the marker
 *   `.local-stack/public/split/host-added`, written only once `host add` succeeded -- the marker, not the key file, says the
 *   setup is done, so a key left by a failed `host add` runs both again (review F4b);
 * - the same page link. The doors come only from Central's answers (SA.R22).
 * Product track: no research note and no ledger entry; the names are recorded here and in the sprint's Log.
 * `--respawn` is accepted and changes nothing: OT.R71 (2026-10-22) has CREATE GAME offer RESPAWN on every server that
 * hosts games, so the development opt-in it was (S2U_DEV_RESPAWN=1 and NODE_ENV=development on the backends,
 * `devrespawn=1` on the link) is gone; the flag stays so older commands still run.
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync, type Dirent } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { debuglog } from 'node:util';
import {
  LOOPBACK_HOST, devServerArgs, loopbackServerEnv, stopMatchServer, watchChildStart, type MatchStartWatch,
} from '../packages/match/src/loopbackLaunch';
import { FF_LOBBY_NAME_DEFAULT_ADAPTATION } from '../packages/central/src/ffLobby';
import { checkDisc } from './checkDisc';
import { frontEndUrl } from './pageUrls';

export const LOCAL_STACK_ADAPTATION = 'a developer tool with no original: the ports, the loopback bind, the kept data directory, the readiness waits and the printed link' as const;
export const LOCAL_STACK_SPLIT_ENV_ADAPTATION = "the split's process table and env names, as SA-7c fixed them; central with no local host and no disc (SA-7e)" as const;

/**
 * The split's local stack (SA-7c4) uses Host's entry for keygen and supervision, and Central's for host add.
 */
export const SPLIT_READY = true;
export const SPLIT_NOOP_LINE = "local-stack --split: the split's processes wait on SA-7 (no host supervisor to start yet); nothing was started";
export const NO_DISC_LINE = 'the local stack needs the disc: set SOCOM_DISC to the folder that contains RUN/ (the disc\'s root), then run npm run dev:stack again';   // TRS-2: exactly what to set
/** The page's `&devmode` reads this extract (`npm run extract-maps`), not `SOCOM_DISC`. */
export const SERVED_MAPS_INDEX = join('public', 'maps', 'index.json');
export const NO_MAPS_LINE = 'run npm run extract-maps first';
/** `--no-dev` in a copy that has only the public servers. */
export const NO_DIRECT_LINE = 'local-stack: --no-dev is not in this copy; leave it out';
/** Printed last when a child has started and the start then fails, so Vite's own URL is not taken as the link. */
export const NO_STACK_LINK_LINE = 'no stack link: start failed';

/**
 * The ports (redotcom-01's shape; the default mode takes the split's server and dev ports, so the link has one shape). The
 * split's door is 5343, the first of the doors central accepts in devmode (SA-7b's ruling A2); the match processes take
 * ephemeral ports.
 */
export const LOCAL_STACK_PORTS = { server: 5340, dev: 5342, door: 5343 } as const;
/**
 * The doors central accepts in devmode (`packages/central/src/placement.ts` `DEV_DOOR_PORTS`; the page's `DEVMODE_DOOR`
 * likewise): a split door elsewhere starts cleanly but no game is ever placed there, so `--door-port` is held to them. A
 * copy, pinned equal to central's by `tools/test/localStack.test.ts`: importing `placement.ts` would load the match
 * server's room into this tool.
 */
export const SPLIT_DOOR_PORTS: readonly number[] = [5343, 5344, 5345, 5346, 5347, 5348, 5349];
/** The split's host's cap of games (`HOST_CAP`; LOCAL_STACK_SPLIT_ENV_ADAPTATION): the seven the old match-port range held. */
export const LOCAL_STACK_HOST_CAP = 7;
/** SA-7h (LOCAL_STACK_SPLIT_ENV_ADAPTATION): the split's host runs the test room's MP2 room as a standing room (`STANDING_MAPS`), for SA-18. */
export const LOCAL_STACK_STANDING_MAPS = 'MP2/classic';
/** How long the start waits for every process to answer, and how often it asks (chosen, LOCAL_STACK_ADAPTATION). */
export const LOCAL_STACK_READY_MS = 90_000;
export const LOCAL_STACK_POLL_MS = 500;

/** The door's env names the supervisor reads (SA-7c, `packages/host/src/door.ts` `doorEnv`). */
export const SPLIT_HOST_NAMES = { doorPort: 'DOOR_PORT', doorHost: 'DOOR_HOST', doorPublic: 'DOOR_PUBLIC_URL' } as const;
/** In `host add`'s arguments, where the public key `host keygen` printed goes. */
export const PUBLIC_KEY_SLOT = '<the public key host keygen printed>';
/** The split's host, as redotcom-01 named it. */
const SPLIT_HOST = { name: 'LOCAL', region: 'us-central', operator: 'local', address: '127.0.0.1/32' } as const;
/** SA-18 P1: the second host's name (`--hosts 2`), beside the first in central's `hosts.json`. */
const SPLIT_HOST_2 = 'LOCAL2';

const REDOTCOM = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface LocalArgs {
  split: boolean; serverPort: number; devPort: number; doorPort: number;
  /** The stack's own directory: the default mode's `data/`, the split's `split/`. */
  dataRoot: string;
  /** SA-18 P1 (`--hosts 2`, split only): a second host's supervisor, its door the next one. Absent: one host. */
  hosts?: 2;
  /** SA-18 P1 (`--caps`, split only): each host's claimed cap (`HOST_CAP`), one a host. Absent: `LOCAL_STACK_HOST_CAP` each. */
  caps?: number[];
  /** SA-18 P1 (`--control-url`, split only): the control URL every supervisor dials (a proxy's, on the loopback). */
  controlUrl?: string;
  /** SA-18 P1 (`--no-dev`, split only): no dev server (the Node-level acceptance cases need none). */
  noDev?: true;
  /**
   * FF-8 (`--ff`, split only; FF.R12, an adaptation): seed the FF lobby (`ff open`, before central starts). Absent: none is
   * seeded -- the code's seed default is empty.
   */
  ff?: true;
  /** `--respawn`, still accepted and changing nothing (OT.R71: CREATE GAME offers RESPAWN on every server). */
  respawn?: true;
}

const VALUED = new Set(['--port', '--dev-port', '--door-port', '--data', '--hosts', '--caps', '--control-url']);
/** SA-18 P1: a cap `--caps` takes, as the supervisor's `HOST_CAP` does (`HOST_CAP_MAX`). */
const CAP_MAX = 9_999;
/** SA-18 P1: a control URL `--control-url` takes: the loopback, a port, the control path. */
const CONTROL_URL = /^ws:\/\/127\.0\.0\.1:(\d{1,5})\/hosts\/control$/;

function portOf(value: string, flag: string): number | { error: string } {
  const n = Number(value);
  return /^\d+$/.test(value) && n >= 1 && n <= 65535 ? n : { error: `${flag} must be a port, 1-65535 (got ${value})` };
}

/** The command line, checked: each refusal names what to fix. */
export function parseLocalArgs(argv: readonly string[], root: string): LocalArgs | { error: string } {
  const a: LocalArgs = {
    split: false, serverPort: LOCAL_STACK_PORTS.server, devPort: LOCAL_STACK_PORTS.dev, doorPort: LOCAL_STACK_PORTS.door,
    dataRoot: join(root, '.local-stack'),
  };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]!;
    if (x === '--split') { a.split = true; continue; }
    if (x === '--no-dev') { a.noDev = true; continue; }
    if (x === '--respawn') { a.respawn = true; continue; }
    if (x === '--ff') { a.ff = true; continue; }
    if (!VALUED.has(x)) return { error: `${x}: not an option of local-stack (the header of tools/local-stack.ts names them)` };
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) return { error: `${x} needs a value` };
    i += 1;
    if (x === '--data') { a.dataRoot = resolve(v); continue; }
    if (x === '--hosts') {
      if (v !== '1' && v !== '2') return { error: `--hosts is 1 or 2 (got ${v})` };
      if (v === '2') a.hosts = 2;
      continue;
    }
    if (x === '--caps') {
      const caps = v.split(',').map((c) => (/^\d+$/.test(c) ? Number(c) : NaN));
      if (caps.some((c) => !Number.isSafeInteger(c) || c < 1 || c > CAP_MAX)) return { error: `--caps is one positive cap a host, up to ${CAP_MAX}, comma-separated (got ${v})` };
      a.caps = caps;
      continue;
    }
    if (x === '--control-url') {
      const m = CONTROL_URL.exec(v);
      if (!m || Number(m[1]) < 1 || Number(m[1]) > 65535) return { error: `--control-url is ws://127.0.0.1:<port>/hosts/control (got ${v})` };
      a.controlUrl = v;
      continue;
    }
    const p = portOf(v, x);
    if (typeof p !== 'number') return p;
    if (x === '--port') a.serverPort = p;
    else if (x === '--dev-port') a.devPort = p;
    else a.doorPort = p;
  }
  // SA-18 P1: the acceptance runs' flags are the split's
  for (const [flag, given] of [['--hosts', a.hosts !== undefined], ['--caps', a.caps !== undefined], ['--control-url', a.controlUrl !== undefined], ['--no-dev', a.noDev !== undefined], ['--ff', a.ff !== undefined]] as const) {
    if (given && !a.split) return { error: `${flag} is the split's: give it with --split` };
  }
  if (a.caps !== undefined && a.caps.length !== (a.hosts ?? 1)) return { error: `--caps names one cap a host (${a.hosts ?? 1} host${a.hosts === 2 ? 's' : ''}; got ${a.caps.length})` };
  const used = portsOf(a);
  if (new Set(used).size !== used.length) return { error: `the ports must all differ (${used.join(', ')})` };
  const range = `${SPLIT_DOOR_PORTS[0]}-${SPLIT_DOOR_PORTS[SPLIT_DOOR_PORTS.length - 1]}`;
  if (a.split && !SPLIT_DOOR_PORTS.includes(a.doorPort)) {
    return { error: `--door-port with --split must be a door central accepts in devmode, ${range} (got ${a.doorPort})` };
  }
  if (a.split && a.hosts === 2 && !SPLIT_DOOR_PORTS.includes(a.doorPort + 1)) {
    return { error: `the second host's door is the next port (${a.doorPort + 1}), and it must be a door central accepts in devmode, ${range}: give a lower --door-port` };
  }
  return a;
}

/** Every port the mode takes: the default mode's two; the split's server, door and dev (its match processes' are ephemeral). */
function portsOf(a: LocalArgs): number[] {
  if (!a.split) return [a.serverPort, a.devPort];
  return [a.serverPort, a.doorPort, ...(a.hosts === 2 ? [a.doorPort + 1] : []), ...(a.noDev ? [] : [a.devPort])];
}

export interface Ready { kind: 'health' | 'page'; url: string }
export interface StackProcess {
  name: string; command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; port: number;
  /** Processes of one wave start together; the next wave starts once they all answer. */
  wave: number; ready: Ready;
}
export interface SetupStep {
  name: string; command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv;
  /** SA-18 P1: the setup marker this step writes once it succeeded (a host's `host add`; review F4b). */
  marks?: string;
}
export interface StackPlan {
  mode: 'single' | 'split';
  /** The local page was started with registration explicitly closed. */
  registrationClosed: boolean;
  /** The server's data directory (the accounts), named in the ready text. */
  dataDir: string;
  dirs: string[]; ports: number[]; setup: SetupStep[]; processes: StackProcess[]; link: string;
  /** The split's setup marker, written once `host add` succeeded (review F4b); null in the default mode. */
  setupMarker: string | null;
}
export interface PlanContext { execPath: string; viteBin: string; root: string }

const health = (port: number): Ready => ({ kind: 'health', url: `http://${LOOPBACK_HOST}:${port}/health` });

/** A busy loopback port, named by the piece that takes it and the flag that moves it. */
export function portBusyLine(plan: StackPlan, port: number): string {
  const name = plan.processes.find((p) => p.port === port)?.name;
  // The split's ports are all named pieces (central's on --port, each host's door on --door-port, the second's beside the
  // first's; its match processes take ephemeral ports, no range to pass); the single stack's are the match server's and the
  // dev server's.
  const flag = name === 'the dev server' ? '--dev-port'
    : name === 'the match server' || name === 'central' ? '--port'
    : '--door-port';
  const who = name === undefined ? 'a' : `${name}'s`;
  return `${who} port ${port} on ${LOOPBACK_HOST} is in use: pass ${flag} <n>`;
}

/** Only the direct --no-dev harness names another server. */
export function stackLink(devPort: number, server?: string): string {
  return server
    ? frontEndUrl(`http://${LOOPBACK_HOST}:${devPort}`, `devmode&server=${server}`)
    : frontEndUrl(`http://localhost:${devPort}`, 'devmode');
}

const PUBLIC_CENTRAL_ARGS = ['--import', 'tsx', 'packages/central/src/publicMain.ts'];
const PUBLIC_HOST_ARGS = ['--import', 'tsx', 'packages/host/src/publicMain.ts'];
/** `--no-dev` runs a package's own `main.ts` instead. The public copy has none (`StackDeps.direct`). */
const directEntry = (role: 'central' | 'host'): string => ['packages', role, 'src', 'main.ts'].join('/');
const directArgs = (role: 'central' | 'host'): string[] => ['--import', 'tsx', directEntry(role)];

/** A direct run keeps its earlier data and registration markers. A public start has its own store and keys. */
function stackRoot(a: LocalArgs): string {
  return a.noDev ? a.dataRoot : join(a.dataRoot, 'public');
}

/** Resolve the existing prefix before first use. A dangling link is an error, not a missing directory. */
function physicalPath(path: string): string {
  const tail: string[] = [];
  while (!lstatSync(path, { throwIfNoEntry: false })) {
    const parent = dirname(path);
    if (parent === path) throw new Error('Missing filesystem root');
    tail.push(basename(path));
    path = parent;
  }
  return join(realpathSync.native(path), ...tail.reverse());
}

function containsPath(parent: string, child: string): boolean {
  // Native relative handles Windows case and returns an absolute path on a different volume.
  const rel = relative(parent, child);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

function overlap(a: string, b: string): boolean {
  return containsPath(a, b) || containsPath(b, a);
}

const DATA_FOLDER_ERROR = 'Choose a data folder outside the project with --data.';

function unreadableFolder(name: string): string {
  return `Cannot read ${JSON.stringify(name)}. Check folder permissions before starting the page.`;
}

function unresolvedLink(name: string): string {
  return `Cannot resolve the link ${JSON.stringify(name)}. Repair or remove it before starting the page.`;
}

/** Vite serves public files without its normal file checks. Look at directory entries only.
 * Never follow a link out of the folder or print its target, the system error or an absolute path. */
function publicLinkError(dir: string, data: string, read: StackDeps['readPublicDir']): string | undefined {
  let base: string;
  let linked = false;
  try {
    const entry = lstatSync(dir, { throwIfNoEntry: false });
    linked = !!entry?.isSymbolicLink();
    base = physicalPath(dir);
    if (overlap(data, base)) return DATA_FOLDER_ERROR;
    if (!entry) return;
  } catch {
    return linked ? unresolvedLink('public') : unreadableFolder('public');
  }
  const pending = [{ path: base, name: 'public' }];
  while (pending.length) {
    const parent = pending.pop()!;
    let entries: Dirent[];
    try {
      entries = read ? read(parent.path) : readdirSync(parent.path, { withFileTypes: true });
    } catch {
      return unreadableFolder(parent.name);
    }
    for (const entry of entries) {
      if (!entry.isSymbolicLink() && !entry.isDirectory()) continue;
      const path = join(parent.path, entry.name);
      const name = `${parent.name}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        let target: string;
        try { target = realpathSync.native(path); } catch { return unresolvedLink(name); }
        if (overlap(data, target)) return `The link ${JSON.stringify(name)} exposes the data folder. Remove the link before starting the page.`;
        if (!containsPath(base, target)) return `The link ${JSON.stringify(name)} leaves public/. Replace it with a local copy before starting the page.`;
      } else {
        pending.push({ path, name });
      }
    }
  }
}

/** Vite allows the workspace and serves public files separately. Check both spellings and
 * destinations before reading a setup marker or creating any part of the store. */
function pageDataError(root: string, a: LocalArgs, custom: boolean, read: StackDeps['readPublicDir']): string | undefined {
  try {
    const data = a.dataRoot;
    const physical = physicalPath(data);
    const publicDir = join(root, 'public');
    if (overlap(publicDir, data)) return DATA_FOLDER_ERROR;
    const served = [join(root, 'packages', 'viewer')];
    if (custom) served.push(dirname(root), root);
    for (const folder of served) {
      if (overlap(folder, data) || overlap(physicalPath(folder), physical)) return DATA_FOLDER_ERROR;
    }
    // The implicit .local-stack is the only exception inside the project. The page
    // denies that directory by name. Never follow a redirected store, key or marker.
    const store = stackRoot(a);
    const paths = custom ? [store] : [data, store];
    if (a.split) {
      const split = join(store, 'split');
      paths.push(split, join(split, 'central'), join(split, 'host'), join(split, 'node.key'), splitSetupMarker(store));
      if (a.hosts === 2) paths.push(join(split, 'host2'), join(split, 'node2.key'), splitSetupMarker(store, 2));
    } else {
      paths.push(join(store, 'data'));
    }
    if (paths.some(path => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())) return DATA_FOLDER_ERROR;
    return publicLinkError(publicDir, physical, read);
  } catch {
    return DATA_FOLDER_ERROR;
  }
}

// Node chooses among differently cased names on Windows before starting the child.
const localSettings = new Set([
  'HOST', 'PORT', 'ALLOWED_ORIGINS', 'TRUST_PROXY', 'TRUSTED_PROXIES', 'MP_DOMAIN', 'DATA_DIR',
  'S2U_SIGN_UP', 'NODE_ENV', 'RELEASE_NAME', 'SPLIT', 'SPLIT_DEV_DOORS', 'SPLIT_LOCAL_HOST',
  'CENTRAL_CONTROL_URL', 'NODE_KEY_FILE', 'HOST_REGION', 'HOST_CAP', 'HOST_DATA_DIR', 'STANDING_MAPS',
  'DOOR_PORT', 'DOOR_HOST', 'DOOR_PUBLIC_URL', 'DOOR_TRUSTED_PROXIES', 'VITE_S2U_LOCAL_PORT',
  'VITE_S2U_ACCOUNT_ORIGIN_ONLY', 'VIEWER_BASE', 'NODE_DEBUG', 'DEBUG',
]);

function childShell(a: LocalArgs, shell: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = { ...shell };
  for (const key of Object.keys(copy)) {
    const name = key.toUpperCase();
    if (['S2U_PAGE_SERVER_WORD', 'VITE_S2U_PAGE_SERVER_WORD', 'S2U_LOCAL_STACK_PORT', 'S2U_DEV_PROXY_PORT'].includes(name)
      || (!a.noDev && (localSettings.has(name) || name.startsWith('ACCOUNT_')))) delete copy[key];
  }
  return copy;
}

/** Keep the running pair's value out of the setup environment and all diagnostic text. */
function pagePair(a: LocalArgs, shell: NodeJS.ProcessEnv, ctx: PlanContext, setupEnv: NodeJS.ProcessEnv) {
  const word = randomBytes(32).toString('hex');
  // childShell removed every spelling. Only the serving Central is told: with nothing set it lets nobody sign up.
  // A closed setting wins over any conflicting alias, independent of the shell's key order.
  const registrationClosed = Object.keys(shell).some((key) => key.toUpperCase() === 'S2U_SIGN_UP' && shell[key] === 'closed');
  // Accept all three loopback spellings for the page origin. The listeners remain IPv4 only.
  const central = {
    ...setupEnv, TRUST_PROXY: '1', S2U_PAGE_SERVER_WORD: word,
    S2U_SIGN_UP: registrationClosed ? 'closed' : 'this-computer',
    ALLOWED_ORIGINS: ['localhost', LOOPBACK_HOST, '[::1]'].map((host) => `http://${host}:${a.devPort}`).join(','),
  };
  const page: StackProcess = {
    name: 'the dev server', command: ctx.execPath,
    args: ['--require', './packages/viewer/localPage.cjs', ctx.viteBin, '--config', 'packages/viewer/vite.config.ts', ...devServerArgs(a.devPort)],
    cwd: ctx.root, port: a.devPort, wave: 0,
    env: { ...childShell(a, shell), VITE_S2U_LOCAL_PORT: String(a.serverPort),
      S2U_LOCAL_STACK_PORT: String(a.serverPort), S2U_PAGE_SERVER_WORD: word },
    ready: { kind: 'page', url: `http://${LOOPBACK_HOST}:${a.devPort}/` },
  };
  return { page, central, registrationClosed };
}

/** Public command with embedded Match. */
export function singlePlan(a: LocalArgs, shell: NodeJS.ProcessEnv, ctx: PlanContext): StackPlan {
  const dataDir = join(stackRoot(a), 'data');
  const env = loopbackServerEnv(childShell(a, shell), { port: a.serverPort, devPort: a.devPort, dataDir });
  const { page, central, registrationClosed } = pagePair(a, shell, ctx, env);
  return {
    registrationClosed,
    mode: 'single', dataDir, dirs: [dataDir], ports: portsOf({ ...a, split: false }), setup: [], setupMarker: null,
    processes: [
      {
        name: 'the match server', command: ctx.execPath, args: [...PUBLIC_CENTRAL_ARGS], cwd: ctx.root,
        env: central, port: a.serverPort, wave: 0, ready: health(a.serverPort),
      },
      page,
    ],
    link: stackLink(a.devPort),
  };
}

/** The split's setup marker under a data root (review F4b); SA-18 P1: the second host's is `host2-added`. */
export function splitSetupMarker(dataRoot: string, host: 1 | 2 = 1): string {
  return join(dataRoot, 'split', host === 1 ? 'host-added' : 'host2-added');
}

/**
 * The split's one table (LOCAL_STACK_SPLIT_ENV_ADAPTATION; SA-7c's names). `setupDone`: the marker is there; SA-18 P1:
 * `setupDone2`, the second host's (`--hosts 2`).
 */
export function splitPlan(a: LocalArgs, shell: NodeJS.ProcessEnv, ctx: PlanContext & { setupDone: boolean; setupDone2?: boolean }): StackPlan {
  const root = stackRoot(a);
  const split = join(root, 'split');
  const centralDir = join(split, 'central');
  const hostDir = join(split, 'host');
  const keyFile = join(split, 'node.key');
  // SA-7c4: SPLIT=1 beside the loopback doors. SA-7e: no local host, and the shell's SOCOM_DISC never reaches central
  const centralEnv: NodeJS.ProcessEnv = { ...loopbackServerEnv(childShell(a, shell), { port: a.serverPort, devPort: a.devPort, dataDir: centralDir }), SPLIT: '1', SPLIT_DEV_DOORS: '1', SPLIT_LOCAL_HOST: '0' };
  for (const key of Object.keys(centralEnv)) if (key.toUpperCase() === 'SOCOM_DISC') delete centralEnv[key];
  const pair = a.noDev ? undefined : pagePair(a, shell, ctx, centralEnv);
  const centralArgs = a.noDev ? directArgs('central') : PUBLIC_CENTRAL_ARGS;
  const hostMain = a.noDev ? directArgs('host') : PUBLIC_HOST_ARGS;
  /** A host's supervisor (SA-18 P1: the second's its own key, door, data directory and cap; the standing room the first's alone). */
  const host = (n: 1 | 2): { env: NodeJS.ProcessEnv; dir: string; key: string; door: number } => {
    const dir = n === 1 ? hostDir : join(split, 'host2');
    const key = n === 1 ? keyFile : join(split, 'node2.key');
    const door = n === 1 ? a.doorPort : a.doorPort + 1;
    const env: NodeJS.ProcessEnv = {
      ...childShell(a, shell),
      CENTRAL_CONTROL_URL: a.controlUrl ?? `ws://${LOOPBACK_HOST}:${a.serverPort}/hosts/control`, NODE_KEY_FILE: key,
      HOST_REGION: SPLIT_HOST.region, HOST_CAP: String(a.caps?.[n - 1] ?? LOCAL_STACK_HOST_CAP),
      [SPLIT_HOST_NAMES.doorPort]: String(door), [SPLIT_HOST_NAMES.doorHost]: LOOPBACK_HOST,
      [SPLIT_HOST_NAMES.doorPublic]: `ws://${LOOPBACK_HOST}:${door}`,
      HOST_DATA_DIR: dir,                                // SA-8a: the supervisor's results outbox (results.outbox)
      STANDING_MAPS: n === 1 ? LOCAL_STACK_STANDING_MAPS : '',   // SA-7h: the test room's MP2 room on the first host (SA-18)
    };
    // review F4c: the shell's never reach the supervisor; no door trust here (nothing fronts the door); no release either
    // (SA-51: a released host refuses the local stack's ws:// control link)
    for (const name of ['PORT', 'HOST', 'TRUST_PROXY', 'DATA_DIR', 'ALLOWED_ORIGINS', 'DOOR_TRUSTED_PROXIES', 'RELEASE_NAME']) delete env[name];
    return { env, dir, key, door };
  };
  const hosts = a.hosts === 2 ? [host(1), host(2)] : [host(1)];
  /** A host's two setup steps: its key, then `host add` with it, the host's marker written once the add succeeded. */
  const setupOf = (n: 1 | 2): SetupStep[] => {
    const h = hosts[n - 1]!;
    const suffix = n === 1 ? '' : ' (the second host)';
    return [
      { name: `host keygen${suffix}`, command: ctx.execPath, args: [...hostMain, 'keygen'], cwd: ctx.root, env: { ...childShell(a, shell), NODE_KEY_FILE: h.key } },
      {
        name: `host add${suffix}`, command: ctx.execPath, cwd: ctx.root, env: centralEnv, marks: splitSetupMarker(root, n),
        args: [...centralArgs, 'host', 'add', n === 1 ? SPLIT_HOST.name : SPLIT_HOST_2, '--region', SPLIT_HOST.region, '--operator', SPLIT_HOST.operator, '--address', SPLIT_HOST.address, '--allow-private', '--key', PUBLIC_KEY_SLOT],
      },
    ];
  };
  /** FF-8 (an adaptation): `--ff` -- central's own `ff open` (FF-6) on the stack's data directory, at each start, after the hosts' setup. */
  const ffOpen: SetupStep[] = a.ff ? [{ name: 'ff open', command: ctx.execPath, args: [...centralArgs, 'ff', 'open', FF_LOBBY_NAME_DEFAULT_ADAPTATION], cwd: ctx.root, env: centralEnv }] : [];
  const setup: SetupStep[] = [...(ctx.setupDone ? [] : setupOf(1)), ...(a.hosts === 2 && !ctx.setupDone2 ? setupOf(2) : []), ...ffOpen];
  const supervisor = (n: 1 | 2): StackProcess => {
    const h = hosts[n - 1]!;
    return { name: n === 1 ? 'the host supervisor' : 'the second host supervisor', command: ctx.execPath, args: [...hostMain], cwd: ctx.root, env: h.env, port: h.door, wave: 1, ready: health(h.door) };
  };
  return {
    registrationClosed: pair?.registrationClosed ?? false,
    mode: 'split', dataDir: centralDir, dirs: [split, centralDir, ...hosts.map((h) => h.dir)], ports: portsOf({ ...a, split: true }), setup,
    setupMarker: splitSetupMarker(root),
    processes: [
      { name: 'central', command: ctx.execPath, args: [...centralArgs], cwd: ctx.root, env: pair?.central ?? centralEnv, port: a.serverPort, wave: 0, ready: health(a.serverPort) },
      ...(pair ? [pair.page] : []),
      ...hosts.map((_, i) => supervisor((i + 1) as 1 | 2)),
    ],
    link: stackLink(a.devPort, a.noDev ? `http://${LOOPBACK_HOST}:${a.serverPort}` : undefined),
  };
}

/** What the command prints once everything answers: where each process listens, the link once, the accounts, the stop. */
export function readyText(p: StackPlan): string {
  return [
    `The local stack is ready: ${p.processes.map((x) => `${x.name} on ${LOOPBACK_HOST}:${x.port}`).join(', ')} (the accounts are kept in ${p.dataDir}).`,
    'Open this link in two browser windows (windows, not tabs, so both play sound):',
    `  ${p.link}`,
    p.registrationClosed
      ? 'Registration is closed. Use a different existing profile in each window. The test room\'s online rooms are off. To create new profiles, unset S2U_SIGN_UP and restart the launcher. Remove every spelling of the setting, including lowercase names.'
      : 'One account per window. Sign in with a different profile in each window. If registration is open, you can create profiles at the login screen.',
    'Ctrl+C here stops what this command started.',
  ].join('\n');
}

export interface StackDeps {
  env: NodeJS.ProcessEnv; execPath: string; viteBin: string; root: string;
  /** The parent may print the complete spawn environment before the child even runs. */
  traceChildEnv?: boolean;
  spawn(command: string, args: readonly string[], options: SpawnOptions): ChildProcess;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  /** Whether nothing listens on 127.0.0.1:`port`. */
  portFree(port: number): Promise<boolean>;
  /** Missing maps and warnings from the local disc check. */
  discCheck(disc: string): { missing: string[] };
  mkdir(dir: string): void;
  exists(file: string): boolean;
  /** Tests can simulate a denied directory even when the runner can read every file. */
  readPublicDir?(dir: string): Dirent[];
  /** Writes the split's setup marker (review F4b). */
  mark(file: string): void;
  /** A split setup step run to its end: its exit code and what it printed. */
  runStep(step: SetupStep): Promise<{ code: number | null; stdout: string }>;
  log(line: string): void; error(line: string): void;
  /** What Central writes on its error stream in a public start, passed on as it comes. */
  childError(text: Buffer): void;
  now(): number; sleep(ms: number): Promise<void>;
  /** Registered before the first spawn: Ctrl+C (and SIGTERM) runs `stop`, the own-tree stop. */
  onInterrupt(stop: () => Promise<void>): void;
  /** Whether this copy has the servers `--no-dev` starts; not asked for when absent. */
  direct?: () => boolean;
  /** The tests' switch over `SPLIT_READY`. */
  splitReady?: boolean;
}

/** Whether `ready` answers now: `/health` 200 with `ok: true`, or the page 200. */
async function answers(ready: Ready, fetcher: StackDeps['fetch'], pollMs: number): Promise<boolean> {
  try {
    const res = await fetcher(ready.url, { signal: AbortSignal.timeout(Math.max(pollMs * 4, 2_000)) });
    if (!res.ok) { await res.body?.cancel(); return false; }
    if (ready.kind === 'page') { await res.body?.cancel(); return true; }
    return ((await res.json()) as { ok?: unknown }).ok === true;
  } catch {
    return false;
  }
}

/**
 * Waits until every target answers (null), or returns the one line that says why not: a target's failure (its process
 * exited, `failed()`), at once; else, past `limitMs`, the first target that has not answered.
 */
export async function waitReady(
  targets: readonly { name: string; ready: Ready; failed(): string | null }[], d: Pick<StackDeps, 'fetch' | 'now' | 'sleep'>,
  limitMs = LOCAL_STACK_READY_MS, pollMs = LOCAL_STACK_POLL_MS,
): Promise<string | null> {
  const deadline = d.now() + limitMs;
  const done = new Set<number>();
  const failure = (): string | null => { for (const t of targets) { const f = t.failed(); if (f !== null) return f; } return null; };
  for (;;) {
    const before = failure();
    if (before !== null) return before;
    for (const [i, t] of targets.entries()) if (!done.has(i) && await answers(t.ready, d.fetch, pollMs)) done.add(i);
    const after = failure();
    if (after !== null) return after;
    if (done.size === targets.length) return null;
    if (d.now() >= deadline) {
      const t = targets.find((_, i) => !done.has(i))!;
      return `${t.name} did not answer ${t.ready.url} within ${limitMs / 1000} s`;
    }
    await d.sleep(pollMs);
  }
}

export interface Started { name: string; child: ChildProcess; watch: MatchStartWatch | null }

/**
 * The own-tree stop: each child this command spawned and still running, by its own handle (`stopMatchServer`: its start
 * watch disarmed, killed, its exit waited for up to `waitMs`); a child that already exited is not killed. One still
 * running after the wait gets a second signal and a second wait (review F2: central's first SIGTERM on Unix is its drain,
 * its second stops it at once; PTT-1's `stopMatchServer` is unchanged). Answers the names stopped.
 */
export async function stopStack(started: readonly Started[], waitMs = 5_000): Promise<string[]> {
  const stopped: string[] = [];
  for (const s of started) {
    const running = (): boolean => s.child.exitCode === null && s.child.signalCode === null;
    if (running()) stopped.push(s.name);
    await stopMatchServer(s.child, s.watch, waitMs);
    if (!running()) continue;
    const exited = new Promise<void>((r) => { s.child.once('exit', () => r()); setTimeout(r, waitMs).unref(); });
    s.child.kill();
    await exited;
  }
  return stopped;
}

export interface Running {
  /** The own-tree stop (Ctrl+C's). */
  stop(): Promise<void>;
  /** Resolves with one line when a child stops by itself after the stack was ready. */
  ended: Promise<string>;
  /** SA-18 P1: the plan the stack runs (its processes by name, its ports, its data directory, its link). */
  plan: StackPlan;
  /**
   * SA-18 P1: one process killed by its own handle (its start watch disarmed, killed, its exit awaited: `stopStack`'s own
   * stop), not the stack's end -- `ended` does not fire for it. An unknown name throws.
   */
  kill(name: string): Promise<void>;
  /** SA-18 P1: a killed (or stopped) process spawned again from its plan entry, its readiness awaited; a failure throws its line. */
  restart(name: string): Promise<void>;
}

/** Setup creates the database before anyone registers. Only a row in the new store retires the notice.
 * Never open the old store, fetch account fields or run Central's migrations from the launcher. */
function hasLocalAccount(file: string): boolean {
  try {
    if (!lstatSync(file).isFile()) return false;
    for (const suffix of ['-wal', '-shm', '-journal']) {
      const entry = lstatSync(file + suffix, { throwIfNoEntry: false });
      if (entry && !entry.isFile()) return false;
    }
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return db.prepare('SELECT 1 FROM accounts LIMIT 1').get() !== undefined;
    } finally { db.close(); }
  } catch {
    // An unreadable or busy store leaves the advice in place. Central reports startup errors.
    return false;
  }
}

/**
 * The command: a usage error, no disc or no served maps (when the dev server runs) is exit 2; `--split` behind the
 * tests' seam (`splitReady: false`) its one line and exit 0; a port in use names the piece and its flag; a setup
 * step that fails is one line; a process that does not answer is that reason plus `NO_STACK_LINK_LINE`. Each of
 * those is exit 1, with every spawned child stopped and no stack link. Otherwise the ready text, once, and the
 * running stack.
 */
export async function runStack(argv: readonly string[], d: StackDeps): Promise<number | Running> {
  const a = parseLocalArgs(argv, d.root);
  if ('error' in a) { d.error(`local-stack: ${a.error}`); return 2; }
  if (a.split && !(d.splitReady ?? SPLIT_READY)) { d.log(SPLIT_NOOP_LINE); return 0; }
  if (a.noDev && d.direct?.() === false) { d.error(NO_DIRECT_LINE); return 2; }
  const dataError = a.noDev ? undefined : pageDataError(d.root, a, argv.includes('--data'), d.readPublicDir);
  if (dataError) { d.error(dataError); return 2; }
  if (!a.noDev && d.traceChildEnv) {
    d.error('Turn off NODE_DEBUG for child_process before starting the local page.');
    return 2;
  }
  const disc = d.env['SOCOM_DISC'];
  if (!disc) { d.error(NO_DISC_LINE); return 2; }
  const lacks = d.discCheck(disc).missing;
  if (lacks.length > 0) { d.error(`the local stack needs the disc: ${disc} lacks ${lacks.join(', ')}`); return 2; }
  if (!a.noDev && !d.exists(join(d.root, SERVED_MAPS_INDEX))) { d.error(NO_MAPS_LINE); return 2; }
  const ctx: PlanContext = { execPath: d.execPath, viteBin: d.viteBin, root: d.root };
  const root = stackRoot(a);
  const plan = a.split
    ? splitPlan(a, d.env, { ...ctx, setupDone: d.exists(splitSetupMarker(root)), setupDone2: a.hosts === 2 && d.exists(splitSetupMarker(root, 2)) })
    : singlePlan(a, d.env, ctx);
  for (const port of plan.ports) {
    if (await d.portFree(port)) continue;
    d.error(portBusyLine(plan, port));
    return 1;
  }
  const mode = a.split ? 'split' : 'data';
  if (!a.noDev && d.exists(join(a.dataRoot, mode))) {
    const file = join(plan.dataDir, 'services.sqlite');
    if (!d.exists(file) || !hasLocalAccount(file)) {
      const old = argv.includes('--data') ? `${mode}/ in your --data folder` : `.local-stack/${mode}/`;
      d.log(`Older local accounts may be in ${old}. Leave those files in place. This version uses public/${mode}/ for new local profiles and does not convert older accounts. See SETUP.md.`);
    }
  }
  const signUp = Object.keys(d.env).filter((key) => key.toUpperCase() === 'S2U_SIGN_UP').map((key) => d.env[key]);
  if (!a.noDev && !plan.registrationClosed && signUp.some((v) => v && v !== 'this-computer')) {
    d.log('S2U_SIGN_UP is ignored: only exactly closed, without a space, closes registration here. New profiles can be made on this computer.');
  }
  for (const dir of plan.dirs) d.mkdir(dir);
  // SA-18 P1: each keygen's printed key goes to the next host add (a host's two steps in order); each host's marker is
  // written once its own add succeeded (review F4b)
  let key: string | null = null;
  for (const step of plan.setup) {                                     // the split's, before central starts
    const args = step.args.map((x) => (x === PUBLIC_KEY_SLOT && key !== null ? key : x));
    if (args.includes(PUBLIC_KEY_SLOT)) { d.error(`${step.name}: host keygen printed no public key`); return 1; }
    const r = await d.runStep({ ...step, args });
    if (r.code !== 0) { d.error(`${step.name} failed (exit code ${String(r.code)})`); return 1; }
    if (step.args.includes('keygen')) key = /s2u-node-pub\.\S+/.exec(r.stdout)?.[0] ?? null;
    else key = null;
    if (step.marks !== undefined) d.mark(step.marks);
  }

  const started: Started[] = [];
  let stopping = false;
  // Review F1: one stop, in flight once; the start awaits it before it returns, so no child outlives the process.
  let inFlight: Promise<void> | null = null;
  const stop = (): Promise<void> => (inFlight ??= (async (): Promise<void> => { stopping = true; await stopStack(started); })());
  // Exit 2 is any refusal at Central's start. Its own line says whether the store in the data folder is the reason.
  let centralSaid = '';
  let centralHeard: Promise<void> = Promise.resolve();
  const storeRefused = (): boolean => /"msg":"the service store did not open".*"error":"corrupt: /.test(centralSaid);
  /** After a child has started: the reason, then a last line so Vite's own URL is not the stack link. */
  const failAfterStart = async (line: string, dataHint = false): Promise<number> => {
    await stop();
    d.error(line);
    if (dataHint) d.error(`Central refused "${plan.dataDir}". Keep it and start with an empty data folder by passing --data with a new path. DATA_DIR is not read here.`);
    d.error(NO_STACK_LINK_LINE);
    return 1;
  };
  d.onInterrupt(stop);
  // Review F4a: a failure of any process started so far -- an earlier wave's included -- fails the wait, its own line first.
  const failures = new Map<string, string>();
  const anyFailure = (): string | null => {
    for (const f of failures.values()) return f;
    return stopping ? '' : null;
  };
  /** One process of the plan spawned, its start watched (a failure kept under its name), its handle kept. */
  const spawnOne = (p: StackProcess): Started => {
    const heard = !a.noDev && p.port === a.serverPort;
    const child = d.spawn(p.command, p.args, { cwd: p.cwd, env: p.env, stdio: ['ignore', 'inherit', heard ? 'pipe' : 'inherit'] });
    if (heard) {
      centralSaid = '';
      child.stderr?.on('data', (b: Buffer) => { centralSaid = (centralSaid + String(b)).slice(-16_384); d.childError(b); });
      centralHeard = new Promise((r) => { child.stderr?.once('close', () => r()); });
    }
    const watch = watchChildStart(child, { what: p.name, until: 'the local stack' }, (line) => { if (!failures.has(p.name)) failures.set(p.name, line); });
    const s: Started = { name: p.name, child, watch };
    started.push(s);
    return s;
  };
  let central: Started | undefined;                                    // kept over the waves: it may stop while the Host is waited for
  for (const wave of [...new Set(plan.processes.map((p) => p.wave))].sort((x, y) => x - y)) {
    if (stopping) { await stop(); return 0; }                          // Ctrl+C between waves: nothing more spawned
    const targets: { name: string; ready: Ready; failed(): string | null }[] = [];
    for (const p of plan.processes.filter((x) => x.wave === wave)) {
      const startedProcess = spawnOne(p);
      if (p.port === a.serverPort) central = startedProcess;
      targets.push({ name: p.name, ready: p.ready, failed: anyFailure });
    }
    const line = await waitReady(targets, d);
    if (stopping) { await stop(); return 0; }                          // Ctrl+C during the start: awaited (review F1)
    if (line !== null) {
      const itself = central !== undefined && failures.get(central.name) === line;
      if (itself) await Promise.race([centralHeard, d.sleep(1_000)]);   // its last words may come after its exit
      const dataHint = itself && central?.child.exitCode === 2 && storeRefused();
      return failAfterStart(line, dataHint);
    }
  }
  // Review F4a: `ready()`'s answer read -- a watch that already failed (an exit after the last poll) fails the start.
  const unready = started.find((s) => s.watch !== null && !s.watch.ready());
  if (unready !== undefined) {
    if (stopping) { await stop(); return 0; }
    return failAfterStart(anyFailure() || `${unready.name} stopped before the local stack was ready`);
  }
  let end: (line: string) => void = () => {};
  const ended = new Promise<string>((r) => { end = r; });
  /** SA-18 P1: the children killed on purpose (`kill`): their exits are not the stack's end. */
  const asked = new Set<Started>();
  const watchEnd = (s: Started): void => {
    s.child.once('exit', (code: number | null, signal: NodeJS.Signals | null) => {
      if (!stopping && !asked.has(s)) end(`${s.name} stopped (${code !== null ? `exit code ${code}` : `signal ${String(signal)}`}): the local stack is stopping`);
    });
  };
  for (const s of started) watchEnd(s);
  /** The latest process of that name (a restart's), or a throw naming the names there are. */
  const latest = (name: string): Started => {
    const s = [...started].reverse().find((x) => x.name === name);
    if (!s) throw new Error(`no such process in the local stack: ${name} (${plan.processes.map((p) => p.name).join(', ')})`);
    return s;
  };
  const kill = async (name: string): Promise<void> => {
    const s = latest(name);
    asked.add(s);
    await stopStack([s]);
  };
  const restart = async (name: string): Promise<void> => {
    const p = plan.processes.find((x) => x.name === name);
    if (!p) throw new Error(`no such process in the local stack: ${name}`);
    const running = latest(name);
    if (running.child.exitCode === null && running.child.signalCode === null) await kill(name);
    failures.delete(name);
    const s = spawnOne(p);
    watchEnd(s);
    const line = await waitReady([{ name: p.name, ready: p.ready, failed: () => failures.get(p.name) ?? null }], d);
    if (line !== null) throw new Error(line);
  };
  d.log(readyText(plan));
  return { stop, ended, plan, kill, restart };
}

/** Whether nothing listens on 127.0.0.1:`port`: a listen there succeeds and is closed at once. */
export function portFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const probe = createServer();
    probe.once('error', () => done(false));
    probe.listen(port, LOOPBACK_HOST, () => probe.close(() => done(true)));
  });
}

/** A split setup step run to its end, its output shown and kept (a public key only: `host keygen` writes the private half to its file). */
function runStep(step: SetupStep): Promise<{ code: number | null; stdout: string }> {
  return new Promise((done) => {
    const child = spawn(step.command, step.args, { cwd: step.cwd, env: step.env, stdio: ['ignore', 'pipe', 'inherit'] });
    let stdout = '';
    child.stdout?.on('data', (b: Buffer) => { stdout += String(b); process.stdout.write(b); });
    child.once('error', () => done({ code: null, stdout }));
    child.once('close', (code) => done({ code, stdout }));
  });
}

/** The real deps (SA-18 P1: exported for the acceptance cases, which start the stack in process). */
export function realDeps(): StackDeps {
  return {
    env: process.env, execPath: process.execPath, root: REDOTCOM,
    traceChildEnv: debuglog('child_process').enabled,
    viteBin: join(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin', 'vite.js'),
    spawn: (command, args, options) => spawn(command, args, options),
    fetch: (url, init) => fetch(url, init),
    portFree,
    discCheck: (disc) => checkDisc(disc, null),
    direct: () => existsSync(join(REDOTCOM, directEntry('central'))) && existsSync(join(REDOTCOM, directEntry('host'))),
    mkdir: (dir) => { mkdirSync(dir, { recursive: true }); },
    exists: (file) => existsSync(file),
    mark: (file) => { writeFileSync(file, `host add ${SPLIT_HOST.name} succeeded ${new Date().toISOString()}\n`); },
    runStep,
    log: (line) => console.log(line),
    error: (line) => console.error(line),
    childError: (text) => { process.stderr.write(text); },
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    onInterrupt: (stop) => {
      // The same in-flight stop as the start awaits (review F1): the exit comes once every child is stopped.
      const once = (): void => { void stop().then(() => process.exit(0)); };
      process.once('SIGINT', once);
      process.once('SIGTERM', once);
    },
  };
}

async function main(): Promise<void> {
  const r = await runStack(process.argv.slice(2), realDeps());
  if (typeof r === 'number') process.exit(r);
  const line = await r.ended;
  console.error(line);
  await r.stop();
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e: unknown) => { console.error(`local-stack: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
}
