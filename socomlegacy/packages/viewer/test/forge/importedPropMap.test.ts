import { describe, expect, it } from 'vitest';
import { importedPropMap, importedPropTexture } from '../../src/forge/importedPropMap';
import { CONTENT_METRES_PER_UNIT_ADAPTATION } from '../../src/packs/content/collision';
import { quadGlb } from './glbFixture';

/**
 * An imported prop drawn as the disc's props are (the Forge's owner (crispy, OT.R112), 2026-12-17: "I wanted imported
 * props/geometry to work exactly how native disc map props/geometry works"): its GLB made into a map of its own -- the
 * world's draws and textures -- for the disc props' builder (`../../src/forge/pieces` `PieceLibrary.modelOf`), which draws
 * it through the world's shader (vertex colour x texel, the GS clamp, fog, brighten, night vision), never the light rig.
 */
const decode = async (bytes: Uint8Array) => ({ rgba: { width: 1, height: 1, data: new Uint8Array([bytes[0]!, 0, 0, 255]) }, opaque: true });

describe('an imported prop as a map of its own', () => {
  it('is the model\'s draws in game units, unlit, wearing its own image under a name of its own', async () => {
    const map = await importedPropMap(quadGlb(), 'project:crate', decode);
    expect(map).not.toBeNull();
    const name = importedPropTexture('project:crate', 0);
    expect(map!.world.length).toBe(1);
    const d = map!.world[0]!;
    expect(d.lit).toBe(false);
    expect(d.textureName).toBe(name);
    expect(d.cull).toBe(false);                                // the file's doubleSided
    const xs = Array.from(d.positions).filter((_, i) => i % 3 === 0);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2 / CONTENT_METRES_PER_UNIT_ADAPTATION, 4);
    expect(Array.from(d.colors).every((c) => c === 1)).toBe(true);   // no COLOR_0: the texel unchanged
    expect(map!.textures[name]).toBeDefined();
    expect(map!.textureFlags[name]?.opaque).toBe(true);
    expect(map!.props).toEqual([]);
  });
  it('names two props\' images apart, and draws an image that will not decode untextured', async () => {
    expect(importedPropTexture('project:a', 0)).not.toBe(importedPropTexture('project:b', 0));
    const map = await importedPropMap(quadGlb(), 'project:crate', async () => null);
    expect(map!.world[0]!.textureName).toBeNull();
  });
  it('is null for a file that will not read, and says why', async () => {
    const why: string[] = [];
    expect(await importedPropMap(new Uint8Array([1, 2, 3]), 'project:x', decode, (r) => why.push(r))).toBeNull();
    expect(why.length).toBe(1);
    expect(why[0]!.length).toBeGreaterThan(0);
  });
});
