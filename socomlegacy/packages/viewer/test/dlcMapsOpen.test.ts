import { existsSync, openAsBlob, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DLC_MAP_PINS, type AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import { buildPageWorld, type PageWorldHooks } from '../src/matchWorld';
import { readDlcMaps } from '../src/mods/dlcMaps';
import { buildWorld } from '../src/world';

/**
 * Each downloadable map opens: the owner's package over the disc, through the page's own load, its drawn world and its
 * scripts' first seconds. Read where the files are; skipped without them. It says the map opens, not that it is right.
 */
const disc = process.env.SOCOM_DISC, root = process.env.SOCOM_PC_ROOT;
const IMAGE = process.env.S2U_DLC_IMAGE ?? (root ? resolve(root, '../socom2-dlc-hdd/image/SOCOM II HDD.raw') : '');
const have = !!disc && existsSync(resolve(disc, 'RUN/MP52.ZDB')) && IMAGE !== '' && existsSync(IMAGE);
const noop = (): void => {};

describe.skipIf(!have)(`the three downloadable maps open${have ? '' : ' (no SOCOM_DISC or no disk image: skipped)'}`, () => {
  let maps: Awaited<ReturnType<typeof readDlcMaps>>;
  beforeAll(async () => {
    const blob = await openAsBlob(IMAGE);
    maps = await readDlcMaps({ image: { name: 'image', size: statSync(IMAGE).size,
      read: async (at, length) => new Uint8Array(await blob.slice(at, at + length).arrayBuffer()) } }, { pins: DLC_MAP_PINS });
  }, 120_000);

  it.each([['MP63', 'AFTER HOURS', 5], ['MP74', 'LIBERATION', 3], ['MP54', 'LAST BASTION', 1]] as const)('%s, %s', async (stem, name, type) => {
    const dlc = maps.find((m) => m.stem === stem)!, over = new FsAssetSource(disc!);
    const source: AssetSource = { list: () => over.list(), read: (p) => (p === dlc.path ? Promise.resolve(dlc.bytes) : over.read(p)) };
    const map = await loadMap(source, dlc.path);
    expect([map.name, map.archive, map.gameType]).toEqual([name, stem, type]);
    expect(map.world.length).toBeGreaterThan(0);
    expect(map.props.length).toBeGreaterThan(0);
    expect(map.slots.length).toBeGreaterThan(0);
    expect(map.ground).toBeTruthy();
    expect(map.body && map.terrorist, 'both sides have a character').toBeTruthy();
    const view = buildWorld(map);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const page = buildPageWorld(map, { setNodeActive: view.setNodeActive.bind(view), moveNode: view.moveNode.bind(view), sound: noop, effect: noop, log: noop } as unknown as PageWorldHooks)!;
    expect(page).toBeTruthy();
    for (let i = 0; i < 60; i++) page.world.step(1 / 30);
  }, 120_000);
});
