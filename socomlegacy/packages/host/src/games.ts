import { fork, type ChildProcess, type ForkOptions } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PIPE_VERSION, parseUp, type DownMessage, type UpMessage } from '../../match/src/pipe';
import { PLUGIN_OPT_IN, PLUGIN_TIER } from '../../match/src/creator/plugin/limits';
import { GAME_CLOSE_FATAL_PATTERN } from './link';
import { type HostTier } from './community';
import { HOST_REPLAYS_DIR } from './replays';

/**
 * SA-7c2 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R6, SA.R13; the seat's answers 3, 5 and 7 of
 * 2026-10-18): the supervisor's match processes -- one `fork`ed child per placed game (`packages/match/src/main.ts`), its
 * IPC channel the pipe (`packages/match/src/pipe.ts`'s parser and types, imported: one source), its environment
 * restricted, its door's URL, and how its exit is told to central. A child never outlives its supervisor: its channel
 * gone, it closes its game and exits (the match process's ruling 9). Every kill is by the child's own handle. **Product
 * track, an adaptation.**
 */

/** The doors' zone (H250, SA.R22 (3)): a host's door is `wss://<its name, lower case>.<zone>/g/<id>`. As central's `DOOR_ZONE`. */
export const PLAY_ZONE = 'play.socom2legacy.com';

/**
 * SA-12c P1: set to `true` by the image's esbuild (`--define:__S2U_BUILT__=true`, `deploy/host/Dockerfile`), never by an
 * environment variable: a supervisor runs its built entries exactly when it is itself a build. Undeclared in development.
 */
declare const __S2U_BUILT__: boolean | undefined;

/** SA-12c P1: whether this supervisor is the image's bundle (its forked entries the bundles beside it). */
export const BUILT: boolean = typeof __S2U_BUILT__ !== 'undefined' && __S2U_BUILT__ === true;

/**
 * SA-12c P3, an adaptation: the heap each forked process may grow to (`--max-old-space-size`, MB). SA-0 measured a game's
 * heap at 165-285 MB (MP7..MP2, 16 players and 8 watchers for 10 minutes; `agent-mail/evidence/sa0-*`), the whole process
 * before the split with central's services inside it -- an upper bound; 512 is about 1.8 times its peak. Past it V8
 * aborts the process: its exit is `crashed` to central (`closeReasonOfExit`), the game ends, its finished rounds' results
 * already in the outbox. It bounds the heap only (the map's typed arrays are outside it): the container's `mem_limit`
 * (`HOST_MEM_LIMIT`, `main.ts` `memoryRefusal`) bounds the rest. To be re-measured on a match process alone (SA-12c P4).
 */
export const HOST_CHILD_HEAP_MB_ADAPTATION = 512;
const HEAP_FLAG = `--max-old-space-size=${HOST_CHILD_HEAP_MB_ADAPTATION}`;

/**
 * SA-12c P3, an adaptation: the OOM score each forked process is given (`/proc/<pid>/oom_score_adj`, -1000..1000, 0 the
 * default): under the container's memory limit the kernel kills a game first -- one game lost -- never the supervisor,
 * whose death ends every game on the host. Raising a process's own score needs no capability (the image drops them all).
 */
export const CHILD_OOM_SCORE_ADJ_ADAPTATION = 500;

/**
 * SA-12c P3: raises a forked child's OOM score (Linux only); false when there is none to raise or the write is refused.
 * The release review's L6: a refused write is told to `refused` (the supervisor's noter logs the first), so "OOM-first"
 * is known not to hold rather than assumed.
 */
export function raiseOomScore(pid: number | undefined, o: { platform: string; write: (path: string, text: string) => void; refused?: (err: unknown) => void }): boolean {
  if (o.platform !== 'linux' || pid === undefined) return false;
  try {
    o.write(`/proc/${pid}/oom_score_adj`, String(CHILD_OOM_SCORE_ADJ_ADAPTATION));
    return true;
  } catch (err) {
    o.refused?.(err);
    return false;                                                         // a kernel or a sandbox that refuses: the default score
  }
}

/** A log line, as the supervisor's (`main.ts`): one JSON object a line on stdout, its time first. */
type LogLine = (line: Record<string, unknown>) => void;
const LOG_HERE: LogLine = (entry) => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));

/**
 * The release review's L6: a refused raise of a game's OOM score (`how`: the child's own file, or inherited from the
 * supervisor's) logged the first time only -- every later fork is refused alike; its error's code, no path.
 */
export function oomRefusalNoter(log: LogLine): (err: unknown, how: string) => void {
  let logged = false;
  return (err, how) => {
    if (logged) return;
    logged = true;
    log({
      level: 'warn', msg: 'a match process\'s OOM score could not be raised: the kernel may kill the supervisor before a game (logged once)',
      how, code: (err as NodeJS.ErrnoException | null)?.code ?? null,
    });
  };
}
const noteOomRefusedHere = oomRefusalNoter(LOG_HERE);

/**
 * SA-39 KEY-UID (the release review's H5): the supervisor's ids in the image, `s2uhost` (`deploy/host/Dockerfile`; the
 * operators' service user, `deploy/host/README.md` §1): the node key's file (mode 0600) and the data directory are its.
 */
export const HOST_UID = 10001;
export const HOST_GID = 10001;

/**
 * SA-39: the match processes' ids, `s2umatch` (the Dockerfile's second user). A match process parses untrusted WebSocket
 * input, so it runs as a uid that can read neither the node key nor the results outbox: it passes through the data
 * directory to the two directories it writes in (`shareDataDir`), and reads the disc.
 */
export const MATCH_UID = 10002;
export const MATCH_GID = 10002;

/** SA-39: a separated supervisor's umask, and so its children's: no file of theirs is the world's; group-writable, so it sweeps their replays. */
const SEPARATED_UMASK = 0o007;

/** SA-39: the POSIX calls a separation makes (`process`'s on Linux; a test's own). */
export interface IdentityCalls {
  getuid(): number;
  setgroups(groups: number[]): void;
  setgid(id: number): void;
  seteuid(id: number): void;
  umask(mask: number): number;
}

/** SA-39: a supervisor separated from its match processes -- the ids a fork carries, and uid 0 taken back around one. */
export interface Separation {
  readonly uid: number;
  readonly gid: number;
  /** Runs `f` with the effective uid 0 -- the right to fork as another uid -- then drops back to `HOST_UID`, a throw too. */
  privileged<T>(f: () => T): T;
  /**
   * Runs `f` with the match processes' effective uid -- the right to signal one: the kernel asks for the target's own uid
   * or the KILL capability, which the image does not have, so uid 0 alone is refused -- then drops back to `HOST_UID`, a
   * throw too. The switch is the whole process's: `f` is synchronous, and nothing but the signal.
   */
  asMatch<T>(f: () => T): T;
}

/**
 * SA-39 KEY-UID: the supervisor's identity, set at its start before it reads or writes a file. Docker gives a container
 * started as any user but root no capability at all (its effective and permitted sets empty), so a supervisor started as
 * `s2uhost` could never fork as another uid: the image starts as root, compose leaves it SETUID and SETGID alone
 * (`cap_add`), and here, on Linux as root, it takes the match group beside its own (to read and sweep the replays they
 * write), its gid `HOST_GID`, umask 007, then the effective uid `HOST_UID`. From there the key's read, the outbox and every
 * file are `s2uhost`'s, its effective capabilities are gone, and they stay in its permitted set (its real uid is 0) for a
 * fork alone (`privileged`). A child forked with `uid` `MATCH_UID` sets its three uids to it, and the kernel clears every
 * capability it had. Anywhere else -- Windows, macOS, a Linux user that is not root (a development host), or (the
 * review's F5) a root start with no `RELEASE_NAME` (a development container, a sudo run) -- nothing changes and null: a
 * fork carries no uid, as before.
 */
export function separateIdentity(o: { platform: string; calls: IdentityCalls; release: string; built?: boolean; tier?: HostTier }): Separation | null {
  // CHT-1: a community host is one uid. No setgroups, setgid or seteuid, even when the process is root (the refusal
  // is separationRefusal's). Trusted hosts below are unchanged.
  if (o.tier === 'community') return null;
  // the review's F5: a release too, or the image's own bundle (`BUILT`: an image built with no RELEASE_NAME is still the
  // image), so a root development container or a sudo run of the sources is unchanged
  if (o.platform !== 'linux' || (o.release === '' && o.built !== true) || o.calls.getuid() !== 0) return null;
  const c = o.calls;
  c.setgroups([MATCH_GID]);
  c.setgid(HOST_GID);
  c.umask(SEPARATED_UMASK);
  c.seteuid(HOST_UID);
  return {
    uid: MATCH_UID, gid: MATCH_GID,
    privileged: (f) => {
      c.seteuid(0);
      try { return f(); } finally { c.seteuid(HOST_UID); }
    },
    asMatch: (f) => {
      c.seteuid(0);
      try {
        c.seteuid(MATCH_UID);
        return f();
      } finally {
        c.seteuid(0);                                                   // the real uid: only from it may the host's be taken
        c.seteuid(HOST_UID);
      }
    },
  };
}

/** SA-39: this supervisor's separation (`main.ts` holds it at its start); null before, and in a test that forks. */
let held: Separation | null = null;

/** SA-39: holds the supervisor's separation for every fork after (`main.ts`, once). */
export function holdSeparation(s: Separation | null): void { held = s; }

/** SA-39's narrow re-check, medium 1: the held separation (the door's replays are its match user's files). */
export function heldSeparation(): Separation | null { return held; }

/**
 * SA-39: why a supervisor will not start -- a released host (`RELEASE_NAME` set, the image) on Linux that could not
 * separate (not started as root: a `user:` or `--user` given it) would run its games as its own uid, beside the key -- or
 * null. Fails closed; a development host (no release) and Windows start as before.
 */
export function separationRefusal(o: { platform: string; separated: boolean; release: string; built?: boolean; tier?: HostTier; uid?: number }): string | null {
  // CHT-1: one fixed non-root uid. Root is refused (it must not drop or stay root by accident). A separation already
  // taken is refused too: this mode never switches to s2uhost (10001) or s2umatch (10002). A non-root start passes,
  // released or not. Trusted hosts keep the refusal below.
  if (o.tier === 'community') {
    if (o.uid === 0) return `a community host runs as one fixed non-root user and does not start as root`;
    if (o.separated) return `a community host does not switch uids (not s2uhost ${HOST_UID}, not s2umatch ${MATCH_UID})`;
    return null;
  }
  if (o.platform !== 'linux' || o.separated || (o.release === '' && o.built !== true)) return null;   // F5: the image's bundle too
  return `a released host must start as root to run its games apart (the image does: no USER, compose's cap_add SETUID and SETGID); `
    + `it drops itself to s2uhost (uid ${HOST_UID}) and forks each game as s2umatch (uid ${MATCH_UID}) -- remove the user setting`;
}

/** SA-39: the calls `shareDataDir` makes (`node:fs`'s; a test's own). */
export interface ShareFs {
  mkdir(path: string): void;
  chown(path: string, uid: number, gid: number): void;
  chmod(path: string, mode: number): void;
}

/**
 * SA-39: the data directory, as a separated supervisor leaves it at its start (the image makes it so; this mends a volume
 * made before): the directory 0710 with the match group, which passes through it and lists or opens nothing (the outbox,
 * its lock, the results set aside are `s2uhost`'s); its `replays/` (`HOST_REPLAYS_DIR`, each game's `REPLAYS_DIR`) 2770
 * with the match group -- the set-group-id bit keeps every room's directory the group's, so
 * the supervisor reads, serves and sweeps them. The owner changes a group of its own without a capability (the uid -1,
 * unchanged); a directory that is not `s2uhost`'s throws, and the supervisor refuses to start on it. Its `notes/`
 * (`HOST_NOTES_DIR`) is made the same way.
 */
export function shareDataDir(dir: string, fs: ShareFs): void {
  const replays = posix.join(dir, HOST_REPLAYS_DIR);
  fs.mkdir(replays);
  fs.chown(dir, -1, MATCH_GID);
  fs.chmod(dir, 0o710);
  fs.chown(replays, -1, MATCH_GID);
  fs.chmod(replays, 0o2770);
  const notes = posix.join(dir, HOST_NOTES_DIR);
  fs.mkdir(notes);
  fs.chown(notes, -1, MATCH_GID);
  fs.chmod(notes, 0o2770);
}

/** The data directory's second folder (`shareDataDir`). */
export const HOST_NOTES_DIR = 'notes';

/** SA-39: the supervisor's own OOM score (`/proc/self/oom_score_adj`), read and written; a test's own. */
export interface OwnOomScore { read(): string; write(text: string): void }
const OWN_OOM_HERE: OwnOomScore = {
  read: () => readFileSync('/proc/self/oom_score_adj', 'utf8'),
  write: (text) => writeFileSync('/proc/self/oom_score_adj', text),
};

/**
 * SA-39 (SA-12c P3's score for a separated child): a child's score is inherited at the fork, so the supervisor's own is
 * raised to `CHILD_OOM_SCORE_ADJ_ADAPTATION` for the fork alone and put back (a process may lower its score back to where
 * it was) -- after the fork the child's `/proc/<pid>` is its own uid's, which `s2uhost` cannot write. A refused raise: the
 * fork at the default score, as `raiseOomScore`'s.
 */
export function forkWithInheritedOomScore<T>(f: () => T, own: OwnOomScore, refused?: (err: unknown) => void): T {
  let before: string | null;
  try {
    before = own.read().trim();
    own.write(String(CHILD_OOM_SCORE_ADJ_ADAPTATION));
  } catch (err) {
    before = null;                                                       // a kernel or a sandbox that refuses: the default score
    refused?.(err);                                                      // the release review's L6: told, not ignored
  }
  try {
    return f();
  } finally {
    if (before !== null) try { own.write(before); } catch { /* raised and not lowered: the supervisor as likely a kill as a game */ }
  }
}

/** SA-12c P1: the image's built entries, each its own bundle beside the supervisor's (`/app/host.mjs`). */
export const BUILT_ENTRY_FILES = { match: 'match.mjs', forge: 'forge.mjs', standing: 'standing.mjs', navigation: 'navigation.mjs' } as const;

/**
 * SA-12c P1: what the supervisor forks -- a game's, a forge lobby's and a standing room's entry; LATER 389: the bot
 * navigation builder's, once a release (`navigation.ts`) -- and how.
 */
export interface ForkEntries {
  readonly match: string;
  readonly forge: string;
  readonly standing: string;
  readonly navigation: string;
  readonly execArgv: readonly string[];
  /** A built entry not found beside the bundle (the supervisor refuses to start: `entriesRefusal`); none in development. */
  readonly missing: readonly string[];
}

/**
 * SA-12c P1: the entries a supervisor at `selfUrl` forks. Built (the image): the three bundles beside its own, run by
 * node itself -- no toolchain in the image. Development: the match package's TypeScript sources through tsx, as before.
 * PSYNC-3: `match`, a game's entry among those sources, by its path from here: the host's edition names it (`edition.ts`) and
 * nothing here does. A build forks the match process it was built with.
 */
export function forkEntries(o: { built: boolean; selfUrl: string; exists: (path: string) => boolean; match: string }): ForkEntries {
  if (o.built) {
    const at = (file: string): string => fileURLToPath(new URL(`./${file}`, o.selfUrl));
    const e = {
      match: at(BUILT_ENTRY_FILES.match), forge: at(BUILT_ENTRY_FILES.forge), standing: at(BUILT_ENTRY_FILES.standing),
      navigation: at(BUILT_ENTRY_FILES.navigation),
    };
    // SA-12c P2: the bundles' source maps beside them, so a crash's stack names the source
    return { ...e, execArgv: ['--enable-source-maps', HEAP_FLAG], missing: [e.match, e.forge, e.standing, e.navigation].filter((path) => !o.exists(path)) };
  }
  const src = (path: string): string => fileURLToPath(new URL(path, o.selfUrl));
  return {
    match: src(o.match), forge: src('../../match/src/forgeProcess.ts'), standing: src('../../match/src/standing.ts'),
    navigation: src('../../match/src/navigationProcess.ts'), execArgv: ['--import', 'tsx', HEAP_FLAG], missing: [],
  };
}

/** SA-12c P1: why a supervisor cannot fork its games (a built entry missing, named), or null. */
export function entriesRefusal(e: ForkEntries): string | null {
  return e.missing.length === 0 ? null : `the image's built match entries are missing: ${e.missing.join(', ')} (the image is incomplete: rebuild it)`;
}

/** SA-12c P1: this supervisor's entries, with the match process its edition names (PSYNC-3, `forkEntries`). */
export const entriesFor = (match: string): ForkEntries => forkEntries({ built: BUILT, selfUrl: import.meta.url, exists: existsSync, match });

/** Those that are alike in every edition: all but a game's own, which is not named here and so not offered. */
export const ENTRIES: Omit<ForkEntries, 'match' | 'missing'> = entriesFor('.');

/** How each is run (SA-12c: node itself in the image; through tsx in development). */
export const MATCH_EXEC_ARGV: readonly string[] = ENTRIES.execArgv;

/** What the supervisor sees of a match process. */
export interface MatchChild {
  readonly pid: number | undefined;
  /** A message down the pipe (dropped once the channel is gone). */
  send(m: DownMessage): void;
  /** Each message up the pipe, parsed (`parseUp`): null for one that does not read. */
  onMessage(handler: (m: UpMessage | null) => void): void;
  /** Its exit, once (a fork that never started too: `code` null, `signal` 'ENOSPAWN'). */
  onExit(handler: (code: number | null, signal: string | null) => void): void;
  /** Kills it by its own handle (SIGTERM unless `signal`; the stop's last resort is SIGKILL: a ready process traps SIGTERM). */
  kill(signal?: NodeJS.Signals): void;
  /**
   * LATER 537's review F1: the handler once its stdout and stderr have both ended (at once if they have) -- after its exit,
   * often: Node's 'exit' can come before the streams drain, and V8 writes its heap abort's line just before abort(). Every
   * line they carried has gone to `onLine` by then. Absent: a child with no streams to wait for (a test's).
   */
  onStreamsEnd?(handler: () => void): void;
  readonly exited: boolean;
}

/**
 * The host's variables a match process never sees: its node key, central's URL, the door's settings, and (SA-12b) the
 * tunnel's token -- compose gives it to cloudflared alone, and an operator's environment that hands it to the supervisor
 * still never passes it on. SA-39 (the whole-lane review's widening of H5): the supervisor's own settings too -- every
 * `HOST_` name (`HOST_DATA_DIR`, the outbox's directory, among them; `HOST` itself is the child's, set below), `OUTBOX`,
 * and `METRICS_TOKEN`, the door's scrape secret: a game's `/metrics` then answers its loopback alone (`metricsAllowed`).
 */
const HOST_ONLY = (name: string): boolean =>
  name === 'NODE_KEY_FILE' || name === 'NODE_KEY_PATH' || name === 'CENTRAL_CONTROL_URL' || name === 'TUNNEL_TOKEN'
  || name.toUpperCase() === 'S2U_PAGE_SERVER_WORD'
  || name === 'DRAIN_MAX_MS'
  || name === 'TUNNEL_TOKEN_PATH' || name === 'TUNNEL_HOSTNAME_PATH' || name === 'DATA_DIR' || name === 'OUTBOX_DIR'
  || name === 'METRICS_TOKEN' || name === 'OUTBOX'
  || name.startsWith('DOOR_') || name.startsWith('HOST_');

/**
 * A match process's environment: the host's, its own secrets and door settings removed, then `HOST=127.0.0.1`, `PORT=0`
 * (an ephemeral port, told in `ready`), `TRUST_PROXY=1` (the door's one `X-Forwarded-For`, trusted from the loopback
 * only), `ALLOWED_ORIGINS` central's (the welcome's) and `SOCOM_DISC` the supervisor's disc; SA-9: `REPLAYS_DIR` the
 * supervisor's replays' directory (`<HOST_DATA_DIR>/replays`, `replays.ts`) when it keeps one -- the directory it sweeps and
 * serves -- whatever the host's environment says. The rest passes through (`RELEASE_NAME`, `GIT_COMMIT`, `PATH`, ...; and
 * the host's own `REPLAYS_DIR` when the supervisor keeps none, a development host's). LATER 389: `S2U_BOT_NAV_DIR` this
 * release's bot navigation directory (`navigation.ts`, `<HOST_DATA_DIR>/nav/<release>`) when the supervisor keeps one,
 * whatever the host's environment says -- the graph `RoomBots.for` reads at the game's start.
 */
export function childEnv(base: Readonly<Record<string, string | undefined>>, o: { disc: string; origins: readonly string[]; replaysDir?: string | undefined; navDir?: string | undefined; tier?: HostTier | undefined }): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !HOST_ONLY(k)) env[k] = v;
  env['HOST'] = '127.0.0.1';
  env['PORT'] = '0';
  env['TRUST_PROXY'] = '1';
  env['ALLOWED_ORIGINS'] = o.origins.join(',');
  env['SOCOM_DISC'] = o.disc;
  if (o.replaysDir !== undefined) env['REPLAYS_DIR'] = o.replaysDir;
  if (o.navDir !== undefined) env['S2U_BOT_NAV_DIR'] = o.navDir;
  // The plugin flag is not a secret, and it is not a HOST_ name, so the copy above would keep it. A trusted child
  // never receives it. A community child receives it only when the operator set it to 1, and is told its tier
  // because HOST_TIER itself stays on the supervisor.
  delete env[PLUGIN_OPT_IN];
  delete env[PLUGIN_TIER];
  if (o.tier === 'community') {
    env[PLUGIN_TIER] = 'community';
    if (base[PLUGIN_OPT_IN] === '1') env[PLUGIN_OPT_IN] = '1';
  }
  return env;
}

/**
 * The doors' base (SA.R22 (3)): `DOOR_PUBLIC_URL`'s, its trailing slashes dropped; SA-9's inventory names it. SA-27
 * DOOR-CONFIG (the mid-lane review's 2.6): no fallback to the welcome's name under the zone -- a name that is not the DNS
 * label the host is served at answered a dead door -- so with none it throws, naming the variable; the supervisor refuses
 * to start without one (`main.ts`, `startSupervisor`), so a running host never reaches the throw. `_hostName` is kept for
 * the callers' shape.
 */
export function doorBase(publicBase: string | undefined, _hostName: string): string {
  if (publicBase === undefined || publicBase === '') {
    throw new Error(`DOOR_PUBLIC_URL is not set: the doors' base is the operator's to name (wss://<host>.${PLAY_ZONE}), never guessed`);
  }
  return publicBase.replace(/\/+$/, '');
}

/** The door a placement answers (SA.R22 (3)): the doors' base and `/g/<game>`. */
export function doorUrl(publicBase: string | undefined, hostName: string, game: number): string {
  return `${doorBase(publicBase, hostName)}/g/${game}`;
}

/** SA-7i P3 (SA.R14): a forge lobby's process entry (`packages/match/src/forgeProcess.ts`, built `forge.mjs`), run as the match process is. */
export const FORGE_ENTRY = ENTRIES.forge;

/** SA-7h (SA.R14): a standing room's process entry (`packages/match/src/standing.ts`, built `standing.mjs`), run as the match process is. */
export const STANDING_ENTRY = ENTRIES.standing;

/** LATER 389: the bot navigation builder's entry (`navigation.ts`). */
export const NAVIGATION_ENTRY = ENTRIES.navigation;

/**
 * SA-7h, an adaptation: the most standing rooms a host runs (`STANDING_MAPS`) -- one process each, beside its cap of games;
 * far above the test room's maps a host would run.
 */
export const STANDING_MAPS_MAX_ADAPTATION = 16;

/**
 * SA-7h (SA.R14; an adaptation): `STANDING_MAPS`, the standing rooms a host's supervisor starts at boot -- empty by
 * default (a host that runs none is still valid), else comma-separated room keys `MP<n>/classic` (the classic map room's
 * key; a standing room is classic -- respawn games come from CREATE GAME, OT.R71), trimmed and upper-cased, at most
 * `STANDING_MAPS_MAX_ADAPTATION`, none twice. Anything else: an error naming the variable.
 */
export function parseStandingMaps(text: string | undefined): string[] | { error: string } {
  if (text === undefined || text.trim() === '') return [];
  const out: string[] = [];
  for (const raw of text.split(',')) {
    const m = /^(MP\d{1,2})\/classic$/i.exec(raw.trim());
    if (!m) return { error: `STANDING_MAPS: each entry is a room key MP<n>/classic, comma-separated (got '${raw.trim()}')` };
    const room = `${m[1]!.toUpperCase()}/classic`;
    if (out.includes(room)) return { error: `STANDING_MAPS names ${room} twice` };
    out.push(room);
  }
  if (out.length > STANDING_MAPS_MAX_ADAPTATION) return { error: `STANDING_MAPS names at most ${STANDING_MAPS_MAX_ADAPTATION} rooms (got ${out.length})` };
  return out;
}

/** SA-7h: a standing room's door (SA.R22 (3)'s pattern): the doors' base and `/r/<MAP>/classic`. */
export function roomDoorUrl(publicBase: string | undefined, hostName: string, room: string): string {
  return `${doorBase(publicBase, hostName)}/r/${room}`;
}

/** A process's exit with no `gameClosed` before it, as central hears it: 70 `failed` (the game ended), else `crashed`. */
export function closeReasonOfExit(code: number | null, _signal: string | null): 'failed' | 'crashed' {
  return code === 70 ? 'failed' : 'crashed';
}

/**
 * LATER 537 (product track, an adaptation: our wire's; nothing the game does changes): V8's own line at a heap abort,
 * written to the child's stderr just before its SIGABRT (`FATAL ERROR: Reached heap limit Allocation failed - JavaScript
 * heap out of memory`, the `--max-old-space-size` cap of `HOST_CHILD_HEAP_MB_ADAPTATION` reached).
 */
const V8_FATAL_PREFIX = 'FATAL ERROR: ';
const V8_HEAP_OOM_TEXT = 'JavaScript heap out of memory';

/**
 * LATER 537: what one of a child's lines says of its death, as a bounded identifier for the close's detail
 * (`link.ts` `GameCloseDetail.fatal`) -- `heap` for V8's heap abort (its line starts `FATAL ERROR: `, so a log line that
 * only quotes the words, a player's name in it say, is not one), the error's class for the match's last resort
 * (`match/src/lastResort.ts`: its `fatal` `uncaught` line names the class only), else null. Never the line's text.
 */
export function fatalOfLine(line: string): string | null {
  if (line.startsWith(V8_FATAL_PREFIX) && line.includes(V8_HEAP_OOM_TEXT)) return 'heap';
  if (!line.startsWith('{') || !line.includes('"uncaught"')) return null;
  let m: unknown;
  try { m = JSON.parse(line); } catch { return null; }
  if (typeof m !== 'object' || m === null) return null;
  const e = m as { level?: unknown; msg?: unknown; error?: unknown };
  return e.level === 'fatal' && e.msg === 'uncaught' && typeof e.error === 'string' && GAME_CLOSE_FATAL_PATTERN.test(e.error) ? e.error : null;
}

/**
 * LATER 537: a child's fatal so far, from every line it writes (stdout and stderr alike: `onLine` does not tell them
 * apart): `heap` once V8's abort was seen -- the abort is the death, and a class seen before it is not -- else the last
 * class its last resort named, else null.
 */
export function fatalWatch(): { line(l: string): void; readonly fatal: string | null } {
  let fatal: string | null = null;
  return {
    line(l: string): void {
      if (fatal === 'heap') return;
      const f = fatalOfLine(l);
      if (f !== null) fatal = f;
    },
    get fatal() { return fatal; },
  };
}

/** SA-12c P3: a child's OOM score raised as `raiseOomScore` does, on this machine. */
const raiseOomHere = (pid: number | undefined): void => {
  raiseOomScore(pid, { platform: process.platform, write: (path, text) => writeFileSync(path, text), refused: (err) => noteOomRefusedHere(err, 'the child\'s') });
};

/**
 * The release review's L6, an adaptation: the longest partial line of a child's stdout or stderr the supervisor holds,
 * 64 KiB -- a child writing without a newline would otherwise grow the buffer without bound. Past it the line is dropped
 * whole (its tail up to the next newline too) and logged once a child. A match process's lines are JSON log lines of a
 * few hundred bytes.
 */
export const HOST_CHILD_LINE_MAX_ADAPTATION = 65_536;

/** SA-39: a match process's fork options -- its IPC channel, its environment, and, separated, the match user's ids. */
export function matchForkOptions(o: { execArgv: readonly string[]; env: Record<string, string>; separation: Separation | null }): ForkOptions {
  return {
    execArgv: [...o.execArgv], env: o.env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], serialization: 'json',
    ...(o.separation !== null ? { uid: o.separation.uid, gid: o.separation.gid } : {}),
  };
}

/**
 * Forks one match process with its IPC channel; its stdout and stderr lines go to `onLine`. SA-12c P3: its OOM score
 * raised as it is forked (`raiseOom`, a test's own). SA-39: a separated supervisor (`separation`, the held one unless a
 * test hands its own) forks it as the match user, uid 0 taken back for the fork alone, its score given by inheritance
 * (`forkWithInheritedOomScore`); `fork` and `ownOom` a test's own. The release review's L6: a refused raise told to
 * `oomRefused` (the process's noter by default: logged once), a partial line past `HOST_CHILD_LINE_MAX_ADAPTATION` dropped
 * and said to `log` (the supervisor's stdout by default).
 */
export function forkMatch(o: {
  entry: string; execArgv: readonly string[]; env: Record<string, string>; onLine: (line: string) => void; raiseOom?: (pid: number | undefined) => void;
  separation?: Separation | null; fork?: (entry: string, args: readonly string[], options: ForkOptions) => ChildProcess; ownOom?: OwnOomScore;
  oomRefused?: (err: unknown, how: string) => void; log?: LogLine;
}): MatchChild {
  const separation = o.separation === undefined ? held : o.separation;
  const options = matchForkOptions({ execArgv: o.execArgv, env: o.env, separation });
  const start = (): ChildProcess => (o.fork ?? ((entry, args, opts) => fork(entry, args, opts)))(o.entry, [], options);
  let child: ChildProcess;
  if (separation === null) {
    child = start();
    (o.raiseOom ?? raiseOomHere)(child.pid);
  } else {
    const refused = o.oomRefused ?? noteOomRefusedHere;
    child = separation.privileged(() => forkWithInheritedOomScore(start, o.ownOom ?? OWN_OOM_HERE, (err) => refused(err, 'inherited')));
  }
  const exits: ((code: number | null, signal: string | null) => void)[] = [];
  let exited = false;
  const exit = (code: number | null, signal: string | null): void => {
    if (exited) return;
    exited = true;
    for (const h of exits) h(code, signal);
  };
  let overLogged = false;                                                // L6: once a child, both streams
  // LATER 537's review F1: the streams still open, and who waits for both to end
  let open = 0;
  const streamEnds: (() => void)[] = [];
  const lines = (stream: NodeJS.ReadableStream | null): void => {
    if (!stream) return;
    open++;
    let ended = false;
    const end = (): void => {
      if (ended) return;
      ended = true;
      if (--open === 0) for (const h of streamEnds.splice(0)) h();
    };
    stream.on('end', end);
    stream.on('close', end);                                            // after an error too (its stream destroyed)
    let rest = '';
    let dropping = false;                                                // L6: inside a line past the bound, up to its newline
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      rest += chunk;
      let i: number;
      while ((i = rest.indexOf('\n')) >= 0) {
        const line = rest.slice(0, i).replace(/\r$/, '');
        rest = rest.slice(i + 1);
        if (dropping) { dropping = false; continue; }                   // the dropped line's tail
        if (line !== '') o.onLine(line);
      }
      // the release review's L6: a partial line past the bound dropped whole, logged once a child
      if (rest.length > HOST_CHILD_LINE_MAX_ADAPTATION) {
        rest = '';
        dropping = true;
        if (!overLogged) {
          overLogged = true;
          (o.log ?? LOG_HERE)({ level: 'warn', msg: 'a match process wrote a line past the bound: dropped (logged once a process)', pid: child.pid ?? null, max: HOST_CHILD_LINE_MAX_ADAPTATION });
        }
      } else if (dropping) {
        rest = '';                                                       // still inside the dropped line: nothing held
      }
    });
  };
  lines(child.stdout);
  lines(child.stderr);
  child.on('exit', (code, signal) => exit(code, signal));
  child.on('error', (err: NodeJS.ErrnoException) => {
    if (child.pid === undefined) { exit(null, 'ENOSPAWN'); return; }
    // a failed send is the channel's: its exit follows; a refused signal leaves the process running, holding its place
    (o.log ?? LOG_HERE)({ level: 'warn', msg: 'a match process: a signal or a message to it failed', pid: child.pid, code: err.code ?? null, call: err.syscall ?? null });
  });
  return {
    get pid() { return child.pid; },
    get exited() { return exited; },
    send: (m) => {
      if (!child.connected) return;
      try { child.send({ v: PIPE_VERSION, ...m }); } catch { /* the channel is gone: its exit follows */ }
    },
    onMessage: (h) => { child.on('message', (m) => h(parseUp(m))); },
    onExit: (h) => { if (exited) return; exits.push(h); },
    kill: (signal) => {
      if (exited) return;
      if (separation === null) child.kill(signal); else separation.asMatch(() => child.kill(signal));
    },
    onStreamsEnd: (h) => { if (open === 0) h(); else streamEnds.push(h); },   // LATER 537's review F1
  };
}
