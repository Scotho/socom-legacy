// @vitest-environment node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { CROSSROADS_ARCH_WALKWAYS_OWNER, polygonNormal, segmentHits, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { groundGrid, groundPolygons, type GroundData } from '../../viewer/src/mover';
import { loadMap, type LoadedMap } from '../../viewer/src/loadMap';
import { clutterPieceOwner, floorGround, layoutGround, prototypePolygons, type ClutterPieceHull, type PieceHull } from '../../viewer/src/forge/ground';
import type { Layout } from '../../viewer/src/forge/layout';
import { composeForgeSimMap, FORGE_FLOOR_SIZE } from '../src/forgeSimMap';

/**
 * LATER 2433: a Forge copy of Crossroads' arch placed as clutter is solid from below, in the room as on the page, as its
 * copy placed as a prop is (the owner's departure, MISSION OT.R236 (1); R1690, "sure on the arch"). The SEAL flat has no
 * copy: it is a node of the world, no model a piece can be made of, so the arch is the whole of it. Fixture-backed
 * (MP72, MP2); skipped without them.
 */
const HAVE = !!fixture('RUN/MP72.ZDB') && !!fixture('RUN/MP2.ZDB');
const FIXTURE_ROOT = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const at = (x: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, z, 1];
const whole = (g: GroundData): unknown => ({ owners: g.owners.map((o) => ({ ...o })), polys: groundPolygons(g) });
const polysOf = (g: GroundData, root: string): WorldPoly[] => {
  const all = groundPolygons(g);
  return g.owners.filter((o) => o.path === root || o.path.startsWith(`${root}/`)).flatMap((o) => all.slice(o.first, o.first + o.count));
};
/** The page's ground of `pieces`, as `forge/page.ts` `composeGround` hands them to `layoutGround`. */
const pageGround = (page: LoadedMap, pieces: Layout['pieces']): GroundData => layoutGround(floorGround(FORGE_FLOOR_SIZE), pieces.map((p, i): PieceHull | ClutterPieceHull => {
  const model = p.asset.slice(p.asset.indexOf(':') + 1);
  return p.clutter
    ? { owner: clutterPieceOwner(model, i), clutter: page.clutterPrototypes![model]!, modelName: model, m: p.m }
    : { owner: `forge/piece_${i}`, polys: prototypePolygons(page, model)!, m: p.m };
}));

describe.skipIf(!HAVE)(`Crossroads' arch copied as a prop and as clutter${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('both copies are solid from below at the walkway, in the room as on the page', async () => {
    const [, model] = /=([^/]+)\//.exec(CROSSROADS_ARCH_WALKWAYS_OWNER[0]!)!;
    const pieces: Layout['pieces'] = [{ asset: `MP72:${model}`, m: at(-300, 0) }, { asset: `MP72:${model}`, m: at(300, 0), clutter: true }];
    const layout: Layout = { forge: 1, base: { kind: 'blank', library: 'MP2' }, pieces, spawns: [] };
    const page = await loadMap(new FsAssetSource(FIXTURE_ROOT), 'RUN/MP72.ZDB', undefined, { clutterPrototypes: true });
    const { map, missing } = await composeForgeSimMap(layout, async (stem) => fixture(`RUN/${stem}.ZDB`)!);
    expect(missing).toBe(0);
    const clutterRoot = clutterPieceOwner(model!, 1);
    for (const [side, ground] of [['page', pageGround(page, pieces)], ['room', map.ground]] as const) {
      const prop = polysOf(ground, 'forge/piece_0'), clutter = polysOf(ground, clutterRoot);
      // The walkway's faces that face down, flat: the prop's twins; the clutter copy's own are the same six, 600 u along x.
      const twins = (ps: WorldPoly[], back: number): string[] => ps.filter((p) => (polygonNormal(p.points)?.[1] ?? 0) < -0.99
        && ps.some((q) => (polygonNormal(q.points)?.[1] ?? 0) > 0.99 && Array.from(q.points).sort().join() === Array.from(p.points).sort().join()))
        .map((p) => Array.from(p.points).map((v, k) => (v - (k % 3 === 0 ? back : 0)).toFixed(2)).join()).sort();
      expect(twins(prop, -300), `${side}: the prop`).toHaveLength(6);
      expect.soft(twins(clutter, 300), `${side}: the clutter copy`).toEqual(twins(prop, -300));
      const deck = prop.find((p) => (polygonNormal(p.points)?.[1] ?? 0) < -0.99)!, n = deck.points.length / 3;
      const c = [0, 1, 2].map((k) => Array.from({ length: n }, (_, i) => deck.points[i * 3 + k]!).reduce((s, v) => s + v, 0) / n) as [number, number, number];
      for (const [dx, root] of [[0, 'forge/piece_0'], [600, clutterRoot]] as const) {
        const hits = segmentHits(groundGrid(ground), [c[0] + dx, c[1] - 2, c[2]], [c[0] + dx, c[1] + 2, c[2]], () => true, undefined, 'blast');
        expect.soft(hits.some((h) => h.owner.path.startsWith(root)), `${side}: a blast from under ${root}`).toBe(true);
      }
    }
    expect(whole(map.ground)).toEqual(whole(pageGround(page, pieces)));
  }, 180_000);
});
