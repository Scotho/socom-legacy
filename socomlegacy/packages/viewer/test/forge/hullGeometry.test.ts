import { describe, expect, it } from 'vitest';
import type { LoadedMesh } from '../../src/loadMap';
import { packGround } from '../../src/mover';
import { buildHullWith, climbFlagOf, collisionTypeOf, deleteWholeObject, followersOf, HAND_COLLISION_WENT, hullGeometryOf, meshOfPolys, moveFollower, twinIndexOf, withCollisionType, withTwins } from '../../src/forge/geometry/hullGeometry';
import type { GeoObject } from '../../src/forge/geometry/world';
import { facePoints, faceVerts, liveFaces } from '../../src/forge/geometry/editMesh';
import type { Surface } from '../../src/forge/geometry/collision';
import { box } from '../../src/forge/geometry/primitives';
import { deleteFaces, insetFaces, splitBentFaces, subdivideFaces, transformVerts, translation } from '../../src/forge/geometry/ops';
import { decodeGeometry, encodeGeometry } from '../../src/forge/geometry/geometryFile';
import { transact } from '../../src/forge/geometry/topology';
import { buildHull, duplicateObject, geometryOfMap, inPlaceCopy, markReshaped, mergeObjects, objectCopy, objectFaces, removeObject, transformObject } from '../../src/forge/geometry/world';

/**
 * Collision editing (the Forge's owner (crispy, OT.R112), 2026-11-15: "it should be like I was just editing another geometry"; a browser
 * adaptation, FG.R2): the hull as editable objects, a node's polygons an object, each face its polygon's surface words
 * and owner; Build takes an edited object as its node's hull, and leaves every other node as it makes it. Measured on
 * the disc (2026-11-15): every node's object marked edited with nothing changed gives the very ground the disc's hull
 * gives, at 3,600 of 3,600 probes on MP51 and MP72.
 */
const base = { lit: true, order: 1, orderEnd: 1, cull: true, alternate: false, scroll: null, fog: true };
const draw = (positions: number[], nodes: number[]): LoadedMesh => ({
  ...base, textureName: 'a', positions: new Float32Array(positions), uvs: new Float32Array(positions.length / 3 * 2), colors: new Float32Array(positions.length / 3 * 4).fill(1),
  normals: null, faceNormals: null, indices: new Uint32Array([...Array(positions.length / 3).keys()]), triNodes: new Uint16Array(nodes),
});
const grid = { minX: 0, minZ: 0, cellSize: 64, cellsX: 1, cellsZ: 1 } as never;
const map = () => ({
  world: [draw([0, 0, 0, 0, 0, 1, 1, 0, 0], [0]), draw([5, 0, 0, 5, 0, 1, 6, 0, 0], [1])],
  worldNodes: [{ key: 'world:hut#0', name: 'hut' }, { key: 'world:yard#0', name: 'yard' }],
  ownerNodes: [0, 1],
  ground: packGround(grid, [
    { modelName: 'worldmodel', path: 'worldmodel/hut', region: 0, ditype: 3, material: 7, ptcount: 3, cameratype: 0, points: new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0]) },
    { modelName: 'worldmodel', path: 'worldmodel/yard', region: 0, ditype: 2, material: 9, ptcount: 3, cameratype: 0, points: new Float32Array([5, 0, 0, 5, 0, 1, 6, 0, 0]) },
  ], [{ modelName: 'worldmodel', path: 'worldmodel/hut', first: 0, count: 1 }, { modelName: 'worldmodel', path: 'worldmodel/yard', first: 1, count: 1 }]),
});

describe('collision editing: the hull as geometry', () => {
  it('makes an object a node, a face a polygon with its words and owner', () => {
    const g = geometryOfMap(map());
    const hull = hullGeometryOf(g, null)!;
    expect(hull.objects.map((o) => [o.name, o.hullNode])).toEqual([['hut', 0], ['yard', 1]]);
    const face = hull.objects[1]!.mesh.faces[0]!;
    expect(face.surface).toEqual([2, 9, 0, 0, 0]);
    expect(face.owner).toBe(1);
  });

  it('builds the hull read while nothing is edited, and while an object is edited with nothing changed', () => {
    const m = map();
    const g = geometryOfMap(m);
    const hull = hullGeometryOf(g, null)!;
    expect(Array.from(buildHullWith(g, hull)!.points)).toEqual(Array.from(buildHull(g)!.points));
    for (const o of hull.objects) o.manual = true;
    const built = buildHullWith(g, hull)!;
    expect(Array.from(built.fields)).toEqual(Array.from(m.ground.fields));
  });

  it('a hidden solid\'s own edited collision is not built, and is again once the solid is shown', () => {
    const g = geometryOfMap(map());
    const stairs = { id: 'stairs', name: 'Stairs', kind: 'box' as const, mesh: box([10, 0, 10], [4, 4, 4], { textureName: 'a', size: () => [64, 64], scaleTexel: 0.5 }), solid: [3, 7, 0, 0, 0] as Surface };
    g.objects.push(stairs as unknown as GeoObject);
    const without = buildHullWith({ ...g, objects: g.objects.filter((o) => o.id !== 'stairs') }, null)!.fields.length;
    const hull = hullGeometryOf(g, null)!;
    hull.objects.find((o) => o.hullOf === 'stairs')!.manual = true;
    const shown = buildHullWith(g, hull)!.fields.length;
    expect(shown).toBeGreaterThan(without);
    const o = g.objects.find((x) => x.id === 'stairs')!;
    o.hidden = true;
    expect(buildHullWith(g, hull)!.fields.length).toBe(without);
    // the edit is kept while it is hidden
    const kept = hullGeometryOf(g, hull)!;
    delete o.hidden;
    expect(buildHullWith(g, kept)!.fields.length).toBe(shown);
  });

  it('a map whose hull has no node tags: hiding the drawn World root leaves the collision made by hand solid', () => {
    const { ownerNodes: _tags, ...m } = map();
    m.world.push(draw([9, 0, 0, 9, 0, 1, 10, 0, 0], [0xffff]));            // drawn under no node: the World root object
    const g = geometryOfMap(m);
    const root = g.objects.find((o) => o.group === -1)!;
    expect(root.name).toBe('World root');
    const hull = hullGeometryOf(g, null)!;
    expect(hull.objects.map((o) => o.hullNode)).toEqual([-1]);             // the whole map's collision, one object
    hull.objects[0]!.manual = true;
    delete hull.objects[0]!.mesh.faces[0]!.owner;                          // a face made in the editor
    const on = (): number => buildHullWith(g, hull)!.owners.filter((o) => o.count > 0 && !o.switchedOff && ((o.flags ?? 1) & 1) === 1).length;
    const shown = on();
    expect(shown).toBeGreaterThan(1);
    root.hidden = true;
    expect(on()).toBe(shown);
  });

  it('a hidden node\'s edited collision is off, a face made in it too', () => {
    const g = geometryOfMap(map());
    const hull = hullGeometryOf(g, null)!;
    const hut = hull.objects.find((o) => o.hullNode === 0)!;
    hut.manual = true;
    delete hut.mesh.faces[0]!.owner;                           // as a face made in the editor: under an owner of its own
    g.objects.find((o) => o.group === 0)!.hidden = true;
    const built = buildHullWith(g, hull)!;
    expect(built.owners.filter((o) => o.count > 0 && ((o.flags ?? 1) & 1) === 1).map((o) => o.path)).toEqual(['worldmodel/yard']);
    expect(built.owners.filter((o) => o.count > 0 && o.path.startsWith('worldmodel/hut')).every((o) => o.switchedOff)).toBe(true);
  });

  it('takes an edited object as its node hull, the other node left as Build makes it', () => {
    const g = geometryOfMap(map());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects[1]!;
    transformVerts(yard.mesh, [0, 1, 2], translation([0, 4, 0]));
    yard.manual = true;
    const built = buildHullWith(g, hull)!;
    expect(Array.from(built.points.subarray(0, 9))).toEqual([0, 0, 0, 0, 0, 1, 1, 0, 0]);
    expect(Array.from(built.points.subarray(9, 18))).toEqual([5, 4, 0, 5, 4, 1, 6, 4, 0]);
    expect(built.fields[1 * 6 + 2]).toBe(9);                                   // its material kept
  });

  it('leaves a deleted node no hull, and adds an object made in collision editing', () => {
    const g = geometryOfMap(map());
    const hull = hullGeometryOf(g, null)!;
    removeObject(hull, hull.objects[0]!.id);
    hull.clearedNodes = [0];
    hull.objects.push({ id: 'wall', name: 'Box', kind: 'box', mesh: box([0, 0, 0], [1, 1, 1], { textureName: null, size: () => null, scaleTexel: 1 }) });
    const built = buildHullWith(g, hull)!;
    expect(built.owners.filter((o) => o.count > 0).map((o) => o.path).some((p) => p.startsWith('worldmodel/hut'))).toBe(false);
    expect(built.owners.some((o) => o.path.startsWith('forge/collision/wall'))).toBe(true);
    expect(built.fields.length / 6).toBe(1 + 6);                               // the yard's, and the box's six faces
  });

  it('keeps an edited object over a fresh Build of the drawn geometry when collision editing opens again', () => {
    const g = geometryOfMap(map());
    const was = hullGeometryOf(g, null)!;
    was.objects[0]!.manual = true;
    const again = hullGeometryOf(g, was)!;
    expect(again.objects.find((o) => o.hullNode === 0)).toBe(was.objects[0]);
  });
});

describe('collision types: a face set to floor, wall, pass-through or climbable, as the disc words them', () => {
  const s = [3, 22, 0, 5, 0b11000 | 4] as Surface;                              // a floor, inside and reverb set, climb 4
  it('keeps the material, the region and the flags\' other bits; floor, wall and pass-through clear the climb', () => {
    expect(withCollisionType(s, 'wall')).toEqual([2, 22, 0, 5, 0b11000]);
    expect(withCollisionType(s, 'passthrough')).toEqual([2, 22, 1, 5, 0b11000]);
    expect(withCollisionType(s, 'floor')).toEqual([3, 22, 0, 5, 0b11000]);
  });
  it('climbable sets the climb flag chosen, 1 to 5, the face stood on or not as it was; a ladder (2) a wall, as the disc\'s', () => {
    expect(withCollisionType(s, 'climbable', 5)).toEqual([3, 22, 0, 5, 0b11000 | 5]);
    expect(withCollisionType(withCollisionType(s, 'wall'), 'climbable', 4)).toEqual([2, 22, 0, 5, 0b11000 | 4]);
    expect(withCollisionType(s, 'climbable', 2)).toEqual([2, 22, 0, 5, 0b11000 | 2]);
  });
  it('a climbable or a pass-through made a floor again loses its climb flag and its skip bit', () => {
    expect(withCollisionType(withCollisionType(s, 'climbable', 2), 'floor')).toEqual([3, 22, 0, 5, 0b11000]);
    expect(withCollisionType(withCollisionType(s, 'passthrough'), 'floor')).toEqual([3, 22, 0, 5, 0b11000]);
  });
});

describe('collision types reach a face\'s twins', () => {
  it('a face set takes along every face with its very corners, in any object, wound either way', () => {
    const g = geometryOfMap(map());
    const hull = hullGeometryOf(g, null)!;
    const [hut, yard] = hull.objects as [GeoObject, GeoObject];
    // The yard given the hut's triangle wound the other way: a twin under another node.
    const twin = meshOfPolys([{ points: [[1, 0, 0], [0, 0, 1], [0, 0, 0]], surface: [3, 7, 0, 0, 0] }]);
    yard.mesh = twin;
    const got = withTwins(hull, [{ o: hut, f: 0 }]);
    expect(got.map(({ o }) => o.name).sort()).toEqual(['hut', 'yard']);
  });
});

describe('collision painting: Sample reads a face\'s type back, the twin index finds a face\'s twins', () => {
  it('reads each type withCollisionType writes', () => {
    const s = [3, 22, 0, 5, 4] as Surface;
    for (const t of ['floor', 'wall', 'passthrough', 'climbable'] as const) expect(collisionTypeOf(withCollisionType(s, t))).toBe(t);
    for (const flag of [1, 2, 3, 4, 5]) expect(climbFlagOf(withCollisionType(s, 'climbable', flag))).toBe(flag);
  });
  it('answers a face with its twins as withTwins does', () => {
    const g = geometryOfMap(map());
    const hull = hullGeometryOf(g, null)!;
    const [hut, yard] = hull.objects as [GeoObject, GeoObject];
    yard.mesh = meshOfPolys([{ points: [[1, 0, 0], [0, 0, 1], [0, 0, 0]], surface: [3, 7, 0, 0, 0] }]);
    const twins = twinIndexOf(hull)(hut, 0);
    expect(twins.map(({ o }) => o.name).sort()).toEqual(withTwins(hull, [{ o: hut, f: 0 }]).map(({ o }) => o.name).sort());
  });
});

describe('collision editing on a custom map: a solid object\'s collision edited as a node\'s is', () => {
  // A blank base (`page.ts` `blankGeometryMap`): no read hull, no nodes; its floor and its boxes solid objects.
  const blank = () => {
    const g = geometryOfMap({ world: [], ground: packGround(grid, [], []) } as never);
    g.objects.push({ id: 'floor', name: 'Floor', kind: 'plane', mesh: box([0, 0, 0], [4, 1, 4], { textureName: null, size: () => null, scaleTexel: 1 }), solid: [3, 7, 0, 0, 4] });
    return g;
  };
  it('makes the solid object an editable hull object, a face its collision polygon', () => {
    const g = blank();
    const hull = hullGeometryOf(g, null)!;
    expect(hull.objects.map((o) => [o.name, o.hullOf])).toEqual([['Floor', 'floor']]);
    expect(liveFaces(hull.objects[0]!.mesh).length).toBe(6);                 // a box's hull: its six faces, as drawn
  });
  it('takes the edited object over the hull Build makes from the solid object; untouched, the same hull', () => {
    const g = blank();
    const hull = hullGeometryOf(g, null)!;
    expect(Array.from(buildHullWith(g, hull)!.fields)).toEqual(Array.from(buildHull(g)!.fields));
    const o = hull.objects[0]!;
    o.mesh.faces[0]!.surface = withCollisionType(o.mesh.faces[0]!.surface!, 'passthrough');
    o.manual = true;
    const built = buildHullWith(g, hull)!;
    expect(built.fields.length / 6).toBe(6);
    expect(Array.from({ length: built.fields.length / 6 }, (_, i) => built.fields[i * 6 + 3]).filter((c) => c === 1).length).toBe(1);
  });
  it('a deleted solid object\'s collision leaves it none; a deleted drawn object takes its edited collision with it', () => {
    const g = blank();
    const hull = hullGeometryOf(g, null)!;
    removeObject(hull, hull.objects[0]!.id);
    hull.clearedSolids = ['floor'];
    expect(buildHullWith(g, hull)!.fields.length).toBe(0);
    const again = hullGeometryOf(g, { ...hull, objects: [{ ...hullGeometryOf(g, null)!.objects[0]!, manual: true }], clearedSolids: [] });
    g.objects = [];
    expect(hullGeometryOf(g, again)!.objects.length).toBe(0);
  });
});

describe('C1: a shape\'s edited collision follows the shape when it is moved whole', () => {
  it('finds the edited hull object of a solid object, and of a world node; none for one not edited', () => {
    const g = geometryOfMap(map());
    g.objects.push({ id: 'cube', name: 'Box', kind: 'box', mesh: box([0, 0, 0], [1, 1, 1], { textureName: null, size: () => null, scaleTexel: 1 }), solid: [3, 7, 0, 0, 0] });
    const hull = hullGeometryOf(g, null)!;
    const cubeHull = hull.objects.find((o) => o.hullOf === 'cube')!;
    const hut = g.objects.find((o) => o.group === 0)!;
    expect(followersOf(hull, g.objects.find((o) => o.id === 'cube')!)).toEqual([]);   // not edited: Build follows it already
    cubeHull.manual = true;
    hull.objects.find((o) => o.hullNode === 0)!.manual = true;
    expect(followersOf(hull, g.objects.find((o) => o.id === 'cube')!)).toEqual([cubeHull]);
    expect(followersOf(hull, hut).map((o) => o.hullNode)).toEqual([0]);
  });
  it('moves them with the shape: the built collision where the shape now stands', () => {
    const g = geometryOfMap(map());
    g.objects.push({ id: 'cube', name: 'Box', kind: 'box', mesh: box([0, 0, 0], [1, 1, 1], { textureName: null, size: () => null, scaleTexel: 1 }), solid: [3, 7, 0, 0, 0] });
    const hull = hullGeometryOf(g, null)!;
    const cubeHull = hull.objects.find((o) => o.hullOf === 'cube')!;
    cubeHull.manual = true;
    const cube = g.objects.find((o) => o.id === 'cube')!;
    const mat = translation([10, 0, 0]);
    transformObject(cube, mat);
    for (const f of followersOf(hull, cube)) moveFollower(f, mat);
    const built = buildHullWith(g, hull)!;
    const xs: number[] = [];
    for (let i = 0; i < built.points.length; i += 3) xs.push(built.points[i]!);
    expect(Math.min(...xs.slice(-24))).toBeGreaterThanOrEqual(10);             // the box's six quads, at x 10..11
  });
});

/**
 * Rows 28 and 31 of the Forge review of 2026-12-22 (GUARDED: what the room makes solid; a browser adaptation, the
 * editor's own delete). A map section deleted whole on the Geometry layer took its faces away and left its collision to
 * Build ("its hull with them at Build") -- but where any part of that section's collision had been edited by hand (one
 * painted face is enough), Build dropped the section's own collision and then put the edited copy back WHOLE: the
 * building gone from view, its walls and floors still blocking players and shots.
 */
/** The yard's collision edited by hand (lifted 4), as Collision editing leaves it. */
const edited = () => {
  const g = geometryOfMap(map());
  const hull = hullGeometryOf(g, null)!;
  const yard = hull.objects[1]!;
  transformVerts(yard.mesh, [0, 1, 2], translation([0, 4, 0]));
  yard.manual = true;
  return { g, hull, section: g.objects.find((o) => o.group === 1)! };
};
const built = (g: ReturnType<typeof geometryOfMap>, hull: ReturnType<typeof hullGeometryOf>) => {
  const b = buildHullWith(g, hull)!;
  const of = (name: string): number => b.owners.filter((o) => o.path.startsWith(`worldmodel/${name}`)).reduce((n, o) => n + o.count, 0);
  return { polys: b.fields.length / 6, hut: of('hut'), yard: of('yard') };
};


describe('rows 28 and 31: a map section deleted whole takes its hand-edited collision with it', () => {
  it('the fault: the section\'s faces taken away alone, Build puts its edited collision back whole', () => {
    const { g, hull, section } = edited();
    deleteFaces(section.mesh, objectFaces(section));
    markReshaped(section);                                                       // as the editor's delete did
    expect(built(g, hull)).toEqual({ polys: 2, hut: 1, yard: 1 });               // gone from view, still solid
  });

  it('deleted whole: none of its polygons are built, and the other section is as it was', () => {
    const { g, hull, section } = edited();
    deleteWholeObject(g, hull, section);
    expect(built(g, hull)).toEqual({ polys: 1, hut: 1, yard: 0 });
    // Its collision object stays, still edited by hand, with none of the section's faces: the node stays replaced, so
    // nothing of the disc's comes back (the readers' F1).
    const left = hull.objects.find((o) => o.hullNode === 1)!;
    expect(left.manual).toBe(true);
    expect(liveFaces(left.mesh)).toEqual([]);
    expect(objectFaces(section)).toEqual([]);
  });

  it('a section whose collision was never edited goes with it as before, and no hull object is taken', () => {
    const g = geometryOfMap(map());
    const hull = hullGeometryOf(g, null)!;
    deleteWholeObject(g, hull, g.objects.find((o) => o.group === 1)!);
    expect(built(g, hull)).toEqual({ polys: 1, hut: 1, yard: 0 });
    expect(hull.objects).toHaveLength(2);                                       // not edited: Build makes it from the draws, none left
  });

  it('the other section\'s edited collision is not touched', () => {
    const { g, hull } = edited();
    deleteWholeObject(g, hull, g.objects.find((o) => o.group === 0)!);
    expect(built(g, hull)).toEqual({ polys: 1, hut: 0, yard: 1 });
    expect(hull.objects.filter((o) => o.manual).map((o) => o.hullNode)).toEqual([1]);
  });

  it('a made object is taken out as before; with no hull, or the hull itself the geometry, nothing else goes', () => {
    const { g, hull } = edited();
    g.objects.push({ id: 'crate', name: 'Box', kind: 'box', mesh: box([0, 0, 0], [1, 1, 1], { textureName: null, size: () => null, scaleTexel: 1 }) });
    deleteWholeObject(g, hull, g.objects.find((o) => o.id === 'crate')!);
    expect(g.objects.some((o) => o.id === 'crate')).toBe(false);
    expect(hull.objects).toHaveLength(2);
    deleteWholeObject(g, null, g.objects.find((o) => o.group === 1)!);          // no collision objects yet: as before
    expect(hull.objects).toHaveLength(2);
  });
});

/**
 * The two readers' findings on the first cure (which took the edited collision OBJECT out whole, by its node number):
 * only the faces the deleted section itself owns go; the object stays, still edited by hand. A face read from a prop's
 * owner, or from an owner under another node, stays; so does a face made by hand in another node's object.
 */
describe('rows 28 and 31, the readers\' findings: only the faces the deleted section owns are taken', () => {
  const tri = (x: number, y: number): number[] => [x, y, 0, x, y, 1, x + 1, y, 0];
  /** A hut and a yard; the yard has a blocker of its own 50 up (far from its drawn faces) and a crate standing in it. */
  const rich = () => ({
    world: [draw(tri(0, 0), [0]), draw(tri(5, 0), [1])],
    worldNodes: [{ key: 'world:hut#0', name: 'hut' }, { key: 'world:yard#0', name: 'yard' }],
    ownerNodes: [0, 1, 1],
    ground: packGround(grid, [
      { modelName: 'worldmodel', path: 'worldmodel/hut', region: 0, ditype: 3, material: 7, ptcount: 3, cameratype: 0, points: new Float32Array(tri(0, 0)) },
      { modelName: 'worldmodel', path: 'worldmodel/yard', region: 0, ditype: 2, material: 9, ptcount: 3, cameratype: 0, points: new Float32Array(tri(5, 0)) },
      { modelName: 'worldmodel', path: 'worldmodel/yard', region: 0, ditype: 2, material: 9, ptcount: 3, cameratype: 0, points: new Float32Array(tri(5, 50)) },
      { modelName: 'crate', path: 'worldmodel/yard/crate', region: 0, ditype: 3, material: 4, ptcount: 3, cameratype: 0, points: new Float32Array(tri(5.2, 0)) },
    ], [{ modelName: 'worldmodel', path: 'worldmodel/hut', first: 0, count: 1 }, { modelName: 'worldmodel', path: 'worldmodel/yard', first: 1, count: 2 }, { modelName: 'crate', path: 'worldmodel/yard/crate', first: 3, count: 1 }]),
  });
  /** What Build makes: each owner path's polygons, as their first point's height (so a blocker at 50 reads 50). */
  const builtOf = (g: ReturnType<typeof geometryOfMap>, hull: ReturnType<typeof hullGeometryOf>): Record<string, number[]> => {
    const b = buildHullWith(g, hull)!;
    const out: Record<string, number[]> = {};
    const starts: number[] = [];
    for (let i = 0, at = 0; i < b.fields.length / 6; i++) { starts.push(at); at += b.fields[i * 6]! * 3; }
    for (const o of b.owners) for (let i = 0; i < o.count; i++) (out[o.path.replace(/#.*$/, '')] ??= []).push(b.points[starts[o.first + i]! + 1]!);
    return out;
  };

  it('B: a blocker the maker took out by hand does not come back when the section is deleted', () => {
    const g = geometryOfMap(rich());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    const blocker = liveFaces(yard.mesh).find((f) => facePoints(yard.mesh, f)[0]![1] === 50)!;
    deleteFaces(yard.mesh, [blocker]);
    yard.manual = true;
    expect(builtOf(g, hull)['worldmodel/yard'], 'the blocker gone, by the hand edit').toEqual([0]);
    deleteWholeObject(g, hull, g.objects.find((o) => o.group === 1)!);
    const after = builtOf(g, hull);
    expect(after['worldmodel/yard'] ?? [], 'nothing of the yard, and no blocker back').toEqual([]);
    expect(after['worldmodel/hut']).toEqual([0]);
  });

  it('B: a prop standing in the deleted section keeps its hand-edited collision', () => {
    const g = geometryOfMap(rich());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    yard.manual = true;                                                         // edited by hand (the crate made pass-through, say)
    deleteWholeObject(g, hull, g.objects.find((o) => o.group === 1)!);
    const after = builtOf(g, hull);
    expect(after['worldmodel/yard/crate'], 'the crate is still drawn, and still collides as edited').toEqual([0]);
    expect(after['worldmodel/yard'] ?? []).toEqual([]);
  });

  it('A: two sections\' collision merged by hand -- deleting either takes its own faces and leaves the other solid', () => {
    /** Where the built polygons stand: each one's first point's x (the hut's at 0, the yard's at 5), whatever owner Build files it under. */
    const xs = (g: ReturnType<typeof geometryOfMap>, hull: ReturnType<typeof hullGeometryOf>): number[] => {
      const b = buildHullWith(g, hull)!;
      const out: number[] = [];
      for (let i = 0, at = 0; i < b.fields.length / 6; i++) { out.push(b.points[at]!); at += b.fields[i * 6]! * 3; }
      return out.sort((x, y) => x - y);
    };
    for (const gone of [0, 1]) {
      const g = geometryOfMap(map());
      const hull = hullGeometryOf(g, null)!;
      const into = mergeObjects(hull, [hull.objects[0]!.id, hull.objects[1]!.id])!;   // as the Collision layer's Merge Meshes leaves it:
      into.manual = true;                                                        // the first's object, edited by hand,
      hull.clearedNodes = [1];                                                   // the second's node cleared
      expect(xs(g, hull), 'merged: both solid').toEqual([0, 5]);
      deleteWholeObject(g, hull, g.objects.find((o) => o.group === gone)!);
      expect(xs(g, hull), `section ${gone} deleted: the other one alone is solid`).toEqual(gone === 0 ? [5] : [0]);
    }
  });

  it('a face made by hand goes with its own object\'s section, and stays in another\'s', () => {
    const { g, hull } = edited();
    const yard = hull.objects.find((o) => o.hullNode === 1)!, hut = hull.objects.find((o) => o.hullNode === 0)!;
    for (const o of [yard, hut]) { const f = liveFaces(o.mesh)[0]!; const copy = { ...o.mesh.faces[f]! }; delete copy.owner; o.mesh.faces.push(copy); }   // one more face each, no owner: made by hand
    hut.manual = true;
    deleteWholeObject(g, hull, g.objects.find((o) => o.group === 1)!);
    expect(liveFaces(yard.mesh), 'the yard\'s object: its own face and the one made in it, both gone').toEqual([]);
    expect(liveFaces(hut.mesh), 'the hut\'s object untouched').toHaveLength(2);
  });

  // A CONTROL, not a failing-first case: it passes on the first cure too. It holds the limit as it is said.
  it('CONTROL: the faces under no node (the root) are left as before: said as a limit', () => {
    const { g, hull } = edited();
    const rootLike = { ...g.objects.find((o) => o.group === 1)!, group: -1 };
    const before = hull.objects.map((o) => liveFaces(o.mesh).length);
    deleteWholeObject(g, hull, rootLike);
    expect(hull.objects.map((o) => liveFaces(o.mesh).length)).toEqual(before);
  });
});

/**
 * The second reader's N1 on the reworked cure: a face CUT from a read one (Subdivide, Knife, loop cut, Clip, Bevel all
 * go through the topology's split) or split because a corner bent it had no `owner` on its new piece -- the new face's
 * fields were copied without it. The delete's rule reads "no owner" as "made by hand", so a crate still drawn lost its
 * cut faces with the section it stands in and could be walked and shot through; in a merged object the piece went with,
 * or stayed behind, the wrong half. A piece cut from a face keeps where it came from -- in a field of its own
 * (`Face.origin`) that the delete alone reads. Never as its `owner`: the ground probe takes ONE polygon an owner, so
 * two pieces under one owner, one raised over the other, would let a player through one of them (both readers' point
 * on the first try at this, which carried `owner`). Build files a piece under an owner of its own, as it always did.
 */
describe('rows 28 and 31, N1: a piece cut from a read collision face keeps where it was cut from', () => {
  const quad = (x: number, w = 1): number[] => [x, 0, 0, x, 0, 1, x + w, 0, 1, x + w, 0, 0];
  const Q = (modelName: string, path: string, x: number, w = 1) => ({ modelName, path, region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0, points: new Float32Array(quad(x, w)) });
  /** A hut and a yard, a quad of collision each, and a crate standing in the yard (a prop: its own owner, the yard's node). */
  const quads = () => ({
    world: [draw([0, 0, 0, 0, 0, 1, 1, 0, 0], [0]), draw([5, 0, 0, 5, 0, 1, 6, 0, 0], [1])],
    worldNodes: [{ key: 'world:hut#0', name: 'hut' }, { key: 'world:yard#0', name: 'yard' }],
    ownerNodes: [0, 1, 1],
    ground: packGround(grid, [Q('worldmodel', 'worldmodel/hut', 0), Q('worldmodel', 'worldmodel/yard', 5), Q('crate', 'worldmodel/yard/crate', 8, 0.5)],
      [{ modelName: 'worldmodel', path: 'worldmodel/hut', first: 0, count: 1 }, { modelName: 'worldmodel', path: 'worldmodel/yard', first: 1, count: 1 }, { modelName: 'crate', path: 'worldmodel/yard/crate', first: 2, count: 1 }]),
  });
  const HUT = 0, YARD = 1, CRATE = 2;
  type Hull = NonNullable<ReturnType<typeof hullGeometryOf>>;
  const faceOf = (o: Hull['objects'][number], owner: number): number => liveFaces(o.mesh).find((f) => o.mesh.faces[f]!.owner === owner)!;
  /** Where each face came from: the owner it was read under, or the one the face it was cut from was (`origin`). */
  const ownersIn = (o: Hull['objects'][number]): (number | undefined)[] => liveFaces(o.mesh).map((f) => o.mesh.faces[f]!.owner ?? o.mesh.faces[f]!.origin).sort();
  /** The faces that carry an `owner` of their own (read faces): Build puts only these back under a read owner. */
  const readIn = (o: Hull['objects'][number]): number[] => liveFaces(o.mesh).flatMap((f) => { const w = o.mesh.faces[f]!.owner; return w === undefined ? [] : [w]; }).sort();
  /** A quad cut corner to corner, as the Knife and Connect cut it (the topology's own split). */
  const cut = (o: Hull['objects'][number], f: number): void => { const vs = faceVerts(o.mesh, f); transact(o.mesh, {}, null, (T) => T.splitFace(f, vs[0]!, vs[2]!)); };
  /** Where the built polygons stand: each one's lowest x, sorted (the hut's 0, the yard's 5, the crate's 8). */
  const xs = (g: ReturnType<typeof geometryOfMap>, hull: Hull): number[] => {
    const b = buildHullWith(g, hull)!;
    const out: number[] = [];
    for (let i = 0, at = 0; i < b.fields.length / 6; i++) { const n = b.fields[i * 6]!; let x = Infinity; for (let k = 0; k < n; k++) x = Math.min(x, b.points[at + k * 3]!); out.push(x); at += n * 3; }
    return out.sort((a, b2) => a - b2);
  };

  it('a face cut in two, subdivided, inset, or split because a corner bent it: every piece knows where it came from', () => {
    const hull = hullGeometryOf(geometryOfMap(quads()), null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    cut(yard, faceOf(yard, CRATE));
    expect(ownersIn(yard), 'the crate\'s face cut corner to corner').toEqual([YARD, CRATE, CRATE]);
    expect(readIn(yard), 'the new piece has an origin, never an owner: one face an owner still').toEqual([YARD, CRATE]);
    insetFaces(yard.mesh, [faceOf(yard, CRATE)], 0.05);
    expect(ownersIn(yard).includes(undefined), 'the inset\'s rim is the crate\'s too').toBe(false);
    expect(readIn(yard)).toEqual([YARD, CRATE]);
    subdivideFaces(yard.mesh, [faceOf(yard, YARD)]);
    expect(ownersIn(yard).filter((o) => o === YARD).length, 'the yard\'s face subdivided').toBeGreaterThan(1);
    expect(ownersIn(yard).includes(undefined), 'no piece without an owner').toBe(false);
    const hut = hull.objects.find((o) => o.hullNode === 0)!;
    const f = faceOf(hut, HUT);
    transformVerts(hut.mesh, [faceVerts(hut.mesh, f)[0]!], translation([0, 3, 0]));          // one corner lifted: the face is bent
    expect(splitBentFaces(hut.mesh, [f]).size, 'the bent face is split').toBe(1);
    expect(ownersIn(hut)).toEqual([HUT, HUT]);
  });

  it('the probe takes one polygon an owner: at Build each piece of a cut face is under an owner of its own', () => {
    const g = geometryOfMap(quads());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    const f = faceOf(yard, YARD);
    cut(yard, f);
    const piece = liveFaces(yard.mesh).find((x) => yard.mesh.faces[x]!.origin === YARD)!;
    transformVerts(yard.mesh, faceVerts(yard.mesh, piece), translation([0, 3, 0]));        // one piece raised: it can be slid over the other
    yard.manual = true;
    const b = buildHullWith(g, hull)!;
    expect(b.fields.length / 6, 'the hut, the yard in two, the crate').toBe(4);
    expect(b.owners.filter((o) => o.count > 1).map((o) => o.path), 'no owner holds two polygons: both pieces hold').toEqual([]);
  });

  it('a piece\'s origin is saved with the layout and read back; a layout saved before it opens as it was', () => {
    const g = geometryOfMap(quads());
    const hull = hullGeometryOf(g, null)!;
    const before = decodeGeometry(encodeGeometry({ geo: g, hull, lent: [] })).hull!.objects.find((o) => o.hullNode === 1)!;
    expect(liveFaces(before.mesh).map((f) => [before.mesh.faces[f]!.owner, before.mesh.faces[f]!.origin]), 'no cut piece: owners alone, as before').toEqual([[YARD, undefined], [CRATE, undefined]]);
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    cut(yard, faceOf(yard, CRATE));
    const back = decodeGeometry(encodeGeometry({ geo: g, hull, lent: [] })).hull!.objects.find((o) => o.hullNode === 1)!;
    expect(liveFaces(back.mesh).map((f) => [back.mesh.faces[f]!.owner, back.mesh.faces[f]!.origin])).toEqual(liveFaces(yard.mesh).map((f) => [yard.mesh.faces[f]!.owner, yard.mesh.faces[f]!.origin]));
    expect(liveFaces(back.mesh).filter((f) => back.mesh.faces[f]!.origin === CRATE)).toHaveLength(1);
  });

  it('a build from before the origin reads it as an owner that is none: its Build files the piece as this one does', () => {
    const g = geometryOfMap(quads());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    cut(yard, faceOf(yard, YARD));
    yard.manual = true;
    const now = xs(g, hull);
    // What an older reader makes of the saved value: the face's `owner`, a number below 0 (`-2 - origin`), no origin.
    const piece = liveFaces(yard.mesh).find((x) => yard.mesh.faces[x]!.origin === YARD)!;
    yard.mesh.faces[piece]!.owner = -2 - YARD;
    delete yard.mesh.faces[piece]!.origin;
    expect(xs(g, hull), 'the same polygons, none lost and none refused').toEqual(now);
    expect(buildHullWith(g, hull)!.owners.filter((o) => o.count > 1)).toEqual([]);
  });

  it('a COPY of a section\'s collision, put elsewhere as a wall of its own, stays whole when the section is deleted', () => {
    // Both readers' point at f3c7c737b2: a whole collision object copied on the Collision layer (Duplicate, Ctrl-drag,
    // Mirror, copy or cut and paste all go through `objectCopy`) kept each face's `owner` and `origin`, and the copy is
    // marked edited by hand, so the delete took the copy for the building's own: the invisible wall the maker had put
    // elsewhere went with the building, unsaid. A copy is new: the maker put it there by hand.
    const g = geometryOfMap(quads());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    cut(yard, faceOf(yard, CRATE));                                             // so the copy holds a cut piece too (an origin)
    yard.manual = true;
    const copy = duplicateObject(hull, yard, translation([20, 0, 0]));         // Duplicate and Ctrl-drag
    copy.manual = true;                                                         // as the editor marks what is made there
    const none = (o: { mesh: Hull['objects'][number]['mesh'] }): boolean => liveFaces(o.mesh).every((f) => o.mesh.faces[f]!.owner === undefined && o.mesh.faces[f]!.origin === undefined);
    expect(none(copy), 'a copy came from no owner').toBe(true);
    expect(none(inPlaceCopy(objectCopy(hull, yard))), 'the clipboard\'s item (copy, cut and paste) and Mirror\'s: the same copy').toBe(true);
    expect(liveFaces(yard.mesh).some((f) => yard.mesh.faces[f]!.owner !== undefined), 'the original keeps its own').toBe(true);
    expect(xs(g, hull), 'the hut, the yard and its crate in two, and their copies 20 along').toEqual([0, 5, 8, 8, 25, 28, 28]);
    deleteWholeObject(g, hull, g.objects.find((o) => o.group === 1)!);
    expect(xs(g, hull), 'the yard gone; the crate, and EVERY face of the copy, still stand').toEqual([0, 8, 8, 25, 28, 28]);
  });

  it('the delete tells its caller how many hand-edited collision faces went, so the Forge can say so: none where only the section\'s own went', () => {
    // The main controller's ruling (2026-12-22): nothing a maker did by hand goes unsaid. The Forge says one line when
    // the delete really took collision faces out of an object edited by hand, and nothing otherwise.
    expect(HAND_COLLISION_WENT).toBe('Collision you edited by hand went with it. Undo brings it back.');
    const plain = geometryOfMap(quads());
    const untouched = hullGeometryOf(plain, null)!;
    expect(deleteWholeObject(plain, untouched, plain.objects.find((o) => o.group === 1)!), 'never edited: only the section\'s own collision goes, at Build').toBe(0);
    expect(deleteWholeObject(plain, null, plain.objects.find((o) => o.group === 0)!), 'no collision objects at all').toBe(0);

    const g = geometryOfMap(quads());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    yard.manual = true;                                                         // edited by hand
    expect(deleteWholeObject(g, hull, g.objects.find((o) => o.group === 1)!), 'the yard\'s own face, in an object edited by hand').toBe(1);
    expect(deleteWholeObject(g, hull, g.objects.find((o) => o.group === 0)!), 'the hut\'s collision was never edited').toBe(0);
  });

  it('an OLD saved copy still goes with its building (not cured, LATER 3373) -- and the delete counts it, so it is said', () => {
    const g = geometryOfMap(quads());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    const copy = duplicateObject(hull, yard, translation([20, 0, 0]));
    copy.manual = true;
    // As a layout saved by an earlier version holds it: the copy's faces still name the owners they were copied from.
    liveFaces(copy.mesh).forEach((f, i) => { copy.mesh.faces[f]!.owner = liveFaces(yard.mesh).map((y) => yard.mesh.faces[y]!.owner)[i]!; });
    expect(deleteWholeObject(g, hull, g.objects.find((o) => o.group === 1)!), 'the old copy\'s face read from the yard went: counted').toBe(1);
    expect(liveFaces(copy.mesh).map((f) => copy.mesh.faces[f]!.owner), 'the crate\'s face of the copy stays').toEqual([CRATE]);
  });

  it('a prop still drawn keeps its CUT collision faces when the section it stands in is deleted', () => {
    const g = geometryOfMap(quads());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    cut(yard, faceOf(yard, CRATE));
    yard.manual = true;
    expect(xs(g, hull), 'as cut: the hut, the yard, the crate in two').toEqual([0, 5, 8, 8]);
    deleteWholeObject(g, hull, g.objects.find((o) => o.group === 1)!);
    expect(xs(g, hull), 'the yard gone; the crate whole, both pieces').toEqual([0, 8, 8]);
  });

  it('a prop still drawn keeps its BENT collision face (split in two) when its section is deleted', () => {
    const g = geometryOfMap(quads());
    const hull = hullGeometryOf(g, null)!;
    const yard = hull.objects.find((o) => o.hullNode === 1)!;
    const f = faceOf(yard, CRATE);
    transformVerts(yard.mesh, [faceVerts(yard.mesh, f)[0]!], translation([0, 3, 0]));
    splitBentFaces(yard.mesh, [f]);
    yard.manual = true;
    deleteWholeObject(g, hull, g.objects.find((o) => o.group === 1)!);
    expect(xs(g, hull), 'the yard gone; the crate\'s two triangles kept').toEqual([0, 8, 8]);
  });

  it('two sections\' collision merged, a face of the second CUT: each piece goes, or stays, with its own section', () => {
    for (const gone of [0, 1]) {
      const g = geometryOfMap(quads());
      const hull = hullGeometryOf(g, null)!;
      const into = mergeObjects(hull, [hull.objects.find((o) => o.hullNode === 0)!.id, hull.objects.find((o) => o.hullNode === 1)!.id])!;
      into.manual = true;
      hull.clearedNodes = [1];
      cut(into, faceOf(into, YARD));
      expect(xs(g, hull), 'merged and cut: the hut, the yard in two, the crate').toEqual([0, 5, 5, 8]);
      deleteWholeObject(g, hull, g.objects.find((o) => o.group === gone)!);
      expect(xs(g, hull), `section ${gone} deleted`).toEqual(gone === 0 ? [5, 5, 8] : [0, 8]);
    }
  });
});
