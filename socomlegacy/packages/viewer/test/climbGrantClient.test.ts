// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CollisionOwner, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { NetClient, type WebSocketLike } from '../src/net/client';
import type { Command, ServerEvent } from '../src/net/protocol';
import { Traversal } from '../src/traversal';
import { groundPolygons, packGround, TICK, WalkMode, type GroundData, type Walker } from '../src/walk';

/**
 * R4-LADDER head 2's review F1 (reads/review-r4-ladder-head2-86caddef3d.md): the room's grant (`climbOk`) reaches the walk
 * through the one client both pages share (`../src/net/client` `NetClient`), not through one page's own handler -- the
 * main page's (`../src/netPage`) and the Xbox Lite page's (`../src/xboxPrototype/walkingRuntime` `hear`, which has no
 * case for it) build the same `NetClient` on their `WalkMode`. Through a real `NetClient` on a real `WalkMode` (the room's
 * guest), its socket fed the room's frames: the press asks, the grant the room sends rides the walk's next command
 * (`Command.climbTake`) and the walk mounts on it; with a page handler that ignores `climbOk` (the Lite's) the same. No
 * game data. The room's side of the same grant (`Room.ladderMessage`, the asker alone) is match `roomLadderRequest.test.ts`.
 */

const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};
const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);
function ladderGround(): GroundData {
  const polys = [
    floor(-100, 0, 100, 100, 0),
    floor(-100, -100, 100, 0, 40),
    quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
  return packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    polys, polys.map((p, i): CollisionOwner => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })));
}

/** The room's end of the page's socket: its frames pushed (`server`), the page's sent frames dropped (read off the tap). */
function memSocket(): WebSocketLike & { server(ev: ServerEvent): void } {
  const s = {
    binaryType: 'arraybuffer', readyState: 1,
    send() { /* the commands up: read from the walk's tap */ },
    close() { s.readyState = 3; },
    onopen: null as WebSocketLike['onopen'], onclose: null as WebSocketLike['onclose'],
    onmessage: null as WebSocketLike['onmessage'], onerror: null as WebSocketLike['onerror'],
    server(ev: ServerEvent) { s.onmessage?.({ data: JSON.stringify(ev) }); },
  };
  return s;
}

const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); });

/** A page in a room at a ladder's foot, CLIMB offered: a real walk and client; `ignore`: a page handler deaf to the grant. */
function page(ignore: boolean) {
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  fly.setAspect(16 / 9);
  const walk = new WalkMode(fly, () => undefined);
  made.push(walk);
  walk.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
  walk.setGround(ladderGround(), [0, 0, 20], null);
  fly.setPose({ x: 0, y: 10, z: 20, yaw: 0, pitch: 0 });
  expect(walk.setMode('walk')).toBe(true);
  const sent: Omit<Command, 'seq'>[] = [];
  const set = walk.setNetTap.bind(walk);
  walk.setNetTap = (t, n) => set(t && ((cmd, feet, facing) => { t(cmd, feet, facing); sent.push({ ...cmd }); }), n);
  const socket = memSocket();
  const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => socket }, walk);
  const heard: string[] = [];
  // The Lite runtime's `hear`: a page's own handler with no case for the grant.
  if (ignore) client.on((ev) => { heard.push(ev.type); });
  socket.onopen?.({});
  socket.server({ type: 'welcome', id: 3, version: 11, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent);
  socket.server({ type: 'spawn', id: 3, at: [0, 0, 20], yaw: 0, after: 0 });
  const walker = (): Walker => (walk as unknown as { walker: Walker }).walker;
  const moves = (): Traversal => walk.traversal() as Traversal;
  walker().place(0, 0, 3.5);
  walker().state.yaw = 0;
  for (let i = 0; i < 20 && moves().climbPrompt()?.kind !== 'ladder'; i++) walk.frame(TICK);
  expect(moves().climbPrompt()?.kind, 'CLIMB offered at the foot').toBe('ladder');
  return { walk, client, socket, sent, heard, moves };
}

describe("R4-LADDER head 2's review F1: the room's grant reaches the walk through the shared client, on every page", () => {
  for (const ignore of [false, true]) {
    it(`${ignore ? "a page handler deaf to it (the Lite runtime's)" : 'the client alone'}: the grant rides the walk's next command and the walk mounts on it`, () => {
      const p = page(ignore);
      p.walk.action();
      p.walk.frame(TICK);
      const ask = p.moves().ladderAskState();
      expect(ask.state, 'the press asked the room').toBe(1);
      for (let i = 0; i < 4; i++) p.walk.frame(TICK);
      expect(p.moves().state().kind, 'no grant: no mount').toBe('none');
      p.sent.length = 0;
      p.socket.server({ type: 'climbOk', ladder: 0, seq: ask.seq });
      p.walk.frame(TICK);
      expect(p.sent.filter((c) => c.climbTake === true), "the grant's take on one command").toHaveLength(1);
      expect(p.moves().state().kind, 'mounted on it').toBe('ladderMount');
      if (ignore) expect(p.heard).toContain('climbOk');
    });
  }
});
