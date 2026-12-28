import { describe, expect, it } from 'vitest';
import { poly, scene } from './parity/world';

/**
 * LATER 690's re-check F1 (the controller's Fable re-check, 2026-11-29: agent-mail/planning/mega-2026-11-28-reviews/
 * 690-RECHECK.md), LATER 841's bar: a walk-off from a steep slide. In the original the slide (`FUN_0054edf0`
 * D:L417052-417186) and the walls change only the displacement `+0xf44`, and the move's tail copies `+0x38 = +0x64`, the
 * clip's velocity from before both (D:L413963-413965; r0004 D4:L454198-454200); the walk-off's take-off copies `+0x38` into
 * the carry (r0004 `FUN_005832c0` D4:L481283-481285). So a body sliding down a steep slope with the stick held across it
 * walks off its edge carrying the stick's clip velocity, not the slide's speed downhill. Since LATER 690 the port's walk-off
 * carries `bodyVelocity_` (the clip's velocity before the walls and the slide, `JUMP_SPEED_SLIDE_READING` 'clip'); before it,
 * the cut `s.vx`, the tick's displacement over dt -- here (-0.8, 0) at the edge, the stick's -65 across the slope lost; now
 * (0, -65) (PC 4, 2026-11-29).
 */
function ramp(height: number, degrees: number, ditype = 3) {
  const run = height / Math.tan((degrees * Math.PI) / 180);
  // A floor 30 under the ramp's low edge (x 0): the walk-off has a floor to fall to (the probe's), not a floorless crack.
  // Both wound with their own normal up, as the disc's ground is: the down probe is one-sided on a node (research 281 s8).
  const q = scene([poly('slope', [0, 0, -20, 0, 0, 20, run, height, 20, run, height, -20], ditype), poly('below', [-80, -30, -40, -80, -30, 40, 0, -30, 40, 0, -30, -40], 3)]);
  expect(q.walker.place(run * 0.5, height * 0.5 + 1, 0)).toBe(true);
  return q;
}

describe("LATER 690 / 841: a walk-off from a steep slide carries the clip's velocity", () => {
  it('sliding downhill (-x) with the stick held forward (-z), the walk-off off the low edge carries the stick, not the slide', () => {
    const s = ramp(40, 60, 1);
    const w = s.walker;
    w.state.yaw = 0;                                                    // forward is -z, across the slope's fall line
    const stick = { forward: 1, right: 0, boost: false };
    let carry: { x: number; z: number } | null = null, slid = 0;
    for (let i = 0; i < 400 && !carry; i++) {
      const ground = !w.airborne;
      w.tick(stick);
      if (ground && !w.airborne) slid = Math.max(slid, w.slideSpeed);
      // A walk-off, not a jump: `carriedAir.runningJump` is the public read of the jump flag in the air.
      const air = w.carriedAir;
      if (ground && w.airborne && !air.runningJump) carry = { x: air.x, z: air.z };
    }
    expect(slid, 'it slid first').toBeGreaterThan(30);
    expect(carry, 'it walked off the edge').not.toBeNull();
    // The RED (the delta re-check's N2): the carry across the slope is the stick's clip velocity, its full 65 -- the pre-690
    // mover's cut s.vx carried 0 here.
    expect(carry!.z, "the carry across (z) is the stick's clip velocity").toBeCloseTo(-65, 1);
    // A GUARD, not the red (it passes before the fix too: the slide's own speed is cut at the edge): the carry has no
    // downhill part, the clip's velocity having none.
    expect(Math.abs(carry!.x), `the carry downhill (x), the clip's none (the slide reached ${slid.toFixed(1)})`).toBeLessThan(1);
  });
});
