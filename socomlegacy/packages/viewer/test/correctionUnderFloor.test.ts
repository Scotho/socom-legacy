// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { NetClient, RESEAT_ERROR, SNAP_DISTANCE, type NetWalk, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import type { ServerEvent } from '../src/net/protocol';
import { LoopbackMatch, simMapOfLoaded } from '../src/net/loopback';
import type { Walker } from '../src/mover';
import { packGround, WalkMode } from '../src/walk';

/**
 * CORRECTION-UNDER-FLOOR (GUARDED by the guards' table: viewer `src/net/client.ts` is the shared sim's folder; in substance
 * a browser adaptation, the port's own netcode under OT.R27 with no original -- `NetClient.reconcile` ->
 * `WalkMode.nudge`, as LATER 890's test says: where the player's own body stands on his page, never the room's). The
 * field case, 2026-12-12 (MP83, a people match's second round; its recording and the player's own clip): the room's body
 * was held at the spawn's north wall and stood on the spawn's floor for the rest of the round, while the page's
 * prediction had gone through the gap of the stairs and left the floor. The page's screen then showed its own body under
 * the map, deeper as the round went on, until the room's body was shot where it stood.
 *
 * The rig: a real WalkMode, a real NetClient, the loopback room with a line's delay; a synthetic floor (no disc). The
 * room's ground has a wall across the gap's mouth and the page's has none: that is the forcing of the disagreement only
 * (in the field the two grounds were one and the two movers disagreed at the wall) -- what is tested is what the page
 * does once they disagree.
 */

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const TOP = 40;
const poly = (path: string, ditype: number, pts: number[]): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts),
});
/**
 * The field's shape at the spawn's north side (MP83 at x 1928 to 1944, z 2546 to 2560, read through the repository's
 * readers): a top floor, and in it a gap 40 u wide whose own floor is `DROP` lower (the stairs: 27 u), with nothing under
 * the top floor on either side of the gap.
 */
const DROP = 27, GAP = 20, MOUTH = 20;
const FLOORS: WorldPoly[] = [
  poly('worldmodel/topWest', 3, [-1000, TOP, 1000, -GAP, TOP, 1000, -GAP, TOP, 0, -1000, TOP, 0]),
  poly('worldmodel/topEast', 3, [GAP, TOP, 1000, 1000, TOP, 1000, 1000, TOP, 0, GAP, TOP, 0]),
  poly('worldmodel/topMid', 3, [-GAP, TOP, 1000, GAP, TOP, 1000, GAP, TOP, MOUTH, -GAP, TOP, MOUTH]),
  poly('worldmodel/gap', 3, [-GAP, TOP - DROP, MOUTH, GAP, TOP - DROP, MOUTH, GAP, TOP - DROP, -1000, -GAP, TOP - DROP, -1000]),
];
/** The room's alone: a wall across the gap's mouth, both windings (the hull's hit is one-sided). */
const WALL_TOP = TOP + 200;
const WALL: WorldPoly[] = [
  poly('worldmodel/wallA', 2, [GAP, TOP, MOUTH, -GAP, TOP, MOUTH, -GAP, WALL_TOP, MOUTH, GAP, WALL_TOP, MOUTH]),
  poly('worldmodel/wallB', 2, [-GAP, TOP, MOUTH, GAP, TOP, MOUTH, GAP, WALL_TOP, MOUTH, -GAP, WALL_TOP, MOUTH]),
];
/** The stick goes west (yaw 90) this many ticks after the page leaves the top floor, for `WEST_TICKS`, then rests. */
const TURN_AFTER = Number(process.env.S2U_CUF_TURN ?? 6), WEST_TICKS = Number(process.env.S2U_CUF_WEST ?? 35);
/** The one-way delay of the line, ms: a round trip of 50 ms (the field clip's readout: 31 to 42 ms). */
const ONE_WAY_MS = 25;
const SECONDS = 30;

const groundOf = (polys: WorldPoly[]) => packGround(PARAMS, polys, polys.map((p, first): CollisionOwner => ({ modelName: p.modelName, path: p.path, first, count: 1 })));
const START: [number, number, number] = [0, TOP, 60];
const slot = (side: 0 | 1, x: number, z: number): SpawnSlot => ({ side, index: 0, position: [x, TOP, z], onFloor: true, step: 0, facing: [0, -1], loc: { map: 0, x: 0, z: 0 } });
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
afterEach(() => { vi.useRealTimers(); });

interface Ended { left: number; page: [number, number, number]; room: [number, number, number]; airborne: boolean; deepest: number; vy: number; reseats: number; stood: { from: number[]; to: number[] }[]; log: string[] }

/** One run: through the gap at full stick, west (yaw 90) `turnAfter` ticks after the page leaves the top, for `westTicks`, then at rest. */
async function run(turnAfter: number, westTicks: number, oneWayMs = ONE_WAY_MS): Promise<Ended> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const match = new LoopbackMatch(simMapOfLoaded({
      path: 'RUN/MP99.ZDB', name: 'GAP', ground: groundOf([...FLOORS, ...WALL]), slots: [slot(0, START[0], START[2]), slot(1, 400, 400)], respawns: [slot(0, START[0], START[2])], doors: [],
    }), null, { auto: false, delayMs: oneWayMs });
    const c = document.createElement('canvas');
    c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
    const fly = new FlyCamera(c);
    const walk = new WalkMode(fly);
    walk.setGround(groundOf(FLOORS), [...START]);
    fly.setPose({ x: START[0], y: TOP + 40, z: START[2], yaw: 0, pitch: 0 });
    let forward = 0;
    fly.groundWish = () => ({ forward, right: 0, boost: false });
    const client = new NetClient({ url: 'loopback:', map: 'MP99', name: 'Solo', socket: match.socket }, walk);
    vi.advanceTimersByTime(200); await flush();
    const walker = (): Walker => (walk as unknown as { walker: Walker }).walker;
    // What the player sees at a stand: the mover's feet before it and after it.
    const stood: { from: number[]; to: number[] }[] = [];
    const reseat = walk.reseat.bind(walk);
    walk.reseat = (at: readonly [number, number, number], was: readonly [number, number, number], mark: number): boolean => {
      const s = walker().state, from = [s.x, s.y, s.z];
      const ok = reseat(at, was, mark);
      if (ok) stood.push({ from, to: [s.x, s.y, s.z] });
      return ok;
    };
    const room: [number, number, number][] = [];
    const reconcile = (client['reconcile'] as (ack: number, server: [number, number, number], facing?: { yaw: number; pitch: number }) => void).bind(client);
    client['reconcile'] = (ack: number, server: [number, number, number], facing?: { yaw: number; pitch: number }): void => {
      room.push([server[0], server[1], server[2]]);
      reconcile(ack, server, facing);
    };
    const step = async (n: number, each?: (i: number) => void): Promise<void> => {
      for (let i = 0; i < n; i++) {
        vi.advanceTimersByTime(1000 / 60);                       // the line's delay runs on the fake timers
        await flush();
        fly.update(1 / 60);
        walk.frame(1 / 60);
        match.step();
        await flush();
        each?.(i);
      }
    };
    await step(120);                                             // the round's start; both at rest on the top floor
    expect(room.length, 'the room\'s own state is heard').toBeGreaterThan(0);
    expect(Math.abs(walker().state.y - room[room.length - 1]![1])).toBeLessThan(1.5);

    forward = 1;                                                 // yaw 0: forward is -z, at the gap's mouth
    const log: string[] = [];
    let left = -1, deepest = 0;
    await step(SECONDS * 60, (i) => {
      const s = walker().state, r = room[room.length - 1]!;
      if (left < 0 && walker().airborne) left = i;               // the page walked off the top into the gap; the room's wall held its body
      if (left >= 0 && i - left === turnAfter) fly.setPose({ yaw: 90 });            // then west along the wall, as in the field
      if (left >= 0 && i - left === turnAfter + westTicks) forward = 0;            // and the stick let go
      deepest = Math.max(deepest, r[1] - s.y);
      if ((left >= 0 && i - left < 100 && i % 5 === 0) || i % 180 === 0 || i === SECONDS * 60 - 1) {
        log.push(`t ${(i / 60).toFixed(2)}s${left >= 0 ? ` (+${i - left})` : ''} page [${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}] vy ${s.vy.toFixed(0)} air ${walker().airborne} | room [${r.map((v) => v.toFixed(1)).join(', ')}] | snapped ${client.corrections.snapped} small ${client.corrections.small} largest ${client.corrections.largest.toFixed(0)}`);
      }
    });
    const s = walker().state, r = room[room.length - 1]!;
    client.close();
    return { left, page: [s.x, s.y, s.z], room: r, airborne: walker().airborne, deepest, vy: s.vy, reseats: client.reseats, stood, log };
}

describe('CORRECTION-UNDER-FLOOR: a page whose prediction left a floor the room\'s body kept', () => {
  it('RED: through the gap, then west along the wall, then the stick at rest -- the page\'s body ends with the room\'s, not under its floor', async () => {
    const e = await run(TURN_AFTER, WEST_TICKS);
    if (process.env.S2U_CUF_LOG) console.log(e.log.join('\n'));
    const s = { x: e.page[0], y: e.page[1], z: e.page[2] }, r = e.room, left = e.left, deepest = e.deepest;
    expect(left, 'the page left the top floor through the gap').toBeGreaterThan(0);
    expect(r[1], 'the room\'s body stands on the top floor').toBeGreaterThan(TOP - 2);
    expect(r[0], 'west of the gap').toBeLessThan(-GAP);
    expect(Math.abs(s.y - r[1]), `the page's feet end at the room's height (page y ${s.y.toFixed(1)}, room y ${r[1].toFixed(1)}; deepest ${deepest.toFixed(1)} u under)`).toBeLessThan(2);
    expect(Math.hypot(s.x - r[0], s.z - r[2]), 'and at its place').toBeLessThan(2);
    expect(e.airborne, 'on the floor').toBe(false);
    expect(e.reseats, 'stood at the room\'s feet once, when the corrections had carried it under the top floor').toBe(1);
    expect(deepest, 'and never sank past the gap\'s own depth').toBeLessThan(DROP + 2);
    // What he sees at that snapshot: one snap, up onto the floor -- the pick's reject (20 u) or a little more, never less.
    const snap = e.stood[0]!, rise = snap.to[1]! - snap.from[1]!, across = Math.hypot(snap.to[0]! - snap.from[0]!, snap.to[2]! - snap.from[2]!);
    expect(rise, `the stand's rise (${rise.toFixed(1)} u up, ${across.toFixed(1)} u across)`).toBeGreaterThan(20);
    expect(rise).toBeLessThan(DROP + 2);
    expect(across).toBeLessThan(SNAP_DISTANCE);
  });

  it.skipIf(!process.env.S2U_CUF_LAG)('LAG (an instrument): the line\'s one-way delay against the stand\'s size and the deepest the page sank', async () => {
    const rows: string[] = [];
    for (const ms of [0, 25, 50, 75, 100, 150, 250]) {
      const e = await run(TURN_AFTER, WEST_TICKS, ms);
      vi.useRealTimers();
      const at = e.stood.map((x) => `${(x.to[1]! - x.from[1]!).toFixed(1)} up ${Math.hypot(x.to[0]! - x.from[0]!, x.to[2]! - x.from[2]!).toFixed(1)} across`).join('; ') || 'none';
      rows.push(`one-way ${ms} ms: stands ${e.reseats} (${at}); deepest ${e.deepest.toFixed(1)} u; ends ${Math.abs(e.page[1] - e.room[1]).toFixed(1)} u from the room's height, air ${e.airborne}`);
      expect(Math.abs(e.page[1] - e.room[1]), `one-way ${ms} ms`).toBeLessThan(2);
      expect(e.airborne, `one-way ${ms} ms`).toBe(false);
    }
    console.log(rows.join('\n'));
  }, 600_000);

  it.skipIf(!process.env.S2U_CUF_SWEEP)('SWEEP (an instrument): the turn\'s tick and the west run\'s length against where the page ends', async () => {
    const rows: string[] = [];
    for (let turn = 0; turn <= 60; turn += 3) {
      for (const west of [15, 25, 35, 50]) {
        const e = await run(turn, west);
        vi.useRealTimers();
        if (Math.abs(e.page[1] - e.room[1]) > 2 || e.airborne || e.deepest > DROP + 2) rows.push(`turn ${turn} west ${west}: page [${e.page.map((v) => v.toFixed(0)).join(', ')}] vy ${e.vy.toFixed(0)} air ${e.airborne} room [${e.room.map((v) => v.toFixed(0)).join(', ')}] deepest ${e.deepest.toFixed(0)}`);
      }
    }
    console.log(`runs that end apart: ${rows.length}\n${rows.join('\n')}`);
    expect(rows).toEqual([]);
  }, 600_000);
});

describe('CORRECTION-UNDER-FLOOR: the walk stands its mover at the room\'s feet only from a fall that is older than the acknowledgement (WalkMode.reseat)', () => {
  /** A page's walk on the rig's floor (a net tap set), its mover stood at `at`. */
  function page(at: readonly [number, number, number]): { walk: WalkMode; w: Walker } {
    const c = document.createElement('canvas');
    c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
    const fly = new FlyCamera(c);
    const walk = new WalkMode(fly, () => undefined);
    walk.setGround(groundOf(FLOORS), null);
    walk.setNetTap(() => undefined);
    expect(walk.respawn(at, 0)).toBe(true);
    return { walk, w: (walk as unknown as { walker: Walker }).walker };
  }
  /** The mark of the body the walk holds now (what a record taken at this moment would carry). */
  const body = (walk: WalkMode): number => (walk as unknown as { body: number }).body;
  const ROOM: [number, number, number] = [-60, TOP, 60];
  /** Under the top floor's west part, nothing under it: 21 under the top (past the pick's reject of 20), and deeper. */
  const UNDER: [number, number, number] = [-60, TOP - 21, 10], DEEPER: [number, number, number] = [-60, TOP - 30, 10];
  const falling = (w: Walker, at: readonly [number, number, number], vy = -400): void => {
    Object.assign(w.state, { x: at[0], y: at[1], z: at[2] }); w.setAirborne(true, vy);
  };

  it('a mover on a floor is left where it stands', () => {
    const { walk, w } = page(START);
    expect(walk.overNoFloor()).toBe(false);
    expect(walk.reseat(ROOM, UNDER, body(walk))).toBe(false);
    expect([w.state.x, w.state.z]).toEqual([START[0], START[2]]);
  });

  it('a mover in the air over a floor it can land on (the gap\'s own) is left to its fall', () => {
    const { walk, w } = page(START);
    falling(w, [0, TOP - 5, 10], -50);                            // in the gap, its floor `DROP` under the top
    expect(walk.overNoFloor()).toBe(false);
    expect(walk.reseat(ROOM, UNDER, body(walk))).toBe(false);
    expect(w.airborne).toBe(true);
    expect(w.state.y).toBe(TOP - 5);
  });

  it('a mover in the air under a floor the pick can still take (within its reject) is left to the pick', () => {
    const { walk, w } = page(START);
    falling(w, [-60, TOP - 19, 10], -50);                         // under the top floor's west part by 19: the pick's reject is 20
    expect(walk.overNoFloor()).toBe(false);
    expect(walk.reseat(ROOM, [-60, TOP - 19, 10], body(walk))).toBe(false);
  });

  it('a fall under the top floor that was already there at the acked command, nothing under it, is stood at the room\'s feet: on the floor, no speed, its facing kept', () => {
    const { walk, w } = page(START);
    falling(w, DEEPER); w.state.yaw = 33;
    expect(walk.overNoFloor()).toBe(true);
    expect(walk.reseat(ROOM, UNDER, body(walk))).toBe(true);
    expect(w.airborne).toBe(false);
    expect([w.state.x, w.state.z]).toEqual([ROOM[0], ROOM[2]]);
    expect(Math.abs(w.state.y - TOP)).toBeLessThan(1);
    expect([w.state.vx, w.state.vy, w.state.vz]).toEqual([0, 0, 0]);
    expect(w.state.yaw).toBe(33);
    expect(walk.reseat(ROOM, UNDER, body(walk)), 'once stood, not again').toBe(false);
  });

  it('RED on the first build (the readers\' finding): a mover over no floor NOW, under the room\'s acked body, that stood on the take-off ledge at the acked command is NOT stood back -- an honest flight', () => {
    const { walk, w } = page(START);
    falling(w, DEEPER);                                           // now: 30 under the ledge, over no floor (a flight across a void, a lagged line)
    expect(walk.overNoFloor()).toBe(true);
    expect(walk.reseat(ROOM, [ROOM[0], TOP, ROOM[2] - 20], body(walk)), 'at the acked command it stood on the ledge, with the room').toBe(false);
    // (At the acked command in the air over a floor it could land on, or standing on one: the CLIENT keeps no `was` for
    // such a command -- `NetWalk.overNoFloor`, asked as it is recorded -- so the walk is never asked; held at the client's
    // cases below, finding 2.)
    expect(walk.reseat(ROOM, [-60, TOP - 20, 10], body(walk)), 'at the acked command it was the reject itself under the room: not yet').toBe(false);
    expect(w.airborne).toBe(true);
    expect([w.state.x, w.state.y, w.state.z]).toEqual([...DEEPER]);
  });

  it('RED before the rule: a record taken from one body never stands another -- the walk\'s mark changes when it makes or places a mover (a respawn, a resume, a stand, a new ground)', () => {
    const { walk, w } = page(START);
    type Marked = { fallMark?: () => number | null; reseat: (at: readonly number[], was: readonly number[], mark?: number | null) => boolean };
    const m = walk as unknown as Marked;
    falling(w, DEEPER);
    const first = m.fallMark?.() ?? null;                        // the falling body's mark, as the client records it
    expect(first, 'a falling body over no floor has a mark').not.toBeNull();
    expect(walk.respawn(START, 0), 'the room stands a new body').toBe(true);
    const w2 = (walk as unknown as { walker: Walker }).walker;
    expect(m.fallMark?.() ?? null, 'a body on a floor has no mark').toBeNull();
    falling(w2, DEEPER);                                         // the NEW body, in the air over no floor, under the room's old place
    const second = m.fallMark?.() ?? null;
    expect(second).not.toBe(first);
    expect(m.reseat(ROOM, DEEPER, first), 'the old body\'s record does not stand the new body').toBe(false);
    expect(w2.airborne).toBe(true);
    expect(m.reseat(ROOM, DEEPER, second), 'its own does').toBe(true);
    expect(w2.airborne).toBe(false);
    falling(w2, DEEPER);                                         // stood, then falling again: the stand itself made it another record's body
    expect(m.reseat(ROOM, DEEPER, second), 'a record from before a stand does not stand it again').toBe(false);
  });

  // Round 4 (Codex on b08990c93e; the main controller's R2127): the mark outlived a fall that ended WITHOUT a placing.
  // A fall recorded, then the body LANDS by its own movement or an ordinary correction (no `Walker.place`), then the same
  // body starts another, honest flight over no floor; the first fall's snapshot, late and still the newest heard, bore
  // the body's mark and passed both height tests. A LANDING ENDS THE EVIDENCE.
  it('RED on b08990c93e: a fall that ended in a landing (no placing) leaves no record that can stand the same body\'s next flight', () => {
    const { walk, w } = page(START);
    const fly = (walk as unknown as { camera: FlyCamera }).camera;
    const m = walk as unknown as { fallMark: () => number | null };
    falling(w, DEEPER);
    const first = m.fallMark();                                   // command A: in the air over no floor, 30 under the room
    expect(first).not.toBeNull();
    walk.nudge(START[0] - DEEPER[0], TOP + 2 - DEEPER[1], START[2] - DEEPER[2]);   // an ordinary correction carries it over the top floor
    for (let i = 0; i < 90 && w.airborne; i++) { fly.update(1 / 60); walk.frame(1 / 60); }   // and it lands there by its own fall
    expect(w.airborne, 'landed by its own movement: no placing').toBe(false);
    for (let i = 0; i < 3; i++) { fly.update(1 / 60); walk.frame(1 / 60); }
    falling(w, DEEPER);                                           // the same body, another flight over no floor
    const second = m.fallMark();
    expect(second).not.toBeNull();
    expect(second, 'the landing ended the first fall\'s evidence').not.toBe(first);
    expect(walk.reseat(ROOM, DEEPER, first!), 'A\'s late acknowledgement does not stand the new flight').toBe(false);
    expect(w.airborne).toBe(true);
  });

  // Round 5 (Codex on 86642a50c3; the main controller's R2134): the landing test ran in the live send alone. The walk
  // also runs commands AGAIN (`rerunFrom`: a knock, a push, a dance), through the mover's sim with no test: a replay can
  // land the body and have it off again before the next send, whose test then sees the air as before. THE SAFE SIDE IS
  // TO FORGET: evidence survives a step only when that step is, positively, the same fall going on.
  it('RED on 86642a50c3: commands run again (a replay) that leave the body on a floor end the evidence, with no live command between', () => {
    const { walk, w } = page(START);
    const fly = (walk as unknown as { camera: FlyCamera }).camera;
    const m = walk as unknown as { fallMark: () => number | null; taps: number;
      rerunFrom: (from: number, between: (w: Walker) => void, stopAfter: number | null, replayed: undefined, told: 'redone') => boolean };
    for (let i = 0; i < 12; i++) { fly.update(1 / 60); walk.frame(1 / 60); }   // twelve commands on the top floor, kept with the mover
    falling(w, DEEPER);
    fly.update(1 / 60); walk.frame(1 / 60);                       // one live command in the air over no floor
    const first = m.fallMark();
    expect(first, 'falling over no floor at a live command').not.toBeNull();
    expect(m.rerunFrom(m.taps - 6, () => undefined, null, undefined, 'redone'), 'the last six commands run again from the state kept ON THE FLOOR').toBe(true);
    expect(w.airborne, 'the replay left the body standing').toBe(false);
    falling(w, DEEPER);                                           // and it is off again before any live command (the next send would see the air as before)
    const second = m.fallMark();
    expect(second).not.toBeNull();
    expect(second, 'the replay ended the first fall\'s evidence').not.toBe(first);
    expect(walk.reseat(ROOM, DEEPER, first!)).toBe(false);
  });

  it('RED on 86642a50c3 (by absence: that head has no per-step test to ask): a step is the same fall going on only when the body is in the air over no floor, its landing record untouched, and its fall no slower than before', () => {
    const { walk, w } = page(START);
    const m = walk as unknown as { fallStep: (w: Walker) => void; body: number };
    const step = (vy: number, air = true, at: readonly [number, number, number] = DEEPER): number => { falling(w, at, vy); if (!air) w.setAirborne(false, 0); m.fallStep(w); return m.body; };
    const a = step(-300);                                         // falling over no floor
    expect(step(-310), 'the fall goes on, faster: the same evidence').toBe(a);
    expect(step(-310), 'at the same speed (a limit): still').toBe(a);
    const b = step(-40);
    expect(b, 'SLOWER than before: inside that step it landed and left a floor again, or was thrown up (a landing and a take-off in ONE step show here and nowhere else)').not.toBe(a);
    expect(step(-50), 'and from there a fall of its own').toBe(b);
    const c = step(120);
    expect(c, 'rising: a jump').not.toBe(b);
    const d = step(-10);                                          // down again over no floor: a new fall, on the mark the last non-falling step left
    expect(d).toBe(c);
    expect(step(-20, true, [0, TOP - 5, 10]), 'in the air over a floor it can land on (the gap\'s own)').not.toBe(d);
    const e = m.body;
    expect(step(0, false, START), 'on a floor').not.toBe(e);
  });

  // Round 5, my own table's row (R2134: "of every code path that MOVES the mover: does it pass through the forgetting
  // test"): a knock laid on the mover AS IT STANDS (`knock` with no replay) writes its velocity with no step. A blast that
  // throws a falling body DOWN, faster, would read as the same fall by the speed alone.
  it('RED on 2dafb61e7b: a knock laid on a falling body ends the evidence, whichever way it throws it', () => {
    const { walk, w } = page(START);
    const fly = (walk as unknown as { camera: FlyCamera }).camera;
    falling(w, DEEPER);
    fly.update(1 / 60); walk.frame(1 / 60);                       // a live command in the air over no floor
    const before = body(walk);
    walk.knock({ velocity: [0, -900, 0], fall: 'fallForward' });  // laid as it stands: no `after`
    expect(body(walk), 'another mark after the knock').not.toBe(before);
  });

  // Round 6 (Codex on 40bb46fd0f; the main controller's R2138): "every step" was every step of three callers. Four more
  // roads step the mover: `walkFor` (a test hook), a corpse's frames, the dance's own advance, and a walk with no tap
  // (offline), whose `send` returns before the test. None is reached in ordinary online play; the rule says EVERY step.
  // THE TEST IS PUT WHERE THE STEP IS: on the mover the walk makes (`Walker.tick`, which every road runs through, and
  // the dance's `advanceVictory`), not beside each caller -- so the fifth road below, the mover's own tick called by a
  // caller that does not exist yet, is held as well.
  const STICK = { forward: 0, right: 0, boost: false };
  const OVER: [number, number, number] = [START[0], TOP + 6, START[2]];   // in the air a little over the top floor
  const roads: [string, (walk: WalkMode, w: Walker, fly: FlyCamera) => void][] = [
    ['walkFor (the test hook)', (walk) => { walk.walkFor(0.5, STICK); }],
    ['frames with no tap (a walk offline)', (walk, _w, fly) => { walk.setNetTap(null); for (let i = 0; i < 30; i++) { fly.update(1 / 60); walk.frame(1 / 60); } }],
    ['a corpse\'s frames', (walk, _w, fly) => { walk.setDead(true); for (let i = 0; i < 30; i++) { fly.update(1 / 60); walk.frame(1 / 60); } }],
    ['the mover\'s own tick, called by anyone', (_walk, w) => { for (let i = 0; i < 30; i++) w.tick(STICK); }],
  ];
  // Red on 40bb46fd0f: walkFor, no tap, the mover's own tick. The corpse's road is green there already (the death
  // itself changed the mark); it is kept in the list so that it stays so.
  it.each(roads)('a landing made through %s changes the mark', (_name, road) => {
    const { walk, w } = page(START);
    const fly = (walk as unknown as { camera: FlyCamera }).camera;
    falling(w, OVER, -30);
    const before = body(walk);
    road(walk, w, fly);
    expect(w.airborne, 'it landed').toBe(false);
    expect(body(walk), 'and the landing ended every record made before it').not.toBe(before);
  });
  it('RED on 40bb46fd0f: the dance\'s own advance (collision movement with no command) changes the mark', () => {
    const { walk, w } = page(START);
    const before = body(walk);
    w.advanceVictory(2);
    expect(body(walk)).not.toBe(before);
  });

  it('a mover that was falling there at the acked command but is no longer (it found a floor, or is beside the room\'s body now) is left', () => {
    const a = page(START);
    expect(a.walk.reseat(ROOM, UNDER, body(a.walk)), 'on a floor now').toBe(false);
    const b = page(START);
    falling(b.w, [-60, TOP - 5, 10], -50);                        // in the air under the west part by 5: the pick takes that floor
    expect(b.walk.reseat(ROOM, UNDER, body(b.walk)), 'within the pick\'s reject now').toBe(false);
    expect([b.w.state.x, b.w.state.y, b.w.state.z]).toEqual([-60, TOP - 5, 10]);
  });

  it('the room\'s feet no higher than the mover\'s were: a flight beside or over the room\'s body is left', () => {
    const { walk, w } = page(START);
    falling(w, DEEPER, -50);
    expect(walk.reseat([ROOM[0], UNDER[1] + 20, ROOM[2]], UNDER, body(walk)), 'the room\'s feet 20 over where it was: the reject itself').toBe(false);
    expect(walk.reseat([ROOM[0], TOP - 40, ROOM[2]], UNDER, body(walk)), 'the room\'s feet under where it was').toBe(false);
    expect(w.airborne).toBe(true);
  });

  it('with no floor at the room\'s feet on this page\'s ground nothing moves', () => {
    const { walk, w } = page(START);
    falling(w, DEEPER);
    expect(walk.reseat([5000, TOP, 5000], UNDER, body(walk))).toBe(false);
    expect(w.airborne).toBe(true);
    expect([w.state.x, w.state.y, w.state.z]).toEqual([...DEEPER]);
  });
});

describe('CORRECTION-UNDER-FLOOR: when the client asks the walk (RESEAT_ERROR, the room\'s own vertical speed)', () => {
  const STILL = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
  /**
   * A spawned client over a fake socket and a walk that records what it is asked; `falls` is `reseat`'s answer, and
   * `over.now` what the walk says of its mover as each command is recorded (`NetWalk.overNoFloor`: in the air over a
   * column with no floor; true unless a case sets it).
   */
  function spawned(falls: boolean) {
    const nudges: number[][] = [], asked: number[][] = [], wasAt: number[][] = [];
    const over = { now: true, body: 7 };                          // `body`: the walk's mark of the mover it holds now (`NetWalk.fallMark`)
    const marks: unknown[] = [];
    let tap: Parameters<NetWalk['setNetTap']>[0] = null;
    const walk = {
      setNetTap: (t: typeof tap) => { tap = t; }, respawn: () => true, setLocked: () => undefined, setDead: () => undefined,
      nudge: (dx: number, dy: number, dz: number) => { nudges.push([dx, dy, dz]); },
      reseat: (at: readonly number[], was: readonly number[], mark?: number) => { asked.push([...at]); wasAt.push([...was]); marks.push(mark); return falls; },
      overNoFloor: () => over.now,
      fallMark: () => (over.now ? over.body : null),
    } as unknown as NetWalk;
    const s = {
      binaryType: 'blob', readyState: 1, send() { /* the commands go nowhere */ },
      close() { s.readyState = 3; s.onclose?.({ code: 1000, reason: '' }); },
      onopen: null as WebSocketLike['onopen'], onclose: null as WebSocketLike['onclose'],
      onmessage: null as WebSocketLike['onmessage'], onerror: null as WebSocketLike['onerror'],
    };
    const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => s }, walk);
    const tell = (ev: unknown): void => s.onmessage?.({ data: JSON.stringify(ev as ServerEvent) });
    tell({ type: 'welcome', id: 3, version: 11, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0 });
    tell({ type: 'spawn', id: 3, at: [0, 0, 0], yaw: 0, after: 0 });
    const send = (feet: readonly number[]): void => tap!(STILL, [feet[0]!, feet[1]!, feet[2]!]);
    const ack = (seq: number, at: readonly number[], vy = 0): void => s.onmessage?.({
      data: encodeSnapshot({ tick: seq + 1, own: { ack: seq, x: at[0]!, y: at[1]!, z: at[2]!, vx: 0, vy, vz: 0, facing: { yaw: 0, pitch: 0 } }, bodies: [] }),
    });
    return { client, walk, nudges, asked, wasAt, marks, send, ack, tell, over };
  }

  it('an error under RESEAT_ERROR never asks: the two movers agree, and a flight over a floorless strip is the mover\'s own', () => {
    const { client, asked, nudges, send, ack } = spawned(true);
    send([0, 0, 0]);
    ack(1, [RESEAT_ERROR - 0.25, 0, 0]);
    expect(asked).toEqual([]);
    expect(client.reseats).toBe(0);
    expect(client.corrections.small).toBe(1);                    // the usual small correction, spread
    expect(nudges).toEqual([]);
  });

  it('a room\'s body rising or falling never asks: its fall is its own', () => {
    const { client, asked, nudges, send, ack } = spawned(true);
    send([0, 0, 0]);
    ack(1, [0, SNAP_DISTANCE + 16, 0], -120);
    expect(asked).toEqual([]);
    expect(client.reseats).toBe(0);
    expect(nudges).toEqual([[0, SNAP_DISTANCE + 16, 0]]);        // snapped, as before
  });

  it('a real error with the room\'s body at rest asks; a walk that answers no takes the correction as before', () => {
    const { client, asked, nudges, send, ack } = spawned(false);
    send([0, 0, 0]);
    ack(1, [0, SNAP_DISTANCE + 16, 0]);
    expect(asked).toEqual([[0, SNAP_DISTANCE + 16, 0]]);
    expect(client.reseats).toBe(0);
    expect(client.corrections.snapped).toBe(1);
    expect(nudges).toEqual([[0, SNAP_DISTANCE + 16, 0]]);
  });

  it('the walk is told where the mover itself stood at the ACKED command (like with like), not where it stands now and not the corrected prediction', () => {
    const { asked, wasAt, send, ack } = spawned(false);
    send([0, 0, 0]);                                             // seq 1: the mover at the origin
    ack(1, [0, 3, 0]);                                           // a small correction (3 up), being spread: the predictions move, `was` does not
    send([7, -30, 0]);                                           // seq 2: the mover itself at (7, -30, 0)
    send([9, -60, 0]);                                           // seq 3: further on, where it stands now
    ack(2, [0, 3, 0]);
    expect(asked).toEqual([[0, 3, 0], [0, 3, 0]]);
    expect(wasAt).toEqual([[0, 0, 0], [7, -30, 0]]);
  });

  it('a walk that stood its mover takes no translation, and the predictions it stood on are not compared again', () => {
    const { client, asked, nudges, send, ack } = spawned(true);
    send([0, 0, 0]);                                             // seq 1
    send([0, -30, 0]);                                           // seq 2, predicted on the fall
    ack(1, [0, 4, 0]);                                           // a real error, the room at rest: asked, stood
    expect(asked).toEqual([[0, 4, 0]]);
    expect(client.reseats).toBe(1);
    expect(nudges).toEqual([]);
    expect(client.corrections.small + client.corrections.snapped).toBe(0);
    ack(2, [0, 4, 0]);                                           // the fall's own prediction: forgotten, nothing
    expect(asked).toEqual([[0, 4, 0]]);
    expect(nudges).toEqual([]);
    send([0, 4, 0]);                                             // seq 3, predicted after the stand
    ack(3, [0, 4, 0]);
    expect(nudges).toEqual([]);
    expect(client.corrections.small + client.corrections.snapped).toBe(0);
  });

  // The readers' second pass (Codex, on 2736c22217; the main controller's R2115 (1)): the evidence for a stand is one
  // LIFE's. A respawn keeps the history's entries from before it (`spawnedAfter` forgets only those at or after the
  // spawn), and a round's turn keeps them all: a snapshot delayed on the line that acks one of them carries the old
  // life's fall and the old life's place in the room.
  it('RED on 2736c22217: an old life\'s acknowledgement, delivered after the respawn, never stands the new life at the old life\'s place', () => {
    const { client, asked, send, ack, tell } = spawned(true);
    send([0, -30, 0]);                                           // seq 1: the old life, falling over no floor
    send([0, -60, 0]);                                           // seq 2: and deeper
    tell({ type: 'spawn', id: 3, at: [500, 0, 500], yaw: 0, after: 2 });   // the room stood a new life after command 2
    send([500, -25, 500]);                                       // seq 3: the new life, in the air over a floorless column of its own
    ack(1, [0, 4, 0]);                                           // the old life's snapshot, late: the old place, the room at rest
    expect(asked, 'the walk is not asked to stand the new life on the old life\'s evidence').toEqual([]);
    expect(client.reseats).toBe(0);
  });

  it('RED on 2736c22217: nor does a snapshot from before the round\'s turn (a new epoch)', () => {
    const { client, asked, send, ack } = spawned(true);
    send([0, -30, 0]);                                           // seq 1: last round's fall
    expect(client.newEpoch(((client.roundEpoch() ?? 0) + 1) & 0xffff)).toBe(true);
    send([0, -25, 0]);                                           // seq 2: this round's body
    ack(1, [0, 4, 0]);
    expect(asked).toEqual([]);
    expect(client.reseats).toBe(0);
  });

  // The readers' finding 2 (R2115 (2)): whether the mover was falling over no floor AT a command is found WHEN THE
  // COMMAND IS RECORDED, on the ground of that moment -- not later, on today's ground, where a floor that has gone since
  // (a breakable, a door's collision, a world change laid before the reconcile) would read a place that STOOD ON A FLOOR
  // as "already falling there".
  it('RED before the mend: a mover that stood on a floor at the acked command is not stood back, though that floor is gone now and it falls there', () => {
    const { client, asked, send, ack, over } = spawned(true);
    over.now = false;
    send([0, -30, 0]);                                           // seq 1: 30 under the room's body, ON A FLOOR of its own (a lower one)
    over.now = true;                                             // that floor goes: from here the mover is in the air over nothing
    send([0, -35, 0]);                                           // seq 2
    ack(1, [0, 4, 0]);                                           // the command it stood at: no evidence of a fall there
    expect(asked, 'not asked on a command at which the mover stood on a floor').toEqual([]);
    expect(client.reseats).toBe(0);
    ack(2, [0, 4, 0]);                                           // the command at which it WAS falling over no floor: asked, stood
    expect(asked).toEqual([[0, 4, 0]]);
    expect(client.reseats).toBe(1);
  });

  // The readers' third pass (Codex, on e7bb5ffc17; the main controller's R2123 (1)(a)): `rebind` hands the client to
  // ANOTHER walk (the lobby's idle walk to the match's: `../gameLobbyHost`, `../netPage`) on the same socket and the
  // same history. The old walk's falls are not the new walk's mover's.
  it('RED on e7bb5ffc17: a walk taken on by `rebind` is never stood on the old walk\'s evidence', () => {
    const { client, asked, send, ack } = spawned(true);
    send([0, -30, 0]);                                           // seq 1: the old walk's mover, falling over no floor
    const asked2: number[][] = [];
    const next = {
      setNetTap: () => undefined, respawn: () => true, setLocked: () => undefined, setDead: () => undefined, nudge: () => undefined,
      reseat: (at: readonly number[]) => { asked2.push([...at]); return true; }, overNoFloor: () => true, fallMark: () => 1,
    } as unknown as NetWalk;
    client.rebind(next);
    ack(1, [0, 4, 0]);                                           // the old walk's command, acknowledged after the hand-over
    expect(asked2, 'the new walk is not asked').toEqual([]);
    expect(asked, 'nor the old one').toEqual([]);
    expect(client.reseats).toBe(0);
  });

  // R2123 (1)(b): a stand ends the fall its evidence was of. The stand forgets the predictions from the acked entry on,
  // but the entries BEFORE it kept their record, and a snapshot with an older acknowledgement is not refused (two
  // snapshots can change places on the line): the mover, stood and since off on an honest flight, was stood BACK.
  it('RED on e7bb5ffc17: after a stand, a LATE older acknowledgement of the same fall never stands the mover back', () => {
    const { client, asked, send, ack } = spawned(true);
    send([0, -30, 0]);                                           // seq 1 (A): falling over no floor
    send([0, -34, 0]);                                           // seq 2 (B): still
    ack(2, [0, 4, 0]);                                           // B is acknowledged first: stood
    expect(client.reseats).toBe(1);
    send([40, -26, 0]);                                          // seq 3: stood, and now an honest flight over a floorless column
    ack(1, [0, 4, 0]);                                           // A, late
    expect(asked, 'asked once, at B').toEqual([[0, 4, 0]]);
    expect(client.reseats).toBe(1);
  });

  // THE STRUCTURE UNDER THE BOUNDARIES (round 3; the controller's "three rounds have each found boundaries the last did
  // not"). Two rules that do not depend on anyone listing every boundary: (1) the record carries the walk's own mark of
  // the BODY it was taken from, and the walk stands only the body that bears it -- the walk changes the mark wherever it
  // makes or places a mover; (2) only the NEWEST acknowledgement this client has heard can stand the mover: an older
  // one that arrives late describes a moment the room has already moved on from.
  it('RED before the rule: the walk is handed the mark of the body the record was taken from', () => {
    const { asked, marks, send, ack, over } = spawned(false);
    send([0, -30, 0]);                                           // seq 1: recorded from body 7
    over.body = 8;                                               // the walk holds another body now (a boundary nobody told the client of)
    send([0, -34, 0]);                                           // seq 2: recorded from body 8
    ack(1, [0, 4, 0]);
    ack(2, [0, 4, 0]);
    expect(asked.length).toBe(2);
    expect(marks, 'each acknowledgement hands the walk its own command\'s mark, for the walk to refuse a body that is not it').toEqual([7, 8]);
  });

  // Held, not red: while a spawn is held no own-body snapshot is reconciled at all (the snapshot handler retries the
  // spawn in its place), so the old life's record cannot be reached; the case keeps that so.
  it('a spawn the walk REFUSES (held: LATER 498): the old life\'s acknowledgement, heard while it is held, asks nothing', () => {
    const { client, walk, asked, send, ack, tell } = spawned(true);
    send([0, -30, 0]);                                           // seq 1: the old life, falling
    send([0, -34, 0]);                                           // seq 2
    Object.assign(walk, { respawn: () => false, grounded: () => true });   // the walk has ground and refuses the point: the spawn is held
    tell({ type: 'spawn', id: 3, at: [500, 0, 500], yaw: 0, after: 1 });
    ack(2, [0, 4, 0]);                                           // the old life's newest command, acknowledged while the spawn is held
    expect(asked, 'the held body is not stood on the old life\'s record').toEqual([]);
    expect(client.reseats).toBe(0);
  });

  it('RED before the rule: an acknowledgement older than one already heard never asks, stood or not', () => {
    const { client, asked, send, ack } = spawned(true);
    send([0, -30, 0]);                                           // seq 1
    send([0, -34, 0]);                                           // seq 2
    ack(2, [0, 4, 0], -120);                                     // the newer one first; the room's body moving: no stand, a correction
    expect(asked).toEqual([]);
    ack(1, [0, 4, 0]);                                           // the older one, late, the room at rest THEN: stale
    expect(asked, 'the older acknowledgement is not evidence of now').toEqual([]);
    expect(client.reseats).toBe(0);
  });
});

describe('CORRECTION-UNDER-FLOOR: honest flights on SHARED ground, through the client, under lag: never stood back (the readers\' cases)', () => {
  /** One ground for the room and the page (real movers both sides), a line of `oneWayMs` each way. */
  async function shared(polys: WorldPoly[], oneWayMs: number) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const match = new LoopbackMatch(simMapOfLoaded({
      path: 'RUN/MP99.ZDB', name: 'SHARED', ground: groundOf(polys), slots: [slot(0, START[0], START[2]), slot(1, 400, 400)], respawns: [slot(0, START[0], START[2])], doors: [],
    }), null, { auto: false, delayMs: oneWayMs });
    const c = document.createElement('canvas');
    c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
    const fly = new FlyCamera(c);
    const walk = new WalkMode(fly);
    walk.setGround(groundOf(polys), [...START]);
    fly.setPose({ x: START[0], y: TOP + 40, z: START[2], yaw: 0, pitch: 0 });
    const stick = { forward: 0 };
    fly.groundWish = () => ({ forward: stick.forward, right: 0, boost: false });
    const client = new NetClient({ url: 'loopback:', map: 'MP99', name: 'Solo', socket: match.socket }, walk);
    vi.advanceTimersByTime(4 * oneWayMs + 200); await flush();
    const walker = (): Walker => (walk as unknown as { walker: Walker }).walker;
    const room: [number, number, number][] = [];
    const reconcile = (client['reconcile'] as (ack: number, server: [number, number, number], facing?: { yaw: number; pitch: number }) => void).bind(client);
    client['reconcile'] = (ack: number, server: [number, number, number], facing?: { yaw: number; pitch: number }): void => { room.push([server[0], server[1], server[2]]); reconcile(ack, server, facing); };
    const step = async (n: number, each?: (i: number) => void): Promise<void> => {
      for (let i = 0; i < n; i++) {
        vi.advanceTimersByTime(1000 / 60); await flush();
        fly.update(1 / 60); walk.frame(1 / 60); match.step(); await flush();
        each?.(i);
      }
    };
    await step(150);                                             // the round's start, the line's first round trips
    return { walk, client, walker, room, stick, step };
  }
  /** The ledge: the top floor (z 0 to 1000, y `TOP`) and a floor `TOP` under it from the edge on, whole. */
  const LEDGE: WorldPoly[] = [
    poly('worldmodel/top', 3, [-1000, TOP, 1000, 1000, TOP, 1000, 1000, TOP, 0, -1000, TOP, 0]),
    poly('worldmodel/low', 3, [-1000, 0, 0, 1000, 0, 0, 1000, 0, -1000, -1000, 0, -1000]),
  ];
  /**
   * The same top floor, and under it a floor cut by FLOORLESS SEAMS: whole to z -18, then strips 4.2 deep with a 0.8
   * seam between them (the hull's own kind of gap, `airFloorProbe.test.ts`'s strip) to z -98, then whole. A jump off the
   * ledge crosses them in the air. A seam is as wide as a flight can cross: with seams of 1.6 u the mover's own rule
   * (AIR-PROBE: a frame that ends over no floor puts the body back at its last hit) leaves no tick of any flight over
   * one, on the page and in the room alike (tried, 2026-12-12) -- so the readers' exact case, a body MORE than the
   * reject under its take-off ledge over a floorless column while the acked snapshot still stands on the ledge, is
   * held where it can be built: the walk's unit case above ("RED on the first build"). Here: the flight, the seams,
   * a real correction on the way, three lags.
   */
  const SEAMS: WorldPoly[] = [poly('worldmodel/top', 3, [-1000, TOP, 1000, 1000, TOP, 1000, 1000, TOP, 0, -1000, TOP, 0]),
    poly('worldmodel/low0', 3, [-1000, 0, 0, 1000, 0, 0, 1000, 0, -18, -1000, 0, -18])];
  for (let k = 0; k < 16; k++) { const a = -18.8 - 5 * k; SEAMS.push(poly('worldmodel/strip' + k, 3, [-1000, 0, a, 1000, 0, a, 1000, 0, a - 4.2, -1000, 0, a - 4.2])); }
  SEAMS.push(poly('worldmodel/low1', 3, [-1000, 0, -98.8, 1000, 0, -98.8, 1000, 0, -1000, -1000, 0, -1000]));

  it.each([75, 150, 300])('a running jump off a ledge with a one-way delay of %d ms, landing on the floor below: not stood back, `reseats` 0, the page with the room at the end', async (ms) => {
    const r = await shared(LEDGE, ms);
    r.stick.forward = 1;
    let jumped = false, air = 0;
    await r.step(6 * 60, () => {
      const s = r.walker().state;
      if (!jumped && s.z <= 14 && r.walk.jump()) jumped = true;
      if (r.walker().airborne) air++;
      if (s.z < -160) r.stick.forward = 0;
    });
    r.stick.forward = 0; await r.step(120);
    const s = r.walker().state, last = r.room[r.room.length - 1]!;
    expect(jumped, 'the jump was taken').toBe(true);
    expect(air, 'and it flew').toBeGreaterThan(20);
    expect(r.client.reseats).toBe(0);
    expect(Math.abs(s.y), 'on the floor below').toBeLessThan(1.5);
    expect(Math.hypot(s.x - last[0], s.y - last[1], s.z - last[2]), 'with the room\'s body').toBeLessThan(2);
  });

  it.each([75, 150, 300])('a jump whose flight crosses floorless seams, an ordinary correction on the way (the page 3 u off the room at take-off), one-way delay %d ms: not stood back, `reseats` 0, the page with the room at the end', async (ms) => {
    const r = await shared(SEAMS, ms);
    r.stick.forward = 1;
    let jumped = false, seam = 0, deep = 0;
    await r.step(6 * 60, () => {
      const s = r.walker().state;
      if (!jumped && s.z <= 14 && r.walk.jump()) { jumped = true; r.walk.nudge(3, 0, 0); }   // the two movers now disagree by 3 u: every ack of the flight carries a real error
      if (r.walk.overNoFloor()) { seam++; if (TOP - s.y > 20) deep++; }
      if (s.z < -160) r.stick.forward = 0;
    });
    r.stick.forward = 0; await r.step(120);
    const s = r.walker().state, last = r.room[r.room.length - 1]!;
    expect(jumped, 'the jump was taken').toBe(true);
    expect(r.client.corrections.small + r.client.corrections.snapped, 'and corrected on the way').toBeGreaterThan(0);
    expect(r.client.reseats).toBe(0);
    expect(seam, 'ticks of the flight over a floorless seam').toBeGreaterThan(0);
    expect(r.walker().airborne, 'landed').toBe(false);
    expect(Math.hypot(s.x - last[0], s.y - last[1], s.z - last[2]), 'with the room\'s body').toBeLessThan(2);
    if (process.env.S2U_CUF_LOG) console.log(`one-way ${ms} ms: ticks over a floorless seam ${seam}, of them more than 20 u under the ledge ${deep}; ended at [${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}]`);
  });
});
