import { test, expect } from '@playwright/test';
import type { LightCase, LightRow } from './heldMergeScene';

/**
 * XBOX-PERF piece 1 (product track: a test instrument). The disc's held weapons, arm B (stored order, unmerged) against
 * arm C (stored order, merged), side 0, the near band range, the `scope` kit, under one effect light (placed as the earlier
 * body review placed it), with the night-vision row on, and with the thermal row on. Each row one `HELD-PIX-LIGHT` line.
 *
 * The lens rows must be 0. The effect light's differences are LOCATED, never waved through (the lane's rule;
 * `heldMergeScene.ts` `locateLight`): each differing view prints one `HELD-PIX-LIGHT-AT` line -- up to 20 pixels, each
 * with its B and C colour, the packets covering it, and whether a pair of them drawn alone under the same light
 * reproduces both values. An unexplained pixel always fails, naming the view; explained ones pass only while their
 * total over all weapons is at most `S2U_HELD_LIGHT_MAX`.
 *
 * The default is 0: a real GPU is held to none (a rendered run on one read 0 on every view, 129 of 129). A SOFTWARE
 * renderer is the one run that opts in to a tolerance, `S2U_HELD_LIGHT_MAX=1` (the lane's box jobs set it): the owner's
 * ruling of 2026-12-13, said in the lane controller's seat about 00:17Z ("accepted on the one pixel dif") and recorded
 * in the lane's Log (the CPU frame budget plan): under a software renderer one pixel of the Remington 700 (scope kit,
 * side 0, near; packets 1 and 2 of `rem700_high` overlap there) differs by one colour level under an effect light when
 * the weapon is merged (one overlay a merged mesh where there was one a packet). Codex's review of 564d0b25a5,
 * finding 2: the tolerance is never the default, so an explained difference on hardware cannot pass unseen.
 */
const LIGHT_MAX_RAW = process.env['S2U_HELD_LIGHT_MAX'] ?? '0';
const LIGHT_MAX = Number(LIGHT_MAX_RAW);

test('held merge: under an effect light and the lens rows, merged (C) draws what unmerged (B) draws', async ({ page }) => {
  test.setTimeout(30 * 60_000);
  expect(Number.isFinite(LIGHT_MAX) && LIGHT_MAX >= 0, `S2U_HELD_LIGHT_MAX is a number of pixels ("${LIGHT_MAX_RAW}")`).toBe(true);
  await page.route(/\/__held-merge-light(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('/__held-merge-light?renderer=xbox');
  const result = await page.evaluate(async () => {
    const path = '/e2e/heldMergeScene.ts';
    const fixture = await import(/* @vite-ignore */ path) as { compareHeldLight: (which: LightCase) => Promise<{ backend: string; rows: LightRow[] }> };
    const rows: LightRow[] = [];
    let backend = '';
    for (const which of ['effect', 'nvg', 'thermal'] as LightCase[]) {
      const r = await fixture.compareHeldLight(which);
      backend = r.backend; rows.push(...r.rows);
    }
    return { backend, rows };
  });
  console.log('HELD-PIX-LIGHT', JSON.stringify({ backend: result.backend, rows: result.rows.length }));
  for (const r of result.rows) console.log('HELD-PIX-LIGHT', JSON.stringify({ ...r, at: undefined }));   // the location: its own line
  const effect = result.rows.filter((r) => r.case === 'effect');
  const effectDiffering = effect.reduce((n, r) => n + r.differing, 0);
  console.log('HELD-PIX-LIGHT', JSON.stringify({ effectDiffering, max: LIGHT_MAX,
    effectOverlaysB: effect.reduce((n, r) => n + r.overlaysB, 0), effectOverlaysC: effect.reduce((n, r) => n + r.overlaysC, 0) }));
  for (const r of effect.filter((x) => x.differing > 0)) {
    console.log('HELD-PIX-LIGHT-AT', JSON.stringify({ model: r.model, kit: r.kit, side: r.side, range: r.range, differing: r.differing,
      located: r.at?.located ?? 0, unexplained: r.at?.unexplained ?? r.differing, explained: !!r.at && r.at.unexplained === 0,
      note: r.at ? r.at.note : 'no location ran', pixels: r.at?.pixels ?? [] }));   // the scene's note: null when all explained
  }

  expect(result.rows.length).toBeGreaterThan(0);
  const label = (r: LightRow): string => `${r.case} ${r.model} ${r.kit} side ${r.side} ${r.range}`;
  for (const r of result.rows) {
    expect(r.lit, `lit pixels, ${label(r)}`).toBeGreaterThanOrEqual(200);
    if (r.case !== 'effect') expect(r.differing, `B vs C differing pixels, ${label(r)}`).toBe(0);
  }
  const unexplained = effect.filter((r) => r.differing > 0 && (!r.at || r.at.unexplained > 0))
    .map((r) => `${label(r)}: ${r.at?.unexplained ?? r.differing} of ${r.differing} px unexplained`);
  expect(unexplained, 'effect-light pixels no overlapping packet pair explains').toEqual([]);
  expect(effectDiffering, 'effect-light differing pixels over all weapons, at most S2U_HELD_LIGHT_MAX').toBeLessThanOrEqual(LIGHT_MAX);
});
