import { describe, expect, it } from 'vitest';
import {
  applyWindCommand, CmdBytes, createWorldWind, decodeEffectOp, decodeParticleSource, decodeWindCommand, GAME_FRAME_DT,
  PARTICLE_A, pullTowardWind, STILL_AIR, stepParticle, tickWind, tickWindGoal, ZCMD, type WorldWind,
} from '../src/index';

/**
 * PARTICLE-WIND (LATER 2517; research 89 s25): the world's wind and the particle step's pull toward it, transcribed --
 * readings, pending review, but for the step's wind term, which `particleWindCapture.test.ts` scores against a capture.
 */

const bits = (b: number): number => new Float32Array(new Uint32Array([b]).buffer)[0]!;
const f32 = Math.fround;

/** A `PARTICLE_SOURCE` command's bytes: flag A at +4, the f32 at +0x94. */
function particleBytes(flagsA: number, at94: number): Uint8Array {
  const b = new Uint8Array(0xd4);
  const v = new DataView(b.buffer);
  v.setUint32(4, flagsA, true);
  v.setFloat32(0x94, at94, true);
  return b;
}

/** A counted stream of newlib `rand()` values (0 .. 2^31 - 1), repeated. */
function stream(values: readonly number[]): { next: () => number; drawn: () => number } {
  let i = 0;
  return { next: () => values[i++ % values.length]!, drawn: () => i };
}

describe('a particle source\'s wind weight (PARTICLE_SOURCE +0x94, research 89 s25.1)', () => {
  it('flag A 0x80000 set: the f32 at +0x94; clear: 1.0, the source\'s default whatever the byte says', () => {
    expect(PARTICLE_A.WIND).toBe(0x80000);
    expect(decodeParticleSource(new CmdBytes(particleBytes(0x80000, 0.7)), []).wind).toBe(f32(0.7));
    expect(decodeParticleSource(new CmdBytes(particleBytes(0x80000, 0)), []).wind).toBe(0);
    expect(decodeParticleSource(new CmdBytes(particleBytes(0x40000, 0.7)), []).wind).toBe(1);
  });
});

describe('the world\'s wind made and reset (FUN_0031b130 D:L218276-218298; r0004 FUN_00338740 D4:L239364-239388)', () => {
  it('azimuth and zenith 0, speed 8; offsets 0 / 0 / 3 in +-pi/4, +-pi/4 and -7.5..9 at 0.2618, 0.0873 and 3 a second; no goal ticks', () => {
    const w = createWorldWind();
    expect([w.azimuth, w.zenith, w.speed]).toEqual([0, 0, 8]);
    expect([w.azimuthGoal, w.zenithGoal, w.speedGoal]).toEqual([0, 0, 8]);
    expect(w.azimuthOffset).toEqual({ value: 0, min: bits(0xbf490fdb), max: bits(0x3f490fdb), rate: bits(0x3e860a92) });
    expect(w.zenithOffset).toEqual({ value: 0, min: bits(0xbf490fdb), max: bits(0x3f490fdb), rate: bits(0x3db2b8c2) });
    expect(w.speedOffset).toEqual({ value: 3, min: -7.5, max: 9, rate: 3 });
    expect([w.tickAzimuth, w.tickZenith, w.tickSpeed, w.tickGoal]).toEqual([false, false, false, false]);
    expect(w.vector).toEqual([0, 0, 0]);
    expect(STILL_AIR).toEqual([0, 0, 0]);
  });
});

describe('the wind\'s tick (FUN_0031b350 D:L218362-218466; r0004 FUN_00338960 D4:L239450-239554)', () => {
  const dt = f32(GAME_FRAME_DT);

  it('three draws a tick -- the azimuth\'s, the zenith\'s, the speed\'s -- each wandering its offset by dt x rate x (2r - 1); the vector (-sin az, zen/90, -cos az) x speed', () => {
    const w = createWorldWind();
    const r = stream([2 ** 30, 2 ** 31 - 1, 0]);                // 2r - 1: 0, +1, -1
    tickWind(w, dt, r.next);
    expect(r.drawn()).toBe(3);
    expect(w.azimuthOffset.value).toBe(0);
    expect(w.zenithOffset.value).toBe(0.0029118400998413563);  // dt x 0.0873
    expect(w.speedOffset.value).toBe(2.8998982906341553);      // 3 - dt x 3
    expect(w.vector[0]).toBe(-0);
    expect(w.vector[1]).toBe(0.0003526529180817306);           // (0.00291 / 90) x 10.8999
    expect(w.vector[2]).toBe(-10.899545669555664);              // toward -z, the horizontal scaled by 1 - y
  });

  it('an offset is kept under its upper bound, then above its lower', () => {
    const w = createWorldWind();
    const up = stream([2 ** 31 - 1]);
    for (let i = 0; i < 1000; i++) tickWind(w, dt, up.next);      // the zenith's 0.0873 a second: 270 ticks to its bound
    expect(w.azimuthOffset.value).toBe(bits(0x3f490fdb));
    expect(w.zenithOffset.value).toBe(bits(0x3f490fdb));
    expect(w.speedOffset.value).toBe(9);
    const down = stream([0]);
    for (let i = 0; i < 1000; i++) tickWind(w, dt, down.next);
    expect([w.azimuthOffset.value, w.zenithOffset.value, w.speedOffset.value]).toEqual([bits(0xbf490fdb), bits(0xbf490fdb), -7.5]);
  });

  it('a speed below zero is turned: its size taken and the azimuth half a turn on, so the wind blows toward +z', () => {
    const w = createWorldWind();
    w.speed = 0;
    w.speedOffset.value = -5;
    tickWind(w, dt, stream([2 ** 30]).next);
    expect(w.vector[2]).toBeCloseTo(5, 5);
    expect(Math.abs(w.vector[0])).toBeLessThan(1e-5);
  });

  it('the zenith clamped to +-90: at 90 the wind is straight up at its speed', () => {
    const w = createWorldWind();
    w.zenith = 120;
    tickWind(w, dt, stream([2 ** 30]).next);
    expect(w.vector).toEqual([-0, 11, -0]);
  });

  it('the azimuth brought into [0, 2pi) by whole turns of 6.2831855 before its sine and cosine', () => {
    const w = createWorldWind();
    w.azimuth = 7;
    w.speedOffset.value = -7.5;                                  // speed 8.5 - 7.5 = 1: the vector is the direction
    w.speed = 8.5;
    tickWind(w, dt, stream([2 ** 30]).next);
    const az = f32(7 - bits(0x40c90fdb));
    expect(w.vector[0]).toBeCloseTo(-Math.sin(az), 5);
    expect(w.vector[2]).toBeCloseTo(-Math.cos(az), 5);
  });
});

describe('the WIND command (set 0 command 75; its tick 0x31b770 is outside both exports: the matched source, research 89 s25.3)', () => {
  /** MP64's `bugs_flying` command, as the disc holds it (68 bytes). */
  function mp64(): Uint8Array {
    const b = new Uint8Array(0x44);
    const v = new DataView(b.buffer);
    b[0] = 75; b[2] = 0x12; b[3] = 1;
    v.setUint16(4, 0x1ff, true);
    const at = (o: number, x: number): void => v.setFloat32(o, x, true);
    at(0x08, 0.872665); at(0x0c, 0.5); at(0x10, 0); at(0x14, 0.5); at(0x18, 5); at(0x1c, 0.5);
    at(0x20, -90); at(0x24, 90); at(0x28, 10); at(0x2c, -10); at(0x30, 10); at(0x34, 100); at(0x38, -2); at(0x3c, 2); at(0x40, 4);
    return b;
  }

  it('decodes the 0x44 bytes: the flags, each goal and its time, each offset\'s range and rate', () => {
    expect(ZCMD.WIND).toBe(75);
    const c = decodeWindCommand(new CmdBytes(mp64()));
    expect(c.flags).toBe(0x1ff);
    expect([c.azimuth, c.azimuthTime, c.zenith, c.zenithTime, c.speed, c.speedTime]).toEqual([f32(0.872665), 0.5, 0, 0.5, 5, 0.5]);
    expect([c.azimuthOffset, c.azimuthOffsetRate, c.zenithOffset, c.zenithOffsetRate, c.speedOffset, c.speedOffsetRate])
      .toEqual([[-90, 90], 10, [-10, 10], 100, [-2, 2], 4]);
    const op = decodeEffectOp({ set: 0, cmd: 75, bytes: mp64() }, []);
    expect(op).toEqual({ op: 'wind', wind: c });
  });

  it('a goal with a time over 0.01 s is ticked toward at (goal - now) / time and stops on it; the ranges and rates are set at once', () => {
    const w = createWorldWind();
    applyWindCommand(w, decodeWindCommand(new CmdBytes(mp64())));
    expect([w.tickAzimuth, w.tickZenith, w.tickSpeed, w.tickGoal]).toEqual([true, true, true, true]);
    expect(w.azimuthGoalRate).toBe(f32(f32(0.872665) / 0.5));
    expect(w.speedGoalRate).toBe(-6);
    expect(w.azimuthOffset).toMatchObject({ min: -90, max: 90, rate: 10 });
    expect(w.zenithOffset).toMatchObject({ min: -10, max: 10, rate: 100 });
    expect(w.speedOffset).toMatchObject({ value: 3, min: -2, max: 2, rate: 4 });   // the offset itself waits for the tick's clamp
    const dt = f32(GAME_FRAME_DT);
    for (let i = 0; i < 14; i++) tickWindGoal(w, dt);
    expect(w.tickAzimuth).toBe(true);
    expect(w.azimuth).toBeLessThan(f32(0.872665));
    tickWindGoal(w, dt);
    expect([w.azimuth, w.zenith, w.speed]).toEqual([f32(0.872665), 0, 5]);
    expect([w.tickAzimuth, w.tickZenith, w.tickSpeed, w.tickGoal]).toEqual([false, false, false, false]);
  });

  it('a goal with no time (0.01 s or less) is taken at once; an unflagged setting is left', () => {
    const w: WorldWind = createWorldWind();
    applyWindCommand(w, { ...decodeWindCommand(new CmdBytes(mp64())), flags: 0x4, speed: 2, speedTime: f32(0.01) });
    expect(w.speed).toBe(2);
    expect([w.tickSpeed, w.tickGoal]).toEqual([false, false]);
    expect(w.azimuthOffset.min).toBe(bits(0xbf490fdb));
  });
});

describe('the step\'s pull toward the wind (r0004 FUN_003458c0 D4:L246993-247021; research 89 s25.2)', () => {
  it('v = w + (v - w) d with w the wind times the weight: weight 0 is the old friction alone', () => {
    const v: [number, number, number] = [10, -4, 2];
    pullTowardWind(v, 0.5, [6, 0, -14], 0);
    expect(v).toEqual([5, -2, 1]);
    const u: [number, number, number] = [10, -4, 2];
    pullTowardWind(u, 0.5, [6, 0, -14], 0.5);
    expect(u).toEqual([6.5, -2, -2.5]);
  });

  it('stepParticle: the place by the velocity, the velocity by the acceleration, then -- only with a friction -- the pull', () => {
    const s = { accel: [0, -6, 0] as [number, number, number], friction: 0, wind: 1 };
    const p: [number, number, number] = [0, 0, 0], v: [number, number, number] = [1, 2, 3];
    stepParticle(p, v, s, 0.5, [100, 0, 100]);
    expect(p).toEqual([0.5, 1, 1.5]);
    expect(v).toEqual([1, -1, 3]);                               // friction 0: the wind never reached
  });

  it('weight 1 and a friction reach the wind; weight 0 decays to rest in the same wind', () => {
    const wind: [number, number, number] = [-3.5, 0, -13.6];
    const one = { accel: [0, 0, 0] as [number, number, number], friction: 3, wind: 1 };
    const none = { ...one, wind: 0 };
    const p: [number, number, number] = [0, 0, 0], v: [number, number, number] = [14, 30, -14];
    const q: [number, number, number] = [0, 0, 0], u: [number, number, number] = [14, 30, -14];
    for (let i = 0; i < 600; i++) { stepParticle(p, v, one, GAME_FRAME_DT, wind); stepParticle(q, u, none, GAME_FRAME_DT, wind); }
    expect(v[0]).toBeCloseTo(-3.5, 6); expect(v[1]).toBeCloseTo(0, 6); expect(v[2]).toBeCloseTo(-13.6, 6);
    expect(Math.hypot(...u)).toBeLessThan(1e-6);
  });
});
