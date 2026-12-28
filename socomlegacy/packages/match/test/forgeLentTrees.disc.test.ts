// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { groundPolygons, type GroundData } from '../../viewer/src/mover';
import { loadMap, type LoadedMap } from '../../viewer/src/loadMap';
import { floorGround, layoutGround, prototypePolygons, type PieceHull } from '../../viewer/src/forge/ground';
import type { Layout } from '../../viewer/src/forge/layout';
import { composeStaticPieces } from '../../viewer/src/testroomContent';
import { archiveParts, composeForgeSimMap, FORGE_FLOOR_SIZE, FORGE_PIECE_POLYS_MAX, ForgeLayoutTooLarge } from '../src/forgeSimMap';

/**
 * LATER 3289: a tree its own map holds only as clutter (Blizzard's, MP1), placed on another map as a prop: solid in the
 * room by the page's polygons (the original holds it solid on its own map: CLT.R2, research 422), up to the limits of
 * `viewer/src/forge/ground.ts` `openLentTrees`, by the layout's order whatever order the archives arrive in. The disc's
 * maps (`SOCOM_DISC`); a skip without it is not a pass.
 */
const HAVE = !!process.env.SOCOM_DISC && ['MP1', 'MP2', 'MP5'].every((m) => existsSync(resolve(process.env.SOCOM_DISC!, `RUN/${m}.ZDB`)));
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const bytesOf = (stem: string): Uint8Array => new Uint8Array(readFileSync(resolve(DISC, `RUN/${stem}.ZDB`)));
const read = async (stem: string): Promise<Uint8Array> => bytesOf(stem);
const pages = new Map<string, Promise<LoadedMap>>();
const page = (stem: string): Promise<LoadedMap> => {
  if (!pages.has(stem)) pages.set(stem, loadMap(new FsAssetSource(DISC), `RUN/${stem}.ZDB`, undefined, { clutterPrototypes: true }));
  return pages.get(stem)!;
};
const clutterOnly = (map: Pick<LoadedMap, 'props' | 'ground'>): string[] => [...new Set(map.props.map((p) => p.modelName))]
  .filter((m) => map.props.every((p) => p.modelName !== m || (p.paths ?? []).every((q) => q.startsWith('clutter/'))))
  .filter((m) => (prototypePolygons(map as LoadedMap, m)?.length ?? 0) > 0);
const at = (x: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, z, 1];
const whole = (g: GroundData): unknown => ({ owners: g.owners.map((o) => ({ ...o })), polys: groundPolygons(g) });
const solid = (g: GroundData): string[] => [...new Set(g.owners.filter((o) => o.path.startsWith('forge/piece_')).map((o) => o.path))];
/** The page's ground, as `forge/page.ts` `composeGround` hands its pieces to `layoutGround`: another map's cut from clutter is a lent tree. */
const pageGround = async (base: GroundData, home: string, pieces: Layout['pieces'], open: string[] = []): Promise<GroundData> => {
  const hulls: PieceHull[] = [];
  for (const [i, p] of pieces.entries()) {
    const [stem, model] = p.asset.split(':') as [string, string];
    const map = await page(stem), polys = prototypePolygons(map, model);
    if (polys) hulls.push({ owner: `forge/piece_${i}`, polys, m: p.m, ...(stem !== home && clutterOnly(map).includes(model) ? { lentTree: true as const } : {}) });
  }
  return layoutGround(base, hulls, null, undefined, open);
};
const blank = (pieces: Layout['pieces'], library = 'MP2'): Layout => ({ forge: 1, base: { kind: 'blank', library }, pieces, spawns: [] });

describe.skipIf(!HAVE)(`another map's clutter-only trees, placed as props${HAVE ? '' : ' (SOCOM_DISC absent)'}`, () => {
  it('one of each, upright, turned and scaled: solid in the room by the page\'s polygons, on a blank floor and on a map', async () => {
    const models = [...clutterOnly(await page('MP1')).map((m) => `MP1:${m}`), ...clutterOnly(await page('MP5')).map((m) => `MP5:${m}`)];
    expect(models.length, 'the rig: clutter-only models with collision').toBeGreaterThan(5);
    const c = Math.cos(0.7), s = Math.sin(0.7);
    const pieces: Layout['pieces'] = models.flatMap((asset, i) => [
      { asset, m: at(i * 150 - 1500, 0) },
      { asset, m: [1.5 * c, 0, -1.5 * s, 0, 0, 1.5, 0, 0, 1.5 * s, 0, 1.5 * c, 0, i * 150 - 1500, 5, 700, 1] },
      { asset, m: [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, i * 150 - 1500, 5, 1400, 1] },
    ]);
    const room = (await composeForgeSimMap(blank(pieces), read)).map.ground;
    expect(solid(room)).toEqual(pieces.map((_, i) => `forge/piece_${i}`));
    expect(whole(room)).toEqual(whole(await pageGround(floorGround(FORGE_FLOOR_SIZE), 'MP2', pieces)));
    const onMap = (await composeForgeSimMap({ ...blank(pieces), base: { kind: 'map', archive: 'MP2' } }, read)).map.ground;
    expect(solid(onMap)).toEqual(solid(room));
    expect(whole(onMap)).toEqual(whole(await pageGround((await page('MP2')).ground!, 'MP2', pieces)));
  }, 300_000);

  it('2,000 packed in 600 x 600: hosted, the same trees solid on both, whichever archive arrives first', async () => {
    const [a] = clutterOnly(await page('MP1')), [b] = clutterOnly(await page('MP5'));
    const pieces: Layout['pieces'] = Array.from({ length: 2000 }, (_, i) => ({ asset: i % 3 ? `MP1:${a}` : `MP5:${b}`, m: at((i % 45) * 13 - 290, Math.floor(i / 45) * 13 - 290) }));
    const open: string[] = [];
    const want = whole(await pageGround(floorGround(FORGE_FLOOR_SIZE), 'MP2', pieces, open));
    expect(open.length).toBeGreaterThan(1000);
    for (const slow of ['MP1', 'MP5']) {
      const { map } = await composeForgeSimMap(blank(pieces), async (stem) => { if (stem === slow) await new Promise((r) => { setTimeout(r, 200); }); return bytesOf(stem); });
      expect(whole(map.ground)).toEqual(want);
      expect(solid(map.ground)).toHaveLength(pieces.length - open.length);
    }
  }, 300_000);

  it('the page that joins a room (`composeStaticPieces`) opens the trees the Forge opens', async () => {
    const [a] = clutterOnly(await page('MP1')), home = await page('MP2');
    const pieces: Layout['pieces'] = Array.from({ length: 400 }, (_, i) => ({ asset: `MP1:${a}`, m: at((i % 20) * 10, Math.floor(i / 20) * 10) }));
    const layout: Layout = { ...blank(pieces), base: { kind: 'map', archive: 'MP2' } };
    const joined = composeStaticPieces(home, layout, new Map([['MP1', await page('MP1')]]), null).map.ground!;
    const open: string[] = [];
    expect(whole(joined)).toEqual(whole(await pageGround(home.ground!, 'MP2', pieces, open)));
    expect(open.length).toBeGreaterThan(0);
    expect(whole((await composeForgeSimMap(layout, read)).map.ground)).toEqual(whole(joined));
  }, 300_000);

  it('trees with collision off use up no limit on that page, as in the room', async () => {
    const [a] = clutterOnly(await page('MP1')), home = await page('MP2');
    const pieces: Layout['pieces'] = Array.from({ length: 250 }, (_, i) => ({ asset: `MP1:${a}`, m: at((i % 20) * 10, Math.floor(i / 20) * 10), ...(i < 200 ? { collision: false as const } : {}) }));
    const layout: Layout = { ...blank(pieces), base: { kind: 'map', archive: 'MP2' } };
    const joined = composeStaticPieces(home, layout, new Map([['MP1', await page('MP1')]]), null).map.ground!;
    expect(solid(joined)).toEqual(pieces.slice(200).map((_, i) => `forge/piece_${200 + i}`));
    expect(whole((await composeForgeSimMap(layout, read)).map.ground)).toEqual(whole(joined));
  }, 300_000);

  it('a layout at the 20,000 with trees beside it is hosted, the trees open; past it without them it is refused as before', async () => {
    const mp72 = await page('MP72');
    const [big] = [...new Set(mp72.props.map((p) => p.modelName))].map((m) => ({ m, n: prototypePolygons(mp72, m)?.length ?? 0 })).sort((x, y) => y.n - x.n);
    const many = Math.floor(FORGE_PIECE_POLYS_MAX / big!.n);
    const props: Layout['pieces'] = Array.from({ length: many }, (_, i) => ({ asset: `MP72:${big!.m}`, m: at((i % 10) * 700 - 3500, Math.floor(i / 10) * 700 - 3500) }));
    const left = FORGE_PIECE_POLYS_MAX - many * big!.n;
    const [a] = clutterOnly(await page('MP1')), each = prototypePolygons(await page('MP1'), a!)!.length;
    const trees: Layout['pieces'] = Array.from({ length: Math.floor(left / each) + 40 }, (_, i) => ({ asset: `MP1:${a}`, m: at((i % 60) * 60 - 1800, Math.floor(i / 60) * 60) }));
    const { map } = await composeForgeSimMap(blank([...trees, ...props]), read);
    expect(solid(map.ground).filter((p) => Number(p.slice(12)) >= trees.length)).toHaveLength(many);
    expect(trees.length - solid(map.ground).filter((p) => Number(p.slice(12)) < trees.length).length).toBeGreaterThanOrEqual(40);
    await expect(composeForgeSimMap(blank([...props, props[0]!]), read)).rejects.toBeInstanceOf(ForgeLayoutTooLarge);
  }, 300_000);

  it('the base map\'s own trees stay as they are in the room today: solid, outside the limit', async () => {
    const [a] = clutterOnly(await page('MP1'));
    const pieces: Layout['pieces'] = Array.from({ length: 260 }, (_, i) => ({ asset: `MP1:${a}`, m: at((i % 20) * 10, Math.floor(i / 20) * 10) }));
    const { map } = await composeForgeSimMap(blank(pieces, 'MP1'), read);
    expect(solid(map.ground)).toHaveLength(260);
    expect(whole(map.ground)).toEqual(whole(await pageGround(floorGround(FORGE_FLOOR_SIZE), 'MP1', pieces)));
  }, 300_000);

  it.each(['MP1', 'MP5', 'MP10', 'MP61', 'MP82'])('%s: every clutter-only model\'s cut in the room is the page\'s, value for value', async (stem) => {
    const map = await page(stem), parts = archiveParts(bytesOf(stem), `RUN/${stem}.ZDB`) as unknown as LoadedMap;
    const models = clutterOnly(map);
    expect(clutterOnly(parts).sort()).toEqual([...models].sort());
    for (const m of models) expect(prototypePolygons(parts, m), m).toEqual(prototypePolygons(map, m));
  }, 300_000);
});
