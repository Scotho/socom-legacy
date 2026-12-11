import { describe, expect, it } from 'vitest';
import type { CollisionOwner, Grid, WorldPoly } from '@s2u/scene';
import { expectRepitchFrom, REPITCH_TOLERANCE_DEG_ADAPTATION, type AimFrame } from '../src/net/shotCone';
import { LookGate, lookAllowance, REPITCH_MIN_TICKS_ADAPTATION, REPITCH_SAMPLE_STEP_DEG_ADAPTATION, REPITCH_SAMPLES_MAX_ADAPTATION, repitchSamplePitches, type LookContext } from '../src/net/lookGate';
import { groundGrid, packGround } from '../src/walk';

/**
 * LATER 1632, the COMPUTED bound (the owner approved D23 "with the bound", 2026-11-28; the controller's ruling): the room's
 * own computation of the original's re-pitch for a view switch (`expectRepitchFrom`, `ShotCone.expectRepitch`) against
 * what an honest switch lays, so the room lays an honest switch as named at ANY distance:
 * - r0004's switches, measured (PC 2): third -> first +49.86 at d 4 and +27.12 at d 8 (FP-NEARPOINT-PC2, sha256 ac7c485a...,
 *   MP2 face 454, rifle down), +7.10 at d 21 and +4.24 at d 25 (C7-OFFCLAMP-PC2, REPITCH-BACK-PC2, MP51 face 1575);
 *   first -> third -5.61 at d 4 and -7.25 at d 8 (FP-NEARPOINT-PC2), all from the spawn's -9.17 standing;
 * - the page's own switch on the port's eye geometry (`fpRepitchWalk.test.ts`): +2.01 / +4.50 / +7.44 at d 30 / 25 / 21.
 * Here a standing body faces a wall `d` ahead on a flat floor. Kinds kept apart: a unit test of the room's computation
 * against capture values (measured) and the page's own (the port's); no capture of the room.
 */

function floor(minX: number, minZ: number, maxX: number, maxZ: number, y: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]),
  };
}
function wallZ(z: number, x0: number, x1: number, y0: number, y1: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/wallz', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z]),
  };
}
/** A flat floor and, unless `d` is null, a wall `d` ahead of the origin (toward -z, yaw 0). */
function room(d: number | null): Grid {
  const polys = [floor(-200, -200, 200, 200, 0), ...(d === null ? [] : [wallZ(-d, -150, 150, 0, 80)])];
  return groundGrid(packGround(
    { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    polys, polys.map((p, i): CollisionOwner => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })),
  ));
}
/** The frame of the view being left: standing at the origin facing -z at `pitch`. */
function frame(pitch: number): AimFrame {
  return {
    seq: 1, count: 1, yaw: 0, pitch, feet: [0, 0, 0], velocity: [0, 0, 0], airborne: false, posture: 'stand', moveRoot: null,
    peek: 0, peeking: 0, weapon: 0, swapping: false,
  } as unknown as AimFrame;
}
const third2first = (d: number | null, pitch = -9.17) => expectRepitchFrom(frame(pitch), true, room(d), 'STONE', 550);
const first2third = (d: number | null, pitch: number) => expectRepitchFrom(frame(pitch), false, room(d), 'STONE', 550);

describe('LATER 1632: the room computes the original\'s re-pitch, so an honest switch is laid as named', () => {
  it('the tolerance: 2 deg, plus the eye slack\'s angle at the point (wider near a wall)', () => {
    const near = third2first(4), far = third2first(30);
    expect(far.tol).toBeGreaterThanOrEqual(REPITCH_TOLERANCE_DEG_ADAPTATION);
    expect(near.tol).toBeGreaterThan(far.tol);
  });

  it.each([[30, 2.01], [25, 4.50], [21, 7.44]])('third -> first at d %s: the page\'s own switch (%s) lies inside the room\'s tolerance', (d, page) => {
    const e = third2first(d);
    expect(Math.abs(e.pitch - page)).toBeLessThanOrEqual(e.tol);
  });

  it.each([[25, 4.24], [21, 7.10]])('third -> first at d %s: r0004\'s measured switch (%s) lies inside the room\'s tolerance', (d, r4) => {
    const e = third2first(d);
    expect(Math.abs(e.pitch - r4)).toBeLessThanOrEqual(e.tol);
  });

  // FP-NEARPOINT's d is from the HEAD EYE to the wall (its rows: feet z 733.50, first eye z 736.00, the point on the wall at
  // z 740.00), and the head eye stands 2.5 u ahead of the feet (the port's `scopeEye` the same), so its d 4 / d 8 are
  // 6.5 / 10.5 u from the feet, which is how `room` places the wall.
  it.each([[4, 49.86], [8, 27.12]])('third -> first near the wall, eye to wall %s: r0004\'s measured switch (%s, laid at once, unclamped) lies inside the room\'s tolerance', (d, r4) => {
    const e = third2first(d + 2.5);
    expect(Math.abs(e.pitch - r4)).toBeLessThanOrEqual(e.tol);
  });

  it.each([[4, 49.86, -5.61], [8, 27.12, -7.25]])('first -> third near the wall, eye to wall %s: from %s, r0004\'s landing (%s) lies inside the room\'s tolerance', (d, from, r4) => {
    const e = first2third(d + 2.5, from);
    expect(Math.abs(e.pitch - r4)).toBeLessThanOrEqual(e.tol);
  });

  it('a crafted +30 in the open: far outside the room\'s value (an open-field switch is a few degrees)', () => {
    const e = third2first(null);
    expect(Math.abs(-9.17 + 30 - e.pitch)).toBeGreaterThan(e.tol);
  });
});

// ---- the D23 review (d23b) F1 and F2, the controller's ruling: both block (2026-11-28) ----------------------------------
const CTX: LookContext = { scopeScale: 1, kickRate: 0 };
const LIMITS: [number, number] = [-60, 60];
/** A gate past its grace and the tick floor, the mover at -9.17 in third person; `trust` as a page-side gate is made. */
function settledGate(trust = false): LookGate {
  const g = new LookGate('law', trust);
  for (let i = 0; i <= REPITCH_MIN_TICKS_ADAPTATION; i++) g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: -9.17, buttons: 0, view: 0 }, CTX, false, LIMITS);
  return g;
}
/** The room's expectation as `room.ts` hands it: the original's re-pitch for the view being left, at any pitch of it. */
const roomExpect = (d: number | null) => ({ at: (p: number) => expectRepitchFrom(frame(p), true, room(d), 'STONE', 550) });

describe('the review F1: a switch made with the stick held is laid at once and counted nothing', () => {
  // The page's switch reads the camera's pitch at the switch -- the last command's plus the stick's motion up to it --
  // and its command carries the camera's pitch at the frame's end -- the re-pitch plus the stick's motion after it
  // (`../src/walk` `setScoped`, the frame's look). The stick's most in one tick is the law's own (`lookAllowance`).
  const r = lookAllowance(1, CTX).pitch;
  // Why (the review F1; measured on this file's geometry, the law's tick 1.874 deg): one tick of a full push either side of
  // the switch moves the honest claim 3.77 deg from the single point at d 21 (its tolerance 3.54) and 3.29 in the open
  // (2.22), so b9cd7b0974's one-point check refused those; near the wall (eye to wall 4: 2.70 against 6.60) it did not,
  // the eye slack being wide there (the review's estimate had the two the other way round).
  it.each([[21], [null]] as const)('why (the review F1), wall at %s: one tick of the stick moves an honest re-pitch past a single-point tolerance', (d) => {
    const at = roomExpect(d).at, base = at(-9.17);
    expect(Math.abs(at(-9.17 + r).pitch + r - base.pitch)).toBeGreaterThan(base.tol);
  });
  it.each([[4 + 2.5, 'eye to wall 4'], [21, 'd 21'], [null, 'the open']] as const)('%s (%s): a full push up through the switch', (d, _where) => {
    const g = settledGate();
    const claim = roomExpect(d).at(-9.17 + r).pitch + r;                     // moved a tick before the switch and a tick after
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: claim, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, roomExpect(d));
    expect(looked.pitch).toBeCloseTo(Math.min(claim, LIMITS[1]), 6);
    expect(g.repitchRefusal).toBeNull();
  });
  it.each([[4 + 2.5], [21], [null]] as const)('wall at %s: a full push down through the switch, the same', (d) => {
    const g = settledGate();
    const claim = roomExpect(d).at(-9.17 - r).pitch - r;
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: claim, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, roomExpect(d));
    expect(looked.pitch).toBeCloseTo(Math.max(claim, LIMITS[0]), 6);
    expect(g.repitchRefusal).toBeNull();
  });
  it('a crafted +30 in the open is still laid at the room\'s value (within the stick\'s reach of it), counted size', () => {
    const g = settledGate();
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 20.83, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, roomExpect(null));
    const hi = roomExpect(null).at(-9.17 + r).pitch + r;
    expect(looked.pitch).toBeLessThanOrEqual(hi + 1e-6);
    expect(g.repitchRefusal).toBe('size');
  });
});

describe('the review F2: a page-side gate trusts a flagged command it re-steps (re-runs, facing replays), never the flat fallback', () => {
  it('a gate made with trust: an honest 36 deg switch (FP-NEARPOINT d 8) re-stepped with no expectation is laid as named', () => {
    const g = settledGate(true);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 27.12, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(looked.pitch).toBeCloseTo(27.12, 9);
    expect(g.repitchFallback).toBe(false);
    expect(g.repitchRefusal).toBeNull();
  });
  it('its clone keeps the trust (the facing replay steps a clone)', () => {
    const g = settledGate(true).clone();
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 27.12, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(looked.pitch).toBeCloseTo(27.12, 9);
  });
  it('the room\'s gate (no trust) with no expectation still takes the flat fallback, and says so', () => {
    const g = settledGate(false);
    g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 27.12, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(g.repitchFallback).toBe(true);
  });
});

describe('the review F2, page = room: a switch re-stepped by the page (a correction or knock window) agrees with the room', () => {
  it.each([[8 + 2.5, 'eye to wall 8, a 36 deg switch'], [21, 'd 21'], [null, 'the open']] as const)('%s (%s): the page\'s re-step and the room\'s step lay the same pitch', (d, _where) => {
    const honest = roomExpect(d).at(-9.17).pitch;                            // the switch as the page laid it
    const cmd = { yaw: 0, pitch: honest, buttons: 0, view: 1, repitch: true as const };
    const room = settledGate(false).step({ yaw: 0, pitch: -9.17 }, cmd, CTX, false, LIMITS, roomExpect(d));
    const page = settledGate(true).clone().step({ yaw: 0, pitch: -9.17 }, cmd, CTX, false, LIMITS);   // a re-run steps a clone, no expectation
    expect(page.pitch).toBeCloseTo(room.pitch, 9);
    expect(page.pitch).toBeCloseTo(Math.max(LIMITS[0], Math.min(LIMITS[1], honest)), 9);
  });
});

// ---- LATER 1753 (the D23 review F3): the expectation jumps at a silhouette edge -------------------------------------------
/** A flat floor, a low wall `dNear` ahead `h` high, and a tall wall `dFar` ahead behind it (toward -z, yaw 0). */
function edgeRoom(dNear: number, h: number, dFar: number): Grid {
  const polys = [floor(-200, -200, 200, 200, 0), wallZ(-dNear, -150, 150, 0, h), wallZ(-dFar, -150, 150, 0, 120)];
  return groundGrid(packGround(
    { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    polys, polys.map((p, i): CollisionOwner => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })),
  ));
}
const EDGE = edgeRoom(30, 15, 120);
const edgeExpect = { at: (p: number) => expectRepitchFrom(frame(p), true, EDGE, 'STONE', 550) };
/** A gate past its grace and the tick floor, the mover at `pitch` in third person. */
function gateAt(pitch: number): LookGate {
  const g = new LookGate('law', false);
  for (let i = 0; i <= REPITCH_MIN_TICKS_ADAPTATION; i++) g.step({ yaw: 0, pitch }, { yaw: 0, pitch, buttons: 0, view: 0 }, CTX, false, LIMITS);
  return g;
}

describe("LATER 1753: at a silhouette edge the room's expectation jumps between the near and the far surface", () => {
  // The cast's first kept hit along the view being left switches from the low wall's top to the far wall between two
  // pitches 0.05 deg apart (this geometry: -12.90 / -12.85 from a standing body's third-person eye), so the original's
  // re-pitch the room computes jumps by ~7.8 deg there -- the original's own rule (the point is the nearest hit), not a
  // fault. The gate's range (the review F1: the expectation at the last command's pitch and the stick's reach either
  // side) spans both surfaces whenever the edge lies within that reach, so an honest switch at the edge, whichever surface
  // the page's camera met, is laid as named; with the edge past the reach only the surface the look is on counts.
  const r = lookAllowance(1, CTX).pitch;
  it('the jump: two pitches 0.05 deg apart either side of the edge give re-pitches ~7.8 deg apart', () => {
    const below = edgeExpect.at(-12.95).pitch, above = edgeExpect.at(-12.85).pitch;
    expect(Math.abs(below - above)).toBeGreaterThan(5);
    expect(Math.abs(below - above)).toBeGreaterThan(Math.max(edgeExpect.at(-12.95).tol, edgeExpect.at(-12.85).tol) * 2);
  });
  it.each([[-12.95], [-12.85]] as const)('the edge within the stick\'s reach (the mover at -12.0): the honest re-pitch of either side (from %s) is laid, nothing counted', (side) => {
    expect(Math.abs(-12.0 - -12.9)).toBeLessThan(r);                           // the edge lies inside one tick's reach
    const g = gateAt(-12.0), claim = edgeExpect.at(side).pitch;
    const looked = g.step({ yaw: 0, pitch: -12.0 }, { yaw: 0, pitch: claim, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, edgeExpect);
    expect(looked.pitch).toBeCloseTo(claim, 6);
    expect(g.repitchRefusal).toBeNull();
  });
  it('the edge past the stick\'s reach (the mover at -30, on the low wall): the far surface\'s re-pitch is laid at the room\'s value, counted size', () => {
    expect(Math.abs(-30 - -12.9)).toBeGreaterThan(2 * r);
    const g = gateAt(-30), far = edgeExpect.at(-12.85).pitch;
    const looked = g.step({ yaw: 0, pitch: -30 }, { yaw: 0, pitch: far, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, edgeExpect);
    expect(g.repitchRefusal).toBe('size');
    expect(Math.abs(looked.pitch - far)).toBeGreaterThan(1);
  });
});

// ---- LATER 1754 (the D23 review F4; its fold re-check N4): the room's cast reach against the page's ------------------------
describe("LATER 1754: the room casts its expectation 550 long, the page its own reach: the difference stays inside the tolerance", () => {
  // The page's re-pitch point lies within its eye ray's reach: `min(max(range, 600), MID + the view's extension)`
  // (`../src/fireCore` `aimReach`, `cameraAimCap`; `FUN_005aa6e0` D:L464097-464114), or with an item up the item's own
  // (`../src/throwAim` `throwAimReach`, floored at 600, no cap). The room has no map camera and casts
  // `min(range, AT_OPEN_REACH_ADAPTATION)` = 550, the smallest page reach (MP5 / MP82's MID). Every record on the disc
  // reaches at least 600 (the disc test below), so the page's reach is never under 550 and the floor never shortens it;
  // the two differ only where nothing stands within 550 and the page's point lies farther along the same ray, the most at
  // an endless reach. Swept over every pitch and stance, both directions, the room's value stands at most 0.78 deg off
  // (38 % of its tolerance) -- bounded, not aligned (the row's second remedy).
  const stances = ['stand', 'crouch', 'prone'] as const;
  it.each([[true], [false]] as const)('toFirst %s: at most half the tolerance at any pitch, stance and longer reach', (toFirst) => {
    let worst = 0;
    for (const posture of stances) for (let p = -60; p <= 60; p += 1) for (const far of [600, 1000, 3000, 1e5]) {
      const f = { ...frame(p), posture } as AimFrame;
      const room550 = expectRepitchFrom(f, toFirst, room(null), 'STONE', 550), page = expectRepitchFrom(f, toFirst, room(null), 'STONE', far);
      worst = Math.max(worst, Math.abs(room550.pitch - page.pitch) / room550.tol);
    }
    expect(worst).toBeLessThan(0.5);
  });
});

// ---- LATER 1808 THIN-OCCLUDER-REPITCH-SAMPLES (the 1753 review's F1) --------------------------------------------------
/** A flat floor, a thin bar `t` thick from `y0` up, 30 u ahead, and a tall wall 120 u ahead behind it. */
function barRoom(y0: number, t: number): Grid {
  const polys = [floor(-200, -200, 200, 200, 0), wallZ(-30, -150, 150, y0, y0 + t), wallZ(-120, -150, 150, 0, 120)];
  return groundGrid(packGround(
    { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    polys, polys.map((p, i): CollisionOwner => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })),
  ));
}
/** A gate past its grace and the tick floor, the mover at `pitch` in third person. */
function settledAt(pitch: number): LookGate {
  const g = new LookGate('law', false);
  for (let i = 0; i <= REPITCH_MIN_TICKS_ADAPTATION; i++) g.step({ yaw: 0, pitch }, { yaw: 0, pitch, buttons: 0, view: 0 }, CTX, false, LIMITS);
  return g;
}
describe('LATER 1808: a thin bar between the gate\'s samples is seen, so an honest switch against it is laid as named', () => {
  // A 0.4 u bar 30 u ahead (15.5-15.9 up) is met by the view being left only between pitches -11.90 and -11.12 from a
  // standing body's third-person eye; a mover at -12 with one tick of the stick's reach (1.874 deg) either side is
  // sampled at -13.87 / -12 / -10.13 by three points alone -- all past the bar.
  const BAR = barRoom(15.5, 0.4);
  const barExpect = { at: (p: number) => expectRepitchFrom(frame(p), true, BAR, 'STONE', 550) };
  it.each([[-11.8], [-11.5], [-11.2]] as const)('the page\'s camera at %s met the bar: its honest re-pitch is laid, nothing counted', (camera) => {
    const g = settledAt(-12.0), claim = barExpect.at(camera).pitch;
    const looked = g.step({ yaw: 0, pitch: -12.0 }, { yaw: 0, pitch: claim, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, barExpect);
    expect(g.repitchRefusal).toBeNull();
    expect(looked.pitch).toBeCloseTo(claim, 6);
  });
  it('a crafted claim far from every surface in reach is still laid at the room\'s value, counted size', () => {
    const g = settledAt(-12.0);
    g.step({ yaw: 0, pitch: -12.0 }, { yaw: 0, pitch: 25, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, barExpect);
    expect(g.repitchRefusal).toBe('size');
  });
});

describe('LATER 1808: repitchSamplePitches, the pitches a switch is sampled at (the review B F3)', () => {
  it('no reach: the one pitch', () => {
    expect(repitchSamplePitches(-9, 0)).toEqual([-9]);
    expect(repitchSamplePitches(-9, Number.NaN)).toEqual([-9]);
  });
  it('one tick (1.874 deg): both ends and the middle, at most 0.25 deg apart, 17 samples', () => {
    const r = lookAllowance(1, CTX).pitch, s = repitchSamplePitches(-12, r);
    expect(s.length).toBe(17);
    expect(s[0]).toBeCloseTo(-12 - r, 9);
    expect(s[8]).toBeCloseTo(-12, 9);
    expect(s[16]).toBeCloseTo(-12 + r, 9);
    for (let i = 1; i < s.length; i++) expect(s[i]! - s[i - 1]!).toBeLessThanOrEqual(REPITCH_SAMPLE_STEP_DEG_ADAPTATION + 1e-9);
  });
  it('past 7.75 deg of reach (a command covering 5+ ticks) the cap binds: 63 samples, wider apart -- the named residual', () => {
    const s = repitchSamplePitches(0, 10);
    expect(s.length).toBe(63);
    expect(s.length).toBeLessThanOrEqual(REPITCH_SAMPLES_MAX_ADAPTATION);
    expect(s[1]! - s[0]!).toBeGreaterThan(REPITCH_SAMPLE_STEP_DEG_ADAPTATION);
    expect(s[0]).toBeCloseTo(-10, 9);
    expect(s[62]).toBeCloseTo(10, 9);
  });
});

describe('LATER 1808, the controller\'s R55 condition C3: the check refuses no honest switch against a thin bar, lagging seats included', () => {
  // R55 (2026-11-29): product track on condition C3 -- a test shows the bound refuses no honest input. An honest switch
  // whose camera met a thin bar is laid as the player named it, so the look -- and a round fired along it -- is the
  // player's own, at one tick and with the room's covered ticks of a dropped backlog (`LookGate.cover`) up to 15 more.
  // The bar is 0.2 u (met over ~0.4 deg of pitch): under the old 63-sample cap a 13-tick reach sampled 0.73 apart and
  // could miss it.
  const BAR = barRoom(15.5, 0.2), PLAIN = barRoom(-50, 0.01);
  const barExpect = { at: (p: number) => expectRepitchFrom(frame(p), true, BAR, 'STONE', 550) };
  const window: number[] = [];
  for (let p = -13; p <= -10; p += 0.01) {
    if (Math.abs(barExpect.at(p).pitch - expectRepitchFrom(frame(p), true, PLAIN, 'STONE', 550).pitch) > 0.5) window.push(p);
  }
  const camera = window[Math.floor(window.length / 2)]!;
  it('the bar is met over a narrow window of pitch (under half a degree)', () => {
    expect(window.length).toBeGreaterThan(0);
    expect(window[window.length - 1]! - window[0]!).toBeLessThan(0.5);
  });
  it.each([[0], [3], [7], [11], [15]] as const)('covered %s ticks: an honest switch against the bar is laid as named, nothing counted', (covered) => {
    const g = settledAt(-12.0);
    g.cover(covered);
    const claim = barExpect.at(camera).pitch;
    const looked = g.step({ yaw: 0, pitch: -12.0 }, { yaw: 0, pitch: claim, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS, barExpect);
    expect(g.repitchRefusal).toBeNull();
    expect(looked.pitch).toBeCloseTo(claim, 6);
  });
});
