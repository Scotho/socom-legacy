import type { CmdBytes, Vec3 } from './effects';

/**
 * PARTICLE-WIND (LATER 2517; research 89 s25): the world's wind -- the vector every particle's friction stage pulls its
 * velocity toward (r0004 `FUN_003458c0` D4:L246993-247021, `effectParticles` `pullTowardWind`) and a debris fragment's
 * drag does (`FUN_003271d0` D:L225244-225247, `glassFragments` `stepGlassFragment`). The world holds one at +0xc0
 * (r0001 `DAT_0045c380`, r0004 `DAT_0045f750`), 0x68 bytes:
 *
 * - **made** with the world (its constructor's reset, r0001 `FUN_0031b130` called at D:L221283; r0004 `FUN_00338740`
 *   D4:L239364-239388, called at D4:L242384): `createWorldWind`;
 * - **ticked** once a world update with the frame's time (r0001 `FUN_0031b350` D:L218362-218466 from the world's update
 *   D:L220544; r0004 `FUN_00338960` D4:L239450-239554 from D4:L241634): `tickWind`, which first moves any goal
 *   (r0001 `FUN_0031b1b0` D:L218304-218357; r0004 `FUN_003387c0` D4:L239392-239446): `tickWindGoal`;
 * - **set** by the `WIND` script command (set 0 command 75; its tick r0001 0x31b770 / r0004 0x338d80 lies outside both
 *   decompilations -- read from the atlas's matched source, `gamez/znode/node_world.cpp:1478-1534`): `applyWindCommand`.
 *
 * Nothing else writes it: the decompilations read the world's +0xc0..+0x127 only in the two steps (r0004 D4:L246345-246346
 * and D4:L247012; r0001 D:L225244-225245), and no network message carries it -- each console's wind is its own.
 * r0004's three functions are r0001's line for line (their addresses aside). Readings, pending review; the step's pull
 * itself is capture-scored (`particleWindCapture.test.ts`).
 *
 * The arithmetic is single precision in the order the matched source (byte-exact) gives, each step rounded by
 * `Math.fround` (`WIND_F32_ROUNDING_READING`).
 */

/**
 * WIND_F32_ROUNDING_READING: how each single-precision step of the wind rounds. `Math.fround` rounds to nearest (ties to
 * even); the EE's FPU rounds toward zero (research 200 s1.3, as `GLASS_FRAGMENT_F32_ROUNDING_READING`), its int-to-float
 * conversion of `rand()` included, and the game's `sinf` / `cosf` are its own library's where these are `Math.sin` /
 * `Math.cos` rounded -- so a value can differ from the original's in its last bit [reading: 'nearest'; settles: the
 * steps chopped as `packages/ui/src/text/f32.ts` does, pinned against a trace of the wind at `*(0x45f750) + 0xc0`].
 */
export const WIND_F32_ROUNDING_READING = 'nearest' as const;

/**
 * WIND_RAND_PLACEHOLDER: the stream the wind's three draws a tick come from. The original's is the game's one shared
 * newlib `rand()` (r0001 `FUN_00197740` D:L14524-14536; `glassFragments` `NewlibRand`), whose state when the wind draws
 * depends on every draw before it -- on each console its own, so no two players saw the same gusts. Nothing here can know
 * it [placeholder: 'pageStream' -- each page its own newlib stream, seeded by one word of the page's
 * `crypto.getRandomValues` when its effects are made, never a draw of its `Math.random` (viewer `effects.ts`
 * `windStreamForPage`); a capture of the wind over a whole round would show its walk, not the state].
 */
export const WIND_RAND_PLACEHOLDER = 'pageStream' as const;

const F = Math.fround;
/** An f32 constant by its bits, as the instructions load it. */
const bits = (b: number): number => new Float32Array(new Uint32Array([b]).buffer)[0]!;
/** 2^-31 (0x30000000): `rand()` to [0, 1). */
const R31 = bits(0x30000000);
/** 3.1415927 and 6.2831855 as f32 (0x40490fdb, 0x40c90fdb): a turned speed's half turn; the azimuth's whole turn. */
const HALF_TURN = bits(0x40490fdb);
const TURN = bits(0x40c90fdb);
/** 0.011111111 (1/90) as f32: the zenith to the vector's height. */
const PER_90 = F(0.011111111);
/** A goal's time at or under this is taken at once (`t > 0.01f`, the matched source's `CmdTickWind`). */
const GOAL_TIME = F(0.01);

/** The air with no wind: what a particle system built alone, the still-air seam and a fragment handed none pull toward. */
export const STILL_AIR: Readonly<Vec3> = [0, 0, 0];

/** One of the wind's three wandering offsets: its value, its range, and its rate a second. */
export interface WindOffset { value: number; min: number; max: number; rate: number }

/** The world's wind (+0xc0, 0x68 bytes); each field's offset in it. */
export interface WorldWind {
  /** +0x0..+0x8: the wind, what the steps read. */
  vector: Vec3;
  /** +0x10..+0x18: the goals a `WIND` command sets (radians, radians, units a second). */
  azimuthGoal: number; zenithGoal: number; speedGoal: number;
  /** +0x1c..+0x24: each goal's rate, (goal - now) / time. */
  azimuthGoalRate: number; zenithGoalRate: number; speedGoalRate: number;
  /** +0x28..+0x30: the steady azimuth, zenith and speed. */
  azimuth: number; zenith: number; speed: number;
  /** +0x34/+0x38/+0x3c with its rate at +0x4c; +0x40/+0x44/+0x48 with +0x50; +0x54..+0x60. */
  azimuthOffset: WindOffset; zenithOffset: WindOffset; speedOffset: WindOffset;
  /** +0x64..+0x67: which goal still moves, and whether any does. */
  tickAzimuth: boolean; tickZenith: boolean; tickSpeed: boolean; tickGoal: boolean;
}

/**
 * The wind as the world makes it (the reset, r0001 `FUN_0031b130` D:L218276-218298): azimuth and zenith 0 and their
 * goals 0, speed 8 and its goal 8; the azimuth's offset 0 in +-0.7853982 (0xbf490fdb / 0x3f490fdb) at 0.2617994
 * (0x3e860a92) a second, the zenith's 0 in the same range at 0.0872665 (0x3db2b8c2), the speed's 3 in -7.5..9 at 3; no
 * goal ticking. The reset writes neither the vector, nor the goals' rates, nor the three goals' own flags: they are 0 here,
 * and nothing reads them before they are written -- the first tick writes the vector, and both `WIND` commands on the disc
 * (flags 0x1ff) write every goal's rate and flag before the goal's tick reads them (research 89 s25.3).
 */
export function createWorldWind(): WorldWind {
  return {
    vector: [0, 0, 0],
    azimuthGoal: 0, zenithGoal: 0, speedGoal: 8,
    azimuthGoalRate: 0, zenithGoalRate: 0, speedGoalRate: 0,
    azimuth: 0, zenith: 0, speed: 8,
    azimuthOffset: { value: 0, min: bits(0xbf490fdb), max: bits(0x3f490fdb), rate: bits(0x3e860a92) },
    zenithOffset: { value: 0, min: bits(0xbf490fdb), max: bits(0x3f490fdb), rate: bits(0x3db2b8c2) },
    speedOffset: { value: 3, min: -7.5, max: 9, rate: 3 },
    tickAzimuth: false, tickZenith: false, tickSpeed: false, tickGoal: false,
  };
}

/** One goal's move: on by its rate times `dt`. */
const stepped = (now: number, rate: number, dt: number): number => F(now + F(rate * dt));
/** Whether a goal is reached: at or past it on the side the rate's sign moves toward. */
const reached = (value: number, rate: number, goal: number): boolean => (rate > 0 ? goal <= value : value <= goal);

/**
 * The goals' tick (r0001 `FUN_0031b1b0` D:L218304-218357): each goal still moving -- azimuth, zenith, speed in turn --
 * moved by its rate and stopped on its goal; the wind keeps ticking goals while any moves.
 */
export function tickWindGoal(w: WorldWind, dt: number): void {
  // Written in place, no object a goal a tick (the review's finding 5).
  if (w.tickAzimuth) {
    const v = stepped(w.azimuth, w.azimuthGoalRate, dt);
    if (reached(v, w.azimuthGoalRate, w.azimuthGoal)) { w.azimuth = w.azimuthGoal; w.tickAzimuth = false; } else w.azimuth = v;
  }
  if (w.tickZenith) {
    const v = stepped(w.zenith, w.zenithGoalRate, dt);
    if (reached(v, w.zenithGoalRate, w.zenithGoal)) { w.zenith = w.zenithGoal; w.tickZenith = false; } else w.zenith = v;
  }
  if (w.tickSpeed) {
    const v = stepped(w.speed, w.speedGoalRate, dt);
    if (reached(v, w.speedGoalRate, w.speedGoal)) { w.speed = w.speedGoal; w.tickSpeed = false; } else w.speed = v;
  }
  w.tickGoal = w.tickAzimuth || w.tickZenith || w.tickSpeed;
}

/**
 * An offset's wander (D:L218379-218424 for the three): one draw `r` of `rand()` moves it by dt x (rate x (2 r 2^-31 -
 * 1)), the product's order the matched source's (`node_world.cpp:1541-1546`), then it is held under its upper bound and
 * above its lower, in that order.
 */
function wander(o: WindOffset, dt: number, r: number): void {
  const unit = F(F(2 * F(R31 * F(r))) - 1);
  const v = F(o.value + F(dt * F(o.rate * unit)));
  const under = v < o.max ? v : o.max;
  o.value = under > o.min ? under : o.min;
}

/**
 * The wind's tick (r0001 `FUN_0031b350` D:L218362-218466): the goals first while any moves; three draws -- the
 * azimuth's offset, the zenith's, the speed's; then the azimuth, zenith and speed, each steady part plus its offset. A
 * speed below zero is turned (its size, the azimuth half a turn on); the zenith is held to +-90; the azimuth brought into
 * [0, 2pi) by whole turns. The vector is (-sin az, zenith / 90, -cos az), its horizontal part scaled by 1 - |zenith / 90|,
 * all of it times the speed: by default toward -z, its speed 8 plus an offset wandering in -7.5..9, 0.5 to 17 units a
 * second. `rand` is the stream's `rand()`, 0 .. 2^31 - 1 (`WIND_RAND_PLACEHOLDER`).
 */
export function tickWind(w: WorldWind, dt: number, rand: () => number): void {
  const step = F(dt);
  if (w.tickGoal) tickWindGoal(w, step);
  wander(w.azimuthOffset, step, rand());
  wander(w.zenithOffset, step, rand());
  wander(w.speedOffset, step, rand());
  let azimuth = F(w.azimuth + w.azimuthOffset.value);
  let zenith = F(w.zenith + w.zenithOffset.value);
  let speed = F(w.speed + w.speedOffset.value);
  if (speed < 0) { speed = -speed; azimuth = F(azimuth + HALF_TURN); }
  zenith = zenith < 90 ? zenith : 90;
  zenith = zenith > -90 ? zenith : -90;
  if (azimuth < 0) { while (azimuth < 0) azimuth = F(azimuth + TURN); }
  else while (azimuth >= TURN) azimuth = F(azimuth - TURN);
  const x = -F(Math.sin(azimuth)), z = -F(Math.cos(azimuth));
  const y = F(PER_90 * zenith);
  const scale = y >= 0 ? F(1 - y) : F(1 + y);
  // Into the wind's own vector, no array a game frame (the review's finding 5); its readers copy it (`setWind`).
  w.vector[0] = F(F(x * scale) * speed);
  w.vector[1] = F(y * speed);
  w.vector[2] = F(F(z * scale) * speed);
}

/**
 * `WIND` (set 0 command 75, 0x44 bytes; research 89 s25.3): what it sets (+4, a u16 of flags) and each setting -- the
 * azimuth and zenith goals in radians (the script's degrees made radians when it was read), the speed's, each with its
 * time; each offset's range and rate (as the script gave them: not converted).
 */
export interface WindCommand {
  flags: number;
  azimuth: number; azimuthTime: number;
  zenith: number; zenithTime: number;
  speed: number; speedTime: number;
  azimuthOffset: [number, number]; azimuthOffsetRate: number;
  zenithOffset: [number, number]; zenithOffsetRate: number;
  speedOffset: [number, number]; speedOffsetRate: number;
}

/** `WIND`'s bytes (the matched source's `_zanim_cmd_wind`, `node_world.cpp:1376-1393`): +4 flags, then fifteen f32 from +8. */
export function decodeWindCommand(c: CmdBytes): WindCommand {
  return {
    flags: c.u16(4),
    azimuth: c.f32(0x08), azimuthTime: c.f32(0x0c),
    zenith: c.f32(0x10), zenithTime: c.f32(0x14),
    speed: c.f32(0x18), speedTime: c.f32(0x1c),
    azimuthOffset: [c.f32(0x20), c.f32(0x24)], azimuthOffsetRate: c.f32(0x28),
    zenithOffset: [c.f32(0x2c), c.f32(0x30)], zenithOffsetRate: c.f32(0x34),
    speedOffset: [c.f32(0x38), c.f32(0x3c)], speedOffsetRate: c.f32(0x40),
  };
}

/**
 * `WIND`'s tick on the world's wind (r0001 0x31b770, outside the decompilation: the matched source's `CmdTickWind`,
 * `node_world.cpp:1478-1534`; a reading from that source alone): flag 1 the azimuth's goal, 2 the zenith's, 4 the
 * speed's -- each reached over its time when that is over 0.01 s (the rate (goal - now) / time, its goal ticking), else
 * taken at once; 0x8 / 0x10 the azimuth offset's range / rate, 0x20 / 0x40 the zenith's, 0x80 / 0x100 the speed's. An
 * offset already outside a new range is brought into it by the next tick's hold. Done at once.
 */
export function applyWindCommand(w: WorldWind, cmd: WindCommand): void {
  if (cmd.flags & 0x1) {
    w.azimuthGoal = cmd.azimuth;
    if (cmd.azimuthTime > GOAL_TIME) { w.azimuthGoalRate = F(F(w.azimuthGoal - w.azimuth) / cmd.azimuthTime); w.tickGoal = true; w.tickAzimuth = true; }
    else w.azimuth = w.azimuthGoal;
  }
  if (cmd.flags & 0x2) {
    w.zenithGoal = cmd.zenith;
    if (cmd.zenithTime > GOAL_TIME) { w.zenithGoalRate = F(F(w.zenithGoal - w.zenith) / cmd.zenithTime); w.tickGoal = true; w.tickZenith = true; }
    else w.zenith = w.zenithGoal;
  }
  if (cmd.flags & 0x4) {
    w.speedGoal = cmd.speed;
    if (cmd.speedTime > GOAL_TIME) { w.speedGoalRate = F(F(w.speedGoal - w.speed) / cmd.speedTime); w.tickGoal = true; w.tickSpeed = true; }
    else w.speed = w.speedGoal;
  }
  if (cmd.flags & 0x8) { w.azimuthOffset.min = cmd.azimuthOffset[0]; w.azimuthOffset.max = cmd.azimuthOffset[1]; }
  if (cmd.flags & 0x10) w.azimuthOffset.rate = cmd.azimuthOffsetRate;
  if (cmd.flags & 0x20) { w.zenithOffset.min = cmd.zenithOffset[0]; w.zenithOffset.max = cmd.zenithOffset[1]; }
  if (cmd.flags & 0x40) w.zenithOffset.rate = cmd.zenithOffsetRate;
  if (cmd.flags & 0x80) { w.speedOffset.min = cmd.speedOffset[0]; w.speedOffset.max = cmd.speedOffset[1]; }
  if (cmd.flags & 0x100) w.speedOffset.rate = cmd.speedOffsetRate;
}

