import { describe, expect, it } from 'vitest';
import { STANCE_CODES, Button, type Command } from '../../viewer/src/sim';
import { bodyOf } from '../../viewer/src/net/body';
import { HitPoser } from '../../viewer/src/net/hitPose';
import type { BoneBox } from '../../viewer/src/net/hitVolumes';
import { clipsFromPack, motionTableFromArchive } from '../../viewer/src/motionTable';
import { simSkeletonsFromBytes } from '../../viewer/src/simMap';
import type { PickupClipName, Stance } from '../../viewer/src/mover';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { EXTRAS, hitPoseRoom, PAGE_CLIPS } from './helpers/hitPoseRoom';

/**
 * A weapon exchange in the room's hit pose (research 323 §1.5, research 324 §1.4; reading, pending review): the
 * exchange's `Swap rifle` plays on the taker's own console alone (`FUN_0059f0c0` D:L458209-458211; no `network_log` on
 * its row), so every other page draws the taker without it (`remotePoseRules.ts` `remoteBodyAction`) -- and the body a
 * round is judged on is the one drawn, on level ground and but for the sidearm's own clips. A launcher claim's clip plays on every console (D:L458199-458206) and is posed.
 * The fixture disc's MP2 SEAL; the exchange is laid on the room's own body of B. Unit-test evidence only.
 */
const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const here = !!MP2 && !!PACK && !!READERC;
const DT = 1 / 60;

/** The worst difference of two bodies' boxes, element by element of their matrices. */
const gap = (a: readonly BoneBox[], b: readonly BoneBox[]): number => {
  expect(a.map((x) => x.bone)).toEqual(b.map((x) => x.bone));
  return Math.max(...a.map((x, i) => Math.max(...Array.from(x.w, (v, k) => Math.abs(v - b[i]!.w[k]!)))));
};

describe.skipIf(!here)(`the hit pose through a weapon exchange, on level ground: the exchange's own clip is not posed${here ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  /** B settled in `stance`, then `action` on its body for a second: the worst gap to the same body with no action. */
  const worst = (stance: Stance, action: PickupClipName): number => {
    const sk = simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!;
    const t = hitPoseRoom(sk, clipsFromPack(PACK!, PAGE_CLIPS), motionTableFromArchive(READERC!));
    const on = new HitPoser(sk.skeleton, sk.motion!), bare = new HitPoser(sk.skeleton, sk.motion!);
    const press: Partial<Command> = stance === 'stand' ? {} : { buttons: Button.Stance, stance: STANCE_CODES.indexOf(stance) };
    let most = 0;
    for (let i = 0; i < 180; i++) {
      t.run(1, i === 0 ? press : {});
      const p = t.room.player(2)!, tilt = p.sim.walker.rootTilt.q, s = p.sim.body();
      const k = i - 120;
      on.stepBody(DT, bodyOf(2, k < 0 ? s : { ...s, action: { name: action, serial: 1, t: k * DT, seconds: null, reversed: false } }, EXTRAS), tilt);
      bare.stepBody(DT, bodyOf(2, s, EXTRAS), tilt);
      if (k < 0) continue;
      expect(s.stance).toBe(stance);
      most = Math.max(most, gap(on.boxes(), bare.boxes()));
    }
    return most;
  };

  it.each(['stand', 'crouch', 'prone'] as const)('%s: an exchange changes no hit box', (stance) => {
    expect(worst(stance, 'swapRifleExchange')).toBeLessThan(1e-6);
  });

  it("a launcher claim's clip is posed, as every page draws it", () => {
    expect(worst('stand', 'swapRifleClaim')).toBeGreaterThan(0.5);
  });
});
