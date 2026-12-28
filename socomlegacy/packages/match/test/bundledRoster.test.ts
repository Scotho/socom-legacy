import { expect, it, vi } from 'vitest';
import type { Layout } from '@s2u/creator-contracts';
import type { LoadedMap } from '../../viewer/src/loadMap';
import type { SimSkeleton } from '../../viewer/src/simMap';
import { bundledHitBodies } from '../src/bundledRoster';

const layout: Layout = {
  forge: 1, base: { kind: 'map', archive: 'MP72' }, pieces: [], spawns: [],
  settings: { characters: {
    seal: [{ map: 'MP6', index: 1 }, { map: 'MP72', index: 0 }, { map: 'MP6', index: 0 }, { map: 'MP6', index: 1 }],
    terrorist: [],
  } },
};
const pair = { l: {}, r: {} };
const body = (model: string) => ({
  model, character: model, skeleton: { parts: [{}] }, motion: { clips: [{}], table: new Map([['clip', {}]]) },
  idles: { stand: {}, crouch: {}, prone: {} }, leans: { stand: pair, crouch: pair, prone: pair },
}) as unknown as SimSkeleton;
const home = { seal: [body('home')], terrorist: [body('other')] };
const donor = { seal: [body('first'), body('second')], terrorist: [body('wrong side')] };
const map = {
  archive: 'MP72', types: { seal: [donor.seal[1], home.seal[0], donor.seal[0], donor.seal[1]], terrorist: home.terrorist },
} as unknown as LoadedMap;

it('selects each hit body by side and column and reads each distinct donor once without changing the base', async () => {
  const load = vi.fn(async () => donor);
  expect(await bundledHitBodies({ base: layout.base }, map, home, load)).toBe(home);
  expect(load).not.toHaveBeenCalled();
  const out = await bundledHitBodies(layout, map, home, load);
  expect(load.mock.calls).toEqual([['MP6']]);
  expect(out.seal).toEqual(map.types!.seal);
  expect(out.terrorist).toBe(home.terrorist);
  expect(home.seal).toHaveLength(1);
});

it('refuses missing, mismatched or idle-only skeletons before the room can fall back to another character', async () => {
  const good = body('first');
  for (const first of [
    null, body('other'), { ...good, motion: undefined },
    { ...good, motion: { ...good.motion!, clips: [] } }, { ...good, motion: { ...good.motion!, table: null } },
    { ...good, idles: { ...good.idles, crouch: null } },
    { ...good, leans: { ...good.leans, prone: { ...good.leans.prone, l: null } } },
  ]) {
    await expect(bundledHitBodies(layout, map, home, async () => ({ ...donor, seal: [first, donor.seal[1]!] })))
      .rejects.toThrow(/roster|hit body/i);
  }
});
