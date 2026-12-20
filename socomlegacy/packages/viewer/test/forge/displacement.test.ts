import { describe, expect, it } from 'vitest';
import {
  bakeDisplacements, displacementContext, displacementGrid, grabDisplacements, gridFrame, moveGrab, gridPositions, gridSide, makeDisplacement, nearestGridHeight, removeDisplacement,
  resampleGrid, sculpt, setDisplacementPower, sewDisplacements, sewPlan, DISPLACEMENT_POWER_MAX, type SculptBrush,
} from '../../src/forge/geometry/displacement';
import { cloneMesh, facePoints, faceVerts, liveFaces, triangulate, vertPos, type EditMesh } from '../../src/forge/geometry/editMesh';
import { decodeGeometry, encodeGeometry } from '../../src/forge/geometry/geometryFile';
import { transformVerts, translation } from '../../src/forge/geometry/ops';
import { box, plane, type PrimitiveOptions } from '../../src/forge/geometry/primitives';
import { dabGridPoints, faceBlends, fillGridPoints, gridBytes, gridPointsInBrush, nearestGridPoint, vertexViewParts } from '../../src/forge/geometry/vertexPaint';
import type { WorldGeometry } from '../../src/forge/geometry/world';
import { compileMesh, type DrawSources } from '../../src/forge/geometry/worldMesh';

/**
 * Displacements with subdivision levels (`src/forge/geometry/displacement`; a browser adaptation, FG.R2 -- the game has
 * no editor; the Forge's owner, 2026-12-05: "we can have multi levels as we are only doing this in the editor, once we
 * bake the map, it will be converted to final triangle output"). Unit tests on built meshes.
 */

const OPTS: PrimitiveOptions = { textureName: 'grass', size: () => [64, 64], scaleTexel: 0.5 };
const brush = (over: Partial<SculptBrush>): SculptBrush => ({ centre: [0, 0, 0], radius: 1, falloff: 'smooth', mode: 'raise', amount: 1, rate: 1, ...over });

/** Every pair of grid points of two displaced faces standing on one base point stand on one point displaced too: no crack. */
function cracks(m: EditMesh): number {
  const ctx = displacementContext(m);
  const faces = liveFaces(m).filter((f) => m.faces[f]!.disp);
  const grids = faces.map((f) => ({ frame: gridFrame(m, f, ctx), pos: gridPositions(m, f, ctx) }));
  let bad = 0;
  for (let a = 0; a < grids.length; a++) for (let b = a + 1; b < grids.length; b++) {
    const A = grids[a]!, B = grids[b]!;
    for (let i = 0; i * 3 < A.pos.length; i++) for (let j = 0; j * 3 < B.pos.length; j++) {
      const same = (x: Float64Array, y: Float64Array): boolean => Math.hypot(x[i * 3]! - y[j * 3]!, x[i * 3 + 1]! - y[j * 3 + 1]!, x[i * 3 + 2]! - y[j * 3 + 2]!) < 1e-6;
      if (same(A.frame.base, B.frame.base) && !same(A.pos, B.pos)) bad++;
    }
  }
  return bad;
}

describe('displacement levels', () => {
  it('a displacement is made at any level from 1 to the most, a level out of range kept inside it', () => {
    const m = plane([0, 0, 0], 8, 8, 1, OPTS);
    for (let p = 1; p <= DISPLACEMENT_POWER_MAX; p++) {
      expect(makeDisplacement(m, 0, p)).toBe(true);
      expect(m.faces[0]!.disp!.power).toBe(p);
      expect(m.faces[0]!.disp!.heights).toHaveLength(gridSide(p) ** 2);
    }
    makeDisplacement(m, 0, 99);
    expect(m.faces[0]!.disp!.power).toBe(DISPLACEMENT_POWER_MAX);
    const g = displacementGrid(m, 0);
    expect(g.triangles).toHaveLength(2 * (gridSide(DISPLACEMENT_POWER_MAX) - 1) ** 2);
    expect(removeDisplacement(m, 0)).toBe(true);
    expect(m.faces[0]!.disp).toBeUndefined();
    expect(removeDisplacement(m, 0)).toBe(false);
  });

  it('a finer level keeps the shape, its new points spread between the old; a coarser one keeps the points it shares', () => {
    const coarse = [0, 2, 4, 2, 4, 6, 4, 6, 8];                  // level 1: 3 x 3
    const fine = resampleGrid(coarse, 1, 2);                    // level 2: 5 x 5
    expect(fine).toHaveLength(25);
    expect(fine[0]).toBe(0);
    expect(fine[2]).toBe(2);                                    // the old (1, 0)
    expect(fine[1]).toBe(1);                                    // between (0, 0) and (1, 0)
    expect(fine[12]).toBe(4);                                   // the old middle
    expect(fine[6]).toBe(2);                                    // (1, 1): the four round it, bilinear
    expect(resampleGrid(fine, 2, 1)).toEqual(coarse);
    // Four lanes a point (a grid's colours): each lane spread alone.
    const lanes = Array.from({ length: 9 }, (_, k) => [coarse[k]!, 10 * coarse[k]!, 0, 1]).flat();
    const rgba = resampleGrid(lanes, 1, 2, 4);
    expect(rgba).toHaveLength(25 * 4);
    expect(rgba.slice(6 * 4, 6 * 4 + 4)).toEqual([2, 20, 0, 1]);

    const m = plane([0, 0, 0], 8, 8, 1, OPTS);
    makeDisplacement(m, 0, 1);
    m.faces[0]!.disp!.heights = [...coarse];
    m.faces[0]!.disp!.colors = Array.from({ length: 9 * 4 }, (_, i) => (i % 4 === 3 ? 1 : (i >> 2) / 8));
    expect(setDisplacementPower(m, 0, 3)).toBe(true);
    expect(m.faces[0]!.disp!.heights).toHaveLength(81);
    expect(m.faces[0]!.disp!.colors).toHaveLength(81 * 4);
    expect(setDisplacementPower(m, 0, 3)).toBe(false);          // already there
    expect(setDisplacementPower(m, 0, 1)).toBe(true);
    expect(m.faces[0]!.disp!.heights).toEqual(coarse);
  });

  it('a displaced face made again at another level is re-levelled, its shape kept', () => {
    const m = plane([0, 0, 0], 8, 8, 1, OPTS);
    makeDisplacement(m, 0, 1);
    m.faces[0]!.disp!.heights[4] = 3;                           // the middle
    makeDisplacement(m, 0, 2);
    expect(m.faces[0]!.disp!.power).toBe(2);
    expect(m.faces[0]!.disp!.heights[12]).toBe(3);
  });
});

describe('the sculpt brush', () => {
  it('raises at the finest level by the falloff, the centre by the whole amount', () => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 2);
    expect(sculpt(m, [0], brush({ radius: 4, amount: 3 }))).toEqual([0]);
    const g = displacementGrid(m, 0);
    expect(Math.max(...g.points.map((p) => p[1]))).toBeCloseTo(3);
    expect(g.points.filter((p) => p[1] > 1e-9)).toHaveLength(1);   // the next points are 4 away: past the radius
  });

  it('at a coarser level, moves that level’s points and carries the change to the finer ones between, their own detail kept', () => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 3);                                  // 9 x 9, 2 apart
    const d = m.faces[0]!.disp!;
    d.heights[1 * 9 + 1] = 5;                                   // a fine bump at (1, 1)
    // Level 1 (3 x 3, 8 apart): the middle point alone is in reach.
    sculpt(m, [0], brush({ radius: 2, amount: 2, level: 1 }));
    expect(d.heights[4 * 9 + 4]).toBeCloseTo(2);                // the level-1 middle
    expect(d.heights[4 * 9 + 2]).toBeCloseTo(1);                // half way to the next level-1 point
    expect(d.heights[2 * 9 + 2]).toBeCloseTo(0.5);              // a quarter cell from two of them
    expect(d.heights[1 * 9 + 1]).toBeCloseTo(5 + 2 * (1 / 4) * (1 / 4));   // the bump rides on the change
    // Level 0: the corners alone.
    const n = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(n, 0, 2);
    const corner = vertPos(n, faceVerts(n, 0)[0]!);
    sculpt(n, [0], brush({ centre: corner, radius: 1, amount: 4, level: 0, falloff: 'constant' }));
    expect(n.faces[0]!.disp!.heights[0]).toBe(4);
    expect(n.faces[0]!.disp!.heights[2]).toBe(2);               // half way along the side
    expect(n.faces[0]!.disp!.heights[24]).toBe(0);              // the far corner
  });

  it('lowers, smooths, flattens, sets and erases', () => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 2);
    const h = m.faces[0]!.disp!.heights;
    sculpt(m, [0], brush({ radius: 1, amount: 2, mode: 'lower' }));
    expect(h[12]).toBeCloseTo(-2);
    sculpt(m, [0], brush({ centre: [0, -2, 0], radius: 1, mode: 'smooth', rate: 1, falloff: 'constant' }));
    expect(h[12]).toBeCloseTo(0);                               // its four neighbours' mean
    sculpt(m, [0], brush({ radius: 20, mode: 'set', target: 1.5, falloff: 'constant' }));
    expect(h.every((x) => Math.abs(x - 1.5) < 1e-9)).toBe(true);
    sculpt(m, [0], brush({ centre: [0, 1.5, 0], radius: 20, mode: 'flatten', target: 0.5, rate: 0.5, falloff: 'constant' }));
    expect(h[0]).toBeCloseTo(1);
    sculpt(m, [0], brush({ centre: [0, 1, 0], radius: 20, mode: 'erase', falloff: 'constant' }));
    expect(h.every((x) => Math.abs(x) < 1e-9)).toBe(true);
    expect(nearestGridHeight(m, 0, [0, 0, 0])).toEqual({ point: 12, height: 0 });
  });

  it('measures across its axis when it has one (a cylinder), straight when it has none (a sphere)', () => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 2);
    expect(sculpt(m, [0], brush({ centre: [0, 10, 0], radius: 1 }))).toEqual([]);
    expect(sculpt(m, [0], brush({ centre: [0, 10, 0], radius: 1, axis: [0, 1, 0] }))).toEqual([0]);
  });
});

describe('the brush direction (Normal Mode)', () => {
  // The Forge's owner, 2026-12-06: "it does not seem to perform the brush in that direction" -- a set way pushes every point that way.
  const pushed = (direction?: number[]): { x: number; y: number; z: number } => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 2);
    const before = displacementGrid(m, 0).points;
    sculpt(m, [0], brush({ radius: 4, amount: 3, ...(direction ? { direction } : {}) }));
    const after = displacementGrid(m, 0).points;
    const k = before.findIndex((p) => Math.hypot(p[0], p[2]) < 1e-9);       // the centre point
    return { x: after[k]![0] - before[k]![0], y: after[k]![1] - before[k]![1], z: after[k]![2] - before[k]![2] };
  };

  it('none: each point lifted along its own direction', () => {
    const d = pushed();
    expect(d.y).toBeCloseTo(3);
    expect(Math.abs(d.x) + Math.abs(d.z)).toBeCloseTo(0);
  });

  it('a set way pushes the point that way, sideways off the surface too', () => {
    const x = pushed([1, 0, 0]);
    expect(x.x).toBeCloseTo(3);
    expect(Math.abs(x.y) + Math.abs(x.z)).toBeCloseTo(0);
    const slant = pushed([Math.SQRT1_2, Math.SQRT1_2, 0]);
    expect(slant.x).toBeCloseTo(3 * Math.SQRT1_2);
    expect(slant.y).toBeCloseTo(3 * Math.SQRT1_2);
  });

  it('a move held a set way carries the points that way, set from the start', () => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 2);
    const before = displacementGrid(m, 0).points;
    const grabs = grabDisplacements(m, [0], { centre: [0, 0, 0], radius: 8, falloff: 'linear', direction: [0, 0, 1] });
    expect(grabs.map((g) => g.face)).toEqual([0]);
    moveGrab(m, grabs, 2);
    const k = before.findIndex((p) => Math.hypot(p[0], p[2]) < 1e-9);
    expect(displacementGrid(m, 0).points[k]![2] - before[k]![2]).toBeCloseTo(2);
    moveGrab(m, grabs, 0);
    expect(displacementGrid(m, 0).points[k]![2]).toBeCloseTo(before[k]![2]);
  });

  it('keeps the push with the face when the face turns, and through a level change and a save', () => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 2);
    sculpt(m, [0], brush({ radius: 4, amount: 3, direction: [1, 0, 0] }));
    expect(m.faces[0]!.disp!.offsets).toBeDefined();
    setDisplacementPower(m, 0, 3);
    expect(m.faces[0]!.disp!.offsets).toHaveLength(gridSide(3) ** 2 * 3);
    const g: WorldGeometry = { objects: [{ id: 'p', name: 'Plane', kind: 'plane', mesh: m, solid: [3, 0, 0, 0, 0] }], collision: null, ownerNodes: null };
    const back = decodeGeometry(encodeGeometry({ geo: g, hull: null, lent: [] }));
    expect(back.geo.objects[0]!.mesh.faces[0]!.disp!.offsets).toEqual(m.faces[0]!.disp!.offsets);
    expect(cloneMesh(m).faces[0]!.disp!.offsets).toEqual(m.faces[0]!.disp!.offsets);
  });

  it('erase eases the sideways push back out', () => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 2);
    sculpt(m, [0], brush({ radius: 4, amount: 3, direction: [1, 0, 0] }));
    for (let i = 0; i < 40; i++) sculpt(m, [0], brush({ radius: 8, mode: 'erase', rate: 1 }));
    expect(Math.max(...m.faces[0]!.disp!.offsets!.map(Math.abs))).toBeLessThan(1e-6);
  });

  it('two faces pushed sideways keep one shared edge: no crack', () => {
    const m = plane([0, 0, 0], 8, 4, 2, OPTS);
    const faces = liveFaces(m);
    for (const f of faces) makeDisplacement(m, f, 2);
    sculpt(m, faces, brush({ centre: [0, 0, 0], radius: 3, amount: 1, direction: [0, 0, 1] }));
    sewDisplacements(m, sewPlan(m));
    expect(cracks(m)).toBe(0);
  });
});

describe('the move brush', () => {
  it('holds the points under the brush and lifts them by the drag, the falloff easing it; set from the start, so dragging back puts them back', () => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 2);
    sculpt(m, [0], brush({ centre: [4, 0, 4], radius: 4, amount: 1 }));   // some shape of its own before the move
    const before = [...m.faces[0]!.disp!.heights];
    const grabs = grabDisplacements(m, [0], { centre: [0, 0, 0], radius: 8, falloff: 'linear' });
    expect(grabs.map((g) => g.face)).toEqual([0]);
    expect(moveGrab(m, grabs, 2)).toEqual([0]);
    const g = displacementGrid(m, 0);
    const centre = g.points.findIndex((p) => Math.hypot(p[0], p[2]) < 1e-9);
    expect(m.faces[0]!.disp!.heights[centre]).toBeCloseTo(before[centre]! + 2);   // the whole lift at the centre
    const corner = g.points.findIndex((p) => Math.abs(p[0]) > 7.9 && Math.abs(p[2]) > 7.9);
    expect(m.faces[0]!.disp!.heights[corner]).toBeCloseTo(before[corner]!);          // past the radius: left
    moveGrab(m, grabs, 5);
    moveGrab(m, grabs, 0);
    expect(m.faces[0]!.disp!.heights).toEqual(before);                               // not added drag on drag
  });

  it('at a coarser level, carries the finer points between with the held ones; a face out of reach is not held', () => {
    const m = plane([0, 0, 0], 16, 16, 1, OPTS);
    makeDisplacement(m, 0, 3);
    const grabs = grabDisplacements(m, [0], { centre: [0, 0, 0], radius: 6, falloff: 'linear', level: 1 });
    moveGrab(m, grabs, 4);
    const g = displacementGrid(m, 0);
    const at = (x: number, z: number): number => g.points.find((p) => Math.abs(p[0] - x) < 1e-9 && Math.abs(p[2] - z) < 1e-9)![1];
    expect(at(0, 0)).toBeCloseTo(4);
    expect(at(2, 0)).toBeCloseTo(3);           // a quarter of the way to the next level-1 point (8 away, outside the radius, so held at 0)
    expect(grabDisplacements(m, [0], { centre: [100, 0, 100], radius: 4, falloff: 'linear' })).toEqual([]);
  });
});

describe('the seams', () => {
  it('two displaced faces lift a shared edge the same way, even folded: no crack', () => {
    const m = plane([0, 0, 0], 8, 8, 2, OPTS);                 // four quads round a middle point
    // Fold it: the far row of points up, so the faces round the fold face different ways.
    const far = [...new Set(liveFaces(m).flatMap((f) => faceVerts(m, f)))].filter((v) => vertPos(m, v)[0] > 3.9);
    transformVerts(m, far, translation([0, 4, 0]));
    for (const f of liveFaces(m)) makeDisplacement(m, f, 2);
    for (const f of liveFaces(m)) m.faces[f]!.disp!.heights.fill(1);
    expect(cracks(m)).toBe(0);
  });

  it('a stroke on one face is sewn into its neighbour along the edge they share', () => {
    const m = plane([0, 0, 0], 8, 8, 2, OPTS);
    for (const f of liveFaces(m)) makeDisplacement(m, f, 2);
    const plan = sewPlan(m);
    const [a] = liveFaces(m);
    // A bump on one face only, at a point on its border.
    const d = m.faces[a!]!.disp!;
    d.heights.fill(0);
    for (let k = 0; k < 25; k++) if (k % 5 === 4 || k >= 20 || k % 5 === 0 || k < 5) d.heights[k] = 2;
    expect(cracks(m)).toBeGreaterThan(0);
    const changed = sewDisplacements(m, plan, [a!]);
    expect(changed.length).toBeGreaterThan(1);
    expect(cracks(m)).toBe(0);
  });

  it('a finer face beside a coarser one follows its straight line between the coarser points', () => {
    const m = plane([0, 0, 0], 8, 8, 2, OPTS);
    const fs = liveFaces(m);
    fs.forEach((f, i) => makeDisplacement(m, f, i === 0 ? 3 : 1));
    for (const f of fs) m.faces[f]!.disp!.heights = m.faces[f]!.disp!.heights.map((_, k) => (k * 37) % 5);
    sewDisplacements(m, sewPlan(m));
    expect(cracks(m)).toBe(0);
  });

  it('an edge or corner a plain face shares is held at 0; an open edge is free', () => {
    const b = box([0, 0, 0], [4, 4, 4], OPTS);
    const top = liveFaces(b).find((f) => faceVerts(b, f).every((v) => vertPos(b, v)[1] === 4))!;
    makeDisplacement(b, top, 2);
    b.faces[top]!.disp!.heights.fill(3);
    sewDisplacements(b, sewPlan(b));
    const h = b.faces[top]!.disp!.heights;
    for (let k = 0; k < 25; k++) {
      const i = k % 5, j = Math.floor(k / 5), border = i === 0 || j === 0 || i === 4 || j === 4;
      expect(h[k]).toBe(border ? 0 : 3);
    }
    const p = plane([0, 0, 0], 4, 4, 1, OPTS);                 // alone: every edge open
    makeDisplacement(p, 0, 2);
    p.faces[0]!.disp!.heights.fill(3);
    expect(sewDisplacements(p, sewPlan(p))).toEqual([]);
  });

  it('a face just displaced takes its displaced neighbour’s heights along their edge, leaving the neighbour as it was', () => {
    const m = plane([0, 0, 0], 8, 4, 2, OPTS);
    const [a, b] = liveFaces(m).filter((f) => faceVerts(m, f).some((v) => vertPos(m, v)[2] < -1.9));   // the two along one side
    for (const f of liveFaces(m)) if (f !== a && f !== b) m.faces[f] = null;   // no plain face beside them to hold an edge at 0
    makeDisplacement(m, a!, 2);
    m.faces[a!]!.disp!.heights.fill(2);
    const before = [...m.faces[a!]!.disp!.heights];
    makeDisplacement(m, b!, 2);
    sewDisplacements(m, sewPlan(m), [a!, b!], new Set([b!]));
    expect(m.faces[a!]!.disp!.heights).toEqual(before);
    expect(m.faces[b!]!.disp!.heights.filter((x) => x === 2).length).toBeGreaterThanOrEqual(5);
    expect(cracks(m)).toBe(0);
  });
});

describe('a displaced face’s own vertex colours', () => {
  it('are spread from its corners until painted, then its own; drawn, viewed and baked as they are', () => {
    const m = plane([0, 0, 0], 8, 8, 1, OPTS);
    makeDisplacement(m, 0, 2);
    expect(m.faces[0]!.disp!.colors).toBeUndefined();
    const hits = gridPointsInBrush(m, [0], [0, 0, 0], 1, 'constant');
    expect(hits.map((h) => h.point)).toEqual([12]);             // the middle alone: the next are 2 away
    const brushed = { channel: 'colour' as const, rgb: [255, 0, 0] as [number, number, number], alpha: 128, strength: 1, falloff: 'constant' as const, radius: 1 };
    expect(dabGridPoints(m, hits, brushed, 'paint')).toHaveLength(1);
    expect(m.faces[0]!.disp!.colors).toHaveLength(25 * 4);
    expect(gridBytes(m, 0, 12).slice(0, 3)).toEqual([255, 0, 0]);
    expect(gridBytes(m, 0, 0).slice(0, 3)).not.toEqual([255, 0, 0]);
    expect(nearestGridPoint(m, 0, [0.1, 0, 0.1])).toBe(12);
    // The draw carries the painted point's colour, at its grid vertex (`DrawSources.grids`).
    const sources: DrawSources = new Map();
    const [d] = compileMesh(m, undefined, sources);
    const base = sources.get(d!)!.grids!.get(0)!;
    expect(Array.from(d!.colors.slice((base + 12) * 4, (base + 12) * 4 + 3))).toEqual([255 / 128, 0, 0]);
    // The vertex views name the grid point of each drawn vertex.
    const view = vertexViewParts(m, [0], displacementGrid).solid!;
    expect(view.gridFaces.every((f) => f === 0)).toBe(true);
    expect(view.gridPoints.length).toBe(view.corners.length);
    // Apply: every point; an alpha below unity blends.
    expect(faceBlends(m, 0)).toBe(false);
    expect(fillGridPoints(m, [0], { channel: 'alpha', rgb: [0, 0, 0], alpha: 64 })).toBe(25);
    expect(faceBlends(m, 0)).toBe(true);
    expect(compileMesh(m)[0]!.vertexAlpha).toBe(true);
  });

  it('are kept by a copy and by the saved file', () => {
    const m = plane([0, 0, 0], 4, 4, 1, OPTS);
    makeDisplacement(m, 0, 2);
    m.faces[0]!.disp!.heights[3] = 1.25;
    fillGridPoints(m, [0], { channel: 'colour', rgb: [10, 20, 30], alpha: 128 });
    const copy = cloneMesh(m);
    expect(copy.faces[0]!.disp).toEqual(m.faces[0]!.disp);
    expect(copy.faces[0]!.disp!.colors).not.toBe(m.faces[0]!.disp!.colors);
    const g: WorldGeometry = { objects: [{ id: 'p', name: 'Plane', kind: 'plane', mesh: m, solid: [3, 0, 0, 0, 0] }], collision: null, ownerNodes: null };
    const back = decodeGeometry(encodeGeometry({ geo: g, hull: null, lent: [] }));
    expect(back.geo.objects[0]!.mesh.faces[0]!.disp).toEqual(m.faces[0]!.disp);
  });
});

describe('Bake Subdivision (bakeDisplacements)', () => {
  it('makes a grid cell a four-sided face where the grid stands, and deletes the displaced face', () => {
    const m = plane([0, 0, 0], 8, 8, 1, OPTS);
    const f = liveFaces(m)[0]!;
    makeDisplacement(m, f, 2);
    sculpt(m, [f], brush({ centre: [0, 0, 0], radius: 3, amount: 1 }));
    const grid = displacementGrid(m, f);
    const made = bakeDisplacements(m, [f]).get(f)!;
    expect(m.faces[f]).toBeNull();
    expect(made).toHaveLength(16);                            // 2^2 cells a side
    for (const nf of made) { expect(m.faces[nf]!.corners).toHaveLength(4); expect(m.faces[nf]!.disp).toBeUndefined(); }
    // Every point of the grid is a point of the new faces, and none else.
    const key = (p: readonly number[]): string => p.map((x) => x.toFixed(4)).join(',');
    const want = new Set(grid.points.map(key));
    const got = new Set(made.flatMap((nf) => faceVerts(m, nf).map((v) => key(vertPos(m, v)))));
    expect(got).toEqual(want);
  });

  it('draws each baked quad along the diagonal the grid used, so the surface is the one the levels showed', () => {
    const m = plane([0, 0, 0], 8, 8, 1, OPTS);
    const f = liveFaces(m)[0]!;
    makeDisplacement(m, f, 2);
    sculpt(m, [f], brush({ centre: [1, 0, 1], radius: 3, amount: 1 }));
    const grid = displacementGrid(m, f);
    const key = (p: readonly number[]): string => p.map((x) => x.toFixed(4)).join(',');
    const tri = (ps: readonly (readonly number[])[]): string => ps.map(key).sort().join('|');
    const want = new Set(grid.triangles.map((t) => tri(t.map((k) => grid.points[k]!))));
    const made = bakeDisplacements(m, [f]).get(f)!;
    const got = new Set(made.flatMap((nf) => { const ps = facePoints(m, nf); return triangulate(ps).map((t) => tri(t.map((k) => ps[k]!))); }));
    expect(got).toEqual(want);
  });

  it('shares the points two baked neighbours stand on', () => {
    const m = plane([0, 0, 0], 8, 4, 2, OPTS);
    const faces = liveFaces(m);
    for (const f of faces) makeDisplacement(m, f, 1);
    const made = [...bakeDisplacements(m, faces).values()].flat();
    const verts = new Set(made.flatMap((nf) => faceVerts(m, nf)));
    // The plane's 2 segments split both its sides (4 faces, each 2 x 2 cells at power 1): a 4 x 4 grid of cells baked.
    expect(made).toHaveLength(16);
    expect(verts.size).toBe(5 * 5);                             // 5 x 5 points, each shared edge's once
  });

  it('leaves a plain face alone', () => {
    const m = plane([0, 0, 0], 8, 8, 1, OPTS);
    const f = liveFaces(m)[0]!;
    expect(bakeDisplacements(m, [f]).size).toBe(0);
    expect(m.faces[f]).not.toBeNull();
  });
});
