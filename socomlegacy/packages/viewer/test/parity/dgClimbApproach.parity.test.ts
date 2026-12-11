import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FsAssetSource } from '@s2u/archive/node';
import { loadSimClips, loadSimMap } from '../../src/simMap';
import { Traversal } from '../../src/traversal';
import { groundPolygons, Walker, type WalkInput } from '../../src/walk';

/**
 * DG-CLIMB-SECOND-ROUTE (LATER 1620) beside DG-CLIMB (LATER 278): the ORIGINAL's own approach to Desert Glory's
 * `worldmodel/firstwall_climber1` corner, a case DG-CLIMB's root fix must keep (reading, pending review; a dev-disc test
 * of the port, its targets the capture's). DG-CLIMB-r0004 (a capture of the original running: r0004, PC 2, MP6, leg A
 * trial 1, the record's per-frame rows): after its turn in place the walk-in starts at feet (1264.581, 1926.960), yaw
 * -152.7, and goes straight in; the Cross frame's stored contact is the CENTRE record's (1268.820, 6.500, 1938.388) --
 * on the face's LEFT quad (the face is two coplanar quads split by the slanted edge (1269.91, 4.53, 1937.81) to
 * (1273.04, 29.98, 1936.13): at y 6.5 that edge is at x ~1270.15) -- the classifier's height 29.985 (PopBlend f12;
 * DG-CLASS-BP's press leg 29.983, Climb's (28, 32] band), and the climb ends ON TOP at (1268.725, 30.289, 1941.442).
 * The port from the same walk-start, pressed at its stop (30 ticks: its along-face place 11.28 against the original's
 * 11.29), stores the centre's contact on the left quad too and offers the high climb (h 29.98) onto the 30 u top -- its
 * end 1.3 u from the original's, its climb through the hang (3.65 s). [Open, named (LATER 1628): the port stops 6.66 off
 * the face where the original stops 5.75, and then SLIDES left along the face at ~0.84 u/s with the stick held, where
 * the original is held every frame; a press later than the stop therefore meets the face further left.] The owner's
 * spot (`later278Climb.parity.test.ts`, 2.43 off the face) puts the centre record on the RIGHT quad (column top 14.60),
 * which neither game reaches by walking in -- the original's walk freezes 5.75 off, the port's 6.66 (a stop-distance
 * departure, open with LATER 1620).
 *
 * Disc tier: the fixture `test-fixtures/RUN/MP6.ZDB` (with `MOTION_P.ZAR`), else `SOCOM_PC_ROOT`'s disc; without either
 * the suite SKIPS (a skip, never a pass).
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../../test-fixtures'));
const DISC = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT, 'game/disc') : null;
const has = (root: string | null): boolean => !!root && ['RUN/MP6.ZDB', 'RUN/MOTION_P.ZAR'].every((f) => existsSync(resolve(root, f)));
const ROOT = has(FIXTURES) ? FIXTURES : has(DISC) ? DISC : null;

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
/** DG-CLIMB-r0004 leg A: the walk-in's first frame (33351), after the turn in place. */
const START = { x: 1264.581, y: 1, z: 1926.96, yaw: -152.7 } as const;
const WALL = 'worldmodel/firstwall_climber1';
/** The face's slanted split, bottom to top. */
const SPLIT = { a: [1269.91, 4.53, 1937.81], b: [1273.04, 29.98, 1936.13] } as const;
/** The original's end on top (leg A, action 1). */
const END = { x: 1268.725, y: 30.289, z: 1941.442 } as const;

describe.skipIf(!ROOT)(`DG-CLIMB-SECOND-ROUTE: the original's walk-in to MP6's firstwall_climber1 corner (DG-CLIMB-r0004 leg A)${ROOT ? '' : ' (SKIPPED: no MP6 fixture and no SOCOM_PC_ROOT disc)'}`, () => {
  let offered: { kind: string; h: number } | null = null;
  let contact: { x: number; y: number; z: number; path: string; feetY: number } | null = null;
  let end: { x: number; y: number; z: number; kind: string } | null = null;

  beforeAll(async () => {
    const source = new FsAssetSource(ROOT!);
    const map = await loadSimMap(source, 'RUN/MP6.ZDB');
    const sim = await loadSimClips(source);
    const w = new Walker(map.grid), t = new Traversal(map.grid, groundPolygons(map.ground));
    w.driver = t;
    t.setClips(sim.clips, sim.table);
    w.actionRoots = sim.roots;
    expect(w.place(START.x, START.y, START.z)).toBe(true);
    w.state.yaw = START.yaw;
    w.tick(STILL);
    // Pressed at the port's stop (30 ticks), where its place along the face is the original's; leg A's own Cross came
    // 2.7 s after its stop with the body held, which the port's slide does not keep (LATER 1628).
    for (let i = 0; i < 30; i++) w.tick(FORWARD);
    const plan = (t as unknown as { plan: { kind: string; h: number } | null }).plan;
    const k = w.storedContact();
    offered = plan ? { kind: plan.kind, h: plan.h } : null;
    contact = k ? { x: k.x, y: k.y, z: k.z, path: k.poly.path ?? '', feetY: w.state.y } : null;
    if (!plan) return;
    t.action();
    for (let n = 0; n < 600; n++) {
      w.tick(FORWARD);
      if (t.state().kind === 'none' && n > 2) break;
    }
    end = { x: w.state.x, y: w.state.y, z: w.state.z, kind: t.state().kind };
  }, 60000);

  it("the stored contact is the centre record's, on the face's LEFT quad (the original's (1268.820, 6.500, 1938.388))", () => {
    expect(contact).not.toBeNull();
    expect(contact!.path).toBe(WALL);
    expect(contact!.y - contact!.feetY).toBeCloseTo(6.5, 2);             // the centre record's height
    // left of the split at the contact's height: the split's x there, interpolated bottom to top
    const f = (contact!.y - SPLIT.a[1]) / (SPLIT.b[1] - SPLIT.a[1]);
    expect(contact!.x).toBeLessThan(SPLIT.a[0] + f * (SPLIT.b[0] - SPLIT.a[0]));
  });

  it("the offer is the full climb, its height the original's 29.985 (DG-CLASS-BP: 29.983, Climb's (28, 32] band)", () => {
    expect(offered).not.toBeNull();
    expect(offered!.kind).toBe('high');
    expect(offered!.h).toBeGreaterThan(28);
    expect(offered!.h).toBeLessThanOrEqual(32);
    expect(offered!.h).toBeCloseTo(29.985, 1);
  });

  it("the press climbs onto the 30 u top, within 1.5 u of the original's end (1268.725, 30.289, 1941.442)", () => {
    expect(end).not.toBeNull();
    expect(end!.kind).toBe('none');
    expect(end!.y).toBeCloseTo(END.y, 0);
    expect(Math.hypot(end!.x - END.x, end!.z - END.z)).toBeLessThan(1.5);
  });
});

/**
 * DG-CLIMB-SPOT-r0004 (a capture of the original running: r0004, PC 2, MP6, 10 trials, with 2 more rest trials in
 * CLIMB-RATE-r0004 -- 12 in all; the stop-free rest trial's per-frame rows): the owner's spot itself. Teleported to feet (1270, 0.5, 1935), yaw -152.3, still, the rifle lowered: the
 * stored contact is the centre record's (1271.13, 6.500, 1937.15) on the face's RIGHT quad (9 of the 10; the tenth's on
 * the climber wall at y 19.39), the classifier's h
 * 14.47-14.51 (the crate/medium band, research 86 s3.3; the hang's pushes never reached). Cross with the stick at rest:
 * the climb dips to y -1.7, rises, crosses the face's plane at y ~12.6 and stands 2.17 behind it at y 13.79 (the frame
 * before the end), then at the clip's phase 0.97 snaps the feet +16.1 straight up onto the top: (1272.362, 29.938,
 * 1938.460), x/z within 0.75. So the passage behind the face is the original's own, and the end on top is what holds.
 * [Open, measured, not scored: the port backs off to 5.66 in front of the face before rising where the original reaches
 * 3.93, and the port's feet do not dip below 0 where the original's go to -1.705.]
 * The climb's length agrees: the original's 37 frames are the game's 30 Hz frames (CLIMB-RATE-r0004: the frame
 * counter 0x004a7cd0, dt 0.033367; this spot 1.216 s game time, MP2's pure crate climb 1.15-1.19 s), the port's 73
 * ticks at 60 Hz 1.22 s. [Open, named (LATER 1627): in 2 of 12 trials at yaw -152.2 / -152.5 the original's stored
 * contact was on the climber wall at y 19.39-19.40 -- the head line's height -- and the press took Stand -> Hang (33 ->
 * 34), held low at y 6.31 with the stick at rest. The head line's height agrees (HEAD-HEIGHT-r0004, an offline rebuild of
 * the head chain: lowered 17.37 + 2 = 19.37; the port's idle 17.39 + 2 = 19.39), so what differs is the tie: both records
 * meet the face at the same distance from their starts, and the port's centre always wins it (`storeContact`'s strict
 * `<`), the original's head line in 2 of 12.]
 */
describe.skipIf(!ROOT)(`DG-CLIMB-SECOND-ROUTE: the owner's spot, teleported still, the press at rest (DG-CLIMB-SPOT-r0004)${ROOT ? '' : ' (SKIPPED: no MP6 fixture and no SOCOM_PC_ROOT disc)'}`, () => {
  /** The face's plane through the original's contact, n (-0.471, 0, -0.882): + behind the face. */
  const behind = (x: number, z: number): number => -((x - 1271.13) * -0.471 + (z - 1937.15) * -0.882);
  let h = NaN, contact: { x: number; y: number; z: number; feetY: number } | null = null;
  let deepest = -Infinity, end: { x: number; y: number; z: number; kind: string } | null = null;

  beforeAll(async () => {
    const source = new FsAssetSource(ROOT!);
    const map = await loadSimMap(source, 'RUN/MP6.ZDB');
    const sim = await loadSimClips(source);
    const w = new Walker(map.grid), t = new Traversal(map.grid, groundPolygons(map.ground));
    w.driver = t;
    t.setClips(sim.clips, sim.table);
    w.actionRoots = sim.roots;
    expect(w.place(1270, 0.5, 1935)).toBe(true);
    w.state.yaw = -152.3;
    for (let i = 0; i < 45; i++) w.tick(STILL);                         // ~1.5 s settled, as the trial
    const k = w.storedContact();
    contact = k ? { x: k.x, y: k.y, z: k.z, feetY: w.state.y } : null;
    h = (t as unknown as { plan: { h: number } | null }).plan?.h ?? NaN;
    t.action();
    for (let n = 0; n < 600; n++) {
      w.tick(STILL);
      if (t.state().kind !== 'none' && w.state.y < 29) deepest = Math.max(deepest, behind(w.state.x, w.state.z));
      if (t.state().kind === 'none' && n > 2) break;
    }
    for (let n = 0; n < 10; n++) w.tick(STILL);                          // settled on the top
    end = { x: w.state.x, y: w.state.y, z: w.state.z, kind: t.state().kind };
  }, 60000);

  it("the contact is the centre record's on the RIGHT quad (1271.13, 6.5, 1937.15), h in the original's 14.47-14.51 band within 0.2", () => {
    expect(contact).not.toBeNull();
    expect(contact!.x).toBeCloseTo(1271.13, 1);
    expect(contact!.z).toBeCloseTo(1937.15, 1);
    expect(contact!.y - contact!.feetY).toBeCloseTo(6.5, 2);
    expect(h).toBeGreaterThan(14.47 - 0.2);
    expect(h).toBeLessThan(14.51 + 0.2);
  });

  it("the climb passes behind the face as the original's does (2.17 at its deepest), within 0.5", () => {
    expect(deepest).toBeGreaterThan(2.17 - 0.5);
    expect(deepest).toBeLessThan(2.17 + 0.5);
  });

  it("it ends ON TOP within 0.5 of the original's (1272.362, 29.938, 1938.460)", () => {
    expect(end!.kind).toBe('none');
    expect(Math.hypot(end!.x - 1272.362, end!.y - 29.938, end!.z - 1938.46)).toBeLessThan(0.5);
  });
});
