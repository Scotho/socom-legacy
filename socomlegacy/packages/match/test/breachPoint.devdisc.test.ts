import { describe, expect, it } from 'vitest';
import { TICK_HZ } from '../../viewer/src/sim';
import { HAVE, SKIPPED, rig } from './strikeRig';

/**
 * LATER 3178, the breach's point (research 174 section 10.15): an action a called program executes is worth its points to
 * the HOST's own player, whoever called (`FUN_002b3580()` handed to `FUN_002b44e0`, then `FUN_002bb5b0` D:L160627-160646).
 * MEASURED once with the two apart (J2-SUJO-1). Two strikes execute one: MP61's Whiskey (`destroy_strike_1`) and MP82's
 * (`destroy_ladderhit`), both `set_access2`. Here the host is the lobby's (`RoomOptions.hostSeat`).
 */
const wall = 'worldmodel/access2/access2=access2/good_parts';
type Rig = Awaited<ReturnType<typeof rig>>;
/** Steps until the wall is down; what each seat's score gained from `from`. */
const breach = (h: Rig, seats: number[]): number[] => {
  const from = seats.map((id) => h.room.player(id)?.score ?? 0);
  for (let i = 0; i < 25 * TICK_HZ && h.room.world.isActive(wall); i++) h.step();
  expect(h.room.world.isActive(wall), 'the wall is down').toBe(false);
  h.step(2);
  return seats.map((id, i) => (h.room.player(id)?.score ?? 0) - from[i]!);
};

describe.skipIf(!HAVE('MP61') || !HAVE('MP82'))(`LATER 3178: the breach's point is the host's${SKIPPED}`, () => {
  for (const stem of ['MP61', 'MP82']) {
    it(`${stem}'s Whiskey called by a joined SEAL: 1 to the Terrorist host, nothing to the caller`, async () => {
      const h = await rig(stem, ['terrorist', 'seal', 'seal']);
      h.call(2, 'AIRSTRIKE ON WHISKEY');
      expect(breach(h, [1, 2, 3])).toEqual([1, 0, 0]);
      expect(h.room.world.actionUsed(h.room.world.meta.actions.findIndex((a) => a.valve.toLowerCase() === 'set_access2'))).toBe(true);
    }, 300_000);
  }

  it('a dead host has it still (J2-SUJO-1: he died first or after, the point stands)', async () => {
    const h = await rig('MP61', ['terrorist', 'seal', 'terrorist']);
    h.call(2, 'AIRSTRIKE ON WHISKEY');
    (h.room as unknown as { kill(v: unknown, k: unknown, w: string, how: string, cause: number): void }).kill(h.room.player(1), null, 'x', 'fall', 0);
    expect(breach(h, [1, 2, 3])).toEqual([1, 0, 0]);
  }, 300_000);

  it('BREACH_POINT_HOST_ADAPTATION: the role is read when the wall falls; no host, or one not in the match on a side, and nobody has it', async () => {
    let host: number | null = 1;
    const moved = await rig('MP61', ['terrorist', 'seal', 'seal'], false, () => host);
    moved.call(2, 'AIRSTRIKE ON WHISKEY');
    moved.step(TICK_HZ);
    host = 3;
    expect(breach(moved, [1, 2, 3])).toEqual([0, 0, 1]);
    const none = await rig('MP61', ['terrorist', 'seal'], false, () => null);
    none.call(2, 'AIRSTRIKE ON WHISKEY');
    expect(breach(none, [1, 2])).toEqual([0, 0]);
    const left = await rig('MP61', ['terrorist', 'seal', 'terrorist']);
    left.call(2, 'AIRSTRIKE ON WHISKEY');
    left.leave(1);
    expect(breach(left, [2, 3])).toEqual([0, 0]);
  }, 300_000);

  it('once a round: a wall whose action has scored gives nothing when the strike runs it again', async () => {
    const h = await rig('MP61', ['terrorist', 'seal']);
    h.room.world.markUsed(h.room.world.meta.actions.findIndex((a) => a.valve.toLowerCase() === 'set_access2'));
    h.call(2, 'AIRSTRIKE ON WHISKEY');
    expect(breach(h, [1, 2])).toEqual([0, 0]);
  }, 300_000);

  it("a wall's own death is not this rule's: the host gets nothing by it (ACTION_POINTS_ACTOR_READING, the charge's owner, unchanged)", async () => {
    const h = await rig('MP61', ['terrorist', 'seal']);
    const health = h.room.world.health as unknown as { list: { id: number; program: { name: string } }[]; apply(id: number, base: number, rated: () => number, piercing: number, factor: number, at: number[]): { died: boolean } };
    const access1 = health.list.find((d) => d.program.name.toLowerCase() === 'access1')!;
    expect(health.apply(access1.id, 1e6, () => 1e6, 0, 1, [0, 0, 0]).died).toBe(true);
    h.step(2);
    expect(h.room.player(1)!.score).toBe(0);
    expect(h.room.world.actionUsed(h.room.world.meta.actions.findIndex((a) => a.valve.toLowerCase() === 'set_access1')), 'left for actionDied to score').toBe(false);
  }, 120_000);
});
