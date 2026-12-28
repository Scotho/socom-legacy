// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { packGround, type Walker } from '../src/mover';
import { WalkMode } from '../src/walk';

/**
 * CORRECTION-UNDER-FLOOR, the readers' finding on its seventh head (2026-12-12; GUARDED; in substance a browser
 * adaptation: the room's correction of the page's prediction, `NetClient.reconcile` -> `WalkMode.nudge`, is the port's own
 * netcode under OT.R27 with no original). What it must not do is be undone by the mover's own rule.
 *
 * The mover's rule (LATER 1148; `FUN_005b0420` D:L467091-467103): a ground frame whose end finds no floor puts the body
 * back at its last hit. The last hit is taken afresh only when the body's x or z changed since the last ground move
 * (`groundFrameMove`), so a correction with dx and dz exactly 0 left the last hit at the uncorrected height, and the next
 * frame end over no floor put the body back DOWN: the lift undone, every time. A body the mover holds as on the ground is
 * neither marked nor stood by the head's mend (that is for a body in the air), so such a body stayed under the room's
 * floor. A correction moves the whole body, so the last hit moves with it -- as LATER 890 did for the airborne probe's.
 */

const quad = (pts: number[], path: string): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts),
});

/** A yard at y 0 for x <= 0; a balcony at y `TOP` over x >= 10; under the balcony, nothing. */
const TOP = 40;
const POLYS: WorldPoly[] = [
  quad([-200, 0, 200, 0, 0, 200, 0, 0, -200, -200, 0, -200], 'worldmodel/yard'),
  quad([10, TOP, 200, 200, TOP, 200, 200, TOP, -200, 10, TOP, -200], 'worldmodel/balcony'),
];
const OWNERS: CollisionOwner[] = POLYS.map((p, first) => ({ modelName: p.modelName, path: p.path, first, count: 1 }));
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };

const STILL = { forward: 0, right: 0, boost: false };
const RUN = { forward: 1, right: 0, boost: false };

const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
  return c;
};
const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); });

/** A match's page (a net tap set), its walker standing on the yard at (`x`, 0, 0). */
function page(x: number): { m: WalkMode; w: Walker } {
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  const m = new WalkMode(fly, () => undefined);
  made.push(m);
  m.setGround(packGround(PARAMS, POLYS, OWNERS), null);
  m.setNetTap(() => undefined);
  expect(m.respawn([x, 0, 0], 0)).toBe(true);
  const w = (m as unknown as { walker: Walker }).walker;
  for (let i = 0; i < 12; i++) w.tick(STILL);                   // at rest on the yard, its ground frames run
  expect(w.airborne).toBe(false);
  expect(w.state.y).toBeCloseTo(0, 6);
  return { m, w };
}
/** Six ticks: two game frames' ends at the least (a frame is two or three ticks). */
const frames = (w: Walker, wish = STILL): void => { for (let i = 0; i < 6; i++) w.tick(wish); };

describe('CORRECTION-UNDER-FLOOR: a correction moves the ground path\'s last hit with the body (synthetic, no game data)', () => {
  /** The body carried by a correction from the yard to under the balcony: on the ground by the mover, over no floor. */
  function under(): { m: WalkMode; w: Walker } {
    const { m, w } = page(-5);
    m.nudge(25, 0, 0);                                           // the room's correction: across, to x 20, 40 u under the balcony
    frames(w);
    expect(w.state.x).toBe(20);
    expect(w.airborne, 'the ground path does not drop a body with no floor under it (FUN_005b0420)').toBe(false);
    expect(w.state.vy).toBe(0);
    expect(w.state.y).toBeCloseTo(0, 6);
    return { m, w };
  }

  it('RED: a purely vertical correction (dx and dz exactly 0) of a grounded body over no floor is kept, not put back down', () => {
    const { m, w } = under();
    m.nudge(0, 6, 0);
    frames(w);
    expect(w.airborne).toBe(false);
    expect(w.state.x).toBe(20);
    expect(w.state.y, 'the lift stays through the frame ends that find no floor (the seventh head: 0, put back at the uncorrected last hit)').toBeCloseTo(6, 6);
  });

  it('RED: purely vertical corrections lift that body home -- onto the room\'s floor, and it stays there', () => {
    const { m, w } = under();
    let n = 0;
    for (; n < 12 && Math.abs(w.state.y - TOP) > 1e-6; n++) {   // the room's body stands at TOP; each ack's error is what is left
      m.nudge(0, Math.min(6, TOP - w.state.y), 0);
      frames(w);
    }
    expect(w.state.y, `on the balcony after ${n} corrections (the seventh head: 0 after 12)`).toBeCloseTo(TOP, 6);
    expect(w.airborne).toBe(false);
    frames(w); frames(w);
    expect(w.state.y, 'and kept').toBeCloseTo(TOP, 6);
    expect(w.state.x).toBe(20);
  });

  it('KEPT SO: on ordinary ground a purely vertical correction changes nothing the ground path does -- the same walk as a twin never corrected, at the floor\'s height', () => {
    const a = page(-150), b = page(-150);
    for (let i = 0; i < 7; i++) { a.w.tick(RUN); b.w.tick(RUN); }   // both walking the yard; seven ticks leave a frame part run
    a.m.nudge(0, 3, 0);                                          // under `groundTouchDistance`: the floor is still the body's
    for (let i = 0; i < 30; i++) {
      a.w.tick(RUN); b.w.tick(RUN);
      expect(a.w.state.x, `x at tick ${i}`).toBe(b.w.state.x);
      expect(a.w.state.z, `z at tick ${i}`).toBe(b.w.state.z);
    }
    expect(a.w.airborne).toBe(false);
    expect(a.w.state.y, 'back at the floor').toBeCloseTo(b.w.state.y, 9);
    expect(Math.hypot(a.w.state.x + 150, a.w.state.z), 'and it did walk').toBeGreaterThan(5);
  });

  it('KEPT SO: on ordinary ground at rest a purely vertical correction is taken back by the floor at the frame\'s end, as before', () => {
    const { m, w } = page(-150);
    m.nudge(0, 3, 0);
    frames(w);
    expect(w.airborne).toBe(false);
    expect(w.state.y, 'the body stands on its floor').toBeCloseTo(0, 6);
    expect(w.state.x).toBe(-150);
    expect(w.state.z).toBe(0);
  });
});
