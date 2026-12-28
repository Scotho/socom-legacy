/**
 * BOP-1's process samplers, the server side only (an instrument, `S2U_BOT_PROFILE=1`): the event-loop delay, GC
 * pauses, CPU and memory, which need `node:perf_hooks` and `process`. Kept out of `botProfile.ts` so the bots' import
 * graph -- which the page also bundles through `room.ts` and the Forge's `npcBrain.ts` -- holds no `node:` module
 * (`matchNodeFree.test.ts`, `npcBrain.test.ts` NPB-3). `server.ts` attaches them to the profiler when it is on.
 */
import { monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks';
import type { ProfileSamplers } from './botProfile';

export function nodeProfileSamplers(): ProfileSamplers {
  const loop = monitorEventLoopDelay({ resolution: 10 }); loop.enable();
  const gcStats = new Map<string, { n: number; ms: number }>();
  const gc = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      const kind = String((e as unknown as { detail?: { kind?: number } }).detail?.kind ?? 'unknown');
      const g = gcStats.get(kind) ?? { n: 0, ms: 0 };
      g.n++; g.ms += e.duration; gcStats.set(kind, g);
    }
  });
  gc.observe({ entryTypes: ['gc'] });
  let cpuStart = process.cpuUsage();
  return {
    read() {
      const cpu = process.cpuUsage(cpuStart), mem = process.memoryUsage();
      return { cpuUserMs: cpu.user / 1000, cpuSystemMs: cpu.system / 1000,
        loopDelayMs: { p50: loop.percentile(50) / 1e6, p99: loop.percentile(99) / 1e6, max: loop.max / 1e6 },
        gc: Object.fromEntries(gcStats), heapUsedMb: mem.heapUsed / 1048576, rssMb: mem.rss / 1048576 };
    },
    reset() { cpuStart = process.cpuUsage(); gcStats.clear(); loop.reset(); },
    stop() { loop.disable(); gc.disconnect(); },
  };
}
