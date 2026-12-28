// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CollisionOwner, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { applyKnock, releaseMove, type Knock } from '../src/net/blast';
import type { Command } from '../src/net/protocol';
import { MoverSim } from '../src/sim';
import { Traversal } from '../src/traversal';
import { groundPolygons, packGround, TICK, WalkMode, Walker, type GroundData, type WalkInput } from '../src/walk';

/**
 * HS-077's fold (research 86 s2.11, "The knock"; simulation track; reading, pending review): a climber's knock heard late.
 * The page runs ahead of the room, so it lays the knock on the mover it kept after the room's command and runs the
 * commands since again (`WalkMode.knock(k, after)` -> `rerunFrom`). That run has dropped the move, so the 4.093 the
 * room's `releaseMove` lifts a climber by is taken from the kept command -- once, and in a run that lays no knock not at
 * all. Beside the page a second mover (`MoverSim`, as the room's) runs the same commands and is knocked on the command
 * itself, by the room's own calls: `applyKnock` (`Room.layKnock`), then for a blast death `releaseMove` and `dead`
 * (`Room.kill`). No game data, the fallback clips.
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
/** `ladderHead.test.ts`'s hull, a second floor 4 under the first. */
function ladderGround(): GroundData {
  const polys = [
    floor(-100, 0, 100, 100, 0), floor(-100, 0, 100, 100, -4), floor(-100, -100, 100, 0, 40),
    quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
  return packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    polys, polys.map((p, i): CollisionOwner => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })));
}

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const BACK: WalkInput = { forward: -1, right: 0, boost: false };
/** The original's body over the port's feet on the rungs. */
const UNDER = 15.58 - 11.487;
/** How many commands the page is ahead of the room. */
const LEAD = 6;

const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); });

/** The page in a room (its ladder ask granted as the room's `climbOk` does) and the room's mover on the same commands. */
function rig(at: [number, number, number], yaw: number) {
  const ground = ladderGround();
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  let wish = STILL;
  fly.groundWish = () => wish;
  const walk = new WalkMode(fly, () => undefined);
  made.push(walk);
  walk.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
  walk.setGround(ground, null);
  const cmds: Omit<Command, 'seq'>[] = [];
  walk.setNetTap((cmd) => { cmds.push({ ...cmd }); });
  expect(walk.respawn(at, yaw)).toBe(true);
  const pw = walk['walker']!, pt = walk.traversal() as Traversal;
  const rw = new Walker(pw.grid), rt = new Traversal(pw.grid, groundPolygons(ground));
  rt.setLadderNet({ id: 0, selfGrant: false, send: () => false });
  const sim = new MoverSim(rw, rt);
  rw.restoreState(pw.saveState());
  sim.allowSnap();
  let ran = 0;
  /** The room's mover run through command `to`. */
  const room = (to = cmds.length): void => { for (; ran < to; ran++) sim.apply({ ...cmds[ran]!, seq: ran + 1 }); };
  /** One command of the page's (a frame of a tick's length runs one, or none at a rounding). */
  const page = (input: WalkInput): void => {
    wish = input;
    const n = cmds.length;
    for (let i = 0; i < 3 && cmds.length === n; i++) walk.frame(TICK);
    expect(cmds.length).toBe(n + 1);
    const a = pt.ladderAskState();
    if (a.state === 1) walk.climbGranted(a.ladder, a.seq);
  };
  const both = (input: WalkInput): void => { page(input); room(); };
  const until = (input: WalkInput, done: () => boolean, max = 600): void => {
    for (let i = 0; i < max && !done(); i++) both(input);
    expect(done(), pt.state().kind).toBe(true);
  };
  return { walk, pw, pt, rw, rt, cmds, page, room, both, until };
}
type Rig = ReturnType<typeof rig>;
const same = (r: Rig): void => {
  for (const k of ['x', 'y', 'z'] as const) expect(r.pw.state[k], `the page's ${k} against the room's`).toBeCloseTo(r.rw.state[k], 3);
};

function onTheMount(from: 'foot' | 'deck'): Rig {
  const r = from === 'foot' ? rig([0, 0, 20], 0) : rig([0, 40, -20], 180);
  r.until(FORWARD, () => r.pt.climbPrompt()?.kind === 'ladder');
  r.walk.action();
  r.until(STILL, () => r.pt.state().kind === (from === 'foot' ? 'ladderMount' : 'ladderMountTop'));
  return r;
}
function onTheRungs(): Rig {
  const r = onTheMount('foot');
  r.until(STILL, () => r.pt.state().kind === 'ladder');
  return r;
}
/** Where the climber is when the room's blast reaches him: the page and the room's mover on one command, the move, its lift. */
const PLACES: [string, string, () => Rig][] = [
  ['on the rungs, 7 up', 'ladder', () => { const r = onTheRungs(); for (let i = 0; i < 30; i++) r.both(FORWARD); return r; }],
  ['at the lowest point of the rungs', 'ladder', () => { const r = onTheRungs(); for (let i = 0; i < 13; i++) r.both(BACK); expect(r.pw.state.y).toBeLessThan(-3); return r; }],
  ['in the mount from the foot', 'ladderMount', () => { const r = onTheMount('foot'); r.until(STILL, () => r.pt.rungsUp() > 2, 200); return r; }],
  ['in the mount from the top', 'ladderMountTop', () => { const r = onTheMount('deck'); r.until(STILL, () => r.pt.rungsUp() > 2, 200); return r; }],
  ['in "Ladder -> slide"', 'ladderSlide', () => { const r = onTheRungs(); r.walk.action(); r.both(STILL); for (let i = 0; i < 4; i++) r.both(STILL); return r; }],
  ['in the climb off', 'ladderOffTop', () => { const r = onTheRungs(); r.until(FORWARD, () => r.pt.state().kind === 'ladderOffTop'); return r; }],
];
const KNOCK: Knock = { velocity: [4, 20, 15], fall: 'fallForward' };

for (const [where, kind, make] of PLACES) {
  describe(`HS-077: a blast ${where}, heard ${LEAD} commands late`, () => {
    /** The room's blast after the command both stand on; the page runs on and hears it. */
    function blast(death: boolean): { r: Rig; lift: number } {
      const r = make();
      same(r);
      expect([r.pt.state().kind, r.rt.state().kind]).toEqual([kind, kind]);
      const after = r.cmds.length, y = r.rw.state.y, lift = r.rt.rungsUp();
      expect(lift).toBeGreaterThan(1);
      expect(applyKnock(r.rw, r.rt, KNOCK)).toBe(true);            // `Room.layKnock`
      expect(r.rw.state.y).toBeCloseTo(y + lift, 6);
      if (death) { releaseMove(r.rw, r.rt); r.rw.dead = true; }    // `Room.kill`
      expect(r.rw.state.y).toBeCloseTo(y + lift, 6);
      for (let i = 0; i < LEAD; i++) r.page(STILL);
      let heard = -1;
      expect(r.walk.knock(KNOCK, after, (n) => { heard = n; })).toBe(true);
      expect(heard, 'laid by a re-run').toBe(after);
      if (death) { r.walk.setLocked(true); r.walk.setDead(true); }
      r.room();
      return { r, lift };
    }

    it('a knock: the page at the room\'s feet, then and to the ground', () => {
      const { r } = blast(false);
      expect(r.pw.airborne).toBe(r.rw.airborne);
      same(r);
      for (let i = 0; i < 40; i++) { r.both(STILL); same(r); }
    });

    it('a blast death: the page at the room\'s feet, lifted once', () => {
      const { r } = blast(true);
      same(r);
      expect(r.pt.state().kind).toBe('none');
    });

    it('a re-run with no knock lays the kept feet as they were', () => {
      const r = make(), y = r.pw.state.y, after = r.cmds.length;
      for (let i = 0; i < LEAD; i++) r.page(STILL);
      let laid = NaN;
      expect(r.walk['rerunFrom'](after, (w) => { laid = w.state.y; }, null, undefined, 'redone', { relog: true })).toBe(true);
      expect(laid).toBeCloseTo(y, 6);
    });
  });
}

it('HS-077: a second knock, on a command the first one\'s re-run ran in the air, is not lifted again', () => {
  const r = PLACES[0]![2](), after = r.cmds.length, y = r.rw.state.y;
  expect(applyKnock(r.rw, r.rt, KNOCK)).toBe(true);
  expect(r.rw.state.y).toBeCloseTo(y + UNDER, 1);
  for (let i = 0; i < LEAD; i++) r.page(STILL);
  expect(r.walk.knock(KNOCK, after)).toBe(true);
  r.room(after + 3);
  expect(applyKnock(r.rw, r.rt, KNOCK)).toBe(true);
  expect(r.walk.knock(KNOCK, after + 3)).toBe(true);
  r.room();
  same(r);
});
