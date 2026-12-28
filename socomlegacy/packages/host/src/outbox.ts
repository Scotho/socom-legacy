import { closeSync, existsSync, fstatSync, fsyncSync, ftruncateSync, linkSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, truncateSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AsideReason, ResultAck, ResultEntry, ResultOutboxPort } from './link';

/**
 * SA-8a RESULT-ONCE, the host's half (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R23 (1)): **the
 * supervisor's results outbox** -- every result a match process hands up, signed (`supervisor.ts`), kept until central
 * acks it (`resultAck`, after its journal's sync), across a link's drop and across the supervisor's own restart.
 * - The file: `<HOST_DATA_DIR>/results.outbox` (`HOST_OUTBOX_FILE`), one JSON line an entry (`ResultEntry`: `{ hostId,
 *   game, match, key, raw, sig }`), in the order the results came. An append is written whole and synced before the
 *   entry is sent (`add`, then the link's `result`); an ack's entry is removed by a rewrite (a sibling written and
 *   synced, renamed over it).
 * - At open: a torn last line (an append a crash cut) is dropped; a line that does not read, or an entry another node key
 *   signed (the key replaced: a new key is a new host), is set aside in `results.outbox.aside` (`HOST_OUTBOX_ASIDE_FILE`)
 *   for the operator, logged, never sent.
 * - SA-8c RESULT-RESEND: an entry set aside after it was sent -- central refused it, asked it to retry too often, or
 *   refused a round before it in its match -- is written with why (`aside: { reason, why, at }`, `AsideReason`); nothing
 *   sends the aside file's lines by itself. The operator's command (`cli/results.ts`) lists them (`readAsideLines`) and
 *   moves chosen ones back into the outbox marked `resend: true` (`removeAsideLines`), the supervisor stopped.
 * - The cap (`HOST_OUTBOX_MAX_ENTRIES_ADAPTATION`): past it a new result is refused and logged; no entry is ever dropped
 *   to make room (the oldest are the ones central most needs).
 * - The same key twice (a process's resend) is kept once.
 * - No data directory (development only; a released host must name one, `main.ts`): the entries in memory, one warning.
 * - SA-42 (the whole-lane review's host tier): an append the disk refuses (a full disk, say). Before, the result was
 *   dropped (`add` false, the supervisor sent nothing) while the game played on. Now, with `holdUnwritten` (the
 *   supervisor's): one error line a streak of failures, naming the game, its match and round, the error's code and the
 *   file's own name only (no path, no content; each later result held in the streak a warning naming it); the entry
 *   held in memory -- counted in the cap, so bounded -- and `add` true, so the caller sends it (central's ack, after its
 *   journal's sync, is then its only keeping); the held entries written first, in their order, by the next append, or
 *   by a retry every `HOST_OUTBOX_RETRY_MS_ADAPTATION`; `failing` true from the failed append until a write succeeds
 *   (an append, or a rewrite, which writes every entry), told through `onFailing` (the door's `/health`
 *   `outboxFailing`). An append that fails part-way is rolled back to the file's size before it (`appendSynced`), so a
 *   retry leaves no partial duplicate. An orderly stop with entries still held tries once more (`close`); those it
 *   cannot write are lost, logged there. A crash (the last resort's exit 70, an OOM kill, SIGKILL) loses the held entries
 *   with no such line: the streak's first error line is then the trace. Without `holdUnwritten` (the operator's resend command, `cli/results.ts`) a failed append answers false, as
 *   before. Chosen over refusing the host's further placements: a refusal would keep none of the results of the games
 *   already running, which the held entries do whenever central is reachable.
 * The order the link resends them in is this order (FIFO); central dedupes a resend by its key (`hostResults.ts`).
 *
 * **Product track, an adaptation throughout** (OT.R27). The packages share no code: the synced append is written here
 * as central's `appendLinesSynced` is (`central/src/serviceStore.ts`).
 */

/** The outbox's file under the supervisor's data directory. */
export const HOST_OUTBOX_FILE = 'results.outbox';
/** The lines set aside at open (unreadable, or another node key's), for the operator. */
export const HOST_OUTBOX_ASIDE_FILE = 'results.outbox.aside';

/**
 * An adaptation (the seat's word, SA-8's step 1): the most unacked results the outbox keeps. A round is a few KB (16 seats
 * and their signals), so ten thousand -- days of a full host's rounds with central unreachable -- stay well inside a
 * disk; past it new results are refused and logged, never old ones dropped.
 */
export const HOST_OUTBOX_MAX_ENTRIES_ADAPTATION = 10_000;

/**
 * An adaptation (the review's F3): the acks the outbox takes before it rewrites its file. An ack removes its entry in
 * memory at once (it is never resent on this life's links); the file follows in batches, so a drain of n entries costs
 * about n / 256 rewrites, not n -- the supervisor's event loop never spends a sync per ack. An entry acked but not yet
 * rewritten comes back after a restart and is resent once; central answers it `seen` (its seen key), so nothing is
 * counted twice.
 */
export const HOST_OUTBOX_COMPACT_EVERY_ADAPTATION = 256;
/**
 * An adaptation (the review's F3): the longest an ack waits for its rewrite when fewer than
 * `HOST_OUTBOX_COMPACT_EVERY_ADAPTATION` follow it -- five seconds, so a quiet host's file catches up soon after its last
 * round; the stop flushes at once.
 */
export const HOST_OUTBOX_COMPACT_MS_ADAPTATION = 5_000;

/**
 * SA-42, an adaptation: how often the outbox tries again to write the results its disk refused, while any is held --
 * five seconds, as the compaction's wait: a quiet host's held results reach the file soon after the disk takes writes
 * again (an operator freeing space), and a host still failing spends one small append every five seconds.
 */
export const HOST_OUTBOX_RETRY_MS_ADAPTATION = 5_000;

/** The review's F6: the data directory's lock file, holding the supervisor's pid while it runs. */
export const HOST_DATA_DIR_LOCK_FILE = 'supervisor.lock';

/** The re-check's N2: the lock's injected parts (tests); the process's own by default. */
export interface LockOptions {
  /** This supervisor's pid (`process.pid`). */
  pid?: number;
  /** Whether a pid runs (`process.kill(pid, 0)`). */
  pidRuns?: (pid: number) => boolean;
  /** A running process's start identity (`processIdentity`): null where it cannot be read. */
  identity?: (pid: number) => string | null;
  /** Tests only: called at the takeover's two points, so a second start can be raced in between. */
  race?: (point: 'before the move' | 'after the move') => void;
}

/** The data directories this process holds (by directory and pid): a second supervisor in one process refuses too. */
const heldHere = new Set<string>();

/**
 * The review's F6, the re-check's N2: one supervisor a data directory -- two would both write one outbox. The lock file
 * (`HOST_DATA_DIR_LOCK_FILE`) holds `{ pid, start }`, the start a process's start identity (`processIdentity`: the boot
 * and the start time, where the system tells them), made exclusively (`wx`). One already there refuses the start,
 * naming the directory, while its holder is **live**: a pid that runs, other than ours (a lock naming our own pid is a
 * dead process's whose pid we were given -- a container's fresh pid namespace; we have not taken it), whose start
 * identity, where both are known, is the lock's (else the pid was reused by another process). A stale lock is taken over
 * without a delete-then-create race: moved aside atomically (`rename`; only one start can move it), checked to be the
 * very lock judged stale (a fresh one moved by mistake is put back with an exclusive link), then the new lock made `wx`
 * (only one start can make it); the loser re-reads the winner's lock, live, and refuses. `release` removes it if ours.
 * Where the start identity cannot be read (not Linux), a pid reused by another running process reads as live: the
 * operator removes the lock (named in the refusal).
 */
export function lockDataDir(dir: string, log: (line: Record<string, unknown>) => void = () => undefined, o: LockOptions = {}): { release(): void } {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, HOST_DATA_DIR_LOCK_FILE);
  const pid = o.pid ?? process.pid;
  const runs = o.pidRuns ?? pidRuns;
  const identity = o.identity ?? processIdentity;
  const here = `${resolve(dir)}\n${pid}`;
  const refusal = (holder: number): Error => new Error(`HOST_DATA_DIR ${dir} is held by another supervisor (pid ${holder}): one supervisor a data directory (its lock ${file})`);
  if (heldHere.has(here)) throw refusal(pid);
  const mine = `${JSON.stringify({ pid, start: identity(pid) })}\n`;
  const live = (holder: { pid: number; start: string | null }): boolean => {
    if (holder.pid === pid || !runs(holder.pid)) return false;
    if (holder.start === null) return true;
    const now = identity(holder.pid);
    return now === null || now === holder.start;
  };
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const fd = openSync(file, 'wx', OUTBOX_FILE_MODE);
      try { writeSync(fd, mine); fsyncSync(fd); } finally { closeSync(fd); }
      heldHere.add(here);
      return {
        release: () => {
          heldHere.delete(here);
          try { if (readFileSync(file, 'utf8') === mine) rmSync(file, { force: true }); } catch { /* gone already */ }
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    let seen: string;
    try { seen = readFileSync(file, 'utf8'); } catch { continue; }                 // gone meanwhile: make ours
    const holder = readLock(seen);
    if (holder && live(holder)) throw refusal(holder.pid);
    o.race?.('before the move');
    const aside = `${file}.stale.${pid}`;
    try { renameSync(file, aside); } catch { continue; }                         // another start moved it: try again
    o.race?.('after the move');
    let moved = '';
    try { moved = readFileSync(aside, 'utf8'); } catch { /* read as not the one judged */ }
    if (moved !== seen) {
      try { linkSync(aside, file); } catch { /* a lock is there again: it stands */ }   // a fresh lock moved: put back
      rmSync(aside, { force: true });
      continue;
    }
    rmSync(aside, { force: true });
    log({ level: 'warn', msg: 'HOST_DATA_DIR: a stale lock replaced', pid: holder?.pid ?? null });
  }
  throw refusal(readLock(readFileSync(file, 'utf8'))?.pid ?? 0);
}

/** A lock's holder: `{ pid, start }`, or the earlier form, the pid alone; null when it does not read. */
function readLock(text: string): { pid: number; start: string | null } | null {
  let x: unknown;
  try { x = JSON.parse(text); } catch { return null; }
  if (typeof x === 'number' && Number.isSafeInteger(x) && x > 0) return { pid: x, start: null };
  const l = x as { pid?: unknown; start?: unknown } | null;
  if (typeof l !== 'object' || l === null || !Number.isSafeInteger(l.pid) || (l.pid as number) < 1) return null;
  return { pid: l.pid as number, start: typeof l.start === 'string' ? l.start : null };
}

/** Whether a process runs: signal 0 tests it (ESRCH none; EPERM one that is not ours, running). */
function pidRuns(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}

/**
 * The re-check's N2: a process's start identity -- on Linux the boot's id and the process's start (`/proc/<pid>/stat`'s
 * 22nd field, clock ticks since the boot), so a pid reused after a restart or by another process reads as another; null
 * elsewhere, or when unreadable.
 */
export function processIdentity(pid: number): string | null {
  if (process.platform !== 'linux') return null;
  try {
    const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const start = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
    return start ? `${boot}:${start}` : null;
  } catch {
    return null;
  }
}

/** The outbox's file mode on POSIX: the supervisor's account alone (as central's data files); a no-op on Windows. */
const OUTBOX_FILE_MODE = 0o600;

export interface OutboxOptions {
  /** The supervisor's data directory (`HOST_DATA_DIR`); absent: in memory only (development). */
  dir?: string | undefined;
  /** The node key's id (`NodeKey.hostId`): an entry of another is set aside at open. */
  hostId: string;
  log?: (line: Record<string, unknown>) => void;
  /** `HOST_OUTBOX_MAX_ENTRIES_ADAPTATION` unless a test hands a smaller one. */
  maxEntries?: number;
  /** The compaction's timer (`setTimeout`, unref'd, by default). */
  timer?: (fn: () => void, ms: number) => { cancel(): void };
  /** The review's F4: the directory's sync after a create or a rename (`syncDirPosix` unless a test hands its own). */
  syncDir?: (dir: string) => void;
  /** SA-25: why the outbox is in memory, for its warning (`no HOST_DATA_DIR` unless given; `OUTBOX=memory`). */
  memoryReason?: string;
  /** SA-8c: the time an entry is set aside (`Date.now` by default). */
  now?: () => number;
  /**
   * SA-42: a result the disk refuses held in memory, `add` answering true, and retried (the supervisor's); absent, a
   * failed append answers false and keeps nothing (the operator's resend command).
   */
  holdUnwritten?: boolean;
  /** SA-42: told each time `failing` changes (the supervisor's door, its `/health` `outboxFailing`). */
  onFailing?: (failing: boolean) => void;
  /** SA-42's review: the appends' write (`fs.writeSync` unless a test cuts one short). */
  write?: (fd: number, buf: Buffer, off: number, len: number) => number;
}

/** SA-42: an error's code for a log line (`ENOSPC`, `EISDIR`, ...), else its class -- never its message, which names the path. */
const errorCode = (err: unknown): string =>
  typeof (err as NodeJS.ErrnoException | null)?.code === 'string' ? (err as NodeJS.ErrnoException).code! : err instanceof Error ? err.constructor.name : typeof err;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;

/** An entry read back from a line, member by member; null for anything else. */
function readEntry(x: unknown): ResultEntry | null {
  if (!isObject(x) || typeof x.hostId !== 'string' || !isId(x.game) || !isObject(x.match) || !isId(x.match.serial)
    || !Number.isSafeInteger(x.match.startedAt) || (x.match.startedAt as number) < 0 || !(x.key === 'end' || isId(x.key))
    || typeof x.raw !== 'string' || x.raw === '' || typeof x.sig !== 'string' || x.sig === '') return null;
  return {
    hostId: x.hostId, game: x.game, match: { serial: x.match.serial, startedAt: x.match.startedAt as number }, key: x.key, raw: x.raw, sig: x.sig,
    ...(x.resend === true ? { resend: true as const } : {}),
  };
}

/** SA-8c: a line of the aside file, numbered from 1 in the file's order: its text, its entry if it reads, and why. */
export interface AsideLine {
  n: number;
  text: string;
  entry: ResultEntry | null;
  /** Why it was set aside, as written (an SA-8a line, or one set aside at an open, says none). */
  aside: { reason: AsideReason | null; why: string | null; at: number | null };
}

const ASIDE_REASONS: ReadonlySet<string> = new Set<AsideReason>(['refused', 'retries', 'match refused']);

/** SA-8c: the aside file's lines (`HOST_OUTBOX_ASIDE_FILE` in `dir`), each numbered; none for a missing file. */
export function readAsideLines(dir: string): AsideLine[] {
  const file = join(dir, HOST_OUTBOX_ASIDE_FILE);
  if (!existsSync(file)) return [];
  const out: AsideLine[] = [];
  for (const text of readFileSync(file, 'utf8').split('\n')) {
    if (text.length === 0) continue;
    let x: unknown = null;
    try { x = JSON.parse(text); } catch { x = null; }
    const entry = readEntry(x);
    const a = isObject(x) && isObject(x.aside) ? x.aside : null;
    out.push({
      n: out.length + 1, text, entry: entry ? (({ resend: _resend, ...e }) => e)(entry) : null,
      aside: {
        reason: a && typeof a.reason === 'string' && ASIDE_REASONS.has(a.reason) ? a.reason as AsideReason : null,
        why: a && typeof a.why === 'string' ? a.why : null,
        at: a && Number.isSafeInteger(a.at) ? a.at as number : null,
      },
    });
  }
  return out;
}

/**
 * SA-8e (the mid-lane review's 3.8): the aside file's lines with one line a key -- an entry set aside twice (a crash
 * between the aside's append and the outbox's rewrite, after which the entry was sent and set aside again) is listed by
 * its last line, `dups` its earlier ones; a line that does not read stands alone. In the file's order of the lines kept.
 * The append and the rewrite stay two steps (two files cannot move as one); the reader takes the duplicates out instead.
 */
export function latestAsideLines(lines: readonly AsideLine[]): { line: AsideLine; dups: number[] }[] {
  const keyOf = (e: ResultEntry): string => `${e.hostId} ${e.game} ${e.match.serial} ${e.match.startedAt} ${e.key}`;
  const last = new Map<string, number>();
  for (const l of lines) if (l.entry) last.set(keyOf(l.entry), l.n);
  const out: { line: AsideLine; dups: number[] }[] = [];
  for (const l of lines) {
    if (!l.entry) { out.push({ line: l, dups: [] }); continue; }
    const k = keyOf(l.entry);
    if (last.get(k) !== l.n) continue;
    out.push({ line: l, dups: lines.filter((x) => x.entry && x.n !== l.n && keyOf(x.entry) === k).map((x) => x.n) });
  }
  return out;
}

/** SA-8c: the aside file rewritten without the lines numbered `ns` (`readAsideLines`' numbers), synced; the rest kept as they were. */
export function removeAsideLines(dir: string, ns: ReadonlySet<number>, syncDir: (dir: string) => void = syncDirPosix): void {
  const kept = readAsideLines(dir).filter((l) => !ns.has(l.n)).map((l) => l.text);
  rewriteSynced(join(dir, HOST_OUTBOX_ASIDE_FILE), kept);
  syncDir(dir);
}

const sameKey = (a: { game: number; match: { serial: number; startedAt: number }; key: number | 'end' }, b: typeof a): boolean =>
  a.game === b.game && a.match.serial === b.match.serial && a.match.startedAt === b.match.startedAt && a.key === b.key;

/** A file's write, `fs.writeSync`'s shape (SA-42's review: injected by a test to cut an append short). */
type WriteFn = (fd: number, buf: Buffer, off: number, len: number) => number;

/**
 * Lines appended whole and synced; a file not ending in a newline (an append cut part-way) gets one first. SA-42's review
 * (finding 2): an append that fails part-way (a short write, then ENOSPC) is rolled back -- the file truncated to its size
 * before it, by its handle or else by its path (Windows refuses the append handle's truncate) -- so the retry, which writes the whole batch again, leaves no partial duplicate to eat the space freed. Best
 * effort: a truncate that fails too is logged (`log`, its code only) and the append's error thrown as before (the partial
 * line is then set aside at the next open).
 */
function appendSynced(file: string, lines: readonly string[], write: WriteFn = writeSync, log?: (line: Record<string, unknown>) => void): void {
  if (lines.length === 0) return;
  const fd = openSync(file, 'a+', OUTBOX_FILE_MODE);
  try {
    const size = fstatSync(fd).size;
    let lead = '';
    if (size > 0) {
      const last = Buffer.alloc(1);
      readSync(fd, last, 0, 1, size - 1);
      if (last[0] !== 0x0a) lead = '\n';
    }
    const buf = Buffer.from(lead + lines.map((l) => `${l}\n`).join(''), 'utf8');
    try {
      let off = 0;
      while (off < buf.length) {
        const n = write(fd, buf, off, buf.length - off);
        if (n <= 0) throw new Error(`write: ${n} bytes written of ${buf.length - off}`);
        off += n;
      }
      fsyncSync(fd);
    } catch (err) {
      // by the handle, else by the path (Windows: a handle opened to append has no right to truncate, EPERM)
      try { try { ftruncateSync(fd, size); } catch { truncateSync(file, size); } } catch (cut) {
        log?.({ level: 'warn', msg: 'results outbox: a failed append not rolled back (its partial line set aside at the next open)', code: errorCode(cut) });
      }
      throw err;
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * The review's F4: a directory synced, so a file created in it or renamed into it is durable (POSIX: a new entry lives in
 * the directory's own data). On Windows a no-op -- a directory cannot be opened for a sync there, and NTFS journals the
 * rename itself (as central's `rewriteLines`, which syncs no directory).
 */
export function syncDirPosix(dir: string): void {
  if (process.platform === 'win32') return;
  const fd = openSync(dir, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

/** `file`'s lines replaced whole: a sibling written and synced, renamed over it. */
function rewriteSynced(file: string, lines: readonly string[]): void {
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, 'w', OUTBOX_FILE_MODE);
  try {
    const text = lines.map((l) => `${l}\n`).join('');
    if (text.length > 0) writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
}

/** The supervisor's results outbox (`ResultOutboxPort`, the control link's). */
export class Outbox implements ResultOutboxPort {
  private readonly entries: ResultEntry[] = [];
  private readonly file: string | null;
  private readonly log: (line: Record<string, unknown>) => void;
  private readonly max: number;
  /** The review's F3: acks taken since the file was last rewritten, and the pending compaction's timer. */
  private ackedSince = 0;
  private compaction: { cancel(): void } | null = null;
  /** SA-42: the entries the disk refused, held in memory (each also in `entries`, in its order), and the retry's timer. */
  private readonly held = new Set<ResultEntry>();
  private retry: { cancel(): void } | null = null;
  private failingNow = false;
  /** How many times the file was rewritten (the drain's bound, the tests' view). */
  rewrites = 0;

  private constructor(private readonly o: OutboxOptions) {
    this.log = o.log ?? (() => undefined);
    this.file = o.dir ? join(o.dir, HOST_OUTBOX_FILE) : null;
    this.max = o.maxEntries ?? HOST_OUTBOX_MAX_ENTRIES_ADAPTATION;
  }

  /** The outbox under `o.dir` (made if missing), its file read back; in memory with no `dir` (one warning). */
  static open(o: OutboxOptions): Outbox {
    const box = new Outbox(o);
    if (!box.file) {
      box.log({ level: 'warn', msg: `results outbox in memory only (${o.memoryReason ?? 'no HOST_DATA_DIR'}): a supervisor restart loses the unacked` });
      return box;
    }
    mkdirSync(o.dir!, { recursive: true });
    box.load();
    return box;
  }

  private syncDir(): void {
    (this.o.syncDir ?? syncDirPosix)(this.o.dir!);
  }

  /** Whether the entries survive the supervisor's restart (a data directory). */
  get durable(): boolean { return this.file !== null; }

  /** SA-42: the last append failed and no write has succeeded since (the door's `/health` `outboxFailing`). */
  get failing(): boolean { return this.failingNow; }

  private setFailing(value: boolean): void {
    if (value === this.failingNow) return;
    this.failingNow = value;
    this.o.onFailing?.(value);
  }

  private timer(fn: () => void, ms: number): { cancel(): void } {
    const timer = this.o.timer ?? ((f: () => void, m: number) => {
      const t = setTimeout(f, m);
      t.unref?.();
      return { cancel: () => clearTimeout(t) };
    });
    return timer(fn, ms);
  }

  /** Entries appended whole and synced to the file (made if missing: the review's F4, its directory synced). Throws. */
  private append(entries: readonly ResultEntry[]): void {
    const file = this.file!;
    const created = !existsSync(file);
    appendSynced(file, entries.map((x) => JSON.stringify(x)), this.o.write, this.log);
    if (created) {                                                 // the review's F4: the new file's entry durable
      try { this.syncDir(); } catch (err) { this.log({ level: 'warn', msg: 'results outbox: its directory not synced after the create', error: String(err) }); }
    }
  }

  /** SA-42: a write succeeded -- every entry in memory is in the file: none held, the outbox not failing. */
  private written(): void {
    if (this.held.size > 0 || this.failingNow) {
      this.log({ level: 'info', msg: `results outbox written again (${HOST_OUTBOX_FILE}): the held results kept on disk`, file: HOST_OUTBOX_FILE, held: this.held.size });
    }
    this.held.clear();
    this.retry?.cancel();
    this.retry = null;
    this.setFailing(false);
  }

  /** SA-42: an append refused -- the error once a streak (no path: the code alone), each later result in it a warning. */
  private refused(e: ResultEntry, err: unknown): void {
    const named = { file: HOST_OUTBOX_FILE, game: e.game, match: e.match.serial, key: e.key };
    const hold = this.o.holdUnwritten === true;
    if (!this.failingNow) {
      this.log({
        level: 'error',
        msg: hold
          ? `results outbox not written (${HOST_OUTBOX_FILE}): the result held in memory, retried, and sent to central when live -- a supervisor stop before a write loses it`
          : `results outbox not written (${HOST_OUTBOX_FILE}): the result not kept`,
        ...named, code: errorCode(err), ...(hold ? { held: this.held.size + 1 } : {}),
      });
    } else if (hold) {
      this.log({ level: 'warn', msg: `results outbox still not written (${HOST_OUTBOX_FILE}): the result held in memory`, ...named, held: this.held.size + 1 });
    } else {
      this.log({ level: 'warn', msg: `results outbox still not written (${HOST_OUTBOX_FILE}): the result not kept`, ...named });
    }
    this.setFailing(true);
  }

  /** SA-42: the held entries written, in their order; on a failure the retry armed again (`again`). */
  private retryHeld(again = true): void {
    if (!this.file || this.held.size === 0) return;
    try { this.append([...this.held]); } catch {
      if (again) this.armRetry();                                  // still failing: said once already
      return;
    }
    this.written();
  }

  private armRetry(): void {
    if (this.retry) return;
    this.retry = this.timer(() => { this.retry = null; this.retryHeld(); }, HOST_OUTBOX_RETRY_MS_ADAPTATION);
  }

  /** The entries central has not acked, in the order they came. */
  pending(): ResultEntry[] {
    return this.entries.map((e) => ({ ...e, match: { ...e.match } }));
  }

  /**
   * SA-40 DRAIN-OUTBOX (the release review's H6): how many entries central has not acked -- the link's hello and reports
   * carry it (`outbox`), and central completes a drain only once it is 0. An entry set aside is no longer counted.
   */
  depth(): number {
    return this.entries.length;
  }

  /**
   * A result kept: appended and synced (with a data directory) before the caller sends it. False when it is not kept --
   * the cap reached, or the append failed (logged) without `holdUnwritten`: the caller sends nothing. SA-42: with it, a
   * failed append holds the result in memory (true: the caller sends it; written by the next append or the retry). The
   * same key again is kept once (true).
   */
  add(e: ResultEntry): boolean {
    const there = this.entries.find((x) => sameKey(x, e));
    if (there) {
      this.log({ level: 'info', msg: 'results outbox: the same result again, kept once', game: e.game, key: e.key });
      if (e.resend && !there.resend) {
        // SA-8c: the operator's resend of an entry still in the file (an ack not yet rewritten out): marked, rewritten
        there.resend = true;
        if (this.file) {
          try { rewriteSynced(this.file, this.entries.map((x) => JSON.stringify(x))); this.syncDir(); this.written(); } catch (err) {
            this.log({ level: 'error', msg: 'results outbox not rewritten: the resend mark not kept', game: e.game, key: e.key, error: String(err) });
            delete there.resend;
            return false;
          }
        }
      }
      return true;
    }
    if (this.entries.length >= this.max) {
      this.log({ level: 'error', msg: 'results outbox full: a new result refused (none dropped)', game: e.game, key: e.key, entries: this.entries.length });
      return false;
    }
    const kept: ResultEntry = {
      hostId: e.hostId, game: e.game, match: { serial: e.match.serial, startedAt: e.match.startedAt }, key: e.key, raw: e.raw, sig: e.sig,
      ...(e.resend ? { resend: true as const } : {}),              // SA-8c: the operator's resend
    };
    if (this.file) {
      try {
        this.append([...this.held, kept]);                         // SA-42: any held first, so the file keeps their order
      } catch (err) {
        this.refused(kept, err);
        if (!this.o.holdUnwritten) return false;
        this.entries.push(kept);                                   // SA-42: held in memory, sent by the caller, retried
        this.held.add(kept);
        this.armRetry();
        return true;
      }
      this.written();
    }
    this.entries.push(kept);
    return true;
  }

  /**
   * Central's ack: the entry of that key removed (the file rewritten). `refused` -- central dead-lettered it -- logged and
   * kept aside first (`HOST_OUTBOX_ASIDE_FILE`, synced; the review's F1: a refusal may be central's own bug, and the round
   * must not be lost -- the operator resends it after a fix), then removed from the outbox (not resent). An ack of no
   * entry here changes nothing.
   */
  acked(ack: ResultAck): void {
    if (ack.outcome === 'retry') return;                           // P3's review F3: kept (the link resends it)
    const i = this.entries.findIndex((x) => sameKey(x, ack));
    if (i < 0) { this.log({ level: 'info', msg: 'results outbox: an ack of no entry here', game: ack.game, key: ack.key, outcome: ack.outcome }); return; }
    if (ack.outcome === 'refused') { this.setAside(ack, 'central refused a result (dead-lettered there): kept aside', 'refused'); return; }
    this.removeAt(i);
  }

  /**
   * An entry kept aside (`HOST_OUTBOX_ASIDE_FILE`, synced) and removed from the outbox -- central refused it, or (P3's
   * review F3) asked it to retry past `HOST_RESULT_RETRIES_ADAPTATION` -- the reason logged; never lost: the operator
   * resends it after a fix. Kept in the outbox when the aside file cannot be written. SA-8c: written with why (`aside:
   * { reason, why, at }`), its resend mark dropped (the operator's command marks it again).
   */
  setAside(key: { game: number; match: { serial: number; startedAt: number }; key: number | 'end' }, why: string, reason: AsideReason = 'refused'): void {
    const i = this.entries.findIndex((x) => sameKey(x, key));
    if (i < 0) return;
    this.log({ level: 'warn', msg: why, game: key.game, key: key.key });
    if (this.o.dir) {
      const { resend: _resend, ...entry } = this.entries[i]!;
      const line = { ...entry, aside: { reason, why, at: (this.o.now ?? Date.now)() } };
      try { appendSynced(join(this.o.dir, HOST_OUTBOX_ASIDE_FILE), [JSON.stringify(line)], this.o.write, this.log); } catch (err) {
        this.log({ level: 'error', msg: 'results outbox: a result not set aside (kept in the outbox)', game: key.game, key: key.key, error: String(err) });
        return;                                                    // kept: resent at the next welcome, never lost
      }
    }
    this.removeAt(i);
  }

  private removeAt(i: number): void {
    this.held.delete(this.entries[i]!);                            // SA-42: a held entry acked or set aside: no longer owed to the file
    this.entries.splice(i, 1);
    if (!this.file) return;
    // the review's F3: the file rewritten once a batch of acks has come, or by the compaction's timer
    if (++this.ackedSince >= HOST_OUTBOX_COMPACT_EVERY_ADAPTATION) { this.flush(); return; }
    if (!this.compaction) {
      this.compaction = this.timer(() => { this.compaction = null; this.flush(); }, HOST_OUTBOX_COMPACT_MS_ADAPTATION);
    }
  }

  /**
   * SA-42: the supervisor's stop -- the held entries tried once more, the batched acks written (`flush`); entries the
   * disk still refuses are lost with this process (they are in memory only), logged here: their count and games, no path.
   */
  close(): void {
    this.retry?.cancel();
    this.retry = null;
    this.retryHeld(false);
    this.flush();
    if (this.held.size === 0) return;
    const lost = [...this.held];
    this.log({
      level: 'error', msg: `results outbox (${HOST_OUTBOX_FILE}): results held in memory lost at the stop, never written (central has not acked them)`,
      file: HOST_OUTBOX_FILE, lost: lost.length, games: [...new Set(lost.map((e) => e.game))],
    });
    this.held.clear();
  }

  /** The file brought up to the entries now: the compaction's, and the supervisor's stop. */
  flush(): void {
    this.compaction?.cancel();
    this.compaction = null;
    if (this.ackedSince === 0) return;
    this.ackedSince = 0;
    this.save('the acks');
  }

  /** The file read back: a torn tail dropped, unreadable lines and another key's entries set aside; rewritten when any was. */
  private load(): void {
    const file = this.file!;
    if (!existsSync(file)) return;
    const text = readFileSync(file, 'utf8');
    const parts = text.split('\n');
    const torn = parts.pop()!;
    let dirty = torn.length > 0;
    if (dirty) this.log({ level: 'warn', msg: 'results outbox: a torn last line dropped' });
    const aside: string[] = [];
    for (const line of parts) {
      if (line.length === 0) continue;
      let e: ResultEntry | null = null;
      try { e = readEntry(JSON.parse(line)); } catch { e = null; }
      if (!e) {
        aside.push(line);
        this.log({ level: 'error', msg: 'results outbox: a line that does not read set aside' });
        continue;
      }
      if (e.hostId !== this.o.hostId) {
        aside.push(line);
        this.log({ level: 'error', msg: 'results outbox: an entry of another node key set aside, never sent', game: e.game, key: e.key });
        continue;
      }
      if (this.entries.some((x) => sameKey(x, e!))) { dirty = true; continue; }
      this.entries.push(e);
    }
    if (aside.length > 0) {
      dirty = true;
      try { appendSynced(join(this.o.dir!, HOST_OUTBOX_ASIDE_FILE), aside, this.o.write, this.log); } catch (err) {
        this.log({ level: 'error', msg: 'results outbox: the set-aside lines not written (kept in the outbox file)', error: String(err) });
        return;                                                    // the file left as it is: nothing lost
      }
    }
    if (dirty) this.save('the open');
    if (this.entries.length > 0) this.log({ level: 'info', msg: 'results outbox: unacked results to resend', entries: this.entries.length });
  }

  private save(why: string): void {
    if (!this.file) return;
    try {
      rewriteSynced(this.file, this.entries.map((e) => JSON.stringify(e)));
      this.rewrites++;
      this.syncDir();                                              // the review's F4: the rename durable
      this.written();                                              // SA-42: every entry in memory is in the file now
    } catch (err) {
      // an acked entry left in the file is resent after a restart and answered `seen`: harmless
      this.log({ level: 'error', msg: `results outbox not rewritten after ${why}`, error: String(err) });
    }
  }
}
