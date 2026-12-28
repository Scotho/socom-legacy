import { FsAssetSource } from '@s2u/archive/node';
import { expect, it } from 'vitest';
import { decodeGeometry, encodeGeometry } from '../../src/forge/geometry/geometryFile';
import { geometryOfMap } from '../../src/forge/geometry/world';
import { loadMap } from '../../src/loadMap';
import { compileCrossroadsXmasWorld } from '../../src/variants/crossroadsXmasWorld';

// OT.R251. Exercise an unedited save made in memory, never the author's private files.
const disc = process.env.SOCOM_DISC;
it.skipIf(!disc)('round-trips the actual Crossroads world and ground through Forge', async () => {
  const base = await loadMap(new FsAssetSource(disc!), 'RUN/MP72.ZDB', undefined, { worldNodes: true, clutterPrototypes: true });
  const bytes = encodeGeometry({ geo: geometryOfMap(base), hull: null, lent: [] });
  const map = compileCrossroadsXmasWorld(base, {
    layout: { forge: 1, base: { kind: 'map', archive: 'MP72' }, spawns: [], pieces: [] },
    geometry: decodeGeometry(bytes),
  });
  const triangles = (m: typeof base) => m.world.reduce((n, p) => n + p.indices.length / 3, 0);
  expect(triangles(map)).toBe(triangles(base));
  expect(map.ground!.points).toEqual(base.ground!.points);
  expect(map.ground!.fields).toEqual(base.ground!.fields);
}, 30000);
