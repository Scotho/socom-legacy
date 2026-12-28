import { Zar, parseRdr, rdrGet, parseZdb, zdbMember, type RdrNode } from '@s2u/archive';
import { UNITS_PER_METRE, parsedFireWait, weaponRecord, weaponStances, type WeaponRecord, type WeaponStance, type WeaponStanceName } from './weapons';
import { throwableRecord, type ThrowableRecord } from './projectile';

/**
 * The arsenal (web sprint 4, M2; research 94 part 1): every item a multiplayer SEAL or Terrorist may carry, what each
 * side may pick on a map, the character types' kits, and the in-game weapon select's rules -- one module the page, the
 * page's own match (`net/loopback.ts`) and the match server read, built from the disc at run time (no game table is
 * baked here: the constants below are the game's *code*, each with its function and line).
 *
 * - **An item** is a `zweapon.rdr` `ZWEAPON` record; its `ID` is the item id (`EQUIP_ITEM`, record `+0x7c`, parser
 *   `FUN_003cda30` L322435). Its **class is its id range** (`FUN_003d1a60` L324331-324352), not a key (R94.6); its
 *   **slot kind** follows: primary = SMG, rifle, shotgun, MG, sniper, grenade launcher (`FUN_003d1d10` L324404),
 *   secondary = pistol (`FUN_003d1ce0` L324392), equipment = everything else, the LAW and RPG-7 included.
 * - **Each side's arsenal** is the map's `READERM.ZAR/mission.rdr` `Valves`: `Enable_<x>` with a mask, **1 SEALs, 8
 *   Terrorists**, read through the game's own id-to-valve map `FUN_003cf1f0` (L322760-322968, `VALVE_OF_ITEM`) by an
 *   exact, case-sensitive name (`FUN_00351ef0` L250997: `strcmp`); no valve, not selectable (§A2, §A3). **16 / 32 lock
 *   C4** in a SEAL's / a Terrorist's kit (`FUN_0023e910` L88527-88545; R94.5).
 * - **The kit** is five slots -- primary, secondary, equipment 1-3 -- the character type's `default_weapons`
 *   (`character.rdr`, resolved through its `name : base` inheritance), given at the spawn as the game gives it, never
 *   checked against the valves (R94.7; MP6 SEAL 4 carries the Terrorist-only 226).
 * - **A pick** follows the in-game menu's code: `selectable` is `FUN_0023c390` (L87358-87487), `slotLocked`
 *   `FUN_0023e910`, `pick` `FUN_0023fef0` (L89138-89323) with `FUN_0023eca0` (L88610-89136) undoing what the old item
 *   brought; `applyPicks` is the server's replay of the menu's picks through the same rules (W4.R6).
 *
 * The one divergence, named: the game's launcher-ammo refill (`FUN_0023b9b0`/`FUN_0023bc50`) tests the side inverted
 * (`player_team == 0 -> 8`, the MIPS at 0x23bbdc); this module refills from the player's own side, as the list itself
 * does -- `INGAME_AUTOFILL_SIDE_READING` (research 94 §A5.4, R94.4). r0004 (OT.R97) turns the mask the right way in the
 * put-back only (r4 0x2d3cd0's 0x2d3f4c-0x2d3f58) and keeps it inverted in the walk (r4 0x2d3fc0's 0x2d41fc-0x2d4208).
 *
 * The remembered put-back (R4P-221, LATER 616; research 378 §11): a launcher primary coming in remembers what it
 * displaces (`Remembered`, the kit's `+0x1530`/`+0x1531`, r0001 `FUN_0023fef0` D:L89203-89316) and, when it leaves,
 * gives it back (r0001 `FUN_0023eca0` D:L88638-88653; r0004 `FUN_002d25e0`) through r0004's carry-once helper
 * (`FUN_002d3cd0`, `putBackItem`), so a grenade comes back a grenade and a carried mine is never given twice -- r0004's
 * outcome for the double mines (research 378 §3). Proven for the M4A1-M203 by capture Q221-PC2. The ARMORY's own copy
 * (`FUN_00283170` / r0004 `FUN_00284480`) is the same pick here (`ARMORY_RULES_READING`, viewer `armoryState.ts`).
 */

/** An empty slot (`EQUIP_NONE`, id 255) and the second slot a cost-2 item fills (`FULL_SLOT`, id 254). */
export const EMPTY_ITEM = 255;
export const FULL_SLOT = 254;
/** The items the rules name by id (research 94 §A1). */
export const ITEM = {
  M203: 141, MGL: 142, M79: 143, LAW: 145, RPG7: 146, C4: 151, SATCHEL: 152, CLAYMORE: 153, PMN: 158, BACKBLAST: 159,
  M203_FRAG: 175, GL_FRAG: 179, F2000_FRAG: 183, LAW_HEAT: 185, RPG_ROUND: 186,
  DETONATOR: 193, DOUBLE_AMMO: 194, THERMAL: 195, M16_203: 52, M4_203: 61, F2000: 63,
} as const;

/**
 * `FUN_003cf1f0` (L322760-322968): an item id to the name of the valve that enables it. 68 cases, 67 names (the RPG-7
 * and its round share `Enable_RPG`); 124 `Enable_phos` and 172 `Enable_203ILL` name no record. The names are the code's
 * strings, read from the retail ELF (research 94 §A2).
 */
export const VALVE_OF_ITEM: ReadonlyMap<number, string> = new Map([
  [4, 'Enable_fiveseven'], [5, 'Enable_beretta_m9'], [6, 'Enable_Sig226'], [7, 'Enable_desert_eagle'], [8, 'Enable_HkP9s'],
  [12, 'Enable_P228'], [13, 'Enable_SR1_Gyurza'], [14, 'Enable_glock18'], [15, 'Enable_Mark23'], [16, 'Enable_mark23sd'],
  [31, 'Enable_mp5'], [33, 'Enable_mp5sd'], [34, 'Enable_FNP'], [37, 'Enable_uzi'], [38, 'Enable_MP5K'],
  [51, 'Enable_M16'], [52, 'Enable_M16203'], [54, 'Enable_m4Acarbine'], [57, 'Enablesig_commando'], [58, 'Enable_ak47'],
  [59, 'Enable_aks74'], [60, 'Enable_m14_gun'], [61, 'Enable_m4Acarbine_203'], [62, 'Enable_M4A1_SD'], [63, 'Enable_F2000'],
  [64, 'Enable_SA-80'], [65, 'Enable_AK105'], [66, 'Enable_OC14'], [67, 'Enable_552SD'], [68, 'Enable_STEYR'],
  [81, 'Enable_spas'], [83, 'Enable_jack'], [84, 'Enable_870'], [91, 'Enable_m60e'], [92, 'Enable_m63a'],
  [101, 'Enable_barret_lightm82A1'], [102, 'Enable_remington700'], [103, 'Enable_EquipmcmillanM87'], [104, 'Enable_Dragonov'],
  [105, 'Enable_stoner_sr25_SD'], [106, 'Enable_stoner_sr25'], [121, 'Enable_frag'], [122, 'Enable_smoke'], [123, 'Enable_flash'],
  [124, 'Enable_phos'], [126, 'Enable_HEgren'], [127, 'Enable_red_smoke'], [142, 'Enable_mglmk1'], [143, 'Enable_m79'],
  [145, 'Enable_LAW'], [146, 'Enable_RPG'], [151, 'Enable_c4'], [152, 'Enable_satchel'], [153, 'Enable_claymore'],
  [158, 'Enable_pmn'], [171, 'Enable_203HE'], [172, 'Enable_203ILL'], [173, 'Enable_203SMK'], [175, 'Enable_203FRAG'],
  [176, 'Enable_GLHE'], [178, 'Enable_GLSMK'], [179, 'Enable_GLFRAG'], [181, 'Enable_F2000HE'], [182, 'Enable_F2000SMK'],
  [183, 'Enable_F2000FRAG'], [186, 'Enable_RPG'], [194, 'Enable_2xammo'], [195, 'Enable_ThermScope'],
]);

/** The launcher-round valve groups the menu rewrites (`FUN_00240e60` L89585, `FUN_0023fef0` L89205-89300). */
const ROUND_VALVES = {
  m203: ['Enable_203HE', 'Enable_203SMK', 'Enable_203FRAG'],
  gl: ['Enable_GLHE', 'Enable_GLSMK', 'Enable_GLFRAG'],
  f2000: ['Enable_F2000HE', 'Enable_F2000SMK', 'Enable_F2000FRAG'],
} as const;

export type ItemClass =
  | 'pistol' | 'smg' | 'rifle' | 'shotgun' | 'mg' | 'sniper' | 'grenade' | 'grenadeLauncher' | 'rocketLauncher'
  | 'explosive' | 'launcherRound' | 'rocketRound' | 'gear' | 'armour' | 'turret' | 'turret2' | 'internal';

/** `FUN_003d1a60` (L324331-324352): the id ranges, first id of each class to its last. */
const CLASS_RANGES: readonly (readonly [number, number, ItemClass])[] = [
  [4, 30, 'pistol'], [31, 50, 'smg'], [51, 80, 'rifle'], [81, 90, 'shotgun'], [91, 100, 'mg'], [101, 120, 'sniper'],
  [121, 140, 'grenade'], [141, 144, 'grenadeLauncher'], [145, 150, 'rocketLauncher'], [151, 170, 'explosive'],
  [171, 184, 'launcherRound'], [185, 189, 'rocketRound'], [190, 200, 'gear'], [201, 204, 'armour'], [205, 229, 'turret'], [230, 253, 'turret2'],
];

/** An item's class by its id range (`FUN_003d1a60`); anything else is internal (0xfe). */
export function itemClass(id: number): ItemClass {
  for (const [lo, hi, c] of CLASS_RANGES) if (id >= lo && id <= hi) return c;
  return 'internal';
}

/**
 * HIT_STAT_CLASSES_READING (R4P-105; research 216 s9; reading, pending review): the classes whose projectile counts no
 * hit -- r0004 0x3f2670 takes the class of the projectile's own record's item id (`+0x7c` through 0x3f3cb0, r0001's
 * `FUN_003d1a60`, `itemClass`) and answers 0 for 0x79 (121, the thrown items) and 0xab (171, the launched rounds), 1
 * for everything else; its three callers (0x5a7774, 0x5a7c2c, 0x5ab858) skip the hit (0x54a2c0) and the times-hit
 * (0x549710) behind it, the part's damage applied either way. The rockets (0xb9, 185-189) still count. New in r0004:
 * r0001's three sites count every projectile's first body.
 */
export const HIT_STAT_CLASSES_READING: ReadonlySet<ItemClass> = new Set<ItemClass>(['grenade', 'launcherRound']);

/** Whether a projectile whose own record is item `id` counts a hit on the body it meets (r0004 0x3f2670). */
export function countsHit(id: number): boolean {
  return !HIT_STAT_CLASSES_READING.has(itemClass(id));
}

export type SlotKind = 'primary' | 'secondary' | 'equipment';
const PRIMARY_CLASSES: ReadonlySet<ItemClass> = new Set(['smg', 'rifle', 'shotgun', 'mg', 'sniper', 'grenadeLauncher']);

/** The slot an item goes in: `FUN_003d1d10` primary, `FUN_003d1ce0` secondary, else equipment (L87372-87389). */
export function slotKindOf(id: number): SlotKind {
  const c = itemClass(id);
  return PRIMARY_CLASSES.has(c) ? 'primary' : c === 'pistol' ? 'secondary' : 'equipment';
}

/**
 * M203-FIRE-SOUND (issue #285; research 94 §C4.5): the item whose fire sound and fire zAnim a launched round's release
 * plays (`FUN_005c5340`). The M203 rounds (171-175), the F2000's (181-183) and the MGL turret's class 230 take the M203
 * item's record, 141 (D:L479422-479426); every other round the carrier `FUN_005c67d0` finds in the kit, its slots in
 * order (D:L479676-479708): a launcher round's first item of the primary classes (`FUN_003d1d10`, `slotKindOf`'s
 * 'primary'), a rocket's first rocket launcher (`FUN_003d1cb0`). The original first takes the selected slot's record
 * (`FUN_005c6600`, D:L479674-479676) and searches only when that slot holds a launched round, and a search that finds
 * nothing returns slot -1's dword (D:L479690, D:L479704-479708); under the kit's rules every reachable case gives the
 * same answer as this search, so that branch is unreachable here. Null when the kit holds no carrier (the port's, for
 * that unreachable branch), when the kit is not known (`kit` null) for a round that needs it, and for anything that is
 * not a launched round (a hand grenade's release plays its own record's).
 */
export function launchReportItem(roundId: number, kit: readonly number[] | null): number | null {
  const cls = itemClass(roundId);
  if ((roundId >= 171 && roundId <= 175) || (roundId >= 181 && roundId <= 183) || cls === 'turret2') return ITEM.M203;
  if (cls !== 'launcherRound' && cls !== 'rocketRound') return null;
  const carrier = cls === 'rocketRound' ? (id: number) => itemClass(id) === 'rocketLauncher' : (id: number) => slotKindOf(id) === 'primary';
  return kit?.find(carrier) ?? null;
}

/** The kind of each of the five kit slots (the menu's slot 0 primary, 1 secondary, 2-4 equipment). */
export function slotKind(slot: number): SlotKind {
  return slot === 0 ? 'primary' : slot === 1 ? 'secondary' : 'equipment';
}

/** The classes 2X doubles (`FUN_005c75f0` L480215-480250; research 94 §A7). */
export const DOUBLED_CLASSES: ReadonlySet<ItemClass> = new Set(['pistol', 'smg', 'rifle', 'shotgun', 'mg', 'sniper']);

export type Side = 'seal' | 'terrorist';
/** The side bits of a valve (`FUN_0023c390` L87468-87476) and the C4 lock bits (`FUN_0023e910` L88527-88545). */
export const SIDE_BIT: Readonly<Record<Side, number>> = { seal: 1, terrorist: 8 };
export const LOCK_BIT: Readonly<Record<Side, number>> = { seal: 16, terrorist: 32 };

/** A kit: five item ids, slot order; `EMPTY_ITEM` for none. */
export type Loadout = readonly [number, number, number, number, number];

/**
 * An item as the arsenal needs it: the record's names, class, model and icon, and the rare keys research 94 part 3
 * reads in code (their members and defaults: the parser `FUN_003cda30` L322377-322620). Ranges and speeds are in world
 * units (x `UNITS_PER_METRE`, `DAT_003dfe10`), times in seconds.
 */
export interface ArsenalItem {
  id: number;
  /** `InternalName` -- the key `character.rdr` kits and `weaponRecord` use. */
  name: string;
  /** `DisplayName` -- what the menu and the kill line show (research 91 §10). */
  displayName: string;
  /**
   * `Description` -- what the ARMORY lists (FRAG, HE GRENADE where `DisplayName` says M67, HE): the parser keeps it at
   * the item's +0xc (`FUN_003d2ac0`, read at L322176-322180) and `FUN_002af190` (L153580-153640) writes it, through
   * `FUN_003d2820`, into each column's `CharN...Descr` UIVARs (research 95 §2.7). Absent: the `DisplayName`.
   */
  description: string;
  cls: ItemClass;
  kind: SlotKind;
  /** `ModelName` (`NONE`/absent -> null: 2X, the M203, the thermal scope have none). */
  model: string | null;
  icon: string | null;
  /** The first `AMMO_TYPES` round, by name and `ZAMMO` id (null: the LAW, the RPG-7 -- their round is an item). */
  ammo: string | null;
  ammoId: number | null;
  magazine: number;
  mags: number;
  /**
   * `FireWait` (`+0x50`, default 0.1: research 84 §1's key table): the seconds between uses (the Detonator's 0.1). Taken
   * through `parsedFireWait`, the step `weaponRecord` takes (R4B-06, R4B-01's follow-up): the M60E3's is r0004's 0.16.
   */
  fireWait: number;
  /** `SlotCost` (`+0x27c`, default 1): 2 takes a second equipment slot (LAW, RPG-7, Satchel). */
  slotCost: number;
  /** `ReloadTime` (`+0x54`, default 0): the standing reload clip is stretched to it (`FUN_005a82e0`). */
  reloadTime: number;
  /** `ReloadDelay` (`+0x5c`, default 0.01): the lock before a reload lands (`FUN_005c32b0`). */
  reloadDelay: number;
  /** `ReloadAfterShot` (`+0x58`): a bolt or pump -- the lock after each round (`FUN_005c5340` L479329-479343). */
  reloadAfterShot: boolean;
  /** `ReloadDelayAfterShot` (`+0x60`, default 0.01): that lock (the 870's key is misspelt on the disc: 0.01, R94.12). */
  reloadDelayAfterShot: number;
  /** `ArmingDistance` (`+0x68`) x10: a launched round hitting nearer its launch point is a dud (`FUN_003c8920`). */
  armingDistance: number;
  /** `HasBackblast` (`+0xd5`): each shot also fires the `Backblast` record backwards (`FUN_003d2d70`). */
  hasBackblast: boolean;
  /** `Gravity_Acceleration` (`+0x48`) x10, default 9.8 -> 98 u/s^2. */
  gravity: number;
  /** `Muzzle_Velocity` (`+0x44`) x10 -- used by thrown and launched rounds only; a bullet is a ray (R94.9). */
  muzzleVelocity: number;
  /** `Timer1`/`Timer2` (`+0xd8`/`+0xdc`, default 9999999): the fuse and the lingering state's life. */
  timer1: number;
  timer2: number;
  /** The round's `NumProjectilesFired` (the 12 gauge's 4 rays a pull, R94.10), default 1. */
  projectiles: number;
  /** The round's `AccelerationFactor` x10 (the rockets' 980 u/s^2, no fall; R94.9), 0 for none. */
  acceleration: number;
}

/** The disc's item table: every record, by id and by name, in the file's order (the menu steps in it: `FUN_003c4b00`). */
export interface Arsenal {
  items: ReadonlyMap<number, ArsenalItem>;
  byName: ReadonlyMap<string, ArsenalItem>;
  order: readonly number[];
  /**
   * PICKUP-LINE (viewer `src/pickupLine.ts` `PICKUP_TEXT_READING`): each `ZAMMO` record's `DisplayName` by its
   * `InternalName` -- the string the ammo loader `FUN_003cedb0` stores at the record's `+4` (D:L322655-322659, the key
   * at 0x3fc648 "DisplayName"; the setter `FUN_003d4650` D:L326753-326765), the one a take posts. The disc's bytes as
   * the reader gives them, spaces kept (" CHEM LIGHT ", "7.62 x 54 R "). A record with no `DisplayName` holds the
   * loader's own default, `AMMO_DISPLAY_NAME_DEFAULT_READING` ("NOT FOUND"). Optional: a hand-built arsenal may carry none
   * (`ammoDisplayNameOf` then falls back to the `InternalName`, the port's own).
   */
  ammoDisplayNames?: ReadonlyMap<string, string>;
}

/**
 * What the ammo loader `FUN_003cedb0` stores for a `ZAMMO` record that lacks the key: its own default string "NOT FOUND"
 * (copied in at D:L322642-322643; the `DisplayName` lookup falls back to it, D:L322655-322658). [reading, pending review]
 */
export const AMMO_DISPLAY_NAME_DEFAULT_READING = 'NOT FOUND' as const;

/**
 * A `ZAMMO` record's `DisplayName` by its `InternalName` (`Arsenal.ammoDisplayNames`; "NOT FOUND" for a record without
 * one, as the original's loader stores). Else the `InternalName` itself: the PORT'S OWN fallback, reached only by an
 * arsenal with no `ammoDisplayNames` map at all (a hand-built one, in tests) or an ammo name absent from the table.
 */
export function ammoDisplayNameOf(arsenal: Arsenal | null | undefined, ammo: string): string {
  return arsenal?.ammoDisplayNames?.get(ammo) ?? ammo;
}

/** A map's arsenal: its valves, each side's selectable items, and its character types' kits. */
export interface MapArsenal {
  valves: ReadonlyMap<string, number>;
  selectable: Readonly<Record<Side, readonly number[]>>;
  kits: Readonly<Record<Side, readonly CharacterKit[]>>;
}

/** A character type a map offers (`chartype.rdr`), with its kit resolved through `character.rdr`. */
export interface CharacterKit {
  /** The type's `name` in `chartype.rdr`. */
  type: string;
  /** The `character.rdr` record it names (`mp2_seal1`). */
  character: string;
  /** The kit, five ids (`default_weapons` in slot order; `EMPTY_ITEM` past its end). */
  loadout: Loadout;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading.

const str = (n: RdrNode | undefined): string | undefined =>
  typeof n === 'string' ? n : Array.isArray(n) && typeof n[0] === 'string' ? n[0] : undefined;
const num = (node: RdrNode, key: string, fallback: number): number => {
  const v = str(rdrGet(node, key));
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`zweapon.rdr ${str(rdrGet(node, 'InternalName'))}: ${key} ${v} is no number`);
  return n;
};
/** A flag key: present (its value list empty, `ReloadAfterShot ()`) or absent. */
const flag = (node: RdrNode, key: string): boolean => rdrGet(node, key) !== undefined;
const named = (v: string | undefined): string | null => (v === undefined || v === 'NONE' || v === '(null)' || v === 'NOT FOUND' ? null : v);

function list(script: RdrNode, key: string): RdrNode[][] {
  const v = rdrGet(script, key);
  if (!Array.isArray(v)) throw new Error(`zweapon.rdr has no ${key}`);
  return v.filter((r): r is RdrNode[] => Array.isArray(r));
}

/** `zweapon.rdr`, parsed -> the arsenal (every `ZWEAPON` record, its round from `ZAMMO`). */
export function arsenalOf(script: RdrNode): Arsenal {
  const rounds = new Map(list(script, 'ZAMMO').map((r) => [str(rdrGet(r, 'InternalName')) ?? '', r] as const));
  const ammoDisplayNames = new Map<string, string>();
  for (const [name, r] of rounds) {
    // FUN_003cedb0 D:L322655-322658: a record without the key keeps the loader's default.
    if (name !== '') ammoDisplayNames.set(name, str(rdrGet(r, 'DisplayName')) ?? AMMO_DISPLAY_NAME_DEFAULT_READING);
  }
  const items = new Map<number, ArsenalItem>(), byName = new Map<string, ArsenalItem>(), order: number[] = [];
  for (const r of list(script, 'ZWEAPON')) {
    const name = str(rdrGet(r, 'InternalName'));
    if (name === undefined) continue;
    const id = num(r, 'ID', -1);
    const types = rdrGet(r, 'AMMO_TYPES');
    const ammo = Array.isArray(types) && types.length ? str(rdrGet(types, 'NAME')) ?? null : null;
    const round = ammo === null ? undefined : rounds.get(ammo);
    const item: ArsenalItem = {
      id, name, displayName: str(rdrGet(r, 'DisplayName')) ?? name,
      description: str(rdrGet(r, 'Description')) ?? str(rdrGet(r, 'DisplayName')) ?? name, cls: itemClass(id), kind: slotKindOf(id),
      model: named(str(rdrGet(r, 'ModelName'))), icon: named(str(rdrGet(r, 'IconTextureName'))),
      ammo, ammoId: round === undefined ? null : num(round, 'ID', -1),
      magazine: num(r, 'Ammo_Capacity', 0), mags: num(r, 'NumMags', 0), fireWait: parsedFireWait(name, num(r, 'FireWait', 0.1)),
      slotCost: num(r, 'SlotCost', 1), reloadTime: num(r, 'ReloadTime', 0), reloadDelay: num(r, 'ReloadDelay', 0.01),
      reloadAfterShot: flag(r, 'ReloadAfterShot'), reloadDelayAfterShot: num(r, 'ReloadDelayAfterShot', 0.01),
      armingDistance: num(r, 'ArmingDistance', 0) * UNITS_PER_METRE, hasBackblast: flag(r, 'HasBackblast'),
      gravity: num(r, 'Gravity_Acceleration', 9.8) * UNITS_PER_METRE, muzzleVelocity: num(r, 'Muzzle_Velocity', 0) * UNITS_PER_METRE,
      timer1: num(r, 'Timer1', 9999999), timer2: num(r, 'Timer2', 9999999),
      projectiles: round === undefined ? 1 : num(round, 'NumProjectilesFired', 1),
      acceleration: round === undefined ? 0 : num(round, 'AccelerationFactor', 0) * UNITS_PER_METRE,
    };
    items.set(id, item);
    byName.set(name, item);
    order.push(id);
  }
  return { items, byName, order, ammoDisplayNames };
}

/**
 * MISSION_NAME_READING (R4B-05; research 376 §1): the mission name r0004's per-map rules compare -- the pointer at r4
 * 0x442f0c, which r0001 holds at the mission's `+0x1c` (`DAT_004364fc`; `FUN_002acc10` D:L152294-152345 points it at
 * its own copy of the name it is given) -- is the map archive's stem in lower case (`MP7` -> `mp7`, `M63` -> `m63`): the
 * patch's own literals are lower-case stems (`mp1`, `mp7`, `mp12` at 0x418558-0x418568, `mp72` at 0x4182d8, `m63` at
 * 0x41cde0) [reading: the string the lobby and the campaign hand `FUN_002acc10` is not traced to the stem].
 */
export const MISSION_NAME_READING = 'stem-lower-case' as const;

/** The mission name of a map archive's stem (`MISSION_NAME_READING`). */
export function missionNameOf(stem: string): string {
  return stem.toLowerCase();
}

/**
 * R4B-05 (G13; OT.R97; research 376 §5): r0004's valve after `mission.rdr`'s `Valves` loop -- r4 0x2ae920-0x2ae944 in the
 * mission load (r0001 `FUN_002acc10`, D:L152294-, the loop's set `FUN_003520d0` at its end): when the mission's name is
 * `m63` (0x41cde0, `strcmp` 0x198f18), `Enable_ThermScope` (0x41cdf0) is set to 1 -- the SEALs' bit -- as type 2, TEMP
 * (r4 0x36f700, r0001 `FUN_003520d0`; the loop's 1 PERM / 2 TEMP / 3 PERSIST, research 104 §4.2). M63's data has no
 * `Enable_ThermScope` (nor M71's or M83's, which r0004 leaves alone): r0001's M63 offers no Thermal Scope.
 */
export const R0004_MISSION_VALVES: readonly { mission: string; valve: string; value: number }[] = [
  { mission: 'm63', valve: 'Enable_ThermScope', value: 1 },
];

/**
 * `mission.rdr` -> its valves, name to value (the first of a repeated name, as the valve list's lookup finds it); with the
 * mission's name (`missionNameOf`, `MISSION_NAME_READING`), r0004's set after the loop
 * (`R0004_MISSION_VALVES`).
 */
export function missionValves(mission: RdrNode, name: string | null = null): Map<string, number> {
  const out = new Map<string, number>();
  const valves = rdrGet(mission, 'Valves');
  if (Array.isArray(valves)) {
    for (const v of valves) {
      const key = str(rdrGet(v, 'NAME')), value = Number(str(rdrGet(v, 'VALUE')));
      if (key !== undefined && Number.isFinite(value) && !out.has(key)) out.set(key, value);
    }
  }
  for (const e of R0004_MISSION_VALVES) if (e.mission === name) out.set(e.valve, e.value);
  return out;
}

/**
 * `character.rdr` -> a character's `default_weapons`, names in slot order, through its inheritance (`name : base
 * (...)`): the first record up the chain that has a kit (research 94 §A4, the probe that matched research 91 §14's 176).
 */
export function characterWeapons(character: RdrNode, who: string): string[] {
  const chars = rdrGet(character, 'characters');
  if (!Array.isArray(chars)) throw new Error('character.rdr has no characters');
  const defs = new Map<string, { base?: string; rec: RdrNode }>();
  for (let i = 0; i < chars.length; i++) {
    const n = chars[i];
    if (typeof n !== 'string') continue;
    if (chars[i + 1] === ':') {
      if (!defs.has(n)) defs.set(n, { base: str(chars[i + 2]), rec: chars[i + 3]! });
      i += 3;
    } else if (Array.isArray(chars[i + 1])) {
      if (!defs.has(n)) defs.set(n, { rec: chars[i + 1]! });
      i += 1;
    }
  }
  let cur: string | undefined = who;
  for (let depth = 0; cur !== undefined && depth < 16; depth++) {
    const def = defs.get(cur);
    if (!def) break;
    const w = rdrGet(def.rec, 'default_weapons');
    if (Array.isArray(w) && w.length) {
      const entries = (typeof w[0] === 'string' ? [w] : w) as RdrNode[];
      return entries.map((e) => str(rdrGet(e, 'wep_name'))).filter((n): n is string => n !== undefined);
    }
    cur = def.base;
  }
  return [];
}

/** Five names -> a loadout of ids (an unknown name is an error: the disc's kits all resolve, research 94 §A4). */
export function loadoutOf(arsenal: Arsenal, names: readonly string[]): Loadout {
  const ids = names.slice(0, 5).map((n) => {
    const item = arsenal.byName.get(n);
    if (!item) throw new Error(`zweapon.rdr has no item ${n}`);
    return item.id;
  });
  while (ids.length < 5) ids.push(EMPTY_ITEM);
  return ids as unknown as Loadout;
}

/** `chartype.rdr` + `character.rdr` -> each side's types with their kits, in the map's order. */
export function mapKits(arsenal: Arsenal, chartype: RdrNode, character: RdrNode): Record<Side, CharacterKit[]> {
  const side = (team: string): CharacterKit[] => {
    const value = rdrGet(chartype, team);
    if (!Array.isArray(value) || !value.length) return [];
    // One entry reads back unwrapped (a flat key/value list), several as a list of them.
    const entries = (typeof value[0] === 'string' ? [value] : value) as RdrNode[];
    return entries.flatMap((e) => {
      const c = str(rdrGet(e, 'character'));
      if (c === undefined) return [];
      return [{ type: str(rdrGet(e, 'name')) ?? c, character: c, loadout: loadoutOf(arsenal, characterWeapons(character, c)) }];
    });
  };
  return { seal: side('navyseals'), terrorist: side('terrorists') };
}

/** Every item a side may pick on a map at the round's start (before the menu rewrites the round valves). */
export function selectableItems(arsenal: Arsenal, valves: ReadonlyMap<string, number>, side: Side): number[] {
  return arsenal.order.filter((id) => valveAllows(valves, side, id));
}

/** Whether an item's valve carries the side's bit (`FUN_0023c390` L87468-87478); no valve, refused. */
export function valveAllows(valves: ReadonlyMap<string, number>, side: Side, id: number): boolean {
  const name = VALVE_OF_ITEM.get(id);
  const value = name === undefined ? undefined : valves.get(name);
  return value !== undefined && (value & SIDE_BIT[side]) !== 0;
}

/** A map's arsenal from its parsed scripts. */
export function mapArsenal(arsenal: Arsenal, mission: RdrNode, chartype: RdrNode, character: RdrNode): MapArsenal {
  const valves = missionValves(mission);
  return {
    valves,
    selectable: { seal: selectableItems(arsenal, valves, 'seal'), terrorist: selectableItems(arsenal, valves, 'terrorist') },
    kits: mapKits(arsenal, chartype, character),
  };
}

function script(zar: Zar, where: string, name: string): RdrNode {
  const key = zar.root.children.find((k) => k.name.toLowerCase() === name);
  if (!key) throw new Error(`${where} has no ${name}`);
  return parseRdr(zar.data(key));
}

/** `ZWEAPON.ZAR` -> the arsenal. */
export function readArsenal(zweapon: Uint8Array): Arsenal {
  return arsenalOf(script(Zar.parse(zweapon), 'ZWEAPON.ZAR', 'zweapon.rdr'));
}

/**
 * The kit's tables (web sprint 4, M3/M4): the arsenal and, by item id, the `WeaponRecord` of every firearm it holds --
 * the primaries and the secondaries (`slotKindOf`), read by `weaponRecord` as the M4A1 SD's and the Mark 23's always
 * were. One read of `ZWEAPON.ZAR` feeds the page, the page's own match (`net/loopback.ts`) and the match server, so a
 * slot's rate, cone, magazines, damage and falloff are the same numbers on all three (W4.R2, W4.R6).
 */
export interface KitTable {
  arsenal: Arsenal;
  /** FIRE_WEAPON's independently named weapon/ammunition source (research 174 s11). Plain parsed data: this table
   * crosses the viewer and Forge workers by structured clone; callable resolvers must stay outside it. */
  sceneSource?: RdrNode;
  /** Every firearm's record by item id; an item with no readable firearm record (below) is absent. */
  records: ReadonlyMap<number, WeaponRecord>;
  /**
   * Every launched round's projectile by item id (web sprint 4 M4; research 94 §C4): the grenade launchers' rounds
   * (171-184) and the rockets (185-189), each `throwableRecord`'s read of it and its round's `Piercing` (the blast's
   * armour bypass, research 91 §5). A round the reader refuses is absent. PAR-59 (research 215 s8): and the `turret2`
   * class's (MGL FRAG TURRET 230), whose own record is its projectile -- the mounted kit's fire launches it, not a bullet
   * (`FUN_005c5340` -> `FUN_003d2d70` -> `FUN_003cb1a0`; `FUN_003d1e20` D:L324468-324483) -- so the room's blast and the
   * pages' flight know it by name as they know a launcher's round. No loadout holds it.
   */
  rounds: ReadonlyMap<number, KitRound>;
  /**
   * Web sprint 4 M7 (research 94 §C5, research 85): every hand grenade (121-140) and placed charge (151-170, the
   * `Backblast` 159 among them) by item id -- `throwableRecord`'s read of it (the timers, the radius, the damage, the
   * PMN's proximity) and its round's `Piercing` -- so the page's pouch and the room's blasts take the disc's numbers.
   * Optional: a hand-built table (a test) may leave it out; a record the reader refuses is absent.
   */
  throwables?: ReadonlyMap<number, KitThrowable>;
  /**
   * MAP-10b (research 215 s5): the emplaced weapons' firearm records (the `turret` class, 205-229: PKM TURRET 205, LMG
   * TURRET 207), never a kit's -- what a mounted player fires (`readWeapon(zweapon, def.weapon)`'s read, `FUN_003aad20`'s
   * `WEAPON NAME`, D:L301661-301705). Optional: a hand-built table may leave it out; a record the reader refuses is absent.
   */
  turretRecords?: ReadonlyMap<number, WeaponRecord>;
  /**
   * PAR-57 (research 215 s8): the `turret2` class's records (230-253: MGL FRAG TURRET 230 alone on the disc) --
   * `Ammo_Capacity` 24, `IconTextureName` Turret_MGL.tif, SINGLE, `FireWait` 1 -- as `FUN_00237760` (D:L85155-85247) draws
   * a mounted slot's record. Apart from `turretRecords` because the room fires those as firearm rounds; PAR-59: the room
   * takes this one's rate and launches its round (`rounds`, the same id), never a line. Optional: a hand-built table may
   * leave it out; a record the reader refuses is absent.
   */
  turret2Records?: ReadonlyMap<number, WeaponRecord>;
  /**
   * BLOOM-SWAP (research 321 section 3.4): the reticle's stances (`Reticule_Modifiers`, `weaponStances`) of every item of
   * the classes `FUN_005c2670` ticks with a range of 0 to 0 -- the hand grenades (121-140), the charges (151-170), the
   * gear (190-200, the Detonator 193 among them) and the armour (201-204) (D:L477282-477288: categories 0x79, 0x97, 0xbe,
   * 0xc9) -- by item id: the kit's tick runs the selected slot's item (`+0x824`, D:L477280), so one of them up closes the
   * kit's size at its own `TargetConstrict` (60 a second on the disc, every one of them). Optional: a hand-built table may
   * leave it out (no item tick then: the firearm's record runs on, as before).
   */
  itemReticles?: ReadonlyMap<number, Record<WeaponStanceName, WeaponStance>>;
}

/** BLOOM-SWAP: the classes whose items `KitTable.itemReticles` holds (`FUN_003d1a60`'s 0x79, 0x97, 0xbe, 0xc9). */
export const ITEM_RETICLE_CLASSES: ReadonlySet<ItemClass> = new Set(['grenade', 'explosive', 'gear', 'armour']);

/** A throwable or a charge as the kit table holds it: its projectile record and its round's `Piercing` (`ZAMMO` `+0x14`). */
export interface KitThrowable { record: ThrowableRecord; piercing: number }

/**
 * A launched round: its projectile record (the flight, the arming, the blast), its ammo's `Piercing` (`ZAMMO` `+0x14`),
 * and what the carrier's fire takes from the round's own record in a round mode (`FUN_005c3780`, the redirected
 * record): its `FireWait` (`FUN_005c09f0` L476313-476340; reCOM's default 0.1, `zwep_weapon.cpp:53`), its bolt-like
 * lock (`ReloadAfterShot` + `ReloadDelayAfterShot`, research 94 §C1.1) and its `IconTextureName` -- the HUD's fire-mode
 * cell in that mode (`firemode_203_frag.tif`, `FUN_00237b40` L85254-85300, §C9).
 */
export interface KitRound {
  record: ThrowableRecord; piercing: number; fireWait: number; reloadAfterShot: boolean; reloadDelayAfterShot: number; icon: string | null;
}

/**
 * The carriers (`FUN_003c5cd0` L317260-317275: 0x34, 0x3d, 0x3f, 0x8e, 0x8f): the M16A2-M203, the M4A1-M203, the F2000,
 * the MGL and the M79 -- a primary whose fire modes run on into the rounds the kit holds (R94.8, research 94 §C4.2).
 */
export const GRENADE_CARRIERS: ReadonlySet<number> = new Set([ITEM.M16_203, ITEM.M4_203, ITEM.F2000, ITEM.MGL, ITEM.M79]);

/**
 * `zweapon.rdr`, parsed -> the kit's tables. A primary or secondary whose record `weaponRecord` cannot read is left out:
 * on the disc the M203 item (141: `AMMO_TYPES` empty; the select forces it into an equipment slot) and the Designator
 * (11, a pistol-class item with no round). The MGL and the M79, whose `AMMO_TYPES` is empty too, are carriers
 * (`GRENADE_CARRIERS`): read as such (`weaponRecord`'s `carrier`), since they fire their rounds as fire modes (R94.8).
 * The caller decides what a slot without a record holds (`viewer/src/loadout.ts`).
 */
export function kitTableOf(zweapon: RdrNode): KitTable {
  const arsenal = arsenalOf(zweapon);
  const records = new Map<number, WeaponRecord>();
  const rounds = new Map<number, KitRound>();
  const throwables = new Map<number, KitThrowable>();
  const turretRecords = new Map<number, WeaponRecord>();
  const turret2Records = new Map<number, WeaponRecord>();
  const itemReticles = new Map<number, Record<WeaponStanceName, WeaponStance>>();
  const ammo = new Map(list(zweapon, 'ZAMMO').map((r) => [str(rdrGet(r, 'InternalName')) ?? '', r] as const));
  const nodes = new Map(list(zweapon, 'ZWEAPON').map((r) => [str(rdrGet(r, 'InternalName')) ?? '', r] as const));
  for (const item of arsenal.items.values()) {
    const node = ITEM_RETICLE_CLASSES.has(item.cls) ? nodes.get(item.name) : undefined;
    if (node !== undefined) {
      try { itemReticles.set(item.id, weaponStances(rdrGet(node, 'Reticule_Modifiers'), `zweapon.rdr ${item.name}`, item.name)); } catch { /* a value the reader refuses: none */ }
    }
    if (item.cls === 'grenade' || item.cls === 'explosive') {
      try {
        const round = item.ammo === null ? undefined : ammo.get(item.ammo);
        throwables.set(item.id, { record: throwableRecord(zweapon, item.name), piercing: round === undefined ? 0 : num(round, 'Piercing', 0) });
      } catch { /* no projectile record (the Satchel's round-less twin, a key missing): none */ }
      continue;
    }
    /** The item's launched round: its projectile record and its ammunition's `Piercing` (a record the reader refuses: none). */
    const launched = (): void => {
      try {
        const round = item.ammo === null ? undefined : ammo.get(item.ammo);
        rounds.set(item.id, {
          record: throwableRecord(zweapon, item.name), piercing: round === undefined ? 0 : num(round, 'Piercing', 0),
          fireWait: item.fireWait, reloadAfterShot: item.reloadAfterShot,
          reloadDelayAfterShot: item.reloadDelayAfterShot, icon: item.icon?.toLowerCase() ?? null,
        });
      } catch { /* a round the projectile reader refuses: none */ }
    };
    if (item.cls === 'launcherRound' || item.cls === 'rocketRound') { launched(); continue; }
    if (item.cls === 'turret') {
      try { turretRecords.set(item.id, weaponRecord(zweapon, item.name)); } catch { /* no firearm record: none */ }
      continue;
    }
    if (item.cls === 'turret2') {
      try { turret2Records.set(item.id, weaponRecord(zweapon, item.name)); } catch { /* no record: none */ }
      launched();                                       // PAR-59: its round is a projectile, flown (research 215 s8)
      continue;
    }
    if (item.kind === 'equipment') continue;
    try {
      records.set(item.id, weaponRecord(zweapon, item.name, { carrier: GRENADE_CARRIERS.has(item.id) }));
    } catch { /* no firearm record: see above */ }
  }
  return { arsenal, records, rounds, throwables, turretRecords, turret2Records, itemReticles, sceneSource: zweapon };
}

/** Browser transport adaptation: derived indices and decoded pairs stay local to each table's lifetime, never on
 * its structured-cloned data. A worker's copied table lazily builds its own cache from the same parsed source. */
const sceneTables = new WeakMap<KitTable, {
  weapons: string[]; ammo: Map<string, RdrNode[]>; pairs: Map<string, KitThrowable | null>;
}>();

/** FIRE_WEAPON resolves the two names independently (FUN_0025ccb0 D:L107197-107203; research 174 s11), including a
 * pair absent from every player's kit. An unknown/refused pair stays null; it never falls back to the weapon's ammo. */
export function sceneRoundOf(table: KitTable, weapon: string, ammunition: string): KitThrowable | null {
  const source = table.sceneSource;
  if (source === undefined) return null;
  let cached = sceneTables.get(table);
  if (!cached) {
    cached = {
      weapons: [...new Set(list(source, 'ZWEAPON').map((r) => str(rdrGet(r, 'InternalName')) ?? ''))],
      ammo: new Map(list(source, 'ZAMMO').map((r) => [str(rdrGet(r, 'InternalName')) ?? '', r] as const)),
      pairs: new Map(),
    };
    sceneTables.set(table, cached);
  }
  const name = cached.weapons.find((n) => n.toLowerCase() === weapon.toLowerCase());
  const ammoName = [...cached.ammo.keys()].find((n) => n.toLowerCase() === ammunition.toLowerCase());
  if (!name || !ammoName) return null;
  const key = `${name}\0${ammoName}`;
  if (!cached.pairs.has(key)) {
    try { cached.pairs.set(key, { record: throwableRecord(source, name, ammoName), piercing: num(cached.ammo.get(ammoName)!, 'Piercing', 0) }); }
    catch { cached.pairs.set(key, null); }
  }
  return cached.pairs.get(key)!;
}

/** `ZWEAPON.ZAR` -> the kit's tables. */
export function readKitTable(zweapon: Uint8Array): KitTable {
  return kitTableOf(script(Zar.parse(zweapon), 'ZWEAPON.ZAR', 'zweapon.rdr'));
}

/** A map's `.ZDB` and `READERC.ZAR` -> its arsenal (`READERM.ZAR`'s `mission.rdr` and `chartype.rdr`). */
export function readMapArsenal(arsenal: Arsenal, zdb: Uint8Array, readerc: Uint8Array): MapArsenal {
  const readerm = Zar.parse(zdbMember(zdb, parseZdb(zdb), 'READERM.ZAR'));
  const character = script(Zar.parse(readerc), 'READERC.ZAR', 'character.rdr');
  return mapArsenal(arsenal, script(readerm, 'READERM.ZAR', 'mission.rdr'), script(readerm, 'READERM.ZAR', 'chartype.rdr'), character);
}

// ---------------------------------------------------------------------------------------------------------------------
// The in-game select's rules.

/**
 * The valves as the menu sees them: the launcher-round groups rewritten from the primary -- 9 for the group the
 * primary fires, 0 for the others (`FUN_00240e60` L89585 at opening, `FUN_0023fef0`/`FUN_0023eca0` on each pick;
 * research 94 §A3 "Rewritten valves"). The M203 rifles (`FUN_003c5e10` L317306: 52, 61) and the MGL fire the 203
 * rounds, the M79 the GL rounds, the F2000 its own.
 */
export function menuValves(valves: ReadonlyMap<string, number>, primary: number): Map<string, number> {
  const out = new Map(valves);
  const group = primary === ITEM.M16_203 || primary === ITEM.M4_203 || primary === ITEM.MGL ? 'm203'
    : primary === ITEM.M79 ? 'gl' : primary === ITEM.F2000 ? 'f2000' : null;
  for (const [g, names] of Object.entries(ROUND_VALVES)) for (const n of names) out.set(n, g === group ? 9 : 0);
  return out;
}

/**
 * NO_DUPLICATE_ITEMS_READING (R4B-06; OT.R97; research 378 §2): the items that may sit in one slot only -- r0004's list,
 * r4 0x2d2280 (the rewrite of r0001's `FUN_0023c390`; both its callers, 0x23c7c4 and 0x23cafc, call it): C4 (0x97, tested
 * first at 0x2d24b4-0x2d24b8), then r0001's seven -- 2X, the thermal scope, the PMN, the Claymore, the LAW HEAT, the LAW,
 * the RPG-7 (0x2d24bc-0x2d24fc; r0001 D:L87443-87444). r0001's list without C4 is superseded by r0004 (R4B.R6): a second
 * C4 slot was r0001's.
 */
export const NO_DUPLICATE_ITEMS_READING: ReadonlySet<number> = new Set([
  ITEM.C4, ITEM.DOUBLE_AMMO, ITEM.THERMAL, ITEM.PMN, ITEM.CLAYMORE, ITEM.LAW_HEAT, ITEM.LAW, ITEM.RPG7,
]);
const SINGLE = NO_DUPLICATE_ITEMS_READING;

/**
 * `FUN_0023c390` (L87358-87487): may item `id` go in `slot` of `loadout`, for `side`, under `valves` (already the
 * menu's: `menuValves`). In order: the slot's kind (equipment refuses primaries and pistols, the rockets allowed); the
 * thermal scope only beside a sniper in another slot; the RPG round only when another slot holds one, never in the
 * RPG-7's slot; no second copy of a single item; the side's bit.
 */
export function selectable(valves: ReadonlyMap<string, number>, side: Side, loadout: Loadout, slot: number, id: number): boolean {
  if (slotKindOf(id) !== slotKind(slot)) return false;
  const others = loadout.filter((_, i) => i !== slot);
  if (id === ITEM.THERMAL && !others.some((o) => itemClass(o) === 'sniper')) return false;
  if (id === ITEM.RPG_ROUND && (!others.includes(ITEM.RPG_ROUND) || loadout[slot] === ITEM.RPG7)) return false;
  if (SINGLE.has(id) && others.includes(id)) return false;
  return valveAllows(valves, side, id);
}

/**
 * `FUN_0023e910` (L88478-88545): whether a slot may **not** be changed -- the M203 (141) and `FULL_SLOT`; a LAW HEAT or
 * an RPG round unless another equipment slot holds the same; C4 while `Enable_c4` carries the side's lock bit.
 */
export function slotLocked(valves: ReadonlyMap<string, number>, side: Side, loadout: Loadout, slot: number): boolean {
  const id = loadout[slot]!;
  if (id === ITEM.M203 || id === FULL_SLOT) return true;
  if (id === ITEM.LAW_HEAT || id === ITEM.RPG_ROUND) {
    return ![2, 3, 4].some((i) => i !== slot && loadout[i] === id);
  }
  if (id === ITEM.C4) return ((valves.get('Enable_c4') ?? 0) & LOCK_BIT[side]) !== 0;
  return false;
}

/**
 * The ids a launcher primary brings, by slot (`FUN_0023fef0` L89205-89320; the M203 rifles' two at D:L89307-89313, r0004
 * `FUN_00240010` D4:L95703-95709): `pick`'s, and the room bans' swap of a type's banned primary (`viewer/src/roomBans.ts`).
 */
export function launcherFill(primary: number): readonly (readonly [number, number])[] {
  if (primary === ITEM.M16_203 || primary === ITEM.M4_203) return [[2, ITEM.M203], [3, ITEM.M203_FRAG]];
  if (primary === ITEM.M79) return [[2, ITEM.GL_FRAG]];
  if (primary === ITEM.MGL) return [[2, ITEM.M203_FRAG]];
  if (primary === ITEM.F2000) return [[2, ITEM.F2000_FRAG]];
  return [];
}

/**
 * Whether an item is something a launcher or a cost-2 item brought (refilled when its source leaves). `FULL_SLOT` is
 * the Satchel's alone: `FUN_0023eca0` looks for it only when the leaving item's SlotCost is 2 (D:L89082-89083) and is
 * neither the LAW nor the RPG-7, and the Satchel is the only other item of that cost (research 94 A5.4). A slot the
 * room's restriction locked is no item's.
 */
export function dependentOf(id: number, source: number): boolean {
  const c = itemClass(id);
  if (source === ITEM.M16_203 || source === ITEM.M4_203 || source === ITEM.MGL) return id === ITEM.M203 || (c === 'launcherRound' && id >= 171 && id <= 175);
  if (source === ITEM.M79) return c === 'launcherRound' && id >= 176 && id <= 180;
  if (source === ITEM.F2000) return c === 'launcherRound' && id >= 181 && id <= 184;
  if (source === ITEM.LAW) return id === ITEM.LAW_HEAT;
  if (source === ITEM.RPG7) return id === ITEM.RPG_ROUND;
  if (itemClass(source) === 'sniper') return id === ITEM.THERMAL;
  return source === ITEM.SATCHEL && id === FULL_SLOT;
}

/**
 * The auto-fill (`FUN_0023b9b0` L87106-87180): the first equipment item after `after` in the file's order that the
 * side may pick, is no rocket launcher, is not `not`, and is no single item already carried -- from the player's own
 * side (`INGAME_AUTOFILL_SIDE_READING`: the game's helper tests the side inverted). `EMPTY_ITEM` when none.
 */
export function autoFill(arsenal: Arsenal, valves: ReadonlyMap<string, number>, side: Side, loadout: Loadout, after: number, not: number): number {
  const INGAME_AUTOFILL_SIDE_READING = side;
  const order = arsenal.order, start = Math.max(0, order.indexOf(after) + 1);
  for (let k = 0; k < order.length; k++) {
    const id = order[(start + k) % order.length]!;
    if (id === not || slotKindOf(id) !== 'equipment' || itemClass(id) === 'rocketLauncher') continue;
    if (SINGLE.has(id) || id === ITEM.M203 || id === FULL_SLOT || id === ITEM.C4 || id === ITEM.SATCHEL
      || id === ITEM.DETONATOR || id === EMPTY_ITEM) {
      if (loadout.slice(2).includes(id)) continue;
    }
    // The thermal scope never: r0004's walks reject it (r4 0x2d3ef0-0x2d3f08, 0x2d4198-0x2d41b0; R4B-06), r0001's in-game ones did not.
    if (id === ITEM.THERMAL || id === ITEM.RPG_ROUND || id === ITEM.LAW_HEAT || id === ITEM.M203) continue;
    if (valveAllows(valves, INGAME_AUTOFILL_SIDE_READING, id)) return id;
  }
  return EMPTY_ITEM;
}

/**
 * R4P-221: what a launcher primary displaced, remembered beside the kit until it leaves -- the in-game kit's pair
 * `+0x1530`/`+0x1531` (r0001 `FUN_0023fef0` D:L89203-89316; the ARMORY's per character, r0001 `DAT_003dd060`/`61`,
 * r0004 `DAT_00408220`/`21`). The port's pair is its own means: the capture Q221-PC2 shows the put-back, not where
 * r0004 stores the pair. `EMPTY_ITEM` for nothing remembered.
 */
export type Remembered = readonly [number, number];
export const NO_REMEMBERED: Remembered = [EMPTY_ITEM, EMPTY_ITEM];

/**
 * CARRY_ONCE_PUT_BACK_READING (R4P-221; research 378 §11): the ids the in-game put-back helper swaps when one is
 * remembered and already carried -- r0001's list (`FUN_0023bc50` D:L87215-87221: the F2000 FRAG, the MGL, the M79, the
 * GL FRAG, the M203 rounds 0xab-0xaf, the Detonator, the M203, none, C4, 0xfe, the thermal scope, the Satchel, the bomb
 * 0x9a, 2X) with the PMN and the Claymore added by r0004 (`FUN_002d3cd0` D4:L182764; the atlas's masked diff of the two
 * bodies, `docs/atlas/data/r0004/labels/reread2-002.check.md` lines 86-90: those two added, nothing dropped). The
 * ARMORY's copy (r4 0x285150, research 378 §3) differs (the LAW and the RPG-7 in, the rounds, none and 0xfe out); the
 * port's ARMORY takes the in-game rules (`ARMORY_RULES_READING`). [reading, pending review]
 */
export const CARRY_ONCE_PUT_BACK_READING: ReadonlySet<number> = new Set([
  0xb7, ITEM.MGL, ITEM.M79, 0xb3, 0xae, 0xad, 0xac, 0xab, 0xaf, 0xc1, ITEM.M203, EMPTY_ITEM, ITEM.C4, FULL_SLOT, ITEM.THERMAL,
  ITEM.SATCHEL, 0x9a, ITEM.DOUBLE_AMMO, ITEM.PMN, ITEM.CLAYMORE,
]);

/**
 * The put-back's results that the next-item walk replaces (r0004 `FUN_002d25e0` D4:L182097-182102, as r0001
 * `FUN_0023eca0` D:L88646-88652): none, 0xfe, the thermal scope, the bomb (0x9a). With the thermal here a remembered
 * thermal scope is never given back by a launcher leaving -- `ARMORY_THERMAL_DROP_READING`. The second id is walked
 * too, before these, when the helper changed it and it equals the first (D:L88643-88645) -- not when it came back as
 * itself, so a remembered C4 can come back beside a substitute C4 (research 378 §11).
 */
const PUT_BACK_WALKED: ReadonlySet<number> = new Set([EMPTY_ITEM, FULL_SLOT, ITEM.THERMAL, 0x9a]);

/**
 * ARMORY_THERMAL_DROP_READING (R4P-221; research 378 §5, §11): the ARMORY's release (r0004 `FUN_00284480`
 * D4:L136662-136669, r4 0x284518-0x284554) treats a remembered thermal scope as none unless the slot-0 item's class is
 * sniper; the primary's setter releases slot 0 before it writes the new item (`FUN_002856f0` D4:L137156-137157), so the
 * item tested is the one LEAVING. The pair is only remembered by a launcher primary, which is never a sniper, so here a
 * remembered thermal is always dropped -- the in-game undo's own rule (`PUT_BACK_WALKED`). Unread: whether a remembered
 * thermal is reachable at all in the ARMORY, and what a sniper leaving it does. [reading, pending review]
 */
export const ARMORY_THERMAL_DROP_READING = 'launcher-leaving-drops-thermal' as const;

/**
 * PUTBACK_SLOT_ORDER_READING (R4P-221; research 378 §11): where the remembered ids go when a launcher leaves. The M203
 * rifles: the first id into the M203's slot (r0001 `FUN_0023eca0` D:L88864-88880), the second into slot 3 when it
 * holds any M203 round -- every round loop (0xaf, 0xab, 0xac, 0xad, 0xae: D:L88882-88919, D:L88921-88958,
 * D:L88960-88997, D:L88999-89036, D:L89038-89070) carries the same slot-3 test (D:L88897, D:L88936, D:L88975,
 * D:L89014, D:L89053; r4 0x2d2938-0x2d2958 for 0xaf, 0x2d2a70-0x2d2a90 for 0xab, 0x2d2ba8-0x2d2bc8), the M203 locked
 * in slot 2 so the test's flag never turns; any other round the walk's item. The M79, the MGL, the F2000: the first id
 * into the first slot found holding one of the launcher's rounds, the loops in r0004's order FRAG, HE, SMOKE
 * (`putBackRounds`): r0004 clears the first-id flag once (r4 0x2d2fa8) and carries it across the M79's three loops
 * (tested at r4 0x2d3028/0x2d3038, 0x2d3138/0x2d3148, 0x2d3248/0x2d3258) and the MGL's (the indexed `+0x1530` writes at
 * r4 0x2d3424, 0x2d3534, 0x2d3644); r0001 had the FRAG loop alone (the M79 D:L88676-88710, the flag cleared at
 * D:L88676 and set at D:L88709; the MGL D:L88730-88763; the F2000 D:L88784-88817), and the F2000 has the FRAG loop alone
 * in both. Any other round the walk's. Q221-PC2 proves the unmoved case (the M67 and the HE back in their own slots),
 * not a moved one. [reading, pending review]
 */
export const PUTBACK_SLOT_ORDER_READING = 'r0004-putback-round-order' as const;

/** The launcher primaries whose entry remembers and whose exit puts back (`FUN_0023fef0` D:L89203-89316). */
const LAUNCHER_PRIMARIES: ReadonlySet<number> = new Set([ITEM.M16_203, ITEM.M4_203, ITEM.M79, ITEM.MGL, ITEM.F2000]);

/**
 * r0004's put-back helper (`FUN_002d3cd0`, the rewrite of r0001 `FUN_0023bc50` D:L87188-87271): a remembered `id` comes
 * back as itself unless it is already carried (slots 2-4) and on the carry-once list (`CARRY_ONCE_PUT_BACK_READING`);
 * then the next item after it in the file's order that is equipment (no primary, pistol or rocket launcher), not the
 * thermal scope (r0004, D4:L182791) and allowed to the player's OWN side (r0004's mask, r4 0x2d3f4c-0x2d3f58) takes its
 * place, through the same test again. The original walks without end when nothing qualifies; the port returns
 * `EMPTY_ITEM` then (its own guard, never reached on the disc's valves).
 */
export function putBackItem(arsenal: Arsenal, valves: ReadonlyMap<string, number>, side: Side, loadout: Loadout, id: number): number {
  // An empty slot holds no record, so it never matches (r0001 `FUN_0023bc50` D:L87202-87210 skips a null slot).
  const carried = loadout.slice(2).filter((c) => c !== EMPTY_ITEM), order = arsenal.order, tried = new Set<number>();
  let cur = id;
  while (carried.includes(cur) && CARRY_ONCE_PUT_BACK_READING.has(cur)) {
    if (tried.has(cur)) return EMPTY_ITEM;
    tried.add(cur);
    const start = order.indexOf(cur);
    let next: number | null = null;
    for (let k = 1; k <= order.length && next === null; k++) {
      const c = order[(start + k + order.length) % order.length]!;
      if (slotKindOf(c) !== 'equipment' || itemClass(c) === 'rocketLauncher' || c === ITEM.THERMAL) continue;
      if (valveAllows(valves, side, c)) next = c;
    }
    if (next === null) return EMPTY_ITEM;
    cur = next;
  }
  return cur;
}

/**
 * The rounds a single-slot launcher's put-back loops look for, in r0004's order (`PUTBACK_SLOT_ORDER_READING`): the M79
 * 0xb3, 0xb0, 0xb2 (heads r4 0x2d2fb4, 0x2d30c8, 0x2d31d8), the MGL 0xaf, 0xab, 0xad (0x2d33bc, 0x2d34d0, 0x2d35e0), the
 * F2000 its FRAG alone (r0001 D:L88784-88817). `null` for the M203 rifles.
 */
function putBackRounds(primary: number): readonly number[] | null {
  if (primary === ITEM.M79) return [ITEM.GL_FRAG, 176, 178];
  if (primary === ITEM.MGL) return [ITEM.M203_FRAG, 171, 173];
  if (primary === ITEM.F2000) return [ITEM.F2000_FRAG];
  return null;
}

/**
 * `FUN_0023fef0` (L89138-89323) with `FUN_0023eca0` (L88610-89136): put `id` in `slot`. What the old item brought
 * leaves with it (a launcher's rounds and the M203, a cost-2 item's partner, a sniper's thermal scope), refilled by the
 * auto-fill -- but a launcher primary leaving gives back what it displaced (`remembered`, R4P-221: `putBackItem`,
 * `PUTBACK_SLOT_ORDER_READING`); a cost-2 item fills the last empty equipment slot but its own, else the next (4 wraps
 * to 2), with its round or `FULL_SLOT`; a launcher primary remembers slots 2 (and 3) and fills them. Returns the new
 * loadout, the valves as the menu now sees them and the remembered pair. The caller checks `selectable` and
 * `slotLocked` first, as the menu does, and carries `remembered` to its next pick.
 */
export function pick(
  arsenal: Arsenal, valves: ReadonlyMap<string, number>, side: Side, loadout: Loadout, slot: number, id: number,
  remembered: Remembered = NO_REMEMBERED,
): { loadout: Loadout; valves: Map<string, number>; remembered: Remembered } {
  const kit = [...loadout];
  const old = kit[slot]!;
  kit[slot] = id;
  let kept: Remembered = remembered;
  // The old item's dependants leave (FUN_0023eca0): refilled from the auto-fill, never the id just removed.
  let seen = menuValves(valves, kit[0]!);
  if (slot === 0 && old !== id && LAUNCHER_PRIMARIES.has(old)) {
    // R4P-221: the put-back. The two ids are worked out first, on the kit and valves as they stand with the launcher
    // still in (FUN_0023eca0 D:L88638-88653; r0004 FUN_002d25e0 D4:L182089-182102).
    const before = menuValves(valves, old);
    const r1 = putBackItem(arsenal, before, side, loadout, remembered[0]);
    let r2 = putBackItem(arsenal, before, side, loadout, remembered[1]);
    const out = (i: number): boolean => dependentOf(loadout[i]!, old);
    for (let i = 2; i <= 4; i++) if (out(i)) kit[i] = EMPTY_ITEM;
    if (r2 !== remembered[1] && r2 === r1) r2 = autoFill(arsenal, seen, side, kit as unknown as Loadout, old, r2);
    const rounds = putBackRounds(old);
    let first: number | undefined;
    if (rounds === null) first = [2, 3, 4].find((i) => loadout[i] === ITEM.M203);
    else for (const r of rounds) if (first === undefined) first = [2, 3, 4].find((i) => loadout[i] === r);
    const m203Round = (x: number): boolean => x >= 171 && x <= 175;
    const second = rounds === null && m203Round(loadout[3]!) ? 3 : undefined;
    let placed1: number = EMPTY_ITEM;
    for (let i = 2; i <= 4; i++) {
      if (!out(i)) continue;
      if (i === first) {
        placed1 = PUT_BACK_WALKED.has(r1) ? autoFill(arsenal, seen, side, kit as unknown as Loadout, old, old) : r1;
        kit[i] = placed1;
      } else if (i === second) {
        kit[i] = PUT_BACK_WALKED.has(r2) ? autoFill(arsenal, seen, side, kit as unknown as Loadout, old, placed1) : r2;
      } else {
        kit[i] = autoFill(arsenal, seen, side, kit as unknown as Loadout, old, old);
      }
    }
    // The round sweeps run after the put-back (r0001 D:L88920-89070 for the M203 rifles' other rounds; r0004's M79 and
    // MGL HE and SMOKE heads after the FRAG's, r4 0x2d30c8/0x2d31d8 and 0x2d34d0/0x2d35e0): a substitute that is one of
    // the leaving launcher's rounds (the helper walks under its valves) is refilled by the walk.
    for (let i = 2; i <= 4; i++) if (dependentOf(kit[i]!, old)) kit[i] = autoFill(arsenal, seen, side, kit as unknown as Loadout, old, old);
    // The undo clears the pair as it gives it back (D:L88880, D:L88894, D:L88689).
    kept = NO_REMEMBERED;
  } else if (old !== id && old !== EMPTY_ITEM) {
    for (let i = 2; i <= 4; i++) {
      if (i !== slot && dependentOf(kit[i]!, old)) {
        kit[i] = EMPTY_ITEM;
        kit[i] = autoFill(arsenal, seen, side, kit as unknown as Loadout, old, old);
      }
    }
  }
  // A cost-2 item's partner slot (ARSENAL-PARTNER; reading, pending review): `FUN_0023fef0` D:L89167-89184 -- the next
  // equipment slot (4 wrapping to 2) is only the default; the walk over slots 2..4 then takes each slot reading empty
  // (0xff) other than the pick's own, so the LAST empty one wins. (The original's slot with no record reads -2, not
  // empty; the port's kit always holds five ids.) r0004's twin is at 0x240010 (+0x120; research 378 section 3): its walk,
  // 0x240064-0x2400c4, is word-identical to r0001's 0x23ff44-0x23ffa4 (the review's re-read of both r0004 images).
  const item = arsenal.items.get(id);
  if (item && item.slotCost === 2 && slot >= 2) {
    let partner = slot === 4 ? 2 : slot + 1;
    for (let i = 2; i <= 4; i++) if (i !== slot && kit[i] === EMPTY_ITEM) partner = i;
    kit[partner] = id === ITEM.LAW ? ITEM.LAW_HEAT : id === ITEM.RPG7 ? ITEM.RPG_ROUND : FULL_SLOT;
  }
  // A launcher primary remembers what it displaces (R4P-221; FUN_0023fef0 D:L89203-89316: the M203 rifles slots 2 and 3,
  // the M79, the MGL and the F2000 slot 2, the other half of the pair kept), then fills its slots. The M203 rifles test
  // slot 2 alone: empty, both ids are none (D:L89301-89306; r4 0x240250-0x240274). The F2000 reads slot 2 with no test
  // (D:L89276-89281); the port's empty slot reads none there.
  if (slot === 0 && old !== id && LAUNCHER_PRIMARIES.has(id)) {
    kept = id === ITEM.M16_203 || id === ITEM.M4_203
      ? (kit[2] === EMPTY_ITEM ? [EMPTY_ITEM, EMPTY_ITEM] : [kit[2]!, kit[3]!])
      : [kit[2]!, kept[1]];
  }
  if (slot === 0) for (const [s, fill] of launcherFill(id)) kit[s] = fill;
  seen = menuValves(valves, kit[0]!);
  return { loadout: kit as unknown as Loadout, valves: seen, remembered: kept };
}

/** One step of the menu: the item put in a slot (`FUN_0023fef0`'s arguments). */
export interface Pick { slot: number; id: number }

/** Why a requested pick is refused (the server's answer; the menu never offers one of these). */
export type PickRefusal = 'slot' | 'unknown' | 'locked' | 'refused';

/**
 * The server's authority over the kit (W4.R6): the picks the menu made, replayed in order through the menu's own rules
 * -- each slot 0-4, each item known, the slot not locked (`slotLocked`), the item one the side may put there
 * (`selectable` under the menu's valves) -- each applied with `pick`, so the kit that results is computed here, never
 * taken from the page. An empty list keeps the kit. The first refused step refuses the request. The remembered pair
 * (R4P-221) is carried from each pick to the next, starting from `remembered` (none by default), and returned.
 */
export function replayPicks(
  arsenal: Arsenal, valves: ReadonlyMap<string, number>, side: Side, current: Loadout, picks: readonly Pick[],
  remembered: Remembered = NO_REMEMBERED,
): { loadout: Loadout; remembered: Remembered } | { refused: PickRefusal; at: number } {
  let kit = current, kept = remembered;
  for (let at = 0; at < picks.length; at++) {
    const { slot, id } = picks[at]!;
    if (!Number.isInteger(slot) || slot < 0 || slot > 4) return { refused: 'slot', at };
    if (!arsenal.items.has(id)) return { refused: 'unknown', at };
    const seen = menuValves(valves, kit[0]!);
    if (slotLocked(seen, side, kit, slot)) return { refused: 'locked', at };
    if (!selectable(seen, side, kit, slot, id)) return { refused: 'refused', at };
    const r = pick(arsenal, valves, side, kit, slot, id, kept);
    kit = r.loadout;
    kept = r.remembered;
  }
  return { loadout: kit, remembered: kept };
}

/** `replayPicks` from nothing remembered, the kit alone returned (the room's, the bots' and the menus' replay). */
export function applyPicks(arsenal: Arsenal, valves: ReadonlyMap<string, number>, side: Side, current: Loadout, picks: readonly Pick[]):
  { loadout: Loadout } | { refused: PickRefusal; at: number } {
  const r = replayPicks(arsenal, valves, side, current, picks);
  return 'refused' in r ? r : { loadout: r.loadout };
}
