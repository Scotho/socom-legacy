import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import { Hud, type BannerLine } from '../../src/hud';
import { JOIN_LEAVE_LINE_ADAPTATION } from '../../src/joinLeaveLine';
import { NetPage, type NetPageDeps } from '../../src/netPage';
import type { WebSocketLike } from '../../src/net/client';
import type { ServerEvent } from '../../src/net/protocol';
import type { RemotePlayers } from '../../src/remotePlayers';
import type { WalkMode } from '../../src/walk';

/** JOIN-LEAVE-LINE's page under test: shared by netPageJoinLeaveLine.test.ts and netPageJoinLeaveRoom.test.ts. */

/** `lines`: this browser's Join/leave lines setting as the page's mount reads it (`joinLeaveLines`); on unless said. */
export function page(o: { lines?: boolean | undefined } = { lines: true }) {
  let socket: WebSocketLike | null = null;
  const hud = new Hud();
  const posted: (string | BannerLine[])[] = [];
  hud.postMessage = ((lines: string | BannerLine[]) => { posted.push(lines); }) as typeof hud.postMessage;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true,
    mode: () => 'walk',
  } as unknown as WalkMode;
  // The others' bodies: every call a no-op (`bodies` none) -- the room's own events reach more of it than the lines need.
  const stubs: Record<string, unknown> = { bodies: () => [] };
  const remote = new Proxy(stubs, { get: (o, k: string) => (k in o ? o[k] : () => undefined) }) as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => {
      socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike;
      return socket;
    },
    ...(o.lines !== undefined ? { joinLeaveLines: o.lines } : {}),
  };
  const net = new NetPage(deps, 'ws://test/ws', 'MP2', 'Tester', undefined, false, 'respawn');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  /** Frames of 1/60 s for `seconds`. */
  const run = (seconds: number): void => { for (let i = 0; i < Math.ceil(seconds * 60); i++) net.frame(1 / 60, {} as never, false); };
  /** The join and leave lines posted so far (the page posts other lines of its own). */
  const lines = (): string[] => posted.filter((p): p is string => typeof p === 'string' && / has (joined|left) the game\.$/.test(p));
  return { server, run, lines, net };
}

export const welcome = (over: Record<string, unknown> = {}) => ({
  type: 'welcome', id: 1, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
  players: [{ id: 2, name: 'Machete', team: 'seal' }, { id: 3, name: 'Wardog', team: 'terrorist' }, { id: 4, name: 'JESTER', team: 'terrorist', bot: true }],
  rules: 'respawn', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] }, phase: 'play', startTick: 0, ...over,
} as ServerEvent);
/** A room no round has started in: waiting for its sides or its countdown (`phase`), with no round's `startTick`. */
export const waiting = (phase: 'waiting' | 'loading' = 'waiting') => welcome({ phase, startTick: undefined, rules: 'classic' });
export const roundStart = { type: 'roundStart', round: 1, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 1, startTick: 0 } as unknown as ServerEvent;
export const roundOver = (matchOver: boolean) => ({ type: 'roundOver', round: 1, winner: 'seal', wins: { seal: 1, terrorist: 0 }, matchOver, screens: [] } as unknown as ServerEvent);

export const HOLD = JOIN_LEAVE_LINE_ADAPTATION.reseatHoldS;
