// @vitest-environment jsdom
/**
 * LATER 2021, the Lite (Xbox prototype) page: the aim point a round's `fire` event names (`at`) is the room's own. The
 * eye's aim ray looks through a VOLUMETRIC, LIQUID or `PENETRATION` >= 0.98 non-PICKUP surface (`aimPickBlocks`,
 * `FUN_005aa6e0` D:L464148-464153; research 84 s19). The room reads the polygon's material byte from the repository's
 * table, byte 0 the map's `DefaultMaterial` (`surfaceMaterial`). `prototypeCombat` made its `FireCore` without a table
 * (`setMaterials`), so every surface stopped its eye ray: the page named a point on an INVISIBLE_DI rail the room looks
 * through, and the room refused the round.
 *
 * The rig: the page's own firearm (`prototypeCombat`) and its own transport (`FirearmWire`), a stand-in client keeping
 * what is sent. The trigger is pulled and the kit stepped until a round leaves. The eye at (0, 20, 0) looks down -z, the
 * muzzle is at (8, 13, -6), a panel stands at z -30 and a STONE wall at z -180.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  aimPickBlocks, buildGrid, GAME_FRAME_DT, materialTable, type CollisionOwner, type Grid, type GridParams, type WorldPoly,
} from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { BAKED_LOADOUT } from '../src/loadout';
import type { NetClient } from '../src/net/client';
import type { FirearmWireClient } from '../src/net/firearmWire';
import type { ClientEvent } from '../src/net/protocol';
import { Play } from '../src/play';
import { WalkMode } from '../src/walk';
import { prototypeCombat } from '../src/xboxPrototype/combatRuntime';
import type { WalkingMap } from '../src/xboxPrototype/runtimeAssets';

const TABLE = materialTable();
const byteOf = (name: string): number => {
  const i = TABLE.findIndex((m) => m.name === name);
  if (i < 0) throw new Error(`no material ${name}`);
  return i;
};
const PANEL_Z = -30, WALL_Z = -180;
const SEE_THROUGH = ['CHAINLINK_FENCE', 'GLASS', 'METAL_GRATE_THIN', 'INVISIBLE_DI'] as const;

const disposers: (() => void)[] = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); vi.restoreAllMocks(); });

/** A face across x at depth `z`, x -50..50, y 0..50, of material byte `material`. */
const faceAt = (z: number, material: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype: 2, material, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-50, 0, z, 50, 0, z, 50, 50, z, -50, 50, z]),
});

/** The wall, and before it a panel of material byte `panel` (null: none). */
function gridWith(panel: number | null): Grid {
  const polys = [...(panel === null ? [] : [faceAt(PANEL_Z, panel)]), faceAt(WALL_Z, byteOf('STONE'))];
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

/** The `at` of the first `fire` event the page sends, its trigger held; `defaultMaterial` the map's own. */
function sentAt(panel: number | null, defaultMaterial = 'STONE'): [number, number, number] | undefined {
  const fly = new FlyCamera(document.createElement('canvas')), walk = new WalkMode(fly), play = new Play();
  const map = { origin: [0, 0, 0], metersPerUnit: 0.1, camera: { hfov: 0.5, vfov: 0.4, mid: 640 }, defaultMaterial } as unknown as WalkingMap;
  vi.spyOn(walk, 'mode').mockReturnValue('walk');
  vi.spyOn(walk, 'fireAim').mockReturnValue({ eye: [0, 20, 0], far: [0, 20, -1000] });
  vi.spyOn(walk, 'grid').mockReturnValue(gridWith(panel));
  vi.spyOn(play, 'muzzle').mockReturnValue([8, 13, -6]);
  const stats = play.weaponStats.bind(play);
  vi.spyOn(play, 'weaponStats').mockImplementation(() => { const s = stats(); return { ...s, raise: { ...s.raise, weight: 1 } }; });
  const sent: ClientEvent[] = [];
  let seq = 50;
  const client: FirearmWireClient = {
    state: 'open', lastSeq: () => seq, awaitingResume: () => false, viewTick: () => 100, shownTick: () => 98,
    send: (event) => { sent.push(event); },
  };
  const combat = prototypeCombat({ map, fly, walk, play, loadout: () => BAKED_LOADOUT, client: () => client as unknown as NetClient,
    enabled: () => true, online: true, event() {} });
  disposers.push(() => { combat.dispose(); fly.dispose(); });
  const fires = () => sent.filter((e): e is Extract<ClientEvent, { type: 'fire' }> => e.type === 'fire');
  combat.trigger(true);
  for (let frame = 0; frame < 10 && fires().length === 0; frame++) {
    combat.beforeMove();
    seq += 2;                                            // the frame's commands, sent by the move
    combat.fireFrame(GAME_FRAME_DT);
  }
  combat.trigger(false);
  expect(fires().length, 'one round left and was sent').toBe(1);
  return fires()[0]!.at;
}

/** The aim point is on the bare look's line, at depth `z`. */
function expectAt(at: [number, number, number] | undefined, z: number): void {
  expect(at, 'the round names its aim point').toBeDefined();
  expect(at![0]).toBeCloseTo(0, 3);
  expect(at![1]).toBeCloseTo(20, 3);
  expect(at![2]).toBeCloseTo(z, 3);
}

describe("LATER 2021, the Lite page's eye ray: a sent round's `at` is the room's aim point", () => {
  for (const panel of SEE_THROUGH) {
    it(`looks through a ${panel} panel onto the wall`, () => {
      expect(aimPickBlocks(TABLE[byteOf(panel)]!), 'the table says the eye looks through it').toBe(false);
      expectAt(sentAt(byteOf(panel)), WALL_Z);
    });
  }

  it("a byte-0 panel takes the map's own DefaultMaterial: CHAINLINK_FENCE is looked through", () => {
    expectAt(sentAt(0, 'CHAINLINK_FENCE'), WALL_Z);
  });

  it("control: a byte-0 panel on a map whose DefaultMaterial is STONE stops the aim", () => {
    expectAt(sentAt(0, 'STONE'), PANEL_Z);
  });

  it('control: a STONE panel stops the aim', () => {
    expectAt(sentAt(byteOf('STONE')), PANEL_Z);
  });

  it('control: with no panel the aim is on the wall', () => {
    expectAt(sentAt(null), WALL_Z);
  });
});
