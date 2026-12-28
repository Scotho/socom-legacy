import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadKitSource, simClipsFromBytes, simKitsFromBytes, simMapFromBytes, TICK_HZ } from '../../viewer/src/sim';
import { Room } from '../src/room';
import { MatchBots } from '../src/bots/matchBots';
import { validateBotNavigation, WalkingNavigation, type Point } from '../src/bots/navigation';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';
import { BOT_NAV_JOB_ADAPTATION, BOT_ROUTE_WORK_PER_TICK_ADAPTATION, NavScheduler } from '../src/bots/navScheduler';

/**
 * BOP-S batch 9 (91's bot-spikes on combo9: the top phase is `cover`, the cover choice's own compute up to 58 ms in one
 * bot-tick): `CombatPositions.chooseSteps` yielded only around its walk tests and routes; its line-of-sight tests --
 * `protected`, `canFire`, `blocked` per candidate, the peek offsets, the flank rays per extra threat, and
 * `exposedApproach`'s samples x threats -- were neither charged nor sliced. Every ray is counted here at the source (the
 * scene's `segmentHit`, wrapped for this file) and charged at its calibrated cost: a ray's length over 1,150 units is
 * one glide sample's work (`tools/bops-raycal.ts` on MP2, this host: `blocked` over 4,000 node-to-node rays 60-400 units long,
 * against `clearBody` over 4,000 glides 2.5-60 long, interleaved, medians -- 0.087 samples per 100 units, near linear:
 * 0.076 at 60-120, 0.122 at 120-200, 0.200 at 200-300, 0.312 at 300-400). Dev-disc: the MP2 fixtures and the prepared
 * graph; skipped without them, said as a skip.
 */
const rays = vi.hoisted(() => ({ count: 0, units: 0 }));
vi.mock('@s2u/scene', async (original) => {
  const scene = await original<typeof import('@s2u/scene')>();
  return { ...scene, segmentHit: (...a: Parameters<typeof scene.segmentHit>) => {
    rays.count++; rays.units += Math.hypot(a[2][0] - a[1][0], a[2][1] - a[1][1], a[2][2] - a[1][2]);
    return scene.segmentHit(...a);
  } };
});

const RAY_UNITS_PER_SAMPLE = 1150;
const ROOT = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const NAV = resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(import.meta.dirname, '../../../public/maps/nav'), 'MP2.json');
const READY = !!fixture('RUN/MP2.ZDB') && !!fixture('RUN/READERC.ZAR') && !!fixture('RUN/MOTION_P.ZAR') && existsSync(NAV);
const samplesOf = (from: Point, to: Point): number => Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[2] - from[2]) / 2.5));

/** One bot's cover-choice work in one scheduler window (glide samples plus charged rays), the most over a seeded run. */
async function coverWork(bots: number, ticks: number, seed: number): Promise<{ work: number; tick: number; bot: number; rays: number }> {
  const bytes = (rel: string): Uint8Array => new Uint8Array(readFileSync(resolve(ROOT, rel)));
  const source = await loadKitSource(new FsAssetSource(ROOT));
  const mapBytes = bytes('RUN/MP2.ZDB'), map = simMapFromBytes(mapBytes, 'RUN/MP2.ZDB', source);
  const navigation = validateBotNavigation(map, JSON.parse(readFileSync(NAV, 'utf8')))!;
  const kits = simKitsFromBytes(source!, mapBytes), clips = simClipsFromBytes(bytes('RUN/MOTION_P.ZAR'), bytes('RUN/READERC.ZAR'));
  let now = 0, state = seed >>> 0 || 1;
  const random = (): number => { state = (state * 16807) % 2147483647; return state / 2147483647; };
  const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, now: () => now, random }, null, kits);
  const nav = WalkingNavigation.prototype as unknown as Record<string, (...a: unknown[]) => unknown>, clearBody = nav.clearBody!;
  const sched = NavScheduler.prototype as unknown as Record<string, (...a: unknown[]) => unknown>, advance = sched.advance!, schedTick = sched.tick!;
  let coverBot: number | null = null, window = -1;
  const perBot = new Map<number, { work: number; rays: number }>();
  const worst = { work: 0, tick: -1, bot: -1, rays: 0 };
  const add = (bot: number, work: number, ray = 0): void => {
    const e = perBot.get(bot) ?? { work: 0, rays: 0 };
    e.work += work; e.rays += ray; perBot.set(bot, e);
  };
  const flush = (): void => {
    for (const [bot, e] of perBot) if (e.work > worst.work) Object.assign(worst, { work: e.work, tick: window, bot, rays: e.rays });
    perBot.clear();
  };
  nav.clearBody = function (this: unknown, ...a: unknown[]) {
    if (coverBot !== null) add(coverBot, samplesOf(a[0] as Point, a[1] as Point));
    return clearBody.apply(this, a);
  };
  sched.advance = function (this: unknown, ...a: unknown[]) {
    const job = (a[0] as { job: { bot: number; slot: string } }).job;
    if (job.slot !== 'cover') return advance.apply(this, a);
    const outer = coverBot, before = { count: rays.count, units: rays.units };
    coverBot = job.bot;
    try { return advance.apply(this, a); } finally {
      add(job.bot, (rays.units - before.units) / RAY_UNITS_PER_SAMPLE, rays.count - before.count);
      coverBot = outer;
    }
  };
  sched.tick = function (this: unknown, ...a: unknown[]) { flush(); window = a[0] as number; return schedTick.apply(this, a); };
  try {
    const matchBots = await MatchBots.prepare(room, { random, kits: room.botKits, navigation, teamProfile: frostfireOpeningProfile(map, navigation) }, async () => {});
    const terrorist = Math.floor(bots / 2);
    matchBots.setRoster({ seal: bots - terrorist, terrorist });
    room.launch(0);
    for (let t = 0; t < ticks; t++) { now += 1000 / TICK_HZ; matchBots.step(); room.step(); }
    flush();
    matchBots.dispose();
  } finally {
    nav.clearBody = clearBody; sched.advance = advance; sched.tick = schedTick;
  }
  return worst;
}

describe.skipIf(!READY)(`BOP-S batch 9: the cover choice's work in one scheduler tick${READY ? '' : ` (${FIXTURES_ABSENT}; prepared MP2 graph required)`}`, () => {
  it.each([[41, 3600]])('MP2 15 bots seed %i, %i ticks -- one bot\'s cover choice (glides and rays) stays within its doubled budget', async (seed, ticks) => {
    const worst = await coverWork(15, ticks, seed);
    console.log(`seed ${seed}: cover work max ${JSON.stringify({ ...worst, work: +worst.work.toFixed(2) })}`);
    // The margin is thin by construction (63.3 against 64 at batch 9: the scheduler fills an allowance up to its edge).
    // The run is seeded and counted, not timed, so it is not flaky; a ray added to the worst window turns it red, by
    // design -- the bound is the budget, not a tolerance.
    expect(worst.work, `bot ${worst.bot} in the window of tick ${worst.tick} (${worst.rays} rays)`)
      .toBeLessThanOrEqual(BOT_ROUTE_WORK_PER_TICK_ADAPTATION * 2 ** BOT_NAV_JOB_ADAPTATION.doublings);
  }, 300_000);
});
