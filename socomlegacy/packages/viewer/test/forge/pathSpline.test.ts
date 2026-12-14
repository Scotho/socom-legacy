import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { countSlots, fillCurve, knotHandles, sampleSpline, splitRuns, trimLine } from '../../src/forge/pathSpline';
import { fillRun } from '../../src/forge/pathFill';

/** The Path tool's spline (2026-12-12: "make it a smooth spline instead of just rigid lines ... basially should be a spline editor"). */
describe('the path spline', () => {
  const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
  const r3 = (p: Vector3): number[] => p.toArray().map((n) => Math.round(n * 1000) / 1000 + 0);   // + 0: no -0

  it('handles: a smooth point along its neighbours, a third of each way; a corner none; a set one mirrored; an open end toward its one neighbour', () => {
    const pts = [v(0, 0, 0), v(10, 0, 0), v(20, 0, 30)];
    const h = knotHandles(pts, false, [false, false, false], [null, null, null]);
    // The middle: along first-to-last (10, 0, 30) normalised, 10/3 back and sqrt(1000)/3 on.
    const dir = v(20, 0, 30).normalize();
    expect(r3(h.in[1]!)).toEqual(r3(dir.clone().multiplyScalar(-10 / 3)));
    expect(r3(h.out[1]!)).toEqual(r3(dir.clone().multiplyScalar(Math.sqrt(1000) / 3)));
    // The open ends: toward the one neighbour, nothing beyond.
    expect(r3(h.out[0]!)).toEqual([10 / 3, 0, 0].map((n) => Math.round(n * 1000) / 1000));
    expect(r3(h.in[0]!)).toEqual([0, 0, 0]);
    expect(r3(h.out[2]!)).toEqual([0, 0, 0]);
    // A corner: none; a set handle: out as set, in mirrored.
    const c = knotHandles(pts, false, [false, true, false], [null, null, null]);
    expect(r3(c.in[1]!)).toEqual([0, 0, 0]);
    expect(r3(c.out[1]!)).toEqual([0, 0, 0]);
    const s = knotHandles(pts, false, [false, false, false], [null, v(4, 1, 0), null]);
    expect(r3(s.out[1]!)).toEqual([4, 1, 0]);
    expect(r3(s.in[1]!)).toEqual([-4, -1, 0]);
    // Closed: the first point's neighbours are the last and the second.
    const sq = knotHandles([v(0, 0, 0), v(10, 0, 0), v(10, 0, 10), v(0, 0, 10)], true, [false, false, false, false], [null, null, null, null]);
    expect(r3(sq.out[0]!.clone().normalize())).toEqual(r3(v(10, 0, -10).normalize()));
  });

  it('samples: through every point; all corners the straight lines as before; a corner breaks the line there; closed with no point twice', () => {
    const pts = [v(0, 0, 0), v(10, 0, 0), v(20, 0, 10)];
    const straight = sampleSpline(pts, false, [true, true, true], [null, null, null]);
    expect(straight.pts.map(r3)).toEqual([[0, 0, 0], [10, 0, 0], [20, 0, 10]]);
    expect(straight.breaks).toEqual([true, true, true]);
    const smooth = sampleSpline(pts, false, [false, false, false], [null, null, null]);
    expect(smooth.pts.length).toBeGreaterThan(10);
    for (const p of pts) expect(smooth.pts.some((q) => q.distanceTo(p) < 1e-9)).toBe(true);
    // Each sample knows the run (point to point) it is on; a point starts its own.
    expect(smooth.seg[0]).toBe(0);
    expect(smooth.seg[smooth.pts.findIndex((q) => q.distanceTo(pts[1]!) < 1e-9)]).toBe(1);
    expect(smooth.breaks.filter(Boolean)).toHaveLength(0);
    // Off the straight line between the points (it curves), and smooth through the middle one.
    expect(smooth.pts.some((q) => q.x > 0 && q.x < 10 && Math.abs(q.z) > 0.05)).toBe(true);
    const at = smooth.pts.findIndex((q) => q.distanceTo(pts[1]!) < 1e-9);
    const before = pts[1]!.clone().sub(smooth.pts[at - 1]!).normalize(), after = smooth.pts[at + 1]!.clone().sub(pts[1]!).normalize();
    expect(before.dot(after)).toBeGreaterThan(0.99);
    const mixed = sampleSpline(pts, false, [false, true, false], [null, null, null]);
    expect(mixed.breaks[mixed.pts.findIndex((q) => q.distanceTo(pts[1]!) < 1e-9)]).toBe(true);
    const loop = sampleSpline([v(0, 0, 0), v(10, 0, 0), v(10, 0, 10), v(0, 0, 10)], true, [false, false, false, false], [null, null, null, null]);
    expect(loop.pts[loop.pts.length - 1]!.distanceTo(loop.pts[0]!)).toBeGreaterThan(1e-6);
    expect(loop.seg[loop.seg.length - 1]).toBe(3);                      // the last run: back to the first point
  });

  it('runs: an open line split at its corners; a closed one a loop with none, else from corner to corner round', () => {
    const line = { pts: [v(0, 0, 0), v(1, 0, 0), v(2, 0, 0), v(3, 0, 0)], breaks: [false, false, true, false], seg: [0, 1, 2, 3] };
    expect(splitRuns(line, false).map((run) => run.map((p) => p.x))).toEqual([[0, 1, 2], [2, 3]]);
    const loop = { ...line, breaks: [false, false, false, false] };
    expect(splitRuns(loop, true).map((run) => run.map((p) => p.x))).toEqual([[0, 1, 2, 3, 0]]);
    expect(splitRuns(line, true).map((run) => run.map((p) => p.x))).toEqual([[2, 3, 0, 1, 2]]);
  });

  it('fills a curve: on a straight line as before; around a bend, Stretch pieces meet end to end on the curve', () => {
    for (const fit of ['stretch', 'repeat', 'spaced'] as const) {
      const was = fillRun(v(0, 0, 0), v(25, 3, 0), 4, fit, false, 1.5, true);
      const now = fillCurve([v(0, 0, 0), v(25, 3, 0)], 4, fit, false, 1.5, true);
      expect(now.map((s) => [...r3(s.at), ...r3(s.dir), Math.round(s.stretch * 1000)])).toEqual(was.map((s) => [...r3(s.at), ...r3(s.dir), Math.round(s.stretch * 1000)]));
    }
    // A quarter turn, smooth: each piece's end where the next begins (the chord's ends on the curve).
    const curve = sampleSpline([v(0, 0, 0), v(20, 0, 0), v(20, 0, 20)], false, [false, false, false], [null, null, null]).pts;
    const s = fillCurve(curve, 3, 'stretch', false, 0, false);
    expect(s.length).toBeGreaterThan(5);
    const ends = s.map((x) => ({ a: x.at.clone().addScaledVector(x.dir, -x.stretch * 1.5), b: x.at.clone().addScaledVector(x.dir, x.stretch * 1.5) }));
    for (let i = 0; i + 1 < ends.length; i++) expect(ends[i]!.b.distanceTo(ends[i + 1]!.a)).toBeLessThan(1e-6);
    expect(ends[0]!.a.distanceTo(v(0, 0, 0))).toBeLessThan(1e-6);
    expect(ends[ends.length - 1]!.b.distanceTo(v(20, 0, 20))).toBeLessThan(1e-6);
    // The pieces turn with it: the first along +x, the last along +z.
    expect(s[0]!.dir.x).toBeGreaterThan(0.9);
    expect(s[s.length - 1]!.dir.z).toBeGreaterThan(0.9);
  });

  it('Count (2026-12-13: "we basically specify how many items we want"): that many, evened out along the whole path, across its runs; open, one on each end', () => {
    const v = (x: number, z: number): Vector3 => new Vector3(x, 0, z);
    // An open path of two runs (an L, 20 + 10): 4 pieces, 10 apart along it, the first and last on its ends.
    const open = countSlots([[v(0, 0), v(20, 0)], [v(20, 0), v(20, 10)]], 4, false, false);
    expect(open.map((s) => r3(s.at))).toEqual([[0, 0, 0], [10, 0, 0], [20, 0, 0], [20, 0, 10]]);
    expect(open.map((s) => s.stretch)).toEqual([1, 1, 1, 1]);
    expect(r3(open[3]!.dir)).toEqual([0, 0, 1]);                // along its own run
    // Closed (a 10 square as one loop): 4, none twice on the start.
    const loop = countSlots([[v(0, 0), v(10, 0), v(10, 10), v(0, 10), v(0, 0)]], 4, false, true);
    expect(loop.map((s) => r3(s.at))).toEqual([[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]]);
    // One: the middle of an open path. None or a bad count: nothing.
    expect(countSlots([[v(0, 0), v(30, 0)]], 1, false, false).map((s) => r3(s.at))).toEqual([[15, 0, 0]]);
    expect(countSlots([[v(0, 0), v(30, 0)]], 0, false, false)).toEqual([]);
  });

  it('trims a sampled line, its corners kept where they are', () => {
    const line = { pts: [v(0, 0, 0), v(10, 0, 0), v(10, 0, 10)], breaks: [false, true, false], seg: [0, 1, 1] };
    const t = trimLine(line, 2, 3)!;
    expect(t.pts.map(r3)).toEqual([[2, 0, 0], [10, 0, 0], [10, 0, 7]]);
    expect(t.breaks).toEqual([false, true, false]);
    expect(trimLine(line, 12, 8)).toBeNull();
  });
});
