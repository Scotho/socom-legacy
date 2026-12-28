import { afterEach, describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { DEFAULT_GRID_PARAMS, type LodBand } from '@s2u/scene';
import { buildWorld } from '../src/world';
import { makeLodPool, setLodPool } from '../src/lodPool';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER, setWorldMerge } from '../src/worldMerge';
import { RUN_DRAW, RUN_MEMBER } from '../src/runMembers';
import { LOD_POOLED } from '../src/drawAlone';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';
import type { TextureFlags } from '../src/materialSpec';

/**
 * XBOX-PERF piece 2's admission meets piece 5 (product track: both are browser adaptations; the pool's development switch
 * stays OFF in a match and is turned on here by its test setter alone). The world merge draws a SINGLE placement's run of
 * packets as one mesh; a banded single placement is drawn by the props loop's per-placement banded branch
 * (`./world`: `band && (count === 1 || lodRamped(band))`), the very branch whose draws the pool's census records. So one
 * placement can be both: a merged run's draw (its members hung under it) and a pool candidate. A run's MEMBER is never a
 * candidate (it is no draw of that branch). The admission refuses both kinds by their flags, at the census record (a run's
 * draw is recorded as pooled under no rule) and in `makeLodPool` (a run's draw or member is never pooled), so neither rests
 * on the run's members happening to be its children; and the census's `pass` stays what it says: a detail or environment
 * pass hung under the draw (`test/lodPoolCensus.devdisc.test.ts` holds `pass === detail || env` on every map).
 */

const geometry = (): BufferGeometry => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(6), 2));
  g.setAttribute('color', new BufferAttribute(new Float32Array(12).fill(1), 4));
  return g;
};

describe("the pool's admission refuses a merged run's draw and member by their flags (makeLodPool)", () => {
  it('the world merge\'s flags are the held runs\' flags (`./runMembers`): one test covers both', () => {
    expect(RUN_DRAW).toBe(PROP_RUN_DRAW);
    expect(RUN_MEMBER).toBe(PROP_RUN_MEMBER);
  });

  for (const exact of [false, true]) {
    it(`a run's draw and a run's member offered to a ${exact ? 'gapless, exact' : 'baked'} pool are never pooled; plain members are`, () => {
      const parent = new Group();
      const material = new MeshBasicMaterial();
      const a = new Mesh(geometry(), material), b = new Mesh(geometry(), material);
      const runDraw = new Mesh(geometry(), material), runMember = new Mesh(geometry(), material);
      runDraw.userData[PROP_RUN_DRAW] = true;
      runMember.userData[PROP_RUN_MEMBER] = true;
      a.position.x = 2; runDraw.position.x = 4; runMember.position.x = 6;
      // The baked pool takes members of one order; the exact one members in ascending orders with no other draw between
      // (`orders`: every walk draw's order, these four's alone), so only the admission can leave one out.
      const all = [a, b, runDraw, runMember];
      if (exact) all.forEach((m, i) => { m.renderOrder = i + 1; });
      const orders = exact ? all.map((m) => m.renderOrder) : undefined;
      parent.add(...all);
      parent.updateMatrixWorld(true);
      const pool = makeLodPool(all, material, parent, 'lod pool', exact ? { exact: true, gapless: true } : {});
      pool.sync(orders);
      pool.sync(orders);
      expect(pool.pooled()).toBe(2);
      for (const m of [a, b]) expect([m.userData[LOD_POOLED], m.layers.mask]).toEqual([true, 0]);
      for (const m of [runDraw, runMember]) expect([m.userData[LOD_POOLED], m.layers.mask]).toEqual([undefined, 1]);
      pool.dispose();
    });
  }
});

const HIGH: LodBand = { nearFade: [0, 0], farFade: [100, 120] };
const rgba = () => ({ data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 });
const solid: TextureFlags = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const packet = (order: number, x: number): LoadedMesh => ({
  positions: new Float32Array([x, 0, 0, x + 1, 0, 0, x, 1, 0]), uvs: new Float32Array(6), colors: new Float32Array(12).fill(1),
  normals: null, faceNormals: null, indices: new Uint32Array([0, 1, 2]), textureName: 'rail.tif', fog: true, lit: false, order,
  orderEnd: order, cull: true, alternate: false, scroll: null,
});
const along = (xs: readonly number[]): Float32Array => Float32Array.from(xs.flatMap((x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]));
/**
 * The lamp: ONE banded placement, two packets of one key at places 600 and 601 -- a merged run drawn by the per-placement
 * banded branch. The rails: two banded placements of the same texture (the same material) at place 768.
 */
const map = (): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', grid: DEFAULT_GRID_PARAMS, slots: [], world: [], lines: null,
  props: [
    { modelName: 'lamp', parts: [packet(600, 0), packet(601, 2)], matrices: along([20]), order: 600, alternate: false, facade: 0, lod: HIGH },
    { modelName: 'rail', parts: [packet(768, 0)], matrices: along([0, 10]), order: 768, alternate: false, facade: 0, lod: HIGH },
  ],
  textures: { 'rail.tif': rgba() }, textureFlags: { 'rail.tif': solid },
  envMaterials: [], detail: {}, metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0],
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as unknown as LoadedMap);

afterEach(() => { setLodPool(false); setWorldMerge(true); });

describe("the pool's census and a banded single placement's merged run (the world merge ON, its default)", () => {
  for (const rule of [false, true, 'gapless'] as const) {
    it(`the pool ${rule === false ? 'OFF' : `ON (${rule === true ? '1' : 'gapless'})`}: the run's draw is recorded, pooled under no rule, its pass its passes alone; no member recorded; none pooled`, () => {
      setWorldMerge(true);
      setLodPool(rule);
      const view = buildWorld(map());
      for (const task of [...view.revealWorld, ...view.revealProps]) task();
      new Scene().add(view.group);
      const camera = new PerspectiveCamera();
      camera.position.set(10, 5, 0);
      camera.updateMatrixWorld();
      view.startLodPool!();
      view.frame(camera, 0);
      view.frame(camera, 0);
      const meshes: Mesh[] = [];
      view.group.traverse((o) => { if ((o as Mesh).isMesh) meshes.push(o as Mesh); });
      // The premise: the lamp's packets are one merged run, drawn by the per-placement banded branch, its members under it.
      const run = meshes.filter((m) => m.userData[PROP_RUN_DRAW] === true);
      expect(run.map((m) => m.name)).toEqual(['lamp (lod)']);
      const members = meshes.filter((m) => m.userData[PROP_RUN_MEMBER] === true);
      expect(members).toHaveLength(2);
      const stats = view.lodPoolStats!();
      const drawn = stats.draws.map((d) => d.mesh);
      expect(drawn.includes(run[0]!), 'the run\'s draw is a per-placement banded draw: recorded').toBe(true);
      expect(members.some((m) => drawn.includes(m)), 'a run\'s member is never recorded').toBe(false);
      for (const d of stats.draws) expect(d.pass, `${d.model}: pass is a detail or environment pass hung under it`).toBe(d.detail || d.env);
      const lamp = stats.draws.find((d) => d.mesh === run[0])!;
      expect([lamp.shape, lamp.pass], 'the run\'s draw: pooled under no rule').toEqual([null, false]);
      const at = stats.draws.indexOf(lamp);
      for (const r of ['material', 'part', 'partBare', 'gapless'] as const) {
        expect(stats.rules[r].pools.flat().includes(at), `${r}: the run's draw in a pool`).toBe(false);
      }
      // Whatever the switch: the run's draw stays on the cameras' layer, its members on none, none flagged pooled.
      expect([run[0]!.userData[LOD_POOLED], run[0]!.layers.mask]).toEqual([undefined, 1]);
      for (const m of members) expect([m.userData[LOD_POOLED], m.layers.mask]).toEqual([undefined, 0]);
      if (rule !== false) expect(stats.pooled, 'the rails are pooled beside it').toBe(2);
      view.dispose();
    });
  }
});
