import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type WalkInput } from '../src/walk';
import { LEAN_START_STOP_TICKS_READING, Traversal } from '../src/traversal';

/**
 * LEAN-WHILE-MOVING (LATER 1617; v0.4.33 row 2). Simulation track; synthetic geometry.
 *
 * MEASURED ON THE ORIGINAL (the behaviour; not yet capture-scored): the capture LEAN-MOVE-r0004 (record 5cabfa5a, PC 3,
 * 24 of 24 trials: walk, run, crouch-walk and a standing control) starts the lean ON THE PRESS FRAME with the stick still held -- posture
 * `+0x174` to 3, action 29/30 standing (31/32 crouched) -- and the speed falls below 0.5 within 0-7 frames and stays 0
 * until the release.
 * READING (the code): no velocity or stick test on the start -- r0001 FUN_00594cf0 D:L453431-453458 asks the side ray
 * FUN_00596d60 D:L453922-453975 and FUN_005b4340 D:L469321-469400 (its FUN_00587c20 D:L445514-445576 tests the action,
 * not the stick); FUN_0057d810 D:L440437-440530 pushes the lean and sets state 3. Pending re-read, r0004 CSealCtrl::PreTick FUN_0059a6e0
 * D4:L494368-494398 runs the side test FUN_0059c800 and CanStartAction FUN_005ba680 D4:L510703-510750; UpdatePeek
 * FUN_005829f0 D4:L480999-481031 plays the clip and sets posture 3; SealAnim FUN_0058c710 D4:L485835-485837 picks no
 * movement clip in posture 3. The port refused a stick-held press (an uncited "start from still" test); this pins
 * the original's start.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const WALK: WalkInput = { forward: 1, right: 0, boost: false };
const RUN: WalkInput = { forward: 1, right: 0, boost: true };

const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, appflags: 0,
  points: Float32Array.from([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0]),
});

function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

function onGround(stance: 'stand' | 'crouch' | 'prone'): { w: Walker; t: Traversal } {
  const polys = [floor(-190, -190, 190, 190, 0)];
  const grid = world(polys);
  const w = new Walker(grid), t = new Traversal(grid, polys);
  w.driver = t;
  w.place(0, 1, 150); w.settle(); w.state.yaw = 0;
  if (stance !== 'stand') w.stance = stance;
  for (let i = 0; i < 90; i++) w.tick(STILL);
  return { w, t };
}

const speed = (w: Walker): number => Math.hypot(w.state.vx, w.state.vz);

/** Moving with `input` held, the lean pressed right with the stick still held: the peek's first tick and speed. */
function leanWhileMoving(stance: 'stand' | 'crouch' | 'prone', input: WalkInput, side: -1 | 1 = 1): { moving: number; peekAt: number; stopAt: number; heldMoved: number } {
  const { w, t } = onGround(stance);
  for (let i = 0; i < 30; i++) w.tick(input);
  const moving = speed(w);
  t.lean(side);
  let peekAt = -1, stopAt = -1;
  for (let i = 0; i < 10; i++) {
    w.tick(input);
    if (peekAt < 0 && t.peeking() === side) peekAt = i;
    if (stopAt < 0 && speed(w) < 0.5) stopAt = i;
  }
  const x = w.state.x, z = w.state.z;
  for (let i = 0; i < 20; i++) w.tick(input);                   // held: stays put until the release
  const heldMoved = Math.hypot(w.state.x - x, w.state.z - z);
  expect(t.peeking()).toBe(side);
  expect(speed(w)).toBe(0);
  t.lean(0);
  return { moving, peekAt, stopAt, heldMoved };
}

describe('LEAN-WHILE-MOVING: a lean pressed with the stick held stops the SEAL into the peek (LEAN-MOVE-r0004)', () => {
  // The review's F6: a prone crawl and a left lean on the move as well.
  for (const [name, stance, input, side] of [['walking', 'stand', WALK, 1], ['running', 'stand', RUN, 1], ['crouch-walking', 'crouch', WALK, 1],
    ['crawling prone', 'prone', WALK, 1], ['walking, leaning left', 'stand', WALK, -1]] as const) {
    it(`${name}: the peek starts on the press tick and the speed is under 0.5 within 7 ticks, 0 while held`, () => {
      const r = leanWhileMoving(stance, input, side);
      expect(r.moving).toBeGreaterThan(0.5);
      expect(r.peekAt).toBe(0);
      expect(r.stopAt).toBeGreaterThanOrEqual(0);
      expect(r.stopAt).toBeLessThanOrEqual(7);                    // the original's 0-7 frames
      expect(r.stopAt).toBe(LEAN_START_STOP_TICKS_READING);       // the web's, named (the review's F3)
      expect(r.heldMoved).toBe(0);
    });
  }

  it('the standing control: the peek starts on the press tick from still', () => {
    const { w, t } = onGround('stand');
    t.lean(1);
    w.tick(STILL);
    expect(t.peeking()).toBe(1);
    expect(speed(w)).toBe(0);
  });
});
