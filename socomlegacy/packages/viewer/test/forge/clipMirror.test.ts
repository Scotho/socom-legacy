import { describe, expect, it } from 'vitest';
import { faceVerts, facePoints, liveFaces, type EditMesh } from '../../src/forge/geometry/editMesh';
import { clipFaces, fillHoles, mirrorMatrix } from '../../src/forge/geometry/ops';
import { meshOfPolys } from '../../src/forge/geometry/hullGeometry';
import { box } from '../../src/forge/geometry/primitives';

// The Clipping tool's cut and the Mirror tool's reflection (browser adaptations; the reference editor's tools).
const OPTS = { textureName: 'brick', size: () => [64, 64] as [number, number], scaleTexel: 0.5 };
const closed = (m: EditMesh): boolean => {
  const runs = new Map<string, number>();
  for (const f of liveFaces(m)) { const vs = faceVerts(m, f); vs.forEach((v, i) => { const k = `${v}>${vs[(i + 1) % vs.length]}`; runs.set(k, (runs.get(k) ?? 0) + 1); }); }
  return [...runs].every(([k, n]) => { const [a, b] = k.split('>'); return n === 1 && runs.get(`${b}>${a}`) === 1; });
};
const ys = (m: EditMesh): number[] => liveFaces(m).flatMap((f) => facePoints(m, f).map((p) => p[1]!));
const solid = (): EditMesh => box([0, 0, 0], [40, 20, 40], OPTS);

describe('clipFaces', () => {
  it('Both: cuts round the box, keeps every face, stays closed', () => {
    const m = solid();
    const r = clipFaces(m, liveFaces(m), [0, 1, 0], 8, 'both');
    expect(r.cut).toHaveLength(4);
    expect(liveFaces(m)).toHaveLength(10);
    expect(closed(m)).toBe(true);
  });

  it('Front keeps the side the normal points away from; a cap closes it', () => {
    const m = solid();
    const r = clipFaces(m, liveFaces(m), [0, 1, 0], 8, 'front');
    expect(liveFaces(m)).toHaveLength(5);
    expect(Math.max(...ys(m))).toBe(8);
    expect('error' in fillHoles(m, liveFaces(m), r.cut)).toBe(false);
    expect(closed(m)).toBe(true);
  });

  it('Back keeps the other side', () => {
    const m = solid();
    clipFaces(m, liveFaces(m), [0, 1, 0], 8, 'back');
    expect(Math.min(...ys(m))).toBe(8);
  });

  it('a slanted plane, capped: closed', () => {
    const m = solid();
    const r = clipFaces(m, liveFaces(m), [1, 1, 0], 50 / Math.SQRT2, 'front');
    fillHoles(m, liveFaces(m), r.cut);
    expect(closed(m)).toBe(true);
  });

  it('a plane missing the shape cuts nothing', () => {
    const m = solid();
    expect(clipFaces(m, liveFaces(m), [0, 1, 0], 50, 'front').cut).toHaveLength(0);
    expect(liveFaces(m)).toHaveLength(6);
  });
});

// The Forge review of 2026-12-22, row 32 (product track, the editor's own tool): the cut's points on a face were sorted
// along the plane and every neighbouring pair joined, even where the space between two of them lies OUTSIDE the face. A
// U or an L (the Polygon tool draws such outlines as one face) clipped through both prongs got a face over its notch,
// and a backwards one inside it. A pair is joined only where the line between them runs inside the face.
describe('clipFaces on a face that is not convex (row 32)', () => {
  type P3 = [number, number, number];
  // A U lying flat, its notch open towards +z: 3 by 3 with a notch 1 wide and 2 deep. Area 7.
  const U: [number, number][] = [[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3]];
  const flat = (x: number, z: number): P3 => [x, 0, z];
  /** The same U tilted about the x axis: a point (x, z) of its own plane in space. */
  const C = Math.cos(0.5), S = Math.sin(0.5);
  const tilted = (x: number, z: number): P3 => [x, z * S, z * C];
  const mesh = (at: (x: number, z: number) => P3): EditMesh => meshOfPolys([{ points: U.map(([x, z]) => at(x, z)), surface: [3, 19, 0, 0, 0] }]);
  /** A face's points back in the U's own plane, by `back` (the inverse of the placing). */
  const plan = (m: EditMesh, f: number, back: (p: readonly number[]) => [number, number]): [number, number][] => facePoints(m, f).map(back);
  const signedArea = (ps: [number, number][]): number => ps.reduce((sum, [x, z], i) => { const [nx, nz] = ps[(i + 1) % ps.length]!; return sum + (x * nz - nx * z) / 2; }, 0);
  const holds = (ps: [number, number][], [px, pz]: [number, number]): boolean => {
    let inside = false;
    for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) {
      const [xi, zi] = ps[i]!, [xj, zj] = ps[j]!;
      if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  };
  const cases: { name: string; at: (x: number, z: number) => P3; back: (p: readonly number[]) => [number, number]; n: P3 }[] = [
    { name: 'flat', at: flat, back: (p) => [p[0]!, p[2]!], n: [0, 0, 1] },
    { name: 'tilted', at: tilted, back: (p) => [p[0]!, p[1]! * S + p[2]! * C], n: [0, S, C] },
  ];
  for (const c of cases) for (const [keep, area] of [['both', 7], ['front', 5], ['back', 2]] as const) {
    it(`a ${c.name} U clipped through both prongs, keeping ${keep}: the notch stays open, no face is turned over, the area is the U's`, () => {
      const m = mesh(c.at);
      const turn = Math.sign(signedArea(plan(m, 0, c.back)));
      clipFaces(m, liveFaces(m), c.n, 2, keep);                    // the plane z = 2 of the U's own plane: across both prongs and the notch
      const faces = liveFaces(m).map((f) => plan(m, f, c.back));
      for (const ps of faces) expect(Math.sign(signedArea(ps)), JSON.stringify(ps)).toBe(turn);   // none turned over
      expect(faces.reduce((sum, ps) => sum + Math.abs(signedArea(ps)), 0)).toBeCloseTo(area, 6);
      expect(faces.some((ps) => holds(ps, [1.5, 1.5]))).toBe(false);   // nothing lies over the notch
      expect(faces.some((ps) => holds(ps, [1.5, 2.5]))).toBe(false);
    });
  }

  it('a convex face is cut exactly as before', () => {
    const m = meshOfPolys([{ points: [[0, 0, 0], [3, 0, 0], [3, 0, 3], [0, 0, 3]], surface: [3, 19, 0, 0, 0] }]);
    const r = clipFaces(m, liveFaces(m), [0, 0, 1], 2, 'both');
    expect(r.cut).toHaveLength(1);
    expect(liveFaces(m)).toHaveLength(2);
  });
});

describe('mirrorMatrix', () => {
  it('reflects through the plane', () => {
    const M = mirrorMatrix([1, 0, 0], 30);
    const p = [10, 5, 7];
    expect([0, 1, 2].map((r) => M[r]! * p[0]! + M[4 + r]! * p[1]! + M[8 + r]! * p[2]! + M[12 + r]!)).toEqual([50, 5, 7]);
  });
});
