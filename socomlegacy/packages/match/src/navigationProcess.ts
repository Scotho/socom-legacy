import { readFileSync, writeFileSync } from 'node:fs';
import { setPriority } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FsAssetSource } from '@s2u/archive/node';
import { buildMapNavigation, type WrittenNavigation } from './bots/buildNavigation';
import { navigationShape } from './bots/navigationShape';
import { BOT_MAPS } from './botGates';

/**
 * LATER 389 (product track, a deploy adaptation): the host's bot navigation builder, forked once a release by the
 * supervisor at its start (`host/src/navigation.ts`) when its data directory holds no graph for this release. It reads
 * the host's own disc (`SOCOM_DISC`, the directory holding `RUN/`), writes the requested supported maps' graphs into `S2U_BOT_NAV_DIR` -- the
 * directory each game's `RoomBots.for` reads -- and says one line: the Node it ran on, the nodes and the file's sha256
 * (LATER 388's comparison across hosts), its time and peak memory (the process's RSS peak so far, so the last line is the
 * run's); a map whose finished graph is already in the directory is kept, one line (`bot navigation held`). Exit 0 written, 1 not (the supervisor logs it and the
 * host keeps any validated maps available), 2 misconfigured. Nothing the game does changes.
 */

/**
 * An adaptation: the builder yields the CPU to every game's tick (nice 19, the lowest priority); a process may always
 * lower its own, and one that is refused builds nothing. On Linux a nice is a thread's: the supervisor runs it with V8 on
 * one thread (`--single-threaded`, `host/src/navigation.ts` `navigationExecArgv`), so the nice covers its work.
 */
export const NAVIGATION_NICE_ADAPTATION = 19;

/**
 * An adaptation (the review of 528119884, finding 3): the builder's OOM score, the most killable (`oom_score_adj` 1000;
 * a game's is 500, `host/src/games.ts` `CHILD_OOM_SCORE_ADJ_ADAPTATION`): under the container's limit the kernel kills the
 * builder -- no bots this release, retried at the next start -- before any game. Raising one's own score needs no capability;
 * a builder refused it builds nothing.
 */
export const NAVIGATION_OOM_SCORE_ADJ_ADAPTATION = 1000;

/** Raises this process's own OOM score (Linux only); false where there is none to raise. A refused write throws. */
export function raiseOwnOomScore(o: { platform: string; write: (path: string, text: string) => void }): boolean {
  if (o.platform !== 'linux') return false;
  o.write('/proc/self/oom_score_adj', String(NAVIGATION_OOM_SCORE_ADJ_ADAPTATION));
  return true;
}

/** Whether `<dir>/<stem>.json` is a finished graph for the map: the shape the match's validator takes, with nodes. */
export function heldOnDisk(dir: string, stem: string): boolean {
  try {
    return (navigationShape(JSON.parse(readFileSync(join(dir, `${stem}.json`), 'utf8')), stem)?.nodes.length ?? 0) > 0;
  } catch { return false; }
}

export async function runNavigationBuild(o: {
  env: Readonly<Record<string, string | undefined>>; log: (entry: Record<string, unknown>) => void;
  build?: (disc: string, dir: string, map: string) => Promise<WrittenNavigation>;
  /** Whether the directory already holds a finished graph for the map (`heldOnDisk`'s); a test's own. */
  held?: (dir: string, stem: string) => boolean;
  lower?: () => void; raiseOom?: () => void;
  now?: () => number; peakKb?: () => number;
}): Promise<number> {
  const disc = o.env['SOCOM_DISC'], dir = o.env['S2U_BOT_NAV_DIR'];
  if (!disc || !dir) { o.log({ level: 'error', msg: 'bot navigation not built: SOCOM_DISC and S2U_BOT_NAV_DIR are both required' }); return 2; }
  const maps = o.env['S2U_BOT_NAV_MAPS'] === undefined ? [...BOT_MAPS]
    : [...new Set(o.env['S2U_BOT_NAV_MAPS'].split(',').map((m) => m.trim().toUpperCase()))];
  if (!maps.length || maps.some((m) => !BOT_MAPS.includes(m))) {
    o.log({ level: 'error', msg: 'bot navigation not built: unsupported S2U_BOT_NAV_MAPS' }); return 2;
  }
  // dot's review B of 528119884 (P2): never at a game's priority -- a refused nice builds nothing (bots off, the host up)
  try {
    (o.lower ?? (() => setPriority(NAVIGATION_NICE_ADAPTATION)))();
  } catch (e) {
    o.log({ level: 'warn', msg: 'bot navigation not built: its priority could not be lowered (requested maps not built)', maps, error: (e as NodeJS.ErrnoException).code ?? (e instanceof Error ? e.constructor.name : typeof e) });
    return 1;
  }
  try {
    (o.raiseOom ?? (() => { raiseOwnOomScore({ platform: process.platform, write: (path, text) => writeFileSync(path, text) }); }))();
  } catch (e) {
    // dot's narrow re-check of c65614822: at a game's score a game could die before the builder -- nothing built, as a
    // refused nice (bots off, the host up)
    o.log({ level: 'warn', msg: 'bot navigation not built: its OOM score could not be raised (requested maps not built)', maps, error: (e as NodeJS.ErrnoException).code ?? (e instanceof Error ? e.constructor.name : typeof e) });
    return 1;
  }
  const now = o.now ?? (() => performance.now());
  let failed = false;
  const held = o.held ?? heldOnDisk;
  // Serial on purpose: retain the existing heap/CPU safeguards, not one builder per map.
  for (const map of maps) {
    // the review of the bots-all-maps batch, finding 2: the graphs already finished are kept, so a restarted or killed
    // build resumes at the missing maps
    if (held(dir, map)) { o.log({ level: 'info', msg: 'bot navigation held', map }); continue; }
    const started = now();
    try {
      const w = await (o.build ?? ((d, out, stem) => buildMapNavigation(new FsAssetSource(d), out, stem)))(disc, dir, map);
      o.log({
        level: 'info', msg: 'bot navigation built', map, node: process.version, nodes: w.nodes, edges: w.edges, sha256: w.sha256,
        bytes: w.bytes, seconds: Math.round((now() - started) / 100) / 10,
        peakMb: Math.round((o.peakKb ?? (() => process.resourceUsage().maxRSS))() / 1024),
      });
    } catch (e) {
      failed = true;
      o.log({ level: 'warn', msg: 'bot navigation not built: this map has no bots until it is', map, error: e instanceof Error ? e.message.slice(0, 160) : typeof e });
    }
  }
  return failed ? 1 : 0;
}

async function main(): Promise<void> {
  const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
  process.exit(await runNavigationBuild({ env: process.env, log }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
