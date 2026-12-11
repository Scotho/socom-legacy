import { describe, expect, it } from 'vitest';
import { buildGrid, DEFAULT_RIFLE, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { Fire, type FireAim } from '../src/fire';

/**
 * LATER 1636 leg C's narrow re-review, N4 (BULLET_LINE_ONE_SIDED_READING): the page's round casts beside `roundPath` take
 * the same one side -- `shoot`'s and `drawRound`'s walks with no material table (`fireCore.ts`, the `segmentHit`
 * fallbacks), and `surfacesAlong` (what a round down a line meets; the release sweep's mark heading). A face met from
 * behind is not met; a face met from its front is.
 */
type V3 = [number, number, number];
/** A wall across x at depth `z` (the shooter at z 0 looks down -z): `front` faces +z, toward the shooter. */
const wall = (z: number, front: boolean, material = 25): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype: 2, material, ptcount: 4, cameratype: 0,
  points: Float32Array.from(front ? [-50, 0, z, 50, 0, z, 50, 50, z, -50, 50, z] : [-50, 50, z, 50, 50, z, 50, 0, z, -50, 0, z]),
});
function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}
function fireOn(grid: Grid): Fire {
  const eye: V3 = [0, 20, 0];
  const aim = (): FireAim => ({ eye, far: [0, 20, -1000] });
  return new Fire({ grid: () => grid, aim }, DEFAULT_RIFLE, undefined, () => 0.5);
}
/** A back face at z -30 (met from behind), then a front face at z -60. */
const grid = (): Grid => world([wall(-30, false), wall(-60, true)]);

describe("LATER 1636 leg C: the page's other round casts are one-sided (the narrow re-review's N4)", () => {
  it("shoot with no material table passes the back face and stops on the front one", () => {
    const shot = fireOn(grid()).shoot()!;
    expect(shot.hit).not.toBeNull();
    expect(shot.hit!.point[2]).toBeCloseTo(-60, 3);
  });

  it("drawRound with no material table passes the back face and stops on the front one", () => {
    const r = fireOn(grid()).drawRound([0, 20, 0], [0, 0, -1], 1000, 0, DEFAULT_RIFLE.id, 0)!;
    expect(r.hit).not.toBeNull();
    expect(r.hit!.point[2]).toBeCloseTo(-60, 3);
  });

  it('surfacesAlong lists the front face only', () => {
    const along = fireOn(grid()).surfacesAlong([0, 20, 0], [0, 0, -1])!;
    expect(along.map((s) => +s.distance.toFixed(3))).toEqual([60]);
  });
});
