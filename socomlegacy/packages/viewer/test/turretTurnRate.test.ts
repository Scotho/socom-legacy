import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TurretPlacement } from '@s2u/scene';
import { LookLaw, MAX_PITCH_RATE, MAX_YAW_RATE } from '../src/look';
import { mountRatesOf } from '../src/net/emplacement';
import { LookGate, LOOK_RATE_MAX_ADAPTATION, lookAllowance, looserLookContext, mountedLookContext } from '../src/net/lookGate';
import { TICK_HZ } from '../src/net/protocol';

/**
 * A mounted gun's own turning (research 215 section 4, TURRET_RATE_UNITS_READING): r0004's turret tick FUN_003cb550 makes
 * the gun's yaw speed RATES YAW x the player's turn axis and its pitch speed RATES PITCH x the player's pitch speed
 * (D4:L326018-326026), where on foot the turn axis is taken times turn_maxrate (2). Every gun's RATES are 1.5 / 1.5.
 */
const GUN = { yaw: 1.5, pitch: 1.5 };
const push = (law: LookLaw, x: number, y: number): { yaw: number; pitch: number } => { let r = law.frame(0, 0, 0); for (let i = 0; i < 120; i++) r = law.frame(1 / 60, x, y); return r; };

describe('the stick on a mounted gun', () => {
  it('turns the gun at its own rates: 1.677 and 1.425 rad/s at RECRUIT\'s full push, where on foot 2.236 and 0.950', () => {
    const law = new LookLaw();
    law.setMount(GUN);
    expect(Math.abs(push(law, 1, 0).yaw)).toBeCloseTo(1.677, 6);
    law.reset();
    expect(push(law, 0, 1).pitch).toBeCloseTo(1.42545, 5);
    law.setMount(null); law.reset();
    expect(Math.abs(push(law, 1, 0).yaw)).toBeCloseTo(MAX_YAW_RATE, 9);
    law.reset();
    expect(push(law, 0, 1).pitch).toBeCloseTo(MAX_PITCH_RATE, 9);
  });

  it('gives the finger the same limits as the stick', () => {
    const law = new LookLaw();
    expect(law.fullPush().yaw).toBeCloseTo(MAX_YAW_RATE, 9);
    expect(law.fullPush().pitch).toBeCloseTo(MAX_PITCH_RATE, 9);
    law.setMount(GUN);
    expect(law.fullPush().yaw).toBeCloseTo(1.677, 6);
    expect(law.fullPush().pitch).toBeCloseTo(1.42545, 5);
  });

  it('takes the rates off the placement, and 1 for one its record leaves out (the constructor\'s, D4:L327357-327358)', () => {
    const at = (yaw: number | null, pitch: number | null): TurretPlacement => ({ def: { rates: { yaw, pitch } } }) as unknown as TurretPlacement;
    expect(mountRatesOf(at(1.5, 1.25))).toEqual({ yaw: 1.5, pitch: 1.25 });
    expect(mountRatesOf(at(null, null))).toEqual({ yaw: 1, pitch: 1 });
  });
});

describe('the room\'s limit on a mounted look', () => {
  const foot = { scopeScale: 1, kickRate: 0 }, gun = mountedLookContext(foot, GUN);
  const fastest = LOOK_RATE_MAX_ADAPTATION.pitch * GUN.pitch / TICK_HZ * 180 / Math.PI;
  const run = (ctx: typeof foot): number => {
    const g = new LookGate('law');
    let ref = { yaw: 0, pitch: 0 }, stated = 0, clamps = 0;
    for (let i = 0; i < 12; i++) g.step(ref, { yaw: 0, pitch: stated, buttons: 0 }, ctx);
    for (let i = 0; i < 120; i++) { stated += i % 24 < 12 ? fastest : -fastest;   // up and down inside the limits, past the bank's slack
      const o = g.step(ref, { yaw: 0, pitch: stated, buttons: 0 }, ctx); ref = { yaw: o.yaw, pitch: o.pitch }; if (o.clampedPitch) clamps++; }
    return clamps;
  };
  it('lets the fastest look setting move the gun\'s pitch, and still holds that pitch on foot', () => {
    expect(run(gun)).toBe(0);
    expect(run(foot)).toBeGreaterThan(0);
  });
  it('raises the pitch alone, and the looser of two contexts keeps it', () => {
    expect(lookAllowance(1, gun).yaw).toBe(lookAllowance(1, foot).yaw);
    expect(lookAllowance(1, gun).pitch - lookAllowance(1, foot).pitch).toBeCloseTo(LOOK_RATE_MAX_ADAPTATION.pitch * 0.5 / TICK_HZ * 180 / Math.PI, 9);
    expect(lookAllowance(1, looserLookContext(foot, gun))).toEqual(lookAllowance(1, gun));
    expect(lookAllowance(1, looserLookContext(gun, foot))).toEqual(lookAllowance(1, gun));
  });
});

it('both pages hand the held gun\'s rates to the look each frame', () => {
  for (const f of ['main.ts', 'matchMount.ts']) expect(readFileSync(resolve(import.meta.dirname, '../src', f), 'utf8'), f).toMatch(/fly\.setMount\(acts\.turrets\.mountRates\(\)\)/);
});
