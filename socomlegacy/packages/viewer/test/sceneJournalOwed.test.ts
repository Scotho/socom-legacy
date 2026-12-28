import { describe, expect, it, vi } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import { Hud } from '../src/hud';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import type { ScenePresentationWire, ServerEvent } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';

/**
 * Protocol 24 (the second reader of agent/sandstorm-next, finding 3): a strike heard while the page's map still loads is
 * owed to its world (`NetPage.layScenePresentation`). It is its round's: a welcome of another round drops it -- laid, it
 * would fly the old strike and mark its id seen, so the new round's first strike (id 1 again) would not be drawn.
 */
const journal: ScenePresentationWire = { valves: [], actions: [{ id: 1, action: 0, age: 0, valves: [] }] };

function page() {
  let socket: WebSocketLike | null = null, stands = false;
  const world = { hydratePresentation: vi.fn() };
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
  } as unknown as WalkMode;
  const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud: new Hud(), clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    world: () => (stands ? world as never : null),
    socket: () => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike),
  };
  const net = new NetPage(deps, 'ws://test/ws', 'SYN', 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  const welcome = (round: number, epoch: number): void => server({
    type: 'welcome', id: 1, version: 24, map: 'SYN', tick: 400, role: 'player', team: 'seal', queue: 0, name: 'Tester', players: [], rules: 'classic',
    round, rounds: 11, ghost: false, epoch, startTick: 300, env: { revision: 1, epoch, states: [] },
  } as ServerEvent);
  /** The map stands, and the page's next frame lays what it owes. */
  const mapStands = (): void => { stands = true; (net as unknown as { layScenePresentation(real: number): void }).layScenePresentation(0); };
  return { world, server, welcome, mapStands };
}

describe('a strike owed to a map still loading', () => {
  it('is laid once the map stands, a reconnect within its round in between or not', () => {
    for (const again of [false, true]) {
      const p = page();
      p.welcome(1, 1);
      p.server({ type: 'action', action: 0, by: 2, presentation: journal } as ServerEvent);
      if (again) p.welcome(1, 1);
      p.mapStands();
      expect(p.world.hydratePresentation).toHaveBeenCalledTimes(1);
    }
  });

  it('is dropped by the welcome of another round, whose own first strike is then the one laid', () => {
    const p = page();
    p.welcome(1, 1);
    p.server({ type: 'action', action: 0, by: 2, presentation: journal } as ServerEvent);
    p.welcome(2, 2);
    p.mapStands();
    expect(p.world.hydratePresentation).not.toHaveBeenCalled();
  });
});
