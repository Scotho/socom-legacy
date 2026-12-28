import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { runSoak, type SoakRecord } from '../../../tools/botSoak';

/**
 * NPB-1 (`docs/plans/2026-10-24-forge-npc-brains.md`; NPB.R4): the baseline harness for the lobby bots, smoke form. A seeded
 * headless Frostfire room, a few seconds of match time, the record's fields all finite. Dev-disc: it needs the MP2 fixtures
 * and the prepared navigation file (`npx tsx tools/prepare-bot-navigation.ts`) and skips without them, said as a skip.
 * The long run and its numbers are `tools/bot-soak.ts` and the plan's Log; nothing here asserts where bodies end up.
 */
const ROOT = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const NAV = resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(import.meta.dirname, '../../../public/maps/nav'), 'MP2.json');
const READY = !!fixture('RUN/MP2.ZDB') && !!fixture('RUN/READERC.ZAR') && !!fixture('RUN/ZWEAPON.ZAR') && !!fixture('RUN/MOTION_P.ZAR') && existsSync(NAV);

const finite = (n: unknown): boolean => typeof n === 'number' && Number.isFinite(n);

describe.skipIf(!READY)(`NPB-1: the bot soak harness${READY ? '' : ` (${FIXTURES_ABSENT}; prepared MP2 graph required)`}`, () => {
  const options = { seconds: 3, seed: 7, seal: 2, terrorist: 2, root: ROOT, navPath: NAV };

  it('runs a seeded Frostfire room and returns a record whose every number is finite', async () => {
    const r: SoakRecord = await runSoak(options);
    expect(r.bots).toHaveLength(4);
    expect(r.ticks).toBe(3 * 60);
    for (const b of r.bots) for (const k of ['maxDisplacement', 'pathLength', 'stops', 'longestStopTicks', 'stuckTicks', 'kills', 'deaths'] as const) {
      expect(finite(b[k]), `${b.id} ${k}`).toBe(true);
    }
    for (const k of ['barelyMoved', 'stops', 'shots', 'stepMeanMs', 'stepP95Ms', 'stepMaxMs', 'realtimeFactor'] as const) expect(finite(r[k]), k).toBe(true);
    expect(r.barelyMoved).toBeLessThanOrEqual(r.bots.length);
    expect(r.stepMeanMs).toBeGreaterThan(0);
    // The step's cost is split: what the bots' tick took and what the room's did, so a slow step names its owner.
    for (const k of ['botsMeanMs', 'botsP95Ms', 'botsMaxMs', 'roomMeanMs', 'roomP95Ms', 'roomMaxMs'] as const) expect(finite(r[k]), k).toBe(true);
    expect(r.botsMeanMs + r.roomMeanMs).toBeCloseTo(r.stepMeanMs, 1);
  }, 120_000);

  it('records how the fights went (NPB-10): targeted time, how much of it was spent firing, damage and the life under fire', async () => {
    const r = await runSoak({ ...options, seconds: 20, seal: 2, terrorist: 2 });
    const c = r.combat;
    for (const k of ['targetedTicks', 'firingTicks', 'movingTicks', 'coverTicks', 'damageTaken', 'deaths', 'underFireTicksTotal'] as const) expect(finite(c[k]), k).toBe(true);
    expect(c.firingTicks).toBeLessThanOrEqual(c.targetedTicks);
    expect(c.movingTicks).toBeLessThanOrEqual(c.targetedTicks);
    expect(c.coverTicks).toBeLessThanOrEqual(c.targetedTicks);
    expect(Object.values(c.targetedBehaviour).reduce((n, v) => n + v, 0)).toBe(c.targetedTicks);
    expect(Object.values(c.firingByBehaviour).reduce((n, v) => n + v, 0)).toBe(c.firingTicks);
    for (const [k, v] of Object.entries(c.firingByBehaviour)) expect(v, k).toBeLessThanOrEqual(c.targetedBehaviour[k] ?? 0);
    // An engaging bot that is not firing names the fire policy's reason: the two counts add up to the engage ticks.
    expect(Object.values(c.engageIdleReasons).reduce((n, v) => n + v, 0) + (c.firingByBehaviour.engage ?? 0)).toBe(c.targetedBehaviour.engage ?? 0);
    // Cover time splits into the hide and peek phases, each with the ticks it spent firing.
    const phases = Object.values(c.coverPhases);
    expect(phases.reduce((n, p) => n + p.ticks, 0)).toBe(c.coverTicks);
    for (const p of phases) expect(p.firing).toBeLessThanOrEqual(p.ticks);
    // Held cover and how far the body still was from the hide point it was walking to.
    expect(c.coverArrivedTicks).toBeLessThanOrEqual(c.coverTicks);
    expect(finite(c.coverDistanceTotal) && c.coverDistanceTotal >= 0).toBe(true);
    expect(c.coverSwitches).toBeGreaterThanOrEqual(0);
    // One episode is one hide point held by one living bot, from its being given to its being dropped (or the run's end).
    const e = c.coverEpisodes;
    for (const k of ['count', 'reached', 'startDistance', 'endDistance', 'ticks'] as const) expect(finite(e[k]), k).toBe(true);
    expect(e.reached).toBeLessThanOrEqual(e.count);
    expect(e.ticks).toBeGreaterThanOrEqual(0);
    // Every episode names what ended it: the behaviour and planned action the tick after, `dead`, `switched` or `run-end`.
    expect(Object.values(e.endedBy).reduce((n, v) => n + v, 0)).toBe(e.count);
    expect(c.deaths).toBe(r.kills.seal + r.kills.terrorist);
  }, 120_000);

  it('is repeatable: one seed gives one set of movements (the step times are the only thing that varies)', async () => {
    const a = await runSoak({ ...options, seconds: 2, seal: 1, terrorist: 1 });
    const b = await runSoak({ ...options, seconds: 2, seal: 1, terrorist: 1 });
    expect(b.bots.map((x) => [x.id, x.maxDisplacement, x.pathLength])).toEqual(a.bots.map((x) => [x.id, x.maxDisplacement, x.pathLength]));
  }, 120_000);
});
