// PAR-89 (research 305): Chris's spec from PR #90 at 14ece5c69, brought over as written. Not run at PAR-89's build
// (no browser in that slot): its first run is owed to the merge controller's browser window.
import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import type {} from '../src/hook';
import { unlockAudioWithoutLock } from './audioUnlock';

const iso = process.env.SOCOM_ISO;
test.skip(!iso || !existsSync(iso), 'requires the locally supplied ISO');

/**
 * #864: the pad's Cross pressed for 3 drawn frames, then released for 3. The game reads the pad once per frame and acts
 * on the release edge (traversalPage.ts padLanes: a frame that saw it down, then a frame that sees it up), so a press
 * timed in wall-clock ms (the old 200 ms) can fall wholly between two frames on a slow box (600 ms frames under the
 * software renderer) and never be seen. Counted in frames as e2e/forgeSaves.spec.ts's press does.
 */
const tapCross = (page: Page) => page.evaluate(async () => {
  const frames = (n: number) => new Promise<void>((done) => { const step = (k: number): void => { if (k <= 0) done(); else requestAnimationFrame(() => step(k - 1)); }; step(n); });
  const b = (window as any).slideTestPad.buttons[0];
  b.pressed = true; b.value = 1;
  await frames(3);
  b.pressed = false; b.value = 0;
  await frames(3);
});
test('Frostfire: original local slide loop starts once and stops at landing', async ({ page }, info) => {
  test.setTimeout(180000);
  await page.addInitScript(() => {
    localStorage.setItem('s2u.viewer.online', 'off');
    const pad = { id: 'Automated slide controller', index: 0, connected: true, mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })) };
    (window as any).slideTestPad = pad;
    Object.defineProperty(Navigator.prototype, 'getGamepads', { value: () => [pad, null, null, null] });
  });
  // Local traversal test, no synthetic match, no network or injected sound calls.
  await page.goto('/testroom?map=MP2&mode=play&devmode&noarmory&nomatch');
  await page.waitForFunction(() => !!window.__viewer);
  await page.locator('#disc-page-file').setInputFiles(iso!);
  await expect(page.locator('#status')).toContainText('FROSTFIRE (MP2)', { timeout: 120000 });
  await expect(page.locator('#status')).toContainText('triangles', { timeout: 120000 });
  await expect.poll(() => page.evaluate(() => window.__viewer.audio().map), { timeout: 120000 }).toBe('MP2');
  await expect.poll(() => page.evaluate(() => window.__viewer.loading().blocked), { timeout: 120000 }).toBe(false);
  // #992 / LATER 1943: unlocked with no pointer lock -- the old click at (610, 420) took the dev build's lock, and the
  // cursor's later move back turned the look 97.686 deg off the ladder, so the offer lapsed before the press.
  await unlockAudioWithoutLock(page);
  expect(await page.evaluate(() => window.__viewer.setMode('walk'))).toBe(true);
  // LC-1: walked into, the ladder is offered (CLIMB), not grabbed; the action press mounts it -- the original's
  // FUN_00550ef0 calls FUN_005b4b40 only under the press bit (D:L418120-418155). As `e2e/traversal.spec.ts` (1a683d59b):
  // the offer, then X -- here the pad's Cross, pressed and released (the living action fires on the release).
  const offered = await page.evaluate(() => {
    const v = window.__viewer;
    v.setCamera({ x: 547.5, y: 115.4, z: 869, yaw: 0, pitch: -5 });
    for (let i = 0; i < 90; i++) { v.walkFor(1 / 60, { forward: 1 }); if (v.traversal()?.prompt?.kind === 'ladder') break; }
    return { prompt: v.traversal()?.prompt, kind: v.traversal()?.kind, feet: v.feet() };
  });
  console.log('Slide mount setup', offered);
  expect({ prompt: offered.prompt, kind: offered.kind }).toEqual({ prompt: { visible: true, kind: 'ladder', automatic: false }, kind: 'none' });
  // #992: the pointer lock's state recorded once before the mount's press and once after (null, or the holder's tag).
  const lockHolder = () => page.evaluate(() => document.pointerLockElement?.tagName ?? null);
  const lockBefore = await lockHolder();
  await tapCross(page);
  const lockAfter = await lockHolder();
  console.log('Slide mount pointer lock', { before: lockBefore, after: lockAfter });
  await info.attach('pointer-lock', { body: JSON.stringify({ before: lockBefore, after: lockAfter }), contentType: 'application/json' });
  await expect.poll(() => page.evaluate(() => window.__viewer.traversal()?.kind), { intervals: [16, 50, 100] }).not.toBe('none');
  expect(['ladderMount', 'ladder']).toContain(await page.evaluate(() => window.__viewer.traversal()?.kind));
  await page.evaluate(() => window.__viewer.walkFor(3, { forward: 1 }));
  await expect.poll(() => page.evaluate(() => window.__viewer.traversal()?.kind)).toBe('ladder');
  const before = await page.evaluate(() => window.__viewer.audio().byName['~LADDER_SLIDE'] ?? 0);
  expect(await page.evaluate(() => window.__viewer.audio().ladderSlide)).toBe(false);
  await tapCross(page);
  await expect.poll(() => page.evaluate(() => window.__viewer.audio().byName['~LADDER_SLIDE'] ?? 0), { intervals: [50, 100, 200] }).toBe(before + 1);
  await expect.poll(() => page.evaluate(() => window.__viewer.traversal()?.kind)).toBe('none');
  expect(await page.evaluate(() => window.__viewer.audio().ladderSlide)).toBe(false);
  expect(await page.evaluate(() => window.__viewer.audio().byName['~LADDER_SLIDE'] ?? 0)).toBe(before + 1);
  await info.attach('slide-audio', { body: JSON.stringify(await page.evaluate(() => ({ audio: window.__viewer.audio(), traversal: window.__viewer.traversal() }))), contentType: 'application/json' });
});
