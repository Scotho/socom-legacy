import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { simMapFromBytes } from '../../viewer/src/sim';
import { encounterRoute, nextLeg } from '../../viewer/e2e/botEncounterRoute';
import { WalkingNavigation, validateBotNavigation, type Point } from '../src/bots/navigation';
import { CombatPositions } from '../src/bots/positions';

/**
 * #1089 (product track, a test instrument): why `viewer/e2e/tacticalBots.spec.ts` may not plan its human's way to the CPU once.
 * The places are the ends of the CPU's own opening in simulated matches.
 */
const MP2 = fixture('RUN/MP2.ZDB');
const NAV = resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(import.meta.dirname, '../../../public/maps/nav'), 'MP2.json');
const READY = !!MP2 && existsSync(NAV);

describe.skipIf(!READY)(`the human's way to a CPU on Frostfire${READY ? '' : ` (${FIXTURES_ABSENT}; prepared MP2 graph required)`}`, () => {
  const setup = () => {
    const map = simMapFromBytes(MP2!, 'RUN/MP2.ZDB'), nav = new WalkingNavigation(map, validateBotNavigation(map, JSON.parse(readFileSync(NAV, 'utf8')))!);
    return { nav, positions: new CombatPositions(nav) };
  };
  const human: Point = [795.73, 100, 613.57];

  it('is empty while the CPU faces a wall, and there once it has turned', () => {
    const { nav, positions } = setup();
    expect(encounterRoute(nav, positions, human, { feet: [437, 100, 1090], yaw: 184 }, 350)).toEqual([]);
    expect(encounterRoute(nav, positions, human, { feet: [437, 100, 1090], yaw: 4 }, 350).length).toBeGreaterThan(0);
  });

  it('may leave no clear leg a step beside its own points, and has one again planned from there', () => {
    const { nav, positions } = setup(), cpu = { feet: [902, 100, 1092], yaw: 339 };
    const route = encounterRoute(nav, positions, human, cpu, 350);
    expect(route.length).toBeGreaterThan(0);
    let stuck = 0;
    for (let i = 0; i < route.length - 1; i++) for (let a = 0; a < 8; a++) {
      const p = route[i]!, at: Point = [p[0] + 1.5 * Math.cos(a * Math.PI / 4), p[1], p[2] + 1.5 * Math.sin(a * Math.PI / 4)];
      if (!nav.canWalk(p, at) || nextLeg(nav, at, route.slice(i + 1)) >= 0) continue;
      stuck++;
      const again = encounterRoute(nav, positions, at, cpu, 350);
      expect(nextLeg(nav, at, again), `planned again from ${at.map((v) => v.toFixed(1)).join(', ')}`).toBeGreaterThanOrEqual(0);
    }
    expect(stuck).toBeGreaterThan(0);
  });
});
