import type { GeoObject, WorldGeometry } from './world';
import { facePoints, triangulate, type EditMesh, type Vec3 } from './editMesh';
import { BRUSH_FALLOFFS, falloffWeight, type BrushFalloff } from './falloff';
import { displacementContext, displacementGrid, gridColor, gridSide, isDisplaced, ownGridColors, type DisplacementContext } from './displacement';

/**
 * Vertex paint (the Forge's owner (crispy, OT.R112), 2026-11-28: "a full vertex blending painting similar to our texture painting ... only allow
 * what is natively allowed in engine ... only edit the baked part"; a browser adaptation, FG.R2 -- the game has no
 * editor). What it edits is the disc's own per-vertex RGBA, nothing added:
 *
 * - **The bytes.** A world packet's colours are a `V4-8 USN` unpack, an unsigned byte a lane (research 72, "UNPACK
 *   formats"), read as byte / 128 (`@s2u/mesh` `interpret.ts`, `PS2_UNITY`): 128 is the texel unchanged. RGB is not
 *   clamped (the GS clamps the modulate, so 129-255 overbrighten); alpha is clamped at unity on the read ("no more
 *   opaque than opaque"). So the brush stores whole bytes, RGB 0-255 and alpha 0-128, and nothing else.
 * - **The baked part alone.** `EditMesh.cColor` is the record's colour (`record2`), which the exporter baked
 *   (`../../lighting`); the engine multiplies its rig over it at draw time only on a node with `m_dynamic_light` /
 *   `m_dynamic_motion`, and the view still does (`WorldView.recolour`). The paint never writes a lit colour.
 * - **The blend.** The alpha is how the disc blends one texture over another: `PRIM.ABE` on every world packet and
 *   `As = At x Af` (`../../materialSpec`'s `vertexAlpha`), a layer drawn over a layer -- Vigilance's grass over the
 *   courtyard cobbles. The draw blends by its texture's own GS `ALPHA` (a cutout stays a cutout), as on the disc.
 */

/** The PS2's unity: a byte of 128 is 1.0 (`@s2u/mesh` `interpret.ts` `PS2_UNITY`). */
export const VERTEX_UNITY = 128;
/** The largest RGB byte (`V4-8 USN`, unclamped on the read). */
export const RGB_BYTE_MAX = 255;
/** The largest alpha byte that means anything: the read clamps alpha at unity. */
export const ALPHA_BYTE_MAX = 128;

export type VertexChannel = 'colour' | 'alpha';
/** The brush's falloff over its radius (`./falloff`, shared with the sculpt brush). */
export type VertexFalloff = BrushFalloff;
export const VERTEX_FALLOFFS = BRUSH_FALLOFFS;
export { falloffWeight };

export interface VertexBrush {
  channel: VertexChannel;
  /** The colour laid, as the disc's bytes (128 = the texture as it is). */
  rgb: [number, number, number];
  /** The alpha laid, a byte 0 (the layer gone) to 128 (opaque). */
  alpha: number;
  /** The brush's radius, in map units. */
  radius: number;
  /** How far one dab moves a vertex toward the brush, 0..1, at the brush's centre. */
  strength: number;
  falloff: VertexFalloff;
}

/** A float colour lane as its byte (rounded, kept inside `max`). */
export const byteOf = (v: number, max: number): number => Math.max(0, Math.min(max, Math.round(v * VERTEX_UNITY)));
/** A byte as the float lane `cColor` holds. */
export const laneOf = (byte: number): number => byte / VERTEX_UNITY;

/** A corner's colour as the disc's bytes: [r, g, b, a]. */
export function cornerBytes(m: EditMesh, c: number): [number, number, number, number] {
  return [
    byteOf(m.cColor[c * 4]!, RGB_BYTE_MAX), byteOf(m.cColor[c * 4 + 1]!, RGB_BYTE_MAX), byteOf(m.cColor[c * 4 + 2]!, RGB_BYTE_MAX),
    byteOf(m.cColor[c * 4 + 3]!, ALPHA_BYTE_MAX),
  ];
}

/** A corner the brush reaches and its weight. */
export interface CornerWeight { corner: number; weight: number }

/**
 * The corners of `faces` the brush at `centre` reaches (by their point's distance), each once, with its weight. `faces`
 * are an object's; a displaced face's corners are its grid's corners (the grid's colours are theirs, bilinear).
 */
export function cornersInBrush(m: EditMesh, faces: Iterable<number>, centre: readonly number[], radius: number, falloff: VertexFalloff): CornerWeight[] {
  const out: CornerWeight[] = [];
  const seen = new Set<number>();
  const r2 = radius * radius;
  for (const f of faces) {
    const face = m.faces[f];
    if (!face || isDisplaced(face)) continue;                   // a grid's points are its own (`gridPointsInBrush`)
    for (const c of face.corners) {
      if (seen.has(c)) continue;
      seen.add(c);
      const v = m.cVert[c]!;
      const dx = m.verts[v * 3]! - centre[0]!, dy = m.verts[v * 3 + 1]! - centre[1]!, dz = m.verts[v * 3 + 2]! - centre[2]!;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const w = falloffWeight(Math.sqrt(d2), radius, falloff);
      if (w > 0) out.push({ corner: c, weight: w });
    }
  }
  return out;
}

/** The lanes a channel writes: RGB, or alpha. */
const lanesOf = (channel: VertexChannel): readonly number[] => (channel === 'colour' ? [0, 1, 2] : [3]);
const maxOf = (lane: number): number => (lane === 3 ? ALPHA_BYTE_MAX : RGB_BYTE_MAX);

/**
 * One byte moved `amount` (0..1) of the way from `from` to `to`, by at least one step while it is short of it (a light
 * brush still gets there, as the disc's whole bytes have no smaller step).
 */
export function stepByte(from: number, to: number, amount: number): number {
  if (from === to || !(amount > 0)) return from;
  const d = (to - from) * Math.min(1, amount);
  const step = Math.abs(d) < 1 ? Math.sign(to - from) : Math.round(d);
  const next = from + step;
  return to > from ? Math.min(next, to) : Math.max(next, to);
}

/**
 * A dab: each corner's lanes of the brush's channel moved toward the brush (`paint`) or toward the weighted mean of the
 * corners reached (`smooth`), by strength x weight, kept whole bytes in the disc's range. Returns the corners changed.
 */
export function dabCorners(m: EditMesh, hits: readonly CornerWeight[], brush: VertexBrush, how: 'paint' | 'smooth', smoothTo?: readonly number[]): number[] {
  const lanes = lanesOf(brush.channel);
  let target: number[];
  if (how === 'smooth' && smoothTo) target = [...smoothTo];
  else if (how === 'smooth') {
    let sum = 0;
    const acc = lanes.map(() => 0);
    for (const h of hits) { lanes.forEach((l, i) => { acc[i]! += byteOf(m.cColor[h.corner * 4 + l]!, maxOf(l)) * h.weight; }); sum += h.weight; }
    if (!(sum > 0)) return [];
    target = acc.map((a) => a / sum);
  } else target = brush.channel === 'colour' ? [...brush.rgb] : [brush.alpha];
  const changed: number[] = [];
  for (const h of hits) {
    let any = false;
    lanes.forEach((l, i) => {
      const max = maxOf(l);
      const from = byteOf(m.cColor[h.corner * 4 + l]!, max);
      const to = Math.max(0, Math.min(max, Math.round(target[i]!)));
      const next = stepByte(from, to, brush.strength * h.weight);
      if (next === from) return;
      m.cColor[h.corner * 4 + l] = laneOf(next);
      any = true;
    });
    if (any) changed.push(h.corner);
  }
  return changed;
}

/** Apply: the brush's channel laid on `corners` exactly (no falloff, no strength). Returns the corners changed. */
export function fillCorners(m: EditMesh, corners: Iterable<number>, brush: Pick<VertexBrush, 'channel' | 'rgb' | 'alpha'>): number[] {
  const lanes = lanesOf(brush.channel);
  const values = brush.channel === 'colour' ? brush.rgb : [brush.alpha];
  const changed: number[] = [];
  for (const c of corners) {
    let any = false;
    lanes.forEach((l, i) => {
      const next = laneOf(Math.max(0, Math.min(maxOf(l), Math.round(values[i]!))));
      if (m.cColor[c * 4 + l] === next) return;
      m.cColor[c * 4 + l] = next;
      any = true;
    });
    if (any) changed.push(c);
  }
  return changed;
}

/** The corner of face `f` nearest `at`: what Sample reads (a vertex's own colour; the disc has no other). */
export function nearestCorner(m: EditMesh, f: number, at: readonly number[]): number | null {
  const face = m.faces[f];
  if (!face) return null;
  let best: number | null = null, bestD = Infinity;
  for (const c of face.corners) {
    const v = m.cVert[c]!;
    const d = Math.hypot(m.verts[v * 3]! - at[0]!, m.verts[v * 3 + 1]! - at[1]!, m.verts[v * 3 + 2]! - at[2]!);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

/** Whether any corner of the face (a painted grid: any of its points) carries an alpha below unity: a blend layer (a ramp the GS blends by). */
export function faceBlends(m: EditMesh, f: number): boolean {
  const face = m.faces[f];
  if (!face) return false;
  const cols = isDisplaced(face) ? face.disp.colors : undefined;
  if (cols) { for (let i = 3; i < cols.length; i += 4) if (cols[i]! < 1) return true; return false; }
  return face.corners.some((c) => m.cColor[c * 4 + 3]! < 1);
}

/* ---------- a displaced face's grid points (`./displacement`): painted as its own vertices, as baked ---------- */

/** A grid point the brush reaches and its weight: face `face`'s point `point` (row-major). */
export interface GridWeight { face: number; point: number; weight: number }

/** The grid points of the displaced faces among `faces` the brush at `centre` reaches (by where they stand now). */
export function gridPointsInBrush(m: EditMesh, faces: Iterable<number>, centre: readonly number[], radius: number, falloff: VertexFalloff,
  ctx?: DisplacementContext): GridWeight[] {
  const out: GridWeight[] = [];
  const r2 = radius * radius;
  for (const f of faces) {
    if (!isDisplaced(m.faces[f])) continue;
    const pos = displacementGrid(m, f, ctx ??= displacementContext(m)).points;
    pos.forEach((p, k) => {
      const dx = p[0] - centre[0]!, dy = p[1] - centre[1]!, dz = p[2] - centre[2]!;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) return;
      const w = falloffWeight(Math.sqrt(d2), radius, falloff);
      if (w > 0) out.push({ face: f, point: k, weight: w });
    });
  }
  return out;
}

/** A grid point's colour as the disc's bytes: [r, g, b, a]. */
export function gridBytes(m: EditMesh, f: number, k: number): [number, number, number, number] {
  const c = gridColor(m, f, k);
  return [byteOf(c[0]!, RGB_BYTE_MAX), byteOf(c[1]!, RGB_BYTE_MAX), byteOf(c[2]!, RGB_BYTE_MAX), byteOf(c[3]!, ALPHA_BYTE_MAX)];
}

/**
 * The weighted mean, in bytes, of the brush's channel over what a dab reaches -- corners and grid points together, so a
 * smooth runs across a grid's edge as across any other: what Smooth moves them toward.
 */
export function smoothTarget(m: EditMesh, corners: readonly CornerWeight[], grid: readonly GridWeight[], channel: VertexChannel): number[] | null {
  const lanes = lanesOf(channel);
  const acc = lanes.map(() => 0);
  let sum = 0;
  for (const h of corners) { lanes.forEach((l, i) => { acc[i]! += byteOf(m.cColor[h.corner * 4 + l]!, maxOf(l)) * h.weight; }); sum += h.weight; }
  for (const h of grid) { const c = gridColor(m, h.face, h.point); lanes.forEach((l, i) => { acc[i]! += byteOf(c[l]!, maxOf(l)) * h.weight; }); sum += h.weight; }
  return sum > 0 ? acc.map((a) => a / sum) : null;
}

/** A dab on grid points, as `dabCorners` on corners (the grid's colours made its own the first time). Returns the points changed. */
export function dabGridPoints(m: EditMesh, hits: readonly GridWeight[], brush: VertexBrush, how: 'paint' | 'smooth', smoothTo?: readonly number[]): GridWeight[] {
  const lanes = lanesOf(brush.channel);
  const target = how === 'smooth' ? smoothTo ?? smoothTarget(m, [], hits, brush.channel) : brush.channel === 'colour' ? [...brush.rgb] : [brush.alpha];
  if (!target) return [];
  const changed: GridWeight[] = [];
  for (const h of hits) {
    const cols = ownGridColors(m, h.face);
    let any = false;
    lanes.forEach((l, i) => {
      const max = maxOf(l);
      const from = byteOf(cols[h.point * 4 + l]!, max);
      const to = Math.max(0, Math.min(max, Math.round(target[i]!)));
      const next = stepByte(from, to, brush.strength * h.weight);
      if (next === from) return;
      cols[h.point * 4 + l] = laneOf(next);
      any = true;
    });
    if (any) changed.push(h);
  }
  return changed;
}

/** Apply on displaced faces: every grid point of `faces` laid the brush's channel exactly. Returns the points changed. */
export function fillGridPoints(m: EditMesh, faces: Iterable<number>, brush: Pick<VertexBrush, 'channel' | 'rgb' | 'alpha'>): number {
  const lanes = lanesOf(brush.channel);
  const values = brush.channel === 'colour' ? brush.rgb : [brush.alpha];
  let n = 0;
  for (const f of faces) {
    const face = m.faces[f];
    if (!isDisplaced(face)) continue;
    const side = gridSide(face.disp.power);
    for (let k = 0; k < side * side; k++) {
      const now = gridColor(m, f, k);
      if (lanes.every((l, i) => now[l] === laneOf(Math.max(0, Math.min(maxOf(l), Math.round(values[i]!)))))) continue;
      const cols = ownGridColors(m, f);
      lanes.forEach((l, i) => { cols[k * 4 + l] = laneOf(Math.max(0, Math.min(maxOf(l), Math.round(values[i]!)))); });
      n++;
    }
  }
  return n;
}

/** The grid point of displaced face `f` nearest `at` (what Sample reads there), null for a plain face. */
export function nearestGridPoint(m: EditMesh, f: number, at: readonly number[], ctx?: DisplacementContext): number | null {
  if (!isDisplaced(m.faces[f])) return null;
  let best: number | null = null, bestD = Infinity;
  displacementGrid(m, f, ctx).points.forEach((p, k) => {
    const d = Math.hypot(p[0] - at[0]!, p[1] - at[1]!, p[2] - at[2]!);
    if (d < bestD) { bestD = d; best = k; }
  });
  return best;
}

/**
 * Each shown object's faces and box, read once (the world's nodes share one mesh: a pass over it, not one a node), so a
 * dab tests only the objects whose box the brush's sphere meets. Rebuilt when the geometry's shape changes.
 */
export class ObjectFaceIndex {
  private constructor(readonly entries: readonly { object: GeoObject; faces: number[]; min: Vec3; max: Vec3 }[]) {}

  static build(g: WorldGeometry, skip?: (o: GeoObject) => boolean): ObjectFaceIndex {
    const entries: { object: GeoObject; faces: number[]; min: Vec3; max: Vec3 }[] = [];
    const byMesh = new Map<EditMesh, GeoObject[]>();
    for (const o of g.objects) {
      if (o.hidden || skip?.(o)) continue;
      const l = byMesh.get(o.mesh);
      if (l) l.push(o); else byMesh.set(o.mesh, [o]);
    }
    for (const [m, objects] of byMesh) {
      const whole = objects.find((o) => o.group === undefined);
      const byGroup = new Map<number | undefined, { object: GeoObject; faces: number[]; min: Vec3; max: Vec3 }>();
      for (const o of whole ? [whole] : objects) byGroup.set(o.group, { object: o, faces: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
      m.faces.forEach((face, f) => {
        if (!face) return;
        const e = whole ? byGroup.get(undefined) : byGroup.get(face.group);
        if (!e) return;
        e.faces.push(f);
        for (const c of face.corners) {
          const v = m.cVert[c]!;
          for (let k = 0; k < 3; k++) {
            const x = m.verts[v * 3 + k]!;
            if (x < e.min[k]!) e.min[k] = x;
            if (x > e.max[k]!) e.max[k] = x;
          }
        }
      });
      for (const e of byGroup.values()) if (e.faces.length) entries.push(e);
    }
    return new ObjectFaceIndex(entries);
  }

  /** The objects whose box the sphere at `c` of radius `r` meets, with their faces. */
  near(c: readonly number[], r: number): { object: GeoObject; faces: number[] }[] {
    return this.entries.filter((e) => {
      let d2 = 0;
      for (let k = 0; k < 3; k++) {
        const x = c[k]!, lo = e.min[k]!, hi = e.max[k]!;
        const d = x < lo ? lo - x : x > hi ? x - hi : 0;
        d2 += d * d;
      }
      return d2 <= r * r;
    });
  }
}

/**
 * An object's faces as triangles for the vertex views (`./editor`'s Colour and Alpha views): positions and, per drawn
 * vertex, the corner it is (its colour's), split into the faces that blend (a corner's alpha below unity) and those that
 * do not, so a blend layer is drawn over the layer it lies on. A displaced face draws its grid, its colours the corners'
 * bilinear (`./displacement`), so its vertices name no one corner (-1) and carry their colour themselves.
 */
export interface VertexViewPart {
  positions: Float32Array; corners: Int32Array; colors: Float32Array;
  /** Per drawn vertex of a displaced face: its face and grid point (-1 both for a corner's), so a stroke recolours it. */
  gridFaces: Int32Array; gridPoints: Int32Array;
}
export function vertexViewParts(m: EditMesh, faces: readonly number[], grid: (m: EditMesh, f: number) => { points: number[][]; colors: number[][]; triangles: number[][] }): { solid: VertexViewPart | null; blend: VertexViewPart | null } {
  const make = (): { p: number[]; c: number[]; col: number[]; gf: number[]; gp: number[] } => ({ p: [], c: [], col: [], gf: [], gp: [] });
  const solid = make(), blend = make();
  for (const f of faces) {
    const face = m.faces[f];
    if (!face) continue;
    const into = faceBlends(m, f) ? blend : solid;
    if (isDisplaced(face)) {
      const g = grid(m, f);
      for (const t of g.triangles) for (const i of t) { into.p.push(...g.points[i]!.slice(0, 3)); into.c.push(-1); into.col.push(...g.colors[i]!.slice(0, 4)); into.gf.push(f); into.gp.push(i); }
      continue;
    }
    const ps = facePoints(m, f);
    for (const t of triangulate(ps)) for (const i of t) {
      const c = face.corners[i]!;
      into.p.push(...ps[i]!);
      into.c.push(c);
      into.col.push(m.cColor[c * 4]!, m.cColor[c * 4 + 1]!, m.cColor[c * 4 + 2]!, m.cColor[c * 4 + 3]!);
      into.gf.push(-1); into.gp.push(-1);
    }
  }
  const done = (b: { p: number[]; c: number[]; col: number[]; gf: number[]; gp: number[] }): VertexViewPart | null => (b.c.length
    ? { positions: Float32Array.from(b.p), corners: Int32Array.from(b.c), colors: Float32Array.from(b.col), gridFaces: Int32Array.from(b.gf), gridPoints: Int32Array.from(b.gp) } : null);
  return { solid: done(solid), blend: done(blend) };
}
