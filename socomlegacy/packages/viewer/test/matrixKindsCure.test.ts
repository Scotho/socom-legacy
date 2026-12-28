import '../src/threeMeetingPlacesInstall';   // FIRST, exactly as an entry does: three's meeting places are closed before any three code runs
import { describe, expect, it } from 'vitest';
import { census, kindOf, offKind } from './support/v8Kinds';
import { Matrix3, Matrix4, Object3D, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { EffectData } from '../src/effectData';
import { Effects } from '../src/effects';

/**
 * XBOX-PERF piece 3 (a test instrument, product track; no original): THE PROOF. The page's chain in small (after
 * origin/agent/xp-lab's tools/lab/xp-matrix/e2.mjs, its `spreadBase`): a scene graph of some five thousand objects
 * updated every frame, and every frame the feeders' shapes -- `new Matrix4().fromArray` handed a structured clone's
 * plain array (the posted feeder), packed double arrays and Float32Arrays, one object's `matrixWorld` cloned (the
 * page's idiom: src/turretHook.ts:58 `o.matrixWorld.clone()`, src/forge/page.ts:4475 `hit.object.matrixWorld.clone()`),
 * `root.updateMatrixWorld()`, a `modelViewMatrix.multiplyMatrices` and a normal matrix per mesh -- and once the page's
 * real feeder, `Effects.setData` with a structured clone's EffectData holding one scene node as a plain array. With
 * three's meeting places closed (`../src/threeMeetingPlacesInstall`, imported first), after 400 frames every SAMPLED
 * matrix array is PACKED_DOUBLE (V8's unboxed double kind, no holes): the case below asserts it of its `live` list,
 * 22,117 arrays. With them open, the chain turns most of them tagged (HOLEY_ELEMENTS):
 * `matrixKindsMechanism.test.ts` is the canary that V8 still does that here.
 *
 * WHAT IS LIVE AND OUTSIDE THE SAMPLE: the retained clone `kept` (one Matrix4, the last frame's), `scratch` (one
 * Matrix4), the 4,000 Matrix3 of the map `nm`, and each frame's transient clones (`node`, the `nm` clone), which
 * nothing holds once their frame ends. The second census below takes `kept`, `scratch` and each `nm` value (4,002
 * arrays) and prints their kinds; the transient clones are in no census.
 *
 * Values are not this test's subject (the replacements store the same doubles: threeMeetingPlaces.test.ts).
 */

const FRAMES = 400;

// The scene's construction, and from it the number of matrix arrays the proof samples.
const GROUPS = 40, CHILDREN_A_GROUP = 25, MESHES_A_CHILD = 4;
const OBJECTS = GROUPS * (1 + CHILDREN_A_GROUP * (1 + MESHES_A_CHILD));   // 5,040: groups, children and meshes
const MESHES = GROUPS * CHILDREN_A_GROUP * MESHES_A_CHILD;                // 4,000
const CAMERA_ARRAYS = 4;                                                  // matrix, matrixWorld, matrixWorldInverse, projectionMatrix
const EFFECT_SCENE_NODES = 1;                                             // the one scene node handed to Effects.setData
const FRAME_SCENE_NODES = 32;                                             // the frame's sceneNodes list
// two arrays an object (matrix, matrixWorld), three a mesh (modelViewMatrix, normalMatrix, its own mv matrix)
const EXPECTED_LIVE = OBJECTS * 2 + MESHES * 3 + CAMERA_ARRAYS + EFFECT_SCENE_NODES + FRAME_SCENE_NODES;   // 22,117

const plainMatrix = (k: number): number[] => {
  const c = Math.cos(0.1 + k * 0.001), s = Math.sin(0.1 + k * 0.001);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 1.5 + k * 0.01, 2.5, 3.5, 1];
};
const packedDoubles = (k: number): number[] => {
  const a: number[] = [];
  for (const v of plainMatrix(k)) a.push(v);
  a[12] = 1.25 + k * 0.01;
  return a;
};

describe('the matrix kinds cure: the page chain in small, meeting places closed', () => {
  it(`after ${FRAMES} frames every SAMPLED matrix array is PACKED_DOUBLE`, () => {
    const root = new Object3D();
    const objs: Object3D[] = [], meshes: Object3D[] = [];
    const axis = new Vector3(0.3, 0.9, 0.3).normalize();
    const place = (o: Object3D, k: number): void => {
      o.position.set(1.5 + (k % 17) * 0.75, 0.25 + (k % 5) * 0.5, -2.5 + (k % 11) * 1.25);
      o.quaternion.setFromAxisAngle(axis, 0.1 + k * 0.013);
      o.scale.set(1.25, 1.25, 1.25);
    };
    let k = 0;
    for (let g = 0; g < GROUPS; g++) {
      const G = new Object3D(); place(G, k++); root.add(G); objs.push(G);
      for (let c = 0; c < CHILDREN_A_GROUP; c++) {
        const C = new Object3D(); place(C, k++); G.add(C); objs.push(C);
        for (let d = 0; d < MESHES_A_CHILD; d++) { const D = new Object3D(); place(D, k++); C.add(D); objs.push(D); meshes.push(D); }
      }
    }
    const cam = new PerspectiveCamera(50, 1.5, 0.1, 1000); root.add(cam);
    const look = new Vector3(3.5, 0.25, -1.5);
    const mv = new Map<Object3D, Matrix4>(), nm = new Map<Object3D, Matrix3>();
    for (const o of meshes) { mv.set(o, new Matrix4()); nm.set(o, new Matrix3()); }

    // The page's real feeder, once: a scene node's sixteen numbers as a plain array through a structured clone (the
    // posted shape before part (ii) of this head; kept here so the proof holds whatever the worker posts).
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(structuredClone({
      archive: 'T', models: [], textures: [], absent: [], materials: ['UNKNOWN'], defaultMaterial: 0, marks: [], footprints: [],
      ambient: [], sceneNodes: [['r_tower_flames', plainMatrix(7)]], hitAnims: [], missing: [], programs: [],
    }) as unknown as EffectData);
    const fxNodes = (fx as unknown as { sceneNodes: Map<string, Matrix4> }).sceneNodes;
    expect(fxNodes.size).toBe(EFFECT_SCENE_NODES);

    const sceneNodes: Matrix4[] = [];
    const scratch = new Matrix4(), p = new Vector3(), q = new Quaternion(), s = new Vector3(), col = new Vector3();
    let kept: Matrix4 | null = null;
    for (let f = 0; f < FRAMES; f++) {
      for (let i = f % 7; i < objs.length; i += 7) { const o = objs[i]!; o.position.x += 0.01; o.quaternion.setFromAxisAngle(axis, f * 0.01 + i); }
      // the feeders
      if (f % 50 === 0) {
        sceneNodes.length = 0;
        for (let i = 0; i < FRAME_SCENE_NODES; i++) sceneNodes.push(new Matrix4().fromArray(i % 2 === 0 ? structuredClone(plainMatrix(i)) : packedDoubles(i)));
      }
      for (let i = 0; i < 4; i++) scratch.fromArray(new Float32Array(packedDoubles(f + i))).decompose(p, q, s);
      kept = objs[(f * 13) % objs.length]!.matrixWorld.clone();                                     // the page's idiom
      const node = sceneNodes[f % sceneNodes.length]!.clone();
      col.setFromMatrixColumn(node, 3);
      nm.get(meshes[f % meshes.length]!)!.clone();
      // the frame
      cam.position.set(10.5 + Math.sin(f * 0.01), 6.5, 12.5); cam.lookAt(look);
      root.updateMatrixWorld();
      for (const o of meshes) {
        const m = mv.get(o)!;
        o.modelViewMatrix.multiplyMatrices(cam.matrixWorldInverse, o.matrixWorld);
        m.multiplyMatrices(cam.matrixWorldInverse, o.matrixWorld);
        o.normalMatrix.getNormalMatrix(o.modelViewMatrix);
        void new Vector3().setFromMatrixScale(o.matrixWorld);
      }
    }
    expect(kept).not.toBeNull();

    const live: unknown[] = [];
    for (const o of objs) live.push(o.matrix.elements, o.matrixWorld.elements);
    for (const o of meshes) live.push(o.modelViewMatrix.elements, o.normalMatrix.elements, mv.get(o)!.elements);
    live.push(cam.matrix.elements, cam.matrixWorld.elements, cam.matrixWorldInverse.elements, cam.projectionMatrix.elements);
    for (const m of fxNodes.values()) live.push(m.elements);
    for (const m of sceneNodes) live.push(m.elements);
    const c = census(live);
    console.log(`matrixKindsCure: ${c.total} sampled matrix arrays, by kind: ${JSON.stringify(c.byKind)}`);
    expect(EXPECTED_LIVE).toBe(22_117);
    expect(objs.length).toBe(OBJECTS);
    expect(meshes.length).toBe(MESHES);
    expect(c.total).toBe(EXPECTED_LIVE);
    const off = `${c.tagged} of ${c.total} sampled matrix arrays are HOLEY_ELEMENTS or another tagged kind; `
      + `every SAMPLED one must be PACKED_DOUBLE; by kind: ${JSON.stringify(c.byKind)}`;
    expect(offKind(c), off).toEqual({});
    expect(c.byKind).toEqual({ PACKED_DOUBLE: EXPECTED_LIVE });

    // The second census: the unsampled arrays this case can reach. PACKED_DOUBLE is NOT required of them: an `nm`
    // value is an identity Matrix3 this case only clones and does not write, so its array may still be in the kind
    // its constructor left it in (a run of 2026-12-13 printed PACKED_DOUBLE for the 4,002). What is asserted is that
    // the census counts no tagged kind, no HOLEY kind and no OTHER among them.
    const unsampled: unknown[] = [kept!.elements, scratch.elements];
    for (const m of nm.values()) unsampled.push(m.elements);
    const u = census(unsampled);
    const kinds = JSON.stringify(u.byKind);
    console.log(`matrixKindsCure: ${u.total} unsampled matrix arrays (kept, scratch, nm), by kind: ${kinds}`);
    expect(u.total).toBe(2 + MESHES);
    expect(u.tagged, `unsampled, by kind: ${JSON.stringify(u.byKind)}`).toBe(0);
    expect(Object.keys(u.byKind).filter((kind) => kind.startsWith('HOLEY') || kind === 'OTHER')).toEqual([]);
  }, 120_000);
});

describe("the proof's bar is exact", () => {
  it('a census of PACKED_DOUBLE arrays only gives {}', () => {
    const a = [1.5, 2.5, 3.5], b = [0.25, 0.5];
    expect(kindOf(a)).toBe('PACKED_DOUBLE');
    expect(kindOf(b)).toBe('PACKED_DOUBLE');
    expect(offKind(census([a, b]))).toEqual({});
  });
  it('a HOLEY_DOUBLE array is reported', () => {
    const a = [1.5, 2.5]; a[5] = 3.5;
    expect(kindOf(a)).toBe('HOLEY_DOUBLE');
    expect(offKind(census([[1.5, 2.5, 3.5], a]))).toEqual({ HOLEY_DOUBLE: 1 });
  });
  it('a PACKED_SMI array is reported', () => {
    const a = [1, 2, 3];
    expect(kindOf(a)).toBe('PACKED_SMI');
    expect(offKind(census([[1.5, 2.5, 3.5], a]))).toEqual({ PACKED_SMI: 1 });
  });
  it('a tagged array (a structured clone: HOLEY_ELEMENTS) is reported', () => {
    const a = structuredClone([1.5, 2.5, 3.5]);
    expect(kindOf(a)).toBe('HOLEY_ELEMENTS');
    expect(offKind(census([[1.5, 2.5, 3.5], a]))).toEqual({ HOLEY_ELEMENTS: 1 });
  });
  it('an unrecognised kind is reported', () => {
    expect(offKind({ byKind: { PACKED_DOUBLE: 3, OTHER: 1 } })).toEqual({ OTHER: 1 });
    expect(offKind({ byKind: { PACKED_DOUBLE: 3, object: 1 } })).toEqual({ object: 1 });
  });
});
