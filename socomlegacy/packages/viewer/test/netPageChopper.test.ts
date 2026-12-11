import { describe, expect, it } from 'vitest';
import { pinnedMatchSocket } from '../src/connectHost';
import { Hud } from '../src/hud';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';
import type { WorldState } from '../src/worldState';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';

/**
 * The MAPS brief's item 4 (`ESCORT_CHOPPER_CALL_READING`, match `extraction.ts`): the room tells every page SEALcheck's
 * chopper at its gate (`{ type: 'chopper', anim }`) and the page's own world runs that animation (`WorldState.runDisplay`:
 * command 26's flight, then `chop_hover`; seat-build's runtime). A page with no world does nothing. A fake socket stands
 * in for the server.
 */
function page(world: Pick<WorldState, 'runDisplay'> | null) {
  let socket: WebSocketLike | null = null;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
  } as unknown as WalkMode;
  const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud: new Hud(), clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => { socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike; return socket; },
    ...(world ? { world: () => world as WorldState } : {}),
  };
  new NetPage(deps, 'ws://test/ws', 'MP53', 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  return (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
}

describe("the MAPS brief's item 4: SEALcheck's chopper, flown by the page's world", () => {
  it('runs the animation the room names, once a call', () => {
    const ran: string[] = [];
    const server = page({ runDisplay: (name: string) => { ran.push(name); return true; } });
    server({ type: 'chopper', anim: 'chopper_rescue2' } as ServerEvent);
    expect(ran).toEqual(['chopper_rescue2']);
  });

  it('a page with no world yet keeps it owed and flies it, its time counted, once the world is there', () => {
    const ran: [string, number][] = [];
    let world: Pick<WorldState, 'runDisplay'> | null = null;
    const { server, net } = pageOf(() => world);
    server({ type: 'chopper', anim: 'chopper_rescue1' } as ServerEvent);
    expect(ran).toEqual([]);
    net.frame(0.5, {} as never, false);
    world = { runDisplay: (name: string, elapsed = 0) => { ran.push([name, elapsed]); return true; } };
    net.frame(0.25, {} as never, false);
    expect(ran).toEqual([['chopper_rescue1', 0.75]]);
    net.frame(0.25, {} as never, false);
    expect(ran).toHaveLength(1);
  });

  it("the owner's late join: a welcome naming the round's chopper flies it from the seconds since the call", () => {
    const ran: [string, number][] = [];
    // The welcome's environment reaches the world too (`applyWire` and the rest): every other method a no-op.
    const world = new Proxy({ runDisplay: (name: string, elapsed = 0) => { ran.push([name, elapsed]); return true; } } as Record<string, unknown>, {
      get: (t, k) => (k in t ? t[k as string] : () => undefined),
    }) as unknown as Pick<WorldState, 'runDisplay'>;
    const { server, net } = pageOf(() => world, false);
    server({
      type: 'welcome', id: 7, version: 19, map: 'MP53', tick: 6000, role: 'player', team: 'seal', queue: 0, name: 'Late',
      players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
      chopper: { anim: 'chopper_rescue2', at: 5100 },
    } as unknown as ServerEvent);
    // The chopper review's F1: not in the welcome's own handler -- the page's game valves (`mp_round_count`, which MP53's
    // `chopper_rescueN` branches on) are written after it (main.ts's listener order) -- but at the next frame.
    expect(ran).toEqual([]);
    net.frame(0.5, {} as never, false);
    expect(ran).toEqual([['chopper_rescue2', 15.5]]);               // (6000 - 5100) / 60, and the frame's half second
  });

  it("the chopper review's F2: a call is flown once -- a second welcome, or the call's event, naming a flown call runs nothing", () => {
    const ran: [string, number][] = [];
    const world = new Proxy({ runDisplay: (name: string, elapsed = 0) => { ran.push([name, elapsed]); return true; } } as Record<string, unknown>, {
      get: (t, k) => (k in t ? t[k as string] : () => undefined),
    }) as unknown as Pick<WorldState, 'runDisplay'>;
    const { server, net } = pageOf(() => world, false);
    const welcome = (tick: number) => ({
      type: 'welcome', id: 7, version: 19, map: 'MP53', tick, role: 'player', team: 'seal', queue: 0, name: 'Late',
      players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
      chopper: { anim: 'chopper_rescue1', at: 5100 },
    }) as unknown as ServerEvent;
    server(welcome(6000));
    net.frame(0.1, {} as never, false);
    server(welcome(9000));                                            // a reconnect, the world kept, the flight long ended
    net.frame(0.1, {} as never, false);
    server({ type: 'chopper', anim: 'chopper_rescue1', at: 5100 } as ServerEvent);
    expect(ran.map(([n]) => n)).toEqual(['chopper_rescue1']);
  });

  it("LATER 1784: a replay seek resets the world (`ReplayClient.seek`), so its welcome naming the flown call flies it again", () => {
    const ran: [string, number][] = [];
    const state = { resets: 0 };
    const world = new Proxy({ runDisplay: (name: string, elapsed = 0) => { ran.push([name, elapsed]); return true; } } as Record<string, unknown>, {
      get: (t, k) => (k === 'resets' ? state.resets : k in t ? t[k as string] : () => undefined),
    }) as unknown as Pick<WorldState, 'runDisplay'>;
    const { server, net } = pageOf(() => world);
    server({ type: 'chopper', anim: 'chopper_rescue2', at: 5100 } as ServerEvent);   // played through the call
    expect(ran).toEqual([['chopper_rescue2', 0]]);
    state.resets++;                                                    // the seek: `worldNow().reset()` stops the flight
    server({
      type: 'welcome', id: 1, version: 19, map: 'MP53', tick: 6000, role: 'player', team: 'seal', queue: 0, name: 'Tester',
      players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
      chopper: { anim: 'chopper_rescue2', at: 5100 },
    } as unknown as ServerEvent);
    net.frame(0.5, {} as never, false);
    expect(ran).toEqual([['chopper_rescue2', 0], ['chopper_rescue2', 15.5]]);
  });

  it("a round's start drops a chopper still owed (the call is the round's)", () => {
    const ran: string[] = [];
    let world: Pick<WorldState, 'runDisplay'> | null = null;
    const { server, net } = pageOf(() => world);
    server({ type: 'chopper', anim: 'chopper_rescue1' } as ServerEvent);
    server({ type: 'roundStart', round: 2 } as unknown as ServerEvent);
    world = { runDisplay: (name: string) => { ran.push(name); return true; } };
    net.frame(0.1, {} as never, false);
    expect(ran).toEqual([]);
  });
});

/**
 * R77, the chopper's Codex FAIL (agent-mail codexjobs out/cx-maps-chopper.md) and the Fable review's F1 / F2
 * (pilot/review-mapschopper-fable.md). F1: MP53's `chopper_rescueN` branches on `mp_round_count` (1, 3 or 5: path A; the
 * sweep's row, tools/test/effectConditionSweepDisc.test.ts), the game's zero-based count of rounds played (r0004
 * `FUN_002a8e80` D4:L157921-157925, `FUN_002ab5d0` D4:L159215-159224), but a disc world never takes the page's game
 * valves (`WorldState.setKeptValve`, PR #5 B2: Forge worlds only), so the flight read 0 -- path B -- in rounds 2, 4 and 6.
 * The page hands the chopper's own run the room's count. F2: a flight owed across the load takes its seconds from the
 * room's tick when it is flown, not from the welcome's tick plus the frames since the page was built.
 */
const PINNED = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
describe("R77: the chopper flies the round's path, and late, from the room's time", () => {
  type Ran = { name: string; elapsed: number; round: number | undefined };
  const worldOf = (ran: Ran[]) => new Proxy({
    runDisplay: (name: string, elapsed = 0, game?: ReadonlyMap<string, number>) => { ran.push({ name, elapsed, round: game?.get('mp_round_count') }); return true; },
  } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : () => undefined) }) as unknown as Pick<WorldState, 'runDisplay'>;
  const welcomeOf = (round: number, tick: number, chopper?: { anim: string; at: number }) => ({
    type: 'welcome', id: 7, version: 19, map: 'MP53', tick, role: 'player', team: 'seal', queue: 0, name: 'Late',
    players: [], rules: 'classic', round, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
    ...(chopper ? { chopper } : {}),
  }) as unknown as ServerEvent;

  it("F1 RED: a call in round 4 runs with mp_round_count 3 (path A), whatever the world's own valves read", () => {
    const ran: Ran[] = [];
    const { server } = pageOf(() => worldOf(ran), false);
    server(welcomeOf(1, 0));
    server({ type: 'roundStart', round: 4, rounds: 11 } as unknown as ServerEvent);
    server({ type: 'chopper', anim: 'chopper_rescue1', at: 100 } as ServerEvent);
    expect(ran).toEqual([{ name: 'chopper_rescue1', elapsed: 0, round: 3 }]);
  });

  it("F1 RED: a late joiner's welcome in round 2 flies the owed call with mp_round_count 1", () => {
    const ran: Ran[] = [];
    const { server, net } = pageOf(() => worldOf(ran), false);
    server(welcomeOf(2, 6000, { anim: 'chopper_rescue2', at: 5100 }));
    net.frame(0.5, {} as never, false);
    expect(ran.map((r) => r.round)).toEqual([1]);
  });

  it("F1 + F2 RED (the lobby hand-off): an adopted call is not flown in the constructor, and is flown from the room's tick, round count kept", () => {
    const ran: Ran[] = [];
    let roomTick = 6600;                                                  // the room 25 s past the call when the world is up
    const listeners: ((ev: ServerEvent) => void)[] = [];
    const client = new Proxy({
      on: (f: (ev: ServerEvent) => void) => { listeners.push(f); return () => undefined; },
      serverTick: () => roomTick, id: 7, role: 'player', bodies: () => [],
    } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : () => undefined) });
    const walk = {
      setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setDead: () => undefined, isDead: () => false,
      setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
    } as unknown as WalkMode;
    const remote = new Proxy({ bodies: () => [] } as Record<string, unknown>, { get: (o, k: string) => (k in o ? o[k] : () => undefined) }) as unknown as RemotePlayers;
    const events = [welcomeOf(2, 6000), { type: 'chopper', anim: 'chopper_rescue1', at: 5100 } as ServerEvent];
    const deps = {
      walk, remote, hud: new Hud(), clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
      respawned: () => undefined, newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
      game: { id: 7, ticket: 'tkt', pinned: PINNED, holds: () => {}, ended: () => {}, adopt: { client, events } },
      socket: () => { throw new Error('no second socket'); },
      world: () => worldOf(ran) as WorldState,
    } as unknown as NetPageDeps;
    const net = new NetPage(deps, PINNED.url, 'MP53', 'Late', undefined, false, 'classic');
    expect(ran).toEqual([]);                                              // F1: not inside the adoption (the valves come after)
    net.frame(1 / 60, {} as never, false);
    expect(ran).toEqual([{ name: 'chopper_rescue1', elapsed: 25, round: 1 }]);   // (6600 - 5100) / 60, the load kept
    roomTick = 9000;
    net.frame(1 / 60, {} as never, false);
    expect(ran).toHaveLength(1);
  });
});

/** `page` with a world read each time (null: none yet) and the NetPage itself; `welcome` false: no welcome sent first. */
function pageOf(world: () => Pick<WorldState, 'runDisplay'> | null, welcome = true) {
  let socket: WebSocketLike | null = null;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
  } as unknown as WalkMode;
  const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud: new Hud(), clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => { socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike; return socket; },
    world: () => world() as WorldState | null,
  };
  const net = new NetPage(deps, 'ws://test/ws', 'MP53', 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  if (welcome) {
    server({
      type: 'welcome', id: 1, version: 19, map: 'MP53', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
      players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
    } as unknown as ServerEvent);
  }
  return { net, server };
}
