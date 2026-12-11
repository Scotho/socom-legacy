import { describe, expect, it } from 'vitest';
import { buildGrid, GAME_FRAME_DT, THROW_POWER_DEAD_FRAMES_READING, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { GrenadeThrower } from '../src/grenade';
import type { PlaySnapshot } from '../src/walk';

/**
 * LATER 1625 (THROW-DEAD-FRAMES-FROM-PRESS; research 458 row 15): the held throw's two dead game frames (LATER 1302,
 * `THROW_POWER_DEAD_FRAMES_READING`) are the pad's press edge in the original -- r0004 `CPad::UpdateButton`
 * (`FUN_002f7020` D4:L199683-199699; r0001 twin `FUN_002d9ff0` D:L179128-179186) writes the button 0 -> 1 on the first poll that sees the press and 2 only on the
 * next, and the controller acts on 2 (r0004 `FUN_002c7db0`, r0001 `FUN_002c60c0` D:L166669-166685; `FUN_0059a6e0` D4:L494507, bit 0x40 D4:L494580; atlas-waves READ 17d, reading,
 * pending review). The pad's edge runs whatever the body does, so a press held through a jump, a climb or a NoFire top
 * has spent its dead frames by the time the chase may run (`FUN_00594cf0` D:L453478-453480 gates the chase, not the
 * pad). The port counted its hold clock only while the chase ran, so a press held through the air paid the two frames
 * again on landing.
 */

const G = GAME_FRAME_DT, CHASE = 1 - 3 * G;
/** The chase's power after `live` seconds of full pressure past the dead frames (1 - (1 - 3G)^(t / G), LATER 1027). */
const chased = (live: number): number => 1 - CHASE ** (live / G);

const floor = (): Grid => {
  const f: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/f', region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-2000, 50, 2000, 2000, 50, 2000, 2000, 50, -2000, -2000, 50, -2000]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return buildGrid(params, [], [], [f], [{ modelName: 'worldmodel', path: 'worldmodel/f0', first: 0, count: 1 }]);
};
const STEP = 1 / 60;
const run = (g: GrenadeThrower, updates: number): void => { for (let i = 0; i < updates; i++) g.update(STEP); };

function rig(): { g: GrenadeThrower; body: { airborne: boolean } } {
  const grid = floor(), body = { airborne: false };
  const snap = (): PlaySnapshot => ({
    feet: [100, 50, 600], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: body.airborne, crouched: false, stance: 'stand',
    landing: null, jumps: 0,
  } as PlaySnapshot);
  const g = new GrenadeThrower({ grid: () => grid, snapshot: snap, view: () => 'third', handPoint: () => [102, 62, 592] });
  expect(g.select('M67')).toBe(true);
  run(g, 30);
  return { g, body };
}

describe('LATER 1625: the dead frames run from the press, in the air too', () => {
  it('a press held through a jump has spent its dead frames by the landing: the chase runs at once on the floor', () => {
    expect(THROW_POWER_DEAD_FRAMES_READING).toBe(2);
    const { g, body } = rig();
    body.airborne = true;
    run(g, 1);                                   // the air's first update (the chase reads the last update's body)
    g.pull();
    run(g, 18);                                  // 0.3 s held off the floor: no chase, but the pad's edge has run
    expect(g.stats().power).toBe(0);
    body.airborne = false;
    run(g, 1);                                   // the landing's update still reads the last update's air
    expect(g.stats().power).toBe(0);
    run(g, 15);                                  // 0.25 s chased on the floor
    expect(g.stats().power).toBeCloseTo(chased(15 * STEP), 9);   // RED before 1625: chased(15 * STEP - 2G)
  });

  it('capture L1625-AIRFIRE-r0004: pressed mid-jump, the power is 0 in the air and steps 0.1001, 0.1902, 0.2712, 0.3442 a game frame from the floor', () => {
    // PC 2, record a9895c77 (a capture of the original running, unscored; MP2 slot 72): R1 down at frame 33500, airborne
    // since 33494, landing 33515/33516; ctl+0x11c 0.0 in the air, then 0.1001, 0.1902, 0.2712, 0.3442 from the first
    // ground frame -- 1 - (1 - 3G)^k, no dead frame paid on the landing (on the floor from a press, k - 2).
    // Stepped here one game frame an update; the landing's own update reads the last update's air (the capture's
    // landing frame is 33515 or 33516, so that one frame is not told apart).
    const { g, body } = rig();
    const frame = (): void => g.update(G);
    body.airborne = true;
    frame();
    g.pull();
    for (let i = 0; i < 15; i++) frame();                  // 33500 -> 33515: held in the air
    expect(g.stats().power).toBe(0);
    body.airborne = false;
    frame();                                               // the landing
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) { frame(); seen.push(+g.stats().power.toFixed(4)); }
    expect(seen).toEqual([0.1001, 0.1902, 0.2712, 0.3442]);   // the capture's own four, to its four places: 1 - (1 - 3G)^k
  });

  it('a press on the floor still pays them (LATER 1302 unmoved)', () => {
    const { g } = rig();
    g.pull();
    run(g, 16);
    expect(g.stats().power).toBeCloseTo(chased(16 * STEP - THROW_POWER_DEAD_FRAMES_READING * G), 9);
  });

  it('a press made in the air just before the landing has paid only part of them: the rest on the floor (the review of 1625, finding 3)', () => {
    // Half-game-frame updates: the press one update before the landing, so G of the 2G is spent in the air (that update
    // and the landing's, which reads the last update's air); the other G is paid on the floor before the chase.
    const { g, body } = rig();
    const half = (): void => g.update(G / 2);
    body.airborne = true;
    half();
    g.pull();
    half();                                      // in the air: G / 2 of the clock
    body.airborne = false;
    half();                                      // the landing reads the air: G
    expect(g.stats().power).toBe(0);
    for (let i = 0; i < 2; i++) half();          // the floor's first G: the rest of the dead time
    expect(g.stats().power).toBeCloseTo(0, 12);
    for (let i = 0; i < 6; i++) half();          // three game frames chased
    expect(g.stats().power).toBeCloseTo(chased(3 * G), 9);
  });

  it('a pad-fed wind-up counts its air in whole game frames: its power stays on the per-frame lattice (the review of 1625, finding 2)', () => {
    const grid = floor(), body = { airborne: false };
    const snap = (): PlaySnapshot => ({
      feet: [100, 50, 600], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: body.airborne, crouched: false, stance: 'stand',
      landing: null, jumps: 0,
    } as PlaySnapshot);
    const g = new GrenadeThrower({ grid: () => grid, snapshot: snap, view: () => 'third', handPoint: () => [102, 62, 592], firePressure: () => 1 });
    expect(g.select('M67')).toBe(true);
    run(g, 30);
    g.pull();
    run(g, 1);                                   // one 60 Hz update on the floor
    body.airborne = true;
    run(g, 4);                                   // the take-off (reads the floor) and three in the air
    body.airborne = false;
    run(g, 20);
    const k = Math.log(1 - g.stats().power) / Math.log(CHASE);
    expect(g.stats().power).toBeGreaterThan(0);
    expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-6);   // 1 - (1 - 3G)^k at a whole k
  });

  it("a turret take's replay counts the press's clock on its air commands too (`mountUntake`; the review of 1625, finding 1)", () => {
    // One page update on the floor (1/60 s of the 2G), then the take; the room refuses and hands the wind-up back with its
    // wait: two commands in the air, three on the floor, each one `TICK` (1/60 s). The air's two count toward the dead
    // frames, so 1/60 + 2/60 of 2G is spent before the floor's three, and their chase runs on the part past 2G.
    const { g } = rig();
    g.pull();
    g.update(STEP);
    expect(g.mountTake()).not.toBe(false);
    const air = { held: true, air: true }, ground = { held: true, air: false };
    (g as unknown as { mountUntake(held: boolean, wait: readonly { held: boolean; air: boolean }[]): void }).mountUntake(true, [air, air, ground, ground, ground]);
    expect(g.stats().power).toBeCloseTo(chased(6 * STEP - 2 * G), 9);   // RED before the fold: 0 (2G - 1/60 still owed on the floor)
  });
});
