import { defineConfig } from 'vitest/config';
// The files that run alone, after the others: none is published yet (NOTE.md).
export const ALONE: string[] = [];
export default defineConfig({
  // One thread: a second wall-clock file added here runs after the first, never beside it (as match's alone project).
  test: { testTimeout: 30000, hookTimeout: 30000, name: '@s2u/central (alone)', include: ALONE, environment: 'node', pool: 'threads', poolOptions: { threads: { singleThread: true } }, isolate: false, setupFiles: ['../match/test/setup.ts'], sequence: { groupOrder: 1 } },
});
