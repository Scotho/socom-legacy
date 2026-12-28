import type { ChildProcess, ForkOptions } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, chmodSync, chownSync } from 'node:fs';
import { join } from 'node:path';
import { navigationShape } from '../../match/src/bots/navigationShape';
import { BOT_MAPS } from '../../match/src/botGates';
import { ENTRIES, MATCH_GID, NAVIGATION_ENTRY, forkMatch, heldSeparation, type MatchChild, type OwnOomScore, type Separation } from './games';

/**
 * LATER 389 (product track, a deploy adaptation; the owner, 2026-10-24: "we do want live hosts on frostfire ... with
 * bots"): each host makes its own bot navigation graph, from its own disc, once a release. `RoomBots.for` offers bots only
 * where the host holds a validated graph for the map (BTL-2 area (b) 6), and the graph is game-derived data -- never in
 * git, an image or a release artifact (RS.R8, OT.R34) -- so the supervisor, at its start, forks the builder
 * (`match/src/navigationProcess.ts`, the image's `navigation.mjs`) into `<HOST_DATA_DIR>/nav/<release>` when that holds no
 * finished graph yet, and hands that directory to every game (`games.ts` `childEnv`, `S2U_BOT_NAV_DIR`). It is never
 * waited on: a game made while it builds offers no bots, and every game after reads the file at its own start (each game
 * is its own process). A build that fails is one line, and the host plays on without bots. Other releases' graphs are
 * removed. Separated (SA-39), the builder runs as the match user, as a game does: `nav/` 0710 and the release's directory
 * 2770, both the match group's, as `replays/` is; it then lowers its own priority and raises its own OOM score above a
 * game's (`navigationProcess.ts`). Nothing the game does changes.
 */

/** The directory under `HOST_DATA_DIR` that holds each release's graphs. */
export const HOST_NAV_DIR = 'nav';

/**
 * An adaptation, measured: the builder's heap (`--max-old-space-size`, MB). Frostfire's build on the owner's machine
 * (2026-10-24, four times, Node 24, under this bound) peaked at 370-389 MB of RSS in 42.5-46.9 s; 768 is about twice
 * that, beside a game's 512 under the container's limit (EU WEST's 3g). Past it V8 aborts the builder alone (exit
 * non-zero: logged, no bots) -- never a game or the supervisor.
 */
export const NAVIGATION_HEAP_MB_ADAPTATION = 768;

/**
 * The builder's arguments: the games' (source maps or tsx), its own heap in place of a game's, and V8 on one thread
 * (`--single-threaded`: no concurrent GC or compiler threads). On Linux a nice is a thread's, and the builder lowers its
 * own (`navigationProcess.ts`, nice 19) after V8's start-up threads already run: on one thread, all its work runs at it.
 */
export function navigationExecArgv(gameArgv: readonly string[]): string[] {
  return [...gameArgv.filter((a) => !a.startsWith('--max-old-space-size=')), `--max-old-space-size=${NAVIGATION_HEAP_MB_ADAPTATION}`, '--single-threaded'];
}

/** The calls `startHostNavigation` makes (`node:fs`'s; a test's own). */
export interface NavigationFs {
  mkdir(path: string): void;
  chown(path: string, uid: number, gid: number): void;
  chmod(path: string, mode: number): void;
  list(path: string): string[];
  remove(path: string): void;
  /** A file's text, or null when it cannot be read (absent). */
  read(path: string): string | null;
}
const FS_HERE: NavigationFs = {
  mkdir: (path) => { mkdirSync(path, { recursive: true }); }, chown: chownSync, chmod: chmodSync,
  list: (path) => readdirSync(path), remove: (path) => rmSync(path, { recursive: true, force: true }),
  read: (path) => { try { return readFileSync(path, 'utf8'); } catch { return null; } },
};

/**
 * Whether a graph file's text is one the builder finished for the requested map, with nodes, of the shape the match's
 * validator takes (`match/src/bots/navigationShape.ts`, the one rule: dot's narrow re-check of c65614822). The review of
 * 528119884, finding 4: a file left empty, cut short or malformed is never held for the whole release, it is built again.
 */
export function heldGraph(text: string | null, stem = 'MP2'): boolean {
  if (text === null || text === '') return false;
  try {
    return (navigationShape(JSON.parse(text), stem)?.nodes.length ?? 0) > 0;
  } catch {
    return false;
  }
}

/**
 * LATER 531, extended for Vigilance and, by DGR A3 (OT.R137), Desert Glory: the maps whose graphs the builder makes and
 * the held check passes -- each host builds MP6's graph at its start too (its build time and peak memory on a host are
 * DGR B2's measurement, not yet made). A host reports each validated map separately in `HostState.navMaps`.
 */
export const HOST_NAV_MAPS: readonly string[] = BOT_MAPS;

/**
 * LATER 531 (an adaptation, 04's ruling 2026-10-27): the one warning of a build that is refused (memory), fails or does
 * not start. Existing validated maps remain advertised; maps without a valid graph remain unavailable for bots.
 * Said once, where the event is.
 */
export const navBuildRefused = (reason: string, ready: readonly string[] = []): string =>
  `nav build refused: ${reason}; ${ready.length ? `validated maps still available: ${ready.join(', ')}` : 'no bot-ready maps on this host'}`;

/** This release's directory under the data directory: `<HOST_DATA_DIR>/nav/<release>`. */
export const hostNavigationDir = (dataDir: string, version: string): string => join(dataDir, HOST_NAV_DIR, version);

export interface HostNavigation {
  /** This release's directory, each game's `S2U_BOT_NAV_DIR`. */
  readonly dir: string;
  /** Whether a build was started (the release's graph was not there); false when held already, or refused. */
  readonly building: boolean;
}

/** Starts this release's build when its graph is missing, and returns the directory the games read (`childEnv`'s `navDir`). */
export function startHostNavigation(o: {
  dataDir: string; version: string; disc: string; log: (entry: Record<string, unknown>) => void;
  env?: Readonly<Record<string, string | undefined>>; separation?: Separation | null; fs?: NavigationFs;
  fork?: (env: Record<string, string>) => MatchChild;
  /**
   * Why the builder may not run here (`main.ts` `navigationMemoryRefusal`), or null: the clean-up and the held check
   * still run -- a graph already held is still each game's -- and only a build is withheld, its reason logged.
   */
  memoryRefusal?: string | null;
  /** `forkMatch`'s own seams (a test's): the process fork and the supervisor's OOM score. */
  forkProcess?: (entry: string, args: readonly string[], options: ForkOptions) => ChildProcess; ownOom?: OwnOomScore;
  /**
   * LATER 531 (product track, an adaptation: the host<->central wire; nothing the game does changes): told the maps whose
   * graph this release holds, finished (`HOST_NAV_MAPS`) -- at once for existing valid graphs, and revalidated after
   * any builder exit. A later map's failure must not hide an earlier map's completed graph. A map is advertised only
   * after its own file passes `heldGraph` (`supervisor.ts` `navMapsReady`, `HostState.navMaps`).
   */
  onHeld?: (maps: readonly string[]) => void;
}): HostNavigation {
  const fs = o.fs ?? FS_HERE;
  const separation = o.separation === undefined ? heldSeparation() : o.separation;
  const root = join(o.dataDir, HOST_NAV_DIR), dir = hostNavigationDir(o.dataDir, o.version);
  try {
    fs.mkdir(dir);
    if (separation !== null) {
      fs.chown(root, -1, MATCH_GID);
      fs.chmod(root, 0o710);
      fs.chown(dir, -1, MATCH_GID);
      fs.chmod(dir, 0o2770);
    }
  } catch (e) {
    o.log({ level: 'warn', msg: navBuildRefused('its directory could not be made'), error: (e as NodeJS.ErrnoException).code ?? 'error' });
    return { dir, building: false };
  }
  // the review of 528119884, finding 1: the clean-up never throws (an exit 70 restarted in a loop); an older release's
  // graph left behind is read by no game of this release
  try {
    for (const name of fs.list(root)) {
      if (name === o.version) continue;
      try { fs.remove(join(root, name)); } catch { /* left */ }
    }
  } catch { /* nav/ not listed: nothing removed */ }
  const readyMaps = (): string[] => HOST_NAV_MAPS.filter((map) => heldGraph(fs.read(join(dir, `${map}.json`)), map));
  const held = readyMaps();
  if (held.length) o.onHeld?.(held);
  const missing = HOST_NAV_MAPS.filter((map) => !held.includes(map));
  if (!missing.length) {
    o.log({ level: 'info', msg: 'bot navigation held for this release', dir });
    return { dir, building: false };
  }
  for (const map of missing) {
    const file = join(dir, `${map}.json`);
    if (fs.read(file) !== null) {
      o.log({ level: 'warn', msg: 'bot navigation file unusable (empty, cut short or malformed): built again', dir, map });
      try { fs.remove(file); } catch { /* the builder's rename replaces it */ }
    }
  }
  if (o.memoryRefusal) {                                                 // the re-check's finding 1: only the build withheld
    o.log({ level: 'warn', msg: navBuildRefused(o.memoryRefusal, held) });
    return { dir, building: false };
  }
  const base = o.env ?? process.env;
  const env: Record<string, string> = { SOCOM_DISC: o.disc, S2U_BOT_NAV_DIR: dir, S2U_BOT_NAV_MAPS: missing.join(',') };
  for (const name of ['PATH', 'NODE_ENV', 'RELEASE_NAME', 'GIT_COMMIT']) if (base[name] !== undefined) env[name] = base[name]!;
  const log = (line: string): void => o.log({ navigation: missing.join(','), line });
  try {
    const child = (o.fork ?? ((e) => forkMatch({
      entry: NAVIGATION_ENTRY, execArgv: navigationExecArgv(ENTRIES.execArgv), env: e, onLine: log, separation,
      ...(o.forkProcess ? { fork: o.forkProcess } : {}), ...(o.ownOom ? { ownOom: o.ownOom } : {}),
    })))(env);
    child.onExit((code, signal) => {
      // A failed later map must not hide the valid earlier graphs, including on abnormal exit.
      const ready = readyMaps();
      if (ready.length) o.onHeld?.(ready);
      if (code !== 0) {
        o.log({ level: 'warn', msg: navBuildRefused('the bot navigation builder exited before all graphs were ready', ready), code, signal });
        return;
      }
      // A successful builder must leave every supported graph valid.
      if (ready.length === HOST_NAV_MAPS.length) return;
      // An incomplete success is still a warning, without withdrawing completed maps.
      o.log({ level: 'warn', msg: navBuildRefused('the bot navigation builder exited 0 without all requested graphs', ready), dir });
    });
  } catch (e) {
    const error = e instanceof Error ? e.constructor.name : typeof e;
    o.log({ level: 'warn', msg: navBuildRefused(`the builder did not start (${error})`, held), error });
    return { dir, building: false };
  }
  o.log({ level: 'info', msg: 'bot navigation building for this release', dir });
  return { dir, building: true };
}
