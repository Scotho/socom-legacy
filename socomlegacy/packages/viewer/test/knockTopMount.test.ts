import { describe, expect, it } from 'vitest';
import { buildGrid, M67, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { applyKnock, blastKnock, fragmentDamage, Traversal, Walker, type BlastVictim, type Knock, type WalkInput } from '../src/sim';
import {
  KNOCK_TOP_MOUNT_CAP, KNOCK_TOP_MOUNT_CAP_READING, KNOCK_TOP_MOUNT_SPEED, KNOCK_TOP_MOUNT_STATE, topMountKnock, type KnockMoves,
} from '../src/net/blast';

/**
 * LATER 1644 KNOCK-TOP-MOUNT-R4 (simulation track; reading, pending review, plus the capture): r0004's
 * ApplyBlastReaction (r0004 0x00583ad0, the twin of r0001 `FUN_0057e770`) adds one clause that r0001 lacks
 * (D4:L481563-481569). It applies to a body that is not prone, whose current blend is type 46 (0x2e) and whose top
 * blend entry carries flag 0x20, tested before the stack's pop (test D4:L481563, pop D4:L481585):
 *   - dead, or a push over 30 u/s (v^2 > 900): v = +10 x row 2 of the body's matrix, with no rise
 *     (base (0,0,-1): D4:L363925, D4:L363935-363936), and `Fall backwards` (D4:L481651-481679, D4:L481687-481688);
 *   - otherwise a push over 5 u/s is scaled to 5, its direction kept (D4:L481680-481685), the rise included.
 *
 * Layer (a) of the controller's capture-test rule holds the numbers of the capture BLAST-LADDER-EXIT-r0004
 * (measured, one console, a PC run; on the hub at D:/s2u-records/BLAST-LADDER-EXIT-r0004/x/, zip sha256
 * 0d945469fb506727338d58b4c162d590a9fdbdb8b07f399838fd989f9ef953f2; external, never in git). Blend 46 runs at the
 * top of the ladder both ways and flag 0x20 is set only going DOWN, which is the port's `ladderMountTop` (the climb-off
 * clip reversed, `../src/traversal` `topMount`). All 11 valid rounds (52.9-68 u) gave a knock of 10.0, level, along
 * +row 2 (the body's back), then `Fall backwards`. The tolerance stated here is 1e-6 u/s on the speed and the rise:
 * the record gives 10.0 exactly. The 5 u/s cap is a reading, pending capture (`KNOCK_TOP_MOUNT_CAP_READING`).
 */

const topMount: KnockMoves = { busy: () => true, reset: () => {}, state: () => ({ kind: KNOCK_TOP_MOUNT_STATE }) };
const otherKinds = ['none', 'ladderMount', 'ladder', 'ladderOffTop', 'ladderOffBottom', 'ladderSlide', 'turn180', 'hang'];
const speed = (k: Knock): number => Math.hypot(k.velocity[0], k.velocity[1], k.velocity[2]);
/** The body's back: the port faces (-sin yaw, 0, -cos yaw), so its back is (sin yaw, 0, cos yaw). */
const back = (yawDeg: number): [number, number, number] => {
  const y = (yawDeg * Math.PI) / 180;
  return [Math.sin(y), 0, Math.cos(y)];
};

/** The capture's geometry: an M67 resting `d` u off a SEAL standing at the head of the ladder, the blast on the floor. */
function captureKnock(d: number, yaw: number): Knock {
  const victim: BlastVictim = { feet: [0, 0, 0], posture: 'stand', yaw };
  const point = [d, 0, 0];
  const k = blastKnock(victim, point, M67, fragmentDamage(M67.explosionDamage, M67.explosionRadius, d));
  expect(k).not.toBeNull();
  return k!;
}

describe('LATER 1644: the top-mount clause of r0004 ApplyBlastReaction (D4:L481563-481569)', () => {
  it('names the top-mount state the port runs while mounting from the deck to climb down', () => {
    expect(KNOCK_TOP_MOUNT_STATE).toBe('ladderMountTop');
    expect(KNOCK_TOP_MOUNT_SPEED).toBe(10);
    expect(KNOCK_TOP_MOUNT_CAP).toBe(5);
    expect(KNOCK_TOP_MOUNT_CAP_READING).toBe('capped');
  });

  it('capture BLAST-LADDER-EXIT-r0004: every round at 52.9-68 u is thrown 10.0 u/s, level, along the back, and falls backwards', () => {
    for (const d of [52.9, 55, 58, 60, 63, 65, 68]) {
      for (const yaw of [0, 37, 90, 180, -135]) {
        const k = topMountKnock(captureKnock(d, yaw), topMount, yaw, false);
        expect(k.fall).toBe('fallBackwards');
        expect(Math.abs(speed(k) - 10)).toBeLessThan(1e-6);
        expect(Math.abs(k.velocity[1])).toBeLessThan(1e-6);           // level: no rise
        const b = back(yaw);
        for (let i = 0; i < 3; i++) expect(Math.abs(k.velocity[i]! - 10 * b[i]!)).toBeLessThan(1e-6);
      }
    }
  });

  it('dead: the replace branch, whatever the push (D4:L481651-481679)', () => {
    const slow: Knock = { velocity: [1, 2, 0], fall: 'fallForward' };
    const k = topMountKnock(slow, topMount, 0, true);
    expect(k.fall).toBe('fallBackwards');
    expect(k.velocity[0]).toBeCloseTo(0, 9);
    expect(k.velocity[1]).toBe(0);
    expect(k.velocity[2]).toBeCloseTo(10, 9);
  });

  it('alive with a push of at most 30 u/s: capped to 5 u/s, the direction and the fall kept, the rise in the test (D4:L481680-481685; reading, pending capture)', () => {
    const k = topMountKnock({ velocity: [12, 16, 0], fall: 'fallForward' }, topMount, 0, false);   // |v| = 20
    expect(k.fall).toBe('fallForward');
    expect(k.velocity[0]).toBeCloseTo(3, 9);
    expect(k.velocity[1]).toBeCloseTo(4, 9);
    expect(k.velocity[2]).toBeCloseTo(0, 9);
    // exactly 30: not over 30 (v^2 > 900 is the test), so capped, not replaced
    const edge = topMountKnock({ velocity: [0, 30, 0], fall: 'fallBackwards' }, topMount, 0, false);
    expect(edge.velocity).toEqual([0, 5, 0]);
    // at or under 5: untouched
    const soft: Knock = { velocity: [3, 4, 0], fall: 'fallForward' };
    expect(topMountKnock(soft, topMount, 0, false)).toEqual(soft);
  });

  it('outside the top-mount state, or with no moves, or Prone cover: the knock is untouched (r0001 law)', () => {
    const fast: Knock = { velocity: [40, 30, 0], fall: 'fallForward' };
    for (const kind of otherKinds) {
      const m: KnockMoves = { busy: () => kind !== 'none', reset: () => {}, state: () => ({ kind }) };
      expect(topMountKnock(fast, m, 0, false)).toEqual(fast);
      expect(topMountKnock(fast, m, 0, true)).toEqual(fast);
    }
    expect(topMountKnock(fast, null, 0, true)).toEqual(fast);
    expect(topMountKnock(fast, { busy: () => true, reset: () => {} }, 0, true)).toEqual(fast);   // a mover without state()
    const cover: Knock = { velocity: [0, 0, 0], fall: 'proneCover' };
    expect(topMountKnock(cover, topMount, 0, false)).toEqual(cover);
  });
});

// traversal.test.ts's `ladderWorld`: a 40-high wall at z 0, the deck behind it (z < 0) at 40, a ladder 0..40 on its
// face at z 0.2 with its cap 40..50, the ground in front (z > 0) at 0.
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const BACK: WalkInput = { forward: -1, right: 0, boost: false };
const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);
function ladderWorld(): { grid: Grid; polys: WorldPoly[] } {
  const polys = [
    floor(-100, 0, 100, 100, 0),
    floor(-100, -100, 100, 0, 40),
    quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return { grid: buildGrid(params, [], [], polys, owners), polys };
}

describe("LATER 1644 on the port's own traversal: a blast mid top mount", () => {
  it('backing off the deck onto the head reads the top-mount state; the knock is 10 level over the edge, Fall backwards, then laid', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid), t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 60, -20); w.state.yaw = 0;                            // on the deck, its back to the ladder (+z)
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(BACK);
    expect(t.climbPrompt()?.kind).toBe('ladder');
    t.action();
    w.tick(BACK);
    expect(t.state().kind).toBe('ladderMountTop');                    // the reversed climb-off: blend 46, flag 0x20
    for (let i = 0; i < 5; i++) w.tick(STILL);
    expect(t.state().kind).toBe('ladderMountTop');
    // An M67 at the ground in front, 55 u off (the capture's grenade rested in the shaft below the body).
    const point = [0, 0, 50];
    const feet = [w.state.x, w.state.y, w.state.z];
    const victim: BlastVictim = { feet, posture: 'stand', yaw: w.state.yaw };
    const d = Math.hypot(feet[0]! - point[0]!, feet[1]! - point[1]!, feet[2]! - point[2]!);
    const raw = blastKnock(victim, point, M67, fragmentDamage(M67.explosionDamage, M67.explosionRadius, d))!;
    expect(raw).not.toBeNull();
    const k = topMountKnock(raw, t, w.state.yaw, false);
    expect(k.fall).toBe('fallBackwards');
    expect(k.velocity[1]).toBe(0);
    expect(Math.hypot(k.velocity[0], k.velocity[2])).toBeCloseTo(10, 9);
    expect(k.velocity[2]).toBeGreaterThan(9.99);                      // along the back: over the edge, +z
    expect(applyKnock(w, t, k)).toBe(true);
    expect(t.busy()).toBe(false);                                     // the move released after the clause read it
    expect(w.action?.name).toBe('fallBackwards');
    expect([w.state.vx, w.state.vy, w.state.vz]).toEqual(k.velocity);
    // after the release the state is no longer the top mount: the clause would leave a second knock alone
    expect(topMountKnock(raw, t, w.state.yaw, false)).toEqual(raw);
  });
});
