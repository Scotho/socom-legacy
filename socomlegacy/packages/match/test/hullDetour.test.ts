import { describe, expect, it } from 'vitest';
import { zoneCentre, zonesOfKind } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { simMapFromBytes } from '../../viewer/src/sim';
import { DETOUR_SLICE, hullDetour } from '../../viewer/e2e/hullDetour';
import { HostagePathPlanner } from '../src/hostagePath';

/**
 * #1092 (product track, a test instrument; nothing of the game): the round specs' harness is the match server, so a search it makes
 * in one go stops the match. On 2026-12-22 the search for Death Trap's way round a stuck point (one of 66 points, found) took up
 * to 5.8 s without a word, and both pages gave the link up at 4 s, as they are built to.
 */
const MP6 = fixture('RUN/MP6.ZDB');

describe.skipIf(!MP6)(`the harness's way round a point no body stands on${MP6 ? '' : FIXTURES_ABSENT}`, () => {
  const setup = () => {
    const map = simMapFromBytes(MP6!, 'RUN/MP6.ZDB'), planner = new HostagePathPlanner(map.ai!);
    const zones = zonesOfKind(map.ai!, 1).map(({ sub, zone }) => zoneCentre(sub, zone)!), from = zones[0]!;
    let pauses = 0;
    const search = (goals: [number, number, number][]) => hullDetour(map.grid, (at) => planner.locate(at), from, goals, async () => { pauses++; });
    return { from, search, pauses: () => pauses };
  };

  it('gives the match its thread back all through a search that finds nothing', async () => {
    const { from, search, pauses } = setup();
    const got = await search([[from[0] + 5_000, from[1], from[2]]]);           // past the 200 u the search goes: every way is tried
    expect(got).toMatchObject({ path: null, reached: -1 });
    expect(got.tried).toBeGreaterThan(10 * DETOUR_SLICE);
    expect(pauses()).toBe(Math.floor((got.tried - 1) / DETOUR_SLICE));
  }, 60_000);

  it('finds a way to a near goal, each step a body can walk', async () => {
    const { from, search } = setup();
    const got = await search([[from[0] + 5_000, from[1], from[2]], [from[0] + 10, from[1], from[2]], [from[0] - 10, from[1], from[2]], [from[0], from[1], from[2] + 10], [from[0], from[1], from[2] - 10]]);
    expect(got.reached).toBeGreaterThan(0);
    let at: readonly number[] = from;
    for (const p of got.path!) { expect(Math.hypot(p[0]! - at[0]!, p[2]! - at[2]!)).toBeLessThan(7.6); at = p; }
  });
});
