import { describe, expect, it } from 'vitest';
import { M67, SEAL_TUNING } from '@s2u/scene';
import { blastKnock, fragmentDamage, type BlastVictim } from '../src/sim';
import { blastPoint, KNOCK_DAMAGE_TO_NEWTONS, KNOCK_GRAVITY_SCALE, KNOCK_PUSH, ROOT_HEIGHT } from '../src/net/blast';

/**
 * LATER 1690 BLAST-KNOCK-HORIZONTAL (simulation track; reading, pending review, plus the capture). The knock's speed is
 * min(100, f x (Gravity / 98.1) x (GetDamage at the feet / 14) x DamageToNewtons / mass 90) (`FUN_0057e770`
 * D:L441053-441068). Gravity and DamageToNewtons are CharacterDynamics +0x0 / +0x4 (r0004 `DAT_0044f5e0` / `DAT_0044f5e4`):
 * the constructor's defaults are 98.1 / 120 (D:L328368-328369), and they are OVERWRITTEN on load from
 * `dynamics.rdr` (r0001 `FUN_0059ba80` D:L456657-456658; r0004 `FUN_005a15a0` D4:L497681-497682): 235 and 360 on the
 * disc (`READERC.ZAR/dynamics.rdr` `gravity`, `DamageToNewtons`; `scene` `SEAL_TUNING`, pinned to the file by
 * `scene/test/tuning.test.ts`). The port took the defaults, so it was short by (235 / 98.1) x (360 / 120) = 7.187.
 * The ATLAS reading (atlas-parity, w-blast-knock-horizontal/reading.md, sha256 0003166ab79a9aaadfdfd28ba0b4cfcd2366
 * 9c94154cbf327693b1de482a66cf) finds no dead-body term in the speed or the rise.
 *
 * Layer (a) of the capture-test rule: the numbers of BLAST-LADDER-EXIT-r0004 (measured, one console, a PC run; on the
 * hub at D:/s2u-records/BLAST-LADDER-EXIT-r0004/x/, zip sha256 0d945469fb506727338d58b4c162d590a9fdbdb8b07f399838fd989f9ef953f2;
 * external, never in git), its two dead bottom-exit rounds with a knock written (blend 44, no top-mount clause):
 * the rest point, the body on the snapshot row, row 2 of the body's matrix on the blast row, the measured knock_vec,
 * and `Fall forward` (fall_dir_raw 0). The tolerance is 2e-3 u/s an axis on the capture's own inputs (the record gives
 * three decimals); on the room's own geometry 0.25 u/s, the residual named below. Report it as "to 2e-3 on x/z": the
 * root height is back-solved from the rise, so the y axis's 2e-3 holds by construction (the residual, LATER 1764).
 */

interface Round {
  name: string; rest: [number, number, number]; body: [number, number, number]; row2: [number, number]; knock: [number, number, number];
  /** The capture's own inputs (atlas-parity's worked table, reading.md section 6): the body at the knock's update, p = +0x1320 (GetDamage at the feet / 14), the root height back-solved from the rise. */
  exact: { origin: [number, number, number]; body: [number, number, number]; p: number; root: number };
}
const ROUNDS: Round[] = [
  { name: 'BX50-1', rest: [945.37, 20.60, 1543.72], body: [985.08, 20.50, 1565.67], row2: [-0.999935, 0.011448], knock: [73.817, 45.178, 40.800],
    exact: { origin: [945.3669, 21.6000, 1543.7173], body: [985.0803, 20.5046, 1565.6676], p: 10.0, root: 11.619 } },
  { name: 'BX120-4', rest: [881.92, 20.60, 1528.09], body: [985.37, 20.50, 1565.57], row2: [-0.999745, 0.022594], knock: [22.033, 22.845, 7.982],
    exact: { origin: [881.9163, 21.6000, 1528.0880], body: [985.3682, 20.5046, 1565.5657], p: 5.3775, root: 11.720 } },
];
const yawOf = (row2: [number, number]): number => (Math.atan2(row2[0], row2[1]) * 180) / Math.PI;

describe('LATER 1690: the blast knock takes dynamics.rdr\'s Gravity and DamageToNewtons (D:L456657-456658)', () => {
  it("the scale is the disc's: (235 / 98.1) x 360, not the constructor's 98.1 / 120", () => {
    expect(SEAL_TUNING.gravity).toBe(235);
    expect(SEAL_TUNING.damageToNewtons).toBe(360);
    expect(KNOCK_DAMAGE_TO_NEWTONS).toBe(360);
    expect(KNOCK_GRAVITY_SCALE).toBeCloseTo(235 / 98.1, 12);
    expect(KNOCK_PUSH).toBeCloseTo((235 / 98.1) * 360, 9);
  });

  for (const r of ROUNDS) {
    it(`capture BLAST-LADDER-EXIT-r0004 ${r.name}, the formula on the capture's own inputs: the measured knock to 2e-3 u/s an axis, Fall forward`, () => {
      // The blast point lifted 1.0 off the rest point (+0x1314 = the grenade's +0x48: BLAST_POINT_LIFT_READING); the
      // damage the capture's p x 14; the root at the back-solved height (ROOT_HEIGHT's 11.48 is the idle key's).
      const yaw = yawOf(r.row2);
      const feet: [number, number, number] = [r.exact.body[0], r.exact.body[1] + r.exact.root - ROOT_HEIGHT.stand, r.exact.body[2]];
      expect(r.exact.origin[1] - r.rest[1]).toBeCloseTo(1.0, 6);                   // BLAST_POINT_LIFT_READING: +0x1314 is the rest point + 1.0
      const k = blastKnock({ feet, posture: 'stand', yaw }, r.exact.origin, M67, r.exact.p * 14, true);
      expect(k).not.toBeNull();
      for (let i = 0; i < 3; i++) expect(Math.abs(k!.velocity[i]! - r.knock[i]!), `${r.name} axis ${i}: ${k!.velocity[i]}`).toBeLessThan(2e-3);
      expect(k!.fall).toBe('fallForward');
    });

    it(`capture ${r.name}, the room's own geometry (lifted point, ROOT_HEIGHT 11.48, GetDamage at the rest-to-feet distance): within 0.25 u/s an axis`, () => {
      // The residual is two named unknowns, not the scale: the root height in the bottom-exit pose (11.62-11.72
      // back-solved; open question 2 of the reading) and the node GetDamage measures from (BX120-4's p 5.329 in the port
      // against the captured 5.3775; open question 1). Was 7.19x short along the line.
      const yaw = yawOf(r.row2);
      const d = Math.hypot(r.body[0] - r.rest[0], r.body[1] - r.rest[1], r.body[2] - r.rest[2]);
      const k = blastKnock({ feet: r.body, posture: 'stand', yaw }, blastPoint(r.rest), M67, fragmentDamage(M67.explosionDamage, M67.explosionRadius, d), true);
      for (let i = 0; i < 3; i++) expect(Math.abs(k!.velocity[i]! - r.knock[i]!), `${r.name} axis ${i}: ${k!.velocity[i]}`).toBeLessThan(0.25);
      expect(k!.fall).toBe('fallForward');
    });
  }
});
