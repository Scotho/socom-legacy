import { expect, test, type Page } from '@playwright/test';
import { recordOfLayout } from '../src/forge/record';
import { encodeShare } from '../src/forge/share';
import { expectBase, openSaves, OUTLINER_ROW, pressPlacingTool } from './forgeBase';

/**
 * FORGE: named saves and a share link on a blank floor (a browser adaptation, no original). No disc: the palette is
 * empty, so the placed objects are spawn markers, which the floor can hold without an archive. A prop's geometry is
 * the disc's and is not what this run draws. `?floor` pins that blank floor when a disc is linked too.
 */

test.use({ viewport: { width: 1280, height: 720 } });

async function ready(page: Page): Promise<void> {
  await page.goto('/forge?floor');
  await expect(page.locator('.fx-status-msg')).toHaveText(/layout open/, { timeout: 60_000 });
  await expect(page.locator('.fx-loading')).toBeHidden();
  await expectBase(page, /New Empty Map/);                              // OT.R112: the blank floor's row named (`./forgeBase`)
}

/**
 * R3-B (FCW-07a part 2): a list as the page's saves store holds it now -- IndexedDB `s2u-forge`, one `{generation, text}`
 * record per list under `current` (`../src/forge/savesStore`); '' when never written. The page writes its autosave and
 * its named saves there, never to localStorage (whose lists move there once, at the first load).
 */
async function storedList(page: Page, name: 'saves' | 'autosave' | 'autosaveAside'): Promise<string> {
  return page.evaluate((list) => new Promise<string>((done) => {
    const req = indexedDB.open('s2u-forge');
    req.onerror = () => done('');
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(list)) { db.close(); done(''); return; }
      const get = db.transaction(list, 'readonly').objectStore(list).get('current');
      get.onsuccess = () => { db.close(); done((get.result as { text?: string } | undefined)?.text ?? ''); };
      get.onerror = () => { db.close(); done(''); };
    };
  }), name);
}

/**
 * A marker's four fields by their names (`../src/forge/panels/inspectorPanel.ts` `buildInspector`, `data-label`), not by
 * place: since the Overhaul (36ddf4282) the Inspector's rows are Position X Y Z, Rotation Pitch Yaw Roll, Scale X Y Z, so
 * the fourth input is Pitch -- hidden by FC-1 (f2601a93c, `FORGE_TRANSFORM_STUBS_HIDDEN_ADAPTATION`) -- and Yaw the fifth.
 */
const MARKER_FIELDS = ['X', 'Y', 'Z', 'Yaw'] as const;

/**
 * FC2-4 (EDITOR-MAP O4): a locked placement's row. The old row said "locked" in its words; his says it by its class and
 * its lock (`../src/forge/page.ts` `userRow`: `li.is-locked`, the lock's name "Unlock <label>", pressed) -- his row's
 * words are its name alone ("hide the numbers ... just show hide/lock"), so the word is gone and the class holds it.
 */
const LOCKED = /(^|\s)is-locked(\s|$)/;
const field = (page: Page, label: string) => page.locator(`.fx-fields input[data-label="${label}"]`);

async function place(page: Page, team: 'A' | 'B', x: string, y: string, z: string, yaw: string): Promise<void> {
  // LATER 2218 (PR #6, OT.R112): a spawn tool is a row of the Spawn section's list (`./forgeBase` `pressPlacingTool`).
  // PR #5: the button spawns at the view's centre and selects the spawn, with Select left as the tool
  // (test/forge/spawnAtOnce.test.ts). No click on the view follows: one there is a Select click, which on empty ground
  // would let the spawn go before its fields are written. The spawn's own fields are waited for instead.
  await pressPlacingTool(page, team === 'A' ? 'Spawn SEAL' : 'Spawn Terrorist');
  await expect(field(page, MARKER_FIELDS[0]!)).toBeVisible();
  const values = [x, y, z, yaw];
  for (let i = 0; i < values.length; i++) {
    await field(page, MARKER_FIELDS[i]!).fill(values[i]!);
    await field(page, MARKER_FIELDS[i]!).blur();
  }
  await expect(page.locator('.fx-outliner')).toContainText(`Spawn ${team}`);
}

async function marker(page: Page, label: string): Promise<string> {
  await page.locator(OUTLINER_ROW, { hasText: label }).click();
  const parts: string[] = [];
  for (const name of MARKER_FIELDS) parts.push(await field(page, name).inputValue());
  return parts.join(',');
}

test('a named save survives a reload, and a share link opens the same markers', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await ready(page);
  await place(page, 'A', '100', '0', '200', '0');
  await place(page, 'B', '-50', '0', '80', '90');
  expect(await marker(page, 'Spawn A')).toBe('100,0,200,0');
  expect(await marker(page, 'Spawn B')).toBe('-50,0,80,90');

  await openSaves(page);                                                // FC2-4 (EDITOR-MAP T4): File > Saves...
  await page.locator('.fx-modal').getByRole('button', { name: 'Save as' }).click();
  await page.locator('.fx-modal form.fx-card input').fill('Yard');
  await page.locator('.fx-modal').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.fx-saves-list')).toContainText('Yard');
  await page.locator('.fx-modal').getByRole('button', { name: 'Close' }).click();

  // The autosave is a different slot: move a marker, reload, then open the named save.
  await marker(page, 'Spawn A');
  await page.locator('.fx-fields input').nth(0).fill('1');
  await page.locator('.fx-fields input').nth(0).blur();
  await expect.poll(() => storedList(page, 'autosave')).toContain('["A",1,');
  await page.reload();
  await expect(page.locator('.fx-status-msg')).toHaveText(/layout open/, { timeout: 60_000 });
  await expect(page.locator('.fx-loading')).toBeHidden();
  expect(await marker(page, 'Spawn A')).toBe('1,0,200,0');

  await openSaves(page);                                                // FC2-4 (EDITOR-MAP T4): File > Saves...
  await page.locator('.fx-saves-list li', { hasText: 'Yard' }).getByRole('button', { name: 'Open' }).click();
  // PR #5 (his bug 1, `../src/forge/page.ts` `saveFirstOrStay`): an open over work not saved as it is asks first. Spawn A
  // moved to 1 since Yard was saved, so it asks; the moved marker is let go, as this spec means it to be.
  const saveFirst = page.locator('.fx-modal .fx-card').filter({ has: page.locator('h2', { hasText: /^Save this layout first\?$/ }) });
  await saveFirst.getByRole('button', { name: /^Don.t save$/ }).click();
  await expect(page.locator('.fx-toast')).toHaveText('Opened Yard');
  expect(await marker(page, 'Spawn A')).toBe('100,0,200,0');
  expect(await marker(page, 'Spawn B')).toBe('-50,0,80,90');

  await openSaves(page);                                                // FC2-4 (EDITOR-MAP T4): File > Saves...
  await page.locator('.fx-modal').getByRole('button', { name: 'Share link' }).click();
  const link = page.locator('[data-share-link]');
  await expect(link).not.toHaveValue('', { timeout: 15_000 });
  const url = await link.inputValue();
  expect(url).toContain('#forge=');
  await page.locator('.fx-modal').getByRole('button', { name: 'Close' }).click();

  await marker(page, 'Spawn A');
  await page.locator('.fx-fields input').nth(0).fill('7');
  await page.locator('.fx-fields input').nth(0).blur();

  const shared = await page.context().newPage();
  const sharedErrors: string[] = [];
  shared.on('pageerror', (e) => sharedErrors.push(e.message));
  await shared.goto(url);
  await shared.locator('.fx-modal').getByRole('button', { name: 'Open the link' }).click();
  await expect(shared).not.toHaveURL(/#forge=/);
  await expect(shared.locator('.fx-status-msg')).toHaveText(/layout open/, { timeout: 60_000 });
  await expect(shared.locator('.fx-loading')).toBeHidden();
  expect(await marker(shared, 'Spawn A')).toBe('100,0,200,0');
  expect(await marker(shared, 'Spawn B')).toBe('-50,0,80,90');
  await shared.screenshot({ path: test.info().outputPath('forge-share-open.png') });
  await page.screenshot({ path: test.info().outputPath('forge-named-save.png') });
  expect(errors).toEqual([]);
  expect(sharedErrors).toEqual([]);
});

// R3-B (FCW-07a part 2): the lists this browser kept in localStorage move into the saves store at the first load -- a
// rename: the store holds them, the old keys are cleared, each kept once under its recovery key.
test('the lists kept in localStorage move into the saves store once, at the first load', async ({ page }) => {
  const kept = recordOfLayout({
    forge: 1,
    base: { kind: 'blank', library: 'floor' },
    pieces: [],
    spawns: [{ team: 'B', p: [40, 0, 60], yaw: 0 }],
  }, 'Moved');
  const list = JSON.stringify({ v: 1, saves: [{ id: 'moved-id', name: 'Moved', savedAt: 1, record: kept }] });
  await page.addInitScript(([layout, saves]) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('s2u-forge-layout', layout!); localStorage.setItem('s2u-forge-saves', saves!); sessionStorage.setItem('seeded', '1');
    }
  }, [JSON.stringify(kept), list]);
  await ready(page);
  expect(await marker(page, 'Spawn B')).toBe('40,0,60,0');
  await openSaves(page);                                                // FC2-4 (EDITOR-MAP T4): File > Saves...
  await expect(page.locator('.fx-saves-list')).toContainText('Moved');
  expect(await storedList(page, 'saves')).toBe(list);
  expect(await page.evaluate(() => [localStorage.getItem('s2u-forge-saves'), localStorage.getItem('s2u-forge-layout')])).toEqual([null, null]);
  expect(await page.evaluate(() => localStorage.getItem('s2u-forge-saves-recovered-v3'))).toBe(list);
  await page.locator('.fx-modal').getByRole('button', { name: 'Close' }).click();
  await page.reload();                                                // moved once: the store is read, nothing moves again
  await expect(page.locator('.fx-status-msg')).toHaveText(/layout open/, { timeout: 60_000 });
  expect(await marker(page, 'Spawn B')).toBe('40,0,60,0');
});

test('a share link asks before it replaces a layout, and leaves the autosave when cancelled', async ({ page }) => {
  const kept = recordOfLayout({
    forge: 1,
    base: { kind: 'blank', library: 'floor' },
    pieces: [],
    spawns: [{ team: 'A', p: [100, 0, 200], yaw: 0 }],
  }, 'Kept');
  const shared = recordOfLayout({
    forge: 1,
    base: { kind: 'blank', library: 'floor' },
    pieces: [],
    spawns: [{ team: 'A', p: [1, 0, 1], yaw: 0 }],
  }, 'Shared');
  await page.addInitScript((layout) => { localStorage.setItem('s2u-forge-layout', layout); }, JSON.stringify(kept));
  const code = await encodeShare(shared);
  await page.goto(`/forge?floor#forge=${code}`);
  await page.locator('.fx-modal').getByRole('button', { name: 'Cancel' }).click();
  await expect(page).not.toHaveURL(/#forge=/);
  await expect(page.locator('.fx-status-msg')).toHaveText(/layout open/, { timeout: 60_000 });
  await page.locator(OUTLINER_ROW, { hasText: 'Spawn A' }).click();
  await expect(page.locator('.fx-fields input').nth(0)).toHaveValue('100');
});

// LATER 193: an autosave this build cannot read is set aside, not replaced; the share link opens with no question.
test('a share link over an autosave this build cannot read sets it aside and opens the link', async ({ page }) => {
  const unreadable = JSON.stringify({ v: 99, rows: [[1, 2, 3]] });
  const shared = recordOfLayout({
    forge: 1,
    base: { kind: 'blank', library: 'floor' },
    pieces: [],
    spawns: [{ team: 'A', p: [7, 0, 9], yaw: 0 }],
  }, 'Shared');
  await page.addInitScript((layout) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('s2u-forge-layout', layout); sessionStorage.setItem('seeded', '1'); } }, unreadable);
  const code = await encodeShare(shared);
  await page.goto(`/forge?floor#forge=${code}`);
  await expect(page.locator('.fx-status-msg')).toHaveText(/kept aside/, { timeout: 60_000 });
  await expect(page.locator('.fx-modal').filter({ hasText: 'Open this shared layout?' })).toBeHidden();   // no question asked
  expect(JSON.parse((await storedList(page, 'autosaveAside')) || '[]')).toEqual([unreadable]);
  await page.locator(OUTLINER_ROW, { hasText: 'Spawn A' }).click();
  await expect(page.locator('.fx-fields input').nth(0)).toHaveValue('7');
});

// Public PR #6 (OT.R112; the Forge's owner, 2026-12-02): the editor has no lock (no Lock / Unlock in the Outliner, a
// file's lock dropped at its load), so this case keeps what it can of its property: the spawn itself, at its place,
// survives a reload and a share link. That a LOCK survives them is no longer held.
test('a spawn survives a reload and a share link', async ({ page }) => {
  await ready(page);
  await place(page, 'A', '100', '0', '200', '0');
  await expect(page.locator(OUTLINER_ROW, { hasText: 'Spawn A' })).toBeVisible();
  await expect.poll(() => storedList(page, 'autosave')).toContain('["A",');

  await page.reload();
  await expect(page.locator('.fx-status-msg')).toHaveText(/layout open/, { timeout: 60_000 });
  await expect(page.locator('.fx-loading')).toBeHidden();
  const kept = page.locator(OUTLINER_ROW, { hasText: 'Spawn A' });
  await expect(kept).toBeVisible();
  await expect(kept).not.toHaveClass(LOCKED);

  await openSaves(page);                                                // FC2-4 (EDITOR-MAP T4): File > Saves...
  await page.locator('.fx-modal').getByRole('button', { name: 'Share link' }).click();
  const link = page.locator('[data-share-link]');
  await expect(link).not.toHaveValue('', { timeout: 15_000 });
  const url = await link.inputValue();
  await page.locator('.fx-modal').getByRole('button', { name: 'Close' }).click();

  const shared = await page.context().newPage();
  await shared.goto(url);
  await shared.locator('.fx-modal').getByRole('button', { name: 'Open the link' }).click();
  await expect(shared).not.toHaveURL(/#forge=/);
  await expect(shared.locator('.fx-status-msg')).toHaveText(/layout open/, { timeout: 60_000 });
  const opened = shared.locator(OUTLINER_ROW, { hasText: 'Spawn A' });
  await expect(opened).toBeVisible();
  await opened.click();
  await expect(shared.locator('.fx-fields input').nth(0)).toHaveValue('100');
});

test('a share link says how many pieces this disc does not have', async ({ page }) => {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const record = recordOfLayout({
    forge: 1,
    base: { kind: 'blank', library: 'floor' },
    pieces: [
      { asset: 'MP2:no_such_prop', m: identity },
      { asset: 'MP2:also_missing', m: identity },
    ],
    spawns: [],
  }, 'Shared');
  const code = await encodeShare(record);
  await page.goto(`/forge?floor#forge=${code}`);
  await expect(page.locator('.fx-status-msg')).toHaveText('2 pieces not found on this disc', { timeout: 60_000 });
  await expect(page.locator('.fx-outliner li.fx-missing')).toHaveCount(2);
});

// #348's re-review: only a spawn's lock was taken through a reload; a piece's and an NPC's go through the page's own write.
// Public PR #6 (OT.R112; the Forge's owner, 2026-12-02): the editor has no lock, and a file's lock is dropped at its
// load. Held still: a piece (one this disc lacks) and an NPC from a file survive the page's own autosave and a reload,
// with no lock shown. That their LOCK survives is no longer held.
test("a piece and an NPC seeded locked survive a reload through the page's own autosave, unlocked", async ({ page }) => {
  test.setTimeout(240_000);                                         // MP2 opens twice, as the map-based forge specs allow
  const seeded = recordOfLayout({
    forge: 1,
    base: { kind: 'map', archive: 'MP2' },
    pieces: [{ asset: 'MP2:does_not_exist', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 20, 1], locked: true }],
    spawns: [],
    npcs: [{ side: 'seal', type: 0, p: [30, 0, 40], yaw: 0, locked: true }],
  }, 'Locks');
  // Seeded once: a reload must read what the page itself wrote.
  await page.addInitScript((layout) => {
    if (!sessionStorage.getItem('seeded')) { localStorage.setItem('s2u-forge-layout', layout); sessionStorage.setItem('seeded', '1'); }
  }, JSON.stringify(seeded));
  await page.goto('/forge');
  await expect(page.locator('.fx-status-msg')).toHaveText(/layout open|not found on this disc/, { timeout: 60_000 });
  await expect(page.locator('.fx-loading')).toBeHidden();
  const piece = (): ReturnType<Page['locator']> => page.locator(OUTLINER_ROW, { hasText: 'does_not_exist' });
  const npc = (): ReturnType<Page['locator']> => page.locator(OUTLINER_ROW, { hasText: 'NPC ·' });
  await expect(piece()).toBeVisible();
  await expect(npc()).toBeVisible();
  await place(page, 'A', '100', '0', '200', '0');                   // an edit: the page writes the autosave itself
  // R7-A (the Forge batch's first rendered pass, case 10): "changed" can be met by a write before the spawn's (the reload
  // then read a layout without it). Polled until the stored record holds the team-A spawn (its `SpawnRow`,
  // `["A", x, y, z, yaw]`, `@s2u/creator-contracts` layout.ts, as the named-save case's own poll reads it).
  await expect.poll(() => storedList(page, 'autosave'), { timeout: 10_000 }).toContain('["A",');

  await page.reload();
  await expect(page.locator('.fx-status-msg')).toHaveText(/layout open|not found on this disc/, { timeout: 60_000 });
  await expect(page.locator('.fx-loading')).toBeHidden();
  await expect(page.locator('.fx-outliner')).toContainText('Spawn A');
  await expect(piece()).toBeVisible();
  await expect(npc()).toBeVisible();
  await expect(piece()).not.toHaveClass(LOCKED);
  await expect(npc()).not.toHaveClass(LOCKED);
});

// #348's re-review: a share link naming a map this disc lacks used to open a fallback whose autosave replaced the earlier work.
test('a share link to a map this disc lacks opens the earlier layout and keeps it', async ({ page }) => {
  const kept = recordOfLayout({
    forge: 1,
    base: { kind: 'blank', library: 'floor' },
    pieces: [],
    spawns: [{ team: 'A', p: [100, 0, 200], yaw: 0 }],
  }, 'Kept');
  const shared = recordOfLayout({
    forge: 1,
    base: { kind: 'map', archive: 'ZZ9' },
    pieces: [],
    spawns: [{ team: 'A', p: [1, 0, 1], yaw: 0 }],
  }, 'Elsewhere');
  await page.addInitScript((layout) => {
    if (!sessionStorage.getItem('seeded')) { localStorage.setItem('s2u-forge-layout', layout); sessionStorage.setItem('seeded', '1'); }
  }, JSON.stringify(kept));
  const code = await encodeShare(shared);
  await page.goto(`/forge#forge=${code}`);
  await page.locator('.fx-modal').getByRole('button', { name: 'Open the link' }).click();
  await expect(page).not.toHaveURL(/#forge=/);
  await expect(page.locator('.fx-status-msg')).toContainText('earlier layout', { timeout: 60_000 });
  await expect(page.locator('.fx-loading')).toBeHidden();
  expect(await marker(page, 'Spawn A')).toBe('100,0,200,0');
  await page.waitForTimeout(800);                                    // past the autosave's 300 ms
  await page.reload();
  await expect(page.locator('.fx-status-msg')).toHaveText(/layout open/, { timeout: 60_000 });
  expect(await marker(page, 'Spawn A')).toBe('100,0,200,0');
});


/**
 * PAD-1 (FUI.R2; the review's IA-2; a browser adaptation, FG.R2): the Saves card is no pad dead end. A standard-mapping
 * pad stub (as forgeMenuPointer.spec.ts stubs one), its buttons pressed for real animation frames: START > Saves opens
 * the card, Cross on it changes nothing, Circle closes it, START closes it, Esc closes it.
 */
test.describe('the Saves card on a pad', () => {
  const padStub = (page: Page) => page.addInitScript(() => {
    const pad = { id: 'Test pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    (globalThis as unknown as { __forgePad: typeof pad }).__forgePad = pad;
  });
  /** A press held for a few frames, then let go for a few (Circle's tap is read at its release). */
  const press = (page: Page, button: number) => page.evaluate(async (b) => {
    const frames = (n: number) => new Promise<void>((done) => { const step = (k: number): void => { if (k <= 0) done(); else requestAnimationFrame(() => step(k - 1)); }; step(n); });
    const pad = (globalThis as unknown as { __forgePad: { buttons: { pressed: boolean; value: number }[] } }).__forgePad;
    pad.buttons[b]!.pressed = true; pad.buttons[b]!.value = 1;
    await frames(3);
    pad.buttons[b]!.pressed = false; pad.buttons[b]!.value = 0;
    await frames(3);
  }, button);
  const CROSS = 0, CIRCLE = 1, START = 9, UP = 12;
  const saves = (page: Page) => page.locator('.fx-modal .fx-saves');
  const menuRow = (page: Page) => page.locator('.fx-menu li.is-on .fx-menu-label');
  async function openByPad(page: Page): Promise<void> {
    await press(page, START);
    await expect(page.locator('.fx-menu')).toBeVisible();
    for (let n = 0; n < 60 && (await menuRow(page).innerText()) !== 'Saves'; n++) await press(page, UP);
    await expect(menuRow(page)).toHaveText('Saves');
    await press(page, CROSS);
    await expect(saves(page)).toBeVisible();
  }

  test('START > Saves opens it; Cross keeps it; Circle, START and Esc close it', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await padStub(page);
    await ready(page);
    await openSaves(page);                                              // one named save, so Cross has something to spare (T4: File)
    await page.locator('.fx-modal').getByRole('button', { name: 'Save as' }).click();
    await page.locator('.fx-modal form.fx-card input').fill('Yard');
    await page.locator('.fx-modal').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.fx-saves-list')).toContainText('Yard');
    await page.locator('.fx-modal').getByRole('button', { name: 'Close' }).click();
    await expect(saves(page)).toBeHidden();

    await openByPad(page);
    await press(page, CROSS);
    await expect(saves(page)).toBeVisible();
    await expect(page.locator('.fx-saves-list')).toContainText('Yard');
    await press(page, CIRCLE);
    await expect(saves(page)).toBeHidden();
    await expect(page.locator('.fx-menu')).toBeHidden();

    await openByPad(page);
    await press(page, START);
    await expect(saves(page)).toBeHidden();
    await expect(page.locator('.fx-menu')).toBeHidden();

    await openSaves(page);                                              // FC2-4 (EDITOR-MAP T4): File > Saves...
    await expect(saves(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(saves(page)).toBeHidden();
    expect(errors).toEqual([]);
  });

  // FUI-2 (the review's IA-2, IA-13, PAD-2, PAD-4; a browser adaptation, FG.R2): the card stack and the pad's walker.
  const SQUARE = 2, TRIANGLE = 3, DOWN = 13;
  test('FUI-2: the d-pad walks the rows; Square renames over it and Circle comes back; Triangle asks, Cancel first, Cross keeps it', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await padStub(page);
    await ready(page);
    await openSaves(page);                                              // FC2-4 (EDITOR-MAP T4): File > Saves...
    await page.locator('.fx-modal').getByRole('button', { name: 'Save as' }).click();
    await page.locator('.fx-modal form.fx-card input').fill('Yard');
    await page.locator('.fx-modal').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.fx-saves-list')).toContainText('Yard');
    await page.locator('.fx-modal').getByRole('button', { name: 'Close' }).click();

    await openByPad(page);
    await expect(saves(page)).toHaveAttribute('role', 'dialog');
    await expect(saves(page)).toHaveAttribute('aria-modal', 'true');
    await press(page, DOWN);
    const row = page.locator('.fx-saves-list li.is-pad-focused');
    await expect(row).toContainText('Yard');
    await press(page, SQUARE);
    await expect(page.getByRole('dialog', { name: 'Rename this save' })).toBeVisible();
    await expect(saves(page)).toHaveCount(0);                          // covered: out of the host, one card in it
    await press(page, CIRCLE);
    await expect(saves(page)).toBeVisible();
    await expect(row).toContainText('Yard');
    await press(page, TRIANGLE);
    await expect(page.getByRole('dialog', { name: 'Delete this save?' })).toBeVisible();
    await expect(page.locator(':focus')).toHaveText('Cancel');
    await press(page, CROSS);
    await expect(saves(page)).toBeVisible();
    await expect(page.locator('.fx-saves-list')).toContainText('Yard');
    await press(page, CIRCLE);
    await expect(saves(page)).toBeHidden();
    await page.screenshot({ path: test.info().outputPath('forge-saves-pad-walk.png') });
    expect(errors).toEqual([]);
  });

  // OT.R112 (the contributor's New, `../src/forge/page.ts` `chooseNewBase`): the menu's Base row is now New layout, and
  // Cross on it opens New's card on its list of bases -- no act focused, nothing dropped; Circle backs out of it.
  test("FUI-2 (PAD-2): START > New layout, Cross opens New's card on its list; Circle keeps the layout", async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await padStub(page);
    await ready(page);
    await place(page, 'A', '100', '0', '200', '0');
    await press(page, START);
    await expect(page.locator('.fx-menu')).toBeVisible();
    for (let n = 0; n < 60 && (await menuRow(page).innerText()) !== 'New layout'; n++) await press(page, UP);
    await expect(menuRow(page)).toHaveText('New layout');
    await press(page, CROSS);
    const ask = page.getByRole('dialog', { name: 'New layout' });
    await expect(ask).toBeVisible();
    await expect(page.locator(':focus')).toHaveAttribute('aria-label', 'New layout');
    await press(page, CIRCLE);
    await expect(ask).toBeHidden();
    await expect(page.locator('.fx-outliner')).toContainText('Spawn A');
    expect(errors).toEqual([]);
  });
});
