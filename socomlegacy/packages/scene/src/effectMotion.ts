import type { CmdBytes, Vec3 } from './effects';

/**
 * `OBJECT_MOTION` (21): a node thrown -- the ejected casing (`shell_eject`), the chunks, a dropped item -- decoded from
 * its begin `FUN_00262690` (decomp 110463) and tick `FUN_00261370` (decomp 109820); socomlegacy/docs/research/89 §2.
 *
 * Launch (flag 0x10): an azimuth and a zenith in degrees, a speed and an acceleration, each plus its range times a
 * random in [0, 1) (block A at the s16 offset +0x20, block B at +0x22). The direction is `FUN_0025cb00`'s (decomp
 * 107097), with `e = zenith / 90`: `(-sin(az) (1 - |e|), e, -cos(az) (1 - |e|))` -- **not normalised** -- times the
 * speed, in the frame of the node at +9 (the caller's node for the casing), plus the caller's velocity times +0x18
 * (flag 0x800). Gravity is +0x10 times the zAnim main gravity (-98 on every archive), with a terminal-velocity table
 * while falling (flag 0x2, k at +0x14). The tick is explicit Euler: the position moves by `v dt`, then `v += a dt`.
 *
 * Collision (flags 0x40, a floor probe; 0x80, a swept line probe): at a hit the velocity is reflected about the
 * surface normal and scaled -- the floor's by `1 - (1 - e) |v̂.n|`, the line's by `e` -- where `e` is the material
 * table's bounce coefficient for the polygon's material, or the default at +0x60. At each bounce the entry's sound
 * plays (flag 0x20). **It is done** -- and the casing, whose sequence hides it next, is gone -- when the speed falls
 * under `0.08 |a|` at a bounce, or at the lifetime (+0x7c, flag 0x1).
 *
 * Tumble (flag 0x400): the euler angles (+0x68, from 0: the node's copied rotation is overwritten) grow by
 * `dt rate (n̂z, 0, -n̂x)`, n̂ the velocity's direction, the rate by its acceleration each tick (the s16 at +0x74).
 */

/** Flags 0x1000 / 0x2000 / 0x4000: a fixed launch along the caller's type-7 / type-6 vectors (D4:L117157-117344). */
const CALLER_DIRECTION_FLAGS = 0x1000 | 0x2000 | 0x4000;
/**
 * LATER 1952 (research 89 s2; research 101 DEBRIS-2A): what a fixed launch under 0x1000 / 0x2000 / 0x4000 flies on the
 * page -- the file's +0x24 / +0x30, the framed branch skipped as the original skips it (D4:L117093-117094), the caller's
 * type-7 / type-6 vectors (D4:L117157-117344) not built. Settled by a read of the type-6 / type-7 context the page's
 * runs hold, should a program carry these flags.
 */
export const MOTION_CALLER_DIRECTION_PLACEHOLDER = "the file's bytes" as const;

export const MOTION = {
  LIFETIME: 0x1, TERMINAL: 0x2, FIXED_LAUNCH: 0x8, RANDOM_LAUNCH: 0x10, IMPACT_SOUND: 0x20, FLOOR_PROBE: 0x40,
  LINE_PROBE: 0x80, ANGULAR: 0x100, ROLL: 0x200, TUMBLE: 0x400, CALLER_VELOCITY: 0x800,
} as const;

/** One material's bounce: the polygon's material index, its sound (or null) and its coefficient (or null: the default). */
export interface MotionMaterial { material: number; sound: string | null; bounce: number | null; refSpeed: number | null; sequence: string | null }

export interface ObjectMotion {
  flags: number;
  /** The node moved: 0xF9 (-7) the animation's root instance, 0xFA (-6) the caller's node, else a node reference. */
  node: number;
  /** The launch frame's node, 0 the world. */
  frame: number;
  /** Block A: azimuth and zenith (degrees), speed (units/s), acceleration; block B: their random ranges. */
  launch: { azimuth: number; zenith: number; speed: number; accel: number };
  range: { azimuth: number; zenith: number; speed: number; accel: number };
  /** +0x54: the stored launch direction a fixed launch (flag 0x8) takes. */
  direction: Vec3;
  /**
   * +0x24 / +0x30: the fixed launch's own velocity and acceleration. r0004 begin `FUN_00263200` copies them to v / a
   * (D4:L117346-117347). They are first overwritten: with a frame node at +9, by +0x54 rotated into that node's world
   * frame and normalised, times block A's speed / acceleration, the +0x7a block's direction and amounts added when there
   * is one (D4:L117092-117153); under 0x1000 from the caller's type-7 vector (D4:L117282-117344); under 0x2000 / 0x4000
   * from type 6 (D4:L117157-117279). LATER 1952 M3: flown by `launchMotion`.
   */
  fixedVelocity: Vec3;
  fixedAccel: Vec3;
  /**
   * The s16 at +0x7a's block, when > 0: four bases (azimuth, zenith, speed, acceleration) at +0, their ranges at +0x10,
   * drawn before every other draw of begin (D4:L117076-117089). LATER 1952 M11: flown by `launchMotion`.
   */
  extra: { launch: { azimuth: number; zenith: number; speed: number; accel: number }; range: { azimuth: number; zenith: number; speed: number; accel: number } } | null;
  /**
   * +0x0a: the sequence a bounce starts when its material entry names none (tick `FUN_00261ee0`, D4:L116747-116750,
   * through `FUN_0026fc70`, the lookup the material entry's own sequence takes; the decompiler drops its second argument
   * there, so the byte as the index is read from the gate at D4:L116748 and the explicit call at D4:L115589). LATER 1952 M10:
   * named on `stepMotion`'s event; the page does not start it yet (batch 5).
   */
  sequence: string | null;
  /**
   * +0x68: the euler angles roll and tumble turn. Begin leaves the command's own bytes there but under 0x100, where it
   * reads the node's rotation (`FUN_00332c40`, D4:L117431-117435); the tick writes them to the node only under 0x200 /
   * 0x400 (`FUN_00332d00`, D4:L116819, L116831). LATER 1952 M9.
   */
  euler: Vec3;
  /** +0x10: times the main gravity (-98). */
  gravityScale: number;
  /** +0x14: the terminal-velocity table's k (flag 0x2). */
  terminal: number;
  /** +0x18: times the caller's velocity (flag 0x800). */
  callerVelocity: number;
  /** +0x60: the bounce coefficient when the material table has none. */
  bounce: number;
  /** +0x64: the ground tolerance, a fraction of the object's height. */
  tolerance: number;
  /** +0x7c: seconds (flag 0x1). */
  lifetime: number;
  /** +0x0c: the impact speed at which a bounce's sound is at full volume (0: always full). */
  refSpeed: number;
  /** +0x0b: the bounce sound when the material has none. */
  sound: string | null;
  /** The s16 at +0x74's block: the tumble rate (rad/s) and its acceleration (rad/s²). */
  tumble: { rate: number; accel: number } | null;
  /** The s16 at +0x76's block: an angular velocity (rad/s, xyz) and its acceleration (flag 0x100). */
  angular: { w: Vec3; accel: Vec3 } | null;
  materials: MotionMaterial[];
}

const nameOr = (names: readonly string[], i: number): string | null => (i > 0 && names[i] ? names[i]! : null);

export function decodeObjectMotion(c: CmdBytes, names: readonly string[]): ObjectMotion {
  const a = c.i16(0x20), b = c.i16(0x22), spin = c.i16(0x74), ang = c.i16(0x76), x = c.i16(0x7a);
  const block = (o: number) => ({ azimuth: c.f32(o), zenith: c.f32(o + 4), speed: c.f32(o + 8), accel: c.f32(o + 12) });
  const zero = { azimuth: 0, zenith: 0, speed: 0, accel: 0 };
  const count = c.i8(0x1d), table = c.i16(0x1e);
  const materials: MotionMaterial[] = [];
  for (let i = 0; i < count && table > 0; i++) {
    const o = table + 12 * i, code = c.u32(o);
    const material = (code >>> 2) & 0xff;
    if (materials.some((m) => m.material === material)) continue;          // the first match wins
    materials.push({
      material, sound: nameOr(names, (code >>> 10) & 0xff), sequence: nameOr(names, (code >>> 18) & 0xff),
      refSpeed: (code & 1) !== 0 ? c.f32(o + 4) : null, bounce: (code & 2) !== 0 ? c.f32(o + 8) : null,
    });
  }
  return {
    flags: c.u32(4), node: c.i8(8), frame: c.i8(9), direction: c.vec3(0x54),
    fixedVelocity: c.vec3(0x24), fixedAccel: c.vec3(0x30),
    extra: x > 0 ? { launch: block(x), range: block(x + 0x10) } : null,
    sequence: nameOr(names, c.u8(0x0a)), euler: c.vec3(0x68),
    launch: a > 0 ? block(a) : zero, range: b > 0 ? block(b) : zero,
    gravityScale: c.f32(0x10), terminal: c.f32(0x14), callerVelocity: c.f32(0x18),
    bounce: c.f32(0x60), tolerance: c.f32(0x64), lifetime: c.f32(0x7c), refSpeed: c.f32(0x0c),
    sound: nameOr(names, c.u8(0x0b)),
    tumble: spin > 0 ? { rate: c.f32(spin), accel: c.f32(spin + 4) } : null,
    angular: ang > 0 ? { w: c.vec3(ang), accel: c.vec3(ang + 12) } : null,
    materials,
  };
}

/** `FUN_0025cb00`: the launch direction of an azimuth and a zenith in degrees -- not normalised. */
export function launchDirection(azimuthDeg: number, zenithDeg: number): Vec3 {
  const e = zenithDeg / 90, h = 1 - Math.abs(e), az = (azimuthDeg * Math.PI) / 180;
  return [-Math.sin(az) * h, e, -Math.cos(az) * h];
}

/** The terminal-velocity factor (`FUN_0026b0d0`, table built by `FUN_0026b1a0`): 41 steps of `1 - (e^x - 1)/(e^10 - 1)`. */
export function terminalFactor(vy: number, k: number): number {
  const i = Math.min(40, Math.max(0, Math.trunc(40 * vy * k)));
  return 1 - (Math.exp(0.25 * i) - 1) / (Math.exp(10) - 1);
}

/** What a probe found: the point, the surface normal (unit, facing the mover) and the polygon's material. */
export interface MotionHit { point: Vec3; normal: Vec3; material: number }

/** The world a thrown node moves in: a swept segment test, and the first surface under a point. */
export interface MotionWorld {
  segment(a: Vec3, b: Vec3): MotionHit | null;
  /** The whole column through `from`: the highest hit at or below it, else the lowest above it (`stepMotion`'s floor probe). */
  floor(from: Vec3): MotionHit | null;
}

/** A thrown node's state, stepped by `stepMotion`. */
export interface MotionState {
  position: Vec3;
  velocity: Vec3;
  accel: Vec3;
  /** Euler angles (radians), the tumble's. */
  euler: Vec3;
  tumbleRate: number;
  /** The gravity's acceleration, `+0x10` times the main gravity: what a floor bounce resets `accel.y` to. */
  gravityY: number;
  elapsed: number;
  done: boolean;
  /** Half the object's height and the ground tolerance (`+0x64` of the height). */
  halfHeight: number;
  tolerance: number;
  /** The time of the frames too short to step (`PROBE_TICK_ADAPTATION`), not yet spent. */
  saved?: number;
}

/** The launch (begin): `random` answers [0, 1). `frame` rotates a local direction into the world (row-major 3x3 rows). */
export function launchMotion(
  m: ObjectMotion, at: Vec3, frame: readonly Vec3[] | null, random: () => number, gravity: number, height: number,
  callerVelocity: Vec3 = [0, 0, 0], nodeEuler: Vec3 | null = null,
): MotionState {
  // r0004 begin `FUN_00263200` (= r0001 `FUN_00262690`; research 89 section 2; LATER 1952 batch 2).
  let v: Vec3 = [0, 0, 0];
  let a: Vec3 = [0, 0, 0];
  // The +0x7a block draws first, azimuth, zenith, speed, acceleration (D4:L117076-117089).
  let extra: { d: Vec3; speed: number; accel: number } | null = null;
  if (m.extra) {
    const az = m.extra.launch.azimuth + m.extra.range.azimuth * random();
    const zen = m.extra.launch.zenith + m.extra.range.zenith * random();
    const speed = m.extra.launch.speed + m.extra.range.speed * random();
    const accel = m.extra.launch.accel + m.extra.range.accel * random();
    extra = { d: launchDirection(az, zen), speed, accel };
  }
  // A frame node (+9, found): `FUN_00269d40` turns the direction by its world matrix and normalises it (D4:L120856-120891).
  const framed = m.frame !== 0 && frame ? frame : null;
  const turned = (d: Vec3): Vec3 => (framed ? normalised(rotate(framed, d)) : d);
  // v = d * speed, a = d * accel; with the +0x7a block, d plus its direction, speed and accel plus its amounts
  // (D4:L117118-117131 and L117385-117421, the sums not normalised again).
  const launch = (d: Vec3, speed: number, accel: number): void => {
    const e = extra;
    const dd: Vec3 = e ? [d[0] + e.d[0], d[1] + e.d[1], d[2] + e.d[2]] : d;
    const s = speed + (e?.speed ?? 0), k = accel + (e?.accel ?? 0);
    v = [dd[0] * s, dd[1] * s, dd[2] * s];
    a = [dd[0] * k, dd[1] * k, dd[2] * k];
  };
  if ((m.flags & MOTION.FIXED_LAUNCH) !== 0) {
    // Flag 0x8: the file's own v / a at +0x24 / +0x30 (D4:L117346-117347), overwritten first when a frame node is found:
    // +0x54 turned, times block A's speed / acceleration (D4:L117095-117153). Under 0x1000 / 0x2000 / 0x4000 the original
    // skips that branch (D4:L117093-117094) for the caller's type-7 / type-6 vectors (D4:L117157-117344), which the page
    // does not build: MOTION_CALLER_DIRECTION_PLACEHOLDER flies the file's bytes there (no map row and no pinned effect
    // carries those flags: research 89 s2).
    v = [...m.fixedVelocity];
    a = [...m.fixedAccel];
    const caller = (m.flags & CALLER_DIRECTION_FLAGS) !== 0;
    if (framed && !(caller && MOTION_CALLER_DIRECTION_PLACEHOLDER === "the file's bytes")) launch(turned(m.direction), m.launch.speed, m.launch.accel);
  }
  if ((m.flags & MOTION.RANDOM_LAUNCH) !== 0) {
    // Flag 0x10, after 0x8 and over it (D4:L117349-117424): blocks A + B times a random, the direction turned.
    const az = m.launch.azimuth + m.range.azimuth * random();
    const zen = m.launch.zenith + m.range.zenith * random();
    const speed = m.launch.speed + m.range.speed * random();
    const accel = m.launch.accel + m.range.accel * random();
    launch(turned(launchDirection(az, zen)), speed, accel);
  }
  // Gravity only under flag 0x2 (D4:L117426-117429), before the caller's velocity (0x800).
  if ((m.flags & MOTION.TERMINAL) !== 0) a = [a[0], a[1] + m.gravityScale * gravity, a[2]];
  if ((m.flags & MOTION.CALLER_VELOCITY) !== 0) {
    v = [v[0] + callerVelocity[0] * m.callerVelocity, v[1] + callerVelocity[1] * m.callerVelocity, v[2] + callerVelocity[2] * m.callerVelocity];
  }
  return {
    position: [...at], velocity: [v[0] + 0, v[1] + 0, v[2] + 0], accel: [a[0] + 0, a[1] + 0, a[2] + 0],
    // M9: the command's +0x68 as it stands; under 0x100 the node's own rotation (D4:L117431-117435). On a re-run the
    // original's +0x68 is where the last run left it: MOTION_RERUN_EULER_PLACEHOLDER.
    euler: (m.flags & MOTION.ANGULAR) !== 0 && nodeEuler ? [...nodeEuler] : [...m.euler],
    tumbleRate: m.tumble?.rate ?? 0, gravityY: m.gravityScale * gravity, elapsed: 0, done: false,
    halfHeight: 0.5 * Math.abs(height), tolerance: Math.abs(height) * m.tolerance,
  };
}

/** `v` through the rows of a row-vector 3x3 (`v * M`, the engine's convention). */
function rotate(rows: readonly Vec3[], v: Vec3): Vec3 {
  return [
    v[0] * rows[0]![0] + v[1] * rows[1]![0] + v[2] * rows[2]![0],
    v[0] * rows[0]![1] + v[1] * rows[1]![1] + v[2] * rows[2]![1],
    v[0] * rows[0]![2] + v[1] * rows[1]![2] + v[2] * rows[2]![2],
  ];
}

const len = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);
/** `FUN_003264b0`: v over its length, left as it is when the length is 0. */
const normalised = (v: Vec3): Vec3 => { const l = len(v); return l !== 0 ? [v[0] / l, v[1] / l, v[2] / l] : v; };
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const reflect = (v: Vec3, n: Vec3): Vec3 => { const d = 2 * dot(v, n); return [v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2]]; };

/**
 * What a tick's bounces leave (r0004 tick `FUN_00261ee0` D4:L116743-116781): ONE event a tick, at the final place, from
 * the last floor bounce's material entry, else the last line bounce's; `speed` the speed before that bounce (the volume's
 * numerator), `sequence` the entry's or the command's default (+0x0a), which the tick starts whether or not 0x20 is set.
 */
export interface MotionBounce { point: Vec3; material: number; speed: number; entry: MotionMaterial | null; sequence: string | null }

/**
 * A guard of the page's on the probe loop, which the original runs while more than 0.01 s is left with no count
 * (D4:L116475): a piece wedged in a corner with a high coefficient can take many bouncing passes, and past this many
 * the page stops the tick's probes early.
 */
const PROBE_PASSES_ADAPTATION = 64;

/**
 * The probe loop runs only while more than this many seconds are left (0.01, D4:L116475): every tick of the original's is
 * longer. A frame of a page on a screen of 100 or more a second is not, and its piece would fall through every floor. So
 * a probing motion saves such frames up and steps once they come to more than this; a longer frame steps at once.
 */
const PROBE_TICK_ADAPTATION = 0.01;

/**
 * LATER 1952 batch 3 (research 89 s16): a floor bounce with a coefficient of 1 or more scales v by a factor the
 * decompilation loses (`FUN_00326520`'s scalar at D4:L116572-116577); the page applies the `e < 1` branch's
 * `1 - (1 - e)|v̂.n|` there too. Settled by the instruction words at that address.
 */
export const MOTION_FLOOR_BOUNCE_E_GE_1_PLACEHOLDER = 'the e < 1 factor' as const;

/**
 * The floor probe's first answer in the original is the AI map's: `FUN_002a43b0` (D4:L155378-155427), its switch
 * `useAiMaps` (0x4094c0) 1 in both builds' data, takes the height of the AI map's cell under the place, flat, where a map
 * holds one and its cell is found; only otherwise the polygons'. The page looks at the polygons alone. Owed: whether an
 * online page of the original holds the AI map, and the cell read built (research 89 s2; the 2026-12-21 review's re-read).
 */
export const MOTION_FLOOR_AI_MAP_PLACEHOLDER = 'the polygons alone' as const;

/**
 * One tick of `dt` seconds, r0004 `FUN_00261ee0` (= r0001 `FUN_00261370`; research 89 s2): the lifetime clip, the probes
 * and bounces, the Euler step, the tumble. Mutates `s`; returns the tick's bounce event, if any (LATER 1952 batch 3).
 */
export function stepMotion(m: ObjectMotion, s: MotionState, dt: number, world: MotionWorld | null): MotionBounce[] {
  if (s.done) return [];
  const moves = (m.flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY)) !== 0;
  const probes = moves && world !== null && (m.flags & (MOTION.FLOOR_PROBE | MOTION.LINE_PROBE)) !== 0;
  if (probes) {
    dt += s.saved ?? 0;
    if (dt <= PROBE_TICK_ADAPTATION) { s.saved = dt; return []; }
    s.saved = 0;
  }
  if ((m.flags & MOTION.LIFETIME) !== 0 && m.lifetime < s.elapsed + dt) {
    dt = Math.max(0, m.lifetime - s.elapsed);
    s.done = true;
  }
  s.elapsed += dt;
  if (!moves) { turn(m, s, dt, [0, 0, 0]); return []; }   // the rotation block is outside the flight's (D4:L116798)
  // `rem` the time left, `tv` the velocity step's time: dt, or the time left at a floor bounce or a ground line bounce.
  let rem = dt, tv = dt;
  let disp: Vec3 = [s.velocity[0] * dt, s.velocity[1] * dt, s.velocity[2] * dt];
  // A material with no entry keeps the tick's last entry of its kind (D4:L116550, L116649).
  const entryOf = (material: number, last: MotionMaterial | null): MotionMaterial | null => m.materials.find((e) => e.material === material) ?? last;
  const rest = (v: Vec3): boolean => len(v) < 0.08 * len(s.accel);
  let floorEntry: MotionMaterial | null = null, lineEntry: MotionMaterial | null = null;
  let floorHit: number | null = null, lineHit: number | null = null, speed = 0;
  let guard = PROBE_PASSES_ADAPTATION;
  if (probes) {
    while (rem > PROBE_TICK_ADAPTATION && guard-- > 0) {
      let ran = false, skip = false;
      // The line probe is preferred rising or moving mostly sideways (D4:L116479-116483).
      const h2 = disp[0] * disp[0] + disp[2] * disp[2];
      const line = (m.flags & MOTION.LINE_PROBE) !== 0 && (disp[1] >= 0 || disp[1] * disp[1] < h2 || h2 > 0.1);
      if ((m.flags & MOTION.FLOOR_PROBE) !== 0 && s.velocity[1] < 0 && !line) {
        ran = true;
        // No depth limit: `FUN_002f18d0` casts the column from +50000 to -50000 (D4:L196302-196309), `FUN_002f1b30` keeps
        // the highest hit at or below the place plus half the height (D4:L196371-196388); none, the lowest hit of the
        // column (D4:L116493-116514: `FUN_0033b4b0` reads x and z alone). MOTION_FLOOR_AI_MAP_PLACEHOLDER comes before both.
        const hit = world.floor([s.position[0], s.position[1] + s.halfHeight, s.position[2]]);
        if (!hit) { rem = 0; skip = true; }
        else {
          const top = hit.point[1] + s.tolerance;
          if (s.position[1] < hit.point[1]) {
            // Below the floor: put on it plus the tolerance, done (D4:L116527-116539).
            s.position = [hit.point[0], top, hit.point[2]]; s.done = true; disp = [0, 0, 0]; rem = 0;
          } else if (s.position[1] + disp[1] <= top) {
            // The floor bounce (D4:L116541-116606).
            const entry = entryOf(hit.material, floorEntry);
            floorEntry = entry; floorHit = hit.material; speed = len(s.velocity);
            const vn = speed > 0 ? Math.abs(dot(s.velocity, hit.normal)) / speed : 0;
            rem *= disp[1] !== 0 ? 1 - (top - s.position[1]) / disp[1] : 0;
            const e = entry?.bounce ?? m.bounce;
            const k = e < 1 || MOTION_FLOOR_BOUNCE_E_GE_1_PLACEHOLDER === 'the e < 1 factor' ? 1 - (1 - e) * vn : 1;
            const r = reflect(s.velocity, hit.normal);
            s.velocity = [r[0] * k, r[1] * k, r[2] * k];
            s.position = [hit.point[0], top, hit.point[2]];
            if (rest(s.velocity)) { s.done = true; disp = [0, 0, 0]; }
            else { disp = [s.velocity[0] * rem, s.velocity[1] * rem, s.velocity[2] * rem]; s.accel = [s.accel[0], s.gravityY, s.accel[2]]; tv = rem; }
          } else { rem = 0; skip = true; }                                // not reached this tick
        }
      }
      // The line probe: always with 0x80 (after a floor bounce too), unless the floor ended the pass or it is done
      // (D4:L116615-116724).
      if (!s.done && (m.flags & MOTION.LINE_PROBE) !== 0 && !skip) {
        ran = true;
        const end: Vec3 = [s.position[0] + disp[0], s.position[1] + disp[1], s.position[2] + disp[2]];
        const hit = world.segment(s.position, end);
        if (!hit) rem = 0;
        else {
          const vy0 = s.velocity[1];
          const entry = entryOf(hit.material, lineEntry);
          lineEntry = entry; lineHit = hit.material;
          if ((m.flags & MOTION.IMPACT_SOUND) !== 0) speed = len(s.velocity);
          const e = entry?.bounce ?? m.bounce;
          const r = reflect(s.velocity, hit.normal);
          s.velocity = [r[0] * e, r[1] * e, r[2] * e];
          const d: Vec3 = [hit.point[0] - s.position[0], hit.point[1] - s.position[1], hit.point[2] - s.position[2]];
          const ld = len(d), span = len(disp);
          rem *= span > 0 ? 1 - ld / span : 0;
          const back = ld > 0 ? Math.min(1, 1 - s.halfHeight / ld) : 1;   // backed off half the height along the way
          s.position = [s.position[0] + d[0] * back, s.position[1] + d[1] * back, s.position[2] + d[2] * back];
          // At rest on ground by the speed BEFORE the bounce's vy (D4:L116694-116700).
          if (hit.normal[1] > 0.3 && vy0 <= 0 && rest(s.velocity)) { s.done = true; disp = [0, 0, 0]; }
          else {
            disp = [s.velocity[0] * rem, s.velocity[1] * rem, s.velocity[2] * rem];
            if (hit.normal[1] > 0.3) { s.accel = [s.accel[0], s.gravityY, s.accel[2]]; tv = rem; }
          }
        }
      }
      if (!ran) rem = 0;
    }
  }
  s.position = [s.position[0] + disp[0], s.position[1] + disp[1], s.position[2] + disp[2]];
  const bounces: MotionBounce[] = [];
  if (floorHit !== null || lineHit !== null) {
    const entry = floorEntry ?? lineEntry;
    bounces.push({
      point: [...s.position], material: (floorEntry ? floorHit : lineEntry ? lineHit : floorHit ?? lineHit)!, speed, entry, sequence: entry?.sequence ?? m.sequence,
    });
  }
  const t = tv;
  if ((m.flags & MOTION.TERMINAL) === 0 || s.velocity[1] >= 0) {
    s.velocity = [s.velocity[0] + s.accel[0] * t, s.velocity[1] + s.accel[1] * t, s.velocity[2] + s.accel[2] * t];
  } else {
    s.velocity = [s.velocity[0] + s.accel[0] * dt, s.velocity[1] + dt * s.accel[1] * terminalFactor(s.velocity[1], m.terminal), s.velocity[2] + s.accel[2] * dt];
  }
  turn(m, s, dt, disp);
  return bounces;
}

/**
 * LATER 1952 batch 4's review, finding 1: the original's tick turns the euler in the command block itself (+0x68,
 * D4:L116818, L116830) and begin resets it only under 0x100 (D4:L117431-117435), so a second run of the same block (the
 * next casing of `shell_eject`) starts where the last left it; the page starts each run at the file's bytes. Batch 5b's
 * read (research 89 s16; reading, pending review): each run is a POOLED instance with its own buffer -- a start reuses the first idle one as it
 * stands or clones a busy one's live bytes (`FUN_00271e00`, `FUN_0026e850`) -- so the carried euler is the instance's.
 * Owed: the pool built (LATER 1952 batch 5d) and a capture.
 */
export const MOTION_RERUN_EULER_PLACEHOLDER = 'theFileEachRun' as const;

/** Whether the tick writes the node's rotation: only roll and tumble do (`FUN_00332d00` D4:L116819, L116831). */
export function motionWritesRotation(flags: number): boolean {
  return (flags & (MOTION.ROLL | MOTION.TUMBLE)) !== 0;
}

/** The tick's rotation block, after the flight (D4:L116798-116833): roll, then tumble. */
function turn(m: ObjectMotion, s: MotionState, dt: number, disp: Vec3): void {
  if ((m.flags & MOTION.ROLL) !== 0) {
    // M8: the current rate times the tick's final displacement (0 at rest), no dt, no acceleration (D4:L116813-116820).
    s.euler = [s.euler[0] + s.tumbleRate * disp[2], s.euler[1], s.euler[2] - s.tumbleRate * disp[0]];
  }
  if ((m.flags & MOTION.TUMBLE) !== 0) {
    const l = len(s.velocity);
    if (l > 1e-9) {
      s.euler = [s.euler[0] + dt * s.tumbleRate * (s.velocity[2] / l), s.euler[1], s.euler[2] - dt * s.tumbleRate * (s.velocity[0] / l)];
    }
    s.tumbleRate += (m.tumble?.accel ?? 0) * dt;
  }
}
