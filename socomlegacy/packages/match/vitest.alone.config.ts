import { defineConfig } from 'vitest/config';
// LATER 567's precedent, for the match package (R565 (2), the controller, 2026-12-04): the files whose bounds are timed on
// the wall clock run in a project of their own, after every other file of the run, so the run's other files do not load
// the host under them. WM-29's blast bench asserts half a tick (8.333 ms); inside a loaded MATCH whole MP83's median read
// 8.82 ms while alone it read 5.31-5.95 (box-nsp, 2026-12-04): load, not a fault. Its budget is unchanged.
// `sequence.groupOrder` 2: vitest runs groups from the lowest, one after another, and the projects of ONE group side by
// side -- so this group follows central's (alone) group (1) instead of running beside it: the two are both wall-clock.
// The same settings as this package's own config (vitest.config.ts), which leaves these files out.
// replaySweepBound (2046's follow-up, R591 (1)): its sweep's bound is timed against REPLAYS_IDLE_LIMIT_MS.
export const ALONE = ['test/blastBroadPhaseBench.devdisc.test.ts', 'test/replaySweepBound.test.ts'];
export default defineConfig({
  // R646's review (seat-door, Codex): this project holds TWO wall-clock files, and vitest runs a project's files side by
  // side; one thread runs them in turn, so neither loads the host under the other (vitest 3.2's per-project option).
  test: { testTimeout: 30000, hookTimeout: 30000, name: '@s2u/match (alone)', include: ALONE, environment: 'node', pool: 'threads', poolOptions: { threads: { singleThread: true } }, isolate: false, setupFiles: ['./test/setup.ts'], sequence: { groupOrder: 2 } },
});
