import { test, expect } from '@playwright/test';
import type { DiscRow, RedRow } from './heldMergeScene';

/**
 * XBOX-PERF piece 1 (product track: a test instrument). The disc's held weapons, arm B (stored order, unmerged) against
 * arm C (stored order, merged): the merge moves no pixel once the order is the same -- 0 differing pixels on every view
 * (every weapon x kit x side x band range), at least 200 lit; per weapon C's mesh count at most B's and C's `heldPieces`
 * sum equal to A's mesh count. THE RED CHECK: C against C with every merged `texSlot` lane zeroed (a geometry copy) must
 * differ somewhere over the weapons that have a multi-texture run, or the comparison could not see a wrong slot.
 * Each row printed as one line, `HELD-PIX-DISC` / `HELD-PIX-RED`, for a box's log.
 */
test('held merge: the disc weapons, stored order merged (C) draw what stored order unmerged (B) draws', async ({ page }) => {
  test.setTimeout(30 * 60_000);
  await page.route(/\/__held-merge-disc(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('/__held-merge-disc?renderer=xbox');
  const result = await page.evaluate(async () => {
    const path = '/e2e/heldMergeScene.ts';
    const fixture = await import(/* @vite-ignore */ path) as {
      compareHeldMergeDisc: () => Promise<{ backend: string; models: number; rows: DiscRow[]; red: RedRow[] }>;
    };
    return fixture.compareHeldMergeDisc();
  });
  console.log('HELD-PIX-DISC', JSON.stringify({ backend: result.backend, models: result.models, rows: result.rows.length }));
  for (const r of result.rows) console.log('HELD-PIX-DISC', JSON.stringify(r));
  for (const r of result.red) console.log('HELD-PIX-RED', JSON.stringify(r));
  const redModels = new Set(result.red.map((r) => r.model));
  const redTotal = result.red.reduce((n, r) => n + r.differing, 0);
  console.log('HELD-PIX-RED', JSON.stringify({ total: redTotal, models: [...redModels] }));

  expect(result.rows.length).toBeGreaterThan(0);
  const label = (r: DiscRow): string => `${r.model} ${r.kit} side ${r.side} ${r.range}`;
  for (const r of result.rows) {
    expect(r.lit, `lit pixels, ${label(r)}`).toBeGreaterThanOrEqual(200);
    expect(r.differing, `B vs C differing pixels, ${label(r)}`).toBe(0);
    expect(r.meshesC, `C's meshes at most B's, ${r.model}`).toBeLessThanOrEqual(r.meshesB);
    expect(r.piecesC, `C's heldPieces sum equals A's mesh count, ${r.model}`).toBe(r.meshesA);
  }
  // The red check needs a multi-texture run to have teeth: none found is a failure, not a pass.
  expect(redModels.size, 'weapons with a multi-texture run (texSlot)').toBeGreaterThan(0);
  expect(redTotal, 'zeroed texSlot lanes must move pixels').toBeGreaterThan(0);
});
