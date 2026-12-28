import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GRID_PARAMS, type LodBand, type ZAnimLight } from '@s2u/scene';
import type { BufferGeometry, Material, Mesh, Object3D } from 'three';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';
import type { TextureFlags } from '../src/materialSpec';

/**
 * XBOX-PERF piece 2 re-cut onto piece 5 (product track; the LOD pool's development switch `s2u.cfb.lodpool` is OFF by
 * default and stays off): with the switch OFF, in a release build and in a development build, the pool's hooks are
 * no-ops -- every draw, ray, light receiver and mark of a world with the world merge ON (its default) equals the SAME
 * tree's with the pool's three modules' hooks stubbed out (`../src/lodPool`, `../src/drawAlone`, `../src/lodPoolExact`).
 * A test, not a reading. What it does NOT measure: it never compares against the world merge's head 933d70cc14 (both
 * graphs are this tree); it cannot see a changed line outside those three modules (`./world`, `./surfaceShade`,
 * `./effectLights`, `./markClip`, `./worldInstancing`, ... are the same text in both graphs); and it builds no shader, so
 * it cannot see `../src/worldInstancing`'s shader overrides. The equality with the world merge's head rests on the
 * reviewer's line diff (pilot record review-xp-poolexact3-0e048ae021.md, 2026-12-16), not on this test.
 *
 * The method: one synthetic world built in two module graphs (`vi.resetModules`, dynamic imports), compared as plain data.
 * (1) The tree as it stands, the pool's switch never touched (its default read through `pageSettings`, off).
 * (2) The same tree with the pool's hooks STUBBED OUT: `../src/lodPool` builds no pool (`lodPoolRule` null,
 *     `makeLodPool` throws, the groupings and `lodPoolShape` empty), `../src/drawAlone`'s flags are keys nothing sets and its
 *     holds are no-ops (the readers' pool terms inert), `../src/lodPoolExact`'s `poolGraph` is null (`WorldMeshMaterial`
 *     takes three's own paths) -- those three modules answering nothing; every other module, the pool's terms in it
 *     included, is this tree's text in both graphs.
 * Compared: every object of the world (kind, name, shown, camera layers, render order, culling, parent, world matrix,
 * `userData` keys and plain values, material and geometry by their first-seen index and their draw state) after the reveal,
 * the pool's start and frames, with the engine order off and then on (the world merge draws a run's members in its place
 * there); the mark colour's ray at points on every kind of draw and off them; the effect lights' receivers, overlays and
 * counters at the pre-warm and with lights live over a run's member and a pool candidate; the marks' clip draws and clips.
 * The control: the same comparison with the switch ON sees the pool (a pool draw, members off the layers): it can fail.
 */

const HIGH: LodBand = { nearFade: [0, 0], farFade: [100, 120] };
const rgba = () => ({ data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 });
const solid: TextureFlags = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const TEXTURES = ['crate.tif', 'rail.tif'];
const tri = (x: number, z: number, s: number): number[] => [x, 0, z, x, 0, z + s, x + s, 0, z];
const square = (x0: number, z0: number, s: number): number[] => [...tri(x0, z0, s), x0 + s, 0, z0 + s, x0 + s, 0, z0, x0, 0, z0 + s];
const packet = (textureName: string, order: number, positions: number[], shade: number): LoadedMesh => {
  const n = positions.length / 3;
  return {
    positions: Float32Array.from(positions), uvs: new Float32Array(n * 2),
    colors: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 === 3 ? 1 : shade)), normals: null, faceNormals: null,
    indices: Uint32Array.from({ length: n }, (_, i) => i), textureName, fog: true, lit: false, order, orderEnd: order,
    cull: true, alternate: false, scroll: null,
  };
};
const along = (xs: readonly number[]): Float32Array => Float32Array.from(xs.flatMap((x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]));
/**
 * The crate: one unbanded placement at the origin, a merged run of two packets (x in [-1, 1] and [99, 101]). The lamp: one
 * BANDED placement at x 20, a merged run of two packets drawn by the per-placement banded branch (a pool candidate's
 * branch). The rails: two ramped banded placements at x 40 and 50 of one part, the same texture as the lamp.
 */
const map = (): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', grid: DEFAULT_GRID_PARAMS, slots: [], world: [], lines: null,
  props: [
    { modelName: 'crate', parts: [packet('crate.tif', 512, square(-1, -1, 2), 0.25), packet('crate.tif', 513, square(99, -1, 2), 0.75)],
      matrices: along([0]), order: 512, alternate: false, facade: 0, lod: null },
    { modelName: 'lamp', parts: [packet('rail.tif', 600, square(-1, -1, 2), 0.375), packet('rail.tif', 601, square(3, -1, 2), 0.625)],
      matrices: along([20]), order: 600, alternate: false, facade: 0, lod: HIGH },
    { modelName: 'rail', parts: [packet('rail.tif', 768, square(-1, -1, 2), 0.5)], matrices: along([40, 50]), order: 768,
      alternate: false, facade: 0, lod: HIGH },
  ],
  textures: Object.fromEntries(TEXTURES.map((t) => [t, rgba()])),
  textureFlags: Object.fromEntries(TEXTURES.map((t) => [t, solid])),
  envMaterials: [], detail: {}, metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0],
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as unknown as LoadedMap);

/** Points on every draw (run members, the lamp's packets, both rails) and one on nothing. */
const POINTS: [number, number, number][] = [[-0.5, 0, 0.3], [99.5, 0, 0.3], [19.5, 0, 0.3], [23.5, 0, 0.3], [39.5, 0, 0.3], [49.5, 0, 0.3], [70, 0, 50]];
/** Lights over a run's member, the lamp's run, a rail, and between the rails. */
const LIGHTS: [number, number, number][] = [[0, 1, 0], [20, 1, 0], [40, 1, 0.3], [45, 1, 0]];
const light = (reach: number): ZAnimLight => ({
  flags: 0, node: null, atContext: false, offset: [0, 0, 0], rgb: [255, 200, 120], opacity: 64, blend: 0x48,
  ranges: [[0, 0, reach], [1, 0, reach]], duration: 1,
} as unknown as ZAnimLight);

const STUB_DRAW = 'stubbedNeverSetPoolDraw', STUB_POOLED = 'stubbedNeverSetPooled';
const MOCKED = ['../src/lodPool', '../src/drawAlone', '../src/lodPoolExact'] as const;

async function graph(stubbed: boolean, dev: boolean) {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv('DEV', dev);
  for (const p of MOCKED) vi.doUnmock(p);
  if (stubbed) {
    vi.doMock('../src/lodPool', async (importOriginal) => {
      const real = await importOriginal<typeof import('../src/lodPool')>();
      return {
        ...real,
        lodPoolRule: () => null,
        lodPoolShape: () => null,
        groupLodPool: () => [],
        groupLodPoolGapless: () => ({ pools: [], cutsByOtherDraw: 0, cutsByTie: 0 }),
        makeLodPool: () => { throw new Error('the pool is stubbed out'); },
      };
    });
    vi.doMock('../src/drawAlone', () => ({
      LOD_POOL_DRAW: STUB_DRAW, LOD_POOLED: STUB_POOLED,
      holdAlone: () => undefined, releaseAlone: () => undefined, heldAlone: () => false, holdsOn: () => 0,
    }));
    vi.doMock('../src/lodPoolExact', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../src/lodPoolExact')>()), poolGraph: () => null,
    }));
  }
  return {
    three: await import('three'),
    world: await import('../src/world'),
    shade: await import('../src/surfaceShade'),
    lights: await import('../src/effectLights'),
    clip: await import('../src/markClip'),
    pool: await import('../src/lodPool'),
    alone: await import('../src/drawAlone'),
    merge: await import('../src/worldMerge'),
  };
}
type Graph = Awaited<ReturnType<typeof graph>>;

const plain = (v: unknown): unknown => (v === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof v) ? v : typeof v);

/** Every object under `root`, in traverse order, as plain data; materials and geometries by their first-seen index. */
function drawFacts(root: Object3D) {
  const list: Object3D[] = [];
  root.traverse((o) => { list.push(o); });
  const at = new Map<Object3D, number>(list.map((o, i) => [o, i]));
  const materials = new Map<Material, number>(), geometries = new Map<BufferGeometry, number>();
  const idOf = <K>(m: Map<K, number>, k: K): number => { if (!m.has(k)) m.set(k, m.size); return m.get(k)!; };
  const objects = list.map((o) => {
    const mesh = o as Mesh;
    const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as Material | undefined;
    const g = mesh.geometry as BufferGeometry | undefined;
    return {
      kind: [o.type, mesh.isMesh === true], name: o.name, visible: o.visible, layers: o.layers.mask, renderOrder: o.renderOrder,
      frustumCulled: o.frustumCulled, parent: o.parent ? at.get(o.parent) ?? -1 : null, matrixWorld: o.matrixWorld.toArray(),
      userData: Object.keys(o.userData).sort().map((k) => [k, plain(o.userData[k])]),
      material: material ? [idOf(materials, material), material.type, material.name, material.transparent, material.opacity,
        material.side, material.depthWrite, material.depthTest, material.blending, material.visible] : null,
      geometry: g ? [idOf(geometries, g), Object.keys(g.attributes).sort().map((k) => `${k}:${g.getAttribute(k).count}`).join(','),
        g.index?.count ?? null, g.drawRange.start, g.drawRange.count] : null,
    };
  });
  return { objects, at };
}

/** Everything the pool could touch, read off a world built in `g` with the pool's switch `on` (default: never touched). */
function observe(g: Graph, on?: boolean | 'gapless') {
  if (on !== undefined) g.pool.setLodPool(on);
  const view = g.world.buildWorld(map());
  for (const task of [...view.revealWorld, ...view.revealProps]) task();
  new g.three.Scene().add(view.group);
  const camera = new g.three.PerspectiveCamera();
  camera.position.set(30, 5, 0);                  // the lamp and both rails on their band's plateau
  camera.updateMatrixWorld();
  const frame = (): void => { view.frame(camera, 0); view.group.updateMatrixWorld(true); };
  view.startLodPool!();
  frame(); frame();
  const draws = { orderOff: drawFacts(view.group).objects, orderOn: null as unknown };
  const rays = POINTS.map((p) => g.shade.surfaceShade(view.group)(p, [0, 1, 0]));
  const clipper = new g.clip.MarkClipper(view.group);
  const prepared = clipper.prepare();
  const marks = POINTS.map((p) => {
    const target = g.clip.markClipGeometry();
    const kept = clipper.clip(g.clip.markFrame(p, [0, 1, 0], [0, -1, 0], 0.5), target, 0.01);
    return {
      kept, positions: Array.from(target.getAttribute('position').array as Float32Array),
      colours: Array.from(target.getAttribute('color').array as Float32Array), range: [target.drawRange.start, target.drawRange.count],
      centre: Array.from(clipper.centre), found: clipper.centreFound, node: clipper.lastNodePath,
    };
  });
  const lights = new g.lights.EffectLights();
  lights.setReceivers(() => [view.group]);
  const receivers = (): number[] => {
    const { at } = drawFacts(view.group);
    return (lights as unknown as { receiverMeshes(h: boolean): Mesh[] }).receiverMeshes(false).map((m) => at.get(m) ?? -1);
  };
  lights.warmMeshes();
  const warm = { receivers: receivers(), stats: lights.stats(), draws: drawFacts(view.group).objects };
  lights.warmDone();
  for (const at of LIGHTS) lights.begin(light(3), at, () => true);
  frame(); frame();                               // a sync while the lights live: a held member would leave a pool
  const lit = { receivers: receivers(), stats: lights.stats(), draws: drawFacts(view.group).objects };
  lights.clear();
  frame();
  const ended = { stats: lights.stats(), draws: drawFacts(view.group).objects };
  view.setEngineOrder(true);
  frame();
  draws.orderOn = drawFacts(view.group).objects;
  view.setEngineOrder(false);
  frame();
  const poolFlags = (): { draw: number; pooled: number } => {
    let draw = 0, pooled = 0;
    view.group.traverse((o) => { if (o.userData[g.alone.LOD_POOL_DRAW] === true) draw++; if (o.userData[g.alone.LOD_POOLED] === true) pooled++; });
    return { draw, pooled };
  };
  const stats = view.lodPoolStats!();
  const out = {
    facts: { draws, rays, prepared, marks, warm, lit, ended },
    pool: { on: g.pool.lodPoolOn(), pools: stats.pools, pooled: stats.pooled, flags: poolFlags(), census: stats.draws.length },
    runs: drawFacts(view.group).objects.filter((o) => o.userData.some(([k]) => k === g.merge.PROP_RUN_DRAW)).length,
  };
  view.dispose();
  return out;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const p of MOCKED) vi.doUnmock(p);
  vi.resetModules();
});

describe("XBOX-PERF piece 2 on piece 5: the LOD pool's switch OFF (its default), every draw, ray, receiver and mark equals the same tree's with the pool's three modules stubbed out (not the world merge's head)", () => {
  for (const dev of [false, true]) {
    it(`${dev ? 'a development' : 'a release'} build: the switch off, the pool's hooks are no-ops -- equal to the hooks stubbed out`, async () => {
      const real = observe(await graph(false, dev));
      const stubbed = observe(await graph(true, dev));
      // The premise: the switch is off by default, both runs are merged, and the pool built and flagged nothing.
      expect(real.pool.on, 'the switch, never touched: off').toBe(false);
      expect(real.runs, 'the crate and the lamp: two merged runs').toBe(2);
      expect({ pools: real.pool.pools, pooled: real.pool.pooled, flags: real.pool.flags }).toEqual({ pools: 0, pooled: 0, flags: { draw: 0, pooled: 0 } });
      // The census is a development build's record alone (LOD pool fold n1): the lamp's run and the two rails there.
      expect(real.pool.census).toBe(dev ? 3 : 0);
      // Every draw, ray, receiver and mark: the stubbed build's.
      expect(real.facts.draws).toEqual(stubbed.facts.draws);
      expect(real.facts.rays).toEqual(stubbed.facts.rays);
      expect(real.facts.prepared).toEqual(stubbed.facts.prepared);
      expect(real.facts.marks).toEqual(stubbed.facts.marks);
      expect(real.facts.warm).toEqual(stubbed.facts.warm);
      expect(real.facts.lit).toEqual(stubbed.facts.lit);
      expect(real.facts.ended).toEqual(stubbed.facts.ended);
      // Not vacuous: rays and marks met the world, the lights reached receivers.
      expect(real.facts.rays.filter((r) => r !== null)).toHaveLength(POINTS.length - 1);
      expect(real.facts.marks.filter((m) => m.kept > 0)).toHaveLength(POINTS.length - 1);
      expect(real.facts.lit.stats.overlays).toBeGreaterThan(0);
    }, 120_000);
  }

  it('the control: with the switch ON the same comparison sees the pool (it can fail)', async () => {
    const stubbed = observe(await graph(true, true));
    for (const on of [true, 'gapless'] as const) {
      const real = observe(await graph(false, true), on);
      expect(real.pool.on).toBe(true);
      expect(real.pool.flags.draw, `${on}: a pool draw`).toBeGreaterThan(0);
      expect(real.facts.draws, `${on}: the draws differ`).not.toEqual(stubbed.facts.draws);
    }
  }, 120_000);
});
