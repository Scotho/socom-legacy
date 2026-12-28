import { test, expect } from '@playwright/test';
import type { IsoRow } from './heldMergeScene';

/**
 * XBOX-PERF piece 1 (product track: a test instrument). The nodes the arm leaves untagged and unmerged
 * (`heldOrderExempt`): the thermal scope's node drawn alone (kit `thermal`) and the silencer's node drawn alone (kit
 * `scope`), arm A (switch off) against arm C (switch on), both sides, both band ranges: 0 differing pixels. Each row one
 * `HELD-PIX-ISO` line.
 */
test('held merge: the thermal scope and the silencer drawn alone are today\'s picture with the switch on', async ({ page }) => {
  test.setTimeout(15 * 60_000);
  await page.route(/\/__held-merge-iso(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('/__held-merge-iso?renderer=xbox');
  const result = await page.evaluate(async () => {
    const path = '/e2e/heldMergeScene.ts';
    const fixture = await import(/* @vite-ignore */ path) as { compareHeldIsolate: () => Promise<{ backend: string; rows: IsoRow[] }> };
    return fixture.compareHeldIsolate();
  });
  console.log('HELD-PIX-ISO', JSON.stringify({ backend: result.backend, rows: result.rows.length }));
  for (const r of result.rows) console.log('HELD-PIX-ISO', JSON.stringify(r));

  // At least one exempt node drawn somewhere on the disc's weapons, or the check compared nothing.
  expect(result.rows.filter((r) => r.lit > 0).length, 'views with an exempt node drawn').toBeGreaterThan(0);
  for (const r of result.rows) expect(r.differing, `A vs C, ${r.node} alone, ${r.model} side ${r.side} ${r.range}`).toBe(0);
});
