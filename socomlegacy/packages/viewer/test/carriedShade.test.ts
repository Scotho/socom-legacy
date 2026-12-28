// BODY-SHADE (LATER 2413; research 200 section 9, BODY_SHADE_CARRIED_READING; reading, pending review): what a body
// carries takes the body's shade -- the original reads the byte of the ROOT object for every node under it (r0001
// D:L235711, 235428, 235601, 235645) -- on its three directional colours, never the ambient. The real world builder, the
// real bodies; the graph's own nodes evaluated on the CPU.
import { describe, expect, it } from 'vitest';
import { Group, Mesh, type BufferAttribute, type InterleavedBufferAttribute, type Object3D } from 'three';
import type { MeshBasicNodeMaterial, Node } from 'three/webgpu';
import { DEFAULT_GRID_PARAMS } from '@s2u/scene';
import type { LoadedBody } from '../src/body';
import { buildBody } from '../src/bodyView';
import { DEFAULT_LIGHTING, directionalShare, FALLBACK_RIG } from '../src/lighting';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';
import { rootShadeOf, setRootShade } from '../src/rootShade';
import { cloneHeld, dropCopy } from '../src/sights';
import { buildWorld } from '../src/world';

const RIG = { ...FALLBACK_RIG, ambient: [0.2, 0.3, 0.4] as [number, number, number] };
const part = (over: Partial<LoadedMesh> = {}): LoadedMesh => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), uvs: new Float32Array(6),
  colors: Float32Array.of(0.5, 0.6, 0.7, 1, 1, 1, 1, 0.5, 0.25, 0.5, 0.75, 1),
  normals: Float32Array.of(0, 1, 0, 0.6, 0.8, 0, 0, 0, 1), faceNormals: null, indices: new Uint32Array([0, 1, 2]),
  textureName: null, fog: true, lit: true, order: 0, orderEnd: 0, cull: true, alternate: false, scroll: null, ...over,
} as LoadedMesh);
const world = (p: LoadedMesh) => buildWorld({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null, props: [], textures: {}, textureFlags: {},
  metersPerUnit: 0.1, lightRig: RIG, origin: [0, 0, 0], detail: {}, grid: DEFAULT_GRID_PARAMS,
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
  weapons: { gun: { name: 'gun', parts: [p], points: [] } },
} as unknown as LoadedMap);

const I = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const body = () => buildBody({
  character: null, model: 'tiny', dressedBy: 'test', parts: [{ name: 'root', parent: -1, bindLocal: I, bindWorld: I }],
  subMeshes: [{ textureName: null, fog: false, positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
    uvs: new Float32Array(6), indices: Uint32Array.of(0, 1, 2), skinIndex: new Uint16Array(12), skinWeight: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0) }],
  fittings: [], missing: [], at: null, height: 1, eye: null,
  stats: { vertices: 3, triangles: 1, parts: 1, subMeshes: 1, batches: 1, maxInfluences: 1, droppedWeight: 0, fittings: 0 },
} as unknown as LoadedBody, { textures: {}, textureFlags: {} }, DEFAULT_LIGHTING);

const meshOf = (o: Object3D): Mesh => { let m: Mesh | null = null; o.traverse((c) => { if (!m && c instanceof Mesh) m = c; }); return m!; };
type Updating = Node & { isUniformNode?: boolean; name: string; value: number; update(frame: { object: Object3D }): void };
/** The held material's `carriedShade`, as three refreshes it before drawing `mesh`. */
function shadeDrawn(mesh: Mesh): number {
  const found = new Set<Updating>(), seen = new Set<unknown>();
  const walk = (node: Node | null): void => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    const n = node as Updating;
    if (n.isUniformNode && n.name === 'carriedShade') found.add(n);
    for (const child of node.getChildren()) walk(child as Node);
  };
  walk((mesh.material as MeshBasicNodeMaterial).colorNode);
  expect(found.size, 'one shade uniform in the held graph').toBe(1);
  const [u] = [...found];
  u!.update({ object: mesh });
  return u!.value;
}
const lane = (mesh: Mesh, name: string, i: number): number[] => {
  const a = mesh.geometry.getAttribute(name) as BufferAttribute | InterleavedBufferAttribute;
  return [a.getX(i), a.getY(i), a.getZ(i)];
};

/** A node of the held graph, read by its fields. */
interface G { isNode?: boolean; constructor: { name: string }; getChildren(): Iterable<unknown>; node?: G; aNode?: G; bNode?: G; op?: string; components?: string; value?: unknown; _attributeName?: string }
const holds = (n: G, is: (x: G) => boolean): boolean => is(n) || [...n.getChildren()].some((c) => holds(c as G, is));
const isSun = (n: G): boolean => n._attributeName === 'carriedSun', isColour = (n: G): boolean => n.constructor.name === 'VertexColorNode';
/** The smallest operator of the drawn graph that holds both the baked colour and its directional share. */
function carriedNode(mesh: Mesh): G {
  let at = (mesh.material as MeshBasicNodeMaterial).colorNode as unknown as G;
  const both = (n: G): boolean => holds(n, isSun) && holds(n, isColour);
  expect(both(at), 'the drawn graph reads the colour and the share').toBe(true);
  for (;;) {
    const next = ([...at.getChildren()] as G[]).find(both);
    if (!next) return at;
    at = next;
  }
}
/** That operator's value at vertex `i` (a node type it does not know throws: a changed graph is seen, not passed). */
function graphAt(n: G, mesh: Mesh, i: number): number | number[] {
  if (isSun(n)) return lane(mesh, 'carriedSun', i);
  switch (n.constructor.name) {
    case 'VertexColorNode': return lane(mesh, 'color', i);
    case 'VarNode': case 'ConvertNode': return graphAt(n.node!, mesh, i);
    case 'SplitNode': expect(n.components).toBe('xyz'); return graphAt(n.node!, mesh, i);
    case 'ConstNode': case 'UniformNode': return n.value as number;
    case 'OperatorNode': {
      const a = graphAt(n.aNode!, mesh, i), b = graphAt(n.bNode!, mesh, i);
      const op = (x: number, y: number): number => {
        if (n.op === '+') return x + y;
        if (n.op === '-') return x - y;
        if (n.op === '*') return x * y;
        throw new Error(`operator ${n.op}`);
      };
      if (typeof a === 'number' && typeof b === 'number') return op(a, b);
      return [0, 1, 2].map((k) => op(typeof a === 'number' ? a : a[k]!, typeof b === 'number' ? b : b[k]!));
    }
    default: throw new Error(`node ${n.constructor.name}`);
  }
}

describe('BODY-SHADE: what a body carries takes its root\'s shade', () => {
  it('two bodies, one shared weapon material: each draw its own body\'s scale', () => {
    const gun = world(part()).held('gun')!;
    const one = body(), two = body();
    const a = cloneHeld(gun, null, null), b = cloneHeld(gun, null, null);
    one.group.add(a); two.addProp('rifle', 'root').add(b);           // under the body, and under a node of it
    one.setShade(0.25); two.setShade(0.75);
    expect(meshOf(a).material).toBe(meshOf(b).material);
    expect([shadeDrawn(meshOf(a)), shadeDrawn(meshOf(b)), shadeDrawn(meshOf(a))]).toEqual([0.25, 0.75, 0.25]);
  });
  it('a prop hung after the last write, and one moved to another body, take it with nothing said', () => {
    const gun = world(part()).held('gun')!, view = body(), next = body();
    view.setShade(0.5);
    next.setShade(0);
    view.group.add(gun);
    expect(shadeDrawn(meshOf(gun))).toBe(0.5);
    next.group.add(gun);                                             // a rebuilt rig's new view
    expect(shadeDrawn(meshOf(gun))).toBe(0);
  });
  it('off the body it is at full light: a drop\'s copy, a menu\'s, a body never written', () => {
    const gun = world(part()).held('gun')!, view = body();
    view.group.add(gun);
    expect(shadeDrawn(meshOf(gun)), 'no AI map: never written').toBe(1);
    view.setShade(0.1);
    const drop = dropCopy(gun)!;
    new Group().add(drop);
    expect(shadeDrawn(meshOf(drop))).toBe(1);
    gun.removeFromParent();
    expect(shadeDrawn(meshOf(gun))).toBe(1);
    expect(rootShadeOf(null)).toBe(1);
    const root = new Group();
    setRootShade(root, 0.3);
    expect(rootShadeOf(root.clone())).toBe(1);                       // a clone of a root is not that root
  });
  it('only the directional colours: full shade leaves record2 x the ambient, full light the baked colour', () => {
    const p = part(), mesh = meshOf(world(p).held('gun')!);
    let some = 0;
    for (let i = 0; i < 3; i++) {
      const colour = lane(mesh, 'color', i), sun = lane(mesh, 'carriedSun', i);
      for (let k = 0; k < 3; k++) {
        expect(colour[k]! - sun[k]!).toBeCloseTo(p.colors[i * 4 + k]! * RIG.ambient[k]!, 6);
        some += sun[k]!;
      }
    }
    expect(some, 'the lights do reach it').toBeGreaterThan(0);
  });
  it('the graph takes the share OFF, by what the shade lacks: ambient + shade x directional at each vertex', () => {
    // The nodes the world builds, not a copy: an addition there, or the share scaled by the shade itself, is red here.
    const p = part(), gun = world(p).held('gun')!, mesh = meshOf(gun), root = new Group();
    root.add(gun);
    const lit = carriedNode(mesh);
    for (const shade of [0, 0.25, 1]) {
      setRootShade(root, shade);
      shadeDrawn(mesh);                                              // the uniform refreshed, as three does before the draw
      for (let i = 0; i < 3; i++) {
        const drawn = graphAt(lit, mesh, i) as number[], sun = lane(mesh, 'carriedSun', i);
        for (let k = 0; k < 3; k++) {
          expect(drawn[k], `shade ${shade}, vertex ${i}, colour ${k}`).toBeCloseTo(p.colors[i * 4 + k]! * RIG.ambient[k]! + shade * sun[k]!, 6);
        }
        if (shade === 1) expect(drawn, 'full light: the baked colour').toEqual(lane(mesh, 'color', i));
      }
    }
  });
  it('a part the engine does not light has no share; one without normals takes the half of each light', () => {
    const unlit = new Float32Array(9).fill(7);
    directionalShare(part({ lit: false }), { ...DEFAULT_LIGHTING, rig: RIG, rigEverywhere: false }, unlit);
    expect([...unlit]).toEqual(new Array(9).fill(0));
    const flat = new Float32Array(9), p = part({ normals: null });
    directionalShare(p, { ...DEFAULT_LIGHTING, rig: RIG }, flat);
    expect(flat[0]).toBeCloseTo(0.5 * RIG.colours.reduce((s, c) => s + c[0] / 2, 0), 6);
  });
  it('another rig re-bakes the share with the colour', () => {
    const p = part(), w = world(p), mesh = meshOf(w.held('gun')!);
    const dark = { ...RIG, colours: RIG.colours.map(() => [0, 0, 0]) as unknown as typeof RIG.colours };
    w.setLighting({ ...DEFAULT_LIGHTING, rig: dark });
    expect(lane(mesh, 'carriedSun', 0)).toEqual([0, 0, 0]);
    for (let k = 0; k < 3; k++) expect(lane(mesh, 'color', 0)[k]).toBeCloseTo(p.colors[k]! * RIG.ambient[k]!, 6);
  });
});
