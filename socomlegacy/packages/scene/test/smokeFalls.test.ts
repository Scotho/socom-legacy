import { describe, expect, it } from 'vitest';
import { AN_M8, buildGrid, GAME_FRAME_DT, gridCast, launchGrenade, M67, stepGrenade, type Grenade, type GridParams, type HullCast, type ThrowableRecord, type V3, type WorldPoly } from '../src';

/**
 * HS-049 (research 85 §9.6; reading, pending review): a smoke whose fuse ends in the air falls on. The original's burst
 * writes no velocity (r0004 `FUN_003ea4b0` D4:L344968-345075, `FUN_003ebb30` D4:L345685-345727); the round stands while it
 * passes states 3, 4 and 5, then its pre-step integrates state 6 by state 1's branch (`FUN_003ec740` D4:L346024-346227) with
 * the same bounces and the same rest (D4:L345466-345489); it never bursts again and goes at `Timer2`.
 */

const NOTHING: HullCast = () => [];
const floor = (): HullCast => {
  const poly: WorldPoly = { modelName: 'worldmodel', path: 'worldmodel/p0', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from([-2000, 0, 2000, 2000, 0, 2000, 2000, 0, -2000, -2000, 0, -2000]) };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return gridCast(buildGrid(params, [], [], [poly], [{ modelName: 'worldmodel', path: 'worldmodel/p00', first: 0, count: 1 }]), '');
};
/** The launched smokes' own record shape (M203 SMOKE, item 173: fuse 3, removal 40, radius 0, no impact), on the AN-M8's. */
const M203_SMOKE: ThrowableRecord = { ...AN_M8, id: 173, name: 'M203 SMOKE', muzzleVelocity: 1 };

function toBurst(record: ThrowableRecord, from: V3, vel: V3, cast: HullCast): { g: Grenade; before: V3; bursts: number } {
  const g = launchGrenade(from, vel, record);
  g.vel = [...vel];
  let before: V3 = [...vel];
  for (let i = 0; i < 200 && g.state !== 'detonated'; i++) { before = [...g.vel]; stepGrenade(g, GAME_FRAME_DT, cast); }
  expect(g.state).toBe('detonated');
  return { g, before, bursts: 1 };
}

describe('HS-049: a smoke gone off in the air', () => {
  for (const record of [AN_M8, M203_SMOKE]) {
    it(`${record.name}: keeps its velocity, stands two game frames, then falls on by the same step`, () => {
      const { g, before } = toBurst(record, [0, 500, 0], [100, 200, 30], NOTHING);
      expect(g.vel[0]).toBeCloseTo(100, 6);
      expect(g.vel[1]).toBeCloseTo(before[1] - record.gravity * GAME_FRAME_DT, 6);
      const at: V3 = [...g.pos], v: V3 = [...g.vel];
      for (let i = 0; i < 2; i++) { stepGrenade(g, GAME_FRAME_DT, NOTHING); expect(g.pos).toEqual(at); expect(g.vel).toEqual(v); }
      stepGrenade(g, GAME_FRAME_DT, NOTHING);
      expect(g.vel[1]).toBeCloseTo(v[1] - record.gravity * GAME_FRAME_DT, 6);
      for (const k of [0, 1, 2] as const) expect(g.pos[k]).toBeCloseTo(at[k] + g.vel[k] * GAME_FRAME_DT, 6);
    });

    it(`${record.name}: lands, comes to rest, never goes off again, and is gone at its removal`, () => {
      const cast = floor();
      const { g } = toBurst(record, [0, 60, 0], [120, 230, 0], cast);
      expect(g.pos[1]).toBeGreaterThan(50);
      const kinds: string[] = [], state = (): string => g.state;
      let frames = 0, restedAt = -1;
      while (state() !== 'removed' && frames < 2000) {
        for (const e of stepGrenade(g, GAME_FRAME_DT, cast)) { kinds.push(e.kind); if (e.kind === 'rest') restedAt = frames; }
        frames++;
        if (restedAt >= 0 && state() !== 'removed') { expect(g.vel).toEqual([0, 0, 0]); expect(state()).toBe('detonated'); }
      }
      expect(kinds.filter((k) => k === 'explode')).toEqual([]);
      expect(kinds.filter((k) => k === 'rest')).toEqual(['rest']);
      expect(kinds.at(-1)).toBe('remove');
      expect(restedAt).toBeLessThan(20 / GAME_FRAME_DT);
      expect(g.pos[1]).toBeLessThan(1);
      expect(g.pos[1]).toBeGreaterThan(0);
      // 40 s from the throw, and the two still frames its timer does not count.
      expect(g.age).toBeCloseTo(record.removal + 2 * GAME_FRAME_DT, 0);
      expect(g.age).toBeGreaterThan(record.removal + GAME_FRAME_DT);
    });
  }

  it('one at rest when its fuse ends never moves', () => {
    const cast = floor(), g = launchGrenade([0, 2, 0], [0, 0, 0], AN_M8);
    for (let i = 0; i < 200 && g.state !== 'detonated'; i++) stepGrenade(g, GAME_FRAME_DT, cast);
    const at: V3 = [...g.pos];
    for (let i = 0; i < 100; i++) stepGrenade(g, GAME_FRAME_DT, cast);
    expect(g.state).toBe('detonated');
    expect(g.pos).toEqual(at);
  });

  it('a frag gone off in the air stands where it went off, as before', () => {
    const { g } = toBurst(M67, [0, 900, 0], [100, 200, 30], NOTHING);
    expect(g.vel).toEqual([0, 0, 0]);
    const at: V3 = [...g.pos];
    stepGrenade(g, GAME_FRAME_DT, NOTHING);
    expect(g.pos).toEqual(at);
  });
});
