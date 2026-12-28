import { rmdirSync } from 'node:fs';
import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { REPLAY_EXTENSION } from './format';
import { readRegularFile, readSidecar, sidecarPath, type SidecarFs } from './sidecar';

/**
 * Retention of the server's recordings (web sprint 36, PT-25; spec 4.9; W36.R3; research 245 §3; review focus 2;
 * web sprint 38, RE-8: research 245 §7).
 *
 * REPLAY_ADAPTATION (`./format`): a replay instrument with no original in SOCOM II -- the game keeps no match -- so
 * nothing here is read from the disc or the decompilation, and nothing here changes a game value or behaviour (PT.R3).
 * The budget and the days are `REPLAYS_BUDGET_MB` and `REPLAYS_KEEP_DAYS` (`./files`: their defaults the owner's
 * `REPLAYS_BUDGET_MB_OWNER` and `REPLAYS_KEEP_DAYS_PLACEHOLDER`). LATER 900: a default budget is bounded by the disk
 * (`./diskBound`): the caller's `bound`, asked once a pass after the walk, gives the budget the pass trims to.
 *
 * `sweep` walks `<dir>/<room>/` (`ReplayFiles`' layout, research 240 §6) and judges each closed `.s2r` by its sidecar
 * (`<file>.s2r.json`, W36.R1), never by opening a replay:
 * 1. A sidecar whose `.s2r` is gone -- an orphan, what a crash between the two deletes below leaves -- is removed
 *    (its `.s2r`'s absence re-checked first).
 * 2. **The days**: every replay whose `endedAt` is more than `keepDays` before `now` is deleted.
 * 3. **The budget**: then, while the sizes of the closed `.s2r` left exceed `budgetMb` (MB = 2^20 bytes; a sidecar's
 *    own bytes not counted), the oldest by `endedAt` (the path breaks a tie) is deleted.
 *    A replay is deleted `.s2r` first, then its sidecar: a crash between leaves an orphan sidecar (step 1 of the next
 *    sweep).
 * 4. A room's directory left empty is removed (`rmdirSync`: non-recursive, so a directory a recorder has just written
 *    a `.part` into is never removed). A recorder's first flush is `mkdir` + `appendFile`, both asynchronous
 *    (`./files` `AppendQueue`), so the removal can fall between the two; the recorder's append then finds no directory
 *    (ENOENT) and makes it again, once, and writes on. `dir` itself is never removed.
 *
 * **RE-8: a `.s2r` without a sidecar** (an orphan: its sidecar failed to be written, PT-24) is judged as any replay --
 * counted against the budget and deleted by either rule in its turn -- with its file's mtime standing for the
 * `endedAt` it lacks (the `.s2r` is written at the close, so its mtime is the close's instant, the time a sidecar's
 * `endedAt` holds; research 245 §7). It is deleted alone (it has no sidecar). Never one being written: a `.s2r` whose
 * sidecar is mid-rename (`.s2r.json.tmp` beside it) or whose `.part` is still beside it, one `live` names (its
 * recorder still finishing: `ReplayFiles`' own), or one whose sidecar has landed since the walk (re-checked before
 * the delete).
 *
 * **RE-8: a stale `.part`** -- one `live` does not name (no recorder of this process writes it) and whose mtime is
 * more than `REPLAYS_PART_STALE_PLACEHOLDER` before `now` -- is deleted, and said in the sweep's line. A live one is
 * never touched however old its mtime: a room steps, and so flushes, only while someone is in it.
 *
 * **RE-8: a bounded pass.** A sweep is one pass of a walk that `SweepState` carries on from pass to pass: each pass
 * visits at most `cap` entries (`REPLAYS_SWEEP_CAP_PLACEHOLDER`; a directory's listing and each file judged are one
 * each), deletes at most `cap` replays and re-stats at most `cap` known ones (below), so two passes in a row stay
 * within the stop's `REPLAYS_IDLE_LIMIT_MS` (research 245 §7 has the measures). The rules act on every replay the state
 * knows -- the ones the walk has judged, and the ones `ReplayFiles` notes as it finishes them -- and a partial knowledge
 * never deletes a replay the whole walk would keep (the age rule is per replay; the budget's oldest-first, run over a
 * subset, deletes only replays it would also delete over the whole). That holds while what is known still exists: a
 * replay deleted from outside (the operator's shell) stays known until its room is listed again. So before the budget
 * deletes, the replays it would keep are re-stat'ed newest first until those found exceed the budget (at most `cap`),
 * and one gone leaves the total (the RE-8 review), as does one whose stat fails otherwise, kept and said (the
 * re-review). None is made once the age rule has used the pass's deletes. Beyond `cap` such stats an outside deletion
 * is still counted until its room's next listing, a round at most: the budget may then take older replays the whole
 * sweep would keep.
 * Without a state a sweep is a fresh walk, still bounded.
 *
 * **Never touched** (review focus 2), each reported in `over` with its reason and never counted against the budget: a
 * `.part` not stale (a recording still open, or a stopped one's not yet past its limit: the operator's), a `.tmp` (a
 * gzip or a sidecar mid-rename), a `.s2r` being finished (above), a `.s2r` with a sidecar that does not read or whose
 * `endedAt` is no date, and any other file. **A single `.s2r` larger than the whole budget** is spared by the budget
 * rule (never deleted to make room: review focus 2), not counted against it and reported in `over`; the age rule
 * deletes it past `keepDays` like any replay (W36.R7, the controller's, 2026-10-08). A delete the disk refuses keeps
 * its file, reported, and out of the budget's total, so it never costs another replay (PT-25 review); the sweep goes
 * on to the next oldest. A sidecar's `endedAt` is read strictly (`isoMs`, the form the server writes). One in the
 * future can only come from before a setback of the clock, so in real time it predates every replay recorded since
 * (W36.R8, the controller's, 2026-10-08): the budget takes it as the oldest -- ahead of every real one, a tie among
 * such broken by the path -- and the age rule leaves it to the clock (its real age is unknown): it ages once `now`
 * passes its `endedAt`. An orphan's mtime in the future is read the same way. One line is logged a sweep, and only when
 * something was deleted, is over, or a kept replay has no sidecar.
 */

/**
 * The most a sweep's pass does (RE-8): directory entries visited -- a directory's listing, and each file judged, one
 * each -- and, apart, replays deleted and known replays re-stat'ed. A chosen bound with no original
 * (REPLAY_ADAPTATION): a pass of 2,000 entries (about 1,000 replays and their sidecars) took 0.42-0.53 s on a development
 * host, 0.62-0.92 s when it also deleted 2,000 replays, and 1.19-1.67 s when the budget re-stat'ed 2,000 known
 * replays and then deleted, against 6.0 s for one whole walk of 12,000 (research 245 §7, a scratch measure;
 * `replaySweepBound.test.ts` holds the bound). So two passes stay under a third of the stop's `REPLAYS_IDLE_LIMIT_MS`
 * (10 s), while a walk of 12,000 replays takes 13 passes (13 finishes).
 * Settles: a measure of the hosted box's disk, or the owner's row on the retention. [placeholder]
 */
export const REPLAYS_SWEEP_CAP_PLACEHOLDER = 2000;
/**
 * How old (ms, by its mtime) a `.part` no recorder of this process writes must be before the sweep deletes it (RE-8):
 * a day. A chosen limit with no original (REPLAY_ADAPTATION): a dead process's `.part` holds a match up to the crash,
 * readable (research 240 §6), and the sweep's line names it at each sweep for a day before it goes, the operator's
 * window to keep it. A live recording's `.part` is never judged by it. Settles: the owner's row on the retention.
 * [placeholder]
 */
export const REPLAYS_PART_STALE_PLACEHOLDER = 86_400_000;

/** The file operations a sweep uses (`node:fs`'; `ReplayFiles` hands in its own, a test an in-memory one). */
export interface RetentionFs {
  /** The entries of a directory, each a directory or not. */
  list(dir: string): Promise<{ name: string; dir: boolean }[]>;
  /** A file's size in bytes. */
  size(path: string): Promise<number>;
  /** A file's size and its modification time (ms since the epoch): an orphan's age and a `.part`'s (RE-8). */
  stat(path: string): Promise<{ size: number; mtimeMs: number }>;
  readFile(path: string): Promise<Uint8Array>;
  unlink(path: string): Promise<void>;
  /** Removes an empty directory; throws on one that is not (ENOTEMPTY). */
  rmdirSync(path: string): void;
}
export const NODE_RETENTION_FS: RetentionFs = {
  list: async (dir) => (await readdir(dir, { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })),
  size: async (path) => (await stat(path)).size,
  stat: async (path) => { const s = await stat(path); return { size: s.size, mtimeMs: s.mtimeMs }; },
  // SA-39's narrow re-check, medium 2: a sidecar is read regular and bounded (`readRegularFile`): a game's room may hold a
  // link to /dev/zero or a FIFO named as one
  readFile: readRegularFile, unlink, rmdirSync,
};

export interface SweepOptions {
  /** `REPLAYS_BUDGET_MB`: the megabytes (2^20 bytes) of closed `.s2r` kept. */
  budgetMb: number;
  /** `REPLAYS_KEEP_DAYS`: the days after its `endedAt` a replay is kept. */
  keepDays: number;
  /** The clock, in milliseconds since the epoch (`Date.now()`; a test's fixed one). */
  now: number;
  fs?: Partial<RetentionFs>;
  log?: (line: string) => void;
  /** The walk carried from pass to pass (RE-8); absent, a fresh one (a sweep from the top, still bounded by `cap`). */
  state?: SweepState;
  /** The entries a pass visits and the replays it deletes, at most each (RE-8); absent, `REPLAYS_SWEEP_CAP_PLACEHOLDER`. */
  cap?: number;
  /** A `.s2r` (`<room>/<name>.s2r`) a recorder of this process is writing or finishing: never deleted, nor its `.part`. */
  live?: (rel: string) => boolean;
  /** How old a `.part` not live must be before it is deleted (ms); absent, `REPLAYS_PART_STALE_PLACEHOLDER`. */
  partStaleMs?: number;
  /**
   * LATER 900: the budget (MB) this pass trims to, asked once after the walk -- before any delete -- with the bytes of the
   * closed replays it counts (every one known but those spared, `spareAboveMb`); held to 0..`budgetMb`. Absent, or one
   * that throws: `budgetMb`. `./diskBound`'s `DiskBound.bound` for a default budget (`./files` `defaultBudgetSweep`);
   * never for a set one.
   */
  bound?: (countedBytes: number) => Promise<number> | number;
  /**
   * The size (MB) past which a single replay is spared by the budget rule -- not counted, never deleted to make room
   * (W36.R7); the age rule still takes it. Absent: `budgetMb`, as before -- a set budget's sweep passes none. LATER 900,
   * R3139: a default budget's sweep passes today's 2048 MB (`./files` `REPLAYS_DEFAULT_SPARE_MB_RULING`, by
   * `defaultBudgetSweep`), so with R3136's floor under its bound a pass deletes only what today's 2048 MB pass would.
   */
  spareAboveMb?: number;
}
/** A file the sweep left alone, and why. */
export interface SweepOver { file: string; reason: string }
/**
 * What a sweep did, each path relative to `dir` with '/' between the parts: `kept`, the closed `.s2r` it knows and
 * keeps (sorted); `deleted`, in the order removed -- what the walk removed (orphan sidecars, stale `.part`s), then each
 * replay's `.s2r` and sidecar, then the directories emptied (`<room>/`); `over`, what it never touches, with the reason
 * (sorted by file).
 */
export interface SweepResult { kept: string[]; deleted: string[]; over: SweepOver[] }

export const MB = 1024 * 1024;
export const DAY_MS = 86_400_000;
const SIDECAR = `${REPLAY_EXTENSION}.json`;

/**
 * A sidecar's `endedAt` as milliseconds, read strictly (PT-25 review): only the form the server writes,
 * `Date.prototype.toISOString`'s `YYYY-MM-DDTHH:mm:ss.sssZ`, and only a real instant (it writes itself back the
 * same); anything else -- a date alone, an offset, no milliseconds, a 30th of February -- null.
 */
export function isoMs(text: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) && new Date(ms).toISOString() === text ? ms : null;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const isGone = (e: unknown): boolean => !!e && typeof e === 'object' && (e as { code?: unknown }).code === 'ENOENT';
const roomOf = (rel: string): string => rel.slice(0, rel.indexOf('/'));

/**
 * A closed replay the sweep knows: `ended` its sidecar's `endedAt`, or an orphan's mtime (RE-8); `size` its `.s2r`'s
 * bytes; `orphan`, no sidecar (deleted alone, and only when not being written).
 */
export interface KnownReplay { rel: string; path: string; ended: number; size: number; orphan: boolean }

/**
 * The walk a sweep carries on from pass to pass (RE-8), and what it knows: `ReplayFiles` holds one for its
 * `REPLAYS_DIR`. `known` holds every closed replay judged by the walk or noted by its writer; a room's listing drops
 * what it no longer holds, and the top's listing the rooms gone.
 */
export class SweepState {
  /** The closed replays known, by `<room>/<name>.s2r`. */
  readonly known = new Map<string, KnownReplay>();
  /** The known replays of each room. */
  private readonly byRoom = new Map<string, Set<string>>();
  /** A room's entries at its last listing, less the files the sweep has removed from it since. */
  readonly left = new Map<string, number>();
  /** The rooms of the round in progress (the top's listing, sorted), or null: the next pass lists the top. */
  rooms: string[] | null = null;
  /** The next room of `rooms` to list. */
  roomAt = 0;
  /** The room being walked: its listing, sorted, and the next entry to judge. */
  room: { name: string; names: string[]; set: Set<string>; at: number } | null = null;
  /** The last pass's work: the entries it visited (listings included). */
  visited = 0;
  /** The last pass's re-stats of known replays before the budget deletes (the RE-8 review; at most `cap`). */
  restated = 0;
  /** Whether the last pass ended a round: every entry of `REPLAYS_DIR` judged once since the round's top listing. */
  roundDone = false;

  /** A replay its writer has just finished (`ReplayFiles`): known at once, before the walk reaches its room. */
  note(rel: string, path: string, ended: number, size: number, orphan: boolean): void {
    this.known.set(rel, { rel, path, ended, size, orphan });
    const room = roomOf(rel);
    let set = this.byRoom.get(room);
    if (!set) this.byRoom.set(room, (set = new Set()));
    set.add(rel);
  }
  forget(rel: string): void {
    this.known.delete(rel);
    this.byRoom.get(roomOf(rel))?.delete(rel);
  }
  /** A room listed again: what it no longer holds is forgotten. */
  listed(room: string, names: ReadonlySet<string>, entries: number): void {
    this.left.set(room, entries);
    for (const rel of [...(this.byRoom.get(room) ?? [])]) if (!names.has(rel.slice(room.length + 1))) this.forget(rel);
  }
  /** The top listed again: the rooms gone are forgotten. */
  roomsAre(rooms: ReadonlySet<string>): void {
    for (const room of [...this.byRoom.keys()]) if (!rooms.has(room)) this.dropRoom(room);
    for (const room of [...this.left.keys()]) if (!rooms.has(room)) this.left.delete(room);
  }
  dropRoom(room: string): void {
    for (const rel of this.byRoom.get(room) ?? []) this.known.delete(rel);
    this.byRoom.delete(room);
    this.left.delete(room);
  }
  /** `REPLAYS_DIR` gone: nothing is known. */
  reset(): void {
    this.known.clear();
    this.byRoom.clear();
    this.left.clear();
    this.rooms = null;
    this.room = null;
    this.roomAt = 0;
  }
}

/** A known replay as the rules judge it this pass: `future`, an `endedAt` after `now` (W36.R8); `oversized` (W36.R7). */
interface Candidate extends KnownReplay { future: boolean; oversized: boolean }

/**
 * Sweeps `dir` once -- one bounded pass -- by the rules above. Resolves to what it did; a `dir` that does not exist is
 * an empty sweep; a failure to list `dir` itself rejects (the caller logs it), any other failure is reported in `over`
 * and the sweep goes on.
 */
export async function sweep(dir: string, opts: SweepOptions): Promise<SweepResult> {
  // Each operation called on the object handed in (a class's methods, `this` kept), else node's.
  const given: Partial<RetentionFs> = opts.fs ?? {}, node = NODE_RETENTION_FS;
  const fs: RetentionFs = {
    list: (d) => (given.list ? given.list(d) : node.list(d)),
    size: (p) => (given.size ? given.size(p) : node.size(p)),
    stat: (p) => (given.stat ? given.stat(p) : node.stat(p)),
    readFile: (p) => (given.readFile ? given.readFile(p) : node.readFile(p)),
    unlink: (p) => (given.unlink ? given.unlink(p) : node.unlink(p)),
    rmdirSync: (p) => (given.rmdirSync ? given.rmdirSync(p) : node.rmdirSync(p)),
  };
  // `readSidecar` reads only; the writing half is never called by a sweep.
  const never = (): Promise<never> => Promise.reject(new Error('a sweep never writes'));
  const sideFs: SidecarFs = { readFile: (p) => fs.readFile(p), writeFile: never, rename: never, unlink: never };
  const cutoff = opts.now - opts.keepDays * DAY_MS;
  // W36.R7: one larger than this is spared by the budget (LATER 900, R3139: a default budget's sweep passes today's 2048)
  const spareMb = opts.spareAboveMb ?? opts.budgetMb, spare = spareMb * MB;
  const cap = opts.cap ?? REPLAYS_SWEEP_CAP_PLACEHOLDER;
  const partStale = opts.partStaleMs ?? REPLAYS_PART_STALE_PLACEHOLDER;
  const live = opts.live ?? (() => false);
  const state = opts.state ?? new SweepState();
  const kept: string[] = [], deleted: string[] = [], over: SweepOver[] = [];
  const counts = { orphans: 0, age: 0, budget: 0, parts: 0 };
  /** The rooms this pass listed or removed a file from: the ones whose emptiness it checks. */
  const touched = new Set<string>();
  const removedFrom = (rel: string): void => {
    const room = roomOf(rel);
    touched.add(room);
    if (state.room?.name === room) state.room.set.delete(rel.slice(room.length + 1));   // the walk passes it by
    const n = state.left.get(room);
    if (n !== undefined) state.left.set(room, n - 1);
  };

  // ---- The walk: at most `cap` entries, carried on from the last pass; a round's end ends the pass. ----
  state.visited = 0;
  state.restated = 0;
  state.roundDone = false;
  while (state.visited < cap) {
    if (state.rooms === null) {                                  // a round begins: the top listed
      state.visited++;
      let top: { name: string; dir: boolean }[];
      try {
        top = await fs.list(dir);
      } catch (e) {
        if (isGone(e)) { state.reset(); return { kept, deleted, over }; }
        throw e;
      }
      state.rooms = top.filter((e) => e.dir).map((e) => e.name).sort();
      state.roomAt = 0;
      state.room = null;
      state.roomsAre(new Set(state.rooms));
      continue;
    }
    if (state.room === null || state.room.at >= state.room.names.length) {
      state.room = null;
      if (state.roomAt >= state.rooms.length) {                // the round is done: the next pass lists the top again
        state.rooms = null;
        state.roundDone = true;
        break;
      }
      const room = state.rooms[state.roomAt++]!;
      state.visited++;
      let entries: { name: string; dir: boolean }[];
      try {
        entries = await fs.list(join(dir, room));
      } catch (e) {
        if (!isGone(e)) over.push({ file: `${room}/`, reason: `not listed: ${messageOf(e)}` });
        state.dropRoom(room);
        continue;
      }
      const names = entries.filter((e) => !e.dir).map((e) => e.name).sort();
      const set = new Set(names);
      state.listed(room, set, entries.length);
      touched.add(room);
      state.room = { name: room, names, set, at: 0 };
      continue;
    }
    const { name: room, names, set } = state.room;
    const name = names[state.room.at++]!;
    state.visited++;
    await judge(room, name, set);
  }

  // ---- The rules, over every replay known: at most `cap` deletes. ----
  const candidates: Candidate[] = [...state.known.values()].map((k) => ({ ...k, future: k.ended > opts.now, oversized: k.size > spare }));
  // Oldest first: a future-dated one ahead of every real one (W36.R8), the futures among themselves by path alone
  // (their dates say nothing of their real order); the rest by `endedAt`, the path breaking a tie.
  const byPath = (a: Candidate, b: Candidate): number => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);
  candidates.sort((a, b) => (a.future !== b.future ? (a.future ? -1 : 1) : a.future ? byPath(a, b) : a.ended - b.ended || byPath(a, b)));
  // LATER 900: the budget this pass trims to -- `budgetMb`, or the caller's bound of it (a default bounded by the disk),
  // asked with the bytes counted before any delete, so its free space and these bytes are one moment's.
  let trimMb = opts.budgetMb;
  if (opts.bound) {
    let counted = 0;
    for (const c of candidates) if (!c.oversized) counted += c.size;
    try {
      const b = await opts.bound(counted);
      if (Number.isFinite(b)) trimMb = Math.max(0, Math.min(opts.budgetMb, b));
    } catch { /* the bound's own trouble (it says its own): the budget stands */ }
  }
  const trim = trimMb * MB;
  const gone = new Set<Candidate>(), refused = new Set<Candidate>();
  let deletes = 0;
  /** One replay deleted (`.s2r` first, then its sidecar); false when refused or spared (reported in `over`). */
  const drop = async (c: Candidate): Promise<boolean> => {
    deletes++;
    if (c.orphan) {
      // Re-checked at the delete: never one being written, nor one whose sidecar has landed since the walk.
      if (live(c.rel)) { refused.add(c); over.push({ file: c.rel, reason: 'being finished (its recorder is live): judged at a later sweep' }); return false; }
      try {
        await fs.stat(sidecarPath(c.path));
        refused.add(c);
        state.forget(c.rel);                                     // the walk judges it with its sidecar next time
        over.push({ file: c.rel, reason: 'its sidecar written since the walk: judged at a later sweep' });
        return false;
      } catch (e) {
        if (!isGone(e)) { refused.add(c); over.push({ file: c.rel, reason: `its sidecar not checked: ${messageOf(e)}` }); return false; }
      }
    }
    if (!(await remove(c.path, c.rel, 'replay'))) { refused.add(c); return false; }
    gone.add(c);
    state.forget(c.rel);
    removedFrom(c.rel);
    if (!c.orphan && (await remove(sidecarPath(c.path), `${c.rel}.json`, 'sidecar'))) removedFrom(`${c.rel}.json`);
    return true;
  };

  // The days first, over every replay known -- one larger than the whole budget too (W36.R7).
  for (const c of candidates) {
    if (deletes >= cap) break;
    if (c.ended < cutoff && (await drop(c))) counts.age++;
  }
  // A file larger than the whole budget left by the days: spared by the budget, not counted against it, and said.
  for (const c of candidates) {
    if (c.oversized && !gone.has(c) && !refused.has(c)) {
      over.push({ file: c.rel, reason: `larger than the whole budget (${c.size} bytes > ${spareMb} MB): spared by the budget, the operator's` });
    }
  }
  // Then the budget, over what is left: the oldest first, while the closed .s2r exceed it.
  // A delete refused (by the days or here) takes its file out of the total: it never costs another replay.
  let total = 0;
  for (const c of candidates) if (!gone.has(c) && !refused.has(c) && !c.oversized) total += c.size;
  // The RE-8 review: what `known` holds may have been deleted from outside (the operator's shell) since its room was
  // walked. Before the budget deletes anything, the replays it would keep are re-stat'ed, newest first, until those
  // found exceed the budget -- at most `cap` stats -- and one gone is forgotten and leaves the total. The deletes are
  // then the whole sweep's (the kept ones are the newest whose sizes fit), so long as the replays kept fit in `cap`
  // stats; beyond that, an outside deletion is counted until its room's next listing (a round at most). A stat that
  // fails otherwise (EACCES) takes its file out of the total, kept and said, as the walk leaves a `.s2r` it cannot size
  // uncounted and as a refused delete never costs another replay (the re-review). Skipped once the age rule has used the
  // pass's deletes: the budget could delete nothing more this pass.
  if (total > trim && deletes < cap) {
    let found = 0;
    for (let i = candidates.length - 1; i >= 0 && found <= trim && state.restated < cap; i--) {
      const c = candidates[i]!;
      if (c.oversized || gone.has(c) || refused.has(c)) continue;
      state.restated++;
      try {
        found += (await fs.stat(c.path)).size;
      } catch (e) {
        if (isGone(e)) {
          gone.add(c);                                          // gone from outside: neither counted nor deleted
          state.forget(c.rel);
        } else {
          refused.add(c);                                       // not checked: kept, out of the total, said
          over.push({ file: c.rel, reason: `not sized: ${messageOf(e)}` });
        }
        total -= c.size;
      }
    }
  }
  for (const c of candidates) {
    if (total <= trim || deletes >= cap) break;
    if (c.oversized || gone.has(c) || refused.has(c)) continue;
    if (await drop(c)) counts.budget++;
    total -= c.size;                                            // deleted, or refused: either way out of the total
  }
  // A refused one and an oversized one are in `over`.
  const keptOnes = candidates.filter((c) => !gone.has(c) && !refused.has(c) && !c.oversized);
  for (const c of keptOnes) kept.push(c.rel);
  kept.sort();

  // A room left empty goes (never `dir`): synchronous and non-recursive, so never one a recorder has written into since.
  for (const room of [...touched].sort()) {
    if (state.left.get(room) !== 0) continue;
    try {
      fs.rmdirSync(join(dir, room));
      deleted.push(`${room}/`);
      state.dropRoom(room);
    } catch { /* written into since, or already gone: it stays for now */ }
  }

  over.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const orphansKept = keptOnes.filter((c) => c.orphan).map((c) => c.rel).sort();
  if (deleted.length || over.length || orphansKept.length) {
    const replays = counts.age + counts.budget;
    const keptBytes = keptOnes.reduce((n, c) => n + c.size, 0);
    const parts = [
      `replay: retention: deleted ${replays} replays (${counts.age} by age, ${counts.budget} by budget)`
        + `${counts.orphans ? ` and ${counts.orphans} orphan sidecars` : ''}`
        + `${counts.parts ? ` and ${counts.parts} stale .part (no recording open, older than ${hours(partStale)} h)` : ''}`
        + `${deleted.length ? `: ${deleted.join(', ')}` : ''}`,
      `kept ${kept.length} (${(keptBytes / MB).toFixed(1)} of ${trimMb} MB${trimMb < opts.budgetMb ? `, bounded by the disk from ${opts.budgetMb} MB` : ''}, ${opts.keepDays} days)`,
    ];
    if (orphansKept.length) parts.push(`without a sidecar (counted, aged by the file's mtime): ${orphansKept.join(', ')}`);
    if (over.length) parts.push(`not touched: ${over.map((o) => `${o.file} (${o.reason})`).join('; ')}`);
    opts.log?.(parts.join('; '));
  }
  return { kept, deleted, over };

  /** One entry of a room's listing judged: a `.part`, a `.tmp`, a sidecar, a `.s2r`, or another file. */
  async function judge(room: string, name: string, names: ReadonlySet<string>): Promise<void> {
    const rel = `${room}/${name}`, path = join(dir, room, name);
    if (!names.has(name)) return;                               // removed by this sweep since the room was listed
    if (name.endsWith('.part')) {
      if (live(rel.slice(0, -'.part'.length))) { over.push({ file: rel, reason: 'a .part: its recording open now' }); return; }
      let mtimeMs: number;
      try {
        ({ mtimeMs } = await fs.stat(path));
      } catch (e) {
        if (!isGone(e)) over.push({ file: rel, reason: `a .part not checked: ${messageOf(e)}` });
        return;
      }
      if (opts.now - mtimeMs > partStale) {
        if (await remove(path, rel, 'part')) { counts.parts++; removedFrom(rel); }
      } else {
        over.push({ file: rel, reason: `a .part, no recording open: swept once older than ${hours(partStale)} h (the operator's until then)` });
      }
    } else if (name.endsWith('.tmp')) {
      over.push({ file: rel, reason: 'a .tmp: mid-rename' });
    } else if (name.endsWith(SIDECAR)) {
      const replay = name.slice(0, -'.json'.length);
      if (names.has(replay)) return;                            // judged with its .s2r
      // An orphan sidecar: re-checked, since a listing taken while a file is renamed in may miss it.
      try {
        await fs.size(join(dir, room, replay));
        return;                                                 // its .s2r is there after all: the next sweep judges it
      } catch (e) {
        if (!isGone(e)) { over.push({ file: rel, reason: `its .s2r not checked: ${messageOf(e)}` }); return; }
      }
      if (await remove(path, rel, 'sidecar')) { counts.orphans++; removedFrom(rel); }
    } else if (name.endsWith(REPLAY_EXTENSION)) {
      if (names.has(`${name}.json`)) {
        let size: number;
        try {
          size = await fs.size(path);                           // first: a file gone since the listing is passed by
        } catch (e) {
          state.forget(rel);
          if (!isGone(e)) over.push({ file: rel, reason: `not sized: ${messageOf(e)}` });
          return;
        }
        const side = await readSidecar(path, sideFs);
        if (!side) { state.forget(rel); over.push({ file: rel, reason: 'sidecar unreadable: unlisted, the operator\'s' }); return; }
        const ended = isoMs(side.endedAt);
        if (ended === null) { state.forget(rel); over.push({ file: rel, reason: 'the sidecar\'s endedAt is not a date in the form the server writes: unread' }); return; }
        state.note(rel, path, ended, size, false);
        return;
      }
      // RE-8: no sidecar. Being finished -- its sidecar mid-rename, its .part still beside it, its recorder live -- it
      // waits; else an orphan, judged by its file's mtime. Only an orphan's knowledge is forgotten here: a listing taken
      // between `finish`'s rename and its `unlink(part)` is stale once the writer notes the replay by its sidecar
      // (files.ts, `retention.note`), and that note is kept, so the budget counts it at once (LATER 34).
      if (names.has(`${name}.json.tmp`) || names.has(`${name}.part`) || live(rel)) {
        if (state.known.get(rel)?.orphan) state.forget(rel);
        over.push({ file: rel, reason: 'being finished (no sidecar yet): judged at a later sweep' });
        return;
      }
      let st: { size: number; mtimeMs: number };
      try {
        st = await fs.stat(path);
      } catch (e) {
        state.forget(rel);
        if (!isGone(e)) over.push({ file: rel, reason: `not sized: ${messageOf(e)}` });
        return;
      }
      state.note(rel, path, st.mtimeMs, st.size, true);
    } else {
      over.push({ file: rel, reason: 'not a replay\'s file' });
    }
  }

  /** One file removed: true when it is gone (a file already gone counts); false, reported in `over`, when refused. */
  async function remove(path: string, rel: string, kind: 'replay' | 'sidecar' | 'part'): Promise<boolean> {
    try {
      await fs.unlink(path);
    } catch (e) {
      if (!isGone(e)) {
        const why = { replay: 'not counted against the budget', sidecar: 'an orphan sidecar for the next sweep', part: 'a stale .part for the next sweep' }[kind];
        over.push({ file: rel, reason: `delete refused (${why}): ${messageOf(e)}` });
        return false;
      }
    }
    deleted.push(rel);
    return true;
  }
}

/** A span in hours, for the log (`REPLAYS_PART_STALE_PLACEHOLDER`'s 24). */
function hours(ms: number): string {
  return String(Math.round((ms / 3_600_000) * 100) / 100);
}
