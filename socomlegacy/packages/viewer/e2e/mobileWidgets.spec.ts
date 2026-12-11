import { expect, test, type Locator, type Page } from '@playwright/test';

// Browser adaptation: exercise real touch events, production controls, Menu and editor without loading a disc.
test.use({ hasTouch: true, isMobile: true, storageState: { cookies: [], origins: [] } });
test.setTimeout(90_000);
const KEY = 's2u.viewer.mobileLayout.v1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/142.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/142.0 Mobile/15E148 Safari/604.1';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [] }));
  await page.route('https://**', route => route.abort());
  await page.route('**/mobile-widgets-check', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
    <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
    <link rel="stylesheet" href="/src/ds/index.css"><link rel="stylesheet" href="/src/styles.css">
    <button id="edit" style="position:fixed;top:0;left:0;z-index:2000">Edit touch layout</button><canvas id="menu"></canvas>
    <button id="start-match" style="position:fixed;top:0;right:0;z-index:2000">Start match</button>
    <script type="module">
      import { mountMenuTouch } from '/src/menuTouch.ts';
      import { openMobileLayoutEditor } from '/src/mobileLayoutEditor.ts';
      import { mountOverlay } from '/src/modern/overlay/index.ts';
      import { mountTouch } from '/src/matchTouch.ts';
      const menu = mountMenuTouch(document.getElementById('menu'), window);
      const overlay = mountOverlay(document, { motion: false, nav: { getGamepads: () => [] } });
      window.closeOverlay = () => overlay.close();
      document.getElementById('edit').onclick = () => openMobileLayoutEditor(document, () => {});
      document.getElementById('start-match').onclick = async () => {
        document.getElementById('menu').hidden = true;
        await new Promise(requestAnimationFrame);
        const canvas = document.createElement('canvas'); canvas.id = 'match-canvas';
        canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100dvh;z-index:1000;background:#123';
        document.body.append(canvas);
        const match = mountTouch(document.body, {
          stance() {}, fire() {}, cancelAction() {}, covered: () => false,
          exchange: { menu: { touchButton() {} }, refresh() {}, gate: () => ({ inMatch: true, alive: false, cameraOnSelf: false, spectator: false }), isOpen: () => false, prompt: () => null },
          build: { zIndex: 1001 },
        });
        match.pageState(true, false);
        window.showInventory = walking => { match.pageState(walking, false); match.weaponsFrame(); };
      };
    </script>` }));
});

async function editor(page: Page) {
  await page.locator('#edit').tap();
  await expect(page.locator('[data-mobile-editor]')).toHaveAttribute('data-ready', 'true');
  return page.frameLocator('[data-mobile-editor] iframe');
}
async function drag(page: Page, target: Locator, x: number, y: number) {
  const box = (await target.boundingBox())!;
  if (page.context().browser()?.browserType().name() === 'webkit') {
    // WebKit has no CDP touch injection: real mouse pointer capture checks its layout engine;
    // taps on Save/Cancel/Reset remain touch events. Chromium above/below uses actual touch drags.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 5 });
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  try {
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, ...from }] });
    for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: from.x + (x - from.x) * i / 5, y: from.y + (y - from.y) * i / 5 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await cdp.detach(); }
}
const profiles = [
  { name: 'iPhone Chrome', userAgent: IPHONE, platform: 'iPhone', iphone: true, viewport: { width: 844, height: 390 } },
  { name: 'iPhone Home Screen', userAgent: IPHONE.replace('CriOS/142.0 ', ''), platform: 'iPhone', iphone: true, viewport: { width: 390, height: 844 }, standalone: true },
  { name: 'Android phone', userAgent: ANDROID, platform: 'Linux armv8l', iphone: false, viewport: { width: 915, height: 412 } },
  { name: 'Android tablet', userAgent: ANDROID.replace('Mobile ', ''), platform: 'Linux armv8l', iphone: false, viewport: { width: 1280, height: 800 } },
  { name: 'iPad desktop agent', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', platform: 'MacIntel', iphone: false, viewport: { width: 1024, height: 768 } },
];
for (const profile of profiles) test.describe(profile.name, () => {
  test.use({ userAgent: profile.userAgent, viewport: profile.viewport });
  test('fullscreen visibility follows iPhone only in menus, editor and match', async ({ page }) => {
    await page.addInitScript(({ platform, standalone }) => {
      Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
      if (standalone) Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    }, { platform: profile.platform, standalone: profile.standalone ?? false });
    await page.goto('/mobile-widgets-check');
    await expect(page.locator('#touch-menu')).toBeVisible();
    await expect(page.locator('#fullscreen')).toHaveCount(profile.iphone ? 0 : 1);
    if (!profile.iphone) await expect(page.locator('#fullscreen')).toBeVisible();
    const edit = await editor(page);
    await expect(edit.locator('#touch-menu')).toHaveAttribute('data-layout-target', 'touch-menu');
    await expect(edit.locator('#fullscreen')).toHaveCount(profile.iphone ? 0 : 1);
    await expect(edit.locator('[data-layout-target]')).toHaveCount(profile.iphone ? 20 : 21);
    await edit.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await page.locator('#start-match').tap();
    await expect(page.locator('#match-canvas')).toBeVisible();
    await expect(page.locator('#fullscreen')).toHaveCount(profile.iphone ? 0 : 1);
    if (!profile.iphone) {
      await page.locator('#fullscreen').tap();
      await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
      await page.locator('#fullscreen').tap();
      await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    }
    await page.screenshot({ path: test.info().outputPath('widgets.png') });
  });
});

for (const device of [
  { name: 'Android', userAgent: ANDROID, platform: 'Linux armv8l', targets: 21 },
  { name: 'iPhone', userAgent: IPHONE, platform: 'iPhone', targets: 20 },
]) test.describe(`movable touch widgets (${device.name})`, () => {
  test.use({ userAgent: device.userAgent });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(platform => Object.defineProperty(navigator, 'platform', { configurable: true, value: platform }), device.platform);
  });
  for (const viewport of [{ width: 915, height: 412 }, { width: 390, height: 844 }]) test(`every visible widget drags at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/mobile-widgets-check');
    const edit = await editor(page);
    const targets = edit.locator('[data-layout-target]');
    await expect(targets).toHaveCount(device.targets);
    await expect(edit.locator('button:visible:not([data-layout-target]):not(.layout-toolbar button)')).toHaveCount(0);
    const ids = await targets.evaluateAll(els => els.map(el => el.id));
    for (const id of ids) {
      const target = edit.locator(`[id="${id}"]`);
      await drag(page, target, viewport.width * 0.45, viewport.height * 0.45);
      const moved = (await target.boundingBox())!;
      expect(Math.abs(moved.x + moved.width / 2 - viewport.width * 0.45), id).toBeLessThan(3);
      expect(Math.abs(moved.y + moved.height / 2 - viewport.height * 0.45), id).toBeLessThan(3);
      await edit.getByRole('button', { name: 'Reset', exact: true }).tap();
      // Reset runs a task after its touch release (`bindTouchAction`), and Chromium's scheduler can take the next drag's
      // touch input before that timer: the deferred Reset then cancels the new drag (AWS, 1fa50076c5). Wait for its line.
      await expect(edit.locator('#layout-status')).toHaveText(/^Default layout restored/);
    }
    await expect(page.locator('.mu-overlay-frame')).toHaveCount(0); // dragging the Menu preview never opens settings
    await edit.getByRole('button', { name: 'Cancel', exact: true }).tap();
  });

  test('Menu survives Save, reload, Cancel, orientation changes and the menu-to-match transition; Reset restores its default', async ({ page }) => {
    await page.setViewportSize({ width: 915, height: 412 });
    await page.goto('/mobile-widgets-check');
    const menu = page.locator('#touch-menu');
    const original = (await menu.boundingBox())!;
    let edit = await editor(page);
    await drag(page, edit.locator('#touch-menu'), 380, 175);
    const saved = (await edit.locator('#touch-menu').boundingBox())!;
    await edit.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect.poll(async () => (await menu.boundingBox())!.x).toBeCloseTo(saved.x, 0);
    await expect.poll(async () => (await menu.boundingBox())!.y).toBeCloseTo(saved.y, 0);
    await menu.tap();
    await expect(page.locator('.mu-overlay-frame')).toBeVisible();
    await page.evaluate(() => (window as any).closeOverlay());
    await expect(page.locator('.mu-overlay-frame')).toBeHidden();
    await page.reload();
    await expect.poll(async () => (await menu.boundingBox())?.x).toBeCloseTo(saved.x, 0);
    edit = await editor(page);
    await drag(page, edit.locator('#touch-menu'), 550, 250);
    await edit.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect.poll(async () => (await menu.boundingBox())!.x).toBeCloseTo(saved.x, 0);
    await page.setViewportSize({ width: 390, height: 844 });
    edit = await editor(page);
    await drag(page, edit.locator('#touch-menu'), 190, 330);
    const portrait = (await edit.locator('#touch-menu').boundingBox())!;
    await edit.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect.poll(async () => (await menu.boundingBox())!.y).toBeCloseTo(portrait.y, 0);
    await page.setViewportSize({ width: 915, height: 412 });
    await expect.poll(async () => (await menu.boundingBox())!.x).toBeCloseTo(saved.x, 0);
    await page.locator('#start-match').tap();
    await expect(page.locator('#match-canvas')).toBeVisible();
    await expect.poll(async () => (await menu.boundingBox())!.x).toBeCloseTo(saved.x, 0);
    await expect.poll(async () => (await menu.boundingBox())!.y).toBeCloseTo(saved.y, 0);
    await page.reload();
    edit = await editor(page);
    await edit.getByRole('button', { name: 'Reset', exact: true }).tap();
    await edit.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect.poll(async () => (await menu.boundingBox())!.x).toBeCloseTo(original.x, 0);
    const stored = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), KEY);
    expect(stored.landscape['touch-menu']).toBeUndefined();
    expect(stored.portrait['touch-menu']).toBeDefined();
  });

  test('Inventory placement survives hidden-to-visible and spectator transitions', async ({ page }) => {
    await page.setViewportSize({ width: 915, height: 412 });
    await page.goto('/mobile-widgets-check');
    const edit = await editor(page);
    await drag(page, edit.locator('#tw-weapons'), 380, 175);
    const saved = (await edit.locator('#tw-weapons').boundingBox())!;
    await edit.getByRole('button', { name: 'Save', exact: true }).tap();
    // Save, too, runs a task after its touch release: the editor closes once the layout is stored, then the reload.
    await expect(page.locator('[data-mobile-editor]')).toHaveCount(0);
    await page.reload();
    await page.locator('#start-match').tap();
    // The fixture's Start match mounts the match's layer a frame after the tap (its handler awaits one): until then
    // `showInventory` is not defined and `toBeHidden` passes on a #tw-weapons that does not exist yet.
    await page.waitForFunction(() => typeof (window as any).showInventory === 'function');
    const inventory = page.locator('#tw-weapons');
    await expect(inventory).toHaveCount(1);
    await expect(inventory).toBeHidden();
    await page.evaluate(() => (window as any).showInventory(true));
    await expect(inventory).toBeVisible();
    await expect.poll(async () => (await inventory.boundingBox())!.x).toBeCloseTo(saved.x, 0);
    await expect.poll(async () => (await inventory.boundingBox())!.y).toBeCloseTo(saved.y, 0);
    await page.evaluate(() => (window as any).showInventory(false));
    await expect(inventory).toBeVisible();
    await expect.poll(async () => (await inventory.boundingBox())!.x).toBeCloseTo(saved.x, 0);
    await expect.poll(async () => (await inventory.boundingBox())!.y).toBeCloseTo(saved.y, 0);
  });

});
