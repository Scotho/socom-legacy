import { describe, expect, it } from 'vitest';
import * as central from '../../central/src/tickets';
import { MatchGame } from '../src/game';
import type { PlacementRecord, ResultInfo, SideLists } from '../src/pipe';
import type { RoundOverReport } from '../src/room';
import { roundResultOf, type HandOver, type RoomMatchResult } from '../src/stats/roomResults';

/**
 * OT.R85 (LATER 1573; product track -- the owner's rule for our services, not the original's): the match process's own
 * `playersAtStart` (logged by central only where it differs from central's, `hostResults.ts` `tellDifferences`) is the
 * same count central's is -- the greater of round 1's start and the humans on a side at round 1's end -- for round 1's
 * result and every result of its match after it. Driven at `noteResults` with the round's report (no room: its
 * figures are the track's, set at round 1's start).
 */

const T0 = 1_760_000_000_000;
const GAME = 9;

interface Inside {
  track: { playersAtStart: number; sides: { seal: number; terrorist: number }; matchStart: SideLists; roundStart: SideLists } | null;
  noteResults(report: RoundOverReport): void;
  handed: WeakMap<HandOver, ResultInfo>;
}

function game(): Inside {
  const keys = central.TicketKeys.open(central.memoryKeyStore(), T0, 's2u-central');
  const record: PlacementRecord = {
    game: GAME, map: 'MP99', rulesSet: 0, rounds: 3, roundSeconds: 2, spectatorSlots: 0, weaponRestriction: 0, maxPlayers: 8, playerSeats: 8,
    host: 101, genericField3: 0, password: false, seats: [{ account: 101, name: 'Alpha', join: 0 }],
  };
  const g = new MatchGame({
    record, keys: keys.publicKeys(T0), iss: 's2u-central', hostId: 'H'.repeat(43), now: () => T0, up: () => undefined,
    rooms: { makeRoom: async () => null as never, addRoom: () => undefined, dropRoom: () => undefined },
  });
  return g as unknown as Inside;
}

/** A round's result of match 1: `accounts` on sides, `late` among them seated after round 1's start. */
function roundOf(n: number, accounts: number[], late: number[] = []) {
  return roundResultOf({
    match: { room: GAME, serial: 1, startedAt: T0 }, round: n, respawn: false, emptied: false, wins: { seal: n, terrorist: 0 }, winner: 'seal', leavers: [],
    seats: accounts.map((account, i) => ({
      id: String(account), account, side: i % 2 === 0 ? 'seal' as const : 'terrorist' as const, score: 1, joinedInProgress: late.includes(account), spectator: false,
      ghost: n === 1 && late.includes(account),
    })),
  });
}

function matchOf(accounts: number[]): RoomMatchResult {
  const block = { headShots: 0, hits: 0, shots: 0, kills: 0, deaths: 0, suicides: 0, teamKills: 0, escorteesKilled: 0, escorteesBroughtOut: 0, primaryObjectives: 0, bonusObjectives: 0, bombsDefused: 0, bombsPlanted: 0, score: 1 };
  return {
    kind: 'match', match: { room: GAME, serial: 1, startedAt: T0 }, gameType: 0, respawn: false, roundsPlayed: 2, sealRoundWins: 2, terroristRoundWins: 0,
    seats: accounts.map((account, i) => ({ account, side: i % 2 === 0 ? 'seal' as const : 'terrorist' as const, joinedInProgress: false, playedMs: 1_000, roundsWon: 0, roundsLost: 0, roundsDrawn: 0, block })),
  };
}

const report = (round: number, results: HandOver[]): RoundOverReport =>
  ({ round, matchOver: results.some((r) => r.kind === 'match'), respawn: false, gameType: 0, wins: { seal: round, terrorist: 0 }, roundMs: 60_000, seats: [], results });

/** Round 1 started with `start` humans on sides (the track as `roundStarted(1)` leaves it). */
function startedWith(g: Inside, start: number[]): void {
  const lists = { seal: start.filter((_, i) => i % 2 === 0), terrorist: start.filter((_, i) => i % 2 === 1) };
  g.track = { playersAtStart: start.length, sides: { seal: lists.seal.length, terrorist: lists.terrorist.length }, matchStart: lists, roundStart: lists };
}

describe('OT.R85: the match process\'s playersAtStart -- the greater of round 1\'s start and its end', () => {
  it('game 195\'s shape: 3 at round 1\'s start, 5 on sides at its end -- 5 for round 1, round 2 and the match result', () => {
    const g = game();
    startedWith(g, [101, 102, 103]);
    const r1 = roundOf(1, [101, 102, 103, 104, 105], [104, 105]);
    g.noteResults(report(1, [r1]));
    expect(g.handed.get(r1)?.playersAtStart).toBe(5);
    const m = matchOf([101, 102, 103, 104, 105]), r2 = roundOf(2, [101, 102, 103, 104, 105], [104, 105]);
    g.noteResults(report(2, [m, r2]));
    expect(g.handed.get(m)?.playersAtStart).toBe(5);
    expect(g.handed.get(r2)?.playersAtStart).toBe(5);
  });

  it('5 at the start, 3 at round 1\'s end: 5', () => {
    const g = game();
    startedWith(g, [101, 102, 103, 104, 105]);
    const r1 = roundOf(1, [101, 102, 103]);
    g.noteResults(report(1, [r1]));
    expect(g.handed.get(r1)?.playersAtStart).toBe(5);
  });

  it('3 and 3: 3', () => {
    const g = game();
    startedWith(g, [101, 102, 103]);
    const r1 = roundOf(1, [101, 102, 103]);
    g.noteResults(report(1, [r1]));
    const r2 = roundOf(2, [101, 102, 103, 104, 105], [104, 105]);           // joined after round 1: not counted by round 2
    g.noteResults(report(2, [r2]));
    expect(g.handed.get(r1)?.playersAtStart).toBe(3);
    expect(g.handed.get(r2)?.playersAtStart).toBe(3);
  });
});
