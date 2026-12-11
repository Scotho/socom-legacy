import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type WalkInput } from '../src/walk';
import { Traversal } from '../src/traversal';
import { moverSnapshot } from '../src/mover';

/**
 * LATER 1863 LEAN-POSTURE-READERS-IN-CROUCH-RUN (reading, pending review). A lean pressed mid crouch run -- the stance
 * word crouch, the body running the standing blend (`Walker.posture` 'stand', the port's `+0x21c` bit 2) -- plays the
 * CROUCH lean (LATER 1758: r0004 `FUN_005829f0` picks the clip by the raw word +0x174, D4:L481004-481030). While that
 * lean holds, the body in use is the crouch lean's: the posture its readers take (the snapshot's stance and crouched
 * flag, the room's idle-set hit volumes and its trace, the aim eye, the side ray) follows the clip drawn, as r0004's stack
 * scan answers crouch off the lean's record (+0x2b; LATER 1758's review F3). The crouch run's own memory is not the
 * lean's to clear: let go with the stick still held, the run takes the standing blend again. RED before the fix: the
 * posture stayed 'stand' through the whole lean, the snapshot saying a standing, uncrouched body under a crouch lean.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const DIRECTIONS: ReadonlyArray<readonly [string, WalkInput]> = [
  ['forward', { forward: 1, right: 0, boost: false }],
  ['backward', { forward: -1, right: 0, boost: false }],
  ['left', { forward: 0, right: -1, boost: false }],
  ['right', { forward: 0, right: 1, boost: false }],
  ['diagonal', { forward: Math.SQRT1_2, right: Math.SQRT1_2, boost: false }],
];

const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, appflags: 0,
  points: Float32Array.from([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0]),
});

function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

function rig(stance: 'stand' | 'crouch'): { w: Walker; t: Traversal } {
  const polys = [floor(-190, -190, 190, 190, 0)];
  const grid = world(polys);
  const w = new Walker(grid), t = new Traversal(grid, polys);
  w.driver = t;
  w.place(0, 1, 0); w.settle(); w.state.yaw = 0;
  w.stance = stance;
  for (let i = 0; i < 90; i++) w.tick(STILL);
  return { w, t };
}

describe('LATER 1863: a lean begun mid crouch run holds the crouch body, not the standing one', () => {
  for (const [name, stick] of DIRECTIONS) {
    it(`crouch run ${name}: the lean's posture is crouch while it holds (RED: stand)`, () => {
      const { w, t } = rig('crouch');
      for (let i = 0; i < 40; i++) w.tick(stick);
      expect(w.stance, 'the rig: the word crouched').toBe('crouch');
      expect(w.posture, 'the rig: the crouch run on the standing blend').toBe('stand');
      t.lean(1);
      for (let i = 0; i < 20; i++) {
        w.tick(stick);
        expect(t.pose()?.clip, `tick ${i}: the crouch lean drawn`).toBe('seal_crouch2rlean');
        expect(w.posture, `tick ${i}: the body in use`).toBe('crouch');
        const snap = moverSnapshot(w, t, 0, 0);
        expect(snap.stance, `tick ${i}: the snapshot's stance`).toBe('crouch');
        expect(snap.crouched, `tick ${i}: the snapshot's crouched flag`).toBe(true);
      }
    });
  }

  it('let go with the stick held, the crouch run takes the standing blend again (its memory kept)', () => {
    const { w, t } = rig('crouch');
    const run = DIRECTIONS[0]![1];
    for (let i = 0; i < 40; i++) w.tick(run);
    t.lean(-1);
    for (let i = 0; i < 20; i++) w.tick(run);
    expect(w.posture).toBe('crouch');
    t.lean(0);
    w.tick(run);
    expect(t.pose()).toBeNull();
    expect(w.stance).toBe('crouch');
    expect(w.posture).toBe('stand');
  });

  it('let go at rest, the body is crouched', () => {
    const { w, t } = rig('crouch');
    const run = DIRECTIONS[0]![1];
    for (let i = 0; i < 40; i++) w.tick(run);
    t.lean(1);
    for (let i = 0; i < 20; i++) w.tick(run);
    t.lean(0);
    for (let i = 0; i < 5; i++) w.tick(STILL);
    expect(w.posture).toBe('crouch');
  });

  it('the controls: a lean from a half-stick crouch walk is crouched, a standing one stands', () => {
    const c = rig('crouch');
    const walk: WalkInput = { forward: 0.5, right: 0, boost: false };
    for (let i = 0; i < 40; i++) c.w.tick(walk);
    c.t.lean(1);
    for (let i = 0; i < 5; i++) c.w.tick(walk);
    expect(c.t.pose()?.clip).toBe('seal_crouch2rlean');
    expect(c.w.posture).toBe('crouch');
    const s = rig('stand');
    for (let i = 0; i < 40; i++) s.w.tick(DIRECTIONS[0]![1]);
    s.t.lean(-1);
    for (let i = 0; i < 5; i++) s.w.tick(DIRECTIONS[0]![1]);
    expect(s.t.pose()?.clip).toBe('seal_stand2llean');
    expect(s.w.posture).toBe('stand');
    expect(moverSnapshot(s.w, s.t, 0, 0).crouched).toBe(false);
  });
});
