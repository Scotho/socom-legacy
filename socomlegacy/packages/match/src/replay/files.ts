import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { BodyState, CraneWire, DoorWire, EnvWire, HostageWire, ServerEvent, Team } from '../../../viewer/src/sim';
import { REPLAY_EXTENSION, type ReplayHeader, type ReplayPlayer, type ReplayRefusal, type ReplayRewind } from './format';
import { DiskBound, NODE_DISK_STATFS, type DiskStatFs } from './diskBound';
import { FileRecorder, type RoomRecorder } from './recorder';
import { isoMs, NODE_RETENTION_FS, sweep, SweepState, type RetentionFs, type SweepOptions } from './retention';
import { replayId, resultOf, writeSidecar, type ReplayResult, type ReplaySidecar } from './sidecar';
import { WriteTimer } from '../memoryLine';

/**
 * The server's recordings on disk (web sprint 33, PT-04; spec 4.2 and 4.9; research 240 §6): `REPLAYS_DIR`.
 *
 * REPLAY_ADAPTATION (`./format`): a replay instrument with no original in SOCOM II; nothing here changes a game value
 * or behaviour (PT.R3). A recording is `<dir>/<room key, safe>/<startedAt, ':' as '-'>.s2r`: appended as `.s2r.part`
 * at each flush while open, and at the close gzipped whole into `.s2r` (through a `.s2r.tmp` and a rename, so a `.s2r`
 * is always complete) with the `.part` removed. The gzip runs off the tick (`zlib.gzip` on libuv's pool), so an hour's
 * file never stalls the rooms' 60 Hz clock. A disk failure stops that one recorder (`FileRecorder.failed`), is logged
 * once, and never reaches the room (PT-02's containment); its `.part` is left as written.
 *
 * The flush off the step (product track): a flush's append is
 * queued (`AppendQueue`: one write in flight a file, the chunks in order behind it, a backlog said once and still
 * queued, past its cap the recording failed -- LATER 630), never a synchronous write on the room's 60 Hz step; a write's error fails the recorder once as a thrown sink
 * did; and the close's finish waits for the queue's drain before the gzip (the seal), so the `.s2r` is byte for byte
 * what the synchronous append made and a recording whose last write failed is never sealed. `idle()` and `pending()`
 * count a close from its drain on.
 *
 * PT-24 (web sprint 36; W36.R1; research 245 §1): each closed `.s2r` gets its sidecar, `<file>.s2r.json`
 * (`./sidecar`), written last -- after the rename to `.s2r` and after the `.part` is gone, so no sidecar ever stands
 * beside a `.part` and every sidecar names a complete `.s2r` (review focus 5). A file whose close failed, or whose
 * `.part` could not be removed, gets none; a sidecar that cannot be written leaves its `.s2r` unlisted (but for the
 * operator's `orphans`, RE-8), logged once, and the sweep counts and ages it by its file's mtime.
 * The retention's budget and days are held here from the environment (`replaysRetentionEnv`); the list endpoint and
 * who may see a replay are PT-26's.
 *
 * PT-25 (web sprint 36; research 245 §3): after each finish that made a `.s2r` (its sidecar written or not), the
 * retention's `sweep` (`./retention`) runs over `dir` with the budget and the days held here -- off the room's tick
 * (on the promise chain after the gzip, never in the close), and serialised: never two at once, and the asks made
 * while one runs give one more sweep after it. The close never waits on a sweep (`pending()` never lists one); `idle()`
 * waits for both. A sweep that fails logs one line; the next finish sweeps again.
 *
 * RE-8 (web sprint 38; research 245 §7): `ReplayFiles` holds the sweep's walk (`SweepState`), so each sweep is one
 * bounded pass carried on from the last, and notes each file it finishes into it -- its sidecar's `endedAt` and size,
 * or, its sidecar not written, the file as an orphan aged from now -- so the budget counts it at once. It also tells
 * the sweep what it is writing (`live`): a recording open, from `open` to its finish, whose `.part` -- or whose `.s2r`
 * still awaiting its sidecar -- the sweep never takes, however long a room has stood empty without a flush.
 *
 * RV-4 (web sprint 39; W39.R2; research 245 §8): the sidecar gains `result`, the last `roundOver` the file recorded (its
 * four fields, `resultOf`), gathered by `SegmentRecorder` as it records; a file that recorded none gets no `result`.
 */

/**
 * REPLAYS_BUDGET_MB_OWNER (LATER 900): `REPLAYS_BUDGET_MB`'s default, the megabytes of closed replays a box keeps (PT-25 sweeps
 * the oldest past it). A size with no original (REPLAY_ADAPTATION, product track): the owner's setting, in place of the
 * spec's 2048 (4.9; W36.R3; `REPLAYS_BUDGET_MB_PLACEHOLDER` until 2026-12-17, research 245 §2). A set
 * `REPLAYS_BUDGET_MB` always wins over it; this default alone is bounded at each sweep by the disk's free space less
 * `REPLAYS_DISK_MARGIN_MB_ADAPTATION` (`./diskBound`), so a small box never runs short for its replays -- never below
 * `REPLAYS_DISK_FLOOR_MB_RULING`, today's 2048 (R3136), so no box keeps fewer replays than before.
 */
export const REPLAYS_BUDGET_MB_OWNER = 8192;
/**
 * REPLAYS_DEFAULT_SPARE_MB_RULING (R3139, the main controller's ruling of 2026-12-17 on reader A's F3, reading (i): "For
 * the DEFAULT (REPLAYS_BUDGET_MB unset), W36.R7's spare threshold STAYS AT 2048 MB, whatever the budget grows to or is
 * bounded to"): with the budget unset, a single closed replay larger than this is spared by the budget rule and not
 * counted against it, exactly as today (W36.R7; the age rule still takes it). Its value is the retired
 * `REPLAYS_BUDGET_MB_PLACEHOLDER`'s, 2048 -- the whole budget W36.R7 measured against until LATER 900. With it, and the
 * disk bound's floor (`./diskBound` `REPLAYS_DISK_FLOOR_MB_RULING`, R3136), every closed replay today's 2048 MB sweep
 * keeps, the default's sweep keeps. A set `REPLAYS_BUDGET_MB` changes nothing here: its threshold is the set budget, as
 * today. Its own constant beside the floor, not one constant for both: the floor bounds the trim, this decides which
 * replay W36.R7 spares, and either could be ruled apart from the other. Product track; nothing in the game reads it.
 */
export const REPLAYS_DEFAULT_SPARE_MB_RULING = 2048;

/**
 * LATER 900: what a default budget's sweep adds to its options (`REPLAYS_BUDGET_MB` unset; `ReplayFiles` and the host's
 * `HostReplays`): the disk's bound (`DiskBound.bound`, R3136's floor in it) and W36.R7's spare at today's 2048 (R3139). A
 * set budget's sweep adds neither.
 */
export function defaultBudgetSweep(disk: DiskBound): Required<Pick<SweepOptions, 'bound' | 'spareAboveMb'>> {
  return { bound: disk.bound, spareAboveMb: Math.min(disk.budgetMb, REPLAYS_DEFAULT_SPARE_MB_RULING) };
}
/**
 * `REPLAYS_KEEP_DAYS`' default: the days a closed replay is kept (PT-25 sweeps the older first). The spec's number (4.9;
 * W36.R3), a chosen span with no original. Settles: the owner's row on the retention. [placeholder]
 */
export const REPLAYS_KEEP_DAYS_PLACEHOLDER = 30;

/** The retention a `ReplayFiles` holds (PT-25 sweeps by it). */
export interface ReplayRetention {
  budgetMb: number; keepDays: number;
  /**
   * LATER 900: true when `budgetMb` is the owner's default (`REPLAYS_BUDGET_MB` unset or empty, `replaysRetentionEnv`):
   * each sweep then bounds it by the disk (`./diskBound`) with R3139's spare. False: a budget set, which always wins and
   * never asks the disk. Absent: the default when no `budgetMb` is handed in either (reader B's F1), else a set budget.
   */
  budgetDefault?: boolean;
}

/**
 * SA-7a (the server split; seams §1.6): a match process's `ReplayFiles` -- `sweep: false`, it writes its game's files and
 * never sweeps the host's directory (the supervisor keeps the retention, SA-7c: N processes' sweeps would race, each
 * blind to the others' live files); `onWritten`, each finished file's sidecar as written (its id goes up the pipe,
 * `replay`). Both absent: today's, a sweep after each finish and nothing told.
 */
export interface ReplayWriteOptions {
  sweep?: boolean; onWritten?: (sidecar: ReplaySidecar) => void;
  /** The write timer's clock (`writes`; an operator's instrument, product track); `performance.now` unless a test hands its own. */
  writeClock?: () => number;
}

/**
 * `REPLAYS_BUDGET_MB` and `REPLAYS_KEEP_DAYS` (`main.ts`, read beside `REPLAYS_DIR`): unset or empty, the defaults
 * (`REPLAYS_BUDGET_MB_OWNER`, marked `budgetDefault` so the disk bounds it; `REPLAYS_KEEP_DAYS_PLACEHOLDER`); a positive
 * whole number in decimal digits (at most nine), itself (a set budget: `budgetDefault` false, never bounded); anything
 * else an error naming the variable, which `main.ts` makes a fatal start (exit 2), as it does a bad `MAPS`.
 */
export function replaysRetentionEnv(env: { REPLAYS_BUDGET_MB?: string | undefined; REPLAYS_KEEP_DAYS?: string | undefined }): Required<ReplayRetention> | { error: string } {
  const read = (key: 'REPLAYS_BUDGET_MB' | 'REPLAYS_KEEP_DAYS', fallback: number, unit: string): number | { error: string } => {
    const v = env[key];
    if (v === undefined || v === '') return fallback;
    return /^[1-9]\d{0,8}$/.test(v) ? Number(v) : { error: `${key} must be a positive whole number of ${unit} (got ${JSON.stringify(v)})` };
  };
  const budgetMb = read('REPLAYS_BUDGET_MB', REPLAYS_BUDGET_MB_OWNER, 'megabytes');
  if (typeof budgetMb !== 'number') return budgetMb;
  const keepDays = read('REPLAYS_KEEP_DAYS', REPLAYS_KEEP_DAYS_PLACEHOLDER, 'days');
  if (typeof keepDays !== 'number') return keepDays;
  const set = env.REPLAYS_BUDGET_MB;
  return { budgetMb, keepDays, budgetDefault: set === undefined || set === '' };
}

/** What a file's recorder gathers for its sidecar besides the header (`SegmentRecorder`). */
type SegmentMeta = Pick<ReplaySidecar, 'endedAt' | 'ticks' | 'reason' | 'players' | 'accounts' | 'result'>;

/** `ReplayFiles.open`'s options: a game's room's seats' account ids, asked at the open, at each roster and at the close. */
export interface OpenOptions {
  accounts?: (() => readonly number[]) | undefined;
  /** PR #753 P2-a: told the file's id (its sidecar's, `replayId`) at its open and null at its close (the match record's). */
  onId?: ((id: string | null) => void) | undefined;
}

/**
 * The file operations a `ReplayFiles` uses (`node:fs`'s; a test injects a failing or a slow one); its sweep's among
 * them. A `.part`'s flush is `mkdir` + `appendFile`, both asynchronous (`AppendQueue`): never a synchronous write on the
 * room's step.
 */
export interface ReplayFs extends RetentionFs {
  mkdir(path: string, opts: { recursive: true }): Promise<unknown>;
  appendFile(path: string, data: Uint8Array): Promise<void>;
  existsSync(path: string): boolean;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  /** LATER 900: the disk's free space under `dir`, read only for a default budget (`./diskBound`); null: none to read. */
  statfs?: DiskStatFs | null;
}
const NODE_FS: ReplayFs = { ...NODE_RETENTION_FS, mkdir, appendFile, existsSync, readFile, writeFile, rename, unlink, statfs: NODE_DISK_STATFS };
const gzipAsync = promisify(gzip);

/**
 * The bytes a file's flushes may stand queued behind its write in flight before the backlog is said (once a file, a
 * line through `ReplayFiles`' log). Past it they are still queued -- the room's step never waits on the disk, and no
 * byte is dropped: a file is whole or failed. A chosen bound with no original (REPLAY_ADAPTATION, product track): about
 * a minute of a full room's flushes, which a healthy disk never reaches. Nothing in the game reads it.
 */
export const REPLAY_WRITE_BACKLOG_BYTES_ADAPTATION = 4 * 1024 * 1024;

/**
 * LATER 630: the bytes a file's flushes may stand queued before the recording fails (a disk that never settles a write
 * no longer grows the match process's heap without bound). A flush that would take the queue past it fails the queue as
 * a write's error does: `onError` once, with an error naming this constant; the queued chunks let go; every flush after
 * it dropped; the room plays on. A chosen bound with no original (REPLAY_ADAPTATION, product track): four times the
 * backlog's line, about four minutes of a full room's flushes. Nothing in the game reads it.
 */
export const REPLAY_WRITE_BACKLOG_CAP_BYTES_ADAPTATION = 4 * REPLAY_WRITE_BACKLOG_BYTES_ADAPTATION;

/**
 * One `.part`'s writes, off the room's step (REPLAY_ADAPTATION, product track; a synchronous append once a second on the 60 Hz loop fits the step's isolated spikes on a VPS disk).
 * `push` takes a flush's bytes and returns at once. One write is in flight at a time; the chunks pushed meanwhile wait
 * behind it, in order, and go as one append when it lands (the file's bytes are the concatenation either way, so the
 * file is byte for byte what the synchronous append made). The directory is made before the first append, and made
 * again once if an append finds it gone (ENOENT: a sweep's empty-room `rmdirSync` -- this process's or the host
 * supervisor's -- between the two). A write's error is handed to `onError` once and every chunk after it dropped (the
 * recorder fails, as a thrown sink failed it). A flush that would take the queue past `cap` fails it the same way
 * (LATER 630), the write in flight left to settle on its own. `drain` resolves when nothing is queued or in flight, or
 * at once once the queue has failed -- the close's gzip waits for it, so the seal reads the whole `.part`, and a failed
 * file (sealed never) does not wait on a disk that may never answer.
 */
export class AppendQueue {
  private chunks: Uint8Array[] = [];
  private queued = 0;
  private running: Promise<void> | null = null;
  private broken = false;
  private warned = false;
  private made = false;
  constructor(
    private readonly fs: Pick<ReplayFs, 'mkdir' | 'appendFile'>, private readonly dir: string, private readonly path: string,
    private readonly onError: (err: unknown) => void, private readonly onBacklog: (bytes: number) => void,
    private readonly backlog = REPLAY_WRITE_BACKLOG_BYTES_ADAPTATION,
    /** The write probe (`ReplayFiles.writes`, `../memoryLine.ts`): each append timed to its settling, the disk's wait. */
    private readonly timer?: Pick<WriteTimer, 'timeAsync'>,
    /** LATER 630: the queued bytes past which the queue fails (`REPLAY_WRITE_BACKLOG_CAP_BYTES_ADAPTATION`). */
    private readonly cap = REPLAY_WRITE_BACKLOG_CAP_BYTES_ADAPTATION,
  ) {}

  /** A flush's bytes queued; returns at once (never throws, never waits). After a failure: dropped. Past `cap`: fails. */
  push(bytes: Uint8Array): void {
    if (this.broken || bytes.byteLength === 0) return;
    if (this.queued + bytes.byteLength > this.cap) {
      this.fail(new Error(`the writes are ${this.queued + bytes.byteLength} bytes behind the disk, past REPLAY_WRITE_BACKLOG_CAP_BYTES_ADAPTATION (${this.cap})`));
      return;
    }
    this.chunks.push(bytes);
    this.queued += bytes.byteLength;
    if (this.queued > this.backlog && !this.warned) {
      this.warned = true;
      try { this.onBacklog(this.queued); } catch { /* the report's own failure stays here */ }
    }
    if (!this.running) this.running = this.pump();
  }

  /** Resolves when every byte pushed so far has been appended, or the queue has failed. Never rejects. */
  drain(): Promise<void> {
    return this.broken ? Promise.resolve() : (this.running ?? Promise.resolve());
  }

  /** The queue failed, once: what it holds let go, `onError` told. A write in flight settles on its own, unreported. */
  private fail(err: unknown): void {
    if (this.broken) return;
    this.broken = true;
    this.chunks = [];
    this.queued = 0;
    try { this.onError(err); } catch { /* the report's own failure stays here */ }
  }

  /** The writes, one at a time, until none is queued. The loop's test and the `running` reset are one synchronous step. */
  private async pump(): Promise<void> {
    await undefined;                                                 // never inside `push`'s caller: the step returns first
    try {
      while (this.chunks.length && !this.broken) {
        const batch = this.chunks, size = this.queued;
        this.chunks = [];
        this.queued = 0;
        await this.append(batch.length === 1 ? batch[0]! : concat(batch, size));
      }
    } catch (err) {
      this.fail(err);
    } finally {
      this.running = null;
    }
  }

  private async append(bytes: Uint8Array): Promise<void> {
    if (!this.made) { await this.fs.mkdir(this.dir, { recursive: true }); this.made = true; }
    try {
      await this.write(bytes);
    } catch (err) {
      if ((err as { code?: unknown } | null)?.code !== 'ENOENT') throw err;
      await this.fs.mkdir(this.dir, { recursive: true });           // the room's directory went between: made again, once
      await this.write(bytes);
    }
  }

  /** One append, timed by the probe when there is one (the write's own wait, off the step). */
  private write(bytes: Uint8Array): Promise<void> {
    const go = (): Promise<void> => this.fs.appendFile(this.path, bytes);
    return this.timer ? this.timer.timeAsync(go) : go();
  }
}

function concat(parts: readonly Uint8Array[], size: number): Uint8Array {
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

/**
 * A room key as one path segment: every character outside [A-Za-z0-9._-] becomes '_' (`MP2/classic` -> `MP2_classic`,
 * a game's `game/MP2` -> `game_MP2`), a leading '.' too (no `.`, `..` or hidden name), empty -> '_'.
 */
export function safeRoomKey(key: string): string {
  const safe = key.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\./, '_');
  return safe === '' ? '_' : safe;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * A `FileRecorder` whose close also finishes its file (once; after the `end` record's flush), and which gathers its
 * sidecar's facts as it records (PT-24): every name its `players` records carry, once each in the order first seen,
 * with the last side seen (a null side never overwrites a known one); the first snapshot's tick and the last record's;
 * and the account ids `accounts` answers at the open, at each roster and at the close (a throw there is swallowed: the
 * room never sees it). Only a roster entry's name and side are kept, never anything else it carries. RV-4: the last
 * `roundOver` event it recorded -- the room's `endRound` broadcast, as `broadcast`'s `recorder.event` hands it -- by its
 * four fields alone (`resultOf`: never its `screens` or per-player `stats`); one not of that shape is passed over.
 */
class SegmentRecorder extends FileRecorder {
  private finished = false;
  private readonly names = new Map<string, Team | null>();
  private readonly seats = new Set<number>();
  private firstSnap: number | null = null;
  private lastTick = 0;
  /** RV-4: the last `roundOver` recorded, its four fields; null while none. */
  private result: ReplayResult | null = null;
  constructor(
    header: ReplayHeader, sink: (bytes: Uint8Array) => void, flushEvery: number, onError: (err: unknown) => void,
    private readonly finish: (failed: boolean, meta: SegmentMeta) => void,
    private readonly accounts?: () => readonly number[],
  ) {
    super(header, sink, flushEvery, onError);
    this.poll();
  }
  override snapshot(tick: number, bodies: readonly BodyState[], doors: DoorWire[] | undefined, env: EnvWire, cranes?: CraneWire[]): void {
    super.snapshot(tick, bodies, doors, env, cranes);
    if (this.firstSnap === null) this.firstSnap = tick;
    this.lastTick = Math.max(this.lastTick, tick);
  }
  override event(tick: number, ev: ServerEvent): void {
    super.event(tick, ev);
    this.lastTick = Math.max(this.lastTick, tick);
    // RV-4: only one the file holds -- recorded, not after the close or a failure.
    if (ev.type === 'roundOver' && !this.finished && !this.failed) this.result = resultOf(ev) ?? this.result;
  }
  override hostages(tick: number, hostages: readonly HostageWire[]): void {
    super.hostages(tick, hostages);
    this.lastTick = Math.max(this.lastTick, tick);
  }
  override health(tick: number, parts: ReadonlyMap<number, readonly number[]>): void {
    super.health(tick, parts);
    this.lastTick = Math.max(this.lastTick, tick);
  }
  override players(tick: number, players: ReplayPlayer[]): void {
    super.players(tick, players);
    this.lastTick = Math.max(this.lastTick, tick);
    for (const p of players) {
      const name = String(p.name), team = p.team === 'seal' || p.team === 'terrorist' ? p.team : null;
      if (!this.names.has(name) || team !== null) this.names.set(name, team);
    }
    this.poll();
  }
  override close(reason: string): void {
    super.close(reason);
    if (this.finished) return;
    this.finished = true;
    this.poll();
    this.finish(this.failed, {
      endedAt: new Date().toISOString(),
      ticks: this.firstSnap === null ? 0 : Math.max(0, this.lastTick - this.firstSnap),
      reason,
      players: [...this.names].map(([name, team]) => ({ name, team })),
      accounts: [...this.seats].sort((a, b) => a - b),
      ...(this.result ? { result: this.result } : {}),
    });
  }
  /** The seats' accounts now, added to the match's (a getter's throw, or a value that is no id, is passed over). */
  private poll(): void {
    if (!this.accounts) return;
    try {
      for (const id of this.accounts()) if (Number.isSafeInteger(id) && id >= 0) this.seats.add(id);
    } catch { /* the bridge's trouble is not the room's: this poll counts nothing */ }
  }
}

export class ReplayFiles {
  private readonly fs: ReplayFs;
  /** The paths (without extension) of the recordings open now: a second one started in the same millisecond takes `-2`. */
  private readonly taken = new Set<string>();
  /** The closes still gzipping (`idle`), each with its file's name (`pending`). */
  private readonly finishing = new Map<Promise<void>, string>();

  /** The sweep running now (with the ones asked while it runs), or null (PT-25). */
  private sweeping: Promise<void> | null = null;
  private sweepAgain = false;
  /** The sweep's walk, carried from pass to pass, and the replays it knows (RE-8). */
  readonly retention = new SweepState();
  /** The files being written (`<room>/<name>.s2r`): from `open` until the finish has settled (RE-8: never swept). */
  private readonly writing = new Set<string>();

  /** The retention (`REPLAYS_BUDGET_MB`, `REPLAYS_KEEP_DAYS`): what each sweep after a finish keeps (PT-25). */
  readonly budgetMb: number;
  readonly keepDays: number;
  /** LATER 900: a default budget's bound by the disk (`budgetDefault`), asked by each sweep; null for a set budget. */
  private readonly disk: DiskBound | null;
  /** SA-7a: whether a finish asks a sweep (false: a match process's, write only). */
  readonly sweeps: boolean;
  private readonly onWritten: ((sidecar: ReplaySidecar) => void) | undefined;
  /**
   * The match process's write probe (product track, an operator's instrument; `../memoryLine.ts`): each flush's append
   * timed to its settling in the `AppendQueue` (off the step: the disk's wait), its worst in the second the `voice`
   * line's `fsMsMax` (`server.ts`).
   */
  readonly writes: WriteTimer;

  constructor(
    private readonly dir: string, private readonly log: (line: string) => void = () => undefined, fs: Partial<ReplayFs> = {},
    retention: Partial<ReplayRetention> & ReplayWriteOptions = {},
  ) {
    this.fs = { ...NODE_FS, ...fs };
    this.budgetMb = retention.budgetMb ?? REPLAYS_BUDGET_MB_OWNER;
    this.keepDays = retention.keepDays ?? REPLAYS_KEEP_DAYS_PLACEHOLDER;
    // Reader B's F1: no budget handed in (no retention, or one with none -- mp-bots' `--spawn-server --replays`) is the
    // default too, with its bound and its spare; `budgetDefault` says it outright when the environment was read.
    const isDefault = retention.budgetDefault ?? retention.budgetMb === undefined;
    this.disk = isDefault
      ? new DiskBound({ dir, budgetMb: this.budgetMb, statfs: this.fs.statfs ?? null, log: (line) => this.log(line) })
      : null;
    this.sweeps = retention.sweep !== false;
    this.onWritten = retention.onWritten;
    this.writes = new WriteTimer(retention.writeClock);
  }

  /**
   * A recorder writing `<dir>/<roomKey safe>/<startedAt with ':' as '-'>.s2r.part` (the directory made at its first
   * flush), gzipped to `.s2r` at its close and given its sidecar: `roomKey` its `room`, `opts.accounts` (a game's room's
   * seats) its `accounts`, else `[]`. Never throws: a failure to write stops the recorder and is logged once.
   */
  open(header: ReplayHeader, roomKey: string, flushEvery = 30 /* snapshots: ~1 s, the recorder's */, opts: OpenOptions = {}): FileRecorder {
    const roomDir = join(this.dir, safeRoomKey(roomKey));
    const stem = safeRoomKey(header.startedAt.replace(/:/g, '-'));
    let base = join(roomDir, stem);
    for (let n = 2; this.taken.has(base) || this.exists(`${base}${REPLAY_EXTENSION}`) || this.exists(`${base}${REPLAY_EXTENSION}.part`); n++) {
      base = join(roomDir, `${stem}-${n}`);
    }
    this.taken.add(base);
    const part = `${base}${REPLAY_EXTENSION}.part`, done = `${base}${REPLAY_EXTENSION}`;
    const name = `${safeRoomKey(roomKey)}/${base.slice(roomDir.length + 1)}${REPLAY_EXTENSION}`;
    this.writing.add(name);
    // The flushes go to the disk off the step (`AppendQueue`): a write's error fails this recorder once, as a thrown sink did.
    // Each append is timed by the write probe (`writes`): the `voice` line's `fsMsMax` is the disk's wait, off the step.
    let rec: SegmentRecorder | null = null;
    const queue = new AppendQueue(
      this.fs, roomDir, part, (err) => rec?.fail(err),
      (bytes) => this.log(`replay: the recording ${name}'s writes are behind the disk (${bytes} bytes queued; still queued, the room plays on)`),
      undefined, this.writes,
    );
    const onError = (err: unknown): void => this.log(`replay: the recording ${name} stopped (the room plays on): ${messageOf(err)}`);
    rec = new SegmentRecorder(header, (bytes) => queue.push(bytes), flushEvery, onError, (_failedAtClose, meta) => {
      try { opts.onId?.(null); } catch { /* the observer's trouble, never the file's */ }
      // The seal waits for the queue's drain: the gzip reads the whole .part, and a write failed meanwhile seals nothing.
      const work = queue.drain().then(() => this.seal(rec!, name, roomKey, header, meta, part, done));
      this.finishing.set(work, name);
      void work.finally(() => { this.finishing.delete(work); this.taken.delete(base); });
    }, opts.accounts);
    try { opts.onId?.(replayId(name)); } catch { /* the observer's trouble, never the file's */ }
    return rec;
  }

  /**
   * A closed recording's finish, once its writes have drained: nothing for a failed one (logged once already; the .part
   * stays as written, stale in a day), else the gzip, the sidecar, the note and the sweep's ask.
   */
  private seal(rec: FileRecorder, name: string, roomKey: string, header: ReplayHeader, meta: SegmentMeta, part: string, done: string): Promise<void> {
    if (rec.failed) { this.writing.delete(name); return Promise.resolve(); }
    // The sidecar's fields one by one (W36.R1): never the header's build or server name, never a path but the id's hash.
    const side = (bytes: number): ReplaySidecar => ({
      id: replayId(name), room: roomKey, kind: header.kind, map: header.map,
      ...(header.variant ? { variant: header.variant } : {}),     // DAY-VARIANT-REPLAYS: the header's, absent for a plain room
      ...(header.variant === 'xmas' ? { mapRevision: header.mapRevision } : {}),
      rules: header.rules, gameType: header.gameType,
      startedAt: header.startedAt, endedAt: meta.endedAt, ticks: meta.ticks, bytes, reason: meta.reason, players: meta.players, accounts: meta.accounts,
      ...(meta.result ? { result: { ...meta.result, wins: { ...meta.result.wins } } } : {}),   // RV-4: absent, none
    });
    return this.finish(part, done).then(
      (bytes) => writeSidecar(done, side(bytes), this.fs)
        .then(
          // RE-8: the sweep knows it at once, by its sidecar's end -- or, none written, as an orphan from now.
          () => {
            this.retention.note(name, done, isoMs(meta.endedAt) ?? Date.now(), bytes, false);
            try { this.onWritten?.(side(bytes)); } catch { /* SA-7a: the teller's trouble is not the recording's */ }
          },
          (e: unknown) => {
            this.log(`replay: the sidecar of ${name} was not written (the file is kept, unlisted): ${messageOf(e)}`);
            this.retention.note(name, done, Date.now(), bytes, true);
          },
        )
        .then(() => { this.writing.delete(name); if (this.sweeps) this.askSweep(); }),   // PT-25: a .s2r was added; the sweep runs after, on its own (SA-7a: never with sweep false)
      (e: unknown) => { this.writing.delete(name); this.log(`replay: the recording ${name} was not finished (its .part kept): ${messageOf(e)}`); },
    );
  }

  /**
   * Resolves when every closed recording has been gzipped and renamed, and the retention's sweeps they asked for have
   * run (the server's stop, bounded there; the tests).
   */
  async idle(): Promise<void> {
    while (this.finishing.size || this.sweeping) await Promise.all([...this.finishing.keys(), this.sweeping]);
  }

  /** The files closed but not yet gzipped and renamed (`<room>/<name>.s2r`): what a bounded stop leaves as `.part`. */
  pending(): string[] {
    return [...this.finishing.values()];
  }

  /**
   * The `.part` gzipped into `.s2r.tmp`, renamed to `.s2r`, the `.part` removed; resolves to the `.s2r`'s size, and only
   * then does the caller write the sidecar. A failure before the rename removes the `.tmp` (a failure to remove it is
   * ignored: the one line logged is the caller's) and rethrows; the `.part` stays.
   */
  private async finish(part: string, done: string): Promise<number> {
    const tmp = `${done}.tmp`;
    let gz: Uint8Array;
    try {
      gz = new Uint8Array(await gzipAsync(await this.fs.readFile(part)));
      await this.fs.writeFile(tmp, gz);
      await this.fs.rename(tmp, done);
    } catch (e) {
      try { await this.fs.unlink(tmp); } catch { /* none was written, or it cannot go: the .part is the record */ }
      throw e;
    }
    await this.fs.unlink(part);
    return gz.byteLength;
  }

  /**
   * PT-25: a sweep asked. None running: one starts (on the promise chain, off the tick). One running: one more runs
   * after it, however many are asked meanwhile. The flag is read and the chain ended in one synchronous step after
   * the last await, so an ask is never lost between them.
   */
  private askSweep(): void {
    if (this.sweeping) { this.sweepAgain = true; return; }
    this.sweeping = (async () => {
      try {
        do {
          this.sweepAgain = false;
          try {
            await sweep(this.dir, {
              budgetMb: this.budgetMb, keepDays: this.keepDays, now: Date.now(), fs: this.fs, log: this.log,
              state: this.retention, live: (rel) => this.writing.has(rel),
              ...(this.disk ? defaultBudgetSweep(this.disk) : {}),     // LATER 900: a default budget (R3136's floor, R3139's spare)
            });
          } catch (e) {
            this.log(`replay: retention: the sweep failed (nothing more deleted): ${messageOf(e)}`);
          }
        } while (this.sweepAgain);
      } finally {
        this.sweeping = null;
      }
    })();
  }

  private exists(path: string): boolean {
    try { return this.fs.existsSync(path); } catch { return false; }
  }
}

/**
 * A room's recordings, one file per match (spec 4.9: "closes the segment at the match's end or its abandonment"): the
 * server's rooms live on after a match -- a dedicated room starts the next match, a game's may reopen its lobby -- so
 * the room's one `RoomRecorder` hands each match to a file of its own. A file opens at the room's first snapshot (a
 * room steps only while someone is in it, so a room that never stepped writes nothing) and closes on the room's own
 * broadcast of an `abandoned` (reason `abandoned`), the next snapshot opening the next, starting with the last `players`
 * roster and the events broadcast since the close. LATER 349: a match's end (a `roundOver` whose `matchOver` is set) keeps
 * its file open through GAME COMPLETE's hold -- its snapshots and the final `score` sent after the `roundOver` -- and the
 * room's reset (`matchReset`: a held game's lobby return, the next match's start) closes it (`match-over`); the next
 * snapshot opens the next with the events since the reset, so the next match's file starts with its own zeroed scoreboard,
 * never the hold's. `close`
 * (the server's `Room.closeRecording`: `removed`, `error`) ends the room's recording for good; events held since a
 * match's close then go nowhere. No `command`: the server's rooms record no commands (spec 4.1, a dedicated room pays
 * nothing for them). A failure to open stops this room's recording; nothing reaches the room. RE-2 (W38.R2): the
 * hostages' roster (`hostages`) goes to the open file, or is held while none is and written at the next one's open,
 * after the carried roster and events. REPLAY-HEALTH (`./recorder` `RoomRecorder.health`): the part health last handed
 * goes to the open file and is kept, so each file opens with every id's, after the rest it carries and at a tick not
 * before theirs (the ticks in order, the fold's one pass); the room hands it only when it changes.
 */
export class RoomRecording implements RoomRecorder {
  private file: FileRecorder | null = null;
  private ended = false;
  private roster: { tick: number; players: ReplayPlayer[] } | null = null;
  private held: { tick: number; ev: ServerEvent }[] = [];
  /** RE-2 (W38.R2): the hostages' roster handed while no file is open, written at the next file's open. */
  private heldHostages: { tick: number; hostages: readonly HostageWire[] } | null = null;
  /** REPLAY-HEALTH: every id's part health as last handed, written at each file's open. */
  private lastHealth: { tick: number; parts: ReadonlyMap<number, readonly number[]> } | null = null;
  /** LATER 349: the open file's match has ended (its matchOver `roundOver`); the room's reset closes it. */
  private over = false;
  /**
   * LATER 349 (the review's F1): the room emptied in a finished match's hold, so that file closed there (an empty room
   * is never stepped, so its reset may be hours away). Until the reset, or an abandon, nothing opens: the rest of the hold
   * is no match's.
   */
  private parked = false;

  /**
   * ROOM-ROTATE-RETENTION (product track): the file's opener, let go at `close` (nulled, as `ended` already stops every
   * open) -- a backstop, so a closed recorder holds nothing its maker's closure captured (`MatchGame.rotate` once kept every
   * room before it alive through one).
   */
  private open: (() => FileRecorder) | null;

  constructor(open: () => FileRecorder) { this.open = open; }

  snapshot(tick: number, bodies: readonly BodyState[], doors: DoorWire[] | undefined, env: EnvWire, cranes?: CraneWire[]): void {
    if (this.ended || this.parked) return;
    if (!this.file && !this.openFile(tick)) return;
    this.file!.snapshot(tick, bodies, doors, env, cranes);
  }

  /**
   * LATER 349: the room's match reset. After a match's end its file has kept the hold; here it closes (`match-over`), and
   * the next snapshot opens the next match's with the events broadcast since (its zeroed `score`, its `roundStart`) -- so
   * a held game closed in its lobby before stepping again writes no empty file. Before any match ended (the first match's
   * start in the waiting room's file): nothing.
   */
  matchReset(_tick: number): void {
    if (this.ended) return;
    if (this.parked) { this.parked = false; this.held = []; return; }
    if (!this.over) return;
    this.endMatch('match-over');
  }

  /**
   * A file opened: the carried roster and events, then RE-2's held hostages, then REPLAY-HEALTH's last part health -- the
   * ticks in order (the fold's one pass): the health at the latest tick written before it, or its own if later. The roster
   * is written at the file's own first tick (`tick` the opening snapshot's, or the first held event's), not at the roster's
   * last change: a viewer counts from the first record. A room that takes snapshots between its matches opens the file at the first of them,
   * so a hosted game's later file still begins with its time in the lobby (LATER 3354).
   */
  private openFile(tick: number): boolean {
    if (!this.open) return false;
    try { this.file = this.open(); } catch { this.ended = true; return false; }
    let at = -Infinity;
    if (this.roster) {
      at = Math.max(this.roster.tick, Math.min(tick, this.held[0]?.tick ?? tick));
      this.file.players(at, this.roster.players);
    }
    for (const h of this.held) { this.file.event(h.tick, h.ev); at = Math.max(at, h.tick); }
    this.held = [];
    if (this.heldHostages) { at = Math.max(at, this.heldHostages.tick); this.file.hostages(at, this.heldHostages.hostages); }
    this.heldHostages = null;
    if (this.lastHealth) this.file.health(Math.max(at, this.lastHealth.tick), this.lastHealth.parts);
    return true;
  }

  /** REPLAY-HEALTH: kept for the next file's open, and to the open file (which writes only what changed). */
  health(tick: number, parts: ReadonlyMap<number, readonly number[]>): void {
    if (this.ended) return;
    this.lastHealth = { tick, parts: new Map(parts) };
    if (!this.parked) this.file?.health(tick, parts);
  }

  /** RE-2 (W38.R2): to the open file (written at its open and on a change), else held for the next file's open. */
  hostages(tick: number, hostages: readonly HostageWire[]): void {
    if (this.ended) return;
    if (this.file) this.file.hostages(tick, hostages);
    else this.heldHostages = { tick, hostages };
  }

  /**
   * SIMDROP-INSTR: a `fire: cone: *` refusal to the open file; none open (a match's close before the next snapshot), it goes
   * nowhere -- a refusal is a round's, and a round is played in an open file.
   */
  refusal(tick: number, refusal: ReplayRefusal): void {
    if (this.ended || this.parked) return;
    this.file?.refusal(tick, refusal);
  }

  /** FIRE-LAYER FL-2: a judged round's `rewind` record to the open file, as a refusal goes (a round is played in an open file). */
  rewind(tick: number, rewind: ReplayRewind): void {
    if (this.ended || this.parked) return;
    this.file?.rewind(tick, rewind);
  }

  event(tick: number, ev: ServerEvent): void {
    if (this.ended) return;
    if (ev.type === 'left' && this.lastHealth?.parts.has(ev.id)) {   // REPLAY-HEALTH: a seat gone is no next file's
      const parts = new Map(this.lastHealth.parts);
      parts.delete(ev.id);
      this.lastHealth = { tick: this.lastHealth.tick, parts };
    }
    if (this.parked) {
      // the rest of an emptied hold goes nowhere; an abandon (a side gone) leaves it for the waiting room, as the reset does
      if (ev.type === 'abandoned') { this.parked = false; this.held = []; }
      return;
    }
    if (!this.file) { this.held.push({ tick, ev }); return; }
    // The review's F2: an abandon in a finished match's hold (an unheld classic room, a side gone) is after that match --
    // its file closes `match-over`, without the abandon; the abandon's zeroed `score` goes to the next file.
    if (this.over && ev.type === 'abandoned') { this.endMatch('match-over'); return; }
    this.file.event(tick, ev);
    if (ev.type === 'abandoned') this.endMatch('abandoned');
    else if (ev.type === 'roundOver' && ev.matchOver) this.over = true;   // LATER 349: kept through the hold, closed at the reset
  }

  players(tick: number, players: ReplayPlayer[]): void {
    if (this.ended) return;
    this.roster = { tick, players };
    this.file?.players(tick, players);
    // The review's F1: everyone gone in a finished match's hold -- an empty room is never stepped, so its reset may be hours
    // away; the file closes now (`match-over`) instead of waiting as a `.part` for the next visitor.
    if (this.over && players.length === 0) { this.endMatch('match-over'); this.parked = true; }
  }

  close(reason: string): void {
    if (this.ended) return;
    this.ended = true;
    this.file?.close(reason);
    this.file = null;
    this.open = null;
    this.held = [];
    this.heldHostages = null;
    this.lastHealth = null;
  }

  private endMatch(reason: string): void {
    this.file?.close(reason);
    this.file = null;
    this.held = [];
    this.over = false;
  }
}
