import { FIRST_RELEASE_MAPS } from '@s2u/archive/mapNames';
import { MAP_VARIANTS, mapVariant, variantName, type MapVariant, type RdrNode } from '@s2u/archive';
import { DIALOG_EVENTS } from '../dialog';
import type { UiCommandHandler, UiCommandHost } from '../uiCommands';
import type { UiVarManager, UiVarValue } from '../uiVars';
import { VALVE_TYPE, type ValveStore } from '../valves';
import { conditionTokens, type ZAnimRtSet, type ZAnimUiCommand } from '../zanimRuntime';
import { PREVIOUS_SCREEN } from './menuQueue';
import type { WorldEntryCommand } from './worldOfSocomCommands';

/**
 * CREATE GAME (`dlgCreateGame.rdr`, ONL-13; web research 163) and its PLAY LIST (the same dialog's map popup, ONL-14;
 * web research 164): the rows the dialog's own set calls that no earlier task answers -- `SetMission`,
 * `GetAvailableMPMissions`, `RemoveNonSuppressionMaps` and `CreateMPGame` -- with CreateGame1's request and its reply,
 * the two readings the first release imposes (OT.R16's maps, four since OT.R45; OT.R21's standard rules), and the entry a caller runs. Everything else the
 * screen does is its set's ANIMATIONS, replayed by PLAT-08's host as the original's: the rows' cycles and wraps, the
 * private game's password through PLAT-17's keyboard, the popups, the return. `D:L<line>` = a line of
 * `socom2_game.elf.decomp.c`; `S:0x...` a string of the retail ELF. Transcribed, cited, never pasted; reading, pending
 * review.
 *
 * **The entry.** The briefing room (ONL-12) reaches this dialog by its own script -- CREATE GAME's CROSS runs
 * `OnCreateGamePress`: `.DINK`, `SWITCHMENU(dlgCreateGame.rdr)` -- so it needs only this module mounted
 * (`mountCreateGame`) and its gate line removed; `openCreateGame` runs the same switch for a stand-in caller. The way
 * back is the dialog's: TRIANGLE's `create_game_exit` and #295's `create_game_failure` both `SWITCHMENU(PREVIOUS_SCREEN)`.
 *
 * Pure: no DOM, no viewer, no `tools/` (web sprint 6 package boundaries).
 */

/** The dialog. */
export const CREATE_GAME = 'dlgCreateGame.rdr';

/** The rows this module fills (the table's names and handlers, `packages/ui/src/uiCommands.ts`). */
export const CREATE_GAME_COMMAND_ROWS = [
  { name: 'SetMission', fn: 0x27eb50, task: 'ONL-13' },
  { name: 'GetAvailableMPMissions', fn: 0x274940, task: 'ONL-14' },
  { name: 'RemoveNonSuppressionMaps', fn: 0x2791e0, task: 'RSP-1' },
  { name: 'CreateMPGame', fn: 0x27d7d0, task: 'ONL-13' },
] as const;
export type CreateGameCommandName = (typeof CREATE_GAME_COMMAND_ROWS)[number]['name'];

const existing = (name: string, task: string, ...spelt: string[]): WorldEntryCommand => ({ name, state: 'existing', task, spelt });
const parked = (name: string, task: string, why: string): WorldEntryCommand => ({ name, state: 'parked', task, spelt: [], why });
const AFTER_CREATE = '`create_game` after `CreateMPGame` answers 1 goes on to the game join, whose rows are the game lobby\'s (ONL-16a, `GameLobbyCommands.created`); `SetMPMissionSeq` itself is not answered: the play list rides the create request (`CreateGameRequest`), and the server holds it';

/** Every bound function of `dlgCreateGame.rdr`'s chapter (ONL-33's pin, `tools/test/onlineDialogs.pinned.json`) and who answers it. */
export const CREATE_GAME_ENTRY_COMMANDS: readonly WorldEntryCommand[] = [
  existing('SwitchMenu', 'PLAT-10', 'SWITCHMENU'), existing('PopUpDialog', 'PLAT-10', 'POPUPDIALOG'), existing('KillPopUp', 'PLAT-10', 'KILLPOPUP'),
  existing('ActivateButton', 'PLAT-10'), existing('EnableButton', 'PLAT-10'), existing('DisableButton', 'PLAT-10'),
  existing('SuspendMenuInput', 'PLAT-11'), existing('GetTextInput', 'PLAT-17'), existing('StopAllSounds', 'PLAT-23'), existing('VagStreaming', 'PLAT-23'),
  existing('ClearUIVar', 'MENU-01a'), existing('TestUIVar', 'MENU-01a'),
  existing('CompareValues', 'ONL-06'), existing('PruneUIVarSpaces', 'ONL-06'), existing('NetCensorText', 'ONL-06'),
  existing('NetCnfClose', 'ONL-01'), existing('NetCnfUninit', 'ONL-01', 'NetCnfUnInit'), existing('UnInitNetwork', 'ONL-10'),
  existing('IsMemberOfClan', 'ONL-09'),
  { name: 'SetMission', state: 'here', task: 'ONL-13', spelt: [] },
  { name: 'GetAvailableMPMissions', state: 'here', task: 'ONL-14', spelt: [] },
  { name: 'CreateMPGame', state: 'here', task: 'ONL-13', spelt: [] },
  existing('ConnectToGameServer', 'ONL-16a'), parked('SetMPMissionSeq', 'ONL-16a', AFTER_CREATE),
  existing('JoinGameServer', 'ONL-16a'), existing('DisconnectFromGameServer', 'ONL-16a'),
  parked('HostLANGame', 'MENU-08', '`create_game` with `ComeFromLan` 1: the LAN game, not on the online path'),
  { name: 'RemoveNonSuppressionMaps', state: 'here', task: 'RSP-1', spelt: [] },
  existing('CopyUIVar', 'MENU-01'),
  // ONL-22 (research 315 §6 E5): `OnMultiplayerDisconnect` (UIanim.rdr), before UnInitNetwork -- the lobby's teardown
  // (`FUN_0027dc90` -> `FUN_002f4240`, D:L126213-126220), ONL-10's module's (`logoffCommands.ts`).
  existing('LobbyBailout', 'ONL-22'),
];

// ---- the mission list (`missionlist.rdr`) ----

/** One `missionlist.rdr` record as `FUN_002c9540` reads it (D:L168844-168906): NUMBER, NAME, TYPE, MULTIPLAYER. */
export interface MissionRecord { number: number; name: string; type: number; multiplayer: boolean }

/** TYPE's words (`FUN_002c9540` D:L168877-168906, the strings from S:0x3f2e68): anything else 0. */
export const MISSION_TYPES: Readonly<Record<string, number>> = { BREACH: 1, DEMOLITION: 2, ESCORT: 3, EXTRACTION: 4, SUPPRESSION: 5 };
/** SUPPRESSION: the type a respawn game keeps (`FUN_00274940`'s `== 5`, D:L121528-121530). */
export const SUPPRESSION_TYPE = 5;

const scalar = (n: RdrNode | undefined): string | null => (typeof n === 'string' ? n : Array.isArray(n) ? scalar(n[0]) : null);
function records(n: RdrNode): RdrNode[][] {
  if (!Array.isArray(n)) return [];
  return n.some((v) => typeof v === 'string') ? [n] : n.flatMap(records);
}

/** `missionlist.rdr` (`RUN/READERC.ZAR`) read record by record, in its order (the order of the game's mission table). */
export function missionRecords(rdr: RdrNode): MissionRecord[] {
  return records(rdr).flatMap((r) => {
    const get = (key: string): RdrNode | undefined => { const i = r.findIndex((v) => v === key); return i >= 0 ? r[i + 1] : undefined; };
    const number = Number(scalar(get('NUMBER')) ?? NaN), name = scalar(get('NAME'));
    if (!Number.isInteger(number) || name === null) return [];
    return [{ number, name, type: MISSION_TYPES[(scalar(get('TYPE')) ?? '').toUpperCase()] ?? 0, multiplayer: r.includes('MULTIPLAYER') }];
  });
}

// ---- the PLAY LIST (ONL-14) ----

/** The two rows `FUN_00274940` puts first when respawn is off (D:L121503-121512): Medley 0xfe (S:0x3ee8c8), Random 0xff (S:0x3ee8d0). */
export const PLAY_LIST_MEDLEY = { number: 0xfe, name: 'Medley' } as const;
export const PLAY_LIST_RANDOM = { number: 0xff, name: 'Random' } as const;

/**
 * The default maps, what CREATE GAME offers (OT.R16, OT.R32; OT.R45, the owner 2026-10-12: NIGHT STALKER the fourth):
 * MP2 Frostfire, MP7 Night Stalker, MP51 Vigilance, MP72 Crossroads; since V13-2 / V13-3 (OT.R58 amended by the owner
 * 2026-11-07, plan V13.R1) MP12 The Ruins (V13-2) and MP1 Blizzard (V13-3), both DEMOLITION (`missionlist.rdr` TYPE 2; with RESPAWN on
 * `availableMissionRows` leaves them out at the source, as `FUN_00274940` does, D:L121528-121530); since DF-14 (OT.R58
 * amended a second time by the owner's word of 2026-11-08, the DF plan's DF.R1, pending his confirmation at the merge,
 * H429) MP6 Desert Glory and MP71 Fish Hook, both EXTRACTION (`missionlist.rdr` TYPE 4, `FUN_002c9540` D:L168877-168906;
 * research 192 G2), classic only (DF.R2): left out with RESPAWN on by the same filter, and a respawn create on either
 * plays classic (`playedRules`, `FUN_002a7560` D:L149405-149431) -- since DGR A2 (MISSION OT.R137, the owner's intentional
 * divergence; his order of 2026-12-05) Desert Glory alone is listed with RESPAWN on too and plays respawn, by the page's
 * `respawnAlso` hook from `DESERT_GLORY_RESPAWN_ADAPTATION`; Fish Hook stays classic; since the owner's B5 and S9 (2026-11-21: "New maps:
 * ABANDONED and SHADOW FALLS only, each after a walk"; "an AGENT WALKS each in a real browser, FILMED ...; NO BOTS on them
 * until he says") MP5 Abandoned and MP64 Shadow Falls, both SUPPRESSION (`missionlist.rdr` TYPE 5; research 192: SUPPRESSION
 * 2, 5, 8, 51, 64, 81), so listed with RESPAWN on and off, and never in `BOT_MAPS` (`packages/match/src/botGates.ts`); since
 * RN-1 (the owner, 2026-11-24, relayed by the main controller: "we're including rats nest in the rotation"; its filmed
 * walk before the merge and no bots, the controller's ruling as B5's) MP8 Rat's Nest, SUPPRESSION (`missionlist.rdr` TYPE
 * 5, the 18th of its 22 multiplayer records), listed with RESPAWN on and off, not in `BOT_MAPS`; since R41 (the owner's word
 * of 2026-11-29, relayed by the controller: "yes on mixer and foxhunt tuesday") MP52 The Mixer and MP53 Foxhunt, both
 * ESCORT (`missionlist.rdr` TYPE 3, `FUN_002c9540` D:L168877-168906; the 2nd and 3rd of its 22 multiplayer records), classic
 * only as DF-14's: left out with RESPAWN on by `availableMissionRows` as `FUN_00274940` does (D:L121528-121530; the respawn
 * list unchanged, [51, 64, 2, 5, 8]), a respawn create on either played classic (`playedRules`), and not in `BOT_MAPS` (no
 * bots, the owner's S9); since OT.R193 (the owner's word of 2026-12-04 in the main controller's seat, "Requim and Chain
 * reaction"; the main controller's R518, and R529 / R532: MP83 alone for v0.4.40, MP81 later) MP83 Requiem, DEMOLITION
 * (`missionlist.rdr` TYPE 2, `FUN_002c9540` D:L168877-168906; research 192 G2; the 12th of its 22 multiplayer records,
 * between MP82 and MP1), classic only as V13-2's: left out with RESPAWN on by `availableMissionRows` as `FUN_00274940`
 * does (D:L121528-121530; the respawn list unchanged, [51, 64, 2, 5, 8]), a respawn create on it played classic
 * (`playedRules`), and not in `BOT_MAPS` (OT.R193: no bots until the owner says); since R993 (the owner's word of 2026-12-06
 * in the main controller's seat, during his playtest: "ship it as a possible known issue, ill check later"; it replaces R522
 * A (1)'s wait on the crane's sound, LATER 2025 (2)) MP81 Chain Reaction, SUPPRESSION (`missionlist.rdr` TYPE 5; research
 * 192: SUPPRESSION 2, 5, 8, 51, 64, 81; the 10th of its 22 multiplayer records, between MP73 and MP82), listed with RESPAWN
 * on and off (the respawn list [51, 64, 81, 2, 5, 8]), not in `BOT_MAPS` (R522 A (2): no bots); since DT (lane DT, the
 * sixteenth; the owner's word of 2026-12-09: "Let's bite off death trap and sujo, death trap planned for thursday and sujo
 * planned for sunday") MP11 Death Trap, EXTRACTION (`missionlist.rdr` TYPE 4, `FUN_002c9540` D:L168877-168906; research
 * 192 G2: EXT 6, 10, 11, 71; MP11 the 21st of its 22 multiplayer records, between MP10 and MP12, research 164), classic
 * only as Fish Hook: left out with RESPAWN on by `availableMissionRows` as `FUN_00274940` does (D:L121528-121530; the
 * respawn list unchanged, [51, 64, 81, 2, 5, 8]), a respawn create on it played classic (`playedRules`), and not in
 * `BOT_MAPS` (no bots); since SJ (the seventeenth; the owner's word of 2026-12-09, above, and of 2026-12-13 in the main
 * controller's seat: "we are going to build and have sujos list entry ready for release, assuming it is ready") MP61 Sujo,
 * BREACH (`missionlist.rdr` TYPE 1, `FUN_002c9540` D:L168877-168906; research 192 G2: BRE 61, 62, 73; MP61 the 4th of its
 * 22 multiplayer records, between MP53 and MP62, research 164), classic only as Death Trap: left out with RESPAWN on by
 * `availableMissionRows` as `FUN_00274940` does (D:L121528-121530; the respawn list unchanged, [51, 64, 81, 2, 5, 8]), a
 * respawn create on it played classic (`playedRules`), and not in `BOT_MAPS` (no bots); since SS (lane MAPS piece 10, the
 * eighteenth; the owner's word of 2026-12-19 in the main controller's seat: "Would like sandstorm next"; the main controller's ruling of the same day: built now, held out of every release host's MAPS line, the offer his own step) MP73 Sandstorm, BREACH
 * (`missionlist.rdr` TYPE 1, `FUN_002c9540` D:L168877-168906; research 192 G2: BRE 61, 62, 73; MP73 the 9th of its 22
 * multiplayer records, between MP72 and MP81, as `createGameCommands.test.ts` reads it off the disc), classic only as Sujo:
 * left out with RESPAWN on by `availableMissionRows` as `FUN_00274940` does (D:L121528-121530; the respawn list unchanged,
 * [51, 64, 81, 2, 5, 8]), a respawn create on it played classic (`playedRules`), and not in `BOT_MAPS` (no bots). In stem
 * order (a set:
 * the rows are drawn in `missionlist.rdr`'s order, `availableMissionRows`). **The one source**: central's
 * `FIRST_RELEASE_MAPS` (`packages/central/src/lobby.ts`) is these numbers as `MP<n>` stems, not a second list. On every
 * host, the nightly included (OT.R58): a server's offer only narrows them (`CreateGameCommandsOptions.offered`).
 */
export { FIRST_RELEASE_MAPS };

/**
 * PLAY_LIST_FIRST_RELEASE_READING (OT.R16; the owner's three-map list, 2026-10-07; OT.R45's fourth, 2026-10-12; V13-2's
 * fifth and V13-3's sixth, OT.R58 amended 2026-11-07; DF-14's seventh and eighth, OT.R58 amended 2026-11-08, DF.R1; the
 * owner's B5's ninth and tenth, 2026-11-21; RN-1's eleventh, 2026-11-24; R41's twelfth and thirteenth, 2026-11-29;
 * OT.R193's fourteenth, 2026-12-04; R993's fifteenth, 2026-12-06; DT's sixteenth, 2026-12-09; SJ's seventeenth, 2026-12-13; SS's eighteenth, 2026-12-19):
 * `GetAvailableMPMissions` lists only the maps the release offers -- Vigilance, The Mixer, Foxhunt, Sujo, Shadow Falls,
 * Fish Hook, Crossroads, Sandstorm, Chain Reaction, Requiem, Blizzard, Frostfire, Abandoned, Desert Glory, Night Stalker, Rat's Nest,
 * Death Trap and The Ruins, in `missionlist.rdr`'s order (of its 22 multiplayer records MP51 is the 1st, MP52 the 2nd, MP53 the 3rd, MP61 the 4th, MP64 the
 * 6th, MP71 the 7th, MP72 the 8th, MP73 the 9th, MP81 the 10th, MP83 the 12th, MP1 the 13th, MP2 the 14th, MP5 the 15th, MP6 the 16th, MP7 the 17th, MP8 the 18th, MP11 the 21st, MP12 the 22nd;
 * `createGameCommands.test.ts` reads them off the disc) -- and leaves every other row out at the source, as the
 * original's own `FUN_00274940` leaves out the maps a game cannot play (with respawn on, every mission not SUPPRESSION, D:L121528-121530; a mission whose archive is absent, D:L121535) rather
 * than disabling them: every row listed can be taken, and nothing the list binds is swallowed. Medley (0xfe) and Random
 * (0xff) are left out too: they are not maps the release offers, and they would play maps it does not -- the
 * original's `SetMPMissionSeq` expands Medley over every present multiplayer mission and Random draws any (research
 * 203 §14), the page answers no `SetMPMissionSeq` at all (`AFTER_CREATE`), and the server refuses any map outside its
 * `FIRST_RELEASE_MAPS` (`MAP_NOT_OFFERED_STATUS_PLACEHOLDER`). With no Medley row the set's own Medley test is retired
 * (`PLAY_LIST_NO_MEDLEY_ROW_READING`). Until 2026-10-07 the 24 rows were listed and the 21 not offered keyed `DISABLED`
 * in a grey `COLOR`, on which SQUARE, TRIANGLE and RIGHT were swallowed (research 164 §3). A deviation from the
 * original's rows for the first release. [reading]
 */
export const PLAY_LIST_FIRST_RELEASE_READING = 'only the offered maps listed (Vigilance, The Mixer, Foxhunt, Sujo, Shadow Falls, Fish Hook, Crossroads, Sandstorm, Chain Reaction, Requiem, Blizzard, Frostfire, Abandoned, Desert Glory, Night Stalker, Rat\'s Nest, Death Trap, The Ruins); the rest, Medley and Random included, left out at the source' as const;

/**
 * PLAY_LIST_NO_MEDLEY_ROW_READING: the set's `add_a_mission` takes row 0 for Medley whenever respawn is off
 * (`IF tmp_idx == 0 AND mp_allow_respawn == 0`: the selection cleared, the row added alone, `IsMedleyGame` 1 and the
 * focus held in SELECTED MAPS LIST) -- true of every list the original's `FUN_00274940` builds, which writes Medley
 * first exactly when respawn is off (D:L121503-121512). The first release's list has no Medley row
 * (`PLAY_LIST_FIRST_RELEASE_READING`), so row 0 is VIGILANCE, and the test would make it a Medley: CROSS on it wiped
 * the maps already added and kept the others out. `playListSets` retires the test -- its first token `tmp_idx == 0`
 * becomes `tmp_idx < 0`, one byte of `dlgCreateGame.rdr`'s set, so it never holds -- while the list lists no Medley;
 * every other command of the set is the disc's. A deviation from the original's script, the consequence of its rows'.
 * [reading]
 */
export const PLAY_LIST_NO_MEDLEY_ROW_READING = 'add_a_mission\'s `tmp_idx == 0` read as `tmp_idx < 0` (never) while no Medley row is listed' as const;

/** The valve ops' bytes (`UI_VALVE_OPS`, `FUN_00353fd0`): `==` and `<`. */
const VALVE_OP_EQ = 2, VALVE_OP_LT = 4;
/** The zAnim VALVE command (0:61) and IF (0:2). */
const ZCMD_VALVE = 61, ZCMD_IF = 2;

/**
 * The menu's sets with `PLAY_LIST_NO_MEDLEY_ROW_READING` applied: in `dlgCreateGame.rdr`'s `add_a_mission`, the IF
 * whose first token is `tmp_idx == 0` has that token's op byte (+12) made `<`. Anything else -- another set, a set
 * without that IF, a list that offers Medley -- is returned as it was; the sets handed in are not written.
 */
export function playListSets(sets: readonly ZAnimRtSet[]): ZAnimRtSet[] {
  if ((FIRST_RELEASE_MAPS as readonly number[]).includes(PLAY_LIST_MEDLEY.number)) return [...sets];
  return sets.map((set) => {
    if (set.name.toLowerCase() !== CREATE_GAME.toLowerCase()) return set;
    let changed = false;
    const anims = set.anims.map((anim) => {
      if (anim.name !== 'add_a_mission') return anim;
      const sequences = anim.sequences.map((q) => {
        const commands = q.commands.map((c) => {
          if (c.set !== 0 || c.cmd !== ZCMD_IF) return c;
          const first = conditionTokens(c)[0];
          if (!first || first.set !== 0 || first.cmd !== ZCMD_VALVE || first.bytes.length < 16) return c;
          const v = new DataView(first.bytes.buffer, first.bytes.byteOffset, first.bytes.byteLength);
          if (anim.names[v.getUint32(4, true)] !== 'tmp_idx' || v.getUint32(8, true) !== 0 || v.getUint8(12) !== VALVE_OP_EQ) return c;
          const bytes = c.bytes.slice();
          bytes[first.offset - c.offset + 12] = VALVE_OP_LT;
          changed = true;
          return { ...c, bytes };
        });
        return { ...q, commands };
      });
      return { ...anim, sequences };
    });
    return changed ? { ...set, anims } : set;
  });
}

/**
 * MISSION_ARCHIVE_PRESENT_READING: `FUN_00274940` lists a mission only when `FUN_002c94f0` finds its archive. The page
 * serves the player's own disc, whose `RUN/` holds every multiplayer map's `.ZDB`; with no `present` hook every mission
 * is taken as present. [reading]
 */
export const MISSION_ARCHIVE_PRESENT_READING = 'no hook: every multiplayer mission present (the retail disc holds all 22)' as const;

const S = (value: string): UiVarValue => ({ type: 'string', value });
const I = (value: number): UiVarValue => ({ type: 'int', value });
const A = (value: UiVarValue[]): UiVarValue => ({ type: 'array', value });

/** One row as `FUN_00274940` builds it (D:L121538-121547): [number, name]. */
function missionRow(number: number, name: string): UiVarValue {
  return A([I(number), S(name)]);
}

/**
 * `FUN_00274940`'s rows (D:L121473-121555): with respawn off (the valve `mp_allow_respawn`, S:0x3ee8b0, not 1) Medley and
 * Random first; then each mission of the table (`DAT_00441658`, `missionlist.rdr`'s order) flagged multiplayer (+0xc),
 * of type SUPPRESSION when respawn is on (+0x14), whose archive is present (`FUN_002c94f0`). OT.R16 leaves out every
 * row not offered, Medley and Random among them (`PLAY_LIST_FIRST_RELEASE_READING`); `offered` by default
 * `FIRST_RELEASE_MAPS`.
 *
 * DAY-4 (DAY.R5, DAY.R7; `docs/plans/2026-11-23-day-mode.md`): right after a map's row, and so under that row's own
 * filters, each of its variants' rows that `variantOffered` names (`variantRows`) -- a departure the owner ruled
 * (NXS.R4), drawn in the original's row shape. Absent, none: a caller that lists maps, not CREATE GAME's rows (the
 * loadout editor's `missionRowsOf`), is unchanged; `GetAvailableMPMissions` hands `acceptedVariant` or the all-maps word.
 */
export function availableMissionRows(missions: readonly MissionRecord[], o: {
  respawn: boolean; present?: (n: number) => boolean; offered?: (n: number) => boolean;
  /**
   * DGR A2 (MISSION OT.R137, the owner's intentional divergence): a mission listed with RESPAWN on although not
   * SUPPRESSION -- the page hands the one constant's test (`viewer/src/net/rules.ts` `ownerRespawnMap`, by `MP<n>` and
   * TYPE; since OT.R282 every map). Absent, none: the original's rows (`FUN_00274940` D:L121528-121530). Asked for
   * the map and for each version of it, each answer its own row's.
   */
  respawnAlso?: (n: number, type: number, variant?: MapVariant) => boolean;
  /** DAY.R7: a variant listed beside its map (`acceptedVariant`, plus development time-of-day rows with all maps); absent, none. */
  variantOffered?: (n: number, v: MapVariant) => boolean;
}): UiVarValue[] {
  const offered = o.offered ?? ((n: number) => (FIRST_RELEASE_MAPS as readonly number[]).includes(n));
  const out: UiVarValue[] = [];
  if (!o.respawn) for (const r of [PLAY_LIST_MEDLEY, PLAY_LIST_RANDOM]) if (offered(r.number)) out.push(missionRow(r.number, r.name));
  for (const m of missions) {
    if (!m.multiplayer || !(o.present?.(m.number) ?? true) || !offered(m.number)) continue;
    const allowed = (variant?: MapVariant) => !o.respawn || respawnMissionAllowed(m, o.respawnAlso, variant);
    if (allowed()) out.push(missionRow(m.number, m.name));
    const offerVariant = o.variantOffered;
    if (offerVariant) out.push(...variantRows(m.number, (n, v) => allowed(v) && offerVariant(n, v)));
  }
  return out;
}

/** Product adaptation. Check both the base and its alternate independently when offering rows and pruning a saved list. */
function respawnMissionAllowed(m: MissionRecord, also?: CreateGameCommandsOptions['respawnAlso'], variant?: MapVariant): boolean {
  return m.type === SUPPRESSION_TYPE || also?.(m.number, m.type, variant) === true;
}

/**
 * DAY-4 (DAY.R5): a listed map's variant rows, in `MAP_VARIANTS`' order: each in the original's row shape
 * (`missionRow`, `FUN_00274940` D:L121538-121547), its name `variantName` -- the map's name in the disc's caps and the
 * table's word (`[5, 'ABANDONED (DAY)']`) -- for each variant `offered` names; none without it.
 */
function variantRows(number: number, offered: (n: number, v: MapVariant) => boolean): UiVarValue[] {
  return MAP_VARIANTS.filter((v) => v.level === number && offered(number, v.variant)).map((v) => missionRow(number, variantName(number, v.variant)!));
}

/** DAY.R7: a variant in the release's offer -- the table's `accepted` (DAY-R1: MP5 day); a pair off the table never. */
export function acceptedVariant(number: number, variant: MapVariant): boolean {
  return mapVariant(number, variant)?.accepted === true;
}

/** PLAYLISTVAR's map numbers (`accept_play_list`'s `GetContents`: each row [number, name]). */
export function playListNumbers(v: UiVarValue | undefined): number[] {
  if (!v || v.type !== 'array') return [];
  return v.value.flatMap((row) => {
    const first = row.type === 'array' ? row.value[0] : row;
    return first && first.type === 'int' ? [first.value] : [];
  });
}

/**
 * DAY-4 (DAY.R5): PLAYLISTVAR's variant positions, 0-based -- the rows whose name is a variant's name for their own
 * number (`variantName`, `MAP_VARIANTS`); the variant is read back from the selected row's name, so the row keeps the
 * original's [number, name] shape and `playListNumbers` (GameStats' map bytes) is unchanged.
 */
export function playListVariants(v: UiVarValue | undefined): number[] {
  if (!v || v.type !== 'array') return [];
  return v.value.flatMap((row, i) => {
    if (row.type !== 'array') return [];
    const [n, name] = row.value;
    if (n?.type !== 'int' || name?.type !== 'string') return [];
    return MAP_VARIANTS.some((x) => x.level === n.value && variantName(n.value, x.variant) === name.value) ? [i] : [];
  });
}

// ---- CREATE (ONL-13) ----

/** CreateGame1's fields as `FUN_002edda0` fills them (D:L190525-190578): SVC-06's `CreateGameRequest`. */
export interface CreateGameRequest {
  applicationId: number; minPlayers: number; maxPlayers: number; gameLevel: number; gameName: string; gamePassword: string;
  spectatorPassword: string; playerSkillLevel: number; rulesSet: number; genericField1: number; genericField2: number;
  genericField3: number; gameHostType: number;
  /**
   * DAY-4 (DAY.R5): the play list's variant positions (`playListVariants`), 0-based; present only when non-empty. Not
   * one of CreateGame1's fields: an additive field of our own create body (product track's wire, DAY.R1).
   */
  variants?: number[];
  /**
   * CREATE-GAME-CUSTOM (`./createGameCustom`): EQUIPMENT's CUSTOM list -- the items banned, ascending, and the lethal-grenade
   * limit; present only while CUSTOM holds something. Not one of CreateGame1's fields: an additive field of our own create
   * body, as `variants`.
   */
  bans?: { items: number[]; grenades: number };
}
/** The 0x1e reply cbCreateGame reads (`FUN_002ee090`): the status +0x18, the world id +0x1c. */
export interface CreateGameReply { status: number; mediusWorldId: number; /** LINK-1: the share id, when the server sent one. */ lobbyId?: string }
/** `/lobby/create-game` (SVC-06, mounted by SVC-07a). A rejection is a request never answered (a 401 included: the page has handed it to the session lost). */
export interface CreateGameService { createGame(req: CreateGameRequest): Promise<CreateGameReply> }

/** The application id (`FUN_002edda0`'s 0x28e8). */
export const CREATE_GAME_APPLICATION_ID = 0x28e8;
/** GF2's 65000 (D:L190573): the s4 report's `GenericField2:0000FDE8`. */
export const CREATE_GAME_GENERIC_FIELD2 = 65000;
/** cbCreateGame's one status of its own (`FUN_002ee090` D:L190609: `-0x3cf`): Horizon's GameNameExists. */
export const CREATE_GAME_NAME_EXISTS = -975;
/** The suffix `FUN_002f9410` puts between the typed name and the room's (S:0x3f5af8). */
export const GAME_NAME_ROOM_SEPARATOR = '$~';
/** `mp_game_sort_order`'s value for a created game (`FUN_002f9410` D:L197764-197769). */
export const CREATED_GAME_SORT_ORDER = 0x7f;

/** The values a created game hands the game lobby (ONL-16a) for its world report and GameStats. */
export interface CreatedGame {
  mediusWorldId: number;
  /** LINK-1: the share id from the create reply, so the host can copy it before the list refreshes. */
  lobbyId?: string;
  gameName: string;
  request: CreateGameRequest;
  /** PLAYLISTVAR's map numbers in order (SetMPMissionSeq's input, ONL-16a's). */
  playList: number[];
  /** The valves the world report and GameStats read (`FUN_002ef590`, `FUN_002f7c40`), as the screen left them. */
  valves: Record<string, number>;
}

/** The valves `CreatedGame.valves` carries. */
export const CREATED_GAME_VALVES = [
  'MaxPlayersValve', 'MaxSpectatorsValve', 'mp_max_rounds', 'mp_max_round_time', 'mp_friendly_fire', 'mp_allow_respawn', 'EQlimit',
  'mp_rank_restrictions', 'CreateClanAffiliation', 'PasswordValve',
] as const;

/**
 * GF3 (`FUN_002e99f0` D:L188258-188282 after `FUN_002e9840(CreateClanAffiliation)` D:L188174-188201): affiliation 1..4
 * as the nibble 0xa..0xd over the clan id (`DAT_0044f59c`, -1 with no clan); 0 with none.
 */
export function clanField(affiliation: number, clanId: number): number {
  if (affiliation < 1 || affiliation > 4) return 0;
  return (((0xa + affiliation - 1) << 28) | clanId) | 0;                // DAT_0044f778 | 0xa0000000 .. 0xd0000000, as an int32
}

/**
 * CREATE_GAME_STATE_ADAPTATION: `CreateMPGame` (`FUN_002f9410`) queues the lobby's state 13, whose entry
 * (`FUN_002edda0` with 1) sends CreateGame1 on the next step; here the request is sent in the row's own call (the page's
 * lobby has no state 13; the screen reads only `socom_online_state` 17, which a create never sets). The fields, the
 * order of the checks and the events are the original's. A browser adaptation of the transport (OT.R27).
 */
export const CREATE_GAME_STATE_ADAPTATION = 'CreateGame1 sent in CreateMPGame\'s call; no lobby state 13 queued' as const;

/**
 * CREATE_LOCAL_CHECKS_READING: before queuing, `FUN_002f9410` finds the room by MEDIUS_LOBBY_NAME among the client's
 * rooms (`FUN_002e4470`) and looks the full name up (`FUN_002e4570`); either failing posts MP_GAME_NAME_EXISTS
 * (S:0x3f5b00) and answers 0. Here the room is the caller's world id (`roomWorldId`, the briefing room's
 * `DAT_0066a538`): none (-1) posts the event as a room not found does; the name's look-up is the server's -975, which
 * posts the same event and so the same #294. [reading]
 */
export const CREATE_LOCAL_CHECKS_READING = 'no room id: MP_GAME_NAME_EXISTS; a taken name: the server\'s -975 (the same event)' as const;

/**
 * GAME_LOBBY_GATE_READING: a success keeps the world id and queues state 15, JoinGame (`FUN_002ee090` D:L190637-190641);
 * the screen's `create_game` waits for state 17 and then connects and joins (`ConnectToGameServer`, `SetMPMissionSeq`,
 * `JoinGameServer`, `SWITCHMENU(dlgGameLobby.rdr)`) -- the game lobby, ONL-16a's (research 165 §5): its `created` takes the
 * game and answers true, and the script goes on into the lobby. Only a mount with no lobby (`created` absent, or not
 * answering true: a test's) hands the game over and returns to the caller (`SWITCHMENU(PREVIOUS_SCREEN)`, as TRIANGLE
 * does); that game stays pending on the server -- its host never joined -- until the host's next create replaces it
 * (`GAMES_PER_HOST_PLACEHOLDER`) or the session ends. [reading]
 */
export const GAME_LOBBY_GATE_READING = 'a success handed to `created`, which takes it into the game lobby (ONL-16a); SWITCHMENU(PREVIOUS_SCREEN) only for a mount with no lobby' as const;

/**
 * RESPAWN_ROW_DISABLED_READING (OT.R21; since OT.R71 only where respawn is not offered -- `respawnRules` false, a test's):
 * RESPAWN is drawn and not selectable. OT.R71 (2026-10-22) offers respawn on every server that hosts games, so by default
 * the row is the original's own, which `init_cg_screen` never disables (research 163 section 3). The original's way with a row that
 * cannot be taken on this screen is `DisableButton`: `init_cg_screen` disables CLAN OPTIONS for a player in no clan,
 * `refresh_cg_screen` ROUND TIME and ROUND COUNT while respawn is on; the layout gives RESPAWN its `DISABLED` look (the
 * text 50 50 50) and the ring passes a disabled row. So `SetMission`, `init_cg_screen`'s first statement on every
 * arrival, runs `DisableButton(Respawn)` after its own body, with the screen's other disables; nothing in the set enables
 * RESPAWN again. The respawn valve stays 0, the request's RulesSet 0, and the server refuses a game asking for respawn
 * (`RESPAWN_REFUSED_STATUS_PLACEHOLDER`). [reading]
 */
export const RESPAWN_ROW_DISABLED_READING = 'DisableButton(Respawn) with init_cg_screen\'s first row, every arrival' as const;

// ---- the defaults (OT.R230) ----

/**
 * CREATE_GAME_ROUND_MINUTES_READING: the original's ROUND TIME default, in minutes. `dlgCreateGame.rdr`'s set
 * (`RUN/UIZANIM.ZAR`) writes `VALVE RTimeValve = 6` in `init_cg_screen`'s first arrival (`CreateGameSettingsChanged` 0)
 * and in RESTORE DEFAULTS' `SetDefaultStatus`; `refresh_cg_screen` draws it as #275 "6 minutes" and writes
 * `mp_max_round_time` 360. ROUND TIME's values are `SetRT_valve`'s 4 -> 5 -> ... -> 10 -> 4 (#273-#279, 240..600 s).
 * Research 163 R163.1, R163.2; `tools/test/onlineDialogs.pinned.json`; held against the disc's set by
 * `createGameDefaults.test.ts`. The screen starts at `CREATE_GAME_ROUND_MINUTES_OWNER` instead. [reading]
 */
export const CREATE_GAME_ROUND_MINUTES_READING = 6;

/**
 * CREATE_GAME_FRIENDLY_FIRE_READING: the original's FRIENDLY FIRE on the first arrival. `init_cg_screen` does not write
 * `mp_friendly_fire`, so the row shows the valve as it stands: `global_valves.rdr` (`RUN/READERC.ZAR`) declares it 0
 * (viewer `test/golden/global-valves.json`), "Friendly Fire is disabled." (#257). Research 163 R163.2. The screen starts
 * at `CREATE_GAME_FRIENDLY_FIRE_OWNER` instead. [reading]
 */
export const CREATE_GAME_FRIENDLY_FIRE_READING = 0;

/**
 * CREATE_GAME_RESTORE_FRIENDLY_FIRE_READING: the original's RESTORE DEFAULTS friendly fire: `SetDefaultStatus` writes
 * `VALVE mp_friendly_fire = 1`, "Friendly Fire is enabled." (#258). Research 163 R163.2, section 7 (research 203's
 * "default 1" is this one). Equal to `CREATE_GAME_FRIENDLY_FIRE_OWNER`, so the disc's own write stands. [reading]
 */
export const CREATE_GAME_RESTORE_FRIENDLY_FIRE_READING = 1;

/**
 * CREATE_GAME_ROUND_MINUTES_OWNER (OT.R230; the owner, in the main controller's seat, 2026-12-09, verbatim, accepting a
 * player's request: "accept this feature request <-- Can we have the default for creating rooms set to 4 minute rounds
 * and friendly fire enabled since this is the set norm for the community. Thank you"): an INTENTIONAL DEPARTURE from the
 * original's default (`CREATE_GAME_ROUND_MINUTES_READING`, 6). CREATE GAME's first arrival and RESTORE DEFAULTS start
 * ROUND TIME at 4 minutes (#273, `mp_max_round_time` 240) -- `SetRT_valve`'s own first value, so no row value is added --
 * by `createGameDefaultSets`. Every value stays choosable; a later arrival restores the player's saved settings as the
 * original does (`create_game_exit`, `init_cg_screen` with `CreateGameSettingsChanged` 1).
 */
export const CREATE_GAME_ROUND_MINUTES_OWNER = 4;

/**
 * CREATE_GAME_FRIENDLY_FIRE_OWNER (OT.R230; the owner's words of 2026-12-09 at `CREATE_GAME_ROUND_MINUTES_OWNER`): an
 * INTENTIONAL DEPARTURE from the original's first arrival (`CREATE_GAME_FRIENDLY_FIRE_READING`, 0). CREATE GAME's first
 * arrival (`CreateGameSettingsChanged` not 1) starts FRIENDLY FIRE on: `SetMission`, `init_cg_screen`'s first
 * statement, writes `mp_friendly_fire` 1 before the screen draws it. RESTORE DEFAULTS already writes 1
 * (`CREATE_GAME_RESTORE_FRIENDLY_FIRE_READING`). A later arrival leaves the valve as the player left it, as the original.
 */
export const CREATE_GAME_FRIENDLY_FIRE_OWNER = 1;

/** The VALVE command's assignment op (`FUN_00353fd0` op 11, D:L252215-252228) and its flags (+13): 2 named, 0x10 a valve operand. */
const VALVE_OP_SET = 11, VALVE_FLAG_NAMED = 2, VALVE_FLAG_OPERAND_VALVE = 0x10;
/** The two animations that write ROUND TIME's default: the first arrival's and RESTORE DEFAULTS'. */
const ROUND_TIME_DEFAULT_ANIMATIONS: readonly string[] = ['init_cg_screen', 'SetDefaultStatus'];
/**
 * The words `FrontEndMachine.boot` warns with, once, when `createGameDefaultSetsStatus` could not match exactly its two
 * writes (OT.R230's guard): the disc's script then runs as the disc gives it.
 */
export const CREATE_GAME_DEFAULT_SETS_UNMATCHED = 'CREATE GAME defaults not applied: the disc script did not hold exactly one RTimeValve = 6 in init_cg_screen and one in SetDefaultStatus, so it runs with the defaults of the supplied disc' as const;

/**
 * What `createGameDefaultSetsStatus` did: `applied` both writes rewritten; `unmatched` a CREATE GAME set held other than
 * exactly its two writes, so every set is returned as given; `absent` no CREATE GAME set handed in (nothing to apply);
 * `reading` the original's minutes asked, nothing to change. `matched` the animations whose write was found.
 */
export interface CreateGameDefaultsStatus {
  sets: ZAnimRtSet[];
  state: 'applied' | 'unmatched' | 'absent' | 'reading';
  matched: string[];
}

/**
 * The menu's sets with ROUND TIME's default made `minutes` (OT.R230, `CREATE_GAME_ROUND_MINUTES_OWNER` by default): in
 * `dlgCreateGame.rdr`'s `init_cg_screen` and `SetDefaultStatus`, each `VALVE RTimeValve = 6` (a named valve, op 11, the
 * constant `CREATE_GAME_ROUND_MINUTES_READING`) has its operand word (+8) made `minutes`. `RTimeValve = RTimeValve_saved`
 * (a valve operand), `SetRT_valve`'s cycle and `set_respawn_valve`'s 20 are left as the disc has them, as is every other
 * set; the sets handed in are not written.
 *
 * Never throws. The page takes any retail release of SOCOM II (`@s2u/archive` `SOCOM2_RELEASES`: USA, Europe, Australia,
 * Japan, Korea), whose scripts were not all read: when a CREATE GAME set does not hold exactly one such write in each of
 * the two animations, nothing is rewritten, the sets come back as given (the supplied disc's own defaults) and the status says
 * `unmatched` -- `FrontEndMachine.boot` warns once (`CREATE_GAME_DEFAULT_SETS_UNMATCHED`) and hands `state` to CREATE
 * GAME's `ownerDefaults`, so the friendly-fire default is applied with the round time or not at all.
 */
export function createGameDefaultSetsStatus(sets: readonly ZAnimRtSet[], minutes: number = CREATE_GAME_ROUND_MINUTES_OWNER): CreateGameDefaultsStatus {
  if (minutes === CREATE_GAME_ROUND_MINUTES_READING) return { sets: [...sets], state: 'reading', matched: [] };
  const want = [...ROUND_TIME_DEFAULT_ANIMATIONS].sort().join(',');
  let state = 'absent' as CreateGameDefaultsStatus['state'];   // written in the map below (no narrowing to the start value)
  const matchedAll: string[] = [];
  const out = sets.map((set) => {
    if (set.name.toLowerCase() !== CREATE_GAME.toLowerCase()) return set;
    const matched: string[] = [];
    const anims = set.anims.map((anim) => {
      if (!ROUND_TIME_DEFAULT_ANIMATIONS.includes(anim.name)) return anim;
      const sequences = anim.sequences.map((q) => {
        const commands = q.commands.map((c) => {
          if (c.set !== 0 || c.cmd !== ZCMD_VALVE || c.bytes.length < 16) return c;
          const v = new DataView(c.bytes.buffer, c.bytes.byteOffset, c.bytes.byteLength);
          const flags = v.getUint8(13);
          if ((flags & VALVE_FLAG_NAMED) === 0 || (flags & VALVE_FLAG_OPERAND_VALVE) !== 0) return c;
          if (anim.names[v.getUint32(4, true)] !== 'RTimeValve' || v.getUint8(12) !== VALVE_OP_SET || v.getUint32(8, true) !== CREATE_GAME_ROUND_MINUTES_READING) return c;
          const bytes = c.bytes.slice();
          new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(8, minutes, true);
          matched.push(anim.name);
          return { ...c, bytes };
        });
        return { ...q, commands };
      });
      return { ...anim, sequences };
    });
    matchedAll.push(...matched);
    if ([...matched].sort().join(',') !== want) { state = 'unmatched'; return set; }
    if (state === 'absent') state = 'applied';
    return { ...set, anims };
  });
  // A set that did not match leaves every set as given: the ruling applies whole or not at all.
  return state === 'unmatched' ? { sets: [...sets], state, matched: matchedAll } : { sets: out, state, matched: matchedAll };
}

/** `createGameDefaultSetsStatus`'s sets alone (never throws; an unmatched CREATE GAME set comes back as given). */
export function createGameDefaultSets(sets: readonly ZAnimRtSet[], minutes: number = CREATE_GAME_ROUND_MINUTES_OWNER): ZAnimRtSet[] {
  return createGameDefaultSetsStatus(sets, minutes).sets;
}

/** The animation whose first statement is `SetMission(NONE)` on this dialog. */
const INIT_ANIMATION = 'init_cg_screen';
/** The lobby's state in the menus (`FUN_002f9410` answers 0 unless the session is up in state 11). */
const LOBBY_STATE_ONLINE = 11;

export interface CreateGameCommandsOptions {
  /**
   * OT.R71: whether RESPAWN is offered -- absent or true, the original's own row, left as `init_cg_screen` draws it; false (a
   * test's, a page whose server plays no respawn) disables it (`RESPAWN_ROW_DISABLED_READING`). Never a rule or a valve.
   */
  respawnRules?: boolean;
  /** The game's one `CUIVarManager`. */
  uiVars: UiVarManager;
  /** The launch's valve store. */
  valves: () => ValveStore;
  /** The lobby's event callback (`DAT_0044f3c8`): MP_GAME_NAME_EXISTS, MP_MEDIUS_JOIN_GAME_FAILURE into the dialog host. */
  event: (kind: number) => void;
  /** A table row run through the host (`DisableButton`, `SwitchMenu`): `mountCreateGame` fills it. */
  row: (fn: string, arg: string) => void;
  /** SVC-06's `/lobby/create-game`; absent, a request never answered. */
  service?: CreateGameService;
  /** `missionlist.rdr`'s records (the page's disc); absent, none. */
  missions?: () => readonly MissionRecord[];
  /** `FUN_002c94f0`: a mission's archive present (`MISSION_ARCHIVE_PRESENT_READING`). */
  present?: (number: number) => boolean;
  /**
   * NB-7: the map numbers the server offers CREATE GAME (its `GET /maps`'s served rule), read at each
   * `GetAvailableMPMissions`, which narrow `FIRST_RELEASE_MAPS` and never widen them (OT.R58, the owner 2026-10-16:
   * "limit create match map list to 4 maps (frostfire/crossroads/vig/nightfire)"; until then OT.R50's served offer
   * listed every map the server plays); absent or null, `FIRST_RELEASE_MAPS`. Medley and Random stay out either way
   * (`PLAY_LIST_FIRST_RELEASE_READING`).
   */
  offered?: () => readonly number[] | null;
  /**
   * BAM.R4 / P537-L2 (an adaptation: a developer's test server, product track): the server's `/maps` answer said
   * `allCreateGameMaps: true` (`CREATE_GAME_ALL_MAPS=1`; the viewer's `CreateGameOfferRead.allMaps`), so `offered` is
   * listed whole; absent or false, the offer narrows `FIRST_RELEASE_MAPS` and never widens them (OT.R58), here as at
   * the transport.
   */
  allMaps?: () => boolean;
  /** The room's world id (`DAT_0066a538`, the briefing room's join keeps it); absent or -1, none. */
  roomWorldId?: () => number;
  /** The lobby session up and its state byte (ONL-07's); absent, up in state 11. */
  lobbyUp?: () => boolean;
  lobbyState?: () => number;
  /**
   * The client's clan id (`DAT_0044f59c`: GetMyClans' `FUN_002e8bd0` writes it, D:L187810-187812, and -1 on a no-clan
   * reply, D:L187790): the client clan's (`LobbyClan.clanId`, ONL-27), GF3's low 28 bits (`clanField`); absent, -1.
   */
  clanId?: () => number;
  /**
   * The game lobby's hand-off: ONL-16a's `GameLobbyCommands.created` answers true and the screen's own `create_game`
   * goes on to the join (state 17, `ConnectToGameServer`, `JoinGameServer`, `SWITCHMENU(dlgGameLobby.rdr)`); any other
   * answer returns to the caller (`GAME_LOBBY_GATE_READING`).
   */
  created?: (game: CreatedGame) => boolean | void;
  /** A row called, as it happens. */
  log?: (name: CreateGameCommandName, arg: string, answer: boolean) => void;
  /**
   * DGR A2 (MISSION OT.R137): the owner's respawn map test the page hands from its one constant (`viewer/src/net/rules.ts`
   * `ownerRespawnMap`): listed with RESPAWN on (`availableMissionRows`' `respawnAlso`) and kept by `set_respawn_valve`'s
   * prune (`RemoveNonSuppressionMaps`). Absent, the original's SUPPRESSION-only rows.
   */
  respawnAlso?: (n: number, type: number, variant?: MapVariant) => boolean;
  /**
   * OT.R230's tie: whether the sets this screen runs carry the owner's round time (`createGameDefaultSetsStatus`'s state
   * `applied`, `FrontEndMachine.createGameDefaults`). The friendly-fire default (`SetMission`) applies only then, so on a
   * disc whose script did not match neither owner default applies. Absent, or false: not applied (the original's).
   */
  ownerDefaults?: () => boolean;
  /** CREATE-GAME-CUSTOM: EQUIPMENT's CUSTOM list (`CreateGameCustom.bans`); absent or null, none sent. */
  bans?: () => { readonly items: readonly number[]; readonly grenades: number } | null;
}

export class CreateGameCommands {
  /** 0x414e00: the mission `SetMission` named last. */
  private missionName = '';
  /** The latest create's number: a reply to an earlier one is dropped. */
  private seq = 0;

  constructor(private readonly o: CreateGameCommandsOptions) {}

  private answer(name: CreateGameCommandName, cmd: ZAnimUiCommand, answer: boolean): boolean {
    this.o.log?.(name, cmd.arg, answer);
    return answer;
  }

  private online(): boolean {
    return (this.o.lobbyUp?.() ?? true) && (this.o.lobbyState?.() ?? LOBBY_STATE_ONLINE) === LOBBY_STATE_ONLINE;
  }

  private str(name: string): string | null {
    const v = this.o.uiVars.find(name)?.value;
    return v?.type === 'string' ? v.value : null;
  }

  private valve(name: string): number | undefined { return this.o.valves().find(name)?.value; }

  /** The mission `SetMission` named last (0x414e00). */
  mission(): string { return this.missionName; }

  /**
   * `FUN_0027eb50` (D:L126657-126679): the argument (INPUT_STRING replaced), a UI variable's string when one of that
   * name holds one, copied into the current mission (0x414e00) and the game's (`FUN_002acc10`); answer 1. On this
   * dialog's `init_cg_screen` RESPAWN is left as the original draws it, offered (OT.R71); only `respawnRules` false
   * disables it (`RESPAWN_ROW_DISABLED_READING`). OT.R230: on `init_cg_screen`'s first arrival (`CreateGameSettingsChanged`
   * not 1, the branch that sets the defaults) FRIENDLY FIRE starts at `CREATE_GAME_FRIENDLY_FIRE_OWNER` -- only when
   * `ownerDefaults` says the round time's rewrite was applied to the sets this screen runs, so the two owner defaults go
   * together; a later arrival, which restores the saved settings, leaves `mp_friendly_fire` as the player left it.
   */
  SetMission: UiCommandHandler = (cmd) => {
    const held = this.str(cmd.arg);
    this.missionName = held ?? cmd.arg;
    if (cmd.anim === INIT_ANIMATION && this.valve('CreateGameSettingsChanged') !== 1 && this.o.ownerDefaults?.() === true) {
      this.o.valves().set('mp_friendly_fire', CREATE_GAME_FRIENDLY_FIRE_OWNER, VALVE_TYPE.PERM);   // OT.R230 (was the valve as it stood, 0)
    }
    if (cmd.anim === INIT_ANIMATION && this.o.respawnRules === false) this.o.row('DisableButton', 'Respawn');
    return this.answer('SetMission', cmd, true);
  };

  /** `FUN_00274940` (D:L121473-121555): the rows set into the named variable (added TEMPORARY); answer 1. */
  GetAvailableMPMissions: UiCommandHandler = (cmd) => {
    const vars = this.o.uiVars;
    const offer = this.o.offered?.() ?? null;                    // NB-7 / BAM.R4: transport-validated server offer; no offer keeps the four.
    // OT.R58: the four among the offer, unless the server's all-maps word (BAM.R4) lists its whole offer.
    const all = this.o.allMaps?.() === true;
    const offered = offer ? (n: number) => (all || (FIRST_RELEASE_MAPS as readonly number[]).includes(n)) && offer.includes(n) : undefined;
    // The all-maps development switch cannot supply the event's missing world data.
    const variantOffered = (n: number, v: MapVariant) => (!!offer && all && v !== 'xmas') || acceptedVariant(n, v);
    const rows = availableMissionRows(this.o.missions?.() ?? [], {
      respawn: this.valve('mp_allow_respawn') === 1, present: this.o.present, offered, variantOffered,
      ...(this.o.respawnAlso ? { respawnAlso: this.o.respawnAlso } : {}),   // DGR A2 (OT.R137): the owner's respawn map
    });
    vars.set(vars.add(cmd.arg, null, 1), A(rows));
    return this.answer('GetAvailableMPMissions', cmd, true);
  };

  /**
   * `set_respawn_valve`'s prune (`FUN_002791e0`, D:L123748-123820; research 357 §2): keep the selected rows whose
   * mission TYPE is SUPPRESSION, in their existing order, including repeats. The script owns the backup and restore.
   */
  RemoveNonSuppressionMaps: UiCommandHandler = (cmd) => {
    const selected = this.o.uiVars.find(cmd.arg);
    if (selected?.value.type === 'array') {
      // DGR A2 (OT.R137): the owner's respawn map is kept with them (`respawnAlso`); absent, SUPPRESSION alone.
      const missions = this.o.missions?.() ?? [];
      this.o.uiVars.set(selected, A(selected.value.value.filter((row) => {
        const number = row.type === 'array' ? row.value[0] : row;
        if (number?.type !== 'int') return false;
        const mission = missions.find((m) => m.multiplayer && m.number === number.value);
        if (!mission) return false;
        const name = row.type === 'array' ? row.value[1] : undefined;
        const variant = name?.type === 'string'
          ? MAP_VARIANTS.find((v) => v.level === number.value && variantName(number.value, v.variant) === name.value)?.variant
          : undefined;
        return respawnMissionAllowed(mission, this.o.respawnAlso, variant);
      })));
    }
    return this.answer('RemoveNonSuppressionMaps', cmd, true);
  };

  /** CreateGame1's fields (`FUN_002edda0` D:L190520-190578), the two passwords' variables emptied as it empties them. */
  request(gameName: string): CreateGameRequest {
    const vars = this.o.uiVars;
    const password = this.valve('PasswordValve') ?? 0, spectators = this.valve('MaxSpectatorsValve') ?? 0;
    if (password === 0) vars.set(vars.add('PlayerGamePassword', null, 2), S(''));
    if (spectators === 0) vars.set(vars.add('SpectatorGamePassword', null, 2), S(''));
    return {
      applicationId: CREATE_GAME_APPLICATION_ID, minPlayers: 2,
      maxPlayers: (this.valve('MaxPlayersValve') ?? 8) + spectators,
      gameLevel: 0, gameName,
      gamePassword: password === 0 ? '' : (this.str('PlayerGamePassword') ?? ''),
      spectatorPassword: spectators === 0 ? '' : (this.str('SpectatorGamePassword') ?? ''),
      playerSkillLevel: 0, rulesSet: 0, genericField1: this.o.roomWorldId?.() ?? -1, genericField2: CREATE_GAME_GENERIC_FIELD2,
      genericField3: clanField(this.valve('CreateClanAffiliation') ?? 0, this.o.clanId?.() ?? -1), gameHostType: 0,
    };
  }

  /**
   * 0x27d7d0 -> `FUN_002f9410` (D:L197720-197780): 0 unless the session is up in state 11; GAMENAMEVAR becomes
   * "<name>$~<MEDIUS_LOBBY_NAME>"; with the room known (`CREATE_LOCAL_CHECKS_READING`) `mp_persistent` 0,
   * `mp_game_sort_order` 127, CreateGame1 sent (`CREATE_GAME_STATE_ADAPTATION`) and 1; else MP_GAME_NAME_EXISTS and 0.
   */
  CreateMPGame: UiCommandHandler = (cmd) => {
    if (!this.online()) return this.answer('CreateMPGame', cmd, false);
    const vars = this.o.uiVars;
    const gameName = `${this.str('GAMENAMEVAR') ?? ''}${GAME_NAME_ROOM_SEPARATOR}${this.str('MEDIUS_LOBBY_NAME') ?? ''}`;
    vars.set(vars.add('GAMENAMEVAR', null, 2), S(gameName));
    if ((this.o.roomWorldId?.() ?? -1) < 0) {
      this.o.event(DIALOG_EVENTS.MP_GAME_NAME_EXISTS!);
      return this.answer('CreateMPGame', cmd, false);
    }
    const valves = this.o.valves();
    valves.set('mp_persistent', 0, VALVE_TYPE.PERM);
    valves.set('mp_game_sort_order', CREATED_GAME_SORT_ORDER, VALVE_TYPE.PERM);
    const variants = playListVariants(vars.find('PLAYLISTVAR')?.value);   // DAY-4 (DAY.R5): only when non-empty
    const bans = this.o.bans?.() ?? null;                                  // CREATE-GAME-CUSTOM: only while CUSTOM holds something
    const req = { ...this.request(gameName), ...(variants.length > 0 ? { variants } : {}), ...(bans ? { bans: { items: [...bans.items], grenades: bans.grenades } } : {}) };
    const seq = ++this.seq;
    this.o.service?.createGame(req).then((r) => { if (seq === this.seq) this.reply(r, req); }, () => { /* never answered */ });
    return this.answer('CreateMPGame', cmd, true);
  };

  /**
   * cbCreateGame `FUN_002ee090` (D:L190588-190645): a failure -- with `mp_persistent` 0, as `CreateMPGame` left it --
   * posts MP_GAME_NAME_EXISTS for -975 and MP_MEDIUS_JOIN_GAME_FAILURE for any other status (the lobby back to state 11);
   * a success keeps the world id and goes on to the join (`GAME_LOBBY_GATE_READING`).
   */
  reply(r: CreateGameReply, req: CreateGameRequest): void {
    if (r.status !== 0) {
      this.o.event(r.status === CREATE_GAME_NAME_EXISTS ? DIALOG_EVENTS.MP_GAME_NAME_EXISTS! : DIALOG_EVENTS.MP_MEDIUS_JOIN_GAME_FAILURE!);
      return;
    }
    const valves: Record<string, number> = {};
    for (const n of CREATED_GAME_VALVES) valves[n] = this.valve(n) ?? 0;
    const taken = this.o.created?.({ mediusWorldId: r.mediusWorldId, ...(r.lobbyId ? { lobbyId: r.lobbyId } : {}), gameName: req.gameName, request: req, playList: playListNumbers(this.o.uiVars.find('PLAYLISTVAR')?.value), valves });
    if (taken !== true) this.o.row('SwitchMenu', PREVIOUS_SCREEN);                // GAME_LOBBY_GATE_READING: no lobby took it
  }

  /** The entries by their table name. */
  entries(): Record<CreateGameCommandName, UiCommandHandler> {
    return {
      SetMission: this.SetMission, GetAvailableMPMissions: this.GetAvailableMPMissions,
      RemoveNonSuppressionMaps: this.RemoveNonSuppressionMaps, CreateMPGame: this.CreateMPGame,
    };
  }

  register(host: UiCommandHost): void {
    for (const [name, h] of Object.entries(this.entries())) host.setHandler(name, h);
  }
}

/** A table row as a script would run it, for the module's own calls through the host (`DisableButton`, `SwitchMenu`). */
export function rowCommand(fn: string, arg: string): ZAnimUiCommand {
  return { anim: 'CreateGameCommands', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn, arg, loc: 0, bytes: new Uint8Array(0x10) };
}

/** The entry the briefing room (ONL-12) or the page mounts: this module's rows registered on the session's host. */
export function mountCreateGame(host: UiCommandHost, o: Omit<CreateGameCommandsOptions, 'row'>): CreateGameCommands {
  const commands = new CreateGameCommands({ ...o, row: (fn, arg) => { host.dispatch(rowCommand(fn, arg)); } });
  commands.register(host);
  return commands;
}

/** A stand-in caller's way in: `SWITCHMENU(dlgCreateGame.rdr)`, as the briefing room's `OnCreateGamePress` runs it. */
export function openCreateGame(host: UiCommandHost): void {
  host.dispatch(rowCommand('SwitchMenu', CREATE_GAME));
}
