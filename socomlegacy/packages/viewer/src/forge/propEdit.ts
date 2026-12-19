import { Euler, Vector3 } from 'three';
import { IMPORT_HULL_MIN_METRES_ADAPTATION } from './projectAssets';

/**
 * The Prop Editor's hull model (the Forge's owner (crispy, OT.R112), 2026-12-17: "a new mode/window for Prop Editing ...
 * Change its collision box"; a browser adaptation, no original: the disc's props come with their hulls, and open in the
 * editor read-only). An imported prop's definition (`props/<id>.json`, `../packs/content/assets`) read as hulls to edit
 * -- an axis-aligned box by its centre and size, any other convex hull as it is -- each with its own surface
 * (`AssetHull.material`), and written back as the definition the pack reader takes. Metres, glTF's +Y up, the prop's
 * model space.
 */
export type V3 = [number, number, number];
/** The collision shapes (the Forge's owner (crispy, OT.R112), 2026-12-17: "basic collision shapes, like cynlinder, Sphere? what else makes sense"). */
export const SHAPE_KINDS = ['box', 'cylinder', 'capsule', 'sphere', 'wedge', 'cone'] as const;
export type ShapeKind = typeof SHAPE_KINDS[number];
/** A shape's settings, kept beside the prop (the project's, never its file's): what brings its hull back as the shape. */
export interface ShapeSetting { shape: ShapeKind; centre: V3; size: V3; rotation: V3; sides: number }
export type PropHullEdit =
  | { kind: 'box'; centre: V3; size: V3; material: number | null }
  | ({ kind: 'shape'; material: number | null } & ShapeSetting)
  | { kind: 'convex'; vertices: V3[]; faces: number[][]; material: number | null };

/**
 * A round shape's sides at first (browser adaptations, no original: each side is collision polygons the game tests, so
 * few), and the least and most a shape takes. A sphere's rings are half its sides. Box and wedge have none.
 */
export const SHAPE_SIDES_DEFAULT: Record<ShapeKind, number> = { box: 4, cylinder: 8, capsule: 8, sphere: 8, wedge: 3, cone: 8 };
export const SHAPE_SIDES_MIN = 3, SHAPE_SIDES_MAX = 32;
/** A shape's words, as its picker lists them. */
export const SHAPE_NAMES: Record<ShapeKind, string> = { box: 'Box', cylinder: 'Cylinder', capsule: 'Capsule', sphere: 'Sphere', wedge: 'Wedge', cone: 'Cone' };

const r = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A box's hull as the import writes it (`./projectAssets` `importedPropDefinition`): each face counterclockwise seen from outside. */
export function boxHull(centre: readonly number[], size: readonly number[]): { vertices: V3[]; faces: number[][] } {
  const [x0, y0, z0] = [0, 1, 2].map((i) => centre[i]! - size[i]! / 2) as V3;
  const [x1, y1, z1] = [0, 1, 2].map((i) => centre[i]! + size[i]! / 2) as V3;
  const vertices = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]].map((p) => p.map(r) as V3);
  return { vertices, faces: [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [3, 2, 6, 7], [0, 3, 7, 4], [1, 5, 6, 2]] };
}

/** A hull's points and faces, as drawn and as written. */
export const hullPoints = (h: PropHullEdit): { vertices: V3[]; faces: number[][] } =>
  h.kind === 'box' ? boxHull(h.centre, h.size) : h.kind === 'shape' ? shapeHull(h)
    : { vertices: h.vertices.map((p) => [...p] as V3), faces: h.faces.map((f) => [...f]) };

/**
 * Rings about the up axis (unit radius `r` at height `y`, bottom first): a ring of `n` points, or one point where `r` is
 * 0 (a pole); ends that are rings closed by a face. A ring met again at the same height is dropped (a capsule with no
 * straight middle).
 */
function lathe(profile: readonly { r: number; y: number }[], n: number): { vertices: V3[]; faces: number[][] } {
  const vertices: V3[] = [];
  const rings: number[][] = [];
  for (const { r, y } of profile) {
    const last = rings.length ? vertices[rings[rings.length - 1]![0]!]! : null;
    if (last && Math.abs(last[1] - y) < 1e-12) continue;
    if (r <= 0) { rings.push([vertices.length]); vertices.push([0, y, 0]); continue; }
    const ring: number[] = [];
    for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; ring.push(vertices.length); vertices.push([r * Math.cos(a), y, r * Math.sin(a)]); }
    rings.push(ring);
  }
  const faces: number[][] = [];
  if (rings[0]!.length > 1) faces.push([...rings[0]!]);
  for (let k = 0; k + 1 < rings.length; k++) {
    const a = rings[k]!, b = rings[k + 1]!;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (a.length === 1) faces.push([a[0]!, b[i]!, b[j]!]);
      else if (b.length === 1) faces.push([a[i]!, a[j]!, b[0]!]);
      else faces.push([a[i]!, a[j]!, b[j]!, b[i]!]);
    }
  }
  if (rings[rings.length - 1]!.length > 1) faces.push([...rings[rings.length - 1]!]);
  return { vertices, faces };
}

/** Each face turned to face out (counterclockwise seen from outside), as the contract's hull check asks. */
function outward(vertices: readonly V3[], faces: number[][]): number[][] {
  const mid = [0, 1, 2].map((i) => vertices.reduce((t, p) => t + p[i]!, 0) / vertices.length);
  return faces.map((f) => {
    const n: V3 = [0, 0, 0], c: V3 = [0, 0, 0];
    f.forEach((vi, k) => {
      const p = vertices[vi]!, q = vertices[f[(k + 1) % f.length]!]!;
      n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]);
      c[0] += p[0] / f.length; c[1] += p[1] / f.length; c[2] += p[2] / f.length;
    });
    return n[0]! * (c[0]! - mid[0]!) + n[1]! * (c[1]! - mid[1]!) + n[2]! * (c[2]! - mid[2]!) < 0 ? [...f].reverse() : f;
  });
}

/**
 * Shape `h`'s hull: made in its own space, fitted to its size (each axis scaled, which keeps a convex hull convex and its
 * faces flat), turned by its rotation (degrees, X then Y then Z, as the Inspector's) and put at its centre. Round shapes
 * stand on their up axis; a wedge rises to its back (-Z); a capsule's ends are as round as its narrower side allows.
 */
export function shapeHull(h: ShapeSetting): { vertices: V3[]; faces: number[][] } {
  const n = Math.max(SHAPE_SIDES_MIN, Math.min(SHAPE_SIDES_MAX, Math.round(h.sides)));
  const [sx, sy, sz] = h.size;
  let made: { vertices: V3[]; faces: number[][] };
  switch (h.shape) {
    case 'box': made = boxHull([0, 0, 0], [1, 1, 1]); break;
    case 'wedge': made = { vertices: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]],
      faces: [[0, 1, 2, 3], [0, 1, 5, 4], [4, 5, 2, 3], [0, 3, 4], [1, 2, 5]] }; break;
    case 'cylinder': made = lathe([{ r: 1, y: -0.5 }, { r: 1, y: 0.5 }], n); break;
    case 'cone': made = lathe([{ r: 1, y: -0.5 }, { r: 0, y: 0.5 }], n); break;
    case 'sphere': {
      const rings = Math.max(2, Math.round(n / 2));
      made = lathe(Array.from({ length: rings + 1 }, (_, j) => { const a = -Math.PI / 2 + (Math.PI * j) / rings; return { r: j === 0 || j === rings ? 0 : Math.cos(a), y: Math.sin(a) / 2 }; }), n);
      break;
    }
    case 'capsule': {
      // Its ends' height the narrower side's half, at most half its height; its rings in metres, fitted to its size below.
      const cap = Math.min(Math.min(sx, sz) / 2, sy / 2), steps = Math.max(2, Math.round(n / 4));
      const profile: { r: number; y: number }[] = [];
      for (let j = 0; j <= steps; j++) { const a = -Math.PI / 2 + (Math.PI / 2) * (j / steps); profile.push({ r: j === 0 ? 0 : Math.cos(a), y: -sy / 2 + cap + cap * Math.sin(a) }); }
      for (let j = 0; j <= steps; j++) { const a = (Math.PI / 2) * (j / steps); profile.push({ r: j === steps ? 0 : Math.cos(a), y: sy / 2 - cap + cap * Math.sin(a) }); }
      made = lathe(profile, n);
      break;
    }
  }
  const lo = [0, 1, 2].map((i) => Math.min(...made.vertices.map((p) => p[i]!)));
  const hi = [0, 1, 2].map((i) => Math.max(...made.vertices.map((p) => p[i]!)));
  const turn = new Euler(...(h.rotation.map((d) => (d * Math.PI) / 180) as V3), 'XYZ');
  const v = new Vector3();
  const vertices = made.vertices.map((p) => {
    v.set(...([0, 1, 2].map((i) => ((p[i]! - lo[i]!) / (hi[i]! - lo[i]!) - 0.5) * h.size[i]!) as V3)).applyEuler(turn);
    return [v.x + h.centre[0], v.y + h.centre[1], v.z + h.centre[2]] as V3;
  });
  return { vertices, faces: outward(vertices, made.faces) };
}

/** Shape `shape` filling `bounds` (metres; a side thinner than a hull keeps widened), upright, with its sides at first. */
export function fitShape(shape: ShapeKind, bounds: { min: readonly number[]; max: readonly number[] }, material: number | null): PropHullEdit {
  const centre = [0, 1, 2].map((i) => r((bounds.min[i]! + bounds.max[i]!) / 2)) as V3;
  const size = [0, 1, 2].map((i) => r(Math.max(bounds.max[i]! - bounds.min[i]!, IMPORT_HULL_MIN_METRES_ADAPTATION))) as V3;
  return { kind: 'shape', shape, centre, size, rotation: [0, 0, 0], sides: SHAPE_SIDES_DEFAULT[shape], material };
}

/** Each hull's shape settings, or null (a box or a convex hull is its file's alone): kept beside the prop. */
export const shapeSettings = (hulls: readonly PropHullEdit[]): (ShapeSetting | null)[] =>
  hulls.map((h) => (h.kind === 'shape' ? { shape: h.shape, centre: [...h.centre] as V3, size: [...h.size] as V3, rotation: [...h.rotation] as V3, sides: h.sides } : null));

/** Whether `a`'s points and faces are `b`'s (to a micrometre). */
const sameHull = (a: { vertices: readonly V3[]; faces: readonly (readonly number[])[] }, b: { vertices: readonly V3[]; faces: readonly (readonly number[])[] }): boolean =>
  a.vertices.length === b.vertices.length && a.faces.length === b.faces.length
  && a.vertices.every((p, i) => p.every((x, k) => Math.abs(x - b.vertices[i]![k]!) < 1e-6))
  && a.faces.every((f, i) => f.length === b.faces[i]!.length && f.every((x, k) => x === b.faces[i]![k]));

/** Column-major 4x4 on a point. */
const through = (m: readonly number[], p: readonly number[]): V3 =>
  [0, 1, 2].map((i) => m[i]! * p[0]! + m[4 + i]! * p[1]! + m[8 + i]! * p[2]! + m[12 + i]!) as V3;

/** Eight points that are an axis-aligned box's corners (each axis two values, every pair met): its centre and size. */
function asBox(vs: readonly V3[], faces: readonly (readonly number[])[]): { centre: V3; size: V3 } | null {
  if (vs.length !== 8 || faces.length !== 6) return null;
  const lo = [0, 1, 2].map((i) => Math.min(...vs.map((p) => p[i]!))) as V3;
  const hi = [0, 1, 2].map((i) => Math.max(...vs.map((p) => p[i]!))) as V3;
  const seen = new Set<string>();
  for (const p of vs) {
    const k = p.map((v, i) => (v === lo[i] ? 0 : v === hi[i] ? 1 : -1));
    if (k.includes(-1)) return null;
    seen.add(k.join(''));
  }
  if (seen.size !== 8) return null;
  return { centre: [0, 1, 2].map((i) => r((lo[i]! + hi[i]!) / 2)) as V3, size: [0, 1, 2].map((i) => r(hi[i]! - lo[i]!)) as V3 };
}

interface DefinitionJson { collision?: { intent?: string; hulls?: { vertices: V3[]; faces: number[][]; material?: number }[]; frame?: number[]; material?: number } }

/**
 * A definition's hulls (parsed JSON), its frame baked; each surface its own, else the prop's, else none (the default).
 * `kept`: the shapes' settings kept beside it (`shapeSettings`) -- a hull whose points are still its setting's comes back
 * as that shape; one changed since (its file edited, re-imported) is the convex hull it now is.
 */
export function hullsOfDefinition(def: unknown, kept: readonly (ShapeSetting | null)[] = []): PropHullEdit[] {
  const c = (def as DefinitionJson | null)?.collision;
  if (!c || c.intent !== 'convex' || !Array.isArray(c.hulls)) return [];
  const frame = Array.isArray(c.frame) && c.frame.length === 16 ? c.frame : IDENTITY;
  return c.hulls.map((h, i): PropHullEdit => {
    const vertices = h.vertices.map((p) => through(frame, p).map(r) as V3);
    const material = h.material ?? c.material ?? null;
    const shape = kept[i];
    if (shape && sameHull(shapeHull(shape), { vertices, faces: h.faces })) return { kind: 'shape', ...shape, material };
    const box = asBox(vertices, h.faces);
    return box ? { kind: 'box', ...box, material } : { kind: 'convex', vertices, faces: h.faces.map((f) => [...f]), material };
  });
}

/** Definition `json` with `hulls` for its collision (none: visual only), each hull's surface on it; the rest kept. */
export function definitionWithHulls(json: string, hulls: readonly PropHullEdit[]): string {
  const def = JSON.parse(json) as Record<string, unknown>;
  def['collision'] = hulls.length
    ? { intent: 'convex', hulls: hulls.map((h) => ({ ...hullPoints(h), ...(h.material === null ? {} : { material: h.material }) })), frame: IDENTITY }
    : { intent: 'none' };
  return JSON.stringify(def, null, 2);
}

/**
 * Box `h` with its face on `side` (-1 the low, 1 the high) of `axis` moved to `to`: the far face where it was, the box
 * never thinner than a hull keeps (`IMPORT_HULL_MIN_METRES_ADAPTATION`).
 */
export function moveBoxFace(h: PropHullEdit, axis: 0 | 1 | 2, side: -1 | 1, to: number): PropHullEdit {
  if (h.kind !== 'box') return h;
  let lo = h.centre[axis] - h.size[axis] / 2, hi = h.centre[axis] + h.size[axis] / 2;
  if (side === 1) hi = Math.max(to, lo + IMPORT_HULL_MIN_METRES_ADAPTATION);
  else lo = Math.min(to, hi - IMPORT_HULL_MIN_METRES_ADAPTATION);
  const centre = [...h.centre] as V3, size = [...h.size] as V3;
  centre[axis] = (lo + hi) / 2;
  size[axis] = hi - lo;
  return { ...h, centre, size };
}

/** The editor's undo: each edit a state; a new edit drops what was undone. */
export class EditHistory<T> {
  private states: T[];
  private at = 0;
  constructor(first: T) { this.states = [first]; }
  get now(): T { return this.states[this.at]!; }
  /** The state is not the first (something to save). */
  get changed(): boolean { return this.at !== 0 || this.states.length > 1 && this.states[this.at] !== this.states[0]; }
  get canUndo(): boolean { return this.at > 0; }
  get canRedo(): boolean { return this.at < this.states.length - 1; }
  push(next: T): T { this.states = this.states.slice(0, this.at + 1); this.states.push(next); this.at++; return next; }
  undo(): T { if (this.at > 0) this.at--; return this.now; }
  redo(): T { if (this.at < this.states.length - 1) this.at++; return this.now; }
}
