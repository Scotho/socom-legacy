import { addCorner, addFace, addVert, cross, dot, emptyMesh, length, newStyleSlot, polygonNormal, sub, vertPos, type EditMesh } from './editMesh';

/**
 * A model (`.glb`) taken in as map geometry (phase 3 of "Forge: custom map projects and builds", the owner, 2026-11-27: a
 * Geometry asset type; a browser adaptation with no original -- the game has no editor): its triangles made the Forge's
 * editable faces (`./editMesh`), so the geometry tools edit them as they edit a block, and the map's geometry file keeps
 * them. Read here, not through three's loader, so it is the same in a test as on the page:
 * - glTF 2.0 metres, +Y up (as an imported prop's, `../projectAssets` `importedPropDefinition`), scaled to game units by
 *   `unitsPerMetre`; every node's transform applied, a mirroring one's triangles turned back over;
 * - a point a position (points at one place welded, so a seam moves as one), a corner a vertex's uv, colour and normal;
 * - each material a style slot (`newStyleSlot`): its base colour texture's image a texture named by `textureOf`, its
 *   colour factor and the vertex colours on the corners (1.0 the PS2's unity, as the editor's colours are), double sided
 *   drawn uncut;
 * - glTF's V turned over (`1 - v`): its V = 0 is the image's top, the world's texture tables hold row 0 at the image's
 *   foot (`../projectAssets` `decodeImageRgba`).
 * - the model's own polygons (the owner, 2026-11-27: "import as it is, not triangulation"; a build triangulates, as it
 *   does every face, `./worldMesh` `compileMesh`): glTF holds triangles alone, so each polygon is rebuilt from the
 *   triangles its exporter wrote for it (`polygonsOf`).
 * Only triangles (mode 4) are taken; a sparse accessor, an outside buffer or an image by address is refused.
 */

export class GlbGeometryError extends Error { constructor(reason: string) { super(reason); this.name = 'GlbGeometryError'; } }

/** An image the model carries (a `bufferView` image), by its index in the model's `images`. */
export interface GlbImage { index: number; name: string; mime: string; bytes: Uint8Array }

interface Gltf {
  extensionsUsed?: string[];
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  materials?: { name?: string; doubleSided?: boolean; pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: { index: number } } }[];
  textures?: { source?: number }[];
  images?: { name?: string; mimeType?: string; bufferView?: number; uri?: string }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; normalized?: boolean; count: number; type: string; sparse?: unknown }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  buffers?: { byteLength: number; uri?: string }[];
}

const GLB_MAGIC = 0x46546c67, CHUNK_JSON = 0x4e4f534a, CHUNK_BIN = 0x004e4942;
const SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readGlb(bytes: Uint8Array): { json: Gltf; bin: Uint8Array | null } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2) throw new GlbGeometryError('not a glTF 2.0 binary (.glb)');
  let at = 12, json: Gltf | null = null, bin: Uint8Array | null = null;
  while (at + 8 <= bytes.length) {
    const len = dv.getUint32(at, true), type = dv.getUint32(at + 4, true);
    const body = bytes.subarray(at + 8, at + 8 + len);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(body)) as Gltf;
    else if (type === CHUNK_BIN && !bin) bin = body;
    at += 8 + len;
  }
  if (!json) throw new GlbGeometryError('the .glb has no JSON chunk');
  for (const b of json.buffers ?? []) if (b.uri !== undefined) throw new GlbGeometryError('the .glb names a buffer outside the file');
  return { json, bin };
}

function viewBytes(g: Gltf, bin: Uint8Array | null, index: number): { bytes: Uint8Array; stride: number | undefined } {
  const v = g.bufferViews?.[index];
  if (!v || v.buffer !== 0 || !bin) throw new GlbGeometryError('a buffer view outside the file');
  const start = v.byteOffset ?? 0;
  if (start + v.byteLength > bin.length) throw new GlbGeometryError('a buffer view past the end of the file');
  return { bytes: bin.subarray(start, start + v.byteLength), stride: v.byteStride };
}

/** An accessor's values as numbers, `size` a row (normalized integers to 0..1 or -1..1). */
function accessor(g: Gltf, bin: Uint8Array | null, index: number): { values: number[]; size: number; count: number } {
  const a = g.accessors?.[index];
  if (!a) throw new GlbGeometryError('an accessor the file does not hold');
  if (a.sparse) throw new GlbGeometryError('a sparse accessor (not read)');
  const size = SIZE[a.type];
  if (!size) throw new GlbGeometryError(`an accessor of type ${a.type}`);
  const values = new Array<number>(a.count * size).fill(0);
  if (a.bufferView === undefined) return { values, size, count: a.count };
  const { bytes, stride } = viewBytes(g, bin, a.bufferView);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const comp: Record<number, [number, (o: number) => number, number]> = {
    5120: [1, (o) => dv.getInt8(o), 127], 5121: [1, (o) => dv.getUint8(o), 255], 5122: [2, (o) => dv.getInt16(o, true), 32767],
    5123: [2, (o) => dv.getUint16(o, true), 65535], 5125: [4, (o) => dv.getUint32(o, true), 4294967295], 5126: [4, (o) => dv.getFloat32(o, true), 1],
  };
  const c = comp[a.componentType];
  if (!c) throw new GlbGeometryError(`an accessor of component type ${a.componentType}`);
  const [w, read, max] = c;
  const step = stride ?? w * size;
  const base = a.byteOffset ?? 0;
  if (a.count && base + (a.count - 1) * step + w * size > bytes.length) throw new GlbGeometryError('an accessor past its buffer view');
  for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) {
    const v = read(base + i * step + k * w);
    values[i * size + k] = a.normalized && a.componentType !== 5126 ? Math.max(v / max, -1) : v;
  }
  return { values, size, count: a.count };
}

type Mat = number[];
const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul = (a: Mat, b: Mat): Mat => {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
};
function localMatrix(n: NonNullable<Gltf['nodes']>[number]): Mat {
  if (n.matrix && n.matrix.length === 16) return [...n.matrix];
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sx!, (2 * (x! * y! + z! * w!)) * sx!, (2 * (x! * z! - y! * w!)) * sx!, 0,
    (2 * (x! * y! - z! * w!)) * sy!, (1 - 2 * (x! * x! + z! * z!)) * sy!, (2 * (y! * z! + x! * w!)) * sy!, 0,
    (2 * (x! * z! + y! * w!)) * sz!, (2 * (y! * z! - x! * w!)) * sz!, (1 - 2 * (x! * x! + y! * y!)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ];
}
/** The upper 3x3's inverse transpose (column-major 3x3), and its determinant. */
function normalMatrix(m: Mat): { n: number[]; det: number } {
  const a = m[0]!, b = m[4]!, c = m[8]!, d = m[1]!, e = m[5]!, f = m[9]!, g = m[2]!, h = m[6]!, i = m[10]!;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const k = det ? 1 / det : 0;
  // inverse (row-major) then transposed, stored column-major: the cofactor matrix over det.
  const cof = [(e * i - f * h), -(d * i - f * g), (d * h - e * g), -(b * i - c * h), (a * i - c * g), -(a * h - b * g), (b * f - c * e), -(a * f - c * d), (a * e - b * d)];
  // `cof` (row-major) over det is the inverse transpose; stored column-major, (row r, column c) at c * 3 + r.
  return { n: [cof[0]!, cof[3]!, cof[6]!, cof[1]!, cof[4]!, cof[7]!, cof[2]!, cof[5]!, cof[8]!].map((v) => v * k), det };
}

/** The images a model carries in its own buffer, by index (an image by address left out). */
export function glbImages(bytes: Uint8Array): GlbImage[] {
  const { json, bin } = readGlb(bytes);
  const out: GlbImage[] = [];
  (json.images ?? []).forEach((im, index) => {
    if (im.bufferView === undefined || !im.mimeType) return;
    try { out.push({ index, name: im.name ?? `image${index}`, mime: im.mimeType, bytes: viewBytes(json, bin, im.bufferView).bytes.slice() }); } catch { /* left out */ }
  });
  return out;
}

/** The image a material's base colour texture shows (its index in `images`), or null, by material index. */
export function glbMaterialImages(bytes: Uint8Array): (number | null)[] {
  const { json } = readGlb(bytes);
  return (json.materials ?? []).map((m) => {
    const t = m.pbrMetallicRoughness?.baseColorTexture?.index;
    const src = t === undefined ? undefined : json.textures?.[t]?.source;
    return src === undefined ? null : src;
  });
}

/** The cosine two triangles' facings are within to be one polygon's (about 0.8 degrees). */
const PLANAR_COS = 0.9999;
/** The sine a corner's turn is under to be a straight one (about 0.06 degrees): no exporter's polygon has one. */
const STRAIGHT_SIN = 1e-3;

/**
 * A primitive's triangles (corner triples, in file order) back as the polygons they were cut from. An exporter writes
 * a polygon's triangles one after another, and inside one polygon two triangles share their edge's corners (the same
 * vertex: one uv, colour and normal across it), so a triangle joins the polygon before it where:
 * - `ngon` (the file uses FB_ngon_encoding): it starts at the same vertex as that polygon's first triangle -- the
 *   extension's own mark of one polygon, exact;
 * - else: it shares an edge's two corners with it, faces as it does (`PLANAR_COS`), the same material (one primitive),
 *   its third point new, and the joined ring turns at every corner (`STRAIGHT_SIN`) -- two of a grid's quads side by side
 *   join with a straight corner either end of the edge between them, so they stay two.
 * A ring a polygon cannot be (a triangle sharing no edge) starts a polygon of its own.
 */
function polygonsOf(mesh: EditMesh, tris: readonly { corners: number[]; first: number }[], ngon: boolean): number[][] {
  const out: number[][] = [];
  let ring: number[] | null = null, first = -1, facing: number[] = [0, 0, 0];
  const pointOf = (c: number): number[] => vertPos(mesh, mesh.cVert[c]!);
  const turns = (r: readonly number[], at: readonly number[]): boolean => at.every((i) => {
    const a = pointOf(r[(i + r.length - 1) % r.length]!), b = pointOf(r[i]!), c = pointOf(r[(i + 1) % r.length]!);
    const e1 = sub(b, a), e2 = sub(c, b);
    const l = length(e1) * length(e2);
    return l > 0 && (length(cross(e1, e2)) / l > STRAIGHT_SIN || dot(e1, e2) < 0);
  });
  const join = (r: number[], t: readonly number[]): number[] | null => {
    for (let k = 0; k < 3; k++) {
      const a = t[k]!, b = t[(k + 1) % 3]!, c = t[(k + 2) % 3]!;
      // The polygon's edge b -> a (its winding the triangle's): c goes in between.
      const i = r.findIndex((x, j) => x === b && r[(j + 1) % r.length] === a);
      if (i < 0) continue;
      if (r.some((x) => mesh.cVert[x] === mesh.cVert[c])) return null;
      const joined = [...r.slice(0, i + 1), c, ...r.slice(i + 1)];
      if (ngon) return joined;
      const at = [i, i + 1, (i + 2) % joined.length];
      return turns(joined, at) ? joined : null;
    }
    return null;
  };
  for (const t of tris) {
    const n = polygonNormal(t.corners.map(pointOf));
    if (ring && (ngon ? t.first === first : dot(n, facing) >= PLANAR_COS)) {
      const joined = join(ring, t.corners);
      if (joined) { ring = joined; continue; }
    }
    if (ring) out.push(ring);
    ring = [...t.corners]; first = t.first; facing = n;
  }
  if (ring) out.push(ring);
  return out;
}

export interface GlbGeometryOptions {
  /** Game units a metre (`1 / metresPerUnit`). */
  unitsPerMetre: number;
  /** The texture name a model's image is drawn with (by its index in `images`), or null for none. */
  textureOf?: (image: number) => string | null;
  /** The most triangles taken (more refused). */
  maxTriangles?: number;
  /** Points closer than this (game units) welded into one. */
  weld?: number;
}

/**
 * The model as one editable mesh of its own polygons, in game units: `triangles` the file's (what `maxTriangles` counts),
 * `faces` the polygons made of them. Refused (`GlbGeometryError`) when it will not read.
 */
export function glbGeometry(bytes: Uint8Array, options: GlbGeometryOptions): { mesh: EditMesh; triangles: number; faces: number } {
  const { json, bin } = readGlb(bytes);
  const ngon = (json.extensionsUsed ?? []).includes('FB_ngon_encoding');
  const k = options.unitsPerMetre;
  const weld = options.weld ?? 1e-4;
  const mesh = emptyMesh();
  const slotOf = new Map<number, number>();
  const materialImage = (json.materials ?? []).map((m) => {
    const t = m.pbrMetallicRoughness?.baseColorTexture?.index;
    const src = t === undefined ? undefined : json.textures?.[t]?.source;
    return src === undefined ? null : src;
  });
  const slot = (material: number | undefined): number => {
    const key = material ?? -1;
    let s = slotOf.get(key);
    if (s === undefined) {
      const image = material === undefined ? null : materialImage[material] ?? null;
      const slotted = newStyleSlot(image === null ? null : options.textureOf?.(image) ?? null, mesh.styles.length);
      if (material !== undefined && json.materials?.[material]?.doubleSided) slotted.style.cull = false;
      mesh.styles.push(slotted);
      s = mesh.styles.length - 1;
      slotOf.set(key, s);
    }
    return s;
  };
  const points = new Map<string, number>();
  const pointAt = (p: readonly number[]): number => {
    const key = p.map((v) => Math.round(v / weld)).join(',');
    let v = points.get(key);
    if (v === undefined) { v = addVert(mesh, p); points.set(key, v); }
    return v;
  };
  let triangles = 0, faces = 0;
  const visit = (node: number, parent: Mat, seen: Set<number>): void => {
    const n = json.nodes?.[node];
    if (!n || seen.has(node)) return;
    seen.add(node);
    const world = mul(parent, localMatrix(n));
    if (n.mesh !== undefined) {
      const { n: nm, det } = normalMatrix(world);
      for (const prim of json.meshes?.[n.mesh]?.primitives ?? []) {
        if ((prim.mode ?? 4) !== 4 || prim.attributes['POSITION'] === undefined) continue;
        const pos = accessor(json, bin, prim.attributes['POSITION']);
        const nor = prim.attributes['NORMAL'] !== undefined ? accessor(json, bin, prim.attributes['NORMAL']) : null;
        const uv = prim.attributes['TEXCOORD_0'] !== undefined ? accessor(json, bin, prim.attributes['TEXCOORD_0']) : null;
        const col = prim.attributes['COLOR_0'] !== undefined ? accessor(json, bin, prim.attributes['COLOR_0']) : null;
        const idx = prim.indices !== undefined ? accessor(json, bin, prim.indices).values : Array.from({ length: pos.count }, (_, i) => i);
        if (options.maxTriangles !== undefined && triangles + idx.length / 3 > options.maxTriangles) throw new GlbGeometryError(`over ${options.maxTriangles} triangles`);
        const factor = (prim.material !== undefined ? json.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorFactor : undefined) ?? [1, 1, 1, 1];
        const style = slot(prim.material);
        // Each vertex placed in the world, and its normal (the model's own, else the faces' about it).
        const at: number[][] = [];
        for (let i = 0; i < pos.count; i++) {
          const x = pos.values[i * 3]!, y = pos.values[i * 3 + 1]!, z = pos.values[i * 3 + 2]!;
          at.push([0, 1, 2].map((r) => (world[r]! * x + world[4 + r]! * y + world[8 + r]! * z + world[12 + r]!) * k));
        }
        const normals: number[][] = [];
        if (nor) for (let i = 0; i < pos.count; i++) {
          const x = nor.values[i * 3]!, y = nor.values[i * 3 + 1]!, z = nor.values[i * 3 + 2]!;
          const v = [0, 1, 2].map((r) => nm[r]! * x + nm[3 + r]! * y + nm[6 + r]! * z);
          const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
          normals.push(v.map((c) => c / l));
        } else {
          for (let i = 0; i < pos.count; i++) normals.push([0, 0, 0]);
          for (let t = 0; t + 2 < idx.length; t += 3) {
            const [a, b, c] = [at[idx[t]!]!, at[idx[t + 1]!]!, at[idx[t + 2]!]!];
            const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], w = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
            const f = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!].map((v) => (det < 0 ? -v : v));
            for (const i of [idx[t]!, idx[t + 1]!, idx[t + 2]!]) for (let r = 0; r < 3; r++) normals[i]![r]! += f[r]!;
          }
          for (const v of normals) {
            const l = Math.hypot(v[0]!, v[1]!, v[2]!);
            if (l) for (let r = 0; r < 3; r++) v[r] = v[r]! / l; else v.splice(0, 3, 0, 1, 0);   // a point of no face: up
          }
        }
        const corners = new Map<number, number>();
        const cornerOf = (i: number): number => {
          let c = corners.get(i);
          if (c === undefined) {
            const rgba = [0, 1, 2, 3].map((r) => (factor[r] ?? 1) * (col ? (r < col.size ? col.values[i * col.size + r]! : 1) : 1));
            c = addCorner(mesh, pointAt(at[i]!), { uv: uv ? [uv.values[i * 2]!, 1 - uv.values[i * 2 + 1]!] : [0, 0], color: rgba, normal: normals[i]! });
            corners.set(i, c);
          }
          return c;
        };
        const tris: { corners: number[]; first: number }[] = [];
        for (let t = 0; t + 2 < idx.length; t += 3) {
          const tri = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
          if (tri.some((i) => i >= pos.count)) throw new GlbGeometryError('an index past its positions');
          const first = tri[0]!;
          if (det < 0) tri.reverse();
          const cs = tri.map(cornerOf);
          // A triangle whose corners weld to one point or two draws nothing: left out.
          if (new Set(cs.map((c) => mesh.cVert[c])).size < 3) continue;
          tris.push({ corners: cs, first });
          triangles++;
        }
        for (const ring of polygonsOf(mesh, tris, ngon)) { addFace(mesh, ring, style); faces++; }
      }
    }
    for (const c of n.children ?? []) visit(c, world, seen);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  const roots = scene?.nodes ?? (json.nodes ?? []).map((_, i) => i).filter((i) => !(json.nodes ?? []).some((n) => n.children?.includes(i)));
  const seen = new Set<number>();
  for (const r of roots) visit(r, IDENTITY, seen);
  if (!triangles) throw new GlbGeometryError('the model has no triangles to take');
  return { mesh, triangles, faces };
}
