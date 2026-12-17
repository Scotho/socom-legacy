import { describe, expect, it } from 'vitest';
import type { LoadedMap } from '../../src/loadMap';
import { worldGlb } from '../../src/forge/build/glb';
import { floorMesh } from '../../src/forge/matchMap';
import { applyBuiltVisual, readBuiltImage } from '../../src/packs/content/visual';

/**
 * A Forge build's look on its authored map (`../../src/packs/content/visual` `applyBuiltVisual`; a browser adaptation,
 * no original): the world drawn from the build's GLB, a face's image the library does not hold read from the pack.
 * One helper for every place a built map opens -- the Forge and the test room (MODS opens a custom map in either), where
 * the test room drew only the regions' grey (the owner, 2026-12-16: "the textures are all gone").
 */
const MPU = 0.0254;
const IMAGE = new Uint8Array([137, 80, 78, 71]);   // the bytes stand in: the decode is the test's own
const decode = async (bytes: Uint8Array): Promise<{ rgba: { width: number; height: number; data: Uint8ClampedArray }; opaque: boolean } | null> =>
  (bytes === IMAGE ? { rgba: { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) }, opaque: true } : null);

const authored = (): LoadedMap => ({
  world: [{ ...floorMesh(40), textureName: null }],
  textures: { grass01: { width: 1, height: 1, data: new Uint8ClampedArray(4) } },
  textureFlags: {},
  metersPerUnit: MPU,
  content: { ref: null, digest: '', visual: { member: 'visual/yard.glb' } },
} as unknown as LoadedMap);

describe('a built map\'s look (applyBuiltVisual)', () => {
  it('draws the build\'s GLB, its pack image lent to the table, the library\'s own kept and the library untouched', async () => {
    const glb = worldGlb([{ ...floorMesh(40), textureName: 'grass01' }, { ...floorMesh(10), textureName: 'hazard.png' }], MPU);
    const members: Record<string, Uint8Array> = { 'visual/yard.glb': glb, 'textures/hazard.png': IMAGE };
    const map = authored();
    const library = map.textures;
    const out = await applyBuiltVisual(map, (path) => members[path] ?? null, decode);
    expect(out.world.map((d) => d.textureName)).toEqual(['grass01', 'hazard.png']);
    expect(out.textures['hazard.png']?.width).toBe(1);
    expect(out.textureFlags['hazard.png']).toMatchObject({ bilinear: true, opaque: true });
    expect(out.textures['grass01']).toBe(library['grass01']);
    expect(library['hazard.png']).toBeUndefined();   // the library's own table is not written
  });

  it('reads an image shipped as `<name>.png` (one that was not a PNG in the project)', async () => {
    const glb = worldGlb([{ ...floorMesh(10), textureName: 'brick.jpg' }], MPU);
    const out = await applyBuiltVisual(authored(), (path) => ({ 'visual/yard.glb': glb, 'textures/brick.jpg.png': IMAGE } as Record<string, Uint8Array>)[path] ?? null, decode);
    expect(out.textures['brick.jpg']?.width).toBe(1);
  });

  it('leaves a map with no visual, or one whose GLB is not a build\'s, as the load gave it', async () => {
    const none = { ...authored(), content: { ref: null, digest: '', visual: null } } as unknown as LoadedMap;
    expect(await applyBuiltVisual(none, () => null, decode)).toBe(none);
    const bad = authored();
    const out = await applyBuiltVisual(bad, () => new Uint8Array(32), decode);
    expect(out.world).toBe(bad.world);
  });
});

// The Forge's owner (crispy, OT.R112), 2026-12-17: a custom loading picture ships as the faces' images do -- the same reader finds it.
describe('a pack image by name (readBuiltImage)', () => {
  it('reads `textures/<name>`, else `textures/<name>.png`, else null', async () => {
    expect((await readBuiltImage((p) => (p === 'textures/shot.png' ? IMAGE : null), 'shot.png', decode))?.rgba.width).toBe(1);
    expect((await readBuiltImage((p) => (p === 'textures/photo.jpg.png' ? IMAGE : null), 'photo.jpg', decode))?.rgba.width).toBe(1);
    expect(await readBuiltImage(() => null, 'gone.png', decode)).toBeNull();
  });
  it('finds a name the layout gives in its own case, the pack keeping it lower case', async () => {
    expect((await readBuiltImage((p) => (p === 'textures/shot.png' ? IMAGE : null), 'Shot.png', decode))?.rgba.width).toBe(1);
  });
});
