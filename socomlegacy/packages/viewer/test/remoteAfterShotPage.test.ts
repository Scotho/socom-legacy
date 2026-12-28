// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { GAME_FRAME_DT, HELD_RIFLE, HELD_SIDEARM, type WeaponRecord } from '@s2u/scene';
import { Hud } from '../src/hud';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';

/**
 * LATER 810 (HS-012; research 91 §22.6; reading, pending review): **another player's pump or bolt is shown and heard**, from
 * the shot alone -- the copy's own kit timer (r0004 `FUN_005cc9d0` D4:L521408-521414 arms it, D4:L518305-518324 runs it
 * down, `FUN_005ca4d0` plays the clip and the sound at the body). A page over a fake socket; the bodies are stand-ins.
 */

const BOLT: WeaponRecord = { ...HELD_RIFLE, id: 102, name: 'M40A1', reloadAfterShot: true, reloadDelayAfterShot: 0.5, pellets: undefined };
const PUMP: WeaponRecord = { ...HELD_RIFLE, id: 84, name: '870', reloadAfterShot: true, reloadDelayAfterShot: undefined, pellets: 3 };
const TABLE = new Map([[BOLT.id, BOLT], [PUMP.id, PUMP], [HELD_RIFLE.id, HELD_RIFLE]]);

function page() {
  let socket: WebSocketLike | null = null;
  const said: string[] = [], since: number[] = [];
  const alive = new Set([2, 3]);
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
    setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk', feet: () => [0, 0, 0],
  } as unknown as WalkMode;
  const remote = {
    setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined, setKit: () => undefined,
    setType: () => undefined, feet: (id: number) => [id, 0, id], playerType: () => 0,
    afterShot: (id: number, family: string, reloadTime: number, after: number) => { if (!alive.has(id)) return false; since.push(after); said.push(`clip ${id} ${family} ${reloadTime}`); return true; },
  } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud: new Hud(), clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    weapons: () => [HELD_RIFLE, HELD_SIDEARM], recordOf: (id) => TABLE.get(id) ?? null,
    roundEffects: (_e, id) => { said.push(`shot ${id}`); }, roundImpact: () => undefined,
    afterShotSound: (w, at) => { said.push(`sound ${w.name} ${at.join(' ')}`); },
    socket: () => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike),
  };
  const net = new NetPage(deps, 'ws://test/ws', 'MP2', 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  const server = (ev: unknown): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  const welcome = (): void => server({
    type: 'welcome', id: 1, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester', players: [], rules: 'classic',
    round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
  });
  welcome();
  for (const id of [2, 3]) server({ type: 'joined', id, name: `P${id}`, team: 'terrorist' } as ServerEvent);
  const camera = new PerspectiveCamera();
  const frames = (n: number): void => { for (let i = 0; i < n; i++) net.frame(GAME_FRAME_DT, camera, false); };
  const shot = (id: number, w: WeaponRecord, x = 0): void => server({ type: 'shot', id, weapon: w.id, from: [x, 10, 0], to: [x, 10, 90], normal: null, material: 0 });
  return { said, since, alive, server, welcome, frames, shot };
}
const hide = (on: boolean): void => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => on }); };
afterEach(() => { hide(false); });

describe('another player\'s bolt and pump (REMOTE_AFTER_SHOT_READING)', () => {
  it('a bolt rifle\'s shot: the clip and the sound at the body once its half second has run out, once', () => {
    const p = page();
    p.shot(2, BOLT);
    p.frames(14);
    expect(p.said).toEqual(['shot 2']);                          // shown and armed on the first frame, 14 frames of the timer run: 0.467 s
    p.frames(1);
    expect(p.said).toEqual(['shot 2', 'clip 2 shotgun 0', 'sound M40A1 2 0 2']);
    expect(p.since, 'the body is told how long ago the shot was').toEqual([15 * GAME_FRAME_DT]);
    p.frames(60);
    expect(p.said).toHaveLength(3);
  });

  it('a shotgun\'s pull of three rays: one pump, on its own game frame (the record\'s delay is the default 0.01)', () => {
    const p = page();
    for (let i = 0; i < 3; i++) p.shot(2, PUMP);
    p.frames(1);
    expect(p.said).toEqual(['shot 2', 'clip 2 pump 0', 'sound 870 2 0 2']);
    p.frames(10);
    expect(p.said).toHaveLength(3);
  });

  it('a second shot while the timer runs arms none of its own: one bolt, from the first', () => {
    const p = page();
    p.shot(2, BOLT);
    p.frames(8);
    p.shot(2, BOLT);
    p.frames(7);
    expect(p.said.filter((s) => s.startsWith('sound'))).toHaveLength(1);
    p.frames(40);
    expect(p.said.filter((s) => s.startsWith('sound'))).toHaveLength(1);
  });

  it('a weapon with no after-shot, and the page\'s own shot: nothing', () => {
    const p = page();
    p.shot(2, HELD_RIFLE); p.shot(1, BOLT);
    p.frames(40);
    expect(p.said).toEqual(['shot 2']);
  });

  it('two players\' timers run apart; one who died or left does neither', () => {
    const p = page();
    p.shot(2, BOLT); p.shot(3, BOLT);
    p.frames(5);
    p.alive.delete(2);
    p.frames(40);
    expect(p.said.filter((s) => !s.startsWith('shot'))).toEqual(['clip 3 shotgun 0', 'sound M40A1 3 0 3']);
    p.shot(3, BOLT);
    p.frames(5);
    p.server({ type: 'left', id: 3 });
    p.frames(40);
    expect(p.said.filter((s) => s.startsWith('clip'))).toHaveLength(1);
  });

  it('a new round, and a tab hidden while it runs: nothing comes late', () => {
    const p = page();
    p.shot(2, BOLT);
    p.frames(5);
    p.welcome();
    p.frames(40);
    expect(p.said).toEqual(['shot 2']);
    p.shot(2, BOLT);
    p.frames(5);
    hide(true);
    p.shot(2, HELD_RIFLE, 5);
    hide(false);
    p.frames(40);
    expect(p.said.some((s) => s.startsWith('clip'))).toBe(false);
  });
});
