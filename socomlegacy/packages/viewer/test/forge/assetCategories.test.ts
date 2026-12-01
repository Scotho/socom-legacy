import { describe, expect, it } from 'vitest';
import { textureKindOf } from '../../src/mapTextures';
import { soundCategoryOf } from '../../src/forge/soundCategory';

/**
 * The asset browser's categories (the Forge's owner (crispy, OT.R112), 2026-12-01): a texture's by the library the disc
 * files it in (the `assetlibs` paths MP2 and MP61 list), a sound's by its map's bank, else its stream's name.
 */
describe('the asset categories', () => {
  it("a texture's by its library's path", () => {
    expect(textureKindOf('//mp/mp2')).toBe('environment');
    expect(textureKindOf('//mp/mp61/bcar')).toBe('environment');
    expect(textureKindOf('//mp/mp2/junkyard')).toBe('environment');
    expect(textureKindOf('//common/assetlib/turrets')).toBe('environment');
    expect(textureKindOf('//mp/mp2/clib')).toBe('characters');
    expect(textureKindOf('//mp/mp2/flib')).toBe('characters');
    expect(textureKindOf('//common/assetlib/weapons')).toBe('weapons');
    expect(textureKindOf('//common/assetlib/effects')).toBe('effects');
    expect(textureKindOf('//common/assetlib/alpha_fx')).toBe('effects');
    for (const hud of ['hud', 'hud2', 'hudweaps', 'font']) expect(textureKindOf(`//common/assetlib/${hud}`)).toBe('hud');
  });

  it("a sound's by its bank, else its stream's name", () => {
    expect(soundCategoryOf('~WIND', 'am')).toBe('ambience');
    expect(soundCategoryOf('GLASS_BREAK', 'fx')).toBe('effects');
    expect(soundCategoryOf('TANGO_DOWN', 'vc')).toBe('voice');
    expect(soundCategoryOf('MUS_WIN')).toBe('music');
    expect(soundCategoryOf('^radio_01')).toBe('lines');
    expect(soundCategoryOf('SOMETHING')).toBe('other');
  });
});
