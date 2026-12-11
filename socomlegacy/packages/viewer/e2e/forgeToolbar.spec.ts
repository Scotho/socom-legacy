import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { emptyLayout } from '../src/forge/layout';
import { dockOf, expectBase, placingRow, pressMenubar, pressNew, toolsPalette, TOOLBAR_CONTROLS, TOOLBAR_CONTROLS_FLOOR, TOOLBAR_ROW_PX } from './forgeBase';

/**
 * LATER 226 (the merge controller's product-track call, 2026-10-21): the forge's toolbar is one row about 1112-1271 px
 * wide; below that its right end lay past the screen's edge and could not be reached (a phone lost most of the row, a
 * 1024 px window Docks, Walk, Check, Create lobby and Play). It scrolls sideways at every width where it overflows
 * (`../src/forge/forge.css` `.fx-top`): every control can be brought on screen, Docks can be tapped on a phone, the row
 * keeps its one-row height (the docks' top; LATER 2218: the stylesheet's `--fx-top-bar`, `./forgeBase` `TOOLBAR_ROW_PX`,
 * 38 px since public PR #6, was 46), and where the row fits nothing scrolls. A browser adaptation (OT.R28).
 */
test.use({ storageState: { cookies: [], origins: [] } });

// The base ask's case changes the base to a served map (`socomlegacy/public/maps`, not committed); without them it is
// skipped, not passed (`./forgePlayFromHere.spec.ts`' guard; the fold's review).
const MAPS = fileURLToPath(new URL('../../../public/maps', import.meta.url));
const HAVE_MAPS = existsSync(join(MAPS, 'index.json')) && existsSync(join(MAPS, 'RUN', 'MP2.ZDB'));

/** Every shown control of the toolbar, by index -- FC2-4 (EDITOR-MAP T12): his menu bar's titles among them (`./forgeBase`). */
const controls = (page: Page) => page.locator('header.fx-top').locator(TOOLBAR_CONTROLS).filter({ visible: true });

async function open(page: Page): Promise<void> {
  await page.goto('/forge');
  await expect(page.locator('header.fx-top')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('button.fx-play')).toBeAttached();
  // LATER 1986 (#1013; R456): the settled row -- the menu bar's titles in the header and the floor's controls shown -- before
  // anything is counted (the old row's half second at the Forge's start was counted on a fast machine). The floor is unchanged.
  await expect(page.locator('header.fx-top nav.fx-menubar summary.fx-menubar-title').first()).toBeVisible({ timeout: 30_000 });
  // and its menus ready (Codex's review of 7ed78ef5df): a press before that is held until ready, never a one-shot the spec could time out on
  await expect(page.locator('header.fx-top nav.fx-menubar[data-ready="true"]')).toBeAttached({ timeout: 60_000 });
  await expect.poll(() => controls(page).count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(TOOLBAR_CONTROLS_FLOOR);
}

/** Each control brought into view lies wholly on the screen. */
async function everyReachable(page: Page, width: number): Promise<void> {
  const n = await controls(page).count();
  // FC2-4: his row's floor (`./forgeBase` `TOOLBAR_CONTROLS_FLOOR`: the old row's New, Open, Saves, Duplicate, Delete,
  // menu button and Reset layout off it, EDITOR-MAP T1-T4, T7, D11; his File, Edit and Window titles on it, T12).
  expect(n, 'the toolbar\'s controls').toBeGreaterThanOrEqual(TOOLBAR_CONTROLS_FLOOR);
  for (let i = 0; i < n; i++) {
    const c = controls(page).nth(i);
    await c.scrollIntoViewIfNeeded();
    const b = (await c.boundingBox())!;
    const name = (await c.getAttribute('title')) ?? (await c.getAttribute('aria-label')) ?? `control ${i}`;
    expect(b.x, `${name}: its left on the screen`).toBeGreaterThanOrEqual(-0.5);
    expect(b.x + b.width, `${name}: its right on the screen`).toBeLessThanOrEqual(width + 0.5);
  }
}

for (const size of [{ width: 390, height: 844 }, { width: 760, height: 900 }]) {
  test.describe(`a narrow touch screen, ${size.width}x${size.height}`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: size });

    test('every toolbar control can be scrolled to, and Docks tapped opens the docks', async ({ page }) => {
      await open(page);
      await everyReachable(page, size.width);
      // FC2-4 (EDITOR-MAP D1, D10): the old left dock is his Assets group; the docks off, only the viewport is drawn.
      await expect(dockOf(page, 'assets')).toBeHidden();
      // PR #6 (crispy: "remove these two buttons, put them in the dropdown"): no Docks button on the row; View > Toggle Docks.
      await pressMenubar(page, 'View', 'Toggle Docks', 'tap');
      await expect(dockOf(page, 'assets')).toBeVisible();
    });

    // The review's F2 (the merge controller's word: folded into LATER 226): a base change asked on a phone has its
    // buttons on the screen untouched. OT.R112: the contributor's toolbar has no base list and no inline ask -- New asks
    // for the base on a card (`./forgeBase`); its Next and Cancel are what must be on the screen.
    test('a base changed: New\'s card has its Next and Cancel on the screen without a drag', async ({ page }) => {
      test.skip(size.width !== 390, 'one phone width is enough');
      test.skip(!HAVE_MAPS, 'needs socomlegacy/public/maps/index.json and RUN/MP2.ZDB, the served maps as bases (not committed)');
      await page.goto('/forge?devmode');                                    // the served maps as bases (`./forgePlayFromHere.spec.ts`)
      await expectBase(page);
      await pressNew(page);                                                 // FC2-4 (EDITOR-MAP T2): File > New...
      const card = page.locator('.fx-modal .fx-card').filter({ has: page.locator('select[aria-label="New layout"]') });
      await expect(card).toBeVisible({ timeout: 30_000 });
      const next = card.getByRole('button', { name: 'Next' });
      const cancel = card.getByRole('button', { name: 'Cancel' });
      for (const b of [next, cancel]) {
        const r = (await b.boundingBox())!;
        expect(r.x, 'its left on the screen').toBeGreaterThanOrEqual(-0.5);
        expect(r.x + r.width, 'its right on the screen').toBeLessThanOrEqual(size.width + 0.5);
      }
      await cancel.tap();
      await expect(card).toBeHidden();
    });
  });
}

test.describe('a 1024 px window', () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test('every toolbar control can be scrolled to; scrolled to Play the row keeps its one-row height and the docks\' top', async ({ page }) => {
    await open(page);
    await everyReachable(page, 1024);
    await page.locator('button.fx-play').scrollIntoViewIfNeeded();
    const top = (await page.locator('header.fx-top').boundingBox())!;
    expect(top.height, 'the row\'s height').toBeCloseTo(TOOLBAR_ROW_PX, 0);
    // LATER 2218 (public PR #6, OT.R112; the Forge's owner, 2026-12-04: "tools in the panel should be on by default"): the
    // placing tools stand in the viewport's palette (`./forgeBase` `toolsPalette`); the row under the toolbar has nothing
    // to show in Object mode and is not drawn (`../src/forge/forge.css` `.fx-tools-row:not(...):not(:has(...))`), so
    // `fitToolbar` sets `--fx-top` to the toolbar's own height and the docks start there (no placing row under it).
    await expect(toolsPalette(page), 'the placing tools in the viewport\'s palette').toBeVisible();
    await expect(placingRow(page), 'the row under the toolbar, nothing on it').toBeHidden();
    const left = (await dockOf(page, 'assets').boundingBox())!;           // FC2-4 (EDITOR-MAP D1): his Assets group
    expect(left.y, 'the docks\' top: the toolbar\'s foot').toBeCloseTo(top.y + top.height, 0);
  });
});

// R7-1 (the rendered pass 2: 1491 px at 1440; the UI seat's ruling): the row's natural width is at most 1260 px, so the
// 1280 default window fits it as 1440 does -- nothing scrolls, and every control lies wholly on the screen untouched.
// The round 7 review: the full row with labels is ~2150-2240 px, so the compact row holds to 2200 px; 1920 fits too.
for (const size of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
  test.describe(`a window the row fits, ${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test('nothing scrolls', async ({ page }) => {
      await open(page);
      const w = await page.locator('header.fx-top').evaluate((e) => ({ scroll: e.scrollWidth, client: e.clientWidth }));
      expect(w.scroll).toBeLessThanOrEqual(w.client);
      const n = await controls(page).count();
      for (let i = 0; i < n; i++) {
        const b = (await controls(page).nth(i).boundingBox())!;
        expect(b.x + b.width, `control ${i}: its right on the screen, unscrolled`).toBeLessThanOrEqual(size.width + 0.5);
      }
    });
  });
}

// LATER 470 (round 7's review, finding 2): a lobby's joiner has one tool more, Save map (`../src/forge/page.ts`
// `drawLobbyBtn`: shown for a joiner of an open lobby with a layout), 24 px and a 2 px gap in the compact row
// (`../src/forge/forge.css`, `@media (max-width: 2200px)`), which the cases above never show. By the CSS sum with the
// hosted faces' advances (`shared/fonts`) the joiner's row is about 1260 px with the base select and the name at their
// floors (112 px, 96 px), so 1280 should fit it as it fits the host's -- this case is the rendered judge. The join is the
// page's own (`/forge?lobby=<id>`), its server answered here as `./forgeJoinerAutosave.spec.ts` answers it: the lobby's
// read, the guest pass, a silent socket. The join reads the served maps (not committed); without them it is skipped,
// not passed. A browser adaptation (OT.R28).
const JOIN_ID = 'later470';

async function joinerLobbyServer(page: Page): Promise<void> {
  const lobby = {
    id: JOIN_ID, name: 'Yard', base: 'MP2', players: 1, max: 16, settings: {}, created: 0, listed: false, inMatch: false,
    layout: emptyLayout({ kind: 'map', archive: 'MP2' }), missing: 0,
    state: { seats: [{ id: 1, name: 'Host', team: null, ready: false, host: true }], countdown: null, launched: false },
  };
  await page.route(`**/lobby/forge/lobby/${JOIN_ID}`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(lobby) }));
  await page.route(`**/lobby/forge/lobby/${JOIN_ID}/guest`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ guest: null }) }));
  await page.routeWebSocket((url) => url.pathname === '/ws', () => { /* held open, silent: the lobby's room is not this spec's */ });
}

test.describe('a lobby\'s joiner at 1280x720 (LATER 470)', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('the Save-map tool shown: nothing scrolls, wraps or is clipped, every control on the screen', async ({ page }) => {
    test.skip(!HAVE_MAPS, 'needs socomlegacy/public/maps/index.json and RUN/MP2.ZDB, the served maps as bases (not committed)');
    const W = 1280;
    await joinerLobbyServer(page);
    await page.goto(`/forge?devmode&lobby=${JOIN_ID}`);
    await expect(page.locator('.fx-status-msg')).toHaveText(/in the lobby Yard/, { timeout: 90_000 });
    const saveMap = page.locator('header.fx-top button[data-forge="save-map"]');
    await expect(saveMap, 'the joiner\'s Save-map tool').toBeVisible();
    // The row measured in the hosted faces, not their fallbacks (`font-display: swap`).
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const top = page.locator('header.fx-top');
    const w = await top.evaluate((e) => ({ scroll: e.scrollWidth, client: e.clientWidth, left: e.scrollLeft }));
    expect(w.scroll, 'the row\'s width within the window: nothing to scroll').toBeLessThanOrEqual(w.client);
    expect(w.left, 'the row unscrolled').toBe(0);
    const bar = (await top.boundingBox())!;
    expect(bar.height, 'one row, its one-row height: nothing wrapped').toBeCloseTo(TOOLBAR_ROW_PX, 0);
    const n = await controls(page).count();
    // FC2-4: his row's floor and Save map beside it (`./forgeBase` `TOOLBAR_CONTROLS_FLOOR`; b5b37ed00's 13, his titles not counted).
    expect(n, 'the toolbar\'s controls').toBeGreaterThan(TOOLBAR_CONTROLS_FLOOR);
    for (let i = 0; i < n; i++) {
      const c = controls(page).nth(i);
      const b = (await c.boundingBox())!;
      const name = (await c.getAttribute('aria-label')) ?? (await c.getAttribute('title')) ?? `control ${i}`;
      expect(b.x, `${name}: its left on the screen, unscrolled`).toBeGreaterThanOrEqual(-0.5);
      expect(b.x + b.width, `${name}: its right on the screen, unscrolled`).toBeLessThanOrEqual(W + 0.5);
      expect(b.y, `${name}: its top inside the row, not clipped`).toBeGreaterThanOrEqual(bar.y - 0.5);
      expect(b.y + b.height, `${name}: its foot inside the row, not clipped`).toBeLessThanOrEqual(bar.y + bar.height + 0.5);
    }
    const play = (await page.locator('button.fx-play').boundingBox())!;
    expect(play.x + play.width, 'Play, the row\'s last control, on the screen').toBeLessThanOrEqual(W + 0.5);
  });
});
