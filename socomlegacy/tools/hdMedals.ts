import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeDds } from '../packages/viewer/src/dds';
import { encodePng } from './png';

/**
 * LATER 1798 stage 2d (product track, an adaptation -- it changes nothing the game does; MISSION OT.R171 as narrowed:
 * "just the leaderboard icons"): the five rank medals of the SOCOM II HD texture pack by GoE SouL
 * (`packages/viewer/src/hdPackCredit.ts`), converted for the web leaderboard -- 128 px PNGs in `shared/medals-hd/`,
 * private only (H507; `workflow/public-export.json` leaves them out).
 *
 *   node --import tsx tools/hdMedals.ts <pack dir> <out dir>
 *
 * Each pinned payload is decoded as the runtime does (`dds.ts` `decodeDds`) and its decoded RGBA's sha256 checked against
 * the manifest entry's, as the runtime checks it (`hdTexturePack.ts`: the entry's `sha256` is the decode's, before the
 * alpha rescale; a mismatch refuses), its PS2 alpha rescaled as the runtime does (`hdTexturePack.ts` `fullAlpha`), turned top row first (`hudAssets.ts`
 * `flipRows`: the pack is keyed by the decode as stored, bottom row first), box-filtered 256 -> 128 with the colour
 * weighted by alpha, and written as `<out>/medal-<n>.png` (nothing outside `<out>`).
 */

export interface HdMedal {
  /** The medal's number on the route (`/api/medals/<n>.png`) and in CARD_ASSETS_DIR/medals. */
  n: number;
  rank: string;
  /** The disc's texture, 16x16 on the disc. */
  texture: string;
  /**
   * The pack's payload (256x256), its manifest entry's texture hash (`textureHash`: the pack manifest's `key` field, a PUBLIC
   * content hash of the disc texture the file replaces -- not a credential) and its decoded RGBA's `sha256`.
   */
  file: string;
  textureHash: string;
  sha256: string;
}

/** The pack's manifest.json (`b9fc7e6f...` pack), its entries for the five medals; tier A2 for 344, A for the rest. */
export const HD_MEDALS_ADAPTATION: readonly HdMedal[] = [
  { n: 1, rank: 'ENSIGN', texture: 'UI/UIMP_TXR.ZED:Medal_Blue.tif', file: '344.dds',
    textureHash: 'c902cfab75b921bcefc60bbb04548549def1b7aae83a5d4e7c0f66e2718da8ab', sha256: 'a66ca0be1c4a3d5558fd5d7149f952875448384c34cbc9d835b81bf8bd1619eb' },
  { n: 2, rank: 'LIEUTENANT', texture: 'UI/UIMP_TXR.ZED:Medal_Bronze.tif', file: '3105.dds',
    textureHash: '4c4a3776f2e9fba8d4ff6619c124a80bac6f6ed01c527e2d305f1245ba16887d', sha256: '07e187d65c476be1ba5a5fa1faabe45e45b4db3c325f886733cda966589f8abc' },
  { n: 3, rank: 'LT. COMMANDER', texture: 'UI/UIMP_TXR.ZED:Medal_Silver.tif', file: '1025.dds',
    textureHash: '044bd4c5cf0ff5b7cc6985930ed02f3b3cb1027f44d93d4ba35df72a5d47a6ba', sha256: 'b2b01d0b23928d6cc56fc4215e2d486aae731b500dd7b0b6e3de96dbde888dc7' },
  { n: 4, rank: 'CAPTAIN', texture: 'UI/UIMP_TXR.ZED:Medal_Gold.tif', file: '3287.dds',
    textureHash: 'de6193ae615f0c3804c6f21c01bdc9336a92b657aaaa8251685ee5c3a6d18c87', sha256: '622fedc14058820a414bfd512954e7de43e1ebbab31820aa71bfbc40b8268aab' },
  { n: 5, rank: 'ADMIRAL', texture: 'UI/UIMP_TXR.ZED:Medal_Black.tif', file: '215.dds',
    textureHash: '29e5f2fbaf2a7ec2214c6c5950301dc1a74f122b6b6f4192d9483d237a8f4d7c', sha256: '6ce121abb7f384ad6e523d3560110d17cccd2063873f80e971924e536c8d9f15' },
];

/** The pack's payload size and the web size (an adaptation: the leaderboard's medal at 2x its largest draw). */
export const HD_MEDAL_SIZE_ADAPTATION = { pack: 256, out: 128 } as const;

export interface Rgba { width: number; height: number; data: Uint8ClampedArray }

/** The PS2's alpha (0x80 opaque) to the runtime's (255), as `hdTexturePack.ts` `fullAlpha`: min(255, round(a*255/128)). */
export function packAlphaToFull(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  for (let i = 3; i < out.length; i += 4) out[i] = Math.min(255, Math.round((data[i]! * 255) / 128));
  return out;
}

/** Rows reversed (`hudAssets.ts` `flipRows`): the decode as stored is bottom row first, a PNG top row first. */
export function flipRows(img: Rgba): Rgba {
  const row = img.width * 4, out = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < img.height; y++) out.set(img.data.subarray(y * row, (y + 1) * row), (img.height - 1 - y) * row);
  return { width: img.width, height: img.height, data: out };
}

/** A box filter by `factor`: alpha the block's mean; colour the alpha-weighted mean (a clear block is all zero). */
export function boxDownscale(img: Rgba, factor: number): Rgba {
  if (!Number.isInteger(factor) || factor < 1 || img.width % factor || img.height % factor) {
    throw new Error(`boxDownscale: ${factor} does not divide ${img.width}x${img.height}`);
  }
  const w = img.width / factor, h = img.height / factor, k = factor * factor, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0, r = 0, g = 0, b = 0;
    for (let dy = 0; dy < factor; dy++) for (let dx = 0; dx < factor; dx++) {
      const i = ((y * factor + dy) * img.width + (x * factor + dx)) * 4, al = img.data[i + 3]!;
      a += al; r += img.data[i]! * al; g += img.data[i + 1]! * al; b += img.data[i + 2]! * al;
    }
    const o = (y * w + x) * 4;
    if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); }
    out[o + 3] = Math.round(a / k);
  }
  return { width: w, height: h, data: out };
}

/** `<out>/medal-<n>.png` for a pinned medal's n; anything else, or a path that would leave `<out>`, is refused. */
export function medalOutFile(outDir: string, n: number): string {
  if (!HD_MEDALS_ADAPTATION.some((m) => m.n === n)) throw new Error(`hdMedals: no medal ${String(n)}`);
  const root = resolve(outDir), file = resolve(root, `medal-${n}.png`);
  if (!file.startsWith(root + sep)) throw new Error(`hdMedals: medal ${n} would be written outside ${root}`);
  return file;
}

/** One medal: the payload decoded, checked, rescaled, turned and downscaled; its PNG bytes. */
export function convertMedal(medal: HdMedal, payload: Uint8Array): Uint8Array {
  const { pack, out } = HD_MEDAL_SIZE_ADAPTATION;
  const dds = decodeDds(payload, { width: pack, height: pack });
  const got = createHash('sha256').update(dds.data).digest('hex');
  if (got !== medal.sha256) throw new Error(`hdMedals: ${medal.file} sha256 ${got}, pinned ${medal.sha256} -- refused`);
  const img = boxDownscale(flipRows({ width: dds.width, height: dds.height, data: packAlphaToFull(dds.data) }), pack / out);
  return encodePng(img.width, img.height, img.data);
}

export function main(argv: string[]): void {
  const [packDir, outDir] = argv;
  if (!packDir || !outDir) throw new Error('usage: node --import tsx tools/hdMedals.ts <pack dir> <out dir>');
  const converted = HD_MEDALS_ADAPTATION.map((m) => ({ m, png: convertMedal(m, readFileSync(join(packDir, m.file))) }));
  mkdirSync(resolve(outDir), { recursive: true });
  for (const { m, png } of converted) {
    const file = medalOutFile(outDir, m.n);
    writeFileSync(file, png);
    console.log(`${file}  ${png.length} bytes  (${m.rank}, ${m.texture} <- ${m.file})`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
