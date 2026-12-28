import { afterEach, describe, expect, it, vi } from 'vitest';
import { Mesh, PerspectiveCamera, Scene, type BufferAttribute, type InterleavedBufferAttribute, type Object3D } from 'three';
import { DEFAULT_GRID_PARAMS, type LodBand, type ZAnimLight } from '@s2u/scene';
import { buildWorld, type WorldView } from '../src/world';
import { setLodPool } from '../src/lodPool';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER, setWorldMerge } from '../src/worldMerge';
import { LOD_POOL_DRAW, LOD_POOLED } from '../src/drawAlone';
import { EffectLights } from '../src/effectLights';
import { MarkClipper, markClipGeometry, markFrame } from '../src/markClip';
import { surfaceShade } from '../src/surfaceShade';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';
import type { TextureFlags } from '../src/materialSpec';

/**
 * XBOX-PERF piece 2 meets piece 5 (product track: both are CPU-side browser adaptations; the pool's development switch is
 * turned on here by its test setter alone and stays OFF in a match). The world merge (`./worldMerge`, ON by default) draws
 * a single placement's run of packets as ONE mesh (`PROP_RUN_DRAW`) and keeps a MEMBER mesh a packet under it, on no camera
 * layer (`PROP_RUN_MEMBER`); the level-of-detail pool (`./lodPool`) draws resting ramped placements of one material as one
 * mesh (`LOD_POOL_DRAW`) and takes each member it draws off the camera's layers (`LOD_POOLED`). Every reader that finds the
 * world's meshes by `visible` -- the mark colour's ray (`./surfaceShade`), the effect lights' receivers (`./effectLights`),
 * the marks' clip (`./markClip`) -- must answer for BOTH kinds of member in one world, and neither draw may answer as a
 * surface. One world holds both, under each of the pool's two rules (`1`: one part a pool, baked; `gapless`: exact).
 */

const HIGH: LodBand = { nearFade: [0, 0], farFade: [100, 120] };   // ramped: each placement its own mesh (research 439 s4a)
const rgba = () => ({ data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 });
const solid: TextureFlags = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const TEXTURES = ['crate.tif', 'rail.tif'];

/** One up-facing triangle (normal +y, counter-clockwise from above) at (x, 0, z), `s` across. */
const tri = (x: number, z: number, s: number): number[] => [x, 0, z, x, 0, z + s, x + s, 0, z];
/** A square of two up-facing triangles over x in [x0, x0 + s], z in [z0, z0 + s], at height 0. */
const square = (x0: number, z0: number, s: number): number[] => [...tri(x0, z0, s), x0 + s, 0, z0 + s, x0 + s, 0, z0, x0, 0, z0 + s];
/** A packet at walk place `order`, every vertex coloured `shade` (alpha 1). */
const packet = (textureName: string, order: number, positions: number[], shade: number): LoadedMesh => {
  const n = positions.length / 3;
  return {
    positions: Float32Array.from(positions), uvs: new Float32Array(n * 2),
    colors: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 === 3 ? 1 : shade)), normals: null, faceNormals: null,
    indices: Uint32Array.from({ length: n }, (_, i) => i), textureName, fog: true, lit: false, order, orderEnd: order,
    cull: true, alternate: false, scroll: null,
  };
};
/** A placement at each x, unturned. */
const along = (xs: readonly number[]): Float32Array => Float32Array.from(xs.flatMap((x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]));

/**
 * The crate: ONE placement at the origin, unbanded, two packets of one key at places 512 and 513 -- a merged run, its member A
 * over x, z in [-1, 1] (shade 0.25), its member B over x in [99, 101] (shade 0.75). The rail: TWO placements at x 200 and 210
 * of one ramped part at place 768 (shade 0.5) -- one mesh a placement, each pooled at rest.
 */
const map = (): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', grid: DEFAULT_GRID_PARAMS, slots: [], world: [], lines: null,
  props: [
    { modelName: 'crate', parts: [packet('crate.tif', 512, square(-1, -1, 2), 0.25), packet('crate.tif', 513, square(99, -1, 2), 0.75)],
      matrices: along([0]), order: 512, alternate: false, facade: 0, lod: null },
    { modelName: 'rail', parts: [packet('rail.tif', 768, square(-1, -1, 2), 0.5)], matrices: along([200, 210]), order: 768,
      alternate: false, facade: 0, lod: HIGH },
  ],
  textures: Object.fromEntries(TEXTURES.map((t) => [t, rgba()])),
  textureFlags: Object.fromEntries(TEXTURES.map((t) => [t, solid])),
  envMaterials: [], detail: {}, metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0],
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as unknown as LoadedMap);

type Rule = true | 'gapless';
interface Built {
  view: WorldView; frame: () => void; meshes: () => Mesh[];
  run: Mesh; memberA: Mesh; rail200: Mesh; rail210: Mesh; poolDraw: Mesh;
}

/** The world built with the merge ON (its default) and the pool ON by `rule`, revealed, its pool started and synced once. */
function built(rule: Rule): Built {
  setWorldMerge(true);
  setLodPool(rule);
  const view = buildWorld(map());
  for (const task of [...view.revealWorld, ...view.revealProps]) task();
  new Scene().add(view.group);
  const camera = new PerspectiveCamera();
  camera.position.set(205, 5, 0);                 // within the rail band's plateau (0 to 100) of both placements
  camera.updateMatrixWorld();
  view.startLodPool!();
  const frame = (): void => { view.frame(camera, 0); view.group.updateMatrixWorld(true); };
  frame();
  const meshes = (): Mesh[] => { const all: Mesh[] = []; view.group.traverse((o) => { if ((o as Mesh).isMesh) all.push(o as Mesh); }); return all; };
  const all = meshes();
  const runs = all.filter((m) => m.userData[PROP_RUN_DRAW] === true);
  const members = all.filter((m) => m.userData[PROP_RUN_MEMBER] === true);
  const rails = all.filter((m) => m.name === 'rail (lod)').sort((a, b) => a.matrixWorld.elements[12]! - b.matrixWorld.elements[12]!);
  const pools = all.filter((m) => m.userData[LOD_POOL_DRAW] === true);
  // The premise: one merged run of two members on no camera layer; two rail placements, both pooled; one pool draw, shown.
  expect(runs, 'one merged run').toHaveLength(1);
  expect(members.map((m) => m.layers.mask), 'its members, on no camera layer').toEqual([0, 0]);
  expect(rails.map((m) => [m.userData[LOD_POOLED], m.layers.mask]), 'both rails pooled, off the layers').toEqual([[true, 0], [true, 0]]);
  expect(pools.map((p) => p.visible), 'one pool draw, shown').toEqual([true]);
  const memberA = members.find((m) => m.geometry.boundingSphere!.center.x < 50)!;
  return { view, frame, meshes, run: runs[0]!, memberA, rail200: rails[0]!, rail210: rails[1]!, poolDraw: pools[0]! };
}

const light = (reach: number): ZAnimLight => ({
  flags: 0, node: null, atContext: false, offset: [0, 0, 0], rgb: [255, 200, 120], opacity: 64, blend: 0x48,
  ranges: [[0, 0, reach], [1, 0, reach]], duration: 1,
} as unknown as ZAnimLight);
const receiversOf = (lights: EffectLights, hidden = false): Mesh[] =>
  (lights as unknown as { receiverMeshes(hidden: boolean): Mesh[] }).receiverMeshes(hidden);
const overlaysOf = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => { if ((o as Mesh).isMesh && o.userData.effectLightPass === true) out.push(o as Mesh); });
  return out;
};
/** Shown: itself and every parent visible. */
const shownIn = (o: Object3D): boolean => { for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false; return true; };

/** A mark of `side` on the floor at (x, z), its round coming straight down. */
const clipAt = (root: Object3D, x: number, z: number, side = 0.5) => {
  const clipper = new MarkClipper(root);
  const target = markClipGeometry();
  const kept = clipper.clip(markFrame([x, 0, z], [0, 1, 0], [0, -1, 0], side), target, 0.01);
  return { kept, centre: Array.from(clipper.centre), centreFound: clipper.centreFound };
};

afterEach(() => { setLodPool(false); setWorldMerge(true); vi.restoreAllMocks(); });

describe.each<[string, Rule]>([['one part a pool (1)', true], ['gapless, exact', 'gapless']])(
  'XBOX-PERF pieces 2 and 5 in one world, the pool by %s: every reader answers for both kinds of member',
  (_, rule) => {
    it("the surface ray reads a run's member, never its run draw", () => {
      const { view, memberA, run } = built(rule);
      const spy = vi.spyOn(Mesh.prototype, 'raycast');
      const answer = surfaceShade(view.group)([-0.5, 0, 0.3], [0, 1, 0]);
      const cast = spy.mock.contexts as Mesh[];
      spy.mockRestore();
      expect(answer, 'the colour under member A').not.toBeNull();
      expect(answer![0]).toBeCloseTo(0.25, 6);
      expect(cast.includes(memberA), 'member A answered through its own raycast').toBe(true);
      expect(cast.includes(run), 'the run draw is never a surface').toBe(false);
    });

    it('the surface ray reads a pooled member, never the pool draw: the member\'s own colour, re-lit before a sync', () => {
      const { view, rail200, poolDraw } = built(rule);
      let poolCasts = 0;
      const own = poolDraw.raycast.bind(poolDraw);
      poolDraw.raycast = (r, i) => { poolCasts++; own(r, i); };
      const shade = surfaceShade(view.group);
      expect(shade([199.5, 0, 0.3], [0, 1, 0])![0]).toBeCloseTo(0.5, 6);
      // Re-lit (`./world` `applyLighting` writes the colour lane): the pool's copy is a sync behind; the member is read.
      const c = rail200.geometry.getAttribute('color') as BufferAttribute | InterleavedBufferAttribute;
      for (let k = 0; k < c.count; k++) c.setXYZ(k, 0.6, 0.6, 0.6);
      expect(shade([199.5, 0, 0.3], [0, 1, 0])![0]).toBeCloseTo(0.6, 6);
      expect(rail200.userData[LOD_POOLED], 'still pooled: no sync between').toBe(true);
      expect(poolCasts, 'the pool draw is never cast').toBe(0);
    });

    it("an effect light takes a run's member as a receiver, its overlay beside the run, never the run draw", () => {
      const { view, memberA, run } = built(rule);
      const lights = new EffectLights();
      lights.setReceivers(() => [view.group]);
      lights.begin(light(3), [0, 1, 0], () => true);
      view.group.updateMatrixWorld(true);
      const receivers = receiversOf(lights);
      expect(receivers.includes(memberA), 'member A is a receiver').toBe(true);
      expect(receivers.includes(run), 'the run draw is no receiver').toBe(false);
      const shown = overlaysOf(view.group).filter(shownIn);
      expect(shown, 'one overlay: member A\'s, the light reaching it alone').toHaveLength(1);
      expect(shown[0]!.geometry, 'it re-draws member A').toBe(memberA.geometry);
      expect(shown[0]!.parent, 'beside the run, under its parent, as its packet\'s was').toBe(run.parent);
      expect(shown[0]!.matrixWorld.toArray()).toEqual(run.matrixWorld.toArray());
      lights.clear();
    });

    it('an effect light takes a pooled member as a receiver, never the pool draw, and holds it out of the pool while it lives', () => {
      const { view, frame, rail200, rail210, poolDraw } = built(rule);
      const lights = new EffectLights();
      lights.setReceivers(() => [view.group]);
      lights.begin(light(3), [200, 1, 0.3], () => true);
      view.group.updateMatrixWorld(true);
      const receivers = receiversOf(lights);
      expect(receivers.includes(rail200), 'the pooled member is a receiver').toBe(true);
      expect(receivers.includes(poolDraw), 'the pool draw is no receiver').toBe(false);
      const shown = overlaysOf(view.group).filter(shownIn);
      expect(shown, 'one overlay: the member\'s, not a second over the pool\'s copy').toHaveLength(1);
      expect(shown[0]!.geometry).toBe(rail200.geometry);
      expect(shown[0]!.matrixWorld.toArray()).toEqual(rail200.matrixWorld.toArray());
      // Held alone while the light lives (`./drawAlone`): the next sync lets it go. The other placement: the baked pool keeps
      // it; the exact pool lets it go too -- it shares the held one's order (one part), and a gapless pool pools no member
      // tied with a draw that is not one (`./lodPool` `holdsGapless`).
      frame();
      expect([rail200.userData[LOD_POOLED], rail200.layers.mask], 'lit: drawn alone').toEqual([undefined, 1]);
      expect([rail210.userData[LOD_POOLED], rail210.layers.mask], 'unlit').toEqual(rule === true ? [true, 0] : [undefined, 1]);
      lights.clear();
      frame();
      expect([rail200.userData[LOD_POOLED], rail200.layers.mask], 'the light ended: pooled again').toEqual([true, 0]);
    });

    it("a mark clips to a run's member, never the run draw", () => {
      const { view } = built(rule);
      // The clip draws: the run's two members and the two rail placements -- never the run draw nor the pool draw.
      expect(new MarkClipper(view.group).prepare().meshes).toBe(4);
      const a = clipAt(view.group, -0.5, 0.3);
      expect(a.kept, 'member A\'s two triangles, once').toBe(2);
      expect(a.centreFound).toBe(true);
      expect(a.centre[0]).toBeCloseTo(0.25, 6);
    });

    it('a mark clips to a pooled member, never the pool draw', () => {
      const { view, rail200 } = built(rule);
      expect(rail200.userData[LOD_POOLED]).toBe(true);
      expect(new MarkClipper(view.group).prepare().meshes).toBe(4);
      const r = clipAt(view.group, 199.5, 0.3);
      expect(r.kept, 'the member\'s two triangles, once').toBe(2);
      expect(r.centreFound).toBe(true);
      expect(r.centre[0]).toBeCloseTo(0.5, 6);
      // Nothing of the pool's copy anywhere else: a mark at the origin keeps member A's triangles alone.
      expect(clipAt(view.group, -0.5, 0.3).kept).toBe(2);
    });
  },
);
