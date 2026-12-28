import { describe, expect, it } from 'vitest';
import { InstancedMesh, Mesh } from 'three';
import { DEFAULT_GRID_PARAMS } from '@s2u/scene';
import { buildWorld } from '../src/world';
import { SCOPE_NODE, SILENCER_NODE, THERMAL_SCOPE_NODE } from '../src/sights';
import { propMergeRefusal, propRunKey, propRuns, setWorldMerge, type PropEntry } from '../src/worldMerge';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';

/**
 * XBOX-PERF piece 5, the world half of the owner's #980 fixes (the held merge's review: `./heldMerge` `heldMergeRefusal`
 * and `heldMergeKey`).
 * (b) A KIT NODE's pieces one draw each: the held merge refuses the thermal scope's and the silencer's pieces ('kit') and
 * keys the plain scope's apart, because the kit (`./sights` `showScopeNodes`) shows and hides a piece by its node. A world
 * part carries no node today (`LoadedMesh.node`: "Absent on the world's"), so this is a guard: should one ever carry it,
 * the world merge refuses the same kit pieces and never runs two nodes' pieces into one draw.
 * (a) min != mag: the held and body merges refuse it because their draw SELECTS one of several textures per vertex, and
 * inside the select the min/mag choice is not reliable (`./bodyView` `mergeKey`). A world run selects nothing: its key
 * holds the texture and every field `materialFor` reads, so it draws through the packets' own material and texture --
 * pinned here (the same material object as a lone packet of the same key), not refused.
 */

const ENTRY: PropEntry = { facade: 0, lod: null };
const part = (over: Partial<LoadedMesh> = {}, order = 512): LoadedMesh => ({
  positions: Float32Array.of(order, 0, 0, order + 1, 0, 0, order, 1, 0), uvs: new Float32Array(6),
  colors: new Float32Array(12).fill(0.5), normals: null, faceNormals: null, indices: Uint32Array.of(0, 1, 2),
  textureName: 'crate.tif', fog: true, lit: false, order, orderEnd: order, cull: true, alternate: false, scroll: null,
  ...over,
});

describe("XBOX-PERF piece 5, #980's world half (b): a kit node's pieces stay one draw each", () => {
  it("the thermal scope's and the silencer's pieces are refused ('kit'), as the held merge refuses them", () => {
    expect(propMergeRefusal(part({ node: THERMAL_SCOPE_NODE }), ENTRY)).toBe('kit');
    expect(propMergeRefusal(part({ node: SILENCER_NODE }), ENTRY)).toBe('kit');
    expect(propRunKey(part({ node: THERMAL_SCOPE_NODE }), ENTRY, {})).toBeNull();
  });

  it("pieces of two nodes never share a key, so never a run; the world's (no node) key as before", () => {
    expect(propRunKey(part({ node: SCOPE_NODE }), ENTRY, {})).not.toBe(propRunKey(part({ node: 'receiver' }), ENTRY, {}));
    expect(propRunKey(part({ node: SCOPE_NODE }), ENTRY, {})).not.toBe(propRunKey(part(), ENTRY, {}));
    const parts = [part({ node: SCOPE_NODE }, 1), part({ node: 'receiver' }, 2)];
    expect(propRuns(parts, (p) => propRunKey(p, ENTRY, {})).map((r) => r.members.length)).toEqual([1, 1]);
    expect(propRunKey(part({ node: 'receiver' }), ENTRY, {})).toBe(propRunKey(part({ node: 'receiver' }), ENTRY, {}));
    expect(propRunKey(part(), ENTRY, {})).not.toBeNull();
  });
});

describe("XBOX-PERF piece 5, #980's world half (a): a run draws through its packets' own material (no select)", () => {
  it("in one build, a merged run's material is the very object a lone packet of the same key is drawn with", () => {
    const TEX = { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 };
    const FLAGS = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
    const at = (x: number): Float32Array => Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1);
    const entry = (modelName: string, parts: LoadedMesh[], x: number): LoadedMap['props'][number] =>
      ({ modelName, parts, matrices: at(x), order: parts[0]!.order, alternate: false, facade: 0, lod: null }) as LoadedMap['props'][number];
    const map = {
      archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null,
      props: [entry('run', [part({}, 512), part({}, 513)], 0), entry('lone', [part({}, 600)], 20)],
      textures: { 'crate.tif': TEX }, textureFlags: { 'crate.tif': FLAGS },
      metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0], detail: {}, envMaterials: [], grid: DEFAULT_GRID_PARAMS,
      collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
      slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
    } as unknown as LoadedMap;
    setWorldMerge(true);
    const view = buildWorld(map);
    for (const task of view.revealProps) task();
    const mesh = (name: string): Mesh => view.group.children.find((c): c is Mesh => c instanceof Mesh && !(c instanceof InstancedMesh) && c.name === name)!;
    expect(mesh('run').userData['propPieces']).toBe(2);
    expect(mesh('lone').userData['propPieces']).toBeUndefined();
    expect(mesh('run').material).toBe(mesh('lone').material);
    expect(mesh('run').geometry.getAttribute('texSlot')).toBeUndefined();
  });
});
