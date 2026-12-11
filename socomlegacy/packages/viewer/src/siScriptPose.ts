import type { SiQuat } from '@s2u/scene';

/**
 * CMD26-MOTION (`./worldState`, `SI_SCRIPT_MOTION_PLACEHOLDER`): a node's own matrix as `OBJECT_MOTION_SI_SCRIPT` leaves it,
 * and the drawing's move from its rest. Matrices are the scene graph's 16 numbers (`flattenScene`'s `node.matrix` and
 * `world`: the translation at 12..14), the layout three's `Matrix4.elements` holds and `WorldView.moveNode` takes.
 *
 * - The translation: `FUN_003157d0` (D:L215063-215071) writes the node's +0x30..+0x38, its own translation (12..14).
 * - The rotation: `FUN_00315790` -> `FUN_00307170` (D:L215052-215057, D:L206168-206200) writes the 3x3 (0..2, 4..6,
 *   8..10) from the quaternion -- [0] 1 - 2(y^2 + z^2), [1] 2(xy + wz), [2] 2(xz - wy), [4] 2(xy - wz), [5] 1 - 2(z^2 + x^2),
 *   [6] 2(yz + wx), [8] 2(xz + wy), [9] 2(yz - wx), [10] 1 - 2(x^2 + y^2) -- the whole 3x3, so a scale the node held is gone.
 *   It is the same matrix three's `makeRotationFromQuaternion` builds for the same quaternion.
 * - The world: the parent's matrix is the rest's world times the rest's own inverse; the move handed to the drawing is
 *   the new world times the rest's world inverse (a door's delta, `WorldView.moveNode`).
 */

/** a x b, the scene graph's 16-number layout (three's column-major `elements`). */
export function mul16(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

/** The inverse of an affine matrix (3x3 and translation); the identity for a singular one. */
export function invertAffine(m: readonly number[]): number[] {
  const a = m[0]!, b = m[1]!, c = m[2]!, d = m[4]!, e = m[5]!, f = m[6]!, g = m[8]!, h = m[9]!, i = m[10]!;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (det === 0) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const k = 1 / det;
  // The 3x3's inverse (column-major: element [col * 4 + row]).
  const r = [
    A * k, (c * h - b * i) * k, (b * f - c * e) * k,
    B * k, (a * i - c * g) * k, (c * d - a * f) * k,
    C * k, (b * g - a * h) * k, (a * e - b * d) * k,
  ];
  const tx = m[12]!, ty = m[13]!, tz = m[14]!;
  return [
    r[0]!, r[1]!, r[2]!, 0,
    r[3]!, r[4]!, r[5]!, 0,
    r[6]!, r[7]!, r[8]!, 0,
    -(r[0]! * tx + r[3]! * ty + r[6]! * tz), -(r[1]! * tx + r[4]! * ty + r[7]! * tz), -(r[2]! * tx + r[5]! * ty + r[8]! * tz), 1,
  ];
}

/** `FUN_00307170` (D:L206168-206200): the 3x3 of quaternion `q` written into `m` (its translation kept). */
export function setRotation(m: number[], q: SiQuat): number[] {
  const [x, y, z, w] = q;
  const x2 = 2 * x, y2 = 2 * y, z2 = 2 * z;
  m[0] = 1 - y * y2 - z * z2; m[1] = x * y2 + w * z2; m[2] = z * x2 - w * y2;
  m[4] = x * y2 - w * z2; m[5] = 1 - z * z2 - x * x2; m[6] = y * z2 + w * x2;
  m[8] = z * x2 + w * y2; m[9] = y * z2 - w * x2; m[10] = 1 - x * x2 - y * y2;
  return m;
}

/**
 * The node's own matrix with its translation `t` and rotation `q` (null: its rest's 3x3), and the drawing's move from
 * its rest: (world_rest own_rest^-1) own_new world_rest^-1.
 */
export function siPoseDelta(own: readonly number[], world: readonly number[], t: readonly number[], q: SiQuat | null): number[] {
  const local = Array.from(own);
  if (q) setRotation(local, q);
  local[12] = t[0]!; local[13] = t[1]!; local[14] = t[2]!;
  const parent = mul16(world, invertAffine(own));
  return mul16(mul16(parent, local), invertAffine(world));
}
