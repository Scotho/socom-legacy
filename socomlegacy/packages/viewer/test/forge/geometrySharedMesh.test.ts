import { describe, expect, it } from 'vitest';
import type { EditMesh } from '../../src/forge/geometry/editMesh';
import { decodeGeometry, encodeGeometry, GEOMETRY_LIMITS, geometryRefusal } from '../../src/forge/geometry/geometryFile';
import { meshOfPolys } from '../../src/forge/geometry/hullGeometry';
import { box } from '../../src/forge/geometry/primitives';
import { freezeGeometry } from '../../src/forge/geometry/snapshot';
import { compileDraws, type GeoObject, type WorldGeometry } from '../../src/forge/geometry/world';

/**
 * LATER 3152, reader 3's third reread of 66f7a757d3 (S1, S2; product track: bounds on what a file may make this browser
 * build, never game values).
 *
 * S1: any number of objects may stand on ONE mesh, and an object with no group opens ALL of that mesh's faces: the pick
 * index copies the mesh's triangles once for each such object (`geometry/selection.ts` `PickIndex.build`). Twenty
 * thousand objects on one mesh of ten thousand faces was 14 GB from a very small file. So the corners are counted over
 * the OBJECTS as they open -- an object with no group its mesh's every face, an object of a group that group's faces --
 * and held to the corner bound. A save of the Forge's counts each face once that way (the world is one mesh, each node
 * its own group), so it loses nothing; and the Forge counts the same before it writes (`geometryRefusal`).
 *
 * S2: with no bound on the counts of meshes and objects, the open may not be meshes times objects: `compileDraws` read
 * every object for every mesh and `freezeGeometry` searched the objects from the first for every mesh. One pass each.
 */
const quads = (n: number): EditMesh => meshOfPolys(Array.from({ length: n }, (_, i) => ({
  points: [[i * 2, 0, 0], [i * 2 + 1, 0, 0], [i * 2 + 1, 0, 1], [i * 2, 0, 1]] as [number, number, number][], surface: [3, 19, 0, 0, 0] as [number, number, number, number, number] })));
const on = (mesh: EditMesh, n: number, more: (i: number) => Partial<GeoObject> = () => ({})): GeoObject[] =>
  Array.from({ length: n }, (_, i) => ({ id: `geo${i.toString(36)}`, name: `O ${i}`, kind: 'mesh' as const, mesh, ...more(i) }));
const file = (objects: GeoObject[], hull: GeoObject[] | null = null): Uint8Array =>
  encodeGeometry({ geo: { objects, collision: null, ownerNodes: null }, hull: hull ? { objects: hull, collision: null, ownerNodes: null } : null, lent: [] });

describe('LATER 3152 S1: the corners are counted over the objects as they open', () => {
  it('many objects on one mesh, none of a group: refused once what they open together passes the corner bound', () => {
    const mesh = quads(1000);                                        // 4,000 corners named
    const under = Math.floor(GEOMETRY_LIMITS.corners / 4000), over = under + 1;
    expect(decodeGeometry(file(on(mesh, under))).geo.objects).toHaveLength(under);
    const t0 = performance.now();
    expect(() => decodeGeometry(file(on(mesh, over)))).toThrow(/its objects open \d+ corners \(the most is \d+\)/);
    expect(performance.now() - t0).toBeLessThan(5000);
    // The collision layer's objects open the same way (collision editing picks them), and are counted with the draw layer's.
    expect(() => decodeGeometry(file(on(mesh, under), on(mesh, 1)))).toThrow(/its objects open \d+ corners/);
    // And the Forge refuses to save what it would refuse to open, in the same words.
    expect(geometryRefusal({ geo: { objects: on(mesh, under), collision: null, ownerNodes: null }, hull: null, lent: [] })).toBeNull();
    expect(geometryRefusal({ geo: { objects: on(mesh, over), collision: null, ownerNodes: null }, hull: null, lent: [] })).toMatch(/its objects open \d+ corners, and the most a saved geometry may hold is \d+/);
  }, 60_000);

  it('an object of a group opens that group\'s faces alone: the world\'s one mesh under a thousand nodes counts each face once', () => {
    const mesh = quads(1000);
    mesh.faces.forEach((f, i) => { f!.group = i; });
    // A thousand objects, each its own group: 4,000 corners together -- not a thousand times the mesh.
    const nodes = on(mesh, 1000, (i) => ({ kind: 'world', group: i }));
    expect(decodeGeometry(file(nodes)).geo.objects).toHaveLength(1000);
    expect(geometryRefusal({ geo: { objects: nodes, collision: null, ownerNodes: null }, hull: null, lent: [] })).toBeNull();
    // The same group named by many objects is opened by each of them: counted for each.
    const sameGroup = quads(1000);
    sameGroup.faces.forEach((f) => { f!.group = 7; });
    const over = Math.floor(GEOMETRY_LIMITS.corners / 4000) + 1;
    expect(() => decodeGeometry(file(on(sameGroup, over, () => ({ kind: 'world', group: 7 }))))).toThrow(/its objects open \d+ corners/);
    // A group no face is of opens nothing.
    expect(decodeGeometry(file(on(sameGroup, over, () => ({ kind: 'world', group: 8 })))).geo.objects).toHaveLength(over);
  }, 60_000);
});

describe('LATER 3152 S2: the open is one pass over the objects, not meshes times objects', () => {
  const opts = { textureName: null, size: () => [32, 32] as [number, number], scaleTexel: 1 / 32 };
  /** `n` objects, each on a mesh of its own, every read of an object's `mesh` counted. */
  const counted = (n: number): { g: WorldGeometry; reads: () => number } => {
    let reads = 0;
    const objects = Array.from({ length: n }, (_, i) => {
      const mesh = box([i * 3, 0, 0], [1, 1, 1], opts);
      const o = { id: `geo${i.toString(36)}`, name: `Box ${i}`, kind: 'box', ...(i % 97 === 0 ? { hidden: true } : {}) } as GeoObject;
      Object.defineProperty(o, 'mesh', { enumerable: true, configurable: true, get: () => { reads++; return mesh; } });
      return o;
    });
    return { g: { objects, collision: null, ownerNodes: null }, reads: () => reads };
  };

  it('compileDraws reads each object a few times, however many meshes there are', () => {
    const n = 1500, { g, reads } = counted(n);
    const draws = compileDraws(g);
    expect(draws.length).toBe(n - Math.ceil(n / 97));                // a hidden object's mesh is left out, each other draws once
    expect(reads()).toBeLessThan(12 * n);                            // meshes times objects would be 2,250,000
  }, 60_000);

  it('freezeGeometry reads each object a few times, and two objects on one mesh still share its frozen copy', () => {
    const n = 1500, { g, reads } = counted(n);
    const shared = g.objects[3]!.mesh;
    g.objects.push({ id: 'geoshared', name: 'Shared', kind: 'box', mesh: shared });
    const before = reads();
    const frozen = freezeGeometry(g, null);
    expect(reads() - before).toBeLessThan(12 * n);                   // the search from the first would be 1,125,000
    expect(frozen.objects).toHaveLength(n + 1);
    expect(frozen.objects[n]!.mesh).toBe(frozen.objects[3]!.mesh);
    expect(new Set(frozen.objects.map((o) => o.mesh)).size).toBe(n);
    // A second freeze shares what did not change with the first (a mesh is named by the FIRST object on it).
    const again = freezeGeometry(g, frozen);
    expect(again.objects[3]!.mesh.faces[0]).toBe(frozen.objects[3]!.mesh.faces[0]);
    expect(again.objects[n]!.mesh).toBe(again.objects[3]!.mesh);
  }, 60_000);
});
