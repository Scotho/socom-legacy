import { Matrix4, Vector3, type Object3D, type PerspectiveCamera, type Scene } from 'three';
import { muzzleCarrier } from './effectRules';
import { ammoDisplayNameOf, GAME_FRAME_DT, ITEM, itemClass, slotKindOf, surfaceMaterial, tracerRound, UNITS_PER_METRE, type KitRound, type KitTable, type Side, type WeaponRecord, type WeaponRumble, type WeaponStanceName } from '@s2u/scene';
import { SCOPE_EXIT_AIM_CARRY_ADAPTATION, scopeCarry } from './scopeCarry';
import { Accuracy, airBloomFeed, defaultFireMode, fireInterval, FIRE_MODE_NAMES, itemReticleOf, kickStarts, kickTicks, lookRates, nextFireMode, roundsPerPull, worldFov, type Cone } from './accuracy';
import { gunRound } from './gunRound';
import type { BodyView } from './bodyView';
import type { FlyCamera } from './camera';
import type { EffectData } from './effectData';
import { Effects, type Vec3 } from './effects';
import { clipCallbackEffect, drawClipCallbacks } from './clipEffects';
import { cameraAimCap, Fire, reloadEndOfBody, type FireEvent } from './fire';
import { armingGreyOf, KitRounds } from './firearms';
import { rocketRoundOf, type EquipmentSlotState } from './equipment';
import type { Input } from './gamepad';
import { RangeFinder, type Hud, type HudSources } from './hud';
import { nameGlyphs } from './hudTextNode';
import { EMPTY_THROWABLE_SWAP_OWNER, SWAP_HELD_EDGE_READING, Kit, pressShoulder, type Firearm } from './kit';
import type { LensRows } from './lensFx';
import type { LoadedMap } from './loadMap';
import { firearmSlotPresent, heldWeaponModels, initialFirearmSlot, kitRecords, wireKit, type FirearmSlot, type PlayerLoadout } from './loadout';
import { MarkClipper } from './markClip';
import { pitchStickInView, turnStickOf, type MountRates, type Shake } from './look';
import { fireWeaponOf, type NetPage } from './netPage';
import { setLensRows, setNightVision } from './nightVision';
import type { Play } from './play';
import { aimPoint } from './playerCamera';
import { reloadHoldPeriod } from './reloadClip';
import { reloadPopped, StillReloadLife } from './stillReloadLife';
import type { HeldRef, RemotePlayers } from './remotePlayers';
import {
  handReticleType, hudAim, Perception, perceptionLook, perceptionMagnification, PIP_FADE, PIP_FULL, Reticle, reticleClimbing, reticleShown, scopeMaskKept,
  reticleTargetState, type HudRenderer, type PerceptionLook, type ReticleTarget,
} from './reticle';
import { enemyCount, escorteeWord, seatWord } from './reticle';   // ENEMY-RAISE ER-1: the controller's ctrl+0xc0
import { observeCrosshairColour, readCrosshairTint } from './crosshairColour';   // CROSSHAIR-COLOUR: this browser's resting colour (a browser adaptation)
import { FONT_TEXT_01 } from './hudFont';
import { crosshairPick, pickSurfaces } from './net/hostageOrder';
import { lensAnimationOf, lensStep, scopeBitmaps, showScopeNodes, THERMAL_LENS, thermalLensFitted, viewLens, type ViewLens } from './sights';
import { surfaceShade, type SurfaceShade } from './surfaceShade';
import type { WalkMode } from './walk';
import type { WorldView } from './world';
import { heldRefOf, sideLoadoutOf } from './matchCore';
import { isTakenEquipment, takeKit as takeRoomKit, type KitExtras, type ResumedKit, type TakeKitDeps, type TakenEquipment } from './takeKit';
import { ammoNameOf, pickupLines } from './pickupLine';
import { launcherKitRounds } from './net/pickupRules';
import { BINOCULARS, eyeBob, fireRefused, reloadRefused, Zoom, ZOOM_THROW_CLIP_REFUSED_READING, zoomUpPlacingRefused, type RenderView, type ZoomHold } from './zoom';
import { shortTurn } from './yaw';
import { BodyFlag, STANCE_CODES, TICK_HZ, type BodyState } from './net/protocol';
import { HOSTAGE_PART_MAX } from './net/damage';
import { POV_MAX_TICKS_ADAPTATION, type PovPose } from './povCamera';
import { PovLens, type PovLensInput } from './povLens';
import { mountRatesOf, TURRET_RETICLE_STANCE_READING } from './net/emplacement';   // AR-6: the one name, headless (the room's too)
import { TURRET_MOUNT_ASK_WINDOW_READING } from './turretPage';
import { lookContextOf, mountedLookContext } from './net/lookGate';
import { handGrenade, RAISE_TIMES, ZERO_RAISE_TIMES } from './weaponRaise';
import { deathRumble, hurtRumble, padActuator, Rumble, rumbleOutput, ScopePulse, shotRumble } from './rumble';
import { recoilAdds } from './recoilBend';
import { ThreatMarks, type ThreatTeam } from './threatMarks';
import { throwAimPoint, throwAimReach } from './throwAim';         // FP-REPITCH: the view switch's stored aim point

/**
 * ONE-WIRE (web research 222; ONL-18d's firearm, research 166 §8): the match's firearm, the one both pages mount --
 * `/testroom` (`./main`) and the front end's match (`./matchMount`). The fire (`./fire`), the bloom (`./accuracy`), the
 * view states (`./zoom`), the kit and its swap (`./kit`), the launcher rounds' slots and the fire modes (`./firearms`),
 * the reticle's HUD pass (`./reticle`), the rounds' effects (`./effects`) and the scope's and the goggles' lens. Every
 * round, reload and launch goes to the room only through `NetPage`'s own sends (`fireEvent`, `throwEvent`): the room
 * validates each.
 *
 * What else can be in the hand plugs in (`FirearmHands`: the throwables, the launcher and the R2 inventory of
 * `./matchThrow`, with `/testroom`'s turret asked first), and the sound (`FirearmSound`, `./matchSound`'s); since
 * MATCH-THROW (research 222 §8) both pages mount both, the front end with no turret (`./matchCore`
 * `FRONT_END_CAPABILITIES`). Read no page markup here (OT.R12).
 */

/** The HUD's name for a fire mode (`./hud`: the `firemode.tif` rounds, 1 / 3 / 4 of them). */
const HUD_FIRE_MODE = { 1: 'single', 2: 'burst', 3: 'auto' } as const;
/** The kit's two firearm slots: `rifle` slot 0 (L1), `pistol` slot 1 (L2). */
const SLOT_OF: Readonly<Record<Firearm, FirearmSlot>> = { rifle: 0, pistol: 1 };
/** OT.R59 (RECONNECT-GHOST): the commands' weapon (0 the rifle, 1 the sidearm) as the kit's firearm. */
const FIREARM_OF: Readonly<Record<0 | 1, Firearm>> = { 0: 'rifle', 1: 'pistol' };

/** A magazine as the HUD's weapon box reads it. */
export type BoxMagazine = HudSources['magazine'];

/**
 * What else is in the hand (`./matchThrow`'s: the throwables `./grenade`, the launcher `./rocket`, the R2 inventory
 * `./inventoryMenu`; `/testroom`'s turret `./turretPage` before them): each asked where the firearm's own line meets it.
 */
export interface FirearmHands {
  /** Own planted C4's live fuse share, independent of the current weapon (research 209 §17). */
  c4Fuse?(): { fill: number } | null;
  /** A LAW or RPG-7 raised (`RocketLauncher.up`). */
  launcherUp(): boolean;
  /**
   * ARMING-GREY (issue #300): the raised launcher's id (`RocketLauncher.held`), for the selected record the reticle's
   * colour pass tests (`armingRecord`). Absent or null: none known, no grey.
   */
  launcher?(): number | null;
  /** The launcher's round's icon for the fire-mode cell (`firemode_AT4.tif`, `FUN_00237b40`). */
  launcherRoundIcon(): string | null;
  /** A throwable, a charge or the Detonator up (`GrenadeThrower.equipped`). */
  itemUp(): boolean;
  /** A throw held or thrown: no swap (`FUN_005a8cb0`'s gate). */
  busy(): boolean;
  /**
   * R4P-111 (`./zoom` `ZOOM_THROW_CLIP_REFUSED_READING`): the played clip's type is one of the zoom gate's throw and
   * toss types (`GrenadeCore.throwClipActive`): the zoom's steps are refused (r0004 gate 0x5aeac0, list 0x5ad9f0 at
   * 0x5aeb8c; r0001 `FUN_005a8da0` D:L463214-463227). Absent: never.
   */
  throwClip?(): boolean;
  /**
   * LATER 1427 (`./zoom` `ZOOM_UP_PLACING_REFUSED_READING`): the played clip's type is a placing type r0004's Up term
   * asks (`GrenadeCore.placingClipActive`): d-pad Up is refused in a view above third person (0x59b30c-0x59b360).
   * Absent: never.
   */
  placingClip?(): boolean;
  /** The slot usable and within the count (`inventoryKit().takeable`, `FUN_00594cf0`'s fourth test). */
  takeable(slot: number): boolean;
  /** A shoulder press taking a firearm: what is up put away first (`./kit` `pressShoulder`). */
  putAway(): void;
  /** A spawn's kit made (`spawnKit`): the equipment slots and the inventory's shoulders, with the kit's round slots. */
  spawned(rounds: KitRounds): void;
  /**
   * NU-5 L1: a rocket launcher claimed into the live kit (`takeKit`'s `launcherTaken`): the launcher's slots read again
   * from the kit and its round slots (`RocketLauncher.setKit`), nothing refilled (`./matchThrow`'s). Absent: the page's
   * launcher keeps the kit it had.
   */
  kitTaken?(rounds: KitRounds): void;
  /**
   * OT.R59 (RECONNECT-GHOST): a resumed seat's pouch and launcher as the room holds them (`takeKit`'s `resumed`), laid by
   * the throwables (`./matchThrow`). Absent: the page keeps its own.
   */
  resumed?(r: ResumedKit): void;
  /**
   * LATER 1129 (R142 head B): a walk-over's equipment take with the live kit (`takeKit`'s `TakenEquipment`): the slots it
   * wrote and the kept Detonator, laid by the throwables (`./matchThrow`). Absent: the page keeps its own.
   */
  equipmentTaken?(t: TakenEquipment): void;
  /** The trigger pressed or let go, before the firearm's: true when another owner took it (the turret, the launcher, a throwable). */
  trigger(down: boolean): boolean;
  /**
   * TRIGGER-SWAP (2026-11-09; reading, pending review): a trigger these hands took (a throwable's, the launcher's), still
   * held, handed to the firearm: null while they still own it (an item up, the launcher up or still coming down), else the
   * kit pull count `kit+0x818` their item raised in the hold (`Fire.pull`'s `carried`). The original's trigger is the
   * pad's level whatever is in the hand (`FUN_00594cf0` D:L453543-453567), which the slot change leaves (`FUN_005c4b10`).
   * Absent: never handed over (a held trigger waits for its next press, as before).
   */
  heldPulls?(): number | null;
  /** A round mode's round leaving (M4): flown on the page (`GrenadeThrower.launchRound`) and its zAnim heard. */
  launched(record: KitRound['record'], from: [number, number, number], velocity: [number, number, number]): void;
  /**
   * A script round's camera blast point (`./effects` `Effects.setBlastPoint`; `FUN_003c8330` D:L319186-319195: the
   * planted bomb's MPBOMB, research 332 section 7): the throwables shake the camera by the distance (`./matchThrow`
   * `blastPointShake`). Absent: no shake.
   */
  blast?(at: Vec3): void;
  /** The HUD weapon box's icon while an item is up (the launcher's, the throwable's), or null for the firearm's. */
  icon(): string | null;
  /** The box's count while something else is in the hand (the turret's, the launcher's, a throwable's), or null. */
  magazine(): BoxMagazine | null;
  /** Mounted on a turret: the firearm is still (no round, no drain, no reload). */
  mounted(): boolean;
  /**
   * TURRET-AMMO (issue #284, research 215 s8): R, asked first at every press (`FireSource.reloadTaken`): true when another
   * owner of the hand took it -- mounted, the turret's reload sent (`./turretPage` `TurretPage.reload`). Absent, the rifle's.
   */
  reload?(): boolean;
  /** PAR-55 (research 215 s8): mounted, the fire-mode row's mode -- the turret's slot's own -- or null for the firearm's. */
  fireMode?(): number | null;
  /** PAR-56: mounted, the turret's weapon's item id (the slot in the hand), or null. */
  weapon?(): number | null;
  /** LATER 97: mounted, the turret's `THERMAL` (`./zoom` `ZoomMount`); absent or not mounted, false. */
  thermal?(): boolean;
  /** LATER 165: mounted, the held turret's placement id (`TurretPlacement.id`); absent or not mounted, null. */
  turret?(): number | null;
  /** LATER 237: this page's own mount on the room's count (`TurretPage.mountTaken`: `after`, `now`); absent or none, null. */
  mountTaken?(): { after: number; now: number } | null;
  /** LATER 237: the last command this page sent (its `lastSeq`); absent or offline, null. */
  commandSeq?(): number | null;
  /** NU-2: the item in the hand's `ID` -- a throwable, a charge, the Detonator -- or null (`FUN_005be300` asks it). */
  handItem?(): number | null;
  /** NU-2: the throw's power the meter is laid at (`./reticle` `meterPower`: 0 with none left), 0 with nothing up. */
  throwPower?(): number;
}

export { SWAP_HELD_EDGE_READING } from './kit';

/**
 * PICKUP-SCOPE (research 323 §8; the page's reading, pending the original's): what a claim into the hand's slot does to a
 * scope state (`+0x200` >= 5) whose new record has no scope -- `'first-person'`, the page's `Zoom.setWeapon` drop, applied
 * by `kitTaker.renew`. Unsourced for a pickup: `FUN_005bc410` refreshes the hand when the slot is the hand's (D:L473852-
 * 473868, research 323 R323.3) and what that refresh does to `+0x200` is not read; the switch `FUN_005c4b10` keeps a
 * scope state (research 201 §2, A31), and whether the original allows a claim while scoped at all is not read either.
 * Settles: a rig capture -- scope a sniper, walk over an unscoped rifle, claim it, read `+0x200`.
 */
export const PICKUP_SCOPE_CLAIM_READING: 'first-person' = 'first-person';

/**
 * R4P-234 (reading held by forced captures: Q-234 / IQ-121 3/3, Q234C 4/4 for the colour; Q234B-PC2 for the goggles): the round's end (`FUN_002ac270`, r0004; r0001
 * `FUN_002aa910`, research 397, whose body ends at the camera's reset with no colour write: the colour is r0004's addition,
 * followed here under OT.R97) leaves the goggles on. The actor's `+0x200` (0x103) and `+0x204` (1.01) and the zoom
 * module's own state -- the zoom `DAT_004074c0` (1.01), the active flag `0x435610` (1), the saved byte `0x4074c8` (0) -- are
 * unchanged at its return and 3 s later; only the app camera's (`*0x4429b0`) `+0xe4` view byte and
 * the world camera's (`*(DAT_0045f750 + 0x128)`, D4:L159790) fog colour reset to the base. So `roundEndFog` drops
 * neither the view's state nor the lit colours' lens.
 */
export const ROUND_END_GOGGLES_READING = 'the goggles stay on' as const;

/**
 * LENS_ANIM_TRIGGER_PLACEHOLDER (MP62-LENS-FOG's carry, round 3, Codex's P2; research 456 s5; placeholder: not read): the
 * port starts a view's lens animation (`lensAnimStart`, `Effects.lensAnimation`) at its view-state change and again after
 * the map's effects are set -- nothing else. Read: the zoom tick (`FUN_001f0750`; r0004 D4:L57834-57877), inside the body's
 * `+0xe1` bit test (D:L52888), enters its lens block on the body's state-change flag `+0x202` (D:L52867-52873), while
 * the low bit of `+0x171` of the object at body `+0xc0` is set (D:L52874-52886: bVar3 or bVar4 each tick), on lens state
 * `DAT_003dc358 == 0`, or with no instance and no hold (`DAT_00408cd0 == 0 && DAT_00408cf0 == 0`, D:L52911-52912);
 * `CameraZoom::LoadLensFx` (`FUN_001f0030`) starts its own handle at the load (D:L52696-52711); `CameraZoom::Reset`
 * (`FUN_001f1880`, D:L53338-53385, from the load D:L57659) zeroes `DAT_00408cd0`, so the next tick starts the state's
 * animation; `SetLensFx` (`FUN_001efea0`, D:L52585-52613) starts by lens state. A finished run does not clear
 * `DAT_00408cd0` (reading, pending review; research 456 s5 lists the writers). Not read: the `+0x171` / `+0xe1` bits and
 * when each start lands on MP62. Settles it: a trace of r0004's `DAT_00435690` and the zanim list over the lens
 * animation's starts on MP62.
 */
export const LENS_ANIM_TRIGGER_PLACEHOLDER = "at a view-state change and at the map's effects" as const;

/**
 * SUBJECT_LENS_ANIM_ADAPTATION (a browser adaptation, PV-7b's player's view, research 402; no original): the original's
 * zoom tick reads one body, the local player's -- `CameraZoom::AttachSeal` (`FUN_001f1870` D:L53330-53335; D4:L58296-58301)
 * binds `ftsGetPlayer`'s (D:L50915-50916, D:L51050-51051; D4:L55731-55732, D4:L55866-55867) -- and keys its lens animation
 * on that body's state change (`+0x202`, set by `FUN_005448a0` D:L410937-410941 only when the state differs; r0004
 * `FUN_005492c0` D4:L451197-451201); the chosen name never keys it. The port draws a watched player's lens too, so its
 * lens animation follows the view drawn: within one view (the page's own, or one watched player) the original's key, a
 * state change; at a change of view a start only when that view's animation differs from the last started, so the fog
 * script runs or stops as the lens drawn asks and a change of camera with the same animation starts nothing.
 */
export const SUBJECT_LENS_ANIM_ADAPTATION = 'a change of view starts its animation only when it differs from the last started' as const;

/** The view a lens animation followed: the page's own, or the watched player's id (PV-7b). */
export type LensAnimFrom = 'own' | number;

/**
 * Whether the view `from` in view state `state`, whose animation is `name`, starts it (`LENS_ANIM_TRIGGER_PLACEHOLDER`,
 * `SUBJECT_LENS_ANIM_ADAPTATION`): none started since the map's effects, or the same view in another state, or another
 * view whose animation is not the last started.
 */
export function lensAnimStart(last: { from: LensAnimFrom; state: number; name: string } | null, from: LensAnimFrom, state: number, name: string): boolean {
  if (!last) return true;
  return from === last.from ? state !== last.state : name !== last.name;
}

// R4P-234's ROUND_END_CAMERA_FOV_PLACEHOLDER ('not reset') is retired: R4P-234b holds the round end's field of view at
// 1.0 (`./zoom` ROUND_END_CAMERA_FOV_READING, `roundEndView`), as Q234C measured (D4:L159788); its review's F2 asked it.

/**
 * PAR-56: `FUN_005bc300` (D:L473775-473806): the fire-mode row is hidden for the hand's item of the classes
 * (`FUN_003d1a60`, `@s2u/scene` `itemClass`) 121 grenade, 151 explosive, 190 gear, 201 armour and 230 -- the
 * MGL FRAG TURRET's (D:L473799-473803) -- and shown for every other, PKM's and LMG's turret class 205 among them.
 */
/**
 * BUG-L250: the screen shake a round of `record` starts at stance row `stance`, or null -- `FUN_005c5340` D:L479251-479265:
 * its id of a primary class (`FUN_003d1d10`) or the pistol class (`FUN_003d1ce0`; `slotKindOf`), not 0x0b, and the row's
 * `ScreenShake` with both `dps` non-zero. A turret's id (class 0xcd, 205-229: `FUN_003d1a60` D:L324331-324352) passes
 * neither class test, so a mounted round starts none, though PKM and LMG TURRET carry the block (research 83 s5).
 */
export function roundShake(record: WeaponRecord | undefined, stance: WeaponStanceName): Shake | null {
  if (!record || record.id === 0x0b || slotKindOf(record.id) === 'equipment') return null;
  const s = record.stances[stance]?.screenShake ?? null;
  return s && s.x.dps !== 0 && s.y.dps !== 0 ? s : null;
}

export function fireModeRowShown(id: number): boolean {
  return !['grenade', 'explosive', 'gear', 'armour', 'turret2'].includes(itemClass(id));
}

/** The sound the firearm makes (`./matchSound`'s, both pages' since MATCH-SOUND: research 222 §7). */
export interface FirearmSound {
  /** Each round and reload (`WalkSounds.fireEvent`). */
  fireEvent(e: FireEvent): void;
  /** The effects' sound door (`Effects`' second argument). */
  effect(name: string, at: [number, number, number], volume: number): void;
  /** The goggles on or off while walking (`.NV_GOGGLES_ON` / `_OFF`). */
  goggles(on: boolean): void;
  /** Another player's round, with its effects (`GameAudio.onFire`). */
  roundFired(e: Extract<FireEvent, { type: 'round' }>): void;
  /**
   * LATER 644: another player's round's path, `from` to `to`, against the page's feet `actor` (`GameAudio.onRoundPast`:
   * `.BUL_PASSING` at its nearest point within 20, `FUN_00598000`). Absent, no passing sound.
   */
  roundPast?(from: readonly [number, number, number], to: readonly [number, number, number], actor: readonly [number, number, number]): void;
  /** HS-074: the scope's heartbeat at the own body's exertion, asked each frame; null, none (`GameAudio.setHeartbeat`). Absent, none. */
  heartbeat?(exertion: number | null): void;
}

/**
 * PV-7b (the player's view; product track, a browser adaptation with no original -- research 402 sections 1-2, plan
 * PV-7): the watched player on a frame the player's view placed the page's camera (`./matchNet` `spectatePov`, after
 * `placeView`): his seat's id, his command clock's time (fractional, unwrapped) and epoch (`NetClient.commandClock`),
 * his body after a whole command (`NetClient.bodyAtCommand`; null where none is kept), his seat's spawn count at that
 * command (0 where the client has none), and the rig's pose this frame (`./povCamera` `PovPose`).
 */
export interface SubjectView {
  id: number;
  cmd: number;
  epoch: number;
  at(k: number): BodyState | null;
  spawns(k: number): number;
  pose: PovPose;
}

/**
 * A browser adaptation with no original (research 402 sections 1-2: the player's view does not exist in the game): how
 * many commands past the lens's newest a watched player's round may be stamped with -- the newest command the client
 * holds a body for when the round's event comes (`SubjectView.at` walked forward), so the lens blooms it once its clock
 * has run that body (`PovLens.shot`). 64 commands, about a second: the command clock keeps far fewer ahead of its time.
 */
export const POV_SHOT_PROBE_ADAPTATION = 64;

/** PV-7b review F1: the item classes a body's `weapon` names a firearm by (`@s2u/scene` `itemClass`, `FUN_003d1a60`'s ranges). */
const SUBJECT_FIREARM_CLASSES: ReadonlySet<string> = new Set(['pistol', 'smg', 'rifle', 'shotgun', 'mg', 'sniper', 'grenadeLauncher']);

export interface MatchFirearmDeps {
  scene: Scene;
  fly: FlyCamera;
  walk: WalkMode;
  play: Play;
  /**
   * The others: a body under the reticle is the aim point (INT-NET-2); another's round's muzzle. NU-3b C4: the bodies the
   * eye's pick ray meets, a player's side and feet -- the reticle's target (`FUN_005aa690`); absent, no target.
   */
  remote: Pick<RemotePlayers, 'aimDistance' | 'weaponFrame'> & Partial<Pick<RemotePlayers, 'aimBodies' | 'aimRecords' | 'teamOf' | 'feet' | 'neckAt' | 'playerKit' | 'playerType' | 'setClipCallbacks'>>;
  hud: Hud;
  loadouts: PlayerLoadout;
  view(): WorldView | null;
  map(): LoadedMap | null;
  body(): BodyView | null;
  net(): NetPage | null;
  /** The game's input held (the loading screen's hold, `/testroom`'s open ARMORY or WEAPON EXCHANGE): no trigger pressed. */
  blocked(): boolean;
  /** The zoom tick's own write to the camera's fog colour at a view-state change (`./matchCore` `CameraFog.lens`): null, the base. */
  refreshFog(lens: readonly number[] | null): void;
  /** PRODUCT-TRACK ADAPTATION: the goggles' tint for the rooms' fog-off grey (`./matchCore` `CameraFog.setTint`). Absent: none. */
  fogTint?(lens: readonly number[] | null): void;
  /**
   * The round end's write to the camera's fog colour, the base, UNGATED (`FUN_002ac270` D4:L159790-159797; `./matchCore`
   * `CameraFog.roundEnd`; MP62-LENS-FOG fold 3, W9). Absent: no fog store on the page.
   */
  fogRoundEnd?(): void;
  /** A spawn takes the room's kit (protocol 7); absent, always (the front end's match is a room's). */
  network?(): boolean;
  /** What else is in the hand (`./matchThrow` `MatchThrowables.hands`); absent, nothing. */
  hands?: FirearmHands;
  /** The sound (`./matchSound` `MatchSound.firearm`); absent, none. */
  sound?: FirearmSound;
  /**
   * MAP-10b (`./turretPage` `muzzleOf`): the firepoint frame (three's column-major order) of the turret a body holds, or
   * null: a body that holds one is mounted, and its round draws no muzzle flash (R4P-239; was flashed there), never the
   * rifle in its hand. Absent: none holds one.
   */
  mountedMuzzle?(id: number): ArrayLike<number> | null;
  /** CTL-2: VIBRATION (`DAT_00650698`) as the START menu and the card leave it, asked each frame; absent, off. */
  vibration?(): boolean;
  /** CTL-2, HS-074 (`RUMBLE_MENU_STOP_READING`): the START menu or the tactical map open now, asked each frame (never at the mount); absent, never. */
  menuOpen?(): boolean;
  /**
   * A browser adaptation (`./effects` `MAX_EFFECT_RUNS_ADAPTATION`): the page's visibility. Hidden, another player's
   * rounds start no effect run (their report and passing sound still play); the return to visible retires the rounds'
   * runs. Absent: the page's `document` (none: always visible).
   */
  visibility?: PageVisibility;
}

/** What `MatchFirearmDeps.visibility` reads of a `Document` (a browser adaptation). */
export interface PageVisibility {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface MatchFirearm {
  readonly fire: Fire;
  readonly kit: Kit;
  readonly zoom: Zoom;
  readonly accuracy: Accuracy;
  readonly reticle: Reticle;
  readonly effects: Effects;
  readonly rangeFinder: RangeFinder;
  /** The trigger, pressed or let go: nothing while held or dead; another owner's first (`FirearmHands.trigger`). */
  trigger(down: boolean): void;
  /** The zoom's steps (walking, alive): `in` d-pad Up, `out` d-pad Down, `cycle` the right button. */
  stepZoom(how: 'in' | 'out' | 'cycle'): number;
  /** A view state, the way the game's own changes go (the knock cleared leaving the scope, `FUN_005b9020`). */
  setZoom(state: number): void;
  /**
   * R4P-234b (`./zoom` ROUND_END_CAMERA_FOV_READING): the round's end -- the view drawn at 1.0, the zoom state kept, the
   * zoom's steps refused, till the next set-up (`spawnKit`, `setView`). NetPage's `roundEndZoom` (`./matchThrow`).
   */
  roundEndView(): void;
  /** The fire-mode switch (`FUN_005c4600`; L3); its name. */
  switchFireMode(): string;
  /** The fire mode on the HUD and the fire's round slot. */
  showFireMode(): void;
  /** The fire mode in the hand. */
  fireMode(): number;
  /** NU-5 L1: the kit's slots with their round rings' counts (`KitRounds.held`), for the world drops' launcher test. */
  heldRounds(): readonly { slot: number; id: number; rounds: number }[];
  /** The fire mode's name (`FIRE_MODE_NAMES`). */
  fireModeName(): string;
  /** The page's half of `FUN_005a8cb0`: walking, not reloading, no throw held or thrown, the trigger's edge not 1 (LATER 792). */
  kitFree(): boolean;
  /** `FUN_00594cf0`'s four tests for a shoulder press on `slot` (research 201 §1). */
  shoulderGate(slot: number): boolean;
  /** L1 / L2 on a firearm: the press gated whole first, what is up put away, the firearm taken. */
  selectFirearm(to: Firearm): boolean;
  /**
   * LATER 1678 (`./net/emplacement` DISMOUNT_FIREARM_UNDER_ITEM_READING): a firearm laid in the hand at once, with no swap
   * clip and no shoulder press -- a turret release's chosen slot (r0004 0x54a900 writes `+0xf79` from it, D4:L452169), as
   * the room's mover takes it (`room.ts` `releaseTurret`): the kit's item (`Kit.place`: the record, the zoom, the fire mode,
   * the anim set) and the walk's weapon (`WalkMode.placeFirearm`: the commands' `weapon`, the mover's hand byte).
   */
  place(to: Firearm): void;
  /** The firearm in the hand (`m_item`). */
  item(): Firearm;
  /** The two firearm slots' records on the body. */
  records(): readonly [WeaponRecord, WeaponRecord];
  /** A firearm's record (`rifle` slot 0, `pistol` slot 1). */
  record(item: Firearm): WeaponRecord;
  /** A firearm's HUD icon (`IconTextureName`, research 94 §C9). */
  icon(item: Firearm): string;
  /** The held models on the body. */
  heldKit(): { rifle: HeldRef | null; pistol: HeldRef | null };
  /** The map camera's vertical FOV, degrees. */
  baseFov(): number;
  /** The lens on the lit colours (`./sights` `ViewLens`). */
  lens(): ViewLens;
  /** `padFrame` under the hold: the trigger let go. */
  held(): void;
  /**
   * RAISE-1577: under the loading screen's hold, R1's level (the flushed lanes'): kept, not acted on, and handed to the
   * trigger on the first frame the gates are open (`gatedHeld`); a let-go inside the hold is a let-go.
   */
  holdLevel(down: boolean): void;
  /**
   * RAISE-1577 fix forward (RAISEGATE-WRITER-BP-r0004, a capture: R1 held across a round end, ctl+0x118 03 -> 00 -> 02 ->
   * 01): a held trigger let go and its level kept, so the first open frame presses it afresh (`gatedHeld`); nothing held,
   * nothing. The spawn's (`spawnKit`) and the victory dance's release (`./matchActions`).
   */
  rearm(): void;
  /** R1, the trigger, off the merged lanes' change. */
  triggerLane(before: Input, after: Input): void;
  /** The view's walk lines (`playLanes`): the scope's view from the head, its slow move, the binoculars. */
  viewLanes(walking: boolean): void;
  /** The frame, in its order: the bob before the camera steps ... */
  beforeMove(): void;
  /** ... after the walk: the view tick, the bloom, the zoom and its FOV, the lens (`gunFrame`) ... */
  gunFrame(dt: number, walking: boolean): void;
  /** ... the swap's hand-off and its mounts ... */
  kitFrame(dt: number, walking: boolean): void;
  /** ... before the net's frame: the dead fire nothing (`FUN_00592560`) ... */
  beforeNet(): void;
  /** ... the fire's rate, reload and held rounds (none mounted on a turret, nor off the walk; the tracer's frame always) ... */
  fireFrame(dt: number, walking: boolean): void;
  /** TRIGGER-SWAP fold: a throwable or the launcher up over a held firearm trigger -- let go, the hold owed back. */
  suspendTrigger?(): void;
  /** ... the effects' runs, casings and particles ... */
  effectsFrame(dt: number, camera: PerspectiveCamera, drawFrame?: boolean): void;
  /** ... after the world's draw: the reticle placed, sized and coloured ... */
  aimReticle(dt: number): void;
  /** ... shown or not (`reticleShown`; PAR-94 B2: `spawned`, the page's own spawn heard this match) and drawn ... */
  showReticle(renderer: HudRenderer, walking: boolean, tacMap: boolean, scoreboard: boolean, spawned: boolean): void;
  /** ... and the HUD's weapon box and readouts (`extra`: what the page's other parts add, the climb and the action's prompt). */
  feedHud(walking: boolean, extra?: Pick<HudSources, 'climb' | 'nearby'>): void;
  /** A map: the old marks and effects gone, the full magazines, the new map's bitmaps and its surfaces' materials. */
  clearMap(map: LoadedMap): void;
  /** The map's world built: the marks' shade and clip (returned, for the page's other markers: the scorches). */
  setWorld(built: WorldView): { shade: SurfaceShade; clipper: MarkClipper };
  /** The map's view: its FOV, the view states and the bloom reset, the night. */
  setView(map: LoadedMap): void;
  /** The map's effect data: the runs, the scope lenses' rows, the marks by material. */
  setEffects(data: EffectData | null): void;
  /** The loadout's two firearms hung on the body (`force`: a new body). */
  hangKit(force?: boolean): void;
  /** A spawn's kit (`FUN_00599b60` -> `FUN_00599f00`, research 91 §4.3, R94.3). */
  spawnKit(side: Side, given?: readonly number[] | null, type?: number | null): void;
  /**
   * PF-34 (`./takeKit`, research 234 s4, s6): the room's `kit` after a pickup -- the live kit, the rings from the room's,
   * no fill; a page that mounts the world drops hands it as its `kitChanged` (`./matchNet` `PART_DEPS`).
   */
  takeKit(loadout: readonly number[], slot: FirearmSlot | null, rounds: [number[], number[]], filled?: [number[], number[]],
    resumed?: KitExtras,
    added?: [number[], number[]]): void;
  /** `NetPageDeps`: the page's own death (MATCH-04), another's round, the own round's room hit. */
  died(): void;
  /**
   * R4P-234: the round's end at the engine's read (`NetPageDeps.roundEndEffects`, `./matchThrow`): the base colour, ungated,
   * into the camera's fog colour (`FUN_002ac270` D4:L159790-159797; `fogRoundEnd`). The fog colour ONLY: not the view's state, not the lit
   * colours' lens (`ROUND_END_GOGGLES_READING`), not the field of view (R4P-234b's `roundEndView`, `./zoom` ROUND_END_CAMERA_FOV_READING).
   */
  roundEndFog(): void;
  /** j5t3o2iU: the page's own body hurt and alive (`NetPageDeps.ownHurt`): `FUN_00597b00`'s motors (`./rumble` `hurtRumble`). */
  hurt(): void;
  /**
   * CTL-2: a fire step of the hands' (`FUN_005c5340`'s end, `FUN_005c3360` D:L477739-477751) -- a throw's release, a
   * charge's placing, a rocket's launch (`./matchThrow`) -- with the fired record's `Rumble_Modifiers`.
   */
  shotRumble(rumble: WeaponRumble | undefined): void;
  roundEffects: NonNullable<import('./netPage').NetPageDeps['roundEffects']>;
  roundImpact: NonNullable<import('./netPage').NetPageDeps['roundImpact']>;
  /**
   * Research 91 s23.2 (`./clipEffects`): a clip callback another's body crossed, drawn on that body -- a head-shot
   * death's blood squirt. `RemotePlayers.setClipCallbacks`'s hook: set here on a `remote` that has it, else by the page
   * once its bodies are made (`./main` lends its own through closures).
   */
  clipCallback: (body: Object3D, name: string) => void;
  /**
   * PR 1103's review: another's body gone (`RemotePlayers.setClipCallbacks`' `gone`) -- the effects rooted on it stopped
   * and their particles gone at once (`Effects.stopUsingNode`; the original's `FUN_00270570`). Lent with `clipCallback`.
   */
  clipBodyGone: (body: Object3D) => void;
  /**
   * The hub review of 6bb85cf4fe, F2 (a browser adaptation): every effect rooted on a body stopped, its particles gone
   * (`Effects.stopRooted`) -- a replay's seek (`./matchActions`' seek listener).
   */
  stopBodyEffects: () => void;
  /** THREAT-MARKS (`./threatMarks`): the actor's threat state and the HUD's eight alphas, stepped in `aimReticle`. */
  readonly threat: ThreatMarks;
  /**
   * THREAT-MARKS (research 321 section 2.6): another player's throw at its release (`./matchNet` wraps `remoteGrenade`) --
   * the item's projectile record by name (a hand grenade's, a launched round's: `KitTable.throwables` / `rounds`), its
   * `Sound_Radius` x 10 the reach (`FUN_003cda30`; `ThrowableRecord.soundRadius` is the raw value), `owner` the thrower.
   */
  threatThrow(kind: string, from: readonly [number, number, number], owner?: number): void;
  /**
   * MAP-10b (research 215 s7): this page's own round from the turret it holds, drawn as its firearm's are -- the round's
   * path and marks and the tracer (`Fire.drawRound`, the tracer's rule on the turret's weapon id and `count`), the
   * record's muzzle effect NOT drawn (R4P-239, MOUNTED_MUZZLE_FLASH_READING; was the firepoint's frame), the impact where it stopped,
   * and its report at the muzzle (`FirearmSound.fireEvent`). The room fires it from the claim; nothing here is sent.
   */
  turretRound(record: WeaponRecord, from: [number, number, number], dir: [number, number, number], frame: ArrayLike<number> | null, count: number): void;
  /**
   * TURRET-CONE P2 (research 215 s8.2): the cone a mounted round rolls on (`TurretPage.setSpread`) -- the kit's cone on the
   * turret slot's record (`FUN_005bd100` D:L474214-474271, the view under 4 mounted; the bloom `gunFrame` runs at
   * `TURRET_RETICLE_STANCE_READING`'s row), as it stands: asked before `turretRound` it is the cone before that round's
   * bloom, as the original rolls at `+0x74` (D:L475601) before the round's step (D:L475604). Not mounted: the hand's cone.
   */
  turretCone(): Cone;
  /**
   * PV-7b (`SubjectView`; a browser adaptation): the watched player handed on a frame the player's view placed the
   * camera, null on the first frame it does not (PV-5b's undraw, after its `setPose`). While set, the FOV, the look's
   * divisor, the "ZOOM" readout, the lit colours' lens, the far range and detail (`renderView`), the reticle and the
   * subject's own muzzle flash are the subject's, through the same writers; the page's own gun runs on underneath. A
   * frame with no call is a null one (checked at the next `gunFrame`).
   */
  setSubjectView(s: SubjectView | null): void;
  /** The frame's render view (the far range and the detail): the subject's while one is set, else the page's own zoom's. */
  renderView(): RenderView;
  /** Everything the firearm made let go (a front end's match is mounted and let go per game). */
  dispose(): void;
}

export function mountFirearm(d: MatchFirearmDeps): MatchFirearm {
  const { scene, fly, walk, play, remote, hud, loadouts, hands, sound } = d;
  /**
   * THREAT-MARKS (`./threatMarks`; research 321 section 2.6): the page's own actor's marks. A release lights them by
   * `FUN_005c5340`'s threat block against the page's body -- its side (the client's team; none, a spectator's:
   * THREAT_SPECTATE_READING), alive (`WalkMode.isDead`; THREAT_ALIVE_BIT_READING), its feet and the look's yaw
   * (THREAT_BODY_ORIGIN_READING) -- and the shooter's side by the room's seats (`teamOf`).
   */
  const threat = new ThreatMarks();
  const threatRelease = (from: readonly [number, number, number], owner: number | undefined, reach: number): void => {
    const net = d.net();
    const localTeam: ThreatTeam | null = net?.client.role === 'player' ? net.client.team : null;
    const shooterTeam: ThreatTeam | null = owner === undefined ? null : remote.teamOf?.(owner) ?? null;
    threat.release({ from, shooterTeam, localTeam, alive: !walk.isDead(), localPos: walk.feet(), localYawDeg: fly.pose().yaw, reach });
  };
  /**
   * OBF-31 (`./matchSound` `ROUND_SCREENS_STOP_ALL_READING`): a round screen up -- MPExitState alone is ticked
   * (`FUN_002ce9e0` D:L171877-171888, `FUN_00223680` D:L75899-75958), so the page's trigger and reload are not: no press
   * taken, a held one let go, no round, no reload begun or landed. The engine's 3 s before it unchanged.
   * RAISE-1577 part 2 (IQ-RAISEGATE-r0004): the round-END screens only -- the round-start banner is not one
   * (`NetPage.screenUp`), as the original gates neither the raise nor the trigger under it; the round-end gate is
   * `./weaponRaise` `RAISE_GATE_READING`.
   */
  const screens = (): boolean => d.net()?.screenUp?.() ?? false;   // no NetPage (offline), never
  /** The two firearm slots' records on the body, 2X applied: `rifle` slot 0 (L1), `pistol` slot 1 (L2). */
  let kitRecs = loadouts.records();
  /** The held turret's rates (`./look` `MountRates`), or null on foot. */
  const mountRates = (): MountRates | null => {
    const id = hands?.turret?.() ?? null, place = id === null ? undefined : d.map()?.turrets?.find((t) => t.id === id);
    return place ? mountRatesOf(place) : null;
  };
  // NET-LOOK's review (finding 1): the page's look gate on the room's context, the held weapon's record (`lookContextOf`),
  // and on a turret its pitch rate (`mountedLookContext`).
  walk.setLookContext?.((w) => mountedLookContext(lookContextOf(kitRecs[w]), mountRates()));
  let kitItem: Firearm = 'rifle';
  const kitRecord = (item: Firearm) => kitRecs[SLOT_OF[item]];
  /** The HUD weapon box's icon for a firearm: its record's `IconTextureName` (research 94 §C9). */
  const kitIcon = (item: Firearm): string => loadouts.icon(SLOT_OF[item]) ?? '';
  /**
   * W2.5 (`./fire`): the hitscan round of the firearm in the hand from the walk's eye along its aim, onto the hull the
   * mover stands on, a mark where it lands.
   */
  const fire: Fire = new Fire({
    grid: () => walk.grid(), aim: () => walk.fireAim(), tickAim: (at) => walk.tickAim(at),   // LATER 338
    command: () => walk.nextCommand() - 1,                                    // HS-059 part 1: `Fire.kitTimer`'s commands
    roundSeq: (own) => d.net()?.roundSeq(own) ?? null,                      // LATER 587's second fold: the room's gate, mirrored
    startBody: () => walk.startBody?.() ?? null,                              // LATER 366 (OT.R80): the room's start lines
    muzzle: () => play.muzzle(), reloadSeconds:(family, reloadTime) => play.reloadSeconds(family ?? null, reloadTime ?? 0),   // WEAPON: the rifle in hand (`./play`)
    reloadCounted: (family) => play.reloadCounted(family),                     // L50 fold F1: IsReloading's clips (`./reloadClip`)
    diving: () => walk.traversal()?.inDive?.() === true,                   // B-18 F1: the after-shot pushes no clip under the dive
    targetDistance: (eye, ray, reach) => remote.aimDistance(eye, ray, reach),   // INT-NET-2: a body under the reticle is the aim point
    // P12 (SW-2): every body on the round's line, each a surface the round goes on past (`./fire` `BODY_PENETRATION`);
    // BONE-BOXES (research 398 s1): every bone box it enters, as the room's walk cuts its range at each (`aimRecords`).
    ...(remote.aimRecords ? { bodyDistances: (from: Vec3, ray: Vec3, reach: number) => remote.aimRecords!(from, ray, reach) }
      : remote.aimBodies ? { bodyDistances: (from: Vec3, ray: Vec3, reach: number) => remote.aimBodies!(from, ray, reach).map((b) => b.distance) } : {}),
    // AD-1 (research 232 section 8): the eye's aim ray's cap, the camera's +0xec -- the map's MID with the view's extension.
    aimCap: () => cameraAimCap(d.map()?.camera?.mid, zoom.renderView(thermalLens()).farExtra),
    launchPoint: () => play.launchPoint(),                                    // M4: a round mode's `firepoint_203`
    look: () => (walk.mode() === 'walk' ? { pitch: (fly.pose().pitch * Math.PI) / 180, stance: walk.posture(), pitchPush: fly.pitchPush() } : null),
    kickPitch: (radians) => fly.addPitch(radians),                             // WEAPON: the kick (`./rifleKick`)
    // WEAPON: no round mid-swap (`./kit`), and nothing for the dead -- the dead's controller reads the respawn press
    // alone (FUN_00592560 L451644), so R is refused as the pad's R3 and the touch reload are. OBF-31: nor under the round
    // screens (`screens`): no round (`tryFire`), no reload begun or landed (`reload`, `beginReload`).
    ready: (): boolean => !kit.swapping() && !walk.isDead() && !screens() && firearmSlotPresent(loadouts.loadout(), SLOT_OF[kit.item()]),
    airborne: (): boolean => walk.mover()?.airborne ?? false,                  // WEAPON: no reload begins in the air
    // The binoculars (view state 4): no round leaves (FUN_005be9a0 475305) and no reload begins (FUN_005c2a90 477410).
    // PF-17 (research 218 §1.5): nor while the clip on top of the stack holds `NoFire` -- the room's 'nofire' gate. The
    // round's gate only (FUN_005a7de0): a reload under NoFire is taken, as the room takes it (`ready` is the reload's too).
    fireRefused: (): boolean => fireRefused(zoom.state()) || !walk.fireAllowed(),
    // LATER 180 (research 215 s8.3): no bullet-class round until the body's rifle reads fully up (`FUN_005c0ae0`
    // D:L476423-476438; `RAISE_ENVELOPE_STEP_READING`). Mounted the turret takes the trigger (`TurretTrigger`'s latch).
    raiseRefused: (): boolean => play.weaponStats().raise.weight < 1,
    inHand: (): boolean => !hands?.itemUp() && !hands?.launcherUp(),   // LATER 179's review (F1): the dry branch reads the hand's item (D:L476574-476590)
    alive: (): boolean => !walk.isDead(),                              // A02: r0004's dry branch asks the alive bit (FUN_005c7ce0 D4:L518375-518376)
    itemUp: (): boolean => hands?.itemUp() ?? false,                   // GRENADE-RELOAD (research 361 §5): R is the item's slot, not the firearm's
    launcherUp: (): boolean => hands?.launcherUp() ?? false,           // GRENADE-RELOAD fold (research 361 §5): R is the round's slot, not the firearm's
    reloadRefused: (): boolean => reloadRefused(zoom.state()),
    reloadTaken: (): boolean => hands?.reload?.() ?? false,                  // TURRET-AMMO: mounted, R is the turret's (every binding's)
    // PF-18 (research 218 §2): no reload in the page's own flinch; HS-064 part 2 (218 §3.2): nor, offline, in `Prone cover`.
    flinching: (): boolean => walk.flinching(),
    knockCovered: (): boolean => walk.knockCovered(),
    climbHolds: (): boolean => walk.climbHolds(),                             // NU-1b B5: no reload begins under a climb (D:L477404)
    reloadCut: () => play.takeReloadCut(),                                    // PF-18 (218 §2.2): the lock ends at the clip's cut
    attachToNode: (path, mark) => d.view()?.attachToNode(path, mark) ?? null,  // EFFECTS: a mark rides a door's leaf
    holdOnNode: (path, gone) => d.view()?.holdOnNode(path, gone) ?? null,       // LATER 277: and goes with a node switched off
  }, kitRecs[0]);                   // the primary the kit holds: its rate, its muzzle effect, its sounds
  scene.add(fire.object);
  walk.setReloadLock((cmd) => fire.reloadLocked(cmd));                              // NU-1b B1: the climb's offer asks FUN_005a7ab0
  walk.setReloadingLock((cmd) => fire.isReloading(cmd));                           // L50: the lean's gate asks IsReloading
  walk.setKitTimer((cmd) => fire.kitTimer(cmd));                                   // HS-059 part 1: a held lean ends under the kit's timer
  /**
   * Research 84 (`./accuracy`, `./zoom`): the gunplay of the firearm in the hand -- its reticle's bloom and climb, where
   * each round goes inside it, its fire modes, and the view states the scope steps through -- each the record's own.
   */
  const accuracy = new Accuracy(kitRecs[0]);
  // CTL-2 (research 302 §10): the pad's two motors (`./rumble`) -- the shot's, the death's and the scope's pulse -- and their
  // output to the Gamepad (RUMBLE_OUTPUT_ADAPTATION), never while VIBRATION is OFF.
  // The toggle is asked by each setter as it runs (`DAT_00650698`), never here: both pages make the START menu after this.
  const rumble = new Rumble(() => d.vibration?.() ?? false), pulse = new ScopePulse(), rumbleOut = rumbleOutput();
  let menuWasOpen = false;
  const zoom = new Zoom(kitRecs[0]);
  /** M4 (`./firearms`): the kit's launcher-round slots and their counts; a carrier's modes run on into them (R94.8). */
  let kitRounds = new KitRounds(loadouts.tables(), loadouts.loadout());
  let fireMode = defaultFireMode(kitRecs[0], kitRounds.held());
  /** The map camera's vertical FOV in degrees; the zoom divides its tangent. */
  let baseFov = 49;
  fire.setGun({
    trigger: () => accuracy.trigger(),
    roundsPerPull: () => roundsPerPull(fireMode),
    interval: (fireWait) => fireInterval(fireWait, fireMode),
    round: (dir, depth) => {
      // The cone's draw and the round's step, the one rule of both pages (`./gunRound`); the drop is this page's own.
      const { dir: out, dropZoom } = gunRound({ accuracy, zoom, walk }, dir, depth);
      if (dropZoom) dropScope();                             // FUN_005c5340: back to first person, the knock kept
      // FUN_005c3360 D:L477739-477751: the fired record's motors -- in a round mode the round's (FUN_005c6600 moves the slot
      // to the round's, as `armingRecord` reads it: the M203 HE, not the rifle; the review's F1), else the rifle's.
      const mode = fire.roundMode();
      shotRumble(rumble, mode === null ? slotRecord().rumble : kitRounds.round(mode.id)?.record.rumble);
      return out;
    },
    // Research 84 section 8: the camera kicks only scoped, on a pull's first round, and the kick ticks only scoped.
    kickStarts: () => kickStarts(zoom.state(), accuracy.rounds()),
    kickTicks: () => kickTicks(zoom.state()),
  });
  /** PAR-55: the HUD's fire-mode row shows another owner's mode (the turret's) until it lets the hand go. */
  let heldMode = false;
  const showFireMode = (): void => {
    const m = HUD_FIRE_MODE[fireMode as 1 | 2 | 3];
    if (m) hud.setFireMode(m);
    if (hands?.launcherUp()) { hud.setFireModeIcon(hands.launcherRoundIcon()); return; }   // M7: the launcher's round (firemode_AT4.tif)
    // M4: a round mode (> 3) redirects the fire to the round's slot (`FUN_005c6600`) and shows its icon (`FUN_00237b40`).
    const round = fireMode > 3 && kitItem === 'rifle' ? kitRounds.round(fireMode) : null;
    const ring = round ? kitRounds.ring(fireMode) : null;
    fire.setRound(round && ring ? { id: fireMode, round, ring } : null);
    hud.setFireModeIcon(round && ring ? round.icon : null);
  };
  /** The fire-mode switch (`FUN_005c4600`; L3): not while scoped, nor while an item or a launcher is up (one mode). */
  const switchFireMode = (): string => {
    // PAR-56: mounted, the slot in the hand (`+0x824`, FUN_005c4b10 D:L478842) is the turret's, and FUN_005c4600 steps
    // its mode (D:L478569-478579) -- its one mode (research 215 s8): the rifle's mode, round and zoom hold stay.
    if (hands?.mounted()) return FIRE_MODE_NAMES[hands.fireMode?.() ?? fireMode] ?? String(fireMode);
    if (!hands?.itemUp() && !hands?.launcherUp()) fireMode = nextFireMode(fire.weaponRecord(), fireMode, zoom.target() > 1.01, kitItem === 'rifle' ? kitRounds.held() : []);
    // FUN_00216770 70387-70389: a launcher-round mode past first person (the night vision) drops to first person.
    if (zoomHold() === 'round' && zoom.state() > 1) setZoom(1);
    zoom.setHold(zoomHold());
    showFireMode();
    return FIRE_MODE_NAMES[fireMode] ?? String(fireMode);
  };
  /**
   * What is in the hand for the zoom (`./zoom` `ZoomHold`, `FUN_005445b0`'s state-1 gates): a raised LAW / RPG-7, an item
   * (a throwable, a charge, the Detonator), the firearm in a launcher-round mode (> 3), else the firearm itself. The
   * firearm is the slot `+0x824` names -- a swap's target from its press (`FUN_005c4b10` D:L478842; `FUN_005445b0` reads
   * through `FUN_005c3780`), with that slot's own fire mode -- not `m_item`, which a swap to the rifle moves at its end.
   */
  const zoomHold = (): ZoomHold => {
    // LATER 97: mounted, the selected slot is the turret's, in its own mode -- no carrier, so no round mode
    // (`FUN_005bd7e0` D:L474373 on `+0x824`, `FUN_003c5d80`) and no drop by `FUN_00216770` (D:L70387-70389).
    if (hands?.mounted()) return 'firearm';
    if (hands?.launcherUp()) return 'launcher';
    if (hands?.itemUp()) return 'item';
    const slot = kit.state().swap?.to ?? kitItem;
    const mode = slot === kitItem ? fireMode : fireModes[slot];
    return mode > 3 && slot === 'rifle' ? 'round' : 'firearm';
  };
  /**
   * LATER 233: the second round's drop from a scope (`FUN_005c5340` D:L479399-479404: a view over 4 and the pull's round
   * count `+0x818` at 2 or more -> `FUN_005448a0(camera, 1)`) is the set alone: no `FUN_005b9020` (`kit+0x20/+0x24`), whose
   * only callers are d-pad Down's (D:L410660, D:L410682). The knock carried into the scope stays, as at the mount (LATER
   * 168). Was: `setZoom(1)`, which cleared it (`leaveScope`).
   */
  const dropScope = (): void => {
    const before = zoom.state(), beforeMag = zoom.target();
    zoom.set(1);
    carryScope(before, beforeMag);
    accuracy.enterView(before, zoom.state());
  };
  /**
   * SCOPE-EXIT-AIM (`./scopeCarry`, `SCOPE_EXIT_AIM_CARRY_ADAPTATION`: the owner's intentional divergence, research 381
   * section 6 -- the original's view jumps back by the sway's offset at the exit): a view change across the scope's
   * 4-edge turns the look so the drawn aim stays put -- out onto the scoped cross, in by the exact inverse -- from the
   * kit's sway now, at the scoped side's level magnification (`beforeMag` the state left's, `zoom.target()` the state
   * entered's). The sway is never touched. The turn is no stick turn: `lastLook` moves with it, so the exertion's turn and
   * pitch throttles (`gunFrame`'s `lookRates`) never see it. Not here: the mount (`syncMount`: the turret places the aim),
   * death and leaving the walk (no look to keep), level steps inside the scope and 4 <-> 5 (the original's).
   */
  const carryScope = (before: number, beforeMag: number): void => {
    void SCOPE_EXIT_AIM_CARRY_ADAPTATION;                       // the rule applied here is the owner's divergence (OT.R136)
    const after = zoom.state();
    if ((before >= 4) === (after >= 4)) return;
    const p = fly.pose(), rad = Math.PI / 180;
    const c = scopeCarry(before, after, accuracy.state().sway, before >= 4 ? beforeMag : zoom.target(), { yaw: p.yaw * rad, pitch: p.pitch * rad }, baseFov);
    const [dyaw, dpitch] = fly.carryLook(c.dyaw, c.dpitch);
    if (lastLook) lastLook = { yaw: lastLook.yaw + dyaw / rad, pitch: lastLook.pitch + dpitch / rad };
  };
  const setZoom = (state: number): void => {
    const before = zoom.state(), beforeMag = zoom.target();
    zoom.set(state);
    carryScope(before, beforeMag);
    if (before >= 4 && zoom.state() < 4) accuracy.leaveScope();
    accuracy.enterView(before, zoom.state());                   // FUN_005b9180: the scope's +0.5 exertion
  };
  /**
   * LATER 97 (`./zoom` `Zoom.setMount`): the turret held told to the zoom -- the mount's view (1, or 2 on a THERMAL
   * turret, from a head view: `FUN_005463c0` D:L412247-412255) and the release's (2 -> 1: `FUN_00545ee0`
   * D:L412018-412019) -- with the view's effects as the set's own. Before a step and each frame.
   * LATER 168 (research 84 X10, O5, O6): the knock is left as it is -- the set `FUN_005448a0` (D:L410927-411019) and the
   * mount `FUN_005463c0` (D:L412247-412255) call no `FUN_005b9020` (`kit+0x20/+0x24`); only d-pad Down's 4 or 5 -> 1 does
   * (`FUN_00544400` D:L410660, D:L410682). So a scoped player who mounts carries the knock onto the turret's view, where it
   * returns at the turret record's `ReticuleKnockReturn` (`SWAP_KNOCK_READING`). Was: `leaveScope` here, as `setZoom`'s.
   */
  const syncMount = (): void => {
    const before = zoom.setMount(hands?.mounted() ? { thermal: hands.thermal?.() ?? false } : null);
    // LATER 237 (the review's finding 1): the take heard re-derives whatever the view -- a mount from first or third
    // person leaves the set as it is (`Zoom.setMount` returns null) -- once a K (`rederivedAt`).
    if (hands?.mounted()) rederiveKnock();
    if (before === null) return;
    accuracy.enterView(before, zoom.state());
  };
  const stepZoom = (how: 'in' | 'out' | 'cycle'): number => {
    // The dead do not zoom [reading: death sets 0 (`FUN_00547af0`); whether the d-pad reaches `FUN_005445b0` while dead
    // was not traced -- the dead fire nothing either, `FUN_00592560`].
    if (walk.mode() !== 'walk' || walk.isDead()) return zoom.state();
    // R4P-111 (ZOOM_THROW_CLIP_REFUSED_READING): under a throw or toss clip the d-pad's steps do not run (r0004: the zoom
    // block 0x59b278 asks the gate 0x5aeac0, which refuses the eleven top types of 0x5ad9f0; r0001 `FUN_00594cf0`
    // D:L453313 -> `FUN_005a8da0` D:L463214-463227, nine; WFEEL-C7-PC2, unscored).
    void ZOOM_THROW_CLIP_REFUSED_READING;
    if (hands?.throwClip?.()) return zoom.state();
    // R4P-234b (`./zoom` ROUND_END_CAMERA_FOV_READING): after the round's end the d-pad's steps change nothing (Q234D,
    // forced, r0004: `+0x200` unchanged, the camera 1/1/1) till the next set-up clears the hold (`Zoom.reset`).
    if (zoom.roundEnded()) return zoom.state();
    // LATER 1427 (ZOOM_UP_PLACING_REFUSED_READING): r0004 only -- Up (and the cycle, the page's binding over it) does not
    // run in a view above 0 while a placing type is the body's action (0x59b30c-0x59b360, the test 0x57d220); Down is free.
    if (how !== 'out' && zoomUpPlacingRefused(zoom.state(), hands?.placingClip?.() ?? false)) return zoom.state();
    syncMount();
    // SCOPE-EXIT-AIM (the review's F4): the view before the hold's drop (an item or a launcher taken up while scoped:
    // `Zoom.setHold` sets 1) is the edge's own side, so that drop is carried like any other exit. The knock's clear and
    // the exertion below still read the view after the hold (`before`), as they did: only d-pad Down's 4 or 5 -> 1 clears.
    const edge = zoom.state(), edgeMag = zoom.target();
    zoom.setHold(zoomHold());
    const before = zoom.state(), beforeMag = zoom.target();
    // LATER 97 (research 215 s8.2, TURRET-CONE's review F2): mounted, `FUN_005445b0` steps 0 to 1, or 2 on a THERMAL
    // turret (Z2), and holds 1 and 2 (Z3, Z11); Down takes either to 0 (O2, O3); the cycle's unchanged step drops to 0
    // (`Zoom.cycle`). No view of 4 or above, no Scope sent.
    if (how === 'in') zoom.zoomIn(); else if (how === 'out') zoom.zoomOut(); else zoom.cycle();
    carryScope(edge, edgeMag);                                  // SCOPE-EXIT-AIM: on this frame's command, as the Scope bit
    // LATER 236 (the back-dated mount's adaptation, LATER 124/96 -- page = room, not the console): d-pad Down's clear
    // (`FUN_005b9020`, D:L410660, D:L410682) runs at once. The command this frame sends carries no Scope -- the lanes run
    // before the walk builds it (`matchLanes.ts` `viewLanes`, `walk.ts` `send`) -- so the room clears on that same command,
    // and its ring entry is the cleared knock the take's re-derive reads when it is K (LATER 237). Was: Option A's clear at
    // the end of the frame's `gunFrame`, fitted to a hand-built stream that put the Scope bit a command late.
    if (before >= 4 && zoom.state() < 4) accuracy.leaveScope();
    accuracy.enterView(before, zoom.state());
    return zoom.state();
  };
  /** LATER 237: this page's knock at the command each frame ran (`commandSeq`), the last `KNOCK_RING` -- read at a take. */
  const knockAt: { seq: number; off: [number, number] }[] = [];
  /**
   * LATER 237 (the review's finding 4): the ring spans the ask's window (`TURRET_MOUNT_ASK_WINDOW_READING`, the last ask +
   * 2 s) in commands, and half a second more: a take heard later than that finds no entry at K and re-derives nothing.
   */
  const KNOCK_RING = Math.ceil(TURRET_MOUNT_ASK_WINDOW_READING * TICK_HZ) + TICK_HZ / 2;
  const recordKnock = (): void => {
    const seq = hands?.commandSeq?.() ?? null;
    if (seq === null) return;
    const off = accuracy.state().offset, last = knockAt[knockAt.length - 1];
    if (last?.seq === seq) { last.off = [off[0], off[1]]; return; }
    knockAt.push({ seq, off: [off[0], off[1]] });
    if (knockAt.length > KNOCK_RING) knockAt.shift();
  };
  /** LATER 237: the room's mount command the knock was last re-derived from (one take, once). */
  let rederivedAt: number | null = null;
  /**
   * LATER 237 (research 84 X10): the take heard -- the knock re-derived from the room's mount command K (`mountTaken().after`,
   * the broadcast's `steer.after`: `room.ts` `resolveMounts` takes the mount once its command has run). The room ran this
   * page's commands above K mounted, the turret record's return each (`FUN_005c2670` D:L477300-477320: each axis toward 0 by
   * `ReticuleKnockReturn x dt`, the 'stand' row, `TURRET_RETICLE_STANCE_READING`); this page walked them on the rifle's. So:
   * this page's knock at K (the ring's entry at K or the nearest below -- a frame runs whole commands), returned over the
   * commands since up to the one before this frame's (`now - 1`: `lastSeq` in the frame is its own command, whose return the
   * frame's `accuracy.update` runs, as `mountFireRefused` counts `lastSeq - after`). The rifle's return and any round this page
   * ran meanwhile (the room's mount clip refused them) drop out. No `after` (a room without the clips): nothing, as before.
   * A1 (research 215 s8.6 "A1"; the controller's call 3): a worded take returns no `mountTaken` (`TurretPage`: the room ran
   * the commands below M on foot, as this page did, so there is no back-dated stretch), and nothing is re-derived. It
   * remains the fallback for a back-dated take: an older room's, or an older page's ask (retired with it, LATER 303).
   */
  const rederiveKnock = (): void => {
    const taken = hands?.mountTaken?.() ?? null, rec = mountedRecord();
    if (!taken || !rec || rederivedAt === taken.after) return;
    let at: { seq: number; off: [number, number] } | undefined;
    for (const k of knockAt) if (k.seq <= taken.after) at = k;
    if (!at) return;
    rederivedAt = taken.after;
    const back = rec.stances[TURRET_RETICLE_STANCE_READING].knockReturn * Math.max(0, taken.now - 1 - taken.after) / TICK_HZ;
    const toward = (v: number): number => (v > 0 ? Math.max(0, v - back) : Math.min(0, v + back));
    accuracy.load({ ...accuracy.save(), offX: toward(at.off[0]), offY: toward(at.off[1]) });
  };
  /** LATER 165: the scene paths `cutTurretParts` last took out of the draw. */
  let cut: readonly string[] = [];
  /**
   * LATER 165: in view state 2 -- a THERMAL turret's -- the held turret's parts are not drawn on this page: the set into 2
   * at the mount (`FUN_005463c0` D:L412253) and by d-pad Up (`FUN_005445b0` D:L410785, D:L410850) runs `FUN_003aa020(turret,
   * 0)` (D:L300960-300993), the opacity +0x9c at 0 on its `PARTS` nodes (+0x280, +0x284, +0x288: turret, gun, firepoint),
   * +0x28c and its `scope` / `thermal_scope` nodes (+0x290, +0x294); the draw walk multiplies it down each subtree and draws
   * no visual at or under 1/128 (`FUN_003374c0` D:L235418-235437; research 182 s2.23). Outside 2 the run puts 1.0 back each
   * frame while the camera's body holds a THERMAL turret (`FUN_001f0750` D:L52887-52891 -> `FUN_00543200`
   * D:L409997-410036), the release at once (`FUN_00545ee0` D:L412021). Only this console's turret object is written: the
   * others' pages draw it. Each frame, as the restore runs. The part paths are taken; that the `thermal_scope` node lies
   * beneath them on every THERMAL placement is not yet held by a dev-disc case (named in research 215 s8.2, LATER 165).
   */
  const cutTurretParts = (): void => {
    const id = zoom.state() === 2 && hands?.mounted() ? hands.turret?.() ?? null : null;
    const place = id === null ? undefined : d.map()?.turrets?.find((t) => t.id === id);
    const want = place ? [place.parts.turret, place.parts.gun, place.parts.firepoint] : [];
    if (want.join('\n') === cut.join('\n')) return;
    const view = d.view();
    for (const path of cut) view?.setNodeCut(path, false);
    for (const path of want) view?.setNodeCut(path, true);
    cut = want;
  };
  /** Each firearm's fire mode, kept while the other is in the hand (`defaultFireMode`: automatic where it has it, OT.R100). */
  const fireModes: Record<Firearm, number> = { rifle: defaultFireMode(kitRecs[0], kitRounds.held()), pistol: defaultFireMode(kitRecs[1]) };
  /** The walk's tick count the zoom last marked its tick at (`Zoom.markTick`). */
  let zoomTicks = -1;
  /**
   * The page's half of `FUN_005a8cb0`: walking, not reloading, not while a throw is held or thrown -- and (LATER 792,
   * `SWAP_HELD_EDGE_READING`) not while the controller's trigger edge reads 1, held (D:L463174-463181): from a firearm,
   * the launcher or a placing (emptied or not) with R1 held, no slot is taken until it is let go. An emptied hand-thrown
   * grenade up is the owner's exception (`EMPTY_THROWABLE_SWAP_OWNER`, OT.R162 pending; a departure from research 326
   * §7.3's GR-1): its held edge does not refuse, the swap taken as the wind-up's and the held trigger handed on (`heldPulls`).
   */
  const emptyThrownUp = (): boolean => EMPTY_THROWABLE_SWAP_OWNER && hands?.itemUp() === true
    && handGrenade(hands.handItem?.() ?? null) && (hands.magazine()?.rounds ?? 1) <= 0;
  const kitFree = (): boolean => walk.mode() === 'walk' && !fire.state().magazine.reloading && !(hands?.busy() ?? false)
    && (play.triggerEdge() !== SWAP_HELD_EDGE_READING || emptyThrownUp());
  /**
   * NU-3a's fold F1: the selected slot `+0x824` -- a swap's target from its press (`FUN_005c4b10` D:L478842), else the firearm
   * in the hand -- whose record the kit's tick runs (`FUN_005c2670` D:L477280) and whose set the reticle asks (`FUN_005be300`
   * via `FUN_005c67d0`, D:L478908). Not `m_item`, which a swap to the rifle moves only at its clip's end (`./kit` `finish`).
   */
  const slotRecord = (): WeaponRecord => kitRecord(kit.state().swap?.to ?? kitItem);
  /**
   * TURRET-RETICLE (issue #283; research 215 s8.2): mounted, the selected slot is the turret's -- the mount adds a slot
   * holding the turret's record and takes it up (`FUN_005463c0` D:L412214-412218 -> `FUN_005c4b10`), so the kit's tick
   * (`FUN_005c2670`) and the set (`FUN_005be300` on `+0x824`, D:L478907-478912) run that record until the release takes
   * the kept slot up again (D:L412005). The turret's item id (`FirearmHands.weapon`) and its record off the kit table
   * (`turretRecords`, `turret2Records`); null when not mounted, or with no id or record known.
   */
  const mountedId = (): number | null => (hands?.mounted() ? hands.weapon?.() ?? null : null);
  const mountedRecord = (): WeaponRecord | null => {
    const id = mountedId(), t = id === null ? null : loadouts.tables();
    return id === null ? null : t?.turretRecords?.get(id) ?? t?.turret2Records?.get(id) ?? null;
  };
  /**
   * R4P-110: the item at the kit's hand slot (`kit+0x824`, r0004 0x5cf750 = r0001 `FUN_005c8040`), as this page knows it:
   * mounted, the turret's; a raised LAW or RPG-7, `ITEM.LAW` (the hands name only that one is up); an item up, the hand's
   * item (`FirearmHands.handItem`); else the selected slot's record, from a swap's press (`slotRecord`: the switch's write,
   * 0x5cc314, not the raise's end). The scope lens's thermal input (`./sights` `thermalLensFitted`).
   */
  const handSlotItem = (): number | null =>
    mountedId() ?? (hands?.launcherUp() ? ITEM.LAW : hands?.itemUp() ? hands.handItem?.() ?? null : slotRecord().id);
  /** Whether a scope on this page's body shows the thermal lens now: its lens, its view range and its aim's cap ask it. */
  const thermalLens = (): boolean => thermalLensFitted(loadouts.loadout(), handSlotItem());
  /**
   * The zoom's record and hold to the new slot at the switch's press (`Zoom.switchWeapon`; `FUN_005c4b10` writes
   * `+0x824`, D:L478842): a step taken since the last tick goes again against it; the view's effects follow the replay
   * (this tick's first-pass raises and leaves taken back, `undoViewTick`; the replay's path applied, `applyViewPath`).
   */
  const switchZoom = (to: Firearm): void => {
    const before = zoom.state(), beforeMag = zoom.target();
    const r = zoom.switchWeapon(kitRecord(to), zoomHold());
    carryScope(before, beforeMag);                              // SCOPE-EXIT-AIM: a replayed path's edge, by its ends
    if (r.replayed) accuracy.undoViewTick();
    accuracy.applyViewPath(r.path);
  };
  /**
   * WEAPON (`./kit`): the kit's two firearms and the swap between them; `m_item` drives the record the rounds, the bloom,
   * the zoom and the fire mode use, the anim set, the reticle set and the HUD's icon.
   */
  const kit: Kit = new Kit({
    swapClip: (to) => walk.swapWeapon(to),
    swapProgress: () => walk.swapProgress(),            // the walk's clock: the mounts change on the clip's frame
    // FUN_005a8cb0 / FUN_005bdc30's gates: not while reloading, not while a throw is held or thrown. FUN_005c4fd0's (not in
    // the 9x view or a scope) is the walk's, on the view the last tick left (`WalkMode.swapGate`; research 201 s1, 211 s2).
    canSwap: (): boolean => kitFree(),
    item: (item) => {
      fireModes[kitItem] = fireMode;
      kitItem = item;
      const record = kitRecord(item);
      fire.setWeapon(record);
      accuracy.setWeapon(record);
      zoom.setWeapon(record);
      fireMode = fireModes[item];
      showFireMode();
      play.setItem(item);
    },
    // FUN_005c4b10: the new slot `+0x824` is the zoom's record at once (`switchZoom`). A view of 4
    // and up may be on screen and it stays, as the original's (research 201 s2 A31: the switch drops no scope; 211 s2).
    // PARITY-1 D02: the swap's command ends the still clip's life (an after-shot's: the swap is refused under a reload), as
    // the room's `aim` clears `reloadLife` with the after-shot lock (`room.ts` 2171); `setWeapon` ends it without a `reloadEnd`.
    // NU-3a's fold F1: the bloom's record too (`FUN_005c2670` reads `+0x824`, D:L477280; the room's `aim` at the same press).
    // TRIGGER-SWAP fold (research 211 §10; reading, pending review): no let-go -- `FUN_005c4b10` (D:L478779-478936) leaves
    // the trigger (+0x118) and the pull count (+0x818), zeroing only +0x810 (D:L478836-478839, D:L478926-478929) and the
    // throw's power (`FUN_00592d40`, D:L478915); `Fire.setWeapon` keeps the count and the rate's timer, so a held trigger
    // fires the drawn firearm once its swap and raise allow. Was: `fire.release()` here (SWAP_HELD_TRIGGER_READING).
    // LATER 792: a swap starts under a pressed trigger only at its edge 2 -- held (1), `kitFree` refuses the swap itself.
    started: (to) => { switchZoom(to); accuracy.setWeapon(kitRecord(to)); stillReload.end(); },
  });
  showFireMode();
  /**
   * `FUN_00594cf0`'s four tests for a shoulder press on `slot` (research 201 §1): the body free (`kitFree`, and the
   * mover's `WalkMode.swapGate`), no swap playing, the slot usable and within the count (`FirearmHands.takeable`).
   * Explicit absent firearm markers are unusable even with no hands plugin (FUN_005bdc30; research 362 §2).
   */
  const shoulderGate = (slot: number): boolean => kitFree() && !kit.swapping() && walk.swapGate()
    && (slot !== 0 && slot !== 1 || firearmSlotPresent(loadouts.loadout(), slot)) && (hands ? hands.takeable(slot) : true);
  /** L1 / L2: the press gated whole first (`shoulderGate`), then what is up put away and the firearm taken (`Kit.select`). */
  const selectFirearm = (to: Firearm): boolean => {
    if (walk.mode() !== 'walk') return false;
    return pressShoulder({ gate: () => shoulderGate(SLOT_OF[to]), putAway: () => { hands?.putAway(); }, take: () => kit.select(to) });
  };
  /**
   * The loadout's two firearms on the body (web sprint 4, M3): each slot's `ModelName` built on demand from the map's
   * weapons and hung at its own grip; a slot with no model holds nothing.
   */
  let heldKit: { rifle: HeldRef | null; pistol: HeldRef | null } = { rifle: null, pistol: null };
  const heldRef = (model: string | null): HeldRef | null => heldRefOf(d.view(), d.map(), model);
  const hangKit = (force = false): void => {
    const was = heldKit;
    heldKit = { rifle: heldRef(loadouts.model(0)), pistol: heldRef(loadouts.model(1)) };
    // The same model on the same body stays where it hangs (a respawn with an unchanged kit).
    if (force || heldKit.rifle?.object !== was.rifle?.object) play.setWeapon(heldKit.rifle?.object ?? null, heldKit.rifle?.points ?? []);
    if (force || heldKit.pistol?.object !== was.pistol?.object) play.setSidearm(heldKit.pistol?.object ?? null, heldKit.pistol?.points ?? []);
    // The thermal scope (item 195) in the kit: a sniper's `scope` node hidden, `thermal_scope` shown (FUN_005b82e0); the
    // 552's `silencer` shown only for a suppressed primary (FUN_005c0250, the 552SD's) -- `./sights`.
    const recs = loadouts.records();
    if (heldKit.rifle) showScopeNodes(heldKit.rifle.object, loadouts.loadout(), recs[0].id);
    if (heldKit.pistol) showScopeNodes(heldKit.pistol.object, loadouts.loadout(), recs[1].id);
  };
  /**
   * The held weapon's node itself and its `firepoint` in the weapon's frame, for a round's muzzle animation: the node,
   * never a copy of its matrix, so the flash rides the gun (research 149; `FUN_005c5340` D:L479478).
   */
  const weaponFrame = (): { node: Object3D; muzzle: [number, number, number] | null } | null => {
    const held = kit.item() === 'pistol' ? heldKit.pistol : heldKit.rifle;
    const object = held?.object;
    const points = held?.points ?? [];
    if (!object || !play.weaponStats().held) return null;
    const at = (name: string): [number, number, number] | null => { const p = points.find((q) => q.name === name); return p ? [p.at[0], p.at[1], p.at[2]] : null; };
    return { node: object, muzzle: at('firepoint') ?? at('firepont') };
  };
  /**
   * A spawn's kit: the side's pick or its type's `default_weapons` on the body, its native initial hand, every magazine
   * full; a slot whose record changed comes up in its own default fire mode. In a match the room's spawn names the kit
   * (protocol 7: its pick, R94.3); without one a network server's is the type's own, and only no match takes the page's
   * pick. `type` (protocol 9): the character type the room rebuilt the body as.
   */
  const spawnKit = (side: Side, given: readonly number[] | null = null, type: number | null = null): void => {
    fireModes[kitItem] = fireMode;                       // the mode in the hand kept with its firearm
    rearm();                                             // RAISE-1577 fix forward: R1 held into the spawn pressed afresh (RAISEGATE-WRITER-BP-r0004)
    const before = kitRecs;
    loadouts.spawn(side, { network: d.network?.() ?? true, kit: given, type });
    walk.setHeldModels?.(heldWeaponModels(loadouts.tables(), loadouts.loadout()));   // SEGMENT-BODY part 4 (F1): the weapon line
    kitRecs = loadouts.records();
    kitRounds = new KitRounds(loadouts.tables(), loadouts.loadout());   // M4: every round slot full (FUN_00599f00)
    hands?.spawned(kitRounds);                          // M7: the equipment slots; the inventory's shoulders (FUN_00599b60)
    if (kitRecs[0].id !== before[0].id || (fireModes.rifle > 3 && !kitRounds.ring(fireModes.rifle))) fireModes.rifle = defaultFireMode(kitRecs[0], kitRounds.held());
    if (kitRecs[1].id !== before[1].id) fireModes.pistol = defaultFireMode(kitRecs[1]);
    fireMode = fireModes[kitItem];
    if (d.view()) hangKit();
    kit.reset();
    const first = FIREARM_OF[initialFirearmSlot(loadouts.tables(), loadouts.loadout())];
    kit.place(first);                                    // FUN_005c0250: a FULL_SLOT primary starts on the secondary
    kitItem = first;
    walk.placeFirearm?.(SLOT_OF[first]);
    const record = kitRecord(first);
    fire.setWeapon(record);
    accuracy.setWeapon(record);
    accuracy.reset();                                    // NU-3a C3: a life starts at rest (`setWeapon` carries since)
    // AD-3 (the re-check of F2): the spawn rebuilds the observing body (`FUN_00599b60`: online at every round start through
    // `FUN_00598b90` D:L455158, and at a respawn), its perception list emptied (`PERCEPTION_RECORD_LIFE_READING`).
    perception.clear();
    lastFeet.clear();
    enemiesIdentified = 0;                               // ER-1: an emptied list counts none (`FUN_005c9b30`)
    // FUN_00599b60 -> FUN_00553ea0 D:L419886-419889: a spawn re-inits the view -- third person, 1.0 -- a living body's at a
    // classic round's start too (FUN_00223680 L75913-75931), whatever scope the last round ended in (`Zoom.respawn`).
    zoom.respawn(record);
    fireMode = fireModes[first];
    play.setItem(first);
    fire.refill();
    showFireMode();
  };
  /** PF-34 (`./takeKit`, research 234 s6): the firearm's kit state lent to the room's `kit` after a pickup. */
  const kitTaker: TakeKitDeps = {
    loadouts, fire, accuracy, hand: () => kitItem, records: (r) => { kitRecs = r; }, modes: fireModes, heldRounds: () => kitRounds.held(),
    inHand: () => !hands?.itemUp() && !hands?.launcherUp(),   // research 323 F1: an item up, the selection is no firearm's
    // PICKUP-SCOPE: the zoom's record to the selected slot's after the claim -- d-pad Up reads `NumZoomModes` off the
    // record in the hand at each press (`FUN_005445b0` via `FUN_005c3780`; research 323 R323.3, s1.3), so a sniper claimed
    // into the hand's slot scopes; a scope the new record has none of drops to first person (`Zoom.setWeapon`;
    // `PICKUP_SCOPE_CLAIM_READING`, the page's reading -- the switch keeps a scope state, a pickup's is not read). A claim
    // into the other slot leaves the selected record as it was, and `setWeapon` with it changes nothing.
    renew: () => { fireMode = fireModes[kitItem]; zoom.setWeapon(slotRecord()); if (d.view()) hangKit(); showFireMode(); },
    // NU-5 L1 (research 323 §1.6): the kit's round slots after a launcher claim -- each carried round keeping its rounds,
    // the claimed launcher's round with `rounds` (`launcherKitRounds`) -- handed to the launcher (`FirearmHands.kitTaken`).
    launcherTaken: (_slot, round, rounds) => {
      if (round === null) return;
      kitRounds = launcherKitRounds(kitRounds, loadouts.tables(), loadouts.loadout(), loadouts.loadout()[round]!, rounds);
      hands?.kitTaken?.(kitRounds);
    },
    // NU-5 X1 / research 324 P2: the pick-up's `Swap rifle` on the page's own body (`./walk` PICKUP_SWAP_OWN_LAG_READING).
    swapClip: (name) => { walk.pickupSwap(name); },
  };
  /**
   * LATER 180 (research 215 s8.3): the turret's trigger, mounted -- the controller's press asks the raise mounted too
   * (D:L453634; `FUN_00594cf0` runs mounted, D:L453073), so the body's raise hears it (`play.setWeaponInput`).
   */
  let mountedTrigger = false;
  /**
   * TRIGGER-SWAP (Scotho's report, 2026-11-09; reading, pending review): a press the hands took (a throwable's, the
   * launcher's) and not let go since -- the firearm takes it on the first frame they hand it over (`heldPulls`, in
   * `fireFrame`), no new press asked. The original's trigger is the pad's level, stepped every frame whatever is in the
   * hand (`FUN_00594cf0` D:L453543-453567: the controller's +0x118, 2 pressed, 1 held, 3 let go, 0 up), and the firearm's
   * kit frame fires on 1 or 2 (`FUN_005c0ae0` D:L476420) once its own gates lift (the raise, NoFire, the rate); the slot
   * change does not touch it (`FUN_005c4b10` D:L478779-478936 zeroes the throw's power, `FUN_00592d40` D:L478915 ->
   * D:L451961-451965, and +0x810, not +0x118 nor the pull count +0x818). Was: the firearm heard only the edge, so a press
   * the grenade had taken was never its own and R1 had to be let go and pressed again.
   */
  let triggerOwed = false;
  /** ENEMY-RAISE ER-1: the enemies the body's perception has marked, the HUD frame's last pass (`perceive`). */
  let enemiesIdentified = 0;
  /**
   * TRIGGER-SWAP fold: the firearm's own pull count of a hold an item took up over (`suspendTrigger`), added to the hands'
   * at the hand-over -- the count is the kit's, which the slot change leaves (`FUN_005c4b10`).
   */
  let owedPulls = 0;
  /**
   * RAISE-1577 part 1 (LATER 1577; reading, pending review): R1 held while a gate shut the trigger out -- the loading
   * screen's hold (`holdLevel`, fed by the page's hold), a screen holding the input (`d.blocked`), the round screens
   * (`screens`) -- and not let go since. The original's pad is a level, read each frame by the player control
   * (`FUN_00594cf0` D:L453543-453567); with the control's gate shut it returns before the trigger and the raise
   * (D:L453067-453070): nothing fired, no edge -- and once it runs, the held button reads held (IQ-R1RAISE-PC2, r0004:
   * R1 held from spawn raises the rifle at frame 1-2 and fires). So the level is handed to the trigger on the first
   * frame the gates are open (`kitFrame`, before the raise ticks), nothing acted on while they are shut. Was: the gated
   * press dropped and the pages' feeds send only changes (the hold's flush takes the held button as held), so the
   * trigger never heard it till R1 was let go and pressed again (PC 4).
   */
  let gatedHeld = false;
  /**
   * TRIGGER-SWAP fold (research 211 §10; reading, pending review): a throwable or the launcher taken up over a held firearm
   * trigger (`./matchThrow`'s equip). The firearm lets go -- no round of it leaves with another item up -- but the trigger
   * and the count stay the kit's (`FUN_005c4b10`), so the hold is owed back with the firearm's count (`owedPulls`) once
   * the hands hand it over. Not held: a plain let-go, as before.
   */
  const suspendTrigger = (): void => {
    if (fire.triggerHeld()) { triggerOwed = true; owedPulls = fire.pulls(); }
    fire.release();
  };
  /**
   * RAISE-1577 fix forward (LATER 1577 reopened; reading, pending review): a held R1 re-armed as a fresh edge. The original
   * (RAISEGATE-WRITER-BP-r0004, a capture): at a round's end with R1 held the pad's edge byte ctl+0x118 reads 03 -> 00 ->
   * 02 -> 01 -- a fresh edge with no new press -- and the rifle is up 4 frames into the new round. So the held trigger is
   * let go (the 00 read) and its level kept (`gatedHeld`): `kitFrame`'s hand-over presses it afresh on the first open
   * frame (the 02). Was: the spawn's `refill` and the dance's release (`held`) let it go and dropped the level, and the
   * raise's edge wants a press, so R1 held across the spawn never raised again (PC 4's NEXT-SMOKE9-RAISE).
   */
  const rearm = (): void => {
    if (!fire.triggerHeld() && !gatedHeld) return;
    fire.release();
    gatedHeld = true;
  };
  /** The trigger, pressed or let go: nothing while the input is held, nothing for the dead; another owner's first. */
  const trigger = (down: boolean): void => {
    gatedHeld = false;                                  // RAISE-1577: a press or let-go heard past the gates is not owed again
    // TRIGGER-SWAP: a let-go ends what was owed, whoever had it -- and the firearm's hold, should another owner take the edge
    if (!down) { triggerOwed = false; owedPulls = 0; if (fire.triggerHeld()) fire.release(); }
    if (down && d.blocked()) { gatedHeld = true; return; }   // the loading screen's hold, the ARMORY (web sprint 5 S3); RAISE-1577: the level kept
    // the dead fire nothing and pull no pin (`FUN_00592560`); RAISE-1577 fix forward: the level kept for the spawn, as the
    // other gates keep it (was: dropped, so R1 held through the respawn never raised)
    if (down && walk.isDead()) { gatedHeld = true; return; }
    // OBF-31: under the round screens the trigger is not ticked -- neither the hands' (a throw, a rocket) nor the firearm's
    // press; a let-go frees the firearm's pull alone (the hands' state is the next round's to clear). RAISE-1577: a press
    // keeps its level for the screens' end.
    if (screens()) { if (!down) fire.release(); else gatedHeld = true; return; }
    if (hands?.trigger(down)) {                         // the turret's, the launcher's, a throwable's (`FirearmHands.trigger`)
      // TURRET-CONE P1 (research 215 s8.2): mounted, the kit's pull is the turret slot's -- its count `kit+0x818` is zeroed
      // while the trigger is up and at its release (`FUN_005c0ae0` D:L476380-476382, D:L476399-476400, via `FUN_005c0fd0` D:L476569); the port resets on the press and the release, as
      // `fire.setGun`'s `trigger` does -- the same for any round, since a round always follows a press.
      if (hands.mounted()) { accuracy.trigger(); mountedTrigger = down; }
      // TRIGGER-SWAP: a throwable's, the launcher's or (the fold) the turret's press is owed to the firearm while held --
      // the turret a kit slot (`FUN_005463c0` D:L412214-412218 -> `FUN_005c4b10`), its rounds handed with it (`heldPulls`).
      // Was: the turret's owed to nobody (MOUNT_HELD_TRIGGER_DISMOUNT_READING).
      if (down) { triggerOwed = true; owedPulls = 0; }
      return;
    }
    if (down) fire.pull();
    else fire.release();
  };
  /**
   * EFFECTS (socomlegacy/docs/research/89, `./effects`): the game's own zAnim effect animations out of the map's
   * `CZANIM.ZAR` -- a round's `FireAnimName`, the casings bouncing on the hull with their material's sound, the marks
   * per surface (`Fire.setMarks`) -- their sounds through the sound plugin's door (silent without it).
   */
  const effects = new Effects(Math.random, (name, at, volume) => { sound?.effect(name, at, volume); });
  fire.setTracerRule(tracerRound);                  // EFFECTS: every fourth round of a tracer weapon; never the M4A1 SD's
  fire.setTracerModel((kind) => effects.willDrawTracer(kind));   // research 89 §19: the travelling model replaces the line
  effects.setBlastPoint(hands?.blast ? (at) => hands.blast!(at) : null);   // FUN_003c8330 D:L319186-319195: the script round's shake
  scene.add(effects.object);
  effects.setWorld(() => walk.grid());
  effects.setPlayer(() => walk.feet());             // INV-RAIN F3: PLAYER_INDOORS (72) from the floor under the feet
  effects.setHull(() => walk.grid() ?? walk.gridOfGround());   // and CAMERA_INDOORS (66) off the walk (a spectator) too
  // The `LIGHT` passes re-draw the lit world, the held weapons and the SEAL's body (`./effectLights`, research 89 §10).
  effects.setLightReceivers(() => [d.view()?.group, heldKit.rifle?.object, heldKit.pistol?.object, d.body()?.group].filter((o): o is NonNullable<typeof o> => !!o));
  /** The map's `LensFX_NVG` colour; the scope lenses' rows off the effect data; the lens in play. */
  let nightLens: [number, number, number, number] | null = null;
  let lensRows = new Map<string, LensRows>();
  let lensOn: ViewLens = null;
  /** The view, its state and its lens animation last keyed (`lensAnimStart`); null: none since the map's effects. */
  let lensAnim: { from: LensAnimFrom; state: number; name: string } | null = null;
  // WEAPON: the trigger raises the rifle (`./weaponRaise`), a reload plays its clip; `fire.subscribe` is also the sound's
  // hook (`FireEvent`: every round, every reload's start and end), and the room's -- only through `NetPage`.
  // RAISE-HELD-FIRE (m02d; `HELD_TRIGGER_ITEM_RAISE_READING`, reading, pending review): and a held trigger owed back
  // (`triggerOwed`) -- the raise hears the pad's level, which the slot change leaves (`FUN_00594cf0` D:L453543-453567,
  // `FUN_005c4b10`), so with a grenade taken up under it the edge stays 1 and asks the rifle up (D:L453612-453613).
  // ENEMY-RAISE ER-1 (research 321 s4.1.1 point 7; reading, pending review): and the count of enemies the body's perception
  // has marked (`enemiesIdentified`, the controller's `ctrl+0xc0` from `FUN_005c9b30` D:L482090-482132), which holds the
  // rifle up as the scope does (`FUN_00594cf0` D:L453088-453092; was: the scope alone, `AIM_HOLDS_RAISE`), and the gate
  // (`DAT_003df1b0` 0, D:L453067-453070) from the round screens (`./weaponRaise` `RAISE_GATE_READING`).
  // LATER 1147 (research 443; reading, pending review): the firearm's trigger as the kit's next step reads it
  // (`Fire.padHeldRead`: the pad's "held", `FUN_002c60c0` D:L166671-166686), not the physical button -- the raise asked
  // up only at ctrl+0x118 2 or 1 (`FUN_005dfe30(.., 1)`, D:L453633-453634), so a lowered rifle's first round leaves at
  // the first read + 1 + RAISE_REFUSAL_FRAMES game frames (`test/raiseRefusal.test.ts`). Was: `fire.triggerHeld()`.
  // `raiseDt`: this page frame's step, set by `kitFrame` before the raise ticks (`play.frame`), the kit's steps after it.
  // LATER 1595 FIRST-PERSON-RAISE (the owner's word for v0.4.32; reading, pending review): `aiming` is a scope zoom -- the
  // raise's scope term is IsZoomed and not IsUsingBinocs (`FUN_00594cf0` D:L453087-453092, r0004 D4:L494002-494006;
  // `FUN_005be6c0` state >= 4, D:L475078-475090; `FUN_005b90f0` state 4, D:L471991-471997), the zoom's 'scope' view
  // (`Zoom.view`, states 5 on): plain first person and the binoculars keep the rifle down (FP-NEARPOINT-r0004, PC 2:
  // +0xf74 2 held at 1x). Was: `walk.view() === 'scope'`, the walk's head view, true in every view from the head.
  let raiseDt: number | undefined;
  play.setWeaponInput(() => ({
    trigger: fire.padHeldRead(raiseDt) || mountedTrigger || triggerOwed, aiming: zoom.view() === 'scope', enemies: enemiesIdentified, gated: screens(),
  }));
  // ENEMY-RAISE ER-2 (protocol 14; reading, pending review): the owning page computes the raise state and each command
  // carries it (`Command.raised` -> the room's `BodyFlag.Raised` -> the others' copies), the result of every term above,
  // as the original's owner packs its body's `FUN_005e0010` into byte +0x7e every frame (`FUN_002bd640` D:L161978).
  walk.setRaiseSource?.(() => play.raisedUp());
  // GRENADE-LOWERS (`Walker.handGrenadeUp`; L1578-PROBE-WEAPONS): the hand's item a hand grenade (LATER 1616: the line kept)
  walk.setHandGrenadeUp?.(() => hands?.itemUp() === true && handGrenade(hands.handItem?.() ?? null));
  // PV-3 (WIRE-16; research 402 section 3; the player's view, a browser adaptation with no original): each command also
  // reports the page's view state (`zoom.state()`, the call the fire's refusal reads) and the scope's sway as the kit holds
  // it (`accuracy.state().sway`, PS2 pixels; the raw sway, not `viewOffset`: the watcher's lens applies it). Read only:
  // dead, in the death camera, on a turret or behind the binoculars, whatever they are then is sent, not special-cased.
  walk.setViewSource?.(() => { const [swayX, swayY] = accuracy.state().sway; return { view: zoom.state(), swayX, swayY }; });
  // FP-REPITCH (LATER 1582, `./headRepitch`; reading, pending review): the stored aim point a view switch re-pitches toward
  // -- the original's +0x1458, CheckDIShoot's cast from the placed eye along the centre line on every pass, whatever is up
  // (r0004 FUN_005b0370 -> SetAimPointW FUN_005e6cb0; ATLAS s13.2-13.3): the eye query's kept hit (`fire.eyeStops`) within
  // the held item's reach -- an item up, its own range as the throw's T (`./throwAim` `throwAimReach`), else the firearm's
  // (`fire.eyeReach`). An item whose record neither table holds takes the firearm's reach -- the port's choice, no
  // original case (seat-movement's glance). Not modelled (LATER 1583): the muzzle-obstruction override (keep = 1), and a
  // body on the line -- `FUN_005aa6e0` keeps the nearest hit of hull or body (D:L464164-464170; `./fireCore` eyeStops is
  // the hull's alone), so a body nearer than the wall re-pitches the original toward the body, the port toward the wall.
  walk.aimPointAt = (ray) => {
    const item = hands?.itemUp() ? hands.handItem?.() ?? null : null;
    const rec = item !== null ? (d.map()?.arsenal?.table ?? loadouts.tables())?.records.get(item) ?? null : null;
    return throwAimPoint(walk.grid(), { eye: ray.eye, far: ray.far, reach: rec ? throwAimReach(rec.maximumRange) : fire.eyeReach(), kept: fire.eyeStops() });
  };
  // LATER 1485 (1a), an instrument with no verdict: the same cast along the walk's placed ray is the camera point +0x1464
  // (SetAimPointW keep 0) the body's `m_aim_goal` is formed toward each update (`Play.aimGoal`; UpdateAimDir r0004
  // FUN_005e6690). Off the walk no ray, no point: the goal keeps its last (the target bit clear, D4:L535889).
  play.setAimPointSource(() => { const ray = walk.fireAim(); return ray && walk.aimPointAt ? walk.aimPointAt(ray) : null; });
  // PARITY-1 D02 (research 251 s6): the still reload's clip on the page's command clock, asked by the walk's jump -- the
  // room's `reloadLife` from the command its `reload` names (`NetPage`: the last one sent at `reloadStart`).
  const stillReload = new StillReloadLife();
  walk.setStillClip(stillReload);
  /**
   * A browser adaptation, presentation only (`./effects` `MAX_EFFECT_RUNS_ADAPTATION`; the owner's report, 2026-11-06): a
   * hidden tab runs no animation frame, so another player's rounds off the socket would pile effect runs nothing steps,
   * and the return would step and sound them all at once. Hidden, they start none -- no muzzle, casing, impact or
   * tracer run; the report and the passing sound still play, as before (the controller's ruling, 2026-11-06: they start
   * at once and free on 'ended', so they are no backlog, and a tabbed-off player keeps hearing the gunfire). Back, the
   * rounds' runs go (`Effects.retireRounds`). The room's damage, the wire and every game rule are untouched.
   */
  const page: PageVisibility | null = d.visibility ?? (typeof document !== 'undefined' ? document : null);
  const pageHidden = (): boolean => page?.hidden === true;
  const onVisibility = (): void => { if (!pageHidden()) effects.retireRounds(); };
  page?.addEventListener('visibilitychange', onVisibility);
  // Research 91 s23.2 (`./clipEffects`): a clip callback's drawing on its body -- a head-shot death's blood squirt
  // (`knife_blood_squirt` on `death_stand_head01`-`04`) -- the others' bodies' through their hook, the page's own below;
  // a hidden tab draws none, as it plays no round's impact.
  const clipCallback = (body: Object3D, name: string): void => { if (!pageHidden()) clipCallbackEffect(effects, body, name); };
  const clipBodyGone = (body: Object3D): void => { effects.stopUsingNode(body); };   // PR 1103's review: a gone body's runs stop with it
  remote.setClipCallbacks?.(clipCallback, clipBodyGone);
  const stopBodyEffects = (): void => { effects.stopRooted(); };   // the hub review of 6bb85cf4fe, F2: a replay's seek
  const offs = [
    () => page?.removeEventListener('visibilitychange', onVisibility),
    drawClipCallbacks(play, () => effects, pageHidden),
    () => remote.setClipCallbacks?.(null),
    () => walk.setStillClip(null),
    fire.subscribe((e) => {
      // PAR-79's review F1 (research 251 s12.3, "PAR-79"): `Fire`'s completed end is its own timer, not the clip's pop --
      // a clip the fall covered outlives it (its life stands through the flight); the life's own end (`ran`) takes it.
      // LATER 530: the turret's take cut it (`kept`) -- kept for the room's refusal, and handed back by it (`reloadResume`).
      if (e.type === 'reloadEnd') { if (e.kept) stillReload.keep(); else if (!e.completed) stillReload.end(); return; }
      if (e.type === 'reloadResume') { stillReload.resume(); return; }
      if (e.type !== 'reloadStart' && e.type !== 'afterShot') return;
      // B-18, the review's finding 2-1 (research 150 s5, "B-18"; reading, reviewed 2026-11-21 by a second reader): under a
      // `dive_to_prone` top `FUN_005b4340(actor, 3)` refuses (D:L469334-469335), so `FUN_005a82e0` pushes no clip and the
      // kit's timer is zeroed all the same (`FUN_005c0fd0` D:L476561): the after-shot of a shot made before a dive at speed
      // (`FUN_00584b00`, speed squared 900 or more) leaves no still clip on the body to wait a stance under.
      if (e.type === 'afterShot' && walk.traversal()?.inDive?.() === true) { stillReload.end(); return; }
      const src = play.motionSource(), s = walk.snapshot();
      stillReload.start(src?.clips ?? null, src?.table ?? null, walk.posture(), s ? [s.vx, s.vy, s.vz] : [0, 0, 0],
        e.family ?? play.weaponStats().item, e.seconds, walk.ticks());
    }),
    fire.subscribe((e) => { play.weaponEvent(e); sound?.fireEvent(e); d.net()?.fireEvent(e); }),   // the pose and the sound, per round and reload
    // A reload started still crouched, or prone, holds the mover to its clip's NoInterrupt (`FUN_005a82e0`; `reloadHold`),
    // on the reload's own clock (`seconds`: the record's ReloadTime still, else the clip's playback; research 150 F2).
    // B-18 (research 150 s5): the rifle's and the pistol's families only (`reloadHolds`) -- the shotgun reload (the bolt's
    // after-shot), the pump and `Rifle m203 reload` hold no mover; the stance waits on their still clip's life instead.
    fire.subscribe((e) => { if (e.type === 'reloadStart') walk.reloadStarted?.(); }),   // HS-064 part 2: it pops `Prone cover`
    fire.subscribe((e) => { if (e.type === 'reloadStart' || e.type === 'afterShot') walk.holdReload(reloadHoldPeriod(e.family, e.seconds), e.family); }),
    // PAR-19 D04 (research 251 s4.2): a reaction that pops the still reload's clip ends it, the magazine kept
    // (`reloadEndOfBody` maps a knock, a death or a flinch; the hold's `replaced` end -- off the floor -- ends none).
    walk.onActionEnd((e) => { const r = reloadEndOfBody(e); if (r) fire.cancelReload(r); }),
    // PAR-28 (research 251 s12): the stack's pops end the reload's clip and its lock on the command the room's
    // `endStillReload` ends its own -- a knock any clip under way (the second channel too), a climb's or a ladder's start
    // and a landing's clip a still clip on the stack (`reloadPopped`); the kit's timer is left.
    walk.onStackPop((pop, count) => { reloadPopped(pop, fire, stillReload, count); }),
    // M4 (research 94 §C4): a round mode's round leaves -- flown on the page where the throwables are mounted
    // (`FirearmHands.launched`) -- and is sent to the match as a throw of that round (the room flies it, deals the blast).
    // P4 (TB-10, WK-1): with its launch's journal id (`shot`, page-local), so the room's `stale` gives it back on the
    // firearm (`./matchThrow` `staleThrow` -> `Fire.refundRound`, by the round's class).
    fire.subscribe((e) => {
      if (e.type !== 'launch') return;
      const round = kitRounds.round(e.round.id);
      if (!round) return;
      hands?.launched(round.record, e.from, e.velocity);
      d.net()?.throwEvent(round.record.name, e.from, e.velocity, undefined, undefined, undefined, e.shot);
    }),
    // EFFECTS: the muzzle animation and the impact, per round; the `_zoom` variant in the scope (the view from the head).
    fire.subscribe((e) => {
      if (e.type !== 'round') return;
      effects.onRound(e, weaponFrame(), walk.view() === 'scope');
      // Research 442: RecoilPct on the body (FUN_005c3360 -> FUN_0057d510), only in a view of 0-3 at the round (R4P-256,
      // RECOIL_BEND_VIEW_GATE_READING: D:L477752-477753). The gun's `round` above already dropped a later scoped round to 1
      // (FUN_005c5340 D:L479399-479406), so only a scoped pull's first round -- and every binoculars round -- adds none.
      if (recoilAdds(zoom.state())) play.recoilShot(kitRecord(kitItem)?.recoilPct ?? 0);
      // BUG-L250 (research 83 s5; reading, pending review): FUN_005c5340 D:L479251-479265 -- the local player's round of a
      // slot record whose id is a primary's (FUN_003d1d10) or the pistol's (FUN_003d1ce0) class, not 0x0b, starts the shake
      // FUN_002994e0 with its row at FUN_0058a720(body, 1) (`stanceInUse`, as the round's bloom reads it) when both dps
      // (+0x58, +0x68) are non-zero. r0004's twin adds the body's alive bit (D4:L521320-521335): a dead body fires none here.
      const shake = roundShake(slotRecord(), walk.stanceInUse());
      if (shake) fly.shakeScreen(shake);
      // ACCURACY: every surface the round went through is struck too (FUN_003c8920 per hit), its impact without a muzzle.
      // The tracer left with the round itself; a through-hit does not launch another.
      for (const t of e.through ?? []) effects.onRound({ ...e, to: t.point, normal: t.normal, material: t.material, hit: true, through: undefined, tracer: undefined, tracerKind: undefined }, null, false);
    }),
  ];
  /** W2.4 (`./reticle`): the game's rifle reticle, a HUD pass over the world, in walk mode only; the range finder. */
  const reticle = new Reticle({ nameGlyphs });
  // CROSSHAIR-COLOUR (`./crosshairColour`, a browser adaptation, proposed for the owner's ruling): this browser's resting
  // colour for the arms -- Original hands none, the game's own; a named colour or the player's own hex code its tint --
  // read where the reticle is made, so every surface that mounts a firearm draws it (the front end's match, the test
  // room, the Forge's Play), and followed live. The game's own colours on a target, a blocked muzzle, a climb and an
  // empty weapon are drawn as before (`Reticle.setRestTint`).
  reticle.setRestTint(readCrosshairTint());
  const offCrosshairColour = observeCrosshairColour((tint) => reticle.setRestTint(tint));
  const rangeFinder = new RangeFinder();
  // AIM-TRACE-FILTER: the range is the eye query's kept hit (`fire.eyeStops`) within its reach (`fire.eyeReach`), from the
  // actor's position (`FUN_00216770` D:L70446-70461; `./hud` `RangeFinder`). Both reads pass the same: the finder's 0.2 s
  // cache serves either.
  const rangeQuery = () => ({ stops: fire.eyeStops(), actor: walk.feet(), reach: fire.eyeReach() });
  /** The weapon id whose scope bitmaps the reticle holds (`scopeBitmaps`), -1 for none yet. */
  let scopeBitmapsOf = -1;
  /** NU-3a C3: what was in the hand at the last HUD frame (the item's id, else the firearm's) and the set it asked, or null. */
  let handLast: { hand: number; set: number } | null = null;
  /** The look a frame ago, degrees (the turn and pitch rates the bloom reads), or null to start again. */
  let lastLook: { yaw: number; pitch: number } | null = null;
  let lastFov = -1;
  /**
   * PV-7b (`SubjectView`; the player's view, a browser adaptation with no original -- research 402 sections 1-2): the
   * watched player while, and only while, the view is drawn, and his lens (`./povLens`): one for the subject in hand,
   * `reset()` at a change of his id or of his command clock's epoch, kept across a frame not drawn (its ticks capped as
   * the rig's are, so a return after more than `POV_MAX_TICKS_ADAPTATION` commands settles at once). While `subject` is
   * set each reader below asks the lens in place of the page's own `Zoom`, at the same line, through the same writer.
   */
  let subject: SubjectView | null = null;
  let subjectLens: PovLens | null = null;
  let subjectKey: { id: number; epoch: number } | null = null;
  /** The newest whole command the lens has run, or null: none since a reset (the next sample is placed at once). */
  let subjectN: number | null = null;
  /** A subject handed since the last `gunFrame`: a frame the page handed none (no net's frame ran) is a null one. */
  let subjectHanded = false;
  /** The view's first reticle frame: the pip, the watcher's own, faded out whole there (`subjectReticle`). */
  let subjectPipFresh = false;
  /** From the newest body run: the item in the subject's hand for the set (`handReticleType`, as `aimReticle`'s), and his firearm's id. */
  let subjectHand: { item: number | null; record: number } = { item: null, record: -1 };
  /**
   * The subject's rounds heard, each stamped with the newest command the client then held: bloomed once the lens runs it.
   * LATER 1709: with the room's cone byte when the round's `shot` carried one (`PovLens.shot`'s `cone`).
   */
  let subjectShots: { at: number; cone?: number }[] = [];
  /**
   * The subject's kit as this page resolves another player's (the room's named kit, else his side's type's), cached by its
   * ids; `named`: the room named it (else the side's is a guess -- /testroom's remote stand-in names none).
   */
  let subjectKit: { ids: string; table: KitTable | null; recs: readonly [WeaponRecord, WeaponRecord]; loadout: readonly number[]; named: boolean } | null = null;
  const subjectKitOf = (id: number): NonNullable<typeof subjectKit> => {
    const map = d.map(), table = map?.arsenal?.table ?? loadouts.tables();
    // `./matchCore` `setRemoteMap`'s rule: the kit the room named (protocol 7), else the side's type's (protocol 9);
    // `./netPage`'s `sideOf ?? 'seal'` for a seat with no side known.
    const given = wireKit(remote.playerKit?.(id) ?? null);           // R4P-103: six records after a launcher pickup
    const kit = given ?? sideLoadoutOf(map, remote.teamOf?.(id) ?? 'seal', remote.playerType?.(id) ?? 0);
    const ids = `${given ? 'named' : 'side'}:${kit.join(',')}`;
    if (!subjectKit || subjectKit.ids !== ids || subjectKit.table !== table) {
      subjectKit = { ids, table, recs: kitRecords(table, kit), loadout: kit, named: given !== null };
    }
    return subjectKit;
  };
  /**
   * The subject's body after command `k` as the lens takes it (`PovLensInput`'s doc, each field). The record for the zoom
   * and the cone (review F1): the firearm the wire names in his hand (`BodyState.weapon`, a firearm class's id) through
   * the page's own table, as the page resolves any item id (`./matchNet` `recordOf`); with an item up or an id the table
   * does not know, the selected slot's (`BodyState.slot`) through his kit -- and where that kit is the side's guess (the
   * room named none), no scope is drawn from it: a scope state reads as first person (1), so a wrong scope's FOV, range
   * and bitmaps are never shown. A turret's id is not on the wire nor in this firearm's deps: the firearm's (the PV-7b
   * report). The hand's id (WM-DATA-17): `BodyState.hand` when non-zero -- the grenade, charge or gear in the hand, which
   * `weapon` (the kit's item) does not name, carried since protocol 17 (`HAND_SINCE_PROTOCOL`; HAND_WIRE_ADAPTATION) --
   * else `weapon` as before; a protocol 16 replay carries 0 and shows the firearm as it did. An item up when the hand's id
   * is a throwable, a charge or the gear (`itemClass` 'grenade', 'explosive', 'gear': the owner's `FirearmHands.itemUp`;
   * its set `handReticleType`'s, none for the C4 and the satchel, no scope), a raised LAW or RPG-7 the hand's `ITEM.LAW`
   * for the set, as `aimReticle` asks it; the fire mode not on the wire (1). The throw meter stays 0: the wind-up is not
   * on the wire (PV-7b's known limit, `subjectReticle`).
   */
  const subjectInput = (b: BodyState, s: SubjectView, k: number): PovLensInput => {
    const kit = subjectKitOf(s.id), cls = itemClass(b.weapon);
    const wired = SUBJECT_FIREARM_CLASSES.has(cls) ? kit.table?.records.get(b.weapon) ?? null : null;
    const record = wired ?? kit.recs[b.slot === 1 ? 1 : 0];
    const view = wired === null && !kit.named && (b.view ?? 0) >= 5 ? 1 : b.view ?? 0;
    const inHand = b.hand ? b.hand : b.weapon, handCls = inHand === b.weapon ? cls : itemClass(inHand);
    const itemUp = handCls === 'grenade' || handCls === 'explosive' || handCls === 'gear';
    subjectHand = { item: itemUp ? inHand : handCls === 'rocketLauncher' ? ITEM.LAW : null, record: record.id };
    return {
      view, record, coneRecord: record, spawns: s.spawns(k), mapNight: !!d.map()?.night?.mission,
      alive: (b.flags & BodyFlag.Alive) !== 0, yaw: b.yaw, pitch: b.pitch, velocity: [b.vx, b.vy, b.vz],
      airborne: (b.flags & BodyFlag.Airborne) !== 0, posture: STANCE_CODES[b.stance] ?? 'stand',
      trigger: (b.flags & BodyFlag.Trigger) !== 0, thermal: thermalLensFitted(kit.loadout, inHand), itemUp,
    };
  };
  /**
   * The lens run to the subject's command time: once for each whole command crossed since the last, oldest first; at a new
   * subject or epoch, a step back, a gap or past `POV_MAX_TICKS_ADAPTATION`, `reset()` and the newest alone (the lens
   * places it at once). Then his rounds whose command it has run. True when the lens was placed afresh this frame.
   */
  const tickSubject = (s: SubjectView): boolean => {
    const n = Math.floor(s.cmd);
    if (!Number.isFinite(n)) return false;
    let fresh = false;
    if (!subjectLens || !subjectKey || subjectKey.id !== s.id || subjectKey.epoch !== s.epoch) {
      if (subjectLens) subjectLens.reset(); else subjectLens = new PovLens();
      subjectKey = { id: s.id, epoch: s.epoch };
      subjectN = null;
      subjectShots = [];
      fresh = true;
    }
    const lens = subjectLens;
    const run = (k: number): boolean => {
      const b = s.at(k);
      if (!b) return false;
      lens.tick(subjectInput(b, s, k));
      subjectN = k;
      return true;
    };
    const newest = (): void => { lens.reset(); fresh = true; subjectN = null; run(n); };
    if (subjectN === null) run(n);
    else if (n < subjectN || n - subjectN > POV_MAX_TICKS_ADAPTATION) newest();
    else for (let k = subjectN + 1; k <= n; k++) if (!run(k)) { newest(); break; }
    const ran: number | null = subjectN;
    if (ran !== null && subjectShots.some((r) => r.at <= ran)) {
      for (const r of subjectShots) if (r.at <= ran) lens.shot(r.cone);
      subjectShots = subjectShots.filter((r) => r.at > ran);
    }
    return fresh;
  };
  /** The view let go: the readers are the page's own again; the FOV written again (PV-5b's `setPose` put it at rest). */
  const leaveSubject = (): void => { subject = null; subjectShots = []; lastFov = -1; };
  /**
   * The view's one writer -- of the FOV, the look's divisor, the kit's offset, the "ZOOM" readout, the goggles' flag on
   * the reticle and the lit colours' lens -- fed the page's own `Zoom`, or the subject's lens while one is set (PV-7b).
   * `voiced`: the goggles' sound is the subject's own switch (none at the view's entry, a change of subject or a reset).
   * `quiet`: the view let go this call -- the lens steps back to the page's own with the fog, but no goggles' sound: the
   * change is nobody's switch (a page that has just respawned is walking again when PV-5b's undraw runs, at its spawn).
   */
  const viewFrame = (walking: boolean, voiced: boolean, quiet = false): void => {
    const lens = subject ? subjectLens : null;
    const fov = lens ? lens.fov(baseFov) : zoom.fov(baseFov);
    if (Math.abs(fov - lastFov) > 1e-6) { fly.setFov(fov); lastFov = fov; }
    // The look's divisor (FUN_005966a0, `FUN_005be660`): the LOOK workstream's law takes the magnification and mode 4.
    const state = lens ? lens.lens().state : zoom.state();
    fly.setZoom(1 / (lens ? lens.lookScale() : zoom.lookScale()) / (state === 4 ? 5 : 1), state === 4);
    // Research 381: the scope's sway moves the view (FUN_005b9030 D:L471951-471957; FUN_005bd100
    // D:L474218-474223; PlayerUpd D:L453669-453676) -- the world under the scope's fixed cross, which so stays on
    // the round; 0 below state 4. PV-7b: walking only (`FlyCamera.setKitOffset`), and never the watcher's while a subject
    // is set -- the subject's sway is PV-5b's `setSubjectOffset`, placed from the rig's pose.
    if (!lens) fly.setKitOffset(...accuracy.viewOffset(zoom.state()));
    // FUN_001f6ce0: the readout is the state's own value (9.0 in the binoculars, ZoomMode[state - 4] in a scope), and
    // the RANGE line sits where the view's ChangeReticule type puts it (the binoculars' (515, 40)).
    hud.setZoom(lens ? lens.hudZoom() : zoom.hudZoom(), lens ? lens.binoculars() : zoom.binoculars());
    // The lit colours' one lens (`./sights` `viewLens`, `lensStep`): the night vision's goggles in view state 3, or a
    // scoped view's lens (FUN_001f0750 L53084-53160, research 94 section C7): `to_thermal_lens_fx` while the kit holds
    // item 195 and a sniper is at the hand slot (R4P-110, r0004 0x547e50: `thermalLensFitted`), else the scope's own -- one owner, one write a change; none with an item up. PV-7b: the subject's from
    // his state, kit and hand (`PovLens.lens`).
    reticle.setNight(lens ? lens.reticle().night : zoom.view() === 'nightvision');
    const want = lens ? lens.lens().lens : viewLens(zoom.state(), thermalLens(), !!d.map()?.night?.mission, walking && !hands?.itemUp());
    // MP62-LENS-FOG's carry (research 456 s5; reading, pending review): a view-state change starts that state's lens animation
    // (`./sights` `lensAnimationOf`; the zoom tick FUN_001f0750 D:L52941-53172), of which the port runs the stops and calls
    // (`Effects.lensAnimation`): on mp62 the goggles' and the thermal's stop the fog script, the others call it again; and
    // the camera's fog colour (r0004 parity A11): the goggles' (0, 0.02, 0) and the thermal's (0, 0, 0.01), the goggles' seen in one forced capture.
    // When: LENS_ANIM_TRIGGER_PLACEHOLDER; a watched player's view, SUBJECT_LENS_ANIM_ADAPTATION (`lensAnimStart`).
    const lensFrom: LensAnimFrom = lens && subject ? subject.id : 'own';
    let lensAnimated = false;
    if (!lensAnim || lensFrom !== lensAnim.from || state !== lensAnim.state) {
      const name = lensAnimationOf(state, lens ? want === THERMAL_LENS : thermalLens(), lens ? want === 'to_starlight_scope_lens_fx' : !!d.map()?.night?.mission);
      if (lensAnimStart(lensAnim, lensFrom, state, name)) {
        d.refreshFog(null);            // the zoom tick's own write first: `FUN_002d2060(0, 0)`, the base (D4:L57905, D4:L181894-181909)
        effects.lensAnimation(name);   // then the animation's 69 and 28 (`Effects.setCameraFog`)
        lensAnimated = true;
      }
      lensAnim = { from: lensFrom, state, name };
    }
    const step = lensStep(lensOn, want);
    if (step) {
      lensOn = step.apply;
      if (step.apply === 'goggles') setNightVision(nightLens);   // the lit colours through VU1 command 0x5c (`./nightVision`)
      else setLensRows(step.apply ? lensRows.get(step.apply)?.rows ?? null : null);
      if (step.goggles) {
        // Without a place: vtable+0xc (decomp 410944). PV-7b: a subject's only on his own switch while drawn (`voiced`).
        if (!quiet && (lens ? voiced : walking)) sound?.goggles(step.apply === 'goggles');
      }
    }
    // The rooms' fog-off grey takes the goggles' tint again: a fog write above dropped it (`CameraFog.setTint`; an adaptation).
    if (lensAnimated || step?.goggles) d.fogTint?.(lensOn === 'goggles' ? nightLens : null);
  };
  /**
   * PV-7b: the reticle pass for the subject (`aimReticle` while one is set) -- the existing setters fed the subject's:
   * the aim point the rig's `pose.target` through the owner's `aimPoint(fly.camera, ...)` (the frame's centre in a head
   * view), less the screen's shift (the subject's sway, PV-5b's offset) as the owner's is; the size and knock, mode, set,
   * tube and scope bitmaps from his lens. The watcher's own knowledge is hidden: no pip (faded out whole on the view's
   * first frame), no target name or bar, the rest colour, no throw power (the meter's 0: his wind-up is not on the wire).
   */
  const subjectReticle = (dt: number): void => {
    const s = subject, lens = subjectLens;
    if (!s || !lens) return;
    fly.camera.updateMatrixWorld();
    const [nx, ny] = aimPoint(fly.camera, s.pose.target);
    const [sx, sy] = fly.screenShift();
    // AIM-AT-REST (the re-review's R3): the one rule the owner's reticle takes (`hudAim`), so
    // RETICLE_DISPLACED_CAMERA_AIM_ADAPTATION binds the spectated view too; centred false until the subject's drawn camera
    // has a signal of its own (the owner's is `walk.aimCentred`): the projected aim, as before, under the default.
    reticle.setAimPoint(...hudAim(false, [nx - sx, ny - sy]));
    const r = lens.reticle(), state = lens.lens().state;
    if (r.size !== null) reticle.setSize(r.size, r.offset);   // scoped or dead: no bloom, the drawn size kept
    reticle.setMode(r.mode);
    const set = subjectHand.item === null ? r.set : handReticleType(subjectHand.item, subjectHand.record, state, 1, 1);
    reticle.setSet(set);
    reticle.setTube(set === 0 && state === 2);
    reticle.setMeter(0);
    if (subjectHand.record !== scopeBitmapsOf) { scopeBitmapsOf = subjectHand.record; reticle.setScopeBitmaps(scopeBitmaps(subjectHand.record)); }
    reticle.setColour('rest');
    reticle.setTarget(null, null);
    reticle.setPip(null, state > 4, subjectPipFresh ? (PIP_FULL / PIP_FADE) * GAME_FRAME_DT : dt);   // fresh: the 4 game frames' fade at once (LATER 1027)
    subjectPipFresh = false;
  };
  /**
   * The SELECTED slot's record as the reticle's colour pass reads it (`FUN_005c3780` D:L477826-477834 in `FUN_00215c10`
   * D:L70222-70258: `FUN_005c6600` on `+0x824`, the round's slot for a carrier in a round mode), for its arming grey
   * (`armingGreyOf`, R94.16 as corrected by ARMING-GREY, issue #300):
   * - mounted, the turret's (TURRET-RETICLE, the review's F1; research 215 s8.2) -- class 0xcd (PKM, LMG) or 0xe6 (MGL),
   *   whatever round mode the held rifle keeps and whatever the turret's record, known to the page or not (the narrow
   *   re-read: gated on the mount, not on a known turret id): null, none of the two classes;
   * - a raised LAW or RPG-7 rides its round mode (spawned on its first round and cycled back to one while the kit holds
   *   it, `FUN_005c4600` D:L478580-478600), so `FUN_005c6600` (D:L479628-479660) moves the slot to its rocket's -- LAW HEAT
   *   185, RPG 186, class 0xb9 -- the page's kit table's record of it (`rocketRoundOf`);
   * - an item up (a throwable, a charge, the Detonator): the item's own, never class 0x91 or 0xb9: null;
   * - else the firearm's round mode (`Fire.roundMode`, M4) -- an M203, F2000 or GL round, class 0xab, which the gate
   *   refuses -- or none.
   */
  const armingRecord = (): { id: number; armingDistance?: number } | null => {
    if (hands?.mounted()) return null;
    if (hands?.launcherUp()) {
      const launcher = hands.launcher?.() ?? null;
      const round = launcher === null ? null : rocketRoundOf(launcher);
      const r = round === null ? null : kitRounds.round(round);
      return r && round !== null ? { id: round, armingDistance: r.record.armingDistance } : null;
    }
    if (hands?.itemUp()) return null;
    return fire.roundMode();
  };
  /** The selected record's `ArmingDistance`, units, for the grey (`armingGreyOf`), null for none. */
  const roundArming = (): number | null => armingGreyOf(armingRecord());
  const feetXZ = (): [number, number] | null => { const f = walk.feet(); return f ? [f[0], f[2]] : null; };
  /**
   * NU-3b C4 (research 321 section 4.1): the actor under the reticle (`FUN_005aa690`) -- the nearest living body the eye's
   * pick ray meets before a blocking surface (`FUN_005aa6e0`: `crosshairPick` over the room's capsules, `aimBodies`, and
   * the hull's surfaces, out to the shot's own eye ray's reach, `Fire.eyeReach`: AD-1's F1; was: "out to
   * `ORDER_PICK_REACH_READING`") -- its side by the room's seats against the page's (`teamOf`,
   * the client's team; none: `unseated`), how far across the ground from the page's feet, its name (`NetPage.nameOf`) and
   * its clan tag (its score row's `clan`, as the spectator HUD's), and its health as the room sent its part bytes to the
   * page (NU-3c, research 321 section 4.2.1: `NetClient.healthOf`; null for none sent -- a seat never sent; was: unknown,
   * NU-3b's placeholder).
   */
  /**
   * NU-3b C5 (research 321 section 4.1): nothing left to fire in the hand's item's mode (`FUN_005bdb00` -> `FUN_005bda70`,
   * no magazine of the slot holding rounds): an item, the launcher or a turret by its count (`FirearmHands.magazine`), a
   * round mode by its ring, else every round of the firearm in the hand (`Fire.magazineTotal`).
   */
  const handEmpty = (): boolean => {
    const m = hands?.magazine() ?? null;
    if (m) return m.rounds <= 0 && m.spare <= 0;
    const ring = fireMode > 3 && kitItem === 'rifle' ? kitRounds.ring(fireMode) : null;
    return (ring ? ring.total() : fire.magazineTotal()) <= 0;
  };
  /** The pick (`FUN_005aa690`): the body under the reticle and its feet, or null. */
  const aimPick = (): { id: number; at: [number, number, number] } | null => {
    const a = walk.fireAim(), own = walk.feet();
    if (!a || !own || !remote.aimBodies) return null;
    const d0 = a.far[0] - a.eye[0], d1 = a.far[1] - a.eye[1], d2 = a.far[2] - a.eye[2], l = Math.hypot(d0, d1, d2);
    if (!(l > 0)) return null;
    const dir: [number, number, number] = [d0 / l, d1 / l, d2 / l];
    const reach = fire.eyeReach();                                  // AD-1 F1: FUN_005aa6e0's own reach, as the shot's eye ray
    const far: [number, number, number] = [a.eye[0] + dir[0] * reach, a.eye[1] + dir[1] * reach, a.eye[2] + dir[2] * reach];
    const grid = walk.grid();
    const surfaces = grid ? pickSurfaces(grid, a.eye, far, d.map()?.grenade?.defaultMaterial ?? '') : [];
    const id = crosshairPick(remote.aimBodies([a.eye[0], a.eye[1], a.eye[2]], dir, reach), surfaces).picked;
    const at = id === null ? null : remote.feet?.(id) ?? null;
    return id === null || !at ? null : { id, at };
  };
  /**
   * AD-3 (research 321 sections 4.1 and 7.5): the target as `reticleTargetState` reads it -- the perception's mark of it
   * (`Perception.identified`, the record's bit 0x200) and, for a body the room names a hostage (`NetPage.hostages`, HX-1's
   * list), the special kind and its record's name (`display`, the same as its `name` on every MP map; the room's list
   * carries the `name`). An escort VIP is in that list on game type 3: `ExtractionAuthority` admits ESCORT as well as
   * EXTRACTION (research 175 §2.1, research 334).
   */
  const aimTarget = (pick: { id: number; at: [number, number, number] } | null): ReticleTarget | null => {
    const own = walk.feet();
    if (!pick || !own) return null;
    const { id, at } = pick;
    const net = d.net(), team = remote.teamOf?.(id) ?? null, mine = net?.client.role === 'player' ? net.client.team : null;
    const hostage = net?.hostages?.().get(id) ?? null;
    return {
      side: team === null || mine === null ? 'unseated' : team === mine ? 'teammate' : 'other',
      ground: Math.hypot(at[0] - own[0], at[2] - own[2]),
      name: hostage && 'name' in hostage && typeof hostage.name === 'string' ? hostage.name : net?.displayNameOf?.(id) ?? net?.nameOf(id) ?? '', tag: net?.rows.find((r) => r.id === id)?.clan ?? null,
      // HOSTAGE-VIP-HEALTH-BAR (LATER 1622): an escortee's bytes read over its own maxima (FUN_005a5790, FUN_005a56d0).
      health: (hostage ? net?.client.healthOf(id, HOSTAGE_PART_MAX) : net?.client.healthOf(id)) ?? null,
      identified: perception.identified(id), ...(hostage ? { kind: 'hostage' as const } : {}),
    };
  };
  /**
   * AD-3 (research 321 sections 4.1 and 7.5; `./reticle` `PERCEPTION`): the body's perception records, stepped once a HUD
   * frame for every body the page knows -- the room's seats but its own, its hostages and the body under the reticle --
   * as the human's controller steps its records (`FUN_005ca9f0`, `FUN_005c9b30`): the look (`perceptionLook`) from the
   * camera's eye and forward at the view's magnification (its target), the reach under the map's MID; the speed across the ground from
   * the body's drawn feet a frame apart; the sight (`PERCEPTION_SIGHT_READING`) from the page's own posed `head` node
   * (`Play.nodeWorld`, slot +0x34 `FUN_005a31c0`) to the target's posed `neck` node (`RemotePlayers.neckAt`, slot +0x38
   * `FUN_005a3160`), the cone tested at that same neck (`FUN_005cc120` D:L483236-483237), asked only of a body the passes take;
   * one query a body a frame (`PERCEPTION_QUERY_PLACEHOLDER`). No time passed, no pass. The records are emptied at the
   * page's own spawn (`spawnKit`: the observer's rebuild, `PERCEPTION_RECORD_LIFE_READING`) and kept across another
   * body's death and respawn; a seat gone from the room loses its record (`Perception.keepOnly`, the page's bookkeeping).
   * (Was, the F2 fold: kept for the mount.)
   */
  const perception = new Perception();
  const lastFeet = new Map<number, [number, number, number]>();
  const camEye = new Vector3(), camForward = new Vector3();
  const perceive = (dt: number, picked: number | null): void => {
    // SIGHT-POINTS (LATER 793): the sight's start is the page's own body's posed head node (`FUN_005a31c0`
    // D:L460165-460171, body+0x308); a page whose body is not built has none, and so no body to run the passes.
    // The aim stays the gate it was (off the walk none: no pass); it is no longer the sight's start.
    const net = d.net(), own = walk.feet(), head = net && own && walk.fireAim() ? d.play.nodeWorld('head') : null;
    if (!net || !own || !head) { enemiesIdentified = 0; return; }   // ER-1: no room or no body, no count
    if (!(dt > 0)) return;                                          // no time passed: no pass, the count as it was
    const living = new Map<number, boolean>();
    for (const r of net.rows) if (r.id !== net.client.id) living.set(r.id, r.alive !== false);
    for (const [id, h] of net.hostages?.() ?? []) living.set(id, h.alive !== false);
    if (picked !== null) living.set(picked, true);
    // The page's own bookkeeping (no original read): a body no longer in the room keeps no record (`keepOnly`).
    const known = new Set(living.keys());
    perception.keepOnly(known);
    for (const id of [...lastFeet.keys()]) if (!known.has(id)) lastFeet.delete(id);
    // The game's camera, not the drawn one the near clearance moves (#479's re-review F1: `WalkMode.gameCamera`).
    const game = walk.gameCamera();
    if (game) {
      camEye.set(game.eye[0], game.eye[1], game.eye[2]);
      camForward.set(game.target[0] - game.eye[0], game.target[1] - game.eye[1], game.target[2] - game.eye[2]).normalize();
    } else {
      camEye.setFromMatrixPosition(fly.camera.matrixWorld);
      fly.camera.getWorldDirection(camForward);
    }
    const grid = walk.grid(), material = d.map()?.grenade?.defaultMaterial ?? '', mid = d.map()?.camera?.mid ?? null;
    // AD-3's review F1: the body's +0x204 (FUN_005c9520 D:L481801-481806) is the view state's magnification at once
    // (`Zoom.target`), not the one on screen easing toward it (was: `zoom.magnification()`).
    const magnification = perceptionMagnification(zoom.state(), zoom.target());
    // ENEMY-RAISE ER-1b (research 321 s7.7): the passes in the original's order -- the enqueue pass's rejections and the
    // inactive clears first, then the count from the marks as they then stand, then the completed queries (below).
    const queries: [number, PerceptionLook][] = [];
    for (const [id, alive] of living) {
      // SIGHT-POINTS (LATER 793; research 321 s4.1.1 point 8, s7.5; reading, pending review): the target's point is its
      // posed neck node -- slot +0x38 `FUN_005a3160` (D:L460155-460161, body+0x30c, named at `FUN_00553ea0`
      // D:L419620-419623) -- both the cone's test point and the sight's end (`FUN_005cc120` D:L483236-483237, D:L483282).
      // A body the page does not draw has no node to read: not active, as a body gone. Was: the feet + `EYE_HEIGHT`.
      const feet = remote.feet?.(id) ?? null, target = feet && alive ? remote.neckAt?.(id) ?? null : null;
      if (!feet || !alive || !target) { perception.step(id, 'inactive', dt); lastFeet.delete(id); continue; }
      const prev = lastFeet.get(id);
      lastFeet.set(id, feet);
      let look: PerceptionLook = perceptionLook({
        alive, distance: Math.hypot(feet[0] - own[0], feet[1] - own[1], feet[2] - own[2]),
        apex: [camEye.x, camEye.y, camEye.z], forward: [camForward.x, camForward.y, camForward.z], target, magnification, mid,
        speedSquared: prev ? ((feet[0] - prev[0]) ** 2 + (feet[2] - prev[2]) ** 2) / (dt * dt) : 0, seen: true,
      });
      // The sight: the observer's head to the target's neck (`FUN_0060bc40` D:L516713-516729 submits the job's two points),
      // its visibility over 0 by `PERCEPTION_SIGHT_READING`'s surfaces.
      if (look === 'seen' && grid) {
        const distance = Math.hypot(target[0] - head[0], target[1] - head[1], target[2] - head[2]);
        if (crosshairPick([{ id, distance }], pickSurfaces(grid, head, target, material)).picked !== id) look = 'unseen';
      }
      if (look === 'seen' || look === 'unseen') queries.push([id, look]);
      else perception.step(id, look, dt);
    }
    // ENEMY-RAISE ER-1: the controller's count (`FUN_005c9b30` D:L482090-482132; `./reticle` `enemyCount`): marked, active
    // (the room's alive flag) and sharing no team bit with the page's seat -- a seat by its side, an escortee by the round's
    // type (ESCORT's VIP, else a hostage; `ENEMY_COUNT_FILTER_READING`). The page's frame order (the HUD frame after the
    // body's, so the raise reads the last frame's count) is within SCOPE.md U3's one frame.
    // ER-1b (research 321 s7.7; the order proven for the measured conditions, its mechanism a reading, pending review): the
    // count is taken BEFORE this frame's completed queries are stepped. The dispatcher zeroes `ctrl+0xc0` (D:L482090) and,
    // per record, adds one for a mark bit 0x200 already set (D:L482130-482132) before it takes that record's completed
    // query, re-decides `+0x18 >= 1` and sets or clears the mark through slot +0xac (D:L482204-482220) -- so a threshold
    // mark or clear is counted one pass later. A rejection clears the mark earlier in the frame, in the enqueue pass
    // (`FUN_00594cf0` D:L453085-453086 -> `FUN_005ca9f0` D:L482555-482566, its query dropped), and a target no longer
    // active is not counted and is cleared (D:L482115-482129, D:L482176): both stepped above, so they drop mark and count
    // on the same frame. The PINE rows of r0004 (9 ungapped threshold crossings, the count a row after the mark; every
    // rejection on the same row) measure it. Was: the count after the whole step, a frame early after a threshold mark or
    // clear.
    const mine = net.client.role === 'player' ? net.client.team : null;
    const hostages = net.hostages?.() ?? null, gameType = net.gameType?.() ?? null;
    enemiesIdentified = mine === null ? 0 : enemyCount(perception, seatWord(mine), (id) => {
      if (hostages?.has(id)) return escorteeWord(gameType);
      const team = remote.teamOf?.(id) ?? null;
      return team === null ? null : seatWord(team);
    }, (id) => living.get(id) ?? false);
    for (const [id, look] of queries) perception.step(id, look, dt);
  };

  return {
    fire, kit, zoom, accuracy, reticle, effects, rangeFinder, trigger, stepZoom, setZoom, switchFireMode, showFireMode, hangKit, spawnKit,
    // R4P-234b (`./zoom` ROUND_END_CAMERA_FOV_READING): the view at 1.0 from the round's end, the state kept; `viewFrame`
    // writes the FOV from the zoom on screen each frame, so the camera draws it from the next frame on.
    roundEndView: () => { zoom.endRoundView(); },
    // The mode in the hand kept with its firearm first (`spawnKit`'s first line): `renew` re-reads it after a claim.
    takeKit: (l, s, r, f, resumed, added) => {
      fireModes[kitItem] = fireMode; takeRoomKit(kitTaker, l, s, r, f, added, isTakenEquipment(resumed) ? undefined : resumed);
      walk.setHeldModels?.(heldWeaponModels(loadouts.tables(), loadouts.loadout()));   // SEGMENT-BODY part 4 (F1): the pickup's kit
      // PICKUP-LINE (`./pickupLine` PICKUP_TEXT_READING): a walk-over's take posts its ammo records' DisplayNames on the small window.
      const table = loadouts.tables();
      const equipment = isTakenEquipment(resumed) ? resumed.equipment : undefined;
      const take = { slot: s, loadout: l, records: loadouts.records(), added, equipment };
      for (const line of pickupLines(take, (item) => ammoNameOf(table, item), (ammo) => ammoDisplayNameOf(table?.arsenal, ammo))) {
        hud.postSmallMessage(line);
      }
      // OT.R59 (condition 4 (a)): the room's firearm in the hand at once, no swap clip -- the Fire record, the HUD's box and
      // the hung model with it; then the room's pouch and launcher (`hands.resumed`).
      if (isTakenEquipment(resumed)) { hands?.equipmentTaken?.(resumed); return; }   // LATER 1129: a take's equipment
      if (resumed?.weapon !== undefined) {
        const to = FIREARM_OF[resumed.weapon];
        if (kit.item() !== to || kit.swapping()) { kit.place(to); if (d.view()) hangKit(); }
      }
      if (resumed) hands?.resumed?.(resumed);                     // OT.R59: the room's pouch and launcher at a resume
    },
    kitFree, shoulderGate, selectFirearm,
    place: (to) => { if (kit.item() !== to || kit.swapping()) kit.place(to); walk.placeFirearm?.(SLOT_OF[to]); },   // LATER 1678
    fireMode: () => fireMode,
    // NU-5 L1: the kit's round slots' counts, for the world drops' launcher test (`./net/pickupRules` `pickupKitOf`).
    heldRounds: () => kitRounds.held(),
    fireModeName: () => FIRE_MODE_NAMES[fireMode] ?? String(fireMode),
    item: () => kitItem,
    records: () => kitRecs,
    record: kitRecord,
    icon: kitIcon,
    heldKit: () => heldKit,
    baseFov: () => baseFov,
    lens: () => lensOn,
    held: () => { gatedHeld = false; fire.release(); },
    holdLevel: (down) => { gatedHeld = down; },
    rearm,
    triggerLane: (before, after) => { if (after.fire !== before.fire) trigger(after.fire); },
    viewLanes: (walking) => {
      // The view from the head in every zoom view past third person (first person, the night vision, the scope).
      const pitchWas = fly.pose().pitch;
      walk.setScoped(walking && zoom.lens());
      // FP-REPITCH review 1 F1: the switch's re-pitch (`./headRepitch`) is no stick turn -- the original's camera helpers
      // write the controller's pitch and the head (`FUN_0029a3f0` D:L142317-142320), not the stick -- so `lastLook` moves
      // with it, as `carryScope`'s turn does, and the exertion's pitch throttle (`gunFrame`'s `lookRates`) never sees it.
      // Which rate the original's bloom reads after the head write (+0x60's writers) is not read: reading, pending review.
      const repitched = fly.pose().pitch - pitchWas;
      if (repitched !== 0 && lastLook) lastLook = { yaw: lastLook.yaw, pitch: lastLook.pitch + repitched };
      walk.setScopedMove(walking && zoom.moveScale() < 1);   // FUN_005966a0: the move stick x 0.2 in the 9x view or a scope
      walk.setBinoculars(walking && zoom.binoculars());      // the others see the binoculars raised (`Button.Binoculars`)
    },
    // The bob: states 1-3 (research 83). PV-7b: off while a subject is set -- the rig owns the eye.
    beforeMove: () => { fly.setBody(subject === null && walk.mode() === 'walk' && eyeBob(zoom.state()), walk.posture() === 'prone'); },
    gunFrame: (dt, walking) => {
      // The view a switch is weighed against: once a walk tick (`Zoom.markTick`, sprint 25).
      if (walk.ticks() !== zoomTicks) { zoomTicks = walk.ticks(); zoom.markTick(); accuracy.markViewTick(); }
      // NU-3a's fold F1: the bloom runs the selected slot's record -- the press's (`started`), a swap the room undid or redid
      // (`./kit` `undo`, `redo`: no `item` when the hand's firearm did not change), a pickup into the slot mid-swap.
      // TURRET-RETICLE: mounted, the turret slot's record (the swap carries the size, research 321 s3.2: lifted to its TargetMin).
      const turret = mountedRecord();
      accuracy.setWeapon(turret ?? slotRecord());
      // BLOOM-SWAP (research 321 section 3.4): the kit's tick runs the selected slot's item (`FUN_005c2670` D:L477280) -- a
      // grenade, a charge or the Detonator up (`handItem`, from its press: `./grenade` `equip`, L2's and the R2 menu's
      // alike) closes the kit's size at its own TargetConstrict to 0 (D:L477282-477288). Not the raised launcher's (its
      // own 2 to 6 range: not built, research 321 section 3.4), nor mounted.
      accuracy.setItem(turret || hands?.launcherUp() ? null : itemReticleOf(loadouts.tables(), hands?.itemUp() ? hands.handItem?.() ?? null : null));
      // LATER 97 (research 84 X10, X11): the mount sets 1, or 2 on a THERMAL turret, from a head view; the release takes
      // 2 to 1 (`syncMount`).
      syncMount();
      cutTurretParts();
      // SWAPFIRE-CONE-ORDER (research 321; reading, pending review): the round's cone is sampled before the reticle's tick
      // -- r0001 FUN_005bd100 from the controller's update (D:L453666) in the pre-tick pass, the kit's tick FUN_005c2670
      // in the later pass (r0004 0x5c3cb0 at 0x59bef0, body slot +0x14 at 0x5572bc; 0x5c9b40 at 0x5c7d54, body slot +0x20
      // at 0x555b90; passes 1.0 and 6.0, 0x1ec5a4 and 0x1ec6cc). This frame's round (`fireFrame`) reads this sample.
      accuracy.sampleCone();
      // One frame of the gun (research 84): the bloom's 60 Hz ticks off the mover and the look's rates (`FUN_005c2670`),
      // the zoom's run and the FOV it sets, the look's scale for the scope. Leaving the walk drops the zoom.
      const snap = walking ? walk.snapshot() : null;
      if (!snap) {
        if (zoom.state() !== 0) { zoom.reset(); accuracy.leaveScope(); }
        lastLook = null;
      } else {
        const pose = fly.pose();
        // A jump of LOOK_JUMP_READING or more in one frame is a placement (the hook, a respawn), not a turn (`lookRates`).
        const { yawRate, pitchRate } = lastLook ? lookRates(shortTurn(lastLook.yaw, pose.yaw), pose.pitch - lastLook.pitch, dt) : { yawRate: 0, pitchRate: 0 };
        lastLook = { yaw: pose.yaw, pitch: pose.pitch };
        // The exertion's throttles (research 84 section 17): the move stick after the scope's x 0.2 (+0x240/+0x244), the
        // turn axis from the turn rate (turn_maxrate x +0x23c, research 83), the raw pitch stick from the pitch rate.
        const wish = fly.groundWish(), slow = zoom.moveScale();
        const sticks = {
          forward: wish.forward * slow, right: wish.right * slow,
          turn: turnStickOf(yawRate, mountRates()),
          pitch: pitchStickInView(pitchRate, zoom, mountRates()),   // LATER 351, 476: v.y at the look's own scale, no stick gain in the divisor
        };
        accuracy.update(dt, {
          stance: turret ? TURRET_RETICLE_STANCE_READING : (snap.stanceInUse ?? snap.stance), rawStance: turret ? TURRET_RETICLE_STANCE_READING : walk.stance(),
          ...airBloomFeed(snap, walk.carriedAir()), airborne: snap.airborne,   // AS-34 L78: a running jump's body 0, its carried vector
          yawRate, pitchRate, zoomState: zoom.state(), sticks,
        });
      }
      zoom.update(dt);
      recordKnock();                                             // LATER 237: the knock at this frame's command
      // CTL-2: the START menu's open resets the motors and stops the pulse (FUN_00204a40: FUN_00592ac0 D:L61940, the
      // +0x5e1 bit D:L62000; RUMBLE_MENU_STOP_READING), and so does the tactical map's (FUN_0020a780: D:L64810, D:L64829;
      // set again at its close, FUN_0020a470 D:L64745; r0004 D4:L70326, D4:L70345); the scope's pulse (FUN_005b9280 runs only scoped: state >= 4); the
      // frame's two motor bytes (FUN_005929a0) to the pad (RUMBLE_OUTPUT_ADAPTATION).
      const menuOpen = d.menuOpen?.() ?? false;
      if (menuOpen && !menuWasOpen) rumble.reset();
      menuWasOpen = menuOpen;
      if (snap && !menuOpen && zoom.state() >= 4) pulse.tick(dt, accuracy.state().exertion, zoom.state(), rumble);
      // HS-074 (research 81 s18): the heartbeat, the pulse's gates but the view's -- strictly over the binoculars' 4
      // (`FUN_005b9990`, D:L418395-418405); the own body's alone, never a watched subject's (the block is a local
      // controller's), and stopped by the death (`FUN_00547af0` D:L413074-413079).
      sound?.heartbeat?.(snap && !walk.isDead() && subject === null && !menuOpen && zoom.state() > BINOCULARS ? accuracy.state().exertion : null);
      rumbleOut(rumble.frame(dt), padActuator());
      // PV-7b: a subject not handed since the last frame (no net's frame ran: PV-5b's undraw never came) is let go here.
      const left = subject !== null && !subjectHanded;
      if (left) leaveSubject();
      subjectHanded = false;
      // The zoom's FOV, the look, the readout and the lens (`viewFrame`, the one writer; the subject's while one is set).
      viewFrame(walking, false, left);
    },
    kitFrame: (dt, walking) => {
      raiseDt = dt;                                    // LATER 1147: the raise's held read this frame (`Fire.padHeldRead`)
      // RAISE-1577: a level held through a shut gate reaches the trigger on the first open frame, before the raise ticks
      if (walking && gatedHeld && !d.blocked() && !screens()) trigger(true);
      if (walking) kit.frame(dt); else kit.settle();   // WEAPON: the swap's hand-off and end (`./kit`)
      play.setMounts(kit.state().mounts);
      // LATER 180 (research 215 s8.3): mounted, the turret's slot is in the hand and its raise times are zero (the mount's
      // take-up, D:L412218 -> `FUN_005dfff0`); off it, the firearm's (`FUN_005dffc0`). Before the raise ticks (`play.frame`).
      // LATER 655 (research 321 s3.4; reading, pending review): an item up -- a hand grenade, a charge, the gear -- is a
      // selected slot of none of the firearm categories, so its take-up gives zero times too (`FUN_005c4b10`
      // D:L478849-478853); the grenade's lower then clears the envelope at once (`FUN_005dfe30` D:L494249-494256) and the
      // rifle's first round after the return waits on the raise from 0. A raised launcher keeps the firearm's (LATER 192).
      const mounted = mountedId() !== null;
      if (!mounted) mountedTrigger = false;
      play.setRaiseTimes(mounted || hands?.itemUp() ? ZERO_RAISE_TIMES : RAISE_TIMES);
    },
    suspendTrigger,
    // DEAD: the dead's controller (`FUN_00592560` L451642-451730) takes the respawn press alone -- a held trigger lets go.
    // RAISE-1577 fix forward: the level kept for the respawn (`rearm`), the trigger let go as before
    beforeNet: () => { if (walk.isDead() && fire.triggerHeld()) rearm(); },
    fireFrame: (dt, walking) => {
      // leaving the walk lets a held trigger go; OBF-31: so do the round screens -- RAISE-1577 fix forward: their let-go keeps
      // the level (`rearm`), so R1 held through a round end is pressed afresh after them (RAISEGATE-WRITER-BP-r0004)
      if (screens()) rearm();
      else if (!walking) fire.release();
      // OBF-31b: and a mounted trigger held into them, as its release in `trigger` lets it go (the turret's own latch is
      // let go in `./matchActions` `turretFrame`): the raise's feed and the slot's pull count
      if (screens() && mountedTrigger) { accuracy.trigger(); mountedTrigger = false; }
      // MAP-10b: mounted, the rifle is still (no round, no drain, no reload) and the turret's trigger claims the rounds.
      // A1 (LATER 218): the kit's timer is handed to the turret at the take (`Fire.mountTake`, `./matchActions` `took`), so
      // nothing of the rifle's stands frozen here through the mount -- its reload or after-shot was cut or carried then.
      const mounted = hands?.mounted() ?? false;
      if (mounted && fire.triggerHeld()) fire.release();
      // TRIGGER-SWAP (`triggerOwed`): a press the hands took, still held, is the firearm's once they hand it over -- as a
      // press landing now, with the pull count their item raised in the hold (`Fire.pull`'s `carried`); not out of the
      // walk, under the round screens, behind a screen holding the input, nor for the dead (each lets it go).
      if (!walking || screens() || d.blocked() || walk.isDead()) { triggerOwed = false; owedPulls = 0; }
      if (triggerOwed && !mounted && !fire.triggerHeld()) {
        const carried = hands ? hands.heldPulls?.() ?? null : 0;
        if (carried !== null) { const n = owedPulls + carried; triggerOwed = false; owedPulls = 0; fire.pull(n); }
      }
      if (!mounted) fire.update(dt);                  // W2.5: the reload, the rate, a held trigger's rounds, the tracer's one frame
      else { fire.mountWait(dt); fire.tracerFrame(); } // PAR-54: mounted, the turret's tracer still goes after its frame; LATER 526 R1: the refused take's wait runs
    },
    effectsFrame: (dt, camera, drawFrame = true) => { effects.update(dt, camera, drawFrame); },   // particle draw preparation alone follows the frame cap
    aimReticle: (dt) => {
      // THREAT-MARKS: the HUD's per-frame pass (`FUN_00216de0`, from the HUD update `FUN_00216770` D:L70325, before
      // ChangeReticule and the draw), its breadths and alphas to the reticle's eight quads.
      threat.frame(dt);
      reticle.setThreat(threat.values());
      if (subject) { subjectReticle(dt); return; }      // PV-7b: the pass runs for the subject instead
      const aim = walk.aim();
      if (!aim) return;
      // The reticle on the aim point (FUN_00297410's, 1000 ahead along the look). AIM-AT-REST: where the drawn camera is
      // the game's, the frame's exact centre, no projection -- the original's centre is `320 + kit` offsets
      // (`FUN_00216770` D:L70421-70424); displaced, RETICLE_DISPLACED_CAMERA_AIM_ADAPTATION (`hudAim`).
      fly.camera.updateMatrixWorld();
      const [nx, ny] = aimPoint(fly.camera, aim);
      const [sx, sy] = fly.screenShift();   // the shake and the bob move the world, not the HUD (research 83)
      reticle.setAimPoint(...hudAim(walk.aimCentred(), [nx - sx, ny - sy]));
      // Research 84: the HUD's size (halved in third person) and the knock's climb; the scope's overlay at 5 and up, the
      // binoculars' two-lens mask in 4 (ChangeReticule type 7: whatever is in the hand, no reticle with it).
      const r = accuracy.reticle(zoom.state());
      reticle.setSize(r.size, r.offset);
      const item = hands?.itemUp() ?? false;
      reticle.setMode(zoom.binoculars() ? 'binoculars' : zoom.view() === 'scope' && !item ? 'scope' : 'reticle');
      // The reticle set (FUN_005be300: by its ID, the view and the slot's fire mode -- a launcher round's 3), the hand's
      // item's while one is up (NU-2: a grenade's 4, the throw meter at the throw's power); its scope's bitmaps
      // (`./sights`), on a change only.
      // NU-3a's fold F1: the set is asked of the selected slot (`FUN_005be300(kit, +0x824)` D:L478908 via `FUN_005c67d0`),
      // from a swap's press; was: `fire.weaponRecord().id`, the hand's (`m_item`), which a swap to the rifle moves at its end.
      const held = slotRecord().id;
      // NU-3a C2: a raised LAW or RPG-7 is the hand's item -- the rocket launchers' class 145-150, a carrier
      // (`FUN_003c5d80` via `FUN_003d1e10`): set 3 whichever of the two (the hands say only that one is up).
      // TURRET-RETICLE (issue #283; research 215 s8.2): mounted, the turret slot is up whatever was (`FUN_005463c0`
      // D:L412218): its id is asked -- 205, 207, 230 all set 0 (D:L474926-474939; none a carrier, `FUN_003c5d80`), the
      // record's one zoom mode giving no magnification -- at its own mode; the held item and a raised launcher are not.
      const turretId = mountedId();
      const handItem = turretId !== null ? null : hands?.launcherUp() ? ITEM.LAW : hands?.handItem?.() ?? null;
      // N1 of the re-review of 2a2b732bf: the selected slot's own mode (`+0x6fc[slot] < 5`, D:L474944-474945), as `zoomHold`
      // reads it; was: `fireMode`, the hand's, so an M203 rifle in a round mode drew set 1 from a swap's press to its end.
      const slot = kit.state().swap?.to ?? kitItem;
      const set = turretId !== null
        ? handReticleType(null, turretId, zoom.state(), 1, hands?.fireMode?.() ?? 1)
        : handReticleType(handItem, held, zoom.state(), zoom.target(), slot === kitItem ? fireMode : fireModes[slot]);
      // NU-3a C3 (research 321 section 3.2): the switch (`FUN_005c4b10`) writes the hand's new item and marks a set it
      // changed (D:L478907-478912); this frame takes the mark (`FUN_005be5f0` D:L475036-475047): +0.5 exertion, capped.
      const hand = turretId ?? handItem ?? held;
      if (handLast && hand !== handLast.hand && set !== handLast.set) accuracy.reticleSetChanged();
      handLast = { hand, set };
      reticle.setSet(set);
      // LATER 164 (research 321 s2.5): set 0 laid in view state 2 -- a THERMAL turret's (research 84 X10, Z2) -- shows the
      // scope's tube over the cross (`ChangeReticule` D:L69663-69670). The original lays it at a set change and at every view
      // change while a lens plays (`FUN_001f0750` D:L52912-52920 -> `FUN_005be570(kit, 1)`), and the six maps with a THERMAL
      // turret hold every lens zAnim it plays (research 321 s2.5); so the page asks it each frame.
      reticle.setTube(set === 0 && zoom.state() === 2);
      reticle.setMeter(turretId !== null ? 0 : hands?.throwPower?.() ?? 0);
      const scoped = turretId ?? held;
      if (scoped !== scopeBitmapsOf) { scopeBitmapsOf = scoped; reticle.setScopeBitmaps(scopeBitmaps(scoped)); }
      // Grey while the aimed point is inside the selected record's arming distance -- a rocket launcher's or its rocket's
      // only (ARMING-GREY, `armingGreyOf`; R94.16; the range finder's metres x 10).
      const arming = roundArming();
      const aimed = arming === null ? null : rangeFinder.measure(walk.grid(), walk.fireAim(), performance.now() / 1000, rangeQuery());
      // WEAPON: the accuracy pip (FUN_005aa6e0 / FUN_00215250): where the raised muzzle's ray is blocked short of the aim.
      // PB-2b F2: none mounted -- the rifle rides the back (TURRET_HELD_WEAPON_READING) and the hand is the turret's.
      // SCOPE-PIP (research 321 D5's scope note, NU-3b's review F4; reading, pending review): at every zoom. CheckDIShoot's
      // obstruction branch has no zoom test -- its gates are the raise's weight (D:L464315-464319), GetAP answering
      // (`FUN_005df3e0`, D:L464322-464325), no aim assist that frame, a hit, the item not the binoculars (190)
      // (D:L464334-464336), the weapon state up or lowering (1 or 0x12, D:L464337) and the Near test, 0.008 an axis
      // (D:L464356-464370) (`FUN_005aa6e0` D:L464315-464373, r0001; s2d src/gamez/zseal/seal_env.cpp:2344-2383); the
      // reticle pulls the pip in to 200.032 in a scope and fades it under the binoculars (`Reticle.setPip`). Was:
      // `!zoom.scoped()`, none at 4 and up. Not built (research 321 C5): the original's cast starts at the weapon's
      // `aimpoint` node (GetAP), the page's at `firepoint`; and the weapon-state gate (`FUN_005e0010` answering 1, or
      // `+0xf74` = 0x12, D:L464337) -- the page gates on the raise's weight, `!item` and `!mounted` alone, so in any other
      // weapon state with the raise's weight above zero it can show a pip and grey where the original clears the bit
      // (#982's review N4; a named unknown, no constant: which page states map to 1 and 0x12 is unread).
      const block = play.weaponStats().raise.weight > 0 && !item && !hands?.mounted() ? fire.blockedMuzzle() : null;
      let pip: [number, number] | null = null;
      if (block) {
        const [bx, by] = aimPoint(fly.camera, block);
        const f = reticle.state().frame;
        if (f.height > 0) pip = [(bx - nx) * f.width * (448 / f.height), (by - ny) * 448];
      }
      // NU-3b C4, C5 (research 321 sections 4.1-4.2; `FUN_00215c10` D:L69908-70292): the blocked muzzle's grey (the pip's
      // offset against the bloom's unhalved size), the empty dark grey (LATER 2040), the target's colour, its name and a
      // teammate's bar, the arming grey, the climbing grey. Was: `armingColour('rest', ...)`, the rest and the arming
      // grey alone.
      // AD-3: the perception's pass first (the controller's, every frame), then the target with its mark; the round's type
      // and the page's side for the ESCORT rule (`FUN_002c30b0`).
      const pick = aimPick();
      perceive(dt, pick?.id ?? null);
      const net = d.net();
      const drawn = reticleTargetState({
        blocked: pip, size: accuracy.state().size, empty: handEmpty(), c4: handItem === ITEM.C4, target: aimTarget(pick),
        scoped: zoom.view() === 'scope' && !item, online: net !== null,
        gameType: net?.gameType?.() ?? null, observerTerrorist: net?.client.role === 'player' && net.client.team === 'terrorist',
        teammateNames: d.hud.teammateNamesOn(),   // NU-9 T4: the valve the HUD read at the mount (research 329 §4.3)
        aimed: aimed === null ? null : aimed * 10, arming, climbing: reticleClimbing(walk.traversal()?.clip?.()?.clip),
      });
      reticle.setColour(drawn.colour);
      reticle.setTarget(drawn.name, drawn.bar);
      reticle.setPip(pip, zoom.state() > 4, dt);
    },
    showReticle: (renderer, walker, tacMap, scoreboard, spawnedOwn) => {
      // No reticle while dead -- the death camera to the spawn (`FUN_00216770` L70413: ChangeReticule -1; `reticleShown`).
      // PAR-94 B2: none before the room's spawn of the page either (the HUD's actor gate, `FUN_001f7ff0` D:L56631).
      const screenUp = d.net()?.screenUp() ?? false;
      // PV-7b: while a subject's view is drawn (never by a walker) the gate is asked for his view -- a walker's, alive, and
      // spawned by the room -- so his reticle shows under the same screens' hides (the tactical map, the scoreboard, a
      // round screen). Review F2: only the room's spawn is forced, never past a screen holding the page's input
      // (`blocked`: the ARMORY that `pageSpawned` folds into `spawnedOwn`, WEAPON EXCHANGE, the taunts, the loading hold).
      const viewing = subject !== null, walking = walker || viewing, spawned = spawnedOwn || (viewing && !d.blocked());
      reticle.setVisible(reticleShown({ walking, spawned, dead: walk.isDead() && !viewing, tacMap, scoreboard, screenUp }));
      // SCOREBOARD-SCOPE-MASK (`SCOREBOARD_SCOPE_MASK_OWNER`, the owner's departure, OT.R225): the scope's or the binoculars'
      // black kept under the scoreboard, where the original hides it with the reticle.
      reticle.setMaskKept(scopeMaskKept({ walking, spawned, dead: walk.isDead() && !viewing, tacMap, scoreboard, screenUp }));
      // THREAT-MARKS (THREAT_DEAD_FADE_READING): the marks' gate is the reticle's but the death, which hides quads 0-3 only;
      // under the tactical map, the scoreboard and a round screen, hidden with the reticle (THREAT_SCREENS_HIDE_READING).
      // PV-7b: the marks are the watcher's own knowledge: hidden while a subject's view is drawn.
      reticle.setThreatGate(!viewing && reticleShown({ walking, spawned, dead: false, tacMap, scoreboard, screenUp }), walk.isDead());
      reticle.render(renderer);
    },
    feedHud: (walking, extra = {}) => {
      hud.setC4FuseBar(hands?.c4Fuse?.() ?? null);
      // WEAPON: the firearm's own icon; the throwable's or launcher's HUDW icon while it is up.
      hud.setWeaponIcon(hands?.icon() ?? kitIcon(kit.item()));
      // No fire-mode row with a throwable, a charge or the Detonator up (FUN_005bc300); PAR-56: mounted, the turret
      // slot is up whatever was (FUN_005463c0 D:L412218, research 215 s8): the row is its class's; unknown, shown.
      const turret = hands?.mounted() ? hands.weapon?.() ?? null : undefined;
      hud.setFireModeRow(turret === undefined ? !hands?.itemUp() : turret === null || fireModeRowShown(turret));
      // PAR-55 (research 215 s8): mounted, the row is the turret's slot's own mode, no round's icon; the firearm's back after.
      const held = hands?.fireMode?.() ?? null;
      if (held !== null) {
        heldMode = true;
        const m = HUD_FIRE_MODE[held as 1 | 2 | 3];
        if (m) hud.setFireMode(m);
        hud.setFireModeIcon(null);
      } else if (heldMode) { heldMode = false; showFireMode(); }
      hud.feed({
        // An item up: its count (research 85; a launcher's rounds, research 94 §C9); mounted, the turret's
        // (TURRET_AMMO_HUD_READING); else the firearm's magazine.
        magazine: hands?.magazine() ?? fire.state().magazine,
        // LATER 403 / 414: the stance word shows when the stance is TAKEN -- FUN_00221c40 draws actor+0x374 only once
        // FUN_00582500 reads and clears actor+0x105f bit 0 (D:L75029-75037, D:L442890-442900): the walker's bit
        // (`takeStanceTaken`), read once a frame, mounted too -- the mount's FUN_002956e0 casts the turret to a CZSealBody,
        // finds none and takes its controller's actor (D:L139718-139722), which the mount made the SEAL's own controller
        // (FUN_005463c0 D:L412189), so the shown actor stays the SEAL (LATER 414's review).
        yaw: fly.pose().yaw, ...(walk.takeStanceTaken() ? { stanceTaken: walk.stance() } : {}),
        climb: extra.climb,   // the traversal's climb (absent: none fed)
        range: walking ? rangeFinder.measure(walk.grid(), walk.fireAim(), performance.now() / 1000, rangeQuery()) : null,
        nearby: extra.nearby ?? null,                  // the page's action prompt (`/testroom`'s doors, switches, bomb, turret)
        position: walking ? feetXZ() : null,
      });
    },
    clearMap: (map) => {
      reticle.setBitmaps(map.reticle, map.hud?.[FONT_TEXT_01.texture] ?? null);   // NU-3b C4: the target's name's font
      fire.reset();                                   // a new map: no marks, full magazines
      threat.reset();                                 // THREAT-MARKS: the actor's zeroing at the match's load (THREAT_RESET_READING)
      effects.setData(null);                          // EFFECTS: the old map's effects go; the new map's follow it
      effects.setAlphaPass(null);                     // LATER 593: the old world's alpha pass goes with it
      fire.setMarks(null);
      // ACCURACY (research 84 sections 13, 19): a polygon's material byte to its material -- its PENETRATION for the round,
      // its flags too for the eye's aim ray (`FUN_005aa6e0`'s pass rule). The room's own lookup (match `room.ts` `fireAt`;
      // `./net/shotCone` `setGrid`): the transcribed SOILS, byte 0 the world root's `DefaultMaterial` (`FUN_002dc1d0`).
      // LATER 2021 (R510 / R515): from the mount, never from the effects' answer -- without one (or with its materials
      // unread) the eye's ray stopped on the see-through faces the room looks through, and the room refused the round's cone.
      const soil = map.grenade?.defaultMaterial ?? '';
      fire.setMaterials((byte) => surfaceMaterial(byte ?? 0, soil));
      fire.setBitmap(map.bulletMark);                 // decals.rdr's bullet mark off EFFE_TXR, or the dark disc
    },
    setWorld: (built) => {
      // EFFECTS (research 89 §5, §13): a mark and a footprint take the drawn world's colour under them, and are clipped to
      // its triangles, shaded per vertex, as `FUN_003b3ab0` builds them.
      const shade = surfaceShade(built.group);
      fire.setShade(shade);
      effects.setShade(shade);
      const clipper = new MarkClipper(built.group);
      // LATER 2062: the indices are built by the page, once its world is revealed (`./matchMount` after its reveal loop,
      // `./main` after the props' reveal): `built.group` is still empty here, its objects' adds only queued.
      fire.setClip(clipper);
      effects.setClip(clipper);
      effects.setAlphaPass(built.alphaPass ?? null);  // LATER 593: the particles drawn between the alpha pass's items by range
      return { shade, clipper };
    },
    setView: (map) => {
      // The map's own vertical field of view: `m_vfov` is a half-angle in radians, 24.5 degrees on all but one map.
      if (map.camera) {
        baseFov = (2 * map.camera.vfov * 180) / Math.PI;
        accuracy.setFov(worldFov(map.camera));                       // LATER 1765: the loader's 35 deg hfov, the record's vfov
      }
      effects.setProjectionAspect(map.camera ? Math.tan(map.camera.hfov) / Math.tan(map.camera.vfov) : null);   // LATER 1190 (adaptation)
      zoom.reset();
      accuracy.reset();
      // Research 84 section 14: a night map's zoom steps into the night vision (NightMission, CWorld+0x5dc), its lens colour.
      zoom.setNight(!!map.night?.mission);
      nightLens = map.night?.lens ?? null;
      fly.setFov(baseFov);
      lastFov = -1;
    },
    setEffects: (data) => {
      effects.setData(data);
      lensAnim = null;                                // the new map's self-starting animations run; the state's lens animation again
      if (!data) return;
      lensRows = new Map(data.lenses ?? []);          // research 94 section C7: the scope lenses' SCALE_COLOR rows
      // A scope's lens re-applied from the new rows on the next frame (the goggles' rows are the map's, not this data's).
      if (lensOn && lensOn !== 'goggles') { setLensRows(null); lensOn = null; }
      fire.setMarks(effects.marks());                 // decals.rdr's row per surface material, or the one mark
    },
    // MATCH-04: the page's own death -- FUN_00547af0 sets the view state to 0 (D:L413083, D:L413095) and the camera's
    // projection to 1.0 at once (FUN_0029b2f0, D:L413084): `Zoom.reset`. The knock cleared with it is the page's
    // [reading]: what clears the kit's +0x20/+0x24 at a death or a spawn was not found (research 101 A30).
    died: () => { zoom.reset(); accuracy.leaveScope(); deathRumble(rumble); },   // CTL-2: FUN_00547af0's motors
    // R4P-234: the base colour into the camera's fog colour (D4:L159790-159797), the goggles still on; UNGATED (MP62-LENS-FOG
    // fold 3, W9: no goggles test, no mp62 test; with the goggles off the capture saw it unchanged, 3/3, as the store
    // already held the base). `lensOn` stays 'goggles', so `viewFrame` writes the fog only on the next change.
    roundEndFog: () => { d.fogRoundEnd?.(); },
    hurt: () => { hurtRumble(rumble); },                                          // j5t3o2iU: FUN_00597b00's motors
    shotRumble: (r) => { shotRumble(rumble, r); },
    roundEffects: (e, id, wire) => {
      // MAP-10b: a mounted body's round is the turret's, not the rifle in its hand; R4P-239: it draws no muzzle flash.
      // A browser adaptation: a hidden tab starts no effect run for it (`onVisibility`); its sounds below still play.
      if (!pageHidden()) {
        const mounted = d.mountedMuzzle?.(id) ?? null;
        // PV-7b: the subject's own round while his view is drawn from the head (his lens past third person) plays the
        // zoomed muzzle, as the owner's page plays its own in a head view (`walk.view() === 'scope'`); every other body's,
        // and his at any other time, today's.
        const zoomed = subject !== null && id === subject.id && subjectLens !== null && subjectLens.lens().view !== 'third';
        // R4P-239: a mounted body's gun draws no muzzle flash (r0004 clears the fire point; MOUNTED_MUZZLE_FLASH_READING).
        effects.onRound(e, muzzleCarrier(mounted !== null, mounted ? { node: new Matrix4().fromArray(Array.from(mounted)), muzzle: [0, 0, 0] } : remote.weaponFrame(id)), zoomed);
      }
      // PV-7b: the subject's round, stamped with the newest command his client holds (`POV_SHOT_PROBE_ADAPTATION`), blooms
      // his lens once it has run that command (`tickSubject`; `PovLens.shot`: the event names no command).
      if (subject && id === subject.id) {
        let k = subjectN ?? Math.floor(subject.cmd);
        for (let i = 0; i < POV_SHOT_PROBE_ADAPTATION && subject.at(k + 1); i++) k++;
        subjectShots.push(typeof wire?.cone === 'number' ? { at: k, cone: wire.cone } : { at: k });   // LATER 1709
      }
      sound?.roundFired(e);
      // LATER 644 (research 81 "A round passing"): `FUN_00598000` takes a projectile's segment against the
      // player's place (`+0x1c`, the feet; the `CSealCtrl` vtable's slot +0x44) and plays `.BUL_PASSING` within 20
      // (D:L454629-454637), skipping only a round this console's player fired (`+4` bit 3, set at `FUN_005c5340`
      // D:L479363-479364; D:L454627) -- no tracer or team test. Another's round, then, on its whole path: to the
      // round's end past a body (`tracerTo`, P12b), else `to` (research 81 s13). The page's own rounds never come here.
      const feet = walk.feet();
      if (feet) sound?.roundPast?.(e.from, e.tracerTo ?? e.to, feet);
      // THREAT-MARKS (research 321 section 2.6): every enemy round the room sends is a release (`FUN_005be9a0` D:L475604 ->
      // `FUN_005c5340`'s threat block, one per pellet, from the muzzle: the room's `from`) -- gated by the fired record's
      // stored `Sound_Radius` (`WeaponRecord.soundRadius`, `+0x30`; the shot's item by id, as `NetPage`'s `recordOf`; an
      // item with no record lights nothing, `FUN_005c3740` returning none) and the 1100 cap. Whichever way it is aimed.
      const table = d.map()?.arsenal?.table ?? loadouts.tables();
      const record = table?.records.get(e.weapon.id) ?? table?.turretRecords?.get(e.weapon.id) ?? null;
      if (record) threatRelease(e.from, id, record.soundRadius ?? 0);
    },
    threat,
    threatThrow: (kind, from, owner) => {
      // THREAT-MARKS: the thrown or launched item's projectile record, by its name (the room's `grenade.kind`); its raw
      // `Sound_Radius` x `UNITS_PER_METRE` is `+0x30` (`FUN_003cda30` D:L322484-322488). No record: nothing lit.
      const table = d.map()?.arsenal?.table ?? loadouts.tables();
      const item = table?.arsenal.byName.get(kind);
      const record = item === undefined ? undefined : table?.throwables?.get(item.id)?.record ?? table?.rounds.get(item.id)?.record;
      if (record) threatRelease(from, owner, record.soundRadius * UNITS_PER_METRE);
    },
    roundImpact: (e) => { if (!pageHidden()) effects.onRound(e, null, false); },   // INT-NET-2: the own round's blood, the room's body hit (a hidden tab's: none, `onVisibility`)
    clipCallback,
    clipBodyGone,
    stopBodyEffects,
    turretCone: () => {
      const turret = mountedRecord();
      if (turret) accuracy.setWeapon(turret);                    // the turret slot's record, as `gunFrame` names it each frame
      // SWAPFIRE-CONE-ORDER's review F2 (research 321 s3.1): the mounted round is the kit's fire too (r0004 0x597a90, the
      // controller's slot +0x74, reads the cache 0x5c3cb0 writes at 0x59bef0 in the pre-tick pass), so it rolls on the
      // frame-begin sample `gunFrame` takes after naming the turret's record, not on the cone after the frame's tick.
      return accuracy.roundCone(zoom.state(), zoom.magnification());
    },
    turretRound: (record, from, dir, frame, count) => {
      // TURRET-CONE P1 (research 215 s8.2): every mounted round runs the kit's round step on the selected slot's record --
      // `FUN_005be9a0` D:L475604 -> `FUN_005c5340` (the slot's record, D:L479219) -> `FUN_005c3360` (D:L479542) -- which
      // mounted is the turret's (`gunFrame` sets it, `mountedRecord`): at its stance row (`TURRET_RETICLE_STANCE_READING`,
      // `FUN_0058a720(body, 1)` D:L477722) the bloom `+= TargetDilateUponFire x (1 + the burst scalar)` clamped to
      // `[TargetMin, TargetMax]` (D:L477797-477805), its `ReticuleKnock` (0 on every turret's 'stand') and the knock's clamp
      // at its `ReticuleKnockMax` (D:L477784-477795), the exertion's 0.35 -- `Accuracy.round`, the rifle's. The line came
      // in rolled already (TURRET-CONE P2: `TurretPage.round` on `turretCone()`, asked before this bloom, P1's review F2),
      // and the room bounds the claim of it inside its own run of the cone (`room.ts` `turretRound`, TURRET-CONE's room
      // half). Class 230's launched round the same, before its own path below.
      if (accuracy.round(zoom.state(), TURRET_RETICLE_STANCE_READING, undefined, undefined, zoom.magnification()).dropZoom) setZoom(1);   // FUN_005c5340, as the rifle's
      shotRumble(rumble, record.rumble);                                // CTL-2: FUN_005c3360's motors, the turret's record
      // BUG-L250: no screen shake -- FUN_005c5340's class gate (D:L479252-479253) refuses a turret's id (`roundShake`).
      // PAR-59 (research 215 s8): MGL FRAG TURRET (class 230) fires no bullet (`FUN_003d1e20`): its own round, launched from
      // the firepoint at its `Muzzle_Velocity` down the gun's line as the room launches it (`room.ts` `turretLaunch`), flown
      // here as a launcher's round is (`FirearmHands.launched`: the flight, the zAnim) -- no line drawn, nothing sent.
      if (itemClass(record.id) === 'turret2') {
        const round = loadouts.tables()?.rounds.get(record.id)?.record;
        if (!round) return;
        const mv = round.muzzleVelocity;
        hands?.launched(round, [...from], [dir[0] * mv, dir[1] * mv, dir[2] * mv]);
        return;
      }
      const drawn = fire.drawRound(from, dir, record.maximumRange * UNITS_PER_METRE, record.piercing ?? 0, record.id, count);
      if (!drawn) return;
      const e: Extract<FireEvent, { type: 'round' }> = {
        type: 'round', weapon: fireWeaponOf(record), from: [...from], to: drawn.to, hit: drawn.hit !== null, rounds: 0,
        normal: drawn.hit ? [...drawn.hit.normal] : null, material: drawn.hit?.material ?? null,
        ...(drawn.tracer ? { tracer: true as const, tracerKind: 'ally' as const } : {}),
      };
      // R4P-239: the turret's round draws no muzzle flash (r0004 clears the fire point; MOUNTED_MUZZLE_FLASH_READING).
      effects.onRound(e, muzzleCarrier(true, frame ? { node: new Matrix4().fromArray(Array.from(frame)), muzzle: [0, 0, 0] } : null), false);
      for (const t of drawn.through) effects.onRound({ ...e, to: t.point, normal: t.normal, material: t.material ?? null, hit: true, tracer: undefined, tracerKind: undefined }, null, false);
      sound?.fireEvent(e);
    },
    setSubjectView: (s) => {
      if (!s) {
        if (!subject) return;
        leaveSubject();
        viewFrame(walk.mode() === 'walk', false, true);   // the same frame: the page's own FOV, lens and readout again
        return;
      }
      const same = subject !== null && subject.id === s.id;
      if (!subject) subjectPipFresh = true;
      subject = s;
      subjectHanded = true;
      const fresh = tickSubject(s);
      viewFrame(false, same && !fresh);
    },
    renderView: () => (subject && subjectLens ? subjectLens.renderView() : zoom.renderView(thermalLens())),
    dispose: () => {
      rumble.reset(); rumbleOut(rumble.bytes(), padActuator());   // CTL-2: no motor left running past the match
      hud.setC4FuseBar(null);
      walk.setLookContext?.(null);
      for (const off of offs) off();
      fire.release();
      fire.unbindKey();
      fire.dispose();
      scene.remove(fire.object);
      effects.setData(null);
      effects.reset();
      scene.remove(effects.object);
      offCrosshairColour();                             // CROSSHAIR-COLOUR: no change heard past the match
      reticle.setBitmaps(null);                         // its textures and materials freed (`Reticle.clear`)
      if (lensOn) { setLensRows(null); setNightVision(null); lensOn = null; }   // the page-wide lens let go
      play.setWeaponInput(() => ({ trigger: false, aiming: false }));
      walk.setRaiseSource?.(null);                     // ER-2: no page, no raise sent
      walk.setHandGrenadeUp?.(null);                   // GRENADE-LOWERS: no page, no hand
      walk.setViewSource?.(null);                      // PV-3: no page, no view sent (the three bytes 0)
      heldKit = { rifle: null, pistol: null };
    },
  };
}
