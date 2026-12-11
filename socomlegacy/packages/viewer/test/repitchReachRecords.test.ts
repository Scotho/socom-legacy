import { describe, expect, it } from 'vitest';
import { readKitTable, UNITS_PER_METRE } from '@s2u/scene';
import { fixture } from '../../archive/test/fixtures';
import { AIM_REACH_FLOOR } from '../src/fireCore';
import { AT_OPEN_REACH_ADAPTATION } from '../src/net/shotCone';

/**
 * LATER 1754 (the D23 review F4's re-check N4: the 600 floor and the item-up case): the room casts a switch's expectation
 * `AT_OPEN_REACH_ADAPTATION` (550) long where the page casts its eye ray's reach (`aimReach`: the range floored at
 * `AIM_REACH_FLOOR`, capped at the map's MID plus the view's extension; an item up, `throwAimReach`, floored the same).
 * The bound in `repitchExpect.test.ts` holds for any page reach of at least 550; this pins the disc side of that premise:
 * every record of `RUN/ZWEAPON.ZAR` -- firearms and items alike -- reaches at least the floor, so the floor never
 * shortens a page's reach below the room's. Disc data through the repository's reader (the test fixture; it skips
 * without it).
 */
const ZWEAPON = fixture('RUN/ZWEAPON.ZAR');

describe.skipIf(!ZWEAPON)('LATER 1754: every ZWEAPON record reaches at least the aim floor (600), above the room\'s 550', () => {
  it('no record\'s Maximum_Range is under the floor', () => {
    const records = [...readKitTable(ZWEAPON!).records.values()];
    expect(records.length).toBeGreaterThan(40);
    const short = records.filter((r) => r.maximumRange * UNITS_PER_METRE < AIM_REACH_FLOOR).map((r) => r.name);
    expect(short).toEqual([]);
    expect(AT_OPEN_REACH_ADAPTATION).toBeLessThan(AIM_REACH_FLOOR);
  });
});
