import { describe, expect, it } from 'vitest';
import {
  AIM_GOAL_POINT_FRAME_READING, AIMPOINT_NODE_HEIGHT_PLACEHOLDER, AIM_GOAL_TIEBREAK_PLACEHOLDER, AIM_GOAL_PRONE_RESTORE_PLACEHOLDER,
  AimGoalLatch, aimDot, aimGoalOf,
} from '../src/aimSettle';
import { coneHold } from '../src/throwAim';

/**
 * LATER 1485 (1a), the aim instrument's goal half (simulation track; reading, pending review; no verdict). r0004's
 * WeaponsTick (`FUN_005e7450`) re-forms `m_aim_goal` (+0x144c) every update: UpdateAimDir (`FUN_005e6690`, r0001
 * `FUN_005deec0`) at D4:L536409, just before AimWeapon at D4:L536410. UpdateAimDir: nothing written while the
 * target-valid bit (+0x105c & 4) is clear (D4:L535889); the origin the body's x / z (+0x1c / +0x24) at the aimpoint
 * node's height (+0x14a4 over the actor, D4:L535896-535899, D4:L535925-535926); the asked direction the camera's aim
 * point +0x1464 minus it, turned by the inverse body rotation, normalised (D4:L535927-535945); no origin node found,
 * the constant (0, 0, -1) (D4:L535920); then CalcAimGoal (`FUN_005e6dd0`, D4:L535999) -- the port's `coneHold`.
 */

const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!), `axis ${i}: ${a[i]} vs ${b[i]}`).toBeLessThan(eps);
};
/** The body's frame to the world, a direction (`play.ts` `actorToWorld` with the feet at 0). */
const toWorld = (yaw: number, v: readonly number[]): [number, number, number] => {
  const r = (yaw * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [v[0]! * c + v[2]! * s, v[1]!, -v[0]! * s + v[2]! * c];
};
const unit = (v: readonly number[]): [number, number, number] => {
  const n = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / n, v[1]! / n, v[2]! / n];
};

describe('LATER 1485 (1a): m_aim_goal, UpdateAimDir + CalcAimGoal (FUN_005e6690 / FUN_005e6dd0)', () => {
  const feet = [10, 2, -30] as const, height = 15.2;

  it('RED: the unknowns are named', () => {
    expect(AIM_GOAL_POINT_FRAME_READING).toBe('this');
    expect(typeof AIMPOINT_NODE_HEIGHT_PLACEHOLDER).toBe('string');
    expect(typeof AIM_GOAL_TIEBREAK_PLACEHOLDER).toBe('string');
    expect(typeof AIM_GOAL_PRONE_RESTORE_PLACEHOLDER).toBe('string');
  });

  it('RED: a point straight ahead of a body at yaw 0, at the aimpoint height, gives (0, 0, -1) -- zero pitch', () => {
    const goal = aimGoalOf([feet[0], feet[1] + height, feet[2] - 200], { feet, yaw: 0, height }, 'stand');
    close(goal!, [0, 0, -1]);
  });

  it('RED: the origin\'s height is the given aimpoint height, not the feet', () => {
    const goal = aimGoalOf([feet[0], feet[1] + height + 100, feet[2] - 100], { feet, yaw: 0, height }, 'stand');
    close(goal!, unit([0, 100, -100]));                                   // 45 up from the aimpoint, inside the 60 cone
  });

  it('RED: the body turned, the same world direction -- so the body-frame goal turns with the inverse yaw', () => {
    const point = [feet[0], feet[1] + height, feet[2] - 200] as const;    // world -z from the origin
    for (const yaw of [30, -40, 60]) {
      const goal = aimGoalOf(point, { feet, yaw, height }, 'stand')!;
      close(toWorld(yaw, goal), [0, 0, -1]);
      expect(Math.abs(goal[0])).toBeGreaterThan(0.4);                    // not (0, 0, -1) in the body's frame
    }
  });

  it('RED: a point outside the stance\'s cone is held by coneHold (CalcAimGoal is called, never copied)', () => {
    const asked = unit([100, 0, 10]);                                     // right and a little behind: past yaw 85
    const goal = aimGoalOf([feet[0] + 100, feet[1] + height, feet[2] + 10], { feet, yaw: 0, height }, 'stand')!;
    close(goal, coneHold(asked, 'stand'));
    expect(goal[0]).not.toBeCloseTo(asked[0], 3);
    const prone = aimGoalOf([feet[0] + 100, feet[1] + height, feet[2] + 10], { feet, yaw: 0, height }, 'prone')!;
    close(prone, coneHold(asked, 'prone'));
  });

  it('RED: no origin node (height null) takes the constant (0, 0, -1) through the clamp (D4:L535920)', () => {
    close(aimGoalOf([feet[0] + 50, feet[1] + 80, feet[2] - 10], { feet, yaw: 25, height: null }, 'stand')!, [0, 0, -1]);
  });

  it('RED: no aim point (target bit clear, D4:L535889) forms no goal: null, and the latch keeps the last', () => {
    expect(aimGoalOf(null, { feet, yaw: 0, height }, 'stand')).toBeNull();
    const latch = new AimGoalLatch();
    expect(latch.value).toBeNull();
    latch.update(null, { feet, yaw: 0, height }, 'stand');
    expect(latch.value).toBeNull();
    const point = [feet[0] + 100, feet[1] + height, feet[2] - 100] as const;
    latch.update(point, { feet, yaw: 0, height }, 'stand');
    const kept = latch.value!;
    close(kept, unit([100, 0, -100]));
    latch.update(null, { feet, yaw: 50, height }, 'stand');
    close(latch.value!, kept);
  });

  it('RED: the latch holds one goal per update; a raised rifle aimed at the point dots ~1 (FUN_005e6660)', () => {
    const latch = new AimGoalLatch();
    const points = [[feet[0], feet[1] + height, feet[2] - 100], [feet[0] + 30, feet[1] + height + 10, feet[2] - 90], [feet[0] - 20, feet[1] + height - 5, feet[2] - 60]];
    for (const p of points) {
      latch.update(p, { feet, yaw: 0, height }, 'stand');
      const g = latch.value!;
      close(g, unit([p[0]! - feet[0], p[1]! - feet[1] - height, p[2]! - feet[2]]));
      const aimDir = unit([p[0]! - feet[0], p[1]! - feet[1] - height, p[2]! - feet[2]]);   // the rifle along its line
      expect(aimDot(aimDir, g)).toBeGreaterThan(0.999999);
    }
    latch.reset();
    expect(latch.value).toBeNull();
  });
});
