// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { packGround, type Walker, type WalkInput } from '../src/mover';
import { WalkMode } from '../src/walk';

/**
 * R0004-MOVER row 2 (e), Codex C88 finding 3 (a browser adaptation, OT.R27: the room's correction of the page's
 * prediction, `NetClient.reconcile` -> `WalkMode.nudge`, is the port's own netcode with no original). The floor contact
 * and its frame's pending push are not on the wire: when only the page predicted the lip crossing and the room's
 * correction puts the body back on the upper floor, the contact the page kept must not push it off again. Synthetic: a
 * 5 u top (z >= 0) with its face on z = 0, the floor under it; no game data.
 */

const quad = (pts: number[], path: string, ditype = 3): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts),
});
const H = 5;
const POLYS: WorldPoly[] = [
  quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor'),
  quad([-100, H, 0, 100, H, 0, 100, H, 100, -100, H, 100], 'worldmodel/top'),
  quad([-100, 0, 0, -100, H, 0, 100, H, 0, 100, 0, 0], 'worldmodel/face', 2),
];
const OWNERS: CollisionOwner[] = POLYS.map((p, first) => ({ modelName: p.modelName, path: p.path, first, count: 1 }));
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const STILL = { forward: 0, right: 0, boost: false };
const CRAWL = { forward: 0.4, right: 0, boost: false };

const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
  return c;
};
const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); });

/** A match's page, its walker prone on the top 3 u short of the face, facing it (-z). */
function page(): { m: WalkMode; w: Walker } {
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  const m = new WalkMode(fly, () => undefined);
  made.push(m);
  m.setGround(packGround(PARAMS, POLYS, OWNERS), null);
  m.setNetTap(() => undefined);
  expect(m.respawn([0, H, 3], 0)).toBe(true);
  const w = (m as unknown as { walker: Walker }).walker;
  w.state.yaw = 0;
  w.stance = 'prone';
  for (let i = 0; i < 12; i++) w.tick(STILL);
  expect(w.state.y).toBeCloseTo(H, 6);
  return { m, w };
}

describe('Codex C88 (3): the room\'s correction reconciles the predicted floor contact and its pending push', () => {
  it('corrected back onto the upper floor mid-push: the prone body is not pushed off again', () => {
    const { m, w } = page();
    let n = 0;
    while (w.state.y > 0.01 && n++ < 2000) w.tick(CRAWL);       // the page predicts the crawl off the lip
    while (!w.startsGameFrame()) w.tick(CRAWL);
    expect(w.floorContact(), 'set-up: the page keeps the face').not.toBeNull();
    w.tick(CRAWL);                                               // the push frame's first tick: the push under way
    expect(-w.state.z, 'set-up: pushed').toBeGreaterThan(2);
    m.nudge(0 - w.state.x, H - w.state.y, 2 - w.state.z);        // the room: the body never left the top, 2 u short of the face
    expect(w.state.z).toBeCloseTo(2, 9);
    for (let i = 0; i < 60; i++) w.tick(STILL);                  // prone frames on the upper floor, no new drop
    expect(w.state.z, `not pushed off: z ${w.state.z}`).toBeGreaterThan(1.5);
    expect(w.state.y, 'still on the top').toBeCloseTo(H, 6);
    expect(w.floorContact(), 'the page\'s contact dropped').toBeNull();
  });

  it('a correction that leaves the body in front of the face keeps the contact and the push (the room crossed too)', () => {
    const { m, w } = page();
    let n = 0;
    while (w.state.y > 0.01 && n++ < 2000) w.tick(CRAWL);
    while (!w.startsGameFrame()) w.tick(CRAWL);
    m.nudge(0, 0, -0.05);                                        // a small error, still past the lip
    expect(w.floorContact()).not.toBeNull();
    for (let i = 0; i < 6; i++) w.tick(CRAWL);
    expect(-w.state.z, 'pushed out as before').toBeGreaterThan(5);
  });

  it('the other entries forget it: a respawn and a reconnect\'s resume stand a body with no contact (the walker\'s reset)', () => {
    for (const enter of ['respawn', 'resume'] as const) {
      const { m, w } = page();
      let n = 0;
      while (w.state.y > 0.01 && n++ < 2000) w.tick(CRAWL);
      while (!w.startsGameFrame()) w.tick(CRAWL);
      expect(w.floorContact(), `${enter}: set-up`).not.toBeNull();
      if (enter === 'respawn') expect(m.respawn([0, H, 3], 0)).toBe(true);
      else expect(m.resume([0, H, 3], 0, 'prone', 0, null)).toBe(true);
      const after = (m as unknown as { walker: Walker }).walker;
      expect(after.floorContact(), enter).toBeNull();
      for (let i = 0; i < 60; i++) after.tick(STILL);
      expect(after.state.z, `${enter}: not pushed`).toBeGreaterThan(2.5);
    }
  });

  it('the replay of sent commands (rerunFrom) after the correction: a knock re-run from the command that stored the contact leaves the body on the top (the review of 63c5493be8, F2)', () => {
    const fly = new FlyCamera(canvas());
    fly.setScale(0.1);
    fly.setPose({ x: 0, y: 40, z: 3, yaw: 0, pitch: 0 });
    let wish: WalkInput = STILL;
    fly.groundWish = () => wish;
    const m = new WalkMode(fly, () => undefined);
    made.push(m);
    m.setGround(packGround(PARAMS, POLYS, OWNERS), null);
    m.setNetTap(() => undefined);
    expect(m.respawn([0, H, 3], 0)).toBe(true);
    const w = (m as unknown as { walker: Walker }).walker;
    w.stance = 'prone';
    for (let i = 0; i < 12; i++) m.frame(1 / 60);
    expect(w.state.y).toBeCloseTo(H, 6);
    wish = CRAWL;                                                // the page's commands, kept for a replay
    let n = 0, stored = -1;
    while (n++ < 3000) {
      m.frame(1 / 60);
      if (stored < 0 && w.floorContact() !== null) stored = m.nextCommand() - 1;
      if (stored >= 0 && m.nextCommand() - 1 >= stored + 3) break;
    }
    expect(stored, 'set-up: the page stored the contact').toBeGreaterThan(0);
    expect(-w.state.z, 'set-up: pushed out').toBeGreaterThan(2);
    m.nudge(0 - w.state.x, H - w.state.y, 2 - w.state.z, stored + 3);   // the room: never left the top, 2 short of the face
    wish = STILL;
    expect(m.knock({ velocity: [0, 0, 0], fall: 'proneCover' } as never, stored), 'the knock re-ran the kept commands').toBe(true);
    for (let i = 0; i < 60; i++) m.frame(1 / 60);
    expect(w.state.z, `not pushed off again: z ${w.state.z}`).toBeGreaterThan(0);
    expect(w.state.y, 'still on the top').toBeCloseTo(H, 3);
    expect(w.floorContact()).toBeNull();
  });

  /** The page's walk with commands kept, crawled off the lip until three commands past the one that stored the contact. */
  function crawledOff(): { m: WalkMode; w: Walker; stored: number; setWish: (v: WalkInput) => void } {
    const fly = new FlyCamera(canvas());
    fly.setScale(0.1);
    fly.setPose({ x: 0, y: 40, z: 3, yaw: 0, pitch: 0 });
    let wish: WalkInput = STILL;
    fly.groundWish = () => wish;
    const m = new WalkMode(fly, () => undefined);
    made.push(m);
    m.setGround(packGround(PARAMS, POLYS, OWNERS), null);
    m.setNetTap(() => undefined);
    expect(m.respawn([0, H, 3], 0)).toBe(true);
    const w = (m as unknown as { walker: Walker }).walker;
    w.stance = 'prone';
    for (let i = 0; i < 12; i++) m.frame(1 / 60);
    wish = CRAWL;
    let n = 0, stored = -1;
    while (n++ < 3000) {
      m.frame(1 / 60);
      if (stored < 0 && w.floorContact() !== null) stored = m.nextCommand() - 1;
      if (stored >= 0 && m.nextCommand() - 1 >= stored + 3) break;
    }
    expect(stored, 'set-up: the page stored the contact').toBeGreaterThan(0);
    return { m, w, stored, setWish: (v) => { wish = v; } };
  }

  it('Codex C88b (3): a correction spread over six ticks, as the client spreads it, drops the contact when heard: not pushed off between installments', () => {
    const { m, w, stored, setWish } = crawledOff();
    setWish(STILL);
    const e: [number, number, number] = [0 - w.state.x, H - w.state.y, 2 - w.state.z];   // the room: on the top, 2 short
    expect(Math.hypot(...e), 'set-up: a smoothed correction (under SNAP_DISTANCE 24)').toBeLessThan(24);
    // As NetClient.reconcileFeet and applyCorrection: the pending correction told whole when heard (`correctionPending`),
    // then spread over SMOOTH_TICKS installments, the remainder told before each is laid (the third delta: every
    // correction spread, its rise held by the walk, `Walker.correctionHold`).
    m.correctionPending(e[0], e[1], e[2]);
    for (let i = 0; i < 6; i++) {
      const left = (5 - i) / 6;
      m.correctionPending(e[0] * left, e[1] * left, e[2] * left);
      m.nudge(e[0] / 6, e[1] / 6, e[2] / 6, stored + 3);
      m.frame(1 / 60);
    }
    for (let i = 0; i < 60; i++) m.frame(1 / 60);
    expect(w.state.z, `not pushed off between the installments: z ${w.state.z}`).toBeGreaterThan(1.5);
    expect(w.state.y, 'on the top, at the room\'s height').toBeCloseTo(H, 3);
    expect(w.floorContact()).toBeNull();
  });

  it('B4 (the third delta of 8abc30cf08, L2-B): a correction behind the plane, then its opposite (the room crossed too): the contact comes back and the page pushes with the room; a replay keeps it', () => {
    const { m, w, stored, setWish } = crawledOff();
    setWish(STILL);
    const was: [number, number, number] = [w.state.x, w.state.y, w.state.z];
    m.nudge(0 - was[0], H - was[1], 2 - was[2], stored + 3);    // the room: back on the top -- the contact set aside
    expect(w.floorContact(), 'set aside behind its plane').toBeNull();
    m.nudge(was[0] - 0, was[1] - H, was[2] - 2, stored + 3);    // then the opposite: the room crossed after all
    expect(w.floorContact(), 'back: the feet stand in front of its plane again').not.toBeNull();
    for (let i = 0; i < 12; i++) m.frame(1 / 60);
    expect(-w.state.z, `pushed out with the room: z ${w.state.z}`).toBeGreaterThan(7);
    expect(m.knock({ velocity: [0, 0, 0], fall: 'proneCover' } as never, stored), 'the knock re-ran the kept commands').toBe(true);
    expect(w.floorContact(), 'the replay lays each kept command\'s own contact').not.toBeNull();
  });

  it('B5: a replay judges each kept contact at its own shifted feet: corrections that left the current feet in front but put the kept feet behind the plane do not throw the body out', () => {
    const { m, w, stored, setWish } = crawledOff();
    setWish(STILL);
    expect(w.state.z, 'set-up: pushed out past the lip').toBeLessThan(-3);
    m.nudge(0, 0, 3, stored + 3);                                // the current feet stay in front; the kept ones (just past the lip) go behind
    expect(w.floorContact(), 'set-up: kept at the nudge (the current feet in front)').not.toBeNull();
    expect(m.knock({ velocity: [0, 0, 0], fall: 'proneCover' } as never, stored), 'the knock re-ran the kept commands').toBe(true);
    for (let i = 0; i < 30; i++) m.frame(1 / 60);
    expect(w.state.z, `not thrown out through the face by a contact laid behind its plane: z ${w.state.z}`).toBeGreaterThan(0);
  });
});

describe('the third delta of 8abc30cf08, B3 through a replay: the kept state laid back with the corrections since', () => {
  /** A top 8 u high (z >= 0), a 1 u lower step 1.1 u deep (y 7), the floor at 0.8 beyond: a 7.2 u descent in all. */
  const DESCENT: WorldPoly[] = [
    quad([-200, 0.8, -200, 200, 0.8, -200, 200, 0.8, 200, -200, 0.8, 200], 'worldmodel/floor'),
    quad([-100, 8, 0, 100, 8, 0, 100, 8, 100, -100, 8, 100], 'worldmodel/top'),
    quad([-100, 7, -1.1, 100, 7, -1.1, 100, 7, 0, -100, 7, 0], 'worldmodel/step'),
    quad([-100, 7, 0, -100, 8, 0, 100, 8, 0, 100, 7, 0], 'worldmodel/face1', 2),
    quad([-100, 0.8, -1.1, -100, 7, -1.1, 100, 7, -1.1, 100, 0.8, -1.1], 'worldmodel/face7', 2),
  ];
  const DESCENT_OWNERS: CollisionOwner[] = DESCENT.map((q, first) => ({ modelName: q.modelName, path: `${q.path}${first}`, first, count: 1 }));
  it('a +1 y correction on the step mid-frame, then a replay from that command (rerunFrom): the replay counts the shift as the correction\'s lift, so the 7.2 u descent stays a step down', () => {
    const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
    let fired = 0;
    const fell: string[] = [];
    for (let k = 0; k < 24; k++) {
      const z0 = 14 + 0.05 * k;
      const fly = new FlyCamera(canvas());
      fly.setScale(0.1);
      fly.setPose({ x: 0, y: 40, z: z0, yaw: 0, pitch: 0 });
      let wish: WalkInput = STILL;
      fly.groundWish = () => wish;
      const m = new WalkMode(fly, () => undefined);
      made.push(m);
      m.setGround(packGround(PARAMS, DESCENT, DESCENT_OWNERS), null);
      m.setNetTap(() => undefined);
      expect(m.respawn([0, 8, z0], 0)).toBe(true);
      const w = (m as unknown as { walker: Walker }).walker;
      for (let i = 0; i < 12; i++) m.frame(1 / 60);
      wish = FORWARD;
      let on = false, air = 0;
      for (let i = 0; i < 240; i++) {
        m.frame(1 / 60);
        if (!on && Math.abs(w.state.y - 7) < 1e-6 && !w.startsGameFrame()) {
          on = true;
          const from = m.nextCommand() - 1;
          m.nudge(0, 1, 0, from);
          // The frame's end runs live once (the look log's entry for `from` is written at the next tick, and a replay
          // needs it: `canReplay`); the replay then lays the state kept after `from` back with the +1 and runs that
          // frame end again from it.
          m.frame(1 / 60);
          if (w.airborne) air++;
          const rerun = (m as unknown as { rerunFrom: (from: number, between: () => void, stopAfter: null, replayed: undefined, told: 'redone', opts: { relog: boolean }) => boolean }).rerunFrom;
          expect(rerun.call(m, from, () => undefined, null, undefined, 'redone', { relog: true }), 'set-up: the replay ran').toBe(true);
        }
        if (on && w.airborne) air++;
      }
      if (!on) continue;
      fired++;
      if (air > 0) fell.push(`spawn z ${z0.toFixed(2)}: airborne ${air} ticks`);
    }
    expect(fired, 'set-up: the correction found the body on the step mid-frame').toBeGreaterThan(0);
    expect(fell).toEqual([]);
  });
});

describe('the other second reader of d2af430fb1, (A) through a replay: the shift is the room\'s height, not a descent', () => {
  /** A floor at 0 and a 15 u top over x -100..100, z 0..100 (open beneath: no face at its far edge z 100). */
  const TOP15: WorldPoly[] = [
    quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor'),
    quad([-100, 15, 0, 100, 15, 0, 100, 15, 100, -100, 15, 100], 'worldmodel/top'),
  ];
  const TOP15_OWNERS: CollisionOwner[] = TOP15.map((q, first) => ({ modelName: q.modelName, path: `${q.path}${first}`, first, count: 1 }));
  /**
   * The blind reader's LATER 3 on 00d4c01446: the shift laid AFTER the page has passed z = 100 under the top, the replay
   * from a kept command just short of it -- so the replayed commands themselves cross the far edge, in the replay's first
   * frame for one of the two starts -- where the old formula (the whole lift taken off the frame start) read a 0 u drop.
   */
  it('the page walked out from under the top past its far edge; the room had it on the top (+15): a replay from the last kept command short of the edge, or the one before, lays the shift, and the replayed walk off the edge takes off', () => {
    const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
    const bad: string[] = [];
    let ran = 0;
    for (let k = 0; k < 16; k++) for (const back of [0, 1]) {
      const z0 = 98 + 0.1 * k;
      const fly = new FlyCamera(canvas());
      fly.setScale(0.1);
      fly.setPose({ x: 0, y: 40, z: z0, yaw: 180, pitch: 0 });
      let wish: WalkInput = STILL;
      fly.groundWish = () => wish;
      const m = new WalkMode(fly, () => undefined);
      made.push(m);
      m.setGround(packGround(PARAMS, TOP15, TOP15_OWNERS), null);
      m.setNetTap(() => undefined);
      expect(m.respawn([0, 0, z0], 180)).toBe(true);
      const w = (m as unknown as { walker: Walker }).walker;
      for (let i = 0; i < 12; i++) m.frame(1 / 60);
      wish = FORWARD;
      const z = new Map<number, number>();
      for (let i = 0; i < 120 && !(w.state.z > 100.2); i++) { m.frame(1 / 60); z.set(m.nextCommand() - 1, w.state.z); }
      if (!(w.state.z > 100.2)) continue;
      const short = [...z.entries()].filter(([, v]) => v < 100).map(([s]) => s);
      const from = short[short.length - 1 - back];
      if (from === undefined) continue;
      m.nudge(0, 15, 0);                                         // the room: the body on the top all along
      const rerun = (m as unknown as { rerunFrom: (from: number, between: () => void, stopAfter: null, replayed: undefined, told: 'redone', opts: { relog: boolean }) => boolean }).rerunFrom;
      if (!rerun.call(m, from, () => undefined, null, undefined, 'redone', { relog: true })) { bad.push(`spawn z ${z0.toFixed(1)}, from ${back}: set-up, no replay`); continue; }
      let air = w.airborne, below = false;
      for (let i = 0; i < 120; i++) {
        if (w.state.z > 100 && w.airborne) air = true;
        if (w.state.z > 100.5 && w.state.y < 0.5) { below = true; break; }
        m.frame(1 / 60);
      }
      if (!below) continue;
      ran++;
      if (!air) bad.push(`spawn z ${z0.toFixed(1)}, the replay from ${back ? 'the command before ' : ''}the last kept short of the edge: stood 15 u lower with no take-off`);
    }
    expect(ran, 'set-up: cases ran').toBeGreaterThan(10);
    expect(bad).toEqual([]);
  });
});
