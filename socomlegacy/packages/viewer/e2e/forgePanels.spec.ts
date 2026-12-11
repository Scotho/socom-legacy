import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { dockOf, dockTab, expectBase, panel, pressMenubar, showTab } from './forgeBase';

/**
 * FUI-22 (the owner, 2026-10-27: "The Asset Viewer should dissapear, but keep the object preview and add it as a tooltip
 * overlay on any of the hovered or active Assets"; "In that pass, include a right panel UI refresh and a left panel
 * polish pass."; a browser adaptation, FG.R2 -- the game has no editor): the rendered pass. The tooltip on a hovered
 * tile (after its delay, beside the tile, never over it, its canvas drawn), on the active one (the `]` prop step, no
 * hover) and on a touch long press; the right dock's tabs each showing their own sections; the left and right panels at
 * 1280x720 and at a narrow width. Screenshots go to `FORGE_SHOTS_DIR` (beside the "today" ones) or the test's output.
 * Needs a served archive (`socomlegacy/public/maps`); without one it is skipped, not passed.
 */
const MAPS = fileURLToPath(new URL('../../../public/maps', import.meta.url));
const HAVE = existsSync(join(MAPS, 'index.json')) && existsSync(join(MAPS, 'RUN', 'MP2.ZDB'));

test.skip(!HAVE, 'needs socomlegacy/public/maps/index.json and RUN/MP2.ZDB (not committed)');
test.setTimeout(240_000);

const shot = async (page: Page, name: string, out: string): Promise<void> => {
  const dir = process.env['FORGE_SHOTS_DIR'] ?? out;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `fui22-${name}.png`) });
};
const open = async (page: Page, size: { width: number; height: number }): Promise<void> => {
  await page.setViewportSize(size);
  await page.goto('/forge?devmode');
  await expectBase(page);                                              // OT.R112: the base named (`./forgeBase`)
  // At 760 px and under the docks are closed drawers (forge.css, LATER 176; the page opens on the viewport): the Docks button
  // opens both, the left list and the right dock's tabs with them.
  if (size.width <= 760) await pressMenubar(page, 'View', 'Toggle Docks');   // PR #6: no Docks button on the row (crispy: "put them in the dropdown")
  await expect(tiles(page).first()).toBeVisible({ timeout: 120_000 });
};
/**
 * FC2-4 (EDITOR-MAP D1, D8, A1): the asset list's tiles -- the old left dock's (`.fx-left`) are his Assets tab's, in the
 * Assets panel drawn in that tab's body (`./forgeBase` `panel`).
 */
const tiles = (page: Page) => panel(page, 'asset-browser').locator('ul.fx-assets > li[data-asset]');
const apart = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

for (const size of [{ width: 1280, height: 720 }, { width: 760, height: 720 }]) {
  test(`the tooltip on a hovered and an active tile, and the two docks, at ${size.width}x${size.height}`, async ({ page }, info) => {
    await open(page, size);
    const out = info.outputPath();
    await shot(page, `left-${size.width}`, out);
    const tip = page.locator('.fx-asset-tip');
    await expect(tip).toBeHidden();
    const tile = tiles(page).nth(1);
    // FC2 (ours, harness): his dock's asset list is short, so Playwright's hover would scroll the tile in first. The tile
    // is brought into view and the list let settle (its scrollTop unchanged across two frames), so this tests a hover.
    await tile.scrollIntoViewIfNeeded();
    const list = panel(page, 'asset-browser').locator('ul.fx-assets');
    await expect.poll(() => list.evaluate((el) => new Promise<number>((done) => {
      const at = el.scrollTop;
      requestAnimationFrame(() => requestAnimationFrame(() => done(el.scrollTop - at)));
    }))).toBe(0);
    await tile.locator('.fx-asset-name').hover();
    await expect(tip).toBeVisible({ timeout: 5_000 });
    await expect(tip.locator('.fx-preview-name')).not.toHaveText('', { timeout: 30_000 });
    // LATER 2218 (the box run at 61f47e6654: two canvases in the one tip): public PR #6's alpha preview (f8cca91d5e; the
    // Forge's owner, 2026-12-02: "an alpha background") keeps the renderer's canvas, unseen, and shows the matte of its two
    // draws on a 2D canvas over it (`../src/forge/assetPreview.ts` `matted`, `fx-preview-matte`; `../src/creator/
    // assetsForgePanel.ts` asks for `alpha`). The picture shown is the matte, sized to the renderer's draw when drawn.
    await expect(tip.locator('canvas.fx-preview-matte')).toBeVisible({ timeout: 30_000 });
    const [t, r] = [await tip.boundingBox(), await tile.boundingBox()];
    if (!t || !r) throw new Error('the tooltip or the tile has no box');
    expect(apart(t, r), 'the tooltip never covers its tile').toBe(true);
    expect(t.x + t.width).toBeLessThanOrEqual(size.width + 0.5);
    await shot(page, `hover-${size.width}`, out);
    await page.mouse.move(size.width / 2, size.height / 2);
    await expect(tip).toBeHidden();
    // The active tile: the prop step picks the next prop, its tooltip at once.
    await page.keyboard.press(']');
    await expect(tip).toBeVisible();
    await expect(panel(page, 'asset-browser').locator('ul.fx-assets > li.is-on')).toHaveCount(1);
    await shot(page, `active-${size.width}`, out);
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    // The right dock: each tab its own sections. The Overhaul (36ddf4282) renamed Edit to Object (what is placed) and
    // put Settings with the Light rig (`environment`) under World; View left the dock for the viewport's Draw dropdown
    // (`../src/forge/page.ts` `viewportModes`), as the unit pin has it (`../test/forge/pagePanels.test.ts`).
    // The strip's tabs pinned first, so a renamed tab fails here rather than being skipped below (as Edit was).
    // FC2-4 (EDITOR-MAP D2, D6, I1, I3): his shell has no one right dock -- its right column is the Object / Map / Content /
    // Agent group over the Inspector's own (`../src/forge/page.ts` `DEFAULT_DOCK`: g-outliner over g-inspector). World is
    // his Map tab (Map Settings, the Light rig, Rules and Starter experiences: each panel's `tab: 'Map'`); Rules left
    // Object for it, and the Inspector has its own tab, so Object holds the Outliner alone.
    const right = dockOf(page, 'object');
    const tabsOf = (group: ReturnType<Page['locator']>) => group.locator(':scope > .fx-dg-tabs > .fx-dg-tab[data-forge-tab]')
      .evaluateAll((bs) => bs.map((b) => (b as HTMLElement).dataset['forgeTab']));
    expect(await tabsOf(right)).toEqual(['object', 'map', 'content', 'agent']);
    expect(await tabsOf(dockOf(page, 'inspector'))).toEqual(['inspector']);
    await expect(panel(page, 'inspector')).toBeVisible();
    // PR #6 (crispy, 2026-11-25): Map holds Map Settings alone (the Light rig's sections its last), and Content holds Rules,
    // Starter experiences and the local files, in their order (36, 60, 70).
    for (const [tab, panels] of [['object', ['outliner']], ['map', ['settings']], ['agent', ['agent']], ['content', ['rules', 'starters', 'creator-assets']]] as const) {
      const button = dockTab(page, tab);
      if (!(await button.count())) continue;
      if (size.width <= 760 && !(await button.isVisible())) continue;
      await showTab(page, tab);
      await expect(right.locator(':scope > .fx-dg-body > details.fx-panel')).toHaveCount(panels.length);
      for (const id of panels) await expect(right.locator(`:scope > .fx-dg-body > details.fx-panel[data-forge-panel="${id}"]`)).toBeVisible();
      await shot(page, `right-${tab}-${size.width}`, out);
    }
    // Found against main 600eb91bd: PF.R60's detail distance drew as the 28x14 switch pill; it is a slider wider than one.
    // Since the Overhaul (36ddf4282) it is a row of the viewport's Draw dropdown (`viewportModes`, `buildDetailDistance`),
    // not of a View panel in the right dock. At 760 px the docks are drawers over the viewport: closed first.
    if (size.width <= 760) await pressMenubar(page, 'View', 'Toggle Docks');   // PR #6: no Docks button on the row (crispy: "put them in the dropdown")
    // FC2: his Outliner's Filter is a `details.fx-viewport-modes` too (`panels/outlinerPanel.ts` `fx-outliner-filter`).
    const draw = page.locator('details.fx-viewport-modes:not(.fx-viewport-billboards):not(.fx-outliner-filter)');
    await draw.locator(':scope > summary').click();
    const range = draw.locator('.fx-detail-distance input[type=range]');
    await expect(range).toBeVisible();
    expect((await range.boundingBox())?.width ?? 0).toBeGreaterThan(60);
    await draw.locator('.fx-detail-distance').screenshot({ path: join(process.env['FORGE_SHOTS_DIR'] ?? out, `fui22-detail-distance-${size.width}.png`) });
  });
}

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 1280, height: 720 } });
  test('a long press shows the tooltip; the lift keeps it; the next tap hides it', async ({ page }, info) => {
    await open(page, { width: 1280, height: 720 });
    const tip = page.locator('.fx-asset-tip');
    const name = tiles(page).first().locator('.fx-asset-name');
    await name.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true });
    await page.waitForTimeout(700);
    await expect(tip).toBeVisible();
    await name.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, bubbles: true });
    await expect(tip).toBeVisible();
    await shot(page, 'touch-1280', info.outputPath());
    const other = tiles(page).nth(2).locator('.fx-asset-name');
    await other.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true });
    await expect(tip).toBeHidden();
  });
});
