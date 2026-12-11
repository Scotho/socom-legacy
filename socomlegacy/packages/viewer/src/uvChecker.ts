/**
 * The Forge's UV Checkerboard (Display > Draw > UV Checkerboard, mirrored on the Texture layer; the Forge's owner (OT.R112), 2026-12-01): every
 * textured surface drawn with a colour grid laid by its own texture coordinates in place of its texture, so scale,
 * stretch, direction, rotation, mirroring and seams read. A browser view (the game has no such view): built only into the
 * Forge's editing views' shaders (`BuildWorldOptions.editorLight`, `./world`), never a match's, and no map data changes.
 *
 * Laid out as 3D apps' UV test grids are (the Forge's owner (OT.R112), 2026-12-01: "do it like how blender does"), our own image: one tile
 * is one copy of the texture (uv 0..1), `UV_GRID_CELLS` cells a side. Each column its own hue, each row lighter than the
 * one below, a two-by-two checker inside every cell, a darker line between cells, and in each cell's centre its name --
 * the column's letter (A from u = 0) and the row's number (1 from v = 0) -- dark on a light box, upright toward +v, in a
 * small pixel font of our own (`UV_GRID_GLYPHS`). A1 sits at the texture's origin, so a label read backwards is a
 * mirrored texture and one lying on its side a rotated one. The shader (`./world`) samples `uvGridImage` repeating, and
 * draws a light line a few screen pixels wide where one tile meets the next (`UV_GRID_EDGE_PX`).
 */
export const UV_GRID_CELLS = 8;
/** The image's side in texels (a cell `UV_GRID_SIZE / UV_GRID_CELLS`). */
export const UV_GRID_SIZE = 512;
/** The tile edge line's width in screen pixels. */
export const UV_GRID_EDGE_PX = 1.5;
/** The label's font pixel in texels, and the light box's margin round it. */
const FONT_PX = 4;
const BOX_PAD = 3;

/** A 3-by-5 pixel font, our own, for the labels: each glyph's rows top to bottom, '1' a lit pixel. */
export const UV_GRID_GLYPHS: Readonly<Record<string, readonly string[]>> = {
  A: ['010', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  C: ['011', '100', '100', '100', '011'],
  D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'],
  F: ['111', '100', '110', '100', '100'],
  G: ['011', '100', '101', '101', '011'],
  H: ['101', '101', '111', '101', '101'],
  1: ['010', '110', '010', '010', '111'],
  2: ['111', '001', '111', '100', '111'],
  3: ['111', '001', '011', '001', '111'],
  4: ['101', '101', '111', '001', '001'],
  5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'],
  7: ['111', '001', '010', '010', '010'],
  8: ['111', '101', '111', '101', '111'],
};

/** Cell `(col, row)`'s name: its column's letter and its row's number, A1 at uv (0, 0). */
export function uvGridLabel(col: number, row: number): string {
  return `${String.fromCharCode(65 + col)}${row + 1}`;
}

/** HSL (0..1 each) to RGB 0..1. */
function hsl(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number): number => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

/** A cell's fill at texel `(x, y)` within it (`px` a side): its hue and row's lightness, its two-by-two checker, its border. */
function fill(col: number, row: number, x: number, y: number, px: number): [number, number, number] {
  const hue = col / UV_GRID_CELLS;
  const base = 0.32 + (row / (UV_GRID_CELLS - 1)) * 0.36;               // 0.32 at row 1 to 0.68 at row 8
  const half = Math.floor((2 * x) / px) + Math.floor((2 * y) / px);
  const l = base + (half % 2 === 0 ? -0.05 : 0.05);
  const edge = x === 0 || y === 0 || x === px - 1 || y === px - 1;
  return hsl(hue, 0.6, edge ? l * 0.55 : l);
}

let cached: { width: number; height: number; data: Uint8Array } | null = null;

/** The grid as RGBA bytes, `UV_GRID_SIZE` square, row 0 at v = 0 (as the map's decoded textures are); made once. */
export function uvGridImage(): { width: number; height: number; data: Uint8Array } {
  if (cached) return cached;
  const n = UV_GRID_SIZE, px = n / UV_GRID_CELLS;
  const data = new Uint8Array(n * n * 4);
  const put = (x: number, y: number, c: readonly [number, number, number]): void => {
    const i = (y * n + x) * 4;
    data[i] = Math.round(c[0] * 255); data[i + 1] = Math.round(c[1] * 255); data[i + 2] = Math.round(c[2] * 255); data[i + 3] = 255;
  };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    put(x, y, fill(Math.floor(x / px), Math.floor(y / px), x % px, y % px, px));
  }
  // The labels: a light box at each cell's centre, the name dark on it, its top row toward +v.
  const glyphW = 3 * FONT_PX, glyphH = 5 * FONT_PX, gap = FONT_PX;
  for (let row = 0; row < UV_GRID_CELLS; row++) for (let col = 0; col < UV_GRID_CELLS; col++) {
    const label = uvGridLabel(col, row);
    const textW = label.length * glyphW + (label.length - 1) * gap;
    const boxW = textW + 2 * BOX_PAD, boxH = glyphH + 2 * BOX_PAD;
    const x0 = col * px + Math.floor((px - boxW) / 2), y0 = row * px + Math.floor((px - boxH) / 2);
    for (let y = 0; y < boxH; y++) for (let x = 0; x < boxW; x++) put(x0 + x, y0 + y, [0.93, 0.93, 0.93]);
    [...label].forEach((ch, k) => {
      const g = UV_GRID_GLYPHS[ch]!;
      const gx = x0 + BOX_PAD + k * (glyphW + gap), top = y0 + BOX_PAD + glyphH - 1;
      g.forEach((bits, r) => [...bits].forEach((b, c) => {
        if (b !== '1') return;
        for (let dy = 0; dy < FONT_PX; dy++) for (let dx = 0; dx < FONT_PX; dx++) put(gx + c * FONT_PX + dx, top - r * FONT_PX - dy, [0.08, 0.08, 0.08]);
      }));
    });
  }
  cached = { width: n, height: n, data };
  return cached;
}

/** The grid's colour at `(u, v)`, rgb 0..1, the nearest texel (repeating), the tile edge line aside: for the tests. */
export function uvGridColour(u: number, v: number): [number, number, number] {
  const img = uvGridImage();
  const fu = u - Math.floor(u), fv = v - Math.floor(v);
  const x = Math.min(img.width - 1, Math.floor(fu * img.width)), y = Math.min(img.height - 1, Math.floor(fv * img.height));
  const i = (y * img.width + x) * 4;
  return [img.data[i]! / 255, img.data[i + 1]! / 255, img.data[i + 2]! / 255];
}
