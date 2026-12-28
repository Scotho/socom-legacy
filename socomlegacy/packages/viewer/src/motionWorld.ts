import { segmentHit, type Grid, type MotionWorld, type Vec3, type WorldPoly } from '@s2u/scene';

/** The floor column's ends, +0x47435000 / 0xc7435000 (`FUN_002f18d0` D4:L196305-196308). */
const FLOOR_COLUMN = 50000;

/**
 * Command 21's probes over a collision grid (r0004 tick `FUN_00261ee0`; research 89 s2): the line probe a segment cast,
 * the floor probe the column's (`FUN_002f18d0`, +-50000): the highest hit at or below `from`, else the lowest above. A polygon's material byte 0 is the effect data's default
 * material (`fallback`); `accept` leaves polygons out (a flight's own node's, D4:L116490-116491). Newell's normal points either way: the one facing where the probe came from. Shared by the
 * page's effect runs (`./effects`) and the world's flights of placed nodes (`./worldState`, LATER 1952 batch 5).
 */
export function motionWorldOf(grid: Grid, fallback: number, accept: (p: WorldPoly) => boolean = () => true): MotionWorld {
  const soil = (byte: number): number => (byte === 0 ? fallback : byte);
  const facing = (n: readonly number[], a: Vec3, b: Vec3): Vec3 => {
    const d = (b[0] - a[0]) * n[0]! + (b[1] - a[1]) * n[1]! + (b[2] - a[2]) * n[2]!;
    return d > 0 ? [-n[0]!, -n[1]!, -n[2]!] : [n[0]!, n[1]!, n[2]!];
  };
  return {
    segment: (a: Vec3, b: Vec3) => {
      const h = segmentHit(grid, a, b, accept);
      return h ? { point: [...h.point], normal: facing(h.normal, a, b), material: soil(h.poly.material) } : null;
    },
    floor: (from: Vec3) => {
      const low: Vec3 = [from[0], -FLOOR_COLUMN, from[2]], high: Vec3 = [from[0], FLOOR_COLUMN, from[2]];
      const h = segmentHit(grid, from, low, accept) ?? segmentHit(grid, from, high, accept);
      // At or below: `FUN_002f1b30` D4:L196371-196388. None: the lowest of the column, whatever height is asked from
      // (`FUN_0033b4b0` D4:L241094-241114 reads x and z; the pick D4:L116499-116513). It stands on it either way: the normal up.
      return h ? { point: [...h.point], normal: facing(h.normal, high, low), material: soil(h.poly.material) } : null;
    },
  };
}

/** Euler angles (x, y, z) in three's 'YXZ' order as a quaternion [x, y, z, w] (`FUN_00325760`'s matrix; research 89 s2). */
export function quatYXZ(e: readonly number[]): [number, number, number, number] {
  const c1 = Math.cos(e[0]! / 2), c2 = Math.cos(e[1]! / 2), c3 = Math.cos(e[2]! / 2);
  const s1 = Math.sin(e[0]! / 2), s2 = Math.sin(e[1]! / 2), s3 = Math.sin(e[2]! / 2);
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3];
}

/** A unit quaternion [x, y, z, w] as 'YXZ' euler angles (`FUN_003253c0` D4:L227664, the inverse of `quatYXZ`). */
export function eulerYXZ(q: readonly number[]): Vec3 {
  const [x, y, z, w] = [q[0]!, q[1]!, q[2]!, q[3]!];
  const m11 = 1 - 2 * (y * y + z * z), m13 = 2 * (x * z + w * y), m21 = 2 * (x * y + w * z), m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - w * x), m31 = 2 * (x * z - w * y), m33 = 1 - 2 * (x * x + y * y);
  const ex = Math.asin(-Math.min(1, Math.max(-1, m23)));
  return Math.abs(m23) < 0.9999999 ? [ex, Math.atan2(m13, m33), Math.atan2(m21, m22)] : [ex, Math.atan2(-m31, m11), 0];
}

/**
 * The tick's height of a node (D4:L116423-116455): its box's extent (max - min, the box's six floats) through the
 * node's 3x3 (row-vector, row-major 4x4 `m`), the y taken, its size.
 */
export function boxHeight(box: readonly number[], m: readonly number[]): number {
  const d = [box[3]! - box[0]!, box[4]! - box[1]!, box[5]! - box[2]!];
  return Math.abs(d[0]! * m[1]! + d[1]! * m[5]! + d[2]! * m[9]!);
}
