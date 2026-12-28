import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Group, Mesh, Object3D, PerspectiveCamera, Scene, type Camera } from 'three';
import { DEFAULT_GRID_PARAMS } from '@s2u/scene';
import {
  installNodeOrderSort, nodeOrderCompare, nodeOrderRoot, NODE_ORDER, NODE_ORDER_PARENT, type OpaqueItem,
} from '../src/bodyNodeOrder';
import { setHeldMerge } from '../src/heldMerge';
import type { HeldWeapon, LoadedMap, LoadedMesh } from '../src/loadMap';
import { buildWorld } from '../src/world';

/**
 * XBOX-PERF piece 1, the order (GUARDED: draw order; research 459 sections 2.1-2.4, a READING: `FUN_003374c0`,
 * `FUN_003389c0` draw a model's opaque visuals unsorted, in array order; the controller's R1184). With the arm on, every
 * piece `held` makes is tagged with its index in `data.parts` and sorts at its PARENT GROUP's depth (the weapon's root, or
 * a `clone(true)` copy's own), among one weapon's pieces by that index (`HELD_ORDER_OWN_MODEL_READING`: the weapon as its
 * own model; nothing asserted against its holder's body). The thermal scope (the owner's R508 (2)) and the silencer stay
 * untagged. A unit test cannot rasterize: the order is asserted through the sort that decides it.
 *
 * The parts alternate textured and untextured, so no two are ever one merged run: these cases hold with the merge too.
 */
const part = (textureName: string | null, over: Partial<LoadedMesh> = {}): LoadedMesh => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), uvs: new Float32Array(6),
  colors: new Float32Array(12).fill(1), normals: null, faceNormals: null, indices: new Uint32Array([0, 1, 2]),
  textureName, fog: true, lit: false, order: 0, orderEnd: 0, cull: true, alternate: false, scroll: null, ...over,
});
const OPAQUE = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const map = (...weapons: HeldWeapon[]): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null, props: [],
  textures: { 'a.tif': { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 }, 'b.tif': { data: new Uint8ClampedArray(16).fill(128), width: 2, height: 2 } },
  textureFlags: { 'a.tif': OPAQUE, 'b.tif': OPAQUE },
  metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0], detail: {}, grid: DEFAULT_GRID_PARAMS,
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
  weapons: Object.fromEntries(weapons.map((w) => [w.name, w])),
} as LoadedMap);
const gun = (name = 'gun'): HeldWeapon => ({ name, parts: [part('a.tif'), part(null), part('b.tif'), part(null)], points: [] });
const meshesOf = (g: Object3D): Mesh[] => g.children.filter((c): c is Mesh => c instanceof Mesh);
const item = (object: Object3D, z: number): OpaqueItem => ({ object, groupOrder: 0, renderOrder: 0, z, id: object.id });
const fakeRenderer = () => {
  let sort: ((a: OpaqueItem, b: OpaqueItem) => number) | null = null;
  const r = {
    inner: null as null | (() => void),
    setOpaqueSort(f: typeof sort) { sort = f; },
    render(_s: Scene | Object3D, _c: Camera): unknown { r.inner?.(); return undefined; },
    sort: () => sort!,
  };
  return r;
};

describe('XBOX-PERF piece 1: a held weapon in stored order (research 459, a reading)', () => {
  beforeEach(() => setHeldMerge(true));
  afterEach(() => setHeldMerge(true));

  it("a held piece sorts at its parent group's depth, by stored index", () => {
    const near = buildWorld(map(gun())).held('gun')!;
    const pieces = meshesOf(near);
    expect(pieces.map((m) => m.userData[NODE_ORDER])).toEqual([0, 1, 2, 3]);
    for (const m of pieces) {
      expect(m.userData[NODE_ORDER_PARENT]).toBe(true);
      expect(nodeOrderRoot(m)).toBe(near);
    }
    // One weapon: whatever the pieces' own depths, the stored index orders them.
    const own = pieces.map((m, i) => item(m, 0.9 - i * 0.1)).sort(nodeOrderCompare((i) => (nodeOrderRoot(i.object) ? 0.5 : i.z)));
    expect(own.map((i) => i.object.userData[NODE_ORDER])).toEqual([0, 1, 2, 3]);
    // Two weapons: each piece takes its ROOT's depth through the render's camera, not its own.
    const far = near.clone(true);
    near.position.set(0, 0, -2); far.position.set(0, 0, -20);
    near.updateMatrixWorld(true); far.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100); camera.updateMatrixWorld(true);
    const r = fakeRenderer();
    installNodeOrderSort(r);
    let order: Object3D[] = [];
    r.inner = () => { order = [item(meshesOf(far)[0]!, 0.1), item(meshesOf(near)[0]!, 0.9)].sort(r.sort()).map((i) => i.object); };
    r.render(new Scene(), camera);
    expect(order).toEqual([meshesOf(near)[0], meshesOf(far)[0]]);   // its own z says far first; the roots say near first
  });

  it('a clone(true) keeps the tag and resolves its own parent', () => {
    // three's `Object3D.copy` passes `userData` through JSON (r186): an object reference would not survive a copy as the
    // object -- which is why the held tag is a number and a flag, never the root itself.
    const o = new Object3D();
    o.userData.ref = new Group();
    const copied = o.clone();
    expect(copied.userData.ref).not.toBe(o.userData.ref);
    expect(copied.userData.ref).not.toBeInstanceOf(Object3D);
    const g = buildWorld(map(gun())).held('gun')!;
    const copy = g.clone(true);              // as `./sights` `cloneHeld` and `dropCopy` make another player's weapon
    const [ours, theirs] = [meshesOf(g), meshesOf(copy)];
    expect(theirs.map((m) => m.userData[NODE_ORDER])).toEqual(ours.map((m) => m.userData[NODE_ORDER]));
    for (const m of theirs) {
      expect(m.userData[NODE_ORDER_PARENT]).toBe(true);
      expect(nodeOrderRoot(m)).toBe(copy);
    }
  });

  it('thermal_scope and silencer pieces are untagged', () => {
    const weapon: HeldWeapon = { name: 'sniper', points: [], parts: [part('a.tif'), part('a.tif', { node: 'thermal_scope' }), part(null),
      part('a.tif', { node: 'silencer' }), part('b.tif', { node: 'scope' })] };
    const meshes = meshesOf(buildWorld(map(weapon)).held('sniper')!);
    const byNode = (node: string): Mesh => meshes.find((m) => m.userData.node === node)!;
    for (const node of ['thermal_scope', 'silencer']) {
      expect(byNode(node).userData[NODE_ORDER], node).toBeUndefined();
      expect(byNode(node).userData[NODE_ORDER_PARENT], node).toBeUndefined();
      expect(nodeOrderRoot(byNode(node)), node).toBeUndefined();
    }
    expect(byNode('scope').userData[NODE_ORDER]).toBe(4);
    expect(meshes.filter((m) => m.userData[NODE_ORDER] !== undefined).map((m) => m.userData[NODE_ORDER])).toEqual([0, 2, 4]);
  });

  it('two weapons at one depth never interleave', () => {
    // Own depths that interleave the two weapons under three's key: a0 < b0 < a1 < b1 < ... The roots share one depth.
    const zOf = (i: OpaqueItem): number => (nodeOrderRoot(i.object) ? 0.25 : i.z);
    const sortedOf = (a: Mesh[], b: Mesh[]): Object3D[] =>
      a.flatMap((m, k) => [item(m, 0.1 + k * 0.2), item(b[k]!, 0.2 + k * 0.2)]).reverse().sort(nodeOrderCompare(zOf)).map((i) => i.object);
    const contiguous = (sorted: Object3D[], a: Mesh[], b: Mesh[]): boolean => {
      const first = sorted[0] === a[0] ? a : b, second = first === a ? b : a;
      return sorted.every((o, i) => o === [...first, ...second][i]);
    };
    const tagged = buildWorld(map(gun('a'), gun('b')));
    const [ta, tb] = [meshesOf(tagged.held('a')!), meshesOf(tagged.held('b')!)];
    expect(contiguous(sortedOf(ta, tb), ta, tb)).toBe(true);
    // The control: the same items untagged (the switch off) interleave by their own depths.
    setHeldMerge(false);
    const plain = buildWorld(map(gun('a'), gun('b')));
    const [pa, pb] = [meshesOf(plain.held('a')!), meshesOf(plain.held('b')!)];
    const untagged = sortedOf(pa, pb);
    expect(contiguous(untagged, pa, pb)).toBe(false);
    expect(untagged).toEqual(pa.flatMap((m, k) => [m, pb[k]!]));
  });

  it('an opaque piece refused for a mip chain stays tagged', () => {
    // Opaque, with a GS block asking for a mip chain: blend none and mipmaps true under both states of `blendGraded`
    // (`./materialSpec` `discSpec`), so `heldMergeRefusal` refuses it for 'blend' -- yet it is an opaque visual of the model
    // (research 459 sections 2.1-2.4) and keeps its stored index.
    const weapon: HeldWeapon = { name: 'mipped', points: [], parts: [part('a.tif'), part('m.tif'), part(null)] };
    const m = map(weapon);
    m.textures['m.tif'] = { data: new Uint8ClampedArray(16).fill(200), width: 2, height: 2 };
    m.textureFlags['m.tif'] = { bilinear: true, transparent: false, graded: false, opaque: true,
      gs: { blend: 'source', alphaTest: null, depthTest: true, bilinear: true, mipmaps: true, levels: 1, wrapS: 'repeat', wrapT: 'repeat' } };
    const meshes = meshesOf(buildWorld(m).held('mipped')!);
    expect(meshes).toHaveLength(3);
    expect(meshes.map((x) => x.userData[NODE_ORDER])).toEqual([0, 1, 2]);
    expect(nodeOrderRoot(meshes[1]!)).toBe(meshes[1]!.parent);
  });

  it('a piece whose material can blend is untagged', () => {
    // A ramp with no state block: blended (source) with `blendGraded` on (`./materialSpec` `discSpec`), so the original
    // files it in the alpha list (research 459 section 2.2), never in stored order; its neighbours keep their tags.
    const weapon: HeldWeapon = { name: 'glow', points: [], parts: [part('a.tif'), part('r.tif'), part(null)] };
    const m = map(weapon);
    m.textures['r.tif'] = { data: new Uint8ClampedArray(16).fill(128), width: 2, height: 2 };
    m.textureFlags['r.tif'] = { bilinear: true, transparent: true, graded: true, opaque: false, gs: null };
    const meshes = meshesOf(buildWorld(m).held('glow')!);
    expect(meshes).toHaveLength(3);
    expect(meshes.map((x) => x.userData[NODE_ORDER])).toEqual([0, undefined, 2]);
    expect(nodeOrderRoot(meshes[1]!)).toBeUndefined();
    expect(meshes[1]!.userData.heldPieces).toBe(1);
  });

  it('switch off: nothing tagged', () => {
    setHeldMerge(false);
    const g = buildWorld(map(gun())).held('gun')!;
    for (const m of meshesOf(g)) {
      expect(m.userData[NODE_ORDER]).toBeUndefined();
      expect(m.userData[NODE_ORDER_PARENT]).toBeUndefined();
      expect(m.userData.heldPieces).toBeUndefined();
      expect(nodeOrderRoot(m)).toBeUndefined();
    }
    expect(meshesOf(g)).toHaveLength(4);
  });
});
