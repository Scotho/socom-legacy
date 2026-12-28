import { expect, test, type Page } from '@playwright/test';
import { RAIL_ORDER } from './launcherRail';

/**
 * LATER 335 (Scotho's ask, 2026-10-22: "scroll wheel anywhere on the core launcher ui should go between tabs at a graceful
 * pace ... except for when scrolling scrollable regions that have overflowed content ..., and for areas like settings or
 * any submenus like replays etc."), rendered: the console launcher's wheel (`src/console/wheelTabs.ts`, attached by
 * `src/console/input.ts`) with a real mouse wheel (`page.mouse.wheel`), on the live page (`/`; no disc, no server: the
 * crossbar needs neither) at 1280x720 (`test/console/wheelTabsSpec.test.ts` holds this spec to the page's rules). The tab is read off the page's own drawing: the crossbar's current
 * category (`#stage .cx-cat.is-current`), as `consoleCrossbar.spec.ts` reads it; no hook.
 *
 * 1. over the crossbar one notch down is the next tab and one notch up the previous;
 * 2. the ends stop, as the shoulders do (LR.R3, the owner, 2026-10-26, superseding CX.R12's wrap): up on the first
 *    (Profile, LR.R2) stays there, down on the last (Experiments) stays there;
 * 3. a spin -- several notches inside one gesture -- moves exactly one tab; a notch after the pause moves the next;
 * 4. over a page Home list that fits (LR-23, LR.R22: above the phone rule it slides by the focused row and does not
 *    scroll; Online here) the wheel steps the list's focused row, not the tab (the owner's ask of 2026-12-08: "when the
 *    mouse is anywhere else ... it should scroll up and down between the menu items in the vertical row"; was, LATER 335:
 *    it moved the tab), at the game menus' gate (`src/menuWheel.ts`: 300 px a step, so one 300 px event is one row); over
 *    a list taller than the room above the legend -- LR.R22 as amended by the owner 2026-12-09 (option A: a list taller
 *    than the room above the legend scrolls), the LUI-2 Settings column here -- the wheel scrolls that list natively and
 *    moves neither the row nor the tab. The popup's exception and the field's are `test/console/wheelInput.test.ts`'s;
 * 5. Settings' pushed page (an item of the Settings tab opens the Options screen): the wheel never moves a tab there, nor
 *    the screen's focused row (the owner's ask of 2026-12-08: a nested screen's wheel scrolls natively; was, R908 (2):
 *    three notches a row) -- back on Home (Circle, the keymap's Backspace) the tab is still Settings.
 *
 * A browser adaptation with no original (the project's own launcher page, OT.R28): nothing of the game runs. A rendered
 * browser run: the host's lock rules apply, and it runs in the controller's slot.
 */
test.use({ actionTimeout: 15_000 });
test.setTimeout(3 * 60_000);

const ROOT = '/';
/** Past the wheel's cooldown (300 ms) and a gesture's idle end (150 ms): the next notch is a fresh gesture. */
const PAUSE_MS = 600;

const current = (page: Page) => page.locator('#stage .cx-cat.is-current .cx-cat__label');

/** The launcher up at 1280x720: the crossbar drawn, its labels in order. */
async function open(page: Page): Promise<string[]> {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(ROOT);
  await expect(page.locator('#stage .cx-cat.is-current')).toHaveCount(1);
  return page.locator('#stage .cx-cat .cx-cat__label').allTextContents();
}

/** The mouse over the crossbar's middle. */
async function overCrossbar(page: Page): Promise<void> {
  const b = (await page.locator('#stage .cx-crossbar').boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
}

/** One notch (Chromium's 100 px), then the pause that ends its gesture. */
async function notch(page: Page, dy: number): Promise<void> {
  await page.mouse.wheel(0, dy);
  await page.waitForTimeout(PAUSE_MS);
}

test('LATER 335: the wheel over the crossbar moves one tab a notch, stops at the ends, and a spin is one tab', async ({ page }) => {
  const names = await open(page);
  expect(names).toEqual([...RAIL_ORDER]);                                 // LR.R2
  const last = names.length - 1;
  const home = names.indexOf('Home');
  await expect(current(page)).toHaveText('Home');                         // LR.R2: Home the default
  await overCrossbar(page);
  await notch(page, 100);
  await expect(current(page)).toHaveText(names[home + 1]!);              // 1. down: the next
  await notch(page, -100);
  await expect(current(page)).toHaveText(names[home]!);                  // up: the previous
  for (let i = home - 1; i >= 0; i--) {
    await notch(page, -100);
    await expect(current(page)).toHaveText(names[i]!);
  }
  await notch(page, -100);
  await expect(current(page)).toHaveText(names[0]!);                     // 2. up on the first: stays (LR.R3, L1's bump)
  for (let i = 1; i <= last; i++) {
    await notch(page, 100);
    await expect(current(page)).toHaveText(names[i]!);
  }
  await notch(page, 100);
  await expect(current(page)).toHaveText(names[last]!);                  // down on the last: stays (LR.R3, R1's bump)
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100);           // 3. a spin: one gesture
  await page.waitForTimeout(PAUSE_MS);
  await expect(current(page)).toHaveText(names[last - 1]!);              // one tab, not six
  await notch(page, -100);
  await expect(current(page)).toHaveText(names[last - 2]!);              // the next gesture, the next tab
  await expect(page.locator('html')).toHaveAttribute('data-input', 'pointer');
});

test("LR.R22 as amended 2026-12-09: at 1280x720 the long Settings list scrolls by the wheel; a list that fits (Online) slides and steps its row", async ({ page }) => {
  const names = await open(page);
  const tab = async (name: string): Promise<void> => {
    await page.locator('#stage .cx-cat').nth(names.indexOf(name)).click();   // a click on a category makes it current
    await expect(current(page)).toHaveText(name);
  };
  const geo = (key: string) => page.locator(`#stage .cx-list[data-key="${key}"]`).evaluate((el) => ({ top: el.scrollTop, oy: getComputedStyle(el).overflowY }));
  // 4a. LR.R22 as amended by the owner 2026-12-09 (option A: a list taller than the room above the legend scrolls): the
  // Settings column (the seven rail tabs, then Theme) is taller than its room here, so it is a scroll box (`data-long`,
  // test/console/homeLongList.test.ts); the wheel over it is its own native scroll: no row and no tab moved.
  await tab('Settings');
  const settings = page.locator('#stage .cx-list[data-key="list-options"]');
  await expect(settings).toHaveAttribute('data-long', '');
  const gLong = await geo('list-options');
  expect(gLong.oy).toBe('auto');
  expect(gLong.top).toBe(0);
  const sFocused = settings.locator('.cx-item.is-focused');
  const s0 = Number(await sFocused.getAttribute('data-i'));
  const sb = (await settings.boundingBox())!;
  await page.mouse.move(sb.x + sb.width / 2, sb.y + Math.min(sb.height / 2, 40));
  await notch(page, 100);
  await expect.poll(async () => (await geo('list-options')).top).toBeGreaterThan(0);
  await expect(sFocused).toHaveAttribute('data-i', String(s0));
  await expect(current(page)).toHaveText('Settings');
  // 4b. A list that fits (Online's four rows) is exactly LR.R22's: no scroll box, it slides by the focused row, and the
  // wheel over it steps that row at the game menus' gate: one 100 px notch a third of a step (nothing), one 300 px event
  // a row down; the tab stays. (Was, LATER 335: one notch moved the tab.)
  await tab('Online');
  const online = page.locator('#stage .cx-list[data-key="list-online"]');
  await expect(online).not.toHaveAttribute('data-long', '');
  const gShort = await geo('list-online');
  expect(gShort.oy).toBe('visible');
  expect(gShort.top).toBe(0);
  const focused = online.locator('.cx-item.is-focused');
  const i0 = Number(await focused.getAttribute('data-i'));
  const b = (await online.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height / 2, 40));
  await notch(page, 100);
  await expect(focused).toHaveAttribute('data-i', String(i0));
  await notch(page, 300);
  await expect(focused).toHaveAttribute('data-i', String(i0 + 1));
  await expect(current(page)).toHaveText('Online');
  await notch(page, -300);
  await expect(focused).toHaveAttribute('data-i', String(i0));
  await expect(page.locator('html')).toHaveAttribute('data-input', 'pointer');
});

test("LATER 335 and 2026-12-08: on Settings' pushed page the wheel never moves a tab nor the focused row", async ({ page }) => {
  const names = await open(page);
  const at = names.indexOf('Settings');
  await page.locator('#stage .cx-cat').nth(at).click();
  await expect(current(page)).toHaveText('Settings');
  await page.locator('#stage .cx-list[data-key="list-options"] .cx-item').first().click();   // opens the Options screen
  await expect(page.locator('#stage h1.cx-title')).toHaveCount(1);
  const title = await page.locator('#stage h1.cx-title').textContent();
  await expect(page.locator('#stage .cx-cat')).toHaveCount(0);            // the crossbar is Home's: not drawn here
  const s = (await page.locator('#stage').boundingBox())!;
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  // The pointer's own move may hover a row into focus (CX-51); after it the wheel moves none (was, R908 (2): three notches
  // a row, so the 300 px below were a row each way).
  const row = page.locator('#stage [data-act="optrow"].is-focused');
  const r0 = await row.getAttribute('data-i');
  for (const dy of [100, 100, -100, -100, 300, -300]) await notch(page, dy);
  await expect(page.locator('#stage h1.cx-title')).toHaveText(title!);    // 5. still the Options screen
  await expect(row).toHaveAttribute('data-i', r0!);                       // and the same row
  await page.getByRole('button', { name: 'Back to Settings' }).click();   // the pointer's back (as Circle): to Home
  await expect(current(page)).toHaveText('Settings');                     // the tab never moved
});
