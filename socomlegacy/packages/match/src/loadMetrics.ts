import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import { getHeapStatistics } from 'node:v8';

/**
 * LOAD-TEST READINESS (d) (an unpublished note, "what the server takes before a match stutters": a local load test reading
 * `/metrics`): what `/metrics` adds for the load test (`tools/loadtest/loadtest.ts`) -- each tick's lateness, the event
 * loop's delay, the process's memory and CPU. An operator's instrument with no original (product track, OT.R53): it
 * reads the server and changes nothing the rooms do.
 */

/**
 * The tick lateness histogram's upper bounds, ms: a tick is 16.7 ms at 60 Hz, so the buckets are fine below it and
 * coarse past it (a whole tick late, two, a stall). A server policy with no original.
 */
export const TICK_LATENESS_BUCKETS_MS = [0.5, 1, 2, 4, 8, 16.7, 33.3, 50, 100, 250, 500, 1000] as const;

/** A cumulative histogram in Prometheus's text shape (`_bucket{le=...}`, `_sum`, `_count`), never reset. */
export class LatencyHistogram {
  private readonly counts: number[];
  private total = 0;
  private sum = 0;

  constructor(private readonly bounds: readonly number[] = TICK_LATENESS_BUCKETS_MS) {
    this.counts = bounds.map(() => 0);
  }

  observe(ms: number): void {
    const v = Math.max(0, ms);
    this.total++;
    this.sum += v;
    for (let i = 0; i < this.bounds.length; i++) if (v <= this.bounds[i]!) this.counts[i]!++;
  }

  lines(name: string): string[] {
    const out = this.bounds.map((b, i) => `${name}_bucket{le="${b}"} ${this.counts[i]}`);
    out.push(`${name}_bucket{le="+Inf"} ${this.total}`, `${name}_sum ${this.sum.toFixed(3)}`, `${name}_count ${this.total}`);
    return out;
  }
}

/**
 * The event loop's delay over the last whole window (`roll`, once a second from the server's clock): its median, its
 * 99th percentile and its largest, ms, from Node's own sampler (`monitorEventLoopDelay`, 10 ms resolution). Zero before
 * the first window ends.
 */
export class LoopDelay {
  private monitor: IntervalHistogram | null = null;
  private last = { p50: 0, p99: 0, max: 0 };

  start(): void {
    if (this.monitor) return;
    this.monitor = monitorEventLoopDelay({ resolution: 10 });
    this.monitor.enable();
  }

  stop(): void {
    this.monitor?.disable();
    this.monitor = null;
  }

  roll(): void {
    const m = this.monitor;
    if (!m || m.count === 0) return;
    const ms = (ns: number): number => ns / 1e6;
    this.last = { p50: ms(m.percentile(50)), p99: ms(m.percentile(99)), max: ms(m.max) };
    m.reset();
  }

  lines(): string[] {
    const { p50, p99, max } = this.last;
    return [
      `s2u_event_loop_delay_ms{quantile="0.5"} ${p50.toFixed(3)}`,
      `s2u_event_loop_delay_ms{quantile="0.99"} ${p99.toFixed(3)}`,
      `s2u_event_loop_delay_ms{quantile="1"} ${max.toFixed(3)}`,
    ];
  }
}

/**
 * The process's resident memory, its heap in use, and its CPU time since it started (user and system), for `/metrics`;
 * with the heap's total, the memory outside it (`external`) and V8's heap limit (the match process's memory probe,
 * `memoryLine.ts`: a heap that grows from room to room told from a slow write).
 */
export function processLines(): string[] {
  const mem = process.memoryUsage();
  const cpu = process.cpuUsage();
  return [
    `s2u_process_resident_bytes ${mem.rss}`,
    `s2u_process_heap_used_bytes ${mem.heapUsed}`,
    `s2u_process_heap_total_bytes ${mem.heapTotal}`,
    `s2u_process_external_bytes ${mem.external}`,
    `s2u_process_heap_limit_bytes ${getHeapStatistics().heap_size_limit}`,
    `s2u_process_cpu_seconds_total ${((cpu.user + cpu.system) / 1e6).toFixed(6)}`,
  ];
}
