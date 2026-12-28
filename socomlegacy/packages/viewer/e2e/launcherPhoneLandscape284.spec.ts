import { expect, test, type Page } from '@playwright/test';

/**
 * LATER 284 (ii) (the modern UI on phones; product track: a browser adaptation, the launcher's layout, nothing of the game --
 * no disc, game or server needed). A short landscape phone WIDER than 760 CSS px (the reporter's 2048x945 device pixels at
 * DPR 2.3-2.6 is ~780-890 px wide) took the desktop sign-in -- its padding and 48 px keys, ~775 px of content in ~366 px of
 * room (the source review, review-284.md finding 2) -- because the compact dialog block applied by width alone
 * (`../src/console/console.css`, `@media (width <= 760px)`). It now also applies on a short landscape
 * (`(max-height: 550px) and (orientation: landscape)`), its type too: the title, the keys and the word keys take the phone's
 * 2.75 / 1.125 / 0.8125rem (times LR-46's token), not the later `(width > 760px)` 3.5 / 1.5 / 1.125rem (the cx-284 review,
 * finding 2: padding and key height alone missed it). Since 2026-12-22 the sign-in is the new sheet (`../src/console/signIn.css`,
 * LATER 2966: the owner accepted its look on a phone), so its key height and title are the sheet's below. Each case attaches its numbers and a screenshot for the owner's eye.
 */
const SAMPLE = '/console?sample';
test.setTimeout(45_000);
test.use({ actionTimeout: 10_000 });

async function signIn(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(SAMPLE);
  await expect(page.locator('#stage .cx-crossbar, #stage .cx-screen').first()).toBeVisible();
  // signed out by the prototype's states (P, Down, Cross), then Triangle's sign-in, as launcherPhoneLr38.spec does
  await page.keyboard.press('p');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await expect(page.getByRole('dialog')).toBeVisible();
}

for (const size of [{ width: 844, height: 390 }, { width: 780, height: 360 }]) {
  test.describe(`LATER 284 (ii) the sign-in on a short landscape at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });

    test(`takes the sheet's short layout (its padding, its keys and its title), with the phone's key type`, async ({ page }, testInfo) => {
      await signIn(page);
      const m = await page.getByRole('dialog').evaluate((el: HTMLElement) => {
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        const key = el.querySelector<HTMLElement>('.cx-osk__key:not(.is-word)');
        const word = el.querySelector<HTMLElement>('.cx-osk__key.is-word');
        const title = el.querySelector<HTMLElement>('.cx-dialog__title');
        const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cx-text-scale')) || 1;
        const px = (e: HTMLElement | null): number | null => (e ? parseFloat(getComputedStyle(e).fontSize) : null);
        const cs = getComputedStyle(el);
        return {
          rem, scale, title: px(title), keyFont: px(key), wordFont: px(word),
          paddingTop: parseFloat(cs.paddingTop), keyMin: key ? getComputedStyle(key).minHeight : null,
          contentH: el.scrollHeight, room: el.parentElement!.getBoundingClientRect().height,
        };
      });
      await testInfo.attach('landscape', { contentType: 'application/json', body: JSON.stringify(m) });
      expect(m.paddingTop, 'the compact padding (1.25rem)').toBeCloseTo(1.25 * m.rem, 0);
      // 38 px or 2.9rem, was 40 px: the accepted sheet's keys (LATER 2966). Only a pad draws them here, never a finger.
      expect(parseFloat(m.keyMin ?? ''), 'the sheet\'s keys').toBeCloseTo(Math.max(38, 2.9 * m.rem), 0);
      // the compact key type (the desktop's 1.5 / 1.125rem at 844x390 and 780x360 on 69e546294f).
      // The title is 35 px or 3.15rem, was the lx dialog's 2.125rem: the accepted sheet's own title (LATER 2966).
      expect(m.title, 'the sheet\'s title').toBeCloseTo(Math.max(35, 3.15 * m.scale * m.rem), 0);
      expect(m.keyFont, 'the compact keys (1.125rem)').toBeCloseTo(1.125 * m.scale * m.rem, 0);
      expect(m.wordFont, 'the compact word keys (0.8125rem)').toBeCloseTo(0.8125 * m.scale * m.rem, 0);
      await page.screenshot({ path: testInfo.outputPath(`signin-landscape-${size.width}x${size.height}.png`) });
    });
  });
}
