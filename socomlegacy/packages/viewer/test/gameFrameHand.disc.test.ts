// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { GAME_FRAME_DT, POSED_RELEASE_HAND_READING, releaseSeconds, THROW_ANIMS, type ThrowAnimKey } from '@s2u/scene';
import { FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Animator } from '../src/animator';
import { HeadLook } from '../src/headLook';
import { HAVE_BODY, steady, throwingPage, uneven, type Soldier } from './support/throwingPage';

/**
 * LATER 1428's page half (research 85 §4.5): the original counts the throw's timer once a
 * game frame and reads the hand as that frame posed it, so its hand opens k = ceil(`releaseSeconds` / `GAME_FRAME_DT`)
 * frames after the request, at the clip's place then. The page drew the hand one picture behind its timer and let go on
 * the first picture past the bare release time, so where a grenade left depended on the player's picture rate. Here the
 * whole page throws, on the fixture disc's SEAL, at every rate: the hand is the game frame's, whatever the rate.
 */
const CASES: readonly { key: ThrowAnimKey; name: string; stance?: 'crouch' | 'prone'; lean?: -1 | 1; hold: number }[] = [
  { key: 'standThrow', name: 'standing, full', hold: 1.5 },
  { key: 'standToss', name: 'standing, a toss', hold: 0.2 },
  { key: 'crouchThrow', name: 'crouched, full', stance: 'crouch', hold: 1.5 },
  { key: 'crouchThrow', name: 'crouched, half power', stance: 'crouch', hold: 0.3 },
  { key: 'proneThrow', name: 'prone, full', stance: 'prone', hold: 1.5 },
  { key: 'proneToss', name: 'prone, a toss', stance: 'prone', hold: 0.2 },
  { key: 'peekRightToss', name: 'leaning right', lean: 1, hold: 1.5 },
  { key: 'peekLeftToss', name: 'leaning left', lean: -1, hold: 1.5 },
];
const RATES: readonly { name: string; next: () => () => number; longest: number }[] = [
  ...[30, 45, 60, 90, 144, 240].map((r) => ({ name: `${r} pictures a second`, next: () => steady(r), longest: 1 / r })),
  ...[3, 11, 29].map((seed) => ({ name: `an uneven rate (${seed})`, next: () => uneven(seed), longest: 0.05 })),
  { name: "the game's own frame", next: () => () => GAME_FRAME_DT, longest: GAME_FRAME_DT },
];

/** Desert Glory's soldier opens at the original's recorded hands (research 85 §4.5: r0004, 2026-12-23), Frostfire's at the reading's. */
const RECORDED: Record<ThrowAnimKey, readonly [number, number, number]> = {
  standThrow: [3.97, 21.86, -10.21], standToss: [3.51, 13.26, -10.49], crouchThrow: [5.59, 16.42, -0.81], proneThrow: [3.78, 9.84, 8.39],
  proneToss: [2.02, 6.80, -9.00], peekRightToss: [8.57, 10.65, -5.50], peekLeftToss: [-7.81, 11.53, -6.12],
};
const HANDS: Record<Soldier, (key: ThrowAnimKey) => readonly [number, number, number]> = { MP6: (key) => RECORDED[key], MP2: (key) => POSED_RELEASE_HAND_READING[key]![1] };

describe.skipIf(!HAVE_BODY)(`the hand opens on the game's own frame, at every picture rate${HAVE_BODY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  for (const soldier of ['MP6', 'MP2'] as const) for (const c of CASES) {
    it(`${soldier}'s soldier, ${c.name}: the hand is the release frame's to 0.06, and opens on the first picture after it`, () => {
      const k = Math.ceil(releaseSeconds(THROW_ANIMS[c.key]) / GAME_FRAME_DT - 1e-9), want = HANDS[soldier](c.key);
      const seen: string[] = [], off: string[] = [];
      for (const r of RATES) {
        const page = throwingPage({ soldier, ...(c.stance ? { stance: c.stance } : {}), ...(c.lean ? { lean: c.lean } : {}) });
        const t = page.toss(c.hold, r.next());
        page.dispose();
        expect(t, `${c.name} at ${r.name}: thrown`).not.toBeNull();
        expect(t!.info.anim, `${c.name} at ${r.name}: the clip`).toBe(THROW_ANIMS[c.key]);
        const waited = t!.opened - t!.asked, apart = Math.hypot(...t!.hand.map((v, i) => v - want[i]!));
        const line = `${c.name} at ${r.name}, power ${t!.info.power.toFixed(2)}: hand (${t!.hand.map((v) => v.toFixed(2)).join(', ')}), ${apart.toFixed(2)} from the frame's; opened after ${(waited * 1000).toFixed(1)} ms (the frame ${(k * GAME_FRAME_DT * 1000).toFixed(1)})`;
        seen.push(`HAND ${line}`);
        if (!(apart < 0.06) || waited < k * GAME_FRAME_DT - 1e-6 || waited > k * GAME_FRAME_DT + r.longest + 1e-6) off.push(line);
      }
      console.log(seen.join('\n'));
      expect(off).toEqual([]);
    });
  }

  it('out of a run: the body stops, the hand is the standing one', () => {
    for (const r of RATES) {
      const page = throwingPage();
      page.wish.forward = 1;
      for (let i = 0; i < 60; i++) page.picture(1 / 60);
      const t = page.toss(1, r.next());
      page.dispose();
      expect(t, r.name).not.toBeNull();
      const want = RECORDED.standThrow;
      for (let i = 0; i < 3; i++) expect(Math.abs(t!.hand[i]! - want[i]!), `${r.name} axis ${i}: ${t!.hand.map((v) => v.toFixed(2)).join(', ')}`).toBeLessThan(0.05);
    }
  });
});

/**
 * The original's hand opens at one place a clip, throw after throw: standing, out of a run and after a turn, in every
 * recording with whole frames (research 85 §4.5). The page's body glances aside now and then, at random (`./headLook`),
 * and a glance bends the spine too: read with it, the hand stood up to 0.37 away from one throw to the next. The frame
 * the hand opens on is posed without it; the picture drawn keeps it.
 */
describe.skipIf(!HAVE_BODY)(`the hand opens at one place, whenever it throws${HAVE_BODY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const random = Math.random;
  afterEach(() => { Math.random = random; });
  const ONE: readonly { key: ThrowAnimKey; name: string; hold: number; stance?: 'crouch' | 'prone'; run?: true }[] = [
    { key: 'standThrow', name: 'standing, full', hold: 1.5 }, { key: 'standThrow', name: 'out of a run', hold: 1.5, run: true },
    { key: 'standToss', name: 'standing, a toss', hold: 0.2 }, { key: 'crouchThrow', name: 'crouched, full', stance: 'crouch', hold: 1.5 },
    { key: 'proneThrow', name: 'prone, full', stance: 'prone', hold: 1.5 },
  ];
  /** Twenty throws of the whole page, each after another wait: the hands, and how far the head was turned. `dress`: something more laid on each page's body. */
  const twenty = (soldier: Soldier, c: (typeof ONE)[number], dress?: (page: ReturnType<typeof throwingPage>) => void): { hands: (readonly [number, number, number])[]; looks: number[]; apart: number } => {
    let s = 4711;
    Math.random = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const hands: (readonly [number, number, number])[] = [], looks: number[] = [], next = steady(60);
    while (hands.length < 20) {                                  // a kit carries three
      const page = throwingPage({ soldier, ...(c.stance ? { stance: c.stance } : {}) });
      dress?.(page);
      for (let k = 0; k < 3 && hands.length < 20; k++) {
        for (let t = 1.5 + 5 * Math.random(); t > 0; t -= 1 / 60) page.picture(1 / 60);
        if (c.run) { page.wish.forward = 1; for (let i = 0; i < 40; i++) page.picture(1 / 60); page.wish.forward = 0; }
        const t = page.toss(c.hold, next);
        expect(t, `throw ${hands.length}`).not.toBeNull();
        hands.push(t!.hand);
        looks.push(Math.abs(page.play.animStats()?.look.yaw ?? 0));
      }
      page.dispose();
    }
    return { hands, looks, apart: Math.max(...hands.map((h) => Math.hypot(...h.map((v, i) => v - hands[0]![i]!)))) };
  };
  for (const soldier of ['MP2', 'MP6'] as const) for (const c of ONE) {
    it(`${soldier}'s soldier, ${c.name}: twenty throws at different moments of the idle, one place to 0.01`, () => {
      const { hands, looks, apart } = twenty(soldier, c), want = HANDS[soldier](c.key);
      const off = Math.max(...hands.map((h) => Math.hypot(...h.map((v, i) => v - want[i]!)))), turned = looks.filter((v) => v > 0.05).length;
      console.log(`ONE ${soldier}, ${c.name}: ${hands.length} throws, ${apart.toFixed(4)} apart at most, ${off.toFixed(4)} from the frame's; ${turned} with the head turned`);
      expect(apart).toBeLessThan(0.01);
      expect(off).toBeLessThan(0.05);
      // LATER 1733: goes with the glances. Prone, the head does not turn.
      if (c.stance !== 'prone') expect(turned, 'throws with the head turned aside').toBeGreaterThan(5);
    });
  }

  it('the same twenty throws tell of any other sway: a slight layer over the spine, with no head look', () => {
    const request = HeadLook.prototype.request;
    HeadLook.prototype.request = () => undefined;
    try {
      const still = twenty('MP2', ONE[0]!), swayed = twenty('MP2', ONE[0]!, (page) => {
        let t = 0;
        page.play.addPoseLayer({
          // A slow breath: a quarter turn at 0 to 2 in 100, a degree or two.
          sample: () => ({ parts: [{ index: 0, name: 'spinehi', rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], translation: [0, 0, 0] }], weight: 0.01 + 0.01 * Math.sin((t += 1 / 60) * 0.9) }),
        });
      });
      expect(still.apart).toBeLessThan(0.01);
      expect(swayed.apart).toBeGreaterThan(0.01);
    } finally { HeadLook.prototype.request = request; }
  });

  it('only the frame the hand is read at leaves the glance out: every picture draws the body as before', () => {
    const step = Animator.prototype.step;
    const run = (glanceInHand: boolean): { poses: string[]; hand: readonly number[]; look: number } => {
      let s = 4711;
      Math.random = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
      if (glanceInHand) Animator.prototype.step = function (this: Animator, dt, mover) { step.call(this, dt, { ...mover, headAhead: false }); };
      try {
        const page = throwingPage({ soldier: 'MP2' }), poses: string[] = [];
        const parts = ['head', 'neck', 'spinehi', 'spinelo', 'rhand', 'lhand', 'hips'];
        const draw = (): number => { poses.push(JSON.stringify(parts.map((p) => page.play.partPoint(p, [2, 0, 0])))); return 1 / 60; };
        for (let i = 0; i < 400; i++) { page.picture(1 / 60); draw(); }
        const t = page.toss(1.5, draw), look = Math.abs(page.play.animStats()?.look.yaw ?? 0);
        for (let i = 0; i < 60; i++) { draw(); page.picture(1 / 60); }
        page.dispose();
        return { poses, hand: t!.hand, look };
      } finally { Animator.prototype.step = step; }
    };
    const now = run(false), was = run(true);
    expect(now.look, 'the head is turned aside as the hand opens').toBeGreaterThan(0.05);
    expect(Math.hypot(...now.hand.map((v, i) => v - was.hand[i]!)), 'the glance moved the hand').toBeGreaterThan(0.03);
    expect(now.poses).toEqual(was.poses);
  });
});
