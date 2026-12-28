import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { onlineCreatorLayoutRefusal, parseLayout, recordOfLayout, type Layout } from '@s2u/creator-contracts';
import { geometryRefOf } from '../../packages/viewer/src/forge/geometryStore';
import { encodeGeometry } from '../../packages/viewer/src/forge/geometry/geometryFile';
import { box } from '../../packages/viewer/src/forge/geometry/primitives';
import type { WorldGeometry } from '../../packages/viewer/src/forge/geometry/world';
import { readCrossroadsXmasData } from '../../packages/viewer/src/variants/crossroadsXmasData';
import { loadCrossroadsXmas } from '../../packages/viewer/src/variants/profiles';
import { stageCrossroadsXmas } from '../variants/stageCrossroadsXmas';

// A synthetic Forge save. Neither a disc nor one revision of the fan's map belongs in this test.
function geometry(lent = ['texture.MP83:paper']) {
  const mesh = box([0, 0, 0], [2, 2, 2], { textureName: 'paper', size: () => [32, 32], scaleTexel: 1 / 32 });
  const geo: WorldGeometry = { objects: [{ id: 'gift', name: 'Gift', kind: 'box', mesh }], collision: null, ownerNodes: null };
  const hull: WorldGeometry = { ...geo, objects: [{ ...geo.objects[0]!, id: 'solid', manual: true, hullOf: 'gift' }] };
  return encodeGeometry({ geo, hull, lent });
}

async function layout(bytes: Uint8Array): Promise<Layout> {
  return {
    forge: 1, name: 'Synthetic', base: { kind: 'map', archive: 'MP72' }, geometry: await geometryRefOf(bytes),
    pieces: [{ asset: 'MP72:parcel', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3.45, 4, 5, 1] }], spawns: [],
  };
}

describe('Crossroads Christmas private fan map staging (OT.R251)', () => {
  it('keeps the original raw transforms, drawn world, separate hull and texture loans without opening Forge lobbies', async () => {
    const bytes = geometry(), source = await layout(bytes);
    const result = await readCrossroadsXmasData(JSON.stringify(source), bytes);
    expect(result.layout).toEqual(source);
    expect(result.geometry.geo.objects[0]?.mesh.verts.length).toBeGreaterThan(0);
    expect(result.geometry.hull?.objects[0]?.hullOf).toBe('gift');
    expect(result.geometry.lent).toEqual(['texture.MP83:paper']);
    expect(onlineCreatorLayoutRefusal(result.layout)).toContainEqual(expect.objectContaining({ field: 'geometry' }));
  });

  it('checks stored bytes before decompression, then checks the SLGE itself', async () => {
    const bytes = geometry(), compressed = gzipSync(bytes);
    await expect(readCrossroadsXmasData(JSON.stringify(await layout(compressed)), bytes)).rejects.toThrow(/does not match/);
    const invalid = new Uint8Array([1, 2, 3]);
    await expect(readCrossroadsXmasData(JSON.stringify(await layout(invalid)), invalid)).rejects.toThrow(/geometry file/);
  });

  it('refuses the wrong base, an unpaired download, non-disc dependencies and CPU placements', async () => {
    const bytes = geometry(), source = await layout(bytes);
    const read = (change: Partial<Layout>) => readCrossroadsXmasData(JSON.stringify({ ...source, ...change }), bytes);
    await expect(read({ base: { kind: 'map', archive: 'MP5' } })).rejects.toThrow(/MP72/);
    await expect(read({ base: { kind: 'blank', library: 'MP72' } })).rejects.toThrow(/MP72/);
    await expect(read({ geometry: undefined })).rejects.toThrow(/geometry reference/);
    await expect(read({ pieces: [{ ...source.pieces[0]!, asset: 'MP999:parcel' }] })).rejects.toThrow(/archive/);
    await expect(read({ requires: [{ id: 'maker.gifts', version: '1.0.0', hash: 'a'.repeat(64) }] })).rejects.toThrow(/pack/i);
    await expect(read({ npcs: [{ side: 'seal', type: 0, p: [0, 0, 0], yaw: 0 }] })).rejects.toThrow(/NPC/);
    const duplicate = { ...source.pieces[0]!, id: 'p0' };
    await expect(read({ pieces: [duplicate, duplicate] })).rejects.toThrow(/duplicate id/);
    const badLoan = geometry(['texture.FLOOR:paper']);
    await expect(readCrossroadsXmasData(JSON.stringify(await layout(badLoan)), badLoan)).rejects.toThrow(/texture/);
  });

  it('refuses a partial save or a file with no world, even when its hash is right', async () => {
    const bytes = geometry(), source = await layout(bytes);
    await expect(readCrossroadsXmasData(JSON.stringify({ ...source, missing: [0] }), bytes)).rejects.toThrow(/missing pieces/);
    await expect(readCrossroadsXmasData(JSON.stringify({ ...source, rules: {} }), bytes)).rejects.toThrow(/rules/);
    const empty = encodeGeometry({ geo: { objects: [], collision: null, ownerNodes: null }, hull: null, lent: [] });
    await expect(readCrossroadsXmasData(JSON.stringify(await layout(empty)), empty)).rejects.toThrow(/mesh/);
  });

  it('stages exactly two files from a compact save, never writing a mismatch or replacing a previous stage', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crossroads-xmas-'));
    try {
      const src = join(root, 'save.json'), geo = join(root, 'stored.slge'), out = join(root, 'private');
      const bytes = geometry(), compressed = gzipSync(bytes);
      const saved = recordOfLayout(await layout(compressed), 'Synthetic');
      await writeFile(src, JSON.stringify(saved));
      await writeFile(geo, bytes);
      await expect(stageCrossroadsXmas(src, geo, out)).rejects.toThrow(/does not match/);
      expect(await readdir(root)).not.toContain('private');
      await writeFile(geo, compressed);
      const staged = await stageCrossroadsXmas(src, geo, out);
      const loaded = await loadCrossroadsXmas(staged.revision, async (path) => readFile(join(out, path.split('/')[1]!)));
      expect(loaded.layout.geometry).toBe(saved.geometry);
      expect(loaded.geometry.lent).toEqual(['texture.MP83:paper']);
      expect((await readdir(out)).sort()).toEqual(['geometry.slge', 'layout.json']);
      expect(parseLayout(await readFile(join(out, 'layout.json'), 'utf8')).geometry).toBe(saved.geometry);
      expect(await readFile(join(out, 'geometry.slge'))).toEqual(compressed);
      await expect(stageCrossroadsXmas(src, geo, out)).rejects.toMatchObject({ code: 'EEXIST' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('refuses an unverified character roster, unsupported ambient or unverified bell before writing a release candidate', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crossroads-check-'));
    try {
      const src = join(root, 'save.json'), geo = join(root, 'stored.slge'), out = join(root, 'private');
      const bytes = geometry(), source = await layout(bytes);
      await writeFile(geo, bytes);
      const pick = { map: 'MP83', index: 0 };
      await writeFile(src, JSON.stringify({ ...source, settings: { characters: { seal: Array(4).fill(pick), terrorist: [] } } }));
      await expect(stageCrossroadsXmas(src, geo, out)).rejects.toThrow(/disc.*characters/i);
      await writeFile(src, JSON.stringify({ ...source, objects: [
        { kind: 'ambient', source: 'MP72', name: '=script', at: [0, 0, 0], yaw: 0, script: { steps: [{ do: 'sound', name: '.BUL_BELL' }] } },
      ] }));
      await expect(stageCrossroadsXmas(src, geo, out)).rejects.toThrow(/scripted ambient/);
      const planted = { do: 'while', game: 'mp_bomb', equals: 3 };
      const reset = [planted, { do: 'wait', seconds: 1 }, { do: 'endWhile' }];
      const toll = { do: 'sound', name: '.BUL_BELL' }, gap = { do: 'wait', seconds: 2 };
      const steps = [
        ...reset, { ...planted, test: '!=' }, { do: 'wait', seconds: 0.25 }, { do: 'endWhile' },
        toll, gap, toll, gap, toll, ...reset, { do: 'loop' },
      ];
      await writeFile(src, JSON.stringify({ ...source, objects: [
        { kind: 'ambient', source: 'MP72', name: '=script', at: [0, 0, 0], yaw: 0, script: { steps } },
      ] }));
      await expect(stageCrossroadsXmas(src, geo, out)).rejects.toThrow(/MP72 bell/);
      expect(await readdir(root)).not.toContain('private');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('verifies the staged pair through the game loader before creating the output directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crossroads-check-'));
    try {
      const src = join(root, 'save.json'), geo = join(root, 'stored.slge'), out = join(root, 'private');
      const bytes = geometry();
      await writeFile(src, JSON.stringify(await layout(bytes)));
      await writeFile(geo, bytes);
      const source = { list: async () => [], read: async (path: string) => { throw new Error('missing test archive ' + path); } };
      await expect(stageCrossroadsXmas(src, geo, out, source)).rejects.toThrow(/missing test archive RUN\/MP72\.ZDB/);
      expect(await readdir(root)).not.toContain('private');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
