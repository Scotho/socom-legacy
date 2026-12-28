/**
 * LATER 1578, the weapon points' CACHE (reading, pending review; research 391 s11.4, s13, s14): the two points the
 * weapon line's wall pushes read -- `+0x14a0` (the aimpoint) and `+0x14b0` (the firepoint), offsets from the feet in
 * world axes -- composed once a game frame from what the page's walker and the room's both hold, in the original's
 * order. Pure: no three.js, no DOM, no world; the caller hands in its own world query (`cast`). Nothing calls it yet
 * (lane-mover-8 wires it into the mover).
 *
 * What r0004 does once a game frame, for a body standing or crouched (research 391 s11.4, s14.2):
 * 1. **The pose and the twist.** The body is posed (the stance's clip, the raise's blend, the gait) and PitchAnim
 *    `r0004:0x005b2790` (D4:L506208-506525) turns `spinelo` and `spinehi` toward the aim point T (`+0x1464`) from the
 *    aimpoint (the feet + the cached `+0x14a0`), after replacing T by its rules (D4:L506360-506427: `./aimTwist`
 *    `aimTarget`), which read last frame's T (`+0x1494`), the hit's normal (`+0x1470`), the feet, the skeleton root and
 *    the cached firepoint `+0x14b0`. A replacement is written back to `+0x1464`.
 * 2. **The move**, whose wall pushes read the CACHED points of the frame before (`./weaponLinePush`; research 391 s11.2).
 * 3. **After the move** PrePostTick `r0004:0x00555800` saves `+0x1494` from `+0x1464` (D4:L456589-456591) and then
 *    UpdateAimParams `r0004:0x005e6c20` (D4:L456595; D4:L536056-536074) caches the two points from the POSED (twisted)
 *    skeleton turned by the body's 3x3 (`r0004:0x005e7100`).
 * 4. **The camera** casts along its look and writes next frame's T and normal (SetAimPointW `r0004:0x005e6cb0`; the
 *    camera's hit, D4:L505336).
 *
 * What stands for each here: the pose is `./weaponPoints`' table and gait (`weaponPointsBody`, `twistPivots`; the
 * PORT's pose, research 391 s13); the twist is `./aimTwist` `aimTwist` (research 391 s14); the camera's cast is the
 * caller's `cast` along the port's look line (`./cameraRig` `localCamera`: the look-at target `FUN_0029a950` places and
 * the pitched straight ahead `FUN_00297410` aims along). What is not the original's is named below, each a constant.
 *
 * The state is plain data (arrays, numbers, a string): `structuredClone` copies it, and a kept state replays.
 */

import { aimTwist, yawBody, type AimTwistRule, type Vec3 } from './aimTwist';
import { localCamera, toWorld } from './cameraRig';
import { toWorldAxes, twistPivots, weaponPointsBody, type Gait, type PoseHand, type PoseStance } from './weaponPoints';

/**
 * WEAPON_CACHE_LOOK_LINE_PLACEHOLDER: the line the cache's target T is cast along. The original's T is written by the
 * camera's own cast (CheckDIShoot's camera hit, D4:L505336, through SetAimPointW `r0004:0x005e6cb0`), whose start and
 * line are not read here. It stands in: the port's look line for a third-person body -- from the look-at target
 * (`./cameraRig` `localCamera`'s `target`, `FUN_0029a950`: `lookHeight` over the feet, the lead along the facing) along
 * the pitched straight ahead (`ahead`, `FUN_00297410`'s aim) -- with NO peek (the input carries none) and NOT from the
 * camera's eye after its pass (`./cameraRig` `cameraPass`), whose stand-off and side probes can move the line's start.
 * Ahead of the target the line is the eye's own (the eye stands on it, behind the target, when nothing peeks), so a
 * face between the eye and the look-at target is what this misses. Settled by the rig's L4 stations logging `+0x1464`
 * beside the camera's eye (research 391 s14.6).
 */
export const WEAPON_CACHE_LOOK_LINE_PLACEHOLDER = 'look-target' as const;

/**
 * WEAPON_CACHE_CAST_REACH_PLACEHOLDER: how far along the look the cast reaches, units: when nothing is hit within it, T
 * is the far end and the normal is null (bit 1 of `+0x105f` clear). The camera cast's own length is not read; this is
 * `FUN_00297410`'s far point along the pitched look (`./cameraRig` `CAM_FAR`, the same 1000; written here as a number so
 * the module's top level reads nothing of `./cameraRig`, which imports `./mover`). Research 391 s14.6's soft numbers took
 * 600. Any reach that passes every point within 30 u of P (about 40 u along the line from the look-at target) leaves the
 * target's rules where they are (a far T takes no replacement, D4:L506367); it moves only the twist's direction to a far
 * T, by parallax (the aimpoint about 5.8 u under the look line), and whether a far floor or face is found at all.
 */
export const WEAPON_CACHE_CAST_REACH_PLACEHOLDER = 1000;

/**
 * WEAPON_CACHE_OBSTRUCTION_PLACEHOLDER: not built -- the muzzle line's obstruction cast. CheckDIShoot calls SetAimPointW
 * with its keep flag set for the muzzle line's obstruction (D4:L505405) after the camera's hit (D4:L505336): `+0x1464`
 * is kept, but the normal `+0x1470` and bit 1 of `+0x105f` are written whatever the flag (research 391 s14.5, 3.). So in
 * the original the normal the target's rules test can be the obstruction's while T is the camera's; here the normal is
 * always the look cast's own hit's (or null). Settled by building that cast (its line and when it fires are not read
 * here) and scoring it on the rig's L3 hold, where the original's `+0x1470` read the guardwall's normal at the rest
 * look -9.2 (research 391 s11.8, s14.6), whose line as this module casts it passes over that wall's top (14.83 u).
 */
export const WEAPON_CACHE_OBSTRUCTION_PLACEHOLDER = 'not-built' as const;

/**
 * WEAPON_CACHE_TWIST_YAW_READING: which yaw the twist reads -- the body's quaternion `+0x50..+0x5c` (the direction into
 * the body frame) and its matrix's back row `*(+0x28)+0x20` (P's f, the facing): taken here as the yaw at the END of the
 * frame before (`prev.yawDeg`, through `./aimTwist` `yawBody`), where the feet the twist reads are. Which yaw PitchAnim
 * reads in a frame the yaw changes is open (research 391 s14.5: the two may not agree, the matrix rebuilt in the 6.0
 * task's second pass), and so is whether this frame's turn lands before the pose. The cache itself is turned by this
 * frame's yaw (`i.yawDeg`), as UpdateAimParams turns it by the body's 3x3 after the move (D4:L456595).
 */
export const WEAPON_CACHE_TWIST_YAW_READING = 'frame-before' as const;

/**
 * WEAPON_CACHE_LOOK_ROOT_READING: the skeleton root the look-at target stands on -- the pose's own (`twistPivots`' root:
 * 10.797 raised and still, 10.0195 running, the table's, which agree with PC 1's `*(+0x2e8)` words, research 391 s13.4),
 * as `FUN_0029a950` reads the skeleton root's posed height for every stance (`./net/shotCone` `aimRoot`'s note, LATER
 * 661, D:L142448-142487). The port's camera stands a standing or crouched body on the stance's measured `rootY`
 * (11.484 standing) instead: 0.69 u higher, raised and still.
 */
export const WEAPON_CACHE_LOOK_ROOT_READING = 'posed' as const;

/**
 * WEAPON_CACHE_POSE_FRAME_READING: the pose the twist turns and the cache is taken from -- the stance, the eased raise
 * weight and the gait as the caller holds them at THIS frame's end (`WeaponCacheInput`). The original poses in Tick_0
 * `r0004:0x0057f580` (its PitchAnim call, D4:L479716-479718) and caches after the move (D4:L456595); which of the
 * frame's values the pose takes (the envelope eased before or after it, the gait's phase) is not read here.
 */
export const WEAPON_CACHE_POSE_FRAME_READING = 'frame-end' as const;

/**
 * WEAPON_CACHE_CONTROLLER_READING: what the body's controller answers PitchAnim -- the local player (vtable `+0x2c`,
 * D4:L506355-506359), answering neither `+0x30` nor `+0x34` (D4:L506325-506334): the walker's body is the human whose
 * console runs it (the page's own; the room's, run as that console would). Which bodies answer `+0x30` and `+0x34` is
 * not read (research 391 s14.5). With these the aim-valid bit and the goal vector are never read (`./aimTwist`
 * `pitchAnim`); they are passed as set and as the look's direction.
 */
export const WEAPON_CACHE_CONTROLLER_READING = Object.freeze({ local: true, slot30: false, slot34: false });

/**
 * CAN_PITCH_READING (research 391 s14.9; reading, pending review): CanPitch `r0004:0x0058d060` (D4:L486109-486138;
 * r0001 `FUN_00587a30`, D:L445447-445476, the same tests), which Tick_0 `r0004:0x0057f580` asks before PitchAnim
 * (D4:L479716-479718). It answers false, in its order, for the stance word `+0x174` or the stack top's posture byte
 * `+0x2b` 8 (D4:L486119); the word 9 or 10 (D4:L486122); the word or the byte 5 (D4:L486125); the word or the byte 4
 * (D4:L486128); else it walks the top's node list (`FUN_0057d4c0(top + 0x30)`, each entry's next at `+0x10`) and answers
 * bit 3 of the flag byte `+0x4a` of the LAST entry's motion (`*(entry + 4)`, D4:L486133-486134) -- false for an empty
 * list. The words (research 203 s8, the demo's `SEAL_STATE`; research 86): 4 the hang, 5 the ladder, 8 dead, 9 carrying,
 * 10 carried. The bit: the `motion.rdr` loader clears it on `NoPitchtwist` (research 201 s26, D:L131341-131396), which
 * the repository's reader carries (`./motionTable` `noPitchtwist`).
 */
export const CAN_PITCH_READING = Object.freeze({ dead: 8, carrying: 9, carried: 10, ladder: 5, hang: 4 });

/** CanPitch `r0004:0x0058d060` on the words it reads; `lastTwists` null for an empty node list. */
export function canPitch(word: number, topPosture: number, lastTwists: boolean | null): boolean {
  const R = CAN_PITCH_READING;
  if (word === R.dead || topPosture === R.dead) return false;                            // D4:L486119
  if (word === R.carrying || word === R.carried) return false;                           // D4:L486122
  if (word === R.ladder || topPosture === R.ladder) return false;                        // D4:L486125
  if (word === R.hang || topPosture === R.hang) return false;                            // D4:L486128
  return lastTwists === true;                                                            // D4:L486133-486134
}

/**
 * CAN_PITCH_STATE_READING (research 391 s14.9; reading, pending review): the walker's state as CanPitch reads it.
 * - The word: 8 for the dead (`Walker.dead`: the port's death is the one it lays in state 8, `FUN_005af590`
 *   D:L466696-466699, research 423); 4 for the hang's moves and 5 for the ladder's (`./traversal`
 *   `NOFIRE_STATE_READING`'s two lists, whose per-move state is that reading's: a test holds these to it); else the
 *   stance (0, 1, 2). Never 9 or 10: no carry is ported (LATER 494). NOT the "180" before a top mount (`turn180`; C112
 *   fold #4, re-read): r0001 `FUN_005b1c80` pushes the mount's two plays at posture byte 5 (`FUN_0057f690` D:L468218,
 *   D:L441478, D:L441480) and then the turn at byte 0 (D:L468245, the third argument into `+0x2b`: D:L446292 ->
 *   `FUN_0028dc90` D:L135204; r0004 `FUN_005b7f80` D4:L509604 the same), and no word setter (the actor's `+0x90`,
 *   `FUN_0058a6b0` D:L446814-446826) runs on that path: the push sets the word only for the ladder's slide
 *   (D:L446304-446305 -> D:L446405), a pop sets it from the revealed top's byte (`FUN_005870e0` D:L445115,
 *   D:L445147), and the turn's end asks the word 5 OR the byte 5 (`FUN_0057f7d0` D:L441515). So through the turn the
 *   word is the stance's and the top is the turn (byte 0, `seal_180` not flagged): it twists.
 * - The top's posture byte (the word its play was pushed at): 8 for the death landing `Land forward`
 *   (`seal_landforward01`: `FUN_005af590` pushes it with posture 8 before it sets the state, D:L466690-466699, research
 *   391 s2.6); for a move the word it runs in; else the stance, which never refuses.
 * - The last node's motion: the walker's top clip (`Walker.pitchTop`), its bit 3 the disc's (`NO_PITCHTWIST_TOPS_READING`).
 */
export const CAN_PITCH_STATE_READING = Object.freeze({
  hang: Object.freeze(['hang', 'hangUp', 'hangDown', 'hangDropFall']),
  ladder: Object.freeze(['ladderMount', 'ladderMountTop', 'ladder', 'ladderOffTop', 'ladderOffBottom', 'ladderSlide', 'ladderSlideLand']),
  deathLanding: 'seal_landforward01',
});

/**
 * NO_PITCHTWIST_TOPS_READING (research 391 s14.9; reading, pending review): of the clips the walker can put on its
 * stack's top (`Walker.pitchTop`: the walk's actions by `./rootTilt` `actionClipOf`, the kit's holds, the one-shots the
 * owner names -- every flinch pick and every still reload's and after-shot's clip, C112 fold #1 -- a door's push, a
 * victory dance, a traversal's clips, the ground plays), those `motion.rdr` flags `NoPitchtwist` -- `+0x4a` bit 3 clear,
 * so CanPitch refuses under them. Read off `RUN/READERC.ZAR` through `./motionTable` and held both ways against it by
 * `canPitch.test.ts` (every top in the set is flagged and every flagged top is in it; each clip's pistol twin `seal_p_*`
 * carries the same flag, so the hand does not change the answer). The ground plays (the idles and every locomotion
 * clip) and the standing jump's three, the "180", the peek's leans, the AI's two hits, the three guard hits among the
 * flinch picks and the standing and crouched pumps are not flagged: they twist.
 */
export const NO_PITCHTWIST_TOPS_READING: ReadonlySet<string> = new Set([
  // the walk's actions
  'seal_land_soft', 'seal_land_hard', 'seal_stand2crouch', 'seal_crouch2prone', 'seal_stand2prone', 'seal_landforward01',
  'seal_getupforward01', 'seal_rifle2pistol', 'seal_crouch_rifle2pistol', 'seal_prone_rifle2pistol', 'seal_fallforward01',
  'seal_fallbackwards01', 'seal_landbackwards01', 'seal_getupbackwards01', 'guard_prone_cover', 'guard_flashbang_cower',
  'guard_flashbang_cower2', 'guard_crouch_flashbang_cower', 'guard_crouch_flashbang_cower2', 'seal_rifle2launcher',
  'seal_pistol2launcher', 'seal_swaprifle',
  // the kit's holds
  'seal_throwgrenade', 'seal_tossgrenade', 'seal_crouch_throwgrenade', 'seal_prone_throwgrenade', 'seal_prone_tossgrenade',
  'seal_toss_rlean', 'seal_toss_llean', 'seal_place_claymore', 'seal_crouch_reload', 'seal_p_crouch_reload', 'seal_prone_reload',
  'seal_p_prone_reload', 'seal_put_onwall', 'seal_p_tossgrenade', 'seal_p_put_onwall',
  // a door's push
  'seal_open_door', 'seal_kickopendoor', 'seal_p_kickopendoor',
  // the victory dances
  'victory_rodeo', 'victory_macarena', 'victory_chicken', 'victory_break', 'victory_funky', 'victory_face', 'victory_backflip',
  // the traversal's clips
  'seal_stand2ladder', 'seal_climbladder', 'seal_climboffladder', 'seal_ladder2slide', 'seal_ladderslide',
  'seal_ladderslide_land', 'seal_step_up', 'seal_climbcrate', 'seal_climb_medium', 'seal_stand2hang', 'seal_hang',
  'seal_hang2climbup', 'seal_hang_jumpdown', 'seal_climb_over', 'seal_dive2prone', 'seal_prone2rlean', 'seal_prone2llean',
  'guard_dive2prone',
  // the still reloads and after-shots the owner names (`Walker.oneShotClip`; C112 fold #1)
  'seal_reload', 'seal_p_reload', 'seal_reload_shotgun', 'seal_crouch_reload_shotgun', 'seal_prone_reload_shotgun',
  'seal_prone_pump_shotgun', 'seal_reload_m203',
  // the flinches (C112 fold #1)
  'seal_flinch_rarm', 'seal_flinch_larm', 'seal_flinch_rleg', 'seal_flinch_lleg', 'seal_crouch_rflinch', 'seal_prone_rflinch',
]);

/**
 * CAN_PITCH_TOP_READING (research 391 s14.9; reading, pending review): which clip the walker takes for the last node of
 * its stack's top (`FUN_0055a4a0(actor + 0x1c0)`, r0001 `FUN_00555170`): the walk's action, else the kit's hold, else a
 * door's push, else the dance, else a traversal's clip, else the ground play of the posture (`Walker.pitchTop`). Every
 * locomotion clip of a ground play twists on the disc, so the play's last node -- whichever of its idle and moving clips
 * it is -- answers as its idle does. The one-shots the walker does not hold come from their owners by NAME
 * (`Walker.oneShotClip`; C112 fold #1, was: a bool, which fell back to the ground play and twisted): the flinch's slot --
 * the flinch's own clip or a door's push over it -- and the hand's still reload's or after-shot's clip on its life (the
 * standing `Rifle reload` `seal_reload` flagged, the pump not), the page's walk (`./walk` `oneShotTopClip`) and the room
 * (`room.ts` `watchMoves`) alike, on the command run. A clip `motion.rdr` does not name -- the peek's two lean steps,
 * `seal_llean_rstep` and `seal_rlean_rstep` -- is taken as twisting: what its motion's flag byte holds with no record at
 * the load is not read.
 */
export const CAN_PITCH_TOP_READING = 'walker-top' as const;

/**
 * WEAPON_CACHE_REFUSED_POSE_PLACEHOLDER (research 391 s14.9; C112 fold #3): the pose a REFUSED frame's cache is taken
 * from. The original's UpdateAimParams samples the POSED weapon nodes after the move (`r0004:0x005e6c20`,
 * D4:L536056-536073), so under a flagged clip -- the claymore's placing, the get-up (`Stand -> Crouch` reversed), a
 * landing, a swap, a throw, a door, a reload, a flinch -- the cached points are that clip's at its phase. The port poses
 * no clip's weapon nodes in the walker (`./weaponPoints` is a table by stance, raise weight and gait; `weaponNodesNow`
 * and `modelPointsOf` tell only which nodes the mount has), so it takes the stance's still (or gait) row: the crouch
 * gate's reach under such a clip is the still pose's (15.98 u, the plain M4A1 standing raised), not the clip's.
 * Bound: every refused frame under a flagged clip whose weapon nodes leave the still pose (all of them, by an amount not
 * measured here). Settled by posing the clip's weapon nodes (the skeleton, the clip's keys at the frame's phase, the
 * mount's bone) in the walker, page and room alike, or by the rig logging `+0x14b0` through a placing and a get-up.
 */
export const WEAPON_CACHE_REFUSED_POSE_PLACEHOLDER = 'still-table' as const;

/** What CanPitch reads of a walker: the traversal's kind, the death, the stance word, the top's clip. */
export interface CanPitchWalker { kind: string; dead: boolean; stanceWord: 0 | 1 | 2; top: string }

/** CanPitch on a walker's state (`CAN_PITCH_STATE_READING`, `NO_PITCHTWIST_TOPS_READING`, `CAN_PITCH_TOP_READING`). */
export function canPitchOf(w: CanPitchWalker): boolean {
  const S = CAN_PITCH_STATE_READING, R = CAN_PITCH_READING;
  const word = w.dead ? R.dead : S.hang.includes(w.kind) ? R.hang : S.ladder.includes(w.kind) ? R.ladder : w.stanceWord;
  const byte = w.top === S.deathLanding ? R.dead : word;
  return canPitch(word, byte, !NO_PITCHTWIST_TOPS_READING.has(w.top));
}

/** What a body's walker keeps from one game frame to the next: plain data (`structuredClone` copies it). */
export interface WeaponCacheState {
  /** `+0x14a0` / `+0x14b0` as cached at the END of the frame before: offsets from the feet, world axes. */
  aim: Vec3;
  fire: Vec3;
  /** `+0x1464`: the camera's T, cast at the end of the frame before. */
  target: Vec3;
  /** `+0x1470`, or null when bit 1 of `+0x105f` is clear (the cast hit nothing). */
  normal: Vec3 | null;
  /** `+0x1494`: last frame's T, as PrePostTick saved it (D4:L456589-456591). */
  last: Vec3;
  /** The body at the end of the frame before: where this frame's twist runs. */
  feet: Vec3;
  yawDeg: number;
  /** The `AimTwistRule` of the step that made this state, or 'seed'. */
  rule: string;
}

/** What the walker holds at THIS frame's end. */
export interface WeaponCacheInput {
  /** The slope cosine the game runs with, for the twist's wall test (`./aimTwist` `AimTargetInput.wallCos`; D4:L506378-506379). */
  wallCos: number;
  feet: Vec3;
  yawDeg: number;
  /** The look's pitch, degrees, up positive. */
  pitchDeg: number;
  /** The pose's stance. */
  posture: PoseStance;
  /** The state word `+0x174`: 2 is prone, where PitchAnim does not run (D4:L506312). */
  stanceWord: 0 | 1 | 2;
  /** The raise envelope's EASED weight. */
  weight: number;
  hand: PoseHand;
  /** The held model's `WEAP_GEO` name. */
  model: string;
  /** `+0x528` is the "launcher anim set": the twist takes the weight as 1 (`./aimTwist` `PitchAnimInput.launcherSet`). */
  launcherSet: boolean;
  /** CanPitch `r0004:0x0058d060`'s answer (`canPitchOf`): false, PitchAnim does not run this frame (D4:L479716-479718). */
  pitchAllowed: boolean;
  /** The gait; null or under `GAIT_STILL_STICK`: the still rows. */
  gait: Gait | null;
  /** The caller's world query: the first hit of the segment `from` -> `to`, or null. */
  cast: (from: Vec3, to: Vec3) => { point: Vec3; normal: Vec3 } | null;
}

const v3 = (a: readonly number[]): Vec3 => [a[0]!, a[1]!, a[2]!];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** The untwisted points and the pivots for the input's pose (body frame); null when the model has no aimpoint or firepoint. */
function poseOf(i: WeaponCacheInput): { aim: Vec3; fire: Vec3; lo: Vec3; hi: Vec3; root: Vec3 } | null {
  const pts = weaponPointsBody(i.hand, i.posture, i.weight, i.model, i.gait);
  if (!pts || !pts.aim || !pts.fire) return null;
  const p = twistPivots(i.hand, i.posture, i.weight, i.gait);
  return { aim: pts.aim, fire: pts.fire, lo: p.spinelo, hi: p.spinehi, root: p.root };
}

/** The camera's T and normal at this frame's end: the cast along the look line (the constants above). */
function lookCast(i: WeaponCacheInput, rootY: number): { target: Vec3; normal: Vec3 | null } {
  const local = localCamera(rootY, i.pitchDeg, 0);
  const k = WEAPON_CACHE_CAST_REACH_PLACEHOLDER;
  const from = v3(toWorld(i.feet, i.yawDeg, local.target));
  const to = v3(toWorld(i.feet, i.yawDeg, [local.target[0] + local.ahead[0] * k, local.target[1] + local.ahead[1] * k, local.target[2] + local.ahead[2] * k]));
  const hit = i.cast(from, to);
  return hit ? { target: v3(hit.point), normal: v3(hit.normal) } : { target: to, normal: null };
}

/**
 * The first state of a body that has none: the untwisted points at this frame's pose turned by its yaw, the target and
 * normal this frame's cast, last frame's T the same target. Null when the model has no aimpoint or firepoint node.
 */
export function seedWeaponCache(i: WeaponCacheInput): WeaponCacheState | null {
  const pose = poseOf(i);
  if (!pose) return null;
  const look = lookCast(i, pose.root[1]);
  return {
    aim: toWorldAxes(i.yawDeg, pose.aim), fire: toWorldAxes(i.yawDeg, pose.fire),
    target: look.target, normal: look.normal, last: look.target, feet: v3(i.feet), yawDeg: i.yawDeg, rule: 'seed',
  };
}

/**
 * One game frame, in the original's order: (a) this frame's untwisted points and pivots; (b) PitchAnim on them with
 * the frame before's T, last T, normal, feet, yaw (`WEAPON_CACHE_TWIST_YAW_READING`) and cached points -- only when
 * CanPitch answers (`pitchAllowed`, D4:L479716-479718; refused, nothing of PitchAnim runs: rule `'cannot-pitch'`);
 * (c) the new cache, the twisted points turned by this frame's yaw (untwisted where the twist does not run: CanPitch
 * refused, prone, no weight); (d) `+0x1494` := `+0x1464` as the twist left it (its write, else the camera's); (e) the
 * camera's T and normal for the next frame, cast along this frame's look. Null when the model has no aimpoint or
 * firepoint node.
 */
export function stepWeaponCache(prev: WeaponCacheState, i: WeaponCacheInput): WeaponCacheState | null {
  const pose = poseOf(i);                                                                   // (a)
  if (!pose) return null;
  if (!i.pitchAllowed) {                                                                    // D4:L479716-479718: no PitchAnim
    const look = lookCast(i, pose.root[1]);
    return {
      // D4:L456595: the untwisted pose -- the still or gait row, not the clip's posed nodes (`WEAPON_CACHE_REFUSED_POSE_PLACEHOLDER`)
      aim: toWorldAxes(i.yawDeg, pose.aim), fire: toWorldAxes(i.yawDeg, pose.fire),
      target: look.target, normal: look.normal, last: v3(prev.target),                      // D4:L456589-456591: the camera's
      feet: v3(i.feet), yawDeg: i.yawDeg, rule: 'cannot-pitch',
    };
  }
  const { bodyQuat, bodyBack } = yawBody(prev.yawDeg);
  const p = (i.pitchDeg * Math.PI) / 180;
  const r = aimTwist({                                                                      // (b) D4:L506208-506525
    stanceWord: i.stanceWord, weight: i.weight, launcherSet: i.launcherSet,
    controller: WEAPON_CACHE_CONTROLLER_READING, aimValid: true, goal: [0, Math.sin(p), -Math.cos(p)], wallCos: i.wallCos,
    aimOrigin: add(prev.feet, prev.aim), firepointNode: true, bodyQuat, bodyBack,
    target: prev.target, last: prev.last, normal: prev.normal, feet: prev.feet, root: pose.root, fireOffset: prev.fire,
    pivots: { lo: pose.lo, hi: pose.hi }, points: { aim: pose.aim, fire: pose.fire },
  });
  const twisted = r.gate === 'twist';
  const aim = toWorldAxes(i.yawDeg, twisted ? r.aim : pose.aim);                            // (c) D4:L456595
  const fire = toWorldAxes(i.yawDeg, twisted ? r.fire : pose.fire);
  const last = v3(r.write ?? prev.target);                                                  // (d) D4:L456589-456591
  const look = lookCast(i, pose.root[1]);                                                   // (e)
  const rule: AimTwistRule = r.rule;
  return { aim, fire, target: look.target, normal: look.normal, last, feet: v3(i.feet), yawDeg: i.yawDeg, rule };
}
