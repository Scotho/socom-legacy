import { describe, expect, it } from 'vitest';
import { droppedFiles, IMPORT_ASSET_ACCEPT, importKindOf, sortImports } from '../../src/forge/importAsset';

/** File > Import Asset (the Forge's owner (crispy, OT.R112), 2026-12-17): one chooser, each file to its kind's own import. */
describe('File > Import Asset', () => {
  it('sends each file to its kind by its extension, any case', () => {
    expect(importKindOf('crate.glb')).toBe('model');
    expect(importKindOf('Wall.PNG')).toBe('texture');
    expect(importKindOf('a.jpeg')).toBe('texture');
    expect(importKindOf('shot.ogg')).toBe('sound');
    expect(importKindOf('loop.mp3')).toBe('sound');
    expect(importKindOf('x.wav')).toBe('sound');
    expect(importKindOf('notes.txt')).toBeNull();
    expect(importKindOf('glb')).toBeNull();
  });
  it('offers the three kinds\' files in one chooser', () => {
    for (const ext of ['.glb', '.png', '.jpg', '.jpeg', '.wav', '.ogg', '.mp3']) expect(IMPORT_ASSET_ACCEPT.split(',')).toContain(ext);
  });
});

/**
 * Several assets at once (the Forge's owner (crispy, OT.R112), 2026-12-18: "drag and dropping of external files into the asset browser to
 * import ... our import tool needs to be able to import multiple assets at once"): a batch sorted by kind, in its order,
 * the files the Forge does not take named apart; a drag's own files told from any other drag.
 */
describe('a batch of assets', () => {
  it('sorts the files by kind, keeping their order, and names the refused', () => {
    const f = (name: string) => ({ name });
    const b = sortImports([f('a.glb'), f('wall.png'), f('notes.txt'), f('B.GLB'), f('shot.wav'), f('x')]);
    expect(b.models.map((x) => x.name)).toEqual(['a.glb', 'B.GLB']);
    expect(b.textures.map((x) => x.name)).toEqual(['wall.png']);
    expect(b.sounds.map((x) => x.name)).toEqual(['shot.wav']);
    expect(b.refused.map((x) => x.name)).toEqual(['notes.txt', 'x']);
  });
  it('a drag carries files only when its types name them', () => {
    expect(droppedFiles({ types: ['Files'] })).toBe(true);
    expect(droppedFiles({ types: ['text/plain'] })).toBe(false);
    expect(droppedFiles(null)).toBe(false);
  });
});
