/** A GLB made in a test (no disc read): one quad in metres, one embedded PNG-typed image. */

export interface Shape { pos: number[]; idx: number[]; extensionsUsed?: string[] }
/** One quad (two triangles sharing an edge), lying flat, facing up. */
export const QUAD: Shape = { pos: [0, 0, 0, 2, 0, 0, 2, 0, 2, 0, 0, 2], idx: [0, 2, 1, 0, 3, 2] };

/** A GLB of `shape` (one quad unless given), metres, with `node` its node and one embedded PNG-typed image. */
export function quadGlb(node: Record<string, unknown> = {}, buffers?: unknown[], shape: Shape = QUAD, extra: Record<string, unknown> = {}): Uint8Array {
  const pos = new Float32Array(shape.pos);
  const uv = shape === QUAD ? new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]) : new Float32Array((shape.pos.length / 3) * 2);
  const idx = new Uint16Array(shape.idx);
  const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const parts = [pos, uv, idx, image].map((a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  const views: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  let off = 0;
  const chunks: Uint8Array[] = [];
  for (const p of parts) { const pad = (4 - (off % 4)) % 4; if (pad) { chunks.push(new Uint8Array(pad)); off += pad; } views.push({ buffer: 0, byteOffset: off, byteLength: p.length }); chunks.push(p); off += p.length; }
  const bin = new Uint8Array(off + ((4 - (off % 4)) % 4));
  let at = 0;
  for (const c of chunks) { bin.set(c, at); at += c.length; }
  const json = {
    asset: { version: '2.0' }, ...(shape.extensionsUsed ? { extensionsUsed: shape.extensionsUsed } : {}), scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, ...node }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, doubleSided: true }], textures: [{ source: 0 }],
    images: [{ mimeType: 'image/png', bufferView: 3 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3' }, { bufferView: 1, componentType: 5126, count: pos.length / 3, type: 'VEC2' }, { bufferView: 2, componentType: 5123, count: idx.length, type: 'SCALAR' }],
    bufferViews: views, buffers: buffers ?? [{ byteLength: bin.length }], ...extra,
  };
  let text = new TextEncoder().encode(JSON.stringify(json));
  const jp = (4 - (text.length % 4)) % 4;
  if (jp) { const t = new Uint8Array(text.length + jp).fill(0x20); t.set(text); text = t; }
  const out = new Uint8Array(12 + 8 + text.length + 8 + bin.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, text.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(text, 20);
  dv.setUint32(20 + text.length, bin.length, true); dv.setUint32(24 + text.length, 0x004e4942, true); out.set(bin, 28 + text.length);
  return out;
}
