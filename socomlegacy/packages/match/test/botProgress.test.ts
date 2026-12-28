import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadKitSource, simKitsFromBytes, simMapFromBytes, simClipsFromBytes, PROTOCOL_VERSION, TICK_HZ } from '../../viewer/src/sim';
import { BotProgress, ORDERS_LINE, ordersIn, ordersOf, STUCK_STEPS, WAY_U, type BotOrder } from '../../viewer/e2e/botProgress';
import { MatchBots } from '../src/bots/matchBots';
import { validateBotNavigation } from '../src/bots/navigation';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';
import { Room } from '../src/room';

/** The rule `viewer/e2e/tacticalBots.spec.ts` tells a stuck CPU player by (#1089, product track). */
const ROOT = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const MP2 = fixture('RUN/MP2.ZDB'), READERC = fixture('RUN/READERC.ZAR'), WEAPONS = fixture('RUN/ZWEAPON.ZAR'), MOTION = fixture('RUN/MOTION_P.ZAR');
const NAV = resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(import.meta.dirname, '../../../public/maps/nav'), 'MP2.json');
const READY = !!MP2 && !!READERC && !!WEAPONS && !!MOTION && existsSync(NAV);

const order = (tick: number, x: number, more: Partial<BotOrder> = {}): BotOrder =>
  ({ tick, id: 230, alive: true, feet: [x, 142, 1183], role: 'rush', phase: 'moving', waypoint: [900, 142, 1183], behaviour: 'patrol', target: null, ...more });
const watch = (at: (tick: number) => BotOrder, steps = STUCK_STEPS + 600): BotProgress => {
  const p = new BotProgress();
  for (let t = 0; t <= steps; t += 30) p.add(at(t));
  return p;
};

describe('which CPU player is stuck', () => {
  it('one that has a way to go and makes none', () => {
    expect(watch((t) => order(t, 555 + Math.sin(t) * 3)).stuck()).toHaveLength(1);
    expect(watch((t) => order(t, 555, { behaviour: 'recover' })).stuck(), 'trying to get free is not getting free').toHaveLength(1);
  });
  it('one that stops for good after it had left its start', () => {
    expect(watch((t) => order(t, 555 + Math.min(t, 100)), 100 + STUCK_STEPS + 60).stuck()).toHaveLength(1);
  });
  it('not a guard, one waiting its turn, one in a fight, a dead one, one with nowhere to go or one on its way', () => {
    for (const more of [{ phase: 'holding', role: 'hold' }, { phase: 'staging' }, { target: 4 }, { behaviour: 'reload' }, { alive: false }, { waypoint: null }, { waypoint: [563, 142, 1183] }]) expect(watch((t) => order(t, 555, more)).stuck(), JSON.stringify(more)).toEqual([]);
    expect(watch((t) => order(t, 555 + t / 60)).stuck()).toEqual([]);
  });
  it('is under way once it has left its start or reached its post', () => {
    expect(watch((t) => order(t, 555)).underWay()).toEqual([]);
    expect(watch((t) => order(t, 555, { phase: 'holding' })).underWay()).toEqual([230]);
    expect(watch((t) => order(t, 555 + t / 60)).underWay()).toEqual([230]);
  });
  it('is read from the newest room the server tells of', () => {
    const line = (room: number, id: number): string => ORDERS_LINE + JSON.stringify({ room, orders: [order(30, 555, { id })] });
    expect(ordersIn([line(1, 7), '{"level":"info"}', line(2, 8), line(1, 7)]).map((o) => o.id)).toEqual([8]);
    expect(ordersIn(['{"level":"info"}'])).toEqual([]);
    expect(new BotProgress().watched()).toBe(0);
    expect(watch((t) => order(t + 90, 555), 600).watched(), 'from the first order heard').toBe(600);
  });
});

describe.skipIf(!READY)(`stuck and guarding CPU players on Frostfire${READY ? '' : ` (${FIXTURES_ABSENT}; prepared MP2 graph required)`}`, () => {
  const play = async (match: number, seconds: number, strand?: [number, number, number]) => {
    const source = await loadKitSource(new FsAssetSource(ROOT)), map = simMapFromBytes(MP2!, 'RUN/MP2.ZDB', source);
    const navigation = validateBotNavigation(map, JSON.parse(readFileSync(NAV, 'utf8')))!, kits = simKitsFromBytes(source!, MP2!), clips = simClipsFromBytes(MOTION!, READERC);
    let now = 0, seed = Math.imul(match, 0x9e3779b1) >>> 0;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, now: () => now, random }, null, kits);
    expect(room.hello(1, { send: () => {}, close: () => {} }, { type: 'hello', version: PROTOCOL_VERSION, name: 'Static tester', map: map.stem }, '', { host: true, side: 'seal' })).toBe(true);
    const bots = new MatchBots(room, { random, kits, navigation, teamProfile: frostfireOpeningProfile(map, navigation) }), progress = new BotProgress();
    bots.setRoster({ seal: 7, terrorist: 8 });
    const step = (): void => { now += 1000 / TICK_HZ; bots.step(); room.step(); };
    room.launch(0); step();
    const starts = new Map(bots.stats().actors.map((a) => [a.id, a.feet])), left = new Set<number>();
    let put: number | null = null;
    for (let tick = 0; tick < seconds * TICK_HZ; tick++) {
      step();
      if (tick % 30 !== 0) continue;
      const orders = ordersOf(bots, tick), walks: BotOrder | undefined = strand && put === null ? orders.find((o) => o.alive && o.phase === 'moving' && o.role !== 'hold') : undefined;
      if (walks) { put = walks.id; room.player(walks.id)!.sim.walker.place(...strand!); continue; }
      for (const o of orders) { progress.add(o); if (Math.hypot(o.feet[0]! - starts.get(o.id)![0]!, o.feet[2]! - starts.get(o.id)![2]!) > WAY_U) left.add(o.id); }
    }
    bots.dispose();
    return { progress, put, left };
  };

  it('a guard whose post lies beside its own start is not stuck, though it has not left', async () => {
    const { progress, left } = await play(421, 26);
    expect(left.has(230), 'the case itself: the guard is still within 8 u of its start').toBe(false);
    expect(progress.stuck()).toEqual([]);
    expect(progress.underWay()).toHaveLength(15);
  }, 120_000);

  // A small piece of the graph by itself in the map's far west: put on it, a CPU player drops to 135.68, 100, 720 and gets no farther
  // (24 s watched, every small piece of the graph tried once, 2026-12-23).
  it('a CPU player that is really walled in is named', async () => {
    const { progress, put } = await play(41, 40, [135.730224609375, 113, 723.5714111328125]);
    expect(put).not.toBeNull();
    expect(progress.stuck().join(), `${put}; the longest without way ${progress.longest()} steps`).toContain(`CPU ${put} `);
  }, 120_000);
});
