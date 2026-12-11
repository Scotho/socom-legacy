import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type WalkInput } from '../src/walk';
import { Traversal } from '../src/traversal';

/**
 * LATER 1758 LEAN-CLIP-BY-POSTURE (reading, pending review: a Fable read, agent-mail pilot/movement/READ-1747-1758-fable.md).
 * r0004 `FUN_005829f0` picks the lean clip by the RAW stance short at actor +0x174, read directly, not through GetStance
 * (D4:L481004-481030): 1 the crouch clips (0x20 / 0x1f), 2 the prone ones, otherwise the standing ones. A full-stick crouch
 * run keeps that word at 1 while the body runs standing (the port's `posture` 'stand'; GetStance mode 1 answers stand
 * through +0x21c bit 4, D4:L487534-487536), and nothing in the peek's start refuses a lean there (`FUN_0059a6e0`
 * D4:L494368-494399, `FUN_005ba680` D4:L510703-510750: no stick, speed or +0x21c test). So a lean pressed mid crouch run
 * plays the CROUCH lean. RED before the fix: the port took `w.posture` and played the standing lean.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const RUN: WalkInput = { forward: 1, right: 0, boost: false };

const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, appflags: 0,
  points: Float32Array.from([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0]),
});

function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

function crouched(): { w: Walker; t: Traversal } {
  const polys = [floor(-190, -190, 190, 190, 0)];
  const grid = world(polys);
  const w = new Walker(grid), t = new Traversal(grid, polys);
  w.driver = t;
  w.place(0, 1, 150); w.settle(); w.state.yaw = 0;
  w.stance = 'crouch';
  for (let i = 0; i < 90; i++) w.tick(STILL);
  return { w, t };
}

describe('LATER 1758: the lean clip is picked by the raw stance word (r0004 FUN_005829f0), not the posture', () => {
  it('the rig: a crouched full-stick run keeps the stance word crouched while the posture runs standing', () => {
    const { w } = crouched();
    for (let i = 0; i < 60; i++) w.tick(RUN);
    expect(w.stance).toBe('crouch');
    expect(w.posture).toBe('stand');
  });

  it('a lean pressed mid crouch run plays the CROUCH lean (seal_crouch2rlean), as r0004 (RED: the stand lean)', () => {
    const { w, t } = crouched();
    for (let i = 0; i < 60; i++) w.tick(RUN);
    t.lean(1);
    w.tick(RUN);
    w.tick(RUN);
    expect(t.peeking(), 'peeking').toBe(1);
    expect(t.pose()?.clip).toBe('seal_crouch2rlean');
  });

  it('the control: a lean from a still crouch plays the crouch lean, and a standing one the stand lean', () => {
    const c = crouched();
    c.t.lean(-1);
    c.w.tick(STILL); c.w.tick(STILL);
    expect(c.t.pose()?.clip).toBe('seal_crouch2llean');
    const polys = [floor(-190, -190, 190, 190, 0)];
    const grid = world(polys);
    const w = new Walker(grid), t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 1, 150); w.settle(); w.state.yaw = 0;
    for (let i = 0; i < 30; i++) w.tick(STILL);
    t.lean(-1);
    w.tick(STILL); w.tick(STILL);
    expect(t.pose()?.clip).toBe('seal_stand2llean');
  });
});
