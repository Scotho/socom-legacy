// @vitest-environment jsdom
// BODY-SHADE (LATER 2413; research 200 section 9, BODY_SHADE_TICK_ORDER_READING; reading, pending review): the page's own
// body takes one write a LOGIC tick -- the original's actor tick, once a 30 Hz game frame, two or three of the port's
// 60 Hz steps -- at the feet the tick's move starts from, whatever the picture's rate. The real walk, mover and Play.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Group, PerspectiveCamera } from 'three';
import { AiBodyShade, GAME_FRAME_DT, locateAiCell, type AiMaps, type AiSubMap, type WorldPoly } from '@s2u/scene';
import type { BodyView } from '../src/bodyView';
import { FlyCamera } from '../src/camera';
import { packGround, TICK, throttleFrameEnds, type GroundData } from '../src/mover';
import { Play, type ViewedWalk } from '../src/play';
import { WalkMode } from '../src/walk';

const floor: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200]),
};
const GROUND: GroundData = packGround(
  { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, [floor],
  [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }],
);
/** Cells of 10 over the floor from z `z0` on, the shade 0..3 changing every cell along z: a walk along z rides ramps all the way. */
function bandedMaps(z0 = -200): AiMaps {
  const n = 40, rows = (200 - z0) / 10, words = new Uint32Array(n * rows);
  for (let z = 0; z < rows; z++) for (let x = 0; x < n; x++) words[z * n + x] = (0x80000001 | ((z % 4) << 22)) >>> 0;
  const sub = { index: 0, name: 't', id: 0, flags: 0, min: [-200, 0, z0], max: [200, 1024, 200], cellsX: n, cellsZ: rows, cellSize: [10, 10], param: 0.5, stamp: 0,
    rows: Array.from({ length: rows }, (_, z) => ({ x0: 0, x1: n, first: z * n })), cells: words, cellsB: new Uint32Array(n * rows),
    points: [], markers: [], links: [], zones: [], spawns: [], lines: [] } as unknown as AiSubMap;
  return { version: 2, maps: [sub], links: { words: 0, records: 0 }, spawns: [] };
}
const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};

type Feet = [number, number, number];
/**
 * A walk holding the stick forward and its Play over a stand-in body, wired as the pages wire them (`Play.followTicks`
 * where the two are made; `wired` false: never, the fallback in `Play.frame`) and drawn nothing yet: every step told, the
 * logic ticks among them, the scales put on the body.
 */
function rig(maps = bandedMaps(), wired = true) {
  const fly = new FlyCamera(canvas());
  fly.groundWish = () => ({ forward: 1, right: 0, boost: false });
  const walk = new WalkMode(fly, () => undefined), play = new Play();
  const steps: { feet: Feet; starts: boolean }[] = [], ticks: Feet[] = [], shades: number[] = [];
  const tell = walk.setLogicTick.bind(walk);
  walk.setLogicTick = (on) => tell(on && ((feet, starts) => {
    const at: Feet = [feet[0], feet[1], feet[2]];
    steps.push({ feet: at, starts });
    if (starts) ticks.push(at);
    on(feet, starts);
  }));
  if (wired) play.followTicks(walk);
  walk.setGround(GROUND, null);
  const view = {
    group: new Group(), setVisible(on: boolean) { this.group.visible = on; }, place: () => undefined,
    setPose: () => undefined, setGearVisible: () => false, addProp: () => new Group(), setShade: (s: number) => { shades.push(s); },
  };
  const camera = new PerspectiveCamera();
  play.setBody(view as unknown as BodyView, null);
  play.setShadeMap(maps);
  expect(walk.respawn([0, 0, 150], 0)).toBe(true);
  shades.length = 0;
  const frame = (dt: number): void => { walk.frame(dt); play.frame(dt, walk, camera, dt); };
  return { walk, play, maps, steps, ticks, shades, frame };
}
/** The scales the feet give in order, one body's term over them. */
function scalesOf(maps: AiMaps, feet: readonly Feet[]): number[] {
  const term = new AiBodyShade();
  return feet.map((at) => term.update(maps, locateAiCell(maps, at), at, true));
}

/** The writes a rig's logic ticks made: all it put on the body but one before them -- the spawn's full light, told at once,
 * or, where the picture is drawn before the first step, the body's first write at the place it was put. */
const writes = (r: ReturnType<typeof rig>): number[] => {
  const before = r.shades.length - r.ticks.length;
  expect(before, 'one write a logic tick, none more').toBe(1);
  return r.shades.slice(before);
};

describe('BODY-SHADE: the own body, once a logic tick at the feet before its move', () => {
  it('startup: the very first drawn frame runs two steps, and the first write is at the place the body was put, before either', () => {
    const r = rig(), placed = r.walk.feet()!;
    r.frame(2 * TICK);
    expect(r.steps).toHaveLength(2);
    expect(r.steps[0]).toEqual({ feet: placed, starts: true });
    expect(writes(r)).toEqual(scalesOf(r.maps, r.ticks));
    expect(writes(r)[0]).toBe(scalesOf(r.maps, [placed])[0]);
    expect(r.play.shadeScale()).toBeLessThan(1);
  });
  it('a walk the page never wired is heard from its first drawn frame on', () => {
    const r = rig(bandedMaps(), false);
    r.frame(2 * TICK);
    expect(r.steps).toHaveLength(0);
    expect(r.shades).toEqual(scalesOf(r.maps, [r.walk.snapshot()!.feet]));    // the first snapshot's own feet: between the last two ticks, not the mover's
    r.frame(2 * TICK);
    expect(r.steps).toHaveLength(2);
  });
  it('the same walk at 30, 60 and 144 frames a second gives the same byte on every logic tick', () => {
    const runs = [30, 60, 144].map((rate) => {
      const r = rig();
      for (let i = 0; i < rate * 1.5; i++) r.frame(1 / rate);
      return r;
    });
    const n = Math.min(...runs.map((r) => r.ticks.length));
    expect(n, 'about 45 game frames in 1.5 s').toBeGreaterThanOrEqual(43);
    for (const r of runs) {
      expect(Math.abs(r.ticks.length - 1.5 / GAME_FRAME_DT), 'once a game frame, not once a 60 Hz step').toBeLessThanOrEqual(1.5);
      expect(writes(r)).toEqual(scalesOf(r.maps, r.ticks));
      expect(r.ticks.slice(0, n)).toEqual(runs[0]!.ticks.slice(0, n));
      expect(writes(r).slice(0, n)).toEqual(writes(runs[0]!).slice(0, n));
    }
    expect(new Set(runs[0]!.shades).size, 'the walk crossed ramps').toBeGreaterThan(5);
  });
  it('a frame with no step changes nothing; one with several ends on the last logic tick\'s feet, before its move', () => {
    const r = rig();
    for (let i = 0; i < 30; i++) r.frame(TICK);
    r.frame(0); r.frame(0);
    const told = r.ticks.length, put = r.shades.length;
    r.frame(0);
    expect([r.ticks.length, r.shades.length]).toEqual([told, put]);
    r.frame(12 * TICK);                                             // twelve steps at once: five to seven game frames
    expect(r.ticks.length - told).toBeGreaterThanOrEqual(5);
    expect(r.play.shadeScale()).toBe(scalesOf(r.maps, r.ticks).at(-1));
    const last = r.ticks.at(-1)!, now = r.walk.feet()!;
    expect(Math.hypot(now[0] - last[0], now[2] - last[2]), 'the last tick has moved the body on since').toBeGreaterThan(0);
  });
  it('the logic ticks are the mover\'s own game frames: the step after one that ends a frame, two or three apart', () => {
    const r = rig(), steps: number[] = [];
    for (let i = 1; i <= 120; i++) { const was = r.ticks.length; r.frame(TICK); if (r.ticks.length !== was) steps.push(i); }
    const gaps = steps.slice(1).map((s, i) => s - steps[i]!);
    expect(gaps.every((g) => g === 2 || g === 3)).toBe(true);
    const frames = Array.from({ length: 120 }, (_, i) => i).filter((i) => throttleFrameEnds(i)).length;
    expect(Math.abs(steps.length - frames)).toBeLessThanOrEqual(1);
  });
  it('under the round screens no actor is ticked: nothing is written', () => {
    const r = rig();
    for (let i = 0; i < 10; i++) r.frame(TICK);
    const told = r.ticks.length, put = r.shades.length;
    r.walk.setRoundHold(() => true);
    for (let i = 0; i < 20; i++) r.frame(TICK);
    expect([r.ticks.length, r.shades.length]).toEqual([told, put]);
  });
  it('in the air: a jump across the ramps keeps one write a game frame, at the feet before each move', () => {
    const r = rig();
    for (let i = 0; i < 40; i++) r.frame(TICK);                   // at a run, past the landing's lock
    expect(r.walk.jump()).toBe(true);
    const from = r.steps.length;
    let flown = 0, rose = 0;
    for (let i = 0; i < 40; i++) {
      r.frame(TICK);
      if (!r.walk.snapshot()!.airborne) continue;
      flown++;
      rose = Math.max(rose, r.walk.feet()![1]);
    }
    expect(flown, 'off the ground for several game frames').toBeGreaterThan(8);
    expect(rose).toBeGreaterThan(0);
    const starts = r.steps.slice(from).flatMap((s, i) => (s.starts ? [i] : [])), gaps = starts.slice(1).map((s, i) => s - starts[i]!);
    expect(r.steps.length - from, 'every step is told, in the air too').toBe(40);
    expect(gaps.every((g) => g === 2 || g === 3)).toBe(true);
    expect(writes(r)).toEqual(scalesOf(r.maps, r.ticks));
  });
  it('on a ladder (a stand-in for the traversal, holding the mover as its ladder does): the same count', () => {
    const r = rig();
    for (let i = 0; i < 20; i++) r.frame(TICK);
    const hold = {
      tick: (w: { state: { y: number; vx: number; vz: number } }) => { w.state.y += 0.25; w.state.vx = 0; w.state.vz = 0; return true; }, owns: () => true, busy: () => true,
      pose: () => null, rootY: () => null, yaw: () => null, peek: () => 0, peeking: () => 0, action: () => undefined, lean: () => undefined,
      reset: () => undefined, jump: () => false, dive: () => false, stanceButton: () => false,
    };
    r.walk.useTraversal(() => hold as never);
    const from = r.steps.length, y = r.walk.feet()![1];
    for (let i = 0; i < 40; i++) r.frame(TICK);
    expect(r.walk.feet()![1], 'the stand-in did hold the mover').toBeCloseTo(y + 10, 6);
    const starts = r.steps.slice(from).flatMap((s, i) => (s.starts ? [i] : [])), gaps = starts.slice(1).map((s, i) => s - starts[i]!);
    expect(starts.length).toBeGreaterThanOrEqual(19);
    expect(gaps.every((g) => g === 2 || g === 3)).toBe(true);
    expect(writes(r)).toEqual(scalesOf(r.maps, r.ticks));
  });
  it('a respawn: the next step writes at the new place before its move, with no cell of the old one where the search fails', () => {
    const r = rig(bandedMaps(100));                                  // cells from z 100 on alone
    for (let i = 0; i < 3; i++) r.frame(TICK);
    expect(r.play.shadeScale(), 'in the shade first').toBeLessThan(1);
    expect(r.walk.respawn([0, 0, 120], 0)).toBe(true);
    const placed = r.walk.feet()!, from = r.steps.length;
    r.frame(2 * TICK);
    const told = r.steps.slice(from).filter((s, i) => s.starts || i === 0).map((s) => s.feet);
    expect(told[0], 'on the first step, whatever its place in the game frame').toEqual(placed);
    expect(r.play.shadeScale()).toBe(scalesOf(r.maps, told).at(-1));
    expect(r.walk.respawn([0, 0, -100], 0)).toBe(true);              // off every cell
    r.frame(2 * TICK);
    expect(r.play.shadeScale()).toBe(1);
  });
  it('the walk left for the fly camera: nothing written, and its term over, so nothing of the old place is kept', () => {
    const r = rig(bandedMaps(100));
    for (let i = 0; i < 3; i++) r.frame(TICK);
    expect(r.play.shadeScale()).toBeLessThan(1);
    const put = r.shades.length;
    r.walk.setMode('fly');
    for (let i = 0; i < 5; i++) r.frame(TICK);
    expect(r.shades.length, 'the body the fly camera may show keeps its light').toBe(put);
    expect(r.play.shadeScale(), 'its term is over').toBe(1);
  });
});

describe('BODY-SHADE: a body walked here and the same body drawn from a view', () => {
  /** The own walk, a step a frame: its feet at each whole tick, its byte after each step, a snapshot to draw a view from. */
  function own(steps: number) {
    const r = rig(), byte = new Map<number, number>();
    while (r.steps.length <= steps) { r.frame(TICK); byte.set(r.steps.length, r.play.shadeScale()); }
    return { r, byte, at: (t: number): Feet => {
      const k = Math.min(Math.floor(t + 1e-6), steps), a = r.steps[k]!.feet, b = r.steps[Math.min(k + 1, steps)]!.feet, f = Math.max(0, t - k);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    } };
  }
  const STEPS = 90;
  for (const [what, from, every, places] of [
    ['every whole tick and half, the places asked', 0, 0.5, true],
    ['every whole tick and half, a source with no places', 0, 0.5, false],
    ['the halves alone, the places asked', 0.5, 1, true],
    ['one picture in seven ticks, the places asked', 0, 7, true],
  ] as const) {
    it(`the same byte at the same tick: ${what}`, () => {
      const o = own(STEPS), play = new Play(), camera = new PerspectiveCamera(), snap = o.r.walk.snapshot()!;
      const view = { group: new Group(), setVisible: () => undefined, place: () => undefined, setPose: () => undefined,
        setGearVisible: () => false, addProp: () => new Group(), setShade: () => undefined };
      play.setBody(view as unknown as BodyView, null);
      play.setShadeMap(o.r.maps);
      let tick = 0;
      const walk: ViewedWalk = { drawnTick: () => tick, placeAt: (t) => (places ? o.at(t) : null) };
      const drawn = { ...walk, snapshot: () => ({ ...snap, feet: o.at(tick) }), view: () => 'third' as const };
      const got: number[] = [], want: number[] = [];
      for (tick = from; tick < STEPS; tick += every) {
        play.frame(every * TICK, drawn as never, camera, every * TICK);
        const told = o.byte.get(Math.floor(tick));
        if (tick < 4 || told === undefined) continue;               // the two terms' first writes: one at the place put, one drawn
        got.push(play.shadeScale()); want.push(told);
      }
      expect(got.length).toBeGreaterThan(10);
      expect(new Set(want).size, 'the walk crossed ramps').toBeGreaterThan(5);
      got.forEach((s, i) => expect(s, `picture ${i}`).toBeCloseTo(want[i]!, 6));
    });
  }
});

describe('BODY-SHADE: the pages wire their walk to their play where the two are made (held by text: no page is mounted here)', () => {
  const src = (f: string): string => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src', f), 'utf8');
  for (const f of ['main.ts', 'matchMount.ts', 'forge/page.ts']) {
    it(f, () => {
      const text = src(f), made = text.indexOf('const play = new Play();'), walk = text.search(/const walk = new WalkMode\(/);
      expect(walk).toBeGreaterThan(-1);
      expect(made).toBeGreaterThan(walk);
      expect(text.slice(made)).toMatch(/^const play = new Play\(\);\s*play\.followTicks\(walk\);/);
    });
  }
  it('a walk started again in the Forge keeps nothing of the last place', () => {
    expect(src('forge/page.ts')).toMatch(/walkGround = c\.ground;\s*play\.unseen\(\);/);
  });
});
