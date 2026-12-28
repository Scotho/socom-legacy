import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadSimMap, loadSimClips, loadSimSkeletons, type SimMap } from '../../viewer/src/simMap';
import { loadKitSource, simKitsFromBytes } from '../../viewer/src/loadout';
import { PROTOCOL_VERSION, TICK_HZ } from '../../viewer/src/net/protocol';
import { MatchBots } from '../src/bots/matchBots';
import { Room } from '../src/room';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';
import { WalkingNavigation, type NavigationData, type Point } from '../src/bots/navigation';

const assets = resolve(import.meta.dirname, '../../../public/maps');
describe.skipIf(!existsSync(resolve(assets, 'nav/MP2.json')))('authored Frostfire opening areas on the prepared walking graph', () => {
  let map: SimMap, data: NavigationData;
  beforeAll(async () => {
    map = await loadSimMap(new FsAssetSource(assets), 'RUN/MP2.ZDB');
    data = JSON.parse(readFileSync(resolve(assets, 'nav/MP2.json'), 'utf8'));
  });

  it('offers actual walk-connected hold/flank/tunnel areas on each side, not alternate labels on one middle goal', () => {
    const profile = frostfireOpeningProfile(map, data)!;
    const nav = new WalkingNavigation(map, data);
    for (const team of ['seal', 'terrorist'] as const) {
      const spawn = map.slots.find((s) => s.side === (team === 'seal' ? 0 : 1) && s.index === 0)!;
      const enemy = map.slots.find((s) => s.side !== spawn.side && s.index === 0)!;
      expect(new Set(profile[team].map((p) => p.lane))).toEqual(new Set(['left', 'centre', 'right', 'tunnels']));
      for (const lane of profile[team]) for (const goal of lane.goals) {
        let from: Point = [...spawn.position];
        for (const to of [...lane.via, goal]) {
          expect(nav.route(from, to).length, `${team} ${lane.lane} ${from} -> ${to}`).toBeGreaterThan(0);
          from = to;
        }
        if (lane.lane === 'tunnels') expect(goal[1]).toBeLessThan(85);
        if (lane.roles.includes('hold')) {
          const distance = (at: readonly number[]) => Math.hypot(goal[0] - at[0]!, goal[2] - at[2]!);
          expect(distance(spawn.position)).toBeLessThan(distance(enemy.position));
        }
      }
      const left = profile[team].find((p) => p.lane === 'left' && p.roles.includes('flank'))!.via[0]!;
      const right = profile[team].find((p) => p.lane === 'right' && p.roles.includes('flank'))!.via[0]!;
      expect(Math.hypot(left[0] - right[0], left[2] - right[2])).toBeGreaterThan(400);
    }
  });

  it('does not invent a map profile when the prepared graph is absent', () => {
    expect(frostfireOpeningProfile(map)).toBeUndefined();
  });

  it('physically traverses the lower route and settles at its area instead of lingering at the final waypoint', async () => {
    const source = new FsAssetSource(assets), kitSource = await loadKitSource(source);
    const kits = simKitsFromBytes(kitSource!, await source.read('RUN/MP2.ZDB'));
    const bodies = await loadSimSkeletons(source, 'RUN/MP2.ZDB');
    let now = 0, seed = 19;
    const random = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
    const liveMap = { ...map, characters: bodies.catalogue };
    const room = new Room(liveMap, await loadSimClips(source), { rules: 'respawn', heldLaunch: true, now: () => now, random }, bodies, kits);
    room.hello(1, { send: () => {}, close: () => {} }, { type: 'hello', version: PROTOCOL_VERSION, name: 'Solo tester', map: 'MP2' }, '', { host: true, side: 'terrorist' });
    const full = frostfireOpeningProfile(liveMap, data)!;
    // An isolated route-capability case; normal team openings choose whether to use this lane at all.
    const bots = new MatchBots(room, { random, kits, navigation: data,
      teamProfile: { seal: full.seal.filter((p) => p.lane === 'tunnels').slice(0, 1), terrorist: full.terrorist } });
    bots.setRoster({ seal: 1, terrorist: 0 }); bots.prepareCharacters(true); room.launch(0);
    for (let i = 0; i <= 25 * TICK_HZ; i++) { now += 1000 / TICK_HZ; bots.step(); room.step(); }
    expect(bots.stats().actors[0]?.feet[1]).toBeLessThan(85);
    expect(bots.tacticalAssignments()[0]?.phase).toBe('holding');
    bots.dispose();
  }, 30_000);
});
