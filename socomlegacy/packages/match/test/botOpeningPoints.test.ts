import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadKitSource, simClipsFromBytes, simKitsFromBytes, simMapFromBytes, TICK_HZ } from '../../viewer/src/sim';
import type { SimMap } from '../../viewer/src/simMap';
import { Room } from '../src/room';
import { MatchBots } from '../src/bots/matchBots';
import { validateBotNavigation, WalkingNavigation, type NavigationData, type Point } from '../src/bots/navigation';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';

/**
 * BOP-S batch 6 (the study of the shared route end at MP2's stair foot, s59): an opening point the snap put on a node no
 * body can stand on (its own zero-length walk test fails) is never reached -- `nearest` attaches it to a node 10 units
 * away, every route to it ends there, and a teammate standing there is ~10.9 from it, outside the checkpoint's arrival
 * radius (10), so its checkpoint never advances and the lane's flankers park on one node. A PRE-EXISTING bug: base
 * 826148b21 has the same `frostfireOpenings.ts` and `teamTactics.ts`. Dev-disc: the MP2 fixtures and the prepared graph
 * (`npx tsx tools/prepare-bot-navigation.ts test-fixtures`, git-ignored); skipped without them, said as a skip.
 */
const ROOT = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const NAV = resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(import.meta.dirname, '../../../public/maps/nav'), 'MP2.json');
const READY = !!fixture('RUN/MP2.ZDB') && !!fixture('RUN/READERC.ZAR') && !!fixture('RUN/MOTION_P.ZAR') && existsSync(NAV);

const bytes = (rel: string): Uint8Array => new Uint8Array(readFileSync(resolve(ROOT, rel)));
async function mp2(): Promise<{ map: SimMap; data: NavigationData; source: Awaited<ReturnType<typeof loadKitSource>> }> {
  const source = await loadKitSource(new FsAssetSource(ROOT));
  const map = simMapFromBytes(bytes('RUN/MP2.ZDB'), 'RUN/MP2.ZDB', source);
  return { map, data: validateBotNavigation(map, JSON.parse(readFileSync(NAV, 'utf8')))!, source };
}
const near = (a: readonly number[], b: readonly number[], d = 0.05): boolean => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!) < d;
/** The three points the study found unstandable before the fix (the snap of the authored wish, a graph node each). */
const STAIR_FOOT: Point = [385.730224609375, 64.96962322166263, 1123.5714111328125];
const CENTRE_HOLD: Point = [595.730224609375, 142.0, 1183.5714111328125];

describe.skipIf(!READY)(`BOP-S batch 6: Frostfire opening points a body can stand on${READY ? '' : ` (${FIXTURES_ABSENT}; prepared MP2 graph required)`}`, () => {
  it('every opening point (via and goal, both teams) passes its own zero-length walk test; none is the old unstandable snap', async () => {
    const { map, data } = await mp2();
    const nav = new WalkingNavigation(map, data), profile = frostfireOpeningProfile(map, data)!;
    const points: { name: string; at: Point }[] = [];
    for (const team of ['seal', 'terrorist'] as const) for (const lane of profile[team]) {
      lane.via.forEach((at, i) => points.push({ name: `${team} ${lane.lane} via ${i}`, at: at as Point }));
      lane.goals.forEach((at, i) => points.push({ name: `${team} ${lane.lane} goal ${i}`, at: at as Point }));
    }
    expect(points.length).toBe(50);
    // The three the study named (RED before the fix): the seal tunnels flank goal and the terrorist tunnels via (both
    // the stair foot), the terrorist centre hold goal.
    const old = points.filter((p) => near(p.at, STAIR_FOOT) || near(p.at, CENTRE_HOLD)).map((p) => p.name);
    expect(old, 'no opening point is still an unstandable snap').toEqual([]);
    // After the snap every one of the 50 must stand: the snap falls back to the nearest node when no candidate stands
    // (`?? nodes[0]`), and this is where that fallback would show on MP2.
    expect(points.filter((p) => !nav.canWalk(p.at, p.at)).map((p) => p.name),
      'an opening point fell back to an unstandable node (no standable candidate within the snap)').toEqual([]);
  });

  it('every opening point is a node a body can walk INTO from its team\'s spawn node (directed reach, not the weak component)', async () => {
    // WM-28 task 1 (wm-botreds, 2026-11-15): on the SEGMENT-BODY graph (MP2 sha256 0e3de995..., 60654 directed edges)
    // the weak component 9990 holds 7469 nodes but only 6048 are reachable from either spawn; 491 have no incoming
    // edge. A snap filtered by the weak component took two of them (9367 = CENTRE_HOLD; 8535, the seal right flank
    // goal): a node no route can end on, batch 6's parked checkpoint again.
    const { map, data } = await mp2();
    const nav = new WalkingNavigation(map, data), profile = frostfireOpeningProfile(map, data)!;
    const unreachable: string[] = [];
    for (const team of ['seal', 'terrorist'] as const) {
      const spawn = map.slots.find((s) => s.side === (team === 'seal' ? 0 : 1) && s.index === 0 && s.onFloor)!;
      const first = nav.nearest([...spawn.position])!;
      const reach = new Set([first]), open = [first];
      while (open.length) for (const next of nav.nodes[open.pop()!]!.edges ?? []) if (!reach.has(next)) { reach.add(next); open.push(next); }
      const node = (at: readonly number[]): number => nav.nodes.findIndex((n) => near(n.at, at, 0.001));
      for (const lane of profile[team]) [...lane.via, ...lane.goals].forEach((at) => {
        if (!reach.has(node(at))) unreachable.push(`${team} ${lane.lane} ${at.map((v) => v.toFixed(1)).join(',')}`);
      });
    }
    expect(unreachable, 'an opening point no body can walk into from its spawn').toEqual([]);
  });

  it('a terrorist tunnels flanker walks to its first checkpoint at the stair foot and moves on', async () => {
    const { map, data, source } = await mp2();
    const kits = simKitsFromBytes(source!, bytes('RUN/MP2.ZDB')), clips = simClipsFromBytes(bytes('RUN/MOTION_P.ZAR'), bytes('RUN/READERC.ZAR'));
    let now = 0, state = 59;
    const random = (): number => { state = (state * 16807) % 2147483647; return state / 2147483647; };
    const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, now: () => now, random }, null, kits);
    const profile = frostfireOpeningProfile(map, data)!;
    const lane = profile.terrorist.find((l) => l.lane === 'tunnels' && Math.hypot(l.via[0]![0] - 390, l.via[0]![2] - 1120) < 15)!;
    expect(lane, 'the terrorist tunnels lane through the stair foot').toBeDefined();
    const bots = await MatchBots.prepare(room, { random, kits: room.botKits, navigation: data, teamProfile: profile }, async () => {});
    bots.setRoster({ seal: 1, terrorist: 1 });
    room.launch(0);
    const step = (): void => { now += 1000 / TICK_HZ; bots.step(); room.step(); };
    const id = [...bots.botIds()].find((b) => (bots as unknown as { actors: Map<number, { team: string }> }).actors.get(b)?.team === 'terrorist')!;
    type Assignment = { lane: string; role: string; goal: Point; checkpoints: Point[]; checkpoint: number; phase: string; started: number;
      depart: number; until: number | null; interruptUntil: number; investigation: unknown; waypoint: Point | null };
    const tactics = (bots as unknown as { tactics: { assigned: Map<number, Assignment> } }).tactics;
    for (let i = 0; i < 30 * TICK_HZ && !tactics.assigned.has(id); i++) step();   // the round's start
    const a = tactics.assigned.get(id)!;
    expect(a, 'the bot has an assignment').toBeDefined();
    // The flanker's own checkpoints in this lane, starting at the via. It starts where it spawned, more than 10 units
    // (the arrival radius) from checkpoint 0, so it must walk there (the review: a start beside the new checkpoint
    // advanced on tick 0). Old snap: every route ends on the node 10 units off the via and it never advances.
    Object.assign(a, { lane: 'tunnels', role: 'flank', goal: [...lane.goals[0]!], checkpoints: [...lane.via, lane.goals[0]!].map((p) => [...p]),
      checkpoint: 0, phase: 'moving', started: room.tick, depart: room.tick, until: null, interruptUntil: 0, investigation: null });
    const w = room.player(id)!.sim.walker.state, s0 = { x: w.x, z: w.z }, first = a.checkpoints[0]!;   // a copy: the state moves
    expect(Math.hypot(s0.x - first[0]!, s0.z - first[2]!), 'the start is outside the arrival radius').toBeGreaterThan(10);
    let advanced = -1;
    for (let t = 0; t < 20 * TICK_HZ && advanced < 0; t++) { step(); if (a.checkpoint > 0) advanced = t; }
    console.log(`flanker: start ${Math.hypot(s0.x - first[0]!, s0.z - first[2]!).toFixed(2)} from checkpoint 0; advanced at tick ${advanced}`);
    bots.dispose();
    expect(advanced, `checkpoint 0 (${first.map((v) => v.toFixed(1)).join(',')}) reached within 20 s`).toBeGreaterThan(0);
  }, 120_000);
});
