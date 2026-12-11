import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { HD_MEDALS_ADAPTATION, boxDownscale, convertMedal, flipRows, medalOutFile, packAlphaToFull } from '../hdMedals';

/**
 * LATER 1798 stage 2d (product track, an adaptation; MISSION OT.R171 as narrowed): the five rank medals of the HD pack
 * converted for the leaderboard. Pure functions only -- no disc, no pack.
 */

describe('HD_MEDALS_ADAPTATION: the five pinned medals', () => {
  it('five rows, n 1..5, each its disc texture, pack file, texture key and sha256', () => {
    expect(HD_MEDALS_ADAPTATION.map((r) => r.n)).toEqual([1, 2, 3, 4, 5]);
    expect(HD_MEDALS_ADAPTATION.map((r) => r.rank)).toEqual(['ENSIGN', 'LIEUTENANT', 'LT. COMMANDER', 'CAPTAIN', 'ADMIRAL']);
    expect(HD_MEDALS_ADAPTATION.map((r) => r.texture)).toEqual([
      'UI/UIMP_TXR.ZED:Medal_Blue.tif', 'UI/UIMP_TXR.ZED:Medal_Bronze.tif', 'UI/UIMP_TXR.ZED:Medal_Silver.tif',
      'UI/UIMP_TXR.ZED:Medal_Gold.tif', 'UI/UIMP_TXR.ZED:Medal_Black.tif',
    ]);
    expect(HD_MEDALS_ADAPTATION.map((r) => r.file)).toEqual(['344.dds', '3105.dds', '1025.dds', '3287.dds', '215.dds']);
    for (const r of HD_MEDALS_ADAPTATION) {
      expect(r.textureHash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(HD_MEDALS_ADAPTATION[0]!.sha256).toBe('a66ca0be1c4a3d5558fd5d7149f952875448384c34cbc9d835b81bf8bd1619eb');
  });
});

describe('packAlphaToFull: the pack keeps the PS2 alpha (128 opaque)', () => {
  it('rescales it to the runtime scale (about double) and clamps at 255; colour untouched', () => {
    const px = new Uint8ClampedArray([10, 20, 30, 128, 1, 2, 3, 64, 4, 5, 6, 0, 7, 8, 9, 200, 0, 0, 0, 1, 0, 0, 0, 100]);
    const out = packAlphaToFull(px);
    // the runtime's own rescale (hdTexturePack.ts `fullAlpha`, min(255, round(a*255/128))): doubling, one short above 64
    expect([...out]).toEqual([10, 20, 30, 255, 1, 2, 3, 128, 4, 5, 6, 0, 7, 8, 9, 255, 0, 0, 0, 2, 0, 0, 0, 199]);
    expect(px[3]).toBe(128);
  });
});

describe('flipRows', () => {
  it('turns a bottom-row-first image top row first', () => {
    const img = { width: 1, height: 3, data: new Uint8ClampedArray([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]) };
    expect([...flipRows(img).data]).toEqual([3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1]);
  });
});

describe('boxDownscale: alpha-weighted box filter', () => {
  it('2x2 -> 1x1: alpha the mean; colour weighted by alpha, a clear texel adds none of its colour', () => {
    const img = { width: 2, height: 2, data: new Uint8ClampedArray([
      200, 0, 0, 255, 0, 0, 200, 0,
      100, 0, 0, 255, 0, 0, 0, 0,
    ]) };
    const out = boxDownscale(img, 2);
    expect(out.width).toBe(1);
    expect(out.height).toBe(1);
    expect([...out.data]).toEqual([150, 0, 0, 128]);
  });

  it('4x2 -> 2x1 keeps each block its own; all clear is all zero', () => {
    const img = { width: 4, height: 2, data: new Uint8ClampedArray(32) };
    for (const i of [0, 1, 4, 5]) img.data.set([10, 20, 30, 255], i * 4);
    const out = boxDownscale(img, 2);
    expect([...out.data]).toEqual([10, 20, 30, 255, 0, 0, 0, 0]);
  });

  it('refuses a size the factor does not divide', () => {
    expect(() => boxDownscale({ width: 3, height: 2, data: new Uint8ClampedArray(24) }, 2)).toThrow(/divide/);
  });
});

describe('medalOutFile: never outside the out dir', () => {
  it('medal-<n>.png inside the out dir; anything else refused', () => {
    const out = resolve('some-out');
    expect(medalOutFile(out, 3)).toBe(join(out, 'medal-3.png'));
    expect(() => medalOutFile(out, 0)).toThrow(/medal/);
    expect(() => medalOutFile(out, '../x' as unknown as number)).toThrow(/medal/);
  });
});

describe('convertMedal: the decode sha256 is pinned', () => {
  it('a 256x256 payload whose decode is not the pinned one is refused', () => {
    const dds = new Uint8Array(128 + 256 * 256 * 4), v = new DataView(dds.buffer);
    dds.set([0x44, 0x44, 0x53, 0x20]);
    v.setUint32(12, 256, true); v.setUint32(16, 256, true); v.setUint32(80, 0x41, true); v.setUint32(88, 32, true);
    v.setUint32(92, 0xff, true); v.setUint32(96, 0xff00, true); v.setUint32(100, 0xff0000, true); v.setUint32(104, 0xff000000, true);
    expect(() => convertMedal(HD_MEDALS_ADAPTATION[0]!, dds)).toThrow(/sha256 .*refused/);
  });
});
