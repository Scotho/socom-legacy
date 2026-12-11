import { describe, expect, it } from 'vitest';
import { M67 } from '@s2u/scene';
import { applyHit, freshHealth, isDead, PART, resolveBlast, type Health } from '../src/sim';

/**
 * LATER 1707 (GRENADE-50U-BAND; the parity half; reading, pending review, plus the capture's part events). r0004's hit
 * on one part, FUN_005ab3a0 (D4:L502504-502583; r0001 twin FUN_005a5830 D:L461469-461547):
 *   - has NO "already dead" return: the blast's fragment loop (D4:L500264-500285; D:L459236-459257) and the pellet
 *     loops (D4:L500582-500600, D4:L505771-505790) do not stop at death, and every hit still writes;
 *   - runs its BODY case (the armour step, then each limb capped at max x BODY / BODY max) only while BODY is above 0
 *     (D4:L502530; D:L461493). A limb at 0 passes to that same test.
 * The ATLAS reading: atlas-parity, w-frag-50u/reading.md, sha256 7f1bd167676031260a5e1992d95c41529de265919aeeaac95a1ba51141248d06.
 * The port's `applyHit` returned at once on a dead body and ran the BODY case at any BODY hp. It now returns whether THIS
 * hit killed (dead after, not dead before), so every caller's kill (credit, assists, the death's frame, the killer's
 * name) is unchanged; only the parts and the armour a death leaves change.
 *
 * Layer (a): the seven part events of GRENADE-BLAST-LADDER-r0004 (measured, one console, a PC run; hub
 * D:/s2u-records/GRENADE-BLAST-LADDER-r0004/x/, zip sha256 04208c5d6fe5bfbbaf5b1c34a6caf8d396439417d4ebff8ddf155e8ec73238ba;
 * external): each round's whole loss in one blast update, an M67 fragment (140 at under 75 u) at piercing 4 --
 *   - "all but HEAD" [0,30,30,50,30,30], the armour lost BODY 3.75 only (K50-2 also RLEG 3.75; K50-3, C50-1, C50-5);
 *   - "all six" [8,30,30,50,30,30], the armour lost BODY 3.75 only (K50-5, K50-6, K25-1).
 */

const FRAG = 140, PIERCING = 4;
const lost = (h: Health): number[] => freshHealth().hp.map((v, i) => v - h.hp[i]!);
const armourLost = (h: Health): number[] => freshHealth().armour.map((v, i) => +(v - h.armour[i]!).toFixed(6));

describe('LATER 1707: a hit writes after death; the BODY case only while BODY lives (FUN_005ab3a0 D4:L502504-502583)', () => {
  it('one BODY fragment: "all but HEAD", BODY armour 3.75 (K50-3, C50-1, C50-5)', () => {
    const h = freshHealth();
    expect(applyHit(h, PART.BODY, FRAG, PIERCING)).toBe(true);
    expect(lost(h)).toEqual([0, 30, 30, 50, 30, 30]);
    expect(armourLost(h)).toEqual([0, 0, 0, 3.75, 0, 0]);
  });

  it('BODY then HEAD: "all six" -- the HEAD hit on a dead body still writes; the kill is the first hit only (K50-5, K50-6)', () => {
    const h = freshHealth();
    expect(applyHit(h, PART.BODY, FRAG, PIERCING)).toBe(true);
    expect(applyHit(h, PART.HEAD, FRAG, PIERCING)).toBe(false);       // not a second kill
    expect(lost(h)).toEqual([8, 30, 30, 50, 30, 30]);
    expect(armourLost(h)).toEqual([0, 0, 0, 3.75, 0, 0]);
  });

  it('HEAD then BODY: "all six" too -- was HEAD alone (the port stopped at the first kill)', () => {
    const h = freshHealth();
    expect(applyHit(h, PART.HEAD, FRAG, PIERCING)).toBe(true);
    expect(applyHit(h, PART.BODY, FRAG, PIERCING)).toBe(false);
    expect(lost(h)).toEqual([8, 30, 30, 50, 30, 30]);
    expect(armourLost(h)).toEqual([0, 0, 0, 3.75, 0, 0]);
  });

  it('a second BODY fragment on a dead BODY changes nothing: BODY armour 3.75 exactly once (D4:L502530)', () => {
    const h = freshHealth();
    applyHit(h, PART.BODY, FRAG, PIERCING);
    expect(applyHit(h, PART.BODY, FRAG, PIERCING)).toBe(false);
    expect(armourLost(h)).toEqual([0, 0, 0, 3.75, 0, 0]);
  });

  it('BODY then a limb at 0: the redirect meets the same test, nothing more (K50-2: BODY and RLEG armour 3.75 each)', () => {
    const h = freshHealth();
    applyHit(h, PART.RLEG, FRAG, PIERCING);                            // RLEG first: its own armour 3.75, RLEG to 0
    applyHit(h, PART.BODY, FRAG, PIERCING);
    expect(applyHit(h, PART.RLEG, FRAG, PIERCING)).toBe(false);        // RLEG at 0 -> BODY, which is at 0: nothing
    expect(lost(h)).toEqual([0, 30, 30, 50, 30, 30]);
    expect(armourLost(h)).toEqual([0, 0, 0, 3.75, 3.75, 0]);
  });

  it('a HEAD kill alone leaves the limbs (K50-1 [8,0,0,0,30,0], C50-3 [8,0,0,0,0,0])', () => {
    const h = freshHealth();
    expect(applyHit(h, PART.HEAD, FRAG, PIERCING)).toBe(true);
    expect(applyHit(h, PART.RLEG, FRAG, PIERCING)).toBe(false);
    expect(lost(h)).toEqual([8, 0, 0, 0, 30, 0]);
    expect(isDead(h)).toBe(true);
  });

  it('resolveBlast: died once however many fragments land after the kill; every fragment reported', () => {
    let s = 7;
    const rnd = (): number => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 400; i++) {
      const h = freshHealth();
      const out = resolveBlast(h, { feet: [10, 0, 0], posture: 'stand', yaw: 0 }, [0, 1, 0], { record: M67, piercing: PIERCING, fragments: true }, rnd, true, [0, 0, 0])!;
      expect(out.died).toBe(isDead(h));
      expect(out.hits.length).toBe(out.fragments);
      // every part a fragment named lost its whole health (the after-death writes), or was capped by the BODY's death
      for (const x of out.hits) expect(h.hp[x.part]).toBe(0);
    }
  });
});
