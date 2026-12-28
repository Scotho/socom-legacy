// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollisionOwner, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import type { BodyState, ServerEvent } from '../src/net/protocol';
import { TRAVERSAL_CLIP, TRAVERSAL_CLIPS, Traversal } from '../src/traversal';
import { groundPolygons, packGround, TICK, WalkMode, type GroundData, type Walker } from '../src/walk';

/**
 * R4-LADDER head 2's review F4 (reads/review-r4-ladder-head2-86caddef3d.md; the main controller's ruling R2836): one SEAL
 * a ladder as a guest's console sees it. In r0004 the take's mount (`FUN_005b7f80`) reaches the foot's and the head's
 * mounts (`FUN_00584de0`, `FUN_00584bb0`, calls D4:L509547, D4:L509576), which send from the climber's own console to
 * every console (`FUN_002bd790`, D4:L482212, D4:L482119, D4:L169587; its type's handler `FUN_002bd720` registered at
 * D4:L167788); each console runs the mount on its copy of the climber (`FUN_0058d710` cases 5 and 6, D4:L486465-486470),
 * which counts it on the ladder (D4:L509617-509624). So a guest at an occupied ladder's foot is offered no CLIMB (the
 * offer's count test, `FUN_005b9ff0` D4:L510524-510531), and an ask it made before the climber reached it is cleared by
 * its own tick once the climber is counted (the not-eligible branch of `FUN_005b76d0`, D4:L509100-509106).
 *
 * The port's page counts the climbers it draws (no new wire, R2836: the room's snapshots carry each body's ladder clip and
 * feet). Through a real `NetClient` on a real `WalkMode` -- the one client the main page and the Xbox Lite page share --
 * its socket fed the room's snapshot frames: another SEAL drawn on the ladder takes the CLIMB away and the press asks
 * nothing; drawn off it, CLIMB is offered again; an ask standing when the climber is drawn is cleared. No game data.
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

/** The room's end of the page's socket: its text and snapshot frames pushed; the page's sent frames dropped. */
function memSocket(): WebSocketLike & { server(ev: ServerEvent): void; frame(bytes: Uint8Array): void } {
  const s = {
    binaryType: 'arraybuffer', readyState: 1,
    send() { /* the commands up: not read here */ },
    close() { s.readyState = 3; },
    onopen: null as WebSocketLike['onopen'], onclose: null as WebSocketLike['onclose'],
    onmessage: null as WebSocketLike['onmessage'], onerror: null as WebSocketLike['onerror'],
    server(ev: ServerEvent) { s.onmessage?.({ data: JSON.stringify(ev) }); },
    frame(bytes: Uint8Array) { s.onmessage?.({ data: bytes.slice().buffer }); },
  };
  return s;
}

/** Another SEAL (body 5) as the room's snapshot carries it: on the ladder's rungs (its climb clip) or off it, far away. */
function other(on: boolean): BodyState {
  return {
    id: 5, feet: on ? [0, 15, 1.4] : [60, 0, 80], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: 1, stance: 0, landing: 0, jumps: 0,
    ground: 0, groundForward: 0, groundRight: 0, groundCls: 0, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
    overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
    trav: on ? TRAVERSAL_CLIPS.indexOf(TRAVERSAL_CLIP.ladder) + 1 : 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0,
    peek: 0, weapon: 255, slot: 0,
  } as BodyState;
}

const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); vi.useRealTimers(); });

/** A page in a room at a ladder's foot, facing it: a real walk and client; `first`, the first snapshot's other SEAL. */
function page(first: boolean, lite = false, adopt = false) {
  vi.useFakeTimers({ toFake: ['performance'], now: 1_000 });
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  fly.setAspect(16 / 9);
  const walk = new WalkMode(fly, () => undefined);
  made.push(walk);
  walk.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
  walk.setGround(ladderGround(), [0, 0, 20], null);
  fly.setPose({ x: 0, y: 10, z: 20, yaw: 0, pitch: 0 });
  expect(walk.setMode('walk')).toBe(true);
  const socket = memSocket();
  // The Xbox Lite page builds its client as `xboxPrototype/walkingRuntime.ts` does (`{ ...online, armory: false }`) with its
  // own handler (`hear`), which has no case for the ladder's frames or events.
  // `adopt` (review FB1): the client made on the game lobby's idle walk and adopted by the match's walk (`NetClient.rebind`,
  // netPage.ts fed by matchMount.ts; the Lite's walkingRuntime.ts fed by matchLoader.ts) -- the usual way into a match.
  const lobbyWalk: NetWalk = { setNetTap: () => undefined, setLocked: () => undefined, respawn: () => false, nudge: () => undefined };
  const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => socket, ...(lite ? { armory: false } : {}) }, adopt ? lobbyWalk : walk);
  if (lite) client.on(() => undefined);
  socket.onopen?.({});
  socket.server({ type: 'welcome', id: 3, version: 11, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent);
  socket.server({ type: 'spawn', id: 3, at: [0, 0, 20], yaw: 0, after: 0 });
  if (adopt) client.rebind(walk);
  let tick = 2;
  /** One snapshot frame from the room: the other SEAL on the rungs or off them. */
  const snap = (on: boolean): void => { socket.frame(encodeSnapshot({ tick, own: null, bodies: [other(on)] })); tick += 2; };
  snap(first);
  const walker = (): Walker => (walk as unknown as { walker: Walker }).walker;
  const moves = (): Traversal => walk.traversal() as Traversal;
  walker().place(0, 0, 3.5);
  walker().state.yaw = 0;
  /** `n` frames of play, the clock and the snapshots running on: one frame a tick, a snapshot every second. */
  const play = (n: number, on: boolean | null = null): void => {
    for (let i = 0; i < n; i++) {
      vi.advanceTimersByTime(TICK * 1000);
      if (on !== null && i % 2 === 1) snap(on);
      walk.frame(TICK);
    }
  };
  return { walk, client, socket, moves, play, snap };
}

describe("R4-LADDER head 2's second review FB1: a client adopted from the game lobby gives the match's walk its sight", () => {
  for (const lite of [false, true]) {
    it(`${lite ? 'the Xbox Lite page' : 'the main page'}: adopted through rebind, a ladder drawn occupied offers no CLIMB and the press asks nothing`, () => {
      const p = page(true, lite, true);
      p.play(20, true);
      expect(p.moves().climbPrompt()?.kind ?? null, 'no CLIMB at the occupied ladder').not.toBe('ladder');
      p.walk.action();
      p.play(1, true);
      expect(p.moves().ladderAskState().state, 'the press asks nothing').toBe(0);
      p.play(40, false);
      expect(p.moves().climbPrompt()?.kind, 'CLIMB once the ladder is drawn free').toBe('ladder');
    });
  }
});

describe("R4-LADDER head 2's review F4 on the Xbox Lite page: its client and walk the same", () => {
  it('a Lite body at a ladder drawn occupied: no CLIMB, the press asks nothing', () => {
    const p = page(true, true);
    p.play(20, true);
    expect(p.moves().climbPrompt()?.kind ?? null).not.toBe('ladder');
    p.walk.action();
    p.play(1, true);
    expect(p.moves().ladderAskState().state).toBe(0);
  });

  it("a Lite body at a free ladder: CLIMB, the press asks, the room's grant mounts it on the next command", () => {
    const p = page(false, true);
    p.play(20, false);
    expect(p.moves().climbPrompt()?.kind).toBe('ladder');
    p.walk.action();
    p.play(1, false);
    const ask = p.moves().ladderAskState();
    expect(ask.state).toBe(1);
    p.socket.server({ type: 'climbOk', ladder: 0, seq: ask.seq });
    p.play(1, false);
    expect(p.moves().state().kind, 'mounted on the take').toBe('ladderMount');
  });
});

describe("R4-LADDER head 2's review F4: a guest's page counts the climbers it draws (no new wire, R2836)", () => {
  it('another SEAL drawn on the rungs: no CLIMB at the foot, and the press asks nothing', () => {
    const p = page(true);
    p.play(20, true);
    expect(p.moves().climbPrompt()?.kind ?? null, 'no CLIMB at an occupied ladder (FUN_005b9ff0 D4:L510524-510531)').not.toBe('ladder');
    p.walk.action();
    p.play(1, true);
    expect(p.moves().ladderAskState().state, 'the press asks nothing').toBe(0);
    expect(p.moves().climbAsked(), 'no pending climb: the jump, the dive and the doors are not refused').toBe(false);
  });

  it('drawn off the rungs again: CLIMB is offered once the page draws the ladder free', () => {
    const p = page(true);
    p.play(20, true);
    expect(p.moves().climbPrompt()?.kind ?? null).not.toBe('ladder');
    p.play(40, false);
    expect(p.moves().climbPrompt()?.kind, 'CLIMB offered at a ladder drawn free').toBe('ladder');
  });

  it('an ask standing when the climber is drawn is cleared by its own tick (D4:L509100-509106), not after 150 frames', () => {
    const p = page(false);
    p.play(20, false);
    expect(p.moves().climbPrompt()?.kind, 'CLIMB offered at a free ladder').toBe('ladder');
    p.walk.action();
    p.play(1, false);
    expect(p.moves().ladderAskState().state, 'the press asked the room').toBe(1);
    let cleared = -1;
    for (let i = 0; i < 60 && cleared < 0; i++) {
      if (i % 2 === 0) p.snap(true);                             // the climber in every snapshot from here
      p.play(1);
      if (p.moves().ladderAskState().state === 0) cleared = i;
    }
    expect(cleared, 'cleared within a second of the climber drawn').toBeGreaterThanOrEqual(0);
    expect(p.moves().climbAsked()).toBe(false);
  });
});
