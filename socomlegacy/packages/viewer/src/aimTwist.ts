/**
 * LATER 1578, piece A: the aim's twist -- r0004's PitchAnim `r0004:0x005b2790` (D4:L506208-506525; r0001
 * `FUN_005aca70`, D:L465019-465333, unchanged but for call targets), as pure functions with everything passed in
 * (research 391 section 14). Nothing here is wired: the mover and the animator call it (lane-mover-8).
 *
 * What the original does, once a game frame for a body standing or crouched with its rifle's eased weight over 0 (its
 * caller `r0004:0x0057f580` asks CanPitch `r0004:0x0058d060` first, D4:L479716-479718):
 * 1. **The direction** (`pitchAnim`): from the goal vector `+0x144c` (D4:L506318-506320), or -- for a body that may
 *    measure one -- toward the aim's target point `+0x1464` from the aimpoint, turned into the body's frame by the
 *    conjugate of the body's quaternion `+0x50..+0x5c` and normalised (D4:L506431-506442).
 * 2. **The target's replacements** (`aimTarget`), for the local player only (D4:L506355-506427): a target near and ahead
 *    of the body, on a wall nearer than 1.06 x the firepoint's reach, is replaced by last frame's `+0x1494`, then -- if
 *    that is near too -- by a point straight ahead at the skeleton root's height; on a floor behind the muzzle, by last
 *    frame's. The replacement is written back to `+0x1464` (and so is next frame's `+0x1494`: PrePostTick `r0004:0x00555800`, D4:L456589-456591).
 * 3. **The turn** (`spineTurn`, `twistPoint`): `spinelo` and `spinehi` each turn, in their own frame, by the cross of
 *    the model's forward and the direction times the weight times 0.1 and 0.4, as a rotation vector -- a turn of
 *    0.2 W sin(theta) and 0.8 W sin(theta) about the body-frame axis forward x direction (D4:L506458-506519).
 *
 * Conventions, as the original's: vectors (x, y, z), y up, the model's forward (0, 0, -1); quaternions (x, y, z, w),
 * `rotate(q, v)` = q v q* (`r0004:0x00324370`'s VU0 microprogram, decoded in research 179 s11.8), the product a x b
 * Hamilton's (`r0004:0x00324460`), a node's model rotation its parents' on the left (`r0004:0x00287d60`, the words r0004
 * 0x287e70-0x287e94). "Body frame" is the model's: the frame `r0004:0x00287d60` measures a node in, whose origin is the
 * feet (the cached offsets `+0x14a0`/`+0x14b0` are it turned by the body's matrix, `r0004:0x005e7100` D4:L536258-536287).
 * The arithmetic is in doubles; the original's is the EE's single precision, so a decision at a gate's exact edge (within
 * about 1e-5 u) may fall the other way.
 */

export type Vec3 = readonly [number, number, number];
/** A quaternion (x, y, z, w), as the body's `+0x50..+0x5c` and a node's `+0x20..+0x2c`. */
export type Quat = readonly [number, number, number, number];

const f32 = Math.fround;

/**
 * READING (research 391 s14.2; each the word in the r0004 image beside the export's line):
 * - `prone`: the stance word `+0x174` that skips the twist (D4:L506312; 0 stand, 1 crouch, 2 prone: research 211).
 * - `near`: the square of the distance from P under which a target is replaced (0x44610000 = 900, D4:L506367).
 * - `ahead`: how far ahead of P along the facing it must be (1.0, D4:L506368).
 * - `reach`: the wall rule's factor on the firepoint's reach (0x3f87ae14 = 1.06, D4:L506386).
 * - `behind`: the floor rule's margin behind the muzzle (0x3f333333 = 0.7, D4:L506418).
 * - NOT here, the CALLER's (`AimTargetInput.wallCos`): the normal's y under which a hit is a wall. PitchAnim reads the
 *   word at r4 0x44f5f8 (D4:L506378-506379), the dynamics table's slope cosine -- the one the weapon line's push
 *   compares (`./weaponLinePush`, D4:L454495) and the mover walks by. Its static initializer is 0x3f248d3b, 0.6427800
 *   (D4:L363366); the value the game RUNS with is cos 50 degrees, 0.6427876 (research 391 section 8.1: the RAM value
 *   research 201 records). This file held the start-up word until 2026-12-16 (Codex on C112, finding 3): a face
 *   between the two took the floor rule here and the wall's everywhere else.
 * - `shareLo`, `shareHi`: `spinelo`'s and `spinehi`'s share (0x3dcccccd = 0.1, D4:L506491; 0x3ecccccd = 0.4,
 *   D4:L506512) -- the animator's `TWIST_SHARE` holds the same two.
 * - `forward`: the model's forward the turn is measured from (the vector at 0x4220c0: 0, 0, -1; D4:L506444,
 *   D4:L506466-506467).
 */
export const AIM_TWIST_READING = Object.freeze({
  prone: 2,
  near: 900,
  ahead: 1,
  reach: f32(1.06),
  behind: f32(0.7),
  shareLo: f32(0.1),
  shareHi: f32(0.4),
  forward: Object.freeze([0, 0, -1]) as Vec3,
});

const R = AIM_TWIST_READING;

function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(k: number, a: Vec3): Vec3 { return [a[0] * k, a[1] * k, a[2] * k]; }
/** The dot in the original's order: z, then x, then y (D4:L506364-506366). */
function dot(a: Vec3, b: Vec3): number { return a[2] * b[2] + a[0] * b[0] + a[1] * b[1]; }
function cross(a: Vec3, b: Vec3): Vec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function conj(q: Quat): Quat { return [-q[0], -q[1], -q[2], q[3]]; }
/** `r0004:0x003264b0`: a zero vector is left as it is. */
function normalise(a: Vec3): Vec3 {
  const l = Math.sqrt(a[2] * a[2] + a[0] * a[0] + a[1] * a[1]);
  return l !== 0 ? [a[0] / l, a[1] / l, a[2] / l] : a;
}

/** `r0004:0x00324370` (CQuat::Apply): v turned by the unit quaternion q, q v q* -- v(2w^2 - 1) + 2q(q.v) + 2w(q x v). */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q, d = x * v[0] + y * v[1] + z * v[2], c = cross([x, y, z], v), k = 2 * w * w - 1;
  return [v[0] * k + 2 * x * d + 2 * w * c[0], v[1] * k + 2 * y * d + 2 * w * c[1], v[2] * k + 2 * z * d + 2 * w * c[2]];
}

/**
 * A body turned only by its yaw, degrees, as the port's mover has it (the forward (-sin, 0, -cos)): its quaternion
 * `+0x50..+0x5c` and its matrix's row `+0x20` (the back axis, the model's +z in the world). A helper for the caller;
 * the original reads the two from two places (the quaternion and the matrix at `*(+0x28)`), which may not agree in the
 * frame a yaw changes (research 391 s14.5).
 */
export function yawBody(yawDeg: number): { bodyQuat: Quat; bodyBack: Vec3 } {
  const h = (yawDeg * Math.PI) / 360;
  const bodyQuat: Quat = [0, Math.sin(h), 0, Math.cos(h)];
  return { bodyQuat, bodyBack: rotate(bodyQuat, [0, 0, 1]) };
}

/** What the replacements read (D4:L506352-506427): all world, as the body holds them when PitchAnim runs. */
export interface AimTargetInput {
  /** The slope cosine the game runs with (the word at r4 0x44f5f8, D4:L506378-506379): a normal's y under it is a wall. The caller's: `./mover` `MAX_SLOPE_COS`. */
  wallCos: number;
  /** `+0x1464..+0x146c`: the aim's target point T as found -- the camera cast's write of the frame before. */
  target: Vec3;
  /** `+0x1494..+0x149c`: last frame's T, as PrePostTick `r0004:0x00555800` saved `+0x1464` after last frame's twist (D4:L456589-456591). */
  last: Vec3;
  /**
   * `+0x1470..+0x1478` when bit 1 of `+0x105f` is set, else null: the normal the last `SetAimPointW`
   * (`r0004:0x005e6cb0`, D4:L536079-536113) wrote -- the camera's hit's, or the muzzle line's obstruction hit's when
   * that cast fired (its call keeps `+0x1464` but writes the normal, D4:L505405). Only its y is read.
   */
  normal: Vec3 | null;
  /** `+0x1c..+0x24`. */
  feet: Vec3;
  /** Row `+0x20` of the body's matrix at `*(+0x28)`: its back axis in the world (the facing is its negative). */
  bodyBack: Vec3;
  /** The vector at `*(+0x2e8)`: `skel_root`'s local translation (research 180). P takes its y; the ahead point it whole. */
  root: Vec3;
  /** `+0x14b0..+0x14b8`: the cached firepoint, an offset from the feet in world axes (one frame old). */
  fireOffset: Vec3;
}

/** Which branch decided the target (research 391 s14.3; the r0004 breakpoints that fire are named there). */
export type AimTargetRule = 'far' | 'not-ahead' | 'no-normal' | 'wall-kept' | 'wall-last' | 'wall-ahead' | 'floor-kept' | 'floor-last';

export interface AimTarget {
  rule: AimTargetRule;
  /** The T the direction is measured to. */
  point: Vec3;
  /** What is written back to `+0x1464` (and so becomes next frame's `+0x1494`), or null when nothing is. */
  write: Vec3 | null;
  /** Stage 3 clears bit 0 of `+0x258` (D4:L506412): the raise's capability bit (`RAISE_CAPABILITY_GATE_READING`). */
  clearsRaiseBit: boolean;
  /** f: how far T is ahead of P along the facing, the back row . (P - T) (D4:L506364-506366). */
  ahead: number;
  /** The wall rule's reach, 1.06 x the firepoint's offset along the facing; null outside the wall rule. */
  reach: number | null;
}

/**
 * The local player's replacements of the target (D4:L506360-506427). The caller asks only for the local player whose
 * firepoint node `+0x14bc` is cached (D4:L506355-506359; `pitchAnim` does).
 */
export function aimTarget(i: AimTargetInput): AimTarget {
  const P: Vec3 = [i.feet[0], i.feet[1] + i.root[1], i.feet[2]];                              // D4:L506360-506362
  const d = sub(P, i.target);                                                                // D4:L506363
  const ahead = dot(i.bodyBack, d);                                                          // D4:L506364-506366
  const kept = (rule: AimTargetRule, reach: number | null = null): AimTarget => ({ rule, point: i.target, write: null, clearsRaiseBit: false, ahead, reach });
  if (!(d[2] * d[2] + d[0] * d[0] + d[1] * d[1] < R.near)) return kept('far');               // D4:L506367
  if (!(R.ahead < ahead)) return kept('not-ahead');                                          // D4:L506368
  const toT = sub(i.target, add(i.fireOffset, i.feet));                                      // D4:L506369-506376: T - muzzle
  const n = i.normal;
  if (n === null) return kept('no-normal');                                                  // D4:L506377-506379
  if (n[1] < i.wallCos) {
    const facing = scale(-1, i.bodyBack);                                                    // D4:L506380-506383
    const reach = dot(i.fireOffset, facing) * R.reach;                                       // D4:L506384-506386
    const out = scale(reach, facing);                                                        // D4:L506387
    let point = i.target, write: Vec3 | null = null, rule: AimTargetRule = 'wall-kept', clearsRaiseBit = false;
    if (ahead < reach) { point = i.last; write = i.last; rule = 'wall-last'; }               // D4:L506388-506394
    const again = dot(i.bodyBack, sub(P, point));                                            // D4:L506395-506403
    if (again < reach) {                                                                     // D4:L506404-506412
      point = add(add(out, i.feet), i.root);
      write = point; rule = 'wall-ahead'; clearsRaiseBit = true;
    }
    return { rule, point, write, clearsRaiseBit, ahead, reach };
  }
  if (R.behind < dot(i.bodyBack, toT)) {                                                     // D4:L506416-506426
    return { rule: 'floor-last', point: i.last, write: i.last, clearsRaiseBit: false, ahead, reach: null };
  }
  return kept('floor-kept');
}

/** Everything PitchAnim reads (D4:L506312-506519), bar the spine nodes (`spineTurn` takes those). */
export interface PitchAnimInput extends AimTargetInput {
  /** `+0x174`: the stance word. */
  stanceWord: number;
  /** The raise envelope's eased weight, `r0004:0x00287f10` over `+0x1160` (the mover's `FootPlant` envelope). */
  weight: number;
  /** `+0x528` is the "launcher anim set" record (`DAT_00450798`, D4:L538264): the weight is taken as 1 (D4:L506314-506316). */
  launcherSet: boolean;
  /**
   * What the body's controller answers at its vtable `+0x2c` (the local player, as `./mover` `weaponLineCast` reads it),
   * `+0x30` and `+0x34` (which bodies those two are is not read; research 391 s14.5).
   */
  controller: { local: boolean; slot30: boolean; slot34: boolean };
  /** Bit 2 of `+0x105c`: the aim point valid (`SetAimPointW` sets it). */
  aimValid: boolean;
  /** `+0x144c`: the goal vector (UpdateAimDir `r0004:0x005e6690`), in the body frame by its use here; not normalised. */
  goal: Vec3;
  /**
   * The world point the direction is measured from: the aimpoint (`r0004:0x005e6bb0`: feet + `+0x14a0`), else its
   * stand-in, the firepoint (`r0004:0x005e6b40`) or the node "firepoint_203" (D4:L506335-506350); null when none answers.
   */
  aimOrigin: Vec3 | null;
  /** `+0x14bc` is set: the firepoint node is cached (D4:L506359). */
  firepointNode: boolean;
  /** `+0x50..+0x5c`. */
  bodyQuat: Quat;
}

/** Where the direction came from, and so which replacement ran: research 391 s14.3. */
export type AimTwistRule = 'not-run' | 'goal' | 'not-local' | 'no-firepoint' | AimTargetRule;

export interface PitchAnim {
  /** Whether the twist ran: not prone (D4:L506312) and the weight over 0 (D4:L506317). */
  gate: 'prone' | 'no-weight' | 'twist';
  /** The weight the turns are scaled by (1 with the launcher set). */
  weight: number;
  rule: AimTwistRule;
  /** The T measured to (null when the direction is the goal vector's or the twist did not run). */
  point: Vec3 | null;
  /** What is written back to `+0x1464`, or null: next frame's `+0x1494` is this, else the camera's `+0x1464`. */
  write: Vec3 | null;
  /** +0x258 bit 0 cleared (stage 3 of the wall rule). */
  clearsRaiseBit: boolean;
  /** The direction in the body frame: the goal vector's, or the unit vector to the point (zero if the point is on the origin). */
  dir: Vec3;
  dirFrom: 'none' | 'goal' | 'point' | 'goal-behind';
  /** The turn's body-frame axis, unit(forward x dir); zero when there is no turn. */
  axis: Vec3;
  /** |forward x dir|: sin(theta) for a unit direction. */
  sin: number;
  /** `spinelo`'s and `spinehi`'s turns, radians: 2 x share x W x |forward x dir|. */
  lo: number;
  hi: number;
}

/**
 * PitchAnim's direction and its two turns (D4:L506312-506519). For the twisted points, `twistPoint` or `aimTwist`;
 * for the drawn spine, `spineTurn` (each node's local rotation post-multiplied: local x turn).
 */
export function pitchAnim(i: PitchAnimInput): PitchAnim {
  const none: PitchAnim = {
    gate: 'twist', weight: 0, rule: 'not-run', point: null, write: null, clearsRaiseBit: false, dir: [0, 0, 0], dirFrom: 'none',
    axis: [0, 0, 0], sin: 0, lo: 0, hi: 0,
  };
  if (i.stanceWord === R.prone) return { ...none, gate: 'prone' };                           // D4:L506312
  const W = i.launcherSet ? 1 : i.weight;                                                    // D4:L506313-506316
  if (!(0 < W)) return { ...none, gate: 'no-weight', weight: W };                            // D4:L506317
  let dir: Vec3 = i.goal, dirFrom: PitchAnim['dirFrom'] = 'goal', rule: AimTwistRule = 'goal';
  let point: Vec3 | null = null, write: Vec3 | null = null, clearsRaiseBit = false;
  const c = i.controller;
  if (!c.slot30 || i.aimValid) {                                                             // D4:L506325-506329
    if (!c.slot34) {                                                                         // D4:L506330-506334
      if (i.aimOrigin !== null) {                                                            // D4:L506335-506351
        let T = i.target;                                                                    // D4:L506352-506354
        if (!c.local) rule = 'not-local';                                                    // D4:L506355-506359
        else if (!i.firepointNode) rule = 'no-firepoint';
        else {
          const t = aimTarget(i);
          T = t.point; write = t.write; clearsRaiseBit = t.clearsRaiseBit; rule = t.rule;
        }
        point = T;
        dir = normalise(rotate(conj(i.bodyQuat), sub(T, i.aimOrigin)));                      // D4:L506431-506442
        dirFrom = 'point';
      }
      if (dot(dir, R.forward) <= 0 && c.slot30) { dir = i.goal; dirFrom = 'goal-behind'; }   // D4:L506444-506455
    }
  }
  const n = cross(R.forward, dir);                                                           // the body-frame axis
  const sin = Math.hypot(n[0], n[1], n[2]);
  const axis: Vec3 = sin > 0 ? [n[0] / sin, n[1] / sin, n[2] / sin] : [0, 0, 0];
  return {
    gate: 'twist', weight: W, rule, point, write, clearsRaiseBit, dir, dirFrom, axis, sin,
    lo: 2 * R.shareLo * W * sin, hi: 2 * R.shareHi * W * sin,
  };
}

/**
 * One spine node's turn, in its own frame (D4:L506458-506519): `nodeQuat` its model rotation as `r0004:0x00287d60`
 * gives it, read before either node is changed; `k` the weight times its share. The forward and the direction are
 * carried into the node's frame by the conjugate (D4:L506466-506467, D4:L506478, D4:L506499), crossed (forward x dir,
 * `r0004:0x001bfc78`), scaled by `k` and made a rotation vector's quaternion (`r0004:0x00323b50`: (v sin|v| / |v|,
 * cos|v|), the identity for 0): a turn of 2|v|. The original post-multiplies the node's local rotation by it,
 * local x turn (`r0004:0x00324460`, D4:L506493, D4:L506514).
 */
export function spineTurn(nodeQuat: Quat, dir: Vec3, k: number): Quat {
  const inv = conj(nodeQuat);
  const v = scale(k, cross(rotate(inv, R.forward), rotate(inv, dir)));
  const m = Math.sqrt(v[2] * v[2] + v[0] * v[0] + v[1] * v[1]);
  if (m === 0) return [0, 0, 0, 1];
  const s = Math.sin(m) / m;
  return [v[0] * s, v[1] * s, v[2] * s, Math.cos(m)];
}

/** The two joints the turns are about: `spinelo`'s and `spinehi`'s origins in the body frame, as posed before the twist. */
export interface AimTwistPivots { lo: Vec3; hi: Vec3 }

function turnAbout(v: Vec3, n: Vec3, phi: number): Vec3 {
  const c = Math.cos(phi), s = Math.sin(phi), nx = cross(n, v), nd = n[0] * v[0] + n[1] * v[1] + n[2] * v[2];
  return [v[0] * c + nx[0] * s + n[0] * nd * (1 - c), v[1] * c + nx[1] * s + n[1] * nd * (1 - c), v[2] * c + nx[2] * s + n[2] * nd * (1 - c)];
}

/**
 * Where the twist carries a point held below `spinehi` (the weapon's aimpoint and firepoint: rifle -> hand -> arm ->
 * `spinehi`), in the body frame: both nodes turn about the same body-frame axis, so `spinelo`'s turn carries `spinehi`'s
 * joint about `spinelo`'s, and the point turns by the two together about the moved `spinehi`:
 *     X' = p_lo + R(lo)(p_hi - p_lo) + R(lo + hi)(X - p_hi)
 * (research 391 s14.4; held against the chain the original composes by `aimTwist.test.ts`). `t` is `pitchAnim`'s.
 */
export function twistPoint(x: Vec3, pivots: AimTwistPivots, t: Pick<PitchAnim, 'axis' | 'lo' | 'hi'>): Vec3 {
  if (t.lo === 0 && t.hi === 0) return x;
  const hi = add(pivots.lo, turnAbout(sub(pivots.hi, pivots.lo), t.axis, t.lo));
  return add(hi, turnAbout(sub(x, pivots.hi), t.axis, t.lo + t.hi));
}

/** PitchAnim's input with the pose it twists: the two joints and the weapon's two points, untwisted, in the body frame. */
export interface AimTwistInput extends PitchAnimInput {
  pivots: AimTwistPivots;
  points: { aim: Vec3; fire: Vec3 };
}

export interface AimTwistResult extends PitchAnim {
  /** The aimpoint and firepoint as twisted, body frame; turned by the body's matrix they are the next cache. */
  aim: Vec3;
  fire: Vec3;
}

/** PitchAnim whole: the direction, the turns, and the weapon's two points as the twist leaves them. */
export function aimTwist(i: AimTwistInput): AimTwistResult {
  const r = pitchAnim(i);
  return { ...r, aim: twistPoint(i.points.aim, i.pivots, r), fire: twistPoint(i.points.fire, i.pivots, r) };
}
