// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeSnapshot, epochNewer, TICK_HZ } from '../../viewer/src/sim';
import { DISC, NONE, rig, SKIPPED } from './strikeRig';

/**
 * LEVEL-LEFT (the rules reader's F6 on Sandstorm, 2026-12-22; research 174 section 10.15): a match abandoned, or returned
 * to its lobby, leaves the level, and in the original the level's programs go with it (its unload, `FUN_002ab3f0` D:L151580-151590).
 * The room cleared the air alone, so a strike called just before went on and fired at the players of the waiting room. Now
 * the room lays the round start's own reset there: no round comes, the wall the strike would open stands, and the next
 * round opens on a whole level whose radio can be called again. Sujo stands for every map: the reset names none.
 */
const WALL = 'worldmodel/access2/access2=access2/good_parts';

describe.skipIf(!DISC)(`LEVEL-LEFT: a level left takes its running programs with it (dev disc${SKIPPED})`, () => {
  for (const how of ['abandoned, a side emptied', 'returned to its lobby'] as const) {
    it(`a strike called two seconds before the match is ${how}: nothing is fired in the waiting room, and the next round opens whole`, async () => {
      const h = await rig('MP61', ['seal', 'terrorist']);
      h.call(1, 'AIRSTRIKE ON WHISKEY');
      h.step(2 * TICK_HZ);
      expect(h.room.world.running('destroy_strike_1')).toBe(true);
      const states = (): string => JSON.stringify(h.room.world.states());
      const page = h.clients.get(1)!, epoch = page.of('roundStart').at(-1)!.epoch!;
      if (how === 'returned to its lobby') (h.room as unknown as { returnToLobby(): void }).returnToLobby();
      h.leave(2);                                                // the side emptied: the abandon, or a lobby that waits for him
      if (how !== 'returned to its lobby') expect(page.of('abandoned')).toHaveLength(1);
      expect(h.room.world.running('destroy_strike_1')).toBe(false);
      const waiting = states();
      h.stand(1, h.nodeAt('astrike1'));
      const before = h.counts(1);
      h.step(25 * TICK_HZ);
      expect(page.of('sceneRound')).toHaveLength(0);
      expect(h.kills()).toHaveLength(0);
      expect(h.room.player(1)!.alive).toBe(true);
      expect(h.counts(1)).toEqual(before);
      expect(h.room.world.isActive(WALL)).toBe(true);
      expect(states()).toBe(waiting);

      // The pages follow the room's epoch: a later one resets their own world and doors (`NetClient.newEpoch`).
      const told = page.frames.flatMap((f) => { const { env } = decodeSnapshot(f); return env ? [env] : []; }).at(-1)!;
      expect(epochNewer(told.epoch, epoch)).toBe(true);

      const rounds = page.of('roundStart').length;
      h.join(3, 'terrorist');
      for (let i = 0; i < 30 * TICK_HZ && page.of('roundStart').length === rounds; i++) h.step();
      expect(page.of('roundStart').length).toBe(rounds + 1);
      expect(epochNewer(page.of('roundStart').at(-1)!.epoch!, told.epoch)).toBe(true);
      expect(states()).toBe(waiting);                            // the round's own reset finds nothing left to put back
      h.step(10);
      h.call(1, 'AIRSTRIKE ON WHISKEY');
      h.stand(3, h.nodeAt('astrike1'));
      h.untilDead(3);
      expect(h.room.world.isActive(WALL)).toBe(false);
      expect(h.counts(3)).toMatchObject({ ...NONE, deaths: 1, suicides: h.counts(3).suicides });   // whose kill it is: strikeOwner
    }, 300_000);
  }

  it('the doors, the gates and the cranes are put back at the abandon too, as at a round\'s start', async () => {
    const h = await rig('MP61', ['seal', 'terrorist']);
    const reset: string[] = [];
    for (const part of ['world', 'doors', 'gates', 'cranes'] as const) {
      const set = h.room[part] as { reset(): void }, own = set.reset.bind(set);
      set.reset = () => { reset.push(part); own(); };
    }
    h.leave(2);
    expect(reset).toEqual(['world', 'doors', 'gates', 'cranes']);
  }, 300_000);
});
