import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { test, expect, type TestInfo } from '@playwright/test';
import type { KitRow, OrderImages, OrderRow } from './heldMergeScene';

/**
 * XBOX-PERF piece 1 (product track: a test instrument). The disc's held weapons, arm A (today: three's own opaque order)
 * against arm B (stored order, unmerged): RECORDED AND LOCATED, not bounded. Where they differ, the coincident pairs are
 * found by a pair isolate (`heldMergeScene.ts` `compareHeldOrder`) and every differing pixel must lie in some coincident
 * pair's footprint; a view with unexplained pixels FAILS, named with its count. Located differences do not fail: they
 * go to the owner. Each differing view printed as one `HELD-PIX-ORDER` line with its pairs.
 *
 * For the owner, each changed view's four images (made in the page: `off`, `on`, `diff` with the differing pixels
 * magenta, `zoom` the three cut to the differing box and scaled up) are written under the test's output directory as
 * `held-order/<model>-<kit>-side<n>-<range>-{off,on,diff,zoom}.png`, attached to the test, and named on one
 * `HELD-PIX-ORDER-IMG` line a view; `held-order/SHEET.png` stacks one zoom strip per (model, side, differing-pixel set),
 * labelled with the kits and ranges it stands for.
 */
test('held order: every pixel stored order (B) moves from today (A) lies on a coincident pair', async ({ page }, testInfo) => {
  test.setTimeout(60 * 60_000);
  await page.route(/\/__held-order(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('/__held-order?renderer=xbox');
  const result = await page.evaluate(async () => {
    const path = '/e2e/heldMergeScene.ts';
    const fixture = await import(/* @vite-ignore */ path) as {
      compareHeldOrder: () => Promise<{ backend: string; models: number; rows: OrderRow[]; sheet: string | null }>;
    };
    return fixture.compareHeldOrder();
  });
  const differing = result.rows.filter((r) => r.differing > 0);
  console.log('HELD-PIX-ORDER', JSON.stringify({ backend: result.backend, models: result.models, views: result.rows.length, differing: differing.length }));
  for (const r of differing) {
    console.log('HELD-PIX-ORDER', JSON.stringify({ model: r.model, kit: r.kit, side: r.side, range: r.range, differing: r.differing, max: r.max,
      unexplained: r.unexplained, drawnPieces: r.drawnPieces, candidates: r.candidates, note: r.note, pairs: r.pairs }));
  }

  // The owner's images (written, attached, named); none when no view differs.
  const write = (relative: string, base64: string): Promise<void> => writeImage(testInfo, relative, base64);
  const withImages = differing.filter((r) => r.images);
  if (!withImages.length) console.log('HELD-PIX-ORDER-IMG', JSON.stringify({ views: 0 }));
  for (const r of withImages) {
    const images = r.images!;
    const files = await writeFour(testInfo, `held-order/${safe(r.model)}-${r.kit}-side${r.side}-${r.range}`, images);
    console.log('HELD-PIX-ORDER-IMG', JSON.stringify({ model: r.model, kit: r.kit, side: r.side, range: r.range, differing: r.differing, box: images.box, files }));
  }
  if (withImages.length && result.sheet) {
    await write('held-order/SHEET.png', result.sheet);
    console.log('HELD-PIX-ORDER-IMG', JSON.stringify({ sheet: 'held-order/SHEET.png', views: withImages.length }));
  }

  expect(result.rows.length).toBeGreaterThan(0);
  const unexplained = differing.filter((r) => r.unexplained > 0).map((r) => `${r.model} ${r.kit} side ${r.side} ${r.range}: ${r.unexplained} px`);
  expect(unexplained, 'A vs B pixels on no coincident pair').toEqual([]);
});

/**
 * THE KIT NODES FROM MORE SIDES (a review finding on the arm; `heldMergeScene.ts` `compareHeldOrderKit`): every weapon
 * with an exempt packet (the thermal scope, the silencer), the kit that shows that node, A against B from twelve
 * directions (`KIT_DIRECTIONS`), the near range. One `HELD-PIX-ORDER-KIT` line a view, its pairs marked `kitPair`, and a
 * summary; a differing view's four images under `held-order-kit/`. Located differences do not fail (they go to the
 * owner); an unexplained pixel does, as in the main comparison.
 */
test('held order: the exempt kit nodes from twelve directions -- every pixel stored order moves lies on a coincident pair', async ({ page }, testInfo) => {
  test.setTimeout(60 * 60_000);
  await page.route(/\/__held-order-kit(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('/__held-order-kit?renderer=xbox');
  const result = await page.evaluate(async () => {
    const path = '/e2e/heldMergeScene.ts';
    const fixture = await import(/* @vite-ignore */ path) as { compareHeldOrderKit: () => Promise<{ backend: string; rows: KitRow[] }> };
    return fixture.compareHeldOrderKit();
  });
  for (const r of result.rows) {
    console.log('HELD-PIX-ORDER-KIT', JSON.stringify({ model: r.model, node: r.node, kit: r.kit, direction: r.direction, lit: r.lit, differing: r.differing,
      max: r.max, unexplained: r.unexplained, candidates: r.candidates, note: r.note, pairs: r.pairs }));
  }
  const changed = result.rows.filter((r) => r.differing > 0);
  const kitPairs = changed.reduce((n, r) => n + r.pairs.filter((p) => p.kitPair).length, 0);
  const kitPixels = changed.reduce((n, r) => n + r.pairs.filter((p) => p.kitPair).reduce((m, p) => m + p.footprint, 0), 0);
  console.log('HELD-PIX-ORDER-KIT', JSON.stringify({ backend: result.backend, views: result.rows.length, differing: changed.length, kitPairs, kitPixels,
    models: [...new Set(result.rows.map((r) => r.model))] }));
  for (const r of changed) {
    if (!r.images) continue;
    const files = await writeFour(testInfo, `held-order-kit/${safe(r.model)}-${safe(r.node)}-${r.direction}`, r.images);
    console.log('HELD-PIX-ORDER-KIT-IMG', JSON.stringify({ model: r.model, node: r.node, direction: r.direction, differing: r.differing, box: r.images.box, files }));
  }

  expect(result.rows.length, 'views of a weapon with an exempt node').toBeGreaterThan(0);
  const unexplained = changed.filter((r) => r.unexplained > 0).map((r) => `${r.model} ${r.node} ${r.direction}: ${r.unexplained} px`);
  expect(unexplained, 'A vs B pixels on no coincident pair (kit sweep)').toEqual([]);
});

/** A file-name-safe form of a model or node name. */
function safe(name: string): string {
  return name.replace(/[^\w.-]/g, '_');
}

/** One PNG (base64) written under the test's output directory at `relative`, and attached to the test. */
async function writeImage(testInfo: TestInfo, relative: string, base64: string): Promise<void> {
  const file = testInfo.outputPath(relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(base64, 'base64'));
  await testInfo.attach(relative, { path: file, contentType: 'image/png' });
}

/** A changed view's four images as `<stem>-{off,on,diff,zoom}.png`; the relative paths, in that order. */
async function writeFour(testInfo: TestInfo, stem: string, images: OrderImages): Promise<string[]> {
  const files: string[] = [];
  for (const [name, data] of [['off', images.off], ['on', images.on], ['diff', images.diff], ['zoom', images.zoom]] as [string, string][]) {
    const relative = `${stem}-${name}.png`;
    await writeImage(testInfo, relative, data);
    files.push(relative);
  }
  return files;
}
