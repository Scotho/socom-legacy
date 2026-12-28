import { describe, expect, it } from 'vitest';
import {
  EIGHTY_READY_FRACTION_READING, FORCE_CANCEL_MARGIN_MS_READING, isClanGame, LAUNCH_COUNTDOWN_S_READING, PreMatch, READY_GATE_AFTER_MATCH_MS_READING, READY_GATE_MS_READING, READY_GATE_SEATS_READING,
  SWITCH_CLOSED_AT_COUNTDOWN_READING,
  READY_REPEAT_MS_READING, SWITCH_REPEAT_MS_READING,
  LOBBY_AFTER_MATCH_FREE_OWNER, type ClanAffiliation,
} from '../src/gameLobby';
import { SWAP_QUEUE_ANSWERS, SWAP_QUEUE_COUNTDOWN_RULED, SWAP_QUEUE_OWNER, SWAP_QUEUE_READY_RULED, SWAP_QUEUE_REPEAT_RULED } from '../src/gameLobby';
import { RESPAWN_LONE_START_ADAPTATION, respawnLoneStart } from '../src/gameLobby';

/**
 * SVC-07a's pre-match state (research 159 §5): what the original's GAME LOBBY holds and its host decides -- the seats a
 * side, READY a seat, the READY gate, the launch when every player is ready, the 80% countdown, the host's forced
 * launch -- transcribed from the client's code (cited per test), headless: the bridge feeds it and starts the match
 * room's launch from what it answers. Clocks in ms, set by the test.
 */

const T0 = 1_000_000;
const GATE = T0 + READY_GATE_MS_READING;

/** A game hosted by account 1, its seats entered at T0: `seals` and `terrs` the accounts of each side. */
function game(seals: number[], terrs: number[], watchers: number[] = []): PreMatch {
  const pm = new PreMatch(1);
  for (const a of seals) pm.seat(a, `p${a}`, 'seal', T0);
  for (const a of terrs) pm.seat(a, `p${a}`, 'terrorist', T0);
  for (const a of watchers) pm.seat(a, `p${a}`, null, T0);
  return pm;
}

describe('the readings', () => {
  it('pins the values read from the code', () => {
    expect(READY_GATE_MS_READING).toBe(30_000);            // FUN_00279490 D:L123857-123862 (mp_game_over 0), UIMnLOC 350
    expect(READY_REPEAT_MS_READING).toBe(5_000);            // FUN_0027caf0 D:L125601-125611
    expect(SWITCH_REPEAT_MS_READING).toBe(5_000);           // FUN_0027d100 D:L125824-125828
    expect(EIGHTY_READY_FRACTION_READING).toBe(0.8);        // FUN_002c40c0 D:L165503-165507
    expect(LAUNCH_COUNTDOWN_S_READING).toBe(11);            // mp_x_sec_clock, FUN_002a6b90 D:L149005-149009
    expect(FORCE_CANCEL_MARGIN_MS_READING).toBe(5_000);     // FUN_0027d070 D:L125806-125810
  });
});

describe('READY: the gate, the toggle, the repeat (ReadyToLoad, FUN_0027caf0; FUN_002c3fc0)', () => {
  it('"The READY button will be available in 30 seconds" (UIMnLOC 350) is the session master\'s: the host refused before its gate, taken at it', () => {
    const pm = game([1], [2]);
    expect(pm.ready(1, GATE - 1)).toEqual({ ok: false, reason: 'gate', action: null });
    expect(pm.ready(1, GATE).ok).toBe(true);
    expect(pm.view(GATE).seats.find((s) => s.accountId === 1)!.ready).toBe(true);
    expect(READY_GATE_SEATS_READING).toBe('the session master only');
  });
  it('a joiner from the briefing room is READY at once (SetupNormalJoiner gates nothing; ReadyToLoad only its 5 s repeat, D:L125601-125611)', () => {
    const pm = game([1], [2]);
    expect(pm.view(T0).seats.find((s) => s.accountId === 2)!.readyIn).toBe(0);
    expect(pm.ready(2, T0).ok).toBe(true);
    expect(pm.ready(2, T0 + READY_REPEAT_MS_READING - 1)).toEqual({ ok: false, reason: 'repeat', action: null });   // a page cannot spam it
    expect(pm.view(T0).seats.find((s) => s.accountId === 1)!.readyIn).toBe(30);
  });
  it('the host\'s gate runs from its own entry, and a new host (SVC-07b) is gated from its own entry, not the old host\'s', () => {
    const pm = game([1], [2]);
    pm.seat(3, 'p3', 'terrorist', T0 + 10_000);
    pm.setHost(3);
    expect(pm.ready(3, GATE).reason).toBe('gate');
    expect(pm.ready(3, GATE + 10_000).ok).toBe(true);
    expect(pm.ready(1, T0 + 1).ok).toBe(true);                                         // no longer the host: no gate
  });
  it('READY toggles (minor state 1 <-> 2, D:L165402-165406) and is taken at most once per 5 s (D:L125601, D:L125610)', () => {
    const pm = game([1], [2, 3]);
    expect(pm.ready(2, GATE).ok).toBe(true);
    expect(pm.ready(2, GATE + READY_REPEAT_MS_READING - 1)).toEqual({ ok: false, reason: 'repeat', action: null });
    expect(pm.ready(2, GATE + READY_REPEAT_MS_READING + 1).ok).toBe(true);
    expect(pm.view(GATE + READY_REPEAT_MS_READING + 1).seats.find((s) => s.accountId === 2)!.ready).toBe(false);
  });
  it('a watcher has no READY (the ready count leaves the flagged seats out, D:L165461-165490)', () => {
    const pm = game([1], [2], [3]);
    expect(pm.ready(3, GATE)).toEqual({ ok: false, reason: 'spectator', action: null });
  });
});

describe('the launch (FUN_002c3cf0 D:L165373-165384; FUN_002c40c0)', () => {
  it('every player ready with a player on each side: the host launches at once, no countdown', () => {
    const pm = game([1], [2]);
    expect(pm.ready(1, GATE).action).toBeNull();
    expect(pm.ready(2, GATE)).toEqual({ ok: true, action: { kind: 'launch' } });
    // Launched only once the room has started the match (the bridge's `markLaunched` at its round 1): a launch the room
    // refuses never leaves the game lobby "launched" with nothing started (the fix round's B1).
    expect(pm.launched).toBe(false);
    pm.markLaunched();
    expect(pm.launched).toBe(true);
  });
  it('every player ready with a side empty launches nothing: "There must be players on both teams to launch" (356; mp_team_unbalance, D:L165325-165352)', () => {
    const pm = game([1, 2], []);
    pm.ready(1, GATE);
    expect(pm.ready(2, GATE).action).toBeNull();
    expect(pm.launched).toBe(false);
  });
  it('the watchers are not waited for', () => {
    const pm = game([1], [2], [3]);
    pm.ready(1, GATE);
    expect(pm.ready(2, GATE).action).toEqual({ kind: 'launch' });
  });
  it('80% of the players ready, both sides seated, no countdown yet: MP_EIGHTY_READY -> ForceMPLaunch -> the 11 s countdown (D:L165503-165507)', () => {
    const pm = game([1, 2, 3], [4, 5]);
    for (const a of [1, 2, 3]) expect(pm.ready(a, GATE).action).toBeNull();
    expect(pm.ready(4, GATE).action).toEqual({ kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING });   // 4 of 5
    expect(pm.view(GATE + 1000).countdown).toBe(10);
  });
  it("a clan game raises no 80% countdown (FUN_002c40c0 D:L165503-165505: FUN_002e99e0, the create's affiliation, must be 0): the all-ready launch and the host's countdown stay", () => {
    const clan = (seals: number[], terrs: number[]): PreMatch => {
      const pm = new PreMatch(1, true);
      for (const a of seals) pm.seat(a, `p${a}`, 'seal', T0);
      for (const a of terrs) pm.seat(a, `p${a}`, 'terrorist', T0);
      return pm;
    };
    const pm = clan([1, 2, 3], [4, 5]);
    for (const a of [1, 2, 3, 4]) expect(pm.ready(a, GATE).action).toBeNull();          // 4 of 5: no countdown in a clan game
    expect(pm.view(GATE).countdown).toBeNull();
    expect(pm.ready(5, GATE).action).toEqual({ kind: 'launch' });                       // every player ready: the launch (FUN_002c3cf0)
    const forced = clan([1, 2], [3]);
    expect(forced.forceLaunch(1, GATE).action).toEqual({ kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING });   // ForceMPLaunch still the host's
  });
  it('a clan game is one whose GenericField3 is not 0 -- FUN_002e99f0 sends 0 for affiliation 0 and 0xA..D0000000 | the clan for 1..4 (the bridge\'s lobby built so: bridgeClanSides.test.ts, CLAN-EIGHTY at the bridge)', () => {
    expect(isClanGame(0)).toBe(false);
    for (const g of [0xa000000c | 0, 0xb000000c | 0, 0xc000000c | 0, 0xd000000c | 0, -1]) expect(isClanGame(g)).toBe(true);
  });
  it('below 80% no countdown: 7 of 10', () => {
    const pm = game([1, 2, 3, 4, 5], [6, 7, 8, 9, 10]);
    for (const a of [1, 2, 3, 4, 5, 6]) pm.ready(a, GATE);
    expect(pm.ready(7, GATE).action).toBeNull();
    expect(pm.ready(8, GATE).action).toEqual({ kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING });   // 8 of 10
  });
  it('a countdown running, READY closed for every seat (launch_10sec_anim and CountDown disable PlayerReady): refused, the countdown kept', () => {
    const pm = game([1, 2, 3], [4, 5]);
    for (const a of [1, 2, 3, 4]) pm.ready(a, GATE);                    // 4 of 5: the 80 % countdown
    expect(pm.view(GATE).countdown).toBe(LAUNCH_COUNTDOWN_S_READING);
    expect(pm.ready(5, GATE + 2000)).toEqual({ ok: false, reason: 'countdown', action: null });   // not yet ready: no cut short
    expect(pm.ready(1, GATE + READY_REPEAT_MS_READING + 1).reason).toBe('countdown');               // a ready seat cannot take it back
    expect(pm.view(GATE + 2000).countdown).toBe(LAUNCH_COUNTDOWN_S_READING - 2);
    expect(pm.launched).toBe(false);
  });
  it('a launch the room did not make, then a side emptied: the countdown called off, the lobby still startable (B1)', () => {
    const pm = game([1, 2], [3]);
    expect(pm.forceLaunch(1, GATE).action).toEqual({ kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING });
    expect(pm.unseat(3)).toEqual({ kind: 'cancel' });
    expect(pm.view(GATE).countdown).toBeNull();
    pm.seat(4, 'Oscar', 'terrorist', GATE);
    expect(pm.ready(4, 2 * GATE).ok).toBe(true);
  });
  it('the countdown\'s end is the launch (FUN_0027cbf0 D:L125783-125785): the room\'s clock runs it and the bridge marks it', () => {
    const pm = game([1, 2, 3], [4, 5]);
    for (const a of [1, 2, 3, 4]) pm.ready(a, GATE);
    pm.markLaunched();
    expect(pm.launched).toBe(true);
    expect(pm.view(GATE).countdown).toBeNull();
  });
  it('once launched, READY, SWITCH TEAMS and the host\'s launch are refused', () => {
    const pm = game([1], [2]);
    pm.ready(1, GATE); pm.ready(2, GATE);
    pm.markLaunched();
    expect(pm.ready(1, GATE + 10_000).reason).toBe('launched');
    expect(pm.switchTeams(1, GATE + 10_000).reason).toBe('launched');
    expect(pm.forceLaunch(1, GATE + 10_000).reason).toBe('launched');
  });
  it('a side emptied under a countdown calls it off (COUNTDOWN_EMPTIED_SIDE_PLACEHOLDER)', () => {
    const pm = game([1, 2, 3], [4, 5]);
    for (const a of [1, 2, 3, 4]) pm.ready(a, GATE);
    pm.unseat(4);
    expect(pm.unseat(5)).toEqual({ kind: 'cancel' });
    expect(pm.view(GATE).countdown).toBeNull();
  });
});

describe('the host\'s launch: "Launch all players, ready or not" (359), ForceMPLaunch (FUN_0027d070 D:L125792-125813)', () => {
  it('the host only, and after its own READY gate (Session_master_migration calls Watch45SecClock)', () => {
    const pm = game([1], [2]);
    expect(pm.forceLaunch(2, GATE)).toEqual({ ok: false, reason: 'host', action: null });
    expect(pm.forceLaunch(1, GATE - 1)).toEqual({ ok: false, reason: 'gate', action: null });
    expect(pm.forceLaunch(1, GATE)).toEqual({ ok: true, action: { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING } });
  });
  it('pressed again with more than 5 s left it calls the countdown off; with 5 s or less it does nothing (D:L125806-125810)', () => {
    const pm = game([1], [2]);
    pm.forceLaunch(1, GATE);
    expect(pm.forceLaunch(1, GATE + 1000)).toEqual({ ok: true, action: { kind: 'cancel' } });
    pm.forceLaunch(1, GATE + 2000);
    const late = GATE + 2000 + LAUNCH_COUNTDOWN_S_READING * 1000 - FORCE_CANCEL_MARGIN_MS_READING;
    expect(pm.forceLaunch(1, late)).toEqual({ ok: true, action: null });
    expect(pm.view(late).countdown).not.toBeNull();
  });
  it('a side empty: refused, "There must be players on both teams to launch" (356)', () => {
    const pm = game([1], []);
    expect(pm.forceLaunch(1, GATE)).toEqual({ ok: false, reason: 'sides', action: null });
  });
});

describe('SWITCH TEAMS (SwitchSides, FUN_0027d100; FUN_002c4290)', () => {
  it('a player asks once per 5 s (D:L125824-125828); a watcher cannot', () => {
    const pm = game([1], [2], [3]);
    expect(pm.switchTeams(2, T0)).toEqual({ ok: true, action: null });
    expect(pm.switchTeams(2, T0 + SWITCH_REPEAT_MS_READING - 1).reason).toBe('repeat');
    expect(pm.switchTeams(2, T0 + SWITCH_REPEAT_MS_READING + 1).ok).toBe(true);
    expect(pm.switchTeams(3, T0).reason).toBe('spectator');
  });
  it('closed from the countdown start (launch_10sec_anim DisableButton(Glswitchteams)): refused, the countdown kept', () => {
    const pm = game([1, 3], [2]);
    expect(pm.forceLaunch(1, GATE)).toEqual({ ok: true, action: { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING } });
    expect(pm.switchTeams(2, GATE + 1000)).toEqual({ ok: false, reason: 'countdown', action: null });
    expect(pm.view(GATE + 1000).countdown).toBe(LAUNCH_COUNTDOWN_S_READING - 1);
    expect(SWITCH_CLOSED_AT_COUNTDOWN_READING).toBe('from the countdown start to the launch');
  });
  it('CLAN-JOIN (research 308 §4.3): refused in a clan game of affiliation 1, 2 or 4 (IsSwitchTeamsOK, FUN_002f8ce0 D:L197459-197476), allowed in 0 and 3', () => {
    const answers = [0, 1, 2, 3, 4].map((a) => {
      const pm = new PreMatch(1, a !== 0, a as 0 | 1 | 2 | 3 | 4);
      pm.seat(1, 'p1', 'seal', T0);
      pm.seat(2, 'p2', 'terrorist', T0);
      return pm.switchTeams(2, T0);
    });
    expect(answers).toEqual([
      { ok: true, action: null }, { ok: false, reason: 'clan', action: null }, { ok: false, reason: 'clan', action: null },
      { ok: true, action: null }, { ok: false, reason: 'clan', action: null },
    ]);
    const closed = new PreMatch(1, true, 1);
    closed.seat(2, 'p2', 'terrorist', T0);
    expect(closed.switchTeams(2, T0).reason).toBe('clan');
    expect(closed.switchTeams(2, T0 + 1).reason).toBe('clan');   // the refusal spends no 5 s repeat
    // The bridge's lobby given the affiliation: bridgeClanSides.test.ts's affiliation-1 case (the member's switch refused 'clan').
  });
  it('the side the room gives is the seat\'s after (setTeam), its READY kept (FUN_002c4290 touches the team word and the type only)', () => {
    const pm = game([1], [2]);
    pm.ready(2, GATE);
    pm.setTeam(2, 'seal');
    const seat = pm.view(GATE).seats.find((s) => s.accountId === 2)!;
    expect(seat.team).toBe('seal');
    expect(seat.ready).toBe(true);
  });
});

/**
 * LOBBY-REDECIDE (research 159 §9; reading, pending review): the host's decision `FUN_002c3cf0` runs at every seat change,
 * not only at a READY press -- a seat FREED (`FUN_002c5750` D:L166316-166332), a slot CHANGED (`FUN_002c57d0`
 * D:L166337-166343 -> `FUN_002c5360` D:L166197; a remote's side change arrives so, `FUN_002baf30` D:L160361-160363) and a
 * JOIN (`FUN_002c5830` D:L166409) -- with the same 80% test (`FUN_002c40c0` D:L165503-165506) and so the same 11 s.
 * Here a leave is `unseat(id, now)`, a switch or a join `seatChanged(now)` once the side is in place.
 */
describe('LOBBY-REDECIDE: the decision at a leave, a switch and a join (FUN_002c3cf0 from the slot callbacks, D:L166453)', () => {
  const COUNTDOWN = { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING } as const;
  /** 8 players, 4 a side, 6 ready (1, 2, 3, 5, 6, 7): 6 of 8 = 75%, under the 80%. */
  const sixOfEight = (clan = false): PreMatch => {
    const pm = new PreMatch(1, clan);
    for (const a of [1, 2, 3, 4]) pm.seat(a, `p${a}`, 'seal', T0);
    for (const a of [5, 6, 7, 8]) pm.seat(a, `p${a}`, 'terrorist', T0);
    for (const a of [1, 2, 3, 5, 6, 7]) expect(pm.ready(a, GATE).action).toBeNull();
    return pm;
  };

  it('a NOT-ready seat leaves 6 of 8 ready: 6 of 7 >= 0.8 x 7 -- the 11 s countdown (FUN_002c5750 -> FUN_002c3cf0, D:L166328)', () => {
    const pm = sixOfEight();
    expect(pm.unseat(8, GATE + 1000)).toEqual(COUNTDOWN);
    expect(pm.view(GATE + 1000).countdown).toBe(LAUNCH_COUNTDOWN_S_READING);
  });
  it('a READY seat leaves 6 of 8 ready: 5 of 7 < 0.8 x 7 -- nothing', () => {
    const pm = sixOfEight();
    expect(pm.unseat(7, GATE + 1000)).toBeNull();
    expect(pm.view(GATE + 1000).countdown).toBeNull();
  });
  it('every player ready on one side; a switch across seats both sides: the launch (the slot CHANGED, FUN_002c57d0 -> FUN_002c5360 D:L166341)', () => {
    const pm = game([1, 2, 3], []);
    for (const a of [1, 2, 3]) expect(pm.ready(a, GATE).action).toBeNull();          // a side empty: no launch (356)
    expect(pm.switchTeams(3, GATE + 1000)).toEqual({ ok: true, action: null });     // the room gives the side, then the decision
    pm.setTeam(3, 'terrorist');
    expect(pm.seatChanged(GATE + 1000)).toEqual({ kind: 'launch' });
  });
  it('80% ready on one side; a switch across seats both sides: the countdown', () => {
    const pm = game([1, 2, 3, 4, 5], []);
    for (const a of [1, 2, 3, 4]) expect(pm.ready(a, GATE).action).toBeNull();       // 4 of 5, a side empty
    pm.setTeam(4, 'terrorist');
    expect(pm.seatChanged(GATE + 1000)).toEqual(COUNTDOWN);
  });
  it('a JOIN seating the second side with 80% of the seated ready: the countdown (FUN_002c5830 -> FUN_002c5360 D:L166409; the joiner not ready, D:L166236)', () => {
    const pm = game([1, 2, 3, 4], []);
    for (const a of [1, 2, 3, 4]) pm.ready(a, GATE);
    pm.seat(5, 'p5', 'terrorist', GATE + 1000);                                      // 4 of 5 = 0.8 x 5
    expect(pm.seatChanged(GATE + 1000)).toEqual(COUNTDOWN);
  });
  it('a JOIN that leaves the share under 0.8: nothing', () => {
    const pm = game([1, 2, 3], [4]);
    for (const a of [1, 2, 3]) expect(pm.ready(a, GATE).action).toBeNull();          // 3 of 4
    pm.seat(5, 'p5', 'terrorist', GATE + 1000);                                      // 3 of 5
    expect(pm.seatChanged(GATE + 1000)).toBeNull();
    expect(pm.view(GATE + 1000).countdown).toBeNull();
  });
  it('a countdown running is neither restarted nor extended by a seat change (the raise needs +0xd8 0, D:L165503): the deadline kept', () => {
    const pm = game([1, 2, 3], [4, 5]);
    for (const a of [1, 2, 3, 4]) pm.ready(a, GATE);                                 // 4 of 5: the countdown at GATE
    pm.seat(6, 'p6', 'seal', GATE + 3000);
    expect(pm.seatChanged(GATE + 3000)).toBeNull();
    expect(pm.unseat(6, GATE + 4000)).toBeNull();
    expect(pm.view(GATE + 4000).countdown).toBe(LAUNCH_COUNTDOWN_S_READING - 4);
  });
  it('every player ready under a countdown launches at once on a leave (D:L165380-165384 with D:L165512)', () => {
    const pm = game([1, 2, 3], [4, 5]);
    for (const a of [1, 2, 3, 4]) pm.ready(a, GATE);
    expect(pm.unseat(3, GATE + 2000)).toBeNull();                                    // 3 of 4 ready, the countdown kept
    pm.seat(6, 'p6', 'terrorist', GATE + 2500);
    expect(pm.unseat(5, GATE + 3000)).toBeNull();                                    // 3 of 4 again (6 not ready)
    expect(pm.unseat(6, GATE + 3500)).toEqual({ kind: 'launch' });                   // 3 of 3: the launch, the countdown cut short
  });
  it('unchanged: a leave under a countdown that empties a side still calls it off first (COUNTDOWN_EMPTIED_SIDE_PLACEHOLDER)', () => {
    const pm = game([1, 2, 3], [4, 5]);
    for (const a of [1, 2, 3, 4]) pm.ready(a, GATE);
    expect(pm.unseat(4, GATE + 1000)).toBeNull();
    expect(pm.unseat(5, GATE + 2000)).toEqual({ kind: 'cancel' });
    expect(pm.view(GATE + 2000).countdown).toBeNull();
  });
  it('unchanged: a clan game never counts down on a leave, a switch or a join (FUN_002e99e0, D:L165505); its all-ready launch stays', () => {
    const left = sixOfEight(true);
    expect(left.unseat(8, GATE + 1000)).toBeNull();
    const switched = new PreMatch(1, true);
    for (const a of [1, 2, 3, 4, 5]) switched.seat(a, `p${a}`, 'seal', T0);
    for (const a of [1, 2, 3, 4]) switched.ready(a, GATE);
    switched.setTeam(4, 'terrorist');
    expect(switched.seatChanged(GATE + 1000)).toBeNull();
    const joined = new PreMatch(1, true);
    for (const a of [1, 2, 3, 4]) { joined.seat(a, `p${a}`, 'seal', T0); joined.ready(a, GATE); }
    joined.seat(5, 'p5', 'terrorist', GATE + 1000);
    expect(joined.seatChanged(GATE + 1000)).toBeNull();
    expect(joined.unseat(5, GATE + 2000)).toBeNull();                                // a side empty again
    joined.seat(6, 'p6', 'terrorist', GATE + 3000);
    joined.ready(6, GATE + 3000);
    expect(joined.view(GATE + 3000).countdown).toBeNull();
  });
  it('unchanged: the host\'s gate is his READY\'s only -- another seat\'s leave starts the countdown inside it (FUN_002c3cf0 tests no gate), and his READY is still refused', () => {
    const pm = new PreMatch(1);
    for (const a of [1, 2, 3]) pm.seat(a, `p${a}`, 'seal', T0);
    for (const a of [4, 5, 6]) pm.seat(a, `p${a}`, 'terrorist', T0);
    for (const a of [2, 3, 4, 5]) pm.ready(a, T0 + 1000);                           // 4 of 6, the host not ready
    expect(pm.ready(1, T0 + 2000).reason).toBe('gate');
    expect(pm.unseat(6, T0 + 3000)).toEqual(COUNTDOWN);                              // 4 of 5, inside the host's 30 s
    expect(pm.ready(1, T0 + 4000).ok).toBe(false);                                   // READY closed (the countdown), never taken
    expect(pm.view(T0 + 4000).seats.find((s) => s.accountId === 1)!.ready).toBe(false);
  });
  it('unchanged: the bots\' fill decides with no clock (BOTS-LAND) -- a CPU seating the empty side starts no countdown', () => {
    const pm = game([1, 2, 3, 4, 5], []);
    for (const a of [1, 2, 3, 4]) pm.ready(a, GATE);                                 // 4 of 5, a side empty
    expect(pm.setBots([{ id: 1, name: 'CPU1', team: 'terrorist' }], GATE + 1000)).toBeNull();
    expect(pm.view(GATE + 1000).countdown).toBeNull();
  });
  it('a launched game decides nothing at a seat change', () => {
    const pm = game([1], [2]);
    pm.ready(1, GATE); pm.ready(2, GATE);
    pm.markLaunched();
    pm.seat(3, 'p3', 'seal', GATE + 1000);
    expect(pm.seatChanged(GATE + 1000)).toBeNull();
    expect(pm.unseat(3, GATE + 2000)).toBeNull();
  });
});

describe('the view the page draws (dlgGameLobby: the three columns, the ready dots, the star, the counts)', () => {
  it('each seat with its name, side, READY, the host\'s star, the seconds to its READY; the countdown; launched', () => {
    const pm = game([1], [2], [3]);
    expect(pm.view(T0 + 1000)).toEqual({
      seats: [
        { accountId: 1, name: 'p1', team: 'seal', ready: false, host: true, readyIn: 29 },
        { accountId: 2, name: 'p2', team: 'terrorist', ready: false, host: false, readyIn: 0 },   // READY_GATE_SEATS_READING
        { accountId: 3, name: 'p3', team: null, ready: false, host: false, readyIn: 0 },
      ],
      countdown: null, launched: false,
    });
  });
});

describe('ONL-20b: the lobby a full game returns to (research 309 R309.1, §2.2)', () => {
  /** A 2v2 hosted by 1, launched by all four READY past the first gate, the match played: the room's return at `back`. */
  function played(back: number): PreMatch {
    const pm = game([1, 3], [2, 4]);
    for (const a of [2, 3, 4, 1]) pm.ready(a, GATE);
    pm.markLaunched();
    pm.matchReturned(back);
    return pm;
  }
  const BACK = GATE + 20 * 60_000;

  it("pins the 45 s: AdvanceMPMission's deadline is now + 45 000 when mp_game_over is set, else 30 000 (FUN_00279490 D:L123856-123862)", () => {
    expect(READY_GATE_AFTER_MATCH_MS_READING).toBe(45_000);
    expect(READY_GATE_MS_READING).toBe(30_000);
  });

  // OT.R129 (the owner's ruling, 2026-11-14; LOBBY_AFTER_MATCH_FREE_OWNER): was "the host's READY gate 45 s from the
  // return" -- the 45 s is still the reading `reopen` takes (below), laid aside after a return until the next launch.
  it("reopened after a full game: not launched, no countdown, nobody ready, the seats and sides kept; OT.R129: no READY gate (the 45 s reading laid aside)", () => {
    const pm = played(BACK);
    expect(pm.launched).toBe(false);
    expect(pm.view(BACK)).toEqual({
      seats: [
        { accountId: 1, name: 'p1', team: 'seal', ready: false, host: true, readyIn: 0 },
        { accountId: 3, name: 'p3', team: 'seal', ready: false, host: false, readyIn: 0 },
        { accountId: 2, name: 'p2', team: 'terrorist', ready: false, host: false, readyIn: 0 },
        { accountId: 4, name: 'p4', team: 'terrorist', ready: false, host: false, readyIn: 0 },
      ],
      // LOBBY-READY-DELAY (2): the returned lobby's view says so (`returned`), for a page that enters it fresh.
      // RED until the change: `view` carries no `returned` field.
      countdown: null, launched: false, returned: true,
    });
    expect(pm.ready(1, BACK)).toEqual({ ok: true, action: null });
    // The reading itself: a reopen with no return (the Forge's) still holds the host for the gate it is given.
    const plain = game([1], [2]);
    plain.markLaunched();
    plain.reopen(BACK, READY_GATE_AFTER_MATCH_MS_READING);
    expect(plain.view(BACK).seats.find((s) => s.host)!.readyIn).toBe(45);
    expect(plain.forceLaunch(1, BACK + READY_GATE_AFTER_MATCH_MS_READING - 1)).toEqual({ ok: false, reason: 'gate', action: null });
  });

  it("a joiner's READY at once (its 10 s ClientDAReadyButton lock is the page's script, R309.2; OT.R129 lays it aside there too); all READY launches the next match", () => {
    const pm = played(BACK);
    for (const a of [2, 3, 4]) expect(pm.ready(a, BACK)).toEqual({ ok: true, action: null });
    expect(pm.ready(1, BACK)).toEqual({ ok: true, action: { kind: 'launch' } });   // OT.R129: was at the 45 s
  });

  it("the host's force at once (OT.R129; was after its 45 s): the countdown again (ForceMPLaunch, HOST_LAUNCH_READING)", () => {
    const pm = played(BACK);
    expect(pm.forceLaunch(1, BACK)).toEqual({ ok: true, action: { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING } });
  });

  // OT.R129: the game's own abandon is `matchAbandoned` now (no gate; its test above); a plain reopen keeps the 30 s.
  it("a reopen with no return keeps the first entry's 30 s (no game over: ABANDONED_TO_LOBBY_PLACEHOLDER; the Forge's abandon)", () => {
    const pm = game([1, 3], [2, 4]);
    for (const a of [2, 3, 4, 1]) pm.ready(a, GATE);
    pm.markLaunched();
    pm.reopen(BACK);
    expect(pm.view(BACK).seats.find((s) => s.host)!.readyIn).toBe(30);
  });
});

/**
 * OT.R129 (the owner's ruling, 2026-11-14, seat redotcom-8f; `LOBBY_AFTER_MATCH_FREE_OWNER`, a departure from the original
 * on his word): from a match's return to the same game's lobby until its next launch, no READY gate, no START gate, no
 * READY or SWITCH TEAMS repeat. The launch countdown's lock and the clan games' team lock stay, and a lobby no match has
 * come back to keeps every original wait -- each still its reading (`READY_GATE_MS_READING`,
 * `READY_GATE_AFTER_MATCH_MS_READING`, `READY_REPEAT_MS_READING`, `SWITCH_REPEAT_MS_READING`).
 */
describe('OT.R129: the lobby after a match keeps no waits (LOBBY_AFTER_MATCH_FREE_OWNER)', () => {
  const BACK = GATE + 20 * 60_000;
  /** A 2v2 hosted by 1 of clan option `affiliation`, launched by all four READY past the first gate, played, returned at BACK. */
  function returned(affiliation: ClanAffiliation = 0): PreMatch {
    const pm = new PreMatch(1, affiliation !== 0, affiliation);
    for (const a of [1, 3]) pm.seat(a, `p${a}`, 'seal', T0);
    for (const a of [2, 4]) pm.seat(a, `p${a}`, 'terrorist', T0);
    for (const a of [2, 3, 4, 1]) pm.ready(a, GATE);
    pm.markLaunched();
    pm.matchReturned(BACK);
    return pm;
  }

  it('names the ruling; the original values stand as readings', () => {
    expect(LOBBY_AFTER_MATCH_FREE_OWNER).toMatch(/^OT\.R129/);
    expect([READY_GATE_MS_READING, READY_GATE_AFTER_MATCH_MS_READING, READY_REPEAT_MS_READING, SWITCH_REPEAT_MS_READING]).toEqual([30_000, 45_000, 5_000, 5_000]);
  });

  it("the host's READY at once after the return, and no gate drawn (readyIn 0 on every seat)", () => {
    const pm = returned();
    expect(pm.view(BACK).seats.map((s) => [s.accountId, s.readyIn])).toEqual([[1, 0], [3, 0], [2, 0], [4, 0]]);
    expect(pm.ready(1, BACK)).toEqual({ ok: true, action: null });
  });

  it("the host's START at once after the return: the countdown (HOST_LAUNCH_READING), no gate", () => {
    const pm = returned();
    expect(pm.forceLaunch(1, BACK)).toEqual({ ok: true, action: { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING } });
  });

  it('a second READY and a second SWITCH TEAMS inside 5 s are taken', () => {
    const pm = returned();
    expect(pm.ready(2, BACK)).toEqual({ ok: true, action: null });
    expect(pm.ready(2, BACK + 1)).toEqual({ ok: true, action: null });                    // taken back at once
    expect(pm.view(BACK + 1).seats.find((s) => s.accountId === 2)!.ready).toBe(false);
    expect(pm.switchTeams(3, BACK)).toEqual({ ok: true, action: null });
    pm.setTeam(3, 'terrorist');
    expect(pm.switchTeams(3, BACK + 1)).toEqual({ ok: true, action: null });
  });

  it('every seat READY at once after the return launches', () => {
    const pm = returned();
    for (const a of [2, 3, 4]) expect(pm.ready(a, BACK)).toEqual({ ok: true, action: null });
    expect(pm.ready(1, BACK)).toEqual({ ok: true, action: { kind: 'launch' } });
  });

  it("the launch countdown's lock stays: no READY change, no switch under it (SWITCH_CLOSED_AT_COUNTDOWN_READING)", () => {
    const pm = returned();
    expect(pm.forceLaunch(1, BACK).ok).toBe(true);
    expect(pm.ready(2, BACK + 1)).toEqual({ ok: false, reason: 'countdown', action: null });
    expect(pm.switchTeams(2, BACK + 1)).toEqual({ ok: false, reason: 'countdown', action: null });
  });

  it("the clan games' team lock stays: SWITCH TEAMS refused in affiliations 1, 2 and 4 (CLAN_SWITCH_CLOSED_READING)", () => {
    for (const a of [1, 2, 4] as const) expect(returned(a).switchTeams(2, BACK)).toEqual({ ok: false, reason: 'clan', action: null });
    expect(returned(3).switchTeams(2, BACK).ok).toBe(true);
  });

  it('a fresh lobby keeps every original wait: the 30 s gate and START, the 5 s READY and SWITCH TEAMS repeats', () => {
    const pm = game([1], [2]);
    expect(pm.ready(1, GATE - 1)).toEqual({ ok: false, reason: 'gate', action: null });
    expect(pm.forceLaunch(1, GATE - 1)).toEqual({ ok: false, reason: 'gate', action: null });
    expect(pm.view(T0).seats.find((s) => s.host)!.readyIn).toBe(30);
    expect(pm.ready(2, T0).ok).toBe(true);
    expect(pm.ready(2, T0 + READY_REPEAT_MS_READING - 1)).toEqual({ ok: false, reason: 'repeat', action: null });
    expect(pm.switchTeams(2, T0).ok).toBe(true);
    expect(pm.switchTeams(2, T0 + SWITCH_REPEAT_MS_READING - 1)).toEqual({ ok: false, reason: 'repeat', action: null });
  });

  it('it ends at the next launch: a later reopen with no return (the Forge\'s abandon) has its waits again', () => {
    const pm = returned();
    for (const a of [2, 3, 4, 1]) pm.ready(a, BACK);
    pm.markLaunched();
    const AGAIN = BACK + 20 * 60_000;
    pm.reopen(AGAIN);
    expect(pm.ready(1, AGAIN)).toEqual({ ok: false, reason: 'gate', action: null });
    expect(pm.view(AGAIN).seats.find((s) => s.host)!.readyIn).toBe(30);
    expect(pm.ready(2, AGAIN).ok).toBe(true);
    expect(pm.ready(2, AGAIN + 1)).toEqual({ ok: false, reason: 'repeat', action: null });
  });

  it("an abandon back to the lobby is a return too (matchAbandoned): no gate, no repeat -- and no GAME COMPLETE: the swap index unchanged", () => {
    const pm = new PreMatch(1, true, 4);
    for (const a of [1, 3]) pm.seat(a, `p${a}`, 'seal', T0);
    for (const a of [2, 4]) pm.seat(a, `p${a}`, 'terrorist', T0);
    pm.markLaunched();
    pm.matchAbandoned(BACK);
    expect(pm.launched).toBe(false);
    expect(pm.view(BACK).seats.find((s) => s.host)!.readyIn).toBe(0);
    expect(pm.ready(1, BACK)).toEqual({ ok: true, action: null });
    expect(pm.ready(1, BACK + 1)).toEqual({ ok: true, action: null });
    expect(pm.askSwap(1)).toEqual({ ok: false, reason: 'swap', action: null });
  });

  /**
   * LOBBY-READY-DELAY (2; the owner's words, extending OT.R129 -- the brief's item 2): a page that enters the returned
   * lobby fresh (a reload, a rejoin, every page after a rotation's 4021) is told so by the view, `returned: true` while
   * `returnedFromMatch` holds, so it lays the first entry's waits aside as a page that played the match does. Our match
   * server's own wire, not the original client's. The first entry and a reopen with no return carry none.
   */
  const returnedFlag = (v: object): unknown => Reflect.get(v, 'returned');

  it('LOBBY-READY-DELAY (2): every view after the return carries `returned: true` until the launch (markLaunched)', () => {
    const pm = returned();
    // RED until the change: `view` has no `returned` field (undefined), at the first assertion.
    expect(returnedFlag(pm.view(BACK))).toBe(true);
    expect(pm.ready(2, BACK).ok).toBe(true);
    expect(returnedFlag(pm.view(BACK + 1))).toBe(true);
    expect(returnedFlag(pm.view(BACK + 10 * 60_000))).toBe(true);    // no clock ends it: only the launch
    for (const a of [3, 4, 1]) pm.ready(a, BACK + 10 * 60_000);
    pm.markLaunched();
    expect(returnedFlag(pm.view(BACK + 10 * 60_000))).toBeUndefined();
  });

  it('LOBBY-READY-DELAY (2): an abandon back to the lobby is a return too (matchAbandoned): `returned: true` until the launch', () => {
    const pm = game([1, 3], [2, 4]);
    pm.markLaunched();
    pm.matchAbandoned(BACK);
    // RED until the change: no `returned` field.
    expect(returnedFlag(pm.view(BACK))).toBe(true);
    pm.markLaunched();
    expect(returnedFlag(pm.view(BACK))).toBeUndefined();
  });

  it('LOBBY-READY-DELAY (2): the first entry and a reopen with no return carry no `returned` (the first entry keeps the original\'s gates)', () => {
    // A guard, green today and after: the field is absent where no match came back.
    const fresh = game([1], [2]);
    expect(returnedFlag(fresh.view(T0))).toBeUndefined();
    expect(returnedFlag(fresh.view(GATE))).toBeUndefined();
    const plain = game([1], [2]);
    plain.markLaunched();
    plain.reopen(BACK);
    expect(returnedFlag(plain.view(BACK))).toBeUndefined();
  });

  /**
   * LOBBY-READY-DELAY, the review's F4: the rotation gap's hold itself (`holdLaunch` / `releaseLaunch`), which the bridge
   * and the placed host set at `rotate`'s start and let go once the new room is in place and every player is back. Green
   * guards at 1390b1aa26 (the hold landed there); they pin what the bridge cases lean on.
   */
  it('LOBBY-READY-DELAY F4: while held no decision launches -- a READY, a leave that leaves every player READY; releaseLaunch decides once, the launch; a second release nothing', () => {
    const pm = returned();
    pm.holdLaunch();
    expect(pm.launchHeld).toBe(true);
    for (const a of [2, 3, 4]) expect(pm.ready(a, BACK)).toEqual({ ok: true, action: null });
    expect(pm.unseat(1, BACK)).toBeNull();                               // unheld: 2, 3, 4 every player READY, the launch
    expect(pm.view(BACK).countdown).toBeNull();
    expect(pm.releaseLaunch(BACK + 1)).toEqual({ kind: 'launch' });
    expect(pm.launchHeld).toBe(false);
    expect(pm.releaseLaunch(BACK + 2)).toBeNull();                       // once: no hold stands
  });

  it('LOBBY-READY-DELAY F4: four of five READY while held start no countdown; the release starts the 80% countdown from the release, not from the READYs', () => {
    const pm = new PreMatch(1);
    for (const a of [1, 3, 5]) pm.seat(a, `p${a}`, 'seal', T0);
    for (const a of [2, 4]) pm.seat(a, `p${a}`, 'terrorist', T0);
    pm.markLaunched();
    pm.matchReturned(BACK);
    pm.holdLaunch();
    for (const a of [2, 3, 4, 5]) expect(pm.ready(a, BACK)).toEqual({ ok: true, action: null });
    expect(pm.view(BACK + 30_000).countdown).toBeNull();
    const at = BACK + 30_000;
    expect(pm.releaseLaunch(at)).toEqual({ kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING });
    expect(pm.view(at).countdown).toBe(LAUNCH_COUNTDOWN_S_READING);
    expect(pm.view(at + 1_000).countdown).toBe(LAUNCH_COUNTDOWN_S_READING - 1);
    expect(pm.ready(1, at + 1)).toEqual({ ok: false, reason: 'countdown', action: null });   // the countdown's lock, as ever
  });

  it('LOBBY-READY-DELAY F4: no release where no hold stands, and no hold outlives a launch (markLaunched)', () => {
    const pm = returned();
    expect(pm.launchHeld).toBe(false);
    expect(pm.releaseLaunch(BACK)).toBeNull();
    pm.holdLaunch();
    pm.markLaunched();
    expect(pm.launchHeld).toBe(false);
    expect(pm.releaseLaunch(BACK)).toBeNull();
  });
});

describe('WM.R21: the team swap queue (SWAP_QUEUE_OWNER)', () => {
  /** 2 v 2 with the queue on (the 5th constructor argument): seals 1, 3; terrorists 2, 4; a watcher 5. */
  function queued(): PreMatch {
    const pm = new PreMatch(1, false, 0, null, true);
    for (const a of [1, 3]) pm.seat(a, `p${a}`, 'seal', T0);
    for (const a of [2, 4]) pm.seat(a, `p${a}`, 'terrorist', T0);
    pm.seat(5, 'p5', null, T0);
    return pm;
  }

  it('names the owner\'s ruling and the controller\'s three rulings; the two answers ride the `refused` field', () => {
    expect(SWAP_QUEUE_OWNER).toMatch(/^WM\.R21/);
    for (const r of [SWAP_QUEUE_COUNTDOWN_RULED, SWAP_QUEUE_READY_RULED, SWAP_QUEUE_REPEAT_RULED]) expect(typeof r).toBe('string');
    expect(SWAP_QUEUE_ANSWERS).toEqual({ queued: 'queued', unqueued: 'unqueued' });
  });
  it('off by default (the original one constant away): nothing queues', () => {
    const pm = game([1, 3], [2, 4]);
    expect(pm.queueSwap(3)).toBe(false);
    expect(pm.swapAsks()).toEqual([]);
    expect(pm.swapQueueRunnable()).toBe(false);
  });
  it('asks kept in order, each with its side; appended at the back; asked once', () => {
    const pm = queued();
    expect(pm.queueSwap(3)).toBe(true);
    expect(pm.queueSwap(2)).toBe(true);
    expect(pm.queueSwap(3)).toBe(false);                        // already queued
    expect(pm.swapAsks()).toEqual([{ accountId: 3, team: 'seal' }, { accountId: 2, team: 'terrorist' }]);
    expect(pm.swapAsked(3) && pm.swapAsked(2)).toBe(true);
    expect(pm.swapAsked(4)).toBe(false);
    expect(pm.unqueueSwap(3)).toBe(true);
    expect(pm.unqueueSwap(3)).toBe(false);
    expect(pm.queueSwap(3)).toBe(true);
    expect(pm.swapAsks().map((a) => a.accountId)).toEqual([2, 3]);
  });
  it('never queued: an unknown seat, a watcher, a READY seat, once launched', () => {
    const pm = queued();
    expect(pm.queueSwap(99)).toBe(false);
    expect(pm.queueSwap(5)).toBe(false);
    pm.ready(3, T0);
    expect(pm.queueSwap(3)).toBe(false);
    pm.markLaunched();
    expect(pm.queueSwap(4)).toBe(false);
    expect(pm.swapAsks()).toEqual([]);
  });
  it('rule 8 (the controller ruling on doubt 5): a clan game whose switch is closed (affiliations 1, 2, 4) queues nothing even asked directly; 3 and 0 do', () => {
    for (const aff of [1, 2, 4, 3, 0] as ClanAffiliation[]) {
      const pm = new PreMatch(1, aff !== 0, aff, null, true);
      pm.seat(1, 'p1', 'seal', T0); pm.seat(2, 'p2', 'terrorist', T0);
      expect(pm.queueSwap(2)).toBe(aff === 3 || aff === 0);
    }
  });
  it('the view marks a queued seat `queued: true`, and no other', () => {
    const pm = queued();
    pm.queueSwap(3);
    const seats = pm.view(T0).seats;
    expect(seats.find((s) => s.accountId === 3)!.queued).toBe(true);
    for (const s of seats.filter((v) => v.accountId !== 3)) expect('queued' in s).toBe(false);
  });
  it('an ask ends at READY, at any setTeam (a switch made, or a watcher), at the leave', () => {
    const pm = queued();
    for (const a of [3, 2, 4]) pm.queueSwap(a);
    expect(pm.ready(3, T0).ok).toBe(true);
    pm.setTeam(2, 'seal');
    pm.unseat(4, T0);
    expect(pm.swapAsks()).toEqual([]);
    const pm2 = queued();
    pm2.queueSwap(3);
    pm2.setTeam(3, null);
    expect(pm2.swapAsked(3)).toBe(false);
  });
  it('the review\'s finding 1: a setTeam that re-states the side (the reconcile\'s syncHumans, a takeover keeping its seat) keeps the ask', () => {
    const pm = queued();
    pm.queueSwap(3); pm.queueSwap(2);
    pm.setTeam(3, 'seal');
    pm.setTeam(2, 'terrorist');
    expect(pm.swapAsks()).toEqual([{ accountId: 3, team: 'seal' }, { accountId: 2, team: 'terrorist' }]);
    pm.setTeam(3, 'terrorist');                                 // the side changed: the ask ends
    expect(pm.swapAsks()).toEqual([{ accountId: 2, team: 'terrorist' }]);
  });
  it('the launch, a reopen, a match\'s return and an abandon clear every ask; the host handed on keeps them', () => {
    for (const end of [(p: PreMatch) => p.markLaunched(), (p: PreMatch) => p.reopen(T0 + 1), (p: PreMatch) => p.matchReturned(T0 + 1), (p: PreMatch) => p.matchAbandoned(T0 + 1)]) {
      const pm = queued();
      pm.queueSwap(3); pm.queueSwap(2);
      end(pm);
      expect(pm.swapAsks()).toEqual([]);
    }
    const pm = queued();
    pm.queueSwap(3); pm.queueSwap(2);
    pm.setHost(4);
    expect(pm.swapAsks().map((a) => a.accountId)).toEqual([3, 2]);
  });
  it('ruling (a): runnable only with no countdown and not launched; an ask stands through the countdown', () => {
    const pm = queued();
    expect(pm.swapQueueRunnable()).toBe(true);
    pm.queueSwap(3);
    expect(pm.forceLaunch(1, GATE).action).toEqual({ kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING });
    expect(pm.swapQueueRunnable()).toBe(false);
    expect(pm.swapAsked(3)).toBe(true);
    expect(pm.switchTeams(3, GATE + 1)).toEqual({ ok: false, reason: 'countdown', action: null });
    expect(pm.forceLaunch(1, GATE + 1000).action).toEqual({ kind: 'cancel' });
    expect(pm.swapQueueRunnable()).toBe(true);
    pm.markLaunched();
    expect(pm.swapQueueRunnable()).toBe(false);
  });
});

describe('RESPAWN-LONE-START (the owner\'s order, 2026-12-05: a departure from the original on his word, RESPAWN_LONE_START_ADAPTATION)', () => {
  /** A game hosted by account 1 whose played rules are `respawn` (the predicate the game passes), with `seals` and `terrs`. */
  function played(respawn: boolean, seals: number[], terrs: number[] = [], loneStart?: boolean): PreMatch {
    const pm = loneStart === undefined ? new PreMatch(1, false, 0, null, false, () => respawn) : new PreMatch(1, false, 0, null, false, () => respawn, loneStart);
    for (const a of seals) pm.seat(a, `p${a}`, 'seal', T0);
    for (const a of terrs) pm.seat(a, `p${a}`, 'terrorist', T0);
    return pm;
  }
  it('the constant is on, and its helper asks the rules, a seat and the constant', () => {
    expect(RESPAWN_LONE_START_ADAPTATION).toBe(true);
    expect(respawnLoneStart(true, 1)).toBe(true);
    expect(respawnLoneStart(true, 0)).toBe(false);                    // nobody seated: nothing to launch
    expect(respawnLoneStart(false, 1)).toBe(false);                   // classic: the original's rule
    expect(respawnLoneStart(true, 1, false)).toBe(false);             // the constant off: the original's rule
  });
  it('a lone READY in a respawn game launches at once (the host past its 30 s gate), and the view says loneStart', () => {
    const pm = played(true, [1]);
    expect(pm.view(T0).loneStart).toBe(true);
    expect(pm.ready(1, GATE - 1)).toEqual({ ok: false, reason: 'gate', action: null });   // the host's READY gate stays
    expect(pm.ready(1, GATE)).toEqual({ ok: true, action: { kind: 'launch' } });
  });
  it('a lone host\'s START in a respawn game starts the countdown, past its gate', () => {
    const pm = played(true, [1]);
    expect(pm.forceLaunch(1, GATE - 1)).toEqual({ ok: false, reason: 'gate', action: null });
    expect(pm.forceLaunch(1, GATE)).toEqual({ ok: true, action: { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING } });
  });
  it('two players on one side of a respawn game: both READY launches; a leave down to one keeps the countdown, the last leave calls it off', () => {
    const pm = played(true, [1, 2]);
    expect(pm.ready(2, GATE).action).toBeNull();
    expect(pm.ready(1, GATE)).toEqual({ ok: true, action: { kind: 'launch' } });
    const counting = played(true, [1, 2]);
    expect(counting.forceLaunch(1, GATE).action).toEqual({ kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING });
    expect(counting.unseat(2, GATE + 1)).not.toEqual({ kind: 'cancel' });
    expect(counting.countingDown).toBe(true);
    expect(counting.unseat(1, GATE + 2)).toEqual({ kind: 'cancel' });
  });
  it('a classic game keeps the original\'s rule: a lone READY launches nothing and the host\'s START is refused `sides`, no loneStart', () => {
    const pm = played(false, [1]);
    expect(pm.view(T0).loneStart).toBeUndefined();
    expect(pm.ready(1, GATE)).toEqual({ ok: true, action: null });
    expect(pm.forceLaunch(1, GATE + READY_REPEAT_MS_READING)).toEqual({ ok: false, reason: 'sides', action: null });
    expect(game([1], []).forceLaunch(1, GATE)).toEqual({ ok: false, reason: 'sides', action: null });   // the default: no predicate
  });
  it('the Forge\'s lobby (`new PreMatch(-1)`, no predicate) is unchanged: a lone READY launches nothing, no loneStart', () => {
    const pm = new PreMatch(-1);
    pm.seat(5, 'p5', 'seal', T0);
    expect(pm.view(T0).loneStart).toBeUndefined();
    expect(pm.ready(5, T0)).toEqual({ ok: true, action: null });
  });
  it('with the constant off, a respawn game keeps the original\'s rule too', () => {
    const pm = played(true, [1], [], false);
    expect(pm.view(T0).loneStart).toBeUndefined();
    expect(pm.ready(1, GATE)).toEqual({ ok: true, action: null });
    expect(pm.forceLaunch(1, GATE + READY_REPEAT_MS_READING)).toEqual({ ok: false, reason: 'sides', action: null });
  });
});
