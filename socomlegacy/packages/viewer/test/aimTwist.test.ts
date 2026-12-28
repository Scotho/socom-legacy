import { describe, expect, it } from 'vitest';
import {
  AIM_TWIST_READING, aimTarget, aimTwist, pitchAnim, rotate, spineTurn, twistPoint, yawBody,
  type AimTargetInput, type PitchAnimInput, type Quat, type Vec3,
} from '../src/aimTwist';

/**
 * LATER 1578, piece A: the aim's twist, r0004's PitchAnim `r0004:0x005b2790` (D4:L506208-506525; r0001 `FUN_005aca70`),
 * as a pure function (research 391 section 14). Every expectation below is computed by hand (or by the formula written
 * out here, independent of the module: the chain test composes quaternions as `FUN_00287d60` does), never by the module.
 *
 * The fixture is a body at feet (100, 0, 200) facing -z (yaw 0: the model's forward (0, 0, -1), D4:L506466 reads it at
 * 0x4220c0). Its cached firepoint and aimpoint offsets are the console's parked words of SNAP-TICKS f0 (firepoint
 * (1.24, 14.64, 13.45), aimpoint (1.77, 15.22, 5.48), logged facing +z) turned to face -z; the skeleton root's height
 * 12.8 is PC 2's parked point (pilot/walls/L1578-PREDICTIONS-seat-walls.md); the root's x and z (0.5, -0.25) are made up
 * so the tests see that the gate's P takes the root's y alone and the straight-ahead point the whole vector.
 */

const f32 = (bits: number): number => { const d = new DataView(new ArrayBuffer(4)); d.setUint32(0, bits); return d.getFloat32(0); };
const FEET: Vec3 = [100, 0, 200];
const ROOT: Vec3 = [0.5, 12.8, -0.25];
const FIRE: Vec3 = [-1.24, 14.64, -13.45];
const AIM: Vec3 = [-1.77, 15.22, -5.48];
const AP: Vec3 = [98.23, 15.22, 194.52];                   // FEET + AIM
const BACK: Vec3 = [0, 0, 1];
const ID: Quat = [0, 0, 0, 1];
const WALL: Vec3 = [0, 0, 1];
const FLOOR: Vec3 = [0, 1, 0];
/** 1.06 x the firepoint's reach along the facing (13.45), 1.06 as the f32 word 0x3f87ae14 (D4:L506386). */
const REACH = 13.45 * f32(0x3f87ae14);

/** The slope cosine the game runs with (cos 50 degrees, 0.6427876: research 391 section 8.1), as `../src/mover` hands it. */
const SLOPE = Math.cos((50 * Math.PI) / 180);

function target(over: Partial<AimTargetInput> = {}): AimTargetInput {
  return { wallCos: SLOPE, target: [100, 21, 184], last: [100, 20, 180], normal: WALL, feet: FEET, bodyBack: BACK, root: ROOT, fireOffset: FIRE, ...over };
}

function input(over: Partial<PitchAnimInput> = {}): PitchAnimInput {
  return {
    stanceWord: 0, weight: 1, launcherSet: false, controller: { local: true, slot30: false, slot34: false }, aimValid: true,
    goal: [0, 0.6, -0.8], aimOrigin: AP, firepointNode: true, bodyQuat: ID, ...target(), ...over,
  };
}

const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const UP30: Vec3 = [0, 5, -8.660254037844386];             // 10 u along 30 degrees up from the forward
function close(a: readonly number[], b: readonly number[], digits = 9): void {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(a[i]!).toBeCloseTo(b[i]!, digits);
}

describe('the readings are the original\'s words (r0004 image beside the export)', () => {
  it('900, 1.0, 1.06, 0.7, the wall word, the two shares, prone 2 and the model\'s forward', () => {
    expect(AIM_TWIST_READING.near).toBe(900);                    // 0x44610000, D4:L506367
    expect(AIM_TWIST_READING.ahead).toBe(1);                     // D4:L506368
    expect(AIM_TWIST_READING.reach).toBe(f32(0x3f87ae14));       // 1.06, D4:L506386
    expect(AIM_TWIST_READING.behind).toBe(f32(0x3f333333));      // 0.7, D4:L506418
    // The wall word is NOT a reading of this file's: it is the caller's, the slope the game RUNS with (the word at r4
    // 0x44f5f8 is the dynamics table's; its start-up 0x3f248d3b, 0.6427800, is not what PitchAnim reads at run time).
    expect('wallCos' in AIM_TWIST_READING).toBe(false);
    expect(AIM_TWIST_READING.shareLo).toBe(f32(0x3dcccccd));     // 0.1, D4:L506491
    expect(AIM_TWIST_READING.shareHi).toBe(f32(0x3ecccccd));     // 0.4, D4:L506512
    expect(AIM_TWIST_READING.prone).toBe(2);                     // D4:L506312; +0x174's codes, research 211
    expect([...AIM_TWIST_READING.forward]).toEqual([0, 0, -1]);  // 0x4220c0: 00000000 00000000 bf800000
  });
});

describe('the target\'s replacements (D4:L506352-506427): only for a near point ahead of the body', () => {
  it('a point 30 u or more from P is kept (|P - T|^2 < 900, strict: D4:L506367)', () => {
    const r = aimTarget(target({ target: [100, 41.3, 190] }));   // 10 ahead on a wall, 28.5 over P: |d|^2 912.25
    expect(r.rule).toBe('far');
    expect(r.point).toEqual([100, 41.3, 190]);
    expect(r.write).toBeNull();
    expect(aimTarget(target({ target: [100, 12.8, 170] })).rule).toBe('far');   // exactly 30: 900 is not under 900
  });

  it('a point not more than 1 ahead of P along the facing is kept (D4:L506368)', () => {
    const r = aimTarget(target({ target: [100, 12.8, 199] }));   // f = 1 exactly
    expect(r.rule).toBe('not-ahead');
    expect(r.ahead).toBe(1);
    expect(r.write).toBeNull();
  });

  it('P is the feet raised by the root\'s y alone: f is measured from (100, 12.8, 200), not from the root\'s x and z', () => {
    expect(aimTarget(target({ target: [100, 21, 187] })).ahead).toBe(13);
  });

  it('no normal (bit 1 of +0x105f clear): kept, whatever its distance (D4:L506377-506379)', () => {
    const r = aimTarget(target({ target: [100, 21, 187], normal: null }));
    expect(r.rule).toBe('no-normal');
    expect(r.point).toEqual([100, 21, 187]);
    expect(r.write).toBeNull();
  });
});

describe('the wall rule\'s three stages (n.y under 0.64278: D4:L506379-506413)', () => {
  it('stage 1, kept: the point no nearer than 1.06 x the firepoint\'s reach', () => {
    const r = aimTarget(target({ target: [100, 21, 184] }));     // 16 ahead; reach 14.257
    expect(r.rule).toBe('wall-kept');
    expect(r.point).toEqual([100, 21, 184]);
    expect(r.write).toBeNull();
    expect(r.clearsRaiseBit).toBe(false);
    expect(r.reach!).toBeCloseTo(14.257, 5);
  });

  it('stage 2, last frame\'s point: nearer than the reach, and last frame\'s point is not (D4:L506388-506394)', () => {
    const r = aimTarget(target({ target: [100, 21, 187], last: [100, 20, 180] }));   // 13 ahead; last 20 ahead
    expect(r.rule).toBe('wall-last');
    expect(r.point).toEqual([100, 20, 180]);
    expect(r.write).toEqual([100, 20, 180]);                       // written back to +0x1464
    expect(r.clearsRaiseBit).toBe(false);
  });

  it('stage 3, straight ahead: last frame\'s point is near too -- feet + the root\'s whole vector + facing x reach, +0x258 bit 0 cleared (D4:L506395-506412)', () => {
    const r = aimTarget(target({ target: [100, 21, 187], last: [100, 21, 187] }));
    expect(r.rule).toBe('wall-ahead');
    close(r.point, [100.5, 12.8, 200 - 0.25 - REACH]);            // (100.5, 12.8, 185.493)
    close(r.write!, r.point);
    expect(r.clearsRaiseBit).toBe(true);
  });

  it('the reach is 1.06 x the cached firepoint offset along the facing (-row +0x20), not the firepoint\'s height or side', () => {
    const r = aimTarget(target({ target: [100, 21, 187], last: [100, 21, 187], fireOffset: [-9, 99, -13.45] }));
    expect(r.reach!).toBeCloseTo(REACH, 9);
  });

  it('the wall word is strict: n.y equal to it is the floor rule, just under it the wall rule', () => {
    const on = aimTarget(target({ target: [100, 21, 187], normal: [0, SLOPE, 0.7] }));
    expect(on.rule).toBe('floor-kept');                            // T 0.45 past the muzzle: under 0.7
    const under = aimTarget(target({ target: [100, 21, 187], normal: [0, SLOPE - 1e-7, 0.7] }));
    expect(under.rule).toBe('wall-last');
    // Codex on C112, finding 3: between the table's start-up word and the running value, a wall.
    const between = aimTarget(target({ target: [100, 21, 187], normal: [0, (f32(0x3f248d3b) + SLOPE) / 2, 0.7] }));
    expect(between.rule).toBe('wall-last');
  });
});

describe('the floor rule (n.y at or over the word: D4:L506416-506426)', () => {
  it('a floor point ahead of the muzzle is kept', () => {
    const r = aimTarget(target({ target: [100, 0, 175], normal: FLOOR }));     // 25 ahead; muzzle 13.45 ahead
    expect(r.rule).toBe('floor-kept');
    expect(r.write).toBeNull();
  });

  it('a floor point more than 0.7 behind the muzzle along the facing takes last frame\'s point; no bit cleared', () => {
    const r = aimTarget(target({ target: [100, 0, 188], normal: FLOOR, last: [100, 1, 170] }));   // 1.45 behind it
    expect(r.rule).toBe('floor-last');
    expect(r.point).toEqual([100, 1, 170]);
    expect(r.write).toEqual([100, 1, 170]);
    expect(r.clearsRaiseBit).toBe(false);
  });
});

describe('the gates (D4:L506312-506317)', () => {
  it('prone (+0x174 = 2): no twist, nothing written', () => {
    const r = pitchAnim(input({ stanceWord: 2, target: [100, 21, 187], last: [100, 21, 187] }));
    expect(r.gate).toBe('prone');
    expect(r.lo).toBe(0);
    expect(r.hi).toBe(0);
    expect(r.write).toBeNull();
  });

  it('the eased weight at 0: no twist; the launcher anim set forces it to 1 (DAT_00450798, D4:L538264)', () => {
    expect(pitchAnim(input({ weight: 0 })).gate).toBe('no-weight');
    const r = pitchAnim(input({ weight: 0, launcherSet: true }));
    expect(r.gate).toBe('twist');
    expect(r.weight).toBe(1);
  });

  it('the weight scales both turns: W = 0.5 at 30 degrees up gives 0.05 and 0.2 rad', () => {
    const r = pitchAnim(input({ weight: 0.5, target: plus(AP, UP30), normal: null }));
    expect(r.rule).toBe('no-normal');
    expect(r.lo).toBeCloseTo(0.05, 7);
    expect(r.hi).toBeCloseTo(0.2, 7);
  });
});

describe('the direction (D4:L506318-506455)', () => {
  it('toward the point from the aimpoint, in the body frame: 30 degrees up gives (0, 0.5, -0.866), axis +x, sin 0.5', () => {
    const r = pitchAnim(input({ target: plus(AP, UP30), normal: null }));
    expect(r.dirFrom).toBe('point');
    close(r.dir, [0, 0.5, -0.8660254037844386]);
    close(r.axis, [1, 0, 0]);
    expect(r.sin).toBeCloseTo(0.5, 9);
    expect(r.lo).toBeCloseTo(0.1, 7);                              // 2 x 0.1 x W x sin
    expect(r.hi).toBeCloseTo(0.4, 7);                              // 2 x 0.4 x W x sin
  });

  it('turned into the body frame by the conjugate of +0x50: a body at yaw 90 aiming up its own facing reads the same', () => {
    const body = yawBody(90);
    close(body.bodyQuat, [0, Math.SQRT1_2, 0, Math.SQRT1_2]);
    close(body.bodyBack, [1, 0, 0]);
    const r = pitchAnim(input({ ...body, target: plus(AP, [-8.660254037844386, 5, 0]), normal: null }));
    close(r.dir, [0, 0.5, -0.8660254037844386]);
  });

  it('a point to the right turns about -y (forward x dir): the forward goes toward it', () => {
    const r = pitchAnim(input({ target: plus(AP, [5, 0, -8.660254037844386]), normal: null }));
    close(r.dir, [0.5, 0, -0.8660254037844386]);
    close(r.axis, [0, -1, 0]);
  });

  it('the replaced point is the one aimed at: stage 3\'s straight-ahead point', () => {
    const r = pitchAnim(input({ target: [100, 21, 187], last: [100, 21, 187] }));
    expect(r.rule).toBe('wall-ahead');
    close(r.dir, [0.2360284276, -0.2516250197, -0.9386029144], 6);
    expect(r.sin).toBeCloseTo(0.3449993756, 6);
    expect(r.lo).toBeCloseTo(0.0689998751, 6);
    expect(r.hi).toBeCloseTo(0.2759995005, 6);
  });

  it('a slot-+0x30 body with the aim bit clear, and a slot-+0x34 body, take the goal vector +0x144c as it is', () => {
    const a = pitchAnim(input({ controller: { local: false, slot30: true, slot34: false }, aimValid: false }));
    expect(a.dirFrom).toBe('goal');
    expect(a.rule).toBe('goal');
    close(a.dir, [0, 0.6, -0.8]);
    expect(a.lo).toBeCloseTo(0.12, 7);
    expect(a.hi).toBeCloseTo(0.48, 7);
    const b = pitchAnim(input({ controller: { local: false, slot30: false, slot34: true } }));
    expect(b.dirFrom).toBe('goal');
    close(b.dir, [0, 0.6, -0.8]);
  });

  it('the goal vector is not normalised: one of length 2 turns by |forward x goal|', () => {
    const r = pitchAnim(input({ controller: { local: false, slot30: false, slot34: true }, goal: [0, 1.2, -1.6] }));
    expect(r.sin).toBeCloseTo(1.2, 9);
    expect(r.lo).toBeCloseTo(0.24, 7);
    expect(r.hi).toBeCloseTo(0.96, 7);
  });

  it('with neither the aimpoint nor its stand-in, the goal vector', () => {
    const r = pitchAnim(input({ aimOrigin: null }));
    expect(r.dirFrom).toBe('goal');
    expect(r.write).toBeNull();
  });

  it('a body that is not local measures to the point with no replacement; behind it, a slot-+0x30 body takes the goal', () => {
    const ahead = pitchAnim(input({ controller: { local: false, slot30: true, slot34: false }, target: [100, 21, 187], last: [100, 21, 187] }));
    expect(ahead.rule).toBe('not-local');
    expect(ahead.write).toBeNull();
    expect(ahead.dirFrom).toBe('point');
    const behind = pitchAnim(input({ controller: { local: false, slot30: true, slot34: false }, target: plus(AP, [0, 0, 10]) }));
    expect(behind.dirFrom).toBe('goal-behind');
    close(behind.dir, [0, 0.6, -0.8]);
  });

  it('the local body keeps a point behind: forward x dir is 0, no turn', () => {
    const r = pitchAnim(input({ target: plus(AP, [0, 0, 10]), normal: null }));
    expect(r.dirFrom).toBe('point');
    close(r.dir, [0, 0, 1]);
    expect(r.lo).toBe(0);
    expect(r.hi).toBe(0);
  });

  it('a local body without the firepoint node (+0x14bc) takes no replacement', () => {
    const r = pitchAnim(input({ firepointNode: false, target: [100, 21, 187], last: [100, 21, 187] }));
    expect(r.rule).toBe('no-firepoint');
    expect(r.write).toBeNull();
  });

  it('a point on the aimpoint: the zero vector stays zero (FUN_003264b0 skips 0) and the turn is none (FUN_00323b50)', () => {
    const r = pitchAnim(input({ target: AP, normal: null }));
    close(r.dir, [0, 0, 0]);
    expect(r.lo).toBe(0);
    expect(r.hi).toBe(0);
  });
});

describe('each spine node\'s turn, in its own frame (D4:L506458-506519)', () => {
  it('a node at the bind, 30 degrees up, share 0.4 at W 1: exp((0.2, 0, 0)) = (sin 0.2, 0, 0, cos 0.2), a turn of 0.4 rad about +x', () => {
    close(spineTurn(ID, [0, 0.5, -0.8660254037844386], 0.4), [0.19866933079506122, 0, 0, 0.9800665778412416]);
  });

  it('a node turned 90 degrees about y takes the axis in its own frame: +z there, +x in the body', () => {
    const q: Quat = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
    close(spineTurn(q, [0, 0.5, -0.8660254037844386], 0.4), [0, 0, 0.19866933079506122, 0.9800665778412416]);
  });
});

describe('the closed form: the sense and the pivots of the turn', () => {
  it('looking up 30 degrees (W 1) raises a firepoint 13 ahead: spinelo turns 0.1 about (0, 10, 0), spinehi 0.4 about the moved (0, 13, 0)', () => {
    // p_hi' = p_lo + R(0.1)(0, 3, 0) = (0, 10 + 3 cos 0.1, 3 sin 0.1); X' = p_hi' + R(0.5)(0, 2, -13), R about +x.
    const r = pitchAnim(input({ target: plus(AP, UP30), normal: null }));
    const x = twistPoint([0, 15, -13], { lo: [0, 10, 0], hi: [0, 13, 0] }, r);
    close(x, [0, 20.9727096215, -10.1502219774], 6);
    // spinehi's own joint takes spinelo's turn alone, and goes back (+z) as the body turns up: (0, 3 cos 0.1, 3 sin 0.1).
    close(twistPoint([0, 13, 0], { lo: [0, 10, 0], hi: [0, 13, 0] }, r), [0, 12.985012495834077, 0.29950024994048446], 7);
  });

  it('is the original\'s arithmetic: a chain with turned joints, each spine node post-multiplied by its turn (local x exp)', () => {
    // A chain as FUN_00287d60 walks it: model = parent's (point carried by Apply(parent q) + its offset), rotation
    // Mul(parent q, rot) -- Hamilton, parent on the left (r0004 0x287e70-0x287e94). spinehi under spinelo by one more node.
    const qmul = (a: Quat, b: Quat): Quat => [
      a[3] * b[0] + b[3] * a[0] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] + b[3] * a[1] + a[2] * b[0] - a[0] * b[2],
      a[3] * b[2] + b[3] * a[2] + a[0] * b[1] - a[1] * b[0],
      a[3] * b[3] - (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]),
    ];
    const rot = (q: Quat, v: Vec3): Vec3 => {                      // q v q*: research 179 s11.8's VU0 decode
      const [x, y, z, w] = q, d = x * v[0] + y * v[1] + z * v[2];
      const c: Vec3 = [y * v[2] - z * v[1], z * v[0] - x * v[2], x * v[1] - y * v[0]];
      return [0, 1, 2].map((i) => v[i]! * (2 * w * w - 1) + 2 * [x, y, z][i]! * d + 2 * w * c[i]!) as unknown as Vec3;
    };
    const axisAngle = (ax: Vec3, a: number): Quat => { const l = Math.hypot(...ax), s = Math.sin(a / 2) / l; return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a / 2)]; };
    type Node = { t: Vec3; q: Quat; parent: number };
    const nodes: Node[] = [
      { t: [0.5, 12.8, -0.25], q: axisAngle([0.2, 1, 0.1], 0.3), parent: -1 },   // root
      { t: [0, 1.5, 0.3], q: axisAngle([1, 0.3, -0.2], -0.25), parent: 0 },       // spinelo
      { t: [0.1, 2.0, -0.1], q: axisAngle([0, 0, 1], 0.4), parent: 1 },           // between
      { t: [0, 2.5, 0.2], q: axisAngle([0.5, -1, 0.3], 0.6), parent: 2 },         // spinehi
    ];
    const model = (ns: Node[], i: number, p: Vec3): { p: Vec3; q: Quat } => {
      let pos = rot(ns[i]!.q, p), q = ns[i]!.q, n = i;
      while (ns[n]!.parent >= 0) { const par = ns[n]!.parent; pos = rot(ns[par]!.q, plus(pos, ns[n]!.t)); q = qmul(ns[par]!.q, q); n = par; }
      return { p: plus(pos, ns[n]!.t), q };
    };
    const X: Vec3 = [1.3, -0.8, -9.5];                               // the firepoint under spinehi
    const lo = model(nodes, 1, [0, 0, 0]), hi = model(nodes, 3, [0, 0, 0]), x = model(nodes, 3, X).p;
    const dir: Vec3 = [0.3, 0.45, -Math.sqrt(1 - 0.09 - 0.2025)];      // unit, up and to the right
    const W = 0.8;
    const turned = nodes.map((n) => ({ ...n }));
    turned[1]!.q = qmul(nodes[1]!.q, spineTurn(lo.q, dir, W * AIM_TWIST_READING.shareLo));
    turned[3]!.q = qmul(nodes[3]!.q, spineTurn(hi.q, dir, W * AIM_TWIST_READING.shareHi));
    const want = model(turned, 3, X).p;
    const r = pitchAnim(input({ weight: W, controller: { local: false, slot30: false, slot34: true }, goal: dir }));
    close(twistPoint(x, { lo: lo.p, hi: hi.p }, r), want, 9);
  });

  it('aimTwist carries both cached points the same way, in the body frame', () => {
    const pivots = { lo: [0, 10, 0] as Vec3, hi: [0, 13, 0] as Vec3 };
    const points = { aim: [-1.77, 15.22, -5.48] as Vec3, fire: [0, 15, -13] as Vec3 };
    const r = aimTwist({ ...input({ target: plus(AP, UP30), normal: null }), pivots, points });
    close(r.fire, [0, 20.9727096215, -10.1502219774], 6);
    close(r.aim, twistPoint(points.aim, pivots, r));
    const flat = aimTwist({ ...input({ stanceWord: 2 }), pivots, points });
    expect(flat.fire).toEqual(points.fire);                         // prone: the points as posed
  });

  it('rotate is Apply (q v q*): the body at yaw 90 carries the forward to -x', () => {
    close(rotate(yawBody(90).bodyQuat, [0, 0, -1]), [-1, 0, 0]);
  });
});

describe('the capture\'s stations (research 391 s14.6): what PitchAnim makes of each look', () => {
  // The soft camera line: T on the look from 21.0 over the feet (the 11-25 read's three r0004 rows), the root (0, 12.8, 0)
  // aside from the fixture's made-up x and z, the wall 14.1 ahead (the level state's rest, PC 2's leg (e)).
  const look = (deg: number, s: number): Vec3 => {
    const p = (deg * Math.PI) / 180;
    return [FEET[0], FEET[1] + 21 + s * Math.sin(p), FEET[2] - s * Math.cos(p)];
  };

  it('by a wall at rest: the entry frame makes the straight-ahead point, then every look holds it and the twist is the same', () => {
    const atWall = (deg: number): Vec3 => look(deg, 14.1 / Math.cos((deg * Math.PI) / 180));
    const entry = pitchAnim(input({ target: atWall(0), last: atWall(0) }));
    expect(entry.rule).toBe('wall-ahead');
    const A = entry.write!;
    for (const deg of [-40, -20, 0, 20, 40]) {
      const r = pitchAnim(input({ target: atWall(deg), last: A }));
      expect(r.rule).toBe('wall-last');
      expect(r.point).toEqual(A);
      close(r.dir, entry.dir);
      expect(r.lo).toBeCloseTo(entry.lo, 12);
      expect(r.hi).toBeCloseTo(entry.hi, 12);
    }
  });

  it('30+ u from any face: the twist follows the look -- W sin theta, theta from the aimpoint to the camera\'s point', () => {
    const want: Record<number, number> = { [-40]: 0.61693, [-20]: 0.28157, 0: 0.01017, 20: 0.35351, 40: 0.65289 };
    for (const deg of [-40, -20, 0, 20, 40]) {
      const floor = deg < 0 ? 21 / Math.sin((-deg * Math.PI) / 180) : Infinity;
      const s = Math.min(floor, 600);
      const r = pitchAnim(input({ target: look(deg, s), normal: s === floor ? FLOOR : null }));
      expect(r.rule).toBe(deg === -40 ? 'floor-kept' : 'far');
      expect(r.sin).toBeCloseTo(want[deg]!, 4);
      expect(Math.sign(r.dir[1])).toBe(deg < 0 ? -1 : 1);           // down for the looks down; the 0 look's parallax is up
    }
  });
});
