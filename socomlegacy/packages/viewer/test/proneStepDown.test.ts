import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadSimClips } from '../src/simMap';
import {
  floorContactPush, PRONE_STEP_DOWN_READING, STEEP_FLOOR_CONTACT_PRONE_READING, STEEP_FLOOR_CONTACT_READING, Walker, type WalkInput,
} from '../src/mover';

/**
 * R0004-MOVER row 2 (e) (research 391 section 9.5; simulation track, reading, pending review): THE PRONE STEP-DOWN'S
 * PUSH. A grounded body whose floor's own height is more than a margin under its feet -- prone 3.0 (r0004
 * `r0004:0x005a0850` D4:L497327-497332; r0001 the same) -- runs the walk-off probe (`r0004:0x0054f580`,
 * D4:L454758-454779): one level segment 2.5 under the feet the take still holds (the frame's start: the take reads them
 * before the post-tick loop syncs them, D4:L153159-153160), from those feet plus the frame's displacement (made 5 long
 * when its square is under 0.1) back by 1.5 of it. Its hit goes to SetFloorContact, which r0004 keeps only when the
 * face's normal's y is not over cos(`max_slope`) (`r0004:0x005b6a60`, D4:L508562). The down probe's handler clears the
 * record for every body but a PRONE one (D4:L508340-508341), and while it stands the displacement builder raises the
 * frame's displacement to the face's normal x `distance x (1 - t) x 0.7`, `distance` `max(7, abs(8 x back . n))` prone
 * (D4:L455172-455210; the push `r0004:0x0054f3a0`, D4:L454678-454740).
 *
 * Kinds of evidence, apart: the first block is a transcription unit test. The second and third run the port's mover on
 * a synthetic top, vertical face and floor and hold it against two readings of captures of the original, both r0004 on
 * PCSX2, one machine each, unscored: the rig's capture (e) (research 391 section 9.4: M51 `basillica_model/g119`, a
 * 5.0 u face, a crawl of about 0.15 u a frame, 3 trials alike) and B90 (scan B90-L392-PC3, MP6, a 7.9 u shelf, the full
 * crawl, about 0.37 u a frame; shelves 1, 2 and 6 alike; read in the atlas's feel-movement recheck, MV-B08). Each
 * tolerance is stated where it is used. The fourth holds the record's life; the fifth what must not change (these pass
 * without the build: they are the controls). No disc and no capture file is read here.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
/** The capture (e)'s crawl: about 0.15 u a game frame (4.4 u/s of the prone band's 11). */
const CRAWL: WalkInput = { forward: 0.4, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
/** The hull's GRASS (`footStepOffset`: -0.8 on it); 25 has none. */
const GRASS = 4;

function floor(minX: number, minZ: number, maxX: number, maxZ: number, y: number, material = 25): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material, ptcount: 4, cameratype: 0,
    points: Float32Array.from([minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]),
  };
}
/** A face on the plane z = 0 from the floor to `h`, leaning so its unit normal is (0, ny, -sqrt(1 - ny^2)); ny 0 is vertical. */
function faceZ(h: number, ny = 0): WorldPoly {
  const run = ny === 0 ? 0 : (h * ny) / Math.sqrt(1 - ny * ny);   // the foot this far out in -z
  return {
    modelName: 'worldmodel', path: 'worldmodel/face', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-100, 0, -run, -100, h, 0, 100, h, 0, 100, 0, -run]),
  };
}
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const ownersOf = (polys: WorldPoly[]): CollisionOwner[] => polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
const world = (polys: WorldPoly[]): Grid => buildGrid(PARAMS, [], [], polys, ownersOf(polys));
/** A top `h` over the lower floor for z >= 0, its face on z = 0 facing -z (`ny`: the face's lean); both floors of `material`. */
const ledge = (h: number, ny = 0, material = 25): Grid =>
  world([floor(-200, -200, 200, 200, 0, material), floor(-100, 0, 100, 100, h, material), faceZ(h, ny)]);

/** A body on the top `from` u short of the edge, facing -z (off the face), set in `stance` at once (no clip). */
function onTop(h: number, stance: 'stand' | 'crouch' | 'prone', from = 3, ny = 0, material = 25): Walker {
  const w = new Walker(ledge(h, ny, material));
  expect(w.place(0, h + 2, from)).toBe(true);
  w.state.yaw = 0;
  if (stance !== 'stand') w.stance = stance;
  for (let i = 0; i < 6; i++) w.tick(STILL);
  return w;
}
/**
 * As the captures were set up: standing `from` u short of the edge, facing -z, the stance asked (`changeStance`) and the
 * Stand -> Prone clip played out before any crawl -- its own root travel carries the feet toward the edge (the port's
 * 3.76 u; the capture (e) read 3.9 u, research 391 section 9.5).
 */
function goneProne(h: number, from: number): Walker {
  const w = onTop(h, 'stand', from);
  w.changeStance('prone');
  for (let i = 0; i < 240 && (w.action !== null || w.stance !== 'prone'); i++) w.tick(STILL);
  for (let i = 0; i < 6; i++) w.tick(STILL);
  expect(w.stance, 'set-up: prone').toBe('prone');
  expect(w.action, 'set-up: the transition played out').toBeNull();
  expect(w.state.z, 'set-up: still on the top, short of the edge').toBeGreaterThan(0.5);
  expect(w.state.y, 'set-up: still on the top').toBeGreaterThan(h - 0.01);
  return w;
}
/** How far the feet are past the face (z = 0), positive once off the top. */
const clear = (w: Walker): number => -w.state.z;
/** Ticks `input` until the feet stand on the lower floor; returns the ticks run, or -1. */
function toDrop(w: Walker, input: WalkInput, below = 0.01, max = 2000): number {
  for (let i = 1; i <= max; i++) { w.tick(input); if (w.state.y < below) return i; }
  return -1;
}
/** Runs whole game frames (to the next frame's first tick), `n` of them. */
function frames(w: Walker, input: WalkInput, n: number): void {
  for (let k = 0; k < n; k++) { do { w.tick(input); } while (!w.startsGameFrame()); }
}
/** Ticks to the end of the game frame under way (nothing when the last tick ended one). */
function toFrameEnd(w: Walker, input: WalkInput): void {
  while (!w.startsGameFrame()) w.tick(input);
}

describe('the floor contact\'s push and the walk-off probe, transcribed (r0004 FUN_0054f3a0, FUN_0054f580, FUN_005a0850)', () => {
  it('holds r0004\'s numbers: prone margin 3.0, the probe 2.5 under the feet, the cast back by 1.5 of the displacement, a short one made 5 long', () => {
    // D4:L497327-497329; D4:L454760; D4:L454769 (-1.5); D4:L454766 (5.0); D4:L454764 (0.1)
    expect(PRONE_STEP_DOWN_READING).toEqual({ margin: 3, lower: 2.5, scale: -1.5, still: 5, stillSquare: 0.1 });
    expect(STEEP_FLOOR_CONTACT_PRONE_READING).toEqual({ min: 7, scale: 8 });     // D4:L455190-455196
    expect(STEEP_FLOOR_CONTACT_READING.gain).toBe(0.7);                          // D4:L454718
  });

  it('pushes distance x (1 - t) x 0.7 along the face\'s normal, t the moved feet\'s place in front of its plane over the distance; nothing at t 1 or more', () => {
    const record = { x: 0, y: 2.5, z: 0, nx: 0, ny: 0, nz: -1 };  // the face on z = 0, met 2.5 under the top
    const at = (d: number, distance = 8): [number, number] | null => floorContactPush(record, [0, 0, -d], distance);
    expect(at(0.3)![1]).toBeCloseTo(-0.7 * (8 - 0.3), 12);
    expect(at(0.3)![0]).toBeCloseTo(0, 12);
    expect(at(5.65)![1]).toBeCloseTo(-0.7 * (8 - 5.65), 12);
    expect(at(8)).toBeNull();
    expect(at(9)).toBeNull();
    expect(at(-1)![1]).toBeCloseTo(-0.7 * 9, 12);                // behind the plane: t under 0, more still (no clamp, D4:L138653)
    expect(at(6.5, 7)![1]).toBeCloseTo(-0.7 * 0.5, 12);          // the least prone distance, 7
    // a leaning face: the segment's end is the moved feet less `distance` x the whole normal, its y put back to the feet's
    // (D4:L454703-454711); t is the plane's place on it, the normal's y in the numerator only (D4:L454712-454713)
    const lean = { x: 0, y: 2.5, z: 0, nx: 0, ny: 0.6, nz: -0.8 };
    const p = floorContactPush(lean, [0, 0, -2], 8)!;
    const t = (0.6 * (2.5 - 0) + -0.8 * (0 - -2)) / (-8 * 0.64);   // n . (record - moved) over n . (end - moved)
    expect(p[0]).toBeCloseTo(0, 12);
    expect(p[1]).toBeCloseTo(-0.8 * 8 * (1 - t) * 0.7, 12);
  });
});

describe('a prone body crawling off a face, against the rig\'s capture (e) (r0004, M51, a 5.0 u face, about 0.15 u a frame)', () => {
  /**
   * 0.15 u: one frame of the capture's crawl. The rig's samples are not the game's frames -- its first reading after the
   * drop spans one push or two (5.6 or 7.1 u over its 3 trials) -- so where a sample falls in a frame moves a reading by
   * up to a frame's crawl; the figures' rounding to 0.1 u (0.05) lies inside it.
   */
  const TOLERANCE = 0.15;

  it('drops in one frame, keeps the face, and is pushed out: 5.6-7.1 u clear a frame on, 7.2-7.6 two and three frames on, never airborne', () => {
    const w = goneProne(5, 7);                                   // the capture: 7.0 u from the face, prone, then the crawl
    expect(toDrop(w, CRAWL)).toBeGreaterThan(0);
    toFrameEnd(w, CRAWL);                                        // the drop's frame
    expect(w.airborne, 'never airborne: the drop is under the ground touch').toBe(false);
    expect(clear(w), 'at the lip on the drop\'s frame').toBeLessThan(1);
    frames(w, CRAWL, 1);
    const one = clear(w);
    expect(one, `a frame on: ${one}`).toBeGreaterThan(5.6 - TOLERANCE);
    expect(one, `a frame on: ${one}`).toBeLessThan(7.1 + TOLERANCE);
    expect(w.airborne).toBe(false);
    for (const k of [2, 3]) {
      frames(w, CRAWL, 1);
      expect(clear(w), `${k} frames on: ${clear(w)}`).toBeGreaterThan(7.2 - TOLERANCE);
      expect(clear(w), `${k} frames on: ${clear(w)}`).toBeLessThan(7.6 + TOLERANCE);
      expect(w.airborne).toBe(false);
    }
    expect(w.state.vz, 'a displacement, never a velocity: the crawl\'s own (LATER 833)').toBeGreaterThan(-11.01);
    const c = w.floorContact();
    expect(c, 'the face under the lip is kept: the handler\'s clear skips a prone body (the capture: +0x111c stays set)').not.toBeNull();
    expect([c!.nx, c!.ny, c!.nz].map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([0, 0, -1]);
  });

  it('the push lets go 8 u from the face square on (max(7, abs(8 x back . n))) and the crawl goes on at its own pace', () => {
    const w = goneProne(5, 7);
    toDrop(w, CRAWL);
    frames(w, CRAWL, 12);
    expect(clear(w)).toBeGreaterThan(8);
    const z0 = w.state.z;
    frames(w, CRAWL, 4);
    expect(z0 - w.state.z, 'four frames of the crawl alone').toBeLessThan(0.7);
    expect(z0 - w.state.z).toBeGreaterThan(0.4);
  });

  it('the margin is 3.0 against the floor\'s own height: a 3.4 u kerb of bare floor pushes (D4:L497331)', () => {
    const w = onTop(3.4, 'prone');
    expect(toDrop(w, CRAWL)).toBeGreaterThan(0);
    toFrameEnd(w, CRAWL);
    frames(w, CRAWL, 1);
    expect(clear(w), 'pushed out past 5 u a frame on').toBeGreaterThan(5);
  });
});

describe('a prone body at the full crawl off a 7.9 u shelf, against B90 (r0004, MP6, about 0.37 u a frame)', () => {
  it('moves 5.19-5.32, 1.56-1.60 and 0.47-0.48 u in the three frames after the drop, wherever the lip falls in the drop\'s frame', () => {
    // B90 read the push 3 of 3. The lip's place within the drop's frame (0 to one frame's crawl, c = 0.37 u past the
    // face at the frame's end) is the reading's one free number: the first step moves by 0.7 u for each unit of it, the
    // second by 0.21, the third by 0.063 (each step is 0.3 of the one before, from 0.7 x (8 - c - that place)). So each
    // step's tolerance is that factor x c: 0.26, 0.078 and 0.023 u, the capture's rounding (0.005 u) inside each.
    const C = 0.37;
    const expected: Array<[number, number, number]> = [[5.19, 5.32, 0.7 * C], [1.56, 1.60, 0.21 * C], [0.47, 0.48, 0.063 * C]];
    for (const from of [12, 12.09, 12.18, 12.27]) {             // four starts a quarter of a frame's crawl apart
      const w = goneProne(7.9, from);
      expect(toDrop(w, FORWARD), `from ${from}`).toBeGreaterThan(0);
      toFrameEnd(w, FORWARD);
      expect(w.airborne, `from ${from}: 7.9 u is under the ground touch`).toBe(false);
      let z = w.state.z;
      for (const [k, [lo, hi, tolerance]] of expected.entries()) {
        frames(w, FORWARD, 1);
        const step = z - w.state.z;
        z = w.state.z;
        expect(step, `from ${from}, step ${k + 1}: ${step}`).toBeGreaterThan(lo - tolerance);
        expect(step, `from ${from}, step ${k + 1}: ${step}`).toBeLessThan(hi + tolerance);
      }
    }
  });
});

describe('going prone at an edge: the transition carries the feet over the lip, and the push takes them (r0004 as read)', () => {
  // The probe's second gate, `r0004:0x005806f0` (D4:L479737-479748), refuses it only under a top motion whose record
  // carries `UseVelY` (the loader's `+0x4a` bit 4, D4:L139152-139157; r0001 D:L131390-131396). The disc's `motion.rdr`
  // gives it to none of the stance transitions or the prone clips (`proneUseVelY.devdisc.test.ts`), so r0004 probes under
  // `Stand -> Prone` as on any walked frame (a reading of the gate; no capture of the endpoints).
  // Codex C88 (4): the walker as the page and the room build it, with the disc's per-frame root samples (`actionRoots`,
  // `loadSimClips` over the repository's MOTION_P.ZAR fixture), not the clip's total travel spread evenly.
  const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
  // PORT results, pending a measurement of the original (LATER 2633's capture): the gate supports probing under the
  // transition; these endpoints are the port's walker's, not the original's.
  it.skipIf(!fixture('RUN/MOTION_P.ZAR'))(`standing 1, 2 and 3 u from a 5 u face, facing it, then prone: the PORT ends 8.149, 8.141 and 8.000 u out, the face kept, never airborne${fixture('RUN/MOTION_P.ZAR') ? '' : ` (${FIXTURES_ABSENT})`}`, async () => {
    const sim = await loadSimClips(new FsAssetSource(FIXTURES));
    for (const [from, out] of [[1, 8.149], [2, 8.141], [3, 8.0]] as const) {
      const w = onTop(5, 'stand', from);
      w.actionRoots = sim.roots;
      w.changeStance('prone');
      let air = false;
      for (let i = 0; i < 240 && (w.action !== null || w.stance !== 'prone'); i++) { w.tick(STILL); air ||= w.airborne; }
      expect(w.action, `${from} u: the transition played out`).toBeNull();
      frames(w, STILL, 6);
      expect(clear(w), `${from} u`).toBeCloseTo(out, 3);
      expect(air || w.airborne, `${from} u`).toBe(false);
      expect(w.floorContact(), `${from} u`).not.toBeNull();
    }
  });
});

describe('the ground touch, 8.0 u: a drop of it or more is a fall, not a step down (r0004 D4:L497305)', () => {
  // r0004's take goes airborne when the floor's own height plus `ground_touch_distance` (8.0) is AT or under the feet
  // (D4:L497305: `<=`), and only its other branch reaches the margin's probe (D4:L497319-497332).
  it('prone off a ledge of exactly 8.0 u: airborne, no record, no push; standing: airborne', () => {
    const w = onTop(8, 'prone');
    let air = false;
    for (let i = 0; i < 400 && !air; i++) { w.tick(CRAWL); air = w.airborne; }
    expect(air, 'prone off 8.0 u takes off').toBe(true);
    expect(w.floorContact(), 'the port builds no record through a fall').toBeNull();
    for (let i = 0; i < 400 && w.airborne; i++) w.tick(CRAWL);
    expect(w.airborne, 'landed').toBe(false);
    frames(w, CRAWL, 3);
    expect(clear(w), 'no push after the landing: the fall\'s carry and the crawl only').toBeLessThan(3);
    const s = onTop(8, 'stand');
    let flew = false;
    for (let i = 0; i < 200 && !flew; i++) { s.tick(FORWARD); flew = s.airborne; }
    expect(flew, 'standing off 8.0 u takes off').toBe(true);
  });

  it('a control: 7.99 u is a step down, prone pushed out', () => {
    const w = onTop(7.99, 'prone');
    let air = false;
    for (let i = 0; i < 400 && w.state.y > 0.01; i++) { w.tick(CRAWL); air ||= w.airborne; }
    toFrameEnd(w, CRAWL);
    frames(w, CRAWL, 3);
    expect(air).toBe(false);
    expect(clear(w)).toBeGreaterThan(7);
  });
});

describe('the body contact comes before the floor contact\'s push (r0004 0x00552790: 0x00554730 at D4:L455169-455170, the push D4:L455172-455210)', () => {
  // The builder slides the frame's displacement against the other bodies FIRST, then raises it to the floor contact's
  // push by sign: a prone body lying in the way neither reverses nor caps the push (it acted on the crawl).
  it('a prone body 10 u out from the face: the crawler is still pushed 5.6-7.1 u clear a frame on (two prone bodies at a lip)', () => {
    const w = goneProne(5, 7);
    w.bodies = () => [{ x: 0, y: 0, z: -10, stance: 'prone' }];
    expect(toDrop(w, CRAWL)).toBeGreaterThan(0);
    toFrameEnd(w, CRAWL);
    expect(clear(w), 'at the lip on the drop\'s frame').toBeLessThan(1);
    frames(w, CRAWL, 1);
    expect(clear(w), `a frame on: ${clear(w)}`).toBeGreaterThan(5.6 - 0.15);
    expect(clear(w), `a frame on: ${clear(w)}`).toBeLessThan(7.1 + 0.15);
  });
});

describe('a walked frame\'s fall is measured from the frame\'s start (r0004 0x005a0850 D4:L497305: the feet +0x2e4 the last take wrote)', () => {
  /** A top 8 u high (z >= 0), a 1 u lower step 1.1 u deep (y 7, -1.1 <= z < 0), the floor 0 beyond. */
  function twoLevel(): Grid {
    const poly = (path: string, ditype: number, points: number[]): WorldPoly => ({
      modelName: 'worldmodel', path: `worldmodel/${path}`, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(points),
    });
    return world([
      floor(-200, -200, 200, 200, 0), floor(-100, 0, 100, 100, 8),
      poly('step', 3, [-100, 7, -1.1, 100, 7, -1.1, 100, 7, 0, -100, 7, 0]),
      poly('face1', 2, [-100, 7, 0, -100, 8, 0, 100, 8, 0, 100, 7, 0]),
      poly('face7', 2, [-100, 0, -1.1, -100, 7, -1.1, 100, 7, -1.1, 100, 0, -1.1]),
    ]);
  }
  it('1 u down on the frame\'s first tick, then 7 more on its closing tick: 8 u under the frame\'s start, a take-off', () => {
    const w = new Walker(twoLevel());
    expect(w.place(0, 10, 31.7)).toBe(true);
    w.state.yaw = 0;
    for (let i = 0; i < 6; i++) w.tick(STILL);
    for (let i = 0; i < 2000 && !(w.startsGameFrame() && w.state.z <= 0.5); i++) w.tick(FORWARD);
    expect(w.state.z, 'set-up: a frame starts on the top, short of the step').toBeGreaterThan(0);
    expect(w.state.y).toBe(8);
    w.state.yaw = 60;                                            // the first tick crosses onto the step aslant
    w.tick(FORWARD);
    expect(w.state.y, 'set-up: the first tick stands on the step, 1 u down').toBeCloseTo(7, 6);
    w.state.yaw = 0;                                             // the closing tick runs straight off it
    w.tick(FORWARD);
    expect(w.startsGameFrame(), 'set-up: that tick closed the frame').toBe(true);
    expect(w.state.z, 'set-up: past the step, over the floor 8 u under the frame\'s start').toBeLessThan(-1.1);
    expect(w.airborne, 'airborne: the floor + 8 is at the frame start\'s feet').toBe(true);
  });
});

describe('the frame-start baseline survives a correction and is dropped at a placing (Codex C88b (2))', () => {
  /** A top 8 u high (z >= 0), a 1 u lower step 1.1 u deep (y 7, -1.1 <= z < 0), the floor 0 beyond. */
  function twoLevelB(): Grid {
    const poly = (path: string, ditype: number, points: number[]): WorldPoly => ({
      modelName: 'worldmodel', path: `worldmodel/${path}`, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(points),
    });
    return world([
      floor(-200, -200, 200, 200, 0), floor(-100, 0, 100, 100, 8),
      poly('step', 3, [-100, 7, -1.1, 100, 7, -1.1, 100, 7, 0, -100, 7, 0]),
      poly('face1', 2, [-100, 7, 0, -100, 8, 0, 100, 8, 0, 100, 7, 0]),
      poly('face7', 2, [-100, 0, -1.1, -100, 7, -1.1, 100, 7, -1.1, 100, 0, -1.1]),
    ]);
  }
  /** As the two-level crossing above: a frame starts on the top; its first tick crosses onto the step aslant (y 7). */
  function onTheStep(): Walker {
    const w = new Walker(twoLevelB());
    expect(w.place(0, 10, 31.7)).toBe(true);
    w.state.yaw = 0;
    for (let i = 0; i < 6; i++) w.tick(STILL);
    for (let i = 0; i < 2000 && !(w.startsGameFrame() && w.state.z <= 0.5); i++) w.tick(FORWARD);
    expect(w.state.y, 'set-up: the frame starts on the top').toBe(8);
    w.state.yaw = 60;
    w.tick(FORWARD);
    expect(w.state.y, 'set-up: on the step, mid-frame').toBeCloseTo(7, 6);
    w.state.yaw = 0;
    return w;
  }
  it('a sideways correction landing mid-frame (as WalkMode.nudge lays it): the closing tick still falls 8 from the frame start', () => {
    const w = onTheStep();
    w.state.x += 1; w.shiftAirHit(1, 0); w.shiftGroundHit(1, 0, 0); w.reconcileFloorContact();   // the room's correction, sideways
    w.tick(FORWARD);
    expect(w.startsGameFrame(), 'set-up: that tick closed the frame').toBe(true);
    expect(w.state.z, 'set-up: over the floor 8 u under the frame start').toBeLessThan(-1.1);
    expect(w.airborne, 'airborne, as the room\'s body').toBe(true);
  });
  it('a placing on the same column mid-frame starts afresh: the closing tick measures from the placed feet (7 u: a step down)', () => {
    const w = onTheStep();
    expect(w.place(w.state.x, 9, w.state.z)).toBe(true);        // stood again on the step, where it is
    expect(w.state.y).toBeCloseTo(7, 6);
    w.state.stickForward = 1;                                    // the run's stick as it was (a placing rests it): the ticks run on
    let air = false;
    do { w.tick(FORWARD); air ||= w.airborne; } while (!w.startsGameFrame());   // to the end of the frame under way
    expect(w.state.z, 'set-up: over the floor 7 u under the placed feet').toBeLessThan(-1.1);
    expect(air, 'no stale drop: 7 u under the placed feet is a step down').toBe(false);
    expect(w.state.y).toBeCloseTo(0, 6);
  });
});

describe('the frame-start baseline ends where the body leaves the walked ground (the second delta of 183b433128, FBL-2)', () => {
  // r0004 rewrites the feet `+0x2e4` all through its air states and at a landing (D4:L497522-497583; a rise
  // D4:L497340-497342), so no reference outlives a flight; the port's frame drop must end wherever the body leaves the
  // walk's ground path -- a knock, a traversal's hand-back, a mount, a death -- not only at a take-off.
  /** The top 8 (z >= 0); a step 7 u lower (y 1, -1.1 <= z < 0); a floor 0 for -K <= z < -1.1; a kerb down to -1.2 beyond. */
  function kerbs(K: number): Grid {
    return world([floor(-100, 0, 100, 100, 8), floor(-100, -1.1, 100, 0, 1), floor(-100, -K, 100, -1.1, 0), floor(-200, -200, 200, -K, -1.2)]);
  }
  /** A frame starts on the top; its first tick crosses onto the step aslant, 7 u down (the frame's drop -7). Or null. */
  function onTheLowStep(K: number): Walker | null {
    const w = new Walker(kerbs(K));
    expect(w.place(0, 10, 31.7)).toBe(true);
    w.state.yaw = 0;
    for (let i = 0; i < 6; i++) w.tick(STILL);
    for (let i = 0; i < 2000 && !(w.startsGameFrame() && w.state.z <= 0.5); i++) w.tick(FORWARD);
    w.state.yaw = 60; w.tick(FORWARD);
    return Math.abs(w.state.y - 1) > 1e-6 ? null : w;
  }
  /** After a knock: whether the body, once landed, is in the air again within 8 ticks. */
  function relaunched(w: Walker): boolean {
    let landedAt = -1;
    for (let t = 0; t < 300; t++) {
      w.tick(STILL);
      if (landedAt < 0 && !w.airborne && t > 0) landedAt = t;
      else if (landedAt >= 0 && w.airborne) return true;
      else if (landedAt >= 0 && t > landedAt + 8) return false;
    }
    return false;
  }
  it('a knock right after a 7 u step mid-frame (K 6, vz -17.5): lands on the step, then steps the 1 u kerb down -- not airborne again', () => {
    const w = onTheLowStep(6);
    expect(w, 'set-up: the first tick stands on the step, 7 u down').not.toBeNull();
    expect(w!.knock([0, 3, -17.5], 'fallForward')).toBe(true);
    expect(relaunched(w!), 'a 1 u kerb read as 8 u (the knock carried the frame\'s -7)').toBe(false);
  });
  it('the sweep: 1,120 such knocks (K 6, 8, 10, 12; vz -2 to -30), none airborne again within 8 ticks of its landing', () => {
    let n = 0, again = 0;
    for (const K of [6, 8, 10, 12]) {
      for (let vz = -2; vz >= -30; vz -= 0.1) {
        const w = onTheLowStep(K);
        if (!w) continue;
        expect(w.knock([0, 3, vz], 'fallForward')).toBe(true);
        n++;
        if (relaunched(w)) again++;
      }
    }
    expect(n, 'set-up: the sweep ran').toBeGreaterThan(1000);
    expect(again).toBe(0);
  });
  it('a traversal handed back mid-frame (setAirborne(false)) on the step: walking off its 1 u kerb is a step down', () => {
    const w = onTheLowStep(6);
    expect(w, 'set-up').not.toBeNull();
    w!.state.x = 0; w!.state.y = 1; w!.state.z = -0.9;            // a traversal's end puts the body here (a climb's, a ladder's)
    w!.setAirborne(false);
    w!.state.yaw = 0;
    let air = false;
    for (let i = 0; i < 12; i++) { w!.tick(FORWARD); air ||= w!.airborne; }
    expect(w!.state.z, 'set-up: off the step').toBeLessThan(-1.1);
    expect(air, 'a 1 u kerb is a step down after the hand-back').toBe(false);
  });
});

describe('the third delta of 8abc30cf08: a death and a mid-frame lift (B2, B3)', () => {
  it('B2: a prone body that dies one tick into its push is not pushed further (r0004\'s take clears the record for a stance word other than 2, D4:L508340-508341; a death writes 8, research 368 s0)', () => {
    const w = goneProne(5, 7);
    toDrop(w, CRAWL);
    toFrameEnd(w, CRAWL);
    expect(w.floorContact(), 'set-up: the face kept').not.toBeNull();
    w.tick(CRAWL);                                               // one tick into the push
    w.dead = true;
    const z0 = w.state.z;
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(Math.abs(w.state.z - z0), `the corpse is not pushed: moved ${(w.state.z - z0).toFixed(3)}`).toBeLessThan(0.01);
    expect(w.floorContact()).toBeNull();
  });

  /** A top 8 u high (z >= 0), a 1 u lower step 1.1 u deep (y 7), the floor at 0.8 beyond: a 7.2 u descent in all. */
  function descent72(): Grid {
    const poly = (path: string, ditype: number, points: number[]): WorldPoly => ({
      modelName: 'worldmodel', path: `worldmodel/${path}`, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(points),
    });
    return world([
      floor(-200, -200, 200, 200, 0.8), floor(-100, 0, 100, 100, 8),
      poly('step', 3, [-100, 7, -1.1, 100, 7, -1.1, 100, 7, 0, -100, 7, 0]),
      poly('face1', 2, [-100, 7, 0, -100, 8, 0, 100, 8, 0, 100, 7, 0]),
      poly('face7', 2, [-100, 0.8, -1.1, -100, 7, -1.1, 100, 7, -1.1, 100, 0.8, -1.1]),
    ]);
  }
  it('B3: a +1 y correction laid while the page stands on the step mid-frame (the room never took the step), over the reviewer\'s spawn sweep: the 7.2 u descent stays a step down, no fall', () => {
    let fired = 0;
    const fell: string[] = [];
    for (let k = 0; k < 24; k++) {                               // spawn z 14 .. 15.15 in 0.05 steps (the reviewer's L2-A)
      const z0 = 14 + 0.05 * k;
      const w = new Walker(descent72());
      expect(w.place(0, 10, z0)).toBe(true);
      w.state.yaw = 0;
      for (let i = 0; i < 12; i++) w.tick(STILL);
      let on = false, air = 0;
      for (let i = 0; i < 240; i++) {
        w.tick(FORWARD);
        if (!on && Math.abs(w.state.y - 7) < 1e-6 && !w.startsGameFrame()) {
          on = true;
          w.state.y += 1; w.shiftAirHit(0, 0); w.shiftGroundHit(0, 1, 0); w.reconcileFloorContact();   // as WalkMode.nudge lays it
        }
        if (on && w.airborne) air++;
      }
      if (!on) continue;
      fired++;
      if (air > 0) fell.push(`spawn z ${z0.toFixed(2)}: airborne ${air} ticks`);
    }
    expect(fired, 'set-up: the correction found the body on the step mid-frame').toBeGreaterThan(0);
    expect(fell, 'the correction\'s lift is not read as a descent: a 7.2 u step down, no fall').toEqual([]);
  });
});

describe('the held tick\'s drop test is measured from the frame start too (the review of 63c5493be8, F1; D4:L497305)', () => {
  /** The top 8 (z >= 0), a 1 u lower step pad x -0.5..3, z -3..0 (y 7), the floor 0 everywhere under; no faces. */
  function stepPad(): Grid {
    return world([floor(-200, -200, 200, 200, 0), floor(-100, 0, 100, 100, 8), floor(-0.5, -3, 3, 0, 7)]);
  }
  it('a three-tick frame: 1 u down on its first tick, off the pad\'s side on its second (held, not stood on the floor 8 under the start), a fall at its end', () => {
    const w = new Walker(stepPad());
    expect(w.place(60, 10, 50)).toBe(true);
    w.state.yaw = 90;
    for (let i = 0; i < 6; i++) w.tick(STILL);
    let three = false;                                           // run on the top until the next frame is a three-tick one
    for (let k = 0; k < 3000 && !three; k++) {
      do { w.tick(FORWARD); if (w.state.x < -60) w.state.x += 120; } while (!w.startsGameFrame());
      const kept = w.saveState();
      let t = 0;
      do { w.tick(FORWARD); t++; } while (!w.startsGameFrame() && t < 10);
      w.restoreState(kept);
      if (t === 3) three = true;
    }
    expect(three, 'set-up: a three-tick frame found').toBe(true);
    expect(w.state.y).toBe(8);
    w.state.x = 0; w.state.z = 0.4;
    w.state.yaw = 0; w.tick(FORWARD);                            // the first tick: onto the pad, 1 u down
    expect(w.state.y, 'set-up: on the pad').toBeCloseTo(7, 6);
    w.state.yaw = 90; w.tick(FORWARD);                           // the second, mid-frame: off the pad's side
    expect(w.startsGameFrame(), 'set-up: mid-frame').toBe(false);
    expect(w.state.y, 'the held tick: 8 u under the frame start is a drop, held at the pad (not stood on the floor)').toBeCloseTo(7, 6);
    w.tick(FORWARD);                                             // the third ends the frame
    expect(w.startsGameFrame(), 'set-up: the frame ended').toBe(true);
    let air = 0;
    for (let i = 0; i < 30; i++) { if (w.airborne) air++; w.tick(STILL); }
    expect(air, 'a fall from the frame start, 8 u').toBeGreaterThan(10);
  });
});

describe('the floor contact\'s life (r0004 D4:L508340-508341, D4:L458548)', () => {
  it('standing up clears the record: the next frame\'s handler clears it for a body that is not prone', () => {
    const w = goneProne(5, 7);
    toDrop(w, CRAWL);
    frames(w, CRAWL, 12);
    expect(w.floorContact()).not.toBeNull();
    w.stance = 'stand';
    frames(w, FORWARD, 2);
    expect(w.floorContact()).toBeNull();
  });

  it('a placing clears it (the body\'s making, D4:L458548)', () => {
    const w = goneProne(5, 7);
    toDrop(w, CRAWL);
    frames(w, CRAWL, 2);
    expect(w.floorContact()).not.toBeNull();
    expect(w.place(0, 2, -40)).toBe(true);
    expect(w.floorContact()).toBeNull();
  });

  it('a kept state carries the record and the frame\'s share: restored mid-push, the replay moves as the first run did', () => {
    const w = goneProne(5, 7);
    toDrop(w, CRAWL);
    toFrameEnd(w, CRAWL);
    w.tick(CRAWL);                                               // the pushing frame's first tick
    const kept = w.saveState(), z0 = w.state.z, record = { ...w.floorContact()! };
    const run = (): number[] => { const zs: number[] = []; for (let i = 0; i < 6; i++) { w.tick(CRAWL); zs.push(w.state.z); } return zs; };
    const first = run();
    expect(z0 - first[0]!, 'the frame\'s second share').toBeGreaterThan(1.5);
    w.restoreState(kept);
    expect(w.floorContact()).toEqual(record);
    expect(run()).toEqual(first);
  });
});

describe('what the prone step-down\'s push must leave alone (controls: these hold without the build too)', () => {
  it('a prone crawl on flat ground: the crawl\'s own travel', () => {
    const w = new Walker(world([floor(-200, -200, 200, 200, 0)]));
    expect(w.place(0, 2, 50)).toBe(true);
    w.state.yaw = 0;
    w.stance = 'prone';
    for (let i = 0; i < 6; i++) w.tick(STILL);
    for (let i = 0; i < 120; i++) {
      const z = w.state.z;
      w.tick(FORWARD);
      expect(z - w.state.z, 'no tick moves further than the prone band\'s 11 u/s').toBeLessThan(11 / 60 + 1e-6);
    }
  });

  it('a kerb at the margin or under it (3.0, 2.0 u): the body steps down and crawls on, no push', () => {
    for (const h of [3.0, 2.0]) {
      const w = onTop(h, 'prone');
      expect(toDrop(w, CRAWL), `${h} u`).toBeGreaterThan(0);
      frames(w, CRAWL, 3);
      expect(clear(w), `${h} u: three frames of the crawl past the lip, no more`).toBeLessThan(1.5);
    }
  });

  it('a 3.4 u kerb of GRASS on grass: the feet stand 0.8 under each floor, but the margin reads the floor\'s own height -- 3.0 + 0 is not under 2.6: no push', () => {
    const w = onTop(3.4, 'prone', 3, 0, GRASS);
    expect(w.state.y, 'set-up: the soil\'s offset').toBeCloseTo(2.6, 6);
    expect(toDrop(w, CRAWL, -0.79), 'down on the lower grass').toBeGreaterThan(0);
    frames(w, CRAWL, 3);
    expect(clear(w), 'three frames of the crawl past the lip, no more').toBeLessThan(1.5);
  });

  it('a standing and a crouched walk down a 5.0 u and a 6.43 u step: one frame down, no push (the rig\'s capture (d))', () => {
    for (const stance of ['stand', 'crouch'] as const) {
      for (const h of [5.0, 6.43]) {
        const w = onTop(h, stance);
        expect(toDrop(w, FORWARD), `${stance} ${h}`).toBeGreaterThan(0);
        expect(w.airborne).toBe(false);
        const z0 = w.state.z;
        frames(w, FORWARD, 2);
        expect(z0 - w.state.z, `${stance} ${h}: two frames of its own walk`).toBeLessThan(2 * 2 * 65 / 60 + 0.01);
      }
    }
  });

  it('a face flatter than max_slope under the lip is not kept: no push (r0004 D4:L508562; r0001 kept every hit)', () => {
    const w = onTop(5, 'prone', 3, 0.68);                        // the face's normal y 0.68: over cos 50 degrees (0.6428), 47 degrees steep
    expect(toDrop(w, CRAWL)).toBeGreaterThan(0);
    frames(w, CRAWL, 3);
    expect(clear(w)).toBeLessThan(1.5);
  });
});

describe('the second reader of d2af430fb1, (3): a body killed BEFORE it crosses, the room ticking the corpse', () => {
  const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
  it.skipIf(!fixture('RUN/MOTION_P.ZAR'))(`standing 1, 2 and 3 u short of a 5 u face, going prone, killed on the transition's first tick (the feet still on the top), ticked on as a corpse: no floor contact is ever stored and the corpse is not pushed (r0004's take clears the record for a stance word other than 2, D4:L508340-508341; a death writes 8)${fixture('RUN/MOTION_P.ZAR') ? '' : ` (${FIXTURES_ABSENT})`}`, async () => {
    const sim = await loadSimClips(new FsAssetSource(FIXTURES));
    let crossed = 0;
    const bad: string[] = [];
    for (const from of [1, 2, 3]) {
      const w = onTop(5, 'stand', from);
      w.actionRoots = sim.roots;
      w.changeStance('prone');
      w.tick(STILL);
      expect(w.state.z, `${from} u: set-up, still on the top`).toBeGreaterThan(0);
      w.dead = true;
      let contact = 0;
      for (let i = 0; i < 240; i++) { w.tick(STILL); if (w.floorContact() !== null) contact++; }
      if (w.state.z < 0) crossed++;
      if (contact > 0) bad.push(`${from} u: a contact kept ${contact} ticks, the corpse at z ${w.state.z.toFixed(3)}`);
    }
    expect(crossed, 'set-up: the transition carried a corpse over the lip').toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });
});

describe('the second reader of d2af430fb1, (2): a correction laid in flight does not outlive the landing', () => {
  it('a +1 u correction laid while the body falls onto an 8 u top, then the body runs off the top\'s edge: the 8 u drop takes off (`<=`, D4:L497305) whatever the landing point', () => {
    const bad: string[] = [];
    let ran = 0;
    for (const nudge of [true, false]) for (let k = 0; k < 40; k++) {   // false: the control, no correction in flight
      const z0 = 0.2 + 0.1 * k;
      const w = new Walker(ledge(8));
      expect(w.place(0, 10, z0)).toBe(true);
      w.state.yaw = 0;
      for (let i = 0; i < 6; i++) w.tick(STILL);
      w.state.y = 9.5;
      w.setAirborne(true);
      let nudged = false, landed = false, air = false, reachedFloor = false;
      for (let i = 0; i < 120; i++) {
        w.tick(landed ? FORWARD : STILL);
        if (!nudged && w.airborne) { nudged = true; if (nudge) { w.state.y += 1; w.shiftAirHit(0, 0); w.shiftGroundHit(0, 1, 0); w.reconcileFloorContact(); } }
        if (nudged && !landed && !w.airborne && w.state.y > 7) landed = true;
        if (landed && w.state.z < 0 && w.airborne) air = true;
        if (landed && w.state.y < 0.5) { reachedFloor = true; break; }
      }
      if (!landed || !reachedFloor) continue;
      ran++;
      if (!air) bad.push(`${nudge ? '' : 'CONTROL, '}landing at z ${z0.toFixed(1)}: stood 8 u lower with no take-off`);
    }
    expect(ran, 'set-up: cases ran').toBeGreaterThan(10);
    expect(bad).toEqual([]);
  });
});

describe('the other second reader of d2af430fb1, (A): only the lift that undoes the frame\'s own snaps is no descent', () => {
  it('a +15 u correction stands the body (under a 15 u top) on the top mid-frame; walking on off the top\'s far edge the 15 u drop takes off, measured from the room\'s height', () => {
    const bad: string[] = [];
    let ran = 0;
    for (let k = 0; k < 20; k++) {
      const z0 = 98 + 0.1 * k;
      const w = new Walker(ledge(15));
      expect(w.place(0, 2, z0)).toBe(true);
      w.state.yaw = 180;                                         // facing +z, toward the top's far edge at z 100
      for (let i = 0; i < 6; i++) w.tick(STILL);
      let lifted = false, air = false, below = false;
      for (let i = 0; i < 120; i++) {
        w.tick(FORWARD);
        if (!lifted && !w.startsGameFrame() && w.state.z < 100) { lifted = true; w.state.y += 15; w.shiftAirHit(0, 0); w.shiftGroundHit(0, 15, 0); w.reconcileFloorContact(); }
        if (lifted && w.state.z > 100 && w.airborne) air = true;
        if (lifted && w.state.z > 100.5 && w.state.y < 0.5) { below = true; break; }
      }
      if (!lifted || !below) continue;
      ran++;
      if (!air) bad.push(`spawn z ${z0.toFixed(1)}: stood 15 u lower with no take-off`);
    }
    expect(ran, 'set-up: cases ran').toBeGreaterThan(5);
    expect(bad).toEqual([]);
  });
});

describe('Codex\'s read of the branch above, the fifth: the frame end\'s put-back clears the floor contact (r0004 FUN_005b6200 D4:L508312-508322)', () => {
  it('a prone body crawling off a 5 u face onto a 4 u strip with no floor past it: the push\'s frame end misses and puts it back -- and the contact goes with the miss (+0x111c zeroed, D4:L508322), so no frame after pushes again', () => {
    const g = world([floor(-100, -4, 100, 0, 0), floor(-100, 0, 100, 100, 5), faceZ(5)]);
    const w = new Walker(g);
    expect(w.place(0, 7, 7)).toBe(true);
    w.state.yaw = 0;
    for (let i = 0; i < 6; i++) w.tick(STILL);
    w.changeStance('prone');
    for (let i = 0; i < 240 && (w.action !== null || w.stance !== 'prone'); i++) w.tick(STILL);
    for (let i = 0; i < 6; i++) w.tick(STILL);
    expect(w.stance, 'set-up: prone').toBe('prone');
    expect(toDrop(w, CRAWL), 'set-up: down on the strip').toBeGreaterThan(0);
    const probe = w as unknown as { groundRefusals_: number; groundIdle_: boolean };
    let misses = 0;
    const kept: string[] = [];
    for (let f = 0; f < 12; f++) {
      const r0 = probe.groundRefusals_, i0 = probe.groundIdle_;
      do { w.tick(CRAWL); } while (!w.startsGameFrame());
      const missed = probe.groundRefusals_ > r0 || (probe.groundIdle_ && !i0);
      if (!missed) continue;
      misses++;
      if (w.floorContact() !== null) kept.push(`frame ${f}: put back at z ${w.state.z.toFixed(3)}, the contact kept`);
    }
    expect(misses, 'set-up: the push\'s frame end missed').toBeGreaterThan(0);
    expect(kept).toEqual([]);
  });
});
