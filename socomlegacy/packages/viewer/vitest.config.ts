import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { configDefaults, defineConfig } from 'vitest/config';
import { LongFirst } from '../../vitest.order';
import { ALONE } from './vitest.alone.config';
// Node by default: most of the viewer's tests touch no DOM, and a jsdom set-up per file was most of the suite's time
// (TA-SPEED, 2026-10-02). A file that needs a window or a document says so on its first line:
// `// @vitest-environment jsdom`. Under node some sources take their no-DOM branch (src/traversalPage.ts dispatches
// no window event, src/playersOnline.ts has no document visibility): a test of that behaviour needs the header.

/** The same full commit `vite.config.ts` writes into `__VIEWER_COMMIT__`, so a plain-pack test records a real toolCommit. */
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
  // R591 (1): the wall-clock files run alone, after the rest, in vitest.alone.config.ts's project.
  test: { testTimeout: 30000, hookTimeout: 30000, include: ['test/**/*.test.ts'], exclude: [...configDefaults.exclude, ...ALONE], environment: 'node',
    // One id for the whole run: a long test in parts adds its parts up (test/support/corpusParts.ts).
    env: { S2U_RUN_ID: randomUUID() },
    sequence: { sequencer: LongFirst } },
});
