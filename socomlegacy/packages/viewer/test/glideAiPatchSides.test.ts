import { describe, expect, it } from 'vitest';
import { buildGrid, R0004_NODE_NAME_PREFIX, type GridParams, type WorldPoly } from '@s2u/scene';
import { AI_LINE_PATCH_NODE_SIDES_READING, Walker } from '../src/mover';

/**
 * R0004-MOVER row 7, Codex C86 (3) (simulation track; reading, pending review): the side the AI's centre line meets a
 * polygon of a node the r0004 map patch ADDS is a named reading, not an assertion. The reading is one-sided: the 76
 * export functions that add the 105 nodes build each with the node constructor `FUN_003343d0` (105 calls), which clears
 * `+0x80` bit 1 (D4:L236898-236899), and none of the patch's eleven stores to `+0x80` sets it (research 334 s3), so
 * `FUN_002eff40` takes the side word 0x20 for it (D4:L195766-195773). What stays open, and the capture that settles it,
 * is research 334 s3's row.
 */

const quad = (path: string, pts: number[], ditype = 2): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(pts),
});
const FLOOR = quad('worldmodel/floor', [-100, 0, 100, 100, 0, 100, 100, 0, -100, -100, 0, -100], 3);
const PATCH = `worldmodel/${R0004_NODE_NAME_PREFIX}0x2e7850`;
function world(wall: WorldPoly) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const polys = [FLOOR, wall];
  return buildGrid(params, [], [], polys, polys.map((p, i) => ({ modelName: p.modelName, path: i === 0 ? 'worldmodel/floor' : PATCH, first: i, count: 1 })));
}

describe("R0004-MOVER row 7 (C86 (3)): a patch node's sides on the AI line are a named reading", () => {
  it("the reading as built: one-sided", () => {
    expect(AI_LINE_PATCH_NODE_SIDES_READING).toBe('one-sided');
  });
  it('a patch node met from its back (facing +x, the hostage on its -x side): no hit, the move whole', () => {
    const w = new Walker(world(quad(PATCH, [5, -10, 10, 5, -10, -10, 5, 30, -10, 5, 30, 10])));
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(w.wallHits()).toEqual([]);
    expect(w.state.x).toBeCloseTo(1, 9);
  });
  it('the same patch node met from its front: the wall is met (the control)', () => {
    const w = new Walker(world(quad(PATCH, [5, -10, -10, 5, -10, 10, 5, 30, 10, 5, 30, -10])));
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(w.wallHits().map((h) => h.poly.path)).toEqual([PATCH]);
    expect(w.state.x).toBeCloseTo(0, 9);
  });
});
