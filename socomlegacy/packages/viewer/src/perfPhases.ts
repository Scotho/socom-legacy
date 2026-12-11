/**
 * LATER 1327 (b) (product track, a telemetry adaptation with no original; it changes nothing the game does): the match's
 * frames counted by what was happening, for the perf report's `phases` -- so a firefight's or a blast's frames can be told
 * from quiet play in the field. Central takes exactly the four phases, each `[frames, p95 ms or null, over33, mean work
 * ms or null]` (`packages/central/src/clientErrorsHttp.ts` `PERF_PHASE_KEYS`, LATER 1327 (a), deployed with central
 * 20261128-1ae1ff6a9, H487). A frame is the phase of its end; a blast outranks firing, firing a round's start, and that
 * quiet (the heavier cause named). A phase with no frames reads `[0, null, 0, null]`: none, never a 0 ms guess.
 */

/** Central's keys, in its order. */
export const PERF_PHASE_KEYS = ['quiet', 'firing', 'blast', 'roundStart'] as const;
export type PerfPhase = (typeof PERF_PHASE_KEYS)[number];
/** One phase on the wire: frames, p95 ms (null: no frames), frames over 33 ms, mean main-thread work ms (null: none read). */
export type PerfPhaseRow = [number, number | null, number, number | null];
export type PerfPhasesSummary = Record<PerfPhase, PerfPhaseRow>;

/** A frame is firing while a shot was heard within this, ms (the row's "shots heard in the last second"). A browser adaptation. */
export const PERF_PHASE_FIRING_WINDOW_MS_ADAPTATION = 1000;
/** A frame is a blast's for this long after a detonation was heard, ms. A browser adaptation. */
export const PERF_PHASE_BLAST_WINDOW_MS_ADAPTATION = 2000;
/** A frame is a round's start for this long after the round began, ms. A browser adaptation. */
export const PERF_PHASE_ROUND_START_WINDOW_MS_ADAPTATION = 5000;
/** The p95's fine histogram: 0.5 ms buckets to 250 ms; a longer interval kept at its own length. */
const BUCKET_MS = 0.5;
const BUCKETS = 500;
/** Central's bound on a phase's ms (`PERF_MS_MAX`). */
const MS_MAX = 60_000;
/** Central's bound on a phase's counts (`PERF_COUNT_MAX`): held there, so a long-lived page is never refused whole (the review's F3). */
export const PERF_PHASE_COUNT_MAX = 100_000_000;
const OVER_MS = 33;

class Phase {
  frames = 0;
  over33 = 0;
  workSum = 0;
  workN = 0;
  readonly fine = new Uint32Array(BUCKETS);
  readonly long: number[] = [];
  add(intervalMs: number, workMs: number | null): void {
    this.frames++;
    if (intervalMs > OVER_MS) this.over33++;
    const b = Math.floor(intervalMs / BUCKET_MS);
    if (b < BUCKETS) this.fine[b]!++; else this.long.push(intervalMs);
    if (workMs !== null && Number.isFinite(workMs) && workMs >= 0) { this.workSum += workMs; this.workN++; }
  }
  /** The nearest-rank p95 (`sorted[min(n - 1, floor(0.95 n))]`, `./frameSampler`'s reading), at its bucket's lower edge. */
  p95(): number | null {
    if (this.frames === 0) return null;
    const rank = Math.min(this.frames - 1, Math.floor(0.95 * this.frames));
    let seen = 0;
    for (let i = 0; i < BUCKETS; i++) { seen += this.fine[i]!; if (seen > rank) return i * BUCKET_MS; }
    const long = [...this.long].sort((a, b) => a - b);
    return Math.min(MS_MAX, Math.round((long[rank - seen] ?? long[long.length - 1]!) * 10) / 10);   // to 0.1 ms: the report's digits bounded (LATER 1327 (a)'s finding C)
  }
  row(): PerfPhaseRow {
    const r2 = (n: number): number => Math.round(n * 100) / 100;
    return [Math.min(PERF_PHASE_COUNT_MAX, this.frames), this.p95(), Math.min(PERF_PHASE_COUNT_MAX, this.over33),
      this.workN > 0 ? Math.min(MS_MAX, r2(this.workSum / this.workN)) : null];
  }
}

/** One match's phases: fed the heard events and each frame, read at the match's end. */
export class PerfPhases {
  private readonly phases: Record<PerfPhase, Phase> = { quiet: new Phase(), firing: new Phase(), blast: new Phase(), roundStart: new Phase() };
  private lastShot = Number.NEGATIVE_INFINITY;
  private lastBlast = Number.NEGATIVE_INFINITY;
  private lastRoundStart = Number.NEGATIVE_INFINITY;

  /** A shot heard (the room's `shot`), at the page's clock, ms. */
  shot(now: number): void { this.lastShot = now; }
  /** A detonation heard (the room's `detonate`). */
  detonate(now: number): void { this.lastBlast = now; }
  /** A round began (the room's `roundStart`). */
  roundStart(now: number): void { this.lastRoundStart = now; }

  /** The phase a frame ending at `now` counts in. */
  phaseAt(now: number): PerfPhase {
    if (now - this.lastBlast <= PERF_PHASE_BLAST_WINDOW_MS_ADAPTATION) return 'blast';
    if (now - this.lastShot <= PERF_PHASE_FIRING_WINDOW_MS_ADAPTATION) return 'firing';
    if (now - this.lastRoundStart <= PERF_PHASE_ROUND_START_WINDOW_MS_ADAPTATION) return 'roundStart';
    return 'quiet';
  }

  /**
   * A frame that ended at `now`: its interval and its main-thread work, ms (work null: not read). An interval that is not
   * finite and above 0 is not counted -- the first frame after the attach (0) and a clock that ran back -- the frame
   * sampler's own rule (`./frameSampler` `FrameSampler.push`), so these frames and the report's agree (the review's F2).
   */
  frame(now: number, intervalMs: number, workMs: number | null): void {
    if (!(intervalMs > 0) || !Number.isFinite(intervalMs)) return;
    this.phases[this.phaseAt(now)].add(intervalMs, workMs !== null && Number.isFinite(workMs) ? workMs : null);
  }

  /** The four rows, in central's order. */
  summary(): PerfPhasesSummary {
    const out = {} as PerfPhasesSummary;
    for (const k of PERF_PHASE_KEYS) out[k] = this.phases[k].row();
    return out;
  }
}
