import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadKitSource, simKitsFromBytes, simMapFromBytes, simClipsFromBytes, PROTOCOL_VERSION, TICK_HZ } from '../../viewer/src/sim';
import type { ServerEvent } from '../../viewer/src/net/protocol';
import { Room } from '../src/room';
import { MatchBots } from '../src/bots/matchBots';
import { WalkingNavigation, validateBotNavigation, type Point } from '../src/bots/navigation';
import { CombatPositions } from '../src/bots/positions';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';
import { seatAtSlots } from './helpers/slotPoses';

/** FEARAI authored controller acceptance. Fixture setup places the human; the CPU moves only through Room inputs. */
const ROOT = resolve(process.env.S2U_TEST_FIXTURES ?? resolve(import.meta.dirname, '../../../test-fixtures'));
const MP2 = fixture('RUN/MP2.ZDB'), READERC = fixture('RUN/READERC.ZAR');
const WEAPONS = fixture('RUN/ZWEAPON.ZAR'), MOTION = fixture('RUN/MOTION_P.ZAR');
const NAV = resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(import.meta.dirname, '../../../public/maps/nav'), 'MP2.json');
const READY = !!MP2 && !!READERC && !!WEAPONS && !!MOTION && existsSync(NAV);

describe.skipIf(!READY)(`one tactical CPU on native Frostfire${READY ? '' : ` (${FIXTURES_ABSENT}; prepared MP2 graph required)`}`, () => {
  it('walks its opening and fires accepted damaging shots at a visible encounter on original MP2 hull/motion/weapon data', async () => {
    const source = await loadKitSource(new FsAssetSource(ROOT));
    const map = simMapFromBytes(MP2!, 'RUN/MP2.ZDB', source);
    const kits = simKitsFromBytes(source!, MP2!), clips = simClipsFromBytes(MOTION!, READERC);
    const navigation = validateBotNavigation(map, JSON.parse(readFileSync(NAV, 'utf8')))!;
    expect(navigation).not.toBeNull();
    let now = 0, seed = 7;
    const random = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
    const events: ServerEvent[] = [];
    const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, combatReport: true,
      now: () => now, random }, null, kits);
    expect(room.hello(1, { send: (data) => { if (typeof data === 'string') events.push(JSON.parse(data)); }, close: () => {} },
      { type: 'hello', version: PROTOCOL_VERSION, name: 'Encounter', map: map.stem }, '', { host: true, side: 'seal' })).toBe(true);
    const bots = new MatchBots(room, { random, kits, navigation, teamProfile: frostfireOpeningProfile(map, navigation) });
    try {
      bots.setRoster({ seal: 0, terrorist: 1 });
      const step = () => { now += 1000 / TICK_HZ; bots.step(); room.step(); };
      room.launch(0); step();
      seatAtSlots(room);                                         // H315: a respawn room; the scene's start is the slots'
      const id = bots.botIds()[0]!, p = room.player(id)!;
      const start = [...bots.stats().actors[0]!.feet];
      // Test arrangement, not a recovered timing: allow the ordinary opening to leave the enclosed spawn.
      for (let tick = 0; tick < 30 * TICK_HZ; tick++) step();
      const s = p.sim.walker.state, from: Point = [s.x, s.y, s.z];
      expect(Math.hypot(from[0] - start[0]!, from[2] - start[2]!)).toBeGreaterThan(100);
      const nav = new WalkingNavigation(map, navigation), positions = new CombatPositions(nav);
      const yaw = s.yaw * Math.PI / 180;
      // Choose the fixture opponent from the current map's walkable cells and clear sight lines, not a hardcoded MP2 coordinate.
      const target = navigation.nodes.map((n) => n.at).sort((a, b) => a[0] - b[0]).find((at) => {
        const dx = at[0] - from[0], dz = at[2] - from[2], distance = Math.hypot(dx, dz);
        return distance > 50 && distance < 350 && (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / distance > 0.6
          && positions.canFire(from, at) && nav.route(from, at).length > 0;
      });
      expect(target, 'a visible reachable fixture encounter').toBeDefined();
      room.player(1)!.sim.walker.place(...target!);
      let plannedFire = false;
      const rounds = p.mags[0].rounds();
      for (let tick = 0; tick < 10 * TICK_HZ && room.player(1)!.alive; tick++) {
        step();
        plannedFire ||= bots.stats().actors[0]!.planning.action === 'fire';
      }
      expect(plannedFire).toBe(true);
      expect(events.some((e) => e.type === 'shot' && e.id === id)).toBe(true);
      expect(events.some((e) => e.type === 'combat' && e.attacker?.id === id && e.status === 'applied')).toBe(true);
      expect(p.mags[0].rounds()).toBeLessThan(rounds);
      const drops = room.takeDrops() ?? {};
      expect(drops['fire: muzzle reach'] ?? 0).toBe(0);
      expect(drops['fire: cone: eye'] ?? 0).toBe(0);
      expect(drops['look: turn'] ?? 0).toBe(0);
    } finally { bots.dispose(); }
  }, 60_000);
});
