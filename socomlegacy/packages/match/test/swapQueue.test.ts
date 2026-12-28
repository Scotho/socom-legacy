import { describe, expect, it } from 'vitest';
import { Lobby } from '../../viewer/src/net/lobby';
import { LAUNCH_COUNTDOWN_S_READING, PreMatch, READY_GATE_MS_READING, SWITCH_REPEAT_MS_READING, type ClanAffiliation } from '../src/gameLobby';
import { actionsInOrder, runSwapQueue, switchOrQueue, type SwapBots } from '../src/swapQueue';

/**
 * WM-51: the team swap queue (WM.R21, the owner's ruling: a DEPARTURE from the original, `SWAP_QUEUE_OWNER`). The press
 * and the queue's step over a real roster (the viewer's `Lobby`, the match room's own) and the game's `PreMatch` made with
 * the queue on. Account id == room id here (`rid`). The original (`FUN_002c4290` D:L165518-165570; `FUN_002bae70`
 * D:L160288-160296; `FUN_002baea0` D:L160302-160320) moves only into a side under 8 and answers nothing otherwise: with
 * the queue off the press answers today's `sides` and the step does nothing.
 */

const T0 = 1_000_000;
const GATE = T0 + READY_GATE_MS_READING;
const rid = (a: number): number => a;

/**
 * `n` joiners into a real `Lobby` (default 8 a side, 16 players; the 17th and later wait in its join queue), mirrored into a
 * PreMatch hosted by account 1. The join rule (`placeJoiner`, JOIN_TIE_SIDE_ADAPTATION): 1 T, 2 S, 3 T, 4 S, ... -- 16 is
 * 8 v 8, 15 is 8 T v 7 S; `sealsFull` is 8 S v 7 T (16, a Terrorist other than the host gone).
 */
function lobbyOf(n: number, pm = new PreMatch(1, false, 0, null, true)) {
  const lobby = new Lobby();
  for (let i = 1; i <= n; i++) {
    lobby.join(i, `p${i}`);
    pm.seat(i, `p${i}`, lobby.member(i)!.team, T0);
  }
  const side = (team: 'seal' | 'terrorist'): number[] => lobby.players().filter((m) => m.team === team).map((m) => m.id);
  const press = (a: number, now: number) => switchOrQueue(pm, lobby, null, a, rid, now);
  const step = (now: number) => runSwapQueue(pm, lobby, null, rid, now);
  const leave = (a: number, now: number | null) => { lobby.leave(a); pm.unseat(a, now); };
  const teamOf = (a: number) => ({ lobby: lobby.member(a)?.team ?? null, pre: pm.view(T0).seats.find((s) => s.accountId === a)?.team ?? null });
  return { lobby, pm, side, press, step, leave, teamOf };
}

/** 8 SEALs (full) v 7 Terrorists: 16 joiners, then the last non-host Terrorist leaves (JOIN_TIE_SIDE_ADAPTATION's reseat). */
function sealsFull(pm?: PreMatch) {
  const g = lobbyOf(16, pm);
  g.leave(g.side('terrorist').filter((a) => a !== 1).at(-1)!, null);
  return g;
}

/** Seals and terrorists of a game, non-host (account 1 is the host and a terrorist). */
function sides(g: ReturnType<typeof lobbyOf>) {
  return { seals: g.side('seal'), terrs: g.side('terrorist').filter((a) => a !== 1) };
}

describe('WM.R21 rule 1: SWITCH TEAMS stays pressable at 8 v 8; the far side full queues the asker', () => {
  it('a SEAL\'s press at 8 v 8 queues it (`queued`), moves nobody, and the view marks its seat', () => {
    const g = lobbyOf(16);
    const { seals } = sides(g);
    expect(g.lobby.teamCounts()).toEqual({ seal: 8, terrorist: 8 });
    expect(g.press(seals[0]!, T0)).toEqual({ ok: false, reason: 'queued', action: null });
    expect(g.pm.swapAsked(seals[0]!)).toBe(true);
    expect(g.teamOf(seals[0]!)).toEqual({ lobby: 'seal', pre: 'seal' });
    expect(g.lobby.teamCounts()).toEqual({ seal: 8, terrorist: 8 });
    const view = g.pm.view(T0).seats;
    expect(view.find((s) => s.accountId === seals[0])!.queued).toBe(true);
    for (const s of view.filter((v) => v.accountId !== seals[0])) expect('queued' in s).toBe(false);
  });
  it('the queue off (PreMatch\'s default): today\'s `sides`, nothing queued -- the original one constant away', () => {
    const g = lobbyOf(16, new PreMatch(1));
    const { seals } = sides(g);
    expect(g.press(seals[0]!, T0)).toEqual({ ok: false, reason: 'sides', action: null });
    expect(g.pm.swapAsked(seals[0]!)).toBe(false);
    expect(g.pm.swapAsks()).toEqual([]);
    expect(g.step(T0)).toEqual({ moved: [], action: null });
  });
  it('a far side with room (7) moves the asker at once, nothing queued', () => {
    const g = sealsFull();                                       // 8 S v 7 T
    const { seals } = sides(g);
    expect(g.lobby.teamCounts()).toEqual({ seal: 8, terrorist: 7 });
    expect(g.press(seals[0]!, T0)).toEqual({ ok: true, action: null });
    expect(g.teamOf(seals[0]!)).toEqual({ lobby: 'terrorist', pre: 'terrorist' });
    expect(g.pm.swapAsks()).toEqual([]);
  });
});

describe('WM.R21 rule 2: pressing again cancels; a third press queues again at the back', () => {
  it('cancel answers `unqueued`; a third press goes behind a later asker', () => {
    const g = lobbyOf(16);
    const [a, b] = sides(g).seals as [number, number];
    expect(g.press(a, T0).reason).toBe('queued');
    expect(g.press(a, T0 + SWITCH_REPEAT_MS_READING)).toEqual({ ok: false, reason: 'unqueued', action: null });
    expect(g.pm.swapAsked(a)).toBe(false);
    expect(g.press(b, T0 + SWITCH_REPEAT_MS_READING).reason).toBe('queued');
    expect(g.press(a, T0 + 2 * SWITCH_REPEAT_MS_READING).reason).toBe('queued');
    expect(g.pm.swapAsks()).toEqual([{ accountId: b, team: 'seal' }, { accountId: a, team: 'seal' }]);
  });
});

describe('WM.R21 rule 3: READY ends a queued swap', () => {
  it('a queued seat that readies is no longer queued', () => {
    const g = lobbyOf(16);
    const [a] = sides(g).seals as [number];
    g.press(a, T0);
    expect(g.pm.ready(a, T0 + 1).ok).toBe(true);
    expect(g.pm.swapAsked(a)).toBe(false);
  });
  it('ruling (b): a READY seat\'s press at 8 v 8 answers `sides` and queues nothing', () => {
    const g = lobbyOf(16);
    const [a] = sides(g).seals as [number];
    expect(g.pm.ready(a, T0).ok).toBe(true);
    expect(g.press(a, T0 + 1)).toEqual({ ok: false, reason: 'sides', action: null });
    expect(g.pm.swapAsked(a)).toBe(false);
    expect(g.teamOf(a).lobby).toBe('seal');
  });
});

describe('WM.R21 rule 5: a queued SEAL and a queued Terrorist trade at once; counts never change', () => {
  it('the second press is the one that trades, and answers ok', () => {
    const g = lobbyOf(16);
    const { seals: [s], terrs: [t] } = sides(g) as { seals: [number]; terrs: [number] };
    expect(g.press(s, T0).reason).toBe('queued');
    expect(g.press(t, T0 + 1)).toEqual({ ok: true, action: null });
    expect(g.teamOf(s)).toEqual({ lobby: 'terrorist', pre: 'terrorist' });
    expect(g.teamOf(t)).toEqual({ lobby: 'seal', pre: 'seal' });
    expect(g.lobby.teamCounts()).toEqual({ seal: 8, terrorist: 8 });
    expect(g.pm.swapAsks()).toEqual([]);
  });
  it('both asks in one step, in either order, end in the same trade', () => {
    const results = [false, true].map((sealFirst) => {
      const g = lobbyOf(16);
      const { seals: [s], terrs: [t] } = sides(g) as { seals: [number]; terrs: [number] };
      for (const a of sealFirst ? [s, t] : [t, s]) expect(g.pm.queueSwap(a)).toBe(true);
      const { moved } = g.step(T0);
      return { moved: [...moved].sort((x, y) => x - y), s: g.teamOf(s), t: g.teamOf(t), counts: g.lobby.teamCounts() };
    });
    expect(results[0]).toEqual(results[1]);
    expect(results[0]!.s.lobby).toBe('terrorist');
    expect(results[0]!.t.lobby).toBe('seal');
    expect(results[0]!.counts).toEqual({ seal: 8, terrorist: 8 });
  });
  it('three SEAL asks and one Terrorist ask: the oldest SEAL trades, the other two stay queued in order', () => {
    const g = lobbyOf(16);
    const { seals: [s0, s1, s2], terrs: [t] } = sides(g) as { seals: [number, number, number]; terrs: [number] };
    for (const a of [s0, s1, s2]) expect(g.press(a, T0).reason).toBe('queued');
    expect(g.press(t, T0).ok).toBe(true);
    expect(g.teamOf(s0).lobby).toBe('terrorist');
    expect(g.teamOf(t).lobby).toBe('seal');
    expect(g.pm.swapAsks()).toEqual([{ accountId: s1, team: 'seal' }, { accountId: s2, team: 'seal' }]);
  });
});

describe('WM.R21 rule 6: a freed seat on the full side takes its oldest asker straight away', () => {
  it('a leave on the full side moves the oldest asker for that side', () => {
    const g = lobbyOf(16);
    const { seals: [s0, s1], terrs: [t] } = sides(g) as { seals: [number, number]; terrs: [number] };
    g.press(s0, T0); g.press(s1, T0);
    g.leave(t, T0 + 1);
    expect(g.step(T0 + 1)).toEqual({ moved: [s0], action: null });
    expect(g.teamOf(s0)).toEqual({ lobby: 'terrorist', pre: 'terrorist' });
    expect(g.pm.swapAsked(s0)).toBe(false);                   // rule 7: an executed switch ends the ask
    expect(g.pm.swapAsks()).toEqual([{ accountId: s1, team: 'seal' }]);
    expect(g.lobby.teamCounts()).toEqual({ seal: 7, terrorist: 8 });
  });
  it('several leaves keep the order, one step at a time or two leaves to one step', () => {
    const g = lobbyOf(16);
    const { seals, terrs } = sides(g);
    const [s0, s1, s2, s3] = seals as [number, number, number, number];
    const [t0, t1, t2] = terrs as [number, number, number];
    for (const a of [s0, s1, s2, s3]) g.press(a, T0);
    g.leave(t0, T0 + 1);
    expect(g.step(T0 + 1).moved).toEqual([s0]);
    g.leave(t1, T0 + 2); g.leave(t2, T0 + 2);
    expect(g.step(T0 + 2).moved).toEqual([s1, s2]);
    expect(g.pm.swapAsks()).toEqual([{ accountId: s3, team: 'seal' }]);
  });
  it('a normal switch OUT of the full side by a seat not queued moves the oldest asker into its seat in the same press', () => {
    const g = sealsFull();                                       // 8 S (full) v 7 T
    const { seals: [s], terrs: [t] } = sides(g) as { seals: [number]; terrs: [number] };
    expect(g.press(t, T0).reason).toBe('queued');               // a Terrorist asking into the full SEALs
    expect(g.press(s, T0)).toEqual({ ok: true, action: null }); // a SEAL out: T has room
    expect(g.teamOf(s).lobby).toBe('terrorist');
    expect(g.teamOf(t)).toEqual({ lobby: 'seal', pre: 'seal' });
    expect(g.lobby.teamCounts()).toEqual({ seal: 8, terrorist: 7 });
    expect(g.pm.swapAsks()).toEqual([]);
  });
});

describe('WM.R21 rule 7: when an ask ends', () => {
  it('unqueued: the ask gone, a second unqueue false', () => {
    const g = lobbyOf(16);
    const [a] = sides(g).seals as [number];
    g.press(a, T0);
    expect(g.pm.unqueueSwap(a)).toBe(true);
    expect(g.pm.swapAsked(a)).toBe(false);
    expect(g.pm.unqueueSwap(a)).toBe(false);
  });
  it('the launch (`markLaunched`) ends every ask, and none is taken after it', () => {
    const g = lobbyOf(16);
    const [a, b, c] = sides(g).seals as [number, number, number];
    g.press(a, T0); g.press(b, T0);
    g.pm.markLaunched();
    expect(g.pm.swapAsks()).toEqual([]);
    expect(g.pm.queueSwap(c)).toBe(false);
  });
  it('a lobby reopened holds no ask: `reopen`, `matchReturned`, `matchAbandoned`', () => {
    for (const back of ['reopen', 'matchReturned', 'matchAbandoned'] as const) {
      const g = lobbyOf(16);
      const [a, b] = sides(g).seals as [number, number];
      g.press(a, T0); g.press(b, T0);
      expect(g.pm.swapAsks().length).toBe(2);
      g.pm[back](T0 + 1);
      expect(g.pm.swapAsks()).toEqual([]);
    }
  });
  it('a seat that leaves (`unseat`) or becomes a watcher (`setTeam(id, null)`) takes its ask', () => {
    const g = lobbyOf(16);
    const [a, b, c] = sides(g).seals as [number, number, number];
    for (const x of [a, b, c]) g.press(x, T0);
    g.pm.unseat(a, T0 + 1);
    g.pm.setTeam(b, null);
    expect(g.pm.swapAsks()).toEqual([{ accountId: c, team: 'seal' }]);
  });
});

describe('WM.R21 rule 8: clan affiliations 1, 2, 4 refuse `clan` and never queue; 3 and 0 queue', () => {
  it.each([1, 2, 4] as ClanAffiliation[])('affiliation %i: `clan`, nothing queued', (aff) => {
    const g = lobbyOf(16, new PreMatch(1, true, aff, null, true));
    const [a] = sides(g).seals as [number];
    expect(g.press(a, T0)).toEqual({ ok: false, reason: 'clan', action: null });
    expect(g.pm.swapAsks()).toEqual([]);
  });
  it.each([[3, true], [0, false]] as [ClanAffiliation, boolean][])('affiliation %i: queued', (aff, clan) => {
    const g = lobbyOf(16, new PreMatch(1, clan, aff, null, true));
    const [a] = sides(g).seals as [number];
    expect(g.press(a, T0).reason).toBe('queued');
    expect(g.pm.swapAsked(a)).toBe(true);
  });
});

describe('WM.R21 ruling (a): the countdown -- an ask stands, nothing moves, the launch ends it', () => {
  it('an ask stands through the host\'s countdown; a leave moves nothing; the queued press is refused `countdown`; called off, the queue runs', () => {
    const g = lobbyOf(16);
    const { seals: [s], terrs: [t] } = sides(g) as { seals: [number]; terrs: [number] };
    g.press(s, T0);
    expect(g.pm.forceLaunch(1, GATE)).toEqual({ ok: true, action: { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING } });
    expect(g.pm.swapAsked(s)).toBe(true);
    expect(g.pm.swapQueueRunnable()).toBe(false);
    g.leave(t, GATE + 1);
    expect(g.step(GATE + 1)).toEqual({ moved: [], action: null });
    expect(g.teamOf(s).lobby).toBe('seal');
    expect(g.press(s, GATE + 2)).toEqual({ ok: false, reason: 'countdown', action: null });
    expect(g.pm.swapAsked(s)).toBe(true);
    expect(g.pm.forceLaunch(1, GATE + 1000)).toEqual({ ok: true, action: { kind: 'cancel' } });
    expect(g.pm.swapQueueRunnable()).toBe(true);
    expect(g.step(GATE + 1001).moved).toEqual([s]);
    expect(g.teamOf(s).lobby).toBe('terrorist');
  });
  it('a launch with asks pending leaves none', () => {
    const g = lobbyOf(16);
    const [a, b] = sides(g).seals as [number, number];
    g.press(a, T0); g.press(b, T0);
    g.pm.forceLaunch(1, GATE);
    g.pm.markLaunched();
    expect(g.pm.swapAsks()).toEqual([]);
  });
});

describe('WM.R21 ruling (c): the 5 s repeat binds queue and cancel presses alike; laid aside after a return (OT.R129)', () => {
  it('a fresh lobby: a cancel inside 5 s is refused `repeat` and the ask stands; at 5 s it cancels', () => {
    const g = lobbyOf(16);
    const [a] = sides(g).seals as [number];
    g.press(a, T0);
    expect(g.press(a, T0 + 1000)).toEqual({ ok: false, reason: 'repeat', action: null });
    expect(g.pm.swapAsked(a)).toBe(true);
    expect(g.press(a, T0 + SWITCH_REPEAT_MS_READING).reason).toBe('unqueued');
  });
  it('after a match came back: no repeat', () => {
    const g = lobbyOf(16);
    const [a] = sides(g).seals as [number];
    g.pm.markLaunched();
    g.pm.matchReturned(T0);
    expect(g.press(a, T0 + 1).reason).toBe('queued');
    expect(g.press(a, T0 + 2).reason).toBe('unqueued');
    expect(g.press(a, T0 + 3).reason).toBe('queued');
  });
});

describe('WM.R21: the host handed on (`setHost`) leaves the asks and their order', () => {
  it('asks and order untouched', () => {
    const g = lobbyOf(16);
    const [a, b, c] = sides(g).seals as [number, number, number];
    g.press(a, T0); g.press(b, T0);
    g.pm.setHost(c);
    expect(g.pm.swapAsks()).toEqual([{ accountId: a, team: 'seal' }, { accountId: b, team: 'seal' }]);
  });
});

describe('WM.R21: the host\'s decision once after the queue\'s moves (seatChanged), READY kept', () => {
  it('a queued move into a freed seat returns the decision -- here the 80% countdown -- and every READY stands', () => {
    const g = lobbyOf(16);
    const { seals, terrs } = sides(g);
    const s = seals[0]!, y = seals[1]!, x = terrs[0]!;
    const readied = [...seals, ...terrs].filter((a) => a !== s && a !== y && a !== x);
    expect(readied.length).toBe(12);                            // 12 of 16: no countdown
    for (const a of readied) expect(g.pm.ready(a, T0 + 1)).toEqual({ ok: true, action: null });
    g.press(s, T0 + 2);
    // the leave decided with no clock (`unseat(x)`: the launch only), so the 80% (12 of 15) is the step's to take
    g.leave(x, null);
    expect(g.step(T0 + 3)).toEqual({ moved: [s], action: { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING } });
    const view = g.pm.view(T0 + 3).seats;
    for (const a of readied) expect(view.find((v) => v.accountId === a)!.ready).toBe(true);
    expect(view.find((v) => v.accountId === s)!.ready).toBe(false);
  });
  it('actionsInOrder (the review\'s finding 2): the answer\'s, then the step\'s -- a countdown after a cancel is acted after it; the bots\' launch alone', () => {
    const cd = { kind: 'countdown', seconds: 11 } as const;
    expect(actionsInOrder({ kind: 'cancel' }, cd)).toEqual([{ kind: 'cancel' }, cd]);   // the host's call-off, then a queued move's 80%
    expect(actionsInOrder(null, cd)).toEqual([cd]);
    expect(actionsInOrder(cd, null)).toEqual([cd]);
    expect(actionsInOrder({ kind: 'launch' }, cd)).toEqual([{ kind: 'launch' }]);     // nothing after a launch
    expect(actionsInOrder({ kind: 'cancel' }, cd, { kind: 'launch' })).toEqual([{ kind: 'launch' }]);   // BOTS-LAND
    expect(actionsInOrder(null, null, null)).toEqual([]);
  });
  it('the request\'s sequence at the PreMatch: a countdown, a queued SEAL, a not-ready Terrorist gone, the host\'s call-off -- the step\'s new countdown comes after the cancel', () => {
    const g = lobbyOf(16);
    const { seals, terrs } = sides(g);
    const a = seals[0]!, x = terrs[0]!;
    expect(g.press(a, GATE).reason).toBe('queued');
    const readied = [...seals, ...terrs].filter((v) => v !== a && v !== x);
    expect(readied.length).toBe(13);
    let started: unknown = null;
    for (const v of readied) { const r = g.pm.ready(v, GATE + 1); if (r.action) started = r.action; }
    expect(started).toEqual({ kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING });   // 13 of 16
    g.leave(x, GATE + 2);                                       // 13 of 15, the countdown running: nothing moves
    expect(g.step(GATE + 2).moved).toEqual([]);
    const answer = g.pm.forceLaunch(1, GATE + 1000);            // more than 5 s left: the call-off
    expect(answer.action).toEqual({ kind: 'cancel' });
    const step = g.step(GATE + 1000);
    expect(step.moved).toEqual([a]);
    expect(step.action).toEqual({ kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING });   // 13 of 15 >= 0.8
    expect(actionsInOrder(answer.action, step.action)).toEqual([{ kind: 'cancel' }, { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING }]);
    expect(g.pm.view(GATE + 1000).countdown).toBe(LAUNCH_COUNTDOWN_S_READING);
  });
});

describe('WM.R21: the spectators\' join queue goes first, untouched', () => {
  it('a waiting spectator (the 17th) takes the freed seat inside the leave; the queued switcher stays queued', () => {
    const g = lobbyOf(16);
    const { seals: [s], terrs: [t] } = sides(g) as { seals: [number]; terrs: [number] };
    expect(g.lobby.join(17, 'p17')!.member.role).toBe('spectator');
    g.pm.seat(17, 'p17', null, T0);
    g.press(s, T0);
    const changes = g.lobby.leave(t);
    expect(changes).toContainEqual({ kind: 'promoted', id: 17, team: 'terrorist' });
    g.pm.setTeam(17, 'terrorist');                              // the room's promotion mirrored
    g.pm.unseat(t, T0 + 1);
    expect(g.step(T0 + 1)).toEqual({ moved: [], action: null });
    expect(g.pm.swapAsked(s)).toBe(true);
    expect(g.teamOf(s).lobby).toBe('seal');
    expect(g.lobby.teamCounts()).toEqual({ seal: 8, terrorist: 8 });
  });
});

describe('WM.R21: the queue off -- the Forge\'s construction', () => {
  it('`new PreMatch(-1)`: nothing queues, the step does nothing', () => {
    const g = lobbyOf(16, new PreMatch(-1));
    const [a] = sides(g).seals as [number];
    expect(g.pm.queueSwap(a)).toBe(false);
    expect(g.pm.swapQueueRunnable()).toBe(false);
    expect(g.step(T0)).toEqual({ moved: [], action: null });
  });
});

/**
 * The review's findings 1 and 3, with CPUs: the room's CPUs are `Lobby` members (as the match room seats them), so a fake
 * `SwapBots` frees a CPU's place as `RoomBots.prepareSwitch` does, and a fake reconcile re-states every human's side
 * through `PreMatch.setTeam` as the bridge's and the game's `syncHumans` do. No real `RoomBots` here: a real bots game needs
 * a map's bot navigation and a respawn room of game type 5 (`RoomBots.for`), which no cheap rig gives.
 */
describe('WM.R21 with CPUs (fakes of RoomBots.prepareSwitch and the reconcile\'s syncHumans)', () => {
  const CPU = 900;
  function withCpus(n: number, g = lobbyOf(n)) {
    const cpus = new Set<number>();
    const addCpu = (id: number) => { g.lobby.join(id, `CPU${id}`); cpus.add(id); };
    const bots: SwapBots = {
      prepareSwitch(id) {
        const m = g.lobby.member(id);
        if (!m?.team) return;
        const target = m.team === 'seal' ? 'terrorist' : 'seal';
        if (g.lobby.teamCounts()[target] < 8) return;
        const cpu = [...cpus].find((c) => g.lobby.member(c)?.team === target);
        if (cpu !== undefined) { g.lobby.leave(cpu); cpus.delete(cpu); }
      },
    };
    const reconcile = (): void => { for (const v of g.pm.view(T0).seats) if (!v.bot) g.pm.setTeam(v.accountId, g.lobby.member(v.accountId)?.team ?? null); };
    const refill = (): void => { const c = g.lobby.teamCounts(); if (c.seal + c.terrorist < 16) addCpu(CPU + 10 + cpus.size); };
    return { ...g, cpus, addCpu, bots, reconcile, refill };
  }

  it('a far side holding a CPU is not full: the press moves at once, nobody queues', () => {
    const g = withCpus(15, sealsFull());                        // 8 S v 7 T, then a CPU on the Terrorists: 8 v 8
    g.addCpu(CPU);
    expect(g.lobby.member(CPU)!.team).toBe('terrorist');
    expect(g.lobby.teamCounts()).toEqual({ seal: 8, terrorist: 8 });
    const [s] = sides(g).seals as [number];
    expect(switchOrQueue(g.pm, g.lobby, g.bots, s, rid, T0)).toEqual({ ok: true, action: null });
    expect(g.teamOf(s)).toEqual({ lobby: 'terrorist', pre: 'terrorist' });
    expect(g.lobby.member(CPU)).toBeUndefined();
    expect(g.pm.swapAsks()).toEqual([]);
  });
  it('finding 1: a reconcile re-stating every side keeps the asks; two leaves on the far side move both askers in order', () => {
    const g = withCpus(16);
    const { seals: [s0, s1], terrs: [t0, t1] } = sides(g) as { seals: [number, number]; terrs: [number, number] };
    expect(switchOrQueue(g.pm, g.lobby, g.bots, s0, rid, T0).reason).toBe('queued');
    expect(switchOrQueue(g.pm, g.lobby, g.bots, s1, rid, T0).reason).toBe('queued');
    g.reconcile();                                              // a join's or a press's reconcile
    expect(g.pm.swapAsks().map((v) => v.accountId)).toEqual([s0, s1]);
    g.leave(t0, T0 + 1);
    expect(runSwapQueue(g.pm, g.lobby, g.bots, rid, T0 + 1).moved).toEqual([s0]);
    g.reconcile();                                              // the leave's reconcile, after the step
    expect(g.pm.swapAsks().map((v) => v.accountId)).toEqual([s1]);
    g.leave(t1, T0 + 2);
    expect(runSwapQueue(g.pm, g.lobby, g.bots, rid, T0 + 2).moved).toEqual([s1]);
    expect([g.teamOf(s0).pre, g.teamOf(s1).pre]).toEqual(['terrorist', 'terrorist']);
  });
  it('finding 3: on a leave the step runs before the refill -- the asker takes the seat, the CPU the asker\'s old side', () => {
    const g = withCpus(16);
    const { seals: [s], terrs: [t] } = sides(g) as { seals: [number]; terrs: [number] };
    expect(switchOrQueue(g.pm, g.lobby, g.bots, s, rid, T0).reason).toBe('queued');
    g.leave(t, T0 + 1);
    expect(runSwapQueue(g.pm, g.lobby, g.bots, rid, T0 + 1).moved).toEqual([s]);
    g.refill();                                                 // the bots' reconcile refills the place left
    const cpu = [...g.cpus][0]!;
    expect(g.lobby.member(cpu)!.team).toBe('seal');
    expect(g.teamOf(s).lobby).toBe('terrorist');
    expect(g.lobby.teamCounts()).toEqual({ seal: 8, terrorist: 8 });
  });
});

/**
 * I-1 (the lobby lane, 2026-11-21; INTAKE.md I-1, hypothesis (b)): a swap queued before a launch never fires on the
 * return from the match. The launch ends every ask (`markLaunched`) and the return reopens the lobby with none
 * (`matchReturned` -> `reopen`): a seat freed on the far side after the return moves nobody who did not press again.
 */
describe('I-1: no queued swap survives a match', () => {
  it('queued at 8 v 8, launched, returned: a Terrorist leaving after the return moves no SEAL', () => {
    const g = lobbyOf(16);
    const { seals, terrs } = sides(g);
    expect(g.press(seals[0]!, GATE)).toMatchObject({ ok: false, reason: 'queued' });
    g.pm.markLaunched();
    expect(g.pm.swapAsks()).toEqual([]);
    g.pm.matchReturned(GATE + 600_000);
    expect(g.pm.swapAsks()).toEqual([]);
    g.leave(terrs[0]!, GATE + 601_000);
    expect(g.step(GATE + 601_000)).toEqual({ moved: [], action: null });
    expect(g.teamOf(seals[0]!)).toEqual({ lobby: 'seal', pre: 'seal' });
  });
});
