// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGrid, materialTable, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { DoorSet, doorInReach, pickDoor, type DoorSpec } from '../src/doors';
import { simMapFromBytes } from '../src/simMap';
import { WorldState } from '../src/worldState';

/**
 * LATER 2002 (DOOR-PICK-LOOK-THROUGH; issue #1018; research 92 section 4 "Pick", research 199 section 6): the door pick
 * looks through what the reticle's pick looks through. `FUN_005aa6e0` (r0001 D:L464145-464153; r0004 `FUN_005b0370`
 * D4:L505212-505214) keeps a hit unless its material is VOLUMETRIC, LIQUID or of PENETRATION >= 0.98 without PICKUP
 * (`aimPickBlocks`); the nearest kept hit is the ordinary record (D:L464162-464169, D:L464271-464290), and a hit not kept
 * whose node names an action is the action record when strictly nearer than every record met before it in the list; a
 * kept hit at exactly its distance met after it does not clear it (the clear is a strict `<`) (D:L464165-464168,
 * D:L464171-464194, D:L464304-464313; D4:L505228-505258, D4:L505354-505376). The list is the eye query's
 * (`FUN_002d2890`: front faces, a model's first in surface order, no VOLUMETRIC surface) -- `actionRayDetail`'s. `FUN_005aa240` takes the action record's node, else the
 * ordinary record's (D:L463856-463859; D4:L504917-504919), and its point for the reach (D:L463884-463887;
 * D4:L504945-504947). Reading, pending review.
 */

const TICK = 1 / 60;

// ---- Desert Glory (MP6): the jail cell door, open, seen from inside the cell through the bars ------------------------

const MP6 = fixture('RUN/MP6.ZDB');

/**
 * Inside the cell (the hostages stand at x 1750-1770: research 190 row 5), looking west along z 1212 at the bar line:
 * the bars `okhostagerescue` / `nohostagerescue` stand at x 1731.2 and 1734.0 for z 1178.5-1218.5 (research 199 section
 * 6), and the open leaf lies along them, south of the doorway, x 1730.3-1733.3, z 1205.5-1218.4 (read off the port's
 * swing below; which way the ORIGINAL's leaf swings is not determined -- no capture). The eye is 4 u above the feet, 15
 * u behind them along the view, as a third-person eye stands; the feet are 13 u from the leaf, inside its range 30.
 */
const EYE = [1760, 64, 1212];
const FAR = [1660, 64, 1212];
const FEET = [1745, 50, 1212];

/** MP6 with `cdoor1` run open; `call` wired to the world (the room's `DOOR_CALL_READING` path) or not. */
function openCell(wired: boolean): { doors: DoorSet; grid: Grid; world: WorldState } {
  const map = simMapFromBytes(MP6!, 'RUN/MP6.ZDB');
  const world = new WorldState(map.meta!, map.ground, map.grid);
  const doors = new DoorSet(map.doors ?? [], map.ground, wired ? { call: (d, anim) => { world.doorCall(d, anim); } } : {});
  expect(doors.specs.map((d) => d.node)).toEqual(['cdoor1']);
  expect(doors.use(0, FEET)).toBe(true);
  for (let k = 0; k < 10 / TICK && doors.state(0).busy; k++) doors.step(TICK);
  expect(doors.state(0).open).toBe(true);
  return { doors, grid: map.grid, world };
}

describe.skipIf(!MP6)(`LATER 2002: MP6's cell door, open, picked from inside the cell through the bars${MP6 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('okforhostages run (the bars INVISIBLE_DI): the pick looks through the bars onto the open leaf -- the door is picked', () => {
    const { doors, grid, world } = openCell(true);
    expect(world.isActive('worldmodel/nohostagerescue')).toBe(false);   // METAL_GRATE off
    expect(world.isActive('worldmodel/okhostagerescue')).toBe(true);    // INVISIBLE_DI on
    expect(pickDoor(doors, grid, EYE, FAR, FEET)).toBe(0);
    // The room's own check of the same press (`Room.useDoor` -> `doorInReach`): taken.
    expect(doorInReach(doors, 0, FEET)).toBe(true);
  });

  it('the same view with the METAL_GRATE bars standing (no call run): the bars block the pick, as the original\'s (penetration 0.4)', () => {
    const { doors, grid, world } = openCell(false);
    expect(world.isActive('worldmodel/nohostagerescue')).toBe(true);
    expect(pickDoor(doors, grid, EYE, FAR, FEET)).toBeNull();
  });
});

// ---- a synthetic hull: the rule alone ---------------------------------------------------------------------------------

const PIN = JSON.parse(readFileSync(new URL('./golden/doors.json', import.meta.url), 'utf8')) as { MP2: DoorSpec[] };
const BDOOR = PIN.MP2.findIndex((d) => d.node === 'bdoor_4');
const LEAF_Z = 1117;
/** Material bytes (`BUILTIN_MATERIALS` then `SOILS`): 3 INVISIBLE_DI (pen. 1), 9 GLASS (0.99), 25 METAL_THICK (0), 28 METAL_GRATE (0.4), 33 ITEM (1, PICKUP). */
const quad = (path: string, z: number, material: number, cameratype = 0, ditype = 2): WorldPoly =>
  ({ modelName: 'worldmodel', path, region: 0, ditype, material, ptcount: 4, cameratype, points: Float32Array.from([570, 130, z, 610, 130, z, 610, 190, z, 570, 190, z]) });
/** A wall: units ahead of the leaf (toward the eye), its material, and optionally its owner path, `m_cameratype` and `m_ditype`. */
type Wall = [number, number] | [number, number, string, number?, number?];
function hull(leafMaterial: number, walls: Wall[], leafCameratype = 0): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: 400, originZ: 900 };
  const polys = [
    quad(`${PIN.MP2[BDOOR]!.path}=door/slab`, LEAF_Z, leafMaterial, leafCameratype),
    ...walls.map(([ahead, m, path, cam, di], i) => quad(path ?? `worldmodel/wall${i}`, LEAF_Z + ahead, m, cam ?? 0, di ?? 2)),
  ];
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: p.path, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}
const S_EYE = [588, 157, LEAF_Z + 32];
const S_FAR = [588, 157, LEAF_Z + 32 - 128];
const S_FEET = [588, 142, LEAF_Z + 23];

describe('LATER 2002: the door pick keeps only what the reticle pick keeps (synthetic hull)', () => {
  it('a looked-through surface in front of the leaf (INVISIBLE_DI, GLASS) is passed: the door is picked', () => {
    const doors = new DoorSet(PIN.MP2, null);
    expect(pickDoor(doors, hull(25, [[5, 3]]), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
    expect(pickDoor(doors, hull(25, [[5, 9]]), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
    expect(pickDoor(doors, hull(25, [[5, 3], [8, 9]]), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
  });

  it('UNCHANGED: a kept surface in front of the leaf blocks it -- METAL_THICK, METAL_GRATE, and ITEM (penetration 1 but PICKUP)', () => {
    const doors = new DoorSet(PIN.MP2, null);
    expect(pickDoor(doors, hull(25, [[5, 25]]), S_EYE, S_FAR, S_FEET)).toBeNull();
    expect(pickDoor(doors, hull(25, [[5, 28]]), S_EYE, S_FAR, S_FEET)).toBeNull();
    expect(pickDoor(doors, hull(25, [[5, 33]]), S_EYE, S_FAR, S_FEET)).toBeNull();
    // A looked-through surface in front of the kept one changes nothing: the kept one still blocks.
    expect(pickDoor(doors, hull(25, [[5, 25], [8, 3]]), S_EYE, S_FAR, S_FEET)).toBeNull();
    // Nothing in front: picked, as before.
    expect(pickDoor(doors, hull(25, []), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
  });

  it('a looked-through leaf (the action record) is picked in front of a kept wall, and not behind it', () => {
    const doors = new DoorSet(PIN.MP2, null);
    expect(pickDoor(doors, hull(3, [[-5, 25]]), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);   // the wall 5 u behind the leaf
    expect(pickDoor(doors, hull(3, [[5, 25]]), S_EYE, S_FAR, S_FEET)).toBeNull();     // the wall 5 u in front of it
    expect(pickDoor(doors, hull(3, []), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);           // nothing kept on the ray at all
  });
});

// ---- the LATER 2002 review (Codex 1-4, Fable F1-F4): the action record as `FUN_005aa6e0` takes it ----------------------

describe('LATER 2002 review: the action record is strictly nearer, of any action, on the eye query (FUN_005aa6e0)', () => {
  it('Codex 1 / F1: a looked-through leaf 0.03 u BEHIND a kept wall is not the action record (strict <, D:L464190-464192)', () => {
    const doors = new DoorSet(PIN.MP2, null);
    expect(pickDoor(doors, hull(3, [[0.03, 25]]), S_EYE, S_FAR, S_FEET)).toBeNull();
    // Codex's own case: a pane, then a kept wall, then the looked-through leaf 0.03 behind that wall.
    expect(pickDoor(doors, hull(3, [[5, 9], [0.03, 25]]), S_EYE, S_FAR, S_FEET)).toBeNull();
    // 0.03 u in FRONT of the wall it is strictly nearer: picked.
    expect(pickDoor(doors, hull(3, [[-0.03, 25]]), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
  });

  it('Codex 2 / F4: a looked-through NON-door action surface in front of the door is the action record -- no door', () => {
    const doors = new DoorSet(PIN.MP2, null);
    const actions = [{ path: 'worldmodel/switch1' }];
    // The switch's pane (INVISIBLE_DI) 5 u in front of a looked-through leaf, and of a kept one: the switch wins, no door.
    expect(pickDoor(doors, hull(3, [[5, 3, 'worldmodel/switch1']]), S_EYE, S_FAR, S_FEET, actions)).toBeNull();
    expect(pickDoor(doors, hull(25, [[5, 3, 'worldmodel/switch1']]), S_EYE, S_FAR, S_FEET, actions)).toBeNull();
    // Behind the leaf it does not compete: a kept leaf blocks it, a looked-through leaf is strictly nearer.
    expect(pickDoor(doors, hull(25, [[-5, 3, 'worldmodel/switch1']]), S_EYE, S_FAR, S_FEET, actions)).toBe(BDOOR);
    expect(pickDoor(doors, hull(3, [[-5, 3, 'worldmodel/switch1']]), S_EYE, S_FAR, S_FEET, actions)).toBe(BDOOR);
    // The same pane on a node that is no action: passed, the door picked.
    expect(pickDoor(doors, hull(3, [[5, 3, 'worldmodel/pane']]), S_EYE, S_FAR, S_FEET, actions)).toBe(BDOOR);
  });

  it('Codex 3 / F3: the eye query admits a bit-18-alone surface as passed, and skips bit 19 and a surface without the side bit', () => {
    const doors = new DoorSet(PIN.MP2, null);
    // The leaf `m_cameratype` 1 (bit 18 alone): admitted, not kept (D:L464148), on the door's node -- the action record
    // in front of a kept wall 5 u behind it.
    expect(pickDoor(doors, hull(25, [[-5, 25]], 1), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
    // A kept wall in front with bit 19 (`m_cameratype` 2 or 3): the eye query skips it (D:L174846-174862).
    expect(pickDoor(doors, hull(25, [[5, 25, 'worldmodel/cam2', 2]]), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
    expect(pickDoor(doors, hull(25, [[5, 25, 'worldmodel/cam3', 3]]), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
    // A kept wall in front without the side bit (`m_ditype` 1): not admitted (D:L174845).
    expect(pickDoor(doors, hull(25, [[5, 25, 'worldmodel/floor', 0, 1]]), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
    // A kept wall in front with bit 18 alone: admitted but not kept -- passed, and no action: the door picked.
    expect(pickDoor(doors, hull(25, [[5, 25, 'worldmodel/cam1', 1]]), S_EYE, S_FAR, S_FEET)).toBe(BDOOR);
  });

  it("a VOLUMETRIC surface on a switch in front of the leaf is not in the eye query's list: the door is picked (D:L174855-174862)", () => {
    const doors = new DoorSet(PIN.MP2, null);
    const actions = [{ path: 'worldmodel/switch1' }];
    const vol = materialTable().findIndex((m) => m.name === 'BUSH_VOL');
    expect(materialTable()[vol]!.volumetric).toBe(true);
    // `FUN_002d2890` (r0004 `FUN_002ef7a0` D4:L195346-195353) drops it before `FUN_005aa6e0` walks: never the action record.
    expect(pickDoor(doors, hull(25, [[5, vol, 'worldmodel/switch1']]), S_EYE, S_FAR, S_FEET, actions)).toBe(BDOOR);
    expect(pickDoor(doors, hull(3, [[5, vol, 'worldmodel/switch1']]), S_EYE, S_FAR, S_FEET, actions)).toBe(BDOOR);
  });
});
