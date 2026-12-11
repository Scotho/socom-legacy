import { expect, test, type Page } from '@playwright/test';

/**
 * LATER 284 (i) (the modern UI on phones; product track: a browser adaptation, the launcher's layout, nothing of the game --
 * no disc, game or server needed). The sign-in "cut off on the right" on a portrait phone (the player's report, 2026-10-22):
 * under any zoom -- a pinch, or iOS Safari's own zoom on focusing an input under 16 px -- the dialogs' scrim must stay inside
 * the VISIBLE viewport on both axes (LR-38 (3) kept it there vertically only: `../src/console/input.ts` published the visual
 * viewport's height and top), and no dialog field may be small enough to make iOS zoom at all. The zoom is emulated in
 * Chromium by the page scale factor (CDP `Emulation.setPageScaleFactor`), which shrinks `visualViewport` as a pinch does.
 * Each case attaches its numbers and a screenshot.
 */
const SAMPLE = '/console?sample';
test.setTimeout(45_000);
test.use({ actionTimeout: 10_000 });

async function signIn(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(SAMPLE);
  await expect(page.locator('#stage .cx-crossbar, #stage .cx-screen').first()).toBeVisible();
  // signed out by the prototype's states (P, Down, Cross), then Triangle's sign-in (the keyboard map's T), as
  // launcherPhoneLr38.spec does
  await page.keyboard.press('p');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await expect(page.getByRole('dialog')).toBeVisible();
}

for (const size of [{ width: 360, height: 780 }, { width: 390, height: 844 }]) {
  test.describe(`LATER 284 (i) the sign-in under zoom at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });

    test('zoomed 2x: the scrim and the dialog stay inside the visible viewport, sideways too', async ({ page, browserName }, testInfo) => {
      test.skip(browserName !== 'chromium', 'the page scale factor is a Chromium (CDP) emulation');
      await signIn(page);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
      await expect.poll(() => page.evaluate(() => visualViewport?.scale ?? 1)).toBeGreaterThan(1.5);
      const dialog = page.getByRole('dialog');
      // the scrim follows the visual viewport on its resize: poll until it has settled
      await expect.poll(() => dialog.evaluate((el: HTMLElement) => {
        const vv = visualViewport!, s = el.parentElement!.getBoundingClientRect();
        return s.right <= vv.offsetLeft + vv.width + 1;
      }), { timeout: 3000 }).toBe(true);
      const m = await dialog.evaluate((el: HTMLElement) => {
        const vv = visualViewport!, s = el.parentElement!.getBoundingClientRect(), d = el.getBoundingClientRect();
        return {
          vv: { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height, scale: vv.scale },
          scrim: { left: s.left, right: s.right, top: s.top, bottom: s.bottom }, dialog: { left: d.left, right: d.right, top: d.top, bottom: d.bottom },
        };
      });
      await testInfo.attach('zoomed', { contentType: 'application/json', body: JSON.stringify(m) });
      const right = m.vv.left + m.vv.width, bottom = m.vv.top + m.vv.height;
      expect(m.scrim.left, 'the scrim starts at the visible left').toBeGreaterThanOrEqual(m.vv.left - 1);
      expect(m.scrim.right, 'the scrim ends at the visible right').toBeLessThanOrEqual(right + 1);
      expect(m.dialog.left).toBeGreaterThanOrEqual(m.vv.left - 1);
      expect(m.dialog.right, 'the dialog is not cut on the right').toBeLessThanOrEqual(right + 1);
      expect(m.dialog.bottom).toBeLessThanOrEqual(bottom + 1);
      await page.screenshot({ path: testInfo.outputPath(`signin-zoomed-${size.width}x${size.height}.png`) });
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    });

    test('no dialog field is under 16 px, so iOS Safari never zooms on focusing one', async ({ page }, testInfo) => {
      await signIn(page);
      const sizes = await page.getByRole('dialog').evaluate((el: HTMLElement) =>
        [...el.querySelectorAll<HTMLInputElement>('input, textarea, select')].map((i) => ({ id: i.id, type: i.type, px: parseFloat(getComputedStyle(i).fontSize) })));
      await testInfo.attach('fields', { contentType: 'application/json', body: JSON.stringify(sizes) });
      expect(sizes.length, 'the sign-in has fields').toBeGreaterThan(0);
      for (const f of sizes) expect(f.px, `field ${f.id || f.type}: font-size`).toBeGreaterThanOrEqual(16);
    });
  });
}
