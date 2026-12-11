import { add, dot, faceNormal, length, normalize, scale, sub, vertPos, type EditMesh, type Vec3 } from './editMesh';
import { brushNoise, rampPoint, terraceHeight } from './brushShapes';
import { falloffWeight } from './falloff';
import type { SculptBrush } from './displacement';

/**
 * The sculpt brush on a mesh's own points (a browser adaptation, FG.R2 -- the game has no editor): where the brush meets
 * a face with no displacement, it moves that face's points, so any mesh sculpts with no Create Subdivision first (the
 * Forge's owner (crispy, OT.R112), 2026-12-07: "do we really need a mesh option, can't it work without one? I want to
 * streamline the workflow"). A displaced face's grid is `./displacement`'s; a point a plain face shares with one moves
 * that face's base, its grid following.
 *
 * The brush adds no points: a coarse mesh sculpts coarsely (more come from Create Subdivision and Bake Subdivision).
 */

/** What a stroke reads once per mesh: each point's faces and its neighbours along the faces' edges. */
export interface MeshTopology { faces: Map<number, number[]>; neighbours: Map<number, number[]> }

export function meshTopology(m: EditMesh): MeshTopology {
  const faces = new Map<number, number[]>(), nb = new Map<number, Set<number>>();
  m.faces.forEach((f, i) => {
    if (!f) return;
    const vs = f.corners.map((c) => m.cVert[c]!);
    vs.forEach((v, k) => {
      const l = faces.get(v);
      if (l) l.push(i); else faces.set(v, [i]);
      const s = nb.get(v) ?? new Set<number>();
      s.add(vs[(k + 1) % vs.length]!);
      s.add(vs[(k + vs.length - 1) % vs.length]!);
      s.delete(v);
      nb.set(v, s);
    });
  });
  return { faces, neighbours: new Map([...nb].map(([v, s]) => [v, [...s]])) };
}

/** A point's normal: its faces' normals, each weighted by its area (Newell's normal, unscaled), made unit; null for none. */
export function pointNormal(m: EditMesh, v: number, topo: MeshTopology): Vec3 | null {
  let sum: Vec3 = [0, 0, 0];
  for (const f of topo.faces.get(v) ?? []) {
    const ps = m.faces[f]!.corners.map((c) => vertPos(m, m.cVert[c]!));
    let n: Vec3 = [0, 0, 0];
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i]!, b = ps[(i + 1) % ps.length]!;
      n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]);
    }
    sum = add(sum, n);
  }
  return length(sum) > 1e-12 ? normalize(sum) : null;
}

/**
 * The plane Flatten moves toward on a plain mesh: through the point the stroke started on, square to the way the brush
 * pushes there (a displaced face's Flatten has its own: the height it started on).
 */
export interface SculptPlane { point: readonly number[]; normal: readonly number[] }

/** Each point's distance from the brush's centre, as `sculpt` measures a grid point's (across the axis when it has one). */
function brushDistance(p: readonly number[], brush: Pick<SculptBrush, 'centre' | 'axis'>): number {
  const off = sub(p, brush.centre);
  if (!brush.axis) return length(off);
  const ax = normalize(brush.axis);
  return length(sub(off, scale(ax, dot(off, ax))));
}

/**
 * A dab on points `verts` (the plain faces' in reach, the selection's bound applied): Raise and Lower push each along the
 * brush's way, or its own normal, and Noise by the bumps there; Smooth pulls each toward its neighbours' mean; Flatten
 * toward `plane`; Terrace and Ramp straight up (`brush.up`) to the step's height or the line's. Set and Erase
 * measure from a displacement's base, which a plain mesh has not: they leave the points. Move is `holdPoints`/`movePoints`.
 * Returns the points moved.
 */
export function sculptPoints(m: EditMesh, verts: Iterable<number>, brush: SculptBrush, topo: MeshTopology, plane: SculptPlane | null): number[] {
  const mode = brush.mode;
  if (mode === 'move' || mode === 'set' || mode === 'erase') return [];
  const moves: [number, Vec3][] = [];
  const up = brush.up ? normalize(brush.up) : brush.direction ? normalize(brush.direction) : null;
  for (const v of verts) {
    const p = vertPos(m, v);
    // Ramp's reach is across its line, as wide as the brush; every other's round the brush's centre.
    const rampAt = mode === 'ramp' && brush.ramp && up ? rampPoint(p, brush.ramp.from, brush.ramp.to, up) : null;
    if (mode === 'ramp' && !rampAt) continue;
    const w = falloffWeight(rampAt ? rampAt.across : brushDistance(p, brush), brush.radius, brush.falloff);
    if (!(w > 0)) continue;
    const pull = Math.min(1, brush.rate * w);
    let to: Vec3 | null = null;
    if (mode === 'raise' || mode === 'lower') {
      const dir = brush.direction ? normalize(brush.direction) : pointNormal(m, v, topo);
      if (dir) to = add(p, scale(dir, (mode === 'lower' ? -1 : 1) * brush.amount * w));
    } else if (mode === 'noise') {
      const dir = brush.direction ? normalize(brush.direction) : pointNormal(m, v, topo);
      if (dir) to = add(p, scale(dir, brush.amount * w * brushNoise(p, brush.noiseSize ?? brush.radius, brush.seed)));
    } else if (mode === 'terrace' || mode === 'ramp') {
      // Straight up (the way given) until its height is the step's (Terrace) or the line's (Ramp).
      const u = up ?? pointNormal(m, v, topo);
      if (u) {
        const h = dot(p, u);
        const want = rampAt ? dot(rampAt.q, u) : terraceHeight(h, brush.step ?? 0);
        to = add(p, scale(u, (want - h) * pull));
      }
    } else if (mode === 'smooth') {
      const nb = topo.neighbours.get(v) ?? [];
      if (nb.length) {
        let mean: Vec3 = [0, 0, 0];
        for (const u of nb) mean = add(mean, vertPos(m, u));
        to = add(p, scale(sub(scale(mean, 1 / nb.length), p), pull));
      }
    } else if (mode === 'flatten' && plane) {
      const n = normalize(plane.normal);
      to = sub(p, scale(n, dot(sub(p, plane.point), n) * pull));
    }
    // Every point read before any moves, so a dab does not depend on the order its points come in.
    if (to && (to[0] !== p[0] || to[1] !== p[1] || to[2] !== p[2])) moves.push([v, to]);
  }
  for (const [v, to] of moves) { m.verts[v * 3] = to[0]; m.verts[v * 3 + 1] = to[1]; m.verts[v * 3 + 2] = to[2]; }
  return moves.map(([v]) => v);
}

/** Move's hold on plain points: where each stood when taken, its share of the move and the way it goes. */
export interface PointHold { verts: number[]; base: Vec3[]; weights: number[]; dirs: Vec3[] }

/** Move's start on points `verts`: those within the brush taken, with the way each goes (the brush's, or its own normal). */
export function holdPoints(m: EditMesh, verts: Iterable<number>, brush: Pick<SculptBrush, 'centre' | 'axis' | 'radius' | 'falloff' | 'direction'>, topo: MeshTopology): PointHold {
  const out: PointHold = { verts: [], base: [], weights: [], dirs: [] };
  for (const v of verts) {
    const p = vertPos(m, v);
    const w = falloffWeight(brushDistance(p, brush), brush.radius, brush.falloff);
    if (!(w > 0)) continue;
    const dir = brush.direction ? normalize(brush.direction) : pointNormal(m, v, topo);
    if (!dir) continue;
    out.verts.push(v); out.base.push(p); out.weights.push(w); out.dirs.push(dir);
  }
  return out;
}

/** Move's drag: each held point its start plus `lift` (map units) times its share, its way -- from the start, so dragging back puts it back. */
export function movePoints(m: EditMesh, hold: PointHold, lift: number): number[] {
  hold.verts.forEach((v, i) => {
    const to = add(hold.base[i]!, scale(hold.dirs[i]!, lift * hold.weights[i]!));
    m.verts[v * 3] = to[0]; m.verts[v * 3 + 1] = to[1]; m.verts[v * 3 + 2] = to[2];
  });
  return hold.verts;
}

/**
 * How each corner at points `verts` is shaded, read before they move: flat (its normal its face's) or smooth (shared
 * round its point) -- so `refreshCornerNormals` keeps a box's hard edges hard and a sphere's soft.
 */
export function cornerShading(m: EditMesh, verts: Iterable<number>, topo: MeshTopology, into = new Map<number, boolean>()): Map<number, boolean> {
  for (const v of verts) for (const f of topo.faces.get(v) ?? []) {
    const fn = faceNormal(m, f);
    for (const c of m.faces[f]!.corners) {
      if (m.cVert[c] !== v || into.has(c)) continue;
      const cn = [m.cNormal[c * 3]!, m.cNormal[c * 3 + 1]!, m.cNormal[c * 3 + 2]!];
      into.set(c, length(cn) < 1e-9 || dot(normalize(cn), fn) > FLAT_CORNER_COS);
    }
  }
  return into;
}
/** A corner whose normal is within about 1 degree of its face's reads as flat-shaded (a Forge choice). */
const FLAT_CORNER_COS = Math.cos(Math.PI / 180);

/**
 * The normals at points the brush moved, made again for their new shape: a flat corner its face's normal, a smooth one
 * its point's (`pointNormal`). The faces' stored disc normals there are dropped (the compile makes them). Returns the
 * faces touched.
 */
export function refreshCornerNormals(m: EditMesh, verts: Iterable<number>, topo: MeshTopology, flat: ReadonlyMap<number, boolean>): number[] {
  const faces = new Set<number>();
  for (const v of verts) for (const f of topo.faces.get(v) ?? []) faces.add(f);
  const fn = new Map<number, Vec3>();
  for (const f of faces) { fn.set(f, faceNormal(m, f)); m.faces[f]!.normal = null; }
  const smooth = new Map<number, Vec3 | null>();
  for (const v of verts) for (const f of topo.faces.get(v) ?? []) {
    for (const c of m.faces[f]!.corners) {
      if (m.cVert[c] !== v) continue;
      let n: Vec3 | null;
      if (flat.get(c) !== false) n = fn.get(f)!;
      else { if (!smooth.has(v)) smooth.set(v, pointNormal(m, v, topo)); n = smooth.get(v)!; }
      if (n) { m.cNormal[c * 3] = n[0]; m.cNormal[c * 3 + 1] = n[1]; m.cNormal[c * 3 + 2] = n[2]; }
    }
  }
  return [...faces];
}
