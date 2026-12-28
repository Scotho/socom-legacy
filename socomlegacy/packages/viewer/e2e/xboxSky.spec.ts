import { expect, test } from '@playwright/test';
import type { probeXboxSky } from './xboxSkyScene';

test('raw sky chunks and attached facades move out of view and return with the scene journal', async ({ page }) => {
  await page.route('/__xbox-sky', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('/__xbox-sky');
  const results = await page.evaluate(async () => {
    const path = '/e2e/xboxSkyScene.ts';
    const probe = await import(/* @vite-ignore */ path) as { probeXboxSky: typeof probeXboxSky };
    return probe.probeXboxSky();
  });
  expect(results).toHaveLength(6);
  for (const result of results) {
    if (result.x === 0) expect(result.red, JSON.stringify(result)).toBeGreaterThan(200);
    else expect(result.red, JSON.stringify(result)).toBe(0);
  }
});
