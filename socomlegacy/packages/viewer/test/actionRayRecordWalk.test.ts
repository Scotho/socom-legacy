// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildGrid, materialTable, segmentHits, surfaceMaterial, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { ACTION_RAY_LIST_ORDER_READING, actionRayDetail } from '../src/equipment';
import type { MapAction } from '../src/mapActions';

/**
 * LATER 2002 (the action ray's ordered record walk; reading, pending review): `FUN_005aa6e0` walks the eye query's list
 * once, in its order, keeping two records. A kept hit becomes the ordinary record when it is the first or strictly nearer
 * than it, and then clears the action record only when strictly nearer than the nearest record so far (D:L464165-464169;
 * r0004 `FUN_005b0370` D4:L505228-505232). A looked-through hit on an action node becomes the action record only when
 * strictly nearer than that (D:L464186-464193; D4:L505250-505257). So at one distance the list's order decides: an action
 * met first survives an equal kept hit met after it; an action met after an equal kept hit is refused. The list's own
 * order (`FUN_002d4780`'s node walk) is unread: the port walks `segmentHits`' order (`ACTION_RAY_LIST_ORDER_READING`).
 * Synthetic hull, no game data.
 */

const TABLE = materialTable();
const INVISIBLE = TABLE.findIndex((m) => m.name === 'INVISIBLE_DI');
const METAL_THICK = TABLE.findIndex((m) => m.name === 'METAL_THICK');
const materialOf = (b: number) => surfaceMaterial(b, '');

/** A vertical quad facing +z at `z` (front to an eye at larger z looking -z). */
const quad = (path: string, z: number, material: number): WorldPoly =>
  ({ modelName: 'worldmodel', path, region: 0, ditype: 2, material, ptcount: 4, cameratype: 0,
    points: Float32Array.from([570, 130, z, 610, 130, z, 610, 190, z, 570, 190, z]) });

/** Each group is one collision owner, its polygons in surface order; the owners in the order given. */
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
const order = (grid: Grid): string[] => segmentHits(grid, EYE as [number, number, number], FAR as [number, number, number]).map((h) => h.owner.path);

describe('LATER 2002: the action ray keeps the original\'s ordered record walk (FUN_005aa6e0)', () => {
  it('the list order is the named stand-in: segmentHits\' order', () => {
    expect(ACTION_RAY_LIST_ORDER_READING).toBe('segmentHits');
  });

  it('an action met first survives an equally distant kept hit met after it: the action record is the pick', () => {
    const grid = hull([[quad('worldmodel/switch1', Z, INVISIBLE)], [quad('worldmodel/wall', Z, METAL_THICK)]]);
    expect(order(grid)).toEqual(['worldmodel/switch1', 'worldmodel/wall']);
    const d = actionRayDetail(grid, EYE, FAR, SWITCH, materialOf);
    expect(d.why).toBe('action');
    expect(d.pick?.path).toBe('worldmodel/switch1');
    expect(d.actionPath).toBe('worldmodel/switch1');
    expect(d.opaquePath).toBe('worldmodel/wall');
    expect(d.opaque?.path).toBe('worldmodel/wall');
  });

  it('an action met after an equally distant kept hit is refused: the kept hit is the pick (tied)', () => {
    const grid = hull([[quad('worldmodel/wall', Z, METAL_THICK)], [quad('worldmodel/switch1', Z, INVISIBLE)]]);
    expect(order(grid)).toEqual(['worldmodel/wall', 'worldmodel/switch1']);
    const d = actionRayDetail(grid, EYE, FAR, SWITCH, materialOf);
    expect(d.why).toBe('tied');
    expect(d.pick?.path).toBe('worldmodel/wall');
    expect(d.opaquePath).toBe('worldmodel/wall');
  });

  it('a strictly nearer kept hit refuses an action behind it; a strictly nearer action is the record', () => {
    const behind = hull([[quad('worldmodel/switch1', Z, INVISIBLE)], [quad('worldmodel/wall', Z + 1, METAL_THICK)]]);
    expect(actionRayDetail(behind, EYE, FAR, SWITCH, materialOf).why).toBe('behind');
    const nearer = hull([[quad('worldmodel/wall', Z, METAL_THICK)], [quad('worldmodel/switch1', Z + 1, INVISIBLE)]]);
    expect(actionRayDetail(nearer, EYE, FAR, SWITCH, materialOf).pick?.path).toBe('worldmodel/switch1');
  });
});
