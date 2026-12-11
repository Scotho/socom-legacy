import { describe, expect, it } from 'vitest';
import { PISTOL_HAND_ANIMS, throwClipSeconds } from '@s2u/scene';
import { GrenadeCore } from '../src/grenadeCore';
import type { PlaySnapshot } from '../src/walk';

/**
 * B2-19 = LATER 1484, the throw start's half (the fable review's P3; reading, pending review): r0004's CanStartThrow
 * (`r0004:0x005a3350`, D4:L498360-498393) asks `IsThrowing(actor, 0)` (`0x005ad9f0`, D4:L503634-503657), whose argument-0
 * branch holds `Pistol peek right toss` and `Pistol peek left toss` (r4 0x409cf0-0x409d08; the atlas labels, L66) -- so
 * no second throw starts while a pistol peek toss plays. r0001's list (`FUN_0059d830` D:L457352-457355) holds neither.
 * The page's thrower holds it by its own phase: a press while the throw's clip plays (`'throwing'`, to the pop) only
 * keeps the button's level for the pop (`GrenadeCore.pull`, GRENADE-RETHROW), so no `throwStart` is told before it.
 * A pin of the page as it stands; its RED is the mutation (TESTING, "RED is the mutation").
 */

const DT = 1 / 60;

const snap = (over: Partial<PlaySnapshot> = {}): PlaySnapshot => ({
  feet: [100, 50, 200], yaw: 90, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand',
  landing: null, jumps: 0, ...over,
} as PlaySnapshot);

/** The sidearm in the hand, peeking to `side` with the lean clip on (`stance`: state 3's `peek-right` / `peek-left`). */
function peeking(side: 1 | -1) {
  const g = new GrenadeCore({
    grid: () => null, snapshot: () => snap({ peek: side, leanClip: true } as Partial<PlaySnapshot>), view: () => 'third',
    pistol: () => true,
  });
  g.setKit(['M67', 'M67', 'HE']);
  const starts: string[] = [];
  g.on('throwStart', (e) => { starts.push(e.anim.type); });
  const run = (n: number): void => { for (let i = 0; i < n; i++) g.update(DT); };
  return { g, starts, run };
}

describe('B2-19 (L66): no throw starts during a pistol peek toss, on the page (r0004 CanStartThrow -> IsThrowing(actor, 0))', () => {
  for (const [side, type] of [[1, 'Pistol peek right toss'], [-1, 'Pistol peek left toss']] as const) {
    /** The first toss told and its clip playing; the next press `under` updates after the first release. */
    const tossed = () => {
      const s = peeking(side);
      expect(s.g.select('M67')).toBe(true);
      s.run(5);
      s.g.pull();
      s.run(20);
      s.g.release();
      s.run(1);
      expect(s.starts, 'the first toss: the pistol pair').toEqual([type]);
      expect(s.g.phase(), 'the toss clip playing').toBe('throwing');
      return s;
    };
    /**
     * The updates of the pistol pair's clip from the first start (`throwClipSeconds`, `PISTOL_HAND_ANIMS`), less one each
     * end: each asserts the one start told; `between` presses or lets go. Read by the clock, not the thrower's phase, so
     * a thrower that left `'throwing'` early is still asked.
     */
    const underClip = (s: ReturnType<typeof peeking>, between?: (n: number) => void): void => {
      const clip = PISTOL_HAND_ANIMS[side === 1 ? 'seal_toss_rlean' : 'seal_toss_llean']!;
      const n = Math.floor(throwClipSeconds(clip) / DT) - 2;
      expect(n, 'the clip runs past half a second').toBeGreaterThan(30);
      for (let i = 0; i < n; i++) {
        between?.(i);
        s.run(1);
        expect(s.starts, `${i + 1} updates in, the clip playing`).toEqual([type]);
      }
    };

    it(`${type}: a press under the clip, held long enough to throw (0.2 s) and let go there, tells no second throwStart before the pop`, () => {
      const s = tossed();
      s.g.pull();
      underClip(s, (n) => { if (n === 12) s.g.release(); });
      expect(s.starts, 'nothing started under the clip').toEqual([type]);
    });

    it(`${type}: a press under the clip held to the pop tells no second throwStart before it`, () => {
      const s = tossed();
      s.g.pull();
      underClip(s);
      expect(s.starts, 'nothing started under the clip').toEqual([type]);
    });
  }
});
