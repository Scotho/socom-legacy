import { describe, expect, it } from 'vitest';
import { agreedPlace, type V3 } from '../e2e/hostageRoundOps';

/**
 * #1092: Death Trap's round aimed FOLLOW! at the place it had PUT the hostage before the player walked up; by then he
 * stood 4.6 units off (a player's bump moves one 4.6-5.3; the record does not show what moved him), in the room and on the page alike (Shadow PC 3, 2026-12-22, `64d9a02ffe`:
 * the figures below), and no pitch found the body. The place is now read right before the aim, from both.
 */
const PUT: V3 = [1095.85, 157.7, 1624.24], ROOM: V3 = [1098.8, 154, 1620.7], PAGE: V3 = [1098.75, 154, 1620.625];
const reads = (list: { room: V3; page: V3 | null }[]) => { let i = 0; return () => Promise.resolve(list[Math.min(i++, list.length - 1)]!); };

describe('agreedPlace: where a hostage is now, for the room and the page (#1092)', () => {
  it('gives the place he stands at now, not the one he was put at', async () => {
    const at = await agreedPlace(241, reads([{ room: ROOM, page: PAGE }]), { waitMs: 50, everyMs: 5 });
    expect(at).toEqual(ROOM);
    expect(at).not.toEqual(PUT);
  });
  it('waits while the page still draws him where he was', async () => {
    expect(await agreedPlace(241, reads([{ room: ROOM, page: PUT }, { room: ROOM, page: PUT }, { room: ROOM, page: PAGE }]), { waitMs: 2_000, everyMs: 5 })).toEqual(ROOM);
  });
  it('a room and a page that stay over a unit apart are a fault, told with both places', async () => {
    await expect(agreedPlace(241, reads([{ room: PUT, page: PAGE }]), { waitMs: 30, everyMs: 5 }))
      .rejects.toThrow('hostage 241: the room has him at 1095.85 157.70 1624.24, the page draws him at 1098.75 154.00 1620.63, 4.6 u apart');
  });
  it('a hostage the page does not draw is a fault too', async () => {
    await expect(agreedPlace(241, reads([{ room: ROOM, page: null }]), { waitMs: 30, everyMs: 5 })).rejects.toThrow('the page does not draw him');
  });
});
