import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type WalkInput } from '../src/walk';
import { applyKnock, releaseMove } from '../src/net/blast';
import { Traversal } from '../src/traversal';

/**
 * HS-077 (research 86 s2.11, "The ways off the rungs"; simulation track; reading, pending review): every way off a ladder
 * low on it, on a synthetic hull (no game data, the fallback clips). The port's feet hang 4.093 under the original's body
 * on the rungs, so they are 0.28 under the floor at the foot mount's end and about 3 under it just before the step off. A
 * body let go there leaves from the original's body and ends on the floor it climbed from, a lower floor close by or not.
 */

const BACK: WalkInput = { forward: -1, right: 0, boost: false };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
/** The original's body over the port's feet on the rungs: the roots, 15.58 and 11.487. */
const UNDER = 15.58 - 11.487;

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);

/** `ladderHead.test.ts`'s hull: the floor at 0, a wall 40 high at z 0, the deck behind it; `lower`: a second floor under the first. */
function hull(lower: number | null) {
  const polys = [
    floor(-100, 0, 100, 100, 0), floor(-100, -100, 100, 0, 40),
    quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    ...(lower === null ? [] : [floor(-100, 0, 100, 100, lower)]),
  ];
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return { grid: buildGrid(params, [], [], polys, owners), polys };
}

interface Climber { w: Walker; t: Traversal }
type Where = 'the mount\'s end' | 'the lowest point';
const kind = (c: Climber): string => c.t.state().kind;

/** On the rungs, mounted from the foot: where the mount ends, or climbed down to the last tick before the step off. */
function onRungs(where: Where, lower: number | null): Climber {
  const { grid, polys } = hull(lower);
  const c: Climber = { w: new Walker(grid), t: new Traversal(grid, polys) };
  c.w.driver = c.t;
  c.w.place(0, 10, 20); c.w.state.yaw = 0;
  for (let i = 0; i < 400 && c.t.climbPrompt()?.kind !== 'ladder'; i++) c.w.tick(FORWARD);
  c.t.action(); c.w.tick(FORWARD);
  for (let i = 0; i < 400 && kind(c) !== 'ladder'; i++) c.w.tick(STILL);
  if (where === 'the lowest point') for (let i = 0; i < 13; i++) c.w.tick(BACK);
  expect(kind(c)).toBe('ladder');
  if (where === 'the lowest point') { expect(c.w.state.y).toBeLessThan(-3); expect(c.w.state.y).toBeGreaterThan(-3.33); }
  else expect(c.w.state.y).toBeCloseTo(-0.28, 6);
  return c;
}
/** Runs the body to rest: on the floor climbed from, off the ladder, never under that floor on the way. */
function endsOnTheFloor(c: Climber, input: WalkInput = STILL): void {
  let lowest = c.w.state.y;
  for (let i = 0; i < 600; i++) { c.w.tick(i < 60 ? input : STILL); lowest = Math.min(lowest, c.w.state.y); }
  expect(kind(c)).toBe('none');
  expect(c.w.airborne).toBe(false);
  expect(c.w.state.y).toBeCloseTo(0, 6);
  expect(lowest).toBeGreaterThan(-1e-6);
}
const hips = (c: Climber): number => c.w.state.y + c.t.pose()!.rootY!;

for (const where of ['the mount\'s end', 'the lowest point'] as const) for (const lower of [null, -4, -30]) {
  describe(`HS-077: off the rungs at ${where}, ${lower === null ? 'one floor' : `another floor at ${lower}`}`, () => {
    it('a knock: from the original\'s body, onto the floor', () => {
      const c = onRungs(where, lower), y = c.w.state.y;
      expect(applyKnock(c.w, c.t, { velocity: [4, 20, 15], fall: 'fallForward' })).toBe(true);
      expect(c.w.state.y).toBeCloseTo(y + UNDER, 4);
      endsOnTheFloor(c);
    });

    it('a death, the room\'s release and the page\'s: the same height, onto the floor', () => {
      const room = onRungs(where, lower), page = onRungs(where, lower), y = room.w.state.y;
      expect(releaseMove(room.w, room.t)).toBe(true);              // `Room.kill`
      page.t.reset(page.w); page.w.setAirborne(true);              // `WalkMode.setDead`
      for (const c of [room, page]) {
        c.w.dead = true;
        expect(c.w.state.y).toBeCloseTo(y + UNDER, 4);
        expect(c.w.state.y).toBeGreaterThan(0.7);                  // over the floor: a drop from here finds it
        endsOnTheFloor(c);
      }
    });

    it('the slide: the hips kept through "Ladder -> slide", onto the floor', () => {
      const c = onRungs(where, lower), y = c.w.state.y;
      c.t.action(); c.w.tick(STILL);
      expect(kind(c)).toBe('ladderSlide');
      let last = c.w.state.y, at = hips(c);
      for (let i = 0; i < 60 && c.t.pose()!.clip === 'seal_ladder2slide'; i++) { last = c.w.state.y; at = hips(c); c.w.tick(STILL); }
      expect(last).toBeGreaterThan(y);
      expect(last).toBeLessThanOrEqual(y + UNDER + 1e-4);
      expect(Math.abs(at - (y + 15.58))).toBeLessThan(0.5);
      for (let i = 0; i < 600 && kind(c) !== 'none'; i++) c.w.tick(STILL);
      endsOnTheFloor(c);
    });

    it('a death inside "Ladder -> slide": over the floor at every tick of it', () => {
      for (const n of [1, 10, 20, 29]) {
        const c = onRungs(where, lower);
        c.t.action();
        for (let i = 0; i < n; i++) c.w.tick(STILL);
        expect(kind(c), `tick ${n}`).toBe('ladderSlide');
        releaseMove(c.w, c.t); c.w.dead = true;
        expect(c.w.state.y, `tick ${n}`).toBeGreaterThan(0);
        endsOnTheFloor(c);
      }
    });

    it('saved and laid back, then handed back: still on the rungs at that height, and the step off on the floor', () => {
      const c = onRungs(where, lower), y = c.w.state.y;
      const body = c.w.saveState(), kept = c.t.keep();
      for (let i = 0; i < 30; i++) c.w.tick(FORWARD);
      c.t.reset();                                                  // `WalkMode.rerunFrom`'s order
      c.w.restoreState(body); c.t.restore(kept);
      c.w.handBack();
      expect([kind(c), c.w.state.y]).toEqual(['ladder', y]);
      for (let i = 0; i < 30 && kind(c) === 'ladder'; i++) c.w.tick(BACK);
      expect(kind(c)).toBe('ladderOffBottom');
      expect(c.w.state.y).toBe(0);
      endsOnTheFloor(c);
    });

    it('a placing (a spawn, a teleport): on the floor there', () => {
      const c = onRungs(where, lower);
      c.t.reset(c.w);
      expect(c.w.place(0, 11.48, 60)).toBe(true);
      expect(c.w.state.y).toBe(0);
      endsOnTheFloor(c);
    });
  });
}

/** In a clip-driven ladder move `n` ticks after it began (`ladderMount` from the foot, `ladderMountTop` from the deck, `ladderOffTop` at the head). */
function inMove(move: 'ladderMount' | 'ladderMountTop' | 'ladderOffTop', n: number): Climber {
  const { grid, polys } = hull(null);
  const c: Climber = { w: new Walker(grid), t: new Traversal(grid, polys) };
  c.w.driver = c.t;
  if (move === 'ladderMountTop') { c.w.place(0, 60, -20); c.w.state.yaw = 180; } else { c.w.place(0, 10, 20); c.w.state.yaw = 0; }
  for (let i = 0; i < 400 && c.t.climbPrompt()?.kind !== 'ladder'; i++) c.w.tick(FORWARD);
  c.t.action(); c.w.tick(FORWARD);
  for (let i = 0; i < 1000 && kind(c) !== move; i++) c.w.tick(move === 'ladderOffTop' ? FORWARD : STILL);
  expect(kind(c)).toBe(move);
  for (let i = 0; i < n; i++) c.w.tick(STILL);
  return c;
}
/** The ticks `move` runs for, from the one it began on. */
function lengthOf(move: Parameters<typeof inMove>[0]): number {
  const c = inMove(move, 0);
  let n = 0;
  while (kind(c) === move && n < 1000) { c.w.tick(STILL); n++; }
  return n;
}

describe("HS-077: a body let go inside the mounts and the climb off leaves from the original's body too", () => {
  for (const [move, full] of [['ladderMount', 'end'], ['ladderMountTop', 'end'], ['ladderOffTop', 'start']] as const) {
    it(`${move}: the hips less 11.487 at every tick, the whole 4.093 at its ${full}`, () => {
      const long = lengthOf(move);
      expect(long).toBeGreaterThan(20);
      for (const n of [0, Math.floor(long / 2), long - 1]) {
        const feet = inMove(move, n).w.state.y, up = Math.max(0, hips(inMove(move, n)) - feet - 11.487);
        if (n === (full === 'end' ? long - 1 : 0)) expect(up, `tick ${n}`).toBeGreaterThan(3.5);
        if (n === (full === 'end' ? 0 : long - 1)) expect(up, `tick ${n}`).toBeLessThan(1);
        const death = inMove(move, n), page = inMove(move, n), knock = inMove(move, n);
        releaseMove(death.w, death.t);
        page.t.reset(page.w);
        applyKnock(knock.w, knock.t, { velocity: [4, 20, 15], fall: 'fallForward' });
        for (const c of [death, page, knock]) expect(c.w.state.y, `tick ${n}`).toBeCloseTo(feet + up, 6);
      }
    });
  }

  it('the action held into the head\'s mount: straight into the slide, the hips where the mount had them', () => {
    const c = inMove('ladderMountTop', 0);
    c.t.holdAction(true);
    let at = hips(c), feet = c.w.state.y;
    for (let i = 0; i < 400 && kind(c) === 'ladderMountTop'; i++) { at = hips(c); feet = c.w.state.y; c.w.tick(STILL); }
    expect(kind(c)).toBe('ladderSlide');
    expect(c.t.pose()!.clip).toBe('seal_ladderslide');              // no "Ladder -> slide" between
    expect(Math.abs(hips(c) - at)).toBeLessThan(1);
    expect(c.w.state.y - feet).toBeGreaterThan(1.5);                // the feet up to the original's body
  });
});
