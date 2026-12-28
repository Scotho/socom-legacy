// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildGrid, regionMask, type CollisionOwner, type Grid, type WorldPoly } from '@s2u/scene';
import { TICK, Walker } from '../src/mover';

/**
 * LATER 1005 (simulation track; reading, pending review; research 382 s10). The SEAL's ground record is masked by the
 * region word of the polygon its last altitude pick stood on: `FUN_005b6620` sets `SetMask(rec, GetRegion(seal+0x400))`
 * (r0004 D4:L508510-508511); `GetRegion` (`FUN_002f91a0`, D4:L200803-200813) is the stood-on `CDIPoly`'s first word, or
 * all-ones with no polygon; `SetMask` (`FUN_002f9650`, D4:L200995-201004) takes 0 as all-ones and ors any other word with
 * 1. The batch walk's gate tests each model's `1 << m_region_shift` against it (`FUN_002eff40` D4:L195585-195587,
 * `TestMask` `FUN_002f9610` D4:L200983-200990). The altitude frame (`FUN_005b6200`) copies a non-SEAL pick's polygon
 * (D4:L508344-508357) and zeroes it on a miss with `DAT_0040a390` == 0 (D4:L508289), so the next record takes every
 * layer. The record is built after the frame's batch is read (D4:L456459-456462 before D4:L456517): one game frame behind.
 *
 * Red on the base: `regionMask` does not exist, and every walker probe passed `ALL_LAYERS`.
 */

const LIVE = (1 << 0) | (1 << 12);                               // `m_active`, `m_hasDI` (`probe.ts` `modelGate`)
const flagsOf = (shift: number): number => LIVE | (shift << 13);

interface Slab { x0: number; x1: number; z0: number; z1: number; y: number; region: number; shift: number; path: string }

function world(slabs: Slab[]): Grid {
  const polys: WorldPoly[] = slabs.map((s) => ({
    modelName: 'worldmodel', path: s.path, region: s.region, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    // Wound with its own normal up, as the disc's floors are: each owner carries a node's flag word, and the down probe is
    // one-sided on a node (research 281 s8, `@s2u/scene` probe.ts `firstHit`). (Was x0 z0, x1 z0, x1 z1, x0 z1: face down.)
    points: Float32Array.from([s.x0, s.y, s.z0, s.x0, s.y, s.z1, s.x1, s.y, s.z1, s.x1, s.y, s.z0]),
  }));
  const owners: CollisionOwner[] = slabs.map((s, i) => ({ modelName: 'worldmodel', path: s.path, first: i, count: 1, flags: flagsOf(s.shift) }));
  return buildGrid({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, [], [], polys, owners);
}

const EAST = -90;                                                 // forward is (-sin yaw, -cos yaw): +x
const WEST = 90;
const RUN = { forward: 1, right: 0, boost: false };

/** Ticks `w` facing `yaw` with the stick full until `done` holds or `max` ticks pass; the ticks taken. */
function walk(w: Walker, yaw: number, done: (w: Walker) => boolean, max = 400): number {
  w.state.yaw = yaw;
  for (let i = 0; i < max; i++) {
    if (done(w)) return i;
    w.tick(RUN, TICK);
  }
  return max;
}

describe("LATER 1005: the walker probes with its last floor's region word", () => {
  it('regionMask: 0 and null are every layer, a word is or-ed with 1', () => {
    expect(regionMask(0)).toBe(0xffffffff);
    expect(regionMask(null)).toBe(0xffffffff);
    expect(regionMask(undefined)).toBe(0xffffffff);
    expect(regionMask(4)).toBe(5);
    expect(regionMask(0x80000000)).toBe(0x80000001);
    expect(regionMask(0xffffffff)).toBe(0xffffffff);
  });

  /**
   * Floor A at y 0 (layer 0, its region word `regionA`) and deck B at y 3 over x 20-60 (layer 2, its word 5: its own layer
   * and layer 0, as every floor's word on the fixture maps holds its own owner's layer -- scene `probe.test.ts`, LATER 1005).
   */
  const deckWorld = (regionA: number): Grid => world([
    { x0: -100, x1: 100, z0: -50, z1: 50, y: 0, region: regionA, shift: 0, path: 'worldmodel/a' },
    { x0: 20, x1: 60, z0: -50, z1: 50, y: 3, region: 5, shift: 2, path: 'worldmodel/b' },
  ]);

  it('a body on a floor whose region word omits layer 2 does not step onto a layer-2 deck 3 u above', () => {
    const w = new Walker(deckWorld(1));
    expect(w.place(10, 0 + 11.48, 0)).toBe(true);
    expect(w.state.y).toBeLessThan(1);
    const n = walk(w, EAST, (b) => b.state.x >= 30);
    expect(n).toBeLessThan(400);
    expect(w.state.x).toBeGreaterThanOrEqual(30);
    expect(w.airborne).toBe(false);
    expect(w.state.y).toBeLessThan(1);                            // still on A: B's layer is not in A's word
  });

  it('the same floor with region word 5 (layers 0 and 2) does step onto the deck', () => {
    const w = new Walker(deckWorld(5));
    expect(w.place(10, 0 + 11.48, 0)).toBe(true);
    walk(w, EAST, (b) => b.state.x >= 30);
    expect(w.state.x).toBeGreaterThanOrEqual(30);
    expect(w.state.y).toBeGreaterThan(2);                         // the mask is the word, not 1 << the stood-on shift
  });

  it('a miss clears the mask: after a frame with no floor the next pick takes every layer', () => {
    // A ends at x 20 with nothing beyond (the frame end's pick misses there and the body is put back, `FUN_005b0420`
    // D:L467091-467103 / r0004 D4:L508278-508289); B (layer 2) lies over A's last 8 u.
    const g = world([
      { x0: -100, x1: 20, z0: -50, z1: 50, y: 0, region: 1, shift: 0, path: 'worldmodel/a' },
      { x0: 12, x1: 20, z0: -50, z1: 50, y: 3, region: 5, shift: 2, path: 'worldmodel/b' },
    ]);
    const w = new Walker(g);
    expect(w.place(0, 11.48, 0)).toBe(true);
    walk(w, EAST, (b) => b.state.x >= 16);
    expect(w.state.y).toBeLessThan(1);                            // over B, masked by A's word: still on A
    // Into the edge: frames whose pick misses (the body held at its last hit).
    walk(w, EAST, () => false, 40);
    expect(w.state.x).toBeLessThanOrEqual(20);
    expect(w.state.y).toBeLessThan(1);
    // Back west: the first pick after the miss takes every layer, and B (3 over the feet) is the highest under the origin.
    walk(w, WEST, () => false, 6);
    expect(w.airborne).toBe(false);
    expect(w.state.y).toBeGreaterThan(2);
  });

  it('the control: without a miss, walking back over B on A stays on A', () => {
    const g = world([
      { x0: -100, x1: 20, z0: -50, z1: 50, y: 0, region: 1, shift: 0, path: 'worldmodel/a' },
      { x0: 12, x1: 20, z0: -50, z1: 50, y: 3, region: 5, shift: 2, path: 'worldmodel/b' },
    ]);
    const w = new Walker(g);
    expect(w.place(0, 11.48, 0)).toBe(true);
    walk(w, EAST, (b) => b.state.x >= 17);
    walk(w, WEST, () => false, 6);
    expect(w.state.y).toBeLessThan(1);
  });
});
