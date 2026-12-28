import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadKitSource, simKitsFromBytes, simMapFromBytes, simClipsFromBytes, PROTOCOL_VERSION, TICK_HZ } from '../../viewer/src/sim';
import { Room } from '../src/room';
import { MatchBots } from '../src/bots/matchBots';
import { WalkingNavigation, validateBotNavigation, type Point } from '../src/bots/navigation';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';
import { pointSegment } from '../../viewer/src/net/shotCone';

/** Native MP2 hull/motion/kit evidence at public Room/controller seams; no rendered or retail-AI claim. */
const ROOT = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const MP2 = fixture('RUN/MP2.ZDB'), READERC = fixture('RUN/READERC.ZAR'), WEAPONS = fixture('RUN/ZWEAPON.ZAR'), MOTION = fixture('RUN/MOTION_P.ZAR');
const NAV = resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(import.meta.dirname, '../../../public/maps/nav'), 'MP2.json');
const READY = !!MP2 && !!READERC && !!WEAPONS && !!MOTION && existsSync(NAV);

describe.skipIf(!READY)(`Frostfire living CPU spawn progress${READY ? '' : ` (${FIXTURES_ABSENT}; prepared MP2 graph required)`}`, () => {
  it('continues the clear planned leg from a captured stop where both unnecessary lateral paths hit native walls', async () => {
    const source = await loadKitSource(new FsAssetSource(ROOT));
    const map = simMapFromBytes(MP2!, 'RUN/MP2.ZDB', source);
    const navigation = validateBotNavigation(map, JSON.parse(readFileSync(NAV, 'utf8')))!;
    const kits = simKitsFromBytes(source!, MP2!), clips = simClipsFromBytes(MOTION!, READERC);
    let now = 0;
    const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, now: () => now, random: () => 0.5 }, null, kits);
    expect(room.hello(1, { send: () => {}, close: () => {} }, { type: 'hello', version: PROTOCOL_VERSION,
      name: 'Static tester', map: map.stem }, '', { host: true, side: 'seal' })).toBe(true);
    const bots = new MatchBots(room, { random: () => 0.5, kits, navigation, teamProfile: {
      seal: [{ lane: 'captured-centre', roles: ['rush'], via: [[795.730224609375, 100, 733.5714111328125]], goals: [[745.730224609375, 100, 803.5714111328125]] }],
      terrorist: [{ lane: 'guard', roles: ['hold'], via: [], goals: [[575.730224609375, 142, 1253.5714111328125]] }],
    } });
    bots.setRoster({ seal: 1, terrorist: 1 });
    const step = () => { now += 1000 / TICK_HZ; bots.step(); room.step(); };
    room.launch(0); step();
    const id = bots.metadata().find((b) => b.team === 'seal')!.id;
    // Public mover placement replays the living stopped pose from the longer native seed-7 run.
    // WM-28 task 2 (2026-11-15; LATER 944, LATER 1069): the via was the old snap (795.7, 100, 743.6), a cell centre inside
    // a wall's stand-off on the segment-body walker (`WALL_PROBE_READING`): the glide from this stop to it does not move at
    // all, though it reaches 0.9 of the leg (box record wm-botreds-diag-66c9cead0, R3). Its neighbour one cell south, a
    // node a body walks into, meets all four preconditions below from the SAME captured stop; the stop is unchanged.
    const stopped: Point = [807.4399793739418, 100, 591.751148700207];
    const next: Point = [795.730224609375, 100, 733.5714111328125];
    const human = room.player(1)!.sim.walker.state, nav = new WalkingNavigation(map, navigation);
    expect(nav.offset(stopped, -(next[2] - stopped[2]), next[0] - stopped[0], 24)).toBeNull();
    expect(nav.offset(stopped, next[2] - stopped[2], -(next[0] - stopped[0]), 24)).toBeNull();
    expect(nav.canWalk(stopped, next)).toBe(true);
    expect(pointSegment([human.x, human.y, human.z], stopped, next)).toBeGreaterThan(8);
    room.player(id)!.sim.walker.place(...stopped);
    for (let tick = 0; tick < 8 * TICK_HZ; tick++) step();
    const actor = bots.stats().actors.find((a) => a.id === id)!;
    expect(actor.alive).toBe(true);
    expect(actor.feet[2], JSON.stringify(actor)).toBeGreaterThan(650);
    bots.dispose();
  }, 30_000);

  // Product test budget: this fixed 25 * TICK_HZ simulation with 15 CPUs took 88 seconds in the two-worker gate
  // and 110 seconds in the fresh review under load. Allow at least 50% headroom, retaining every tick and spawn assertion.
  it('sustains physical progress after departure from every one of the seven/eight occupied CPU spawn slots', async () => {
    const source = await loadKitSource(new FsAssetSource(ROOT));
    const map = simMapFromBytes(MP2!, 'RUN/MP2.ZDB', source);
    const navigation = validateBotNavigation(map, JSON.parse(readFileSync(NAV, 'utf8')));
    expect(navigation).not.toBeNull();
    const kits = simKitsFromBytes(source!, MP2!), clips = simClipsFromBytes(MOTION!, READERC);
    let now = 0, seed = 7;
    const random = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
    const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, now: () => now, random }, null, kits);
    expect(room.hello(1, { send: () => {}, close: () => {} }, { type: 'hello', version: PROTOCOL_VERSION,
      name: 'Solo tester', map: map.stem }, '', { host: true, side: 'seal' })).toBe(true);
    const bots = new MatchBots(room, { random, kits, navigation: navigation!, teamProfile: frostfireOpeningProfile(map, navigation!) });
    bots.setRoster({ seal: 7, terrorist: 8 });
    const step = () => { now += 1000 / TICK_HZ; bots.step(); room.step(); };
    room.launch(0); step();
    const starts = new Map(bots.stats().actors.map((a) => [a.id, [...a.feet] as Point]));
    const travelled = new Map(bots.botIds().map((id) => [id, 0]));
    const afterDeparture = new Map<number, Point>();
    for (let tick = 0; tick < 25 * TICK_HZ; tick++) {
      step();
      for (const id of bots.botIds()) {
        const p = room.player(id)!, s = p.sim.walker.state, start = starts.get(id)!;
        travelled.set(id, Math.max(travelled.get(id)!, Math.hypot(s.x - start[0], s.z - start[2])));
        if (tick === 20 * TICK_HZ) afterDeparture.set(id, [s.x, s.y, s.z]);
      }
    }
    const trace = bots.stats().actors.map((a) => ({ id: a.id, team: a.team, alive: a.alive,
      planning: a.planning, lastKnown: a.lastKnown, rounds: a.rounds,
      target: a.target, cover: a.cover, behaviour: a.behaviour,
      travelled: travelled.get(a.id), feet: a.feet, velocity: a.velocity, seq: a.seq, route: a.route, next: a.nextWaypoint,
      recentTravel: Math.hypot(a.feet[0]! - afterDeparture.get(a.id)![0], a.feet[2]! - afterDeparture.get(a.id)![2]),
      assignment: bots.tacticalAssignments().find((p) => p.id === a.id) }));
    expect(trace.filter((a) => a.team === 'seal')).toHaveLength(7);
    expect(trace.filter((a) => a.team === 'terrorist')).toHaveLength(8);
    const stalled = trace.filter((a) => a.alive && (a.travelled! < 8 || (a.route > 0 && a.target === null && !a.cover
      && a.behaviour !== 'cover-fire' && a.assignment?.phase !== 'holding' && a.assignment?.phase !== 'staging'
      && a.recentTravel < 1 && a.assignment?.waypoint
      && Math.hypot(a.feet[0]! - a.assignment.waypoint[0], a.feet[2]! - a.assignment.waypoint[2]) > 10)));
    expect(stalled, 'Living CPUs must continue their walkable opening after departure, rather than only advance command sequences').toEqual([]);
    bots.dispose();
  }, 180_000);
});
