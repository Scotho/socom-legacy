import { describe, expect, it } from 'vitest';
import { readForgeAsset, sha256Hex, type ForgeAsset, type ProjectEntry } from '@s2u/creator-contracts';
import { importedPropDefinition, projectAssets } from '../../src/forge/projectAssets';
import {
  geometryModelForgeAsset, packModelFiles, projectGeometryModelPath, projectPropAssetPath, propForgeAsset, propPartsOf,
  MODEL_GLB_BLOB,
} from '../../src/forge/projectModel';

/**
 * The Forge's owner (crispy, OT.R112), 2026-12-19: "All assets we import must save as a .forgeasset file", and "Keep the
 * glb" (a browser adaptation, no original). A project's prop is `props/<id>.forgeasset` -- its glb, its definition and its
 * collision shapes' settings in one file -- and a geometry model `geometry/models/<name>.glb.forgeasset`, its glb. The
 * rest of the editor still reads them by their old paths (`props/<id>.glb`, `props/<id>.json`, `editor/shapes/<id>.json`,
 * `geometry/models/<name>.glb`), answered from the `.forgeasset`. No disc read.
 */

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array | null): string => (b ? new TextDecoder().decode(b) : '');
/** Stand-in model bytes: the container keeps them as they are, never parsing them. */
const glb = (n: number): Uint8Array => Uint8Array.from({ length: 40 + n }, (_, i) => (i * 7 + n) & 0xff);
const box = { min: [-1, 0, -1], max: [1, 2, 1] };
const read = (b: Uint8Array): ForgeAsset => {
  const r = readForgeAsset(b);
  if (Array.isArray(r)) throw new Error(r.map((d) => d.text).join('; '));
  return r;
};
const paths = (files: readonly ProjectEntry[]): string[] => files.map((f) => f.path).sort();

describe('a prop as a .forgeasset', () => {
  it('names its file after the prop, and a geometry model after its file', () => {
    expect(projectPropAssetPath('crate')).toBe('props/crate.forgeasset');
    expect(projectGeometryModelPath('wall.glb')).toBe('geometry/models/wall.forgeasset');
  });

  it('keeps the glb byte for byte, with its definition and its shapes beside it', async () => {
    const model = glb(1);
    const definition = JSON.parse(importedPropDefinition('crate', box)) as Record<string, unknown>;
    const shapes = [{ kind: 'box' }, null];
    const a = read(await propForgeAsset({ id: 'crate', glb: model, definition, shapes }));
    expect(a.kind).toBe('prop');
    expect(a.name).toBe('crate');
    expect(a.blob(MODEL_GLB_BLOB)!.type).toBe('model/gltf-binary');
    const parts = propPartsOf(a)!;
    expect([...parts.glb]).toEqual([...model]);
    expect(parts.definition).toEqual(definition);
    expect(parts.shapes).toEqual(shapes);
  });

  it('writes the same bytes for the same prop', async () => {
    const definition = JSON.parse(importedPropDefinition('crate', box)) as Record<string, unknown>;
    const one = await propForgeAsset({ id: 'crate', glb: glb(2), definition });
    const two = await propForgeAsset({ id: 'crate', glb: glb(2), definition });
    expect([...one]).toEqual([...two]);
  });

  it('a geometry model keeps its glb', async () => {
    const a = read(await geometryModelForgeAsset({ name: 'wall.glb', glb: glb(3) }));
    expect(a.kind).toBe('geometry-model');
    expect([...a.blob(MODEL_GLB_BLOB)!.bytes]).toEqual([...glb(3)]);
  });
});

describe('packing a project\'s loose model files', () => {
  it('turns an older project\'s prop (glb, definition, shapes) and geometry model into .forgeassets, naming the files they came from', async () => {
    const files: ProjectEntry[] = [
      { path: 'props/crate.glb', bytes: glb(4) },
      { path: 'props/crate.json', bytes: enc(importedPropDefinition('crate', box)) },
      { path: 'editor/shapes/crate.json', bytes: enc(JSON.stringify([{ kind: 'box' }])) },
      { path: 'geometry/models/wall.glb', bytes: glb(5) },
      { path: 'layout.json', bytes: enc('{}') },
    ];
    const out = await packModelFiles(files);
    expect(paths(out.files)).toEqual(['geometry/models/wall.forgeasset', 'layout.json', 'props/crate.forgeasset']);
    expect(out.converted.sort()).toEqual(['crate', 'wall.glb']);
    expect(out.failed).toEqual([]);
    const prop = read(out.files.find((f) => f.path === 'props/crate.forgeasset')!.bytes);
    expect(prop.source).toEqual({ file: 'crate.glb', size: glb(4).length, sha256: await sha256Hex(glb(4)) });
    expect(propPartsOf(prop)!.shapes).toEqual([{ kind: 'box' }]);
    const wall = read(out.files.find((f) => f.path === 'geometry/models/wall.forgeasset')!.bytes);
    expect(wall.source!.file).toBe('wall.glb');
  });

  it('names the file an import came from, when given', async () => {
    const files: ProjectEntry[] = [
      { path: 'props/crate.glb', bytes: glb(6) },
      { path: 'props/crate.json', bytes: enc(importedPropDefinition('crate', box)) },
    ];
    const source = { file: 'Crate Final.fbx.glb', size: 999, sha256: 'a'.repeat(64) };
    const out = await packModelFiles(files, new Map([['crate', source]]));
    expect(read(out.files[0]!.bytes).source).toEqual(source);
  });

  it('a new definition over a packed prop keeps its glb and its source; new shapes replace its shapes', async () => {
    const first = await packModelFiles([
      { path: 'props/crate.glb', bytes: glb(7) },
      { path: 'props/crate.json', bytes: enc(importedPropDefinition('crate', box)) },
      { path: 'editor/shapes/crate.json', bytes: enc(JSON.stringify([{ kind: 'box' }])) },
    ]);
    const before = read(first.files[0]!.bytes);
    const again = await packModelFiles([
      ...first.files,
      { path: 'props/crate.json', bytes: enc(importedPropDefinition('crate', { min: [0, 0, 0], max: [3, 3, 3] })) },
      { path: 'editor/shapes/crate.json', bytes: enc(JSON.stringify([null])) },
    ]);
    expect(paths(again.files)).toEqual(['props/crate.forgeasset']);
    const after = propPartsOf(read(again.files[0]!.bytes))!;
    expect([...after.glb]).toEqual([...glb(7)]);
    expect((after.definition['boundsMetres'] as { max: number[] }).max).toEqual([3, 3, 3]);
    expect(after.shapes).toBeNull();
    expect(read(again.files[0]!.bytes).source).toEqual(before.source);
  });

  it('a new glb over a packed prop keeps its definition and shapes', async () => {
    const first = await packModelFiles([
      { path: 'props/crate.glb', bytes: glb(8) },
      { path: 'props/crate.json', bytes: enc(importedPropDefinition('crate', box)) },
      { path: 'editor/shapes/crate.json', bytes: enc(JSON.stringify([{ kind: 'box' }])) },
    ]);
    const again = await packModelFiles([...first.files, { path: 'props/crate.glb', bytes: glb(9) }]);
    const after = propPartsOf(read(again.files[0]!.bytes))!;
    expect([...after.glb]).toEqual([...glb(9)]);
    expect(after.shapes).toEqual([{ kind: 'box' }]);
  });

  it('keeps a definition that does not read, or names no model, as it is and names it', async () => {
    const files: ProjectEntry[] = [
      { path: 'props/bad.json', bytes: enc('{ not json') },
      { path: 'props/lost.json', bytes: enc(importedPropDefinition('lost', box)) },
    ];
    const out = await packModelFiles(files);
    expect(paths(out.files)).toEqual(['props/bad.json', 'props/lost.json']);
    expect(out.failed.sort()).toEqual(['bad', 'lost']);
  });

  it('leaves a project with nothing loose as it is', async () => {
    const files: ProjectEntry[] = [{ path: 'layout.json', bytes: enc('{}') }];
    const out = await packModelFiles(files);
    expect(out.files).toEqual(files);
    expect(out.converted).toEqual([]);
  });
});

describe('a project read with packed models', () => {
  it('answers the old paths from the .forgeasset: the definition, the glb, the shapes, the geometry model', async () => {
    const packed = await packModelFiles([
      { path: 'props/crate.glb', bytes: glb(10) },
      { path: 'props/crate.json', bytes: enc(importedPropDefinition('crate', box)) },
      { path: 'editor/shapes/crate.json', bytes: enc(JSON.stringify([{ kind: 'box' }])) },
      { path: 'geometry/models/wall.glb', bytes: glb(11) },
    ]);
    const p = await projectAssets(packed.files);
    expect(p.diagnostics).toEqual([]);
    expect(p.ids).toEqual(['crate']);
    expect(p.asset('crate')!.visual.member).toBe('props/crate.glb');
    expect(p.asset('crate')!.provenance.sha256).toBe(await sha256Hex(glb(10)));
    expect([...p.member('props/crate.glb')!]).toEqual([...glb(10)]);
    expect(JSON.parse(dec(p.member('props/crate.json')))['assetId']).toBe('crate');
    expect(JSON.parse(dec(p.member('editor/shapes/crate.json')))).toEqual([{ kind: 'box' }]);
    expect(p.geometryModels).toEqual(['wall.glb']);
    expect([...p.member('geometry/models/wall.glb')!]).toEqual([...glb(11)]);
    expect(paths(p.files)).toEqual(['geometry/models/wall.forgeasset', 'props/crate.forgeasset']);
  });

  it('names a prop file that holds no prop', async () => {
    const p = await projectAssets([{ path: 'props/crate.forgeasset', bytes: await geometryModelForgeAsset({ name: 'crate', glb: glb(12) }) }]);
    expect(p.ids).toEqual([]);
    expect(p.diagnostics.map((d) => d.file)).toEqual(['props/crate.forgeasset']);
  });
});
