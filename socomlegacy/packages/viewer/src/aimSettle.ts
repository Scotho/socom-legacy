/**
 * LATER 1485 (1a): the aim instrument (simulation track; reading, pending review). NO VERDICT: nothing here refuses or
 * drops a round -- the gate is (1b), later (the main controller's split, 2026-11-29). It forms the two vectors r0004's
 * HandleFireWeapon dots (r0004 `FUN_005c5550` D4:L517236; r0004 `FUN_005e6660` D4:L535837-535843) so the page can record them
 * beside RIFLE-RANGE-F-r0004's `m_aim_dir` / `m_aim_goal` and be scored against them before anything drops a round.
 *
 * `m_aim_dir` (+0x1440): AimWeapon (r0004 `FUN_005ae4b0`, r0001 `FUN_005a8790` D:L462951-462970; atlas-parity's drift
 * check: unchanged), called from WeaponsTick (r0001 `FUN_005dfc80` D:L494226-494228; r0004 `FUN_005e7450` D4:L536410, re-read at
 * the hub's r0004 export, after UpdateAimDir at D4:L536409) in the body's PreTick, before the kit's fire in the same update, copies the
 * held weapon node's posed +X for the hand byte's (+0xf79) fire classes 1, 2 and 4 -- the primaries (the M203 / MGL /
 * M79 included), the pistols, the LAW / RPG-7 (atlas-s2d's read, RESULTS.md ac01af47...) -- and writes the constant
 * (0, 0, -1) for any other (0 / 3: grenades, charges, gear, turrets, empty). The byte's change lands one update late
 * (written outside AimWeapon): named, the caller's to model.
 *
 * `m_aim_goal` (+0x144c): UpdateAimDir (r0004 `FUN_005e6690`, r0001 `FUN_005deec0`) re-forms it every update from the
 * camera's aim point, then CalcAimGoal (r0004 `FUN_005e6dd0`, r0001 `FUN_005df600`) clamps it -- the throw cone's
 * 0x5e6dd0, `./throwAim` `coneHold`, CALLED (the controller's ruling: one clamp, not a copy). `aimGoalOf` /
 * `AimGoalLatch` below; `Play.aimGoal()` keeps it per frame.
 */

import type { V3 } from '@s2u/scene';
import { coneHold, type ThrowPosture } from './throwAim';

/**
 * LATER 1485 (1a), the 1485 review's F2 (reading, pending review): the frame `m_aim_dir` is held in -- 'body', the
 * body's model frame (x right, y up, the reach -z), turned into the world by the body's yaw where it is read. Evidence:
 * RIFLE-RANGE-F-RAISE-POSE-r0004 v2's second read composes the weapon part's +0x1c chain CHILD-TO-ROOT and finds it
 * equal to the next row's +0x1440 (D:/s2u-records/RIFLE-RANGE-F-RAISE-POSE-r0004/v2/, sha256 3520b6fe...110d; within
 * 1e-6 on 70 of 90 rows); the repository's reading of PartInSpace (r0001 `FUN_002869d0`, model space; `./play`
 * `nodeWorld`); RIFLE-RANGE-F's still rows' near-zero yaw. The other reading, 'world' (the latched world direction),
 * differs only while the body turns between the update that posed it and the one that reads it. Settled by a capture
 * row taken in a fast turn (RIFLE-RANGE-F's F1 trials) scored in both frames.
 */
export const AIM_DIR_FRAME_READING: 'body' | 'world' = 'body';

/** AimWeapon's constant for any fire class but 1 / 2 / 4 (`FUN_005ae4b0`). */
export const AIM_DIR_FALLBACK: readonly [number, number, number] = Object.freeze([0, 0, -1]) as unknown as readonly [number, number, number];

/** The hand byte's fire classes whose `m_aim_dir` is the weapon node's posed +X. */
const POSED_CLASSES: ReadonlySet<number> = new Set([1, 2, 4]);

/**
 * `m_aim_dir` from the held weapon node's posed matrix (a column-major 4x4, three.js `Matrix4.elements`): its +X as a
 * direction -- the translation never moves it -- normalised; for any other fire class, `AIM_DIR_FALLBACK`.
 */
export function aimDirOf(matrix: ArrayLike<number>, fireClass: number): [number, number, number] {
  if (!POSED_CLASSES.has(fireClass)) return [AIM_DIR_FALLBACK[0], AIM_DIR_FALLBACK[1], AIM_DIR_FALLBACK[2]];
  const x = matrix[0]!, y = matrix[1]!, z = matrix[2]!;
  const n = Math.hypot(x, y, z);
  return n > 0 ? [x / n, y / n, z / n] : [AIM_DIR_FALLBACK[0], AIM_DIR_FALLBACK[1], AIM_DIR_FALLBACK[2]];
}

/**
 * The one-update lag of `m_aim_dir` (measured memory: RIFLE-RANGE-F-RAISE-POSE-r0004 v2's blind SECOND-READ -- the
 * weapon part's +0x1c chain composed child-to-root, q as (x, y, z, w), applied to +X equals `m_aim_dir` of the NEXT row
 * to <= 1.1e-6 on most rows of five trials): AimWeapon runs in WeaponsTick in the body's PreTick (r0001 D:L494226-494228), before the update poses
 * the body, so the direction an update holds is the pose the LAST update left. `preTick` takes the matrices' +X as they
 * stand at an update's start (before the animator steps); `value` is the update's `m_aim_dir`.
 */
export class AimDirLag {
  private held: [number, number, number] | null = null;

  /**
   * One update, in the original's order (the 1485 review's F1: the order is held here, where a test sees it): the
   * posed +X read FIRST (`posed`, as the matrices stand at the update's start), THEN the update poses the body (`step`).
   */
  update(posed: () => readonly number[] | null, step: () => void): void {
    this.preTick(posed());
    step();
  }

  /** At an update's start, before the body is posed: the posed +X as the last update left it (null: none). */
  preTick(posed: readonly number[] | null): void {
    this.held = posed ? [posed[0]!, posed[1]!, posed[2]!] : null;
  }

  /** This update's `m_aim_dir`: the pose one update old, or null. */
  get value(): [number, number, number] | null {
    return this.held ? [this.held[0], this.held[1], this.held[2]] : null;
  }
}

/** r0004 `FUN_005e6660`'s (r0001 `FUN_005dee90` D:L493652-493660) dot of `m_aim_dir` and `m_aim_goal` (D4:L535837-535843): the number HandleFireWeapon tests. */
export function aimDot(dir: readonly number[], goal: readonly number[]): number {
  return dir[0]! * goal[0]! + dir[1]! * goal[1]! + dir[2]! * goal[2]!;
}

/*
 * LATER 1485 (1a), the goal half (simulation track; reading, pending review; no verdict). r0004's WeaponsTick
 * (`FUN_005e7450`) calls UpdateAimDir (`FUN_005e6690`, r0001 `FUN_005deec0` D:L493663-493818) at D4:L536409, just before
 * AimWeapon at D4:L536410; SetAimPointW (r0004 `FUN_005e6cb0`, r0001 `FUN_005df4e0`) calls it too (D4:L536112), after it
 * writes the camera's point +0x1464 (CheckDIShoot r0004 `FUN_005b0370`: the screen-centre ray's nearest kept hit, else
 * its end) and the target-valid bit +0x105c & 4. UpdateAimDir, as read:
 * - the bit clear, it returns at once and +0x144c keeps its value (D4:L535889-535891) -- but SetAimPointW handed a
 *   NULL point (D4:L536085-536089) clears the bit AND writes the goal through CalcAimGoal on (0, 0, -1); only the direct
 *   clears (D4:L561896, D4:L562210) keep it (the review's F1; the port's null case, off the walk, has no player
 *   original, so the instrument keeps the last goal);
 * - the origin: the body's x and z (+0x1c / +0x24, D4:L535925-535926) at the height of the aimpoint node -- +0x14a0..a8,
 *   the node's place relative to the actor, plus the actor (D4:L535892-535899); with no such node a named-node lookup,
 *   then the firepoint +0x14b0's height (D4:L535900-535917); none found, CalcAimGoal is called on the constant
 *   (0, 0, -1) (D4:L535920, the word at 0x4220c0);
 * - the asked direction: +0x1464 minus the origin, turned by the inverse of the body's rotation (+0x50..+0x5c negated,
 *   `FUN_00324370`), normalised (`FUN_003264b0`) (D4:L535927-535945) -- the port turns by the YAW alone, as
 *   `throwAimVector` does: a prone or sloped body's tilt is not in the goal (the review's F2; named in research 84 s11
 *   beside `AIM_GOAL_PRONE_RESTORE_PLACEHOLDER`);
 * - CalcAimGoal writes the goal only for postures 0, 1, 2 and 6 (D4:L536192-536195: any other returns 0, the goal
 *   kept); the port clamps for every `Stance` (the review's F3, named in research 84 s20);
 * - prone (+0x174 2, or 3 with `FUN_00582e00` 2), a block may restore last frame's point first (D4:L535946-535997);
 * - then CalcAimGoal(body, +0x1440, dir, +0x144c) (D4:L535999), whose clamp CalcGoalDir (r0004 `FUN_005b3d60`, r0001
 *   `FUN_005ae040`) reads +0x1440 -- `m_aim_dir` as the LAST AimWeapon left it -- only as a tie-break: near the back
 *   axis (its dot with the word at 0x4220b0 over 0.8) the base's x sign picks the yaw's 2-pi unwrap (D4:L507010-507018).
 * HandleFireWeapon (r0004 `FUN_005c5550`) only READS +0x144c, through `aimDot` (D4:L517236).
 */

/**
 * READING (named; LATER 1485 (1a)): which frame's camera point the goal sees -- 'this', the point the camera's tick
 * placed this frame (CAppCamera::Tick r0004 `FUN_0029ae80` -> CheckDIShoot -> SetAimPointW, D4:L149914), or 'last', the
 * one it placed the frame before (the camera's tick running after the body's update). The order of CAppCamera::Tick
 * and the body's PreTick within a frame is not read. Settled by the capture cell L1485-AIMGOAL-FRAME (queued): +0x1464
 * and +0x144c logged per frame through a fast turn, scored against both.
 */
export const AIM_GOAL_POINT_FRAME_READING: 'this' | 'last' = 'this';

/**
 * PLACEHOLDER (named; LATER 1485 (1a)): the origin's height where the port poses no aimpoint node. The original's is
 * +0x14a4, the aimpoint node's place over the actor (D4:L535896-535899), written by `0x5e7100` from the posed node only
 * while the held slot's record asks (`./throwAim` `THROW_AIM_ORIGIN_LATCH_READING`'s notes) and kept otherwise; with no
 * node, its fallbacks are a named-node lookup (`FUN_005e7340`, the names at 0x660450 / 0x660460 / 0x660470 unread; +0x14ac / +0x14bc are the cached node handles,
 * D4:L536067-536075, so the lookup is the same aimpoint name before it is cached) and the
 * firepoint's height (D4:L535900-535917). The port (`Play`) poses the held firearm's `aimpoint` (the weapon model's
 * point, as `muzzle()` poses the `firepoint`) as its matrices stand at the update's start; with none posed it keeps the
 * last posed height, and before any the stance's `THROW_AIM_ORIGIN_LATCH_READING` (the captured +0x14a4 at rest).
 * Settles it: the lookup's names read, and +0x14a4 logged per frame through a firearm put away and taken up again.
 */
export const AIMPOINT_NODE_HEIGHT_PLACEHOLDER = 'the last posed aimpoint height, else the stance constant' as const;

/**
 * PLACEHOLDER (named; LATER 1485 (1a)): CalcGoalDir's tie-break (r0004 `FUN_005b3d60` D4:L507010-507018) -- an asked
 * direction near the back axis (its dot with the word at 0x4220b0, unread, over 0.8) has its yaw unwrapped by 2 pi by
 * the sign of `m_aim_dir`'s x against the yaw's. `coneHold` signs the yaw by the asked x alone, so a point behind the
 * body may be held to the other side of the cone than the original's. Settles it: 0x4220b0 read, `coneHold` given the
 * base, a test at the back axis with both signs.
 */
export const AIM_GOAL_TIEBREAK_PLACEHOLDER = 'not modelled: the yaw signed by the asked x alone' as const;

/**
 * PLACEHOLDER (named; LATER 1485 (1a)): UpdateAimDir's prone block (D4:L535946-535997: posture 2, or 3 with
 * `FUN_00582e00` 2; on the controller's vtable +0x2c, the body's speed under 0.001 and the camera's facing against the
 * prone bounds 0x44f680 / 0x44f684, it restores last frame's points +0x147c..+0x149c into +0x1458..+0x146c first). Not
 * modelled: the goal is formed from the point handed every update, as `./throwAim` `throwAimVector` does. Settles it:
 * the block ported with its own test, held by a prone capture of +0x1464 / +0x144c at rest with the camera swung.
 */
export const AIM_GOAL_PRONE_RESTORE_PLACEHOLDER = 'not modelled: the point handed every update' as const;

/** The body `aimGoalOf` forms the goal for. */
export interface AimGoalBody {
  /** The actor's position (+0x1c..+0x24). */
  feet: readonly number[];
  /** The body's facing, degrees (the port's yaw: 0 faces -z), whose inverse turns the asked direction into its frame. */
  yaw: number;
  /**
   * The aimpoint node's height over the feet (+0x14a4; `AIMPOINT_NODE_HEIGHT_PLACEHOLDER`), or null for no origin node:
   * the constant (0, 0, -1) (D4:L535920).
   */
  height: number | null;
}

const RAD = Math.PI / 180;

/**
 * UpdateAimDir + CalcAimGoal (r0004 `FUN_005e6690` / `FUN_005e6dd0`): the goal toward the camera's aim point `point`
 * (+0x1464) in the body's frame (`AIM_DIR_FRAME_READING`: x right, y up, the reach -z), held by the stance's cone
 * (`coneHold`, called). A null `point` -- the target bit clear (D4:L535889) -- forms no goal: null, the caller keeps the
 * last. The rotation is the yaw alone (a prone body's tilt is not in the port's snapshot, as in `throwAimVector`).
 */
export function aimGoalOf(point: readonly number[] | null, body: AimGoalBody, stance: ThrowPosture): V3 | null {
  if (!point) return null;
  if (body.height === null) return coneHold([AIM_DIR_FALLBACK[0], AIM_DIR_FALLBACK[1], AIM_DIR_FALLBACK[2]], stance);
  const wx = point[0]! - body.feet[0]!, wy = point[1]! - body.feet[1]! - body.height, wz = point[2]! - body.feet[2]!;
  const r = body.yaw * RAD, c = Math.cos(r), s = Math.sin(r);
  const lx = wx * c - wz * s, lz = wx * s + wz * c;                    // the inverse of `play.ts` `actorToWorld`
  const l = Math.hypot(lx, wy, lz);
  const w: V3 = l > 0 ? [lx / l, wy / l, lz / l] : [AIM_DIR_FALLBACK[0], AIM_DIR_FALLBACK[1], AIM_DIR_FALLBACK[2]];
  return coneHold(w, stance);
}

/**
 * `m_aim_goal` as body state, re-formed every update (WeaponsTick D4:L536409, before AimWeapon's read at D4:L536410):
 * `update` forms the goal toward the update's camera point (under `AIM_GOAL_POINT_FRAME_READING` 'last', the point the
 * update before was handed) and keeps it; with no point the last goal stays (D4:L535889).
 */
export class AimGoalLatch {
  private held: V3 | null = null;
  private lastPoint: V3 | null = null;

  update(point: readonly number[] | null, body: AimGoalBody, stance: ThrowPosture): void {
    const now: V3 | null = point ? [point[0]!, point[1]!, point[2]!] : null;
    const seen = AIM_GOAL_POINT_FRAME_READING === 'this' ? now : this.lastPoint;
    this.lastPoint = now;
    const goal = aimGoalOf(seen, body, stance);
    if (goal) this.held = goal;
  }

  /** This update's `m_aim_goal` in the body's frame, or null before the first. */
  get value(): V3 | null {
    return this.held ? [this.held[0], this.held[1], this.held[2]] : null;
  }

  reset(): void {
    this.held = null;
    this.lastPoint = null;
  }
}
