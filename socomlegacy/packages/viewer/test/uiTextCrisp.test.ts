import { describe, expect, it } from 'vitest';
import type { Rgba } from '@s2u/gs';
import { crispColour, crispCoverage, crispSource } from '../src/uiTextCrisp';
import { CRISP_FRAGMENT } from '../src/xboxPrototype/hudTextGlsl';
import { glslProgram } from './glslRun';

/**
 * MENU-FONT-SMOOTHING (a browser adaptation): the CPU's Crisp sample (`../src/uiTextCrisp`) is the match's shader. The
 * shipped `CRISP_FRAGMENT` is run as written (`./glslRun`) beside it, over a bitmap of strokes, diagonals, corners and
 * opaque coloured markings, at the pixel steps the menus meet. A unit test: no GPU ran here.
 */
const W = 32, H = 24;
function bitmap(coloured: boolean): Rgba {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    const ring = Math.abs(Math.hypot(x - 9, y - 11) - 6) < 1.6, bar = Math.abs(x - y * 0.7 - 12) < 1.4, post = x >= 27 && x < 29, disc = coloured && Math.hypot(x - 9, y - 11) < 5;
    data[o + 3] = disc ? 255 : ring || bar || post ? 200 + ((x * 7 + y * 13) % 56) : (x + y) % 11 === 0 ? 40 : 0;
    if (coloured) { data[o] = (x * 37) % 256; data[o + 1] = (y * 53) % 256; data[o + 2] = (x * y * 11) % 256; }
  }
  return { width: W, height: H, data };
}
/** The bitmap as the match's glyph textures are sampled: bilinear, clamp to edge. */
function sampler(b: Rgba) {
  const at = (x: number, y: number, c: number): number => b.data[(Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4 + c]! / 255;
  return (u: number, v: number): number[] => {
    const x = u * W - 0.5, y = v * H - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    return [0, 1, 2, 3].map((c) => (at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx) * (1 - fy) + (at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx) * fy);
  };
}

describe('the menus\' Crisp sample on the CPU is the match\'s shader', () => {
  for (const mode of [1, 2] as const) {
    it(`${mode === 1 ? 'lettering' : 'controller symbols'}: CRISP_FRAGMENT's own text gives the same coverage and colour`, () => {
      const b = bitmap(mode === 2), source = crispSource(b), texture = sampler(b), shader = glslProgram(CRISP_FRAGMENT, 'pixel');
      expect(source.flat).toEqual(mode === 1 ? [255, 255, 255] : null);
      let far = 0, crisped = 0, seen = 0;
      for (const step of [1 / 1.25, 1 / 2.4107, 1 / 4]) for (let v = 0.1; v < H; v += 0.67) for (let u = 0.15; u < W; u += 0.73) {
        const want = shader({ uv: [u / W, v / H], tint: [1, 1, 1, 1], crispGlyph: mode, bitmap: 0, pixel: [0, 0, 0, 0] },
          { size: [W, H], texture, fwidth: () => [step / W, step / H] });
        const got = crispCoverage(source, u, v, step, step), colour = [0, 0, 0];
        far = Math.max(far, Math.abs(got - want[3]!));
        if (mode === 2) { crispColour(source, u, v, mode, colour); for (let c = 0; c < 3; c++) far = Math.max(far, Math.abs(colour[c]! - want[c]!)); }
        if (Math.abs(want[3]! - Math.min(1, Math.max(0, (texture(u / W, v / H)[3]! - 0.5) * 1.55 + 0.5))) > 0.01) crisped++;
        seen++;
      }
      expect(seen).toBeGreaterThan(4_000);
      expect(crisped, 'the fit and the corner taps were reached, not the early answer alone').toBeGreaterThan(200);
      expect(far).toBeLessThan(1e-5);
    }, 60_000);
  }
});
