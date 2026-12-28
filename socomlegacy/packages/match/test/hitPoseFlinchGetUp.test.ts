import { beforeAll, describe, expect, it } from 'vitest';
import type { MoverSnapshot } from '../../viewer/src/animator';
import { SEAL_ANIMS } from '../../viewer/src/locomotion';
import { ACTION_SECONDS, type GroundMotion, type MoverAction } from '../../viewer/src/mover';
import { FLINCH_CLIPS } from '../../viewer/src/net/deaths';
import { HitPoser, type HitPoseSnapshot } from '../../viewer/src/net/hitPose';
import type { BoneBox } from '../../viewer/src/net/hitVolumes';
import { clipsFromPack, motionTableFromArchive } from '../../viewer/src/motionTable';
import { simSkeletonsFromBytes, type SimSkeleton } from '../../viewer/src/simMap';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { PAGE_CLIPS } from './helpers/hitPoseRoom';

/**
 * LATER 3071, the room's side: the second reader's F1 of LATER 3071 (2026-12-19) -- the room's own poser (`HitPoser`, the
 * hit volumes `room.ts` judges a round against: `HitPoser.boxes`, as `hitPoseFlinch.test.ts` reads them) for a seat
 * flinched during a knock-down's get-up. The poser runs the page's own `stepFlinch` and `Animator`, so LATER 3071's
 * `ACTION_CLOCK_START_READING` reaches it: when the flinch ends, the get-up (`getUpBackwards#<serial>`, asked again) is
 * posed at the action's own clock, the boxes the control's (the same get-up with no flinch) at the same tick once the
 * cross-fade is over -- not back on the floor. Before 1b0564bd33 the get-up's play restarted at phase 0 at the flinch's
 * end: the judged boxes replayed the get-up from the floor (the control's pose of `k` ticks after its start, `k` ticks
 * after the flinch's end), well under the drawn-and-judged body at the action's clock.
 *
 * Driven on the poser directly (`HitPoser.step` with the body's snapshot each tick and `startFlinch` at the flinch's
 * tick, as `room.ts` `flinch` calls it), not through a room: staging a knock-down's get-up in a room needs a blast, and
 * the poser is what the room's judging reads. The snapshot is the get-up's action, its `t` the tick's, `alive` -- what a
 * standing-still knocked body's `BodyState` gives `hitPoseSnapshot`. The fixture disc's MP2 SEAL; unit-test evidence only.
 */

const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const HAVE = !!(MP2 && PACK && READERC);
const TICK = 1 / 60;
const IDLE: GroundMotion = { state: 'idle', forward: 0, right: 0, cls: -1 };
const REST: MoverSnapshot = { vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: false, landing: null, jumps: 0, stance: 'stand', ground: IDLE, action: null };
/** The standing flinch (`animatorActionClock.test.ts`' own): the stand's right arm. */
const FLINCH = 'seal_flinch_rarm';

/** The worst corner's per-axis distance between two sets of the same bones' boxes (`hitPoseFlinch.test.ts` `gap`, by corner). */
const at = (b: BoneBox, f: readonly number[]): number[] => {
  const p = [0, 1, 2].map((k) => b.box[k]! + (b.box[3 + k]! - b.box[k]!) * f[k]!), w = b.w;
  return [0, 1, 2].map((r) => p[0]! * w[r]! + p[1]! * w[4 + r]! + p[2]! * w[8 + r]! + w[12 + r]!);
};
const CORNERS = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x, y, z])));
const gap = (a: readonly BoneBox[], b: readonly BoneBox[]): number => {
  expect(a.length).toBe(b.length);
  let worst = 0;
  a.forEach((c, i) => {
    expect(c.bone).toBe(b[i]!.bone);
    for (const f of CORNERS) {
      const p = at(c, f), q = at(b[i]!, f);
      for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(p[k]! - q[k]!));
    }
  });
  return worst;
};

describe.skipIf(!HAVE)(`LATER 3071: the room's poser judges a flinched get-up at its own clock${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  // Read in `beforeAll`, never in the factory, which runs without the fixtures too (`tools/test/skipIfFactories.test.ts`).
  let sk: SimSkeleton['skeleton'];
  beforeAll(() => { sk = simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!.skeleton; });
  const clips = PACK ? clipsFromPack(PACK, [...new Set([...PAGE_CLIPS, ...FLINCH_CLIPS])]) : [];
  const table = READERC ? motionTableFromArchive(READERC) : null;

  /** `ticks` of `name` (serial 7) on a fresh poser from t = 1/60; `flinchAt` (a tick) starts the flinch. Each tick's boxes and root. */
  const run = (name: MoverAction['name'], last: number, flinchAt: number | null) => {
    const poser = new HitPoser(sk, { clips, table });
    const slot = (poser as unknown as { flinch: { flinch: { clip: string; t: number } | null } }).flinch;
    const boxes: BoneBox[][] = [[]], roots: number[] = [NaN];
    let flinchLast = -1;
    for (let i = 1; i <= last; i++) {
      if (i === flinchAt) poser.startFlinch(FLINCH);
      const action: MoverAction = { name, serial: 7, t: i * TICK, seconds: ACTION_SECONDS[name as keyof typeof ACTION_SECONDS], reversed: false };
      poser.step(TICK, { ...REST, action, alive: true } as HitPoseSnapshot);
      if (slot.flinch) flinchLast = i;
      boxes.push(poser.boxes());
      roots.push(poser.rootY()!);
    }
    return { boxes, roots, flinchLast };
  };

  for (const name of ['getUpBackwards', 'getUp'] as const) {
    it(`${name} flinched from 0.15 s: after the flinch the judged boxes stand at the get-up's own clock, not back on the floor`, () => {
      expect(clips.some((c) => c.name === SEAL_ANIMS[name]), SEAL_ANIMS[name]).toBe(true);
      expect(clips.some((c) => c.name === FLINCH), FLINCH).toBe(true);
      const last = Math.floor(ACTION_SECONDS[name] / TICK), f = Math.round(0.15 / TICK);
      const flinched = run(name, last, f), control = run(name, last, null);
      const fl = flinched.flinchLast;
      expect(fl, 'the poser laid the flinch and ended it within the get-up').toBeGreaterThan(f);
      // the get-up's cross-fade, `BlendTime` as the poser's animator holds it (its private `animator`, read by a cast)
      const motionOf = (new HitPoser(sk, { clips, table }) as unknown as { animator: { motion(n: string): { blendTime: number } | undefined } }).animator.motion(SEAL_ANIMS[name])!;
      const blend = Math.ceil(motionOf.blendTime / TICK);
      expect(fl + blend + 1, 'ticks of the get-up left past the cross-fade').toBeLessThan(last);
      const rows: string[] = [];
      for (let i = fl + 1; i <= last; i++) {
        const g = gap(flinched.boxes[i]!, control.boxes[i]!);
        // the pre-fix pose at tick i: the get-up replayed from its start at the flinch's end (the control's, i - fl ticks in)
        const replay = gap(control.boxes[i - fl]!, control.boxes[i]!);
        if ((i - fl) % 6 === 1) rows.push(`${i}: vs control ${g.toFixed(3)} u, root ${flinched.roots[i]!.toFixed(2)}/${control.roots[i]!.toFixed(2)}; a replay would stand ${replay.toFixed(2)} u off`);
        expect(flinched.roots[i]!, `tick ${i}: the judged root vs the control's ${control.roots[i]}`).toBeGreaterThan(control.roots[i]! - 0.02);
        if (i > fl + blend) {
          expect(g, `tick ${i}: the judged boxes vs the control's`).toBeLessThan(0.02);
        }
      }
      console.log(`  Tests (action-clock, room) ${name} flinch ${f}..${fl}, blend ${blend} ticks:\n    ${rows.join('\n    ')}`);
      // not vacuous: past the cross-fade, a replay from the start would stand well off the control's boxes
      const worstReplay = Math.max(...Array.from({ length: last - (fl + blend) }, (_, k) => fl + blend + 1 + k).map((i) => gap(control.boxes[i - fl]!, control.boxes[i]!)));
      expect(worstReplay, 'a replay from the start would be told apart').toBeGreaterThan(1);
    }, 120_000);
  }
});
