import { describe, expect, it } from 'vitest';
import {
  buildGrid, polygonNormal, probeFloor, RUINS_TERRACE_WEDGE, RUINS_TERRACE_WEDGE_OWNER, ruinsTerraceWedgePatch,
  type CollisionOwner, type GridParams, type WorldPoly,
} from '../src/index';

/**
 * RUINS-TERRACE-WEDGE, the owner's departure (HUMAN_TASKS H543; the owner, 2026-12-16: "Patch the hole"): on The Ruins
 * (MP12) the terrace's collider `worldmodel/g403` answers a near-vertical ground-class wall face before the terrace's
 * top in a half-unit wedge, so the floor pick there is 13 to 36 u under the feet -- in the original too (captures
 * FLOORGAP-PC1, FLOORGAP2-PC1: a still body, a prone crawl and a walk along it fall to the water). The departure puts
 * one face on the top's plane over the wall's footprint, before the wall in the owner's run
 * (`ruinsTerraceWedgePatch`). Synthetic hull, no disc: the faces are the disc's own, by their decoded corners (MP12_GEO
 * through `worldCollision`, to two decimals). The original's side -- the hull as read -- is held beside the departure.
 * The disc's own hull and the walker on it are another test's.
 */

const G403 = RUINS_TERRACE_WEDGE.owner;
const TERRACE = 86.73;

function face(points: number[], path: string, ditype = 3): WorldPoly {
  return { modelName: 'worldmodel', path, region: 0, ditype, material: 7, ptcount: points.length / 3, cameratype: 0, points: Float32Array.from(points) };
}
/** The terrace's top north of z 1710: before the wall in the disc's order, so never hidden (the disc's face 1). */
const northTop = (): WorldPoly => face([1422.25, 86.76, 1800, 1422.25, 86.76, 1710, 1350, 86.70, 1710], G403);
/** The soffit under the terrace: not ground-class, facing down (the disc's face 73). */
const soffit = (): WorldPoly => face([1355, 73.49, 1730, 1355, 73.49, 1690, 1385.65, 73.49, 1690, 1385, 73.49, 1730], G403, 2);
/** The hiding wall: ground-class, its own normal's y 0.02 (the disc's face 83). */
const wall = (): WorldPoly => face([1385, 73.49, 1730, 1385.65, 73.49, 1690, 1385, 43.37, 1690], G403);
/** The terrace's top south of z 1710: after the wall in the disc's order, so hidden under it (the disc's face 177). */
const southTop = (): WorldPoly => face([1350, 86.70, 1710, 1422.25, 86.76, 1710, 1422.25, 86.76, 1619.92], G403);
/** The bank under the terrace, another collider (`worldmodel/g476_2`, the disc's face 22). */
const bank = (): WorldPoly => face([1385, 43.37, 1730, 1385, 43.37, 1690, 1377.5, 36.89, 1690, 1377.5, 36.89, 1730], 'worldmodel/g476_2');
/** A level floor at the water's height under all of it, facing up: where a fall ends. */
const water = (): WorldPoly => face([1300, 43.37, 1800, 1450, 43.37, 1800, 1450, 43.37, 1600, 1300, 43.37, 1600], 'worldmodel/floor');

function hullAsRead(order: 'disc' | 'top-first' = 'disc', owner = G403): { polys: WorldPoly[]; owners: CollisionOwner[] } {
  const run = order === 'disc' ? [northTop(), soffit(), wall(), southTop()] : [northTop(), soffit(), southTop(), wall()];
  const polys = [face([0, 0, 100, 0, 0, -100, 0, 100, -100, 0, 100, 100], 'worldmodel/before'), ...run, bank(), water()];
  for (const p of run) p.path = owner;
  const owners: CollisionOwner[] = [
    { modelName: 'worldmodel', path: 'worldmodel/before', first: 0, count: 1 },
    { modelName: 'worldmodel', path: owner, first: 1, count: 4 },
    { modelName: 'worldmodel', path: 'worldmodel/g476_2', first: 5, count: 1 },
    { modelName: 'worldmodel', path: 'worldmodel/floor', first: 6, count: 1 },
  ];
  return { polys, owners };
}
function gridOf(h: { polys: WorldPoly[]; owners: CollisionOwner[] }) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: 0, originZ: 0 };
  return buildGrid(params, [], [], h.polys, h.owners);
}
/** The wall's footprint edge at `z`: x 1385 to this. */
const wallEdge = (z: number): number => 1385 + 0.65 * (1730 - z) / 40;
/** Columns inside the wedge (the wall's footprint under the south top), `fractions` of the way from x 1385 to the wall's edge. */
function wedgeColumns(fractions: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let z = 1690.5; z < 1710; z += 1) for (const f of fractions) out.push([1385 + f * (wallEdge(z) - 1385), z]);
  return out;
}

describe('RUINS-TERRACE-WEDGE: labelled the owner\'s departure (H543)', () => {
  it('names the departure, the owner\'s row and his words, and the collider it patches', () => {
    expect(RUINS_TERRACE_WEDGE_OWNER).toContain('H543');
    expect(RUINS_TERRACE_WEDGE_OWNER).toContain('Patch the hole');
    expect(RUINS_TERRACE_WEDGE.owner).toBe('worldmodel/g403');
  });
});

describe('RUINS-TERRACE-WEDGE: the floor pick in the wedge (synthetic hull, the disc\'s faces)', () => {
  it('as read (the original): from the terrace the pick in the wedge is the wall, far under the feet', () => {
    const grid = gridOf(hullAsRead());
    for (const [x, z] of wedgeColumns([0.25, 0.5, 0.75])) {
      const pick = probeFloor(grid, x, TERRACE, z);
      expect(pick, `(${x}, ${z})`).not.toBeNull();
      expect(pick!.y, `(${x}, ${z}): the wall's height`).toBeLessThan(73.5);
      expect(pick!.y, `(${x}, ${z}): the wall's height`).toBeGreaterThan(43.3);
      expect(pick!.normal[1], `(${x}, ${z}): a near-vertical face`).toBeLessThan(0.1);
    }
  });

  it('patched: from the terrace the pick in the wedge is the terrace, edge to edge (RED: it was the wall)', () => {
    const read = hullAsRead();
    const grid = gridOf(ruinsTerraceWedgePatch(read.polys, read.owners, 'MP12'));
    for (const [x, z] of wedgeColumns([0, 0.25, 0.5, 0.75, 1])) {
      const pick = probeFloor(grid, x, TERRACE, z);
      expect(pick, `(${x}, ${z})`).not.toBeNull();
      expect(pick!.y, `(${x}, ${z})`).toBeCloseTo(TERRACE, 1);
      expect(pick!.normal[1], `(${x}, ${z}): level`).toBeGreaterThan(0.99);
      expect(pick!.poly.path).toBe(G403);
    }
  });

  it('outside the wedge every pick is the face it was, from the terrace and from the bank', () => {
    const read = hullAsRead();
    const before = gridOf(read), after = gridOf(ruinsTerraceWedgePatch(read.polys, read.owners, 'MP12'));
    const columns: [number, number, number][] = [
      [1384.5, TERRACE, 1700], [1386.5, TERRACE, 1700], [1400, TERRACE, 1650], [1385.2, TERRACE, 1680],   // the terrace beside it
      [1385.2, TERRACE, 1715], [1385.1, TERRACE, 1725],                                                    // north of z 1710: never hidden
      [1380, 40, 1700], [1384.9, 43.3, 1700],                                                              // the bank under it
    ];
    for (const [x, y, z] of columns) {
      const was = probeFloor(before, x, y, z), is = probeFloor(after, x, y, z);
      expect(was, `(${x}, ${y}, ${z})`).not.toBeNull();
      expect(is!.poly, `(${x}, ${y}, ${z}): the same face`).toBe(was!.poly);
      expect(is!.y).toBe(was!.y);
    }
  });

  it('from under the terrace, in the wedge\'s own columns, the pick is as read: the added face is over the head, never chosen', () => {
    const read = hullAsRead();
    const before = gridOf(read), after = gridOf(ruinsTerraceWedgePatch(read.polys, read.owners, 'MP12'));
    for (const [x, z] of wedgeColumns([0.25, 0.5, 0.75])) {
      const was = probeFloor(before, x, 43.37, z), is = probeFloor(after, x, 43.37, z);
      expect(is?.poly ?? null, `(${x}, ${z})`).toBe(was?.poly ?? null);
    }
  });
});

describe('RUINS-TERRACE-WEDGE: the patch\'s bookkeeping', () => {
  it('puts one face in the owner\'s run just before the wall; the owner counts it; later owners move on', () => {
    const read = hullAsRead();
    const { polys, owners } = ruinsTerraceWedgePatch(read.polys, read.owners, 'MP12');
    expect(polys).toHaveLength(read.polys.length + 1);
    expect(owners.map((o) => [o.path, o.first, o.count, o.added ?? 0])).toEqual([
      ['worldmodel/before', 0, 1, 0], [G403, 1, 5, 1], ['worldmodel/g476_2', 6, 1, 0], ['worldmodel/floor', 7, 1, 0],
    ]);
    // the run: north top, soffit, THE ADDED FACE, the wall, the south top
    expect(polys[1]).toBe(read.polys[1]);
    expect(polys[2]).toBe(read.polys[2]);
    expect(polys[4]).toBe(read.polys[3]);
    expect(polys[5]).toBe(read.polys[4]);
    expect(polys[6]).toBe(read.polys[5]);
    const added = polys[3]!, top = read.polys[4]!;
    expect(added.path).toBe(G403);
    expect([added.ditype, added.material, added.region, added.cameratype]).toEqual([top.ditype, top.material, top.region, top.cameratype]);
    expect(added.ptcount).toBe(added.points.length / 3);
    expect(polygonNormal(added.points)![1]).toBeGreaterThan(0.99);
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    for (let k = 0; k < added.points.length; k += 3) { xs.push(added.points[k]!); ys.push(added.points[k + 1]!); zs.push(added.points[k + 2]!); }
    // over the wall's footprint box (x 1385 to 1385.65, z 1690 to 1730) with its margin, cut at the south top's edge, z 1710
    expect(Math.min(...xs)).toBeCloseTo(1384.99, 2);
    expect(Math.max(...xs)).toBeCloseTo(1385.66, 2);
    expect(Math.min(...zs)).toBeCloseTo(1689.99, 2);
    expect(Math.max(...zs)).toBeCloseTo(1710, 2);
    for (const y of ys) expect(y).toBeCloseTo(TERRACE, 1);
  });

  it('the stem is read without its case; any other map comes back as given', () => {
    const read = hullAsRead();
    expect(ruinsTerraceWedgePatch(read.polys, read.owners, 'mp12').polys).toHaveLength(read.polys.length + 1);
    for (const stem of ['MP72', 'MP2', 'MP1', 'MP120', 'M12']) {
      const out = ruinsTerraceWedgePatch(read.polys, read.owners, stem);
      expect(out.polys, stem).toBe(read.polys);
      expect(out.owners, stem).toBe(read.owners);
    }
  });

  it('an MP12 without the collider as named, or whose top is not hidden (it comes before the wall), comes back as given', () => {
    const renamed = hullAsRead('disc', 'worldmodel/g404');
    expect(ruinsTerraceWedgePatch(renamed.polys, renamed.owners, 'MP12').polys).toBe(renamed.polys);
    const unhidden = hullAsRead('top-first');
    expect(ruinsTerraceWedgePatch(unhidden.polys, unhidden.owners, 'MP12').polys).toBe(unhidden.polys);
  });
});
