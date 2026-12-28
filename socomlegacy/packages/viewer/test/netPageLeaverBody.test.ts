import { afterEach, describe, expect, it, vi } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import { Hud } from '../src/hud';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { INTERP_DELAY_MS, SNAPSHOT_HZ, TICK_HZ, type BodyState, type ServerEvent } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import type { SpectatorBody } from '../src/spectatorView';
import type { WalkMode } from '../src/walk';
import { body } from './replayFixture';

/**
 * LEAVER-FREECAM, the playtest's second finding (2026-12-08, Desert Glory, a spectator following a bot that left): "for a
 * split second it showed a seal body when they left". The room's `left` reaches the page before the snapshots drawn a
 * little late stop carrying the leaver's body: `NetPage`'s `left` lets the seat go (`RemotePlayers.forget`: its side, its
 * type, its body), and the next frame handed the renderer that body again from the snapshots still drawn -- built afresh
 * with no side, which `RemotePlayers.add` draws as a SEAL -- until the drawn snapshots passed the leave (`INTERP_DELAY_MS`,
 * 100 ms: three snapshots). From the `left` on, no frame hands the renderer or the spectator's camera the leaver's body;
 * a seat joining under that id is drawn -- at once when the `joined` follows the `left` (the room's team switch and
 * re-seat are a `left` then a `joined` of one id, `room.ts`), so no player is ever hidden while seated.
 */

afterEach(() => { vi.restoreAllMocks(); });

function page(over: Partial<NetPageDeps> = {}) {
  const clock = { now: 1000 };
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
  let socket: WebSocketLike | null = null;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setDead: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true,
    mode: () => 'fly',
  } as unknown as WalkMode;
  /** The ids of the bodies each `RemotePlayers.frame` was handed. */
  const drawn: number[][] = [];
  const stubs: Record<string, unknown> = {
    bodies: () => [],
    frame: (_dt: number, bodies: readonly BodyState[]) => { drawn.push(bodies.map((b) => b.id)); },
  };
  const remote = new Proxy(stubs, { get: (o, k: string) => (k in o ? o[k] : () => undefined) }) as unknown as RemotePlayers;
  /** The bodies the spectator's follow stood the camera at (`NetPageDeps.spectateFollow`). */
  const followed: SpectatorBody[] = [];
  const deps: NetPageDeps = {
    walk, remote, hud: new Hud(), clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    spectateFollow: (b) => { followed.push(b); },
    respawned: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => {
      socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike;
      return socket;
    },
    ...over,
  };
  const net = new NetPage(deps, 'ws://test/ws', 'MP6', 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  let tick = 400;
  /** The room's next snapshot, on time (`SNAPSHOT_HZ`), carrying these bodies; then the page's frame. */
  const step = (bodies: BodyState[]): void => {
    tick += TICK_HZ / SNAPSHOT_HZ;
    clock.now += 1000 / SNAPSHOT_HZ;
    socket!.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies }) } as unknown as MessageEvent);
    net.frame(1 / SNAPSHOT_HZ, {} as never, false);
  };
  return { net, server, step, drawn, followed };
}

const welcome = {
  type: 'welcome', id: 1, version: 11, map: 'MP6', tick: 400, role: 'spectator', team: null, queue: 0, name: 'Tester',
  players: [{ id: 2, name: 'lvre94e02', team: 'terrorist', bot: true }, { id: 3, name: 'lvre94e03', team: 'seal', bot: true }],
  rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 1, startTick: 300, env: { revision: 0, epoch: 1, states: [] },
} as unknown as ServerEvent;

/** The snapshots the drawn bodies run behind the room: `INTERP_DELAY_MS` of them (three). */
const LATE = Math.ceil(INTERP_DELAY_MS / (1000 / SNAPSHOT_HZ));

describe('LEAVER-FREECAM: a seat that leaves is drawn no more from the snapshots still drawn (no SEAL body for a moment)', () => {
  it('a spectator following the leaver: from the `left` on, neither the renderer nor the follow is handed his body', () => {
    const r = page();
    r.server(welcome);
    for (let i = 0; i < 10; i++) r.step([body(2, 50), body(3, -50)]);
    r.net.spectator.followBody(2);
    r.step([body(2, 50), body(3, -50)]);
    expect(r.drawn.at(-1)).toEqual([2, 3]);
    expect(r.followed.at(-1)?.id).toBe(2);
    // The room's `left`, then its snapshots without him: the page draws `LATE` snapshots behind, which still carry him.
    r.server({ type: 'left', id: 2 } as ServerEvent);
    const from = r.drawn.length, held = r.followed.length;
    for (let i = 0; i < LATE + 6; i++) r.step([body(3, -50)]);
    expect(r.drawn.slice(from)).toEqual(Array(LATE + 6).fill([3]));
    // The camera held on his last body (not alive) from the `left` on (LEAVER-FREECAM's hold), every frame.
    expect(r.followed.length - held).toBe(LATE + 6);
    expect(r.followed.slice(held).every((b) => b.id === 2 && (b.flags & 64) === 0 && b.feet[0] === 50)).toBe(true);
    r.net.close();
  });

  it('a seat that joins later under the same id is drawn as soon as the drawn snapshots carry it', () => {
    const r = page();
    r.server(welcome);
    for (let i = 0; i < 10; i++) r.step([body(2, 50), body(3, -50)]);
    r.server({ type: 'left', id: 2 } as ServerEvent);
    for (let i = 0; i < LATE + 6; i++) r.step([body(3, -50)]);
    expect(r.drawn.at(-1)).toEqual([3]);
    r.server({ type: 'joined', id: 2, name: 'Newcomer', team: 'seal' } as ServerEvent);
    for (let i = 0; i < LATE + 2; i++) r.step([body(2, 10), body(3, -50)]);
    expect(r.drawn.at(-1)).toEqual([2, 3]);
    r.net.close();
  });

  it("a team switch or a re-seat -- the room's `left` then `joined` of one id, the body in every snapshot -- is never hidden", () => {
    const r = page();
    r.server(welcome);
    for (let i = 0; i < 10; i++) r.step([body(2, 50), body(3, -50)]);
    r.server({ type: 'left', id: 2 } as ServerEvent);
    r.server({ type: 'joined', id: 2, name: 'lvre94e02', team: 'seal' } as ServerEvent);
    const from = r.drawn.length;
    for (let i = 0; i < LATE + 6; i++) r.step([body(2, 50), body(3, -50)]);
    expect(r.drawn.slice(from)).toEqual(Array(LATE + 6).fill([2, 3]));
    r.net.close();
  });

  it('a leaver the drawn snapshots have let go is hidden no longer: the id is free for whatever the room seats there', () => {
    const r = page();
    r.server(welcome);
    for (let i = 0; i < 10; i++) r.step([body(2, 50), body(3, -50)]);
    r.server({ type: 'left', id: 2 } as ServerEvent);
    for (let i = 0; i < LATE + 6; i++) r.step([body(3, -50)]);
    // No `joined` told (a page that missed it): a body under the id in later snapshots is still drawn, never hidden for good.
    for (let i = 0; i < LATE + 2; i++) r.step([body(2, 10), body(3, -50)]);
    expect(r.drawn.at(-1)).toEqual([2, 3]);
    r.net.close();
  });
});

describe('LEAVER_TO_TEAMMATE_OWNER (OT.R237 (1)): the page tells the view of a leave, live only', () => {
  const three = {
    ...(welcome as unknown as Record<string, unknown>),
    players: [{ id: 2, name: 'lvre94e02', team: 'terrorist', bot: true }, { id: 3, name: 'lvre94e03', team: 'seal', bot: true }, { id: 4, name: 'lvre94e04', team: 'terrorist', bot: true }],
  } as unknown as ServerEvent;
  const bodies = (...ids: number[]): BodyState[] => ids.map((id) => body(id, id * 10));
  /** A spectator following 2, the leaver's side 2 and 4. */
  const following = (over: Partial<NetPageDeps> = {}) => {
    const r = page(over);
    r.server(three);
    for (let i = 0; i < 10; i++) r.step(bodies(2, 3, 4));
    expect(r.net.spectator.followBody(2)).toBe(true);
    r.step(bodies(2, 3, 4));
    expect(r.followed.at(-1)?.id).toBe(2);
    return r;
  };

  it('live: from the `left` on the camera follows his next living teammate, 4, not 3 of the other side; his joining again moves nothing', () => {
    const r = following();
    r.server({ type: 'left', id: 2 } as ServerEvent);
    const from = r.followed.length;
    for (let i = 0; i < LATE + 6; i++) r.step(bodies(3, 4));
    expect(r.followed.slice(from).map((b) => b.id)).toEqual(Array(LATE + 6).fill(4));
    r.server({ type: 'joined', id: 2, name: 'lvre94e02', team: 'terrorist' } as ServerEvent);
    for (let i = 0; i < LATE + 2; i++) r.step(bodies(2, 3, 4));
    expect([r.net.spectator.target, r.followed.at(-1)?.id]).toEqual([4, 4]);
    r.net.close();
  });

  it("live: a team switch or a re-seat (`left` then `joined` of one id) keeps the view on him", () => {
    const r = following();
    r.server({ type: 'left', id: 2 } as ServerEvent);
    r.server({ type: 'joined', id: 2, name: 'lvre94e02', team: 'seal' } as ServerEvent);
    for (let i = 0; i < LATE + 2; i++) r.step(bodies(2, 3, 4));
    expect([r.net.spectator.target, r.followed.at(-1)?.id]).toEqual([2, 2]);
    r.net.close();
  });

  it("a replay (the page's replay clock): its watcher's camera holds on the leaver, as before the ruling", () => {
    const r = following({ replayClock: { now: () => performance.now(), stoppedFigure: () => null } });
    r.server({ type: 'left', id: 2 } as ServerEvent);
    const from = r.followed.length;
    for (let i = 0; i < LATE + 6; i++) r.step(bodies(3, 4));
    expect(r.followed.slice(from).map((b) => b.id)).toEqual(Array(LATE + 6).fill(2));
    expect(r.net.spectator.target).toBe(2);
    r.net.close();
  });
});
