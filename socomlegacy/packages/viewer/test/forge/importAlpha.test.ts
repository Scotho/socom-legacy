import { describe, expect, it } from 'vitest';
import { materialSpec } from '../../src/materialSpec';
import { decodePngAsync } from '../../src/png';
import { glbMaterialAlpha } from '../../src/forge/geometry/glbGeometry';
import { alphaOfPixels, bakeImageAlpha, encodePngRgba, imageTextureFlags, materialTextureFlags } from '../../src/forge/importAlpha';
import { importedPropMap, importedPropTexture } from '../../src/forge/importedPropMap';
import { quadGlb } from './glbFixture';

/**
 * An imported model's glTF alpha (the Forge's owner (crispy, OT.R112), 2026-12-17: "make the converter honour alphaMode
 * and alphaCutoff"): OPAQUE draws solid whatever the image's alpha, MASK cuts out at the material's cutoff, BLEND blends
 * by the alpha -- through the world's own blend and alpha test (`../../src/materialSpec`). An image read without a mode (a
 * project's own, a build's) is a cutout where its alpha is only on or off (`TextureFlags.graded`: "a ramp ... rather than
 * a switch"), blended where it ramps.
 */
const spec = (flags: ReturnType<typeof imageTextureFlags>) => materialSpec(flags, true, true, true);
const SOLID = { opaque: true, graded: false };
const SWITCH = { opaque: false, graded: false };
const RAMP = { opaque: false, graded: true };

describe('glTF alpha in the world\'s terms', () => {
  it('reads each material\'s mode and cutoff, OPAQUE and 0.5 where the file names none', () => {
    const glb = quadGlb({}, undefined, undefined, { materials: [{}, { alphaMode: 'MASK', alphaCutoff: 0.3 }, { alphaMode: 'BLEND' }, { alphaMode: 'MASK' }] });
    expect(glbMaterialAlpha(glb)).toEqual([
      { mode: 'OPAQUE', cutoff: 0.5 }, { mode: 'MASK', cutoff: 0.3 }, { mode: 'BLEND', cutoff: 0.5 }, { mode: 'MASK', cutoff: 0.5 },
    ]);
  });
  it('OPAQUE draws solid, MASK tests at its cutoff, BLEND blends', () => {
    expect(spec(materialTextureFlags({ mode: 'OPAQUE', cutoff: 0.5 }, RAMP))).toMatchObject({ blend: 'none', alphaTest: 0 });
    expect(spec(materialTextureFlags({ mode: 'MASK', cutoff: 0.3 }, RAMP))).toMatchObject({ blend: 'none', alphaTest: 0.3 });
    expect(spec(materialTextureFlags({ mode: 'BLEND', cutoff: 0.5 }, RAMP))).toMatchObject({ blend: 'source', alphaTest: 0 });
    expect(spec(materialTextureFlags({ mode: 'BLEND', cutoff: 0.5 }, SOLID))).toMatchObject({ blend: 'none', alphaTest: 0 });
  });
  it('an image with no mode: solid, a cutout where its alpha is a switch, a blend where it ramps', () => {
    expect(spec(imageTextureFlags(SOLID))).toMatchObject({ blend: 'none', alphaTest: 0 });
    expect(spec(imageTextureFlags(SWITCH))).toMatchObject({ blend: 'none', alphaTest: 0.5 });
    expect(spec(imageTextureFlags(RAMP))).toMatchObject({ blend: 'source', alphaTest: 0 });
  });
  it('tells a switch from a ramp by the texels', () => {
    expect(alphaOfPixels(new Uint8ClampedArray([1, 2, 3, 255, 1, 2, 3, 255]))).toEqual(SOLID);
    expect(alphaOfPixels(new Uint8ClampedArray([1, 2, 3, 0, 1, 2, 3, 255]))).toEqual(SWITCH);
    expect(alphaOfPixels(new Uint8ClampedArray([1, 2, 3, 100, 1, 2, 3, 255]))).toEqual(RAMP);
  });
  it('bakes a mode into the texels: OPAQUE solid, MASK on or off at its cutoff, BLEND as it is', () => {
    const px = new Uint8ClampedArray([9, 9, 9, 0, 9, 9, 9, 100, 9, 9, 9, 200]);
    expect(Array.from(bakeImageAlpha(px, { mode: 'OPAQUE', cutoff: 0.5 })!).filter((_, i) => i % 4 === 3)).toEqual([255, 255, 255]);
    expect(Array.from(bakeImageAlpha(px, { mode: 'MASK', cutoff: 0.3 })!).filter((_, i) => i % 4 === 3)).toEqual([0, 255, 255]);
    expect(Array.from(bakeImageAlpha(px, { mode: 'MASK', cutoff: 0.5 })!).filter((_, i) => i % 4 === 3)).toEqual([0, 0, 255]);
    expect(bakeImageAlpha(px, { mode: 'BLEND', cutoff: 0.5 })).toBeNull();
  });
  it('writes RGBA as a PNG that reads back texel for texel', async () => {
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
    const back = await decodePngAsync(await encodePngRgba({ width: 3, height: 2, data }));
    expect(back.width).toBe(3);
    expect(Array.from(back.data)).toEqual(Array.from(data));
  });
});

describe('an imported prop\'s alpha', () => {
  const decode = async () => ({ rgba: { width: 2, height: 1, data: new Uint8ClampedArray([5, 5, 5, 0, 5, 5, 5, 255]) }, opaque: false });
  it('draws each material by its own mode: a MASK at its cutoff, the same image OPAQUE apart', async () => {
    const mask = await importedPropMap(quadGlb({}, undefined, undefined, { materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, alphaMode: 'MASK', alphaCutoff: 0.25 }] }), 'p', decode);
    const name = mask!.world[0]!.textureName!;
    expect(name).toBe(importedPropTexture('p', 0, 0));
    expect(spec(mask!.textureFlags[name]!)).toMatchObject({ blend: 'none', alphaTest: 0.25 });
    const solid = await importedPropMap(quadGlb(), 'q', decode);
    expect(spec(solid!.textureFlags[solid!.world[0]!.textureName!]!)).toMatchObject({ blend: 'none', alphaTest: 0 });
  });
});
