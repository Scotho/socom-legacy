import { constants, performance, PerformanceObserver, type EventLoopUtilization } from 'node:perf_hooks';
import { getHeapStatistics } from 'node:v8';

/**
 * The match process's memory line and write timer (product track: an operator's instrument with no original -- it reads
 * the process and changes nothing the rooms do). FIREHUGE3, seat ef: across ten rotations in one match process the step's
 * median doubled and the loop's lag crept up, while the supervisor's log carried only the `voice` line's `loopLagMs` and
 * `stepMsMax` -- so a heap that grows from room to room (retention) and a slow synchronous write on the step (the
 * replay's flush) could not be told apart. Two probes settle it on the next playtest:
 *
 * - `MemoryLog`: one `memory` JSON line -- `process.memoryUsage()` (rss, heapUsed, heapTotal, external, arrayBuffers, in
 *   bytes), the V8 heap's limit (`heapLimit`), the event loop's utilization since the last line (`elu`, 0..1), and the
 *   major GCs (`gcMajor` and `gcMajorMs` since the start, `gcMajorMaxMs` the longest since the last line) -- once a
 *   minute (`MEMORY_LINE_MS_ADAPTATION`), once at the listen and on each side of a rotation (`main.ts`, `MatchGame`'s
 *   `onRotate`).
 * - `WriteTimer`: each write's wall time -- its call's synchronous part (on the step) and its time to settle (the disk's
 *   wait and the event loop's) apart -- their worst in the second on the `voice` line as `fsCallMsMax` and `fsMsMax`
 *   (`server.ts`).
 *
 * Both go out as the process's other lines do (`main.ts`: one JSON line on stdout), which the supervisor forwards as
 * `{ game, line }` (`host/src/supervisor.ts`, `forkMatch`'s `onLine`).
 */

/** How often the memory line is written, ms: once a minute (a server policy with no original). */
export const MEMORY_LINE_MS_ADAPTATION = 60_000;

/**
 * How long a write may take to settle, ms, before the `voice` line is written for it alone (`server.ts`, `voiceLine`): a
 * stall of the disk's, not the loop's ordinary wait. An asynchronous write's settle time includes the event loop's lag
 * (its callback waits its turn), so a busy room's writes cross one tick (1000 / `TICK_HZ`, 16.7 ms) nearly every second
 * without the disk stalling (the B197 review, F1). A chosen bound with no original (product track, an operator's
 * instrument): three ticks at 60 Hz. A write's synchronous call past one tick still writes the line -- that is the step's
 * own time.
 */
export const FS_WRITE_LINE_MS_ADAPTATION = 50;

/**
 * Why a memory line was written: the process's first (`start`, at the listen: the first room's baseline), the minute's, or
 * a rotation's, before its next room is made or after it is in.
 */
export type MemoryReason = 'start' | 'minute' | 'rotate-before' | 'rotate-after';

/**
 * One live room's load on the memory line (an operator's instrument, product track, no original; LAG-READ-20261117-v4
 * s6): its map's stem, its seated CPU players (`bots`) and its seated other players (`humans`); spectators not counted
 * (`Room.seatCounts`, `MatchServer.roomLoads`).
 */
export interface RoomLoad { map: string; bots: number; humans: number }

export interface MemoryLogOptions {
  log: (entry: Record<string, unknown>) => void;
  /** The line's period; `MEMORY_LINE_MS_ADAPTATION` unless a test shortens it. */
  everyMs?: number;
  /** Whether `start` observes the GCs (`PerformanceObserver` 'gc'); true unless a test feeds them (`noteGc`). */
  observeGc?: boolean;
  /**
   * The process's live rooms' loads (operator's instrument, product track, no original; `main.ts` hands
   * `MatchServer.roomLoads`): with it each line carries `rooms`, null when the reader throws; without it the line is as
   * before. A pure read: nothing a room does changes.
   */
  rooms?: () => readonly RoomLoad[];
}

const round3 = (ms: number): number => Number(ms.toFixed(3));

export class MemoryLog {
  private timer: NodeJS.Timeout | null = null;
  private observer: PerformanceObserver | null = null;
  private elu: EventLoopUtilization = performance.eventLoopUtilization();
  private gcMajor = 0;
  private gcMajorMs = 0;
  private gcMajorMaxMs = 0;

  constructor(private readonly o: MemoryLogOptions) {}

  /** The minute's line (unref'd: it never holds the process) and, unless told not to, the GC observer. */
  start(): void {
    if (this.timer) return;
    const t = setInterval(() => this.line('minute'), this.o.everyMs ?? MEMORY_LINE_MS_ADAPTATION);
    t.unref?.();
    this.timer = t;
    if (this.o.observeGc === false) return;
    try {
      const obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          const kind = (e as { detail?: { kind?: number } }).detail?.kind;
          this.noteGc(kind === constants.NODE_PERFORMANCE_GC_MAJOR ? 'major' : 'minor', e.duration);
        }
      });
      obs.observe({ entryTypes: ['gc'] });
      this.observer = obs;
    } catch { /* a runtime with no 'gc' entries: the line goes without them (counted 0) */ }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.observer?.disconnect();
    this.observer = null;
  }

  /** One GC's pause, ms; only a major one is counted (the observer's, or a test's). */
  noteGc(kind: 'major' | 'minor', ms: number): void {
    if (kind !== 'major') return;
    this.gcMajor++;
    this.gcMajorMs += ms;
    this.gcMajorMaxMs = Math.max(this.gcMajorMaxMs, ms);
  }

  /** The memory line now, `extra` (a rotation's `map`) after its fields. */
  line(reason: MemoryReason, extra: Record<string, unknown> = {}): void {
    const m = process.memoryUsage();
    const elu = performance.eventLoopUtilization(this.elu);
    this.elu = performance.eventLoopUtilization();
    const maxMs = this.gcMajorMaxMs;
    this.gcMajorMaxMs = 0;
    this.o.log({
      level: 'info', msg: 'memory', reason,
      rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external, arrayBuffers: m.arrayBuffers,
      heapLimit: getHeapStatistics().heap_size_limit, elu: Number(elu.utilization.toFixed(3)),
      gcMajor: this.gcMajor, gcMajorMs: round3(this.gcMajorMs), gcMajorMaxMs: round3(maxMs),
      ...(this.o.rooms ? { rooms: this.roomLoads(this.o.rooms) } : {}),
      ...extra,
    });
  }

  /** The rooms' loads, or null when the reader throws (operator's instrument, product track, no original): never breaks the line. */
  private roomLoads(read: () => readonly RoomLoad[]): RoomLoad[] | null {
    try {
      return read().map((r) => ({ map: r.map, bots: r.bots, humans: r.humans }));
    } catch {
      return null;
    }
  }

  /** The major GCs for `/metrics` (`main.ts` hands them as the server's `metricsLines`). */
  metricsLines(): string[] {
    return [`s2u_gc_major_total ${this.gcMajor}`, `s2u_gc_major_ms_total ${this.gcMajorMs.toFixed(3)}`];
  }
}

/** A window's worst writes, ms: the largest call's synchronous part (`callMs`) and the largest time to settle (`settleMs`). */
export interface WriteWindow { callMs: number; settleMs: number }

/**
 * Each write's wall time, ms, in two parts (the B197 review, F1): its call's synchronous part -- the time the caller (the
 * step) spent in it -- and its time to settle. A synchronous write (`time`) is both at once: its whole cost is on the
 * caller. An asynchronous one (`timeAsync`; B197: the replay's `AppendQueue` appends off the step) hands off at once and
 * settles later, and its settle time includes the event loop's wait for its callback as well as the disk's, so the two
 * are kept apart: `take` gives the largest of each since the last take (the `voice` line's `fsCallMsMax` and `fsMsMax`,
 * once a second); the count and the settle times' sum since the start are kept for `/metrics`. A write that throws or
 * rejects is timed too.
 */
export class WriteTimer {
  private windowCallMax = 0;
  private windowSettleMax = 0;
  /** The largest settle time of the last window taken (`/metrics`' `s2u_fs_write_ms_max`). */
  lastMax = 0;
  /** The largest call's synchronous part of the last window taken (`/metrics`' `s2u_fs_write_call_ms_max`). */
  lastCallMax = 0;
  count = 0;
  totalMs = 0;

  constructor(private readonly clock: () => number = () => performance.now()) {}

  /** A synchronous write: its call is its whole cost (call and settle the same). */
  time<T>(write: () => T): T {
    const t0 = this.clock();
    try {
      return write();
    } finally {
      const ms = this.since(t0);
      this.called(ms);
      this.settled(ms);
    }
  }

  /**
   * An asynchronous write: the call's synchronous part (until `write` returns its promise, or throws) and its settling
   * (fulfilled or rejected) timed apart; the rejection, or the call's throw, passes through as a rejection. A call that
   * throws before its promise settled there: its call and its settle the same.
   */
  async timeAsync<T>(write: () => Promise<T>): Promise<T> {
    const t0 = this.clock();
    let pending: Promise<T>;
    try {
      pending = write();
    } catch (err) {
      const ms = this.since(t0);
      this.called(ms);
      this.settled(ms);
      throw err;
    }
    this.called(this.since(t0));
    try {
      return await pending;
    } finally {
      this.settled(this.since(t0));
    }
  }

  private since(t0: number): number {
    return Math.max(0, this.clock() - t0);
  }

  private called(ms: number): void {
    this.windowCallMax = Math.max(this.windowCallMax, ms);
  }

  private settled(ms: number): void {
    this.count++;
    this.totalMs += ms;
    this.windowSettleMax = Math.max(this.windowSettleMax, ms);
  }

  /** The largest call's part and the largest settle time since the last take, ms; the window starts again. */
  take(): WriteWindow {
    const w = { callMs: this.windowCallMax, settleMs: this.windowSettleMax };
    this.windowCallMax = 0;
    this.windowSettleMax = 0;
    this.lastCallMax = w.callMs;
    this.lastMax = w.settleMs;
    return w;
  }
}
