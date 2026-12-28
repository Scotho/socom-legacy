// @vitest-environment node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { groundPolygons, type GroundData } from '../../viewer/src/mover';
import { loadMap } from '../../viewer/src/loadMap';
import { clutterPieceOwner, floorGround, layoutGround, prototypePolygons, type ClutterPieceHull, type PieceHull } from '../../viewer/src/forge/ground';
import { onlineCreatorLayoutRefusal, type Layout } from '../../viewer/src/forge/layout';
import { composeForgeSimMap, FORGE_FLOOR_SIZE } from '../src/forgeSimMap';

/**
 * A prop's collision off (`Piece.collision`) and a prop placed as clutter (`Piece.clutter`) in a lobby's room (a
 * browser/server adaptation): the room's ground is the one the page composes, for both, so neither side has a wall the
 * other does not. The page's side is its own loader (`loadMap` with the clutter walks, as `forge/forgeWorker.ts` asks)
 * and the entries `forge/page.ts` `composeGround` hands `layoutGround`. Fixture-backed (MP2); skipped without it.
 */
const MP2 = fixture('RUN/MP2.ZDB');
const FIXTURE_ROOT = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const read = async (stem: string): Promise<Uint8Array> => {
  const bytes = fixture(`RUN/${stem}.ZDB`);
  if (!bytes) throw new Error(`no ${stem}`);
  return bytes;
};
/** A column-major 4x4: turned about y, one scale, a place. */
const at = (x: number, z: number, yaw = 0, k = 1): number[] => {
  const c = Math.cos(yaw) * k, s = Math.sin(yaw) * k;
  return [c, 0, -s, 0, 0, k, 0, 0, s, 0, c, 0, x, 0, z, 1];
};
/** All a body, a shot or a probe reads of a ground: every owner whole, and every polygon. */
const whole = (g: GroundData): unknown => ({ owners: g.owners.map((o) => ({ ...o })), polys: groundPolygons(g) });

describe.skipIf(!MP2)(`a prop's collision off and a clutter prop in the room as on the page${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('the two grounds are equal, piece by piece, and neither setting keeps the layout out of a lobby', async () => {
    const page = await loadMap(new FsAssetSource(FIXTURE_ROOT), 'RUN/MP2.ZDB', undefined, { clutterPrototypes: true });
    const solid = [...new Set(page.props.map((p) => p.modelName))]
      .filter((m) => page.clutterPrototypes?.[m] && (prototypePolygons(page, m)?.length ?? 0) > 0);
    expect(solid.length, 'the rig: models with collision both ways').toBeGreaterThan(1);
    const pieces: Layout['pieces'] = [];
    for (const [i, m] of solid.slice(0, 12).entries()) {
      const asset = `MP2:${m}`, x = i * 300 - 1500;
      pieces.push({ asset, m: at(x, -600, 0.4) }, { asset, m: at(x, 0, 0.7), collision: false }, { asset, m: at(x, 600, 1.1, 1.5), clutter: true });
    }
    const layout: Layout = { forge: 1, base: { kind: 'blank', library: 'MP2' }, pieces, spawns: [] };
    const entries: (PieceHull | ClutterPieceHull)[] = pieces.map((p, i) => {
      const model = p.asset.slice('MP2:'.length);
      return p.clutter
        ? { owner: clutterPieceOwner(model, i), clutter: page.clutterPrototypes![model]!, modelName: model, m: p.m }
        : { owner: `forge/piece_${i}`, polys: prototypePolygons(page, model)!, m: p.m, ...(p.collision === false ? { noCollision: true as const } : {}) };
    });
    const pages = layoutGround(floorGround(FORGE_FLOOR_SIZE), entries);
    const { map, missing } = await composeForgeSimMap(layout, read);
    expect(missing).toBe(0);
    const paths = map.ground.owners.map((o) => o.path);
    expect(paths.some((p) => p === 'forge/piece_0')).toBe(true);
    expect.soft(paths.some((p) => p === 'forge/piece_1'), 'its collision off: nothing to meet').toBe(false);
    expect.soft(paths.some((p) => p.startsWith(entries[2]!.owner)), 'clutter: named as the page names it').toBe(true);
    expect.soft(whole(map.ground)).toEqual(whole(pages));
    expect(onlineCreatorLayoutRefusal(layout)).toEqual([]);
  }, 180_000);
});
