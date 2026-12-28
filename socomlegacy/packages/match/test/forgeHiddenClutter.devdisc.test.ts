// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseClutter, parseSceneGraph, placeClutter, r0004DropsClutter, type ClutterInstance } from '@s2u/scene';
import { simMapFromBytes, type SimMap } from '../../viewer/src/simMap';
import type { LoadedMap } from '../../viewer/src/loadMap';
import { groundWithout, placementsOf } from '../../viewer/src/forge/hide';
import { prototypePolygons } from '../../viewer/src/forge/ground';
import { placementKey } from '../../viewer/src/forge/layout';
import { archiveParts } from '../src/forgeSimMap';

/**
 * LATER 999 (product track; the Forge's hide, a browser adaptation): a base map's clutter placement hidden in a layout
 * takes its collision out of the hull, on the page and in the room alike, as any other placement's. Since CLT-2 the
 * hull's clutter owners are `clutter/<model>#<record>` (CLT.R3); the page named a clutter placement `clutter/<model>`,
 * so hiding one dropped the drawing and kept the collision (an invisible wall), and the server's `archiveParts` listed
 * no clutter, so its `placementsOf` never found the hidden key. The creator catalogue read a clutter model's
 * polygons by the same path (`prototypePolygons`) and so found none.
 *
 * Blizzard (MP1), `alaska4d_tree02b` at (1875.09, 51.15, 1238.62): 8 polygons (3 trunk, 5 bough). A dev-disc test: it
 * skips without `SOCOM_DISC`.
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const HAVE_MP1 = !!DISC && existsSync(resolve(DISC, 'RUN', 'MP1.ZDB'));
const TREE = 'alaska4d_tree02b';
const AT = [1875.09, 51.15, 1238.62] as const;
const under = (path: string, prefix: string): boolean => path === prefix || path.startsWith(`${prefix}/`);

describe.skipIf(!HAVE_MP1)(`LATER 999: a hidden clutter placement leaves the hull${HAVE_MP1 ? '' : ' (SOCOM_DISC absent)'}`, () => {
  let cached: { bytes: Uint8Array; m: SimMap; instances: ClutterInstance[]; page: Pick<LoadedMap, 'props' | 'ground'> } | null = null;
  const load = () => {
    if (!cached) {
      const bytes = new Uint8Array(readFileSync(resolve(DISC, 'RUN', 'MP1.ZDB')));
      const toc = parseZdb(bytes);
      const m = simMapFromBytes(bytes, 'RUN/MP1.ZDB');
      const instances = parseClutter(Zar.parse(zdbMember(bytes, toc, 'CLUTTER.ZAR')));
      // The page's clutter placements (`loadMap.ts` `clutter`): `placeClutter`, r0004's drop kept, one prop entry a model.
      const models = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, 'MP1_GEO.ZED')));
      const { placed } = placeClutter(models, instances, (c) => !r0004DropsClutter('MP1', c.modelName, c.matrix));
      const byModel = new Map<string, { matrices: number[]; paths: string[] }>();
      for (const p of placed) {
        const e = byModel.get(p.modelName) ?? { matrices: [], paths: [] };
        e.matrices.push(...p.world);
        e.paths.push(p.path);
        byModel.set(p.modelName, e);
      }
      const props = [...byModel].map(([modelName, e]) => ({ modelName, matrices: Float32Array.from(e.matrices), paths: e.paths }));
      cached = { bytes, m, instances, page: { props, ground: m.ground } as unknown as Pick<LoadedMap, 'props' | 'ground'> };
    }
    return cached;
  };
  const fir = () => {
    const { m, instances } = load();
    const record = instances.findIndex((c) => c.modelName === TREE
      && Math.abs(c.matrix[12]! - AT[0]) < 0.01 && Math.abs(c.matrix[13]! - AT[1]) < 0.01 && Math.abs(c.matrix[14]! - AT[2]) < 0.01);
    expect(record, 'the fir in CLUTTER.ZAR').toBeGreaterThanOrEqual(0);
    const c = instances[record]!.matrix;
    const key = placementKey(TREE, c[12]!, c[13]!, c[14]!);
    const own = m.ground.owners.filter((o) => o.count > 0 && under(o.path, `clutter/${TREE}#${record}`));
    expect(own.length, 'the fir owns collision in the hull (CLT-2)').toBeGreaterThan(0);
    return { record, key, own };
  };
  const dropped = (before: SimMap['ground'], after: SimMap['ground']): string[] => {
    const kept = new Set(after.owners.map((o) => `${o.path}@${o.modelName}`));
    return before.owners.filter((o) => o.count > 0 && !kept.has(`${o.path}@${o.modelName}`)).map((o) => o.path);
  };

  it('the page: hiding the fir drops its owners, and only its, from the hull', () => {
    const { page, m } = load();
    const { key, own } = fir();
    const hidden = placementsOf(page as LoadedMap, [key]);
    expect(hidden.size, 'the page finds the hidden fir among its placements').toBeGreaterThan(0);
    const after = groundWithout(page as LoadedMap, m.ground, hidden);
    expect(dropped(m.ground, after).sort()).toEqual(own.map((o) => o.path).sort());
  });

  it('the room: the server finds the hidden fir among its archive\'s placements and drops the same owners', () => {
    const { bytes, m } = load();
    const { key, own } = fir();
    const parts = archiveParts(bytes, 'RUN/MP1.ZDB', m.ground);
    const view = parts as unknown as LoadedMap;
    const hidden = placementsOf(view, [key]);
    expect(hidden.size, 'archiveParts lists the clutter placements').toBeGreaterThan(0);
    expect(dropped(m.ground, groundWithout(view, m.ground, hidden)).sort()).toEqual(own.map((o) => o.path).sort());
  });

  it('a creation saved before this change still hides the fir: a layout names a hidden placement by model and place, never by its path', () => {
    // The key a saved creation holds (`layout.ts` `placementKey`, `<model>@x,y,z` in whole units) -- the same before and
    // after LATER 999, which renames only the placement's PATH; the layout and the wire carry the key alone.
    const SAVED = 'alaska4d_tree02b@1875,51,1239';
    const { page, bytes, m } = load();
    const { key, own } = fir();
    expect(key).toBe(SAVED);
    const want = own.map((o) => o.path).sort();
    expect(dropped(m.ground, groundWithout(page as LoadedMap, m.ground, placementsOf(page as LoadedMap, [SAVED]))).sort()).toEqual(want);
    const view = archiveParts(bytes, 'RUN/MP1.ZDB', m.ground) as unknown as LoadedMap;
    expect(dropped(m.ground, groundWithout(view, m.ground, placementsOf(view, [SAVED]))).sort()).toEqual(want);
  });

  it('MP5, the review’s F1: hiding one part of a many-part clutter instance hides every part and the instance’s collision', () => {
    if (!existsSync(resolve(DISC, 'RUN', 'MP5.ZDB'))) return;
    const bytes = new Uint8Array(readFileSync(resolve(DISC, 'RUN', 'MP5.ZDB')));
    const m = simMapFromBytes(bytes, 'RUN/MP5.ZDB');
    const view = archiveParts(bytes, 'RUN/MP5.ZDB', m.ground) as unknown as LoadedMap;
    const parts: { key: string; slot: string }[] = [];
    view.props.forEach((p, prop) => p.paths?.forEach((path, i) => {
      if (path === 'clutter/bananatree1#282') parts.push({ key: placementKey(p.modelName, p.matrices[i * 16 + 12]!, p.matrices[i * 16 + 13]!, p.matrices[i * 16 + 14]!), slot: `${prop}:${i}` });
    }));
    expect(parts.length, 'bananatree1#282 is drawn in several parts').toBeGreaterThan(1);
    const own = m.ground.owners.filter((o) => o.count > 0 && under(o.path, 'clutter/bananatree1#282')).map((o) => o.path);
    expect(own.length).toBeGreaterThan(0);
    for (const one of parts) {
      const hidden = placementsOf(view, [one.key]);
      expect([...hidden].sort(), `hiding ${one.key}`).toEqual(parts.map((q) => q.slot).sort());
      expect(dropped(m.ground, groundWithout(view, m.ground, hidden)).sort()).toEqual([...own].sort());
    }
  });

  it('the creator catalogue: a clutter model\'s prototype polygons are found (its 8: 3 trunk, 5 bough)', () => {
    const { page } = load();
    const polys = prototypePolygons(page as LoadedMap, TREE);
    expect(polys?.length ?? 0).toBe(8);
  });
});
