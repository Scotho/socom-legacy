import { test, expect } from '@playwright/test';
import type { IsoResult, Skipped } from './worldMergeDiscScene';
import { checkExtents } from './worldMergeExtent';

/** Merged entries the isolate may leave untested on a map (Codex B(iii)); 0 unless the controller sets one on the owner's word. */
const UNTESTED_MAX = Math.max(0, Number(process.env['S2U_WORLD_ISOLATE_UNTESTED_MAX'] ?? 0) || 0);

/**
 * XBOX-PERF piece 5 task 3 (product track: a test instrument). For MP2, MP6, MP71 and MP72, each in its own page: every
 * entry the world merge merges (an ON mesh with `propPieces` above 1) drawn ALONE -- the rest of the world hidden after
 * the view's frame -- from two sides, the merge OFF against ON, each the majority of five reads: 0 differing pixels on
 * every row, which separates the arm's own arithmetic from the scene around it. Per entry ON has fewer meshes than OFF and
 * its `propPieces` sum OFF's meshes. A map absent from the served tree is skipped and the skip printed. Each row one JSON
 * line, `WORLD-PIX-ISO`.
 */
const MAPS = ['MP2', 'MP6', 'MP71', 'MP72'] as const;

for (const name of MAPS) {
  test(`world merge: ${name}, each merged entry drawn alone is today's picture`, async ({ page }) => {
    // Two whole worlds alive, each merged entry from two sides, five reads a view, in software GL.
    test.setTimeout(60 * 60_000);
    await page.route(/\/__world-merge-iso(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
    await page.goto('/__world-merge-iso?renderer=xbox');
    const result = await page.evaluate(async (map) => {
      const path = '/e2e/worldMergeDiscScene.ts';
      const fixture = await import(/* @vite-ignore */ path) as { compareWorldMergeIsolate: (m: string) => Promise<IsoResult | Skipped> };
      return fixture.compareWorldMergeIsolate(map);
    }, name);
    if ('skipped' in result) {
      console.log('WORLD-PIX-ISO', JSON.stringify(result));
      test.skip(true, `${name}: ${result.skipped}`);
      return;
    }
    console.log('WORLD-PIX-ISO', JSON.stringify({ map: result.map, backend: result.backend, entries: result.entries, predicted: result.predicted, rows: result.rows.length,
      differing: result.rows.reduce((n, r) => n + r.differing, 0), untested: result.untested.length, untestedMax: UNTESTED_MAX,
      notAtRest: result.notAtRest.length }));
    for (const r of result.rows) console.log('WORLD-PIX-ISO', JSON.stringify(r));
    for (const u of result.untested) console.log('WORLD-ISOLATE-UNTESTED', JSON.stringify(u));
    // Not drawn at rest by the page itself (an alternate state, a node switched off): it cannot differ in a frame nobody
    // draws -- counted apart, never as untested (the first T4 run's four entries).
    for (const u of result.notAtRest) console.log('WORLD-ISOLATE-NOT-AT-REST', JSON.stringify(u));
    // The exemption is the map's own record (an alternate entry) honoured by BOTH arms; an arm that draws it is a failure.
    for (const u of result.restMismatch) console.log('WORLD-ISOLATE-REST-MISMATCH', JSON.stringify(u));
    expect(result.restMismatch, `${name}: entries off at rest by the map's record that an arm draws`).toEqual([]);
    checkExtents(name, result.extents);

    // The arm merged something here, or the check compared nothing; and each merged entry (the built view's own runs)
    // was seen alone in some view, or it is counted untested (Codex B(iii)) -- never passed for another entry's view.
    expect(result.entries, `${name}: entries the arm merged`).toBeGreaterThan(0);
    expect(result.untested.length, `${name}: merged entries no view drew alone (WORLD-ISOLATE-UNTESTED rows name them)`).toBeLessThanOrEqual(UNTESTED_MAX);
    for (const r of result.rows) {
      const at = `${name} ${r.view} (${r.model})`;
      expect(r.meshesOn, `${at}: ON's meshes fewer than OFF's`).toBeLessThan(r.meshesOff);
      expect(r.piecesOn, `${at}: ON's propPieces sum is OFF's meshes`).toBe(r.meshesOff);
      expect(r.differing, `${at}: OFF vs ON alone, max step ${r.max}`).toBe(0);
    }
  });
}
