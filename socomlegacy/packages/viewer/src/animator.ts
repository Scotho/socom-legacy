import { partMatrix, partMatrixInto, sampleClipInto, SEAL_TUNING, type MotionClip, type PartPose, type SampleOptions, type Skeleton } from '@s2u/scene';
import {
  BLEND_TIME_DEFAULT, blendWeight, CROUCH_IDLE_DRAW_ADAPTATION, CROUCH_IDLE_REDRAW_PLACEHOLDER, GUARD_SETS, idleDraw, idleOf, LAUNCHER_ANIMS, PISTOL_ANIMS, MOTION_CLIPS, SEAL_ANIM_SET, SEAL_ANIMS, SEAL_SETS, crouchPlay, entryOf, motionOf, nodeSpeed, setsOf,
  type AnimSet,
  phaseRate, pronePlay, standPlay, type DirectionClass, type Motion, type MotionSets, type PlayNode,
} from './locomotion';
import { HEAD_LOOK_NODES, HeadLook, lookFractions } from './headLook';
import { bendTable, layBend } from './recoilBend';
import type { MotionTable } from './motionTable';
import type { LandingKind } from './physics';
import { LAUNCHER_ITEM, launcherCarryMatrix, type Mount } from './heldItem';
import { holdFamily, isHoldClip, STICK_SNAP_BLEND, TICK, TURN_IN_PLACE, type GroundMotion, type MoverAction, type Stance } from './mover';
import { DIVE_CLIPS, oneShotPhase } from './rootTilt';

/**
 * The SEAL's clips on the mover, played the game's way (web sprint 2 W2.2b; the motion workstream's port, socomlegacy/docs/
 * research/80-the-jump.md): each frame the mover's state -- its action (the jumps, the landings, the stance
 * transitions) or its ground state and stick -- names a **play**, the game's `FUN_0028dc90` play on the skeleton at
 * `actor+0x170`: a list of nodes (a motion, a weight, a speed) sharing one phase (`./locomotion`).
 *
 * - **Locomotion** is the game's pick and blend, rebuilt every tick with no cross-fade inside it (`FUN_0028bef0` swaps
 *   the node list): standing, the forward/back set and the strafe set shared by the stick's angle (`FUN_00583030`),
 *   each set's clips chosen and split by their transition bands at the stick's speed (`FUN_0058bdf0`); crouched the
 *   one set of the direction class (`FUN_00582d10`); prone the crawl or the prone strafe (`FUN_00583500`). Every clip
 *   plays at the speed that makes its root travel the mover's speed, whatever that is -- no clamp.
 * - **A new play** (a new action, locomotion starting or stopping, a crouch or prone class change) cross-fades from the
 *   pose on screen over the new motion's `BlendTime` (0.4 when `motion.rdr` gives none, `FUN_00287620`), keeping the
 *   phase when both are loops (`FUN_0028dc90`); a stance transition played backwards starts at its end (`FUN_0028c160`).
 * - **One-shots** play keys 0 to n - 1 in `playback x ((n - 1) / n)^2` seconds and hold there (`FUN_0028c4f0`,
 *   `FUN_0028d670`; `./locomotion` `oneShotSeconds`).
 * - **Events** for the page (the audio): each `zanim_callback` as the phase crosses it (`FUN_0028c9e0`), and each
 *   footfall -- the left foot as a moving locomotion phase enters (0, 0.5), the right as it enters (0.5, 1)
 *   (`FUN_005a3570`, decomp 460266-460382) -- and each play started (`onEvent`).
 *
 * **The root.** The mover owns the position: the clip's root travel is not applied to it, and the body's root is stood
 * over the feet at the bind's x and z. The root's height is the clips', blended, so a crouch lowers the body and the
 * standing jump's clip lifts it -- and the camera reads it (`rootY`, `WalkMode.setPosedRoot`).
 */

/** What the SEAL holds. W2.R4's default is the M4A1 SD, a rifle, which the full-body clips hold. */
export type Weapon = 'rifle' | 'pistol';

/**
 * The pistol's version of a clip: `seal_p_<name>` (research 77 §12: `seal_p_*` 79, the pistol). Most carry the
 * spine, the arms, the head and the pistol and no root or legs -- an upper-body layer; a few are whole bodies.
 */
export function layerName(clip: string): string {
  return clip.replace(/^seal_/, 'seal_p_');
}

/**
 * The locomotion clips: every set's -- the Seal set's and, GUARD-ANIM-SET (LATER 1024), the Guard set's Walk and Jog -- and
 * the prone crawl and strafes (a pistol version counts as its rifle clip's).
 */
const CYCLES = new Set<string>([
  ...Object.values(SEAL_SETS).flat(), ...Object.values(GUARD_SETS).flat(), SEAL_ANIMS.proneCrawl, SEAL_ANIMS.proneRight, SEAL_ANIMS.proneLeft,
]);

/** Whether a clip is a locomotion cycle: one a locomotion play's footfalls come from (`FUN_005a3570`). */
export function isCycle(name: string): boolean {
  return CYCLES.has(name.replace(/^seal_p_/, 'seal_'));
}

/**
 * Every clip the page asks the worker for: the plays' (`./locomotion` `MOTION_CLIPS`), then each one's pistol version --
 * once each (HX-2: the No_weapon set's `civ_*` clips have no pistol version, `layerName` leaves them as they are).
 */
export const PLAY_CLIPS: readonly string[] = [...new Set([...MOTION_CLIPS, ...MOTION_CLIPS.map(layerName)])];

/** The mover as the animator reads it each frame (`WalkMode.snapshot`). */
export interface MoverSnapshot {
  /** Velocity across the ground, units a second, world axes. */
  vx: number; vz: number;
  /** Upward, units a second. */
  vy: number;
  /** The facing: the look's yaw in degrees, as `Pose.yaw` -- forward is (-sin, -cos), right (cos, -sin). */
  yaw: number;
  airborne: boolean;
  crouched: boolean;
  /** The last landing's class, null in the air or before the first. */
  landing: LandingKind | null;
  /** How many jumps the mover has taken. */
  jumps: number;
  /** The body in use (`Walker.posture`): what the idle plays by. Absent: `crouched` says crouch or stand. */
  stance?: Stance;
  /** The ground state and its stick (`Walker.ground`); absent or `idle`: no locomotion. */
  ground?: GroundMotion;
  /**
   * `Walker.stickSnaps` (or its low bit, from the wire): when it changes, `FUN_00586c10` snapped a stick axis back and
   * the play cross-fades from the pose on screen over `STICK_SNAP_BLEND`, 0.2 s (decomp 445051-445055). Absent: none.
   */
  stickSnaps?: number;
  /** The action holding the mover, or none. */
  action?: MoverAction | null;
  /**
   * CROUCH-IDLE-DRAW (`./locomotion` `CROUCH_IDLE_DRAW_ADAPTATION` 'command'): the command number the crouch's idle is
   * drawn from (`idleDraw`). Present: an idle that starts draws from it in place of the animator's own `random`, and an
   * idle on screen that was drawn from another number starts anew on this one (the body left the idle and came back to
   * it between two poses of this animator). Absent (another player's copy, the room's hit pose): the animator's own draw.
   */
  idleSeq?: number;
  /**
   * The turn, radians a second, left positive (the look's yaw growing; web research 83's `LookState.turnRate`): prone
   * and still, a turn plays `seal_prone_turn` (`FUN_0054aa30`, decomp 415110, while `actor+0x48` is not 0); standing
   * and crouched a turn plays no clip -- the body pivots.
   */
  turnRate?: number;
  /** The aim's pitch, degrees, up positive (the camera's): the upper body takes it (`FUN_005aca70`). */
  pitch?: number;
  /**
   * The rifle's raise weight, 0 down to 1 up (`FUN_00286b80(actor+0x1160)`; the WEAPON workstream's `./weaponRaise`):
   * the aim's twist is scaled by it and runs only over 0, the head look runs with it at 0 (`FUN_0057a330` 439152-439193).
   * Absent: `AIM_WEIGHT_PLACEHOLDER`.
   */
  aimWeight?: number;
  /**
   * An upper-body clip over the locomotion (`./walk` `MoverOverlay`: the moving rifle <-> pistol swap, a `BlendOverlay`
   * motion on the game's second play channel `anim+0x60`): laid over the parts it carries, `t` of `seconds` in; a new
   * `serial` is a new overlay (the body's 0.4 s cross-fade at its start, `OVERLAY_BLEND`).
   */
  overlay?: { clip: string; t: number; seconds: number; reversed: boolean; serial?: number } | null;
  /** TRAVERSAL SEAM (`./traversal`): a ladder, a climb or a lean playing its own clip; absent or null otherwise. */
  traversal?: TraversalPose | null;
  /**
   * PRONE-TILT (`./rootTilt`, research 217 s7): the skeleton root's quaternion the rule wrote on the mover's tick
   * (`PlaySnapshot.rootTilt`): laid on the root after the cross-fade, as `FUN_00548090` writes the root after the
   * animation pass (`FUN_00550ef0` D:L418454-418455, then `FUN_005506a0` D:L417863). Null or absent: the clip's root.
   */
  rootTilt?: readonly [number, number, number, number] | null;
  /**
   * The kit's one-shot holding the mover (`PlaySnapshot.hold`: the page's `Walker.holding`, the others' hold code off
   * the wire), or none. PAR-85 (research 251 section 12.9): a throw's is the action stack's top, so the play beneath it
   * is covered -- kept as it was (`THROW_LOW_STANCE_POP_READING`: in every stance since NU-8b B2), and no play change
   * under it cross-fades; a placing's the same since NU-8b B3 (research 326 section 3).
   */
  hold?: string | null;
  /**
   * DEAD-HEAD-LOOK (reading, pending review): the body is dead (the page's own: `Walker.dead`; another page's copy: its
   * snapshot's `alive` false) -- the actor's state word `+0x174` at 8, where `FUN_00587b40` refuses the head look
   * (D:L445494-445496; with no top action at all it answers true, D:L445489-445492, a case a dead body with its
   * death action does not meet). Absent or false: alive.
   */
  dead?: boolean;
  /**
   * LATER 1428's page half: the body is posed to be read, not drawn, at the frame a throw's hand opens (`Play`'s
   * `PoseMoment`): the head look runs on but is not laid, the head stays ahead. The original's own player, by reading, never looks
   * aside (research 201 §27.5, research 211 §3.4; LATER 1733), and its throwing hand opens at one place a clip (research 85 §4.5).
   */
  headAhead?: boolean;
  /**
   * Research 442 (LATER 1144): the body's recoil value (`+0x378`, `./recoilBend` `RecoilBend`) and the hand's item
   * (`+0xf79`: the rifle 1, the pistol 2; null with no gun) -- `FUN_0057b550` bends the body by them after the aim's twist
   * and before the run's bank (`aim`). Absent or null: no bend (another's body: `RECOIL_BEND_REMOTE_READING`).
   */
  recoilBend?: { value: number; hand: 'rifle' | 'pistol' | null } | null;
}

/**
 * TRAVERSAL SEAM: a clip a traversal move plays in place of the mover's own play (web research 86): the clip, where it is (keys,
 * the move's own clock: a ladder's phase follows the climbed height), whether it loops, and the skeleton root's height
 * over the drawn feet when the move carries the root's rise in the mover (null: the clip's own). The animator plays it
 * as a one-node play keyed `trav:<clip>` (and the push's `serial`, when it has one), its phase set from the move's key, so its `zanim_callback`s (`ladder_rung`,
 * `climb_up`, `pull_up`, `jump_whoosh`) fire through `onEvent` like any other play's.
 */
export interface TraversalPose {
  clip: string; frame: number; loop: boolean; rootY: number | null;
  /** The clip's root rotation held at its key 0: the move turns the body by code (the "180"). */
  holdRootTurn?: boolean;
  /** A second node at the same phase and its share (the crate/medium climb, `FUN_00581110`); `clip` has the rest. */
  blend?: { clip: string; weight: number };
  /**
   * PB-2b's rework: where the move's clip has put the weapons over the kit's mounts (`./play` `drawnMounts`): the
   * turret's mount clip stows the weapon in the hand at its phase (`./net/emplacement` `turretStow`, research 215 s7.3).
   * The animator does not read it.
   */
  mounts?: { rifle?: Mount; pistol?: Mount };
  /**
   * Codex C93 and the delta review of fe2b66d431 (research 91 section 23.2): the key a move's FIRST step crosses its
   * callbacks from, for a move the page saw begin -- a death it heard (`./motionPose` `deathPose`'s `live`: 0). The
   * original crosses from the phase before each tick's advance (`FUN_0057a330` D:L438871, the advance D:L438901, after
   * D:L438995, `FUN_0028c9e0` D:L439009; `FUN_0028c7c0` inclusive, D:L134339-134343), a pushed clip's first ADVANCING
   * tick from 0 (`FUN_0028cea0` D:L134538 zeroes it; the hold `FUN_0028dc90` D:L135209-135212, `FUN_0028c4f0`
   * D:L134241 / D:L134257). Absent: the first key fires nothing behind it (a corpse first seen dead, a move's catch-up).
   */
  from?: number;
  /**
   * The delta review of fe2b66d431, D-F2: the move's keys go forward only (a death: the original's one-shot only
   * advances). A key that goes back -- a replay's seek re-laying a corpse younger -- fires nothing and re-arms the
   * crossing from that key, so playing on fires each callback once, as a fresh viewing.
   */
  forwardOnly?: boolean;
  /**
   * The move's token (the hub review of 6bb85cf4fe, F1): its `from` is crossed once, by the first animator to take it --
   * an animator rebuilt mid-death (`./play` `rebuild`) or a later key crosses nothing behind its first key. Codex C93b-1
   * and C93b-3: a key whose token no animator has taken yet is its move's first key even on a play this animator holds
   * (a replay seek's re-lay: `./motionPose` `deathPose`'s `relaid`, nothing behind it without a `from`); the token is
   * taken only by an animator that steps that key, so a heard death posed before its clips or its animator came keeps it.
   */
  start?: object;
  /**
   * HS-111 (research 91 section 21.2; reading, pending review): which push of its clip this is (`./motionPose`
   * `pushSerial`), part of the play's key: the same clip pushed again is a new play and cross-fades from the pose on
   * screen, as each of the original's pushes does (`FUN_0028dc90` D:L135215-135220). Nothing to do with `start`, which
   * is about callbacks. Absent: the clip's name alone is the play.
   */
  serial?: number;
}

/** `TraversalPose.start`s whose first step some animator has crossed (a rebuilt animator takes none again). */
const takenStarts = new WeakSet<object>();

/** An event for the page: `onEvent`'s listeners get each as the animator steps past it. */
export type AnimEvent =
  /** A `motion.rdr` `zanim_callback` crossed: `name` is the zAnim animation the game fires (e.g. `jump_whoosh`). */
  | { kind: 'callback'; clip: string; name: string; phase: number }
  /** A footfall (`FUN_005a3570`): which foot came down, in which clip. */
  | { kind: 'footfall'; foot: 'left' | 'right'; clip: string }
  /** A new play: its main clip and what started it (`play` key, e.g. `jump`, `land`, `loco:stand`, `idle:crouch`). */
  | { kind: 'play'; clip: string; play: string };

/** What `stats().anim` reports: the main clip, the fractional key, the cross-fade's weight (1 settled) and from what. */
export interface AnimStats {
  clip: string;
  frame: number;
  /** The main clip's key count: `frame / frames` is its phase. */
  frames: number;
  blend: number;
  from: string | null;
  /** Keys a second the main clip advances at this frame (negative: backwards). */
  rate: number;
  /** The upper-body layer over it, or null. */
  layer: string | null;
  /** The play's nodes: each clip, its weight and speed (`+0x24`). */
  nodes: { clip: string; weight: number; speed: number }[];
  /** The play's key (`AnimEvent`'s `play`). */
  play: string;
  /** The run's bank on `spinelo` this frame, radians about its parent's z (`FUN_0057a330`); 0 with none. */
  bank: number;
  /** The upper body's turn toward the aim this frame, radians, `spinelo` and `spinehi` together (`FUN_005aca70`). */
  twist: number;
  /**
   * The head look (`./headLook`): the rotator's yaw and pitch fractions (`FUN_00287210`, right and up positive, 1 at
   * 90 and 80 degrees), whether the pose took it this frame, and the request's priority (1 the turn's lead, 0 ahead).
   */
  look: { yaw: number; pitch: number; on: boolean; priority: number };
  /** The overlay play's clip over the locomotion (the moving swap), or null. */
  overlay: string | null;
}

/** The play's main clip, as a pose layer sees it: the clip, its fractional key and its phase (0 to 1). */
export interface LayerContext {
  clip: MotionClip; frame: number; phase: number;
  /**
   * Every node of the play with a weight, each at its own phase (the main clip's among them): a layer made per motion
   * slot -- the Fire set, `FUN_0057a330` blending each slot's Fire version into that slot -- reads these.
   */
  nodes?: readonly { clip: MotionClip; frame: number; phase: number; weight: number }[];
}

/**
 * A pose over the clips (the WEAPON workstream's fire set and reload, `./weaponPose`): the parts to blend toward and
 * by how much (0 none, 1 all), or null for nothing this frame. A part the layer does not carry keeps the pose below.
 * `noPitchtwist`: the layer stands for a main-channel play whose clip is flagged `NoPitchtwist` (a still reload on the
 * action stack): `FUN_00587a30` (decomp 445469-445473) then turns the aim's twist off, whatever its weight this frame.
 * `crossFade`: the layer's play or channel changed this frame -- the body cross-fades from the pose on screen over
 * that many seconds (`FUN_0028e3e0`'s snapshot: the game's `FUN_005870e0` new play, or the second channel's start
 * `body+0x10d0` = 0.4, `FUN_0057a010` 438628-438633), unless a play change of the animator's own started one this frame.
 * `crossFadeRun`: the seconds of that cross-fade the frame's driver tick has already run when it is first drawn (a push
 * after last frame's driver, a pop inside this frame's: `FUN_00576860` takes the frame's time off the remainder before
 * it weighs, D:L436624-436629); absent, none.
 * `top` (PAR-85, research 251 section 12.9): the layer is the action stack's top play (a throw). The stack draws its top
 * alone (`FUN_00577ea0` D:L437430-437455): a part the layer does not carry is not written (`FUN_005777d0`
 * D:L437202-437285, `FUN_00577700` D:L437155-437167) and holds the pose last drawn, and its push's cross-fade is the
 * body's whatever else started this frame.
 * `push` (PAR-95, the review's F1; research 251 section 12.9): the cross-fade is a push onto the stack -- a still
 * reload's -- whose snapshot is taken whatever else started this frame, as a `top`'s: the push snapshots again while a
 * blend runs and sets its clip's `BlendTime` (`FUN_0028dc90` D:L135215-135220), landing after the ground state's play
 * change (the kit's frame, PAR-67). Not `top`: the parts its clip lacks keep the play's (the props; no reading taken).
 */
export interface PoseLayer {
  sample(current: LayerContext): {
    parts: readonly PartPose[]; weight: number; noPitchtwist?: boolean; crossFade?: number; crossFadeRun?: number; top?: boolean;
    push?: boolean;
  } | null;
  /**
   * FIRE-LAYER FL-0 (seat 8a's finding 16; research 217 s3.6c; reading, pending review): a sub-node per play node, folded
   * into that node BEFORE the nodes merge -- the original's chained sub-node (`FUN_0028bdd0` D:L133955-133964 hangs it on
   * the node's `+0x10` with its weight at `+0x8`; `FUN_00577ea0` D:L437436-437455 samples each node, then each sub-node
   * on its chain, folding each into the node with `FUN_00576bb0` D:L436709-436783, and merges the nodes after,
   * `FUN_00577000`). Asked once a step with the play's weighted nodes (`current.nodes`, in their order); the answer is
   * aligned with them, null (or a null entry) for none. The Fire set's (`./weaponPose` `fireLayer`): `FUN_0057a330`
   * D:L438828-438859.
   * LATER 1221 (its review's F1): the answer -- its list, its layers and their parts' arrays -- is read only inside this
   * step's pose and may be the layer's own scratch, rewritten at its next call: the animator keeps none of it past the step
   * (`freeze` copies what it holds), and a layer serves one animator.
   */
  nodes?(current: LayerContext): readonly (NodeLayer | null)[] | null;
}

/** FL-0: a play node's sub-node (`PoseLayer.nodes`): the parts it carries and its weight (the sub-node's `+0x8`). */
export interface NodeLayer { parts: readonly PartPose[]; weight: number }

/**
 * FL-0 (reading, pending review; research 217 s3.6c and its ledger row): a part a sub-node carries that its node's clip
 * lacks. `'whole'`: the port takes the sub-node's part whole at any weight. The original folds it by the ordinary rule
 * from whatever its pose slot held before -- the slot's leftover, which the port does not keep (`FUN_00576bb0`
 * D:L436732 sets the node slot's bone index first, so the copy at D:L436756-436763 never runs; `FUN_005777d0` writes no
 * turn there). On the disc (b0's box run, fl0 at 5b99c2d3ce; `fireSubNode.disc.test.ts` holds it) such parts are only
 * `do_not_use`, no node of the play skeleton (never posed), and `pistol`, the sidearm's held node: drawn, the pistol's
 * version laid first (`PISTOL_ANIMS`) carries it, so the fold is the ordinary one, except under a base clip with no
 * pistol version in `PISTOL_ANIMS` (the alert idles, `seal_alert_step`, `seal_crouchwalk_bw`; GUARD-ANIM-SET gave the
 * Guard set's walk and jog, `seal_walk` and `seal_jog`, their `Pistol walk` / `Pistol jog` rows); with the rifle in hand the
 * `pistol` node is posed by its mount. At a weight of 0.999 or more
 * both copy, so the two differ only on that node while the raise eases.
 */
export const FIRE_SUB_MISSING_BONE_READING = 'whole' as const;   // 'leftover' not built (re-review 2)

/** The held item's node (`FUN_00553290` 0x553290 names it `rifle`) and SOCOM 1's name for it in the older clips. */
export const HELD_PART = 'rifle', HELD_ALIAS = 'weapon';
/**
 * WEAPON: the held items' nodes (`FUN_00553290` slots 1 and 2), whose unmixed locals `Animator.heldLocal` keeps; LATER
 * 2397: and the launcher's own node under `rhand` (`./heldItem` `LAUNCHER_ITEM`), posed by the clips' `launcher` track,
 * else at the `launcher` gear's place (`launcherGear`).
 */
const HELD_NODES = [HELD_PART, 'pistol', LAUNCHER_ITEM.name] as const;
/**
 * LATER 2397 (a reading, pending review): the `launcher` node's local where the clip carries no `launcher` track -- the
 * gear's translation and turn `FUN_0058acc0` writes into the node as it unbinds it (D:L447158-447183; the gear
 * `REMOTE_LAUNCHER_MOUNT_READING`, `./heldItem` `launcherCarryMatrix`) -- with the binding's change not cross-faded: the
 * push binds the clip's track or writes the gear at once. Made on first use.
 */
let launcherGearLocal: Local | null = null;
function launcherGear(): Local {
  if (!launcherGearLocal) {
    const m = launcherCarryMatrix();
    launcherGearLocal = { q: quatOfMatrix(m), t: [m[12]!, m[13]!, m[14]!] };
  }
  return launcherGearLocal;
}
/**
 * WEAPON: the clips whose `rifle` track is not a hold in the hand but the rifle's place on `spinelo` (`./heldItem`'s
 * `swap` mount): the four swaps, standing, crouched, prone and the moving overlay. Every other clip's `rifle` and
 * `pistol` tracks are the grip in `rhand` (1.27 along the hand, give or take the clip's own turn of it) -- but the seven
 * launcher clips' (LATER 2397: `seal_launcher`, `_step`, `_reload`, `seal_(mv_)rifle2launcher`,
 * `seal_(mv_)pistol2launcher`), whose `rifle` track (6.30 u from the hand in the raised ones) no weapon follows once the
 * raise's callback has put the rifle on its carry (`./heldItem` `launcherStow`): drawn by its mount, not this track.
 */
export const SPINE_HELD_CLIPS: ReadonlySet<string> = new Set([SEAL_ANIMS.swapStand, SEAL_ANIMS.swapCrouch, SEAL_ANIMS.swapProne, SEAL_ANIMS.swapMoving]);

/** A held node's local and the frame its track is in: `spine` a swap clip's `rifle` on `spinelo`, else the hand's. */
interface HeldLocal { local: Local; spine: boolean }

/**
 * A clip part's skeleton slot. The held item's node is `rifle` in most of the pack's clips and `weapon` in the few
 * that keep SOCOM 1's name (`seal_jump`, `seal_runningjump_in_air`, `seal_prone_crawl`, `seal_crouch_recoil`: the
 * same constant key where both exist; reCOM `zSeal/seal.cpp:150` names the node `weapon`): the viewer's reading is
 * that a clip without `rifle` moves the rifle by its `weapon` track.
 */
export function partIndex(skeleton: Skeleton, parts: readonly { name: string }[], name: string): number {
  const i = skeleton.indexOf(name);
  if (i >= 0 || name !== HELD_ALIAS) return i;
  return parts.some((p) => p.name === HELD_PART) ? -1 : skeleton.indexOf(HELD_PART);
}

export interface AnimatorOptions {
  weapon?: Weapon;
  /** The random draw for the crouch's three idles (`CROUCH_IDLES`), [0, 1): `Math.random` by default. */
  random?: () => number;
  /**
   * HX-2 (research 238 §1, §3): the body's anim set -- its idles, its stance change, its turn step and its locomotion
   * sets; the Seal set (`SEAL_ANIM_SET`) by default, the hostage's `CIV_ANIM_SET`.
   */
  anims?: AnimSet;
}

/** The cross-fade's weight (`./locomotion` `blendWeight`, moved there for `./traversal`'s dive seam, DIVE-ROOT's F2). */
export { blendWeight };

/**
 * `FUN_0028c7c0(t, from, to)`: whether a callback at phase `t` fires on a step from `from` to `to`: forward, `from <= t
 * <= to`; a loop that wrapped (`to < from`), `from - 1 <= t <= to`; a one-shot played backwards, `to <= t <= from`.
 * No step, no fire.
 */
export function crosses(t: number, from: number, to: number, looped: boolean, backwards: boolean): boolean {
  if (from === to) return false;
  if (!backwards) {
    if (from <= to) return from <= t && t <= to;
    return looped && from - 1 <= t && t <= to;
  }
  if (to <= from) return to <= t && t <= from;
  return looped && to - 1 <= t && t <= from;
}

/** A part's local pose: a unit quaternion (x, y, z, w) and a translation. */
type Local = { q: [number, number, number, number]; t: [number, number, number] };

/**
 * The SEAL skeleton's own parts (`CLIB_GEO.ZED`'s `seal_A_scuba`, research 78): a clip part not among them -- the
 * held item's `rifle`, the props -- keeps the clip's translation.
 */
export const BODY_PARTS: ReadonlySet<string> = new Set([
  'skel_root', 'hips', 'rthigh', 'rcalf', 'rfoot', 'rtoe', 'lthigh', 'lcalf', 'lfoot', 'ltoe', 'aimnodes', 'spinelo',
  'spinehi', 'rshoulder_wgt', 'rscap', 'rbicep', 'rforearm', 'rhand', 'neck', 'head', 'lshoulder_wgt', 'lscap', 'lbicep',
  'lforearm', 'lhand', 'body',
]);

/**
 * The body parts whose translation the engine takes from the clip (`FUN_005777d0`, decomp 437177-437297: `+0x0e` = 0 for
 * the nodes at `actor+0x2e8` skel_root, `+0x304` hips, `+0x328` lbicep, `+0x320` rbicep, `+0x338` lshoulder_wgt,
 * `+0x33c` rshoulder_wgt); every other body part keeps the skeleton's own (the node's `+0x30`). They are exactly the
 * parts whose clip translations move (hips 0.73, the biceps and shoulders 0.6; the rest within 0.18 of the bind).
 */
export const SAMPLED_TRANSLATIONS: ReadonlySet<string> = new Set(['skel_root', 'hips', 'lbicep', 'rbicep', 'lshoulder_wgt', 'rshoulder_wgt']);

/** The skeleton's root part, `m_root` (77 §4). */
const ROOT = 'skel_root';

/**
 * A rotation's quaternion out of a local matrix in the engine's layout (row-major, row vectors: three's column-major
 * elements, `partMatrix`'s inverse): three's `setFromRotationMatrix`, element for element.
 */
export function quatOfMatrix(m: ArrayLike<number>): [number, number, number, number] {
  return quatOfMatrixInto(m, [0, 0, 0, 0]);
}

/** `quatOfMatrix` written into `out` (returned): the same arithmetic (HIT-ALLOC, a browser adaptation). */
function quatOfMatrixInto(m: ArrayLike<number>, out: [number, number, number, number]): [number, number, number, number] {
  const m11 = m[0]!, m12 = m[4]!, m13 = m[8]!, m21 = m[1]!, m22 = m[5]!, m23 = m[9]!, m31 = m[2]!, m32 = m[6]!, m33 = m[10]!;
  const trace = m11 + m22 + m33;
  let x: number, y: number, z: number, w: number;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s; x = (m32 - m23) * s; y = (m13 - m31) * s; z = (m21 - m12) * s;
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    w = (m32 - m23) / s; x = 0.25 * s; y = (m12 + m21) / s; z = (m13 + m31) / s;
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    w = (m13 - m31) / s; x = (m12 + m21) / s; y = 0.25 * s; z = (m23 + m32) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    w = (m21 - m12) / s; x = (m13 + m31) / s; y = (m23 + m32) / s; z = 0.25 * s;
  }
  out[0] = x; out[1] = y; out[2] = z; out[3] = w;
  return out;
}

/**
 * `FUN_00306ae0`, the engine's slerp: the shorter arc; over a dot of 0.95 a normalised lerp, else the true slerp (the
 * node blend `FUN_00576e30`, the cross-fade `FUN_0028e040`).
 */
export function slerp(a: readonly number[], b: readonly number[], t: number): [number, number, number, number] {
  return slerpInto(a, b, t, [0, 0, 0, 0]);
}

/**
 * `slerp` written into `out` (returned): the same arithmetic, every input read before `out` is written, so `out` may be
 * `a` or `b` (HIT-ALLOC, a browser adaptation: the animator's step makes no quaternion).
 */
function slerpInto(a: readonly number[], b: readonly number[], t: number, out: [number, number, number, number]): [number, number, number, number] {
  if (t <= 0) { const x = a[0]!, y = a[1]!, z = a[2]!, w = a[3]!; out[0] = x; out[1] = y; out[2] = z; out[3] = w; return out; }
  if (t >= 1) { const x = b[0]!, y = b[1]!, z = b[2]!, w = b[3]!; out[0] = x; out[1] = y; out[2] = z; out[3] = w; return out; }
  let bx = b[0]!, by = b[1]!, bz = b[2]!, bw = b[3]!;
  const ax = a[0]!, ay = a[1]!, az = a[2]!, aw = a[3]!;
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; dot = -dot; }
  let wa = 1 - t, wb = t;
  if (dot <= 0.95) {
    const theta = Math.acos(Math.min(1, dot)), s = Math.sin(theta);
    wa = Math.sin((1 - t) * theta) / s;
    wb = Math.sin(t * theta) / s;
  }
  const x = wa * ax + wb * bx, y = wa * ay + wb * by, z = wa * az + wb * bz, w = wa * aw + wb * bw;
  const len = Math.hypot(x, y, z, w) || 1;
  out[0] = x / len; out[1] = y / len; out[2] = z / len; out[3] = w / len;
  return out;
}

/**
 * The cross-fade of one part (`FUN_0028e040`): the turn slerped, the place lerped, `w` of the way from `a` to `b`,
 * written into `out` (HIT-ALLOC: was a new local; the same floats).
 */
function mixLocalInto(a: Local, b: Local, w: number, out: Local): void {
  slerpInto(a.q, b.q, w, out.q);
  out.t[0] = a.t[0] + (b.t[0] - a.t[0]) * w; out.t[1] = a.t[1] + (b.t[1] - a.t[1]) * w; out.t[2] = a.t[2] + (b.t[2] - a.t[2]) * w;
}

/** HIT-ALLOC: `src`'s four into `dst`. */
function copy4(src: readonly number[], dst: number[]): void {
  dst[0] = src[0]!; dst[1] = src[1]!; dst[2] = src[2]!; dst[3] = src[3]!;
}

/** HIT-ALLOC: `src`'s three into `dst`. */
function copy3(src: readonly number[], dst: number[]): void {
  dst[0] = src[0]!; dst[1] = src[1]!; dst[2] = src[2]!;
}

/** HIT-ALLOC: `sampleClipInto`'s options, made once (`{ loop }` was a new object per sample). */
const LOOPED: SampleOptions = Object.freeze({ loop: true }), ONCE: SampleOptions = Object.freeze({ loop: false });

type Quat = [number, number, number, number];
type Vec = [number, number, number];

/** The Hamilton product `a b` (`FUN_003070c0`): `b` first, then `a` (three.js's `multiplyQuaternions`). */
export function qmul(a: readonly number[], b: readonly number[]): Quat {
  return qmulInto(a, b, [0, 0, 0, 0]);
}

/** `qmul` written into `out` (returned; may be `a` or `b`): the same arithmetic (HIT-ALLOC). */
function qmulInto(a: readonly number[], b: readonly number[], out: Quat): Quat {
  const ax = a[0]!, ay = a[1]!, az = a[2]!, aw = a[3]!, bx = b[0]!, by = b[1]!, bz = b[2]!, bw = b[3]!;
  out[0] = aw * bx + ax * bw + ay * bz - az * by; out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw; out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

/** `v` turned by the unit quaternion `q`. */
export function qrot(q: readonly number[], v: readonly number[]): Vec {
  return qrotInto(q, v, [0, 0, 0]);
}

/** `qrot` written into `out` (returned; not `v`): the same arithmetic (HIT-ALLOC). */
function qrotInto(q: readonly number[], v: readonly number[], out: Vec): Vec {
  const x = q[0]!, y = q[1]!, z = q[2]!, w = q[3]!;
  const tx = 2 * (y * v[2]! - z * v[1]!), ty = 2 * (z * v[0]! - x * v[2]!), tz = 2 * (x * v[1]! - y * v[0]!);
  out[0] = v[0]! + w * tx + (y * tz - z * ty); out[1] = v[1]! + w * ty + (z * tx - x * tz); out[2] = v[2]! + w * tz + (x * ty - y * tx);
  return out;
}

/** The model's forward in its own frame (`DAT_003f6500`, set at start-up; the SEAL faces -z: research 77, 78). */
const MODEL_FORWARD: Vec = [0, 0, -1];

/**
 * `FUN_005aca70`'s share of the aim each spine node takes (decomp 465019-465336): the cross of the forward and the aim,
 * both in the node's frame, times the aim weight and this, is a rotation vector whose quaternion is
 * `(v sin|v| / |v|, cos|v|)` (`FUN_003067b0`) -- so the node turns by twice it. `spinelo` 0.1, `spinehi` 0.4: the
 * whole of a small pitch between them.
 */
export const TWIST_SHARE: Readonly<Record<'spinelo' | 'spinehi', number>> = Object.freeze({ spinelo: 0.1, spinehi: 0.4 });

/**
 * The aim weight when the mover gives none (`MoverSnapshot.aimWeight`, fed from the WEAPON workstream's raise envelope
 * `FUN_00286b80(actor+0x1160)`): the rifle taken as up.
 */
export const AIM_WEIGHT_PLACEHOLDER = 1;


/** `FUN_0057a330` (decomp 439197-439204): the run's bank on `spinelo`, radians, for a turn (rad/s) and the local z speed. */
export const BANK_FACTOR = -0.000375;

/**
 * `FUN_00583960` (decomp 443497-443545): the turn-in-place clip's speed for the turn axis (`actor+0x23c`, the turn over
 * `turn_maxrate`): |2 x axis| times the stance's share, capped at it (the whole share from an axis of 0.5) -- standing
 * 0.6 (`Step`), crouched 0.3 (`Crouch step`), prone 0.35 (`Prone turn`) -- and backwards for a left turn (a positive
 * axis). The 2 is in the instructions, not the decompiled text: r0001 0x58399c-0x5839a8 load 2.0, negate the axis and
 * multiply, and 0x5839c4 takes the fabs of that (r0004's twin at 0x588f9c); Ghidra's text (443509-443511) drops the
 * argument, and only its sign test (443537) keeps the 2. Reading, pending review (MOVE-PARITY AH-5.2, finding 18; the
 * harness's Q16 rows match it within 1-2%: research 80).
 */
export const TURN_STEP: Readonly<Record<Stance, number>> = Object.freeze({ stand: 0.6, crouch: 0.3, prone: 0.35 });
export function turnStepSpeed(turnRate: number, stance: Stance): number {
  const axis = turnRate / SEAL_TUNING.turnMaxRate, cap = TURN_STEP[stance];
  const speed = Math.min(cap, Math.abs(2 * axis) * cap);
  return -axis * 2 < 0 ? -speed : speed;
}

/**
 * `FUN_00577000` with `FUN_00576e30` (decomp 436853-437136): the nodes' rotations for one part merged two at a time --
 * the `Lateral` clips first, then the others, then what is left -- each pair by the engine's slerp at `wb / (wa + wb)`,
 * the survivor carrying the summed weight. A node that lacks the part gives way to one that has it.
 */
type RotationEntry = { q: Quat | null; w: number; lateral: boolean };
/** HIT-ALLOC: a merge slot; `buf` its own quaternion, which a slerp of the pair writes (was a new one). */
type MergeEntry = RotationEntry & { on: boolean; buf: Quat };

export function mergeRotations(entries: RotationEntry[]): Quat | null {
  return mergeRotationsWithScratch(entries, entries.length, []);
}

/**
 * Same merge order and arithmetic over `entries[0..count)`; private scratch never owns the input quaternion arrays. The
 * result is an input's array or a slot's `buf`, read before the next merge (HIT-ALLOC: no closure, no quaternion).
 */
function mergeRotationsWithScratch(entries: readonly RotationEntry[], count: number, live: MergeEntry[]): Quat | null {
  for (let i = 0; i < count; i++) {
    const e = entries[i]!;
    const slot = live[i] ?? (live[i] = { q: null, w: 0, lateral: false, on: false, buf: [0, 0, 0, 0] });
    slot.q = e.q; slot.w = e.w; slot.lateral = e.lateral; slot.on = true;
  }
  mergePass(live, count, 0);                                     // the `Lateral` clips first
  mergePass(live, count, 1);                                     // then the others
  mergePass(live, count, 2);                                     // then what is left
  for (let i = 0; i < count; i++) if (live[i]!.on) return live[i]!.q;
  return null;
}

/** One pass of the merge over the slots `pick` takes: 0 the lateral, 1 the others, 2 every one. */
function mergePass(live: MergeEntry[], count: number, pick: 0 | 1 | 2): void {
  for (let guard = 0; guard < 30; guard++) {
    let a: MergeEntry | undefined, b: MergeEntry | undefined;
    for (let i = 0; i < count; i++) {
      const e = live[i]!;
      if (!e.on || !(pick === 2 || (pick === 0 ? e.lateral : !e.lateral))) continue;
      if (!a) a = e;
      else { b = e; break; }
    }
    if (!a || !b) return;
    const total = a.w + b.w;
    const f = total > 0 ? Math.min(1, Math.max(0, b.w / total)) : 0;
    if (!a.q) a.q = b.q;
    else if (b.q && f > 0.001) a.q = f >= 0.999 ? b.q : slerpInto(a.q, b.q, f, a.buf);
    a.w = total;
    b.on = false;
  }
}

/** Each skeleton part's bind pose as a quaternion and a translation. */
function bindLocals(skeleton: Skeleton): Local[] {
  return skeleton.parts.map((p) => ({ q: quatOfMatrix(p.bindLocal), t: [p.bindLocal[12]!, p.bindLocal[13]!, p.bindLocal[14]!] }));
}

/**
 * Writes a sampled pose into the skeleton (`Skeleton.setLocal` per part it has; a prop the skeleton lacks is
 * skipped), the root stood over the feet at the bind's x and z with the clip's height, then composes it.
 */
export function writePose(skeleton: Skeleton, parts: readonly PartPose[]): void {
  const root = skeleton.indexOf(ROOT);
  for (const p of parts) {
    const i = skeleton.indexOf(p.name);
    if (i < 0) continue;
    const t: [number, number, number] = i === root
      ? [skeleton.parts[i]!.bindLocal[12]!, p.translation[1], skeleton.parts[i]!.bindLocal[14]!] : p.translation;
    skeleton.setLocal(i, partMatrixInto(p.rotation, t, _local));
  }
  skeleton.update();
}

/** CPS bodies (a browser adaptation): `writePose`'s part matrix, copied by `Skeleton.setLocal` at once. */
const _local = new Float32Array(16);

/** PAGE-AIM-ALLOC: `LayerContext`'s node, and the context, as the animator owns them (written each step). */
interface LayerNode { clip: MotionClip; frame: number; phase: number; weight: number }
interface LayerNodeContext extends LayerContext { clip: MotionClip; frame: number; phase: number; nodes: LayerNode[] }

/** A node's phase as the pose layers see it (`pose`): the looped play's wrapped by the node's offset, a one-shot's held at its end. */
function layerPhase(play: Play, n: PlayNode): number {
  return play.looped ? (((play.phase + n.offset) % 1) + 1) % 1 : Math.min(play.phase, n.motion.end);
}

/** A play: its key, its nodes, its phase, and whether it loops or runs backwards. */
interface Play {
  key: string;
  nodes: PlayNode[];
  phase: number;
  looped: boolean;
  backwards: boolean;
  /** The crouch idle drawn for this play (`CROUCH_IDLES`), kept while it lasts. */
  pick?: Motion;
  /** CROUCH-IDLE-DRAW: the command number `pick` was drawn from (`MoverSnapshot.idleSeq`); absent for the animator's own draw. */
  pickSeq?: number;
}

/** What the mover asks to be played: a key, and how to build (and rebuild) its nodes. */
interface Wanted {
  key: string;
  nodes: () => PlayNode[];
  /** A stance transition played backwards (`FUN_0028c160`). */
  backwards?: boolean;
  /** CROUCH-IDLE-DRAW: the command number the crouch idle is drawn from; a play drawn from another starts anew. */
  draw?: number;
  /** A locomotion play: footfalls count. */
  locomotion?: boolean;
  /** Rebuilt every tick (`FUN_0028bef0`'s swap, or a speed set each tick): the locomotion and the turn in place. */
  rebuild?: boolean;
  /**
   * `FUN_00586050`: starting the turn in place from a loop whose phase x 60 is in 17..47, the phase goes to 0.5 (the
   * other foot).
   */
  snapHalf?: boolean;
  /** A mover action's one-shot with a finite run: its clock, `t` of `seconds` (`ACTION_CLOCK_START_READING`). */
  clock?: { t: number; seconds: number };
}

/**
 * ACTION_CLOCK_START_READING (LATER 3071; reading, pending review): a play made for a mover action already under way
 * starts at the action's own clock, its phase the action's progress mapped as the mover maps a one-shot's
 * (`./rootTilt` `oneShotPhase`, as `./mover` `Walker.tiltTop` does), not at the clip's first key. The original refuses or
 * starts a flinch through `FUN_005a2690` (r0001 D:L460011-460035), which pops the stack to its base kind and pushes the
 * flinch (`./net/deaths` `FLINCH_GATE_READING`): where the original starts a flinch over a get-up, the get-up is gone
 * after it; where it refuses one (the pop's branch also tests the actor's state against 8, and states 8, 9 and 10 are
 * unread by name, `FLINCH_GATE_READING`), the get-up plays straight through. Either way it is never played a second
 * time. The port keeps the mover's get-up running under the flinch (`./remotePlayers` `FLINCH_LAYER_PLACEHOLDER`), and
 * this makes the animator show that action at its own clock when the flinch ends: it removes the port's own second
 * get-up (the body drawn back on the floor, the camera on its posed root dropping with it). Whether the body should
 * instead stand at once (the original's pop) is the mover's, named and not built here.
 * The step chosen (the fresh review's F1): the play starts one step short of the action's clock (`t - max(dt, TICK)`),
 * so after its first step it stands exactly at the mover's own mapping of `t` -- one step BEHIND where an unbroken play
 * of the same action stands, since the mover starts an action at `t` 0 and the animator steps it in the same frame.
 * What else it changes in what is drawn (F4, F3): a body killed during its get-up, or a dead landing the stick cut
 * (`./mover` `holdDeathLanding`: a new serial at `t = seconds`), cross-fades to the landing's last key where it replayed
 * the landing from its first; a remote copy first seen mid-action (entering view, a snapshot gap, a join) starts at the
 * action's clock where it replayed the action whole; and the wire carries `t` in milliseconds, so a copy's play first
 * seen at one tick may start a fraction of a millisecond of clip past 0, not exactly at it. A play of the page's own
 * body seen at its action's first step starts at phase 0 exactly, as before; loops, locomotion, idles, a traversal's
 * play and the fall (`seconds` null) are untouched.
 */
export const ACTION_CLOCK_START_READING = 'the action\'s own clock' as const;

/**
 * PAR-85 (research 251 section 12.9, B2; reading, pending review) [reading]: the play under a throw's hold, by stance.
 * Standing, read: the run (or the idle) stays on the stack under the throw, its clock stopped (`FUN_0057a330`
 * D:L438899-438901: the driver advances the top alone), no ground state runs under the one-shot (`FUN_00550ef0`
 * D:L418172-418246, research 251 section 12.6's cite: no idle, no turn step), and the pop hands it back at its kept
 * phase (`FUN_0028da00` D:L135105-135107) -- `'kept'`. Crouched and prone, read by research 326 section 2.3 (NU-8b B2,
 * 2026-10-16; reading, pending review): the pop runs the state's own case (`FUN_005870e0` D:L445164-445171), and each
 * pushes a play only when it is not the play -- crouched `FUN_00584c60` the crouch play 0x14 (D:L444151-444155), the
 * crouch run's set (D:L444180-444184), the crouch turn (D:L444199-444215); prone `FUN_005845c0` -> `FUN_00583500` the
 * crawl (D:L443415-443430), the prone idle (D:L443934-443963), the prone turn (D:L443910-443924) -- else re-weighs the
 * play the throw covered, at its kept phase: `'kept'` in every stance. Not read: the remote controller's branch of both
 * cases (`+0x34` answering 1, D:L444065, D:L443860), which the others' bodies take the same. Settles: capture NU8-1 (a
 * crouch-walk and a prone throw cut by the held stick). *Was* `{ crouch: 'beneath', prone: 'beneath' }` (PAR-85, not
 * read): the walker's ground idle under the hold, covered by the throw, and the pop onto whatever the ground then asked.
 */
export const THROW_LOW_STANCE_POP_READING: Readonly<Record<Stance, 'kept' | 'beneath'>> = Object.freeze({ stand: 'kept', crouch: 'kept', prone: 'kept' });

/**
 * Whether the mover's hold is a throw's or a placing's (`holdFamily`): the action stack's top, covering the play (PAR-85;
 * the placings since NU-8b B3, research 326 section 3: the same push, `FUN_00588bc0` -> `FUN_0028dc90` D:L446292).
 * *Was* `throwHeld`, the throws' alone: under a placing's hold the play beneath changed to the idle, its own cross-fade
 * starting under the clip.
 */
function topHeld(mover: MoverSnapshot): boolean {
  const h = mover.hold;
  if (typeof h !== 'string' || !isHoldClip(h)) return false;
  const family = holdFamily(h);
  return family === 'throw' || family === 'place';
}

/**
 * The body's cross-fade at the second channel's start and its end, seconds: `FUN_0057a010` (decomp 438627-438633) and
 * `FUN_00579ef0` (438544-438547) set `body+0x10d0` to 0.4, which `FUN_00576860` (436643, 436664) runs down over the
 * literal 0.4 with the ease `FUN_002874f0` (`blendWeight`) -- not the overlay clip's `BlendTime`, never read (research
 * 150 s3.5). The moving swap's here, the moving reload's in `./weaponPose`.
 */
export const OVERLAY_BLEND = 0.4;

/**
 * OT.R67 -- ADAPTATION (no original; the owner's word, 2026-10-20, in the merge controller's seat): the prone-pop's rise
 * (`./stanceButton` `PRONE_POP_ADAPTATION`), seconds -- the cross-fade from the prone pose on screen into the standing
 * play, in place of the get-up clip the pop skips. Benny's playtest's 0.26 s (`playtests/prone-pop/client.js`, PR #390's
 * last commit: the user's request, up from 0.22 s), on every body. The ease is `blendWeight`'s; a play that changes under
 * the rise (a stop, a reverse, a strafe) keeps its end and its progress (`Animator.rise`).
 */
export const PRONE_POP_RISE_S_ADAPTATION = 0.26;

/** OT.R67: what the animator saw of the body last frame (`showsPronePop`). */
export interface PopSeen { stance: Stance; action: MoverAction | null; traversal: string | null; airborne: boolean }

/** OT.R67: a mover snapshot as `PopSeen`. */
export function popSeen(mover: MoverSnapshot): PopSeen {
  return {
    stance: mover.stance ?? (mover.crouched ? 'crouch' : 'stand'), action: mover.action ?? null,
    traversal: mover.traversal?.clip ?? null, airborne: mover.airborne,
  };
}

/** HIT-ALLOC: `popSeen` written over `out` (the animator's own, kept a frame). */
function popSeenInto(mover: MoverSnapshot, out: PopSeen): PopSeen {
  out.stance = mover.stance ?? (mover.crouched ? 'crouch' : 'stand'); out.action = mover.action ?? null;
  out.traversal = mover.traversal?.clip ?? null; out.airborne = mover.airborne;
  return out;
}

/**
 * OT.R67: whether a frame shows the prone-pop (`Walker.popStand`, `Traversal.cancelDive`): the body prone last frame --
 * settled, its forward drop under way (`standToProne`, `crouchToProne` not reversed) or in the dive -- and standing now
 * on the ground, no action, no move's clip. No stance change of the original's draws that (`Walker.applyStance` starts
 * the reversed drop on the floor; the get-up after a knock is its own action). Read off the body drawn, so the others'
 * bodies rise as the page's own does with nothing more on the wire.
 */
export function showsPronePop(seen: PopSeen | null, now: MoverSnapshot): boolean {
  if (!seen || seen.stance !== 'prone' || seen.airborne) return false;
  // `popSeen(now)`'s fields, read in place (HIT-ALLOC: no object a frame).
  if ((now.stance ?? (now.crouched ? 'crouch' : 'stand')) !== 'stand' || (now.action ?? null) || (now.traversal?.clip ?? null) || now.airborne) return false;
  const a = seen.action;
  if (a && !((a.name === 'standToProne' || a.name === 'crouchToProne') && !a.reversed)) return false;
  // GUARD-ANIM-SET: either set's dive -- a Terrorist's is `guard_dive2prone` (`./rootTilt` `DIVE_CLIPS`)
  return seen.traversal === null || DIVE_CLIPS.has(seen.traversal);
}

/**
 * The player of the clips: `step` once a frame with the mover's state. It works out the play the mover's state asks
 * for, starts it (a cross-fade from the pose on screen) when that is a new one, rebuilds a locomotion play's nodes,
 * advances the shared phase, fires the events it passed, samples and blends the nodes, and writes the skeleton. A
 * clip the pack lacks is left out of its play; with nothing to play the skeleton keeps its bind pose.
 */
export class Animator {
  private readonly motions = new Map<string, Motion>();
  private readonly sets: MotionSets;
  /** The body's anim set (`AnimatorOptions.anims`). */
  private readonly anims: AnimSet;
  private readonly bind: Local[];
  private readonly root: number;
  private weapon: Weapon;
  private readonly random: () => number;
  /** The pose on screen, per skeleton part. */
  private readonly shown: Local[];
  /** The pose the cross-fade leaves, frozen when the play changed (`FUN_0028e3e0`'s snapshot, research 17 §4.2). */
  private from: { name: string; pose: Local[]; held: Map<number, HeldLocal> } | null = null;
  private blendElapsed = 0;
  private blendLength = BLEND_TIME_DEFAULT;
  private play: Play | null = null;
  private layer: MotionClip | null = null;
  private lastRate = 0;
  /** `actor+0x211` / `+0x210`: the left and the right foot already struck this half cycle. */
  private feet = { left: false, right: false };
  private readonly listeners = new Set<(e: AnimEvent) => void>();
  private readonly poseLayers: PoseLayer[] = [];
  /** A pose layer this frame stands for a `NoPitchtwist` play (`PoseLayer.noPitchtwist`): no aim twist (`FUN_00587a30`). */
  private layerNoTwist = false;
  /** Per part: the clip's translation (`SAMPLED_TRANSLATIONS`, the props), else the skeleton's own. */
  private readonly clipTranslation: boolean[];
  private lastBank = 0;
  private lastTwist = 0;
  /**
   * PAR-95: the pose `pose` built this frame, before the cross-fade mixes the frozen pose over it, and that mix's
   * weight (1 with none): the aim's twist is laid on it (`aim`). *Was* (PAR-85, research 211 G3): `twisted`, the
   * spine's locals as the twist left them, frozen into a `NoPitchtwist` play's snapshot only -- now every snapshot
   * holds the twist drawn, `shown` carrying it.
   */
  private built: Local[] = [];
  private builtMix = 1;
  /** CPS bodies (a browser adaptation): the part matrix `pose` and `aim` write, copied by `Skeleton.setLocal` at once. */
  private readonly local16 = new Float32Array(16);
  /** Transient calculation storage only: target/shown/from and held snapshots keep their original ownership. */
  private readonly poseAcc: { q: Quat; t: [number, number, number]; w: number; own: Quat }[];
  private readonly poseRotations: RotationEntry[][];
  private readonly poseSeen: boolean[];
  private readonly mergeScratch: MergeEntry[] = [];
  private readonly zeroRotation: Quat = [0, 0, 0, 0];
  /**
   * HIT-ALLOC (research 217 s3.6a; a browser adaptation, the same floats in the same order -- `test/animatorBitPin.test.ts`):
   * the step's scratch, owned by this animator and written over each step. `poseCount`: the entries of `poseRotations`
   * in use per part (its entries pooled); `samples`: one clip sample per node and per pistol layer (`sampleClipInto`),
   * live until the merge; `merged`: the parts' list a pistol node lays (its clip's parts the pistol's lacks, then the
   * pistol's); `target`: the pose built (`built`), each part's own arrays; `heldOwn`: the held nodes' locals as
   * `heldShown` maps them; the rest, `aim`'s quaternions and vectors.
   */
  private readonly poseCount: number[];
  private readonly samples: PartPose[][] = [];
  private readonly merged: PartPose[] = [];
  private readonly overlaySample: PartPose[] = [];
  private readonly rootTurnSample: PartPose[] = [];
  private readonly rootTurnBuf: Quat = [0, 0, 0, 0];
  private readonly target: Local[];
  private readonly untracked: boolean[];
  private readonly carried: boolean[];
  private readonly layerT: Vec = [0, 0, 0];
  private readonly heldIdx: readonly number[];
  private readonly rifleIdx: number;
  /** LATER 2397: the `launcher` node's slot (`./heldItem` `heldSkeleton`), -1 on a skeleton with none (the room's). */
  private readonly launcherIdx: number;
  private readonly heldOwn: HeldLocal[];
  private readonly overlaidOn: boolean[];
  private readonly overlaidSpine: boolean[];
  private readonly overlaidLocal: Local[];
  private readonly lookHas: boolean[];
  private readonly lookQ: (Quat | null)[];
  private readonly lookedQ: Quat = [0, 0, 0, 0];
  private readonly palQ: Quat = [0, 0, 0, 0];
  private readonly invQ: Quat = [0, 0, 0, 0];
  private readonly twistQ: Quat = [0, 0, 0, 0];
  private readonly onQ: Quat = [0, 0, 0, 0];
  private readonly loQ: Quat = [0, 0, 0, 0];
  private readonly hiQ: Quat = [0, 0, 0, 0];
  private readonly bankQ: Quat = [0, 0, 0, 0];
  private readonly bankedQ: Quat = [0, 0, 0, 0];
  private readonly aimDir: Vec = [0, 0, 0];
  private readonly aV: Vec = [0, 0, 0];
  private readonly bV: Vec = [0, 0, 0];
  private readonly vV: Vec = [0, 0, 0];
  /** The head look (`./headLook`): the controller's request, the rotator at `actor+0x1190`, the pose. */
  readonly look: HeadLook;
  /**
   * WEAPON: the held items' nodes (`rifle`, `pistol`) as `heldLocal` gives them this frame, and the frame each is in:
   * cross-faded with the arms where the pose left and the pose coming hold it in the same frame, else the clip coming's
   * own (`heldLocal`). What a cross-fade starting freezes (`from.held`).
   */
  private readonly heldShown = new Map<number, HeldLocal>();
  /** The overlay play's clip this frame, or null (`stats().overlay`). */
  private overlayName: string | null = null;
  /** The overlay seen last frame (its `serial`), or null for none: a change is its start or its end. */
  private overlayKey: number | null = null;
  private lookDt = 0;
  private lookOn = false;
  /** TRAVERSAL SEAM: the root's height over the feet a traversal move sets, or null for the clip's own. */
  private rootOverride: number | null = null;
  /** TRAVERSAL SEAM: the root's rotation a traversal move holds (the clip's key 0), or null for the clip's own. */
  private rootTurn: [number, number, number, number] | null = null;
  /** TRAVERSAL SEAM: the move's play has had its first key (its phase is the move's, not the one carried over). */
  private traversalStarted = false;
  /** The last `MoverSnapshot.stickSnaps` seen: a change is a snap's cross-fade. */
  private lastSnaps: number | undefined = undefined;
  /** OT.R67: the body as last seen (`showsPronePop`). */
  private seen: PopSeen | null = null;
  /**
   * OT.R67: the prone-pop's rise under way (`PRONE_POP_RISE_S_ADAPTATION`): its clock, its length, and the eased
   * progress at the latest change of the play under it, from which the cross-fade runs on to the rise's end (`mix`).
   */
  private rise: { elapsed: number; seconds: number; base: number } | null = null;
  /** PAGE-AIM-ALLOC: the pose layers' context (`pose`), its node list and their entries, owned and rewritten each step. */
  private layerContext: LayerNodeContext | null = null;
  private readonly layerNodes: LayerNode[] = [];
  private readonly layerNodePool: LayerNode[] = [];
  /** FL-0: each pose layer's sub-nodes this step (`PoseLayer.nodes`), aligned with `layerNodes`; null where it gives none. */
  private readonly nodeSubs: (readonly (NodeLayer | null)[] | null)[] = [];
  /** FL-0: a node's parts with its sub-nodes folded in (`foldSub`): references, live until the node's `add`. */
  private readonly folded: PartPose[] = [];
  /** LATER 1221: a local written since the world was last composed (`aim` composes it once at its end). */
  private poseDirty = false;
  /** LATER 1221: `foldSub`'s first node part per skeleton slot (-1 none), reset after each fold. */
  private readonly foldFirst: Int32Array;

  constructor(private readonly skeleton: Skeleton, clips: Iterable<MotionClip>, private readonly table: MotionTable | null, options: AnimatorOptions = {}) {
    for (const c of clips) this.motions.set(c.name, motionOf(c, entryOf(c.name, table)));
    this.anims = options.anims ?? SEAL_ANIM_SET;
    this.sets = setsOf(this.anims.sets, (n) => this.motions.get(n));
    this.bind = bindLocals(skeleton);
    this.poseAcc = this.bind.map(() => ({ q: this.zeroRotation, t: [0, 0, 0], w: 0, own: [0, 0, 0, 0] }));
    this.poseRotations = this.bind.map(() => []);
    this.poseCount = this.bind.map(() => 0);
    this.poseSeen = this.bind.map(() => false);
    this.shown = this.bind.map((l) => ({ q: [...l.q], t: [...l.t] }));
    this.target = this.bind.map(() => ({ q: [0, 0, 0, 0], t: [0, 0, 0] }));
    this.untracked = this.bind.map(() => false);
    this.carried = this.bind.map(() => false);
    this.lookHas = this.bind.map(() => false);
    this.lookQ = this.bind.map(() => null);
    this.heldIdx = HELD_NODES.map((name) => skeleton.indexOf(name)).filter((i) => i >= 0);
    this.rifleIdx = skeleton.indexOf(HELD_PART);
    this.launcherIdx = skeleton.indexOf(LAUNCHER_ITEM.name);
    this.foldFirst = new Int32Array(skeleton.size).fill(-1);
    this.heldOwn = this.heldIdx.map(() => ({ local: { q: [0, 0, 0, 0], t: [0, 0, 0] }, spine: false }));
    this.overlaidOn = this.heldIdx.map(() => false);
    this.overlaidSpine = this.heldIdx.map(() => false);
    this.overlaidLocal = this.heldIdx.map(() => ({ q: [0, 0, 0, 0], t: [0, 0, 0] }));
    this.root = skeleton.indexOf(ROOT);
    this.clipTranslation = skeleton.parts.map((p) => SAMPLED_TRANSLATIONS.has(p.name) || !BODY_PARTS.has(p.name));
    this.weapon = options.weapon ?? 'rifle';
    this.random = options.random ?? Math.random;
    this.look = new HeadLook(this.random);
  }

  /**
   * Adds a pose layer over the clips (additive: the plays and the cross-fade are untouched). Layers apply in the order
   * added, each blended over the pose below it by its own weight, after the nodes and the pistol layer and before the
   * cross-fade; each sees the play's main clip.
   */
  addPoseLayer(layer: PoseLayer): void {
    this.poseLayers.push(layer);
  }

  /** Listens to the animator's events (`AnimEvent`); returns the unsubscribe. */
  onEvent(listener: (e: AnimEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The motion a clip plays as (`./locomotion` `Motion`), or undefined when the pack lacks it. */
  motion(name: string): Motion | undefined {
    return this.motions.get(name);
  }

  /** One frame of `dt` seconds with the mover as it now stands. */
  step(dt: number, mover: MoverSnapshot): void {
    // The controller's look request runs every tick (FUN_00596f10 -> FUN_00600550), whatever the body plays.
    this.look.request(dt, (mover.turnRate ?? 0) / SEAL_TUNING.turnMaxRate);
    this.lookDt = dt;
    const snapped = mover.stickSnaps !== undefined && this.lastSnaps !== undefined && mover.stickSnaps !== this.lastSnaps;
    this.lastSnaps = mover.stickSnaps;
    // OT.R67: the prone-pop's rise -- its clock (ended once the cross-fade has run out), and a new one at the pop.
    if (this.rise) { if (this.from) this.rise.elapsed += dt; else this.rise = null; }
    const popped = showsPronePop(this.seen, mover);
    this.seen = this.seen ? popSeenInto(mover, this.seen) : popSeen(mover);
    if (popped) this.rise = { elapsed: 0, seconds: PRONE_POP_RISE_S_ADAPTATION, base: 0 };
    if (mover.traversal) { this.traversalStep(dt, mover.traversal, mover); return; }
    this.rootOverride = null;
    this.rootTurn = null;
    // PAR-85 (research 251 section 12.9): a throw's hold covers the play. In every stance (NU-8b B2, research 326
    // section 2.3; *was* standing alone) the play stays as it was, its clock stopped, no idle and no turn step under it
    // (`THROW_LOW_STANCE_POP_READING`); its end hands the play back at its kept phase, the stick's wanted play then
    // following as the ground state's would.
    const covered = topHeld(mover);
    const stance: Stance = mover.stance ?? (mover.crouched ? 'crouch' : 'stand');
    if (covered && !mover.action && THROW_LOW_STANCE_POP_READING[stance] === 'kept' && this.play && this.play.nodes.length) {
      this.blendElapsed += dt;
      this.lastRate = 0;
      this.pose(mover);
      return;
    }
    const wanted = this.wanted(mover);
    if (!wanted) return;
    let play = this.play;
    if (!play || play.key !== wanted.key || (wanted.draw !== undefined && play.pickSeq !== wanted.draw)) play = this.start(wanted, covered, dt);
    else if (wanted.rebuild) {
      // B138 (BTL.R8 run 3's host page): a locomotion rebuilt to no nodes -- the stick inside the dead zone on both axes
      // (`standPlay`: neither off 0.03), a body slowing to a stop -- adds no node (`FUN_00583030` adds none), so nothing
      // is posed this frame and the pose on screen stays the last nodes' (as before). Those nodes stay the play's: the
      // next play's cross-fade freezes the pose from them (`start`: `main(prev)`), which a play left with none threw on.
      const nodes = wanted.nodes();
      if (!nodes.length) return;
      play.nodes = nodes;
    }
    if (!play.nodes.length) return;
    if (play !== this.play) {
      this.play = play;                                          // `start` froze the pose: its cross-fade starts now
      if (covered) this.blendElapsed += dt;                      // covered: none started, the push's runs on
    } else if (snapped && !covered) this.snapshot(STICK_SNAP_BLEND);   // FUN_00586c10's snap: FUN_0028e3e0, 0.2 s
    else this.blendElapsed += dt;

    const before = play.phase;
    const rate = phaseRate(play.nodes);
    let after = before + rate * dt;
    const end = play.looped ? 1 : play.nodes[0]!.motion.end;
    if (play.looped) after = ((after % 1) + 1) % 1;
    else after = Math.min(end, Math.max(0, after));
    play.phase = after;
    const main = this.main(play);
    this.lastRate = rate * main.motion.frames;
    this.pose(mover);
    this.fire(play, before, after, rate < 0, wanted.locomotion === true && !mover.airborne && Math.hypot(mover.vx, mover.vz, mover.vy) > 0.5);
  }

  /**
   * TRAVERSAL SEAM (`./traversal`, web research 86): the move's clip as a one-node play at the move's own key -- no
   * advance of its own -- its callbacks fired as its phase passes them, the root's height the move's.
   */
  private traversalStep(dt: number, over: TraversalPose, mover: MoverSnapshot): void {
    const m = this.motions.get(over.clip);
    if (!m) return;
    const second = over.blend ? this.motions.get(over.blend.clip) : undefined;
    const clips = second ? `trav:${over.clip}+${second.name}` : `trav:${over.clip}`;
    const key = over.serial === undefined ? clips : `${clips}#${over.serial}`;   // HS-111: each push of a clip its own play
    let play = this.play;
    if (!play || play.key !== key) {
      // A blend's play is made for its second node (the medium: `FUN_00581110` starts "Climb medium", then swaps in
      // the two), whose end and phase the move's key is laid out on.
      play = this.start({ key, nodes: () => second && over.blend
        ? [{ motion: second, weight: 1 - over.blend.weight, speed: 0, offset: 0 }, { motion: m, weight: over.blend.weight, speed: 0, offset: 0 }]
        : [{ motion: m, weight: 1, speed: 0, offset: 0 }] });
      play.looped = over.loop;
      this.play = play;
      this.traversalStarted = false;                             // a new move's first key fires nothing behind it
    } else this.blendElapsed += dt;
    const lead = second ?? m;
    const frames = lead.clip.frameCount;
    let after = over.frame / frames;
    after = over.loop ? ((after % 1) + 1) % 1 : Math.max(0, Math.min(lead.end, after));
    // Codex C93b-1 / C93b-3: a `start` no animator has taken makes this key its move's first, whatever phase this play
    // held -- a death heard (taken only here, so a key not posed or not stepped keeps it) or a replay's re-lay.
    const unseen = over.start !== undefined && !takenStarts.has(over.start);
    const going = play === this.play && play.key === key && play.phase !== undefined && this.traversalStarted && !unseen;
    // C93 / the hub review of 6bb85cf4fe: a move the page saw begin crosses its first step from `from`, once per `start`.
    const fresh = !going && over.from !== undefined && !over.loop && (over.start === undefined || unseen);
    if (unseen) takenStarts.add(over.start!);
    const before = going ? play.phase! : fresh ? Math.max(0, Math.min(lead.end, over.from! / frames)) : after;
    this.traversalStarted = true;
    play.phase = after;
    this.lastRate = dt > 0 ? ((after - before) * frames) / dt : 0;
    this.rootOverride = over.rootY;
    this.rootTurn = over.holdRootTurn ? this.clipRootTurn(m.clip) : null;
    // A ladder or a climb holds the body to its clip: no aim twist, no run bank (FUN_005aca70, FUN_0057a330 are the
    // ground state's).
    this.pose({ ...mover, pitch: undefined, turnRate: 0 });
    // D-F2: a forward-only move's key that went back fires nothing (its phase is the new key's: the crossing re-armed).
    // A loop's step is its short way round: down a ladder the phase falls, and is no whole cycle forward (`crosses`).
    const step = over.loop ? after - before - Math.round(after - before) : after - before;
    if (after !== before && !(over.forwardOnly === true && !over.loop && after < before)) this.fire(play, before, after, step < 0, false);
  }

  /** The play the mover asks for (the header's rules), or null when there is nothing to play it with. */
  private wanted(mover: MoverSnapshot): Wanted | null {
    const one = (key: string, name: string, backwards = false): Wanted => ({
      key, backwards, nodes: () => {
        const m = this.motions.get(name);
        return m ? [{ motion: m, weight: 1, speed: nodeSpeed(m, 1) * (backwards ? -1 : 1), offset: 0 }] : [];
      },
    });
    const a = mover.action;
    if (a) {
      // The stance change is the body's set's (`Stand -> Crouch`); the rest are the Seal set's, which no other set asks for.
      const name = a.name === 'fall' ? SEAL_ANIMS.inAir : a.name === 'launch' ? SEAL_ANIMS.launch
        : a.name === 'standToCrouch' ? this.anims.standToCrouch : SEAL_ANIMS[a.name];
      const w = one(`${a.name}#${a.serial}`, name, a.reversed);
      if (a.seconds !== null && a.seconds > 0 && a.t > 0) w.clock = { t: a.t, seconds: a.seconds };   // ACTION_CLOCK_START_READING
      return w;
    }
    const g = mover.ground;
    const stance: Stance = mover.stance ?? (mover.crouched ? 'crouch' : 'stand');
    if (g && g.state === 'stand') return { key: 'loco:stand', locomotion: true, rebuild: true, nodes: () => standPlay(g.forward, g.right, this.sets) };
    if (g && g.state !== 'idle' && g.cls !== -1) {
      const cls = g.cls as DirectionClass;
      if (g.state === 'crouch') return { key: `loco:crouch:${cls}`, locomotion: true, rebuild: true, nodes: () => crouchPlay(g.forward, g.right, cls, this.sets) };
      const motions = { crawl: this.motions.get(SEAL_ANIMS.proneCrawl), right: this.motions.get(SEAL_ANIMS.proneRight), left: this.motions.get(SEAL_ANIMS.proneLeft) };
      return { key: `loco:prone:${cls}`, locomotion: true, rebuild: true, nodes: () => pronePlay(g.forward, g.right, cls, motions) };
    }
    const turn = mover.turnRate ?? 0;
    // TURN-CLIP-GATE (the owner's live session, 2026-11-28: "the animation for turning kicks in far sooner"): the turn
    // word (`actor+0x23c`, the turn over `turn_maxrate`) within 0.025 of rest keeps the idle -- `FUN_0052eb60(word, 0,
    // DAT_003f3420)`, inclusive (D:L397713-397722): the gate is D:L444863 (the stick slew D:L444864-444869); the idle/step
    // picks `FUN_00586240` / `FUN_00586050` D:L444891-444896, 444918-444923, 444943-444948; crouched D:L444196, prone
    // D:L443907. r0004 (twins, unchanged, only addresses moved): `FUN_0058bba0`, gate `FUN_00531c80(word, 0x64ecb8,
    // DAT_0041eb00)` D4:L485525, predicate D4:L435981-435991, picks `FUN_0058b870` / `FUN_0058b680` D4:L485553-485558,
    // 485580-485585, 485605-485610, crouch `FUN_0058a290` D4:L484858, prone `FUN_00589bc0` D4:L484569; `DAT_0041eb00` is
    // 0.025f (`cd cc cc 3c`), beside `DAT_003f3420`. The body still turns (the look law), only the clip waits. Was `turn !== 0`: the step from any turn.
    if (Math.abs(turn / SEAL_TUNING.turnMaxRate) > TURN_IN_PLACE && !mover.airborne) {
      // Turning in place, the move stick at rest (FUN_00586570 -> FUN_00586050, FUN_00584c60, FUN_005845c0): the
      // stance's step clip, its speed set each tick by the turn (FUN_00583960).
      const name = stance === 'prone' ? this.anims.proneTurn : stance === 'crouch' ? this.anims.crouchStep : this.anims.step;
      const m = name === null ? undefined : this.motions.get(name);
      if (m) {
        return {
          key: `turn:${stance}`, rebuild: true, snapHalf: stance !== 'prone',
          nodes: () => [{ motion: m, weight: 1, speed: nodeSpeed(m, turnStepSpeed(turn, stance)), offset: 0 }],
        };
      }
    }
    if (stance === 'crouch') {
      // CROUCH-IDLE-DRAW: the command the idle is drawn from, when the snapshot names one (the body's own poses)
      const seq = CROUCH_IDLE_DRAW_ADAPTATION === 'command' ? mover.idleSeq : undefined;
      return {
        key: 'idle:crouch', ...(seq !== undefined ? { draw: seq } : {}), nodes: () => {
          // CROUCH_IDLE_REDRAW_PLACEHOLDER 'each-idle-start': kept while this play lasts, drawn again at each new one
          const kept = CROUCH_IDLE_REDRAW_PLACEHOLDER === 'each-idle-start' && this.play?.key === 'idle:crouch' && this.play.pick && (seq === undefined || this.play.pickSeq === seq) ? this.play.pick : undefined;
          const pick = kept ?? this.crouchIdle(seq);
          return pick ? [{ motion: pick, weight: 1, speed: nodeSpeed(pick, 1), offset: 0 }] : [];
        },
      };
    }
    return stance === 'prone' && this.anims.prone !== null ? one('idle:prone', this.anims.prone) : one('idle:stand', this.anims.stand);
  }

  /**
   * `CROUCH_IDLES`: one of the crouch's three, by their chances (`idleOf`); the plain crouch when the others are not on
   * hand. The draw: the command's (`idleDraw(seq)`, CROUCH-IDLE-DRAW) when the snapshot names one, else this animator's own.
   */
  private crouchIdle(seq?: number): Motion | undefined {
    const on = this.anims.crouch.filter((c) => this.motions.has(c.clip));
    // PISTOL-CROUCH (2026-12-19; reading, pending review): with the pistol in the hand the Crouch action is the pistol's
    // pair (`FUN_0058c820` D:L448155-448195, through the anim set's pair table, `+0x5c`, with `m_item` 2; the clip picked
    // from that type's record, `FUN_00588bc0` D:L446076-446091), whose mode holds the pistol's own crouch alone: here the
    // idle with a pistol version (`PISTOL_ANIMS`; the plain crouch, laid with `seal_p_crouch`). A capture of the original
    // (seat-shadow's crouch-idle leg E, 2026-12-19: memory reads, free-run, unscored): 9 of 9 crouched rests with the
    // pistol up stood on the pistol's crouch, root 5.625. Was: one of the three drawn, the alert two on the rifle's clips.
    const pool = this.weapon === 'pistol' ? on.filter((c) => { const v = PISTOL_ANIMS[c.clip]; return v !== undefined && this.motions.has(v); }) : on;
    const c = idleOf(pool.length ? pool : on, seq !== undefined ? idleDraw(seq) : this.random());
    return c ? this.motions.get(c.clip) : undefined;
  }

  /**
   * A new play (`FUN_0028dc90`): the pose on screen frozen for the cross-fade over the new main motion's `BlendTime`;
   * the phase kept from a looped play into a looped one, a backwards one-shot started at its end. `covered` (PAR-85): a
   * throw on the stack's top covers it -- the stack draws its top alone (`FUN_00577ea0` D:L437430-437455) -- so no
   * cross-fade starts and the one running (the throw's push) runs on. ACTION_CLOCK_START_READING (LATER 3071): a mover
   * action's one-shot already under way starts at its own clock -- its progress one step (`dt`, at least a tick) back,
   * the step that follows then advancing it to `t` -- so one first seen at its first tick starts as before.
   */
  private start(wanted: Wanted, covered = false, dt = 0): Play {
    const nodes = wanted.nodes();
    const prev = this.play;
    const main = nodes[0]?.motion;
    const looped = main?.looped ?? true;
    const backwards = wanted.backwards === true;
    let phase = 0;
    const lead = wanted.clock ? wanted.clock.t - Math.max(dt, TICK) : 0;
    if (main && !looped && wanted.clock && lead > 0) phase = oneShotPhase(lead / wanted.clock.seconds, main.frames, backwards);
    else if (backwards && main) phase = main.end;
    else if (prev && prev.looped && looped) phase = prev.phase;
    if (wanted.snapHalf && prev) {
      const at = Math.trunc(prev.phase * 60);
      if (at >= 17 && at <= 47) phase = 0.5;
    }
    const play: Play = { key: wanted.key, nodes, phase, looped, backwards };
    if (wanted.key === 'idle:crouch' && main) { play.pick = main; if (wanted.draw !== undefined) play.pickSeq = wanted.draw; }
    if (!nodes.length) return play;
    if (prev && !covered) {
      // The snapshot holds the pose drawn, the aim's twist in it when one was drawn (`shown` carries it, `aim`;
      // research 211 §3.4, G3): a play the twist does not run on (`NoPitchtwist`, `FUN_00587a30` reads its last node)
      // eases it out rather than in one frame (17 degrees at the spine aiming 20 up, the gun hot, at a standing swap's
      // start), and one it runs on again eases it back in (PAR-95). *Was* (G3): `twisted` frozen in for a
      // `NoPitchtwist` play only.
      this.from = this.freeze(this.main(prev).motion.name);
      this.blendElapsed = 0;
      this.blendLength = main!.blendTime;
      this.retarget();
    }
    this.feet = { left: false, right: false };
    this.emit({ kind: 'play', clip: main!.name, play: wanted.key });
    return play;
  }

  /**
   * `FUN_0028e3e0` on the playing play: the pose on screen frozen, and a cross-fade from it over `seconds` into the play
   * as it runs on -- same nodes, same phase. `FUN_00586c10` does this when it snaps a stick axis (0.2 s), which is what
   * keeps letting go of a diagonal's side from popping the body from the blend to the straight run in one tick.
   */
  private snapshot(seconds: number): void {
    const play = this.play;
    if (!play || !play.nodes.length) return;
    this.from = this.freeze(this.main(play).motion.name);      // the held weapon's shown local too: it fades with the arms
    this.blendElapsed = 0;
    this.blendLength = seconds;
    this.retarget();
  }

  /**
   * OT.R67: a pose frozen under the prone-pop's rise (a play's change, a snap): still standing on the ground with no
   * action or move, the rise runs on from the pose now frozen to its own end, its progress kept (Benny's `client.js`);
   * else it ends, and the new cross-fade is the play's own.
   */
  private retarget(): void {
    const r = this.rise, s = this.seen;
    if (!r) return;
    if (!s || s.stance !== 'stand' || s.action || s.traversal || s.airborne) { this.rise = null; return; }
    r.base = blendWeight(r.seconds > 0 ? r.elapsed / r.seconds : 1);
  }

  /** The cross-fade's weight now (1 with none): the play's own (`blendWeight` over its length), or OT.R67's rise. */
  private mix(): number {
    if (!this.from) return 1;
    const r = this.rise;
    if (!r) return blendWeight(this.blendLength > 0 ? this.blendElapsed / this.blendLength : 1);
    if (r.base >= 1) return 1;
    const p = blendWeight(r.seconds > 0 ? r.elapsed / r.seconds : 1);
    return Math.max(0, Math.min(1, (p - r.base) / (1 - r.base)));
  }

  /** The play's heaviest node: its clip names the play in the stats. */
  private main(play: Play): PlayNode {
    let best = play.nodes[0]!;
    for (const n of play.nodes) if (n.weight > best.weight) best = n;
    return best;
  }

  /** The callbacks each node's motion crosses on this step, then the footfalls of a moving locomotion play. */
  private fire(play: Play, before: number, after: number, backwards: boolean, stepping: boolean): void {
    for (const n of play.nodes) {
      for (const c of n.motion.callbacks) {
        if (crosses(c.phase, before, after, play.looped, backwards)) this.emit({ kind: 'callback', clip: n.motion.name, name: c.name, phase: c.phase });
      }
    }
    if (!stepping) return;
    const frac = after - Math.floor(after), clip = this.main(play).motion.name;
    if (frac > 0 && frac < 0.5) {
      if (!this.feet.left) { this.feet.left = true; this.emit({ kind: 'footfall', foot: 'left', clip }); }
    } else this.feet.left = false;
    if (frac > 0.5 && frac < 1) {
      if (!this.feet.right) { this.feet.right = true; this.emit({ kind: 'footfall', foot: 'right', clip }); }
    } else this.feet.right = false;
  }

  private emit(e: AnimEvent): void {
    for (const l of this.listeners) l(e);
  }

  /**
   * The node's clip (the pistol's version is laid over it per node: `pistolOf`). LATER 504: under the launcher's set the
   * set's own rows (`LAUNCHER_ANIMS`): its "Crouch" `seal_launcher` and "Crouch step" `seal_launcher_step` for the Seal
   * set's (`animset.rdr` "launcher anim set"), when the pack has them.
   */
  private clipOf(motion: Motion): MotionClip {
    if (this.launcherSet) {
      const name = LAUNCHER_ANIMS[motion.name];
      const c = name ? this.motions.get(name)?.clip : undefined;
      if (c) return c;
    }
    return motion.clip;
  }

  /**
   * LATER 504: the launcher's anim set on the body (`./play`: the launcher up, and through the still lower), its rows
   * drawn from the next frame cross-fading from the pose on screen over the playing motion's `BlendTime`, as `setWeapon`
   * does -- the set's change freezes the pose and fades (`FUN_0058c350` D:L447976, D:L447993).
   */
  setLauncherSet(on: boolean): void {
    if (on === this.launcherSet) return;
    this.launcherSet = on;
    if (this.play && this.play.nodes.length) {
      this.from = this.freeze(this.main(this.play).motion.name);
      this.blendElapsed = 0;
      this.blendLength = this.main(this.play).motion.blendTime;
      this.retarget();
    }
  }
  private launcherSet = false;

  /**
   * The pistol's version of a node's motion (`PISTOL_ANIMS`), when the SEAL holds the pistol and the pack has it: the
   * sub-node `FUN_0057a330` (438760-438850) hangs under the node through `FUN_0058c9e0` at weight 1, which
   * `FUN_00576bb0` lays over the node's parts it carries (`FUN_00577ea0`), before the nodes are merged.
   */
  private pistolOf(motion: Motion): MotionClip | null {
    if (this.weapon !== 'pistol') return null;
    const name = PISTOL_ANIMS[motion.name];
    return (name && this.motions.get(name)?.clip) || null;
  }

  /**
   * The held item (the WEAPON workstream's sidearm switch): the rifle's clips or the pistol's versions laid over them
   * (`PISTOL_ANIMS`), from the next frame, cross-fading from the pose on screen over the playing motion's `BlendTime`
   * [reading: the swap's own clips, `seal_rifle2pistol`..., are the weapon's to play].
   */
  setWeapon(weapon: Weapon): void {
    if (weapon === this.weapon) return;
    this.weapon = weapon;
    if (this.play && this.play.nodes.length) {
      this.from = this.freeze(this.main(this.play).motion.name);
      this.blendElapsed = 0;
      this.blendLength = this.main(this.play).motion.blendTime;
      this.retarget();
    }
  }

  /**
   * Samples every node at the shared phase, merges them (`mergeRotations`; the translations a weighted sum,
   * `FUN_00577000`), lays the pistol and the pose layers over, cross-fades from the frozen pose, writes the skeleton,
   * then turns the spine toward the aim and banks the run (`aim`).
   */
  private pose(mover: MoverSnapshot): void {
    const play = this.play!;
    const n = this.bind.length;
    this.layer = null;
    const acc = this.poseAcc, counts = this.poseCount;
    for (let i = 0; i < n; i++) {
      const a = acc[i]!;
      a.q = this.zeroRotation; a.t[0] = 0; a.t[1] = 0; a.t[2] = 0; a.w = 0;
      counts[i] = 0;
    }
    const mainNode = this.main(play);
    // The pose layers' context (built here, before the nodes are sampled, so a layer's sub-nodes go into their node:
    // FL-0) and each layer's sub-nodes for this step (`PoseLayer.nodes`), aligned with the weighted nodes below.
    const context = this.poseLayers.length ? this.layerContextOf(play, mainNode) : null;
    const subs = this.nodeSubs;
    subs.length = 0;
    if (context) for (const layer of this.poseLayers) subs.push(layer.nodes ? layer.nodes(context) : null);
    let slot = 0, used = 0;
    for (let k = 0; k < play.nodes.length; k++) {
      const node = play.nodes[k]!;
      if (!(node.weight > 0)) continue;
      const u = used++;
      const clip = this.clipOf(node.motion);
      let frame: number;
      if (play.looped) frame = (((play.phase + node.offset) % 1) + 1) % 1 * clip.frameCount;
      else frame = Math.min(play.phase, node.motion.end) * clip.frameCount;
      const parts = this.sample(slot++);
      sampleClipInto(clip, frame / clip.rate, play.looped ? LOOPED : ONCE, parts);
      const count = clip.parts.length;
      const pistol = this.pistolOf(node.motion);
      if (pistol) {
        const over = this.sample(slot++);
        sampleClipInto(pistol, ((frame / clip.frameCount) * pistol.frameCount) / pistol.rate, play.looped ? LOOPED : ONCE, over);
        const overCount = pistol.parts.length;
        // The node's parts the pistol's clip lacks, then the pistol's (was `[...parts.filter(...), ...over]`).
        const merged = this.merged;
        let m = 0;
        for (let j = 0; j < count; j++) {
          const p = parts[j]!;
          let has = false;
          for (let o = 0; o < overCount; o++) if (over[o]!.name === p.name) { has = true; break; }
          if (!has) merged[m++] = p;
        }
        for (let o = 0; o < overCount; o++) merged[m++] = over[o]!;
        this.addNode(merged, m, u, node.weight, node.motion.lateral);
        if (node === mainNode) this.layer = pistol;
      } else this.addNode(parts, count, u, node.weight, node.motion.lateral);
    }
    for (let i = 0; i < n; i++) {
      const q = mergeRotationsWithScratch(this.poseRotations[i]!, counts[i]!, this.mergeScratch);
      if (q) { const own = acc[i]!.own; copy4(q, own); acc[i]!.q = own; }
    }
    // PB-2b (research 77 §10, research 215 §7.3; reading, pending review): a node no node of the play tracks keeps its
    // last local -- the pose writes only what a clip tracks (`FUN_005777d0` D:L437201-437230, D:L437257-437291; the pop
    // `FUN_00577700` D:L437155-437170), nothing lays the bind again after the body's build (`FUN_0028e480`, D:L419660),
    // and the cross-fade mixes a node with its own snapshot (`FUN_0028e0d0`, D:L135285-135306). A held item's node keeps
    // the local drawn and its frame (`heldShown`). Every clip, every node. *Was:* the bind. (The turret's hold draws no
    // rifle node: the mount clip's phase stows it on its carry, `TraversalPose.mounts`, research 215 s7.3.)
    const untracked = this.untracked, target = this.target;
    for (let i = 0; i < n; i++) {
      const a = acc[i]!, to = target[i]!;
      untracked[i] = false;
      if (!(a.w > 0)) {
        untracked[i] = true;
        // LATER 2397: but the `launcher` node, which a clip with no track for it unbinds at the gear's place.
        const last = i === this.launcherIdx ? launcherGear() : this.heldShown.get(i)?.local ?? this.shown[i]!;
        copy4(last.q, to.q); copy3(last.t, to.t);
        continue;
      }
      const len = Math.hypot(a.q[0], a.q[1], a.q[2], a.q[3]) || 1;
      const t = to.t;
      if (this.clipTranslation[i]) { t[0] = a.t[0] / a.w; t[1] = a.t[1] / a.w; t[2] = a.t[2] / a.w; } else copy3(this.bind[i]!.t, t);
      // FUN_0057a330 (439110-439130): the root's x and z are zeroed after the update -- the travel is the velocity's
      if (i === this.root) { t[0] = 0; t[2] = 0; }
      if (i === this.root && this.rootOverride !== null) t[1] = this.rootOverride;   // TRAVERSAL SEAM: the move's root
      if (i === this.root && this.rootTurn) { copy4(this.rootTurn, to.q); continue; } // TRAVERSAL SEAM: the move turns it
      to.q[0] = a.q[0] / len; to.q[1] = a.q[1] / len; to.q[2] = a.q[2] / len; to.q[3] = a.q[3] / len;
    }
    const held = this.heldIdx;
    // WEAPON: the frame each held node's track is in (`SPINE_HELD_CLIPS`): the main clip's, and the overlay's where its
    // frame is not the main clip's -- that one is kept unmixed (`overlaidOn`), a rifle on the back is not eased into one
    // in the hand.
    const mainClip = mainNode.motion.name;
    for (let k = 0; k < held.length; k++) this.overlaidOn[k] = false;
    // LATER 2397: a pose layer or the overlay that carries a `launcher` track binds the node to it (its frame the track's).
    let launcherLaid = false;
    // The pose layers (`addPoseLayer`: the weapon's fire set and reload, `./weaponPose`), each over what is below it.
    this.layerNoTwist = false;
    if (context) {
      for (const layer of this.poseLayers) {
        const over = layer.sample(context);
        if (over?.noPitchtwist) this.layerNoTwist = true;       // the gate is the play's, not its cross-fade's weight
        // The layer's own play change (a still reload cut: FUN_005870e0's new play and the overlay's body+0x10d0 = 0.4)
        // cross-fades the whole body from the pose on screen -- the same snapshot the stick's snap takes -- unless the
        // mover's play changed this very frame and `start` already froze it: a throw's pop with the stick let go hands
        // the cross-fade to the ground's own play started on the pop's frame, from the throw's last drawn pose, over that
        // play's `BlendTime` (THROW_RELEASED_STICK_END_READING: inferred, not traced). A push onto the stack (`top`,
        // PAR-85) snapshots the pose drawn whatever else started this frame (`FUN_0028dc90` D:L135215-135220), the twist
        // drawn in it (research 211 G3, as `start`; PAR-95: `shown` carries it, so every snapshot holds it, not only a
        // `NoPitchtwist` top's as before).
        // A still reload's push (`push`, PAR-95's F1) is the same.
        if (over?.crossFade !== undefined && over.crossFade > 0 && (over.top || over.push || !(this.from && this.blendElapsed === 0))) {
          this.snapshot(over.crossFade);
          this.blendElapsed = Math.max(0, over.crossFadeRun ?? 0);
        }
        if (!over || !(over.weight > 0)) continue;
        const w = Math.min(1, over.weight);
        const top = over.top === true, carried = this.carried;
        if (top) carried.fill(false);
        for (let j = 0; j < over.parts.length; j++) {
          const p = over.parts[j]!;
          const i = partIndex(this.skeleton, over.parts, p.name);
          if (i < 0) continue;
          if (i === this.launcherIdx) launcherLaid = true;
          if (top) carried[i] = true;
          const to = target[i]!, t = this.layerT;
          if (i === this.root) { t[0] = 0; t[1] = p.translation[1]; t[2] = 0; }
          else copy3(this.clipTranslation[i] ? p.translation : this.bind[i]!.t, t);
          if (w >= 1) { copy4(p.rotation, to.q); copy3(t, to.t); }
          else {
            slerpInto(to.q, p.rotation, w, to.q);
            to.t[0] = to.t[0] + (t[0] - to.t[0]) * w; to.t[1] = to.t[1] + (t[1] - to.t[1]) * w; to.t[2] = to.t[2] + (t[2] - to.t[2]) * w;
          }
        }
        // The top's missing parts hold the pose last drawn (PISTOL_ONESHOT_PARTS_READING: the pistol's throws' legs).
        if (top) for (let i = 0; i < n; i++) if (!carried[i]) { copy4(this.shown[i]!.q, target[i]!.q); copy3(this.shown[i]!.t, target[i]!.t); }
      }
    }
    // The overlay play (the moving swap, `FUN_0028d860(anim+0x180, ...)`): laid over the parts it carries at 1.0
    // (`FUN_00577ea0` 437455-437461, `FUN_00576bb0`) after the pose layers -- over the merged main channel, its Fire
    // sub-nodes included (research 150 §3.5): with the gun hot the arms are the swap's, not the Fire run's (research
    // 211 §4 G1: under the Fire layer they stayed 30-45 degrees off the clip) -- at 1.0 from its first key to its last
    // on the second channel's clock (the mover's `seconds`, playback x (n-1)/n; its key t / playback x n,
    // `FUN_0028d170` 134703-134737). Its blend in and out is the body's: a cross-fade from the pose on screen over
    // `OVERLAY_BLEND` at its start and after its last key (`FUN_0057a010` 438627-438633, `FUN_00579ef0` 438544-438547,
    // `FUN_00576860` 436643; research 150 §3.5) -- not a fade of its own weight inside the clip, which put the arms back
    // on the run while the pistol was handed at 0.79 (research 211 G2). A play change this very frame (a standing swap
    // the stick cuts into it) has its own cross-fade already, as the reload layer's carry-over does.
    const ovKey = mover.overlay ? mover.overlay.serial ?? 0 : null;
    if (ovKey !== this.overlayKey) {
      this.overlayKey = ovKey;
      if (!(this.from && this.blendElapsed === 0)) this.snapshot(OVERLAY_BLEND);
    }
    this.overlayName = null;
    const ov = mover.overlay ? this.motions.get(mover.overlay.clip) : undefined;
    if (ov && mover.overlay) {
      const o = mover.overlay, run = Math.min(1, Math.max(0, o.t / o.seconds)) * ov.end;
      const phase = o.reversed ? ov.end - run : run;
      const parts = this.overlaySample;
      sampleClipInto(ov.clip, (phase * ov.clip.frameCount) / ov.clip.rate, LOOPED, parts);
      const count = ov.clip.parts.length;
      this.overlayName = ov.name;
      for (let j = 0; j < count; j++) {
        const p = parts[j]!;
        const i = this.slotOf(parts, count, p.name);
        if (i < 0 || i === this.root) continue;
        if (i === this.launcherIdx) launcherLaid = true;
        const to = target[i]!;
        copy3(this.clipTranslation[i] ? p.translation : this.bind[i]!.t, to.t);
        copy4(p.rotation, to.q);
        const k = held.indexOf(i);
        if (k >= 0 && this.onSpine(i, ov.name) !== this.onSpine(i, mainClip)) {
          this.overlaidOn[k] = true;
          this.overlaidSpine[k] = this.onSpine(i, ov.name);
          copy4(to.q, this.overlaidLocal[k]!.q); copy3(to.t, this.overlaidLocal[k]!.t);
        }
      }
    }
    const w = this.mix();
    if (w >= 1) this.from = null;
    this.built = target;                                         // PAR-95: what `aim` lays the twist on
    this.builtMix = w;
    // WEAPON: the held nodes cross-fade with the arms -- the hold in the hand changes from clip to clip (the run left
    // turns the rifle 35 degrees from the stand's; the owner's playtest, 2026-09-29: a hot rifle snapped out of the
    // hands at a strafe's start and stop) -- except across frames (the hand's and `spinelo`'s at a swap's ends: the
    // owner's earlier playtest, the rifle snapped in front of the SEAL). The overlay's own channel is never mixed with
    // the main clip's in another frame, but it cross-fades from the pose on screen when that is in its frame: a standing
    // swap the stick turns into the moving one holds the rifle on `spinelo` in both clips, and no re-parent runs there
    // (the review of C3-MOUNT, 2026-10-04: it snapped 3.5 units while the body eased; research 150 §3).
    for (let k = 0; k < held.length; k++) {
      const i = held[k]!;
      const last = this.heldShown.get(i);
      // PB-2b: an untracked held node stays in the frame it was last drawn in. LATER 2397: the `launcher` node's frame is
      // the gear's (`spine` true) where nothing tracks it, its track's where something does: the two are never mixed.
      const spine = i === this.launcherIdx ? untracked[i] === true && !launcherLaid
        : untracked[i] ? last?.spine ?? false : this.onSpine(i, mainClip);
      const toLocal = this.overlaidOn[k] ? this.overlaidLocal[k]! : target[i]!;
      const toSpine = this.overlaidOn[k] ? this.overlaidSpine[k]! : spine;
      const from = this.from?.held.get(i);
      const h = this.heldOwn[k]!;
      if (from && from.spine === toSpine) mixLocalInto(from.local, toLocal, w, h.local);
      else { copy4(toLocal.q, h.local.q); copy3(toLocal.t, h.local.t); }
      h.spine = toSpine;
      if (last !== h) this.heldShown.set(i, h);
    }
    const tilt = mover.rootTilt ?? null;
    const fromPose = this.from?.pose;
    for (let i = 0; i < n; i++) {
      const to = target[i]!;
      const from = fromPose?.[i];
      const shown = this.shown[i]!;
      // LATER 2397: the `launcher` node drawn as `heldLocal` gives it (its prop is posed from this local, `Play.heldNode`):
      // the gear and the track are not cross-faded into each other with the body.
      const own = i === this.launcherIdx ? this.heldShown.get(i)?.local : undefined;
      if (own) { copy4(own.q, shown.q); copy3(own.t, shown.t); }
      else if (!from) { copy4(to.q, shown.q); copy3(to.t, shown.t); }
      else mixLocalInto(from, to, w, shown);
      // PRONE-TILT: the rule's write over the root's rotation (D:L413274-413279), the snapshot a push freezes holding it.
      if (i === this.root && tilt) copy4(tilt, shown.q);
      this.skeleton.setLocal(i, partMatrixInto(shown.q, shown.t, this.local16));
    }
    // LATER 1221: the world composed once, at the aim's end (`aim`'s `finally`), not after each write.
    this.poseDirty = true;
    this.aim(play, mover);
  }

  /** HIT-ALLOC: the sample slot `k`'s parts (`sampleClipInto`'s scratch), made on first use. */
  private sample(k: number): PartPose[] {
    return this.samples[k] ?? (this.samples[k] = []);
  }

  /** `partIndex` over `parts[0..count)` (a scratch list longer than its use; HIT-ALLOC). */
  private slotOf(parts: readonly PartPose[], count: number, name: string): number {
    const i = this.skeleton.indexOf(name);
    if (i >= 0 || name !== HELD_ALIAS) return i;
    for (let k = 0; k < count; k++) if (parts[k]!.name === HELD_PART) return -1;
    return this.skeleton.indexOf(HELD_PART);
  }

  /**
   * The pose layers' context: the play's main clip at its phase and every weighted node at its own (PAGE-AIM-ALLOC, a
   * browser adaptation: the same floats; was a closure, a filtered and mapped list and a context made per step). The
   * context and its nodes are the animator's own, rewritten each step -- a layer reads them inside `nodes` or `sample`
   * and keeps none of them.
   */
  private layerContextOf(play: Play, main: PlayNode): LayerNodeContext {
    const phase = layerPhase(play, main);
    const nodes = this.layerNodes, pool = this.layerNodePool;
    let used = 0;
    for (let k = 0; k < play.nodes.length; k++) {
      const n = play.nodes[k]!;
      if (!(n.weight > 0)) continue;
      const e = pool[used] ?? (pool[used] = { clip: n.motion.clip, frame: 0, phase: 0, weight: 0 });
      e.clip = n.motion.clip; e.frame = layerPhase(play, n) * n.motion.frames; e.phase = layerPhase(play, n); e.weight = n.weight;
      nodes[used++] = e;
    }
    nodes.length = used;
    const context = this.layerContext ?? (this.layerContext = { clip: main.motion.clip, frame: 0, phase: 0, nodes });
    context.clip = main.motion.clip; context.frame = phase * main.motion.frames; context.phase = phase; context.nodes = nodes;
    return context;
  }

  /**
   * FL-0: weighted node `u`'s parts into the merge, each pose layer's sub-node for it folded in first, in the layers'
   * order (`FUN_00577ea0` D:L437445-437452: the node sampled, then each sub-node on its chain sampled and folded into it
   * by `FUN_00576bb0`; the nodes merged after, D:L437455).
   */
  private addNode(parts: readonly PartPose[], count: number, u: number, weight: number, lateral: boolean): void {
    let list = parts, n = count;
    for (const s of this.nodeSubs) {
      const sub = s ? s[u] : null;
      if (!sub || !(sub.weight > 0)) continue;
      n = this.foldSub(list, n, sub.parts, sub.weight);
      list = this.folded;
    }
    this.add(list, n, weight, lateral);
  }

  /**
   * FL-0: a sub-node folded into its node part by part, as `FUN_00576bb0` (D:L436709-436783) folds the top of the pose
   * stack into the slot below at the sub-node's weight `w`. Only the parts the sub-node carries (its slot's bone index
   * set, D:L436731, D:L436755): at `w` >= 0.999 the sub-node's turn and place, over 0.001 the engine's slerp `w` of
   * the way (`FUN_00306ae0`, D:L436773) and the place lerped (`FUN_001c0768(1 - w, ...)`, D:L436741), at or under 0.001
   * the node's own. The original folds the place only where either slot's `+0x0e` is 0 (D:L436732-436733); the port
   * reads a place only for the parts its `clipTranslation` takes from the clip (`SAMPLED_TRANSLATIONS` and the props,
   * the port's existing reading of `FUN_005777d0`'s `+0x0e`, not re-read here), so folding every place gives the pose
   * the port draws.
   *
   * A part the node lacks: in the original the fold's first loop writes the node slot's bone index from the sub-node's
   * for every part the sub-node carries (D:L436732, inside the condition, before the `+0x0e` test), so the second
   * loop's "node lacks it" copy (D:L436756-436763) never runs; such a part follows the ordinary rule above from
   * whatever the slot held before (`FUN_005777d0` marks it `+0x0c` -1, `+0x0e` 1 and writes no turn), and counts as
   * present in the merge. The port does not reproduce that leftover: it takes the sub-node's part whole
   * (`FIRE_SUB_MISSING_BONE_READING`, where the disc's cases are named: only `do_not_use`, never posed, and `pistol`,
   * the sidearm's node, held by `fireSubNode.disc.test.ts`). Writes the node's own sample in place (the step's scratch,
   * `sample`), lists the result in `folded`, and returns its count.
   */
  private foldSub(parts: readonly PartPose[], count: number, sub: readonly PartPose[], w: number): number {
    const out = this.folded;
    if (out !== parts) for (let j = 0; j < count; j++) out[j] = parts[j]!;
    let m = count;
    const subCount = sub.length;
    // LATER 1221 (a browser adaptation, the same pose): each node part's slot once per fold -- the first `out[j]` (j <
    // count) of each slot, as the scan found it -- where the scan recomputed every part's slot for every sub-node part.
    const first = this.foldFirst;
    for (let j = count - 1; j >= 0; j--) { const i = this.slotOf(out, count, out[j]!.name); if (i >= 0) first[i] = j; }
    for (let s = 0; s < subCount; s++) {
      const sp = sub[s]!;
      const i = this.slotOf(sub, subCount, sp.name);
      if (i < 0) continue;
      const at = first[i] ?? -1;
      const p: PartPose | null = at >= 0 ? out[at]! : null;
      if (!p) { if (FIRE_SUB_MISSING_BONE_READING === 'whole') out[m++] = sp; continue; }
      if (w >= 0.999) { copy4(sp.rotation, p.rotation); copy3(sp.translation, p.translation); }
      else if (w > 0.001) {
        slerpInto(p.rotation, sp.rotation, w, p.rotation);
        const t = p.translation, st = sp.translation;
        t[0] = t[0] + (st[0] - t[0]) * w; t[1] = t[1] + (st[1] - t[1]) * w; t[2] = t[2] + (st[2] - t[2]) * w;
      }
    }
    first.fill(-1);
    return m;
  }

  /**
   * One node's parts into the merge: each part's rotation (the sample's own array, read by the merge this step) and its
   * weighted translation; a part the node lacks gets a null rotation at the node's weight (gives way in the merge).
   */
  private add(parts: readonly PartPose[], count: number, weight: number, lateral: boolean): void {
    const n = this.bind.length, acc = this.poseAcc, seen = this.poseSeen;
    seen.fill(false);
    for (let k = 0; k < count; k++) {
      const p = parts[k]!;
      const i = this.slotOf(parts, count, p.name);
      if (i < 0) continue;
      const a = acc[i]!;
      seen[i] = true;
      this.rotation(i, p.rotation, weight, lateral);
      a.t[0] += p.translation[0] * weight; a.t[1] += p.translation[1] * weight; a.t[2] += p.translation[2] * weight;
      a.w += weight;
    }
    for (let i = 0; i < n; i++) if (!seen[i]) this.rotation(i, null, weight, lateral);
  }

  /** A rotation entry for part `i` (pooled: `poseRotations[i]`'s next, `poseCount[i]` of them in use). */
  private rotation(i: number, q: Quat | null, w: number, lateral: boolean): void {
    const pool = this.poseRotations[i]!, k = this.poseCount[i]!++;
    const e = pool[k] ?? (pool[k] = { q: null, w: 0, lateral: false });
    e.q = q; e.w = w; e.lateral = lateral;
  }

  /** Whether held node `i`'s track in `clip` is the rifle's place on `spinelo` (`SPINE_HELD_CLIPS`). */
  private onSpine(i: number, clip: string): boolean {
    return i === this.rifleIdx && SPINE_HELD_CLIPS.has(clip);
  }

  /** TRAVERSAL SEAM: the clip's root rotation at its key 0 (`holdRootTurn`), or null with no root track (HIT-ALLOC: owned). */
  private clipRootTurn(clip: MotionClip): Quat | null {
    const parts = this.rootTurnSample;
    sampleClipInto(clip, 0, ONCE, parts);
    for (let k = 0; k < clip.parts.length; k++) {
      if (parts[k]!.name === ROOT) { copy4(parts[k]!.rotation, this.rootTurnBuf); return this.rootTurnBuf; }
    }
    return null;
  }

  /** `q` with the head look's turn of part `i` this frame after it (`lookTurn`), into `out`; `q` itself without one. */
  private looked(i: number, q: readonly number[], out: Quat): Quat {
    const l = this.lookHas[i] ? this.lookQ[i] : null;
    if (l) return qmulInto(q, l, out);
    copy4(q, out);
    return out;
  }

  /**
   * The spine after the clips (`FUN_0057a330` decomp 439152-439204): the upper body turned toward the aim
   * (`FUN_005aca70`; not prone, not on a clip flagged `NoPitchtwist` -- `FUN_00587a30` reads the play's last node) and
   * the run's bank on `spinelo` -- `BANK_FACTOR x` the turn `x` the local z speed about its parent's z, 3.1 degrees
   * into a full turn at the run (web research 83), on the floor only.
   * - The twist is the pose's (PAR-95, research 251 section 12.9): `FUN_005aca70` reads the spine parts' model
   *   transforms as built (`FUN_002869d0`, D:L465268, D:L465272) and writes their rotations (D:L465304-465307,
   *   D:L465326-465329) inside the driver (D:L418454), before the snapshot blend mixes the frozen pose over them
   *   (`FUN_00576860` D:L418455, `FUN_0028e0d0` D:L135285-135306). So it is laid on the pose built (`built`), then
   *   mixed with the frozen pose by the cross-fade's weight, and `shown` keeps it: the next snapshot holds the pose
   *   drawn, with or without its twist -- out of a `NoPitchtwist` play the twist eases back in, into one it eases
   *   out (research 211 G3).
   *   *Was:* written over the frame's pose after the cross-fade, frozen into a `NoPitchtwist` play's snapshot only
   *   (`twisted`), so at that play's end it came back in one frame.
   * - The head look and the bank stay written over the frame's pose, not kept in the pose the next cross-fade leaves
   *   (the game's snapshot would carry them, D:L439152-439191 and D:L439196-439204 being the driver's too; a tenth of a
   *   degree's difference for the bank).
   */
  /**
   * LATER 1221: the aim's writes (the head look, the twist's rebuild, the bend and the bank) and then, on every way out of
   * it, the world composed once if any write left it stale (`poseDirty`): one whole `update` a step where there were up to
   * four (the original keeps no palette between its rotation writes, `FUN_0057a330`; a node's place is walked on demand).
   */
  private aim(play: Play, mover: MoverSnapshot): void {
    try { this.aimWrites(play, mover); } finally { if (this.poseDirty) { this.skeleton.update(); this.poseDirty = false; } }
  }

  private aimWrites(play: Play, mover: MoverSnapshot): void {
    this.lastBank = 0;
    this.lastTwist = 0;
    this.lookOn = false;
    const stance: Stance = mover.stance ?? (mover.crouched ? 'crouch' : 'stand');
    const weight = mover.aimWeight ?? AIM_WEIGHT_PLACEHOLDER;
    // The head look (FUN_0057a330 439152-439191, `./headLook`): with the rifle down or the rotator still turning, not
    // prone (the prone head turn is action 0x1a's clip) and not on a ladder or a hang (FUN_00587b40), the rotator runs
    // (FUN_005ad920) and the head, the neck and the spine take its turn after the clips (FUN_005ad5b0). Not in the
    // death landing either: FUN_005af590 pushes `Land forward` in state 8, which FUN_00587b40 refuses.
    // DEAD-HEAD-LOOK: nor on any dead body (`mover.dead`), its death clip drawn or not -- FUN_0057a330 runs the rotator
    // only when FUN_00587b40 answers (D:L439156-439177), and FUN_00587b40 answers false with the state word `+0x174` at
    // 8, the dead's (D:L445494-445496; an empty action stack answers true, D:L445489-445492, which a dead body with
    // its death action does not have).
    const lookHas = this.lookHas;
    lookHas.fill(false);
    if (stance !== 'prone' && !mover.traversal && !mover.dead && mover.action?.name !== 'landDeath' && (weight === 0 || !this.look.done)) {
      this.look.advance(this.lookDt);
      let turned = 0;
      for (let k = 0; k < HEAD_LOOK_NODES.length && !mover.headAhead; k++) {
        const name = HEAD_LOOK_NODES[k]!, i = this.skeleton.indexOf(name);
        if (i >= 0) { if (!lookHas[i]) turned++; lookHas[i] = true; this.lookQ[i] = this.look.quat(name); }
      }
      if (turned) {
        this.lookOn = true;
        for (let k = 0; k < HEAD_LOOK_NODES.length; k++) {
          const i = this.skeleton.indexOf(HEAD_LOOK_NODES[k]!);
          if (i >= 0) this.skeleton.setLocal(i, partMatrixInto(this.looked(i, this.shown[i]!.q, this.lookedQ), this.shown[i]!.t, this.local16));
        }
        this.poseDirty = true;                                   // LATER 1221: composed where read, and at the aim's end
      }
    }
    const lo = this.skeleton.indexOf('spinelo'), hi = this.skeleton.indexOf('spinehi');
    if (lo < 0 || hi < 0) return;
    const last = play.nodes[play.nodes.length - 1]?.motion;
    // A cross-fade running: the skeleton holds the pose mixed, so the twist's read of the pose built rewrites it (and
    // the whole pose drawn is written back below).
    let rebuilt = false;
    // FUN_0057a330 439192: the twist only with the rifle's weight over 0, scaled by it (FUN_005aca70); FUN_00587a30 reads
    // the main channel's last node's flag -- a still reload laid as a layer stands for that play (`layerNoTwist`).
    if (stance !== 'prone' && last && !last.noPitchtwist && !this.layerNoTwist && mover.pitch !== undefined && weight > 0) {
      const from = this.from, built = this.built;
      if (from) {
        for (let i = 0; i < built.length; i++) this.skeleton.setLocal(i, partMatrixInto(this.looked(i, built[i]!.q, this.lookedQ), built[i]!.t, this.local16));
        this.poseDirty = true;                                   // LATER 1221
        rebuilt = true;
      }
      const p = (mover.pitch * Math.PI) / 180;
      const aimDir = this.aimDir;
      aimDir[0] = 0; aimDir[1] = Math.sin(p); aimDir[2] = -Math.cos(p);
      // LATER 1221: the two parts read here composed with their ancestors (the same floats a whole `update` gives them).
      this.skeleton.updateChain(lo); this.skeleton.updateChain(hi);
      const palette = this.skeleton.palette();
      // Laid on the pose built, then the cross-fade's mix (`mixLocalInto`'s slerp: FUN_0028e0d0's FUN_00306ae0).
      this.lay(lo, this.turn(palette[lo]!, aimDir, weight * TWIST_SHARE.spinelo));
      this.lay(hi, this.turn(palette[hi]!, aimDir, weight * TWIST_SHARE.spinehi));
    }
    let localLo = this.looked(lo, this.shown[lo]!.q, this.loQ);
    const localHi = this.looked(hi, this.shown[hi]!.q, this.hiQ);
    // Research 442: the recoil bend (FUN_0057b550, called at D:L439196 after the look and the twist, before the bank at
    // D:L439197-439204): each table bone's bend composed before its rotation, v x its offset on its translation
    // (`./recoilBend` `layBend`). The spine's here, under the bank; the other bones' after the cross-fade's rewrite below.
    const bend = mover.recoilBend, bendRows = bend && bend.value > 0 ? bendTable(stance, bend.hand) : null;
    let loT: readonly [number, number, number] = this.shown[lo]!.t, hiT: readonly [number, number, number] = this.shown[hi]!.t;
    let localHiBent: readonly [number, number, number, number] = localHi;
    if (bendRows) {
      for (const r of bendRows) {
        const i = this.skeleton.indexOf(r.bone);
        if (i === lo) { const b = layBend(localLo, loT, r, bend!.value); localLo = b.q; loT = b.t; }
        else if (i === hi) { const b = layBend(localHiBent, hiT, r, bend!.value); localHiBent = b.q; hiT = b.t; }
      }
    }
    const yaw = (mover.yaw * Math.PI) / 180;
    const vzLocal = -(mover.vx * -Math.sin(yaw) + mover.vz * -Math.cos(yaw));
    const turnRate = mover.turnRate ?? 0;
    if (!mover.airborne && turnRate !== 0 && vzLocal !== 0) {
      const angle = turnRate * vzLocal * BANK_FACTOR;
      this.lastBank = angle;
      const b = this.bankQ;
      b[0] = 0; b[1] = 0; b[2] = Math.sin(angle / 2); b[3] = Math.cos(angle / 2);
      localLo = qmulInto(b, localLo, this.bankedQ);
    }
    if (!rebuilt && this.lastTwist === 0 && this.lastBank === 0 && !bendRows) return;
    if (rebuilt) {
      for (let i = 0; i < this.shown.length; i++) {
        if (i !== lo && i !== hi) this.skeleton.setLocal(i, partMatrixInto(this.looked(i, this.shown[i]!.q, this.lookedQ), this.shown[i]!.t, this.local16));
      }
    }
    if (bendRows) {
      for (const r of bendRows) {
        const i = this.skeleton.indexOf(r.bone);
        if (i < 0 || i === lo || i === hi) continue;
        const b = layBend(this.looked(i, this.shown[i]!.q, this.lookedQ), this.shown[i]!.t, r, bend!.value);
        this.skeleton.setLocal(i, partMatrixInto(b.q, b.t, this.local16));
      }
    }
    this.skeleton.setLocal(lo, partMatrixInto(localLo, loT, this.local16));
    this.skeleton.setLocal(hi, partMatrixInto(localHiBent, hiT, this.local16));
    this.poseDirty = true;                                       // LATER 1221: the one whole update, in `aim`'s finally
  }

  /** The twist laid on part `i`'s pose built, then the cross-fade's mix with the frozen pose, into `shown` (`aim`). */
  private lay(i: number, twist: Quat): void {
    const on = qmulInto(twist, this.built[i]!.q, this.onQ);
    if (this.from) slerpInto(this.from.pose[i]!.q, on, this.builtMix, this.shown[i]!.q);
    else copy4(on, this.shown[i]!.q);
  }

  /**
   * `FUN_005aca70`'s turn of one spine node toward the aim (decomp 465019-465336), its model transform `world`, `k` the
   * aim weight times the node's share: the cross of the forward and the aim in the node's frame times `k`, as a
   * rotation vector's quaternion (`FUN_003067b0`); adds twice its angle to `lastTwist`. Into `twistQ`.
   */
  private turn(world: ArrayLike<number>, aimDir: Vec, k: number): Quat {
    const q = quatOfMatrixInto(world, this.palQ);
    const inv = this.invQ;
    inv[0] = -q[0]; inv[1] = -q[1]; inv[2] = -q[2]; inv[3] = q[3];
    const a = qrotInto(inv, MODEL_FORWARD, this.aV), b = qrotInto(inv, aimDir, this.bV);
    const v = this.vV;
    v[0] = (a[1] * b[2] - a[2] * b[1]) * k; v[1] = (a[2] * b[0] - a[0] * b[2]) * k; v[2] = (a[0] * b[1] - a[1] * b[0]) * k;
    const m = Math.hypot(v[0], v[1], v[2]);
    this.lastTwist += 2 * m;
    const out = this.twistQ;
    if (m > 0) { out[0] = (v[0] * Math.sin(m)) / m; out[1] = (v[1] * Math.sin(m)) / m; out[2] = (v[2] * Math.sin(m)) / m; out[3] = Math.cos(m); }
    else { out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1; }
    return out;
  }

  /**
   * WEAPON: a held item's node (`rifle`, `pistol`) local this frame, or null before a pose or without the node.
   * `./play` hangs the weapon from this, so the weapon is where the drawn hand holds it:
   * - Cross-faded with the arms, over the same weight, while the pose left and the pose coming hold it in the same
   *   frame: each clip holds the weapon its own way in the hand (the run left's rifle turned 35 degrees from the
   *   stand's, the pistol's 90-degree run 0.7 further out) and the arms change with it (the owner's playtest,
   *   2026-09-29: with the gun hot, a strafe's start and stop snapped the rifle 5.6 units at the muzzle in one frame
   *   while the arms eased, the off hand 2 units off the fore-end).
   * - The two frames a node's track is in (the hand's, and `spinelo`'s in the swap clips, `SPINE_HELD_CLIPS`:
   *   `./heldItem`'s `swap` mount) are never mixed: across them it is the clip coming's own key -- the play's target,
   *   or the moving swap's where the overlay carries the node (the owner's earlier playtest: a mix put the rifle in
   *   front of the SEAL at the swap's start and up at its end; `./heldItem`'s `HeldMounts` draws that change at once,
   *   as the game re-parents the node: the owner's ruling, 2026-10-04, research 181 section 3.5). Within one frame the
   *   overlay's key cross-fades too: a standing swap cut into the moving one keeps the rifle on `spinelo`.
   */
  heldLocal(name: string): Float32Array | null {
    const l = this.heldShown.get(this.skeleton.indexOf(name))?.local;
    return l ? partMatrix(l.q, l.t) : null;
  }

  /**
   * LATER 2116: the drawn play's main motion, its phase (a one-shot's held at its end) and whether it runs backwards --
   * what the launcher raise's phase callbacks are tested on (`./heldItem` `launcherStow`, `./play`); null with no play.
   */
  drawnPlay(): { clip: string; phase: number; backwards: boolean } | null {
    const play = this.play;
    if (!play || !play.nodes.length) return null;
    const main = this.main(play);
    return { clip: main.motion.name, phase: play.looped ? play.phase : Math.min(play.phase, main.motion.end), backwards: play.backwards };
  }

  /** The pose on screen frozen for a cross-fade (`from`), the held nodes as `heldLocal` gave them with their frames. */
  private freeze(name: string): { name: string; pose: Local[]; held: Map<number, HeldLocal> } {
    const held = new Map([...this.heldShown].map(([i, h]) => [i, { local: { q: [...h.local.q], t: [...h.local.t] } as Local, spine: h.spine }]));
    return { name, pose: this.shown.map((l) => ({ q: [...l.q], t: [...l.t] })), held };
  }

  /** The clip, the frame, the blend: the hook's `stats().anim`. */
  stats(): AnimStats {
    const play = this.play;
    const blend = this.mix();
    if (!play || !play.nodes.length) {
      return { clip: '', frame: 0, frames: 0, blend, from: this.from?.name ?? null, rate: 0, layer: null, nodes: [], play: play?.key ?? '', bank: 0, twist: 0, look: this.lookStats(), overlay: this.overlayName };
    }
    const main = this.main(play);
    const phase = play.looped ? (((play.phase + main.offset) % 1) + 1) % 1 : Math.min(play.phase, main.motion.end);
    return {
      clip: main.motion.name, frame: phase * main.motion.frames, frames: main.motion.frames, blend, from: this.from?.name ?? null, rate: this.lastRate,
      layer: this.layer?.name ?? null, play: play.key,
      nodes: play.nodes.map((n) => ({ clip: n.motion.name, weight: n.weight, speed: n.speed })),
      bank: this.lastBank, twist: this.lastTwist, look: this.lookStats(), overlay: this.overlayName,
    };
  }

  private lookStats(): AnimStats['look'] {
    const [yaw, pitch] = lookFractions(this.look.dir);
    return { yaw, pitch, on: this.lookOn, priority: this.look.priority };
  }

  /** The root's height over the feet as posed (the clips', blended), or null for a skeleton without a root. */
  rootY(): number | null {
    return this.root < 0 ? null : this.shown[this.root]!.t[1];
  }

  /** The crouch idle on screen: its clip's name, or null while another play runs. */
  idleClip(): string | null {
    return this.play?.key === 'idle:crouch' ? this.play.pick?.name ?? null : null;
  }

  /** CROUCH-IDLE-DRAW: the command number the crouch idle on screen was drawn from; null for none or for this animator's own draw. */
  idleSeq(): number | null {
    return this.play?.key === 'idle:crouch' ? this.play.pickSeq ?? null : null;
  }
}
