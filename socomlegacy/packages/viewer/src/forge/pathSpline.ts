import { Vector3 } from 'three';
import type { PathFit, PathSlot } from './pathFill';

/**
 * The Path tool's spline (the Forge's owner (crispy, OT.R112), 2026-12-12: "make it a smooth spline instead of just
 * rigid lines. only do this for the path/spline tool. basially should be a spline editor"). A browser adaptation
 * (FG.R2): the game has no editor; what it lays are ordinary placements, rigid as every prop the game draws.
 *
 * The line runs through every point as cubic curves. A smooth point's two handles lie along the line from the point
 * before it to the point after, each a third of the way to its own neighbour (so a short side never overshoots); a
 * corner's are none (the line bends there); a handle set by hand is the point's out handle, its in handle mirrored.
 * The pieces stay rigid: each is a chord whose two ends lie on the curve (`fillCurve`).
 */

/** Samples on each curved run between two points: enough that a chord of them reads as the curve. */
export const PATH_CURVE_SAMPLES = 24;

/** A sampled line: its points, which of them are corners (the line splits there), and the run each is on. */
export interface PathLine {
  pts: Vector3[];
  /** A corner point: the pieces' runs split there (`splitRuns`). */
  breaks: boolean[];
  /** The run (from point i to point i + 1, the last back to the first where closed) each sample is on. */
  seg: number[];
}

/** Each point's two handles, as offsets from it: `in` toward the point before, `out` toward the next. */
export function knotHandles(points: readonly Vector3[], closed: boolean, corners: readonly boolean[], set: readonly (Vector3 | null)[]): { in: Vector3[]; out: Vector3[] } {
  const n = points.length;
  const wraps = closed && n > 2;
  const at = (i: number): Vector3 | null => (wraps ? points[((i % n) + n) % n]! : points[i] ?? null);
  const ins: Vector3[] = [], outs: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const p = points[i]!, prev = i > 0 || wraps ? at(i - 1) : null, next = i < n - 1 || wraps ? at(i + 1) : null;
    if (corners[i]) { ins.push(new Vector3()); outs.push(new Vector3()); continue; }
    const own = set[i];
    if (own) {
      ins.push(prev ? own.clone().negate() : new Vector3());
      outs.push(next ? own.clone() : new Vector3());
      continue;
    }
    const dir = (next ?? p).clone().sub(prev ?? p);
    if (dir.lengthSq() < 1e-18) { ins.push(new Vector3()); outs.push(new Vector3()); continue; }
    dir.normalize();
    ins.push(prev ? dir.clone().multiplyScalar(-p.distanceTo(prev) / 3) : new Vector3());
    outs.push(next ? dir.clone().multiplyScalar(next.distanceTo(p) / 3) : new Vector3());
  }
  return { in: ins, out: outs };
}

/** The cubic from `a` to `b`, its handles `c1` and `c2`, at `t`. */
function bezier(a: Vector3, c1: Vector3, c2: Vector3, b: Vector3, t: number): Vector3 {
  const u = 1 - t;
  return a.clone().multiplyScalar(u * u * u)
    .addScaledVector(c1, 3 * u * u * t)
    .addScaledVector(c2, 3 * u * t * t)
    .addScaledVector(b, t * t * t);
}

/**
 * The line through `points`, sampled: a run whose two handles are none is its straight line (its two points); a curved
 * one `PATH_CURVE_SAMPLES` samples. Every point is a sample; a closed line does not repeat its first at the end.
 */
export function sampleSpline(points: readonly Vector3[], closed: boolean, corners: readonly boolean[], set: readonly (Vector3 | null)[]): PathLine {
  const n = points.length;
  const line: PathLine = { pts: [], breaks: [], seg: [] };
  if (!n) return line;
  const h = knotHandles(points, closed, corners, set);
  const runs = closed && n > 2 ? n : n - 1;
  for (let i = 0; i < runs; i++) {
    const a = points[i]!, b = points[(i + 1) % n]!, j = (i + 1) % n;
    line.pts.push(a.clone());
    line.breaks.push(!!corners[i]);
    line.seg.push(i);
    const c1 = a.clone().add(h.out[i]!), c2 = b.clone().add(h.in[j]!);
    if (h.out[i]!.lengthSq() < 1e-18 && h.in[j]!.lengthSq() < 1e-18) continue;   // straight: its two points
    for (let s = 1; s < PATH_CURVE_SAMPLES; s++) {
      line.pts.push(bezier(a, c1, c2, b, s / PATH_CURVE_SAMPLES));
      line.breaks.push(false);
      line.seg.push(i);
    }
  }
  if (!(closed && n > 2)) {
    line.pts.push(points[n - 1]!.clone());
    line.breaks.push(!!corners[n - 1]);
    line.seg.push(Math.max(0, n - 2));
  }
  return line;
}

/**
 * The line's runs to fill (each a polyline): an open line split at its corners; a closed one with none a loop (its
 * first point again at its end), else from corner to corner round.
 */
export function splitRuns(line: PathLine, closed: boolean): Vector3[][] {
  const { pts, breaks } = line;
  if (pts.length < 2) return [];
  if (closed) {
    const first = breaks.indexOf(true);
    if (first < 0) return [[...pts, pts[0]!]];
    const round = [...pts.slice(first), ...pts.slice(0, first), pts[first]!];
    const flags = [...breaks.slice(first), ...breaks.slice(0, first), true];
    return cut(round, flags);
  }
  return cut(pts, breaks);
}

/**
 * The runs one after another as one polyline (each run's first point its last's): a Repeat fill's line (the Forge's
 * owner (crispy), 2026-12-16: "I set the spacing to 39, but it still places props where the spline points are ... it
 * should be even spaced"), its pieces Spacing apart along the whole path, round its corners, not started afresh at each.
 */
export function joinRuns(runs: readonly (readonly Vector3[])[]): Vector3[] {
  const out: Vector3[] = [];
  for (const r of runs) for (const p of r) if (!out.length || p.distanceTo(out[out.length - 1]!) > 1e-9) out.push(p);
  return out;
}

function cut(pts: readonly Vector3[], breaks: readonly boolean[]): Vector3[][] {
  const out: Vector3[][] = [];
  let run: Vector3[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    run.push(pts[i]!);
    if (breaks[i] && i < pts.length - 1) { out.push(run); run = [pts[i]!]; }
  }
  if (run.length >= 2) out.push(run);
  return out.filter((r) => r.some((p) => p.distanceTo(r[0]!) > 1e-9));
}

/** A polyline measured along (flat where `flat`): each point's distance from the first, and a point and direction at any. */
/** A line measured along: its length, the point and the direction `s` along it. */
type Measured = { total: number; at: (s: number) => Vector3; dirAt: (s: number) => Vector3 };
function measure(pts: readonly Vector3[], flat: boolean): Measured {
  const step = (a: Vector3, b: Vector3): number => (flat ? Math.hypot(b.x - a.x, b.z - a.z) : a.distanceTo(b));
  const sums = [0];
  for (let i = 1; i < pts.length; i++) sums.push(sums[i - 1]! + step(pts[i - 1]!, pts[i]!));
  const total = sums[sums.length - 1]!;
  const find = (s: number): number => {
    let i = 0;
    while (i < pts.length - 2 && sums[i + 1]! < s) i++;
    return i;
  };
  return {
    total,
    // Past either end (a piece overlapping its neighbour runs over the line's end): straight on, as its end run goes.
    at: (s) => {
      const i = find(s), len = sums[i + 1]! - sums[i]!;
      const f = len > 0 ? (s - sums[i]!) / len : 0;
      const lo = i === 0 ? -Infinity : 0, hi = i === pts.length - 2 ? Infinity : 1;
      return pts[i]!.clone().lerp(pts[i + 1]!, Math.min(hi, Math.max(lo, f)));
    },
    dirAt: (s) => {
      // The first run of any length from where `s` falls: a point's own direction.
      for (let i = find(s); i < pts.length - 1; i++) {
        const d = pts[i + 1]!.clone().sub(pts[i]!);
        if (flat) d.y = 0;
        if (d.lengthSq() > 1e-18) return d.normalize();
      }
      return new Vector3(1, 0, 0);
    },
  };
}

/**
 * The pieces of `length` laid along the polyline `pts` (a run of the sampled line), `spacing` apart, as `fillRun` lays
 * them on a straight one (it is this, on two points). Measured flat where they stand upright, along the slope where
 * they `tilt`. Each Stretch or Repeat piece is the chord between its two ends on the line -- its middle that chord's,
 * its direction along it, a Stretch piece's length its length -- so Stretch pieces meet end to end round a bend. A
 * Spaced piece stands on its place, along the line there.
 */
export function fillCurve(pts: readonly Vector3[], length: number, fit: PathFit, tilt: boolean, spacing = 0, end = false, vary?: SpacingDraw): PathSlot[] {
  if (pts.length < 2 || !(length > 0)) return [];
  const m = measure(pts, !tilt);
  const span = m.total;
  if (span < 1e-9) return [];
  // An overlap past a piece's own length would lay them on top of each other: a twentieth of one at least.
  const gap = Math.max(Number.isFinite(spacing) ? spacing : 0, -0.95 * length);
  const pitch = length + gap;
  const chord = (s0: number, s1: number, stretched: boolean): PathSlot => {
    const a = m.at(s0), b = m.at(s1);
    const d = b.clone().sub(a);
    if (!tilt) d.y = 0;
    const len = d.length();
    const dir = len > 1e-12 ? d.divideScalar(len) : m.dirAt((s0 + s1) / 2);
    return { at: a.add(b).multiplyScalar(0.5), dir, stretch: stretched ? len / length : 1 };
  };
  // Random spacing: each gap its own draw between Min and Max (`drawGap`); none, the fill below as it always was.
  if (vary && vary.spread > 0) return fillVaried(m, span, length, fit, spacing, end, vary, chord);
  if (fit === 'stretch') {
    const n = Math.max(1, Math.round(span / pitch));
    const step = span / n;
    const piece = Math.max(step - gap, 0.05 * step);
    return Array.from({ length: n }, (_, i) => chord((i + 0.5) * step - piece / 2, (i + 0.5) * step + piece / 2, true));
  }
  if (fit === 'repeat') {
    const n = Math.max(1, Math.floor((span + gap) / pitch + 1e-9));
    return Array.from({ length: n }, (_, i) => chord(i * pitch, i * pitch + length, false));
  }
  const n = Math.max(1, Math.round(span / pitch));
  const step = span / n;
  return Array.from({ length: end ? n + 1 : n }, (_, i) => ({ at: m.at(i * step), dir: m.dirAt(Math.min(i * step, span - 1e-9)), stretch: 1 }));
}

/**
 * Random spacing (the Forge's owner (crispy), 2026-12-16: "I don't want the spacing between items to be the same,
 * sometimes I want some random amount of spacing"; a browser adaptation, FG.R2: the game has no editor): each gap drawn
 * from `rng` (the path's seed, its own stream) up to `spread` past the Spacing, so a gap runs from Spacing (Min) to
 * Spacing + spread (Max).
 */
export interface SpacingDraw { spread: number; rng: () => number }

/** One gap: Spacing plus a draw of the spread, never an overlap past 95% of a piece (`fillCurve`'s floor). */
const drawGap = (spacing: number, length: number, vary: SpacingDraw): number =>
  Math.max((Number.isFinite(spacing) ? spacing : 0) + vary.spread * vary.rng(), -0.95 * length);

/**
 * `fillCurve` with each gap its own (`SpacingDraw`):
 * - Repeat: from the start, a piece then its own gap, as many as fit whole.
 * - Spaced: as many steps as the mean gap gives, each a piece and its own gap, all scaled so the first and last stand
 *   on the run's ends.
 * - Stretch: as many slots as the mean gap gives, each a piece and its own gap (half before, half after); the pieces one
 *   length, stretched so the slots fill the run.
 * With no spread each reduces to the even fill.
 */
function fillVaried(m: Measured, span: number, length: number, fit: PathFit, spacing: number, end: boolean, vary: SpacingDraw,
  chord: (s0: number, s1: number, stretched: boolean) => PathSlot): PathSlot[] {
  const mean = Math.max((Number.isFinite(spacing) ? spacing : 0) + vary.spread / 2, -0.95 * length);
  if (fit === 'repeat') {
    const out: PathSlot[] = [];
    for (let s = 0; out.length === 0 || s + length <= span + 1e-9 * (length + mean); s += length + drawGap(spacing, length, vary)) {
      out.push(chord(s, s + length, false));
    }
    return out;
  }
  const n = Math.max(1, Math.round(span / (length + mean)));
  const gaps = Array.from({ length: n }, () => drawGap(spacing, length, vary));
  if (fit === 'stretch') {
    const total = gaps.reduce((t, g) => t + g, 0);
    const piece = Math.max((span - total) / n, (0.05 * span) / n);
    const widths = gaps.map((g) => Math.max(piece + g, 1e-9));
    const k = span / widths.reduce((t, w) => t + w, 0);
    let s = 0;
    return widths.map((w) => {
      const mid = s + (w * k) / 2;
      s += w * k;
      return chord(mid - piece / 2, mid + piece / 2, true);
    });
  }
  const steps = gaps.map((g) => length + g);
  const k = span / steps.reduce((t, w) => t + w, 0);
  const places = [0];
  for (const w of steps) places.push(places[places.length - 1]! + w * k);
  if (!end) places.pop();
  return places.map((at) => ({ at: m.at(Math.min(at, span)), dir: m.dirAt(Math.min(at, span - 1e-9)), stretch: 1 }));
}

/**
 * A Count fit's pieces (2026-12-13: "a "count" fit mode, we basically specify how many items we want"): `count` of
 * them at their own length, evened out along the whole path -- its `runs` one after another, measured as `fillCurve`
 * measures (flat unless they `tilt`) -- each along its run where it stands. Open: the first on its start, the last on
 * its end (one alone in its middle); closed: none twice where it began.
 */
export function countSlots(runs: readonly (readonly Vector3[])[], count: number, tilt: boolean, closed: boolean,
  vary?: SpacingDraw & { length: number; spacing: number }): PathSlot[] {
  const n = Number.isInteger(count) && count > 0 ? count : 0;
  const ms = runs.filter((r) => r.length >= 2).map((r) => measure(r, !tilt)).filter((m) => m.total > 1e-9);
  const total = ms.reduce((t, m) => t + m.total, 0);
  if (!n || !ms.length) return [];
  // Random spacing (`SpacingDraw`): each step a piece and its own gap, all scaled to the path's length -- the same ends,
  // the steps between uneven.
  const steps = n > 1 && vary && vary.spread > 0 && vary.length > 0
    ? Array.from({ length: closed ? n : n - 1 }, () => vary.length + drawGap(vary.spacing, vary.length, vary)) : null;
  const sum = steps?.reduce((t, w) => t + w, 0) ?? 0;
  const places = steps ? steps.slice(0, n - 1).reduce((at, w) => { at.push(at[at.length - 1]! + (w * total) / sum); return at; }, [0])
    : closed ? Array.from({ length: n }, (_, i) => (i * total) / n)
    : n === 1 ? [total / 2] : Array.from({ length: n }, (_, i) => (i * total) / (n - 1));
  return places.map((s) => {
    let k = 0;
    while (k < ms.length - 1 && s > ms[k]!.total + 1e-9) { s -= ms[k]!.total; k++; }
    const m = ms[k]!, at = Math.min(Math.max(s, 0), m.total);
    return { at: m.at(at), dir: m.dirAt(Math.min(at, m.total - 1e-9)), stretch: 1 };
  });
}

/**
 * A sampled line without its first `start` and last `end` (an open path's trim), measured along it; its corners kept
 * where they are, the new ends none. Null where nothing is left.
 */
export function trimLine(line: PathLine, start: number, end: number): PathLine | null {
  const { pts } = line;
  if (pts.length < 2) return null;
  const sums = [0];
  for (let i = 1; i < pts.length; i++) sums.push(sums[i - 1]! + pts[i]!.distanceTo(pts[i - 1]!));
  const total = sums[sums.length - 1]!;
  const from = Math.max(0, start), to = total - Math.max(0, end);
  if (to - from <= 1e-9) return null;
  // The run `d` along falls in, and the point there.
  const at = (d: number): { i: number; p: Vector3 } => {
    let i = 0;
    while (i < pts.length - 2 && sums[i + 1]! < d) i++;
    const len = sums[i + 1]! - sums[i]!;
    return { i, p: pts[i]!.clone().lerp(pts[i + 1]!, len > 0 ? Math.min(1, Math.max(0, (d - sums[i]!) / len)) : 0) };
  };
  const a = at(from), b = at(to);
  const out: PathLine = { pts: [a.p], breaks: [false], seg: [line.seg[a.i] ?? 0] };
  const push = (p: Vector3, brk: boolean, seg: number): void => {
    const last = out.pts[out.pts.length - 1]!;
    if (p.distanceTo(last) <= 1e-9) { if (brk) out.breaks[out.breaks.length - 1] = true; return; }
    out.pts.push(p);
    out.breaks.push(brk);
    out.seg.push(seg);
  };
  for (let i = a.i + 1; i <= b.i; i++) push(pts[i]!.clone(), line.breaks[i]!, line.seg[i] ?? 0);
  push(b.p, false, line.seg[b.i] ?? 0);
  // The new ends are no corners (a corner trimmed to exactly would split nothing).
  out.breaks[0] = false;
  out.breaks[out.breaks.length - 1] = false;
  return out.pts.length >= 2 ? out : null;
}
