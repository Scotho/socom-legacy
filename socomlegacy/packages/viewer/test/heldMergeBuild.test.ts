import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InterleavedBufferAttribute, Mesh, type BufferAttribute, type Object3D } from 'three';
import type { MeshBasicNodeMaterial } from 'three/webgpu';
import { DEFAULT_GRID_PARAMS, type LodBand } from '@s2u/scene';
import { NODE_ORDER } from '../src/bodyNodeOrder';
import { HeldBandMesh, type HeldBand } from '../src/heldBand';
import { setHeldMerge } from '../src/heldMerge';
import { colourSlotsOf, DEFAULT_LIGHTING, FALLBACK_RIG } from '../src/lighting';
import type { HeldWeapon, LoadedMap, LoadedMesh } from '../src/loadMap';
import { showScopeNodes } from '../src/sights';
import { buildWorld } from '../src/world';
import { WORLD_VERTEX_STRIDE } from '../src/worldVertices';

/**
 * XBOX-PERF piece 1, the merge (product track over the order: a CPU-side browser adaptation). With the arm on, `held`
 * draws each run of CONSECUTIVE same-key packets (`./heldMerge` `heldRuns`) as one mesh: a one-texture run with the
 * piece's own shared material, a run of several textures with a slot material that picks each vertex's texture by its
 * `texSlot`. The merged data go through the world's own geometry path (interleaved, lit, re-lit on a rig change), so the
 * vertex lanes are the unmerged parts' lanes in order, bit for bit. A unit test cannot rasterize: the pixel half is a
 * browser run on a box.
 */
const OPAQUE = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
/** A switch alpha with no state block: a cutout at half under both states of `blendGraded` (`./materialSpec` `discSpec`). */
const CUTOUT = { bilinear: true, transparent: true, graded: false, opaque: false, gs: null };
const NEAR: LodBand = { nearFade: [0, 0], farFade: [60, 60] };
const FAR: LodBand = { nearFade: [60, 60], farFade: [800, 800] };
const RIG = { ...FALLBACK_RIG, ambient: [0.2, 0.3, 0.4] as [number, number, number] };
const RIG2 = { ...FALLBACK_RIG, directions: [[0, 0.6, 0.8], [1, 0, 0], [0, 0, 0]] as typeof FALLBACK_RIG.directions,
  colours: [[0.9, 0.5, 0.25], [0.125, 0.25, 0.5], [0, 0, 0]] as typeof FALLBACK_RIG.colours };

/** One triangle; every lane a function of `seed`, so the merged order can be read back. */
const part = (textureName: string | null, over: Partial<LoadedMesh> = {}, seed = 0): LoadedMesh => ({
  positions: Float32Array.from({ length: 9 }, (_, i) => seed * 10 + i / 4),
  uvs: Float32Array.from({ length: 6 }, (_, i) => seed + i / 8),
  colors: Float32Array.from({ length: 12 }, (_, i) => 0.25 + ((seed * 7 + i) % 11) / 16),
  normals: Float32Array.from({ length: 9 }, (_, i) => [0.6, 0.8, 0][i % 3]!),
  faceNormals: null, indices: Uint32Array.of(0, 1, 2),
  textureName, fog: true, lit: true, order: 0, orderEnd: 0, cull: true, alternate: false, scroll: null, ...over,
});
const tex = (v: number) => ({ data: new Uint8ClampedArray(16).fill(v), width: 2, height: 2 });
const map = (...weapons: HeldWeapon[]): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null, props: [],
  textures: { 'a.tif': tex(255), 'b.tif': tex(128), 'c.tif': tex(64), 'd.tif': tex(32) },
  textureFlags: { 'a.tif': OPAQUE, 'b.tif': OPAQUE, 'c.tif': CUTOUT, 'd.tif': CUTOUT },
  metersPerUnit: 0.1, lightRig: RIG, origin: [0, 0, 0], detail: {}, grid: DEFAULT_GRID_PARAMS,
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
  weapons: Object.fromEntries(weapons.map((w) => [w.name, w])),
} as LoadedMap);
const gun = (parts: LoadedMesh[]): HeldWeapon => ({ name: 'gun', parts, points: [] });
const meshesOf = (g: Object3D): Mesh[] => g.children.filter((c): c is Mesh => c instanceof Mesh);
const pieces = (m: Mesh): number => (m.userData.heldPieces as number | undefined) ?? 1;
/** A colour attribute's rgba lanes, packed, as `applyLighting` wrote them (an interleaved buffer's slots, or packed). */
const rgba = (m: Mesh): number[] => {
  const attribute = m.geometry.getAttribute('color') as BufferAttribute | InterleavedBufferAttribute;
  const { array, stride, offset } = colourSlotsOf(attribute);
  const out: number[] = [];
  for (let i = 0; i < attribute.count; i++) for (let k = 0; k < 4; k++) out.push(array[i * stride + offset + k]!);
  return out;
};
const lane = (m: Mesh, name: string): number[] => [...(m.geometry.getAttribute(name).array as Float32Array)];

describe('XBOX-PERF piece 1: a held weapon merged in consecutive runs', () => {
  beforeEach(() => setHeldMerge(true));
  afterEach(() => setHeldMerge(true));

  it('on: consecutive same-key parts are one mesh; a one-texture run keeps the shared material', () => {
    const meshes = meshesOf(buildWorld(map(gun([part('a.tif', {}, 0), part('a.tif', {}, 1), part(null), part('a.tif', {}, 2)]))).held('gun')!);
    expect(meshes).toHaveLength(3);
    expect(meshes.map(pieces)).toEqual([2, 1, 1]);
    expect(meshes.map((m) => m.userData[NODE_ORDER])).toEqual([0, 2, 3]);
    expect(meshes[0]!.material).toBe(meshes[2]!.material);          // a.tif's one shared material, merged or not
    expect(meshes[0]!.geometry.getAttribute('texSlot')).toBeUndefined();
    expect(meshes[0]!.geometry.index!.count).toBe(6);
    expect([...meshes[0]!.geometry.index!.array]).toEqual([0, 1, 2, 3, 4, 5]);   // the later part's triangles after
  });

  it('a multi-texture run carries texSlot and a slot material', () => {
    const view = buildWorld(map(gun([part('a.tif', {}, 0), part('b.tif', {}, 1), part('a.tif', {}, 2), part(null), part('a.tif', {}, 3)])));
    const meshes = meshesOf(view.held('gun')!);
    expect(meshes.map(pieces)).toEqual([3, 1, 1]);
    const merged = meshes[0]!, single = meshes[2]!;
    expect(lane(merged, 'texSlot')).toEqual([0, 0, 0, 1, 1, 1, 0, 0, 0]);
    const slot = merged.material as MeshBasicNodeMaterial, shared = single.material as MeshBasicNodeMaterial;
    expect(slot).not.toBe(shared);
    expect(slot.map).toBe(shared.map);                               // slot 0's texture, a.tif
    expect(slot.colorNode).toBeTruthy();
    expect(slot.colorNode).not.toBe(shared.colorNode);
    // the draw state is the shared material's (`apply` put the same spec on both)
    for (const k of ['transparent', 'depthWrite', 'alphaTest', 'side', 'fog', 'blending'] as const) expect(slot[k], k).toBe(shared[k]);
  });

  it('the slot material follows every toggle as its members\' materials do', () => {
    const view = buildWorld(map(gun([part('a.tif', {}, 0), part('b.tif', {}, 1), part(null), part('a.tif', {}, 2)])));
    const meshes = meshesOf(view.held('gun')!);
    const slot = meshes[0]!.material as MeshBasicNodeMaterial, member = meshes[2]!.material as MeshBasicNodeMaterial;
    expect(meshes[0]!.geometry.getAttribute('texSlot')).toBeDefined();
    expect(slot).not.toBe(member);
    const STATE = ['transparent', 'depthWrite', 'depthTest', 'alphaTest', 'side', 'fog', 'blending', 'blendSrc', 'blendDst',
      'blendEquation', 'blendSrcAlpha', 'blendDstAlpha', 'blendEquationAlpha'] as const;
    const same = (when: string): void => { for (const k of STATE) expect(slot[k], `${when}: ${k}`).toBe(member[k]); };
    same('built');
    view.setBlendGraded(false); same('blendGraded off');
    view.setBlendGraded(true); same('blendGraded on');
    view.setTextured(false); same('textures off');
    expect(slot.colorNode).toBe(member.colorNode);                    // textures off: the one untextured graph for both
    view.setUntexturedHighlight(true); same('textures off, highlight on');
    expect(slot.colorNode).toBe(member.colorNode);
    view.setTextured(true); same('textures on, highlight on');
    expect(slot.colorNode).not.toBe(member.colorNode);                // textures on: the slot's own select
  });

  it('a cutout run never spans textures', () => {
    const meshes = meshesOf(buildWorld(map(gun([part('c.tif'), part('d.tif'), part('c.tif'), part('c.tif')]))).held('gun')!);
    expect(meshes.map(pieces)).toEqual([1, 1, 2]);
    for (const m of meshes) {
      expect(m.geometry.getAttribute('texSlot')).toBeUndefined();
      expect((m.material as MeshBasicNodeMaterial).alphaTest).toBe(0.5);
    }
    expect(meshes[2]!.material).toBe(meshes[0]!.material);
  });

  it('a banded run is a HeldBandMesh with its band', () => {
    const at = [0, 1, 2] as const;
    const meshes = meshesOf(buildWorld(map(gun([
      part('a.tif', { lod: NEAR, lodAt: at, lodLast: false }), part('b.tif', { lod: NEAR, lodAt: at, lodLast: false }),
      part('a.tif', { lod: FAR, lodAt: at, lodLast: true }), part('a.tif', { lod: FAR, lodAt: at, lodLast: true }),
    ]))).held('gun')!);
    expect(meshes.map(pieces)).toEqual([2, 2]);
    for (const m of meshes) expect(m).toBeInstanceOf(HeldBandMesh);
    expect(meshes.map((m) => (m.userData.heldBand as HeldBand).band)).toEqual([NEAR, FAR]);
    expect(meshes.map((m) => (m.userData.heldBand as HeldBand).last)).toEqual([false, true]);
    expect((meshes[0]!.userData.heldBand as HeldBand).at).toEqual(at);
  });

  it('the scope run hides as one under showScopeNodes', () => {
    const g = buildWorld(map(gun([part('a.tif'), part('a.tif', { node: 'scope' }), part('b.tif', { node: 'scope' }), part('a.tif'),
      part('a.tif', { node: 'thermal_scope' })]))).held('gun')!;
    const meshes = meshesOf(g);
    expect(meshes.map(pieces)).toEqual([1, 2, 1, 1]);
    const scope = meshes.find((m) => m.userData.node === 'scope')!;
    expect(pieces(scope)).toBe(2);
    showScopeNodes(g, [101, 15, 195], 101);                           // a sniper with the thermal scope in the kit
    expect(scope.visible).toBe(false);
    expect(meshes.find((m) => m.userData.node === 'thermal_scope')!.visible).toBe(true);
    showScopeNodes(g, [101, 15, 121], 101);
    expect(scope.visible).toBe(true);
  });

  it("the merged geometry is interleaved, and after a rig change its colour lane equals the unmerged parts' lanes in order, bit for bit", () => {
    const parts = () => [part('a.tif', {}, 1), part('b.tif', { lit: true }, 2), part('a.tif', {}, 3)];
    const on = buildWorld(map(gun(parts())));
    const [merged] = meshesOf(on.held('gun')!);                      // `held` reads the switch when it builds the model
    setHeldMerge(false);
    const off = buildWorld(map(gun(parts())));
    const separate = meshesOf(off.held('gun')!);
    setHeldMerge(true);
    expect(pieces(merged!)).toBe(3);
    expect(separate).toHaveLength(3);
    const position = merged!.geometry.getAttribute('position');
    expect(position).toBeInstanceOf(InterleavedBufferAttribute);
    expect((position as InterleavedBufferAttribute).data.stride).toBe(WORLD_VERTEX_STRIDE);
    expect(position.count).toBe(9);
    const check = (): void => {
      expect(rgba(merged!)).toEqual(separate.flatMap(rgba));
      expect(lane(merged!, 'carriedSun')).toEqual(separate.flatMap((m) => lane(m, 'carriedSun')));
    };
    check();
    const before = rgba(merged!);
    for (const view of [on, off]) view.setLighting({ ...DEFAULT_LIGHTING, rig: RIG2 });
    expect(rgba(merged!)).not.toEqual(before);                         // the rig change re-lit the merged draw
    check();
  });

  it("heldPieces sums to the weapon's packets", () => {
    const parts = [part('a.tif'), part('a.tif'), part('b.tif'), part(null), part('c.tif'), part('c.tif'), part('a.tif', { node: 'silencer' }),
      part('a.tif', { cull: false }), part('a.tif'), part('b.tif', { node: 'scope' })];
    const meshes = meshesOf(buildWorld(map(gun(parts))).held('gun')!);
    expect(meshes.length).toBeLessThan(parts.length);
    expect(meshes.reduce((n, m) => n + pieces(m), 0)).toBe(parts.length);
    for (const m of meshes) expect(m.userData.heldPieces).toBeGreaterThanOrEqual(1);
  });

  it('dispose frees merged geometry and slot materials', () => {
    const view = buildWorld(map(gun([part('a.tif'), part('b.tif'), part('a.tif')])));
    const [merged] = meshesOf(view.held('gun')!);
    expect(merged!.geometry.getAttribute('texSlot')).toBeDefined();
    const freed = { geometry: 0, material: 0 };
    merged!.geometry.addEventListener('dispose', () => { freed.geometry++; });
    (merged!.material as MeshBasicNodeMaterial).addEventListener('dispose', () => { freed.material++; });
    view.dispose();
    expect(freed).toEqual({ geometry: 1, material: 1 });
  });
});
