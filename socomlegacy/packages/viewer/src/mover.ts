import {
  ALL_LAYERS, buildGrid, cellAt, regionMask, isCameraSurface, isWallSurface, materialTable, modelGate, polygonNormal, probeGround, ringCells, segmentHits, selectFloor, surfaceWord, surfaceMaterial, upNormal,
  GameFrameAccumulator, GAME_FRAME_DT, SEAL_LOCOMOTION, SEAL_TUNING, DEFAULT_SIDEARM, DEFAULT_WEAPON,
  type CollisionObject, type CollisionOwner, type SegmentHit as SegmentHitOf, type MotionClip, type Grid, type GridParams, type Hit, type WorldPoly,
} from '@s2u/scene';
import { R0004_NODE_NAME_PREFIX } from '@s2u/scene';
import type { GroundWish, Pose } from './camera';
import { airBands, oneShotSeconds, SEAL_ANIMS } from './locomotion';
import { landingKind, sealTuning, type LandingKind } from './physics';
import { SLIDE_DISC_SURFACE_KIND, SLIDE_SPAN_MIN, slideFloorSearch, slideSpanOf, steepGroundFrame } from './steepSlide';
import type { TraversalPose } from './animator';
import type { GateTop } from './net/actionGate';
import { SCOPE_SLOW } from './zoom';
import { wrapYaw } from './yaw';
import { PRONE_HEIGHT } from './stature';
import { AI_ONLINE_LANDING_CLASS, DIVE_LANDING_SPEED_FACTOR } from './net/damage';
import { OrderedBoundsIndex } from './orderedBoundsIndex';
import { contactSlide, type OtherBody } from './pushApart';
import { CLIMBABLE, CORNER_DOT, footStepOffset } from './climb';
import { weaponLineLengthOf, WEAPON_LINE_NO_FIREPOINT, WEAPON_LINE_ONE_SIDED_READING } from './weaponLine';
import { weaponLinePush } from './weaponLinePush';
import { easeF32 } from './weaponRaise';
import { canPitchOf, seedWeaponCache, stepWeaponCache, type WeaponCacheInput, type WeaponCacheState } from './weaponCache';
import { modelPointsOf } from './weaponPoints';
import { FootPlant, TURN_IN_PLACE } from './footPlant';
import {
  actionClipOf, GROUND_PLAY_PHASE, groundClipOf, oneShotPhase, PRONE_TILT_EASE_BASIS_READING, rootTiltStart, rotateByQuat, stepRootTilt,
  tiltWindowOf, traversalPhase, worldToBody, type RootTiltState, type TiltQuat, type TiltTop,
} from './rootTilt';

/** AI body correction after hull resolution and before floor selection (research334 section 5). */
type GroundCorrection = (feet: readonly [number, number, number]) => readonly [number, number, number];

/**
 * Walk mode (web sprint 1, W1.4; web sprint 2, W2.2b): a mover that stands on the floor the engine's probe finds,
 * slides along the walls research 24 names, runs at the game's speeds, crouches, goes prone and falls.
 *
 * - **The tick.** `CGame::Tick` (`FUN_001E7040`) runs once per 30 Hz game frame, `GAME_FRAME_DT` = 525/15734 s
 *   (research 180 §0, which retired research 71 §1.5's 60 Hz); the port's mover keeps a 60 Hz tick as transport (PF.R8,
 *   research 208). The mover steps on that clock from a fixed-step accumulator the page feeds real time into, so it takes the same
 *   steps at 30 fps and at 240 fps; the eye is drawn between the last two steps (`eye`).
 * - **The speed: the law, as read from the decompilation (W2.2b step 1 and its review).** Each actor tick
 *   (`dt = actor+0x2e0`) `FUN_005af930` puts the pad in `actor+0x244` (lateral, controller.rdr's `Strafe`) and
 *   `actor+0x240` (forward, `MoveLong`) -- the move stick as the pad reader leaves it (`./moveStick`: 0.3 dead per
 *   axis, rescaled, x sqrt 2, each axis clamped and the pair never put in the unit disc; the keys a full axis each, so
 *   W+D is (1, 1); web research 88 section 3) -- and `FUN_005870e0` (decomp 445164-445169) runs the ground state by the
 *   stance at `actor+0x174`: 0 -> `FUN_00586570` (stand), 1 -> `FUN_00584c60` (crouch), 2 -> `FUN_005845c0`
 *   (prone). `FUN_00586f00` calls a stick within 0.03 of rest (`DAT_003f3428`) idle: no locomotion, the stop is
 *   at once whatever the stick was.
 *
 *   ```
 *   FUN_00586c10(stick)    the throttle ramp, per axis, against last tick's (actor+0x248/0x24c):
 *     lo, hi = lower/upper_x_accel (lateral) or lower/upper_z_accel (forward)     DAT_0044c294..2a0 = 2, 5
 *     limit  = lo + (hi - lo) * (1 - (1 - |target|)^8)                            per second, in stick units
 *     if |target - prev| / dt > limit:  target = prev +- limit * dt
 *     if |prev| > 0.9 and |raw - prev| / dt > 9   (lateral: 0.78, 7.8):  target = raw, the clip blend reset to
 *       0.2 s (FUN_0028e3e0 on actor+0x170)
 *     (the port: the ramp every tick, the snap judged from the last game frame's value: `Walker.throttle`, R8.1)
 *   FUN_00583350(lateral, forward)  -> m = min(1, |stick|) with forward = 0 when |forward| <= 0.03;
 *     w = asin(|lateral| / |stick|) * 2/pi (0 ahead .. 1 abeam); DAT_0064fc80 = 1 / sqrt(w^2 + (1 - w)^2)
 *   FUN_005858a0(lateral, forward)  -> the direction class actor+0x1338: 1 forward, 3 back, 0 right, 2 left, by the
 *     dominant axis (|a / b| > 0.839), in the diagonal band between by quadrant and the last class (hysteresis)
 *   FUN_0058bdf0(m, weight, set)    -> m x 100 x max_velocity (cm/s) picks the set's clip(s) by transition_speed_A..B
 *   FUN_0057a330                    -> velocity actor+0x2c = the clips' root motion (FUN_0028c250), scaled by
 *                                      DAT_0064fc80 in FUN_00309180
 *
 *   STAND  FUN_00586570: stick at rest -> no ramp (the raw 0 is kept); else FUN_00586c10, then FUN_00583030:
 *          the forward set (+0x60, back +0x90 reversed) at m with weight 1 - w when |forward| > 0.03 and w < 1,
 *          the strafe set (+0xf0 right, +0xc0 left) at m with weight w when |lateral| > 0.03 and w > 0,
 *          renormalised by DAT_0064fc80
 *   CROUCH FUN_00584c60: FUN_005858a0 on the raw stick; then
 *          |stick| x 14.8 >= 12.4 (0.838 of a stick) and the root under 9 (the stance test) -> FUN_0057efe0's
 *            headroom ray (from the hips + 2 up to the feet + 19): clear -> state 2 and FUN_00583030, the STANDING
 *            run sets and blend -- the SEAL stands and runs; the stance word stays crouch, so under 0.838 it is back
 *            to the crouch walk
 *          else: stick x 14 / (|stick| x 14.8) (magnitude 0.946 whatever the push), FUN_00586c10, FUN_00582d10:
 *            ONE set by the class (+0x120 forward, +0x150 back and +0x180 left played at -m, +0x1b0 right) at
 *            weight 1, no blend -- 0.946 x 14.8 = 14.0 ahead, x 13.5 back, x 15 aside
 *   PRONE  FUN_005845c0 -> FUN_00583500: no FUN_00586c10 at all; the class keeps one axis (1/3 forward, 0/2
 *          lateral) and zeroes the other; the crawl (forward, reversed backward) or the prone strafe plays at that
 *          axis's |value|, so the speed is max(|x|, |z|) x the band on the first tick
 *   ```
 *
 *   So the velocity is `m x max_velocity` of the clip the class or the blend picks (`READERC.ZAR/motion.rdr`, at
 *   `MetersPerUnit` 0.1: 65 forward, 37 back, research 25 section 0's (0, 0, -65) and (0, 0, +37)); the ramp is the
 *   stick's, not the speed's: 0 to full in 1 / 5 s, 90 % on tick 11 (0.18 s). `fb_accel` / `lr_accel`
 *   (`DAT_0044c360/364`, `dynamics.rdr` 0.01) and `throt_exp` have no reader in the decompilation besides the
 *   static initialiser `FUN_00400870` and the loader: they do not shape the SEAL's walk. The slope and water
 *   slow-down `FUN_005b56c0` (`DAT_0044c358/35c`) is modelled: the driver's `stickScale` (`./traversal`) scales the
 *   stick before the ramp, as `FUN_00586570` D:L444865-444866 orders them. Not modelled: the root motion's shape within a stride
 *   (the snap's 0.2 s cross-fade is modelled: `throttleSnaps`, `Walker.stickSnaps`). ~~One consequence is kept as read: `FUN_00582d10` calls `FUN_00583350`, whose
 *   `DAT_0064fc80` then scales the crouch walk's single set, so a crouch diagonal runs 1 / sqrt(w^2 + (1 - w)^2)
 *   faster along its class's axis (19.8 at 45 degrees).~~ *Superseded 2026-11-02 (MOVE-4, research 80 section 6g):*
 *   `FUN_0057a330` (D:L438911-438956) splits the class clip's root velocity, w to x and 1 - w to z, before
 *   `DAT_0064fc80` scales it (D:L438985) -- the band's speed along atan2(w, 1 - w) (capture: 45 degrees at 45). Ported
 *   in SEPARATE, and since H392 (the owner, 2026-11-14: "Always the original's") in COMBINED and the bots too. Research 18 section 3.13's 0.9 s "lead" and its average of
 *   40 are the orbit camera trailing the actor on our recomp at 18.7 frames a second, not this ramp. [reading of
 *   the decompilation; W2.2c measures it on the console, W2.R7]
 * - **Stances.** A tap of `C` toggles stand and crouch (prone to crouch), a hold goes prone (owner, 2026-09-29; the
 *   touch button cycles stand, crouch, prone; nothing on Ctrl -- `camera.ts` says why); each
 *   has its bands, its body column and its skeleton root height (`STANCE`). `Walker.posture` is the body in use:
 *   `stand` while a crouch runs at full stick.
 * - **The floor.** After each sub-step `probeGround` at the new (x, z) and `selectFloor` from the origin (below) with
 *   the feet at y (research 23 section 1.1-1.2, research 24 section 2). The pick is the floor stood on, up to 20 over
 *   the feet (`FUN_005b5d40`); no rise is compared with `step_height` 6.5 -- a face taller than 6.5 is met by the low
 *   probe line as a wall (`wallProbeHeights`), the original's segment query lifted by `step_height` (issue #111,
 *   research 217 s2.6, research 86 s6.5). One steeper than `max_slope` 50 degrees is not refused either (LATER 590,
 *   closed, research 217 s2.7): the segments at `step_height` stop a steep face they meet (`FUN_0054aa30` D:L415167),
 *   and on the ground it slides (`./steepSlide`, research 201 §3); one less than
 *   `ground_touch_distance` 8 under the feet is stepped down to (`READERC.ZAR/dynamics.rdr`,
 *   reCOM `zCharacter/char_dyn.cpp:17-20`; research 17 section 8's `+0x14..+0x1c`), 8 or more taken off from (r0004
 *   D4:L497305's `<=`). No floor, and the step is refused.
 *   The origin is y + the probe's lift (`Walker.probeLift`, PROBE-ORIGIN, LATER 785): r0004's floored root,
 *   max(the skeleton root's height, 11.48 standing / 5.0 crouched / 0 prone) -- 11.48 standing, 5.504 crouched, so a
 *   standing body's window reaches the feet + 12.48 (the r0004 origin trace; research 80 s7). The origin is one per
 *   tick (`FUN_005b0840` computes it, `FUN_005b5d40` selects with it), so the spawn and the airborne probes take it too.
 * - **The fall.** Further than 8 down, the mover is airborne. `FUN_0059b440` integrates it: the fall speed
 *   `actor+0x133c += g x dt`, then the height `actor+0x2e4 -= speed x dt` (as here: `vy -= g x dt`, `y += vy x dt`),
 *   with `g` the table's `0x44c250 +0x00` -- the static default `0x42c43333` = 98.1 (1 g in units), overwritten
 *   with `dynamics.rdr`'s 235 by the loader `FUN_0059ba80`, so units a second squared and the SEAL falls at 2.4 g.
 *   `g x 0.8` applies only in the `Ladderslide` state (`DAT_003def50`, the string at `0x6620c8`), not a walk-off or
 *   a landing: not modelled. The horizontal velocity is held as it left the edge (no air control: the stick-driven
 *   velocity with `FUN_00586c10` in `FUN_0057a330` runs only in the `Jump` state, `DAT_003deae8` = "Jump" at
 *   `0x661510`), until the probe's floor is met. A 42-unit drop (Frostfire's decks, research 24 section 7 item 4)
 *   takes sqrt(2 x 42 / 235) = 0.60 s.
 * - **The walls.** Research 24 section 2 step 3: a polygon with bit 1 set, bit 18 clear and `|n_y| < 0.7`, met by
 *   the body's column (y + 6 to y + 20 standing) at radius 3.5 (W1.R2); the mover is pushed out along the wall
 *   until it is 3.5 from it, and keeps the part of its step that runs along it. The game's movement collision is
 *   not decompiled -- that walls stop the mover is research 24's inference from the 3c trails, which stand off wall
 *   planes at 4.4-5.8 (section 4.1).
 * - **The view (W2.1, W2.R1).** The game's third-person camera (`playerCamera.ts`): its target `rootY + ramp` over
 *   the feet at the posture's root, its eye behind and over, the pass against the hull, a tick at a time after the
 *   mover's and drawn between ticks; zoomed, the view from the head (`scopeEyeHeight`): first person, the night vision,
 *   the binoculars and the scope (`./zoom`; first person was ruled out on 2026-09-29 and restored by the owner on
 *   2026-10-01, R5). The mouse turns the body's
 *   yaw and the camera's pitch (`camera.ts`). Sprint 1's eye 15.4 (`EYE_HEIGHT`, W1.R2) is retired as a view; it
 *   stays the height a pose drops the mover from.
 * - **The jump** (socomlegacy/docs/research/80-the-jump.md, read from the decompilation). `FUN_0057e1b0` (decomp
 *   440776-440867) takes the press when the SEAL is on walkable ground (`actor+0x1348` >= cos `max_slope`), not prone
 *   (`FUN_005b4340(.., 0xb)` refuses stance 2), and not within 0.4 s (`actor+0x135c`) of a running jump's take-off or
 *   of a landing. **At 15 units a second or more** (speed^2 >= 225) it is the **running jump**: the `Jump launch` action
 *   (`seal_runningjump_launch`), the take-off's world velocity kept at `actor+0x1350..0x1358` and carried through the
 *   air with no stick (`FUN_0054d9a0`, 416501-416555), and `actor+0x1364 = jump_factor x gravity x -0.4` -- -79.9 --
 *   written into the fall speed 0.1 s later (`actor+0x1360`, `FUN_005af930`): an impulse of **79.9 units a second up**
 *   under the 235 fall. The air steps at the 30 Hz game frame (PF-03, PF.R8; research 208 section 3): the wind-up's
 *   two frames sink the feet 0.785, the impulse lands on the third, and the feet top 11.485 over the floor (12.270 over
 *   the sunk feet) and land on frame 22 (0.734 s; the port's 60 Hz tick 45, 0.75 s). **Under 15** it is
 *   the **standing jump**: the `Jump` action (`seal_jump`, 0.99 s), and the feet never leave the floor -- the height
 *   comes from the clip only for `UseVelY` motions (`FUN_0059afd0`, 456328-456466), and `seal_jump` is none: the rise
 *   is the skeleton root's, 10.5 to 15.1 over the feet, and the game's camera follows that root. While it plays the
 *   stick drives the SEAL at each set's top speed (`FUN_0057a330` 438955-438985, the only air control: 65 ahead, 37
 *   back, 65 aside standing, 20 crouched; kept by OT.R108 over r0004's forward-only R4B-12). **Landing**
 *   (`FUN_005af590`, 466641-466728): over `land_hard_fall_rate` 115
 *   the `Jump land hard` action (`seal_land_hard`, 0.9 s); else, with the stick at rest or the last airborne tick's
 *   velocity under 20 (`actor+0x38`, the fall included: `FUN_005483d0` decomp 413963), `Jump land` (`seal_land_soft`,
 *   0.63 s); else no clip, the run going on from the stick at once (the ramp skipped: `actor+0x248 = +0x244`). Through a
 *   landing clip the carried velocity runs down at 150 a second squared (`FUN_0054d9a0`). A walk-off plays the
 *   in-air clip (`Jump fall`, `FUN_0057e050`) and lands by the same rule.
 * - **The stance changes** (`FUN_005817d0`, `FUN_00581c10`, `FUN_00581540`, decomp 442170-442660): standing to crouch
 *   plays `Stand -> Crouch` (0.60 s) unless moving over 10 a second; crouch to stand the same clip backwards unless
 *   moving over 10; to prone `Stand -> Prone` (0.95 s) or `Crouch -> Prone` (0.85 s), and out of prone those backwards.
 *   The ground state does not run while a transition plays (`FUN_005870e0` runs it only on a locomotion action) [reading].
 */

/**
 * Seconds per tick: the port's 60 Hz transport and simulation tick (the command stream's `TICK_HZ`), not the game's
 * frame. The original ticks once per 30 Hz frame, `GAME_FRAME_DT` = 525/15734 s (`@s2u/scene`; research 180 §0 retired
 * research 71 §1.5's 60 Hz); under PF.R8 this tick stays as transport and a per-frame constant runs once per
 * `GAME_FRAME_DT` through `GameFrameAccumulator` (research 208).
 */
/**
 * READING (named; LATER 1349, B-90; research 251 s7; reading, pending review): a landing forces the stance to STAND and
 * keeps the stance held before it as the request (`'stand'`). The landing function (r0004 0x5b52b0, r0001 `FUN_005af590`
 * D:L466641-466728) calls the stance writer (the actor's `+0x90`) with 0 on every landing past its opening gate -- soft,
 * hard, the hits, the run-on landing with no clip (0x5b54d8-0x5b54e4; the class-3 one 0x5b54f0-0x5b5500) -- and leaves
 * the request byte `+0x374` alone; the per-tick applier (r0004 0x557f20, `FUN_00552d60`) asks the gate (0x558080,
 * `FUN_00552ec0`) for it every tick and takes it once the body is free. The dive's landing (0x585900) writes no stance.
 * Measured on r0004 by capture B90-PC4 (Shadow PC 4; sha256 e2a315aa...6761cafe; recounted by a fresh reader, the build
 * accepted with a caveat): prone hands-off 20 game frames standing, then prone; prone with the stick held 2 frames; crouched
 * hands-off 20 frames (5/5 each). A knock's landing does not reach 0x5b52b0 (0x5b5a64-0x5b5be4 -> 0x585a80). Unread: the
 * landing function's opening gate (the globals at r0004 0x442ff8 and 0x45d481; the 1349 review's F6). *Was:* the landing
 * kept the stance.
 */
export const LANDING_STANCE_READING = 'stand' as const;

/**
 * READING (named; LATER 1349 vs LATER 873, research 251 s7; reading, pending review): a landing that pushes NO clip keeps
 * the stance (`'kept'`). The landing (r0004 0x5b52b0) writes stance 0 on that path too, but later in the same call of the
 * ground driver (0x556050) the chooser (0x58c710 with 0, at 0x556a1c) rewrites the stance from the top record's state
 * byte; with no clip pushed the top is the record the body jumped or fell from, so the frame ends in its stance (a run
 * record's state byte 1 for a crouch: inferred, medium -- the table at 0x65d140, entry 1, would read it). The applier's task
 * runs before the landing's in a frame (scheduler keys 1.0 and 4.6), so the 0 is never seen between frames: LATER 873's
 * rows (`l873-crouchjump`, sha256 c5cb12bcd659...) show posture 1 in every read from the frame the airborne bit clears
 * (3 of 3). A second reader of the settling read confirmed it (its F1 corrected the mechanism from a re-take to the
 * chooser). Outside this reading: the ladder SLIDE's exit, the landing function's second caller (0x5540f0, from the
 * actor table's slot +0x28 = 0x668b48) runs at the tail of 0x556050 (0x55702c-0x557030), AFTER the chooser, so a clipless
 * slide exit ends its frame at stance 0 and the stance returns the next frame; the port's slide exit keeps the stance
 * (the 1349 delta's D1; LATER 1379; not built). Unread, not built (its D5; LATER 1380): the landing skips the clip's push when `+0xeac` is set
 * (0x5b5470), and the original's stick test sums both axes' squares against 0.03^2 (0x5b5418-0x5b5438) where the port
 * tests each axis (`idle`), the two differing between 0.021 and 0.03 on both axes.
 * *Was* (eac123fa02): stand on every landing, then the request re-taken on the landing's tick.
 */
export const LANDING_NO_CLIP_STANCE_READING = 'kept' as const;

export const TICK = 1 / 60;
/**
 * Sprint 1's eye over the feet (W1.R2): no longer a view (W2.1 retired it: W2.R1), the height `setCamera` and the
 * spawn drop the mover from, and `Walker.eye`'s.
 */
export const EYE_HEIGHT = 15.4;
/**
 * The body's radius against walls standing and crouched (W1.R2; research 24 section 2 step 3, section 4.1): the size
 * class's 3.5 (`FUN_0054aa30` D:L415110-415133); the walls read `WALL_PROBE_READING` (PF-16), prone 8.0 along the travel.
 */
export const BODY_RADIUS = 3.5;
/** FUN_0054aa30 D:L415166/416025-416044; FUN_005483d0 D:L413432/413538, RAM0x44c268. */
export const AI_HULL_READING = { ahead: 1.4, still: 0.0005, slope: 0.6427876353263855 } as const;
/**
 * R0004-MOVER row 7, Codex C86 (3) (reading, pending review; research 334 s3 and s9): the sides the AI's centre line
 * (`Walker.glideAi`) meets a polygon of a node the r0004 map patch ADDS (an owner path holding `R0004_NODE_NAME_PREFIX`).
 * `'one-sided'` (built): the 105 nodes of `r0004MapPatchTable.ts` are added by 76 export functions, which hold exactly 105
 * calls of the node constructor `FUN_003343d0` -- one a node -- and the constructor clears `+0x80` bit 1
 * (D4:L236898-236899). The patch's eleven stores to `+0x80` are five bit-0 clears (MP1, D4:L186515-186531), four
 * whole-byte copies between level nodes (MP51, D4:L183837-183945), one more (MP62's di2 from di3, `FUN_002db3d0`
 * D4:L185700) and g14_5's byte copied onto itself (D4:L185495): none sets bit 1 on a node the patch adds. So
 * `FUN_002eff40` gives the node the side word 0x20 (D4:L195766-195773). The fresh review of 520cb5dadd read the node
 * vtable's +0x40 (`FUN_003357d0`) and +0x18 `AddChild` (`FUN_003334e0`, called at MP82's D4:L190790-190791) and their
 * callees three calls deep: no `+0x80` store. Patch nodes are built directly, never instanced, so research 382 s8's
 * instance copy never reaches them. `'two-sided'`: the alternative left open only by a bit-1 writer not of the
 * `& 0xfd | 2` form. [reading: settled by an r0004 capture -- the MP82 VIP walked into `r0004@0x2e7850` from
 * (2066, 27.54, 1370) heading -z, held or dropped, or a RAM read of that node's `+0x80` byte after the load]
 */
export const AI_LINE_PATCH_NODE_SIDES_READING = 'one-sided' as 'one-sided' | 'two-sided';
/** Whether an owner's path is a node the r0004 map patch added (`applyR0004MapPatch` names them `r0004@<pc>`). */
const isPatchNodePath = (path: string): boolean => path.split('/').some((seg) => seg.startsWith(R0004_NODE_NAME_PREFIX));

/**
 * No step moves further than this at once, so a wall 3.5 away cannot be stepped through at any speed. LATER 1148: the walk's
 * own ground tick on the segment arm (`WALL_BODY_READING` 'segments') does not split its move by it -- the walls are met
 * once on the tick's move (`resolveSegments`) and the floor at the frame's end (`GROUND_FLOOR_PROBE_READING` 'frame-end').
 * It still splits the air's move, the AI's corrected move, a `glide` (a move outside the walk's tick) and the disc arm's
 * whole move, where each part is slid (`slide`) and refused over no floor (`step`): the disc arm keeps the sub-step floor
 * rule, a third deviation from the frame's one probe (research 444 s9; the review of 42550490c1, finding 11).
 */
const MAX_SUBSTEP = 1;
/**
 * LATER 1148 (research 444 s2, s5, s9): when the ground walk tests its floor. `'frame-end'` (built): once a game frame,
 * on the tick that ends it (`throttleFrameEnds` of the tick's number, the throttle's frames), at the position the frame's
 * whole step reached -- `FUN_005483d0` takes the frame's displacement in one add (D:L413918) and `FUN_005b0840` probes
 * once from `+0xf54` (D:L467215-467256), read by `FUN_005b0420` (D:L467055-467103) with no lower bound on the pick
 * (`FUN_005b5d40` D:L470233-470274). A hit is taken (`groundEndpoint`) and becomes the last hit; a miss puts the body back
 * at the last hit (`GROUND_PUT_BACK_READING`), keeps the speed (`GROUND_SPEED_KEPT_READING`) and counts toward the retry
 * (`GROUND_RETRY_REFUSALS_READING`). The tick between two frame ends (the port's 60 Hz tick, `GROUND_WALLS_PER_TICK_READING`)
 * goes no further than the frame's move: over a floor it takes its move and the floor's y (never a take-off), over none it
 * holds its move for the frame's end (`GROUND_FRAME_TICKS_READING`) and the body stays -- the original makes one move a
 * frame, the walls only shortening it, and stands nowhere no frame's move ends (the census's three walls met from behind
 * their normals at 42550490c1, each walked through on such a tick). Relay-1's rows on r0004 (MP72 b2_wc07's top; bugs/P10-crossroads-rows-read.md after its fresh review): the run
 * leaves, the walk at z 1269 is held, the walk at z 1220 walks off. `'sub-step'`: the old rule, each `MAX_SUBSTEP` part
 * refused over no floor, which held a run at a floorless strip wider than 0.54 (MP72's wedge). The AI's seam (`move`'s
 * `correct`) keeps its own single end probe. [reading, pending review]
 */
export const GROUND_FLOOR_PROBE_READING = 'frame-end' as 'frame-end' | 'sub-step';
/**
 * LATER 1148, THE RETRY CYCLE (research 444 s9): after `refused` game frames refused in a row, ONE idle frame (no move, the
 * ground state idle, the ramped stick back to rest), and the speed ramp restarts from rest; a few refusals (the run's three)
 * leave the ramp going on. The rows: held 17-18 updates before the idle row (`measured`) -- top-walk-stand-1 17 and
 * narrow-walk-1 18 refused updates, each then one idle row (action 1) and the ramp from 0.36 again. top-walk-2's 11, ended
 * by a half-step and no idle row, is its own case (`GROUND_HALF_STEP_READING`), not the retry. What sets the count is not
 * read; built at narrow-walk-1's 18. [reading: the range measured, the count's source unread]
 */
export const GROUND_RETRY_REFUSALS_READING = { refused: 18, measured: [17, 18] } as const;
/**
 * LATER 1148 (research 444 s9; the review of 42550490c1, finding 9): top-walk-2 was held 11 updates and moved on by a
 * 16.7 ms half-step, with no idle row -- a way off a hold the port does not model (what makes the half-step is unread).
 * [reading: measured once in the rows, unmodelled]
 */
export const GROUND_HALF_STEP_READING = 'unmodelled' as 'unmodelled';
/**
 * LATER 1148 (research 444 s9; the review of 42550490c1, finding 9): the first frame's step from rest -- after the retry's
 * restart, or from a placing -- is the original's 0.36 u at the walk (the rows, narrow-walk-1..3: 0.358-0.359), the port's
 * about 0.27 u (0.268 numbered from 2, crossroadsWallTop's z 1220 walk): the port's stick ramp (`throttleRamp`) reaches
 * less in its first frame. A named difference, not tuned. [reading: the rows' step measured, the port's ramp its own]
 */
export const GROUND_FIRST_STEP_READING = { original: 0.358, port: 0.268 } as const;
/**
 * LATER 1148 (research 444 s9; the review of 42550490c1, finding 5): a ground frame whose move ends over no floor is put
 * back whole (`FUN_005b0420` D:L467091-467103); the port's old retry of a refused step as its part along x, then along z
 * (`step`), which slid a body pressed diagonally into a floorless edge along it, is not on the walk's ground tick: such a
 * body stops dead at the edge (walk.test). [reading, pending review]
 */
export const GROUND_AXIS_RETRY_READING = 'none' as 'none';
/**
 * LATER 1148 (research 444 s9, finding 2): a refused frame's put-back goes to the LAST HIT's point (`+0x400..+0x408`, the
 * hit record's, D:L467123-467143; `FUN_003157d0` D:L467099, y included), which the port stores at each frame end's hit. The
 * hit's point is the probe column, here the feet: the root offset's x/z (D:L467221-467251) is taken as 0. [reading]
 */
export const GROUND_PUT_BACK_READING = 'last-hit' as 'last-hit';
/**
 * LATER 1148 (research 444 s9, finding 5): what keeps the speed through a refused frame is not shown (`+0x2c` is the clip's
 * every frame, D:L438910, D:L438985; the miss branch D:L467091-467103 writes neither it nor the animation; the vtable
 * `+0x10` at D:L467100 not followed). No carrier is invented: the port's velocity and ramped stick go on through the
 * put-back, only the slope slide stopped (`+0x1340` zeroed). [reading]
 */
export const GROUND_SPEED_KEPT_READING = 'port-velocity' as 'port-velocity';
/**
 * LATER 1148 (research 444 s9, finding 6; a declared deviation of the 60 Hz tick, MISSION R8): a game frame is 2.002 ticks,
 * so about one in 500 spans 3 ticks (and the first after a placing, `GROUND_FRAME_TICKS_READING`) and its step is three
 * ticks' move; and the walls are met on each tick's move (`resolveSegments`), not once on the frame's displacement
 * (D:L413409-413900). The in-between tick's x/z is taken only over a floor; over none its move waits for the frame's end
 * (`GROUND_FRAME_TICKS_READING`). A tick with a move held runs the walls on the held move and its own together, as ONE
 * move from the body (the re-review of e9d8e8c0ee, finding 1; the main controller's ruling: the original's one move a
 * frame, the walls only shortening it, `FUN_005483d0` D:L413918), so no tick takes the body further than the frame's
 * wall-shortened move; with nothing held a tick's walls are its own move's. [reading]
 *
 * LATER 1194 (the main controller's ruling (a), 2026-11-18): `'per-frame'` (built) -- the walls are met once a game frame
 * on the frame's move FROM THE FRAME'S START, as the original casts them: its segment ends at the feet + 1.1 x 1.4 r along
 * the move plus the whole frame displacement `+0xf44` (`FUN_0054aa30` D:L415157-415166, D:L415395-415402), and a deepest
 * hit over 1 with more than two hits puts the body back at the tick's start with the displacement zeroed (`FUN_005483d0`
 * D:L413598-413609). Cast on a tick's move the segments are a tick's move (1.08 at the run) short of the original's, so the
 * jam's depth is almost never reached and the ordinary slide keeps the move's tangential part: MP81's steel crate slid
 * 6.8 u/s along the far wall where the original holds (r0004 rig rows, 2 trials; the rows fit a frame ramp of 0.3605 k at
 * frame k, the frame that meets the wall 1.15 deep with three hits). On the frame-end tick the frame's raw moves (every
 * tick's, taken or held) are met as one move from the frame's start; on a tick between two frame ends the frame's move
 * is predicted (this tick's move continued to the frame's end, `GROUND_FRAME_TICKS_READING`'s prediction), met from the
 * frame's start, and the tick shows its share of it -- so no tick shows a slide the frame end takes back. A tick whose
 * frame move meets no wall takes its own move exactly as `'per-tick'` (the floors' rules unchanged). `'per-tick'`: the
 * walls on the tick's move from the body, the port before LATER 1194. [reading, pending review; owed: the census, the bot
 * soak and every wall-slide file on a box (the ruling's (b))]
 * THE SEPARATION LOOK (relay-2, PC 2, 2026-11-18; r0004, standing, 5 trials, the predictions sealed before): from 1.5 u
 * back the original jams at x 1487.86 as predicted; from 3.0 u back its approach ends at x 1486.36 as predicted (the 30 Hz
 * ramp, 0.3605 k) and it SLIDES along the far wall at 65 x the run's tangent (5.17 u/s at yaw -85.4), as predicted -- for
 * about 0.25 s, until a HALF-LENGTH game frame (16.7 ms on the rows' game clock) moves it half a frame (x +1.08): its
 * shorter segments meet no wall, and every full frame after it jams (1.44 deep). The port has no such frame: from that
 * start it slides on along the wall. A MISS, named: the original's frame time varies (`GROUND_HALF_STEP_READING`, LATER
 * 1052) -- about one half-length frame every 2-3 s in the PCSX2 rows -- and the same half frames make the hold's z creep
 * (one half frame's tangent, ~0.08, every ~1.6 s). Whether a console shows them as PCSX2 does is unknown.
 */
export const GROUND_WALLS_PER_TICK_READING = 'per-frame' as 'per-frame' | 'per-tick';
/**
 * LATER 1713 (AIR-WALLS-PER-FRAME; the air twin of LATER 1194, under the owner's "Yes on walls", H502): `'per-frame'` --
 * in the air the walls are met once a game frame, on the frame's move FROM THE FRAME'S START, as on the ground
 * (`GROUND_WALLS_PER_TICK_READING`): the original makes one displacement a frame (`FUN_0054d9a0` D:L416501-416530) and
 * its take-off frame builds that move from the UNCUT carry, which the three-hit jam puts back (r0004 D4:L453837-453846);
 * the carry is cut into the face once, by that frame's hits, so the pop along the face's normal comes on air frame 2
 * (the mirrored side line, D:L415790-415817; D4:L453784-453788, D4:L453847-453849). The frame-end tick meets the frame's
 * asked moves summed; a tick between two frame ends meets them continued to the frame's end, from the frame's start,
 * and shows its share, with the contact not stored and the carry left uncut (the cut is the frame's). A tick whose frame
 * move meets no wall takes its own move, exactly as `'per-tick'`. `'per-tick'`: each 60 Hz tick's move from the body,
 * the port before LATER 1713 (it popped on air tick 2, inside game frame 1). [reading, pending review: atlas-parity's
 * follow-up read w-later690-followup/reading.md sha256 42b5c4db53c5ad778ef22785365081dc9407bc706cd8a0d0d3ea6a57ff02f752;
 * held by viewer `test/m51DitchBlock.disc.test.ts`'s two LATER 1713 tests (r0004 ditch capture ditch-c1-t1)]
 */
export const AIR_WALLS_PER_TICK_READING = 'per-frame' as 'per-frame' | 'per-tick';
/**
 * LATER 1713 (the Codex second read's F3 and the Fable review's F2, 2026-11-29): `'frame-dt'` -- at
 * `AIR_WALLS_PER_TICK_READING` 'per-frame' the air frame's walls are cast on ONE game frame's displacement: the frame's
 * ticks' moves scaled to `GAME_FRAME_DT` (525/15734 s), as the original makes one displacement a frame of the frame's
 * dt (`FUN_0054d9a0` D:L416501-416530); the resolve is bridged to the ticks the port's frame spans (`AIR_FRAME_BRIDGE_READING`; two
 * ticks, 2/60 s; three on the flight's first frame, the air clock reset at the take-off: `GROUND_FRAME_TICKS_READING`'s
 * declared deviation, here in the air). Was ('ticks-summed', 5dc8d8f320): the ticks' moves summed, three ticks of carry
 * on the first frame (3.25 u at 65 u/s, against the original's 2.169). [reading, pending review: the scale is the
 * port's own bridge between its 60 Hz ticks and the original's frame; a capture of a take-off at a face's jam threshold
 * settles it] HISTORY (the Fable re-review's N1; superseded by R93's `AIR_FRAME_BRIDGE_READING`): scaling the resolved
 * move back by 1/k scaled the walls' put-outs with it --
 * on the flight's first frame (k = 2/3) a depth put-out is 1.5 x the original's once-applied one (D4:L453784-453788,
 * D4:L453848-453849); on the two-tick frames k is 1.001. The other bridge (the free move at the port's ticks, the
 * correction once: asked + (cast resolved - cast)) leaves a jammed frame moved by (1 - k) of its asked move and fails the
 * ditch capture's held take-off frame (m51DitchBlock.disc.test.ts, 3 of 6 red); MP64's respawn 181 rests at the same
 * point under both (1390.440, 9.321, 2438.177; the two differ only on the first frame's in-between ticks) -- the hub's
 * trace of 2026-11-29. Settled by the same capture.
 */
export const AIR_FRAME_CAST_READING = 'frame-dt' as const;
/**
 * R93 (the main controller, 2026-11-29, on the second fresh Fable review, which agreed with the Codex re-read: the 1.5 x
 * put-out of scaling the resolve back by 1/k was a DEVIATION -- `FUN_0054cf30` applies the put-out once, as a distance,
 * D4:L453784-453788, D4:L453837-453849): `'once-slide'` -- the bridge between the cast's one game frame and the port's
 * ticks applies the frame's resolve ONCE (its put-outs as they are) and adds the asked move's excess beyond the cast slid
 * along the faces the resolve kept (into-face part removed); a stopped resolve (the jam, a look-ahead stop) holds the
 * frame. Was `'scale-back'` (84d3ce97ae, R87): the resolve x 1/k. [reading, pending review: the excess is the port's own
 * time; the capture that settles it is a first-frame NON-jamming side contact (H509)]
 */
export const AIR_FRAME_BRIDGE_READING = 'once-slide' as const;
/**
 * LATER 1194B (research 444 s10; the candidate's (a), the main controller's trial of 2026-11-20): with the walls met once a
 * game frame (`GROUND_WALLS_PER_TICK_READING` 'per-frame'), a frame whose ground ticks ran under two actions -- the page's
 * ticks start an action mid-frame, as a crouch run's release starts 0x11 on the frame's second tick -- is met on the LAST
 * tick's move over the frame's ticks, not on the sum of the two actions' moves. The original makes one displacement a
 * frame under one action (`FUN_005483d0` D:L413918) and every line's end carries that whole displacement (`FUN_0054aa30`
 * D:L415455, D:L415522); the deep-hit put-out takes the depth less 1 after the slide strips the move's part into the
 * face (D:L413559, D:L413602-413614), so a run tick carried into 0x11's first frame puts the body out by that tick's move
 * too (12.58 + 1.083 - 1). `'sum'`: every tick's move summed (LATER 1194 as built). [placeholder (the fresh review of
 * e5c7e10bc0, finding 5): the original has no ticks inside a frame, so which action owns a mixed 60 Hz frame is the port's
 * own model, read nowhere; settled by a capture of an action started mid-frame against a wall]
 */
export const GROUND_FRAME_ONE_ACTION_PLACEHOLDER = 'last-action' as 'last-action' | 'sum';
/**
 * LATER 1148 (research 444 s9, finding 6): the frame's step is its ticks' moves, two or three (`GROUND_WALLS_PER_TICK_READING`):
 * a game frame is 2.002 ticks, so about one frame in 500 spans three -- and the FIRST frame after a placing always does,
 * when the ticks are counted from it (`throttleFrameEnds(2)` is false; the review of 42550490c1, finding 8), its step three
 * ticks' move; ticks numbered by the command (`commandSeq`, the room's and the page's) keep their own phase. A tick
 * between two frame ends whose move ends over no floor holds that move (the body stays) and the frame's end probes once at
 * the body plus every held move plus its own, the walls met on them as one move (`GROUND_WALLS_PER_TICK_READING`) -- the
 * frame's one move (`FUN_005483d0` D:L413918); a held move is dropped when the body is placed, lands or is moved by
 * another path, and by the retry's idle frame. The in-between tick ALSO holds when its own move ends over a floor but
 * the frame end's probe point would be over none (the main controller's ruling 09:3xZ: no tick shows a position the
 * frame end will not keep -- before it, a body at a floorless edge stepped out on the in-between tick and was put back
 * on the next, every frame, research 444 s9.3): that point is the port's prediction, this tick's move continued to the
 * frame's end with its change since the last tick (the speed ramp), the command assumed to stay. A frame end probes at
 * the body plus the held moves plus its own either way, so the hold never changes the probe POINT; it changes a frame end
 * only by the walls and by the height its floor and take-off tests start from (`groundEndpoint` against `s.y`, which a
 * hold leaves at the frame's start: the original's one move a frame); a prediction too long only holds a tick the frame
 * end then crosses whole. [reading]
 */
export const GROUND_FRAME_TICKS_READING = 'ticks-of-the-frame' as 'ticks-of-the-frame';
/**
 * LATER 1148 (research 444 s9, finding 4): `FUN_00516f10` (D:L413925-413940) is a capped push onto `+0xf54`, not a
 * shortening of the move; not built -- the port's walls stay as they are, `MAX_SUBSTEP`'s guard with them. [reading]
 */
export const WALL_SWEEP_PUSH_READING = 'not-built' as 'not-built';
/**
 * LATER 1148 (research 444 s9, finding 1): the probe origin's y `+0xf58` is overwritten by `FUN_0059afd0` before the probe
 * (D:L413944-413947, the altitude) and raised to `DAT_0066aab8` (D:L467218-467220); the port probes from the feet +
 * `probeLift`, as the walk's pick always has -- the difference named, not followed. [reading]
 */
export const GROUND_PROBE_ORIGIN_Y_READING = 'feet' as 'feet';
/**
 * LATER 1151, A NAMED LIMIT, NOT PARITY (research 444 s9; the main controller's ruling of 08:37Z on ffde437bd2): the bots'
 * GRAPH BUILDER's probe (`match/src/bots/navigation.ts` `clearBody`, the whole body's `glide`) moves outside the walk's
 * tick (`walkTick_` false), so it keeps `move`'s pre-LATER-1148 sub-step floor rule -- each `MAX_SUBSTEP` part refused
 * over no floor -- while the bots themselves now WALK by the frame-end rule (`GROUND_FLOOR_PROBE_READING`). The probe is
 * the port's own instrument with no original; its graph is kept byte-identical to the trunk's builder. Nothing reads
 * this constant: it names the path, it switches nothing. [reading: the port's instrument, kept old]
 */
export const NAV_PROBE_SUBSTEP_FLOOR_READING = 'sub-step' as 'sub-step';
/**
 * LATER 1151, A NAMED LIMIT, NOT PARITY (research 444 s9; the main controller's ruling of 08:37Z on ffde437bd2): THE
 * DIVE's carry (`./traversal`, the driver's `glide`) is a player's move made through `glide`, so it keeps `move`'s
 * pre-LATER-1148 sub-step floor rule. THE ORIGINAL's FLOOR RULE FOR A DIVE IS NOT READ (whether its carry probes the floor
 * once a frame, as the walk's `FUN_005b0840` does, is unestablished); today's behaviour is kept unchanged. Nothing reads
 * this constant: it names the path, it switches nothing. [reading: the dive's floor rule unread, kept old]
 */
export const DIVE_GLIDE_FLOOR_READING = 'sub-step' as 'sub-step';

/** The SEAL's three stances, in the order the touch button cycles them (`zSeal/zseal.h`'s `SEAL_STANCE`). */
export type Stance = 'stand' | 'crouch' | 'prone';
export const STANCES: readonly Stance[] = ['stand', 'crouch', 'prone'];

/** A stance's four moving bands, units a second: the `max_velocity` of the clip each direction plays. */
export interface Bands { forward: number; back: number; right: number; left: number }

/** What a stance is to the mover: its bands, its skeleton root's height, and the probe a wall has to meet. */
export interface StanceBody {
  bands: Bands;
  /** The skeleton root node's Y over the feet (`actor+0x2e8` -> `+0x04`), W2.1's `rootY + ramp(rootY)`. */
  rootY: number;
  /** The low wall probe of the stance's size class (`WALL_PROBE_READING`): its height over the feet and its radius. */
  probe: WallProbe;
}

/** One class's low wall probe: `h` over the feet, `r` the class radius (`FUN_0054aa30`; PF-16). */
export interface WallProbe { readonly h: number; readonly r: number }

/** A clip's `max_velocity` from `READERC.ZAR/motion.rdr` (`SEAL_LOCOMOTION`, units a second). */
function band(clip: string): number {
  const b = SEAL_LOCOMOTION.find((l) => l.clip === clip);
  if (!b) throw new Error(`motion.rdr has no ${clip}`);
  return b.maxVelocity;
}

/**
 * The prone skeleton root's height over the feet: `seal_prone`'s `skel_root` y at its first key (and every key),
 * 2.1680 = 555/256 (`MOTION_P.ZAR`, read by the port's own parser; `seal_fp_prone`, `seal_p_prone` and
 * `seal_headlooks_prone` the same), the convention checked against the console dump on the standing and crouched
 * idles (research 180 s1.2). `FUN_0029a950`'s ramp floor 2.169155 sits 0.001 over it: the camera's lowest stance was
 * cut for this root. Retires the 1.8 estimate (PF-21, research 217 s4).
 */
export const PRONE_ROOT = 555 / 256;
/**
 * The prone size class's height (`FUN_0058a720(actor, 1)` = 2 with `bVar5`: (8.0, 6.0), `FUN_0054aa30` D:L415119-415122);
 * its probe stands at half of it (D:L415231-415233). `./stature` `PRONE_HEIGHT` (PF-21).
 */
const PRONE_CLASS_HEIGHT = PRONE_HEIGHT;
/**
 * The low wall probe per stance (PF-16, ruling PF.R44, research 217 s2): `FUN_0054aa30` (D:L414515-416190) casts the
 * body's wall segments each tick (registered by `FUN_0054f410` D:L417251-417272, resolved by `FUN_005483d0`
 * D:L413380-413560) at the feet + `fVar22` -- `DAT_0044c26c` step_height 6.5 (the port's `SEAL_TUNING.stepHeight`; 4.0
 * static, 6.5 from boot, research 180 V1 8.4 (c)), or the class height x 0.5 when `bVar5` (prone; D:L415231-415233,
 * added to both ends at D:L415418-415419) -- with the size class's radius `fVar18` (D:L415110-415133): standing and
 * crouched (3.5, 19.1 / 15.0), prone (8.0, 6.0). No column: the class heights matter only for `bVar5`. The port keeps
 * the body `r` off a wall the probe meets [reading: the original removes the velocity into a wall a segment meets
 * (`FUN_005483d0`) and its segments reach `r x 1.4` ahead (x 1.1 the centre one, D:L415166, D:L415235; x 1.75 more,
 * `DAT_0064fce8`, standing or crouched and moving, D:L415354-415371: 9.43), so its stand-off is about the reach; the
 * port's is `r`, as `BODY_RADIUS` was -- owed a capture of a SEAL pressed to a wall].
 * Retires `CROUCH_TOP_READING` (14) and `PRONE_TOP_READING` (9), the column's tops.
 */
export const WALL_PROBE_READING: Readonly<Record<Stance, WallProbe>> = {
  stand: { h: SEAL_TUNING.stepHeight, r: 3.5 },
  crouch: { h: SEAL_TUNING.stepHeight, r: 3.5 },
  prone: { h: PRONE_CLASS_HEIGHT * 0.5, r: 8 },
};
/**
 * The shape of the controlled body's segments along the travel (`FUN_0054aa30`'s local-player branch, D:L415341 on;
 * the direction `fStack_10` = the velocity normalised, x `r x 1.4` D:L415166; the side vector `fStack_20` = the travel
 * turned a quarter, D:L415171-415181): `count` 3 at the probe height -- the centre one to `centre` x `ahead` x r
 * (`uStack_60`, 1.1, D:L415235); standing and crouched two side ones from 0.3 r off the axis to 1.2 r off it and
 * `ahead` x r forward (D:L415210, D:L415220; cast D:L415549-415577, mirrored D:L415789-415817); prone two lines
 * `across` = 0.3 x 1.3 = 0.39 r off the axis from `ahead` x r behind to `ahead` x r ahead (D:L415582-415621, mirrored
 * D:L415822-415861). The port builds the prone fan as `across x r` (3.12) off the axis every way and `r` (8.0) ahead
 * along the travel; standing and crouched a disc of `r`. [reading: the segments' lengths are not the stand-off
 * (`WALL_PROBE_READING`); the standing fan's side lines are taken as the disc; a still body casts nothing ahead (the
 * original casts along the facing, D:L415135-415149); turning prone (`actor+0x48`, D:L415110-415112) the original
 * swaps the 0.39 r lines for one turned 0.3-1.2 r line (D:L415701-415788, D:L415941-416023), not built]
 */
export const PRONE_FAN_READING = { count: 3, ahead: 1.4, centre: 1.1, across: 0.39 } as const;
/**
 * PRONE-TILT-2 (3) (research 217 s7.8; reading, pending review): the prone probe's tilt. When `bVar5` (prone) the low
 * line's segments are lifted through the body's root matrix (`FUN_0054aa30` D:L415426-415431 and its other segments,
 * D:L415533-416013): `FUN_0054ecd0` (D:L416972-417027) scales the travel in the body's frame (`fStack_190`: the frame
 * displacement `+0xf44` turned by the actor quaternion's conjugate, y zeroed, its z -1 when still (or `bVar4`), normalised,
 * D:L415341-415352) by the segment's length, turns it by the rows of the root's matrix (vtable `+0x88` -> `skel_root`,
 * `+0xc`: the matrix `FUN_00548090` rebuilt, `./rootTilt`) and adds the result's y to the segment's end. So the line
 * rises `(R d).y` a unit of its length along the travel: `'root'`, the port's low line ahead (`PRONE_FAN_READING`'s 8.0)
 * cast from the feet + 3.0 rising `(q d).y` a unit, `q` the root's tilt as the last tick left it (`Walker.rootTilt`; the
 * mover runs before the rule, as `FUN_005483d0` before `FUN_00548090`; level under the `'world-up'` ease basis, whose
 * matrix is the clip's, and on a tick the rule wrote nothing under `ROOT_TILT_UNWRITTEN_READING` `'clip'`). [reading: the
 * port's 3.12 disc (`PRONE_FAN_READING`, standing in for the side lines, also lifted in the original) and the crossing
 * guard (`crosses`) stay level; the head line is not lifted in the original either (D:L415441-415459, the posed head,
 * `WALL_HEAD_LINE_READING`). On a flat tread the root is level, so a riser over 3.0 within 8.0 ahead still stops a crawl
 * (research 217 s2.5). Owed: a capture of a prone crawl up M51's incline to a kerb, and up a 3/6 stair.] `'level'`: the
 * line level, as before.
 */
export type ProneProbeTilt = 'root' | 'level';
export const PRONE_PROBE_TILT_READING = 'root' as ProneProbeTilt;
/**
 * The head line (`FUN_0054aa30` D:L415441-415459): the controlled body casts a second segment along the travel at the
 * head node (`actor+0x308`, the `CZSealBody` constructor's `head`, research 180 s1.3) as posed + 2 (`fStack_1dc + 2.0`,
 * D:L415443; again at D:L415459 when `+0x52f` is set), reaching `r x 1.4` -- the second height research 180 s1.6
 * believed absent (its owed read; PF-16, research 217 s2.2). The mover has no posed skeleton (the room runs none), so
 * the head is the clip's the ground state plays: `'posed'` (the crouch-run head line, seat b6's finding, 2026-11-06;
 * research 217 s2.3) -- at rest and while a one-shot owns the body on the ground the stance's idle head (`IDLE_HEAD`,
 * standing idle unchanged); moving on the ground the head node's greatest height over the cycle the stick plays
 * (`POSED_HEAD_READING`), the crouch run (`FUN_00584c60`: it stands and runs the standing blend) the standing table's;
 * in the air, under the running jump's launch or the fall, the clip's posed head at its key (`AIR_POSED_HEAD_READING`,
 * AIR-HEAD-LINE 2026-11-13: the same routine casts the airborne segments, research 217 s2.10, and reads the head as
 * posed, D:L415437-415446 and the other arm D:L415459-415461).
 * `'idle'`: the idle head for every state, as before (a running body's line 1.6 to 2.0 too high: it stopped a crouch run
 * under MP72's warehouse lintel, 18.23 over the feet). [reading, pending review: the cycle's phase is not followed (the
 * greatest head of the cycle stands for every phase, so a lintel inside the cycle's span stops the body as the
 * original's would at the cycle's top); the blend's cross-fade from one clip to the next is not followed (the table
 * takes the ramped stick's clip at once); the line is given the body's footprint, not one segment ahead; owed a
 * capture, a SEAL walked, run and crouch-run under a lintel]
 */
export const WALL_HEAD_LINE_READING = 'posed' as 'posed' | 'idle';
/**
 * H110 (HUMAN_TASKS H110; research 217 s2.2a): the head line under the owner's switch. NOT a reading of the original: the
 * original's controlled body casts ONE head segment (r0001 `FUN_0054aa30` D:L415437-415537; r0004's twin 0x0054f700 has
 * no decompiled body, D4:L454785-454786) at the posed head + 2 (D:L415443, D:L415459; `WALL_HEAD_LINE_READING`,
 * `wallHeadLine`), its END on one of two arms (D:L415471-415483): along the travel, or -- the frame still or forward, and
 * the body raised (the top play's looped bit 0x40, D:L415475-415476, with `FUN_00286c90(+0x458)` over 0,
 * D:L415477-415479), prone (the stance word 2) or in
 * 0x11 / 0x13 / 0x19 (D:L415480-415482) -- along the facing by 1.1 x the firepoint's forward part (D:L415472;
 * `HEAD_LINE_MUZZLE_READING`; the raise arm: 'raised', below). The owner answered the row on 2026-12-13 (R2503): "DROP THE
 * HEAD LINE (the head-height wall check; prone stops at stairs and kerbs)". The row did not tell him the same line's
 * muzzle arm holds a body off a wall (three captured stand-offs: prone 16.04, the crouch run's release to 12.88, the
 * raised rifle at a wall over the head), so the main controller put the choice back to him with three values
 * (2026-12-15), and until his word the switch ships the original's:
 * - `'cast'` (SHIPPED): the line whole, as the original and as before H110.
 * - `'dropped'`: no head segment at all, his words taken literally. The walls are met by the low lines alone (the centre
 *   and the side lines at the feet + 6.5 standing and crouched, + 3.0 prone: `WALL_PROBE_READING`), so a lintel or a bar
 *   above them is walked or crawled under; and the muzzle arm's stand-offs go with the line -- prone stops on the
 *   centre's 12.32 off a wall (the capture's 16.04), the crouch run's release and the stance transitions push nothing
 *   (`CROUCH_RUN_RELEASE_PUSH_READING`; the capture's 5.85 -> 12.88), and the raise arm (built 2026-12-15 as `'raised'`,
 *   below, switched off) has nothing to raise.
 * - `'stand-off-only'`: the segment is cast only when its end takes the muzzle arm -- the split is the original's own
 *   test, nothing invented -- so the captured stand-offs are the original's to the digit, and a body whose line would run
 *   along the travel (walking, running, crouch-walking, crouch-running, not raised) walks under a lintel. It still stops
 *   where the muzzle arm meets a face at the head's height: prone at a bar from about 5.6 to 7, a body in a stance
 *   transition under a lintel. (The raise arm, built 2026-12-15, is `'raised'`'s alone: it is not offered with this
 *   value, so a raised body here walks under a lintel as any body whose line runs along the travel.)
 * - `'raised'` (LATER 1578, research 391 section 11.14; built 2026-12-15, SWITCHED OFF: the fourth value, for the same
 *   choice): 'cast' WITH the original's raise arm -- `HEAD_LINE_RAISED_ARM_READING`. A body with the rifle up is held
 *   off a wall taller than its head at 1.1 x its cached firepoint's forward part, as PC 1's capture of the original has
 *   it (a walk-in at M51's `g160_1`: 15.2, 12.74, 11.38 and 15.9 u for the full stick, the half stick and the looks 20
 *   up and down; the port with this value alone 15.80, 12.73, 12.14 and 16.20 -- three in the capture's range, the look
 *   up 0.76 u out, named -- and with the weapon line's push switched on as well 15.80, 12.73, 11.46 and 16.13), where
 *   under 'cast' it walks on to the centre line's 5.4 to 7.5. Not offered with 'stand-off-only'. The mount's firepoint
 *   NODE is asked before the cached point (`Walker.weaponNodesNow`; D:L415441-415456): with none (the RPG-7) the line
 *   runs along the travel, whatever the cache keeps.
 * Under every value: prone's stops at kerbs over 3 and at stairs are the prone LOW line's (the feet + 3.0, the prone
 * size class's height 6.0 x 0.5, D:L415231-415233; PF-16), the row's other option ("put the prone foot back at 6"), not
 * chosen; the jump's ray reads the posed head whatever the line (`JUMP_HEAD_READING`, `FUN_0057f150`; `Walker.jumpClear`
 * reads `Walker.headLine`, not the lines cast). Where the line is not cast the walk keeps no record of it (the walk's
 * hits, `Walker.storeContact`'s first two lines: the centre's alone), and the port's disc paths (`Walker.pushOut`'s slide,
 * the wedge's `penetration`, the crossing guard `crosses`) meet the walls at the low line alone (`Walker.probeHeights`):
 * their head height is the travel arm's lintel check. Page and room run this one walker (players, bots, a hostage's
 * airborne move); the walker keeps no state for it (its test-only seam `Walker.headLineHold` is null in every walker the
 * page and the room make).
 */
export type HeadLineOwner = 'cast' | 'dropped' | 'stand-off-only' | 'raised';
export const WALL_HEAD_LINE_OWNER = 'cast' as HeadLineOwner;
/**
 * The head node's greatest height over the feet over a held cycle, the port's animator (`Animator` over `MOTION_P.ZAR`'s
 * clips and `READERC.ZAR`'s `motion.rdr`, on `seal_A_scuba`'s tree from `MP2.ZDB`'s `CLIB_GEO.ZED`; the engine's blend
 * `FUN_00577000` / `FUN_00576e30` as the animator transcribes it) -- re-measured by `crouchRunHeadLineDisc.test.ts`.
 * `stand`: each direction class (`moveClass`: 0 right, 1 forward, 2 left, 3 back) at the stick's length 0.1 to 1.0,
 * the greatest over the class's own direction and its two diagonals (the blend between them); a length between two
 * samples is interpolated (LATER 1169 (B); *was:* the greater of the two) (between 0.8 and 0.9 the animator's head falls near-linearly, 16.530 to 16.006,
 * 16.215 at 0.86: the greater over-stopped a stick there by up to 0.3, research 217 s2.3). Forward: the walk
 * (`seal_walk_alert`) to 0.4, the jog to 0.7, the run (`seal_run`) at 1.0 15.40 to 15.76 (research 217 s2.3's 15.39 to
 * 15.74 off the clip's keys). `crouch`: by the held class (`Walker.ground`'s `cls`), its own set and no blend
 * (`FUN_00582d10`: one set by the class), the greatest over the stick's lengths -- forward `seal_crouchwalk` 13.122
 * (research 217 s2.3's 12.84 to 13.09 off its keys), back `_bw` 13.114, right `seal_crouchstrafe_right_fast` 12.990,
 * left `seal_crouchstrafe_left` 13.274; `prone`: the crawl's and the prone strafes'. [reading, pending review: measured
 * on the port's animator, not the original's; the samples' spacing (0.1), interpolated, stands for the sticks between; owed with `WALL_HEAD_LINE_READING`'s capture]
 */
export const POSED_HEAD_READING = {
  stand: {
    forward: [16.705, 16.705, 16.707, 16.891, 17.138, 17.383, 17.024, 16.530, 16.006, 15.761],
    back: [17.137, 17.137, 17.131, 17.140, 17.135, 16.945, 16.569, 16.581, 16.584, 16.582],
    right: [16.354, 16.370, 16.396, 16.419, 16.453, 16.584, 16.407, 16.158, 16.063, 16.063],
    left: [16.166, 16.269, 16.435, 16.555, 16.567, 16.682, 16.462, 16.186, 16.147, 16.149],
  },
  crouch: { forward: 13.122, back: 13.114, right: 12.990, left: 13.274 },
  prone: 4.996,
} as const;
/**
 * LATER 1201 + LATER 1169 (B) (the main controller's ruling, 2026-11-18): the same table with the rifle RAISED -- the port's
 * animator with the Fire set at weight 1 (`./weaponPose` `fireLayer`; `FUN_0057a330` D:L438828-438860 blends each play's
 * Fire version at the raise weight), measured as `POSED_HEAD_READING` is (the head's greatest over a held cycle),
 * re-measured by `crouchRunHeadLineDisc.test.ts`. The crouch strafes, the crawl and the jumps have no Fire version, so
 * those rows equal the lowered ones (a standing strafe row takes its diagonals, whose forward and back clips have one);
 * the RIFLE's Fire set only -- a raised pistol (`seal_pfp_*`, `./weaponPose` `PISTOL_FIRE_VERSIONS`) takes this table
 * too, not measured on its own; `idle` is the stance's Fire idle (`seal_fp_stand`, `seal_fp_crouch`; prone keeps the lowered
 * idle, `seal_fp_prone`'s 3.307 not adopted -- the original's resting prone read 4.264, neither table's). [reading,
 * pending review: the capture (`HEADCHAIN-READ.md`) has the aimed head about 0.24-0.32 LOWER than this table at 0.75 and
 * at rest (15.45-15.51 against 15.774; 15.54-15.57 against 15.806; crouch 8.89 against 9.298) and within 0.02 of it at a
 * full run (15.68-15.72 against 15.706) -- `AIMED_HEAD_RESIDUAL_READING`]
 */
export const POSED_HEAD_AIMED_READING = {
  idle: { stand: 15.806, crouch: 9.298, prone: 3.637 },
  stand: {
    forward: [15.962, 15.962, 15.963, 15.909, 15.866, 15.827, 15.782, 15.766, 15.721, 15.706],
    back: [15.237, 15.241, 15.263, 15.404, 15.374, 15.598, 16.108, 16.530, 16.528, 16.527],
    right: [15.828, 15.828, 15.831, 15.808, 15.795, 15.787, 15.944, 16.139, 16.143, 16.143],
    left: [15.567, 15.678, 15.854, 16.043, 15.945, 15.838, 15.952, 16.145, 16.149, 16.149],
  },
  crouch: { forward: 13.025, back: 12.909, right: 12.990, left: 13.274 },
  prone: 4.996,
} as const;
/**
 * LATER 1201's residual, named (reading, pending review): the port's Fire-set head stands about 0.24-0.32 over the
 * original's aimed head at rest and at the 0.75 run (the capture, `HEADCHAIN-READ.md`), 0.41 crouched at rest; the prone
 * rest (the lowered 3.637 kept) 0.63 under the original's 4.264; not read --
 * the aim's twist and pitch (`FUN_005aca70`, the animator's `aimWeight`) or the Fire blend's own weights are the
 * candidates. Settled by a capture of the aimed node chain beside the port's per node.
 */
export const AIMED_HEAD_RESIDUAL_READING = 'unread: standing 0.24-0.32 high, crouched 0.41 high; prone rest 0.63 low' as const;
/**
 * AIR-HEAD-LINE (2026-11-13; research 217 s2.2): the head node's height over the feet at each key of the two clips the
 * airborne body plays (the animator's `SEAL_ANIMS.launch` for the action `launch`, `SEAL_ANIMS.inAir` for `fall`), the
 * port's animator on `seal_A_scuba` (`MOTION_P.ZAR`, `READERC.ZAR`'s `motion.rdr`, `MP2.ZDB`'s `CLIB_GEO.ZED`) as
 * `POSED_HEAD_READING` was measured, each key held through the animator's traversal seam on a fresh animator --
 * re-measured by `airHeadLineDisc.test.ts`. `playback` and `frames` are the clips' (`motion.rdr`'s playback, the pack's
 * key count, pinned by the same test): a one-shot runs its keys 0 to n - 1 in `oneShotSeconds` (2.212 s and 4.311 s)
 * and holds the last. `FUN_0054aa30` reads the head as posed each frame (D:L415437-415446), and the walker knows the
 * clip's phase (its action's clock), so the line follows the key, as the ground table follows the stick: between two
 * keys the greater of the two (`airPosedHead`). The launch's head 15.947 to 16.950, the fall's 14.567 to 16.328: the
 * line 0.44 to 2.83 under the idle head's 19.394. Standing only: a crouched or prone body in the air keeps its idle
 * head (12.138, 5.637). [reading, pending review: measured on the port's animator, not the original's; whether the
 * original plays these standing clips for a crouched or prone body in the air is unread; the cross-fade into each clip
 * (the launch's BlendTime 0.2 s from the run, the fall's 0.75 s from the launch) is not followed -- the launch's own
 * keys stand over the run's lower head through its first 0.2 s, and the fall's first keys stand under the launch's last
 * pose (16.15 to 16.33) through its 0.75 s, by up to 0.5; owed with `WALL_HEAD_LINE_READING`'s capture, a SEAL jumped
 * through a window]
 */
export const AIR_POSED_HEAD_READING = {
  launch: {
    playback: 2.4, frames: 25,
    head: [16.950, 16.855, 16.835, 16.760, 16.674, 16.486, 16.319, 16.237, 16.170, 16.107, 16.024, 15.947, 15.949,
      16.041, 16.259, 16.500, 16.654, 16.737, 16.733, 16.683, 16.601, 16.510, 16.419, 16.352, 16.328],
  },
  fall: {
    playback: 5, frames: 14,
    head: [15.830, 15.051, 14.567, 14.745, 15.404, 16.326, 16.328, 15.838, 15.761, 15.843, 15.957, 16.028, 16.020, 15.975],
  },
} as const;
/**
 * A wall the body's footprint meets at the face's END (the nearest point of the face's band is one of its ends, not a
 * point on the face). The original's contact is a segment of the fan crossing the polygon inside its edges, and its
 * normal is the polygon's own (the hull's VU0 routine, micro 279-285 and 336-361, research 281 s4.3); `FUN_005483d0`
 * takes the hits one after another (D:L413533-413597) and the frame displacement `+0xf44` -- the port's move and its
 * `vx`/`vz` -- loses its whole part along each levelled normal (D:L413538-413541, D:L413557-413567); the carried
 * velocity `+0x1350` loses only its part into it (D:L413588-413594). Nothing pushes the body along a direction from the
 * face's corner. `'face-normal'`: at a face's end the port takes that rule on its disc of `r` (`WALL_PROBE_READING`) --
 * no push; after the pass's face hits (the centre segment's, cast first, `FUN_0054aa30` D:L415341, unless a filtered
 * hit's slot was refilled from the list's end, D:L413428-413457) the move less its parts along the faces' normals, and
 * the velocity, lose their parts into the face along its own normal; an end met from behind its face's own normal
 * (one-sided, research 281 s4.3), or behind the feet across the move, is no hit, as the fan runs forward from the feet
 * (D:L415549-415577, mirrored D:L415789-415817). `'radial'`: the push off the corner the port had before MV-PARITY
 * (b2), kept as the switch's other arm. [reading, pending review (MV-PARITY b2): the port removes only the parts INTO
 * the face (`moved < 0`, `into < 0`), where the original removes the whole part along the normal from `+0xf44` -- its
 * segments, cast along the travel, cross no face the move leaves, so it holds no such hit, while the port's disc can
 * touch an end it moves away from; which ends the fan's 0.3 r to 1.2 r side lines meet (`PRONE_FAN_READING`) is not the
 * disc's; the order among walls is the port's; owed: a capture of a SEAL pushed into a face's end and along a convex
 * joint, LATER 283's segment probe].
 */
export const WALL_END_CONTACT_READING: 'face-normal' | 'radial' = 'face-normal';
/**
 * HOTFIX BRIDGE-WEDGE (research 217 s2.10): the heights an airborne body meets the walls at. The
 * original's frame displacement `+0xf44` carries the fall (`FUN_0054d9a0` D:L416501-416530); `FUN_0054aa30` casts the
 * segments from the feet + `step_height` along it (D:L415157-415166, D:L415401-415410), and `FUN_005483d0` resolves them
 * every tick, in the air too (`FUN_005506a0` D:L417822-417826). `'start-and-end'`: the port's disc meets the walls at the
 * tick-start lines (the move's slide, two-sided as before) and again, every airborne tick, at the lines over the feet the
 * tick leaves -- after its game frames, or on the floor the tick's pick puts them on (`fall`'s landing, `FUN_0059ad30`
 * D:L456313-456322) -- and there only faces the body comes at from in front of their own normal: the hull's hit is
 * one-sided, a segment from in front of the polygon's own normal to behind it (research 281 s4.3, `FUN_002d2890` micro
 * 288-333). A move those lines meet is not taken (the airborne sub-step's guard; the jam leaves the body where the tick
 * began, D:L413602-413611 with D:L413918). `'start'`: the port before the hotfix. [reading, pending capture: the
 * original's segment is one slanted line, the port's disc two level cuts at its ends; the port's contacts elsewhere stay
 * two-sided (LATER 620); whether `+0x133c` is this frame's fall speed or the last is not read; owed: a capture of a SEAL
 * dropped past a face's top edge and of Crossroads' rubble slot (research 213 s3 item 2, H94)]. The `'disc'` arm only
 * (`WALL_BODY_READING`): on the segment path -- every map's walkers -- `fall` resolves the fall through the segments
 * and calls no `airWalls` (research 217 s2.10, the merge note).
 */
export const AIR_WALL_HEIGHTS_READING = 'start-and-end' as 'start-and-end' | 'start';

/**
 * READING, provisional (Scotho's loose jump batch, 2026-11-08; pending a capture of the change): the airborne records'
 * direction carries the body's vertical speed on every 60 Hz tick (`'velocity'`), not the 30 Hz frames' height step,
 * which is 0 on half the ticks (`'frame-step'`, the port before). The original's tick is the game frame, whose
 * displacement always holds the fall (`FUN_0054d9a0` D:L416501-416530; the records' direction `FUN_0054aa30`
 * D:L415134-415166, three axes). Evidence: the r0004 jump-near-wall capture's 17.43 case clears M51 g19733 in one arc
 * (apex +15.77, over the flat jump's 11.49: the feet ride onto the top) where the port met the face on a level tick.
 */
export const AIR_SEGMENT_DIRECTION_READING = 'velocity' as 'velocity' | 'frame-step';
/**
 * HOTFIX BRIDGE-WEDGE (HF2-slim), an adaptation with no line of the original behind it (research 217 s2.10; LATER 283,
 * LATER 620): a body already inside the walls -- its disc within the radius of a face at a probe line -- whose every push
 * out crosses a face (the crossing guard, PF-05) is put once at the nearest free point: within the deepest penetration
 * plus the radius, `headings` directions in rings `step` apart, the disc clear there at both lines, a floor the walk
 * takes, and reached from where the tick began and from where it stands without crossing any face from in front of its
 * own normal (research 281 s4.3: the hull's hit is one-sided, so a face crossed from behind holds nothing in the
 * original, and two-sided walls -- a room's -- still hold). It stands in for the segment body's resolution (research 217
 * s2.9, SEGMENT-BODY) until that lands: the original's segments in Crossroads' 3.02 slot meet nothing along x and cross
 * the fin from behind, where the port's 3.5 disc fits nowhere. **The bound:** it acts only on a body already inside
 * geometry -- on the ground, its disc deeper than `WEDGE_CLEAR` into a face at a probe line, and the ordinary push-out
 * (`pushOut`) or every try of a ground sub-step refused by the crossing guard, never by a floor refusal -- and only
 * within `ticks` ground ticks of a landing (`land`), the freeze it answers being a fall's; it puts the body on a floor at
 * its own level (never off an edge into a fall; so a real wedge whose only way out is downhill or onto a lower stair
 * tread stays wedged, as on main); a body with no penetration is never touched (held by `bridgeWedge.test.ts`: a healthy
 * body's state is identical with it on and off, on open slots and beside steep faces), and a body set inside the walls (a
 * spawn, a test's origin) is left as before.
 * SEGMENT-BODY's reading (research 217 s2.9) supersedes it. `on: false` is main before the hotfix. It acts only on the
 * `'disc'` arm of `WALL_BODY_READING`: on the segment path (every map's walkers, the players' and the bots') the segment
 * body's one-sided hull hits carry the bridge case (research 281 s4.3) -- `move` and `step` consult neither `pushOut`
 * nor `crosses`, so `unwedge` is never asked there. Kept defined, not retired (research 217 s2.10, the merge note).
 */
export const WEDGE_PUSH_OUT_ADAPTATION = { on: true, headings: 16, step: 0.25, ticks: 30 };
/**
 * SEGMENT-BODY (research 217 s2.9; LATER 283, LATER 620): what the body meets walls with. `'segments'` (built): the
 * original's -- the segments `FUN_0054aa30` casts each tick from the feet along the frame displacement `+0xf44`
 * (D:L415157-415166, the controlled body's branch D:L415341-415459, the side lines D:L415549-415577 and D:L415789-415817,
 * prone D:L415582-415621 and D:L415822-415861), each hit only from the front of the polygon's own normal (the hull's
 * one-sided VU0 test, research 281 s4.3), one hit a segment (the nearest, `FUN_002d4cc0`), walkable normals and the
 * flagged materials dropped (D:L413426-413457), and `FUN_005483d0`'s resolution in the list's order (D:L413533-413614)
 * and its look-ahead (D:L413673-413800); the new position the start plus what is left (D:L413918). `'disc'`: the port's
 * disc of the class radius on two level lines before SEGMENT-BODY (`slide`, `crosses`, `pushOut`, `airWalls`), kept as
 * the switch's other arm for measurement. [reading, pending review]
 */
export const WALL_BODY_READING = 'segments' as 'segments' | 'disc';
/**
 * The segments' shape and the resolution's two numbers (`WALL_BODY_READING` 'segments'; research 217 s2.9):
 * `ahead` -- the direction `fStack_10` is the displacement normalised in three axes (the facing, the matrix row +0x20
 * negated, when every component is under `still`, D:L415135-415161) times r x 1.4 (D:L415166); `centre` -- the centre
 * segment reaches 1.1 of it (`uStack_60`, D:L415235), x `backing` (`DAT_0064fce8` 1.75) more while the stance word
 * `+0x174` is stand or crouch and the body-frame velocity's z `+0x34` is over 0.01 -- forward is -z there
 * (`FUN_0057a330` D:L438978-438984 writes `+0x34 = -stick x speed`), so a stand BACKING -- or crouched with it under 0
 * and `+0x21c` bit 2 clear (taken clear) (D:L415354-415371); `sideNear` / `sideFar` -- the side lines from 0.3 r to
 * 1.2 r across the travel turned a quarter (`fStack_20` = (-dz, 0, dx) normalised x r, D:L415171-415220) to `ahead`
 * further; `proneAcross` -- prone, the side lines 0.3 x 1.3 r across, from `ahead` behind to `ahead` ahead
 * (D:L415582-415621); `depth` -- the deepest hit (|the segment's end less the hit point| along the levelled normal,
 * D:L413571-413585) over it puts the body back where the tick began (the displacement zeroed) when prone or the hits
 * number more than `jamHits`, else adds the depth less 1 along that normal (D:L413602-413614).
 */
export const SEGMENT_BODY_READING = {
  ahead: 1.4, centre: 1.1, backing: 1.75, sideNear: 0.3, sideFar: 1.2, proneAcross: 1.3, still: 0.0005, depth: 1, jamHits: 2,
} as const;
/**
 * LATER 622: the prone strafe's own records, `FUN_0054aa30`'s `bVar4` arm in its r0004 form (research 217 s2.9, "r0004";
 * the r0004 twin 0x0054f700 has no decompiled body, D4:L454785-454786, so its side is the atlas's machine-code read,
 * `docs/atlas/reviews/r0004-drift/r4-54aa30-bytes-claude.md`, claims 2-3 and "anything else" 1). Prone, with the move
 * `+0xf44` in the body's frame strictly more sideways than forward (|x| > |z|, r4 0x54fc90-0x54fd1c: the derived
 * strafe; the port models no `Prone rstrafe` / `Prone lstrafe` action, so the derived test is the only way in), the
 * direction is the facing (D:L415150-415155) and the side the facing turned a quarter (D:L415171-415186); the centre runs
 * `centre` (5.0, `0x40a00000`) along the unit side to the strafe side (D:L415376-415390); the fan's two 0.39 r lines are
 * not cast (D:L415585, D:L415825); two lines on the strafe side are, from `near` (0.3, `0x3e99999a`) r across to
 * `far` (0.3 x 1.3 = 0.39, `0x3fa66666` D:L415582) r across, one from 1.4 r behind to 1.4 r ahead plus the move
 * (D:L415626-415699), the other from 1.4 r ahead to 1.4 r behind plus the move (D:L415866-415939), the matrix lift split
 * over both ends with the second's sign turned; the lift's travel is (local x, 0, -1) (D:L415348-415350). `side`: r0004
 * takes the strafe side from the sign of that body-local x (`0.0 <=` the right; r4 0x550da4 / 0x551650 / 0x551e40)
 * where r0001 read `actor+0x2c` (D:L415382, D:L415627, D:L415867). Not built (no path in the port): the prone peek
 * counted as a strafe (r4 0x54fc78-0x54fc7c; the port's peek owns the tick) and the Stand -> Turret early exit (r4
 * 0x54fa8c-0x54facc; no turret mount). OPEN: r0004's write of local x / the tick's float to `actor+0x2c`
 * (r4 0x54fd10-0x54fd1c), which the port holds as velocity x: whether anything reads it is unread (no port change).
 * [reading, pending review]
 */
export const PRONE_STRAFE_RECORDS_READING = { centre: 5, near: 0.3, far: 0.39, side: 'body-local' } as const;
/**
 * `FUN_005483d0`'s look-ahead once the move has a hit and no slide speed (`+0x1340` 0, D:L413673-413678): from the feet +
 * `step_height` (`DAT_0044c26c`, prone too) along the resolved displacement normalised, its horizontal length plus
 * `prone` 11.46, or the larger of `stand` 5.25 / `crouch` 10.5 (by the stance word) and the `firepoint` offset dotted
 * with the direction (D:L413686-413711); a steep unflagged hit zeroes the displacement (D:L413712-413756). Then from
 * each hit, `from` 0.1 of the way back to its segment's start (`FUN_00308fc0`, a lerp), along the displacement made
 * `least` 2 long when its horizontal length is under 2 (D:L413758-413800): a steep unflagged hit zeroes it too.
 */
export const SEGMENT_LOOK_AHEAD_READING = { stand: 5.25, crouch: 10.5, prone: 11.46, from: 0.1, least: 2 } as const;
/**
 * The `firepoint`'s offset from the feet `actor+0x14b0` (body frame x, z; +x right, -z forward), research 217 s1.3's
 * table: the M4 on `seal_A_scuba` at each idle's first key, as `CROUCH_GATE_REACH_READING` [reading: the port's pose,
 * not the console's; the pistol and the posed clip not followed]. The look-ahead dots it with the direction, and the
 * head line runs along the facing by 1.1 x its forward part (`HEAD_LINE_MUZZLE_READING`).
 */
export const SEGMENT_FIREPOINT_READING: Readonly<Record<Stance, readonly [number, number]>> = {
  stand: [-2.750, -8.599], crouch: [1.341, -11.438], prone: [-1.728, -14.490],
};
/**
 * The head line's end while `+0x14bc` (the `firepoint` node) is set (D:L415457-415523): when the matrix row +0x20 (the
 * BACK; the facing is it negated) dotted with the direction is under 0 -- the body moving forward -- or the body is
 * still, and the top play's looped bit with `FUN_00286c90(+0x458)` over 0 and the stance word not 5, or prone, or an
 * action 0x11 / 0x13 / 0x19 (the transitions), the end is the start + the row x (the row . 1.1 x `+0x14b0`): along the
 * facing by 1.1 x the muzzle's forward part (9.46 standing, 12.58 crouched, 15.94 prone); else the start +
 * `fStack_10`; the displacement added either way. `'prone-or-transition'` (built, checkpoint 4): the rifle held, the
 * envelope `FUN_00286c90` (a ramp-in / hold / ramp-out weight over `+0x458`, not identified) taken at 0 or under in the
 * locomotion -- so only prone (the stance word 2) or a transition (0x11 / 0x13 / 0x19) takes the muzzle -- on ac's
 * capture of M51 house2's west wall (r0004: standing 6.78 and crouch-walking 9.48 are the centre's, prone 16.04 the
 * muzzle's; research 217 s2.9). `'held'` (checkpoints 1-3): the envelope over 0 on every looped play. `'none'`: the end
 * always `fStack_10`. [reading, pending review: `+0x458` is not identified; owed an RDRAM read of `+0x458` walking]
 * H110 (`WALL_HEAD_LINE_OWNER`): under 'dropped' no head line is cast, so this arm acts on nothing; under
 * 'stand-off-only' the line is cast exactly when this test takes the muzzle; under 'cast' (shipped) as the original.
 */
export const HEAD_LINE_MUZZLE_READING = 'prone-or-transition' as 'prone-or-transition' | 'held' | 'none';
/**
 * The crouched centre's x 1.75 forward wants `+0x21c` bit 2 clear (D:L415356-415358). `'set-while-running'` (built,
 * checkpoint 4): the bit is set while the crouch runs (the stance word crouched, the standing run playing: the port's
 * posture `stand`), clear crouch-walking -- ac's capture of M51 house2's west wall (r0004): crouch-walking 9.48 (the
 * 1.75), the crouch's run 5.85 (none). `'clear'`: never set (checkpoints 1-3). [reading, pending review: the writer of
 * `+0x21c` bit 2 is not read; the run's 5.85 sits 0.7 under the reach plus a 30 Hz move less 1, open with the log's
 * 5.22-5.32 (research 217 s2.9)]
 */
export const CROUCH_RUN_FLAG_READING = 'set-while-running' as 'set-while-running' | 'clear';
/**
 * Prone and turning (`bVar8`: `+0x23c` over 1e-6), a move with a hit is put back where it began (D:L413678-413684);
 * and turning prone (`actor+0x48`) the side lines are swapped for one turned line (D:L415701-415788). `+0x23c` is not
 * identified: 0 (never turning), the two not built. Owed: a read of `+0x23c`'s writer.
 */
export const PRONE_TURN_WORD_PLACEHOLDER = 0;
/**
 * A segment's hit (OT.R97, r0004 the spec; `agent-mail/evidence/segment-body/R0004-SEGMENTS.md` (A), reading, pending
 * review): `'nearest-passing'` (r0004 `FUN_005483d0` 0x54cf30) -- the nearest hit that passes the drop (a normal's y over
 * `max_slope`, a material flagged in bit 0 or 1), none counted when none does; `'nearest-then-drop'` (r0001
 * D:L413409-413457) -- the nearest hit, the segment dropped when it fails. While `FUN_00588030` holds (the knock's falls)
 * r0004 skips the slope drop; the material drop always applies (R0004-SEGMENTS (B)).
 */
export const SEGMENT_HIT_PICK_READING = 'nearest-passing' as 'nearest-passing' | 'nearest-then-drop';
/**
 * PROVEN (a capture of the original running: r0004, ac, 2026-11-04 11:30-11:50Z, `segment-body/jump-near-wall/RESULTS.md`,
 * two identical trials a case): the running jump is NOT refused by the move's stored contact. Run square at M51 g19733's
 * face at full stick and Jump pressed 17.43 from the plane with `+0x10ac` set and CLIMB offered (`+0xed0` 4), the
 * original launched type 8 and carried 64.5 u at 62.3 u/s over the 14-u top -- a standing jump carries nothing; pressed
 * 6.95 out, contact set, type 8 too; the 28-out press (contact clear) and the parallel control, type 8. `'none'`:
 * `Walker.jump` takes the running jump on the speed alone (225 or more squared, D:L440812-440814), as before
 * SEGMENT-BODY. *Was* `JUMP_CONTACT_READING` `'stored-contact'` (now the rejected reading, research 217 s2.9): the r0001
 * decompilation's `FUN_0057e1b0` D:L440815-440819 refuses the launch while `+0x10ac` is set and takes `DAT_003deae8`'s
 * standing jump -- r0001's addresses; on r0004 0x3deae8 holds code (the capture's RDRAM read, `0x00431023`), so the
 * reading is an older build's, which the r0004 capture overrides. The r0004 code agrees (reading): r0004's jump, 0x583490
 * (the desktop recompilation's r0004 output, `sub_00583490_0x583490.cpp`), loads no `+0x10ac` at all, where r0001's
 * (its r0001 output, `sub_0057E1B0_0x57e1b0.cpp`, the load at 0x57e348) does -- the test is deleted (the r0004
 * investigation's G3). Held by `weaponLine.test.ts` (M51, capture-scored; a synthetic twin). R4B-12 (research 385 s1)
 * re-read it natively (R4B.R4): r4 0x583690 compares `|v|^2` with 225 and 0x583694 branches straight to the running jump
 * (0x583760), no load between, in the PINE dump and the served decrypt alike; LATER 614's divergence is r0004's.
 */
export const JUMP_CONTACT_PROVEN = 'none' as 'none' | 'stored-contact';
/**
 * SEGMENT-BODY checkpoint 3: where an airborne body's height comes from. `'altitude'` (built): `FUN_0059b440` adds g dt to
 * the fall speed `+0x133c` and steps the altitude `+0x2e4` by it (D:L456496-456498); `FUN_0059ad30` lands the body when the
 * altitude is under the floor's hit (D:L456313-456322) -- the height is not the resolved displacement's, so the jam,
 * which zeroes `+0xf44..+0xf4c` (D:L413602-413611), stops the move across, not the fall; the records still run along the
 * displacement with the fall in it (`FUN_0054d9a0` D:L416501-416520, research 217 s2.11). `'displacement'`: the height
 * the resolved displacement's y (checkpoints 1 and 2), which held a body falling over a steep face in the air (the sweep's
 * "hung"). [reading, pending review: how the translation's y is taken from `+0x2e4` is not read (D:L459729 copies `+0x20`
 * into it); owed a capture of a SEAL falling past a steep face]
 */
export const AIR_HEIGHT_READING = 'altitude' as 'altitude' | 'displacement';
/**
 * AIR-PROBE (research 399): when and where an airborne body's floor is probed on the segment path, and what a probe
 * with no candidate does. `'frame-end'` (built): one probe a game frame, at the end of the frame's whole displacement --
 * `FUN_005506a0` runs the solve `FUN_005483d0` once and then queues one probe with `FUN_005b0840` (D:L417822-417826);
 * the solve takes the new position in one add, `+0xf54` = the translation + the frame's displacement `+0xf44`
 * (D:L413918), written once from the velocity (`FUN_0054d9a0` D:L416501-416530); `FUN_005b0840` takes `+0xf54` as the
 * probe's origin (D:L467198-467290) and `FUN_00550570` reads the one result in `FUN_005b0420` (D:L417768-417771). No
 * sub-steps, and no airborne exception (the skip bit 0x8 of `+0x1061`, tested at D:L467052, is set only by `FUN_0056de10`
 * D:L432313; airborne is bit 0x20, D:L410535). A probe with no candidate, `DAT_003df1c8` being 1 (r0001 0x3df1c8; r0004
 * byte 0x40a390), takes `FUN_005b0420`'s else branch (D:L467091-467103): the node's translation, y included, back at the
 * last hit `+0x400..+0x408` (`FUN_003157d0`; r0004 0x332d70), the slide speeds `+0x1340` and `+0x111c` zeroed. The
 * height carries on only because the next solve writes the body's y from the altitude `+0x2e4` (`FUN_0059afd0`,
 * D:L413943-413954, D:L456356-456364; research 230), which the branch does not write -- and that write is taken only when
 * the state word is not 10 or `DAT_003dee80`'s test answers (D:L413944-413946). So here x/z go back to the last hit and
 * the frames' fall goes on (what reads the node's y between the miss and the next solve is not read: research 399 s6).
 * The probe is itself gated (D:L467203-467213: bit 0 of `+0xe1`, set by `FUN_0054aa30` D:L415240, or the controller's
 * vtable `+0x2c`), so "once a frame" is an upper bound (research 399 s6). The port's tick is 60 Hz against the game's
 * 30 Hz frame: a frame's move is taken over its ticks, unprobed on the in-between tick and probed on the tick that ends
 * the frame (`airClock`). The in-between tick's x/z is simulation state -- the next tick's walls, the landing pick, a
 * knock, the traversal offers and the room's snapshots read it -- so it is a port deviation of the 60 Hz tick, not a
 * drawing's interpolation (MISSION R8's, as `drawCurY` is). `'sub-step'`: the base's rule
 * (research 86 s6.3, OWNER-5): each tick's move in sub-steps of at most `MAX_SUBSTEP`, each refused when its column has
 * no floor -- which held a running jump at a floorless strip wider than 0.54 at a parapet's foot (MP51, MP62, MP52).
 * [reading, pending review; owed the capture research 399 s7 names]
 */
export const AIR_FLOOR_PROBE_READING = 'frame-end' as 'frame-end' | 'sub-step';
/**
 * LATER 1176 (research 151 section 8; reading, pending review -- a capture comparison and an r0004 memory trace of the
 * original fit it exactly): the frame that brings a walk-off's feet to the floor does not land it. `FUN_0057e050`, pushing
 * `Jump fall` (9), sets `+0x1061` bit 0x02 (D:L440727-440728), which keeps `FUN_0059b440` off its strict landing
 * (D:L456506-456516); `FUN_0059ad30`'s last block (D:L456314-456323) puts the feet on the frame-end floor and clears the
 * bit, leaving the fall speed and the airborne bit. The NEXT game frame adds g dt (D:L456496), hands the speed to the
 * landing and zeroes it (D:L456515-456516) and clears the airborne bit (D:L456528): the damage reads the contact frame's
 * speed + g dt. `'next-frame'`: so here, for a fall under the flag (`FALL_FLAG_READING`: a walk-off; FLE-1); a placed
 * body, a let-go, the launch and a blast knock land on the contact, the bit unset. `'contact-frame'`: the port before LATER 1176.
 * [reading, pending review: the r0004 twins of `FUN_0059b440` / `FUN_0059ad30` not re-read (the trace fits them); whether
 * a jump whose launch has popped (the fall pushed after it) takes the same frame is the same code path, not captured; the
 * port decides by the action, not the bit; a flagged body lifted while RISING is not landed on the next frame: it rides on
 * and lands on its later contact (C3, 2026-12-15: the clamp clears the bit, D:L456314-456323, and the strict landing needs
 * a fall speed >= 0, D:L456513-456514; *was* the fresh review's F2, unmodelled)]
 */
export const LANDING_FRAME_READING = 'next-frame' as 'next-frame' | 'contact-frame';
/**
 * FLE-1 (the fall-leave-edge plan, ruled FLE.R3-R5; research 151 s8-s9; reading, pending review): the walk-off's fall
 * FLAG. `FUN_0057e050` pushes `Jump fall` and sets `+0x1061` bit 1 / clears bit 2 (D:L440726-440728) from
 * `FUN_005af930`'s airborne branch (D:L466967-466969) -- the one place a fall sets it. Under it each game frame
 * `FUN_0059b870` adds last frame's root y minus this frame's to the altitude (D:L439111-439116, D:L456611-456612); the
 * floor test is skipped (D:L456505-456510) until frame K's store goes strictly under the floor, which `FUN_0059ad30`
 * lifts to it and clears the bit (D:L456314-456321) -- the late landing at K+1 (`LANDING_FRAME_READING`). A frame-end
 * probe miss clears the bit too (`FUN_005b0420` D:L467096-467097): that fall lands at K. Built: the port's walk-off sets
 * it on the tick ending its first air frame, after that tick's floor test (the push follows the test, as read); a flagged
 * fall's floor test, lift and hand-off run only on ticks that end a game frame (PF.R8's adaptation, said as such).
 */
export const FALL_FLAG_READING = 'walk-off' as 'walk-off' | 'none';
/**
 * FLE-1: the roots the pose step reads, over the feet (the disc's motion data, constant on their keys -- re-read by
 * `fallRootsDisc.test.ts`): `seal_run` 10.3047, `seal_crouchwalk` 9.3281, the fall clip `seal_runningjump_in_air`
 * 10.5977. The step on air frame 1 is the edge gait's root less the fall clip's; the fall clip's is constant, so later
 * frames add nothing. Built for the single-clip gaits only (FLE.R4): the crouched full-stick run and the crouched walk.
 */
export const FALL_POSE_ROOT_READING = Object.freeze({ run: 10.3047, crouchWalk: 9.3281, fall: 10.5977 });
/**
 * FLE-1, NAMED (not built; FLE-1B): every other gait at the edge -- the standing walk (measured +0.4200 against no step
 * here), the jog, strafes, diagonals, backwards, an unsettled ramp, the standing full-stick run, prone -- takes NO pose
 * step, the flag and the late landing still applying: their roots are the page animator's blends (`bandPick`), unread
 * for the room. The known error: every altitude of such a fall off by the missed step.
 */
export const FALL_ROOT_BLENDED_GAITS_READING = 'no step' as const;
/**
 * FLE-1 / LATER 1240 / LATER 2652 (research 151 s10.4, s10.9; reading, pending review): a body put in the air by
 * `setAirborne` -- a climb popped by a flinch, the death's release, a test's placing -- falls UNDER THE FLAG.
 * `'flagged'`: `FUN_005af930`'s airborne branch pushes the fall with the flag for any living airborne body with none of
 * the listed actions on top (D:L466816-466828, D:L466956-466970, `FUN_0057e050` D:L440726-440728; r0004 the same,
 * `FUN_005b5660` D4:L508175-508188 -> `FUN_005832c0` D4:L481281). MEASURED (a capture of the original, PC 1, r0004,
 * MP8 land01, 2026-12-15; research 151 s10.9): a placed standing body's fall carries the flag from its first fall frame to
 * contact, and the steady drops land a frame after contact (54 u: 156.826 -> 0; 56 u: 164.667 -> 0.0270; 58 u: 164.667 ->
 * 0.0270), as the port does from rest; R145's older 56 u "no loss" is best read as a one-vsync frame of pacing (unrecorded
 * there). Open: the steady 60 u drop's first air frame rises +0.625 u (`FALL_PLACED_HOP_READING`). A corpse
 * takes no flag (C2: the arm is raised only for a body alive at the frame's end); the hang's jump-down does not take it
 * either (`FALL_FLAG_HANG_DROP_READING`). `'not flagged'`: the port before.
 */
export const FALL_FLAG_PLACED_READING = 'flagged' as 'flagged' | 'not flagged';
/**
 * LATER 1816 (research 86 s6.1; OPEN, A PLACEHOLDER -- the name is `*_READING` by the main controller's naming): the clip a
 * FATAL dive landing lays on the corpse. The original's dive landing (`FUN_00580360`), on its dead branch, pushes the clip
 * `FUN_005a0950(actor, 3, 2)` picks (D:L441944). `FUN_005a0950` (D:L458898 onward) has two branches, chosen by the
 * actor's controller callback (`+0xc0`, slot `+0x2c`) and a mask test on `+200` (D:L458906-458920): one reads a count at
 * 0x44d054 (D:L458922) and a list at 0x44d058 (D:L458931), falling back to `DAT_0044d0c4` (D:L458933, D:L458936); the
 * other a count at `DAT_0044ce74` (D:L458943) and a list at 0x44ce78 (D:L458952), falling back to `DAT_0044cee4`
 * (D:L458954, D:L458959). BOTH PICK AT RANDOM among the entries (`FUN_00197740()` modulo the count, D:L458928-458929,
 * D:L458949-458950). The lists' entries for (3, 2) are unread, so `'landDeath'` (`Land forward`) is the PORT'S STAND-IN,
 * not a reading; if the count there is over 1 the port's one fixed clip differs from the original's random choice in
 * KIND, not only in value. Settles it: the two lists' entries for (3, 2) read at their data, which branch a dying SEAL's
 * actor takes, and the count; or a capture of fatal dive landings reading the clip id pushed, over several trials.
 */
export const DIVE_LAND_DEATH_CLIP_READING = 'landDeath' as const;
/**
 * [c]'s first-frame height step, in units (research 151 s10.9, s5; named on C113's stricter reader's fix-before-landing
 * finding, 2026-12-16: *was* a literal 0 at `setAirborne`'s arm, the hop named in prose only): what the flagged push of a
 * body put in the air adds to its altitude at its first air frame's end. `0`: the port's placed body falls from rest.
 * MEASURED otherwise for a placed standing body: PC 1's steady drops rise +0.625 u on their first air frame (0x9 at f2),
 * taking 60 u to frame 22 (172.508 -> 0.1444) where the port gives 164.67 -> 0.02702 (`fallFlagEntries.test.ts`'s
 * `it.fails`); not the standing pose step (`seal_stand`'s root 11.4844 over the fall clip's 10.5977: 0.887); its source
 * unread. Also the arm of the flinch's pop of the jump-down in its PUSH (`Traversal.flinchPop` -> `setAirborne`), whose own
 * pose step `FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER`'s row bounds. Settled by: the fall push's pose step for a standing body
 * at rest (`FUN_0059b870` D:L456611-456612) read with the stand play's root at that phase, and a placement logged per
 * vsync with the stack's phase.
 */
export const FALL_PLACED_HOP_READING = 0;
/**
 * PLACEHOLDER (named; the blind reader of 970419aec1, F1, research 151 s5): the pose step of the flagged push after a
 * flinch pops the hang's jump-down (0x24) in its FALL (`flagFall`). Under the flag `FUN_0059b870` adds the last frame's
 * posed root height less this frame's (D:L456611-456612), on the push's own frame: the jump-down's root at the pop less
 * the fall clip's 10.5977. Once the jump-down's play PHASE (the play's `+0x1c`) is past 0.2 -- the original compares the
 * phase with 0.2, not seconds (`FUN_0059afd0` D:L456390-456394; r0004 `FUN_005a0af0` D4:L497414-497418) -- it writes no
 * root (`HANG_DROP_ROOT_READING`), so the posed root is the clip's own -- on the disc's `seal_hang_jumpdown`
 * (`MOTION_P.ZAR` through `clipsFromPack`) 21.297 at its key time 0.24 s down to 6.793 at 0.72 s, 11.398 on its held last
 * key (the clip's own times: when they fall in play depends on its playback): the step between -3.80 and +10.70 u, large
 * where the pop comes early. Unread: what tops the stack after the pop, and on which frame the flag rises (the port raises it at
 * the current air frame's end, right only if the hit's pop runs before the victim's driver). Zero, the port before,
 * stands in. Settled by: an r0004 capture of a seat shot during the hang drop's fall logging `+0x14c4`, `+0x2e4`, the
 * `+0x1061` byte and the stack's top per frame around the hit; or those reads at the source.
 */
export const FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER = 0;
/**
 * C4 (research 151 s10.8; reading, pending review, supported by a capture): the hang's jump-down ("Hang jump down",
 * 0x24) falls WITHOUT the flag. HANGDROP-PC1 (PC 1, r0004 on the online pair, 2026-12-16; a capture of the original, one machine, three trials, not scored by the harness): per game frame from the let-go the `+0x1061` byte read 0x04 on every frame
 * f0-f40 (bit 1, the fall flag, never set), the state word `+0x174` read 0 from f1, and the fall speed `+0x1340` grew
 * 7.841 a frame (f10-f19) to the landing; `viewer/test/hangDropPc1.devdisc.test.ts` compares the port's flag (no frame-K
 * lift) and its per-frame step with those values within the capture's spread (0.001). The two readings first weighed are
 * WITHDRAWN: (i)'s mechanism (the state staying the hang's 4, the airborne step skipped, `+0x2e4` == `+0x404` from 0.2 s)
 * is false by the capture; (ii) holds for the speed (the airborne step runs, gravity's step each frame) but not for the
 * flag (the push that would carry it never sets it). Not this constant's, and not cured: the drop's own motion
 * (HANG-DROP-FALL: the port lands at its frame 14 at 53.74 u/s, the original at f20 at 78.41) and the entry
 * (HANG-ENTRY). The flinch pops of a climb (`Traversal.flinchPop`) are not this path: the flinch's pop rewrites the state
 * word from a play (`+0x174` written from a play only at a pop, `FUN_0028da00` D:L135104; research 230), the airborne
 * step runs, and the flinch in the air is pushed the flagged fall (D:L440726-440727).
 */
export const FALL_FLAG_HANG_DROP_READING = 'not flagged' as 'not flagged' | 'flagged';
/**
 * LATER 2652 [b] (research 151 s5, s10; a reading, pending review, on the source): the air tick's push of `Jump fall` --
 * a body in the air with neither the launch nor the fall on top, i.e. a running jump whose launch ran out (2.21 s) in the
 * air -- carries the flag. `'flagged'`: the airborne branch's push (`FUN_005af930` D:L466956-466970 -> `FUN_0057e050`,
 * the flag D:L440726-440728; r0004 `FUN_005b5660` D4:L508175-508188 -> `FUN_005832c0` D4:L481281), the push whose flag
 * the r0004 trace shows on a walk-off (research 151 s8.4); the fall lands a game frame after its contact frame.
 * `'not flagged'`: the port before. Who meets it (research 151 s5's row, s10.6, s10.10 (5)): on the page, only a flight
 * longer than the launch -- about 350 u under the take-off, a landing far past the deadly speed, lethal flagged or not.
 * In the ROOM also an ordinary running jump whose seat's commands were dropped mid-flight: the dropped stretch runs the
 * launch's clock with the body held (`elapse`), so its 2.21 s can run out mid-flight, even mid-rise, and the next movement
 * ticks push the flagged fall; it lands a frame after contact, 7.84 u/s faster -- on flat ground under the light speed
 * (no damage), off a ledge or a drop able to cross it or move the loss (`roomFall.test.ts` (5)). Settled by: a capture of
 * a running jump off a drop longer than the launch, the flag and the fall speed logged per frame.
 */
export const FALL_FLAG_AIR_PUSH_READING = 'flagged' as 'flagged' | 'not flagged';
/**
 * PLACEHOLDER (named; the second reader's finding (3) on C105 6a606ee91f, research 151 s5): the pose step [b]'s flagged
 * air push adds to the altitude. Under the flag `FUN_0059b870` adds the last frame's posed root height less this frame's
 * (D:L456611-456612; the last saved at D:L439111-439116 by the play's advance `FUN_0057a330`, which the driver runs at
 * D:L418454, after the push at D:L418169), so the push's own frame takes one. The frame before the push is the launch's
 * pop frame (`FUN_00582540` D:L418193; the push waits a frame, `launchPopped_`), and what tops the stack after the launch
 * pops in the air -- the root posed on that frame -- is unread. The disc's roots bound it: the launch's own 10.5742
 * (`seal_runningjump_launch`; `RUNNING_JUMP_ROOT` rounds it to 10.57) gives -0.0234 against the fall clip's 10.5977
 * (`FALL_POSE_ROOT_READING`; both through the repository's reader, `fallRootsDisc.test.ts`), the standing idle's
 * 11.4844 +0.887, the crouched run's 10.3047 -0.293. Zero, the port before, stands in; the fall clip's root is constant on
 * its keys, so no later frame adds anything. Settled by: the stack's top after `FUN_00582540` pops the launch in the air,
 * read with its play's root at that phase; or an r0004 capture of a running jump off a drop longer than the launch
 * logging `+0x14c4` (the posed root's y), `+0x2e4` and the stack's top per frame around the pop and the push.
 */
export const FALL_AIR_PUSH_POSE_STEP_PLACEHOLDER = 0;
/**
 * FLE-1, NAMED: the crouch walk's pose step is taken on the forward, settled case on a level or downhill top, no water;
 * the slope scale uphill, water, the other classes and the band pick's result at that speed are unread (FLE-1B).
 */
export const FALL_ROOT_CROUCH_BAND_READING = 'forward, settled, level or downhill, dry' as const;
/**
 * FLE-1, NAMED: the walk-off from the peek states (`+0x174` 3, 9, 10: `FUN_0057df20` sets the bit without the clip,
 * D:L440678-440679) and the two other clears of bit 1 (`FUN_00550ef0` D:L418164-418165 under the dive; `FUN_00553ea0`
 * D:L419830-419831) are not followed: those paths keep today's behaviour.
 */
export const FALL_FLAG_OTHER_PATHS_READING = 'not followed' as const;
/**
 * FLE-1 (the fresh review's F1): a GLIDED move does not arm the flag. The push and the bit are skipped while the dive is
 * current (`FUN_00577e40(actor, DAT_003def08)`, D:L466957; `DAT_003def08` is "dive_to_prone", research 80 s0, research 392)
 * -- the dive's carry off an edge (`./traversal`'s `glide`) keeps today's landing, as the plan's item 2 says. The other
 * glides keep today's landing too: the bot navigation's probe walker (no original: the bots' scratch walker, whose
 * airborne glides `clearBody` discards); and the hostage follower's `glideAi` -- TWO READINGS, recorded (parity clause 7):
 * (a) a hostage runs the SEAL body's update `FUN_00550ef0` (research 334, 433), which calls `FUN_005af930` (D:L418169),
 * whose branch pushes `FUN_0057e050` unless action 9, the dive or `FUN_0057e130`'s predicate -- so the source predicts a
 * hostage's walk-off IS flagged; (b) the AI controller's terms of that predicate (`FUN_0057e130` / `FUN_00589900`) are not
 * read. The unchanged behaviour is kept (the fresh re-review's F-a). Settles it: that read, or a rig walk-off of a hostage.
 * Only a walked tick's walk-off (`step60` -> `move` -> `groundEndpoint`) arms it.
 */
export const FALL_FLAG_GLIDE_READING = 'not armed' as const;
/**
 * AIR-PROBE (research 399): the airborne probe's origin. `'feet'` (built): the column at the body's own x/z at the
 * frame's end, the origin's y the feet as the tick found them + `probeLift` (the sub-step's pick, `airStep`, had the
 * same gap). The original's origin is `+0xf54..+0xf5c` after the frame's step -- its y `+0xf58`, raised to at least
 * `DAT_0066aab8` (D:L467218-467220) -- plus the root node's offset turned by the body's matrix (`FUN_005b0840`
 * D:L467215-467256); the offset's size in a jump and the y the pick is made from are not measured, so the port probes
 * at the feet, as every other pick of the mover does. [placeholder: settled by the research 399 s7 capture's
 * `+0xf54..+0xf5c` beside the probe's origin]
 */
export const AIR_PROBE_COLUMN_PLACEHOLDER = 'feet' as 'feet';

/** One of the body's segments: its two ends and the line it stands for (0 the low ones, 1 the head line; PB-3b). */
interface BodySegment { a: [number, number, number]; b: [number, number, number]; line: 0 | 1 | 2 }
/**
 * The head node's height over the feet at each stance idle's first key (`MOTION_P.ZAR`, the port's forward kinematics
 * on `seal_A_scuba`'s tree, research 217 s2.2): `seal_stand` 17.394, `seal_crouch` 10.138, `seal_prone` 3.637 (research
 * 180 s1.4's).
 */
const IDLE_HEAD: Readonly<Record<'idle', Readonly<Record<Stance, number>>>> = {
  idle: { stand: 17.394, crouch: 10.138, prone: 3.637 },
};
/** The head line over the head node: + 2 (D:L415443). */
const HEAD_LINE_LIFT = 2;
/**
 * The heights over the feet the original's probes stand at in `stance` at rest: the low probe, then the head line (PF-16).
 * H110: the walk meets walls at the head line's height under `WALL_HEAD_LINE_OWNER` 'cast' (shipped) and, on its
 * muzzle arm only, 'stand-off-only' (`Walker.probeHeights`, `Walker.bodySegments`); these are the original's heights.
 */
export function wallProbeHeights(stance: Stance): readonly [number, number] {
  return [WALL_PROBE_READING[stance].h, IDLE_HEAD.idle[stance] + HEAD_LINE_LIFT];
}
const POSED_CLASS = ['right', 'forward', 'left', 'back'] as const;
/**
 * AIR-HEAD-LINE: the head node's height over the feet under the airborne action `air` (`AIR_POSED_HEAD_READING`): its
 * clip's key at the action's clock (`t` x (n - 1) / `oneShotSeconds`, held at the last key), the greater of the two
 * keys about it; null for an action that plays neither airborne clip (a blast's `fallForward` / `fallBackwards`: not
 * measured, the caller keeps the idle head).
 */
/** The fall the air push starts, at its first key: what the walls of the push's frame read (`Walker.airHeadPush_`). */
const AIR_PUSH_HEAD: Pick<MoverAction, 'name' | 't'> = Object.freeze({ name: 'fall', t: 0 });
export function airPosedHead(air: Pick<MoverAction, 'name' | 't'>): number | null {
  const row = air.name === 'launch' ? AIR_POSED_HEAD_READING.launch : air.name === 'fall' ? AIR_POSED_HEAD_READING.fall : null;
  if (!row) return null;
  const k = Math.min(row.frames - 1, Math.max(0, (air.t * (row.frames - 1)) / oneShotSeconds(row.playback, row.frames)));
  return Math.max(row.head[Math.floor(k)]!, row.head[Math.ceil(k)]!);
}
/**
 * The head line's height over the feet (`FUN_0054aa30` D:L415441-415443: the head node as posed + 2) for the body in
 * `posture` on the ground state `ground` (`WALL_HEAD_LINE_READING`): moving on the ground the posed head of the clip it
 * plays (`POSED_HEAD_READING`; standing, the row of the stick's class, `moveClass`); in the air (`air`, the airborne
 * body's action, standing) the posed head of the jump clip at its key (`airPosedHead`, AIR-HEAD-LINE); else -- at rest,
 * `busy` (a one-shot owning the body, an airborne action no table holds, or a crouched or prone body in the air), or
 * `'idle'` -- the stance's idle head (`wallProbeHeights`).
 */
export function wallHeadLine(posture: Stance, ground: GroundMotion, busy = false, air: Pick<MoverAction, 'name' | 't'> | null = null, raised = false): number {
  // LATER 1201: the raise picks the table (`POSED_HEAD_AIMED_READING`); the raise envelope's ease between them is not
  // followed (the command's state, +0xf74's 1 up / 2 down, picks it whole).
  const T = raised ? POSED_HEAD_AIMED_READING : POSED_HEAD_READING;
  const idle = (raised ? POSED_HEAD_AIMED_READING.idle[posture] : IDLE_HEAD.idle[posture]) + HEAD_LINE_LIFT;
  if (WALL_HEAD_LINE_READING !== 'posed') return idle;
  if (air) {
    // AIR_POSED_HEAD_READING: standing only -- whether the original plays the standing in-air clips for a crouched or
    // prone body in the air (a crouch walk or a crawl off a ledge) is unread; those keep their idle head.
    if (posture !== 'stand') return idle;
    const head = airPosedHead(air);
    return head === null ? idle : head + HEAD_LINE_LIFT;
  }
  if (busy || ground.state !== posture) return idle;
  if (posture === 'crouch') {
    const c = T.crouch;
    const head = ground.cls < 0 ? Math.max(c.forward, c.back, c.right, c.left) : c[POSED_CLASS[ground.cls as 0 | 1 | 2 | 3]];
    return head + HEAD_LINE_LIFT;
  }
  if (posture === 'prone') return T.prone + HEAD_LINE_LIFT;
  const f = Math.abs(ground.forward) <= FORWARD_DEAD ? 0 : ground.forward, m = Math.min(1, Math.hypot(f, ground.right));
  if (m === 0) return idle;
  // The standing blend is picked by the stick, not a held class (`locomotion`; the ground state keeps none standing):
  // its class here only picks the table's row, the row holding its two diagonals.
  const row = T.stand[POSED_CLASS[moveClass(ground.right, f, -1) as 0 | 1 | 2 | 3]];
  // LATER 1169 (B): interpolated between the two samples (was: the greater of the two); under 0.1 the 0.1 sample. The
  // lowered table so taken meets the original's run head at 0.75 (16.777 against 16.775-16.782) and at 1.0 (15.761
  // against 15.751-15.758; `HEADCHAIN-READ.md`).
  const x = Math.max(0, m * 10 - 1), lo = Math.floor(x), hi = Math.min(9, lo + 1), t = x - lo;
  return row[lo]! + (row[hi]! - row[lo]!) * t + HEAD_LINE_LIFT;
}
/**
 * `FUN_00552ec0`'s prone gate (D:L418935-418940): from stand or crouch, `FUN_0054d620(11.2, 8.0, step_height x 0.5)`
 * (D:L416194-416363) refuses the change when an obstacle meets either of two segments from the feet + `lift` x
 * `step_height` (3.25; D:L416270-416274): `ahead` along the facing (the actor matrix's row +0x20 negated, x 11.2) and
 * `behind` against it (x 8.0; D:L416259-416269), cast together by `FUN_005ab590` (D:L464473). PF-05's second fix
 * round brings it forward from PF-15 (only its prone half). [reading: the segments are turned by the rotation from up
 * to the vector at `actor+0x410` (`FUN_00306d40`, D:L416290), taken as none (level ground); `FUN_005ab590`'s material
 * filter (`DAT_0044f358`): `stanceGateMeets`, LATER 2134.]
 */
export const PRONE_GATE_READING = { ahead: 11.2, behind: 8, lift: 0.5 } as const;
/**
 * LATER 2134 (a reading, pending review): what the stance gates' segments meet -- a wall (`isWallSurface`) that
 * `FUN_005ab590`'s material filter counts (D:L464532-464548): the polygon's material entry (`DAT_0044f358[m]`, an index
 * past the end -> 0) is PASSED OVER when VOLUMETRIC (`+0x3c` bit 0) or LIQUID (bit 1); an empty entry counts. So a bush,
 * a leafy tree, volumetric grass or water refuses no stance (the Crossroads planters' report). The transcription's third
 * clause, PENETRATION exactly 1.0 without PICKUP, is NOT applied (`STANCE_GATE_PENETRATION_PASS_PLACEHOLDER`): an
 * INVISIBLE_DI or ACTION face refuses as any wall. [the index is the material byte straight into the table
 * (`FUN_002dc1d0` maps byte 0 to the map's DefaultMaterial, which the mover does not hold: byte 0 here is UNKNOWN, which
 * counts -- a departure only on a map whose default is one of the passed-over kinds)]
 */
export function stanceGateMeets(p: WorldPoly): boolean {
  if (!isWallSurface(p)) return false;
  const m = p.material & 0xff;
  const e = CAMERA_CLASS_MATERIALS[m < CAMERA_CLASS_MATERIALS.length ? m : 0];
  if (!e) return true;
  const penetrationPass = STANCE_GATE_PENETRATION_PASS_PLACEHOLDER && e.penetration === 1 && !e.pickup;
  return !(e.volumetric || e.liquid || penetrationPass);
}

/**
 * STANCE-GATE PENETRATION CLAUSE (the main controller's ruling, 2026-12-05, between two readings of the original; a
 * placeholder: the original's own behaviour is unknown, NOT APPLIED). The transcription of `FUN_005ab590`'s filter
 * (D:L464532-464553) passes over a hit whose material's `+0x24` (PENETRATION, key 0x3f3728, D:L181383) is exactly 1.0
 * without PICKUP -- the clause at D:L464552. A capture of the original contradicts it: at M51's fence
 * `worldmodel/noreg_343344/g15582` the prone press is refused 7.00-7.75 u from the plane and taken from 8.00 (ac's capture,
 * research 217 :1222-1226, proven), and the fence is INVISIBLE_DI -- flags 0, PENETRATION 1 on all its polygons -- by
 * box-prb1's probe (`test/stanceGateFaces.probe.test.ts`, a047ebd0e5; a dev-disc read on a box, not a capture), which
 * also found every planter face the capture STANCE-PLANTER-r0004 turns on settled by the VOLUMETRIC clause alone
 * (LEAFY_TREE) and turret 1's RMG_turret face on MP72 INVISIBLE_DI. So false: the clause passes nothing over. What would
 * settle it: a trace of `FUN_005ab590`'s loop at the fence in the original (which entry +0x24 reads, and its value for
 * material 3), or the runtime value at +0x24 of material 3's entry; and a capture of a stance press beside an
 * ACTION-material face. Research 217 §1.1a.
 */
export const STANCE_GATE_PENETRATION_PASS_PLACEHOLDER = false as boolean;

/**
 * `FUN_00552ec0`'s crouch gate (D:L418952-418966; PF-15, research 217 §1): from stand or prone, `FUN_0054d620(ahead,
 * 7.0, step_height x 1.2)` must find no obstacle -- the prone gate's two segments, `ahead` along the facing and 7.0
 * against it, at the feet + 7.8. `ahead` is `|v| x scale` from stand and `|v| + pronePad` from prone (D:L418958-418963),
 * where `|v|` is the horizontal length of `actor+0x14b0` -- the `firepoint`'s offset from the feet, written each tick
 * by `FUN_005df450` -> `FUN_005df930` (D:L493889; the node 0x660410), not a speed (`CROUCH_GATE_REACH_READING`). A
 * remote body asks nothing (`IsRemote`, the controller's vtable +0x34: research 193). [reading: the segments level, the
 * material filter `stanceGateMeets` (LATER 2134), as `PRONE_GATE_READING`'s; what a refusal does to the request
 * `actor+0x374` is `STANCE_REFUSED_REQUEST_READING`'s (r0004: dropped, bar a crouch with the rifle up)]
 */
export const CROUCH_GATE_READING = { scale: 1.2, pronePad: 0.5, behind: 7, lift: 1.2 } as const;
/**
 * The crouch gate's `|v|` (`CROUCH_GATE_READING`): the M4's `firepoint` (research 79 §3: (7.7854, 0.8338, 0) in the
 * rifle's node) as the port poses it on `seal_A_scuba`'s hand (`./heldItem` `muzzleOf`) at the first key of `seal_stand`
 * (9.03 from the feet, level) and of `seal_prone` (14.59) -- the idle the press is taken from, the rifle in hand, both
 * ends one value. [reading: measured on the port's pose, not the console's; the posed clip, the pistol's shorter reach
 * and the other models' are not followed -- owed a capture of `actor+0x14b0` standing and prone, research 217 §1.3]
 */
export const CROUCH_GATE_REACH_READING = { stand: 9.03, prone: 14.59 } as const;

/**
 * The stances. The bands are `motion.rdr`'s (W2.R2); the actor's per-stance speed table at `actor+0x528` is read
 * by stance `actor+0x174` in `FUN_0058bb50` (lateral) and `FUN_0058bc00` (forward/back).
 *
 * - **Stand.** `seal_run` 65, `seal_run_bw` 37, `seal_rstrafe` / `seal_lstrafe` 65. Root **11.484**, measured:
 *   `skel_root` of the five standing actors in the console dump `logs/parity/spawn_pcsx2.rdram` (32 node pointers at
 *   `+0x64`, the CZBodyPart layout, the W2.3 decode). With it `FUN_0029a950`'s ramp is at its top (fVar9 = 10), a
 *   standing look-at target 21.48 over the feet, which is where `dynamics.rdr`'s `cam_*_aim` y 20.5 sits.
 * - **Crouch.** `seal_crouchwalk` 14.8, `_bw` 13.5, `seal_crouchstrafe_right_fast` / `_left` 15. Root **5.504**,
 *   measured: the player at spawn in the same dump is crouched -- its root is under the game's own stance test
 *   `node[0].y < 9.0` (`FUN_00584c60`, research 17 section 8) and its right knee is on the ground at 0.54. Research
 *   17 section 1 called 5.504 "standing idle"; the dump's reading contradicts it (under review: W2.1 and W2.2c settle
 *   it).
 * - **Prone.** `seal_prone_crawl` 11 each way (`motion.rdr` has no backward crawl with a positive `max_velocity`;
 *   `FUN_00583500` plays the crawl at `-|forward|` backing up, the clip reversed), `seal_prone_rstrafe` /
 *   `_lstrafe` 5.5. Root `PRONE_ROOT` 2.168 (555/256). Going prone is gated (`PRONE_GATE_READING`, `FUN_00552ec0`).
 *
 * Each stance meets walls with its size class's probe (`WALL_PROBE_READING`, PF-16) and the head line
 * (`wallProbeHeights`), not a column.
 */
export const STANCE: Readonly<Record<Stance, StanceBody>> = {
  stand: {
    bands: { forward: band('seal_run'), back: band('seal_run_bw'), right: band('seal_rstrafe'), left: band('seal_lstrafe') },
    rootY: 11.484, probe: WALL_PROBE_READING.stand,
  },
  crouch: {
    bands: { forward: band('seal_crouchwalk'), back: band('seal_crouchwalk_bw'), right: band('seal_crouchstrafe_right_fast'), left: band('seal_crouchstrafe_left') },
    rootY: 5.504, probe: WALL_PROBE_READING.crouch,
  },
  prone: {
    bands: { forward: band('seal_prone_crawl'), back: band('seal_prone_crawl'), right: band('seal_prone_rstrafe'), left: band('seal_prone_lstrafe') },
    rootY: PRONE_ROOT, probe: WALL_PROBE_READING.prone,
  },
};

/** A stance's bands, root and wall probe (`STANCE`). */
export function stanceBody(stance: Stance): StanceBody {
  return STANCE[stance];
}

/** The skeleton root's height over the feet in a stance: W2.1's camera stands on `rootY + ramp(rootY)`. */
export function rootY(stance: Stance): number {
  return STANCE[stance].rootY;
}

/** `FUN_00586c10`'s snap: an axis past `at` whose wish jumps faster than `rate` a second takes the wish at once. */
const SNAP = { right: { at: 0.78, rate: 7.8 }, forward: { at: 0.9, rate: 9 } } as const;
/** `FUN_00583350`'s dead zone on the forward axis (`DAT_003f3428`, 0.03 in the ELF's data). */
const FORWARD_DEAD = 0.03;
/** `max_slope` as the game keeps it, a cosine: 0.642788 for 50 degrees (research 17 section 8 `+0x18`). */
const MAX_SLOPE_COS = Math.cos((SEAL_TUNING.maxSlopeDeg * Math.PI) / 180);
/**
 * PROBE-ORIGIN (LATER 785; research 80 s7): r0004's floor under the floor probe's lift, by the stance word (`actor+0x174`,
 * the port's `stance` -- OBF-23's label; a crouch run keeps it at 1, D:L444175-444187): 11.48 (`0x4137ae14`) for word 0,
 * 5.0 for word 1, else 0. r0004's twin of `FUN_005b0840`
 * (0x5b6620) adds 20 instructions after the bone lift, 0x5b67f8-0x5b6844 (disassembly in
 * `agent-mail/evidence/eph-hunt-2026-11-01/r0004-offsets/probe_origin_place.out` section 2): `if !(C <= lift) origin +=
 * C - lift`, so the lift is max(the skeleton root's posed height, C). r0001 has no floor (D:L467252-467257); r0004 is the
 * spec (OT.R97). PROVEN for posture 0 and 1 by a memory trace of r0004 compared value for value
 * (`agent-mail/evidence/jump-air/ORIGIN-TRACE.md`, PCSX2 slot 5, 3 trials): 11.480 standing still, walking, running and
 * in the running jump's launch (the root under the floor), 5.504 crouched (the crouch root over 5.0), and every one of
 * 2034 frames fits max(the root of the previous frame, C) to 0.0001 -- held by `test/probeOrigin.test.ts` and
 * `test/jumpAir.test.ts`. Retires the port's former step lift 5.5 (the PCSX2 spawn image's: the crouched player's root)
 * and JUMP-AIR's launch-only switch (research 80 s7, research 86's table).
 */
export const PROBE_LIFT_FLOOR_R0004: Readonly<Record<Stance, number>> = Object.freeze({ stand: 11.48, crouch: 5.0, prone: 0 });
/**
 * The prone body's root term under the probe's lift, the prone stance's root `PRONE_ROOT` 2.168 over r0004's prone floor 0
 * [reading: untraced -- the origin trace has no prone row; settled by a prone case of the same r0004 trace
 * (`agent-mail/evidence/jump-air/ORIGIN-TRACE.md`'s harness, `probe.ts --origin`), research 80 s7].
 */
export const PROBE_LIFT_PRONE_READING = PRONE_ROOT;
/**
 * The standing jump's root term (`'floor'`) [reading]: the trace reads `seal_jump`'s root rising over the floor to 15.059
 * (one frame lagged; ORIGIN-TRACE.md case (d)), but the probe takes no clip's root height (`actionRoots` keeps the y keys
 * since AS-34, read for the bloom's rise alone, `Walker.carriedAir`; the room has no posed skeleton), so the standing jump
 * lifts by the standing floor, 11.48. Settled by the clip's
 * `skel_root` y per frame carried to the mover, one tick lagged under max() (research 80 s7).
 */
export const STANDING_JUMP_PROBE_ROOT_READING = 'floor' as 'floor';
/**
 * The airborne root term outside the running jump's launch (`'stance-root'`) [reading]: a fall, a dive, the jump after
 * its launch keep the stance's ground root under max() -- standing under the floor (11.48), crouched 5.504, prone 2.168 --
 * though the air clips' own roots are not carried; only the launch was traced airborne (ORIGIN-TRACE.md case (a)).
 * Settled by a trace of a walk-off fall and a dive (research 80 s7).
 * FLE-1 (not reconciled, unchanged): the same root read another way -- the rig read `+0x14c4` = 10.3047 at a crouch
 * run's edge (`FALL_POSE_ROOT_READING`, research 151 s9.5) against research 80's trace; settled by the writer of `+0x14c4`.
 */
export const AIR_PROBE_ROOT_READING = 'stance-root' as 'stance-root';
/**
 * The crouch run's root term (the stance word 1 on the standing run's body, `posture` stand) [reading]: 10.02, the
 * lowest run root the r0004 origin trace reads (ORIGIN-TRACE.md case (a), action 2 frames: 10.02-10.79), so the lift is
 * max(10.02, 5.0) = 10.02 where posture 0's floor would give 11.48 (review 1 F2). The run's root moves through its
 * frames; settled by the run clip's `skel_root` y per frame carried to the mover, one tick lagged (research 80 s7).
 * FLE-1 (not reconciled, unchanged): the same root read another way -- the rig read `+0x14c4` = 10.3047 at a crouch
 * run's edge (`FALL_POSE_ROOT_READING`, research 151 s9.5) against research 80's trace; settled by the writer of `+0x14c4`.
 */
export const CROUCH_RUN_PROBE_ROOT_READING = 10.02;
/**
 * A stance transition's probe lift (`'target'`) [reading]: the target posture's value from the transition's first tick
 * (the stance the mover took, `stance_`), where the trace reads the root's own curve, 5.508 to 10.863 in stand -> crouch
 * (ORIGIN-TRACE.md case (e)). Settled by that curve carried per frame (research 80 s7).
 */
export const PROBE_LIFT_TRANSITION_READING = 'target' as 'target';
/** `seal_runningjump_launch`'s root over the feet, constant over its keys (research 80 s2.2; the disc pin `test/jumpAir.test.ts`). */
export const RUNNING_JUMP_ROOT = 10.57;
/** The root term by posture on the ground: standing under the floor (the trace's 11.480), crouched and prone their roots. */
const PROBE_ROOT: Readonly<Record<Stance, number | null>> = Object.freeze({
  stand: null, crouch: STANCE.crouch.rootY, prone: PROBE_LIFT_PRONE_READING,
});
/**
 * The floor probe's lift over the feet for a body in `posture` (PROBE-ORIGIN, `PROBE_LIFT_FLOOR_R0004`): max(`root`, the
 * posture's floor) -- the root by default the posture's on the ground (`null`: under the floor). 11.48 standing, 5.504
 * crouched, 2.168 prone. The mover's own pick is `Walker.probeLift`; a spawn and the page's and the room's picks for a
 * standing body take `probeLiftOf('stand')`.
 */
export function probeLiftOf(posture: Stance, root: number | null = PROBE_ROOT[posture]): number {
  const floor = PROBE_LIFT_FLOOR_R0004[posture];
  return root === null ? floor : Math.max(root, floor);
}
/**
 * The lift for a body by its stance word (`actor+0x174`, `word`) and the body drawn (`drawn`, the posture): a crouch run
 * (word crouch on the standing run's body) takes `CROUCH_RUN_PROBE_ROOT_READING` under the crouched floor; every other,
 * `probeLiftOf(word)`. The local mover's (`Walker.probeLift`); a remote body has no stance word (`./remotePlayers`
 * `REMOTE_PROBE_STANCE_READING`).
 */
export function probeLiftFor(word: Stance, drawn: Stance): number {
  return word === 'crouch' && drawn === 'stand' ? probeLiftOf('crouch', CROUCH_RUN_PROBE_ROOT_READING) : probeLiftOf(word);
}

/**
 * r0004's near-vertical floor push [reading] (OT.R97; research 217 section 2.8). r0004's twin of `FUN_0054f330` (r4
 * 0x554180-0x554354) adds, for a standing or crouched body on a floor that slides (steeper than `max_slope`, its extent
 * read, `SLIDE_SPAN_MIN` or more tall): when the slide has not started (`+0x1340` 0, r4 0x554248-0x554258), the floor's
 * `n_y` is under `normalY` (`0x3dcccccd`, r4 0x554260-0x554278) and the actor matrix's third row -- the back axis
 * (research 86 section 3.8) -- has a positive dot with the floor's horizontal normal (r4 0x554280-0x5542a0: the body
 * faces into the face), the carried velocity is zeroed (`+0x1350..+0x1358`, r4 0x5542a4-0x5542d0) and the floor is
 * stored as the contact record `+0x1100` (`FUN_005b0c10`'s twin, r4 0x5b6a60, which in r0004 keeps a face only when it
 * is steeper than `max_slope`). The slide's driver then pushes off that record after `FUN_0054edf0` (D:L416578-416613):
 * `FUN_0054a6d0` (D:L414410-414469) with `distance` (`0x40c00000`, D:L416613) raises the frame's displacement on each
 * axis to the face normal times `distance * (1 - t) * gain` (`gain` 0.7, D:L414448), `t` the moved feet's distance in
 * front of the face's plane over `distance` along the horizontal normal (`FUN_00286db0`, `FUN_00286e20`). A standing
 * body's record is cleared by the tick's own probe (D:L467106-467121, bit 0 from `FUN_0059afd0` D:L456356-456361, or
 * the miss D:L467101), and that probe is taken after the push in the same frame: the driver is slot +0x18
 * (`entity_tick`, D:L145096-145108; its +0x28 call D:L418458 reaches `FUN_0054d9a0`), the move and the probe's queue
 * slot +0x20 (`FUN_005506a0`: `FUN_005483d0` clears bit 0 and calls `FUN_0059afd0`, D:L413942-413945; `FUN_005b0840`),
 * the take slot +0x24 (`FUN_00550570` D:L417771) -- `entity_post_tick` runs every object's +0x20, then every +0x24
 * (D:L145065-145071), after `entity_tick` (D:L50925, D:L50929). So the push is the one tick's, in r0001's frame; r0004's
 * `FUN_005483d0` changed (+113 words) and its bit-0 write is not re-read there: if r0004's record outlived the frame,
 * tick N+1 would push again (t about 0.7, about 1.26 more along the normal) -- owed, a capture settles it (research 217
 * section 2.8). r0001 has none of it: there such a body slides by `n_y` times its
 * speed, about 0.001 a tick, into whatever lies off the face's foot (MP51-FLOOR-TRAP: a hole, so it never moved).
 */
export const STEEP_FLOOR_CONTACT_READING = { normalY: 0.1, distance: 6, gain: 0.7 } as const;

/**
 * R4P-107 (FEEL-M-PRONESLOPE; research 217 section 2.8; reading, pending review): the same r0004 push's PRONE block.
 * `FUN_0054f330`'s twin, with the slide not started (r0004 `+0x1344` 0; r0001 `+0x1340`), gives a prone body the same zeroes and contact record
 * with no `n_y` test and no facing test (r4 0x5542e0-0x554328); the record is kept only for a face steeper than
 * `max_slope`, i.e. a sliding floor. The driver's push off it (r0001 `FUN_0054a6d0`, D:L414410-414469) takes the prone distance
 * `max(min, |scale x the back axis . n|)` in place of the standing 6 (r0001 D:L416578-416613; the product through `fabs`
 * before the floor: r0004 0x552e98, r0001 D:L416596), the same 0.7. *Was*: prone exempt,
 * so a prone body could lie on a face too steep to stand on.
 */
export const STEEP_FLOOR_CONTACT_PRONE_READING = { min: 7, scale: 8 } as const;

/**
 * R0004-MOVER row 2, part (e) (research 391 section 9.5; reading, pending review; the main controller's ruling R2551):
 * THE PRONE STEP-DOWN. At the frame's take (the down probe's handler `r0004:0x005b6200`), a grounded body whose floor's
 * own height plus `margin` is under its feet -- prone 3.0 (UpdateAirborneFromFloorHit `r0004:0x005a0850`,
 * D4:L497327-497332, the feet `+0x2e4` the last take's snap wrote, the floor's soil offset in, D4:L508339; r0001
 * `FUN_0059ad30` the same; a standing body's 3.5, r0001's 5.0, is left: its record is cleared in the same take) -- runs
 * the walk-off probe `r0004:0x0054f580` (D4:L454758-454779): from the feet the actor still holds at the take (`+0x1c`:
 * the frame's START, since the post-tick loop syncs them from the node only after the take, D4:L153159-153160, the sync
 * D4:L152924-152932) lowered `lower`, it takes the frame's displacement as the move wrote it back after the walls
 * (`+0xf44` / `+0xf4c`, D4:L453834-453836), made `still` long along itself when its square is under `stillSquare`
 * (D4:L454764-454766; a zero one stays zero, D4:L228423, and casts nothing), and casts ONE level segment from the feet
 * plus it to there plus `scale` x it (D4:L454768-454770) -- the frame's lip crossing and half a frame behind it, met
 * from outside -- with the body's own collision off, through GetIntersect's one hit (D4:L454775, the look-ahead's
 * record). SetFloorContact (`r0004:0x005b6a60`, D4:L508562-508574) keeps that hit as the floor contact `+0x1100` only
 * when its normal's y is not over cos `max_slope` (`obstacleKept`'s test; r0001's `FUN_005b0c10` kept every hit) and
 * otherwise clears it; a miss writes nothing (D4:L454778). The take then clears the record for a body that is NOT
 * prone (D4:L508340-508341), so it lasts for a prone body, and the displacement builder pushes off it every frame
 * (`floorContactPush`, D4:L455172-455210): a prone body that crawls off a face is put 7-8 u clear of it. Built at a
 * walked frame's end (`Walker.stepDownProbe`); a frame end's miss, put back, clears it (D4:L508322, the put-back's
 * branch: the switch 0x40a390 is 1 running, IQ-120). Named, not built: the record through a fall (the take-off branch,
 * D4:L497305-497317; the capture (c) waits on the feet's level track), the steep floor's own writes
 * of the same record (D4:L455848, D4:L455861; the port's sliding push keeps none), the climb's clear (D4:L482957; no
 * prone body climbs in the port), the queue's player gate for an AI (below). The probe's gates, read: the controller's
 * +0x34, `IsRemote` (the atlas's r0001 table: only `CRemoteCtrl` answers), which the port's walkers never are; the top
 * motion's `UseVelY` (`r0004:0x005806f0`, D4:L479737-479748, bit 4 at D4:L479745-479747; the loader `FUN_002889b0`
 * D4:L139152-139157 sets it from the field's presence, an empty list): on the disc 28 of the 398 `motion.rdr` records
 * carry it -- the climbs, hangs and ladders, which the port plays under a traversal where no walked frame ends, AND the
 * two knock falls, under which the port's knock hold is not checked against it (LATER 2633) -- and none of the 34 prone
 * records or any stance transition, so going prone over a lip is pushed (`test/proneUseVelY.devdisc.test.ts`). The down
 * probe's queue (`r0004:0x005b6620`, D4:L508422-508436) runs for a controller whose +0x2c, `IsPlayer`, answers, else
 * only on a frame that set `+0xe1` bit 0 (its writers not traced): whether r0004's AI is pushed is not read; the
 * port's bots take the player's path (`PRONE_STEP_DOWN_BODIES_READING`). The kept face's plane is unbounded
 * (`floorContactPush`, as D4:L454712-454714):
 * a prone body past the face's end is held 7-8 u short of the plane (no capture covers it). Against the captures (e) (r0004, M51, a 5.0 u face, 0.15 u a frame: 5.6-7.1 u clear
 * a frame on, 7.2-7.6 in 2-3 frames) and B90 (r0004, MP6, a 7.9 u shelf, 0.37 u a frame: 5.19-5.32, 1.56-1.60,
 * 0.47-0.48 u a frame), both unscored: `test/proneStepDown.test.ts`.
 */
export const PRONE_STEP_DOWN_READING = { margin: 3, lower: 2.5, scale: -1.5, still: 5, stillSquare: 0.1 } as const;

/**
 * R0004-MOVER row 2 (e) (research 391 section 9.6; reading, pending review -- the port's choice, the original's unread):
 * which bodies run the walk-off probe and take the floor contact's push. `'every-walked-body'`: every body whose frame
 * ends on the walk's path -- the page's player, the room's players AND the room's bots, which tick the same `Walker`
 * through `MoverSim` -- runs the take's probe (`Walker.stepDownProbe`) and takes the push (`Walker.floorContactPushed`).
 * r0004 queues the down probe (`r0004:0x005b6620`, D4:L508420-508436) only for a body whose controller's +0x2c answers
 * -- `IsPlayer` in the atlas's r0001 table (`docs/atlas/data/r0001/data/vtables-OVL2-p1.jsonl`: `CSealCtrl` and
 * `CSealCtrlSquirm` r0001:0x005431f0, 1; `CSealCtrlAi` r0001:0x00575c30 and `CRemoteCtrl` r0001:0x005e6250, 0;
 * research 199 section 12) -- unless `+0xe1` bit 0 is set, whose writers are not traced; with no probe queued the take
 * does nothing (D4:L508274). So whether r0004 pushes an AI SEAL off a lip is NOT read. A hostage moves by `glideAi`
 * and runs neither. Declared, not switched: no code reads it, the behaviour is unchanged. Settled by LATER 2633's
 * capture of an offline AI crawling prone off a 3-8 u face (per frame the feet and `+0x111c`), and a read of `+0xe1`
 * bit 0's writers.
 */
export const PRONE_STEP_DOWN_BODIES_READING = 'every-walked-body' as 'every-walked-body';

/**
 * R0004-MOVER row 2 (e) (research 391 section 9.5; a declared deviation of the 60 Hz tick, MISSION R8; reading, pending
 * review): `'frame-share'` -- the original pushes off the floor contact once a game frame, on the frame's whole
 * displacement (D4:L455172-455210). The port's frame is two 60 Hz ticks (three about once in 500): on the frame's first
 * tick (`Walker.startsGameFrame`) `Walker.floorContactPushed` makes the frame's push from the feet as this tick's move,
 * run over the frame's ticks, would leave them, and each tick of the frame raises its own move to its share (one over
 * the frame's ticks), a share spent once, in order, on its own frame's ticks; `Walker.frameWalls` holds the share level
 * when it predicts the frame's move. The bridge `OBSTACLE_PUSH_TICKS_READING` names for the obstacle slot, named here
 * for this push. Its cost (the review of cd7373fbad, L4): a three-tick push frame's first step is 5.422 u against 5.474
 * on two-tick frames (the push made from the three-tick walk's feet), three frames' total 7.591-7.638 u against 7.642.
 * (`PRONE_STEP_DOWN_READING.stillSquare` is 0.1 where r0004's float is 0.099999994, D4:L454764: 6e-9 in a squared
 * length, not modelled.)
 */
export const FLOOR_CONTACT_PUSH_TICKS_READING = 'frame-share' as 'frame-share';

/**
 * The floor contact's push (`r0004:0x0054f3a0`, D4:L454698-454734; r0001 `FUN_0054a6d0`, D:L414410-414469) for the feet
 * `moved` (the frame's displacement added): a level segment from them to `distance` x the record's normal back, its end's
 * y put back to theirs (D4:L454703-454711); `t` the record's plane's place on it, unclamped (D4:L454712-454713,
 * `FUN_00288140` D4:L138653); under 1, the push on x and z -- the normal x `distance x (1 - t) x gain`
 * (D4:L454714-454718) -- else null. The caller merges each axis by sign (`obstacleMerge`'s rule, D4:L454719-454734). It
 * never clears the record.
 */
export function floorContactPush(
  record: Readonly<ObstacleSlot>, moved: readonly [number, number, number], distance: number,
): [number, number] | null {
  const along = -distance * (record.nx * record.nx + record.nz * record.nz);   // n . (end - start), the end kept level
  if (along === 0) return null;                                  // no level part: no kept record has one (`obstacleKept`)
  const t = (record.nx * (record.x - moved[0]) + record.ny * (record.y - moved[1]) + record.nz * (record.z - moved[2])) / along;
  if (!(t < 1)) return null;
  const k = distance * (1 - t) * STEEP_FLOOR_CONTACT_READING.gain;
  return [record.nx * k, record.nz * k];
}

/**
 * R0004-MOVER row 1 (research 391 section 8; OT.R97; reading, pending review): THE OBSTACLE SLOT's wall push, r0004's
 * ResolveWallContact `r0004:0x0054f0a0` (D4:L454584-454675; r0001 `FUN_0054a3d0` D:L414314-414405, the same but for
 * the limit). While the slot (`actor+0x1120`, set flag `+0x113c`) holds a face, the displacement builder
 * (`r0004:0x00552790`, D4:L455211-455224; r0001 `FUN_0054d9a0` D:L416616-416628) hands it the feet as the frame's
 * displacement would leave them (`+0x1c` + `+0xf44`): a level segment from `lift` over those feet (D4:L454611) to `reach`
 * along the stored normal's back (the scale -10, `0xc1200000`, D4:L454617; its end put back on the start's height,
 * D4:L454619) is met with the stored plane (through the hit point, D4:L454620-454621), and while the plane's place `t`
 * on it is under `limit` the frame's displacement is raised, each of x and z by its sign, to the stored normal x
 * `(limit - t) x reach x gain` (D4:L454622-454648). A push whose square is under `spent` is the last (the slot is
 * cleared after it, D4:L454665-454667); at `t` >= `limit` nothing is pushed and the slot is cleared (D4:L454670). So a
 * vertical face lets go 12 u out (r0001: 13) and pushes 0.6 x (12 - d) a game frame. A push that changed the
 * displacement drops the stored climb contact (`FUN_005b3890(actor, 1)`'s twin, D4:L454650; `Walker.contact_`). Not
 * built, named: the push also asks the rifle DOWN (`r0004:0x005e7600` with 2, D4:L454652) and writes the controller's
 * countdown (D4:L454653-454664) -- `OBSTACLE_PUSH_LOWERS_RIFLE_READING`. `limit` 1.2 is r0004's (D4:L454622,
 * D4:L454626); `OBSTACLE_SLOT_LIMIT_R0001` keeps r0001's.
 */
export const OBSTACLE_SLOT_READING = { lift: 5, reach: 10, limit: 1.2, gain: 0.6, spent: 0.01 } as const;
/** r0001's plane limit (`FUN_0054a3d0` D:L414352, D:L414356): superseded by r0004's 1.2 (OT.R97), read by no code. */
export const OBSTACLE_SLOT_LIMIT_R0001 = 1.3;
/**
 * R0004-MOVER row 1 (research 391 section 8.4; reading, pending review): `'not-built'` -- every push of the obstacle
 * slot asks the rifle down (`r0004:0x005e7600(actor, 2)`, D4:L454652: the state `+0xf74` to 0x12, the envelope
 * `+0x1160` set to run out) and writes the controller's idle countdown (`+0x234` from `+0x22c` / `+0x230`,
 * D4:L454653-454664). The mover holds neither: the raise state is the command's (`Walker.raised`, laid by the page's
 * `./weaponRaise`), so a pushed body's rifle stays as the page has it. What it changes: in the original the envelope
 * runs out 0.5 s (`RAISE_TIMES`' out) after the first push, and the next refused crouch then drops the request and the
 * slot (`OBSTACLE_SLOT_CROUCH_KEEP_READING`); here a body whose push cannot clear the gate (walled in behind) is pushed
 * for as long as the page keeps the rifle up. Settled by carrying the lower to the page's raise (its own task, the
 * page's and the room's seam), or by a capture: a crouch pressed rifle up with the back to a second wall.
 */
export const OBSTACLE_PUSH_LOWERS_RIFLE_READING = 'not-built' as 'not-built';
/**
 * R0004-MOVER (research 391 section 8.10; the main controller's ruling R2548 (4), 2026-12-14): `'held'` -- the obstacle
 * slot's push is NOT applied to the frame's displacement. The rig's capture (a) of the original (r0004, M51's guardwall,
 * the rifle up) shows the body already about 16 u from the face before a crouch can be asked, put there by the weapon
 * line's wall push (`r0004:0x0054ebf0` then `r0004:0x0054e8d0`, D4:L455275-455281; LATER 1578, not built): behind it the
 * slot is stored by the gate's caster and cleared by ResolveWallContact's limit each frame, nothing is pushed, and the
 * crouch stays refused -- where the applied push shoved a body the port leaves at the wall from 6.2 to 11.07 u and
 * crouched it. So the slot is still stored and cleared as r0004's gate has it (`Walker.obstacleNear`, `placeGate`,
 * `retryStance`) and as ResolveWallContact's limit and spent push clear it once a frame (`Walker.obstaclePushed`, its
 * push withheld: Codex C59 (3)), and nothing reads it to move the body. `'applied'` is row 1's build, kept
 * for the rebuild behind LATER 1578 with its readers' findings (the bodies first, the rifle's lower, the one-sided face,
 * the frame's share; research 391 section 8.10).
 */
export const OBSTACLE_PUSH_READING = 'held' as 'held' | 'applied';
/**
 * R0004-MOVER row 1 (research 391 section 8.3; reading, pending review): which refusals of the stance gate
 * (`r0004:0x00558080`) leave the slot standing. r0004: a PRONE refused clears it (D4:L457674-457677; r0001 the same,
 * D:L418935-418940); a CROUCH refused clears it only when the raise envelope's eased weight (`r0004:0x00287f10` on
 * `+0x1160`) is exactly 0 -- the rifle fully down (D4:L457707-457714) -- and with the rifle up or on its way it stands
 * (`'rifle-up'`), so the push runs and the gate is asked again each frame; the outer gate's refusal (a one-shot that is
 * no stance transition on top) clears it every frame (D4:L457634-457636). r0001 kept it on every refused crouch
 * (D:L418958-418966) and cleared nothing at the outer gate. The envelope is the walker's own (`FootPlant.raiseWeight`,
 * `TURN_SLIDE_RIFLE_UP_READING`'s: fed the command's raise state, the rifle's times for every hand); its linear weight
 * is 0 exactly when the eased one is. The request's own fate under a refusal (r0004 writes it back to the stance where
 * the slot is cleared) is `STANCE_REFUSED_REQUEST_READING`'s (row 4).
 */
export const OBSTACLE_SLOT_CROUCH_KEEP_READING = 'rifle-up' as 'rifle-up';
/**
 * R0004-MOVER row 4 (research 391 section 10; reading, pending review): what the stance gate CanChangeStance
 * (`r0004:0x00558080`, D4:L457618-457770) does to the request `actor+0x374` when its obstacle caster refuses the
 * stance. r0004 writes it back to the stance held -- the request is DROPPED, never taken later -- for a refused PRONE
 * (D4:L457673-457677) and for a refused CROUCH when the raise envelope's eased weight (`r0004:0x00287f10` on `+0x1160`)
 * is exactly 0, the rifle fully down (D4:L457707-457713); a crouch refused with the rifle up or on its way returns 0
 * before either write (D4:L457714), so the request stands with the obstacle slot (`OBSTACLE_SLOT_CROUCH_KEEP_READING`:
 * one branch holds both), the wall push runs, and the applier's next ask (`r0004:0x00557f20`, D4:L457579) takes the
 * crouch once the caster misses (D4:L457729-457731) -- or drops it once the envelope reads 0. r0001 wrote nothing back
 * in either branch (`STANCE_REFUSED_REQUEST_R0001`). `Walker.placeGate` answers `reset` for the two drops and `kept`
 * for the rifle-up crouch; the envelope is the walker's own (`FootPlant.raiseWeight`). The outer gate's refusal and a
 * transition's own return 0 with the request untouched in both builds (D4:L457635-457664, D4:L457669-457672,
 * D4:L457696-457699): `owned`. Measured against the capture R4P-201 (r0004, rifle down: a blocked prone and a blocked
 * crouch stay unrequested for 7 s and after the body steps clear; unscored): `test/stanceRefusal.test.ts`.
 */
export const STANCE_REFUSED_REQUEST_READING = { prone: 'dropped', crouchRifleDown: 'dropped', crouchRifleUp: 'kept' } as const;
/** r0001's rule (`FUN_00552ec0` D:L418936-418940, D:L418964-418967): every obstacle's refusal left the request. Superseded (OT.R97), read by no code. */
export const STANCE_REFUSED_REQUEST_R0001 = 'kept';
/**
 * R0004-MOVER row 4 (research 391 section 10.4; reading, pending review): `'not-built'` -- r0004's two online
 * refusals of a LOCAL body (the controller's vtable +0x34 answering 0). A prone the water refuses (`r0004:0x0058a240`:
 * in water over 2 deep) from stand or crouch, and a crouch `r0004:0x0058ae10` refuses (the set's rows, or water over
 * 8.5) from stand or prone, write the request back to the stance and return 1 in a network game (D4:L457683-457690,
 * D4:L457721-457728), so the applier runs the handler of the stance the body already holds and raises the stance
 * word's one-time bit (D4:L457581-457611); offline, and in r0001 (D:L418945-418947, D:L418973-418975), 0 is returned
 * and the request left. The port does neither: `retryStance` first asks `TickDriver.stanceFor`, which rewrites a deep
 * prone to crouch and a deep crouch to stand (a remote body's path through the handlers, LATER 492), and the page's
 * own press never asks a deep request (`./stanceButton` `pressInWater`). Settled by naming vtable +0x34 (research 391
 * section 2.2: not read) and a capture online of a stance asked as the water passes 2 and 8.5 deep.
 */
export const STANCE_WATER_REFUSAL_ONLINE_READING = 'not-built' as 'not-built';
/**
 * R0004-MOVER row 1 (research 391 section 8.5; a declared deviation of the 60 Hz tick, MISSION R8; reading, pending
 * review): `'frame-share'` -- the original pushes once a game frame, on the frame's whole displacement. The port's
 * frame is two 60 Hz ticks (three about once in 500, and the first after a placing): on the frame's first tick
 * (`Walker.startsGameFrame`) the push is made from the feet as this tick's move, continued over the frame's ticks, would
 * leave them, and each tick of the frame raises its own move to its share of it (one over the frame's ticks) -- the
 * merge is homogeneous, so a steady frame's ticks sum to the original's one merge. A slot stored on a later tick of a
 * frame first pushes on the next frame; a slot cleared mid-frame leaves that frame's push whole. A tick about a game
 * frame long (`dt` over 1.5 ticks) is its own frame.
 */
export const OBSTACLE_PUSH_TICKS_READING = 'frame-share' as 'frame-share';
/**
 * R0004-MOVER row 1 (research 391 section 8.6; reading, pending review): `'ground'` -- the push is built on the ground
 * paths (`slideOrMove`: the ground state, a hold's or an action's root, the landing's carry, the slope slide). The
 * original's builder runs it for the airborne displacement too (`r0004:0x00552790` builds both); in the air the port's
 * outer gate has already cleared the slot (the fall, the jump and the launch are one-shots on top), bar a tick whose
 * body is airborne under no action -- not built there. A traversal that owns the tick (a climb, a ladder, the dive, a
 * peek) runs neither the gate nor the push; the slot waits as it stood.
 */
export const OBSTACLE_PUSH_PATHS_READING = 'ground' as 'ground';
/**
 * LATER 1578 (research 391 section 11; simulation track, guarded: movement; reading, pending review): `'held'` -- THE
 * WEAPON LINE'S WALL PUSH IS BUILT AND NOT APPLIED. The original's displacement builder, after the obstacle slot's push,
 * casts the weapon line and adds the two functions' push to the frame's displacement (`r0004:0x00552790`
 * D4:L455225-455284; `r0004:0x0054ebf0` then `r0004:0x0054e8d0`: `./weaponLinePush`, the law, held against the source
 * and against frames logged from the original, PC 1's holds of 2026-12-14 among them). Its input is the two weapon
 * points, a once-a-frame cache of the POSED weapon (`r0004:0x005e6c20`, D4:L456595), gait and aim twist and all; the
 * walker holds no pose, so `./weaponCache` composes it (`WEAPON_CACHE_READING`): the pose table and the gait
 * (`./weaponPoints`), the aim twist (`./aimTwist`) and its target from a cast along the look. WHAT HOLDS IT NOW
 * (research 391 section 11.9): the twist's target at a wall TALLER than the look -- most walls -- is a reading no
 * capture has scored for a body walking in (one line on file: the original stops 9.84 out with the rifle turned up),
 * and the three other readers of the same cache are not switched with it (the head line's raised reach, which PC 2's
 * yawed rests show at work; the look-ahead; `CROUCH_GATE_CACHE_READING` beside this one). At the one wall captured
 * walking in -- M51's guardwall, lower than the look -- `test/weaponLinePushGuardwall.devdisc.test.ts` runs the mover
 * through the seam beside the capture. Under `'held'` `Walker.weaponLinePushed` returns the displacement as it was
 * handed: the build moves as its base. `'applied'` is for the head that has a tall wall's walk-in captured and scored
 * and the head line switched. `OBSTACLE_PUSH_READING` stays held behind it.
 */
export const WEAPON_LINE_PUSH_READING = 'held' as 'held' | 'applied';
/**
 * LATER 1578 (research 391 section 11.5; a declared deviation of the 60 Hz tick, MISSION R8; reading, pending review):
 * `'frame-share'` -- the original makes the push once a game frame, on the frame's whole displacement, from points
 * cached at the END of the frame before. The port makes it on the frame's first 60 Hz tick (`Walker.startsGameFrame`)
 * from the feet as that tick began and the frame's displacement (this tick's, continued over the frame's ticks), with
 * the points kept from the frame before -- on that same tick it keeps this frame's for the next -- and each tick of the
 * frame adds its share (one over the frame's ticks: the push is additive, D4:L454556, D4:L454417, so a frame's ticks
 * sum to the original's one push). A share is added only on a tick of the frame that made it (the frame's number is
 * kept with it: row 1's second reader's F5), and a tick about a game frame long (`dt` over 1.5 ticks) is its own
 * frame. The raise envelope steps on the tick that ENDS the walker's game frame (`Walker.plantTick`, `./footPlant`
 * `TURN_SLIDE_RIFLE_UP_READING`: research 391 section 11.13), the tick the cache is taken on, so the weight a frame's
 * first tick reads is the one the frame before ended with -- as the points are.
 */
export const WEAPON_LINE_PUSH_TICKS_READING = 'frame-share' as 'frame-share';
/**
 * LATER 1578's caution (the v0.4.33 close review's finding 2; reading, pending review): `'no-push'` -- a body with a
 * hand grenade up takes no weapon-line push (PC 2's L1578-PROBE-WEAPONS, r0004: held, not raised items take no muzzle
 * push; the player report in LATER 1578: the lowered gun is what lets a body through a door frame). By the source the
 * raise weight gives it -- neither function moves anything under half the weight (D4:L454534-454538,
 * D4:L454387-454389), and a selected hand grenade holds the rifle down (`./weaponRaise` `GRENADE_LOWERS_OWNER`) --
 * but the walker's envelope follows the COMMAND's raise state, which a page writes; so the push also reads
 * `Walker.handGrenadeUp` itself, which the room answers from its own record of the hand (match `room.ts`
 * `watchMoves`). The weapon line is still cast with a grenade up (LATER 1616): no push, not no line.
 */
export const WEAPON_LINE_PUSH_GRENADE_READING = 'no-push' as 'no-push';
/**
 * LATER 1578 (research 391 section 11.2; reading, pending review): which of the two functions' own gates the walker
 * asks. `'looped-top'`: the top of the body's stack looped (D4:L454496-454498, D4:L454370-454374: the port's "no body
 * owner and no one-shot on top", as `Walker.retryStance` reads the outer gate), beside the caller's (a body that casts
 * the line at all, no slide speed: `Walker.weaponLine`) and the law's own (the weight, the face, the state). NOT asked,
 * named: C1's `+0x178` at most 0 (D4:L454494: a pose cross-fade running refuses C1 alone; the walker keeps no such
 * clock), the action at r4 0x40a0d8 that stands in for the looped top and the weight in C1 (D4:L454498, D4:L454535),
 * the action at r4 0x409e28 under which C1 moves nothing (D4:L454526-454527), the states 4 and 5 (D4:L454501,
 * D4:L454379: the walker has neither), the byte r4 0x66a980 (D4:L454506, D4:L454384) and r0004's owner test (no push
 * off a SEAL's node, D4:L454478, D4:L454356: the port's line meets the hull alone). Nor is the order against the other
 * bodies the builder's: it slides the displacement on them BEFORE this push (D4:L455169-455171), the port inside the
 * move after it (row 1's second reader's F1, owed with the same fix).
 */
export const WEAPON_LINE_PUSH_GATES_READING = 'looped-top' as 'looped-top';
/**
 * LATER 1578 (research 391 sections 11.4 and 11.9; a declared deviation of the 60 Hz tick, MISSION R8; reading, pending
 * review): how the walker keeps the two cached weapon points (`+0x14a0`, `+0x14b0`), on the page and in the room alike
 * (`./weaponCache`). `'frame-end'`: stepped once a game frame, on the tick that ends it, after the move -- the
 * original's order (the twist poses at the frame's start from the aim point the camera cast the frame before; the
 * points are cached after the resolve, D4:L456595; the camera casts after that), so a frame's readers see the frame
 * before's. What stands for what the walker does not hold: the GAIT is the cycle's mean at the walker's ramped stick
 * (it keeps no locomotion clock: the original's hold swings 0.2 u about its mean through the cycle); the AIM'S CAST is
 * the walker's own hull query over the movement's surfaces, met from the front, VOLUMETRIC and LIQUID left out (the
 * camera's own filter is not transcribed; an invisible wall takes it, a body or a door does not); the look is the
 * mover's yaw and the cache's own look (`WEAPON_CACHE_LOOK_ADAPTATION`). Kept only for a body that casts the weapon line (an AI's and an escortee's keep none),
 * only while a reader of it is on (`WEAPON_LINE_PUSH_READING`, `CROUCH_GATE_CACHE_READING`) and only while the raise's
 * weight is over 0 (neither reader wants it with the rifle fully down): with both held, or the rifle down, nothing is
 * cast or kept, and a raise's first frame starts it from the untwisted pose. A frame the walker does not tick (the
 * room's dropped backlog) leaves it a frame stale. The cache's LOOK (`WEAPON_CACHE_LOOK_ADAPTATION`) does step on every
 * dropped command of a body on foot (match `room.ts` `dropStretch`; the blind reader's L2 on C112) -- but NAMED: a
 * MOUNTED body's dropped commands step it on neither path (the room's mounted branch prepares none) while its page's
 * ticks do, so after a drop on a turret the room's cache look can stand behind the page's until both reach the stated
 * pitch.
 */
export const WEAPON_CACHE_READING = 'frame-end' as 'frame-end';
/**
 * LATER 1578 / research 391 section 11.9 (reading, pending review): whether the crouch gate's reach reads the CACHED
 * firepoint. The original's caster reaches 1.2 x the level length of `+0x14b0` (`+0x14b0`, `+0x14b8`), or that + 0.5
 * from prone (`r0004:0x00558080`, D4:L457701-457707; r0001 `FUN_00552ec0` D:L418958-418963), whatever the rifle is
 * doing: with it up the reach is about 19 u for the M4A1 SD, not the rifle-down 10.84, so a crouch pressed rifle up
 * within it waits for the rifle to come down -- PC 1's L1 (2026-12-14; unscored): refused for the 135 frames the rifle
 * stays up 16.08 u from the guardwall, taken 7 frames into its lower. `'cached'`: while the raise's weight is over 0
 * the reach is the cached firepoint's; with the rifle fully down it stays `CROUCH_GATE_REACH_READING` for every model
 * -- the table's lowered rows put the M4A1 SD 0.4 u further and the other models elsewhere, which no capture on file
 * tells apart (R4P-203 bounds the lowered reach between 6.5 and 10.3), so the rifle-down gate is left as it is and
 * named. `'held'`: the rifle-down reach at every weight, as before 2026-12-15. A body that keeps no cache (an AI's)
 * reads the rifle-down reach. NOT as before, with the rifle up: standing (10.84 becomes about 18.7 for the M4A1 SD,
 * 16.0 for the plain M4A1, 11.2 to 11.7 for the MARK 23) AND PRONE asking a crouch -- the cached prone firepoint + 0.5
 * is 16.84 for the M4A1 SD and 14.58 for the plain M4A1, where the rifle-down measure gave 15.09 for both
 * (`test/weaponLinePushMover.test.ts`). A NAMED DEPARTURE: the port takes L1's kept crouch 8 game frames into the
 * lower, the capture 7 -- one frame, the same phase as the raise's first frame (`WEAPON_LINE_PUSH_TICKS_READING`:
 * the port's envelope steps at 60 Hz and the cache is the frame-end's); pinned, not fitted. ON by itself, the wall push still held: on M51's guardwall from the disc a rifle-up body
 * standing where the original's stands is refused for as long as the rifle is up and takes the crouch 8 frames into
 * the lower (`test/weaponLinePushGuardwall.devdisc.test.ts`; the capture: 7), and no capture on file contradicts it.
 * What it inherits unscored: near a wall TALLER than the look the cached firepoint follows the aim twist's target
 * (`./weaponCache`), whose two regimes there (the rifle turned up at the wall point, or held level) put the reach
 * between about 12 and 16.5 u for the M4A1 -- the same unknown that holds `WEAPON_LINE_PUSH_READING`; inside 12 u and
 * past 19 u the answer is the same either way.
 */
export const CROUCH_GATE_CACHE_READING = 'cached' as 'held' | 'cached';
/**
 * LATER 1578 (research 391 sections 7 and 11.10; the controller's ruling on C112's finding (5), 2026-12-16; simulation
 * track, guarded: movement and the room's authority; an ADAPTATION, pending review): `'law'` -- the pitch the weapon
 * cache's target is cast along is the cache's OWN look (`Walker.lookPitch`), stepped once a command by the look law's
 * pitch step from its last value toward the pitch the command states, held to the stance's aim limits, with NO
 * re-pitch branch (`./net/cacheLook` `cacheLookStep`). Both setters call it with the command as the wire carries it --
 * `./net/moverSim` `MoverSim.prepare` (the room's mover and the page's replays) and the page's own tick (`./walk`
 * `WalkMode`) -- from the same kept number (saved and restored with the walker's state, started afresh by a placing and
 * a hand-back: `startAfresh`), so the room and the page's prediction hold ONE look whatever either look gate made of
 * the command, and a stated pitch moves it only at the law's rate. A look started afresh (null: a new mover, a placing,
 * a hand-back) takes the STATED pitch held to the limits on its first command -- the one number both sides hold there;
 * not either mover's gated pitch, which at a reconnect is each gate's own: the resume tells no pitch, the room's gate
 * steps from the last it heard and the page's from its camera, which the outage moved (the blind reader's F1 on
 * 5e8a20650d: the two first steps 18.8 degrees apart after a 30-degree look in the outage; viewer
 * `test/crouchReachLivePage.test.ts`; as first built the code started from the gated pitch, which this doc did not say). The original's input is the CAMERA's cast
 * (D4:L505336), which the port's room cannot see: this is the port's stand-in for it, not the original's rule.
 * *Was* `WEAPON_CACHE_LOOK_PITCH_READING`: 2026-12-15 `'command'` (the pitch the command STATES, held to the limits:
 * one number on both, but a stated pitch skipped the law and shortened the ROOM's crouch reach at once -- the second
 * reader's finding (5)); then 2026-12-16 `'accepted'` (1bd7b1c674: the pitch the look gate ACCEPTED -- the law kept,
 * but a view switch's re-pitch, which the page trusts and the room judges against its own computation, parted the two:
 * a crouch taken by the page's prediction on command 3 and by the room on 9). Both replaced by this.
 * WHAT IT COSTS, stated: after a view switch -- an HONEST one included -- the cache's look lags the camera by the law's
 * rate (1.874 degrees a command at the fastest honest stick: about ten commands for a 20-degree re-pitch, sixteen for
 * 30; another test), on the page and in the room alike, and it costs a rifle-up crouch
 * in BOTH directions (the blind reader's L3): at a wall the reach covers below a pitch and lets go above it (about 38
 * degrees up at M51's tall wall, research 391 s11.11), a switch that re-pitches the camera UP past it lets the
 * original take a crouch at once where the port's cache, still below, makes it WAIT those commands; one that
 * re-pitches it DOWN into the covered range makes the original refuse at once where the port's cache, still above for
 * about delta / 1.874 commands, TAKES a crouch the original refuses. The same lag on any stated jump past the law (a
 * mouse flick a room's law holds). And ONE FREE STEP per placing or hand-back: the first command after one lays the
 * stated pitch whole (held to the limits), however far it is from the look before. A walker nobody hands a command (a
 * tool's, a test's) reads its own `state.pitch`.
 */
export const WEAPON_CACHE_LOOK_ADAPTATION = 'law' as 'law';
/**
 * LATER 1578 (research 391 sections 11.12 and 11.14; reading, pending review): THE HEAD LINE'S RAISE ARM, under the
 * owner's switch's fourth value (`WALL_HEAD_LINE_OWNER` 'raised'; 'cast' ships, so this is OFF). The original's head
 * segment ends on its muzzle arm -- along the facing by 1.1 x the firepoint's forward part (`gain`; r0001 `FUN_0054aa30`
 * D:L415472, the float 0x3f8ccccd, and D:L415483-415485) -- when the frame is still or forward (D:L415471) and the top is
 * looped with the raise envelope's LINEAR weight over 0 and the state not 5 (D:L415475-415478: `+0x458` of the `int *`
 * is the byte `+0x1160`), or prone, or in a stance transition (D:L415479-415482); and the firepoint it reads is the
 * CACHED one, copied as the pass begins (D:L415168-415170: `+0x14b0..+0x14b8`). r0004's twin `r0004:0x0054f700` has no
 * body in the export: the readers' lane found the same in its machine words (the copy r4 0x54ff38-0x54ff48, the 1.1 at
 * r4 0x5510a8, the linear weight's call at r4 0x5510f0; `origin/agent/r4-readers`), not re-read here. Scored on PC 1's
 * capture of r0004 (a walk-in at a wall taller than the look, four legs; unscored, one machine):
 * `test/weaponLinePushGuardwall.devdisc.test.ts`. What it reads of the port: the walker's cache (`./weaponCache`), the
 * walker's own raise envelope, the looped top as `Walker.retryStance` reads it, and `Walker.handGrenadeUp` beside the
 * weight (as `WEAPON_LINE_PUSH_GRENADE_READING`). NAMED, NOT BUILT: (1) a body that keeps no cache -- an AI's, an
 * escortee's -- keeps the line as 'cast' has it (`aiBodies`), where the original's head line reads the cache of every
 * body; settled by giving an AI's walker the cache (its twist takes the goal vector, research 391 section 14). (2) The
 * hold STEPS with the gait at the run in the original (about 1.2 u a step) and stands still here: the cache is the
 * cycle's mean (`WEAPON_CACHE_READING`); settled by a phase for the gait, scored on the rig's per-frame records. (3)
 * PC 2's yawed rests are 0.5 to 2.5 u nearer than the port's with this arm and the push both on: unread. (4) The
 * look-ahead reads the same cache and is not switched. (5) The prone and transition arms keep the lowered table
 * (`SEGMENT_FIREPOINT_READING`), not the cache -- the original takes them on the same 1.1 x cached firepoint
 * (D:L415472, D:L415483). The original's "state not 5" (the ladder) needs no test here: on a ladder the traversal has
 * the tick and the segment pass is never cast. Both fields are read by `Walker.bodySegments`: `gain` on the cached
 * arm (the same 1.1 as `SEGMENT_BODY_READING.centre`, the lowered arms'), `aiBodies` for which bodies take it.
 */
export const HEAD_LINE_RAISED_ARM_READING = { gain: 1.1, aiBodies: 'as-cast' } as const;

/**
 * RECONNECT-GHOST (OT.R59; a labelled adaptation -- the game has no reconnect; LATER 1578, research 391 section 11.13):
 * what a seat handed back KEEPS of its mover (`Walker.handBack`), where its page's placing starts a body afresh
 * (`Walker.reset`) -- by the name `reset` writes, with why. Everything else a placing writes is `Walker.startAfresh`,
 * which the hand-back runs too. `test/weaponLinePushMover.test.ts` holds the two lists together: a name `reset` writes
 * itself and this does not list fails there.
 */
export const HAND_BACK_KEEPS_ADAPTATION: Readonly<Record<string, string>> = Object.freeze({
  seeded_: 'a seeded spawn\'s first frame: the room runs it at once, so none is open at a hand-back',
  placement: 'the body has not been placed: no new serial for the room\'s hostages to re-path on',
  state: 'the place (x, y, z) is the room\'s body\'s and is told to the page (`at`); the fall\'s speed (vy) is the fall\'s',
  prev: 'the place, a tick before',
  accumulator: 'the page\'s part-tick between two frames: nothing the room simulates',
  restDrawn: 'the drawn height: the page\'s',
  inAir: 'a fall is the room\'s body\'s: its landing is judged from where it began, and a dropped link must not end it',
  landing_: 'the last landing, the room\'s body\'s',
  diveFall_: 'a dive carried off an edge: the fall\'s',
  knockHold_: 'a knocked body\'s held fall: the room laid it',
  action_: 'a clip on the body (a transition, a landing, a get-up) is the room\'s: others see it and the rules read it',
  overlay_: 'the overlay clip on the body: the room\'s',
  hold_: 'a hold on the body (a throw, a still reload): the room\'s, with the room\'s own record of it',
  coveredHold_: 'the hold a clip covers: the room\'s',
  dance_: 'the victory dance: the room starts and stops it, and tells every page',
  jumpLock: 'the jump and its landing: the room\'s body\'s',
  jumpDelay: 'the jump and its landing: the room\'s body\'s',
  jumping: 'the jump and its landing: the room\'s body\'s',
  carried: 'the landing\'s carried speed: the room\'s body\'s',
  landPending_: 'a landing owed: the room\'s body\'s',
  fleFlag_: 'the fall\'s floor flags: the fall\'s',
  fleArm_: 'the fall\'s floor flags: the fall\'s',
  fleMissClear_: 'the fall\'s floor flags: the fall\'s',
  launchPopped_: 'the launch popped this game frame, so the fall\'s push waits a frame: the jump\'s, the room\'s body\'s',
  wedgeArmed: 'armed by a landing: the room\'s body\'s',
  setFloorNormal: 'the floor under the place: the place\'s',
  stopSlide: 'a slope slide under way is the room\'s body\'s: its speed, its clip, its Slide latch and its exit tick (`slidePushed_`, `slideTicked_`, LATER 2725), kept with it',
  landedPop: 'this tick landed: the landing\'s',
});

/**
 * RECONNECT-GHOST (OT.R59; the PORT's OWN NETCODE, a labelled adaptation -- a reconnect has no original, so this is no
 * reading; the main controller's word, 2026-12-15; LATER 1578, research 391 section 11.13): a room body handed back
 * mid-run STARTS ITS RUN AGAIN FROM REST. Its stick's ramp, its ground speed and its ground state start afresh with the
 * rest of `Walker.startAfresh`, as its page's placed body always did. BEFORE: the room's body kept its speed while its
 * page's restarted, and after a silent link the two stood 5.46 u apart in the open (a full-stick run) until the page's
 * reconcile closed it. AFTER: 0 -- one place, command for command (`match/test/roomCrouchReachTwin.test.ts`). What the
 * other pages see: the body never steps back; it stands where it was held, starts from rest and ends 5.46 u short of
 * a run that never stopped. In the air the speed is the fall's and stays.
 */
export const HAND_BACK_RUN_RESTARTS_ADAPTATION = 'a body handed back mid-run starts its run again from rest, as its page\'s placed body does' as const;

/** The obstacle slot (`actor+0x1120..+0x113c`): the stored hit's point and unit normal, the normal facing the body. */
export interface ObstacleSlot { x: number; y: number; z: number; nx: number; ny: number; nz: number }

/**
 * SetObstacleHit `r0004:0x005b69e0` (D4:L508526-508548; R0004-MOVER row 1, reading, pending review): whether a hit is
 * stored. r0004 clears the slot instead when the hit normal's y is over cos(`max_slope`) (the dynamics table's `+0x18`,
 * r4 0x44f5f8, D4:L508535) -- a face flatter than 50 degrees is no obstacle to push off; equal is kept. r0001 stored
 * every hit (`FUN_005b0bb0` D:L467297-467316).
 */
export function obstacleKept(normalY: number): boolean {
  return !(MAX_SLOPE_COS < normalY);
}

/**
 * ResolveWallContact `r0004:0x0054f0a0` (`OBSTACLE_SLOT_READING`) for the feet `moved` (the frame's displacement
 * added): the push along the stored normal (x, y, z -- y made and counted in the spent test, applied to nothing), or
 * null at `t` >= `limit`; and whether the slot is cleared after it. `limit` is r0004's unless given.
 */
export function obstaclePush(
  slot: Readonly<ObstacleSlot>, moved: readonly [number, number, number], limit: number = OBSTACLE_SLOT_READING.limit,
): { push: [number, number, number] | null; clear: boolean } {
  const { lift, reach, gain, spent } = OBSTACLE_SLOT_READING;
  // The plane's place on the segment: (n . hit - n . start) / (n . (end - start)), the end `reach` against the normal,
  // level (D4:L454611-454621: the plane `r0004:0x002881b0`, r0001 `FUN_00286e20`; the parameter `r0004:0x00288140`,
  // r0001 `FUN_00286db0`).
  const along = -reach * (slot.nx * slot.nx + slot.nz * slot.nz);
  // A normal with no level part is no kept face the gate's level segments can store (`stanceGateMeets`): cleared, unread.
  if (along === 0) return { push: null, clear: true };
  const t = (slot.nx * (slot.x - moved[0]) + slot.ny * (slot.y - (moved[1] + lift)) + slot.nz * (slot.z - moved[2])) / along;
  if (!(t < limit)) return { push: null, clear: true };          // D4:L454622, D4:L454670
  const k = (limit - t) * reach * gain;                          // D4:L454626
  const push: [number, number, number] = [slot.nx * k, slot.ny * k, slot.nz * k];
  return { push, clear: push[0] * push[0] + push[1] * push[1] + push[2] * push[2] < spent };   // D4:L454665
}

/**
 * ResolveWallContact's merge of one axis (D4:L454628-454648): the displacement `d` raised to the push `p` by the
 * push's sign -- at `p` >= 0 the greater, under 0 the lesser; a push of exactly 0 so raises a negative axis to 0 --
 * and whether it changed.
 */
export function obstacleMerge(d: number, p: number): [number, boolean] {
  if (p >= 0) return d < p ? [p, true] : [d, false];
  return p < d ? [p, true] : [d, false];
}

/**
 * `FUN_00586c10`'s snap on one axis (D:L445017-445031 of D:L444957-445041): last tick's value past `at` (0.78 lateral, 0.9 forward) and
 * the wish moving faster than `rate` (7.8, 9) a second -- a full axis let go or thrown across. The axis takes the wish
 * at once, and the game snapshots the pose on screen and cross-fades from it over `STICK_SNAP_BLEND`
 * (`FUN_0028e3e0(actor+0x170)`, then `actor+0x178 = actor+0x17c = 0x3e4ccccd`, D:L445032-445035): `Walker.stickSnaps`
 * counts them for the animator.
 */
export function throttleSnaps(prev: number, target: number, axis: 'forward' | 'right', dt: number = TICK): boolean {
  const snap = SNAP[axis];
  return Math.abs(prev) > snap.at && Math.abs(target - prev) / dt > snap.rate;
}

/** The cross-fade `FUN_00586c10` starts on a snap, seconds (`0x3e4ccccd`, D:L445032-445035). */
export const STICK_SNAP_BLEND = 0.2;

/**
 * One tick of `FUN_00586c10` on one stick axis: `prev` is last tick's value, `target` the pad's; the value the
 * mover uses this tick. `forward` takes `lower/upper_z_accel`, `right` `lower/upper_x_accel` (`dynamics.rdr` 2 and
 * 5; the game's x is the actor's lateral, its z the forward). The walker judges the snap over a game frame instead
 * (`Walker.throttle`, MISSION R8.1) and runs only the ramp (`throttleRamp`) every tick.
 */
/**
 * RAMP-LEAD (LATER 1164; simulation track; the main controller's ruling 2026-11-18 ~02:55Z: within MISSION R8, parity
 * clause 6): the share of a tick the stick a ground move uses is read ahead of the ramped stick. The original steps the
 * throttle once a game frame (`FUN_00586c10`, one 1/6 step at `upper_x_accel` / `upper_z_accel` 5 a second; R8.1's Q12
 * proved the read interval and the ramp) and moves the whole frame at the new value, so after k frames of a ramp from
 * rest it has moved top x GAME_FRAME_DT x k(k + 1) / 12 -- r0004's strafe moves 0.363, 0.722, 1.084, 1.445, 1.807, 2.166
 * a frame (EPH run 20261118T022816Z, a capture comparison, unscored). R8's continuous ramp moved tick n at n/12, half a
 * step behind: 0.54 short at the top, a tick later to 90 %. Read half a tick ahead, (n + 1/2)/12, the 60 Hz ramp lands
 * on the original's frame ends (the frame that reaches the top 0.05 short, the read capped at the stick) and its
 * per-second totals stay R8's. The state's stick (the snap's reference, the clips, the idle test) is the ramp as before.
 * Level: a reading of `FUN_00586c10`, pending review (research 446) -- a transcription, not a value the viewer chose; the
 * r0004 numbers a capture comparison, unscored (the Shadow PC 2 replicate: the page's ramp frames 1-5 within 0.002 of
 * PCSX2's on the tick-state harness, LATER 1165 (c)+(d)).
 */
export const RAMP_LEAD = 0.5;

export function throttleStep(prev: number, target: number, axis: 'forward' | 'right', dt: number = TICK): number {
  if (throttleSnaps(prev, target, axis, dt)) return target;
  return throttleRamp(prev, target, axis, dt);
}

/**
 * `FUN_00586c10`'s ramp on one axis without its snap: toward `target` at most `lower + (upper - lower)(1 - (1 -
 * |target|)^8)` a second (`lower/upper_z_accel`, `lower/upper_x_accel`, `dynamics.rdr`), at the page's rate (MISSION R8).
 */
export function throttleRamp(prev: number, target: number, axis: 'forward' | 'right', dt: number = TICK): number {
  const [lo, hi] = axis === 'forward' ? SEAL_TUNING.accelZ : SEAL_TUNING.accelX;
  const rest = (1 - Math.abs(target)) ** 2;
  const limit = lo + (hi - lo) * (1 - (rest * rest) ** 2);
  if (Math.abs(target - prev) / dt <= limit) return target;
  return target > prev ? prev + limit * dt : prev - limit * dt;
}

/**
 * THROTTLE-FRAME (MISSION R8.1, a browser adaptation; the read interval proven by the capture rig's Q12, 2026-11-14):
 * whether 60 Hz tick `n` (`TICK` each, counted from 0) ends a game frame (`GAME_FRAME_DT`): floor(n TICK / GAME_FRAME_DT)
 * moves on it -- the frames `GameFrameAccumulator` counts from a start at tick 0 (its boundary guard 1e-9 the same),
 * stateless in `n`, so two movers that number a tick alike end its frame alike (`Walker.throttleFrames`).
 */
export function throttleFrameEnds(n: number): boolean {
  return gameFrameOf(n) !== gameFrameOf(n - 1);
}

/** The game frame (`GAME_FRAME_DT`) the 60 Hz tick `k` stands in, counted from tick 0; `k` may be a part tick (a view's). */
export function gameFrameOf(k: number): number {
  return Math.floor((k * TICK + 1e-9) / GAME_FRAME_DT);
}

/**
 * LATER 1219 (the owner's ruling, 2026-11-21: "movement presses at the next game-frame boundary approved"): when a pad's
 * press of the MOVE stick from rest is first read. `'frame-start'` (built): at the next game frame's start -- the original
 * copies the controller's axes into the actor once an actor tick, before the driver, with no test of the clip playing but
 * behind three gates and with listed zeroings after (`FUN_00551ec0` D:L418510-418531, D:L418613-418702), and the
 * actor ticks once a 30 Hz game frame, so a press that lands between two frame ends is first seen by the frame that starts
 * after it. A tick that is not a frame's first (`throttleFrameEnds` of the tick before it is false) and whose last read
 * was at rest takes that rest read again (`Walker.idleRead`); the press is read on the next frame's first tick, at most one
 * 60 Hz tick later on a two-tick frame (two on a three-tick one). Only the mover's stick (forward, right and the crouch's
 * saved pair) is held: the look, the camera, the buttons and the weapon never pass through it (`pressFrame.test.ts`).
 * `'at-once'`: the port before it, the press read on its own 60 Hz tick, so the ticks that pair into a frame depended on
 * where the press fell (at MP81 a press after 30 still ticks slid along the far wall where one after 31 held). A BROWSER
 * ADAPTATION of the read's window, as IDLE-FRAME's (MISSION R8.1): the original has no tick inside a frame.
 * [reading, pending review: the once-a-frame copy read at the source; no capture of a press against the frame clock]
 */
export const PRESS_FRAME_READING = 'frame-start' as 'frame-start' | 'at-once';
export type PressFrameTiming = typeof PRESS_FRAME_READING;
let pressFrameTiming_: PressFrameTiming = PRESS_FRAME_READING;
/**
 * LATER 1219's PLAYTEST INSTRUMENT (a browser adaptation: the owner's hands-on of both timings; never in a release's
 * behaviour): the timing every mover in this process follows unless its own `Walker.pressFrame` says otherwise. Set only
 * by the test build's switch (`./pressFrameSwitch`, `?devmode`) on the page -- which is the room's process too in the
 * offline test room -- and by a server started with `S2U_PLAYTEST_PRESS_FRAME` (`packages/central`, `packages/match`
 * mains). Nothing else calls it, so a release build and a release server run `PRESS_FRAME_READING`.
 */
export function setPressFrameTiming(t: PressFrameTiming): void { pressFrameTiming_ = t; }
export function pressFrameTiming(): PressFrameTiming { return pressFrameTiming_; }

/**
 * `FUN_00583350` and the blend it sets up: the velocity on the ground plane, (forward, right) in units a second,
 * for the ramped stick in a stance's bands. The forward/back band carries `1 - w` of it, the strafe band `w`, with
 * `w` the stick's angle off straight ahead over 90 degrees, and the sum renormalised by `1 / sqrt(w^2 + (1 - w)^2)`
 * -- so a 45-degree stick in two 65 bands runs at 65 along 45 degrees.
 */
export function locomotion(forward: number, right: number, bands: Bands): { forward: number; right: number } {
  const f = Math.abs(forward) <= FORWARD_DEAD ? 0 : forward;
  const length = Math.hypot(f, right);
  if (length === 0) return { forward: 0, right: 0 };
  const m = Math.min(1, length);
  const w = Math.min(1, Math.max(0, Math.asin(Math.min(1, Math.abs(right) / length)) * (2 / Math.PI)));
  const norm = 1 / Math.hypot(w, 1 - w);
  const along = f === 0 || w >= 1 ? 0 : Math.sign(f) * (1 - w) * m * (f > 0 ? bands.forward : bands.back) * norm;
  const across = Math.abs(right) <= FORWARD_DEAD || w <= 0 ? 0 : Math.sign(right) * w * m * (right > 0 ? bands.right : bands.left) * norm;
  return { forward: along, right: across };
}

/** `FUN_005858a0`'s direction classes (`actor+0x1338`): 0 right, 1 forward, 2 left, 3 back; -1 at rest. */
export type MoveClass = -1 | 0 | 1 | 2 | 3;
/** Where one axis counts as dominant in `FUN_005858a0`: `|a / b| > 0.839`. */
const DOMINANT = 0.839;

/**
 * `FUN_005858a0`: the direction class of a (lateral, forward) stick, `prev` the last one. A dominant axis names it;
 * in the diagonal band between, the quadrant and the last class do, so a stick swept across a diagonal holds its
 * class until the other axis dominates.
 */
export function moveClass(right: number, forward: number, prev: MoveClass): MoveClass {
  if (right === 0 && forward === 0) return -1;
  if (forward !== 0 && Math.abs(right / forward) <= DOMINANT) return forward > 0 ? 1 : 3;
  if (right !== 0 && Math.abs(forward / right) <= DOMINANT) return right > 0 ? 0 : 2;
  if (right > 0 && forward > 0) return prev === 3 || prev === 0 ? 0 : 1;
  if (right < 0 && forward > 0) return prev === 3 || prev === 2 ? 2 : 1;
  if (right < 0 && forward < 0) return prev === 2 || prev === 1 ? 2 : 3;
  return prev === 1 || prev === 0 ? 0 : 3;
}

/** A class's axis as (forward, right) unit components, and its band in a stance. */
function classAxis(c: MoveClass, bands: Bands): { f: number; r: number; band: number } {
  switch (c) {
    case 0: return { f: 0, r: 1, band: bands.right };
    case 1: return { f: 1, r: 0, band: bands.forward };
    case 2: return { f: 0, r: -1, band: bands.left };
    case 3: return { f: -1, r: 0, band: bands.back };
    default: return { f: 0, r: 0, band: 0 };
  }
}

/** `FUN_00586f00`: a stick within 0.03 of rest (`DAT_003f3428`) is idle; no locomotion runs. */
function idle(forward: number, right: number): boolean {
  return Math.abs(right) <= FORWARD_DEAD && Math.abs(forward) <= FORWARD_DEAD;
}

/**
 * R4P-208 (FEEL-M-TURNBAND; reading, pending review): the ground start's TURN BAND. Turning in place and easing the
 * stick forward, the original holds until the forward passes `0.03 + t^2 x (0.3 - 0.03)`, or backing up past
 * `-(0.045 + t^2 x (0.5 - 0.045))`, t the turn word (`actor+0x23c` as stored, squared with no clamp; the port's
 * `turn / turnMaxRate`); the right axis past 0.03 always starts. Standing (`FUN_00586570` D:L444899-444901) only while
 * the turn memory (`actor+0x105e` bit 0x10) is set; crouched and prone through the shared test (`FUN_00586f00`
 * D:L445057-445082, called from D:L444142 / D:L443900): with 0x10 the band, with 0x08 the plain 0.03 on the forward, with
 * neither the band unless `sqrt(t^2 + forward^2)` is within 0.03 (so a crouch holds from a turn's first frame).
 * r0004 the same (`FUN_0058bba0` / `FUN_0058c530`, instruction for instruction). The captured values: FEELMV-C7B-PC2
 * (atlas's r0004 parity plan, R4P-208; `test/turnBand.test.ts`).
 */
const TURN_BAND_FORWARD = [0.03, 0.3] as const;              // the band's floor and its full-turn top, forward
const TURN_BAND_BACK = [0.045, 0.5] as const;                // and backing up
// TURN_IN_PLACE (`DAT_003f3420`, the 0.025f turn gate) lives in `./footPlant` (LATER 1881: the plant gates on it and
// cannot import this module, which imports it); re-exported here for the animator and the traversal seam.
export { TURN_IN_PLACE };
/**
 * The turn memory `actor+0x105e` bits 4 / 3, written by EVERY stance's control (the R4P-208 review's F1): `'walked'`
 * (0x08, clearing 0x10) on a start from any memory -- standing D:L444887-444888 / 444914-444915 / 444939-444940, the
 * crouch D:L444167-444168 / 444190-444191, prone D:L443902-443903; `'turning'` (0x10, clearing 0x08) on a hold with the
 * turn past 0.025 -- standing `FUN_00586050` D:L444696, the crouch D:L444231-444232, prone D:L443930-443931; both
 * cleared on a hold at rest -- standing `FUN_00586240` D:L444783-444788, the crouch D:L444322-444323 (not under
 * `+0x21c` bit 2, a crouch run let go: the port's crouch with its posture stand), prone D:L443967.
 */
type TurnMemory = 'none' | 'turning' | 'walked';
/**
 * `TURN_BAND_READING` (reading, pending review): 'slewed-state' -- standing, the BAND alone compares the forward after
 * `FUN_005b56c0`'s slope scale (r0004 0x5bbb00; `1 - d^2` uphill, 1 on flat ground or downhill) and `FUN_00586c10`'s slew
 * (r0004 0x58c240), the pair the control stores back to `+0x244` / `+0x240` (D:L444864-444869; r0004 0x58be20 / 0x58be2c)
 * before its branches; the per-tick copy at the head of `FUN_0057a330` (D:L438704-438706; r0004 0x57f5c0-0x57f5dc) keeps
 * it as the next tick's previous, and neither standing hold writes it, so the slew advances while the band holds
 * (FINDING-R4P208-slew, seat-movement 2026-11-24; FEELMV-C7B-PC2's `+0x240` 0.16395 / 0.32786 under the turn, a capture
 * comparison, unscored). The port: the state's ramped stick (`state.stickForward`, as `Walker.throttle` leaves it on the
 * scaled pair -- not RAMP-LEAD's read), run before the band whenever a raw axis is off rest and kept on a hold; at rest the
 * raw pair is stored, as the original's scale and slew are skipped then (D:L444864). The right's and the plain 0.03 tests
 * read the stick before the slew (the port's standing ones after the slope scale, the original's before it: a departure
 * only for a push within a hair of 0.03 uphill); crouch and prone the raw stick (`FUN_00584c60` D:L444142, before its
 * scale and slew). The capture's 0.87 s at byte 66 is the slope scale on M51's 11.8-degree insertion, not the slew.
 * Unread, named in research 251 §7 (note-only rows: no constant here switches on either): the slope's heading (the
 * original's scale reads the heading before the tick's turn by the capture's fit, the port's `stickScale` the yaw the page
 * wrote before the tick) and the slew's skip (the `+0xc0` object's slot +0x30, its writer unread; the port always
 * slews). A placing (`reset`: `place`, `seed`, `adopt`) zeroes the kept value and the snap's reference; the turn memory
 * survives it. The original's constructor `FUN_00553ea0` zeroes `+0x248` / `+0x24c`
 * (D:L419426-419427); r0004's TeleportTo writes neither, so its kept value survives a teleport (the port zeroes it: a
 * departure of at most the slew's first frames after a placing); whether `ReCreate` clears it is unread. The memory's
 * writes are the port's on every start and every turning hold; the original's skip them when the push they follow is
 * refused -- the start's flip under `+0x105d` bit 2 (D:L444904-444911), the turn's set under the push of 0x10
 * (D:L444678-444681; the crouch's D:L444218-444221). Not read: the standing control's earlier exits (`+0xeac`,
 * D:L444816-444827; D:L444854-444860), where the kept value is the raw stick.
 */
export const TURN_BAND_READING = 'slewed-state' as const;

/** Whether the ground start holds the body (no locomotion) under the turn band: `FUN_00586570` / `FUN_00586f00`. */
function bandHolds(forward: number, right: number, t: number, memory: TurnMemory, standing: boolean, bandForward = forward): boolean {
  if (Math.abs(right) > FORWARD_DEAD) return false;
  const t2 = t * t;
  // the band's forward: standing, the slewed state (`TURN_BAND_READING`); the right's and the plain tests take `forward`
  const inBand = bandForward < TURN_BAND_FORWARD[0] + t2 * (TURN_BAND_FORWARD[1] - TURN_BAND_FORWARD[0])
    && bandForward > -(TURN_BAND_BACK[0] + t2 * (TURN_BAND_BACK[1] - TURN_BAND_BACK[0]));
  if (memory === 'turning') return inBand;
  if (memory === 'walked' || standing) return Math.abs(forward) <= FORWARD_DEAD;
  return Math.hypot(t, forward) <= FORWARD_DEAD || inBand;
}

/** `FUN_00584c60`: the crouch runs from this stick magnitude: 12.4 / 14.8 (`153.76 <= |s|^2 x 219.04`). */
const CROUCH_RUN = 12.4 / 14.8;
/** `FUN_00584c60`'s crouch-walk rescale: the stick to 14 / 14.8 of a push, 14.0 a second in `seal_crouchwalk`. */
const CROUCH_WALK = 14 / 14.8;
/**
 * `FUN_0057efe0`'s headroom ray (D:L441190-441245; research 180 §1.5, V1 §8.3): from the hips node (`actor+0x304`,
 * the `CZSealBody` constructor D:L419618-419619, the ELF's `hips` at 0x65c4f8) as posed, + 2 (D:L441218), straight up
 * to the feet + `HEADROOM_TOP`'s by mode. The room has no posed skeleton, so both ends stand the foot on the stance's
 * idle hips (`IDLE_HIPS`): crouched 7.504, prone 4.168 -- a page/room disagreement on a gate is worse than the
 * crouch-walking foot's 11.33 (PF-15, research 217 §1.2). [reading: `'idle'`; the posed foot is owed a capture, a
 * crouch-run under a 12-unit lintel] Retires `HEADROOM_FROM_READING` (14, the crouch column's top).
 */
export const HEADROOM_HIPS_READING = 'idle';
/**
 * The hips' height over the feet in each stance's idle: `seal_stand` 11.484 and `seal_crouch` 5.504 (the dumps' root,
 * research 180 §8.3; the hips sit on the root, 0.0231 / 0.0 off it), `seal_prone` 555/256 = 2.168 (its key 0, disc
 * data). The headroom ray's foot is these + 2 (`HEADROOM_HIPS_READING`).
 */
const IDLE_HIPS: Readonly<Record<typeof HEADROOM_HIPS_READING, Readonly<Record<Stance, number>>>> = {
  idle: { stand: 11.484, crouch: 5.504, prone: 555 / 256 },
};
/** `FUN_0057efe0`'s ray foot over the hips: + 2 (`fStack_c + 2.0`, D:L441218). */
const HEADROOM_FOOT = 2;
/** `FUN_0057efe0`'s ray top over the feet: mode 0 (to stand) 19, mode 1 (prone -> crouch) 12 (D:L441208-441215). */
const HEADROOM_TOP = { stand: 19, crouch: 12 } as const;
/**
 * `FUN_0057f150`'s jump ray (D:L441263-441285; `FUN_0057e1b0` asks it, D:L440799-440804): from the head node
 * (`actor+0x308`) as posed + 1 (D:L441265) straight up 20 more (D:L441271) -- socom2-decomp's `HasJumpHeadroom`
 * (`docs/atlas/decomp/tree/src/gamez/zseal/seal_body.cpp:1109-1134`): the head part's place in the body's space, raised
 * by one unit, a point on the SEAL's axis at that height through the node's matrix, 20 up. `'posed'` (JUMP-POSED-HEAD, LATER 1364, 2026-11-27; reading, pending review): the head the head line
 * takes (`wallHeadLine`, less its lift) -- the room has no posed skeleton, so moving on the ground it is the head node's
 * greatest height over the cycle the ground state plays (`POSED_HEAD_READING`; the rifle raised,
 * `POSED_HEAD_AIMED_READING`), the crouch run the standing table's (it runs the standing blend), and at rest the
 * head AS POSED: the posture's idle head (`IDLE_HEAD`) with the rifle lowered, 15.806 with it raised (the Fable source
 * re-read, 2026-11-27; HEAD-HEIGHT-r0004 15.57-15.58). A full-stick run's 15.761 tops the ray at 36.761 over the feet (the original's run
 * head 15.751-15.758, `wallHeadLine`'s note). `'idle'` (B-20, the port before): the STANCE's idle head whatever plays --
 * a running jump's ray 1.6-2.0 too high, 38.394 at its top, so a roof 36.8-38.4 over the floor refused a running jump
 * (B-20's fresh review F1; Desert Glory's second-floor balconies, under the third floor's 37.00 over them: a playtest
 * report, 2026-11-27), and a crouch run's 5.6 too low (10.138: D13's crouch-running half, research 230 s3.4).
 * [reading, pending review: the cycle's phase is not followed -- the cycle's greatest head stands for every phase, so
 * a roof inside the cycle's span refuses where the original's ray at a low phase would pass; the table is measured on
 * the port's animator (`POSED_HEAD_READING`); owed LATER 1364's capture, a running jump on r0004 under a 37-38 ceiling,
 * and D13's, a jump pressed crouch-running under a low roof (research 230 s7)]
 */
export const JUMP_HEAD_READING = 'posed' as 'posed' | 'idle';
/** `FUN_0057f150`'s ray foot over the head node: + 1 (`fStack_c + 1.0`, D:L441265). */
const JUMP_RAY_FOOT = 1;
/** `FUN_0057f150`'s ray length up from its foot: 20 (`fStack_1c + 20.0`, D:L441271). */
const JUMP_RAY_LENGTH = 20;
/**
 * The engine's material table as `FUN_002d2890` indexes it (`DAT_0044f358`): `FUN_002de4b0`'s two built-ins (`UNKNOWN`
 * with `+0x3c` bit 0 clear, D:L181524; `PARTICLE_SYSTEM` with it set, D:L181549), then `READERC.ZAR/materials.rdr`'s
 * SOILS, whose key `VOLUMETRIC` (the ELF's string at 0x3f3798) sets it (`FUN_002dde40` D:L181403-181405) --
 * `@s2u/scene` `materialTable`, its SOILS checked against the file by the scene's tests.
 */
const CAMERA_CLASS_MATERIALS = materialTable();
/**
 * The surface filter of a segment cast with `DAT_0044d758` = 1 (`FUN_002d2890` D:L174845-174864; its twin
 * `FUN_002d3030` D:L175299-175315): `ditype` bit 1 set and `m_cameratype` bit 1 (word bit 19) clear -- `isCameraSurface`
 * -- and the material entry's `+0x3c` bit 0 (VOLUMETRIC) clear. The entry is the polygon's material byte (word bits
 * 10-17) taken straight into the table, a byte past its end taken as 0 (D:L174856-174861; no `DefaultMaterial` lookup
 * here, unlike `FUN_002dc1d0`), and an empty entry passes.
 */
export function isCameraClassSurface(p: WorldPoly): boolean {
  if (!isCameraSurface(p)) return false;
  const m = p.material & 0xff;
  return !(CAMERA_CLASS_MATERIALS[m < CAMERA_CLASS_MATERIALS.length ? m : 0]?.volumetric ?? false);
}
/**
 * The camera-class cast both of the walk's overhead rays make (PAR-50, research 230 s3.4): `FUN_002d4fd0(1)`, then
 * `FUN_0031e1d0` -> `FUN_002d4780`, each node through `FUN_002d2890` -- its owner gate (`m_active` and `m_hasDI`,
 * D:L174789-174790: `segmentHit`'s `modelGate`, all layers; D16) and `isCameraClassSurface` -- and the hit nearest the
 * start (`FUN_002d4cc0` D:L175904). Clear when nothing is hit, or when that nearest hit's `m_cameratype` is exactly 1
 * (word bits 18-19 == 1: `FUN_0057efe0` D:L441232, `FUN_0057f150` D:L441279). One-sided (INV-WATER-CROUCH, 2026-11-07;
 * reading, pending review): `FUN_002d2890` starts each collider's test in side mode 0x20 unless its `+0x80` bit 1 is set
 * (D:L174831-174837), and the hull's colliders clear that bit (`FUN_00316e30` D:L215827-215828), so a face counts only
 * entered from its front (research 281 s4.3; `segmentHits`' `frontOnly`, LATER 250) -- the up-ray passes up-facing
 * water from below, where the two-sided cast took it for a ceiling and refused a crouched SEAL 7.5-8.5 deep its stand
 * and its crouch run.
 */
export function cameraClassClear(grid: Grid, a: readonly [number, number, number], b: readonly [number, number, number]): boolean {
  const hit = segmentHits(grid, a, b, isCameraClassSurface, ALL_LAYERS, true)[0] ?? null;
  return hit === null || ((surfaceWord(hit.poly) >>> 18) & 3) === 1;
}
/** Ticks one `advance` may run: a stalled tab catches up this far and drops the rest (the page caps dt at 0.1 s). */
export const MAX_TICKS = 30;
/** How many times the walls are revisited in one step, for a corner where one push leads into the next wall. */
const WALL_PASSES = 4;

/** What the mover is asked to do each tick: `camera.ts`'s ground-plane wish, from the keys or the touch stick. */
export type WalkInput = GroundWish;

/**
 * What the worker hands the page for the walk: the probe's polygon set (`mapCollision`: the worldmodel's, 3,318 on
 * Frostfire, research 24 section 1.1, then CLUTTER.ZAR's instances' appended, research 422), its nodes (its owners: the
 * probe's per-model unit and the gate's flags, a clutter instance's under `clutter/<model>#<record>`) and the
 * map's `grid_params`. The polygons travel packed in two typed arrays the worker transfers: as objects, Guidance's
 * 18,464 took 44 ms to clone (measured 2026-09-28), part of it on the page's thread at every map load.
 */
export interface GroundData {
  grid: GridParams;
  owners: CollisionOwner[];
  /** Every polygon's points, xyz, polygon after polygon in `worldCollision` order. */
  points: Float32Array;
  /** Per polygon, `GROUND_FIELDS` words: ptcount, ditype, material, cameratype, region, appflags. */
  fields: Uint32Array;
  /** FLE-2: the map's default soil as a hull material byte (`Grid.defaultMaterial`; `climb.ts` `defaultMaterialByte`). */
  defaultMaterial?: number;
}
/** TRAVERSAL SEAM (web research 86): the sixth word is `m_appflags`, which marks the ladders (`./traversal`). */
const GROUND_FIELDS = 6;

/** Packs a map's hull for the trip from the worker (`GroundData`). */
export function packGround(grid: GridParams, polys: readonly WorldPoly[], owners: CollisionOwner[], defaultMaterial?: number): GroundData {
  let floats = 0;
  for (const p of polys) floats += p.points.length;
  const points = new Float32Array(floats);
  const fields = new Uint32Array(polys.length * GROUND_FIELDS);
  let at = 0;
  polys.forEach((p, i) => {
    points.set(p.points, at);
    at += p.points.length;
    // AUDIO (socomlegacy/docs/research/81 §9): the sixth word also carries m_inside (bit 3) and the reverb zone (bit 4).
    const flags = (p.appflags ?? 0) | ((p.inside ?? 0) << 3) | ((p.reverbZone ?? 0) << 4);
    fields.set([p.ptcount, p.ditype, p.material, p.cameratype, p.region >>> 0, flags], i * GROUND_FIELDS);
  });
  // FLE-2 (the review's F4): the map's default soil rides every repack of a map's ground (the Forge's hide, doors, access
  // pieces, turrets, layouts) -- lost, a byte-0 floor on a GRASS / SNOW map would stand every body 0.8 higher.
  return { grid, owners, points, fields, ...(defaultMaterial !== undefined ? { defaultMaterial } : {}) };
}

/**
 * The polygons back out of a `GroundData`, their points views on its buffer, named by the node that owns them. LATER 142:
 * each carries its owner's frame when it has one (`CollisionOwner.frame`, a tilted node's; the climb's column and cut,
 * `./climb` `contactOf`) -- by reference, the owners being what the worker sends and `forkGround` copies.
 */
export function groundPolygons(ground: GroundData): WorldPoly[] {
  const count = ground.fields.length / GROUND_FIELDS;
  const owner: (CollisionOwner | undefined)[] = new Array(count);
  for (const o of ground.owners) for (let i = o.first; i < Math.min(count, o.first + o.count); i++) owner[i] = o;
  const out: WorldPoly[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const f = i * GROUND_FIELDS, ptcount = ground.fields[f]!, frame = owner[i]?.frame;
    out.push({
      modelName: owner[i]?.modelName ?? 'worldmodel', path: owner[i]?.path ?? '',
      ptcount, ditype: ground.fields[f + 1]!, material: ground.fields[f + 2]!, cameratype: ground.fields[f + 3]!,
      region: ground.fields[f + 4]!, appflags: ground.fields[f + 5]! & 7,
      inside: (ground.fields[f + 5]! >> 3) & 1, reverbZone: (ground.fields[f + 5]! >> 4) & 1, points: ground.points.subarray(at, at + ptcount * 3),
      ...(frame ? { frame } : {}),
    });
    at += ptcount * 3;
  }
  return out;
}

/** The grid the probe walks, from what the worker sent: only the collision is linked, which is all it reads. */
export function groundGrid(ground: GroundData): Grid {
  const grid = buildGrid(ground.grid, [], [], groundPolygons(ground), ground.owners);
  if (ground.defaultMaterial !== undefined) grid.defaultMaterial = ground.defaultMaterial;   // FLE-2
  return grid;
}

/**
 * The mover's state: feet position, look (degrees, as `Pose`), velocity (units a second; `vy` only while airborne),
 * and the ramped stick (`FUN_00586c10`'s `actor+0x248/0x24c`: last tick's forward and lateral).
 */
export interface WalkState {
  x: number; y: number; z: number; yaw: number; pitch: number; vx: number; vz: number; vy: number;
  stickForward: number; stickRight: number;
}

/**
 * The last landing: its class against the table's landing rates, the vertical speed at contact (units a second,
 * downward), and the seconds from leaving the floor to the contact.
 */
export interface Landing {
  kind: LandingKind; speed: number; airTime: number;
  /** The clip the game plays for it (`FUN_005af590`), or null: the run goes on. */
  clip: 'land' | 'landHard' | 'hit' | 'hitStomach' | 'landDeath' | 'landBackwards' | null;
  /** `FUN_005ac1f0`'s class (`landingClass`): 0 none, 1 light, 2 heavy, 3 death -- the audio's landing sounds. */
  cls: 0 | 1 | 2 | 3;
  /**
   * BLAST KNOCK: the landing of `Fall forward` / `Fall backwards`, which the fall's damage reads at the plain contact
   * speed (R4P-104: r0004 0x5b5aa8-0x5b5aac; D:L466836, D:L466844). The class and the clip here are the mover's own.
   */
  knocked: boolean;
  /**
   * R4P-104 (reading, pending review): the landing of a dive carried off an edge -- the dive's clip in play at the
   * contact (r0004 0x5b5ce4-0x5b5cfc; D:L466908-466914), its landing r0004 0x585900 (`FUN_00580360`) -- which the fall's
   * damage reads at `speed` x 1.2 (`./net/damage` `DIVE_LANDING_SPEED_FACTOR`; 0x585980-0x585994, D:L441929). The class
   * and the clip here are the mover's own, at the contact speed.
   */
  dived: boolean;
}

/** What the hook reports of the mover: in the air, crouched (the posture), the stance, and the last landing. */
export interface MoverState { airborne: boolean; crouched: boolean; stance: Stance; landing: Landing | null }

/**
 * The mover as the body and its clips read it each frame (`./animator`'s `MoverSnapshot` and where to stand): the
 * drawn feet, the look, the velocity, the posture, the last landing's class, and the jumps taken.
 */
export interface PlaySnapshot {
  feet: [number, number, number];
  /** CROUCH-IDLE-DRAW: the command number the crouch's idle is drawn from (`./animator` `MoverSnapshot.idleSeq`); absent: the animator's own draw. */
  idleSeq?: number;
  /**
   * PRONE-TILT (`./rootTilt`, research 217 s7): the skeleton root's quaternion `FUN_00548090` wrote on the tick
   * (`Walker.rootTilt`), null when it wrote none (the clip's root stands). Absent: none (a remote body's snapshot off
   * the wire; the page's copy runs the rule from its own floor, `./remotePlayers`).
   */
  rootTilt?: TiltQuat | null;
  /**
   * MISSION R8: the feet the page's body is drawn at (`Walker.drawnFeet`; in the air the height between game frames),
   * set by the page's `WalkMode.snapshot` only. `feet` is the simulated height every start point reads (a throw, a
   * muzzle, anything the room receives); absent (the room's bodies), the body is drawn at `feet`.
   */
  drawnFeet?: [number, number, number];
  yaw: number; pitch: number;
  vx: number; vz: number; vy: number;
  airborne: boolean; crouched: boolean; stance: Stance;
  /**
   * OBF-23 (research 85 §4.2): the stance state (`actor+0x174`, `Walker.stance`), present only where it differs from the
   * drawn posture `stance` -- the crouch-run, the crouched state on the standing run's body (`FUN_00584c60`
   * D:L444145-444192 pushes the run with `+0x174` left at 1). What the throw reads (`GetThrowAnim` D:L441773, the
   * clearance D:L414024, the hand-open's reach D:L477069): `./throwCommit` `releaseStance`.
   */
  stanceState?: Stance;
  /**
   * SWAPFIRE-CROUCH: the stance in use (`Walker.stanceInUse`, `FUN_0058a720(body, 1)`), present only where it differs
   * from the posture -- stand while the crouched stop (action 0x11) plays forward. The kit's row (`./matchFirearm`).
   */
  stanceInUse?: Stance;
  landing: LandingKind | null;
  jumps: number;
  /** The ground state and its stick (`GroundMotion`): what the locomotion clips play by. */
  ground: GroundMotion;
  /** `Walker.stickSnaps`: a change starts the snap's 0.2 s cross-fade (`FUN_00586c10`); over the wire its low bit. */
  stickSnaps?: number;
  /** The action holding the mover, or null. */
  action: MoverAction | null;
  /** The upper-body overlay over the locomotion (the moving swap), or null. */
  overlay?: MoverOverlay | null;
  /**
   * The kit's one-shot holding the mover (`Walker.holding`'s clip: a throw, a placing, a still reload), for the others'
   * bodies (`./net/body`: the hold code in `BodyState.flags`; research 85 s8.1). Absent when none holds it.
   */
  hold?: HoldClip | null;
  /**
   * `Walker.holdStarts` while a hold is on (absent with none): the next hold on the same clip is told apart by it (over the
   * wire its low bit, `BodyFlag.HoldSerial`), so the others play a second throw that follows the first with no gap.
   */
  holdSerial?: number;
  /** The look's turn over the last frame, radians a second, left positive: what turns the prone body in place. */
  turnRate: number;
  /** TRAVERSAL SEAM: the traversal move's clip, or null (`./animator` `MoverSnapshot.traversal`). */
  traversal?: TraversalPose | null;
  /**
   * TRAVERSAL SEAM: the peek held (state 3, `seal+0x375`: -1 left, 1 right; 0 none) -- `GetThrowAnim` takes the lean's
   * toss from it (web research 86 section 4.4; `./grenade`).
   */
  peek?: -1 | 0 | 1;
  /**
   * TRAVERSAL SEAM (PF-20): the peek's lean clip playing (`TraversalHooks.leanClipOn`), present only when true --
   * `GetThrowAnim` (D:L441773-441796) throws the lean's toss from state 3 with it (`./grenade`).
   */
  leanClip?: true;
  /**
   * PAR-62: the tick landed (`Walker.cutAsked` false on it), present only then: the layer asks no cut. The name is PAR-62's,
   * when only a landing with no clip set it; since PAR-66 a landing that plays a clip sets it too (research 230 s5.2.2).
   */
  landedBare?: true;
  /**
   * PAR-64: the move axes the stick's cut read on the tick (`Walker.cutStick`), set by `moverSnapshot`; a remote body's
   * snapshot off the wire (`./net/body` `snapshotOf`) carries its replicated ground stick in its place (no pad copy is on
   * the wire; PAR-64's review F2).
   */
  cutStick?: { forward: number; right: number };
  /** DEAD-HEAD-LOOK: the body is dead (`./animator` `MoverSnapshot.dead`); absent or false: alive. */
  dead?: boolean;
}

/** The table's jump and landing fields (`./physics`): `jump_factor`, `gravity` and the landing rates. */
const JUMP_TABLE = sealTuning(null);

/** TRAVERSAL SEAM: what `Walker.driver` is (`./traversal`'s `Traversal`). */
export interface TickDriver {
  tick(walker: Walker, input: WalkInput, dt: number): boolean;
  /** The stick's factor this tick (web research 86 section 5: the water's `FUN_005b56c0`), 1 when absent. */
  stickFactor?(walker: Walker): number;
  /**
   * The stick as `FUN_005b56c0` leaves it (web research 86 section 5.3): each axis by the ground's slope factor, then
   * the water's; unchanged when absent.
   */
  stickScale?(walker: Walker, forward: number, right: number): [number, number];
  /**
   * The stance a press for `stance` actually goes to (web research 86 section 5.4: the water's `FUN_00581660` /
   * `FUN_00581990` -- prone over 2 deep crouches, crouch over 8.5 deep stands), `stance` when absent.
   */
  stanceFor?(walker: Walker, stance: Stance): Stance;
  /**
   * Whether the driver's own clip is the stack's top, a one-shot (`Walker.jump`'s looped test, `FUN_0057e1b0`): the
   * peek's lean clip (`./traversal` `leanTick`; `FUN_0057d810` pushes it, 440451-440530, held on its last key and not
   * looped in `motion.rdr`, research 86 section 1). False when absent.
   */
  topOneShot?(walker: Walker): boolean;
  /**
   * Round 3 of NET-FIX2's review (web research 223 s6): whether the driver has the walker's tick now -- a move, the
   * dive, the peek -- without running it: `Walker.elapse` then runs no clock, as `step60` runs none when `tick` takes
   * the tick. False when absent.
   */
  owns?(walker: Walker): boolean;
  /**
   * LATER 1863 (reading, pending review): the stance whose lean clip the peek draws while it holds (`./traversal`
   * `Traversal.pose`'s lean), null with no lean drawn -- the body `Walker.posture` answers then. Absent: none.
   */
  leanStance?(): Stance | null;
  /**
   * R4-LADDER head 2 (`./ladderRequest` `climbAsked`): the body's ladder request is pending (`+0x1334` at 1 or more) --
   * r0004's jump (`FUN_00583490` D4:L481365) and dive to prone (`FUN_0058a100` D4:L484650) refused. False when absent.
   */
  climbAsked?(): boolean;
  /**
   * CORRECTION-BLOCKED-CONVERGES (`Walker.ownMotion`): whether a move holds the mover (a ladder, a climb, a hang) --
   * `TraversalHooks.busy`, which every traversal has; a driver without it holds nothing. False when absent.
   */
  busy?(): boolean;
}

/**
 * TRAVERSAL SEAM (web research 86): what `WalkMode` asks of the traversal moves (`./traversal`'s `Traversal`, made by
 * the factory `main.ts` hands `WalkMode.useTraversal`, so this file imports none of it): the tick, the clip for the
 * animator, the root the camera stands on, the yaw a move holds, the peek, the action and lean buttons, and a reset.
 */
export interface TraversalHooks extends TickDriver {
  /** LATER 492: what the water allows the local stance press now (`Traversal.stanceAllows`); absent, no water known. */
  stanceAllows?(walker: Walker): { crouch: boolean; prone: boolean };
  pose(): TraversalPose | null;
  rootY(): number | null;
  yaw(): number | null;
  /** The camera's peek value `DAT_004161c0`, -1 left .. 1 right (`./playerCamera` `peekShift`). */
  peek(): number;
  /** The peek held (state 3): -1 left, 1 right, 0 none -- the body's lean, not the camera's eased value. */
  peeking(): -1 | 0 | 1;
  /** PF-20: the peek's lean clip pushed and playing (`FUN_0057d810`), for `GetThrowAnim`'s toss; false when absent. */
  leanClipOn?(): boolean;
  action(): void;
  lean(side: -1 | 0 | 1): void;
  reset(walker?: Walker): void;
  /** Whether a move holds the mover (a ladder, a climb, a hang): no jump and no stance change then. */
  busy(): boolean;
  /** The jump while busy (hanging: let go); true when it did something. */
  jump(walker: Walker): boolean;
  /** The dive (`FUN_0057e540`) in place of a go-prone from a run; true when it dived. */
  dive(walker: Walker): boolean;
  /** OT.R67: whether a go-prone now would be the dive (`dive`'s own test, `FUN_00584b00`); absent, never. */
  canDive?(walker: Walker): boolean;
  /** OT.R67: a dive under way; absent, none. */
  inDive?(): boolean;
  /** R4-LADDER head 2 (`Command.climbTake`): the room's grant taken on this command (`Traversal.ladderTake`); absent, none. */
  ladderTake?(seq: number): boolean;
  /**
   * OT.R67 (`PRONE_POP_ADAPTATION`, `./stanceButton` `popStance`): the prone-pop out of the dive under way -- `'dive'`
   * stood, `'refused'` nothing changed, null no dive. Absent: none.
   */
  cancelDive?(walker: Walker): PopOutcome;
  /**
   * A stance button while busy (a climb or a hang: the request kept, no move; HS-093) or peeking (PF-20: the peek ends, no
   * transition, the stance kept); true when it did something.
   */
  stanceButton(walker: Walker, stance: Stance): boolean;
  /**
   * PF-17 (`./net/fireCapability`, research 218 s1): the move's clip as the fire's gate reads it -- its name, its phase
   * (the key's fraction; a loop's within its cycle) and whether it plays backwards -- and whether the move is an actor
   * state `FUN_005a7de0` refuses outright (D:L462612: only 0, 1, 2, 3 and 6 fire; `NOFIRE_STATE_READING`). Null when
   * no move's clip plays. Absent: the moves give the gate nothing.
   */
  clip?(): { clip: string; phase: number; reversed: boolean; stateRefused: boolean } | null;
  /**
   * NU-1b B7 (research 313 sections 4 and 8.1; `CLIMB_HIT_CANCELS_READING`): a non-lethal flinch taken over a running
   * climb pops it first (`FUN_005a2690` D:L460011-460019); true when a climb was popped. Absent: nothing popped.
   */
  flinchPop?(walker: Walker): boolean;
  /**
   * LATER 526: the moves' whole state as it stands, kept by a take that pops it (`./walk` `WalkMode.mountTake`) for the
   * room's refusal of that take to lay back (`restore`). Absent: none kept, none laid back.
   */
  keep?(): TraversalKept;
  /** LATER 526: the state `keep` kept laid back on these moves (nothing is heard: the move is put back, not begun). */
  restore?(kept: TraversalKept): void;
}

/** LATER 526: the moves' state as `TraversalHooks.keep` kept it (opaque: only `restore` reads it). */
export type TraversalKept = { readonly __traversalKept: unique symbol };

/**
 * `FUN_0057e1b0`: a take-off at this speed or more (`225 <= |v|^2`, the local velocity) is the running jump. The velocity
 * is the clip's, `+0x2c..+0x34` (D:L440812-440814; r0004 0x583668-0x583694), which `FUN_0057a330` writes from the top
 * clip's root velocity (D:L438908-438985) and the walls never cut (`FUN_005483d0` cuts only `+0xf44` and `+0x1350`,
 * D:L413533-413597): `Walker.jump` reads the tick's velocity before the walls (`bodyVelocity_`). Proven by ac's r0004
 * ditch capture (agent-mail/evidence/eph-hunt-2026-11-01/segment-body/ditch-capture/RESULTS.md, 2026-11-04): blocked,
 * the body moving 0.00 a second against a clip velocity of 65, every press gave the running jump (type 8), never the
 * standing jump (178). LATER 676.
 */
export const RUNNING_JUMP_SPEED = 15;
/**
 * LATER 676's slide case (research 86 s3.8; a reading): on a sliding floor the port's tick velocity is the slide's
 * displacement (`slideOrMove`), the clip's root velocity is not. `'clip'` (built): the jump's speed test reads the
 * tick's velocity before the slide replaced it -- the stick's, so a body sliding with the stick idle stands to jump.
 * `'slide'`: it reads the slide's displacement velocity, so a slide over 15 a second launches (the port before the fix).
 * Unread: whether the slide clip `FUN_0054f330` plays (research 201 s3) carries a root velocity into `+0x2c`. Settled by
 * a read of the slide clip's root channel, or an r0004 capture of `+0x2c..+0x34` on a steep slide with the stick idle.
 * Unreachable on the disc's surfaces today (`steepSlide.test.ts`): they slide only steeper than `max_slope`
 * (`SLIDE_DISC_SURFACE_KIND` 4), where the jump's slope test (`+0x1348`) refuses first; only a kind-0 floor would ask it.
 */
export const JUMP_SPEED_SLIDE_READING = 'clip' as 'clip' | 'slide';
/** `FUN_0057e1b0` -> `FUN_005af930`: the running jump's impulse lands in the fall speed this long after the take-off (`actor+0x1360 = 0x3dcccccd`). */
export const JUMP_DELAY = 0.1;
/** `actor+0x135c = 0x3ecccccd`: no jump this long after a running jump's take-off, or after any landing (`FUN_005af930`). */
export const JUMP_LOCK = 0.4;
/** `FUN_0054d9a0`: the carried velocity runs down by this many units a second, each second, through a landing clip. */
export const CARRY_DECAY = 150;
/** `FUN_005af590`: the soft landing's speed, units a second (`|actor+0x38|^2 <= 400`); the stick at rest also gives it. */
export const LAND_STILL = 20;
/**
 * KNOCK-LAND-GATE-R4 (LATER 1691; reading, pending review -- atlas-parity's read, non-author Opus,
 * `w-knockfall-lookahead/reading.md` s2.2, sha256 a648fbb2...): a knocked body's fall does not end on its touchdown.
 * r0004 `FUN_005b5660` (PostCheckDIDown; r0001 `FUN_005af930`) runs each frame; with a fall blend on top ("Fall forward" /
 * "Fall backwards", `DAT_0040a0a0` / `DAT_0040a0a8`), on the landing frame and every grounded frame after, it pushes
 * `Land` (`FUN_00585a80`, D4:L508150-508158) when the posed root's height `*(+0x2e8) + 4` is at or under `limit` /
 * the ground normal's y (`+0x134c`) -- capped at `cap`, and `cap` itself when that y is not over 0 (D4:L508140-508149;
 * r0001 a fixed 4.0, D:L466839, D:L466932) -- else zeroes the knock `+0x1354..+0x135c` and sets the fall clip's play
 * record `+0x18` to `rate` (D4:L508159-508169), so nothing moves the body across (`FUN_00552790` under the fall
 * blend). LOOKAHEAD-STOP-r0004 (a capture of r0004, MP5; zip sha256 fd8e5630...; KB-1, KF-1) obeys it on every row:
 * KB under the flat top's 4.0 (root4 6.707 .. 3.545, `Land backwards` the row after), KF under the ramp's 4.128.
 * [Named, not built: the original's actor falls on under the floor through the hold (KB to 4 u under it) while the root
 * comes down; the port keeps the feet on the floor, so the drawn body stands higher until `Land`. On the ramp the
 * original's body also shifts about +3.5 u in x through the hold (KF-1 rows 143-145) where the port holds x and z
 * (the review's F4). The rate 3.0 is a code literal, 0x40400000 written to the play's `+0x18` (D4:L508060,
 * D4:L508165; r0001 D:L466855), and the capture's clip step agrees (0.0178 a row before, 0.0534 after).]
 */
export const KNOCK_LAND_GATE_READING = { limit: 4.0, cap: 20.0, rate: 3.0 } as const;
/**
 * `FUN_005817d0` / `FUN_00581c10`: a stance change at more than this (`speed^2 > 100`) runs on without a transition clip. The
 * speed is `+0x2c..+0x34`, all three axes (r0004 `FUN_00587210` D4:L483293-483304, `FUN_00586d80` D4:L483156-483176): under
 * a held stance clip that clip's own root velocity (`Walker.heldClipSpeed`; HS-064 part 3, research 80 section 6g).
 */
export const STANCE_MOVING = 10;

/**
 * The running jump's impulse, units a second up: `actor+0x1364 = jump_factor x gravity x -0.4` (`FUN_0057e1b0`, decomp
 * 440830), the fall speed `FUN_005af930` writes 0.1 s after the take-off -- 0.85 x 235 x 0.4 = 79.9.
 */
export function runningJumpSpeed(t: { jump_factor: number; gravity: number } = JUMP_TABLE): number {
  return t.jump_factor * t.gravity * 0.4;
}

/**
 * The clips the mover waits on -- the standing jump, the landings, the heavy fall's hits, the deadly fall and the
 * three stance transitions -- as `motion.rdr`'s `playback` and `NoInterrupt` and `MOTION_P.ZAR`'s key count and root
 * travel (x, z over keys 0 to n - 1): transcribed (W2.R5), pinned against both files by the fixture test.
 *
 * `noInterrupt` is the phase past which the stick cuts the clip (`FUN_00587c20`, decomp 445514-445576: an entry's
 * `NoInterrupt`, 0 when absent and 1 when bare -- never). SEP-POP (OT.R93): the three stance transitions carry their
 * entries' own too (`seal_stand2crouch` and `seal_crouch2prone` absent, `seal_stand2prone` 0.9). The same function
 * refuses actions 17, 19 and 25 by id when the controller's slot `+0x30` answers (D:L445536-445545) -- and `+0x30` is
 * `IsAi`: the player's `CSealCtrl` (vtable 0x6694b0) holds 0x5499d0, which answers 0, the AI's `CSealCtrlAi` (0x6693f0)
 * 0x575c40, which answers 1 (research 191 section 4, STRONG). *Was* (to 2026-10-31): read as the player's, so the port
 * held the three whole for every SEAL. The refusal is now the walker's (`Walker.stanceCut` off: the bots; COMBINED's
 * player cuts too since COMBINED-CUT, OT.R93), not this table's.
 */
export const ACTION_CLIPS = Object.freeze({
  jump: { playback: 1.1, frames: 20, noInterrupt: 0.7, travel: [0, 0] },
  launch: { playback: 2.4, frames: 25, noInterrupt: 1, travel: [0, 0] },
  land: { playback: 0.7, frames: 20, noInterrupt: 0, travel: [0.19, -2.09] },
  landHard: { playback: 1, frames: 20, noInterrupt: 0.35, travel: [0.19, -2.09] },
  standToCrouch: { playback: 0.65, frames: 27, noInterrupt: 0, travel: [-1.2, 1.27] },
  crouchToProne: { playback: 0.9, frames: 33, noInterrupt: 0, travel: [0.99, -8.39] },
  standToProne: { playback: 1, frames: 36, noInterrupt: 0.9, travel: [-1.59, -3.41] },
  hit: { playback: 3.7, frames: 22, noInterrupt: 0.8, travel: [0.48, -16.63] },
  hitStomach: { playback: 2.9, frames: 32, noInterrupt: 0.8, travel: [0.63, 6.79] },
  landDeath: { playback: 0.4, frames: 11, noInterrupt: 1, travel: [0.05, -0.72] },
  getUp: { playback: 2, frames: 27, noInterrupt: 0.8, travel: [-1.79, -1.1] },
  // The rifle <-> pistol swap's full-body clips (`FUN_005a64c0`): `NoInterrupt ()`, but the standing one gives way to the
  // stick all the same (`FUN_00550ef0` 418183: action 0x35 is tested whatever `FUN_00587c20` says).
  swapStand: { playback: 1.32, frames: 32, noInterrupt: 1, travel: [0, 0] },
  swapCrouch: { playback: 1, frames: 23, noInterrupt: 1, travel: [0, 0] },
  swapProne: { playback: 1.8, frames: 38, noInterrupt: 1, travel: [0, 0] },
  // BLAST KNOCK (`./net/blast`): `Fall forward` / `Fall backwards` in the air, `Land backwards`, `Get up backwards`
  // (`motion.rdr` playback and NoInterrupt, `MOTION_P.ZAR` keys and root travel; `Land forward` is `landDeath`).
  fallForward: { playback: 2, frames: 15, noInterrupt: 1, travel: [0, 0] },
  fallBackwards: { playback: 2, frames: 16, noInterrupt: 1, travel: [0, 0] },
  landBackwards: { playback: 0.4, frames: 12, noInterrupt: 1, travel: [-0.24, 4.58] },
  getUpBackwards: { playback: 2, frames: 13, noInterrupt: 0.8, travel: [1.21, -6.95] },
  // PF-19 (`./net/blast`, research 218 s3, 179 s11.9): `Prone cover` (`guard_prone_cover`), the knock's reaction on a
  // living prone SEAL (`FUN_0057e770` D:L441018-441020): `motion.rdr` playback 4.3, `NoInterrupt ()` bare (never cut by
  // the stick), `NoFire ()` bare; `MOTION_P.ZAR` 16 keys and its root's travel (-0.016, 0.078: in place) -- 3.78 s by
  // `oneShotSeconds`. No push: only the clip's own root moves the body.
  proneCover: { playback: 4.3, frames: 16, noInterrupt: 1, travel: [-0.02, 0.08] },
  // LATER 1188 (research 447 s12): a hostage's flashbang cower (`Flashbang cower`, `Crouch flashbang cower`, GLOBAL):
  // `motion.rdr` playback and NoInterrupt, `MOTION_P.ZAR` keys (40, 55) and root travel (the golden's re-derivation).
  cowerStand: { playback: 5.2, frames: 40, noInterrupt: 1, travel: [-4.73, 11.46] },
  cowerStand2: { playback: 4.8, frames: 40, noInterrupt: 1, travel: [1.36, -0.77] },
  cowerCrouch: { playback: 5.1, frames: 55, noInterrupt: 1, travel: [1.54, -0.28] },
  cowerCrouch2: { playback: 4.7, frames: 55, noInterrupt: 1, travel: [2.83, -0.68] },
  // PAR-84 (research 230 section 5.2.10): the launcher's raise, `Rifle -> Launcher` (`seal_rifle2launcher`) from the rifle
  // and `Pistol -> Launcher` (`seal_pistol2launcher`) from the pistol (`FUN_005a6d30` D:L462112-462116), and the still
  // lower, the same clip reversed (`FUN_005a6b70` D:L462069-462070, D:L462078-462079): `motion.rdr` playback 1.5,
  // `NoInterrupt ()` bare (never cut by the stick), looped 0, no `BlendOverlay` (a full-body one-shot on the stack);
  // `MOTION_P.ZAR` 35 and 24 keys and the root's travel over keys 0 to n - 1 (`roomStillReloadJump.test.ts`, "PAR-84").
  rifleToLauncher: { playback: 1.5, frames: 35, noInterrupt: 1, travel: [-0.98, 2.8] },
  pistolToLauncher: { playback: 1.5, frames: 24, noInterrupt: 1, travel: [-1, 2.81] },
  // NU-5 X1 and research 324 P2 (research 323 §1.5; research 211's table): `Swap rifle` (`DAT_003dec78`,
  // `seal_swaprifle`), the pick-up's clip -- `motion.rdr` playback 1.1, `NoInterrupt ()` and `NoFire ()` bare,
  // NoPitchtwist, no `BlendOverlay` (a full-body one-shot on the stack); `MOTION_P.ZAR` 31 keys and its root's travel
  // (0.117, 0.051) -- read through the repository's readers (`roomPickups.test.ts` "NU-5 the Swap rifle clip"). Two
  // names, one clip: the exchange's (`FUN_00588bc0` D:L458209-458211, the taker's own console only) and the launcher
  // claim's (D:L458199-458206, every console), so another page can draw the one and not the other (`ACTION_CODES`).
  swapRifleExchange: { playback: 1.1, frames: 31, noInterrupt: 1, travel: [0.12, 0.05] },
  swapRifleClaim: { playback: 1.1, frames: 31, noInterrupt: 1, travel: [0.12, 0.05] },
} as const);

/**
 * MOVE-1 (B196; research 80 section 6g; reading, pending review; SEPARATE only under OT.R93 until H392, the owner's
 * 2026-11-14 ruling "Always the original's (Recommended)": every stance mode and the bots): while action 0x13
 * (`crouchToProne`) is current, the body tick `FUN_0054d9a0` (r0001 D:L416435-416455; r0004 twin 0x552790, the same
 * code at 0x552800-0x5528b8) replaces the top play's vector with (0, 0, +8 / T), -8 / T under the node's flag 0x20 (the
 * reverse flag: `FUN_0028c160` sets it, D:L134094), and adds it to the velocity `+0x2c`; T is the clip's `anim+0x10`
 * (its `playback`) times `FUN_0028ada0`'s (n - 1) / n (D:L133349-133366; r0004 0x28c130) -- 0.8727 s, not the port's
 * one-shot length `ACTION_SECONDS` (playback x ((n - 1) / n)^2, 0.8463 s). Over the port's clip that is 7.76 units of
 * local z (behind) against the clip's own -8.39: the drop and the pop move about 1.17 u -- just outside the capture's
 * 0.9-1.1 u on r0004 (eph-hunt rerun-sep-pop), recorded, not tuned (review F1). Named a reading for one inference:
 * `+0x2c` already holds the clip's root when the vector is added. Owed: a PINE trace of `+0x2c..+0x34` and the top
 * node's +0..+8 through a drop and a pop.
 */
export const CROUCH_PRONE_PUSH_READING = 8;

/**
 * The movement locks (the owner, 2026-09-29: "SOCOM should lock your movement when throwing a grenade or planting
 * certain equipment"): the one-shots the kit pushes on the actor's action stack (`FUN_00588bc0`), by clip. The rule:
 *
 * - **What locks.** A throw (`FUN_005802b0` pushes `GetThrowAnim`'s clip at the release of the button, decomp
 *   441900-441903), the claymore's placing (`Place claymore`, `seal_place_claymore`), and a reload started still
 *   crouched (`|v|^2 <= 400`) or prone (`FUN_005a82e0` 462786-462930: `Rifle crouch reload` / `Rifle prone reload`, the
 *   pistol's `Pistol ...`). None is a `BlendOverlay` motion, so each goes on the stack itself, not on the second
 *   channel over the locomotion; with a non-looped entry on top `FUN_00550ef0` does not run the ground state
 *   (418172-418246: `FUN_005870e0` only when the entry is cut), so the SEAL moves by the clip's root alone
 *   (`FUN_0028c250`): not at all on a throw (one root key), 0.4 over the claymore's 2.4 s.
 * - **A full lock, not a slow-down; the turn stays free.** The move axes are not scaled, they are not read; the turn
 *   (`actor+0x23c`) is zeroed only for a clip flagged `NoTurn` (`FUN_00587e00` at 418689-418692), and none of these is.
 * - **When it ends.** When a move axis or the turn passes 0.1 once the clip's phase is past its `NoInterrupt`
 *   (`FUN_00587c20` 445514-445576 with the stick test at 418180-418190), or at the clip's end. Every throw's release
 *   comes before its `NoInterrupt` (0.46 / 0.49 standing, the toss 0.69 / 0.75, crouched 0.70 / 0.8, prone 0.66 and
 *   0.56 / 0.9, the peeks' 0.55 and 0.87 / 0.9), so the grenade is always out first; the claymore is down at 1.3 s, its
 *   `NoInterrupt` 0.9 is 2.39 s.
 * - **What does not lock.** Holding the throw (the power's chase, `FUN_00594cf0` 0x595ea0-0x595f28: nothing there
 *   touches the move axes); the standing reload (`seal_reload` has no `NoInterrupt`: the first push cuts it, and
 *   `FUN_00550ef0` 418202-418214 carries it on as `Moving rifle reload`, the upper body's); a reload started moving
 *   (that overlay from the start); the Detonator (`CZKit_DetonateRemoteExplosives` plays no SEAL clip). *Was* "a door
 *   (the action runs the door's zAnim, which moves the leaf, not the SEAL)": corrected 2026-10-23 (research 92 section
 *   2) -- the door's program pushes `Open door` on the presser, and since 2026-11-07 that push holds the body as these
 *   do, from the window its owner keeps (`PUSHED_CLIPS`, `Walker.pushedOnTop`).
 *
 * Each as `motion.rdr`'s `playback` and `NoInterrupt` and `MOTION_P.ZAR`'s key count and root travel, pinned against
 * both by `test/moverHold.test.ts`. `still`: only started at 20 a second or under (`FUN_005a82e0`'s `bVar3`).
 */
export const HOLD_CLIPS = Object.freeze({
  seal_throwgrenade: { playback: 1.6, frames: 28, noInterrupt: 0.49, travel: [0, 0], still: false },
  seal_tossgrenade: { playback: 1.6, frames: 30, noInterrupt: 0.75, travel: [0, 0], still: false },
  seal_crouch_throwgrenade: { playback: 1.1, frames: 19, noInterrupt: 0.8, travel: [0, 0], still: false },
  seal_prone_throwgrenade: { playback: 1.6, frames: 27, noInterrupt: 0.9, travel: [0, 0], still: false },
  seal_prone_tossgrenade: { playback: 1.1, frames: 27, noInterrupt: 0.9, travel: [0, 0], still: false },
  seal_toss_rlean: { playback: 1.25, frames: 35, noInterrupt: 0.9, travel: [0, 0], still: false },
  seal_toss_llean: { playback: 1.2, frames: 28, noInterrupt: 0.9, travel: [0, 0], still: false },
  seal_place_claymore: { playback: 2.7, frames: 55, noInterrupt: 0.9, travel: [-0.36, 0.23], still: false },
  seal_crouch_reload: { playback: 1.9, frames: 28, noInterrupt: 0.35, travel: [0.28, -0.19], still: true },
  seal_p_crouch_reload: { playback: 1.7, frames: 29, noInterrupt: 0.35, travel: [0.02, 0.04], still: true },
  seal_prone_reload: { playback: 1.7, frames: 30, noInterrupt: 0.5, travel: [-0.03, 0.01], still: false },
  seal_p_prone_reload: { playback: 1.7, frames: 31, noInterrupt: 0.5, travel: [0.02, -0.01], still: false },
  // Appended (the equipment's hand pass, research 85 s8.1) -- every earlier code keeps its number on the wire. C4's plant,
  // `Put on wall` (`FUN_005be9a0` -0x69, D:L475420; `NoInterrupt ()` bare: never cut), its root's 1.8 along z; the
  // pistol's toss (`FUN_0058c820`'s pair, D:L494750: its own playback 2.0 and NoInterrupt 0.8); the pistol's plant (no
  // root track: in place). The pistol's other throws and its claymore keep their rifle type's code: the same playback,
  // keys, NoInterrupt and travel on the disc. With these the four bits of `HOLD_SHIFT` are full (15 codes).
  seal_put_onwall: { playback: 2.5, frames: 42, noInterrupt: 1, travel: [-0.04, 1.8], still: false },
  seal_p_tossgrenade: { playback: 2, frames: 30, noInterrupt: 0.8, travel: [0, 0], still: false },
  seal_p_put_onwall: { playback: 2.5, frames: 42, noInterrupt: 1, travel: [0, 0], still: false },
} as const);
export type HoldClip = keyof typeof HOLD_CLIPS;

/** The holds in a fixed order: the wire sends a hold as its index here plus 1 (`./net/protocol` `holdBits`). */
export const HOLD_CODES: readonly HoldClip[] = Object.freeze(Object.keys(HOLD_CLIPS) as HoldClip[]);

/** How long each runs if nothing cuts it: the one-shot's run to its last key (`oneShotSeconds`, `FUN_0028c4f0`). */
export const HOLD_SECONDS: Readonly<Record<HoldClip, number>> = Object.freeze(Object.fromEntries(
  Object.entries(HOLD_CLIPS).map(([k, c]) => [k, oneShotSeconds(c.playback, c.frames)]),
) as Record<HoldClip, number>);

/** Whether a clip name is one of the holds. */
export const isHoldClip = (clip: string): clip is HoldClip => Object.prototype.hasOwnProperty.call(HOLD_CLIPS, clip);

/**
 * The door-open body hold (the owner, 2026-11-07: "u shouldnt be able to open then move right away"; research 92
 * section 2, "The body under the door clip"; reading, pending review): the clips a door's program pushes on the presser
 * (`ai::ANIMATE` -> `FUN_00588bc0(actor, type, stance, 0, 0)`, D:L487256-487260; `./doors` `openDoorClip`) -- `Open
 * door` and the kick with either hand. Each is a full-body one-shot on the action stack (`motion.rdr`: looped 0, no
 * `BlendOverlay`), so while it is on top `FUN_00550ef0` runs no ground state (D:L418171-418203: `FUN_005870e0` only on
 * the stick's cut or the end test) and the tick's advance feeds the top play's root velocity to the actor
 * (`FUN_0057a330` -> `FUN_0028c250` D:L438910, scaled D:L438985): the stick is read, not obeyed, as under a hold. The
 * turn stays free (none carries `NoTurn`: the zeroes at D:L418302-418337 do not name them; the turn D:L418340), and no
 * round is refused (no `NoFire`). The stick or the turn past 0.1 cuts it once its phase is strictly past its
 * `NoInterrupt` (`FUN_00587c20` D:L445550-445556, the test D:L418180-418185) -- the window's `cutFrom` its owner keeps
 * (the room's `doorMotion`, the page's `./walk` `setFlinchPose`) -- or it ends (`until`). `motion.rdr`'s `playback` and
 * `NoInterrupt`, `MOTION_P.ZAR`'s key count and root travel (key n - 1 less key 0, x right and z behind), pinned against
 * the disc by `test/doorHold.test.ts`. `Open door`'s root lunges about 5 ahead and back (keys 0 to 8), the kick's
 * steps 6.5 ahead, the pistol's kick has no root track.
 */
export const PUSHED_CLIPS = Object.freeze({
  seal_open_door: { playback: 0.8, frames: 14, noInterrupt: 0.5, travel: [0.01, -0.29] },
  seal_kickopendoor: { playback: 1.7, frames: 22, noInterrupt: 0.38, travel: [0.4, -6.47] },
  seal_p_kickopendoor: { playback: 1.7, frames: 43, noInterrupt: 0.38, travel: [0, 0] },
} as const);
export type PushedClip = keyof typeof PUSHED_CLIPS;

/** Whether a clip name is one a door's program pushes (`PUSHED_CLIPS`). */
export const isPushedClip = (clip: string): clip is PushedClip => Object.prototype.hasOwnProperty.call(PUSHED_CLIPS, clip);

/**
 * A pushed clip on top of the body's stack on the command the mover runs now (`Walker.pushedOnTop`): its clip, the seconds
 * since its push on the commands' clock (its window's start), and whether that command may cut it (`cuttable`: the
 * window's `flinchCutAt` -- past its `NoInterrupt` and `FLINCH_CUT_COMMANDS` -- before the stick is asked).
 */
export interface PushedTop { clip: PushedClip; t: number; cuttable: boolean }

/**
 * The reload's clip that holds the mover (`FUN_005a82e0`, decomp 462786-462930), or null: crouched `Rifle crouch
 * reload` / `Pistol crouch reload`, prone `Rifle prone reload` / `Pistol prone reload`; standing none -- `seal_reload`
 * gives way to the first push and goes on over the locomotion (the header of `HOLD_CLIPS`). Whether the SEAL is still
 * enough for the crouched one is `Walker.hold`'s test. The rifle's and the pistol's families only (`./reloadClip`
 * `reloadHolds`, B-18): the shotgun reload's, the pump's and `Rifle m203 reload`'s clips hold none, and the stance waits
 * on their still clip's life (`oneShotOnTop`).
 */
export function reloadHold(stance: Stance, pistol: boolean): HoldClip | null {
  if (stance === 'crouch') return pistol ? 'seal_p_crouch_reload' : 'seal_crouch_reload';
  if (stance === 'prone') return pistol ? 'seal_p_prone_reload' : 'seal_prone_reload';
  return null;
}

/**
 * PAR-67 (research 251 section 12.5): the seconds the stick's cut reads a reload's still clip behind the push's clock --
 * one game frame. The player's push (`FUN_005a82e0`) comes from the kit's frame (`FUN_005c0fd0`) in the actor update
 * (`FUN_005506a0` D:L417907), the `entity_post_tick` pass, after the driver's `entity_tick` (`FUN_001ec480` D:L50925,
 * D:L50929); the play advances only in the driver (D:L418293, D:L418454), which asks the cut first (D:L418180). So the
 * cut t seconds after the push reads the phase at t minus a game frame: the reload's holds below, and the room's and the
 * page's lock (`./reloadLock` `reloadCutAt`), on one command. PAR-70 (research 251 section 12.5): the throws' holds lag
 * by it too (`LAGGED_HOLDS`); the plants' keep the push's own clock (`HOLD_PUSH_FRAME_READING`). PAR-74: the claymore's
 * and the PMN's placing lags by it too, the bomb's plant and C4's keep the push's clock (`HoldPass`, `holdPassOf`).
 */
export const RELOAD_PUSH_LAG = GAME_FRAME_DT;
/**
 * The holds whose every push lands after the frame's driver, so whose cut (`Walker.holdCut`) and uncut end
 * (`Walker.runHold`, `reloadPlayedOut`) read the phase `RELOAD_PUSH_LAG` behind the hold's clock -- PAR-67's set of the
 * reload's holds, generalised by PAR-70 (research 251 section 12.5). The reload's (`reloadHold`; the shotgun's and the
 * pump's stand in on two of them, H77): the kit's frame's push (above). The throws': `GetThrowAnim`'s clip, pushed only
 * by `FUN_005802b0` (D:L441900) from `FUN_005be9a0`'s hand-grenade branch (D:L475501), which only the kit's frame
 * reaches (`FUN_005c0fd0` D:L476624, D:L476638; the other caller `FUN_005c0020`, D:L475994, fires 0x97, 0x98 and 0x9a,
 * whose branches come first) -- the pistol's toss its pair (`FUN_00588bc0` -> `FUN_0058c820`). Not here: C4's
 * `Put on wall` (pushed from the Action button in the controller's tick, `entity_pre_tick`, before the driver: the
 * push's own clock), and `Place claymore`, one hold code for pushes from both passes (`holdPassOf`, PAR-74).
 */
const LAGGED_HOLDS: ReadonlySet<HoldClip> = new Set<HoldClip>([
  'seal_crouch_reload', 'seal_p_crouch_reload', 'seal_prone_reload', 'seal_p_prone_reload',
  'seal_throwgrenade', 'seal_tossgrenade', 'seal_crouch_throwgrenade', 'seal_prone_throwgrenade',
  'seal_prone_tossgrenade', 'seal_toss_rlean', 'seal_toss_llean', 'seal_p_tossgrenade',
]);

/**
 * PAR-74 (research 251 section 12.5, "PAR-74"): where a hold's push lands in the frame -- `'after'` the driver (the kit's
 * frame, `entity_post_tick`: its cut and its uncut end read the phase `RELOAD_PUSH_LAG` behind the hold's clock, the end
 * `reloadPlayedOut`'s) or `'before'` it (the controller's tick, `entity_pre_tick`: the push's own clock, the end
 * `swapPlayedOut`'s, the driver's end test on that clock -- not the last key).
 */
export type HoldPass = 'before' | 'after';

/**
 * PAR-74 and PAR-75 (research 251 section 12.5, "PAR-74"): the pass of a hold's push -- the item's, which the code fixes
 * for every hold but one. `LAGGED_HOLDS`: after. C4's `Put on wall` and its pistol pair: before (`FUN_00592d50`
 * D:L452055 -> `FUN_005be9a0` D:L475420, the Action button in the controller's tick). `Place claymore` is pushed from
 * both: the claymore's (-0x67, D:L475322) and the PMN's (-0x62, D:L475354) from the kit's frame (`FUN_005c0fd0`
 * D:L476624, D:L476638) -- after, the code's default, as the page's kit lays it (`./matchThrow` `throwStart`); the bomb's
 * plant (-0x66, D:L475481) from the plant's hold timer in the controller's tick (`FUN_00594cf0` D:L453273 ->
 * `FUN_005920c0` D:L451514) -- before, `asked` by its layer (`./bombPage` `ownBombBody`; the room by its own bomb,
 * `room.ts`); the bomb's drop (`FUN_0059ddb0` D:L457611) as `./bombPage` `BOMB_DROP_PUSH_PASS_READING`. `asked` is
 * ignored for every other code.
 */
export function holdPassOf(clip: HoldClip, asked?: HoldPass): HoldPass {
  if (clip === 'seal_place_claymore') return asked ?? 'after';
  return LAGGED_HOLDS.has(clip) ? 'after' : 'before';
}

/**
 * PAR-79 (research 251 section 12.3, "PAR-79"): the holds the fall covers and a clipless landing hands back, kept in step
 * with the room's and the page's still clip (`./stillReloadLife` `stillClipFlight`): the four reload holds (`reloadHold`;
 * the shotgun's, the pump's and the m203's stand in on them, H77 -- `Rifle m203 reload` itself is never covered,
 * `fallCovers`, which the hold cannot tell: research 251 section 12.3's named gap; *PAR-82: told by the room and the
 * page, `Walker.holdCovered`*). `FUN_005af930`'s airborne branch
 * pushes `Jump fall` over the clip (D:L466956-466970 -> `FUN_0057e050` D:L440726), the advance moves only the top
 * (`FUN_0057a330` D:L438708), and the clipless landing's pop hands the clip back at its phase (`FUN_00589aa0`
 * D:L466900-466901 -> `FUN_0028da00` D:L135104-135107). The throws' and the plants' holds are one-shots the fall covers
 * too: not built here (the take-off still ends them, `replaced`).
 */
const COVERED_HOLDS: ReadonlySet<HoldClip> = new Set<HoldClip>(['seal_crouch_reload', 'seal_p_crouch_reload', 'seal_prone_reload', 'seal_p_prone_reload']);

/**
 * PAR-69 (research 251 section 12.5): whether a reload's still clip has come off by itself `t` seconds after its push,
 * as the driver's end test reads it -- asked before the tick's advance when nothing cut (`FUN_00550ef0`
 * D:L418192-418193 -> `FUN_00582540` -> `FUN_0028c6e0` D:L442925): the play's stored phase, a game frame behind the
 * push's clock (`RELOAD_PUSH_LAG`, PAR-67), plus half a frame's step at the clip's own `playback` -- the play's speed
 * (`ReloadTime`'s, D:L462936-462939) is not in it (D:L134291-134297) -- strictly past the stop (n-1)/n
 * (D:L134298-134300). `period`: the seconds the clip plays over (`ReloadTime`, or its `playback`). A command past the
 * last key wherever `period` is the `playback`. The lagged holds' end (`Walker.runHold`, `LAGGED_HOLDS`: the
 * reload's and, since PAR-70, the throws') and the still clip's life, its jump refusal and its cut's bound, room and
 * page (`./reloadLock` `reloadEnded`), ask it.
 */
export function reloadPlayedOut(t: number, period: number, frames: number, playback: number): boolean {
  const e = frames < 2 ? 1 : (frames - 1) / frames;
  return Math.max(0, t - RELOAD_PUSH_LAG) / (period * e) + GAME_FRAME_DT / (2 * playback * e) > e;
}

/**
 * PAR-80 (research 251 section 12.5, "PAR-80"): whether a swap's full-body play (`Rifle -> Pistol` 0x35, `Crouch rifle
 * -> Pistol` 0x36, `Prone rifle -> Pistol` 0x37) has come off by itself `t` seconds after its push, as the driver's end
 * test reads it (`FUN_00550ef0` D:L418192-418193 -> `FUN_00582540` -> `FUN_0028c6e0` D:L442925, D:L134283-134308): the
 * phase on the push's own clock -- the swap is pushed before the driver, on its press's frame (`FUN_00551ec0` D:L418611
 * -> `FUN_005dfc80` D:L494228 -> `FUN_005c1660` D:L476734 -> `FUN_005a64c0` -> `FUN_00588bc0`), as C4's plant (PAR-70)
 * -- plus half a frame's step at its `playback`, strictly past the stop (n-1)/n; reversed the same seconds (the phase
 * from the stop down, past 0). `FUN_00582540` answers 1 there: the swap's key callback (`FUN_00588bc0`
 * D:L446304-446398) was run and cleared at its key by the advance (`FUN_0057a330` D:L438995-439003), long before the
 * stop, so `+100` is 0 (D:L443131-443132). One command before the last key (`oneShotSeconds`) for each of the three.
 */
export function swapPlayedOut(t: number, playback: number, frames: number): boolean {
  const e = frames < 2 ? 1 : (frames - 1) / frames;
  return t / (playback * e) + GAME_FRAME_DT / (2 * playback * e) > e;
}

/**
 * PAR-81 (research 230 section 5.2.6): the command, counted from the push's own as the first (`TICK` each), on which a
 * full-body play pushed before the driver on its press's frame comes off by the driver's end test (`swapPlayedOut`). The
 * launcher's lower is such a play: `FUN_005a64c0` (D:L461875, reached from the press's frame as the swap is,
 * D:L476734) -> `FUN_005a6b70` pushes the raise's own clip reversed in the launcher's set (D:L462069-462070,
 * D:L462078-462079; `seal_rifle2launcher` 35 keys or `seal_pistol2launcher` 24, playback 1.5, `NoInterrupt` bare:
 * never cut), and its end gives the set back (`FUN_00582540` D:L443058-443062 -> `FUN_005a60d0` D:L461769-461771): the
 * 84th command from the rifle's clip, the 82nd from the pistol's.
 */
export function playedOutCommand(playback: number, frames: number): number {
  let k = 1;
  while (!swapPlayedOut(k * TICK, playback, frames)) k++;
  return k;
}

/**
 * PAR-81 (research 230 section 5.2.6): the launcher's set refuses the jump at the press (`FUN_00594cf0` D:L453211-453213
 * asks `FUN_005b4340(actor, 0xb)`, which refuses under `DAT_0044d408`, D:L469466-469471), before any move's own answer,
 * so the port refuses it before the hang's let-go clause too (`room.ts` `jumpRefused`, `./walk` `WalkMode.jump`).
 * [reading: whether a climb's, a ladder's or a hang's start can begin under the launcher's set, or gives it back, is not
 * read -- none of the set's read restorers (`FUN_005a60d0` D:L461769-461771, the driver's stick lower D:L418263-418270)
 * is a move's; the knock's `FUN_005807d0` gives back only the turret's set, D:L442073-442087]
 */
export const LAUNCHER_SET_MOVES_READING = 'refused under a move' as const;

/**
 * PAR-83 (research 230 section 5.2.8): the launcher's stick lower. With the launcher's set on and its base on top (type
 * 0x12, a looped top -- the branch asks it -- the raise popped), the ground driver's looped branch lowers the launcher
 * when a move axis -- `actor+0x240` or `+0x244`, the pad's stick as `Walker.cutStick` holds it -- is strictly past 0.1;
 * the turn (`+0x23c`) is not read (`FUN_00550ef0` D:L418263-418266).
 */
export const LAUNCHER_LOWER_STICK = 0.1;
export function launcherStickLowers(stick: { readonly forward: number; readonly right: number }): boolean {
  return Math.abs(stick.forward) > LAUNCHER_LOWER_STICK || Math.abs(stick.right) > LAUNCHER_LOWER_STICK;
}

/**
 * PAR-83 (research 230 section 5.2.8): the first command the launcher's base is on top, so the stick may lower it -- the
 * one after the raise's end. `raised` is the last command before the raise's push (the `throw` event's seq; the page's
 * `taps`): the raise rides the next, comes off on its `playedOutCommand`-th (`FUN_00582540` D:L443058-443065, the driver's
 * one-shot branch, which runs no stick lower on that command), and the looped branch (D:L418255-418278) reads the base
 * from the command after. `clip`: the raise's (`LAUNCHER_RAISE_CLIPS`, by the firearm it came from).
 * The raise and the still lower are full-body one-shots on the stack, `NoInterrupt` bare, under which the driver runs no
 * ground state (D:L418172-418246): the SEAL stands through them. *Built by PAR-84 (research 230 section 5.2.10; was
 * `LAUNCHER_RAISE_HOLD_READING`, "not held: the port's SEAL walks on through them", research 230 section 5.2.9): the
 * mover holds both as actions (`launcherClip`, `rifleToLauncher` / `pistolToLauncher`), room and page on one command.*
 */
export function launcherBaseCommand(raised: number, clip: { readonly playback: number; readonly frames: number }): number {
  return raised + playedOutCommand(clip.playback, clip.frames) + 1;
}

/**
 * PAR-84 (research 230 section 5.2.10): the launcher's raise as a mover action, by the original's types -- `Rifle ->
 * Launcher` (`DAT_003df0e0`, `seal_rifle2launcher`) from the rifle and `Pistol -> Launcher` (`DAT_003df0e8`,
 * `seal_pistol2launcher`) from the pistol (`FUN_005a6d30` D:L462112-462116); the still lower is the same action reversed
 * (`FUN_005a6b70` D:L462069-462070, D:L462078-462079), as the original's push carries the type and its reverse.
 */
export type LauncherClipName = 'rifleToLauncher' | 'pistolToLauncher' | PickupClipName;

/**
 * NU-5 X1 and research 324 P2: the pick-up's `Swap rifle` as a mover action, kept at its command as the launcher's clips
 * are (`./net/moverSim` `LauncherClips`, `Walker.launcherClip`): the exchange's (`swapRifleExchange`, the taker's own
 * console, `FUN_00588bc0` D:L458209-458211 after `FUN_0059f730` laid the old weapon, D:L458189) and the launcher
 * claim's (`swapRifleClaim`, every console under `FUN_00589900`, D:L458199-458206). A kept clip refuses a raise or a
 * lower riding inside it (`LauncherClips.liveOn`): for these the original's take is refused by the `NoFire` phase test
 * (`FUN_005a8cb0` D:L463157 -> `FUN_005a7de0(actor, 1, 1)`, its last branch D:L462695-462705 through `FUN_0058a8c0`
 * D:L446897-446915; `NoFire ()` bare on `seal_swaprifle`), though `DAT_003dec78` is in neither `FUN_005a7ab0`'s list
 * (D:L462523-462549) nor `FUN_005a7980`'s (D:L462484-462491) -- so it is no swap (`swapping`). Was (PAR-84 to NU-5):
 * `LauncherClipName` held the raise's two names alone.
 */
export type PickupClipName = 'swapRifleExchange' | 'swapRifleClaim';

/** PAR-84: the raise's (and the still lower's) action for the firearm `from` (0 the rifle, 1 the pistol). */
export function launcherClipName(from: 0 | 1): LauncherClipName {
  return from === 1 ? 'pistolToLauncher' : 'rifleToLauncher';
}

/**
 * PAR-84 (research 230 section 5.2.10, read by its build step 1): whether the others see the launcher's raise and still
 * lower. The original sends a push to every console as a Push Blend only when the type's flag byte has bit 0
 * (`FUN_002bbaf0` D:L160789-160790, from `FUN_00588bc0` D:L446408-446416), the bit the anim-set loader sets from a row's
 * `network_log` keyword (D:L496507-496511); `animset.rdr`'s rows of `Rifle -> Launcher` and `Pistol -> Launcher` (the
 * `SOLDIER` set's and the `launcher anim set`'s) carry none (`roomStillReloadJump.test.ts`, "PAR-84", over the tracked
 * `READERC.ZAR`), so no Push Blend goes. The port's wire carries the action (`ACTION_CODES`), and another page draws
 * it (`../remotePlayers` `remoteBodyAction`, NU-6 R1): each copy plays the raise and the lower itself from the
 * character message's item (research 324 §4, the gameplay controller's ruling of 2026-10-14: `FUN_005c8a20` ->
 * `FUN_005c50b0` class 4 -> the copy's `FUN_005c1660` -> `FUN_005a64c0` -> `FUN_005a6d30`, D:L461886, D:L462105-462116;
 * the lower `FUN_005a6b70`, D:L461875), and the room's mover action stands in for that clip. The value is unchanged.
 * [reading: the flag read off the disc's file, not measured running; capture NU6-4 shows the copy's raise]
 * Was: "so no Push Blend goes and another console draws its copy's own ground. ... another page drops it for drawing
 * (`../remotePlayers` `remoteBodyAction`). [reading: ...; what the receiver's copy draws for the item the character
 * message carries is not read (research 230 section 5.2.11)]" -- read by research 324 §1.6, §4.
 */
export const LAUNCHER_RAISE_NETWORK_LOG_READING = false as boolean;

/**
 * PAR-84 (research 230 section 5.2.10-5.2.11): a launcher clip asked of a mover in the air is refused (`'refused'`:
 * `Walker.launcherClip` starts none). Under `AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION` (B-65) the page's take that raises or
 * lowers the launcher passes the gate in the air (`WalkMode.swapGate` -> `Walker.swapRefused`), so EVERY launcher raise
 * or lower taken in the air meets this, on both movers alike: no body clip plays, while the launcher's ready timers still
 * run (`room.ts` `firearmReadyAt`). The value is unchanged; whether the owner wants that, a refusal or a clip is an open
 * question with the controller (B-65's review, F2). Was: "The page's take ... is refused in the air already ..., so only
 * a room whose mover is airborne on the clip's command while the page's was not meets it." [reading: assumed, not
 * cited -- the original's push through `FUN_00588bc0` asks `FUN_00589900` first (called at D:L446072), whose body
 * (from D:L446425) is read only in its first 40 lines, which
 * carry no airborne test (F2 of PAR-84's review); the rest is unread. And the port's fall (`setAirborne`) replaces an
 * action, where the original's `Jump fall` would be pushed over the clip]
 */
export const LAUNCHER_RAISE_AIR_READING = 'refused' as 'refused' | 'started';

/**
 * B-65 (MISSION OT.R151; OWNER-DECISIONS C2): an INTENTIONAL DIVERGENCE, the owner's [adaptation:
 * Scotho, relayed by the main controller 2026-11-24, "B65: allow swapping equipment mid air. intentional divergence."; "this
 * includes nade swapping"]. The original refuses a swap pressed in the air: `FUN_00594cf0`'s gate `FUN_005a8cb0`
 * (D:L463148-463190; the body free -- alive, not in the air: `+0x105e` bit 5, posture 6) and `FUN_005b4340(actor, 4)`
 * (D:L469305-469520: posture 6, `Jump launch` / `Jump fall`) -- research 201 §1, 211 §2. True, `Walker.swapRefused` takes
 * it on the page and in the room alike (the air and the jump's air actions refuse nothing more), and `swapWeapon` plays it
 * as the moving swap's overlay so the flight keeps its fall and its velocity (research 211 §11). Extended to the STANDING
 * jump [adaptation: the owner, 2026-11-25 ~02:17Z, B-65 Q1, "add it to the standing jump as well"]: its `Jump` action
 * (`seal_jump`, the feet on the floor) -- refused by the original as an action playing (`FUN_005b4340(actor, 4)`) --
 * refuses no swap either, taken as the same overlay so the jump's clip, rise and timing run on, and a launcher clip asked
 * under it starts no body clip (`Walker.launcherClip`), as in the air. Everything else stands: the scope, a swap playing,
 * a knock-down, the landings, and a reload in the air (`FUN_005c2a90` D:L477395).
 */
export const AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION = true as boolean;

/**
 * PAR-83: the launcher up on the commands' clock -- the base's first command (`launcherBaseCommand`) and the firearm it
 * came from (`actor+0xf78`, `FUN_005a6d30` D:L462118; the stick lowers back to it, D:L418269).
 */
export interface LauncherUp { readonly base: number; readonly from: 0 | 1 }

/**
 * PAR-83 (research 230 section 5.2.8): the moving lower the stick plays -- out of the launcher's set now, `FUN_005a6b70`
 * pushes `moving_rifle_to_launcher` (`DAT_003df0f0`) or `moving_pistol_to_launcher` (`DAT_003df0f8`) (D:L462073,
 * D:L462082), `BlendOverlay` on the disc, so on the second channel (`FUN_00587780` kinds 8 / 10, D:L445419-445437, run
 * back from its end, `FUN_0028d3f0(.., 1)` D:L438583-438600): `motion.rdr` playback 1.5, `NoFire` bare, no `NoInterrupt`;
 * `MOTION_P.ZAR` 35 and 24 keys (`roomStillReloadJump.test.ts`, "PAR-83").
 */
export const LAUNCHER_MOVING_LOWER = Object.freeze({
  rifle: Object.freeze({ clip: 'seal_mv_rifle2launcher', playback: 1.5, frames: 35 }),
  pistol: Object.freeze({ clip: 'seal_mv_pistol2launcher', playback: 1.5, frames: 24 }),
});

/**
 * PAR-83: the moving lower's life on the second channel's clock, its node freed at the last key (`FUN_0028d170`
 * D:L134703-134737, as `SWAP_OVERLAY_SECONDS`): playback x (n-1)/n -- 1.4571 s to the rifle, 1.4375 s to the pistol.
 * While its node is live `FUN_005a7980` answers (D:L462492-462499), so `FUN_005a7de0` refuses the firearm's round
 * (D:L462636-462638).
 */
export function launcherMovingLowerSeconds(from: 0 | 1): number {
  const c = from === 1 ? LAUNCHER_MOVING_LOWER.pistol : LAUNCHER_MOVING_LOWER.rifle;
  return c.playback * ((c.frames - 1) / c.frames);
}

/**
 * PAR-83, F1 of its review: the moving lower's life on the commands' clock, counted from the stick's command u -- 87
 * commands to the rifle, 86 to the pistol (`launcherMovingLowerSeconds` at 60 Hz, rounded as the room's
 * `firearmReadyAt`). While it lives `FUN_005a7980(actor, 1)` answers (D:L462492-462499), so `FUN_005a8cb0`'s
 * `FUN_005a7de0(actor, 1, 1)` (D:L463159, D:L462636-462638) refuses every slot's take and the swap (D:L453289-453310): a
 * take riding u + 1 .. u + life - 1 is refused, one riding u + life taken (`room.ts` `Player.movingLowerUntil`,
 * `./walk` `WalkMode.swapGate`).
 */
export function launcherMovingLowerCommands(from: 0 | 1): number {
  return Math.round(launcherMovingLowerSeconds(from) / TICK);
}

/**
 * A hold on the mover: its clip, seconds since it started, how long it runs (`oneShotSeconds(period, frames)`) and the
 * clip's `period` -- its `playback`, or the record's `ReloadTime` on a still reload (`FUN_005a82e0` 462935-462940 sets the
 * node's speed to the clip's length over `ReloadTime`, so the stack's phase, the hold and the cut run on that clock).
 */
export interface MoverHold {
  clip: HoldClip; t: number; seconds: number; period: number;
  /** PAR-74: its push's pass (`holdPassOf`): after the driver lags its cut and its end, before it ends on `swapPlayedOut`. */
  pass: HoldPass;
  /** PAR-79: the seconds since a clipless landing handed the hold back (`Walker.land`; absent: never covered). */
  back?: number;
}

/**
 * The move stick in the 9x view or a scope: `FUN_005966a0` 453818-453821 multiplies both move axes by the literal 0.2
 * when `FUN_005b9990` or `FUN_005b90f0` answers, before the controller stores them. The same value as `./zoom`'s
 * `SCOPE_SLOW` (the look's `DAT_00650638`, 453813-453817, a different variable), kept as one constant.
 */
export const SCOPED_STICK = SCOPE_SLOW;

/** `Moving rifle -> Pistol` (`seal_mv_rifle2pistol`, 21 keys, `playback` 1.32, `BlendOverlay`): the swap on the move. */
export const SWAP_OVERLAY = { playback: 1.32, frames: 21 } as const;
/**
 * The moving swap's seconds on the second channel's clock (`FUN_0028d170` D:L134703-134737; research 150 s3.4, R150.5):
 * its key at t is t / playback x n and its node is freed at the last key, t = playback x (n-1)/n -- 1.32 x 20/21 =
 * 1.257 s, not the one-shot's playback x ((n-1)/n)^2 = 1.197 (research 211 s1, G2).
 */
export const SWAP_OVERLAY_SECONDS = SWAP_OVERLAY.playback * ((SWAP_OVERLAY.frames - 1) / SWAP_OVERLAY.frames);

/**
 * The swap `WalkMode.swapWeapon` / `Walker.swapWeapon` picked (`FUN_005a64c0`): the full-body action it started, or
 * the overlay over the locomotion (`overlay` true), and whether it plays backwards (the pistol back to the rifle).
 */
export interface SwapPick { action: 'swapStand' | 'swapCrouch' | 'swapProne' | null; overlay: boolean; reversed: boolean; seconds: number }

/**
 * WEAPON: the swap clip playing on the mover (`Walker.swapProgress`): the action it is (null for the moving overlay),
 * whether it is the overlay, and how far through it is, 0..1 of its seconds whichever way the clip runs. The kit's
 * hand-off and end run on this clock, the one the body is drawn by, not a count of their own.
 */
export interface SwapProgress {
  action: 'swapStand' | 'swapCrouch' | 'swapProne' | null; overlay: boolean; progress: number;
  /**
   * PAR-37 (research 251 section 9): the swap was never the room's -- the page took it on a command after a victory dance's
   * `seq`, which the room ran under the dance and refused (`./walk` `WalkMode.swapProgress`); the kit goes back to the
   * firearm it left (`./kit` `Kit.frame`).
   */
  undone?: boolean;
  /**
   * PAR-51 (research 251 section 9.1): the swap last told `undone` is the room's after all -- the room's stop named a
   * command before it, so the room ran it with no dance and took it (`./walk` `WalkMode.stopVictoryMotionAfter`); the kit
   * takes it again (`./kit` `Kit.frame`).
   */
  redone?: boolean;
}

/**
 * An upper-body clip over the locomotion (the game's second play channel, `FUN_0028d860(anim+0x60, ...)`; a motion
 * flagged `BlendOverlay`): the moving swap. `t` seconds into `seconds`, backwards when `reversed`.
 */
export interface MoverOverlay { clip: string; serial: number; t: number; seconds: number; reversed: boolean }

/** `FUN_00550ef0` (decomp 418180-418190): an interruptible action is cut when a stick axis passes this. */
export const INTERRUPT_STICK = 0.1;

/**
 * `FUN_005ac1f0`'s landing classes (decomp 464864-464968): the contact speed against `m_landSpeed[3]` = the table's
 * gravity x sqrt(2 x `FALLING_DAMAGE_LIGHT/HEAVY/DEATH` / gravity) (`+0x30..0x38`; reCOM `char_dyn.cpp:32-35`):
 * 170.7, 206.8 and 237.5 at 235 and 62 / 91 / 120 units. 0 none, 1 light (over the first), 2 heavy (over the
 * second), 3 death (at or over the third).
 */
export function landingClass(speed: number, g: number = SEAL_TUNING.gravity, heights: readonly number[] = SEAL_TUNING.fallingDamage): 0 | 1 | 2 | 3 {
  const [light, heavy, death] = heights.map((h) => g * Math.sqrt((2 * h) / g)) as [number, number, number];
  if (!(speed > light)) return 0;
  if (!(speed > heavy)) return 1;
  return speed >= death ? 3 : 2;
}

/**
 * How long each holds the mover: the one-shot's run to its last key (`./locomotion` `oneShotSeconds`, `FUN_0028c4f0`):
 * `seal_jump` 0.993 s, the landings 0.632 and 0.903, the transitions 0.603, 0.846 and 0.945.
 */
export const ACTION_SECONDS: Readonly<Record<keyof typeof ACTION_CLIPS, number>> = Object.freeze(Object.fromEntries(
  Object.entries(ACTION_CLIPS).map(([k, c]) => [k, oneShotSeconds(c.playback, c.frames)]),
) as Record<keyof typeof ACTION_CLIPS, number>);

/**
 * PLACEHOLDER (named; research 80 s6c and s7, research 86 s7.2; the page's own, no original counterpart: research 180
 * s1.8, PF-21): in the free walk (`&nomatch`, `&fly`), the deadly fall's `Land forward` gets up
 * (`Get up forward`), since the viewer's walk alone has no death. In the game `FUN_005af590` (decomp 466641-466728)
 * pushes `Land forward` in state 8 and the SEAL dies there (the vtable's +0x90, `FUN_005a5da0`): the controller's
 * `FUN_005979a0` (454470-454495) spectates, or in a respawn game fades the body out (alpha 0 at 0.1 a second,
 * `FUN_00552780`) and `FUN_00599b60` (455695) fades the new SEAL in at a spawn. No get-up follows a death; `Get up
 * forward` is the game's own action, not one it plays after `Land forward`. Online the server's fall death is the
 * game's: `Walker.dead` (set by the net client's `kill`) holds `Land forward` at its last key instead.
 */
export const DEATH_LANDING_GETUP_PLACEHOLDER = true;

/**
 * READING (named; research 86 s7.2, research 180 s1.8): the heavy landing's coin. `FUN_005af590` (decomp 466667-466669)
 * draws `FUN_00197740() x 4.656613e-10 <= 0.5` -- `Hit stomach` at or under a half, else `Hit` -- from newlib's `rand()`
 * (`FUN_00197740` D:L14524-14537), one stream per console: the original never shares the coin between machines. The
 * page predicts the landing and the match server runs it, two movers that must agree bit for bit (`./net/protocol`): the
 * coin is drawn from the command both ends hold, its `seq` (`landingHitDraw`), so they land one clip -- an adaptation
 * the original has no counterpart of. The rule (a fair coin, the half, the two clips) is the game's; the draw's source
 * is the reading. The coin is the living's alone: a corpse draws none (PF-21, research 217 s4) -- D:L466658-466660
 * forces class 3 when the body's alive bit (`+0xe1` bit 4, cleared by the death `FUN_00547af0`) is clear, and class 3
 * over the hard rate pushes `Land forward` (D:L495332), so a corpse's hard landing is always the death landing, on both
 * ends (the page's locked walk and the room's `Room.corpse`), with no draw to share (review 3 A2's problem gone).
 */
export const LANDING_HIT_DRAW_READING = true;

/**
 * The heavy landing's draw for command `seq`, in [0, 1): a fixed integer hash (Knuth's multiplicative, 2654435761),
 * the same on every machine (`LANDING_HIT_DRAW_READING`).
 */
export function landingHitDraw(seq: number): number {
  return (Math.imul(seq | 0, 2654435761 | 0) >>> 0) / 2 ** 32;
}

/**
 * What the mover is doing besides the ground state (the game's action stack, `actor+0x1c0`): the standing jump
 * (`Jump`), the running jump's take-off (`Jump launch`), the fall (`Jump fall`), the landings (`Jump land`, `Jump land
 * hard`) and a stance transition (`Stand -> Crouch`, `Crouch -> Prone`, `Stand -> Prone`, played backwards when
 * getting up). `serial` changes with every start, so the animator sees a restart.
 */
export type MoverActionName = 'jump' | 'launch' | 'fall' | 'land' | 'landHard' | 'standToCrouch' | 'crouchToProne' | 'standToProne'
  | 'hit' | 'hitStomach' | 'landDeath' | 'getUp' | 'swapStand' | 'swapCrouch' | 'swapProne'
  | 'fallForward' | 'fallBackwards' | 'landBackwards' | 'getUpBackwards' | 'proneCover'
  | 'cowerStand' | 'cowerStand2' | 'cowerCrouch' | 'cowerCrouch2'
  | LauncherClipName;
export interface MoverAction {
  name: MoverActionName;
  serial: number;
  /** Seconds since it started. */
  t: number;
  /** How long it holds the mover, or null (the fall holds until the landing; the launch its clip's run, or the landing). */
  seconds: number | null;
  /** A transition played backwards: getting up. */
  reversed: boolean;
}

/**
 * The ground state as the animator needs it (`./locomotion`): which state ran (`FUN_00586570` stand -- the crouch's run
 * too --, `FUN_00584c60` crouch, `FUN_005845c0` prone, or none: at rest), the stick values it ran on (ramped,
 * rescaled) and the direction class.
 */
export interface GroundMotion { state: 'idle' | Stance; forward: number; right: number; cls: MoveClass }

/**
 * PAR-19 (ruling PAR.R2; research 251 section 1): the effective-action contract -- ONE answer to "what full-body action
 * owns the body now, what overlay rides it, what stance is pending, why did the last one end", which every interruption
 * check consults (`Walker.effectiveAction`, `stanceGate`, `swapping`, `onActionEnd`) instead of a guess of its own. Its
 * exported types and calls are FROZEN with PAR-19's first commit for its consumers (PAR-20's explosives, PARITY-2's
 * PAR-21 and PAR-23): a later change is additive.
 *
 * The family of a body owner, as the original's stack entries group: `transition` the three stance clips
 * (`Stand -> Crouch` 0x11, `Crouch -> Prone` 0x13, `Stand -> Prone` 0x19: `FUN_005817d0` D:L442509, `FUN_00581540`
 * D:L442424-442428, `FUN_00581c10` D:L442641 push them), the only one-shots `FUN_00588080` (D:L445716-445734) lets past
 * the stance gate; `swap` the full-body rifle <-> pistol clips (0x35-0x37) and (PAR-84) the launcher's raise and still
 * lower (`Rifle -> Launcher`, `Pistol -> Launcher`: `FUN_005a7980`'s list, D:L462484-462491); `jump` the standing jump; `air` the running
 * jump's launch and the fall; `landing` the two landings and the heavy fall's hits; `reaction` the blast's falls and
 * landing, `Prone cover` and the death landing; `getUp` the two get-ups; `reload`, `throw`, `place` the kit's holds
 * (`HOLD_CLIPS`); `move` a traversal's own one-shot on top (the peek's lean clip, `TickDriver.topOneShot`); `victory`
 * the victory dance (PARITY-1 close; research 251 section 9): its own action type (`DAT_003df130`) pushed on the stack
 * by `FUN_0057dcc0` (D:L440588) through the push the jump's clips take (`FUN_00588bc0`, D:L440820, D:L440843), a
 * one-shot on the disc (`motion.rdr` `looped(0)`, research 303 section 2) and none of the families above.
 */
export type ActionFamily = 'transition' | 'swap' | 'jump' | 'air' | 'landing' | 'reaction' | 'getUp' | 'reload' | 'throw' | 'place' | 'move' | 'victory';

/**
 * The full-body one-shot on top of the actor's stack (`actor+0x1c0`, `FUN_00555170`): where the port keeps it (`action`
 * the walk's `MoverAction`, `hold` the kit's `MoverHold`, `move` a traversal's clip, `victory` the victory dance
 * (`Walker.victoryMotion`; PARITY-1 close, additive)), its name (the action's `MoverActionName`, the hold's `HoldClip`,
 * `'move'`, `'victory'`), its family and the start it belongs to (`MoverAction.serial`, or the hold's
 * `Walker.holdStarts` count, or the dances started; 0 for `move`).
 */
export interface BodyOwner { source: 'action' | 'hold' | 'move' | 'victory'; name: MoverActionName | HoldClip | 'move' | 'victory'; family: ActionFamily; serial: number }

/** The upper-body clip on the second channel (`actor+0x1e4`, `FUN_0028d860(anim+0x60, ...)`): the moving swap. */
export interface OverlayOwner { clip: string; family: 'swap'; serial: number }

/**
 * Why a body owner or an overlay came off (`ActionEnd`). The mover's own: `complete` its clock ran out; `cut` the stick
 * or the turn cut it past its `NoInterrupt` (`FUN_00587c20` with `FUN_00550ef0`'s stick test), or the peek took it
 * (`yieldAction`); `replaced` another full-body action took the stack (a jump's take-off over a hold, a swap over a
 * stance transition, the walk's own `setAirborne`); `knock` the blast's knock popped it (`FUN_0057e770`, `knock`);
 * `completed` a pending swap forced to its end before a reaction (`completeSwap`, `FUN_005a5da0`). The others are the
 * same channel's for the consumers' clocks that outlive the mover's (a reload, a throw's pose; PAR-19's later units):
 * `flinch`, `death`, `rejected` (the room refused it: its journal undone), `cancelled` (an accepted cancel: what it
 * committed at its start stays). PARITY-1 close (additive): `stopped` the victory dance's own end -- its owner took it
 * off (`Walker.stopVictoryMotion`: the room's `stopVictory`, the page's `WalkMode.syncVictoryMotion(null)`); its other
 * ends are the reasons above (`complete`, `cut`, `death`, `knock`, `replaced`).
 */
export type ActionEndReason = 'complete' | 'cut' | 'replaced' | 'knock' | 'completed' | 'flinch' | 'death' | 'rejected' | 'cancelled' | 'stopped';

/** One end (`Walker.onActionEnd`): the body owner or the overlay that came off, and why. */
export interface ActionEnd { body: BodyOwner | null; overlay: OverlayOwner | null; reason: ActionEndReason }

/**
 * The answer, at once (`Walker.effectiveAction`): the body's owner (null while a looped state owns it -- the idles, the
 * locomotion, the turn steps: `FUN_005551a0(top+0x28, 0x40)`), the overlay riding it, the stance asked for and not yet
 * taken (`actor+0x374`; null when it is the stance), and the last end.
 */
export interface EffectiveAction { body: BodyOwner | null; overlay: OverlayOwner | null; pendingStance: Stance | null; lastEnd: ActionEnd | null }

/**
 * Research 303: the victory dance on the mover (`Walker.victoryMotion`): its clip, its `motion.rdr` playback, its root's
 * X/Z keys, its clock (`elapsed` of `seconds`, `oneShotSeconds`) and its `NoFire`.
 */
export interface VictoryMotion {
  clip: string; playback: number; frames: number; keys: Float32Array; elapsed: number; seconds: number; noFire: number | null;
}

/**
 * The stance gate's answer for a stance asked of the body now (`Walker.stanceGate`): CanChangeStance `r0004:0x00558080`
 * (D4:L457618-457770; r0001 `FUN_00552ec0`, D:L418914-419016):
 * - `same`: the stance already (the function returns 0 and nothing is left to do);
 * - `owned`: a full-body one-shot owns the body (the outer gate, D:L418927-418930: neither a looped top nor a stance
 *   transition), or the transition on top refuses this target (0x11 refuses prone, D:L418932; 0x19 crouch,
 *   D:L418953; 0x13 stand, D:L418995) -- the request is KEPT and asked again each frame (`FUN_00552d60`). [r0004's
 *   outer refusal also clears the obstacle slot (D4:L457636) and answers 1 for the prone peek under its two actions:
 *   with the controller's vtable +0x34 answering 0, in water over 2 deep (`0x0058a240` answering 0, D4:L484689-484693),
 *   it writes the request crouch (D4:L457646-457657); with +0x34 answering non-zero and the request not prone, it only
 *   leaves the peek (D4:L457659-457662). Research 391 sections 2.2 and 10.1; not ported.]
 * - `kept`: an obstacle refuses a CROUCH while the raise envelope's weight is not exactly 0 (D4:L457707-457714) -- 0
 *   returned, `actor+0x374` and the obstacle slot untouched, so the wall push runs and the request is asked again
 *   (`STANCE_REFUSED_REQUEST_READING`; r0001 kept every obstacle's refusal, D:L418935-418940, D:L418958-418966);
 * - `reset`: the request is written back to the stance (`actor+0x374 = actor+0x174`) and forgotten -- no headroom
 *   (prone -> crouch, D:L418987-418991; to stand, D:L419007-419011), and in r0004 an obstacle's refusal of a PRONE
 *   (D4:L457673-457677) or of a CROUCH with the rifle fully down (D4:L457709-457713);
 * - `open`: taken.
 */
export type StanceGate = 'same' | 'owned' | 'kept' | 'reset' | 'open';

/**
 * OT.R67 (`./stanceButton` `PRONE_POP_ADAPTATION`; no original): what a prone-pop did -- stood out of the dive
 * (`Traversal.cancelDive`), out of the forward drop under way, or from settled prone (`Walker.popStand`); `'refused'`,
 * nothing changed (dead, in the air, no headroom, the dive under an action or a hold); null, no pop here (the press is
 * then the ordinary one).
 */
export type PopOutcome = 'dive' | 'drop' | 'prone' | 'refused' | null;

/**
 * READING (named; research 251 section 2): where in the port's tick the pending stance is asked again. The original
 * asks it once a frame (`FUN_00551ec0` D:L418606-418611 calls `FUN_00552d60` unless the top's state is 8), and the
 * stack's own update (`FUN_00550ef0`) is reached through the actor's vtable, so which of the two runs first in a frame
 * is not read. The port asks it after the tick's clocks (`'afterClocks'`): a one-shot that runs out on a tick lets
 * the stance through on that tick. A capture settles it: the frame the stance clip starts after a crouched reload's
 * last key (research 230 section 7, "Still reload -> stance/jump").
 */
export const PENDING_STANCE_RETRY_READING = 'afterClocks' as const;

/** The transition on top refuses the one target it does not share (`FUN_00552ec0` D:L418932, D:L418953, D:L418995). */
const TRANSITION_REFUSES: Readonly<Record<'standToCrouch' | 'crouchToProne' | 'standToProne', Stance>> = Object.freeze({
  standToCrouch: 'prone',    // 0x11
  crouchToProne: 'stand',    // 0x13
  standToProne: 'crouch',    // 0x19
});

/** The two stances of each transition clip, in its forward direction (`Walker.applyStance`: reversed from the second). */
const TRANSITION_STANCES: Readonly<Record<'standToCrouch' | 'crouchToProne' | 'standToProne', readonly [Stance, Stance]>> = Object.freeze({
  standToCrouch: ['stand', 'crouch'],
  crouchToProne: ['crouch', 'prone'],
  standToProne: ['stand', 'prone'],
});

/**
 * SEP-POP (OT.R93) READING (named; research 80 section 6f): the tick the stick's cut of a stance transition is first
 * taken. The original pushes the clip in the pre-tick, before the driver (`FUN_00552d60` from `FUN_00551ec0`, table slot
 * +0x14, before `FUN_00550ef0`'s +0x18; LATER 546), and the driver asks the cut before its advance (D:L418180): a
 * reversed clip, its phase starting at its end ((n - 1) / n, under 1 - 0), is cut on its push's frame -- EPH FINDINGS
 * Q3 (proven): the reversed 0x13 never on top -- and a forward one with `NoInterrupt` 0, its phase 0 there, on the next
 * frame. The port advances the clock before it asks (`step60`: `runClocks`, then `interrupted`), so it reads a
 * transition's phase `RELOAD_PUSH_LAG` (a game frame) behind the clock, never below 0 (`'a frame behind'`, the holds'
 * model): a press's reversed clip goes on its press's tick, a forward one with `NoInterrupt` 0 on the third 60 Hz tick
 * (on top a game frame, as the original's next frame). Not read: whether the press (`FUN_00594cf0`) reaches the pre-tick
 * of its own frame or the next's, and a request taken late (`retryStance` after the clocks, PENDING_STANCE_RETRY_READING)
 * is cut a tick later than a press. The peek reads the same lagged phase (SEP-POP review N3): `actionInterruptible`,
 * which `./traversal` `peekHeld` asks for `FUN_005b4340(seal, 1)`'s site (D:L469337-469346), goes through
 * `pastNoInterrupt`, so in SEPARATE a transition gives way to the peek a frame after its push too -- when that site runs
 * in the original's frame against the push and the driver is not read. Settled by a capture of the quick drop (EPH case
 * C: the frame the forward 0x13 leaves the top) and of a peek pressed through a stance clip.
 */
export const STANCE_CUT_TICK_READING = 'a frame behind' as const;

/**
 * SEP-POP review N2 (a) READING (named; research 80 section 6f; shared with COMBINED, behaviour unchanged): the crouch
 * walk's axis after `FUN_00584c60`'s normalisation, `stick x 14 / (|stick| x 14.8)` = 0.946 (D:L444158-444164), so 14.19
 * u/s aside. EPH round 4 (pop-stick-half, runs 20261031T170731Z-170838Z, capture, unscored) at pad 0.40: the lateral
 * climbs 0.167 a frame to 0.911 and holds -- 13.68 u/s. Why the original settles at 0.911 is not read (the slope/water
 * scale `FUN_005b56c0`, the pad's rescale, or the ramp's own limit). Settled by tracing `+0x244` through that frame.
 */
export const CROUCH_WALK_AXIS_READING = 'stick x 14 / (abs(stick) x 14.8): 0.946' as const;

/**
 * SEP-POP review N2 (b) READING (named; research 80 section 6f; research 217 s2.9; LATER 678): the crouch's return from
 * its run. `FUN_00584c60` sets `+0x21c` bit 2 in its run branch (the stick past 12.4 / 14.8, D:L444145-444172: the port's
 * crouch run, `posture` stand) and clears it in its walk branch (D:L444150). At rest its idle branch (D:L444195 on) takes
 * a turn axis (`+0x23c`, D:L444116) past `FUN_0052eb60`'s 0.025 to the crouch's turn, the bit cleared (D:L444196-444198);
 * else it pushes the crouch idle 0x12 (D:L444282) and, with the bit set, `Stand -> Crouch` 0x11 on top of it
 * (D:L444316-444317), the bit cleared (D:L444325). EPH Q3 and round 4 (capture): a full stick let go after the pop plays
 * 0x11 (0.58-0.60 s, the root 10.04 to 5.50) then 0x12; half a stick let go, 0x12 at once. `'stand-to-crouch'` (built,
 * LATER 678): a crouch run let go, not turning, plays `standToCrouch` forward, the crouch idle under it -- in SEPARATE
 * only (`stanceSeparate`, OT.R93). The function reads no stance-button mode (the original has one), but OT.R93 keeps
 * COMBINED and the bots as main has them (`stanceCutSeparate.test.ts` pins the bots' trace), the owner's question
 * (H405; MOVE-1 and MOVE-4's, H392, he answered 2026-11-14: the original's everywhere). `'idle'`: the crouch idle at once (the port before LATER 678;
 * COMBINED's and the bots' still). Not ported still: the posture word reads 1 (crouch) through the run where the port's
 * `posture` is `stand` (`locomote`; the hull, the headroom and the hit volumes follow it) -- owed with the run's posture
 * write. [reading, pending review]
 */
export const CROUCH_RUN_RETURN_READING = 'stand-to-crouch' as 'stand-to-crouch' | 'idle';


/**
 * LATER 678 READING (named; research 217 s2.9): the release's push off a wall. During the 0x11 the release plays, the
 * head line takes the muzzle reach (`HEAD_LINE_MUZZLE_READING` 'prone-or-transition', `FUN_0054aa30` D:L415480) and the
 * deep-hit rule puts the body out by the depth less 1 (`FUN_005483d0` D:L413602-413614). `'first-tick'` (built): from
 * the clip's first tick, at the crouched firepoint's fixed reach (`SEGMENT_FIREPOINT_READING`: 1.1 x 11.438 = 12.58).
 * ac's r0004 capture (house-crouch, trials 2 and 3): the body held at 5.85 for 4 frames of 0x11, out to 10.85 in one
 * frame, then 12.88 -- the firepoint node moving through the clip, which the port does not pose. Neither the 4-frame
 * delay nor the 12.88 is read. Settled by the firepoint node (`actor+0x14b0`) read through 0x11 (RDRAM).
 * [reading, pending review] H110 (`WALL_HEAD_LINE_OWNER`): under 'dropped' no push -- the release plays 0x11 and the body
 * stays where the crouch run left it, but for the clip's root; under 'stand-off-only' and 'cast' (shipped) the push as
 * built, tick for tick (`test/headLineOwner.test.ts`).
 */
export const CROUCH_RUN_RELEASE_PUSH_READING = 'first-tick' as const;

/** `FUN_0052eb60`'s tolerance at 0x3f3420 (0.025) on the turn axis (`+0x23c`): past it the crouch at rest turns (D:L444196). */
const CROUCH_IDLE_TURN = 0.025;

/**
 * SEP-POP READING (named; research 80 section 6f): `FUN_00587c20` never cuts `Stand -> Crouch` (0x11) while the actor
 * holds a partner at `+0xeac` (D:L445533; written where the actor takes another body, D:L437926, D:L438447; cleared by
 * the 0x11 cut itself, `FUN_00550ef0` D:L418196-418200). The port's walker holds no such link, so an escorting SEAL's
 * Stand -> Crouch is cut as any other's (`'not ported'`). Settled by reading what `+0xeac` links (the hostage's escort,
 * by its writers) and carrying it on the walker.
 */
export const STANCE_CUT_ESCORT_READING = 'not ported' as const;

/**
 * The family of each walk action (`ActionFamily`). Every clip they play is a one-shot on the disc (`motion.rdr`
 * `looped` 0: the fixture test holds it), so each owns the body.
 */
export const ACTION_FAMILY: Readonly<Record<MoverActionName, ActionFamily>> = Object.freeze({
  jump: 'jump', launch: 'air', fall: 'air', land: 'landing', landHard: 'landing',
  standToCrouch: 'transition', crouchToProne: 'transition', standToProne: 'transition',
  hit: 'landing', hitStomach: 'landing', landDeath: 'reaction', getUp: 'getUp',
  swapStand: 'swap', swapCrouch: 'swap', swapProne: 'swap',
  fallForward: 'reaction', fallBackwards: 'reaction', landBackwards: 'reaction', getUpBackwards: 'getUp', proneCover: 'reaction',
  // LATER 1188: the cower is a reaction (`Prone cover`'s family; the same NoInterrupt / NoPitchtwist on the disc).
  cowerStand: 'reaction', cowerStand2: 'reaction', cowerCrouch: 'reaction', cowerCrouch2: 'reaction',
  // PAR-84: the launcher's raise and still lower are in `FUN_005a7980`'s list with the firearm swaps (D:L462484-462491).
  rifleToLauncher: 'swap', pistolToLauncher: 'swap',
  // NU-5: the pick-up's `Swap rifle` (research 211's swap family of clips; not in `FUN_005a7980`'s list: no `swapping`).
  swapRifleExchange: 'swap', swapRifleClaim: 'swap',
});

/** The family of a kit hold (`HOLD_CLIPS`): a reload, the claymore's or C4's placing, or a throw. */
export function holdFamily(clip: HoldClip): ActionFamily {
  if (/reload$/.test(clip)) return 'reload';
  if (clip === 'seal_place_claymore' || /put_onwall$/.test(clip)) return 'place';
  return 'throw';
}

/**
 * PAR-29 (research 251 §11, §7) [a reading: the port's choice]: a hold asked over a running placing that is not the same
 * placing -- the other placing or a throw -- replaces it (`holdOverHold`). The original pushes it over the placing
 * (`FUN_00588bc0` pops no kit type, D:L446105-446291; `FUN_0028dc90` D:L135150-135214), which resumes when it pops; the
 * port's mover holds one hold. Whether a page reaches it (the hand changed during the placing, the place clips' `NoFire`
 * under `FUN_005a7de0`'s phase test, D:L462700-462706) is not read.
 */
export const HOLD_OVER_PLACE_READING = 'replaced' as const;

/**
 * PAR-29 (research 251 §11, §7) [a reading: the port's choice]: a hold asked over a running throw is refused whatever hand
 * threw it. The rifle hand's throws and tosses, the pistol's two tosses and the rifle's peek tosses are in
 * `FUN_005a7de0`'s and `FUN_005a7d10`'s lists (D:L462620-462634, D:L462579-462582): refused, read. The pistol hand's
 * peek tosses, by build: r0001's two lists hold neither; r0004's `IsThrowing(actor, 0)` (0x005ad9f0, D4:L503634-503657)
 * holds both (the atlas labels; reading, pending review; B2-19 = LATER 1484). Its standing throw plays the rifle's
 * `Throw grenade` since LATER 1442, so is in both lists, as its crouched and prone throws (research 85 §8.1 item 3;
 * LATER 509's review F1). The port's hold codes do not carry the hand.
 */
export const HOLD_OVER_THROW_HAND_READING = 'refused' as const;

/**
 * PAR-29 (research 251 §11): what a kit hold `asked` does over the running hold `running` -- the one rule the page's
 * `WalkMode.hold` and the room's `MoverSim.apply` share through `Walker.hold`. The original never restarts a running
 * hold's clip:
 *
 * - over a still reload (the after-shot's too), every kit one-shot is refused: `FUN_005a7de0`'s `FUN_005a7ab0`
 *   (D:L462636) for a throw or a placing, the reload's press (D:L453461) and its push (`FUN_005c2a90` D:L477398);
 * - over a throw, every kit one-shot is refused: `FUN_005a7de0`'s top list (D:L462620-462634), `FUN_005c2a90`'s
 *   `FUN_005a7d10` (D:L477397) for a reload (`HOLD_OVER_THROW_HAND_READING` for the pistol hand's);
 * - over a placing, the same placing again is refused -- `FUN_0057d540` pushes nothing when the action is current
 *   (D:L440344-440350; `FUN_00577e40` D:L437398-437412 counts the pistol's kin as the same) -- and anything else replaces
 *   it: a still reload by the original's own clear (`FUN_005a82e0` -> `FUN_0058a4d0`, D:L462925-462926), the other
 *   placing or a throw by `HOLD_OVER_PLACE_READING`.
 */
export function holdOverHold(running: HoldClip, asked: HoldClip): 'refused' | 'replaced' {
  const f = holdFamily(running);
  if (f === 'reload') return 'refused';
  if (f === 'throw') return HOLD_OVER_THROW_HAND_READING;
  const claymore = (c: HoldClip): boolean => c === 'seal_place_claymore';
  if (holdFamily(asked) === 'place' && claymore(asked) === claymore(running)) return 'refused';
  return holdFamily(asked) === 'reload' ? 'replaced' : HOLD_OVER_PLACE_READING;
}

/** PAR-37: a mover's state as `Walker.saveState` kept it (opaque: only `Walker.restoreState` reads it). */
export type WalkerState = { readonly __walkerState: unique symbol };

/**
 * PAR-37: the `Walker` fields a kept state leaves alone -- the grid (the constructor's), the wall caches and the revision
 * they were read at, the end listeners, the moves (`driver`, the page's own), the clips' root keys (shared, read only)
 * and the frame's part-tick (`accumulator`: real time, not the simulation's); and the page's pending correction
 * (`correctionAhead_`: the net client's, page-level, never a kept command's -- a replay runs under the one pending now)
 * and the part of its rise the walk took itself (`riseTaken_`, handed to the client once; a replay's own is kept out);
 * and the newest ack's decision on the floor contact (`floorContactAckJudged_`, mail 10559 (4): laid on a kept state
 * saved before that ack was heard, `layAckJudgement`); and the drawn offset (`drawOffset`: what is seen now, not a
 * command's state -- a knock's re-run laid an older one back and the drawing jumped).
 */
const KEPT_SHARED: ReadonlySet<string> = new Set(['grid', 'wallsByCell', 'near', 'nearByCell', 'seenRevision', 'endListeners', 'driver', 'actionRoots', 'accumulator', 'correctionAhead_', 'riseTaken_', 'floorContactAckJudged_', 'drawOffset', 'drawOffsetPrev']);
/** PAR-37: the fields kept by reference: a new object each time they change, never mutated (`land`, `emitEnd`). */
const KEPT_BY_REFERENCE: ReadonlySet<string> = new Set(['landing_', 'lastEnd_']);

/**
 * PAR-37: a kept field's copy -- the dance's root keys by reference (`setVictoryMotion` lays them and nothing writes them
 * after), the rest deep (`cloneKept`).
 */
function keptCopy(k: string, v: unknown): unknown {
  return k === 'dance_' && v ? { ...(v as VictoryMotion) } : cloneKept(v);
}

/** PAR-37: a deep copy of a kept value -- its prototype kept (`GameFrameAccumulator`), its typed arrays copied. */
function cloneKept<T>(v: T): T {
  if (v === null || typeof v !== 'object') return v;
  if (ArrayBuffer.isView(v)) return (v as unknown as Float32Array).slice() as unknown as T;
  if (Array.isArray(v)) return v.map(cloneKept) as unknown as T;
  if (v instanceof Map) return new Map([...v].map(([k, x]) => [k, cloneKept(x)])) as unknown as T;
  if (v instanceof Set) return new Set([...v].map(cloneKept)) as unknown as T;
  const o = Object.create(Object.getPrototypeOf(v) as object) as Record<string, unknown>;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = cloneKept(x);
  return o as T;
}

/** A polygon's unit normal turned up, computed now (`upNormal` without its cache). */
function freshUpNormal(poly: WorldPoly): [number, number, number] | null {
  const n = polygonNormal(poly.points);
  return n === null ? null : n[1] < 0 ? [-n[0], -n[1], -n[2]] : n;
}

/** A wall polygon with what the step needs of it computed once. */
interface Wall {
  poly: WorldPoly;
  minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number;
  /** The unit normal's horizontal part, normalised: the direction a push leaves the wall along. */
  nx: number; nz: number;
  /** The unit normal, turned up (the plane the tilted prone line meets, `rayToWallTilted`). */
  n3: readonly [number, number, number];
  // Exact cuts at the last two probe heights, bounded per cached static wall. Static geometry revisions rebuild
  // the Wall; moving owners get a fresh Wall on every query. No rounded height or collision rule is introduced.
  band0?: { y: number; points: number[] };
  band1?: { y: number; points: number[] };
  /** A moving owner's polygon (`wallOf`'s `fresh`, a door leaf): held two-sided by the one-sided tests (`frontOf`). */
  moving?: boolean;
}

// Keyed by the existing revision-owned static cell arrays. Discarding a cell array also releases its index;
// this is neither simulation state nor a cache of moving hulls.
const wallBoundsIndexes = new WeakMap<Wall[], OrderedBoundsIndex<Wall>>();
interface NearWalls { cell: number; walls: Wall[]; moving: CollisionObject[] }
// Bounded acceleration storage, not a change to the collision ring or any game distance.
const WALL_NEAR_CACHE_SIZE = 8;

/**
 * PB-3b (web research 281 s4.1): a wall one of the slide's probe lines met on the last move -- the port's stand-in for
 * the move solver's own hit, which `FUN_005483d0` keeps as the climb contact (D:L413823-413866: of the hits of the
 * centre's and the head line's segments, `FUN_0054aa30` D:L415433 and D:L415537, the first, or a nearer and higher one;
 * `FUN_005b0d30` D:L467394-467419 copies its 32-byte hit slot to `actor+0x1090`). `line` 0 is the low probe (the feet +
 * `step_height`), 1 the head line (`wallProbeHeights`); (x, y, z) the nearest point of the wall's cut at that line, which
 * the slide pushed the body off.
 */
export interface WallHit {
  poly: WorldPoly;
  /**
   * The line that met the wall: 0 the low line (the centre segment), 1 the head line; 2 a side line (SEGMENT-BODY: the
   * segment records after the first two, which the move's stored contact never takes, D:L413823-413848).
   */
  line: 0 | 1 | 2;
  x: number; y: number; z: number;
}

/**
 * SEGMENT-BODY: the move's stored contact `actor+0x1090..+0x10ac` (`FUN_005b0d30` D:L467392-467419 copies a 32-byte hit
 * slot there): the hit point, the hit polygon (`+0xc`) and its own normal (`+0x10..+0x18`; x and z here).
 */
export interface StoredContact {
  x: number; y: number; z: number;
  nx: number; nz: number;
  poly: WorldPoly;
}

/** A segment's hit as the stored contact holds it (`FUN_005b0d30`'s copy). */
function contactOfHit(h: SegmentHitOf): StoredContact {
  return { x: h.point[0], y: h.point[1], z: h.point[2], nx: h.normal[0], nz: h.normal[2], poly: h.poly };
}

/**
 * R0004-MOVER row 7: the AI glide's record hit (`Walker.glideAi`), of `hits` nearest first, by `SEGMENT_HIT_PICK_READING`
 * -- `'nearest-passing'` (r0004 `FUN_0054cf30` D4:L453605-453651): the nearest hit `passes` keeps, an equally near kept one
 * replacing it, null when none passes; `'nearest-then-drop'` (r0001's pick, `FUN_002d4cc0` D:L175948-175952 and the drop
 * D:L413426-413457, under r0004's fall bypass as `passes` carries it -- r0001's drop tests the slope with no fall check,
 * D:L413430-413432): the nearest (an equally near one the later), null when it fails. The same rule as the player's
 * records (`segmentHit`).
 */
/**
 * LATER 1712 (reading, pending review -- atlas-parity's read `w-later1712-firstcrossing/reading.md` sha256 bd37009a...): of
 * a type-2 record's crossings (`hits`, nearest first), what the collector records -- a collider whose node keeps `+0x80`
 * bit 0 (every node but r0004's five on MP1, `CollisionOwner.stopAtFirstHit`) gives only its FIRST crossing in its own
 * polygon order (r0004 `FUN_002eff40`: the bit read at D4:L195767, the loop run while nothing is recorded D4:L195786,
 * stopped after the first record D4:L195863; the single query `FUN_002ef7a0` the same, D4:L195332, D4:L195381), a
 * cleared one every crossing; the nearest-first order kept. The look-ahead's query (`Walker.lookAheadHit`) and the AI's
 * centre line (`Walker.glideAi`, Codex C86 (1)) take it; the player's records do not yet (LATER 1712's remainder).
 */
function collectorRecords(hits: readonly SegmentHitOf[]): readonly SegmentHitOf[] {
  const first = new Map<object, number>();
  for (const h of hits) if (h.owner.stopAtFirstHit !== false && h.index !== undefined) first.set(h.owner, Math.min(first.get(h.owner) ?? Infinity, h.index));
  return first.size === 0 ? hits : hits.filter((h) => h.owner.stopAtFirstHit === false || h.index === undefined || h.index === first.get(h.owner));
}

/**
 * R0004-MOVER row 7 (Codex C86 (2)): the body's actions under which `FUN_0054cf30` puts the displacement out by each kept
 * record's depth instead of projecting it (the flag at D4:L453705-453714): Jump launch and Jump fall (`FUN_0058d580`, ids
 * 8 and 9, D4:L486308-486321; the port's `launch`, `fall`), Jump land and Jump land hard (`FUN_0058d540`, ids 10 and 11,
 * D4:L486290-486303; `land`, `landHard`) and the knock's two falls (`FUN_0058d660`, D4:L486362-486373).
 */
const AI_PUT_OUT_ACTIONS: ReadonlySet<string> = new Set(['launch', 'fall', 'land', 'landHard', 'fallForward', 'fallBackwards']);

function aiRecordHit(hits: readonly SegmentHitOf[], passes: (h: SegmentHitOf) => boolean): SegmentHitOf | null {
  if (SEGMENT_HIT_PICK_READING === 'nearest-then-drop') {
    let hit = hits[0];
    for (let i = 1; hit && i < hits.length && hits[i]!.t === hit.t; i++) hit = hits[i];
    return hit && passes(hit) ? hit : null;
  }
  let hit: SegmentHitOf | null = null;
  for (const h of hits) {
    if (hit && h.t !== hit.t) break;
    if (passes(h)) hit = h;
  }
  return hit;
}

/** DOORS: `fresh` for a moving owner's polygon (`CollisionOwner.sweep`), whose normal turns with it: not the cached one. */
function wallOf(poly: WorldPoly, fresh = false): Wall | null {
  const n = fresh ? freshUpNormal(poly) : upNormal(poly);
  if (n === null) return null;
  const h = Math.hypot(n[0], n[2]);
  if (h < 1e-9) return null;
  const p = poly.points;
  const wall: Wall = { poly, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity, nx: n[0] / h, nz: n[2] / h, n3: n };
  if (fresh) wall.moving = true;
  for (let i = 0; i < p.length; i += 3) {
    wall.minX = Math.min(wall.minX, p[i]!); wall.maxX = Math.max(wall.maxX, p[i]!);
    wall.minY = Math.min(wall.minY, p[i + 1]!); wall.maxY = Math.max(wall.maxY, p[i + 1]!);
    wall.minZ = Math.min(wall.minZ, p[i + 2]!); wall.maxZ = Math.max(wall.maxZ, p[i + 2]!);
  }
  return wall;
}

/**
 * The part of a polygon between two heights, as its footprint: Sutherland-Hodgman against y >= lo and y <= hi,
 * then the x and z of what is left, flattened. A vertical wall's footprint is a segment; a leaning one's has area.
 */
function bandFootprint(points: Float32Array, lo: number, hi: number): number[] {
  let poly: number[][] = [];
  for (let i = 0; i < points.length; i += 3) poly.push([points[i]!, points[i + 1]!, points[i + 2]!]);
  const clip = (inside: (y: number) => boolean, at: number): void => {
    const out: number[][] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
      const ina = inside(a[1]!), inb = inside(b[1]!);
      if (ina) out.push(a);
      if (ina !== inb) {
        const t = (at - a[1]!) / (b[1]! - a[1]!);
        out.push([a[0]! + t * (b[0]! - a[0]!), at, a[2]! + t * (b[2]! - a[2]!)]);
      }
    }
    poly = out;
  };
  clip((y) => y >= lo, lo);
  if (poly.length) clip((y) => y <= hi, hi);
  const xz: number[] = [];
  for (const p of poly) xz.push(p[0]!, p[2]!);
  return xz;
}

function wallFootprint(wall: Wall, y: number): number[] {
  if (wall.band0?.y === y) return wall.band0.points;
  if (wall.band1?.y === y) {
    const hit = wall.band1;
    wall.band1 = wall.band0; wall.band0 = hit;
    return hit.points;
  }
  const points = bandFootprint(wall.poly.points, y, y);
  wall.band1 = wall.band0; wall.band0 = { y, points };
  return points;
}

/**
 * On the plane, within the segment query's own epsilon (research 281 §4.3, `FUN_002d2890` micro 311: behind only
 * below -1e-5). The edge test (micro 336-361) counts a point on an edge as inside, so a path through a vertex is a hit.
 */
const FACE_EPS = 1e-5;

/**
 * The first time the centre segment (ax, az) -> (bx, bz) meets an edge of `xz` (x, z pairs), including either end of
 * the edge. `minT` is the earliest fraction that counts (negative includes a start already on the edge). A parallel
 * overlap is not a hit: the radial push still owns a centre that is already on the face and moving along it.
 */
function segmentEdgeHit(
  xz: number[], ax: number, az: number, bx: number, bz: number, minT: number,
): { t: number; x: number; z: number } | null {
  const rx = bx - ax, rz = bz - az;
  const n = xz.length / 2;
  let best: { t: number; x: number; z: number } | null = null;
  for (let i = 0; i < n; i++) {
    const cx = xz[i * 2]!, cz = xz[i * 2 + 1]!;
    const dx = xz[((i + 1) % n) * 2]!, dz = xz[((i + 1) % n) * 2 + 1]!;
    const sx = dx - cx, sz = dz - cz;
    const den = rx * sz - rz * sx;
    if (Math.abs(den) < 1e-12) continue;
    const qpx = cx - ax, qpz = cz - az;
    const t = (qpx * sz - qpz * sx) / den;
    const u = (qpx * rz - qpz * rx) / den;
    if (t < minT || t > 1 + FACE_EPS || u < -FACE_EPS || u > 1 + FACE_EPS) continue;
    const tt = t < 0 ? 0 : t > 1 ? 1 : t;
    if (best === null || tt < best.t) best = { t: tt, x: ax + rx * tt, z: az + rz * tt };
  }
  return best;
}

/** The probe line meets the face strictly inside its height. A top that only touches the line is the kerb the walk climbs
 * (walk.test.ts: a face of exactly step_height 6.5 is stepped onto; a face of 7 stops). `FUN_0054aa30` casts at the
 * feet + step_height; a face that does not rise past that line is not a wall for this probe. */
function probeMeets(w: Wall, y: number): boolean {
  return w.minY < y && w.maxY > y;
}

/**
 * How far along the unit (dx, dz) from (x, z), within `len`, the ray first meets a footprint's edges (x, z pairs), or
 * null: the prone fan's line ahead (PF-16, `PRONE_FAN_READING`).
 */
function rayToFootprint(xz: number[], x: number, z: number, dx: number, dz: number, len: number): number | null {
  const n = xz.length / 2;
  let best: number | null = null;
  for (let i = 0; i < n; i++) {
    const ax = xz[i * 2]!, az = xz[i * 2 + 1]!, bx = xz[((i + 1) % n) * 2]!, bz = xz[((i + 1) % n) * 2 + 1]!;
    const ex = bx - ax, ez = bz - az;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((ax - x) * ez - (az - z) * ex) / den;
    const u = ((ax - x) * dz - (az - z) * dx) / den;
    if (t < 0 || t > len || u < 0 || u > 1) continue;
    if (best === null || t < best) best = t;
  }
  return best;
}

/**
 * MV-PARITY (b2), a numerical tolerance, not a game value: a direction from the face's nearest point within this
 * (1 - cos) of the face's normal is a contact on the face, not at its end (`WALL_END_CONTACT_READING`).
 */
const WALL_END_ALIGN = 1e-3;

/**
 * HOTFIX BRIDGE-WEDGE, a numerical tolerance, not a game value: a disc within this of a face is clear of it (the slide
 * stands a body off at the radius to float precision; `WEDGE_PUSH_OUT_ADAPTATION`).
 */
const WEDGE_CLEAR = 1e-3;

/**
 * B194 merge seam (MV-PARITY b2 x PRONE-TILT-2): the tilted prone line's push (`Walker.tiltedAhead`) is a face hit along
 * the wall's normal, as the level line's is, so its normal joins the slide's `faces` for the face ends' pass
 * (`WALL_END_CONTACT_READING`): the unit direction from (x, z) to `moved`, or nothing for no push.
 */
function faceOfPush(x: number, z: number, moved: readonly [number, number]): number[] {
  const px = moved[0] - x, pz = moved[1] - z, d = Math.hypot(px, pz);
  return d > 1e-9 ? [px / d, pz / d] : [];
}

/**
 * PRONE-TILT-2 (3): where the prone low line, tilted (`PRONE_PROBE_TILT_READING`), first meets a wall polygon -- the line
 * from (x, y, z) along the unit (dx, dz) rising `k` a unit, within `len` along the travel: its crossing of the wall's
 * plane, inside the polygon and strictly within its height (as `probeMeets`). The horizontal distance and the point, or
 * null. With `k` 0 it is `rayToFootprint` on the cut at y (the callers keep that path for a level line).
 */
function rayToWallTilted(w: Wall, x: number, y: number, z: number, dx: number, dz: number, k: number, len: number): { t: number; x: number; y: number; z: number } | null {
  const [nx, ny, nz] = w.n3, p = w.poly.points;
  const den = nx * dx + ny * k + nz * dz;
  if (Math.abs(den) < 1e-12) return null;
  const t = (nx * (p[0]! - x) + ny * (p[1]! - y) + nz * (p[2]! - z)) / den;
  if (!(t >= 0 && t <= len)) return null;
  const hx = x + dx * t, hy = y + k * t, hz = z + dz * t;
  if (!(w.minY < hy && w.maxY > hy)) return null;
  // Inside the polygon: the crossing test on the plane's two axes that keep the most of it.
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  const [i, j] = ax >= ay && ax >= az ? [1, 2] : ay >= az ? [0, 2] : [0, 1];
  const u = [hx, hy, hz][i]!, v = [hx, hy, hz][j]!;
  let inside = false;
  for (let a = 0, n = p.length / 3, b = n - 1; a < n; b = a++) {
    const ua = p[a * 3 + i]!, va = p[a * 3 + j]!, ub = p[b * 3 + i]!, vb = p[b * 3 + j]!;
    if ((va > v) !== (vb > v) && u < ((ub - ua) * (v - va)) / (vb - va) + ua) inside = !inside;
  }
  return inside ? { t, x: hx, y: hy, z: hz } : null;
}

/**
 * HOTFIX BRIDGE-WEDGE: whether the point (x, y, z) -- a probe line's start -- lies in front of the wall polygon's plane by
 * its own normal (its winding's, `polygonNormal`) or on it: the side a hull segment must start on to hit it (research 281
 * s4.3, `FUN_002d2890` micro 288-333). In three axes, so a leaning face is judged at the line's height. A polygon with no
 * normal, and a moving owner's (a door leaf: the port's own sweep of it, DOORS, whose faces the hotfix does not judge),
 * count as met from in front: two-sided, as before.
 */
function frontOf(w: Wall, x: number, y: number, z: number): boolean {
  if (w.moving) return true;
  const own = polygonNormal(w.poly.points);
  if (own === null) return true;
  const p = w.poly.points;
  return (x - p[0]!) * own[0] + (y - p[1]!) * own[1] + (z - p[2]!) * own[2] >= -FACE_EPS;
}

/** The nearest point of a convex footprint (x, z pairs) to (x, z), and whether (x, z) is inside it. */
function nearest(xz: number[], x: number, z: number): { x: number; z: number; d: number; inside: boolean } {
  const n = xz.length / 2;
  let best = { x: xz[0]!, z: xz[1]!, d: Math.hypot(x - xz[0]!, z - xz[1]!) };
  let left = false, right = false, area = 0;
  for (let i = 0; i < n; i++) {
    const ax = xz[i * 2]!, az = xz[i * 2 + 1]!, bx = xz[((i + 1) % n) * 2]!, bz = xz[((i + 1) % n) * 2 + 1]!;
    const ex = bx - ax, ez = bz - az, len = ex * ex + ez * ez;
    const t = len > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / len)) : 0;
    const px = ax + t * ex, pz = az + t * ez, d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { x: px, z: pz, d };
    const cross = ex * (z - az) - ez * (x - ax);
    if (cross > 1e-9) left = true; else if (cross < -1e-9) right = true;
    area += ax * bz - bx * az;
  }
  return { ...best, inside: Math.abs(area) > 1e-6 && !(left && right) };
}

/**
 * STANCE_WORD_ACTION_CROUCH_READING (LATER 434; research 87 1.13, §16): PICKUP BODY -- the action press's dispatch
 * `FUN_00592d50` takes action 8 (bit 0x100, label record 9: "PICKUP BODY", `FUN_0021ded0` D:L73681-73682; record 8 is
 * "PRESS AND HOLD", record 10 "DROP BODY" D:L73691-73692) to `FUN_00546c00` with the nearest dead body (`+0x168`,
 * `FUN_005940d0` D:L452680-452684, its cap 900; D:L452069), offered within a squared distance of at most 300, about 17.3 units (`FUN_005a89c0`, D:L463119), and
 * taken by `FUN_00579a30` with the SEAL nearly still (its velocity's square at most 64, D:L438367-438371; was misread "within
 * 8" of the body: research 368 §0.1),
 * whose `FUN_00579a30` writes the crouch request and raises the stance word's bit (D:L438417) when clip 0x12 is not
 * playing and either clips 0x11 and 0x13 are not playing or the top play's stance (`+0x2b`) is not crouched, then runs
 * `FUN_00581990`. The port has no body carry, so nothing is raised. Settles it: the carry's port (LATER 494).
 */
export const STANCE_WORD_ACTION_CROUCH_READING = 'not raised: PICKUP BODY unported (LATER 494)' as const;
/**
 * STANCE_WORD_CROUCH_FALLBACK_READING (LATER 434): the crouch state `FUN_00584c60` writes the stand request and the bit
 * (D:L444287) when the crouch move's clip (type 0x12) is still not playing after its push (`FUN_00588bc0(actor, 0x12, ..)`,
 * D:L444277-444283) -- the push refused; the port's SEAL set always holds the clip, so there is no path to raise it on.
 * Settles it: `FUN_00589900`'s refusals of that push read, with the per-weapon-class motion record (whether a class
 * lacks type 0x12).
 */
export const STANCE_WORD_CROUCH_FALLBACK_READING = 'not raised: the clip is always held' as const;
/**
 * STANCE_WORD_DIVE_REQUEST_READING (LATER 434): the dive's second entry -- a prone request `FUN_00552ec0` accepts raises the
 * bit at once (`FUN_00552d60` D:L418879) and, when the controller's `+0x30` answers and `FUN_00584b00` allows, the dive
 * `FUN_0057e540` follows (D:L418881-418893). The player's `CSealCtrl` answers `+0x30` with 0 (0x5499d0: `jr ra; daddu v0,
 * zero, zero`), so it is never the player's: the player's dive is the press's (`FUN_00594cf0` D:L453387-453390), its bit
 * at the later acceptance (`./traversal` `DIVE_PRONE_TAKE_READING`). Settles it: which controllers answer `+0x30`.
 */
export const STANCE_WORD_DIVE_REQUEST_READING = "never the player's: CSealCtrl's +0x30 answers 0" as const;

/**
 * AUTO-STEP-UP-SETTING (THE OWNER'S SETTING, a labelled departure when off; the owner, 2026-12-05: "verify that we've
 * scoped and finished the auto stepup setting", then "Try for Sunday"): the default of `Walker.autoStepUp`, the player's
 * choice whether the automatic step-up runs. ON (this default) is the original's: an appflags-4 face whose top is
 * 5 < h <= 10 over the feet is stepped onto with no press (`./climb` `planClimb`'s `automatic`; `FUN_005b3ce0` calling
 * the front impact for class 4 in that band, D:L469246, D:L469270-469274; the stick not asked, `CLIMB_STEP_UP_STICK_READING`).
 * OFF departs from it: nothing starts by itself; the offer stands (the climb icon, `./traversal` `Traversal.climbPrompt`)
 * and the Action press runs the SAME step-up (`Traversal.step`'s `pressed`). With OFF, a bomb carrier in a plant zone
 * beside a 5-10 u ledge must rotate the action list to step up: the plant and the defuse contexts come before the climb
 * (`./actionContext` `ACTION_CONTEXT_ORDER`), and a tap on a hold context is not the walk's. The bots and the hostages are always ON
 * (`./net/moverSim` `prepare` for an AI seat; `Traversal.tickAi` never reads it). The page lays it on its own mover
 * (`./walk` `WalkMode.setAutomaticStepUp`); the room from the command (`Command.manualStepUp`, `./net/moverSim`
 * `prepare`). An older page never sets the bit, so its seat is ON in a new room; a new page's OFF in an older room is
 * still stepped up there (that room never reads the bit) -- the page and its room ship together.
 */
export const AUTO_STEP_UP_OWNER_SETTING = true as boolean;

/** LATER 960: the process-wide count of placings, so each `Walker.place` stamps the body with a value no other has. */
let placementSerial = 0;

/**
 * The mover. `advance` is what the page calls each frame; `tick` is one 60 Hz step; `place` stands it on the floor
 * under a point. The page reads `eye` for the camera and writes `state.yaw` / `state.pitch` from the look.
 */
export class Walker {
  /**
   * LATER 960 (`LEADER_TRAIL_LIFE_READING`, match `src/extraction.ts`): a stamp new at each placing (`place`), 0 before
   * one -- the room's hostages read a change as the body's placement, which zeroes its trail (`FUN_00525200`).
   */
  placement = 0;
  readonly state: WalkState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, stickForward: 0, stickRight: 0 };
  private stance_: Stance = 'stand';
  /** Off the ground, falling (`fall`). */
  private inAir = false;
  /** The last landing, null in the air or before the first fall. */
  private landing_: Landing | null = null;
  /** LATER 1176 (`LANDING_FRAME_READING`): the feet put on the floor by a walk-off's contact frame, the landing the next frame's. */
  private landPending_ = false;
  /** FLE-1 (`FALL_FLAG_READING`): +0x1061 bit 1 -- the walk-off's fall under the flag. */
  private fleFlag_ = false;
  /** FLE-1: a walk-off waiting for its first air frame's end, and the pose step it takes then (`FALL_POSE_ROOT_READING`). */
  private fleArm_: number | null = null;
  /** FLE-1: a frame-end probe miss this tick, clearing the flag after this tick's floor test (`FUN_005b0420`). */
  private fleMissClear_ = false;
  /**
   * The launch popped in the air on this game frame (`runClocks`): the air push waits for the next frame, as the driver
   * tests the push (`FUN_005af930`, D:L418169) before it ends the action (`FUN_00582540`, D:L418193). Cleared at the frame's end.
   */
  private launchPopped_ = false;
  /**
   * The air tick's walls run while this frame's air push is owed (`airPush`'s refusals all clear): set before the tick's
   * walls and cleared after them, so the head line reads the fall the frame pushes (`headLine`). The driver pass pushes
   * (`FUN_00550ef0` D:L418169; `FUN_0029f430`, D:L50925, D:L145103-145105) before the actor pass's walls (`FUN_0029f1a0`,
   * D:L50929, D:L145064-145071; `FUN_005483d0` D:L417825); the port decides the push after the frame's floor test, which
   * follows its walls (the cure's reader of 60a7739c28, 2026-12-16).
   */
  private airHeadPush_ = false;
  /** FLE-1 (`FALL_FLAG_GLIDE_READING`): a glided move under way -- its walk-off does not arm the flag. */
  private gliding_ = false;
  /** FLE-2 (the review's F2): the dive's carry is gliding -- the one glide the original holds on the BARE floor (D:L456503; bare at D:L456544-456559). */
  private diving_ = false;
  /** Seconds since the feet left the floor, while airborne. */
  private airTime = 0;
  /** `FUN_005858a0`'s direction class, kept for its hysteresis. */
  private cls: MoveClass = -1;
  /** The body in use: the stance, but `stand` while a crouch runs at full stick. */
  private posture_: Stance = 'stand';
  /** The action holding the mover (`MoverAction`), or null. */
  private action_: MoverAction | null = null;
  private serial = 0;
  /** `actor+0x135c`: seconds before the next jump may start. */
  private jumpLock = 0;
  /** `actor+0x1360`: seconds before the running jump's impulse, counted down by the game frame; 0 when none is pending. */
  private jumpDelay = 0;
  /** In a running jump (`actor+0x1061` bit 1): the fall runs from the impulse, not from a walk-off. */
  private jumping = false;
  /**
   * The air's game frames (PF-03, ruling PF.R8, research 208 section 2): started at each take-off, it turns the 60 Hz
   * ticks into the 30 Hz frames the fall steps at (`fall`).
   */
  private readonly airClock = new GameFrameAccumulator();
  /**
   * PRONE-TILT-2 (the EPH pass, Q2; proven, capture): the tilt rule's game frames. `FUN_005506a0` runs `FUN_00548090`
   * once an actor tick (D:L417863), and the original ticks once a 30 Hz game frame (`GAME_FRAME_DT`); the capture shows
   * the settling prone body closing 0.200 of the remaining angle a guest frame (runs 20261031T162022Z, 162058Z,
   * 162130Z, 162310Z; agent-mail/evidence/eph-tilt-measured-2026-10-31/FINDINGS.md). So the rule steps on this clock's
   * frames, not every 60 Hz walk tick (which eased twice as fast).
   */
  private readonly tiltClock = new GameFrameAccumulator();
  /**
   * THROTTLE-FRAME (finding 17; MISSION R8.1 -- a BROWSER ADAPTATION of the rule's window; the read interval and the ramp
   * proven by the capture rig's Q12, 2026-11-14, the snap's thresholds a reading): the tick number the game frames
   * `FUN_00586c10`'s snap is judged over are counted on. The original evaluates the throttle once a 30 Hz game frame
   * (D:L444957-445041; `GAME_FRAME_DT`, research 180 s0), so its snap compares two frames' values; the port keeps R8's
   * continuous ramp every tick and judges the snap from the value at the last frame's end (`snapRef_`). The frames are
   * stateless in the number (`throttleFrameEnds`): tick n ends one where floor(n TICK / GAME_FRAME_DT) moves. The number
   * is the command's (`commandSeq`, which `./net/moverSim` `prepare` sets on the room and on the page's re-run, and the
   * page's walk sets per tick in the client's numbering) whenever it changed since the last tick, else the last one plus
   * one (a test's ticks, a corpse's, an elapsed tick of the room's drop). So the room and the page agree on every
   * command's frame end by its number, whatever either placed, parked, resumed or dropped before it, and a difference
   * left by one (a page's `resume` re-places, the room's `handBack` does not) heals at the next frame end both sides'
   * sticks agree at. Kept state (`saveState` copies it), so a re-run ends its frames on the same ticks.
   */
  private throttleTick = 0;
  /** THROTTLE-FRAME (R8.1): `commandSeq` as the last tick read it: a changed one numbers the tick (`throttleTick`). */
  private throttleSeq = 0;
  /** THROTTLE-FRAME (R8.1): the ramped stick (forward, right) as it stood at the last game frame's end (`throttleTick`). */
  private snapRef_: [number, number] = [0, 0];
  /** THROTTLE-FRAME (R8.1): per axis (forward, right), a snap fired in this frame: the axis takes the pad's value to its end. */
  private snapFollow: [boolean, boolean] = [false, false];
  /** THROTTLE-FRAME (R8.1): this frame's snap counted (`stickSnaps_`): one cross-fade a snap event, not one a tick after it. */
  private snapCounted = false;
  /**
   * IDLE-FRAME (R8.1 extended to the idle test, `FUN_00586570` D:L444861-444867 standing, `FUN_00586f00` crouched and prone; Q12, reading -- MISSION R8.1): the ground or jump control's last stick read past the idle
   * test -- (forward, right, the crouch's saved forward and right) -- and the number of the tick it was read on (the one
   * `throttleFrames` gives it, `throttleTick`: the command's, so the room and the page agree on it), null when that read
   * was at rest. A centre a tick reads between two game frames' ends is not the frame's read: that tick takes this read
   * again (`idleRead`).
   */
  private idleHeld: [number, number, number, number] | null = null;
  private idleHeldAt = -1;
  /**
   * LATER 1219 (`PRESS_FRAME_READING`): the last stick read past the idle test when that read was AT REST (the raw stick
   * the idle test keeps), null when it was not, and on a new mover (its first press is read on its own tick) -- kept
   * through a placing and a take, which the page and the room do on different commands (`walk.ts` resume re-places, the
   * room's `handBack` does not; `throttleFrame.test.ts` F1 (h)). What a tick takes again when a press lands
   * on it between two frame ends. Whichever tick that read was on: a mover that ran fewer ticks than its twin (the room's
   * dropped backlog, `throttleFrame.test.ts` F1) holds or reads the same press as the one that ran them all at rest.
   */
  private restRead: [number, number, number, number] | null = null;
  /**
   * LATER 1219: whether this mover reads a press at the game frame's start; null (the default) follows the process's
   * timing (`pressFrameTiming`: `PRESS_FRAME_READING` unless the test build's PLAYTEST INSTRUMENT set the other), so the
   * page's mover and the room's in one process flip together. A test's own value overrides it. A pad's stick only
   * (`idleFrame`), never a synthetic one.
   */
  pressFrame: boolean | null = null;
  /**
   * IDLE-FRAME's window applies to this mover's stick: a pad's (a person's, the default). False for a stick no pad stands
   * behind -- BOT ADAPTATION (the main controller's ruling (a), 2026-11-14, logged for the owner): the planner emits a
   * stick every tick with no pad behind it; the original's 30 Hz read window is a property of a pad read, so it is not
   * applied to a synthetic stick, and the idle test runs every tick as before. Not a tuning: the walker has one rule, and
   * this says whose input is a pad's. Set by `./net/moverSim` from the seat's kind (`MoverSim.ai`), on every command.
   */
  idleFrame = true;
  /**
   * R4P-301 (`./footPlant`; r0004 `FUN_00553870`, D4:L455508-455563; reading, pending review): the standing turn in
   * place's foot plant -- its play clock, raise envelope and latches, kept on the walker (the page's replays build new
   * movers on it). `plantStep_`: this tick's displacement when the plant overwrites it (`slideOrMove`), else null.
   */
  readonly footPlant = new FootPlant();
  private plantStep_: [number, number] | null = null;
  private plantTicked_ = false;
  /** CORRECTION-BLOCKED-CONVERGES: the last tick's plant step moved the feet (`ownMotion`); written where the step is taken. */
  private plantMoved_ = false;
  /**
   * CORRECTION-BLOCKED-CONVERGES, the review of e036f3b903 (3): the last ground tick moved the body by a door's clip pushed
   * on top (`pushedOnTop`, written where `step60` takes it), or the floor contact's push moved the feet (`slideOrMove`,
   * where the push is laid) -- motions of the body's own under still commands, read by `ownMotion` alone.
   */
  private topPushMoved_ = false;
  /**
   * C112's fold #2 (research 391 s14.9, `CAN_PITCH_TOP_READING`): the door push's clip this tick's ground driver popped by
   * the stick's cut (`step60`: `cuttable`, `cutAsked`, the stick past 0.1; `FUN_00550ef0` D:L418180-418185, the pop
   * D:L418203), or null. Its owner closes the window only after the command ran, so CanPitch's top at this tick's frame
   * end (`pitchTop`) skips it: the top that SURVIVED the cut. Cleared before each tick's step.
   */
  private pushCutClip_: string | null = null;
  private floorPushMoved_ = false;
  private plantYaw_ = 0;
  /** The velocity carried through the air and a landing clip (`actor+0x1350` / `+0x1358`), world x and z. */
  private carried: [number, number] = [0, 0];
  /**
   * AIR-PROBE (`AIR_FLOOR_PROBE_READING` 'frame-end'; research 399): the last floor probe's hit in x/z (`actor+0x400` /
   * `+0x408`), where a frame-end probe with no candidate puts the body back (`FUN_005b0420` D:L467091-467103). Set at the
   * take-off (`takeOff`; `knock` only when it lifts the body off the floor): on the floor the body's x/z moves to a column
   * only when its pick hits there (`groundEndpoint`), so the take-off point is the last ground probe's hit; then by each
   * frame-end probe that hits.
   */
  private airHit: [number, number] = [0, 0];
  /**
   * LATER 676 (`RUNNING_JUMP_SPEED`): the last ground tick's velocity before the walls cut it -- the port's stand-in for
   * the clip's `+0x2c` / `+0x34`, which the jump's speed test reads (`FUN_0057e1b0` D:L440812-440814). Written at the
   * start of `slideOrMove` (the slide's per `JUMP_SPEED_SLIDE_READING`); null on a tick that never reached it (the air,
   * a move's driver), when the jump reads the tick's own velocity.
   */
  private bodyVelocity_: [number, number] | null = null;
  /**
   * WM-HOSTAGE task 1 (research 435): the same pre-wall velocity, READ ONLY -- the port's stand-in for the body's +0x64
   * (the clip's velocity turned to the world plus +0x1a4, FUN_0054d9a0 D:L416515-416520), which the move's tail copies to
   * +0x38 (D:L413963-413965) and a leader's follow heading tests (FUN_005fc970): no wall writes it, so a run held against
   * a wall keeps its speed. Null where `bodyVelocity_` is (the air, a driver's move).
   */
  get preWallVelocity(): readonly [number, number] | null { return this.bodyVelocity_; }
  /** HOTFIX BRIDGE-WEDGE (`WEDGE_PUSH_OUT_ADAPTATION`): where the body stood when the tick began, x and z. */
  private tickFromX = 0;
  private tickFromZ = 0;
  /** HOTFIX BRIDGE-WEDGE (`WEDGE_PUSH_OUT_ADAPTATION.ticks`): the ground ticks left in which the push-out may still act. */
  private wedgeArmed = 0;
  /**
   * SEGMENT-BODY: the move's stored contact `actor+0x1090..+0x10ac` (`FUN_005b0d30`, `JUMP_CONTACT_PROVEN`): the hit
   * point, the hit polygon and its own normal, or null. Part 2: the one contact the climb's offer reads too
   * (`storedContact`; `FUN_005b3ce0` reads `+0x10ac`, D:L469121-469127).
   */
  private contact_: StoredContact | null = null;
  /**
   * R0004-MOVER row 1 (`OBSTACLE_SLOT_READING`): the obstacle slot (`actor+0x1120`, set flag `+0x113c`) -- the face the
   * stance gate's ahead segment met, stored by the applier alone (`obstacleNear`), or null. Plain numbers: a kept state
   * (`saveState`) copies it.
   */
  private obstacle_: ObstacleSlot | null = null;
  /**
   * R0004-MOVER row 2 (e) (`PRONE_STEP_DOWN_READING`): the floor contact (`actor+0x1100`, set flag `+0x111c`) the
   * walk-off probe stored at a prone step-down -- the face under the lip -- or null; this game frame's push off it with
   * each tick's share, tied to its frame (the 60 Hz bridge, as `OBSTACLE_PUSH_TICKS_READING`'s); and the last frame
   * end's floor pick's own height (no soil offset), which the take's margin reads (D4:L497331), or null. Plain numbers:
   * a kept state (`saveState`) copies them.
   */
  private floorContact_: ObstacleSlot | null = null;
  /**
   * B4 (the third delta of 8abc30cf08; a browser adaptation, OT.R27: the page's corrections, no original): a floor
   * contact a correction set aside -- the corrected feet stood behind its plane (`reconcileFloorContact`) -- kept so a
   * later correction that stands them in front again lays it back (the room crossed after all). It pushes nothing while
   * aside. Every write of the contact itself clears it (`setFloorContact`). Plain numbers: a kept state (`saveState`)
   * copies it, so each kept command's replay judges its own (`../walk` `rerunFrom`).
   */
  private floorContactAside_: ObstacleSlot | null = null;
  /**
   * The blind reader of 00d4c01446 (the mirror of (1); OT.R27): the contact set aside is one an acknowledged command
   * judged absent on the room (`judgeFloorContactAt`): the page's own feet do not lay it back (`reconcileFloorContact`),
   * only a later acknowledged command with the room's feet in front of its plane too. Any walk write clears it.
   */
  private floorContactAckAside_ = false;
  /**
   * Mail 10559 (4) (OT.R27, the page's own; the room never judges, so it is null there): the newest acknowledged
   * command's decision on the contact (`judgeFloorContactAt`) -- the contact judged, and whether the room had it there
   * (`aside` false) or not. Page-level (`KEPT_SHARED`): a kept state saved before the ack was heard holds the contact as
   * it stood then, and a rewind (`../walk` `rerunFrom`) lays the decision back on it (`layAckJudgement`). Any walk write
   * of the contact ends it (`setFloorContact`).
   */
  private floorContactAckJudged_: { c: ObstacleSlot; aside: boolean } | null = null;
  /**
   * The third delta of 8abc30cf08 (a browser adaptation, OT.R27; the room never sets it, so it is zero there): the
   * correction the net client has yet to lay on this body (`setPendingCorrection`, from `../walk`
   * `WalkMode.correctionPending`, told by the client at every change: heard, each installment, merged, dropped). The
   * walker never writes it itself, so it cannot outlive the client's. Left out of kept states (`KEPT_SHARED`).
   */
  private correctionAhead_: readonly [number, number, number] = [0, 0, 0];
  /** B1: the last ground tick held the feet at their height for the pending correction's rise (`correctionHold`). */
  heldForCorrection = false;
  /**
   * The third delta's reds at fc7629e346 (OT.R27; approved by part): the part of the pending correction's rise the walk
   * laid ITSELF -- its own pick stood the feet on a floor above them (its own step, its walls taken at the held height)
   * while a rise was pending -- not yet handed to the client (`takeCorrectionRise`), which then lays only the rest. Without
   * it the client laid that rise again: an overshoot the walk took back, and with a late ack a lasting cycle of small
   * height corrections. Page-level (`KEPT_SHARED`); zero in the room.
   */
  private riseTaken_ = 0;
  private floorFrame_: { px: number; pz: number; share: number; from: number; ticks: number; last: number } | null = null;
  private endFloorY_: number | null = null;
  /**
   * Row 2 (e): this tick's share of the floor contact's push (x, z: what the merge added to the walk's move), for
   * `frameWalls`' prediction while the tick's move is made, else null.
   */
  private floorTickPush_: [number, number] | null = null;
  /** `OBSTACLE_PUSH_TICKS_READING`: this game frame's push (x, z) and each tick's share of it, or null with none. */
  private obstacleFrame_: { px: number; pz: number; share: number } | null = null;
  /**
   * Codex C67 (3) (reading, pending review): this game frame's resolve cleared the slot (`obstaclePushed`), so the
   * applier's caster stores nothing until the next frame. The original asks the applier once a frame, in the SEAL's PreTick
   * (vtable +0x14, `FUN_00551ec0` -> `FUN_00552d60` D:L418609; r0004 `0x00557080` D4:L457313), before the Tick whose
   * +0x28 builder runs the resolve (D:L418458): the task list calls every +0x14 at priority 1.0 (D:L50922,
   * D:L145122-145124) before every +0x18 at 4.6 (D:L50925, D:L145103-145105; r0004 the same priorities, D4:L55738,
   * D4:L55741). The port asks the gate on every 60 Hz tick (`PENDING_STANCE_RETRY_READING`); its later ticks of a frame
   * must not store what the original's frame never stores. Cleared at each frame's start and at a placing.
   */
  private obstacleResolved_ = false;
  /**
   * LATER 1578 (`WEAPON_CACHE_READING`): the cached weapon points and what makes the next (`./weaponCache`: `+0x14a0`,
   * `+0x14b0`, the aim's target and its normal, last frame's target), as the frame before left them; or null -- none
   * yet, none for the held model, or no reader of it on. Plain data: a kept state (`saveState`) copies it.
   */
  private weaponCache_: WeaponCacheState | null = null;
  /**
   * LATER 1578 (research 391 section 11.14, the firepoint node): the cache above was KEPT over a frame end whose mount
   * had no aimpoint or firepoint node (`weaponCacheFrameEnd`), so the next frame end with both nodes starts it afresh.
   */
  private weaponCacheNodeless_ = false;
  /** LATER 1578: this game frame's weapon-line push (x, z), each tick's share of it and the frame's number, or null. */
  private weaponPushFrame_: { px: number; pz: number; share: number; frame: number } | null = null;
  /**
   * LATER 1578: THE HOLD'S SEAM -- `'applied'` runs the weapon line's push on this walker whatever
   * `WEAPON_LINE_PUSH_READING` says; null (every walker the page and the room make): the constant decides. For the tests
   * that hold the wiring while the push is held (`test/weaponLinePushMover.test.ts`, which also refuses any source that
   * names it) and for a capture comparison; no setting, command or message reaches it.
   */
  wallPushHold: 'held' | 'applied' | null = null;
  /** LATER 1578: the same seam for `CROUCH_GATE_CACHE_READING` (`'cached'` on this walker whatever the constant says). */
  crouchReachHold: 'held' | 'cached' | null = null;
  /**
   * LATER 1578 (`WEAPON_CACHE_LOOK_ADAPTATION`): the weapon cache's own look, degrees -- stepped with each command by
   * the look law's pitch step toward the pitch the command states (`./net/cacheLook` `cacheLookStep`), by the room's and
   * the page's replays' `MoverSim.prepare` and by the page's own tick (`./walk` `WalkMode`, which clears it when no tap
   * is attached); null until one is (a bare mover reads `state.pitch`), and again after a placing or a hand-back
   * (`startAfresh`): a null look's first step lays the command's stated pitch held to the limits, the one number the
   * room and the page both hold there, never either mover's gated pitch. Kept with the walker's state (`saveState`), so a replay steps it alike. Read
   * by the weapon points' cache alone; nothing of the look or of a shot reads it.
   */
  lookPitch: number | null = null;
  /**
   * SEGMENT-BODY part 2 (`./weaponLine`): the models of the weapons in the hands, by `WEAP_GEO` name -- the rifle's
   * (`hand` 0, the hand byte `+0xf79` 1) and the pistol's (`hand` 1, the byte 2), the entries `FUN_0054e8f0` takes the
   * weapon line's length from (D:L416869-416870). Set from the kit at each spawn and pickup (`./loadout`
   * `heldWeaponModels`, by `slotModel`): the room's body in match `room.ts` `spawn` and `worldDrops.ts` `take`, the
   * page's through `WalkMode.setHeldModels` (`./matchFirearm` `spawnKit`, `takeKit`), which every mover the walk makes
   * carries. Until a kit is set, the port's SEAL's M4A1 SD and Mark 23 (`HELD_RIFLE`, `HELD_SIDEARM`; W2.R4): the
   * walkers no kit reaches -- a test's, a tool's, a bot's probe. An item up keeps the firearm's
   * (`WEAPON_LINE_ITEM_MODEL_READING`: by the body’s mount). null: no weapon held, no line (D:L416870: no entry or no model,
   * `FUN_0054e8f0` returns false).
   */
  heldModels: { rifle: string | null; pistol: string | null; launcher?: string | null } = { rifle: DEFAULT_WEAPON, pistol: DEFAULT_SIDEARM };
  /**
   * WEAPON-LINE part 2 (`WEAPON_LINE_ITEM_MODEL_READING` 'none'): whether the body's picked mount is the empty one -- a
   * launcher followed by an item -- so no line is cast; to be given by the room and the page, as `launcherSetOn` is. Not
   * yet wired (`WEAPON_LINE_MOUNT_NONE_PLACEHOLDER`): absent, never.
   */
  weaponLineMountNone: (() => boolean) | null = null;
  /**
   * GRENADE-LOWERS part 1 (a capture; reading, pending review): whether a hand grenade is up (class 'y', `./weaponRaise`
   * `handGrenade`). PC 2's L1578-PROBE-WEAPONS (r0004): held hand grenades (items 121 / 126) cannot be raised and their
   * muzzle probe is refused, no weapon-line push. GRENADE-CLIMB-OFFER (LATER 1616; GRENADE-CLIMB-r0004, PC 3): the weapon
   * line itself IS cast with the grenade up -- a still body 10 / 15 u from MP2's crate stores its contact at the line's
   * height (feet + 11.48), freshly per trial, with the M67 as with the rifle, and is offered the climb -- so the line keeps
   * the firearm mount's model (`WEAPON_LINE_ITEM_MODEL_READING`) and this hook gates no cast. It stays wired for the
   * line's push (LATER 1578: none with a grenade up). *Was* (GRENADE-LOWERS, v0.4.32): no line cast with it up, on
   * GRENADE-LOWER-r0004's "the line never fires", which LATER 1616 reads as the probe and the push, not the contact slot.
   * Given by the page (`./walk`, beside `launcherMountOn`) and the room (match `room.ts` `watchMoves`, from `handAt`)
   * alike; absent, never.
   */
  handGrenadeUp: (() => boolean) | null = null;
  /**
   * WEAPON-LINE part 2 (the review's F1): whether the body's picked mount is the LAUNCHER -- from the raise to the put-away's
   * START, where the original writes `+0xf79` = the new hand's mount (`FUN_005a6b70`, D:L462086; r0004 0x5ac898) -- not the
   * launcher's set, which holds through the still lower's clip to its end (`FUN_005a60d0`, D:L461769-461771). Given by the
   * room (`held` up) and the page (`launcherUp`). Absent (a bare mover): the set stands in for it.
   */
  launcherMountOn: (() => boolean) | null = null;
  /** SEGMENT-BODY part 2: whether this body casts the weapon line at all (`WEAPON_LINE_BOTS_READING` for the bots: none). */
  weaponLineCast = true;
  /**
   * The floor's normal under the feet (`actor+0x1344..+0x134c`: `FUN_0059b440` copies the floor record's normal on a tick
   * the body stands on the floor, D:L456525-456533; up at the body's creation, D:L419834-419836), written where the mover
   * stands on a floor and held in the air. Its y (`+0x1348`) is the jump's slope test and the prone eye's
   * (`FUN_0029ae50` D:L142596); the whole is the prone aim limits' lean (`FUN_00594600` D:L452866-452867;
   * `./look` `PRONE_AIM_LEAN_READING`). Written in place: `floorNormal` hands out a copy.
   */
  private floorNormal_: [number, number, number] = [0, 1, 0];
  /**
   * LATER 1005 (reading, pending review; research 382 s10): the region word of the polygon the last game frame's altitude
   * pick stood on, the ground record's mask for this frame's probes (`layers`). `FUN_005b6620` sets
   * `SetMask(rec, GetRegion(seal+0x400))` (r0004 D4:L508510-508511): `GetRegion` (`FUN_002f91a0` D4:L200803-200813) the
   * stood-on `CDIPoly`'s first word, all-ones with none; `SetMask` (`FUN_002f9650` D4:L200995-201004) 0 as all-ones, else
   * the word or 1 (`regionMask`). The record is built after the frame's batch is read (D4:L456459-456462 before
   * D4:L456517), so every probe of a frame takes the region the previous frame ended on: written only at a frame's end
   * (`tick`, from `pickRegion_`). Null: no last polygon (a placing, a seed, a miss) -- every layer.
   */
  private floorRegion_: number | null = null;
  /**
   * LATER 1005: this frame's altitude pick's polygon word so far -- the region `floorRegion_` takes at the frame's end. A
   * non-SEAL pick copies its polygon (`FUN_005b6200` D4:L508344-508357, the poly D4:L508351); a miss with `DAT_0040a390`
   * == 0 zeroes it (D4:L508289): null. The other miss branch (D4:L508311-508321) leaves it and the pick on a SEAL's body
   * copies only the point (D4:L508360-508362); the port's grid holds no body (`regionCull.ts` `REGION_EYE_BODY_READING`)
   * and its miss is the put-back's, so neither has a case here (research 382 s10's open checks).
   */
  private pickRegion_: number | null = null;
  /** LATER 1005: whether this tick's airborne step (`fall`) ended a game frame -- `tick`'s commit of `pickRegion_`. */
  private airFrameEnded_ = false;
  /** Slide speed `actor+0x1340` (research 201 §3). 0 when the surface test does not pass. */
  private slideSpeed_ = 0;
  /** L208: a seeded spawn whose first game frame has not ended (`seed`): the frame's floor is the record the seed wrote. */
  private seeded_ = false;
  /** L208: whether the body is a seeded spawn whose first game frame has not run (`seed`); the room runs it at once. */
  get seeded(): boolean { return this.seeded_; }
  /**
   * L208: runs a seeded spawn's first game frame now, still (its head-line put-out, move, frame-end pick and y snap): the
   * room at its spawn and the page after its seed alike, so both carry the same body from the first command on. At most
   * four ticks (a frame is two or three); a no-op on a body not seeded.
   */
  runSeedFrame(): void {
    for (let i = 0; i < 4 && this.seeded_; i++) this.tick({ forward: 0, right: 0, boost: false });
  }
  /**
   * L208 (the root-fix review's F1, option (ii)): the page takes on a body the room told that it did NOT seed (an explicit
   * placement, a running body) -- standing at (x, y, z), with no pick and no frame of its own. A seeded spawn the page
   * re-runs from the room's seed point instead (`WalkMode.respawn`), since a frame on the told RESULT would push again
   * where the head line still meets a face (MP64 respawn 181: 3.23 u off).
   */
  adopt(x: number, y: number, z: number): void {
    this.reset(x, y, z, [0, 1, 0]);
  }
  /**
   * `seal_slide` would play: PUSHED on a sliding tick the search did not stop, the speed strictly over g/4 and no swap in
   * progress (D4:L455797-455801), and HELD until the exit pops it (D4:L455693-455698) or the air does (D4:L455680-455687;
   * `stopSlide`) -- a stop or a restart under g/4 on the same face leaves it on (Codex C117 (2); *was* recomputed each
   * sliding tick, so a restart under g/4 cleared it). The clip is not on the action stack.
   */
  private slideClip_ = false;
  /**
   * LATER 2725 (research 391 s16.10): `Slide` pushed since the slide began. r0004 pushes it over g/4 (D4:L455797-455801)
   * and it stays on top until the exit pops it (D4:L455693-455698) or the air does; while it is on top the plant's gate
   * (a looped play on top, D4:L455524-455531) fails and no plant writes the vector's y. Set when the clip comes on,
   * cleared by `stopSlide` (as `slideClip_` now is: the gate reads this latch, the two set and cleared together).
   */
  private slidePushed_ = false;
  /**
   * LATER 2725 (the review of 59e0f235cc, F1): the last tick slid (`slideOrMove`'s sliding branch), so the next tick
   * that does not is the slide's EXIT -- the one tick whose plant step takes its lift and is taken as a position.
   * Cleared by `stopSlide` (the exit itself, the air, a placing).
   */
  private slideTicked_ = false;
  /**
   * The floor under a slide step. A face steeper than 50° has `|n_y| < 0.7`, so ditype-3 ground is also a wall
   * (`isWallSurface`). The slide move must not be pushed out of the polygon it is standing on (research 230 §3).
   */
  private slideFloorPoly_: WorldPoly | null = null;
  /** The ground state as it last ran (`GroundMotion`). */
  private ground_: GroundMotion = { state: 'idle', forward: 0, right: 0, cls: -1 };
  /** The ground state the feet left the floor in: the play the launch or the fall was pushed over (`land`). */
  private groundBefore: GroundMotion = { state: 'idle', forward: 0, right: 0, cls: -1 };
  /**
   * PAR-62, PAR-66: this tick landed (`land`), the top changed -- the fall popped, or the stack popped to its base and the
   * landing's clip pushed -- cleared at each tick's start: its stick's cut is not asked (`cutAsked`).
   */
  private landedPop = false;
  /** PAR-64: the move axes the stick's cut reads on this tick (`cutStick`). */
  private cutStick_: { forward: number; right: number } = { forward: 0, right: 0 };
  /** `FUN_00586c10`'s snaps so far (`throttleSnaps`): each one a cross-fade of `STICK_SNAP_BLEND` in the animator. */
  private stickSnaps_ = 0;
  /** The kit's one-shot holding the mover (`HOLD_CLIPS`: a throw, the claymore's placing, a still reload), or null. */
  private hold_: MoverHold | null = null;
  /**
   * PAR-79: the reload hold the fall covers (`COVERED_HOLDS`), its clock stood from the take-off (`takeOff`) to a clipless
   * landing that hands it back (`land`); dropped by any other way back to the floor or a knock. Null when none.
   */
  private coveredHold_: MoverHold | null = null;
  /**
   * PAR-82 (research 251 section 12.3, "PAR-82"): asked at the take-off whether the fall covers the reload hold now on the
   * mover -- the room's (`room.ts` `watchMoves`) and the page's (`./walk` `attachMoves`) still clip's family
   * (`./stillReloadLife` `fallCovers`). The hold is a stand-in (H77) and cannot tell `Rifle m203 reload`, which no fall
   * covers (`FUN_005af930` D:L466816-466828) and any landing pops (D:L466897, D:L466900-466901): told no, the take-off ends
   * it `replaced` and no landing hands it back. Null (a mover nobody tells): every hold of `COVERED_HOLDS` is covered.
   */
  holdCovered: (() => boolean) | null = null;
  /** PAR-79: the seconds this tick's clocks have run (`runClocks` in `step60`; 0 between ticks). */
  private clocked = 0;
  /** The holds taken so far (`hold`): each start counts once (`PlaySnapshot.holdSerial`). */
  private holdStarts_ = 0;
  /**
   * Research 303: the victory dance on top of the stack (`FUN_0057dcc0` D:L440577-440613 pushes the server's variant
   * through `FUN_00588bc0`), one mover for the page's prediction and the room's: its clip's root X/Z keys moved along the
   * facing on the mover's collision (`FUN_0028c250` -> `FUN_00289bb0` D:L132696+, as `clipVelocity` reads them), its
   * one-shot clock (`oneShotSeconds`), its `NoFire` (`./net/fireCapability`). The stick or the turn past
   * `INTERRUPT_STICK` cuts it (`FUN_00587c20` D:L445514+, the clip's NoInterrupt absent), as a death, an action or a hold does.
   *
   * PARITY-1 close (research 251 section 9): a body owner of PAR-19's model -- `bodyOwner()` reports it (`victory`), so
   * the stance gate keeps a press pending, the jump and the swap refuse it, the dive takes it off; every end goes through the model
   * (`endBody` / `endVictory`, heard by `onActionEnd`) with its reason. Read-only here: its owner stops it with
   * `stopVictoryMotion`.
   */
  get victoryMotion(): VictoryMotion | null {
    return this.dance_;
  }
  private dance_: VictoryMotion | null = null;
  /** The dances started so far: each start counts once (the `victory` owner's `BodyOwner.serial`). */
  private danceStarts_ = 0;
  /**
   * The dance started on `clip` (`motion`: its `motion.rdr` row), `elapsed` seconds in; none without its root keys. A
   * dance already on comes off for the new one (`replaced`), and so does an action under way: `FUN_0057dcc0` clears the
   * stack (`FUN_0058a4d0`, D:L440586) before it pushes the dance (D:L440588) -- the page's jump sent after the command
   * the room began the dance after ends there as the room never ran it (it refuses a jump under the dance). A hold under
   * way wins instead, as on the room: the dance begins and ends at once, `replaced` (below). A stance transition under
   * way is undone as well as ended (`undoTransition`): the room ran its press under the dance.
   */
  setVictoryMotion(clip: MotionClip, motion: { playback: number | null; noFire?: number | null }, elapsed = 0): void {
    const root = clip.parts.find((p) => p.name === 'skel_root'), n = clip.frameCount, playback = motion.playback ?? 0;
    this.endVictory('replaced');
    if (!root || n < 2 || root.translations.length < n * 3 || !(playback > 0)) return;
    const undo = this.undoTransition();
    this.endBody('replaced');
    const keys = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { keys[2 * i] = root.translations[3 * i]!; keys[2 * i + 1] = root.translations[3 * i + 2]!; }
    this.dance_ = { clip: clip.name, playback, frames: n, keys, elapsed, seconds: oneShotSeconds(playback, n), noFire: motion.noFire ?? null };
    this.danceStarts_++;
    // PARITY-1 close pass 5 (research 251 section 9): the transition's stance back, its press the request again -- through
    // the stance writer and the press (`changeStance`), whose gate (`retryStance`) keeps it under the dance and takes it
    // when the dance ends, as the room's mover did.
    if (undo) { this.stance = undo.from; this.changeStance(undo.want); }
    // PARITY-1 close pass 3: a hold already playing wins, in the room's order. The room starts the dance only on a free
    // body (server `room.ts` L982, `victoryStatus`'s `!w.holding`), so a hold here came from a command after the dance's
    // `seq`; the room ran that command over the dance (`./net/moverSim` L112, `w.hold`), whose push replaced the dance
    // (`hold`'s `endVictory('replaced')`, L1602 here), and the room then stops it (`room.ts` L2172, the `!victoryMotion`
    // check after `apply`). So the page's dance begins and ends at once as `replaced`; the hold plays on.
    if (this.hold_) this.endVictory('replaced');
  }
  /**
   * PARITY-1 close pass 5 (research 251 section 9): what a stance transition on top would leave if it had never been
   * taken -- the stance it left (`from`) and the request still wanted (`want`: the request pending, else the word now,
   * which a press taken during the transition may have changed) -- or null with none on top. The room starts a dance only
   * on a free body (server `room.ts` `victoryStatus`: `!w.action`), so a transition the page's mover has when it hears the
   * dance came from a press after the dance's `seq`, which the room ran under the dance: its gate kept the press as the
   * request (`FUN_00552ec0` D:L418927-418930: the dance is no looped top and no transition) and the stance stayed. A port
   * invariant keeping the page and the room agreeing: the original runs one machine, and its stack clear
   * (`FUN_0058a4d0`, D:L440586) leaves the stance word as it is (`FUN_0057dcc0` pushes the dance with `actor+0x174`,
   * D:L440588). The clip's `from` is `applyStance`'s: forward from the first stance of its name, reversed from the second.
   */
  private undoTransition(): { from: Stance; want: Stance } | null {
    const a = this.action_;
    if (!a || ACTION_FAMILY[a.name] !== 'transition') return null;
    const [first, second] = TRANSITION_STANCES[a.name as keyof typeof TRANSITION_STANCES];
    return { from: a.reversed ? second : first, want: this.pending_ ?? this.stance_ };
  }
  /**
   * PARITY-1 close: the dance's owner takes it off (`ActionEndReason` `stopped`, heard by `onActionEnd`) -- the room's
   * `stopVictory`, the page's `WalkMode.syncVictoryMotion(null)` -- or a move that takes the body from it, for its own
   * reason (the dive: `replaced`, `Traversal.dive`). Nothing when none plays.
   */
  stopVictoryMotion(reason: ActionEndReason = 'stopped'): void {
    this.endVictory(reason);
  }
  /**
   * Research 303 (the page's half): `ticks` of the dance the room ran before the page heard it began -- the commands the
   * page had sent past the one the room started it after (`victory.seq`) -- each the tick's root step, no stick read
   * (the room read the same commands' sticks). The page's mover then stands where the room's does.
   */
  advanceVictory(ticks: number, dt: number = TICK): void {
    for (let i = 0; i < ticks && this.dance_; i++) {
      if (this.dance_.elapsed >= this.dance_.seconds) { this.endVictory('complete'); break; }
      this.victoryStep(dt);
    }
  }
  /** One tick of the dance's root travel along the facing, on the mover's collision. */
  private victoryStep(dt: number): void {
    const dance = this.dance_!, s = this.state;
    this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
    const [tx, tz] = this.clipVelocity(dance.clip, { ...dance, travel: [] }, dance.seconds, dance.elapsed, false, dance.keys);
    const yaw = (s.yaw * Math.PI) / 180, c = Math.cos(yaw), sn = Math.sin(yaw);
    s.vx = tx * c + tz * sn; s.vz = -tx * sn + tz * c;
    this.slideOrMove(s.stickForward, s.stickRight, dt);
    dance.elapsed += dt;
  }
  /**
   * PAR-37 (research 251 section 9): the mover's whole state as it stands now, a copy, kept by the page per command it
   * sends (`./walk` `WalkMode`) so the commands after a victory dance's `seq` can be run again under the dance from it
   * (`restoreState`, then `./net/moverSim` `MoverSim.apply`, the room's own rule) -- as `respawn` replays on a new mover.
   * What is not the simulation's is left out (`KEPT_SHARED`): the grid and its caches, the listeners, the moves, the clips'
   * roots and the frame's part-tick; the landing and the last end, which nothing mutates, are kept by reference.
   */
  saveState(): WalkerState {
    const kept: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(this)) if (!KEPT_SHARED.has(k)) kept[k] = KEPT_BY_REFERENCE.has(k) ? v : keptCopy(k, v);
    return kept as WalkerState;
  }
  /** PAR-37: the state `saveState` kept laid back on this mover (no end is heard: nothing comes off, it is put back). */
  restoreState(kept: WalkerState): void {
    const self = this as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(kept as Record<string, unknown>)) {
      const copy = KEPT_BY_REFERENCE.has(k) ? v : keptCopy(k, v);
      if (k === 'state') Object.assign(this.state, copy);          // the same object: the page and the room hold it
      else self[k] = copy;
    }
  }
  /**
   * NU-1c B11 (`./traversal` `PISTOL_CLIMB_CLIPS_READING`): the weapon in hand, 0 the rifle and 1 the pistol -- the
   * actor's hand byte `+0xf79` (1 the rifle, 2 the pistol: `FUN_005a6fc0` D:L462189-462191), which `FUN_0057a330` reads
   * for each one-shot node's pistol sub-node (`FUN_0058c9e0`, D:L438739-438740). Taken by the swap the mover starts
   * (`swapWeapon`, the room's and the page's `MoverSim` alike), so it is the room's `MoverSim.weapon`; a page that lays
   * the firearm without a swap (`./walk` `WalkMode.resume`) sets it with its own.
   */
  hand: 0 | 1 = 0;
  /** Dead (online: the server's `kill`): a death landing stays down (`DEATH_LANDING_GETUP_PLACEHOLDER`). */
  private dead_ = false;
  /**
   * PRONE-TILT (`./rootTilt`; research 217 s7): the floor hit's normal under the feet after the tick's move, world axes
   * (`actor+0x410`, copied by `FUN_005b0420` from the floor pick at D:L467124-467134 when `FUN_0059acd0` answers 0 for the
   * hit's owner, D:L467123 -- else only the position is copied and the normal kept, D:L467136-467140; kept too when the
   * pick misses, D:L467049-467070), and the skeleton root's tilt as `FUN_00548090` left it (`stepRootTilt`).
   */
  private tiltNormal_: [number, number, number] = [0, 1, 0];
  private rootTilt_: RootTiltState = rootTiltStart();
  /** The last landing was a blast's knock-down (`knock`): its `Land forward` gets up, the game's own get-up. */
  private knockLanding_ = false;
  /** LATER 1691 (`KNOCK_LAND_GATE_READING`): a knocked body grounded under its fall blend -- the ground normal's y the gate divides by. */
  private knockHold_: { ny: number; contact: number } | null = null;
  /**
   * R4P-104: in the air from a dive carried off an edge (`markDiveFall`, the traversal's dive end): the landing it ends
   * in is the dive's (`Landing.dived`). Cleared at every landing, placing and knock, and when the traversal ends the fall
   * with no landing (`setAirborne(false)`: the jump-grab, a ladder's or a hang's hand-back; the R4P-104 review's F3).
   */
  private diveFall_ = false;
  /**
   * LATER 1816, the stale-landing finding on #1110's forward (reading, pending review): the last landing was the dive's
   * AND that dive is still under way -- its slide on the floor after the landing (`Traversal.diveTick`), before it ends
   * down and at rest (decomp 418158-418167) or is popped (`cancelDive`, `Traversal.reset`). Raised at that landing
   * (`land`), dropped on the first tick the driver's dive is no longer current (`step60`). F-A's release exception
   * (`setAirborne`) asks it, so a body whose dive ended long ago -- lying, crawling, dived again on the flat -- is
   * released as any other. A placing or a take-off clears `landing_`, which F-A asks too, so neither writes this.
   */
  private diveLanding_ = false;
  /**
   * R4P-104 (reading, pending review): this body is an AI-controlled one in a network game -- the original's
   * `CSealCtrlAi` online, whose landing r0004's `HandleFallingDamage` returns class 0 for (0x5b2168-0x5b21a4,
   * `AI_ONLINE_LANDING_CLASS`): the living body's clip over the hard rate is class 0's `Jump land hard` (D:L466676-466678),
   * the landing's `cls` (its sound) kept the real one. Set by match `hostageFollow.ts` alone (the escortees: Extraction's
   * hostages, Escort's VIPs); never by a CPU seat (`MATCH_BOT_FALL_ADAPTATION`).
   */
  onlineAi = false;
  /** PAR-19: the stance asked for and not yet taken (`actor+0x374`: `changeStance`, `retryStance`), null when none. */
  private pending_: Stance | null = null;
  /** PAR-19: the last end of a body owner or the overlay (`ActionEnd`), and who hears each one (`onActionEnd`). */
  private lastEnd_: ActionEnd | null = null;
  private readonly endListeners = new Set<(end: ActionEnd) => void>();

  /**
   * Dead, as the match server has it (the net client's `kill`; a respawn makes a new mover): `Land forward` holds its
   * last key and no `Get up forward` follows (`FUN_005af590`: the SEAL dies in state 8). A kill heard after the offline
   * get-up began puts the landing's last key back.
   */
  get dead(): boolean {
    return this.dead_;
  }

  set dead(on: boolean) {
    this.dead_ = on;
    // FBL-2, B2: a death leaves the walk: its frame's height ends and so does the floor contact -- r0004's take clears the
    // record for a stance word other than 2 (D4:L508340-508341) and a death writes 8 there (research 368 s0); the take
    // clears a corpse's again (`stepDownProbe`). Whether r0004 pushes the death's own frame once more is unread (LATER 2633).
    if (on) this.leaveWalkedGround();
    if (on && this.action_?.name === 'getUp') this.holdDeathLanding();
    else if (on && this.action_?.name === 'getUpBackwards') this.holdDeathLanding('landBackwards');   // BLAST KNOCK
  }

  /**
   * `Land forward` (or a blast's `Land backwards`) at its last key, held: the dead SEAL's pose (the clip ends; the body
   * stays down). What it replaces ends for `reason` (`ActionEnd`): the death, or the stick's cut of a dead landing.
   */
  private holdDeathLanding(name: 'landDeath' | 'landBackwards' = 'landDeath', reason: ActionEndReason = 'death'): void {
    const seconds = ACTION_SECONDS[name];
    this.endBody(reason);
    this.action_ = { name, serial: ++this.serial, t: seconds, seconds, reversed: false };
  }

  /**
   * In the 9x view or a scope (the page: `./zoom`'s state 4 and up; the server: the command's `Button.Scope`): the move
   * stick x `SCOPED_STICK` before anything reads it (`FUN_005966a0` 453818-453821) -- the ground state, the ramp, the
   * stick's cut of an action, a move's own tick.
   */
  scoped = false;

  /** The stance (`actor+0x174`): which ground state runs and which bands it reads (`STANCE`). */
  get stance(): Stance {
    return this.stance_;
  }

  /**
   * Sets the stance at once, with no transition clip (placing the mover, a new map, a get-up's end, the dive, the
   * water's fallback): `changeStance` is the game's. The pending request is the stance now (PAR-19: the original's
   * stance writers set `actor+0x374` with `actor+0x174`, e.g. the get-up D:L442048, the dive's press D:L453389).
   */
  set stance(stance: Stance) {
    this.stance_ = stance;
    this.posture_ = stance;
    this.pending_ = null;
  }

  /**
   * PAR-19 (research 251 section 2): the stance asked for and not yet taken -- the original's requested stance
   * (`actor+0x374`) where it differs from the stance (`actor+0x174`) -- or null. A press writes it (`changeStance`);
   * `FUN_00552d60` (D:L418867-418908) asks it of `FUN_00552ec0` once a frame (`retryStance`, each tick), so a stance
   * refused while a full-body one-shot owns the body is taken when the one-shot ends. The stance button's next press
   * toggles from it (`FUN_00594cf0` D:L453351-453354, D:L453380-453384 read `actor+0x374`; `./walk` `stanceIntent`).
   */
  get pendingStance(): Stance | null {
    return this.pending_;
  }

  /**
   * The game's stance press (`FUN_00594cf0` writes the request `actor+0x374`, D:L453331-453430; the same frame's
   * `FUN_00552d60` asks it of `FUN_00552ec0`, D:L418867-418908). PAR-19 (research 251 section 2): the request is
   * written, then asked of the gate (`stanceGate`) -- a full-body one-shot owning the body keeps it pending, asked again
   * each tick (`retryStance`) until the body is free (the crouched reload, a full-body swap, a throw, the standing
   * Jump); an obstacle drops it, bar a crouch asked with the rifle up, which waits on the wall push (R0004-MOVER row 4,
   * `STANCE_REFUSED_REQUEST_READING`); no headroom forgets it. Taken, the stance is the new one at once, and on
   * the floor a transition clip holds the mover while it plays -- unless the SEAL is moving over `STANCE_MOVING` between
   * stand and crouch, which runs straight on (a change taken during a transition changes the word and plays no new
   * clip: the port's, research 251 section 6). The request is first taken as the game's would be
   * (`TickDriver.stanceFor`: in deep water the stance falls back before any clip starts, so no prone clip plays, and
   * none of its root motion, for a SEAL that cannot lie there -- issue #22). A press for the stance already held drops a
   * request pending (the press writes `actor+0x374` whole).
   */
  changeStance(stance: Stance): void {
    this.pending_ = stance === this.stance_ ? null : stance;
    this.retryStance();
  }

  /**
   * NU-1b B3 (research 313 sections 2.2, 5 and 6; `./traversal` `CLIMB_PENDING_STANCE_READING`): the request alone
   * written (`actor+0x374`), not asked of the gate now -- null, or the stance itself, leaves none pending. The climb's
   * push writes it crouch for a crouched SEAL (`FUN_00588bc0` D:L446244-446274) and its end keeps a press made under it
   * (the stance writer `stance` clears it), so `FUN_00552d60` asks it from the next tick on (D:L418867-418908).
   * `skipThisTick`: written by the driver inside a tick it then hands to the walk (a climb cut by the stick): the walk's
   * own ask of that tick is passed over, as the applier runs before the cut in the original's frame
   * (`./traversal` `CLIMB_CROUCH_END_READING`).
   */
  requestStance(stance: Stance | null, skipThisTick = false): void {
    this.pending_ = stance === null || stance === this.stance_ ? null : stance;
    this.askSkipped_ = skipThisTick && this.pending_ !== null;
  }
  /** `requestStance`'s `skipThisTick`: set and spent within one tick (`step60`), so no state is kept across ticks. */
  private askSkipped_ = false;

  /**
   * HS-064 part 4 (research 179 s11.6; reading, pending review): a hit that cost health and did not kill writes the request
   * whole (`actor+0x374`) from the flinch's row -- `FUN_005ab040` (D4:L502395-502448) calls `FUN_005a5d20` (the write,
   * D4:L499802-499804) before it asks for the flinch, so a refused one writes too. In the first half of a stance change
   * `row` is the stance being left (`./net/deaths` `flinchStance`): the body goes back. Else it is the word, and a request
   * waiting is dropped. No clip gates it; the original skips the write in the stance words 7 to 10 alone, and the port has
   * no living body in one. Not a blast's (cause 4) nor a fall's (cause 7) hit (D4:L502441). `flinched`: the flinch taken
   * pops the stack (D4:L501055, L501078), a stance change's clip with it; the word stays, and the request is asked once the
   * flinch is over (`retryStance`). True when it changed anything.
   */
  layHitStance(row: Stance, flinched: boolean): boolean {
    const was = this.pending_, a = this.action_;
    this.requestStance(row);
    const ends = flinched && a !== null && ACTION_FAMILY[a.name] === 'transition';
    if (ends) this.endBody('flinch');
    return ends || this.pending_ !== was;
  }

  /**
   * lane-stance PART 3 (`./walk` `POSTURE_RECONCILE_ADAPTATION`; a BROWSER ADAPTATION of the port's own netcode, labelled as
   * one: the original predicts and corrects no own body): the room's posture laid on the page's own mover, as the room
   * reported it after a command (`ownPosture`) -- the stance word and the request, at once, as `resume` lays a posture
   * (the `stance` setter: no transition clip, no placing). The page's own stance transition on top comes off with it
   * ('cancelled'): the page lays the room's posture only when the room reported no clip on its body
   * (`WalkMode.reconcilePosture` waits while it does), so no clip the room still plays is ended. Any other action is left.
   */
  adoptPosture(stance: Stance, pending: Stance | null): void {
    const a = this.action_;
    if (a && (a.name === 'standToCrouch' || a.name === 'crouchToProne' || a.name === 'standToProne')) this.endBody('cancelled');
    this.stance = stance;
    this.pending_ = pending === null || pending === stance ? null : pending;
  }

  /**
   * NU-1b B1 (research 313 sections 1.2-1.3; `./traversal` `climbOffered`, `CLIMB_OFFER_GATE_READING`): the climb's
   * offer refusals the mover does not carry, asked by the offer each tick -- the rest of the reload lock (`FUN_005a7ab0`
   * D:L469416: the standing still clip, the reload's and the after-shot's clips, the after-shot's timer -- not the reload's delay timer, `CLIMB_LOCK_RELOAD_DELAY_READING`), the launcher's anim set and the
   * turret's (D:L469470-469474). The room (`room.ts`) and the page (`./walk` `attachMoves`) set it; null: none.
   */
  climbLock: (() => boolean) | null = null;

  /**
   * L50 (`./traversal` `LEAN_RELOAD_GATE_READING`; reading + measured on one console, a PC run, LEAN-RELOAD-r0004,
   * pending review; not capture-scored): the kit's IsReloading -- r0004 0x5ad790, the twin of r0001 `FUN_005a7ab0` --
   * which r0004's `CSealCtrl::PreTick` (FUN_0059a6e0, D4:L494382-494385, D4:L494396-494399) asks before it writes the
   * lean request: the kit's timer (the reload's delay, the after-shot's), else a reload or after-shot clip under way that
   * IsReloading counts -- still, or the moving rifle / pistol overlay; not the shotgun's moving reload or pump (the fable
   * review's F1, `./reloadClip` `isReloadingClip`). No peek starts under it; a held one is kept (the start only).
   * The page (`./walk` `attachMoves`) and the room (`room.ts` `watchMoves`) set it; null: never.
   */
  reloading: (() => boolean) | null = null;

  /**
   * HS-059 part 1 (`./traversal` `PEEK_HOLD_CONTINUES_READING`; r0004; reading, pending review): whether this tick starts
   * with the kit's timer still above 0 (`FUN_005c98d0` D4:L519157-519163) and no reload's or pump's clip pushed yet -- the
   * part of `reloading` under which a held peek ends. The page (`./walk` `setKitTimer`, `Fire.kitTimer`) and the room
   * (`room.ts` `watchMoves`) set it; null: never.
   */
  kitTimer: (() => boolean) | null = null;

  /**
   * LATER 504 (research 215 §8.5; reading, pending review): whether the launcher's anim set (`DAT_0044d408`) is on the
   * body this tick -- the room (`room.ts`, its `launcherSet` at the command) and the page (`./walk` `launcherSetOn`) set
   * it; null: never. The raise `FUN_005a6d30` calls `FUN_0058c350(actor, DAT_0044d408, 0x12, 1, 0)` (D:L462105): the
   * set's "Crouch" row at posture 1 and the stance request crouch, with no transition (D:L447957-447995); either lower
   * gives the set back through `FUN_0058c4a0(actor, previous set, 0)`, the "Stand" row at posture 0 (the still lower's
   * end `FUN_005a60d0(.., 4)` D:L461769-461771; the stick's D:L418268-418272) -- `followLauncherSet`, at the tick's
   * start: the port's frame order (as `climbLock`'s), so the stick's lower stands the mover on the command after the
   * one it rides, where the original pushes the row in that frame (D:L418270). Under the set a stand press under the set leaves the body crouched: from posture 1 the crouch state's stand (`FUN_00552d60` -> `FUN_00552ec0` D:L418880 -> `FUN_00581dc0` -> `FUN_00581c10`) pushes the "Walk" row (type 2, moving, D:L442635) or "Stand -> Crouch" reversed (0x11, D:L442640) at posture 0, and neither resolves under the launcher set -- not among its own rows nor GLOBAL's (`animset.rdr` "launcher anim set", "GLOBAL" `type_name`; pinned by `tools/test/launcherSetRows.test.ts`) -- so `FUN_00588bc0`, after `FUN_0058c820`'s remap through the set's pair table (D:L448153-448194: the type unchanged when the set holds no pair, as the launcher set holds none, LATER 203), pushes nothing (D:L446078-446080) and the stance word stays the top clip's, crouched; the request lingers until either lower writes Stand
   * (`retryStance` drops it: the same body, nothing lingering to take after the set, whose end writes Stand anyway). The carry's guard on that request (D:L444814-444822) has no state here: the port carries no body
   * (LATER 494).
   */
  launcherSetOn: (() => boolean) | null = null;
  /**
   * R4P-R2 (L106; reading, pending review): whether the turret anim set is on the body -- mounted, or a release's reversed
   * clip (`./net/emplacement` `onTurretSet`); the room (`room.ts`) sets it; null: never. r0004's CanBeginJumpFall
   * (0x583400) answers 0 on the turret set or with a mount held (D4:L481315; D4:L538271-538273 names the set), where r0001's
   * `FUN_0057e130` asks only the common gate (D:L440760-440761): so the airborne branch pushes no `Jump fall` (`fall`).
   */
  turretSetOn: (() => boolean) | null = null;
  /**
   * LATER 512c (research 92 section 4, "LATER 512c's reading"; reading, pending review): whether a one-shot the mover does
   * not hold is on top of the body's stack on the command asked now -- the flinch (`FUN_005a2690`) or a map program's push
   * (a door's `Open door`), the page's flinch slot (`./walk` `flinchCut`) and the room's (`room.ts` `flinchFrom` ..
   * `flinchUntil`), read after the tick's pop (`[start, until)`, as `PENDING_STANCE_RETRY_READING`'s `'afterClocks'`), not
   * while the fall covers it. `FUN_00552ec0` takes a stance request only under a looped top or a stance transition
   * (D:L418927-418930; the play's bit 0x40 from the motion's `looped`, D:L135187-135189): under either one-shot the request
   * waits (`retryStance`), as under the mover's own (`bodyRefuses`). Null: never. Also asked by the prone-pop's adaptation
   * (`popStand`: no pop, the ordinary press waits; `stanceGate`, so `Traversal.cancelDive` refuses): its review's F1 -- the
   * adaptation's scope under a flinch (OT.R67), for the owner to overturn.
   */
  oneShotOnTop: (() => boolean) | null = null;
  /**
   * C112's fold #1 (research 391 s14.9, `CAN_PITCH_TOP_READING`; reading, pending review): the CLIP of the one-shot its
   * owner holds on top of the body's stack on the command run now, by name, or null -- the flinch's slot (the flinch's own
   * clip, or a door's push over it) or the hand's still reload's or after-shot's clip on its life: the page's walk
   * (`./walk` `oneShotTopClip`) and the room (`room.ts` `watchMoves`) from their own records, on the same command
   * `oneShotOnTop` asks (a re-run's included). Read by CanPitch's top alone (`pitchTop`): the last node's motion flag
   * (D4:L486133-486134), so WHICH clip, not whether one -- the pump and the guard hits are not flagged and twist. Null:
   * none named (a mover nobody tells: the top falls to the walker's own, as before).
   */
  oneShotClip: (() => string | null) | null = null;
  /**
   * The door-open body hold (research 92 section 2, "The body under the door clip"; reading, pending review): a door
   * program's push on top of the body's stack on the command the mover runs now, or null -- the window its owner keeps
   * (`room.ts` `watchMoves` from `doorMotion`; `./walk` `pushedTop` from `setFlinchPose`), the same slot `oneShotOnTop`
   * reads (`[start, until)`, not under the fall). While one stands and this command's stick does not cut it, the step
   * moves the body by the clip's root alone (`PUSHED_CLIPS`; `FUN_00550ef0` D:L418171-418203, `FUN_0028c250`
   * D:L438910). Null: never (a mover nobody tells walks under it, as before).
   */
  pushedOnTop: (() => PushedTop | null) | null = null;
  /**
   * LATER 711 (research 426; reading, pending review): the other SEALs' bodies this body is slid against
   * (`./pushApart` `contactSlide`, `FUN_0054f7e0`'s contact slide, online and offline alike) -- the room's other live
   * seats, the page's other players. Null: none (a mover nobody tells walks through bodies, as before).
   */
  bodies: (() => readonly OtherBody[]) | null = null;
  /**
   * LATER 711 step (2), not built: the muzzle push of a local human's body (the controller's vtable `+0x2c`, research
   * 426 s3), set as `weaponLineCast` is -- a person's seat on, an AI seat off. Read by nothing until the muzzle's reach
   * is measured (`PUSH_APART_MUZZLE_REACH_READING`, research 426 s8).
   */
  bodyPush = false;
  /** LATER 711: this body's controller is an AI's (`+0x30`; the room's CPU seats): two AI bodies slide on 0.65 of the radii. */
  bodyAi = false;
  /**
   * The delta review's G1 (R0004-GATES row 3; `./pushApart` `PUSH_APART_FLOOR_TICK_BRIDGE_READING`): how long the moves
   * handed to this walker span, in seconds, for the body-push floor -- set by a caller that moves the body a whole game
   * frame at a time outside `tick` (match `hostageFollow.ts`: its `step` and `physics` set their `dt`); null, the walker's
   * own tick (`clocked`, its `tick`'s `dt`; `TICK` before the first).
   */
  moveSpan: number | null = null;
  /**
   * C89-1 (research 426 s11.2c; reading, pending review): the door's push whose root supplies the move now -- set by
   * `step60`'s door-hold branch around its `slideOrMove`, null otherwise. On top of whatever plays (`FUN_00588bc0`,
   * D:L487256-487260; research 92 s2), so it is the action on top the body push reads (`pushApart`; r0004's flag tests
   * the top's type, `FUN_00554730` D4:L456059-456064 through `FUN_0057d220` D4:L478058-478065), not the stance
   * transition it covers.
   */
  private pushedMove_: PushedClip | null = null;
  /**
   * LATER 2451 (research 215 s8.5; reading, pending review; captured on r0004, MP51, 3 of 3): a prone press under the launcher's
   * set never puts him prone. The request reads 2 and the posture stays 1; that set holds no prone row, which is our reading
   * of why, not traced. The step that writes the request to crouch under the set is the standing one alone
   * (`LAUNCHER_CROUCH_KEPT_READING`), so what becomes of the 2 in a crouched body is not read. Here the press is dropped at once.
   */
  static readonly LAUNCHER_PRONE_PRESS_READING = 'refused: the body stays crouched';
  /**
   * LATER 2451 (research 215 s8.5; reading, pending review): under the launcher's set the STANDING body's step writes the
   * request to crouch on every frame it runs (r0004 `FUN_0058bba0` D4:L485515-485516, called for posture 0 alone,
   * D4:L485827; r0001 D:L444853-444855), so a body left standing with the launcher up -- a get-up's end -- crouches as soon as
   * nothing else owns it. Captured on r0004 after a knockdown (2 of 2): the request, then the posture one game frame later.
   * Here it is the next command, up to a game frame early.
   * NOT READ: a PRONE body under the set. Neither the prone step (`FUN_00589bc0`) nor the crouched one (`FUN_0058a290`) has
   * that write, and no captured raise began prone; here he crouches as a standing one does, the port's choice.
   */
  static readonly LAUNCHER_CROUCH_KEPT_READING = 'crouched again when the body is free';
  /**
   * LATER 504's re-look (F3): under the set a stand press pops every clip above the base (`FUN_00581dc0` D:L442650) --
   * the raise or the still lower's clip, the launcher's reload -- and under a low ceiling `FUN_00552ec0` resets the
   * request (D:L419011); the port's `retryStance` drops the request and cuts nothing. Settled by porting the pop (which
   * clips a player's stand press can find above the base under the set) or a capture of a stand press mid-raise.
   */
  static readonly LAUNCHER_STAND_PRESS_POP_READING = "not ported: a stand press under the launcher's set cuts no clip";
  /** LATER 504: the launcher's set as `followLauncherSet` last saw it. */
  private launcherSet_ = false;

  /**
   * LATER 504: the set's end stands the mover at once (`launcherSetOn`). R4P-247 (reading, pending review; QL55B-PC2
   * captured the timing x2): the set's start kneels it when the raise is POPPED, not at once. The raise binds the set's
   * base (0x12, state 1) and pushes its clip; a push writes no posture, and every pop writes the posture of the blend it
   * uncovers -- PopBlend (r0001 `FUN_0028da00` D:L135104) through BodySetState (r0004 0x58fcb0, r0001 `FUN_0058a6b0`
   * D:L446812-446825); seat-kill's fresh review, the mechanism review (agent/spc-atlas). So the crouch lands where the
   * raise comes off (`endBody`): its own end on raised + `playedOutCommand`, one before `launcherBaseCommand`, 41 game
   * frames after the set binds -- or a knock, a dance or the air taking it off first. So with a forward raise on the mover the latch flips here
   * (WEAPON-LINE reads it) and the crouch waits; with none (a body past its raise) it kneels at once, as before.
   */
  private followLauncherSet(): void {
    const on = this.launcherSetOn?.() === true;
    if (on === this.launcherSet_) {
      // LAUNCHER_CROUCH_KEPT_READING.
      if (on && this.stance_ !== 'crouch' && !this.dead_ && !this.inAir && !this.bodyRefuses('crouch') && this.oneShotOnTop?.() !== true && !this.diveCurrent()) this.stance = 'crouch';
      return;
    }
    this.launcherSet_ = on;
    if (this.dead_) return;
    if (on && this.raisingLauncher()) return;                      // R4P-247: kneels at the raise's pop (`endAction`)
    this.stance = on ? 'crouch' : 'stand';
  }

  /** R4P-247: a forward launcher raise (`Rifle -> Launcher` / `Pistol -> Launcher`, not the still lower) is the action. */
  private raisingLauncher(): boolean {
    const a = this.action_;
    return !!a && (a.name === 'rifleToLauncher' || a.name === 'pistolToLauncher') && !a.reversed;
  }

  /**
   * `FUN_00552d60` (D:L418867-418908): the pending stance asked of `FUN_00552ec0` -- taken (`applyStance`), kept (the
   * body owned; a crouch an obstacle refuses with the rifle up) or forgotten (no headroom; any other refusal by an
   * obstacle, `STANCE_REFUSED_REQUEST_READING`). Never for a dead SEAL (`FUN_00551ec0` D:L418606-418611 skips
   * it in state 8). The water's rewrite (`FUN_00581660` / `FUN_00581990` write `actor+0x374` to the stance they fall
   * back to, D:L442436-442560) is `TickDriver.stanceFor`'s, asked once the body is free.
   */
  /**
   * LATER 414 (research 87 1.13's cases): the stance word's one-time bit, `actor+0x105f` bit 0 -- raised where the original
   * raises it: the body's making (`FUN_00553ea0` D:L419779: a spawn's word), a stance taken (`applyStance`, `FUN_00552d60`
   * once `FUN_00552ec0` accepts), and `markStanceTaken`'s callers; not by a motion's own stance writes (`stance`'s setter:
   * a climb's state 0 and its pop, a ladder's push, the dive's start). Read and cleared once by the HUD
   * (`takeStanceTaken`, `FUN_00582500` D:L442890-442900). The forced-stance writers the 1.13 row lists beside these are
   * not mapped to the port's paths (a named gap).
   */
  private stanceTaken_ = true;
  /**
   * R4P-104: the traversal's dive ended off an edge with the walker in the air (`traversal.ts`, the dive's end): the
   * landing it falls to is the dive's (`Landing.dived`; r0004 0x5b5ce4-0x5b5cfc, the dive's clip in play at the contact).
   */
  markDiveFall(): void {
    if (this.inAir) this.diveFall_ = true;
  }

  /** LATER 414: raise the stance word's bit (a take the motion code makes itself: the dive's prone, once it is down). */
  markStanceTaken(): void {
    this.stanceTaken_ = true;
  }
  /** LATER 414: whether the stance word's bit was raised since the last read, clearing it (`FUN_00582500`). */
  takeStanceTaken(): boolean {
    const t = this.stanceTaken_;
    this.stanceTaken_ = false;
    return t;
  }

  private retryStance(): void {
    const want = this.pending_;
    if (this.dead_) return;
    // R0004-MOVER row 1 (`OBSTACLE_SLOT_CROUCH_KEEP_READING`): r0004's applier asks the gate every frame, pending or not
    // (r0004:0x00557f20 D4:L457579), and the gate's outer refusal -- a top that is neither looped nor a stance
    // transition -- clears the obstacle slot before anything else (D4:L457634-457636; r0001 returned 0 there).
    if (this.obstacle_ !== null) {
      const owner = this.bodyOwner();
      if ((owner !== null && owner.family !== 'transition') || this.oneShotOnTop?.() === true) this.obstacle_ = null;
    }
    if (want === null) return;
    if (want === this.stance_) { this.pending_ = null; return; }
    // LATER 504: under the launcher's set a stand from crouch resolves no row (`FUN_00581c10`'s "Walk" / "Stand -> Crouch",
    // D:L442635-442640, absent from the set; `FUN_00588bc0` pushes nothing, D:L446078-446080): the crouch stays. The press's
    // pop of the clips above the base is not ported (`LAUNCHER_STAND_PRESS_POP_READING`).
    // A prone press moves him no more (`LAUNCHER_PRONE_PRESS_READING`).
    if (want !== 'crouch' && this.launcherSet_ && this.launcherSetOn?.() === true) { this.pending_ = null; return; }
    if (this.bodyRefuses(want)) return;                          // FUN_00552ec0 D:L418927-418930: owned, kept
    if (this.oneShotOnTop?.() === true) return;                  // LATER 512c: the flinch's or a door's one-shot on top, kept
    // LATER 1816: the dive's one-shot owns the body in the air too (its gate, D:L418927-418930; MOVE-2 S3), kept till it ends
    // on the floor (`DIVE_AIR_END_READING`, `Traversal.diveTick`) -- on the floor the dive has the tick and this is not
    // asked.
    if (this.diveCurrent()) return;
    const stance = this.driver?.stanceFor?.(this, want) ?? want;
    if (stance === this.stance_) { this.pending_ = null; return; }
    const gate = this.placeGate(this.stance_, stance, true);     // the applier's ask: it writes the obstacle slot
    if (gate === 'kept') return;                                 // a crouch refused, the rifle up: actor+0x374 untouched, asked again (D4:L457714)
    this.pending_ = null;                                        // taken, or written back: no headroom (D:L418991, D:L419011), an obstacle (D4:L457675, D4:L457711)
    if (gate === 'open') this.applyStance(stance);
  }

  /** The stance taken (`FUN_00552d60`'s dispatch, D:L418877-418905): the word now, the transition clip on the floor. */
  private applyStance(stance: Stance): void {
    const from = this.stance_;
    this.stance = stance;
    this.stanceTaken_ = true;                                    // LATER 414: a stance taken raises the word's bit
    // MOVE-2 (SEPARATE only, OT.R93; research 80 section 6g): a press the gate took under a held stance transition
    // (`bodyRefuses`: the clip refuses only its one target, D:L418932, D:L418953, D:L418995) -- the handler pops the
    // stack (`FUN_00581dc0` / `FUN_00581660` / `FUN_00581990`) and picks from the old stance word (`+0x174`), as from a
    // free body: standToProne reversed from its end (C1b, S6), crouchToProne forward from 0 (C1c) -- and stand <-> crouch
    // by the held clip's 3D root speed at the press (`STANCE_MOVING`, `heldClipSpeed`; HS-064 part 3): over 10 no clip
    // (C1a, the middle of the drop), else the whole `standToCrouch`, backwards from its end to stand.
    const held = this.action_;
    const cancel = this.stanceSeparate && !this.inAir && held !== null && ACTION_FAMILY[held.name] === 'transition';
    const clipSpeed = cancel ? this.heldClipSpeed(held) : null;  // before the pop: the last tick's velocity
    if (cancel) this.endBody('replaced');
    if (this.inAir || (this.action_ && this.action_.name !== 'fall')) return;
    const moving = (cancel ? clipSpeed ?? Infinity : Math.hypot(this.state.vx, this.state.vz)) > STANCE_MOVING;
    const pair = (a: Stance, b: Stance): boolean => (from === a && stance === b) || (from === b && stance === a);
    let name: MoverActionName;
    if (pair('stand', 'crouch')) { if (moving) return; name = 'standToCrouch'; }
    else if (pair('crouch', 'prone')) name = 'crouchToProne';
    else name = 'standToProne';
    const reversed = stance !== 'prone' && !(from === 'stand' && stance === 'crouch');
    this.start(name, ACTION_SECONDS[name], reversed);
    // SEP-POP: the original's pushes leave the velocity (`FUN_005817d0` D:L442494-442518, `FUN_00581c10`
    // D:L442622-442641, `FUN_00581540` D:L442407-442431 write none) -- in every mode and for the bots since the main controller's reading
    // of H392 (redotcom-67, 2026-11-14: a push's velocity is movement; the owner confirmed it, 2026-11-14T04:30Z); COMBINED and a bot's
    // mover zeroed it before. The clip's root carries the body from the next tick on (`step60`'s held branch) or the
    // cut's ground state does.
  }

  /**
   * HS-064 part 3: the 3D speed of a held action's root, units a second, at the clock the last tick left -- the `+0x2c` that
   * tick wrote (`rootVelocityAt`). Null without the clip's root keys (no clips loaded): not known, and the press cuts, the
   * port's before it.
   */
  private heldClipSpeed(a: MoverAction): number | null {
    const name = a.name as keyof typeof ACTION_CLIPS;
    const v = this.rootVelocityAt(this.actionRoots?.get(SEAL_ANIMS[name]), ACTION_CLIPS[name], a.t, a.reversed, true);
    return v && Math.hypot(v[0], v[1], v[2]);
  }

  /**
   * PAR-19 (research 251 section 2): `FUN_00552ec0`'s answer for `to` asked of the body now (`StanceGate`) -- the body's
   * owner first (`effectiveAction`), then the place's gates (`stanceRefused`). The water's fallback is not asked
   * (`TickDriver.stanceFor`, at the request's turn).
   */
  stanceGate(to: Stance): StanceGate {
    if (to === this.stance_) return 'same';
    if (this.bodyRefuses(to) || this.oneShotOnTop?.() === true) return 'owned';   // LATER 512c review F1: the flinch's slot too
    return this.placeGate(this.stance_, to);
  }

  /**
   * OT.R67 (`./stanceButton` `PRONE_POP_ADAPTATION`; no original -- the owner's word makes it the default, MISSION
   * OT.R67): the prone-pop's stand. From prone -- settled, or the forward drop into it under way (`standToProne`,
   * `crouchToProne` played forward: the press that went down) -- the stance word and the posture are stand's at once (the
   * `stance` setter, as a taken stand's are in `applyStance`: the hull, the headroom and the hit volumes change when they
   * would), with no get-up clip and so no mover hold; the drop under way comes off `replaced` (`onActionEnd` hears it).
   * The place's gate is the press's: headroom to the feet + 19 (`placeGate`, D:L419007) -- the drop's own refusal of a
   * stand (`TRANSITION_REFUSES`, D:L418995) is the one gate it passes over. From settled prone the velocity is zeroed as
   * main's get-up zeroed it (the adaptation's own since H392's push keeps the velocity); a drop's is left as the clip had
   * it. `'refused'` (nothing changed):
   * dead, in the air, or no headroom. Null, no pop: not prone, or the body owned by anything but the drop (a hit, a hold,
   * the dance, a move's clip), or the flinch's slot on top (`oneShotOnTop`, LATER 512c review F1), or the drop with a hold under it (the original's refusal, `TRANSITION_REFUSES`
   * D:L418995, holds the stand until the drop and the hold end) -- the press is then the ordinary one.
   */
  popStand(): PopOutcome {
    if (this.dead_ || this.inAir) return 'refused';
    if (this.stance_ !== 'prone') return null;
    if (this.oneShotOnTop?.() === true) return null;             // LATER 512c review F1: the flinch's slot owns the body, as a hit does
    const a = this.action_;
    const drop = a !== null && (a.name === 'standToProne' || a.name === 'crouchToProne') && !a.reversed;
    if (drop && this.hold_ !== null) return null;
    if (a !== null ? !drop : this.bodyOwner() !== null) return null;
    if (this.placeGate('prone', 'stand') !== 'open') return 'refused';
    if (drop) this.endBody('replaced');
    else { this.state.vx = 0; this.state.vz = 0; }
    this.stance = 'stand';
    return drop ? 'drop' : 'prone';
  }

  /**
   * The outer gate and the transition's own refusal (`FUN_00552ec0` D:L418927-418930, D:L418932, D:L418953,
   * D:L418995): true when the body's owner keeps a request for `to` waiting -- any full-body one-shot but a stance
   * transition (`FUN_00588080`, D:L445716-445734: types 0x11, 0x13, 0x19 only), and a transition for the one target it
   * does not share. An overlay never refuses (the moving reload, the moving swap: the top is the looped locomotion).
   */
  private bodyRefuses(to: Stance): boolean {
    const body = this.bodyOwner();
    if (body === null) return false;
    if (body.family !== 'transition') return true;
    return TRANSITION_REFUSES[body.name as keyof typeof TRANSITION_REFUSES] === to;
  }

  /**
   * The place's gates (`stanceRefused`'s, in the gate's order: `r0004:0x00558080`, r0001 `FUN_00552ec0`) with what each
   * does to the request. R0004-MOVER row 4 (`STANCE_REFUSED_REQUEST_READING`): an obstacle's refusal of a prone, and of
   * a crouch with the rifle fully down, writes it back to the stance (`reset`: D4:L457673-457677, D4:L457709-457713;
   * r0001 left it, D:L418935-418940, D:L418958-418966); a crouch refused with the rifle up leaves it (`kept`,
   * D4:L457714); no headroom forgets it in both builds (`reset`: D:L418987-418991, D:L419007-419011).
   */
  private placeGate(from: Stance, to: Stance, applier = false): StanceGate {
    if (to === from) return 'same';
    if (to === 'prone') {
      if (!this.proneRefused(applier)) return 'open';
      // R0004-MOVER row 1: a prone refused clears the obstacle slot (r0004 D4:L457674-457677; r0001 D:L418935-418940);
      // row 4: and the request is written back to the stance first (D4:L457675).
      if (applier) this.obstacle_ = null;
      return 'reset';
    }
    if (to === 'crouch') {
      if (this.crouchRefused(from, applier)) {
        // R0004-MOVER row 1 (`OBSTACLE_SLOT_CROUCH_KEEP_READING`): r0004 clears the slot when the raise envelope reads
        // exactly 0, the rifle fully down (D4:L457707-457714); with the rifle up it stands, and the builder pushes off it.
        // Row 4: the same branch writes the request back (D4:L457711); with the rifle up the request stands too.
        if (this.footPlant.raiseWeight() !== 0) return 'kept';
        if (applier) this.obstacle_ = null;
        return 'reset';
      }
      return from === 'prone' && !this.headroom('crouch') ? 'reset' : 'open';
    }
    return this.headroom('stand') ? 'open' : 'reset';
  }

  /**
   * PAR-19 (research 251 section 1): the full-body one-shot on top of the stack (`BodyOwner`), or null while a looped
   * state owns the body (`FUN_005551a0(top+0x28, 0x40)`, the idles and the locomotion): the walk's action, else the
   * kit's hold, else the victory dance (PARITY-1 close: `victory`), else a traversal's own clip on top
   * (`TickDriver.topOneShot`, the peek's lean clip). Every walk action and hold clip is a one-shot on the disc
   * (`motion.rdr` `looped` 0), and so is every dance (research 303 section 2).
   */
  bodyOwner(): BodyOwner | null {
    const a = this.action_;
    if (a) return { source: 'action', name: a.name, family: ACTION_FAMILY[a.name], serial: a.serial };
    const h = this.hold_;
    if (h) return { source: 'hold', name: h.clip, family: holdFamily(h.clip), serial: this.holdStarts_ };
    if (this.dance_) return { source: 'victory', name: 'victory', family: 'victory', serial: this.danceStarts_ };
    if (this.driver?.topOneShot?.(this)) return { source: 'move', name: 'move', family: 'move', serial: 0 };
    return null;
  }

  /** PAR-19: the overlay riding the locomotion (`OverlayOwner`): the moving swap, or null. */
  overlayOwner(): OverlayOwner | null {
    const o = this.overlay_;
    return o ? { clip: o.clip, family: 'swap', serial: o.serial } : null;
  }

  /**
   * PAR-19 (ruling PAR.R2; research 251 section 1): the effective action now (`EffectiveAction`) -- the one answer
   * every interruption check asks.
   */
  effectiveAction(): EffectiveAction {
    return { body: this.bodyOwner(), overlay: this.overlayOwner(), pendingStance: this.pending_, lastEnd: this.lastEnd_ };
  }

  /**
   * PAR-19 (research 251 section 3): a weapon swap owns the actor -- `FUN_005a7980(actor, 1)` (D:L462471-462506): the
   * full-body swap on top (0x35-0x37) or the moving swap on the second channel (`actor+0x1e4`'s `DAT_003dec68`,
   * D:L462488-462501). The dive (`FUN_00584b00` D:L443995-444001) and the swap's own gate (`swapRefused`) ask it. Not
   * the moving reload's overlay: that one rides the looped top and the dive takes it (research 230 section 1.1).
   * PAR-84 (research 230 section 5.2.10): nor only the firearm's -- the launcher's raise and still lower on top
   * (`DAT_003df0e0` / `DAT_003df0e8`, D:L462484-462491) answer too; they are no firearm swap (`swapProgress`,
   * `completeSwap` and `../remotePlayers` `remoteSwap` name the three swaps alone).
   */
  swapping(): boolean {
    const a = this.action_?.name;
    return a === 'swapStand' || a === 'swapCrouch' || a === 'swapProne' || a === 'rifleToLauncher' || a === 'pistolToLauncher'
      || this.overlay_?.clip === SEAL_ANIMS.swapMoving;
  }

  /**
   * PAR-19 (research 251 section 4): hears every end of a body owner or the overlay (`ActionEnd`), at the tick it comes
   * off; returns the unsubscribe. The page's clocks that outlive the mover's (a reload's lock and pose, a throw's pose
   * and busy tail) end on it rather than on a clock of their own.
   */
  onActionEnd(listener: (end: ActionEnd) => void): () => void {
    this.endListeners.add(listener);
    return () => { this.endListeners.delete(listener); };
  }

  /**
   * The action on the stack comes off for `reason` (`ActionEnd`), heard by `onActionEnd` -- and the victory dance with it
   * (PARITY-1 close): what takes the body (`start`'s action, `setAirborne`, a knock's fall, the take-off) takes it from
   * the dance too.
   */
  private endBody(reason: ActionEndReason): void {
    const a = this.action_;
    const raise = this.raisingLauncher();                           // R4P-247: a forward launcher raise coming off now
    if (a) {
      this.action_ = null;
      this.emitEnd({ body: { source: 'action', name: a.name, family: ACTION_FAMILY[a.name], serial: a.serial }, overlay: null, reason });
    }
    this.endVictory(reason);
    // R4P-247: EVERY pop writes the posture of the blend it uncovers (r0004's PopBlend -> BodySetState 0x58fcb0; r0001
    // FUN_0028da00 D:L135104 -> FUN_0058a6b0 D:L446812-446825): a forward raise coming off ANY way -- its end, a knock,
    // a dance, the air -- under the launcher's set uncovers the set's Crouch row (posture 1), so the body kneels here.
    if (raise && this.launcherSet_ && !this.dead_) this.stance = 'crouch';
  }

  /** The victory dance comes off for `reason` (`ActionEnd`): `stopped` its owner's, else the body's reasons. */
  private endVictory(reason: ActionEndReason): void {
    if (!this.dance_) return;
    this.dance_ = null;
    this.emitEnd({ body: { source: 'victory', name: 'victory', family: 'victory', serial: this.danceStarts_ }, overlay: null, reason });
  }

  /** The kit's hold comes off for `reason`. */
  private endHold(reason: ActionEndReason): void {
    const h = this.hold_;
    if (!h) return;
    this.hold_ = null;
    this.emitEnd({ body: { source: 'hold', name: h.clip, family: holdFamily(h.clip), serial: this.holdStarts_ }, overlay: null, reason });
  }

  /** The overlay comes off for `reason`. */
  private endOverlay(reason: ActionEndReason): void {
    const o = this.overlay_;
    if (!o) return;
    this.overlay_ = null;
    this.emitEnd({ body: null, overlay: { clip: o.clip, family: 'swap', serial: o.serial }, reason });
  }

  private emitEnd(end: ActionEnd): void {
    this.lastEnd_ = end;
    for (const f of [...this.endListeners]) f(end);
  }

  /**
   * `FUN_00552ec0`'s gates (D:L418914-419016; PF-15, research 217 §1), asked of a change from `from` to `to`: prone from
   * stand or crouch, an obstacle near (`proneRefused`, D:L418935-418940); crouch from stand or prone, an obstacle near
   * (`crouchRefused`, D:L418952-418966) and from prone no headroom to the feet + 12 (`FUN_0057efe0(actor, 1)`,
   * D:L418987); stand from crouch or prone, no headroom to the feet + 19 (`FUN_0057efe0(actor, 0)`, D:L419007). The
   * press's dive asks none of them (`FUN_00594cf0` D:L453386-453390 runs `FUN_0057e540` itself; `./net/moverSim`).
   */
  stanceRefused(from: Stance, to: Stance): boolean {
    if (to === from) return false;
    if (to === 'prone') return this.proneRefused();
    if (to === 'crouch') return this.crouchRefused(from) || (from === 'prone' && !this.headroom('crouch'));
    return !this.headroom('stand');
  }

  /** `FUN_0054d620` for the prone gate (`PRONE_GATE_READING`): an obstacle 11.2 ahead or 8.0 behind at the feet + 3.25. */
  proneRefused(store = false): boolean {
    const g = PRONE_GATE_READING;
    return this.obstacleNear(g.ahead, g.behind, SEAL_TUNING.stepHeight * g.lift, store);
  }

  /**
   * `FUN_0054d620` for the crouch gate (`CROUCH_GATE_READING`): an obstacle within the firepoint's reach x 1.2 ahead
   * (from prone, + 0.5) or 7.0 behind at the feet + 7.8. Nothing from crouch (the gate runs from stand or prone only).
   */
  crouchRefused(from: Stance = this.stance_, store = false): boolean {
    if (from === 'crouch') return false;
    const g = CROUCH_GATE_READING;
    // LATER 1578 (`CROUCH_GATE_CACHE_READING`): with the rifle up or on its way the reach is the CACHED firepoint's level
    // length (`+0x14b0`, `+0x14b8`; D4:L457701-457707); fully down, or for a body that keeps no cache, the rifle-down measure.
    const cache = (this.crouchReachHold ?? CROUCH_GATE_CACHE_READING) === 'cached' && this.weaponLineCast && this.footPlant.raiseWeight() > 0
      ? this.weaponCacheNow() : null;
    const reach = cache !== null ? Math.hypot(cache.fire[0], cache.fire[2]) : null;
    const ahead = from === 'prone' ? (reach ?? CROUCH_GATE_REACH_READING.prone) + g.pronePad : (reach ?? CROUCH_GATE_REACH_READING.stand) * g.scale;
    return this.obstacleNear(ahead, g.behind, SEAL_TUNING.stepHeight * g.lift, store);
  }

  /**
   * `FUN_0054d620(ahead, behind, lift)` (D:L416194-416363): two level segments from the feet + `lift`, `ahead` along the
   * facing (the actor matrix's row +0x20 negated) and `behind` against it, cast together by `FUN_005ab590` (D:L464473);
   * true when either meets a wall.
   *
   * R0004-MOVER row 1 (research 391 section 8.2; reading, pending review): `store` -- the applier's ask (`retryStance`;
   * a query stores nothing). The caster hands the AHEAD segment's hit, or none, to SetObstacleHit (r0004:0x00552410
   * D4:L454944-454945; r0001 D:L416351-416352): the obstacle slot takes its point and normal when the face is steeper
   * than `max_slope` (`obstacleKept`), and is cleared by no hit or a flatter one. The answer is unchanged by that: a
   * flatter face still refuses the stance (D4:L454946-454950).
   *
   * Both segments meet a face only from its front (Codex C59 (1), row 1's second reader's F4; reading, pending review):
   * the cast's batched query (`r0004:0x002f0c00`) tests each collider through `r0004:0x002eff40`, which for a segment
   * record (type 2, D4:L195737) sets the side word 0x20 on a collider whose `+0x80` bit 1 is clear -- every hull's --
   * before the polygon test (D4:L195766-195774; the single query's `r0004:0x002ef7a0` the same, D4:L195322-195327), and
   * under 0x20 only a segment that starts in front of the polygon's own normal and ends behind it hits (research 281
   * s4.3, micro 288-333). So a face met from behind refuses nothing and is never stored, and the stored normal is the
   * polygon's own, which faces the segment's start by that test: `segmentHits(.., true)`, the hull's one-sided crossing
   * the walk's segment body and the overhead casts already ask. [The port's nearest front hit stands for the first
   * passing hit of the original's list (`r0004:0x005b1220`, D4:L505538-505628, takes the first hit its material filter
   * passes -- its "nearer" test compares a sum of squares with 0, D4:L505602, and never holds; the list's order is the hull query's,
   * unread); a two-sided collider (`+0x80` bit 1: a SEAL's body, D:L419731) is not in the port's grid.]
   */
  private obstacleNear(ahead: number, behind: number, lift: number, store = false): boolean {
    const s = this.state;
    const yaw = (s.yaw * Math.PI) / 180, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const p: [number, number, number] = [s.x, s.y + lift, s.z];
    const a: [number, number, number] = [p[0] + fx * ahead, p[1], p[2] + fz * ahead];
    const b: [number, number, number] = [p[0] - fx * behind, p[1], p[2] - fz * behind];
    const front = segmentHits(this.grid, p, a, stanceGateMeets, ALL_LAYERS, true)[0] ?? null;
    if (store && !this.obstacleResolved_) {                      // C67 (3): not again in a frame whose resolve cleared it
      this.obstacle_ = null;
      if (front !== null) {
        const [hx, hy, hz] = front.point;
        const [nx, ny, nz] = front.normal;
        // `+ 0`: a signed zero stored as zero
        if (obstacleKept(ny)) this.obstacle_ = { x: hx, y: hy, z: hz, nx: nx + 0, ny: ny + 0, nz: nz + 0 };
      }
    }
    return front !== null || segmentHits(this.grid, p, b, stanceGateMeets, ALL_LAYERS, true).length > 0;
  }

  /**
   * R0004-MOVER row 2 (e) (`PRONE_STEP_DOWN_READING`): the take at a walked frame's end -- `from` the frame's start (the
   * feet the actor still holds at the take, the last take's snap; `+0x1c`, `+0x2e4`), `floorY` the floor the frame end
   * took, its own height. A body that is not prone has its record cleared (D4:L508340-508341). Prone, with that floor
   * more than `margin` under the frame's start (D4:L497327-497332): the walk-off probe's one segment, `lower` under the
   * start, from the start plus the frame's move after the walls (`+0xf44`, D4:L453834-453836; made `still` long when its
   * square is under `stillSquare`) to there plus `scale` x it (D4:L454758-454770), through GetIntersect's one hit
   * (`walkOffHit`); a hit steeper than `max_slope` is the record, a flatter one clears it (D4:L508562), a miss leaves it
   * (D4:L454778).
   */
  private stepDownProbe(from: readonly [number, number, number], floorY: number | null): void {
    // The take clears the record for any stance word but prone (`r0004:0x005b6200` D4:L508340-508341, +0x174 != 2); a
    // death writes 8 there (research 368 s0), so a corpse -- which keeps the port's prone stance -- is cleared too.
    if (this.stance_ !== 'prone' || this.dead_) { this.setFloorContact(null); return; }
    const s = this.state, R = PRONE_STEP_DOWN_READING;
    if (floorY === null || !(floorY + R.margin < from[1])) return;
    let vx = s.x - from[0], vz = s.z - from[2];
    const square = vx * vx + vz * vz;
    if (square < R.stillSquare) {
      if (square === 0) return;                                  // a zero move stays zero (D4:L228423): nothing to cast
      const length = Math.sqrt(square);
      vx = (vx / length) * R.still; vz = (vz / length) * R.still;
    }
    const y = from[1] - R.lower;
    const ax = from[0] + vx, az = from[2] + vz;
    const hit = this.walkOffHit([ax, y, az], [ax + R.scale * vx, y, az + R.scale * vz]);
    if (!hit) return;
    const [nx, ny, nz] = hit.normal;
    // `+ 0`: a signed zero stored as zero
    this.setFloorContact(obstacleKept(ny) ? { x: hit.point[0], y: hit.point[1], z: hit.point[2], nx: nx + 0, ny: ny + 0, nz: nz + 0 } : null);
  }

  /**
   * R0004-MOVER row 2 (e): the floor contact's push on a ground tick's displacement, as the builder makes it before
   * the obstacle slot's (D4:L455172-455210): with the record set, the frame's push from the feet as the frame's
   * displacement would leave them (D4:L455177) -- the distance `max(7, abs(8 x the back axis . n))` prone
   * (D4:L455180-455201; the back axis taken level from the yaw, as the steep floor's push takes it), else 6
   * (D4:L455208; `STEEP_FLOOR_CONTACT_PRONE_READING`, `STEEP_FLOOR_CONTACT_READING`) -- made on the frame's first tick,
   * each tick of the frame raising its move to its share (`FLOOR_CONTACT_PUSH_TICKS_READING`). A share is spent on
   * its own frame's ticks, in their order, once: a tick numbered outside the frame or out of turn finds it gone. The
   * velocity is left alone: the push is a displacement (LATER 833).
   */
  private floorContactPushed(dx: number, dz: number, dt: number): [number, number] {
    const n = this.commandSeq !== this.throttleSeq ? this.commandSeq : this.throttleTick + 1;   // `throttleFrames`'s number
    if (dt > 1.5 * TICK || this.startsGameFrame()) {
      this.floorFrame_ = null;
      const c = this.floorContact_;
      if (c !== null) {
        let ticks = 1;                                           // the frame's ticks, this one the first
        if (dt <= 1.5 * TICK) while (!throttleFrameEnds(n + ticks - 1) && ticks < 4) ticks++;
        const s = this.state, yaw = (s.yaw * Math.PI) / 180;
        const P = STEEP_FLOOR_CONTACT_PRONE_READING;
        const distance = this.stance_ === 'prone'
          ? Math.max(P.min, Math.abs(P.scale * (Math.sin(yaw) * c.nx + Math.cos(yaw) * c.nz)))
          : STEEP_FLOOR_CONTACT_READING.distance;
        const push = floorContactPush(c, [s.x + dx * ticks, s.y, s.z + dz * ticks], distance);
        if (push !== null) this.floorFrame_ = { px: push[0], pz: push[1], share: 1 / ticks, from: n, ticks, last: n - 1 };
      }
    }
    const f = this.floorFrame_;
    if (f === null) return [dx, dz];
    if (n !== f.last + 1 || n >= f.from + f.ticks) { this.floorFrame_ = null; return [dx, dz]; }
    f.last = n;
    return [obstacleMerge(dx, f.px * f.share)[0], obstacleMerge(dz, f.pz * f.share)[0]];
  }

  /**
   * R0004-MOVER row 1 (`OBSTACLE_SLOT_READING`, `OBSTACLE_PUSH_TICKS_READING`): the obstacle slot's push on a ground
   * tick's displacement (`dx`, `dz`), as the builder makes it after the walk's, the plant's and the floor contact's
   * (r0004:0x00552790 D4:L455116-455118, D4:L455171-455210, then D4:L455211-455224). The frame's push is made on the
   * frame's first tick from the feet as the frame's displacement would leave them; every tick of the frame raises its
   * move to its share. The velocity is left alone: the push is a displacement (`+0xf44` / `+0xf4c`), as the floor
   * contact's is (LATER 833). A push that changes the move drops the stored climb contact (D4:L454649-454651).
   *
   * Under the hold (`OBSTACLE_PUSH_READING` 'held'; Codex C59 (3), reading, pending review) the resolve still runs once a
   * frame and only its push is withheld: ResolveWallContact clears the slot at `t` >= 1.2 (D4:L454669-454671) and after a
   * push whose square is under 0.01 (D4:L454665-454667) whatever becomes of the displacement, so a face the feet are 12 u
   * or more from (a prone body's crouch reaches 15.09) is not left stored while nothing reads it to move the body.
   */
  private obstaclePushed(dx: number, dz: number, dt: number): [number, number] {
    if (dt > 1.5 * TICK || this.startsGameFrame()) {
      this.obstacleFrame_ = null;
      const o = this.obstacle_;
      if (o !== null) {
        let ticks = 1;                                           // the frame's ticks, this one the first
        if (dt <= 1.5 * TICK) {
          const n = this.commandSeq !== this.throttleSeq ? this.commandSeq : this.throttleTick + 1;   // `throttleFrames`'s number
          while (!throttleFrameEnds(n + ticks - 1) && ticks < 4) ticks++;
        }
        const s = this.state;
        const r = obstaclePush(o, [s.x + dx * ticks, s.y, s.z + dz * ticks]);
        if (r.push !== null && OBSTACLE_PUSH_READING === 'applied') this.obstacleFrame_ = { px: r.push[0], pz: r.push[2], share: 1 / ticks };
        if (r.clear) { this.obstacle_ = null; this.obstacleResolved_ = true; }   // C67 (3): clear to the frame's end
      }
    }
    const f = this.obstacleFrame_;
    if (f === null) return [dx, dz];
    const [mx, cx] = obstacleMerge(dx, f.px * f.share), [mz, cz] = obstacleMerge(dz, f.pz * f.share);
    if (cx || cz) this.contact_ = null;
    return [mx, mz];
  }

  /**
   * LATER 1578 (`WEAPON_LINE_PUSH_READING`, `WEAPON_LINE_PUSH_TICKS_READING`): the weapon line's wall push on a ground
   * tick's displacement (`dx`, `dz`), as the builder makes it LAST, after the obstacle slot's (r0004:0x00552790
   * D4:L455211-455224, then D4:L455225-455284). HELD: the displacement is returned as handed, and nothing is read, cast
   * or kept. Applied (the seam, today): the frame's push is made on the frame's first tick and every tick of that frame
   * adds its share. The push is a displacement, never a velocity (`+0xf44`, as LATER 833 has the floor contact's), and
   * writes nothing else: neither function drops the stored contact (the obstacle slot's push does, D4:L454649-454651).
   */
  private weaponLinePushed(dx: number, dz: number, dt: number): [number, number] {
    if ((this.wallPushHold ?? WEAPON_LINE_PUSH_READING) !== 'applied') return [dx, dz];
    const whole = dt > 1.5 * TICK;
    const n = this.commandSeq !== this.throttleSeq ? this.commandSeq : this.throttleTick + 1;   // `throttleFrames`'s number
    const frame = whole ? -1 : gameFrameOf(n - 1);               // the same for every tick of one frame (the last ends it)
    if (whole || this.startsGameFrame()) {
      let ticks = 1;                                             // the frame's ticks, this one the first
      if (!whole) while (!throttleFrameEnds(n + ticks - 1) && ticks < 4) ticks++;
      const made = this.weaponLinePushOf([dx * ticks, 0, dz * ticks]);
      this.weaponPushFrame_ = made === null ? null : { px: made[0], pz: made[1], share: 1 / ticks, frame };
    }
    const f = this.weaponPushFrame_;
    if (f === null || f.frame !== frame) return [dx, dz];
    return [dx + f.px * f.share, dz + f.pz * f.share];
  }

  /**
   * LATER 1578: the frame's weapon-line push (x, z) on the frame's displacement `step`, or null with none -- the cast
   * (`weaponLine`: a body that casts at all, no slide speed, the nearest front hit of the hull that is neither
   * VOLUMETRIC nor LIQUID, D4:L455229-455270), the gates (`WEAPON_LINE_PUSH_GATES_READING`,
   * `WEAPON_LINE_PUSH_GRENADE_READING`) and the law (`./weaponLinePush`) on the points kept from the frame before
   * (`r0004:0x005e6c20` caches them after the resolve, D4:L456595); this frame's are kept for the next whatever the
   * gates answer, as the original caches them every frame. The first frame after a placing has none kept and reads its
   * own. The points are the pose's of the body's posture and its eased raise weight (`r0004:0x00287f10`), the law's
   * state the stance word's (`+0x174`); the weight the functions test is this frame's (D4:L454534, D4:L454387).
   */
  private weaponLinePushOf(step: [number, number, number]): [number, number] | null {
    if (!this.weaponLineCast) return null;                       // an AI's body, an escortee's: no line, no cache, no push
    const s = this.state;
    const nodes = this.weaponNodesNow();
    if (!nodes.aim || !nodes.fire) return null;                  // the mount's aimpoint or firepoint node null (D4:L454489, D4:L454365)
    const cache = this.weaponCacheNow();
    if (cache === null) return null;
    if (this.handGrenadeUp?.() === true) return null;            // `WEAPON_LINE_PUSH_GRENADE_READING`
    if (this.bodyOwner() !== null || this.oneShotOnTop?.() === true) return null;   // `WEAPON_LINE_PUSH_GATES_READING`
    const hit = this.weaponLine(step);
    if (hit === null) return null;
    const weight = easeF32(this.footPlant.raiseWeight());
    const out = weaponLinePush(step, [s.x, s.y, s.z], cache.aim, cache.fire, { point: hit.point, normal: hit.normal }, weight, this.stance_, MAX_SLOPE_COS);
    const px = out[0] - step[0], pz = out[2] - step[2];          // y made by the law, applied to nothing (the feet follow the floor)
    return px !== 0 || pz !== 0 ? [px, pz] : null;
  }

  /**
   * LATER 1578 (`WEAPON_CACHE_READING`): whether the cache is kept for this walker now -- a reader of it on, and the
   * raise's weight over 0: both readers want the rifle up or on its way (the push half its weight, D4:L454534; the
   * crouch gate's cached reach any of it), so with the rifle fully down nothing is cast and nothing kept.
   */
  private weaponCacheOn(): boolean {
    return this.weaponLineCast && this.footPlant.raiseWeight() > 0
      && ((this.wallPushHold ?? WEAPON_LINE_PUSH_READING) === 'applied' || (this.crouchReachHold ?? CROUCH_GATE_CACHE_READING) === 'cached'
        || this.headLineOwner() === 'raised');
  }

  /**
   * LATER 1578: what `./weaponCache` reads of the walker now -- the feet, the look (the command's yaw and pitch), the
   * pose's stance and the state word, the raise's eased weight (`r0004:0x00287f10`), the hand and its model (the picked
   * mount's, `weaponPointsModel`), the gait (the cycle's mean at the ramped stick) and the aim's cast
   * (`WEAPON_CACHE_READING`); or null with no model in the hand.
   */
  private weaponCacheInput(): WeaponCacheInput | null {
    const model = this.weaponPointsModel();
    if (model === null) return null;
    const s = this.state;
    const launcher = this.launcherMountOn ? this.launcherMountOn() === true : this.launcherSet_;
    return {
      feet: [s.x, s.y, s.z], yawDeg: s.yaw, wallCos: MAX_SLOPE_COS,   // the slope the game runs with (Codex on C112, finding 3)
      pitchDeg: this.lookPitch !== null ? Math.max(-90, Math.min(90, this.lookPitch)) : s.pitch,   // `WEAPON_CACHE_LOOK_ADAPTATION`
      posture: this.posture, stanceWord: this.stance_ === 'prone' ? 2 : this.stance_ === 'crouch' ? 1 : 0,
      weight: easeF32(this.footPlant.raiseWeight()),
      hand: this.hand === 1 && !launcher ? 'pistol' : 'rifle', model, launcherSet: this.launcherSet_,
      pitchAllowed: canPitchOf({                                 // CanPitch `r0004:0x0058d060` (`CAN_PITCH_STATE_READING`)
        kind: (this.driver as (TickDriver & { state?(): { kind: string } }) | null)?.state?.()?.kind ?? 'none', dead: this.dead_,
        stanceWord: this.stance_ === 'prone' ? 2 : this.stance_ === 'crouch' ? 1 : 0, top: this.pitchTop(),
      }),
      // The gait is the GROUND STATE's (Codex on C112, finding 2): a tick the mover decided IDLE started no walk
      // (r0001 `FUN_00586570`, D:L444861-444869: both axes inside the band -- the raw stick is kept, the idle stands),
      // so the pose is the still one whatever the kept stick's length; moving, the cycle's mean at the ramped stick.
      gait: { stick: this.ground_.state === 'idle' ? 0 : Math.min(1, Math.hypot(s.stickForward, s.stickRight)), phase: null },
      cast: (from, to) => {
        const hits = segmentHits(this.grid, [from[0], from[1], from[2]], [to[0], to[1], to[2]], (p) => (surfaceWord(p) & (2 | (1 << 18))) === 2, ALL_LAYERS, true);
        for (const h of hits) {
          const material = surfaceMaterial(h.poly.material);
          if (!material.volumetric && !material.liquid) return { point: [h.point[0], h.point[1], h.point[2]], normal: [h.normal[0], h.normal[1], h.normal[2]] };
        }
        return null;
      },
    };
  }

  /**
   * LATER 1578: the cache as the frame before left it, or -- none kept yet, the raise's first frame -- the untwisted
   * points of the pose as it stands, made on the spot and NOT kept (the original's cache is written at the body's
   * making too, `r0004:0x005e6c20`'s second caller, so a frame's readers never find it empty). A read: nothing on the
   * walker changes, so a query of the stance gate (the page asks, the room does not) cannot part the two.
   * The cached POINTS only: whether the mount has its NODES now is `weaponNodesNow`, which the head line and the push
   * ask first and the crouch gate does not (research 391 section 11.14, the firepoint node).
   */
  private weaponCacheNow(): WeaponCacheState | null {
    if (this.weaponCache_ !== null) return this.weaponCache_;
    const i = this.weaponCacheInput();
    return i !== null ? seedWeaponCache(i) : null;
  }

  /**
   * LATER 1578 (`CAN_PITCH_TOP_READING`, research 391 s14.9): the clip of the last node of the stack's top as CanPitch
   * reads it (`FUN_0055a4a0(actor + 0x1c0)`, D4:L486117): the walk's action, the kit's hold, the one-shot its owner names
   * (`oneShotClip`: the flinch, a door's push, the still reload's or after-shot's clip; C112 fold #1), a door's push the
   * owner tells only as a hold (`pushedOnTop`), the dance, a traversal's clip, else the posture's ground play (`tiltTop`'s
   * last two).
   */
  private pitchTop(): string {
    if (this.action_) return actionClipOf(this.action_.name) ?? '';
    if (this.hold_) return this.hold_.clip;
    const cut = this.pushCutClip_;                               // C112 fold #2: the push this tick's cut popped is not the top
    const named = this.oneShotClip?.() ?? null;                  // C112 fold #1: the flinch, a door's push, the still clip
    if (named !== null && named !== cut) return named;
    const pushed = this.pushedOnTop?.() ?? null;
    if (pushed && pushed.clip !== cut) return pushed.clip;
    if (this.dance_) return this.dance_.clip;
    return this.tiltTop().clip;
  }

  /**
   * LATER 1578 (research 391 section 11.14, the firepoint node; reading, pending review): whether the body's picked
   * mount has its `aimpoint` and `firepoint` nodes NOW -- the original's `+0x14ac` / `+0x14bc`, looked up afresh at
   * every mount switch (r0001 `FUN_005a60d0` D:L461842-461845, `FUN_005a64c0` D:L462012-462015, `FUN_005a6b70`
   * D:L462087-462090, D:L462128-462131) -- apart from the cached points, which are written only through them: the
   * picked mount's model (`weaponPointsModel`; none on the empty mount) naming each point in the points table
   * (`./weaponPoints`; the RPG-7 names no firepoint). A read.
   */
  private weaponNodesNow(): { aim: boolean; fire: boolean } {
    const model = this.weaponPointsModel();
    const m = model !== null ? modelPointsOf(model) : null;
    return { aim: m !== null && m.aim !== null, fire: m !== null && m.fire !== null };
  }

  /**
   * LATER 1578 (`WEAPON_CACHE_READING`): the game frame's end -- this frame's pose, twisted, becomes the cache. With the
   * mount's aimpoint or firepoint node null the original writes no point (r0001 `FUN_005df450` D:L493880-493889 through
   * `FUN_005df930`, which writes nothing for a null node, D:L494057-494058; r0004 `FUN_005e6c20` D4:L536063-536072,
   * `FUN_005e7100` D4:L536240-536241), so the points kept stay -- the previous weapon's, which the crouch gate reads with
   * no node test (D:L418958-418963; D4:L457701-457707). Kept, not stepped; the next frame end whose mount has both nodes
   * starts the cache afresh (`seedWeaponCache`), as it did when the cache was dropped there (named in research 391
   * section 11.14: the original's own twist would step from the kept firepoint).
   */
  private weaponCacheFrameEnd(): void {
    if (!this.weaponCacheOn()) { this.weaponCache_ = null; this.weaponCacheNodeless_ = false; return; }
    const nodes = this.weaponNodesNow();
    if (!nodes.aim || !nodes.fire) { this.weaponCacheNodeless_ = this.weaponCache_ !== null; return; }
    const i = this.weaponCacheInput();
    if (i === null) { this.weaponCache_ = null; this.weaponCacheNodeless_ = false; return; }
    this.weaponCache_ = this.weaponCache_ !== null && !this.weaponCacheNodeless_ ? stepWeaponCache(this.weaponCache_, i) : seedWeaponCache(i);
    this.weaponCacheNodeless_ = false;
  }

  /** LATER 1578: the cached weapon points' state as it stands (`./weaponCache`), or null with none kept. */
  weaponCacheState(): Readonly<WeaponCacheState> | null {
    return this.weaponCache_;
  }
  /**
   * LATER 1578 (research 391 section 11.13; under RECONNECT-GHOST, OT.R59 -- a labelled adaptation, the game has no
   * reconnect): the room hands this body's seat back to its page's newer connection (match `Room.handBack`). That page's
   * resume PLACES its own mover where this body stands (`./walk` `WalkMode.resume`): a body started afresh, with only
   * what the `resume` event tells laid on it -- the place, the facing, the posture, the firearm in the hand, the
   * launcher held, a turret. It is told NO clip, NO waiting stance, no raise, no stick. So what a mover's commands
   * write again starts afresh here too, by the placing's own list (`startAfresh`): both movers then read the stick,
   * the raise and a stance press from nothing on the resumed page's first command. A press still waiting when the
   * link dropped is FORGOTTEN on both sides alike.
   *
   * KEPT (`HAND_BACK_KEEPS_ADAPTATION`): the place, which the page is told; the fall and its landing, and any clip on
   * the body, which are the room's authority and which the page is NOT told. Not a placing's to reset, so not this
   * method's either: the posture (told), the firearm (`hand`, told) and the STANCE WORD -- which is the room's and is
   * NOT told. The health is the room's own, not the mover's.
   *
   * NAMED, not cured here (research 391 section 11.13; the page would have to be told: the wire): where the room's
   * body is in the air or under a clip at the hand-back, the page's placed body is not, and the two differ until the
   * body lands or the clip ends; and in a CROUCH RUN the posture is standing while the word is crouched, so the page,
   * told the posture, is laid standing and the two hold different stance words until the next stance press.
   */
  handBack(): void {
    this.startAfresh();
  }

  /**
   * LATER 1578: the model whose `aimpoint` and `firepoint` nodes the cached points are of -- the body's picked mount's,
   * as the weapon line's length is (`weaponLineLength`, `WEAPON_LINE_ITEM_MODEL_READING`): none on the empty mount, the
   * launcher's while it is the mount, else the firearm hand's, an item up or not.
   */
  private weaponPointsModel(): string | null {
    if (this.weaponLineMountNone?.() === true) return null;
    if (this.launcherMountOn ? this.launcherMountOn() === true : this.launcherSet_) return this.heldModels.launcher ?? null;
    return this.hand === 1 ? this.heldModels.pistol : this.heldModels.rifle;
  }

  /** LATER 1578: this game frame's weapon-line push as made (x, z; the whole frame's), or null with none (or held). */
  weaponLinePushFrame(): { x: number; z: number } | null {
    const f = this.weaponPushFrame_;
    return f === null ? null : { x: f.px, z: f.pz };
  }

  /**
   * CORRECTION-BLOCKED-CONVERGES (a browser adaptation of the port's netcode, OT.R27; the page's alone -- `../walk`
   * `WalkMode` records it with each kept command, the room's mover never asks): whether the last tick moved the body by a
   * motion of its own -- in the air, an action playing (a knock, a fall, a landing, a stance transition), a slide, a foot
   * plant's step, the moves driving a traversal -- rather than standing (where only its walls or a correction move it).
   * The review of e036f3b903 (3): also any full-body one-shot on top (`bodyOwner`: the walk's action, the kit's hold, the
   * victory dance, a traversal's own clip), a door's clip pushed on top and the floor contact's push -- each moves a body
   * under still commands, and a whole lay judged during one pulled it back to where the room, not yet past the ack, had
   * it. A read: nothing on the walker changes.
   */
  ownMotion(): boolean {
    return this.inAir || this.bodyOwner() !== null || this.slideSpeed_ > 0.001 || this.plantMoved_ || this.topPushMoved_ || this.floorPushMoved_
      || this.driver?.busy?.() === true;
  }

  /**
   * HS-064 part 2 (`./net/blast` KNOCK_COVER_RELOAD_READING; reading, pending review): a reload just taken pops the knock's
   * `Prone cover` -- a still body's reload clears the stack to its base before its clip goes on (`FUN_005ae000`
   * D4:L503998-504001; still: the speed squared 400 or under, D4:L503894-503896). The page (`./walk` `reloadStarted`) and
   * the room (`room.ts` `reload`) both call it once the command after the reload's own has run. True when it came off.
   */
  reloadPopsCover(): boolean {
    const s = this.state;
    if (this.action_?.name !== 'proneCover' || s.vx * s.vx + s.vz * s.vz + s.vy * s.vy > 400) return false;
    this.endBody('replaced');
    return true;
  }

  /** The action holding the mover (`MoverAction`), or null. */
  get action(): MoverAction | null {
    return this.action_;
  }

  /** The kit's one-shot holding the mover (`hold`), or null. */
  get holding(): MoverHold | null {
    return this.hold_;
  }

  /** The holds taken so far (`hold`): a new one on the same clip is a new count (`PlaySnapshot.holdSerial`). */
  get holdStarts(): number {
    return this.holdStarts_;
  }

  /**
   * The kit's one-shot starts now and holds the mover (`HOLD_CLIPS`' header: a throw's clip at the button's release, the
   * claymore's placing, a crouched or prone reload): the ground state stops, the clip's root moves the SEAL, and the
   * stick or the turn cut it only past its `NoInterrupt`. Refused (false) for a clip that is no hold, in the air, and
   * for a `still` one (the crouched reload) above 20 a second -- the game plays the moving reload over the locomotion
   * then. The page's kit calls it (`WalkMode.hold`), the server's command (`./net/moverSim`). `period`: the seconds the
   * clip plays over when that is not its `playback` -- a still reload with the record's `ReloadTime` (research 150 F2:
   * both sides pass `./reloadClip` `reloadHoldPeriod` of the reload's seconds, review F-A), so the hold's clock, its
   * `NoInterrupt` and the body's clip agree. Over a running hold, `holdOverHold` answers (PAR-29, research 251 §11):
   * refused leaves the running clip as it is (nothing ended, no new start), replaced ends it `replaced`. `pass` (PAR-74):
   * the push's pass, which `holdPassOf` takes only for `seal_place_claymore` (the bomb's plant `'before'`; the claymore's
   * and the PMN's the default) -- the page's layer gives it, the room's bomb (`./net/moverSim` `holdPass`).
   */
  hold(clip: string, period?: number, pass?: HoldPass): boolean {
    if (!isHoldClip(clip) || this.inAir) return false;
    const s = this.state, c = HOLD_CLIPS[clip];
    if (c.still && s.vx * s.vx + s.vz * s.vz + s.vy * s.vy > 400) return false;
    if (this.hold_ && holdOverHold(this.hold_.clip, clip) === 'refused') return false;
    const p = period !== undefined && period > 0 ? period : c.playback;
    this.endHold('replaced');
    this.endVictory('replaced');                                 // the kit's push takes the dance's stack (research 303 s3)
    this.hold_ = { clip, t: 0, seconds: oneShotSeconds(p, c.frames), period: p, pass: holdPassOf(clip, pass) };
    this.holdStarts_++;
    return true;
  }

  /**
   * The hold's clock: it runs to the clip's end and comes off. `tick` runs it, and so does a held peek
   * (`./traversal` `leanTick`), which has the tick: the lean's toss is pushed over the lean and plays out there (research
   * 86 section 4.4), so the peek holds the mover while the toss's clock runs. PAR-69: a reload's hold comes off at the
   * driver's end test on the lagged clock (`reloadPlayedOut`), a command past its last key without a `ReloadTime`;
   * PAR-70 the throws' on the same (`LAGGED_HOLDS`: no end callback on their play, `FUN_005802b0`
   * D:L441900-441903, and none of `FUN_00582540`'s named types); the plants' at their last key
   * (`HOLD_PUSH_FRAME_READING`, research 101). PAR-74 and PAR-75: by the push's pass (`MoverHold.pass`) -- after the
   * driver `reloadPlayedOut` (the claymore's and the PMN's placing with the reloads and the throws), before it
   * `swapPlayedOut` (the bomb's plant; C4's, whose callback the advance ran and cleared at its 0.45 key, `FUN_0057a330`
   * D:L438996-439003, so `FUN_00582540` answers 1, D:L443131-443132). No placing has a `ReloadTime`: its period is its
   * playback.
   */
  runHold(dt: number): void {
    const h = this.hold_;
    if (!h) return;
    h.t += dt;
    if (h.back !== undefined) h.back += dt;                       // PAR-79: from the hand-back's tick
    const c = HOLD_CLIPS[h.clip];
    if (h.pass === 'after' ? reloadPlayedOut(h.t, h.period, c.frames, c.playback) : swapPlayedOut(h.t, c.playback, c.frames)) this.endHold('complete');
  }

  /** `FUN_00587c20` with `FUN_00550ef0`'s stick test, for the hold: past its `NoInterrupt`, a move axis or the turn past 0.1. */
  private holdCut(forward: number, right: number): boolean {
    const h = this.hold_;
    if (!h) return false;
    const c = HOLD_CLIPS[h.clip];
    // PAR-79: handed back by a clipless landing, asked from the next driver tick, a game frame past the landing's (the
    // landing's tick asks no cut, `FUN_00550ef0` D:L418176): the room's and the page's `stillClipCuttable`.
    if (h.back !== undefined && h.back < GAME_FRAME_DT) return false;
    const t = h.pass === 'after' ? h.t - RELOAD_PUSH_LAG : h.t;   // PAR-67, PAR-70, PAR-74: a frame behind the push
    if (!(t / (h.period * ((c.frames - 1) / c.frames)) > c.noInterrupt)) return false;
    return Math.abs(forward) > INTERRUPT_STICK || Math.abs(right) > INTERRUPT_STICK
      || Math.abs(this.turn / SEAL_TUNING.turnMaxRate) > INTERRUPT_STICK;
  }

  /** The upper-body overlay playing over the locomotion (the moving swap), or null. */
  get overlay(): MoverOverlay | null {
    return this.overlay_;
  }
  private overlay_: MoverOverlay | null = null;

  /**
   * The rifle <-> pistol swap's clip (`FUN_005a64c0`, decomp 461850-462030; the WEAPON workstream owns the item and
   * calls `Animator.setWeapon` at its hand-off): prone `Prone rifle -> Pistol`; crouched or standing, at 20 a second
   * or under (`|v|^2 <= 400`) `Crouch rifle -> Pistol` / `Rifle -> Pistol` as an action holding the mover, faster
   * `Moving rifle -> Pistol` over the locomotion. To the rifle each plays backwards (`FUN_00588bc0`'s fourth
   * argument 1, `FUN_0028c160`); the moving one runs backwards from its end (`FUN_00587780` kind 5, `FUN_0028d3f0(…, 1)`,
   * D:L445380-445398, 438618; research 211 §2). The gate (research 201 §1, 211 G4; one for the page and the room):
   * refused in the 9x view or a scope (`FUN_005c4fd0`: zoom 4 and up, `scoped` -- the page's `./zoom`, the room's
   * `Button.Scope`), in the air (the original's; taken under `AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION`, as the overlay, and so
   * under the standing jump's `jump`),
   * and while an action plays (`FUN_005b4340(actor, 4)`: the landings, the get-ups, the knock-down; a swap's own,
   * `FUN_005a7980`) -- but not during a stance transition (206 §1.3 A27; the plan's PF-39),
   * which the swap's clip takes over: the stance word is already the new one (`changeStance`), so the selector reads it
   * [reading of the stance change; which clip the game plays there is owed to capture C3, research 211 §7]. Null when
   * refused.
   */
  swapWeapon(to: 'pistol' | 'rifle', scoped: boolean = this.scoped): SwapPick | null {
    if (this.swapRefused(scoped)) return null;
    const reversed = to === 'rifle';
    const s = this.state;
    const still = s.vx * s.vx + s.vz * s.vz + s.vy * s.vy <= 400;
    this.hand = to === 'pistol' ? 1 : 0;                          // NU-1c B11: the hand the swap takes (MoverSim.weapon's)
    // B-65 (`AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION`, no original): in the air, or under the standing jump's `jump` (the
    // owner, 2026-11-25), the overlay -- never a full-body swap action, which would cut the jump.
    const overJump = AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION && this.action_?.name === 'jump';
    if (!this.inAir && !overJump && (this.stance_ === 'prone' || still)) {
      const action = this.stance_ === 'prone' ? 'swapProne' : this.stance_ === 'crouch' ? 'swapCrouch' : 'swapStand';
      this.start(action, ACTION_SECONDS[action], reversed);
      s.vx = 0; s.vz = 0;
      return { action, overlay: false, reversed, seconds: ACTION_SECONDS[action] };
    }
    const seconds = SWAP_OVERLAY_SECONDS;
    this.overlay_ = { clip: SEAL_ANIMS.swapMoving, serial: ++this.serial, t: 0, seconds, reversed };
    return { action: null, overlay: true, reversed, seconds };
  }

  /**
   * PAR-84 (research 230 section 5.2.10): the launcher's raise (`reversed` false) or its still lower (true) pushed on the
   * stack -- `FUN_005a6d30` pushes `Rifle -> Launcher` / `Pistol -> Launcher` (D:L462112-462116) and `FUN_005a6b70` the
   * same type reversed (D:L462069-462070, D:L462078-462079) through `FUN_00588bc0`, which sends only a `BlendOverlay`
   * motion to the second channel (D:L446083-446085): a full-body one-shot on top, `NoInterrupt` bare. It holds the body
   * as the still swap does -- the velocity zeroed, the clip's root alone moving it, the stick never cutting it -- and
   * comes off on the driver's end test (`swapPlayedOut`, `runClocks`). Asked by the command it rides, before its swap and
   * its hold (`./net/moverSim` `MoverSim.prepare`'s `launcherClip`; the page's `./walk` `WalkMode.launcherRaised` /
   * `launcherLowered` at the press, as its swap). `elapsed`: the seconds since its own command, when a mover runs a later
   * command first (the room past a lost or dropped one): its clock caught up, none started past its end. In the air,
   * `LAUNCHER_RAISE_AIR_READING`.
   */
  launcherClip(name: LauncherClipName, reversed: boolean, elapsed = 0): boolean {
    const c = ACTION_CLIPS[name];
    if (this.inAir && LAUNCHER_RAISE_AIR_READING === 'refused') return false;
    // B-65 extended to the standing jump (`AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION`, the owner 2026-11-25): a launcher take
    // passes the gate under `jump` now; its raise or lower starts no body clip there, as in the air, so the jump is not
    // cut (the pick-up's clips are not the take's and keep their path).
    if (AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION && this.action_?.name === 'jump' && (name === 'rifleToLauncher' || name === 'pistolToLauncher')) return false;
    if (swapPlayedOut(elapsed, c.playback, c.frames)) return false;
    this.start(name, ACTION_SECONDS[name], reversed);
    this.action_!.t = elapsed;
    this.state.vx = 0; this.state.vz = 0;
    return true;
  }

  /**
   * PAR-84: a launcher clip on the mover taken off without its end (`replaced`) -- a spawn's kit on the page
   * (`./walk` `WalkMode.launcherCleared`), as the room's spawn makes a new mover that holds none. Nothing otherwise.
   */
  dropLauncherClip(): void {
    const a = this.action_?.name;
    if (a === 'rifleToLauncher' || a === 'pistolToLauncher' || a === 'swapRifleExchange' || a === 'swapRifleClaim') this.endBody('replaced');
  }

  /**
   * The swap's gate alone (`swapWeapon`'s refusal, no clip started): in the 9x view or a scope (`scoped`: the room's the
   * last command's view, the page's the last tick's -- `WalkMode.swapGate`), in the air (the original's rule, overridden
   * by the owner: `AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION`, B-65), or an action other than a stance transition (or, under
   * the same adaptation, the standing jump's `jump`) playing
   * (`FUN_005c4fd0`, `FUN_005b4340(actor, 4)`; research 201 §1), or the victory dance owning the body (`bodyOwner`'s
   * `victory`: its NoFire refuses the swap through the common gate, research 303 section 3).
   */
  swapRefused(scoped: boolean = this.scoped): boolean {
    if (this.bodyOwner()?.family === 'victory') return true;
    // FUN_005b4340 code 4: a slide speed over 0.001 refuses the swap (research 201 §1, §27.3).
    if (this.slideSpeed_ > 0.001) return true;
    // B-65: the air's refusal is the original's rule (FUN_005a8cb0 D:L463148-463190), overridden by the owner
    // (`AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION`): in the air, neither the air nor the jump's launch / fall refuses.
    const air = this.inAir && AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION;
    if (scoped || (this.inAir && !air) || this.swapping()) return true;   // a swap playing, the moving one too (FUN_005a7980)
    const a = this.action_?.name;
    if (air && (a === 'launch' || a === 'fall')) return false;
    // The owner, 2026-11-25 (B-65 Q1, "add it to the standing jump as well"): the standing jump's `jump`, on the floor,
    // refuses no swap either -- the original's code-4 refusal of an action playing (FUN_005b4340), overridden.
    if (AIR_SWAP_OWNER_DIVERGENCE_ADAPTATION && a === 'jump') return false;
    return a !== undefined && a !== 'standToCrouch' && a !== 'crouchToProne' && a !== 'standToProne';
  }

  /**
   * LATER 509: the hand the walker holds -- true for the sidearm (`MoverSim.weapon` 1) -- set by the page (`./walk`, its
   * `weapon_`) and the room (`room.ts`, `sim.weapon`); null: the rifle. The prompts' common gate's throw term reads it
   * (`throwOnTop`): the climb's offer (`./traversal` `climbOffered`), the gate's top (`gateTop`), the dance (`victoryStatus`).
   */
  pistolHand: (() => boolean) | null = null;

  /**
   * R4P-211 (L368; r0004 `IsThrowing(actor, 0)`, 0x5ad9f0, holds the pistol peek right and left tosses, D4:L503648-503650,
   * D4:L503688; reading, pending review): with the pistol in hand the two lean tosses are the throw term again; and since
   * LATER 1442 (below) the standing throw is the rifle's `Throw grenade`, the term too -- so with either hand every throw
   * hold on top holds the term (merged 2026-11-24, the two readings together). *Was* (LATER 509, r0001's term 4):
   * LATER 509 (research 369 §1 term 4): a throw's hold on top that the common gate's throw term holds for the hand. The
   * rifle's: every throw hold. The pistol's: all but its two lean tosses -- the hand pass (`FUN_0058c960`, D:L448198 on;
   * research 85 §8.1 item 3; LATER 1442) swaps only the two peek tosses to the pistol's (S:0x6615d0, S:0x661600), none
   * among D:L462622-462626's words; the standing, crouched and prone throws play the rifle's `Throw grenade` /
   * "Crouch throw grenade" / "Prone throw grenade", so term 4 holds (*was*, before LATER 1442's review F2: the standing
   * throw excused as "Pistol throw grenade" by `FUN_0058c820`). One function for the
   * gate's top, the climb's offer and the dance.
   */
  throwOnTop(pistol = this.pistolHand?.() === true): boolean {
    const h = this.hold_;
    if (!h || holdFamily(h.clip) !== 'throw') return false;
    // LATER 1442's review F2 (the sidearm's standing throw plays the rifle's `Throw grenade`) and R4P-211 (the pistol peek
    // tosses held by r0004's IsThrowing(actor, 0), D4:L503648-503650, D4:L503688): no throw hold is excused any more, term 4
    // holds for both hands.
    void pistol;
    return true;
  }


  /**
   * LATER 220 (research 369 §1; reading, pending review): the walker's terms of the action prompts' common gate
   * (`./net/actionGate`), `pistol` the hand: a throw's hold on top, the review's F1 -- term 4's words (`FUN_005a7de0`
   * D:L462622-462626 on the words of D:L495211-495237) are the rifle's throws, the four tosses (the pistol's two among
   * them) and the rifle's peek tosses; the pistol's standing throw and peek tosses are not (its crouched and prone throws
   * keep the rifle's types: research 85 §8.1 item 3) -- *was*; now every throw is the term, either hand (`throwOnTop`:
   * R4P-211, D4:L503688, the lean tosses; LATER 1442, the standing throw plays the rifle's `Throw grenade`) --
   * not a placing's; a reload's hold (`FUN_005a7ab0`'s clips, D:L462527-462546); a swap's clip or its moving overlay or the
   * launcher's raise (`FUN_005a7980`'s, D:L462484-462497); a get-up (the walker's get-up actions for `FUN_00587f90`'s
   * animation types, D:L462679); null: none of them.
   */
  gateTop(pistol = this.pistolHand?.() === true): GateTop | null {
    const h = this.hold_;
    if (h) {
      const family = holdFamily(h.clip);
      if (family === 'reload') return family;
      if (family === 'throw') return this.throwOnTop(pistol) ? 'throw' : null;
    }
    if (this.swapProgress() !== null) return 'swap';
    const a = this.action_;
    if (a && (a.name === 'rifleToLauncher' || a.name === 'pistolToLauncher')) return 'swap';
    if (a && ACTION_FAMILY[a.name] === 'getUp') return 'getUp';
    return null;
  }

  /**
   * WEAPON: the swap clip playing -- the standing, crouched or prone action, or the moving overlay (a standing swap cut
   * by the stick goes on as the overlay at the phase it reached) -- and its progress; null when none is (it ended, or
   * another action took the mover).
   */
  swapProgress(): SwapProgress | null {
    const a = this.action_;
    if (a && (a.name === 'swapStand' || a.name === 'swapCrouch' || a.name === 'swapProne') && a.seconds) {
      return { action: a.name, overlay: false, progress: Math.min(1, a.t / a.seconds) };
    }
    const o = this.overlay_;
    if (o && o.clip === SEAL_ANIMS.swapMoving && o.seconds > 0) return { action: null, overlay: true, progress: Math.min(1, o.t / o.seconds) };
    return null;
  }

  /**
   * CAMERA-ROOT (`./net/cameraRoot`): the anim set the body's clips are drawn from after this tick, as the room's mover
   * and the page's hold it alike -- what the page's kit hands its drawn body (`./kit` `Kit.begin`, `Kit.finish`;
   * `./play` `setItem`, `frame`'s `launcherSet`). The firearm (`m_item`): the pistol from the start of a swap to it
   * (`FUN_005a7260`: `m_item` 2 at once) and through the swap back, the rifle again only at that clip's end
   * (`FUN_005a70f0`: `m_item` 1 at the end) -- the hand a swap took (`hand`, `swapWeapon`) or a swap clip still
   * playing (`swapProgress`). The launcher's set: as this tick's `followLauncherSet` read it (`launcherSetOn`).
   */
  animSetInUse(): { item: 'rifle' | 'pistol'; launcher: boolean; raise: number } {
    // `raise`: the raise envelope's eased weight (`FUN_00286b80`) after this tick -- the walker's own envelope, run on the
    // command's `raised` bit alone on the page's walker and the room's alike (`footPlant` `raiseWeight`, ER-2), which the
    // Fire versions are laid at (`./weaponPose` `fireWeight`; a raised rifle's Fire version moves the root).
    return { item: this.hand === 1 || this.swapProgress() !== null ? 'pistol' : 'rifle', launcher: this.launcherSet_, raise: easeF32(this.footPlant.raiseWeight()) };
  }

  /**
   * PF-19 (`./net/blast` `applyKnock`; research 218 s3): a pending swap completed at once, as the knock's
   * `FUN_005a5da0` (D:L461653-461756) completes a pending weapon switch before the reaction: the swap's clip (the
   * standing, crouched or prone action, or the moving overlay) comes off the mover, so the kit's swap ends where it was
   * going (`./kit` `Kit.frame`: the clip over, the swap with it -- the target in the hand) and the room's weapon, already
   * the target at the swap's start (`./net/moverSim`), stands. KNOCK_SWAP_COMPLETE_READING: the hand-off is forced, the
   * clip's remaining phase skipped. True when a swap was playing.
   */
  completeSwap(): boolean {
    let was = false;
    const a = this.action_?.name;
    if (a === 'swapStand' || a === 'swapCrouch' || a === 'swapProne') { this.endBody('completed'); was = true; }
    if (this.overlay_?.clip === SEAL_ANIMS.swapMoving) { this.endOverlay('completed'); was = true; }
    return was;
  }

  /**
   * A1 (the push read; `FUN_0058c350` D:L447957-447994): the turret's take on the body. The overlay is cleared
   * (`FUN_0028d940(actor+0x170)` D:L447983), the stack popped to its base (`FUN_0058a5e0(actor, 0, 1)` D:L446796-446798),
   * the standing base motion set at stance 0 (D:L447989) and the request cleared (`+0x374` = 0, D:L447992). A pending swap
   * is completed first (`completeSwap`; its target is the kept slot, `FUN_005be040` D:L474757-474760). Every action, the kit's
   * hold and the overlay come off 'replaced'. The stance is stand at once, with no clip. Only `./net/blast` `mountPop` calls it.
   */
  mountTake(): void {
    this.forgetFrameHeight();                                    // FBL-2: a mount leaves the walk; its frame's height ends
    this.completeSwap();
    this.endBody('replaced');
    this.endHold('replaced');
    this.endOverlay('replaced');
    this.stance = 'stand';
    this.pending_ = null;
    // IDLE-FRAME: the take pops the body (`FUN_0058c350`); no read from before it is taken again (`idleRead`). The page
    // takes at send time, the room on M (`room.ts` `takeMount`), and a held walk read stepped the page's body a tick at a
    // mid-frame M the room ran mounted (turretHold A1, 50 ms / 144 Hz: page-room 0.58).
    this.idleHeld = null;
  }

  /** The ground state as it last ran (`GroundMotion`). */
  get ground(): GroundMotion {
    return this.ground_;
  }

  /**
   * PAR-62 (research 230 s5.2.2): whether the stick's cut is asked after this tick (`./reloadLock` `reloadCutOf`). Not in
   * the air: `FUN_005af930` zeroes the three axes there (D:L466811-466815). Not on a landing that plays no clip: its
   * landing branch pops the top once (`FUN_00589aa0`, D:L466894-466902) before the driver's cut, so the top's action is
   * not the one read before the tick's work (`FUN_00550ef0` D:L418116 against D:L418176) and the test (D:L418180-418185)
   * is not made -- the take-off's stick `land` hands back for the pose cuts nothing, nor the tick's own, nor the turn.
   * PAR-66: nor on a landing that plays a clip -- the branch pops (`FUN_0058a5e0` D:L466897, else `FUN_00589aa0`
   * D:L466900-466901) and `FUN_005af590` pops the stack to its base and pushes the clip (D:L466691-466693), all inside
   * D:L418169 -- so a still clip the fall covers goes at the landing's pop (`./stillReloadLife` `landingPops`), never cut.
   */
  get cutAsked(): boolean {
    return !this.inAir && !this.landedPop;
  }

  /**
   * PAR-64 (research 230 s5.2.3): the move axes the stick's cut reads on this tick (`FUN_00550ef0` D:L418182-418185:
   * `actor+0x240`, `+0x244`). `FUN_00551ec0` copies them from the pad each frame (D:L418613-418615) in the pass that runs
   * before the driver's (`entity_pre_tick` before `entity_tick`, D:L50922-50925), so the cut reads the tick's own stick:
   * the command's, clamped to +-1 and with the scope's 0.2 (`FUN_005966a0` D:L453818-453821), before the slope's and the
   * water's factor (`FUN_005b56c0`, inside the ground state, D:L444163) and with no ramp (`FUN_00586c10`'s value is
   * written back after the cut, `FUN_00584c60` D:L444165-444166) -- under a hold or an action as on a run. The movement
   * scale `actor+0x1368` (D:L418621-418623) is 1 here: the port has no network stall that lowers it (research 230 s5.2.3).
   */
  get cutStick(): { forward: number; right: number } {
    return this.cutStick_;
  }

  /** Capture controller axes before the body driver (FUN_00551ec0 D:L418613-418615). */
  captureMoveInput(input: Pick<WalkInput, 'forward' | 'right'>): void {
    this.cutStick_ = { forward: Math.max(-1, Math.min(1, input.forward)), right: Math.max(-1, Math.min(1, input.right)) };
  }

  /**
   * How many ticks `FUN_00586c10` snapped an axis (`throttleSnaps`): the game snapshots the pose each time and
   * cross-fades from it over 0.2 s (`STICK_SNAP_BLEND`); the animator starts that fade when the count moves.
   */
  get stickSnaps(): number {
    return this.stickSnaps_;
  }

  /**
   * THROTTLE-FRAME (R8.1): the ramped stick (forward, right) at the last game frame's end, what this tick's snap is judged
   * from (`throttle`). A tick at rest between two frames' ends (the idle test: `FUN_00586570` standing, `FUN_00586f00` crouched) leaves it alone.
   */
  get snapRef(): readonly [number, number] {
    return this.snapRef_;
  }

  /**
   * `FUN_00586c10` on both axes (D:L444957-445041; the snap D:L445017-445031, its cross-fade D:L445032-445035): the
   * ramped stick in the state, a snap counted once an event. THROTTLE-FRAME (finding 17; MISSION R8.1 -- a BROWSER
   * ADAPTATION of the rule's window, labelled so; the read interval and the ramp proven by the capture rig's Q12,
   * 2026-11-14, the snap's thresholds a reading): the original runs it once a 30 Hz game frame, so its snap (`throttleSnaps`: past `at`,
   * faster than `rate`) compares two frames; run every 60 Hz tick against last tick's value, a fast flick was caught
   * mid-travel and the rest ramped. So the snap is judged every tick against the value at the last game frame's end
   * (`snapRef_`) over `GAME_FRAME_DT`; once it fires the axis takes the pad's value until the frame ends (`snapFollow`);
   * the cross-fade is counted once a frame (`snapCounted`). Without a snap the ramp (`throttleRamp`) runs every tick at its
   * per-second rate, as R8 has it. A press from rest (`snapRef_` 0, not past `at`) ramps, as the original's.
   */
  private throttle(forward: number, right: number, dt: number): [number, number] {
    const s = this.state, follow = this.snapFollow, ref = this.snapRef_;
    const snapForward = !follow[0] && throttleSnaps(ref[0], forward, 'forward', GAME_FRAME_DT);
    const snapRight = !follow[1] && throttleSnaps(ref[1], right, 'right', GAME_FRAME_DT);
    if (snapForward) follow[0] = true;
    if (snapRight) follow[1] = true;
    s.stickForward = follow[0] ? forward : throttleRamp(s.stickForward, forward, 'forward', dt);
    s.stickRight = follow[1] ? right : throttleRamp(s.stickRight, right, 'right', dt);
    if ((snapForward || snapRight) && !this.snapCounted) { this.snapCounted = true; this.stickSnaps_++; }
    // RAMP-LEAD (LATER 1164): the stick the move uses, read `RAMP_LEAD` of the tick further along the ramp.
    return [
      follow[0] ? forward : throttleRamp(s.stickForward, forward, 'forward', dt * RAMP_LEAD),
      follow[1] ? right : throttleRamp(s.stickRight, right, 'right', dt * RAMP_LEAD),
    ];
  }

  /**
   * THROTTLE-FRAME (R8.1): the tick just run numbered (`throttleTick`: the command's number when it changed, else the
   * last plus one); when that tick ends a game frame (`throttleFrameEnds`) the ramped stick as it stands becomes the next
   * frame's reference (`snapRef_`) -- whatever path set it this tick (the ramp, a snap, the idle test's raw stick, a
   * clip's stick read and not obeyed) -- and the frame's snap is spent.
   */
  /**
   * IDLE-FRAME (R8.1 extended; the main controller's order, 2026-11-14, on seat 8a's reading F3): the idle
   * test -- the stick within 0.03, the body still and the raw stick kept; standing `FUN_00586570` D:L444861-444869 (both
   * raw axes within 0.03 skip the slope and the ramp, the raw stick stored), dispatched by `FUN_005870e0` D:L445165;
   * crouched and prone `FUN_00586f00`, from the stance handlers (D:L443566, 443663, 443900, 444142) -- is the original's once a 30 Hz game frame, on
   * the frame's read, so a centre no frame's read falls in never stops its body: Q12's velocity (read at about 1.36 kHz)
   * shows no zero on an uncaught gap, only a whole jump, and a zero on a caught one in about g / 33 of the runs (reading, MISSION R8.1: the
   * capture is scored by a scratch script, no test re-reads its rows;
   * `throttleFrame.test.ts`, "IDLE-FRAME"). Run every 60 Hz tick it stopped the port's body for a tick on a centre between
   * two frame ends (60 % of the phases at g 10, 100 % at g 20). So a tick whose stick is at rest and which does not end a
   * game frame (`throttleFrameEnds` of the number `throttleFrames` will give it) takes last tick's read past the test again
   * -- the pad not read, as the original's frame does not read it -- and the frame's end judges the rest as before (its
   * still tick and a `snapRef_` of the centre). A read at rest, a read not of the number just before this one (a clip, an
   * elapsed backlog, a command passed over, a placing between) or a frame's end leaves the stick as it is. The read is kept
   * by the tick's number, not a count of the walker's own ticks, so the room and the page hold or not alike. A browser
   * adaptation of the test's window, as R8.1's.
   */
  /**
   * LATER 1219 (the walls trial, 2026-11-21; `roomDoorHold.test.ts`'s RED): a tick a clip plays without obeying the stick
   * (a hold's push, a transition's root motion, a landing's carry) still READS the pad. The original's actor pass copies
   * the controller's axes into the actor (`+0x23c/+0x240/+0x244`) before its driver on every tick, with no test of the clip
   * playing (`FUN_00551ec0` D:L418613-418615, r0004 0x5575e8 word-identical), though behind three gates (a controller; not
   * the D:L418511-418513 branch; the controller's tick answered, D:L418527) and followed by listed zeroings (death,
   * carries, some motions: D:L418616-418702; none by motion id a stance transition, the one keyed on the top node's flag,
   * `FUN_00587e00` D:L418699-418702, unread for them). So the clip's frames keep the original's stick
   * current, and the first ground frame after the clip obeys it from that frame's own copy (copy, then driver): it is
   * not a press from rest. Here: a stick off rest on a frame's first tick clears the rest read (`idleRead`), a stick at
   * rest keeps it, and a press new since the frame's start waits for the next one -- the window's browser adaptation, as
   * `PRESS_FRAME_READING`'s (the original has no tick inside a frame). Second-read in r0001 and r0004 (Fable, 2026-11-21).
   */
  private clipRead(forward: number, right: number, crouchForward: number, crouchRight: number): void {
    if (!this.idleFrame) { this.restRead = null; return; }
    const n = this.commandSeq !== this.throttleSeq ? this.commandSeq : this.throttleTick + 1;   // `throttleFrames`'s number
    if (idle(forward, right) && idle(crouchForward, crouchRight)) this.restRead = [forward, right, crouchForward, crouchRight];
    else if (this.restRead !== null && throttleFrameEnds(n - 1)) this.restRead = null;
  }

  private idleRead(forward: number, right: number, crouchForward: number, crouchRight: number): [number, number, number, number] {
    if (!this.idleFrame) { this.idleHeld = null; this.restRead = null; return [forward, right, crouchForward, crouchRight]; }   // a synthetic stick
    const atRest = idle(forward, right) && idle(crouchForward, crouchRight);
    const held = this.idleHeld;
    const n = this.commandSeq !== this.throttleSeq ? this.commandSeq : this.throttleTick + 1;   // `throttleFrames`'s number
    if (atRest && held !== null && this.idleHeldAt === n - 1 && !throttleFrameEnds(n)) {
      this.idleHeldAt = n;
      return [held[0], held[1], held[2], held[3]];
    }
    // LATER 1219 (`PRESS_FRAME_READING` 'frame-start'): a press from rest on a tick that does not start a game frame is
    // not read -- the frame was read at its start, at rest (`FUN_00551ec0` D:L418613-418615); the next frame's first tick
    // reads it, whatever ticks ran between (a clip, a command passed over): the room and the page hold alike.
    const rest = this.restRead;
    if ((this.pressFrame ?? pressFrameTiming_ === 'frame-start') && !atRest && rest !== null && !throttleFrameEnds(n - 1)) {
      this.idleHeldAt = n;
      return [rest[0], rest[1], rest[2], rest[3]];
    }
    this.restRead = atRest ? [forward, right, crouchForward, crouchRight] : null;
    this.idleHeld = atRest ? null : [forward, right, crouchForward, crouchRight];
    this.idleHeldAt = n;
    return [forward, right, crouchForward, crouchRight];
  }

  /**
   * BODY-SHADE (`./bodyShade` `BODY_SHADE_TICK_ORDER_READING`): whether the tick about to run -- its `commandSeq` laid --
   * is the first of a game frame, the original's one actor tick: the tick before it ended one (`throttleFrameEnds` of
   * the number `throttleFrames` will give it). Asked before `tick`, so the state is the frame's before its move. Reads
   * the walker and changes none of it.
   */
  startsGameFrame(): boolean {
    const n = this.commandSeq !== this.throttleSeq ? this.commandSeq : this.throttleTick + 1;   // `throttleFrames`'s number
    return throttleFrameEnds(n - 1);
  }

  private throttleFrames(): void {
    const seq = this.commandSeq;
    this.throttleTick = seq !== this.throttleSeq ? seq : this.throttleTick + 1;
    this.throttleSeq = seq;
    if (!throttleFrameEnds(this.throttleTick)) return;
    this.snapRef_[0] = this.state.stickForward; this.snapRef_[1] = this.state.stickRight;   // in place: `saveState` copies it
    this.snapFollow[0] = false; this.snapFollow[1] = false;
    this.snapCounted = false;
  }

  /** An action on the stack, in place of the one there (which ends for `reason`, `ActionEnd`). */
  private start(name: MoverActionName, seconds: number | null, reversed = false, reason: ActionEndReason = 'replaced'): void {
    this.endBody(reason);
    this.action_ = { name, serial: ++this.serial, t: 0, seconds, reversed };
  }

  /**
   * The command the tick runs on (`./net/moverSim` `prepare`; the page's walk numbers its ticks as the net client does):
   * the heavy landing's coin is drawn from it (`landingHitDraw`, `LANDING_HIT_DRAW_READING`).
   */
  commandSeq = 0;

  /**
   * LATER 1201: the rifle raised this command (`Command.raised`, ER-2: the original's +0xf74 1 up / 2 down), laid by
   * `./net/moverSim` `prepare` on the page and the room alike; the head line takes the Fire set's table when set.
   */
  raised = false;

  /**
   * H110's test-only seam (`WALL_HEAD_LINE_OWNER`): the head line's owner value for this walker, or null -- every walker
   * the page and the room make -- the constant deciding. Set only by tests that run each value side by side
   * (`test/headLineOwner.test.ts`, which refuses any source but this file that names it).
   */
  headLineHold: HeadLineOwner | null = null;

  /**
   * The draw `FUN_005af590` makes between its two hit clips (`FUN_00197740`), [0, 1): a test's override; null (the
   * default) draws from `commandSeq` (`LANDING_HIT_DRAW_READING`), so the page and the server land one clip.
   */
  random: (() => number) | null = null;

  /**
   * FALL-DEATH-LAND: whether the fall's damage at this contact speed kills the body, asked by `land` before its pick --
   * `FUN_005af590` runs `FUN_005ac1f0` first (D:L466656) and lands a body it killed in class 3, `Land forward`, no coin
   * (D:L466658-466664). The console that applies the damage answers it: the room (`Room.fallDamage`'s own reading of
   * the same health); null (the page, the free walk) picks as for the living, the death heard later (`diedOfFall`).
   */
  fallKills: ((speed: number) => boolean) | null = null;

  /**
   * FALL-DEATH-LAND, the page's own body: dead of its fall, told (the net client's `kill`, how 'fall') a round trip after
   * the landing it predicted alive -- the page has no `fallKills`, its health being the room's word. The room's mover
   * landed `Land forward` on that tick (D:L466656-466664); the light or heavy landing still on this mover (both started
   * on the same command) becomes it at the phase it has reached, and holds its last key from there (`dead`). The review's
   * F1: a kill heard once that clip is off -- run out (`Jump land hard` 0.9025 s, the hits 2.8-3.5 s) or cut by the stick
   * past its NoInterrupt (`Jump land hard` from 0.3325 s) -- finds the ground state; while the hard landing is still
   * the mover's latest (on the floor since, no landing after it) the body lies in `Land forward` at its last key
   * (`holdDeathLanding`), the room's having run out by then (0.33 s). Any other play is left as `dead` leaves it.
   */
  diedOfFall(): void {
    const a = this.action_;
    this.dead = true;
    if (this.action_ !== a) return;                              // the setter laid it down itself (a get-up)
    const hard = (name: string | null | undefined): boolean => name === 'landHard' || name === 'hit' || name === 'hitStomach';
    if (a && hard(a.name)) {
      const seconds = ACTION_SECONDS.landDeath;
      this.endBody('death');
      this.action_ = { name: 'landDeath', serial: ++this.serial, t: Math.min(a.t, seconds), seconds, reversed: false };
      return;
    }
    const l = this.landing_;
    if (this.inAir || !l || l.knocked || !hard(l.clip) || a?.name === 'landDeath' || a?.name === 'landBackwards') return;
    this.holdDeathLanding('landDeath', 'death');
  }

  /**
   * Whether the action on the mover would give way now (`FUN_00587c20`, decomp 445514-445576: its phase past its
   * `NoInterrupt`), or there is none. The launch, the fall, the knock's falls and the death landings never do: they end
   * on the floor or hold the body. `FUN_005b4340(seal, 1)` (469337-469346) takes the peek only from such a SEAL
   * (`./traversal` `leanTick`).
   */
  actionInterruptible(): boolean {
    const a = this.action_;
    if (!a) return true;
    if (a.name === 'launch' || a.name === 'fall' || a.name === 'fallForward' || a.name === 'fallBackwards'
      || a.name === 'landDeath' || a.name === 'landBackwards') return false;
    return this.pastNoInterrupt({ name: a.name, t: a.t, reversed: a.reversed });
  }

  /**
   * `FUN_00587c20`'s phase test (D:L445547-445565) for the action on the mover: forward, its phase past its
   * `NoInterrupt`; played backwards, its phase -- counted from its end, `(n - 1) / n` at the push (`FUN_0028c6e0`
   * D:L134296-134305 ends it under 0) -- under 1 - `NoInterrupt`. SEP-POP (OT.R93) for the three stance transitions:
   * refused by id unless `stanceCut` (D:L445536-445545: the controller's `IsAi` -- the bots), and never the prone -> stand clip, its node's bit 0x2 cleared at its push (`FUN_00581c10`
   * D:L442626-442629; the cut wants the bit, D:L445532). The others (the jumps, the landings, the swaps, the reactions)
   * are never pushed backwards here but the swaps to the rifle, and keep the forward test as they had it.
   */
  private pastNoInterrupt(a: { name: keyof typeof ACTION_CLIPS; t: number; reversed: boolean }): boolean {
    const c = ACTION_CLIPS[a.name], span = c.playback * ((c.frames - 1) / c.frames);
    if (a.name !== 'standToCrouch' && a.name !== 'crouchToProne' && a.name !== 'standToProne') return a.t / span > c.noInterrupt;
    if (!this.stanceCut) return false;                           // the refusal by id (IsAi: the bots)
    if (a.name === 'standToProne' && a.reversed) return false;   // bit 0x2 cleared: prone -> stand is never cut
    // The driver asks before its advance (D:L418180): the phase a game frame behind the clip's clock, never below 0
    // (`RELOAD_PUSH_LAG`'s model; `STANCE_CUT_TICK_READING`).
    const p = Math.max(0, a.t - RELOAD_PUSH_LAG) / span;
    return a.reversed ? (c.frames - 1) / c.frames - p < 1 - c.noInterrupt : p > c.noInterrupt;
  }

  /**
   * The action on the mover refuses the peek whatever its phase: `FUN_005b4340(seal, 1)` (decomp 469348-469353) fails
   * while the top clip (`FUN_00577e40`, 437396-437411: `actor+0x534`) is a jump or a landing -- ids 8 `Jump launch` / 9
   * `Jump fall` (`FUN_00587f50`, 445644-445658), 10 `Jump land` / 11 `Jump land hard` (`FUN_00587f10`, 445626-445640;
   * pushed by `FUN_005af590`, 466663-466694; the names research 80 section 1) and the standing "Jump" (`DAT_003deae8`,
   * 469353). `./traversal` `leanTick` reads it every tick the lean is held, a peek already held (state 3) too: 469345's
   * `state == 3 ||` skips only `FUN_00587c20`, and these tests follow it (469347-469353).
   */
  leanRefused(): boolean {
    const a = this.action_?.name;
    return a === 'jump' || a === 'launch' || a === 'fall' || a === 'land' || a === 'landHard';
  }

  /**
   * The action gives way to the peek (`./traversal` `leanTick`, `PEEK_CUTS_ACTION_READING`): only once
   * `actionInterruptible`; ended as the stick's cut ends it.
   */
  yieldAction(): void {
    if (this.action_ && this.actionInterruptible()) this.endAction('cut');
  }

  /**
   * An action off the mover. A get-up leaves the SEAL standing whatever its stance was: `FUN_00589aa0` (L446653-446677)
   * pops the stack to its bottom (action 1, state 0) before it pushes `Get up forward`, and the get-up's own pop
   * (`FUN_0028da00` L135104, the stack's vtable 0x406100 +0x14 = `FUN_0028dfb0`) writes `actor+0x174` from the state of
   * the action left on top -- 0, stand.
   */
  private endAction(reason: ActionEndReason): void {
    const name = this.action_?.name;
    this.endBody(reason);                                           // R4P-247: a raise's pop kneels the body there
    if (name === 'getUp' || name === 'getUpBackwards') this.stance = 'stand';
  }

  /**
   * LATER 2072 (reading, pending review; the original side a capture of r0004 running -- record BATCH-B-r0004,
   * KNOCKLAND-PARITY2 run K1 -- re-read with the source by a second reader): the get-up is pushed with the SEAL already
   * standing. `FUN_00589aa0` (D:L446653-446677) pops the stack to its bottom (action 1, state 0) BEFORE it pushes
   * `Get up forward` / `Get up backwards` (D:L446670 on), so the posture word reads stand on the get-up's first update
   * (K1: crouch through the fall and the landing, stand at the get-up's first update), not only at its end. The stance
   * writer clears the request with it (`set stance`, PAR-19). `endAction`'s own write stays: a get-up ended by a cut
   * leaves the SEAL standing either way.
   * NOT BUILT, named: the capture also shows the REQUEST word (`actor+0x374`) reading stand one clip earlier, on the
   * LANDING's first update (`FUN_005805b0` D:L442042 on) while the posture still reads crouch. The port's request is
   * `pending_`, asked by the stance gate; whether the gate may run under the landing's clip was not read, so the request
   * is cleared here with the stance and not at the landing. What that leaves different: a crouch press made during the
   * knock's landing (the original would hold it as a request through the get-up; the port forgets it at the get-up's start).
   */
  private startGetUp(name: 'getUp' | 'getUpBackwards', reason: 'complete' | 'cut'): void {
    if (this.stance_ !== 'stand' || this.posture_ !== 'stand') this.stance = 'stand';
    this.start(name, ACTION_SECONDS[name], false, reason);
  }

  /**
   * `FUN_00587c20` (decomp 445514-445576) with `FUN_00550ef0`'s stick test (418180-418190): whether the action on the
   * mover gives way to the stick this tick -- its phase (`t / (playback x (n - 1) / n)`) past its `NoInterrupt` and a
   * move axis past `INTERRUPT_STICK`. The launch and the fall never do: they end on the floor.
   * LATER 1710 (reading, pending review -- atlas-parity's read `w-later1710-jumplength/reading.md` sha256 f2845f21...; the
   * controller's ruling, the root fix): CanInterrupt (r0004 `FUN_0058d250`, its phase test D4:L486216-486219, asked from
   * CZSealBody::Tick at D4:L456872, the cut block D4:L456866-456895) reads the
   * clip's phase BEFORE the update advances it, so the test takes the clock as it stood before this tick's `runClocks`
   * (`dt` back; every action this can cut advances its clock at unit rate, `a.t += dt` -- LATER 1691's held knock fall
   * runs at 3.0 but its clips carry NoInterrupt 1 and are never cut; were a cuttable one to run at another rate, the
   * subtraction would be that tick's own advance). The three stance transitions pass through the SAME CanInterrupt call (their ids at
   * D4:L486195-486202) and keep `STANCE_CUT_TICK_READING`'s frame-behind rule: the original asks once a game frame, and
   * the one-tick rule meets that ask when the threshold falls on an EVEN tick count (the jump's 44, landHard's 20), the
   * frame rule when ODD (the stances'). Named (the review's F1): for clips whose threshold falls on an ODD tick count
   * (land, hitStomach, getUp, getUpBackwards) this cuts mid-frame, half a frame before the original's next ask -- one
   * tick nearer than before; where the landings' push sits against the original's Tick is unread, so landHard's 21 is
   * the rule's consequence, not pinned at the source.
   */
  private interrupted(forward: number, right: number, dt: number): boolean {
    const a = this.action_;
    if (!a || a.name === 'launch' || a.name === 'fall') return false;
    const stance = a.name === 'standToCrouch' || a.name === 'crouchToProne' || a.name === 'standToProne';
    const t = stance ? a.t : Math.max(0, a.t - dt);              // LATER 1710: the phase before this tick's advance
    // FUN_00550ef0 418183: action 0x35 (`Rifle -> Pistol`) takes the stick test whatever FUN_00587c20 answers.
    if (!this.pastNoInterrupt({ name: a.name, t, reversed: a.reversed }) && a.name !== 'swapStand') return false;
    return this.stickCuts(forward, right);
  }

  /**
   * FUN_00550ef0 418183-418186: the move axes (actor+0x240, +0x244) and the turn axis (actor+0x23c, the turn over
   * turn_maxrate), any past 0.1.
   */
  private stickCuts(forward: number, right: number): boolean {
    return Math.abs(forward) > INTERRUPT_STICK || Math.abs(right) > INTERRUPT_STICK
      || Math.abs(this.turn / SEAL_TUNING.turnMaxRate) > INTERRUPT_STICK;
  }

  /**
   * NU-1a (research 313 section 4): `FUN_00550ef0`'s stick test (D:L418182-418185) on this tick's copied stick
   * (`cutStick`, set before the driver's tick) and the turn -- what cuts a traversal's climb clip past its `NoInterrupt`
   * (`./traversal` `CLIMB_CUT_READING`), the one test the action's and the hold's cuts make.
   */
  stickCut(): boolean {
    return this.stickCuts(this.cutStick_.forward, this.cutStick_.right);
  }

  /**
   * The actor's turn, radians a second, left positive (`actor+0x48`; `WalkMode` sets it from the look each frame): the
   * turn axis `actor+0x23c` is this over `turn_maxrate`, and past 0.1 it cuts an interruptible action as the move
   * stick does (`FUN_00550ef0`).
   */
  turn = 0;

  /** R4P-208: the turn memory (`actor+0x105e` 0x10 / 0x08), written by every stance's start test (`TurnMemory`). */
  private turnMemory_: TurnMemory = 'none';
  /**
   * R4P-208 fold 3, a test-harness adaptation (product track): the turn memory, read only, for the EPH harness's per-tick
   * read (`./ephFrame`); nothing in the game reads it through here.
   */
  get turnMemory(): 'none' | 'turning' | 'walked' { return this.turnMemory_; }
  /**
   * HS-064 part 1 (`./net/deaths` `FLINCH_STEP_TOP_READING`): whether the ground state's play is the turn in place (0x10,
   * 0x15, 0x1c) -- the last ground step a turning hold (`locomote`; a hold is at rest on the stick) and the turn itself past
   * `TURN_IN_PLACE`, the animator's own gate. Both are asked: the memory alone outlives the turn where a crouch run is let
   * go, and the turn alone comes a command before the ground step that plays it.
   */
  get turningInPlace(): boolean {
    return this.turnMemory_ === 'turning' && Math.abs(this.turn / SEAL_TUNING.turnMaxRate) > TURN_IN_PLACE;
  }

  /**
   * SEP-POP (OT.R93; the owner, 2026-10-31: SEPARATE "identical to the original"): whether the stick cuts this walker's
   * stance transitions past their `NoInterrupt` (`pastNoInterrupt`) -- the original's player, whose controller's `IsAi`
   * (slot +0x30) answers 0. Off (the default): the refusal by id (`FUN_00587c20` D:L445536-445545), the original's for
   * the bots. COMBINED-CUT (OT.R93, the owner 2026-10-31: "3 + 4"): on for the player in both stance modes -- COMBINED
   * takes the cut and keeps the rest of its flow (the hold, the pop's code and window: `stanceSeparate`).
   * The page lays it on its own mover each tick (`./walk` `WalkMode`), the room on a stating command unless it has marked
   * the seat AI (`./net/moverSim` `prepare`, `MoverSim.ai`: a CPU's connection, a seat the bots' brain adopts).
   */
  stanceCut = false;

  /**
   * SEP-POP / COMBINED-CUT (OT.R93): SEPARATE's own -- the stance mode the walker's player runs, apart from the cut. On:
   * the room ignores the pop's code (`./net/moverSim` `prepare`; STM.R2a), a press under a held transition or a dive is
   * MOVE-2's (`applyStance`, `./traversal` `stanceButton`), and a crouch run let go plays LATER 678's release
   * (`CROUCH_RUN_RETURN_READING`, H405's question). Off (the default; COMBINED and the bots): the pop's code pops. MOVE-1,
   * MOVE-4 and the push's velocity no longer read it (H392, 2026-11-14: the original's in every mode). The
   * page lays it each tick (`./walk` `WalkMode`: `'separate'`), the room from the command (`Command.separate`).
   */
  stanceSeparate = false;

  /**
   * AUTO-STEP-UP-SETTING (the owner's setting, `AUTO_STEP_UP_OWNER_SETTING` its default and its doc): whether the
   * automatic step-up starts by itself (`./traversal` `Traversal.step`'s `stepUp`). On: the original's. Off: the owner's
   * departure -- the step-up waits for the Action press. The page lays it each tick (`./walk` `WalkMode`), the room from a
   * stating command (`Command.manualStepUp`, `./net/moverSim` `prepare`; always on for an AI seat).
   */
  autoStepUp = AUTO_STEP_UP_OWNER_SETTING;

  /**
   * The action clips' root travel per key, x and z in the model's frame, by clip name (`WalkMode.setActionRoots`, from
   * the pack the page loads): what `FUN_0028c250` reads the velocity off. Without them each clip's mean
   * (`ACTION_CLIPS[..].travel`) stands in.
   */
  actionRoots: ReadonlyMap<string, Float32Array> | null = null;

  /**
   * `FUN_0028c250` through `FUN_00289bb0` (decomp 134145-134183, 132691-132756) for an action on the mover: the root's
   * change from the key the phase is on to the next (the last key paired with the one before), times the keys over
   * `playback` -- units a second in the model's frame, (x right, z behind) -- backwards for a transition played
   * backwards. The phase is the one-shot's `t / (playback (n - 1) / n)`, from its end when backwards.
   */
  actionVelocity(name: keyof typeof ACTION_CLIPS, t: number, reversed: boolean): [number, number] {
    return this.clipVelocity(SEAL_ANIMS[name], ACTION_CLIPS[name], ACTION_SECONDS[name], t, reversed);
  }

  /** `actionVelocity` for any one-shot: its clip's name, its constants and its length. */
  private clipVelocity(
    clip: string, c: { playback: number; frames: number; travel: readonly number[] }, seconds: number, t: number, reversed: boolean, suppliedKeys?: Float32Array,
  ): [number, number] {
    const keyed = this.rootVelocityAt(suppliedKeys ?? this.actionRoots?.get(clip), c, t, reversed);
    if (keyed) return [keyed[0], keyed[1]];
    const v = (reversed ? -1 : 1) / seconds;
    return [c.travel[0]! * v, c.travel[1]! * v];
  }

  /** The root's velocity `[x, z, y]` off its keys at a one-shot's clock (`actionVelocity`); y only when asked; null without them. */
  private rootVelocityAt(
    keys: Float32Array | undefined, c: { playback: number; frames: number }, t: number, reversed: boolean, y = false,
  ): [number, number, number] | null {
    const n = c.frames, end = (n - 1) / n;
    const run = t / (c.playback * end);
    const phase = Math.min(end, Math.max(0, reversed ? end - run : run));
    const step = rootKeyStep(keys, n, Math.floor(phase * n + 1e-9), y);
    if (!step) return null;
    const k = ((reversed ? -1 : 1) * n) / c.playback;
    return [step[0] * k, step[1] * k, step[2] * k];
  }

  /**
   * The body in use (`STANCE[posture]` gives its root and column): `stand` while a crouch runs at full stick.
   * LATER 1863 (reading, pending review): under a held lean, the lean clip's stance (`TickDriver.leanStance`) -- a lean
   * pressed mid crouch run draws the crouch lean (LATER 1758: r0004 `FUN_005829f0` picks it by the raw word +0x174,
   * D4:L481004-481030), and r0004's stack scan answers crouch off the lean's record (+0x2b; LATER 1758's review F3), so
   * the snapshot, the hit volumes, the aim eye and the side ray take the crouch body, not the run's standing blend. The
   * run's own memory (`posture_`, the port's `+0x21c` bit 2) is untouched: locomotion and `stanceInUse` (GetStance mode
   * 1, `FUN_0058a720` D:L446828-446871, which tests bit 2 under a top blend not 17 / 19 / 25) read it, and whether the
   * peek clears bit 2 in the original is unread (LATER 1863).
   */
  get posture(): Stance {
    return this.driver?.leanStance?.() ?? this.posture_;
  }
  /**
   * SWAPFIRE-CROUCH: the stance in use, `FUN_0058a720(body, 1)` (D:L446829-446870): while `Stand -> Crouch` (action
   * 0x11) is the top played forward it answers the action's clip flag 0x20 -- stand (D:L446846-446850; the flag's
   * meaning a reading, the stand row's use PROVEN by atlas's r0004 capture, agent/spc-atlas 899c79b16a
   * docs/atlas/captures/nade-swap-reticle-r0004-desert-glory.md: 1.668 a frame and a 1.000 hold through action 17);
   * else the posture. The kit's and the cone's row only (`PlaySnapshot.stanceInUse`, `AimMover.stanceInUse`), and the
   * round's (`WalkMode.stanceInUse` -> `./matchFirearm`; the room's `ShotCone.round`): the animator and the aim eye keep
   * the posture, the exertion keeps the stance word. r0004 twins: 0x58fd20 (the function), 0x57d220 (the action test),
   * 0x5c9bec (the kit's read), 0x54fd4c (the probe class's read). ONE ARM OF SIX: the five others are departures
   * named, not built (a LATER row): 0x11 reversed (Crouch -> Stand: the original keeps the CROUCH row for the clip; the
   * port gives stand at once), 0x13 forward (crouch; the port prone) and reversed (prone; the port crouch), 0x19 forward
   * (stand; the port prone) and reversed (prone; the port stand). The probe class reading it is not built either.
   */
  get stanceInUse(): Stance {
    const a = this.action_;
    return a !== null && a.name === 'standToCrouch' && !a.reversed ? 'stand' : this.posture_;
  }
  /** The feet before the last tick, for drawing the eye between ticks. */
  private prev = { x: 0, y: 0, z: 0 };
  /**
   * LATER 96 (`./turretPage` `TURRET_CATCHUP_DRAW_DECAY_ADAPTATION`, a browser adaptation): an offset of the drawn feet
   * from the simulated ones, set after a tick by its caller (the turret page's catch-up restart) and drawn between the
   * last two ticks' values like the feet (`drawnFeet`). Nothing simulated reads it (`tickFeet`, the state, the shot's eye);
   * a placing or a settle clears it (`restDrawn`).
   */
  drawOffset: [number, number, number] = [0, 0, 0];
  /** `drawOffset` as the last tick began. */
  private drawOffsetPrev: [number, number, number] = [0, 0, 0];
  /**
   * JUMP-POP (`./walk` `JUMP_POP_EASE_TICKS_ADAPTATION`; drawn only): `by` added to the drawn offset between two ticks, at
   * both of them -- a body moved by a re-run is drawn where it stood -- and `shrinkDrawn` after a tick, each axis toward
   * nothing by at most `by`'s (an offset a placing cleared stays cleared).
   */
  holdDrawn(by: readonly number[]): void {
    for (let a = 0; a < 3; a++) { this.drawOffset[a] = this.drawOffset[a]! + by[a]!; this.drawOffsetPrev[a] = this.drawOffsetPrev[a]! + by[a]!; }
  }
  /** The drawn offset as the last tick began, for a re-run (`./walk` `rerunFrom`), whose ticks move it, to lay back after. */
  drawnFrom(): [number, number, number] { return [...this.drawOffsetPrev]; }
  layDrawnFrom(at: readonly [number, number, number]): void { this.drawOffsetPrev = [...at]; }
  shrinkDrawn(by: readonly number[]): void {
    for (let a = 0; a < 3; a++) { const o = this.drawOffset[a]!; this.drawOffset[a] = Math.sign(o) * Math.max(0, Math.abs(o) - Math.abs(by[a]!)); }
  }
  /*
   * MISSION R8 -- a known deviation, a browser adaptation with no original (the owner, 2026-10-04: "the speed is good,
   * but the feeling was wrong"; "yes to the interp fix"; "agreed on hybrid. make this a known deviation"; research 208
   * section 9). The airborne height steps once per 30 Hz game frame (`airClock`), the original's arithmetic; drawn from
   * the 60 Hz ticks alone it held for a tick and jumped. So the DRAWN height (the body's feet and the camera on them,
   * never the simulation, the room or the shot's claim: `tickFeet`) runs between the last two game frames' heights by
   * `airClock.alpha()`, sampled at each tick's end and spread over the tick like x and z. The original runs at 30 fps on
   * a 30 fps screen: it draws every frame it steps, so there is nothing to interpolate there.
   */
  /** The height before the last game frame of the air and after it (`airTo` tracks `state.y`). */
  private airFrom = 0;
  private airTo = 0;
  /** Whether the last tick ran the air (`fall`). */
  private fell = false;
  /** The drawn height at the last two ticks' ends, and `state.y` at the last tick's end. */
  private drawPrevY = 0;
  private drawCurY = 0;
  private tickEndY = 0;
  /** Whether the tick before the last and the last ended in the air: either one draws by the air's track. */
  private airDrawPrev = false;
  private airDrawCur = false;
  /** Real time not yet stepped, in seconds, under one tick. */
  private accumulator = 0;
  private readonly wallsByCell = new Map<number, Wall[]>();
  /** The walls of the 3 x 3 cells around the mover's cell, kept until it changes cell. */
  private near: NearWalls | null = null;
  private readonly nearByCell = new Map<number, NearWalls>();
  /** MAP-02 (`./worldState`): the grid's revision the two caches above were read at; another empties them. */
  private seenRevision = 0;
  /** A caller that changes collision geometry explicitly can discard its scratch probe's static caches too. */
  invalidateWallCache(): void {
    this.wallsByCell.clear();
    this.near = null;
    this.nearByCell.clear();
  }
  /** PB-3b: the walls the last move's slide met (`WallHit`), in the order met; the next tick's driver reads them. */
  private wallHits_: WallHit[] = [];

  constructor(readonly grid: Grid) {}

  /**
   * PB-3b (web research 281 s4.1): the walls the last tick's slides met (`WallHit`) -- what the climb takes its contact
   * from, as `FUN_005483d0` takes it from the move's own hit (research 86 s3.1). Every slide the tick ran records, the
   * trial moves `step` refused among them (`[dx, dz]`, then `[dx, 0]`, `[0, dz]`), so a hit may come from a point one
   * sub-step off the body's last place -- inside the original's own reach (5.39-9.43 ahead), so no offer changes (the
   * review's F3). Emptied as the next tick's move begins, after the driver (`./traversal`) has read them.
   */
  wallHits(): readonly WallHit[] {
    return this.wallHits_;
  }

  /**
   * LATER 535: empties the contacts, for a mover no driver ticks -- the bots' navigation probe (`bots/navigation.ts`
   * `clearBody`), the port's own instrument with no original equivalent, which `glide`s without a tick for a whole game.
   * A body the game drives never needs it: `tick` and `glideAi` empty the contacts as each move begins.
   */
  clearWallHits(): void {
    this.wallHits_ = [];
  }

  /**
   * TRAVERSAL SEAM (web research 86, `./traversal`): a move that owns the tick while it runs -- the ladder, the
   * climb. Its `tick` runs first each tick and returns true when it moved the mover itself; false lets the walk run.
   */
  driver: TickDriver | null = null;

  /**
   * TRAVERSAL SEAM: moves the mover across the ground by (dx, dz) as a tick's step does -- the walls, the floors, a step
   * down, an edge's fall -- for a move that carries it (the dive).
   * LATER 1151, a named limit, not parity: a glide is outside the walk's tick, so its floor is `move`'s sub-step rule,
   * not the frame's end -- for the bots' graph builder's probe (`NAV_PROBE_SUBSTEP_FLOOR_READING`) and for the dive's
   * carry (`DIVE_GLIDE_FLOOR_READING`, the original's rule for a dive unread). No other caller of the port reaches it.
   */
  glide(dx: number, dz: number, correct?: GroundCorrection, dive = false): void {
    this.seeded_ = false;                                       // L208 (the fresh review's F5): a glide is no seeded first frame
    if (correct) this.wallHits_ = []; // AI body tick: expose only this move's contacts to its controller.
    const walk = this.walkTick_;
    this.walkTick_ = false;                                      // LATER 1148: a glide is a whole move, never a frame's tick
    this.gliding_ = true;                                        // FLE-1: FALL_FLAG_GLIDE_READING
    this.diving_ = dive;                                         // FLE-2: only the dive's carry stands on the bare floor
    try { this.move(dx, dz, correct); } finally { this.walkTick_ = walk; this.gliding_ = false; this.diving_ = false; }
  }

  /** Normal grounded AI has one centerline, not the local player's standing disc.
   * AI vtable6693f0+2c ->00575c30 returns0; FUN_0054aa30 D:L415021-415030/416025-416044.
   * The segment's hit is picked before displacement projection (005483d0 D:L413409-413568).
   *
   * R0004-MOVER row 7 (`ResolveBodyProbeHits`, r0004 `FUN_0054cf30`; reading, pending review): ONE function resolves
   * every body's probe records, the AI's and the player's alike -- the body's per-frame solve calls it under the same
   * gate for any `CZSealBody` (r0004 `FUN_00555800` D4:L456513-456516; r0001 `FUN_005506a0` D:L417822-417825), a hostage is
   * one (research 433), and its pick (D4:L453589-453693) reads the body and the hit only, never the controller: the AI
   * differs in the records it is given (the centre line above) and after the pick (the stand-off asked of the controller's
   * vtable +0x2c, D4:L453804-453822). So the AI's record takes the player's rule (`segmentHit`, `SEGMENT_HIT_PICK_READING`):
   * the nearest hit that PASSES -- its material not flagged in bit 0 or 1 and, but in the knock's two falls
   * (`FUN_0058d660` D4:L486362-486373, asked at D4:L453592), its normal's y at or under `max_slope` -- an equally near one
   * replaced by the later (D4:L453605-453651, the compare `<=` at D4:L453621), none when none passes (D4:L453646-453648;
   * a single hit by the same test in the drop pass, D4:L453662-453693). *Was* r0001's: the nearest, dropped when it failed
   * (`FUN_002d4cc0` D:L175948-175952, then D:L413426-413457).
   *
   * The record's hits are the hull's ONE-SIDED crossings (the deep review's F-A; reading, pending review): every record the
   * function resolves is a type-2 record (`FUN_00554360`, D4:L455887-455896; research 334 s9 for the image's words on
   * r0004's PostPreTick), queued in the world's batch (`FUN_0033b3a0`) and drained through `FUN_002f0c00` (D4:L240998) ->
   * `FUN_002eff40`, whose type-2 branch sets the side word 0x20 on a collider whose `+0x80` bit 1 is clear
   * (D4:L195766-195773) -- the node constructor `FUN_003343d0` clears it (D4:L236899), and the export's three writers that
   * set it are a particle node's, the CZSealBody's own node and a HUD structure's (research 334 s9; bounded as research 382
   * s8 leaves instance copies and clutter untraced) -- under which only a segment starting in front of the polygon's own
   * normal and ending behind it hits (research 281 s4.3; research 391 s8.2). So the line asks `segmentHits(.., true)`, as
   * the player's records do; a node the r0004 patch adds by `AI_LINE_PATCH_NODE_SIDES_READING` (Codex C86 (3)). A hostage
   * now walks off a raised floor's edge past an outward-only lip or wall it used to slide along -- the original's by the
   * side rule as read, not captured (research 334 s9, "new walk-offs"). *Was* two-sided: under the new pick that kept a
   * closed hull's far side (a boat, a trunk, a chair) met from inside after its floor-like deck, a face r0004 never lists.
   *
   * Of the crossings, what the collector RECORDS (Codex C86 (1)): a collider's first crossing in its polygon order
   * (`collectorRecords`, `FUN_002eff40` D4:L195767, D4:L195786, D4:L195863), so a stair-like face first in a collider
   * hides a wall later in the same collider. *Was* every crossing: the AI stopped at walls the original never collected.
   *
   * The response under the jump's four actions and the knock's falls (`AI_PUT_OUT_ACTIONS`, the flag at
   * D4:L453705-453714; Codex C86 (2)): the displacement is put out by the record end's depth behind the face
   * (D4:L453777-453790), not projected. The follower glides on the floor under Jump land and Jump land hard after every
   * touchdown (`match/src/hostageFollow.ts` `step` -> `move` -> here; `shove`); since C86 the landing is clocked
   * (`clockAi` from the follower's `physics`) and cut by the follower's command before its glide (`cutAi`, the fresh
   * review of 520cb5dadd's F1), so the put-out lasts only while the landing is on top. *Was* (the first build): always
   * projected, and the landing never clocked out; (3a1d8a496b) clocked but never cut. The knock's falls never reach the floor here (a thrown body is ticked, a shove refused), nor do Jump
   * launch and Jump fall (airborne: `move` above). Not modelled: the whole pick runs only while `+0x1061` bit 3 is clear
   * (D4:L453590; r0001 D:L413402), which the AI controller sets while its goal is type 0x12 (D4:L472742-472748,
   * D4:L472805) and PreTick clears in its else arm (D4:L457229); the port has no such suspended state, so every glide
   * picks.
   */
  glideAi(dx: number, dz: number, correct?: GroundCorrection, defaultMaterial = ''): void {
    this.seeded_ = false;                                       // L208 (the fresh review's F5): a glide is no seeded first frame
    this.wallHits_ = [];
    this.bodyVelocity_ = null;                                   // LATER 690 review F1: the follower set this glide's velocity; no tick's kept
    this.gliding_ = true;                                        // FLE-1: FALL_FLAG_GLIDE_READING
    try {
    if (this.inAir) { this.move(dx, dz, correct); return; }
    // HOSTAGE-SOLID: the contact slide before the world collision (`FUN_0054f7e0` before `FUN_00549f30`, D:L416574-416687),
    // as `move` takes it; `bodies` unset (the bots' probe, a bare mover) leaves the move whole.
    [dx, , dz] = this.pushApart([dx, 0, dz]);
    const s = this.state, length = Math.hypot(dx, dz);
    let x = s.x + dx, z = s.z + dz;
    if (length > 0) {
      const reach = BODY_RADIUS * AI_HULL_READING.ahead, y = s.y + SEAL_TUNING.stepHeight;
      const nearZero = Math.abs(dx) < AI_HULL_READING.still && Math.abs(dz) < AI_HULL_READING.still;
      const yaw = s.yaw * Math.PI / 180;
      const fx = nearZero ? -Math.sin(yaw) : dx / length, fz = nearZero ? -Math.cos(yaw) : dz / length;
      // R0004-MOVER row 7 (F-A): the type-2 record's one-sided crossings (`FUN_002eff40` D4:L195766-195773, above); a
      // node the r0004 patch adds by `AI_LINE_PATCH_NODE_SIDES_READING` (Codex C86 (3)).
      const a: [number, number, number] = [s.x, y, s.z], b: [number, number, number] = [x + fx * reach, y, z + fz * reach];
      const accept = (p: WorldPoly): boolean => (surfaceWord(p) & (2 | (1 << 18))) === 2;
      let crossings = segmentHits(this.grid, a, b, accept, ALL_LAYERS, true);
      if (AI_LINE_PATCH_NODE_SIDES_READING === 'two-sided') {
        const back = segmentHits(this.grid, a, b, accept, ALL_LAYERS, false)
          .filter((h) => isPatchNodePath(h.owner.path) && !crossings.some((f) => f.poly === h.poly));
        if (back.length > 0) crossings = [...crossings, ...back].sort((p, q) => p.t - q.t);
      }
      // Codex C86 (1): what the collector records -- a collider's first crossing in its polygon order (`collectorRecords`).
      const hits = collectorRecords(crossings);
      // R0004-MOVER row 7: the record's hit, r0004's pick (above).
      const fallOver = this.action_?.name === 'fallForward' || this.action_?.name === 'fallBackwards';   // FUN_0058d660
      const hit = aiRecordHit(hits, (h) => {
        const material = surfaceMaterial(h.poly.material, defaultMaterial);
        return !material.volumetric && !material.liquid && (fallOver || h.normal[1] <= AI_HULL_READING.slope);
      });
      if (hit) {
        let [nx, ny, nz] = hit.normal;
        if (ny < AI_HULL_READING.slope) ny = 0;                 // levelled under max_slope (D4:L453773-453775)
        const size = Math.hypot(nx, ny, nz);
        if (size > 0) {
          nx /= size; ny /= size; nz /= size;                    // normalised (D4:L453776)
          if (AI_PUT_OUT_ACTIONS.has(this.action_?.name ?? '')) {
            // Codex C86 (2): put out by the record end's depth behind the face, `(end - hit) . n` under 0 added back
            // along `n` (D4:L453777-453790); the floor decides the height, so its horizontal part.
            const depth = (b[0] - hit.point[0]) * nx + (b[1] - hit.point[1]) * ny + (b[2] - hit.point[2]) * nz;
            if (depth < 0) { x -= depth * nx; z -= depth * nz; }
          } else {
            const projection = nx * dx + nz * dz;                // the move's part along the face taken off (D4:L453791-453803)
            x -= nx * projection; z -= nz * projection;
          }
        }
        this.wallHits_.push({ poly: hit.poly, line: 0, x: hit.point[0], y: hit.point[1], z: hit.point[2] });
      }
    }
    if (correct) { const at = correct([x, s.y, z]); x = at[0]; z = at[2]; }
    this.groundEndpoint(x, z);
    } finally { this.gliding_ = false; }
  }

  /**
   * TRAVERSAL SEAM: puts the mover on the floor where it is (`on` false: `vy` zeroed, no landing recorded) or in the
   * air at `vy` (the `Jump fall` action) -- a climb takes it (a jump-grab ends the jump), a climb's end or a hang's
   * let-go hands it back. Either way the jump, the action and the carried velocity are dropped.
   *
   * LATER 1816, F1 of the review of record of #1110 (reading, pending review): a RELEASE -- `on` with no `vy` given
   * (`releaseMove`: `Room.kill`'s death, the blast's knock; the page's `WalkMode.setDead`) -- of a body ALREADY in its
   * own flight (the walker's fall carries it while a move is still current over it: a dive carried off an edge, the
   * dive current in the air) keeps that flight; a `vy` given puts the body in the air afresh at that speed, flying or
   * not (a placing: the hang's jump-down's hand-off, a test's). The release lets the move go and the action with it,
   * and the body falls on: the kept velocity, the fall speed, the air clock, the last hit and the flight's flag as they
   * stand. The original's death writes none of them (`FUN_005a2490` D:L459768-459817, with its pop `FUN_0058a4d0`
   * D:L446751-446781 and the overlay completion `FUN_005a5da0` D:L461651-461758), and the airborne branch's gravity
   * and floor test run for a corpse as for a living body (`FUN_0059b440` at D:L466808-466810, before the living guard
   * at D:L466816). The death's pop takes the dive off the stack (D:L446762-446767), so the contact's dive test
   * (D:L466887) finds none: the landing is not the dive's (`diveFall_` cleared). `Jump fall` is pushed as for any
   * release (the port's corpse fall; a knock's `knock` replaces it). *Was:* `takeOff` again where the body died -- the
   * fall speed and the air clock zeroed, the last hit moved into the air -- so a diver killed in the fall stopped in
   * mid-air (the review's probe: -62.73 to 0 off an 80 u ledge).
   *
   * LATER 1816, F-A of the second reader on 462267b676 (reading, pending review): a release of a body lying where its
   * DIVE'S LANDING put it -- prone, not in the air, its last landing the dive's (`Landing.dived`), the floor at its
   * feet as the walk's own take-off test reads it (`groundEndpoint`: under the feet by less than the ground touch,
   * D4:L497305) -- puts nothing in the air: no `takeOff` (N1: the slide stopped, the hold and the action ended, bar the landing's own clip).
   * Since #1110 the dive goes on after its landing (it slides and ends at rest), so the room's kill of that body -- a
   * fatal dive landing's own fall kill, a shot during the slide after it -- and the dying page's `WalkMode.setDead`
   * (the page lands the dive alive; the room's fall kill comes during the slide) found the dive under way, released it,
   * took the body off the floor afresh and landed it again a tick later in `land`, standing. The original's death
   * writes neither the airborne bit nor the fall speed (`FUN_005a2490` D:L459768-459817; its pop `FUN_0058a4d0`
   * D:L446751-446781 takes the dive off the top, D:L446762-446767), and the dive's own landing for a dead body pops the
   * stack and pushes its death clip in place (`FUN_00580360` D:L441930-441946): the body never leaves the floor. Every
   * other release -- a body a move holds off the floor (the rungs, a hang, a climb), a placing (`vy` given) -- goes
   * into the air as before; so does the release of a dive that never left the floor (a death during an ordinary dive's
   * slide, older than #1110: named, owed to the release's callers).
   *
   * LATER 1816, the stale-landing finding on #1110's forward (reading, pending review): F-A holds only while the dive
   * that landing came from is still under way (`diveLanding_`: its slide, before it ends down and at rest). The last
   * landing lives until the body next leaves the floor, so keyed on `Landing.dived` alone it also caught a body whose
   * dive had long ended -- a death in a SECOND dive's slide on the flat, the traversal busy again -- and skipped the slide
   * stop, the action's end and the hold's end the original's death makes (its pop `FUN_0058a4d0` D:L446762-446767; the
   * overlay completion `FUN_005a5da0`, called at D:L459781), where the same dive by a body never landed from a dive is
   * released as above. *Was:* keyed on `this.landing_?.dived` alone (76fd72df56).
   */
  setAirborne(on: boolean, vy?: number, flagged = FALL_FLAG_PLACED_READING === 'flagged'): void {
    // F-A: a release of a body lying where its dive's landing put it, that dive still under way, leaves it there (above).
    if (on && !this.inAir && vy === undefined && this.stance_ === 'prone' && this.landing_?.dived === true && this.diveLanding_) {
      const s = this.state;
      const floor = selectFloor(probeGround(this.grid, s.x, s.z, this.layers()), s.y + this.probeLift(), s.y);
      if (floor && floor.y - s.y > -SEAL_TUNING.groundTouchDistance) {
        // N1 (the fresh review of 911d5902db): released as the page's `Traversal.reset(w)` releases it -- the slide
        // stopped, the hold and the action ended -- bar the landing's own death clip: the port's stand-in for
        // `FUN_005a0950`'s pick (`DIVE_LAND_DEATH_CLIP_READING`), where the dive's dead landing pushes its clip after the
        // death's pops (`FUN_00580360` D:L441930-441946) and the corpse lies in it.
        this.stopSlide();
        const own = this.landing_?.clip ?? null;
        if (own === null || this.action_?.name !== own) this.endBody('replaced');
        this.endHold('replaced');
        // N1-a: and what the page's `setAirborne(false)` clears that the landing did not, in its order (below).
        this.jumpDelay = 0; this.launchPopped_ = false;
        this.forgetFrameHeight();
        this.carried = [0, 0];
        return;
      }
    }
    this.stopSlide();                                            // in the air the slide stops (research 201 §3)
    this.endBody('replaced');                                    // the action, the victory dance with it
    if (on) this.coverHold();                                    // PAR-79: the fall over a reload hold (`takeOff`)
    this.endHold('replaced');
    if (on && this.inAir && vy === undefined) {                 // F1: a flight under way goes on (above)
      this.diveFall_ = false;                                    // the dive popped with the move: the ordinary landing
      this.start('fall', null);                                  // FUN_0057e050: `Jump fall`
      return;
    }
    this.jumping = false; this.jumpDelay = 0; this.landPending_ = false; this.fleFlag_ = false; this.fleArm_ = null; this.fleMissClear_ = false; this.launchPopped_ = false;
    if (on) {
      this.takeOff();
      this.state.vy = vy ?? 0;
      this.start('fall', null);                                  // FUN_0057e050: `Jump fall`
      // [c] FALL_FLAG_PLACED_READING: the push sets the flag (D:L440726-440728); raised at the end of the first air
      // frame, after its floor test, as the airborne branch orders them (D:L466809, D:L466969); its first-frame step the
      // named FALL_PLACED_HOP_READING (0: the hop PC 1 measured is unread). `flagged`
      // false: a hand-off the original makes with no airborne push (the hang's jump-down, FALL_FLAG_HANG_DROP_READING).
      if (flagged) this.fleArm_ = FALL_PLACED_HOP_READING;
      return;
    }
    this.forgetFrameHeight();                                    // FBL-2: a traversal hands the body back; its walked frame starts afresh
    this.inAir = false;
    this.diveFall_ = false;                                      // R4P-104 F3: the fall ends here, no landing is the dive's
    this.coveredHold_ = null;                                    // PAR-79: no landing hands it back
    this.state.vy = 0;
    this.carried = [0, 0];
  }

  /**
   * TRAVERSAL SEAM: a pop that empties the top of a living body already in the air -- the flinch's pop of the hang's
   * jump-down in its fall (`Traversal.flinchPop`) -- is followed by the airborne branch's push of `Jump fall` WITH the
   * flag (D:L466816-466828, D:L466956-466970 -> D:L440726-440728), raised at this air frame's end as [b]'s and [c]'s are
   * (which frame the original raises it on is unread: `FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER`'s doc); its pose step the
   * named `FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER`. Under `FALL_FLAG_PLACED_READING`, the rule the flinch pops follow (its
   * push-phase pop arms through `setAirborne`'s), so the one switch holds both phases. The fall's clip already plays
   * here. Nothing for a body on the ground, a corpse, or a flag already up, queued or spent on a lift.
   */
  flagFall(): void {
    if (FALL_FLAG_PLACED_READING !== 'flagged') return;
    if (!this.inAir || this.dead_ || this.fleFlag_ || this.fleArm_ !== null || this.landPending_) return;
    this.fleArm_ = FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER;
  }

  /**
   * LATER 890 (a browser adaptation, OT.R27): the page's correction from the room (`../walk` `WalkMode.nudge`, a policy
   * of the port's netcode with no original) moves the whole body by (dx, dz), so the airborne probe's last hit
   * (`airHit`, AIR-PROBE) moves with it -- else a frame-end miss after a correction in flight puts the body back at the
   * column the uncorrected prediction last hit. On the floor it is harmless: the take-off writes it afresh.
   */
  shiftAirHit(dx: number, dz: number): void {
    this.airHit = [this.airHit[0] + dx, this.airHit[1] + dz];
  }

  /**
   * CORRECTION-UNDER-FLOOR (a browser adaptation, OT.R27; the readers' finding on its seventh head): the same for the ground
   * path's last hit (`groundHit_`, LATER 1148), with its height. `groundFrameMove` takes a new last hit only when the body's
   * x or z changed since its last move, so a correction with dx and dz exactly 0 left the hit at the uncorrected height and
   * a frame end over no floor put the body back there (`FUN_005b0420` D:L467091-467103) -- the correction undone, each time.
   * With x or z moved the hit is taken afresh at the next ground move, as before; over a floor the frame end takes the
   * floor, as before. Nothing else of the ground frame (its start, its held moves) is touched.
   */
  shiftGroundHit(dx: number, dy: number, dz: number): void {
    const h = this.groundHit_;
    if (h) this.groundHit_ = [h[0] + dx, h[1] + dy, h[2] + dz];
    // B3, mail 10559 (5): the part of a LIFT that undoes the frame's own descent still standing AT THIS MOMENT (its snaps
    // less what earlier lifts undid) -- the order kept: a snap after the lift is the body's own descent, never undone.
    if (dy > 0) this.groundFrameUndone_ += Math.min(dy, Math.max(0, -this.groundFrameDrop_ - this.groundFrameUndone_));
  }

  /**
   * Stands the mover on the floor under (x, fromY, z): the probe's highest floor at or under `fromY` + 1, else
   * the lowest within 20 over `fromY` - `probeLift` -- the selection with the origin at `fromY`. A spawn passes its feet +
   * `probeLiftOf('stand')`, so the pick is the tick's own (`FUN_005b5d40` 470230-470240 from the tick's one origin,
   * `FUN_005b0840`'s; research 86 s6.3 and s6.5; the
   * record lifted a unit first, `FUN_002b8100` 158793, research 91 s4.2): the server's spawn and the page's respawn
   * alike. Only the page dropping from the camera passes the camera's eye. False, and nothing moves, when there is no
   * floor there.
   */
  place(x: number, fromY: number, z: number): boolean {
    // LATER 1005: a placing has no last hit -- the body's set-position zeroes `seal+0x40c` (`FUN_0054b850` D4:L452671,
    // `FUN_0054b9a0` D4:L452716), so `FUN_002f91a0` answers every layer.
    const floor = selectFloor(probeGround(this.grid, x, z, ALL_LAYERS), fromY, fromY - this.probeLift());
    if (!floor) return false;
    // FLE-2: placed at the height the ground holds it at, the floor + its soil's offset (`soilY`; FUN_005b0420 D:L467105-467118
    // writes the sum at a lift, FUN_0059b440 D:L456513-456523 every ground frame after) -- never 0.8 over it for a tick.
    this.reset(x, this.soilY(floor), z, floor.normal);
    return true;
  }

  /**
   * L208 (ATLAS's reviewed record mp64-spawn-r0004.md, finding 1; seat-kill's key-job reads kill/keyjob-l208-faceprobe.md
   * and keyjob-l208-order.md; a reading, pending review): a SPAWN seeds the body at the record lifted a unit (`at`, the
   * feet; `FUN_002b8100` D:L158793) with the seed as its floor and a floor normal up -- the respawn's TeleportTo only
   * writes (r0004 0x555800's phases; r0001 FUN_005506a0 D:L417822-417826). NO pick at the seed column: the first frame
   * runs its own order -- the head line's deep-hit put-out from the seed height (r0004 0x54cf30, 0x54d868-0x54d910;
   * D:L413598-413614), the move, the frame-end probe from the MOVED position, the y snap. `place` picks at the column
   * first, which on Shadow Falls respawn 181 stood the body on inv_di 8.84 over the bed (the original never is).
   * False, and nothing moves, only where the column holds no face at all (a port guard).
   */
  seed(x: number, y: number, z: number): boolean {
    // r0004 refuses nothing at a spawn: a null pick in the first frame keeps the body at the seed (the miss branch, r0004
    // 0x5b63d0-0x5b6468; seat-kill's read, which withdrew its review's F4). Only a column with no face at all is refused,
    // a port guard (the page's respawn reports "no ground").
    if (probeGround(this.grid, x, z, ALL_LAYERS).length === 0) return false;   // LATER 1005: no last hit, every layer
    this.reset(x, y, z, [0, 1, 0]);
    this.seeded_ = true;                                         // the written record stands for the first frame's floor
    return true;
  }

  /**
   * Row 2 (e), FBL-2 (the second delta of 183b433128): the body leaves the walk's ground path -- a take-off, a knock's
   * flight, a mount, a death: the walked frame's own height (`groundFrameDrop_`) ends, and so does the floor contact and
   * its frame's push (the record through a fall is not built, research 391 s9.5; r0004's landing clears it,
   * D4:L497338-497347). r0004 rewrites the feet `+0x2e4` all through its air states and at the landing
   * (D4:L497522-497583), so no reference outlives a flight.
   */
  private leaveWalkedGround(): void {
    this.forgetFrameHeight();
    this.setFloorContact(null); this.floorFrame_ = null;
    this.heldForCorrection = false;                              // B1: no hold off the walked ground
  }

  /**
   * C88b (2), B3: the walked frame's height ends -- its own snaps (`groundFrameDrop_`) and the part of them its
   * corrections' lifts undid (`groundFrameUndone_`): at the frame's end, a placing, and wherever the body leaves the walk.
   */
  private forgetFrameHeight(): void {
    this.groundFrameDrop_ = 0;
    this.groundFrameUndone_ = 0;
    this.plantLiftedFrame_ = false;                              // LATER 2725: the plant's lifted frame ends with it
  }

  /**
   * B3 (the third delta of 8abc30cf08): the feet the walked frame's fall is measured from -- the body's feet less this
   * frame's own snaps, and less the part of the LIFT this frame's corrections laid (`shiftGroundHit`) that undoes those
   * snaps: a correction that lifts the feet back up a step the frame took is not read as the body's own descent (it would
   * add to the fall; the room never stepped), while a lift beyond it is the room's real height (the other second reader
   * of d2af430fb1, (A): a correction or a replay's shift standing the body on a top, then a walk off its far edge, must
   * fall from there), and a lowering carries the frame start down with the body (else it would count as a descent).
   * r0004 measures from the feet the last take wrote (`+0x2e4`, D4:L497305, :497331), ONE height written in its turn
   * (D4:L497342), not a sum; the port's corrections have no original (OT.R27). Mail 10559 (5): the part undone is taken
   * at each lift (`shiftGroundHit`, `groundFrameUndone_`), so the order holds -- totals of the lifts and the snaps lost
   * it: a lift to 15 then the frame's own snap to 14 measured from 14, and a frame end 8 u under 15 missed its take-off.
   * The room's mover is never corrected (the page's `../walk` alone calls `shiftGroundHit`): there both parts are zero
   * and the start is the feet less the frame's own snaps, as before.
   */
  private frameStartY(): number {
    return this.state.y - this.groundFrameDrop_ - this.groundFrameUndone_;
  }

  /**
   * The state a placing or a seed starts the body from, at (x, y, z) on a floor whose normal is `normal`. In two parts,
   * and the split is `handBack`'s: what is written HERE is the body itself, which a seat handed back keeps (each name
   * with its reason in `HAND_BACK_KEEPS_ADAPTATION`); the rest is `startAfresh`, which a hand-back runs too. A new line
   * goes in one or the other -- `test/weaponLinePushMover.test.ts` refuses one written here and not named.
   */
  private reset(x: number, y: number, z: number, normal: readonly number[]): void {
    this.seeded_ = false;
    this.placement = ++placementSerial;                          // LATER 960: a placing, told to the room's hostages
    this.knockHold_ = null;                                      // LATER 1691 review F3: a placing ends any held fall
    Object.assign(this.state, { x, y, z, vy: 0 });
    this.prev = { x, y, z };
    this.accumulator = 0;
    this.restDrawn();
    this.inAir = false;
    this.landing_ = null;
    this.diveFall_ = false;                                      // R4P-104
    this.action_ = null;                                         // a placing starts the body afresh: no end is heard
    this.overlay_ = null;
    this.hold_ = null;
    this.coveredHold_ = null;                                    // PAR-79
    this.dance_ = null;                                          // the victory dance too: no end is heard
    this.jumpLock = 0; this.jumpDelay = 0; this.jumping = false; this.carried = [0, 0]; this.landPending_ = false; this.fleFlag_ = false; this.fleArm_ = null; this.fleMissClear_ = false; this.launchPopped_ = false;
    this.wedgeArmed = 0;                                         // HOTFIX BRIDGE-WEDGE: no landing yet
    this.setFloorNormal(normal);
    this.stopSlide();
    this.landedPop = false;
    this.startAfresh();
  }

  /**
   * What a placing starts afresh and a seat handed back starts afresh WITH it (`handBack`): everything a mover holds
   * that its commands write again and no message carries -- the stick's ramp and its frames, the speed and the ground
   * state the ramp gives a body on the ground, the waiting stance request (a press), the raise envelope and the plant,
   * the weapon cache and the frame's push, the stored contact and the obstacle slot, the last floor hit, the prone
   * tilt's clock. One list for both, so a line added for a placing cannot be forgotten at a hand-back. In the air the
   * speed, the ramp and the ground state are the fall's and stay (a placing is never in the air: `reset` lands it first).
   */
  private startAfresh(): void {
    this.floorRegion_ = null; this.pickRegion_ = null;          // LATER 1005: a placing zeroes the last hit (D4:L452671 / D4:L452716)
    if (!this.inAir) {                                           // `HAND_BACK_RUN_RESTARTS_ADAPTATION`: the run from rest, at a hand-back too
      Object.assign(this.state, { vx: 0, vz: 0, stickForward: 0, stickRight: 0 });
      this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
    }
    this.tiltClock.reset();                                      // PRONE-TILT-2: the rule's frames start with the placing
    this.throttleTick = 0;                                       // THROTTLE-FRAME (R8.1): an unnumbered tick counts from the placing
    this.snapRef_ = [0, 0]; this.snapFollow = [false, false]; this.snapCounted = false;   // the stick at rest, as placed
    this.idleHeld = null;                                        // IDLE-FRAME: no read before the placing is taken again
    this.pending_ = null;
    this.contact_ = null;                                         // SEGMENT-BODY: no stored contact on a placing
    this.obstacle_ = null; this.obstacleFrame_ = null; this.obstacleResolved_ = false;   // R0004-MOVER row 1: the body's making clears the slot (D4:L458549)
    this.forgetFrameHeight();                                    // C88b (2): a placing starts the walked frame's height afresh
    this.setFloorContact(null); this.floorFrame_ = null;          // row 2 (e): and the floor contact (D4:L458548)
    this.heldForCorrection = false;                              // B1: a placing holds nothing
    this.weaponCache_ = null; this.weaponCacheNodeless_ = false; this.weaponPushFrame_ = null;   // LATER 1578: no cache and no share kept from before a placing
    this.lookPitch = null;                                       // LATER 1578 (`WEAPON_CACHE_LOOK_ADAPTATION`): the cache's look starts from the mover's
    this.bodyVelocity_ = null;                                   // LATER 676: no clip velocity kept from before it
    this.cutStick_ = { forward: 0, right: 0 };                   // PAR-64: no stick before the first tick
    this.footPlant.reset(); this.plantStep_ = null; this.plantTicked_ = false; this.plantYaw_ = this.state.yaw;   // R4P-301: no half-step
  }

  /** Whether the mover is falling. */
  get airborne(): boolean {
    return this.inAir;
  }

  /**
   * AS-34 L78 (`./accuracy` `airBloomFeed`): the carried velocity (`carried`, world x and z; r0004 body `+0x1354` /
   * `+0x135c`) and whether this flight is a running jump's (`jumping` in the air: its start r0004 0x5838a0 zeroes the
   * vector's y and the body's own velocity) -- what the kit's airborne bloom reads. `falling`: in the air under the fall
   * (action 9, `AIR_BODY_VELOCITY_READING`). `rise`: the standing jump's body
   * vertical `+0x30` (AS-34; `STANDING_JUMP_RISE_READING`), the `seal_jump` root's y velocity at the action's phase.
   */
  get carriedAir(): { x: number; z: number; runningJump: boolean; falling: boolean; rise: number } {
    return { x: this.carried[0], z: this.carried[1], runningJump: this.inAir && this.jumping, falling: this.inAir && this.action_?.name === 'fall', rise: this.jumpRise() };
  }

  /**
   * AS-34: the `seal_jump` root's y velocity while the standing jump (action `jump`) plays -- its y keys (`actionRoots`)
   * differenced at the action's phase as `clipVelocity` does x and z (`FUN_0028c250`), units a second; 0 off it or with
   * no y keys.
   */
  private jumpRise(): number {
    const a = this.action_;
    return a && a.name === 'jump' ? this.jumpRiseAt(a.t) : 0;
  }

  /** `jumpRise` `t` seconds into a standing jump; 0 past its end (the room's cone after a flinch's pop: `room.ts` `poppedRise`). */
  jumpRiseAt(t: number): number {
    if (t >= ACTION_SECONDS.jump - 1e-9) return 0;
    const c = ACTION_CLIPS.jump, n = c.frames, keys = this.actionRoots?.get(SEAL_ANIMS.jump);
    const end = (n - 1) / n, phase = Math.min(end, Math.max(0, t / (c.playback * end)));
    const step = rootKeyStep(keys, n, Math.floor(phase * n + 1e-9), true);
    return step ? step[2] * n / c.playback : 0;
  }

  /** The last landing since the feet last left the floor, or null: in the air, or not yet fallen since `place`. */
  get landing(): Landing | null {
    return this.landing_;
  }

  /** Slide speed `actor+0x1340` (research 201 §3), units a second along the fall line. */
  get slideSpeed(): number {
    return this.slideSpeed_;
  }

  /**
   * Whether `seal_slide` would be playing: pushed once, on a sliding tick the search did not stop, the speed strictly over
   * g/4 and no swap in progress, then held until the exit or the air (`slideClip_`; Codex C117 (2)). The clip is not
   * pushed: its one-shot would replace this tick with root motion and stop the slide write (`FUN_0054edf0` runs under the
   * clip).
   */
  get slideClip(): boolean {
    return this.slideClip_;
  }

  /**
   * BLAST KNOCK (`./net/blast` `applyKnock`; `FUN_0057e770` L441044-441075, `FUN_005807d0`): off the ground at
   * `velocity` (units a second) in `fall` (`Fall forward` / `Fall backwards`), whatever plays -- the game pops the
   * action stack first (`FUN_005807d0`: `FUN_0057ee00`, `FUN_005a5da0`) -- the landing then its get-up (`land`).
   *
   * PF-19 (`fall` 'proneCover'; research 218 s3): a living prone SEAL is not pushed -- `Prone cover` is pushed in its
   * state (`FUN_0057e770` D:L441018-441020) and plays in place for its clip (3.78 s): the kit's hold and the moving swap
   * end as they do for a fall, the SEAL stays on the floor in its stance, and the stick never cuts it (`NoInterrupt ()`).
   */
  knock(velocity: readonly number[], fall: 'fallForward' | 'fallBackwards' | 'proneCover'): boolean {
    const s = this.state;
    this.diveFall_ = false;                                      // R4P-104: a knock's landing is the knock's, never the dive's
    this.knockHold_ = null;                                      // LATER 1691 review F3: a new fall starts; the hold was the last touchdown's
    this.stopSlide();
    this.endHold('knock');
    this.coveredHold_ = null;                                    // PAR-79: the knock pops the stack (FUN_0057e770 D:L440997)
    this.endOverlay('knock');                                    // the fall's `start` ends the action and the dance: `knock`
    if (fall === 'proneCover') {
      s.vx = 0; s.vz = 0;
      this.carried = [0, 0];
      this.start('proneCover', ACTION_SECONDS.proneCover, false, 'knock');
      return true;
    }
    this.jumpDelay = 0;
    this.jumping = false;
    this.landPending_ = false; this.fleFlag_ = false; this.fleArm_ = null; this.fleMissClear_ = false; this.launchPopped_ = false;
    // AIR-PROBE: the last hit is where the knock left the floor -- only when it did. The original's knock writes no
    // `+0x400` (`FUN_0057e770` D:L440990-441080), so a knock in the air keeps the flight's last hit (review F2).
    if (!this.inAir) this.airHit = [s.x, s.z];
    this.leaveWalkedGround();                                    // FBL-2: a knock's flight keeps no walked frame's height, no contact
    this.inAir = true;
    this.airTime = 0;
    this.airClock.reset();                                       // the flight's game frames start here
    this.airFrom_ = null;                                        // LATER 1713: the first air frame starts at the first air tick
    s.vx = velocity[0]!; s.vy = velocity[1]!; s.vz = velocity[2]!;
    this.carried = [s.vx, s.vz];
    this.start(fall, null, false, 'knock');
    return true;
  }

  /**
   * The jump (`FUN_0057e1b0`, decomp 440776-440867, the header): refused in the air (`actor+0x105e` bit 5), within
   * `JUMP_LOCK` of a take-off or a landing (`actor+0x135c`), off walkable ground (`actor+0x1348` under cos
   * `max_slope`), prone (`FUN_005b4340(actor, 0xb)`: stance 2 -- its other refusals, the knock-downs `Fall forward` /
   * `backwards`, the death landings, `180`, `dive_to_prone`, the hang and ladder states, are not the walk's), and
   * **unless the action on top plays a looped motion** (`FUN_005551a0(entry+0x28, 0x40)`: the entry's bit 0x40 is its
   * motion's looped bit, `FUN_0028dc90` from `+0x49` bit 6). `FUN_00550ef0` takes the press whatever plays
   * (`ctrl+0x170` bit 2, set with it by `FUN_00592d50`), so a press during a one-shot -- the jump, the launch, the
   * fall, a landing, a transition, a hit, the get-up, the peek's lean clip held on its last key (state 3,
   * `TickDriver.topOneShot`; review 4) -- is spent and refused; the idles, the locomotion and the turn
   * steps are all looped. At `RUNNING_JUMP_SPEED` or more the running jump -- off the floor with the velocity carried,
   * the impulse `JUMP_DELAY` later; under it the standing jump -- the `Jump` action on the floor. True when a jump
   * started.
   */
  jump(): boolean {
    if (this.inAir || this.jumpLock > 1e-9 || this.stance_ === 'prone') return false;
    // R4-LADDER head 2 (research 391 s2.9; reading, pending review): r0004's TryJump refuses while a ladder request waits,
    // online (`FUN_00583490` D4:L481365: `+0x1334` at 1 or more; `./ladderRequest` `climbAsked`).
    if (this.driver?.climbAsked?.() === true) return false;
    // Every action the walk plays is a one-shot, the holds too, the victory dance (`looped(0)`: research 303 section 3,
    // `0x0057e300`-`0x0057e30c`, the looped test at D:L440810) and the peek's lean clip on top (state 3): PAR-19's body
    // owner (`bodyOwner`), the one answer the stance gate asks too.
    if (this.bodyOwner() !== null) return false;
    if (this.floorNormal_[1] < MAX_SLOPE_COS) return false;
    // The head ray (`jumpClear`): r0004's jump 0x583490 asks 0x584670 at 0x583530, after the floor's normal and before
    // the stance and the speed, so a roof inside it refuses the standing and the running jump alike (r0001
    // `FUN_0057e1b0` D:L440800-440803; pilot key job B-20, a reading pending review; B-20's capture of r0004: the standing
    // jump under Frostfire's tunnel roof refused 6 of 6). The other gates refuse with no side effect, so their order here
    // is immaterial.
    if (!this.jumpClear()) return false;
    const s = this.state;
    // `JUMP_CONTACT_PROVEN` 'none' (the r0004 capture): the stored contact refuses no running jump; the r0001 reading
    // (`FUN_0057e1b0` D:L440815-440819, `+0x10ac` set: the standing jump) is kept as 'stored-contact', rejected.
    const contact = JUMP_CONTACT_PROVEN === 'stored-contact' && WALL_BODY_READING === 'segments' && this.contact_ !== null;
    // LATER 676: the speed is the clip's (`+0x2c..+0x34`, D:L440812-440814), the tick's velocity before the walls cut it
    // (`bodyVelocity_`; r0004's ditch capture); the cut one only when no ground move wrote it.
    const [bx, bz] = this.bodyVelocity_ ?? [s.vx, s.vz];
    if (!contact && bx * bx + bz * bz + s.vy * s.vy >= RUNNING_JUMP_SPEED * RUNNING_JUMP_SPEED) {
      this.takeOff([bx, bz]);                                    // LATER 690: the clip's velocity, uncut
      this.jumping = true;
      this.jumpDelay = JUMP_DELAY;
      this.jumpLock = JUMP_LOCK;
      this.start('launch', ACTION_SECONDS.launch);             // its clip's 2.21 s, or the landing: whichever first
    } else {
      this.start('jump', ACTION_SECONDS.jump);
    }
    return true;
  }

  /**
   * JUMP-POP (an unpublished note; the owner's choice of 2026-12-21, LATER 3071;
   * reading, pending review): a flinch taken pops the standing jump. `FUN_005a2690` under a one-shot top (D:L460011;
   * `Jump`'s motion is not looped, D:L440810) calls `FUN_0058a4d0(actor, 0)` (D:L460018), which pops while the top is
   * not a stance's idle (D:L446762-446768), then pushes the flinch (D:L460019). The pop's end handler has no case for
   * `Jump` (`FUN_00589aa0` D:L446538-446725): no landing clip, no move of the body -- its feet are on the floor -- and
   * no jump lock (`+0x135c` is written by the running jump D:L440822 and a landing D:L466889 alone). The pop does
   * not touch a stance request; the hit itself wrote it before (`layHitStance`, HS-064 part 4). A body off the floor is not this rule's:
   * the fall covers its flinch (PAR-65). The room (`room.ts` `flinch`) and the page (`./walk` `setFlinchPose`, its
   * re-runs) both ask it here. True when a jump came off.
   */
  flinchPopsJump(): boolean {
    if (this.inAir || this.action_?.name !== 'jump') return false;
    this.endBody('flinch');
    return true;
  }

  /**
   * PAR-79 (`COVERED_HOLDS`): a reload hold the fall is pushed over is kept, covered, its clock standing from the cover's
   * tick, whose advance the original does not make (only the top advances, `FUN_0057a330` D:L438708) -- this tick's,
   * when its clocks ran before the body left the floor (`clocked`). PAR-82: not when the room or the page says the fall
   * covers none (`holdCovered`: the m203's stand-in).
   */
  private coverHold(): void {
    const h = this.hold_;
    if (h && COVERED_HOLDS.has(h.clip) && (this.holdCovered?.() ?? true)) this.coveredHold_ = { ...h, t: h.t - this.clocked };
  }

  /**
   * Leaves the floor: the velocity across it carried (`actor+0x1350 = +0x38`), the fall from 0. LATER 690 (reading,
   * pending review: atlas-parity's read `w-later690-jump/reading.md` sha256 8fdc3ddd...): the running jump and the
   * walk-off carry the UNCUT clip velocity -- `+0x38..+0x40` into `+0x1354..+0x135c` (D4:L481403-481405), `+0x38` from
   * `+0x64`, the clip's `+0x2c` in the world at the resolution's tail (D4:L454198-454200); the walls and a jam cut only
   * the displacement `+0xf44` -- so they pass `bodyVelocity_`, and the first air solve takes its into-face part
   * (D4:L453823-453828; `resolveSegments`' air branch). `carry` defaults to the cut velocity (the traversal seam's).
   * Not modelled (the Fable review on ATLAS, 2026-11-28, F2/F3): r0004 zeroes `+0x38` before the walk-off's copy when `+0x105f` bit 2 is set
   * (D4:L481273-481280); the original's carry also holds the one-frame push `node+0x1a4` (D4:L455111) and a y word in
   * the cut's dot (D4:L453823-453824), which the port carries neither of. A `glideAi` walk-off takes the follower's velocity (`bodyVelocity_` cleared).
   */
  private takeOff(carry: readonly [number, number] = [this.state.vx, this.state.vz]): void {
    this.leaveWalkedGround();                                    // C88b (2), row 2 (e): no frame height, no contact through a fall
    this.stopSlide();                                            // airborne: the slide stops (research 201 §3)
    this.coverHold();                                            // PAR-79
    this.endHold('replaced');                                    // off the floor, the fall's clip takes the stack
    this.endBody('replaced');                                    // the action on it, the victory dance with it
    this.groundBefore = this.ground_;
    this.inAir = true;
    this.landing_ = null;
    this.airTime = 0;
    this.airClock.reset();                                       // the flight's game frames start here
    this.launchPopped_ = false;                                  // a pop with the last landing is not this flight's
    this.airFrom_ = null;                                        // LATER 1713: the first air frame starts at the first air tick
    this.airHit = [this.state.x, this.state.z];                  // AIR-PROBE: the last ground probe's hit (`airHit`)
    this.state.vy = 0;
    this.carried = [carry[0], carry[1]];
  }

  /** Feeds `seconds` of real time in and runs the whole ticks it makes, `afterTick` after each; returns how many ran. */
  /** How many ticks `advance(seconds)` would run now (the page spreads a frame's look over them: NET-LOOK round 3). */
  ticksFor(seconds: number): number {
    let acc = this.accumulator + Math.max(0, seconds), n = 0;
    while (acc >= TICK - 1e-9 && n < MAX_TICKS) { acc -= TICK; n++; }
    return n;
  }

  advance(seconds: number, input: WalkInput, afterTick?: () => void, beforeTick?: () => WalkInput): number {
    this.accumulator += Math.max(0, seconds);
    let ticks = 0;
    while (this.accumulator >= TICK - 1e-9 && ticks < MAX_TICKS) {
      // MULTIPLAYER (web sprint 3, W3.R8): a command stream sets each tick's look, buttons and stick before it runs.
      this.tick(beforeTick ? beforeTick() : input);
      afterTick?.();
      this.accumulator -= TICK;
      ticks++;
    }
    if (this.accumulator >= TICK) this.accumulator = 0;          // a backlog past MAX_TICKS is dropped, not run
    return ticks;
  }

  /** Drops the part-tick in hand, so the eye is exactly over the feet: after a run of ticks driven by hand. */
  settle(): void {
    this.prev = { x: this.state.x, y: this.state.y, z: this.state.z };
    this.accumulator = 0;
    this.restDrawn();
  }

  /** MISSION R8: the drawn height back on the simulated one (a placing, a settle). */
  private restDrawn(): void {
    const y = this.state.y;
    this.airFrom = this.airTo = this.drawPrevY = this.drawCurY = this.tickEndY = y;
    this.airDrawPrev = this.airDrawCur = false;
    this.drawOffset = [0, 0, 0];
    this.drawOffsetPrev = [0, 0, 0];
  }

  /** The eye, 15.4 over the feet, drawn between the last two ticks by the time left over in the accumulator. */
  eye(): [number, number, number] {
    const [x, y, z] = this.drawnFeet();
    return [x, y + EYE_HEIGHT, z];
  }

  /** How far the page's time is into the next tick, 0..1: what the view is drawn between the last two ticks by. */
  alpha(): number {
    return Math.max(0, Math.min(1, this.accumulator / TICK));
  }

  /**
   * The feet between the last two ticks (`alpha`), the height as simulated: what the shot's eye stands on (`./walk`
   * `fireAim`), so the claim the room checks is the one it always was (MISSION R8 draws, it does not simulate).
   */
  tickFeet(): [number, number, number] {
    const s = this.state, t = this.alpha();
    return [this.prev.x + (s.x - this.prev.x) * t, this.prev.y + (s.y - this.prev.y) * t, this.prev.z + (s.z - this.prev.z) * t];
  }

  /**
   * The feet as drawn: `tickFeet`, but in the air (and the tick it lands) the height between the last two game frames'
   * by `airClock.alpha()` -- MISSION R8's interpolation, a known deviation (see `airFrom`): where the body is drawn,
   * so it moves with the drawn camera.
   */
  drawnFeet(): [number, number, number] {
    const feet = this.tickFeet(), t = this.alpha();
    if (this.airDrawCur || this.airDrawPrev) {
      // A move of `state.y` since the tick's end (the net client's nudge) shows as it does on the ground: by `t`.
      feet[1] = this.drawPrevY + (this.drawCurY - this.drawPrevY) * t + (this.state.y - this.tickEndY) * t;
    }
    // LATER 96: the drawn-only offset, between the last two ticks' (`drawOffset`).
    const p = this.drawOffsetPrev, o = this.drawOffset;
    for (let a = 0; a < 3; a++) feet[a] = feet[a]! + p[a]! + (o[a]! - p[a]!) * t;
    return feet;
  }

  /**
   * One 60 Hz step. The jump lock and the action's clock run down first. Airborne: the fall (`fall`). Holding the
   * mover: a landing clip carries the landing's velocity down at `CARRY_DECAY`; a stance transition stands still; the
   * standing jump moves by the stick at the stance's top speeds (`FUN_0057a330`). Otherwise the ground state: the
   * stick through the throttle ramp (`throttleStep`), the velocity from the stance's bands (`locomotion`), then the
   * move in sub-steps, each sliding off the walls and standing on the floor. The boost of `GroundWish` is not read:
   * the walk has none (W2.R2; the owner's ruling of the motion workstream).
   */
  tick(input: WalkInput, dt: number = TICK): void {
    this.followLauncherSet();                                    // LATER 504: the launcher's set kneels or stands the mover
    this.drawOffsetPrev = [this.drawOffset[0], this.drawOffset[1], this.drawOffset[2]];   // LATER 96: drawn only
    this.fell = false;
    this.tickFromX = this.state.x; this.tickFromZ = this.state.z;   // HOTFIX BRIDGE-WEDGE: the push-out's reach
    if (this.wedgeArmed > 0 && !this.inAir) this.wedgeArmed--;
    this.walkTick_ = true;                                       // LATER 1148: the moves of this tick are a game frame's ticks
    this.walkDt_ = dt;                                           // LATER 1194: a tick of a game frame's length is its own frame
    this.pushCutClip_ = null;                                    // C112 fold #2: no push cut on this tick yet
    try { this.step60(input, dt); } finally { this.walkTick_ = false; }
    // R4P-301: a tick whose ground state did not run still runs the plant's clock and raise (its gates closed).
    if (!this.plantTicked_) this.plantTick(false, dt, true);
    this.plantTicked_ = false; this.plantYaw_ = this.state.yaw;
    this.throttleFrames();                                       // THROTTLE-FRAME (R8.1): a frame's end after its tick's stick
    if (dt > 1.5 * TICK || throttleFrameEnds(this.throttleTick)) this.weaponCacheFrameEnd();   // LATER 1578 (`WEAPON_CACHE_READING`)
    for (let f = this.tiltClock.advance(dt); f > 0; f--) this.tiltTick();   // PRONE-TILT: FUN_00548090 once a game frame (D:L417863)
    // LATER 1005: the frame's pick becomes the next frame's mask at the frame's end, after every probe of the frame (the
    // tilt's too; D4:L456459-456462 before D4:L456517) -- the airborne frames' clock in the air (`fall`), the throttle's
    // frames on the ground.
    if (this.fell ? this.airFrameEnded_ : throttleFrameEnds(this.throttleTick)) this.floorRegion_ = this.pickRegion_;
    this.clocked = 0;                                            // PAR-79: between ticks, no clock ran
    this.drawTick();
  }

  /**
   * PRONE-TILT (`./rootTilt`, research 217 s7): `FUN_00548090` once a 30 Hz game frame after the move (`tiltClock`;
   * PRONE-TILT-2, the EPH pass's Q2), as `FUN_005506a0` runs it once an actor tick after `FUN_005483d0` (D:L417825, D:L417863): the root's tilt from the top play (`tiltTop`) and, only on a tick the
   * rule writes (`w > 0`, the one read of `+0x410`, D:L413259), the floor under the feet picked again (`tiltFloorNormal`).
   * It reads the simulation and changes none of it. [The pick's order against the rule within the original's frame
   * (`FUN_00550570` D:L417771 calls `FUN_005b0420`) is not read; the port takes the floor this tick's move ended on. The
   * mover's own pick in `slideOrMove` is at the tick's start position, before the move, so it is not `+0x410`'s and is
   * not reused.]
   */
  private tiltTick(): void {
    const s = this.state;
    const top = this.tiltTop();
    this.rootTilt_ = stepRootTilt(this.rootTilt_, {
      normal: () => this.tiltFloorNormal(), yaw: s.yaw, span: tiltWindowOf(top.clip), phase: top.phase,
      prone: this.posture_ === 'prone' && !top.diving, proneTransition: top.proneTransition, diving: top.diving,
      airborne: this.inAir, deadTop: this.dead_, corpse: this.dead_,
    });
  }

  /**
   * PRONE-TILT: the floor hit's normal under the feet after the move (`FUN_005b0420`'s pick: the port's `selectFloor` from
   * the feet + `probeLift`), kept as it was when the pick misses (D:L467049-467070). Asked by the rule only
   * when it writes. The original copies the normal only when `FUN_0059acd0(hit+0x1c)` is 0 (D:L467123-467134) -- no owner, or
   * one that is not a `CSealEx` with its `+4` set (its dynamic cast, type descriptors ELF 0x65c238 `CSealEx` from 0x65c220 `zdb::CNodeEx`,
   * `FUN_0059acd0` D:L456241-456258), else the normal is kept (D:L467136-467140). The port's floors are the map's collision
   * polygons alone (`groundGrid`: `worldmodel` owners, no actor), so that branch does not arise here (research 217 s7.1).
   */
  private tiltFloorNormal(): [number, number, number] {
    const s = this.state;
    const floor = selectFloor(probeGround(this.grid, s.x, s.z, this.layers()), s.y + this.probeLift(), s.y);
    if (floor) this.tiltNormal_ = [floor.normal[0], floor.normal[1], floor.normal[2]];
    return this.tiltNormal_;
  }

  /**
   * PRONE-TILT: the top play as `FUN_00548090` reads it (`FUN_00555170(actor+0x1c0)`, D:L413206): a traversal move's
   * clip (the dive's phase its key over its own clip's keys, `DIVE_KEYS_OF`), else the kit's hold on the stack's top (PAR-85), else the action,
   * else the ground play of the posture (`GROUND_PLAY_PHASE`). A one-shot's phase is its run's share of (n - 1) / n
   * (`oneShotPhase`, `FUN_0028c4f0`); a transition played backwards from its end. The dead's posture-8 top is the port's
   * `dead_` (`TiltInput.deadTop`).
   * Public and read-only for instruments (the EPH tilt instrument reads the top clip and phase by this name): it reads the
   * walker's state and changes none of it; renaming it breaks them.
   */
  tiltTop(): TiltTop {
    const moves = this.driver as (TickDriver & { pose?(): TraversalPose | null; inDive?(): boolean }) | null;
    const pose = moves?.pose?.() ?? null;
    if (pose) {
      const diving = moves?.inDive?.() === true;
      return { clip: pose.clip, phase: traversalPhase(pose.frame, diving, pose.clip), diving, proneTransition: false };   // GUARD-ANIM-SET: the drawn dive's keys
    }
    const h = this.hold_;
    if (h) return { clip: h.clip, phase: oneShotPhase(h.seconds > 0 ? h.t / h.seconds : 1, HOLD_CLIPS[h.clip].frames, false), diving: false, proneTransition: false };
    const a = this.action_;
    if (a) {
      const frames = (ACTION_CLIPS as Readonly<Record<string, { frames: number }>>)[a.name]?.frames ?? 1;
      // PRONE-TILT-2 (4): an action with no `seconds` (the knock's falls, run till the landing) by its clip's own length.
      const length = a.seconds ?? (ACTION_SECONDS as Readonly<Record<string, number>>)[a.name] ?? null;
      const progress = length !== null && length > 0 ? a.t / length : 0;
      return {
        clip: actionClipOf(a.name) ?? '', phase: oneShotPhase(progress, frames, a.reversed), diving: false,
        proneTransition: a.name === 'crouchToProne' || a.name === 'standToProne',
      };
    }
    return { clip: groundClipOf(this.posture_), phase: GROUND_PLAY_PHASE, diving: false, proneTransition: false };
  }

  /** PRONE-TILT: the skeleton root's tilt as the last tick left it (`./rootTilt` `RootTiltState`; `up` in the body's frame). */
  get rootTilt(): RootTiltState {
    return { q: this.rootTilt_.q && [...this.rootTilt_.q], up: [...this.rootTilt_.up] };
  }

  /** PRONE-TILT: the floor hit's normal the tilt last read (`actor+0x410`; picked on the ticks the rule writes), world axes. */
  get tiltNormal(): [number, number, number] {
    return [...this.tiltNormal_];
  }

  /** The saved floor normal (`actor+0x1344..+0x134c`; `floorNormal_`), world axes, a copy. */
  get floorNormal(): [number, number, number] {
    return [this.floorNormal_[0], this.floorNormal_[1], this.floorNormal_[2]];
  }

  /** LATER 1005: the ground record's layer mask for this frame's probes (`floorRegion_`; `SetMask` over `GetRegion`). */
  private layers(): number {
    return regionMask(this.floorRegion_);
  }

  private setFloorNormal(n: readonly number[]): void {
    const f = this.floorNormal_;
    f[0] = n[0]!; f[1] = n[1]!; f[2] = n[2]!;
  }

  /**
   * PRONE-TILT-2 (1): posture word 2 as `FUN_00594600` tests it (`+0x174`, D:L452817): prone, and not in the dive (the
   * dive's posture word is 6; the port's posture is prone through it, so the dive is taken off as `tiltTick` does).
   */
  get aimProne(): boolean {
    if (this.posture_ !== 'prone') return false;
    const moves = this.driver as (TickDriver & { inDive?(): boolean }) | null;
    return moves?.inDive?.() !== true;
  }

  /**
   * MISSION R8 (see `airFrom`): the drawn height at this tick's end -- in the air, between the last two game frames'
   * heights by `airClock.alpha()`; on the ground, the simulated one. Reads the simulation, changes none of it.
   */
  private drawTick(): void {
    const y = this.state.y;
    if (!this.fell) this.airFrom = this.airTo = y;
    // The previous sample carries any move of `state.y` since its tick's end (the net client's correction nudges it
    // after the tick): `prev.y` is the height this tick began from.
    this.drawPrevY = this.drawCurY + (this.prev.y - this.tickEndY);
    this.airDrawPrev = this.airDrawCur;
    this.airDrawCur = this.inAir && this.fell;
    this.drawCurY = this.airDrawCur ? this.airFrom + (this.airTo - this.airFrom) * this.airClock.alpha() : y;
    this.tickEndY = y;
  }

  /**
   * The tick's clocks alone (`step60`'s first part): the jump's lock, the overlay, the action -- its end and what follows
   * it -- and the kit's hold. LOW-1 (web research 223 s6): the room's dropped backlog runs them over the ticks between
   * its presses (`elapse`) with the body held, so a clip one press started has run out by the next as on the page.
   */
  private runClocks(dt: number, cutsNow = false): void {
    this.jumpLock = Math.max(0, this.jumpLock - dt);
    const o = this.overlay_;
    if (o) { o.t += dt; if (o.t >= o.seconds - 1e-9) this.endOverlay('complete'); }
    const a = this.action_;
    if (a) {
      // LATER 1691: the held fall's clip at 3.0 and the gate, on the ground only (the original's PostCheckDIDown runs on
      // grounded frames, D4:L508029-508066 / D4:L508134-508171; the review's F3).
      const held = this.knockHold_ !== null && !this.inAir;
      a.t += held ? dt * KNOCK_LAND_GATE_READING.rate : dt;
      if (held && this.knockGate()) return;                      // LATER 1691: the gate pushed `Land`
      // PAR-80: a swap's play comes off on the driver's end test (`swapPlayedOut`), the others at their last key. On
      // that tick the standing swap (0x35) is asked the stick first and no end refusal (FUN_00550ef0 D:L418180-418193),
      // so a stick past 0.1 (`cutsNow`: step60's `stickCuts`) leaves it for `interrupted`'s cut; the crouched and prone
      // ones are never cut. PAR-84: the launcher's raise and still lower too, pushed before the driver on their press's
      // frame as the swap is (D:L476734 -> D:L461878-461886), off on the 84th / 82nd command (`playedOutCommand`).
      const swap = a.name === 'swapStand' || a.name === 'swapCrouch' || a.name === 'swapProne'
        || a.name === 'rifleToLauncher' || a.name === 'pistolToLauncher' ? ACTION_CLIPS[a.name] : null;
      if (swap ? swapPlayedOut(a.t, swap.playback, swap.frames) && !(cutsNow && a.name === 'swapStand')
        : a.seconds !== null && a.t >= a.seconds - 1e-9) {
        // DEATH_LANDING_GETUP_PLACEHOLDER: offline the deadly fall's `Land forward` gets up (`Get up forward`); dead
        // (online, the server's fall death) it holds its last key, as the game's SEAL dies in it (FUN_005af590). A blast's
        // knock-down landing (BLAST KNOCK, `knockLanding_`) gets up as the game's own (L446653-446700) unless dead.
        if (a.name === 'landDeath') {
          if (this.dead_ || (!DEATH_LANDING_GETUP_PLACEHOLDER && !this.knockLanding_)) a.t = a.seconds ?? a.t;
          else this.startGetUp('getUp', 'complete');
        } else if (a.name === 'landBackwards') {                  // BLAST KNOCK
          if (this.dead_) a.t = a.seconds ?? a.t;
          else this.startGetUp('getUpBackwards', 'complete');
        } else {
          if (a.name === 'launch' && this.inAir) this.launchPopped_ = true;   // `fall`: no air push on this frame (D:L418169, D:L418193)
          this.endAction('complete');                              // a get-up's end stands the SEAL (m-1)
        }
      }
    }
    this.runHold(dt);
    // PARITY-1 close: the victory dance run out on the last tick's step (its clock is the root's, `victoryStep`) comes
    // off with the clocks, so the pending stance is asked after it as after every one-shot (PENDING_STANCE_RETRY_READING).
    const d = this.dance_;
    if (d && d.elapsed >= d.seconds) this.endVictory('complete');
  }

  /**
   * R0004-MOVER row 7, Codex C86 (2) (reading, pending review): the clocks of an AI body the follower moves by `glideAi`
   * on the floor (match `hostageFollow.ts` `physics`, each frame it is neither thrown nor in a traversal) -- the body's
   * Tick advances its action stack every frame (r0004 `FUN_00556050` -> `FUN_0057f580` at D4:L457158; r0001
   * `FUN_00550ef0` -> `FUN_0057a330` at D:L418454) for a body past its returns: `+0x105c` bit 6 clear (D4:L456765-456767),
   * no controller (D4:L456775-456778), the controller's +0x10 answering 0 (D4:L456782-456785; `CSealCtrlAi`'s is r0001
   * `FUN_0056fd00`, whose only return is 1, D:L433519) and the posture word 8, dead (D4:L456804-456806; the port never
   * clocks a dead hostage here). `runClocks` alone, nothing moved; a still body's landing comes off at its clip's end. The
   * command's cut is `cutAi`, asked by the follower's move (the fresh review's F1).
   */
  clockAi(dt: number): void {
    this.runClocks(dt);
  }

  /**
   * R0004-MOVER row 7, the fresh review's F1 (reading, pending review): the Tick's cut of an AI body's action by its
   * command, asked by the follower's floor move with that frame's command (`forward`, `right` the controller's axes, the
   * turn `this.turn` over `turn_maxrate`) before the glide. r0004's Tick reads the body's stick (`FUN_005b5660`, D4:L456861)
   * and, while the top action is the one the frame began with and CanInterrupt allows (`FUN_0058d250`
   * D4:L486176-486238; its AI branch, D4:L486197-486207, refuses only ids 100, 99, 0x19, 0x13, 0x11 and one run-time id,
   * so Jump land and Jump land hard stay cuttable) or the action is 0x35, any axis past 0.1 cuts it (D4:L456866-456895),
   * before the clock (D4:L457158); an AI body's stick is its controller's command (r0004 `FUN_00557080`
   * D4:L457317-457319; r0001 `FUN_00551ec0` D:L418613-418615). The phase test is the player's (`pastNoInterrupt`, LATER
   * 1710's reading of D4:L486211-486226), on the clock as this frame's `clockAi` left it: the port's follower clocks at the
   * frame's start, where the original's clock of the frame before has run, and skips the landing frame's own clock (the
   * thrown tick lands), so the phase each frame equals the original's at its cut. Jump land (NoInterrupt 0) is cut on the
   * first frame after the touchdown, Jump land hard (0.35 of playback 1 x 19/20) once its clock passes 0.3325 s -- the
   * tenth game frame. The knock's clips (`landDeath`, `landBackwards`) and the airborne ones are not asked (a thrown body
   * is ticked). True when it cut.
   */
  cutAi(forward: number, right: number): boolean {
    const a = this.action_;
    if (this.inAir || !a || !(a.name in ACTION_CLIPS)) return false;
    if (a.name === 'launch' || a.name === 'fall' || a.name === 'landDeath' || a.name === 'landBackwards') return false;
    if (!this.pastNoInterrupt({ name: a.name as keyof typeof ACTION_CLIPS, t: a.t, reversed: a.reversed })) return false;
    if (!this.stickCuts(forward, right)) return false;
    this.endAction('cut');
    return true;
  }

  /**
   * LOW-1 (web research 223 s6): `ticks` of the clocks (`runClocks`) with nothing moved -- no stick, no fall, no root
   * travel: the room's dropped backlog's real time between its presses, credited no movement. A traversal's move (the
   * driver's tick) is not run.
   */
  elapse(ticks: number, dt: number = TICK): void {
    for (let i = 0; i < ticks; i++) this.throttleFrames();       // THROTTLE-FRAME (R8.1): the ticks were the page's, so the frames run on
    if (this.driver?.owns?.(this)) return;                       // a traversal has the tick: `step60` runs no clock either
    for (let i = 0; i < ticks; i++) { this.runClocks(dt); for (let f = this.tiltClock.advance(dt); f > 0; f--) this.tiltTick(); }   // PRONE-TILT: once a game frame
  }

  /** `tick`'s step itself: the simulation, unchanged by the drawing. */
  private step60(input: WalkInput, dt: number): void {
    const s = this.state;
    this.prev = { x: s.x, y: s.y, z: s.z };
    if (dt > 1.5 * TICK || this.startsGameFrame()) this.obstacleResolved_ = false;   // C67 (3): a new frame's applier may store again
    this.landedPop = false;                                      // PAR-62: the cut asked again from this tick (`cutAsked`)
    if (this.scoped) {
      // FUN_005966a0 453818-453821: the pad's axes (each clamped, `./moveStick`) x 0.2 in the 9x view or a scope.
      const clamp = (v: number): number => Math.max(-1, Math.min(1, v));
      input = { ...input, forward: clamp(input.forward) * SCOPED_STICK, right: clamp(input.right) * SCOPED_STICK };
    }
    // PAR-64: the pad's stick as FUN_00551ec0 copies it before the driver (D:L418613-418615): what every cut reads.
    this.captureMoveInput(input);
    const cutStick = this.cutStick_;
    this.bodyVelocity_ = null;                                   // LATER 676: written again only by a ground move
    const owned = this.driver?.tick(this, input, dt) ?? false;   // TRAVERSAL SEAM: a ladder or a climb has the tick
    this.wallHits_ = [];                                         // PB-3b: the driver has read the last move's hits
    if (this.diveLanding_ && !this.diveCurrent()) this.diveLanding_ = false;   // LATER 1816: the landing's dive ended
    if (owned) { this.obstacleFrame_ = null; return; }            // R0004-MOVER row 1: no frame's push outlives a traversal's tick
    this.runClocks(dt, !this.inAir && this.stickCuts(cutStick.forward, cutStick.right));   // PAR-80: asked below
    this.clocked = dt;                                           // PAR-79: a cover on this tick stands from before it (`takeOff`)
    if (this.askSkipped_) this.askSkipped_ = false;              // a climb cut on this tick: its kept request is asked on the next
    else this.retryStance();                                     // FUN_00552d60 each frame (PENDING_STANCE_RETRY_READING)
    // The pad reader clamps each axis to +-1 and never puts the pair in the unit disc (`./moveStick`): a full
    // diagonal is (1, 1), which the standing blend takes as min(1, |stick|) and prone as one axis at 1.
    let forward = Math.max(-1, Math.min(1, input.forward)), right = Math.max(-1, Math.min(1, input.right));
    // FUN_00584c60 saves these before the crouch/run decision (D:L444137-444145).
    // Its crouch normalization also precedes slope/water scaling (research 86 section 5.3).
    const crouchForward = forward, crouchRight = right;
    if (!this.inAir && this.driver?.stickScale) [forward, right] = this.driver.stickScale(this, forward, right);   // TRAVERSAL SEAM: slope, water (stand, crouch; prone reads the saved pair, B-26)
    if (this.inAir) { this.obstacleFrame_ = null; this.fall(dt, forward, right); return; }   // `OBSTACLE_PUSH_PATHS_READING`: no push in the air
    if (this.interrupted(cutStick.forward, cutStick.right, dt)) {   // FUN_00587c20: cut; the ground state takes over
      const cut = this.action_!;
      if (cut.name === 'landDeath') {
        if (this.dead_ || (!DEATH_LANDING_GETUP_PLACEHOLDER && !this.knockLanding_)) this.holdDeathLanding('landDeath', 'cut');   // dead: stays down
        else this.startGetUp('getUp', 'cut');
      } else if (cut.name === 'landBackwards') {                  // BLAST KNOCK
        if (this.dead_) this.holdDeathLanding('landBackwards', 'cut');
        else this.startGetUp('getUpBackwards', 'cut');
      } else if (cut.name === 'swapStand') {
        // FUN_00550ef0 418226-418245: the standing swap cut by the stick goes on as `Moving rifle -> Pistol` over the
        // locomotion, at the phase it had reached, on the second channel's clock (phase x playback x (n-1)/n, as the
        // reload's carry-over, 418213).
        const seconds = SWAP_OVERLAY_SECONDS;
        const phase = Math.min(1, cut.t / ACTION_SECONDS.swapStand);
        this.endBody('cut');
        this.overlay_ = { clip: SEAL_ANIMS.swapMoving, serial: ++this.serial, t: phase * seconds, seconds, reversed: cut.reversed };
      } else this.endAction('cut');                               // a get-up cut alive stands the SEAL too (m-1)
    }
    const dance = this.dance_;
    if (dance) {
      // PARITY-1 close: its end through the model (`endVictory`, heard by `onActionEnd`) -- dead (`death`), its clock run
      // out (`complete`), the stick or the turn past `INTERRUPT_STICK` (`cut`). An action or a hold takes it off as it
      // starts (`endBody`, `hold`); one found on top here is the same `replaced`.
      const cut = Math.abs(cutStick.forward) > INTERRUPT_STICK || Math.abs(cutStick.right) > INTERRUPT_STICK
        || Math.abs(this.turn / SEAL_TUNING.turnMaxRate) > INTERRUPT_STICK;
      const end: ActionEndReason | null = this.dead_ ? 'death' : this.action_ || this.hold_ ? 'replaced'
        : dance.elapsed >= dance.seconds ? 'complete' : cut ? 'cut' : null;
      if (end) this.endVictory(end);
      else {
        s.stickForward = forward; s.stickRight = right;           // read, not obeyed: the clip's root alone moves the SEAL
        this.clipRead(forward, right, crouchForward, crouchRight);   // LATER 1219: read, not obeyed
        this.victoryStep(dt);
        return;
      }
    }
    // The door-open body hold (the owner, 2026-11-07; research 92 section 2, "The body under the door clip"): a door's
    // `Open door` (or kick) pushed on top -- `FUN_00588bc0` puts it over whatever plays (D:L487256-487260) -- owns the
    // body as a hold does: no ground state (`FUN_00550ef0` D:L418171-418203), the clip's root alone along the facing
    // (`FUN_0028c250` D:L438910), the stick read and not obeyed. The command whose stick or turn passes 0.1 once the
    // window lets the cut (`cuttable`: past `NoInterrupt`, `FUN_00587c20` D:L445550-445556; D:L418180-418185) pops it
    // first, and the ground state runs on that command (`FUN_005870e0` D:L418203) -- the owner ends the window there.
    const pushed = this.pushedOnTop?.() ?? null;
    this.topPushMoved_ = false;
    const pushCut = pushed !== null && pushed.cuttable && this.cutAsked && this.stickCuts(cutStick.forward, cutStick.right);
    if (pushCut) this.pushCutClip_ = pushed.clip;                  // C112 fold #2: popped here, the window closed after
    if (pushed && !pushCut) {
      this.topPushMoved_ = true;                                  // CORRECTION-BLOCKED-CONVERGES (`ownMotion`): the clip's root moves it
      const c = PUSHED_CLIPS[pushed.clip];
      s.stickForward = forward; s.stickRight = right;
      this.clipRead(forward, right, crouchForward, crouchRight);     // LATER 1219: read, not obeyed
      this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
      const [tx, tz] = this.clipVelocity(pushed.clip, c, oneShotSeconds(c.playback, c.frames), pushed.t, false);
      const yaw = (s.yaw * Math.PI) / 180, co = Math.cos(yaw), sn = Math.sin(yaw);
      s.vx = tx * co + tz * sn;
      s.vz = -tx * sn + tz * co;
      this.pushedMove_ = pushed.clip;                            // C89-1: the push is the top the body push reads (`pushApart`)
      this.slideOrMove(forward, right, dt);
      this.pushedMove_ = null;
      return;
    }
    const hold = this.hold_;
    if (hold && !this.action_) {
      if (this.holdCut(cutStick.forward, cutStick.right)) this.endHold('cut');   // FUN_00587c20: cut; the ground state takes over
      else {
        // The kit's one-shot on top of the stack: no ground state (FUN_00550ef0 418172-418246); the clip's root alone
        // moves the SEAL (FUN_0028c250), along the facing. The stick is read, not obeyed.
        s.stickForward = forward; s.stickRight = right;
        this.clipRead(forward, right, crouchForward, crouchRight);   // LATER 1219: read, not obeyed
        this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
        const [tx, tz] = this.clipVelocity(hold.clip, HOLD_CLIPS[hold.clip], hold.seconds, hold.t, false);
        const yaw = (s.yaw * Math.PI) / 180, c = Math.cos(yaw), sn = Math.sin(yaw);
        s.vx = tx * c + tz * sn;
        s.vz = -tx * sn + tz * c;
        this.slideOrMove(forward, right, dt);
        return;
      }
    }
    const held = this.action_?.name;
    if (held === 'hit' || held === 'hitStomach' || held === 'landDeath' || held === 'getUp'
      || held === 'landBackwards' || held === 'getUpBackwards'
      || held === 'standToCrouch' || held === 'crouchToProne' || held === 'standToProne'
      || held === 'swapStand' || held === 'swapCrouch' || held === 'swapProne' || held === 'proneCover'
      || held === 'rifleToLauncher' || held === 'pistolToLauncher' || held === 'swapRifleExchange' || held === 'swapRifleClaim') {
      // The clip's own root motion carries the mover (FUN_0028c250), key by key, along the facing -- backwards for a
      // transition played backwards (getting up). The ground state does not run (FUN_005870e0). PAR-84: the launcher's
      // raise and still lower (backwards) too: a one-shot on top, no ground state (FUN_00550ef0 D:L418171-418203).
      s.stickForward = forward; s.stickRight = right;
      this.clipRead(forward, right, crouchForward, crouchRight);     // LATER 1219: read, not obeyed
      this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
      const act = this.action_!;
      // A dead SEAL's `Land forward` held at its last key has no root travel left: the body stays where it fell.
      const ended = act.seconds !== null && act.t >= act.seconds - 1e-9;
      let [tx, tz] = ended ? [0, 0] : this.actionVelocity(held, act.t, act.reversed);
      // MOVE-1: `FUN_0054d9a0`'s push under 0x13, 8 units of local z over the clip, signed by the reverse flag
      // (`CROUCH_PRONE_PUSH_READING`) -- every stance mode and the bots (H392, the owner 2026-11-14: "Always the original's").
      if (held === 'crouchToProne' && !ended) {
        const c2p = ACTION_CLIPS.crouchToProne, period = (c2p.playback * (c2p.frames - 1)) / c2p.frames;   // anim+0x10 x FUN_0028ada0
        tz += ((act.reversed ? -1 : 1) * CROUCH_PRONE_PUSH_READING) / period;
      }
      const yaw = (s.yaw * Math.PI) / 180, c = Math.cos(yaw), sn = Math.sin(yaw);
      s.vx = tx * c + tz * sn;
      s.vz = -tx * sn + tz * c;
      this.slideOrMove(forward, right, dt);
      return;
    }
    if (held === 'land' || held === 'landHard') {             // FUN_0054d9a0: the carried velocity, running down
      s.stickForward = forward; s.stickRight = right;          // FUN_0057a330: actor+0x248 = +0x244 each tick
      this.clipRead(forward, right, crouchForward, crouchRight);     // LATER 1219: read, not obeyed
      this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
      const [cx, cz] = this.carried, c = Math.hypot(cx, cz), cut = CARRY_DECAY * dt;
      this.carried = c <= cut ? [0, 0] : [cx - (cx / c) * cut, cz - (cz / c) * cut];
      [s.vx, s.vz] = this.carried;
      this.slideOrMove(forward, right, dt);
      return;
    }
    // IDLE-FRAME (`idleRead`): a centre between two game frames' ends is not read; the frame's end judges it.
    const [readForward, readRight, readCrouchForward, readCrouchRight] = this.idleRead(forward, right, crouchForward, crouchRight);
    forward = readForward; right = readRight;
    const v = held === 'jump' ? this.jumpControl(forward, right, dt) : this.locomote(forward, right, dt, readCrouchForward, readCrouchRight);
    const yaw = (s.yaw * Math.PI) / 180;
    // The camera looks down its own -z (`camera.ts`): forward is (-sin, -cos), right is (cos, -sin).
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    s.vx = fx * v.forward + rx * v.right;
    s.vz = fz * v.forward + rz * v.right;
    // R4P-301: the plant overwrites the tick's displacement after the mover writes it (D4:L455116-455118), the
    // velocity left as it was. Standing still on the ground state's path: the stick at rest, posture standing.
    this.plantTick(held !== 'jump' && v.forward === 0 && v.right === 0 && this.stance_ === 'stand' && this.posture_ === 'stand', dt);
    this.slideOrMove(forward, right, dt);
  }

  /**
   * R4P-301: one tick of the foot plant (`./footPlant` `FootPlant.tick`); its displacement, if any, for `slideOrMove`.
   * LATER 1578 (research 391 section 11.13): the raise envelope's game frame is this walker's own -- it steps on the
   * tick that ends the frame (`throttleFrameEnds` of the number `throttleFrames` will give this tick, the tick the
   * weapon cache is taken on; a tick about a game frame long is its own frame), so the page's mover and the room's
   * step it on one command whatever each ran before. LATER 2725: `covered`, an action on top (the tick-end call).
   */
  private plantTick(standingStill: boolean, dt: number, covered = false): void {
    const s = this.state;
    this.plantTicked_ = true;
    const n = this.commandSeq !== this.throttleSeq ? this.commandSeq : this.throttleTick + 1;   // `throttleFrames`'s number
    this.plantStep_ = this.footPlant.tick({
      standingStill, turn: this.turn, raised: this.raised, player: this.idleFrame,
      yaw: s.yaw, prevYaw: this.plantYaw_, x: s.x, y: s.y, z: s.z, dt, slide: this.slidePushed_, covered,
      frames: dt > 1.5 * TICK || throttleFrameEnds(n) ? 1 : 0,
    });
  }

  /**
   * The steep-ground slide on every body tick except `Climb over` (`FUN_0054edf0` D:L416558-416561 — the driver's
   * early return). The hold, the root-motion actions, the landing carry and the victory dance all come here, and the
   * frame displacement replaces that tick's root (`+0xf44` / `+0xf4c`; research 201 §3). Leaving onto ground that
   * does not slide, still on the floor, faster than `land_fall_rate` is `FUN_005af590` (`land`'s slide-exit speed) --
   * which r0004's floor search mostly forestalls: a walkable floor found ahead zeroes the speed the frame before
   * (`slideFloorSearch`; research 391 s16), so a slide onto walkable ground ends with no landing, and the exit lands only
   * where the search met no walkable floor above its point (a short steep face, a lip the frame's distance cannot reach).
   * The port has no carry state, so the note's "not carrying" exception does not arise. In the air the slide just
   * stops (`stopSlide` from `takeOff` / `fall`): the fall's own contact classes that drop. The feet stay on the floor
   * by `move`'s snap, which stands in for `FUN_005b4f30`'s downward search (research 201 §27.3: about 90 probes).
   */
  private slideOrMove(forward: number, right: number, dt: number): void {
    const s = this.state;
    const planted = this.plantStep_;                             // R4P-301: this tick's plant step, taken on every path
    this.plantMoved_ = planted !== null && (planted[0] !== 0 || planted[1] !== 0);
    this.floorPushMoved_ = false;                                // CORRECTION-BLOCKED-CONVERGES (`ownMotion`): set where the push is laid
    this.plantStep_ = null;
    this.bodyVelocity_ = [s.vx, s.vz];                          // LATER 676: the clip's velocity, before the walls
    // L208: a seeded spawn's first frame stands on the record the seed wrote (normal up: no steep slide), not on a pick at
    // the seed column -- the original's frame builds its record from the MOVED position (`seed`).
    const floor = this.seeded_ ? null : selectFloor(probeGround(this.grid, s.x, s.z, this.layers()), s.y + this.probeLift(), s.y);
    const span = floor ? slideSpanOf(floor.poly.points, s.x, s.z) : null;
    const startSpeed = this.slideSpeed_;
    const frame = floor ? steepGroundFrame({
      normalY: floor.normal[1], normal: floor.normal,
      span, prone: this.stance_ === 'prone',
      speed: startSpeed, dt, vx: s.vx, vz: s.vz,
      kind: SLIDE_DISC_SURFACE_KIND, g: JUMP_TABLE.gravity, maxSlope: MAX_SLOPE_COS,
    }) : null;
    if (frame?.sliding && floor) {
      this.slideTicked_ = true;                                  // LATER 2725: the next non-sliding tick is the slide's exit
      const x0 = s.x, y0 = s.y, z0 = s.z;
      // R0004-MOVER HandleSliding (`r0004:0x00553be0`; research 391 s16; reading, pending review): the slide's floor
      // search along the frame's own displacement (`slideFloorSearch`, `SLIDE_SEARCH_READING`). Its place, as the
      // displacement builder `r0004:0x00552790` orders them: HandleSliding (D4:L455155), then the floor contact's push off
      // `+0x1100` (`0x0054f3a0`, D4:L455201, D4:L455208), then the obstacle slot's resolve off `+0x1120` (`0x0054f0a0`,
      // D4:L455223) -- here, the search, the contact push below, then `obstaclePushed` and its clears. A walkable floor found above the probe point zeroes the speed (D4:L455792-455795) after
      // the displacement is written: this frame still moves, and the next frame's exit finds the speed 0 -- no landing.
      // The clip's push is asked after the stop (D4:L455797-455801), so a stopped frame pushes no `Slide`: the clip stays
      // as the last frame left it (the original pops it only at the exit, D4:L455693-455698, or in the air).
      // Every layer: the search queries through the world's own record (`0x005bb370` D4:L511094-511107), whose mask is the
      // constructor's all-ones (D4:L201046) -- not the body's region mask, which goes on its own down-probe record only.
      // The vector's y it steps along (`SLIDE_SEARCH_READING.rise` 'plant'; LATER 2725): the plant writes the whole vector
      // before the driver (D4:L455116-455118 -> D4:L455545-455547, D4:L455556-455558) and the driver rewrites only its x
      // and z (D4:L455757-455758), so where the plant wrote this tick's step its y is the search's rise -- whole, a
      // position offset (the anchor's height less the feet's), while the distance is the tick's -- unless `Slide` is on
      // top (`slidePushed_`: the plant's gate fails). Else 0, the ground velocity's. The search's own: never the move's
      // (the driver rewrites `+0xf48` from its hit before the move, D4:L455785).
      const rise = planted && !this.slidePushed_ ? this.footPlant.rise ?? 0 : 0;
      const stops = slideFloorSearch({
        grid: this.grid, layers: ALL_LAYERS, defaultMaterial: this.grid.defaultMaterial ?? 0,
        x: x0, y: y0, z: z0, dx: frame.dx, dz: frame.dz, distance: frame.speed * dt,
        rise, maxSlope: MAX_SLOPE_COS,
      }).stops;
      this.slideSpeed_ = stops ? 0 : frame.speed;
      // Codex C117 (2): pushed, never popped here -- only the exit or the air pops `Slide` (`stopSlide`; D4:L455680-455698).
      if (!stops && frame.clip && !this.swapping()) this.slideClip_ = true;
      if (this.slideClip_) this.slidePushed_ = true;
      let dx = frame.dx, dz = frame.dz;
      let pushed = false;
      // r0004 (`STEEP_FLOOR_CONTACT_READING`): a body facing into a near-vertical floor whose slide has not started is
      // pushed off it along its horizontal normal, over the slide's own step.
      const n = floor.normal, h2 = n[0] * n[0] + n[2] * n[2];
      const yaw = (s.yaw * Math.PI) / 180;
      const backDotN = Math.sin(yaw) * n[0] + Math.cos(yaw) * n[2];
      const prone = this.stance_ === 'prone';
      // R4P-107 (`STEEP_FLOOR_CONTACT_PRONE_READING`, r4 0x5542e0-0x554328): prone takes the push with no `n_y` and no
      // facing test, at `max(7, |8 x back . n|)` (the driver's fabs: r0004 0x552e98, r0001 D:L416596).
      // review F2: r0004 returns before both blocks when the extent read fails (r4 0x554204): `span` null pushes nothing.
      if (startSpeed === 0 && h2 > 0 && span !== null && (prone
        || (span >= SLIDE_SPAN_MIN && n[1] < STEEP_FLOOR_CONTACT_READING.normalY && backDotN > 0))) {
        this.carried = [0, 0];
        const { gain } = STEEP_FLOOR_CONTACT_READING;
        const distance = prone
          ? Math.max(STEEP_FLOOR_CONTACT_PRONE_READING.min, Math.abs(STEEP_FLOOR_CONTACT_PRONE_READING.scale * backDotN))
          : STEEP_FLOOR_CONTACT_READING.distance;
        // The record's point is the floor's hit under the feet; the moved feet are the frame's (its y the feet's: the
        // port writes no `+0xf48`). `t` < 1: within `distance` in front of the face's plane, or behind it.
        const t = (n[0] * dx + n[1] * (s.y - floor.y) + n[2] * dz) / (distance * h2);
        if (t < 1) {
          pushed = true;                                         // only a push taken (LATER 841 keeps the rest)
          const k = distance * (1 - t) * gain, px = n[0] * k, pz = n[2] * k;
          dx = px >= 0 ? Math.max(dx, px) : Math.min(dx, px);
          dz = pz >= 0 ? Math.max(dz, pz) : Math.min(dz, pz);
        }
      }
      // LATER 833 (research 217 s2.8, "The push is a displacement, never a velocity"): the push raises the frame's
      // displacement only (`FUN_0054a6d0` stores `+0xf44` / `+0xf4c`, D:L414448-414462). The velocity `+0x64` was fixed
      // from the clip's before it (D:L416515-416520), and the move's tail copies `+0x38 = +0x64` (D:L413963-413965), which
      // a walk-off or a jump carries (D:L466972-466974; r0004 r4 0x552b00-0x552b50, 0x54e644-0x54e65c, 0x5b5a28-0x5b5a40).
      // So a pushed tick keeps the clip's velocity: as `dx / dt` the 4.2-u push was 252 u/s and threw a walk-off 282 u.
      if (!pushed) {
        s.vx = dt > 0 ? dx / dt : 0;
        s.vz = dt > 0 ? dz / dt : 0;
        if (JUMP_SPEED_SLIDE_READING === 'slide') this.bodyVelocity_ = [s.vx, s.vz];
      }
      [dx, dz] = this.obstaclePushed(dx, dz, dt);                // R0004-MOVER row 1: after the floor contact's push (held: the clears only)
      [dx, dz] = this.weaponLinePushed(dx, dz, dt);              // LATER 1578: the weapon line's push, last (held: as handed)
      this.slideFloorPoly_ = floor.poly;
      try { this.move(dx, dz); }
      finally { this.slideFloorPoly_ = null; }
      // FUN_005483d0: a stuck move writes no displacement (D:L413602-413611). After the walls resolve, a
      // downhill slide whose y is in [0, 0.01) clears the speed (D:L413912-413917) — a face the body cannot
      // descend does not keep accelerating. A negative entry the steep face refuses is not that case: clearing
      // it would re-project the stick every tick, and the gain would never turn the slide downhill.
      const dy = s.y - y0;
      const stuck = Math.hypot(s.x - x0, s.z - z0) < 1e-6 && (dx !== 0 || dz !== 0);
      if (stuck) { s.x = x0; s.y = y0; s.z = z0; s.vx = 0; s.vz = 0; }
      // Codex C84 (2): the tail zeroes the SPEED only (r0004 `0x0054cf30` D4:L454150-454152); the `Slide` clip stays on
      // until the driver's exit pops it (D4:L455693-455698) or the air does (`stopSlide`). *Was*: `stopSlide`, the clip too.
      if (frame.speed > 0 && dy >= 0 && dy < 0.01) this.slideSpeed_ = 0;
      return;
    }
    const was = this.slideSpeed_, pushed = this.slidePushed_, exit = this.slideTicked_;
    this.stopSlide();
    // LATER 2725 (research 391 s16.10, parts 2 and 3): r0004's plant writes the frame's WHOLE vector before the driver
    // (D4:L455116-455118, the driver at D4:L455155; D4:L455545-455547, D4:L455556-455558) and the exit writes none
    // (D4:L455693-455703), so the body moves by the plant's vector, its y with it: the solve moves it there and the down-
    // probe puts its feet on the floor under it (`move`'s `lift`). Only where the plant wrote: its gate fails while `Slide`
    // is on top (D4:L455524-455531), and on the exit frame `Slide` is still on top when the plant runs, the exit popping it
    // after -- so a slide that pushed `Slide` keeps the port's x and z step here (`FOOT_PLANT_SLIDE_READING`) with no lift.
    // The lift is the slide's exit tick's, the draw-back SLIDE3-PC1 evidences.
    const plantStep = planted && !pushed ? planted : null;
    const lift = plantStep && exit ? this.footPlant.rise ?? 0 : 0;
    const positional = plantStep !== null;
    // Still on a floor, and the slide we just left was past land_fall_rate (research 201 §3, §27.3).
    if (floor && was > JUMP_TABLE.land_fall_rate) {
      this.land(forward, right, was);
      // The review of 9084104851, D3: the landing frame moves the body by the plant's vector too (the exit's landing,
      // D4:L455699-455702, after the plant's write): a turning body is drawn back up the ramp on the frame it lands.
      if (plantStep) {                                           // the walk's chain (row 2 (e)), the weapon line's push last
        const [px, , pz] = this.pushApart([plantStep[0], 0, plantStep[1]]);
        const [wx, wz] = this.floorContactPushed(px, pz, dt);
        const [ox, oz] = this.obstaclePushed(wx, wz, dt);
        const [mx, mz] = this.weaponLinePushed(ox, oz, dt);
        this.floorTickPush_ = wx !== px || wz !== pz ? [wx - px, wz - pz] : null;
        this.move(mx, mz, undefined, true, lift, positional);
        this.floorTickPush_ = null;
      }
      // STEP_PUSH_AFTER_LANDING_READING; Codex C118 (2): the landing's push pops the Step to the base, which takes its phase
      // (D4:L142875-142885) -- the play list's, whatever the plant's gate: with the rifle raised (D4:L455524-455531) the
      // Step still plays and its phase is handed on. `landed` acts only while a Step plays. *Was* only where the plant wrote.
      // The OTHER case it now reaches, an exit landing after `Slide` was pushed, is the PORT'S MODEL, not a reading: the
      // phase held as any landing's (`FOOT_PLANT_SLIDE_READING`: the Step kept through the slide). Unread at the source
      // (research 391 s16.3): whether the `Slide` push removes the Step beneath (U1) and whether its phase moves under
      // `Slide` (U2); the pop hands a phase on only when both plays are looped (D4:L142875-142882), and `Slide` is a
      // one-shot (`seal_slide`, research 201 s3). Pinned as the model in `slideExitPlant.test.ts`.
      this.footPlant.landed();
      return;
    }
    // R0004-MOVER row 1 (`OBSTACLE_SLOT_READING`): the obstacle slot's push, on the displacement the walk or the plant
    // wrote -- held (`OBSTACLE_PUSH_READING`): the displacement goes on as it was written, the resolve's clears still run.
    // Row 2 (e), in the builder's ONLINE order (`r0004:0x00552790`): the walk's displacement slid against the other bodies
    // first (`r0004:0x00554730`, D4:L455169-455170, only while `DAT_0045d481`, the network game's byte, is set; LATER 711's
    // `pushApart`), then the floor contact's push raises it (D4:L455172-455210), then the obstacle slot's
    // (D4:L455211-455224); `move` does not slide it again. Offline r0004 runs the body contact from the task
    // `body_collide_tick` (`r0004:0x005544c0`, under `DAT_0045d481` clear, D4:L455912), registered at 4.65 after
    // `entity_tick` at 4.6 (`FUN_001ec480`, D4:L55741-55742; the task D4:L455912-455934), so there the push comes first.
    // The port takes the online order: right for the room and the page predicting it (network games; a reading -- that
    // entity_tick reaches this builder is inferred, not traced); a disconnected page has no other bodies, so the order is
    // moot there; an offline two-body run of this walker is NOT the original's order and claims no parity.
    // LATER 2725: a lifted plant step carries its y into the move (`lift`), as a position (`planted`).
    const [px, , pz] = this.pushApart([planted ? planted[0] : s.vx * dt, 0, planted ? planted[1] : s.vz * dt]);
    const [wx, wz] = this.floorContactPushed(px, pz, dt);
    const [ox, oz] = this.obstaclePushed(wx, wz, dt);
    const [mx, mz] = this.weaponLinePushed(ox, oz, dt);          // LATER 1578: the weapon line's push, last (D4:L455225-455284; held: as handed)
    this.floorTickPush_ = wx !== px || wz !== pz ? [wx - px, wz - pz] : null;
    // The third reader of 171f8c9fce: the push is the body's own motion (`ownMotion`) only where the move it raised moved
    // the feet -- a kept face pushing the body into a wall that holds it moves nothing, and marks nothing.
    const laid = this.floorTickPush_ !== null, fx = s.x, fy = s.y, fz = s.z;
    this.move(mx, mz, undefined, true, lift, positional);
    this.floorPushMoved_ = laid && (s.x !== fx || s.y !== fy || s.z !== fz);
    this.floorTickPush_ = null;
  }

  /** In the air the slide stops (`actor+0x105e` bit 5; research 201 §3). No exit landing on this path. */
  private stopSlide(): void {
    this.slideSpeed_ = 0;
    this.slideClip_ = false;
    this.slidePushed_ = false;                                   // the exit's pop, the air's, a placing's
    this.slideTicked_ = false;                                   // LATER 2725: no exit tick owed
  }

  /**
   * L253 / R4P-240 (reading, pending review): the slope slide stopped by a floor probe's miss off the walk -- the ladder's
   * put-back (`./traversal` `Traversal.putBack`), as the walk's own put-back in `groundFrameMove` already does. The
   * original's `ProcessDownProbe` (r0004 `FUN_005b6200`, from `CZSealBody::PostTick` for every state, D4:L456462) puts the
   * body back on the floor record and zeroes the slope slide's speed, `+0x1344` in r0004 -- `+0x1340` in r0001, CZSealBody's
   * band r0004 +0x1338..+0x1374 sitting 4 above r0001's +0x1334..+0x1370 (D4:L508319) -- only while the switch byte r0004
   * 0x40a390 is non-zero (the load 0x5b63d4, D4:L508278) -- 1 in the image and 1 running (IQ-120, Q108-PC2), so the call is
   * unconditional. `stopSlide` zeroes that speed
   * (`slideSpeed_`) AND clears the drawn slide clip (`slideClip_`): the mapping the walk's put-back already makes of the
   * original's zeroing, so the two put-backs match.
   */
  stopSlopeSlide(): void {
    this.stopSlide();
  }

  /**
   * The `Jump` action's stick (`FUN_0057a330` decomp 438955-438985): off rest, the ramp (`FUN_00586c10`) and then the
   * velocity straight from it -- the lateral axis times the side sets' top speed, the forward times the forward set's
   * or, backing up, the back set's (`FUN_0058bb50` / `FUN_0058bc00` by stance: `airBands`), no blend and no
   * renormalisation (`DAT_0064fc80` is 1 here). At rest, the clip's root motion: `seal_jump`'s root does not travel.
   * OT.R108 (the owner, 2026-11-06): this air control is kept -- r0004's standing jump drives the forward axis alone
   * (R4B-12, r4 0x57fcb8-0x57fd54; research 385 s2), a reading the port knowingly does not apply.
   */
  private jumpControl(forward: number, right: number, dt: number): { forward: number; right: number } {
    const s = this.state;
    this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
    if (idle(forward, right)) { s.stickForward = forward; s.stickRight = right; return { forward: 0, right: 0 }; }
    this.throttle(forward, right, dt);
    const b = airBands(this.stance_ === 'crouch' ? 'crouch' : 'stand', null);
    return {
      forward: s.stickForward * (s.stickForward >= 0 ? b.forward : b.back),
      right: s.stickRight * (s.stickRight >= 0 ? b.right : b.left),
    };
  }

  /**
   * The ground state `FUN_005870e0` runs for the stance (the header's pseudo-code): the stick ramped or not, the
   * direction class, and the velocity (forward, right) in units a second. Sets `posture`.
   */
  private locomote(forward: number, right: number, dt: number, crouchForward: number, crouchRight: number): { forward: number; right: number } {
    const s = this.state;
    const still = { forward: 0, right: 0 };
    // B-26 (slope-and-stances read, reading pending review): the stick scale FUN_005b56c0 / r0004 FUN_005bbb00 has
    // three callers -- stand D4:L485527, crouch walk D4:L484825, crouch run D4:L484835 (r0001 D:L444865 / 444163 /
    // 444173) -- and prone none: ProneControl FUN_00588b00 takes the raw axes (D4:L484566), so prone reads the saved,
    // unscaled pair (no slope and no water factor).
    const idleForward = this.stance === 'stand' ? forward : crouchForward;
    const idleRight = this.stance === 'stand' ? right : crouchRight;
    const t = this.turn / SEAL_TUNING.turnMaxRate, standing = this.stance === 'stand';
    // R4P-208 (`TURN_BAND_READING` 'slewed-state'): standing with a raw axis off rest, the slew runs first on the scaled pair
    // (D:L444864-444869) and the band compares the state it leaves; its RAMP-LEAD read is the move's, below
    const lead = standing && !idle(crouchForward, crouchRight) ? this.throttle(forward, right, dt) : null;
    const holds = bandHolds(idleForward, idleRight, t, this.turnMemory_, standing, lead ? s.stickForward : idleForward);
    const runLetGo = this.stance === 'crouch' && this.posture_ === 'stand';                // +0x21c bit 2: no clear at rest
    this.turnMemory_ = !holds ? 'walked' : Math.abs(t) > TURN_IN_PLACE ? 'turning' : runLetGo ? this.turnMemory_ : 'none';
    if (holds) {                                                 // FUN_00586570 (standing) / FUN_00586f00: at rest, the raw stick is kept
      // LATER 678 (`CROUCH_RUN_RETURN_READING`, SEPARATE only under OT.R93): a crouch run let go -- `+0x21c` bit 2 set,
      // the port's crouch with its posture stand -- not turning pushes `Stand -> Crouch` over the crouch idle (D:L444282,
      // D:L444316-444317); its head line's push off a wall is `CROUCH_RUN_RELEASE_PUSH_READING`'s.
      const released = CROUCH_RUN_RETURN_READING === 'stand-to-crouch' && this.stanceSeparate
        && this.stance === 'crouch' && this.posture_ === 'stand'
        && Math.abs(this.turn / SEAL_TUNING.turnMaxRate) <= CROUCH_IDLE_TURN && this.action_ === null && !this.inAir;
      if (!lead) { s.stickForward = idleForward; s.stickRight = idleRight; }   // a standing hold off rest keeps the slew's
      this.cls = -1;
      this.posture_ = this.stance;
      this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
      if (released) this.start('standToCrouch', ACTION_SECONDS.standToCrouch);
      return still;
    }
    if (this.stance === 'prone') {                               // FUN_005845c0 -> FUN_00583500: no ramp
      const rawForward = crouchForward, rawRight = crouchRight;   // B-26: raw, no slope or water factor (D4:L484566)
      s.stickForward = rawForward; s.stickRight = rawRight;
      this.cls = moveClass(rawRight, rawForward, this.cls);
      this.posture_ = 'prone';
      this.ground_ = { state: 'prone', forward: rawForward, right: rawRight, cls: this.cls };
      const a = classAxis(this.cls, STANCE.prone.bands);
      const speed = (a.f !== 0 ? Math.abs(rawForward) : Math.abs(rawRight)) * a.band;
      // B-26 PRONE STRAFE DRIFT (reading, pending review): the strafe class's velocity is its play's own root velocity
      // in the body frame (r0004 FUN_0028d5e0 into +0x2c, D4:L479445; r0001 FUN_0028c250, D:L438910), turned by the body quaternion alone
      // (r0004 FUN_00324370, D4:L455110; r0001 FUN_00306fd0, D:L416515), so it leans off sideways by the clip's root heading (`proneStrafeHeading`).
      const heading = a.r !== 0 ? proneStrafeHeading(this.actionRoots, a.r > 0 ? SEAL_ANIMS.proneRight : SEAL_ANIMS.proneLeft) : null;
      if (heading) return { forward: heading.forward * speed, right: heading.right * speed };
      return { forward: a.f * speed, right: a.r * speed };
    }
    if (this.stance === 'crouch') {                              // FUN_00584c60
      this.cls = moveClass(crouchRight, crouchForward, this.cls); // FUN_005858a0 before slope scaling, D:L444139
      const push = Math.hypot(crouchForward, crouchRight);
      const run = push >= CROUCH_RUN && (STANCE[this.posture_].rootY >= 9 || this.headroom());
      if (!run) {
        const k = CROUCH_WALK / push;
        // The original normalizes the saved axes, then applies FUN_005b56c0, then throttle
        // (D:L444160-444164). Re-scaling the already adjusted axes would apply the slope twice.
        const normalizedForward = crouchForward * k, normalizedRight = crouchRight * k;
        const [walkForward, walkRight] = this.driver?.stickScale
          ? this.driver.stickScale(this, normalizedForward, normalizedRight)
          : [normalizedForward, normalizedRight];
        const [moveForward, moveRight] = this.throttle(walkForward, walkRight, dt);   // RAMP-LEAD: the move's stick
        this.posture_ = 'crouch';
        this.ground_ = { state: 'crouch', forward: s.stickForward, right: s.stickRight, cls: this.cls };
        // FUN_00582d10: one set by the class at m, no blend; FUN_00583350's DAT_0064fc80 scales it all the same.
        const f = Math.abs(moveForward) <= FORWARD_DEAD ? 0 : moveForward;
        const len = Math.hypot(f, moveRight);
        if (len === 0) return still;
        const m = Math.min(1, len);
        const w = Math.min(1, Math.asin(Math.min(1, Math.abs(moveRight) / len)) * (2 / Math.PI));
        const a = classAxis(this.cls, STANCE.crouch.bands);
        // MOVE-4: `FUN_0057a330` D:L438911-438956 (r0004 0x57f580) hands w of the class clip's root velocity to x and
        // 1 - w to z -- the class axis keeps its own sign, the other takes the stick's -- and D:L438985 scales by
        // `DAT_0064fc80` = 1 / sqrt(w^2 + (1 - w)^2): the band's speed along atan2(w, 1 - w). Every stance mode and the
        // bots (H392, the owner 2026-11-14: "Always the original's"; the function reads no mode): until then COMBINED and
        // the bots ran the whole speed along the class axis (19.8 at 45 degrees).
        const v = (m * a.band) / Math.hypot(w, 1 - w);
        const side = a.r !== 0 ? a.r : moveRight >= 0 ? 1 : -1;
        const ahead = a.f !== 0 ? a.f : moveForward >= 0 ? 1 : -1;   // `+0xf64`, the stick before the dead zone
        return { forward: ahead * (1 - w) * v, right: side * w * v };
      }
      this.posture_ = 'stand';                                  // headroom: stands and runs the standing blend
    } else {
      this.posture_ = 'stand';
    }
    const [moveForward, moveRight] = lead ?? this.throttle(forward, right, dt);   // RAMP-LEAD (LATER 1164): the move's stick
    this.ground_ = { state: 'stand', forward: s.stickForward, right: s.stickRight, cls: this.cls };
    return locomotion(moveForward, moveRight, STANCE.stand.bands);   // FUN_00583030
  }

  /**
   * `FUN_0057efe0(actor, mode)` (D:L441190-441245): the camera-class cast (`cameraClassClear`) up the vertical line
   * over the feet from the stance's hips + 2 (`HEADROOM_HIPS_READING`) to the feet + 19 (`to` stand, mode 0) or + 12
   * (`to` crouch, mode 1: prone -> crouch). Its owner gate is D16's (research 230 s3.4); its surface filter and its
   * nearest-hit-type-1-clear rule are PAR-50's -- before it the port skipped every bit-18 polygon, never asked `ditype`
   * and refused on any hit.
   */
  headroom(to: keyof typeof HEADROOM_TOP = 'stand'): boolean {
    const s = this.state;
    const lo = s.y + IDLE_HIPS[HEADROOM_HIPS_READING][this.stance_] + HEADROOM_FOOT, hi = s.y + HEADROOM_TOP[to];
    return cameraClassClear(this.grid, [s.x, lo, s.z], [s.x, hi, s.z]);
  }

  /**
   * H110: the head line's owner value this walker runs (`WALL_HEAD_LINE_OWNER`, or the test-only seam `headLineHold`).
   */
  private headLineOwner(): HeadLineOwner {
    return this.headLineHold ?? WALL_HEAD_LINE_OWNER;
  }

  /**
   * The heights over the feet the port's disc paths meet the walls at now (`pushOut`'s `slide`, `penetration`,
   * `crosses`): the low probe (`WALL_PROBE_READING`) and, under `WALL_HEAD_LINE_OWNER` 'cast' (shipped, the original's),
   * the head line (`headLine`). Under 'dropped' and 'stand-off-only' the low probe alone (H110): the disc's head height
   * is the travel arm's lintel check, which neither keeps; the muzzle arm is the segment pass's (`bodySegments`).
   */
  private probeHeights(): readonly number[] {
    const low = WALL_PROBE_READING[this.posture_].h;
    const owner = this.headLineOwner();
    return owner === 'cast' || owner === 'raised' ? [low, this.headLine()] : [low];   // 'raised' is 'cast' with the raise arm
  }

  /**
   * The head line's height over the feet: the posed head + 2 (`wallHeadLine`, `WALL_HEAD_LINE_READING`); in the air the
   * action's clip at its key (AIR-HEAD-LINE). The jump's ray reads it less the lift (`jumpClear`) whether or not the line
   * is cast (`WALL_HEAD_LINE_OWNER`).
   */
  private headLine(): number {
    // `airHeadPush_`: the walls of a frame whose air push is owed read the fall it pushes, at its first key.
    const air = this.inAir ? (this.airHeadPush_ ? AIR_PUSH_HEAD : this.action_) : null;
    return wallHeadLine(this.posture_, this.ground_, this.inAir || this.action_ !== null, air, this.raised);
  }

  /**
   * `FUN_0057f150` (D:L441263-441285): the jump's camera-class cast (`cameraClassClear`) from the posed head + 1
   * (`JUMP_HEAD_READING`) up 20; r0004 0x584670 (r0001's bar relocations). `jump` asks it (B-20: the controller's
   * ruling 2026-11-22 that the r0004 read and B-20's capture are what PTW.R1 waited for); the head's height is the
   * named reading (research 230 s3.4, s7). JUMP-POSED-HEAD (LATER 1364, 2026-11-27): the head is the posed one, the
   * moving body's from the head line's table -- B-20's fresh review F1 named the bias of the idle head it replaces (a
   * RUNNING jump's ray from the idle stand head 17.394 topped at 38.39 where the posed running head's tops near
   * 36.4-36.8, so a roof in that band refused a running jump the original takes: PC 4's MP2 census had 2,489 of 7,879
   * blocked cells with a roof 36-38 over the floor; crouched and moving the bias ran the other way). A running jump
   * on r0004 under a 37-38 ceiling is still the settling capture.
   */
  jumpClear(): boolean {
    const s = this.state;
    // JUMP-POSED-HEAD (`JUMP_HEAD_READING` 'posed'; LATER 1364): the head as the head line has it (`headLine`,
    // `wallHeadLine`), less the line's own lift -- read whether or not the line is cast (H110, `WALL_HEAD_LINE_OWNER`).
    // *Was*: the stance's idle head, a running jump's included.
    const head = JUMP_HEAD_READING === 'posed' ? this.headLine() - HEAD_LINE_LIFT : IDLE_HEAD.idle[this.stance_];
    const foot = s.y + head + JUMP_RAY_FOOT;
    return cameraClassClear(this.grid, [s.x, foot, s.z], [s.x, foot + JUMP_RAY_LENGTH, s.z]);
  }

  /**
   * SEGMENT-BODY: the body's segments for the displacement `d` from the feet as they are (`FUN_0054aa30`, the
   * controlled body's branch, D:L415341-415459 and the side lines D:L415549-415577 / D:L415789-415817, prone
   * D:L415582-415621 / D:L415822-415861), in the list's order: the centre, the head line, then the side lines -- the
   * head line by `WALL_HEAD_LINE_OWNER` (H110): always under 'cast' (shipped, the original's), on its muzzle arm only
   * under 'stand-off-only', never under 'dropped'.
   * `SEGMENT_BODY_READING`, `HEAD_LINE_MUZZLE_READING`; prone the ends lifted through the root's tilt as
   * `FUN_0054ecd0` lifts them (`PRONE_PROBE_TILT_READING`, D:L416972-417027: the travel in the body's frame turned by
   * the root, its y times the segment's length).
   */
  private bodySegments(d: readonly [number, number, number]): BodySegment[] {
    const s = this.state, B = SEGMENT_BODY_READING;
    const posture = this.posture_, prone = posture === 'prone';
    const { r, h } = STANCE[posture].probe;
    const yaw = (s.yaw * Math.PI) / 180, Fx = -Math.sin(yaw), Fz = -Math.cos(yaw);
    const still = Math.abs(d[0]) < B.still && Math.abs(d[1]) < B.still && Math.abs(d[2]) < B.still;
    // LATER 622 (`PRONE_STRAFE_RECORDS_READING`): r0004's `bVar4`, a prone move more sideways than forward in the body's frame.
    const local = prone ? worldToBody(s.yaw, d) : null, strafe = local !== null && Math.abs(local[0]) > Math.abs(local[2]);
    const strafeSide = local !== null && local[0] < 0 ? -1 : 1, P = PRONE_STRAFE_RECORDS_READING;
    let ux = Fx, uy = 0, uz = Fz;
    if (!still && !strafe) { const n = Math.hypot(d[0], d[1], d[2]); ux = d[0] / n; uy = d[1] / n; uz = d[2] / n; }
    const fx = ux * B.ahead * r, fy = uy * B.ahead * r, fz = uz * B.ahead * r;
    const bx = still || strafe ? fx : d[0], bz = still || strafe ? fz : d[2], bl = Math.hypot(bx, bz);
    const sx = bl > 0 ? (-bz / bl) * r : 0, sz = bl > 0 ? (bx / bl) * r : 0;
    // The centre's 1.75: the body-frame z `+0x34` (forward is -z) over 0.01 standing or crouched, or under 0 crouched.
    // In the air `FUN_0054d9a0` writes it 0 (D:L416501-416514).
    const lz = this.inAir ? 0 : -(s.vx * Fx + s.vz * Fz);
    const word = this.stance_;
    const crouchRunFlag = CROUCH_RUN_FLAG_READING === 'set-while-running' && word === 'crouch' && posture === 'stand';
    const k = B.centre * ((word === 'stand' || word === 'crouch') && (lz > 0.01 || (word === 'crouch' && lz < 0 && !crouchRunFlag)) ? B.backing : 1);
    const q = this.rootTilt_.q;
    let per = 0;
    if (prone && q && PRONE_PROBE_TILT_READING === 'root' && PRONE_TILT_EASE_BASIS_READING === 'root-up') {
      let t = worldToBody(s.yaw, [d[0], 0, d[2]]);
      if (strafe || t[0] * t[0] + t[2] * t[2] < 0.001) t = [t[0], 0, -1];
      const tl = Math.hypot(t[0], t[2]);
      per = rotateByQuat(q, [t[0] / tl, 0, t[2] / tl])[1];
    }
    const lift = (a: readonly number[], b: readonly number[]): number => per * Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
    const out: BodySegment[] = [];
    const centre: BodySegment = strafe
      ? { a: [s.x, s.y + h, s.z], b: [s.x + strafeSide * (sx / r) * P.centre + d[0], s.y + d[1] + h, s.z + strafeSide * (sz / r) * P.centre + d[2]], line: 0 }
      : { a: [s.x, s.y + h, s.z], b: [s.x + fx * k + d[0], s.y + fy * k + d[1] + h, s.z + fz * k + d[2]], line: 0 };
    if (prone) centre.b[1] += lift(centre.a, centre.b);
    out.push(centre);
    // H110 (`WALL_HEAD_LINE_OWNER`): 'cast' (shipped) casts the head line whole, as the original; 'stand-off-only' only
    // when its end takes the muzzle arm (the original's own test, D:L415471-415483); 'dropped' never.
    const owner = this.headLineOwner();
    const forward = ux * Fx + uz * Fz > 0;
    const transition = this.action_?.name === 'standToCrouch' || this.action_?.name === 'crouchToProne' || this.action_?.name === 'standToProne';
    const envelope = HEAD_LINE_MUZZLE_READING === 'held' && this.bodyOwner() === null;   // FUN_00286c90(+0x458) over 0
    // The head-raise cure's fold: the picked mount's firepoint NODE is tested before the stance and the raise
    // (D:L415441: none, the travel, D:L415441-415456; the muzzle tests only behind it, D:L415457-415485), so neither
    // muzzle arm -- this built one nor the raise arm below -- runs for a mount with none (the RPG-7).
    const fireNode = this.weaponNodesNow().fire;
    const lowered = HEAD_LINE_MUZZLE_READING !== 'none' && fireNode && (still || forward) && (prone || transition || envelope);
    // LATER 1578 (`HEAD_LINE_RAISED_ARM_READING`; the switch's 'raised'): the original's raise arm -- the frame still or
    // forward, the top looped, the raise's linear weight over 0 (D:L415471, D:L415475-415478) -- on the CACHED firepoint
    // (D:L415168-415170), for a body that keeps the cache; where the built arm (prone, a transition) already takes the
    // muzzle it stays as built. `aiBodies` 'as-cast': a body that keeps no cache (an AI's: it casts no weapon line)
    // keeps the line as 'cast' has it. The mount's firepoint NODE is asked first, apart from the cached point (research
    // 391 section 11.14): with none the line runs along the travel (D:L415441-415456), whatever the cache keeps.
    const A = HEAD_LINE_RAISED_ARM_READING;
    const cached = A.aiBodies === 'as-cast' ? this.weaponLineCast : true;
    const cache = owner === 'raised' && !lowered && (still || forward) && cached && this.footPlant.raiseWeight() > 0
      && this.bodyOwner() === null && this.oneShotOnTop?.() !== true && this.handGrenadeUp?.() !== true
      && fireNode ? this.weaponCacheNow() : null;
    const muzzle = lowered || cache !== null;
    if (owner === 'cast' || owner === 'raised' || (owner === 'stand-off-only' && muzzle)) {
      const headY = s.y + this.headLine();
      const m = cache !== null ? A.gain * (cache.fire[0] * Fx + cache.fire[2] * Fz) : muzzle ? -SEGMENT_FIREPOINT_READING[posture][1] * B.centre : 0;
      const head: BodySegment = muzzle
        ? { a: [s.x, headY, s.z], b: [s.x + Fx * m + d[0], headY + d[1], s.z + Fz * m + d[2]], line: 1 }
        : { a: [s.x, headY, s.z], b: [s.x + fx + d[0], headY + fy + d[1], s.z + fz + d[2]], line: 1 };
      if (prone) head.b[1] += lift(head.a, head.b);
      out.push(head);
    }
    for (const sign of [1, -1]) {
      if (!prone) {
        out.push({
          a: [s.x + sign * sx * B.sideNear, s.y + h, s.z + sign * sz * B.sideNear],
          b: [s.x + sign * sx * B.sideFar + fx + d[0], s.y + h + fy + d[1], s.z + sign * sz * B.sideFar + fz + d[2]],
          line: 2,
        });
      } else if (strafe) {
        // LATER 622: both lines on the strafe side, 0.3 r to 0.39 r across; `sign` 1 from behind to ahead, -1 the reverse.
        const seg: BodySegment = {
          a: [s.x + strafeSide * sx * P.near - sign * fx, s.y + h - sign * fy, s.z + strafeSide * sz * P.near - sign * fz],
          b: [s.x + strafeSide * sx * P.far + sign * fx + d[0], s.y + h + sign * fy + d[1], s.z + strafeSide * sz * P.far + sign * fz + d[2]],
          line: 2,
        };
        const l = lift(seg.a, seg.b);
        seg.a[1] -= sign * l * 0.5; seg.b[1] += sign * l * 0.5;
        out.push(seg);
      } else {
        const ax = sign * sx * B.sideNear * B.proneAcross, az = sign * sz * B.sideNear * B.proneAcross;
        const seg: BodySegment = {
          a: [s.x + ax - fx, s.y + h - fy, s.z + az - fz],
          b: [s.x + ax + fx + d[0], s.y + h + fy + d[1], s.z + az + fz + d[2]],
          line: 2,
        };
        const l = lift(seg.a, seg.b);
        seg.a[1] -= l * 0.5; seg.b[1] += l * 0.5;
        out.push(seg);
      }
    }
    return out;
  }

  /**
   * SEGMENT-BODY: the hit a segment keeps (`SEGMENT_HIT_PICK_READING`): the hull's one-sided test (research 281 s4.3,
   * `segmentHits`' `frontOnly`) over the movement's surfaces (bit 1 set, bit 18 clear, as `glideAi`'s), nearest first,
   * an equally near one replaced by the later (`FUN_002d4cc0` D:L175948-175952); dropped: a material flagged in bit 0
   * or 1 (`volumetric`, `liquid`) and, but in the knock's falls (`FUN_00588030`, r0004), a normal's y over `max_slope`.
   */
  private segmentHit(a: readonly [number, number, number], b: readonly [number, number, number]): SegmentHitOf | null {
    const floorPoly = this.slideFloorPoly_;
    const hits = segmentHits(this.grid, a, b, (p) => (surfaceWord(p) & (2 | (1 << 18))) === 2 && p !== floorPoly, ALL_LAYERS, true);
    const fallOver = this.action_?.name === 'fallForward' || this.action_?.name === 'fallBackwards';
    const passes = (h: SegmentHitOf): boolean => {
      const material = surfaceMaterial(h.poly.material);
      if (material.volumetric || material.liquid) return false;
      return fallOver || h.normal[1] <= AI_HULL_READING.slope;
    };
    if (SEGMENT_HIT_PICK_READING === 'nearest-then-drop') {
      let hit = hits[0];
      for (let i = 1; hit && i < hits.length && hits[i]!.t === hit.t; i++) hit = hits[i];
      return hit && passes(hit) ? hit : null;
    }
    let hit: SegmentHitOf | null = null;
    for (const h of hits) {
      if (hit && h.t !== hit.t) break;
      if (passes(h)) hit = h;
    }
    return hit;
  }

  /**
   * SEGMENT-BODY part 2: the move's stored contact (`actor+0x1090`, `FUN_005b0d30`), or null -- the one contact the
   * climb's offer reads (`./traversal` `keepContact`; `FUN_005b3ce0` reads `+0x10ac`, D:L469121-469127). The running
   * jump does not (`JUMP_CONTACT_PROVEN` 'none', the r0004 capture).
   */
  storedContact(): Readonly<StoredContact> | null {
    return this.contact_;
  }

  /** R0004-MOVER row 2 (e): the floor contact a prone step-down keeps (`PRONE_STEP_DOWN_READING`), or null. */
  floorContact(): Readonly<ObstacleSlot> | null {
    return this.floorContact_;
  }

  /**
   * The floor contact written by the walk itself (the walk-off probe, a stance word other than prone, a placing, leaving
   * the walk): a contact a correction set aside (`floorContactAside_`) goes with any such write.
   */
  private setFloorContact(c: ObstacleSlot | null): void {
    this.floorContact_ = c;
    this.floorContactAside_ = null;
    this.floorContactAckAside_ = false;
    this.floorContactAckJudged_ = null;                          // mail 10559 (4): an ack's decision was on the old one
  }

  /**
   * R0004-MOVER row 2 (e), Codex C88 (3), B4 (a browser adaptation, OT.R27: the room's correction of the page's
   * prediction, the port's own netcode with no original; `../walk` `WalkMode.nudge` and its replay `rerunFrom` call it once
   * the correction has moved the body). The floor contact and its frame's pending push are not on the wire, so after a
   * correction the page keeps the contact in force only while the corrected feet stand in front of its plane (the
   * normal's side) -- where every body that keeps one stands in r0004, the contact being stored as the body steps down
   * past the face -- and sets it aside behind it (its frame's push dropped): the page predicted a lip crossing the room
   * may not have made. A contact set aside is laid back when a later correction stands the feet in front again (B4: the
   * room crossed after all). `ahead` (C88b (3)): the correction still to be laid -- by default the client's pending one
   * (`pendingCorrection`) -- so the feet are judged where the whole correction will leave them and no installment's tick
   * pushes the body out meanwhile. Whether the contact in force was set aside.
   */
  reconcileFloorContact(ahead: readonly [number, number, number] = this.correctionAhead_): boolean {
    const c = this.floorContact_ ?? this.floorContactAside_;
    if (c === null || this.floorContactAckAside_) return false;  // an ack's judgement stands until a later ack's (`judgeFloorContactAt`)
    const s = this.state, x = s.x + ahead[0], y = s.y + ahead[1], z = s.z + ahead[2];
    if (c.nx * (x - c.x) + c.ny * (y - c.y) + c.nz * (z - c.z) >= 0) {
      if (this.floorContact_ === null) { this.floorContact_ = c; this.floorContactAside_ = null; }   // B4: laid back
      return false;
    }
    if (this.floorContact_ === null) return false;               // already aside
    this.floorContactAside_ = c;
    this.floorContact_ = null; this.floorFrame_ = null;
    return true;
  }

  /**
   * The second reader of d2af430fb1, (1) (OT.R27; `../walk` `WalkMode.correctionRoomAt`): an acknowledged command judged
   * like with like -- the page's prediction there in front of the floor contact's plane (it had crossed the lip by then)
   * and the room's feet behind it (the room had not): the room's body had no such contact there, so the page's is set
   * ASIDE, marked as the ack's (`floorContactAckAside_`), and pushes no more; `reconcileFloorContact` alone judges at the
   * feet now plus the correction, which a delayed acknowledgement has moved on since (the push among it). Aside, not
   * dropped (the blind reader of 00d4c01446, the mirror): the room may cross a few commands later and store its own,
   * where the page, down on the lower floor already, would never store it again -- so a later acknowledged command with
   * both in front lays it back (then judged at the feet as any, `reconcileFloorContact`); one with the room still behind
   * leaves it aside. A page that crossed after the acknowledged command (the ordinary lag) keeps its contact. True when
   * it set one aside. Mail 10559 (3): to LIFT an ack's mark the room must stand in front of the FACE (`faceBehind`), as
   * the probe stores a contact only on a segment hit -- a room beyond the plane round a finite face's end had none, and
   * the mark stays. A contact in force is kept with the room anywhere in front of the plane (the fix read of 3e88794938,
   * A 1, B F1): the push works off the plane with no sideways limit, so a room that crossed the face and went on past
   * its end still pushes.
   */
  judgeFloorContactAt(room: readonly [number, number, number], page: readonly [number, number, number]): boolean {
    const c = this.floorContact_ ?? this.floorContactAside_;
    if (c === null) return false;
    const side = (p: readonly [number, number, number]): number => c.nx * (p[0] - c.x) + c.ny * (p[1] - c.y) + c.nz * (p[2] - c.z);
    if (side(page) < 0) return false;                            // the page had not crossed there: nothing to judge
    // The room had crossed too: a mark of an earlier ack is lifted. The fix read of 3e88794938 (A 1, B F1): the face test
    // only for lifting a mark -- a contact in force stays in force while the room stands in front of its PLANE (the push
    // is a plane's, `floorContactPush`, with no sideways limit: a room crawled on past a finite face's end still pushes).
    if (side(room) >= 0 && (!this.floorContactAckAside_ || this.faceBehind(c, room))) {
      this.floorContactAckJudged_ = { c, aside: false };         // mail 10559 (4): the decision, for a rewind's kept state
      if (this.floorContactAckAside_) { this.floorContactAckAside_ = false; this.reconcileFloorContact(); }
      return false;
    }
    this.floorContactAckJudged_ = { c, aside: true };
    this.floorContactAside_ = c; this.floorContactAckAside_ = true;
    this.floorContact_ = null; this.floorFrame_ = null;          // and the frame's push under way, as a set-aside's
    return true;
  }

  /**
   * Mail 10559 (4) (OT.R27, the page's own; `../walk` `rerunFrom`, after `restoreState` and the corrections' shift): a
   * kept state saved before the newest ack was heard holds the contact as it stood then -- in force though the room had
   * no such contact at that ack, or aside under an older ack's mark the newest one lifted. Its contact (the same face:
   * every field equal, a kept copy) takes the newest ack's decision: set aside and marked, or the mark lifted (then
   * judged at the feet as any, `reconcileFloorContact`, the rewind's next step). No decision, or another contact: nothing.
   */
  layAckJudgement(): void {
    const j = this.floorContactAckJudged_, c = this.floorContact_ ?? this.floorContactAside_;
    if (j === null || c === null) return;
    if (c.x !== j.c.x || c.y !== j.c.y || c.z !== j.c.z || c.nx !== j.c.nx || c.ny !== j.c.ny || c.nz !== j.c.nz) return;
    if (!j.aside) { this.floorContactAckAside_ = false; return; }
    this.floorContactAside_ = c; this.floorContactAckAside_ = true;
    this.floorContact_ = null; this.floorFrame_ = null;
  }

  /**
   * Mail 10559 (3) (OT.R27, the page's own; `judgeFloorContactAt`): whether the FACE the contact was stored on stands
   * behind the room's feet -- not only its plane. The walk-off probe stores a contact only on a segment hit
   * (`r0004:0x0054f580` D4:L454775 the cast, D4:L454778-454779 the record written on a hit alone; `stepDownProbe`), so a
   * room beyond the plane round the END of a finite face never met it and holds no such contact. The same cast
   * (`walkOffHit`), at the contact's own height, from the room's feet level back against the normal to a unit behind the
   * plane: the nearest face met is this one -- its normal, on its plane (a coplanar neighbour counts as the face).
   */
  private faceBehind(c: Readonly<ObstacleSlot>, room: readonly [number, number, number]): boolean {
    const len = Math.hypot(c.nx, c.nz);
    if (len === 0) return false;
    const ux = c.nx / len, uz = c.nz / len;
    const out = ux * (room[0] - c.x) + uz * (room[2] - c.z) + 1;
    const hit = this.walkOffHit([room[0], c.y, room[2]], [room[0] - ux * out, c.y, room[2] - uz * out]);
    if (!hit) return false;
    const [nx, ny, nz] = hit.normal, [px, py, pz] = hit.point;
    return Math.abs(nx - c.nx) < 1e-4 && Math.abs(ny - c.ny) < 1e-4 && Math.abs(nz - c.nz) < 1e-4
      && Math.abs(c.nx * (px - c.x) + c.ny * (py - c.y) + c.nz * (pz - c.z)) < 1e-3;
  }

  /**
   * The third delta of 8abc30cf08 (OT.R27; `../walk` `WalkMode.correctionPending`): the correction the net client has yet
   * to lay -- the sum of its installments still to come, zero when none. The page's alone: the room never tells one.
   */
  setPendingCorrection(dx: number, dy: number, dz: number): void {
    this.correctionAhead_ = [dx + 0, dy + 0, dz + 0];
  }

  /**
   * The part of the pending rise the walk laid itself since last asked (`riseTaken_`), handed over once: `../walk`
   * `WalkMode.correctionRiseTaken`, asked by the net client before it records each command's prediction (`absorbRise`).
   */
  takeCorrectionRise(): number {
    const t = this.riseTaken_;
    this.riseTaken_ = 0;
    return t;
  }

  /** `../walk` `rerunFrom`: what was taken before a replay, laid back after it (the replay's own steps are not new). */
  keepCorrectionRise(t: number): void {
    this.riseTaken_ = t;
  }

  /**
   * The walk's own pick raises the feet by `up` this tick: with a rise pending (less what was taken already), the part of
   * it the walk took itself is counted (`riseTaken_`). Not for a corpse or a mounted body (no correction is walked there).
   */
  private noteRise(up: number): void {
    if (!(up > 1e-9) || this.dead_ || this.turretSetOn?.() === true) return;
    const py = this.correctionAhead_[1] - this.riseTaken_;
    if (py > 1e-9) this.riseTaken_ += Math.min(up, py);
  }

  /** The correction the net client has yet to lay (`setPendingCorrection`), zero when none and always in the room. */
  pendingCorrection(): readonly [number, number, number] {
    return this.correctionAhead_;
  }

  /** R0004-MOVER row 1: the obstacle slot as it stands (`OBSTACLE_SLOT_READING`), or null. */
  obstacleSlot(): Readonly<ObstacleSlot> | null {
    return this.obstacle_;
  }

  /**
   * SEGMENT-BODY part 2: `FUN_005b3890(actor, 0)` (D:L468957-469005) asked of the stored contact on any tick -- dropped
   * when the feet are more than 24 from it across the ground, behind its normal, or facing away from it (the matrix row
   * +0x20 against the normal). [Named departure, research 281 s4.1: the original asks it on a moving tick only
   * (D:L413623-413626, D:L413859-413862; `storeContact`); the port's climb asks it every tick as well (`./traversal`
   * `keepContact`), as the original's other per-tick paths drop the contact too (`FUN_0054a3d0` D:L414380) -- and the
   * capture shows a still body turned away loses its contact (r0004, ac 2026-11-04: `+0x10ac` clear whenever the offer
   * is off), by a path not read (research 86 s3.8). Its reach (fresh review 1's F6): the climb asks this after
   * `storeContact`'s slot branch, on ticks where the source runs no drop check (D:L413618-413671); the running jump
   * reads no contact (`JUMP_CONTACT_PROVEN` 'none'), so the drop governs the climb's offer alone.]
   */
  holdContact(): void {
    const c = this.contact_;
    if (!c) return;
    const s = this.state, ax = s.x - c.x, az = s.z - c.z;
    const yaw = (s.yaw * Math.PI) / 180, backX = Math.sin(yaw), backZ = Math.cos(yaw);   // the row +0x20: the facing negated
    if (ax * ax + az * az > 576 || ax * c.nx + az * c.nz <= 0 || backX * c.nx + backZ * c.nz <= 0) this.contact_ = null;
  }

  /**
   * HS-153: the stored contact dropped whatever the body (`FUN_005b9ba0(actor, 1)`, r0004 D4:L510316, called at
   * D4:L511063-511065): a climb refused from a peek (`./traversal` `refuseFromPeek`). The next hit stores one again.
   */
  dropContact(): void {
    this.contact_ = null;
  }

  /**
   * SEGMENT-BODY part 2: the weapon line's length for the hand held (`./weaponLine` `WEAPON_LINE_LENGTH_READING`, by the
   * held model's `WEAP_GEO` name, case aside -- `weaponLineLengthOf`, the SA-80's `IW80A2`; `FUN_0054e8f0`
   * D:L416892-416902), or null with no model held or none known. The firearm hand's with an item up
   * (`WEAPON_LINE_ITEM_MODEL_READING`: by the body’s mount).
   */
  weaponLineLength(): number | null {
    // WEAPON-LINE part 2 (`WEAPON_LINE_ITEM_MODEL_READING`): the model of the body's picked mount -- none, the launcher's
    // while it is the mount (raise to the put-away's start: `launcherMountOn`; no line where it has no firepoint node),
    // else the firearm hand's, an item up or not.
    if (this.weaponLineMountNone?.() === true) return null;
    if (this.launcherMountOn ? this.launcherMountOn() === true : this.launcherSet_) {
      const launcher = this.heldModels.launcher ?? null;
      return launcher !== null && !WEAPON_LINE_NO_FIREPOINT.has(launcher.toLowerCase()) ? weaponLineLengthOf(launcher) : null;
    }
    // LATER 1616 (GRENADE-CLIMB-r0004): a hand grenade up keeps the firearm hand's line (`handGrenadeUp` gates no cast)
    const name = this.hand === 1 ? this.heldModels.pistol : this.heldModels.rifle;
    return name !== null ? weaponLineLengthOf(name) : null;
  }

  /**
   * SEGMENT-BODY part 2: the weapon line -- the slot `actor+0x1140..+0x115c` (`FUN_005b0c70` D:L467345-467365), cleared as
   * the tick begins (`FUN_0054d9a0` D:L416434) and filled from one cast (D:L416630-416687), before the move's resolution
   * reads it (`FUN_005483d0`, after `FUN_0054d9a0` in the same actor tick, `FUN_005506a0` D:L417825). The segment
   * (`FUN_0054e8f0` D:L416858-416910): from the feet raised by the skeleton root's height (D:L416877-416880: `*(+0x2e8)`
   * is the `skel_root` part, research 180 s1.3, and its `+4` its height -- the port's stance root, `rootY`; the capture's
   * stored point sat 11.486 over the feet, the stand's root 11.484), along the facing (the matrix row +0x20 negated,
   * D:L416886-416891), `weaponLineLength` long (D:L416892-416902), plus the tick's unresolved displacement `d` (`+0xf44`,
   * D:L416904; written at D:L416520), level (D:L416905). Cast only with no slide speed (`+0x1340 == 0`, D:L416634), a
   * weapon held (D:L416869-416870) and the body casting at all (`weaponLineCast`: the controller's vtable +0x2c,
   * D:L416630-416633, `WEAPON_LINE_BOTS_READING`: the AI's answers 0). [reading: the turret set's guard (`+0x528 != DAT_0044d410`,
   * D:L416635), the aim point's (`+0x14ac`, D:L416874) and the fire point's (`+0x14bc`, D:L416882) are met by
   * construction -- the turret's hold moves the body by its own steer, not through here, and every firearm's model has
   * an `aimpoint` and a `firepoint` node, the two the mount finds into `+0x14ac` and `+0x14bc` (the body's slot +100,
   * research 202 s3.10; `weaponLine.test.ts` over the kit table's firearms).] The hit: the nearest crossed polygon
   * whose material is not VOLUMETRIC or LIQUID, at any slope (D:L416644-416672: the material table's `+0x3c` bits 0 and
   * 1), over the movement's surfaces as the segment records' query is (`segmentHit`; `WEAPON_LINE_POLYGON_SET_READING`, the
   * original's set exactly), met from the front under `WEAPON_LINE_ONE_SIDED_READING`, on the map's hull alone -- not
   * other actors' bone boxes, which the original's line may meet (`WEAPON_LINE_BODIES_PLACEHOLDER`).
   */
  private weaponLine(d: readonly [number, number, number]): SegmentHitOf | null {
    if (!this.weaponLineCast || this.slideSpeed_ !== 0) return null;
    const length = this.weaponLineLength();
    if (length === null) return null;
    const s = this.state, y = s.y + rootY(this.posture);
    const yaw = (s.yaw * Math.PI) / 180, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const a: [number, number, number] = [s.x, y, s.z];
    const b: [number, number, number] = [s.x + fx * length + d[0], y, s.z + fz * length + d[2]];
    const hits = segmentHits(this.grid, a, b, (p) => (surfaceWord(p) & (2 | (1 << 18))) === 2, ALL_LAYERS, WEAPON_LINE_ONE_SIDED_READING);
    for (const h of hits) {
      const material = surfaceMaterial(h.poly.material);
      if (!material.volumetric && !material.liquid) return h;
    }
    return null;
  }

  /**
   * SEGMENT-BODY (`JUMP_CONTACT_PROVEN`): the stored contact `FUN_005483d0` keeps for the move.
   * - **A record hit** (D:L413823-413866, `FUN_005b0d30` D:L467392-467419): of the first two segments (the centre and the
   *   head line; by their lines, 0 and 1, so where the head line is not cast, H110's `WALL_HEAD_LINE_OWNER`, the
   *   centre's alone and never a side line's), the hit nearest its segment's start is stored, its polygon's own normal.
   *   When it climbs (`FUN_0059d9f0`:
   *   appflags 1, 3, 4, 5, D:L457424-457426), any other kept hit on another polygon (the slot's `+0xc`, D:L413884) whose
   *   horizontal normal dotted with the stored one's is under 0.9 (both levelled and normalised, D:L413869-413893; the
   *   literal `CORNER_DOT`, D:L413894) clears it (`FUN_005b0d30(actor, 0)` -> `FUN_005b3890(actor, 1)`, D:L413895,
   *   D:L467399-467400) -- the inside corner. Part 2: the corner drop is here, over the segment records' own hits; the
   *   disc arm's stand-in stays `./climb` `cornerDrop`.
   * - **No hit at all, and the weapon-line slot set** (part 2, D:L413618-413671): the slot (`weaponLine`) is stored when no
   *   contact is held, or the slot's polygon climbs (`FUN_0059d9f0`) or is a ladder (appflags 2), D:L413627-413645; else
   *   when the held contact does not climb (and is not a ladder), D:L413646-413657; else when the feet are more than 24
   *   from the held contact across the ground, D:L413658-413668. No drop check on such a tick.
   * - **Otherwise** (no hit of the first two, or no hit and no slot), a moving body (the displacement's square over 2e-5,
   *   D:L413459-413461) asks `FUN_005b3890(actor, 0)` (D:L413623-413626, D:L413859-413862; `holdContact`'s rule).
   * [reading, pending review: the climb-material rule of `FUN_005b3890` (a ditype-2 polygon's heights) and its `+0x1061`
   * bit are not built. `+0x115c` is the weapon-line slot's set word (`FUN_005b0c70` D:L467345-467365), not a ladder's
   * contact as this note once had it.]
   */
  private storeContact(
    kept: readonly { seg: BodySegment; hit: SegmentHitOf; index: number }[], d: readonly [number, number, number], slot: SegmentHitOf | null,
  ): void {
    let best: { seg: BodySegment; hit: SegmentHitOf } | null = null, bestD = Infinity;
    for (const k of kept) {
      if (k.seg.line > 1) continue;                               // the centre and the head line, not a side line
      const p = k.hit.point, a = k.seg.a;
      const dd = (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2 + (p[2] - a[2]) ** 2;
      if (dd < bestD) { bestD = dd; best = k; }
    }
    if (best) {
      this.contact_ = contactOfHit(best.hit);
      if (CLIMBABLE.has(best.hit.poly.appflags ?? 0)) {
        const level = (n: readonly number[]): [number, number] => {
          const l = Math.hypot(n[0]!, n[2]!);
          return l !== 0 ? [n[0]! / l, n[2]! / l] : [n[0]!, n[2]!];   // unnormalised when 0 (D:L413872-413877, D:L413888-413893)
        };
        const [sx, sz] = level(best.hit.normal);
        for (const k of kept) {
          if (k.hit.poly === best.hit.poly) continue;
          const [ox, oz] = level(k.hit.normal);
          if (sx * ox + sz * oz < CORNER_DOT) { this.contact_ = null; break; }
        }
      }
      return;
    }
    if (kept.length === 0 && slot) {
      const climbs = (p: WorldPoly): boolean => CLIMBABLE.has(p.appflags ?? 0) || (p.appflags ?? 0) === 2;
      const c = this.contact_, s = this.state;
      if (!c || climbs(slot.poly) || !climbs(c.poly) || (s.x - c.x) ** 2 + (s.z - c.z) ** 2 > 576) this.contact_ = contactOfHit(slot);
      return;
    }
    if (!(d[0] * d[0] + d[1] * d[1] + d[2] * d[2] > 2e-5)) return;
    this.holdContact();
  }

  /**
   * SEGMENT-BODY: `FUN_005483d0` on the body's segments (D:L413406-413614, D:L413673-413800): the displacement `d` from
   * the feet as the tick began, resolved. Each kept hit in the segments' order: the normal levelled (its y under
   * `max_slope` made 0) and normalised (D:L413538-413541); in the air (the jump's and the knock's actions,
   * `FUN_00587f50` / `FUN_00587f10` / `FUN_00588030`) the displacement put out by the segment's end's depth behind the
   * face (D:L413543-413556), on the ground its whole part along the normal taken away -- the port's `vx` / `vz` with it
   * (D:L413557-413567); the carried velocity loses its part into the face (D:L413588-413594). The deepest hit (the end's
   * depth along the normal; the controlled body's, every walker here) over 1 puts the body back where the tick began
   * when prone or with more than two hits, else adds the depth less 1 along that normal (D:L413602-413614). Then, with a
   * hit and no slide speed, the look-ahead (`SEGMENT_LOOK_AHEAD_READING`). The new position is the start plus what is
   * left (D:L413918).
   */
  /**
   * LATER 711: the frame's displacement slid against the other bodies (`./pushApart` `contactSlide`; research 426 s4),
   * before the world collision takes it, as `FUN_0054f7e0` runs before `FUN_00549f30` (D:L416574-416687).
   */
  private pushApart(d: [number, number, number]): [number, number, number] {
    // C89-2 (`./pushApart` `PUSH_APART_DEAD_CARRIED_READING`): a dead mover takes no body -- the page's own corpse as the
    // room's dead seat and a dead hostage, which are offered none (D:L417295's skip of stance word 8).
    if (this.dead_) return d;
    const others = this.bodies?.();
    if (!others || others.length === 0) return d;
    const s = this.state;
    const carried: [number, number] = [this.carried[0], this.carried[1]];
    // R0004-GATES row 3, step A: the action on top (`OwnBody.onTop`: the entry floor, the climb gate, the prone actions) --
    // C89-1: the door's push while it supplies the move (`pushedMove_`), else the walker's action -- and the move's own
    // span (`OwnBody.span`, G1: `moveSpan`, else this tick's `dt`); the muzzle push (step B) not passed.
    const onTop = this.pushedMove_ ?? this.action_?.name ?? null;
    const out = contactSlide(s.x, s.y, s.z, this.stance, d, others, this.bodyAi, carried, { onTop, span: this.moveSpan ?? (this.clocked || TICK) });
    if (carried[0] !== this.carried[0] || carried[1] !== this.carried[1]) this.carried = carried;
    return out;
  }

  /**
   * B2-7 (LATER 1672; reading, pending review -- atlas-parity's r0004 read, Opus; the Fable review PASS WITH FINDINGS, reviews/lookahead/REVIEW.md sha256 18c32c30...): the
   * look-ahead's hit. `ResolveBodyProbeHits` (r0004 0x0054cf30, r0001 `FUN_005483d0`) changed only its per-part pick
   * (`segmentHit`, `SEGMENT_HIT_PICK_READING`); its look-ahead kept r0001's: the ONE hit `GetIntersect` (r0004 0x0033b7e0 D4:L241215-241235, r0001
   * `FUN_0031e1d0`) returns -- every flag-filtered crossing collected (0x002ef7a0, D4:L195241-195405), the nearest to the
   * cast's start picked with a strict compare, so an equally near one is the later in append order (0x002f1bd0,
   * D4:L196397-196453), read -- and
   * the move stops only when THAT hit passes the slope test (its normal's y at or under `max_slope`) and the material
   * test (not VOLUMETRIC or LIQUID), with no IsFallBlend bypass (D4:L453966-453999, D4:L454019-454050; r0001
   * D:L413712-413820). Over the same polygons as the records (the movement's surfaces, the slide's floor left out, met
   * from the front). *Was:* the record pick, which passes over a refused nearest hit to a farther passing one and skips
   * the slope test in the knock's falls. LOOKAHEAD-STOP-r0004 does not discriminate the two (0 disagreements in 706
   * look-ahead calls on its run lines; its knock falls never reach the look-ahead in the port).
   */
  private lookAheadHit(a: readonly [number, number, number], b: readonly [number, number, number]): SegmentHitOf | null {
    const floorPoly = this.slideFloorPoly_;
    const all = segmentHits(this.grid, a, b, (p) => (surfaceWord(p) & (2 | (1 << 18))) === 2 && p !== floorPoly, ALL_LAYERS, true);
    // LATER 1712 (reading, pending review -- atlas-parity's read `w-later1712-firstcrossing/reading.md` sha256 bd37009a...):
    // the collector keeps a collider's FIRST crossing in its polygon order when its node's +0x80 bit 0 is set -- every
    // node but r0004's five on MP1 (`CollisionOwner.stopAtFirstHit`) -- then the nearest across colliders.
    const hits = collectorRecords(all);
    let hit = hits[0];
    for (let i = 1; hit && i < hits.length && hits[i]!.t === hit.t; i++) hit = hits[i];
    if (!hit) return null;
    const material = surfaceMaterial(hit.poly.material);
    return !material.volumetric && !material.liquid && hit.normal[1] <= AI_HULL_READING.slope ? hit : null;
  }

  /**
   * R0004-MOVER row 2 (e): the walk-off probe's cast (`r0004:0x0054f580` D4:L454775): GetIntersect's one hit on the
   * look-ahead's record (`DAT_0045f750`, as D4:L453966) -- the nearest crossing of the movement's surfaces met from the
   * front, a collider's first crossing kept (LATER 1712), an equally near one replaced by the later -- as
   * `lookAheadHit` takes it, before its slope and material tests: SetFloorContact makes its own (D4:L508562). No floor is
   * left out (the take casts with only the body's own collision off, D4:L454774). A copy of `lookAheadHit`'s pick, so
   * that function (another lane's part tonight) is not edited; LATER 2634 makes them one.
   */
  private walkOffHit(a: readonly [number, number, number], b: readonly [number, number, number]): SegmentHitOf | null {
    const all = segmentHits(this.grid, a, b, (p) => (surfaceWord(p) & (2 | (1 << 18))) === 2, ALL_LAYERS, true);
    const first = new Map<object, number>();
    for (const h of all) if (h.owner.stopAtFirstHit !== false && h.index !== undefined) first.set(h.owner, Math.min(first.get(h.owner) ?? Infinity, h.index));
    const hits = first.size === 0 ? all : all.filter((h) => h.owner.stopAtFirstHit === false || h.index === undefined || h.index === first.get(h.owner));
    let hit = hits[0];
    for (let i = 1; hit && i < hits.length && hits[i]!.t === hit.t; i++) hit = hits[i];
    return hit ?? null;
  }

  private resolveSegments(d: [number, number, number]): [number, number, number] {
    const s = this.state, B = SEGMENT_BODY_READING;
    const kept: { seg: BodySegment; hit: SegmentHitOf; index: number }[] = [];
    const slot = this.weaponLine(d);                              // part 2: the slot, cast first (FUN_0054d9a0)
    const segments = this.bodySegments(d);
    for (let index = 0; index < segments.length; index++) {
      const seg = segments[index]!, hit = this.segmentHit(seg.a, seg.b);
      if (hit) kept.push({ seg, hit, index });
    }
    if (!this.frameBetween_) this.storeContact(kept, d, slot);   // LATER 1194B: once a frame (`frameWalls`)
    this.resolvedNormals_ = []; this.resolvedStop_ = false;       // R93 (LATER 1713): what this resolve kept, for `airFrameWalls`
    if (kept.length === 0) return d;
    let [dx, dy, dz] = d;
    const air = this.inAir;
    let deepest = 0, dnx = 0, dny = 0, dnz = 0;
    for (const { seg, hit } of kept) {
      let [nx, ny, nz] = hit.normal;
      if (ny < AI_HULL_READING.slope) ny = 0;
      const n = Math.hypot(nx, ny, nz);
      if (n > 0) { nx /= n; ny /= n; nz /= n; }
      const dot = (seg.b[0] - hit.point[0]) * nx + (seg.b[1] - hit.point[1]) * ny + (seg.b[2] - hit.point[2]) * nz;
      if (air) {
        if (dot < 0) { dx -= dot * nx; dy -= dot * ny; dz -= dot * nz; }
      } else {
        const p = dx * nx + dy * ny + dz * nz;
        dx -= p * nx; dy -= p * ny; dz -= p * nz;
        const v = s.vx * nx + s.vz * nz;
        s.vx -= v * nx; s.vz -= v * nz;
      }
      const depth = Math.abs(dot);
      this.resolvedNormals_.push([nx, ny, nz]);
      if (depth > deepest) { deepest = depth; dnx = nx; dny = ny; dnz = nz; }
      const [cx, cz] = this.carried, into = cx * nx + cz * nz;
      if (into < 0) this.carried = [cx - into * nx, cz - into * nz];
      this.wallHits_.push({ poly: hit.poly, line: seg.line, x: hit.point[0], y: hit.point[1], z: hit.point[2] });
    }
    const stop = (): [number, number, number] => {
      this.resolvedStop_ = true;
      if (!air) { s.vx = 0; s.vz = 0; }
      return [0, 0, 0];
    };
    const prone = this.stance_ === 'prone' || this.posture_ === 'prone';
    if (deepest > B.depth) {
      if (prone || kept.length > B.jamHits) return stop();
      dx += (deepest - B.depth) * dnx; dy += (deepest - B.depth) * dny; dz += (deepest - B.depth) * dnz;
    }
    if (this.slideSpeed_ !== 0) return [dx, dy, dz];
    if (prone && PRONE_TURN_WORD_PLACEHOLDER !== 0) return stop();
    const level = Math.hypot(dx, dz);
    if (!(level > 1e-6)) return [dx, dy, dz];
    const L = SEGMENT_LOOK_AHEAD_READING, size = Math.hypot(dx, dy, dz);
    const ux = dx / size, uy = dy / size, uz = dz / size;
    let base: number = L.prone;
    if (!prone) {
      const yaw = (s.yaw * Math.PI) / 180, c = Math.cos(yaw), sn = Math.sin(yaw);
      const [px, pz] = SEGMENT_FIREPOINT_READING[this.posture_];
      const along = (px * c + pz * sn) * ux + (-px * sn + pz * c) * uz;
      base = Math.max(this.stance_ === 'crouch' ? L.crouch : L.stand, along);
    }
    const reach = base + level;
    const a: [number, number, number] = [s.x, s.y + SEAL_TUNING.stepHeight, s.z];
    if (this.lookAheadHit(a, [a[0] + ux * reach, a[1] + uy * reach, a[2] + uz * reach])) return stop();   // B2-7
    for (const { seg, hit } of kept) {
      const p = hit.point, w = L.from;
      const from: [number, number, number] = [p[0] * (1 - w) + seg.a[0] * w, p[1] * (1 - w) + seg.a[1] * w, p[2] * (1 - w) + seg.a[2] * w];
      let vx = dx, vy = dy, vz = dz;
      if (dx * dx + dz * dz < L.least * L.least) { const k = L.least / size; vx *= k; vy *= k; vz *= k; }
      if (this.lookAheadHit(from, [from[0] + vx, from[1] + vy, from[2] + vz])) return stop();   // B2-7
    }
    return [dx, dy, dz];
  }

  /**
   * A body that does not move this tick but stands inside its radius of a wall (a door leaf swung into it, a spawn, a
   * knock) is pushed out as a step would push it, onto the floor there -- never across a wall (`crosses`); the original
   * resolves its probe's contacts every tick (`FUN_0054aa30` -> `FUN_005483d0`), moving or not. HOTFIX BRIDGE-WEDGE: with
   * no room for the radius, the wedged body's push-out (`unwedge`, `WEDGE_PUSH_OUT_ADAPTATION`).
   */
  private pushOut(): void {
    if (this.inAir) return;
    const s = this.state;
    const [x, z] = this.slide(s.x, s.z, s.x, s.z);
    if (this.crosses(s.x, s.z, x, z)) { this.unwedge(); return; } // no room for the radius: never through a wall
    if (x !== s.x || z !== s.z) this.step(x - s.x, z - s.z);
  }

  /**
   * HOTFIX BRIDGE-WEDGE (`WEDGE_PUSH_OUT_ADAPTATION`, an adaptation; research 217 s2.10): a body on the
   * ground within `ticks` of a landing, already inside the walls (`penetration` over `WEDGE_CLEAR`), whose push-out the
   * crossing guard refuses -- from `pushOut`, or a ground sub-step whose every try the guard refused (never a floor
   * refusal) -- is put once at the nearest free point -- the nearest ring first, each ring's headings in order
   * from +x -- within the deepest penetration plus the radius, its disc clear at both lines, reached from the tick's start
   * and from where it stands crossing no face from in front of its own normal, on a floor the walk takes
   * (`groundEndpoint`) at the body's own level -- less than `ground_touch_distance` under the feet, so the push never
   * starts a fall. Nothing when the body is clear (the bound: a body with no penetration is never touched), in the
   * air, or when no point qualifies. Whether it moved.
   */
  private unwedge(): boolean {
    if (!WEDGE_PUSH_OUT_ADAPTATION.on || this.inAir || this.wedgeArmed <= 0) return false;
    const s = this.state, r = this.wallRadius();
    const depth = this.penetration(s.x, s.z, r);
    if (depth <= WEDGE_CLEAR) return false;
    const limit = depth + r, { headings, step } = WEDGE_PUSH_OUT_ADAPTATION;
    const x0 = s.x, z0 = s.z;
    for (let ring = 1, rings = Math.ceil(limit / step); ring <= rings; ring++) {
      const d = Math.min(ring * step, limit);
      for (let k = 0; k < headings; k++) {
        const a = (k * 2 * Math.PI) / headings;
        const x = x0 + Math.cos(a) * d, z = z0 + Math.sin(a) * d;
        if (this.penetration(x, z, r) > WEDGE_CLEAR) continue;
        if (this.crosses(this.tickFromX, this.tickFromZ, x, z, s.y, true) || this.crosses(x0, z0, x, z, s.y, true)) continue;
        // On its own floor's level: never a push off an edge into a fall (MP51's window frame, the review of 1c594ffa4: a
        // push 4.8 off the floor at 62.83 dropped the body 106 to -43).
        const floor = selectFloor(probeGround(this.grid, x, z, this.layers()), s.y + this.probeLift(), s.y);
        if (!floor || floor.y <= s.y - SEAL_TUNING.groundTouchDistance) continue;   // a take-off there (`groundEndpoint`'s `<=`)
        if (this.groundEndpoint(x, z)) return true;
      }
    }
    return false;
  }

  /** The disc's radius against the walls: the stance's probe radius, prone the fan's across (`slide`). */
  private wallRadius(): number {
    const probe = STANCE[this.posture_].probe;
    return this.posture_ === 'prone' ? probe.r * PRONE_FAN_READING.across : probe.r;
  }

  /**
   * HOTFIX BRIDGE-WEDGE: how deep a disc of radius `r` at (x, z) lies in the walls its probe lines meet at the feet as they
   * are -- the radius less the nearest face's distance, or the radius plus it inside a footprint; 0 or less is clear.
   */
  private penetration(x: number, z: number, r: number): number {
    const heights = this.probeHeights().map((h) => this.state.y + h);
    const bounds = [x - r, z - r, x + r, z + r] as const;
    let depth = -Infinity;
    for (const w of this.crossingWallsNear(x, z, bounds)) {
      if (this.slideFloorPoly_ && w.poly === this.slideFloorPoly_) continue;
      for (const y of heights) {
        if (!probeMeets(w, y)) continue;
        const band = wallFootprint(w, y);
        if (band.length < 4) continue;
        const near = nearest(band, x, z);
        depth = Math.max(depth, near.inside ? r + near.d : r - near.d);
      }
    }
    return depth;
  }

  /** LATER 1148: the last frame end's hit (x, y, z), where a refused frame puts the body back (`GROUND_PUT_BACK_READING`). */
  private groundHit_: [number, number, number] | null = null;
  /** LATER 1148: where the last ground move left the body (x, z); a body moved since by another path starts its hit there. */
  private groundAt_: [number, number] | null = null;
  /** LATER 1148: game frames refused in a row (`GROUND_RETRY_REFUSALS_READING`). */
  private groundRefusals_ = 0;
  /** LATER 1148: the retry's idle frame runs (from the frame end that set it to the next one). */
  private groundIdle_ = false;
  /**
   * LATER 1148: the walk's own tick runs (`tick` -> `step60`), so a ground move is one of a game frame's ticks and
   * `groundFrameMove` takes it. A move made outside a tick (the bots' navigation probe's `glide`, never ticked) or by a
   * driver's `glide` (the dive's carry) is a whole move: it takes `move`'s sub-step path, probed at each part and at its
   * end, as before LATER 1148 -- never counted as a tick between frame ends (the review of 42550490c1, finding 3).
   * Accepted for now as a named limit, not as parity (LATER 1151; `NAV_PROBE_SUBSTEP_FLOOR_READING`,
   * `DIVE_GLIDE_FLOOR_READING`).
   */
  private walkTick_ = false;
  /** LATER 1148: the frame's move held by its ticks between frame ends that ended over no floor (`GROUND_FRAME_TICKS_READING`). */
  private groundHeldX_ = 0;
  private groundHeldZ_ = 0;
  /** LATER 1148: the last ground tick's own move (its share of the frame's, walls met), to continue to the frame's end; null after a placing. */
  private groundLastMove_: [number, number] | null = null;
  /** LATER 1194 (`GROUND_WALLS_PER_TICK_READING` 'per-frame'): where the frame began (x, y, z) -- the last frame end, or a placing. */
  private groundFrom_: [number, number, number] | null = null;
  /**
   * Codex C88 (2): how far the ticks between this frame's ends have moved the feet up or down (their snaps onto the floor
   * under them), so the frame's end measures its fall from the feet the frame began on (`groundEndpoint`'s `fromY`).
   * C88b (2): kept through a correction that moves the body (it moves the frame's start with it) and through the ground
   * frame's own restart at a moved body; zeroed at the frame's end, a placing (`reset`) and a take-off.
   */
  private groundFrameDrop_ = 0;
  /**
   * B3, mail 10559 (5): the part of the lifts the corrections laid on this walked frame so far that undid its own descent
   * standing at each lift (`shiftGroundHit`): no descent (`frameStartY`). A lift beyond it, and any lowering, move the
   * frame's start with the body. Zero in the room (never corrected).
   */
  private groundFrameUndone_ = 0;
  /** LATER 1194: the frame's raw moves so far (every tick's, before its walls), x and z. */
  private groundRawX_ = 0;
  private groundRawZ_ = 0;
  /** LATER 1194: the last tick's raw move, to continue this tick's to the frame's end (the ramp's change); null after a placing. */
  private groundRawLast_: [number, number] | null = null;
  /**
   * LATER 2725: this walked frame took a LIFTED foot-plant step (`frameWalls`): its walls cast with the height it climbed
   * to the frame's end. The plant's own, never a correction's: C112's `groundFrameUndone_` (a correction's rise) and
   * `groundFrameDrop_` (the frame's own snaps, the plant's pull-back among them, so `frameStartY` measures the fall from
   * the frame's start) are apart from it. Forgotten with the frame's height (`forgetFrameHeight`).
   */
  private plantLiftedFrame_ = false;
  private groundPlantFrame_ = false;
  /** LATER 1194: the frame's ground ticks run so far (the share of the frame an in-between tick shows). */
  private groundFrameTicks_ = 0;
  /** LATER 1194B: the action the frame's first ground tick ran under (`GROUND_FRAME_ONE_ACTION_PLACEHOLDER`). */
  private groundFrameAction_: string | null = null;
  /**
   * LATER 1194: the walk tick's dt. The frames are counted on 60 Hz ticks (`throttleFrameEnds`); a tick run with about a
   * game frame's dt (over 1.5 `TICK`: a harness's 1/30 s walk, `hostageTraversal.test.ts`) moves a whole frame, so it meets
   * the walls on its own move from the body -- the frame's start -- as 'per-tick' (`frameWalls` is not asked).
   */
  private walkDt_ = TICK;
  /** LATER 1194B: `frameWalls`' resolve of a tick between two frame ends: the contact is not stored there (`storeContact`). */
  private frameBetween_ = false;
  /** R93 (LATER 1713): the last `resolveSegments`' kept faces' normals (unit, the slope's y zeroed as it takes them). */
  private resolvedNormals_: [number, number, number][] = [];
  /** R93 (LATER 1713): whether the last `resolveSegments` stopped the move (the jam, a look-ahead stop). */
  private resolvedStop_ = false;
  /** LATER 1713 (`AIR_WALLS_PER_TICK_READING` 'per-frame'): where the air frame began (x, y, z), null at a take-off. */
  private airFrom_: [number, number, number] | null = null;
  /** LATER 1713: the air frame's asked moves so far (every tick's, before its walls). */
  private airRaw_: [number, number, number] = [0, 0, 0];
  /** LATER 1713: the air frame's ticks run so far. */
  private airFrameTicks_ = 0;
  /**
   * LATER 1713: where the last air tick left the body, after its floor corrections (x, y, z): a body moved since -- placed,
   * nudged, or put up or down by a correction (cx-1713 F2) -- starts a new frame there.
   */
  private airAt_: [number, number, number] | null = null;

  /**
   * LATER 1713 (`AIR_WALLS_PER_TICK_READING` 'per-frame'): an air tick's walls, `d` its asked move, as the move from the
   * BODY this tick takes. The frame-end tick (`ends`) meets the frame's asked moves summed, from the frame's start; a tick
   * between two frame ends meets them continued to the frame's end (this tick's move for each tick left, `dt` apart),
   * from the frame's start, with the contact not stored (`frameBetween_`) and the carry put back uncut, and shows its
   * share of the resolved move (the asked moves' projection on the predicted, 0..1). With no wall met it returns the move
   * to the frame's start plus the frame's asked moves so far (`d` itself unless an earlier tick of the frame was held).
   */
  private airFrameWalls(d: [number, number, number], ends: boolean, dt: number): [number, number, number] {
    const s = this.state, at = this.airAt_;
    if (!this.airFrom_ || !at || at[0] !== s.x || at[1] !== s.y || at[2] !== s.z) {
      this.airFrom_ = [s.x, s.y, s.z]; this.airRaw_ = [0, 0, 0]; this.airFrameTicks_ = 0;
    }
    const from = this.airFrom_;
    const raw: [number, number, number] = [this.airRaw_[0] + d[0], this.airRaw_[1] + d[1], this.airRaw_[2] + d[2]];
    const run = ++this.airFrameTicks_;
    let asked: [number, number, number] = raw, left = 0;
    if (ends) { this.airRaw_ = [0, 0, 0]; this.airFrameTicks_ = 0; }
    else {
      this.airRaw_ = raw;
      const c = this.airClock.remainder;
      while (c + (left + 1) * dt < GAME_FRAME_DT - 1e-9) left++;
      left++;                                                    // the ticks n+1 .. the frame's end
      asked = [raw[0] + d[0] * left, raw[1] + d[1] * left, raw[2] + d[2] * left];
    }
    // `AIR_FRAME_CAST_READING` (cx-1713 F3, the Fable review's F2): the walls are met on ONE game frame's displacement --
    // the frame's ticks' moves scaled to `GAME_FRAME_DT` (a port frame spans two ticks, 2/60 s, or three, the flight's
    // first, 3/60 s) -- as the original's one displacement a frame (`FUN_0054d9a0` D:L416501-416530); the resolved move
    // is bridged to the ticks the port's frame spans (`AIR_FRAME_BRIDGE_READING`), so the body keeps the port's time and the
    // walls the original's reach and put-out.
    const k = GAME_FRAME_DT / ((run + left) * dt);
    const cast: [number, number, number] = [asked[0] * k, asked[1] * k, asked[2] * k];
    const bx = s.x, by = s.y, bz = s.z, carried = this.carried;
    s.x = from[0]; s.y = from[1]; s.z = from[2];
    this.frameBetween_ = !ends;
    const metCast = this.resolveSegments(cast);
    this.frameBetween_ = false;
    s.x = bx; s.y = by; s.z = bz;
    if (!ends) this.carried = carried;                           // the carry is cut once a frame, at its end
    // No wall kept: the frame's moves so far from its start -- the tick's own move, as 'per-tick', unless an earlier tick
    // of the frame was held or shortened provisionally, which this undoes (cx-1713 F1: the frame is resolved once).
    if (metCast === cast) return [from[0] + raw[0] - bx, from[1] + raw[1] - by, from[2] + raw[2] - bz];
    // R93 (the main controller, on the second fresh Fable review: `FUN_0054cf30` applies the put-out ONCE, as a distance,
    // D4:L453784-453788, D4:L453837-453849): the frame's resolve is applied once, put-outs and all, and the port's time
    // beyond one game frame (the asked move less the cast, a third of the flight's first frame) is added on top, slid along
    // the faces the resolve kept (its into-face part removed); a stopped resolve (the jam, a look-ahead stop) is a hold.
    const normals = this.resolvedNormals_, held = this.resolvedStop_;
    let ex = asked[0] - cast[0], ey = asked[1] - cast[1], ez = asked[2] - cast[2];
    if (held) { ex = 0; ey = 0; ez = 0; }
    else {
      // Projected off every kept face (the delta re-read's D1: two faces at an acute angle leave part of the excess into the
      // first after one pass), up to four passes. If it still goes into a face after them (cx-1713-d15 F1: it is the state
      // AFTER the passes that is asked, not whether the last pass corrected), the travel neither face blocks is kept: the
      // excess's part along a crease of two kept faces (their cross product) that goes into no kept face, the longest such;
      // with none, it is dropped. The port's own convergence policy, with no counterpart in FUN_0054cf30 (the original
      // has no excess: AIR_FRAME_BRIDGE_READING).
      const ex0 = ex, ey0 = ey, ez0 = ez;
      const intoAny = (x: number, y: number, z: number): boolean =>
        normals.some(([nx, ny, nz]) => x * nx + y * ny + z * nz < -1e-9);
      for (let pass = 0; pass < 4; pass++) {
        let into = false;
        for (const [nx, ny, nz] of normals) {
          const d = ex * nx + ey * ny + ez * nz;
          if (d < -1e-9) { ex -= d * nx; ey -= d * ny; ez -= d * nz; into = true; }
        }
        if (!into) break;
      }
      if (intoAny(ex, ey, ez)) {
        let best: [number, number, number] = [0, 0, 0], bestLen = 0;
        for (let i = 0; i < normals.length; i++) {
          for (let j = i + 1; j < normals.length; j++) {
            const [ax, ay, az] = normals[i]!, [bx2, by2, bz2] = normals[j]!;
            let cx = ay * bz2 - az * by2, cy = az * bx2 - ax * bz2, cz = ax * by2 - ay * bx2;
            const cl = Math.hypot(cx, cy, cz);
            if (cl < 1e-9) continue;
            cx /= cl; cy /= cl; cz /= cl;
            const t = ex0 * cx + ey0 * cy + ez0 * cz;
            const px = t * cx, py = t * cy, pz = t * cz;
            if (Math.abs(t) > bestLen && !intoAny(px, py, pz)) { best = [px, py, pz]; bestLen = Math.abs(t); }
          }
        }
        [ex, ey, ez] = best;
      }
      // The excess has no cast of its own (the delta re-read's D2, named): it is slid along the faces this frame's resolve
      // kept, never met against a face the cast did not reach -- the port's own bridge (H509 settles it).
    }
    const met: [number, number, number] = [metCast[0] + ex, metCast[1] + ey, metCast[2] + ez];
    let f = 1;
    if (!ends) {
      const pp = asked[0] * asked[0] + asked[2] * asked[2];
      f = pp > 1e-12 ? Math.min(1, Math.max(0, (raw[0] * asked[0] + raw[2] * asked[2]) / pp)) : run / (run + left);
    }
    return [from[0] + met[0] * f - bx, from[1] + met[1] * f - by, from[2] + met[2] * f - bz];
  }

  /**
   * LATER 1194 (`GROUND_WALLS_PER_TICK_READING` 'per-frame'): the walls on the frame's move from the frame's start; the move
   * from the BODY this tick takes, as `resolveSegments`' result is taken by `groundFrameMove` (`held` + this tick's when
   * no wall is met). The frame-end tick (`ends`) meets the frame's raw moves; the tick between meets them continued to the
   * frame's end (`GROUND_FRAME_TICKS_READING`'s prediction), from the frame's start, and shows its share of the resolved
   * move: the frame's start + the resolved move x the raw moves' share of the predicted (their projection on it, 0..1) --
   * so a jammed frame shows the frame's start, a slide along a wall its part of the frame's slide; a still body (nothing
   * predicted) takes the frame's time share instead, so one put out by the depth (D:L413612-413614) is put out over the
   * frame's ticks, whole at its end, as the original's one resolution a frame. With no wall met it returns `held` + its
   * own move, as 'per-tick'. The segments see the body at the frame's start (`FUN_0054aa30` casts from the node as the
   * frame began), so the stored contact and the walls met are the frame's. Its third value: the plant's lift as the
   * walls left it -- on a lifted frame (the plant's tick, or a later tick of its frame) the resolved move's height over the
   * body (Codex C118 (1)); `lift` itself when no wall is kept; 0 off a lifted frame.
   */
  private frameWalls(dx: number, dz: number, heldX: number, heldZ: number, ends: boolean, n: number, lift = 0, planted = false): [number, number, number] {
    const s = this.state, from = this.groundFrom_!;
    const plantTry = planted || this.groundPlantFrame_;
    if (planted || this.groundPlantFrame_) { this.groundRawX_ = s.x - from[0]; this.groundRawZ_ = s.z - from[2]; if (!planted) this.groundRawLast_ = null; }
    this.groundPlantFrame_ = !ends && (planted || this.groundPlantFrame_);
    let rawX = this.groundRawX_ + dx, rawZ = this.groundRawZ_ + dz;
    const last = this.groundRawLast_;
    const run = ++this.groundFrameTicks_;                        // the frame's ticks so far, this one included
    // LATER 1194B (`GROUND_FRAME_ONE_ACTION_PLACEHOLDER`): a frame whose ticks ran under two actions is the last one's.
    const act = this.action?.name ?? null;
    if (run === 1) this.groundFrameAction_ = act;
    else if (act !== this.groundFrameAction_ && GROUND_FRAME_ONE_ACTION_PLACEHOLDER === 'last-action' && !planted) { rawX = dx * run; rawZ = dz * run; }   // a plant's step is a position, never scaled (LATER 2725)
    let left = 0;
    // R0004-MOVER row 2 (e): the floor contact's push is the frame's, one share a tick (`floorContactPushed`): the ramp's
    // change is taken on the walk's own move, so the share is held level to the frame's end, not run on from the last
    // frame's larger share (which turned the prediction back into the face just left).
    const push = this.floorTickPush_;
    const ownX = push ? dx - push[0] : dx, ownZ = push ? dz - push[1] : dz;
    this.groundRawLast_ = planted ? null : [ownX, ownZ];
    let px = rawX, pz = rawZ;
    if (ends) { this.groundRawX_ = 0; this.groundRawZ_ = 0; this.groundFrameTicks_ = 0; }
    else {
      this.groundRawX_ = rawX; this.groundRawZ_ = rawZ;
      const gx = last ? ownX - last[0] : 0, gz = last ? ownZ - last[1] : 0;
      for (let k = 1; !planted; k++) {                           // ticks n+1 .. the frame's end (LATER 2725: none for a
        px += dx + k * gx; pz += dz + k * gz;                    // lifted plant step, a position: the frame ends where it
        left = k;                                                // puts the body)
        if (throttleFrameEnds(n + k)) break;
      }
    }
    const bx = s.x, by = s.y, bz = s.z;
    s.x = from[0]; s.y = from[1]; s.z = from[2];
    // LATER 2725: the plant's vector's y with it, from the frame's start (`FUN_0054aa30` casts the segments along the whole
    // displacement, its y included): lifted, they pass over the face the plant draws the body back up. A frame that took
    // a lifted step keeps the height it climbed to its end (one vector a frame in r0004; the port's later tick of it
    // casts the frame's whole move again).
    const lifted = lift !== 0 || this.plantLiftedFrame_;
    this.plantLiftedFrame_ = lifted && !ends;
    const asked: [number, number, number] = [px, lifted ? lift + by - from[1] : 0, pz];
    // FUN_005483d0 stores or drops the contact once a game frame, over the frame's one hit table (D:L413823-413901; r0004
    // 0x54df00-0x54e204 the same; the second read of LATER 1334, 2026-11-21): the tick between two frame ends resolves the
    // predicted move for its own share and leaves the contact as the last frame end left it.
    this.frameBetween_ = !ends;
    let met = this.resolveSegments(asked);
    this.frameBetween_ = false;
    if (plantTry && met !== asked && met[0] * asked[0] + met[2] * asked[2] < 0) met = [0, met[1], 0];
    s.x = bx; s.y = by; s.z = bz;
    if (met === asked) return [heldX + dx, heldZ + dz, lift];    // no wall kept: the tick's own move, as 'per-tick'
    let tx: number, ty: number, tz: number;
    if (ends) { tx = from[0] + met[0]; ty = from[1] + met[1]; tz = from[2] + met[2]; }
    else {
      const pp = px * px + pz * pz;
      const f = pp > 1e-12 ? Math.min(1, Math.max(0, (rawX * px + rawZ * pz) / pp)) : run / (run + left);
      tx = from[0] + met[0] * f; ty = from[1] + met[1] * f; tz = from[2] + met[2] * f;
    }
    // Codex C118 (1): the lifted feet are where the RESOLVED move puts them (the frame's start + its y), so a pull-back the
    // walls stop lifts nothing (r0004 applies the resolved move before the down-probe, D:L413918, D:L417822-417826) -- on
    // the plant's own tick and on a later tick of its lifted frame alike (`lifted`): there `lift` is 0 but the frame's
    // move carries the climbed height, and a stop puts the feet back at the frame's start (the blind reader, 4e6e9fe6bd).
    return [tx - bx, tz - bz, lifted ? ty - by : 0];
  }

  /**
   * LATER 1148 (`GROUND_FLOOR_PROBE_READING` 'frame-end'): a ground tick's move, its walls not yet met: they are met here
   * (`resolveSegments`) on the held moves and this one together, as one move from the body (`GROUND_WALLS_PER_TICK_READING`).
   * Between two frame ends the move goes no further than the frame's: over a floor it is taken, the floor's y with it
   * (never a take-off), over none it is held for the frame's end and the body stays (`GROUND_FRAME_TICKS_READING`); on the
   * tick that ends a game frame the floor is probed once at the body plus the held moves plus its own -- a hit taken
   * (`groundEndpoint`) and kept as the last hit, a miss put back at the last hit with the speed kept, and after
   * `GROUND_RETRY_REFUSALS_READING.refused` misses in a row one idle frame with the ramp back at rest.
   */
  private groundFrameMove(dx: number, dz: number, lift = 0, planted = false): void {
    const s = this.state;
    // LATER 2725: the plant's vector's y (`lift`, 0 off the plant) lifts the body for the floor's pick, as r0004's solve
    // moves it by the whole vector before the ground's probe (D:L413918, D:L417822-417826): the pick and its drop rule
    // from the lifted feet, the feet then put on the floor picked. `planted`: the tick's step is the plant's, a POSITION
    // (the anchor less the foot less the feet), not a velocity -- the frame end's point is where it puts the body (the
    // next tick's step from there is the turn's own), never a ramp extrapolated from it. Codex C118 (1): the pick's lift is
    // the RESOLVED move's (`frameWalls`' third value), not the asked one: a pull-back the walls stop lifts nothing.
    const at = this.groundAt_;
    if (!this.groundHit_ || !at || at[0] !== s.x || at[1] !== s.z || !this.groundFrom_) {   // placed, landed or moved: a new last hit, nothing held
      this.groundHit_ = [s.x, s.y, s.z];
      this.groundHeldX_ = 0; this.groundHeldZ_ = 0;
      this.groundLastMove_ = null;
      this.groundFrom_ = [s.x, s.y, s.z];                        // LATER 1194: a new frame start, nothing raw
      // C88b (2): the frame's own snaps so far stay counted (`groundFrameDrop_`): a body moved by a correction keeps the
      // frame start it walked from, carried with it; a placing (`reset`) and a take-off end it.
      this.groundRawX_ = 0; this.groundRawZ_ = 0; this.groundRawLast_ = null; this.groundFrameTicks_ = 0; this.plantLiftedFrame_ = false; this.groundPlantFrame_ = false;
    }
    const idleFrame = this.groundIdle_;
    if (idleFrame) { this.groundHeldX_ = 0; this.groundHeldZ_ = 0; }
    const heldX = planted ? 0 : this.groundHeldX_, heldZ = planted ? 0 : this.groundHeldZ_;
    const n = this.commandSeq !== this.throttleSeq ? this.commandSeq : this.throttleTick + 1;   // `throttleFrames`'s number
    if (throttleFrameEnds(n)) this.seeded_ = false;              // L208: the seed's record holds through its first frame
    // The walls on the frame's move so far as ONE move from the body -- the held moves and this tick's together
    // (`GROUND_WALLS_PER_TICK_READING`; FUN_005483d0 D:L413918): no tick takes the body further than the frame's
    // wall-shortened move. With nothing held this is the tick's own move, as on every other path. 'per-frame' (LATER
    // 1194): the frame's move from the frame's start (`frameWalls`).
    const walled = GROUND_WALLS_PER_TICK_READING === 'per-frame' && this.walkDt_ <= 1.5 * TICK
      ? this.frameWalls(dx, dz, heldX, heldZ, throttleFrameEnds(n), n, lift, planted)
      : ((m) => [m[0], m[2], lift !== 0 ? m[1] : 0] as [number, number, number])(this.resolveSegments([heldX + dx, lift, heldZ + dz]));
    let [mx, mz] = walled;
    const liftMet = walled[2];
    const base = s.y + liftMet;
    if (idleFrame) {                                             // THE RETRY: one frame still, the ramp back at rest
      mx = 0; mz = 0;
      s.vx = 0; s.vz = 0; s.stickForward = 0; s.stickRight = 0;
      this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
    }
    const x = s.x + mx, z = s.z + mz;                            // the frame's move so far, from the body
    const ownX = mx - heldX, ownZ = mz - heldZ, last = this.groundLastMove_;   // this tick's share, and the last tick's
    this.groundLastMove_ = [ownX, ownZ];
    if (!throttleFrameEnds(n)) {
      if (mx === heldX && mz === heldZ) return;                  // still between two frame ends: nothing new to take
      const floor = selectFloor(probeGround(this.grid, x, z, this.layers()), base + this.probeLift(), base);
      // The frame end's probe point, as this tick's move would go on to it (`GROUND_FRAME_TICKS_READING`): its share of
      // the frame's move, changed each tick by as much as it changed since the last tick (the speed ramp), for each tick
      // left to the frame's end (one; two on a 3-tick frame's first). Over no floor the frame end would put the body
      // back, so this tick holds too and the body stands until the frame end decides (the main controller's ruling
      // 09:3xZ: no tick shows a position the frame end will not keep; FUN_005483d0 D:L413918).
      const gx = last ? ownX - last[0] : 0, gz = last ? ownZ - last[1] : 0;
      let ex = x, ez = z;
      for (let k = 1; !planted; k++) {                           // ticks n+1 .. the frame's end
        ex += ownX + k * gx; ez += ownZ + k * gz;
        if (throttleFrameEnds(n + k)) break;
      }
      const endFloor = floor && selectFloor(probeGround(this.grid, ex, ez, this.layers()), base + this.probeLift(), base);
      // LATER 1148's sill fault: a floor `groundTouchDistance` or more below -- here or at the frame end's point -- is a
      // drop the frame end will decide (a take-off, or a gap it crosses whole), so this tick holds too: the original reads
      // its ground at the frame's start (`FUN_00550570` -> `FUN_005b0420`, D:L417768-417771) and makes one move a frame
      // (`FUN_005506a0`, D:L417804-417826), never standing at a mid-frame position past an edge (where a crouch run's
      // headroom would let it stand under no lintel: the r0004 sill rows keep a crouched body's stance word through the
      // fall, bugs/P10-sill-rows-read.md, unreviewed).
      // LATER 2725: the fall is measured from the frame's start whatever the plant lifted the pick by (r0004's take compares
      // the feet the last take wrote): a pull-back up a face is a rise, never a fall.
      const fromY = this.frameStartY();                          // C88 (2), B3: measured from the frame's start, as the frame end is
      const drop = (f: { y: number }): boolean => f.y - fromY <= -SEAL_TUNING.groundTouchDistance;   // the frame end's take-off test, `<=` (D4:L497305)
      // L208 (the fresh review's F1): a seeded spawn's first frame holds too, so its first pick is the frame end's, from the
      // moved position -- no stand at a part-moved column under a leaning face (`seed`).
      const up = this.seeded_ ? null : this.correctionHold(x, z, floor);
      this.heldForCorrection = up !== null;
      if (up) {                                                  // B1: held at the feet's height for the pending rise (`correctionHold`)
        this.groundHeldX_ = 0; this.groundHeldZ_ = 0;
        s.x = x; s.z = z;
        this.setFloorNormal(up.normal);
        this.pickRegion_ = up.poly.region >>> 0;
        this.groundAt_ = [s.x, s.z];
        return;
      }
      if (this.seeded_ || !floor || !endFloor || drop(floor) || drop(endFloor)) { this.groundHeldX_ = mx; this.groundHeldZ_ = mz; return; }   // held for the frame's end, the body stays
      this.groundHeldX_ = 0; this.groundHeldZ_ = 0;
      s.x = x; s.z = z;
      const yWas = s.y;
      this.noteRise(this.soilY(floor) - yWas);                   // the pending rise the walk takes itself, told to the client
      s.y = this.soilY(floor); this.setFloorNormal(floor.normal);   // FLE-2: the hold at the floor + its soil's offset
      this.groundFrameDrop_ += s.y - yWas;                       // C88 (2): what this frame's own ticks did to the feet
      this.pickRegion_ = floor.poly.region >>> 0;                // LATER 1005: the frame's floor so far (the frame end decides)
    } else {
      this.groundHeldX_ = 0; this.groundHeldZ_ = 0;
      if (idleFrame) this.groundIdle_ = false;
      // Row 2 (e): the frame's start, for the walk-off probe; C88 (2): its feet are the body's less what this frame's ticks
      // between its ends did to them (a writer outside the walk -- a correction, a lift -- moves the start with the body).
      const startY = this.frameStartY();
      this.forgetFrameHeight();
      const frameFrom: [number, number, number] | null = this.groundFrom_ ? [this.groundFrom_[0], startY, this.groundFrom_[2]] : null;
      if (this.groundEndpoint(x, z, startY, liftMet)) {          // C88 (2): the fall from the frame's start; C118 (1): the resolved lift
        this.groundRefusals_ = 0;
        this.groundHit_ = this.inAir ? null : [s.x, s.y, s.z];
        if (!this.inAir && frameFrom) this.stepDownProbe(frameFrom, this.endFloorY_);   // row 2 (e): the take's clear and the prone step-down's probe
      } else {
        const hit = this.groundHit_!;
        s.x = hit[0]; s.y = hit[1]; s.z = hit[2];                // FUN_005b0420 D:L467091-467103: back at the last hit
        this.stopSlide();                                        // +0x1340 zeroed; the velocity and the ramp kept
        // The floor contact goes with the miss: r0004's put-back branch (the switch 0x40a390 set, 1 running: IQ-120)
        // zeroes +0x111c (`FUN_005b6200` D4:L508322), so no frame after pushes again (Codex's read, the fifth).
        this.setFloorContact(null);
        if (++this.groundRefusals_ >= GROUND_RETRY_REFUSALS_READING.refused) { this.groundRefusals_ = 0; this.groundIdle_ = true; }
      }
      this.groundFrom_ = this.inAir ? null : [s.x, s.y, s.z];    // LATER 1194: the next frame starts where this one ended
    }
    this.groundAt_ = this.inAir ? null : [s.x, s.z];
  }

  /**
   * The horizontal move of a tick in sub-steps of at most `MAX_SUBSTEP`: on the ground, or in the air past an edge.
   * SEGMENT-BODY (`WALL_BODY_READING` 'segments'): the walls first, once, on the whole move from where the tick began
   * (`resolveSegments`, still or not: a still body casts along its facing, D:L415135-415161), then the floors along
   * what is left, sub-step by sub-step (`step`'s floor rules, the port's own: `FUN_005b0840` probes once at the new
   * position). LATER 1148: a ground move with no AI correction goes to `groundFrameMove` instead
   * (`GROUND_FLOOR_PROBE_READING` 'frame-end'): the floor once a game frame, at its end. LATER 2725: `lift`, the plant's
   * vector's y (a SLIDE's EXIT tick only: the draw-back SLIDE3-PC1 evidences), and `planted`, the move the plant's step,
   * both taken by `groundFrameMove`
   * (the walk's frame-end path); 0 and false everywhere else.
   */
  private move(dx: number, dz: number, correct?: GroundCorrection, parted = false, lift = 0, planted = false): void {
    if (!parted) [dx, , dz] = this.pushApart([dx, 0, dz]);       // `parted`: the walk's tail slid it before its pushes (row 2 (e))
    if (WALL_BODY_READING === 'segments') {
      if (GROUND_FLOOR_PROBE_READING === 'frame-end' && this.walkTick_ && !this.inAir && !correct) { this.groundFrameMove(dx, dz, lift, planted); return; }   // its walls there, with the held move
      [dx, , dz] = this.resolveSegments([dx, 0, dz]);
      const distance = Math.hypot(dx, dz);
      if (distance === 0) { if (correct && !this.inAir) this.step(0, 0, correct); return; }
      const parts = Math.ceil(distance / MAX_SUBSTEP);
      for (let i = 0; i < parts; i++) {
        if (this.inAir) this.airStep(dx / parts, dz / parts);
        else this.step(dx / parts, dz / parts, i === parts - 1 ? correct : undefined, !!correct && i < parts - 1);
      }
      return;
    }
    const distance = Math.hypot(dx, dz);
    if (distance === 0) { this.pushOut(); if (correct && !this.inAir) this.step(0, 0, correct); return; }
    const parts = Math.ceil(distance / MAX_SUBSTEP);
    for (let i = 0; i < parts; i++) {
      if (this.inAir) this.airStep(dx / parts, dz / parts);
      else this.step(dx / parts, dz / parts, i === parts - 1 ? correct : undefined, !!correct && i < parts - 1);
    }
  }

  /**
   * One airborne tick. The carried velocity moves the feet across the ground at the tick (a per-second law); the
   * vertical steps once per 30 Hz game frame the tick completes (`airClock`, PF.R8: the discretisation is the game's,
   * research 208 section 2) -- none on some ticks, one on most. Each frame, in `FUN_005af930`'s order (research 90
   * section 8): a running jump's `JUMP_DELAY` counts down by the frame's dt, and on the frame it runs out the fall speed
   * becomes `runningJumpSpeed` up (`actor+0x133c = +0x1364`); then `FUN_0059b440`: gravity on `vy`, then the height by
   * `vy`. While the delay runs the landing is off (`FUN_0059ad30` wants `actor+0x1360 <= 0`) and the feet sink from rest.
   * Then, each tick, the floor as the ground takes it
   * (`selectFloor`): feet under it are put on it -- a rise goes on, a fall is the landing, classed and given its clip
   * by `land` (web research 86 section 6.3: before 2026-09-29 only a floor under the feet as they were was looked at,
   * so a slope rising over a jump's feet was never met and the SEAL fell through it). The stick reads 0 in the air (`FUN_005af930`
   * zeroes `actor+0x240..0x244`).
   *
   * A tick that ends two game frames or more (no live caller: the page and the room tick at 1/60, the hostage follower at
   * one game frame) runs as one air tick a frame, each moving the body and testing its floor at its own resolved column,
   * as the original's one tick a game frame does (`FUN_0059b440` D:L456496-456516 on the frame's move; the probe
   * `FUN_005b0420` D:L467091-467103); the last carries the part-frame past the last frame's end, as a 60 Hz tick that
   * ends a frame does; a backlog the frame clock would drop (`GAME_FRAME_MAX_STEPS`) is not run. A landing ends the tick.
   * (The stricter reader's multi-frame finding on 51e748f689, 2026-12-16: *was* K + 1's floor tested at the column the
   * tick started on, before its move, the frames stopped there -- a body carried off a lip kept one gravity step for two
   * frames.)
   */
  private fall(dt: number, forward: number, right: number): void {
    if (dt > GAME_FRAME_DT) {                                    // only a tick longer than a frame can end two
      const clock = new GameFrameAccumulator(this.airClock.maxSteps);
      clock.advance(this.airClock.remainder);                    // the flight's clock as it stands (ends no frame)
      const frames = clock.advance(dt);
      if (frames > 1) {
        for (let i = 0; i < frames && this.inAir; i++) {
          const toEnd = GAME_FRAME_DT - this.airClock.remainder;
          this.airTick(i < frames - 1 ? toEnd : toEnd + clock.remainder, forward, right);
        }
        return;
      }
    }
    this.airTick(dt, forward, right);
  }

  /** `fall`'s one air tick: it ends one game frame at most. */
  private airTick(dt: number, forward: number, right: number): void {
    const s = this.state;
    this.stopSlide();                                            // airborne: the slide stops, no exit landing (research 201 §3)
    s.stickForward = 0; s.stickRight = 0;
    this.ground_ = { state: 'idle', forward: 0, right: 0, cls: -1 };
    [s.vx, s.vz] = this.carried;
    this.airTime += dt;
    // The cure's reader of 60a7739c28: the frame's push is the driver's (D:L418169), before the actor pass's walls
    // (D:L417825); the port decides it after the floor test, after its walls -- so the walls of every tick of a frame
    // whose push is owed read the fall it pushes (`headLine`), cleared once they have run. (`launchPopped_` is this
    // frame's `popWaits` until the clock below clears it.)
    this.airHeadPush_ = !this.airPushRefused(this.launchPopped_);
    const startX = s.x, startZ = s.z;                            // where the tick began (HOTFIX BRIDGE-WEDGE)
    const segments = WALL_BODY_READING === 'segments';
    if (!segments) this.move(s.vx * dt, s.vz * dt);
    const from = s.y;
    // MISSION R8, the drawing's bookkeeping only (see `airFrom`): a move of the height not made by a game frame (a
    // nudge, a floor ridden) carries the last frame's pair with it; each frame records the height it starts from.
    this.fell = true;
    this.airFrom += s.y - this.airTo;
    this.airTo = s.y;
    const frameEnds = this.airClock.advance(dt);                 // AIR-PROBE: this tick ends a game frame when > 0
    this.airFrameEnded_ = frameEnds > 0;                         // LATER 1005: the frame's pick is committed at its end (`tick`)
    const popWaits = this.launchPopped_;                         // the launch popped in this frame: no push at its end
    if (frameEnds > 0) this.launchPopped_ = false;               // the pop's frame has ended: the next frame may push
    let missed = false;                                          // this frame's probe missed (`airPush`'s queued flag)
    for (let frames = frameEnds; frames > 0; frames--) {
      if (this.landPending_) {
        // LATER 1176 (`LANDING_FRAME_READING`): the frame after the contact is an unflagged frame (the clamp cleared the
        // flag on K, D:L456314-456323): `FUN_0059b440` adds g dt, moves the altitude by it (D:L456496-456498) and then tests
        // it against the bare floor (the floor test below), handing the speed to the landing on or under it at a fall speed
        // of 0 or more (D:L456513-456516; r0004 D4:L497520-497540) -- from the feet as K left them, or as a correction has
        // moved them since (the second reader's (4) on C105: *was* a landing from the vertical speed alone, the feet put
        // back at K's height). C3: lifted while RISING, the same frame rides the floor and lands later on contact.
        s.vy -= SEAL_TUNING.gravity * GAME_FRAME_DT;
        this.landPending_ = false;
        this.airFrom = s.y;
        s.y += s.vy * GAME_FRAME_DT;
        this.airTo = s.y;
        // A tick of two frames or more runs one air tick a frame (`fall`), so K + 1's floor test below comes before any
        // later frame steps, at K + 1's resolved column (the cure's reader of 970419aec1: *was* a K + 2 step first; the
        // stricter reader of 51e748f689: *was* then an early stop tested at the column the tick started on).
        continue;
      }
      this.airFrom = s.y;
      // FUN_005af930 (D:L466797-466803) counts actor+0x1360 down by the frame's dt, then FUN_0059b440 (D:L456496-456498)
      // adds g dt to the fall speed and moves the height by it -- the wind-up's frames included: from 0.1 the delay
      // reads 0.0666, 0.0333, then -0.0001, so the feet sink g dt^2 (1 + 2) = 0.785 over two frames and the third
      // takes the impulse before its step: 79.9 - g dt up, 1.62 over the floor (research 90 section 8's order).
      if (this.jumpDelay > 0) {
        this.jumpDelay -= GAME_FRAME_DT;
        if (this.jumpDelay <= 1e-9) { this.jumpDelay = 0; s.vy = runningJumpSpeed(); }
      }
      s.vy -= SEAL_TUNING.gravity * GAME_FRAME_DT;
      s.y += s.vy * GAME_FRAME_DT;
      this.airTo = s.y;
    }
    // HF2-slim's air pass (`airWalls`) is the disc arm's: on the segment path the segments carry the fall's walls.
    let picked: ReturnType<typeof selectFloor> | undefined;
    if (segments) {
      // SEGMENT-BODY: the tick's whole displacement -- the carried move across and the frames' fall -- is the segments'
      // (`FUN_0054d9a0` D:L416501-416530; `FUN_0054aa30` D:L415157-415166), resolved from where the tick began
      // (`resolveSegments`); the move across then takes the probe-miss rule (`AIR_FLOOR_PROBE_READING`), the height what
      // is left.
      const dy = s.y - from;
      s.y = from;
      // AIR_SEGMENT_DIRECTION_READING (Scotho's loose jump batch, 2026-11-08): the records lie along the tick's move with
      // the body's vertical speed in it on every tick, as the original's one tick a game frame always has (its frame's
      // displacement `+0xf44` carries the fall, `FUN_0054d9a0` D:L416501-416530, normalised in three axes for the
      // records, `FUN_0054aa30` D:L415134-415166). The height steps at 30 Hz, so half the 60 Hz ticks had a level `dy`
      // and laid the records flat and low: a running jump met a face its records clear in the original.
      const geomDy = AIR_SEGMENT_DIRECTION_READING === 'velocity' ? s.vy * dt : dy;
      const askedAir = this.pushApart([s.vx * dt, geomDy, s.vz * dt]);
      // LATER 1713 (`AIR_WALLS_PER_TICK_READING`): once a game frame, from the frame's start (a tick of about a frame's
      // dt, over 1.5 `TICK`, is its own frame, as on the ground).
      const [rx, ry, rz] = AIR_WALLS_PER_TICK_READING === 'per-frame' && dt <= 1.5 * TICK
        ? this.airFrameWalls(askedAir, frameEnds > 0, dt)
        : this.resolveSegments(askedAir);
      if (AIR_FLOOR_PROBE_READING === 'frame-end') {
        // AIR-PROBE (research 399): the resolved move whole; the floor probed once a game frame, on the tick that ends
        // it, at the move's end (`FUN_005506a0` D:L417822-417826, `FUN_005b0840` at `+0xf54`), from the feet as the tick
        // found them + `probeLift` -- the sub-step's pick, at the column `AIR_PROBE_COLUMN_PLACEHOLDER` names. A hit is the
        // last hit; a miss (`DAT_003df1c8` 1) puts x/z back at it and zeroes the slide speed `+0x1340` (`FUN_005b0420`
        // D:L467091-467103; `+0x111c` has no counterpart here). The height is left to the frames' step below.
        s.x += rx; s.z += rz;
        if (frameEnds > 0) {
          // LATER 1005: this pick is the frame's altitude pick -- its polygon's word, or null on the miss (D4:L508289).
          const airPick = selectFloor(probeGround(this.grid, s.x, s.z, this.layers()), s.y + this.probeLift(), s.y);
          this.pickRegion_ = airPick ? airPick.poly.region >>> 0 : null;
          if (airPick) this.airHit = [s.x, s.z];
          // FLE-1: the miss clears the flag (D:L467096-467097; D4:L508317-508318) -- one up, or one this frame's push queued:
          // the probe read (the actor pass, slot +0x24, D:L145064-145071) follows the driver's push in the frame.
          else { [s.x, s.z] = this.airHit; this.stopSlide(); missed = true; if (this.fleFlag_ || this.fleArm_ !== null) this.fleMissClear_ = true; }
        }
      } else {
        const distance = Math.hypot(rx, rz), parts = Math.ceil(distance / MAX_SUBSTEP);
        for (let i = 0; i < parts; i++) this.airStep(rx / parts, rz / parts);
      }
      // `AIR_HEIGHT_READING`: the height is the frames' own step (`FUN_0059b440` on the altitude `+0x2e4`), not the
      // resolved displacement's y -- the jam zeroes `+0xf44..+0xf4c`, not the fall.
      s.y = from + (AIR_HEIGHT_READING === 'altitude' ? dy : ry);
      this.airTo = s.y;
      [s.vx, s.vz] = this.carried;
    } else picked = this.airWalls(startX, startZ, from);
    this.airHeadPush_ = false;                                   // the walls have run: the head line reads the stack again
    if (this.jumpDelay > 0) {                                    // the wind-up: the landing is off
      if (frameEnds > 0) this.airPush(popWaits, missed);         // the branch still decides (the launch on top: no push)
      this.airFrameEnd(frameEnds > 0);
      return;
    }
    // The floor is FUN_005b5d40's pick, as on the ground: the highest at or under the probe's origin + 1 (the feet as
    // they were + `probeLift` + 1, the tick's one origin), else the lowest while within 20 over the feet -- so a slope that rose over the feet is still
    // theirs. FUN_0059ad30 (456313-456322) puts the feet on it whenever they are under it, rising or not: rising into the
    // ground the feet ride it and the rise goes on; falling, it is the landing (web research 86 section 6.3) -- at once for
    // a body in the launch (FUN_0059b440's strict landing, D:L456513-456516), a game frame later for a fall under the flag (`FALL_FLAG_READING`, a walked walk-off; FLE-1),
    // whose +0x1061 bit 0x02 keeps FUN_0059b440 off that landing (D:L456506-456511) until the clamp has cleared it
    // (LATER 1176, `LANDING_FRAME_READING`; *was:* read as the walk-off branch D:L456502-456512 zeroing the fall speed).
    // HF2-slim: the air pass's own pick at the same point, the same origin and feet, when it left the body there.
    const floor = picked !== undefined ? picked : selectFloor(probeGround(this.grid, s.x, s.z, this.layers()), from + this.probeLift(), s.y);
    // LATER 1005: on the arms with no frame-end pick above, this is the frame's altitude pick (a hit's word; a miss, null).
    if (frameEnds > 0 && !(segments && AIR_FLOOR_PROBE_READING === 'frame-end')) this.pickRegion_ = floor ? floor.poly.region >>> 0 : null;
    if ((this.fleFlag_ || this.landPending_) && LANDING_FRAME_READING === 'next-frame') {
      // FLE-1 / LATER 1176: a flagged fall's floor test runs only on a tick that ends a game frame; between, the body is
      // left as the frame left it. Frame K is the first whose store is strictly UNDER the floor (D:L456314-456317):
      // lifted to it, airborne, the speed kept; frame K+1 steps on unflagged (above) and the floor test below lands it.
      if (this.fleFlag_ && frameEnds > 0 && floor && s.y < floor.y) {
        // FLE-2: tested against the BARE floor, lifted to the floor + its soil's offset on the same frame (FLE.R4) -- the
        // rig's frame tables reach the rest root 42.575 on frame K itself, never the bare 43.375 (fallLedge.test.ts).
        s.y = this.soilY(floor);
        this.setFloorNormal(floor.normal);
        this.fleFlag_ = false;
        this.landPending_ = true;
        this.airFrom += s.y - this.airTo;
        this.airTo = s.y;
      }
    } else if (floor && s.y <= floor.y) {
      // FLE-2: the test against the BARE floor (D:L456505-456514); at or under it the body is written at the floor + its
      // soil's offset, rising or falling (D:L456513-456523, the review's F5); only a landing (vy <= 0) lands.
      s.y = this.soilY(floor);
      this.setFloorNormal(floor.normal);
      if (s.vy <= 0) {
        if (this.knockFallOnTop()) this.holdKnockFall(floor.normal[1]);   // LATER 1691: the fall held, not landed
        else this.land(forward, right);
      }
      this.airFrom += s.y - this.airTo;                          // MISSION R8: the floor's correction carries the pair
      this.airTo = s.y;
    }
    if (frameEnds > 0 && this.inAir) {
      this.airPush(popWaits, missed);                            // the frame's floor test has not landed it: the push
      if (this.fleArm_ !== null) {
        // FLE-1: the walk-off's first air frame ends -- the push and the flag after its floor test (D:L466967-466969,
        // D:L440727), then the pose add (`FUN_0059b870`): the edge gait's root less the fall clip's. C2: the branch runs
        // only for a body alive at the frame's end (health > 0, D:L466816; r0004 D4:L508011) -- a corpse released by its
        // death (`releaseMove`, the page's `setDead`) takes no flag and lands on its contact.
        if (!this.dead_) {
          this.fleFlag_ = true;
          s.y += this.fleArm_;
          this.airTo = s.y;
        }
        this.fleArm_ = null;
      }
      // FLE-1: the frame's probe miss, after the push and its pose add (the driver's, `FUN_0057a330` D:L418454 ->
      // `FUN_0059b870`) -- so it clears a flag this frame's push raised, as it does an older one; from the next frame.
      if (this.fleMissClear_) { this.fleFlag_ = false; this.fleMissClear_ = false; }
    }
    this.airFrameEnd(frameEnds > 0);
  }

  /**
   * FUN_005af930 (466729-467019), the airborne branch: with neither action 8 (`Jump launch`) nor 9 (`Jump fall`) current,
   * FUN_0057e130 -> FUN_0057e050 pushes `Jump fall`. The launch is `NoInterrupt ()` and ends only with its play
   * (FUN_00582540 on FUN_0028c6e0's end, 2.21 s) or the landing's pop, so a flat running jump (0.75 s) lands in the launch
   * -- about its key 8 -- and `seal_runningjump_in_air` plays only on a walk-off or a flight outlasting the launch. Run on
   * the tick that ENDS an air frame, after that frame's floor test, for a body it left in the air: the branch tests the
   * floor (`FUN_0059b440`, D:L466809) before it decides to push (the living body and the airborne bit, D:L466816-466817;
   * the push, D:L466956-466969), so a frame whose floor test lands the body pushes nothing (the stricter reader's
   * action timing on 51e748f689, 2026-12-16: *was* pushed at the top of the first tick after the last frame's end, before
   * the frame clock and the floor test, so the page and the room's snapshot met one tick of `Jump fall` before a landing
   * on that frame). The push waits for the game frame after the launch's pop (`popWaits`, `launchPopped_`): the driver tests
   * it in `FUN_005af930` (D:L418169) before the action's end `FUN_00582540` (D:L418193) pops the launch, so on the pop's
   * frame the launch is still on top (the second reader's (1) on C105).
   */
  private airPush(popWaits: boolean, missed: boolean): void {
    if (this.airPushRefused(popWaits)) return;
    this.start('fall', null);                                    // FUN_0057e050: `Jump fall`
    // [b] FALL_FLAG_AIR_PUSH_READING: the push sets the flag (D:L440726-440728), raised at once after it, at this air
    // frame's end (D:L466969); its pose step the named stand-in FALL_AIR_PUSH_POSE_STEP_PLACEHOLDER. A flag already up (a
    // walk-off's, a placed body's) stays. B3: the branch runs for a living body only (health > 0, D:L466816; r0004
    // D4:L508011), so a corpse's fall carries no flag. A probe miss on this frame (`missed`) clears the flag the push
    // raised (the actor pass's probe follows the driver's push in the frame, D:L145064-145071, D:L467096-467097).
    if (FALL_FLAG_AIR_PUSH_READING === 'flagged' && !this.dead_ && !this.fleFlag_ && this.fleArm_ === null) {
      this.fleArm_ = FALL_AIR_PUSH_POSE_STEP_PLACEHOLDER;
      if (missed) this.fleMissClear_ = true;
    }
  }

  /**
   * `airPush`'s refusals: the launch, the fall or a knock's fall on top, the turret set (R4P-R2, L106: r0004's predicate,
   * `turretSetOn`, D4:L481315), or the launch popped on this frame (`popWaits`). Asked at the push and, before the tick's
   * walls, for the head line they read (`airHeadPush_`).
   */
  private airPushRefused(popWaits: boolean): boolean {
    const held = this.action_?.name;
    // LATER 1816: nor over a dive carried off an edge -- the branch pushes no `Jump fall` while `dive_to_prone` is current
    // (`PostCheckDIDown`, D:L466957-466958; the traversal's dive goes on in the air and its clip is drawn, to the floor:
    // `DIVE_AIR_END_READING`), so neither the push's flag ([b]) is raised nor do the walls read the fall's head: the
    // dive's fall stays unflagged.
    return held === 'fall' || held === 'launch' || held === 'fallForward' || held === 'fallBackwards' || this.turretSetOn?.() === true || popWaits
      || this.diveCurrent();
  }

  /**
   * LATER 1713 (cx-1713 F2): the air tick's end, after every correction of the tick (the floor ridden, the flagged fall's
   * lift, the walk-off's pose step): a frame end starts the next air frame here, and every tick records where it left
   * the body (`airAt_`), so the next frame's walls start from the body as the tick left it.
   */
  private airFrameEnd(ends: boolean): void {
    const s = this.state;
    if (!this.inAir) return;
    if (ends && this.airFrom_) this.airFrom_ = [s.x, s.y, s.z];
    this.airAt_ = [s.x, s.y, s.z];
  }

  /**
   * FLE-1 (`FALL_POSE_ROOT_READING`): the walk-off's pose step on air frame 1 from the gait it left the edge in
   * (`groundBefore`, the leaving tick's ground state): the crouched full-stick run (`seal_run`) or the crouched settled
   * forward walk (`seal_crouchwalk`, the stick rescaled to 14 / 14.8, D:L444159-444169); any other gait none
   * (`FALL_ROOT_BLENDED_GAITS_READING`).
   */
  /**
   * FLE-2 (`LANDING_FOOT_STEP_OFFSET_READING`; research 151 s9.1): the height a standing or landing body is held at --
   * the floor's y plus its soil's `FOOT_STEP_OFFSET` (`FUN_0059b440` D:L456513-456523, every frame on the ground;
   * `FUN_005b0420` D:L467105-467118 at a lift), the soil the floor polygon's material byte names, byte 0 the map's
   * default (`FUN_002ddc30` D:L181208; `Grid.defaultMaterial`). -0.8 on GRASS, BROKEN GLASS, LEAVES, ICE, SNOW and GRAVEL.
   * The bare floor in the cases of s9.1: a dive (`FUN_00577e40` with `DAT_003def08`, D:L456503, bare at D:L456544-456559 -- the
   * port's dive carry, `glide(..., dive)` from `traversal.ts`; every other glide, the hostage's `glideAi` and the bots'
   * navigation probe, takes the ordinary path and the offset: the review's F2); the floor block skipped (D:L456491 --
   * the airborne passes, which never call this). The flagged fall's K lift: D:L456314-456321 writes the bare floor and
   * sets bit 2 (D:L456320) and bit 0 (D:L456321), and the bit-0 lift path (`FUN_005b0420` D:L467105-467118) then writes the floor + the
   * offset on the same frame -- so the K lift's height is the floor + the offset; the rig's frame tables (q29, MP12)
   * agree, reaching the rest root 42.575 on frame K.
   */
  private soilY(floor: { y: number; poly: { material: number } }): number {
    return floor.y + this.soilOffset(floor);
  }

  private soilOffset(floor: { poly: { material: number } }): number {
    return this.diving_ ? 0 : footStepOffset(floor.poly.material, this.grid.defaultMaterial ?? 0);
  }

  private fallPoseStep(): number {
    const g = this.groundBefore, R = FALL_POSE_ROOT_READING;
    if (this.stance_ !== 'crouch' || !g) return 0;
    if (g.state === 'stand' && g.forward === 1 && g.right === 0) return R.run - R.fall;
    if (g.state === 'crouch' && Math.abs(g.forward - 14 / 14.8) < 1e-9 && g.right === 0 && g.cls === 1) return R.crouchWalk - R.fall;
    return 0;
  }

  /**
   * The landing (`FUN_005af930` -> `FUN_005af590`, decomp 466641-466728): the contact speed classed for the hook
   * (`./physics` `landingKind`); over `land_hard_fall_rate` the hard clip, else with the stick at rest or the last
   * airborne velocity (the fall included -- the original's sums the move's, not the fall: LATER 1377) under `LAND_STILL` the soft one, else none -- the stick taking the run on at
   * once (`actor+0x248 = +0x244`). No jump for `JUMP_LOCK` after (`actor+0x135c`, `FUN_005af930` D:L466889).
   *
   * A slide exit passes `slideExit` (the slide speed) and is `FUN_005af590` only: no jump lock. Its still test reads
   * the actor's horizontal velocity and the stick (D:L466676-466684), not the slide speed — that speed is over
   * `land_fall_rate` by the time this runs, so putting it in `vy` made the slow-velocity branch fail. Research 80
   * §2.4 and research 230 read the stick half as at rest (`idle`, `FUN_00586f00`'s 0.03, the two axes at
   * D:L466680-466681). No wider small-stick threshold is transcribed, so none is added.
   */
  /**
   * LATER 1349 (B-90; `LANDING_STANCE_READING`): a landing that pushes its clip stands, the stance held before it kept as
   * the request, which `retryStance` takes back each tick once the clip frees the body (B90-PC4: prone 20 frames, crouch
   * 20; the stick held cuts the clip: 2). A landing with no clip keeps the stance (`LANDING_NO_CLIP_STANCE_READING`). Not
   * for a knock's landing (it does not reach the landing function: the touchdown dispatch sends it to r0004 0x585a80,
   * 0x5b5a64-0x5b5be4; the 1349 review's F4) or a dive's (its own landing, 0x585900, writes no stance). Unread, not built: the gate rewrites the request to the current stance when the crouch room test blocks
   * (r0004 0x558354-0x558364 and kin; the settling read's review F2), so a blocked room test after a clip landing would
   * turn the request into stand -- not captured.
   */
  private landingStand(): void {
    if (LANDING_STANCE_READING !== 'stand' || this.knockLanding_ || this.diveCurrent() || this.stance_ === 'stand') return;
    const held = this.pending_ ?? this.stance_;
    this.stance_ = 'stand';
    this.posture_ = 'stand';
    this.pending_ = held;                                        // `+0x374` kept: not `set stance`, which forgets it
  }

  /** Whether the traversal's dive is under way (`Traversal.inDive`), as `aimProne` asks it. */
  private diveCurrent(): boolean {
    return (this.driver as (TickDriver & { inDive?(): boolean }) | null)?.inDive?.() === true;
  }

  /** Whether the action on top is a knock's fall (`Fall forward` / `Fall backwards`). */
  private knockFallOnTop(): boolean {
    const n = this.action_?.name;
    return n === 'fallForward' || n === 'fallBackwards';
  }

  /**
   * LATER 1691 (`KNOCK_LAND_GATE_READING`): the touchdown of a knock's fall. Grounded with the fall still on top, the
   * knock zeroed -- its velocity and the carried push (D4:L508159-508169) -- and the gate asked at once, as the original
   * asks it on the landing frame (D4:L508075-508077).
   */
  private holdKnockFall(ny: number): void {
    const s = this.state;
    // The contact store `+0x1368` takes the fall speed (D4:L508159-508160), the landing's damage read with it at `Land`
    // (D4:L508150-508158): kept here and handed back to `land`. The store takes it ONCE: the fall's start writes -1.0
    // (D4:L482790) and the gate stores only while it is negative (the review's F1; the record's impact_speed unchanged
    // through the hold, KB-1 rows 144-147, KF-1 143-148), as the port's kept touchdown speed.
    const contact = Math.max(0, -s.vy);
    s.vx = 0; s.vz = 0; s.vy = 0;
    this.carried = [0, 0];
    this.inAir = false;
    this.jumping = false;
    this.landPending_ = false;
    this.knockHold_ = { ny, contact };
    this.knockGate();
  }

  /**
   * LATER 1691: the gate on a held knock fall -- `Land` when the fall clip's posed root height (its root track's height
   * at the play's phase, `actionRoots`) is at or under the limit, else the hold goes on; true when it landed. No root
   * track (a mover with no clips): `Land` at once, as before the gate.
   */
  private knockGate(): boolean {
    const hold = this.knockHold_, a = this.action_;
    if (!hold || !a || !this.knockFallOnTop()) { this.knockHold_ = null; return false; }
    const G = KNOCK_LAND_GATE_READING;
    const limit = hold.ny > 0 ? Math.min(G.cap, G.limit / hold.ny) : G.cap;
    const root = this.knockFallRoot(a);
    if (root !== null && root > limit) return false;
    this.knockHold_ = null;
    this.state.vy = -hold.contact;                                // the store's speed, as the touchdown met it
    this.land(0, 0);
    return true;
  }

  /** The fall clip's root height at its play's phase (its root track's y keys, `actionRoots`), or null with none. */
  private knockFallRoot(a: MoverAction): number | null {
    const keys = this.actionRoots?.get(SEAL_ANIMS[a.name as 'fallForward' | 'fallBackwards']);
    if (!keys) return null;
    const n = rootFrames(keys);
    if (n < 2 || keys.length < 3 * n) return null;
    // The fall has no end of its own (`seconds` null: it lasts to the landing); its clip's play length is the clip's.
    const c = ACTION_CLIPS[a.name as 'fallForward' | 'fallBackwards'], length = oneShotSeconds(c.playback, c.frames);
    const phase = Math.min(1, Math.max(0, a.t / length));
    const f = phase * (n - 1), i = Math.min(n - 2, Math.floor(f)), t = f - i;
    return keys[2 * n + i]! * (1 - t) + keys[2 * n + i + 1]! * t;
  }

  private land(forward: number, right: number, slideExit?: number): void {
    const s = this.state;
    const speed = slideExit ?? Math.max(0, -s.vy);
    const still = idle(forward, right) || Math.hypot(s.vx, slideExit === undefined ? s.vy : 0, s.vz) <= LAND_STILL;
    let clip: Landing['clip'] = null;
    const knocked = this.action_?.name;
    this.knockLanding_ = knocked === 'fallForward' || knocked === 'fallBackwards';
    // R4P-104: the dive's landing (r0004 0x585900) asks the fall's damage at the contact speed x 1.2 (0x585980-0x585994).
    const dived = this.diveFall_ && !this.knockLanding_;
    this.diveFall_ = false;
    if (knocked === 'fallForward' || knocked === 'fallBackwards') {
      // BLAST KNOCK: on the ground in `Fall forward` / `Fall backwards`, `FUN_005805b0` (via L441960-441985) pushes
      // `Land forward` / `Land backwards`; its end pushes the get-up (L446653-446700).
      clip = knocked === 'fallForward' ? 'landDeath' : 'landBackwards';
    } else if (dived) {
      // LATER 1816 (R4P-104 review F4; research 151 s3.4; reading, pending review): the dive's landing is not the ordinary
      // one -- the contact's dispatch (D:L466908-466914) sends a body with `dive_to_prone` current to `FUN_00580360`
      // (r0004 0x585900), never to `FUN_005af590`, and the airborne branch pushes no `Jump fall` over the dive (`FUN_005af930`
      // D:L466732-467017, the skip at D:L466957-466958; the atlas's matched tree, `CZSealBody::PostCheckDIDown`).
      // Alive, it returns with nothing pushed (D:L441948): no clip, so no forced stand (`landingStand` follows a clip
      // only) -- the stance stays prone. Dead, it pops the stack and pushes its clip (D:L441930-441946): the port's
      // corpse landing, the port's stand-in for `FUN_005a0950`'s pick (`DIVE_LAND_DEATH_CLIP_READING`). A dive whose
      // fall outlasts its clip (1.406 s from the press) lands here too: `DIVE_AIR_END_READING` (`Traversal.diveTick`) --
      // whether the original ends it in the air first, its landing then the ordinary one, is unread. A body killed in
      // the fall is not marked (`setAirborne`: the death pops the dive).
      // Charged here, at the contact (R4P-104); the reading that charges it at the dive's pop instead (D:L418166) is
      // recorded beside it in research 86 s6.1, not settled (parity clause 7).
      clip = this.dead_ || this.fallKills?.(speed * DIVE_LANDING_SPEED_FACTOR) === true ? DIVE_LAND_DEATH_CLIP_READING : null;
    } else if (speed > JUMP_TABLE.land_hard_fall_rate) {
      // FUN_005af590 by FUN_005ac1f0's class: death `Land forward`, heavy one of the two hits, else `Jump land hard`.
      // R4P-104: an AI online is spared with class 0 (r0004 0x5b2168-0x5b21a4): the clip's class, never the sound's.
      const cls = this.onlineAi ? AI_ONLINE_LANDING_CLASS : landingClass(speed);
      // A corpse's class is 3 whatever its speed (D:L466658-466660: the alive bit clear): `Land forward`, no coin (PF-21).
      // FALL-DEATH-LAND: the fall's damage runs before the pick (`FUN_005ac1f0` D:L466656), so a body this landing kills
      // (`fallKills`) is one too. The living's heavy coin (L466667-466669) from the command (LANDING_HIT_DRAW_READING), or a test's `random`.
      const corpse = this.dead_ || this.fallKills?.(dived ? speed * DIVE_LANDING_SPEED_FACTOR : speed) === true;
      const draw = cls === 2 && !corpse ? (this.random ? this.random() : landingHitDraw(this.commandSeq)) : 1;
      clip = corpse || cls === 3 ? 'landDeath' : cls === 2 ? (draw <= 0.5 ? 'hitStomach' : 'hit') : 'landHard';
    } else if (still) clip = 'land';
    this.landing_ = { kind: landingKind(speed, JUMP_TABLE), speed, airTime: this.airTime, clip, cls: landingClass(speed), knocked: this.knockLanding_, dived };
    this.diveLanding_ = dived && this.diveCurrent();             // LATER 1816: F-A's scope, the dive still under way
    s.vy = 0;
    this.landPending_ = false; this.fleFlag_ = false; this.fleArm_ = null; this.fleMissClear_ = false;
    this.inAir = false;
    // The second reader of d2af430fb1, (2): the walked frame's height starts afresh at a landing -- r0004 rewrites the feet
    // the take measures from at a landing (+0x2e4, D4:L497338-497347) -- so no correction laid in flight is kept as its lift.
    this.forgetFrameHeight();
    this.jumping = false;
    if (slideExit === undefined) this.jumpLock = JUMP_LOCK;
    this.wedgeArmed = WEDGE_PUSH_OUT_ADAPTATION.ticks;           // HOTFIX BRIDGE-WEDGE: a landing may have wedged it
    // PAR-62, PAR-66: the top changes before the driver's cut, clip or none -- no cut on this tick (`cutAsked`).
    this.landedPop = true;
    const covered = this.coveredHold_;
    this.coveredHold_ = null;                                    // PAR-79: a landing's clip pops it with the stack (FUN_005af590 D:L466691-466693)
    // LATER 1349: a landing that pushes its clip stands (`landingStand`); one that pushes none keeps the stance
    // (`LANDING_NO_CLIP_STANCE_READING`).
    if (clip && LANDING_STANCE_READING === 'stand') this.landingStand();
    if (clip) this.start(clip, ACTION_SECONDS[clip], false, 'complete');   // the fall's (or the launch's) end: the landing
    else {
      // FUN_00589aa0 pops the launch or the fall, and FUN_0028da00 hands back the play it was pushed over -- the run
      // the SEAL left the floor in -- so the landing tick poses the locomotion, never a frame of the stand; the next
      // tick's ground state takes the stick on (FUN_005af930's no-clip branch, 0x248 = 0x244).
      this.endBody('complete');
      // LATER 1816: not after a dive -- the dive owned the ground word from its press, so the take-off's is the run it was
      // pressed from, a standing one; the fall's idle is kept and the prone ground state takes the stick on next tick.
      if (!dived) this.ground_ = this.groundBefore;
      s.stickForward = forward; s.stickRight = right;
      // PAR-79: the reload hold the fall covered is handed back with its clip (`FUN_0028da00` D:L135104-135107), its
      // phase kept; the landing's tick advances it (the peek spends the fresh skip, D:L418293, before D:L418454) and asks
      // neither its end nor its cut -- its end from the next tick (`runHold`), its cut a game frame on (`holdCut`).
      if (covered) this.hold_ = { ...covered, t: covered.t + this.clocked, back: 0 };
    }
  }

  /**
   * An airborne sub-step: the walls push, then the column is the ground's own pick, as every tick's probe takes it
   * (`FUN_005b0420` 467037-467110 through `FUN_005b5d40` 470163-470290: the highest floor at or under the origin + 1,
   * else the lowest, refused only when more than 20 over the feet) -- `selectFloor` from the feet +
   * `probeLift`, the tick's one origin (`FUN_005b0840`, socom_pc research 23 s1.1-1.2). A
   * floor found up to 20 over the feet is entered, and the tick's floor then puts the feet on it (`fall`; `FUN_0059ad30`
   * 456313-456322, `FUN_0059b440` 456502-456512). No floor -- the map's edge, a hole, a top more than 20 over the feet
   * -- is the probe's miss, which with `DAT_003df1c8` set (1 in the ELF) puts the actor back at its last hit
   * (`FUN_003157d0` on `+0x400..+0x408`): the sub-step is not taken (research 86 s6.3; OWNER-5 2026-09-29 retired the
   * viewer's former `step_height` allowance here). AIR-PROBE (research 399): on the segment path's airborne tick this
   * per-sub-step refusal is the `'sub-step'` arm of `AIR_FLOOR_PROBE_READING` only -- the built rule probes once a game
   * frame at the move's end and puts x/z back at the last hit on a miss; the disc arm and a ground tick's sub-steps
   * after its take-off (`move`) still come here.
   */
  private airStep(dx: number, dz: number): void {
    const s = this.state;
    const segments = WALL_BODY_READING === 'segments';            // SEGMENT-BODY: the walls already met (`fall`, `move`)
    const [x, z] = segments ? [s.x + dx, s.z + dz] : this.slide(s.x + dx, s.z + dz, s.x, s.z);
    if (!segments && this.crosses(s.x, s.z, x, z)) return;
    if (!selectFloor(probeGround(this.grid, x, z, this.layers()), s.y + this.probeLift(), s.y)) return;
    s.x = x; s.z = z;
  }

  /**
   * PROBE-ORIGIN (LATER 785; research 80 s7): the floor probe's origin over the feet this tick, for every pick the mover
   * makes -- the ground step, the spawn, the slide, the tilt, the push-out, the fall and the airborne sub-step. r0004's
   * rule (`PROBE_LIFT_FLOOR_R0004`, 0x5b67f8-0x5b6844; the r0004 origin trace): max(the skeleton root's posed height on
   * the previous frame, the floor of the stance word `actor+0x174` -- the port's `stance_`, review 1 F2). The mover runs
   * on the room too, with no posed skeleton, so the root term is the mover's own: standing on the ground, under the floor
   * (the trace's 11.480 standing, walking, running), so 11.48; crouched 5.504 (`STANCE`, the trace's); prone
   * `PROBE_LIFT_PRONE_READING`; a crouch run (word 1 on the standing run's body) `CROUCH_RUN_PROBE_ROOT_READING` 10.02;
   * the running jump's launch `RUNNING_JUMP_ROOT` 10.57 under the floor, so 11.48; the standing jump the floor
   * (`STANDING_JUMP_PROBE_ROOT_READING`); the other airborne states the stance's root under max()
   * (`AIR_PROBE_ROOT_READING`); a stance transition the target stance's value at once (`stance_` is written at the
   * press; `PROBE_LIFT_TRANSITION_READING`). The root's one frame of lag matters only where the root term changes, which
   * with these terms is only at a transition and a crouch run's start, so the port carries no lag of its own.
   */
  private probeLift(): number {
    const a = this.action_?.name;
    if (a === 'launch') return probeLiftOf('stand', RUNNING_JUMP_ROOT);                    // word 0: max(10.57, 11.48)
    const transition = a === 'standToCrouch' || a === 'crouchToProne' || a === 'standToProne';
    const word = this.stance_;                                    // `actor+0x174`; a transition's target (PROBE_LIFT_TRANSITION_READING)
    if (transition && PROBE_LIFT_TRANSITION_READING === 'target') return probeLiftOf(word);
    if (a === 'jump' && STANDING_JUMP_PROBE_ROOT_READING === 'floor') return PROBE_LIFT_FLOOR_R0004[word];
    // In the air as on the ground (AIR_PROBE_ROOT_READING 'stance-root'): the stance's root under max().
    return probeLiftFor(word, this.posture_);
  }

  /**
   * HOTFIX BRIDGE-WEDGE (`AIR_WALL_HEIGHTS_READING`; research 217 s2.10): the walls again at the
   * lines over the feet the tick leaves, every airborne tick, moving or still -- the original's displacement carries the
   * fall and its segments are resolved every tick in the air (`FUN_0054d9a0` D:L416501-416530, `FUN_0054aa30`
   * D:L415157-415166, `FUN_005506a0` D:L417822-417826). The feet are the game frames' or, when the tick's pick (`fall`'s,
   * from `from` + `probeLift`) puts them on a floor over them, that floor's: a body carried over a rim it
   * lands on meets the rim's face no more than the landing does. Only faces met from in front of their own normal, from
   * where the tick began (research 281 s4.3, the hull's one-sided hit): a falling body never meets a face from behind
   * here, as the airborne sub-step's two-sided lines at the tick's start still do. The tick's move from (`startX`,
   * `startZ`) that crosses such a face is not taken, as the airborne sub-step's (`crosses`) -- the whole move undone, which
   * is the jam branch's outcome (the body where the tick began, D:L413602-413611 with D:L413918), where the cited hit
   * itself takes only the displacement's part along its normal (`FUN_005483d0` D:L413557-413567). The original also
   * pushes in the same tick: when the deepest hit's depth is over 1.0, `bVar6` is clear (it is set by any of three action
   * checks, actions 0x1a-0x1c, or two others, or the stance word at 2, prone: D:L413481-413502) and there are at most two
   * hits, the displacement takes (depth - 1) along
   * that hit's normal (D:L413612-413614; the depth is gathered only for hits the controller's vtable +0x2c accepts,
   * D:L413569-413587) -- to within 1.0 of the face, not a radius off it. The port builds neither that push nor the jam's
   * trigger (`WALL_DEEP_REVERT_READING`, LATER 283: they want the segments' depths and hit counts), and no stand-off push
   * here: a push to the disc's radius at these lines fought the next tick's sub-step at its own lines, holding a falling
   * body off the floor it would land on (BRIDGE-WEDGE's fold, 2026-11-02: MP61 prone fell through the world, MP1 prone
   * and MP5 crouch / stand-run ended airborne). A body still in front of a face meets it at the next airborne sub-step's
   * lines (`airStep`, two-sided as before) and at its landing (`pushOut`), as on main.
   */
  private airWalls(startX: number, startZ: number, from: number): ReturnType<typeof selectFloor> | undefined {
    if (AIR_WALL_HEIGHTS_READING !== 'start-and-end') return undefined;
    const s = this.state;
    // The tick's floor pick, made once: `fall` takes it back when the body stays where it is (HF2-slim's cost, f9's MP2
    // cells: the pass had doubled the airborne tick's probe).
    const floor = selectFloor(probeGround(this.grid, s.x, s.z, this.layers()), from + this.probeLift(), s.y);
    if (startX === s.x && startZ === s.z) return floor;          // no move: nothing to cross
    const feet = floor && s.y <= floor.y ? floor.y : s.y;
    if (this.crosses(startX, startZ, s.x, s.z, feet, true)) { s.x = startX; s.z = startZ; return undefined; }
    return floor;
  }

  /**
   * One sub-step on the ground: move, slide off the walls, then stand on the floor there -- `selectFloor` from the
   * origin y + `probeLift` (11.48 standing, 5.504 crouched) with the feet at y: the highest floor at or under the origin + 1, else the
   * lowest, refused only when more than 20 over the feet (`FUN_005b5d40` D:L470232-470274), as the airborne sub-step's.
   * No rise is compared with `step_height` (issue #111, research 217 s2.6): the original compares none in the walk --
   * `step_height` is the height of the wall probes (`FUN_0054aa30` D:L415167, research 217 s2.1) and lifts the contact
   * branch's look-ahead query (`FUN_005483d0` D:L413686-413736; research 86 s6.5), which the slide's low probe line at
   * the feet + 6.5 (`wallProbeHeights`) and `crosses` stand for, so a face taller than 6.5 stops the body, and a floor
   * over 6.5 with no face in the way (a stair's side edge) is stepped onto when no floor lies at or under the feet + 6.5
   * at the new point (else the pick is that floor, as before). A climb onto a floor
   * steeper than `max_slope` is not refused (LATER 590, closed: the walk compares no rise, `FUN_005b5d40`
   * D:L470163-470290; a steep face stops the body where the segments at `step_height` meet it, `resolveSegments`); one
   * `ground_touch_distance` or more under the feet (r0004 D4:L497305's `<=`) takes the step and leaves
   * the mover in the air. A refused step is tried again as its part along x and its part along z, so a mover pressed diagonally
   * against an edge runs along it rather than stopping dead; with no floor for either, it stays where it was.
   */
  private step(dx: number, dz: number, correct?: GroundCorrection, deferFloor = false): void {
    const s = this.state;
    let tried = 0, crossed = 0;                                  // HOTFIX BRIDGE-WEDGE: what refused the tries
    for (const [ax, az] of [[dx, dz], [dx, 0], [0, dz]] as const) {
      if (ax === 0 && az === 0 && !correct) continue;
      tried++;
      // SEGMENT-BODY: the walls were met once, on the whole move (`move` -> `resolveSegments`); here the floors only.
      let [x, z] = WALL_BODY_READING === 'segments' ? [s.x + ax, s.z + az] : this.slide(s.x + ax, s.z + az, s.x, s.z);
      // A slide with no room never carries the body through a wall (the disc arm; HF2-slim counts the refusal).
      if (WALL_BODY_READING !== 'segments' && this.crosses(s.x, s.z, x, z)) { crossed++; continue; }
      // FUN_005483d0 D:L413918-413955: final AI correction follows hull resolution, before the ground query.
      // AI ground motion resolves every hull substep before its one correction and floor query.
      // Ordinary player movement omits this seam and keeps its existing per-substep floor decisions.
      if (deferFloor) { s.x = x; s.z = z; return; }
      if (correct) { const at = correct([x, s.y, z]); x = at[0]; z = at[2]; correct = undefined; }
      if (this.groundEndpoint(x, z)) return;
    }
    // HOTFIX BRIDGE-WEDGE: nothing taken, and every try refused by the crossing guard -- wedged, put out. A floor refusal
    // (no floor; a steep rise was one until LATER 590) is the walk's own and never asks the push-out (the review of
    // 20c326dfb: healthy bodies on MP6's and MP9's steep ground were moved).
    if (tried > 0 && crossed === tried) this.unwedge();
  }

  /**
   * `fromY` (Codex C88 finding 2): the feet the fall is measured from -- a walked frame's end passes the frame's start
   * (`groundFrom_`), the feet `+0x2e4` the last take wrote, which r0004's take compares (D4:L497305, D4:L497331), not
   * where a tick between frame ends stood them; the sub-step paths, their own feet.
   */
  /**
   * B1 (the third delta of 8abc30cf08; a browser adaptation, OT.R27: the page's correction of its prediction, the port's
   * netcode with no original; the room's pending correction is always zero, so the room never holds): the floor the net
   * client's pending correction (`pendingCorrection`) will stand the feet on -- picked at the correction's destination
   * from the feet plus its rise -- when that floor lies above the feet and the walk's own pick (`floor`, from the feet
   * here) would lower them or find none. The feet are then HELD at their height for this tick: moved across at it (its
   * walls taken there), no step down, no take-off, no drop counted, no landing; grounded, on the room's floor's normal
   * and polygon word. The installments carry them up to it; a rise with no floor above it (walked off its far edge)
   * holds nothing. This replaces the walk taking a spread rise back at every frame end (the second delta's FBL-1 laid such
   * a rise whole instead). Null: no hold.
   */
  private correctionHold(x: number, z: number, floor: { y: number; poly: { material: number } } | null): ReturnType<typeof selectFloor> {
    const [px, ahead, pz] = this.correctionAhead_, py = ahead - this.riseTaken_;   // less what the walk took itself
    if (!(py > 0) || this.dead_ || this.turretSetOn?.() === true) return null;   // a corpse, a mounted body: off the walked feet
    const s = this.state;
    if (floor && this.soilY(floor) >= s.y - 1e-6) return null;  // the walk keeps or raises the feet itself
    const y = s.y + py;
    const up = selectFloor(probeGround(this.grid, x + px, z + pz, this.layers()), y + this.probeLift(), y);
    if (!up || !(this.soilY(up) > s.y + 1e-6)) return null;    // no floor above the feet for the rise to stand them on
    return up;
  }

  private groundEndpoint(x: number, z: number, fromY?: number, lift = 0): boolean {
    // LATER 2725: `lift`, the plant's vector's y (`groundFrameMove`): the pick from the lifted feet, the fall still from
    // `fromY`; 0 everywhere else.
    const s = this.state, base = s.y + lift, floor = selectFloor(probeGround(this.grid, x, z, this.layers()), base + this.probeLift(), base);
    const up = this.correctionHold(x, z, floor);
    this.heldForCorrection = up !== null;
    if (up) {                                                    // B1: held at the feet's height for the pending rise
      s.x = x; s.z = z;
      this.pickRegion_ = up.poly.region >>> 0;
      this.endFloorY_ = up.y;                                    // the room's pick: the take reads its floor (no step-down from below it)
      this.setFloorNormal(up.normal);
      return true;
    }
    // LATER 1005: the pick's polygon word, kept whether the body stands on it or leaves the floor (`FUN_005b6200` copies a
    // hit's record whole, D4:L508344-508357); a miss -- the body put back at its last hit -- zeroes it (D4:L508289).
    this.pickRegion_ = floor ? floor.poly.region >>> 0 : null;
    if (!floor) return false;
    const rise = floor.y - (fromY ?? s.y);
    s.x = x; s.z = z;
    this.endFloorY_ = floor.y;                                   // R0004-MOVER row 2 (e): the take's margin reads the floor's own height
    if (rise <= -SEAL_TUNING.groundTouchDistance) {                // r0004: the floor + the ground touch AT or under the feet (D4:L497305)
      s.y = base;                                                // leaving from the lifted feet (no-op off the plant)
      this.takeOff(this.bodyVelocity_ ?? [s.vx, s.vz]);         // LATER 690: the walk-off's carry, uncut
      // R4P-R2 (L106): on the turret set r0004's predicate answers 0 (`turretSetOn`, D4:L481315) -- no `Jump fall`
      // pushed, so no flag (`FUN_0057e050` sets it, D:L440726-440728); the body still leaves the floor. LATER 1816: nor
      // over a dive carried off the edge (`PostCheckDIDown` pushes none while `dive_to_prone` is current; see `airPushRefused`).
      if (this.turretSetOn?.() !== true && !this.diveCurrent()) {
        this.start('fall', null);
        if (FALL_FLAG_READING === 'walk-off' && !this.gliding_) this.fleArm_ = this.fallPoseStep();   // FLE-1: the flag at air frame 1's end
      }
    } else {
      this.noteRise(this.soilY(floor) - s.y);                    // the pending rise the walk takes itself, told to the client
      s.y = this.soilY(floor); this.setFloorNormal(floor.normal);   // FLE-2: floor + the soil's offset
    }
    return true;
  }

  /**
   * Pushes (x, z) out of every wall the body's probes meet (PF-16: `wallProbeHeights`, the low probe and the head line,
   * each a level line over the feet; prone, the low line ahead rises with the root's tilt -- `PRONE_PROBE_TILT_READING`,
   * `rayToWallTilted`) until it is the class radius from each, and takes the
   * velocity's part into a wall away (research 24 section 2 step 3; `FUN_005483d0` D:L413533-413597 removes it too, and
   * does not place the body past the face). Standing and crouched the radius is `WALL_PROBE_READING`'s 3.5 every way;
   * prone the fan (`PRONE_FAN_READING`): 0.39 r = 3.12 off the axis every way, and 8.0 ahead along the travel -- a wall
   * the line ahead meets nearer than 8.0 pushes the body back along the wall's normal till the line's hit is 8.0 out,
   * so it slides along a wall it meets aslant. A mover already inside a wall's footprint is pushed out to the side it
   * came from. At a face's END (the band's nearest point is one of its ends) nothing pushes along the direction from
   * that corner: the move and the velocity lose their parts into the face along the face's own normal, as the
   * original's hit (`WALL_END_CONTACT_READING`, MV-PARITY b2).
   *
   * A zero-area face (a disc quad, a shared vertex) has no interior. Once the wish is past it, the nearest point lies
   * on the face and the direction from that point toward the wish is the far side, so the radial push carries the centre
   * through. The centre segment is tested against the face's finite edges first, including the edge's ends (research 281
   * §4.3, micro 336-361), and the body is stood off on the side it came from. Research 359.
   */
  private slide(x: number, z: number, fromX: number, fromZ: number): [number, number] {
    const s = this.state;
    const probe = STANCE[this.posture_].probe;
    const prone = this.posture_ === 'prone';
    const r = prone ? probe.r * PRONE_FAN_READING.across : probe.r;
    let tx = x - fromX, tz = z - fromZ;
    const travel = Math.hypot(tx, tz);
    const ahead = prone && travel > 1e-9 ? probe.r : 0;
    if (ahead > 0) { tx /= travel; tz /= travel; }
    // PRONE-TILT-2 (3): the low line ahead rises (q d).y a unit, d the travel in the body's frame, q the root's tilt as
    // the last tick left it (FUN_0054ecd0 D:L416972-417027; PRONE_PROBE_TILT_READING). 0 level: the old path, unchanged.
    const q = this.rootTilt_.q;
    const lift = ahead > 0 && q && PRONE_PROBE_TILT_READING === 'root' && PRONE_TILT_EASE_BASIS_READING === 'root-up'
      ? rotateByQuat(q, worldToBody(s.yaw, [tx, 0, tz]))[1] : 0;
    const reach = Math.max(r, ahead);
    const heights = this.probeHeights().map((h) => s.y + h);
    const nearWalls = this.nearWalls(x, z);
    let index = wallBoundsIndexes.get(nearWalls.walls);
    if (!index) { index = new OrderedBoundsIndex(nearWalls.walls); wallBoundsIndexes.set(nearWalls.walls, index); }
    const moving: Wall[] = [];
    for (const object of nearWalls.moving) for (const poly of object.polys) {
      if (!isWallSurface(poly)) continue;
      const wall = wallOf(poly, true);
      if (wall) moving.push(wall);
    }
    const candidatesAfter = (after: number): { value: Wall; order: number }[] => {
      const loX = Math.min(x, fromX) - reach, hiX = Math.max(x, fromX) + reach;
      const loZ = Math.min(z, fromZ) - reach, hiZ = Math.max(z, fromZ) + reach;
      const candidates = index!.queryAfter(loX, loZ, hiX, hiZ, after);
      for (let i = 0; i < moving.length; i++) {
        const wall = moving[i]!, order = nearWalls.walls.length + i;
        if (order > after && hiX >= wall.minX && loX <= wall.maxX && hiZ >= wall.minZ && loZ <= wall.maxZ)
          candidates.push({ value: wall, order });
      }
      return candidates;
    };
    const faces: number[] = [];                                    // the face hits' normals (x, z), every pass's
    for (let pass = 0; pass < WALL_PASSES; pass++) {
      let pushed = false;
      const ends: number[] = [];                                  // the face ends met this pass: their normals (x, z)
      let candidates = candidatesAfter(-1);
      for (let at = 0; at < candidates.length;) {
        const { value: w, order } = candidates[at++]!;
        const beforeX = x, beforeZ = z;
        if (this.slideFloorPoly_ && w.poly === this.slideFloorPoly_) continue;
        for (let line = 0; line < heights.length; line++) {
          const y = heights[line]!;
          // PRONE-TILT-2 (3): the tilted low line ahead meets a wall whatever the level cut at y holds.
          const tilted = ahead > 0 && line === 0 && lift !== 0;
          const meets = probeMeets(w, y);
          if (!meets && !tilted) continue;
          // The segment's box, not the wish alone: a wish just past a zero-thickness face is still this face's.
          const loX = Math.min(x, fromX) - reach, hiX = Math.max(x, fromX) + reach;
          const loZ = Math.min(z, fromZ) - reach, hiZ = Math.max(z, fromZ) + reach;
          if (hiX < w.minX || loX > w.maxX || hiZ < w.minZ || loZ > w.maxZ) continue;
          if (!meets) {
            const moved = this.tiltedAhead(w, x, y, z, tx, tz, lift, ahead);
            if (moved) { faces.push(...faceOfPush(x, z, moved)); x = moved[0]; z = moved[1]; pushed = true; }
            continue;
          }
          const band = wallFootprint(w, y);
          if (band.length < 4) {
            const moved = tilted ? this.tiltedAhead(w, x, y, z, tx, tz, lift, ahead) : null;
            if (moved) { faces.push(...faceOfPush(x, z, moved)); x = moved[0]; z = moved[1]; pushed = true; }
            continue;
          }
          let stood = false;
          const hit = segmentEdgeHit(band, fromX, fromZ, x, z, -FACE_EPS);
          if (hit) {
            let side = (fromX - hit.x) * w.nx + (fromZ - hit.z) * w.nz;
            const endSide = (x - hit.x) * w.nx + (z - hit.z) * w.nz;
            // A start on the face that a previous pass already stood off must not be flipped to the other side.
            const resolved = Math.abs(side) <= FACE_EPS && Math.abs(endSide) >= r - 1e-4;
            if (!resolved) {
              if (Math.abs(side) <= FACE_EPS) side = Math.abs(endSide) > FACE_EPS ? -endSide : 1;
              const ux = side >= 0 ? w.nx : -w.nx, uz = side >= 0 ? w.nz : -w.nz;
              const held = endSide * (side >= 0 ? 1 : -1);
              if (held < r - 1e-4) {
                this.wallHits_.push({ poly: w.poly, line: line as 0 | 1, x: hit.x, y, z: hit.z });
                x = hit.x + ux * r; z = hit.z + uz * r;
                const into = s.vx * ux + s.vz * uz;
                if (into < 0) { s.vx -= into * ux; s.vz -= into * uz; }
                faces.push(ux, uz);
                pushed = true;
                stood = true;
              }
            }
          }
          const near = nearest(band, x, z);
          if (!stood && (near.d < r || near.inside)) {
            this.wallHits_.push({ poly: w.poly, line: line as 0 | 1, x: near.x, y, z: near.z });   // PB-3b: the move's hit
            let ux: number, uz: number, push: number, atEnd = false;
            if (near.d > 1e-9 && !near.inside) {
              ux = (x - near.x) / near.d; uz = (z - near.z) / near.d; push = r - near.d;
              // MV-PARITY (b2), `WALL_END_CONTACT_READING`: the nearest point is the face's end. The original's hit
              // has the polygon's own normal, never a direction from a corner: the move loses its part into the face
              // along that normal and the velocity likewise (`FUN_005483d0` D:L413557-413567, the port's into-only
              // reading), after the faces' hits (the end of the pass); the body is not pushed out.
              const facing = (fromX - near.x) * w.nx + (fromZ - near.z) * w.nz;
              const fx = facing >= 0 ? w.nx : -w.nx, fz = facing >= 0 ? w.nz : -w.nz;
              if (WALL_END_CONTACT_READING === 'face-normal' && ux * fx + uz * fz < 1 - WALL_END_ALIGN) {
                // The hull's hit is one-sided -- a segment from in front of the polygon's own normal to behind it
                // (research 281 s4.3, micro 288-333) -- and the fan's segments run from the feet forward along the
                // travel (`FUN_0054aa30` D:L415549-415577, mirrored D:L415789-415817): an end met from behind its
                // face, or behind the feet across the move, is met by none of them.
                const own = polygonNormal(w.poly.points);
                const front = own !== null && (own[0] * fx + own[2] * fz) > 0;
                if (front && (near.x - fromX) * (x - fromX) + (near.z - fromZ) * (z - fromZ) > 0) ends.push(fx, fz);
                atEnd = true;
              }
            } else {
              const side = (fromX - near.x) * w.nx + (fromZ - near.z) * w.nz;
              ux = side >= 0 ? w.nx : -w.nx; uz = side >= 0 ? w.nz : -w.nz;
              let far = 0;
              for (let i = 0; i < band.length; i += 2) far = Math.max(far, (band[i]! - x) * ux + (band[i + 1]! - z) * uz);
              push = far + r;
            }
            if (!atEnd) {
              x += ux * push; z += uz * push;
              const into = s.vx * ux + s.vz * uz;
              if (into < 0) { s.vx -= into * ux; s.vz -= into * uz; }
              faces.push(ux, uz);
              pushed = true;
            }
          }
          if (tilted) {
            const moved = this.tiltedAhead(w, x, y, z, tx, tz, lift, ahead);
            if (moved) { faces.push(...faceOfPush(x, z, moved)); x = moved[0]; z = moved[1]; pushed = true; }
          } else if (ahead > 0) {
            const t = rayToFootprint(band, x, z, tx, tz, ahead);
            if (t !== null) {
              const side = (x - band[0]!) * w.nx + (z - band[1]!) * w.nz;
              const ux = side >= 0 ? w.nx : -w.nx, uz = side >= 0 ? w.nz : -w.nz;
              const facing = -(tx * ux + tz * uz);                 // the travel's part into the wall
              if (facing > 1e-6) {
                this.wallHits_.push({ poly: w.poly, line: line as 0 | 1, x: x + tx * t, y, z: z + tz * t });   // PB-3b
                const push = (ahead - t) * facing;
                x += ux * push; z += uz * push;
                const into = s.vx * ux + s.vz * uz;
                if (into < 0) { s.vx -= into * ux; s.vz -= into * uz; }
                faces.push(ux, uz);
                pushed = true;
              }
            }
          }
        }
        // A push changes the segment box. Query the remaining walls again, after this wall's ORIGINAL ordinal:
        // earlier walls wait for the next pass, exactly as in the full sequential scan. Never freeze candidates.
        if (x !== beforeX || z !== beforeZ) { candidates = candidatesAfter(order); at = 0; }
      }
      // The face ends' hits after the faces': the original takes its hits one after another in its segments' order
      // (`FUN_005483d0` D:L413533-413597 over the list D:L413406-413425), the centre's -- the face ahead -- before the
      // fan's side lines (`FUN_0054aa30` D:L415341 on, research 217 s2.1), which are what meet a face's end beside the
      // body; a filtered hit's slot takes the list's last, so the order holds only until one is (D:L413428-413457).
      // Each hit takes the move's part along its normal away (D:L413557-413567), so a face's end acts on what the
      // faces' hits left of the move: the move from where it began less its parts along the face normals hit so far, in
      // their order (the port's stand-off push is the part a face took, not a move into the end). The end takes that
      // remainder's part into it, and the velocity's (the same lines clip `+0xf44`, the port's move and `vx`/`vz`,
      // along each normal; the port takes the part into the face only, `WALL_END_CONTACT_READING`).
      if (ends.length > 0) {
        let mx = x - fromX, mz = z - fromZ;
        for (let i = 0; i < faces.length; i += 2) {
          const d = mx * faces[i]! + mz * faces[i + 1]!;
          mx -= d * faces[i]!; mz -= d * faces[i + 1]!;
        }
        for (let i = 0; i < ends.length; i += 2) {
          const fx = ends[i]!, fz = ends[i + 1]!;
          const moved = mx * fx + mz * fz;
          if (moved < 0) { mx -= moved * fx; mz -= moved * fz; x -= moved * fx; z -= moved * fz; pushed = true; }
          const into = s.vx * fx + s.vz * fz;
          if (into < 0) { s.vx -= into * fx; s.vz -= into * fz; }
        }
      }
      if (!pushed) break;
    }
    return [x, z];
  }

  /**
   * PRONE-TILT-2 (3): the tilted low line ahead (`rayToWallTilted`) against one wall, as the level line's push: a wall it
   * meets nearer than `ahead` pushes the body back along the wall's normal till the hit is `ahead` out, the velocity's
   * part into the wall taken away. The new (x, z), or null when it meets nothing (or runs along the wall).
   */
  private tiltedAhead(w: Wall, x: number, y: number, z: number, tx: number, tz: number, lift: number, ahead: number): [number, number] | null {
    const hit = rayToWallTilted(w, x, y, z, tx, tz, lift, ahead);
    if (!hit) return null;
    const side = (x - hit.x) * w.nx + (z - hit.z) * w.nz;
    const ux = side >= 0 ? w.nx : -w.nx, uz = side >= 0 ? w.nz : -w.nz;
    const facing = -(tx * ux + tz * uz);                           // the travel's part into the wall
    if (!(facing > 1e-6)) return null;
    this.wallHits_.push({ poly: w.poly, line: 0, x: hit.x, y: hit.y, z: hit.z });   // PB-3b
    const push = (ahead - hit.t) * facing;
    const s = this.state, into = s.vx * ux + s.vz * uz;
    if (into < 0) { s.vx -= into * ux; s.vz -= into * uz; }
    return [x + ux * push, z + uz * push];
  }

  /**
   * The crossing guard (PF-05's second fix round): whether the body's path from (x0, z0) to (x1, z1) crosses a wall the
   * slide reads -- its line at one of the stance's probe heights (`wallProbeHeights`, `bandFootprint`), seen from
   * above. A slide pushes the body out of each wall in turn; with less room than the radius (a gap under 3.5, a door
   * leaf swung against a wall) the last push can carry it through the other wall, so such a push is not taken.
   */
  private crosses(x0: number, z0: number, x1: number, z1: number, feet = this.state.y, frontOnly = false): boolean {
    if (x0 === x1 && z0 === z1) return false;
    const heights = this.probeHeights().map((h) => feet + h);
    const bounds = [Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)] as const;
    const fromWalls = this.crossingWallsNear(x0, z0, bounds);
    // One synchronous query sees one door pose. In the same cell both calls have the identical candidates, even
    // when moving owners would make wallsNear allocate a second array. Do not construct that duplicate set.
    const sameCell = cellAt(this.grid, x0, z0).index === cellAt(this.grid, x1, z1).index;
    const walls = sameCell ? fromWalls : new Set([...fromWalls, ...this.crossingWallsNear(x1, z1, bounds)]);
    for (const w of walls) {
      if (this.slideFloorPoly_ && w.poly === this.slideFloorPoly_) continue;
      if (Math.max(x0, x1) < w.minX || Math.min(x0, x1) > w.maxX || Math.max(z0, z1) < w.minZ || Math.min(z0, z1) > w.maxZ) continue;
      for (const y of heights) {
        if (!probeMeets(w, y)) continue;
        if (frontOnly && !frontOf(w, x0, y, z0)) continue;         // HOTFIX BRIDGE-WEDGE: a face crossed from behind
        const band = wallFootprint(w, y);
        const hit = segmentEdgeHit(band, x0, z0, x1, z1, -FACE_EPS);
        if (!hit) continue;
        // A start already on the face is the slide's to pull back; this guard only refuses a finish that leaves the
        // side the centre started on (onto the face, or past it), including a path through a vertex.
        const s0 = (x0 - hit.x) * w.nx + (z0 - hit.z) * w.nz;
        const s1 = (x1 - hit.x) * w.nx + (z1 - hit.z) * w.nz;
        if (s0 > FACE_EPS && s1 <= FACE_EPS) return true;
        if (s0 < -FACE_EPS && s1 >= -FACE_EPS) return true;
      }
    }
    return false;
  }

  /** Same endpoint ring, wall order and inclusive bounds as crosses' full scan, with static nearby sets indexed once. */
  private crossingWallsNear(x: number, z: number, bounds: readonly [number, number, number, number]): Wall[] {
    const near = this.nearWalls(x, z);
    let index = wallBoundsIndexes.get(near.walls);
    if (!index) { index = new OrderedBoundsIndex(near.walls); wallBoundsIndexes.set(near.walls, index); }
    const walls = index.query(...bounds);
    for (const object of near.moving) for (const poly of object.polys) {
      if (!isWallSurface(poly)) continue;
      const wall = wallOf(poly, true);
      if (wall && bounds[2] >= wall.minX && bounds[0] <= wall.maxX && bounds[3] >= wall.minZ && bounds[1] <= wall.maxZ) walls.push(wall);
    }
    return walls;
  }

  /**
   * The wall polygons of the mover's cell and its eight neighbours (`ringCells`' square ring 1), each once. DOORS: a
   * moving owner's (`CollisionOwner.sweep`, a door leaf) are read fresh every call, after the cached static ones.
   * MAP-02: only an owner the probe's model gate passes (`modelGate`, research 23 s1.1), and both caches emptied when
   * the grid's revision has moved since they were read (`./worldState`).
   */
  private nearWalls(x: number, z: number): NearWalls {
    if (this.grid.revision !== this.seenRevision) { this.invalidateWallCache(); this.seenRevision = this.grid.revision; }
    const cell = cellAt(this.grid, x, z).index;
    if (this.near?.cell !== cell) {
      const cached = this.nearByCell.get(cell);
      if (cached) {
        this.nearByCell.delete(cell); this.nearByCell.set(cell, cached);
        return this.near = cached;
      }
      const seen = new Set<WorldPoly>();
      const walls: Wall[] = [];
      const moving = new Set<CollisionObject>();
      for (const { cell: c } of ringCells(this.grid, x, z, 1, 'square')) {
        for (const w of this.wallsOf(c.index)) {
          if (seen.has(w.poly)) continue;
          seen.add(w.poly);
          walls.push(w);
        }
        for (const atom of this.grid.cells[c.index]!.atoms) if (atom.object.kind === 'collision' && atom.object.owner.sweep && modelGate(atom.object.owner)) moving.add(atom.object);
      }
      this.near = { cell, walls, moving: [...moving] };
      this.nearByCell.set(cell, this.near);
      if (this.nearByCell.size > WALL_NEAR_CACHE_SIZE) this.nearByCell.delete(this.nearByCell.keys().next().value!);
    }
    return this.near;
  }

  private wallsOf(index: number): Wall[] {
    const known = this.wallsByCell.get(index);
    if (known) return known;
    const walls: Wall[] = [];
    for (const atom of this.grid.cells[index]!.atoms) {
      if (atom.object.kind !== 'collision' || atom.object.owner.sweep) continue;     // DOORS: a moving owner, read fresh
      if (!modelGate(atom.object.owner)) continue;                                    // MAP-02: an inactive node's walls are not there
      for (const poly of atom.object.polys) {
        if (!isWallSurface(poly)) continue;
        const w = wallOf(poly);
        if (w) walls.push(w);
      }
    }
    this.wallsByCell.set(index, walls);
    return walls;
  }
}

/**
 * Each root array's key count, set where `actionRoots` builds it from the clip's `frameCount`: the x/z pairs fill the
 * first 2n slots whatever follows them (AS-34, agent/as-34 809c0830c1, appends the n root y keys), so a reader never
 * takes n from the length. An untagged array (a hand-built pairs-only stub) reads `length / 2`.
 */
const ROOT_FRAMES = new WeakMap<Float32Array, number>();
/** Tags a root array with its clip's key count (`ROOT_FRAMES`); returns it. */
export function tagRootFrames(keys: Float32Array, frames: number): Float32Array {
  ROOT_FRAMES.set(keys, frames);
  return keys;
}
/** A root array's key count: its tag, else `length / 2` (pairs only). */
export function rootFrames(keys: Float32Array): number {
  return ROOT_FRAMES.get(keys) ?? (keys.length >> 1);
}

/**
 * The root key pair a play's velocity is read off at key slot `slot` of `n` (`FUN_0028c250` through `FUN_00289bb0`):
 * the slot and the next, the last slot paired with the one before it (r0001 `FUN_00289bb0` D:L132714-132719, called by
 * `FUN_0028c250` D:L134167-134168; r0004 0x28af40 / 0x28d5e0, D4:L140476-140480: index n -> n - 1). Read through
 * `rootKeyStep` by `Walker.clipVelocity`, `Walker.jumpRise` and `proneStrafeHeading`.
 */
export function rootKeyPair(slot: number, n: number): [number, number] {
  let a = Math.min(n - 1, slot), b = a + 1;
  if (b >= n) { b = n - 1; a = Math.max(0, n - 2); }
  return [a, b];
}

/**
 * The one reader of a root key array's layout (the main controller's ruling 2026-11-24T13:4xZ, the AS-34 / B-26
 * reconciliation): n keys as `actionRoots` builds them, the 2n x/z pairs (`keys[2i]`, `keys[2i + 1]`) then the n root
 * y keys (`keys[2n + i]`, AS-34), n the clip's frame count (the caller's). The root's change at key slot `slot` over
 * `rootKeyPair`'s pair, `[x, z, y]`; y is read only when `y` is asked and is 0 otherwise. One length guard: x and z
 * need 2n entries, y 3n; short (or no) keys answer null. Read by `Walker.clipVelocity`, `Walker.jumpRise` and
 * `proneStrafeHeading`.
 */
export function rootKeyStep(keys: Float32Array | null | undefined, n: number, slot: number, y = false): [number, number, number] | null {
  if (!keys || keys.length < (y ? 3 : 2) * n) return null;
  const [a, b] = rootKeyPair(slot, n);
  return [keys[2 * b]! - keys[2 * a]!, keys[2 * b + 1]! - keys[2 * a + 1]!, y ? keys[2 * n + b]! - keys[2 * n + a]! : 0];
}

/** B-26: the two prone strafe clips whose root keys the mover reads for the strafe's heading (`proneStrafeHeading`). */
export const PRONE_STRAFE_CLIPS: readonly string[] = [SEAL_ANIMS.proneRight, SEAL_ANIMS.proneLeft];

/**
 * B-26 PRONE STRAFE DRIFT (the slope-and-stances read, item 2; reading, pending review): a prone strafe's velocity is
 * the play's own root velocity in the body frame (r0004 `FUN_0028d5e0` into `+0x2c`, D4:L479445; r0001 `FUN_0028c250`, D:L438910; the
 * root-delta rebuild D4:L479649-479669 is not the strafe's), turned to the world by the body quaternion `+0x70`
 * alone (r0004 `FUN_00324370`, D4:L455110; r0001 `FUN_00306fd0`, D:L416515) -- no floor normal. UNREAD (named,
 * not applied): the crawl clip's own sideways root drift, and the pistol prone strafes' (`seal_p_` sets) roots. The
 * heading is the loaded clip's root travel summed over one loop as the original indexes it (x right, z behind, as
 * `actionRoots` keeps them; n from `rootFrames`): each of the n key slots' pair (`rootKeyPair`), the last slot paired
 * with the one before it (D4:L140476-140480), so the last pair counts twice -- not last key less first. As a unit
 * (forward, right); the speed stays the class's `motion.rdr` band. Null when the clip's root is not loaded or does not
 * travel: the strafe then keeps the pure lateral axis. The port moves along the loop's summed heading; the original's
 * per-slot velocity wobbles about it within a loop, which the port does not follow. NOT TRACED: that a loop spans n equal
 * slots rests on the phase setter (r0001 `FUN_0028d670` D:L134887-134901; r0004 0x28ea00) and the clip's loop bit
 * (D:L134484, D:L134897); whether the prone strafes carry that bit is untraced -- without it the play spans n - 1 slots
 * and the heading is last less first (0.02-0.03 deg on the real clips). The world step is dt x (the
 * rotated velocity + the push accumulator `+0x1a4`) (D4:L455111-455113, cleared after; zero on an ordinary strafe,
 * inferred); the 0.5 in the orientation's advance (D4:L455074-455085) is the quaternion half-angle. The root-delta
 * rebuild's set includes `DAT_0040a088`, "Buddycarry step" (D4:L537509), not a transition; neither prone strafe is in it.
 * NOT TRACED (the second read's omissions, named): tick 0's three-way branch on `+0x2a`, with a second velocity call at
 * D4:L479411 (the strafe likely takes L479445); the possible velocity overrides at D4:L455096-455108; and the
 * root-delta speed against the original's -- the port keeps the 5.5 band.
 */
export function proneStrafeHeading(roots: ReadonlyMap<string, Float32Array> | null, clip: string): { forward: number; right: number } | null {
  const keys = roots?.get(clip);
  const n = keys ? rootFrames(keys) : 0;
  if (!keys || n < 2) return null;
  let right = 0, forward = 0;
  for (let slot = 0; slot < n; slot++) {
    const step = rootKeyStep(keys, n, slot);
    if (!step) return null;
    right += step[0];
    forward -= step[1];
  }
  const len = Math.hypot(forward, right);
  return len > 1e-6 ? { forward: forward / len, right: right / len } : null;
}

/**
 * The root keys of the clips the mover plays as actions (`./walk` `ACTION_CLIPS`: the hits, the death landing, the
 * get-up, the transitions) and holds (`HOLD_CLIPS`: the claymore's placing, the reloads), x and z a key in the model's
 * frame: what the mover's per-key root motion reads (`Walker.actionVelocity`, `FUN_0028c250`). AS-34: the `n` root y
 * keys follow the `2n` x/z pairs (a reader of the pairs alone is unchanged), for the standing jump's rise
 * (`Walker.carriedAir`'s `rise`).
 */
export function actionRoots(clips: readonly MotionClip[]): Map<string, Float32Array> {
  const wanted = new Set<string>([
    ...Object.keys(ACTION_CLIPS).map((k) => SEAL_ANIMS[k as keyof typeof ACTION_CLIPS]), ...HOLD_CODES, ...Object.keys(PUSHED_CLIPS),
    ...PRONE_STRAFE_CLIPS,                                       // B-26: the prone strafe's heading (`proneStrafeHeading`)
  ]);
  const out = new Map<string, Float32Array>();
  for (const c of clips) {
    if (!wanted.has(c.name)) continue;
    const root = c.parts.find((p) => p.name === 'skel_root');
    if (!root || root.translations.length < 3 * c.frameCount) continue;
    const n = c.frameCount, keys = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { keys[2 * i] = root.translations[3 * i]!; keys[2 * i + 1] = root.translations[3 * i + 2]!; keys[2 * n + i] = root.translations[3 * i + 1]!; }
    out.set(c.name, tagRootFrames(keys, n));                  // B-26: the key count rides with the array (`rootFrames`)
  }
  return out;
}

/**
 * The mover as the body and its clips read it (`PlaySnapshot`): what `WalkMode.snapshot` hands the page's animator and
 * what the multiplayer server sends of every other player (web sprint 3, `./net/body`) -- one function for both.
 */
export function moverSnapshot(w: Walker, moves: TraversalHooks | null, jumps: number, turnRate: number): PlaySnapshot {
  const s = w.state;
  return {
    feet: w.tickFeet(), rootTilt: w.rootTilt.q, yaw: wrapYaw(s.yaw), pitch: s.pitch, vx: s.vx, vz: s.vz, vy: s.vy,
    airborne: w.airborne, crouched: w.posture === 'crouch', stance: w.posture,
    ...(w.stance !== w.posture ? { stanceState: w.stance } : {}),   // OBF-23: the crouch-run's state 1
    ...(w.stanceInUse !== w.posture ? { stanceInUse: w.stanceInUse } : {}),   // SWAPFIRE-CROUCH: the kit's row
    landing: w.landing?.kind ?? null, jumps,
    ground: { ...w.ground }, stickSnaps: w.stickSnaps, action: w.action && { ...w.action }, turnRate,
    traversal: moves?.pose() ?? null, peek: moves?.peeking() ?? 0, ...(moves?.leanClipOn?.() ? { leanClip: true as const } : {}),
    overlay: w.overlay && { ...w.overlay },
    ...(w.holding ? { hold: w.holding.clip, holdSerial: w.holdStarts } : {}),
    ...(!w.airborne && !w.cutAsked ? { landedBare: true as const } : {}),
    cutStick: { ...w.cutStick },
  };
}
