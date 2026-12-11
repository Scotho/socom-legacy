import { describe, expect, it } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import { Hud } from '../src/hud';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';

/**
 * LATER 1965, the page's wiring: the room's `projectile` (its owner update of a hand grenade) reaches the throwables'
 * `correctProjectile` as sent (`grenadeCore.ts` `correct`). A copy follows the room only once the room has told it
 * (`grenadeFollowsRoom.test.ts`), so an older room build or a recording made before it keeps each copy's own fuse.
 */

function page() {
  let socket: WebSocketLike | null = null;
  const told: unknown[] = [];
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true,
    mode: () => 'walk', feet: () => [1, 2, 3],
  } as unknown as WalkMode;
  const remote = {
    setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined,
    setType: () => undefined, playerType: () => 3, feet: () => [10, 0, -40], setCharacter: () => undefined, setKit: () => undefined,
  } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud: new Hud(), clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    correctProjectile: (u) => { told.push(u); },
    socket: () => {
      socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike;
      return socket;
    },
  };
  new NetPage(deps, 'ws://test/ws', 'MP2', 'Tester', undefined, false, 'respawn');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  return { server, told };
}

describe('LATER 1965: the page\'s wiring of the room\'s grenade updates', () => {
  it('the room\'s projectile reaches correctProjectile as sent', () => {
    const { server, told } = page();
    const ev: ServerEvent = { type: 'projectile', pid: 41, frame: 12, pos: [1, 2, 3], velocity: [0, 0, 0] };
    server(ev);
    expect(told).toEqual([ev]);
  });
});
