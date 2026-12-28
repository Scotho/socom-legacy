import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { releaseSwitchOf } from './splitEnv';

/**
 * LATER 3521 (the owner's deploy rule, 2026-12-22; product track, a service adaptation with no original -- the original
 * has no hosts and no releases): a deploy announced to central. DATA_DIR's `deploy.json` holds it (`main.ts deploy
 * announce | withdraw`, `./cli/deployMain.ts`) and a running central polls it, as it does `notices.json`. While it stands:
 *
 * - no new game and no new forge lobby is placed on any host (`Placement`), and no host's cap is written;
 * - each placed game is told `updatePending`, the signal a cap of 0 sends (LATER 2550): it closes at its match's end;
 * - a forge lobby takes no such signal: central ends it once its host reports it back from a match;
 * - from its time (`due`) every lobby with no match under way ends, the 24/7 and operator's too. No match is cut.
 *
 * Once central runs any other release than the one it was announced under (`switched`), new games are placed again on the hosts
 * at that release, and only the lobbies of a host still on the old one are ended, so that its own update script, which
 * waits for its games, finds none. That needs nothing of the host's operator and no right over the machine.
 */

export const DEPLOY_FILE = 'deploy.json';
/** Which release central ran when it first read the announcement: central's own file, so that it never writes the command's. */
export const DEPLOY_SEEN_FILE = 'deploy-seen.json';
/** DEPLOY_HOLD_AFTER_MS_ADAPTATION: an announcement lapses this long after its time, so one forgotten never keeps games from being placed. */
export const DEPLOY_HOLD_AFTER_MS_ADAPTATION = 2 * 60 * 60_000;
/** DEPLOY_FILE_POLL_MS_ADAPTATION: how often a running central reads the file. */
export const DEPLOY_FILE_POLL_MS_ADAPTATION = 1_000;

/** A deploy as the file holds it: when it was announced, its time, and the id of the panel that tells it. */
export interface DeployEntry { at: number; restartAt: number; say?: number }
/** What central does by it: `due` from its time; `switched` once central runs another release than it was announced under. */
export interface DeployState { due: boolean; switched: boolean }

/** The file's deploy, or null with no file; a file that does not read as one throws. */
export function readDeploy(path: string): DeployEntry | null {
  if (!existsSync(path)) return null;
  const o = JSON.parse(readFileSync(path, 'utf8')) as Partial<Record<keyof DeployEntry, unknown>> | null;
  const at = o?.at, restartAt = o?.restartAt, say = o?.say;
  if (!Number.isSafeInteger(at) || !Number.isSafeInteger(restartAt) || (say !== undefined && !Number.isSafeInteger(say))) throw new Error('not a deploy\'s announcement');
  return { at: at as number, restartAt: restartAt as number, ...(say !== undefined ? { say: say as number } : {}) };
}

/** The deploy written whole. */
export const writeDeploy = (path: string, d: DeployEntry): void => writeWhole(path, d);

/** `d` written beside the file and renamed over it, owner-only: a reader never sees half of it. */
function writeWhole(path: string, d: object): void {
  const part = `${path}.${process.pid}.part`;
  try {
    writeFileSync(part, `${JSON.stringify(d)}\n`, { mode: 0o600 });
    renameSync(part, path);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}

/**
 * What stands at `now` for the deploy `d`; null: nothing. Central has switched when it runs another release than the one it
 * read the announcement under (`other`), or when its newest release's first start (`switchedAt`) is later than it.
 */
export function deployStateOf(d: DeployEntry | null, now: number, switchedAt: number | null, other = false): DeployState | null {
  if (d === null || now >= d.restartAt + DEPLOY_HOLD_AFTER_MS_ADAPTATION) return null;
  return { due: now >= d.restartAt, switched: other || (switchedAt !== null && switchedAt > d.at) };
}

/** Whether the central that last read the deploy announced at `at` ran another release than the first to read it (`deploy status`). */
export function seenSwitched(dir: string, at: number): boolean {
  try {
    const seen = JSON.parse(readFileSync(join(dir, DEPLOY_SEEN_FILE), 'utf8')) as { at?: unknown; switched?: unknown } | null;
    return seen?.at === at && seen.switched === true;
  } catch { return false; }
}

/** Whether central read the deploy announced at `at` under another release than `release`; its first sight, and a change, are written. */
export function readUnderAnother(dir: string, at: number, release: string, log: (e: Record<string, unknown>) => void): boolean {
  const path = join(dir, DEPLOY_SEEN_FILE);
  let first = release, was: boolean | null = null;
  try {
    const seen = JSON.parse(readFileSync(path, 'utf8')) as { at?: unknown; release?: unknown; switched?: unknown } | null;
    if (seen?.at === at && typeof seen.release === 'string') { first = seen.release; was = seen.switched === true; }
  } catch { /* none yet, or it does not read: this is the first sight */ }
  const switched = first !== release;
  if (was !== switched) try { writeWhole(path, { at, release: first, switched }); } catch (e) {
    log({ level: 'warn', msg: `${DEPLOY_SEEN_FILE} not written`, error: e instanceof Error ? e.message : String(e) });
  }
  return switched;
}

/**
 * DATA_DIR `dir`'s deploy, read now and at each poll. One announced before this central's start still stands (a restart
 * on the same release, or the deploy itself). A file that does not read changes nothing and is said once until it reads.
 */
export function watchDeploy(dir: string, o: { release: string; log: (e: Record<string, unknown>) => void; now?: () => number; intervalMs?: number }): { state(): DeployState | null; close(): void } {
  const now = o.now ?? Date.now;
  const path = join(dir, DEPLOY_FILE);
  const switchedAt = releaseSwitchOf(dir)?.since ?? null;                // written at central's start, before this
  let held: DeployEntry | null = null;
  let unread = false, other = false;
  const check = (): void => {
    let next: DeployEntry | null;
    try { next = readDeploy(path); } catch (e) {
      if (!unread) o.log({ level: 'warn', msg: `${DEPLOY_FILE} not read: what stood before it stands`, error: e instanceof Error ? e.message : String(e) });
      unread = true;
      return;
    }
    unread = false;
    if (next?.at === held?.at && next?.restartAt === held?.restartAt) return;
    held = next;
    other = held !== null && readUnderAnother(dir, held.at, o.release, o.log);
    const state = deployStateOf(held, now(), switchedAt, other);
    if (held === null) o.log({ level: 'info', msg: 'deploy announcement taken back: games are placed again' });
    else if (state) o.log({ level: 'info', msg: 'deploy announced: no new game placed, each lobby closes at its match\'s end', restartAt: new Date(held.restartAt).toISOString(), ...state });
  };
  check();
  const timer = setInterval(check, o.intervalMs ?? DEPLOY_FILE_POLL_MS_ADAPTATION);
  timer.unref();
  return { state: () => deployStateOf(held, now(), switchedAt, other), close: () => clearInterval(timer) };
}
