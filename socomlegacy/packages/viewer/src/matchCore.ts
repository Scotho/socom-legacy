import type { Scene } from 'three';
import { itemClass, missionNameOf, type Loadout, type Side, type SpawnSlot, type Spawns } from '@s2u/scene';
import { applyFog, ELF_DEFAULT_FOGCOL, type FogSettings } from './fog';
import type { Input } from './gamepad';
import { brightenOf, type Lighting } from './lighting';
import type { LoadedMap } from './loadMap';
import { measuredSpawnsOf } from './mapIdentity';
import { BAKED_LOADOUT, kitRecords, slotModel, typeLoadout, wireKit } from './loadout';
import type { Team } from './net/protocol';
import type { HeldRef, RemotePlayers } from './remotePlayers';
import { REGION_GATE_READING } from './regionCull';
import { openingStand } from './stand';
import { centre, type WorldView } from './world';

/**
 * ONE-WIRE (web research 222): the match's wiring that `/testroom` (`./main`) and the front end's page (`./matchMount`,
 * ONL-18c/d, research 166 §8) share -- written once here, where each page used to carry its own copy (the front end's
 * commented with its `./main` origin, line by line). Neither page's markup is read here, and nothing here imports
 * `./main` (OT.R12: the front end's bundle stays free of it): every part takes what it works on as arguments.
 *
 * The parts: the capabilities switch (what each page mounts), the side, the kit on the map shown (`heldRefOf`,
 * `sideLoadoutOf`, `setRemoteMap`), the map's fog and stand (`mapFog`, `liftFog`, `standOf`), the camera's lanes
 * (`feedCamera`); `./matchNet` the `NetPage` deps, `./matchLanes` the pad's game lanes, `./matchFirearm` the firearm,
 * `./matchSound` the sound, `./matchThrow` the throwables, the launcher and the R2 inventory.
 */

/**
 * What a page's match mounts, one switch a part (the sprint 30 design input, 2026-10-06): `/testroom` every part
 * (`TESTROOM_CAPABILITIES`), the front end today's set (`FRONT_END_CAPABILITIES`, pinned by `test/matchCore.test.ts`, so
 * a part is mounted there -- or dropped -- only on purpose). A part's hooks are asked for, and refused when given, by
 * the switch (`./matchNet` `matchNetDeps`): the front end's empty hooks are the switch's, not per-hook stand-ins.
 */
export interface MatchCapabilities {
  /** The firearm (`./matchFirearm`): the fire, the bloom, the view states, the kit's two slots, the reticle, the rounds' effects. */
  readonly firearm: boolean;
  /**
   * The throwables and charges flown on the page (`./grenade`): the room's projectiles (`remoteGrenade`), its own
   * (`ownProjectiles`), PF-36's pid for its own and a charge set off in the room (`tagOwnProjectile`, `detonateProjectile`).
   */
  readonly throwables: boolean;
  /** The LAW and the RPG-7 raised and flown on the page (`./rocket`); a round mode's round is the firearm's either way. */
  readonly launcher: boolean;
  /**
   * The world's dropped weapons and bundles (PF-34, research 234 s5, s6): their `NetPage` hooks (`drops`, `kitChanged`:
   * `./matchNet` `PART_DEPS`), the drops on the page (`./drops` `WorldDrops`) and the action part's pickup (`./matchActions`).
   */
  readonly worldDrops: boolean;
  /** The pre-round ARMORY on a seat (`./armory`, W5.R1-R4). */
  readonly armory: boolean;
  /** WEAPON EXCHANGE dead (`./weaponExchange`, M8/M9). */
  readonly exchange: boolean;
  /** The R2 inventory alive (`./inventoryMenu`). */
  readonly inventory: boolean;
  /** The doors (`./doorPage`). */
  readonly doors: boolean;
  /**
   * Sprint 27's action button and its pages: the switches, DEMOLITION's bomb, the turrets (`./matchActions`); on with the
   * doors and the traversal it picks among (ruling ACT.R1: the part cannot be mounted without them).
   */
  readonly actions: boolean;
  /** The traversal: ladders, climbs, the peek, the water (`./traversalPage`). */
  readonly traversal: boolean;
  /** The sound: the banks, the footfalls, the rounds' and the voices' (`./audio`), the round's cues. */
  readonly sound: boolean;
  /** The touch layer (`./touch`). */
  readonly touch: boolean;
  /** The tactical map (`./tacMap`). */
  readonly tacMap: boolean;
  /** The character shadow (`./charShadow`). */
  readonly shadow: boolean;
  /** The Chat menu's TAUNTS, sent and heard (`./matchTaunts`, web research 301). */
  readonly taunts: boolean;
  /**
   * HX-4a (research 239 s7; ruling HX.R8): the hostages' orders -- FOLLOW! / HOLD POSITION on the hostage under the
   * crosshair (`./hostagePage`), its `NetPage` hook (`hostageState`: `./matchNet` `PART_DEPS`), the action's `escortee`.
   */
  readonly hostages: boolean;
  /**
   * Sprint 20, SVC-20b-page (research 226 §3): the voice client -- the microphone at the first talk press, the frames up
   * while the room's floor entry names the page, the room's frames played at HEADSET VOLUME (`./voice/voiceClient`).
   */
  readonly voice: boolean;
  /** The Chat menu's TACTICAL ORDERS and MESSAGES, sent and heard (`./matchChat`, web research 302). */
  readonly chat: boolean;
  /**
   * PT-18 (W35.R5; spec 4.8; research 244 §1): the replay mode -- `?devmode&replay=<url>` on a development build plays a
   * recorded segment through `NetPage`'s watcher path, its client the `ReplayClient` (`NetPageDeps.client`: `./matchNet`
   * `PART_DEPS`). A browser adaptation with no original (REPLAY_ADAPTATION); the front end has none.
   */
  readonly replay: boolean;
}

/** `/testroom`'s match: every part. */
export const TESTROOM_CAPABILITIES = Object.freeze({
  voice: true,   // SVC-20b-page: the voice client (`./voice/voiceClient`)
  firearm: true, throwables: true, launcher: true, worldDrops: true, armory: true, exchange: true, inventory: true,
  doors: true, actions: true, traversal: true, sound: true, touch: true, tacMap: true, shadow: true, hostages: true, taunts: true, chat: true,
  replay: true,
} as const) satisfies MatchCapabilities;   // literal: the typecheck reads the parts on and off (`./matchNet` `PageDeps`)

/**
 * The front end's match (`MATCH_MOUNT_PARTS_PLACEHOLDER` lists the rest): the firearm, since MATCH-SOUND (research 222
 * §7) the sound, since MATCH-THROW (research 222 §8) the throwables, the launcher and the R2 inventory that takes them up
 * (`./matchThrow`), since ACT-1 (research 250) the doors, sprint 27's action part and the traversal (`./matchActions`), and
 * since ACT-5 (ruling ACT.R5, research 250 §6; HX.R8's row) the hostages' orders and marks -- unreachable from the lobby
 * until Desert Glory is listed (ruling ACT.R6), since TAUNTS (research 301) the Chat menu's taunts (`./matchTaunts`), and
 * since Chris's settings (research 302) its TACTICAL ORDERS and MESSAGES (`./matchChat`), and since PAR-1 (research 253)
 * WEAPON EXCHANGE and the dead's prompt (`./matchExchange`), since PAR-6 (research 255) the character shadow, and since
 * PAR-4 (research 234 s5-s6) the world drops and the action button's pickup on them (`./drops`), and since PAR-2 (OT.R43)
 * the seat ARMORY (`./matchArmory`), and since PAR-5 (research 222 §11) the touch layer (`./matchTouch`) -- of the switchable parts.
 */
export const FRONT_END_CAPABILITIES = Object.freeze({
  voice: true,   // SVC-20b-page (constraint 1, PF): the voice client, as on /testroom
  firearm: true, throwables: true, launcher: true, worldDrops: true, armory: true, exchange: true, inventory: true,   // PAR-2: the seat ARMORY
  doors: true, actions: true, traversal: true, sound: true, touch: true, tacMap: false, shadow: true, hostages: true, taunts: true,   // PAR-5: the touch layer
  chat: true, replay: false,
} as const) satisfies MatchCapabilities;

/**
 * The page's side in the match: the net client's team, else the lobby client's (the front end: `NetPage`'s constructor
 * replays the lobby's events -- a Terrorist seat's spawn among them -- before the page holds it; the ONL-18c review's
 * F1), else a SEAL (offline, before the welcome).
 */
export function matchSide(net: { client: { team: Team | null } } | null, client?: { team: Team | null } | null): Side {
  return net?.client.team ?? client?.team ?? 'seal';
}

/** A held model built off the map's weapons (`WorldView.held`, one object a model) with its points; none for no model. */
export function heldRefOf(view: WorldView | null, map: LoadedMap | null, model: string | null): HeldRef | null {
  const object = model ? view?.held(model) ?? null : null;
  return object && model ? { object, points: map?.weapons?.[model]?.points ?? [] } : null;
}

/** A type's kit on the map on screen (the others' kits until the room names each player's; SEAL 1 / TERRORIST 1 by default). */
export function sideLoadoutOf(map: LoadedMap | null, side: Side, type = 0): Loadout {
  return typeLoadout(map?.arsenal?.map ?? null, side, type) ?? BAKED_LOADOUT;
}

/**
 * The others on the map (MULTIPLAYER; a new map is a new match): each one's kit is its own when the room named it
 * (protocol 7), else its type's (protocol 9); its copies' scope nodes follow that kit (`cloneHeld`), not the page's.
 */
export function setRemoteMap(remote: Pick<RemotePlayers, 'setMap'>, map: LoadedMap, lighting: Lighting, view: () => WorldView | null): void {
  remote.setMap(map, lighting, (team, kit, type) => {
    // R4P-103: a pickup's kit may carry six records (a launcher's round appended, `wireKit`).
    const l = wireKit(kit) ?? sideLoadoutOf(map, team, type), table = map.arsenal?.table ?? null;
    const recs = kitRecords(table, l);
    const held = (model: string | null): HeldRef | null => heldRefOf(view(), map, model);
    const launcher = l.find((id) => itemClass(id) === 'rocketLauncher');   // NU-6 F2: the kit's first (FUN_005c6a40 D:L479823)
    return { rifle: held(slotModel(table, l, 0)), pistol: held(slotModel(table, l, 1)), loadout: l, ids: [recs[0].id, recs[1].id] as const, launcher: held(launcher === undefined ? null : table?.arsenal.items.get(launcher)?.model ?? null) };
  }, (team, type) => sideLoadoutOf(map, team, type));
}

/**
 * The map's own fog onto `fog`, before the world is built: `cameras/camera` in its `MP*.ZED` carries the colour, the
 * range and the enable bit the level was authored with (two of the twenty-two ship with it off, so the bit is honoured),
 * and on six maps the altitude band. False, `fog` untouched, for a map with no camera key.
 */
export function mapFog(fog: FogSettings, map: LoadedMap): boolean {
  const c = map.camera;
  if (!c) return false;
  fog.enabled = c.fogEnabled;
  fog.near = c.fogNear;
  fog.far = c.fogFar;
  fog.color = [...c.fogColor];
  fog.altitude = c.fogAltitude ? { top: c.fogTop, bottom: c.fogBottom } : null;
  return true;
}

/**
 * LATER 1669 MP62-FOG-ZERO (atlas lead L96; research 456 s4; reading, pending review): r0004's twin of
 * `zdb::CCamera::RestoreParams` (r0004 0x00292980; r0001 `FUN_002915f0`, which puts the saved colour +0x200..+0x20c back
 * into the fog colour +0xd0..+0xdc unconditionally, D:L137535-137538) writes 0,0,0,0 there instead (D4:L145337-145359)
 * when all four terms hold: the region gate -- `DAT_004093c8` (r0001 0x003de208, `zdb::CCamera::m_do_region_test`) clear,
 * or mask 4 of the world camera's +0x2a0 (the shown body's floor region, `./regionCull` `RegionCull.floor`; the same test
 * as `FUN_00291ec0(cam, 4)`, D4:L144889) -- the mission name (r4 0x00442f0c, non-null, D4:L145344) holding '6' and '2' at
 * characters 2 and 3, the local body (r4 `FUN_002b4f90` = r0001 `ftsGetPlayer` `FUN_002b3580`) present, and its +0x24
 * below 1535.0. Otherwise it restores the saved colour, as r0001 does.
 */
export const MP62_FOG_ZERO_BELOW = 1535.0;
/** The camera +0x2a0 mask the gate tests (mask 4, bit 2; D4:L145337, D4:L144889). */
export const MP62_FOG_REGION_MASK = 4;

/**
 * MP62_FOG_AXIS_READING (research 456 s4): which of the port's feet components is the body's +0x24. The body's position
 * is +0x1c, +0x20, +0x24 (`CZSealBody`; research 366's `pos.x/y/z`, `FUN_0054e8f0` D:L416877-416880 adding the root
 * height to +0x20; `CZSealBody::InStateClimbLadder` `FUN_00584240` D:L443762 testing +0x20 as the height), and the port's
 * `feet()` is that point (`./throwAim` `ThrowAimBody.feet`), so +0x24 is `feet[2]`, the position's third component --
 * not its height, which the atlas rows call it. Settles it: a capture of r0004 on mp62 reading +0xd0 while walking across
 * +0x24 = 1535.0.
 */
export const MP62_FOG_AXIS_READING = 2;

// The per-frame gate is retired (MP62-LENS-FOG fold 3; research 456 s3): r0004's RestoreParams (0x00292980) has ONE caller,
// the end of a camera script's 69 with flag bit 1 (D4:L145687-145689), so nothing in the original evaluates it each frame.

/**
 * Whether r0004's RestoreParams zeroes the fog colour (`MP62_FOG_ZERO_BELOW`'s four terms): `mission` the mission name
 * (`@s2u/scene` `missionNameOf`, `MISSION_NAME_READING`; lower-cased here), `feet` the local body's position (null: no
 * body), `region` the camera's +0x2a0, `regionTest` `m_do_region_test` (the port's `REGION_GATE_READING`), `hasCamera`
 * whether the map has a camera key (`map.camera`): without one `mapFog` put no colour and no site acts (fable review N4;
 * the pages pass `!!map.camera`, pinned by `test/mp62CallSites.test.ts`; true by default for the pure-gate tests).
 */
export function mp62FogZero(mission: string, feet: readonly number[] | null, region: number, regionTest: number = REGION_GATE_READING, hasCamera = true): boolean {
  if (!hasCamera) return false;
  if (regionTest !== 0 && ((region >>> 0) & MP62_FOG_REGION_MASK) === 0) return false;
  const name = missionNameOf(mission);
  if (name.charAt(2) !== '6' || name.charAt(3) !== '2') return false;
  if (!feet) return false;
  return feet[MP62_FOG_AXIS_READING]! < MP62_FOG_ZERO_BELOW;
}

/**
 * MP62_LENS_BODY_READING (research 456 s4): whose +0x24 the lens site tests. r0004's `CZKit::Apply_LensEffects`
 * (0x005c8660, D4:L518578-518585) reads the kit's body (kit +0x830, set by `CZKit::SetBody` r4 0x005c4bd0), where
 * RestoreParams (D4:L145337-145347) reads `ftsGetPlayer`'s; the field is the same, +0x24 the position's third component
 * (`MP62_FOG_AXIS_READING`; atlas-parity's v0.4.35 read of every site, reading, pending review). The port's goggles are
 * the walk body's, so both sites take `walk.feet()`: the same body while the local player is alive and shown (inferred);
 * spectating or dead may differ (unread). Settles it: a capture of r0004 on mp62 toggling night vision while spectating.
 */
export const MP62_LENS_BODY_READING = 'the walk body' as const;

/**
 * MP62_INDOORS_ELSE_COLOUR_READING (research 456 s3, s4; fable review N1, the Codex review's finding 1): which colour the
 * port puts on for CAMERA_INDOORS's base-colour write. r0004's tick (0x00294b10, D4:L146402-146433, re-read 2026-11-29)
 * writes, on mp62 only (the mission name test, D4:L146403-146404), from its FINAL indoors answer -- the camera's +0x2b8
 * (D4:L146402), forced true under the four terms (D4:L146405-146414) -- the base colour r4 0x004b82f0 into +0xd0..+0xdc
 * when that answer is false (D4:L146415-146423) and 0,0,0,0 when it is true (D4:L146425-146430); the branch is settled
 * (`mp62IndoorsFog`). The base colour is the map's camera colour, by source: 0x4b82f0 is filled at the map's load from
 * the camera block just read from the map's camera record (D4:L238271-238277), its only other writer an initialiser to
 * 1.0 (D4:L364732-364735), and the lens site takes it as its base (D4:L518594-518597, D4:L518609-518614). The port writes
 * the store's base (`CameraFog.base`: `mapFog`'s colour at the load, or a product adaptation's through `setBase`). Open:
 * the 69 that mp62's script runs right after 66 in both branches writes +0xd0 from its fog-colour track when it has one
 * (r4 0x00292d10, D4:L145540-145583), so the colour seen may be 69's (`MP62_PARAMS_TRACK_READING`). Settles it: that
 * track read off the disc, and a capture of 0x4b82f0 and +0xd0 on mp62 outside the lab (for proven).
 */
export const MP62_INDOORS_ELSE_COLOUR_READING = 'the map colour, untinted' as const;

/**
 * MP62_SCRIPT_UNDER_LENS_READING (research 456 s3, s5; the design read's D3; re-levelled by MP62-LENS-FOG's carry,
 * 2026-12-04: a reading, pending review): whether set 0's 66 still ticks while the goggles are on. It does not: the
 * goggles' view state 3 starts `to_nvg_lens_fx` (r0004 D4:L57988-58010; r0001 D:L53022-53041), whose activation-1 `NA`
 * sequence on mp62's `MZANIM.ZAR` stops `fog_color_indoors_mp62` (STOP_ANIMATION 46), as `to_thermal_lens_fx`'s does
 * (research 202:439-440), and every other lens animation of the set calls it again (CALL_ANIMATION 45) -- read through the
 * port's reader on both discs (`test/mp62FogScriptDisc.devdisc.test.ts`). The port runs those commands
 * (`./effects` `Effects.lensAnimation` at a view-state change, `LENS_ANIM_COMMANDS_READING`): under the goggles no 66
 * writes: the goggles' own fog colour stays, in the lab too (command 28 has no map test). Open: whether a 66 already waiting writes once
 * more before the stop (`LENS_ANIM_COMMANDS_READING`). Settles it for proven: a capture outdoors on mp62 with the goggles on.
 */
export const MP62_SCRIPT_UNDER_LENS_READING = 'the lens animations stop and restart it' as const;

/**
 * LATER 1669's CAMERA_INDOORS colour (atlas lead L96; research 456 s4; reading, pending review): the write r0004's tick for
 * set 0's 66 (0x00294b10) makes at each execution, from `indoors` its FINAL answer (`Effects.setCameraIndoors`' `write`).
 * On mp62 only (the mission name's '6','2' at characters 2 and 3, D4:L146403-146404): indoors, 0,0,0 (`zero`,
 * D4:L146425-146430); else the base colour (D4:L146415-146423; `MP62_INDOORS_ELSE_COLOUR_READING`). Off mp62, or a map with
 * no camera key (fable review N4), null: no write. The page's store takes it (`CameraFog.indoors`).
 */
export function mp62IndoorsFog(mission: string, indoors: boolean, hasCamera = true): { zero: boolean } | null {
  if (!hasCamera) return null;
  const name = missionNameOf(mission);
  if (name.charAt(2) !== '6' || name.charAt(3) !== '2') return null;
  return { zero: indoors };
}

/**
 * MP62_PARAMS_TRACK_READING (research 456 s3, the design read's D1): command 69 CAMERA_PARAMS's tick (r4 0x00292d10, r1
 * `FUN_002918b0`; registered D4:L146512) writes +0xd0..+0xd8 from a fog-colour track when the command carries one (its
 * offset +0x18, its count +0x1a; keys of time, r, g, b), the interpolated key (D4:L145570-145573) or the last
 * (D4:L145577-145581), the fourth word 0, with no mp62 test; its end with flag bit 1 calls RestoreParams
 * (D4:L145687-145689). mp62's `fog_color_indoors_mp62` runs a 69 right after 66 in both branches. The port runs no script's
 * 69: the track write is not built. `CameraFog.restoreParams` runs for a lens animation's 69 only (`Effects.setCameraFog`). Settles it: mp62's two 69s (flag +4,
 * duration +8, the track +0x18 / +0x1a in `RUN\MP\MP62\MZANIM.ZAR` through the zanim reader), then a capture of +0xd0 on
 * mp62 outside the lab.
 */
export const MP62_PARAMS_TRACK_READING = 'not built' as const;

/**
 * CAMERA_PARAMS_SAVE_READING (research 456 s3, the design read's D2): what the saved colour +0x200..+0x20c is. It is filled
 * only by CmdBeginParams (r4 0x00293700, r1 0x002922a0; no body in either export, the atlas's label from the matched
 * source) with flag bit 0; neither the load nor the constructor fills it. `CameraFog.saveParams` copies the store there,
 * as that label reads, and is called from no site (the port runs no 69's save); before any save the port's saved colour is the
 * page's starting colour (unread in the original). Narrowed 2026-12-22 (r0004 parity A11; reading, pending review): the
 * self-starting `init_lens_fx` holds one 69 with the save bit, so the saved colour is the map's own from its start; the
 * port runs no self-starting 69, and `CameraFog.load` fills the saved colour with the base in its place. A save later in a
 * map is still built nowhere. Settles it: a +0x200 trace across a goggles toggle (on MP62 it read equal to the base).
 */
export const CAMERA_PARAMS_SAVE_READING = 'the base at the load, for init_lens_fx' as const;

/**
 * NO_CAMERA_KEY_READING (research 456 s3, the design read's D8): a map with no camera section. The load writes +0xc0..
 * +0x14f and the base only inside its "cameras section found" branch (D4:L238263-238278), so the store and the base keep
 * what they held (`CameraFog.load` answers false and writes nothing). What the camera holds on a first load with none
 * (its constructor's 0.4, 0, 0, 1.0, D4:L146580-146583; the base's initialiser 1.0, D4:L364732-364735) is not modelled:
 * the port's store starts at the page's own starting colour. Settles it: a map with no camera key loaded on the
 * original, +0xd0 and 0x4b82f0 read (no shipped MP map lacks one: the port's camera reader).
 */
export const NO_CAMERA_KEY_READING = 'the store and the base unchanged' as const;

/**
 * The camera's fog colour, +0xd0..+0xd8 of the world camera `*(DAT_0045f750 + 0x128)` (MP62-LENS-FOG fold 3, the design
 * read's (B); research 456 s4; reading, pending review): ONE stored colour that each writer overwrites or leaves, read
 * by the renderer (`CPipe::RenderWorld` r4 `FUN_00357370`, D4:L257935-257944: the colour x 255 to the GS fog colour, and
 * the same words to the frame's clear colour, D4:L257945 -> `FUN_003d28b0` D4:L330567-330572, no fog-enable test),
 * beside the base r4 0x004b82f0 (written only by the load) and the saved colour +0x200 (written only by a 69 begin with
 * the save flag). No slot, no composition: each write replaces the last. The fourth word
 * (+0xdc) is dropped (research 456 s4 M8; RenderWorld sends the first three words only, D4:L257936-257945). The writers:
 * - `load` W2, the load (`zdb::CSaveLoad::Load` r4 `FUN_00336340`, D4:L238271-238277): store = base = the map's colour.
 * - `lens` W3 / W4 / W5, the lens site (`CZKit::Apply_LensEffects` r4 `FUN_005c8660`) off (D4:L518593-518601) or on with a
 *   tint (D4:L518606-518617, tint x base), and SeeFarther off (r4 `FUN_002d2060`, D4:L181901-181909, base): each skipped
 *   under the four terms (`mp62LensFog` answers null: no write).
 * - `indoors` W6, command 66 (r4 `FUN_00294b10`): on mp62 0,0,0 or the base (`mp62IndoorsFog`); off mp62 no write.
 * - `restoreParams` W7 (r4 `FUN_00292980`, D4:L145337-145359): 0,0,0 under the four terms, else the saved colour; and
 *   `saveParams` (CmdBeginParams, `CAMERA_PARAMS_SAVE_READING`): built, called from no site; the load fills the saved colour.
 *   `restoreParams`' caller is the end of a lens animation's 69 (`Effects.setCameraFog`, both pages; r0004 parity A11).
 * - `command`, a lens animation's CAMERA (28): its end colour, with no map test (r4 `FUN_00266a90` D4:L119001-119007): the
 *   goggles' (0, 0.02, 0), the thermal's (0, 0, 0.01). The pages' lens write is now W5 alone (`lens` null, the base, at each
 *   view-state change); the lens site's tint x base has no caller seen running (Q-234, one forced capture: (0, 0.02, 0), not the tint).
 * - `roundEnd` W9 (`_OnMissionComplete` r4 `FUN_002ac270`, D4:L159790-159797): store = base, ungated.
 * - `setBase`: a PRODUCT-TRACK ADAPTATION (labelled; no game value): the test room's fog colour slider and the forge's
 *   time of day put their colour in the page's fog, the base and the store at once. A store a lens animation's own colour
 *   or 66's 0,0,0 holds stays as it is. A tint held (`setTint`, the fog-off grey's) is applied to the new base else (fold 3b, X2).
 * Each writer answers whether the store's colour changed (a refresh owed); `load` answers whether the map had a camera key.
 */
export class CameraFog {
  private store: [number, number, number];
  private baseColour: [number, number, number];
  private savedColour: [number, number, number];
  /** The tint of the lens write the store holds, null when another writer replaced it (`setBase`'s adaptation only). */
  private tint: readonly number[] | null = null;
  /** The store's last writer was 66's 0,0,0 (W6; `setBase`'s adaptation only: a slider move keeps it black; fold 3b, Y2). */
  private zeroBy66 = false;
  /** The store's last writer was a CAMERA's end colour (`command`; `setBase`'s adaptation only: a slider move keeps it). */
  private byCommand = false;

  /** `start`: the page's starting fog colour, before any load (`NO_CAMERA_KEY_READING`; `CAMERA_PARAMS_SAVE_READING`). */
  constructor(start: readonly number[]) {
    this.store = rgb(start);
    this.baseColour = rgb(start);
    this.savedColour = rgb(start);
  }

  /** The stored colour, +0xd0..+0xd8. */
  colour(): readonly [number, number, number] { return this.store; }
  /** The base, r4 0x004b82f0. */
  base(): readonly [number, number, number] { return this.baseColour; }
  /** The saved colour, +0x200..+0x208. */
  saved(): readonly [number, number, number] { return this.savedColour; }

  /**
   * `fog` with the stored colour, for `liftFog`; the page's own settings untouched. `tint`: the lens write's tint the store
   * holds, for the rooms' fog-off grey only (`liftFog`, not following; a product adaptation, as landed at 6c830ba6b0).
   */
  on(fog: FogSettings): LensFog {
    const { tint: _drop, ...own } = fog as LensFog;
    return this.tint ? { ...own, color: [...this.store], tint: [...this.tint] } : { ...own, color: [...this.store] };
  }

  /**
   * W2, the load (D4:L238262-238281): the map's fog onto `fog` (`mapFog`), then store = base = its colour, whatever the
   * record's enable bit (the whole camera block is copied, D4:L238271). Answers whether the map had a camera key (the
   * page resets its fog panel on true; fold 3b, X1), not whether the colour changed. A map with no camera key writes
   * nothing and answers false (`NO_CAMERA_KEY_READING`).
   */
  load(fog: FogSettings, map: LoadedMap): boolean {
    if (!mapFog(fog, map)) return false;
    this.baseColour = rgb(fog.color);
    this.savedColour = rgb(fog.color);   // `init_lens_fx`'s save at the map's start (`CAMERA_PARAMS_SAVE_READING`)
    this.put(this.baseColour);
    return true;
  }

  /**
   * PRODUCT-TRACK ADAPTATION (the slider, the forge's time of day): `colour` into the page's fog, the base and the store;
   * when a tint is held (`setTint`; a lens write's own is none since 2026-12-22), the tint times the new base (fold 3b, X2;
   * no game value). When the store's
   * last writer was 66's 0,0,0 (W6) only the base moves and the store stays black until a writer replaces it (fold 3b, Y2:
   * the lab on mp62 stays as 66 left it across a slider move; also an adaptation, no game value). A lens animation's own
   * colour (`command`) stays the same way. The saved colour moves with the base: a restore gives the slider's colour.
   */
  setBase(fog: FogSettings, colour: readonly number[]): boolean {
    fog.color = rgb(colour);
    this.baseColour = rgb(colour);
    this.savedColour = rgb(colour);
    if (this.zeroBy66 || this.byCommand) return false;
    return this.put(this.tinted(this.tint), this.tint);
  }

  /** W3 / W4 / W5 (`mp62LensFog`'s answer): null no write; `lens` null the base; else the tint times the base, at the write. */
  lens(write: { lens: readonly number[] | null } | null): boolean {
    if (!write) return false;
    return this.put(this.tinted(write.lens), write.lens);
  }

  private tinted(t: readonly number[] | null): readonly number[] {
    const b = this.baseColour;
    return t ? [t[0]! * b[0], t[1]! * b[1], t[2]! * b[2]] : b;
  }

  /** W6, command 66 (`mp62IndoorsFog`'s answer): null no write; 0,0,0 or the base. */
  indoors(write: { zero: boolean } | null): boolean {
    if (!write) return false;
    const changed = this.put(write.zero ? [0, 0, 0] : this.baseColour);
    this.zeroBy66 = write.zero;
    return changed;
  }

  /** W7, RestoreParams (D4:L145337-145359): 0,0,0 under the four terms (`zero`, `mp62FogZero`), else the saved colour. */
  restoreParams(zero: boolean): boolean {
    return this.put(zero ? [0, 0, 0] : this.savedColour);
  }

  /** Command 28's end colour (`@s2u/scene` `CameraFogCommand`, 0..1): a write no test skips. */
  command(colour: readonly number[]): boolean {
    const changed = this.put([colour[0]! * 255, colour[1]! * 255, colour[2]! * 255]);
    this.byCommand = true;
    return changed;
  }

  /** PRODUCT-TRACK ADAPTATION: the goggles' tint for the rooms' fog-off grey alone (`liftFog`); no colour is written. */
  setTint(tint: readonly number[] | null): boolean {
    const was = this.tint;
    this.tint = tint ? [...tint] : null;
    return [0, 1, 2].some((i) => was?.[i] !== this.tint?.[i]);
  }

  /** CmdBeginParams with the save flag (`CAMERA_PARAMS_SAVE_READING`): saved = store. */
  saveParams(): void { this.savedColour = rgb(this.store); }

  /** W9, the round end (D4:L159790-159797): store = base, ungated. */
  roundEnd(): boolean { return this.put(this.baseColour); }

  private put(c: readonly number[], tint: readonly number[] | null = null): boolean {
    const was = this.store, wasTint = this.tint;
    this.store = rgb(c);
    this.tint = tint ? [...tint] : null;   // a copy: the caller's array is not kept (fold 3b, Y3)
    this.zeroBy66 = false;
    this.byCommand = false;
    // A tint change alone owes a refresh too: the rooms' fog-off grey shows it (`liftFog`), as next re-ran it at each step.
    const tintMoved = [0, 1, 2].some((i) => wasTint?.[i] !== this.tint?.[i]);
    return tintMoved || was[0] !== this.store[0] || was[1] !== this.store[1] || was[2] !== this.store[2];
  }
}

/** `CameraFog.on`'s fog: `tint` the store's lens tint, when it holds one (the rooms' fog-off grey; `liftFog`). */
export type LensFog = FogSettings & { tint?: readonly number[] };

/** The first three words of a colour (the fourth, +0xdc, dropped: research 456 s4 M8). */
function rgb(c: readonly number[]): [number, number, number] { return [c[0]!, c[1]!, c[2]!]; }

// MP62_LENS_TRIGGER_READING ('at the goggles step') is retired (2026-12-22, r0004 parity A11): the pages' lens write runs at
// each view-state change, as the zoom tick's own does (D4:L57905; `matchFirearm.ts` `viewFrame`). Research 456 s3.

/**
 * LATER 1669's night-vision part (atlas lead L96; research 456 s4; reading, pending review): the write the goggles' lens
 * makes to the page's store (`CameraFog.lens`). r0001's `CZKit::Apply_LensEffects` `FUN_005c1800` always writes the
 * camera's fog colour +0xd0..+0xdc: the plain fog colour with the lens off (D:L476781-476787), the lens times it with
 * the lens on (D:L476794-476802). r0004's twin (0x005c8660) skips both writes (D4:L518578-518585, :518593, :518606) under
 * RestoreParams' terms -- the one shared predicate `mp62FogZero`, its body `MP62_LENS_BODY_READING` -- answered here as
 * null: NO write, the store left as it is. Otherwise `{ lens }`: null the lens off (the base), else the tint.
 */
export function mp62LensFog(lens: readonly number[] | null, mission: string, feet: readonly number[] | null, region: number, regionTest: number = REGION_GATE_READING, hasCamera = true): { lens: readonly number[] | null } | null {
  return mp62FogZero(mission, feet, region, regionTest, hasCamera) ? null : { lens };
}

/**
 * The fog on the scene and behind it. The brighten pass multiplies the whole frame, the fog colour and the cleared
 * background with it, so both are lifted by the same factor. `fog.color` is the camera's stored colour (the page's
 * `CameraFog.on(fog)`), any tint already in it: no lens here (MP62-LENS-FOG fold 3).
 *
 * `followsFog` (the match page; research 456 s6; reading, pending review): the clear colour is that stored colour
 * whatever `fog.enabled`, as the original's (fold 3b, X-D9). `CPipe::RenderWorld` (r4 `FUN_00357370`) sends the store's
 * +0xd0..+0xd8 x 255 to FOGCOL and to `FUN_003d28b0` (D4:L257936-257945), which packs them into the clear packet's RGBAQ
 * word through `zvid_clearColor` 0x004a7c04 (D4:L330567-330572; set to 0x0040bc70 in the clear packet, D4:L330883;
 * kicked each tick, D4:L330866-330873 from D4:L55625), with no fog-enable test, and the load writes the store from the
 * record whatever its enable bit (D4:L238264-238278): on a fog-disabled record (MP51, MP81: `@s2u/scene`
 * `parseCameraParams`) the background is the record's colour. Left false (the test room, whose fog toggle is an
 * adaptation; the Forge's editor and Play through `liftForgeFog` except where its time of day replaced the colour, and
 * its Play with lighting "Original" by the mount's `forgeMount`): fog off clears to the ELF default,
 * `ELF_DEFAULT_FOGCOL`, lifted (the landed ruling, R542 (1); LATER 2053), times the store's lens tint (`fog.tint`,
 * `CameraFog.on`) under the goggles, as landed at 6c830ba6b0 (a product adaptation's grey; the controller's ruling on the
 * MP62 merge, 2026-12-04). Only there: the store's colour is already lens x base, never tinted twice.
 */
export function liftFog(scene: Scene, fog: LensFog, lighting: Lighting, setClearColor: ((rgb: [number, number, number]) => void) | null | undefined, followsFog = false): void {
  const gain = brightenOf(lighting);
  const lift = (c: readonly number[]): [number, number, number] =>
    [Math.min(255, c[0]! * gain), Math.min(255, c[1]! * gain), Math.min(255, c[2]! * gain)];
  const { tint, ...own } = fog;
  applyFog(scene, { ...own, color: lift(fog.color) });
  const t = tint ?? [1, 1, 1];
  setClearColor?.(lift(fog.enabled || followsFog ? fog.color : ELF_DEFAULT_FOGCOL.map((v, i) => v * t[i]!)));
}

/** Where the camera opens on a map (`from`, looking at `to`) and the feet the walk stands on there (null: under the camera). */
export interface MapStand {
  spawn: Spawns | undefined;
  from: [number, number, number];
  to: [number, number, number];
  feet: [number, number, number] | null;
}

/**
 * PRE-SPAWN-SIDE (research 222 s12; reading, pending review): before its first spawn a seat's page stands at its own
 * side's measured start -- A for side 0 (the SEALs), B for side 1 (the Terrorists), research 75 s0 and s10 -- looking at
 * the other. What the original shows between the load and the first spawn is not read; settled by a capture of that
 * interval as a Terrorist joiner.
 */
export const PRE_SPAWN_STAND_SIDE_READING = "the seat's own start";

/**
 * W1.4b: the stand the worker worked out (`LoadedMap.stand`, `./stand`) at spawn A of the measured table
 * (`@s2u/scene`'s `spawnsFor`), looking at B, the walk at A's (x, z) on the stand's floor (A's recorded y where the probe
 * found none); a map with no measured spawns is looked at from off its own extent, at the middle of it. XMAS-MAPNAME: the
 * table is asked by the archive the map is built on (`./mapIdentity`), so a bundled event map shown under its own title
 * (Frostroads, on MP72) stands at its base map's start.
 * PRE-SPAWN-SIDE (`PRE_SPAWN_STAND_SIDE_READING`): a Terrorist `side` stands at B instead (`LoadedMap.standB`), looking at
 * A; a SEAL, or no side given (the test room, the Forge), at A as before.
 */
export function standOf(map: LoadedMap, view: Pick<WorldView, 'box'>, side: Side = 'seal'): MapStand {
  const spawn = measuredSpawnsOf(map);
  const terrorist = side === 'terrorist';
  const own = spawn ? (terrorist ? spawn.b : spawn.a) : null;
  const stand = spawn && own ? (terrorist ? map.standB : map.stand) ?? openingStand(own, undefined) : null;
  if (spawn && own && stand) {
    const other = terrorist ? spawn.a : spawn.b;
    return { spawn, from: [...stand.position] as [number, number, number], to: [...other] as [number, number, number], feet: [own[0], stand.floor ?? own[1], own[2]] };
  }
  const [cx, cy, cz] = centre(view.box as WorldView['box']);
  const reach = Math.max(view.box.max.x - view.box.min.x, view.box.max.z - view.box.min.z) || 1000;
  return { spawn, from: [cx, cy + reach * 0.4, cz + reach * 0.6], to: [cx, cy, cz], feet: null };
}

/**
 * The free walk's spawn (`WalkMode.setGround`'s second argument). A BROWSER ADAPTATION (FP.R13 item 5: the test room
 * walks an authored map; product track, no original): where `standOf` found no measured stand (`feet` null) on an
 * authored content map, the map's first slot of the walk's side (side 0, team A, for a SEAL; side 1 for the test room's
 * `?side=terrorist`, TESTROOM-SIDE, an adaptation) standing on its floor, else the first slot of any side on its floor,
 * else null. A disc map, or any map with a measured stand, gets `feet` itself, untouched -- the slots are
 * not read (W1.R9: which slot a player gets is game logic; the offline room's own spawn selection is not this).
 */
export function freeWalkSpawn(
  feet: MapStand['feet'], slots: readonly SpawnSlot[] | undefined, authored: boolean, side: Side = 'seal',
): [number, number, number] | null {
  if (feet !== null || !authored || !slots) return feet;
  const want = side === 'terrorist' ? 1 : 0;
  const slot = slots.find((s) => s.side === want && s.onFloor) ?? slots.find((s) => s.onFloor);
  return slot ? [slot.position[0], slot.position[1], slot.position[2]] : null;
}

/** The camera's lanes a frame feeds (`./camera` `FlyCamera`). */
export interface CameraLanes {
  /** `zone`: the radial zone the pair was shaped with (PZG, `./gamepad` `Input.moveZone`); absent, the default. */
  setStick(x: number, y: number, zone?: number): void;
  setLift(v: number): void;
  setStickBoost(on: boolean): void;
  setLook(x: number, y: number, zone?: number): void;
}

/**
 * The merged input into the camera's lanes, which the fly camera flies by and the walk's mover steps by
 * (`groundWish`): one mapping drives both (W2.R5). PF-31 (the review's gate): Triangle is the spectator's while the pad
 * is (`spectator`, `NetPage.spectatorCamera`, asked only while it is held), never the fly camera's "down".
 */
export function feedCamera(fly: CameraLanes, input: Input, spectator: () => boolean): void {
  if (input.moveZone === undefined) fly.setStick(input.moveX, input.moveY);
  else fly.setStick(input.moveX, input.moveY, input.moveZone);
  fly.setLift((input.jump ? 1 : 0) - (input.crouch || (input.stance && !spectator()) ? 1 : 0));
  fly.setStickBoost(input.boost);
  if (input.lookZone === undefined) fly.setLook(input.lookX, input.lookY);
  else fly.setLook(input.lookX, input.lookY, input.lookZone);
}
