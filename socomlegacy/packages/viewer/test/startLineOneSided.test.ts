import { describe, expect, it } from 'vitest';
import { buildGrid, surfaceMaterial, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { roundStartAdmits, startWalled } from '../src/net/startLine';

/**
 * LATER 1636 leg C's review, finding 3 (BULLET_LINE_ONE_SIDED_READING): a round's start lines (OT.R80, `startWalled` with
 * `roundStartAdmits`) meet only what its flight meets (LEAN-WALLED, `startLineRoundAdmits.test.ts`) -- and the flight now
 * meets a polygon from its front only (`../src/round` `roundPath`), so the start lines do too: a face met from behind on
 * the head's line to the muzzle does not wall the round, which its flight would pass. A throw's, a launcher round's and a
 * rocket's starts keep every polygon from either side (the default admits): their flights are not the round's walk.
 */

type V3 = [number, number, number];
const STONE = 7;
const quad = (points: number[], material: number): WorldPoly =>
  ({ modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype: 2, material, ptcount: 4, cameratype: 0, points: Float32Array.from(points) });
function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}
/** `startLineRoundAdmits.test.ts`'s body and muzzle: standing at the origin facing -z, the muzzle 8 ahead, 3 right. */
const BODY = { feet: [0, 0, 0] as V3, yaw: 0, posture: 'stand' as const, moveRoot: null, peek: 0 };
const MUZZLE: V3 = [3, 14, -8];
/** A stone wall across z -5: its raw normal (p2 - p1) x (p0 - p1) is +z, toward the body (met from its front). */
const facingBody = quad([-50, 0, -5, 50, 0, -5, 50, 50, -5, -50, 50, -5], STONE);
/** The same wall wound the other way: its normal -z, away from the body (met from behind on the way to the muzzle). */
const facingAway = quad([-50, 50, -5, 50, 50, -5, 50, 0, -5, -50, 0, -5], STONE);
const penetration = (m: number | undefined): number => surfaceMaterial(m ?? 0, '').penetration;

describe("LATER 1636 leg C: a round's start lines are one-sided, as its flight is", () => {
  it('a wall facing the body walls the round, with or without a material table', () => {
    const grid = world([facingBody]);
    expect(startWalled(grid, BODY, MUZZLE, roundStartAdmits(penetration))).toBe(true);
    expect(startWalled(grid, BODY, MUZZLE, roundStartAdmits(null))).toBe(true);
  });

  it('a wall met from behind does not wall the round (its flight passes it), with or without a material table', () => {
    const grid = world([facingAway]);
    expect(startWalled(grid, BODY, MUZZLE, roundStartAdmits(penetration))).toBe(false);
    expect(startWalled(grid, BODY, MUZZLE, roundStartAdmits(null))).toBe(false);
  });

  it("a throw's start (every polygon, the default) is walled by the wall either way round", () => {
    expect(startWalled(world([facingBody]), BODY, MUZZLE)).toBe(true);
    expect(startWalled(world([facingAway]), BODY, MUZZLE)).toBe(true);
  });
});
