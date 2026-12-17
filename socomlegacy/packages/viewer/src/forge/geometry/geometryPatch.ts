import { PROV_MAPS, setSrc, srcOf, type EditMesh, type ElementKind, type Face, type StyleSlot } from './editMesh';
import { pack, unpack, type SavedGeometry, type SavedWorld } from './geometryFile';
import { hullGeometryOf } from './hullGeometry';
import { applyMat, translation } from './ops';
import type { GeoObject, WorldGeometry } from './world';

/**
 * A disc map's geometry edits as a patch (the owner, 2026-11-27: "as long as we don't store disc map geometry in our own
 * files, we can only store patch data, new geometry"; a browser adaptation, FG.R2 -- the game has no editor). What a
 * project file and a build carry for a disc map's edited geometry, in place of the edited meshes (`./geometryFile`,
 * which holds them whole and stays this browser's own store): the edits against the map as the disc gives it
 * (`geometryOfMap`, read afresh from the player's own disc), and the geometry the person made. Read back over that same
 * map it gives the edited geometry again (`decodeGeometryPatch`), which the editor restores as it restores a saved one.
 *
 * What it holds, and never more:
 * - for the world's one mesh (every node's object shares it), the changes against the disc's own: a node moved, turned or
 *   scaled whole as its matrix; a point moved by hand as how far it moved; a corner's attribute changed as its new value;
 *   a face deleted as its index; a face changed as the fields that changed; a draw style made as how it differs from the
 *   style it was made from. Points, corners, faces and styles the disc numbers keep their number: an edit never
 *   renumbers the world's mesh (a deleted face's index stays, a new one is appended);
 * - the points, corners and faces the person made, whole -- a point that lands exactly on one of the disc's named by
 *   reference instead, so no value of the disc's is written even where a point was snapped onto it;
 * - each object of the person's (a primitive, an import, what they built), whole, by the same rule;
 * - on the collision layer, each object edited by hand against the disc's own for its node (`hullGeometryOf`), and each
 *   made there, whole;
 * - each object's settings (hidden, solid, its name, its matrix), the textures lent by name.
 * A face copied off the disc (`Face.disc`: a node copied, separated, pasted or merged) or an object copied off another
 * disc map (`GeoObject.from`) is refused by name (`GeometryPatchRefusal`): its points are the disc's own.
 *
 * The map it was made against is named by a fingerprint of the disc's mesh (`patchFingerprint`): read over another, it is
 * refused, never applied wrongly. The file is the geometry file's layout (`./geometryFile` `pack`) under its own magic.
 */
export const GEOMETRY_PATCH_VERSION = 1;
const PATCH_MAGIC = 0x50474c53;   // "SLGP", little-endian
/** A point within this of where a matrix puts it counts as put there (game units; floating-point error, no game value). */
const FIT_TOLERANCE = 1e-6;

export type GeometryPatchCode = 'DISC_COPY' | 'MISSING_MAP' | 'OTHER_MAP' | 'VERSION';
export class GeometryPatchRefusal extends Error {
  override readonly name = 'GeometryPatchRefusal';
  constructor(readonly code: GeometryPatchCode, message: string, readonly names: string[] = []) { super(message); }
}

/* ---------------- the base: the map as the disc gives it ---------------- */

interface BaseInfo {
  fingerprint: string;
  /** The collision layer's objects as the disc's map makes them (`hullGeometryOf`), by id. */
  hull: Map<string, GeoObject>;
  /** The disc's points (the world's, then the collision objects'), flat xyz, and each by its value. */
  points: number[];
  pointAt: Map<string, number>;
  /** The world's corners by their attributes (uv, colour, normal, centroid), read from `corners`. */
  cornerAt: Map<string, number>;
  corners: EditMesh | null;
  /** The world's draw styles: what a style made is written against (a mesh of its own's too). */
  styles: readonly StyleSlot[];
}
const infos = new WeakMap<WorldGeometry, BaseInfo>();

const keyOf = (a: ArrayLike<number>, at: number, n: number): string => {
  let s = '';
  for (let i = 0; i < n; i++) s += (i ? ',' : '') + a[at + i]!;
  return s;
};
const cornerKey = (m: EditMesh, c: number): string =>
  `${keyOf(m.cUv, c * 2, 2)}|${keyOf(m.cColor, c * 4, 4)}|${keyOf(m.cNormal, c * 3, 3)}|${keyOf(m.cCentroid, c * 3, 3)}`;

/** FNV-1a over the bytes, two seeds: a fingerprint, not a digest (a patch's own map is what it guards). */
function fingerprintOf(parts: readonly number[][]): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (const p of parts) {
    const bytes = new Uint8Array(Float64Array.from(p).buffer);
    for (let i = 0; i < bytes.length; i++) {
      a = Math.imul(a ^ bytes[i]!, 0x01000193) >>> 0;
      b = Math.imul(b ^ bytes[i]!, 0x01000193 ^ 0x2f) >>> 0;
    }
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

function infoOf(base: WorldGeometry): BaseInfo {
  let info = infos.get(base);
  if (info) return info;
  const o = base.original;
  const hullObjects = base.collision ? hullGeometryOf(base, null)?.objects ?? [] : [];
  const points = [...(o?.verts ?? [])];
  for (const h of hullObjects) points.push(...h.mesh.verts);
  const pointAt = new Map<string, number>();
  for (let i = points.length / 3 - 1; i >= 0; i--) pointAt.set(keyOf(points, i * 3, 3), i);
  const cornerAt = new Map<string, number>();
  if (o) for (let c = o.cVert.length - 1; c >= 0; c--) cornerAt.set(cornerKey(o, c), c);
  const fingerprint = fingerprintOf([
    o?.verts ?? [], [o?.cVert.length ?? 0, o?.faces.length ?? 0, o?.styles.length ?? 0, base.collision?.polys.length ?? 0, base.objects.length],
  ]);
  info = { fingerprint, hull: new Map(hullObjects.map((h) => [h.id, h])), points, pointAt, cornerAt, corners: o ?? null, styles: o?.styles ?? [] };
  infos.set(base, info);
  return info;
}

/** The fingerprint of the map a patch is made against (its disc's mesh). */
export const patchFingerprint = (base: WorldGeometry): string => infoOf(base).fingerprint;

/* ---------------- a mesh's patch ---------------- */

/** A face as the patch writes it: its fields, the ones the base's face shares left out where it has one. */
type FaceRecord = Partial<Record<keyof Face, unknown>>;
interface StyleRecord { from: number; set: Record<string, unknown>; unset: string[]; style?: { set: Record<string, unknown>; unset: string[] } }

interface MeshPatch {
  nv: number; nc: number; nf: number; ns: number;
  /** Points of the base's moved by a matrix (column-major 4x4), each group of them. */
  aff?: { m: number[]; v: number[] }[];
  /** Points moved otherwise, flat [index, dx, dy, dz]: from where the matrix (or the base) puts them. */
  off?: number[];
  /** Each point made, the disc's point it lands on (`BaseInfo.points`), or -1: then its xyz next in `lit`. */
  ref?: number[];
  lit?: number[];
  /** Corners of the base's changed: their index and the fields that changed. */
  cmod?: { i: number; v?: number; uv?: number[]; co?: number[]; n?: number[]; ce?: number[] }[];
  /** Each corner made: its point, then the disc's corner its attributes are (`BaseInfo.cornerAt`), or -1 and them in `clit`. */
  cv?: number[];
  cref?: number[];
  clit?: number[];
  /** Faces of the base's deleted; changed (the fields that changed, and those taken away); made, or copied (`$d`: how they differ from their source). */
  fdel?: number[];
  fmod?: { i: number; set: FaceRecord; unset: string[] }[];
  fnew?: (FaceRecord | { $d: { set: Record<string, unknown>; unset: string[] } })[];
  /** Styles of the base's changed, and styles made: each against the style it was made from. */
  smod?: (StyleRecord & { i: number })[];
  snew?: StyleRecord[];
  /**
   * Each element past the base's copied off a disc map: its source as `index * PROV_MAPS + slot` (`PatchHead.maps`), -1
   * for one made. Points, corners, faces and styles, in the order of `ref`, `cv`, `fnew` and `snew`.
   */
  vsrc?: number[]; csrc?: number[]; fsrc?: number[]; ssrc?: number[];
  /** A copy's placement (`Provenance.m`), kept for its next save. */
  pm?: number[];
}

const FACE_KEYS: readonly (keyof Face)[] = ['corners', 'style', 'normal', 'mapping', 'disp', 'group', 'surface', 'owner', 'disc'];
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** `cur`'s own fields `base` has otherwise (set) or lacks (unset). */
function diff(base: Record<string, unknown> | null, cur: Record<string, unknown>, skip: readonly string[] = []): { set: Record<string, unknown>; unset: string[] } {
  const set: Record<string, unknown> = {}, unset: string[] = [];
  for (const [k, v] of Object.entries(cur)) if (!skip.includes(k) && v !== undefined && (!base || !(k in base) || !same(base[k], v))) set[k] = v;
  if (base) for (const k of Object.keys(base)) if (!skip.includes(k) && base[k] !== undefined && (!(k in cur) || cur[k] === undefined)) unset.push(k);
  return { set, unset };
}
function undiff<T extends object>(base: T | null, d: { set: Record<string, unknown>; unset: readonly string[] }): T {
  const out = (base ? structuredClone(base) : {}) as Record<string, unknown>;
  for (const k of d.unset) delete out[k];
  for (const [k, v] of Object.entries(d.set)) out[k] = structuredClone(v);
  return out as T;
}

const faceRecord = (f: Face): FaceRecord => {
  const r: FaceRecord = {};
  for (const k of FACE_KEYS) if (f[k] !== undefined) r[k] = f[k];
  return r;
};

/** A style made, against the style of `pool` it was made from (its `base`, else one of the same texture, else the first). */
function styleRecord(s: StyleSlot, pool: readonly StyleSlot[], hint: number | undefined): StyleRecord {
  let from = hint !== undefined && hint < pool.length ? hint : pool.findIndex((p) => p.style.textureName === s.style.textureName);
  if (from < 0) from = pool.length ? 0 : -1;
  const b = from >= 0 ? pool[from]! : null;
  const top = diff(b as unknown as Record<string, unknown> | null, s as unknown as Record<string, unknown>, ['style']);
  const style = diff((b?.style ?? null) as Record<string, unknown> | null, s.style as unknown as Record<string, unknown>);
  return { from, ...top, style };
}
function styleOf(r: StyleRecord, pool: readonly StyleSlot[]): StyleSlot {
  const b = r.from >= 0 ? pool[r.from]! : null;
  const slot = undiff(b, { set: r.set, unset: r.unset }) as StyleSlot;
  slot.style = undiff(b?.style ?? null, r.style ?? { set: {}, unset: [] }) as StyleSlot['style'];
  return slot;
}

/**
 * The matrix a group of moved points shares, tried in turn: the one they are known to be moved by (a node's `moved`, a
 * copy's placement), a shift, a least-squares affine fit. One is kept where it puts at least half the points within
 * `FIT_TOLERANCE` (the rest, moved by hand since, are offsets from where it puts them); null: none does.
 */
function fitMatrix(base: readonly number[], cur: readonly number[], verts: readonly number[], known: readonly number[] | null): number[] | null {
  const fitting = (m: readonly number[]): number => verts.filter((v) => {
    const p = applyMat(m, [base[v * 3]!, base[v * 3 + 1]!, base[v * 3 + 2]!]);
    return Math.abs(p[0]! - cur[v * 3]!) < FIT_TOLERANCE && Math.abs(p[1]! - cur[v * 3 + 1]!) < FIT_TOLERANCE && Math.abs(p[2]! - cur[v * 3 + 2]!) < FIT_TOLERANCE;
  }).length;
  const enough = (m: readonly number[] | null): m is number[] => !!m && fitting(m) * 2 >= verts.length && fitting(m) > 0;
  if (enough(known)) return [...known];
  if (verts.length >= 2) {
    // The shift most of them share: the commonest of their own.
    const shifts = new Map<string, number[]>();
    for (const v of verts) {
      const d = [cur[v * 3]! - base[v * 3]!, cur[v * 3 + 1]! - base[v * 3 + 1]!, cur[v * 3 + 2]! - base[v * 3 + 2]!];
      const k = d.map((x) => Math.round(x / FIT_TOLERANCE)).join(',');
      if (!shifts.has(k)) shifts.set(k, d);
    }
    for (const d of shifts.values()) { const m = translation(d); if (enough(m)) return m; }
  }
  if (verts.length >= 4) {
    const m = affineFit(base, cur, verts);
    if (m && enough(m)) return m;
  }
  return null;
}

/** The affine map (column-major 4x4) taking `base`'s points to `cur`'s at least squares, or null when they are flat. */
function affineFit(base: readonly number[], cur: readonly number[], verts: readonly number[]): number[] | null {
  // Normal equations: (X^T X) a = X^T y, X a row [x y z 1] each point, one solve for each output axis.
  const A = Array.from({ length: 4 }, () => new Array<number>(4).fill(0));
  const B = Array.from({ length: 4 }, () => new Array<number>(3).fill(0));
  for (const v of verts) {
    const x = [base[v * 3]!, base[v * 3 + 1]!, base[v * 3 + 2]!, 1];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) A[r]![c]! += x[r]! * x[c]!;
      for (let k = 0; k < 3; k++) B[r]![k]! += x[r]! * cur[v * 3 + k]!;
    }
  }
  const scale = Math.max(...A.map((r) => Math.max(...r.map(Math.abs))), 1);
  for (let col = 0; col < 4; col++) {
    let piv = col;
    for (let r = col + 1; r < 4; r++) if (Math.abs(A[r]![col]!) > Math.abs(A[piv]![col]!)) piv = r;
    if (Math.abs(A[piv]![col]!) < scale * 1e-12) return null;
    [A[col], A[piv]] = [A[piv]!, A[col]!];
    [B[col], B[piv]] = [B[piv]!, B[col]!];
    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const f = A[r]![col]! / A[col]![col]!;
      for (let c = col; c < 4; c++) A[r]![c]! -= f * A[col]![c]!;
      for (let k = 0; k < 3; k++) B[r]![k]! -= f * B[col]![k]!;
    }
  }
  const a = B.map((row, r) => row.map((x) => x / A[r]![r]!));   // a[r][k]: input r's weight on output k
  return [a[0]![0]!, a[0]![1]!, a[0]![2]!, 0, a[1]![0]!, a[1]![1]!, a[1]![2]!, 0, a[2]![0]!, a[2]![1]!, a[2]![2]!, 0, a[3]![0]!, a[3]![1]!, a[3]![2]!, 1];
}

/**
 * The maps a patch's copies name, by slot (`MeshPatch` codes: `index * PROV_MAPS + slot`): each map's world as its disc
 * gives it (`WorldGeometry.original`), the base's among them. `missing`: maps a copy names that were not given.
 */
interface Ctx { info: BaseInfo; srcs: ReadonlyMap<string, EditMesh>; slots: string[]; missing: Set<string> }
const slotOf = (ctx: Ctx, map: string): number => {
  let i = ctx.slots.indexOf(map);
  if (i < 0) { i = ctx.slots.length; ctx.slots.push(map); }
  return i;
};
/** Element `i`'s source in `cur` where the map it names is given and holds that element; else null (a missing one noted). */
function sourceOf(ctx: Ctx, cur: EditMesh, k: ElementKind, i: number): { code: number; mesh: EditMesh; index: number } | null {
  const s = srcOf(cur, k, i);
  if (!s) return null;
  const mesh = ctx.srcs.get(s.map);
  if (!mesh) { ctx.missing.add(s.map); return null; }
  const n = k === 'v' ? mesh.verts.length / 3 : k === 'c' ? mesh.cVert.length : k === 'f' ? mesh.faces.length : mesh.styles.length;
  if (s.index >= n || (k === 'f' && !mesh.faces[s.index])) return null;
  return { code: s.index * PROV_MAPS + slotOf(ctx, s.map), mesh, index: s.index };
}
const atCode = (ctx: Ctx, code: number): { map: string; mesh: EditMesh; index: number } => {
  const map = ctx.slots[code % PROV_MAPS]!;
  return { map, mesh: ctx.srcs.get(map)!, index: Math.floor(code / PROV_MAPS) };
};
const cornerAttrsOf = (m: EditMesh, c: number): number[] => [...m.cUv.slice(c * 2, c * 2 + 2), ...m.cColor.slice(c * 4, c * 4 + 4), ...m.cNormal.slice(c * 3, c * 3 + 3), ...m.cCentroid.slice(c * 3, c * 3 + 3)];

/**
 * `cur` as a patch against `base` (null: no base, every element made or copied). `moved`: each face group's node matrix
 * (`GeoObject.moved`), the world's mesh's; the groups' points tried against it first. An element copied off a disc map
 * (`srcOf`) is written as its source and how it differs from it -- its points by its placement (`prov.m`) or a fit,
 * offsets past that -- never its values.
 */
function encodeMesh(cur: EditMesh, base: EditMesh | null, ctx: Ctx, moved: ReadonlyMap<number, readonly number[]> = new Map()): MeshPatch {
  const { info } = ctx;
  const nv = cur.verts.length / 3, nb = base ? base.verts.length / 3 : 0;
  const p: MeshPatch = { nv, nc: cur.cVert.length, nf: cur.faces.length, ns: cur.styles.length, ...(cur.prov?.m ? { pm: [...cur.prov.m] } : {}) };
  // Points of the base's: those changed, grouped by their face group (a node), each group's matrix where one fits.
  const groupOf = new Int32Array(nv).fill(-2147483648);
  for (const f of cur.faces) if (f) for (const c of f.corners) { const v = cur.cVert[c]!; if (groupOf[v] === -2147483648) groupOf[v] = f.group ?? -1; }
  const changed = new Map<number, number[]>();
  for (let v = 0; v < Math.min(nv, nb); v++) {
    if (cur.verts[v * 3] === base!.verts[v * 3] && cur.verts[v * 3 + 1] === base!.verts[v * 3 + 1] && cur.verts[v * 3 + 2] === base!.verts[v * 3 + 2]) continue;
    const g = groupOf[v]!;
    (changed.get(g) ?? changed.set(g, []).get(g)!).push(v);
  }
  // Where each point stands before its offset: the base's (or its source's), by its matrix where it has one.
  const from = new Array<number>(nv * 3).fill(0);
  if (base) for (let i = 0; i < Math.min(nv, nb) * 3; i++) from[i] = base.verts[i]!;
  const matOf = new Map<number, number[]>();                      // a point's matrix, for its corners' centroids
  const aff: NonNullable<MeshPatch['aff']> = [], off: number[] = [];
  const place = (verts: readonly number[], known: readonly number[] | null): void => {
    const m = fitMatrix(from, cur.verts, verts, known);
    if (m) aff.push({ m, v: [...verts] });
    for (const v of verts) {
      const q = m ? applyMat(m, [from[v * 3]!, from[v * 3 + 1]!, from[v * 3 + 2]!]) : [from[v * 3]!, from[v * 3 + 1]!, from[v * 3 + 2]!];
      if (m) matOf.set(v, m);
      const d = [cur.verts[v * 3]! - q[0]!, cur.verts[v * 3 + 1]! - q[1]!, cur.verts[v * 3 + 2]! - q[2]!];
      if (d.some((x) => Math.abs(x) > (m ? FIT_TOLERANCE : 0))) off.push(v, d[0]!, d[1]!, d[2]!);
    }
  };
  for (const [g, verts] of changed) place(verts, moved.get(g) ?? null);
  // Points past the base's: copied off a disc map (by their source), on a disc point (by reference), or the person's own.
  if (nv > nb) {
    const ref: number[] = [], lit: number[] = [], vsrc: number[] = [];
    const bySource = new Map<number, number[]>();               // a slot's copied points, placed together
    for (let v = nb; v < nv; v++) {
      const s = sourceOf(ctx, cur, 'v', v);
      if (s) {
        vsrc.push(s.code); ref.push(-2);
        for (let k = 0; k < 3; k++) from[v * 3 + k] = s.mesh.verts[s.index * 3 + k]!;
        const slot = s.code % PROV_MAPS;
        (bySource.get(slot) ?? bySource.set(slot, []).get(slot)!).push(v);
        continue;
      }
      vsrc.push(-1);
      const at = info.pointAt.get(keyOf(cur.verts, v * 3, 3));
      ref.push(at ?? -1);
      if (at === undefined) lit.push(cur.verts[v * 3]!, cur.verts[v * 3 + 1]!, cur.verts[v * 3 + 2]!);
    }
    for (const verts of bySource.values()) place(verts, cur.prov?.m ?? null);
    p.ref = ref;
    if (lit.length) p.lit = lit;
    if (vsrc.some((x) => x >= 0)) p.vsrc = vsrc;
  }
  if (aff.length) p.aff = aff;
  if (off.length) p.off = off;
  // Corners: the base's (or a copied one's source's) changed, field by field -- a moved point's centroid by its
  // matrix -- and those made, by reference or whole.
  const ncb = base ? base.cVert.length : 0;
  const cmod: NonNullable<MeshPatch['cmod']> = [];
  const compare = (c: number, was: number[], wasVert: number | null): void => {
    const r: NonNullable<MeshPatch['cmod']>[number] = { i: c };
    if (wasVert !== null && cur.cVert[c] !== wasVert) r.v = cur.cVert[c]!;
    const now = cornerAttrsOf(cur, c);
    const field = (at: number, n: number): number[] | undefined => {
      for (let k = 0; k < n; k++) if (now[at + k] !== was[at + k]) return now.slice(at, at + n);
      return undefined;
    };
    const uv = field(0, 2); if (uv) r.uv = uv;
    const co = field(2, 4); if (co) r.co = co;
    const n = field(6, 3); if (n) r.n = n;
    const m = matOf.get(cur.cVert[c]!);
    const want = m ? applyMat(m, was.slice(9, 12)) : was.slice(9, 12);
    if ([0, 1, 2].some((k) => Math.abs(now[9 + k]! - want[k]!) > (m ? FIT_TOLERANCE : 0))) r.ce = now.slice(9, 12).map((x, k) => x - want[k]!);
    if (Object.keys(r).length > 1) cmod.push(r);
  };
  for (let c = 0; c < Math.min(p.nc, ncb); c++) compare(c, cornerAttrsOf(base!, c), base!.cVert[c]!);
  const cornerOfSource = new Map<number, number>();               // a source corner's code -> its corner here
  if (p.nc > ncb) {
    const cv: number[] = [], cref: number[] = [], clit: number[] = [], csrc: number[] = [];
    for (let c = ncb; c < p.nc; c++) {
      cv.push(cur.cVert[c]!);
      const s = sourceOf(ctx, cur, 'c', c);
      if (s) {
        csrc.push(s.code); cref.push(-2);
        cornerOfSource.set(s.code, c);
        compare(c, cornerAttrsOf(s.mesh, s.index), null);
        continue;
      }
      csrc.push(-1);
      const at = info.cornerAt.get(cornerKey(cur, c));
      cref.push(at ?? -1);
      if (at === undefined) clit.push(...cornerAttrsOf(cur, c));
    }
    p.cv = cv; p.cref = cref;
    if (clit.length) p.clit = clit;
    if (csrc.some((x) => x >= 0)) p.csrc = csrc;
  }
  if (cmod.length) p.cmod = cmod;
  // Faces: deleted, changed (their fields), made (whole) or copied (how they differ from their source).
  const nfb = base ? base.faces.length : 0;
  const fdel: number[] = [], fmod: NonNullable<MeshPatch['fmod']> = [], fnew: NonNullable<MeshPatch['fnew']> = [], fsrc: number[] = [];
  for (let f = 0; f < p.nf; f++) {
    const a = cur.faces[f] ?? null;
    if (f >= nfb) {
      const s = a ? sourceOf(ctx, cur, 'f', f) : null;
      if (s && a) {
        fsrc.push(s.code);
        fnew.push({ $d: diff(sourceFace(s.mesh, s.index, s.code % PROV_MAPS, cornerOfSource) as Record<string, unknown>, faceRecord(a) as Record<string, unknown>) });
      } else { fsrc.push(-1); fnew.push(a ? faceRecord(a) : { corners: null }); }
      continue;
    }
    const b = base!.faces[f] ?? null;
    if (!a) { if (b) fdel.push(f); continue; }
    const d = diff(b ? faceRecord(b) as Record<string, unknown> : null, faceRecord(a) as Record<string, unknown>);
    if (!b || Object.keys(d.set).length || d.unset.length) fmod.push({ i: f, ...d, ...(b ? {} : { unset: ['$whole'] }) });
  }
  if (fdel.length) p.fdel = fdel;
  if (fmod.length) p.fmod = fmod;
  if (fnew.length) p.fnew = fnew;
  if (fsrc.some((x) => x >= 0)) p.fsrc = fsrc;
  // Styles: the base's changed; those made, against the style they were made from (a copied one's source's, else the
  // disc's world's).
  const pool = base?.styles ?? [];
  const smod: NonNullable<MeshPatch['smod']> = [];
  for (let s = 0; s < Math.min(p.ns, pool.length); s++) {
    if (same(cur.styles[s], pool[s])) continue;
    smod.push({ i: s, ...styleRecord(cur.styles[s]!, pool, s) });
  }
  if (smod.length) p.smod = smod;
  if (p.ns > pool.length) {
    const ssrc: number[] = [];
    p.snew = cur.styles.slice(pool.length).map((st, k) => {
      const s = sourceOf(ctx, cur, 's', pool.length + k);
      ssrc.push(s ? s.code : -1);
      return s ? styleRecord(st, [s.mesh.styles[s.index]!], 0) : styleRecord(st, pool.length ? pool : info.styles, st.base);
    });
    if (ssrc.some((x) => x >= 0)) p.ssrc = ssrc;
  }
  return p;
}

/** A source face as a copy of it would stand: its corners those here copied from its corners (where every one is). */
function sourceFace(src: EditMesh, f: number, slot: number, cornerOfSource: ReadonlyMap<number, number>): FaceRecord {
  const r = faceRecord(src.faces[f]!);
  const corners = src.faces[f]!.corners.map((c) => cornerOfSource.get(c * PROV_MAPS + slot));
  if (corners.every((c) => c !== undefined)) r.corners = corners; else delete r.corners;
  return r;
}

function decodeMesh(p: MeshPatch, base: EditMesh | null, ctx: Ctx): EditMesh {
  const { info } = ctx;
  const nb = base ? base.verts.length / 3 : 0;
  const verts = base ? base.verts.slice(0, Math.min(p.nv, nb) * 3) : [];
  // Points past the base's: copied (their source's), on a disc point, or their own.
  let li = 0;
  (p.ref ?? []).forEach((r, k) => {
    const code = p.vsrc?.[k] ?? -1;
    if (code >= 0) { const s = atCode(ctx, code); verts.push(s.mesh.verts[s.index * 3]!, s.mesh.verts[s.index * 3 + 1]!, s.mesh.verts[s.index * 3 + 2]!); }
    else if (r >= 0) verts.push(info.points[r * 3]!, info.points[r * 3 + 1]!, info.points[r * 3 + 2]!);
    else { verts.push(p.lit![li]!, p.lit![li + 1]!, p.lit![li + 2]!); li += 3; }
  });
  const from = [...verts];
  const matOf = new Map<number, number[]>();
  for (const a of p.aff ?? []) for (const v of a.v) {
    const q = applyMat(a.m, [from[v * 3]!, from[v * 3 + 1]!, from[v * 3 + 2]!]);
    verts[v * 3] = q[0]!; verts[v * 3 + 1] = q[1]!; verts[v * 3 + 2] = q[2]!;
    matOf.set(v, a.m);
  }
  const off = p.off ?? [];
  for (let i = 0; i < off.length; i += 4) { const v = off[i]!; for (let k = 0; k < 3; k++) verts[v * 3 + k] = verts[v * 3 + k]! + off[i + 1 + k]!; }
  // Corners: the base's, then those past it -- copied (their source's), by reference, or whole; a copied or base corner's
  // centroid carried by its point's matrix; then the changes.
  const ncb = base ? Math.min(p.nc, base.cVert.length) : 0;
  const m: EditMesh = {
    verts, cVert: base ? base.cVert.slice(0, ncb) : [], cUv: base ? base.cUv.slice(0, ncb * 2) : [], cColor: base ? base.cColor.slice(0, ncb * 4) : [],
    cNormal: base ? base.cNormal.slice(0, ncb * 3) : [], cCentroid: base ? base.cCentroid.slice(0, ncb * 3) : [], faces: [], styles: [],
    ...(base?.origin ? { origin: { ...base.origin } } : {}),
  };
  const carried = new Set<number>();
  for (let c = 0; c < ncb; c++) carried.add(c);
  let ci = 0;
  const cornerOfSource = new Map<number, number>();
  (p.cv ?? []).forEach((v, k) => {
    const c = m.cVert.length;
    m.cVert.push(v);
    const code = p.csrc?.[k] ?? -1, r = p.cref![k]!;
    const a = code >= 0 ? (() => { const s = atCode(ctx, code); cornerOfSource.set(code, c); carried.add(c); return cornerAttrsOf(s.mesh, s.index); })()
      : r >= 0 && info.corners ? cornerAttrsOf(info.corners, r)
        : (() => { const x = p.clit!.slice(ci, ci + 12); ci += 12; return x; })();
    m.cUv.push(a[0]!, a[1]!); m.cColor.push(a[2]!, a[3]!, a[4]!, a[5]!); m.cNormal.push(a[6]!, a[7]!, a[8]!); m.cCentroid.push(a[9]!, a[10]!, a[11]!);
  });
  for (const c of carried) {
    const mat = matOf.get(m.cVert[c]!);
    if (!mat) continue;
    const q = applyMat(mat, [m.cCentroid[c * 3]!, m.cCentroid[c * 3 + 1]!, m.cCentroid[c * 3 + 2]!]);
    m.cCentroid[c * 3] = q[0]!; m.cCentroid[c * 3 + 1] = q[1]!; m.cCentroid[c * 3 + 2] = q[2]!;
  }
  for (const r of p.cmod ?? []) {
    const c = r.i;
    if (r.v !== undefined) m.cVert[c] = r.v;
    if (r.uv) m.cUv.splice(c * 2, 2, ...r.uv);
    if (r.co) m.cColor.splice(c * 4, 4, ...r.co);
    if (r.n) m.cNormal.splice(c * 3, 3, ...r.n);
    if (r.ce) for (let k = 0; k < 3; k++) m.cCentroid[c * 3 + k] = m.cCentroid[c * 3 + k]! + r.ce[k]!;
  }
  // Faces.
  const nfb = base ? Math.min(p.nf, base.faces.length) : 0;
  for (let f = 0; f < nfb; f++) m.faces.push(base!.faces[f] ? structuredClone(base!.faces[f]!) : null);
  for (const f of p.fdel ?? []) m.faces[f] = null;
  for (const r of p.fmod ?? []) {
    const whole = r.unset.includes('$whole');
    m.faces[r.i] = undiff(whole ? null : m.faces[r.i] ?? null, { set: r.set, unset: r.unset.filter((k) => k !== '$whole') }) as Face;
  }
  (p.fnew ?? []).forEach((r, k) => {
    const code = p.fsrc?.[k] ?? -1;
    if (code >= 0 && '$d' in r) {
      const s = atCode(ctx, code);
      m.faces.push(undiff(sourceFace(s.mesh, s.index, code % PROV_MAPS, cornerOfSource), r.$d as { set: Record<string, unknown>; unset: string[] }) as Face);
    } else m.faces.push((r as FaceRecord).corners === null ? null : undiff(null, { set: r as Record<string, unknown>, unset: [] }) as Face);
  });
  for (const f of m.faces) if (f && f.normal === undefined) f.normal = null;
  // Styles.
  const pool = base?.styles ?? [];
  m.styles = pool.slice(0, Math.min(p.ns, pool.length)).map((s) => structuredClone(s));
  for (const r of p.smod ?? []) m.styles[r.i] = styleOf(r, pool);
  (p.snew ?? []).forEach((r, k) => {
    const code = p.ssrc?.[k] ?? -1;
    if (code >= 0) { const s = atCode(ctx, code); m.styles.push(styleOf(r, [s.mesh.styles[s.index]!])); }
    else m.styles.push(styleOf(r, pool.length ? pool : info.styles));
  });
  // Where its copied elements came from, and the copy's placement, kept: a later save writes them by reference again.
  const keep = (k: ElementKind, codes: readonly number[] | undefined, first: number): void => {
    codes?.forEach((code, i) => { if (code >= 0) { const s = atCode(ctx, code); setSrc(m, k, first + i, { map: s.map, index: s.index }); } });
  };
  keep('v', p.vsrc, nb); keep('c', p.csrc, ncb); keep('f', p.fsrc, nfb); keep('s', p.ssrc, Math.min(p.ns, pool.length));
  if (p.pm) (m.prov ??= { maps: [], v: [], c: [], f: [], s: [] }).m = [...p.pm];
  return m;
}

/* ---------------- the whole geometry ---------------- */

type ObjectRecord =
  | { w: string; set: Record<string, unknown>; unset: string[] }                       // a node of the map's world
  | { o: Record<string, unknown>; mesh: number; against?: string };                    // an object of its own (on the collision layer: against the disc's for its node)
interface WorldRecord { objects: ObjectRecord[]; original: boolean; collision: boolean; clearedNodes?: number[]; clearedSolids?: string[] }
interface PatchHead {
  v: number; map: string; world: MeshPatch | null; meshes: MeshPatch[]; geo: WorldRecord; hull: WorldRecord | null; lent: string[];
  /** The maps its copies name, by slot, each with its fingerprint (the base's among them when copied from). */
  maps?: { map: string; fp: string }[];
}

/** An object's fields beside its mesh. */
const propsOf = (o: GeoObject): Record<string, unknown> => { const { mesh: _m, ...rest } = o; return rest as Record<string, unknown>; };

/** The maps a patch's copies came off, each a disc map's world (`geometryOfMap`) the reader is given (`others`). */
const sourcesOf = (base: WorldGeometry, others: ReadonlyMap<string, WorldGeometry>): Map<string, WorldGeometry> => {
  const out = new Map<string, WorldGeometry>();
  const stem = base.original?.origin?.map;
  if (stem) out.set(stem, base);
  for (const [k, g] of others) if (g.original) out.set(k, g);
  return out;
};

/**
 * `saved` (the editor's geometry, `GeometryEditor.savedGeometry`) as a patch against `base` (`geometryOfMap` of the same
 * disc map, untouched), each copy of a disc map's geometry written against that map (`others`, by map, the base's own
 * besides). Throws `GeometryPatchRefusal`: `DISC_COPY` naming each object holding faces of the disc's whose source is
 * not known (a copy made before sources were kept); `MISSING_MAP` naming a map a copy came off that was not given.
 */
export function encodeGeometryPatch(saved: SavedGeometry, base: WorldGeometry, others: ReadonlyMap<string, WorldGeometry> = new Map()): Uint8Array {
  const info = infoOf(base);
  const geos = sourcesOf(base, others);
  const ctx: Ctx = { info, srcs: new Map([...geos].map(([k, g]) => [k, g.original!])), slots: [], missing: new Set() };
  const copies = new Set<string>();
  const check = (o: GeoObject, from: number): void => {
    for (let f = from; f < o.mesh.faces.length; f++) if (o.mesh.faces[f]?.disc && !srcOf(o.mesh, 'f', f)) { copies.add(o.name); return; }
  };
  const worldMesh = saved.geo.objects.find((o) => o.kind === 'world')?.mesh ?? null;
  const baseFaces = base.original?.faces.length ?? 0;
  for (const o of saved.geo.objects) check(o, o.mesh === worldMesh ? baseFaces : 0);
  for (const o of saved.hull?.objects ?? []) check(o, 0);
  if (copies.size) {
    const names = [...copies];
    throw new GeometryPatchRefusal('DISC_COPY', `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} ${names.length === 1 ? 'is a copy' : 'are copies'} of the disc's geometry made before Forge kept where copies come from, which a project file never carries`, names);
  }
  const meshes: MeshPatch[] = [];
  // The world's mesh: each node's matrix tried for its group's points.
  const moved = new Map<number, number[]>();
  for (const o of saved.geo.objects) if (o.mesh === worldMesh && o.group !== undefined && o.moved) moved.set(o.group, o.moved);
  const world = worldMesh && base.original ? encodeMesh(worldMesh, base.original, ctx, moved) : null;
  const baseObjects = new Map(base.objects.map((o) => [o.id, o]));
  const geo: WorldRecord = {
    objects: saved.geo.objects.map((o): ObjectRecord => {
      const b = o.mesh === worldMesh ? baseObjects.get(o.id) : undefined;
      if (b) return { w: o.id, ...diff(propsOf(b), propsOf(o)) };
      meshes.push(encodeMesh(o.mesh, null, ctx));
      return { o: propsOf(o), mesh: meshes.length - 1 };
    }),
    original: !!saved.geo.original, collision: !!saved.geo.collision,
    ...(saved.geo.clearedNodes ? { clearedNodes: saved.geo.clearedNodes } : {}), ...(saved.geo.clearedSolids ? { clearedSolids: saved.geo.clearedSolids } : {}),
  };
  // The collision layer: what Build keeps of it (an object edited by hand, one made there); the rest Build makes again.
  const hull: WorldRecord | null = saved.hull ? {
    objects: saved.hull.objects.filter((o) => o.manual || (o.hullNode === undefined && o.hullOf === undefined)).map((o): ObjectRecord => {
      const against = info.hull.get(o.id);
      meshes.push(encodeMesh(o.mesh, against?.mesh ?? null, ctx));
      return { o: propsOf(o), mesh: meshes.length - 1, ...(against ? { against: o.id } : {}) };
    }),
    original: !!saved.hull.original, collision: !!saved.hull.collision,
    ...(saved.hull.clearedNodes ? { clearedNodes: saved.hull.clearedNodes } : {}), ...(saved.hull.clearedSolids ? { clearedSolids: saved.hull.clearedSolids } : {}),
  } : null;
  if (ctx.missing.size) {
    const names = [...ctx.missing].sort();
    throw new GeometryPatchRefusal('MISSING_MAP', `the copies of ${names.join(', ')}'s geometry need ${names.length === 1 ? 'that map' : 'those maps'} read from the disc to be written`, names);
  }
  const maps = ctx.slots.map((map) => ({ map, fp: infoOf(geos.get(map)!).fingerprint }));
  const head: PatchHead = { v: GEOMETRY_PATCH_VERSION, map: info.fingerprint, world, meshes, geo, hull, lent: [...saved.lent], ...(maps.length ? { maps } : {}) };
  return pack(head, PATCH_MAGIC, GEOMETRY_PATCH_VERSION);
}

/** The disc maps a patch's copies came off (besides its base): what its reader loads first (`decodeGeometryPatch`'s `others`). */
export function patchSourceMaps(bytes: Uint8Array): string[] {
  const head = unpack(bytes, PATCH_MAGIC) as PatchHead;
  return (head.maps ?? []).map((m) => m.map);
}

/**
 * A patch read back over `base` (the same disc map as it encoded against, read afresh) and the maps its copies came off
 * (`others`: `patchSourceMaps`): the saved geometry the editor restores (`GeometryEditor.restoreSaved`). Throws
 * `GeometryPatchRefusal`: `OTHER_MAP` made against another map (or another disc's), `MISSING_MAP` a copy's map not given
 * or not the disc's it was made from, `VERSION` a patch this build cannot read.
 */
export function decodeGeometryPatch(bytes: Uint8Array, base: WorldGeometry, others: ReadonlyMap<string, WorldGeometry> = new Map()): { geo: SavedWorld; hull: SavedWorld | null; lent: string[] } {
  const head = unpack(bytes, PATCH_MAGIC) as PatchHead;
  if (head.v !== GEOMETRY_PATCH_VERSION) throw new GeometryPatchRefusal('VERSION', `a geometry patch of version ${head.v}, which this build cannot read`);
  const info = infoOf(base);
  if (head.map !== info.fingerprint) throw new GeometryPatchRefusal('OTHER_MAP', 'the geometry edits were made on another map (or another disc’s copy of it), so they are not applied');
  const geos = sourcesOf(base, others);
  const wrong = (head.maps ?? []).filter((m) => !geos.has(m.map) || infoOf(geos.get(m.map)!).fingerprint !== m.fp).map((m) => m.map);
  if (wrong.length) throw new GeometryPatchRefusal('MISSING_MAP', `the geometry edits copy ${wrong.join(', ')}'s geometry, and ${wrong.length === 1 ? 'that map was' : 'those maps were'} not read from this disc`, wrong);
  const ctx: Ctx = { info, srcs: new Map([...geos].map(([k, g]) => [k, g.original!])), slots: (head.maps ?? []).map((m) => m.map), missing: new Set() };
  const world = head.world && base.original ? decodeMesh(head.world, base.original, ctx) : null;
  const baseObjects = new Map(base.objects.map((o) => [o.id, o]));
  const meshes = new Map<number, EditMesh>();
  const objectOf = (r: ObjectRecord, hullLayer: boolean): GeoObject => {
    if ('w' in r) {
      const b = baseObjects.get(r.w);
      if (!b || !world) throw new GeometryPatchRefusal('OTHER_MAP', `the geometry edits name a part of the map (${r.w}) this map does not have`);
      return { ...undiff(propsOf(b), r), mesh: world } as GeoObject;
    }
    const against = r.against && hullLayer ? info.hull.get(r.against)?.mesh ?? null : null;
    let mesh = meshes.get(r.mesh);
    if (!mesh) { mesh = decodeMesh(head.meshes[r.mesh]!, against, ctx); meshes.set(r.mesh, mesh); }
    return { ...structuredClone(r.o), mesh } as GeoObject;
  };
  const savedWorld = (w: WorldRecord, hullLayer: boolean): SavedWorld => ({
    objects: w.objects.map((r) => objectOf(r, hullLayer)), original: w.original, collision: w.collision,
    ...(w.clearedNodes ? { clearedNodes: w.clearedNodes } : {}), ...(w.clearedSolids ? { clearedSolids: w.clearedSolids } : {}),
  });
  return { geo: savedWorld(head.geo, false), hull: head.hull ? savedWorld(head.hull, true) : null, lent: head.lent ?? [] };
}

/** Every number a patch holds, its header's and its chunks' (the test that no value of the disc's is in one). */
export function geometryPatchNumbers(bytes: Uint8Array): number[] {
  const out: number[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'number') out.push(v);
    else if (ArrayBuffer.isView(v)) out.push(...Array.from(v as unknown as ArrayLike<number>));
    else if (Array.isArray(v)) for (const x of v) walk(x);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  walk(unpack(bytes, PATCH_MAGIC));
  return out;
}

/** A disc map's geometry patch as a built pack names it (`../build/compile` `buildDiscMap`): `geometry/<MAP>.patch`. */
export const discPatchMember = (archive: string): string => `geometry/${archive.toUpperCase()}.patch`;

/** Whether `bytes` are a geometry patch (its magic), not a geometry file. */
export const isGeometryPatch = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= 4 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === PATCH_MAGIC;
