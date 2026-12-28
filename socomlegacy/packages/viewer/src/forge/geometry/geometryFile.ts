import { inflateBounded as inflateSliced } from '../../png';
import { DISPLACEMENT_POWERS } from './displacement';
import { cutWork, facePoints, type EditMesh, type Face } from './editMesh';
import { countedText, pastTextBounds, type TextBounds } from './textBounds';
import type { GeoObject, WorldGeometry } from './world';

/**
 * The edited geometry as a file (the Forge geometry audit's bug 1, the Forge's owner (crispy, OT.R112), 2026-11-16: "Edits aren't saved"; a browser
 * adaptation, FG.R2 -- the game has no editor): what `../geometryStore` keeps for a layout (`Layout.geometry`), as
 * A level editor keeps a map's mesh edits in its `.vmap`. Only what an edit can change is written -- the drawn layer's objects
 * and meshes, the collision layer's when it was edited, the textures lent from other maps -- never what the disc gives
 * back as it was read (the hull as read, the world's original mesh, the owners' nodes): `GeometryEditor.restoreSaved`
 * takes those from the base as it opens it, so a file is small and the disc stays the one source of the disc's data.
 *
 * The layout: a header (JSON) naming each mesh once (a node's object shares the world's one mesh), each object by its
 * mesh's index, and every typed or long number array as a binary chunk after it (Float64 for numbers, so an untouched
 * value reads back exactly). Then the whole is gzipped (`CompressionStream`, where the browser has it).
 */
export interface SavedGeometry {
  /** The drawn layer as edited. */
  geo: WorldGeometry;
  /** The collision layer as edited, or null when it was never opened for editing (Build makes it from `geo`). */
  hull: WorldGeometry | null;
  /** The textures lent from other maps the faces wear (`texture.<map>.<name>` asset ids: `../page` `lendTexture`). */
  lent: string[];
}

/** A saved world geometry, less what the base gives back (`restoreSaved` fills them from the base as opened). */
export interface SavedWorld {
  objects: GeoObject[];
  /** It had the world's mesh as read (`WorldGeometry.original`): the restore puts the base's back. */
  original: boolean;
  /** It had the hull as read (`WorldGeometry.collision`): the restore puts the base's back. */
  collision: boolean;
  clearedNodes?: number[];
  clearedSolids?: string[];
}

export const GEOMETRY_FILE_VERSION = 1;
const MAGIC = 0x45474c53;   // "SLGE", little-endian
/** A number array this long or longer goes to a chunk (shorter ones stay in the header's JSON). */
const CHUNK_MIN = 32;
const NO_GROUP = -2147483648;

type Chunked = { $c: number; t: 'f64' | 'f32' | 'i32' | 'u32' | 'u16' | 'u8' | 'i16' | 'i8'; n?: 'array' };
const TYPED: Record<Chunked['t'], { new (b: ArrayBuffer, o: number, l: number): ArrayLike<number> & { buffer: ArrayBufferLike }; BYTES_PER_ELEMENT: number }> = {
  f64: Float64Array, f32: Float32Array, i32: Int32Array, u32: Uint32Array, u16: Uint16Array, u8: Uint8Array, i16: Int16Array, i8: Int8Array,
} as never;
const typeOf = (v: ArrayBufferView): Chunked['t'] | null =>
  v instanceof Float64Array ? 'f64' : v instanceof Float32Array ? 'f32' : v instanceof Int32Array ? 'i32' : v instanceof Uint32Array ? 'u32'
    : v instanceof Uint16Array ? 'u16' : v instanceof Uint8Array ? 'u8' : v instanceof Int16Array ? 'i16' : v instanceof Int8Array ? 'i8' : null;

/** A mesh's faces as flat arrays (one per field), so a hundred thousand faces are a few chunks, not as many objects. */
interface FaceTable {
  /** Each face's corner count, -1 for a deleted face (its index kept: a face's name). */
  counts: number[];
  corners: number[];
  style: number[];
  /** `Face.group`, `NO_GROUP` when absent. */
  group: number[];
  /**
   * Bits: 1 normal, 2 mapping, 4 surface, 8 owner. The owner's value is the face's `owner` (0 or more), or for a piece
   * cut from a read face its `origin`, written as `-2 - origin` (so -2 or less; -1 is never written). No new bit and
   * no new list: a file with no cut piece is byte for byte what it was, and a build from before `Face.origin` reads
   * such a value as an owner that is none (`./hullGeometry` `editable`: below 0), so its Build files the piece under an
   * owner of its own -- exactly what this build does with it.
   */
  flags: number[];
  normals: number[];
  mappings: number[];
  surfaces: number[];
  owners: number[];
  /** The rare displaced faces, by index. */
  disp: [number, Face['disp']][];
}

/** A piece's origin `n` is written in the owners' list as `ORIGIN_BASE - n` (`FaceTable.flags`). */
const ORIGIN_BASE = -2;

function faceTable(faces: readonly (Face | null)[]): FaceTable {
  const t: FaceTable = { counts: [], corners: [], style: [], group: [], flags: [], normals: [], mappings: [], surfaces: [], owners: [], disp: [] };
  faces.forEach((f, i) => {
    if (!f) { t.counts.push(-1); return; }
    t.counts.push(f.corners.length);
    t.corners.push(...f.corners);
    t.style.push(f.style);
    t.group.push(f.group ?? NO_GROUP);
    let flags = 0;
    if (f.normal) { flags |= 1; t.normals.push(...f.normal); }
    if (f.mapping) { const m = f.mapping; flags |= 2; t.mappings.push(...m.u, ...m.v, m.scaleU, m.scaleV, m.shiftU, m.shiftV); }
    if (f.surface) { flags |= 4; t.surfaces.push(...f.surface); }
    if (f.owner !== undefined) { flags |= 8; t.owners.push(f.owner); }
    else if (f.origin !== undefined) { flags |= 8; t.owners.push(ORIGIN_BASE - f.origin); }
    t.flags.push(flags);
    if (f.disp) t.disp.push([i, f.disp]);
  });
  return t;
}

function facesOf(t: FaceTable, dropped: { displacements: number } = { displacements: 0 }): (Face | null)[] {
  const out: (Face | null)[] = [];
  const disp = new Map(t.disp);
  let c = 0, live = 0, n = 0, m = 0, s = 0, o = 0;
  for (let i = 0; i < t.counts.length; i++) {
    const k = t.counts[i]!;
    if (k < 0) { out.push(null); continue; }
    const flags = t.flags[live]!;
    const f: Face = { corners: t.corners.slice(c, c + k), style: t.style[live]!, normal: null };
    c += k;
    const g = t.group[live]!;
    if (g !== NO_GROUP) f.group = g;
    // A stored normal or a mapping with a value that is no number is left out (`checkHead`): the compile computes the
    // normal, and the face keeps its uvs until it is textured again.
    if (flags & 1) { if (notFinite(t.normals, n, n + 3) < 0) f.normal = [t.normals[n]!, t.normals[n + 1]!, t.normals[n + 2]!]; n += 3; }
    if (flags & 2) {
      const a = t.mappings;
      if (notFinite(a, m, m + 10) < 0) f.mapping = { u: [a[m]!, a[m + 1]!, a[m + 2]!], v: [a[m + 3]!, a[m + 4]!, a[m + 5]!], scaleU: a[m + 6]!, scaleV: a[m + 7]!, shiftU: a[m + 8]!, shiftV: a[m + 9]! };
      m += 10;
    }
    if (flags & 4) { f.surface = [t.surfaces[s]!, t.surfaces[s + 1]!, t.surfaces[s + 2]!, t.surfaces[s + 3]!, t.surfaces[s + 4]!]; s += 5; }
    if (flags & 8) { const v = t.owners[o++]!; if (v <= ORIGIN_BASE) f.origin = ORIGIN_BASE - v; else f.owner = v; }
    // A displacement is a four-cornered face's (`./displacement`: its grid runs between corners 0, 1, 2 and 3). One kept
    // on a face of another count (a save made before the tools took it off: an edge of a displaced face cut) is dropped
    // here, so that save still opens; nothing could be drawn from it.
    const d = disp.get(i);
    if (d && k === 4) f.disp = { power: d.power, heights: [...d.heights] };
    else if (d) dropped.displacements++;
    out.push(f);
    live++;
  }
  return out;
}

/**
 * The file's bytes for `g` (not yet compressed): `packGeometry`'s, then `gzip`. Throws `GeometryTextPast` for one whose
 * header text `decodeGeometry` would refuse (`bounds`), so that nothing is ever written that does not open again.
 */
export function encodeGeometry(g: SavedGeometry, bounds: Readonly<TextBounds> = GEOMETRY_TEXT_BOUNDS): Uint8Array {
  const meshes: EditMesh[] = [];
  const meshIndex = new Map<EditMesh, number>();
  const indexOf = (m: EditMesh): number => { let i = meshIndex.get(m); if (i === undefined) { i = meshes.length; meshes.push(m); meshIndex.set(m, i); } return i; };
  const world = (w: WorldGeometry) => ({
    objects: w.objects.map(({ mesh, ...rest }) => ({ ...rest, name: shortName(rest.name), mesh: indexOf(mesh) })),
    original: !!w.original, collision: !!w.collision,
    ...(w.clearedNodes ? { clearedNodes: w.clearedNodes } : {}), ...(w.clearedSolids ? { clearedSolids: w.clearedSolids } : {}),
  });
  const head = {
    v: GEOMETRY_FILE_VERSION,
    geo: world(g.geo),
    hull: g.hull ? world(g.hull) : null,
    lent: g.lent,
    meshes: [] as unknown[],
  };
  // After the objects named every mesh they use.
  head.meshes = meshes.map((m) => ({
    verts: m.verts, cVert: m.cVert, cUv: m.cUv, cColor: m.cColor, cNormal: m.cNormal, cCentroid: m.cCentroid,
    faces: faceTable(m.faces), styles: m.styles,
  }));
  return pack(head, bounds);
}

/**
 * The file read back (its bytes as `encodeGeometry` made them, decompressed); throws on a file this build cannot read.
 * `droppedDisplacements`, present when it is not none: the displacements found on faces that are not four-cornered and
 * left out (`facesOf`), for the page to say (a person should not wonder where the bumps went).
 */
export function decodeGeometry(bytes: Uint8Array): { geo: SavedWorld; hull: SavedWorld | null; lent: string[]; droppedDisplacements?: number } {
  const head = unpack(bytes) as Record<string, unknown> & {
    v: number; lent: string[];
    geo: SavedWorldHead; hull: SavedWorldHead | null;
    meshes: { verts: number[]; cVert: number[]; cUv: number[]; cColor: number[]; cNormal: number[]; cCentroid: number[]; faces: FaceTable; styles: EditMesh['styles'] }[];
  };
  if (!isRecord(head)) throw new Error(`${NOT_GEOMETRY}: its header is no object`);
  if (head.v !== GEOMETRY_FILE_VERSION) throw new Error(`a geometry file of version ${head.v}, which this build cannot read`);
  checkHead(head);
  const dropped = { displacements: 0 };
  const meshes: EditMesh[] = head.meshes.map((m) => ({
    verts: m.verts, cVert: m.cVert, cUv: m.cUv, cColor: m.cColor, cNormal: m.cNormal, cCentroid: m.cCentroid,
    faces: facesOf(m.faces, dropped), styles: m.styles,
  }));
  const world = (w: SavedWorldHead): SavedWorld => ({
    objects: w.objects.map(({ mesh, ...rest }) => ({ ...rest, name: shortName(rest.name), mesh: meshes[mesh]! } as GeoObject)),
    original: w.original, collision: w.collision,
    ...(w.clearedNodes ? { clearedNodes: w.clearedNodes } : {}), ...(w.clearedSolids ? { clearedSolids: w.clearedSolids } : {}),
  });
  const geo = world(head.geo), hull = head.hull ? world(head.hull) : null;
  // Reader 4's H3: the cutting of the faces into triangles, counted over the objects as they open, before anything opens.
  if (!cutWorkWithin(geo.objects, hull?.objects ?? null)) throw new Error(`${NOT_GEOMETRY}: ${CUT_WORK_REFUSAL}`);
  return { geo, hull, lent: head.lent ?? [], ...(dropped.displacements ? { droppedDisplacements: dropped.displacements } : {}) };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v);
/** A real list: an array, or a typed array a chunk gave. Never an object that only has a `length`. */
const isList = (v: unknown): v is ArrayLike<number> => Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView));
const MESH_LISTS = ['verts', 'cVert', 'cUv', 'cColor', 'cNormal', 'cCentroid'] as const;
const FACE_LISTS = ['counts', 'corners', 'style', 'group', 'flags', 'normals', 'mappings', 'surfaces', 'owners'] as const;

/**
 * The most a geometry may be once unpacked, in bytes (LATER 3152, the reviews of 281be378b9 and fd7c0b5a24; product
 * track): a bound on what a kept asset or a shared layout file may make this browser inflate, never a game value. The
 * rule (the main controller, 2026-12-24): whatever the live release could save and open on a player's own machine opens
 * still. v0.4.45 had no bound, and Select All and Duplicate, twice, is ordinary work: 124.9 MiB on MP73, 100.5 on MP53, and
 * 185.0 and 146.2 with Select All again before the second (measured with v0.4.45's own code; the fan map's is 25,076,520
 * bytes); 1,755 copied wall pieces of M72 are 512 MiB. The number is the owner's (OT.R346). An unpack holds the pieces, their
 * joined copy and the reader's own copy at once.
 * The unpacked size is counted as it unpacks; past the bound the file is refused.
 * One bound for the autosave, the saves and a file opened by hand: no geometry comes to this page from another
 * person over the network (a share link and an online lobby carry none, `../share`, `../lobbyClient`), and the fan map's is
 * the site's own.
 */
export const GEOMETRY_INFLATED_MAX = 512 * 1024 * 1024;
/**
 * The most characters one string can hold in Chrome (V8's `String::kMaxLength`, 2^29 - 24; Firefox and Safari hold more):
 * no text is longer. A geometry's header is decoded into one string, and a layout file is one,
 * so what goes into either is held to it first (`GEOMETRY_HEADER_TEXT_MAX`, `../layoutFile` `FORGE_FILE_GEOMETRY_MAX`).
 */
export const LONGEST_STRING = 536_870_888;
/**
 * The most a geometry may hold (LATER 3152, reader 3's rounds and the main controller's decision of 2026-12-22;
 * product track: bounds on what a file may make this browser build, never game values).
 *
 * The rule: NOTHING the live release could save is refused for a count. v0.4.45 had no bound on a count, so these
 * bounds stand on what costs and are no tighter than the bytes bound itself (`GEOMETRY_INFLATED_MAX`):
 * - faces, points and corners are as many as an honest writer can fit in those bytes at all (it spends eight bytes on a
 *   face's count at least, twelve on a point, forty-eight on a corner), so a file within the bytes bound that the Forge
 *   wrote is never past them; a hostile table of one byte a face is;
 * - meshes, objects and draw styles have NO bound of their own: each costs header text, and that is capped
 *   (`GEOMETRY_HEADER_TEXT_MAX`);
 * - what a file can make costly out of little has its own bound: the corners of one face, the corners the faces name
 *   together, the grid points of the displaced faces, the borrowed textures the open reads one by one.
 * Measured 2026-12-22 over the disc's 34 maps as the Forge saves them after one edit and the fan map's own asset: at
 * most 63,154 faces, 63,013 points, 141,537 corners, 7,856 draw styles over 119 meshes, 188 objects, 56 borrowed
 * textures. The tests hold the bounds to those and to the bytes bound. The Forge
 * counts the same before it saves (`geometryRefusal`), so it never writes a file it would not open.
 */
export const GEOMETRY_LIMITS = Object.freeze({
  /** Faces over every mesh, the deleted ones counted (each keeps its place). */
  faces: GEOMETRY_INFLATED_MAX / 8,
  /** Points over every mesh. */
  verts: Math.floor(GEOMETRY_INFLATED_MAX / 12),
  /**
   * Corners over every mesh; the corners the faces name together; and the corners the OBJECTS open together (S1: an
   * object with no group opens its mesh's every face, an object of a group that group's, and the open copies them for
   * each object -- so many objects on one mesh are counted for each).
   */
  corners: Math.floor(GEOMETRY_INFLATED_MAX / 48),
  /** Borrowed textures named (`lent`): the open reads each in turn. More than a map can wear: 290 times the fan map's. */
  lent: 16_384,
  /**
   * An object's id, a borrowed texture's name, a style's texture name: characters; and the length an object's DISPLAY
   * name is shortened to at the read and at the write. A display name never refuses a map: a copy is named its source's
   * name and " copy" (`./world` `objectCopy`), so the fifty-first copy in a row is past this.
   */
  nameChars: 256,
  /**
   * The work of cutting the opened faces into triangles, in ring points looked at (`./editMesh` `cutWork`), added up over the
   * objects as they open: what cutting costs is counted, not timed; past the bound it is refused.
   */
  cutWork: 1_073_741_824,
  /** The corners of ONE face. What cutting it costs is counted (`cutWork`), not timed; past the bound it is refused. */
  faceCorners: 16_384,
  /**
   * The grid points the displaced faces make together (R2): each is (2^power + 1) squared -- 81 at power 3, the only power
   * the Displace button ever made -- and the open draws every one: 12,945 faces. A plane cut 16 x 16 and again 2 x 2, all of it
   * displaced, is 2,601 faces. Just under the bound the open takes 2.8 s and 1 GB, v0.4.45's own code the same
   * (2026-12-24). No map of the disc and not the fan map holds a displaced face.
   */
  displacedPoints: 1_048_576,
});
/**
 * The most the header text may be, in bytes, before it is parsed (R5): as much as the whole file may be, so the text alone
 * never refuses a file within the unpacked bound -- but for the 24 bytes by which 512 MiB is longer than one string can be
 * (`LONGEST_STRING`), and a file is more than its text by as much. A copied or separated piece carries every draw style of its
 * source as text (54,515 bytes a piece on MP1, 77,868 on MP9), and v0.4.45, which had no bound here, saved such maps: 24 MiB
 * refused them from some 330 pieces on. What the bound stands on is the unpack's own (`GEOMETRY_INFLATED_MAX`, held by
 * `gunzip` before this is reached), and the save holds the same one (`../layoutFile` `geometryTooLarge`).
 */
export const GEOMETRY_HEADER_TEXT_MAX = Math.min(GEOMETRY_INFLATED_MAX, LONGEST_STRING);
/**
 * What the header text may hold, counted before it is decoded and parsed, and while a save writes it (`./textBounds`,
 * `pack`). It is all short lists and small objects: long lists of numbers are chunks. The two totals go by the size a file may
 * have. Measured 2026-12-24 on what v0.4.45's own code writes, a MiB of file: a base of nothing but small flat faces holds the
 * most, 250,877 values with seven sides each and 35,760 lists and objects, against 262,144 and 43,690 here; copied wall pieces
 * of M72 96,227 and 13,836, MP73 duplicated whole 55,847 and 8,086. Nothing the Forge writes within the size is past them:
 * what would be is refused in words at the save. The other three:
 * - depth: 8 at most (a displaced face's heights), by the file's own form;
 * - entries of one list: 14,161 measured (the displaced faces of one terrain); an object and its mesh are one entry each,
 *   654 bytes at the least, so 512 MiB can hold 821,000;
 * - a string: 61 characters measured. A name is written with 256 at the most (`shortName`); v0.4.45 wrote the name of a copy
 *   of a copy whole, five characters longer each time, and the names of a row of 14,600 such copies, 73,000 characters at its
 *   end, fill 512 MiB by themselves.
 */
export const GEOMETRY_TEXT_BOUNDS: Readonly<TextBounds> = Object.freeze({
  deep: 32,
  values: GEOMETRY_INFLATED_MAX / 4,
  lists: Math.floor(GEOMETRY_INFLATED_MAX / 24),
  entries: 1_048_576,
  string: 262_144,
});
const OBJECT_KINDS: ReadonlySet<string> = new Set<GeoObject['kind']>(['world', 'box', 'plane', 'sphere', 'cylinder', 'mesh']);
const DISPLACEMENT_SIDES: ReadonlyMap<number, number> = new Map(DISPLACEMENT_POWERS.map((p) => [p, (2 ** p + 1) ** 2]));

/** `list`'s first entry from `from` up to `to` that is not a finite number, or -1. */
function notFinite(list: ArrayLike<number>, from = 0, to = list.length): number {
  // An integer typed array holds nothing else; a float one and a plain array are walked.
  if (ArrayBuffer.isView(list) && !(list instanceof Float32Array) && !(list instanceof Float64Array)) return -1;
  for (let i = from; i < to; i++) if (!Number.isFinite(list[i])) return i;
  return -1;
}
/** A number that is none, as the writer leaves one: NaN or an infinity in a chunk, `null` in the header's JSON. */
const isLostNumber = (v: unknown): boolean => v === null || (typeof v === 'number' && !Number.isFinite(v));
/** `list`'s first entry that is not a whole number within `lo..hi`, or -1. */
function notIndex(list: ArrayLike<number>, lo: number, hi: number): number {
  for (let i = 0; i < list.length; i++) { const v = list[i]!; if (!Number.isInteger(v) || v < lo || v > hi) return i; }
  return -1;
}
const isName = (v: unknown): v is string => typeof v === 'string' && v.length <= GEOMETRY_LIMITS.nameChars;
/** An object's display name as it is kept: its first `nameChars` characters (N1: shortened, never a reason to refuse). */
function shortName(name: string): string { return name.length > GEOMETRY_LIMITS.nameChars ? name.slice(0, GEOMETRY_LIMITS.nameChars) : name; }

/**
 * The header's shape, checked whole before anything is built from it (the re-reads of 4d285ae950 and f7e301ab68). A
 * geometry travels in layout files people pass around, so the file's own numbers are held to the file:
 * - every mesh and face field is a real list -- `{"length": 4000000000}` in a list's place made the reader loop until
 *   the tab died;
 * - the counts are within `GEOMETRY_LIMITS` (a face of no corners costs four zero bytes: 24 million of them were a
 *   125 KB file);
 * - the tables agree as the writer leaves them (`faceTable`, `addCorner`): three numbers a point; a point, a uv, a
 *   colour, a normal and a centroid for every corner; a corner for every count; a style, a group and a flag word for
 *   every live face; a normal, a mapping, a surface and an owner for every flag that says so;
 * - every index names something there: a corner's point, a face's corners and its style, a style's source and its
 *   unused corners, an object's mesh; and every number is finite -- but for what only the texture and the light stand on:
 *   a uv or a corner's normal that is no number is made 0 here, and a face's stored normal or mapping with one is left out
 *   (`facesOf`). v0.4.45 saved such values (a face of no area, its texture aligned to it, then moved) and opened them;
 *   a value of another type is still refused;
 * - a live face has two corners at least. No tool makes a face under three (`editor` refuses a polygon under three
 *   points), but the disc does hold one of two: a two-point polygon in MP9's collision, kept as the disc has it (it is
 *   drawn as nothing and its hull polygon is the disc's own). A face of no corners or of one is in no honest geometry:
 *   refused;
 * - a displacement names a live face once, of a power the type has (`DISPLACEMENT_POWERS`: the grid is (2^power + 1)
 *   squared, so a power of 12 was a 2 GB open from a 1.3 KB file), with exactly that many heights; the displaced
 *   four-cornered faces together make a bounded number of grid points (one on a face of another count is dropped at the
 *   read, `facesOf`);
 * - one face has a bounded number of corners, and the faces together name a bounded number (the triangulation of a face
 *   is worse than quadratic in its corners; one face could name a single corner a million times);
 * - a style's `cells`, and an object's kind, `group`, `moved`, `solid` and the rest, are of their own shapes: the open
 *   and Build walk them.
 * Every check is a walk over real lists the file itself holds, so it costs no more than the file is large.
 */
function checkHead(head: Record<string, unknown>): void {
  const refuse = (why: string): never => { throw new Error(`${NOT_GEOMETRY}: ${why}`); };
  if (!Array.isArray(head['meshes'])) refuse('meshes is not a list');
  const meshes = head['meshes'] as unknown[];
  let faces = 0, verts = 0, corners = 0, faceCorners = 0;
  // First the lists and the counts alone: nothing is walked until the whole file is known to be within its bounds.
  meshes.forEach((m, at) => {
    if (!isRecord(m)) return refuse(`mesh ${at} is no object`);
    for (const k of MESH_LISTS) if (!isList(m[k])) refuse(`mesh ${at}'s ${k} is not a list`);
    if (!Array.isArray(m['styles'])) refuse(`mesh ${at}'s styles is not a list`);
    const t = m['faces'];
    if (!isRecord(t)) return refuse(`mesh ${at}'s faces is no object`);
    for (const k of FACE_LISTS) if (!isList(t[k])) refuse(`mesh ${at}'s faces.${k} is not a list`);
    if (!Array.isArray(t['disp'])) refuse(`mesh ${at}'s faces.disp is not a list`);
    faces += (t['counts'] as ArrayLike<number>).length;
    faceCorners += (t['corners'] as ArrayLike<number>).length;
    verts += (m['verts'] as ArrayLike<number>).length / 3;
    corners += (m['cVert'] as ArrayLike<number>).length;
  });
  if (faces > GEOMETRY_LIMITS.faces) refuse(`it holds ${faces} faces (the most is ${GEOMETRY_LIMITS.faces})`);
  if (verts > GEOMETRY_LIMITS.verts) refuse(`it holds ${Math.ceil(verts)} points (the most is ${GEOMETRY_LIMITS.verts})`);
  if (corners > GEOMETRY_LIMITS.corners) refuse(`it holds ${corners} corners (the most is ${GEOMETRY_LIMITS.corners})`);
  // R1: the corners its faces NAME, however few corners there are to name (one face may name the same corner again and
  // again; the open makes a point for each naming).
  if (faceCorners > GEOMETRY_LIMITS.corners) refuse(`its faces name ${faceCorners} corners (the most is ${GEOMETRY_LIMITS.corners})`);
  for (const layer of ['geo', 'hull'] as const) {
    const w = head[layer];
    if (layer === 'hull' && (w === null || w === undefined)) continue;
    if (!isRecord(w) || !Array.isArray(w['objects'])) return refuse(`${layer} holds no list of objects`);
  }
  const lent = head['lent'];
  if (lent !== undefined && !Array.isArray(lent)) refuse('lent is not a list');
  if (Array.isArray(lent)) {
    if (lent.length > GEOMETRY_LIMITS.lent) refuse(`it borrows ${lent.length} textures (the most is ${GEOMETRY_LIMITS.lent})`);
    if (!lent.every(isName)) refuse('a borrowed texture is no name');
  }

  let displacedPoints = 0;
  // S1 (reader 3's third reread): what each mesh's faces name, for the count over the objects as they open (below).
  // H1 (reader 4): the displaced grid points with them -- a displaced face's grid is built again for each object.
  const meshCorners: number[] = [], faceTables: FaceTable[] = [], meshGrid: number[] = [], meshDisplaced: Map<number, number>[] = [];
  meshes.forEach((raw, at) => {
    const m = raw as Record<string, unknown> & Record<(typeof MESH_LISTS)[number], ArrayLike<number>>;
    const nv = m.verts.length / 3, nc = m.cVert.length;
    if (!Number.isInteger(nv) || m.cUv.length !== 2 * nc || m.cColor.length !== 4 * nc || m.cNormal.length !== 3 * nc || m.cCentroid.length !== 3 * nc) {
      refuse(`mesh ${at}'s point and corner tables disagree`);
    }
    for (const k of ['cUv', 'cNormal'] as const) { const list = m[k] as unknown[]; for (let i = 0; i < list.length; i++) if (isLostNumber(list[i])) list[i] = 0; }
    for (const k of ['verts', 'cUv', 'cColor', 'cNormal', 'cCentroid'] as const) if (notFinite(m[k]) >= 0) refuse(`mesh ${at}'s ${k} holds a value that is no number`);
    if (notIndex(m.cVert, 0, nv - 1) >= 0) refuse(`mesh ${at}: a corner names no point of the mesh`);
    const slots = m['styles'] as unknown[];
    slots.forEach((slot, si) => {
      if (!isRecord(slot) || !isRecord(slot['style']) || !Number.isFinite(slot['rank'])) return refuse(`mesh ${at}'s style ${si} is no draw style`);
      const name = slot['style']['textureName'];
      if (name !== null && name !== undefined && !isName(name)) refuse(`mesh ${at}'s style ${si} names no texture`);
      if (slot['base'] !== undefined && notIndex([slot['base'] as number], 0, slots.length - 1) >= 0) refuse(`mesh ${at}'s style ${si} names no source style`);
      for (const k of ['unused', 'covered'] as const) {
        const list = slot[k];
        if (list === undefined) continue;
        if (!isList(list)) return refuse(`mesh ${at}'s style ${si}: ${k} is not a list`);
        if (notIndex(list, 0, k === 'unused' ? nc - 1 : Number.MAX_SAFE_INTEGER) >= 0) refuse(`mesh ${at}'s style ${si}: ${k} names no ${k === 'unused' ? 'corner' : 'cell'}`);
      }
      // R4: the grid cells the draw is filed in (`LoadedMesh.cells`), which the compile walks (`./worldMesh` `refiledCells`).
      const cells = slot['style']['cells'];
      if (cells !== undefined && cells !== null) {
        if (!isList(cells)) return refuse(`mesh ${at}'s style ${si}: cells is not a list`);
        if (notIndex(cells, 0, Number.MAX_SAFE_INTEGER) >= 0) refuse(`mesh ${at}'s style ${si}: cells names no cell`);
      }
    });
    const f = m['faces'] as unknown as FaceTable;
    let live = 0, cornersUsed = 0;
    for (let i = 0; i < f.counts.length; i++) {
      const k = f.counts[i]!;
      if (!Number.isInteger(k) || k < -1) refuse('the face tables disagree (a corner count is no count)');
      if (k < 0) continue;
      if (k < 2) refuse(`mesh ${at}: a face of ${k} corner${k === 1 ? '' : 's'} (no geometry holds one)`);
      if (k > GEOMETRY_LIMITS.faceCorners) refuse(`mesh ${at}: a face of ${k} corners (the most is ${GEOMETRY_LIMITS.faceCorners})`);
      live++; cornersUsed += k;
    }
    let normals = 0, mappings = 0, surfaces = 0, owners = 0;
    if (f.flags.length === live) for (let i = 0; i < live; i++) { const w = f.flags[i]!; if (w & 1) normals++; if (w & 2) mappings++; if (w & 4) surfaces++; if (w & 8) owners++; }
    if (f.corners.length !== cornersUsed || f.style.length !== live || f.group.length !== live || f.flags.length !== live
      || f.normals.length !== 3 * normals || f.mappings.length !== 10 * mappings || f.surfaces.length !== 5 * surfaces || f.owners.length !== owners) {
      refuse('the face tables disagree');
    }
    meshCorners[at] = cornersUsed;
    faceTables[at] = f;
    if (notIndex(f.corners, 0, nc - 1) >= 0) refuse(`mesh ${at}: a face names no corner of the mesh`);
    if (notIndex(f.style, 0, slots.length - 1) >= 0) refuse(`mesh ${at}: a face names no draw style of the mesh`);
    if (notIndex(f.flags, 0, 15) >= 0) refuse(`mesh ${at}: a face's flag word is no flag word`);
    for (const k of ['group', 'surfaces', 'owners'] as const) if (notIndex(f[k], -2147483648, 2147483647) >= 0) refuse(`mesh ${at}'s faces.${k} holds a value that is no whole number`);
    for (const k of ['normals', 'mappings'] as const) if (Array.prototype.some.call(f[k], (v) => typeof v !== 'number' && v !== null)) refuse(`mesh ${at}'s faces.${k} holds a value that is no number`);
    const displaced = new Set<number>();
    const grids = new Map<number, number>();
    let grid = 0;
    for (const d of f.disp as unknown[]) {
      if (!Array.isArray(d) || d.length !== 2 || !Number.isInteger(d[0]) || !isRecord(d[1])) return refuse(`mesh ${at}'s faces.disp is not a list of displaced faces`);
      const face = d[0] as number, disp = d[1] as { power?: unknown; heights?: unknown };
      const want = typeof disp.power === 'number' ? DISPLACEMENT_SIDES.get(disp.power) : undefined;
      if (face < 0 || face >= f.counts.length || f.counts[face]! < 0 || displaced.has(face)) refuse(`mesh ${at}: a displacement names no live face of the mesh, or one face twice`);
      if (want === undefined) refuse(`mesh ${at}: a displaced face's power is ${String(disp.power).slice(0, 20)} (${DISPLACEMENT_POWERS.join(', ')} only)`);
      if (!isList(disp.heights) || disp.heights.length !== want || notFinite(disp.heights) >= 0) refuse(`mesh ${at}: a displaced face has not its ${want} heights`);
      displaced.add(face);
      // One on a face that is not four-cornered is dropped at the read (`facesOf`), so it draws nothing: not counted.
      if (f.counts[face] === 4) { displacedPoints += want!; grid += want!; grids.set(face, want!); }
    }
    meshGrid[at] = grid;
    meshDisplaced[at] = grids;
  });
  // S1: the corners counted over the OBJECTS as they open. An object with no group opens its mesh's every face, an
  // object of a group that group's faces, and the open copies them for each object (`./selection` `PickIndex.build`):
  // any number of objects may stand on one mesh, so a count over the meshes bounds nothing of that. A save of the
  // Forge's counts each face once this way (the world is one mesh, each node a group of its own).
  const groupTotals: ({ corners: Map<number, number>; grid: Map<number, number> } | undefined)[] = [];
  const ofGroup = (at: number): { corners: Map<number, number>; grid: Map<number, number> } => {
    let by = groupTotals[at];
    if (!by) {
      by = { corners: new Map(), grid: new Map() };
      const t = faceTables[at]!, grids = meshDisplaced[at]!;
      for (let i = 0, live = 0; i < t.counts.length; i++) {
        const k = t.counts[i]!;
        if (k < 0) continue;
        const g = t.group[live++]!;
        if (g === NO_GROUP) continue;
        by.corners.set(g, (by.corners.get(g) ?? 0) + k);
        const points = grids.get(i);
        if (points) by.grid.set(g, (by.grid.get(g) ?? 0) + points);
      }
      groupTotals[at] = by;
    }
    return by;
  };
  let opened = 0, openedGrid = 0;
  for (const layer of ['geo', 'hull'] as const) {
    const w = head[layer];
    if (!isRecord(w)) continue;
    for (const o of w['objects'] as unknown[]) {
      if (!isRecord(o) || !Number.isInteger(o['mesh']) || (o['mesh'] as number) < 0 || (o['mesh'] as number) >= meshes.length) return refuse('an object names no mesh of the file');
      // Its display name is any text: one past `nameChars` is shortened as it is read (`decodeGeometry`), never refused.
      if (!isName(o['id']) || typeof o['name'] !== 'string' || typeof o['kind'] !== 'string') refuse('an object has no id, name or kind');
      // R4: the fields the open and Build read off an object (`./world` `GeoObject`), each of its own shape.
      const whole = (v: unknown): boolean => v === undefined || Number.isInteger(v);
      const flag = (v: unknown): boolean => v === undefined || typeof v === 'boolean';
      const numbers = (v: unknown, n: number | null): boolean => isList(v) && (n === null ? v.length <= 16 : v.length === n) && notFinite(v) < 0 && Array.from(v).every((x) => typeof x === 'number');
      if (!OBJECT_KINDS.has(o['kind'] as string)) refuse(`an object's kind is not one the Forge has (${String(o['kind']).slice(0, 20)})`);
      if (!whole(o['group'])) refuse("an object's group is not a whole number");
      if (!whole(o['hullNode'])) refuse("an object's hullNode is not a whole number");
      for (const k of ['hidden', 'reshaped', 'manual'] as const) if (!flag(o[k])) refuse(`an object's ${k} is not a yes or a no`);
      if (o['hullOf'] !== undefined && !isName(o['hullOf'])) refuse("an object's hullOf is not a name");
      if (o['moved'] !== undefined && !numbers(o['moved'], 16)) refuse("an object's moved is not a matrix of sixteen numbers");
      if (o['basis'] !== undefined && !numbers(o['basis'], null)) refuse("an object's basis is not a list of numbers");
      const solid = o['solid'];
      if (solid !== undefined && solid !== false && !(numbers(solid, 5) && notIndex(solid as ArrayLike<number>, -2147483648, 2147483647) < 0)) refuse("an object's solid is not five surface words");
      // A collision object opens its mesh's EVERY face whatever group it names (`./hullGeometry` `polysOfHullObject`
      // reads every live face of the object's mesh).
      const on = o['mesh'] as number, group = o['group'] as number | undefined, allFaces = layer === 'hull' || group === undefined;
      opened += allFaces ? meshCorners[on]! : ofGroup(on).corners.get(group!) ?? 0;
      openedGrid += allFaces ? meshGrid[on]! : ofGroup(on).grid.get(group!) ?? 0;
    }
    for (const k of ['clearedNodes', 'clearedSolids'] as const) if (w[k] !== undefined && !Array.isArray(w[k])) refuse(`${layer}.${k} is not a list`);
  }
  if (opened > GEOMETRY_LIMITS.corners) refuse(`its objects open ${opened} corners (the most is ${GEOMETRY_LIMITS.corners})`);
  if (openedGrid > GEOMETRY_LIMITS.displacedPoints) throw new Error(`${TOO_DISPLACED}: its objects open ${openedGrid} displaced grid points (the most is ${GEOMETRY_LIMITS.displacedPoints})`);
  if (displacedPoints > GEOMETRY_LIMITS.displacedPoints) throw new Error(`${TOO_DISPLACED}: its displaced faces make ${displacedPoints} grid points (the most is ${GEOMETRY_LIMITS.displacedPoints})`);
}

/**
 * What a geometry past `GEOMETRY_LIMITS.displacedPoints` is told first, at the read and before a save: in the faces a map
 * maker counts -- as Displace made them, at power 3 -- and not that it is no geometry file: v0.4.45, which had no such
 * limit, saved such maps.
 */
const TOO_DISPLACED = `too many displaced faces (at most ${Math.floor(GEOMETRY_LIMITS.displacedPoints / DISPLACEMENT_SIDES.get(3)!)} at power 3)`;

/** What a geometry whose faces cost more cutting than `GEOMETRY_LIMITS.cutWork` is told, at the read and before a save. */
const CUT_WORK_REFUSAL = `its faces take more than ${GEOMETRY_LIMITS.cutWork} steps to cut into triangles (too many large or tangled faces)`;

/**
 * Reader 4's H3: whether cutting the faces the objects open into triangles stays within `GEOMETRY_LIMITS.cutWork`. Each
 * face of five corners or more is cut once, counted (`./editMesh` `cutWork`), under ONE meter for every mesh -- so the
 * measuring itself never costs more than the bound -- and its cost is summed for each object that opens it: an object
 * with no group its mesh's every face, an object of a group that group's, a collision object its mesh's every face.
 */
function cutWorkWithin(geo: readonly Pick<GeoObject, 'mesh' | 'group'>[], hull: readonly Pick<GeoObject, 'mesh' | 'group'>[] | null): boolean {
  const meter = { work: 0, max: GEOMETRY_LIMITS.cutWork };
  const costs = new Map<EditMesh, { all: number; byGroup: Map<number, number> }>();
  let opened = 0;
  for (const [layer, objects] of [[0, geo], [1, hull ?? []]] as const) for (const o of objects) {
    const m = o.mesh;
    let c = costs.get(m);
    if (!c) {
      c = { all: 0, byGroup: new Map() };
      for (let f = 0; f < m.faces.length; f++) {
        const face = m.faces[f];
        if (!face || face.corners.length < 5) continue;
        const before = meter.work;
        if (!cutWork(facePoints(m, f), meter)) return false;
        const cost = meter.work - before;
        c.all += cost;
        if (face.group !== undefined) c.byGroup.set(face.group, (c.byGroup.get(face.group) ?? 0) + cost);
      }
      costs.set(m, c);
    }
    opened += layer === 1 || o.group === undefined ? c.all : c.byGroup.get(o.group) ?? 0;
    if (opened > GEOMETRY_LIMITS.cutWork) return false;
  }
  return true;
}

/**
 * Why the Forge will not keep or download `g` (reader 3's F5): the bounds a file is held to when it is opened, counted on
 * the geometry in hand before it is written -- so the Forge never writes a file it would refuse to open. Null when it is
 * within them. Counts only (the lists' lengths): the sizes in bytes are the caller's to check on what it wrote.
 */
export function geometryRefusal(g: Pick<SavedGeometry, 'geo' | 'hull' | 'lent'>): string | null {
  const meshes = new Set<EditMesh>();
  for (const w of [g.geo, g.hull]) for (const o of w?.objects ?? []) meshes.add(o.mesh);
  let faces = 0, verts = 0, corners = 0;
  for (const m of meshes) { faces += m.faces.length; verts += m.verts.length / 3; corners += m.cVert.length; }
  const over = ([['faces', faces], ['verts', verts], ['corners', corners], ['lent', g.lent.length]] as const).find(([k, n]) => n > GEOMETRY_LIMITS[k]);
  if (!over) {
    // The reread's R1 and R2, counted on the faces themselves: the widest face, the corners the faces name together, and
    // the grid points the displaced four-cornered faces make.
    let widest = 0, named = 0, grid = 0;
    for (const m of meshes) for (const f of m.faces) {
      if (!f) continue;
      const k = f.corners.length;
      if (k > widest) widest = k;
      named += k;
      if (f.disp && k === 4) grid += DISPLACEMENT_SIDES.get(f.disp.power) ?? 0;
    }
    if (widest > GEOMETRY_LIMITS.faceCorners) return `it holds a face of ${widest} corners, and the most a face may have is ${GEOMETRY_LIMITS.faceCorners}`;
    if (named > GEOMETRY_LIMITS.corners) return `its faces name ${named} corners, and the most a saved geometry may hold is ${GEOMETRY_LIMITS.corners}`;
    if (grid > GEOMETRY_LIMITS.displacedPoints) return `${TOO_DISPLACED}: its displaced faces make ${grid} grid points, and the most is ${GEOMETRY_LIMITS.displacedPoints}`;
    // S1, as the reader counts it (`checkHead`): the corners over the objects as they open, each object its mesh's every
    // face or its group's.
    const pointsOf = (f: Face): number => (f.disp && f.corners.length === 4 ? DISPLACEMENT_SIDES.get(f.disp.power) ?? 0 : 0);
    const opens = new Map<EditMesh, { all: number; grid: number; byGroup: Map<number, { corners: number; grid: number }> | null }>();
    let opened = 0, openedGrid = 0;
    [g.geo, g.hull].forEach((w, layer) => {
      for (const o of w?.objects ?? []) {
        const mesh = o.mesh;
        let c = opens.get(mesh);
        if (!c) {
          let all = 0, points = 0;
          for (const f of mesh.faces) if (f) { all += f.corners.length; points += pointsOf(f); }
          c = { all, grid: points, byGroup: null };
          opens.set(mesh, c);
        }
        // A collision object by its whole mesh, whatever group it names (as the reader counts it).
        if (layer === 1 || o.group === undefined) { opened += c.all; openedGrid += c.grid; continue; }
        if (!c.byGroup) {
          c.byGroup = new Map();
          for (const f of mesh.faces) if (f && f.group !== undefined) {
            const e = c.byGroup.get(f.group);
            if (e) { e.corners += f.corners.length; e.grid += pointsOf(f); } else c.byGroup.set(f.group, { corners: f.corners.length, grid: pointsOf(f) });
          }
        }
        const mine = c.byGroup.get(o.group);
        if (mine) { opened += mine.corners; openedGrid += mine.grid; }
      }
    });
    if (opened > GEOMETRY_LIMITS.corners) return `its objects open ${opened} corners, and the most a saved geometry may hold is ${GEOMETRY_LIMITS.corners}`;
    // Reader 4's H1 and H3, as the reader counts them: the displaced grids and the cutting work over the objects.
    if (openedGrid > GEOMETRY_LIMITS.displacedPoints) return `${TOO_DISPLACED}: its objects open ${openedGrid} displaced grid points, and the most is ${GEOMETRY_LIMITS.displacedPoints}`;
    if (!cutWorkWithin(g.geo.objects, g.hull?.objects ?? null)) return CUT_WORK_REFUSAL;
    return null;
  }
  const words = { faces: 'faces', verts: 'points', corners: 'corners', lent: 'borrowed textures' } as const;
  return `it holds ${Math.ceil(over[1])} ${words[over[0]]}, and the most a saved geometry may hold is ${GEOMETRY_LIMITS[over[0]]}`;
}
type SavedWorldHead = Omit<SavedWorld, 'objects'> & { objects: (Omit<GeoObject, 'mesh'> & { mesh: number })[] };

/** A geometry whose header text would be past what the reader takes, in the reader's words: refused while it is written. */
export class GeometryTextPast extends Error {}
/** `JSON.stringify`, the browser's own throw for a text longer than one string can be (`LONGEST_STRING`) said in words. */
function textOf(value: unknown, replacer: (key: string, v: unknown) => unknown): string {
  const mb = (n: number): number => Math.floor(n / (1024 * 1024));
  try { return JSON.stringify(value, replacer); } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    throw new GeometryTextPast(`its text alone is more than ${mb(LONGEST_STRING)} MB, and the most a whole geometry may be is ${mb(GEOMETRY_INFLATED_MAX)} MB unpacked`);
  }
}

/**
 * `value` as bytes: its JSON with every typed array and long number array a chunk after it, each 8-byte aligned. The text is
 * counted as it is written, against the bounds the reader holds it to (`unpack`): past one it throws `GeometryTextPast`.
 */
function pack(value: unknown, bounds: Readonly<TextBounds>): Uint8Array {
  const chunks: ArrayBufferView[] = [], past = countedText(bounds, 'its text');
  const chunked = (v: unknown): unknown => {
    if (ArrayBuffer.isView(v)) {
      const t = typeOf(v);
      if (!t) return v;
      chunks.push(v);
      return { $c: chunks.length - 1, t } satisfies Chunked;
    }
    if (Array.isArray(v) && v.length >= CHUNK_MIN && v.every((x) => typeof x === 'number')) {
      chunks.push(Float64Array.from(v as number[]));
      return { $c: chunks.length - 1, t: 'f64', n: 'array' } satisfies Chunked;
    }
    return v;
  };
  const json = textOf(value, (_k, v: unknown) => {
    const as = chunked(v), why = past(as);
    if (why) throw new GeometryTextPast(why);
    return as;
  });
  const text = new TextEncoder().encode(json);
  const pad8 = (n: number): number => (n + 7) & ~7;
  const lens = chunks.map((c) => c.byteLength);
  let size = pad8(16 + text.byteLength + 4 * chunks.length);
  for (const l of lens) size += pad8(l);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, GEOMETRY_FILE_VERSION, true);
  dv.setUint32(8, text.byteLength, true);
  dv.setUint32(12, chunks.length, true);
  out.set(text, 16);
  let at = 16 + text.byteLength;
  for (const l of lens) { dv.setUint32(at, l, true); at += 4; }
  at = pad8(at);
  for (const c of chunks) { out.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), at); at += pad8(c.byteLength); }
  return out;
}

/** What a file that does not read says first (`unpack`, `decodeGeometry`). */
const NOT_GEOMETRY = 'not a geometry file';

/**
 * The file's header value. Nothing of the file's own numbers is trusted (the re-reads of fd7c0b5a24 and 4d285ae950;
 * a geometry travels in layout files people pass around): the text and the chunk table lie inside the file; every
 * chunk lies whole inside it and begins where the one before ended (the lengths are padded with no 32-bit operator: a
 * length near 2^32 would pad negative and lay later chunks over earlier ones); a chunk is named once, by one of the
 * reader's own type names, is a whole number of its elements, and is a plain array only as the writer makes one (a
 * float64 chunk).
 */
function unpack(bytes: Uint8Array): unknown {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 16 || dv.getUint32(0, true) !== MAGIC) throw new Error(NOT_GEOMETRY);
  const textLen = dv.getUint32(8, true), count = dv.getUint32(12, true);
  const pad8 = (n: number): number => Math.ceil(n / 8) * 8;
  if (textLen > GEOMETRY_HEADER_TEXT_MAX) throw new Error(`${NOT_GEOMETRY}: its header text is ${textLen} bytes (the most is ${GEOMETRY_HEADER_TEXT_MAX})`);
  if (16 + textLen + 4 * count > bytes.byteLength) throw new Error(`${NOT_GEOMETRY}: its header runs past its end`);
  const text = bytes.subarray(16, 16 + textLen), past = pastTextBounds(text, GEOMETRY_TEXT_BOUNDS, 'its text');
  if (past) throw new Error(`${NOT_GEOMETRY}: ${past}`);
  const json = new TextDecoder().decode(text);
  let at = 16 + textLen;
  const lens: number[] = [];
  for (let i = 0; i < count; i++) { lens.push(dv.getUint32(at, true)); at += 4; }
  at = pad8(at);
  const offsets: number[] = [];
  for (const l of lens) {
    if (at + l > bytes.byteLength) throw new Error(`${NOT_GEOMETRY}: a chunk runs past the end of the file`);
    offsets.push(at);
    at += pad8(l);
  }
  // A copy of the bytes, aligned for every typed view (the input's own offset may not be).
  const buf = bytes.slice().buffer;
  // The writer names each chunk exactly once (`pack`). Every naming builds a fresh array, so a file that named one
  // megabyte chunk ten thousand times would be a megabyte unpacked and gigabytes built: a chunk named again is refused,
  // and so is a reference to a chunk the file has not got or of a type it does not know.
  const named = new Set<number>();
  return JSON.parse(json, (_k, v: unknown) => {
    if (v && typeof v === 'object' && '$c' in v) {
      const c = v as Chunked;
      const T = typeof c.t === 'string' && Object.prototype.hasOwnProperty.call(TYPED, c.t) ? TYPED[c.t] : undefined;
      if (!T || !Number.isInteger(c.$c) || c.$c < 0 || c.$c >= count) throw new Error(`${NOT_GEOMETRY}: a chunk reference names no chunk of the file`);
      if (named.has(c.$c)) throw new Error(`${NOT_GEOMETRY}: a chunk is named more than once`);
      if (c.n !== undefined && (c.n !== 'array' || c.t !== 'f64')) throw new Error(`${NOT_GEOMETRY}: only a float64 chunk is an array`);
      if (lens[c.$c]! % T.BYTES_PER_ELEMENT !== 0) throw new Error(`${NOT_GEOMETRY}: a chunk is no whole number of its elements`);
      named.add(c.$c);
      const view = new T(buf, offsets[c.$c]!, lens[c.$c]! / T.BYTES_PER_ELEMENT);
      return c.n === 'array' ? Array.from(view) : view;
    }
    return v;
  });
}

/** `bytes` gzipped, where the browser can (`CompressionStream`); as they are where it cannot (marked by the magic). */
export async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') return bytes;
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** What an unpack past the bound says (`gunzip`, `unpackedSize`), and then the bound. */
export const GEOMETRY_TOO_LARGE = 'the geometry is too large once unpacked';
const pastBound = (max: number): Error => new Error(`${GEOMETRY_TOO_LARGE} (the most is ${Math.round(max / (1024 * 1024))} MB)`);
/** What bytes that are gzip by their first two and do not unpack say. */
export const GEOMETRY_NOT_GZIP = 'the geometry does not unpack';

const isGzip = (bytes: Uint8Array): boolean => bytes[0] === 0x1f && bytes[1] === 0x8b;
/**
 * `bytes` (gzip) unpacked within `max`, by the page's one bounded inflate (`../../png` `inflateBounded`, GX-27): the
 * input is FED a slice at a time (`INFLATE_SLICE_BYTES`, 16 KiB), each slice's output read before the next is written,
 * and no slice follows once the output has passed `max`. That is the bound: a browser inflates a whole input chunk
 * before it gives any output back (the Compression Streams spec; Chromium's and Firefox's transformers), so counting
 * the output of a gzip handed over whole would stop nothing -- 16 MiB of gzip is about 16 GB in one step. Fed in
 * slices, no more is unpacked than `max` and what the slices in flight give (deflate expands a slice by about 1032
 * times at most: some 17 MiB a slice). `drop` counts the output without holding it.
 */
async function inflateGzip(bytes: Uint8Array, max: number, drop: boolean): Promise<{ size: number; out: Uint8Array }> {
  const stats = { fed: 0, out: 0 };
  const out = await inflateSliced(bytes, 'gzip', max, { stats, drop });
  if (out === 'over') throw pastBound(max);
  if (out === 'bad') throw new Error(GEOMETRY_NOT_GZIP);
  return { size: stats.out, out };
}

/**
 * `gzip`'s bytes back: gunzipped when they are gzip (0x1f 0x8b), else as they are. Refused (`GEOMETRY_TOO_LARGE`) past
 * `max` unpacked bytes; `GEOMETRY_NOT_GZIP` when they do not unpack. The result is a plain `Uint8Array` at offset 0
 * over a buffer of exactly its length, as it always was.
 */
export async function gunzip(bytes: Uint8Array, max: number = GEOMETRY_INFLATED_MAX): Promise<Uint8Array> {
  if (!isGzip(bytes)) {
    if (bytes.length > max) throw pastBound(max);
    return bytes;
  }
  return (await inflateGzip(bytes, max, false)).out;
}

/**
 * How large `bytes` are once unpacked, without holding them: what a reader asks before it lets an asset be kept
 * (`../layoutFile` `readLayoutFile`). Refused as `gunzip` refuses.
 */
export async function unpackedSize(bytes: Uint8Array, max: number = GEOMETRY_INFLATED_MAX): Promise<number> {
  if (!isGzip(bytes)) {
    if (bytes.length > max) throw pastBound(max);
    return bytes.length;
  }
  return (await inflateGzip(bytes, max, true)).size;
}
