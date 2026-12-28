/**
 * LITE-ROUND-DEPTH: one round through the firearm's cone, the one rule of both pages' guns (`./matchFirearm`,
 * `./xboxPrototype/combatRuntime`; the shared fire core calls it as `./fireCore` `FireGun.round`). The room judges every
 * round by the same steps (`./net/shotCone` `ShotCone.check`, `ShotCone.round`), so a page that leaves one out has its
 * rounds refused.
 *
 * `dir` is the firepoint-to-aim line and `depth` its depth ratio f (LATER 1141, research 441: the cone's offsets x 1 /
 * (magnification x f), r0001 `FUN_005bd100` D:L474226-474258; the climb's cap x magnification x f, `FUN_005c3360`
 * D:L477762-477789; null where the aim point and the firepoint are one, absent where no depth is known).
 *
 * The round goes by the cone sampled as the frame BEGAN, before its reticle tick (SWAPFIRE-CONE-ORDER: `FUN_005bd100`
 * caches it into body+0x5dc in the pre-tick pass, the page's `Accuracy.sampleCone` before its `update`; research 321), then
 * counts. Its row is the body in use, `FUN_0058a720(body, 1)` (D:L477722): a crouch run knocks the stand row's, and so does
 * the crouched stop played forward (SWAPFIRE-CROUCH, `WalkMode.stanceInUse`; the room's `ShotCone.round` alike).
 *
 * `dropZoom`: the round drops the view (`FUN_005c5340`: back to first person, the knock kept); the page changes its own.
 */
import { perturb, type Accuracy } from './accuracy';
import type { WalkMode } from './walk';
import type { Zoom } from './zoom';

export type RoundDir = Parameters<typeof perturb>[0];

export function gunRound(gun: { accuracy: Accuracy; zoom: Zoom; walk: Pick<WalkMode, 'stanceInUse'> }, dir: RoundDir, depth?: number | null): { dir: RoundDir; dropZoom: boolean } {
  const { accuracy, zoom } = gun, view = zoom.state(), magnification = zoom.magnification();
  const out = perturb(dir, accuracy.roundCone(view, magnification, depth));
  return { dir: out, dropZoom: accuracy.round(view, gun.walk.stanceInUse(), undefined, depth, magnification).dropZoom };
}
