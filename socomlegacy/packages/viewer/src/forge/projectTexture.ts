import {
  PROJECT_TEXTURE_LEGACY_FILE, projectAssetStem, sha256Hex, writeForgeAsset,
  type ForgeAsset, type ForgeAssetJson, type ForgeAssetSource, type ProjectEntry,
} from '@s2u/creator-contracts';
import { crc32, PNG_SIGNATURE } from '../png';

/**
 * A project's texture as its `.forgeasset` (`@s2u/creator-contracts` `forgeAsset.ts`; a browser adaptation with no
 * original). The Forge's owner (crispy, OT.R112), 2026-12-19: "All assets we import must save as a .forgeasset file ...
 * they should be converted into a engine ready format", "for textures internally you can stored them with whatever format
 * you think is the best for compression", and "when we open the project, we don't have to decode everything again".
 *
 * The payload is one PNG (`image`, `image/png`): lossless, so the texels the import decoded are the texels every open
 * reads and every later upgrade starts from; each row filtered as a PNG encoder chooses (the least sum of its bytes as
 * signed), so it packs about as small as a lossless picture does. It is always 8-bit RGBA, not interlaced, and is read
 * back here by inflating it (`DecompressionStream`, the platform's zlib) and undoing the filters -- never through the
 * browser's image decode, whose canvas would round a see-through texel's colour. Its rows are the picture's top first,
 * as any PNG's; the world's texture table holds row 0 at the image's foot (`./projectAssets` `decodeImageRgba`), so they
 * are turned over each way here.
 *
 * Its `data`: `width`, `height`, and `opaque` (no texel below full alpha).
 */

export interface TextureRgba { width: number; height: number; data: Uint8ClampedArray }

/** The texture's file in the project: `textures/<name>.forgeasset`, its name the one its faces give it. */
/** Its file: `textures/<name without its extension>.forgeasset` (`projectAssetStem`); its name is the one inside it. */
export const projectTexturePath = (name: string): string => `textures/${projectAssetStem(name)}.forgeasset`;
/** The texture's PNG in its `.forgeasset`. */
export const TEXTURE_IMAGE_BLOB = 'image';

const BPP = 4;
const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Texels (row 0 the image's foot) as an 8-bit RGBA PNG, each row under the filter that packs it least. */
export async function encodeTexturePng(img: TextureRgba): Promise<Uint8Array> {
  const { width, height, data } = img;
  const stride = width * BPP;
  const raw = new Uint8Array(height * (stride + 1));
  const tries = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  const zero = new Uint8Array(stride);
  for (let r = 0; r < height; r++) {
    const row = data.subarray((height - 1 - r) * stride, (height - r) * stride);                    // top row first
    const up = r === 0 ? zero : data.subarray((height - r) * stride, (height - r + 1) * stride);
    let best = 0, bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const out = tries[f]!;
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const x = row[i]!, a = i >= BPP ? row[i - BPP]! : 0, b = up[i]!, c = i >= BPP ? up[i - BPP]! : 0;
        const v = (x - (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c))) & 0xff;
        out[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) { bestSum = sum; best = f; }
    }
    raw[r * (stride + 1)] = best;
    raw.set(tries[best]!, r * (stride + 1) + 1);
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
  head[8] = 8; head[9] = 6;                                   // 8 bits, RGBA; deflate, adaptive filters, not interlaced
  const parts = [PNG_SIGNATURE, chunk('IHDR', head), chunk('IDAT', zipped), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** An 8-bit RGBA PNG's texels, row 0 the image's foot; null for any other PNG, or bytes that are not one. */
export async function decodeTexturePng(bytes: Uint8Array): Promise<TextureRgba | null> {
  try {
    if (bytes.length < 8 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let width = 0, height = 0, at = 8, sawHead = false;
    const idat: Uint8Array[] = [];
    while (at + 8 <= bytes.length) {
      const len = dv.getUint32(at);
      const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      const body = bytes.subarray(at + 8, at + 8 + len);
      if (body.length !== len) return null;
      if (kind === 'IHDR') {
        width = dv.getUint32(at + 8); height = dv.getUint32(at + 12);
        if (body[8] !== 8 || body[9] !== 6 || body[10] !== 0 || body[11] !== 0 || body[12] !== 0 || !width || !height) return null;
        sawHead = true;
      } else if (kind === 'IDAT') idat.push(body);
      else if (kind === 'IEND') break;
      at += 12 + len;
    }
    if (!sawHead || !idat.length) return null;
    const raw = new Uint8Array(await new Response(new Blob(idat as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const stride = width * BPP;
    if (raw.length !== height * (stride + 1)) return null;
    const data = new Uint8ClampedArray(height * stride);
    let prev = new Uint8Array(stride);
    for (let r = 0; r < height; r++) {
      const f = raw[r * (stride + 1)]!;
      if (f > 4) return null;
      const row = raw.slice(r * (stride + 1) + 1, (r + 1) * (stride + 1));
      for (let i = 0; i < stride; i++) {
        const a = i >= BPP ? row[i - BPP]! : 0, b = prev[i]!, c = i >= BPP ? prev[i - BPP]! : 0;
        row[i] = (row[i]! + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c))) & 0xff;
      }
      data.set(row, (height - 1 - r) * stride);                                                   // the foot first
      prev = row;
    }
    return { width, height, data };
  } catch { return null; }
}

const isOpaque = (data: ArrayLike<number>): boolean => { for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) return false; return true; };

/** The file a texture was imported from, as its `.forgeasset` names it (never kept). */
export async function forgeAssetSourceOf(file: string, bytes: Uint8Array): Promise<ForgeAssetSource> {
  return { file: file.slice(0, 255) || 'file', size: bytes.length, sha256: await sha256Hex(bytes) };
}

/** A texture's `.forgeasset`: `rgba` (row 0 the image's foot) as its PNG, its size and whether it is solid. */
export async function textureForgeAsset(input: { name: string; rgba: TextureRgba; source?: ForgeAssetSource | null; settings?: ForgeAssetJson }): Promise<Uint8Array> {
  const { name, rgba } = input;
  return writeForgeAsset({
    kind: 'texture', name, source: input.source ?? null, settings: input.settings ?? {},
    data: { width: rgba.width, height: rgba.height, opaque: isOpaque(rgba.data) },
    blobs: [{ name: TEXTURE_IMAGE_BLOB, type: 'image/png', bytes: await encodeTexturePng(rgba) }],
  });
}

/** A texture `.forgeasset`'s texels (row 0 the image's foot) and whether it is solid; null when its PNG does not read. */
export async function textureOfForgeAsset(asset: ForgeAsset): Promise<{ rgba: TextureRgba; opaque: boolean } | null> {
  const png = asset.kind === 'texture' ? asset.blob(TEXTURE_IMAGE_BLOB) : null;
  const rgba = png ? await decodeTexturePng(png.bytes) : null;
  return rgba ? { rgba, opaque: typeof asset.data['opaque'] === 'boolean' ? asset.data['opaque'] : isOpaque(rgba.data) } : null;
}

const LEGACY_TYPES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

/**
 * An older project's loose images (`textures/<name>.png|jpg`, `PROJECT_TEXTURE_LEGACY_FILE`) turned into their
 * `.forgeasset`s, each naming the file it came from, the loose file dropped; written back on the project's next save.
 * One `decode` will not read is kept as it is and named in `failed`, never lost.
 */
export async function convertLegacyTextures(
  files: readonly ProjectEntry[],
  decode: (bytes: Uint8Array, type: string) => Promise<TextureRgba | null>,
): Promise<{ files: ProjectEntry[]; converted: string[]; failed: string[] }> {
  const converted: string[] = [], failed: string[] = [];
  const out: ProjectEntry[] = [];
  const made = new Map<string, ProjectEntry>();
  for (const f of files) {
    const m = PROJECT_TEXTURE_LEGACY_FILE.exec(f.path);
    if (!m) { out.push(f); continue; }
    const name = m[1]!;
    const rgba = await decode(f.bytes, LEGACY_TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream');
    if (!rgba) { failed.push(name); out.push(f); continue; }
    made.set(projectTexturePath(name), { path: projectTexturePath(name), bytes: await textureForgeAsset({ name, rgba, source: await forgeAssetSourceOf(name, f.bytes) }) });
    converted.push(name);
  }
  if (!made.size) return { files: [...files], converted, failed };
  return { files: [...out.filter((f) => !made.has(f.path)), ...made.values()], converted, failed };
}
