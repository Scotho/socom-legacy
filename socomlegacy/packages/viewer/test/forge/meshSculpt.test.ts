import { describe, expect, it } from 'vitest';
import { makeDisplacement, type SculptBrush } from '../../src/forge/geometry/displacement';
import { polysOfHullObject } from '../../src/forge/geometry/hullGeometry';
import type { GeoObject } from '../../src/forge/geometry/world';
import { faceNormal, liveFaces, vertPos, type EditMesh } from '../../src/forge/geometry/editMesh';
import { cornerShading, holdPoints, meshTopology, movePoints, pointNormal, refreshCornerNormals, sculptPoints } from '../../src/forge/geometry/meshSculpt';
import { box, plane, type PrimitiveOptions } from '../../src/forge/geometry/primitives';
import { brushNoise, rampPoint, terraceHeight } from '../../src/forge/geometry/brushShapes';

/**
 * The sculpt brush on a mesh's own points (`src/forge/geometry/meshSculpt`; a browser adaptation, FG.R2 -- the game has
 * no editor; the Forge's owner, 2026-12-07: "can't it work without one? I want to streamline the workflow"). Unit tests
 * on built meshes.
 */

const OPTS: PrimitiveOptions = { textureName: 'grass', size: () => [64, 64], scaleTexel: 0.5 };
const brush = (over: Partial<SculptBrush>): SculptBrush => ({ centre: [0, 0, 0], radius: 1, falloff: 'constant', mode: 'raise', amount: 1, rate: 1, ...over });
const allVerts = (m: EditMesh): number[] => Array.from({ length: m.verts.length / 3 }, (_, i) => i);
/** The point of a plane's grid nearest `p`. */
const nearest = (m: EditMesh, p: readonly number[]): number =>
  allVerts(m).reduce((b, v) => (Math.hypot(...vertPos(m, v).map((x, k) => x - p[k]!)) < Math.hypot(...vertPos(m, b).map((x, k) => x - p[k]!)) ? v : b), 0);

describe('sculptPoints', () => {
  it('raises the points within the brush along their normal, the rest left; lower pushes the other way', () => {
    const m = plane([0, 0, 0], 4, 4, 4, OPTS);
    const topo = meshTopology(m);
    const mid = nearest(m, [0, 0, 0]), edge = nearest(m, [2, 0, 2]);
    const n = pointNormal(m, mid, topo)!;
    const moved = sculptPoints(m, allVerts(m), brush({ radius: 0.5, amount: 0.25 }), topo, null);
    expect(moved).toEqual([mid]);
    vertPos(m, mid).forEach((x, k) => expect(x).toBeCloseTo(n[k]! * 0.25));
    expect(vertPos(m, edge)).toEqual([2, 0, 2]);
    sculptPoints(m, [mid], brush({ radius: 0.5, amount: 0.25, mode: 'lower' }), topo, null);
    vertPos(m, mid).forEach((x) => expect(x).toBeCloseTo(0));
  });

  it('pushes the way the brush gives when it gives one (Normal Mode X, Y, Z)', () => {
    const m = plane([0, 0, 0], 4, 4, 4, OPTS);
    const topo = meshTopology(m);
    const mid = nearest(m, [0, 0, 0]);
    sculptPoints(m, [mid], brush({ radius: 0.5, amount: 0.5, direction: [1, 0, 0] }), topo, null);
    expect(vertPos(m, mid)[0]).toBeCloseTo(0.5);
    expect(vertPos(m, mid)[1]).toBeCloseTo(0);
  });

  it('smooths a spike back toward its neighbours and flattens toward the plane given', () => {
    const m = plane([0, 0, 0], 4, 4, 4, OPTS);
    const topo = meshTopology(m);
    const mid = nearest(m, [0, 0, 0]);
    m.verts[mid * 3 + 1] = 1;
    sculptPoints(m, [mid], brush({ mode: 'smooth', radius: 2, rate: 0.5 }), topo, null);
    expect(vertPos(m, mid)[1]).toBeCloseTo(0.5);
    sculptPoints(m, [mid], brush({ mode: 'flatten', radius: 2, rate: 1 }), topo, { point: [0, 0.2, 0], normal: [0, 1, 0] });
    expect(vertPos(m, mid)[1]).toBeCloseTo(0.2);
  });

  it('leaves the points for Set and Erase (no base to measure from) and for Move', () => {
    const m = plane([0, 0, 0], 4, 4, 4, OPTS);
    const topo = meshTopology(m);
    const before = [...m.verts];
    for (const mode of ['set', 'erase', 'move'] as const) expect(sculptPoints(m, allVerts(m), brush({ mode, radius: 3, target: 1 }), topo, null)).toEqual([]);
    expect(m.verts).toEqual(before);
  });
});

describe('holdPoints and movePoints', () => {
  it('carries the held points from where they were taken, so dragging back puts them back', () => {
    const m = plane([0, 0, 0], 4, 4, 4, OPTS);
    const topo = meshTopology(m);
    const mid = nearest(m, [0, 0, 0]);
    const hold = holdPoints(m, allVerts(m), { centre: [0, 0, 0], radius: 0.5, falloff: 'constant', direction: [0, 1, 0] }, topo);
    expect(hold.verts).toEqual([mid]);
    movePoints(m, hold, 2);
    expect(vertPos(m, mid)[1]).toBeCloseTo(2);
    movePoints(m, hold, 0);
    expect(vertPos(m, mid)).toEqual([0, 0, 0]);
  });
});

describe('corner normals after a stroke', () => {
  it('keeps a box\'s flat corners flat: each its own face\'s new normal; drops the faces\' stored normals', () => {
    const m = box([0, 0, 0], [2, 2, 2], OPTS);
    const topo = meshTopology(m);
    const flat = cornerShading(m, allVerts(m), topo);
    expect([...flat.values()].every(Boolean)).toBe(true);
    const top = allVerts(m).find((v) => vertPos(m, v).every((x) => x === 2))!;
    m.verts[top * 3 + 1] = 3;
    const touched = refreshCornerNormals(m, [top], topo, flat);
    expect(touched.length).toBeGreaterThan(0);
    for (const f of touched) {
      const n = faceNormal(m, f);
      expect(m.faces[f]!.normal).toBeNull();
      for (const c of m.faces[f]!.corners) if (m.cVert[c] === top) [0, 1, 2].forEach((k) => expect(m.cNormal[c * 3 + k]).toBeCloseTo(n[k]!));
    }
    expect(liveFaces(m).length).toBe(6);
  });
});

describe('Noise, Terrace and Ramp (`src/forge/geometry/brushShapes`)', () => {
  it('noise is the same for the same place and seed, -1..1, and differs between places', () => {
    const a = brushNoise([1.3, 0, 2.7], 2), b = brushNoise([1.3, 0, 2.7], 2);
    expect(a).toBe(b);
    const many = Array.from({ length: 50 }, (_, i) => brushNoise([i * 0.7, 0, i * 1.1], 2));
    expect(many.every((x) => x >= -1 && x <= 1)).toBe(true);
    expect(new Set(many.map((x) => x.toFixed(3))).size).toBeGreaterThan(10);
  });

  it('terrace snaps a point straight up to the nearest step', () => {
    const m = plane([0, 0, 0], 4, 4, 4, OPTS);
    const topo = meshTopology(m);
    const mid = nearest(m, [0, 0, 0]);
    m.verts[mid * 3 + 1] = 0.8;
    // Its reach round the centre: the point 0.8 above it is in, the neighbours 1 away out.
    sculptPoints(m, [mid], brush({ mode: 'terrace', radius: 0.9, step: 1, up: [0, 1, 0] }), topo, null);
    expect(vertPos(m, mid)[1]).toBeCloseTo(1);
    expect(terraceHeight(1.4, 1)).toBe(1);
  });

  it('ramp lays the points along its line on the straight slope between its ends, those off its width left', () => {
    const m = plane([0, 0, 0], 4, 4, 4, OPTS);
    const topo = meshTopology(m);
    const ramp = { from: [-2, 0, 0], to: [2, 2, 0] };
    const mid = nearest(m, [0, 0, 0]), off = nearest(m, [0, 0, 2]);
    sculptPoints(m, allVerts(m), brush({ mode: 'ramp', radius: 0.5, ramp, up: [0, 1, 0] }), topo, null);
    expect(vertPos(m, mid)[1]).toBeCloseTo(1);
    expect(vertPos(m, nearest(m, [1, 1.5, 0]))[1]).toBeCloseTo(1.5);
    expect(vertPos(m, off)[1]).toBe(0);
    expect(rampPoint([0, 5, 1], [-2, 0, 0], [2, 2, 0], [0, 1, 0]).across).toBeCloseTo(1);
  });
});

describe('collision follows the sculpt (`polysOfHullObject`, the Collision layer\'s objects)', () => {
  const surface = [3, 0, 0, 0, 0] as const;
  it('a displaced face is its grid\'s triangles, not the flat face under it', () => {
    const m = plane([0, 0, 0], 4, 4, 1, OPTS);
    const f = liveFaces(m)[0]!;
    makeDisplacement(m, f, 2);
    m.faces[f]!.disp!.heights[12] = 3;                        // the middle point of a 5x5 grid lifted
    const o: GeoObject = { id: 'c:1', name: 'hull', kind: 'mesh', mesh: m, solid: [...surface] };
    const polys = polysOfHullObject(o, [...surface]);
    expect(polys).toHaveLength(32);                           // 4x4 cells, two triangles each
    expect(Math.max(...polys.flatMap((p) => p.points.map((q) => Math.abs(q[1]))))).toBeCloseTo(3);
  });

  it('a face sculpted off its plane is split into triangles; a flat one stays whole', () => {
    const m = plane([0, 0, 0], 4, 4, 1, OPTS);
    const o: GeoObject = { id: 'c:1', name: 'hull', kind: 'mesh', mesh: m, solid: [...surface] };
    expect(polysOfHullObject(o, [...surface])).toHaveLength(1);
    m.verts[1] = 1;                                           // one corner raised
    expect(polysOfHullObject(o, [...surface])).toHaveLength(2);
  });
});
