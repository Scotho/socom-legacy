// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { DoorPage, type DoorPageDeps } from '../src/doorPage';
import type { DoorSpec } from '../src/doors';

/**
 * LATER 2002's review, Codex 2 on the page (research 92 section 4 "Pick"): `FUN_005aa6e0` takes a hit not kept on ANY
 * action's node as its action record when strictly nearer than the nearest record so far (r0001 D:L464171-464194; r0004
 * `FUN_005b0370` D4:L505234-505258), and `FUN_005aa240` takes that record's node (D:L463856-463859; D4:L504917-504919) --
 * a switch's looked-through pane in front of a door is no door's. `pickDoor` takes the map's actions (`MapAction` paths,
 * `./mapMeta` `MapMeta.actions`); the page hands them over with the map (`DoorPage.setMap`), and `target()` passes them.
 * Reading, pending review.
 */

const PIN = JSON.parse(readFileSync(new URL('./golden/doors.json', import.meta.url), 'utf8')) as { MP2: DoorSpec[] };
const BDOOR = PIN.MP2.findIndex((d) => d.node === 'bdoor_4');
const LEAF_Z = 1117;
/** Material bytes: 3 INVISIBLE_DI (penetration 1, not kept), 25 METAL_THICK (kept). */
const quad = (path: string, z: number, material: number): WorldPoly =>
  ({ modelName: 'worldmodel', path, region: 0, ditype: 2, material, ptcount: 4, cameratype: 0, points: Float32Array.from([570, 130, z, 610, 130, z, 610, 190, z, 570, 190, z]) });
/** The leaf (`bdoor_4`'s node) and one pane `ahead` units in front of it toward the eye, on `path`. */
function hull(leafMaterial: number, ahead: number, path: string): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: 400, originZ: 900 };
  const polys = [quad(`${PIN.MP2[BDOOR]!.path}=door/slab`, LEAF_Z, leafMaterial), quad(path, LEAF_Z + ahead, 3)];
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: p.path, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

function page(grid: Grid): DoorPage {
  return new DoorPage({
    grid: () => grid, feet: () => [588, 142, LEAF_Z + 23], aim: () => ({ eye: [588, 157, LEAF_Z + 32], far: [588, 157, LEAF_Z + 32 - 128] }),
    sound: () => {}, move: () => {}, net: () => null,
  } as DoorPageDeps);
}

describe("LATER 2002 review, Codex 2: the page's door pick counts the map's actions (DoorPage.setMap -> target -> pickDoor)", () => {
  it("a looked-through switch pane in front of the door: target() is null when the map's actions name the switch", () => {
    for (const leaf of [3, 25]) {                                       // a looked-through leaf and a kept one
      const p = page(hull(leaf, 5, 'worldmodel/switch1'));
      p.setMap(PIN.MP2, undefined, undefined, [{ path: 'worldmodel/switch1' }]);
      expect(p.target()).toBeNull();
    }
  });

  it('UNCHANGED: the same pane on a node no action names, or with no actions handed over, passes -- the door is the target', () => {
    const p = page(hull(25, 5, 'worldmodel/switch1'));
    p.setMap(PIN.MP2, undefined, undefined, [{ path: 'worldmodel/other' }]);
    expect(p.target()).toBe(BDOOR);
    p.setMap(PIN.MP2, undefined);
    expect(p.target()).toBe(BDOOR);
  });
});
