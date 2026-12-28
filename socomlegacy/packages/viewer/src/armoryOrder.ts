import { EMPTY_ITEM, FULL_SLOT, ITEM, VALVE_OF_ITEM, type Side } from '@s2u/scene';

/**
 * The ARMORY's UI indices and scroll orders (research 95 §3.3-§3.4), moved out of `./armoryState` unchanged so the
 * room's bans (`./roomBans`) step the same order without importing the screen's state; `./armoryState` re-exports them.
 */

/**
 * `FUN_003d3230` (L325704-325934): an item id to its ARMORY UI index (the `primsel`/`secsel`/`equipNsel` valves,
 * `UiWeapon`; `UpdateSelItemValves` `FUN_00282140` L128400 writes them through it). 255 (empty) is UI 0, 254
 * (`FULL_SLOT`) UI 255, 185 (LAW HEAT) UI 254; an id it does not list is 0xfe.
 */
export const UI_OF_ITEM: ReadonlyMap<number, number> = new Map([
  [EMPTY_ITEM, 0], [FULL_SLOT, 255], [ITEM.LAW_HEAT, 254], [141, 252], [128, 58], [183, 57], [182, 56], [181, 55],
  [186, 40], [127, 53], [195, 52], [146, 51], [145, 50], [158, 38], [176, 48], [178, 47], [179, 46], [175, 45],
  [173, 44], [171, 43], [151, 42], [153, 41], [152, 54], [123, 39], [122, 49], [126, 37], [121, 36], [194, 35],
  [13, 85], [12, 84], [11, 83], [7, 82], [8, 78], [4, 80], [14, 79], [5, 81], [6, 77], [16, 76], [15, 75],
  [67, 65], [104, 34], [63, 33], [38, 32], [66, 31], [64, 30], [65, 29], [68, 28], [84, 27], [81, 26], [83, 25],
  [52, 24], [34, 23], [142, 22], [143, 21], [62, 20], [61, 19], [54, 18], [103, 17], [101, 15], [105, 14], [106, 13],
  [92, 12], [91, 11], [102, 10], [37, 9], [57, 8], [60, 7], [59, 5], [58, 4], [31, 3], [33, 2], [51, 1],
]);
/** The inverse: a UI index to its item id (UI 0 empty, 255 `FULL_SLOT`, 254 LAW HEAT). */
export const ITEM_OF_UI: ReadonlyMap<number, number> = new Map([...UI_OF_ITEM].map(([id, ui]) => [ui, id]));

/** An item's UI index (0xfe for one `FUN_003d3230` does not list). */
export function uiOf(id: number): number { return UI_OF_ITEM.get(id) ?? 0xfe; }

/**
 * The scroll orders (research 95 §3.4, `ShowAndSpin` `ScrollRight`; `ScrollLeft` the exact inverse): the primaries
 * 1..5, 7..15, 17..34, 65 (6 and 16 do not exist); the secondaries 75..85; the equipment 35..57 then 0 (empty).
 */
export const SCROLL = {
  primary: [1, 2, 3, 4, 5, ...range(7, 15), ...range(17, 34), 65],
  secondary: range(75, 85),
  equipment: [...range(35, 57), 0],
} as const;
function range(a: number, b: number): number[] { return Array.from({ length: b - a + 1 }, (_, i) => a + i); }

/**
 * Whether a step of the scroll may stop on UI `ui` for `side` (§3.4): the item's `Enable_` valve admits the side --
 * primaries and pistols **exactly** 9, or the side's bit alone (1 / 8), so a valve carrying a lock bit is passed;
 * equipment by the bit (`&1` / `&8`). An item with no valve (`VALVE_OF_ITEM`) is passed.
 */
export function scrollAdmits(valves: ReadonlyMap<string, number>, side: Side, ui: number): boolean {
  const id = ITEM_OF_UI.get(ui);
  if (id === undefined) return false;
  const name = VALVE_OF_ITEM.get(id);
  if (name === undefined) return false;
  const v = valves.get(name) ?? 0, bit = side === 'seal' ? 1 : 8;
  return ui >= 35 && ui <= 57 ? (v & bit) !== 0 : v === 9 || v === bit;
}
