// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { SEGMENT_BODY_READING, SEGMENT_FIREPOINT_READING, STANCE, Walker, type WalkInput } from '../src/mover';
import { modelPointsOf } from '../src/weaponPoints';

/**
 * The head-raise cure's fold (research 391 section 11.14, "The current firepoint node"; simulation track, guarded:
 * movement; reading, pending review): r0001 `FUN_0054aa30` tests the picked mount's firepoint NODE (`+0x14bc`) FIRST
 * (D:L415441): with none, the head line runs along the travel (D:L415441-415456), and only with one does it reach the
 * muzzle test -- the frame still or forward, then the top looped with the raise's weight over 0 and the word not 5, or
 * the word 2 (prone), or the top a stance transition (0x11, 0x13, 0x19) (D:L415457-415485). So the built arm a prone
 * body or a stance transition takes (`HEAD_LINE_MUZZLE_READING` 'prone-or-transition') is behind the node test too:
 * the RPG-7, whose model names no firepoint (`modelPointsOf(...).fire` null), casts its head line along the travel there.
 * Was: 'lowered' skipped the node and took the posture table's muzzle reach (`SEGMENT_FIREPOINT_READING`).
 *
 * The walker's own segments on a synthetic floor (no disc), as `weaponCacheFirepointNode.test.ts`; the page, the room,
 * the bots and the hostages all build their segments here.
 */
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200]),
};
const OWNERS: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
const RPG7 = 'RPG7';

type Seg = { a: [number, number, number]; b: [number, number, number]; line: 0 | 1 | 2 };
const segmentsOf = (w: Walker): Seg[] =>
  (w as unknown as { bodySegments(d: readonly [number, number, number]): Seg[] }).bodySegments([0, 0, 0]);
/** The head segment's level reach along the facing (yaw -90: +x), the body still. */
const headReach = (w: Walker): number => {
  const h = segmentsOf(w).find((s) => s.line === 1);
  if (!h) throw new Error('no head segment');
  return h.b[0] - h.a[0];
};

function body(launcher: boolean): Walker {
  const w = new Walker(buildGrid(PARAMS, [], [], [FLOOR], OWNERS));
  expect(w.place(0, 2, 0)).toBe(true);
  w.state.yaw = -90;
  w.heldModels = { rifle: 'm4Acarbine', pistol: 'a_mark23', launcher: RPG7 };
  w.launcherMountOn = () => launcher;                              // as the page (`walk.ts`) and the room (`room.ts`) give it
  for (let k = 0; k < 30; k++) w.tick(STILL);
  return w;
}
const travel = (w: Walker): number => SEGMENT_BODY_READING.ahead * STANCE[w.posture].probe.r;
const muzzle = (w: Walker): number => -SEGMENT_FIREPOINT_READING[w.posture][1] * SEGMENT_BODY_READING.centre;

describe('the head line\'s muzzle arms test the firepoint NODE first (FUN_0054aa30 D:L415441-415457, D:L415471-415485)', () => {
  it('the RPG-7 names no firepoint node; the M4A1 does', () => {
    expect(modelPointsOf(RPG7)?.fire).toBeNull();
    expect(modelPointsOf('m4Acarbine')?.fire).not.toBeNull();
  });

  it('PRONE: the rifle\'s head line takes the muzzle reach; the RPG-7\'s runs along the travel', () => {
    for (const launcher of [false, true]) {
      const w = body(launcher);
      w.stance = 'prone';
      for (let k = 0; k < 240; k++) w.tick(STILL);
      expect(w.posture).toBe('prone');
      expect(Math.abs(muzzle(w) - travel(w)), 'the two arms differ prone').toBeGreaterThan(0.5);
      expect(headReach(w), launcher ? 'the RPG-7: the travel' : 'the rifle: the muzzle').toBeCloseTo(launcher ? travel(w) : muzzle(w), 6);
    }
  });

  it('A STANCE TRANSITION (Stand -> Crouch): the rifle\'s head line takes the muzzle reach; the RPG-7\'s runs along the travel', () => {
    for (const launcher of [false, true]) {
      const w = body(launcher);
      w.changeStance('crouch');
      w.tick(STILL);
      expect(w.action?.name).toBe('standToCrouch');
      expect(Math.abs(muzzle(w) - travel(w)), 'the two arms differ').toBeGreaterThan(0.5);
      expect(headReach(w), launcher ? 'the RPG-7: the travel' : 'the rifle: the muzzle').toBeCloseTo(launcher ? travel(w) : muzzle(w), 6);
    }
  });
});
