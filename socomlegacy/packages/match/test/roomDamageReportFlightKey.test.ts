import { describe, expect, it } from 'vitest';
import { fight, type Fight } from './helpers/shotFights';

/**
 * LATER 1916 (LATER 1915's review: a launched round's trigger-shot key must be one per FLIGHT, not per reusable `pid`).
 * PRODUCT TRACK, part of `DAMAGE_REPORT_ADAPTATION` -- a browser adaptation with no original; display only (the damage
 * board), nothing the game simulates. `pid` restarts at the room's `clearAir` (PF-28), which `abandon` and
 * `returnToLobby` call without clearing the damage books (only `startRound` does): a new flight given an old flight's
 * pid, landing on the same victim with nothing between, must still book its own shot.
 * The room: a respawn game lobby (`heldLaunch`), so nothing launches a round -- whose `startRound` would clear the books
 * -- between the two flights. The air is cleared by the room's real `abandon` and `returnToLobby` (private, called
 * directly): `clearAir` with the books kept, each body respawned with a fresh kit (the launcher's one round back), then
 * set back where the fight stood.
 */

type Line = { hits: number; health: number; shots?: { part: number | null; dmg: number; weapon: string }[] };
/** The room's own book line: victim 1's tally of attacker 2 (`damageRound`). */
const tally = (s: Fight): Line | undefined => s.book().get(1)?.get(2) as Line | undefined;
/** The pids of player 2's launched LAW HEATs, as the victim's page is told them (`grenade`). */
const heatPids = (s: Fight): number[] => s.c[0]!.of('grenade').filter((g) => g.id === 2 && g.kind === 'LAW HEAT').map((g) => (g as { pid?: number }).pid!);
/** A respawn game lobby: players 1 (T) at x 300 and 2 (S) at the origin, the launch held. */
const lobby = (): Fight => fight([[300, 0, 0], [0, 0, 0]], undefined, undefined, { rules: 'respawn', heldLaunch: true } as Parameters<typeof fight>[3]);

/** Player 2 launches a LAW HEAT at player 1, the trunk bare (R240 (2)'s fight): its impact and its blast. */
function launch(s: Fight): void {
  s.room.player(1)!.health.armour[3] = 0;
  s.raise(2);
  const at = s.feet(1);
  s.rocket(2, [at[0], at[1] + 10, at[2]]);
  s.run(3);
}

describe('LATER 1916: a launched round\'s shot key is one per flight (DAMAGE_REPORT_ADAPTATION)', () => {
  for (const path of ['abandon', 'returnToLobby'] as const) {
    it(`a new flight reusing an old flight's pid after \`${path}\` cleared the air (the books kept) books its own shot: two hits`, () => {
      const s = lobby();
      launch(s);
      expect(tally(s)?.hits).toBe(1);                                 // the first flight: its impact and its blast, one shot
      const first = s.applied(s.c[1]!).length, health = tally(s)!.health;
      expect(first).toBeGreaterThan(0);
      (s.room as unknown as Record<typeof path, () => void>)[path](); // the real path: clearAir (pid restarts), the books kept, fresh kits
      s.room.player(1)!.sim.walker.place(300, 20, 0);                 // back where the fight stood
      s.room.player(2)!.sim.walker.place(0, 20, 0);
      s.run(1);                                                       // nothing booked between
      expect((s.room as unknown as { state: { phase: string } }).state.phase).toBe('waiting');
      expect(tally(s)?.hits).toBe(1);                                 // the books survived the clear
      launch(s);
      const pids = heatPids(s);
      expect(pids).toHaveLength(2);
      expect(pids[1]).toBe(pids[0]);                                  // the reuse: the same pid on a new flight
      expect(s.applied(s.c[1]!).length).toBeGreaterThan(first);      // the second flight landed on the same victim
      expect(tally(s)!.health).toBeGreaterThan(health);              // and was booked on the same line
      expect(tally(s)!.hits).toBe(2);                                 // two pulls, two shots (before the fix: 1, merged into the old)
      expect(tally(s)!.shots).toHaveLength(2);
      expect(tally(s)!.shots!.map((x) => x.weapon)).toEqual(['LAW HEAT', 'LAW HEAT']);
    });
  }

  it('one flight\'s own impact and its own blast still share one key: one hit (R240 (2))', () => {
    const s = lobby();
    launch(s);
    const [impact, blast] = s.applied(s.c[1]!);
    expect([impact!.request, blast!.request]).toEqual(['impact', 'blast']);
    expect(tally(s)!.hits).toBe(1);
    expect(tally(s)!.shots).toHaveLength(1);
  });
});
