import { expect, test, type Page } from '@playwright/test';
import {
  expectBase, newLayoutOn, openSaves, OUTLINER_USER_ROW, outlinerSection, pressPlacingTool, showTab, TOOLBAR_CONTROLS, TOOLBAR_CONTROLS_FLOOR,
  TOOLBAR_ROW_PX,
} from './forgeBase';

/**
 * FG-51 (a browser adaptation, no original): on the blank floor, a bomb start, two plant sites and Demolition.
 * Play's HUD then names Demolition -- the layout's type, not the library map's rank. Undo and a save that reopens
 * keep the markers and the type. Needs the served tree (`public/maps`, `?devmode`); skipped, and said, without it.
 */


/** Every toolbar control, Play included, lies inside the window, nothing scrolled. A control past the edge is the bug at 1280. */
async function expectToolbarInside(page: Page): Promise<void> {
  const size = page.viewportSize();
  if (!size) throw new Error('no viewport');
  const boxes = await page.locator('.fx-top').locator('a, button, select, input').evaluateAll((els) => els.flatMap((el) => {
    for (let at: Element | null = el; at; at = at.parentElement) {
      if ((at as HTMLElement).hidden) return [];
      const style = getComputedStyle(at);
      if (style.display === 'none' || style.visibility === 'hidden') return [];
    }
    const r = el.getBoundingClientRect();
    const name = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48);
    return [{ name, x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height }];
  }));
  expect(boxes.length).toBeGreaterThan(8);
  for (const b of boxes) {
    expect(b.width, b.name).toBeGreaterThan(0);
    expect(b.height, b.name).toBeGreaterThan(0);
    expect(b.x, b.name).toBeGreaterThanOrEqual(0);
    expect(b.y, b.name).toBeGreaterThanOrEqual(0);
    expect(b.right, b.name).toBeLessThanOrEqual(size.width + 0.5);
    expect(b.bottom, b.name).toBeLessThanOrEqual(size.height + 0.5);
  }
}

/**
 * R7-1: below the row's width (LATER 226: about 1260 px, so a 1024 px window) the toolbar scrolls sideways by design;
 * there every control can be brought into view and then lies wholly on the screen, and the row keeps its one-row
 * height (`./forgeToolbar.spec.ts`' reachability check, the same rule; LATER 2218: the stylesheet's, `./forgeBase`
 * `TOOLBAR_ROW_PX`, 38 px since public PR #6, was 46).
 */
async function expectToolbarReachable(page: Page): Promise<void> {
  const size = page.viewportSize();
  if (!size) throw new Error('no viewport');
  // FC2-4 (EDITOR-MAP T1-T4, T7, T12, D11): his row's controls, his menu bar's titles among them (`./forgeBase`).
  const controls = page.locator('header.fx-top').locator(TOOLBAR_CONTROLS).filter({ visible: true });
  const n = await controls.count();
  expect(n, 'the toolbar\'s controls').toBeGreaterThanOrEqual(TOOLBAR_CONTROLS_FLOOR);
  for (let i = 0; i < n; i++) {
    const c = controls.nth(i);
    await c.scrollIntoViewIfNeeded();
    const b = (await c.boundingBox())!;
    const name = (await c.getAttribute('aria-label')) ?? (await c.getAttribute('title')) ?? `control ${i}`;
    expect(b.x, `${name}: its left on the screen`).toBeGreaterThanOrEqual(-0.5);
    expect(b.x + b.width, `${name}: its right on the screen`).toBeLessThanOrEqual(size.width + 0.5);
  }
  const top = (await page.locator('header.fx-top').boundingBox())!;
  expect(top.height, 'the row\'s height').toBeCloseTo(TOOLBAR_ROW_PX, 0);
  await page.locator('header.fx-top').evaluate((e) => { e.scrollLeft = 0; });
}

test('the blank floor plays Demolition from a placed bomb start and two sites', async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const index = await page.request.get(new URL('/maps/index.json', baseURL!).href);
  test.skip(!index.ok(), 'no served maps (socomlegacy/public/maps): skipped, not passed');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/forge?devmode');
  // The opening layout finishes before the base is changed: its load writes the select back.
  await expectBase(page, /frostfire/i);                                 // OT.R112: the base named (`./forgeBase`)
  // Default Playwright window is 1280: there the whole row lies inside the window, nothing scrolled. R7-1: a laptop at
  // 1024 scrolls the row by design (LATER 226) -- every control can be scrolled to; then the rest runs at 1280.
  await page.setViewportSize({ width: 1024, height: 720 });
  await expectToolbarReachable(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expectToolbarInside(page);
  // OT.R112: no blank floor without a type (the contributor's New: a preset); Suppression's, its type then set below.
  await newLayoutOn(page, 'blank:5');
  await expectBase(page, /New Empty Map/);

  // Settings is under the World tab; the Outliner under Object. FC2-4 (EDITOR-MAP D6): World's panels are his Map tab's.
  await showTab(page, 'map');
  // Exact: the forge menu's card stays in the DOM once `expectBase` opened it, and its Game type row's steps are named
  // "Game type: previous" / "Game type: next" (`../src/forge/menuView.ts`, LATER 230), which a loose label matches too.
  await page.getByLabel('Game type', { exact: true }).selectOption('2');
  await showTab(page, 'object');
  // LATER 2218 (PR #6, OT.R112): the Demolition tools are rows of the Objectives section's list, named by their shown labels
  // (`./forgeBase` `pressPlacingTool`; their titles, "Place the bomb's start" and the sites', are descriptions).
  // PR #5: a placing tool's button spawns at the view's centre at once and selects it (test/forge/spawnAtOnce.test.ts):
  // no armed tool with its BOMB / SITE label, and no floor click after. Each button is one edit, so the Undo below still
  // takes out the last one. Where they stand does not matter here: the Outliner, the file and the match read them.
  await pressPlacingTool(page, 'Bomb');
  await expect(page.locator('.fx-outliner')).toContainText('Bomb start');
  await pressPlacingTool(page, 'Site SEAL');
  await expect(page.locator('.fx-outliner')).toContainText('Site · SEAL');
  await pressPlacingTool(page, 'Site Terrorist');
  await expect(page.locator('.fx-outliner')).toContainText('Site · Terrorist');
  await expect(page.locator('.fx-outliner')).toContainText('Bomb start');
  await expect(page.locator('.fx-outliner')).toContainText('Site · SEAL');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.fx-outliner')).not.toContainText('Site · Terrorist');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(page.locator('.fx-outliner')).toContainText('Site · Terrorist');

  // The download sits in the saves dialog since #350's toolbar (as `forgeEditor.spec.ts` reaches it).
  await openSaves(page);                                                // FC2-4 (EDITOR-MAP T4): File > Saves...
  const download = page.waitForEvent('download');
  await page.locator('.fx-modal').getByRole('button', { name: 'Download' }).click();
  const file = await (await download).path();
  if (!file) throw new Error('the layout file was not downloaded');
  await page.locator('.fx-modal').getByRole('button', { name: 'Close' }).click();

  // OT.R112: New on a disc map (the contributor's card), the work dropped unsaved; its type is the map's own.
  await newLayoutOn(page, 'MP2');
  // LATER 2218 (public PR #6, OT.R112; 800cecd645, the Forge's owner, 2026-12-02: "remove this text from the outliner. keep it
  // clean", then "remove this empty space"): an empty layout has no "Nothing placed yet" row (`../src/forge/page.ts`
  // `drawOutliner`: `why` is '' with nothing placed); its User Objects section says 0 and holds no placement's row. MP2's
  // own objects are listed under Map Objects, read only (drawn only with a disc map's base, `if (baseMap)`): the base is
  // the disc map this step opened, not the blank floor -- waited for, so the file below opens over MP2's finished load.
  await expect(outlinerSection(page, 'map')).toBeVisible({ timeout: 60_000 });
  await expect(outlinerSection(page, 'user').locator(':scope > span.fx-dim')).toHaveText('0');
  await expect(page.locator(OUTLINER_USER_ROW)).toHaveCount(0);
  await page.locator('input[type=file][accept=".json,application/json"]').setInputFiles(file);
  await expect(page.locator('.fx-outliner')).toContainText('Bomb start');
  await expect(page.locator('.fx-outliner')).toContainText('Site · SEAL');
  await expect(page.locator('.fx-outliner')).toContainText('Site · Terrorist');
  await expect(page.getByLabel('Game type', { exact: true })).toHaveValue('2');

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const hook = (window as unknown as { __frontEndMatch?: { hud(): { model: { game: { type: string } } } } }).__frontEndMatch;
    return hook?.hud().model.game.type ?? '';
  }), { timeout: 120_000 }).toBe('DEMOLITION');
  expect(errors, errors.join('\n')).toEqual([]);
});
