import { defineConfig, devices } from '@playwright/test';

/**
 * LATER 1798 stage 7 (product track, OT.R53; a browser adaptation): the stats pages' STILLS for the owner to judge --
 * `/leaderboard`, `/player/<name>` and `/match/<id>` in each of their states, every `/api/*` read answered in the spec
 * by `page.route` (`e2e/leaderboardStills.spec.ts`). No disc, no maps, no match server: the dev server only serves the
 * pages' documents, so this config waits on `/` and not on the main config's `/maps/index.json`.
 *
 * Run from `socomlegacy/` (a heavy run: a browser; the host lock first):
 *   node node_modules/@playwright/test/cli.js test -c packages/viewer/playwright.leaderboard.config.ts
 * The stills land flat in `socomlegacy/logs/leaderboard-stills/stills/` (git-ignored). The spec skips outside this config
 * (`S2U_LB_STILLS`, set below), so the gate's `--e2e` under the main config counts it as skipped, never shoots.
 */
process.env['S2U_LB_STILLS'] ??= '1';
const port = Number(process.env['E2E_PORT'] ?? 5368);
export default defineConfig({
  testDir: './e2e',
  testMatch: 'leaderboardStills.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  reporter: 'list',
  outputDir: '../../logs/leaderboard-stills',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${port}`,
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    launchOptions: { executablePath: process.env['PW_CHROMIUM'] || undefined },
  },
  webServer: {
    command: `node ../node_modules/vite/bin/vite.js --config packages/viewer/vite.config.ts --port ${port} --strictPort`,
    cwd: '../..',
    url: `http://localhost:${port}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { VITE_S2U_ROOMS: 'off', VITE_S2U_LOCAL_PORT: '8868' },
  },
});
