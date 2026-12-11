import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
// `src/hook.ts` is types only; its `declare global` is what makes `window.__viewer` exist inside `page.evaluate`.
import type {} from '../src/hook';
import { TEST_ROOM } from './urls';
import { holdReleased } from './loadHold';

/**
 * QSP-4 (plan `docs/plans/2026-12-05-quick-slots-preset.md`; QUICK_SLOTS_PRESET_ADAPTATION, a browser adaptation on the
 * owner's word, QSP.R1): the quick slots set before the round and while dead, in a real page -- the test room's offline
 * match on Frostfire (MP2), the SEAL's side. The cases are the plan's VC-1, VC-4 and VC-5:
 *  - VC-5 / VC-4: a pair stored for the map and side (`../src/quickSlotsStore` QUICK_SLOTS_KEY, JSON
 *    `{ "<MAP stem>.<side>": { l1, l2 } }`, the stem `../src/matchArmory` `world()` cuts) is the body's from its first
 *    spawn with the ARMORY never opened (`&noarmory`), kept through a respawn, and an R2-menu change made alive stands
 *    through the next respawn (QSP.R3: the stored pair returns only at a new body).
 *  - no pair stored: the constructor's 0 / 1 (`FUN_00598280`), today's behaviour.
 *  - the ARMORY (QSP.R3 as amended, QSP.R7): L1 / L2 (Page Up / Page Down) on an item row store the pair at once; Circle
 *    (R, the type's defaults) clears it; the first spawn after the ARMORY takes the stored pair.
 *  - WEAPON EXCHANGE (VC-1, QSP-3): dead, L1 (Page Up) on a highlighted row sets the live pair -- refused on the slot L2
 *    holds (QSP.R4), taken on another -- and never writes the store.
 *  - a reload (VC-5; the review's F3): offline the reload is a new page and a new room, so its first spawn is a new body,
 *    the next spawn after the reload; the stored pair is asserted there, never for a resumed life (none exists offline).
 * Written blind under R589 (nothing run on the hub); the box runs it. The keys are the development build's
 * (`INVENTORY_MENU_KEYS_READING`, `ARMORY_MENU_KEYS_READING`, `WEAPON_SELECT_MENU_KEYS_READING`).
 */

const FIXTURES = join(fileURLToPath(new URL('../../..', import.meta.url)), 'test-fixtures');
const HAVE = ['MP2.ZDB', 'UIZANIM.ZAR', 'UI/READERC.ZAR', 'LOCALE/STATES/UIMNLOC.ZAR', 'ZWEAPON.ZAR'].every((p) => existsSync(join(FIXTURES, 'RUN', p)));

/** `../src/quickSlotsStore` QUICK_SLOTS_KEY, written out: a spec imports no page module that reaches the page's store. */
const QUICK_SLOTS_KEY = 's2u.viewer.quickSlots';
/** Frostfire's stem (`RUN/MP2.ZDB` -> `MP2`) and the offline test room's side: the entry's name in the store. */
const ENTRY = 'MP2.seal';

type Pair = { l1: number; l2: number };

/** The page's own store before it loads: written once (a reload keeps what the page left there). */
async function seed(page: Page, pair: Pair): Promise<void> {
  await page.addInitScript(([key, value]) => {
    try { if (localStorage.getItem(key) === null) localStorage.setItem(key, value); } catch { /* no store: nothing seeded */ }
  }, [QUICK_SLOTS_KEY, JSON.stringify({ [ENTRY]: pair })] as const);
}

/** The store's raw value (null: never written). */
const stored = (page: Page): Promise<string | null> => page.evaluate((key) => localStorage.getItem(key), QUICK_SLOTS_KEY);
/** The store's entry for MP2's SEALs (undefined: none). */
const storedEntry = async (page: Page): Promise<unknown> => {
  const raw = await stored(page);
  return raw === null ? undefined : (JSON.parse(raw) as Record<string, unknown>)[ENTRY];
};

const inventory = (page: Page) => page.evaluate(() => window.__viewer.inventory());
const binds = async (page: Page): Promise<Pair> => (await inventory(page)).binds;
const menu = (page: Page) => page.evaluate(() => window.__viewer.weaponSelect());
const armory = async (page: Page) => {
  await page.waitForFunction(() => '__viewer' in window);           // main.ts has run (a dynamic import since OT.R12)
  return page.evaluate(() => window.__viewer.armory());
};

/**
 * The SEAL spawned in the page's room: the room open, the feet placed, the hold let go, alive, and the HUD drawn -- the
 * walker's kit is drawn only once the room's spawn of the page is heard (`../src/reticle` `pageSpawned`), the same
 * `respawned` dep that offers the stored pair (`InventoryMenu.firstSpawn`, main.ts).
 */
async function spawned(page: Page): Promise<void> {
  await expect.poll(async () => page.evaluate(() => window.__viewer.net?.()?.state ?? null), { timeout: 60_000 }).toBe('open');
  await expect.poll(async () => page.evaluate(() => window.__viewer.feet()), { timeout: 60_000 }).not.toBeNull();
  await holdReleased(page);                                           // the loading screen's hold (`./loadHold`)
  await expect.poll(async () => (await menu(page)).gate.alive, { timeout: 60_000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__viewer.hud().visible), { timeout: 60_000 }).toBe(true);
}

/**
 * The test room's offline match without the ARMORY (`&noarmory`), with weaponExchange.spec's developer kit (the M4A1
 * SD, the Mark 23, the M67, the HE, no 2X): a grenade to die by, and two equipment slots (2, 3) a pair can name.
 */
async function openNoArmory(page: Page): Promise<void> {
  await page.goto(`${TEST_ROOM}?map=MP2&mode=play&devmode&noarmory&kit=62,15,121,126,255`);
  await expect(page.locator('#status')).toContainText('FROSTFIRE (MP2)', { timeout: 60_000 });
  await spawned(page);
}

/** Dead by a grenade at the feet, as weaponExchange.spec kills the SEAL; again if the first only hurt. */
async function die(page: Page): Promise<void> {
  for (let i = 0; i < 4 && (await page.evaluate(() => window.__viewer.hud().model.health)) > 0; i++) {
    await page.evaluate(() => window.__viewer.throwGrenade(0.134, true));   // weaponExchange.spec's weakest lob (LATER 1302)
    await expect.poll(async () => (await menu(page)).gate.alive, { timeout: 8_000 }).toBe(false).catch(() => undefined);
  }
  await expect.poll(async () => (await menu(page)).gate, { timeout: 10_000 }).toMatchObject({ inMatch: true, alive: false, cameraOnSelf: true });
}

/** Dead, then alive again: the lone SEAL's death ends the round, and the next round spawns it (weaponExchange.spec). */
async function respawn(page: Page): Promise<void> {
  await expect.poll(async () => (await menu(page)).gate.alive, { timeout: 150_000, intervals: [1000] }).toBe(true);
}

/**
 * The R2 inventory open and reading (state 3: its idle count running), as equipment.spec's `ready` -- with the keys: `I`
 * opens it alive (WEAPON EXCHANGE's gate refuses `I` while alive), pressed only while it reads closed (open, `I` is R2,
 * a take). It shuts itself after 5 s with no step (`INVENTORY_IDLE_CLOSE`), so a slow poll may open it again.
 */
async function r2Ready(page: Page): Promise<void> {
  await expect.poll(async () => {
    const i = await inventory(page);
    if (!i.open) await page.keyboard.press('KeyI');
    return i.open && i.idle > 0;
  }, { timeout: 30_000 }).toBe(true);
}

/** `slot` highlighted in the R2 inventory: Up steps it (a press in a step's scroll is lost, so each waits for state 3). */
async function r2Highlight(page: Page, slot: number): Promise<void> {
  await r2Ready(page);
  for (let n = 0; n < 8 && (await inventory(page)).slot !== slot; n++) { await page.keyboard.press('ArrowUp'); await r2Ready(page); }
  expect((await inventory(page)).slot).toBe(slot);
}

/** The R2 inventory shut with Triangle (Backspace), no take. */
async function r2Close(page: Page): Promise<void> {
  await expect.poll(async () => {
    const i = await inventory(page);
    if (i.open) await page.keyboard.press('Backspace');
    return i.open;
  }, { timeout: 10_000 }).toBe(false);
}

/** An ARMORY key once the screen takes input (armory.spec's `key`). */
async function armoryKey(page: Page, code: string): Promise<void> {
  await expect.poll(async () => (await armory(page)).taking, { timeout: 10_000 }).toBe(true);
  await page.keyboard.press(code);
}

/** An ARMORY item row by Up / Down (rows 1-5 are the kit's slots 0-4). */
async function armoryRow(page: Page, row: number): Promise<void> {
  for (let n = 0; n < 8 && (await armory(page)).row !== row; n++) {
    const now = (await armory(page)).row;
    if (now === null) throw Error('Quick slots: ARMORY row unavailable');
    await armoryKey(page, now > row ? 'ArrowUp' : 'ArrowDown');
  }
  expect((await armory(page)).row).toBe(row);
}

/** A WEAPON EXCHANGE list row by W / S (the list skips a locked row). */
async function exchangeRow(page: Page, slot: number): Promise<void> {
  for (let n = 0; n < 8 && (await menu(page)).slot !== slot; n++) {
    await page.keyboard.press((await menu(page)).slot < slot ? 'KeyS' : 'KeyW');
  }
  expect((await menu(page)).slot).toBe(slot);
}

test("VC-5 / VC-4: a stored pair is the first spawn's without the ARMORY, kept through a respawn; an R2 choice stands through the next", async ({ page }) => {
  test.skip(!HAVE, 'needs the fixtures (npm run extract-maps)');
  test.setTimeout(480_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await seed(page, { l1: 2, l2: 3 });
  await openNoArmory(page);
  expect(await page.evaluate(() => window.__viewer.armory().open)).toBe(false);
  await expect.poll(() => binds(page), { timeout: 10_000 }).toEqual({ l1: 2, l2: 3 });

  // A respawn re-makes the body around the same controller (research 212 §12): the pair stands.
  await die(page);
  expect(await binds(page)).toEqual({ l1: 2, l2: 3 });
  await respawn(page);
  expect(await binds(page)).toEqual({ l1: 2, l2: 3 });

  // Alive, the R2 menu's L2 (Page Down) on the secondary: a live choice for this body (QSP.R3), the store untouched.
  const before = await stored(page);
  await r2Highlight(page, 1);
  await page.keyboard.press('PageDown');
  await expect.poll(() => binds(page), { timeout: 5_000 }).toEqual({ l1: 2, l2: 1 });
  await r2Close(page);
  expect(await stored(page)).toBe(before);

  // Through the next death and respawn the R2 choice stands; the stored pair waits for a new body.
  await die(page);
  await respawn(page);
  expect(await binds(page)).toEqual({ l1: 2, l2: 1 });
  expect(await storedEntry(page)).toEqual({ l1: 2, l2: 3 });

  expect(problems).toEqual([]);
});

/** A standard pad's button pressed and let go (equipment.spec's `equipmentPress`): buttons only, no game state written. */
async function padPress(page: Page, button: number): Promise<void> {
  for (const down of [true, false]) {
    await page.evaluate(async ([button, down]) => {
      const pad = navigator.getGamepads()[0];
      if (!pad) throw Error('Quick slots: simulated controller unavailable');
      Object.assign(pad.buttons[button]!, { pressed: down, value: down ? 1 : 0, touched: down });
      await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    }, [button, down] as const);
    await page.waitForTimeout(80);
  }
}

test("QSP-4 H1: alive with the R2 menu shut, the pad's L1 puts the stored pair's L1 slot in the hand", async ({ page }) => {
  test.skip(!HAVE, 'needs the fixtures (npm run extract-maps)');
  test.setTimeout(240_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  // The pair is not only stored on the body, it works (the controller's R851). The keys cannot say so: closed, the R2
  // menu reads only `I` (`InventoryMenu.key`), so the shoulder is the pad's (button 4, the standard mapping's L1), on
  // equipment.spec's simulated controller.
  await page.addInitScript(() => {
    const pad = { id: 'Quick slots acceptance controller', index: 0, connected: true, mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })) };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad, null, null, null] });
  });
  await seed(page, { l1: 2, l2: 3 });
  await openNoArmory(page);
  await expect.poll(() => binds(page), { timeout: 10_000 }).toEqual({ l1: 2, l2: 3 });
  expect((await inventory(page)).current).not.toBe(2);
  // Pressed only while the menu reads shut and the hand reads off that slot (a press while a take is under way can be
  // refused by the kit's change gate, as equipment.spec notes).
  await expect.poll(async () => {
    const i = await inventory(page);
    if (!i.open && i.current !== 2) await padPress(page, 4);
    return (await inventory(page)).current;
  }, { timeout: 30_000 }).toBe(2);
  expect(await binds(page)).toEqual({ l1: 2, l2: 3 });
  expect(problems).toEqual([]);
});

test("no pair stored: the first spawn's quick slots are the constructor's 0 / 1", async ({ page }) => {
  test.skip(!HAVE, 'needs the fixtures (npm run extract-maps)');
  test.setTimeout(240_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await openNoArmory(page);
  expect(await storedEntry(page)).toBeUndefined();
  expect(await binds(page)).toEqual({ l1: 0, l2: 1 });
  await page.waitForTimeout(1000);                                    // nothing later replaces them
  expect(await binds(page)).toEqual({ l1: 0, l2: 1 });
  expect(problems).toEqual([]);
});

test("the ARMORY: Page Down stores a row's slot on L2 at once, Circle clears it, and the first spawn takes the pair stored on leaving", async ({ page }) => {
  test.skip(!HAVE, 'needs the fixtures (npm run extract-maps)');
  test.setTimeout(240_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  // armory.spec's `openOffline`: the ARMORY opens before the room.
  await page.goto(`${TEST_ROOM}?map=MP2&mode=play&devmode`);
  await expect(page.locator('#status')).toContainText('FROSTFIRE (MP2)', { timeout: 60_000 });
  await expect.poll(async () => (await armory(page)).open, { timeout: 60_000 }).toBe(true);
  await holdReleased(page);
  expect(await storedEntry(page)).toBeUndefined();

  await armoryKey(page, 'Enter');                                     // SEAL 1 committed: the Primary row
  await expect.poll(async () => (await armory(page)).screen).toBe('row');
  await armoryRow(page, 3);                                           // Equipment 1: the kit's slot 2
  await armoryKey(page, 'PageDown');                                  // L2: stored at once (QSP.R3 as amended)
  await expect.poll(() => storedEntry(page), { timeout: 5_000 }).toEqual({ l1: 0, l2: 2 });

  await armoryKey(page, 'KeyR');                                      // Circle: the type's defaults, the pair cleared
  await expect.poll(() => storedEntry(page), { timeout: 5_000 }).toBeUndefined();
  await expect.poll(async () => (await armory(page)).screen).toBe('row');

  await armoryRow(page, 4);                                           // Equipment 2: the kit's slot 3
  await armoryKey(page, 'PageUp');                                    // L1 over the default pair (L2 on slot 1)
  await expect.poll(() => storedEntry(page), { timeout: 5_000 }).toEqual({ l1: 3, l2: 1 });

  // Leave with the pair stored: DONE (Up past the Primary row), Cross.
  for (let n = 0; n < 8 && (await armory(page)).screen !== 'done'; n++) await armoryKey(page, 'ArrowUp');
  expect((await armory(page)).screen).toBe('done');
  await armoryKey(page, 'Enter');
  await expect.poll(async () => (await armory(page)).open).toBe(false);
  await spawned(page);
  await expect.poll(() => binds(page), { timeout: 10_000 }).toEqual({ l1: 3, l2: 1 });
  expect(problems).toEqual([]);
});

test("VC-1: dead, WEAPON EXCHANGE's Page Up is refused on L2's slot and sets L1 live on another row; the store unchanged", async ({ page }) => {
  test.skip(!HAVE, 'needs the fixtures (npm run extract-maps)');
  test.setTimeout(240_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await seed(page, { l1: 0, l2: 2 });                                 // QUICK 2 on equipment slot 2 (the M67)
  await openNoArmory(page);
  await expect.poll(() => binds(page), { timeout: 10_000 }).toEqual({ l1: 0, l2: 2 });
  const before = await stored(page);

  await die(page);
  await page.keyboard.press('KeyI');                                  // the dead's `I`: WEAPON EXCHANGE
  await expect.poll(async () => (await menu(page)).screen).toBe('list');

  await exchangeRow(page, 2);                                         // the row L2 holds
  await page.keyboard.press('PageUp');                                // L1 there: refused, silent (QSP.R4)
  expect(await binds(page)).toEqual({ l1: 0, l2: 2 });
  expect((await menu(page)).screen).toBe('list');                     // the menu does nothing else (VC-9)

  await exchangeRow(page, 3);                                         // another row: the HE's
  await page.keyboard.press('PageUp');
  await expect.poll(() => binds(page), { timeout: 5_000 }).toEqual({ l1: 3, l2: 2 });
  expect((await menu(page)).screen).toBe('list');
  expect(await stored(page)).toBe(before);                            // live, never stored (QSP.R3)
  expect(problems).toEqual([]);
});

test("VC-5 (F3): after a reload the stored pair is the next spawn's, not the R2 choice made before it", async ({ page }) => {
  test.skip(!HAVE, 'needs the fixtures (npm run extract-maps)');
  test.setTimeout(300_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await seed(page, { l1: 2, l2: 3 });
  await openNoArmory(page);
  await expect.poll(() => binds(page), { timeout: 10_000 }).toEqual({ l1: 2, l2: 3 });
  await r2Highlight(page, 1);
  await page.keyboard.press('PageDown');                              // live only: the store keeps 2 / 3
  await expect.poll(() => binds(page), { timeout: 5_000 }).toEqual({ l1: 2, l2: 1 });
  await r2Close(page);

  // Offline the reload is a new page and a new room (`../src/net/loopback`): no life resumes, and its first spawn is
  // the next spawn after the reload -- a new body, where the stored pair is applied. (A seat that comes back ALIVE on
  // a server keeps its resumed life's pair, F3; that case is online and not this one.)
  await page.reload();
  await expect(page.locator('#status')).toContainText('FROSTFIRE (MP2)', { timeout: 60_000 });
  await spawned(page);
  expect(await storedEntry(page)).toEqual({ l1: 2, l2: 3 });
  await expect.poll(() => binds(page), { timeout: 10_000 }).toEqual({ l1: 2, l2: 3 });
  expect(problems).toEqual([]);
});
