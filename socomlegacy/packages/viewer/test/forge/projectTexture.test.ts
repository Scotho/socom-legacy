import { describe, expect, it } from 'vitest';
import { readForgeAsset, sha256Hex, writeForgeAsset, type ForgeAsset } from '@s2u/creator-contracts';
import { projectAssets, renameProjectAssetFiles } from '../../src/forge/projectAssets';
import { geometryModelForgeAsset } from '../../src/forge/projectModel';
import {
  convertLegacyTextures, decodeTexturePng, encodeTexturePng, projectTexturePath, textureForgeAsset, textureOfForgeAsset,
} from '../../src/forge/projectTexture';

/**
 * The Forge's owner (crispy, OT.R112), 2026-12-19: "All assets we import must save as a .forgeasset file ... they should
 * be converted into a engine ready format" (a browser adaptation, no original). A project's texture is
 * `textures/<name>.forgeasset`: its texels as one lossless PNG, read back to the world's texture table's form without
 * the browser's image decode. No disc read.
 */

type Rgba = { width: number; height: number; data: Uint8ClampedArray };
/** A test picture, rows as the world's table holds them (row 0 the image's foot): a gradient with see-through texels. */
const picture = (width = 16, height = 8): Rgba => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    data[i] = x * 16; data[i + 1] = y * 32; data[i + 2] = (x + y) * 7; data[i + 3] = x === 0 ? 77 : 255;
  }
  return { width, height, data };
};
const opaque = (width = 4, height = 4): Rgba => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) });
const read = (b: Uint8Array): ForgeAsset => {
  const r = readForgeAsset(b);
  if (Array.isArray(r)) throw new Error(r.map((d) => d.text).join('; '));
  return r;
};

describe('a texture as a .forgeasset', () => {
  it('names its file after the texture: textures/<name>.forgeasset', () => {
    expect(projectTexturePath('brick.jpg')).toBe('textures/brick.forgeasset');
  });

  it('keeps the texels as a PNG and gives them back exactly, rows and see-through texels as they were', async () => {
    const rgba = picture();
    const png = await encodeTexturePng(rgba);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const back = await decodeTexturePng(png);
    expect(back).not.toBeNull();
    expect([back!.width, back!.height]).toEqual([16, 8]);
    expect([...back!.data]).toEqual([...rgba.data]);
  });

  it('filters its rows, so a smooth picture packs smaller than its rows unfiltered would', async () => {
    const w = 128, h = 128;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { data[i * 4] = i % w; data[i * 4 + 1] = (i / w) | 0; data[i * 4 + 2] = (i * 3) & 255; data[i * 4 + 3] = 255; }
    const raw = new Uint8Array(h * (w * 4 + 1));
    for (let y = 0; y < h; y++) raw.set(data.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
    const unfiltered = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()).length;
    expect((await encodeTexturePng({ width: w, height: h, data })).length).toBeLessThan(unfiltered);
  });

  it('refuses a PNG it did not write the way it writes them (not 8-bit RGBA)', async () => {
    const png = await encodeTexturePng(opaque());
    const grey = png.slice();
    grey[25] = 0;                                                  // IHDR colour type: greyscale
    expect(await decodeTexturePng(grey)).toBeNull();
    expect(await decodeTexturePng(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('wraps it with its size, whether it is solid, and the file it came from', async () => {
    const file = await textureForgeAsset({ name: 'brick.jpg', rgba: picture(), source: { file: 'Brick.JPG', size: 10, sha256: 'b'.repeat(64) } });
    const a = read(file);
    expect(a.kind).toBe('texture');
    expect(a.name).toBe('brick.jpg');
    expect(a.data).toEqual({ width: 16, height: 8, opaque: false });
    expect(a.source).toEqual({ file: 'Brick.JPG', size: 10, sha256: 'b'.repeat(64) });
    expect(a.blobs.map((b) => [b.name, b.type])).toEqual([['image', 'image/png']]);
    const back = await textureOfForgeAsset(a);
    expect(back?.opaque).toBe(false);
    expect([...back!.rgba.data]).toEqual([...picture().data]);
    expect(read(await textureForgeAsset({ name: 'solid', rgba: opaque() })).data).toEqual({ width: 4, height: 4, opaque: true });
  });
});

describe("a project's textures read from their .forgeasset files", () => {
  it('lists each by its name and answers its texels and its PNG', async () => {
    const bytes = await textureForgeAsset({ name: 'brick.jpg', rgba: picture() });
    const a = await projectAssets([{ path: projectTexturePath('brick.jpg'), bytes }]);
    expect(a.textures).toEqual(['brick.jpg']);
    expect(a.texture('brick.jpg')?.kind).toBe('texture');
    expect(a.texture('nope.png')).toBeNull();
    expect([...(await a.textureRgba('brick.jpg'))!.rgba.data]).toEqual([...picture().data]);
    expect(await a.textureRgba('nope.png')).toBeNull();
    expect([...a.texturePng('brick.jpg')!.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  });

  it('says which .forgeasset does not read, and lists it no further', async () => {
    const a = await projectAssets([{ path: projectTexturePath('bad.png'), bytes: new Uint8Array([1, 2, 3]) }]);
    expect(a.textures).toEqual([]);
    expect(a.diagnostics.map((d) => d.file)).toEqual(['textures/bad.forgeasset']);
  });
});

/**
 * The Forge's owner (crispy, OT.R112), 2026-12-19: "I don't want to see .png.forgeasset, or .glb.forgeasset, or
 * .wav.forgeasset. I just want to see filename.forgeasset." The file is named by the asset's name without its extension;
 * the name itself (`brick.jpg`, what faces, the bank and the tiles name it by) is the one inside the file.
 */
describe('a project asset\'s file name', () => {
  it('names an asset by the name inside its file, whatever its file is called', async () => {
    const bytes = await textureForgeAsset({ name: 'brick.jpg', rgba: picture() });
    const a = await projectAssets([{ path: 'textures/brick.jpg.forgeasset', bytes }]);
    expect(a.textures).toEqual(['brick.jpg']);
    const b = await projectAssets([{ path: 'textures/brick.forgeasset', bytes }]);
    expect(b.textures).toEqual(['brick.jpg']);
    expect(b.sourceOf(projectTexturePath('brick.jpg'))).toBeNull();
  });

  it('renames an older project\'s files to their plain names on open, leaving one whose plain name is taken', async () => {
    const brick = await textureForgeAsset({ name: 'brick.jpg', rgba: picture() });
    const brickPng = await textureForgeAsset({ name: 'brick.png', rgba: picture() });
    const wall = await geometryModelForgeAsset({ name: 'wall.glb', glb: new Uint8Array([1, 2]) });
    const sound = await writeForgeAsset({ kind: 'sound', kindVersion: 1, name: 'alarm.wav', data: { rate: 48000, samples: 1 }, blobs: [{ name: 'sample', type: 'audio/x-vag', bytes: new Uint8Array(16) }] });
    const r = renameProjectAssetFiles([
      { path: 'textures/brick.jpg.forgeasset', bytes: brick },
      { path: 'textures/brick.png.forgeasset', bytes: brickPng },
      { path: 'geometry/models/wall.glb.forgeasset', bytes: wall },
      { path: 'sounds/alarm.wav.forgeasset', bytes: sound },
      { path: 'props/crate.forgeasset', bytes: new Uint8Array([7]) },
      { path: 'textures/plain.forgeasset', bytes: new Uint8Array([8]) },
    ]);
    expect(r.files.map((f) => f.path)).toEqual(['textures/brick.forgeasset', 'textures/brick.png.forgeasset', 'geometry/models/wall.forgeasset',
      'sounds/alarm.forgeasset', 'props/crate.forgeasset', 'textures/plain.forgeasset']);
    expect(r.renamed).toEqual(['brick.jpg', 'wall.glb', 'alarm.wav']);
    expect(r.kept).toEqual(['brick.png']);
    expect(r.files[0]!.bytes).toBe(brick);
    expect(renameProjectAssetFiles(r.files).renamed).toEqual([]);
  });

  it('knows which asset of another name already holds a name\'s plain file', async () => {
    const brick = await textureForgeAsset({ name: 'brick.jpg', rgba: picture() });
    const a = await projectAssets([{ path: 'textures/brick.forgeasset', bytes: brick }]);
    expect(a.plainNameTaken('texture', 'brick.png')).toBe('brick.jpg');
    expect(a.plainNameTaken('texture', 'BRICK.jpg')).toBeNull();
    expect(a.plainNameTaken('texture', 'stone.png')).toBeNull();
    expect(a.plainNameTaken('sound', 'brick.wav')).toBeNull();
  });
});

describe("an older project's loose images, converted on open", () => {
  const decode = async (bytes: Uint8Array): Promise<Rgba | null> => (bytes[0] === 1 ? picture() : null);

  it('turns each into its .forgeasset, naming the file it came from, and drops the loose file', async () => {
    const old = new Uint8Array([1, 9, 9]);
    const r = await convertLegacyTextures([{ path: 'textures/brick.jpg', bytes: old }, { path: 'props/crate.json', bytes: new Uint8Array([7]) }], decode);
    expect(r.converted).toEqual(['brick.jpg']);
    expect(r.failed).toEqual([]);
    expect(r.files.map((f) => f.path).sort()).toEqual(['props/crate.json', 'textures/brick.forgeasset']);
    const a = read(r.files.find((f) => f.path === 'textures/brick.forgeasset')!.bytes);
    expect(a.source).toEqual({ file: 'brick.jpg', size: 3, sha256: await sha256Hex(old) });
    expect([...(await textureOfForgeAsset(a))!.rgba.data]).toEqual([...picture().data]);
  });

  it('keeps an image it cannot read as it is, and names it', async () => {
    const r = await convertLegacyTextures([{ path: 'textures/odd.png', bytes: new Uint8Array([2]) }], decode);
    expect(r.converted).toEqual([]);
    expect(r.failed).toEqual(['odd.png']);
    expect(r.files.map((f) => f.path)).toEqual(['textures/odd.png']);
  });

  it('leaves a project with no loose images as it is', async () => {
    const files = [{ path: projectTexturePath('a.png'), bytes: await textureForgeAsset({ name: 'a.png', rgba: opaque() }) }];
    const r = await convertLegacyTextures(files, decode);
    expect(r).toEqual({ files, converted: [], failed: [] });
  });
});
