import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { importedLayout } from '../../src/forge/agent/commands';
import { geometryRefOf } from '../../src/forge/geometryStore';
import { encodeGeometry, gzip } from '../../src/forge/geometry/geometryFile';
import { box } from '../../src/forge/geometry/primitives';
import { layoutFileText, readLayoutFile } from '../../src/forge/layoutFile';
import { layoutOfAuthoring, type ForgeLayout } from '../../src/forge/rulesAuthoring';
import { V0445_ZONE_FILE, V0445_ZONE_FILE_WITH_RULES } from './helpers/zoneFilesV0445';

/**
 * LATER 3400 (a) (stored maps; a browser adaptation with no original -- the game has no editor): a file Download wrote
 * before the cure names a placed extraction zone `xzone:<n>` in its tree and order, which the file's rule (`TREE_REF`)
 * refuses. It may be a map maker's only copy, so the readers of a file give it the file's own name before the rule
 * checks it: in those two fields only, and for that kind only. The mounted page's part is `pageZoneInFolder.test.ts`.
 */
type Raw = Record<string, unknown>;
const bare = (): Raw => JSON.parse(V0445_ZONE_FILE) as Raw;
const withRules = (): Raw => JSON.parse(V0445_ZONE_FILE_WITH_RULES) as Raw;
const TREE = [['zone:0', 'folder:0']];
const ORDER = ['folder:0', 'piece:0', 'piece:1', 'zone:0'];
/** The bare file by today's name for the zone. */
const today = (): Raw => ({ ...bare(), tree: TREE, order: ORDER });
/** What a file says of its Outliner once read: through the page's file open, and through the agent's import. */
const opened = async (file: Raw): Promise<ForgeLayout> => layoutOfAuthoring((await readLayoutFile(JSON.stringify(file, null, 1), 'A file')).read);
const READERS: [string, (file: Raw) => Promise<ForgeLayout>][] = [['the file open', opened], ["the agent's import", async (file) => importedLayout(file)]];

describe("LATER 3400 (a): v0.4.45's own files read, the extraction zone by the file's name", () => {
  it('the files are what v0.4.45 wrote, byte for byte: its own name for the zone, in the tree and the order', () => {
    const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
    expect(sha(V0445_ZONE_FILE)).toBe('3802bcd7373a97e9290dce33f8a291806fededb6f6669d0e07fc3f68c9661a4e');
    expect(sha(V0445_ZONE_FILE_WITH_RULES)).toBe('7982ae3a2f61364d9516c7692918e28040f4e51d1289465c62ccc3607e5e90dd');
    for (const r of [bare(), withRules()['record'] as Raw]) {
      expect(r['tree']).toEqual([['xzone:0', 'folder:0']]);
      expect(r['order']).toEqual(['folder:0', 'piece:0', 'piece:1', 'xzone:0']);
    }
  });

  for (const [reader, read] of READERS) {
    it(`${reader}: the bare record`, async () => {
      const l = await read(bare());
      expect(l.tree).toEqual(TREE);
      expect(l.order).toEqual(ORDER);
      expect(l.extractionZones).toEqual([{ name: 'Safety', at: [200, 0, 0], size: [100, 100] }]);
    });

    it(`${reader}: the envelope with rules, its rules zone "0" as it was`, async () => {
      const l = await read(withRules());
      expect(l.tree).toEqual(TREE);
      expect(l.order).toEqual(ORDER);
      expect(l.zones).toEqual((withRules()['record'] as Raw)['zones']);
      expect(l.rules).toEqual(withRules()['rules']);
    });

    it(`${reader}: only the tree and the order, only that name -- the same words anywhere else are left as they are`, async () => {
      const l = await read({ ...bare(), name: 'xzone:0', folders: [{ name: 'xzone:0' }] });
      expect(l.name).toBe('xzone:0');
      expect(l.folders).toEqual([{ name: 'xzone:0' }]);
      expect(l.tree).toEqual(TREE);
    });

    it(`${reader}: a name that is really wrong is refused as before, in the tree and in the order`, async () => {
      for (const wrong of ['xzone:', 'xzone:a', 'xzone:0 ', ' xzone:0', 'xzone:-1', 'xzone:0:0', 'xzone:123456', 'Xzone:0', 'xxzone:0', 'xpiece:0', 'marker:0', 'zone:gate']) {
        await expect(read({ ...today(), tree: [[wrong, 'folder:0']] }), `tree ${wrong}`).rejects.toThrow(/tree 0 is not a \[child, parent\] pair of placements/);
        await expect(read({ ...today(), order: ['folder:0', wrong] }), `order ${wrong}`).rejects.toThrow(/order 1 is not a placement/);
      }
      for (const shape of [{ tree: 'xzone:0' }, { tree: { 0: ['xzone:0', 'folder:0'] } }, { tree: ['xzone:0'] }, { tree: [['xzone:0']] }, { tree: [['xzone:0', 0]] }, { tree: [null] }]) {
        await expect(read({ ...today(), ...shape }), JSON.stringify(shape)).rejects.toThrow(/tree/);
      }
      await expect(read({ ...today(), order: [['xzone:0']] })).rejects.toThrow(/order 0 is not a placement/);
    });

    // One zone under both names is a file no page wrote (each wrote every placement once, by one name): which place is
    // the zone's cannot be told, so the rule refuses it, as it does any placement named twice.
    it(`${reader}: one zone named both ways, in two places, is refused as a placement named twice`, async () => {
      await expect(read({ ...bare(), order: ['xzone:0', 'folder:0', 'zone:0'] })).rejects.toThrow(/order 2: zone:0 twice/);
      await expect(read({ ...bare(), tree: [['xzone:0', 'folder:0'], ['zone:0', 'piece:0']] })).rejects.toThrow(/tree 1: zone:0 has two parents/);
    });

    it(`${reader}: a file by today's name reads as it did`, async () => {
      const l = await read(today());
      expect(l.tree).toEqual(TREE);
      expect(l.order).toEqual(ORDER);
    });
  }

  it('the file that carries a geometry beside its layout: the same', async () => {
    const mesh = box([0, 0, 0], [1, 1, 1], { textureName: null, size: () => [32, 32], scaleTexel: 1 / 32 });
    const bytes = await gzip(encodeGeometry({ geo: { objects: [{ id: 'box', name: 'Box', kind: 'box', mesh }], collision: null, ownerNodes: null }, hull: null, lent: [] }));
    const id = await geometryRefOf(bytes);
    const got = await readLayoutFile(layoutFileText({ ...bare(), geometry: id }, { id, bytes }), 'A file');
    expect(layoutOfAuthoring(got.read)).toMatchObject({ tree: TREE, order: ORDER, geometry: id });
  });
});
