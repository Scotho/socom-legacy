import {
  dependentOf, EMPTY_ITEM, FULL_SLOT, ITEM, itemClass, launcherFill, menuValves, NO_REMEMBERED, pick as pickItem, selectable, VALVE_OF_ITEM,
  type Arsenal, type Loadout, type Pick, type Remembered, type Side,
} from '@s2u/scene';
import { ITEM_OF_UI, SCROLL, scrollAdmits, uiOf } from './armoryOrder';

/**
 * ROOM_BANS_ADAPTATION -- an INTENTIONAL DIVERGENCE [adaptation: no original], RULED IN, on for everyone, by the owner's
 * decision of 2026-12-16 in the main controller's seat (the controller's R2933; MISSION's ruling number comes with the
 * landing; research 463). SOCOM II's CREATE GAME offers EQlimit's five presets alone (research 362; `./equipmentLimit`).
 * A room's host may also ban chosen items, for both sides alike, and cap the lethal grenades a kit carries. The rules, one
 * set for the page's ARMORY and the room (so the two never disagree):
 * - a banned item's valve is closed for both sides (`bansValves`), after EQlimit's rewrite and only ever closing, so the
 *   menu's own `selectable` refuses it and the ARMORY greys it as it greys a preset's;
 * - a character type's own kit holding a banned item has it swapped for the next allowed item of its kind (its class)
 *   in the ARMORY's own scroll order -- the one Right steps -- and a primary with none of its kind left for the next
 *   allowed primary of any kind; what the banned item brought (the M203 and its rounds, a sniper's scope, a two-slot
 *   item's partner) stays when the replacement takes it too and is emptied otherwise; nothing allowed, the slot empties
 *   (`bansKit`; ruled in with the feature, R2933; the rule as asked on 2026-12-05: "just change the weapon if the weapon in
 *   preset is banned"). The type's kit is never checked against the valves (research 94 R94.7), so without this a type
 *   deployed untouched would carry it;
 * - a kit whose primary a ban emptied (nothing of any kind allowed) is asked for one before it deploys (`needsPrimary`);
 * - pistols are never bannable (a kit always holds a firearm) nor C4 (the demolition maps' objective); the launchers'
 *   rounds follow their launcher (the menu rewrites their valves from the primary: `menuValves`);
 * - the grenade limit (9, 6 or 3) counts the lethal grenades, the M67 and the HE together, by the slot: one slot holds
 *   `LETHAL_GRENADE_SLOT` and any equipment slot may hold one, so 9 is the original's own most (DEFAULT) and 6 and 3 are
 *   two slots and one. A slot past it is emptied from a type's kit (the first kept) and a pick past it refused
 *   (`grenadeCapAllows`, `lethalOver`); a walk-over takes them only up to the limit, counted in grenades (`lethalRoom`;
 *   ruled in with the feature, R2933; asked on 2026-12-05: "if its 6 limit they shouldnt be able to pick up more than
 *   that"); with no bans a walk-over has no limit (the room's `lethalLimit`, the review's F4).
 * Ranked play is unchanged in such a room: a game with custom bans counts for ranked (the owner's decision of 2026-12-16
 * in the main controller's seat, the controller's R2934).
 */
export const ROOM_BANS_ADAPTATION = 'host bans (both sides) and a lethal-grenade slot cap over the type kits and the picks' as const;

/** A room's bans: the items banned (ascending, each once, all `bannable`) and the lethal grenade limit. */
export interface RoomBans {
  readonly items: readonly number[];
  readonly grenades: GrenadeLimit;
}

/** The grenade limit's settings, the DEFAULT (the original's own most) first. */
export const GRENADE_LIMITS = [9, 6, 3] as const;
export type GrenadeLimit = (typeof GRENADE_LIMITS)[number];

/** No bans, no limit: the original's room. */
export const NO_BANS: RoomBans = Object.freeze({ items: Object.freeze([]) as readonly number[], grenades: 9 });

/** The lethal grenades the limit counts: the M67 (121) and the HE (126). */
export const M67 = 121;
export const HE_GRENADE = 126;
const LETHAL: ReadonlySet<number> = new Set([M67, HE_GRENADE]);

/** Whether an item is a lethal grenade the limit counts. */
export function isLethal(id: number): boolean { return LETHAL.has(id); }

/** How many more lethal grenades a kit carrying `carried` may take under the limit (none below zero). */
export function lethalRoom(carried: number, b: RoomBans): number { return Math.max(0, b.grenades - carried); }

/** One lethal grenade slot's count: the M67's and the HE's `Ammo_Capacity` (ZWEAPON.ZAR, pinned by `roomBans.test.ts`). */
export const LETHAL_GRENADE_SLOT = 3;

/** Items a host may not ban, whatever their valve: C4 (the demolition objective). */
const NEVER: ReadonlySet<number> = new Set([ITEM.C4]);
/** Ids with a valve name but no record on the disc (`Enable_phos`, `Enable_203ILL`: `VALVE_OF_ITEM`'s note). */
const NO_RECORD: ReadonlySet<number> = new Set([124, 172]);

/**
 * Items no multiplayer map offers: none of the disc's 22 MP maps opens them to either side in the ARMORY's scroll, and no
 * character type's kit there carries them -- the F2000 (63), the red smoke grenade (127) and the satchel (152), read
 * 2026-12-15 and pinned by roomBans.test.ts's disc check. Not offered online, so not on the CUSTOM panel (ruled in with the
 * feature, R2933; asked on 2026-12-15: "make sure only guns that are online multiplayer show").
 */
export const OFFLINE_ONLY_ITEMS: ReadonlySet<number> = new Set([63, 127, ITEM.SATCHEL]);

/** Whether a host may ban an item: it has a valve, is no pistol, no C4, no launcher's round, and some MP map offers it. */
export function bannable(id: number): boolean {
  if (!VALVE_OF_ITEM.has(id) || NEVER.has(id) || NO_RECORD.has(id) || OFFLINE_ONLY_ITEMS.has(id)) return false;
  const c = itemClass(id);
  return c !== 'pistol' && c !== 'launcherRound' && c !== 'rocketRound';
}

/**
 * Each side's core items: the primaries and the equipment the ARMORY's scroll (`scrollAdmits`) admits for the side on
 * EVERY multiplayer map, read off the disc's 22 MP maps' `mission.rdr` valves on 2026-12-15 (pinned by roomBans.test.ts's
 * disc check); every one bannable. A ban set leaves one of each side's core primaries and one of its core equipment open
 * (`closedSlot`), so every side has a primary and an equipment item to carry on every map (ruled in with the feature, R2933; asked on 2026-12-15:
 * "we'll have to make sure atleast one item in each slot isn't banned"). Pistols are never bannable, so the secondary
 * slot needs no check.
 */
export const SIDE_SLOT_CORE: Readonly<Record<Side, { readonly primary: readonly number[]; readonly equipment: readonly number[] }>> = {
  seal: {
    primary: [31, 33, 38, 51, 54, 60, 62, 64, 65, 66, 84, 91, 92, 102, 103, 105, 106],
    equipment: [121, 122, 123, 126, 153, 194],
  },
  terrorist: {
    primary: [34, 37, 51, 57, 58, 59, 60, 67, 68, 81, 83, 91, 92, 101, 102, 104],
    equipment: [121, 122, 123, 126, 158, 194],
  },
};

/** The slots a ban set must leave open for each side. */
export type BanSlot = 'primary' | 'equipment';

/** A kit's equipment slots: what NO-NONE keeps fillable. */
const EQUIPMENT_SLOTS = 3;

/**
 * NO-NONE (ruled in with the feature, R2933; asked on 2026-12-15: "we can never just have NONE"): how many equipment slots a side's core items
 * can fill under `items` and the grenade limit. A grenade sits in any number of slots (the ARMORY's own rule,
 * `selectable`), every other item once: the smoke or the flashbang open, all three; else the lethal grenades' slots
 * under the limit, and one each for the 2X AMMO and the side's mine. The scenario check of roomBans.test.ts holds it
 * against every type's kit on the disc's MP maps.
 */
function equipmentRoom(side: Side, banned: ReadonlySet<number>, grenades: number): number {
  const open = SIDE_SLOT_CORE[side].equipment.filter((id) => !banned.has(id));
  if (open.some((id) => itemClass(id) === 'grenade' && !LETHAL.has(id))) return EQUIPMENT_SLOTS;
  return (open.some((id) => LETHAL.has(id)) ? grenades / LETHAL_GRENADE_SLOT : 0) + open.filter((id) => itemClass(id) !== 'grenade').length;
}

/**
 * The first side and slot `items` and the grenade limit close (SEALs first, the primary first): a side's core primaries
 * all banned, or its equipment short of three slots (`equipmentRoom`); null when every one stands.
 */
export function closedSlot(items: readonly number[], grenades: number = GRENADE_LIMITS[0]): { side: Side; slot: BanSlot } | null {
  const banned = new Set(items);
  for (const side of ['seal', 'terrorist'] as const) {
    if (SIDE_SLOT_CORE[side].primary.every((id) => banned.has(id))) return { side, slot: 'primary' };
    if (equipmentRoom(side, banned, grenades) < EQUIPMENT_SLOTS) return { side, slot: 'equipment' };
  }
  return null;
}

/** Whether a ban set and limit leave every side a core primary and equipment for every slot (`closedSlot`). */
export function bansLeaveEverySlot(items: readonly number[], grenades: number = GRENADE_LIMITS[0]): boolean { return closedSlot(items, grenades) === null; }

/**
 * The items' names as the ARMORY lists them: each item's `Description` (FRAG, M3 12 GAUGE, RA-14), what
 * `FUN_002af190` writes into the columns (research 95 §2.7), not its `InternalName` (M67, JACKHAMMER, KBP OTs-14 Groza),
 * which no screen shows. For the CUSTOM panel and the details popup's BANNED lines.
 */
export function armoryItemNames(arsenal: Arsenal): ReadonlyMap<number, string> {
  return new Map([...arsenal.items].map(([id, it]) => [id, it.description || it.displayName || it.name]));
}

/** Every bannable item, ascending (42). */
export const BANNABLE_ITEMS: readonly number[] = Object.freeze([...VALVE_OF_ITEM.keys()].filter(bannable).sort((a, b) => a - b));

/** A setting as the wire or a request carries it, read: unbannable ids dropped, each kept once, ascending; the limit 9, 6 or 3, else 9. */
export function roomBans(value: unknown): RoomBans {
  if (typeof value !== 'object' || value === null) return NO_BANS;
  const v = value as { items?: unknown; grenades?: unknown };
  const items = Array.isArray(v.items)
    ? [...new Set(v.items.filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && bannable(id)))].sort((a, b) => a - b)
    : [];
  const grenades = (GRENADE_LIMITS as readonly unknown[]).includes(v.grenades) ? v.grenades as GrenadeLimit : 9;
  return items.length === 0 && grenades === 9 ? NO_BANS : { items, grenades };
}

/**
 * Whether `x` is a setting exactly as `roomBans` reads it -- the two keys alone, the items bannable, distinct and ascending,
 * the limit 9, 6 or 3 -- as central's create and its store keep it (none at all, `{ items: [], grenades: 9 }`, included).
 */
export function isRoomBans(x: unknown): x is RoomBans {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const keys = Object.keys(x);
  if (keys.length !== 2 || !keys.includes('items') || !keys.includes('grenades')) return false;
  const v = x as { items: unknown; grenades: unknown }, read = roomBans(x);
  return Array.isArray(v.items) && v.grenades === read.grenades && v.items.length === read.items.length
    && v.items.every((id, i) => id === read.items[i]);
}

/**
 * A KEPT setting's shape alone -- the two keys, distinct ascending integer ids 1..255, the limit 9, 6 or 3, something set
 * -- as `match/src/pipe.ts` `isBansShape` reads a record: never today's `bannable` set, so a saved game a later release
 * reads (whose bannable items may be fewer) is not refused whole; the room's `roomBans` drops an id no longer bannable.
 * For the store (`central/src/serviceStore.ts`); a create is checked whole (`isRoomBans`).
 */
export function isBansShape(x: unknown): x is RoomBans {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const keys = Object.keys(x), v = x as { items?: unknown; grenades?: unknown };
  if (keys.length !== 2 || !Array.isArray(v.items) || !(GRENADE_LIMITS as readonly unknown[]).includes(v.grenades)) return false;
  const items = v.items as unknown[];
  if (!items.every((id, i) => Number.isSafeInteger(id) && (id as number) >= 1 && (id as number) <= 255 && (i === 0 || (id as number) > (items[i - 1] as number)))) return false;
  return items.length > 0 || v.grenades !== GRENADE_LIMITS[0];
}

/** A setting as the protocol carries it (a fresh array, the welcome's and the staging push's `bans`). */
export function bansWire(b: RoomBans): { items: number[]; grenades: number } {
  return { items: [...b.items], grenades: b.grenades };
}

/** Whether two settings ban the same items under the same limit (absent: none). */
export function sameBans(a: RoomBans | undefined, b: RoomBans | undefined): boolean {
  const x = a ?? NO_BANS, y = b ?? NO_BANS;
  return x.grenades === y.grenades && x.items.length === y.items.length && x.items.every((id, i) => id === y.items[i]);
}

/** Whether a room bans anything or limits the grenades. */
export function hasBans(b: RoomBans): boolean {
  return b.items.length > 0 || b.grenades !== 9;
}

/** The valves with each banned item's closed for both sides; none banned, the same map. */
export function bansValves(valves: ReadonlyMap<string, number>, b: RoomBans): ReadonlyMap<string, number> {
  if (b.items.length === 0) return valves;
  const out = new Map(valves);
  for (const id of b.items) {
    const name = VALVE_OF_ITEM.get(id);
    if (name !== undefined && out.has(name)) out.set(name, 0);
  }
  return out;
}

/** The lethal grenade slots the limit allows (9: three, every equipment slot). */
function lethalSlots(b: RoomBans): number {
  return b.grenades / LETHAL_GRENADE_SLOT;
}

/** How many lethal grenade slots a kit carries past the limit. */
export function lethalOver(kit: Loadout, b: RoomBans): number {
  return Math.max(0, kit.filter((id) => LETHAL.has(id)).length - lethalSlots(b));
}

/** Items never swapped in: the two-slot ones (their second slot is not the swap's to take). */
const TWO_SLOT: ReadonlySet<number> = new Set([ITEM.SATCHEL, ITEM.LAW, ITEM.RPG7]);

/**
 * The item a banned `old` at `slot` becomes: stepping the row's scroll order from it (`SCROLL`, as Right steps), the first
 * item of its class the side's valves admit (`scrollAdmits`) that the slot takes (`selectable` under the menu's valves),
 * no two-slot item; a primary with none of its class, the first such primary of any class; else `EMPTY_ITEM`.
 */
function replacementFor(kit: readonly number[], slot: number, old: number, valves: ReadonlyMap<string, number>, side: Side): number {
  const order: readonly number[] = slot === 0 ? SCROLL.primary : slot === 1 ? SCROLL.secondary : SCROLL.equipment;
  const n = order.length, at = order.indexOf(uiOf(old)), seen = menuValves(valves, kit[0]!);
  let other: number | null = null;
  for (let k = 1; k <= n; k++) {
    const ui = order[(((at >= 0 ? at : -1) + k) % n + n) % n]!;
    if (ui === 0 || !scrollAdmits(valves, side, ui)) continue;
    const id = ITEM_OF_UI.get(ui)!;
    if (id === old || TWO_SLOT.has(id) || !selectable(seen, side, kit as Loadout, slot, id)) continue;
    if (itemClass(id) === itemClass(old)) return id;
    other ??= id;
  }
  return slot === 0 && other !== null ? other : EMPTY_ITEM;
}

/**
 * ROOM-BANS-FILL's order (asked by the authoring seat on 2026-12-15: "fill it with ammo or a grenade not flashbangs at
 * first"; a matter of taste, OPEN for the owner, research 463 §8 -- not a reading): a
 * lethal grenade while the limit has room, the 2X AMMO, the smoke; then the row's scroll order, the flashbang last.
 */
const FILL_FIRST: readonly number[] = [M67, HE_GRENADE, ITEM.DOUBLE_AMMO, 122];
const FILL_LAST = 123;
const FILL_ORDER: readonly number[] = (() => {
  const scroll = SCROLL.equipment.filter((ui) => ui !== 0).map((ui) => ITEM_OF_UI.get(ui)!).filter((id) => !FILL_FIRST.includes(id) && id !== FILL_LAST);
  return [...FILL_FIRST, ...scroll, FILL_LAST];
})();

/** An emptied equipment slot's item: the first of `FILL_ORDER` the side's valves admit and the slot takes; none, empty. */
function fillFor(kit: readonly number[], slot: number, valves: ReadonlyMap<string, number>, side: Side, lethalOk: boolean): number {
  const seen = menuValves(valves, kit[0]!);
  for (const id of FILL_ORDER) {
    if (TWO_SLOT.has(id) || (!lethalOk && LETHAL.has(id)) || !scrollAdmits(valves, side, uiOf(id))) continue;
    if (selectable(seen, side, kit as Loadout, slot, id)) return id;
  }
  return EMPTY_ITEM;
}

/**
 * A character type's own kit under the bans, for `side` under `valves` (the map's, after EQlimit's rewrite): each banned
 * item swapped (`replacementFor`), what it brought (`dependentOf`: a launcher's M203 and rounds, a sniper's scope, the
 * LAW's and the RPG-7's round; the satchel's `FULL_SLOT`) kept only when the replacement takes it too; a primary put in
 * takes what the pick rule installs with it (`launcherFill`: an M203 rifle's M203 and FRAG in slots 2 and 3); then each
 * lethal grenade slot past the limit emptied, the first kept. Nothing to do, the same kit.
 */
export function bansKit(kit: Loadout, b: RoomBans, valves: ReadonlyMap<string, number>, side: Side): Loadout {
  if (!hasBans(b)) return kit;
  const banned = new Set(b.items), closed = bansValves(valves, b);
  const out = [...kit];
  let changed = false;
  for (let i = 0; i < out.length; i++) {
    const source = out[i]!;
    if (!banned.has(source)) continue;
    out[i] = EMPTY_ITEM;
    // a grenade's or a gear item's slot is the fill's (below): a banned HE's next grenade in the scroll is the flashbang
    const cls = itemClass(source);
    const next = i >= 2 && (cls === 'grenade' || cls === 'gear') ? EMPTY_ITEM : replacementFor(out, i, source, closed, side);
    out[i] = next;
    changed = true;
    for (let j = 2; j < out.length; j++) {
      const id = out[j]!;
      if (j === i || id === EMPTY_ITEM) continue;
      const brought = id === FULL_SLOT ? source === ITEM.SATCHEL : dependentOf(id, source);
      const kept = id !== FULL_SLOT && next !== EMPTY_ITEM && dependentOf(id, next);
      if (brought && !kept) out[j] = EMPTY_ITEM;
    }
    // A primary put in takes what the pick rule installs with it, as a pick of it would (the review of 2db545d0df):
    // a launcher primary's M203 and FRAG, or its own round (`launcherFill`; FUN_0023fef0 D:L89307-89313, r0004
    // FUN_00240010 D4:L95703-95709). Not a launcher, nothing.
    if (i === 0) for (const [s, fill] of launcherFill(next)) out[s] = fill;
  }
  let room = lethalSlots(b);
  for (let i = 0; i < out.length; i++) {
    if (!LETHAL.has(out[i]!)) continue;
    if (room > 0) room--;
    else { out[i] = EMPTY_ITEM; changed = true; }
  }
  // ROOM-BANS-FILL (asked on 2026-12-15: "these slots need to be filled ... Cant say none"; its order OPEN, research 463 §8): an equipment slot
  // the bans or the limit emptied takes the first allowed item of `FILL_ORDER`, a lethal grenade only while the limit has
  // room; nothing the valves admit, it stays empty.
  for (let i = 2; i < out.length; i++) {
    if (out[i] !== EMPTY_ITEM || kit[i] === EMPTY_ITEM) continue;
    const lethal = out.filter((id) => LETHAL.has(id)).length;
    out[i] = fillFor(out, i, closed, side, lethal < lethalSlots(b));
  }
  return changed ? out as unknown as Loadout : kit;
}

/** Whether picking `id` into `slot` keeps the kit within the grenade limit (the slot's own item leaving it). */
export function grenadeCapAllows(kit: Loadout, slot: number, id: number, b: RoomBans): boolean {
  if (!LETHAL.has(id)) return true;
  const others = kit.filter((x, i) => i !== slot && LETHAL.has(x)).length;
  return others < lethalSlots(b);
}

/**
 * ROOM-BANS-REFILL (part of `ROOM_BANS_ADAPTATION`: the original has no limit; B355, research 463 section 5): `id` picked
 * into `slot`, and the picks that keep what the pick rule itself refilled within the grenade limit. `@s2u/scene` `pick`
 * refills the slots the old item's dependants leave (a sniper's thermal scope: r0001 `FUN_0023eca0` D:L88823-88840, r0004
 * `FUN_002d25e0` D4:L182411-182433; a launcher's put-back), often with the M67, and knows no limit: past it the room
 * refused the whole change. While the kit is past it, each slot the pick filled with a lethal grenade and the player did
 * not name takes the fill's next item instead (`fillFor`, `FILL_ORDER`), as a pick of its own the room replays. `picks` is
 * the pick alone when the limit holds already, and when nothing brings the kit within it -- a grenade the player picks past
 * the limit -- which the room refuses as before.
 */
export function pickWithinLimit(
  arsenal: Arsenal, valves: ReadonlyMap<string, number>, side: Side, kit: Loadout, slot: number, id: number, b: RoomBans,
  remembered: Remembered = NO_REMEMBERED,
): { loadout: Loadout; remembered: Remembered; picks: Pick[] } {
  const own = pickItem(arsenal, valves, side, kit, slot, id, remembered);
  const plain = { loadout: own.loadout, remembered: own.remembered, picks: [{ slot, id }] };
  let at = plain;
  for (let i = 2; i <= 4 && lethalOver(at.loadout, b) > 0; i++) {
    const filled = at.loadout[i]!;
    if (i === slot || filled === kit[i] || !LETHAL.has(filled)) continue;
    const fill = fillFor(at.loadout, i, valves, side, false);
    if (fill === EMPTY_ITEM) continue;
    const next = pickItem(arsenal, valves, side, at.loadout, i, fill, at.remembered);
    at = { loadout: next.loadout, remembered: next.remembered, picks: [...at.picks, { slot: i, id: fill }] };
  }
  return lethalOver(at.loadout, b) > 0 ? plain : at;
}

/** `@s2u/scene` `selectable` under the bans: the menu's own test (the valves already `bansValves`'), then the limit. */
export function bansSelectable(valves: ReadonlyMap<string, number>, side: Side, kit: Loadout, slot: number, id: number, b: RoomBans): boolean {
  return selectable(valves, side, kit, slot, id) && grenadeCapAllows(kit, slot, id, b);
}

/** Whether a kit's primary was emptied by a ban (no primary of any kind allowed), so its ARMORY asks for one before it deploys. */
export function needsPrimary(kit: Loadout, b: RoomBans): boolean {
  return b.items.length > 0 && kit[0] === EMPTY_ITEM;
}
