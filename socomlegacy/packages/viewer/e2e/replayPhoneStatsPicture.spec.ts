import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * OT.R332 (a browser adaptation): on a phone the replay viewer offers the Stats switch only to who had turned the stats panel
 * off. The real viewer over a made-up recording (`../test/browser/replayPhoneStatsHarness.ts`; no disc, no match), touched by
 * a finger and reached by Tab, pictured upright and on its side, with the switch and without. The rule itself is
 * `test/modern/replays/arcViewer.test.ts`. Written to `PHONE_STATS_SHOTS` (default `logs/phone-stats/`, git-ignored).
 */
const SHOTS = process.env['PHONE_STATS_SHOTS'] ?? fileURLToPath(new URL('../../../../logs/phone-stats/', import.meta.url));
const PAGE = `<!doctype html><html lang="en" data-input="pointer" data-console><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/src/ds/index.css"><link rel="stylesheet" href="/src/console/console.css"></head><body><script type="module" src="/test/browser/replayPhoneStatsHarness.ts"></script></body></html>`;
const UPRIGHT = { width: 390, height: 844 }, SIDE = { width: 844, height: 390 };
test.use({ viewport: UPRIGHT, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

async function open(page: Page, kept: 'off' | null): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((value) => { if (value) localStorage.setItem('s2u.replay.stats.v1', value); else localStorage.removeItem('s2u.replay.stats.v1'); }, kept);
  await page.route('**/__replay-phone-stats', (route) => route.fulfill({ contentType: 'text/html', body: PAGE }));
  await page.goto('/__replay-phone-stats');
  await expect(page.locator('[data-arc][data-layout="phone"]')).toBeVisible();
  return errors;
}
const shoot = async (page: Page, name: string): Promise<void> => { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };

for (const [kept, name] of [['off', 'panel-off-before'], [null, 'everybody-else']] as const) {
  test(`a phone, ${name}: the camera picker upright and on its side`, async ({ page }) => {
    const errors = await open(page, kept);
    const stats = page.locator('[data-stats-toggle]');
    for (const [way, size] of [['upright', UPRIGHT], ['side', SIDE]] as const) {
      await page.setViewportSize(size);
      const camera = page.locator('[data-arc-camera]');
      if (await camera.getAttribute('aria-expanded') !== 'true') await camera.tap();
      await expect(camera).toHaveAttribute('aria-expanded', 'true');
      if (kept === null) await expect(stats).toBeHidden();
      else {
        // On its side the menu is taller than its box, as it was before this switch: pictured as it opens, then scrolled to the foot.
        await shoot(page, `${name}-${way}-as-opened`);
        await stats.scrollIntoViewIfNeeded();
        await expect(stats).toBeInViewport({ ratio: 1 });
        const box = (await stats.boundingBox())!;
        expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height, `${way}: whole on the screen`).toBe(true);
        expect(box.height, `${way}: a finger's height`).toBeGreaterThanOrEqual(40);
      }
      await shoot(page, `${name}-${way}`);
    }
    if (kept === 'off') {
      await stats.tap();
      await expect(stats).toHaveAttribute('aria-pressed', 'true');
      await expect(stats, 'still there after the press').toBeVisible();
      await shoot(page, `${name}-pressed-on-side`);
      await stats.tap();
      expect(await page.evaluate(() => (window as unknown as { phoneStats: { told: boolean[] } }).phoneStats.told.slice(-2))).toEqual([true, false]);
      let reached = false;
      for (let i = 0; i < 40 && !reached; i++) { await page.keyboard.press('Tab'); reached = await stats.evaluate((b) => document.activeElement === b); }
      expect(reached, 'Tab reaches it').toBe(true);
    }
    expect(errors).toEqual([]);
  });
}
