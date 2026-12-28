import { describe, expect, it } from 'vitest';
import { buildGrid, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { spreadSlots } from '../src/forgeSimMap';

/**
 * L208 (the second delta review's F3; LATER 1419): `spreadSlots` copies a start slot to new places; a copy at a new
 * position is no longer over its source's cell, so it drops `cellY` and the room seeds it at its own y + 1. A
 * product-track adaptation (FG-37, the Forge's spread above 16 seats; no original).
 */
const floor = (): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, appflags: 0,
  points: Float32Array.from([-2000, 0, -2000, -2000, 0, 2000, 2000, 0, 2000, 2000, 0, -2000]),
});
describe('L208: a spread copy of a start slot drops its source cell y', () => {
  it('spreadSlots: every added copy has no cellY; the source keeps it', () => {
    const polys = [floor()];
    const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 400, cellsX: 10, cellsZ: 10, originX: -2000, originZ: -2000 };
    const grid = buildGrid(params, [], [], polys, [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1 }]);
    const base = { side: 0, index: 0, position: [0, 0, 0], onFloor: true, step: 0, facing: [0, -1], loc: { map: 0, x: 0, z: 0 }, cellY: -0.5 } as SpawnSlot;
    const { slots } = spreadSlots([base], 3, grid);
    expect(slots.length, 'spread to three').toBe(3);
    expect(slots[0]!.cellY, 'the source keeps it').toBe(-0.5);
    for (const s of slots.slice(1)) expect(s.cellY, `the copy at ${s.position.map((v) => v.toFixed(1)).join(', ')}`).toBeUndefined();
  });
});
