// @vitest-environment node
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../../src/loadMap';
import { decodeGeometry, encodeGeometry, GEOMETRY_INFLATED_MAX, GEOMETRY_LIMITS, geometryRefusal, gunzip } from '../../src/forge/geometry/geometryFile';
import { hullGeometryOf } from '../../src/forge/geometry/hullGeometry';
import { geometryTooLarge } from '../../src/forge/layoutFile';
import { addObject, duplicateObject, facesCopy, geometryOfMap } from '../../src/forge/geometry/world';

/**
 * LATER 3152 (reader 3's fixes; product track): the reader's bounds and rules refuse no honest geometry. A map's world
 * and collision, as the Forge saves them the moment a person edits either, are written and read back through the same
 * reader a shared file meets -- every count within `GEOMETRY_LIMITS`, every table agreeing, every index naming something,
 * every live face of two corners or more (three, but for one polygon of MP9's collision) -- and the Forge's own count before a save (`geometryRefusal`) passes them.
 * Three maps here, as `./geometryRoundTrip.disc.test.ts` holds three; the whole disc was measured once, 2026-12-22
 * (all 34 maps read; the largest are held here). Off the dev disc (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`); skipped without it,
 * and a skip is no pass.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : '';
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';

describe.skipIf(DISC === '')('honest geometry reads under the reader\'s bounds on the dev disc (skipped without SOCOM_DISC)', () => {
  // M72: the largest map of the disc by faces, corners and bytes (61,784 faces, 141,537 corners). MP9: the one map whose
  // collision holds a two-point polygon -- kept as the disc has it, so the reader must not refuse it. MP72: the fan
  // map's base.
  for (const stem of ['M72', 'MP9', 'MP72']) {
    it(`${stem}: its world and its collision, written and read back`, async () => {
      const map = await loadMap(new FsAssetSource(DISC), `RUN/${stem}.ZDB`);
      const geo = geometryOfMap(map);
      const hull = hullGeometryOf(geo, null);
      expect(geometryRefusal({ geo, hull, lent: [] })).toBeNull();
      const file = encodeGeometry({ geo, hull, lent: [] });
      expect(file.length).toBeLessThan(GEOMETRY_INFLATED_MAX / 2);
      const read = decodeGeometry(file);
      expect(read.geo.objects).toHaveLength(geo.objects.length);
      expect(read.hull?.objects.length ?? 0).toBe(hull?.objects.length ?? 0);
      const faces = new Set(read.geo.objects.map((o) => o.mesh)).size ? [...new Set([...read.geo.objects, ...(read.hull?.objects ?? [])].map((o) => o.mesh))].reduce((n, m) => n + m.faces.length, 0) : 0;
      expect(faces).toBeGreaterThan(0);
      expect(faces).toBeLessThan(GEOMETRY_LIMITS.faces / 4);
      const smallest = Math.min(...[...new Set([...read.geo.objects, ...(read.hull?.objects ?? [])].map((o) => o.mesh))].flatMap((m) => m.faces.flatMap((f) => (f ? [f.corners.length] : []))));
      expect(smallest).toBe(stem === 'MP9' ? 2 : 3);
    }, 180_000);
  }

  // F2 of the release's area 22: a piece copied out of a map's own section carries every draw style of it, so the header
  // text of some hundreds of them passed the 24 MiB the reader held it to, in a file well within the unpacked bound.
  it('MP2: 618 pieces of six faces copied from the map\'s own section, saved and read back', async () => {
    const geo = geometryOfMap(await loadMap(new FsAssetSource(DISC), 'RUN/MP2.ZDB')), from = geo.objects[0]!;
    const six = from.mesh.faces.flatMap((f, i) => (f ? [i] : [])).slice(0, 6);
    for (let n = 0; n < 618; n++) addObject(geo, facesCopy(geo, from, six, 'wall copy')!);
    expect(geometryRefusal({ geo, hull: null, lent: [] })).toBeNull();
    const file = encodeGeometry({ geo, hull: null, lent: [] });
    expect(file.length).toBeLessThan(GEOMETRY_INFLATED_MAX);
    const read = decodeGeometry(file);
    expect(read.geo.objects).toHaveLength(geo.objects.length);
    expect(read.geo.objects.at(-1)!.mesh.verts).toEqual(geo.objects.at(-1)!.mesh.verts);
  }, 180_000);

  // Ordinary work in the live release: Object mode, Select All, Duplicate, and Duplicate again (the copies are what is
  // selected after the first). Loaded as the Forge loads a map, each node of its world an object.
  for (const [stem, mb] of [['MP73', 124.9], ['MP53', 100.5]] as const) {
    it(`${stem}: everything duplicated twice, saved and read back: ${mb} MB unpacked`, async () => {
      const geo = geometryOfMap(await loadMap(new FsAssetSource(DISC), `RUN/${stem}.ZDB`, undefined, { worldNodes: true }));
      const own = geo.objects.length;
      let selected = [...geo.objects];
      for (let n = 0; n < 2; n++) selected = selected.map((o) => duplicateObject(geo, o));
      expect(own).toBeGreaterThan(200);
      expect(geometryRefusal({ geo, hull: null, lent: [] })).toBeNull();
      const file = encodeGeometry({ geo, hull: null, lent: [] });
      expect(file.length / (1024 * 1024)).toBeCloseTo(mb, 1);
      expect(geometryTooLarge(file.length, null)).toBeNull();
      const read = decodeGeometry(await gunzip(file));
      expect(read.geo.objects).toHaveLength(3 * own);
      expect(read.geo.objects.at(-1)!.mesh.verts).toEqual(geo.objects.at(-1)!.mesh.verts);
      // Far inside every other bound: only the size grows with copies.
      const meshes = [...new Set(geo.objects.map((o) => o.mesh))], count = (of: (m: (typeof meshes)[number]) => number): number => meshes.reduce((sum, m) => sum + of(m), 0);
      expect(count((m) => m.faces.length)).toBeLessThan(GEOMETRY_LIMITS.faces / 100);
      expect(count((m) => m.cVert.length)).toBeLessThan(GEOMETRY_LIMITS.corners / 10);
    }, 180_000);
  }
});
