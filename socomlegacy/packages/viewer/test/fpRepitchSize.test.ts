import { describe, expect, it } from 'vitest';
import { LookGate, lookAllowance, REPITCH_MAX_DEG_ADAPTATION, REPITCH_MIN_TICKS_ADAPTATION, type LookContext } from '../src/net/lookGate';

/**
 * LATER 1632 D23-REPITCH-SIZE-BOUND (the owner approved D23 "with the bound", 2026-11-28, via the main controller; an
 * anti-cheat bound, an ADAPTATION: the original computes the re-pitch itself, the port's client names it). A view
 * switch's re-pitch (`Command.repitch`) is laid at once only up to `REPITCH_MAX_DEG_ADAPTATION` from the mover's pitch;
 * past it the rest goes by the look gate's law. A switch inside the 6-tick floor keeps the law, as before. Both are
 * COUNTED (`LookGate.repitchRefusal`: 'size' / 'rate', the room's 'look: repitch size' / 'look: repitch rate'), never
 * silent. The bound's basis: the largest honest switch measured on r0004, 16.27 deg (C7-OFFCLAMP-PC2, -9.17 -> +7.10 at
 * d 21; REPITCH-BACK-PC2 13.45 and 12.98). No lower bound: the open-field switch moved 3.29 deg.
 */

const CTX: LookContext = { scopeScale: 1, kickRate: 0 };
const LIMITS: [number, number] = [-60, 60];

/** A gate past its grace, the mover at `pitch` facing yaw 0, in `view` (the 6-tick floor already passed). */
function settled(view: number, pitch = -9.17): LookGate {
  const g = new LookGate('law');
  g.step({ yaw: 0, pitch }, { yaw: 0, pitch, buttons: 0, view }, CTX, false, LIMITS);
  for (let i = 0; i < REPITCH_MIN_TICKS_ADAPTATION; i++) g.step({ yaw: 0, pitch }, { yaw: 0, pitch, buttons: 0, view }, CTX, false, LIMITS);
  return g;
}

describe('LATER 1632: the re-pitch is bounded by the size a real view switch produces', () => {
  it('the bound is 17 degrees (above the largest honest switch measured, 16.27)', () => {
    expect(REPITCH_MAX_DEG_ADAPTATION).toBe(17);
  });

  it('an honest switch (REPITCH-BACK-PC2: -9.17 -> +4.28, 13.45 deg) is laid at once and not counted', () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 4.28, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(looked.pitch).toBeCloseTo(4.28, 9);
    expect(g.repitchRefusal).toBeNull();
  });

  it('the open-field switch (3.29 deg) is laid at once too: no lower bound', () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: -5.88, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(looked.pitch).toBeCloseTo(-5.88, 9);
    expect(g.repitchRefusal).toBeNull();
  });

  it('an oversized re-pitch (+30 deg) is laid only to the bound at once and counted as size; the rest by the law', () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 20.83, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(looked.pitch).toBeCloseTo(-9.17 + REPITCH_MAX_DEG_ADAPTATION, 9);
    expect(g.repitchRefusal).toBe('size');
  });

  it('downward the same: -30 deg is laid to -17 and counted', () => {
    const g = settled(1);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: -39.17, buttons: 0, view: 0, repitch: true }, CTX, false, LIMITS);
    expect(looked.pitch).toBeCloseTo(-9.17 - REPITCH_MAX_DEG_ADAPTATION, 9);
    expect(g.repitchRefusal).toBe('size');
  });

  it('a second switch inside the 6-tick floor keeps the law and is counted as rate (was silent)', () => {
    const g = settled(0);
    g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 4.28, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(g.repitchRefusal).toBeNull();
    g.step({ yaw: 0, pitch: 4.28 }, { yaw: 0, pitch: -8.7, buttons: 0, view: 0, repitch: true }, CTX, false, LIMITS);
    expect(g.repitchRefusal).toBe('rate');
  });

  it('a command with no switch counts nothing (the field is per step)', () => {
    const g = settled(0);
    g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 20.83, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(g.repitchRefusal).toBe('size');
    g.step({ yaw: 0, pitch: 7.83 }, { yaw: 0, pitch: 7.83, buttons: 0, view: 1 }, CTX, false, LIMITS);
    expect(g.repitchRefusal).toBeNull();
  });
});

describe('LATER 1632, the computed bound: the gate checks a switch against the room\'s own expectation', () => {
  it('within the tolerance of the room\'s value: laid as the client names it, nothing counted', () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 49.86, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, { at: () => ({ pitch: 49.5, tol: 3 }) });
    expect(looked.pitch).toBeCloseTo(49.86, 9);                                // a near-wall switch: 59 deg, laid at once
    expect(g.repitchRefusal).toBeNull();
    expect(g.repitchFallback).toBe(false);
  });

  it("outside it: the ROOM'S value is laid and counted size (a crafted client gains at most the range's edge)", () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 20.83, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, { at: () => ({ pitch: -5.88, tol: 2.1 }) });
    // The review F1: the room's value is a range -- the stick's tick either side of the switch -- and a claim outside it is
    // laid at the range's edge (here the top: -5.88 + one tick of the law's pitch).
    expect(looked.pitch).toBeCloseTo(-5.88 + lookAllowance(1, CTX).pitch, 6);
    expect(g.repitchRefusal).toBe('size');
  });

  it("'trust' (the page's own mover): laid as named, nothing counted", () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 20.83, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, 'trust');
    expect(looked.pitch).toBeCloseTo(20.83, 9);
    expect(g.repitchRefusal).toBeNull();
    expect(g.repitchFallback).toBe(false);
  });

  it('no expectation (a gate with no map): the flat fallback, and the step says so', () => {
    const g = settled(0);
    g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 4.28, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(g.repitchFallback).toBe(true);
  });

  it('the review F2: a re-pitch the law alone reaches is never judged, however far the expectation', () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: -9.0, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, { at: () => ({ pitch: 40, tol: 2 }) });
    expect(looked.pitch).toBeCloseTo(-9.0, 9);
    expect(g.repitchRefusal).toBeNull();
  });

  it('the review F3: judged within the stance\'s limits -- a claim and an expectation both past the limit agree', () => {
    const g = settled(1, 50);
    const looked = g.step({ yaw: 0, pitch: 50 }, { yaw: 0, pitch: 75, buttons: 0, view: 0, repitch: true }, CTX, false, LIMITS, { at: () => ({ pitch: 62, tol: 2 }) });
    expect(looked.pitch).toBe(60);
    expect(g.repitchRefusal).toBeNull();
  });

  it('the review F4: the grace and the free gate count nothing', () => {
    const fresh = new LookGate('law');                                         // its grace: the command as given
    fresh.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 30, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, { at: () => ({ pitch: -5, tol: 2 }) });
    expect(fresh.repitchRefusal).toBeNull();
    const free = new LookGate('free');
    free.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 30, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, { at: () => ({ pitch: -5, tol: 2 }) });
    expect(free.repitchRefusal).toBeNull();
  });
});

describe("the re-check's N3: the stick's reach scales with the ticks the command covers", () => {
  it('a claim two ticks of reach past the room\'s value: refused on a one-tick command, laid on one covering three', () => {
    const r = lookAllowance(1, CTX).pitch;
    const exp = { at: () => ({ pitch: 20.83, tol: 0.01 }) };                    // far from the mover: the law cannot reach it
    const claim = 20.83 + 2 * r;
    const one = settled(0);
    one.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: claim, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, exp);
    expect(one.repitchRefusal).toBe('size');                                    // reach r: outside [x - r, x + r]
    const three = settled(0);
    three.cover(2);                                                             // two ticks the room ran no command for
    const looked = three.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: claim, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, exp);
    expect(three.repitchRefusal).toBeNull();                                    // reach 3r: inside
    expect(looked.pitch).toBeCloseTo(claim, 6);
  });
});
