import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { DEVICE_TEXT_ID } from '../src/deviceKeyboard';
import { at, pressUntil, until, type Hooked } from './frontEndWalk';
import { FRONT_END } from './urls';

/**
 * DEVICE_TEXT_ENTRY_ADAPTATION (LATER 3236; product track, a browser adaptation): the button over the game's keyboard on a
 * phone and the line the phone's own keyboard types on, at PLAYER NAME (`dlgNetPlayerName.rdr`). Chromium raises no keyboard
 * under a test, so `visualViewport` is replaced by one that shrinks to what a keyboard leaves, and a plain panel stands in
 * its place in the pictures. The rules the text goes through are `../test/deviceTextEntry.test.ts`'s.
 *
 *   E2E_PORT=5304 npx playwright test packages/viewer/e2e/deviceKeyboard.spec.ts --workers=1
 */
const HAVE = existsSync(fileURLToPath(new URL('../../../public/maps/index.json', import.meta.url)));
test.skip(!HAVE, 'maps absent: run npm run extract-maps');

async function stubViewport(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const real = window.visualViewport!;
    const vv = new EventTarget();
    let cover = 0;
    Object.defineProperties(vv, {
      width: { get: () => real.width }, height: { get: () => real.height - cover }, offsetTop: { get: () => 0 }, offsetLeft: { get: () => 0 }, scale: { get: () => 1 },
    });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    (window as unknown as { __cover(px: number): void }).__cover = (px) => {
      cover = px;
      document.getElementById('stand-in')?.remove();
      if (px > 0) {
        const p = document.createElement('div');
        p.id = 'stand-in';
        p.textContent = 'the phone\'s own keyboard (a stand-in: a test browser draws none)';
        p.style.cssText = `position:fixed;inset:auto 0 0 0;height:${px}px;z-index:99999;background:#c9ccd1;color:#222;font:16px sans-serif;display:grid;place-items:center;text-align:center`;
        document.body.append(p);
      }
      vv.dispatchEvent(new Event('resize'));
    };
  });
}
const cover = (page: Page, px: number): Promise<void> => page.evaluate((n) => { (window as unknown as { __cover(px: number): void }).__cover(n); }, px);
async function playerName(page: Page): Promise<void> {
  await page.goto(`${FRONT_END}?devmode&menuflow=dlgNetPlayerName.rdr`);
  await at(page, 'dlgNetPlayerName.rdr', 'playername_btn');
  await pressUntil(page, 'Enter', 'the persona list', (s) => s.focused === 'PersonaList' && s.ready);
  await pressUntil(page, 'Enter', 'the soft keyboard', (s) => s.keyboard);
}

for (const [w, h, keys] of [[390, 844, 336], [844, 390, 200], [820, 1180, 400]] as const) {
  test.describe(`a touch device at ${w}x${h}`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: w, height: h } });
    test('the game\'s keyboard with the button on it; its own keyboard with the text in view; and back', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await stubViewport(page);
      await playerName(page);
      const line = page.locator(`#${DEVICE_TEXT_ID}`);
      const toggle = line.getByRole('button', { name: 'Use device keyboard' });
      await expect(toggle).toBeVisible();
      await page.waitForTimeout(600);                                // the keyboard scaled up
      const box = (await toggle.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(w);
      expect(box.y).toBeGreaterThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`game-keyboard-${w}x${h}.png`) });

      await toggle.tap();
      const field = line.locator('input');
      await expect(field).toBeFocused();
      await cover(page, keys);
      await page.keyboard.type('Rvten', { delay: 40 });
      await expect(field).toHaveValue('Rvten');
      const f = (await field.boundingBox())!, l = (await line.boundingBox())!;
      expect(f.y).toBeGreaterThanOrEqual(0);
      expect(l.y + l.height, 'the whole line above the device\'s keyboard').toBeLessThanOrEqual(h - keys);
      expect(l.x).toBeGreaterThanOrEqual(0);
      expect(l.x + l.width).toBeLessThanOrEqual(w);
      expect(f.width, 'room to read the text').toBeGreaterThanOrEqual(120);
      await page.screenshot({ path: test.info().outputPath(`device-keyboard-${w}x${h}.png`) });

      await cover(page, 0);                                          // Android's Back: the page grows, the focus stays
      await expect(toggle).toBeVisible();
      await expect(field).toBeHidden();
      await page.screenshot({ path: test.info().outputPath(`back-${w}x${h}.png`) });
      await toggle.tap();
      await expect(field, 'the text kept').toHaveValue('Rvten');
      await page.keyboard.press('Enter');                            // the device keyboard's Done
      await until(page, 'the soft keyboard closed by Done', (s) => !s.keyboard && s.ready);
      await expect(line).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  });
}

test.describe('a touch device: passwords', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('hidden before the first key, after typing and after Hide, in clear only after Show: a room\'s, a clan\'s, the account\'s, and with no discs to draw', async ({ page }) => {
    await stubViewport(page);
    await playerName(page);
    const line = page.locator(`#${DEVICE_TEXT_ID}`), field = line.locator('input');
    // a password field's own discs, or the style sheet's
    const drawn = (): Promise<string[]> => field.evaluate((e: HTMLInputElement) => [e.type, getComputedStyle(e).getPropertyValue('-webkit-text-security')]);
    const game = (): Promise<{ open: boolean; putAway: boolean; text: string }> => page.evaluate(() => {
      const k = (window as Hooked).__frontEnd!.session.keyboard;
      return { open: k.keyboard.isOpen, putAway: k.shelved, text: k.keyboard.text };
    });
    await expect(field).toHaveCount(1);
    expect(await drawn(), 'a name').toEqual(['text', 'none']);
    const cases = [
      ['a room', 'PlayerGamePassword', 'text', true], ['a clan', 'Clan_Password', 'text', true], ['the account', 'PLAYERPASSWORD', 'password', true],
      ['a room, no discs', 'PlayerGamePassword', 'password', false],
    ] as const;
    for (const [what, uiVar, type, discs] of cases) {
      await page.keyboard.press('Escape');                           // the game's keyboard cancelled
      // Down to the end of its scaling: `Seen.keyboard` is false from its start, and an open asked for before the end is lost, as in the game.
      await expect.poll(() => game().then((k) => k.open)).toBe(false);
      await expect(line).toHaveCount(0);
      if (!discs) await page.evaluate(() => { CSS.supports = () => false; });
      await page.evaluate((v) => { const kb = (window as Hooked).__frontEnd!.session.keyboard.keyboard; kb.open({ ...kb.request!, uiVar: v }, v); }, uiVar);
      await until(page, 'the soft keyboard on the password', (s) => s.keyboard);
      await expect(field).toHaveCount(1);
      expect.soft(await drawn(), `${what}: as made`).toEqual([type, 'disc']);
      await line.getByRole('button', { name: 'Use device keyboard' }).tap();
      await expect(field).toBeFocused();
      await cover(page, 336);
      expect.soft(await drawn(), `${what}: before the first key`).toEqual([type, 'disc']);
      await page.keyboard.type('Abc12', { delay: 40 });
      await expect(field).toHaveValue('Abc12');
      expect.soft(await drawn(), `${what}: typed`).toEqual([type, 'disc']);
      await page.screenshot({ path: test.info().outputPath(`password-${what.replace(/\W+/g, '-')}-390x844.png`) });
      await line.getByRole('button', { name: 'Show password' }).tap();
      expect.soft(await drawn(), `${what}: Show`).toEqual(['text', 'none']);
      await expect(field).toBeFocused();
      const l = (await line.boundingBox())!;
      expect(l.x).toBeGreaterThanOrEqual(0);
      expect(l.x + l.width).toBeLessThanOrEqual(390);
      expect(l.y + l.height).toBeLessThanOrEqual(844 - 336);
      await line.getByRole('button', { name: 'Hide password' }).tap();
      expect.soft(await drawn(), `${what}: Hide`).toEqual([type, 'disc']);
      expect((await game()).putAway).toBe(true);
      await line.getByRole('button', { name: 'Game keyboard' }).tap();
      await cover(page, 0);
      await expect(field).toBeHidden();
      expect(await game(), `${what}: the game's keyboard back, the text kept`).toEqual({ open: true, putAway: false, text: 'Abc12' });
      await page.keyboard.press('z');                                // a physical key is the game's again, not the button's
      await expect.poll(() => game().then((k) => k.text), { message: `${what}: a physical key` }).toBe('Abc12z');
    }
  });
});

test.describe('every other device', () => {
  test('a mouse: the game\'s keyboard alone', async ({ page }) => {
    await playerName(page);
    await page.waitForTimeout(600);
    await expect(page.locator(`#${DEVICE_TEXT_ID}`)).toHaveCount(0);
  });
});
