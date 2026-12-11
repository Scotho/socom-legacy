import { beforeAll, describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture, FIXTURES_ABSENT } from '../../../archive/test/fixtures';
import { loadSimClips, loadSimMap, type SimMap } from '../../src/simMap';
import { RUNNING_JUMP_SPEED, Walker, type WalkInput } from '../../src/mover';
import { groundPolygons } from '../../src/walk';
import { Traversal } from '../../src/traversal';

/**
 * GRENADE-STANDING-JUMP (LATER 1634; closed as no departure, the main controller's ruling 2026-11-27; reading, held by a
 * capture): with a hand grenade up the original takes the standing and the running jump exactly as with the rifle.
 * GRENADE-STANDING-JUMP-r0004 (a capture of the original running: r0004, Shadow PC 4, M51's insertion, flat ground, no
 * roof; 15/15 trials; the grenade a MARK141 flashbang -- M51's kit has no M67 -- the same 'y' hand-grenade class, so the
 * M67 is inferred to match): standing, a Square with the grenade up, the rifle lowered and the rifle raised, every trial
 * action 1 -> 178 -> 1, the standing jump, the feet on the floor; running (~1 s full stick), the grenade up and the rifle,
 * every trial 2 -> 8 -> 10 -> 1, airborne. Before the press only the idle (1) or the locomotion (2) played.
 *
 * This file PINS the port's mover to that: `Walker.jump` with `handGrenadeUp` answering true takes the standing jump at
 * rest and the running jump at speed, as with it false, so a later grenade change cannot gate the jump silently (the
 * rendered page agreed at agent/next 784933e34b: JUMP-GATE-PROBE-PC4 and RUN-JUMP-PROBE-PC4).
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../../test-fixtures'));
const MP2 = fixture('RUN/MP2.ZDB');
const PACK = fixture('RUN/MOTION_P.ZAR');
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const RUN: WalkInput = { forward: 1, right: 0, boost: false };
/** Open ground on Frostfire, clear overhead (the reset point of GRENADE-CLIMB-r0004's trials). */
const OPEN = { x: 870, y: 101, z: 700, yaw: 0 } as const;

describe.skipIf(!MP2 || !PACK)(`GRENADE-STANDING-JUMP: the Walker jumps with a hand grenade up as with the rifle (GRENADE-STANDING-JUMP-r0004)${MP2 && PACK ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let map: SimMap, sim: Awaited<ReturnType<typeof loadSimClips>>;
  beforeAll(async () => {
    const source = new FsAssetSource(FIXTURES);
    map = await loadSimMap(source, 'RUN/MP2.ZDB');
    sim = await loadSimClips(source);
  }, 60_000);

  const walker = (grenade: boolean): Walker => {
    const w = new Walker(map.grid), t = new Traversal(map.grid, groundPolygons(map.ground));
    w.driver = t;
    t.setClips(sim.clips, sim.table);
    w.actionRoots = sim.roots;
    w.handGrenadeUp = () => grenade;
    expect(w.place(OPEN.x, OPEN.y, OPEN.z)).toBe(true);
    w.state.yaw = OPEN.yaw;
    return w;
  };

  for (const grenade of [false, true]) {
    const hand = grenade ? 'a hand grenade up' : 'the rifle';
    it(`${hand}, standing still: the press is taken and plays the standing jump, the feet on the floor (the original's 178)`, () => {
      const w = walker(grenade);
      for (let i = 0; i < 45; i++) w.tick(STILL);
      const y = w.state.y;
      expect(w.bodyOwner()).toBeNull();
      expect(w.jump()).toBe(true);
      expect(w.action?.name).toBe('jump');
      for (let i = 0; i < 30; i++) { w.tick(STILL); expect(w.airborne).toBe(false); }
      expect(w.state.y).toBeCloseTo(y, 3);
    });

    it(`${hand}, running: the press is taken and plays the running jump, airborne (the original's 8 -> 10)`, () => {
      const w = walker(grenade);
      for (let i = 0; i < 90; i++) w.tick(RUN);
      expect(Math.hypot(w.state.vx, w.state.vz)).toBeGreaterThan(RUNNING_JUMP_SPEED);
      expect(w.jump()).toBe(true);
      expect(w.action?.name).toBe('launch');
      let airborne = false;
      for (let i = 0; i < 30; i++) { w.tick(RUN); if (w.airborne) airborne = true; }
      expect(airborne).toBe(true);
    });
  }
});
