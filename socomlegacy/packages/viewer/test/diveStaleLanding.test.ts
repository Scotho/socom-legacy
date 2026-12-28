// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { groundPolygons, packGround, type GroundData, type Walker, type WalkInput } from '../src/mover';
import { Traversal } from '../src/traversal';
import { WalkMode } from '../src/walk';

/**
 * LATER 1816, the open finding on #1110's forward (62127889ef; the main controller's review of record, BATCH row 8: "a
 * stale `landing_.dived` flag"; simulation track, guarded: movement; reading, pending review). F-A (76fd72df56) lets a
 * release (`Walker.setAirborne(true)`, no `vy`) of a prone body on the floor whose last landing was a dive's leave it
 * where it lies -- for the dive's own post-landing slide, where the original never lifts the corpse. But the walker's
 * last landing lives until the body next leaves the floor or is placed, so F-A also caught a body whose dive had long
 * ended: lying, crawling, stood up and dived again on the flat. A death in that SECOND dive's slide (the traversal busy,
 * so `WalkMode.setDead` releases it) took F-A's return -- no slide stop, no action end, no hold end, not in the air --
 * where the same dive by a body whose last landing was not a dive's takes the ordinary release. The stale flag must not
 * change the outcome: F-A holds only while the dive its landing came from is still under way (the dive ends down and at
 * rest, `Traversal.diveTick`, decomp 418158-418167).
 *
 * Synthetic ledge; the page's walk; no clips loaded.
 */

const PARAMS = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const H = 45;

function quad(path: string, y: number, z0: number, z1: number): WorldPoly {
  return {
    modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, y, z1, 1000, y, z1, 1000, y, z0, -1000, y, z0]),
  };
}
/** A floor `H` high for z >= 0 and one at 0 beyond the edge (z < 0). */
function ledge(): GroundData {
  const polys = [quad('worldmodel/upper', H, 0, 1000), quad('worldmodel/lower', 0, -1000, 0)];
  return packGround(PARAMS, polys, polys.map((q, k) => ({ modelName: q.modelName, path: `${q.path}${k}`, first: k, count: 1 })));
}
const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};

/** The page's walk on the ledge with the traversal's moves, spawned at z `z` on the upper floor facing the edge (-z). */
function page(z: number): { mode: WalkMode; w: Walker; t: Traversal } {
  const mode = new WalkMode(new FlyCamera(canvas()), () => undefined);
  mode.setGround(ledge(), null);
  mode.useTraversal((walker, g) => new Traversal(walker.grid, groundPolygons(g)));
  expect(mode.respawn([0, H, z], 0)).toBe(true);
  const w = mode['walker'] as Walker, t = mode.traversal() as Traversal;
  w.state.yaw = 0;
  return { mode, w, t };
}

/** Runs 60 ticks, dives on the floor, and slides 3 ticks: the dive under way, never off the floor. */
function diveOnTheFlat(w: Walker, t: Traversal): void {
  for (let i = 0; i < 60; i++) w.tick(FORWARD);
  expect(t.dive(w), 'the dive').toBe(true);
  for (let i = 0; i < 3; i++) w.tick(STILL);
  expect(t.inDive(), 'the dive under way').toBe(true);
  expect(w.airborne, 'on the floor').toBe(false);
  expect(w.stance).toBe('prone');
}

/** What the death's release left: in the air, the action on top, the last landing kept. */
function released(w: Walker): { airborne: boolean; action: string | null; landingKept: boolean } {
  return { airborne: w.airborne, action: w.action?.name ?? null, landingKept: w.landing !== null };
}

describe("LATER 1816, F-A's stale landing: a dive long ended does not keep its landing's release exception", () => {
  it('a body dived off a ledge, came to rest, crawled, stood and dived again on the flat: a death in that slide (WalkMode.setDead) takes the same release as the same dive by a body whose last landing was no dive\'s', () => {
    // The twin: a dive on the flat by a body never landed (placed at the spawn): F-A never applies.
    const twin = page(900);
    diveOnTheFlat(twin.w, twin.t);
    expect(twin.w.landing, 'no landing since the spawn').toBeNull();
    twin.mode.setDead(true);
    const expected = released(twin.w);

    // The stale body: the dive off the edge, landed alive, the dive's own end down and at rest.
    const { mode, w, t } = page(120);
    for (let i = 0; i < 600 && w.state.z > 30; i++) w.tick(FORWARD);
    expect(t.dive(w), 'the first dive').toBe(true);
    let landed = false;
    for (let i = 0; i < 400 && !landed; i++) { const was = w.airborne; w.tick(STILL); landed = was && !w.airborne; }
    expect(landed, 'landed').toBe(true);
    const first = w.landing;
    expect(first?.dived, "the dive's landing").toBe(true);
    for (let i = 0; i < 600 && t.inDive(); i++) w.tick(STILL);
    expect(t.inDive(), 'the dive ended at rest').toBe(false);
    for (let i = 0; i < 10; i++) w.tick(FORWARD);                // a crawl
    w.stance = 'stand';
    diveOnTheFlat(w, t);
    expect(w.landing, 'still the first dive\'s landing: the body never left the floor').toBe(first);
    mode.setDead(true);                                          // the net client's kill on the page's own body
    expect(t.inDive(), 'the death drops the second dive').toBe(false);
    expect(released(w), "the ordinary release, as the twin's").toEqual(expected);
  });
});
