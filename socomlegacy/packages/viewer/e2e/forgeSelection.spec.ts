import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { showTab } from './forgeBase';

/**
 * Rows 14 and 40 of the Forge code review of 2026-12-22 (browser adaptations, the product track: the editor's own gizmo
 * and Outliner; no game value). MP11 (Night Stalker) opened in the real Forge page, the selection driven by the mouse
 * and the Outliner's own rows, and read back through the page's development-only hook (`__forgeSelect`,
 * `../src/forge/page.ts`: a test instrument). A rendered browser run.
 *
 * - Row 14: pressing the gizmo of a group that holds the map's own props remembered those props, to take them over at
 *   the drag's first move, and only a move cleared the memory. After a press and release with NO move, the next drag of
 *   another group turned the earlier props into layout pieces and hid the originals.
 * - Row 40: a plain click on a map prop's Outliner row should be the whole selection, but spawn slots picked before it
 *   stayed picked, and Delete then took them too.
 */
const HAVE = existsSync(fileURLToPath(new URL('../../../public/maps/RUN/MP11.ZDB', import.meta.url)));
test.skip(!HAVE, 'maps absent (MP11): run npm run extract-maps');
test.setTimeout(240_000);

interface Counts { placed: number; hidden: number; picks: number; basePicks: number; dataPicks: number; folderPicks: number }
interface ForgeHide { ready(): boolean; open(stem: string): Promise<void> }
interface ForgeSelect {
  mapPropKeys(n: number): string[];
  pickMapProps(keys: string[]): number;
  placeSpawnGroup(): number;
  frame(): void;
  gizmoAt(): [number, number] | null;
  counts(): Counts;
  pickedAt(): [number, number, number][];
}
type Hooked = typeof globalThis & { __forgeHide?: ForgeHide; __forgeSelect?: ForgeSelect };

/** The Forge open on MP11 with nothing placed (the page's own first map is opened first, never beside it). */
async function openMp11(page: Page): Promise<void> {
  await page.goto('/forge?devmode');
  await expect.poll(() => page.evaluate(() => typeof (globalThis as Hooked).__forgeSelect), { timeout: 60_000 }).toBe('object');
  await expect.poll(() => page.evaluate(() => (globalThis as Hooked).__forgeHide!.ready()), { timeout: 120_000 }).toBe(true);
  await page.evaluate(() => (globalThis as Hooked).__forgeHide!.open('MP11'));
  await expect.poll(() => page.evaluate(() => (globalThis as Hooked).__forgeHide!.ready()), { timeout: 120_000 }).toBe(true);
}
const counts = (page: Page): Promise<Counts> => page.evaluate(() => (globalThis as Hooked).__forgeSelect!.counts());
const pickedAt = (page: Page): Promise<[number, number, number][]> => page.evaluate(() => (globalThis as Hooked).__forgeSelect!.pickedAt());
/**
 * One of the Outliner's Map Objects kinds unfolded. Every kind starts FOLDED and a folded kind's rows are not in the
 * page at all (the first reader's point: the row-40 test waited for a row that was not there, on old and new code).
 */
async function unfold(page: Page, kind: string): Promise<void> {
  const row = page.locator(`.fx-outliner li[data-map-kind="${kind}"]`);
  await expect(row, `the Outliner lists the map's ${kind}`).toHaveCount(1);
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  await expect(page.locator(`.fx-outliner li[data-map-kind="${kind}"]`)).toHaveAttribute('aria-expanded', 'true');
}
/** Two of the map's own props picked as a group and framed. */
async function pickTwoMapProps(page: Page): Promise<void> {
  const keys = await page.evaluate(() => (globalThis as Hooked).__forgeSelect!.mapPropKeys(2));
  expect(keys).toHaveLength(2);
  expect(await page.evaluate((k) => (globalThis as Hooked).__forgeSelect!.pickMapProps(k), keys)).toBe(2);
  expect(await counts(page)).toMatchObject({ basePicks: 2, picks: 0, placed: 0, hidden: 0 });
  await page.evaluate(() => (globalThis as Hooked).__forgeSelect!.frame());
}
/** The gizmo's centre once it stands still on the page (a frame moves the camera): where a press takes its middle handle. */
async function gizmoPoint(page: Page): Promise<[number, number]> {
  let last: [number, number] | null = null;
  await expect.poll(async () => {
    const p = await page.evaluate(() => (globalThis as Hooked).__forgeSelect!.gizmoAt());
    const still = !!p && !!last && Math.abs(p[0] - last[0]) < 0.5 && Math.abs(p[1] - last[1]) < 0.5;
    last = p;
    return still;
  }, { timeout: 30_000, intervals: [300] }).toBe(true);
  return last!;
}
/** The gizmo pressed at its centre and dragged `dx` pixels to the right; `dx` 0 is a press and release with no move. */
async function dragGizmo(page: Page, dx: number): Promise<void> {
  const [x, y] = await gizmoPoint(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  if (dx !== 0) await page.mouse.move(x + dx, y, { steps: 10 });
  await page.mouse.up();
}

test('the control: a real drag of a group of two map props takes both over (the press at the gizmo\'s centre does drag)', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  await openMp11(page);
  await pickTwoMapProps(page);
  await dragGizmo(page, 60);
  // Each taken over: the layout's own piece where it stood, its original hidden.
  await expect.poll(() => counts(page), { timeout: 30_000 }).toMatchObject({ placed: 2, hidden: 2 });
  expect(errors).toEqual([]);
});

test('row 14: after a still click on a group of map props, a drag of another group takes no map prop over', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  await openMp11(page);
  await pickTwoMapProps(page);
  await dragGizmo(page, 0);                                      // pressed and released, never moved
  expect(await counts(page)).toMatchObject({ placed: 0, hidden: 0 });
  // Another group: two spawns of the layout's own, where the gizmo stood.
  expect(await page.evaluate(() => (globalThis as Hooked).__forgeSelect!.placeSpawnGroup())).toBe(2);
  expect(await counts(page)).toMatchObject({ placed: 2, picks: 2, basePicks: 0, hidden: 0 });
  const before = await pickedAt(page);
  expect(before).toHaveLength(2);
  await dragGizmo(page, 60);
  // The drag really moved the two spawns (a press that missed the gizmo would leave them, and prove nothing): a
  // take-over, were there one, lands with the drag's first move, so it has happened by now.
  await expect.poll(async () => { const now = await pickedAt(page); return now.length === 2 && now.some((p, i) => Math.hypot(p[0] - before[i]![0], p[1] - before[i]![1], p[2] - before[i]![2]) > 0.5); }, { timeout: 30_000 }).toBe(true);
  // On the old code: placed 4 and hidden 2 -- the two map props of the earlier press made pieces and their originals hidden.
  expect(await counts(page)).toMatchObject({ placed: 2, hidden: 0 });
  await page.screenshot({ path: test.info().outputPath('forge-row14-after-drag.png') });
  expect(errors).toEqual([]);
});

test('row 40: a plain click on a map prop\'s Outliner row lets go of the spawn slots picked before it', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  await openMp11(page);
  await showTab(page, 'object');                                 // the Outliner's tab
  await unfold(page, 'slots');
  await unfold(page, 'mapProps');
  const slots = page.locator('.fx-outliner li[data-map-key^="slot:"]');
  await expect(slots.first(), 'the map has spawn slots listed').toBeVisible();
  await slots.nth(0).click({ modifiers: ['Control'] });
  await slots.nth(1).click({ modifiers: ['Control'] });
  await expect.poll(async () => (await counts(page)).dataPicks, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.locator('.fx-outliner li[data-map-prop]').first(), 'the map has props listed').toBeVisible();
  await page.locator('.fx-outliner li[data-map-prop]').first().click();
  // On the old code the spawn slots stayed picked beside the prop (dataPicks above 0), and Delete took them too.
  await expect.poll(() => counts(page), { timeout: 15_000 }).toMatchObject({ basePicks: 1, dataPicks: 0, folderPicks: 0, picks: 0 });
  await page.screenshot({ path: test.info().outputPath('forge-row40-after-click.png') });
  expect(errors).toEqual([]);
});
