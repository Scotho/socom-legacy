import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { healthBuild } from '../../match/src/server';
import { FORGE_TOKEN_VERSION, GAME_TOKEN_VERSION, ROOM_TOKEN_VERSION } from '../../match/src/ticket';
import { PROTOCOL_VERSION } from '../../viewer/src/net/protocol';
import { CONTROL_PROTOCOL_VERSION } from './controlLink';
import { RELEASE_GRACE_MS_ADAPTATION, UPDATE_DRAIN_MAX_MS_ADAPTATION, releaseGrace, type HostStore, type ReleaseGrace, type ReleaseWires } from './directory';
import { fileKeyStore } from './gameToken';
import { hostFileStore } from './hostStore';
import type { KeyStore } from './tickets';

/**
 * SA-7c (the server split, `docs/plans/2026-10-17-server-split.md`; the seat's answers 2 and 6 of 2026-10-18): central's
 * split from its environment, read by `main.ts`.
 *
 *   SPLIT            1: central places games on validated hosts (SA-6's placement, the control link at
 *                    `/hosts/control` on its own listener, the game tokens' key document); needs DATA_DIR.     unset
 *                    Unset or 0: central is today's, unchanged -- no placement, no route, no key document
 *   SPLIT_DEV_DOORS  1, with SPLIT=1: the loopback doors (`ws://127.0.0.1:<5343-5349>/g/<id>`) accepted too;   unset
 *                    alone it changes nothing
 *   RELEASE_NAME     central's release (SA.R8), compared with each host's; unset or malformed:
 *                    UNRELEASED_VERSION_ADAPTATION
 *   previous_release, previous_protocol, previous_page_protocol, previous_game_token, previous_room_token,
 *   previous_forge_token
 *                    SA-49 RELEASE-GRACE (SA.R8 as amended): the release before central's and its wires, as         unset
 *                    `deploy/release.sh` writes them into release.env from the box's live release.env; with every
 *                    wire this build's (`RELEASE_WIRES`), that release's hosts stay placeable for
 *                    `RELEASE_GRACE_MS_ADAPTATION` from central's first start at its release (`RELEASE_SEEN_FILE`)
 *   UPDATE_DRAIN_MAX_MINUTES
 *                    RELEASE-DRAIN: the update drain's time limit, whole minutes 0-1440 (the release grace),     60
 *                    0 off. A host at the release before central's takes no new game for this long from
 *                    central's first sight of it lagging (`Directory.isUpdateDraining`); anything else stops
 *                    central's start, naming the variable
 *
 * Under DATA_DIR: `hosts.json` (the validated list, `hostStore.ts`) and the game tokens' keys (`gameToken.ts`
 * `fileKeyStore`, private keys, mode 0600). The expected `RUN/` digests are the committed table (`discDigests.json`,
 * SA.R16). **Product track, an adaptation.**
 */

/**
 * An adaptation (SA-7c): the release central and a host name when `RELEASE_NAME` is unset or not a release
 * (`healthBuild`): a development build on both sides agrees, so the local stack's host is placeable; a released central
 * never equals it, so an unreleased host is never placed beside a release (SA.R8). The host's supervisor writes the same
 * word (SA-7c2, pinned by a test).
 */
export const UNRELEASED_VERSION_ADAPTATION = 'unreleased';

/** The validated list's file under DATA_DIR. */
export const HOSTS_FILE = 'hosts.json';
/**
 * FF-6 (FF.R7, an adaptation): the FF lobbies' configuration under DATA_DIR -- written whole by `main.ts ff open | close |
 * move` (`cli/ff.ts`) under its lock, as hosts.json is, and polled by a running central (`ffLobby.ts`).
 */
export const FF_LOBBIES_FILE = 'ff-lobbies.json';
/**
 * FF-6 (FF.R7, an adaptation): a running central's view of its FF lobbies under DATA_DIR -- where each runs, its humans
 * and CPUs -- written by central alone, read by `ff list` (the CLI process sees no running central's memory).
 */
export const FF_LOBBIES_STATE_FILE = 'ff-lobbies.state.json';
/**
 * OPL (`docs/plans/2026-11-07-operator-lobby.md`; product track, an operator tool): the operator's lobbies under DATA_DIR
 * -- written whole by `main.ts op open | close` (`cli/op.ts`) under its lock, polled by a running central (`opLobby.ts`),
 * which writes back its word on each (`placed`, `refused`) and removes an entry once its close is carried out.
 */
export const OP_LOBBIES_FILE = 'op-lobbies.json';
/** OPL: a running central's view of the operator's lobbies under DATA_DIR, written by central alone, read by `op list` and `op open`'s wait. */
export const OP_LOBBIES_STATE_FILE = 'op-lobbies.state.json';
/** The game tokens' key file under DATA_DIR (its private keys never leave it). */
export const TOKEN_KEYS_FILE = 'token-keys.json';
/**
 * SA-49: central's switches to its releases under DATA_DIR -- `{ releases: { <release>: <first start> } }`, each release's
 * first start written once and kept across restarts and rollbacks (the review's F1), so a release's grace runs from its
 * first switch ever, never from the last restart or a swap back to it.
 */
export const RELEASE_SEEN_FILE = 'release-seen.json';
/**
 * SA-49 (the review's F1), an adaptation: how many releases' first starts the record keeps, the newest -- past what
 * box.sh keeps on the box (5 releases, `current` and `previous`), so a rollback always finds its release's first start.
 */
export const RELEASE_SEEN_KEEP_ADAPTATION = 16;

/** SA-49: this build's wires (SA.R8 as amended) -- what the release before it must share for its grace. */
export const RELEASE_WIRES: ReleaseWires = {
  control: CONTROL_PROTOCOL_VERSION, page: PROTOCOL_VERSION, game: GAME_TOKEN_VERSION, room: ROOM_TOKEN_VERSION, forge: FORGE_TOKEN_VERSION,
};

/** RELEASE-DRAIN: the variable that sets the update drain's time limit, in whole minutes (`UPDATE_DRAIN_MAX_MS_ADAPTATION` unset). */
export const UPDATE_DRAIN_MAX_MINUTES_VAR = 'UPDATE_DRAIN_MAX_MINUTES';

/**
 * RELEASE-DRAIN: the update drain's limit in milliseconds from `UPDATE_DRAIN_MAX_MINUTES` -- unset or empty, the default;
 * a whole number of minutes 0 (off) to the release grace's (1440) -- or an error naming the variable.
 */
function updateDrainMaxOf(v: string | undefined): number | { error: string } {
  if (v === undefined || v === '') return UPDATE_DRAIN_MAX_MS_ADAPTATION;
  const most = RELEASE_GRACE_MS_ADAPTATION / 60_000;
  if (!/^[0-9]{1,4}$/.test(v) || Number(v) > most) return { error: `${UPDATE_DRAIN_MAX_MINUTES_VAR} is a whole number of minutes 0-${most} (got '${v.slice(0, 16)}')` };
  return Number(v) * 60_000;
}

/** What `createServices` takes as its split (`ServicesOptions.split`). */
export interface SplitSetting {
  hosts: HostStore;
  keys: KeyStore;
  release: string;
  expected: Readonly<Record<string, string>>;
  devDoors: boolean;
  /** SA-49: the release before central's and the end of its grace, when release.env names one sharing every wire. */
  grace?: ReleaseGrace;
  /** RELEASE-DRAIN: the update drain's limit, ms (`UPDATE_DRAIN_MAX_MINUTES`; 0 off). */
  updateDrainMaxMs: number;
}

export interface SplitEnv {
  SPLIT?: string | undefined;
  SPLIT_DEV_DOORS?: string | undefined;
  RELEASE_NAME?: string | undefined;
  /** SA-49: release.env's lines for the release before this one (`deploy/release.sh`). */
  previous_release?: string | undefined;
  previous_protocol?: string | undefined;
  previous_page_protocol?: string | undefined;
  previous_game_token?: string | undefined;
  previous_room_token?: string | undefined;
  previous_forge_token?: string | undefined;
  /** RELEASE-DRAIN: the update drain's limit in whole minutes. */
  UPDATE_DRAIN_MAX_MINUTES?: string | undefined;
}

/** SA-49: a wire's version as release.env writes it -- a whole number -- or null. */
const wireOf = (v: string | undefined): number | null => (v !== undefined && /^[0-9]{1,9}$/.test(v) ? Number(v) : null);

/**
 * SA-49: the release before `release` and its wires from release.env's `previous_*`, or null when any is missing or does
 * not read (a release.env written before SA-49, or a box release.sh could not read: no grace).
 */
function previousOf(env: SplitEnv): { release: string; wires: ReleaseWires } | null {
  const release = healthBuild({ RELEASE_NAME: env.previous_release }).release;
  const control = wireOf(env.previous_protocol), page = wireOf(env.previous_page_protocol), game = wireOf(env.previous_game_token);
  const room = wireOf(env.previous_room_token), forge = wireOf(env.previous_forge_token);
  if (release === null || control === null || page === null || game === null || room === null || forge === null) return null;
  return { release, wires: { control, page, game, room, forge } };
}

/**
 * SA-49 (the review's F1): the record's releases and their first starts, or null when it does not read. The first form,
 * `{ release, since }`, reads as that one release's.
 */
function readSeen(file: string): Record<string, number> | null {
  let seen: unknown;
  try { seen = JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
  if (seen === null || typeof seen !== 'object' || Array.isArray(seen)) return null;
  const first = seen as { release?: unknown; since?: unknown; releases?: unknown };
  if (typeof first.release === 'string' && Number.isSafeInteger(first.since)) return { [first.release]: first.since as number };
  const releases = first.releases;
  if (releases === null || typeof releases !== 'object' || Array.isArray(releases)) return null;
  const out: Record<string, number> = {};
  for (const [name, since] of Object.entries(releases as Record<string, unknown>)) {
    if (!Number.isSafeInteger(since)) return null;
    out[name] = since as number;
  }
  return out;
}

/**
 * RELEASE-DRAIN's review F1 (product track, an operator tool): the newest release central has switched to, by its first
 * start in `RELEASE_SEEN_FILE` under `dataDir`, or null when there is no record or it does not read -- what the `host`
 * CLI (a process with no release of its own) tells an operator a drain's clear holds for. After a rollback the newest is
 * the release rolled back from, so the CLI words it as the newest switch, not as central's release for certain.
 */
export function releaseSwitchOf(dataDir: string): { release: string; since: number } | null {
  const file = join(dataDir, RELEASE_SEEN_FILE);
  if (!existsSync(file)) return null;
  const seen = readSeen(file);
  if (seen === null) return null;
  let best: { release: string; since: number } | null = null;
  for (const [release, since] of Object.entries(seen)) if (best === null || since > best.since) best = { release, since };
  return best;
}

/**
 * SA-49: when central first switched to `release` -- its first start in `RELEASE_SEEN_FILE`, else `now`, written beside
 * the newest `RELEASE_SEEN_KEEP_ADAPTATION` - 1 others (the review's F1: a rollback to a release central ran before finds
 * its first start, so the release before it gets no fresh grace). The review's F3: a file that does not read is warned of
 * and read as empty (this start the release's first); the record is written whole, through a temporary file and a
 * rename, and a write that fails is logged and answers null -- no grace rather than no central.
 */
function switchedAt(dataDir: string, release: string, now: number, log?: (line: Record<string, unknown>) => void): number | null {
  const file = join(dataDir, RELEASE_SEEN_FILE);
  let seen: Record<string, number> = {};
  if (existsSync(file)) {
    const read = readSeen(file);
    if (read === null) log?.({ level: 'warn', msg: 'release switch record does not read: read as empty, this start the first', file: RELEASE_SEEN_FILE });
    else seen = read;
  }
  const first = seen[release];
  if (first !== undefined) return first;
  // the live release always kept (the re-check's low 2: a clock stepped back never evicts it), the newest others beside it
  const others = Object.entries(seen).filter(([name]) => name !== release).sort((a, b) => b[1] - a[1]);
  const kept = [[release, now] as [string, number], ...others.slice(0, RELEASE_SEEN_KEEP_ADAPTATION - 1)];
  const tmp = `${file}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ releases: Object.fromEntries(kept) })}\n`);
    renameSync(tmp, file);
  } catch (e) {
    try { rmSync(tmp, { force: true }); } catch { /* the re-check's low 1: a temporary file that will not go never stops central */ }
    log?.({ level: 'error', msg: 'release switch record not written: no release grace this start', file: RELEASE_SEEN_FILE, error: e instanceof Error ? e.message : 'failed' });
    return null;
  }
  return now;
}

/**
 * The committed digests' table's file (`tools/hostDigests.ts` writes it), beside this module. In a release this module is
 * the bundle `server/server.mjs` (esbuild leaves `import.meta.dirname` as it is), so `deploy/release.sh` and
 * `deploy/nightly.sh` copy the table into `server/` beside it (SA-53: without it a released central with SPLIT=1 stops
 * at start, ENOENT).
 */
export const DISC_DIGESTS_FILE = 'discDigests.json';

/** The committed digests' table, read from `dir`: this module's directory (in a release, the bundle's). */
export function expectedDigests(dir: string = import.meta.dirname): Record<string, string> {
  const table = JSON.parse(readFileSync(resolve(dir, DISC_DIGESTS_FILE), 'utf8')) as { files: Record<string, string> };
  return { ...table.files };
}

/** Central's split, or null (today's central), or an error naming the variable to fix. SA-49: `log` hears the switch record's faults. */
export function splitFromEnv(env: SplitEnv, dataDir: string | undefined, now = Date.now(), log?: (line: Record<string, unknown>) => void): SplitSetting | null | { error: string } {
  const split = env.SPLIT ?? '';
  if (split === '' || split === '0') return null;
  if (split !== '1') return { error: `SPLIT is 1 or 0 (got '${split}')` };
  if (!dataDir) return { error: 'SPLIT=1 needs DATA_DIR: the validated hosts and the token keys are kept there' };
  const updateDrainMaxMs = updateDrainMaxOf(env.UPDATE_DRAIN_MAX_MINUTES);   // RELEASE-DRAIN
  if (typeof updateDrainMaxMs !== 'number') return updateDrainMaxMs;
  mkdirSync(dataDir, { recursive: true });
  const release = healthBuild({ RELEASE_NAME: env.RELEASE_NAME }).release ?? UNRELEASED_VERSION_ADAPTATION;
  // SA-49: a grace only for a released central whose release.env names the release before it, every wire shared
  const previous = release === UNRELEASED_VERSION_ADAPTATION ? null : previousOf(env);
  const since = previous && previous.release !== release ? switchedAt(dataDir, release, now, log) : null;
  const grace = previous && since !== null ? releaseGrace(release, previous, since, RELEASE_WIRES) : null;
  return {
    hosts: hostFileStore(join(dataDir, HOSTS_FILE)),
    keys: fileKeyStore(join(dataDir, TOKEN_KEYS_FILE)),
    release,
    expected: expectedDigests(),
    devDoors: env.SPLIT_DEV_DOORS === '1',
    ...(grace ? { grace } : {}),
    updateDrainMaxMs,
  };
}
