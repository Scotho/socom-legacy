import { describe, expect, it } from 'vitest';
import { readForgeAsset, writeForgeAsset } from '@s2u/creator-contracts';
import { assetRemovalPaths, missingProjectAssets, remapScriptSounds, renamedAssetFiles, scriptPlaysSound, soundsPlayed, withoutAssetFiles } from '../../src/forge/assetRemoval';
import { propForgeAsset } from '../../src/forge/projectModel';

/**
 * A project asset removed from its project (the Forge's owner (crispy, OT.R112), 2026-12-19: "can we have a way to remove
 * imported assets from the project ... add it as an item in the context menu", and of one still in use: "Ask, then
 * remove uses"): its files, every form it was ever kept in, and the emitters whose script plays it. No disc read.
 */
describe('removing a project asset', () => {
  it('names every file an asset may be kept in: its .forgeasset, an older name of it, its loose files', () => {
    expect(assetRemovalPaths('texture', 'brick.jpg')).toEqual(['textures/brick.forgeasset', 'textures/brick.jpg.forgeasset', 'textures/brick.jpg']);
    expect(assetRemovalPaths('sound', 'alarm.wav')).toEqual(['sounds/alarm.forgeasset', 'sounds/alarm.wav.forgeasset', 'sounds/alarm.wav']);
    expect(assetRemovalPaths('geometry', 'wall.glb')).toEqual(['geometry/models/wall.forgeasset', 'geometry/models/wall.glb.forgeasset', 'geometry/models/wall.glb']);
    expect(assetRemovalPaths('prop', 'crate')).toEqual(['props/crate.forgeasset', 'props/crate.glb', 'props/crate.json', 'editor/shapes/crate.json']);
  });

  it('takes those files out of the project, case aside, and nothing else', () => {
    const f = (path: string) => ({ path, bytes: new Uint8Array(1) });
    const files = [f('textures/Brick.forgeasset'), f('textures/stone.forgeasset'), f('props/crate.forgeasset'), f('editor/shapes/crate.json'), f('layout.json')];
    expect(withoutAssetFiles(files, 'texture', 'brick.jpg').map((x) => x.path)).toEqual(['textures/stone.forgeasset', 'props/crate.forgeasset', 'editor/shapes/crate.json', 'layout.json']);
    expect(withoutAssetFiles(files, 'prop', 'crate').map((x) => x.path)).toEqual(['textures/Brick.forgeasset', 'textures/stone.forgeasset', 'layout.json']);
  });

  it('finds a sound played anywhere in an object\'s script, from the project alone', () => {
    const own = { steps: [{ do: 'sound', name: '.P_ALARM', from: '_project' }, { do: 'wait', seconds: 1 }, { do: 'loop' }] };
    expect(scriptPlaysSound(own, '.P_ALARM', '_project')).toBe(true);
    expect(scriptPlaysSound(own, '.P_TONE', '_project')).toBe(false);
    expect(scriptPlaysSound({ steps: [{ do: 'sound', name: '.P_ALARM', from: 'MP2' }] }, '.P_ALARM', '_project')).toBe(false);
    expect(scriptPlaysSound({ steps: [], sequences: [{ name: 'a', steps: [{ do: 'if', then: [{ do: 'sound', name: '.P_ALARM', from: '_project' }] }] }] }, '.P_ALARM', '_project')).toBe(true);
    expect(scriptPlaysSound(null, '.P_ALARM', '_project')).toBe(false);
    expect(soundsPlayed({ steps: [{ do: 'sound', name: '.P_A', from: '_project' }, { do: 'sound', name: 'MP2_X', from: 'MP2' }], sequences: [{ steps: [{ do: 'sound', name: '.P_B', from: '_project' }] }] }, '_project')).toEqual(['.P_A', '.P_B']);
  });
});

/**
 * The Forge's owner (crispy, OT.R112), 2026-12-19: "if there is any asset that is missing and we open the app, can you
 * show a warning saying missing assets or broken assets": what a project's map uses of its own that the project does not
 * hold -- a prop placed, a texture on faces, a sound an emitter plays -- and its asset files that do not read.
 */
describe('a project\'s missing and broken assets', () => {
  it('names each asset the map uses that the project does not hold, once, by kind', () => {
    const out = missingProjectAssets({
      props: ['crate', 'crate', 'barrel'], textures: ['brick.jpg', 'Brick.JPG', 'stone.png'], sounds: ['.P_ALARM', '.P_GONE'],
      held: { props: ['barrel'], textures: ['stone.png'], soundNames: ['.P_ALARM'] }, broken: ['textures/bad.forgeasset'],
    });
    expect(out).toEqual({ props: ['crate'], textures: ['brick.jpg'], sounds: ['.P_GONE'], broken: ['textures/bad.forgeasset'] });
  });

  it('is empty for a project whose map has all it uses', () => {
    expect(missingProjectAssets({ props: ['a'], textures: [], sounds: [], held: { props: ['a'], textures: [], soundNames: [] }, broken: [] }))
      .toEqual({ props: [], textures: [], sounds: [], broken: [] });
  });
});

/**
 * A project asset renamed (the Forge's owner (crispy, OT.R112), 2026-12-19: "also add a rename option for local assets"):
 * its `.forgeasset` written again under the new name, its file the new plain name, and the emitters' sounds carried to
 * the bank's new names.
 */
describe('renaming a project asset', () => {
  const texture = async (name: string) => ({ path: `textures/${name.replace(/\.[^.]*$/, '')}.forgeasset`, bytes: await writeForgeAsset({ kind: 'texture', name, settings: { image: { flipY: false } }, blobs: [{ name: 'image', type: 'image/png', bytes: new Uint8Array([1, 2, 3]) }] }) });

  it('writes the asset again under its new name, the old extension kept, its blobs and settings as they were', async () => {
    const files = [await texture('brick.jpg'), { path: 'layout.json', bytes: new Uint8Array(1) }];
    const out = await renamedAssetFiles(files, 'texture', 'brick.jpg', 'stones');
    if ('refusal' in out) throw new Error(out.refusal);
    expect(out.name).toBe('stones.jpg');
    expect(out.files.map((f) => f.path)).toEqual(['textures/stones.forgeasset', 'layout.json']);
    const read = readForgeAsset(out.files[0]!.bytes);
    if (Array.isArray(read)) throw new Error('unread');
    expect([read.name, read.settings, [...read.blob('image')!.bytes]]).toEqual(['stones.jpg', { image: { flipY: false } }, [1, 2, 3]]);
  });

  it('refuses a name that is empty, not a file name, or taken', async () => {
    const files = [await texture('brick.jpg'), await texture('stone.png')];
    for (const bad of ['', 'a b', 'x/y', 'Stone']) expect(await renamedAssetFiles(files, 'texture', 'brick.jpg', bad)).toHaveProperty('refusal');
    expect(await renamedAssetFiles(files, 'texture', 'brick.jpg', 'brick')).toHaveProperty('refusal');   // no change
  });

  it('renames a prop: its id, its definition\'s id and model', async () => {
    const glb = new Uint8Array([9]);
    const files = [{ path: 'props/crate.forgeasset', bytes: await propForgeAsset({ id: 'crate', glb, definition: { assetId: 'crate', kind: 'prop', visual: { member: 'props/crate.glb' } } }) }];
    const out = await renamedAssetFiles(files, 'prop', 'crate', 'big_crate');
    if ('refusal' in out) throw new Error(out.refusal);
    expect([out.name, out.files[0]!.path]).toEqual(['big_crate', 'props/big_crate.forgeasset']);
    const read = readForgeAsset(out.files[0]!.bytes);
    if (Array.isArray(read)) throw new Error('unread');
    expect(read.data['definition']).toMatchObject({ assetId: 'big_crate', visual: { member: 'props/big_crate.glb' } });
  });

  it('carries a script\'s project sounds to their new names, any depth, others untouched', () => {
    const map = new Map([['.P_ALARM', '.P_SIREN']]);
    const script = { steps: [{ do: 'sound', name: '.P_ALARM', from: '_project' }, { do: 'sound', name: '.P_ALARM', from: 'MP2' }], sequences: [{ steps: [{ do: 'if', then: [{ do: 'sound', name: '.P_ALARM', from: '_project' }] }] }] };
    expect(remapScriptSounds(script, map, '_project')).toEqual({ steps: [{ do: 'sound', name: '.P_SIREN', from: '_project' }, { do: 'sound', name: '.P_ALARM', from: 'MP2' }], sequences: [{ steps: [{ do: 'if', then: [{ do: 'sound', name: '.P_SIREN', from: '_project' }] }] }] });
    expect(remapScriptSounds(script, new Map(), '_project')).toBe(script);
  });
});
