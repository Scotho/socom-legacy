// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildGrid, materialTable, surfaceMaterial, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { actionRayDetail } from '../src/equipment';
import type { MapAction } from '../src/mapActions';

/**
 * LATER 2002 (the door pick on the action ray; reading, pending review): the eye query drops a VOLUMETRIC surface before
 * the list `FUN_005aa6e0` walks. `FUN_002d2890` with `DAT_0044d758` 1 (the eye's, set around its call, D:L464117,
 * D:L464125) takes the polygon's material byte straight into the engine's table (a byte past its end read as 0) and
 * skips the surface when the entry's `+0x3c` bit 0 is set (D:L174855-174862; r0004 `FUN_002ef7a0` D4:L195346-195353) --
 * before the front-face test and the model's first-face stop (D:L174865-174890; D4:L195356-195381). So a VOLUMETRIC
 * surface is never a record: not an action record on an action's node, and not a model's first face, which would hide
 * the model's later faces. Synthetic hull, no game data.
 */

const TABLE = materialTable();
const VOL = TABLE.findIndex((m) => m.name === 'BUSH_VOL');
const METAL_THICK = TABLE.findIndex((m) => m.name === 'METAL_THICK');
const materialOf = (b: number) => surfaceMaterial(b, '');

/** A vertical quad facing +z at `z` (front to an eye at larger z looking -z). */
const quad = (path: string, z: number, material: number): WorldPoly =>
  ({ modelName: 'worldmodel', path, region: 0, ditype: 2, material, ptcount: 4, cameratype: 0,
    points: Float32Array.from([570, 130, z, 610, 130, z, 610, 190, z, 570, 190, z]) });

/** Each group is one collision owner, its polygons in surface order. */
function hull(groups: WorldPoly[][]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: 400, originZ: 900 };
  const polys = groups.flat();
  let first = 0;
  const owners: CollisionOwner[] = groups.map((g) => {
    const o = { modelName: g[0]!.modelName, path: g[0]!.path, first, count: g.length };
    first += g.length;
    return o;
  });
  return buildGrid(params, [], [], polys, owners);
}

const Z = 1117;
const EYE = [588, 157, Z + 32];
const FAR = [588, 157, Z + 32 - 128];
const SWITCH = [{ path: 'worldmodel/switch1' }] as unknown as MapAction[];

describe('LATER 2002: the eye query drops VOLUMETRIC surfaces before the action ray walks its list (FUN_002d2890)', () => {
  it('the material bytes are what the test means', () => {
    expect(VOL).toBeGreaterThan(1);
    expect(TABLE[VOL]!.volumetric).toBe(true);
    expect(TABLE[METAL_THICK]!.volumetric).toBe(false);
  });

  it('a VOLUMETRIC surface on an action node in front of a kept wall is not the action record: the wall is the pick', () => {
    const grid = hull([[quad('worldmodel/switch1', Z + 5, VOL)], [quad('worldmodel/wall', Z, METAL_THICK)]]);
    const d = actionRayDetail(grid, EYE, FAR, SWITCH, materialOf);
    expect(d.actionPath).toBeNull();
    expect(d.why).toBe('opaque');
    expect(d.pick?.path).toBe('worldmodel/wall');
  });

  it('a VOLUMETRIC first face of a model does not hide the model\'s later kept face: that face is the opaque record', () => {
    const grid = hull([[quad('worldmodel/hedge', Z + 5, VOL), quad('worldmodel/hedge', Z, METAL_THICK)]]);
    const d = actionRayDetail(grid, EYE, FAR, [], materialOf);
    expect(d.opaquePath).toBe('worldmodel/hedge');
    expect(d.pick?.point[2]).toBeCloseTo(Z, 3);
  });

  it('UNCHANGED: a non-VOLUMETRIC looked-through surface on an action node is still the action record (INVISIBLE_DI)', () => {
    const invisible = TABLE.findIndex((m) => m.name === 'INVISIBLE_DI');
    const grid = hull([[quad('worldmodel/switch1', Z + 5, invisible)], [quad('worldmodel/wall', Z, METAL_THICK)]]);
    const d = actionRayDetail(grid, EYE, FAR, SWITCH, materialOf);
    expect(d.why).toBe('action');
    expect(d.pick?.path).toBe('worldmodel/switch1');
  });
});
