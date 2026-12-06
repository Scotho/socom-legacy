import { describe, expect, it } from 'vitest';
import { blockMesh, type BlockFrame } from '../../src/forge/geometry/blockShapes';
import { liveFaces, newStyleSlot, type EditMesh } from '../../src/forge/geometry/editMesh';
import { freezeGeometry, SNAPSHOT_CHUNK, thawGeometry } from '../../src/forge/geometry/snapshot';
import { compileDraws, type WorldGeometry } from '../../src/forge/geometry/world';
import { DrawCache } from '../../src/forge/geometry/worldMesh';
import type { LoadedMesh } from '../../src/loadMap';
import { BufferAttribute, BufferGeometry } from 'three';
import { GeometryStore, TextureStore } from '../../src/world';
import type { MaterialSpec } from '../../src/materialSpec';

// The geometry editor's performance work (a browser adaptation; the Forge's owner (crispy, OT.R112), 2026-12-05: "make it work fast, no
// bugs. undo must work fast, and not take a lot of memory"): each shortcut must give exactly what the long way gives.
const OPTS = { textureName: 't', size: () => [64, 64] as const, scaleTexel: 1 };
const FLAT: BlockFrame = { origin: [0, 0, 0], u: [1, 0, 0], n: [0, 1, 0], v: [0, 0, 1] };

function world(...meshes: EditMesh[]): WorldGeometry {
  return { objects: meshes.map((mesh, i) => ({ id: `o${i}`, name: `o${i}`, kind: 'mesh' as const, mesh })), collision: null, ownerNodes: null };
}
/** A mesh with two draws: a sphere, its second half of faces on a second texture (so points inside a half are one draw's alone). */
function twoDraws(): EditMesh {
  const m = blockMesh('sphere', FLAT, [0, 0], [40, 40], 40, OPTS);
  m.styles.push(newStyleSlot('u', 1));
  liveFaces(m).forEach((f, i, all) => { if (i >= all.length / 2) m.faces[f]!.style = 1; });
  return m;
}
/** A point only the first draw's faces use (moving it changes that draw alone). */
function firstDrawOnlyPoint(m: EditMesh): number {
  const styles = new Map<number, Set<number>>();
  for (const f of liveFaces(m)) for (const c of m.faces[f]!.corners) {
    const v = m.cVert[c]!;
    const s = styles.get(v) ?? new Set<number>();
    s.add(m.faces[f]!.style);
    styles.set(v, s);
  }
  for (const [v, s] of styles) if (s.size === 1 && s.has(0)) return v;
  throw new Error('no point of the first draw alone');
}
const KEYS = ['positions', 'uvs', 'colors', 'normals', 'faceNormals', 'indices', 'centroids', 'triNodes'] as const;
function plain(draws: LoadedMesh[]): unknown[] {
  return draws.map((d) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(d)) out[k] = (KEYS as readonly string[]).includes(k) && v ? Array.from(v as ArrayLike<number>, (x) => (Object.is(x, -0) ? 'm0' : x)) : v;
    return out;
  });
}

describe('the draw cache hands back only what a compile would make now', () => {
  const edits: [string, (m: EditMesh) => void][] = [
    ['a point moved', (m) => { const i = firstDrawOnlyPoint(m) * 3 + 1; m.verts[i] = m.verts[i]! + 2; }],
    ['a corner painted', (m) => { m.cColor[m.faces[liveFaces(m)[5]!]!.corners[1]! * 4] = 0.25; }],
    ['a corner given alpha', (m) => { m.cColor[m.faces[liveFaces(m)[6]!]!.corners[0]! * 4 + 3] = 0.5; }],
    ['a uv moved', (m) => { const i = m.faces[liveFaces(m)[7]!]!.corners[2]! * 2; m.cUv[i] = m.cUv[i]! + 0.125; }],
    ['a face retextured', (m) => { m.faces[liveFaces(m)[8]!]!.style = 1; }],   // from the first draw to the second: both change
    ['a face deleted', (m) => { m.faces[liveFaces(m)[9]!] = null; }],
    ['a face regrouped', (m) => { m.faces[liveFaces(m)[10]!]!.group = 4; }],
    ['a stored normal set', (m) => { m.faces[liveFaces(m)[11]!]!.normal = [0, 1, 0]; }],
  ];
  for (const [name, edit] of edits) {
    it(name, () => {
      const g = world(twoDraws());
      const cache = new DrawCache();
      const before = compileDraws(g, new Map(), undefined, cache);
      edit(g.objects[0]!.mesh);
      const cached = compileDraws(g, new Map(), undefined, cache);
      expect(plain(cached)).toEqual(plain(compileDraws(g, new Map())));
      // The draw the edit did not reach is the same draw; the one it did, a new one.
      expect(cached.some((d, i) => d === before[i])).toBe(name !== 'a face retextured');
    });
  }

  it('an unchanged mesh gives back its very draws, and its sources still name the mesh as it now stands', () => {
    const g = world(twoDraws());
    const cache = new DrawCache();
    const a = compileDraws(g, new Map(), undefined, cache);
    // An undo's mesh: a new object, the same numbers.
    const back = thawGeometry(freezeGeometry(g, null));
    const sources = new Map();
    const b = compileDraws(back, sources, undefined, cache);
    expect(b).toEqual(a);
    b.forEach((d, i) => expect(d).toBe(a[i]));
    for (const d of b) expect(sources.get(d)?.mesh).toBe(back.objects[0]!.mesh);
  });

  it('a draw whose colours a stroke wrote in place, its flag unset, is compiled again', () => {
    const g = world(twoDraws());
    const cache = new DrawCache();
    const [d] = compileDraws(g, new Map(), undefined, cache);
    const m = g.objects[0]!.mesh;
    // The live stroke's write: the mesh and the draw both given alpha, the draw's blend flag left as it was.
    const sources = new Map();
    compileDraws(g, sources, undefined, cache);
    const src = sources.get(d!)!;
    m.cColor[src.corners[0]! * 4 + 3] = 0.5;
    d!.colors[3] = 0.5;
    const again = compileDraws(g, new Map(), undefined, cache);
    expect(again[0]).not.toBe(d);
    expect(again[0]!.vertexAlpha).toBe(true);
  });
});

describe('an undo step keeps only what changed, and puts back exactly what it kept', () => {
  it('a step put back is the geometry as it stood, value for value, -0 kept', () => {
    const g = world(twoDraws());
    const m = g.objects[0]!.mesh;
    m.verts[0] = -0;
    const step = freezeGeometry(g, null);
    const want = plain(compileDraws(g, new Map()));
    m.verts[4] = m.verts[4]! + 9;
    m.faces[liveFaces(m)[0]!] = null;
    const back = thawGeometry(step);
    expect(Object.is(back.objects[0]!.mesh.verts[0], -0)).toBe(true);
    expect(plain(compileDraws(back, new Map()))).toEqual(want);
  });

  it('a step shares every chunk and face the edit left alone with the step before', () => {
    const big = blockMesh('sphere', FLAT, [0, 0], [40, 40], 40, OPTS, undefined, { divisions: 24 });   // a number: a setting given as text is ignored
    expect(big.cColor.length).toBeGreaterThan(SNAPSHOT_CHUNK * 2);
    const g = world(big);
    const s0 = freezeGeometry(g, null);
    big.cColor[5] = 0.1;                                        // one corner of the first chunk painted
    const s1 = freezeGeometry(g, s0);
    const [m0, m1] = [s0.objects[0]!.mesh, s1.objects[0]!.mesh];
    expect(m1.cColor.chunks[0]).not.toBe(m0.cColor.chunks[0]);
    m1.cColor.chunks.slice(1).forEach((c, i) => expect(c).toBe(m0.cColor.chunks[i + 1]));
    for (const k of ['verts', 'cVert', 'cUv', 'cNormal', 'cCentroid'] as const) m1[k].chunks.forEach((c, i) => expect(c).toBe(m0[k].chunks[i]));
    m1.faces.forEach((f, i) => expect(f).toBe(m0.faces[i]));
  });

  it('a geometry put back is its own: editing it never reaches the step', () => {
    const g = world(twoDraws());
    const step = freezeGeometry(g, null);
    const want = plain(compileDraws(thawGeometry(step), new Map()));
    const live = thawGeometry(step);
    const lm = live.objects[0]!.mesh;
    lm.verts[0] = lm.verts[0]! + 50;
    lm.faces[liveFaces(lm)[0]!]!.corners.reverse();
    lm.styles[0]!.style.textureName = 'changed';
    expect(plain(compileDraws(thawGeometry(step), new Map()))).toEqual(want);
  });

  it('a mesh two objects share stays one mesh through a step', () => {
    const m = twoDraws();
    const g: WorldGeometry = { objects: [{ id: 'a', name: 'a', kind: 'mesh', mesh: m, group: 0 }, { id: 'b', name: 'b', kind: 'mesh', mesh: m, group: 1 }], collision: null, ownerNodes: null };
    const back = thawGeometry(freezeGeometry(g, null));
    expect(back.objects[0]!.mesh).toBe(back.objects[1]!.mesh);
  });
});

describe('the GPU resources the editor keeps between its views', () => {
  const spec = (over: Partial<MaterialSpec> = {}): MaterialSpec => ({ bilinear: true, mipmaps: false, wrapS: 'repeat', wrapT: 'repeat', ...over }) as MaterialSpec;
  const rgba = (): { width: number; height: number; data: Uint8Array } => ({ width: 2, height: 2, data: new Uint8Array(16) });

  it('a texture store hands back the same texture for the same image and sampler, another for another', () => {
    const store = new TextureStore();
    const a = rgba();
    const t1 = store.make(a as never, spec());
    expect(store.make(a as never, spec())).toBe(t1);
    expect(store.make(a as never, spec({ wrapS: 'clamp' }))).not.toBe(t1);
    expect(store.make(rgba() as never, spec())).not.toBe(t1);
    expect(store.owns(t1)).toBe(true);
    store.dispose();
    expect(store.owns(t1)).toBe(false);
  });

  it('a geometry store keeps what a build took or made, and prunes the rest once asked', () => {
    const store = new GeometryStore();
    const [p1, p2] = [{} as LoadedMesh, {} as LoadedMesh];
    const [g1, g2] = [new BufferGeometry(), new BufferGeometry()];
    let gone1 = false, gone2 = false;
    g1.addEventListener('dispose', () => { gone1 = true; });
    g2.addEventListener('dispose', () => { gone2 = true; });
    store.begin(); store.keep(p1, g1); store.keep(p2, g2); store.prune();
    expect([gone1, gone2]).toEqual([false, false]);
    store.begin();
    expect(store.take(p1)).toBe(g1);                          // the next build reuses p1's alone
    store.prune();
    expect([gone1, gone2]).toEqual([false, true]);
    expect(store.owns(g1)).toBe(true);
    expect(store.owns(g2)).toBe(false);
  });

  it('a geometry a live drag wrote into is never handed out again, and goes at the next prune', () => {
    const store = new GeometryStore();
    const part = {} as LoadedMesh;
    const g = new BufferGeometry();
    const position = new BufferAttribute(new Float32Array(9), 3);
    g.setAttribute('position', position);
    let gone = false;
    g.addEventListener('dispose', () => { gone = true; });
    store.begin(); store.keep(part, g);
    store.forgetUsing(new Set([position]));
    expect(store.owns(g)).toBe(true);                         // the view drawing it keeps it till it goes
    store.begin();
    expect(store.take(part)).toBeUndefined();
    store.prune();
    expect(gone).toBe(true);
  });

  it('the quick hide view cache takes the unchanged full draws, compiling only those with hidden faces', () => {
    const m = twoDraws();
    const g: WorldGeometry = { objects: [{ id: 'a', name: 'a', kind: 'mesh', mesh: m }], collision: null, ownerNodes: null };
    const full = new DrawCache();
    const view = new DrawCache(full);
    const draws = compileDraws(g, new Map(), undefined, full);
    // Faces of draw 1 left out of the view, as a quick hide leaves them.
    const shown: WorldGeometry = { ...g, objects: [{ ...g.objects[0]!, mesh: { ...m, faces: m.faces.map((f) => (f && f.style === 1 ? null : f)) } }] };
    const viewDraws = compileDraws(shown, new Map(), undefined, view);
    expect(viewDraws[0]).toBe(draws[0]);
    expect(plain(viewDraws)).toEqual(plain(compileDraws(shown, new Map())));
  });
});
