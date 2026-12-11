// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Scene } from 'three';
import {
  buildGrid, DEFAULT_RIFLE, materialTable, segmentHit, surfaceMaterial, type CollisionOwner, type Grid, type GridParams, type WorldPoly,
} from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import type { EffectData } from '../src/effectData';
import { Fire, type FireEvent } from '../src/fire';
import { Hud } from '../src/hud';
import type { LoadedMap } from '../src/loadMap';
import { PlayerLoadout } from '../src/loadout';
import { mountFirearm } from '../src/matchFirearm';
import { Play } from '../src/play';
import { RemotePlayers } from '../src/remotePlayers';
import { WalkMode } from '../src/walk';

/**
 * LATER 2021 (R510 / R515), the cone refusals: the room refused a run of `fire: cone: cone` when the page's `at` stood on a
 * see-through face (on the replays' eight faces INVISIBLE_DI: match `coneRefusalFaces.devdisc.test.ts`) that the room's eye
 * query looks through -- the room moves the aim point to its own hull hit (`ShotCone.aimPoint`) and judges the round about
 * a line tens of degrees off. The page's eye ray took its material table from the map's effects answer alone, so it kept
 * those faces when the answer was null (`./matchFirearm` `setEffects` returned early, after `clearMap` had dropped the
 * table) or its `materials` list empty (`./effectData`: READERC.ZAR's read failing, noted in `missing` only). It now takes
 * the room's own lookup (`surfaceMaterial`, byte 0 the map's `DefaultMaterial`) at `clearMap`, whatever the effects answer.
 *
 * The grid: a third-person eye at (0, 20, 0) looking down -z, the posed muzzle at (8, 13, -6) (the eye about 12 behind
 * and above it -- the parallax that makes a near face matter), a thin see-through panel 30 ahead (z -30) and a STONE
 * wall 150 past it (z -180). The page's aim point is on the wall (the room's), at every mount. The materials are the
 * repository's table's (`materialTable`: `aimPickBlocks` passes INVISIBLE_DI 1, CHAINLINK_FENCE 0.98, GLASS 0.99 and
 * METAL_GRATE_THIN 0.985, none PICKUP).
 */

type V3 = [number, number, number];
const TABLE = materialTable();
const byte = (name: string): number => { const i = TABLE.findIndex((m) => m.name === name); if (i < 2) throw new Error(`no material ${name}`); return i; };
const quad = (points: number[], material: number): WorldPoly =>
  ({ modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype: 2, material, ptcount: 4, cameratype: 0, points: Float32Array.from(points) });
/** A face across x at depth `z`, x -50..50, y 0..50, of `name`. */
const faceAt = (z: number, name: string): WorldPoly => quad([-50, 0, z, 50, 0, z, 50, 50, z, -50, 50, z], byte(name));

function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

const EYE: V3 = [0, 20, 0];
const FAR: V3 = [0, 20, -1000];
const MUZZLE: V3 = [8, 13, -6];
const PANEL_Z = -30, WALL_Z = -180;
const SEE_THROUGH = ['INVISIBLE_DI', 'CHAINLINK_FENCE', 'GLASS', 'METAL_GRATE_THIN'] as const;
const gridWith = (panel: string): Grid => world([faceAt(PANEL_Z, panel), faceAt(WALL_Z, 'STONE')]);

/** One round from the fire, its event's `at` (the claim's aim point). */
function roundAt(fire: Fire): V3 | null {
  const events: FireEvent[] = [];
  fire.subscribe((e) => events.push(e));
  expect(fire.shoot(), 'the round fired').not.toBeNull();
  const round = events.find((e) => e.type === 'round') as Extract<FireEvent, { type: 'round' }> | undefined;
  expect(round, 'a round event').toBeDefined();
  return round!.at ? [round!.at[0]!, round!.at[1]!, round!.at[2]!] : null;
}

/** The match's own firearm (`mountFirearm`, the one `./matchMount` mounts), its walk aiming down the grid when one is given. */
function rig(grid?: Grid) {
  const scene = new Scene();
  const fly = new FlyCamera(document.createElement('canvas'));
  const walk = new WalkMode(fly), play = new Play();
  if (grid) {
    walk.grid = () => grid;
    walk.fireAim = () => ({ eye: [...EYE], far: [...FAR] });
    play.muzzle = () => [...MUZZLE];
  }
  return mountFirearm({
    scene, fly, walk, play, remote: new RemotePlayers(scene), hud: new Hud(), loadouts: new PlayerLoadout(), view: () => null,
    map: () => null, body: () => null, net: () => null, blocked: () => false, refreshFog: () => {},
  });
}
/** Effect data with no effects, its `materials` the given list (byte order: the repository's table by default). */
const data = (materials: string[] = TABLE.map((m) => m.name)): EffectData => ({
  archive: 'T', programs: [], models: [], textures: [], absent: [], materials, defaultMaterial: 0, marks: [], footprints: [],
  ambient: [], sceneNodes: [], hitAnims: [], missing: materials.length ? [] : ['READERC.ZAR: no materials.rdr'],
});
/** What `clearMap` reads of a map; `soil` its `DefaultMaterial` (`GrenadeAssets.defaultMaterial`, the world root's). */
const stubMap = (soil?: string): LoadedMap =>
  ({ reticle: null, hud: null, bulletMark: null, ...(soil !== undefined ? { grenade: { defaultMaterial: soil } } : {}) }) as unknown as LoadedMap;
/** One mount as `place` runs it: `clearMap`, then `setEffects(a.effects ?? null)`. */
const mount = (firearm: ReturnType<typeof rig>, effects: EffectData | null, soil?: string): void => {
  firearm.clearMap(stubMap(soil));
  firearm.setEffects(effects);
};

describe("LATER 2021, the page's eye ray: a round's `at` past a thin see-through panel onto the wall", () => {
  it('the materials are see-through in the repository table (aimPickBlocks false), STONE is not', () => {
    for (const n of SEE_THROUGH) expect([n, TABLE[byte(n)]!.penetration >= 0.98, TABLE[byte(n)]!.pickup]).toEqual([n, true, false]);
    expect(TABLE[byte('STONE')]!.penetration).toBe(0);
  });

  for (const panel of SEE_THROUGH) {
    it(`A1: a bare Fire with the room's lookup -- the round's at is on the wall past the ${panel} panel`, () => {
      const grid = gridWith(panel);
      const fire = new Fire({ grid: () => grid, aim: () => ({ eye: EYE, far: FAR }), muzzle: () => MUZZLE }, DEFAULT_RIFLE, undefined, () => 0.5);
      fire.setMaterials((b) => surfaceMaterial(b ?? 0));
      const at = roundAt(fire);
      expect(at).not.toBeNull();
      expect(at![2]).toBeCloseTo(WALL_Z, 3);
    });

    it(`A2: the match's firearm, a mount with effect data then one whose effects answer is null -- at on the wall past the ${panel} panel`, () => {
      const f = rig(gridWith(panel));
      mount(f, data());
      mount(f, null);
      const at = roundAt(f.fire);
      expect(at).not.toBeNull();
      expect(at![2], "the page's aim point is the room's: past the see-through panel, on the wall").toBeCloseTo(WALL_Z, 3);
    });

    it(`A3: the match's firearm, effect data whose materials list is empty -- at on the wall past the ${panel} panel`, () => {
      const f = rig(gridWith(panel));
      mount(f, data([]));
      const at = roundAt(f.fire);
      expect(at).not.toBeNull();
      expect(at![2], "the page's aim point is the room's: past the see-through panel, on the wall").toBeCloseTo(WALL_Z, 3);
    });
  }
});

/**
 * The same at the filter: `clearMap` and `setEffects` as `place` calls them at each mount (`setWorld` and `setView` between
 * them touch no material table), the eye's aim point read the way `FireCore.ray` finds it -- `segmentHit(grid, eye, eyeEnd,
 * fire.eyeStops())`.
 */
describe("LATER 2021 at a mount: the match firearm's eye ray filter after clearMap and setEffects", () => {
  /** The eye's aim point on the grid by the firearm's eye filter: its z (the panel's -30, the wall's -180). */
  const eyeZ = (firearm: ReturnType<typeof rig>, grid: Grid): number | null => {
    const hit = segmentHit(grid, EYE, [0, 20, -400], firearm.fire.eyeStops());
    return hit ? hit.point[2]! : null;
  };
  const MOUNTS: readonly [string, readonly (EffectData | null)[]][] = [
    ['M1: one mount with effect data', [data()]],
    ['M2: a first mount with effect data, a second whose effects answer is null', [data(), null]],
    ["M2b: the first mount's effects answer null", [null]],
    ['M3: effect data whose materials list is empty', [data([])]],
    ['M4: a second mount with effect data again', [data(), data()]],
  ];
  for (const panel of SEE_THROUGH) {
    for (const [title, answers] of MOUNTS) {
      it(`${title} -- through the ${panel} panel onto the wall`, () => {
        const f = rig();
        for (const a of answers) mount(f, a);
        expect(f.fire.eyeStops()(faceAt(PANEL_Z, panel)), 'the see-through panel is passed, as the room passes it').toBe(false);
        expect(eyeZ(f, gridWith(panel))).toBeCloseTo(WALL_Z, 3);
      });
    }
  }

  it("M5: a byte-0 panel takes the mounted map's own DefaultMaterial, as the room's -- STONE stops the eye, CHAINLINK_FENCE does not", () => {
    const grid = world([{ ...faceAt(PANEL_Z, 'STONE'), material: 0 }, faceAt(WALL_Z, 'STONE')]);
    const f = rig();
    mount(f, null, 'STONE');
    expect(eyeZ(f, grid)).toBeCloseTo(PANEL_Z, 3);
    mount(f, null, 'CHAINLINK_FENCE');
    expect(eyeZ(f, grid)).toBeCloseTo(WALL_Z, 3);
  });
});
