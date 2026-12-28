import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, unlink, writeFile } from 'node:fs/promises';
import type { Rules, Team } from '../../../viewer/src/sim';
import { CROSSROADS_XMAS, isMapVariant } from '@s2u/archive/mapNames';
import type { ReplayHeader } from './format';

/**
 * A replay's sidecar (web sprint 36, PT-24; W36.R1; spec 4.9; research 245 §1).
 *
 * REPLAY_ADAPTATION (`./format`): a replay instrument with no original in SOCOM II -- the game keeps no match -- so
 * nothing here is read from the disc or the decompilation, and nothing here changes a game value or behaviour (PT.R3).
 *
 * Each closed `.s2r` the server writes gets `<file>.s2r.json` beside it, written by `ReplayFiles` at the close, after
 * the `.s2r`'s rename and after its `.part` is gone (review focus 5): what a listing and a visibility check need
 * (PT-26), read without opening a replay, and what retention sweeps by (PT-25). It holds the players by name (already
 * public in the room) and, for a game's room, its seats' account ids -- for the visibility check only (W36.R2); the
 * listing never returns them. It never holds a ticket, a token, an address or a path: the fields are built one by one
 * (`ReplayFiles`), never copied from a header or a roster, and the file is named by `id`, an opaque hash of its path.
 */

/**
 * The replay id's form: this many hex digits of the SHA-256 of the file's path relative to `REPLAYS_DIR`
 * (`<room key, safe>/<name>.s2r`, '/' between the parts). 16 digits (64 bits) never collide among a box's files and
 * are short in a URL (`/replays/<id>`, PT-26); the path itself is never shown to a participant, and never absolute:
 * only the operator's listing names one, an orphan's path relative to `REPLAYS_DIR` (RE-8, `orphans[].file`, research
 * 245 §7), since an orphan has no sidecar to name it by. A chosen form with no original
 * (W36.R1). Settles: the owner's row on the replays (an id he would rather see, a longer hash), or PT-26's review.
 * [placeholder]
 */
export const REPLAY_ID_PLACEHOLDER = 16;
/** A well-formed replay id: `REPLAY_ID_PLACEHOLDER` lower-case hex digits. */
export const REPLAY_ID_PATTERN = new RegExp(`^[0-9a-f]{${REPLAY_ID_PLACEHOLDER}}$`);

/** A sidecar: one closed replay as the listing and the visibility check see it (W36.R1). */
export interface ReplaySidecar {
  /** `replayId` of the file's relative path. */
  id: string;
  /** The room's key (`MP2/classic`, `game/MP2/7`), as the server names the room -- not the directory. */
  room: string;
  kind: ReplayHeader['kind'];
  map: string;
  /** DAY-VARIANT-REPLAYS (an adaptation, additive): the header's `variant` and its event revision, absent for a plain room's file. */
  variant?: ReplayHeader['variant'];
  mapRevision?: string;
  rules: Rules;
  gameType: string | null;
  /** The header's `startedAt` (the file's open), and the wall clock at its close; ISO 8601. */
  startedAt: string;
  endedAt: string;
  /** The match's length in room ticks (`TICK_HZ`): the last record's tick less the first snapshot's. */
  ticks: number;
  /** The closed `.s2r`'s size (gzipped). */
  bytes: number;
  /** The `end` record's reason (`match-over`, `abandoned`, `removed`, `error`). */
  reason: string;
  /** Every name seen in the match, once each in the order first seen, with its last side (null: a watcher's). */
  players: { name: string; team: Team | null }[];
  /** A game room's seats' account ids seen in the match, ascending; `[]` for a map's room (W36.R1). */
  accounts: number[];
  /**
   * RV-4 (web sprint 39; W39.R2, additive; research 245 §8): the last `roundOver` the room broadcast and the file
   * recorded, its four fields as the room sent them (`resultOf`); absent when the file recorded none, and in a sidecar
   * written before RV-4.
   */
  result?: ReplayResult;
}

/**
 * A match's result as the room said it at its last round's end: `Room.endRound`'s `roundOver` broadcast (`room.ts`,
 * `const over = { round, winner, wins, matchOver, ... }` and `this.broadcast({ type: 'roundOver', ...over })`), which
 * reaches the recorder through `broadcast`'s `recorder.event`. `winner` is that round's (null: a draw), `wins` the
 * rounds each side has won (`mp_score00` / `mp_score08`, research 91 §18, 2.2), `matchOver` whether the room ended the
 * match there. The room's own words, never recomputed; its `screens` and per-player `stats` are never taken.
 */
export interface ReplayResult { round: number; winner: Team | null; wins: { seal: number; terrorist: number }; matchOver: boolean }

/** The file operations the sidecar uses (`node:fs/promises`'; `ReplayFiles` hands in its own). */
export interface SidecarFs {
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}
/**
 * SA-39's review B1 (the server split; product track): the flags every replay read opens with -- read-only, and where the
 * platform defines them O_NOFOLLOW (a symbolic link planted in a room's directory, say over a `.s2r` to the node key,
 * fails the open, ELOOP) and O_NONBLOCK (a planted FIFO opens at once instead of holding a thread; a regular file ignores
 * it). On a host a game (`s2umatch`) owns its room's directory while the supervisor (`s2uhost`, the key's owner) reads and
 * serves it. Windows defines neither: there the descriptor's regular-file check (`readRegularFile`, `serve.ts`) holds alone.
 */
export const REPLAY_READ_FLAGS: number = constants.O_RDONLY
  | ((constants as unknown as Record<string, number | undefined>)['O_NOFOLLOW'] ?? 0)
  | ((constants as unknown as Record<string, number | undefined>)['O_NONBLOCK'] ?? 0);

/**
 * SA-39's narrow re-check, medium 2, an adaptation: the most bytes a sidecar read takes (1 MiB). A sidecar is a few hundred
 * bytes to a few kilobytes -- its fields, sixteen players' names and account ids (`ReplayFiles`) -- so 1 MiB is far past
 * any the server writes, and small enough that a sweep or a listing over a room's planted files never buffers more.
 */
export const SIDECAR_READ_MAX_BYTES_ADAPTATION = 1024 * 1024;

/**
 * SA-39's review B1: a replay file's bytes, opened with `REPLAY_READ_FLAGS` and read from that descriptor once its fstat
 * says a regular file (a directory, a FIFO, a device refused: EFTYPE). The re-check's medium 2: no larger than
 * `SIDECAR_READ_MAX_BYTES_ADAPTATION` by that fstat (EFBIG, before a byte is read), and read up to the size it gave, never
 * past it (a file grown since is read as it was). A sidecar's read: the index's, `readSidecar`'s and the sweep's.
 */
export async function readRegularFile(path: string): Promise<Uint8Array> {
  const handle = await open(path, REPLAY_READ_FLAGS);
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw Object.assign(new Error(`${path}: not a regular file`), { code: 'EFTYPE' });
    if (st.size > SIDECAR_READ_MAX_BYTES_ADAPTATION) throw Object.assign(new Error(`${path}: past the sidecar bound`), { code: 'EFBIG' });
    const buf = new Uint8Array(st.size);
    let at = 0;
    while (at < buf.byteLength) {
      const { bytesRead } = await handle.read(buf, at, buf.byteLength - at, at);
      if (bytesRead === 0) break;                                // shrunk since its fstat: what is there
      at += bytesRead;
    }
    return buf.subarray(0, at);
  } finally {
    await handle.close();
  }
}

const NODE_FS: SidecarFs = { readFile: readRegularFile, writeFile, rename, unlink };

/** `REPLAY_ID_PLACEHOLDER`'s id of a replay's path relative to `REPLAYS_DIR` ('/' between the parts). */
export function replayId(relPath: string): string {
  return createHash('sha256').update(relPath, 'utf8').digest('hex').slice(0, REPLAY_ID_PLACEHOLDER);
}

/** The sidecar's path beside a `.s2r`: `<file>.json`. */
export function sidecarPath(file: string): string {
  return `${file}.json`;
}

/**
 * Writes the sidecar of `file` (a closed `.s2r`) whole: through `<file>.json.tmp` and a rename, so a reader never sees
 * half of one. A failure removes the `.tmp` (a failure to remove it is ignored) and rethrows.
 */
export async function writeSidecar(file: string, meta: ReplaySidecar, fs: SidecarFs = NODE_FS): Promise<void> {
  const done = sidecarPath(file), tmp = `${done}.tmp`;
  try {
    await fs.writeFile(tmp, new TextEncoder().encode(`${JSON.stringify(meta)}\n`));
    await fs.rename(tmp, done);
  } catch (e) {
    try { await fs.unlink(tmp); } catch { /* none was written, or it cannot go */ }
    throw e;
  }
}

const isString = (v: unknown): v is string => typeof v === 'string';
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/**
 * RV-4: a `ReplayResult` built field by field from a `roundOver` event or a sidecar's `result` -- `round` and each of
 * `wins` a whole count, `winner` a side or null, `matchOver` a boolean -- or null for anything else. Nothing else of
 * `v` is carried (W36.R1: never a field copied whole).
 */
export function resultOf(v: unknown): ReplayResult | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const wins = r['wins'];
  if (!wins || typeof wins !== 'object' || Array.isArray(wins)) return null;
  const w = wins as Record<string, unknown>;
  const round = r['round'], winner = r['winner'], seal = w['seal'], terrorist = w['terrorist'], matchOver = r['matchOver'];
  if (!isCount(round) || !(winner === null || winner === 'seal' || winner === 'terrorist') || !isCount(seal) || !isCount(terrorist)
    || typeof matchOver !== 'boolean') return null;
  return { round, winner, wins: { seal, terrorist }, matchOver };
}

/**
 * The sidecar of `file`, or null: none, not JSON, or not a sidecar's shape (a field missing or of another kind). RV-4's
 * `result` is optional: absent (a sidecar written before it, or a file that recorded no `roundOver`) or of another shape,
 * the sidecar reads with none -- an unreadable sidecar would also leave its replay unlisted and never swept
 * (`./retention`), which an optional field must not cost.
 */
export async function readSidecar(file: string, fs: SidecarFs = NODE_FS): Promise<ReplaySidecar | null> {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(await fs.readFile(sidecarPath(file))));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const team = (t: unknown): boolean => t === null || t === 'seal' || t === 'terrorist';
  const ok = isString(s['id']) && REPLAY_ID_PATTERN.test(s['id']) && isString(s['room'])
    && (s['kind'] === 'solo' || s['kind'] === 'dedicated' || s['kind'] === 'game') && isString(s['map']) && isString(s['rules'])
    && (s['gameType'] === null || isString(s['gameType'])) && isString(s['startedAt']) && isString(s['endedAt'])
    && isCount(s['ticks']) && isCount(s['bytes']) && isString(s['reason'])
    && Array.isArray(s['players']) && s['players'].every((p: unknown) => !!p && typeof p === 'object' && isString((p as { name?: unknown }).name) && team((p as { team?: unknown }).team))
    && Array.isArray(s['accounts']) && s['accounts'].every(isCount);
  if (!ok) return null;
  const result = resultOf(s['result']);
  // Keep a readable sidecar indexed even if an optional field was damaged.
  const v = s['variant'], revision = s['mapRevision'];
  const variant = isMapVariant(v) && (v !== 'xmas' || s['map'] === CROSSROADS_XMAS.stem) ? v : undefined;
  return {
    id: s['id'] as string, room: s['room'] as string, kind: s['kind'] as ReplaySidecar['kind'], map: s['map'] as string,
    ...(variant ? { variant } : {}),
    ...(variant === 'xmas' && typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision) ? { mapRevision: revision } : {}),
    rules: s['rules'] as Rules, gameType: s['gameType'] as string | null, startedAt: s['startedAt'] as string, endedAt: s['endedAt'] as string,
    ticks: s['ticks'] as number, bytes: s['bytes'] as number, reason: s['reason'] as string,
    players: (s['players'] as { name: string; team: Team | null }[]).map((p) => ({ name: p.name, team: p.team })),
    accounts: [...(s['accounts'] as number[])],
    ...(result ? { result } : {}),
  };
}
