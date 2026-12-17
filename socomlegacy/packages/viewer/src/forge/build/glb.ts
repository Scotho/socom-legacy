import type { LoadedMesh } from '../../loadMap';

/**
 * The build's visual member (phase 2 of "Forge: custom map projects and builds"; a browser adaptation with no
 * original): a map's world draws (`LoadedMesh[]`, what `../geometry/world` `compileGeometry` gives the page) written as
 * one binary glTF 2.0 file, and read back to the same draws. A standard GLB, in metres with +Y up, so any glTF tool
 * opens it; the engine reads it back through `worldOfGlb`, never through a general loader, so a draw keeps every flag
 * the page's world draw reads.
 *
 * - one mesh a draw, one triangle primitive: `POSITION` (metres), `TEXCOORD_0` (the draw's uvs as they are: unflipped,
 *   `MeshData.uvs`), `COLOR_0` (rgba floats, 1.0 the PS2's unity: `MeshData.colors`), `NORMAL` when the draw has them,
 *   `_CENTROID` when it has them (PF-30's detail centroids), u32 indices;
 * - one material a texture name, named by it, with no image: **no pixels travel**. The texture is a name the player's
 *   own disc resolves (the base's library map's), as a layout names a disc prop;
 * - the draw's style (every `LoadedMesh` field but its arrays) in the mesh's `extras.s2uDraw`. Left out: `faceNormals`
 *   (a draw's stored face normals: null on read, as on an edited draw) and `cells` (the library map's grid cells, which
 *   an authored map's grid does not share: absent, a draw built by hand).
 */

/** `glTF` little-endian; the JSON and BIN chunk types (the glTF 2.0 specification, section 4.4). */
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
/** The generator the asset names. */
export const GLB_GENERATOR = 'SOCOM Legacy Forge build';

/** The array fields of a draw: written as accessors, never as style. */
const ARRAYS = new Set(['positions', 'uvs', 'colors', 'normals', 'faceNormals', 'indices', 'centroids', 'cells']);
const FLOAT = 5126, UINT = 5125;
const ARRAY_BUFFER = 34962, ELEMENT_ARRAY_BUFFER = 34963;

interface Accessor { bufferView: number; componentType: number; count: number; type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4'; min?: number[]; max?: number[] }

/** The draws as a GLB, positions scaled by `metresPerUnit` (game units to metres). */
export function worldGlb(draws: readonly LoadedMesh[], metresPerUnit: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const bufferViews: { buffer: 0; byteOffset: number; byteLength: number; target: number }[] = [];
  const accessors: Accessor[] = [];
  const view = (bytes: Uint8Array, target: number): number => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); offset += pad; }
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
    chunks.push(bytes);
    offset += bytes.length;
    return bufferViews.length - 1;
  };
  const floats = (a: Float32Array, type: Accessor['type'], size: number, bounds = false): number => {
    const acc: Accessor = { bufferView: view(new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength)), ARRAY_BUFFER), componentType: FLOAT, count: a.length / size, type };
    if (bounds) {
      const min = Array<number>(size).fill(Infinity), max = Array<number>(size).fill(-Infinity);
      for (let i = 0; i < a.length; i++) { const k = i % size; if (a[i]! < min[k]!) min[k] = a[i]!; if (a[i]! > max[k]!) max[k] = a[i]!; }
      if (a.length) { acc.min = min; acc.max = max; }
    }
    accessors.push(acc);
    return accessors.length - 1;
  };
  const materials: { name: string; pbrMetallicRoughness: { baseColorFactor: number[]; metallicFactor: number; roughnessFactor: number }; extras: { s2uTexture: string | null } }[] = [];
  const materialOf = new Map<string, number>();
  const meshes: unknown[] = [];
  for (const d of draws) {
    const positions = new Float32Array(d.positions.length);
    for (let i = 0; i < positions.length; i++) positions[i] = d.positions[i]! * metresPerUnit;
    const attributes: Record<string, number> = {
      POSITION: floats(positions, 'VEC3', 3, true),
      TEXCOORD_0: floats(d.uvs, 'VEC2', 2),
      COLOR_0: floats(d.colors, 'VEC4', 4),
      ...(d.normals ? { NORMAL: floats(d.normals, 'VEC3', 3) } : {}),
      ...(d.centroids ? { _CENTROID: floats(scaled(d.centroids, metresPerUnit), 'VEC3', 3) } : {}),
    };
    const idx = Uint32Array.from(d.indices);
    accessors.push({ bufferView: view(new Uint8Array(idx.buffer), ELEMENT_ARRAY_BUFFER), componentType: UINT, count: idx.length, type: 'SCALAR' });
    const indices = accessors.length - 1;
    const key = d.textureName ?? '';
    let material = materialOf.get(key);
    if (material === undefined) {
      material = materials.length;
      materialOf.set(key, material);
      materials.push({ name: d.textureName ?? 'untextured', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 }, extras: { s2uTexture: d.textureName } });
    }
    const style: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(d)) if (!ARRAYS.has(k) && v !== undefined) style[k] = v;
    meshes.push({ name: `draw_${meshes.length}`, primitives: [{ attributes, indices, material, mode: 4 }], extras: { s2uDraw: style } });
  }
  const bin = new Uint8Array(offset + ((4 - (offset % 4)) % 4));
  let at = 0;
  for (const c of chunks) { bin.set(c, at); at += c.length; }
  const gltf = {
    asset: { version: '2.0', generator: GLB_GENERATOR },
    scene: 0, scenes: [{ nodes: meshes.map((_, i) => i) }], nodes: meshes.map((_, i) => ({ mesh: i })),
    meshes, materials, accessors, bufferViews, buffers: [{ byteLength: bin.length }],
  };
  return glbOf(gltf, bin);
}

const scaled = (a: Float32Array, k: number): Float32Array => { const o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i]! * k; return o; };

function glbOf(json: unknown, bin: Uint8Array): Uint8Array {
  let text = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (text.length % 4)) % 4;
  if (jsonPad) { const t = new Uint8Array(text.length + jsonPad).fill(0x20); t.set(text); text = t; }
  const total = 12 + 8 + text.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, text.length, true); dv.setUint32(16, CHUNK_JSON, true); out.set(text, 20);
  const b = 20 + text.length;
  dv.setUint32(b, bin.length, true); dv.setUint32(b + 4, CHUNK_BIN, true); out.set(bin, b + 8);
  return out;
}

/** A GLB refused by `worldOfGlb`, with its reason. */
export class GlbError extends Error { constructor(reason: string) { super(reason); this.name = 'GlbError'; } }

/**
 * The draws a `worldGlb` file holds, positions back in game units (`metresPerUnit`). Refused (`GlbError`): another
 * container, a JSON or BIN chunk out of place, an accessor past its view, a mesh with no `s2uDraw` style.
 */
export function worldOfGlb(bytes: Uint8Array, metresPerUnit: number): LoadedMesh[] {
  if (bytes.length < 20) throw new GlbError('not a GLB: too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2) throw new GlbError('not a glTF 2.0 binary');
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLen > bytes.length) throw new GlbError('the GLB has no JSON chunk first');
  let gltf: { meshes?: { primitives: { attributes: Record<string, number>; indices: number; material?: number }[]; extras?: { s2uDraw?: Record<string, unknown> } }[];
    accessors?: Accessor[]; bufferViews?: { byteOffset?: number; byteLength: number }[] };
  try { gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))); } catch { throw new GlbError('the GLB\'s JSON does not parse'); }
  const b = 20 + jsonLen;
  let bin: Uint8Array = new Uint8Array(0);
  if (b + 8 <= bytes.length) {
    const binLen = dv.getUint32(b, true);
    if (dv.getUint32(b + 4, true) !== CHUNK_BIN || b + 8 + binLen > bytes.length) throw new GlbError('the GLB\'s BIN chunk is out of place');
    bin = bytes.subarray(b + 8, b + 8 + binLen);
  }
  const accessor = (i: number | undefined, componentType: number, size: number): ArrayBuffer | null => {
    if (i === undefined) return null;
    const a = gltf.accessors?.[i];
    const v = a ? gltf.bufferViews?.[a.bufferView] : undefined;
    if (!a || !v || a.componentType !== componentType) throw new GlbError(`accessor ${i} is not what a draw carries`);
    const start = v.byteOffset ?? 0, length = a.count * size * 4;
    if (length > v.byteLength || start + length > bin.length) throw new GlbError(`accessor ${i} runs past its data`);
    return bin.slice(start, start + length).buffer;
  };
  const f32 = (i: number | undefined, size: number): Float32Array | null => { const buf = accessor(i, FLOAT, size); return buf ? new Float32Array(buf) : null; };
  return (gltf.meshes ?? []).map((m, n) => {
    const p = m.primitives[0];
    const style = m.extras?.s2uDraw;
    if (!p || !style) throw new GlbError(`mesh ${n} is not a Forge build's draw`);
    const pos = f32(p.attributes['POSITION'], 3);
    const uvs = f32(p.attributes['TEXCOORD_0'], 2);
    const colors = f32(p.attributes['COLOR_0'], 4);
    const indices = accessor(p.indices, UINT, 1);
    if (!pos || !uvs || !colors || !indices) throw new GlbError(`mesh ${n} lacks a position, uv, colour or index`);
    const positions = scaled(pos, 1 / metresPerUnit);
    const centroids = f32(p.attributes['_CENTROID'], 3);
    return {
      ...style,
      positions, uvs, colors, normals: f32(p.attributes['NORMAL'], 3), faceNormals: null, indices: new Uint32Array(indices),
      ...(centroids ? { centroids: scaled(centroids, 1 / metresPerUnit) } : {}),
    } as LoadedMesh;
  });
}
