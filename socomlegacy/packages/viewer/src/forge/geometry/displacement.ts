import {
  add, addCorner, addFace, addVert, cornerAttrs, cross, dot, edgeKey, faceNormal, facePoints, lerp, normalize, scale, sub, vertPos, type Displacement, type EditMesh, type Face, type Vec3,
} from './editMesh';
import { brushNoise, rampPoint, terraceHeight } from './brushShapes';
import { falloffWeight, type BrushFalloff } from './falloff';

/**
 * Displacements (a browser adaptation, after Source's: the Forge's owner (crispy, OT.R112), 2026-11-14, "apply textures to faces, displacement";
 * 2026-12-05, "we can have multi levels as we are only doing this in the editor, once we bake the map, it will be
 * converted to final triangle output"). The game has no editor and no displacement: a displaced face is drawn, saved
 * and baked as the plain triangles of its grid (`./worldMesh`), each grid point a vertex as the disc's own are.
 *
 * - **The grid.** A four-cornered face becomes `2^power + 1` points a side. Corner 0 is the grid's (0, 0), corner 1 its
 *   (n, 0), corner 2 (n, n), corner 3 (0, n), so the grid keeps the face's winding. Each point stands on the face's
 *   bilinear base point, lifted by its own height along the displaced surface's normal there. Corner attributes (uv,
 *   colour, centroid) are spread over it bilinearly, as the base face's own, unless vertex paint gave the grid colours of
 *   its own (`Displacement.colors`); the normals are the grid surface's.
 * - **The levels.** `power` (1..`DISPLACEMENT_POWER_MAX`) is the finest level, the one drawn and baked; it can be raised or
 *   lowered at any time (`setDisplacementPower`, the heights resampled). A sculpt works at any level up to it
 *   (`SculptBrush.level`): it moves that level's points and carries the change to the finer ones between them, so a coarse
 *   stroke reshapes the broad form and keeps the finer detail riding on it.
 * - **The seams.** A point is lifted along the bilinear spread of its corners' normals, each corner's the mean of the
 *   displaced faces round its point (`displacementContext`), so two displaced faces sharing an edge lift its points the same
 *   way; `sewDisplacements` makes their heights the same along it (the coarser face's level where the two differ), and
 *   holds at zero an edge or corner a plain face shares, so a displacement never opens a crack.
 */

/** The subdivision levels a displacement takes (`2^power` cells a side): an editor's range (a browser adaptation). */
export const DISPLACEMENT_POWER_MIN = 1;
export const DISPLACEMENT_POWER_MAX = 5;
export const DISPLACEMENT_POWER_DEFAULT = 3;
export const DISPLACEMENT_POWERS = [1, 2, 3, 4, 5] as const;

export const gridSide = (power: number): number => (1 << power) + 1;
/** A level kept in the range. */
export const clampPower = (p: number): number => Math.max(DISPLACEMENT_POWER_MIN, Math.min(DISPLACEMENT_POWER_MAX, Math.round(p)));

/** Whether `face` is drawn as a displacement grid: it carries one, on four corners. */
export function isDisplaced(face: Face | null | undefined): face is Face & { disp: Displacement } {
  return !!face && !!face.disp && face.corners.length === 4;
}

/**
 * The directions a mesh's displaced faces lift along, read once for many grids: per point of a displaced face, the mean
 * normal of the displaced faces round it. Made again after the shape or the displaced faces change.
 */
export interface DisplacementContext { readonly normals: ReadonlyMap<number, Vec3> }

export function displacementContext(m: EditMesh): DisplacementContext {
  const acc = new Map<number, Vec3>();
  for (let f = 0; f < m.faces.length; f++) {
    const face = m.faces[f];
    if (!isDisplaced(face)) continue;
    const n = faceNormal(m, f);
    for (const c of face.corners) {
      const v = m.cVert[c]!;
      const had = acc.get(v);
      acc.set(v, had ? add(had, n) : [...n] as Vec3);
    }
  }
  for (const [v, n] of acc) acc.set(v, normalize(n));
  return { normals: acc };
}

/** Makes face `f` a flat displacement of `power`, or re-levels one it already is (its shape kept); false when it is not four-cornered. */
export function makeDisplacement(m: EditMesh, f: number, power: number = DISPLACEMENT_POWER_DEFAULT): boolean {
  const face = m.faces[f];
  if (!face || face.corners.length !== 4) return false;
  const p = clampPower(power);
  if (face.disp) { setDisplacementPower(m, f, p); return true; }
  const side = gridSide(p);
  face.disp = { power: p, heights: new Array(side * side).fill(0) };
  face.normal = null;
  return true;
}

/** The displacement taken off face `f` (the plain face drawn again); whether it had one. */
export function removeDisplacement(m: EditMesh, f: number): boolean {
  const face = m.faces[f];
  if (!face?.disp) return false;
  delete face.disp;
  return true;
}

/**
 * A grid's values (`lanes` a point) at another level: finer, each new point the bilinear spread of the ones round it;
 * coarser, the points the coarser level keeps (every other one, and so on), the detail between them let go.
 */
export function resampleGrid(values: readonly number[], from: number, to: number, lanes = 1): number[] {
  const fs = gridSide(from), ts = gridSide(to), fn = fs - 1, tn = ts - 1;
  const out = new Array<number>(ts * ts * lanes);
  for (let j = 0; j < ts; j++) for (let i = 0; i < ts; i++) {
    const x = (i / tn) * fn, y = (j / tn) * fn;
    const i0 = Math.min(Math.floor(x), fn - 1), j0 = Math.min(Math.floor(y), fn - 1);
    const fx = x - i0, fy = y - j0;
    for (let l = 0; l < lanes; l++) {
      const at = (a: number, b: number): number => values[(b * fs + a) * lanes + l]!;
      const top = at(i0, j0) * (1 - fx) + at(i0 + 1, j0) * fx;
      const bottom = at(i0, j0 + 1) * (1 - fx) + at(i0 + 1, j0 + 1) * fx;
      out[(j * ts + i) * lanes + l] = top * (1 - fy) + bottom * fy;
    }
  }
  return out;
}

/** Face `f`'s displacement at level `power`, its heights (and colours) resampled; whether it changed. */
export function setDisplacementPower(m: EditMesh, f: number, power: number): boolean {
  const face = m.faces[f];
  if (!isDisplaced(face)) return false;
  const p = clampPower(power), d = face.disp;
  if (p === d.power) return false;
  d.heights = resampleGrid(d.heights, d.power, p);
  if (d.colors) d.colors = resampleGrid(d.colors, d.power, p, 4);
  if (d.offsets) d.offsets = resampleGrid(d.offsets, d.power, p, 3);
  d.power = p;
  return true;
}

/** Bilinear over a face's four corner values: corner 0 at (0, 0), 1 at (1, 0), 2 at (1, 1), 3 at (0, 1). */
function bilinear(v: readonly (readonly number[])[], s: number, t: number): number[] {
  return lerp(lerp(v[0]!, v[1]!, s), lerp(v[3]!, v[2]!, s), t);
}

/** Each corner's lift direction: its point's in the context, else the face's own normal. */
function cornerDirections(m: EditMesh, f: number, ctx: DisplacementContext): Vec3[] {
  const own = faceNormal(m, f);
  return m.faces[f]!.corners.map((c) => {
    const n = ctx.normals.get(m.cVert[c]!);
    return n && (n[0] || n[1] || n[2]) ? n : own;
  });
}

/**
 * Where each grid point of face `f` stands with no height (its base) and the way it lifts, row-major, three numbers a
 * point: what the grid, the sculpt brush and the hover read.
 */
export interface GridFrame { side: number; base: Float64Array; dir: Float64Array }

export function gridFrame(m: EditMesh, f: number, ctx: DisplacementContext = displacementContext(m)): GridFrame {
  const disp = m.faces[f]!.disp!;
  const side = gridSide(disp.power), n = side - 1;
  const ps = facePoints(m, f);
  const dirs = cornerDirections(m, f, ctx);
  const own = faceNormal(m, f);
  const base = new Float64Array(side * side * 3), dir = new Float64Array(side * side * 3);
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    const s = i / n, t = j / n, k = (j * side + i) * 3;
    const b = bilinear(ps, s, t);
    let d = normalize(bilinear(dirs, s, t));
    if (!(d[0] || d[1] || d[2])) d = own;
    base[k] = b[0]!; base[k + 1] = b[1]!; base[k + 2] = b[2]!;
    dir[k] = d[0]; dir[k + 1] = d[1]; dir[k + 2] = d[2];
  }
  return { side, base, dir };
}

/**
 * Face `f`'s own frame, unit and square to one another: along corner 0 to corner 1, across the face, and its normal. A
 * displacement's offsets are held in it (`Displacement.offsets`), so they turn and move with the face.
 */
export type FaceAxes = readonly [Vec3, Vec3, Vec3];
export function faceAxes(m: EditMesh, f: number): FaceAxes {
  const ps = facePoints(m, f);
  const n = normalize(faceNormal(m, f));
  const e = sub(ps[1]!, ps[0]!);
  const e1 = normalize(sub(e, scale(n, dot(e, n))));
  return [e1, cross(n, e1), n];
}
/** Point `k`'s offset (`o`, three lanes a point, in the face's frame `ax`) in the mesh's own space. */
function offsetAt(ax: FaceAxes, o: readonly number[], k: number): Vec3 {
  const x = o[k * 3]!, y = o[k * 3 + 1]!, z = o[k * 3 + 2]!;
  return [ax[0][0] * x + ax[1][0] * y + ax[2][0] * z, ax[0][1] * x + ax[1][1] * y + ax[2][1] * z, ax[0][2] * x + ax[1][2] * y + ax[2][2] * z];
}
/** A vector in the mesh's own space as the face's frame holds it. */
const toFace = (ax: FaceAxes, v: readonly number[]): Vec3 => [dot(v, ax[0]), dot(v, ax[1]), dot(v, ax[2])];

/** Grid point `k` where it stands: its base, lifted by its height, pushed by its offset. */
function pointAt(frame: GridFrame, disp: Displacement, ax: FaceAxes | null, k: number): Vec3 {
  const h = disp.heights[k]!;
  const p: Vec3 = [frame.base[k * 3]! + frame.dir[k * 3]! * h, frame.base[k * 3 + 1]! + frame.dir[k * 3 + 1]! * h, frame.base[k * 3 + 2]! + frame.dir[k * 3 + 2]! * h];
  return disp.offsets && ax ? add(p, offsetAt(ax, disp.offsets, k)) : p;
}

/** Face `f`'s grid points where they stand now, three numbers a point. */
export function gridPositions(m: EditMesh, f: number, ctx: DisplacementContext = displacementContext(m), frame = gridFrame(m, f, ctx)): Float64Array {
  const disp = m.faces[f]!.disp!;
  const ax = disp.offsets ? faceAxes(m, f) : null;
  const out = new Float64Array(frame.base.length);
  for (let k = 0; k < disp.heights.length; k++) { const p = pointAt(frame, disp, ax, k); out[k * 3] = p[0]; out[k * 3 + 1] = p[1]; out[k * 3 + 2] = p[2]; }
  return out;
}

/** Grid point `k`'s colour on face `f`: its own where the grid was painted, else the corners' spread over it. */
export function gridColor(m: EditMesh, f: number, k: number): number[] {
  const face = m.faces[f]!, disp = face.disp!;
  if (disp.colors) return disp.colors.slice(k * 4, k * 4 + 4);
  const side = gridSide(disp.power), n = side - 1;
  const cols = face.corners.map((c) => [m.cColor[c * 4]!, m.cColor[c * 4 + 1]!, m.cColor[c * 4 + 2]!, m.cColor[c * 4 + 3]!]);
  return bilinear(cols, (k % side) / n, Math.floor(k / side) / n);
}

/** Face `f`'s grid colours as its own (spread from its corners the first time), to paint. */
export function ownGridColors(m: EditMesh, f: number): number[] {
  const disp = m.faces[f]!.disp!;
  if (!disp.colors) {
    const side = gridSide(disp.power);
    const out: number[] = [];
    for (let k = 0; k < side * side; k++) out.push(...gridColor(m, f, k));
    disp.colors = out;
  }
  return disp.colors;
}

export interface DisplacementGrid {
  points: Vec3[];
  uvs: number[][];
  colors: number[][];
  normals: Vec3[];
  centroid: readonly number[];
  triangles: [number, number, number][];
  triangleNormals: Vec3[];
}

/** The triangles of a grid `side` points a side: Source's alternating diagonal, so a slope reads the same either way across it. */
export function gridTriangles(side: number): [number, number, number][] {
  const n = side - 1, at = (i: number, j: number): number => j * side + i;
  const out: [number, number, number][] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
    if ((i + j) % 2 === 0) out.push([a, b, c], [a, c, d]);
    else out.push([a, b, d], [b, c, d]);
  }
  return out;
}

/** A displaced face's drawn grid (`ctx`: the mesh's directions, read once for many faces). */
export function displacementGrid(m: EditMesh, f: number, ctx: DisplacementContext = displacementContext(m)): DisplacementGrid {
  const face = m.faces[f]!;
  const disp = face.disp!;
  const frame = gridFrame(m, f, ctx);
  const side = frame.side, n = side - 1;
  const pos = gridPositions(m, f, ctx, frame);
  const attrs = face.corners.map((c) => cornerAttrs(m, c));
  const uvCorners = attrs.map((a) => a.uv);
  const colCorners = attrs.map((a) => a.color);
  const points: Vec3[] = [], uvs: number[][] = [], colors: number[][] = [];
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    const k = j * side + i, s = i / n, t = j / n;
    points.push([pos[k * 3]!, pos[k * 3 + 1]!, pos[k * 3 + 2]!]);
    uvs.push(bilinear(uvCorners, s, t));
    colors.push(disp.colors ? disp.colors.slice(k * 4, k * 4 + 4) : bilinear(colCorners, s, t));
  }
  const triangles = gridTriangles(side);
  const triangleNormals = triangles.map(([a, b, c]) => normalize(cross(sub(points[b]!, points[a]!), sub(points[c]!, points[a]!))));
  const normals: Vec3[] = points.map(() => [0, 0, 0]);
  triangles.forEach((t, k) => { for (const v of t) normals[v] = add(normals[v]!, triangleNormals[k]!); });
  return { points, uvs, colors, normals: normals.map(normalize), centroid: attrs[0]!.centroid, triangles, triangleNormals };
}

/** A displacement's grid point (i, j) where it stands now. */
export function displacementPoint(m: EditMesh, f: number, i: number, j: number, ctx: DisplacementContext = displacementContext(m)): Vec3 {
  const frame = gridFrame(m, f, ctx), disp = m.faces[f]!.disp!;
  return pointAt(frame, disp, disp.offsets ? faceAxes(m, f) : null, j * frame.side + i);
}

/** The grid point of face `f` nearest `at` and its height: what the sculpt brush samples. */
export function nearestGridHeight(m: EditMesh, f: number, at: readonly number[], ctx: DisplacementContext = displacementContext(m)): { point: number; height: number } | null {
  const face = m.faces[f];
  if (!isDisplaced(face)) return null;
  const pos = gridPositions(m, f, ctx);
  let best = -1, bestD = Infinity;
  for (let k = 0; k * 3 < pos.length; k++) {
    const d = Math.hypot(pos[k * 3]! - at[0]!, pos[k * 3 + 1]! - at[1]!, pos[k * 3 + 2]! - at[2]!);
    if (d < bestD) { bestD = d; best = k; }
  }
  return best < 0 ? null : { point: best, height: face.disp.heights[best]! };
}

/* ---------- the sculpt brush ---------- */

/**
 * What a dab does: Raise or Lower by the brush's amount; Smooth toward its neighbours; Flatten toward the height the
 * stroke started on; Set toward the brush's height; Erase toward the base (height 0). Move is no dab's: the points under
 * the brush where the stroke starts are taken (`grabDisplacements`) and carried with the drag (`moveGrab`).
 */
export type SculptMode = 'raise' | 'lower' | 'move' | 'smooth' | 'flatten' | 'ramp' | 'terrace' | 'noise' | 'set' | 'erase';
export const SCULPT_MODES: readonly SculptMode[] = ['raise', 'lower', 'move', 'smooth', 'flatten', 'ramp', 'terrace', 'noise', 'set', 'erase'];

export interface SculptBrush {
  centre: readonly number[];
  /** The brush's axis: a point's distance from the centre measured across it, as a cylinder's; absent, straight (a sphere). */
  axis?: readonly number[];
  radius: number;
  falloff: BrushFalloff;
  mode: SculptMode;
  /** Raise and Lower: how far one dab moves a point at the brush's centre, in map units. */
  amount: number;
  /** Smooth, Flatten, Set and Erase: how much of the way one dab moves a point at the centre, 0..1. */
  rate: number;
  /** The level worked at (0 = the corners alone); absent or past a face's own, its finest. */
  level?: number;
  /** Flatten and Set: the height moved toward. */
  target?: number;
  /**
   * Raise, Lower and Move: the way the brush pushes (unit), every point the same way -- sideways too, the points moved
   * off their own line into their offsets (`Displacement.offsets`; the Forge's owner (crispy, OT.R112), 2026-12-06: "it does not seem to perform
   * the brush in that direction"). Absent: each point lifted along its own direction (its height).
   */
  direction?: readonly number[];
  /** Noise: the bumps' size across (map units) and the pattern's seed (`./brushShapes` `brushNoise`). */
  noiseSize?: number;
  seed?: number;
  /** Terrace: the steps' height (map units), counted along `up` from the map's origin. */
  step?: number;
  /** Ramp: the line the surface is laid along, its start to its end; the brush's radius its half width. */
  ramp?: { from: readonly number[]; to: readonly number[] };
  /** Terrace and Ramp: the way heights are measured (unit); absent, each point's own direction. */
  up?: readonly number[];
}

/**
 * A dab over displaced faces: each point of the brush's level within its radius moved by the mode, times the falloff;
 * the change carried to the finer points between them (bilinear), so their own detail rides on it. Returns the faces
 * changed. Sew them after (`sewDisplacements`).
 */
export function sculpt(m: EditMesh, faces: Iterable<number>, brush: SculptBrush, ctx: DisplacementContext = displacementContext(m)): number[] {
  const changed: number[] = [];
  if (brush.mode === 'move') return changed;                     // Move's: `grabDisplacements` / `moveGrab`
  const ax = brush.axis ? normalize(brush.axis) : null;
  const pushing = !!brush.direction && (brush.mode === 'raise' || brush.mode === 'lower');
  for (const f of faces) {
    const face = m.faces[f];
    if (!isDisplaced(face)) continue;
    const disp = face.disp, P = disp.power;
    const L = Math.max(0, Math.min(P, Math.round(brush.level ?? P)));
    const s = 1 << (P - L), cn = 1 << L, cs = cn + 1;
    const frame = gridFrame(m, f, ctx), side = frame.side;
    const h = disp.heights;
    const fa = disp.offsets || pushing ? faceAxes(m, f) : null;
    // A set way's push, in the face's frame: the offsets', every point the same way.
    const push = pushing && fa ? scale(toFace(fa, brush.direction!), brush.mode === 'lower' ? -brush.amount : brush.amount) : null;
    const o = disp.offsets;
    const delta = new Float64Array(cs * cs);
    const deltaO = push || o ? new Float64Array(cs * cs * 3) : null;
    let any = false, anyO = false;
    for (let J = 0; J < cs; J++) for (let I = 0; I < cs; I++) {
      const k = J * s * side + I * s;
      const hk = h[k]!;
      const at = pointAt(frame, disp, fa, k);
      const off = [0, 1, 2].map((a) => at[a]! - brush.centre[a]!);
      const along = ax ? off[0]! * ax[0] + off[1]! * ax[1] + off[2]! * ax[2] : 0;
      // Ramp's reach is across its line, as wide as the brush; every other's round the brush's centre.
      const rampAt = brush.mode === 'ramp' && brush.ramp ? rampPoint(at, brush.ramp.from, brush.ramp.to, brush.up ?? dirAt(frame, k)) : null;
      const d = rampAt ? rampAt.across : ax ? Math.hypot(off[0]! - ax[0] * along, off[1]! - ax[1] * along, off[2]! - ax[2] * along) : Math.hypot(off[0]!, off[1]!, off[2]!);
      const w = falloffWeight(d, brush.radius, brush.falloff);
      if (!(w > 0)) continue;
      const pull = Math.min(1, brush.rate * w);
      let dl = 0;
      const putO = (v: readonly number[]): void => { for (let a = 0; a < 3; a++) if (v[a]) { deltaO![(J * cs + I) * 3 + a] = v[a]!; anyO = true; } };
      if (push) putO(scale(push, w));
      else if (brush.mode === 'raise') dl = brush.amount * w;
      else if (brush.mode === 'lower') dl = -brush.amount * w;
      else if (brush.mode === 'noise') {
        // Bumps of the pattern where the point stands on its face (its base: the same place dab after dab).
        dl = brush.amount * w * brushNoise([frame.base[k * 3]!, frame.base[k * 3 + 1]!, frame.base[k * 3 + 2]!], brush.noiseSize ?? brush.radius, brush.seed);
      } else if (brush.mode === 'terrace' || brush.mode === 'ramp') {
        // The point lifted along its own direction until its height up is the step's (Terrace) or the line's (Ramp).
        const dir = dirAt(frame, k), up = brush.up ?? dir;
        const du = dot(dir, up);
        if (Math.abs(du) > LIFT_UP_LEAST) {
          const h = dot(at, up);
          const want = rampAt ? dot(rampAt.q, up) : terraceHeight(h, brush.step ?? 0);
          dl = ((want - h) / du) * pull;
        }
      } else if (brush.mode === 'smooth') {
        let sum = 0, count = 0;
        for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const a = I + di, b = J + dj;
          if (a < 0 || b < 0 || a >= cs || b >= cs) continue;
          sum += h[b * s * side + a * s]!;
          count++;
        }
        if (count) dl = (sum / count - hk) * pull;
        // The offsets smoothed alike, toward their neighbours'.
        if (o) {
          const avg = [0, 0, 0];
          let n2 = 0;
          for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
            const a = I + di, b = J + dj;
            if (a < 0 || b < 0 || a >= cs || b >= cs) continue;
            const q = b * s * side + a * s;
            for (let l = 0; l < 3; l++) avg[l] = avg[l]! + o[q * 3 + l]!;
            n2++;
          }
          if (n2) putO([0, 1, 2].map((l) => (avg[l]! / n2 - o[k * 3 + l]!) * pull));
        }
      } else {
        dl = brush.mode === 'erase' ? -hk * pull : ((brush.target ?? 0) - hk) * pull;
        // Erase, Flatten and Set: the sideways pushes eased out as well, toward the line the height lifts along.
        if (o) putO([0, 1, 2].map((l) => -o[k * 3 + l]! * pull));
      }
      if (dl !== 0) { delta[J * cs + I] = dl; any = true; }
    }
    if (!any && !anyO) continue;
    if (any) spreadDelta(h, h, delta, P, L);
    if (anyO) { const out = disp.offsets ??= new Array<number>(side * side * 3).fill(0); spreadDelta(out, out, deltaO!, P, L, 3); }
    changed.push(f);
  }
  return changed;
}

/** Grid point `k`'s lift direction. */
const dirAt = (frame: GridFrame, k: number): Vec3 => [frame.dir[k * 3]!, frame.dir[k * 3 + 1]!, frame.dir[k * 3 + 2]!];
/**
 * Terrace and Ramp: a point whose lift leans further than this off the way up (its cosine) is left -- lifting it would
 * barely change its height (a Forge choice).
 */
const LIFT_UP_LEAST = 0.25;

/**
 * `out` = `from` plus a change made at level `L`'s points (`delta`, (2^L+1)^2 of them) of a level-`P` grid: at their own
 * points as given, between them bilinear (so the finer detail rides on it).
 */
function spreadDelta(out: number[], from: readonly number[], delta: Float64Array, P: number, L: number, lanes = 1): void {
  const side = gridSide(P), s = 1 << (P - L), cn = 1 << L, cs = cn + 1;
  if (s === 1) { for (let k = 0; k < delta.length; k++) out[k] = from[k]! + delta[k]!; return; }
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    const X = i / s, Y = j / s;
    const I0 = Math.min(Math.floor(X), cn - 1), J0 = Math.min(Math.floor(Y), cn - 1);
    const fx = X - I0, fy = Y - J0;
    for (let l = 0; l < lanes; l++) {
      const at = (a: number, b: number): number => delta[(b * cs + a) * lanes + l]!;
      const v = (at(I0, J0) * (1 - fx) + at(I0 + 1, J0) * fx) * (1 - fy) + (at(I0, J0 + 1) * (1 - fx) + at(I0 + 1, J0 + 1) * fx) * fy;
      out[(j * side + i) * lanes + l] = from[(j * side + i) * lanes + l]! + v;
    }
  }
}

/**
 * A Move stroke's hold on one displaced face: its heights where the stroke started, and each of its level's points' share
 * of the move; with a set way (`push`, the face's frame), its offsets where the stroke started (`baseOffsets`) moved instead.
 */
export interface DisplacementGrab { face: number; power: number; level: number; base: readonly number[]; weights: Float64Array; push?: Vec3; baseOffsets?: readonly number[] }

/**
 * Move's start: the points of the brush's level within its radius (as `sculpt` measures, falloff and all) on `faces`,
 * held with the heights they stand at now. Faces the brush does not reach are left out.
 */
export function grabDisplacements(m: EditMesh, faces: Iterable<number>, brush: Omit<SculptBrush, 'mode' | 'amount' | 'rate' | 'target'>,
  ctx: DisplacementContext = displacementContext(m)): DisplacementGrab[] {
  const out: DisplacementGrab[] = [];
  const ax = brush.axis ? normalize(brush.axis) : null;
  for (const f of faces) {
    const face = m.faces[f];
    if (!isDisplaced(face)) continue;
    const disp = face.disp, P = disp.power;
    const L = Math.max(0, Math.min(P, Math.round(brush.level ?? P)));
    const s = 1 << (P - L), cs = (1 << L) + 1;
    const frame = gridFrame(m, f, ctx), side = frame.side;
    const fa = disp.offsets || brush.direction ? faceAxes(m, f) : null;
    const weights = new Float64Array(cs * cs);
    let any = false;
    for (let J = 0; J < cs; J++) for (let I = 0; I < cs; I++) {
      const k = J * s * side + I * s;
      const at = pointAt(frame, disp, fa, k);
      const off = [0, 1, 2].map((a) => at[a]! - brush.centre[a]!);
      const along = ax ? off[0]! * ax[0] + off[1]! * ax[1] + off[2]! * ax[2] : 0;
      const d = ax ? Math.hypot(off[0]! - ax[0] * along, off[1]! - ax[1] * along, off[2]! - ax[2] * along) : Math.hypot(off[0]!, off[1]!, off[2]!);
      const w = falloffWeight(d, brush.radius, brush.falloff);
      if (w > 0) { weights[J * cs + I] = w; any = true; }
    }
    if (!any) continue;
    const held: DisplacementGrab = { face: f, power: P, level: L, base: [...disp.heights], weights };
    if (brush.direction && fa) { held.push = toFace(fa, brush.direction); held.baseOffsets = disp.offsets ? [...disp.offsets] : new Array<number>(side * side * 3).fill(0); }
    out.push(held);
  }
  return out;
}

/**
 * Move's drag: each held face's heights its start's plus `lift` (map units, along each point's direction) times each
 * point's share -- set from the start, not added dab on dab, so dragging back puts the surface back. Returns the faces
 * changed (a face re-levelled since its grab is left alone). Sew them after (`sewDisplacements`).
 */
export function moveGrab(m: EditMesh, grabs: readonly DisplacementGrab[], lift: number): number[] {
  const changed: number[] = [];
  for (const g of grabs) {
    const face = m.faces[g.face];
    if (!isDisplaced(face) || face.disp.power !== g.power) continue;
    if (g.push && g.baseOffsets) {
      // A set way: the held points carried that way, off their own lines (their offsets), from where they were taken.
      const delta = new Float64Array(g.weights.length * 3);
      for (let k = 0; k < g.weights.length; k++) for (let a = 0; a < 3; a++) delta[k * 3 + a] = g.weights[k]! * lift * g.push[a]!;
      const out = face.disp.offsets ??= [...g.baseOffsets];
      spreadDelta(out, g.baseOffsets, delta, g.power, g.level, 3);
    } else {
      const delta = new Float64Array(g.weights.length);
      for (let k = 0; k < delta.length; k++) delta[k] = g.weights[k]! * lift;
      spreadDelta(face.disp.heights, g.base, delta, g.power, g.level);
    }
    changed.push(g.face);
  }
  return changed;
}

/* ---------- the seams ---------- */

/** A displaced face's side `k` (corner k to corner k+1) as seen along an edge, from its lower point to its higher. */
interface SideEntry { face: number; side: number; forward: boolean }

/**
 * Who shares what among a mesh's displaced faces, read once (a stroke's, an edit's): each point's grid corners, each
 * edge's grid sides, and the points and edges a plain face shares (held at height 0).
 */
export interface SewPlan {
  faces: ReadonlyMap<number, readonly number[]>;
  corners: ReadonlyMap<number, readonly { face: number; corner: number }[]>;
  edges: ReadonlyMap<string, readonly SideEntry[]>;
  pinnedVerts: ReadonlySet<number>;
  pinnedEdges: ReadonlySet<string>;
}

export function sewPlan(m: EditMesh): SewPlan {
  const faces = new Map<number, number[]>();
  const corners = new Map<number, { face: number; corner: number }[]>();
  const edges = new Map<string, SideEntry[]>();
  const plainVerts = new Set<number>(), plainEdges = new Set<string>();
  const shared = new Set<number>();
  // The displaced faces first; then only a plain face touching one of their points is read for its edges.
  m.faces.forEach((face, f) => {
    if (!isDisplaced(face)) return;
    const vs = face.corners.map((c) => m.cVert[c]!);
    faces.set(f, vs);
    vs.forEach((v, k) => {
      shared.add(v);
      const l = corners.get(v);
      if (l) l.push({ face: f, corner: k }); else corners.set(v, [{ face: f, corner: k }]);
      const w = vs[(k + 1) % 4]!;
      const key = edgeKey(v, w);
      const e: SideEntry = { face: f, side: k, forward: v < w };
      const le = edges.get(key);
      if (le) le.push(e); else edges.set(key, [e]);
    });
  });
  if (faces.size) m.faces.forEach((face) => {
    if (!face || isDisplaced(face)) return;
    const vs = face.corners.map((c) => m.cVert[c]!);
    if (!vs.some((v) => shared.has(v))) return;
    vs.forEach((v, k) => {
      if (shared.has(v)) plainVerts.add(v);
      plainEdges.add(edgeKey(v, vs[(k + 1) % vs.length]!));
    });
  });
  const pinnedEdges = new Set([...plainEdges].filter((k) => edges.has(k)));
  return { faces, corners, edges, pinnedVerts: plainVerts, pinnedEdges };
}

/** The grid index of point `p` (0..n) along side `k` of a grid `side` points a side, from corner k toward corner k+1. */
function sideIndex(side: number, k: number, p: number): number {
  const n = side - 1;
  if (k === 0) return p;
  if (k === 1) return p * side + n;
  if (k === 2) return n * side + (n - p);
  return (n - p) * side;
}

/**
 * The seams of `touched` (every displaced face, when absent) closed: each shared point's grid corners at one height, each
 * shared edge's points at one height profile -- the coarser face's level where two differ, the finer face's points between
 * on its straight line -- and what a plain face shares held at 0. `followers` (faces just displaced) take their
 * neighbours' heights, where they have one, rather than pulling them toward theirs. Returns the faces changed.
 */
export function sewDisplacements(m: EditMesh, plan: SewPlan, touched?: Iterable<number>, followers?: ReadonlySet<number>): number[] {
  const faces = new Set(touched ? [...touched].filter((f) => plan.faces.has(f)) : plan.faces.keys());
  const changed = new Set<number>();
  // The heights, one lane a point.
  sewChannel(m, plan, faces, followers, 1,
    (f, k) => [m.faces[f]!.disp!.heights[k]!],
    (f, k, v) => { const h = m.faces[f]!.disp!.heights; if (h[k] !== v[0]) { h[k] = v[0]!; changed.add(f); } });
  // The offsets, three lanes a point, met in the mesh's own space (each face holds its own in its own frame), where any
  // face of the mesh has them.
  if ([...plan.faces.keys()].some((f) => m.faces[f]!.disp!.offsets)) {
    const axes = new Map<number, FaceAxes>();
    const axesOf = (f: number): FaceAxes => { let a = axes.get(f); if (!a) { a = faceAxes(m, f); axes.set(f, a); } return a; };
    sewChannel(m, plan, faces, followers, 3,
      (f, k) => { const o = m.faces[f]!.disp!.offsets; return o ? offsetAt(axesOf(f), o, k) : [0, 0, 0]; },
      (f, k, v) => {
        const d = m.faces[f]!.disp!;
        const local = toFace(axesOf(f), v);
        if (!d.offsets) {
          if (Math.abs(local[0]) + Math.abs(local[1]) + Math.abs(local[2]) < 1e-12) return;
          d.offsets = new Array<number>(gridSide(d.power) ** 2 * 3).fill(0);
        }
        for (let a = 0; a < 3; a++) if (Math.abs(d.offsets[k * 3 + a]! - local[a]!) > 1e-12) { d.offsets[k * 3 + a] = local[a]!; changed.add(f); }
      });
  }
  return [...changed];
}

/** One channel of the seams (heights, or offsets), `lanes` numbers a point, read and written through `read` and `write`. */
function sewChannel(m: EditMesh, plan: SewPlan, faces: ReadonlySet<number>, followers: ReadonlySet<number> | undefined, lanes: number,
  read: (f: number, k: number) => readonly number[], write: (f: number, k: number, v: readonly number[]) => void): void {
  const lead = <T extends { face: number }>(l: readonly T[]): readonly T[] => {
    if (!followers?.size) return l;
    const own = l.filter((e) => !followers.has(e.face));
    return own.length ? own : l;
  };
  const zero = (): number[] => new Array<number>(lanes).fill(0);
  const addTo = (acc: number[], v: readonly number[], by = 1): void => { for (let l = 0; l < lanes; l++) acc[l]! += v[l]! * by; };
  // The corners.
  const verts = new Set<number>();
  for (const f of faces) for (const v of plan.faces.get(f)!) verts.add(v);
  for (const v of verts) {
    const l = plan.corners.get(v)!;
    const side = (f: number): number => gridSide(m.faces[f]!.disp!.power);
    const value = zero();
    if (!plan.pinnedVerts.has(v)) {
      const src = lead(l);
      for (const e of src) addTo(value, read(e.face, sideIndex(side(e.face), e.corner, 0)), 1 / src.length);
    }
    if (l.length < 2 && !plan.pinnedVerts.has(v)) continue;
    for (const e of l) write(e.face, sideIndex(side(e.face), e.corner, 0), value);
  }
  // The edges.
  const keys = new Set<string>();
  for (const f of faces) {
    const vs = plan.faces.get(f)!;
    for (let k = 0; k < 4; k++) keys.add(edgeKey(vs[k]!, vs[(k + 1) % 4]!));
  }
  for (const key of keys) {
    const l = plan.edges.get(key)!;
    const pinned = plan.pinnedEdges.has(key);
    if (l.length < 2 && !pinned) continue;
    const powerOf = (e: SideEntry): number => m.faces[e.face]!.disp!.power;
    const N = 1 << Math.min(...l.map(powerOf));
    // The edge's values at the coarsest level along it, from its lower point to its higher.
    const coarse: number[][] = Array.from({ length: N + 1 }, zero);
    if (!pinned) {
      const src = lead(l);
      for (let q = 0; q <= N; q++) {
        for (const e of src) {
          const n = 1 << powerOf(e);
          const p = Math.round(((e.forward ? q : N - q) / N) * n);
          addTo(coarse[q]!, read(e.face, sideIndex(n + 1, e.side, p)), 1 / src.length);
        }
      }
    }
    for (const e of l) {
      const n = 1 << powerOf(e);
      for (let p = 0; p <= n; p++) {
        const t = e.forward ? p / n : 1 - p / n;
        const x = t * N, q0 = Math.min(Math.floor(x), N - 1), fx = x - q0;
        const v = zero();
        addTo(v, coarse[q0]!, 1 - fx);
        addTo(v, coarse[q0 + 1]!, fx);
        write(e.face, sideIndex(n + 1, e.side, p), v);
      }
    }
  }
}

/**
 * Bake (the Forge's owner (crispy, OT.R112), 2026-12-06: "add a bake subdivision button, in the displacment row"; a browser adaptation, FG.R2):
 * each displaced face of `faces` made the plain faces of its grid as it stands now -- a four-cornered face a cell, its
 * points where the grid's stand, each corner's uv, colour and normal the grid's -- and the displaced face deleted. The
 * new faces keep the old one's style, texture mapping, node and surface words. Each cell's quad starts at the corner
 * that makes its drawn diagonal the grid's own (`gridTriangles`' alternating one; `triangulate` cuts a quad from its
 * second corner to its fourth), so the baked surface is the one the levels showed (the Forge's owner (crispy, OT.R112), 2026-12-06: "I want it
 * to look like it does with the levels"). Points are shared: a grid point where an
 * old corner's point stands is that point, and the points two baked grids share are one. Returns each baked face with
 * the faces made from it.
 */
export function bakeDisplacements(m: EditMesh, faces: Iterable<number>): Map<number, number[]> {
  const list = [...new Set(faces)].filter((f) => isDisplaced(m.faces[f]));
  const out = new Map<number, number[]>();
  if (!list.length) return out;
  const ctx = displacementContext(m);
  // Every grid read before the mesh changes: a bake changes the directions the others lift along.
  const grids = list.map((f) => ({ f, face: m.faces[f]!, grid: displacementGrid(m, f, ctx) }));
  const key = (p: readonly number[]): string => `${Math.round(p[0]! * 1e4)},${Math.round(p[1]! * 1e4)},${Math.round(p[2]! * 1e4)}`;
  const points = new Map<string, number>();
  for (const { face } of grids) for (const c of face.corners) { const v = m.cVert[c]!; points.set(key(vertPos(m, v)), v); }
  for (const { f, face, grid } of grids) {
    const side = gridSide(face.disp!.power), n = side - 1;
    const verts = grid.points.map((p) => { const k = key(p); let v = points.get(k); if (v === undefined) { v = addVert(m, p); points.set(k, v); } return v; });
    const corner = (k: number): number => addCorner(m, verts[k]!, { uv: grid.uvs[k]!, color: grid.colors[k]!, normal: grid.normals[k]!, centroid: grid.centroid });
    const made: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const at = (a: number, b: number): number => b * side + a;
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
      // Even cells cut a-c, odd ones b-d (`gridTriangles`): the quad begun at b, or at a, puts that diagonal second-to-fourth.
      const ring = (i + j) % 2 === 0 ? [b, c, d, a] : [a, b, c, d];
      const nf = addFace(m, ring.map(corner), face.style);
      const g = m.faces[nf]!;
      if (face.mapping) g.mapping = structuredClone(face.mapping);
      if (face.group !== undefined) g.group = face.group;
      if (face.surface) g.surface = [...face.surface];
      if (face.owner !== undefined) g.owner = face.owner;
      made.push(nf);
    }
    m.faces[f] = null;
    out.set(f, made);
  }
  return out;
}
