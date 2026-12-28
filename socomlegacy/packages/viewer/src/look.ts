import { GAME_FRAME_DT, SEAL_TUNING } from '@s2u/scene';
import { STICK_PRESET_CUSTOM, stickTunersOfPreset, stickWordsOfSliders, type StickSliders } from '@s2u/ui';
import { MAP_FOV, type Fov } from './accuracy';

/**
 * The look law (web research 83): how SOCOM II turns a right stick into a turn and a pitch, and the view's two screen
 * shifts -- the explosion / machine-gun shake and the view bob -- read from `game/analysis/socom2_game.elf.decomp.c`
 * and the console's own RAM at the spawn (`logs/parity/spawn_pcsx2.rdram`). Everything here is pure or a small state
 * machine; `camera.ts` (`FlyCamera`, walking) drives it.
 *
 * ```
 * FUN_002da930 (decomp 179484-179878), the pad reader, the right stick (the pad object +0x2ac..0x2d1; the dump's 0x84a13c)
 *   v = (127.5 - byte) / 127.5                                    -1..1 (right and up are the minus side of the byte)
 *   |v| < 0.3 -> 0                                                  the dead zone, per axis (+0x2b0 = 0.3)
 *   v = sign * (|v| - 0.3) / 0.7, clamped to 1                      the rescale (+0x2c8 = 1)
 *   FUN_002da200 mode 1 (DAT_003df240 = 1): r = 1 unless one axis' integer part beats the other's, then minor/major;
 *     both axes x sqrt(1 + |r|), clamped -- so below full push each axis is x sqrt 2 (+0x2c9 = 1)
 *   v = sign * |0.65 * v^3|                                         the curve (+0x2b8 = 0.65, +0x2bc = 3, +0x2d0/1 = 1)
 *   the ramp (+0x2ca = 1, +0x2cc = 0.75): |v| grows at most dt + (1 - dt) * 0.13 * (1 - 0.75), x 1 / (0.75 + 0.5),
 *     a frame; it falls at once, and a reversal starts from 0
 * FUN_005966a0 (decomp 453753-453875), the SEAL's controls
 *   turn = v.x * 1.72 (DAT_00650630), pitch = v.y * 1.72 (DAT_00650628; DAT_003df198 = +1, not inverted)
 *   [the throttle turn/pitch_throttle_a/b only when DAT_0066b3e8 -- 0 on the dump: off]
 *   both / the scope's magnification (FUN_005be660: 1 unscoped); x 0.2 more in view mode 4 (DAT_00650638)
 *   the game's view modes 1-3 (its first person and the night vision), moving: the bob (below)
 * FUN_00550ef0 (decomp 418340): the angular velocity actor+0x48 = turn_maxrate 2 x the turn axis (research 22: 128.1
 *   deg/s at full push = 2 x 0.65 x 1.72 rad/s, to the tenth)
 * FUN_00594600 (decomp 452781-452958): pitch += pitch_rate 0.85 x axis x dt toward a limit and not past it; a pitch
 *   outside the stance's limits comes back at 0.5 rad/s; +-1.4 rad in any case
 * ```
 */

/** The right stick's pad-reader settings on the console (the spawn dump; `FUN_002da6c0`'s preset 0 writes them). */
export interface StickConfig {
  /** `+0x2b0`: the per-axis dead zone. */
  deadZone: number;
  /** `+0x2b8`: the curve's gain (`FUN_002da800` reads it as the options slider at 0.5 -- the middle). */
  gain: number;
  /** `+0x2bc`: the curve's power. */
  exponent: number;
  /** `+0x2cc`: the ramp's setting. */
  ramp: number;
}

export const RIGHT_STICK: StickConfig = { deadZone: 0.3, gain: 0.65, exponent: 3, ramp: 0.75 };

/** What the tuners are read from (`@s2u/ui` `UiVarManager`, the session's or a card's): a var by name. */
export interface StickTunerVars { find(name: string): { value: unknown } | undefined }

/**
 * CONTROLLER OPTIONS (OT.R72, LATER 315-318): the look stick's words as the stored options leave them -- `UIStoreOptions`
 * (`FUN_0027b960`) runs `SetStickPreset` (`FUN_0027b790`), which under CUSTOM writes the stored preset's three sliders
 * (`@s2u/ui` `stickTunersOfPreset`), and each slider's watcher writes the stick's word (`stickWordsOfSliders`; the power
 * the preset's 3, which no watcher writes). CUSTOM (`stick_preset` 3) keeps the sliders as stored, `vars`; with none
 * stored, the boot's preset (RECRUIT). RECRUIT's words are the console's dump bit for bit (`RIGHT_STICK`, research 204).
 */
export function lookStickOf(stickPreset: number, vars: StickTunerVars | null | undefined): StickConfig {
  const real = (name: string): number | undefined => {
    const v = vars?.find(name)?.value as { type?: unknown; value?: unknown } | undefined;
    return v?.type === 'real' && typeof v.value === 'number' ? v.value : undefined;
  };
  let sliders: StickSliders | null = null;
  if (stickPreset > 0 && stickPreset < STICK_PRESET_CUSTOM) sliders = stickTunersOfPreset(stickPreset);
  else if (stickPreset >= STICK_PRESET_CUSTOM) {
    const s = real('STICK_SENSITIVITY'), i = real('STICK_INERTIA'), d = real('STICK_DEADZONE');
    if (s !== undefined && i !== undefined && d !== undefined) sliders = { sensitivity: s, inertia: i, deadZone: d };
  }
  // RECRUIT (and CUSTOM with nothing stored, the boot's preset): its round trip is the dump's words bit for bit.
  if (!sliders) return RIGHT_STICK;
  const w = stickWordsOfSliders(sliders, RIGHT_STICK.exponent);
  return { deadZone: w.deadZone, gain: w.gain, exponent: w.exponent, ramp: w.ramp };
}

/** A stick's full-push turn, rad/s: `turn_maxrate` x its gain x 1.72 (`MAX_YAW_RATE` at RECRUIT's 0.65). */
export function maxYawRateOf(stick: StickConfig): number {
  return SEAL_TUNING.turnMaxRate * stick.gain * LOOK_GAIN;
}

/** A stick's full-push pitch, rad/s: `pitch_rate` x its gain x 1.72 (`MAX_PITCH_RATE` at RECRUIT's 0.65). */
export function maxPitchRateOf(stick: StickConfig): number {
  return SEAL_TUNING.pitchRate * stick.gain * LOOK_GAIN;
}

/**
 * A held turret's `RATES` (`@s2u/scene` `TurretDef.rates`). r0004's turret tick `FUN_003cb550` sets the gun's yaw speed to
 * RATES YAW x the player's turn axis and its pitch speed to RATES PITCH x the player's pitch speed (D4:L326018-326026) --
 * so on a gun the yaw rate stands where `turn_maxrate` does on foot, and the pitch rate multiplies `pitch_rate`'s.
 * [reading, pending review; research 215 section 4]
 */
export interface MountRates { readonly yaw: number; readonly pitch: number }

/** `DAT_00650630` / `DAT_00650628` on the dump: the controls' look gain, the same for the turn and the pitch. */
export const LOOK_GAIN = 1.72;
/** The turn axis at full push: 0.65 x 1.72 = 1.118, research 22's measured axis at |rx - 0x80| = 127. */
export const FULL_AXIS = RIGHT_STICK.gain * LOOK_GAIN;
/** The full-push turn, rad/s: `turn_maxrate` x 1.118 = 2.236 (128.1 deg/s). */
export const MAX_YAW_RATE = SEAL_TUNING.turnMaxRate * FULL_AXIS;
/** The full-push pitch, rad/s: `pitch_rate` x 1.118 = 0.950 (54.4 deg/s). */
export const MAX_PITCH_RATE = SEAL_TUNING.pitchRate * FULL_AXIS;
/** `FUN_00594600`: a pitch outside the limits comes back at this, rad/s (`param_1 * 0.5`). */
export const PITCH_RETURN = 0.5;

/**
 * LATER 351 (research 84 section 17): the exertion's pitch throttle -- the controller's `+0x138`, the pad's processed pitch
 * axis v.y (`FUN_002c6280` -> `FUN_002c65b0`, after the pad reader's dead zone, curve x gain and ramp), stored
 * (D:L453772-453773) before the look's x `LOOK_GAIN` (D:L453774) and its / magnification (`FUN_005be660`,
 * D:L453807-453812; x 0.2 more in view state 4, D:L453813-453816) -- from a pitch rate: |rate| x `magnification` /
 * (`pitch_rate` x `LOOK_GAIN`), clamped to 1. `magnification` is the look's own divisor (`1 / zoom.lookScale()`; the
 * page passes the zoom on screen: LATER 476). No stick gain in the divisor: RECRUIT's full push reads 0.65 (was /
 * `MAX_PITCH_RATE`, which carries RECRUIT's 0.65 and read it as 1).
 */
export function pitchStickOf(pitchRate: number, magnification = 1, mount: MountRates | null = null): number {
  return Math.min(1, (Math.abs(pitchRate) * magnification) / (SEAL_TUNING.pitchRate * (mount?.pitch ?? 1) * LOOK_GAIN));
}

/** The turn axis (`+0x23c`) from a turn rate: over `turn_maxrate` on foot, over the gun's own rate on a turret (`MountRates`). */
export function turnStickOf(yawRate: number, mount: MountRates | null = null): number {
  return yawRate / (mount?.yaw ?? SEAL_TUNING.turnMaxRate);
}

/**
 * LATER 476 (LATER 351's review, F2; research 84 sections 11, 17): the throttle in a view -- the look divides the stored
 * `+0x138` (x `LOOK_GAIN`) by `FUN_005be660`'s zoom, the view state's own `ZoomMode[state - 4]` (not the zoom eased on
 * screen), and by 5 more in view state 4 (`FUN_005b90f0`, `DAT_00650638`; D:L453807-453816) -- `Zoom.lookScale()` --
 * so the magnification `pitchStickOf` multiplies back is `1 / lookScale`.
 */
export function pitchStickInView(pitchRate: number, view: { lookScale(): number }, mount: MountRates | null = null): number {
  const s = view.lookScale();
  return pitchStickOf(pitchRate, s > 0 ? 1 / s : 1, mount);
}

/** `FUN_00594600`: the pitch never passes this, rad, alive (`0x3fb33333`). */
export const PITCH_HARD = 1.4;

/**
 * PRONE-TILT-2 (1) (research 217 s7.6; reading, pending review): what `FUN_00594600`'s prone lean reads.
 * `'saved-floor'`: the floor normal saved at `actor+0x1344..+0x134c` -- the floor record's normal (`actor+0x400` +
 * 0x10), copied by `FUN_0059b440` on a tick the body stands on the floor (D:L456525-456533; called from `FUN_005af930`
 * D:L466809, which skips it through a list of actions and posture 4, D:L466760-466788, and in `DAT_003deca0`,
 * D:L466808; `FUN_0059b440` skips it in the dive, D:L456503, and when `FUN_0059acd0` answers for the floor's owner,
 * D:L456529-456530), set to `DAT_003f64e0` (up) at the body's creation (D:L419834-419836). The port keeps it as
 * `./mover` `Walker.floorNormal`, written where the mover stands on a floor (the placing, each ground sub-step's end,
 * the landing) and held in the air; the facing is the mover's when the command's look is gated (the actor's matrix
 * `+0x28` before the command's turn). [reading: the port writes the saved normal where its mover stands on a floor,
 * not once a tick from the floor record, so a still body on a moving floor keeps the normal its last step stood on;
 * the skipped actions are not mapped to the port's.] `'level'`: no lean, as before. Settled by a PINE read of
 * `actor+0x1344..+0x134c` and `ctrl+0x130` prone on M51's incline, facing up, down and across it, the stick held up
 * and down.
 */
export type ProneAimLean = 'saved-floor' | 'level';
export const PRONE_AIM_LEAN_READING = 'saved-floor' as ProneAimLean;

/**
 * `FUN_00594600`'s prone branch (D:L452839-452884), degrees: the model's forward (`DAT_003f6500`, (0, 0, -1) at run
 * time, research 181) turned by the actor's matrix (the facing `yaw`, degrees, yaw 0 looking down -z: (-sin, 0,
 * -cos)), its dot `d` with the saved floor normal (`actor+0x1344..+0x134c`, D:L452840-452867), `|d|` (`FUN_001b3620`
 * clears the sign bit), its `acos` (`FUN_001b38b0` calls `FUN_001aed50`, fdlibm's `acosf`; 0 at or past 1, pi at or
 * under -1, D:L452868-452877), the term `pi/2 - acos|d|`, negated when `d` is over 0 (D:L452878-452881) -- added to
 * both prone limits (D:L452882-452883). Facing up a slope the normal leans against the facing (`d` under 0), so the
 * limits rise by the slope; down it they fall; across it they stand. Only prone (`+0x174` 2, D:L452817, D:L452839);
 * the caller adds it (`./net/lookGate` `aimPitchLimitsOf`).
 */
export function proneAimLean(normal: readonly number[], yaw: number): number {
  const r = (yaw * Math.PI) / 180;
  const d = normal[0]! * -Math.sin(r) + normal[2]! * -Math.cos(r);
  const a = Math.abs(d);
  const acosA = a >= 1 ? 0 : a <= -1 ? Math.PI : Math.acos(a);
  const term = Math.PI / 2 - acosA;
  return ((d > 0 ? -term : term) * 180) / Math.PI;
}
/** `DAT_00650638`, and the move axes' own x 0.2 in any scoped view mode (`FUN_005966a0`). */
export const SCOPE_SLOW = 0.2;

const clamp1 = (v: number): number => (v < -1 ? -1 : v > 1 ? 1 : v);

/** `FUN_002da930`'s dead zone and rescale on one axis. */
export function deadZone(v: number, zone: number = RIGHT_STICK.deadZone): number {
  if (Math.abs(v) < zone) return 0;
  return clamp1((v > 0 ? v - zone : v + zone) / (1 - zone));
}

/**
 * `FUN_002da200` in mode 1: the ratio of the two axes when one's integer part (0 or 1) is the larger, else 1, and both
 * axes times sqrt(1 + |ratio|), clamped. The integer parts are the decompilation's `(int)` casts; research 22's four
 * clean holds fit only with them (a float compare would leave a pure turn at x 1 and +96 at 0.31, not the 0.879 read).
 */
export function circle(x: number, y: number): [number, number] {
  const ix = Math.trunc(Math.abs(x)), iy = Math.trunc(Math.abs(y));
  let r = 1;
  if (iy < ix) r = y / x;
  else if (ix < iy) r = x / y;
  const f = Math.sqrt(Math.abs(r) + 1);
  return [clamp1(x * f), clamp1(y * f)];
}

/** `FUN_002da930`'s curve: sign x |gain x v^exponent|. */
export function curve(v: number, cfg: StickConfig = RIGHT_STICK): number {
  return Math.sign(v) * Math.abs(cfg.gain * Math.pow(v, cfg.exponent));
}

/**
 * The stick, one frame, from the raw pair (x right, y up, -1..1) to the pad reader's output before its ramp: the dead
 * zone, the rescale, the circle and the curve.
 */
export function stickCurve(x: number, y: number, cfg: StickConfig = RIGHT_STICK): [number, number] {
  const [cx, cy] = circle(deadZone(x, cfg.deadZone), deadZone(y, cfg.deadZone));
  return [curve(cx, cfg), curve(cy, cfg)];
}

/** The pad reader's curve on a stick already past its dead zone (0..1 per axis): the mouse's virtual stick. */
export function pushCurve(x: number, y: number, cfg: StickConfig = RIGHT_STICK): [number, number] {
  const [cx, cy] = circle(clamp1(x), clamp1(y));
  return [curve(cx, cfg), curve(cy, cfg)];
}

/** The ramp's largest growth in one game frame of `dt` seconds (`FUN_002da930`'s loop). */
export function rampStep(dt: number, setting: number = RIGHT_STICK.ramp): number {
  let step = dt <= 1 ? dt + (1 - dt) * (1 - (setting * 0.13 + 0.87)) : 1;
  if (setting > 0.5) step *= 1 / (setting + 0.5);
  return step;
}

/**
 * The ramp a second at the game's frame: `rampStep(GAME_FRAME_DT) / GAME_FRAME_DT` = 0.05183 a frame of 525/15734 s
 * = **1.5532** -- a flick to full push reaches the full 0.65 in 12.5 frames, 0.42 s (research 180 section 1.1, its V1
 * section 8.3; the frame: research 180 section 0, research 208). `FUN_002da930`'s dt operand is the frame's measured
 * dt (D:L179774-179776, via `FUN_002d9e40` <- `CCoreState_Tick` D:L50795); the pad reset `FUN_002dba60` primes it with
 * a literal 1/30 (0x2dbae8, 0x2dbb18). It was `RAMP_PER_SECOND_READING`, 60 x `rampStep(1/60)` = 2.334 (0.28 s), on a
 * 60 Hz frame read before the frame was measured (research 83 section 8.1). MISSION R8 -- a known deviation the owner
 * ruled (2026-10-04, "agreed on hybrid. make this a known deviation"; research 208 section 9): the walk runs
 * `LookLaw.frame` every drawn frame (`./camera`), the pad read each time and the ramp grown by this times the frame's
 * dt, so it is full in 0.65 / 1.5532 = 0.4185 s instead of on the original's 13th frame (0.43 s), without the
 * original's per-frame stair-steps; one call at `GAME_FRAME_DT` is exactly the game's `rampStep(GAME_FRAME_DT)`.
 */
export const RAMP_PER_SECOND = rampStep(GAME_FRAME_DT) / GAME_FRAME_DT;

/** `RAMP_PER_SECOND` for a stick's own ramp setting (`+0x2cc`, ACCELERATION's watcher: 1 - the slider). */
export function rampPerSecondOf(stick: StickConfig): number {
  return rampStep(GAME_FRAME_DT, stick.ramp) / GAME_FRAME_DT;
}

/** One axis of the ramp: `prev` the last output, `v` this frame's curve, `step` the growth allowed. */
export function ramp(prev: number, v: number, step: number): number {
  const sign = v < 0 ? -1 : 1;
  const from = sign * prev <= 0 ? 0 : prev;
  return clamp1(step + Math.abs(from) < Math.abs(v) ? sign * step + from : v);
}

/** `turn_throttle_a/b`, `pitch_throttle_a/b`: linear to (a, b), then linear to (1, 1). Off on the console. */
export function throttle(v: number, [a, b]: readonly [number, number]): number {
  const m = Math.abs(v);
  return Math.sign(v) * (m <= a ? m * (b / a) : b + (1 - b) * ((m - a) / (1 - a)));
}

/**
 * `FUN_00594600`, one frame: the pitch (rad, up positive) moved at `rate` rad/s toward the limit it points at and
 * stopped there, pulled back at 0.5 rad/s when outside `[min, max]` (a stance change), and held within +-1.4.
 */
export function stepPitch(pitch: number, rate: number, dt: number, min: number, max: number): number {
  let p = pitch;
  if (rate > 0 && p < max) p = Math.min(p + rate * dt, max);
  else if (rate < 0 && p > min) p = Math.max(p + rate * dt, min);
  if (p > max) p = Math.max(max, p - PITCH_RETURN * dt);
  else if (p < min) p = Math.min(min, p + PITCH_RETURN * dt);
  return Math.max(-PITCH_HARD, Math.min(PITCH_HARD, p));
}

/**
 * A mouse's pitch step under `stepPitch`'s rule: toward the limit it points at and not past it, never further out of
 * limits it is already outside (the pull back is `stepPitch`'s, in the frame).
 */
export function nudgePitch(pitch: number, delta: number, min: number, max: number): number {
  if (delta > 0 && pitch < max) return Math.min(pitch + delta, max);
  if (delta < 0 && pitch > min) return Math.max(pitch + delta, min);
  return pitch;
}

/**
 * The magnification's hold on the look: `FUN_005966a0` divides both axes by the scope's zoom (`FUN_005be660`, 1 when
 * not scoped: the first-person view modes 1-3 change nothing), and view mode 4 (the 9x, `FUN_005448a0`) by 5 more.
 */
export function zoomScale(magnification: number, mode4 = false): number {
  const m = magnification > 0 ? magnification : 1;
  return (1 / m) * (mode4 ? SCOPE_SLOW : 1);
}

// ---- The mouse: the viewer's own mapping (research 83 section 7) --------------------------------------------------

/**
 * `raw`: a mouse count is an angle, `sensitivity` x `MOUSE_RADIANS_PER_COUNT` -- no curve, no cap, no ramp; the default.
 * `stick`: the mouse is the game's right stick -- its speed over the last few frames is a push (full push at
 * `MOUSE_FULL_PUSH` counts a second x `sensitivity`), through the circle, the player's stick curve, the ramp and the stick's own full-push cap (128 deg/s at RECRUIT).
 */
export type MouseLaw = 'raw' | 'stick';

/**
 * The anchor of the default: one inch of an 800-DPI mouse turns as far as one second of the full stick, 128.1 deg --
 * 0.160 deg a count, the fly camera's own 0.0028 rad a pixel to 0.2 %.
 */
export const MOUSE_FULL_PUSH = 800;
export const MOUSE_RADIANS_PER_COUNT = MAX_YAW_RATE / MOUSE_FULL_PUSH;
/** The `stick` law's speed window, seconds: a mouse reports in bursts, a stick does not. */
const MOUSE_WINDOW = 0.05;

export interface LookOptions {
  mouse: MouseLaw;
  /** A multiplier on the default mapping: 1 is one inch at 800 DPI = one second of full stick. */
  sensitivity: number;
  /**
   * `game`: the mouse's y moves the pitch at `pitch_rate / turn_maxrate` (0.425) of what its x turns -- the game's
   * anisotropy, the ratio a stick has at every push. `uniform`: one angle a count on both axes (the PC shooter's).
   */
  pitchRatio: 'game' | 'uniform';
  /** Pushing up (or moving the mouse away) looks down. The game's default (`DAT_003df198 = +1`) is not inverted. */
  invertPitch: boolean;
  /** `turn/pitch_throttle`: the game's own option, off on the console (`DAT_0066b3e8 = 0`). */
  throttle: boolean;
  /** CONTROLLER OPTIONS' look stick (`lookStickOf`): its dead zone, gain, power and ramp; RECRUIT's by default. */
  stick: StickConfig;
}

export const DEFAULT_LOOK: LookOptions = { mouse: 'raw', sensitivity: 1, pitchRatio: 'game', invertPitch: false, throttle: false, stick: RIGHT_STICK };

/** The ratio of the pitch to the turn a stick gives at any push: `pitch_rate / turn_maxrate`. */
export const PITCH_PER_YAW = SEAL_TUNING.pitchRate / SEAL_TUNING.turnMaxRate;

/** One frame's look, in the viewer's frame: `yaw` rad/s (left positive, as `Pose.yaw` grows), `pitch` rad/s up. */
export interface LookRates { yaw: number; pitch: number }

/**
 * The look law with its state: the pad reader's ramp and the mouse's speed. `frame` takes the stick (and the arrow
 * keys, a full push) and returns the rates; `mouse` returns a raw mouse's angles at once and feeds the `stick` law.
 */
export class LookLaw {
  private opts: LookOptions = { ...DEFAULT_LOOK };
  private scale = 1;
  /** The ramp's last output per axis (the pad object's +0x238 / +0x23c). */
  private prev: [number, number] = [0, 0];
  private mount: MountRates | null = null;
  /** Mouse counts since the last frame, and their windowed speed (counts a second), for the `stick` law. */
  private counts: [number, number] = [0, 0];
  private speed: [number, number] = [0, 0];
  /** The turn axis last frame (ctrl+0x10's sign flipped to the viewer's: right positive), for `lookState`. */
  private axis_: [number, number] = [0, 0];

  options(): LookOptions {
    return { ...this.opts };
  }

  setOptions(opts: Partial<LookOptions>): void {
    this.opts = { ...this.opts, ...opts };
    if (!(this.opts.sensitivity > 0)) this.opts.sensitivity = 1;
    this.counts = [0, 0];
    this.speed = [0, 0];
  }

  /** The scope (`zoomScale`): 1 unscoped, the weapon's `ZoomModeN` when scoped (the M4A1's 1.5 and 2.5). */
  setZoom(magnification: number, mode4 = false): void {
    this.scale = zoomScale(magnification, mode4);
  }

  zoom(): number {
    return this.scale;
  }

  /** The held turret's rates, or null on foot. */
  setMount(rates: MountRates | null): void {
    this.mount = rates;
  }

  /** The stick's full-push rates now, rad/s, before the zoom: on foot or on the held turret. */
  fullPush(): { yaw: number; pitch: number } {
    const stick = this.opts.stick, m = this.mount;
    return { yaw: m ? m.yaw * stick.gain * LOOK_GAIN : maxYawRateOf(stick), pitch: maxPitchRateOf(stick) * (m?.pitch ?? 1) };
  }

  /**
   * The pad's pitch axis last frame as `FUN_005b9280`'s stick follow reads it (`ctrl+0x138 x DAT_003df198`): the pad
   * reader's ramped push on y, before the gain 1.72 and the zoom, up positive (the invert applied) -- 0.65 at full push.
   * The raw mouse feeds no stick, so it reads 0 under it (PF-06; research 202 section 2.5).
   */
  pitchAxis(): number {
    return this.prev[1];
  }

  /** The game's turn and pitch axes last frame, after the gain and the zoom: x right, y up (1.118 at full push). */
  axis(): [number, number] {
    return [...this.axis_];
  }

  /** Forgets the ramp and the mouse's speed (a new walk, a lost focus). */
  reset(): void {
    this.prev = [0, 0];
    this.counts = [0, 0];
    this.speed = [0, 0];
    this.axis_ = [0, 0];
  }

  /**
   * A mouse move in counts (x right, y down, the browser's `movementX/Y`). The `raw` law answers the angles now --
   * yaw left positive, pitch up positive, radians; the `stick` law keeps the counts for `frame` and answers 0, 0.
   */
  mouse(dx: number, dy: number): [number, number] {
    if (this.opts.mouse === 'stick') {
      this.counts[0] += dx;
      this.counts[1] += dy;
      return [0, 0];
    }
    const k = MOUSE_RADIANS_PER_COUNT * this.opts.sensitivity * this.scale;
    const ky = k * (this.opts.pitchRatio === 'game' ? PITCH_PER_YAW : 1) * (this.opts.invertPitch ? -1 : 1);
    return [-dx * k, -dy * ky];
  }

  /**
   * One frame of `dt` seconds: the stick (x right, y up, raw -1..1; the arrow keys are a full push) through the pad
   * reader, the gain, the throttle when on and the zoom, and the `stick` law's mouse beside it (the larger push on
   * each axis). Returns the rates: yaw = -turn_maxrate x axis (right turns to a smaller yaw), pitch = pitch_rate x axis;
   * on a turret by its own rates (`MountRates`).
   */
  frame(dt: number, stickX: number, stickY: number): LookRates {
    let [x, y] = stickCurve(stickX, this.opts.invertPitch ? -stickY : stickY, this.opts.stick);
    if (this.opts.mouse === 'stick' && dt > 0) {
      const k = 1 - Math.exp(-dt / MOUSE_WINDOW);
      this.speed[0] += (this.counts[0] / dt - this.speed[0]) * k;
      this.speed[1] += (this.counts[1] / dt - this.speed[1]) * k;
      this.counts = [0, 0];
      const full = MOUSE_FULL_PUSH / this.opts.sensitivity;
      const ratio = this.opts.pitchRatio === 'game' ? 1 : 1 / PITCH_PER_YAW;
      // A browser adaptation: the mouse's push takes the player's stick curve (the preset's or LOOK SPEED's gain and its
      // power), as the pad's does; its ramp follows the stick already. No dead zone: a mouse has no rest drift.
      const [mx, my] = pushCurve(this.speed[0] / full, (-this.speed[1] * ratio * (this.opts.invertPitch ? -1 : 1)) / full, this.opts.stick);
      if (Math.abs(mx) > Math.abs(x)) x = mx;
      if (Math.abs(my) > Math.abs(y)) y = my;
    }
    const step = rampPerSecondOf(this.opts.stick) * Math.max(0, dt);
    this.prev = [ramp(this.prev[0], x, step), ramp(this.prev[1], y, step)];
    let [ax, ay] = [this.prev[0] * LOOK_GAIN, this.prev[1] * LOOK_GAIN];
    if (this.opts.throttle) {
      ax = throttle(ax, SEAL_TUNING.turnThrottle);
      ay = throttle(ay, SEAL_TUNING.pitchThrottle);
    }
    ax *= this.scale;
    ay *= this.scale;
    this.axis_ = [ax, ay];
    const m = this.mount;
    return { yaw: -(m?.yaw ?? SEAL_TUNING.turnMaxRate) * ax + 0, pitch: SEAL_TUNING.pitchRate * (m?.pitch ?? 1) * ay + 0 };
  }
}

// ---- The screen shifts: the shake and the bob (research 83 sections 5, 6) -----------------------------------------

/** The PS2 frame the offsets are counted in (`FUN_00294070`: added to the screen centre of a 640 x 448 frame). */
export const SCREEN = { width: 640, height: 448 } as const;
/** `FUN_002915a0` / `FUN_00291550`: an offset is held within +-200 pixels. */
export const SCREEN_OFFSET_LIMIT = 200;

/**
 * One shake (`FUN_002994e0`'s eight arguments): per axis the amplitude in PS2 pixels (`base` plus up to 0.99 x `rand`),
 * its fall a frame (`decr`), and the swing's rate in degrees a second (`dps`) -- `ScreenShake`'s `xaxis` / `yaxis`
 * in a weapon's `zweapon.rdr` stance, or the camera's three explosion presets.
 */
export interface ShakeAxis { base: number; rand: number; decr: number; dps: number }
export interface Shake { x: ShakeAxis; y: ShakeAxis }

/** The camera's presets (its constructor, decomp 142906-142929: +0x50, +0x70, +0x90). */
export const EXPLOSION_SHAKES: readonly Shake[] = [
  { x: { base: 6, rand: 1, decr: 2, dps: 2000 }, y: { base: 6, rand: 0.5, decr: 2, dps: 250 } },
  { x: { base: 20, rand: 10, decr: 2, dps: 2000 }, y: { base: 10, rand: 5, decr: 2, dps: 2000 } },
  { x: { base: 60, rand: 30, decr: 4, dps: 1000 }, y: { base: 55, rand: 15, decr: 4, dps: 1150 } },
];

/**
 * `zweapon.rdr`'s `ScreenShake` on the M60E3, the M63A and the two turrets (every stance). Started per own round only for the M60E3
 * and the M63A (BUG-L250): the turrets' ids are class 0xcd, which `FUN_005c5340`'s gate refuses (D:L324331-324352, 479252-479253).
 */
export const MACHINE_GUN_SHAKE: Shake = {
  x: { base: 1, rand: 1, decr: 1, dps: 1600 }, y: { base: 1, rand: 1, decr: 1, dps: 2400 },
};

/**
 * `FUN_00550ef0` (decomp 418098-418110): an explosion within 100 units shakes with the big preset, within 200 the
 * middle, within 600 the small (`DAT_0064fc88/90/98` = 100^2, 200^2, 600^2); farther, none.
 */
export function explosionShake(distance: number): Shake | null {
  if (distance < 100) return EXPLOSION_SHAKES[2]!;
  if (distance < 200) return EXPLOSION_SHAKES[1]!;
  if (distance < 600) return EXPLOSION_SHAKES[0]!;
  return null;
}

/**
 * The game's screen shake (`FUN_002994e0` starts one, `FUN_00299c40` swings it each frame): x = A cos(phase), y = A
 * sin(phase), the phases at their `dps`, each amplitude falling by `decr` a frame; the phases start where the swing
 * is 0 (x 90 or 270 deg, y 0 or 180, a coin each), so a shake starts centred. A new shake only takes over when both its
 * amplitudes beat the running ones; its rates and falls never lower the running ones. `decr` is a game frame's
 * (`FUN_00299c40` runs once a frame of `GAME_FRAME_DT` = 525/15734 s: research 180 U4, research 208), so the viewer
 * falls by `decr` x dt / `GAME_FRAME_DT` -- 4 a frame is 120 pixels a second for the big preset (PF-02; it was
 * dt x 60 on a 60 Hz frame read before the frame was measured, twice as fast): the continuous per-second equivalent
 * MISSION R8 rules (a known deviation, research 208 section 9; the original falls in once-a-frame steps).
 */
export class ScreenShake {
  private ampX = 0;
  private ampY = 0;
  private phaseX = 90;
  private phaseY = 0;
  private rate: [number, number] = [-1, -1];
  private dec: [number, number] = [-1, -1];
  private base: [number, number] = [-1, -1];
  private rand: [number, number] = [-1, -1];
  private active = false;

  constructor(private readonly random: () => number = Math.random) {
    this.settle();
  }

  /** `FUN_002994e0`. */
  start(shake: Shake): void {
    let [bx, by] = [shake.x.base, shake.y.base];
    const rate: [number, number] = [Math.max(shake.x.dps, this.rate[0]), Math.max(shake.y.dps, this.rate[1])];
    const takes = this.ampX < bx && this.ampY < by;
    if (bx <= this.ampX) bx = this.base[0];
    if (by <= this.ampY) by = this.base[1];
    this.dec = [Math.max(shake.x.decr, this.dec[0]), Math.max(shake.y.decr, this.dec[1])];
    this.rate = rate;
    this.base = [bx, by];
    this.rand = [shake.x.rand, shake.y.rand];
    if (!takes) return;
    this.ampX = Math.max(this.ampX, bx + this.rand[0] * Math.floor(this.random() * 100) * 0.01);
    this.ampY = Math.max(this.ampY, by + this.rand[1] * Math.floor(this.random() * 100) * 0.01);
    this.active = true;
  }

  /** `FUN_00299c40`: one frame, the offset (x right, y down, PS2 pixels). */
  step(dt: number): [number, number] {
    if (!this.active) return [0, 0];
    this.phaseX += dt * this.rate[0];
    if (this.phaseX > 360) this.phaseX -= 360;
    this.phaseY += dt * this.rate[1];
    if (this.phaseY > 360) this.phaseY -= 360;
    const out: [number, number] = [
      this.ampX * Math.cos((this.phaseX * Math.PI) / 180), this.ampY * Math.sin((this.phaseY * Math.PI) / 180),
    ];
    const frames = dt / GAME_FRAME_DT;                              // game frames in dt (research 180 U4)
    this.ampX = Math.max(0, this.ampX - this.dec[0] * frames);
    this.ampY = Math.max(0, this.ampY - this.dec[1] * frames);
    if (this.ampX === 0 && this.ampY === 0) this.settle();
    return out;
  }

  /** The amplitudes left, PS2 pixels (the hook's). */
  amplitude(): [number, number] {
    return [this.ampX, this.ampY];
  }

  private settle(): void {
    this.active = false;
    this.rate = [-1, -1];
    this.dec = [-1, -1];
    this.base = [-1, -1];
    this.rand = [-1, -1];
    this.ampX = 0;
    this.ampY = 0;
    this.phaseX = this.random() < 0.5 ? 270 : 90;
    this.phaseY = this.random() < 0.5 ? 180 : 0;
  }
}

/**
 * The view bob (`FUN_005966a0`, decomp 453823-453849; `BOBBING_FIRSTPERSON`): in the game's first-person view modes,
 * moving, the view drops by amplitude x cos(phase) PS2 pixels (`FUN_005b90c0` into the offset `FUN_005b9030` zeroes
 * each frame, handed to the camera's y), and the phase grows by the move stick's push x `Walk_Rate` (`Crawl_*` prone) a
 * second -- 15 rad/s is 2.4 swings a second at a full stick, 6 pixels either way. The push is one axis' when the
 * other is 0, else the mean of the two. Standing still the offset is 0 at once and the phase is kept. It runs in view
 * modes 1-3 only (decomp 453829: first person and the night vision; not a scope) -- `./zoom` `eyeBob`.
 */
export class ViewBob {
  private phase = 0;

  /** One frame: the move stick (either sign), prone or not; the vertical offset, PS2 pixels down. */
  step(dt: number, moveX: number, moveY: number, prone: boolean): number {
    const x = Math.abs(moveX), y = Math.abs(moveY);
    if (x === 0 && y === 0) return 0;
    const push = x === 0 ? y : y === 0 ? x : (x + y) / 2;
    const bob = SEAL_TUNING.bobbing;
    const out = Math.cos(this.phase) * (prone ? bob.crawlAmplitude : bob.walkAmplitude);
    this.phase += push * dt * (prone ? bob.crawlRate : bob.walkRate);
    if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
    return out;
  }

  reset(): void {
    this.phase = 0;
  }
}

/**
 * A PS2 screen offset as a three.js view offset (`PerspectiveCamera.setViewOffset`) on a frame of `aspect`: the
 * console adds it to the projection's centre (`FUN_00294070` D:L138944-138945, `cam+0x478 + cam+0x480`), whose scale
 * across is `cam+0x290` x `cam+0x470`, both handed to `FUN_001c0410` (D:L138943-138944): `cam+0x290` = `cam+0x4b0` x
 * 1 / tan(`cam+0xe0`) (`FUN_002915f0` D:L137507-137515), `cam+0x4b0` = `DAT_004a44c4` >> 1 = 320, half the frame's 640
 * (D:L138780); `cam+0x470` = `DAT_004a44a8` (D:L138758; 1.0 in every video mode, `FUN_003b14a0`), x the scope's
 * magnification when scoped (`FUN_0029b2f0` D:L142703) -- which the page's camera carries in `Zoom.fov` instead. So a
 * PS2 pixel across moves the picture tan(hfov) / 320 in tangent (/ the magnification, scoped; research 381 section 2's
 * premise, reading, pending review). The page's camera spans its height at tan(vfov) (the map's vfov,
 * `matchFirearm.ts` `baseFov`; `Zoom.fov` keeps the tangents exact), a page pixel of a frame 448 high being
 * tan(vfov) / 224: a PS2 pixel across is `viewOffsetPerPixelX()` page pixels (1.076 at the maps' fov; LATER 621,
 * research 381 section 2's 2026-11-10 note -- was a fixed 4/3 x 448 / 640 = 0.933, a 4:3 frame's). A pixel down is
 * one page pixel of the 448 (as before). Returns the view offset in a frame 448 high: `[x, y]` to pass with full width
 * `aspect x 448` -- content moves right and down. The reticle's and the HUD's pixel (`reticle.ts`) are not this.
 */
export function viewOffset(offsetX: number, offsetY: number): [number, number] {
  const x = Math.max(-SCREEN_OFFSET_LIMIT, Math.min(SCREEN_OFFSET_LIMIT, offsetX));
  const y = Math.max(-SCREEN_OFFSET_LIMIT, Math.min(SCREEN_OFFSET_LIMIT, offsetY));
  return [-x * VIEW_OFFSET_PER_PIXEL_X, -y];
}

/**
 * Page pixels (of a frame 448 high) per PS2 pixel of screen offset across: (tan(hfov) / 320) / (tan(vfov) / 224), the
 * original's projection's tangent per pixel across over the page camera's per page pixel. `fov` is the map camera's,
 * `accuracy.ts` `MAP_FOV` (the loader's 35 deg exact hfov by every map's record vfov 0.4276, LATER 1765; the record's own
 * hfov 0.6109 is overwritten at load), the one the round's
 * `tangentPerPixel` and the page's `baseFov` read.
 */
export function viewOffsetPerPixelX(fov: Fov = MAP_FOV): number {
  return (Math.tan(fov.hfov) / (SCREEN.width / 2)) / (Math.tan(fov.vfov) / (SCREEN.height / 2));
}
const VIEW_OFFSET_PER_PIXEL_X = viewOffsetPerPixelX();

// ---- The body and the look (research 83 section 3) -----------------------------------------------------------------

/**
 * The walk's look, for the body and its clips (`FlyCamera.lookState`). In SOCOM II the camera's yaw **is** the body's:
 * the stick turns the actor (`actor+0x48`, and `FUN_00297410` puts the camera behind the actor matrix), so `bodyYaw`
 * equals `lookYaw` and there is no twist before the legs turn; the upper body pitches with the look (the aim nodes,
 * `FUN_005df600`, held to the aim cone) unless the clip says `NoPitchtwist`. Turning in place plays no clip standing or
 * crouched (motion.rdr has none); prone, `seal_prone_turn` plays while the turn is not 0 (`FUN_0054aa30`).
 */
export interface LookState {
  /** The look's yaw, degrees (`Pose.yaw`). */
  lookYaw: number;
  /** The body's facing, degrees: the look's yaw in SOCOM II. */
  bodyYaw: number;
  /** The camera's pitch, degrees, up positive: the aim pitch the upper body takes. */
  pitch: number;
  /** The turn, rad/s, left positive (as `Pose.yaw` grows): `turn_maxrate` x the axis. */
  turnRate: number;
  /** The game's turn and pitch axes (x right, y up; 1.118 at full push, after the zoom). */
  axis: [number, number];
  /** The turn is not 0: prone, `seal_prone_turn`. */
  turning: boolean;
  /** The screen offset drawn this frame, PS2 pixels (the shake plus the bob; x right, y down). */
  screen: [number, number];
}

/**
 * The run's bank (`FUN_0057a330`, decomp 439198-439204): a node of the body (`actor+0x2fc`) turned about its forward
 * axis by -0.000375 x the angular velocity x the forward velocity, radians -- 3.1 deg into a full turn at the run.
 * Viewer terms: `turnRate` rad/s left positive, `forwardSpeed` units/s; positive leans right.
 */
export function runningLean(turnRate: number, forwardSpeed: number): number {
  return -0.000375 * turnRate * forwardSpeed;
}

/**
 * `FUN_005df600`'s cone: an aim `yawOffset` degrees off the body and a `pitch` held to the stance's aim limits
 * (`max_aim_yaw` 85, prone `prone_max_aim_yaw` 45; the aim pitches), for a body that must twist to an aim off its
 * facing -- none in the walk, where the offset is always 0.
 */
export function aimTwist(yawOffset: number, pitch: number, prone: boolean): { yaw: number; pitch: number } {
  const yawMax = prone ? SEAL_TUNING.proneAimYaw : SEAL_TUNING.aimYaw;
  const [min, max] = prone ? SEAL_TUNING.proneAimPitch : SEAL_TUNING.aimPitch;
  return { yaw: Math.max(-yawMax, Math.min(yawMax, yawOffset)), pitch: Math.max(min, Math.min(max, pitch)) };
}
