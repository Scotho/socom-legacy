// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { TICK_HZ } from '../../viewer/src/sim';
import { HAVE, NONE, rig, SKIPPED, type Side, type V3 } from './strikeRig';

/**
 * LATER 3178 on Sandstorm (research 174 sections 10.15 and 11.5): a strike's rocket is the CALLER's, and the feed and the
 * record name it RPG ROUND (Sujo's round is another weapon's: Explosion). Proven for an enemy, whoever calls: r0004, two
 * consoles, 2026-12-22 -- "1 fragged 2 with RPG ROUND" (J2-C2A, and again with every rocket's owner word 0x3, the caller's:
 * the shadow lane's strike 5, as reported), "2 fragged 1 with RPG ROUND" (J2-C2B). The caller's own death: "2 commits
 * suicide with RPG ROUND" (J2-C2-CASE2-CASE3). A team-mate's death: NOT CAPTURED, the room's rule for a presser's round.
 */
const LANDING: V3 = [2056, 118, 706];   // CLIFFS' first rocket: the capture's (2056, 115, 706), section 11.5

describe.skipIf(!HAVE('MP73'))(`LATER 3178: Sandstorm's rocket is its caller's (dev disc${SKIPPED})`, () => {
  for (const [who, sides, caller, victim] of [
    ['the host calls and the joined player dies (J2-C2A, strike 5)', ['terrorist', 'seal'], 1, 2],
    ['the joined player calls and the host dies (J2-C2B)', ['seal', 'terrorist'], 2, 1],
  ] as [string, Side[], number, number][]) {
    it(`CLIFFS, ${who}: the caller's kill with RPG ROUND on every page, in the counters, the match record and the replay, and the round ends on the last man`, async () => {
      const h = await rig('MP73', sides);
      h.call(caller, 'AIRSTRIKE AT CLIFFS');
      h.stand(victim, LANDING);
      h.untilDead(victim);
      for (const page of [1, 2]) {
        expect(h.kills(page)).toHaveLength(1);
        expect(h.kills(page)[0]).toMatchObject({ killer: caller, victim, weapon: 'RPG ROUND', how: 'weapon' });
        expect(h.line(page)).toBe(`p${caller} fragged p${victim} with RPG ROUND`);
      }
      expect(h.counts(caller)).toEqual({ ...NONE, kills: 1 });
      expect(h.counts(victim)).toEqual({ ...NONE, deaths: 1 });
      for (let i = 0; i < 60 * TICK_HZ && !h.reports.length; i++) h.step();
      expect(h.clients.get(1)!.of('eliminated')).toEqual([expect.objectContaining({ winner: 'terrorist' })]);
      expect(h.reports[0]!.wins).toEqual({ seal: 0, terrorist: 1 });
      expect(h.record.round(1).events.filter((e) => e.kind === 'kill')).toEqual([
        expect.objectContaining({ killer: String(100 + caller), victim: String(100 + victim), weapon: 'RPG ROUND', how: 'weapon' }),
      ]);
      expect(h.replayed().flatMap((r) => (r.kind === 'event' && r.event.type === 'kill' ? [r.event] : []))).toEqual([
        expect.objectContaining({ killer: caller, victim, weapon: 'RPG ROUND', how: 'weapon' }),
      ]);
    }, 300_000);
  }

  it('the caller under his own rocket: his suicide, one death, no kill, 2 points lost (J2-C2-CASE2-CASE3)', async () => {
    const h = await rig('MP73', ['seal', 'terrorist']);
    h.call(2, 'AIRSTRIKE AT CLIFFS');
    h.stand(2, LANDING);
    const score = h.room.player(2)!.score;
    h.untilDead(2);
    expect(h.room.player(2)!.score - score).toBe(-2);
    for (const page of [1, 2]) expect(h.line(page)).toBe('p2 commits suicide with RPG ROUND');
    expect(h.record.round(1).events.filter((e) => e.kind === 'kill')).toEqual([expect.objectContaining({ victim: '102', weapon: 'RPG ROUND', how: 'suicide' })]);
    expect(h.counts(2)).toEqual({ ...NONE, deaths: 1, suicides: 1 });
  }, 300_000);

  for (const friendlyFire of [false, true]) {
    it(`a reading, no capture: a team-mate under the rocket, friendly fire ${friendlyFire ? 'on' : 'off'}: the caller's team kill at -2, the feed's fragged line`, async () => {
      const h = await rig('MP73', ['seal', 'terrorist', 'terrorist'], friendlyFire);
      h.call(2, 'AIRSTRIKE AT CLIFFS');
      h.stand(3, LANDING);
      const score = h.room.player(2)!.score;
      h.untilDead(3);
      expect(h.kills()[0]).toMatchObject({ killer: 2, victim: 3, weapon: 'RPG ROUND', how: 'teamkill' });
      expect(h.line(1)).toBe('p2 fragged p3 with RPG ROUND');
      expect(h.counts(2)).toEqual({ ...NONE, teamKills: 1 });
      expect(h.counts(3)).toEqual({ ...NONE, deaths: 1 });
      expect(h.room.player(2)!.score - score).toBe(-2);
    }, 300_000);
  }
});

/**
 * The strike's clock against the original's (research 174 section 11.5; the rules reader's F4). MEASURED on nine CLIFFS
 * strikes on two consoles (r0004, 2026-12-22, 18 logs): the pick to the first rocket 243 and 244 game frames, 8.03 s (one
 * strike, its pick stamped to one frame); 13 rockets in nine logs, 12 in the other nine; a burst of 5, then of 8 or 7; the
 * second burst's first rocket 139 to 152 frames after the strike's first; the twelfth 218 to 235, the thirteenth 225 to 241.
 * The tolerance: 0.1 s on the pick's lead (three game frames), and the logs' own spread widened by the same 0.1 s after it.
 */
describe.skipIf(!HAVE('MP73'))(`Sandstorm's strike keeps the measured clock (dev disc${SKIPPED})`, () => {
  it('CLIFFS: the first rocket 8.03 s after the pick, 12 or 13 in bursts of 5 and 7 or 8, about 8 s in all', async () => {
    const h = await rig('MP73', ['terrorist', 'seal']);     // the radio is the Terrorists'
    const at: number[] = [], seen = new Set<number>();
    h.call(1, 'AIRSTRIKE AT CLIFFS');
    const picked = h.room.tick - 2;                              // `call` steps twice after the press
    for (let i = 0; i < 32 * TICK_HZ; i++) {
      h.step();
      for (const f of h.room.sceneFlights()) if (!seen.has(f.pid)) { seen.add(f.pid); at.push((h.room.tick - picked) / TICK_HZ); }
    }
    const GAME_FRAMES = 30.25, TOL = 0.1, from = at.map((t) => t - at[0]!);
    expect(Math.abs(at[0]! - 8.03)).toBeLessThanOrEqual(TOL);
    expect([12, 13]).toContain(at.length);
    const first = from.filter((t) => t < 3.5), second = from.slice(first.length);
    expect(first).toHaveLength(5);
    expect([7, 8]).toContain(second.length);
    const within = (t: number, lo: number, hi: number): void => {
      expect(t).toBeGreaterThanOrEqual(lo / GAME_FRAMES - TOL);
      expect(t).toBeLessThanOrEqual(hi / GAME_FRAMES + TOL);
    };
    within(second[0]!, 139, 152);
    within(from[11]!, 218, 235);
    if (from.length === 13) within(from[12]!, 225, 241);
  }, 300_000);
});
