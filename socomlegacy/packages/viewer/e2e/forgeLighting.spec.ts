import { expect, test } from '@playwright/test';
import { closeMenu, openMenu, openSaves, panel, pressPlacingTool, showPanel } from './forgeBase';
import { forgeStoredList } from './forgeStore';

/** Product adaptation: normal saved Forge controls, no prototype query or overlay.
 * Blank-floor guide colours are editor instruments; Play's floor takes the shared grade.
 * OT.R112 (the Forge's UI is its contributor's): Night to day and Original sit in the Environment panel ("Light rig")
 * under the World tab, opened first; Original is the base's own time (`../src/forge/layout` `originalTimeOf`): on a
 * blank floor full day, 1 (as `../test/forgeAgentPage.test.ts` pins), not a cleared time.
 */
test.use({ viewport: { width: 1440, height: 900 } });
test('normal Settings saves Night, reloads it, and passes it to Play; Original restores authored lighting', async ({ page }) => {
  const startPlay = async () => {
    await page.locator('button.fx-play').click();
    await expect.poll(async () => {
      if (await page.locator('body').evaluate(b => b.classList.contains('is-matching'))) return 'match';
      return await page.locator('.fx-check-card').isVisible() ? 'card' : '';
    }, { timeout: 30_000 }).not.toBe('');
    if (await page.locator('.fx-check-card').isVisible()) await page.getByRole('button', { name: 'Play anyway', exact: true }).click();
    await expect(page.locator('body')).toHaveClass(/is-matching/);
  };
  /**
   * The World tab shown and its Environment panel open: the lighting's controls on the screen. FC2-4 (EDITOR-MAP D2, D6):
   * his dock has no World tab -- World's panels, the Light rig (`environment`) with them, are under his Map tab.
   */
  // PR #6 (crispy's import, OT.R112): the Night to day slider is a row of the Map tab's Settings panel now
  // (`../src/forge/panels/settingsPanel.ts` `timeOfDay`, a `range` row), no longer the Light rig's (`environment`); its
  // readout is that row's own value.
  const showLighting = async () => {
    const set = await showPanel(page, 'settings');
    if (!(await set.evaluate(d => (d as HTMLDetailsElement).open))) await set.locator(':scope > summary').click();
  };
  const lightValue = () => panel(page, 'settings').locator('.fx-prop-row', { has: page.getByLabel('Night to day', { exact: true }) }).locator('.fx-setting-value');
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/forge?floor');
  await expect(page.locator('.fx-status-msg')).toHaveText(/layout open/, { timeout: 60_000 });
  await expect(page.locator('.fx-loading')).toBeHidden();
  // Left-click remains an ordinary placement action.
  await pressPlacingTool(page, 'Spawn SEAL');                  // LATER 2218: Spawn's list, then its tool (`./forgeBase`)
  await page.locator('.fx-input').click();
  await expect(page.locator('.fx-outliner')).toContainText('Spawn A');
  await showLighting();
  const slider = page.getByLabel('Night to day', { exact: true });
  const bounds = await slider.boundingBox();
  if (!bounds) throw new Error('Night to day slider is not visible');
  await slider.click({ position: { x: bounds.width - 2, y: bounds.height / 2 } });
  await expect(lightValue()).toHaveText('100%');
  await slider.focus(); await page.keyboard.press('Home');
  await expect(slider).toHaveValue('0');
  await expect(page.getByRole('region', { name: 'Lighting experiment' })).toHaveCount(0);
  await expect(page.getByText('LIGHTING STUDY', { exact: true })).toHaveCount(0);
  // R3-B: the autosave is in the page's saves store (IndexedDB, `./forgeStore`), not localStorage.
  await expect.poll(async () => JSON.parse((await forgeStoredList(page, 'autosave')) || '{}').settings?.timeOfDay).toBe(0);
  // Use the normal named-save panel too; its record keeps the same numeric zero.
  await openSaves(page);                                                // FC2-4 (EDITOR-MAP T4): File > Saves...
  await page.locator('.fx-modal').getByRole('button', { name: 'Save as', exact: true }).click();
  await page.locator('.fx-modal form.fx-card input').fill('Night lighting');
  await page.locator('.fx-modal').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.fx-saves-list')).toContainText('Night lighting');
  await page.locator('.fx-modal').getByRole('button', { name: 'Close', exact: true }).click();
  await page.reload();
  await expect(slider).toHaveValue('0', { timeout: 60_000 });
  await expect(page.locator('.fx-loading')).toBeHidden();
  await startPlay();
  await expect.poll(() => page.evaluate(() => (globalThis as { __forgeMatch?: { lighting?: { timeOfDay: number } | null } }).__forgeMatch?.lighting?.timeOfDay), { timeout: 60_000 }).toBe(0);
  await expect(page.locator('.fx-match canvas').first()).toBeVisible();
  await page.locator('.fx-match-back').click();
  await showLighting();
  // PR #6 (the Forge's owner, 2026-11-25: "remove the inline resets"): no Original beside the slider; on a blank floor the
  // person's Original is the forge menu's Night / day row (`settingsPanel.ts` `menuAct: 'original'`), as the unit test
  // `forgeAgentPage.test.ts` presses it.
  const menu = await openMenu(page);
  await menu.locator('li[data-forge-menu-row="setting-timeOfDay"]').click();
  await closeMenu(page);
  // Original is an edit (`resetLighting`) to the base's own time: a blank floor's full day, saved as 1.
  await expect(lightValue()).toHaveText('100%');
  await expect.poll(async () => JSON.parse((await forgeStoredList(page, 'autosave')) || '{}').settings?.timeOfDay ?? null).toBe(1);
  await startPlay();
  await expect.poll(() => page.evaluate(() => (globalThis as { __forgeMatch?: { lighting?: { timeOfDay: number } | null } }).__forgeMatch?.lighting?.timeOfDay), { timeout: 60_000 }).toBe(1);
  await page.locator('.fx-match-back').click();
  expect(errors).toEqual([]);
});
