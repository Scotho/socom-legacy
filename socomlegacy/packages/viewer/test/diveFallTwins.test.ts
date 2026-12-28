// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { groundPolygons, packGround, type GroundData, type Walker, type WalkInput } from '../src/mover';
import { applyKnock, blastKnock } from '../src/net/blast';
import { Traversal } from '../src/traversal';
import { WalkMode } from '../src/walk';

/**
 * LATER 1816, F1's two twins (the review of record of #1110's F1; the main controller's R3180; simulation track;
 * reading, pending review). Since #1110 the dive is current in the air, so two more paths ask the traversal to drop a
 * move under way while the walker's own fall carries the body -- and `Traversal.reset(w)` put that body on the floor
 * where it was (`Walker.setAirborne(false)`): the fall speed zeroed, the body grounded in mid-air.
 *
 * (a) The dying page's own death: `WalkMode.setDead` -> `Traversal.reset(w)` -> `Walker.setAirborne(true)`. The
 *     original's death writes neither the kept velocity nor the fall speed (`FUN_005a2490` D:L459768-459817, its pop
 *     `FUN_0058a4d0` D:L446751-446781, the overlay completion `FUN_005a5da0` D:L461651-461758), and `FUN_0059b440` runs
 *     for a corpse (D:L466809, before the living guard at D:L466816): the corpse falls on, as the room's does (F1).
 * (b) A blast on a living diver in the air: the port lays `Prone cover` (`blastKnock`: the diver's posture is prone)
 *     -> `releaseMove(..., false)` -> `Traversal.reset(w)`. The original's knock writes no flight on its `Prone cover`
 *     branch (`FUN_0057e770` D:L441003-441038) -- but by the reading it never takes that branch for a diver: the dive's
 *     press sets the posture word to 6 (D:L440898) and the branch asks for 2 (D:L441003), so it lays the knock's fall
 *     with the knock's velocity (D:L441040-441078). That departure is `blastKnock`'s (`DIVE_KNOCK_READING`, named, not
 *     cured here); what this holds is the flight: the body is not stopped in mid-air.
 * Synthetic ledges; the page's walk (a) and the shared knock (b); no clips loaded.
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
/** A floor `h` high for z >= 0 and one at 0 beyond the edge (z < 0). */
function ledge(h: number): GroundData {
  const polys = [quad('worldmodel/upper', h, 0, 1000), quad('worldmodel/lower', 0, -1000, 0)];
  return packGround(PARAMS, polys, polys.map((q, k) => ({ modelName: q.modelName, path: `${q.path}${k}`, first: k, count: 1 })));
}
const LEDGE: GroundData = ledge(H);
const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};

/** The page's walk on the ledge with the traversal's moves, spawned at z 120 facing the edge (-z). */
function page(ground: GroundData = LEDGE, h = H): { mode: WalkMode; w: Walker; t: Traversal } {
  const mode = new WalkMode(new FlyCamera(canvas()), () => undefined);
  mode.setGround(ground, null);
  mode.useTraversal((walker, g) => new Traversal(walker.grid, groundPolygons(g)));
  expect(mode.respawn([0, h, 120], 0)).toBe(true);
  const w = mode['walker'] as Walker, t = mode.traversal() as Traversal;
  w.state.yaw = 0;
  return { mode, w, t };
}

/** Runs to z 30, dives, and ticks until the body has been 6 ticks in the air (the dive carried it off the edge). */
function diveIntoTheAir(w: Walker, t: Traversal): void {
  for (let i = 0; i < 600 && w.state.z > 30; i++) w.tick(FORWARD);
  expect(t.dive(w), 'the dive').toBe(true);
  let air = 0;
  for (let i = 0; i < 240 && air < 6; i++) { w.tick(STILL); if (w.airborne) air++; }
  expect(air, 'in the air').toBe(6);
  expect(t.inDive(), 'the dive is current in the air').toBe(true);
}

/** Ticks to the landing: the ticks it took and every airborne tick's fall speed. */
function toLanding(w: Walker): { ticks: number; vys: number[] } {
  const vys: number[] = [];
  let n = 0;
  while (w.airborne && n < 600) { w.tick(STILL); n++; if (w.airborne) vys.push(w.state.vy); }
  expect(w.airborne, 'landed').toBe(false);
  return { ticks: n, vys };
}

/** The living dive's own flight from the same point: the contact tick and speed a body not stopped must meet. */
function reference(): { ticks: number; speed: number } {
  const { w, t } = page();
  diveIntoTheAir(w, t);
  const r = toLanding(w);
  return { ticks: r.ticks, speed: w.landing!.speed };
}

function fallsOn(vyAt: number, vys: readonly number[]): void {
  let last = vyAt;
  for (const vy of vys) { expect(vy, 'never slowed: gravity goes on').toBeLessThanOrEqual(last + 1e-9); last = vy; }
}

describe("LATER 1816, F1's twins: a move dropped over the dive's fall leaves the flight to the walker (Traversal.reset)", () => {
  it("(a) the dying page's own death in the dive's fall (WalkMode.setDead): the corpse falls on, the fall speed kept, and lands on the living dive's contact tick and speed", () => {
    const ref = reference();
    const { mode, w, t } = page();
    diveIntoTheAir(w, t);
    const vyAt = w.state.vy;
    expect(vyAt, 'falling').toBeLessThan(0);
    mode.setDead(true);                                          // the net client's kill on the page's own body
    expect(t.inDive(), 'the death drops the dive').toBe(false);
    expect(w.airborne, 'still in the air').toBe(true);
    expect(w.state.vy, 'the fall speed kept at the death').toBe(vyAt);
    const run = toLanding(w);
    fallsOn(vyAt, run.vys);
    expect(run.ticks, "the living dive's contact tick").toBe(ref.ticks);
    expect(w.landing!.speed).toBeCloseTo(ref.speed, 6);
    expect(w.landing!.dived, 'the death popped the dive: not its landing').toBe(false);
    expect(w.state.y, 'on the lower floor').toBeLessThan(1);
  });

  /**
   * Under the port's `Prone cover` in the air (`DIVE_KNOCK_READING`) the flight is the walker's again, and its air tick
   * runs the airborne branch as read: a living body in the air with neither the launch nor the fall on top -- `Prone
   * cover` is not among the branch's refusals (D:L466816-466829) -- is pushed `Jump fall` with the flag
   * (D:L466956-466969; `FALL_FLAG_AIR_PUSH_READING`), so it lands one game frame after the dive's unflagged fall, at
   * that frame's speed (research 151 s10). Downstream of the named departure: the original's diver takes the knock's
   * fall instead (the reading's doc).
   */
  it("(b) a blast on a living diver in the air (the port's Prone cover knock): the body is not stopped in mid-air -- still airborne, the fall speed kept, gravity on, landing on the lower floor", () => {
    const ref = reference();
    const { w, t } = page();
    diveIntoTheAir(w, t);
    const vyAt = w.state.vy;
    const s = w.state;
    const knock = blastKnock({ feet: [s.x, s.y, s.z], posture: w.posture, yaw: s.yaw }, [s.x, s.y + 20, s.z + 40], { explosionRadius: 400 }, 30);
    expect(knock?.fall, "the port's knock for a diver (DIVE_KNOCK_READING)").toBe('proneCover');
    expect(applyKnock(w, t, knock!)).toBe(true);
    expect(t.inDive(), 'the knock drops the dive').toBe(false);
    expect(w.airborne, 'still in the air').toBe(true);
    expect(w.state.vy, 'the fall speed kept at the knock').toBe(vyAt);
    expect(w.action?.name).toBe('proneCover');
    const actions = new Set<string>();
    const vys: number[] = [];
    let n = 0;
    while (w.airborne && n < 600) { w.tick(STILL); n++; if (w.airborne) { vys.push(w.state.vy); actions.add(w.action?.name ?? 'none'); } }
    expect(w.airborne, 'landed').toBe(false);
    fallsOn(vyAt, vys);
    expect(actions.has('fall'), 'the air push over Prone cover (D:L466956-466969)').toBe(true);
    // The flagged fall: lifted on the contact frame, landed one game frame (two ticks) on, at + g dt (research 151 s10).
    expect(n, "one game frame after the living dive's contact").toBe(ref.ticks + 2);
    expect(w.landing!.speed).toBeCloseTo(ref.speed + 235 * (525 / 15734), 6);
    expect(w.state.y, 'on the lower floor').toBeLessThan(1);
  });
});

/**
 * LATER 1816, F-A of the second reader on 462267b676 (reading, pending review), the dying page's half: the page has no
 * `fallKills` (its health is the room's word), so it lands a fatal dive alive -- the dive's landing, no clip -- and the
 * dive goes on sliding on the floor; the room's fall kill comes a round trip later (`setDead(true, { fall: true })`),
 * finds the dive under way and released it: `Traversal.reset(w)` then `setAirborne(true)` took the body off the floor
 * afresh, and it landed again in `land`, standing. The original's death writes no flight (`FUN_005a2490`
 * D:L459768-459817) and pops the dive (its pop `FUN_0058a4d0`, D:L446762-446767): the body never leaves the floor.
 */
describe("LATER 1816 F-A, the dying page: a fall death heard during the dive's slide leaves the corpse on the floor", () => {
  it('a dive off a 100 u edge landed alive by the page, the room\'s fall kill 3 ticks into the slide: never in the air again, not stood up, no landing clip', () => {
    const { mode, w, t } = page(ledge(100), 100);
    for (let i = 0; i < 600 && w.state.z > 30; i++) w.tick(FORWARD);
    expect(t.dive(w)).toBe(true);
    let landed = false;
    for (let i = 0; i < 400 && !landed; i++) { const was = w.airborne; w.tick(STILL); landed = was && !w.airborne; }
    expect(landed, 'landed').toBe(true);
    expect(w.landing!.dived).toBe(true);
    for (let i = 0; i < 3; i++) w.tick(STILL);
    expect(t.inDive(), 'still sliding').toBe(true);
    const landing = w.landing;
    mode.setDead(true, { fall: true });                          // the room's kill, how 'fall'
    let airborne = w.airborne ? 1 : 0;
    const actions = new Set<string>();
    for (let i = 0; i < 120; i++) { w.tick(STILL); if (w.airborne) airborne++; actions.add(w.action?.name ?? 'none'); }
    expect(airborne, 'the corpse never leaves the floor').toBe(0);
    expect(w.landing, 'no second landing').toBe(landing);
    expect(actions.has('land') || actions.has('fall'), 'no take-off and no landing clip').toBe(false);
    expect(w.stance, 'not stood up').not.toBe('stand');
    expect(w.state.y, 'on the lower floor').toBeLessThan(1);
  });
});
