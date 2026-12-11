import { add, dot, scale, sub, type Vec3 } from './editMesh';

/**
 * The Noise, Terrace and Ramp brushes' shapes (browser adaptations, FG.R2 -- the game has no editor; the Forge's owner
 * (crispy, OT.R112), 2026-12-07: "sure add those", of Noise, Ramp and Terrace), shared by a displacement's grid
 * (`./displacement` `sculpt`) and a mesh's own points (`./meshSculpt` `sculptPoints`).
 */

/** A lattice point's value, -1..1, the same for the same point and seed every time (an integer hash). */
function lattice(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1442695041) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

const fade = (t: number): number => t * t * (3 - 2 * t);

/** Value noise at `p` (one lattice cell a unit), -1..1, smooth between the lattice points. */
function valueNoise(p: readonly number[], seed: number): number {
  const x0 = Math.floor(p[0]!), y0 = Math.floor(p[1]!), z0 = Math.floor(p[2]!);
  const fx = fade(p[0]! - x0), fy = fade(p[1]! - y0), fz = fade(p[2]! - z0);
  const at = (i: number, j: number, k: number): number => lattice(x0 + i, y0 + j, z0 + k, seed);
  const ix = (j: number, k: number): number => at(0, j, k) + (at(1, j, k) - at(0, j, k)) * fx;
  const iy = (k: number): number => ix(0, k) + (ix(1, k) - ix(0, k)) * fy;
  return iy(0) + (iy(1) - iy(0)) * fz;
}

/**
 * Noise's bumps at `p` (map units), about `size` across, -1..1: two octaves, the finer at a third the weight -- the same
 * for the same place and seed, so a stroke over ground already roughened deepens the bumps it made.
 */
export function brushNoise(p: readonly number[], size: number, seed = 0): number {
  const s = size > 0 ? 1 / size : 1;
  const q = scale(p, s);
  return 0.67 * valueNoise(q, seed) + 0.33 * valueNoise(add(scale(q, 2.03), [17.1, 5.3, 11.7]), seed + 1);
}

/** Terrace: height `h` (along the way up) snapped to the nearest multiple of `step`. */
export const terraceHeight = (h: number, step: number): number => (step > 0 ? Math.round(h / step) * step : h);

/**
 * Ramp: the point on the line `from`..`to` beside `p` (its ends past them), and how far `p` is from the line across --
 * square to `up` -- what the falloff reads, so the ramp is as wide as the brush.
 */
export function rampPoint(p: readonly number[], from: readonly number[], to: readonly number[], up: readonly number[]): { q: Vec3; across: number } {
  const flat = (v: readonly number[]): Vec3 => sub(v, scale(up, dot(v, up)));
  const run = flat(sub(to, from));
  const len2 = dot(run, run);
  const t = len2 > 1e-12 ? Math.max(0, Math.min(1, dot(flat(sub(p, from)), run) / len2)) : 0;
  const q = add(from, scale(sub(to, from), t));
  const off = flat(sub(p, q));
  return { q, across: Math.hypot(off[0], off[1], off[2]) };
}
