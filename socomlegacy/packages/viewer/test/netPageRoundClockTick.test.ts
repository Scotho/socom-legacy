// test/netPageRoundClockTick.test.ts -- ROUND-CLOCK-TICK (LATER 1287's follow-up; the port's own netcode, a browser
// adaptation with no original: the room's values and the wire unchanged). The page's round clock (`model.timer`, fed by
// `hud.setTimer`) is counted from the room's tick at the `score` that set it, as the bomb's fuse figure is
// (`bombPage.ts` `defuseTimer`, `net/client.ts` `serverTick`), not from the score's arrival on the page's wall clock.
// The box's five breachBomb records (2026-12-09, agent/breach-spec 4a614cd8ad): the plant step's `roundTime` and `score`
// handled 2.9-4.1 s after the room sent them, the snapshots after them in a burst; the room exact, the fuse exact, the
// round clock 2.9-4.1 s over it until the next score. Here the same: both messages handled N s late, the snapshots after
// them, and the round clock equals the room's fuse within one tick.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import type { WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { SNAPSHOT_HZ, TICK_HZ, type ServerEvent } from '../src/net/protocol';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';

afterEach(() => { vi.restoreAllMocks(); });

/** The room's fuse, ticks (`FUSE_S` 30 x `TICK_HZ`), as the room sets `detonateTick` at the plant (match `bomb.ts` `plant`). */
const FUSE_TICKS = 30 * TICK_HZ;
/** The ticks between two snapshots (`TICK_HZ / SNAPSHOT_HZ`: the room sends one each second tick, match `room.ts` `step`). */
const EVERY = Math.round(TICK_HZ / SNAPSHOT_HZ);
/** Wall ms of room tick 0. */
const T0 = 10_000;
const wallOf = (tick: number): number => T0 + (tick * 1000) / TICK_HZ;
const tickAt = (ms: number): number => ((ms - T0) * TICK_HZ) / 1000;

/** A live page on a fake socket, its `performance.now` stepped by the test (`t`, exact), its round timer's last figure kept. */
function livePage() {
  let t = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => t);
  const timers: number[] = [];
  const hud: NetPageDeps['hud'] = {
    postMessage: () => undefined, setTimer: (s: number) => { timers.push(s); }, setHealth: () => undefined, setScoreRows: () => undefined,
    setRoundScreen: () => undefined, startRound: () => undefined,
  };
  const remote = {
    setTeam: () => undefined, setType: () => undefined, setKit: () => undefined, forget: () => undefined, died: () => undefined,
    hydrateCorpse: () => undefined, markGhost: () => undefined, clear: () => undefined, frame: () => undefined,
    setEscortee: () => undefined, setOpacity: () => undefined, feet: () => null, playerType: () => 0,
  } as unknown as RemotePlayers;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
    setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk', setFlinchPose: () => undefined,
    feet: () => [0, 0, 0],
  } as unknown as WalkMode;
  let socket: WebSocketLike | null = null;
  const deps: NetPageDeps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => { socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike; return socket; },
  };
  t = T0 - 1000;
  const net = new NetPage(deps, 'ws://test/ws', 'MP61', 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  const snapshot = (tick: number): void => { socket!.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [] }) } as unknown as MessageEvent); };
  const welcome = (extra: Record<string, unknown> = {}): void => server({
    type: 'welcome', id: 1, version: 9, map: 'MP61', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
    players: [{ id: 2, name: 'Bravo', team: 'terrorist' }], rules: 'classic', round: 1, rounds: 2, ghost: false, epoch: 0,
    env: { revision: 0, epoch: 0, states: [] }, ...extra,
  } as unknown as ServerEvent);
  welcome();
  t = T0;
  server({ type: 'roundStart', round: 1, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 2, epoch: 0, startTick: 0 } as ServerEvent);
  let sent = 0;                                   // the newest snapshot tick handed to the page
  /** Every snapshot due by wall `ms` and not yet handed, each at its own wall time (`late`: all at `ms`, a burst). */
  const deliverTo = (ms: number, late = false): void => {
    for (let k = sent + EVERY; k <= tickAt(ms); k += EVERY) { t = late ? ms : wallOf(k); snapshot(k); sent = k; }
    t = ms;
  };
  /** The round timer the page draws at wall `ms` (one frame). */
  const timerAt = (ms: number): number => { t = ms; net.frame(1 / 60, {} as never, false); return timers[timers.length - 1]!; };
  const at = (ms: number): void => { t = ms; };
  /** Snapshot `k` handed to the page at wall `ms` (the caller keeps the socket's order). */
  const snapAt = (k: number, ms: number): void => { t = ms; snapshot(k); sent = k; };
  return { net, server, deliverTo, timerAt, at, snapAt, welcome };
}

/** A fixed seeded sequence in [0, 1) (mulberry32), so the jitter is the same every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const wins = { seal: 0, terrorist: 0 };
const score = (timeLeft: number): ServerEvent => ({ type: 'score', rows: [], timeLeft, spectators: [], wins });

describe('ROUND-CLOCK-TICK: the round clock counts from the room tick of the score that set it', () => {
  it.each([2900, 3500, 4100])('a plant step roundTime and score handled %i ms late, the snapshots after them: the round clock equals the fuse within a tick', (lateMs) => {
    const p = livePage();
    // The round on time to tick 600, a score on time there (360 s round: 350 s left), then on to the plant at tick 1200.
    p.deliverTo(wallOf(600));
    p.server(score(350));
    const PLANT = 1200, D = PLANT + FUSE_TICKS;
    p.deliverTo(wallOf(PLANT) - 1);                // every snapshot before the plant step's (tick 1198 the last)
    // The plant step (match `room.ts` `step`): `plantedClock`'s `roundTime` (the total now ends at the fuse), the step's
    // `score` (timeLeft 30, the full fuse at the plant tick), then the step's snapshot -- all held by the page `lateMs`.
    const burst = wallOf(PLANT) + lateMs;
    p.at(burst);
    p.server({ type: 'roundTime', seconds: D / TICK_HZ } as ServerEvent);
    p.server(score(30));
    p.deliverTo(burst, true);                      // the snapshots the stall held, in one burst after them
    // The page current again: the snapshots on time for two seconds more.
    const read = burst + 2000;
    p.deliverTo(read);
    const fuse = (D - tickAt(read)) / TICK_HZ;     // the room's fuse at the read (`detonateTick` against its tick)
    expect(Math.abs(p.timerAt(read) - fuse)).toBeLessThanOrEqual(1 / TICK_HZ + 1e-9);
  });

  it('a roundTime alone (the penalty minute) moves the tick-counted clock by its difference, within a tick', () => {
    const p = livePage();
    p.deliverTo(wallOf(600));
    p.server(score(350));                          // 350 s left at tick 600 (the round ends at tick 21600)
    p.deliverTo(wallOf(900));
    p.server({ type: 'roundTime', seconds: 300 } as ServerEvent);   // a minute off the 360 s total: the end at tick 18000
    p.deliverTo(wallOf(1500));
    expect(Math.abs(p.timerAt(wallOf(1500)) - (18000 - 1500) / TICK_HZ)).toBeLessThanOrEqual(1 / TICK_HZ + 1e-9);
  });

  it('a held clock (LATER 152, a score with clockHeld) stands at its figure as before, whatever the ticks', () => {
    const p = livePage();
    p.deliverTo(wallOf(600));
    p.server(score(350));
    p.deliverTo(wallOf(900));
    p.server({ ...score(21.5), clockHeld: true } as ServerEvent);
    p.deliverTo(wallOf(1500));
    expect(p.timerAt(wallOf(1500))).toBe(21.5);
  });

  it("PLANT-CLOCK: roundTimeLeft is the drawn clock's seconds for the bomb's plant; null with no running clock (a held one, the round over)", () => {
    const p = livePage();
    p.deliverTo(wallOf(600));
    p.server(score(350));
    p.deliverTo(wallOf(900));
    expect(p.net.roundTimeLeft()).toBe(p.timerAt(wallOf(900)));
    p.server({ ...score(21.5), clockHeld: true } as ServerEvent);
    expect(p.net.roundTimeLeft()).toBeNull();
    p.server(score(0.9));
    expect(p.net.roundTimeLeft()).toBeCloseTo(0.9, 9);
  });

  it('time expired stands the clock at zero as before, a tick anchor from an earlier score notwithstanding', () => {
    const p = livePage();
    p.deliverTo(wallOf(600));
    p.server(score(350));
    p.deliverTo(wallOf(900));
    p.server({ type: 'timeExpired' } as ServerEvent);
    p.deliverTo(wallOf(1500));
    expect(p.timerAt(wallOf(1500))).toBe(0);
  });

  it('on a jittery healthy link (each snapshot 0-60 ms late, a fixed seeded sequence) the figure never rises, the shown second never comes back, and it equals the arrival count of today', () => {
    const p = livePage(), late = seeded(1287);
    p.deliverTo(wallOf(598));
    // The score built at tick 600 goes out before that step's snapshot: handed over at its send, or after the snapshot
    // before it if that one was late (one ordered socket).
    let lastAt = wallOf(598);
    const scoreAt = Math.max(wallOf(600), lastAt);
    p.at(scoreAt);
    p.server(score(350));
    const events: { at: number; snap?: number }[] = [];
    for (let k = 600; k <= 600 + 20 * TICK_HZ; k += EVERY) {
      lastAt = Math.max(lastAt, wallOf(k) + late() * 60);   // late 0-60 ms, never ahead of the one before
      events.push({ at: lastAt, snap: k });
    }
    for (let f = scoreAt + 1000 / 60; f < wallOf(600 + 20 * TICK_HZ); f += 1000 / 60) events.push({ at: f });
    events.sort((x, y) => x.at - y.at || (x.snap === undefined ? 1 : -1));
    const figures: number[] = [];
    for (const e of events) {
      if (e.snap !== undefined) { p.snapAt(e.snap, e.at); continue; }
      const fig = p.timerAt(e.at);
      expect(fig).toBeCloseTo(350 - (e.at - scoreAt) / 1000, 9);   // the arrival count of today, unchanged
      figures.push(fig);
    }
    for (let i = 1; i < figures.length; i++) expect(figures[i]!).toBeLessThanOrEqual(figures[i - 1]!);
    const shown = figures.map((x) => Math.floor(x)), left = new Set<number>();
    for (let i = 1; i < shown.length; i++) {
      if (shown[i] !== shown[i - 1]) left.add(shown[i - 1]!);
      expect(left.has(shown[i]!), `second ${shown[i]} shown again after it was left`).toBe(false);
    }
  });

  it('a late plant score corrected by the snapshots after it never rises between frames on its way down', () => {
    const p = livePage();
    p.deliverTo(wallOf(600));
    p.server(score(350));
    const PLANT = 1200, D = PLANT + FUSE_TICKS, lateMs = 3500;
    p.deliverTo(wallOf(PLANT) - 1);
    const burst = wallOf(PLANT) + lateMs;
    p.at(burst);
    p.server({ type: 'roundTime', seconds: D / TICK_HZ } as ServerEvent);
    p.server(score(30));
    p.deliverTo(burst, true);
    let prev = Infinity;
    for (let f = burst; f <= burst + 3000; f += 1000 / 60) {
      p.deliverTo(f);
      const fig = p.timerAt(f);
      expect(fig).toBeLessThanOrEqual(prev);
      prev = fig;
    }
    expect(Math.abs(prev - (D - tickAt(burst + 3000)) / TICK_HZ)).toBeLessThanOrEqual(1 / TICK_HZ + 1e-9);
  });

  it('a rejoin after a drop of 6 s hears its score before any new snapshot: the clock reads the score, not short by the drop', () => {
    const p = livePage();
    p.deliverTo(wallOf(600));
    p.server(score(350));                          // the last snapshot before the drop: tick 600
    const DROP = 6000, back = wallOf(600) + DROP, tickBack = tickAt(back);
    p.at(back);
    p.welcome({ resumed: true, tick: Math.round(tickBack) });   // the new connection: its welcome, then its score (match `room.ts` join)
    const left = 350 - DROP / 1000;
    p.server(score(left));
    expect(p.timerAt(back + 100)).toBeCloseTo(left - 0.1, 9);
    // The new connection's snapshots after it, on time (the clock never stepped back: from the read on).
    for (let k = Math.ceil(tickAt(back + 101) / EVERY) * EVERY; k <= tickAt(back + 1100); k += EVERY) p.snapAt(k, wallOf(k));
    expect(Math.abs(p.timerAt(back + 1100) - (left - 1.1))).toBeLessThanOrEqual(1 / TICK_HZ + 1e-9);
  });

  it('a room stall of 3 s, then its score handled before the snapshot after it, a frame drawn between: the clock ends where the room says, not 3 s early', () => {
    // The reviews of fad15aa7ce (seat-door addendum, Codex 1): `serverTick` runs on from the last snapshot heard before a
    // stall while the room stands, so a frame between the resumed room score and its snapshot read an end the length of
    // the stall early, and the end never moved back.
    const p = livePage();
    p.deliverTo(wallOf(598));                      // on time to tick 598; then the room stands still
    const STALL = 3000, R = wallOf(600) + STALL;   // the room resumes: its tick 600 at wall R, not at wallOf(600)
    p.at(R);
    p.server(score(350));                          // the step score (350 s left at tick 600), before that step snapshot
    p.timerAt(R + 5);                              // a frame drawn before the snapshot
    // The room on time from tick 600 at R: its snapshots 10 ms after it sent each (the one ordered socket).
    for (let k = 600; k <= 600 + 2 * TICK_HZ; k += EVERY) p.snapAt(k, R + 10 + ((k - 600) * 1000) / TICK_HZ);
    const read = R + 10 + 2000;
    const room = 350 - (read - R) / 1000;          // the room round end: tick 600 + 350 s, tick 600 at R
    expect(Math.abs(p.timerAt(read) - room)).toBeLessThanOrEqual(1 / TICK_HZ + 1e-9);
  });

  it('before any snapshot the score anchors on its arrival as before (no room tick in hand)', () => {
    const p = livePage();
    p.at(T0 + 500);
    p.server(score(100));
    expect(p.timerAt(T0 + 2500)).toBeCloseTo(98, 9);
  });
});
