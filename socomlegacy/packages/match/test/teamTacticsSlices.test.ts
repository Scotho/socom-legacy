import { describe, expect, it } from 'vitest';
import { performance } from 'node:perf_hooks';
import { FsAssetSource } from '@s2u/archive/node';
import { resolve } from 'node:path';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadKitSource, simMapFromBytes } from '../../viewer/src/sim';
import { WalkingNavigation, prepareBotNavigation, validateBotNavigation } from '../src/bots/navigation';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';
import { TEAM_TACTICS_ADAPTATION, TeamTactics } from '../src/bots/teamTactics';

/**
 * LATER 521 (product track, a server timing adaptation; the original has no server): `TeamTactics.prepare` must not
 * hold the event loop for one slice longer than TEAM_TACTICS_SLICE_ADAPTATION between its yields, on the real MP2 hull.
 * Reads the disc fixtures (skipped without them).
 */
/** Product-track timing, an adaptation: the longest synchronous slice `prepare` may run between two yields, in ms. */
const TEAM_TACTICS_SLICE_ADAPTATION = 50;
/** The review's F2: the 99th percentile holds the bound; one slice may reach this on a loaded host (other seats' runs). */
const TEAM_TACTICS_SLICE_MAX_ADAPTATION = 150;
const ROOT = resolve(process.env.S2U_TEST_FIXTURES ?? resolve(import.meta.dirname, '../../../test-fixtures'));
const MP2 = fixture('RUN/MP2.ZDB');
const READY = !!MP2;

describe.skipIf(!READY)(`TeamTactics.prepare slices on native Frostfire${READY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('yields within 50 ms (p99; 150 ms at most) and prepares the stations of the loop before LATER 521', async () => {
    const source = await loadKitSource(new FsAssetSource(ROOT));
    const map = simMapFromBytes(MP2!, 'RUN/MP2.ZDB', source);
    const data = validateBotNavigation(map, prepareBotNavigation(map))!;
    expect(data).not.toBeNull();
    const profile = frostfireOpeningProfile(map, data)!;
    expect(profile).toBeDefined();
    const random = () => 0.5;
    const nav = new WalkingNavigation(map, data);
    const slices: number[] = [];
    let last = performance.now();
    const yieldWork = async (): Promise<void> => {
      const now = performance.now(); slices.push(now - last);
      await new Promise<void>((r) => setImmediate(r));
      last = performance.now();
    };
    const prepared = await TeamTactics.prepare(nav, random, profile, yieldWork);
    slices.push(performance.now() - last);
    const sorted = [...slices].sort((a, b) => a - b);
    const p99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]!;
    // The review's F1: the stations against the loop as it was before LATER 521 -- `nav.nearest` whole, then the walk
    // test -- not against the new generator run synchronously, so a change of candidate order or result shows here.
    const old = new WalkingNavigation(map, data);
    const expected = new Map<unknown, unknown>();
    for (const team of ['seal', 'terrorist'] as const) for (const lane of profile[team] ?? []) for (const goal of lane.goals) {
      const component = old.nearest(goal);
      const candidates: (typeof goal)[] = [];
      for (const p of old.nearby(goal, TEAM_TACTICS_ADAPTATION.stationRadius, TEAM_TACTICS_ADAPTATION.stationCandidates)) {
        const attached = old.nearest(p);
        if (component !== null && attached !== null && old.nodes[component]!.component === old.nodes[attached]!.component
          && old.canWalk(goal, p)) candidates.push(p);
      }
      expected.set(goal, [goal, ...candidates]);
      const first = old.nearestCandidates(goal).find((id) => old.canWalk(goal, old.nodes[id]!.at)) ?? null;
      expect(first).toBe(component);   // the attach the generator makes is `nearest`'s own
    }
    expect((prepared as unknown as { stations: Map<unknown, unknown> }).stations).toEqual(expected);
    const direct = new TeamTactics(new WalkingNavigation(map, data), random, profile);
    expect((direct as unknown as { stations: Map<unknown, unknown> }).stations).toEqual(expected);
    expect(p99).toBeLessThanOrEqual(TEAM_TACTICS_SLICE_ADAPTATION);
    expect(Math.max(...slices)).toBeLessThanOrEqual(TEAM_TACTICS_SLICE_MAX_ADAPTATION);
  }, 600_000);
});
