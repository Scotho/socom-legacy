// @vitest-environment node
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addCorner, addFace, addVert, cloneMesh, faceVerts, liveFaces, type EditMesh } from '../../src/forge/geometry/editMesh';
import { decodeGeometryPatch, encodeGeometryPatch, geometryPatchNumbers } from '../../src/forge/geometry/geometryPatch';
import type { SavedWorld } from '../../src/forge/geometry/geometryFile';
import { hullGeometryOf } from '../../src/forge/geometry/hullGeometry';
import { transformVerts } from '../../src/forge/geometry/ops';
import { addObject, compileGeometry, duplicateObject, facesCopy, geometryOfMap, objectFaces, transformObject, type WorldGeometry } from '../../src/forge/geometry/world';

/**
 * A disc map's geometry patch on the disc's own maps (the owner, 2026-11-27: "as long as we don't store disc map geometry
 * in our own files, we can only store patch data, new geometry"): a node moved and turned, faces deleted, a point moved by
 * hand, a face made, a collision object edited -- written as a patch, read back over the map loaded afresh, compiled to
 * the same draws and hull as the edited geometry; and no coordinate of the disc's in the patch. Off the US disc image
 * (`SOCOM_ISO`); skipped without it, and a skip is no pass.
 */
const ISO = process.env['SOCOM_ISO'];

const load = async (stem: string) => {
  const { IsoAssetSource } = await import('@s2u/archive');
  const { fsBlob } = await import('../../../../tools/fmv-spike');
  const { loadMap } = await import('../../src/loadMap');
  return loadMap(new IsoAssetSource(fsBlob(ISO!)), `RUN/${stem}.ZDB`, undefined, { worldNodes: true });
};

/** The edits: the world's mesh a copy, as the editor's first edit makes it. */
function edit(base: WorldGeometry): WorldGeometry {
  const mesh = cloneMesh(base.original!);
  const g: WorldGeometry = { ...base, objects: base.objects.map((o) => ({ ...o, mesh })) };
  const nodes = g.objects.filter((o) => o.group !== undefined && o.group >= 0);
  const vertsOf = (group: number): number[] => [...new Set(liveFaces(mesh).filter((f) => mesh.faces[f]!.group === group).flatMap((f) => faceVerts(mesh, f)))];
  // A node moved and turned whole (object mode: its points and its matrix).
  const a = nodes[1]!;
  const c = Math.cos(0.4), s = Math.sin(0.4);
  const mat = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 120, 8, -64, 1];
  transformVerts(mesh, vertsOf(a.group!), mat);
  a.moved = mat;
  // Faces of another node deleted, and one of its points moved by hand.
  const b = nodes[2]!;
  const bf = liveFaces(mesh).filter((f) => mesh.faces[f]!.group === b.group);
  for (const f of bf.slice(0, 3)) mesh.faces[f] = null;
  b.reshaped = true;
  const v = faceVerts(mesh, bf[bf.length - 1]!)[0]!;
  mesh.verts[v * 3 + 1] = mesh.verts[v * 3 + 1]! + 37.5;
  // A face of the person's on a third node.
  const n = nodes[3]!;
  const vs = [addVert(mesh, [10, 20, 30]), addVert(mesh, [90, 20, 30]), addVert(mesh, [90, 80, 30])];
  const f = addFace(mesh, vs.map((x) => addCorner(mesh, x, { uv: [0, 0], color: [1, 1, 1, 1], normal: [0, 0, 1], centroid: [50, 40, 30] })), 0);
  mesh.faces[f]!.group = n.group;
  n.reshaped = true;
  return g;
}

/** A saved world back as the editor stands it (`GeometryEditor.restoreSaved`'s `world`). */
const standing = (w: SavedWorld, fresh: WorldGeometry): WorldGeometry => ({
  objects: w.objects, collision: w.collision ? fresh.collision : null, ownerNodes: fresh.ownerNodes,
  ...(w.original && fresh.original ? { original: fresh.original } : {}),
});

const close = (a: ArrayLike<number>, b: ArrayLike<number>, what: string): void => {
  expect(a.length, what).toBe(b.length);
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > 1e-4) throw new Error(`${what}[${i}]: ${a[i]} != ${b[i]}`);
};

describe.skipIf(!ISO || !existsSync(ISO))("a disc map's geometry patch on the disc (SOCOM_ISO)", () => {
  for (const stem of ['MP2', 'MP72']) {
    it(`${stem}: read back over the map loaded afresh, it compiles as the edits did, and holds none of the disc's coordinates`, async () => {
      const base = geometryOfMap(await load(stem));
      const g = edit(base);
      // A collision object edited by hand: one of its points moved.
      const hull = hullGeometryOf(base, null)!;
      const h = hull.objects.find((o) => o.hullNode !== undefined && o.mesh.verts.length >= 9)!;
      const hm: EditMesh = cloneMesh(h.mesh);
      hm.verts[1] = hm.verts[1]! + 12;
      const hullSaved: WorldGeometry = { ...hull, objects: [{ ...h, mesh: hm, manual: true }] };

      const patch = encodeGeometryPatch({ geo: g, hull: hullSaved, lent: [] }, base);
      const fresh = geometryOfMap(await load(stem));                 // another load of the same disc: its own objects
      const back = decodeGeometryPatch(patch, fresh);
      const was = compileGeometry(g), now = compileGeometry(standing(back.geo, fresh));
      expect(now.world.length).toBe(was.world.length);
      was.world.forEach((d, i) => close(now.world[i]!.positions, d.positions, `${stem} draw ${i}`));
      close(now.ground!.points, was.ground!.points, `${stem} hull`);
      expect(Array.from(now.ground!.fields)).toEqual(Array.from(was.ground!.fields));
      close(back.hull!.objects[0]!.mesh.verts, hm.verts, `${stem} collision object`);

      // No coordinate of the disc's (a non-integer one: an index or a count may be any integer) in the patch.
      const held = new Set(geometryPatchNumbers(patch));
      const disc = [...base.original!.verts, ...h.mesh.verts].filter((x) => !Number.isInteger(x));
      expect(disc.filter((x) => held.has(x))).toEqual([]);
      expect(patch.byteLength).toBeLessThan(64 * 1024);
    }, 180_000);
  }

  it("MP2 with a section of its own copied and turned, and one of MP72's placed: written as references, read back over both maps", async () => {
    const mp2 = await load('MP2'), mp72 = await load('MP72');
    const base = geometryOfMap(mp2), other = geometryOfMap(mp72);
    const mesh = cloneMesh(base.original!);
    const g: WorldGeometry = { ...base, objects: base.objects.map((o) => ({ ...o, mesh })) };
    // A section of MP2 duplicated and turned; one of MP72's taken in (as the asset browser's Geometry tab places one).
    const node = g.objects.find((o) => o.group !== undefined && o.group >= 0 && objectFaces(o).length >= 8)!;
    const c = Math.cos(0.9), s2 = Math.sin(0.9);
    const turned = duplicateObject(g, node, [c, 0, -s2, 0, 0, 1, 0, 0, s2, 0, c, 0, 400, 0, -250, 1]);
    const src = other.objects.find((o) => o.group !== undefined && o.group >= 0 && objectFaces(o).length >= 8)!;
    const piece = addObject(g, { ...facesCopy(other, src, objectFaces(src), src.name)!, from: { map: 'MP72', node: src.id } });
    transformObject(piece, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -300, 16, 120, 1]);

    const patch = encodeGeometryPatch({ geo: g, hull: null, lent: [] }, base, new Map([['MP72', other]]));
    const fresh = geometryOfMap(await load('MP2')), freshOther = geometryOfMap(await load('MP72'));
    const back = decodeGeometryPatch(patch, fresh, new Map([['MP72', freshOther]]));
    for (const o of [turned, piece]) close(back.geo.objects.find((x) => x.id === o.id)!.mesh.verts, o.mesh.verts, `${o.name} copy`);
    const was = compileGeometry(g), now = compileGeometry(standing(back.geo, fresh));
    close(now.ground!.points, was.ground!.points, 'hull with the copies');

    const held = new Set(geometryPatchNumbers(patch));
    const disc = [...base.original!.verts, ...other.original!.verts].filter((x) => !Number.isInteger(x));
    expect(disc.filter((x) => held.has(x))).toEqual([]);
  }, 180_000);
});

