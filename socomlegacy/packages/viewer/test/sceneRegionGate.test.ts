// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import { DEFAULT_GRID_PARAMS } from '@s2u/scene';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';
import type { TextureFlags } from '../src/materialSpec';
import { chainFlags } from '../src/mapMeta';
import { nodeZone, nodeZoneGated, RegionCull, sceneChainDrawn, sceneNodeDrawn } from '../src/regionCull';
import { simMapFromBytes } from '../src/simMap';
import { buildWorld, type WorldView } from '../src/world';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';

/**
 * SCENE-REGION-GATE (research 436 s10; reading, pending review): the scene walk's region gate on a node, transcribed.
 * r0001: the walk draws a node whose flag word (node+0x5c) has bit 31 (+0x5f bit 7) only when `FUN_00290b80`
 * (D:L137103-137118) finds `1 << (bits 13-17 of that word)` in the camera's mask +0x2a8, or the switch `DAT_003de208`
 * is 0 -- the grid walk's atom (`FUN_0033b110` D:L237264-237269) and every node under it (`FUN_003389c0`
 * D:L236069-236073, which walks its children itself, D:L236209-236221): a node the gate refuses takes its subtree with
 * it. The flag words below are MP81's own, read off the disc by `sceneRegionGate.devdisc.test.ts`.
 */
const SKY_FOLLOW = 0x80804051;     // MP81 `worldmodel/sky_follow`: zone 2, the test enabled
const SKY_MODEL = 0x80800051;      // its realised model's root: zone 0, enabled
const SKYPLANE = 0x82040051;       // `skyplane`: zone 0, enabled
const PIT = 0x3a, BAY = 0x1a, ROOF = 0x1e;   // MP81's floors' region words: the drydock pit, the hook-3 bay, the roof

describe('SCENE-REGION-GATE: the rule', () => {
  it('reads the zone index off bits 13-17 and the enable off bit 31', () => {
    expect(nodeZone(SKY_FOLLOW)).toBe(2);
    expect(nodeZone(0x80802051)).toBe(1);
    expect(nodeZone(SKYPLANE)).toBe(0);
    expect(nodeZone(0x8003e051)).toBe(31);
    expect(nodeZoneGated(SKY_FOLLOW)).toBe(true);
    expect(nodeZoneGated(0x00804051)).toBe(false);
  });

  it('draws an enabled node only when the camera\'s mask holds its zone\'s bit', () => {
    expect(sceneNodeDrawn(SKY_FOLLOW, PIT | 1)).toBe(false);
    expect(sceneNodeDrawn(SKY_FOLLOW, BAY | 1)).toBe(false);
    expect(sceneNodeDrawn(SKY_FOLLOW, ROOF | 1)).toBe(true);
    expect(sceneNodeDrawn(SKY_FOLLOW, 1)).toBe(false);            // a fresh camera's mask (`FUN_00293a80` D:L138757)
    expect(sceneNodeDrawn(SKY_FOLLOW, 0xffffffff)).toBe(true);    // a spectator's eye word: every bit
    expect(sceneNodeDrawn(SKY_FOLLOW, 4)).toBe(true);
  });

  it('draws a node of zone 0 under every mask the camera can hold (bit 0 is always in it)', () => {
    for (const mask of [1, PIT | 1, ROOF | 1, 0xffffffff]) {
      expect(sceneNodeDrawn(SKY_MODEL, mask)).toBe(true);
      expect(sceneNodeDrawn(SKYPLANE, mask)).toBe(true);
    }
  });

  it('draws a node whose enable bit is clear untested, whatever its zone', () => {
    expect(sceneNodeDrawn(0x00804051, 1)).toBe(true);
    expect(sceneNodeDrawn(0x0003e051, 1)).toBe(true);
  });

  it('draws every node while the switch is 0 (`DAT_003de208`)', () => {
    expect(sceneNodeDrawn(SKY_FOLLOW, 1, 0)).toBe(true);
    expect(sceneNodeDrawn(SKY_FOLLOW, PIT | 1, 0)).toBe(true);
  });

  it('holds zone 31 in an unsigned mask', () => {
    expect(sceneNodeDrawn(0x8003e051, 0x80000000)).toBe(true);
    expect(sceneNodeDrawn(0x8003e051, 0x7fffffff)).toBe(false);
    expect(sceneNodeDrawn(0x8003e051, -1)).toBe(true);
  });

  it('a chain is drawn when every node of it is: the walk reaches a node through its ancestors', () => {
    const chain = [SKY_FOLLOW, SKY_MODEL, SKYPLANE];
    expect(sceneChainDrawn(chain, PIT | 1)).toBe(false);
    expect(sceneChainDrawn(chain, ROOF | 1)).toBe(true);
    expect(sceneChainDrawn([SKY_MODEL, SKYPLANE], 1)).toBe(true);
    expect(sceneChainDrawn([], 1)).toBe(true);
    // two zones on the way down: both bits asked
    expect(sceneChainDrawn([0x80802051, SKY_FOLLOW], 0b0101)).toBe(false);
    expect(sceneChainDrawn([0x80802051, SKY_FOLLOW], 0b0111)).toBe(true);
  });

  it('no mask framed (null) draws every chain: a page that frames no camera mask gates nothing', () => {
    expect(sceneChainDrawn([SKY_FOLLOW, SKY_MODEL, SKYPLANE], null)).toBe(true);
  });
});

describe('SCENE-REGION-GATE: the mask is the region cull\'s own (`RegionCull.mask`, the camera\'s +0x2a8)', () => {
  const chain = [SKY_FOLLOW, SKY_MODEL, SKYPLANE];
  it('a body on the pit\'s floor: the sky is not drawn; on the roof: drawn', () => {
    const cull = new RegionCull();
    cull.viewFloor(PIT);
    expect(cull.mask >>> 0).toBe(0x3b);
    expect(sceneChainDrawn(chain, cull.mask)).toBe(false);
    cull.viewFloor(ROOF);
    expect(cull.mask >>> 0).toBe(0x1f);
    expect(sceneChainDrawn(chain, cull.mask)).toBe(true);
  });
  it('a floor of region 0 writes nothing: the mask stays the last floor\'s (`FUN_00290bd0` D:L137123-137131)', () => {
    const cull = new RegionCull();
    cull.viewFloor(ROOF);
    cull.viewFloor(0);
    expect(sceneChainDrawn(chain, cull.mask)).toBe(true);
  });
  it('the eye\'s floor adds its word: a body in the pit under an eye over a roof floor draws the sky', () => {
    const cull = new RegionCull();
    cull.viewFloor(PIT);
    cull.eye(ROOF, false);
    expect(sceneChainDrawn(chain, cull.mask)).toBe(true);
  });
  it('a spectator\'s eye holds every bit; a fresh camera holds bit 0 alone', () => {
    const cull = new RegionCull();
    expect(sceneChainDrawn(chain, cull.mask)).toBe(false);
    cull.eye(PIT, true);
    expect(sceneChainDrawn(chain, cull.mask)).toBe(true);
  });
});

describe('SCENE-REGION-GATE: a held node\'s chain (`mapMeta` `chainFlags`, `MapMeta.motion.regionGated`)', () => {
  const at = new Map<string, number>([
    ['worldmodel', 0x80000051], ['worldmodel/sky_follow', SKY_FOLLOW], ['worldmodel/sky_follow=sky_follow', SKY_MODEL],
    ['worldmodel/sky_follow=sky_follow/skyplane', SKYPLANE], ['worldmodel/sky', 0x80800c71],
  ]);
  it('is the flag words from the world\'s root down, through a child (`/`) and a realised prototype (`=`)', () => {
    expect(chainFlags('worldmodel/sky_follow=sky_follow/skyplane', at)).toEqual([0x80000051, SKY_FOLLOW, SKY_MODEL, SKYPLANE]);
    expect(chainFlags('worldmodel/sky_follow', at)).toEqual([0x80000051, SKY_FOLLOW]);
  });
  it('takes a node of the walk only: a prefix that is no node (a library root the own graph does not hold) gives no word', () => {
    expect(chainFlags('worldmodel/sky=sky', at)).toEqual([0x80000051, 0x80800c71]);
    expect(chainFlags('elsewhere/skyplane', at)).toEqual([]);
    // a name that only starts like a node's is not that node
    expect(chainFlags('worldmodel/sky_follower', at)).toEqual([0x80000051]);
  });
  const MP72 = fixture('RUN/MP72.ZDB');
  it.skipIf(!MP72)(`MP72 (the fixture${MP72 ? '' : `; ${FIXTURES_ABSENT}`}): its sky is held at the camera and of zone 0 -- no chain handed over`, () => {
    const motion = simMapFromBytes(MP72!, 'RUN/MP72.ZDB').meta?.motion;
    expect(motion?.translated).toEqual(['worldmodel/mp72_sky', 'worldmodel/mp72_sky=mp72_sky']);
    expect(motion?.regionGated).toBeUndefined();
  });
});

const flags = (): TextureFlags => ({ bilinear: true, transparent: false, graded: false, opaque: true, gs: null });
const tri = (x: number, y: number, z: number): Float32Array => new Float32Array([x, y, z, x + 1, y, z, x, y + 1, z]);
const part = (textureName: string, order: number, extra: Partial<LoadedMesh> = {}): LoadedMesh => ({
  positions: tri(0, 0, 0), uvs: new Float32Array(6), colors: new Float32Array(12).fill(1), normals: null, faceNormals: null,
  indices: new Uint32Array([0, 1, 2]), textureName, fog: false, lit: false, order, orderEnd: order, cull: true,
  alternate: false, scroll: null, ...extra,
});
const at = (t: [number, number, number]): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];
const rgba = () => ({ data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 });
const HELD = 'worldmodel/sky_follow=sky_follow/skyplane';

/**
 * A held sky drawn every way the loader can draw one -- a world chunk under the held node, a lone prop placement, and an
 * instanced prop with two placements under it and one elsewhere -- beside a wall and a crate that are no sky.
 */
const map = (gated = true): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', lines: null, grid: DEFAULT_GRID_PARAMS, slots: [],
  world: [
    part('wall.tif', 0),
    part('clouds.tif', 256, { movePath: HELD }),
  ],
  props: [
    { modelName: 'sky_follow', parts: [part('clouds.tif', 512)], matrices: new Float32Array(at([0, 0, 0])), order: 512, alternate: false, facade: 0, lod: null, paths: [HELD] },
    { modelName: 'crate', parts: [part('crate.tif', 768)], matrices: new Float32Array(at([5, 0, 0])), order: 768, alternate: false, facade: 0, lod: null, paths: ['worldmodel/crate1=crate'] },
    { modelName: 'card', parts: [part('card.tif', 1024)], matrices: new Float32Array([...at([10, 0, 0]), ...at([20, 0, 0]), ...at([30, 0, 0])]), order: 1024, alternate: false, facade: 0, lod: null,
      paths: [`${HELD}/card1=card`, 'worldmodel/card2=card', `${HELD}/card3=card`] },
  ],
  meta: { motion: { scrolled: [], translated: [HELD], frames: new Map(), ...(gated ? { regionGated: [{ path: HELD, flags: [SKY_FOLLOW, SKY_MODEL, SKYPLANE] }] } : {}) } },
  textures: { 'wall.tif': rgba(), 'clouds.tif': rgba(), 'crate.tif': rgba(), 'card.tif': rgba() },
  textureFlags: { 'wall.tif': flags(), 'clouds.tif': flags(), 'crate.tif': flags(), 'card.tif': flags() },
  detail: {}, metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0],
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as unknown as LoadedMap);

function built(gated = true): { view: WorldView; named: (name: string) => Mesh[]; card: InstancedMesh; cardAt: (i: number) => number[] } {
  const view = buildWorld(map(gated));
  for (const task of [...view.revealWorld, ...view.revealProps]) task();
  const meshes: Mesh[] = [];
  view.group.traverse((o) => { if (o instanceof Mesh) meshes.push(o); });
  const named = (name: string): Mesh[] => meshes.filter((m) => m.name === name);
  const card = meshes.find((m): m is InstancedMesh => m instanceof InstancedMesh && m.name === 'card')!;
  const cardAt = (i: number): number[] => { const m = new Matrix4(); card.getMatrixAt(i, m); return new Vector3().setFromMatrixPosition(m).toArray().concat(m.elements[0]!); };
  return { view, named, card, cardAt };
}

describe('SCENE-REGION-GATE: the view hides every draw of a held node the gate refuses (`WorldView.setRegionMask`)', () => {
  it('a mask without the zone\'s bit: the world chunk, the lone placement and the two instances are not drawn; the rest is', () => {
    const { view, named, cardAt } = built();
    try {
      expect(named('clouds.tif').concat(named('sky_follow')).every((m) => m.visible)).toBe(true);
      expect(view.setRegionMask(PIT | 1)).toBe(1);
      expect(named('clouds.tif').map((m) => m.visible)).toEqual([false]);
      expect(named('sky_follow').map((m) => m.visible)).toEqual([false]);
      expect(named('wall.tif').map((m) => m.visible)).toEqual([true]);
      expect(named('crate').map((m) => m.visible)).toEqual([true]);
      // an instanced draw: a refused member at the zero matrix, the member elsewhere where it stood
      expect(cardAt(0)).toEqual([0, 0, 0, 0]);
      expect(cardAt(1)).toEqual([20, 0, 0, 1]);
      expect(cardAt(2)).toEqual([0, 0, 0, 0]);
    } finally { view.dispose(); }
  });

  it('a mask with the bit, or none framed, draws them again; the same mask twice changes nothing', () => {
    const { view, named, cardAt } = built();
    try {
      view.setRegionMask(PIT | 1);
      expect(view.setRegionMask(PIT | 1)).toBe(0);
      expect(view.setRegionMask(ROOF | 1)).toBe(1);
      expect(named('clouds.tif').concat(named('sky_follow')).every((m) => m.visible)).toBe(true);
      expect([cardAt(0), cardAt(1), cardAt(2)]).toEqual([[10, 0, 0, 1], [20, 0, 0, 1], [30, 0, 0, 1]]);
      view.setRegionMask(BAY | 1);
      expect(named('sky_follow').map((m) => m.visible)).toEqual([false]);
      expect(view.setRegionMask(null)).toBe(1);
      expect(named('clouds.tif').concat(named('sky_follow')).every((m) => m.visible)).toBe(true);
      expect(cardAt(0)).toEqual([10, 0, 0, 1]);
    } finally { view.dispose(); }
  });

  it('is a switch of its own: the world\'s state and a cut keep theirs across it', () => {
    const { view, named } = built();
    try {
      view.setNodeActive(HELD, false);
      view.setRegionMask(ROOF | 1);
      expect(named('sky_follow').map((m) => m.visible)).toEqual([false]);     // the world's state still has it off
      view.setRegionMask(PIT | 1);
      view.setNodeActive(HELD, true);
      expect(named('sky_follow').map((m) => m.visible)).toEqual([false]);     // the gate still refuses it
      view.setRegionMask(ROOF | 1);
      expect(named('sky_follow').map((m) => m.visible)).toEqual([true]);
      view.setNodeCut(HELD, true);
      view.setRegionMask(PIT | 1);
      view.setRegionMask(ROOF | 1);
      expect(named('sky_follow').map((m) => m.visible)).toEqual([false]);     // the cut is its own
      view.setNodeCut(HELD, false);
      expect(named('sky_follow').map((m) => m.visible)).toEqual([true]);
    } finally { view.dispose(); }
  });

  it('a map with no gated held node: every mask changes nothing', () => {
    const { view, named, cardAt } = built(false);
    try {
      expect(view.setRegionMask(1)).toBe(0);
      expect(named('clouds.tif').concat(named('sky_follow')).every((m) => m.visible)).toBe(true);
      expect([cardAt(0), cardAt(2)]).toEqual([[10, 0, 0, 1], [30, 0, 0, 1]]);
    } finally { view.dispose(); }
  });
});
