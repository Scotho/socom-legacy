import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { noInput, type Input } from '../src/gamepad';
import { DEFAULT_BINDS, InventoryMenu, QUICK_SLOT_MAX, QUICK_SLOTS_PRESET_ADAPTATION, quickPair } from '../src/inventoryMenu';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import { offeredQuickSlots, QUICK_SLOTS_KEY, readQuickSlots, writeQuickSlots } from '../src/quickSlotsStore';

/**
 * QSP-1 (plan `docs/plans/2026-12-05-quick-slots-preset.md`; QSP.R1, a browser adaptation on the owner's word,
 * 2026-12-05): the two quick slots a player stores are the new body's, in place of the constructor's 0 / 1
 * (`FUN_00598280` D:L454785-454786), from the seat's first spawn; a respawn keeps whatever stands (research 212 §12).
 * The cases are the plan's validation cases VC-3, VC-4, VC-5 and VC-7. Fakes only.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const source = (path: string): string => readFileSync(resolve(HERE, '../src', path), 'utf8');

function menu(): InventoryMenu {
  return new InventoryMenu({
    kit: () => ({ count: 5, current: 0, takeable: () => true }), alive: () => true, canChange: () => true,
    take: () => true, icon: () => null, info: () => null, clock: () => 0,
  });
}

function memoryStore(): { get(key: string): string | null; set(key: string, value: string): void; raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return { get: (k) => raw.get(k) ?? null, set: (k, v) => { raw.set(k, v); }, raw };
}

describe("QSP-1: the adaptation's switch and the pair's check", () => {
  it("the switch is on, and the last slot a quick slot may hold is equipment 3 (slot 4)", () => {
    expect(QUICK_SLOTS_PRESET_ADAPTATION).toBe(true);
    expect(QUICK_SLOT_MAX).toBe(4);
  });
  it("a pair is two different slots 0-4", () => {
    expect(quickPair({ l1: 2, l2: 3 })).toEqual({ l1: 2, l2: 3 });
    expect(quickPair({ l1: 0, l2: 4 })).toEqual({ l1: 0, l2: 4 });
  });
  it("VC-3: one slot on both shoulders is no pair", () => {
    expect(quickPair({ l1: 2, l2: 2 })).toBeNull();
  });
  it("VC-7: the Detonator (slot 5) and anything past it is no pair", () => {
    expect(quickPair({ l1: 5, l2: 1 })).toBeNull();
    expect(quickPair({ l1: 0, l2: 9 })).toBeNull();
  });
  it("a broken record is no pair", () => {
    for (const bad of [null, undefined, 3, 'x', {}, { l1: 1 }, { l1: -1, l2: 0 }, { l1: 1.5, l2: 0 }, { l1: '1', l2: 0 }]) {
      expect(quickPair(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("QSP-1 / VC-4: which pair a body takes (QSP.R3)", () => {
  it("a new body starts on the constructor's 0 / 1 until its first spawn", () => {
    const m = menu();
    expect(m.binds()).toEqual(DEFAULT_BINDS);
  });
  it("the first spawn takes the stored pair", () => {
    const m = menu();
    m.firstSpawn({ l1: 2, l2: 3 });
    expect(m.binds()).toEqual({ l1: 2, l2: 3 });
  });
  it("no stored pair, or a broken one, leaves 0 / 1", () => {
    const a = menu(); a.firstSpawn(null); expect(a.binds()).toEqual(DEFAULT_BINDS);
    const b = menu(); b.firstSpawn({ l1: 3, l2: 3 }); expect(b.binds()).toEqual(DEFAULT_BINDS);
  });
  it("a respawn keeps what stands: a second firstSpawn on the same body changes nothing", () => {
    const m = menu();
    m.firstSpawn({ l1: 2, l2: 3 });
    m.respawned();
    m.firstSpawn({ l1: 4, l2: 0 });
    expect(m.binds()).toEqual({ l1: 2, l2: 3 });
  });
  it("a change in the round lasts until the next new body, where the stored pair returns", () => {
    const m = menu();
    m.firstSpawn({ l1: 2, l2: 3 });
    expect(m.assign('l2', 4)).toBe(true);
    m.respawned(); m.firstSpawn({ l1: 2, l2: 3 });
    expect(m.binds()).toEqual({ l1: 2, l2: 4 });
    m.spawned();                                   // the next map's body (`FUN_00598280` again)
    expect(m.binds()).toEqual(DEFAULT_BINDS);
    m.firstSpawn({ l1: 2, l2: 3 });
    expect(m.binds()).toEqual({ l1: 2, l2: 3 });
  });
  it("a live choice made before the first spawn (the ARMORY's) wins over the stored pair", () => {
    const m = menu();
    expect(m.assign('l1', 3)).toBe(true);
    m.firstSpawn({ l1: 2, l2: 4 });
    expect(m.binds()).toEqual({ l1: 3, l2: 1 });
  });
});

describe("QSP-1: assign, the ARMORY's and WEAPON EXCHANGE's way in (QSP.R4)", () => {
  it("VC-3: L1 on L2's slot is refused, never swapped (FUN_0021bda0 D:L72629-72660), and the converse", () => {
    const m = menu();
    expect(m.assign('l1', 1)).toBe(false);
    expect(m.assign('l2', 0)).toBe(false);
    expect(m.binds()).toEqual(DEFAULT_BINDS);
  });
  it("VC-7: the Detonator's slot and anything not a slot 0-4 is refused", () => {
    const m = menu();
    for (const slot of [5, 6, -1, 2.5, Number.NaN]) expect(m.assign('l2', slot), String(slot)).toBe(false);
    expect(m.binds()).toEqual(DEFAULT_BINDS);
  });
  it("a shoulder set again on the slot it holds is a pass that changes nothing", () => {
    const m = menu();
    expect(m.assign('l1', 0)).toBe(true);
    expect(m.binds()).toEqual(DEFAULT_BINDS);
  });
});

describe("QSP-1: with the switch off the port is the original's", () => {
  it("the first spawn keeps 0 / 1 and assign refuses", () => {
    const m = menu();
    m.firstSpawn({ l1: 2, l2: 3 }, false);
    expect(m.binds()).toEqual(DEFAULT_BINDS);
    expect(m.assign('l2', 3, false)).toBe(false);
    expect(m.binds()).toEqual(DEFAULT_BINDS);
  });
});

describe("QSP-1 / VC-5: the stored pair, by map and side, whatever way the seat was taken (QSP.R7 as amended)", () => {
  it("its key is the page's own, registered with the page's settings", () => {
    expect(QUICK_SLOTS_KEY).toBe('s2u.viewer.quickSlots');
    expect(PAGE_SETTING_KEYS).toContain(QUICK_SLOTS_KEY);
  });
  it("a pair written for a map and side is read back for that map and side only", () => {
    const store = memoryStore();
    writeQuickSlots(store, 'MP2', 'seal', { l1: 2, l2: 3 });
    writeQuickSlots(store, 'MP2', 'terrorist', { l1: 4, l2: 0 });
    expect(readQuickSlots(store, { map: 'MP2', side: 'seal' })).toEqual({ l1: 2, l2: 3 });
    expect(readQuickSlots(store, { map: 'mp2', side: 'terrorist' })).toEqual({ l1: 4, l2: 0 });
    expect(readQuickSlots(store, { map: 'MP4', side: 'seal' })).toBeNull();
    expect(JSON.parse(store.raw.get(QUICK_SLOTS_KEY)!)).toEqual({ 'MP2.seal': { l1: 2, l2: 3 }, 'MP2.terrorist': { l1: 4, l2: 0 } });
  });
  it("nothing to read from (no map yet, no store, a broken value) is no pair", () => {
    const store = memoryStore();
    expect(readQuickSlots(store, null)).toBeNull();
    expect(readQuickSlots(null, { map: 'MP2', side: 'seal' })).toBeNull();
    store.set(QUICK_SLOTS_KEY, '{not json');
    expect(readQuickSlots(store, { map: 'MP2', side: 'seal' })).toBeNull();
    store.set(QUICK_SLOTS_KEY, JSON.stringify({ 'MP2.seal': { l1: 1, l2: 1 } }));
    expect(readQuickSlots(store, { map: 'MP2', side: 'seal' })).toBeNull();
  });
  it("writing a broken pair or none removes that map and side's entry", () => {
    const store = memoryStore();
    writeQuickSlots(store, 'MP2', 'seal', { l1: 2, l2: 3 });
    writeQuickSlots(store, 'MP2', 'seal', null);
    expect(readQuickSlots(store, { map: 'MP2', side: 'seal' })).toBeNull();
  });
});

describe("QSP-1: both pages hand the stored pair to the body at the seat's first spawn", () => {
  it("the test room's page (main.ts) and the match page (matchMount.ts) call firstSpawn in their respawned dep", () => {
    expect(source('main.ts')).toMatch(/respawned: \(\) => \{ ownSpawned = true; grenade\.refill\(\); inventory\.firstSpawn\(readQuickSlots\(pageQuickStore, armoryPart\.world\(\)\)\); \}/);
    expect(source('matchMount.ts')).toMatch(/respawned: \(\) => \{ spawned = true; throws\.grenade\.refill\(\); throws\.inventory\.firstSpawn\(readQuickSlots\(pageQuickStore, armoryPart\.world\(\)\)\); \}/);
  });
});

describe("QSP-1 review R817: F2, the R2 menu's own L1 / L2 also counts as a live choice for this body", () => {
  it("a seat resumed alive (no first spawn yet) that sets L1 in the R2 menu keeps it at its next spawn", () => {
    const m = menu();
    let before: Input = noInput();
    const frame = (input: Input): void => { m.frame(before, input, 1 / 60); before = input; };
    const press = (lane: keyof Input): void => {
      frame({ ...noInput(), [lane]: true } as Input);
      for (let i = 0; i < 20; i++) frame(noInput());
    };
    press('inventory');                            // R2 opens it on the slot in the hand (0)
    expect(m.isOpen()).toBe(true);
    press('zoom'); press('zoom');                  // d-pad Up twice: slot 2
    press('swap1');                                // L1 puts slot 2 on L1 (L2 holds 1)
    expect(m.binds()).toEqual({ l1: 2, l2: 1 });
    m.firstSpawn({ l1: 3, l2: 4 });               // the next spawn: the stored pair must not replace the choice
    expect(m.binds()).toEqual({ l1: 2, l2: 1 });
  });
});

describe("QSP-1 review R817: F1, the store reaches the browser only through pageStore.ts", () => {
  it("quickSlotsStore.ts names no browser storage and takes the page's settings", () => {
    const code = source('quickSlotsStore.ts').split('\n').map((l) => l.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/`[^`]*`/g, '')).join('\n');
    expect(code).not.toMatch(/\b(localStorage|sessionStorage|indexedDB)\b/);
    expect(code).toMatch(/pageSettings/);
  });
});

describe("R832 (QSP-3 F1): the stored pair offered before the first spawn (a late joiner's WEAPON EXCHANGE)", () => {
  it("offer applies a stored pair once; a second offer and the first spawn keep it", () => {
    const m = menu();
    m.offer(() => ({ l1: 2, l2: 4 }));
    expect(m.binds()).toEqual({ l1: 2, l2: 4 });
    m.offer(() => ({ l1: 3, l2: 1 }));
    m.firstSpawn({ l1: 3, l2: 1 });
    expect(m.binds()).toEqual({ l1: 2, l2: 4 });
  });
  it("a press after the offer (assign) stands at the first spawn", () => {
    const m = menu();
    m.offer(() => ({ l1: 2, l2: 4 }));
    expect(m.assign('l2', 3)).toBe(true);
    m.firstSpawn({ l1: 2, l2: 4 });
    expect(m.binds()).toEqual({ l1: 2, l2: 3 });
  });
  it("nothing to offer (no world yet, nothing stored) spends nothing: the first spawn still takes the stored pair", () => {
    const m = menu();
    m.offer(() => null);
    expect(m.binds()).toEqual(DEFAULT_BINDS);
    m.firstSpawn({ l1: 2, l2: 4 });
    expect(m.binds()).toEqual({ l1: 2, l2: 4 });
  });
  it("the switch off, the offer does nothing; after the first spawn it is spent", () => {
    const off = menu();
    off.offer(() => ({ l1: 2, l2: 4 }), false);
    expect(off.binds()).toEqual(DEFAULT_BINDS);
    const m = menu();
    m.firstSpawn(null);
    m.offer(() => ({ l1: 2, l2: 4 }));
    expect(m.binds()).toEqual(DEFAULT_BINDS);
  });
  it("hasSpawned: false until the first spawn (an offer is not one), false again for a new body", () => {
    const m = menu();
    expect(m.hasSpawned()).toBe(false);
    m.offer(() => ({ l1: 2, l2: 4 }));
    expect(m.hasSpawned()).toBe(false);
    m.firstSpawn(null);
    expect(m.hasSpawned()).toBe(true);
    m.spawned();
    expect(m.hasSpawned()).toBe(false);
  });
  it("offeredQuickSlots reads the store only for a known world, and hands the menu back", () => {
    const store = memoryStore();
    writeQuickSlots(store, 'MP2', 'seal', { l1: 2, l2: 4 });
    const m = menu();
    expect(offeredQuickSlots(m, () => null, store)).toBe(m);
    expect(m.binds()).toEqual(DEFAULT_BINDS);
    expect(offeredQuickSlots(m, () => ({ map: 'MP2', side: 'seal' }), store)).toBe(m);
    expect(m.binds()).toEqual({ l1: 2, l2: 4 });
  });
  it("both pages hand WEAPON EXCHANGE the offered quick slots, and the test room's ARMORY too (R832, QSP-2 F1)", () => {
    const main = source('main.ts');
    expect(main.match(/quick: \(\) => offeredQuickSlots\(inventory, \(\) => armoryPart\.world\(\)\)/g)?.length).toBe(2);
    expect(source('matchMount.ts')).toMatch(/quick: \(\) => offeredQuickSlots\(throws\.inventory, \(\) => armoryPart\.world\(\)\)/);
  });
});
