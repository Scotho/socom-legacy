import { describe, expect, it } from 'vitest';
import { UV_GRID_CELLS, UV_GRID_GLYPHS, UV_GRID_SIZE, uvGridColour, uvGridImage, uvGridLabel } from '../src/uvChecker';

const cell = 1 / UV_GRID_CELLS;
const lum = (c: readonly number[]): number => c[0]! + c[1]! + c[2]!;
/** A cell's fill away from its label and its sub-checker's split: a quarter in from its corner. */
const fillOf = (col: number, row: number): [number, number, number] => uvGridColour((col + 0.12) * cell, (row + 0.12) * cell);

describe('the UV Checkerboard colour grid (a Forge view, after a 3D app\'s colour grid)', () => {
  it('labels each cell by its column letter and row number, A1 at the texture\'s origin', () => {
    expect(uvGridLabel(0, 0)).toBe('A1');
    expect(uvGridLabel(UV_GRID_CELLS - 1, 0)).toBe('H1');
    expect(uvGridLabel(2, 4)).toBe('C5');
    for (const ch of 'ABCDEFGH12345678') expect(UV_GRID_GLYPHS[ch], ch).toBeDefined();
  });

  it('a hue a column: neighbouring columns differ in colour, a column keeps its hue up the rows', () => {
    const a = fillOf(0, 3), b = fillOf(1, 3);
    expect(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])).toBeGreaterThan(0.1);
    const lo = fillOf(5, 0), hi = fillOf(5, UV_GRID_CELLS - 1);
    const dominant = (c: number[]): number => c.indexOf(Math.max(...c));
    expect(dominant(hi)).toBe(dominant(lo));
  });

  it('lighter up the rows, so v reads as well as u', () => {
    expect(lum(fillOf(2, UV_GRID_CELLS - 1))).toBeGreaterThan(lum(fillOf(2, 0)));
  });

  it('draws each label dark on a light box at its cell\'s centre, upright (its top toward +v)', () => {
    const img = uvGridImage();
    const px = UV_GRID_SIZE / UV_GRID_CELLS;
    // Cell A1's centre box: some dark (text) pixels and some light (box) pixels.
    let dark = 0, light = 0;
    for (let y = px * 0.3; y < px * 0.7; y++) for (let x = px * 0.3; x < px * 0.7; x++) {
      const i = (Math.floor(y) * img.width + Math.floor(x)) * 4;
      const l = img.data[i]! + img.data[i + 1]! + img.data[i + 2]!;
      if (l < 120) dark++; else if (l > 600) light++;
    }
    expect(dark).toBeGreaterThan(10);
    expect(light).toBeGreaterThan(10);
    // Upright: the A's apex (one pixel wide at its top row) is above its crossbar (three wide), in +v.
    expect(UV_GRID_GLYPHS['A']![0]).toBe('010');
  });

  it('repeats once a tile, below zero too: one copy of the texture is one tile', () => {
    const a = uvGridColour(0.3, 0.7), b = uvGridColour(3.3, -1.3);
    for (let i = 0; i < 3; i++) expect(b[i]).toBeCloseTo(a[i]!);
  });

  it('is never black in a cell\'s fill: a dark corner still reads', () => {
    for (let c = 0; c < UV_GRID_CELLS; c++) expect(lum(fillOf(c, 0))).toBeGreaterThan(0.3);
  });

  it('is opaque, every texel', () => {
    const img = uvGridImage();
    for (let i = 3; i < img.data.length; i += 4 * 97) expect(img.data[i]).toBe(255);
  });
});
