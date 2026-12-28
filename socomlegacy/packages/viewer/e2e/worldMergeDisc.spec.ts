import { test, expect } from '@playwright/test';
import type { DiscResult, DiscRow, Skipped } from './worldMergeDiscScene';
import { checkExtents } from './worldMergeExtent';

/**
 * XBOX-PERF piece 5 task 3 (product track: a test instrument). The disc's maps MP2, MP6, MP71 and MP72, each in its own
 * page: the world built fresh three times -- the world merge OFF, OFF AGAIN, ON -- and drawn from every spawn slot's eye
 * and from two sides of each of the ten entries with the most merged packets (`./worldMergeDiscScene`), each view the
 * majority of five reads. THE RULE: on every view ON differs from OFF in no more pixels than OFF AGAIN does (the base's
 * own flicker at depth ties); a view beyond it FAILS, its pixels located by an id pass (one flat colour a mesh, ON and OFF
 * AGAIN) to the entry, packets and textures each arm draws there. The arm must have acted: ON's base meshes fewer than
 * OFF's, and their `propPieces` sum OFF's base meshes exactly. THE RED CHECK: one merged mesh of ON given a geometry copy
 * whose second member's indices are not rebased must move pixels, above 0 in total, or the comparison could not see a
 * merge's fault; a map with no merged run prints that and fails.
 * A map absent from the served tree is skipped and the skip printed. Each row one JSON line, `WORLD-PIX-DISC` /
 * `WORLD-PIX-RED`, for a box's log.
 */
const MAPS = ['MP2', 'MP6', 'MP71', 'MP72'] as const;

for (const name of MAPS) {
  test(`world merge: ${name}, ON draws what OFF draws, within OFF's own flicker`, async ({ page }) => {
    // A whole map three times over at 480 x 270 in software GL, five reads a view: generous, and stated.
    test.setTimeout(90 * 60_000);
    await page.route(/\/__world-merge-disc(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
    await page.goto('/__world-merge-disc?renderer=xbox');
    const result = await page.evaluate(async (map) => {
      const path = '/e2e/worldMergeDiscScene.ts';
      const fixture = await import(/* @vite-ignore */ path) as { compareWorldMergeDisc: (m: string) => Promise<DiscResult | Skipped> };
      return fixture.compareWorldMergeDisc(map);
    }, name);
    if ('skipped' in result) {
      console.log('WORLD-PIX-DISC', JSON.stringify(result));
      test.skip(true, `${name}: ${result.skipped}`);
      return;
    }
    console.log('WORLD-PIX-DISC', JSON.stringify(result.summary));
    for (const r of result.rows) console.log('WORLD-PIX-DISC', JSON.stringify(r));
    for (const r of result.red) console.log('WORLD-PIX-RED', JSON.stringify(r));
    const redTotal = result.red.reduce((n, r) => n + r.differing, 0);
    const redCounted = result.red.filter((r) => r.note === null).length;
    console.log('WORLD-PIX-RED', JSON.stringify({ map: name, total: redTotal, views: redCounted }));
    const beyond = result.rows.filter((r) => r.onOff > r.offOff);
    console.log('WORLD-PIX-DISC', JSON.stringify({ map: name, views: result.rows.length, beyond: beyond.length,
      onOff: result.rows.reduce((n, r) => n + r.onOff, 0), offOff: result.rows.reduce((n, r) => n + r.offOff, 0) }));

    checkExtents(name, result.extents);
    const { worldOff, worldOn } = result.summary;
    expect(result.rows.length, `${name}: views`).toBeGreaterThan(0);
    expect(worldOn.meshes, `${name}: the arm acted (ON's base meshes fewer than OFF's)`).toBeLessThan(worldOff.meshes);
    expect(worldOn.pieces, `${name}: ON's propPieces sum is OFF's base meshes`).toBe(worldOff.meshes);
    const label = (r: DiscRow): string => `${name} ${r.view}: ON vs OFF ${r.onOff} px, OFF AGAIN vs OFF ${r.offOff} px; `
      + `located ${JSON.stringify(r.located?.pairs.slice(0, 4) ?? null)}`;
    // BY PLACE (the lane reader's finding: the count rule `onOff <= offOff` let k real pixels hide behind k of OFF's own
    // flicker anywhere in the view): a pixel ON differs from OFF counts unless OFF AGAIN differs from OFF at that SAME
    // place. Bounded at 0. The count rule's verdict is printed beside it (`countRule`) for the first run's comparison.
    const beyondPlaces = result.rows.reduce((n, r) => n + r.beyond, 0);
    for (const r of result.rows) {
      for (const p of r.beyondAt) console.log('WORLD-PIX-DISC-AT', JSON.stringify({ map: name, view: r.view, ...p }));
    }
    console.log('WORLD-PIX-DISC', JSON.stringify({ map: name, beyondByPlace: beyondPlaces, countRule: { viewsOver: beyond.length } }));
    for (const r of result.rows) {
      expect(r.drawsOn, `${name} ${r.view}: draws read`).toBeGreaterThan(0);
      expect(r.beyond, `${label(r)}; by place ${r.beyond} px beyond the control (WORLD-PIX-DISC-AT rows name them)`).toBe(0);
    }
    // The red check needs a merged run to have teeth: none is a failure, not a pass.
    expect(redCounted, `${name}: red-check views on a merged mesh`).toBeGreaterThan(0);
    expect(redTotal, `${name}: indices left unrebased must move pixels`).toBeGreaterThan(0);
  });
}
