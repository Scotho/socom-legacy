import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { OpenedContexts } from './openedContexts';
import { holdPad, installPadStub, PAD_BUTTON, tapPad } from './padStub';
import { SETUP } from './urls';

/**
 * FIRST-LOAD-VEIL (LATER 3151; `../src/firstLoadVeil.ts`): the web UI's first load in a real browser, its files held
 * back so each stage stands still for its picture. A rendered browser run of a browser adaptation (OT.R28): nothing of
 * the game runs, and no disc, map or server is needed.
 *
 * 1. A first visit (`/console?sample`): `launcher-1-first-paint` (the scripts held: the veil and its spinner),
 *    `launcher-2-half-way` (the launcher drawn under it, its fonts held: still the veil), `launcher-3-settled`.
 * 2. The overlay's first open, over the disc page (`/setup`, F9: the development build's key for the Xbox button; every
 *    other way in is the same open): `overlay-1-press` (the page behind dimmed, no console), `overlay-2-half-way` (the
 *    console's sheet still held: the spinner), `overlay-3-settled`. Every frame drawn is read: none shows the console
 *    without its sheet.
 *
 * 3. A press while the veil stands, by key and by pad, does nothing; one held as it lifts counts once let go and pressed
 *    again. No picture.
 *
 * The first two with motion and under reduced motion. The pictures go to `S2U_FIRST_LOAD_OUT` (the test's own output directory
 * without it); taken over the browser's debugging protocol, since Playwright's own wait for the held fonts. From `socomlegacy/`:
 *   S2U_FIRST_LOAD_OUT=<dir> npx playwright test --config playwright.launcher.config.ts consoleFirstLoad
 */
const opened = new OpenedContexts();
test.afterEach(() => opened.closeAll());
test.setTimeout(4 * 60_000);

const VEIL = '#first-load-veil';

async function visit(browser: Browser, reduced: boolean): Promise<Page> {
  const context = opened.add(await browser.newContext({
    viewport: { width: 1280, height: 720 }, reducedMotion: reduced ? 'reduce' : 'no-preference', storageState: { cookies: [], origins: [] },
  }));
  return context.newPage();
}
/** Every request for `what` waits until the answer is called. */
async function hold(page: Page, what: RegExp): Promise<() => void> {
  let go: () => void = () => {};
  const gate = new Promise<void>((r) => { go = r; });
  await page.route(what, async (route) => { await gate; await route.continue().catch(() => undefined); });
  return go;
}
async function picture(page: Page, info: TestInfo, name: string, reduced: boolean): Promise<void> {
  const dir = process.env['S2U_FIRST_LOAD_OUT'] || info.outputPath();
  mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await cdp.detach();
  writeFileSync(join(dir, `${name}${reduced ? '-reduced' : ''}.png`), Buffer.from(data, 'base64'));
}

for (const reduced of [false, true]) {
  const how = reduced ? 'reduced motion' : 'motion';

  test(`a first visit is covered until the launcher has settled (${how})`, async ({ browser }, info) => {
    const page = await visit(browser, reduced);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const seen = { faded: false };
      (window as unknown as { __veil: typeof seen }).__veil = seen;
      new MutationObserver(() => { if (document.querySelector('#first-load-veil.is-leaving')) seen.faded = true; })
        .observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    });
    const scripts = await hold(page, /\/src\/console\/main\.ts/);
    const fonts = await hold(page, /\.woff2/);
    await page.goto('/console?sample', { waitUntil: 'commit' });
    await expect(page.locator(`${VEIL} .first-load-veil__mark`)).toBeVisible();
    await expect(page.locator(VEIL)).toHaveRole('status');
    await expect(page.locator(`${VEIL} .first-load-veil__ring`)).toBeVisible({ visible: !reduced });
    await page.waitForTimeout(400);                                            // the spinner's own fade in done, for the picture
    await picture(page, info, 'launcher-1-first-paint', reduced);
    scripts();
    await expect(page.locator('#stage .cx-cat.is-current')).toHaveCount(1, { timeout: 120_000 });
    await expect(page.locator(VEIL)).toHaveCount(1);
    await picture(page, info, 'launcher-2-half-way', reduced);
    fonts();
    await expect(page.locator(VEIL)).toHaveCount(0, { timeout: 5_000 });
    await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded');
    expect(await page.evaluate(() => (window as unknown as { __veil: { faded: boolean } }).__veil.faded), 'a fade, but not under reduced motion').toBe(!reduced);
    await picture(page, info, 'launcher-3-settled', reduced);
    expect(errors).toEqual([]);
  });

  test(`the overlay's first open shows the console only with its look on (${how})`, async ({ browser }, info) => {
    const page = await visit(browser, reduced);
    const sheet = await hold(page, /\/src\/console\/console\.css$/);         // the sheet itself, not the module that names its address
    await page.goto(SETUP);
    const frame = page.locator('iframe.mu-overlay-frame');
    await page.evaluate(() => {
      const bare: string[] = [];
      (window as unknown as { __bare: string[] }).__bare = bare;
      const look = (): void => {
        const d = document.querySelector<HTMLIFrameElement>('iframe.mu-overlay-frame:not([hidden])')?.contentDocument;
        const link = d?.querySelector<HTMLLinkElement>('link[data-overlay-console-sheet]');
        if (d && link && !link.sheet && getComputedStyle(d.body).opacity !== '0') bare.push(d.documentElement.dataset['overlayPhase'] ?? '');
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await expect(async () => {                                                 // the overlay's module may still be loading
      if (!(await frame.isVisible())) await page.keyboard.press('F9');
      await expect(frame).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 120_000 });
    await picture(page, info, 'overlay-1-press', reduced);
    await expect(page.locator('.mu-overlay-veil')).toHaveText('Loading');
    await expect(page.locator('.mu-overlay-veil__ring')).toBeVisible({ visible: !reduced });
    await picture(page, info, 'overlay-2-half-way', reduced);
    const phase = (): Promise<string | null> => page.frameLocator('iframe.mu-overlay-frame').locator('html').getAttribute('data-overlay-phase');
    expect(await phase()).toBe('closed');
    sheet();
    await expect.poll(phase, { timeout: 10_000 }).toBe('open');
    await expect(page.locator('.mu-overlay-veil')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __bare: string[] }).__bare), 'frames that showed the console without its sheet').toEqual([]);
    await picture(page, info, 'overlay-3-settled', reduced);
  });
}

test('a press nobody could see does nothing: keys and pad under the veil, and held as it lifts', async ({ browser }) => {
  const page = await visit(browser, false);
  await installPadStub(page);
  const fonts = await hold(page, /\.woff2/);
  const category = page.locator('#stage .cx-cat.is-current .cx-cat__label');
  await page.goto('/console?sample', { waitUntil: 'commit' });
  await expect(category).toHaveText('Home', { timeout: 120_000 });
  // From here the veil stands 3 s at the longest (its limit without the fonts), so nothing below waits for long.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await tapPad(page, PAD_BUTTON.R1);
  await page.keyboard.down('ArrowRight');
  await holdPad(page, { buttons: [PAD_BUTTON.R1] });
  await expect(page.locator(`${VEIL}:not(.is-leaving)`), 'the presses above were made under the veil').toHaveCount(1, { timeout: 100 });
  fonts();
  await expect(page.locator(VEIL)).toHaveCount(0, { timeout: 5_000 });
  await page.keyboard.down('ArrowRight');                                     // held on: the browser marks it a repeat
  await holdPad(page, { buttons: [PAD_BUTTON.R1] });
  await expect(category).toHaveText('Home');
  await expect(page.locator('#overlay .cx-dialog')).toHaveCount(0);
  await page.keyboard.up('ArrowRight');
  await holdPad(page);
  await page.keyboard.press('ArrowRight');
  await expect(category, 'a key pressed in sight').toHaveText('Online');
  await tapPad(page, PAD_BUTTON.R1);
  await expect(category, 'a pad button pressed in sight').not.toHaveText('Online');
});
