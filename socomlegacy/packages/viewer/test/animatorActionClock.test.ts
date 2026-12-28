import { beforeAll, describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Animator, PLAY_CLIPS, type MoverSnapshot } from '../src/animator';
import { SEAL_ANIMS } from '../src/locomotion';
import { clipsFromPack, motionTableFromArchive } from '../src/motionTable';
import { ACTION_SECONDS, type GroundMotion, type MoverAction } from '../src/mover';
import { FLINCH_CLIPS } from '../src/net/deaths';
import type { PlayClips } from '../src/play';
import { stepFlinch } from '../src/remotePlayers';
import { simSkeletonsFromBytes } from '../src/simMap';

/**
 * LATER 3071 (simulation track): a flinch laid during a knock-down's get-up. The flinch is drawn whole-body in place of
 * the mover's play (`stepFlinch` writes its pose as the snapshot's `traversal`, so `Animator.step` goes down
 * `traversalStep` and the play becomes the flinch's), while the mover's get-up clock runs on under it
 * (`FLINCH_LAYER_PLACEHOLDER`). When the flinch ends the snapshot asks again for the get-up (`getUpBackwards#<serial>`),
 * and the animator used to start that play from its first key -- the body drawn back on the floor, getting up a second
 * time, the camera (which stands on the posed root, `Animator.rootY`) dropping with it: 10 refused-shot lines on v0.4.44.
 *
 * Built on the fixture disc's SEAL (MP2's skeleton, `MOTION_P.ZAR`'s clips, `READERC.ZAR`'s motion table), as
 * `later1055DeadKnock.test.ts` builds it; the flinch is `stepFlinch`'s own (the real builder, `flinchPose` under it).
 *
 * Case 5 is the second reader's F1 of LATER 3071 (2026-12-19): a body killed during its get-up draws the landing's last key.
 * Case 6 is the second reader's F1 of LATER 3071 (2026-12-19): a copy first seen mid-action starts at the action's clock.
 */

const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const HAVE = !!(MP2 && PACK && READERC);

const TICK = 1 / 60;
const IDLE: GroundMotion = { state: 'idle', forward: 0, right: 0, cls: -1 };
const REST: MoverSnapshot = { vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: false, landing: null, jumps: 0, stance: 'stand', ground: IDLE, action: null };
/** The standing flinch the get-up is hit with (`FLINCH_CLIPS`: the stand's right arm, PART.HEAD / RARM's row). */
const FLINCH = 'seal_flinch_rarm';

/**
 * The control's roots (no flinch, the get-up stepped from its first tick) at t = 0.1, 0.5, 1.0, 1.4 s (ticks 6, 30, 60,
 * 84), recorded from the animator BEFORE the LATER 3071 change: the change must leave this run bit for bit.
 */
const CONTROL_PIN: Readonly<Record<number, number>> = { 6: 0.7882975260416667, 30: 1.2569173177083333, 60: 3.88151041666667, 84: 7.007194010416659 };
/** Case 4's roots after 1 and 10 ticks of `getUp` first seen at t = 1/60, recorded before the change. */
const FIRST_TICK_PIN: Readonly<Record<number, number>> = { 1: 1.7050969050480769, 10: 1.8426607572115385 };

describe.skipIf(!HAVE)(`LATER 3071: a get-up shown at its own clock after a flinch${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  // Read in `beforeAll`, never in the factory, which runs without the fixtures too (`tools/test/skipIfFactories.test.ts`).
  let table: ReturnType<typeof motionTableFromArchive>, clips: ReturnType<typeof clipsFromPack>, played: PlayClips;
  beforeAll(() => {
    table = motionTableFromArchive(READERC!);
    clips = clipsFromPack(PACK!, [...new Set([...PLAY_CLIPS, ...FLINCH_CLIPS])]);
    played = { clips, table: table ? [...table] : null } as unknown as PlayClips;
  });
  const fresh = () => {
    const sk = simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!.skeleton;
    const anim = new Animator(sk, clips, table);
    return anim;
  };
  const action = (name: MoverAction['name'], tick: number): MoverAction =>
    ({ name, serial: 7, t: tick * TICK, seconds: ACTION_SECONDS[name as keyof typeof ACTION_SECONDS], reversed: false });

  /**
   * The action stepped a tick at a time from t = 1/60 (one step in: the mover's own first sighting is t = 0, the fresh
   * review's F1, so an unbroken play on a page stands one step ahead of this control) to `last`; from `flinchAt` (a tick) the flinch is
   * laid on the snapshot by `stepFlinch` until it ends (its own one-shot end), the action's `t` running on under it.
   * Returns each tick's `rootY` (index = tick) and the flinch's last tick.
   */
  const run = (name: MoverAction['name'], last: number, flinchAt: number | null) => {
    const anim = fresh();
    const roots: number[] = [NaN];
    const r: Parameters<typeof stepFlinch>[0] = { flinch: null };
    let flinchLast = -1;
    for (let i = 1; i <= last; i++) {
      const snap: MoverSnapshot & { alive: boolean; action: MoverAction | null } = { ...REST, action: action(name, i), traversal: null, alive: true };
      if (flinchAt !== null && i === flinchAt) r.flinch = { clip: FLINCH, t: 0 };
      if (r.flinch) {
        stepFlinch(r, snap, i === flinchAt ? 0 : TICK, played);
        if (snap.traversal) flinchLast = i;
      }
      anim.step(TICK, snap);
      roots.push(anim.rootY()!);
    }
    return { roots, flinchLast };
  };

  it('the fixture pack holds the get-ups and the standing flinch', () => {
    const a = fresh();
    for (const c of [SEAL_ANIMS.getUpBackwards, SEAL_ANIMS.getUp, FLINCH]) expect(a.motion(c), c).toBeDefined();
    expect(FLINCH_CLIPS).toContain(FLINCH);
    expect(ACTION_SECONDS.getUpBackwards).toBeCloseTo(1.70, 2);
  });

  it('2. the control: the get-up with no flinch, from its first tick, bit for bit as before', () => {
    const { roots } = run('getUpBackwards', Math.round(1.45 / TICK), null);
    console.log(`  Tests (action-clock) control getUpBackwards: ${[6, 30, 60, 84].map((i) => `${i}:${roots[i]}`).join(' ')}`);
    for (const [i, v] of Object.entries(CONTROL_PIN)) expect(Object.is(roots[Number(i)], v), `tick ${i}: ${roots[Number(i)]} vs ${v}`).toBe(true);
  });

  /**
   * 1(a), the brief's window (the flinch laid at 0.15 s; `stepFlinch` ends it at its own one-shot end, tick 50, 0.83 s).
   * The get-up's own root is still low there (the control's: 3.88 at 1.0 s), so the bound is the control's, not an
   * absolute height: from the flinch's end the drawn root is never under the control's at the same t (the cross-fade
   * runs from the flinch's standing pose, above it, into it). Before the change it fell to about 1.0 against 5.2.
   */
  it('1(a). getUpBackwards flinched from 0.15 s: after the flinch the root never falls under the get-up at its own clock', () => {
    const last = Math.round(1.45 / TICK);
    const { roots, flinchLast } = run('getUpBackwards', last, Math.round(0.15 / TICK));
    const control = run('getUpBackwards', last, null).roots;
    expect(flinchLast).toBeGreaterThan(Math.round(0.15 / TICK));
    console.log(`  Tests (action-clock) getUpBackwards flinch ${Math.round(0.15 / TICK)}..${flinchLast}: ${roots.slice(flinchLast - 2).map((y, k) => `${flinchLast - 2 + k}:${y.toFixed(2)}/${control[flinchLast - 2 + k]!.toFixed(2)}`).join(' ')}`);
    for (let i = flinchLast + 1; i <= last; i++) expect(roots[i]!, `tick ${i}: the drawn root vs the control's ${control[i]}`).toBeGreaterThan(control[i]! - 0.02);
  });

  /**
   * 1(a), late: the flinch laid at 0.6 s, ending at about 1.28 s with the get-up most of the way up -- the live lines'
   * case (the get-up nearly over when the flinch ends). The brief's absolute bound: above 5 u from 6 ticks after the
   * flinch's end to the get-up's last tick. Before the change it fell under 2.
   */
  it('1(a) late. getUpBackwards flinched from 0.6 s: the root stays above 5 u from 6 ticks after the flinch', () => {
    const last = Math.floor(ACTION_SECONDS.getUpBackwards / TICK);
    const { roots, flinchLast } = run('getUpBackwards', last, Math.round(0.6 / TICK));
    expect(flinchLast).toBeGreaterThan(Math.round(0.6 / TICK));
    expect(flinchLast + 6).toBeLessThan(last);
    console.log(`  Tests (action-clock) getUpBackwards late flinch ${Math.round(0.6 / TICK)}..${flinchLast}: ${roots.slice(flinchLast - 2).map((y, k) => `${flinchLast - 2 + k}:${y.toFixed(2)}`).join(' ')}`);
    for (let i = flinchLast + 6; i <= last; i++) expect(roots[i], `tick ${i}: the drawn root`).toBeGreaterThan(5);
  });

  it('1(b). once the cross-fade is over, the root is the control\'s at the same t', () => {
    const last = Math.round(1.45 / TICK);
    const { roots, flinchLast } = run('getUpBackwards', last, Math.round(0.15 / TICK));
    const control = run('getUpBackwards', last, null).roots;
    const blend = Math.ceil(fresh().motion(SEAL_ANIMS.getUpBackwards)!.blendTime / TICK);
    expect(flinchLast + blend + 1).toBeLessThan(last);
    for (let i = flinchLast + blend + 1; i <= last; i++) expect(Math.abs(roots[i]! - control[i]!), `tick ${i}: ${roots[i]} vs ${control[i]}`).toBeLessThan(0.02);
  });

  it('3. getUp (the forward knock\'s) flinched the same way: after the flinch the root never falls under its own clock\'s', () => {
    const last = Math.round(1.2 / TICK);
    const { roots, flinchLast } = run('getUp', last, Math.round(0.15 / TICK));
    const control = run('getUp', last, null).roots;
    expect(flinchLast).toBeGreaterThan(Math.round(0.15 / TICK));
    console.log(`  Tests (action-clock) getUp flinch ${Math.round(0.15 / TICK)}..${flinchLast}: ${roots.slice(flinchLast - 2).map((y, k) => `${flinchLast - 2 + k}:${y.toFixed(2)}/${control[flinchLast - 2 + k]!.toFixed(2)}`).join(' ')}`);
    for (let i = flinchLast + 1; i <= last; i++) expect(roots[i]!, `tick ${i}: the drawn root vs the control's ${control[i]}`).toBeGreaterThan(control[i]! - 0.02);
  });

  it('4. a play first seen one step into its action (t = 1/60) starts as before: phase from 0 advanced by dt', () => {
    const { roots } = run('getUp', 10, null);
    console.log(`  Tests (action-clock) first tick getUp: 1:${roots[1]} 10:${roots[10]}`);
    for (const [i, v] of Object.entries(FIRST_TICK_PIN)) expect(Object.is(roots[Number(i)], v), `tick ${i}: ${roots[Number(i)]} vs ${v}`).toBe(true);
  });

  /**
   * One animator fed `name` (serial 7) at t = tick x TICK from tick `from` to `last`, the action seen first at `from`.
   * Returns each tick's `rootY` and drawn phase (index = tick; NaN before `from`).
   */
  const seen = (name: MoverAction['name'], from: number, last: number) => {
    const anim = fresh();
    const roots: number[] = Array(from).fill(NaN), phases: number[] = Array(from).fill(NaN);
    for (let i = from; i <= last; i++) {
      anim.step(TICK, { ...REST, action: action(name, i) });
      roots.push(anim.rootY()!);
      phases.push(anim.drawnPlay()!.phase);
    }
    return { roots, phases };
  };

  /**
   * 5. The second reader's F1 of LATER 3071 (2026-12-19): a body killed during its get-up. `./mover` `Walker.dead`'s setter
   * on a `getUp` (`getUpBackwards`) top lays `holdDeathLanding()` (`'landBackwards'`): a NEW serial at `t = seconds`, the
   * landing's end. No Walker is built here: the animator is fed the body state that setter leaves (the action `landDeath`
   * / `landBackwards`, serial 8, `t = seconds`, held), after 4 ticks of the get-up (serial 7). The animator must
   * cross-fade to the landing's LAST key. Before 1b0564bd33 the new play started at phase 0 -- the drawn phase one tick
   * into the landing, the body cross-fading into the landing's first key and replaying the fall to the floor.
   */
  for (const [up, land] of [['getUp', 'landDeath'], ['getUpBackwards', 'landBackwards']] as const) {
    it(`5. killed during ${up}: the drawn play is ${land}'s last key from the death's first tick, the root never rising to its first key`, () => {
      const a = fresh(), m = a.motion(SEAL_ANIMS[land])!;
      expect(m, SEAL_ANIMS[land]).toBeDefined();
      const seconds = ACTION_SECONDS[land];
      // killed early in the get-up, where its root is low: `landDeath`'s first key stands only ~0.1 u over the forward
      // get-up's root by tick 20, so the root bound below would not tell a replay from the last key there
      const DIE = 4, last = DIE + Math.ceil(m.blendTime / TICK) + 30;
      // the landing's keys as an unbroken play draws them: its first tick (a fresh animator, no cross-fade) and, held, its last
      const control = seen(land, 1, Math.ceil(seconds / TICK) + 10);
      const firstKey = control.roots[1]!, lastKey = control.roots.at(-1)!;
      const roots: number[] = [], phases: number[] = [];
      for (let i = 1; i <= last; i++) {
        const act: MoverAction = i <= DIE ? action(up, i) : { name: land, serial: 8, t: seconds, seconds, reversed: false };
        a.step(TICK, { ...REST, action: act });
        if (i >= DIE) { roots.push(a.rootY()!); phases.push(a.drawnPlay()!.phase); }
      }
      const atDeath = roots[0]!;                                      // the get-up's root the tick before the death
      console.log(`  Tests (action-clock) ${up} killed at tick ${DIE + 1}: get-up root ${atDeath.toFixed(3)}, ${land} first key ${firstKey.toFixed(3)}, last key ${lastKey.toFixed(3)}; drawn ${roots.slice(1, 8).map((y) => y.toFixed(3)).join(' ')} .. ${roots.at(-1)!.toFixed(3)}; phase ${phases[1]!.toFixed(4)} of end ${m.end.toFixed(4)}`);
      // the test is not vacuous: the landing's first key stands clear of both ends of the cross-fade
      const hi = Math.max(atDeath, lastKey), lo = Math.min(atDeath, lastKey);
      expect(firstKey > hi + 0.25 || firstKey < lo - 0.25,`the first key ${firstKey} outside [${lo}, ${hi}]`).toBe(true);
      for (let k = 1; k < phases.length; k++) {
        expect(phases[k]!, `tick ${DIE + k}: the drawn phase at the landing's end`).toBeCloseTo(m.end, 6);
        expect(roots[k]!, `tick ${DIE + k}: the root between the get-up's and the last key's`).toBeLessThanOrEqual(hi + 0.02);
        expect(roots[k]!, `tick ${DIE + k}: the root between the get-up's and the last key's`).toBeGreaterThanOrEqual(lo - 0.02);
      }
      for (let k = Math.ceil(m.blendTime / TICK) + 1; k < roots.length; k++) expect(Math.abs(roots[k]! - lastKey), `tick ${DIE + k}: ${roots[k]} vs the last key ${lastKey}`).toBeLessThan(0.02);
    });
  }

  /**
   * 6. The second reader's F1 of LATER 3071 (2026-12-19): a copy first seen mid-action (a snapshot gap, a join, entering
   * view). A fresh animator whose first snapshot holds `getUpBackwards` (`getUp`) already 0.5 s (and 1.0 s) in starts the
   * play at the action's clock: from its first step its drawn phase and root are the control's (the action seen from
   * t = 1/60) at the same t -- no cross-fade either side (a fresh animator has no play to fade from). Before 1b0564bd33
   * the play started at phase 0: after its first step it stood at the control's tick 1 (the body on the floor, the action
   * replayed whole).
   */
  for (const name of ['getUpBackwards', 'getUp'] as const) {
    it(`6. ${name} first seen 0.5 s and 1.0 s in: the drawn phase and root are the control's at the same t from the first step`, () => {
      const last = Math.floor(ACTION_SECONDS[name] / TICK);
      const control = seen(name, 1, last);
      for (const from of [30, 60]) {
        const late = seen(name, from, last);
        console.log(`  Tests (action-clock) ${name} first seen at tick ${from}: root ${late.roots[from]} vs control ${control.roots[from]} (control tick 1: ${control.roots[1]}); phase ${late.phases[from]} vs ${control.phases[from]}`);
        // not vacuous: the control's pose at t differs from its first tick's (what the replay from 0 drew)
        expect(Math.abs(control.phases[from]! - control.phases[1]!)).toBeGreaterThan(0.1);
        for (let i = from; i <= last; i++) {
          expect(late.phases[i]!, `seen at ${from}, tick ${i}: phase`).toBeCloseTo(control.phases[i]!, 6);
          expect(Math.abs(late.roots[i]! - control.roots[i]!), `seen at ${from}, tick ${i}: ${late.roots[i]} vs ${control.roots[i]}`).toBeLessThan(0.02);
        }
      }
    });
  }
});
