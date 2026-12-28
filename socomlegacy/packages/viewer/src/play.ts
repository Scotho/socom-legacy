import { releaseRenderObjects } from './renderRelease';
import type { Camera, Group, Object3D } from 'three';
import { AiBodyShade, IDENTITY, locateAiCell, multiply, partMatrix, Skeleton, transformPoint, type AiMaps, type MotionClip, type Pnt3D, type WeaponPoint } from '@s2u/scene';
import { bodyShadeContact, ViewFrames } from './bodyShade';
import { Animator, type AnimEvent, type AnimStats, type MoverSnapshot, type PoseLayer, quatOfMatrix } from './animator';
import { EYE_MODEL, type LoadedBody } from './body';
import type { BodyView } from './bodyView';
import type { Pose } from './camera';
import type { FireEvent } from './fire';
import { pressedSince, releasedSince, type Input } from './gamepad';
import { HELD_ITEM, HeldMounts, ITEM_NODE, heldSkeleton, LAUNCHER_ITEM, launcherStow, launchPoint, mountMatrix, muzzlePoint, PISTOL_ITEM, restHolds, type Carries, type Mount } from './heldItem';
import { AIM_DIR_FRAME_READING, AimDirLag, AimGoalLatch, aimDirOf, aimDot } from './aimSettle';
import { throwAimOrigin } from './throwAim';
import type { Firearm } from './kit';
import type { MotionEntry, MotionTable } from './motionTable';
import { ACTION_CLIPS, actionRoots, type MoverActionName, type Stance, type WalkMode } from './walk';
import type { PlaySnapshot } from './mover';
import { ownedBoxes, refreshBoxes, type BoneBox, type HitBody } from './net/hitVolumes';
import { CameraRoot } from './net/cameraRoot';
export { actionRoots };
import { SEAL_ANIMS, oneShotSeconds, type AnimSet } from './locomotion';
import { isReloadingClip, reloadClip, reloadMoving, type ReloadItem, type ReloadStance } from './reloadClip';
import { reloadCutOf, type ReloadCutNote } from './reloadLock';
import { WeaponPose, type WeaponPoseStats } from './weaponPose';
import { bendTable, RecoilBend, RECOIL_BEND_MUZZLE_READING, unlayBend } from './recoilBend';
import { invertAffine } from './doorMath';
import { RaiseFeed, WeaponRaise, type ItemRaise, type RaiseStats, type RaiseTimes, type TriggerEdge } from './weaponRaise';
import { setTurnStepClips } from './footPlant';

/** Rendering seam: Play only needs pose/prop placement, not the view's GPU resources or statistics. */
export type PlayBodyView = Pick<BodyView, 'group' | 'setVisible' | 'setPose' | 'place' | 'addProp' | 'setGearVisible'> & Partial<Pick<BodyView, 'setShade'>>;
/** Numeric body metadata retained after a lightweight renderer uploads and releases the decoded meshes. */
export type PlayBody = Pick<LoadedBody, 'model' | 'parts' | 'carries'> & {
  fittings: readonly Pick<LoadedBody['fittings'][number], 'model' | 'part' | 'offset'>[];
};

/**
 * The play mode (web sprint 2, W2.2b; ruling W2.R1): the walk mode with the body. Entering walk (`G`, the panel's
 * switch, the pad's Start) shows the map's SEAL at the mover's feet, facing the body's yaw, running the game's clips
 * (`./animator`). The frame is drawn from the walk's own camera -- the game's third-person camera
 * (`./playerCamera`, `FUN_0029a950`; it replaced the cloud sprint's measured shoulder rig at the merge of the two
 * sprint 2s) -- or, zoomed (the right mouse button, d-pad Up), the view from the head: first person (the owner's
 * ruling of 2026-10-01 restored it), the night vision or the scope. Leaving hides the body. The
 * W2.1 body switch is **"show the body in fly mode"**: with it on, the body stays in view where the play left it --
 * or at slot A in its bind pose, W2.1's picture, until played.
 */

/** Which view draws the frame: the game's third-person camera in play, the head (first person or the scope), or fly. */
export type ViewKind = 'third' | 'scope' | 'fly';

/**
 * Whether the body is drawn: always over the shoulder, never in the scope -- a view from the body's own eyes, where
 * the head would fill the screen -- and in the fly camera only when the panel's switch asks.
 */
export function bodyVisible(kind: ViewKind, flyToggle: boolean): boolean {
  return kind === 'third' || (kind === 'fly' && flyToggle);
}

/**
 * The pad's lanes as the play mode acts on them (W2.R5; `./gamepad`'s `Input`, the pad and the touch buttons merged):
 * the jump on the press, the crouch on the release -- the game toggles the stance when the button comes up
 * (docs/PLAYTEST.md step 8, `host_crouch_shortcut.h:5-6`). The fire lane is the trigger's (`main.ts`), and the stance
 * lane's tap and hold are `StanceButton`'s (`./stanceButton`).
 */
export function playActions(before: Input, after: Input): { jump: boolean; crouch: boolean } {
  return { jump: pressedSince(before, after).includes('jump'), crouch: releasedSince(before, after).includes('crouch') };
}

// The stance button's machine and rules live in `./stanceButton` (the pad's Triangle here, the PC's `C` in `./walk`).
export { StanceButton, STANCE_HOLD_S_PLACEHOLDER, stanceOnHold, stanceOnTap } from './stanceButton';

/**
 * The scene skeleton of a decoded body (`@s2u/scene`'s `Skeleton`: the animator writes it, `setLocal` per part), from
 * the parts the worker sent. The model node's matrix is the identity on all 411 characters (78 §3.1). The parts'
 * `nparams` boxes come with them (`BodyPart.bbox`): the in-page room's hit capsules are sized by them, as the server's
 * are (`./teamBody` `hitBodiesOfPage`, `./net/hitVolumes`; the S2 review: without them every capsule's radius was 0);
 * the nodes' types and flags are not sent, and are left empty -- nothing here reads them.
 */
export function bodySkeleton(body: Pick<LoadedBody, 'model' | 'parts'>): Skeleton {
  return new Skeleton(body.model, IDENTITY, body.parts.map((p, index) => ({
    index, name: p.name, parent: p.parent, bindLocal: Float32Array.from(p.bindLocal),
    bbox: p.bbox && p.bbox.length === 6 ? Float32Array.from(p.bbox) : new Float32Array(6), type: 0, flags: 0,
  })));
}

/**
 * The body's eyes through a pose, model space: the mean of the eye gear's origins (`character.rdr`'s offsets on the
 * head, 78 §5) carried through the posed palette -- 18.16 over the feet in the bind pose (78 §6.3, `LoadedBody.eye`).
 * Null for a body with no eye gear (a bare body: no `character.rdr`).
 */
export function eyePoint(body: Pick<PlayBody, 'fittings'>, palette: readonly Float32Array[]): [number, number, number] | null {
  const eyes = body.fittings.filter((f) => EYE_MODEL.test(f.model) && palette[f.part]);
  if (!eyes.length) return null;
  let x = 0, y = 0, z = 0;
  for (const f of eyes) {
    const p = transformPoint(multiply(f.offset, palette[f.part]!), 0, 0, 0);
    x += p[0]; y += p[1]; z += p[2];
  }
  return [x / eyes.length, y / eyes.length, z / eyes.length];
}

/** The clips and the table as the worker read them (`./motionTable`, `PlayData`). */
export interface PlayClips { clips: MotionClip[]; table: [string, MotionEntry][] | null }

/**
 * What the weapon's trigger and aim are this frame (the page's: `Fire.triggerHeld`, and `aiming` while in the scope);
 * ER-1: the marked-enemy count and the gate (`./weaponRaise` `RaiseInput`); ER-2: a copy's owner's raise state off the
 * wire (`raised`, `BodyFlag.Raised`; absent for the page's own body and a pre-14 replay's copy).
 */
export interface WeaponInput { trigger: boolean; aiming: boolean; enemies?: number; gated?: boolean; raised?: boolean }

/** What `weapon()` on the hook reports: the raise, the layers, whether the rifle is in hand, and the muzzle. */
export interface WeaponStats {
  held: boolean;
  /** WEAPON: the firearm the anim set and the fire use (`m_item`), and where each weapon rides. */
  item: Firearm;
  mounts: { rifle: Mount; pistol: Mount };
  raise: RaiseStats;
  pose: WeaponPoseStats | null;
  muzzle: [number, number, number] | null;
  /**
   * Research 442, the main controller's ruling (B): the firepoint of the gun AS DRAWN -- with the recoil bend -- where
   * `muzzle` is the unbent arm chain's (the round's leg, the tracer, the pip). The muzzle flash is a model on the drawn gun,
   * so it rides this one. A read for the hook and the specs only: nothing in the game reads it.
   */
  drawnMuzzle: [number, number, number] | null;
}

/**
 * PB.R2's goldens (PB-1, PB-2): what the hook's `ownBody()` reads of the page's own body as drawn -- the gear shown beyond
 * its own (`Play.shownGear`: the carrier's Satchel), the main clip and its key (`Play.animStats`; a turret's hold is
 * `seal_turret_poses` at its key), the throw layer's clip (`./throwPose`: the plant's Place claymore) and where each weapon
 * rides (`WeaponStats.mounts`). A development instrument, a browser adaptation: read-only, it changes nothing of the game.
 */
export interface OwnBodyStats {
  gear: string[];
  clip: string | null;
  frame: number | null;
  throwClip: string | null;
  mounts: WeaponStats['mounts'];
  /** PB-2b F5: the drawn rifle's (or pistol's) muzzle in the world (`weaponStats().muzzle`), null when none is drawn in hand. */
  muzzle: WeaponStats['muzzle'];
}

/** PB.R2's goldens: the hook's `ownBody()` on both pages (`./main`'s `__viewer`, `./matchMount`'s), one read. */
export function ownBodyRead(play: Play, pose: { stats(): { clip: string | null } }): OwnBodyStats {
  const anim = play.animStats();
  return { gear: play.shownGear(), clip: anim?.clip || null, frame: anim?.clip ? anim.frame : null, throwClip: pose.stats().clip, mounts: { ...play.weaponStats().mounts }, muzzle: play.weaponStats().muzzle };
}

/** What `stats().view` reports: which view draws the frame, and the drawn camera's pose. */
export interface ViewStats {
  kind: ViewKind;
  pose: Pose;
}

/** The mover's snapshot at rest where it stands: what the body plays in fly mode once it has been played. */
const at = (s: MoverSnapshot): MoverSnapshot => ({
  ...s, vx: 0, vz: 0, vy: 0, airborne: false, landing: null, ground: { state: 'idle', forward: 0, right: 0, cls: -1 }, action: null,
});

/**
 * What the play mode tells the page (`Play.onEvent`) -- for the audio, above all. The animator's (`AnimEvent`: a
 * `motion.rdr` `zanim_callback` crossed, a footfall, a play started) with the world point of the foot for a footfall
 * (the posed `lfoot` / `rfoot` joint, the node `FUN_005a3570` sounds at), and the mover's own: a take-off and a
 * landing (its contact speed, units a second down, and the clip the game gives it: `FUN_005af590`; the game plays the
 * surface's landing sound on every landing, `FUN_005ac1f0`).
 */
export type PlayEvent =
  | (Extract<AnimEvent, { kind: 'footfall' }> & { position: [number, number, number] | null })
  | Exclude<AnimEvent, { kind: 'footfall' }>
  | { kind: 'takeoff'; running: boolean }
  | { kind: 'land'; speed: number; clip: 'land' | 'landHard' | 'hit' | 'hitStomach' | 'landDeath' | 'landBackwards' | null; cls?: 0 | 1 | 2 | 3 };

/** A camera's pose in the fly camera's convention (yaw 0 looks down -z; degrees). */
function poseOf(camera: Camera): Pose {
  camera.updateMatrixWorld();
  const e = camera.matrixWorld.elements, p = camera.position;
  const dx = -e[8]!, dy = -e[9]!, dz = -e[10]!, n = Math.hypot(dx, dy, dz) || 1;
  return { x: p.x, y: p.y, z: p.z, yaw: (Math.atan2(-dx, -dz) * 180) / Math.PI, pitch: (Math.asin(Math.max(-1, Math.min(1, dy / n))) * 180) / Math.PI };
}

/**
 * `FUN_00550ef0` (decomp 418182-418185): the cut that ends the action on top of the stack once past its `NoInterrupt` -- a
 * move axis (`actor+0x240`, `+0x244`: the pad's stick as `FUN_00551ec0` copies it before the driver, D:L418613-418615 --
 * the snapshot's `cutStick`, PAR-64) or the turn axis (`actor+0x23c`, the turn over `turn_maxrate`) over `INTERRUPT_STICK`
 * 0.1 -- the test `Walker.holdCut` makes for the mover's holds, on the same stick. (Before PAR-64 the layer read the
 * ground state's stick: 0 under a hold, ramped from rest.) A remote body's snapshot (`./net/body` `snapshotOf`, asked by
 * `Play.frame` for its dance and holds) carries its replicated ground stick as its `cutStick` -- the wire has no pad
 * copy; a snapshot with none at all has no move axis to cut with: only its turn is read.
 */
export function reloadCut(snap: Pick<PlaySnapshot, 'cutStick' | 'turnRate' | 'airborne' | 'landedBare'>): boolean {
  return reloadCutOf(snap.cutStick ?? NO_CUT_STICK, snap.turnRate, snap.airborne || snap.landedBare === true);   // PF-18: one test (`./reloadLock`); PAR-62: none on a bare landing
}

/** PAR-64: `reloadCut`'s move axes for a snapshot that carries none (`PlaySnapshot.cutStick` absent). */
const NO_CUT_STICK = Object.freeze({ forward: 0, right: 0 });

/** BODY-SHADE: what a body drawn from a view says of its time: the room's tick it is drawn at, its place at an earlier one. */
export interface ViewedWalk {
  drawnTick?(): number | null | undefined;
  placeAt?(tick: number): readonly [number, number, number] | null;
}
const NO_FRAMES: readonly number[] = [];

/** A moment within a picture's step that the body is posed at on the way, for its parts to be read there (`Play.setPoseMoment`). */
export interface PoseMoment {
  /** The seconds this picture runs past the moment, when it is the first to reach it; else null. */
  past(): number | null;
  /** The body posed at the moment (true), or at the picture's own time. */
  hold(on: boolean): void;
  /** The body stands posed at the moment: `at` reads a part's point, in the actor's frame. */
  take(at: (part: 'rhand' | 'lhand', p: readonly [number, number, number]) => [number, number, number] | null): void;
}

/**
 * The play mode's state on the page: the body, its skeleton, the clips and the animator over them, and the panel's
 * body switch. `frame` runs once a frame after the walk's own; the view itself is the walk's (`./walk`, the game's
 * camera, `./playerCamera`), and the zoom puts it in the scope, at the head (`WalkMode.setScoped`).
 */
export class Play {
  /**
   * Research 303: the victory dance on this body -- the room's variant (`victory` events: the page's own through
   * `./victory` `VictoryPage`, another's through `./remotePlayers`), drawn as a one-shot over the locomotion on its own
   * clock; one held back (`victoryPending`) until the map's clips are in (`./victoryData` `withVictoryClips`), never
   * another clip in its place.
   */
  private victory: { serial: number; clip: string; elapsed: number; seconds: number; frames: number } | null = null;
  private victorySeen = -1;
  private victoryPending: { serial: number; clip: string; elapsed: number } | null = null;
  /** The room's dance `serial` on `clip`, `elapsed` seconds in; false when seen, playing or held back for its clip. */
  startVictory(serial: number, clip: string, elapsed = 0): boolean {
    const c = this.clips?.clips.find((x) => x.name === clip);
    const m = this.clips?.table?.find(([n]) => n === clip)?.[1];
    if (serial <= this.victorySeen || this.victory) return false;
    if (!c || !m?.playback) { this.victoryPending = { serial, clip, elapsed }; return false; }
    this.victoryPending = null;
    this.victorySeen = serial;
    this.victory = { serial, clip, elapsed, seconds: oneShotSeconds(m.playback, c.frameCount), frames: c.frameCount };
    return true;
  }
  stopVictory(): void { this.victory = null; this.victoryPending = null; }
  /** A dance playing or held back for its clip. */
  victoryActive(): boolean { return this.victory !== null || this.victoryPending !== null; }
  victoryState(): Readonly<{ serial: number; clip: string; elapsed: number; seconds: number; frames: number }> | null { return this.victory && { ...this.victory }; }
  /** A new match or map: none playing, and any serial new again. */
  resetVictory(): void { this.stopVictory(); this.victorySeen = -1; }

  private body: PlayBodyView | null = null;
  private loaded: PlayBody | null = null;
  private skeleton: Skeleton | null = null;
  private clips: PlayClips | null = null;
  private animator: Animator | null = null;
  private flyToggle = false;
  /** The mover's last state in play, for the body left standing in fly mode; null until the first play. */
  private last: (MoverSnapshot & { feet: [number, number, number]; drawnFeet?: [number, number, number] }) | null = null;
  /** `last` owns these coordinates; the walk snapshot is not retained or mutated, and these arrays are reused per tick. */
  private readonly lastFeet: [number, number, number] = [0, 0, 0];
  private readonly lastDrawnFeet: [number, number, number] = [0, 0, 0];
  private kind: ViewKind = 'fly';
  private shadeMap: AiMaps | null = null;
  private bodyShade = new AiBodyShade();
  /** BODY-SHADE: this term's first write still to come (`restartShade`): made at the body's present place, off no boundary. */
  private shadeFirst = true;
  /** BODY-SHADE: the walk that tells this play its logic ticks (`WalkMode.setLogicTick`), or null: a body drawn from a view. */
  private tickWalk: Partial<Pick<WalkMode, 'spawns'>> | null = null;
  /** BODY-SHADE: the walk's spawn (`WalkMode.spawns`) the term belongs to: a step of a later one starts it again first. */
  private shadeSpawn: number | undefined;
  private readonly onLogicTick = (feet: readonly [number, number, number], starts: boolean): void => {
    const spawn = this.tickWalk?.spawns?.();
    if (spawn !== this.shadeSpawn) { this.shadeSpawn = spawn; this.restartShade(); }
    if (starts || this.shadeFirst) this.shadeTick(feet);
  };
  /** BODY-SHADE: the game frames a body drawn from a view has (`./bodyShade` `ViewFrames`). */
  private readonly viewFrames = new ViewFrames();
  private drawn: Camera | null = null;
  /** WEAPON: the rifle's raise (`./weaponRaise`), its layers over the clips (`./weaponPose`), the hand's node. */
  private readonly raise = new WeaponRaise();
  /** LATER 1485 (1a): `m_aim_dir`, one update old (`AimDirLag`; latched before the animator steps). */
  private readonly aimLag = new AimDirLag();
  /** LATER 1485 (1a): `m_aim_goal`, re-formed each update before `aimLag`'s read (`AimGoalLatch`; UpdateAimDir, then AimWeapon). */
  private readonly aimGoalLatch = new AimGoalLatch();
  /** LATER 1485 (1a): the camera's aim point (+0x1464) the page hands (`setAimPointSource`), or none. */
  private aimPointSource: (() => readonly number[] | null) | null = null;
  /** LATER 1485 (1a): the held firearms' `aimpoint` (the model's point, as `muzzleAt`), and the last posed height over the feet. */
  private aimpointAt: Pnt3D | null = null;
  private sidearmAimpoint: Pnt3D | null = null;
  private aimpointHeight: number | null = null;
  /** The raise's weight this frame, for the animator (`MoverSnapshot.aimWeight`). */
  private aimWeight = 0;
  private weaponPose: WeaponPose | null = null;
  private weaponInput: () => WeaponInput = () => ({ trigger: false, aiming: false });
  /** NU-8a B1: the raise's feed (the hold's start, the hand), and the page's own kit's hand, or null for a copy. */
  private readonly raiseFeed = new RaiseFeed();
  private itemRaise: (() => ItemRaise) | null = null;
  private hand: Group | null = null;
  private weapon: Object3D | null = null;
  private muzzleAt: Pnt3D | null = null;
  /** M4: the primary model's `firepoint_203` (a launcher round mode's fire point, `./heldItem` `launchPoint`), or null. */
  private launchAt: Pnt3D | null = null;
  /** WEAPON: the sidearm's model and muzzle, the firearm in use, and where each weapon rides (`./kit`). */
  private sidearm: Object3D | null = null;
  private sidearmMuzzle: Pnt3D | null = null;
  private item: Firearm = 'rifle';
  /**
   * Research 442 (LATER 1144): the page's own body's recoil value (`+0x378`): a round adds the weapon's `RecoilPct`
   * (`recoilShot`, `FUN_0057d510`), each body frame decays it (`FUN_0057b550`) and hands it, with the firearm in use, to
   * the animator's bend (`MoverSnapshot.recoilBend`). One object, rewritten each frame.
   */
  private readonly recoil = new RecoilBend();
  private readonly recoilState: { value: number; hand: Firearm | null } = { value: 0, hand: null };
  private mounts: { rifle: Mount; pistol: Mount } = { rifle: 'hand', pistol: 'spawn' };
  /** PB-2b's rework: the mounts the traversal pose drawn last frame set over the kit's (the turret's stow), or none. */
  private poseMounts: { rifle?: Mount; pistol?: Mount } | null = null;
  /** WEAPON: which weapons were drawn last frame, each on its mount at once (`HeldMounts`: no ease, C3-MOUNT). */
  private readonly held = new HeldMounts();
  private stance: Stance = 'stand';
  private readonly listeners = new Set<(e: PlayEvent) => void>();
  /** The rifle put away while another item is in the hand (the grenade: `./grenade`'s `equip`). */
  private stowed = false;
  /** GRENADES: pose layers laid over the clips from outside (the throw, `./throwPose`), kept across a new body or pack. */
  private readonly extraLayers: PoseLayer[] = [];
  private unhook: (() => void) | null = null;
  /**
   * PB-1: the gear shown beyond the body's own (`setGearVisible`: the bomb carrier's satchel), laid on each body built --
   * the port rebuilds the page's body (a map, a side, a type) where the original keeps its actor, as `./remotePlayers`
   * keeps the others' by id.
   */
  private readonly gearShown = new Set<string>();
  /** The last action seen, by its serial: a take-off and a landing are told once. */
  private seenAction: { name: MoverActionName; serial: number } | null = null;
  private wasAirborne = false;
  /** PAR-91: the own body's real seconds dead (0 alive), and whether its corpse rule (`frame`'s `ownCorpseS`) has run out. */
  private deadFor = 0;
  private corpseGone = false;
  /** NU-11b H2: the seat a ghost this frame (`frame`'s `ghost`): its own body not drawn. */
  private ghost = false;
  /** OWN-CORPSE-WATCH: this frame's body is the corpse the walk hands off the view (`WalkMode.corpseSnapshot`): drawn in fly mode. */
  private corpseOffView = false;
  /**
   * OBF-15 (OBF.R9): the weapons the page's own seat dropped (`dropHeld`), off its dead body until the respawn -- the
   * dying console's drop is the weapon node taken off the body's mount, the mount cleared (`FUN_0059f730`
   * D:L458419-458432). Drawn off only while dead: a live exchange's drop of the old weapon (`FUN_0059f0c0`) leaves the
   * hand to the new kit. And whether dead this frame (`frame`'s `walk.isDead`).
   */
  private readonly droppedHeld = new Set<'rifle' | 'pistol'>();
  private ownDead = false;

  /**
   * BODY-SHADE (R1824 (1)(b); research 200): the map's AI maps the body's shade is read from (`LoadedMap.ai`); null (a
   * menu, the armoury, a map without them): full light, as before. Other AI maps than the ones in hand, or none, start the
   * term again -- no byte and no located cell of the old grid is kept -- and the view is at full light at once.
   */
  setShadeMap(ai: AiMaps | null | undefined): void {
    const next = ai ?? null;
    if (next === this.shadeMap) return;
    this.shadeMap = next;
    this.restartShade();
  }
  /** BODY-SHADE: the term begun again -- no byte, no cell, no place of before; `tell`, the view at full light now. */
  private restartShade(tell = true): void {
    this.bodyShade = new AiBodyShade();
    this.shadeFirst = true;
    this.viewFrames.reset();
    if (tell) this.body?.setShade?.(this.bodyShade.scale);
  }
  /**
   * BODY-SHADE: the body is not drawn from a snapshot now (a viewed body hidden, whose `frame` is not called; the walk left):
   * what it knew of its place is over, and the next write is where it is shown again. A body the fly camera still shows
   * where the walk left it keeps the light it stood in.
   */
  unseen(): void {
    if (!this.shadeFirst) this.restartShade(false);
  }
  /**
   * BODY-SHADE: hears `walk`'s logic ticks (`WalkMode.setLogicTick`) from now on. Called where the two are made, so the
   * walk's first step is heard; `frame` asks again for a walk handed to it alone (a harness). Nothing for a view's walk.
   */
  followTicks(walk: Partial<Pick<WalkMode, 'setLogicTick' | 'spawns'>>): void {
    if (!walk.setLogicTick || this.tickWalk === walk) return;
    this.tickWalk = walk;
    this.shadeSpawn = walk.spawns?.();
    walk.setLogicTick(this.onLogicTick);
  }
  /**
   * BODY-SHADE (`BODY_SHADE_TICK_ORDER_READING`): one logic tick's write -- one locate and one sample at `feet`, the place
   * the tick's move starts from -- put on the body at once (`@s2u/scene` `AiBodyShade`). Nothing without AI maps or a body.
   */
  private shadeTick(feet: readonly [number, number, number]): void {
    const ai = this.shadeMap;
    if (!ai || !this.body) return;
    this.shadeFirst = false;
    this.body.setShade?.(this.bodyShade.update(ai, locateAiCell(ai, feet), feet, bodyShadeContact(this.last ?? {})));
  }
  /** BODY-SHADE: this body's shade term (a new instance per body: full light until written). */
  shadeScale(): number { return this.bodyShade.scale; }
  /** The body's group -- its bones under it by the parts' names (`./bodyView`) -- or null with no body: what a clip
   * callback's zAnim is rooted on (`./clipEffects`). */
  bodyGroup(): PlayBodyView['group'] | null { return this.body?.group ?? null; }
  /** A map's body, or none: the animator is rebuilt over its skeleton (the clips are the source's, kept). */
  setBody(view: PlayBodyView | null, body: PlayBody | null): void {
    this.restartShade(false);
    this.body = view;
    this.loaded = view ? body : null;
    this.skeleton = view && body ? heldSkeleton(bodySkeleton(body)) : null;
    this.hand = view && this.skeleton && this.skeleton.indexOf(HELD_ITEM.name) >= 0 ? view.addProp(HELD_ITEM.name, HELD_ITEM.parent) : null;
    this.launcher = null;                             // M7: the new body's `launcher` node, made on first ask
    this.itemProp = null;                             // the new body's `grenade` node, made on first ask
    if (view && this.skeleton && this.skeleton.indexOf(PISTOL_ITEM.name) >= 0) view.addProp(PISTOL_ITEM.name, PISTOL_ITEM.parent);
    // LATER 2397: the launcher's own node under `rhand`, the skeleton's third held node -- added third, as `setPose` poses
    // the props (after the rifle's and the pistol's), before any prop made on first ask.
    this.launcherHand = view && this.skeleton && this.skeleton.indexOf(LAUNCHER_ITEM.name) >= 0 ? view.addProp(LAUNCHER_ITEM.name, LAUNCHER_ITEM.parent) : null;
    // The weapons ride the body's own frame: their matrices are set from their mounts each frame (`mountMatrix`).
    for (const o of [this.weapon, this.sidearm]) if (o && view) view.group.add(o);
    if (view) for (const name of this.gearShown) view.setGearVisible(name, true);   // PB-1: the satchel, if carried
    this.last = null;
    this.posedYaw = 0;                                 // LATER 1485 (1a) re-check F1: no old body's yaw under 'world'
    this.aimGoalLatch.reset();                         // LATER 1485 (1a): a new body's goal and aimpoint height
    this.aimpointHeight = null;
    this.held.reset();
    this.raise.reset();
    this.raiseFeed.reset();
    this.rebuild();
  }

  /**
   * NU-12 B1, B2 (research 328 R328.1-R328.4, §1.2-§1.5): the body rebuilt at a spawn, as the original rebuilds it at a
   * round's start, a respawn and the next match (`FUN_00598b90` -> `FUN_00599b60` D:L455158 -> `FUN_00553ea0`
   * D:L455663): a new animation stack (`FUN_0028edd0` D:L419420) whose first play is `Stand` in state 0 with the push's
   * blend timer zeroed (`FUN_0058c350` D:L447984-447993, `FUN_0058c600` D:L448130-448131; the second timer `+0x10d0`
   * D:L419725) -- so nothing of the last pose is frozen or blended (`SPAWN_FIRST_POSE_READING`, *note only*: `'stand at
   * once'`); the raise at rest -- the envelope at `seal+0x1160` cleared (`FUN_00286d70(param_1 + 0x458)` D:L419499),
   * the state at `+0xf74` set down (`param_1[0x3dd] = 2` D:L419662), the offsets `./weaponRaise` names (was: "D:L419710",
   * whose `FUN_005dffc0` sets the envelope's times only; then "D:L419534-419537, `FUN_00598280`", the action offer's
   * words and the controller's constructor -- the re-review's N2), no dance, no reload or fire layer under way. The page's animator is made again
   * over the same body and clips (`rebuild`, as `setBody` does), the firearm in the hand kept (the own kit's `spawnKit`
   * sets the rifle at the spawn event, before this; a copy's follows its snapshot), the pose layers laid from outside
   * kept (their owners reset theirs: `./remotePlayers` stops the binoculars and the hands). Was: the animator kept across the spawn,
   * the last pose -- a corpse's key, a crouch or prone idle -- eased into `seal_stand` over its 0.5 s `BlendTime`.
   */
  respawn(): void {
    this.stopVictory();
    this.held.reset();
    this.raise.reset();
    this.raiseFeed.reset();
    this.seenAction = null;
    this.wasAirborne = false;
    this.deadFor = 0;
    this.corpseGone = false;
    this.droppedHeld.clear();                         // OBF-15: the new body hangs its weapons again
    this.poseMounts = null;
    // BODY-SHADE: the rebuilt body's term starts again (research 328 R328.1) -- unless this spawn's first step has already
    // started it (`onLogicTick`, the walk stepping before this frame).
    const spawn = this.tickWalk?.spawns?.();
    if (spawn === undefined || spawn !== this.shadeSpawn || spawn === this.spawnsSeen) this.restartShade();
    this.shadeSpawn = spawn;
    this.rebuild();
  }

  /**
   * RSP-6 (research 351 §3): the current body's existing corpse timer has hidden it. This reads the same state as
   * `updateView`; it neither advances the timer nor claims partial model alpha. With no body, expiry is unavailable.
   */
  ownCorpseExpired(): boolean { return this.body !== null && this.corpseGone; }

  /** NU-12 B1: the walk's spawns last seen (`WalkMode.spawns`), null before the first frame that told them. */
  private spawnsSeen: number | null = null;

  /**
   * WEAPON: the map's held weapon (`WorldView.weapon`, the M4A1 SD) hung on the hand's `rifle` node at its grip, and
   * its named points (`LoadedMap.weapon.points`) for the muzzle. Null takes it off.
   */
  setWeapon(object: Object3D | null, points: readonly WeaponPoint[]): void {
    if (this.weapon !== object) { this.weapon?.removeFromParent(); releaseRenderObjects(this.weapon); }   // LATER 922: the replaced copy's render objects
    this.weapon = object;
    this.muzzleAt = object ? muzzlePoint(points) : null;
    this.launchAt = object ? launchPoint(points) : null;
    this.aimpointAt = object ? aimpointOf(points) : null;
    this.hangHeld(object);
  }

  /**
   * OBF-15 (OBF.R9; `FUN_0059f730` D:L458419-458432): the page's own death dropped this weapon (`./drops` `ownDropped`):
   * its dead body no longer draws it -- the room's drop is the one rifle seen. The respawn hangs it again.
   */
  dropHeld(item: 'rifle' | 'pistol'): void {
    this.droppedHeld.add(item);
  }

  /** WEAPON: the map's sidearm (`WorldView.sidearm`, the kit's Mark 23) and its points; it rides its mount (`./kit`). */
  setSidearm(object: Object3D | null, points: readonly WeaponPoint[]): void {
    if (this.sidearm !== object) { this.sidearm?.removeFromParent(); releaseRenderObjects(this.sidearm); }   // LATER 922
    this.sidearm = object;
    this.sidearmMuzzle = object ? muzzlePoint(points) : null;
    this.sidearmAimpoint = object ? aimpointOf(points) : null;
    this.hangHeld(object);
  }

  /**
   * WEAPON: the firearm the anim set uses (`m_item`: `Animator.setWeapon`, the pistol's versions of the clips) and the
   * Fire set's and the reload's versions (`./weaponPose`).
   */
  /** Research 442: a round of the page's own fired -- the body's recoil value takes the weapon's `RecoilPct` (`FUN_0057d510`). */
  recoilShot(recoilPct: number): void {
    this.recoil.add(recoilPct);
  }

  setItem(item: Firearm): void {
    if (item !== this.item) this.raiseFeed.firearmChanged();   // NU-8a B1: a copy's hand is the new firearm's
    this.item = item;
    this.animator?.setWeapon(item);
    if (this.weaponPose) this.weaponPose.item = item;
  }

  /** WEAPON: where each weapon rides this frame (`Kit.state().mounts`). */
  setMounts(mounts: { rifle: Mount; pistol: Mount }): void {
    this.mounts = { ...mounts };
  }

  /**
   * Where each weapon is drawn: the kit's mounts, with what the traversal pose drawn has set over them -- the turret's
   * mount clip stows the weapon in the hand at its phase and the release hands it back (`TraversalPose.mounts`,
   * `./net/emplacement` `turretStow`, TURRET_HELD_WEAPON_READING; research 215 s7.3): the own body and every other alike,
   * a welcome's too. *Was* (PB-2b): the kit's alone, the rifle node drawn in the hold where the mount clip left it.
   * LATER 2116: and, while a launcher is in the hand, the launcher raise's own stow (`launcherMounts`, `./heldItem`
   * `launcherStow`): the firearm on its carry or in its holster once the raise's callback has fired, back at the lower's.
   */
  private drawnMounts(): { rifle: Mount; pistol: Mount } {
    const over = this.poseMounts, stow = this.launcherMounts;
    if (!over && !stow) return this.mounts;
    const out = { ...this.mounts };
    if (stow) Object.assign(out, stow);
    if (over) Object.assign(out, over);
    return out;
  }
  /**
   * LATER 2116: the launcher raise's stow over the kit's mounts as the last frame drew it, or null with no launcher in the
   * hand (`frame`: from the raise through the still lower's clip to its end, `launcherInHand`).
   */
  private launcherMounts: { rifle?: Mount; pistol?: Mount } | null = null;
  /** LATER 2397: a launcher in this body's hand this frame -- the launcher's set (`frame`'s `launcherSet`). */
  private launcherInHand = false;

  /** `FUN_005a82e0`: faster than 20 units a second (`|v|^2 > 400`) is the moving reload -- the room's test (`./reloadClip`). */
  private movingForReload(): boolean {
    const v = this.last;
    return v !== null && reloadMoving(v.vx, v.vy, v.vz);
  }

  private hangHeld(object: Object3D | null): void {
    if (!object) return;
    object.matrixAutoUpdate = false;
    object.visible = false;
    this.body?.group.add(object);
  }

  /**
   * The weapons on their mounts in the body's frame; hidden before the first play. LATER 2116: drawn while a launcher is
   * up too -- in the hand until the raise's callback, then on its carry or in its holster (`drawnMounts`); was: hidden
   * while stowed in the hand (`stowed`), the whole time the launcher was up.
   */
  private placeHeld(): void {
    const skeleton = this.skeleton;
    const played = this.last !== null && this.animator !== null && skeleton !== null;
    const carries = (this.loaded?.carries ?? null) as Carries | null;
    for (const [item, object] of [['rifle', this.weapon], ['pistol', this.sidearm]] as const) {
      if (!object) continue;
      const mount = this.drawnMounts()[item];
      const m = this.held.place(item, played ? mountMatrix(skeleton!, item, mount, carries, this.animator!.heldLocal(item)) : null);
      object.visible = m !== null && !(this.ownDead && this.droppedHeld.has(item));   // OBF-15
      if (m) { object.matrix.fromArray(m); object.matrixWorldNeedsUpdate = true; }
    }
  }

  /** WEAPON: where the trigger and the aim are read from each frame (the page wires `Fire` and the walk's view). */
  setWeaponInput(read: () => WeaponInput): void {
    this.weaponInput = read;
  }

  /** LATER 180 (research 215 s8.3): the raise's times for the slot in the hand (`WeaponRaise.setTimes`). */
  setRaiseTimes(times: RaiseTimes): void {
    this.raise.setTimes(times);
  }

  /**
   * NU-8a B1 (research 326 §6 B1): what the page's own kit's hand tells the rifle's raise each frame (`./matchThrow`: a
   * hand grenade up, its wind-up, a placing's trigger). Never set, the body is a copy whose hand the raise infers from its
   * throws (`./weaponRaise` `REMOTE_HAND_RAISE_READING`).
   */
  setItemRaise(read: () => ItemRaise): void {
    this.itemRaise = read;
  }

  /**
   * WEAPON: a round or a reload from `Fire` (`Fire.subscribe`): a reload plays the stance's still clip, or the moving
   * overlay when the body is over 20 a second as it starts (`FUN_005a82e0` 462821: the same test `reloadSeconds` just
   * answered `Fire` with; research 150). Its end lets a clip at its last key finish its cross-fade; a cut-short one stops.
   */
  /**
   * PF-18 (ruling PF.R37; research 218 §2): the reload clip's cut since the last call (`./weaponPose` `takeReloadCut`),
   * for `Fire`'s lock (`FireSource.reloadCut`: the fire held to the carried overlay's last key, or freed at the cut).
   */
  takeReloadCut(): ReloadCutNote | null {
    return this.weaponPose?.takeReloadCut() ?? null;
  }

  weaponEvent(e: FireEvent): void {
    if (e.type === 'reloadStart') this.weaponPose?.startReload(this.stance, e.seconds, e.family ?? null, this.movingForReload());
    // M4: the bolt's or the pump's after-shot clip plays on the reload's layer (`FUN_005a82e0(body, 1)`).
    else if (e.type === 'afterShot') this.weaponPose?.startReload(this.stance, e.seconds, e.family, this.movingForReload());
    else if (e.type === 'reloadEnd') {
      if (e.kept) this.weaponPose?.keepReload();                 // LATER 530: the take's cut, kept for its refusal
      this.weaponPose?.stopReload(e.completed);
    } else if (e.type === 'reloadResume') this.weaponPose?.resumeReload(e.wait);   // LATER 530: the refused take's clip back, run on by the wait
  }

  /**
   * REMOTE-RELOAD (`./netPage` REMOTE_RELOAD_MOTION_READING): another body's reload, heard from the room's take
   * (`RemotePlayers.reload`), starts its reload clip as `weaponEvent`'s `reloadStart` does the page's own -- the
   * `stance` the room's posture at the take (null: this play's own), `moving` the room's (`reloadMoving` at the take),
   * `family` the room's clip family (null: the item's), `seconds` the room's clip length. The copy's stick cuts a still
   * one in `frame` (`reloadCut` on its replicated stick) and the clip runs out on its own clock. `startAt` (RELOAD-HITPOSE
   * F1): the seconds its clock starts run on by -- the drawn ticks past the tick it was heard under (`./remotePlayers`
   * `frame`), so its phase is the drawn clock's, as the room's poser is judged at the drawn tick; 0 when none.
   */
  remoteReload(stance: ReloadStance | null, seconds: number, family: ReloadItem | null, moving: boolean, startAt = 0): void {
    this.weaponPose?.startReload(stance ?? this.stance, seconds, family, moving, startAt);
  }

  /**
   * LATER 810 (`./remoteAfterShot` REMOTE_AFTER_SHOT_READING): another body's bolt or pump, as `weaponEvent`'s `afterShot`
   * plays the page's own -- the copy's own stance and speed at that moment (`FUN_005ae000(body, 1)`), the clip's own length.
   * `since`: the seconds from the shot. No clip over a counted reload begun since then, as the original refuses it
   * (`WeaponPose.reloadBegunWithin`); the sound is the caller's and plays all the same.
   */
  remoteAfterShot(family: ReloadItem, reloadTime: number, since: number): void {
    if (this.weaponPose?.reloadBegunWithin(since) === true) return;
    const seconds = this.reloadSeconds(family, reloadTime);
    if (seconds !== null) this.weaponPose?.startReload(this.stance, seconds, family, this.movingForReload());
  }

  /**
   * REMOTE-RELOAD (the review's F1): a reaction on the copy ends its reload clip as the page's own ends there. `death`:
   * any clip -- the body is gone. `flinch`: only the still clip crouched or prone (`WeaponPose.stillHeld`), the one the
   * page's own reload holds the mover to and its flinch ends (`./fire` `reloadEndOfBody`, family 'reload'; the room keeps
   * the lock); a standing still clip and the moving overlay play on. (A knock's clearing of the moving overlay and the
   * stack, `FUN_0057e770` D:L440992-440998, is not wired for another body: LATER 811.)
   */
  stopRemoteReload(why: 'death' | 'flinch'): void {
    if (why === 'flinch' && this.weaponPose?.stillHeld() !== true) return;
    this.weaponPose?.stopReload();
  }

  /**
   * WEAPON: the reload's length for the stance the SEAL is in and whether it moves -- the reload clip's `playback`
   * (`./weaponPose`) of the clip `family` (M4: the class's, `./reloadClip`), or the record's `ReloadTime` still -- or
   * null without the clips (`Fire` keeps its own estimate then).
   */
  reloadSeconds(family: ReloadItem | null = null, reloadTime = 0): number | null {
    return this.weaponPose?.reloadSeconds(this.stance, this.movingForReload(), family, reloadTime) ?? null;
  }

  /**
   * L50 fold (the fable review's F1; `./fire` `FireSource.reloadCounted`): whether IsReloading counts the clip `family`
   * pushes now -- `FUN_005a82e0`'s pick for the stance and the speed (`reloadSeconds`' own: `./reloadClip` `reloadClip`)
   * tested against `FUN_005a7ab0`'s lists (`isReloadingClip`: the shotgun's moving reload and pump read no).
   */
  reloadCounted(family: ReloadItem | null = null): boolean {
    return isReloadingClip(reloadClip(this.stance, this.movingForReload(), family ?? this.item));
  }

  /**
   * M4: the posed primary's `firepoint_203` in the world, as `muzzle` poses the `firepoint` -- null when the model names
   * none (`./fire` `FIREPOINT_203_READING`), with the pistol in hand, or before a pose.
   */
  launchPoint(): [number, number, number] | null {
    const last = this.last, skeleton = this.skeleton, at = this.launchAt, object = this.weapon;
    if (this.item === 'pistol' || !last || !skeleton || !at || !object || !this.animator || this.drawnMounts().rifle !== 'hand') return null;
    if (skeleton.indexOf('rifle') < 0 || !this.held.placed('rifle')) return null;
    const p = transformPoint(Float32Array.from(object.matrix.elements), at[0], at[1], at[2]);
    return p ? actorToWorld(last.feet, last.yaw, this.unbent(p, 'rifle')) : null;
  }

  /**
   * WEAPON: the posed weapon's `firepoint` in the world (`./heldItem`), or null with no body, weapon or play yet: the
   * weapon as it is drawn (its mount's matrix, at once after a swap: `HeldMounts`), so a round leaves the muzzle seen.
   */
  muzzle(): [number, number, number] | null {
    const last = this.last, skeleton = this.skeleton;
    const pistol = this.item === 'pistol';
    const at = pistol ? this.sidearmMuzzle : this.muzzleAt, object = pistol ? this.sidearm : this.weapon;
    if (!last || !skeleton || !at || !object || !this.animator || this.drawnMounts()[this.item] !== 'hand') return null;
    if (skeleton.indexOf(this.item) < 0 || !this.held.placed(this.item)) return null;
    const p = transformPoint(Float32Array.from(object.matrix.elements), at[0], at[1], at[2]);
    return p ? actorToWorld(last.feet, last.yaw, this.unbent(p, this.item)) : null;
  }

  /**
   * LATER 1485 (1a), an instrument with no verdict (`./aimSettle`): `m_aim_dir` -- the held weapon node's posed +X in the
   * world, as AimWeapon (`FUN_005ae4b0`) forms it each update -- for the hand's fire class (the rifle 1, the sidearm 2),
   * or null with no body, weapon or play, or the weapon not in the hand (as `muzzle()`). The launcher's class 4 rides
   * its own node (`launcherNode`) and is not read here (named). Read only: nothing the page or the room decides uses it.
   * One update old (`AimDirLag`): AimWeapon reads the matrices in the body's PreTick, before the update poses the body
   * (RAISE-POSE v2: the pose of row n is `m_aim_dir` of row n+1), so this is the pose the LAST update left.
   */
  aimDir(): [number, number, number] | null {
    // The 1485 review's F2: the lag holds the body-frame vector (`AIM_DIR_FRAME_READING`), turned by the yaw at the read.
    const v = this.aimLag.value, last = this.last;
    if (!v || !last) return null;
    return AIM_DIR_FRAME_READING === 'body' ? actorToWorld([0, 0, 0], last.yaw, v) : v;
  }

  /**
   * The held weapon node's +X as the matrices stand now (`aimDir`'s source, latched at an update's start): in the body's
   * frame (`AIM_DIR_FRAME_READING` 'body'); 'world' would turn it by the yaw that posed it, kept as `posedYaw`.
   */
  private posedAimDir(): [number, number, number] | null {
    const last = this.last, skeleton = this.skeleton;
    const pistol = this.item === 'pistol';
    const object = pistol ? this.sidearm : this.weapon;
    if (!last || !skeleton || !object || !this.animator || this.drawnMounts()[this.item] !== 'hand') return null;
    if (skeleton.indexOf(this.item) < 0 || !this.held.placed(this.item)) return null;
    const local = aimDirOf(object.matrix.elements, pistol ? 2 : 1);
    return AIM_DIR_FRAME_READING === 'body' ? local : actorToWorld([0, 0, 0], this.posedYaw, local);
  }

  /**
   * LATER 1485 (1a), an instrument with no verdict (`./aimSettle` `aimGoalOf`): `m_aim_goal` in the world -- the goal
   * UpdateAimDir (r0004 `FUN_005e6690`) forms each update toward the camera's aim point, clamped by CalcAimGoal
   * (`FUN_005e6dd0`, `./throwAim` `coneHold`), held in the body's frame and turned by the yaw at the read as `aimDir()`.
   * Null before a point was handed or with no play. Read only: nothing the page or the room decides uses it.
   */
  aimGoal(): [number, number, number] | null {
    const g = this.aimGoalLatch.value, last = this.last;
    if (!g || !last) return null;
    return AIM_DIR_FRAME_READING === 'body' ? actorToWorld([0, 0, 0], last.yaw, g) : g;
  }

  /** LATER 1485 (1a): HandleFireWeapon's dot (r0004 `FUN_005e6660`, D4:L517236) of `aimDir()` and `aimGoal()`, or null. Read only. */
  aimDot(): number | null {
    const d = this.aimDir(), g = this.aimGoal();
    return d && g ? aimDot(d, g) : null;
  }

  /**
   * LATER 1485 (1a): the camera's aim point the goal is formed toward (+0x1464, CheckDIShoot r0004 `FUN_005b0370` through
   * SetAimPointW `FUN_005e6cb0` keep 0), asked once an update; null clears it (no goal is formed: the last stays).
   */
  setAimPointSource(read: (() => readonly number[] | null) | null): void {
    this.aimPointSource = read;
  }

  /**
   * LATER 1485 (1a): UpdateAimDir's step (WeaponsTick D4:L536409, before AimWeapon's at D4:L536410): the goal toward the
   * handed point from the body's x / z at the aimpoint's height (`AIMPOINT_NODE_HEIGHT_PLACEHOLDER`: the posed
   * `aimpoint` as the matrices stand at the update's start, else the last posed height, else the stance's constant).
   */
  private formAimGoal(): void {
    const last = this.last;
    if (!last) return;
    const posed = this.posedAimpointHeight();
    if (posed !== null) this.aimpointHeight = posed;
    const height = this.aimpointHeight ?? throwAimOrigin(this.stance).up;
    this.aimGoalLatch.update(this.aimPointSource?.() ?? null, { feet: last.feet, yaw: last.yaw, height }, this.stance);
  }

  /** The held firearm's posed `aimpoint` over the feet (y in the body's frame, the bend taken out as `muzzle()`), or null. */
  private posedAimpointHeight(): number | null {
    const last = this.last, skeleton = this.skeleton;
    const pistol = this.item === 'pistol';
    const at = pistol ? this.sidearmAimpoint : this.aimpointAt, object = pistol ? this.sidearm : this.weapon;
    if (!last || !skeleton || !at || !object || !this.animator || this.drawnMounts()[this.item] !== 'hand') return null;
    if (skeleton.indexOf(this.item) < 0 || !this.held.placed(this.item)) return null;
    const m = object.matrix.elements;
    const p: [number, number, number] = [
      m[0]! * at[0] + m[4]! * at[1] + m[8]! * at[2] + m[12]!,
      m[1]! * at[0] + m[5]! * at[1] + m[9]! * at[2] + m[13]!,
      m[2]! * at[0] + m[6]! * at[1] + m[10]! * at[2] + m[14]!,
    ];
    return this.unbent(p, this.item)[1];
  }

  /** LATER 1485 (1a): the yaw the matrices were last posed at (the 'world' reading's turn; `AIM_DIR_FRAME_READING`). */
  private posedYaw = 0;

  /** Research 442 (B): `muzzle()`'s firepoint on the gun as DRAWN, the recoil bend kept (`WeaponStats.drawnMuzzle`). */
  private drawnMuzzle(): [number, number, number] | null {
    const last = this.last, skeleton = this.skeleton;
    const pistol = this.item === 'pistol';
    const at = pistol ? this.sidearmMuzzle : this.muzzleAt, object = pistol ? this.sidearm : this.weapon;
    if (!last || !skeleton || !at || !object || !this.animator || this.drawnMounts()[this.item] !== 'hand') return null;
    if (skeleton.indexOf(this.item) < 0 || !this.held.placed(this.item)) return null;
    const p = transformPoint(Float32Array.from(object.matrix.elements), at[0], at[1], at[2]);
    return p ? actorToWorld(last.feet, last.yaw, p) : null;
  }

  /**
   * Research 442, the main controller's ruling (B): the recoil bend changes the picture only, so the muzzle and the
   * launch point keep the UNBENT arm chain's (`RECOIL_BEND_MUZZLE_READING`). `p`, a point of the held `item` in the body's
   * frame, rides its hand (`./heldItem` `mountMatrix`: local x the hand's world); it is taken from the bent hand's frame
   * into the unbent hand's, whose world is the chain's locals with each bend taken out (`layBend` undone: the rotation
   * `pre conj(b) pre^-1 q`, `pre` the run's bank laid after the bend on `spinelo`; the translation less `v x offset`).
   * Unchanged with no bend.
   */
  private unbent(p: [number, number, number], item: 'rifle' | 'pistol'): [number, number, number] {
    const st = this.recoilState, last = this.last, sk = this.skeleton;
    if (RECOIL_BEND_MUZZLE_READING || !sk || !last || !(st.value > 0)) return p;
    const rows = bendTable(last.stance ?? (last.crouched ? 'crouch' : 'stand'), st.hand);
    const node = sk.indexOf(item), hand = node >= 0 ? sk.parts[node]!.parent : -1;
    if (!rows || hand < 0) return p;
    const byBone = new Map(rows.map((r) => [r.bone, r] as const));
    const chain: number[] = [];
    for (let i = hand; i >= 0; i = sk.parts[i]!.parent) chain.unshift(i);
    const bank = byBone.has('spinelo') ? (this.animator?.stats().bank ?? 0) : 0;
    let world: Float32Array = sk.modelMatrix;
    for (const i of chain) {
      const local = sk.local[i]!, r = byBone.get(sk.parts[i]!.name);
      let lu = local;
      if (r) {
        const pre = sk.parts[i]!.name === 'spinelo' && bank !== 0 ? [0, 0, Math.sin(bank / 2), Math.cos(bank / 2)] : [0, 0, 0, 1];
        const u = unlayBend(quatOfMatrix(local), [local[12]!, local[13]!, local[14]!], r, st.value, pre);
        lu = partMatrix(u.q, u.t);
      }
      world = multiply(lu, world);
    }
    const inBent = transformPoint(invertAffine(sk.palette()[hand]!), p[0], p[1], p[2]);
    return transformPoint(world, inBent[0], inBent[1], inBent[2]);
  }

  /**
   * ENEMY-RAISE ER-2: the raise state is up -- `FUN_005e0010`'s 1 (`body+0xf74 & 0xef`, D:L494306-494309), the moving bit
   * aside -- which the owning page sends on each command (`./walk` `setRaiseSource`, `Command.raised`) as the original's
   * owner packs it into byte +0x7e every frame (`FUN_002bd640` D:L161978).
   */
  raisedUp(): boolean {
    return this.raise.stats().state === 'up';
  }

  /**
   * LATER 792: the controller's trigger edge `+0x118` as the raise last stepped it (`FUN_00594cf0` D:L453543-453567: 0
   * idle, 2 pressed, 1 held, 3 released), which the kit's swap gate reads (`./matchFirearm` `SWAP_HELD_EDGE_READING`).
   */
  triggerEdge(): TriggerEdge {
    return this.raise.stats().edge;
  }

  /** WEAPON: the hook's `weapon()`. */
  weaponStats(): WeaponStats {
    return {
      held: this.weapon !== null && this.hand !== null, item: this.item, mounts: { ...this.drawnMounts() },
      raise: this.raise.stats(), pose: this.weaponPose?.stats() ?? null, muzzle: this.muzzle(), drawnMuzzle: this.drawnMuzzle(),
    };
  }

  /**
   * WEAPON: shows the gear by its `character.rdr` name -- `Satchel` for the bomb carrier (`HIDDEN_AT_SPAWN`; PB-1: lent to
   * `./bombPage` as the own body's), kept for a body built later; false when no body of this one's has it.
   */
  setGearVisible(name: string, on: boolean): boolean {
    if (on) this.gearShown.add(name); else this.gearShown.delete(name);
    return this.body?.setGearVisible(name, on) ?? false;
  }

  /**
   * PB.R2's goldens: the gear shown beyond the body's own (`setGearVisible`), a copy -- the hook's `ownBody()` reads it.
   * It is the gear asked for, not proven drawn: a body without the named node reports it too (wave 2's review F4).
   */
  shownGear(): string[] {
    return [...this.gearShown];
  }

  /** The source's clips and table (`playFromDisc`), or none: without them the body stands in its bind pose. */
  setClips(clips: PlayClips | null): void {
    this.clips = clips && clips.clips.length ? clips : null;
    this.roots = this.clips ? actionRoots(this.clips.clips) : null;
    this.rootsSent = false;
    this.rebuild();
  }
  /** The action clips' root keys (`actionRoots`), handed to the walk once each time they change (with the table, PF-17). */
  private roots: Map<string, Float32Array> | null = null;
  private rootsSent = false;

  /** HX-2 (research 238 §3): the body's anim set (`./locomotion` `AnimSet`), null the Seal set's; the animator rebuilt over it. */
  setAnimSet(anims: AnimSet | null): void {
    if (anims === this.anims) return;
    this.anims = anims;
    this.rebuild();
  }
  private anims: AnimSet | null = null;

  /** The panel's body switch: the body in fly mode (W2.1's switch, turned). */
  setFlyToggle(on: boolean): void {
    this.flyToggle = on;
  }

  /**
   * One frame: in walk mode the body at the mover's drawn feet, facing the body's yaw, its clip advanced by `dt` and
   * its pose on the bones -- shown in third person, hidden in the scope; in fly mode, once played, the body left standing
   * where the mover was. `camera` is the one the frame is drawn with, for `viewStats`. `real` is the frame's real seconds
   * (PAR-34, `./frameTime`), which only the rifle's lowering countdown counts (`WeaponRaise.frame`); the clips keep `dt`.
   * PAR-91 (research 317 R317.2, §1.8, §5 B3): `ownCorpseS` is how long the page's own dead body is drawn, in real
   * seconds from its death -- `./net/deaths` `corpseShownS(rules, 'own', waiting)`, the mounts' (`OWN_BODY_FADE_READING`:
   * `BODY_FADE_S` in a respawn game, `Infinity` in classic); the default, none. The death is the walk's (`isDead`).
   * NU-11b H2 (research 314 §4.3): `ghost`, the seat a late joiner's ghost (the mounts' `NetPage.ghost()`; never a classic
   * dead player, whose corpse PAR-91 keeps): its own body is not drawn -- the ghost set-up puts the local actor in the
   * death state with its body node's opacity 0, made inactive (`FUN_002b7d60` D:L158634-158638 -> `FUN_00543d50`
   * D:L410437-410441) -- until the round's reload (`FUN_002232a0` D:L75846-75849 -> `FUN_00543b90`); the default, none.
   */
  frame(dt: number, walk: Pick<WalkMode, 'snapshot' | 'view'> & Partial<Pick<WalkMode, 'setPosedRoot' | 'setCameraRoot' | 'mover' | 'setActionRoots' | 'setMotionTable' | 'victoryMotionActive' | 'isDead' | 'spawns' | 'launcherSetOn' | 'corpseSnapshot' | 'setLogicTick'>> & ViewedWalk, camera: Camera, real = dt, ownCorpseS = Infinity, ghost = false): void {
    // NU-12 B1 (research 328 R328.1-R328.2): a spawn of the walk's (`WalkMode.spawns`, counted by its `respawn`) is the
    // original's rebuild of the body: its animation dropped before this frame (`respawn`), so it draws `Stand` alone.
    const spawns = walk.spawns?.();
    if (spawns !== undefined) {
      if (this.spawnsSeen !== null && spawns !== this.spawnsSeen) this.respawn();
      this.spawnsSeen = spawns;
    }
    // PAR-91: the own corpse's clock, the frame's real seconds from the death (PAR-34's, as `RemotePlayers`' `fadeAge`:
    // 0 alive, `real` added each dead frame), and whether it has run out. The material has no opacity
    // (`BODY_FADE_PLACEHOLDER`): the original's 10 s fade (`FUN_00552780` D:L418720-418743, stepped by `FUN_00551ec0`
    // D:L418492-418505) is drawn whole, then hidden; the respawn's frame (alive) draws it again.
    const dead = walk.isDead?.() === true;
    this.ownDead = dead;                                 // OBF-15: the dropped weapons drawn off while dead
    this.deadFor = dead ? this.deadFor + real : 0;
    this.corpseGone = dead && this.deadFor >= ownCorpseS;
    this.ghost = ghost;                                  // NU-11b H2: a ghost's own body unseen
    if (this.victoryPending) {
      const p = this.victoryPending; p.elapsed += dt;
      this.startVictory(p.serial, p.clip, p.elapsed);
    }
    if (!this.rootsSent && walk.setActionRoots) {
      walk.setActionRoots(this.roots);
      setTurnStepClips(this.clips?.clips ?? null);           // R4P-301: the foot plant's leg, from the play's own clips
      walk.setMotionTable?.(this.clips?.table ? new Map(this.clips.table) : null);   // PF-17: `WalkMode.fireAllowed`'s NoFire
      this.rootsSent = true;
    }
    // CAMERA-ROOT (`./net/cameraRoot`): the walk's command-clocked root pose, on this body's own skeleton, clips and anim
    // set -- handed when they change (`rebuild` asks again); none without a skeleton or clips. A respawn's rebuild over the
    // same three hands nothing: the walk made the life's root at its own respawn and stepped it through the replay, as the
    // room's was stepped, and a fresh factory would replace it with an unstepped one (the fresh review's finding 4).
    if (!this.cameraRootSent && walk.setCameraRoot) {
      const sk = this.skeleton, clips = this.clips, anims = this.anims, was = this.cameraRootFor;
      if (!was || was.sk !== sk || was.clips !== clips || was.anims !== anims) {
        const table = clips?.table ? new Map(clips.table) : null;
        walk.setCameraRoot(sk && clips ? () => new CameraRoot(sk, clips.clips, table, anims ?? undefined) : null);
        this.cameraRootFor = { sk, clips, anims };
      }
      this.cameraRootSent = true;
    }
    this.followTicks(walk);                              // BODY-SHADE: the fallback; the pages wired it already
    // OWN-CORPSE-WATCH (research 317 §1.4, R317.1): off the view -- a classic dead player's teammate view, the walk's fly
    // mode -- the own corpse still lies where it fell, in its death clip (`WalkMode.corpseSnapshot`), and is drawn as on
    // the death camera, under the same corpse rules (`corpseGone`, `ghost`); the frame stays the fly camera's (`kind`).
    const walked = walk.snapshot();
    const snap = walked ?? (dead ? walk.corpseSnapshot?.() ?? null : null);
    this.kind = walked === null ? 'fly' : walk.view() === 'scope' ? 'scope' : 'third';
    this.corpseOffView = walked === null && snap !== null;
    if (!snap) this.unseen();                            // BODY-SHADE
    // WEAPON: the rifle's raise from the trigger and the aim while walking. In fly mode the body left standing keeps
    // the rifle where the play left it (the raise does not tick) and a reload stops.
    if (snap) {
      this.stance = snap.stance;
      // NU-8a B1: a throw's release is its hold's start, the hand the own kit's or a copy's inferred (`RaiseFeed`).
      const w = this.raise.frame(dt, this.raiseFeed.input(snap, this.item === 'pistol', this.weaponInput(), this.itemRaise?.() ?? null), real);
      // LATER 203: under the launcher's set (`DAT_0044d408`: the launcher up, the rifle stowed here, and through the still
      // lower's clip to its end -- `WalkMode.launcherSetOn`, the review's F1): no Fire layer (`FUN_0057a330` D:L438829
      // asks the set is not the launcher's) and the aim's weight 1.0 (D:L439153-439154).
      const launcherSet = this.stowed || walk.launcherSetOn?.() === true;
      this.launcherInHand = launcherSet;                          // LATER 2397: the launcher's node under the hand
      this.animator?.setLauncherSet(launcherSet);                 // LATER 504: the set's own rows drawn (`seal_launcher`)
      if (this.weaponPose) this.weaponPose.fireWeight = launcherSet ? 0 : w;
      // The stick or the turn past 0.1 cuts a still reload clip (FUN_00550ef0 418182-418185; research 150 §2).
      this.weaponPose?.step(dt, reloadCut(snap), snap.airborne);   // PAR-79: the fall covers a still clip in the air
      // MOTION: the same weight scales the aim's twist and lets the head look run when 0 (FUN_0057a330 439152-439193).
      this.aimWeight = launcherSet ? 1 : w;                      // LATER 203: 1.0 under the launcher set
    } else { this.weaponPose?.stopReload(); this.raiseFeed.reset(); }
    if (this.victory) {
      this.victory.elapsed += dt;
      // Cut as the mover cuts it (the stick or the turn past 0.1: `reloadCut`'s test), at its end, or -- the page's own body
      // -- when its mover's dance is gone (`WalkMode.victoryMotionActive`: an action, a hold, a death took the stack).
      if (!snap || reloadCut(snap) || this.victory.elapsed >= this.victory.seconds || walk.victoryMotionActive?.() === false) this.stopVictory();
    }
    const dance = this.victory;
    this.poseMounts = dance ? null : snap?.traversal?.mounts ?? null;      // PB-2b's rework: the turret's stow
    this.bodyFrame(dt, snap, dance, walk);
    // LATER 2116: the launcher raise's stow on the play this frame drew (`./heldItem` `launcherStow`).
    this.launcherMounts = this.launcherInHand ? this.launcherStowOf() : null;
    // The rifle rides the clips' `rifle` node: in W2.1's bind pose, never played, the hand holds nothing.
    this.placeHeld();
    if (snap) this.moverEvents(snap, walk.mover?.() ?? null);
    // FUN_0029a950 reads the posed root: the walk's camera stands on it from its next tick.
    walk.setPosedRoot?.(snap && this.animator ? this.animator.rootY() : null);
    this.drawn = camera;
  }

  /**
   * Listens to the play mode's events (`PlayEvent`): the clips' callbacks and footfalls, the plays started, the take-offs
   * and the landings. Returns the unsubscribe. The listeners outlive a new map's body and clips.
   */
  /**
   * A launcher up (true, `./matchThrow`; another body's through its still lower, `./remotePlayers`) or not; an item up
   * leaves the firearm (research 85 s8.1). LATER 2116: where the firearm is drawn meanwhile is the raise's stow
   * (`drawnMounts`); was: the firearm hidden while this was on.
   */
  setRifleStowed(on: boolean): void {
    this.stowed = on;
  }

  /** LATER 2116: the stow of the firearm the launcher was raised from, on the play drawn now (`./heldItem` `launcherStow`). */
  private launcherStowOf(): { rifle?: Mount; pistol?: Mount } {
    const hand: 0 | 1 = this.item === 'pistol' ? 1 : 0;
    const drawn = this.animator?.drawnPlay() ?? null;
    const raise = hand === 1 ? SEAL_ANIMS.pistolToLauncher : SEAL_ANIMS.rifleToLauncher;
    return launcherStow(hand, drawn !== null && drawn.clip === raise, drawn?.phase ?? 0, drawn?.backwards ?? false);
  }

  /** GRENADES: a pose layer over the clips after the weapon's (the throw's clip, `./throwPose`); kept on a rebuild. */
  addPoseLayer(layer: PoseLayer): void {
    this.extraLayers.push(layer);
    this.animator?.addPoseLayer(layer);
  }

  /** GRENADES: the source's clips by name and their `motion.rdr` table, or null before the pack is in. */
  motionSource(): { clips: ReadonlyMap<string, MotionClip>; table: MotionTable | null } | null {
    if (!this.clips) return null;
    return { clips: new Map(this.clips.clips.map((c) => [c.name, c])), table: this.clips.table ? new Map(this.clips.table) : null };
  }

  /**
   * LATER 2397 (a reading, pending review): the launcher's own node under `rhand` (`./heldItem` `LAUNCHER_ITEM`; the raise
   * re-parents the body's `launcher` node there, `FUN_005a6d30` D:L462120-462126), where a raised LAW or RPG-7 rides --
   * the own body's (`./rocket`, `./matchThrow`) and another's (`./remotePlayers` `placeLauncher`), each body its own node.
   * The skeleton's third held node, posed by `setPose` as the animator leaves it: the clip's own `launcher` track, else the
   * `launcher` gear's place (`./animator`). Was (GRENADES, then M7): the `rifle` prop (`HELD_ITEM`), which follows the
   * launcher clips' `rifle` track -- a raised launcher drawn 6.301 u from the hand (LAUNCHERS-RED, a rendered run) where
   * the original's sits 1.534 u from it (LAUNCHERS-3P-r0004). The grenade's hand is `itemNode`.
   */
  heldNode(): Group | null {
    return this.launcherHand;
  }
  private launcherHand: Group | null = null;

  /**
   * M7 (research 94 §C8): the `launcher` node as the body's set-up hangs it on `spinehi` (`CZSealBody_AddWeapon`'s caller,
   * L419672-419687), where a carried LAW or RPG-7 rides (`./rocket`, `./remotePlayers`), the model at the `launcher`
   * gear's offset (`./launcherHang`; `REMOTE_LAUNCHER_MOUNT_READING`). Made on first ask, one a body -- after the held
   * nodes' props, so `setPose` never poses it: it sits at the bone's origin, the offset on the model alone. No clip tracks
   * it there (research 270: the idle, walk and run clips carry no `launcher` track; was `HOLSTER_TRACK_READING`, "the
   * clips' own track is not played on it", answered LATER 2397: raised, the node is `heldNode`'s and its track is played).
   */
  launcherNode(): Group | null {
    if (!this.launcher && this.body && this.skeleton) this.launcher = this.body.addProp('launcher', 'spinehi');
    return this.launcher;
  }
  private launcher: Group | null = null;

  /**
   * The equipment's hand (research 85 s8.1): the `grenade` node the body's set-up makes for class 3 -- the hand grenades
   * and the charges -- under `rhand` (`FUN_00553290`, D:L419036-419038: `FUN_00316e30`'s new node, no matrix set: the
   * hand's own frame, `ITEM_NODE_LOCAL_READING`), where the grenade, the claymore, the PMN, C4 and the Detonator ride
   * while they are up. No clip carries a `grenade` track: it sits at the bone's origin. Made on first ask, one a body.
   */
  itemNode(): Group | null {
    if (!this.itemProp && this.body && this.skeleton) this.itemProp = this.body.addProp(ITEM_NODE.name, ITEM_NODE.parent);
    return this.itemProp;
  }
  private itemProp: Group | null = null;

  /**
   * GRENADES: a point in a posed part's own frame (`rhand`, `lhand`, the held item's node), in the world -- null with no
   * body, no clips or before the first play. `CZKit_TickExplosives` releases a grenade from the hand's (2, 0, 0).
   */
  partPoint(name: string, p: Pnt3D): [number, number, number] | null {
    const last = this.last, skeleton = this.skeleton;
    if (!last || !skeleton || !this.animator) return null;
    const i = skeleton.indexOf(name);
    if (i < 0) return null;
    const at = transformPoint(skeleton.world[i]!, p[0], p[1], p[2]);
    return actorToWorld(last.feet, last.yaw, [at[0], at[1], at[2]]);
  }

  /** A point of the actor's own frame, in the world: at the feet and the facing `partPoint` reads. Null before a play. */
  actorPoint(at: readonly [number, number, number]): [number, number, number] | null {
    return this.last ? actorToWorld(this.last.feet, this.last.yaw, [at[0], at[1], at[2]]) : null;
  }

  /**
   * LATER 1428's page half: a moment of the body's clip that a picture passes and something must be read at -- the throw's
   * hand opening (`./throwPose`). Null: none.
   */
  setPoseMoment(moment: PoseMoment | null): void { this.poseMoment = moment; }
  private poseMoment: PoseMoment | null = null;

  /**
   * The body's step of one picture. In the one that passes the moment it stops there first, the parts read as they stand
   * posed, then runs on to the picture's own time: the same step in two, the picture drawn the same. The parts are read
   * with the head ahead (`MoverSnapshot.headAhead`): the page's glances bend the spine and would carry the hand along.
   */
  private stepBody(animator: Animator, dt: number, mover: MoverSnapshot): void {
    const m = this.poseMoment, past = m?.past() ?? null, skeleton = this.skeleton;
    if (!m || past === null || !skeleton) { animator.step(dt, mover); return; }
    const rest = Math.min(dt, past);
    m.hold(true);
    animator.step(dt - rest, { ...mover, headAhead: true });
    m.take((part, p) => {
      const i = skeleton.indexOf(part), at = i < 0 ? null : transformPoint(skeleton.world[i]!, p[0], p[1], p[2]);
      return at && [at[0]!, at[1]!, at[2]!];
    });
    m.hold(false);
    animator.step(rest, mover);
  }

  onEvent(listener: (e: PlayEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: PlayEvent): void {
    for (const l of this.listeners) l(e);
  }

  /** The mover's take-offs and landings, each once, from the snapshot's action and the hook's landing record. */
  private moverEvents(snap: MoverSnapshot, mover: ReturnType<WalkMode['mover']>): void {
    const a = snap.action ?? null;
    if (a && (a.name === 'jump' || a.name === 'launch') && (this.seenAction?.serial !== a.serial)) {
      this.emit({ kind: 'takeoff', running: a.name === 'launch' });
    }
    if (this.wasAirborne && !snap.airborne) {
      const landing = mover?.landing ?? null;
      this.emit({ kind: 'land', speed: landing?.speed ?? 0, clip: landing?.clip ?? null, cls: landing?.cls ?? 0 });
    }
    this.seenAction = a && { name: a.name, serial: a.serial };
    this.wasAirborne = snap.airborne;
  }

  /** An animator event to the page's listeners, a footfall with its foot's world point. */
  private relay(e: AnimEvent): void {
    if (e.kind !== 'footfall') { this.emit(e); return; }
    const part = this.skeleton?.indexOf(e.foot === 'left' ? 'lfoot' : 'rfoot') ?? -1;
    const m = part >= 0 ? this.skeleton!.palette()[part] : undefined;
    const last = this.last;
    this.emit({ ...e, position: m && last ? actorToWorld(last.feet, last.yaw, [m[12]!, m[13]!, m[14]!]) : null });
  }

  /** What the clips are doing: the hook's `stats().anim`; null with no body, no clips, or before the first play. */
  animStats(): AnimStats | null {
    return this.animator && this.last ? this.animator.stats() : null;
  }

  /** The camera drawing the frame, for the hook's `stats().view`. */
  viewStats(): ViewStats {
    const drawn = this.drawn;
    return { kind: this.kind, pose: drawn ? poseOf(drawn) : { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 } };
  }

  /** The posed root's height over the feet (the clip's), or null before the first play. */
  rootY(): number | null {
    return this.animator && this.last ? this.animator.rootY() : null;
  }

  /** The body's eyes in the world through its pose (`eyePoint`), or null with no body, no eye gear or no play yet. */
  eyeWorld(): [number, number, number] | null {
    const palette = this.skeleton?.palette(), last = this.last;
    const eye = palette && this.loaded && last ? eyePoint(this.loaded, palette) : null;
    return eye && last ? actorToWorld(last.feet, last.yaw, eye) : null;
  }

  /**
   * HIT-POSE (research 217 s3.6): the body's hit volumes as it is drawn this frame -- its skeleton's pose as bone boxes
   * (`./net/hitVolumes` `posedBoxes`: the animator's, its root tilt and its lean in it; BONE-BOXES, research 398 s1)
   * placed where the body is drawn (`drawnFeet`, else `feet`) at its yaw, as the room places its own live pose's
   * (`placedVolumes`). Null with no body, no clips or no play yet. The page's aim only: it decides nothing.
   */
  drawnBody(): HitBody | null {
    const last = this.last;
    if (!this.animator || !this.skeleton || !last) return null;
    // PAGE-AIM-ALLOC (a browser adaptation: no value of the game's changes): `placedVolumes(feet, yaw,
    // posedBoxes(skeleton))` kept -- one owned box set, its bounds and one body, refreshed in place on the first ask after
    // anything that writes the skeleton's pose or the placement (`hitStale`: `bodyFrame`, `rebuild`), so every ask between
    // two such writes answers what the per-ask build answered. Shared: valid only until the next pose/placement update;
    // callers read it synchronously and never write it.
    if (this.hitStale) {
      const body = this.hitBody;
      body.boxes = refreshBoxes(this.skeleton, this.hitBoxes);
      body.feet = last.drawnFeet ?? last.feet;
      body.yaw = last.yaw;
      this.hitStale = false;
    }
    return this.hitBody;
  }
  /** PAGE-AIM-ALLOC: `drawnBody`'s owned boxes and body, and whether a pose or a placement was written since its refresh. */
  private readonly hitBoxes = ownedBoxes();
  private readonly hitBody: { feet: readonly number[]; yaw: number; boxes: readonly BoneBox[] | null; caps: null } = { feet: [0, 0, 0], yaw: 0, boxes: null, caps: null };
  private hitStale = true;

  /**
   * SIGHT-POINTS (LATER 793; research 321 s4.1.1 point 8, s7.5; reading, pending review): the body's skeleton node
   * `name` in the world through its pose -- the node's origin up its parent chain (the palette, model space: as
   * `FUN_002869d0` D:L130737-130766 with a null offset) put in the world at the simulated feet and yaw (as `eyeWorld`;
   * `FUN_00308640(body+0x28, p, 1)`, translation included). `head` is the perception sight query's start, the observer's
   * slot +0x34 (`FUN_005a31c0` D:L460165-460171, body+0x308). Null with no body, no such node or no play yet.
   */
  nodeWorld(name: string): [number, number, number] | null {
    const i = this.skeleton?.indexOf(name) ?? -1, last = this.last;
    const m = i >= 0 ? this.skeleton!.palette()[i] : undefined;
    return m && last ? actorToWorld(last.feet, last.yaw, [m[12]!, m[13]!, m[14]!]) : null;
  }

  /** BODY-SHADE: the writes of one drawn frame off the walk's steps (`./bodyShade` `ViewFrames`): `feet`, this frame's. */
  private viewShade(dt: number, feet: readonly [number, number, number], viewed: ViewedWalk): void {
    const ends = this.tickWalk ? NO_FRAMES : this.viewFrames.step(dt, viewed.drawnTick?.());
    if (!ends && !this.shadeFirst) { this.bodyShade = new AiBodyShade(); this.shadeFirst = true; }   // the view went back or jumped
    if (this.shadeFirst || !ends) { this.shadeSpawn = this.tickWalk?.spawns?.(); this.shadeTick(feet); return; }
    for (const k of ends) this.shadeTick(viewed.placeAt?.(k) ?? this.viewFrames.onLine(k, this.lastFeet, feet));
    if (!this.tickWalk) this.viewFrames.keep(this.lastFeet, feet);
  }

  private bodyFrame(dt: number, snap: (MoverSnapshot & { feet: [number, number, number]; drawnFeet?: [number, number, number] }) | null,
    dance: { clip: string; elapsed: number; seconds: number; frames: number } | null, viewed: ViewedWalk): void {
    this.recoil.step(dt);                              // research 442: the body tick's decay (FUN_0057b550 D:L439621-439636), drawn or not
    this.hitStale = true;                              // PAGE-AIM-ALLOC: the placement and the pose may change below
    const view = this.body;
    if (!view) return;
    view.setVisible((bodyVisible(this.kind, this.flyToggle) || this.corpseOffView) && !this.corpseGone && !this.ghost);   // PAR-91: the own corpse past its rule; NU-11b H2: a ghost's; OWN-CORPSE-WATCH: the corpse off the view
    if (snap) {
      // BODY-SHADE (BODY_SHADE_TICK_ORDER_READING): a live walk's steps have written already (`onLogicTick`). Here a viewed
      // body's, one for each game frame its view crossed, and the first write of a term no step has begun.
      if (this.shadeMap) this.viewShade(dt, snap.feet, viewed);
      this.lastFeet[0] = snap.feet[0]; this.lastFeet[1] = snap.feet[1]; this.lastFeet[2] = snap.feet[2];
      if (snap.drawnFeet) {
        this.lastDrawnFeet[0] = snap.drawnFeet[0]; this.lastDrawnFeet[1] = snap.drawnFeet[1]; this.lastDrawnFeet[2] = snap.drawnFeet[2];
      }
      this.last = { ...snap, aimWeight: dance ? 0 : this.aimWeight,
      ...(dance ? { traversal: { clip: dance.clip, frame: Math.min(dance.frames - 1, dance.elapsed / dance.seconds * (dance.frames - 1)), loop: false, rootY: null } } : {}),
      feet: this.lastFeet, ...(snap.drawnFeet ? { drawnFeet: this.lastDrawnFeet } : {}) };
    }
    const mover = snap ? this.last : (this.last && at(this.last));
    if (!mover || !this.last) return;                  // never played: W2.1's bind pose at slot A stays
    if (!snap && !view.group.visible) return;
    view.place(this.last.drawnFeet ?? this.last.feet, mover.yaw);   // MISSION R8: drawn there; start points read `feet`
    if (this.animator && this.skeleton) {
      // Research 442: the bend's value (decayed at the frame's start, below) and hand for this frame.
      this.recoilState.value = this.recoil.value;
      this.recoilState.hand = this.item;
      mover.recoilBend = this.recoilState;
      // LATER 1485 (1a): UpdateAimDir's goal, then AimWeapon's read of the pose the last update left, THEN the pose
      // steps (`AimDirLag.update`; WeaponsTick D4:L536409-536410).
      const animator = this.animator;
      this.aimLag.update(() => { this.formAimGoal(); return this.posedAimDir(); }, () => { this.stepBody(animator, dt, mover); this.posedYaw = mover.yaw; });
      this.hitStale = true;                            // PAGE-AIM-ALLOC: an ask from inside the step (a listener) is not kept
      view.setPose(this.skeleton.local);
    }
  }

  /** CAMERA-ROOT: whether the walk has this animator's skeleton, clips and anim set for its root pose (`frame`). */
  private cameraRootSent = false;
  /** CAMERA-ROOT: the skeleton, clips and anim set the walk's root factory was last made over (`frame`). */
  private cameraRootFor: { sk: Skeleton | null; clips: PlayClips | null; anims: AnimSet | null } | null = null;

  private rebuild(): void {
    this.hitStale = true;                              // PAGE-AIM-ALLOC: a new skeleton, its rest holds, a new animator
    this.cameraRootSent = false;                       // CAMERA-ROOT: the walk's root pose is made again over them
    this.unhook?.();
    this.unhook = null;
    const table = this.clips?.table ? new Map(this.clips.table) : null;
    if (this.skeleton && this.clips) restHolds(this.skeleton, this.clips.clips);
    this.animator = this.skeleton && this.clips ? new Animator(this.skeleton, this.clips.clips, table, this.anims ? { anims: this.anims } : {}) : null;
    // WEAPON: the Fire set and the reload over the clips, as pose layers (the picker is untouched).
    this.weaponPose = this.animator && this.clips ? new WeaponPose(new Map(this.clips.clips.map((c) => [c.name, c])), table) : null;
    this.animator?.setWeapon(this.item);
    if (this.weaponPose) this.weaponPose.item = this.item;
    if (this.animator && this.weaponPose) {
      this.animator.addPoseLayer(this.weaponPose.fireLayer);
      this.animator.addPoseLayer(this.weaponPose.reloadLayer);
    }
    if (this.animator) for (const layer of this.extraLayers) this.animator.addPoseLayer(layer);
    if (this.animator) this.unhook = this.animator.onEvent((e) => this.relay(e));
  }
}

/**
 * The actor's frame to the world: a point in the model's own axes (x to its right, y up, z behind) at the feet,
 * turned by the facing's yaw (degrees, as `Pose.yaw`: yaw 0 faces -z).
 */
export function actorToWorld(feet: readonly number[], yaw: number, v: readonly [number, number, number]): [number, number, number] {
  const r = (yaw * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [feet[0]! + v[0] * c + v[2] * s, feet[1]! + v[1], feet[2]! - v[0] * s + v[2] * c];
}

/** LATER 1485 (1a): the weapon model's `aimpoint` (the sight; scene `weapon.ts`), in its own frame, or null when it names none. */
function aimpointOf(points: readonly WeaponPoint[]): Pnt3D | null {
  const p = points.find((q) => q.name === 'aimpoint');
  return p ? [p.at[0], p.at[1], p.at[2]] : null;
}
