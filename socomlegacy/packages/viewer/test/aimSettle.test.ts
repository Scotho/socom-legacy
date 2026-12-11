import { describe, expect, it } from 'vitest';
import { AIM_DIR_FRAME_READING, AIM_DIR_FALLBACK, AimDirLag, aimDirOf, aimDot } from '../src/aimSettle';

/**
 * LATER 1485 (1a), the aim instrument's direction half (simulation track; reading, pending review; no verdict): r0004's
 * AimWeapon (`FUN_005ae4b0`, r0001 `FUN_005a8790` D:L462951-462970; called in the body's PreTick, D4:L536410) writes
 * `m_aim_dir` (+0x1440) from the held weapon node's posed matrix times a constant vector -- +X -- for the hand byte's
 * fire classes 1 (the primaries, the M203 / MGL / M79 included), 2 (the pistols) and 4 (the LAW / RPG-7); any other
 * class (0 / 3: grenades, charges, gear, turrets, empty) the constant (0, 0, -1). atlas-parity's drift check found
 * r0004 unchanged; atlas-s2d's read names the classes (RESULTS.md ac01af47...).
 */

// The matrices are float32 (three.js `Matrix4.elements` held as `Float32Array`): a float32 tolerance.
const close = (a: readonly number[], b: readonly number[], eps = 1e-6): void => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!), `axis ${i}: ${a[i]} vs ${b[i]}`).toBeLessThan(eps);
};
/** A column-major 4x4 (three.js `Matrix4.elements`) turning +X by `deg` about y, then translated. */
function yRotated(deg: number, t: [number, number, number] = [0, 0, 0]): Float32Array {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return Float32Array.from([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, t[0], t[1], t[2], 1]);
}

describe('LATER 1485 (1a): aim_dir, the posed weapon node\'s +X (AimWeapon FUN_005ae4b0 / FUN_005a8790)', () => {
  it('RED: fire classes 1, 2 and 4 take the matrix\'s +X as a direction (no translation), unit length', () => {
    for (const cls of [1, 2, 4]) {
      close(aimDirOf(yRotated(0), cls), [1, 0, 0]);
      close(aimDirOf(yRotated(90, [5, 6, 7]), cls), [0, 0, -1]);          // the translation never moves a direction
      close(aimDirOf(yRotated(30), cls), [Math.cos(Math.PI / 6), 0, -Math.sin(Math.PI / 6)]);
    }
    const scaled = yRotated(0).map((v, i) => (i < 3 ? v * 2.5 : v)) as Float32Array;
    close(aimDirOf(scaled, 1), [1, 0, 0]);                                  // normalised
  });

  it('RED: any other fire class (0, 3: grenades, charges, gear, turrets, empty) takes the constant (0, 0, -1)', () => {
    expect(AIM_DIR_FALLBACK).toEqual([0, 0, -1]);
    for (const cls of [0, 3, 5]) close(aimDirOf(yRotated(45), cls), [0, 0, -1]);
  });

  it('RED: aimDot is the dot of the two unit vectors (FUN_005e6660, D4:L535837-535843)', () => {
    expect(aimDot([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 12);
    expect(aimDot([1, 0, 0], [0, 0, -1])).toBeCloseTo(0, 12);
    // RIFLE-RANGE-F's resting standing row: m_aim_dir (-0.517, -0.035, -0.855) against m_aim_goal ~(0, 0, -1): ~0.855.
    expect(aimDot([-0.5169836, -0.03482246, -0.8552867], [0, 0.0004296975, -0.9999998])).toBeCloseTo(0.8552, 3);
  });
});

/**
 * LATER 1485 (1a), the one-update lag (measured memory, RIFLE-RANGE-F-RAISE-POSE-r0004 v2's blind SECOND-READ: the
 * weapon part's +0x1c chain composed child-to-root, q as (x, y, z, w), applied to +X, equals `m_aim_dir` of the NEXT
 * row to <= 1.1e-6 on most rows of five trials; every other candidate >= 0.129). AimWeapon runs in the body's PreTick,
 * before the update poses the body (D4:L536410), so the direction an update holds is the pose the LAST update left.
 */
describe('LATER 1485 (1a): aim_dir lags the pose by one update (AimDirLag)', () => {
  it('RED: after update n+1, the held direction is the pose update n left; before any update, none', () => {
    const lag = new AimDirLag();
    expect(lag.value).toBeNull();
    const poses: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, -1], [0.6, 0.8, 0]];
    let posed: [number, number, number] | null = null;   // what the body's matrices hold between updates
    for (let n = 0; n < poses.length; n++) {
      lag.preTick(posed);                                 // the update's start: AimWeapon reads the matrices as they are
      posed = poses[n]!;                                  // then the update poses the body
      expect(lag.value, `after update ${n}`).toEqual(n === 0 ? null : poses[n - 1]);
    }
  });

  it('RED: the held direction is a copy, not the caller\'s array; a null pose holds none', () => {
    const lag = new AimDirLag();
    const p: [number, number, number] = [1, 0, 0];
    lag.preTick(p);
    p[0] = 0;
    expect(lag.value).toEqual([1, 0, 0]);
    lag.preTick(null);
    expect(lag.value).toBeNull();
  });
});

describe('LATER 1485 (1a), the review F1: the latch reads the pose BEFORE the update poses the body (AimDirLag.update)', () => {
  it('update(posed, step): posed is read first, then step runs; the value is the pose as the update started', () => {
    const lag = new AimDirLag();
    let pose: [number, number, number] = [1, 0, 0];
    const order: string[] = [];
    lag.update(() => { order.push('read'); return pose; }, () => { order.push('step'); pose = [0, 1, 0]; });
    expect(order).toEqual(['read', 'step']);
    expect(lag.value).toEqual([1, 0, 0]);            // the pose the LAST update left, not the one this update posed
    lag.update(() => pose, () => { pose = [0, 0, 1]; });
    expect(lag.value).toEqual([0, 1, 0]);
  });
  it('the frame is named (AIM_DIR_FRAME_READING): body, turned into the world by the yaw where it is read', () => {
    expect(AIM_DIR_FRAME_READING).toBe('body');
  });
});
