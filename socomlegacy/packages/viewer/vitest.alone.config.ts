import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';
// LATER 567's precedent, for the viewer package (R591 (1), the controller, 2026-12-04): a file whose bound is timed on
// the wall clock runs in a project of its own, after every other file of the run, so the run's other files do not load
// the host under it. unifiedController's three STICK_* sweeps (every percent down and back) read 24-25 s inside a
// loaded whole: load, not a fault; their budget is 60 s since R635 (box-sw2: 26.3-30.5 s alone under load; the test's
// own note). A vitest project takes whole files, so the file
// moves whole. `sequence.groupOrder` 3: after central's (alone) group (1) and match's (2), one group after another.
// The same settings as this package's own config (vitest.config.ts), which leaves these files out.
export const ALONE = ['test/console/unifiedController.test.ts'];

/** As vitest.config.ts: the full commit `vite.config.ts` writes into `__VIEWER_COMMIT__`. */
function gitCommit(): string {
  try {
    const hash = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /^[a-f0-9]{40}$/.test(hash) ? hash : '';
  } catch {
    return '';
  }
}

export default defineConfig({
  define: { __VIEWER_COMMIT__: JSON.stringify(gitCommit()) },
  // One worker (this package's default pool, forks): a second wall-clock file added here runs after the first, never beside it.
  test: { testTimeout: 30000, hookTimeout: 30000, name: '@s2u/viewer (alone)', include: ALONE, environment: 'node', poolOptions: { forks: { singleFork: true } }, sequence: { groupOrder: 3 } },
});
