import { describe, expect, it } from 'vitest';
import { buildGrid, findLadders, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type WalkInput } from '../src/walk';
import { footStepOffset } from '../src/climb';
import { Traversal } from '../src/traversal';

/**
 * HS-077 (research 86 s2.11; LATER 2424; simulation track; reading, pending review): the climb-off at a ladder's head and
 * the heights the two mounts end at, on synthetic hulls (no game data, the fallback clips).
 *
 * The port's feet on a ladder (`state.y`) are the hips less 15.58; the original's body (`+0x20`) is the hips less 11.487,
 * so 4.093 higher. Every number here is the original's, less that:
 * - the head ray: body + 11.487 + (8.824 - 1) = feet + 23.404, every tick with the stick at 0.03 or more, before the foot
 *   test and the climb; one-sided, the nearest polygon alone (r0004 `FUN_00556050` D4:L456832-456837, `FUN_005b6f60`
 *   D4:L508789-508813, `FUN_005b6d60` D4:L508693-508783, `FUN_002ef7a0` D4:L195322-195328);
 * - the foot mount's end: the standing height at the rungs + 15.3 - 11.487 (`FUN_0058f040` D4:L487212-487222);
 * - the step off: body < the bare floor + 1.0 (`FUN_00589840` D4:L484424);
 * - the top mount's end: the deck less 18.82 (capture BLAST-LADDER-EXIT-r0004, MP5, three runs 18.815 to 18.822).
 */

const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const BACK: WalkInput = { forward: -1, right: 0, boost: false };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };

/** The climb clip's key-0 root (`FALLBACK`), the original's root over its body, and the port's feet under that body. */
const ROOT = 15.58, BODY_ROOT = 11.487, UNDER = ROOT - BODY_ROOT;
const HEAD_UP = ROOT + 8.824 - 1;
/** A tick's climb at a full stick: 13.5 a second at 60 Hz. */
const TICK_RISE = 13.5 / 60;
const TOP = 40;
const CLEARS = TOP - HEAD_UP;                                      // 16.596: the feet from which the ray is over the span

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q', material = 25): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number, material = 25): WorldPoly =>
  quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3, 0, 'worldmodel/q', material);
/** An upright quad across x at `z`, facing +z (the climber's side). */
const facing = (x: number, y0: number, y1: number, z: number, appflags = 0, path = 'worldmodel/q'): WorldPoly =>
  quad([-x, y0, z, x, y0, z, x, y1, z, -x, y1, z], 2, appflags, path);

interface Hull { cap?: boolean; extra?: WorldPoly[]; front?: WorldPoly[] }
/** traversal.test.ts's `ladderWorld`: a wall 40 high at z 0, the deck behind it at 40, the span 0..40, the cap 40..50 wound the other way. */
function hull(o: Hull = {}): { grid: Grid; polys: WorldPoly[] } {
  const polys = [
    ...(o.front ?? [floor(-100, 0, 100, 100, 0)]),
    floor(-100, -100, 100, 0, TOP),
    facing(100, 0, TOP, 0),
    facing(3, 0, TOP, 0.2, 2, 'worldmodel/lad/ladder'),
    ...(o.cap === false ? [] : [quad([3, TOP, 0.2, -3, TOP, 0.2, -3, TOP + 10, 0.2, 3, TOP + 10, 0.2], 2, 2, 'worldmodel/lad/ladder')]),
    ...(o.extra ?? []),
  ];
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return { grid: buildGrid(params, [], [], polys, owners), polys };
}

interface Climber { w: Walker; t: Traversal }
const kind = (c: Climber): string => c.t.state().kind;
function until(c: Climber, input: WalkInput, done: () => boolean, max = 2000): number {
  for (let i = 0; i < max; i++) { if (done()) return i; c.w.tick(input); }
  throw new Error(`not reached in ${max} ticks: ${kind(c)} at ${c.w.state.y}`);
}
function press(c: Climber, input: WalkInput): void {
  until(c, input, () => c.t.climbPrompt()?.kind === 'ladder', 400);
  c.t.action(); c.w.tick(input);
}
/** Mounted from the foot, on the rungs, the mount's end tick just run. */
function atFoot(o: Hull = {}): Climber {
  const { grid, polys } = hull(o);
  const c: Climber = { w: new Walker(grid), t: new Traversal(grid, polys) };
  c.w.driver = c.t;
  c.w.place(0, 10, 20); c.w.state.yaw = 0;
  press(c, FORWARD);
  until(c, STILL, () => kind(c) === 'ladder', 400);
  return c;
}
/** Mounted from the deck, on the rungs, the mount's end tick just run. */
function atHead(o: Hull = {}): Climber {
  const { grid, polys } = hull(o);
  const c: Climber = { w: new Walker(grid), t: new Traversal(grid, polys) };
  c.w.driver = c.t;
  c.w.place(0, 60, -20); c.w.state.yaw = 180;
  press(c, FORWARD);
  until(c, STILL, () => kind(c) === 'ladder', 400);
  return c;
}
const hips = (c: Climber): number => c.w.state.y + c.t.pose()!.rootY!;
/** Climbs at `stick` to the climb-off; the last rung tick's height and phase, and the climb-off's first height. */
function toOff(c: Climber, stick = 1): { last: number; phase: number; first: number } {
  let last = NaN, phase = NaN;
  until(c, { ...STILL, forward: stick }, () => {
    if (kind(c) !== 'ladder') return true;
    last = c.w.state.y; phase = c.t.state().key / 16;
    return false;
  }, 4000);
  expect(kind(c)).toBe('ladderOffTop');
  return { last, phase, first: c.w.state.y };
}

describe('HS-077: the head test, every tick of the climb', () => {
  it('starts the climb off on the first tick with the ray over the span, mid-cycle, from the height it cleared at', () => {
    const c = atFoot();
    const { last, phase, first } = toOff(c);
    expect(last).toBeGreaterThan(CLEARS);
    expect(last).toBeLessThanOrEqual(CLEARS + TICK_RISE + 1e-6);
    expect(first).toBe(last);                                       // no snap, no climb on the clearing tick
    expect(phase).toBeGreaterThan(0.68);
    expect(phase).toBeLessThan(0.72);                               // the captures' 0.70 to 0.73 on their own ladders
    c.w.tick(FORWARD);
    expect(c.w.state.y - first).toBeGreaterThanOrEqual(0);
    expect(c.w.state.y - first).toBeLessThan(1);                    // and none on the next
    until(c, FORWARD, () => kind(c) === 'none', 400);
    expect(c.w.state.y).toBeCloseTo(TOP, 6);
    expect(c.w.airborne).toBe(false);
  });

  it('meets the span alone: the same without the cap, whose face is turned from the climber', () => {
    const { last } = toOff(atFoot({ cap: false }));
    expect(last).toBeGreaterThan(CLEARS);
    expect(last).toBeLessThanOrEqual(CLEARS + TICK_RISE + 1e-6);
    expect(toOff(atFoot()).last).toBe(last);
  });

  it('is clear at a nearer polygon that is no ladder', () => {
    const { last } = toOff(atFoot({ extra: [facing(3, 30, TOP, 3)] }));
    expect(last).toBeGreaterThan(30 - HEAD_UP);
    expect(last).toBeLessThanOrEqual(30 - HEAD_UP + TICK_RISE + 1e-6);
  });

  it('passes through a pass-through face (surface bit 18) before the rungs, as the original\'s query does: the span behind it still blocks', () => {
    // r0004 `FUN_002ef7a0` D4:L195336-195340: a movement query takes only surfaces with bit 1 set and bit 18 clear.
    const { last } = toOff(atFoot({ extra: [{ ...facing(3, 25, TOP, 3), cameratype: 1 }] }));
    expect(last).toBeGreaterThan(CLEARS);
    expect(last).toBeLessThanOrEqual(CLEARS + TICK_RISE + 1e-6);
    const none = toOff(atFoot({ extra: [{ ...facing(3, 25, TOP, 3), ditype: 1 }] }));   // no bit 1: no wall either
    expect(none.last).toBe(last);
  });

  it('is asked at a stick of 0.03 and not under it, nor at rest', () => {
    for (const [stick, off] of [[0.03, true], [0.029, false], [0, false], [-1, false]] as const) {
      const c = atFoot();
      c.w.state.y = CLEARS + 1;
      c.w.tick({ ...STILL, forward: stick });
      expect(kind(c), `stick ${stick}`).toBe(off ? 'ladderOffTop' : 'ladder');
    }
  });

  it('a half stick starts the climb off at the same height', () => {
    const { last } = toOff(atFoot(), 0.5);
    expect(last).toBeGreaterThan(CLEARS);
    expect(last).toBeLessThanOrEqual(CLEARS + TICK_RISE / 2 + 1e-6);
  });
});

describe('HS-077: where the mount from the foot ends, and the step off', () => {
  it('ends at the standing height less 0.28, the hips 15.3 over the floor, phase 0', () => {
    const c = atFoot();
    expect(c.w.state.y).toBeCloseTo(15.3 - ROOT, 6);
    expect(hips(c)).toBeCloseTo(15.3, 6);
    expect(c.t.state().key).toBe(0);
  });

  it('measures from the floor at the rungs, not from the press', () => {
    const c = atFoot({ front: [floor(-100, 10, 100, 100, 0), floor(-100, 0, 100, 10, 0.5)] });
    expect(c.w.state.y).toBeCloseTo(0.5 + 15.3 - ROOT, 6);
  });

  it("takes the rungs' floor with its soil", () => {
    const grass = Array.from({ length: 64 }, (_, m) => m).find((m) => footStepOffset(m) === -0.8)!;
    expect(grass).toBeDefined();
    const c = atFoot({ front: [floor(-100, 10, 100, 100, 0), floor(-100, 0, 100, 10, 0, grass)] });
    expect(c.w.state.y).toBeCloseTo(-0.8 + 15.3 - ROOT, 6);
  });

  it('asks the floor again as the clip ends: a soil changed under the rungs during the mount is the end\'s', () => {
    const grass = Array.from({ length: 64 }, (_, m) => m).find((m) => footStepOffset(m) === -0.8)!;
    const { grid, polys } = hull();
    const c: Climber = { w: new Walker(grid), t: new Traversal(grid, polys) };
    c.w.driver = c.t;
    c.w.place(0, 10, 20); c.w.state.yaw = 0;
    press(c, FORWARD);
    until(c, STILL, () => kind(c) === 'ladderMount', 10);
    polys[0]!.material = grass;                                      // the front floor
    until(c, STILL, () => kind(c) === 'ladder', 400);
    expect(c.w.state.y).toBeCloseTo(-0.8 + 15.3 - ROOT, 6);
  });

  it('a stick pulled back at once climbs down 2.8 first, and steps off standing on the floor', () => {
    const c = atFoot();
    let last = c.w.state.y;
    const ticks = until(c, BACK, () => { if (kind(c) !== 'ladder') return true; last = c.w.state.y; return false; }, 100);
    expect(kind(c)).toBe('ladderOffBottom');
    expect(last).toBeLessThan(1 - UNDER);
    expect(last).toBeGreaterThanOrEqual(1 - UNDER - TICK_RISE - 1e-6);
    expect(ticks).toBe(14);                                         // 13 ticks down (0.21 s), the test on the next, before its climb
    expect(c.w.state.y).toBe(0);
    until(c, STILL, () => kind(c) === 'none', 400);
    expect(c.w.state.y).toBe(0);
  });

  it("keeps the rungs' own floor through the climb down where another lies under it", () => {
    const c = atFoot({ extra: [floor(-100, 0, 100, 100, -30)] });
    until(c, BACK, () => kind(c) !== 'ladder', 100);
    expect(kind(c)).toBe('ladderOffBottom');
    expect(c.w.state.y).toBe(0);
  });
});

describe('HS-077: where the mount from the top ends', () => {
  it("ends with the original's body 18.82 under the deck of the press", () => {
    expect(atHead().w.state.y).toBeCloseTo(TOP - 18.82 - UNDER, 6);
  });

  it('a stick pushed up at once climbs off on the first tick', () => {
    const c = atHead();
    const y = c.w.state.y;
    c.w.tick(FORWARD);
    expect(kind(c)).toBe('ladderOffTop');
    expect(c.w.state.y).toBe(y);
    until(c, FORWARD, () => kind(c) === 'none', 400);
    expect(c.w.state.y).toBeCloseTo(TOP, 6);
  });
});

describe('HS-077: a climb kept and laid back', () => {
  it('runs the same ticks again to the climb off', () => {
    const c = atFoot();
    for (let i = 0; i < 20; i++) c.w.tick(FORWARD);
    const body = c.w.saveState(), kept = c.t.keep();
    const trace = (): [string, number, number][] => {
      const out: [string, number, number][] = [];
      for (let i = 0; i < 160; i++) { c.w.tick(FORWARD); out.push([kind(c), c.w.state.y, c.t.state().key]); }
      return out;
    };
    const first = trace();
    expect(first.some(([k]) => k === 'ladderOffTop')).toBe(true);
    c.w.restoreState(body); c.t.restore(kept);
    expect(trace()).toEqual(first);
  });
});

it('the hull is one ladder, its cap over the span', () => {
  const { grid, polys } = hull();
  expect(findLadders(polys, grid).map((l) => [l.bottom, l.top, l.capTop])).toEqual([[0, TOP, TOP + 10]]);
});
