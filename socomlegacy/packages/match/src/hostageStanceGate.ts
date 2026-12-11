/**
 * HOSTAGE-START-POSE (research 238 s9; simulation track, reading, pending review): the body's stance gate, as far as it
 * decides an AI hostage's stance online. Pure: the anim set's action names in, the stance the body keeps out.
 *
 * - The controller's request (`FUN_00568440` r0004 D4:L466425-466440; r0001 `FUN_00563100` D:L427285-427300) is applied by
 *   the post-tick (`FUN_00574cf0` r0004 D4:L473451-473456) through `FUN_00567eb0` (r0004 D4:L466243-466275; r0001
 *   `FUN_00562b70` D:L427105-427140), which clears the controller's request and writes the body's (`+0x374`).
 * - The body asks CanChangeStance (r0004 `FUN_00558080` D4:L457618-457770; r0001 `FUN_00552ec0` D:L418914-419016). For a
 *   crouch from standing on a local body it asks CanCrouch (r0004 `FUN_0058ae10` D4:L484996-485022; r0001 `FUN_005857e0`
 *   D:L444332-444360): true for the launcher set; else both actions 0x12 `Crouch` and 0x54 `Pistol crouch` must resolve
 *   in the body's set (its own entries and its include), and no water deeper than 8.5. Refused online with the body at
 *   0 or 2, r0004 copies the request back (`+0x374` = `+0x174`, D4:L457722-457726): the stance is kept, and the next
 *   post-tick re-syncs the controller from the body (`FUN_00604110`; r0001 `FUN_005fc910` D:L509267-509278).
 * - Prone: the prone gate (r0004 `FUN_0058a240`, D4:L457683-457687) is not refused here (water only, by the earlier read);
 *   but SealAnim re-stances `+0x174` from the top play every Tick (D4:L485776-485777), so a body whose set names no
 *   `Prone` keeps the stance its play shows -- the second mechanism, inferred (`STANCE_GATE_PRONE_READING`).
 * - The blend gate, `IsCurrentBlend(body, 0x19)` and the clearance probe (D4:L457633-457714) are not built: the read rules
 *   the probe out as the systematic cause (research 238 s9).
 */

/**
 * An anim set as the gate reads it: its `anim_set_name`, its own entries' action names (`type_name`; for a set the read
 * did not transcribe whole, only the gate's three actions it holds), its `anim_set_anims` count on the disc (`entries`),
 * and its `include` list in the record's order (`include GLOBAL SOLDIER` for the Seal and Guard sets).
 */
export interface StanceAnimSet {
  readonly name: string;
  readonly types: readonly string[];
  readonly entries: number;
  readonly include: readonly StanceAnimSet[];
}

/**
 * The actions the gate asks for, by name: 0x12 `Crouch`, 0x54 `Pistol crouch`, 0x1a `Prone` (the r0001 image's
 * action-type name table at 0x661060; research 238 s9). Reading.
 */
export const STANCE_GATE_ACTIONS_READING = { crouch: 'Crouch', pistolCrouch: 'Pistol crouch', prone: 'Prone' } as const;

/** CanCrouch's water term: refused in water deeper than 8.5 (`FUN_0058ae10` D4:L484996-485022). Reading. */
export const CAN_CROUCH_WATER_READING = 8.5;

/**
 * The prone mechanism (`STANCE_GATE_PRONE_READING`, inferred, reading pending review): a prone request on a set with no
 * `Prone` entry leaves the stance the body held (its top play's), `D4:L485776-485777`.
 */
export const STANCE_GATE_PRONE_READING = 'kept without Prone';

const GLOBAL_SET: StanceAnimSet = { name: 'GLOBAL', types: [], entries: 110, include: [] };
const SOLDIER_SET: StanceAnimSet = { name: 'SOLDIER', types: [], entries: 108, include: [] };
const THREE = ['Crouch', 'Pistol crouch', 'Prone'] as const;

/**
 * Seven of the 18 sets of `RUN/READERC.ZAR` `animset.rdr` (research 238 s9, through `@s2u/archive`'s `Zar` and
 * `parseRdr`; record `anim_set_name`, its `include` and its `anim_set_anims` `type_name`s): the escortee's, its include,
 * the two controls and their second include `SOLDIER`, and the Restrained and launcher sets. `No_weapon anim set`'s ten
 * entries are transcribed whole; for the others only the gate's three actions each holds (GLOBAL's 110 entries and
 * SOLDIER's 108 hold none of the three). Checked against the fixture by `hostageStanceGateDisc.test.ts`. Reading.
 */
export const STANCE_GATE_SETS_READING: Readonly<Record<
  'GLOBAL' | 'SOLDIER' | 'No_weapon anim set' | 'Seal anim set' | 'Guard anim set' | 'Restrained anim set' | 'launcher anim set',
  StanceAnimSet>> = {
  GLOBAL: GLOBAL_SET,
  SOLDIER: SOLDIER_SET,
  'No_weapon anim set': {
    name: 'No_weapon anim set', entries: 10, include: [GLOBAL_SET],
    types: ['Stand', 'Stand -> Crouch', 'Crouch', 'Walk', 'Jog', 'Run', 'Walk backwards', 'Strafe right', 'Strafe left', 'Step'],
  },
  'Seal anim set': { name: 'Seal anim set', entries: 84, include: [GLOBAL_SET, SOLDIER_SET], types: [...THREE] },
  'Guard anim set': { name: 'Guard anim set', entries: 105, include: [GLOBAL_SET, SOLDIER_SET], types: [...THREE] },
  'Restrained anim set': { name: 'Restrained anim set', entries: 15, include: [GLOBAL_SET], types: ['Crouch', 'Prone'] },
  'launcher anim set': { name: 'launcher anim set', entries: 7, include: [GLOBAL_SET], types: ['Crouch'] },
};

/**
 * The escortee's set: `character.rdr` `mp_hostage_extract`'s `anim_set`, `No_weapon anim set` (research 238 s1; the port's
 * `viewer/src/locomotion.ts` `CIV_ANIM_SET`). Every AI hostage the room makes is that character. Reading.
 */
export const ESCORTEE_ANIM_SET_READING: StanceAnimSet = STANCE_GATE_SETS_READING['No_weapon anim set'];

/**
 * Whether `type` resolves in `set`: its own entries, then each include's, in order. `AnimSet::AnimId` (`FUN_005e3e80`,
 * r0001 D:L495932-495953) is a flat lookup by id in the set's own table, with no include walk at lookup time; how an
 * include fills that table at load is not read. It cannot change an answer here: the includes (GLOBAL, SOLDIER) hold
 * none of the gate's three actions, so every set answers from its own entries (research 238 s9, Open).
 */
export function hasAction(set: StanceAnimSet, type: string): boolean {
  return set.types.includes(type) || set.include.some((inc) => hasAction(inc, type));
}

/** CanCrouch (`FUN_0058ae10` D4:L484996-485022): the launcher set always; else `Crouch` and `Pistol crouch`, not in deep water. */
export function canCrouch(set: StanceAnimSet, waterDepth = 0): boolean {
  if (set.name === STANCE_GATE_SETS_READING['launcher anim set'].name) return true;
  const A = STANCE_GATE_ACTIONS_READING;
  return hasAction(set, A.crouch) && hasAction(set, A.pistolCrouch) && !(waterDepth > CAN_CROUCH_WATER_READING);
}

/**
 * The stance the body holds once `requested` is applied from `current`: a crouch CanCrouch refuses is copied back (r0004
 * online, D4:L457722-457726); a prone on a set with no `Prone` keeps the held stance (`STANCE_GATE_PRONE_READING`); a
 * stand is taken.
 */
export function gateStance(set: StanceAnimSet, current: 0 | 1 | 2, requested: 0 | 1 | 2): 0 | 1 | 2 {
  if (requested === current) return current;
  if (requested === 1) return canCrouch(set) ? 1 : current;
  if (requested === 2) return hasAction(set, STANCE_GATE_ACTIONS_READING.prone) ? 2 : current;
  return 0;
}
