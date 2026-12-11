// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { segmentHits, surfaceMaterial } from '@s2u/scene';
import { roundAdmits } from '../src/round';
import { simMapFromBytes, type SimMap } from '../src/simMap';
import { roundPath, type Vec3 } from '../src/round';

/**
 * LATER 1636 leg C (AK-CLUTTER-r0004: a capture of the original, r0004, MP5 Abandoned, offline, the AK-47; hub
 * D:/s2u-records/AK-CLUTTER-r0004/x/capture/RECORD.md, zip sha256
 * 65770b4a0c7a5c3574fec6ec64724f888af2ff50e79baa56071d8e53808a32a0): the capture's own rounds, fired through the port's
 * MP5 hull and clutter by `roundPath`. Each launch point and line is the RECORD's, taken from the original's projectile:
 * - C-8 (C-10 x4, C-6, C-3, C-2 the same): the launch 0.82 u BEHIND the palm trunk polygon 0x006b696c's plane, the line
 *   meeting that plane 1.29 u along; the original's hit list holds only GRASS ground, 46.7 u on.
 * - C-9 (C-7, C-4, C-1), the control: the launch 0.67 u in FRONT of the far trunk polygon 0x006b4324; the round ends ON
 *   it 1.09 u along (WOOD_THICK, node palmtree).
 * - E-3 (E-4, E-5 round 1): the launch 1.05 u BEHIND the bananatree2 polygon 0x006b6958's plane, met 1.07 u along; the
 *   list holds only GRASS ground, 32.5-32.8 u on.
 * - E-1, the banana's control: the launch 3.29 u in FRONT of 0x006b6958; ends on it 3.69 u along. The RECORD gives E-1's
 *   launch but not its line: taken here toward E-3's logged point on the same polygon (3.58 u), so its distance is
 *   asserted loosely and its owner and material exactly.
 * A dev-disc test: it skips without `SOCOM_DISC`.
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const HAVE_MP5 = !!DISC && existsSync(resolve(DISC, 'RUN', 'MP5.ZDB'));
const HAVE_MP72 = !!DISC && existsSync(resolve(DISC, 'RUN', 'MP72.ZDB'));

const unit = (from: Vec3, to: Vec3): Vec3 => {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const l = Math.hypot(...d);
  return [d[0] / l, d[1] / l, d[2] / l];
};

describe.skipIf(!HAVE_MP5)(`LATER 1636 leg C: AK-CLUTTER-r0004's rounds on MP5${HAVE_MP5 ? '' : ' (SOCOM_DISC absent)'}`, () => {
  let cached: SimMap | null = null;
  const map = (): SimMap => (cached ??= simMapFromBytes(new Uint8Array(readFileSync(resolve(DISC, 'RUN', 'MP5.ZDB'))), 'RUN/MP5.ZDB'));
  const fire = (from: Vec3, toward: Vec3) => {
    const m = map();
    const pen = (mat: number | undefined) => surfaceMaterial(mat ?? 0, m.defaultMaterial).penetration;
    const path = roundPath(m.grid, from, unit(from, toward), 400, pen, 0);
    const said = JSON.stringify(path.struck.map((s) => [s.owner, surfaceMaterial(s.material ?? 0, m.defaultMaterial).name, +s.distance.toFixed(2)]));
    const name = (s: { material?: number } | null) => (s ? surfaceMaterial(s.material ?? 0, m.defaultMaterial).name : null);
    return { path, said, name };
  };

  it('C-8: launched behind the palm trunk polygon, the round passes it and stops on GRASS ground 46.7 u on', () => {
    const { path, said, name } = fire([1175.051, 147.275, 731.381], [1217.431, 131.548, 719.532]);
    expect(path.struck.some((s) => /palmtree/.test(s.owner ?? '')), `struck ${said}`).toBe(false);
    expect(name(path.hit), `struck ${said}`).toBe('GRASS');
    expect(Math.abs(path.hit!.distance - 46.7), `struck ${said}`).toBeLessThan(1);
  });

  it('C-9 (the control): launched in front of the far trunk polygon, the round stops on it, WOOD_THICK, 1.09 u along', () => {
    const { path, said, name } = fire([1173.199, 147.559, 731.351], [1174.269, 147.377, 731.231]);
    expect(path.hit?.owner ?? '', `struck ${said}`).toMatch(/palmtree/);
    expect(name(path.hit), `struck ${said}`).toBe('WOOD_THICK');
    expect(Math.abs(path.hit!.distance - 1.09), `struck ${said}`).toBeLessThan(0.05);
  });

  it('E-3: launched behind the bananatree2 polygon, the round passes it and stops on GRASS ground 32.5-32.8 u on', () => {
    const { path, said, name } = fire([943.078, 114.752, 813.667], [943.347, 114.617, 812.644]);
    expect(path.struck.some((s) => /bananatree2/.test(s.owner ?? '')), `struck ${said}`).toBe(false);
    expect(name(path.hit), `struck ${said}`).toBe('GRASS');
    // The port's ground lies 32.38 u on, 0.12 u short of the capture's 32.5-32.8 (the review's probe): asserted within 1 u.
    expect(path.hit!.distance, `struck ${said}`).toBeGreaterThan(31.5);
    expect(path.hit!.distance, `struck ${said}`).toBeLessThan(33.8);
  });

  it("E-1 (the banana's control): launched in front of the same polygon, the round stops on it, WOOD_THICK", () => {
    const { path, said, name } = fire([945.539, 114.111, 809.857], [943.347, 114.617, 812.644]);
    expect(path.hit?.owner ?? '', `struck ${said}`).toMatch(/bananatree2/);
    expect(name(path.hit), `struck ${said}`).toBe('WOOD_THICK');
    expect(Math.abs(path.hit!.distance - 3.6), `struck ${said}`).toBeLessThan(0.5);
  });
});

/**
 * LATER 1636 leg C's review, finding 1 -- the controller's ruling (a), 2026-11-27: rounds follow the reading on r0004's
 * ADDED patch nodes too (one-sided: the patch builds them with the base constructor `FUN_00316e30`, which clears `+0x80`
 * bit 1, D:L215827-215828; research 85 s5.1, 383 s3), where the grenade's flight keeps them two-sided as a named
 * departure (`@s2u/scene` GRENADE_PATCH_NODE_SIDES_READING). Its consequence, named: MP72's face-down patch quad
 * `worldmodel/r0004@0x2d78d4` (faces -y at y 243.91) no longer stops a round fired down onto it; the round goes on to
 * `tower/di_top` below. The line is one the quad is FIRST on, two-sided (the narrow re-review's N3: at the quad's centre
 * the face-down underside of `tower/di_bell`, a hull node, comes first).
 * Reading, not measured: the AK-HULL-r0004 capture's patch-quad leg settles it (and the grenade's departure with it).
 */
describe.skipIf(!HAVE_MP72)(`LATER 1636 leg C: MP72's r0004 patch quad met from above${HAVE_MP72 ? '' : ' (SOCOM_DISC absent)'}`, () => {
  it('a round fired straight down at (1532.4, 263.9, 1314.3) passes the patch quad and stops on tower/di_top', () => {
    const m = simMapFromBytes(new Uint8Array(readFileSync(resolve(DISC, 'RUN', 'MP72.ZDB'))), 'RUN/MP72.ZDB');
    const pen = (mat: number | undefined) => surfaceMaterial(mat ?? 0, m.defaultMaterial).penetration;
    // Two-sided, the quad is the first face on this line, 20 u down (the before-state, so the pin is not vacuous).
    const two = segmentHits(m.grid, [1532.4, 263.9, 1314.3], [1532.4, 63.9, 1314.3], roundAdmits).map((h) => h.owner.path);
    expect(two[0]).toContain('r0004@0x2d78d4');
    const path = roundPath(m.grid, [1532.4, 263.9, 1314.3], [0, -1, 0], 200, pen, 0);
    const said = JSON.stringify(path.struck.map((s) => [s.owner, +s.distance.toFixed(2)]));
    expect(path.struck.some((s) => (s.owner ?? '').includes('r0004@0x2d78d4')), `struck ${said}`).toBe(false);
    expect(path.hit?.owner ?? '', `struck ${said}`).toMatch(/tower\/di_top/);
  });
});
