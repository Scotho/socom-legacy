import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { BULLET_LINE_ONE_SIDED_READING, roundPath, type Vec3 } from '../src/round';
import { groundGrid, packGround } from '../src/walk';

/**
 * LATER 1636 leg C (AK-CLUTTER-r0004, a capture of the original, r0004, MP5, the AK-47; hub record sha256 65770b4a...):
 * a round's segment meets a polygon from its FRONT only. 9 rounds launched behind a palm or banana trunk polygon's plane
 * (C-8, C-10, E-3) never listed it and never stopped on it; 12 rounds launched in front of the same polygons (C-9, E-1,
 * E-5) always did, at 0.96-3.69 u. The reading it settles: `FUN_002d3030` runs a collider whose `+0x80` bit 1 is clear in
 * the side mode 0x20 (D:L175276-175281; `FUN_00316e30` D:L215827-215828; research 281 §4.3), and no map node sets the bit
 * (WEAPON_LINE_ONE_SIDED_READING's census). Synthetic polygons here; `roundOneSided.devdisc.test.ts` fires the capture's
 * rounds on MP5.
 *
 * Winding: the hull test's raw normal is (p2 - p1) x (p0 - p1) (`segment.ts` `frontSides`). `facing(x, -1)` faces -x,
 * toward a shooter at the origin firing +x; `facing(x, +1)` faces away from it.
 */
function facing(x: number, side: -1 | 1, path: string, material = 25, half = 50): WorldPoly {
  const zs = side < 0 ? [-half, half] : [half, -half];
  return {
    modelName: 'worldmodel', path, region: 0, ditype: 3, material, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x, 0, zs[0]!, x, 0, zs[1]!, x, 50, zs[1]!, x, 50, zs[0]!]),
  };
}
/** A face of a box at z = `z`, its normal +z (`side` 1) or -z (`side` -1). */
function zFace(z: number, side: -1 | 1, x0: number, x1: number, path: string, material: number): WorldPoly {
  const xs = side < 0 ? [x1, x0] : [x0, x1];
  return {
    modelName: 'worldmodel', path, region: 0, ditype: 3, material, ptcount: 4, cameratype: 0,
    points: Float32Array.from([xs[0]!, 0, z, xs[1]!, 0, z, xs[1]!, 50, z, xs[0]!, 50, z]),
  };
}

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
function gridOf(polys: WorldPoly[]) {
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: 'worldmodel', path: p.path, first: i, count: 1 }));
  return groundGrid(packGround(PARAMS, polys, owners));
}
/** Material 25 stops a round (penetration 0); material 7 is taken here as a 0.5 one (a barrel's). */
const pen = (m: number | undefined): number => (m === 7 ? 0.5 : 0);
const FROM: Vec3 = [0, 20, 0];
const EAST: Vec3 = [1, 0, 0];

describe('LATER 1636 leg C: a round meets a polygon from its front only (AK-CLUTTER-r0004)', () => {
  it('names the reading one-sided', () => {
    expect(BULLET_LINE_ONE_SIDED_READING).toBe('one-sided');
  });

  it('C-9 / E-1 (the controls): a face met from its front stops the round on it', () => {
    const path = roundPath(gridOf([facing(20, -1, 'worldmodel/front')]), FROM, EAST, 100, pen, 3);
    expect(path.hit?.owner).toBe('worldmodel/front');
    expect(path.hit?.distance).toBeCloseTo(20, 6);
  });

  it('C-8 / C-10 / E-3: a face met from behind is not listed; the round goes on to the next front face', () => {
    const grid = gridOf([facing(20, 1, 'worldmodel/back'), facing(60, -1, 'worldmodel/beyond')]);
    const path = roundPath(grid, FROM, EAST, 100, pen, 3);
    expect(path.struck.map((s) => s.owner)).toEqual(['worldmodel/beyond']);
    expect(path.hit?.distance).toBeCloseTo(60, 6);
  });

  it('a closed penetrable box: only its entry face is struck and charged; its exit face (met from behind) is not', () => {
    // A box x 20..30 of material 7 (0.5): the entry face at x 20 faces -x, the exit face at x 30 faces +x (outward).
    // One charge (`penetrate`): 100 -> (100 + 100 x 3 x 0.1) x 0.5 = 65, so the wall at 50 is reached and stops it.
    // Two-sided the exit face was charged too: 65 -> 42.25, and the wall at 50 lay past the range (spent in the air).
    const grid = gridOf([facing(20, -1, 'worldmodel/box/in', 7), facing(30, 1, 'worldmodel/box/out', 7), facing(50, -1, 'worldmodel/wall')]);
    const path = roundPath(grid, FROM, EAST, 100, pen, 3);
    expect(path.struck.map((s) => s.owner)).toEqual(['worldmodel/box/in', 'worldmodel/wall']);
    expect(path.hit?.owner).toBe('worldmodel/wall');
  });

  it('a round fired from inside a hollow closed box meets none of its walls (all met from behind)', () => {
    // The box x -10..10, z -10..10, every face's normal outward; the round from its centre east, then a wall at x 50.
    const polys = [
      facing(-10, -1, 'worldmodel/hollow/w'), facing(10, 1, 'worldmodel/hollow/e'),
      zFace(-10, -1, -10, 10, 'worldmodel/hollow/s', 25), zFace(10, 1, -10, 10, 'worldmodel/hollow/n', 25),
      facing(50, -1, 'worldmodel/wall'),
    ];
    const path = roundPath(gridOf(polys), FROM, EAST, 100, pen, 3);
    expect(path.struck.map((s) => s.owner)).toEqual(['worldmodel/wall']);
  });

  it('a single pane met from behind is passed, unmarked, whatever its material', () => {
    // A lone quad (a pane, a fence panel): the original lists it only from the side its normal points to.
    const path = roundPath(gridOf([facing(20, 1, 'worldmodel/pane', 7)]), FROM, EAST, 100, pen, 3);
    expect(path.struck).toEqual([]);
    expect(path.hit).toBeNull();
  });
});
