import type { Side } from '@s2u/scene';
import { quickPair, type Binds, type InventoryMenu } from './inventoryMenu';
import type { TipStore } from './mobileTip';
import { pageSettings } from './pageStore';

/**
 * QUICK_SLOTS_PRESET_ADAPTATION's store (QSP.R7 as amended 2026-12-05, plan
 * `docs/plans/2026-12-05-quick-slots-preset.md`): the pair a player stores, per map and side, in one browser key of its
 * own -- JSON `{ "<MAP stem>.<side>": { l1, l2 } }`, as `s2u.viewer.mapBrightness` keeps its per-map values. It is not
 * the ARMORY's record: online the game lobby's ARMORY keeps the account's records on the service (SVC-24), and a field
 * there would be a service store step, the owner's to name. So the pair is this browser's and does not follow the
 * player to another. Read at the seat's first spawn on both pages (`InventoryMenu.firstSpawn`), whatever way the seat
 * was taken (VC-5).
 */
export const QUICK_SLOTS_KEY = 's2u.viewer.quickSlots';

/**
 * The page's store for it: the page's settings (`./pageStore` `pageSettings`, the one way the page reaches the browser's
 * storage; review R817 F1), as `./mapBrightness` keeps its key.
 */
export const pageQuickStore: TipStore = pageSettings;

type Stored = Record<string, unknown>;

const entryKey = (map: string, side: Side): string => `${map.toUpperCase()}.${side}`;

function readAll(store: TipStore): Stored {
  try {
    const v: unknown = JSON.parse(store.get(QUICK_SLOTS_KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Stored) : {};
  } catch { return {}; }
}

/** The stored pair for a map (its stem, as the ARMORY's world names it) and side; null for none, no store or no map yet. */
export function readQuickSlots(store: TipStore | null | undefined, world: { map: string; side: Side } | null | undefined): Binds | null {
  if (!store || !world) return null;
  return quickPair(readAll(store)[entryKey(world.map, world.side)]);
}

/** Stores a pair for a map and side; a broken pair or none removes the entry. */
export function writeQuickSlots(store: TipStore, map: string, side: Side, pair: Binds | null): void {
  const all = readAll(store);
  const key = entryKey(map, side);
  const ok = quickPair(pair);
  if (ok) all[key] = ok; else delete all[key];
  store.set(QUICK_SLOTS_KEY, JSON.stringify(all));
}

/**
 * R832 (QSP-3 F1; QSP-2 F1): the player's quick slots as a page hands them to WEAPON EXCHANGE and to the test room's
 * ARMORY: the menu, offered the stored pair for the world now (`InventoryMenu.offer`) if its body has not been offered
 * one yet -- so a late joiner's exchange, read before his first spawn, shows and edits his stored pair. No world yet
 * (`world()` null) reads nothing and leaves the offer standing.
 */
export function offeredQuickSlots(
  menu: InventoryMenu, world: () => { map: string; side: Side } | null | undefined, store: TipStore = pageQuickStore,
): InventoryMenu {
  menu.offer(() => readQuickSlots(store, world()));
  return menu;
}
