import { describe, expect, it } from 'vitest';
import { buildGrid, SEAL_TUNING, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { Traversal, Walker, type WalkInput } from '../src/sim';
import { releaseMove } from '../src/net/blast';
import { DIVE_KEYS } from '../src/rootTilt';
import { TRAVERSAL_CLIP } from '../src/traversal';

/**
 * LATER 1816 (R4P-104 review F4; research 151 s3.4; simulation track; reading, pending review): a dive carried off an
 * edge lands as the DIVE's landing, which pushes no clip and writes no stance for a living body. The dispatcher at the
 * contact (r0001 `FUN_005af930`, D:L466908-466914; r0004 0x5b5ce4-0x5b5cfc) sends a body with `dive_to_prone`
 * (`DAT_003def08`) current to `FUN_00580360` (r0004 0x585900) and not to the ordinary landing `FUN_005af590`; the
 * airborne branch pushes no `Jump fall` over the dive (`FUN_005af930` D:L466729-467017; the atlas's matched tree,
 * `CZSealBody::PostCheckDIDown`), so the dive is still current at a contact inside
 * its clip (16 keys at playback 1.6: 1.5 s from the press). `FUN_00580360` takes the fall's damage at x 1.2 and, ALIVE,
 * returns with nothing pushed (D:L441948); only the dead branch pops the stack and pushes its clip (D:L441930-441946).
 * The ordinary landing's stance write to stand (LATER 1349, `LANDING_STANCE_READING`) is therefore not the dive's.
 * A player's report (2026-12-14): "when diving off it puts you in stand then goes to prone after" -- the port landed the
 * dive through the ordinary landing: `land` (`seal_land_soft`), the stance stand with prone pending for 19 frames, then
 * `standToProne`. The control: a crawl off the same edge is the ordinary landing and still stands (LATER 1349).
 * Unread, not held here: a dive whose fall outlasts its clip (contact over 1.5 s after the press), where the original's
 * dive would be over in the air and its landing the ordinary one.
 */

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };

function quad(path: string, y: number, z0: number, z1: number): WorldPoly {
  return {
    modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, y, z1, 1000, y, z1, 1000, y, z0, -1000, y, z0]),
  };
}

/** A floor `h` high for z >= 0 and one at 0 beyond the edge (z < 0); the body faces -z, toward the edge. */
function ledge(h: number): { w: Walker; t: Traversal } {
  const polys = [quad('worldmodel/upper', h, 0, 1000), quad('worldmodel/lower', 0, -1000, 0)];
  const owners: CollisionOwner[] = polys.map((q, k) => ({ modelName: q.modelName, path: `${q.path}${k}`, first: k, count: 1 }));
  const grid = buildGrid(PARAMS, [], [], polys, owners);
  const w = new Walker(grid), t = new Traversal(grid, polys);
  w.driver = t;
  w.state.yaw = 0;
  return { w, t };
}

/** Runs at the edge from z 120 and dives at z 30, so the dive's carry takes the body off the edge. */
function diveOff(h: number): { w: Walker; t: Traversal } {
  const { w, t } = ledge(h);
  expect(w.place(0, h + 20, 120)).toBe(true);
  w.settle();
  for (let i = 0; i < 600 && w.state.z > 30; i++) w.tick(FORWARD);
  expect(t.dive(w)).toBe(true);
  return { w, t };
}

/**
 * Ticks `input` for 4 s; the stances seen, the first landing (the tick it came on, its record) and the ground state the
 * landing tick leaves (the animator draws the standing locomotion for a `stand` one: `./animator`, the ground's play).
 */
function run(w: Walker, input: WalkInput): {
  stances: Set<string>; landedAt: number; landing: Walker['landing']; airTicks: number; landedGround: string | null;
} {
  const stances = new Set<string>();
  let landedAt = -1, airTicks = 0, landing: Walker['landing'] = null, landedGround: string | null = null;
  for (let i = 0; i < 240; i++) {
    const wasAir = w.airborne;
    w.tick(input);
    stances.add(w.stance);
    if (w.airborne) airTicks++;
    if (wasAir && !w.airborne && landedAt < 0) { landedAt = i; landing = w.landing; landedGround = w.ground.state; }
  }
  return { stances, landedAt, landing, airTicks, landedGround };
}

describe('LATER 1816: a dive carried off an edge lands as the dive -- no landing clip, no forced stand', () => {
  it('off a 15 u edge, the stick let go at the dive: prone on every tick, and the landing pushes no clip', () => {
    const { w } = diveOff(15);
    const r = run(w, STILL);
    expect(r.airTicks, 'the dive carried the body off the edge').toBeGreaterThan(0);
    expect(r.landedAt, 'it landed').toBeGreaterThanOrEqual(0);
    expect(r.landedAt / 60, 'inside the dive clip (1.5 s from the press)').toBeLessThan(1.5);
    expect(r.landing!.dived, "the landing is the dive's").toBe(true);
    expect(r.landing!.clip).toBeNull();
    expect([...r.stances]).toEqual(['prone']);
    // No clip, and no frame of the run the dive was pressed from: the dive owned the ground word from its press, so the
    // take-off's (`groundBefore`) is that run's, a standing one.
    expect(r.landedGround, 'the landing tick draws no standing locomotion').not.toBe('stand');
  });

  it('off an edge high enough for a hard landing, alive: still no clip and prone throughout', () => {
    const { w } = diveOff(45);
    const r = run(w, STILL);
    expect(r.landing!.dived).toBe(true);
    expect(r.landing!.speed, 'over the hard landing rate').toBeGreaterThan(SEAL_TUNING.landHardFallRate);
    expect(r.landedAt / 60, 'inside the dive clip (1.5 s from the press)').toBeLessThan(1.5);
    expect(r.landing!.clip).toBeNull();
    expect([...r.stances]).toEqual(['prone']);
  });

  it('a dive landing that kills still plays its death clip (the dead branch, D:L441930-441946)', () => {
    const { w } = diveOff(45);
    w.fallKills = () => true;
    const r = run(w, STILL);
    expect(r.landing!.dived).toBe(true);
    expect(r.landing!.clip).toBe('landDeath');
  });

  it('control (LATER 1349): a crawl off the same edge, the stick let go in the air, stands with prone pending, then prone', () => {
    const { w } = ledge(15);
    expect(w.place(0, 35, 30)).toBe(true);
    w.settle();
    w.changeStance('prone');
    for (let i = 0; i < 180; i++) w.tick(STILL);
    expect(w.stance).toBe('prone');
    let off = false, at: { stance: string; pending: string | null } | null = null;
    for (let i = 0; i < 600 && at === null; i++) {
      const wasAir = w.airborne;
      if (w.airborne) off = true;
      w.tick(off ? STILL : FORWARD);
      if (wasAir && !w.airborne) at = { stance: w.stance, pending: w.pendingStance };
    }
    expect(at).toEqual({ stance: 'stand', pending: 'prone' });
    expect(w.landing!.dived).toBe(false);
    expect(w.landing!.clip).toBe('land');
    let back = -1;
    for (let i = 0; i < 120 && back < 0; i++) { w.tick(STILL); if (w.stance === 'prone') back = i; }
    expect(back).toBeGreaterThan(0);
  });
});

/**
 * LATER 1816, the air (the player's look at the fix, 2026-12-14: "the fall is off" -- upright in the air): the original
 * keeps the dive through the fall. The body's tick pops the dive only on the ground with its kept velocity spent (r0001
 * `CZSealBody` tick, the atlas's matched tree `seal.cpp`: the dive current, not airborne, `+0x1350` zero; the port's
 * DIVE end, decomp 418158-418167); the airborne branch pushes no `Jump fall` while the dive is current
 * (`PostCheckDIDown`); and `ComputeNextPosition` (`FUN_0054d9a0`) moves the body at the kept `+0x1350` in the air and
 * runs it down at 150 a second only when not airborne. So in the air the dive's clip plays on, no fall clip, the carry
 * kept whole; on the floor the dive goes on, bled, and ends at rest. The port ended the dive at the edge: the walker's
 * `Jump fall` (`seal_runningjump_in_air`, upright) drew the fall.
 */
describe('LATER 1816: in the air the dive goes on -- its clip, no fall clip, the carry kept; it ends on the floor at rest', () => {
  type Row = { air: boolean; dive: boolean; clip: string | null; action: string | null; speed: number };
  function trace(w: Walker, t: Traversal, n: number): Row[] {
    const rows: Row[] = [];
    for (let i = 0; i < n; i++) {
      w.tick(STILL);
      rows.push({ air: w.airborne, dive: t.inDive(), clip: t.pose()?.clip ?? null, action: w.action?.name ?? null, speed: Math.hypot(w.state.vx, w.state.vz) });
    }
    return rows;
  }

  it('every airborne tick of a dive off a 15 u edge: the dive current, its clip drawn, no `fall` action', () => {
    const { w, t } = diveOff(15);
    const rows = trace(w, t, 240);
    const air = rows.filter((r) => r.air);
    expect(air.length, 'the dive carried the body off the edge').toBeGreaterThan(5);
    expect(air.filter((r) => !r.dive), 'the dive is current in the air').toEqual([]);
    expect(air.filter((r) => r.clip !== TRAVERSAL_CLIP.dive), 'the dive clip is drawn in the air').toEqual([]);
    expect(air.filter((r) => r.action !== null), 'no action pushed over the dive in the air').toEqual([]);
  });

  it('the carry is kept whole in the air, then bled on the floor until the dive ends at rest, prone', () => {
    const { w, t } = diveOff(15);
    const rows = trace(w, t, 240);
    const first = rows.findIndex((r) => r.air), landed = rows.findIndex((r, i) => i > first && !r.air);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(landed).toBeGreaterThan(first);
    const take = rows[first]!.speed;
    expect(take, 'moving at the take-off').toBeGreaterThan(30);
    for (const r of rows.slice(first, landed)) expect(r.speed).toBeCloseTo(take, 6);
    expect(rows[landed]!.dive, 'the dive goes on after the landing').toBe(true);
    const end = rows.findIndex((r, i) => i > landed && !r.dive);
    expect(end, 'the dive ends').toBeGreaterThan(landed);
    expect(rows[end]!.speed, 'at rest').toBe(0);
    for (let i = landed + 1; i < end; i++) expect(rows[i]!.speed).toBeLessThanOrEqual(rows[i - 1]!.speed + 1e-9);
    expect(w.stance).toBe('prone');
    expect(w.airborne).toBe(false);
  });
});

/**
 * LATER 1816, F1 of the review of record of #1110 (2026-12-15; simulation track; reading, pending review): a death in the
 * dive's fall. The dive is current in the air, so `Room.kill` (and the blast's knock) find a move under way and release
 * it (`releaseMove` -> `Walker.setAirborne(true)`); that put the body in the air afresh -- the fall speed, the air clock
 * and the last hit reset where it died -- and the corpse stopped in mid-air. The original's death writes neither the
 * kept velocity nor the fall speed (`FUN_005a2490` D:L459768-459817, its pop `FUN_0058a4d0` D:L446751-446781 and the
 * overlay completion `FUN_005a5da0` D:L461651-461758), and the airborne branch's gravity and floor test run for a dead
 * body as for a living one (`FUN_0059b440` at D:L466808-466810, before the living guard at D:L466816): the corpse falls
 * on. The death's pop takes the dive off the stack (D:L446762-446767), so at the contact the dive test (D:L466887) finds
 * none: the landing is not the dive's. Synthetic ledges; the room's own lines (`releaseMove`, then `dead`).
 */
describe('LATER 1816 F1: a diver killed in the dive\'s fall falls on and lands dead, not stopped in mid-air', () => {
  /** Ticks STILL until the body has been `n` ticks in the air (the dive carried it off the edge). */
  function intoTheAir(w: Walker, n: number): void {
    let air = 0;
    for (let i = 0; i < 240 && air < n; i++) { w.tick(STILL); if (w.airborne) air++; }
    expect(air, 'in the air').toBe(n);
  }
  /** Ticks STILL to the landing: the ticks it took, and every airborne tick's fall speed. */
  function toLanding(w: Walker): { ticks: number; vys: number[] } {
    const vys: number[] = [];
    let n = 0;
    while (w.airborne && n < 600) { w.tick(STILL); n++; if (w.airborne) vys.push(w.state.vy); }
    expect(w.airborne, 'landed').toBe(false);
    return { ticks: n, vys };
  }

  it('killed 6 ticks into the fall off a 45 u edge: the flight goes on unbroken -- the fall speed never reset, the same contact tick, speed and place as the living dive', () => {
    const alive = diveOff(45);
    intoTheAir(alive.w, 6);
    const ref = toLanding(alive.w);

    const { w, t } = diveOff(45);
    intoTheAir(w, 6);
    expect(t.inDive(), 'the dive is current in the air').toBe(true);
    const vyAtDeath = w.state.vy;
    expect(vyAtDeath, 'falling at the death').toBeLessThan(0);
    expect(releaseMove(w, t), 'the dive is the move under way').toBe(true);   // Room.kill's lines
    w.dead = true;
    expect(t.inDive(), 'the death pops the dive (D:L446762-446767)').toBe(false);
    expect(w.airborne, 'still in the air').toBe(true);
    expect(w.state.vy, 'the fall speed kept at the death').toBe(vyAtDeath);
    const run = toLanding(w);
    let last = vyAtDeath;
    for (const vy of run.vys) { expect(vy, 'never slowed: gravity goes on').toBeLessThanOrEqual(last + 1e-9); last = vy; }
    expect(run.ticks, 'the living dive\'s contact tick').toBe(ref.ticks);
    expect(w.landing!.speed).toBeCloseTo(alive.w.landing!.speed, 6);
    expect(w.state.x).toBeCloseTo(alive.w.state.x, 6);
    expect(w.state.z).toBeCloseTo(alive.w.state.z, 6);
    expect(w.state.y).toBeCloseTo(alive.w.state.y, 6);
    // Not the dive's landing (the dive was popped by the death; D:L466887): the port's corpse landing over the hard
    // rate, `Land forward` (`FUN_005af590`'s class 3 for a body with the alive bit clear, D:L466658-466660).
    expect(w.landing!.dived).toBe(false);
    expect(w.landing!.speed, 'over the hard landing rate').toBeGreaterThan(SEAL_TUNING.landHardFallRate);
    expect(w.landing!.clip).toBe('landDeath');
  });
});

/**
 * LATER 1816, F2 of the review of record of #1110 (`DIVE_AIR_END_READING`, `Traversal.diveTick`; research 86 s6.1 and
 * s7.2; reading, pending review): a dive whose fall outlasts its clip (`seal_dive2prone`, a one-shot of 1.6 x (15/16)^2 =
 * 1.406 s from the press, research 86 s6.1; the fallback shape's here). Reachable alive: a long slide to the edge, then
 * a fall the dive's landing survives (the review: about 83 u). None of the dive's own rules ends it in the air
 * (D:L418158-418167, D:L466957-466958); whether the body tick's general end of the action on top ends it at its clip's
 * end (D:L418172-418203) is unread. The port's reading, held here as built: current to the floor, its clip held at its
 * last key, the landing the dive's (no clip, prone kept), then bled and ended at rest.
 */
describe('LATER 1816 F2: a dive whose fall outlasts its clip stays the dive to the floor (DIVE_AIR_END_READING, as built)', () => {
  it('pressed 42 u short of an 80 u edge: contact after the clip\'s 1.406 s; the dive current on every airborne tick, its clip held at the last key; the landing the dive\'s; prone throughout', () => {
    const { w, t } = ledge(80);
    expect(w.place(0, 100, 160)).toBe(true);
    w.settle();
    for (let i = 0; i < 600 && w.state.z > 42; i++) w.tick(FORWARD);
    expect(t.dive(w)).toBe(true);
    const clipSeconds = 1.6 * (15 / 16) ** 2;
    const stances = new Set<string>();
    const air: { dive: boolean; clip: string | null; frame: number | null; action: string | null }[] = [];
    let ticks = 0, landedAt = -1;
    while (ticks < 600 && landedAt < 0) {
      const was = w.airborne;
      w.tick(STILL);
      ticks++;
      stances.add(w.stance);
      if (w.airborne) air.push({ dive: t.inDive(), clip: t.pose()?.clip ?? null, frame: t.pose()?.frame ?? null, action: w.action?.name ?? null });
      if (was && !w.airborne) landedAt = ticks;
    }
    expect(air.length, 'carried off the edge').toBeGreaterThan(0);
    expect(landedAt / 60, 'the contact comes after the clip has run out').toBeGreaterThan(clipSeconds);
    expect(air.filter((r) => !r.dive || r.clip !== TRAVERSAL_CLIP.dive || r.action !== null), 'the dive, its clip, no action').toEqual([]);
    expect(air.at(-1)!.frame, 'the clip held at its last key').toBe(DIVE_KEYS - 1);
    expect(w.landing!.dived, "the landing is the dive's").toBe(true);
    expect(w.landing!.clip).toBeNull();
    expect([...stances]).toEqual(['prone']);
    for (let i = 0; i < 240 && t.inDive(); i++) w.tick(STILL);
    expect(t.inDive(), 'the dive ends on the floor').toBe(false);
    expect(Math.hypot(w.state.vx, w.state.vz), 'at rest').toBe(0);
    expect(w.stance).toBe('prone');
  });
});
