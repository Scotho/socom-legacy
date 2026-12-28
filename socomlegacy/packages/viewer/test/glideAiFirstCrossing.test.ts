import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker } from '../src/mover';

/**
 * R0004-MOVER row 7, Codex C86 (1) (simulation track; reading, pending review): the AI's centre line records, for a
 * collider whose node keeps `+0x80` bit 0 (every node but the five r0004 clears on MP1), only its FIRST crossing in the
 * collider's polygon order -- `FUN_002eff40`'s type-2 loop takes the bit (D4:L195767), runs while nothing is recorded
 * (D4:L195786) and stops after the first record (D4:L195863) -- and the pick (`FUN_0054cf30` D4:L453605-453651) chooses
 * among the colliders' records. So a stair-like face first in its collider hides a wall later in the SAME collider: the
 * stair alone is recorded, fails the slope test, and nothing stops the move. The player's look-ahead takes the same
 * reduction (LATER 1712, `Walker.lookAheadHit`); the player's own records do not (LATER 1712's remainder), and do not
 * change here.
 */

const quad = (path: string, pts: number[], ditype = 2): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(pts),
});
const FLOOR = quad('worldmodel/floor', [-100, 0, 100, 100, 0, 100, 100, 0, -100, -100, 0, -100], 3);
/** A wall across +x at x 5, facing -x (the hostage's side). */
const FACE = quad('worldmodel/log', [5, -10, -10, 5, -10, 10, 5, 30, 10, 5, 30, -10]);
/** A stair-like plate (normal y 0.968, floor-like) crossing the centre line's height (6.5) at x 2, facing up and -x. */
const SLOPE = quad('worldmodel/log', [1, 6.242, 10, 3, 6.758, 10, 3, 6.758, -10, 1, 6.242, -10], 3);

/** The floor its own collider; `parts` one collider, its polygons in that order; `stop` false clears its stop byte. */
function world(parts: WorldPoly[], stop?: false, split = false) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const polys = [FLOOR, ...parts];
  const owners: CollisionOwner[] = split
    ? polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }))
    : [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1 },
      { modelName: 'worldmodel', path: 'worldmodel/log', first: 1, count: parts.length, ...(stop === false ? { stopAtFirstHit: stop } : {}) }];
  return buildGrid(params, [], [], polys, owners);
}
const glide = (grid: ReturnType<typeof world>) => {
  const w = new Walker(grid);
  expect(w.place(0, 0, 0)).toBe(true);
  w.glideAi(1, 0);
  return w;
};

describe("R0004-MOVER row 7 (C86 (1)): the AI line keeps a collider's FIRST crossing in polygon order (FUN_002eff40 D4:L195767, D4:L195786, D4:L195863)", () => {
  it('a stair-like face first in the collider, a wall later in the SAME collider: only the stair is recorded; it fails, the move is whole', () => {
    const w = glide(world([SLOPE, FACE]));
    expect(w.wallHits()).toEqual([]);
    expect(w.state.x).toBeCloseTo(1, 9);
  });
  it('the wall first in the collider: the wall is recorded and stops the move', () => {
    const w = glide(world([FACE, SLOPE]));
    expect(w.wallHits().map((h) => h.poly.path)).toEqual(['worldmodel/log']);
    expect(w.state.x).toBeCloseTo(0, 9);
  });
  it("a collider whose stop byte r0004 cleared (stopAtFirstHit false): every crossing recorded, the nearest passing -- the wall -- kept", () => {
    const w = glide(world([SLOPE, FACE], false));
    expect(w.wallHits().length).toBe(1);
    expect(w.state.x).toBeCloseTo(0, 9);
  });
  it('the same two faces as two colliders: each records its own crossing, and the pick keeps the wall behind the stair', () => {
    const w = glide(world([SLOPE, FACE], undefined, true));
    expect(w.wallHits().length).toBe(1);
    expect(w.state.x).toBeCloseTo(0, 9);
  });
});
