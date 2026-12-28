import { type EditMesh, type Face, type StyleSlot } from './editMesh';
import type { GeoObject, WorldGeometry } from './world';

/**
 * The geometry as an undo step keeps it (a browser adaptation; the Forge's owner (OT.R112), 2026-12-05: "undo must work fast, and not take a
 * lot of memory"). A step was a whole copy of every mesh -- on Tiger Bay about 15 MB, a hundred steps deep. Now a step is
 * frozen against the step before it: each number array in chunks of `SNAPSHOT_CHUNK`, a chunk whose numbers are the
 * previous step's the very same chunk; each face, and each draw slot, the previous step's own record when it is the
 * same. A step is never changed once taken, and `thawGeometry` copies what it puts back, so steps may share freely.
 * Sharing is by content, never by what an edit said it touched: no edit can leave a step holding the wrong numbers.
 */
export const SNAPSHOT_CHUNK = 4096;

/** A number array in fixed chunks (the last one shorter). */
export interface Chunked { readonly length: number; readonly chunks: readonly Float64Array[] }

export interface FrozenMesh {
  readonly verts: Chunked; readonly cVert: Chunked; readonly cUv: Chunked; readonly cColor: Chunked; readonly cNormal: Chunked; readonly cCentroid: Chunked;
  readonly faces: readonly (Face | null)[];
  readonly styles: readonly StyleSlot[];
}
export type FrozenObject = Omit<GeoObject, 'mesh'> & { readonly mesh: FrozenMesh };
export type FrozenGeometry = Omit<WorldGeometry, 'objects'> & { readonly objects: readonly FrozenObject[] };

const ARRAYS = ['verts', 'cVert', 'cUv', 'cColor', 'cNormal', 'cCentroid'] as const;

/** One number the same as another, bit for bit as far as a step is concerned: -0 is not 0, NaN is NaN. */
function same(a: number, b: number): boolean {
  return a === b ? a !== 0 || 1 / a === 1 / b : a !== a && b !== b;
}

/** Any two values alike, arrays and plain records through (a face, a slot, a mapping). */
function alike(a: unknown, b: unknown): boolean {
  if (a === b) return typeof a !== 'number' || same(a, b as number);
  if (typeof a === 'number' && typeof b === 'number') return same(a, b);
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!alike(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!alike((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}

/** A deep copy of plain data (arrays and records of numbers, strings, booleans). */
function copy<T>(v: T): T {
  if (Array.isArray(v)) return v.map(copy) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = copy(x);
    return out as T;
  }
  return v;
}

/** The fields a face has (`./editMesh` `Face`): compared and copied by hand, any other through `alike` / `copy`. */
const FACE_KEYS = new Set(['corners', 'style', 'normal', 'mapping', 'disp', 'group', 'surface', 'owner']);

function sameNumbers(a: readonly number[] | null | undefined, b: readonly number[] | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!same(a[i]!, b[i]!)) return false;
  return true;
}

function sameFace(a: Face, b: Face): boolean {
  if (a.style !== b.style || a.group !== b.group || a.owner !== b.owner) return false;
  const ca = a.corners, cb = b.corners;
  if (ca.length !== cb.length) return false;
  for (let i = 0; i < ca.length; i++) if (ca[i] !== cb[i]) return false;
  if (!sameNumbers(a.normal, b.normal) || !sameNumbers(a.surface, b.surface)) return false;
  if ((a.mapping || b.mapping) && !alike(a.mapping, b.mapping)) return false;
  if ((a.disp || b.disp) && !alike(a.disp, b.disp)) return false;
  let na = 0, nb = 0;
  for (const k in a) { na++; if (!FACE_KEYS.has(k) && !alike((a as unknown as Record<string, unknown>)[k], (b as unknown as Record<string, unknown>)[k])) return false; }
  for (const k in b) { nb++; if (!FACE_KEYS.has(k) && !(k in a)) return false; }
  return na === nb;
}

function copyFace(f: Face): Face {
  const out = { ...f, corners: f.corners.slice(), normal: f.normal ? [f.normal[0], f.normal[1], f.normal[2]] as Face['normal'] : f.normal } as Face;
  if (f.mapping) out.mapping = copy(f.mapping);
  if (f.disp) out.disp = copy(f.disp);
  if (f.surface) out.surface = [...f.surface] as Face['surface'];
  for (const k in f) if (!FACE_KEYS.has(k)) (out as unknown as Record<string, unknown>)[k] = copy((f as unknown as Record<string, unknown>)[k]);
  return out;
}

function freezeArray(now: readonly number[], prev: Chunked | undefined): Chunked {
  const chunks: Float64Array[] = [];
  for (let s = 0, k = 0; s < now.length; s += SNAPSHOT_CHUNK, k++) {
    const end = Math.min(now.length, s + SNAPSHOT_CHUNK);
    const old = prev?.chunks[k];
    if (old && old.length === end - s) {
      let eq = true;
      for (let i = s; i < end; i++) {
        const a = now[i]!, b = old[i - s]!;
        if (a === b ? a === 0 && 1 / a !== 1 / b : a === a || b === b) { eq = false; break; }
      }
      if (eq) { chunks.push(old); continue; }
    }
    const c = new Float64Array(end - s);
    for (let i = s; i < end; i++) c[i - s] = now[i]!;
    chunks.push(c);
  }
  return { length: now.length, chunks };
}

function thawArray(c: Chunked): number[] {
  // Sized first and filled (measured on Tiger Bay: ~10x a push of each chunk's numbers).
  const out = new Array<number>(c.length);
  let i = 0;
  for (const chunk of c.chunks) for (let k = 0; k < chunk.length; k++) out[i++] = chunk[k]!;
  return out;
}

/** `m` frozen, sharing with `prev` (the same mesh as the step before kept it) whatever is the same. */
export function freezeMesh(m: EditMesh, prev: FrozenMesh | null): FrozenMesh {
  const arrays = {} as Record<(typeof ARRAYS)[number], Chunked>;
  for (const k of ARRAYS) arrays[k] = freezeArray(m[k], prev?.[k]);
  const faces = m.faces.map((f, i) => {
    if (!f) return null;
    const old = prev?.faces[i];
    return old && sameFace(f, old) ? old : copyFace(f);
  });
  const styles = m.styles.map((s, i) => {
    const old = prev?.styles[i];
    return old && alike(s, old) ? old : copy(s);
  });
  return { ...arrays, faces, styles };
}

/** A live mesh from a frozen one: every array and record its own, so editing it never reaches a step. */
export function thawMesh(f: FrozenMesh): EditMesh {
  return {
    verts: thawArray(f.verts), cVert: thawArray(f.cVert), cUv: thawArray(f.cUv), cColor: thawArray(f.cColor),
    cNormal: thawArray(f.cNormal), cCentroid: thawArray(f.cCentroid),
    faces: f.faces.map((x) => (x ? copyFace(x) : null)),
    styles: f.styles.map((s) => copy(s)),
  };
}

/**
 * The geometry frozen as a step (`prev`, the step before, or null: nothing shared). A mesh is matched to the step
 * before's by the first object standing on it; a mesh two objects share stays one.
 */
export function freezeGeometry(g: WorldGeometry, prev: FrozenGeometry | null): FrozenGeometry {
  const before = new Map<string, FrozenMesh>();
  for (const o of prev?.objects ?? []) if (!before.has(o.id)) before.set(o.id, o.mesh);
  // The first object on each mesh, found in one pass (reader 3's third reread, S2: the objects were searched from the
  // first for every mesh).
  const firstOn = new Map<EditMesh, GeoObject>();
  for (const o of g.objects) { const m = o.mesh; if (!firstOn.has(m)) firstOn.set(m, o); }
  const made = new Map<EditMesh, FrozenMesh>();
  const frozenOf = (o: GeoObject): FrozenMesh => {
    const m = o.mesh;
    let f = made.get(m);
    if (!f) {
      f = freezeMesh(m, before.get(firstOn.get(m)!.id) ?? null);
      made.set(m, f);
    }
    return f;
  };
  return {
    ...g,
    objects: g.objects.map((o) => ({ ...o, mesh: frozenOf(o), ...(o.solid ? { solid: [...o.solid] as typeof o.solid } : {}), ...(o.moved ? { moved: [...o.moved] } : {}) })),
    ...(g.clearedNodes ? { clearedNodes: [...g.clearedNodes] } : {}),
    ...(g.clearedSolids ? { clearedSolids: [...g.clearedSolids] } : {}),
  };
}

/** A step put back as live geometry (an undo, a redo): its own copy, a mesh two objects share still one. */
export function thawGeometry(f: FrozenGeometry): WorldGeometry {
  const made = new Map<FrozenMesh, EditMesh>();
  return {
    ...f,
    objects: f.objects.map((o) => {
      let m = made.get(o.mesh);
      if (!m) { m = thawMesh(o.mesh); made.set(o.mesh, m); }
      return { ...o, mesh: m, ...(o.solid ? { solid: [...o.solid] as typeof o.solid } : {}), ...(o.moved ? { moved: [...o.moved] } : {}) };
    }),
    ...(f.clearedNodes ? { clearedNodes: [...f.clearedNodes] } : {}),
    ...(f.clearedSolids ? { clearedSolids: [...f.clearedSolids] } : {}),
  };
}

/** The bytes a step holds of its own, not shared with `others` (a probe of the memory a step costs). */
export function ownBytes(step: FrozenGeometry, others: readonly FrozenGeometry[]): number {
  const seen = new Set<unknown>();
  for (const g of others) for (const o of g.objects) {
    for (const k of ARRAYS) for (const c of o.mesh[k].chunks) seen.add(c);
    for (const f of o.mesh.faces) if (f) seen.add(f);
  }
  let bytes = 0;
  const counted = new Set<unknown>();
  for (const o of step.objects) {
    for (const k of ARRAYS) for (const c of o.mesh[k].chunks) if (!seen.has(c) && !counted.has(c)) { counted.add(c); bytes += c.byteLength; }
    for (const f of o.mesh.faces) if (f && !seen.has(f) && !counted.has(f)) { counted.add(f); bytes += 64 + f.corners.length * 8; }
    bytes += o.mesh.faces.length * 8;
  }
  return bytes;
}
