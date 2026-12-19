import type { TextureFlags } from '../materialSpec';
import { crc32, PNG_SIGNATURE } from '../png';

/**
 * An imported model's glTF alpha in the world's own terms (a browser adaptation, FG.R2: the disc has no glTF; the
 * Forge's owner (crispy, OT.R112), 2026-12-17: "make the converter honour alphaMode and alphaCutoff"). The world blends or
 * tests a texture by its `TextureFlags` (`../materialSpec` `materialSpec`): OPAQUE is a texture with no alpha (drawn
 * solid whatever its texels say), MASK the GS's alpha test at the material's cutoff (`GsState.alphaTest`, as the disc's
 * cutouts test GREATER 64: 0.5), BLEND a ramp blended source over (`graded`).
 */
export type GltfAlphaMode = 'OPAQUE' | 'MASK' | 'BLEND';
/** A material's alpha as glTF gives it: its mode (OPAQUE where none is named) and its cutoff (0.5 where none is). */
export interface MaterialAlpha { mode: GltfAlphaMode; cutoff: number }
export const GLTF_ALPHA_DEFAULT: MaterialAlpha = { mode: 'OPAQUE', cutoff: 0.5 };

/** What an image's texels say of its alpha: every texel solid, or a ramp (a texel between clear and solid) or a switch. */
export interface ImageAlpha { opaque: boolean; graded: boolean }
export function alphaOfPixels(data: ArrayLike<number>): ImageAlpha {
  let opaque = true, graded = false;
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i]!;
    if (a < 255) opaque = false;
    if (a > 0 && a < 255) { graded = true; break; }
  }
  return { opaque, graded };
}

const SOLID: TextureFlags = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };

/**
 * An image read with no mode of its own (a project's image, a build's): solid; a switch a cutout at the disc's 0.5
 * (`TextureFlags.graded`: "a ramp ... rather than a switch"); a ramp blended.
 */
export function imageTextureFlags(img: ImageAlpha): TextureFlags {
  if (img.opaque) return SOLID;
  return { bilinear: true, transparent: true, graded: img.graded, opaque: false, gs: null };
}

/** An image worn by a material of glTF alpha `a`: OPAQUE solid, MASK tested at its cutoff, BLEND blended (solid when it has no alpha). */
export function materialTextureFlags(a: MaterialAlpha, img: ImageAlpha): TextureFlags {
  if (a.mode === 'OPAQUE' || img.opaque) return SOLID;
  if (a.mode === 'BLEND') return { bilinear: true, transparent: true, graded: true, opaque: false, gs: null };
  return {
    bilinear: true, transparent: true, graded: false, opaque: false,
    gs: { blend: 'none', alphaTest: a.cutoff, depthTest: true, bilinear: true, mipmaps: false, levels: 0, wrapS: 'repeat', wrapT: 'repeat' },
  };
}

/**
 * The texels with mode `a` baked in, for an image that is kept as a file and read later with no mode (an imported
 * geometry model's project texture, which a build ships): OPAQUE every alpha solid, MASK each alpha clear or solid at the
 * cutoff (then read as a switch: `imageTextureFlags`); null for BLEND, whose texels already say it.
 */
export function bakeImageAlpha(data: Uint8ClampedArray, a: MaterialAlpha): Uint8ClampedArray | null {
  if (a.mode === 'BLEND') return null;
  const out = new Uint8ClampedArray(data);
  const at = a.cutoff * 255;
  for (let i = 3; i < out.length; i += 4) out[i] = a.mode === 'OPAQUE' || out[i]! >= at ? 255 : 0;
  return out;
}

/** RGBA texels (rows top first) as an 8-bit RGBA PNG: every scanline unfiltered, its data through the platform's zlib. */
export async function encodePngRgba(img: { width: number; height: number; data: ArrayLike<number> }): Promise<Uint8Array> {
  const { width, height, data } = img;
  const raw = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let k = 0; k < width * 4; k++) raw[y * (width * 4 + 1) + 1 + k] = data[y * width * 4 + k]!;
  }
  const zipped = new Uint8Array(await new Response(new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const chunk = (kind: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = kind.charCodeAt(i);
    out.set(body, 8);
    dv.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width); hv.setUint32(4, height);
  head[8] = 8; head[9] = 6;                                   // 8 bits, RGBA
  const parts = [PNG_SIGNATURE, chunk('IHDR', head), chunk('IDAT', zipped), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/**
 * An imported geometry model's image as the project keeps it, mode `a` baked in (`bakeImageAlpha`): the file as it came
 * where nothing changes (no alpha, or BLEND), else a PNG of the baked texels. `rgba` is `decodeImageRgba`'s (rows turned
 * over: row 0 the image's foot), turned back here.
 */
export async function importImageBytes(bytes: Uint8Array, rgba: { width: number; height: number; data: Uint8ClampedArray }, a: MaterialAlpha): Promise<Uint8Array> {
  if (alphaOfPixels(rgba.data).opaque) return bytes;
  const baked = bakeImageAlpha(rgba.data, a);
  if (!baked) return bytes;
  const row = rgba.width * 4;
  const top = new Uint8ClampedArray(baked.length);
  for (let y = 0; y < rgba.height; y++) top.set(baked.subarray((rgba.height - 1 - y) * row, (rgba.height - y) * row), y * row);
  return encodePngRgba({ width: rgba.width, height: rgba.height, data: top });
}
