import { describe, expect, it } from 'vitest';
import { BoxGeometry, Frustum, Matrix4, MeshBasicMaterial, OrthographicCamera } from 'three';
import { HeldBandMesh, heldBandDrawn, heldBandDrawnFrom, setHeldBandEye, type HeldBand } from '../src/heldBand';

/**
 * R610 (`../src/heldBand.ts`): the band test is the world's (`lodOpacity` / `lodDrawn` / `scaledRangeSq`), it rides a copy
 * (`clone`, as `cloneHeld` makes another player's weapon), and it gates three's draw question (`intersectsFrustum`).
 */
const near: HeldBand = { band: { nearFade: [0, 0], farFade: [60, 60] }, at: [0, 0, 0], last: false };
const far: HeldBand = { band: { nearFade: [60, 60], farFade: [800, 800] }, at: [0, 0, 0], last: true };
const eyeAt = (x: number, magnification = 1) => ({ x, y: 0, z: 0, magnification });
const o = { x: 0, y: 0, z: 0 };

describe('R610: the held band test', () => {
  it('near copy draws inside 60 u, the far copy from 60 u; the far (last) copy stays past 800 u (H92), the near never past 60', () => {
    expect(heldBandDrawn(near, o, eyeAt(2))).toBe(true);
    expect(heldBandDrawn(far, o, eyeAt(2))).toBe(false);
    expect(heldBandDrawn(near, o, eyeAt(100))).toBe(false);
    expect(heldBandDrawn(far, o, eyeAt(100))).toBe(true);
    expect(heldBandDrawn(far, o, eyeAt(5000))).toBe(true);
    expect(heldBandDrawn(near, o, eyeAt(5000))).toBe(false);
  });

  it('the zoom scales the range as the world does (range^2 / magnification): at 9x, 150 u acts as 50 u', () => {
    expect(heldBandDrawn(near, o, eyeAt(150, 9))).toBe(true);
    expect(heldBandDrawn(far, o, eyeAt(150, 9))).toBe(false);
  });

  it('a copy keeps the class and the band; intersectsFrustum answers the band first', () => {
    const m = new HeldBandMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
    m.userData.heldBand = far;
    const copy = m.clone();
    expect(copy).toBeInstanceOf(HeldBandMesh);
    expect(copy.userData.heldBand).toEqual(far);
    copy.updateMatrixWorld(true);
    const cam = new OrthographicCamera(-10, 10, 10, -10, 0.1, 10000); cam.position.set(0, 0, 5); cam.updateMatrixWorld(true);
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    setHeldBandEye(copy, { x: 0, y: 0, z: 5 }, 1);                       // the copy is its own scene root here
    expect(copy.intersectsFrustum(frustum)).toBe(false);                   // 5 u away: the far copy is out of its band
    setHeldBandEye(copy, { x: 0, y: 0, z: 100 }, 1);
    expect(copy.intersectsFrustum(frustum)).toBe(true);                    // 100 u: in band, and inside the frustum
  });

  it('from a held matrix (Xbox Lite, R618 (3)): the node origin moved by the matrix, the same answer', () => {
    const atNode: HeldBand = { ...far, at: [1, 0, 0] };
    const m = new Matrix4().makeTranslation(500, 0, 0).elements;          // the weapon held 500 u along x
    expect(heldBandDrawnFrom(atNode, m, { x: 500, y: 0, z: 0 })).toBe(false);   // 1 u from the node: far copy out
    expect(heldBandDrawnFrom(atNode, m, { x: 400, y: 0, z: 0 })).toBe(true);    // 101 u: far copy in
    expect(heldBandDrawnFrom({ ...near, at: [1, 0, 0] }, m, { x: 500, y: 0, z: 0 })).toBe(true);
  });

  it('R643 (T3): the zoom scales the band edge as sqrt(m) -- at 3.0x the near copy at 100 u, the far copy at 107 u', () => {
    // The original: GetScaledRangeSquared (FUN_00291e30 D4:L144853-144857) multiplies range^2 by camera +0x2c8 = 1 / m, so
    // the 60 u edge moves to 60 * sqrt(m): 60.6 / 95.8 / 105.0 u at 1x / 2.5x / 3.0x in AK105-BAND-r0004 (the range
    // origin's residue apart). The port's held test passes range^2 through the same scaledRangeSq (LOD_SCALE_READING).
    expect(heldBandDrawn(near, o, eyeAt(100, 3))).toBe(true);
    expect(heldBandDrawn(far, o, eyeAt(100, 3))).toBe(false);
    expect(heldBandDrawn(near, o, eyeAt(107, 3))).toBe(false);
    expect(heldBandDrawn(far, o, eyeAt(107, 3))).toBe(true);
    expect(heldBandDrawn(near, o, eyeAt(94, 2.5))).toBe(true);    // 60 * sqrt(2.5) = 94.9
    expect(heldBandDrawn(far, o, eyeAt(96, 2.5))).toBe(true);
  });
});
