import { afterEach, describe, expect, it } from 'vitest';
import { Matrix4, Mesh, PerspectiveCamera, Scene, Vector3 } from 'three';
import { DEFAULT_GRID_PARAMS, type LodBand } from '@s2u/scene';
import { buildWorld } from '../src/world';
import { setLodPool } from '../src/lodPool';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';
import type { TextureFlags } from '../src/materialSpec';

/**
 * XBOX-PERF piece 2 (the pool's enablement plan, sections 2 and 3; product track: the pool's switch stays off in a match,
 * and is turned on here by its test setter alone). The level-of-detail pool built by `buildWorld` on a synthetic map
 * shaped as `worldLod.test.ts`'s and `worldStaticMatrix.test.ts`'s: ramped banded props, one mesh a placement, at rest
 * on their band's plateau (0 to 100 units).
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

/** The world built with the pool's switch on, revealed, in a scene; the camera 50 units out, every placement at rest. */
function built(props: LoadedMap['props']) {
  setLodPool(true);
  const view = buildWorld(map(props));
  for (const task of [...view.revealWorld, ...view.revealProps]) task();
  const scene = new Scene();
  scene.add(view.group);
  const camera = new PerspectiveCamera();
  camera.position.set(25, 0, 50);
  camera.updateMatrixWorld();
  const frame = (): void => view.frame(camera, 0);
  const meshes = (): Mesh[] => {
    const all: Mesh[] = [];
    view.group.traverse((o) => { if (o instanceof Mesh) all.push(o); });
    return all;
  };
  const named = (name: string): Mesh[] => meshes().filter((m) => m.name === name);
  return { view, frame, meshes, named };
}
const poolDraws = (all: readonly Mesh[]): Mesh[] => all.filter((m) => m.name.startsWith('lod pool'));
/** T5's door, where the world has one (`WorldView.startLodPool`); before T5 the pool starts at once. */
const start = (view: object): void => { (view as { startLodPool?: () => void }).startLodPool?.(); };

afterEach(() => setLodPool(false));

describe('XBOX-PERF piece 2, T4: what the world pools', () => {
  // Finding (b): a pass is a child of its base drawn through the base's own matrix, less-or-equal against its depth.
  it('a banded part whose texture binds a detail pass, or that reflects, keeps one draw a placement; its plain sibling is pooled', () => {
    const { view, frame, named, meshes } = built([
      prop('railplain', part('rail.tif', 0), [0, 10]),
      prop('railgrain', part('ground.tif', 256), [20, 30]),
      prop('railwater', part('water.tif', 512, { reflect: 1, normals: NORMALS }), [40, 50]),
    ]);
    start(view);
    frame();
    // The premise: one placement of each bears its pass.
    expect(named('railgrain (lod)')[0]!.children.map((c) => c.name)).toEqual(['railgrain (lod) (detail)']);
    expect(named('railwater (lod)')[0]!.children.map((c) => c.name)).toEqual(['railwater (lod) (env)']);
    for (const name of ['railgrain (lod)', 'railwater (lod)']) {
      expect(named(name)).toHaveLength(2);
      for (const m of named(name)) expect(m.layers.mask, name).toBe(1);
    }
    expect(named('railplain (lod)')).toHaveLength(2);
    for (const m of named('railplain (lod)')) expect(m.layers.mask).toBe(0);
    expect(poolDraws(meshes())).toHaveLength(1);
    expect(view.lodPoolStats!().pooled).toBe(2);
  });

  // T5 (finding (c), row c9): the scene's warm shows every object, not its layers -- a member pooled at the warm would be
  // left out of the compile and build its program in the frame it leaves the pool.
  it('until the world is told its scene is warm nothing is pooled', () => {
    const { view, frame, named } = built([prop('raila', part('rail.tif', 0), [0, 10])]);
    frame();
    frame();
    expect(view.lodPoolStats!().pooled).toBe(0);
    for (const m of named('raila (lod)')) expect(m.layers.mask).toBe(1);
    expect(typeof (view as { startLodPool?: unknown }).startLodPool).toBe('function');
    start(view);
    frame();
    expect(view.lodPoolStats!().pooled).toBe(2);
    for (const m of named('raila (lod)')) expect(m.layers.mask).toBe(0);
  });

  // Finding (d): a pool draws at its members' one `renderOrder`, so it stands exactly where they stood.
  it('on the synthetic map no other draw of the world has an order between a pool\'s members\'', () => {
    const { view, frame, meshes } = built([
      prop('raila', part('rail.tif', 0), [0, 10]),
      prop('wall', part('wall.tif', 256), [20], null),   // one placement, unbanded: a draw of its own between the two
      prop('railb', part('rail.tif', 512), [30, 40]),
    ]);
    start(view);
    frame();
    const all = meshes();
    const pooled = all.filter((m) => m.layers.mask === 0);
    expect(pooled).toHaveLength(4);             // every rail placement at rest is pooled
    const pools = poolDraws(all);
    expect(pools.length).toBeGreaterThan(0);
    const xOf = (m: Mesh): number => new Vector3().setFromMatrixPosition(new Matrix4().copy(m.matrix)).x;
    for (const p of pools) {
      const g = p.geometry, position = g.getAttribute('position'), index = g.index!;
      const drawnX = new Set(Array.from({ length: g.drawRange.count }, (_, k) => position.getX(index.getX(k))));
      const members = pooled.filter((m) => drawnX.has(xOf(m)));
      expect(members.length).toBeGreaterThan(1);
      const orders = members.map((m) => m.renderOrder);
      const lo = Math.min(...orders), hi = Math.max(...orders);
      expect(p.renderOrder).toBe(lo);
      const between = all.filter((m) => m !== p && !members.includes(m) && m.visible && m.layers.mask !== 0
        && m.renderOrder > lo && m.renderOrder < hi).map((m) => m.name);
      expect(between, p.name).toEqual([]);
    }
  });
});
