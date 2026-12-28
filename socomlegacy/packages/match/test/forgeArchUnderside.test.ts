// @vitest-environment node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { CROSSROADS_ARCH_WALKWAYS_OWNER, polygonNormal, segmentHits, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { groundGrid, groundPolygons } from '../../viewer/src/mover';
import { simMapFromBytes } from '../../viewer/src/simMap';
import { loadMap, type LoadedMap } from '../../viewer/src/loadMap';
import { prototypePolygons } from '../../viewer/src/forge/ground';
import type { Layout } from '../../viewer/src/forge/layout';
import { archiveParts, composeForgeSimMap } from '../src/forgeSimMap';

/**
 * CROSSROADS-ARCH-UNDERSIDE in the Forge (the owner's departure, MISSION OT.R236 (1): "a copy of the bridge placed in
 * the Forge carries them"; R1690). A Forge piece's collision is its prototype's polygons cut from the hull of the
 * archive it comes from (`viewer/src/forge/ground.ts` `prototypePolygons`). The page cuts them from its `LoadedMap`'s
 * hull, built by `mapCollision` (`viewer/src/loadMap.ts`), so the departure's twins ride in its copy of an arch. The
 * room cuts them from `archiveParts`' hull: the base's own when the piece's archive is the base (`simMapFromBytes`,
 * `mapCollision` again), else the archive's own, built here -- which took `worldCollision` and `collisionOwners`
 * straight, without the departure, so a Crossroads arch placed on another map's layout was solid from below on the page
 * and not in the room. Fixture-backed (MP72, MP2); skipped without them.
 */
const MP72 = fixture('RUN/MP72.ZDB'), MP2 = fixture('RUN/MP2.ZDB');
const FIXTURE_ROOT = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const read = async (stem: string): Promise<Uint8Array> => {
  const bytes = fixture(`RUN/${stem}.ZDB`);
  if (!bytes) throw new Error(`no ${stem}`);
  return bytes;
};
const [WALKWAY] = CROSSROADS_ARCH_WALKWAYS_OWNER as readonly [string, string];
/** Whether `b` is `a`'s points in reverse vertex order: a twin of it. */
const reversedOf = (a: Float32Array, b: Float32Array): boolean => {
  const n = a.length / 3;
  if (b.length !== a.length) return false;
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) if (a[(n - 1 - i) * 3 + k] !== b[i * 3 + k]) return false;
  return true;
};
const added = (owners: readonly { path: string; added?: number }[]): [string, number][] =>
  owners.filter((o) => o.added).map((o): [string, number] => [o.path, o.added!]).sort((a, b) => a[0].localeCompare(b[0]));

describe.skipIf(!MP72 || !MP2)(`CROSSROADS-ARCH-UNDERSIDE: the Forge's copies carry the twins, in the room as on the page${MP72 && MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const room = MP72 ? simMapFromBytes(MP72, 'RUN/MP72.ZDB') : null;
  /** MP72 as the room's Forge reads it with its base hull: patched by `mapCollision`, the reference. */
  const view = (): LoadedMap => archiveParts(MP72!, 'RUN/MP72.ZDB', room!.ground) as unknown as LoadedMap;
  /** The arch's model: the prop whose placement path is the nearest above the walkway's healthy owner. */
  const archModel = (): { model: string; m: number[] } => {
    let best: { model: string; m: number[]; path: string } | null = null;
    for (const p of view().props) {
      const paths = p.paths ?? [];
      for (let i = 0; i < paths.length; i++) {
        const path = paths[i]!;
        // A placement's path is a node of the model (MP72's `arch`: `.../arch=arch/healthy`, `/destroyed`, `/parts/part_1` ...):
        // the walkway's owner IS one of them, or sits under one.
        if ((WALKWAY === path || WALKWAY.startsWith(`${path}/`)) && (best === null || path.length > best.path.length)) {
          best = { model: p.modelName, m: Array.from(p.matrices.subarray(i * 16, i * 16 + 16)), path };
        }
      }
    }
    expect(best, 'the rig: a placement above the arch\'s healthy owner').not.toBeNull();
    return best!;
  };

  it('MP72\'s own parts (no base hull given: MP72 a library of another layout) carry the same twins as the room\'s MP72 hull (RED: none)', () => {
    const own = archiveParts(MP72!, 'RUN/MP72.ZDB');
    expect(added(room!.ground.owners), 'the rig: the room\'s MP72 hull').toHaveLength(3);
    expect(added(own.ground.owners)).toEqual(added(room!.ground.owners));
  });

  it('an arch placed on a layout of another map (a blank floor, MP2\'s library): the room\'s piece is the page\'s, twins and all, and a blast from below meets it (RED: it passed)', async () => {
    const { model, m } = archModel();
    const at = [...m]; at[12] = 0; at[13] = 0; at[14] = 0;                        // the piece at the floor's middle
    const layout: Layout = { forge: 1, base: { kind: 'blank', library: 'MP2' }, pieces: [{ asset: `MP72:${model}`, m: at }], spawns: [] };
    const { map, missing } = await composeForgeSimMap(layout, read);
    expect(missing).toBe(0);
    const all = groundPolygons(map.ground);
    const piece: WorldPoly[] = map.ground.owners.filter((o) => o.path === 'forge/piece_0').flatMap((o) => all.slice(o.first, o.first + o.count));
    // The page's copy (`viewer/src/forge/page.ts`: `prototypePolygons` over the page's own `loadMap`) and the room's agree.
    const page = await loadMap(new FsAssetSource(FIXTURE_ROOT), 'RUN/MP72.ZDB');
    expect(piece.length).toBe(prototypePolygons(page, model)!.length);
    expect(piece.length).toBe(prototypePolygons(view(), model)!.length);
    // A downward twin of the walkway in the piece, and a blast line from just under it up through it meets the piece there.
    const twin = piece.find((p) => (polygonNormal(p.points)?.[1] ?? 0) < -0.99 && piece.some((q) => q !== p && reversedOf(q.points, p.points)));
    expect(twin, 'a face of the copy facing down, the reverse of one facing up').toBeDefined();
    const n = twin!.points.length / 3;
    const c = [0, 1, 2].map((k) => Array.from({ length: n }, (_, i) => twin!.points[i * 3 + k]!).reduce((s, v) => s + v, 0) / n) as [number, number, number];
    const hits = segmentHits(groundGrid(map.ground), [c[0], c[1] - 2, c[2]], [c[0], c[1] + 2, c[2]], () => true, undefined, 'blast');
    expect(hits.some((h) => h.owner.path === 'forge/piece_0' && Math.abs(h.point[1] - c[1]) < 1e-3), 'a blast from under the copy meets it').toBe(true);
  }, 120_000);
});
