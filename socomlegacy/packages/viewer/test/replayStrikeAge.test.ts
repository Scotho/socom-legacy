import { describe, expect, it, vi } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import type { ReplayRecord } from '../../match/src/replay/format';
import { Hud } from '../src/hud';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import { TICK_HZ, type ServerEvent } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import { asNetClient, ReplayClient } from '../src/replay/replayClient';
import type { WalkMode } from '../src/walk';
import { ALPHA, body, BRAVO, eventRecord, header, roundStartRecord } from './replayFixture';

/**
 * The age an aircraft strike is laid at in a replay (`NetPage.layScenePresentation`; REPLAY_ADAPTATION, a browser
 * adaptation: SOCOM II plays no recording back, so the original says nothing here).
 *
 * The source of the strike's time is our own recording: the `event` record of the room's `action`, whose record `tick` is
 * the room tick the strike was called at and whose `presentation` journal names each tree's age in seconds at that tick
 * (`WorldState.presentationState`, 0 for the tree just called). The strike's age on the page is that age plus the
 * replay's playhead (`ReplayClient.serverTick()`) less the record's tick, over the tick rate:
 * - a seek: `replay/fold.ts` keeps the record and brings its age to the seek's tick, the folded welcome names that tick,
 *   and the page adds what the playhead ran on since;
 * - played through before the page has a world: the page keeps the journal with the record's tick, and adds the same.
 * `ReplayClient.serverTick(now)` takes the page's wall time; `NetPage.now()` is the recording's time on a replay.
 */
const STRIKE = 6000, END = 36000;                         // the strike at 1:40 of a ten-minute recording
const HELO = 3, BEFORE = 1.5;                              // the action, and the age its tree has already at the record

function records(): ReplayRecord[] {
  const strike = { type: 'action', action: HELO, by: 1, presentation: { valves: [], actions: [{ id: 1, action: HELO, age: BEFORE, valves: [] }] } } as ServerEvent;
  const out: ReplayRecord[] = [{ kind: 'header', header: header() }, { kind: 'players', tick: 0, players: [ALPHA, BRAVO] }, roundStartRecord(0, 1)];
  for (let t = 0; t <= END; t += 60) {
    if (t === STRIKE) out.push(eventRecord(t, strike));
    out.push({ kind: 'snap', tick: t, bodies: [body(1, 0), body(2, 9)] });
  }
  out.push({ kind: 'end', tick: END, reason: 'closed' });
  return out;
}

const nop = () => undefined;
const walk = { setNetTap: nop, setLocked: nop, respawn: () => true, nudge: nop, setTrigger: nop, setDeathPose: nop, setDeathKiller: nop, setMode: () => true, mode: () => 'walk' } as unknown as WalkMode;
type Laid = { actions: { id: number; age: number }[] };
function pageDeps(world: () => unknown, rest: Partial<NetPageDeps>): NetPageDeps {
  return { walk, remote: new Proxy({}, { get: () => nop }) as unknown as RemotePlayers, hud: new Hud(), clips: () => null, remoteGrenade: nop, spectate: nop,
    respawned: nop, roundEffects: nop, weapons: () => [HELD_RIFLE, HELD_SIDEARM], world: world as NetPageDeps['world'], ...rest };
}
/** The page's own part of a frame that lays what is owed (`NetPage.frame`'s first lines). */
const layOwed = (net: NetPage, real: number): void => (net as unknown as { layScenePresentation(real: number): void }).layScenePresentation(real);

/** A replay on a page whose wall clock read `wall` ms as it opened; `stands` false: its map still loads. */
async function replay(wallAtOpen: number, stands = true) {
  let wall = wallAtOpen;
  const recs = records(), h = recs[0]!;
  if (h.kind !== 'header') throw new Error('no header');
  const hydratePresentation = vi.fn<(told: Laid) => void>();
  const world = new Proxy({ hydratePresentation, meta: { initial: [], instances: [], destructibles: [], valves: [], actions: [] } } as Record<string, unknown>,
    { get: (t, k) => (k in t ? t[k as string] : nop) });
  const client = new ReplayClient(Promise.resolve({ header: h.header, records: recs, truncated: false }), { name: 'W', map: 'MP2', now: () => wall });
  const net = new NetPage(pageDeps(() => (stands ? world : null), { client: () => asNetClient(client) }), 'replay:', 'MP2', 'W', undefined, false, 'classic');
  await client.ready;
  return {
    client, laid: hydratePresentation,
    /** The strike's age as last laid; null when the last laying named none. */
    age: (): number | null => hydratePresentation.mock.calls.at(-1)?.[0].actions[0]?.age ?? null,
    /** One frame of `s` wall seconds. */
    run: (s: number): void => { wall += s * 1000; client.advance(); layOwed(net, s); },
    mapStands: (): void => { stands = true; layOwed(net, 0); },
  };
}
const ageAt = (tick: number): number => BEFORE + (tick - STRIKE) / TICK_HZ;

// The page's wall clock at the recording's opening, against the recording's 105 s at the target.
const OPEN = [['shorter', 20_000], ['longer', 600_000]] as const;
const CASES = OPEN.flatMap(([open, wall]) => [true, false].flatMap((playing) => [1, 4].map((rate) => ({ open, wall, playing, rate, how: playing ? 'playing' : 'paused' }))));

describe('a jump into an aircraft strike lays it at the age the recording gives', () => {
  it.each(CASES)('$how at $rate x, the page open for $open than the recording\'s time there: ahead, back, ahead again', async ({ wall, playing, rate }) => {
    const r = await replay(wall);
    r.client.speed(rate);
    r.run(1);
    if (!playing) r.client.pause();
    for (const to of [STRIKE + 300, STRIKE + 1200, STRIKE + 60, STRIKE + 1800, STRIKE]) {   // ahead twice, back, ahead, back to its own tick
      const before = r.laid.mock.calls.length;
      r.client.seek(to);
      expect(r.laid.mock.calls.length, `laid at ${to}`).toBe(before + 1);
      expect(r.age(), `age at ${to}`).toBeCloseTo(ageAt(to), 6);
      r.run(0.5);                                         // half a second watched between the jumps
    }
  });

  it.each(CASES)('$how at $rate x, the page open for $open: a map that stands 2 s after the jump adds the replay\'s time, not the page\'s', async ({ wall, playing, rate }) => {
    const r = await replay(wall, false);
    r.client.speed(rate);
    if (!playing) r.client.pause();
    r.client.seek(STRIKE + 300);
    r.run(2);
    expect(r.laid).not.toHaveBeenCalled();
    r.mapStands();
    expect(r.age()).toBeCloseTo(ageAt(STRIKE + 300 + (playing ? 2 * rate * TICK_HZ : 0)), 6);
  });
});

describe('a strike played through while the map still loads', () => {
  it.each(OPEN.flatMap(([open, wall]) => [1, 4].flatMap((rate) => [1 / 60, 3].map((frame) => ({ open, wall, rate, frame })))))(
    'at $rate x, the page open for $open, frames of $frame s: laid at its age from the record\'s tick', async ({ wall, rate, frame }) => {
      const r = await replay(wall, false);
      r.client.seek(STRIKE - 30);
      r.client.speed(rate);
      const frames = Math.ceil(3 / frame);
      for (let i = 0; i < frames; i++) r.run(frame);
      r.mapStands();
      expect(r.laid).toHaveBeenCalledTimes(1);
      expect(r.age()).toBeCloseTo(ageAt(STRIKE - 30 + frames * frame * rate * TICK_HZ), 6);
    });
});

describe('a live page', () => {
  it('lays an owed strike by the room\'s ticks since it was told, its clock the page\'s own', () => {
    const clock = vi.spyOn(performance, 'now');
    try {
      let at = 50_000, socket: WebSocketLike | null = null, stands = false;
      clock.mockImplementation(() => at);
      const world = { hydratePresentation: vi.fn<(told: Laid) => void>() };
      const net = new NetPage(pageDeps(() => (stands ? world : null), {
        socket: () => (socket = { binaryType: '', readyState: 1, send: nop, close: nop } as unknown as WebSocketLike) }), 'ws://test/ws', 'SYN', 'Tester', undefined, false, 'classic');
      // The room's tick as a live client reckons it: 4000 at 50 s on the page's clock, one a sixtieth of a second.
      const asked: (number | undefined)[] = [];
      (net.client as { serverTick(now?: number): number }).serverTick = (now = performance.now()) => { asked.push(now); return 4000 + ((now - 50_000) / 1000) * TICK_HZ; };
      socket!.onopen?.({} as Event);
      const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
      server({ type: 'welcome', id: 1, version: 24, map: 'SYN', tick: 4000, role: 'player', team: 'seal', queue: 0, name: 'Tester', players: [], rules: 'classic',
        round: 1, rounds: 11, ghost: false, epoch: 1, startTick: 300, env: { revision: 1, epoch: 1, states: [] } } as ServerEvent);
      server({ type: 'action', action: HELO, by: 2, presentation: { valves: [], actions: [{ id: 1, action: HELO, age: BEFORE, valves: [] }] } } as ServerEvent);
      at += 2500;
      stands = true;
      layOwed(net, 0);
      expect(world.hydratePresentation.mock.calls[0]![0].actions[0]!.age).toBeCloseTo(BEFORE + 2.5, 6);
      expect(asked).toEqual([50_000, 52_500]);
    } finally { clock.mockRestore(); }
  });
});
