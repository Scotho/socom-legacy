// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CollisionOwner, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import type { Command } from '../src/net/protocol';
import { Traversal } from '../src/traversal';
import { groundPolygons, packGround, TICK, WalkMode, type GroundData, type Walker } from '../src/walk';

/**
 * R4-LADDER head 2, proof (ii), the page's half (reading, pending review): the live page (`WalkMode`) in a room is the
 * room's guest -- its press at a ladder asks and waits; the room's grant (`climbOk`, `WalkMode.climbGranted`) is taken on
 * the next command it builds (`Command.climbTake`), its arrival laid before that command's tick so the page mounts on it
 * as the room does. A grant that names another ask (a stale `seq`, a ladder not asked) is let go: nothing is sent, nothing
 * mounts. With no room (no net tap) the page is offline and mounts on the press, as before. No game data.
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

const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); });

/** A live page standing at the ladder's foot facing it, CLIMB offered; `net`: in a room (a net tap) or offline. */
function page(net: boolean) {
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  fly.setAspect(16 / 9);
  const mode = new WalkMode(fly, () => undefined);
  made.push(mode);
  const ground = ladderGround();
  mode.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
  mode.setGround(ground, [0, 0, 20], null);
  fly.setPose({ x: 0, y: 10, z: 20, yaw: 0, pitch: 0 });
  expect(mode.setMode('walk')).toBe(true);
  const sent: Omit<Command, 'seq'>[] = [];
  if (net) mode.setNetTap((c) => { sent.push(c); });
  const walker = (): Walker => (mode as unknown as { walker: Walker }).walker;
  const moves = (): Traversal => mode.traversal() as Traversal;
  walker().place(0, 0, 3.5);
  walker().state.yaw = 0;                                          // facing -z, the rungs
  for (let i = 0; i < 20 && moves().climbPrompt()?.kind !== 'ladder'; i++) mode.frame(TICK);
  expect(moves().climbPrompt()?.kind, 'CLIMB offered at the foot').toBe('ladder');
  sent.length = 0;
  return { mode, sent, walker, moves };
}

describe("R4-LADDER head 2, proof (ii): the live page asks, waits, and takes the room's grant on its next command", () => {
  it('in a room: the press asks and nothing mounts; a stale grant is let go; the grant of this ask rides the next command, which mounts', () => {
    const p = page(true);
    p.mode.action();
    p.mode.frame(TICK);
    const ask = p.moves().ladderAskState();
    expect(ask.state, 'the guest asked').toBe(1);
    expect(p.moves().state().kind).toBe('none');
    for (let i = 0; i < 5; i++) p.mode.frame(TICK);
    expect(p.moves().state().kind, 'no grant: no mount').toBe('none');
    p.mode.climbGranted(0, ask.seq - 1);                             // a grant of an earlier ask: let go
    p.mode.climbGranted(1, ask.seq);                                 // a ladder not asked: let go
    p.sent.length = 0;
    for (let i = 0; i < 3; i++) p.mode.frame(TICK);
    expect(p.sent.some((c) => c.climbTake === true)).toBe(false);
    expect(p.moves().state().kind).toBe('none');
    p.sent.length = 0;
    p.mode.climbGranted(0, ask.seq);
    p.mode.frame(TICK);
    expect(p.sent.filter((c) => c.climbTake === true), 'the take rides one command').toHaveLength(1);
    expect(p.sent[0]!.climbTake).toBe(true);
    expect(p.moves().state().kind, 'mounted on the command that takes it').toBe('ladderMount');
    for (let i = 0; i < 5; i++) p.mode.frame(TICK);
    expect(p.sent.filter((c) => c.climbTake === true)).toHaveLength(1);
  });

  it('offline (no room): the press mounts at once, as before; no grant is asked for', () => {
    const p = page(false);
    p.mode.action();
    p.mode.frame(TICK);
    expect(p.moves().state().kind).toBe('ladderMount');
    expect(p.moves().ladderAskState().state).toBe(0);
  });
});
