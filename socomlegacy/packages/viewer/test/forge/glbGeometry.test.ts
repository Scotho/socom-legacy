import { describe, expect, it } from 'vitest';
import { glbGeometry, glbImages, GlbGeometryError } from '../../src/forge/geometry/glbGeometry';
import { emptyMesh, addVert, addCorner, addFace, newStyleSlot, polygonNormal, facePoints } from '../../src/forge/geometry/editMesh';
import { addObject, discCopies, foreignCopy, objectCopy, type WorldGeometry } from '../../src/forge/geometry/world';

/**
 * Phase 3 of "Forge: custom map projects and builds", the Geometry asset type (a browser adaptation, no original): a
 * model taken in as editable faces (`glbGeometry`), and another map's section copied as the disc's (`foreignCopy`). A GLB
 * made here; no disc read.
 */

interface Shape { pos: number[]; idx: number[]; extensionsUsed?: string[] }
/** One quad (two triangles sharing an edge), lying flat, facing up. */
const QUAD: Shape = { pos: [0, 0, 0, 2, 0, 0, 2, 0, 2, 0, 0, 2], idx: [0, 2, 1, 0, 3, 2] };

/** A GLB of `shape` (one quad unless given), metres, with `node` its node and one embedded PNG-typed image. */
function quadGlb(node: Record<string, unknown> = {}, buffers?: unknown[], shape: Shape = QUAD): Uint8Array {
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
    bufferViews: views, buffers: buffers ?? [{ byteLength: bin.length }],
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

describe('a model taken in as geometry', () => {
  it('scales metres to game units, welds shared points, and turns glTF\'s V over', () => {
    const { mesh, triangles } = glbGeometry(quadGlb(), { unitsPerMetre: 10, textureOf: () => 'concrete_0.png' });
    expect(triangles).toBe(2);
    expect(mesh.verts.length / 3).toBe(4);
    expect(Math.max(...mesh.verts)).toBeCloseTo(20);
    expect(mesh.styles.map((s) => [s.style.textureName, s.style.cull])).toEqual([['concrete_0.png', false]]);
    // Vertex 0's uv (0, 0) is the image's top in glTF: the world's tables put row 0 at its foot.
    expect([mesh.cUv[0], mesh.cUv[1]]).toEqual([0, 1]);
  });

  it('takes the model\'s own polygons back from its triangles, not the triangles', () => {
    const sizes = (shape: Shape): number[] => glbGeometry(quadGlb({}, undefined, shape), { unitsPerMetre: 1 }).mesh.faces.map((f) => f!.corners.length);
    // A quad's two triangles: one face of four corners.
    expect(sizes(QUAD)).toEqual([4]);
    // Two quads of a grid side by side (each written as its two triangles): two faces, never one with a straight corner.
    const grid: Shape = { pos: [0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 1, 1, 0, 1, 2, 0, 1], idx: [0, 4, 1, 0, 3, 4, 1, 4, 5, 1, 5, 2] };
    expect(sizes(grid)).toEqual([4, 4]);
    // A quad bent along its diagonal: two triangles, as it is (no face is drawn bent).
    const bent: Shape = { pos: [0, 0, 0, 2, 0, 0, 2, 1, 2, 0, 0, 2], idx: [0, 2, 1, 0, 3, 2] };
    expect(sizes(bent)).toEqual([3, 3]);
    // A hexagon written as FB_ngon_encoding's fan (one polygon: every triangle from its first vertex): one face of six.
    const hex = Array.from({ length: 6 }, (_, i) => [Math.cos((i * Math.PI) / 3), 0, -Math.sin((i * Math.PI) / 3)]).flat();
    const fan = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5];
    expect(sizes({ pos: hex, idx: fan, extensionsUsed: ['FB_ngon_encoding'] })).toEqual([6]);
    // The same fan without the extension: rebuilt as one polygon all the same (every corner turns).
    expect(sizes({ pos: hex, idx: fan })).toEqual([6]);
  });

  it('applies the node\'s transform, and a mirroring one keeps the faces facing out', () => {
    const plain = glbGeometry(quadGlb(), { unitsPerMetre: 1 }).mesh;
    const mirrored = glbGeometry(quadGlb({ scale: [-1, 1, 1], translation: [5, 0, 0] }), { unitsPerMetre: 1 }).mesh;
    const up = (m: typeof plain): number => polygonNormal(facePoints(m, 0))[1];
    expect(Math.sign(up(plain))).toBe(Math.sign(up(mirrored)));
    expect(Math.min(...mirrored.verts.filter((_, i) => i % 3 === 0))).toBeCloseTo(3);
  });

  it('lists its embedded images, and refuses an outside buffer or too many triangles', () => {
    expect(glbImages(quadGlb()).map((i) => [i.index, i.mime, i.bytes.length])).toEqual([[0, 'image/png', 8]]);
    expect(() => glbGeometry(quadGlb({}, [{ byteLength: 4, uri: 'https://example.invalid/x.bin' }]), { unitsPerMetre: 1 })).toThrow(GlbGeometryError);
    expect(() => glbGeometry(quadGlb(), { unitsPerMetre: 1, maxTriangles: 1 })).toThrow(GlbGeometryError);
    expect(() => glbGeometry(new Uint8Array(32), { unitsPerMetre: 1 })).toThrow(GlbGeometryError);
  });
});

describe('another map\'s section copied in', () => {
  it('keeps its faces and textures, drops its own map\'s draw places, and is marked the disc\'s through every copy', () => {
    const mesh = emptyMesh([{ ...newStyleSlot('deck', 0), style: { ...newStyleSlot('deck', 0).style, order: 7, cells: [3, 4] } as never, covered: [3] }]);
    const c = [0, 1, 2].map((i) => addCorner(mesh, addVert(mesh, [i, 0, i === 2 ? 1 : 0]), { uv: [0, 0], color: [1, 1, 1, 1], normal: [0, 1, 0] }));
    addFace(mesh, c, 0);
    const other: WorldGeometry = { objects: [], collision: null, ownerNodes: null };
    const o = addObject(other, { name: 'deck_2', kind: 'mesh', mesh });
    const copy = foreignCopy(other, o, { map: 'MP2', node: 'world:deck_2#0' })!;
    expect(copy.from).toEqual({ map: 'MP2', node: 'world:deck_2#0' });
    expect(copy.mesh.faces.filter(Boolean)).toHaveLength(1);
    const style = copy.mesh.styles[0]!;
    expect(style.style.textureName).toBe('deck');
    expect('cells' in style.style || 'covered' in style).toBe(false);
    expect(style.style.order).toBe(Number.MAX_SAFE_INTEGER);
    const here: WorldGeometry = { objects: [], collision: null, ownerNodes: null };
    const placed = addObject(here, copy);
    addObject(here, objectCopy(here, placed));
    expect(discCopies(here)).toHaveLength(2);
  });
});
