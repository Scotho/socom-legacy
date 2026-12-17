import { describe, expect, it } from 'vitest';
import { addCorner, addFace, addVert, cloneMesh, emptyMesh, srcOf, type EditMesh, type StyleSlot } from '../../src/forge/geometry/editMesh';
import { decodeGeometry, encodeGeometry } from '../../src/forge/geometry/geometryFile';
import { transformVerts } from '../../src/forge/geometry/ops';
import { addObject, duplicateObject, facesCopy, mergeObjects, objectCopy, separateFaces, transformObject, type GeoObject, type WorldGeometry } from '../../src/forge/geometry/world';
import {
  decodeGeometryPatch, encodeGeometryPatch, GeometryPatchRefusal, geometryPatchNumbers,
} from '../../src/forge/geometry/geometryPatch';

/**
 * A disc map's geometry edits as a patch (the owner, 2026-11-27: "as long as we don't store disc map geometry in our own
 * files, we can only store patch data, new geometry"; a browser adaptation, FG.R2): the edits against the map as the disc
 * gives it -- offsets, matrices, deletions, the faces made -- read back over the same map. The disc's points here are
 * distinctive non-integers, so a test can say no number of the disc's is in a patch.
 */
const STYLE: StyleSlot = { style: { textureName: 'wall01', lit: true } as never, normals: true, faceNormals: false, centroids: false, rank: 0 };
const STYLE2: StyleSlot = { style: { textureName: 'floor02', lit: true } as never, normals: true, faceNormals: false, centroids: false, rank: 1 };
const disc = (i: number, k: number): number => 1000.123456 + i * 7.31 + k * 0.917 + Math.sin(i * 3.1 + k) * 13.7;   // never a value an edit picks

/** Two nodes of a quad each, the world's one mesh, as `geometryOfMap` makes a map's. */
function baseWorld(map = 'MP2', seed = 0): WorldGeometry {
  const m = emptyMesh([structuredClone(STYLE), structuredClone(STYLE2)]);
  for (let node = 0; node < 2; node++) {
    const vs = [0, 1, 2, 3].map((k) => addVert(m, [disc(seed + node * 4 + k, 0), disc(seed + node * 4 + k, 1), disc(seed + node * 4 + k, 2)]));
    const cs = vs.map((v, k) => addCorner(m, v, { uv: [disc(k, 3), disc(k, 4)], color: [1, 1, 1, 1], normal: [0, 1, 0], centroid: [0, 0, 0] }));
    const f = addFace(m, cs, node, [0, 1, 0]);
    m.faces[f]!.group = node;
  }
  const objects: GeoObject[] = [
    { id: 'n0', name: 'Hut', kind: 'world', mesh: m, group: 0 },
    { id: 'n1', name: 'Wall', kind: 'world', mesh: m, group: 1 },
  ];
  // Its origin, as `geometryOfMap` marks a disc map's world: every element of it the disc's own, by index.
  m.origin = { map, nv: m.verts.length / 3, nc: m.cVert.length, nf: m.faces.length, ns: m.styles.length };
  return { objects, collision: null, ownerNodes: null, original: cloneMesh(m) };
}

/** The geometry as an edit leaves it: the world's mesh a copy of the base's, its objects the base's. */
function edited(base: WorldGeometry): WorldGeometry {
  const mesh = cloneMesh(base.original!);
  return { ...base, objects: base.objects.map((o) => ({ ...o, mesh })), original: base.original };
}

/** Every number a patch holds (its header's and its chunks'). */
const discNumbers = (base: WorldGeometry): number[] => [...base.original!.verts, ...base.original!.cUv];
const holdsDisc = (patch: Uint8Array, base: WorldGeometry): number[] => {
  const held = new Set(geometryPatchNumbers(patch));
  return discNumbers(base).filter((n) => held.has(n));
};

const near = (a: readonly number[], b: readonly number[]): void => {
  expect(a.length).toBe(b.length);
  a.forEach((x, i) => expect(Math.abs(x - b[i]!)).toBeLessThan(1e-6));
};
const sameMesh = (a: EditMesh, b: EditMesh): void => {
  near(a.verts, b.verts);
  expect(a.cVert).toEqual(b.cVert);
  near(a.cUv, b.cUv);
  expect(a.faces).toEqual(b.faces);
  expect(a.styles.map((s) => s.style)).toEqual(b.styles.map((s) => s.style));
};
const roundTrip = (g: WorldGeometry, base: WorldGeometry) => {
  const patch = encodeGeometryPatch({ geo: g, hull: null, lent: [] }, base);
  const back = decodeGeometryPatch(patch, base);
  return { patch, back };
};

describe("a disc map's geometry patch", () => {
  it('is a few bytes for an untouched map, and reads back the map as the disc has it', () => {
    const base = baseWorld();
    const { patch, back } = roundTrip(edited(base), base);
    expect(patch.byteLength).toBeLessThan(600);
    expect(holdsDisc(patch, base)).toEqual([]);
    expect(back.geo.objects.map((o) => o.id)).toEqual(['n0', 'n1']);
    sameMesh(back.geo.objects[0]!.mesh, base.original!);
    expect(back.geo.objects[0]!.mesh).toBe(back.geo.objects[1]!.mesh);   // the nodes share the world's one mesh again
  });

  it('keeps a node moved and turned whole as one matrix, none of its points', () => {
    const base = baseWorld();
    const g = edited(base);
    const c = Math.cos(0.7), s = Math.sin(0.7);
    transformVerts(g.objects[0]!.mesh, [0, 1, 2, 3], [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 55.5, -3, 12.25, 1]);
    g.objects[0]!.moved = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 55.5, -3, 12.25, 1];
    const { patch, back } = roundTrip(g, base);
    expect(holdsDisc(patch, base)).toEqual([]);
    sameMesh(back.geo.objects[0]!.mesh, g.objects[0]!.mesh);
    expect(back.geo.objects[0]!.moved).toEqual(g.objects[0]!.moved);
  });

  it('keeps a point moved by hand as how far it moved', () => {
    const base = baseWorld();
    const g = edited(base);
    const m = g.objects[0]!.mesh;
    m.verts[5 * 3 + 1] = m.verts[5 * 3 + 1]! + 2.5;
    const { patch, back } = roundTrip(g, base);
    expect(holdsDisc(patch, base)).toEqual([]);
    sameMesh(back.geo.objects[0]!.mesh, m);
  });

  it('keeps a face deleted, one retextured and one made: the made face whole, its point on a disc point by reference', () => {
    const base = baseWorld();
    const g = edited(base);
    const m = g.objects[0]!.mesh;
    m.faces[1] = null;                                                       // the wall's face deleted
    m.styles.push({ ...structuredClone(STYLE), style: { ...STYLE.style, textureName: 'brick09' }, rank: 2, base: 0 });
    m.faces[0]!.style = 2;                                                   // the hut's face retextured
    m.faces[0]!.normal = null;
    // A face of the person's: three points of their own and one snapped onto the disc's point 2.
    const vs = [addVert(m, [10, 0, 10]), addVert(m, [20, 0, 10]), addVert(m, [20, 5, 10]), 2];
    const cs = vs.map((v) => addCorner(m, v, { uv: [0, 0], color: [1, 1, 1, 1], normal: [0, 0, 1], centroid: [0, 0, 0] }));
    const f = addFace(m, cs, 0);
    m.faces[f]!.group = 0;
    const { patch, back } = roundTrip(g, base);
    expect(holdsDisc(patch, base)).toEqual([]);
    sameMesh(back.geo.objects[0]!.mesh, m);
  });

  it('keeps an object of the person\'s whole, and a node taken out of the map or hidden', () => {
    const base = baseWorld();
    const g = edited(base);
    const box = emptyMesh([structuredClone(STYLE)]);
    const vs = [[0, 0, 0], [4, 0, 0], [4, 4, 0]].map((p) => addVert(box, p));
    addFace(box, vs.map((v) => addCorner(box, v, { uv: [0, 0], color: [1, 1, 1, 1], normal: [0, 0, 1], centroid: [0, 0, 0] })), 0);
    g.objects = [{ ...g.objects[0]!, hidden: true }, { id: 'geo1', name: 'Box', kind: 'box', mesh: box, solid: [3, 0, 0, 0, 0] }];
    const { patch, back } = roundTrip(g, base);
    expect(holdsDisc(patch, base)).toEqual([]);
    expect(back.geo.objects.map((o) => [o.id, o.hidden ?? false])).toEqual([['n0', true], ['geo1', false]]);
    sameMesh(back.geo.objects[1]!.mesh, box);
    expect(back.geo.objects[1]!.solid).toEqual([3, 0, 0, 0, 0]);
  });

  it('refuses a copy of the disc\'s faces, naming it: its points are the disc\'s', () => {
    const base = baseWorld();
    const g = edited(base);
    const copy = cloneMesh(base.original!);
    delete copy.origin;                                                      // one that lost where it came from
    for (const f of copy.faces) if (f) { delete f.group; f.disc = true; }
    g.objects.push({ id: 'geo2', name: 'Hut copy', kind: 'mesh', mesh: copy });
    expect(() => encodeGeometryPatch({ geo: g, hull: null, lent: [] }, base)).toThrow(GeometryPatchRefusal);
    try { encodeGeometryPatch({ geo: g, hull: null, lent: [] }, base); } catch (e) { expect((e as GeometryPatchRefusal).names).toEqual(['Hut copy']); }
  });

  it('refuses a patch made against another disc\'s map', () => {
    const base = baseWorld();
    const { patch } = roundTrip(edited(base), base);
    const other = baseWorld();
    other.original!.verts[0] = 1;
    expect(() => decodeGeometryPatch(patch, other)).toThrow(GeometryPatchRefusal);
  });

  it("marks every copy of the disc's faces -- a node copied, faces copied or separated, merged since -- and knows its source", () => {
    const base = baseWorld();
    const g = edited(base);
    const discFaces = (o: GeoObject): boolean[] => o.mesh.faces.filter(Boolean).map((f) => !!f!.disc);
    const nodeCopy = addObject(g, objectCopy(g, g.objects[0]!));
    expect(discFaces(nodeCopy)).toEqual([true]);
    const faceCopy = addObject(g, facesCopy(g, g.objects[1]!, [1], 'Wall piece')!);
    expect(discFaces(faceCopy)).toEqual([true]);
    // A box of the person's: its copy is theirs too; merged with a disc copy, the disc's faces stay marked.
    const box = emptyMesh([structuredClone(STYLE)]);
    addFace(box, [[0, 0, 0], [1, 0, 0], [1, 1, 0]].map((p) => addCorner(box, addVert(box, p), { uv: [0, 0], color: [1, 1, 1, 1], normal: [0, 0, 1], centroid: [0, 0, 0] })), 0);
    const mine = addObject(g, { name: 'Box', kind: 'box', mesh: box });
    expect(discFaces(addObject(g, objectCopy(g, mine)))).toEqual([false]);
    const merged = mergeObjects(g, [mine.id, faceCopy.id])!;
    expect(discFaces(merged)).toEqual([false, true]);
    const separated = separateFaces(g, g.objects[0]!, [0], 'Hut piece')!;
    expect(discFaces(separated)).toEqual([true]);
    // Each knows where it came from: written as references, not refused (the owner, 2026-11-27: "ok do 1").
    expect(() => encodeGeometryPatch({ geo: g, hull: null, lent: [] }, base)).not.toThrow();
  });

  it('keeps where a copy came from through copy, separate, merge, clone and a move -- and in the browser\'s own file', () => {
    const base = baseWorld();
    const g = edited(base);
    const nodeCopy = addObject(g, objectCopy(g, g.objects[0]!));
    const m = nodeCopy.mesh;
    expect([0, 1, 2, 3].map((v) => srcOf(m, 'v', v))).toEqual([0, 1, 2, 3].map((index) => ({ map: 'MP2', index })));
    expect(srcOf(m, 'f', 0)).toEqual({ map: 'MP2', index: 0 });
    const piece = separateFaces(g, g.objects[1]!, [1], 'Wall piece')!;
    expect(srcOf(piece.mesh, 'c', 0)).toEqual({ map: 'MP2', index: 4 });
    // A box of the person's merged with the piece: the box's own points none, the piece's still the disc's.
    const box = emptyMesh([structuredClone(STYLE)]);
    addFace(box, [[0, 0, 0], [1, 0, 0], [1, 1, 0]].map((p) => addCorner(box, addVert(box, p), { uv: [0, 0], color: [1, 1, 1, 1], normal: [0, 0, 1], centroid: [0, 0, 0] })), 0);
    const mine = addObject(g, { name: 'Box', kind: 'box', mesh: box });
    const merged = mergeObjects(g, [mine.id, piece.id])!;
    expect(srcOf(merged.mesh, 'v', 0)).toBeNull();
    expect(srcOf(merged.mesh, 'v', 3)).toEqual({ map: 'MP2', index: 4 });
    // Moved whole: its placement kept with it; cloned (an undo step, a paste) and through the browser's file: all kept.
    transformObject(nodeCopy, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 7, 1]);
    expect(nodeCopy.mesh.prov?.m?.slice(12, 15)).toEqual([5, 0, 7]);
    expect(srcOf(cloneMesh(m), 'v', 2)).toEqual({ map: 'MP2', index: 2 });
    const file = decodeGeometry(encodeGeometry({ geo: g, hull: null, lent: [] }));
    const back = file.geo.objects.find((o) => o.id === nodeCopy.id)!.mesh;
    expect(srcOf(back, 'v', 2)).toEqual({ map: 'MP2', index: 2 });
    expect(back.prov?.m).toEqual(nodeCopy.mesh.prov?.m);
    expect(srcOf(file.geo.objects[0]!.mesh, 'v', 1)).toEqual({ map: 'MP2', index: 1 });   // the world's mesh: its origin
  });

  it("writes a copy of the disc's section as references and its placement, none of its points, and reads it back", () => {
    const base = baseWorld();
    const g = edited(base);
    const c = Math.cos(1.1), s2 = Math.sin(1.1);
    const copy = duplicateObject(g, g.objects[0]!, [c, 0, -s2, 0, 0, 1, 0, 0, s2, 0, c, 0, 300, 2, -40, 1]);
    copy.mesh.verts[0] = copy.mesh.verts[0]! + 1.5;                         // one of its points then moved by hand
    const { patch, back } = roundTrip(g, base);
    expect(holdsDisc(patch, base)).toEqual([]);
    const read = back.geo.objects.find((o) => o.id === copy.id)!;
    sameMesh(read.mesh, copy.mesh);
    expect(read.mesh.faces[0]!.disc).toBe(true);                          // still the disc's: a blank build refuses it
    expect(srcOf(read.mesh, 'v', 1)).toEqual({ map: 'MP2', index: 1 });   // and still knows where it came from
  });

  it("writes a section copied off another disc map against that map, and refuses it read without that map", () => {
    const base = baseWorld('MP2');
    const other = baseWorld('MP62', 40);
    const g = edited(base);
    const piece = facesCopy(other, other.objects[1]!, [1], 'Tower')!;
    const placed = addObject(g, { ...piece, from: { map: 'MP62', node: 'n1' } });
    transformObject(placed, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -20, 0, 90, 1]);
    const patch = encodeGeometryPatch({ geo: g, hull: null, lent: [] }, base, new Map([['MP62', other]]));
    expect(holdsDisc(patch, other)).toEqual([]);
    const back = decodeGeometryPatch(patch, base, new Map([['MP62', other]]));
    sameMesh(back.geo.objects.find((o) => o.id === placed.id)!.mesh, placed.mesh);
    expect(() => decodeGeometryPatch(patch, base)).toThrow(/MP62/);
    expect(() => encodeGeometryPatch({ geo: g, hull: null, lent: [] }, base)).toThrow(/MP62/);
  });

  it("still refuses a copy of the disc's faces that does not know where it came from (one made before)", () => {
    const base = baseWorld();
    const g = edited(base);
    const copy = cloneMesh(base.original!);
    delete copy.origin;
    for (const f of copy.faces) if (f) { delete f.group; f.disc = true; }
    g.objects.push({ id: 'old', name: 'Old copy', kind: 'mesh', mesh: copy });
    expect(() => encodeGeometryPatch({ geo: g, hull: null, lent: [] }, base)).toThrow(/Old copy/);
  });
});

