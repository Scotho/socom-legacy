import { describe, expect, it } from 'vitest';
import { parseRdr, parseZdb, Zar, zdbMember } from '@s2u/archive';
import { applyPicks, arsenalOf, EMPTY_ITEM, FULL_SLOT, ITEM, itemClass, launcherFill, mapKits, menuValves, missionValves, pick, selectable, slotKindOf, slotLocked, readArsenal, readMapArsenal, throwableRecord, VALVE_OF_ITEM, valveAllows, type Loadout } from '@s2u/scene';
import {
  BANNABLE_ITEMS, bannable, bansKit, bansValves, grenadeCapAllows, GRENADE_LIMITS, hasBans, HE_GRENADE, LETHAL_GRENADE_SLOT,
  armoryItemNames, isLethal, bansLeaveEverySlot, closedSlot, isRoomBans, OFFLINE_ONLY_ITEMS, lethalOver, M67, needsPrimary, NO_BANS, pickWithinLimit, roomBans, SIDE_SLOT_CORE, type RoomBans,
} from '../src/roomBans';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { armoryFromDisc } from '../src/armoryData';
import { ITEM_OF_UI, SCROLL, scrollAdmits, uiOf } from '../src/armoryOrder';
import { readProfile, type ArmoryContext } from '../src/armoryState';

/**
 * Room bans (an INTENTIONAL DIVERGENCE, ruled in by the owner's decision of 2026-12-16, the controller's R2933; no original -- SOCOM II's CREATE GAME offers only
 * EQlimit's five presets, research 362): the host bans chosen items for both sides and caps the lethal grenades a kit
 * carries. One set of rules for the page's ARMORY and the room: a banned item's valve closed, a character's own kit's
 * banned item swapped for the next allowed one of its kind (ruled in with the feature, R2933), a lethal grenade past the cap
 * emptied, a pick past the cap refused. Pistols and C4 are never bannable; the launcher rounds follow their launcher.
 */

const bans = (items: number[], grenades: 9 | 6 | 3 = 9): RoomBans => ({ items, grenades });
const SA80 = 64, M14 = 60, M4A1 = 54, P228 = 12, MARK23 = 15, SR25 = 106, SMOKE = 122, CLAYMORE = ITEM.CLAYMORE;

describe('room bans: what may be banned', () => {
  it('every item with a valve but the pistols, C4, the launchers\' rounds and the three no MP map offers: 42 items', () => {
    const pistols = [...VALVE_OF_ITEM.keys()].filter((id) => itemClass(id) === 'pistol');
    expect(pistols.length).toBe(10);
    for (const id of pistols) expect(bannable(id), `pistol ${id}`).toBe(false);
    expect(bannable(ITEM.C4)).toBe(false);
    for (const id of [171, 173, 175, 176, 178, 179, 181, 182, 183, ITEM.RPG_ROUND, ITEM.LAW_HEAT]) expect(bannable(id), `round ${id}`).toBe(false);
    for (const id of [124, 172]) expect(bannable(id), `no record ${id}`).toBe(false);
    for (const id of [63, 127, ITEM.SATCHEL]) expect(bannable(id), `offline only ${id}`).toBe(false);   // the F2000, the red smoke, the satchel
    for (const id of [M14, SA80, M4A1, SR25, M67, HE_GRENADE, SMOKE, 123, CLAYMORE, ITEM.PMN, ITEM.LAW, ITEM.RPG7, ITEM.M79, ITEM.MGL, ITEM.DOUBLE_AMMO, ITEM.THERMAL, 83, 66, 68]) {
      expect(bannable(id), `item ${id}`).toBe(true);
    }
    expect(BANNABLE_ITEMS.length).toBe(42);
    expect(BANNABLE_ITEMS.every(bannable)).toBe(true);
  });

  it('roomBans reads a setting: unbannable ids dropped, each once, in order; the grenade limit 9, 6 or 3, else 9', () => {
    expect(roomBans(undefined)).toEqual(NO_BANS);
    expect(roomBans('M14')).toEqual(NO_BANS);
    expect(roomBans({ items: [SA80, M14, SA80, 15, ITEM.C4, 999, 'x', 1.5], grenades: 6 })).toEqual(bans([M14, SA80], 6));
    expect(roomBans({ items: [], grenades: 3 })).toEqual(bans([], 3));
    for (const g of [0, 4, 12, '6', null]) expect(roomBans({ items: [M14], grenades: g }).grenades, String(g)).toBe(9);
    expect(GRENADE_LIMITS).toEqual([9, 6, 3]);
    expect(hasBans(NO_BANS)).toBe(false);
    expect(hasBans(bans([M14]))).toBe(true);
    expect(hasBans(bans([], 6))).toBe(true);
  });

  it('isRoomBans: a setting as the wire and the store keep it -- exactly items and grenades, already as roomBans reads it', () => {
    expect(isRoomBans(bans([M14, SA80], 6))).toBe(true);
    expect(isRoomBans({ items: [], grenades: 9 })).toBe(true);           // none: a create may say so
    for (const bad of [null, 'x', [], { items: [SA80, M14], grenades: 9 }, { items: [M14, M14], grenades: 9 }, { items: [15], grenades: 9 },
      { items: [M14], grenades: 5 }, { items: [M14] }, { grenades: 3 }, { items: [M14], grenades: 9, more: 1 }, { items: 'M14', grenades: 9 }] as unknown[]) {
      expect(isRoomBans(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('room bans: every side keeps a primary and an equipment item open (ruled in with the feature, R2933)', () => {
  it('a set that leaves one of each side\'s core open passes; the last core primary or equipment item of a side closed, refused', () => {
    expect(bansLeaveEverySlot([])).toBe(true);
    const sealPrimaries = [...SIDE_SLOT_CORE.seal.primary];
    // every SEAL core primary but one: still open; the last too: the SEALs' primary slot closed
    expect(closedSlot(sealPrimaries.slice(1))).toBeNull();
    expect(closedSlot(sealPrimaries)).toEqual({ side: 'seal', slot: 'primary' });
    const terrorEquipment = [...SIDE_SLOT_CORE.terrorist.equipment];
    // every Terrorist core equipment item: the SEALs, checked first, are short too (their claymore alone is left)
    expect(closedSlot(terrorEquipment)).toEqual({ side: 'seal', slot: 'equipment' });
    // every bannable item: refused (the SEALs' primary is the first a side and slot checked)
    expect(closedSlot([...BANNABLE_ITEMS])).toEqual({ side: 'seal', slot: 'primary' });
  });

  it('NO-NONE (R2933; asked on 2026-12-15: "we can never just have NONE"): a side keeps enough equipment for three slots', () => {
    const SMOKE_ = 122, FLASH = 123, AMMO = ITEM.DOUBLE_AMMO, MINES = [CLAYMORE, ITEM.PMN];
    // a grenade sits in any number of slots: smoke or the flashbang open is enough, at any limit
    expect(bansLeaveEverySlot([M67, HE_GRENADE, FLASH, AMMO, ...MINES], 3)).toBe(true);
    expect(bansLeaveEverySlot([M67, HE_GRENADE, SMOKE_, AMMO, ...MINES], 3)).toBe(true);
    // neither: the lethal grenades' slots under the limit, the 2X AMMO once, a side's mine once -- three or more
    expect(bansLeaveEverySlot([SMOKE_, FLASH], 9)).toBe(true);                     // 3 lethal slots
    expect(bansLeaveEverySlot([SMOKE_, FLASH, AMMO, ...MINES], 9)).toBe(true);
    expect(bansLeaveEverySlot([SMOKE_, FLASH, AMMO, ...MINES], 6)).toBe(false);    // 2 slots, nothing else
    expect(bansLeaveEverySlot([SMOKE_, FLASH, AMMO], 6)).toBe(true);               // 2 + the mine
    expect(bansLeaveEverySlot([SMOKE_, FLASH], 3)).toBe(true);                     // 1 + ammo + mine
    expect(bansLeaveEverySlot([SMOKE_, FLASH, AMMO], 3)).toBe(false);
    expect(bansLeaveEverySlot([SMOKE_, FLASH, CLAYMORE], 3)).toBe(false);          // the SEALs' mine gone: 1 + ammo
    expect(closedSlot([SMOKE_, FLASH, CLAYMORE], 3)).toEqual({ side: 'seal', slot: 'equipment' });
    expect(closedSlot([SMOKE_, FLASH, ITEM.PMN], 3)).toEqual({ side: 'terrorist', slot: 'equipment' });
    // every grenade banned: the ammo and one mine are two
    expect(bansLeaveEverySlot([M67, HE_GRENADE, SMOKE_, FLASH], 9)).toBe(false);
  });

  it('the core items are bannable, each slot\'s of its kind (primaries no equipment, equipment no primary)', () => {
    for (const side of ['seal', 'terrorist'] as const) {
      expect(SIDE_SLOT_CORE[side].primary.every((id) => bannable(id) && !['grenade', 'explosive', 'gear'].includes(itemClass(id))), side).toBe(true);
      expect(SIDE_SLOT_CORE[side].equipment.every((id) => bannable(id) && ['grenade', 'explosive', 'gear'].includes(itemClass(id))), side).toBe(true);
    }
  });
});

describe('room bans: the valves and the kits', () => {
  const valves = new Map<string, number>([['Enable_m14_gun', 9], ['Enable_SA-80', 1], ['Enable_RPG', 8], ['Enable_c4', 25]]);

  it('a banned item\'s valve is closed for both sides; nothing else changes, nothing opens; none banned, the same map', () => {
    expect(bansValves(valves, NO_BANS)).toBe(valves);
    expect(bansValves(valves, bans([], 3))).toBe(valves);
    const out = bansValves(valves, bans([M14, ITEM.RPG7]));
    expect(out.get('Enable_m14_gun')).toBe(0);
    expect(out.get('Enable_RPG')).toBe(0);                     // the RPG-7 and its round share the valve
    expect(out.get('Enable_SA-80')).toBe(1);
    expect(out.get('Enable_c4')).toBe(25);
    expect(valves.get('Enable_m14_gun')).toBe(9);              // the map's own untouched
  });

  /** A SEAL's valves for the swap: rifles, an SMG, two snipers, the grenades, the explosives, the LAW, the scope. */
  const ARMS = new Map<string, number>([
    ['Enable_SA-80', 9], ['Enable_m14_gun', 9], ['Enable_M16', 9], ['Enable_M16203', 9], ['Enable_m4Acarbine_203', 9], ['Enable_mp5', 9],
    ['Enable_stoner_sr25', 9], ['Enable_remington700', 9], ['Enable_frag', 9], ['Enable_HEgren', 9], ['Enable_smoke', 9],
    ['Enable_claymore', 9], ['Enable_pmn', 9], ['Enable_satchel', 9], ['Enable_LAW', 9], ['Enable_ThermScope', 9],
  ]);
  const RIFLES = [SA80, M14, 51, ITEM.M16_203, ITEM.M4_203];

  it('a banned item in a character\'s own kit becomes the next allowed item of its kind in the ARMORY\'s scroll order', () => {
    // Crossroads' fourth SEAL type (the fixture's MP72): SA-80 A2, P228, M67, Claymore, HE
    const kit: Loadout = [SA80, P228, M67, CLAYMORE, HE_GRENADE];
    expect(bansKit(kit, NO_BANS, ARMS, 'seal')).toBe(kit);
    // the SA-80 (UI 30): on round the order to the M16 (UI 1), the first rifle the valves admit
    expect(bansKit(kit, bans([SA80]), ARMS, 'seal')).toEqual([51, P228, M67, CLAYMORE, HE_GRENADE]);
    // every rifle banned: the next primary of any kind (the MP5, UI 3)
    expect(bansKit(kit, bans(RIFLES), ARMS, 'seal')).toEqual([31, P228, M67, CLAYMORE, HE_GRENADE]);
    // the claymore: the next explosive, the satchel passed over (two slots); the M67: the next grenade, the HE
    expect(bansKit(kit, bans([CLAYMORE]), ARMS, 'seal')).toEqual([SA80, P228, M67, ITEM.PMN, HE_GRENADE]);
    expect(bansKit(kit, bans([M67]), ARMS, 'seal')).toEqual([SA80, P228, HE_GRENADE, CLAYMORE, HE_GRENADE]);
    // the side's own valves: an M16 for the SEALs alone (1) -- a SEAL gets it, a Terrorist nothing
    expect(bansKit(kit, bans([SA80]), new Map([['Enable_M16', 1]]), 'terrorist')).toEqual([EMPTY_ITEM, P228, M67, CLAYMORE, HE_GRENADE]);
    expect(bansKit(kit, bans([SA80]), new Map([['Enable_M16', 1]]), 'seal')).toEqual([51, P228, M67, CLAYMORE, HE_GRENADE]);
  });

  it('what a banned item brought stays when its replacement takes it too, and goes when not; nothing allowed, the slot empty', () => {
    // the M16-203 (UI 24) to the SA-80 (UI 30): its M203 and rounds go, their slots filled (ROOM-BANS-FILL); with only the M4-203 left, they stay
    expect(bansKit([ITEM.M16_203, MARK23, ITEM.M203, ITEM.M203_FRAG, M67], bans([ITEM.M16_203]), ARMS, 'seal'))
      .toEqual([SA80, MARK23, M67, M67, M67]);
    expect(bansKit([ITEM.M16_203, MARK23, ITEM.M203, ITEM.M203_FRAG, M67], bans([ITEM.M16_203, SA80, M14, 51]), ARMS, 'seal'))
      .toEqual([ITEM.M4_203, MARK23, ITEM.M203, ITEM.M203_FRAG, M67]);
    // the SR-25 to the Remington 700, a sniper: its scope kept
    expect(bansKit([SR25, MARK23, ITEM.THERMAL, M67, SMOKE], bans([SR25]), ARMS, 'seal')).toEqual([102, MARK23, ITEM.THERMAL, M67, SMOKE]);
    // the LAW: no other launcher of one slot (the RPG-7 is two): its slot and its round's filled, M67s while 9 has room
    expect(bansKit([M4A1, MARK23, M67, ITEM.LAW, ITEM.LAW_HEAT], bans([ITEM.LAW]), ARMS, 'seal')).toEqual([M4A1, MARK23, M67, M67, M67]);
    // the satchel: the next explosive of one slot (the PMN), its second slot freed and filled (an M67: 9 has room)
    expect(bansKit([M4A1, MARK23, ITEM.SATCHEL, FULL_SLOT, M67], bans([ITEM.SATCHEL]), ARMS, 'seal')).toEqual([M4A1, MARK23, ITEM.PMN, M67, M67]);
    // a banned rifle leaves another item's partner alone
    expect(bansKit([SA80, MARK23, ITEM.SATCHEL, FULL_SLOT, M67], bans([SA80]), ARMS, 'seal')).toEqual([51, MARK23, ITEM.SATCHEL, FULL_SLOT, M67]);
    // no valve admits anything: emptied, and the ARMORY asks for a primary (`needsPrimary`)
    expect(bansKit([SA80, P228, M67, CLAYMORE, HE_GRENADE], bans([SA80]), new Map(), 'seal')).toEqual([EMPTY_ITEM, P228, M67, CLAYMORE, HE_GRENADE]);
  });

  it('a primary swapped for a launcher primary takes what the pick rule installs with it: the M203 in slot 2, its FRAG in slot 3', () => {
    // the reader's case (MP1's first SEAL type): the M4A1 (UI 18) banned, the next rifle the valves admit is the M4-203 (UI 19).
    // A pick of an M203 rifle installs the M203 (141) in slot 2 and the M203 FRAG (175) in slot 3 through the slot setter
    // (r0001 FUN_0023fef0 D:L89307-89313; r0004 FUN_00240010 D4:L95703-95709; the port's `pick`, `launcherFill`)
    const kit: Loadout = [M4A1, MARK23, M67, M67, HE_GRENADE];
    expect(bansKit(kit, bans([M4A1]), ARMS, 'seal')).toEqual([ITEM.M4_203, MARK23, ITEM.M203, ITEM.M203_FRAG, HE_GRENADE]);
    // the finished kit under the limit: the HE the one lethal slot 3 allows, nothing emptied by the fill
    expect(bansKit(kit, bans([M4A1], 3), ARMS, 'seal')).toEqual([ITEM.M4_203, MARK23, ITEM.M203, ITEM.M203_FRAG, HE_GRENADE]);
    // a single-slot launcher's own round in slot 2 alone (the MGL, `launcherFill`): every rifle and SMG banned, the MGL next
    const mgl = new Map<string, number>([['Enable_mglmk1', 9], ['Enable_frag', 9], ['Enable_HEgren', 9], ['Enable_smoke', 9]]);
    expect(bansKit(kit, bans([M4A1]), mgl, 'seal')).toEqual([ITEM.MGL, MARK23, ITEM.M203_FRAG, M67, HE_GRENADE]);
    // no bans, the limit at its default: the same kit, untouched
    expect(bansKit(kit, NO_BANS, ARMS, 'seal')).toBe(kit);
  });

  it('the grenade limit: a lethal grenade (M67 or HE) past the limit\'s slots gives way to the next item that is not one, the first kept; 9 keeps all three', () => {
    const two: Loadout = [M4A1, MARK23, M67, SMOKE, HE_GRENADE];
    const three: Loadout = [M4A1, MARK23, M67, HE_GRENADE, M67];
    expect(bansKit(two, bans([], 6), ARMS, 'seal')).toBe(two);
    expect(bansKit(two, bans([], 3), ARMS, 'seal')).toEqual([M4A1, MARK23, M67, SMOKE, SMOKE]);
    expect(bansKit(three, bans([], 9), ARMS, 'seal')).toBe(three);
    expect(bansKit(three, bans([], 6), ARMS, 'seal')).toEqual([M4A1, MARK23, M67, HE_GRENADE, SMOKE]);
    expect(bansKit(three, bans([], 3), ARMS, 'seal')).toEqual([M4A1, MARK23, M67, SMOKE, SMOKE]);
    // a ban first (the M67s become HEs), then the limit over the kit it left
    expect(bansKit(three, bans([M67], 3), ARMS, 'seal')).toEqual([M4A1, MARK23, SMOKE, HE_GRENADE, SMOKE]);
    expect(lethalOver(three, bans([], 6))).toBe(1);
    expect(lethalOver(two, bans([], 6))).toBe(0);
  });

  it('an equipment slot the bans or the limit empty is filled: a grenade while the limit has room, else the next allowed item', () => {
    const filled = (out: readonly number[], b: ReturnType<typeof bans>) => {
      for (const i of [2, 3, 4]) {
        expect(out[i], `slot ${i} of ${out.join(',')}`).not.toBe(EMPTY_ITEM);
        expect(b.items.includes(out[i]!), `slot ${i} banned`).toBe(false);
      }
      expect(out.filter((id) => id === M67 || id === HE_GRENADE).length * LETHAL_GRENADE_SLOT).toBeLessThanOrEqual(b.grenades);
    };
    const two: Loadout = [M4A1, MARK23, M67, SMOKE, HE_GRENADE];
    const three: Loadout = [M4A1, MARK23, M67, HE_GRENADE, M67];
    for (const b of [bans([], 3), bans([], 6), bans([M67], 3), bans([M67, HE_GRENADE]), bans([SMOKE], 3)]) {
      filled(bansKit(two, b, ARMS, 'seal'), b);
      filled(bansKit(three, b, ARMS, 'seal'), b);
    }
    // the limit at 3: the HE past it becomes a grenade that is not lethal (the smoke), not nothing
    expect(bansKit(two, bans([], 3), ARMS, 'seal')[4]).not.toBe(EMPTY_ITEM);
    // the LAW banned (no other launcher of one slot): its slot and its round's take other equipment
    filled(bansKit([M4A1, MARK23, M67, ITEM.LAW, ITEM.LAW_HEAT], bans([ITEM.LAW]), ARMS, 'seal'), bans([ITEM.LAW]));
    // the order (asked by the authoring seat: "ammo or a grenade not flashbangs at first"; OPEN for the owner, research 463 §8): a lethal grenade while the limit has room,
    // the 2X AMMO, the smoke, the rest of the scroll, the flashbang last
    const WIDE = new Map([...ARMS, ['Enable_2xammo', 9], ['Enable_flash', 9]]);
    expect(bansKit(two, bans([SMOKE]), WIDE, 'seal')).toEqual([M4A1, MARK23, M67, M67, HE_GRENADE]);                 // room at 9: a FRAG
    expect(bansKit(two, bans([SMOKE], 6), WIDE, 'seal')).toEqual([M4A1, MARK23, M67, ITEM.DOUBLE_AMMO, HE_GRENADE]);  // none at 6: the 2X AMMO
    expect(bansKit(three, bans([], 3), WIDE, 'seal')).toEqual([M4A1, MARK23, M67, ITEM.DOUBLE_AMMO, SMOKE]);          // the ammo once, then smoke
    expect(bansKit(three, bans([SMOKE, CLAYMORE, ITEM.PMN, ITEM.DOUBLE_AMMO], 3), WIDE, 'seal')[3]).toBe(123);          // only then the flashbang
    // nothing the valves admit: the slot stays empty (there is nothing to give)
    expect(bansKit([M4A1, MARK23, M67, SMOKE, HE_GRENADE], bans([], 3), new Map([['Enable_frag', 9]]), 'seal')[4]).toBe(EMPTY_ITEM);
  });

  it('a pick past the limit is refused; replacing a lethal slot with another, or picking anything else, is not', () => {
    const one: Loadout = [M4A1, MARK23, M67, SMOKE, ITEM.DOUBLE_AMMO];
    expect(grenadeCapAllows(one, 3, HE_GRENADE, bans([], 3))).toBe(false);
    expect(grenadeCapAllows(one, 2, HE_GRENADE, bans([], 3))).toBe(true);   // the lethal slot itself
    expect(grenadeCapAllows(one, 3, 123, bans([], 3))).toBe(true);          // a flashbang is not lethal
    expect(grenadeCapAllows(one, 3, HE_GRENADE, bans([], 6))).toBe(true);
    expect(grenadeCapAllows([M4A1, MARK23, M67, HE_GRENADE, SMOKE], 4, M67, bans([], 6))).toBe(false);
    expect(grenadeCapAllows([M4A1, MARK23, M67, HE_GRENADE, SMOKE], 4, M67, NO_BANS)).toBe(true);
  });

  // B355 (ROOM-BANS-REFILL): `pick` refills a leaving sniper's thermal scope from the file's order, the M67 first.
  it('what a pick refilled past the limit takes the fill\'s next item, as picks of its own; the default limit and the player\'s own grenade add none', () => {
    const items = [[M4A1, 'M4A1'], [102, 'M40A1'], [MARK23, 'Mark 23'], [M67, 'M67'], [HE_GRENADE, 'HE'], [SMOKE, 'AN-M8'], [ITEM.DOUBLE_AMMO, '2X'], [ITEM.THERMAL, 'Scope']] as const;
    const arsenal = arsenalOf(['ZAMMO', [], 'ZWEAPON', items.map(([id, name]) => ['InternalName', [name], 'ID', [String(id)], 'AMMO_TYPES', []])]);
    const v = new Map([['Enable_m4Acarbine', 9], ['Enable_remington700', 9], ['Enable_Mark23', 9], ['Enable_frag', 9], ['Enable_HEgren', 9], ['Enable_smoke', 9],
      ['Enable_2xammo', 9], ['Enable_ThermScope', 9]]);
    const swap = (kit: Loadout, slot: number, id: number, b: RoomBans, valves = v) => pickWithinLimit(arsenal, valves, 'seal', kit, slot, id, b);
    const scoped: Loadout = [102, MARK23, M67, SMOKE, ITEM.THERMAL];
    expect(swap(scoped, 0, M4A1, bans([], 3))).toMatchObject({ loadout: [M4A1, MARK23, M67, SMOKE, ITEM.DOUBLE_AMMO], picks: [{ slot: 0, id: M4A1 }, { slot: 4, id: ITEM.DOUBLE_AMMO }] });
    const two: Loadout = [102, MARK23, M67, HE_GRENADE, ITEM.THERMAL];
    expect(swap(two, 0, M4A1, bans([], 6)).loadout).toEqual([M4A1, MARK23, M67, HE_GRENADE, ITEM.DOUBLE_AMMO]);
    // the 2X AMMO carried already: the smoke, the fill's next
    expect(swap([102, MARK23, M67, ITEM.DOUBLE_AMMO, ITEM.THERMAL], 0, M4A1, bans([], 3)).loadout).toEqual([M4A1, MARK23, M67, ITEM.DOUBLE_AMMO, SMOKE]);
    // room left under the limit, or no limit: the pick alone, the original's M67
    for (const b of [NO_BANS, bans([], 6)]) expect(swap(scoped, 0, M4A1, b)).toEqual({ ...pick(arsenal, v, 'seal', scoped, 0, M4A1), valves: undefined, picks: [{ slot: 0, id: M4A1 }] });
    expect(swap(two, 0, M4A1, NO_BANS)).toMatchObject({ loadout: [M4A1, MARK23, M67, HE_GRENADE, M67], picks: [{ slot: 0, id: M4A1 }] });
    // the player's own grenade past the limit: nothing added, the room refuses it
    expect(swap(scoped, 4, HE_GRENADE, bans([], 3))).toMatchObject({ loadout: [102, MARK23, M67, SMOKE, HE_GRENADE], picks: [{ slot: 4, id: HE_GRENADE }] });
    // nothing else to give the slot: the pick alone, for the room to refuse
    const bare = new Map([...v, ['Enable_smoke', 0], ['Enable_2xammo', 0]]);
    expect(swap(scoped, 0, M4A1, bans([], 3), bare).picks).toEqual([{ slot: 0, id: M4A1 }]);
  });

  it('a kit whose primary a ban emptied asks for one before it deploys; a preset\'s own empty primary, or no bans, does not', () => {
    expect(needsPrimary([EMPTY_ITEM, P228, M67, CLAYMORE, HE_GRENADE], bans([SA80]))).toBe(true);
    expect(needsPrimary([M4A1, P228, M67, CLAYMORE, HE_GRENADE], bans([SA80]))).toBe(false);
    expect(needsPrimary([FULL_SLOT, P228, 123, SMOKE, FULL_SLOT], bans([SA80]))).toBe(false);   // Pistols only's kit
    expect(needsPrimary([EMPTY_ITEM, P228, M67, CLAYMORE, HE_GRENADE], bans([], 3))).toBe(false);
  });
});

const ZWEAPON = fixture('RUN/ZWEAPON.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const MAPS = ['MP2', 'MP6', 'MP11', 'MP71', 'MP72'].map((stem) => [stem, fixture(`RUN/${stem}.ZDB`)] as const);
const absent = !ZWEAPON || !READERC || MAPS.some(([, b]) => !b);

describe.skipIf(absent)(`room bans against the disc${absent ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  it('the panel names each item as the ARMORY lists it: its Description, not its InternalName', () => {
    const names = armoryItemNames(readArsenal(ZWEAPON!));
    expect(names.get(83)).toBe('M3 12 GAUGE');      // InternalName JACKHAMMER
    expect(names.get(66)).toBe('RA-14');            // KBP OTs-14 Groza
    expect(names.get(68)).toBe('STG 77');           // Steyr Aug
    expect(names.get(64)).toBe('IW-80 A2');         // SA-80 A2
    expect(names.get(104)).toBe('SASR');            // Dragunov
    expect(names.get(145)).toBe('AT-4');            // LAW
    expect(names.get(121)).toBe('FRAG');            // M67
    expect(names.get(126)).toBe('HE GRENADE');
    expect(names.get(194)).toBe('2X AMMO');
    for (const id of BANNABLE_ITEMS) expect(names.get(id), `item ${id}`).toBeTruthy();
  });

  it('a lethal grenade slot holds LETHAL_GRENADE_SLOT: the M67\'s and the HE\'s Ammo_Capacity (ZWEAPON.ZAR)', () => {
    const zar = Zar.parse(ZWEAPON!);
    const key = zar.root.children.find((k) => /zweapon\.rdr$/i.test(k.name)) ?? zar.find('zweapon.rdr');
    const script = parseRdr(zar.data(key!));
    expect(throwableRecord(script, 'M67').capacity).toBe(LETHAL_GRENADE_SLOT);
    expect(throwableRecord(script, 'HE').capacity).toBe(LETHAL_GRENADE_SLOT);
    const arsenal = readArsenal(ZWEAPON!);
    expect(arsenal.items.get(M67)?.name).toBe('M67');
    expect(arsenal.items.get(HE_GRENADE)?.name).toBe('HE');
    for (const id of BANNABLE_ITEMS) expect(arsenal.items.has(id), `item ${id} on the disc`).toBe(true);
  });

  it('every type\'s own kit on the fixture maps, everything banned and the limit at 3: its pistol kept, nothing banned, one lethal slot at most', () => {
    const arsenal = readArsenal(ZWEAPON!);
    const rc = Zar.parse(READERC!);
    const character = parseRdr(rc.data(rc.find('character.rdr')!));
    const all = bans([...BANNABLE_ITEMS], 3), cap = bans([], 3);
    let kits = 0, emptiedPrimaries = 0, overCap = 0, swapped = 0;
    const otherKind: string[] = [];
    for (const [stem, bytes] of MAPS) {
      const toc = parseZdb(bytes!);
      const rm = Zar.parse(zdbMember(bytes!, toc, 'READERM.ZAR'));
      const rdr = (name: string) => parseRdr(rm.data(rm.root.children.find((k) => k.name.toLowerCase() === name)!));
      const chartype = rdr('chartype.rdr'), valves = missionValves(rdr('mission.rdr'));
      const byside = mapKits(arsenal, chartype, character);
      for (const side of ['seal', 'terrorist'] as const) {
        for (const k of byside[side].slice(0, 4)) {
          kits++;
          const out = bansKit(k.loadout, all, valves, side);
          expect(out[1], `${stem} ${k.type}: the pistol`).toBe(k.loadout[1]);
          expect(out.filter((id) => bannable(id)), `${stem} ${k.type}`).toEqual([]);
          if (needsPrimary(out, all)) emptiedPrimaries++;
          if (lethalOver(k.loadout, cap) > 0) overCap++;
          expect(lethalOver(bansKit(k.loadout, cap, valves, side), cap), `${stem} ${k.type}`).toBe(0);
          // its own primary banned alone: another primary, one the map admits the side
          const own = k.loadout[0]!, one = bans([own]), swap = bansKit(k.loadout, one, valves, side)[0]!;
          expect(swap, `${stem} ${side} ${k.type}: ${own}`).not.toBe(EMPTY_ITEM);
          expect(swap, `${stem} ${side} ${k.type}`).not.toBe(own);
          expect(valveAllows(valves, side, swap), `${stem} ${side} ${k.type}: ${swap}`).toBe(true);
          swapped++;
          if (itemClass(swap) !== itemClass(own)) otherKind.push(`${stem} ${side} ${own}->${swap}`);
        }
      }
    }
    expect(kits).toBe(40);
    expect(emptiedPrimaries).toBe(40);
    expect(swapped).toBe(40);
    // the one kit with no other of its kind: the SEALs' second type's shotgun (84), the only shotgun every fixture map
    // offers the SEALs -- it becomes the next primary in the ARMORY's order (65, a rifle); every other kit keeps its kind
    expect(otherKind).toEqual(['MP2', 'MP6', 'MP11', 'MP71', 'MP72'].map((stem) => `${stem} seal 84->65`));
    expect(overCap).toBeGreaterThan(0);                         // the disc's own kits carry M67 and HE together
  });
});

// SIDE_SLOT_CORE against the whole disc: every MP map's valves, through the ARMORY's own scroll test. `SOCOM_DISC`, else skipped.
const DISC_ROOT = process.env.SOCOM_DISC && existsSync(join(process.env.SOCOM_DISC, 'RUN')) ? process.env.SOCOM_DISC : null;
describe.skipIf(DISC_ROOT === null)(`room bans: each side's core items on every MP map of the disc${DISC_ROOT === null ? ' (no SOCOM_DISC)' : ''}`, () => {
  it('SIDE_SLOT_CORE is each side\'s primaries and equipment the scroll admits on every map, all bannable', async () => {
    const source = new FsAssetSource(DISC_ROOT!);
    const maps = readdirSync(join(DISC_ROOT!, 'RUN')).filter((f) => /^MP\d+\.ZDB$/.test(f)).map((f) => f.slice(0, -4));
    expect(maps.length).toBeGreaterThan(20);
    const core: Record<string, Set<number> | null> = {};
    for (const stem of maps) {
      const d = await armoryFromDisc(source, `RUN/${stem}.ZDB`, stem, { models: false, world: true });
      const valves = d!.world!.valves;
      for (const side of ['seal', 'terrorist'] as const) {
        for (const [slot, list] of [['primary', SCROLL.primary], ['equipment', SCROLL.equipment]] as const) {
          const here = new Set((list as readonly number[]).filter((ui) => ui !== 0 && scrollAdmits(valves, side, ui)).map((ui) => ITEM_OF_UI.get(ui)!).filter(bannable));
          const k = `${side} ${slot}`;
          core[k] = core[k] ? new Set([...core[k]!].filter((id) => here.has(id))) : here;
        }
      }
    }
    for (const side of ['seal', 'terrorist'] as const) {
      for (const slot of ['primary', 'equipment'] as const) {
        expect([...core[`${side} ${slot}`]!].sort((a, b) => a - b), `${side} ${slot}`).toEqual([...SIDE_SLOT_CORE[side][slot]]);
      }
    }
  }, 120_000);

  it('every scenario: each type\'s kit on every MP map under single bans, whole kinds, and 400 mixed sets at each limit', async () => {
    const source = new FsAssetSource(DISC_ROOT!);
    const arsenal = readArsenal(new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/ZWEAPON.ZAR'))));
    const rc = Zar.parse(new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/READERC.ZAR'))));
    const character = parseRdr(rc.data(rc.find('character.rdr')!));
    let seed = 20261215;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const sets: { items: number[]; grenades: number }[] = [];
    for (const g of GRENADE_LIMITS) {
      sets.push({ items: [], grenades: g });
      for (const id of BANNABLE_ITEMS) sets.push({ items: [id], grenades: g });
      for (const cls of new Set(BANNABLE_ITEMS.map(itemClass))) sets.push({ items: BANNABLE_ITEMS.filter((id) => itemClass(id) === cls), grenades: g });
    }
    while (sets.length < 3 * (BANNABLE_ITEMS.length + 12) + 400) {
      const p = rnd();
      sets.push({ items: BANNABLE_ITEMS.filter(() => rnd() < p), grenades: GRENADE_LIMITS[Math.floor(rnd() * 3)]! });
    }
    const legal = sets.filter((x) => bansLeaveEverySlot(x.items, x.grenades)).map((x) => bans(x.items, x.grenades as 9 | 6 | 3));
    expect(legal.length).toBeGreaterThan(250);
    const problems: string[] = [];
    let kits = 0, empties = 0;
    for (const f of readdirSync(join(DISC_ROOT!, 'RUN')).filter((n) => /^MP\d+\.ZDB$/.test(n))) {
      const stem = f.slice(0, -4);
      const d = await armoryFromDisc(source, `RUN/${stem}.ZDB`, stem, { models: false, world: true });
      const valves = d!.world!.valves;
      const bytes = new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN', f)));
      const rm = Zar.parse(zdbMember(bytes, parseZdb(bytes), 'READERM.ZAR'));
      const chartype = parseRdr(rm.data(rm.root.children.find((k) => k.name.toLowerCase() === 'chartype.rdr')!));
      const byside = mapKits(arsenal, chartype, character);
      for (const side of ['seal', 'terrorist'] as const) for (const k of byside[side]) for (const b of legal) {
        kits++;
        const out = bansKit(k.loadout, b, valves, side);
        const say = (what: string) => { if (problems.length < 12) problems.push(`${stem} ${side} ${k.loadout.join(',')} -> ${out.join(',')} | bans ${b.items.join(',')} @${b.grenades}: ${what}`); };
        if (out.some((id) => b.items.includes(id))) say('a banned item');
        if (out.filter(isLethal).length * LETHAL_GRENADE_SLOT > b.grenades) say('over the limit');
        if (out[0] === EMPTY_ITEM) say('no primary');
        if (out[1] !== k.loadout[1]) say('the pistol changed');
        // a swapped primary takes what the pick rule installs with it (`launcherFill`; FUN_0023fef0 D:L89307-89313)
        if (out[0] !== k.loadout[0] && launcherFill(out[0]!).some(([s, fill]) => out[s] !== fill)) say('a launcher put in without its pick fill');
        // a slot left empty: only where nothing the ARMORY would let this player pick there is left (no item of one slot
        // the valves admit, unbanned, within the limit, that the slot takes)
        for (const i of [2, 3, 4]) {
          if (k.loadout[i] === EMPTY_ITEM || out[i] !== EMPTY_ITEM) continue;
          empties++;
          const closed = bansValves(valves, b), seen = menuValves(closed, out[0]!);
          const room = out.filter(isLethal).length * LETHAL_GRENADE_SLOT < b.grenades;
          const fits = SCROLL.equipment.filter((ui) => ui !== 0 && scrollAdmits(closed, side, ui)).map((ui) => ITEM_OF_UI.get(ui)!)
            .filter((id) => ![ITEM.SATCHEL, ITEM.LAW, ITEM.RPG7].includes(id as never) && (room || !isLethal(id)) && selectable(seen, side, out, i, id));
          if (fits.length) say(`slot ${i} empty though ${fits.join(',')} fits`);
        }
        if (bansKit(out, b, valves, side).join() !== out.join()) say('not settled: a second pass changes it');
      }
    }
    expect(problems).toEqual([]);
    expect(kits).toBeGreaterThan(40_000);
    expect(empties).toBe(0);                                    // NO-NONE: a set the panel and central take leaves no slot empty
    console.log(`ROOM-BANS scenarios: ${legal.length} ban sets, ${kits} kits, ${empties} slots left empty with nothing to give`);
  }, 300_000);

  it('the reader\'s case on MP1: the first SEAL type\'s M4A1 banned becomes the M4-203 with what the pick of it installs', async () => {
    const arsenal = readArsenal(new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/ZWEAPON.ZAR'))));
    const rc = Zar.parse(new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/READERC.ZAR'))));
    const character = parseRdr(rc.data(rc.find('character.rdr')!));
    const d = await armoryFromDisc(new FsAssetSource(DISC_ROOT!), 'RUN/MP1.ZDB', 'MP1', { models: false, world: true });
    const valves = d!.world!.valves;
    const bytes = new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/MP1.ZDB')));
    const rm = Zar.parse(zdbMember(bytes, parseZdb(bytes), 'READERM.ZAR'));
    const kit = mapKits(arsenal, parseRdr(rm.data(rm.root.children.find((k) => k.name.toLowerCase() === 'chartype.rdr')!)), character).seal[0]!.loadout;
    expect(kit[0]).toBe(M4A1);
    const b = bans([M4A1]), out = bansKit(kit, b, valves, 'seal');
    expect(out[0]).toBe(ITEM.M4_203);
    // the shared pick from the type's kit (FUN_0023fef0 D:L89307-89313): the same M203 and FRAG in slots 2 and 3
    const viaPick = pick(arsenal, bansValves(valves, b), 'seal', kit, 0, ITEM.M4_203).loadout;
    expect([out[2], out[3]]).toEqual([ITEM.M203, ITEM.M203_FRAG]);
    expect([out[2], out[3]]).toEqual([viaPick[2], viaPick[3]]);
    expect(out[1]).toBe(kit[1]);
  }, 120_000);

  // The readers of ac55727a25 (their probe: 756 of 3,024 such records past the limit on the page): with the M4A1 banned
  // the type's kit is an M4-203 kit, and a stored record naming another primary auto-fills the launcher's slots. The room
  // reads the record with the same context (`Room.storedProfile`: the swapped kits, the closed valves) and spawns the
  // type's own kit past the limit; the page's read (`readProfile`, the ARMORY's opening) must show that kit, never one
  // past the limit, and whatever it shows the room's replay reaches.
  it('the readers\' MP1 case: SEAL type 1 under the M4A1\'s ban at the limit 3 -- every stored record reads within the limit, as the room spawns it', async () => {
    const arsenal = readArsenal(new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/ZWEAPON.ZAR'))));
    const rc = Zar.parse(new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/READERC.ZAR'))));
    const character = parseRdr(rc.data(rc.find('character.rdr')!));
    const d = await armoryFromDisc(new FsAssetSource(DISC_ROOT!), 'RUN/MP1.ZDB', 'MP1', { models: false, world: true });
    const valves = d!.world!.valves;
    const bytes = new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/MP1.ZDB')));
    const rm = Zar.parse(zdbMember(bytes, parseZdb(bytes), 'READERM.ZAR'));
    const kits = mapKits(arsenal, parseRdr(rm.data(rm.root.children.find((k) => k.name.toLowerCase() === 'chartype.rdr')!)), character).seal;
    const b = bans([M4A1], 3);
    const ctx: ArmoryContext = {
      arsenal, valves: bansValves(valves, b), side: 'seal', kits: kits.map((k) => bansKit(k.loadout, b, valves, 'seal')),
      fourthOpen: true, eqLimit: 0, comeFromLan: false, bans: b,
    };
    const base = ctx.kits[0]!;
    expect(base[0]).toBe(ITEM.M4_203);
    const primaries = SCROLL.primary.filter((ui) => ui !== 0 && scrollAdmits(valves, 'seal', ui));
    const equipment = [M67, HE_GRENADE, SMOKE, 123, ITEM.DOUBLE_AMMO].map(uiOf);
    const problems: string[] = [];
    let records = 0, own = 0;
    for (const p of primaries) for (const e2 of equipment) for (const e3 of equipment) for (const e4 of equipment) {
      const items = [p, uiOf(base[1]!), e2, e3, e4] as [number, number, number, number, number];
      const page = readProfile(ctx, { charSet: 1, items, valid: true })!;
      records++;
      if (lethalOver(page.kit, b) > 0) { if (problems.length < 8) problems.push(`${items.join(',')} -> ${page.kit.join(',')}`); continue; }
      // the room keeps the picks within the limit and replays them from the same type's kit (its `loadout` path)
      const replay = applyPicks(arsenal, ctx.valves, 'seal', base, page.picks);
      if ('refused' in replay || replay.loadout.join() !== page.kit.join()) problems.push(`${items.join(',')}: the picks do not reach ${page.kit.join(',')}`);
      if (page.kit.join() === base.join() && ITEM_OF_UI.get(p) !== base[0]) own++;
    }
    expect(problems).toEqual([]);
    expect(records).toBeGreaterThan(1000);
    expect(own).toBeGreaterThan(0);                              // the type's own kit shown where the record went past the limit
    console.log(`ROOM-BANS stored records (MP1, SEAL 1, M4A1 banned, limit 3): ${records} records, ${own} read as the type's own kit`);
  }, 120_000);

  // B355: every sniper with the thermal scope, changed for every other primary. Before the refill's rule the room refused
  // 2,284 of the limit 6's and 9,632 of the limit 3's (research 463 section 5).
  it('every sniper with the thermal scope on every MP map changes for any primary at each limit: the room\'s replay takes the list; at 9 it is the pick alone', () => {
    const arsenal = readArsenal(new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/ZWEAPON.ZAR'))));
    const readerc = new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/READERC.ZAR')));
    const primaries = arsenal.order.filter((id) => slotKindOf(id) === 'primary'), snipers = primaries.filter((id) => itemClass(id) === 'sniper');
    const problems: string[] = [];
    const swaps = { 9: 0, 6: 0, 3: 0 }, refilled = { 9: 0, 6: 0, 3: 0 };
    for (const f of readdirSync(join(DISC_ROOT!, 'RUN')).filter((n) => /^MP\d+\.ZDB$/.test(n))) {
      const m = readMapArsenal(arsenal, new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN', f))), readerc);
      for (const side of ['seal', 'terrorist'] as const) for (const k of m.kits[side]) for (const grenades of GRENADE_LIMITS) for (const sniper of snipers) {
        const b = bans([], grenades), base = bansKit(k.loadout, b, m.valves, side);
        if (base[0] !== sniper && !selectable(menuValves(m.valves, base[0]), side, base, 0, sniper)) continue;
        const first = base[0] === sniper ? { loadout: base, remembered: undefined, picks: [] } : pickWithinLimit(arsenal, m.valves, side, base, 0, sniper, b);
        for (const slot of [2, 3, 4]) {
          const seen = menuValves(m.valves, sniper);
          if (slotLocked(seen, side, first.loadout, slot) || !selectable(seen, side, first.loadout, slot, ITEM.THERMAL)) continue;   // a locked slot is not the menu's to change (MP61's)
          const scoped = pickWithinLimit(arsenal, m.valves, side, first.loadout, slot, ITEM.THERMAL, b, first.remembered);
          if (lethalOver(scoped.loadout, b) > 0) continue;
          for (const id of primaries) {
            if (id === sniper || !selectable(seen, side, scoped.loadout, 0, id)) continue;
            const to = pickWithinLimit(arsenal, m.valves, side, scoped.loadout, 0, id, b, scoped.remembered);
            swaps[grenades]++;
            if (to.picks.length > 1) refilled[grenades]++;
            const room = applyPicks(arsenal, m.valves, side, base, [...first.picks, ...scoped.picks, ...to.picks]);
            const bad = 'refused' in room ? `refused ${room.refused}` : room.loadout.join() !== to.loadout.join() ? `the room holds ${room.loadout.join()}`
              : lethalOver(room.loadout, b) > 0 ? 'past the limit' : null;
            if (bad && problems.length < 12) problems.push(`${f} ${side} @${grenades} ${scoped.loadout.join()} -> ${to.loadout.join()}: ${bad}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(swaps[9]).toBeGreaterThan(10_000);
    expect(refilled[9]).toBe(0);
    expect(Math.min(refilled[6], refilled[3])).toBeGreaterThan(0);
    console.log(`ROOM-BANS-REFILL (every MP map): swaps ${JSON.stringify(swaps)}, refilled within the limit ${JSON.stringify(refilled)}`);
  }, 120_000);

  it('every bannable item is offered on some MP map; OFFLINE_ONLY_ITEMS on none, for either side, nor in any type\'s kit', async () => {
    const source = new FsAssetSource(DISC_ROOT!);
    const arsenal = readArsenal(new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/ZWEAPON.ZAR'))));
    const rc = Zar.parse(new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN/READERC.ZAR'))));
    const character = parseRdr(rc.data(rc.find('character.rdr')!));
    const offered = new Set<number>(), carried = new Set<number>();
    for (const f of readdirSync(join(DISC_ROOT!, 'RUN')).filter((n) => /^MP\d+\.ZDB$/.test(n))) {
      const stem = f.slice(0, -4);
      const d = await armoryFromDisc(source, `RUN/${stem}.ZDB`, stem, { models: false, world: true });
      for (const side of ['seal', 'terrorist'] as const) {
        for (const ui of [...SCROLL.primary, ...SCROLL.equipment]) if (ui !== 0 && scrollAdmits(d!.world!.valves, side, ui)) offered.add(ITEM_OF_UI.get(ui)!);
      }
      const bytes = new Uint8Array(readFileSync(join(DISC_ROOT!, 'RUN', f)));
      const rm = Zar.parse(zdbMember(bytes, parseZdb(bytes), 'READERM.ZAR'));
      const chartype = parseRdr(rm.data(rm.root.children.find((k) => k.name.toLowerCase() === 'chartype.rdr')!));
      const kits = mapKits(arsenal, chartype, character);
      for (const side of ['seal', 'terrorist'] as const) for (const k of kits[side]) for (const id of k.loadout) carried.add(id);
    }
    expect(BANNABLE_ITEMS.filter((id) => !offered.has(id))).toEqual([]);
    expect([...OFFLINE_ONLY_ITEMS].filter((id) => offered.has(id) || carried.has(id))).toEqual([]);
  }, 120_000);
});
