// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { BodyFlag } from '../src/net/protocol';
import { bodiesOfStates, PAGE_HOSTAGE_ID_BASE } from '../src/pushApartPage';

/**
 * LATER 711 (research 426 s9): the page's other bodies from the client's snapshot bodies -- the living only, the stance
 * code as the posture (`STANCE_CODES`: 0 stand, 1 crouch, 2 prone). The fresh review's finding 1 on 328db89954.
 * HOSTAGE-SOLID (2026-12-05; reading, pending review): the room's hostages among the bodies (from `PAGE_HOSTAGE_ID_BASE`)
 * are KEPT while alive, as AI bodies, so the page's own prediction slides against them as the room's does; a dead one is
 * dropped as a dead seat is; the hostage following the page's own seat is KEPT -- the capture HOSTAGE-SOLID-r0004
 * (reading.md case 2) measured a leader collide with his own follower, so the `+0xeac` pair skip (D:L417479-417480) is
 * not that pair (`HOSTAGE_ESCORT_PAIR_SKIP_PLACEHOLDER` false), as the room's `seatBodies` has it.
 */
describe('LATER 711 / HOSTAGE-SOLID: the page offers the living seats and the living hostages', () => {
  const body = (id: number, alive: boolean, stance = 0) => ({ id, feet: [id, 0, 0] as [number, number, number], stance, flags: alive ? BodyFlag.Alive : 0 });
  it('keeps the living hostages (as AI bodies) and the living seats with their posture; drops a dead seat and a dead hostage', () => {
    const out = bodiesOfStates([body(1, true, 0), body(2, true, 1), body(3, false), body(PAGE_HOSTAGE_ID_BASE, true), body(PAGE_HOSTAGE_ID_BASE + 3, true, 1), body(PAGE_HOSTAGE_ID_BASE + 1, false), body(4, true, 2)]);
    expect(out).toEqual([
      { x: 1, y: 0, z: 0, stance: 'stand' },
      { x: 2, y: 0, z: 0, stance: 'crouch' },
      { x: PAGE_HOSTAGE_ID_BASE, y: 0, z: 0, stance: 'stand', ai: true },
      { x: PAGE_HOSTAGE_ID_BASE + 3, y: 0, z: 0, stance: 'crouch', ai: true },
      { x: 4, y: 0, z: 0, stance: 'prone' },
    ]);
  });
  it("keeps the hostage following the page's own seat, as another seat's follower and an unled one", () => {
    const leaders = new Map<number, number | null>([[PAGE_HOSTAGE_ID_BASE, 1], [PAGE_HOSTAGE_ID_BASE + 1, 2], [PAGE_HOSTAGE_ID_BASE + 2, null]]);
    const out = bodiesOfStates([body(2, true), body(PAGE_HOSTAGE_ID_BASE, true), body(PAGE_HOSTAGE_ID_BASE + 1, true), body(PAGE_HOSTAGE_ID_BASE + 2, true)], undefined,
      { self: 1, leaderOf: (id) => leaders.get(id) });
    expect(out.map((b) => b.x)).toEqual([2, PAGE_HOSTAGE_ID_BASE, PAGE_HOSTAGE_ID_BASE + 1, PAGE_HOSTAGE_ID_BASE + 2]);
  });
  it('no client yet: no bodies', () => {
    expect(bodiesOfStates(undefined)).toEqual([]);
  });
});
