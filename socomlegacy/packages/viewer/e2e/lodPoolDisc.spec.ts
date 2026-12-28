import { test, expect } from '@playwright/test';
import type { PoolPixResult, PoolRule, PoseRow } from './lodPoolDiscScene';

/**
 * XBOX-PERF piece 2, T8 (product track: a test instrument; plan section 3 row T8, section 2 (a)-(c), section 4's poses).
 * Frostfire built with the level-of-detail pool off and on, a fresh world an arm, at poses computed from the census
 * (`lodPoolDiscScene.ts`): what the pool changes in the picture, every differing pixel classed.
 *
 * A pose passes when:
 *  - its control (OFF against a second fresh OFF) differs nowhere -- else the pose is not usable, and fails saying so;
 *  - the pool acted: OFF pools nothing; ON pools (where the pose expects it), its meshes on the camera's layers are OFF's
 *    less the pooled members plus the pools drawn, and the pose's target member is as the band says (pooled on the
 *    plateau, unpooled mid-ramp, not drawn beyond);
 *  - `insidePooled` and `elsewhere` are 0 (a differing pixel inside a surface, or off the pooled props, is a fault);
 *  - `outlinePooled` (the float32 class the plan expects: a pooled prop's silhouette) is at most `S2U_POOL_OUTLINE_MAX`
 *    a pose (default 0: today a non-zero outline count fails AND is printed; the owner rules on the class, then the
 *    controller sets the bound);
 *  - P6 (an effect light): the light reaches some of the row's members, and no pooled pixel is brighter ON than OFF.
 * THE POOL MADE EXACT: the test runs both rules, `partBare` (today's, baked) and `gapless` (a member's own matrix in the
 * shader, nothing baked), and the bound is `S2U_POOL_OUTLINE_MAX`, default 0, for EVERY class of differing pixel now --
 * outline, inside, elsewhere -- each count printed; every differing pixel is located (`POOL-PIX-AT`, up to 200 a pose, its
 * class named). A pose whose ON arm pooled no member tests nothing: `POOL-PIX-UNTESTED` names it, and more than
 * `S2U_POOL_UNTESTED_MAX` (default 0) of them fails. Each arm takes its far plane and its fog from its own world; the
 * page's renderer string is printed. `S2U_POOL_RULES` picks the rules (default both, comma separated).
 * THE RED CHECK: one pooled member moved a unit in a copy of its pool's geometry must change the ON frame.
 *
 * SKIPPED, said, unless `S2U_POOL_PROOF=1` asks for it (LATER 2746): the pool ships with its switch OFF, and today both cases
 * fail the same way every time -- `partBare` differs, as is known of the baked pool, and `gapless` measures nothing (the survey
 * in `lodPoolDiscScene.ts` never tries that rule). The switch is not turned on before this proof is mended and green.
 *
 * Lines: `POOL-PIX` a pose (and a head line with the survey), `POOL-PIX-LIGHT` the effect-light pose, `POOL-PIX-AT` up to
 * 20 located `insidePooled` / `elsewhere` pixels of a pose (x, y from the bottom-left, readPixels' origin; colours OFF
 * and ON; the mesh in each arm), `POOL-PIX-RED` the red check. Every failure is collected, named by pose, and the
 * whole list fails once, after every line is printed.
 *
 * Time: three builds of the whole map and about 7 poses x 3 arms x 7 renders at 480 x 270 in software GL on a box: the
 * test's limit is 60 minutes.
 */
const OUTLINE_MAX_RAW = process.env['S2U_POOL_OUTLINE_MAX'] ?? '0';
const OUTLINE_MAX = Number(OUTLINE_MAX_RAW);
const UNTESTED_MAX = Number(process.env['S2U_POOL_UNTESTED_MAX'] ?? '0');
const PROOF = process.env['S2U_POOL_PROOF'] === '1';
const RULES = (process.env['S2U_POOL_RULES'] ?? 'partBare,gapless').split(',').filter((r): r is PoolRule => r === 'partBare' || r === 'gapless');

for (const rule of RULES) test(`LOD pool (${rule}): on against off, no differing pixel of any class`, async ({ page }) => {
  test.skip(!PROOF, 'NOT RUN: the proof of a drawing pool whose switch is OFF, not green yet (LATER 2746); S2U_POOL_PROOF=1 runs it');
  test.setTimeout(60 * 60_000);
  expect(Number.isFinite(OUTLINE_MAX) && OUTLINE_MAX >= 0, `S2U_POOL_OUTLINE_MAX is a number of pixels ("${OUTLINE_MAX_RAW}")`).toBe(true);
  await page.route(/\/__lod-pool-disc(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('/__lod-pool-disc?renderer=xbox');
  const result = await page.evaluate(async (which) => {
    const path = '/e2e/lodPoolDiscScene.ts';
    const fixture = await import(/* @vite-ignore */ path) as { comparePoolDisc: (rule: PoolRule) => Promise<PoolPixResult> };
    return fixture.comparePoolDisc(which);
  }, rule);

  console.log('POOL-PIX', JSON.stringify({ rule: result.rule, renderer: result.renderer, far: result.far, backend: result.backend, size: result.size, survey: result.survey, poses: result.poses.length, outlineMax: OUTLINE_MAX }));
  const line = (r: PoseRow): string => JSON.stringify({ ...r, at: undefined });
  for (const r of result.rows) {
    console.log(r.light ? 'POOL-PIX-LIGHT' : 'POOL-PIX', line(r));
    if (r.at.length) console.log('POOL-PIX-AT', JSON.stringify({ rule, pose: r.pose, outlinePooled: r.outlinePooled, insidePooled: r.insidePooled, elsewhere: r.elsewhere, pixels: r.at }));
  }
  console.log('POOL-PIX-RED', JSON.stringify(result.red));
  const outlineTotal = result.rows.reduce((n, r) => n + r.outlinePooled, 0);
  console.log('POOL-PIX', JSON.stringify({ rule, outlinePooledTotal: outlineTotal, outlineMax: OUTLINE_MAX,
    insidePooledTotal: result.rows.reduce((n, r) => n + r.insidePooled, 0), elsewhereTotal: result.rows.reduce((n, r) => n + r.elsewhere, 0) }));

  const untested = result.rows.filter((r) => r.pooled <= 0 && r.control === 0).map((r) => r.pose);
  for (const pose of untested) console.log('POOL-PIX-UNTESTED', JSON.stringify({ rule, pose }));
  const failures: string[] = [];
  if (untested.length > UNTESTED_MAX) failures.push(`POOL-PIX-UNTESTED: ${untested.length} pose(s) pooled nothing (${untested.join(', ')}), above S2U_POOL_UNTESTED_MAX ${UNTESTED_MAX}`);
  if (result.survey.pools <= 0) failures.push(`survey: no pool built in the ON world (${result.survey.notes.join('; ') || 'no note'})`);
  if (result.rows.length === 0) failures.push('no pose was drawn');
  for (const r of result.rows) {
    const at = `${r.pose}:`;
    if (r.control !== 0) { failures.push(`${at} the control (OFF against OFF) differs on ${r.control} px: the pose is not usable`); continue; }
    if (r.poolsOff !== 0 || r.pooledOff !== 0) failures.push(`${at} the OFF arm pools (${r.poolsOff} pools, ${r.pooledOff} members)`);
    if (r.pools <= 0) failures.push(`${at} the ON arm built no pool`);
    if (r.expectPooled && r.pooled <= 0) failures.push(`${at} the ON arm pooled nothing: the pool did not form`);
    if (r.meshesOn !== r.meshesExpected) {
      failures.push(`${at} ON meshes ${r.meshesOn}, expected OFF's ${r.meshesOff} - ${r.pooled} pooled + ${r.poolsVisible} pools = ${r.meshesExpected}`);
    }
    if (r.expectTarget !== null && r.targetOn !== r.expectTarget) failures.push(`${at} the target member is ${r.targetOn} ON, expected ${r.expectTarget}`);
    if (r.insidePooled !== 0) failures.push(`${at} ${r.insidePooled} differing px INSIDE a pooled surface`);
    if (r.elsewhere !== 0) failures.push(`${at} ${r.elsewhere} differing px off the pooled props`);
    if (r.outlinePooled > OUTLINE_MAX) failures.push(`${at} ${r.outlinePooled} outline px on pooled props, above S2U_POOL_OUTLINE_MAX ${OUTLINE_MAX}`);
    if (r.light) {
      if (r.light.membersInReach <= 0) failures.push(`${at} the effect light reaches none of the row's members`);
      if (r.light.overlaysOn <= 0 || r.light.overlaysOff <= 0) failures.push(`${at} the effect light shows no overlay (OFF ${r.light.overlaysOff}, ON ${r.light.overlaysOn})`);
      if (r.brighter !== 0) failures.push(`${at} ${r.brighter} pooled px brighter ON than OFF under the effect light`);
    }
  }
  // The red check needs a pooled member in view and a layout that places it: none is a failure, not a pass.
  if (result.red.note) failures.push(`red check: ${result.red.note}`);
  if (!(result.red.differing > 0)) failures.push(`red check: a member moved a unit in the pool's geometry changed no pixel (${result.red.pose})`);
  expect(failures, 'the pool\'s pixel faults, by pose').toEqual([]);
});
