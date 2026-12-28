import type { Rgba } from '@s2u/gs';

/**
 * MENU-FONT-SMOOTHING (a browser adaptation with no original; HQOL.R5's treatment, the owner's "add to menus next"): the
 * match's Crisp glyph sample on the CPU, for the menus' text layer (`./uiTextLayer`). The same arithmetic, term for term,
 * as `./xboxPrototype/hudTextGlsl` `CRISP_FRAGMENT` and `./hudTextNode` `crispSample`, in texels instead of 0 .. 1
 * coordinates; `test/uiTextCrisp.test.ts` runs the GLSL's own text beside it. A change to one is a change to the three.
 *
 * Two things differ from a GPU's run and are named: the bilinear weights are full floats (a GPU's are 1/256 steps), and
 * a sample past the bitmap's edge takes the edge texel (what the match's glyph textures do: clamp to edge).
 */

/** How a glyph's bitmap is treated: 1 lettering (its coverage), 2 controller symbols (their markings too), as `crispAtlas`. */
export type CrispMode = 1 | 2;

/** A bitmap read for many samples: its channels as 0 .. 1 floats, and the one colour of a bitmap that has one. */
export interface CrispSource {
  readonly width: number; readonly height: number;
  readonly alpha: Float32Array;
  /** Every texel's RGB (0 .. 255), where they are all the same: the lettering's white ramp. Null: read per sample. */
  readonly flat: readonly [number, number, number] | null;
  readonly data: Rgba['data'];
  /** Per texel, 1 where a sample in it can read any coverage at all (`CRISP_REACH`); 0, its coverage is 0. */
  readonly inked: Uint8Array;
}

/** The texels the Crisp sample reads each way: its furthest tap is 1.22 + 0.75 from the point, and bilinear. */
const CRISP_REACH = 3;
function inkedOf(alpha: Float32Array, width: number, height: number): Uint8Array {
  const across = new Uint8Array(width * height), out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (alpha[y * width + x] === 0) continue;
    for (let k = Math.max(0, x - CRISP_REACH); k <= Math.min(width - 1, x + CRISP_REACH); k++) across[y * width + k] = 1;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!across[y * width + x]) continue;
    for (let k = Math.max(0, y - CRISP_REACH); k <= Math.min(height - 1, y + CRISP_REACH); k++) out[k * width + x] = 1;
  }
  return out;
}

export function crispSource(bitmap: Rgba): CrispSource {
  const { width, height, data } = bitmap, n = width * height, alpha = new Float32Array(n);
  let same = true;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    alpha[i] = data[o + 3]! / 255;
    if (same && (data[o] !== data[0] || data[o + 1] !== data[1] || data[o + 2] !== data[2])) same = false;
  }
  return { width, height, alpha, data, flat: same && n > 0 ? [data[0]!, data[1]!, data[2]!] : null, inked: inkedOf(alpha, width, height) };
}

const step = (lo: number, hi: number, v: number): number => {
  const t = v <= lo ? 0 : v >= hi ? 1 : (v - lo) / (hi - lo);
  return t * t * (3 - 2 * t);
};
const unit = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const steep = (a: number): number => unit((a - 0.5) * 1.55 + 0.5);

/** Bilinear coverage at texel coordinates (texel centres at +0.5), clamped to the edge. */
function cover(s: CrispSource, u: number, v: number): number {
  const W = s.width, H = s.height, a = s.alpha;
  let x = u - 0.5, y = v - 0.5;
  if (x < 0) x = 0; else if (x > W - 1) x = W - 1;
  if (y < 0) y = 0; else if (y > H - 1) y = H - 1;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  const i = y0 * W + x0, r = x0 + 1 < W ? 1 : 0, d = y0 + 1 < H ? W : 0;
  const p = a[i]!, q = a[i + r]!, e = a[i + d]!, g = a[i + d + r]!;
  const t = p + (q - p) * fx;
  return t + (e + (g - e) * fx - t) * fy;
}

/** Bilinear colour channel `c`, 0 .. 1, as `cover`. */
function channel(s: CrispSource, u: number, v: number, c: number): number {
  const W = s.width, H = s.height, d = s.data;
  const x = Math.min(W - 1, Math.max(0, u - 0.5)), y = Math.min(H - 1, Math.max(0, v - 0.5));
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
  const at = (i: number, j: number): number => d[(j * W + i) * 4 + c]!;
  return ((at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy) / 255;
}

/**
 * The crisp coverage (0 .. 1) at texel coordinates (u, v); `du`, `dv` the texels one device pixel steps across and down
 * (the shader's `fwidth`). Where the local contrast or the slope is under the shader's own lower thresholds every blend
 * below weighs nothing and the steepened sample is the answer, so the other sixteen samples are not read.
 */
export function crispCoverage(s: CrispSource, u: number, v: number, du: number, dv: number): number {
  const original = steep(cover(s, u, v));
  const gx = cover(s, u + 0.8, v) - cover(s, u - 0.8, v), gy = cover(s, u, v + 0.8) - cover(s, u, v - 0.8);
  const amplitude = Math.sqrt(gx * gx + gy * gy);
  if (amplitude <= 0.12) return original;
  const nx = gx / amplitude, ny = gy / amplitude, slope = Math.min(Math.abs(nx), Math.abs(ny));
  if (slope <= 0.025) return original;

  // Fit the half-opacity contour with four bilinear samples of a cubic B-spline.
  const lx = u - 0.5, ly = v - 0.5, bx = Math.floor(lx), by = Math.floor(ly);
  const fx = lx - bx, fy = ly - by, rx = 1 - fx, ry = 1 - fy;
  const w0x = (rx * rx * rx) / 6, w0y = (ry * ry * ry) / 6, w3x = (fx * fx * fx) / 6, w3y = (fy * fy * fy) / 6;
  const lox = w0x + (4 - 6 * fx * fx + 3 * fx * fx * fx) / 6, loy = w0y + (4 - 6 * fy * fy + 3 * fy * fy * fy) / 6;
  const hix = (4 - 6 * rx * rx + 3 * rx * rx * rx) / 6 + w3x, hiy = (4 - 6 * ry * ry + 3 * ry * ry * ry) / 6 + w3y;
  const sx = bx + 0.5 - w0x / lox, sy = by + 0.5 - w0y / loy, ex = bx + 1.5 + w3x / hix, ey = by + 1.5 + w3y / hiy;
  const near = cover(s, sx, sy) * (1 - hix) + cover(s, ex, sy) * hix, far = cover(s, sx, ey) * (1 - hix) + cover(s, ex, ey) * hix;
  const edge = (near * (1 - hiy) + far * hiy - 0.5) * (1.02 + 0.28 * step(0.42, 1, amplitude));
  const candidate = steep(edge + 0.5);
  const mask = step(0.025, 0.21, slope) * step(0.12, 0.62, amplitude);

  // Where the edge turns or ends, preserve corners with four subpixel taps.
  const tx = -ny * 1.22, ty = nx * 1.22;
  const g1x = cover(s, u + tx + 0.75, v + ty) - cover(s, u + tx - 0.75, v + ty), g1y = cover(s, u + tx, v + ty + 0.75) - cover(s, u + tx, v + ty - 0.75);
  const g2x = cover(s, u - tx + 0.75, v - ty) - cover(s, u - tx - 0.75, v - ty), g2y = cover(s, u - tx, v - ty + 0.75) - cover(s, u - tx, v - ty - 0.75);
  const len1 = Math.sqrt(g1x * g1x + g1y * g1y), len2 = Math.sqrt(g2x * g2x + g2y * g2y);
  const straight = (g1x * g2x + g1y * g2y) / Math.max(len1 * len2, 0.0001);
  const continuity = step(0.12, 0.9, straight) * step(0.08, 0.41, Math.min(len1, len2));
  const px = Math.min(Math.abs(du) * 0.17, 0.39), py = Math.min(Math.abs(dv) * 0.17, 0.39);
  const subpixel = (steep(cover(s, u + px, v + py)) + steep(cover(s, u - px, v - py)) + steep(cover(s, u + px, v - py)) + steep(cover(s, u - px, v + py))) * 0.25;
  const reference = original + (subpixel - original) * (step(0.035, 0.31, slope) * step(0.18, 0.65, amplitude));
  const fitted = original + (candidate - original) * mask;
  return fitted + (reference - fitted) * (1 - continuity);
}

/**
 * The colour (0 .. 1) of a bitmap of more than one. Lettering's is the bilinear sample; a symbol's gains the local contrast
 * of the markings inside an opaque button, bounded by its neighbours' range.
 */
export function crispColour(s: CrispSource, u: number, v: number, mode: CrispMode, out: number[]): void {
  if (mode === 1) { for (let c = 0; c < 3; c++) out[c] = channel(s, u, v, c); return; }
  const at = [[u + 0.8, v], [u - 0.8, v], [u, v + 0.8], [u, v - 0.8]] as const;
  const low = Math.min(...at.map(([x, y]) => cover(s, x, y)));
  const weight = step(0.5, 1, Math.min(cover(s, u, v), low));
  for (let c = 0; c < 3; c++) {
    const t = channel(s, u, v, c), n = at.map(([x, y]) => channel(s, x, y, c));
    const mean = (n[0]! + n[1]! + n[2]! + n[3]!) * 0.25;
    const detail = Math.min(Math.max(t, ...n), Math.max(Math.min(t, ...n), t + (t - mean) * 0.55));
    out[c] = t + (detail - t) * weight;
  }
}
