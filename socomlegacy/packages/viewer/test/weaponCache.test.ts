import { describe, expect, it } from 'vitest';
import { rotate, twistPoint, yawBody, type Vec3 } from '../src/aimTwist';
import { CAM_FAR, localCamera, toWorld } from '../src/cameraRig';
import {
  seedWeaponCache, stepWeaponCache, WEAPON_CACHE_CAST_REACH_PLACEHOLDER, WEAPON_CACHE_CONTROLLER_READING,
  WEAPON_CACHE_LOOK_LINE_PLACEHOLDER, WEAPON_CACHE_LOOK_ROOT_READING, WEAPON_CACHE_OBSTRUCTION_PLACEHOLDER,
  WEAPON_CACHE_POSE_FRAME_READING, WEAPON_CACHE_TWIST_YAW_READING, type WeaponCacheInput, type WeaponCacheState,
} from '../src/weaponCache';
import { fromWorldAxes, toWorldAxes, twistPivots, weaponPoints, weaponPointsBody } from '../src/weaponPoints';

/**
 * LATER 1578: the weapon points' cache (research 391 s11.4, s13, s14), composed once a game frame from the pose table
 * and gait (`./weaponPoints`), the aim twist (`./aimTwist`, PitchAnim `r0004:0x005b2790`) and a cast along the look
 * (`./cameraRig` `localCamera`). No disc. The world is the small analytic `caster` below: a flat floor at y 0 (its
 * normal (0, 1, 0)), and vertical walls of a given height, each a plane entered from its front; the nearest hit wins.
 *
 * Expectations are computed here from the inputs (the twist's direction, the table's rows, the logged words), never
 * from the module, but for cases 4 and 5: there a band is pinned around what the function gave when this was written,
 * and the departure from the console's words is printed (console.log) for the record; nothing is fitted.
 */

interface Wall { at: Vec3; n: Vec3; height: number }

const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const add = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! + b[0]!, a[1]! + b[1]!, a[2]! + b[2]!];
const scale = (a: readonly number[], k: number): Vec3 => [a[0]! * k, a[1]! * k, a[2]! * k];
const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const len = (a: readonly number[]): number => Math.hypot(a[0]!, a[1]!, a[2]!);
const unit = (a: readonly number[]): Vec3 => scale(a, 1 / len(a));
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const fmt = (a: readonly number[], k = 3): string => `(${a.map((x) => x.toFixed(k)).join(', ')})`;

/**
 * The test's world: the floor y = 0 and the walls; the first hit of the segment, or null. `ledge` (case 4's printed
 * diagnostic only): the floor stops at that wall's plane, nothing beyond it.
 */
function caster(walls: readonly Wall[], ledge: Wall | null = null): WeaponCacheInput['cast'] {
  return (from, to) => {
    const d = sub(to, from);
    let best: { t: number; point: Vec3; normal: Vec3 } | null = null;
    const take = (t: number, normal: Vec3): void => {
      if (t >= 0 && t <= 1 && (!best || t < best.t)) best = { t, point: add(from, scale(d, t)), normal };
    };
    if (from[1] > 0 && to[1] < 0) {
      const t = from[1] / (from[1] - to[1]);
      if (!ledge || dot(ledge.n, sub(add(from, scale(d, t)), ledge.at)) >= 0) take(t, [0, 1, 0]);
    }
    for (const w of walls) {
      const sa = dot(w.n, sub(from, w.at)), sb = dot(w.n, sub(to, w.at));
      if (!(sa > 0 && sb < 0)) continue;
      const t = sa / (sa - sb), y = from[1] + d[1] * t;
      if (y >= 0 && y <= w.height) take(t, w.n);
    }
    const b = best as { t: number; point: Vec3; normal: Vec3 } | null;
    return b ? { point: b.point, normal: b.normal } : null;
  };
}

function input(over: Partial<WeaponCacheInput> = {}): WeaponCacheInput {
  return {
    wallCos: Math.cos((50 * Math.PI) / 180), feet: [0, 0, 0], yawDeg: 0, pitchDeg: 0, posture: 'stand', stanceWord: 0, weight: 1, hand: 'rifle', model: 'm4Acarbine',
    launcherSet: false, pitchAllowed: true, gait: null, cast: caster([]), ...over,
  };
}

function change(a: WeaponCacheState, b: WeaponCacheState): number {
  return Math.max(len(sub(a.aim, b.aim)), len(sub(a.fire, b.fire)), len(sub(a.target, b.target)), len(sub(a.last, b.last)));
}

/** Steps with the same input until the state stops moving (1e-10 u); the rules of every step, in order. */
function settle(s0: WeaponCacheState, i: WeaponCacheInput, most = 400): { s: WeaponCacheState; rules: string[] } {
  let s = s0;
  const rules: string[] = [];
  for (let k = 0; k < most; k++) {
    const n = stepWeaponCache(s, i)!;
    rules.push(n.rule);
    const moved = change(s, n);
    s = n;
    if (moved < 1e-10 && k > 2) return { s, rules };
  }
  throw new Error(`no fixed point in ${most} steps: ${rules.slice(-6).join(' ')}`);
}

function close(a: readonly number[], b: readonly number[], tol: number): void {
  expect(len(sub(a, b))).toBeLessThanOrEqual(tol);
}

/** The look's far end and its start, as the port's camera places them (`./cameraRig`), for the expectations. */
function lookLine(i: WeaponCacheInput, rootY: number): { from: Vec3; far: Vec3 } {
  const l = localCamera(rootY, i.pitchDeg, 0);
  const from = toWorld(i.feet, i.yawDeg, l.target);
  return { from, far: toWorld(i.feet, i.yawDeg, add(l.target, scale(l.ahead, CAM_FAR))) };
}

/** A barrel's pitch in the body frame, degrees (up +): the line from the aimpoint to the firepoint. */
function barrelPitch(s: WeaponCacheState): number {
  const u = fromWorldAxes(s.yawDeg, sub(s.fire, s.aim));
  return (Math.atan2(u[1], -u[2]) * 180) / Math.PI;
}

describe('1. open ground: the cache follows the look (research 391 s14.2 3., s14.6 "in the open")', () => {
  // PitchAnim's direction is the unit vector to T from the aimpoint (the feet + the cached `+0x14a0`), turned into the
  // body frame (D4:L506431-506442); with no face within 30 u of P the rule is 'far' and T is the camera's (D4:L506367).
  const feet: Vec3 = [100, 0, -50], yawDeg = 30;
  for (const pitchDeg of [0, 20, -20]) {
    it(`the look ${pitchDeg}: 'far', twisted toward T from the aimpoint, and settles to a fixed point`, () => {
      const i = input({ feet, yawDeg, pitchDeg });
      const seed = seedWeaponCache(i)!;
      const s1 = stepWeaponCache(seed, i)!;
      const s2 = stepWeaponCache(s1, i)!;
      expect(s1.rule).toBe('far');
      expect(s2.rule).toBe('far');
      const { s, rules } = settle(s2, i);
      expect(new Set(rules)).toEqual(new Set(['far']));
      // T is the cast's: the far end level and up, the floor looking down.
      const root = twistPivots('rifle', 'stand', 1).root[1];
      const line = lookLine(i, root);
      if (pitchDeg >= 0) { close(s.target, line.far, 1e-9); expect(s.normal).toBeNull(); }
      else { expect(s.target[1]).toBeCloseTo(0, 9); expect(s.normal).toEqual([0, 1, 0]); }
      expect(s.last).toEqual(s.target);                                   // no write: +0x1494 is the camera's T
      // The direction: to T from the aimpoint, in the body frame; the turn W sin(theta) shared 0.2 / 0.8 about the pose's
      // pivots (research 391 s14.4) -- computed here from the settled state's own words.
      const { bodyQuat } = yawBody(yawDeg);
      const dir = unit(rotate([-bodyQuat[0], -bodyQuat[1], -bodyQuat[2], bodyQuat[3]], sub(s.target, add(s.feet, s.aim))));
      const n = cross([0, 0, -1], dir), sin = len(n);
      const t = { axis: scale(n, 1 / sin), lo: 2 * 0.1 * sin, hi: 2 * 0.4 * sin };
      const body = weaponPointsBody('rifle', 'stand', 1, 'm4Acarbine')!;
      const piv = twistPivots('rifle', 'stand', 1);
      const pivots = { lo: piv.spinelo, hi: piv.spinehi };
      close(s.aim, toWorldAxes(yawDeg, twistPoint(body.aim!, pivots, t)), 1e-6);
      close(s.fire, toWorldAxes(yawDeg, twistPoint(body.fire!, pivots, t)), 1e-6);
      // A fixed point: the same inputs step it to itself.
      expect(change(stepWeaponCache(s, i)!, s)).toBeLessThan(1e-9);
      // The second step moves the cache by the parallax of the aimpoint the first step turned (printed; small).
      console.log(`case 1 look ${pitchDeg}: step 1 -> 2 moved ${change(s1, s2).toFixed(4)} u; settled in ${rules.length + 2} steps; barrel ${barrelPitch(s).toFixed(2)} deg`);
      expect(change(s1, s2)).toBeLessThan(0.1);
    });
  }
  it('the barrel follows the look: down at -20, up at +20, the untwisted row between', () => {
    const at = (pitchDeg: number): number => {
      const i = input({ feet, yawDeg, pitchDeg });
      return barrelPitch(settle(seedWeaponCache(i)!, i).s);
    };
    const down = at(-20), level = at(0), up = at(20);
    expect(down).toBeLessThan(level - 10);
    expect(up).toBeGreaterThan(level + 10);
  });
});

describe('2. prone, and weight 0: no twist (D4:L506312, D4:L506317)', () => {
  it('prone: the table\'s untwisted prone row turned by the yaw; at yaw 180 the M4A1 is PC 2\'s logged words', () => {
    // PRONE-WALL (r0004 on PCSX2, PC 2, 2026-11-25; research 391 s11.3, s13.4): `+0x14a0` (-1.69, 2.73, 5.98),
    // `+0x14b0` (-1.64, 2.82, 13.98) at the heading 180, the rifle up.
    const i = input({ posture: 'prone', stanceWord: 2, yawDeg: 180, feet: [5, 0, 7], pitchDeg: -10 });
    const seed = seedWeaponCache(i)!;
    const s = stepWeaponCache(seed, i)!;
    const table = weaponPoints('rifle', 'prone', 1, 'm4Acarbine', 180)!;
    close(s.aim, table.aim!, 1e-12);
    close(s.fire, table.fire!, 1e-12);
    for (let k = 0; k < 3; k++) {
      expect(Math.abs(s.aim[k]! - [-1.69, 2.73, 5.98][k]!)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(s.fire[k]! - [-1.64, 2.82, 13.98][k]!)).toBeLessThanOrEqual(0.01);
    }
    expect(s.rule).toBe('not-run');
    expect(s.last).toEqual(seed.target);                                 // nothing written: +0x1494 is the camera's T
  });
  it('weight 0, standing: the table\'s lowered row turned by the yaw', () => {
    const i = input({ weight: 0, yawDeg: 63, pitchDeg: 25 });
    const s = stepWeaponCache(seedWeaponCache(i)!, i)!;
    const table = weaponPoints('rifle', 'stand', 0, 'm4Acarbine', 63)!;
    close(s.aim, table.aim!, 1e-12);
    close(s.fire, table.fire!, 1e-12);
    expect(s.rule).toBe('not-run');
  });
});

/** A body at yaw 180 (facing +z) with a wall square ahead on the plane z = `z`, normal (0, 0, -1). */
function wallAhead(z: number, height: number): Wall { return { at: [0, 0, z], n: [0, 0, -1], height }; }

/**
 * A body parked 100 u from a tall wall with the look level, settled; then set `d` u from it (the rig's set-feet, PC 2's
 * leg (e); research 391 s11.3) and settled again. Returns both, and the rules from the set-feet on.
 */
function parkThenSet(d: number, over: Partial<WeaponCacheInput> = {}): { parked: WeaponCacheState; first: WeaponCacheState; set: WeaponCacheState; rules: string[] } {
  const cast = caster([wallAhead(100, 60)]);
  const park = input({ yawDeg: 180, feet: [0, 0, 0], cast, ...over });
  const parked = settle(seedWeaponCache(park)!, park).s;
  const at = { ...park, feet: [0, 0, 100 - d] as Vec3 };
  const first = stepWeaponCache(parked, at)!;
  const { s, rules } = settle(first, at);
  return { parked, first, set: s, rules: [first.rule, ...rules] };
}

describe('3. a tall wall square ahead: by the wall every look gives the same points (research 391 s14.6 stations)', () => {
  // s14.6: at the rest the wall rule fires every frame at every station whose T lies within 30 u of P; the frame the
  // regime is entered makes A (feet + root + facing x 1.06 x the firepoint's reach, 0x5b2cfc), and each frame after
  // keeps it (0x5b2c34) -- so the cached points do not move with the look. In the open, they do.
  const looks = [-40, -20, 0, 20, 40];
  it('entered from a level park: the lag frame, then wall-ahead, then the wall rule holds', () => {
    const { rules } = parkThenSet(6);
    expect(rules[0]).toBe('far');                                        // the frame's twist still reads the parked T
    expect(rules[1]).toBe('wall-ahead');
    for (const r of rules.slice(2)) expect(['wall-last', 'wall-ahead']).toContain(r);
    console.log(`case 3 entry rules: ${rules.slice(0, 6).join(' ')} ... ${rules.at(-1)} (${rules.length} steps)`);
  });
  it('at the rest the law gives, every look from -40 to +40 settles to the same cached points', () => {
    const { set } = parkThenSet(6);
    const n: Vec3 = [0, 0, -1];
    const c = -dot(n, unit(sub(set.fire, set.aim)));
    const rest = dot(set.fire, [0, 0, 1]) + 0.3 * c;                    // research 391 s11.3: d = F + 0.3 c
    const cast = caster([wallAhead(100, 60)]);
    const atRest = input({ yawDeg: 180, feet: [0, 0, 100 - rest], cast });
    const held = settle(set, atRest).s;
    const out: string[] = [];
    for (const pitchDeg of looks) {
      const i = { ...atRest, pitchDeg };
      const { s, rules } = settle(held, i);
      for (const r of rules) expect(['wall-last', 'wall-ahead']).toContain(r);
      expect(s.normal).toEqual(n);                                       // T on the wall at every station
      close(s.aim, held.aim, 1e-6);
      close(s.fire, held.fire, 1e-6);
      out.push(`${pitchDeg}: ${rules.at(-1)}`);
    }
    console.log(`case 3 rest d ${rest.toFixed(3)}: fire ${fmt(held.fire)}, aim ${fmt(held.aim)}, barrel ${barrelPitch(held).toFixed(2)} deg; ${out.join(', ')}`);
  });
  it('in the open (no face), the same looks move the cached points', () => {
    const fires: number[] = [];
    for (const pitchDeg of looks) {
      const i = input({ yawDeg: 180, pitchDeg });
      const { s } = settle(seedWeaponCache(i)!, i);
      fires.push(s.fire[1]);
    }
    for (let k = 1; k < fires.length; k++) expect(fires[k]!).toBeGreaterThan(fires[k - 1]! + 0.5);
    console.log(`case 3 open: firepoint heights ${fmt(fires)} at ${looks.join(', ')}`);
  });
});

describe('4. the captured means: PC 1, M51\'s low guardwall, the M4A1 SD (research 391 s11.8, s13.8)', () => {
  // Readings of a capture of the original (r0004 on PCSX2, PC 1, 2026-12-14; unscored; one machine): the hold's mean
  // `+0x14a0` / `+0x14b0` (world axes, from the feet) per leg. The guardwall: its top 14.83 u over the feet, its plane's
  // normal (0.983, 0, -0.184); the heading INFERRED from the walk's velocity (-60.80, 0, 13.57). Nothing is fitted: the
  // band is around what the function gives, and the residual is printed for the report.
  const v: Vec3 = [-60.8, 0, 13.57];
  const yawDeg = (Math.atan2(-v[0], -v[2]) * 180) / Math.PI;            // the port's forward is (-sin, 0, -cos)
  const nRaw: Vec3 = [0.983, 0, -0.184], n = unit(nRaw);
  const rows = [
    { leg: 'full stick, look -9.2', gait: { stick: 1, phase: null }, pitch: -9.2, d: 13.79, aim: [-6.144, 14.013, 0.014], fire: [-13.748, 12.320, 1.829], R: 14.14 },
    { leg: 'half stick, look -9.2', gait: { stick: 0.376, phase: null }, pitch: -9.2, d: 12.76, aim: [-5.039, 14.590, -0.936], fire: [-12.692, 13.334, 1.021], R: 12.96 },
    { leg: 'full stick, look +20.3', gait: { stick: 1, phase: null }, pitch: 20.3, d: 12.01, aim: [-4.559, 16.308, -0.346], fire: [-12.015, 18.599, 1.426], R: 12.36 },
    { leg: 'full stick, look -20.5', gait: { stick: 1, phase: null }, pitch: -20.5, d: 13.62, aim: [-5.806, 14.759, 0.339], fire: [-13.396, 14.223, 2.802], R: 13.98 },
    { leg: 'still, look -9.2', gait: null, pitch: -9.2, d: 16.08, aim: [-8.102, 14.591, -0.025], fire: [-15.729, 13.237, 1.971], R: 16.12 },
  ] as const;
  /** The push law's rest (research 391 s11.3, s11.8): the firepoint along the wall's inward direction + 0.3 c. */
  const restOf = (aim: readonly number[], fire: readonly number[]): number => {
    const c = -dot(n, unit(sub(fire, aim)));
    return dot(fire, scale(n, -1)) + 0.3 * c;
  };
  /**
   * What the function gave at this test's writing (2026-12-15), pinned with a band of 0.01 u: the residuals' lengths
   * (aim, fire) and R. Not the console's: a departure from the logged means is printed, not fitted.
   */
  const PINNED: Record<string, { aim: number; fire: number; R: number }> = {
    'full stick, look -9.2': { aim: 0.190, fire: 0.448, R: 14.128 },
    'half stick, look -9.2': { aim: 0.168, fire: 0.422, R: 12.916 },
    'full stick, look +20.3': { aim: 0.007, fire: 0.010, R: 12.359 },
    'full stick, look -20.5': { aim: 1.420, fire: 3.382, R: 14.109 },
    'still, look -9.2': { aim: 0.204, fire: 0.497, R: 16.115 },
  };
  it('the heading the velocity gives is 102.58 degrees', () => {
    expect(yawDeg).toBeCloseTo(102.58, 2);
  });
  for (const row of rows) {
    it(`${row.leg}, d ${row.d}: the fixed point beside the logged means`, () => {
      const feet: Vec3 = [0, 0, 0];
      const wall: Wall = { at: sub(feet, scale(n, row.d)), n, height: 14.83 };
      const i = input({ feet, yawDeg, pitchDeg: row.pitch, model: 'm4Acarbine_sd', gait: row.gait, cast: caster([wall]) });
      const { s, rules } = settle(seedWeaponCache(i)!, i);
      const ra = sub(s.aim, row.aim), rf = sub(s.fire, row.fire);
      const R = restOf(s.aim, s.fire), Rlog = restOf(row.aim, row.fire);
      console.log(`case 4 ${row.leg}, d ${row.d}: rule ${rules.at(-1)}; T ${fmt(sub(s.target, feet))} normal ${s.normal ? fmt(s.normal) : 'null'}\n` +
        `  aim  ${fmt(s.aim)} - logged ${fmt(row.aim)} = ${fmt(ra)}, |${len(ra).toFixed(3)}|\n` +
        `  fire ${fmt(s.fire)} - logged ${fmt(row.fire)} = ${fmt(rf)}, |${len(rf).toFixed(3)}|\n` +
        `  R ours ${R.toFixed(3)}; R logged points ${Rlog.toFixed(3)} (the brief's ${row.R}); barrel ${barrelPitch(s).toFixed(2)} deg`);
      expect(Rlog).toBeCloseTo(row.R, 1);
      const p = PINNED[row.leg]!;
      expect(Math.abs(len(ra) - p.aim)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(len(rf) - p.fire)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(R - p.R)).toBeLessThanOrEqual(0.01);
      // A diagnostic of the TEST's world, not asserted: the same body with the floor ending at the wall's plane (a
      // ledge -- what lies beyond M51's guardwall is not in the brief), so a look passing over the wall finds no floor.
      const j = { ...i, cast: caster([wall], wall) };
      const g = settle(seedWeaponCache(j)!, j);
      const ga = sub(g.s.aim, row.aim), gf = sub(g.s.fire, row.fire);
      console.log(`  diagnostic, the floor ending at the wall: rule ${g.rules.at(-1)}; T ${fmt(sub(g.s.target, feet), 1)}; aim res ${fmt(ga)} |${len(ga).toFixed(3)}|, fire res ${fmt(gf)} |${len(gf).toFixed(3)}|; R ${restOf(g.s.aim, g.s.fire).toFixed(3)}`);
    });
  }
});

describe('5. PC 2\'s tall wall: the plain M4A1, still, yaw 180 (research 391 s11.3, L1578-SNAP-TICKS)', () => {
  // Parked level 100 u out, then set 6 u from a 60 u wall on z = +D: the frame's twist reads the frame before's T, so the
  // first step's cache is still the parked one (the lag; D4:L456595 caches after the twist that read `+0x1464` of the
  // frame before). The logged rest: the firepoint 13.72 to 13.80 ahead, c 0.874 (a capture of r0004, PC 2, 2026-11-25;
  // unscored). Band around what the function gives; printed beside the logged.
  it('the lag frame, then the settled firepoint\'s forward part and c', () => {
    const { parked, first, set, rules } = parkThenSet(6);
    close(first.aim, parked.aim, 1e-9);
    close(first.fire, parked.fire, 1e-9);
    const forward = set.fire[2];
    const c = unit(sub(set.fire, set.aim))[2];
    const pf = parked.fire[2], pc = unit(sub(parked.fire, parked.aim))[2];
    console.log(`case 5: parked fire ${fmt(parked.fire)} forward ${pf.toFixed(3)} c ${pc.toFixed(3)}; settled (${rules.at(-1)}) fire ${fmt(set.fire)} aim ${fmt(set.aim)}\n` +
      `  settled forward ${forward.toFixed(3)} (logged 13.72 to 13.80), c ${c.toFixed(3)} (logged 0.874); rest F + 0.3c ${(forward + 0.3 * c).toFixed(3)} (logged rest 14.06)`);
    // What the function gave at this test's writing (2026-12-15), pinned: the forward part 13.789, c 0.902.
    expect(Math.abs(forward - 13.789)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(c - 0.902)).toBeLessThanOrEqual(0.002);
    expect(rules.at(-1)).toBe('wall-last');
  });
});

describe('6. plain data', () => {
  it('structuredClone(state) steps to the same next state', () => {
    const { set } = parkThenSet(6);
    const i = input({ yawDeg: 180, feet: [0, 0, 94], pitchDeg: 12, cast: caster([wallAhead(100, 60)]) });
    const copy = structuredClone(set);
    expect(copy).toEqual(set);
    expect(stepWeaponCache(copy, i)).toEqual(stepWeaponCache(set, i));
    expect(JSON.parse(JSON.stringify(set))).toEqual(set);
  });
});

describe('7. the surface and its named stand-ins', () => {
  it('null where the model has no firepoint (the RPG-7) or the table has no such model', () => {
    const i = input({ model: 'RPG7' });
    expect(seedWeaponCache(i)).toBeNull();
    const ok = seedWeaponCache(input())!;
    expect(stepWeaponCache(ok, i)).toBeNull();
    expect(seedWeaponCache(input({ model: 'no-such-model' }))).toBeNull();
  });
  it('the constants', () => {
    expect(WEAPON_CACHE_CAST_REACH_PLACEHOLDER).toBe(CAM_FAR);           // FUN_00297410's far point along the look
    expect(WEAPON_CACHE_LOOK_LINE_PLACEHOLDER).toBe('look-target');
    expect(WEAPON_CACHE_OBSTRUCTION_PLACEHOLDER).toBe('not-built');
    expect(WEAPON_CACHE_TWIST_YAW_READING).toBe('frame-before');
    expect(WEAPON_CACHE_LOOK_ROOT_READING).toBe('posed');
    expect(WEAPON_CACHE_POSE_FRAME_READING).toBe('frame-end');
    expect({ ...WEAPON_CACHE_CONTROLLER_READING }).toEqual({ local: true, slot30: false, slot34: false });
  });
});
