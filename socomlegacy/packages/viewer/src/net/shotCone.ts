import { GAME_FRAME_DT, segmentHit, surfaceMaterial, UNITS_PER_METRE, type Grid, type SurfaceMaterial, type WeaponRecord, type WeaponStance, type WeaponStanceName } from '@s2u/scene';
import { Accuracy, depthRatio, lookRates, tangentPerPixel, type AccuracyInput, type AccuracySave, type Cone, type ItemReticle } from '../accuracy';
import { aimHitKept, aimQueryAdmits } from './aimQuery';
import {
  CAM_BACK, CAM_FAR, CAM_HOLD, CAM_MARGIN, cameraPass, isPeekCameraSurface, LEAD_DOWN, LEAD_PROBE, localCamera, lookHeight, newPassState, proneEyeTerms, scopeEye, toWorld,
  type PassState,
} from '../cameraRig';
import { pitchStickOf, turnStickOf, type MountRates } from '../look';
import { repitchToward } from '../headRepitch';
import type { RepitchExpect } from './lookGate';
import { ACTION_SECONDS, isCameraClassSurface, rootY, SCOPED_STICK, type Stance } from '../mover';
import type { PlayingMotion } from './fireCapability';
import type { GateTop } from './actionGate';
import { Button, TICK_HZ, type Command } from './protocol';
import type { HitBody } from './hitVolumes';
import { shortTurn, wrapYaw } from '../yaw';

/**
 * The accuracy cone on the match server (OWNER-3 of the launch review, 2026-09-29: "port the server-side accuracy cone
 * now"; spec W3.R4 "the accuracy cone ... the server owns every result"). The page's rounds leave by `./accuracy`'s
 * cone: the reticle's bloom and knock (`FUN_005c2670`, `FUN_005c3360`), turned into tangents about the eye's look and
 * sampled in a square (`FUN_005bd100`, `FUN_00592260` -- `perturb`). The server cannot know the page's random sample,
 * so it does the other half: it runs the **same** `Accuracy` for each player from the commands it already receives
 * (the command's look, sticks and buttons, the server's own mover for the stance, the velocity and the air) and
 * refuses a round whose eye ray lies outside the cone that state allows.
 *
 * A round on the wire (protocol 5) names the eye its aim ray left from (`eye`, the camera's -- `./walk` `fireAim`), that
 * ray after the cone (`aim`), and the segment the round itself flew (`from`, `dir`: from the muzzle toward the point
 * under the reticle, `./fire`'s two legs). `check` answers three things:
 *
 * 1. **The eye is the camera's.** Third person: the eye lies on `FUN_0029a950`'s line from the look-at target back to
 *    the goal (`./cameraRig` `localCamera`, the server's feet, yaw, pitch, root and peek), anywhere the pass
 *    (`FUN_0029bf70`) could have pulled it in to, pushed at most `CAM_MARGIN` sideways and up by its four side probes.
 *    In the scope's view it is the head (`headPoint`: `scopeEye`, `FUN_0029ae50`).
 * 2. **The aim is inside the cone.** The look is the line from that eye to `FUN_00297410`'s far point, `CAM_FAR` along
 *    the pitched look from the target (the scope's: straight ahead); the aim's tangents about it (`coneCoords`, the
 *    inverse of `perturb`) must fall inside the cone -- the knock's offset plus or minus the bloom's radius, or, scoped as `CONE_SWAY_BOX_ADAPTATION` says.
 * 3. **The round goes where the eye aimed.** The round's segment passes through the eye's ray ahead of both (the page
 *    aims the muzzle at the point the eye's ray meets: `./fire` `tryFire`).
 *
 * LATER 1141 (protocol 19; research 441): a round that leaves a muzzle names its aim point `at` and its `aim` is the bare
 * look. The cone is then the original's at the firepoint (`FUN_005aa6e0`, `FUN_00592260`: the round's `dir` about the line
 * `from` -> `at`, the offsets x 1 / f, `FUN_005bd100`), f the depth ratio from the claim (`claimDepth`), which the room's
 * kit also caps the climb by (`round`). What the room checks of `at` -- on the look within `AT_SLACK_ADAPTATION`, no
 * farther than its own first hit along it, the look itself bare -- is a BROWSER ADAPTATION, in
 * place of 2's aim cone and of 3 for such a round. A round without `at` (the eye's own) is judged by 1-3 as before.
 *
 * The tolerances, each named: the page draws between two ticks and its mouse look runs a frame ahead of the command
 * (so the look may be any blend of the ticks before, at and after the round's command); the page's bloom runs on its
 * frames and the server's on commands, both continuously (MISSION R8; `CONE_WINDOW_PLACEHOLDER`,
 * `coneSlackPx`: `CONE_SLACK_PX_PLACEHOLDER` plus one game frame of the knock's return); the body's posed root,
 * which the camera stands on, is the clips' and the server has only the stance's (`ROOT_POSE_SLACK_PLACEHOLDER`,
 * `stanceChangeTicks`); the target's lead probe (`FUN_0029cbb0`) shortens the lead by an amount the server
 * does not probe (bounded by the lead itself). Research 91 section 16 lists them.
 */

type V3 = [number, number, number];

/** Ticks of the server's cone before a round's command that the page's may match (100 ms: the page's frame-driven bloom). */
export const CONE_WINDOW_PLACEHOLDER = 6;
/**
 * Pixels of the reticle (`kit+0x84c`'s units) the page's bloom may stand off the server's for frame- against
 * tick-sampled turn and pitch rates. The whole slack is `coneSlackPx`: this plus one game frame of the knock's return.
 */
export const CONE_SLACK_PX_PLACEHOLDER = 2;

/**
 * The cone's slack in reticle pixels for a stance record: `CONE_SLACK_PX_PLACEHOLDER` plus one game frame of the
 * knock's return, `ReticuleKnockReturn x GAME_FRAME_DT` (`FUN_005c2670`: research 84 section 4, research 181 X1). The
 * page's `Accuracy` runs on its frames and the room's on 60 Hz commands, both continuously since MISSION R8 (they
 * stepped in separate `GameFrameAccumulator`s under PF-02). (The rest of this note is not published.)
 */
export function coneSlackPx(s: Pick<WeaponStance, 'knockReturn'>): number {
  return CONE_SLACK_PX_PLACEHOLDER + s.knockReturn * GAME_FRAME_DT;
}
/**
 * Units the body's posed root (the clips', which the page's camera stands on: `PlayerCamera`'s header) may stand off the
 * root the server's frame has. A server tolerance, no original.
 *
 */
export const ROOT_POSE_SLACK_PLACEHOLDER = 4;
/**
 * JUMP-AIM-ROOT (the ghost-bullet report on live v0.4.18, game 4180; research 80 s7, 2026-11-11; reading, pending
 * review): which bodies' aim frames stand on the jump clip's posed root (`aimRoot`). The original plays the standing jump
 * `seal_jump` from a crouch with the stance kept (research 80 s0, `FUN_005b4340`), and its camera reads the posed
 * skeleton root (`FUN_0029a950` through `FUN_002869d0`), which the clip lifts 10.51 -> 15.08 (research 80 s0, key 12) --
 * 9.6 u over the crouch's measured root 5.504, past `ROOT_POSE_SLACK_PLACEHOLDER`, so a crouched jumper's honest eye was
 * refused 'eye'. 'crouched': a crouched body takes the posed root -- in the jump action, and (the fold's blend-out,
 * the controller's ruling, 2026-11-11) whenever the posed root stands above the crouch root, so the ease back to the
 * crouch idle after the clip is covered (shadow's capture of the original, r0004, 3/3: the root eases 11.258 -> 5.504
 * over frames 30-44 with the stance kept; research 80 s7); its reach: the crouch walk's root (5.50-9.33) and a stance
 * change into the crouch too, as the page's camera stands on them. The standing body kept the stance's measured root,
 * which `ROOT_POSE_SLACK_PLACEHOLDER` was sized to cover (10.51..15.08 within 11.484 +- 4), until STAND-AIM-ROOT
 * (2026-12-19, `STAND_AIM_ROOT_READING`): a standing body now stands on its posed root whatever it plays, the standing
 * jump with it, so this constant speaks for the crouch alone ('every' is spent: it named the standing jump).
 * 
 */
export const JUMP_AIM_ROOT_BODIES_READING: 'crouched' | 'every' = 'crouched';

/**
 * STAND-AIM-ROOT (lane EYE, 2026-12-19; reading, pending review; an unpublished note): a STANDING body's aim frame stands
 * on its posed skeleton root whatever it plays (`aimRoot`), as a prone body's does since LATER 661 -- the room's
 * `HitPoser`'s (`Room.aimRootOf`), the page's own animator's (`WalkMode.startBody`). The original's camera reads the
 * posed root in every stance (`FUN_0029a950` D:L142448-142487 through `FUN_002869d0` on the actor's root node), and the
 * page's camera rides its animator's (`../play` `setPosedRoot`, `../walk` `cameraTick`). 'stance' was the rule to
 * v0.4.44: the stance's measured 11.484 with `ROOT_POSE_SLACK_PLACEHOLDER`'s 4 u, sized for the standing jump alone
 * (10.51..15.08). A standing body's other clips pose the root past it -- a hard landing, a flinch over a get-up, a quick stance chain's blend -- and the rounds of those ticks were refused. The slack stays: it
 * now covers only the page's animator against the room's poser (the page's steps once a drawn frame, the room's once a
 * tick, `JUMP_AIM_ROOT_CLOCK_READING`). A standing body with no poser (no motion) keeps the stance's root, as before.
 * `JUMP_AIM_ROOT_BODIES_READING`'s 'crouched' now speaks for the crouch alone: the standing jump is inside this rule.
 * A still crouch was kept on its measured root by the controller's ruling of 2026-11-11 (a matter of that task's
 * scope: its idles pose at or under it, inside the slack); the main controller's ruling of 2026-12-19 took the exception
 * out (`aimRoot`), once the page's camera and the room's frame pose one idle (`../locomotion` `CROUCH_IDLE_DRAW_ADAPTATION`).
 * Its readers are the CAMERA's, which carry a slack: `rigOf`, `headPoint`, `eyeFits`, `reproducedEye`, `heldEye` and
 * `track` here, and the hostage order's eye (`room.ts` `orderPickTrusted`: the room's own head, no page twin); a bot's
 * claim is built from the room's own frame and still agrees with it. The START BODY does not move with it:
 * `START_BODY_STAND_ROOT_READING`.
 */
export const STAND_AIM_ROOT_READING: 'posed' | 'stance' = 'posed';

/**
 * STAND-AIM-ROOT, the second reader's F1 (the main controller's ruling, 2026-12-19; reading, pending review; an unpublished note): the root a STANDING body's START BODY stands on -- 'stance', the stance's measured root, as to v0.4.44,
 * on the page (`../walk` `WalkMode.startBody`) and in the room (`room.ts` `startBody`, and each frame's `startRoot`)
 * alike. The start body's readers are strict, with no slack: the start lines (`./startLine` `startLines`,
 * `startRefused`'s wall test), the C4 reach's hip (`hipPoint`: `C4_HIP_REACH_SQ`, strict), the switch press's head, a
 * placing's and a throw's start. On the posed root the page would read its own animator's and the room its poser's, a
 * tick older: a standing body stopping from a run, planting at the reach's edge, got the page's prompt and the room's
 * refusal. On the stance's root both ends read one constant. 'posed' waits for the page's camera and start body to
 * stand on a tick-clocked pose of its own body (the same number as the room's by construction), and moves then for
 * both ends at once. A prone body's start body and a crouched jumper's are as before (LATER 661, JUMP-AIM-ROOT).
 */
export const START_BODY_STAND_ROOT_READING: 'stance' | 'posed' = 'stance';

/**
 * JUMP-AIM-ROOT: the root a command's aim frame stands its camera on (`AimMover.moveRoot`; the room's `Room.aimRootOf`,
 * the page's `WalkMode.startBody`): for the START BODY a traversal move's own (`Traversal.rootY`) first, as before,
 * and for the CAMERA's frame the posed root first with the move's own behind it (2026-12-19); else, for a body
 * `JUMP_AIM_ROOT_BODIES_READING` names, the posed root `posed` gives -- the room's `HitPoser` (the page's `Animator` on the
 * room's snapshot of the body, HIT-POSE's A = B), the page's own `Play` animator (`setPosedRoot`) -- for a crouched body
 * whatever it plays (the main controller's ruling, 2026-12-19; reading, pending review): the jump, the crouch walk, and
 * a still crouch on its idle's own root (5.5039, 5.0313 or 4.7070: the three idles of `../locomotion` `CROUCH_IDLES`,
 * one idle on both ends by `CROUCH_IDLE_DRAW_ADAPTATION`). To 2026-12-19 a crouched body took it only in the jump or
 * above the crouch root (`rootY('crouch')`), a still crouch standing on the stance's measured 5.504 with the slack --
 * JUMP-AIM-ROOT's scope of 2026-11-11, not a measured value. The root is the clips' own, so the eye rises only as
 * far as their root plus the slack (`seal_jump`'s 15.08 at most). A PRONE body (LATER 661, 2026-11-18; reading, pending
 * review) takes the posed root whatever it plays: `FUN_0029a950` (D:L142448-142487) reads the skeleton root's posed height
 * (`FUN_002869d0` on the actor's root node) for every stance, so the crawl's 2.289 and the strafes' 1.602 / 1.863 stand
 * the eye where the page's camera stands it (`WalkMode.setPosedRoot`), not on `PRONE_ROOT` 2.168 (up to 0.566 u off).
 * A STANDING body (`STAND_AIM_ROOT_READING` 'posed', 2026-12-19) takes the posed root the same way -- for the CAMERA's
 * frame. `stand` 'stance' is the START BODY's rule (`START_BODY_STAND_ROOT_READING`): a standing body on the stance's
 * root, as to v0.4.44, and a still crouch on the stance's too (its start body did not move with the camera's frame on
 * 2026-12-19: the start lines, the C4 reach's hip and a throw's start read it strictly, and they move for a standing
 * and a crouched body together, when that reading does).
 * Else null (the stance's measured root stands in); `posed` null or not finite (no motion, no poser): null.
 */
export function aimRoot(moveRoot: number | null, body: { action: string | null; posture: Stance }, posed: () => number | null,
  stand: 'posed' | 'stance' = STAND_AIM_ROOT_READING): number | null {
  // The CAMERA's frame (2026-12-19; the main controller's choice between readings; reading, pending review): the posed
  // root first, whatever the body plays or climbs -- `FUN_0029a950` reads the posed root (D:L142448-142487 through
  // `FUN_002869d0`), and the page's camera stands in this order (`../walk` `cameraTick`: posed, else the move's, else
  // the stance's). A move's own root only with no pose on hand. Measured on a ladder (match
  // `test/hitPoseClimbRewind.test.ts`): the move's own root 0.066 u off the posed one in the mount, 0.035 u on the
  // rungs, 0.336 u in the top-out. The START BODY (`stand` 'stance') keeps a move's own root first, as to v0.4.44.
  if (stand === 'posed') {
    const r = posed();
    return r !== null && Number.isFinite(r) ? r : moveRoot;
  }
  // The START BODY's rule from here (`stand` 'stance'), as to v0.4.44: a move's own root first; a prone body's posed
  // root (LATER 661); a standing body on the stance's (null); a crouched body's posed root in the jump or above the
  // crouch's root, a still crouch on the stance's (null).
  if (moveRoot !== null) return moveRoot;
  const crouched = body.posture === 'crouch';
  if (body.posture !== 'prone' && !crouched && !(JUMP_AIM_ROOT_BODIES_READING === 'every' && body.action === 'jump')) return null;
  const r = posed();
  if (r === null || !Number.isFinite(r)) return null;
  return !crouched || body.action === 'jump' || r > rootY('crouch') ? r : null;
}
/**
 * PF-37 (research 236 s2, research 179 s"STANCE_CHANGE_TICKS", the flat 60 retired; ruling PF.R57): the ticks after a
 * posture change during which the posed root may be anywhere between the two stances' -- the change's own clip
 * (`../mover` `ACTION_CLIPS`: motion.rdr `playback`, MOTION_P.ZAR keys) run to its last key (`ACTION_SECONDS`,
 * `oneShotSeconds`, `FUN_0028c4f0`: playback x ((n-1)/n)^2), in 60 Hz ticks, rounded up: stand<->crouch 0.6027 s = 37,
 * crouch<->prone 0.8463 s = 51, stand<->prone 0.9452 s = 57 (in place of the flat 60). The tolerance itself is the
 * page's own (the camera stands on the clip's root); the lengths are disc data through a read formula. Getting up plays
 * the same clip backwards (`Walker.changeStance`'s reversed hold, the same `ACTION_SECONDS`):
 * `STANCE_REVERSE_TICKS_READING`. 0 for no change.
 */
export function stanceChangeTicks(from: Stance, to: Stance): number {
  if (from === to) return 0;
  const pair = (a: Stance, b: Stance): boolean => (from === a && to === b) || (from === b && to === a);
  const clip = pair('stand', 'crouch') ? 'standToCrouch' : pair('crouch', 'prone') ? 'crouchToProne' : 'standToProne';
  return Math.ceil(ACTION_SECONDS[clip] * TICK_HZ);
}
/**
 * Getting up (crouch -> stand, prone -> crouch, prone -> stand) takes the same ticks as going down: the mover plays the
 * same transition clip reversed at the same length (research 179: "assumed the same length"; the reversed play's speed
 * is a mover reading, not a measurement).
 */
export const STANCE_REVERSE_TICKS_READING = 'same as forward';
/**
 * STANCE-CHAIN: the longest of the three transitions, in ticks (stand <-> prone's 57): how long a posture left is kept
 * (`ShotCone.changes`). A function, not a constant: the lengths are `../mover`'s, read when asked.
 */
export function stanceChangeTicksMax(): number {
  return Math.max(stanceChangeTicks('stand', 'crouch'), stanceChangeTicks('crouch', 'prone'), stanceChangeTicks('stand', 'prone'));
}
/** How near the round's segment must pass the eye's ray: numeric only (both are sent as JSON doubles). */
export const BIND_EPSILON = 0.01;
/**
 * HX-OBEY (`ORDER_EYE_BOUND_READING`; `ShotCone.eyeFitsOrder`): a server tolerance for an order's eye, no original.
 */
export const ORDER_EYE_BOUND = CAM_MARGIN * Math.SQRT2 + 0.5 + BIND_EPSILON;
/**
 * LATER 139: a server tolerance beside the original's own line, no game value. NOT the original's: it aims from the eye toward the moved target
 * (`FUN_0029bc90` D:L143105, `FUN_005aa6e0` D:L464110-464123), so after a side shift s its line parts from the look by
 * s/d (d the eye-to-target distance, at least 0.75). LATER 305 took the page's aim to parity and, rather than an s x/d
 * term here, added the original's own line beside this rule: a page eye the room reproduces, through the moved target
 * (`lookFitsPoint` with an eye, `C4_VIEW_LINE_PLACEHOLDER`). This rule stays for a page without one (and the fallback).
 */
export const C4_LOOK_EPSILON = 0.05;
/**
 * LATER 139 (research 210's ledger): a server tolerance for a named C4 or SWITCH point (`lookFitsPoint`); open.
 */
export const C4_LOOK_BOUND_PLACEHOLDER = ORDER_EYE_BOUND + C4_LOOK_EPSILON;
/**
 * LATER 305 (research 210 §9.1's ledger): a server tolerance on the original's own line (`lookFitsPoint` with an eye); open.
 */
export const C4_VIEW_LINE_PLACEHOLDER = C4_LOOK_EPSILON;
/**
 * LATER 305 (research 84 §19's ledger): a server tolerance on the original's pass (`cameraPass`, `FUN_0029bf70`); open.
 * (The rest of this note is not published.)
 */
export const VIEW_EYE_REPRO_PLACEHOLDER = 0.1;
/**
 * LATER 305 (`VIEW_PASS_CAP_ADAPTATION`; a server budget, no original: the console reproduces nothing): the most passes
 * (`cameraPass`) one claim's view-line rule runs, the cells taken nearest the nominal state first. (The rest of this note is not published.)
 */
export const VIEW_PASS_CAP_ADAPTATION = 24;
/**
 * One command's time, seconds: the 60 Hz transport (`TICK_HZ`; PF.R8 keeps it, research 208 §2). The look's rate is its
 * change over this; `Accuracy.update` runs it continuously, as the page's frames are (MISSION R8).
 */
const COMMAND_DT = 1 / TICK_HZ;
/** Commands of history kept (a round may arrive after its command has run). */
const RING = 64;
const DEG = Math.PI / 180;

/**
 * CONE_SCOPE_LEVEL_READING (LATER 476's review, F1): the room's cone takes the look scale `lookScaleOf` gives the command
 * -- the scope bit and the binoculars bit, never the scope's level: the command carries no view state past 5. 
 */
export const CONE_SCOPE_LEVEL_READING = "the scope's least magnification: the command carries no level" as const;

/**
 * ROOM_SCOPED_ROUND_CAP_ADAPTATION (AS-34, the fresh review's F4; an adaptation, the room's trust -- the game has no
 * server): the camera scale the room's cone caps a scoped command's round by. The page's `Accuracy.round` caps the knock at
 * `ReticuleKnockMax` x the running magnification (`cam+0x474`, `FUN_005c3360` D:L477762-477795;
 * `SCOPED_SECOND_ROUND_CAP_SCALE_READING`), at most the scope's level; the command carries the scope bit, not the level or
 * the running factor (`CONE_SCOPE_LEVEL_READING`): a server tolerance. Unscoped commands
 * keep 1. Research 84 s11.
 */
export const ROOM_SCOPED_ROUND_CAP_ADAPTATION = "the scope's greatest magnification" as const;

/** `ROOM_SCOPED_ROUND_CAP_ADAPTATION`: the knock's cap scale for a round the room runs at view `zoom` on `weapon`. */
function roomRoundScale(weapon: WeaponRecord, zoom: number): number {
  return zoom >= 5 ? Math.max(1, ...weapon.zoomModes.slice(1)) : 1;
}

/**
 * CONE_SWAY_BOX_ADAPTATION (P13, the online-parity sweep's AR-1; an adaptation, no original: the game has no server,
 * research 91 §15): a scoped round's frame in the room (`coneBox`). The original's scoped round leaves at the sway's
 * point (`FUN_005bd100` D:L474217-474226: radius 0, the offsets `(-sway x, -sway y)`; research 84 §8), swinging inside
 * +-`SniperDistLimit` x (0.8 x the exertion + 0.2, `Accuracy.swayLimit`; it steps only while the exertion is over 0.2,
 * `FUN_005b9280` D:L472139) and divided by the magnification (research 84 §17). LATER 640; research 91 §16.
 */
export const CONE_SWAY_BOX_ADAPTATION = "a scoped round's frame in the room (`coneBox`)" as const;

/** What the server's mover says about the body at a command (after it ran). */
export interface AimMover {
  feet: V3;
  velocity: V3;
  /**
   * AS-34 (`STANDING_JUMP_RISE_READING`): the standing jump's root rise (`Walker.carriedAir`'s `rise`, units a second),
   * added to `velocity`'s y for the bloom's tick alone -- the frame's `velocity` (the reload's and the pickup's reads) stays
   * the mover's. Absent: 0.
   */
  rise?: number;
  airborne: boolean;
  posture: Stance;
  /**
   * The raw stance, `FUN_0058a720(body, 0)` (`+0x174`, `Walker.stance`): the exertion's `SniperDecayRate` row
   * (`FUN_00550ef0` 418349; `AccuracyInput.rawStance`, m-3 of review 2) -- a crouch run decays at the crouch row while
   * its rounds read `posture`'s. Absent: `posture`.
   */
  stance?: Stance;
  /** The move's root (`Traversal.rootY`), or null: the stance's measured root stands in. */
  moveRoot: number | null;
  /** `START_BODY_STAND_ROOT_READING`: the START BODY's root at this command (`aimRoot` with the start body's rule); absent, `moveRoot`. */
  startRoot?: number | null;
  /** The peek value (`Traversal.peek`, -1 left .. 1 right). */
  peek: number;
  /**
   * LATER 1178 (ii): the HELD lean (`Traversal.peeking`, -1, 0 or 1: the body's lean state, the original's state 3) --
   * not `peek`, the camera's value easing after it. Absent: not leaning.
   */
  peeking?: number;
  /**
   * PRONE-TILT-2 (2): the y of the body's saved floor normal after the command (`Walker.floorNormal`, `+0x1348`), the
   * prone eye's (`FUN_0029ae50` D:L142596; `../cameraRig` `proneEyeTerms`). Absent: flat, 1.
   */
  groundNormalY?: number;
  /**
   * LATER 597 (research 86 s6.1; reading, pending review): the posture word `+0x174` is 2 after the command
   * (`Walker.aimProne`: prone and not in the dive, whose word is 6, r0001 `FUN_0057e540` D:L440898) -- `headPoint`'s eye
   * takes the prone branch only then (`FUN_0029ae50` D:L142591). Not on the original's wire: each seat derives it from
   * its own dive. Absent: `posture` alone, as before.
   */
  aimProne?: boolean;
  /** The firearm in hand (`MoverSim.weapon`: 0 the rifle, 1 the sidearm). */
  weapon: 0 | 1;
  /** The swap's clip plays after the command (`Walker.swapProgress() !== null`; the room's M-3 gate, review 3 B1). */
  swapping?: boolean;
  /**
   * PF-17 (PF.R36): the body's playing motion after the command (`./fireCapability` `motionOf`), or null. Absent: null.
   */
  motion?: PlayingMotion | null;
  /** PF-17 (PF.R36): whether a firearm's round may leave over it (`./fireCapability` `fireAllowed`). Absent: true. */
  fire?: boolean;
  /**
   * TURRET-CONE (research 215 s8.2): the stance row the cone runs at this command -- its bloom, its exertion's row, its
   * rounds' step and its slack -- in place of the body's: mounted, the turret record's `TURRET_RETICLE_STANCE_READING` row
   * ('stand', `../matchFirearm`), as the page's `gunFrame` runs the kit on the turret slot. The frame's `posture` stays the
   * body's for every other check. Absent: `posture` (and `stance` for the exertion).
   */
  coneStance?: Stance;
  /**
   * SWAPFIRE-CROUCH: the stance in use (`Walker.stanceInUse`, `FUN_0058a720(body, 1)`): the cone's row when not mounted
   * -- stand while the crouched stop (action 0x11) plays forward. Absent: the posture. The eye and the exertion keep
   * `posture` and `stance`.
   */
  stanceInUse?: Stance;
  /** LATER 107: the turret the body held after the command (`room.ts` `Player.mounted`), or null. Absent: none. */
  turret?: number | null;
  /** LATER 220: the walker's terms of the prompts' common gate after the command (`Walker.gateTop`). Absent: none. */
  gate?: GateTop | null;
  /**
   * R4-LADDER (research 389 s4): the body on a ladder after the command (`../traversal` `onLadder`, r4 0x554630's phases):
   * r0004's door ask is refused there (`FUN_00599b40` D4:L493575-493576; match `room.ts`). Absent: off.
   */
  ladder?: boolean;
  /**
   * R4-LADDER head 2: a ladder request waiting after the command (`../traversal` `Traversal.climbAsked`, `+0x1334` at 1 or
   * more): r0004's door ask is refused then, online (`FUN_00599b40` D4:L493577; match `room.ts`). Absent: none.
   */
  climbAsked?: boolean;
  /**
   * LATER 476: the command's look scale (`./lookGate` `lookScaleOf`: the binoculars' 0.133, a scope's 1 / its least zoom,
   * else 1), which the exertion's pitch throttle inverts as the page's does (`../look` `pitchStickInView`; `FUN_005be660`
   * D:L453807-453812, the 0.2 at D:L453813-453816). Absent: 1. The room's is the command's (`CONE_SCOPE_LEVEL_READING`).
   */
  lookScale?: number;
  /** The held turret's rates, which the exertion's turn and pitch throttles are taken back by (`../look` `MountRates`). Absent: on foot. */
  mountRates?: MountRates;
}

/**
 * LATER 3163 (the room's TRADE_BODY_STEP_ADAPTATION, `room.ts` `tradeBlend`): a traded round's own blend for `check` and
 * `eyeLocus` -- its command's frame (`cur`: the stored frame `check` is asked at, with that command's look and the body the
 * room's copy stepped there) and the frames of the commands either side, in order, `cur` among them (`near`).
 */
export interface TradeBlend { cur: AimFrame; near: readonly AimFrame[] }

/** One command as the cone saw it. */
export interface AimFrame {
  seq: number;
  /** The command's place in the player's own clock: commands run (what the fire rate and the reload lock count). */
  count: number;
  yaw: number; pitch: number;
  feet: V3;
  velocity: V3;
  /**
   * In the air after the command (`AimMover.airborne`, the body's `+0x105e` bit 5): the reload refuses it (m-7 of
   * review 2, `FUN_005c2a90` 477392-477394).
   */
  airborne: boolean;
  posture: Stance;
  moveRoot: number | null;
  /**
   * `START_BODY_STAND_ROOT_READING`: the root the START BODY stands on at this command (`AimMover.startRoot`) -- what the
   * room's start checks read of a frame (`room.ts` `startRefused`), where the camera's readers take `moveRoot`. Absent:
   * `moveRoot`.
   */
  startRoot?: number | null;
  peek: number;
  /** LATER 1178 (ii): the held lean at the command (`Traversal.peeking`); 0 when not given. */
  peeking: number;
  /** PRONE-TILT-2 (2): the y of the body's saved floor normal after the command (`AimMover.groundNormalY`). Absent: 1. */
  groundNormalY?: number;
  /** LATER 597: the posture word 2 after the command (`AimMover.aimProne`); false through the dive. Absent: `posture` alone. */
  aimProne?: boolean;
  weapon: 0 | 1;
  /**
   * The swap's clip plays after the command (`AimMover.swapping`): a round or a reload at it is refused (M-3 of review
   * 2, `FUN_005a7de0` 452383; review 3 B1: the walker's clip, the one the page's kit reads, not a count).
   */
  swapping: boolean;
  /**
   * PF-17 (ruling PF.R36; research 194 A02, 218 s1): the body's playing motion after the command -- its clip, phase and
   * direction (`AimMover.motion`) -- and whether a firearm's round may leave over it (`FUN_005a7de0`'s phase test
   * against the clip's `NoFire`). The room refuses a round `'nofire'` against the frame of the command it names, never
   * the body's present.
   */
  motion: PlayingMotion | null;
  fire: boolean;
  /** TURRET-CONE: the stance row the cone ran at this command (`AimMover.coneStance`, else the posture). Absent: the posture. */
  coneStance?: Stance;
  /** SWAPFIRE-CROUCH: the stance in use at this command (`AimMover.stanceInUse`). Absent: the posture. */
  stanceInUse?: Stance;
  /**
   * ROOM-HAND (LATER 652): the item the kit's tick ran on at this command (`ShotCone.setItem`), or null / absent for the
   * firearm: `coneBox`'s slack takes the item's knock return on its frames, as the tick did (`FUN_005c2670`, research 321 s3.4).
   */
  item?: ItemReticle | null;
  /** LATER 107: the turret held after this command (`AimMover.turret`), or null: the hand's round at it (`room.ts` `fire`). */
  turret?: number | null;
  /** LATER 220: the walker's terms of the prompts' common gate after this command (`AimMover.gate`), or null. */
  gate?: GateTop | null;
  /** R4-LADDER: on a ladder after this command (`AimMover.ladder`); absent: off. */
  ladder?: boolean;
  /** R4-LADDER head 2: a ladder request waiting after this command (`AimMover.climbAsked`); absent: none. */
  climbAsked?: boolean;
  /** `Button.Aim`: the scope's view -- the eye is the head. */
  lens: boolean;
  /** `Button.Scope`: view state 4 and up -- the cone is the sway's point (`Accuracy.cone`). */
  scoped: boolean;
  /** `Button.Binoculars`: view state 4 -- no round leaves (`FUN_005be9a0` 475305). */
  binoculars?: boolean;
  /** The cone at this command, magnification 1 (a zoom only divides the offsets: `Accuracy.cone`). */
  cone: Cone;
  /**
   * SHOTGUN-PELLET-CONE (LATER 934): the cone after the rays taken so far at this command were bloomed
   * (`ShotCone.round`), which a later ray of the same pull leaves by -- a shotgun's pellet k draws from the
   * cone pellets 1..k-1 bloomed (`FUN_005be9a0`'s pellet loop D:L475580-475677: the draw, then `FUN_005c5340`
   * D:L475604, which blooms through `FUN_005c3360` D:L479542), as the page's `fire.ts` pellet loop does.
   * Absent: no round bloomed at this command.
   */
  bloomed?: Cone;
  /** The scope's sway limits as tangents, at the most exertion (`Accuracy.swayLimit` x `tangentPerPixel`). */
  sway: [number, number];
  /** The root's uncertainty at this command (units). */
  rootSlack: number;
  /**
   * HELD-BOOM-LOOK: the distance the room's own pass stands at after this command (`ShotCone.tick`: `cameraPass`'s
   * `PassState.dist`, stepped a command at a time on the room's hull as the page steps its own a logic tick at a time) --
   * the distance this frame's held eye is laid at (`heldFloor`, `viewLineFits`), the claim's own never. Absent: no hull
   * at the command, so no held eye is reproduced for it.
   */
  boom?: number;
}

/**
 * What a round claims: where its eye's ray left from and along what, and the round's own segment. LATER 1141 (protocol
 * 19): `at`, the aim point P1 on the eye's bare look the round's cone was rolled toward (`../fire`); absent, the eye's
 * own round, judged as before 19.
 */
export interface ShotClaim { eye: readonly number[]; aim: readonly number[]; from: readonly number[]; dir: readonly number[]; at?: readonly number[] }

/** `'at'` (LATER 1141): the claim's aim point is off its look, behind the eye, or past the room's first hit along it. */
export type ShotVerdict = null | 'stale' | 'eye' | 'cone' | 'bind' | 'at';
/**
 * REFUSAL-CONE-BOX (LATER 3141; an ADAPTATION, the refusal log's instrument -- no original, decides nothing): the cone a
 * claim was judged by, as `ShotCone.coneReading` reads it again (tangents throughout).
 */
export interface ConeReading {
  line: 'at' | 'look';
  k: number; f: number | null;
  box: [number, number, number, number]; slack: number;
  cone: [number, number, number];
  ab: [number, number] | null; abSlack: number;
  out: [number, number] | null;
  bare: boolean | null;
}

/**
 * LATER 1141 (protocol 19; a BROWSER ADAPTATION, no original): units the claimed aim point
 * `at` may stand off the claimed look's line, and short of the room's first kept hit along it, and still be the page's.
 */
export const AT_SLACK_ADAPTATION = 0.05;

/**
 * LATER 1141, the main controller's ruling on the review's F2 (a BROWSER ADAPTATION, no original): units a body's capsule (another player's or a targetable hostage's, as it
 * stood at the round's rewound tick: `room.ts`, the full review's M1; the hit test's volumes, S-1 (a): `bodyPointDistance`) may stand from a claimed `at`
 * that lies nearer than the room's own hull along the look, and still vouch for it as a body under the reticle. (The rest of this note is not published.) An `at` no body vouches for is clamped to the hull (`ShotCone.aimPoint`).
 */
export const AT_BODY_REACH_ADAPTATION = ROOT_POSE_SLACK_PLACEHOLDER + 1 + 7;

/**
 * LATER 1141, the re-review of F2 (finding 1; a browser adaptation): the nearest the page's eye ray can end with nothing
 * on it -- its reach is `min(max(range, 600), MID + the view state's extension)` (`FUN_005aa6e0` D:L464097-464114,
 * `../fire` `aimReach`, `cameraAimCap`).
 */
export const AT_OPEN_REACH_ADAPTATION = 550;

/**
 * LATER 1632, the computed bound (an ADAPTATION, the room's own check): degrees a switch's named re-pitch may stand from
 * the room's computation of the original's (`ShotCone.expectRepitch`) and be laid as named. 
 */
export const REPITCH_TOLERANCE_DEG_ADAPTATION = 2;

/**
 * LATER 1632: units the room's reproduced eye (third person: `reproducedEye`; the root's pose) may stand off the page's;
 * its angle at the point joins the tolerance, which matters near a wall (d 4: the point ~6 u from the eye).
 */
export const REPITCH_EYE_SLACK_ADAPTATION = 0.5;

/**
 * LATER 1632: `ShotCone.expectRepitch`'s computation on one frame of the view being left (exported for its tests): the
 * eye of that view (third person `reproducedEye`, first the head eye), the nearest kept hull hit along its look within
 * `reach` (else the far end), the vertex (the head eye entering first, the tether's target leaving), and
 * `repitchToward` of them, with the tolerance.
 */
export function expectRepitchFrom(prev: AimFrame, toFirst: boolean, grid: Grid, defaultMaterial: string, reach: number): { pitch: number; tol: number } {
  const eye = toFirst ? reproducedEye(prev, grid) : headPoint(prev);
  const far = add(eye, scale(aheadOf(prev.yaw, prev.pitch), reach));
  const of = (m: number): SurfaceMaterial => surfaceMaterial(m, defaultMaterial);
  const hit = segmentHit(grid, v3(eye), far, (p) => aimQueryAdmits(p, 'eye') && aimHitKept(p, of));
  const point = hit ? add(eye, scale(sub(far, eye), hit.t)) : far;
  const root = prev.moveRoot ?? rootY(prev.posture);
  const vertex = toFirst ? headPoint(prev) : toWorld(prev.feet, prev.yaw, localCamera(root, prev.pitch, prev.peek).target);
  const pitch = repitchToward(vertex, point, prev.yaw, prev.pitch, !toFirst);
  const d = len(sub(point, vertex));
  return { pitch, tol: REPITCH_TOLERANCE_DEG_ADAPTATION + (Math.atan2(REPITCH_EYE_SLACK_ADAPTATION, Math.max(d, 1e-6)) * 180) / Math.PI };
}

/**
 * A body the room knows for `at`'s check (`ShotCone.setBodies`): the hit test's own volumes, as the room builds them at the
 * round's rewound tick (`room.ts`: the posed bone boxes, or the stance's set with its lean and tilt; the placeholder's
 * capsules without a skeleton) -- the controller's ruling (a) on the delta re-review's S-1.
 */
export type AtBody = HitBody;

/**
 * The distance from a world point to a body's volumes (LATER 1141, S-1 (a)): to the nearest of its bone boxes -- the point
 * taken into each bone's frame (`rayBoneBox`'s inverse: the body frame at the feet and yaw, then the bone's matrix undone),
 * clamped to the box, and measured back in the body frame -- or, without a skeleton, to the nearest placeholder capsule's
 * surface. 0 inside. An empty box (min = max on every axis: `skel_root`, `aimnodes`, the scuba `spinelo`), which the hit test
 * can never enter (`hitVolumes.ts` `entry`), vouches for nothing (the delta re-read's finding 4).
 */
export function bodyPointDistance(p: readonly number[], body: HitBody): number {
  if (body.caps) {
    let best = Infinity;
    for (const c of body.caps) best = Math.min(best, pointSegment(p, c.a, c.b) - c.r);
    return Math.max(best, 0);
  }
  if (!body.boxes) return Infinity;
  const r = (body.yaw * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const ex = p[0]! - body.feet[0]!, ez = p[2]! - body.feet[2]!;
  const px = ex * c - ez * s, py = p[1]! - body.feet[1]!, pz = ex * s + ez * c;
  let best = Infinity;
  for (const b of body.boxes) {
    const w = b.w, k = b.box;
    if (k[0] === k[3] && k[1] === k[4] && k[2] === k[5]) continue;   // an empty box: never struck
    const bx = px - w[12]!, by = py - w[13]!, bz = pz - w[14]!;
    const a = w[0]!, bb = w[4]!, cc = w[8]!, dd = w[1]!, e = w[5]!, f = w[9]!, g = w[2]!, h = w[6]!, i = w[10]!;
    const A = e * i - f * h, B = -(dd * i - f * g), C = dd * h - e * g;
    const det = a * A + bb * B + cc * C;
    if (det === 0) continue;
    const D = -(bb * i - cc * h), E = a * i - cc * g, F = -(a * h - bb * g);
    const G = bb * f - cc * e, H = -(a * f - cc * dd), I = a * e - bb * dd;
    const inv = 1 / det;
    const lx = (A * bx + D * by + G * bz) * inv, ly = (B * bx + E * by + H * bz) * inv, lz = (C * bx + F * by + I * bz) * inv;
    const qx = Math.min(Math.max(lx, k[0]!), k[3]!), qy = Math.min(Math.max(ly, k[1]!), k[4]!), qz = Math.min(Math.max(lz, k[2]!), k[5]!);
    const wx = a * qx + bb * qy + cc * qz, wy = dd * qx + e * qy + f * qz, wz = g * qx + h * qy + i * qz;
    best = Math.min(best, Math.hypot(bx - wx, by - wy, bz - wz));
  }
  return best;
}

/**
 * LATER 1141 (research 441; reading, pending review): the depth ratio f a claim's round was rolled with -- `depthRatio`
 * from the claimed eye along its bare look, P1 the claimed `at`, P2 the round's `from` (the firepoint) -- the value the
 * page's gun took (`../fire` `ray`) and the room's cone takes (`ShotCone.check`, `ShotCone.round`). Undefined for a claim
 * without `at` (the eye's own round: f taken as 1); null where P1 = P2 (f not applied).
 */
export function claimDepth(claim: ShotClaim): number | null | undefined {
  if (!claim.at) return undefined;
  return depthRatio(v3(claim.eye), unit(claim.aim), v3(claim.at), v3(claim.from));
}

// ---- small vectors ----
function v3(a: readonly number[]): V3 { return [a[0]!, a[1]!, a[2]!]; }
const sub = (a: readonly number[], b: readonly number[]): V3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const add = (a: readonly number[], b: readonly number[]): V3 => [a[0]! + b[0]!, a[1]! + b[1]!, a[2]! + b[2]!];
const scale = (a: readonly number[], k: number): V3 => [a[0]! * k, a[1]! * k, a[2]! * k];
const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const cross = (a: readonly number[], b: readonly number[]): V3 =>
  [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const len = (a: readonly number[]): number => Math.hypot(a[0]!, a[1]!, a[2]!);
const unit = (a: readonly number[]): V3 => { const l = len(a); return l > 0 ? scale(a, 1 / l) : [0, 0, 0]; };
const lerp = (a: readonly number[], b: readonly number[], t: number): V3 =>
  [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];

/** The camera's line for a frame (`ShotCone.rig`): the look-at target, the goal eye, the far point and the lead. */
function rigOf(f: AimFrame): { target: V3; eye: V3; far: V3; lead: number } {
  const root = f.moveRoot ?? rootY(f.posture);
  const local = localCamera(root, f.pitch, f.peek);
  const target = toWorld(f.feet, f.yaw, local.target);
  const eye = toWorld(f.feet, f.yaw, local.eye);
  const far = toWorld(f.feet, f.yaw, add(local.target, scale(local.ahead, CAM_FAR)));
  return { target, eye, far, lead: Math.abs(local.target[2]) };
}

/** LATER 139: the distance from `p` to the segment `a`-`b`, both seen along `dir` (a unit vector): across the look. */
function acrossLook(p: readonly number[], a: readonly number[], b: readonly number[], dir: readonly number[]): number {
  const flat = (v: readonly number[]): V3 => sub(v, scale(dir, dot(v, dir)));
  return pointSegment(flat(sub(p, a)), [0, 0, 0], flat(sub(b, a)));
}

/**
 * LATER 139 (the merge controller's approved plan, 2026-10-21; its review's corrections): whether `point` lies on an aim
 * line THE PAGE's camera of `blend` (a command's frames, `ShotCone.framesAround`) could have cast. The page's pass pulls
 * the eye in along the target-to-eye axis and shifts it by its side probes, and the page casts from that eye toward the
 * far point 1000 out (`walk.ts` `fireAim`), so every honest line of the page runs along the look through a point of the
 * locus `eyeFitsOrder` sweeps (the blends of neighbouring frames, the root over +-`rootSlack`, the lead probe over
 * 0..`LEAD_DOWN` back along the facing). The point counts when, seen along the look, it lies within
 * `C4_LOOK_BOUND_PLACEHOLDER` of one swept segment from the look-at target to `CAM_MARGIN` past the goal eye, ahead of
 * that segment's back end. The original aims toward the moved target instead (`FUN_0029bc90`, `FUN_005aa6e0`): LATER
 * 305. Only the third-person camera's locus counts (the review's F2): the head's own line is `c4Line`'s to judge.
 *
 * LATER 305 (the merge controller's option (i), 2026-10-22; reading, pending review): with `eye` -- the page's own eye
 * the event carried (`throw`'s and `action`'s optional `eye`), which the CALLER has already held to the camera's locus
 * (`ShotCone.eyeOnFrames` on the frames about the command, and no wall between the head and it: `room.ts` `pageEye`), never a
 * raw page value -- the line is the original's: from that eye through the frame's moved target (`viewLineFits`, the
 * round's sweep), and the point counts within `C4_VIEW_LINE_PLACEHOLDER` of it. Without an eye (a page before LATER 305,
 * the 99 s fallback's start) the swept-segment rule above, unchanged. The eye counts only where the room reproduces it
 * (`viewLineFits`: the original's pass on `grid`).
 */
export function lookFitsPoint(blend: readonly AimFrame[], point: readonly number[], eye?: readonly number[], grid?: Grid | null): boolean {
  if (eye) {
    // The eye counts only as an eye the room reproduces (`viewLineFits`), which needs the hull: none, no line.
    const ray = sub(point, eye), d = len(ray), flat = Math.hypot(ray[0], ray[2]) / (d || 1);
    if (!(d > 0) || !grid) return false;
    // A distance across the ray at the point, in the tangents `coneCoords` gives (its axes cos(pitch) long).
    const tol = C4_VIEW_LINE_PLACEHOLDER / (d * Math.max(flat, 0.05));
    // HELD-BOOM-LOOK (the review's F2): the fresh rule alone (`held` off). The held try was written for the round's cone
    // on live rooms' refused rounds; no record shows a C4 plant or a SWITCH press refused for a held camera, and the
    // room's own eye is asked first for both -- the switch's where the point lies within `C4_LOOK_BOUND_PLACEHOLDER` of
    // the camera's swept boom (target to past the goal eye, any distance along it: `lookAt`), the plant's re-pick along
    // the command's look (`room.ts` `plantAimSees`). So these named-point checks keep the verdict they had before it.
    return viewLineFits(blend, eye, ray, [-tol, tol, -tol, tol], grid, VIEW_PASS_CAP_ADAPTATION, false);
  }
  const pairs = blend.length === 1 ? [[blend[0]!, blend[0]!]] : blend.slice(1).map((b, i) => [blend[i]!, b]);
  for (const [a, b] of pairs as [AimFrame, AimFrame][]) {
    const slack = Math.ceil(Math.max(a.rootSlack, b.rootSlack));
    const rootA = a.moveRoot ?? rootY(a.posture), rootB = b.moveRoot ?? rootY(b.posture);
    const ra = rigOf(a), rb = rigOf(b);
    for (let i = 0; i <= 4; i++) {
      const t = i / 4;
      const target = lerp(ra.target, rb.target, t), goal = lerp(ra.eye, rb.eye, t), dir = unit(sub(lerp(ra.far, rb.far, t), target));
      const past = add(goal, scale(unit(sub(goal, target)), CAM_MARGIN));
      const leadMax = Math.max(ra.lead, rb.lead) > Math.abs(LEAD_PROBE) ? Math.abs(LEAD_DOWN) : 0;
      const yaw = a.yaw + shortTurn(a.yaw, b.yaw) * t;
      const back = unit(sub(toWorld([0, 0, 0], yaw, [0, 0, 1]), [0, 0, 0]));   // the body's flat backward axis
      for (let r = -slack; r <= slack; r++) {
        const dy = (lookHeight(rootA + r) - lookHeight(rootA)) * (1 - t) + (lookHeight(rootB + r) - lookHeight(rootB)) * t;
        for (let s = 0; s <= leadMax; s++) {
          const dt: V3 = [back[0] * s, dy, back[2] * s];
          const near = add(target, dt), end = add(past, dt);
          if (dot(sub(point, end), dir) > 0 && acrossLook(point, near, end, dir) <= C4_LOOK_BOUND_PLACEHOLDER) return true;
        }
      }
    }
  }
  return false;
}

/** The distance from `p` to the segment `a`-`b`. */
export function pointSegment(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const ab = sub(b, a), l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return len(sub(p, add(a, scale(ab, t))));
}

/** The pitched straight ahead in the world, for a look in degrees (`localCamera`'s `ahead` turned by the yaw). */
export function aheadOf(yaw: number, pitch: number): V3 {
  const p = pitch * DEG;
  return toWorld([0, 0, 0], yaw, [0, Math.sin(p), -Math.cos(p)]);
}

/**
 * `perturb` inverted: the tangents `(a, b)` a ray stands at about `look` in `FUN_00592260`'s own axes (right =
 * look x (0, 1, 0), up = right x look, both cos(pitch) long), so `perturb(look, {offsetX: a, offsetY: b, radius: 0})`
 * points along `ray`. Null when the ray is not ahead of the look, or the look is vertical (no axes).
 */
export function coneCoords(look: readonly number[], ray: readonly number[]): [number, number] | null {
  const l = unit(look);
  const right: V3 = [-l[2], 0, l[0]];
  const up = cross(right, l);
  const r2 = dot(right, right);
  const d = dot(ray, l);
  if (!(d > 0) || r2 < 1e-12) return null;
  const v = scale(ray, 1 / d);
  return [dot(v, right) / r2, dot(v, up) / r2];
}

/**
 * An instrument of the server's, no original; it changes nothing the game does. (The rest of this note is not published.)
 */
export function centringOf(ab: readonly [number, number], cone: Cone): number | null {
  if (!(cone.radius > 0)) return null;
  return Math.min(1, Math.max(Math.abs(ab[0] - cone.offsetX), Math.abs(ab[1] - cone.offsetY)) / cone.radius);
}
/**
 * The mean of `centringOf` over the page's own sample.
 */
export const HONEST_CENTRING_MEAN = 0.5;

/** The part of [0, 1] where `x0 + t (x1 - x0)` lies in [lo, hi]. */
function span(x0: number, x1: number, lo: number, hi: number): [number, number] {
  const d = x1 - x0;
  if (Math.abs(d) < 1e-15) return x0 >= lo && x0 <= hi ? [0, 1] : [1, 0];
  let a = (lo - x0) / d, b = (hi - x0) / d;
  if (a > b) [a, b] = [b, a];
  return [Math.max(0, a), Math.min(1, b)];
}

/**
 * Whether the round's segment (`from` along `dir`) passes through the eye's ray (`eye` along `aim`) at a point ahead of
 * both: the page aims the muzzle at the point the eye's ray meets, or fires from the eye along it.
 */
export function bound(claim: ShotClaim, eps = BIND_EPSILON): boolean {
  const d1 = unit(claim.dir), d2 = unit(claim.aim);
  const w = sub(claim.from, claim.eye);
  const n = cross(d1, d2), nn = dot(n, n);
  if (nn < 1e-18) return len(cross(w, d2)) <= eps;                 // parallel: the same line or none
  // The closest points: from + s d1 and eye + t d2.
  const b = dot(d1, d2), dd = dot(d1, w), e = dot(d2, w);
  const den = 1 - b * b;
  const s = (b * e - dd) / den, t = (e - b * dd) / den;
  if (s < -eps || t < -eps) return false;
  return len(sub(add(claim.from, scale(d1, s)), add(claim.eye, scale(d2, t)))) <= eps;
}

/**
 * LATER 178: one command as the cone ran it -- the record it ran under, its trigger and scope edges, its `Accuracy` input,
 * the kit's state after it, and the rounds bloomed while it was the newest command -- so a round can be bloomed at its
 * own command and the commands since run again (`ShotCone.round`).
 */
interface ConeRun {
  seq: number;
  weapon: WeaponRecord;
  trigger: boolean;
  scope: 'enter' | 'leave' | null;
  input: AccuracyInput;
  after: AccuracySave;
  /** LATER 1141: each round's depth ratio (`claimDepth`), its climb's cap x f when bloomed again (`replay`). */
  rounds: { weapon: WeaponRecord; zoom: number; stance: WeaponStanceName; depth?: number | null }[];
  /**
   * LATER 233: a round named on this command dropped the scope (`Accuracy.round`'s `dropZoom`: a pull's second round or
   * later in a scope, `FUN_005c5340` D:L479399-479404), so the Scope bit gone on the next command is that drop -- the set
   * alone, no `FUN_005b9020` -- and takes no leave.
   */
  dropped: boolean;
  /** ROOM-HAND (LATER 652): the item the command ran on (`ShotCone.setItem`), set back when it is run again (`replay`). */
  item: ItemReticle | null;
  /**
   * LATER 1709 (a browser adaptation, the player's view only: `setSize`): the room's size set on the kit after this
   * command's first `rounds` rounds, put back there when the command is run again (`replay`). Never on a room's cone.
   */
  sized?: { size: number; rounds: number };
}

/** One player's cone on the server: the page's `Accuracy`, fed from the commands. */
export class ShotCone {
  private readonly acc: Accuracy;
  private weapon: WeaponRecord;
  private readonly frames: AimFrame[] = [];
  /** LATER 178: the commands as the cone ran them, beside `frames` (the same seqs, the same length). */
  private readonly runs: ConeRun[] = [];
  private last: { yaw: number; pitch: number } | null = null;
  /**
   * HELD-BOOM-LOOK: the room's own pass state for this body -- `FUN_0029bf70`'s kept distance and hold (`cameraPass`'s
   * `PassState`), stepped once a command in `tick` and begun fresh with the cone (`newPassState`): a new life's cone
   * (`reset`, the room's new cone at a spawn) is the respawn's new camera, the reset `FUN_00299150` as `../deathCamera`
   * and `../povCamera` cite it, where the page's `WalkMode.restart` forgets its own (`PlayerCamera.reset`).
   */
  private pass: PassState = newPassState();
  private trigger = false;
  private scoped = false;
  private posture: Stance | null = null;
  /**
   * STANCE-CHAIN (lane EYE, 2026-12-19; the room's own tolerance, no original): the postures this body left and the
   * command count each was left at, newest last, kept while any transition from one could still be playing
   * (`stanceChangeTicksMax`). A frame's root slack (`changeSpan`) is the farthest root among those whose own
   * transition to the posture NOW is still inside its ticks, so two changes inside one clip's time (prone -> crouch ->
   * a crouch run, whose posture reads stand) keep the span to the first. Was one record, the last change alone
   * (`changed`): that chain was credited crouch <-> stand's 5.98 u with the page's posed root still 9.3 u down.
   */
  private readonly changes: { at: number; from: Stance }[] = [];
  /** LATER 305: the map's hull the room reproduces a claimed eye on (`aimFits`); null, the far-point rule alone. */
  private grid: Grid | null = null;
  /** LATER 1141 (F2): the bodies that may vouch, the hit test's volumes at the round's rewound tick (`setBodies`), for `aimPoint`. */
  private bodies: readonly AtBody[] = [];
  /**
   * LATER 1141: the map's default material for the aim point's hull test (`aimHitKept` over `surfaceMaterial`); null,
   * every material kept. Held as the value, not a function: a cone is state two rooms on the same commands must hold
   * equal (another test, PV.R4), and a closure made at each round is never equal to another.
   */
  private defaultMaterial: string | null = null;

  /** The material lookup `aimHitKept` takes, from `defaultMaterial`. */
  private materialOf(): ((material: number) => SurfaceMaterial) | null {
    const d = this.defaultMaterial;
    return d === null ? null : (m) => surfaceMaterial(m, d);
  }
  /** ROOM-HAND (LATER 652): the item in the hand for the next command (`setItem`), null for the firearm. */
  private item: ItemReticle | null = null;

  constructor(weapon: WeaponRecord) {
    this.weapon = weapon;
    this.acc = new Accuracy(weapon);
  }

  /**
   * The firearm changed (a swap on the server's mover, at its press; a pickup into the seat's slot): its own record, the
   * kit's state carried -- the size, the knock, the sway, the pull -- as the client's cone carries it (`Accuracy.setWeapon`;
   * research 321 section 7.1's C3-room, NU-3a). Was: "its own record, at rest (`Accuracy.setWeapon`, as the page's `kit`)".
   */
  setWeapon(weapon: WeaponRecord): void {
    if (weapon === this.weapon) return;
    this.weapon = weapon;
    this.acc.setWeapon(weapon);
  }

  /**
   * LATER 305: the hull for the view-line rule (`aimFits`) -- the room's, as it stands when the claim is judged. A hull
   * that has moved since the claim was made (a door, #337's cranes) can only send that claim to the far-point rule: the
   * eye it reproduces is a real camera's on the hull as it stands, never one a page chose.
   */
  /** LATER 1141 (F2): the bodies that may vouch -- the hit test's volumes at the round's rewound tick (M1, S-1 (a)) -- for `aimPoint`. */
  setBodies(bodies: readonly AtBody[]): void {
    this.bodies = bodies;
  }

  setGrid(grid: Grid | null, defaultMaterial: string | null = null): void {
    this.grid = grid;
    this.defaultMaterial = defaultMaterial;
  }

  /**
   * ROOM-HAND (LATER 652; `room.ts` `aim`, from the page's `hand`): the item in the selected slot for the commands ticked
   * from now, or null for the firearm. The kit's tick runs on whatever that slot holds (`FUN_005c2670` D:L477280; research
   * 321 s3.4; `Accuracy.setItem`), as the page's own kit does (`../matchFirearm` `accuracy.setItem` from `handItem`): with
   * a grenade up the knock returns at the grenade's rate. Was: never set -- the room's knock returned at the firearm's
   * while the page's returned at the item's, and an honest unscoped round after the swap back was refused `fire: cone`.
   */
  setItem(item: ItemReticle | null): void {
    this.item = item;
  }

  /** A new life: at rest, no history. */
  reset(): void {
    this.acc.reset();
    this.acc.setItem(null);
    this.item = null;
    this.frames.length = 0;
    this.runs.length = 0;
    this.last = null;
    this.trigger = false;
    this.scoped = false;
    this.posture = null;
    this.changes.length = 0;
    this.pass = newPassState();
  }

  /**
   * One command run on the server's mover: the page's `gunFrame` inputs from it (`./main`: the stance, the velocity and
   * the air from the mover; the turn and pitch rates from the look's change; the exertion's throttles from the stick,
   * slowed x 0.2 scoped, and the rates), the trigger's edges (`FUN_005c0ae0`: the pull's count starts again) and the
   * scope's (`FUN_005b9180` on entering, `FUN_005b9020` on leaving), then `COMMAND_DT` of `Accuracy`, continuously
   * (MISSION R8), as the page's own frames run it. LATER 168: a scope left by the mount -- the first command with a turret
   * held (`AimMover.turret`) after one without, whose Scope the room strips (`room.ts` `onTurret`) -- clears no knock: the
   * mount `FUN_005463c0` (D:L412247-412255) and the set `FUN_005448a0` (D:L410927-411019) call no `FUN_005b9020`, only
   * d-pad Down's 4 or 5 -> 1 does (D:L410660, D:L410682), as the page's `syncMount` keeps it. LATER 233: nor does a scope
   * left on the command after one a dropping round was named on (`ConeRun.dropped`: `FUN_005c5340` D:L479399-479404 sets
   * 1 alone), as the page's `dropScope` keeps it; a round that reaches the room after that command undoes its leave
   * (`round` -> `replay`).
   */
  tick(cmd: Command, m: AimMover, count: number): void {
    const b = cmd.buttons;
    const trigger = (b & Button.Trigger) !== 0, scoped = (b & Button.Scope) !== 0, lens = (b & Button.Aim) !== 0;
    const edge = trigger !== this.trigger;
    if (edge) { this.trigger = trigger; this.acc.trigger(); }
    const mounting = (m.turret ?? null) !== null && (this.frames[this.frames.length - 1]?.turret ?? null) === null;
    const dropped = this.runs[this.runs.length - 1]?.dropped ?? false;     // LATER 233: the command before's round dropped it
    let scope: ConeRun['scope'] = null;
    if (scoped !== this.scoped) {
      this.scoped = scoped;
      if (scoped) { this.acc.enterView(0, 4); scope = 'enter'; }
      else if (!mounting && !dropped) { this.acc.leaveScope(); scope = 'leave'; }
    }
    // The page's one placement rule (`lookRates`, LOOK_JUMP_READING): a look jump that large in a tick is no turn.
    const { yawRate, pitchRate } = this.last
      ? lookRates(shortTurn(this.last.yaw, cmd.yaw), cmd.pitch - this.last.pitch, COMMAND_DT)
      : { yawRate: 0, pitchRate: 0 };
    this.last = { yaw: cmd.yaw, pitch: cmd.pitch };
    const slow = scoped ? SCOPED_STICK : 1;
    const row = m.coneStance ?? m.stanceInUse ?? m.posture;                         // TURRET-CONE: mounted, the turret record's row
    const input: AccuracyInput = {
      stance: row, rawStance: m.coneStance ?? m.stance ?? m.posture, airborne: m.airborne, yawRate, pitchRate, zoomState: scoped ? 5 : 0,
      velocity: m.rise ? [m.velocity[0], m.velocity[1] + m.rise, m.velocity[2]] : m.velocity,   // AS-34: the page's `airBloomFeed`; in a jump's flight the body term is kept
      sticks: {
        forward: cmd.forward * slow, right: cmd.right * slow,
        turn: turnStickOf(yawRate, m.mountRates), pitch: pitchStickOf(pitchRate, 1 / (m.lookScale ?? 1), m.mountRates),   // LATER 351, 476
      },
    };
    this.acc.setItem(this.item);                                   // ROOM-HAND: the command's item, before its tick
    this.acc.update(COMMAND_DT, input);
    if (this.posture !== null && m.posture !== this.posture) this.changes.push({ at: count, from: this.posture });   // STANCE-CHAIN
    this.posture = m.posture;
    const t = tangentPerPixel();
    const limit = this.weapon.stances[row];
    this.frames.push({
      seq: cmd.seq, count, yaw: cmd.yaw, pitch: cmd.pitch, feet: [...m.feet], velocity: [...m.velocity], airborne: m.airborne, posture: m.posture, ...(m.stanceInUse !== undefined ? { stanceInUse: m.stanceInUse } : {}),
      moveRoot: m.moveRoot, ...(m.startRoot !== undefined ? { startRoot: m.startRoot } : {}), peek: m.peek, peeking: m.peeking ?? 0, groundNormalY: m.groundNormalY ?? 1, ...(m.aimProne !== undefined ? { aimProne: m.aimProne } : {}), weapon: m.weapon, swapping: m.swapping ?? false, motion: m.motion ?? null, fire: m.fire ?? true, coneStance: row, item: this.item, turret: m.turret ?? null, gate: m.gate ?? null, ...(m.ladder === true ? { ladder: true } : {}), ...(m.climbAsked === true ? { climbAsked: true } : {}),
      lens, scoped, binoculars: (b & Button.Binoculars) !== 0, cone: this.acc.cone(scoped ? 5 : 0, 1), sway: [limit.swayLimitX * t.x, limit.swayLimitY * t.y],
      rootSlack: ROOT_POSE_SLACK_PLACEHOLDER + this.changeSpan(m.posture, count),
    });
    this.track(this.frames[this.frames.length - 1]!);
    if (this.frames.length > RING) this.frames.shift();
    this.runs.push({ seq: cmd.seq, weapon: this.weapon, trigger: edge, scope, input, after: this.acc.save(), rounds: [], dropped: false, item: this.item });
    if (this.runs.length > RING) this.runs.shift();
  }

  /**
   * STANCE-CHAIN: how far the posed root may still stand off `posture`'s at command `count` for the changes behind it --
   * the farthest stance root among the postures left (`changes`) whose transition to `posture` is still inside its own
   * ticks, counted from the command that left it (`stanceChangeTicks`); 0 with none. A single change is its own span for
   * its own ticks, as before.
   */
  private changeSpan(posture: Stance, count: number): number {
    const keep = stanceChangeTicksMax();
    while (this.changes.length && count - this.changes[0]!.at > keep) this.changes.shift();
    let span = 0;
    for (const c of this.changes) {
      if (count - c.at <= stanceChangeTicks(c.from, posture)) span = Math.max(span, Math.abs(rootY(posture) - rootY(c.from)));
    }
    return span;
  }

  /**
   * HELD-BOOM-LOOK (the network's check, no original): one command of the room's own pass for this body, on the frame just
   * laid -- the frame's nominal rig (`rigOf`: the root and the lead as the room has them), the target moved onto the goal
   * eye's line as `reproducedEye` moves it, the peek's surfaces when peeking, `COMMAND_DT` of the pass. The page steps its
   * own the same way: once a logic tick, after the command, at the tick's length (`WalkMode.cameraTick` ->
   * `PlayerCamera.tick` -> `cameraPass`), so the two keep the same distance wherever their inputs agree (they can part by
   * the posed root, the lead's probe, the camera's region mask on the side probes, a mispredicted place). The distance it
   * leaves is the frame's `boom`. No hull: no pass, and the state starts over.
   */
  private track(f: AimFrame): void {
    if (!this.grid) { this.pass = newPassState(); return; }
    const rig = rigOf(f);
    const moved = add(rig.eye, scale(unit(sub(rig.far, rig.eye)), len(sub(rig.eye, rig.target))));
    cameraPass(this.grid, moved, rig.eye, this.pass, COMMAND_DT, f.peek !== 0 ? isPeekCameraSurface : isCameraClassSurface);
    f.boom = this.pass.dist;
  }

  /** LATER 135: the newest frame in the history -- the body the room last ran -- or undefined (a pickup at a dropped command). */
  latest(): AimFrame | undefined { return this.frames[this.frames.length - 1]; }

  /**
   * LATER 139: the frames before, at and after command `seq` (the blend `eyeAt` sweeps); the newest alone when `seq` has
   * left the history, as `room.ts` `orderOrigin` falls back to it; none before any command.
   */
  framesAround(seq: number): AimFrame[] {
    const at = this.frames.findIndex((f) => f.seq === seq);
    if (at < 0) { const l = this.latest(); return l ? [l] : []; }
    return this.frames.slice(Math.max(0, at - 1), at + 2);
  }

  /**
   * PLANT-AIM (the review's F1): the far point of command `seq`'s look -- the camera rig's (`rigOf`: the look-at target
   * plus the look `CAM_FAR` out), the line `room.ts` `plantAimSees` re-picks along from its eye; undefined before any
   * command, the newest frame's when `seq` has left the history (as `framesAround`).
   */
  lookFar(seq: number): V3 | undefined {
    const f = this.frame(seq) ?? this.latest();
    return f ? rigOf(f).far : undefined;
  }

  /** LATER 139: whether `point` lies on a look of the camera's locus around command `seq` (`lookFitsPoint`). */
  lookAt(seq: number, point: readonly number[]): boolean {
    const blend = this.framesAround(seq);
    return blend.length > 0 && lookFitsPoint(blend, point);
  }

  /** The frame of a command still in the history. */
  frame(seq: number): AimFrame | undefined {
    for (let i = this.frames.length - 1; i >= 0; i--) if (this.frames[i]!.seq === seq) return this.frames[i];
    return undefined;
  }

  /**
   * A round the server took: the bloom, the knock and the pull's count, as the page's (`Accuracy.round`), at the row the
   * cone ran at that command (TURRET-CONE: mounted, the turret record's 'stand'; `FUN_005c3360` by `FUN_0058a720(body, 1)`).
   * LATER 178: a round named on a command run on another turret, or none, than a later command -- a mount or a release
   * run since, the round decided after it (`MOUNT_ROUND_AT_COMMAND_ADAPTATION`, `DISMOUNT_ROUND_AT_COMMAND_ADAPTATION`)
   * -- is bloomed at its own command by that command's record and the commands since are run again (`replay`): the order
   * the page ran them, its cone's frames re-recorded (since LATER 248, a swap run since too: LATER 210). Was: bloomed on the present
   * kit after them, by the record lent -- the turret's size clamped to the hand's `TargetMax` (the M9's 26 against the
   * PKM TURRET's 35), the knock's return three commands short, the commands run since without the round's bloom; an
   * honest turret round at the page's cone corner on the first command past the mount clip refused 'cone'.
   * LATER 233: a scoped round whose command is followed by a Scope leave already run -- the round reaching the room after
   * the command that shows its drop -- is bloomed at its own command too and the commands since run again, so a dropping
   * round (`ConeRun.dropped`) takes that leave back (`replay`); keyed on the round's own command, the same in either order.
   * LATER 248: any round with a command run since its own -- every round the room decides, which waits for the command
   * after (`room.ts` `due`) -- is bloomed at its own command and the commands since run again: the page ticks the cone
   * before the round (`matchFirearm.ts` `gunFrame`, then `fireFrame`), as `FUN_005c0fd0` runs the accuracy tick
   * `FUN_005c2670` (D:L476543) before the fire (D:L476624/476638), so the next command's tick follows the bloom. Was: an
   * ordinary round bloomed on the present kit, after the command since -- one tick off the page on every round. The
   * mount's, the release's and LATER 233's leave cases are all such rounds.
   */
  round(seq: number, depth?: number | null): void {
    const f = this.frame(seq) ?? this.frames[this.frames.length - 1];
    const zoom = f?.scoped ? 5 : 0, stance: WeaponStanceName = f?.coneStance ?? f?.stanceInUse ?? f?.posture ?? 'stand';
    const i = f ? this.runs.findIndex((r) => r.seq === f.seq) : -1, at = this.runs[i];
    const since = at !== undefined && i < this.runs.length - 1;       // LATER 248: a command run since the round's own
    if (at && since) {
      at.rounds.push({ weapon: at.weapon, zoom, stance, depth });
      this.replay(i);
      return;
    }
    // LATER 1141: the climb's cap x f, f the round's depth ratio (`claimDepth`; `FUN_005c3360` D:L477762-477789).
    const out = this.acc.round(zoom, stance, undefined, depth, roomRoundScale(this.weapon, zoom));   // AS-34 F4
    this.runs[this.runs.length - 1]?.rounds.push({ weapon: this.weapon, zoom, stance, depth });
    if (out.dropZoom && at) at.dropped = true;                       // LATER 233: on the round's own command
    const last = this.frames[this.frames.length - 1];                // LATER 934: the pull's next ray's cone
    if (last) last.bloomed = this.acc.cone(last.scoped ? 5 : 0, 1);
  }

  /**
   * LATER 178: the kit put back as it stood after command `runs[i]` ran, that command's rounds bloomed, then every command
   * since run again as it ran -- its record set (`Accuracy.setWeapon`, as the swap or the mount set it then), its edges,
   * its input -- its frame's cone re-recorded and its rounds bloomed by their own records; the record held now set last.
   * Its cost (the merge controller's condition 2): at most the commands still held after the round's (`RING` - 1); since
   * LATER 248 every round with a command run since its own -- the room's rounds, decided once the command after has run,
   * so one command in the ordinary case, a few behind a late page's -- and none for a round on the newest command
   * (another test). LATER 233: the round's own command marked
   * `dropped` when one of its rounds drops the scope, and a leave on the command after a dropped one taken back (recorded
   * as none, as `tick` records it).
   */
  private replay(i: number): void {
    const held = this.acc.save().weapon;
    for (let k = i; k < this.runs.length; k++) {
      const r = this.runs[k]!;
      if (k === i) this.acc.load(r.after);
      else {
        this.acc.setWeapon(r.weapon);
        this.acc.setItem(r.item);                                                          // ROOM-HAND
        if (r.trigger) this.acc.trigger();
        if (r.scope === 'leave' && this.runs[k - 1]!.dropped) r.scope = null;          // LATER 233: the drop's, no clear
        if (r.scope === 'enter') this.acc.enterView(0, 4); else if (r.scope === 'leave') this.acc.leaveScope();
        this.acc.update(COMMAND_DT, r.input);
        r.after = this.acc.save();
        const f = this.frames.find((x) => x.seq === r.seq);
        if (f) f.cone = this.acc.cone(f.scoped ? 5 : 0, 1);
      }
      const sized = r.sized;                                                               // LATER 1709 (`setSize`)
      if (sized && sized.rounds === 0) this.acc.load({ ...this.acc.save(), size: sized.size });
      for (let j = 0; j < r.rounds.length; j++) {
        const b = r.rounds[j]!;
        const out = this.acc.round(b.zoom, b.stance, b.weapon, b.depth, roomRoundScale(b.weapon, b.zoom));   // AS-34 F4
        if (k === i && out.dropZoom) r.dropped = true;                                     // LATER 233
        if (sized && sized.rounds === j + 1) this.acc.load({ ...this.acc.save(), size: sized.size });
      }
      if (r.rounds.length > 0) {                                                           // LATER 934
        const f = this.frames.find((x) => x.seq === r.seq);
        if (f) f.bloomed = this.acc.cone(f.scoped ? 5 : 0, 1);
      }
    }
    this.acc.setWeapon(held);
    this.acc.setItem(this.item);                                                           // ROOM-HAND
  }

  /** The state, for the tests. */
  state(): ReturnType<Accuracy['state']> { return this.acc.state(); }

  /**
   * LATER 1709 (a browser adaptation, the player's view only: `../povLens` `PovLens.shot`): the cone's size set to the
   * room's own after a round (the `shot`'s `cone`), the rest of the kit's state kept. Never called on a room's cone.
   * The review's F4: kept on the newest command too, after the rounds it holds (`ConeRun.sized`), so a later round
   * bloomed at or before it (`round`'s re-run, `replay`) puts the size back where it was set instead of losing it.
   */
  setSize(size: number): void {
    this.acc.load({ ...this.acc.save(), size });
    const r = this.runs[this.runs.length - 1];
    if (!r) return;
    if (r.rounds.length === 0) r.after = this.acc.save();   // no round on it yet: its `after` is the state the replay loads
    r.sized = { size, rounds: r.rounds.length };
  }

  /**
   * Whether a round at command `seq` is one this player's cone allows (null) or why not. `laterRay`: a later ray of a
   * pull whose first was taken at `seq` (a shotgun's pellet 2 onward: `room.ts` `fireAt`'s `ofVolley`), judged with the
   * cone the pull's rays before it bloomed (`AimFrame.bloomed`, LATER 934); any other round, never. `look` (LATER 1650,
   * the room's TRADE_LOOK_STEP_ADAPTATION): a traded round's own command's gated look, laid on the frame judged and its
   * blend in place of their stored look -- the dead body's commands lay no frame of their own; absent, every other round
   * (the living, the bots), unchanged. `over` (LATER 3163, the room's TRADE_BODY_STEP_ADAPTATION): a traded round's own
   * blend in place of the stored one -- its command's frame (`cur`, the frame at `seq` with that command's look and the
   * body the room's copy stepped there) and the commands either side (`near`, in order, `cur` among them) -- read in
   * place of `look`'s; the cone's window still the frames held up to `seq` (`coneBox` reads `cur.seq`, `seq`'s).
   */
  check(seq: number, claim: ShotClaim, laterRay = false, look?: { yaw: number; pitch: number }, over?: TradeBlend): ShotVerdict {
    const at = this.frames.findIndex((f) => f.seq === seq);
    if (at < 0) return 'stale';
    const stored = this.frames[at]!;
    // The page draws between the tick before and this one, and its look may run up to the next tick.
    const near = this.frames.slice(Math.max(0, at - 1), at + 2);
    const cur = over ? over.cur : look ? { ...stored, yaw: look.yaw, pitch: look.pitch } : stored;
    // HELD-BOOM-LOOK (the review's F1, the traded look): each frame keeps its own `boom` (`heldFloor`). A traded round's
    // look is a command's AFTER every frame here (the dead body's commands lay none), so it is laid on distances the
    // page's pass had already stood at before it turned -- held across the turn, or let out since (a farther eye, which
    // the held try takes up to the fresh pass's), or pulled in on the way (a nearer eye: refused, today's verdict) --
    // never on a later command's.
    const blend = over ? [...over.near] : look ? near.map((f) => ({ ...f, yaw: look.yaw, pitch: look.pitch })) : near;
    if (!this.eyeFits(blend, claim.eye)) return 'eye';
    if (claim.at) {
      // LATER 1141 (protocol 19; the checks a browser adaptation, the cone the original's): the aim point on the look
      // and not past the hull; the look itself the bare one (the cone empty, the look's slack kept); the round's line
      // inside the cone about the firepoint-to-aim line, its offsets x 1 / f (`FUN_005bd100`), rolled as `FUN_00592260`.
      if (!this.atFits(claim.eye, claim.aim, claim.at)) return 'at';
      if (!this.aimFits(blend, cur, claim, laterRay, true)) return 'cone';
      // F2: the aim point the room takes -- the claim's where the hull or a live body stands there, else the hull's.
      const at = this.aimPoint(claim.eye, claim.aim, claim.at);
      const f = claimDepth({ ...claim, at });
      const line = sub(at, claim.from);
      const k = f === null ? 1 : 1 / (f ?? 1);
      const coords = (): { ab: [number, number]; slack: number } | null => { const ab = coneCoords(line, claim.dir); return ab && { ab, slack: 0 }; };
      return this.coneFits(blend, cur, coords, false, laterRay, k) ? null : 'cone';
    }
    if (!this.aimFits(blend, cur, claim, laterRay)) return 'cone';
    if (!bound(claim)) return 'bind';
    return null;
  }

  /**
   * REFUSAL-CONE-BOX (LATER 3141; product track -- an ADAPTATION with no original, `room.ts`'s refusal LOG line only):
   * the cone `check` judged a claim by, read again for the log, deciding nothing and changing no frame, cone or state
   * (`coneBox`, `aimPoint`, `claimDepth`, `aimFits` and `coords` read only). Same arguments as `check`. The line judged
   * (`line`): with `at`, from -> the room's aim point (`aimPoint`), f its depth (`claimDepth`, null when none) and k = 1 / f
   * as `check` takes them; without, the judged frame's look from the claimed eye (`coords`), k 1 and f null. `box`: the
   * window's widest cone about that line ([loX, hiX, loY, hiY], tangents, before the slack) and `slack` its slack, as
   * `coneFits` takes them; `cone`: the judged frame's own cone ([offsetX, offsetY, radius], the room's bloom there, before
   * k). `ab`: the claim's tangents about the line (`coneCoords`; null when not ahead of it), `abSlack` the line's own
   * slack (0 with `at`), and `out` by how much each axis lies outside box + slack + abSlack (signed: + past hi, - past
   * lo, 0 inside; null with no `ab`) -- for the judged frame alone: `check` also tries the blends with the frames either
   * side, so a non-zero `out` on a 'cone' line is the judged frame's miss, not the blend's. `bare` (with `at` only, else
   * null): whether the bare look fitted (`aimFits` bare) -- false, and the 'cone' was the look's, not the round's line.
   * `over` (LATER 3163's fold): a traded round's own blend, as `check` takes it -- the judged frame is then `over.cur`, on
   * the body the room's copy stepped, so `ab`, `out` and `bare` describe that verdict. Null when the command is no longer held.
   */
  coneReading(seq: number, claim: ShotClaim, laterRay = false, look?: { yaw: number; pitch: number }, over?: TradeBlend): ConeReading | null {
    const i = this.frames.findIndex((f) => f.seq === seq);
    if (i < 0) return null;
    const stored = this.frames[i]!;
    const near = this.frames.slice(Math.max(0, i - 1), i + 2);
    const cur = over ? over.cur : look ? { ...stored, yaw: look.yaw, pitch: look.pitch } : stored;
    const blend = over ? [...over.near] : look ? near.map((f) => ({ ...f, yaw: look.yaw, pitch: look.pitch })) : near;
    let k = 1, f: number | null = null, ab: [number, number] | null, abSlack = 0, bare: boolean | null = null;
    if (claim.at) {
      const at = this.aimPoint(claim.eye, claim.aim, claim.at);
      const d = claimDepth({ ...claim, at });
      f = d ?? null;
      k = d === null ? 1 : 1 / (d ?? 1);
      ab = coneCoords(sub(at, claim.from), claim.dir);
      bare = this.aimFits(blend, cur, claim, laterRay, true);
    } else {
      const c = this.coords(cur, claim);
      ab = c ? c.ab : null;
      abSlack = c ? c.slack : 0;
    }
    const { loX, hiX, loY, hiY, slack } = this.coneBox(cur, false, laterRay, k, false);
    const tol = slack + abSlack;
    const outOf = (v: number, lo: number, hi: number): number => (v < lo - tol ? v - (lo - tol) : v > hi + tol ? v - (hi + tol) : 0);
    return {
      line: claim.at ? 'at' : 'look', k, f, box: [loX, hiX, loY, hiY], slack,
      cone: [stored.cone.offsetX, stored.cone.offsetY, stored.cone.radius],
      ab, abSlack, out: ab ? [outOf(ab[0], loX, hiX), outOf(ab[1], loY, hiY)] : null, bare,
    };
  }

  /**
   * LATER 1141: a claim's depth ratio, from the aim point the room takes (`aimPoint`), for the room's bloom of the round
   * it takes (`round`) -- the same f `check` judges by.
   */
  depthOf(claim: ShotClaim): number | null | undefined {
    const at = claim.at ? this.aimPoint(claim.eye, claim.aim, claim.at) : undefined;
    return claimDepth(at ? { ...claim, at } : claim);
  }

  /**
   * LATER 1632, the COMPUTED bound (the owner approved D23 "with the bound"; the controller's ruling, 2026-11-28; an
   * ADAPTATION, the room's own check): the room's own computation of the original's re-pitch for a view switch, from the
   * frame of the view being left (the last one held; `room.ts` asks it before the switch's command runs) -- the
   * transcription the page lays (`../headRepitch` `repitchToward`; `../walk` `repitchOnSwitch`). The point: the eye
   * query's nearest kept hit along the view being left (`aimQueryAdmits` 'eye', `aimHitKept`), from that view's eye (third person: the reproduced camera, `reproducedEye`; first: the head eye), within the
   * weapon's reach capped at `AT_OPEN_REACH_ADAPTATION`. The vertex: the head eye entering first person, the tether's target
   * leaving it. Tolerance `REPITCH_TOLERANCE_DEG_ADAPTATION` + the angle `REPITCH_EYE_SLACK_ADAPTATION` subtends at the
   * point (the room's reproduced eye may stand off the page's by a fraction of a unit, which at d 4 is several degrees).
   * `grid` is the room's map (never absent in a match); null when the cone holds no frame yet (a new life's first command,
   * the spawn grace's: LATER 1755). LATER 1753 (the D23 review F3): at a silhouette edge the first kept hit switches from
   * a near surface to a far one between two close pitches, so the value JUMPS (~7.8 deg for a 15 u wall 30 u ahead of a
   * far one) -- the original's own rule, the point being the nearest hit. 
   */
  expectRepitch(toFirst: boolean, grid: Grid, defaultMaterial: string): Exclude<RepitchExpect, 'trust'> | null {
    const prev = this.frames[this.frames.length - 1];
    if (!prev) return null;
    const reach = Math.min(this.weapon.maximumRange * UNITS_PER_METRE, AT_OPEN_REACH_ADAPTATION);
    // The review F1: at any pitch of the view being left (the gate samples the stick's reach either side of the frame's).
    return { at: (pitch: number) => expectRepitchFrom({ ...prev, pitch }, toFirst, grid, defaultMaterial, reach) };
  }

  /**
   * LATER 1141, the main controller's ruling on the review's F2 (a browser adaptation): the aim point the room takes for a
   * claim's `at` (already on the look, `atFits`). Where the room's reference stands along the look -- its first kept hit,
   * or with none the weapon's range, and never farther than `AT_OPEN_REACH_ADAPTATION` -- a nearer `at` stands with a body under the reticle.
   */
  aimPoint(eye: readonly number[], aim: readonly number[], at: readonly number[]): V3 {
    const u = unit(aim), t = dot(sub(at, eye), u);
    // The first kept hit, or with none the weapon's range.
    const reach = this.weapon.maximumRange * UNITS_PER_METRE;
    let ref = reach;
    if (this.grid) {
      const of = this.materialOf();
      const hit = segmentHit(this.grid, v3(eye), add(eye, scale(u, reach)), (p) => aimQueryAdmits(p, 'eye') && aimHitKept(p, of));
      if (hit) ref = hit.t * reach;
    }
    // The re-review's F2-1: no nearer than the page's own reach can end (`AT_OPEN_REACH_ADAPTATION`): a capped page's
    // `at` in open air, or short of a wall past its cap, is its eyeEnd.
    ref = Math.min(ref, AT_OPEN_REACH_ADAPTATION);
    if (!(t < ref - AT_SLACK_ADAPTATION)) return v3(at);
    for (const b of this.bodies) if (bodyPointDistance(at, b) <= AT_BODY_REACH_ADAPTATION) return v3(at);
    return add(eye, scale(u, ref));
  }

  /**
   * LATER 1141 (a browser adaptation): whether the claimed aim point lies on the claimed look from the claimed eye --
   * ahead of it, within `AT_SLACK_ADAPTATION` of the line -- and no farther along it than the room's first kept hit (the
   * eye's query, `aimQueryAdmits` 'eye' and `aimHitKept`, as the page's `eyeStops`), less the slack. Nearer is allowed: a
   * body under the reticle (the room's hull holds none). No hull: the line test alone.
   */
  private atFits(eye: readonly number[], aim: readonly number[], at: readonly number[]): boolean {
    const u = unit(aim), w = sub(at, eye), t = dot(w, u);
    if (!(t > 0)) return false;
    if (len(sub(w, scale(u, t))) > AT_SLACK_ADAPTATION) return false;
    const grid = this.grid;
    if (!grid || !(t - AT_SLACK_ADAPTATION > 0)) return true;
    const of = this.materialOf();
    const hit = segmentHit(grid, v3(eye), add(eye, scale(u, t - AT_SLACK_ADAPTATION)), (p) => aimQueryAdmits(p, 'eye') && aimHitKept(p, of));
    return !hit;
  }

  /**
   * An instrument of the server's; it decides nothing. (The rest of this note is not published.)
   */
  centring(seq: number, claim: ShotClaim): number | null {
    const f = this.frame(seq);
    if (!f || f.scoped) return null;
    if (claim.at) {
      // LATER 1141: a round rolled about the firepoint-to-aim line -- its tangents about that line, the cone's offsets x 1 / f.
      const at = this.aimPoint(claim.eye, claim.aim, claim.at);
      const d = claimDepth({ ...claim, at }), k = d === null ? 1 : 1 / (d ?? 1);
      const ab = coneCoords(sub(at, claim.from), claim.dir);
      return ab ? centringOf(ab, { offsetX: f.cone.offsetX * k, offsetY: f.cone.offsetY * k, radius: f.cone.radius }) : null;
    }
    const c = this.coords(f, claim);
    return c ? centringOf(c.ab, f.cone) : null;
  }

  /**
   * TURRET-CONE (research 215 s8.2; `room.ts` `turretRound`): whether a mounted round's claimed `dir` lies inside this
   * player's cone about the gun's own line at command `seq` -- `line(frame)`, the room's `gunLine` at the frame's clamped
   * aim -- by `check`'s cone rule: the frames before, at and after it blended, the widest cone of the window
   * (`CONE_WINDOW_PLACEHOLDER`) with `coneSlackPx`'s slack. No eye and no bind: mounted, the kit's fire overwrites the
   * converged direction with the gun's line (`FUN_005be9a0` D:L475600) and rolls the cone on it (`FUN_00592260`,
   * D:L475601-475602), so the round leaves from the firepoint along that line, not down the eye's ray. TURRET-CONE's
   * re-review R1: the window takes no scoped frame -- no mounted command is scoped (the room strips Scope, `onTurret`; the
   * occupant never reaches view 4, `FUN_005445b0` D:L410791-410809), so a scoped frame is the rifle's before the mount,
   * whose sway box is no turret cone. Null: inside; 'stale': the command is not in the history; 'cone': outside (or behind
   * the gun).
   */
  checkLine(seq: number, dir: readonly number[], line: (f: AimFrame) => readonly number[]): null | 'stale' | 'cone' {
    const at = this.frames.findIndex((f) => f.seq === seq);
    if (at < 0) return 'stale';
    const blend = this.frames.slice(Math.max(0, at - 1), at + 2);
    const coords = (f: AimFrame): { ab: [number, number]; slack: number } | null => {
      const ab = coneCoords(line(f), dir);
      return ab && { ab, slack: 0 };
    };
    return this.coneFits(blend, this.frames[at]!, coords, true) ? null : 'cone';
  }

  /**
   * HX-OBEY (research 239 s9.3, `ORDER_EYE_BOUND_READING`): whether `eye` is one the page's camera could have had at command
   * `seq` -- the eye rule every round's claim passes (`check`'s `'eye'`): the frames before, at and after it, the scope's
   * head eye or the third-person line from the look-at target to the goal eye, with the pass's and the root's slack.
   * False for a command no longer in the history.
   */
  eyeAt(seq: number, eye: readonly number[]): boolean {
    const at = this.frames.findIndex((f) => f.seq === seq);
    return at >= 0 && this.eyeFitsOrder(this.frames.slice(Math.max(0, at - 1), at + 2), eye);
  }

  /**
   * LATER 305: `eyeAt`'s rule on frames the caller banked (`framesAround`) -- C4's plant start, whose command the history
   * (64 commands) no longer holds when the plant's throw (its clip ~66) arrives. False for no frames.
   */
  eyeOnFrames(frames: readonly AimFrame[], eye: readonly number[]): boolean {
    return frames.length > 0 && this.eyeFitsOrder([...frames], eye);
  }

  /**
   * SIMDROP-INSTR (an instrument with no original; it decides nothing -- `check` is unchanged): the point of the room's
   * eye locus at command `seq` nearest `eye`, and the distance between them, over `check`'s blend (the frames before, at
   * and after it) sampled as `eyeFits` samples it -- the head's eye where the pair's first frame looks through the lens,
   * else the third-person line from the look-at target to `CAM_MARGIN` past the goal eye -- without `eyeFits`'
   * tolerances (the root's slack, the pass's push, the lead). Null when the history no longer holds the command. A
   * `fire: cone: *` refusal's replay record reads it (`room.ts` `noteRefusal`).
   * REFUSAL-FIELDS (the same instrument; product track): `look`, a traded round's own gated look, laid on every frame of
   * the blend as `check` lays it -- the locus the traded verdict judged on, for the refusal's log line only. Absent: the
   * stored frames, as before. `over` (LATER 3163): a traded round's own blend, as `check` takes it, in place of `look`'s.
   */
  eyeLocus(seq: number, eye: readonly number[], look?: { yaw: number; pitch: number }, over?: TradeBlend): { locus: V3; distance: number; lens: boolean } | null {
    const at = this.frames.findIndex((f) => f.seq === seq);
    if (at < 0) return null;
    const near = this.frames.slice(Math.max(0, at - 1), at + 2);
    const blend = over ? [...over.near] : look ? near.map((f) => ({ ...f, yaw: look.yaw, pitch: look.pitch })) : near;
    const pairs = blend.length === 1 ? [[blend[0]!, blend[0]!]] : blend.slice(1).map((b, i) => [blend[i]!, b]);
    let best: { locus: V3; distance: number; lens: boolean } | null = null;
    for (const [a, b] of pairs as [AimFrame, AimFrame][]) {
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        let point: V3;
        if (a.lens) point = lerp(this.head(a), this.head(b), t);
        else {
          const ra = this.rig(a), rb = this.rig(b);
          const target = lerp(ra.target, rb.target, t), goal = lerp(ra.eye, rb.eye, t);
          const past = add(goal, scale(unit(sub(goal, target)), CAM_MARGIN));
          const ab = sub(past, target), l2 = dot(ab, ab);
          point = add(target, scale(ab, l2 > 0 ? Math.max(0, Math.min(1, dot(sub(eye, target), ab) / l2)) : 0));
        }
        const distance = len(sub(eye, point));
        if (!best || distance < best.distance) best = { locus: point, distance, lens: a.lens };
      }
    }
    return best;
  }

  /**
   * The order's eye against the camera's real locus (`ORDER_EYE_BOUND_READING`). Either view counts (the head's eye is a camera of the
   * body's with or without the scope: `walk.ts` `follow`). Third person: for each blend of two neighbouring frames, the
   * locus is the segment from the look-at target to `CAM_MARGIN` past the goal eye (the pass pulls the eye in along it),
   * swept by the root over +-`rootSlack` (both ends up by what the look-at height moves: `lookHeight`, whose ramp
   * crouched runs 2.3 x the root, the review of 9cd2e1a0) and by the lead probe over 0..`LEAD_DOWN` back along the
   * body's flat facing -- BOTH ends: `playerCamera.ts` `tick` lays the eye at `targetL + back x dist`, so the led
   * target carries the eye back with it (`FUN_0029cbb0`) -- each in 1 u steps; the eye must lie within
   * `ORDER_EYE_BOUND` of one such segment. First person: within `rootSlack` of the head's eye (the round's rule).
   */
  private eyeFitsOrder(blend: AimFrame[], eye: readonly number[]): boolean {
    const pairs = blend.length === 1 ? [[blend[0]!, blend[0]!]] : blend.slice(1).map((b, i) => [blend[i]!, b]);
    for (const [a, b] of pairs as [AimFrame, AimFrame][]) {
      const slack = Math.ceil(Math.max(a.rootSlack, b.rootSlack));
      const rootA = a.moveRoot ?? rootY(a.posture), rootB = b.moveRoot ?? rootY(b.posture);
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        if (len(sub(eye, lerp(this.head(a), this.head(b), t))) <= Math.max(a.rootSlack, b.rootSlack) + BIND_EPSILON) return true;
        const ra = this.rig(a), rb = this.rig(b);
        const target = lerp(ra.target, rb.target, t), goal = lerp(ra.eye, rb.eye, t);
        const past = add(goal, scale(unit(sub(goal, target)), CAM_MARGIN));
        // The lead probe runs only looking down past `LEAD_PROBE` (the lead over 5): it moves the target, and the eye
        // with it, back toward the body along the flat facing by up to |LEAD_DOWN|.
        const leadMax = Math.max(ra.lead, rb.lead) > Math.abs(LEAD_PROBE) ? Math.abs(LEAD_DOWN) : 0;
        const yaw = a.yaw + shortTurn(a.yaw, b.yaw) * t;
        const back = unit(sub(toWorld([0, 0, 0], yaw, [0, 0, 1]), [0, 0, 0]));   // the body's flat backward axis
        for (let r = -slack; r <= slack; r++) {
          // The root moved by r: the whole rig rises by the look-at height's change (the ramp's, not r alone).
          const dy = (lookHeight(rootA + r) - lookHeight(rootA)) * (1 - t) + (lookHeight(rootB + r) - lookHeight(rootB)) * t;
          for (let s = 0; s <= leadMax; s++) {
            const dt: V3 = [back[0] * s, dy, back[2] * s];
            if (pointSegment(eye, add(target, dt), add(past, dt)) <= ORDER_EYE_BOUND) return true;
          }
        }
      }
    }
    return false;
  }

  // ---- the eye ----

  /** The camera's line for a frame: the look-at target, the goal eye (before the pass) and the lead, in the world. */
  private rig(f: AimFrame): { target: V3; eye: V3; far: V3; lead: number } {
    return rigOf(f);
  }

  /** The scope's eye for a frame (`headPoint`). */
  private head(f: AimFrame): V3 {
    return headPoint(f);
  }

  /** `anyView`: the head's eye and the third-person line both count, whatever the lens (an order's eye, `eyeAt`). */
  private eyeFits(blend: AimFrame[], eye: readonly number[], anyView = false): boolean {
    const pairs = blend.length === 1 ? [[blend[0]!, blend[0]!]] : blend.slice(1).map((b, i) => [blend[i]!, b]);
    for (const [a, b] of pairs as [AimFrame, AimFrame][]) {
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        if (a.lens || anyView) {
          if (len(sub(eye, lerp(this.head(a), this.head(b), t))) <= Math.max(a.rootSlack, b.rootSlack) + BIND_EPSILON) return true;
          if (!anyView) continue;
        }
        const ra = this.rig(a), rb = this.rig(b);
        const target = lerp(ra.target, rb.target, t), goal = lerp(ra.eye, rb.eye, t);
        // The pass reaches CAM_MARGIN past the goal; it pushes the eye at most CAM_MARGIN across and up (its four probes).
        const past = add(goal, scale(unit(sub(goal, target)), CAM_MARGIN));
        const tol = CAM_MARGIN * Math.SQRT2 + Math.max(a.rootSlack, b.rootSlack) + Math.max(ra.lead, rb.lead) + BIND_EPSILON;
        if (pointSegment(eye, target, past) <= tol) return true;
      }
    }
    return false;
  }

  // ---- the aim ----

  /**
   * The eye's ray against the cone (`check`'s `'cone'`). Today's rule first, the floor: the aim's tangents about the look
   * from the claimed eye toward the far point (`coords`). LATER 305 (reading, pending review): the page's third-person ray
   * runs from its eye through the moved look-at target (`FUN_005aa6e0` along the post-pass matrix, D:L142028; `walk.ts`
   * `follow`, `playerCamera.ts` `viewFar`), so a round the floor refuses still passes when it lies down that line from an
   * eye the room reproduces (`viewLineFits`: the original's pass on the hull, `cameraPass`, from each cell's goal eye) --
   * a union, never in place of the floor, so nothing today's rule takes is refused.
   * A page in the pass's hold or regrow (its eye not yet where a fresh pass puts it) is reproduced with the pass laid at
   * the distance the room's own pass for the body stands at, each frame its own (HELD-BOOM-LOOK, `heldEye`, `heldFloor`;
   * was the floor's verdict, which refused the view a side probe turned -- a live room's records, 2026-12-15); one on a
   * hull moved since gets the floor's verdict; no hull, the floor alone. A turret's round is not this: `checkLine` casts
   * along the gun's line.
   */
  private aimFits(blend: AimFrame[], cur: AimFrame, claim: ShotClaim, laterRay = false, bare = false): boolean {
    if (this.coneFits(blend, cur, (f) => this.coords(f, claim), false, laterRay, 1, bare)) return true;
    if (!this.grid || blend.every((f) => f.lens)) return false;
    const box = this.coneBox(cur, false, laterRay, 1, bare);
    return viewLineFits(blend, claim.eye, claim.aim, [box.loX - box.slack, box.hiX + box.slack, box.loY - box.slack, box.hiY + box.slack], this.grid);
  }

  /**
   * The cone rule `check` (the eye's ray) and `checkLine` (TURRET-CONE: the gun's line) share: the ray's tangents about each
   * frame's line (`coords`) must fall, for some blend of two neighbouring frames, inside the widest cone of the window
   * plus the slack and the line's own.
   */
  private coneFits(blend: AimFrame[], cur: AimFrame, coords: (f: AimFrame) => { ab: [number, number]; slack: number } | null, unscoped = false, laterRay = false, k = 1, bare = false): boolean {
    const { loX, hiX, loY, hiY, slack } = this.coneBox(cur, unscoped, laterRay, k, bare);
    // The look may be any blend of two neighbouring frames': the tangents move (near enough) straight between theirs.
    const pairs = blend.length === 1 ? [[blend[0]!, blend[0]!]] : blend.slice(1).map((b, i) => [blend[i]!, b]);
    for (const [a, b] of pairs) {
      const ca = coords(a!), cb = coords(b!);
      if (!ca || !cb) continue;
      const tol = slack + Math.max(ca.slack, cb.slack);
      const sx = span(ca.ab[0], cb.ab[0], loX - tol, hiX + tol), sy = span(ca.ab[1], cb.ab[1], loY - tol, hiY + tol);
      if (Math.max(sx[0], sy[0]) <= Math.min(sx[1], sy[1])) return true;
    }
    return false;
  }

  /**
   * The widest cone of the window about `cur` (tangents) and the slack's tangent (`coneFits`, `aimFits`). LATER 1141: `k`
   * scales the offsets and the sway (`FUN_005bd100`'s fVar9 = 1 / (scale x f): the frames hold scale 1), never the radius;
   * `bare`, the cone of a bare look -- no offset and no radius, the slack alone.
   */
  private coneBox(cur: AimFrame, unscoped: boolean, laterRay = false, k = 1, bare = false): { loX: number; hiX: number; loY: number; hiY: number; slack: number } {
    // The cone the page may have had: every frame of the window, its offset (a zoom divides it toward 0) and radius.
    // `unscoped` (`checkLine`, TURRET-CONE's re-review R1): a scoped frame is skipped -- the rifle's, before the mount.
    let loX = 0, hiX = 0, loY = 0, hiY = 0, slackPx = CONE_SLACK_PX_PLACEHOLDER;
    for (const f of this.frames) {
      if (f.seq > cur.seq || f.seq < cur.seq - CONE_WINDOW_PLACEHOLDER) continue;
      if (unscoped && f.scoped) continue;
      // ROOM-HAND (LATER 652): an item frame's knock returned at the item's own rate (`setItem`): its slack is the item's.
      slackPx = Math.max(slackPx, coneSlackPx((f.item ?? this.weapon).stances[f.coneStance ?? f.stanceInUse ?? f.posture]));
      if (bare) continue;
      if (f.scoped) {
        loX = Math.min(loX, -f.sway[0] * k); hiX = Math.max(hiX, f.sway[0] * k);
        loY = Math.min(loY, -f.sway[1] * k); hiY = Math.max(hiY, f.sway[1] * k);
      } else {
        // SHOTGUN-PELLET-CONE (LATER 934): for a pull's later ray (`laterRay`), at the round's own command, the cone
        // the pull's rays already taken there bloomed too -- it leaves by it (`FUN_005be9a0` D:L475604 ->
        // `FUN_005c5340` -> `FUN_005c3360` D:L479542, between the pellets' draws). The first ray, and any other
        // round (a traded one judged on the last alive command's frame among them), takes the frame's cone alone.
        for (const c of laterRay && f.seq === cur.seq && f.bloomed ? [f.cone, f.bloomed] : [f.cone]) {
          const { radius: r } = c, x = c.offsetX * k, y = c.offsetY * k;
          loX = Math.min(loX, x - r); hiX = Math.max(hiX, x + r);
          loY = Math.min(loY, y - r); hiY = Math.max(hiY, y + r);
        }
      }
    }
    const t = tangentPerPixel();
    return { loX, hiX, loY, hiY, slack: slackPx * Math.max(t.x, t.y) };
  }

  /** The aim's tangents about a frame's look from the claimed eye, and that look's own slack (tangent): the floor's rule. */
  private coords(f: AimFrame, claim: ShotClaim): { ab: [number, number]; slack: number } | null {
    if (f.lens) {
      const ab = coneCoords(aheadOf(f.yaw, f.pitch), claim.aim);
      return ab && { ab, slack: 0 };
    }
    const r = this.rig(f);
    const ab = coneCoords(sub(r.far, claim.eye), claim.aim);
    // The far point stands off the server's by the root's and the lead's uncertainty, seen from ~CAM_FAR away.
    return ab && { ab, slack: (f.rootSlack + r.lead) / (CAM_FAR - CAM_BACK - CAM_MARGIN) };
  }
}

/**
 * LATER 305: the view-line sweep `ShotCone.aimFits` and `lookFitsPoint` share -- whether, for some blend of two
 * neighbouring frames of `blend` and some cell of the target's uncertainty, the tangents of `aim` about the looks from
 * `eye` toward the cell's corners (a convex hull: `viewCells`) meet `box` ([x0, x1, y0, y1], tangents) where `eye` is the
 * eye the room reproduces for that cell in either frame (`viewCells`: the original's pass on `grid`). The cells: the
 * nominal state's own (the root and the lead as the room has them, a point) and the 1 u cells of the root's slack and
 * the lead's run, tried nominal first and then nearest it, until `cap` passes (`VIEW_PASS_CAP_ADAPTATION`) are spent.
 *
 * HELD-BOOM-LOOK (`held`, on by default; off, the fresh rule alone -- its pins', and the named-point checks',
 * `lookFitsPoint`): a cell whose fresh pass does not take the claim is tried once more with the pass holding the
 * distance the room's own pass for this body stood at after that frame's command (`heldEye` at `heldFloor`,
 * `AimFrame.boom`, `ShotCone.tick`) -- that one distance, never the claim's and never another frame's, so the page
 * chooses nothing: the eye within the same tolerance of that held eye in either frame, and the aim between the two
 * frames' own held views. Only ever an addition: the fresh rule is asked first and spends its own budget as before.
 */
export function viewLineFits(blend: readonly AimFrame[], eye: readonly number[], aim: readonly number[], box: readonly [number, number, number, number], grid: Grid, cap = VIEW_PASS_CAP_ADAPTATION, held = true): boolean {
  const meets = (pts: [number, number][]): boolean => hullMeetsBox(pts, box[0], box[1], box[2], box[3]);
  const pairs = blend.length === 1 ? [[blend[0]!, blend[0]!]] : blend.slice(1).map((b, i) => [blend[i]!, b]);
  const budget = { passes: cap };
  // HELD-BOOM-LOOK: the held passes spend a budget of their own, the same size -- the fresh rule's verdicts are main's,
  // pass for pass, and the sweep still ends where the fresh budget is spent.
  const heldBudget = { passes: cap };
  const swept = (pairs as [AimFrame, AimFrame][]).map(([a, b]) => ({ a, b, cellA: viewCells(a, eye, aim, grid, budget, heldBudget), cellB: viewCells(b, eye, aim, grid, budget, heldBudget) }));
  const tries = (cellA: ViewCells, cellB: ViewCells, r0: number, r1: number, s0: number, s1: number): boolean => {
    const ca = cellA(r0, r1, s0, s1), cb = cellB(r0, r1, s0, s1);
    if (ca.eyeFits() || cb.eyeFits()) {
      const pa = ca.ab(), pb = cb.ab();
      if (pa !== null && pb !== null && meets([...pa, ...pb])) return true;
    }
    // HELD-BOOM-LOOK: else the pass holding the room's own distance for each frame (`heldEye` at `heldFloor`) -- the eye
    // fits either frame's, and the aim lies between the two frames' own held views (the room's lines, not the claim's).
    if (!held) return false;
    const ha = ca.held(), hb = cb.held();
    return (ha.fits || hb.fits) && ha.ab !== null && hb.ab !== null && meets([ha.ab, hb.ab]);
  };
  // The nominal cell of every blend first (the gameplay seat's cheap path: it is the sweep's own first cell, so it
  // changes no verdict), then each blend's cells nearest it first, until the cap (`VIEW_PASS_CAP_ADAPTATION`).
  if (swept.some(({ cellA, cellB }) => tries(cellA, cellB, 0, 0, 0, 0))) return true;
  for (const { a, b, cellA, cellB } of swept) {
    const slack = Math.ceil(Math.max(a.rootSlack, b.rootSlack));
    const leadMax = Math.max(rigOf(a).lead, rigOf(b).lead) > Math.abs(LEAD_PROBE) ? Math.abs(LEAD_DOWN) : 0;
    const rs = slack > 0 ? Array.from({ length: 2 * slack }, (_, i) => [i - slack, i - slack + 1]) : [[0, 0]];
    const ss = leadMax > 0 ? Array.from({ length: leadMax }, (_, i) => [i, i + 1]) : [[0, 0]];
    const cells: [number, number, number, number][] = [];
    for (const [r0, r1] of rs as [number, number][]) for (const [s0, s1] of ss as [number, number][]) cells.push([r0, r1, s0, s1]);
    cells.sort((p, q) => Math.hypot(p[0] + p[1], p[2] + p[3]) - Math.hypot(q[0] + q[1], q[2] + q[3]));
    for (const [r0, r1, s0, s1] of cells) {
      if (budget.passes <= 0) return false;                                // spent: no cell left can reproduce the eye
      if (tries(cellA, cellB, r0, r1, s0, s1)) return true;
    }
  }
  return false;
}

/**
 * LATER 305: the eye the room reproduces for frame `f` with its target moved by `offset` (a cell's root and lead): the
 * original's pass (`cameraPass`, the page's own function at its defaults -- a fresh state takes the goal's distance at
 * once) from the goal eye toward the moved target on `grid`, on the surfaces the page's pass tests (the peek's own when
 * peeking, `playerCamera.ts` `tick`).
 */
export function reproducedEye(f: AimFrame, grid: Grid, offset: readonly number[] = [0, 0, 0]): V3 {
  const rig = rigOf(f);
  const moved = add(rig.eye, scale(unit(sub(rig.far, rig.eye)), len(sub(rig.eye, rig.target))));
  return cameraPass(grid, add(moved, offset), add(rig.eye, offset), newPassState(), undefined, f.peek !== 0 ? isPeekCameraSurface : isCameraClassSurface);
}

/**
 * HELD-BOOM-LOOK (the network's check, no original -- the console judges no claim; the pass itself is the original's):
 * the eye the pass gives frame `f`, its target moved by `offset`, while it HOLDS its distance at `dist`. `FUN_0029bf70`
 * keeps the distance between frames (`cameraPass`'s `PassState`: pulled in at once by a hit, held `CAM_HOLD` seconds -- a
 * side probe's hit renews the hold, a main probe's hit lets it out even so -- then let out `CAM_REGROW` of the gap a game
 * frame), so a page's eye may stand nearer its body than a pass begun fresh puts it (`reproducedEye`), and the four side
 * probes are cast from there: beside a wall they stand the eye off the boom's line, and the view from it to the moved
 * target turns by about the shift over the boom's length. The same function, the distance given it and no time run
 * (`dt` 0: nothing let out, the eye laid AT the distance -- stepped a tick, a main probe's hit would let it out past the
 * claim's): a hit nearer than `dist` still pulls the eye in to it, and a `dist` past the fresh pass's is the fresh
 * pass's eye -- so no boom longer than the hull allows is ever reproduced. The distance asked is `viewLineFits`'s:
 * the room's own pass's, each frame its own (`heldFloor`).
 * Evidence: live rooms' refusal records, 2026-12-15, rebuilt still on their hulls (research 84 section 19; one is held by
 * another test).
 */
export function heldEye(f: AimFrame, grid: Grid, dist: number, offset: readonly number[] = [0, 0, 0]): V3 {
  const rig = rigOf(f);
  const target = add(add(rig.eye, scale(unit(sub(rig.far, rig.eye)), len(sub(rig.eye, rig.target)))), offset);
  return cameraPass(grid, target, add(rig.eye, offset), { dist: Math.max(CAM_MARGIN, dist), hold: CAM_HOLD }, 0, f.peek !== 0 ? isPeekCameraSurface : isCameraClassSurface);
}

/**
 * HELD-BOOM-LOOK (the review's F1, the second reading's F1; the network's check, no original): the distance frame `f`'s
 * held eye is laid at -- exactly the one the room's own pass for the body stands at after THIS frame's command
 * (`AimFrame.boom`), never the claim's; Infinity for a frame its pass did not run on (no held eye). Each frame by its
 * own, never the least over the frames about a claim: a later
 * command's pass pulled in by a turn toward a wall, laid under an earlier frame's look, is a camera neither the room's
 * pass nor the page's ever had.
 * Why not the command before's either, though the page can lag the room by a tick: the page steps its pass once a logic
 * tick, after that tick's command (`walk.ts` `tap` then `cameraTick`), as the room steps its own once a command
 * (`ShotCone.track`), so a round named at a command carries that tick's own camera (a step's round, `walk.ts`
 * `noteTick`) or the drawn frame's, which lies between the cameras of that tick and the tick before (`PlayerCamera.view`
 * blends the last two ticks, `walk.ts` `fireAim`) -- never the next tick's, which it has not stepped. Both ends of that
 * blend are a frame's own look at its own distance, and the frame before is in every claim's blend (`check`,
 * `framesAround`): the lag is reproduced by that frame at its own distance, the aim between the two frames' held views. A
 * frame's look at the command before's distance would be one more pairing of a look with another command's camera
 * (the page's honest round between two ticks while its pass lets out along a wall is taken without it:
 * another test).
 */
export function heldFloor(f: AimFrame): number {
  return f.boom ?? Infinity;
}

/** A cell's held try (`ViewCells`): whether the claimed eye is the held pass's, and the aim's tangents about the room's own held view. */
type HeldView = { fits: boolean; ab: [number, number] | null };
const NO_HELD: HeldView = { fits: false, ab: null };

/**
 * A frame's cells (`viewCells`): for the root over r0..r1 and the lead over s0..s1, the eye's fit and the corners' tangents;
 * `held` (HELD-BOOM-LOOK), the same cell's try with the pass holding its distance.
 */
type ViewCells = (r0: number, r1: number, s0: number, s1: number) => { eyeFits(): boolean; ab(): [number, number][] | null; held(): HeldView };

/**
 * LATER 305: one frame's cells of the target's uncertainty (`viewLineFits`): for a cell (the root over r0..r1 -- its
 * `lookHeight` rise taken at its least and most over the cell -- and the lead over s0..s1), whether `eye` is the eye the
 * room reproduces there -- first within the cheap bound of the cell's camera line (`ORDER_EYE_BOUND` and the cell's
 * half-diagonal), then within `VIEW_EYE_REPRO_PLACEHOLDER` and the half-diagonal of the original's pass (`cameraPass`,
 * the page's own, at its defaults: a fresh state takes the goal's distance at once) from the cell's middle goal eye
 * toward its moved target on `grid` -- and the tangents of `aim` about the look from `eye` toward each corner of the
 * cell's target (null when a corner's look is not ahead of the ray), asked only for a cell kept. A head-view frame is its
 * one look in every cell.
 */
function viewCells(f: AimFrame, eye: readonly number[], aim: readonly number[], grid: Grid, budget: { passes: number }, heldBudget: { passes: number }): ViewCells {
  if (f.lens) {
    const c = coneCoords(aheadOf(f.yaw, f.pitch), aim);
    return () => ({ eyeFits: () => true, ab: () => (c ? [c] : null), held: () => NO_HELD });
  }
  const rig = rigOf(f);
  const floor = heldFloor(f);                                             // HELD-BOOM-LOOK: this frame's own, never another's
  // The look-at target the view passes through is the MOVED one: `FUN_00296f10` lays it on the goal eye's line to the
  // far point, `dist` (the goal eye's distance from the goal target) from the eye (`playerCamera.ts` `tick`); the pass
  // then moves only the eye. The root and the lead carry the goal eye, the target and the far point alike, so it too.
  const moved = add(rig.eye, scale(unit(sub(rig.far, rig.eye)), len(sub(rig.eye, rig.target))));
  const past = add(rig.eye, scale(unit(sub(rig.eye, rig.target)), CAM_MARGIN));
  // LEAN-WALL: the line the boom runs on, the moved target to the goal eye and the margin past it -- the held try's cheap
  // bound. Upright it is `rig.target` to `past`; leaning, the moved target stands up to 2.7 u beside the goal's.
  const behind = add(rig.eye, scale(unit(sub(rig.eye, moved)), CAM_MARGIN));
  const root = f.moveRoot ?? rootY(f.posture), base = lookHeight(root);
  const back = unit(toWorld([0, 0, 0], f.yaw, [0, 0, 1]));
  const at = (dy: number, s: number): V3 => [back[0] * s, dy, back[2] * s];
  const rises = new Map<number, [number, number]>();                     // a root cell's rise, once for all its lead cells
  return (r0, r1, s0, s1) => {
    let rise = rises.get(r0 * 1000 + r1);
    if (!rise) {
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k <= 4; k++) {
        const dy = lookHeight(root + r0 + ((r1 - r0) * k) / 4) - base;
        lo = Math.min(lo, dy); hi = Math.max(hi, dy);
      }
      rises.set(r0 * 1000 + r1, rise = [lo, hi]);
    }
    const [dyLo, dyHi] = rise;
    const mid = at((dyLo + dyHi) / 2, (s0 + s1) / 2), half = Math.hypot(dyHi - dyLo, s1 - s0) / 2;
    return {
      eyeFits: () => {
        if (pointSegment(eye, add(rig.target, mid), add(past, mid)) > ORDER_EYE_BOUND + half) return false;
        if (budget.passes <= 0) return false;                               // the claim's passes spent
        budget.passes--;
        return len(sub(eye, reproducedEye(f, grid, mid))) <= VIEW_EYE_REPRO_PLACEHOLDER + half;
      },
      // HELD-BOOM-LOOK (research 84 s19): the eye against the held pass's, and the aim about the view from the eye the ROOM
      // reproduces to the cell's moved target -- one line a frame: the root and the lead carry the eye and the target alike.
      held: () => {
        // LEAN-WALL (an unpublished note): the cheap bound about the boom's own line, from the moved target back past the goal
        // eye.
        if (pointSegment(eye, add(moved, mid), add(behind, mid)) > ORDER_EYE_BOUND + half) return NO_HELD;
        // The room's own distance for this frame (`heldFloor`: its pass after this frame's command), never the claim's:
        // one distance a frame (research 84 s19).
        if (floor === Infinity) return NO_HELD;
        const dist = floor;
        if (heldBudget.passes <= 0) return NO_HELD;                         // the claim's held passes spent
        heldBudget.passes--;
        const p = heldEye(f, grid, dist, mid);
        return { fits: len(sub(eye, p)) <= VIEW_EYE_REPRO_PLACEHOLDER + half, ab: coneCoords(sub(add(moved, mid), p), aim) };
      },
      ab: () => {
        const out: [number, number][] = [];
        for (const dy of [dyLo, dyHi]) {
          for (const s of [s0, s1]) {
            const c = coneCoords(sub(add(moved, at(dy, s)), eye), aim);
            if (!c) return null;
            out.push(c);
          }
        }
        return out;
      },
    };
  };
}

/**
 * LATER 305: whether the convex hull of `pts` (tangent pairs) meets the box [x0, x1] x [y0, y1] -- the separating axes
 * of a convex polygon and a box: the box's two and the hull's edge normals.
 */
export function hullMeetsBox(pts: readonly (readonly [number, number])[], x0: number, x1: number, y0: number, y1: number): boolean {
  if (pts.length === 0) return false;
  if (pts.every((p) => p[0] < x0) || pts.every((p) => p[0] > x1) || pts.every((p) => p[1] < y0) || pts.every((p) => p[1] > y1)) return false;
  if (pts.some((p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1)) return true;
  const hull = convexHull(pts);
  const box: [number, number][] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!, b = hull[(i + 1) % hull.length]!;
    const n: [number, number] = [b[1] - a[1], a[0] - b[0]];
    if (n[0] === 0 && n[1] === 0) continue;
    const proj = (p: readonly [number, number]): number => p[0] * n[0] + p[1] * n[1];
    const hullLo = Math.min(...hull.map(proj)), hullHi = Math.max(...hull.map(proj));
    const boxLo = Math.min(...box.map(proj)), boxHi = Math.max(...box.map(proj));
    if (boxHi < hullLo || boxLo > hullHi) return false;
  }
  return true;
}

/** Andrew's monotone chain: the hull of `pts`, counter-clockwise, collinear points dropped (one or two points as given). */
function convexHull(pts: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length <= 2) return p;
  const turn = (o: readonly number[], a: readonly number[], b: readonly number[]): number => (a[0]! - o[0]!) * (b[1]! - o[1]!) - (a[1]! - o[1]!) * (b[0]! - o[0]!);
  const lower: (readonly [number, number])[] = [], upper: (readonly [number, number])[] = [];
  for (const q of p) {
    while (lower.length >= 2 && turn(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && turn(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * The scope's eye for a body: `FUN_0029ae50`'s eye (`scopeEye`, PF-05: the root + 4.4 and 2.5 ahead, prone 3.6 up and
 * 4.9 ahead) on the move's root or the stance's, shifted across by the peek -- the page's view from the head (`./walk`
 * `follow`, which stands it on the posed root: `ROOT_POSE_SLACK_PLACEHOLDER` covers the difference), the eye the cone
 * checks a scoped round's against, and the point the room measures every start from (SVC-23b: `room.ts`
 * `START_REACH_PLACEHOLDER`, an unpublished note). LATER 597: `aimProne` false (the dive's word 6) takes the
 * standing branch on a prone body (`FUN_0029ae50` D:L142591); absent, the posture's.
 */
export function headPoint(b: Pick<AimFrame, 'feet' | 'yaw' | 'posture' | 'moveRoot' | 'peek' | 'groundNormalY' | 'aimProne'> & { pitch?: number }): V3 {
  // LATER 597: prone with the word not 2 (the dive) -- the standing branch of the eye, on the same root.
  const eyeStance = b.posture === 'prone' && b.aimProne === false ? 'stand' : b.posture;
  // PRONE_EYE_LOOK: the aim pick leaves from the raised eye (r0004 0x29b14c, D:L142025-142028): the body's pitch; absent, level.
  return toWorld(b.feet, b.yaw, scopeEye(eyeStance, b.moveRoot ?? rootY(b.posture), b.peek, proneEyeTerms(b.groundNormalY ?? 1, b.pitch ?? 0)));
}

/**
 * RADIO_ROW_LOOK_ADAPTATION (research 174 section 12.2; a network adaptation, no original: there the player's own reticle
 * makes the pick): a menu row past the radio's reach asks that the player looks at the plate (`looksToward`; `room.ts`
 * `useAction`). The look is the command's (a peek moves the eye and the target across and leaves the aim along it: `localCamera`
 * `ahead`).
 */
export const RADIO_ROW_LOOK_ADAPTATION = 'past its reach, the plate within the camera\'s reckoned angle of the look' as const;

/** The look's sent half steps together, degrees (`RADIO_ROW_LOOK_ADAPTATION`). */
const LOOK_HALF_STEP = Math.hypot(0.00275, 0.005);
/** How finely `looksToward` sweeps a turn, degrees; half of it is added to the angle. */
const LOOK_SWEEP = 0.5;

/** RADIO_ROW_LOOK_ADAPTATION: whether the player of `blend` (a command's `ShotCone.framesAround`) looks at `point`. */
export function looksToward(blend: readonly AimFrame[], point: readonly number[], seq?: number): boolean {
  if (blend.length === 0) return false;
  const boom = Math.max(CAM_MARGIN, Math.min(...blend.map((f) => f.boom ?? CAM_BACK)));
  const spare = Math.atan2(CAM_MARGIN * Math.SQRT2, boom) + ((LOOK_HALF_STEP + LOOK_SWEEP / 2) * Math.PI) / 180;
  const fits = (f: AimFrame): boolean => {
    const head = headPoint(f), rig = rigOf(f), ray = sub(point, head), d = len(ray);
    const led = add(rig.target, toWorld([0, 0, 0], f.yaw, [0, 0, rig.lead]));
    const moved = add(rig.eye, scale(unit(sub(rig.far, rig.eye)), len(sub(rig.target, rig.eye))));      // the same but in a peek
    const beside = Math.max(...[rig.target, led, moved, add(moved, sub(led, rig.target))].map((p) => len(sub(p, head)))) + f.rootSlack;
    if (d <= beside) return true;
    const off = Math.acos(Math.max(-1, Math.min(1, dot(scale(ray, 1 / d), unit(sub(rig.far, rig.target))))));
    return off <= spare + Math.asin(beside / d);
  };
  if (blend.length === 1) return fits(blend[0]!);
  for (let i = 1; i < blend.length; i++) {
    const a = blend[i - 1]!, b = blend[i]!, yaw = shortTurn(a.yaw, b.yaw), pitch = b.pitch - a.pitch;
    const on = i === blend.length - 1 && (seq === undefined || b.seq <= seq) ? 2 : 1;       // the next command not run yet
    const n = Math.max(1, Math.ceil(Math.hypot(yaw, pitch) / LOOK_SWEEP));
    for (let k = 0; k <= n * on; k++) {
      const t = k / n;
      if (fits({ ...(t < 0.5 ? a : b), feet: lerp(a.feet, b.feet, t), peek: a.peek + (b.peek - a.peek) * Math.min(1, t), yaw: a.yaw + yaw * t, pitch: a.pitch + pitch * t })) return true;
    }
  }
  return false;
}

/**
 * LATER 1139 (research 440 s8.3; `./equipment` `C4_HIP_POINT_READING`): the hip C4's reach is measured from -- the
 * original's `skel_root` (`body+0x208` = |aimed point - skel_root|^2, `FUN_00215c10`, research 202 s2.1) stood straight
 * over the feet at the move's root, else the stance's root height, as `headPoint` stands it. The page (`../grenade`
 * `c4Pick`) and the room (`room.ts` `placeCharge`) call this one function on the same body.
 */
export function hipPoint(b: Pick<AimFrame, 'feet' | 'yaw' | 'posture' | 'moveRoot'>): V3 {
  return toWorld(b.feet, b.yaw, [0, b.moveRoot ?? rootY(b.posture), 0]);
}

/** A body as the camera reads it: its feet, its look (degrees), its stance and the move's root, its peek. */
export interface CameraBody { feet: readonly number[]; yaw: number; pitch: number; posture: Stance; moveRoot?: number | null; peek?: number }

/**
 * The camera's eye and its look for a body with nothing behind it (no pass) -- the eye `FUN_0029a950` places and the line
 * to `FUN_00297410`'s far point: the centre of the cone a page with the camera in the open aims down (the load bots,
 * the tests).
 */
export function cameraLook(b: CameraBody): { eye: V3; look: V3 } {
  const local = localCamera(b.moveRoot ?? rootY(b.posture), b.pitch, b.peek ?? 0);
  const eye = toWorld(b.feet, b.yaw, local.eye);
  const far = toWorld(b.feet, b.yaw, add(local.target, scale(local.ahead, CAM_FAR)));
  return { eye, look: unit(sub(far, eye)) };
}

/** The yaw and pitch (degrees) whose `cameraLook` passes through `point`: a body turned to look at it. */
export function faceToward(b: Omit<CameraBody, 'yaw' | 'pitch'>, point: readonly number[]): { yaw: number; pitch: number } {
  const dx = point[0]! - b.feet[0]!, dz = point[2]! - b.feet[2]!;
  const yaw = wrapYaw(Math.atan2(-dx, -dz) / DEG);
  // Looking up lowers the eye and raises the look: the gap between the look and the line to the point falls with the
  // pitch, so halve the range on its sign.
  let lo = -89, hi = 89;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const { eye, look } = cameraLook({ ...b, yaw, pitch: mid });
    const u = unit(sub(point, eye));
    if (u[1] - look[1] > 0) lo = mid; else hi = mid;
  }
  return { yaw, pitch: (lo + hi) / 2 };
}

/**
 * A round down the cone's centre, as a page in the open sends it: the eye's ray from `cameraLook`, the round from
 * `from` (the muzzle) to the point `t` along that ray.
 */
export function centreClaim(b: CameraBody, from: readonly number[], t: number): { eye: V3; aim: V3; from: V3; dir: V3 } {
  const { eye, look } = cameraLook(b);
  const point = add(eye, scale(look, t));
  return { eye, aim: look, from: [from[0]!, from[1]!, from[2]!], dir: unit(sub(point, from)) };
}

/** The look-at target's height the camera takes for a stance (`lookHeight` of the measured root), for the room's checks. */
export function targetHeight(posture: Stance, moveRoot: number | null = null): number {
  return lookHeight(moveRoot ?? rootY(posture));
}
