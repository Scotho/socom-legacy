import { describe, expect, it } from 'vitest';
import { Button, simClipsFromBytes, type SimClips } from '../../viewer/src/sim';
import { applyKnock, type Knock } from '../../viewer/src/net/blast';
import { DEATH_CAUSE } from '../../viewer/src/net/deaths';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { agree, floor, ladderPolys, roomPagePair, simMap, type Seen } from './helpers/roomPagePair';

/**
 * HS-077 (research 86 s2.11, "The ways off the rungs"): a body leaving the ladder low on it, in the real room and on the
 * page together -- a knock, a death, the slide, a state laid back and handed back -- from the same height, onto the floor
 * it climbed from, with a floor 4 under it. The rules' own numbers are viewer `ladderExit.test.ts`'s. Unit test; skipped
 * without the fixtures.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;
const STILL = { forward: 0, right: 0, boost: false };

describe.skipIf(noData)(`HS-077: off the rungs under the foot's floor, the room beside the page${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  let loaded: SimClips | null = null;
  type Pair = ReturnType<typeof roomPagePair>;
  type Log = { room: Seen; page: Seen }[];

  /** Both on the rungs: at the mount's end, or (`low`) climbed down until the feet are more than 3 under the floor. */
  function onRungs(low: boolean, log: Log): Pair {
    const map = simMap([...ladderPolys(), floor(-1200, 0, 1200, 1200, -4)]);
    const p = roomPagePair(map, (loaded ??= simClipsFromBytes(PACK!, READERC)), [0, 10, 24]);
    for (let i = 0; i < 400 && p.moves.climbPrompt()?.kind !== 'ladder'; i++) p.step({ forward: 1 });
    log.push(p.step({ buttons: Button.Action }));
    for (let i = 0; i < 400 && p.moves.state().kind !== 'ladder'; i++) log.push(p.step({}));
    if (low) for (let i = 0; i < 40 && p.seat.sim.walker.state.y >= -3; i++) log.push(p.step({ forward: -1 }));
    expect(p.moves.state().kind).toBe('ladder');
    const y = p.seat.sim.walker.state.y;
    if (low) { expect(y).toBeLessThan(-3); expect(y).toBeGreaterThan(-3.33); } else expect(y).toBeCloseTo(-0.28, 1);
    return p;
  }
  function onTheFloor(log: Log): void {
    agree(log);
    const end = log.at(-1)!.room;
    expect([end.kind, end.airborne]).toEqual(['none', false]);
    expect(end.feet[1]).toBeCloseTo(0, 4);
  }

  for (const low of [false, true]) {
    const where = low ? 'the lowest point' : "the mount's end";

    it(`${where}: a knock`, () => {
      const log: Log = [], p = onRungs(low, log), y = p.seat.sim.walker.state.y;
      const knock: Knock = { velocity: [4, 20, 15], fall: 'fallForward' };
      const laid = (p.room as unknown as { layKnock(q: unknown, k: Knock): Knock | null }).layKnock(p.seat, knock);
      expect(laid).toEqual(knock);
      expect(applyKnock(p.page.walker, p.pageMoves, knock)).toBe(true);
      for (const w of [p.seat.sim.walker, p.page.walker]) expect(w.state.y).toBeCloseTo(y + 4.093, 2);
      for (let i = 0; i < 400; i++) log.push(p.step({}));
      onTheFloor(log);
    });

    it(`${where}: a death, the bomb he carried dropped from over the floor`, () => {
      const p = onRungs(low, []), y = p.seat.sim.walker.state.y;
      const drops: number[] = [];
      const room = p.room as unknown as { bomb: unknown; kill(...a: unknown[]): void }, was = room.bomb;
      room.bomb = { dropped: (_id: number, _team: number, feet: readonly number[]) => { drops.push(feet[1]!); } };
      try { room.kill(p.seat, null, null, 'fall', DEATH_CAUSE.FALL); } finally { room.bomb = was; }
      const w = p.page.walker;
      p.pageMoves.reset(w); w.setAirborne(true); w.dead = true;     // the page's `WalkMode.setDead`
      expect(drops).toHaveLength(1);
      expect(drops[0]!).toBeGreaterThan(0);
      for (const b of [p.seat.sim.walker, w]) expect(b.state.y).toBeCloseTo(y + 4.093, 2);
      for (let i = 0; i < 40; i++) { p.room.step(); w.tick(STILL); }
      for (const b of [p.seat.sim.walker, w]) { expect(b.airborne).toBe(false); expect(b.state.y).toBeCloseTo(0, 4); }
    });

    it(`${where}: the slide`, () => {
      const log: Log = [], p = onRungs(low, log);
      log.push(p.step({ buttons: Button.Action }));
      for (let i = 0; i < 400 && p.moves.state().kind !== 'none'; i++) log.push(p.step({}));
      expect(log.some((e) => e.room.kind === 'ladderSlide')).toBe(true);
      expect(log.some((e) => e.room.kind === 'ladderSlideLand')).toBe(true);
      onTheFloor(log);
    });

    it(`${where}: the page's state laid back, the room's body handed back`, () => {
      const log: Log = [], p = onRungs(low, log), w = p.page.walker;
      const body = w.saveState(), kept = p.pageMoves.keep();
      w.tick({ ...STILL, forward: 1 });
      p.pageMoves.reset(); w.restoreState(body); p.pageMoves.restore(kept);
      w.handBack(); p.seat.sim.walker.handBack();
      for (let i = 0; i < 200 && p.moves.state().kind !== 'none'; i++) log.push(p.step({ forward: -1 }));
      expect(log.some((e) => e.room.kind === 'ladderOffBottom')).toBe(true);
      onTheFloor(log);
    });
  }
});
