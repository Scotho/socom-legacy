import { afterEach, describe, expect, it } from 'vitest';
import { Mesh, PerspectiveCamera, Scene } from 'three';
import { DEFAULT_GRID_PARAMS, type LodBand } from '@s2u/scene';
import { buildWorld } from '../src/world';
import { setLodPool } from '../src/lodPool';
import { LOD_POOL_MEMBER } from '../src/lodPoolExact';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';
import type { TextureFlags } from '../src/materialSpec';

/**
 * XBOX-PERF piece 2, the pool made exact in the world: the development switch's value picks the rule (`true`, the
 * switch's `1`: today's -- baked, one part a pool; `'gapless'`: exact, across parts where no other draw lies between)
 * on the synthetic map of `worldLodPool.test.ts`: ramped banded props at rest on their band's plateau.
 */
const HIGH: LodBand = { nearFade: [0, 0], farFade: [100, 120] };
const NORMALS = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]);
const part = (textureName: string, order: number, extra: Partial<LoadedMesh> = {}): LoadedMesh => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), uvs: new Float32Array(6), colors: new Float32Array(12).fill(1),
  normals: null, faceNormals: null, indices: new Uint32Array([0, 1, 2]), textureName, fog: true, lit: false, order,
  orderEnd: order, cull: true, alternate: false, scroll: null, ...extra,
});
/** A placement at each x, unturned. */
const along = (xs: readonly number[]): Float32Array => Float32Array.from(xs.flatMap((x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]));
const prop = (modelName: string, p: LoadedMesh, xs: readonly number[], lod: LodBand | null = HIGH) =>
  ({ modelName, parts: [p], matrices: along(xs), order: p.order, alternate: false, facade: 0, lod });
const rgba = () => ({ data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 });
const solid: TextureFlags = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const TEXTURES = ['rail.tif', 'ground.tif', 'water.tif', 'wall.tif', 'grain.tif', 'sky01.tif'];
const map = (props: LoadedMap['props']): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', grid: DEFAULT_GRID_PARAMS, slots: [], world: [], lines: null,
  props,
  textures: Object.fromEntries(TEXTURES.map((t) => [t, rgba()])),
  textureFlags: Object.fromEntries(TEXTURES.map((t) => [t, solid])),
  envMaterials: [{ index: 0, rgba: [128, 128, 128, 0], uvScale: 0.5, rimOffset: 0, rimSlope: 1, texture: 'sky01.tif' }],
  detail: { 'ground.tif': { name: 'grain.tif', uv: 4, range: 202500, bmode: 'COLORBLEND' } },
  metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0],
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as LoadedMap);


function built(props: LoadedMap['props'], rule: boolean | 'gapless') {
  setLodPool(rule as never);
  const view = buildWorld(map(props));
  for (const task of [...view.revealWorld, ...view.revealProps]) task();
  const scene = new Scene();
  scene.add(view.group);
  const camera = new PerspectiveCamera();
  camera.position.set(25, 0, 50);
  camera.updateMatrixWorld();
  view.startLodPool!();
  const frame = (): void => view.frame(camera, 0);
  const meshes = (): Mesh[] => { const all: Mesh[] = []; view.group.traverse((o) => { if (o instanceof Mesh) all.push(o); }); return all; };
  return { view, frame, meshes, pools: () => meshes().filter((m) => m.name.startsWith('lod pool')) };
}
afterEach(() => setLodPool(false));

// Walk order 0 ties the scene's untagged draws (`lodPoolStats`'s `0`), which the gapless rule never pools across: 256 up.
const NO_WALL = (): LoadedMap['props'] => [prop('raila', part('rail.tif', 256), [0, 10]), prop('railb', part('rail.tif', 768), [30, 40])];
const WALL = (): LoadedMap['props'] => [
  prop('raila', part('rail.tif', 256), [0, 10]), prop('wall', part('wall.tif', 512), [20], null), prop('railb', part('rail.tif', 768), [30, 40]),
];

describe('the switch\'s value picks the pool\'s rule', () => {
  it('`1` is today\'s rule: baked, one part a pool, no member index', () => {
    const { frame, pools, view } = built(NO_WALL(), true);
    frame();
    expect(pools()).toHaveLength(2);
    expect(view.lodPoolStats!().pooled).toBe(4);
    for (const p of pools()) expect(p.geometry.getAttribute(LOD_POOL_MEMBER)).toBeUndefined();
  });

  it('`gapless` pools across parts where no other draw lies between them: one exact pool, local lanes, a member index', () => {
    const { frame, pools, view, meshes } = built(NO_WALL(), 'gapless');
    frame();
    expect(pools()).toHaveLength(1);
    const pool = pools()[0]!;
    expect(view.lodPoolStats!().pooled).toBe(4);
    expect(pool.geometry.getAttribute(LOD_POOL_MEMBER)).toBeDefined();
    expect((pool as Mesh & { poolMatrices?: Float32Array }).poolMatrices).toBeInstanceOf(Float32Array);
    expect(pool.renderOrder).toBe(Math.min(...meshes().filter((m) => m.layers.mask === 0 && m !== pool).map((m) => m.renderOrder)));
    // the members' own local triangle, not a position in the map: x stays within the triangle's own 0..1
    const position = pool.geometry.getAttribute('position');
    for (let k = 0; k < position.count; k++) expect(position.getX(k)).toBeLessThanOrEqual(1);
  });

  it('`gapless` cuts where another draw lies between: the wall between the two rails makes two pools', () => {
    const { frame, pools, view } = built(WALL(), 'gapless');
    frame();
    expect(pools()).toHaveLength(2);
    expect(view.lodPoolStats!().pooled).toBe(4);
  });

  it('the pool stands down while the engine order is on and returns with it off', () => {
    const { frame, pools, view, meshes } = built(NO_WALL(), 'gapless');
    frame();
    expect(view.lodPoolStats!().pooled).toBe(4);
    view.setEngineOrder(true);
    frame();
    expect(view.lodPoolStats!().pooled).toBe(0);
    expect(pools().every((p) => !p.visible)).toBe(true);
    expect(meshes().filter((m) => m.name.endsWith('(lod)')).every((m) => m.layers.mask === 1)).toBe(true);
    view.setEngineOrder(false);
    frame();
    expect(view.lodPoolStats!().pooled).toBe(4);
  });

  it('a member whose draw order is renumbered under a pool\'s members takes the pool down that frame', () => {
    const { frame, view, meshes } = built(WALL(), 'gapless');
    frame();
    expect(view.lodPoolStats!().pooled).toBe(4);
    const wall = meshes().find((m) => m.name === 'wall')!;
    wall.renderOrder = meshes().find((m) => m.name === 'raila (lod)')!.renderOrder;   // ties the first rail's order
    frame();
    expect(view.lodPoolStats!().pooled).toBeLessThan(4);
  });
});
