import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import {
  encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, Button, type Command, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import type { Traversal } from '../../viewer/src/traversal';
import { Room, type Conn } from '../src/room';

/**
 * LATER 1816, the open finding on #1110's forward (62127889ef; BATCH row 8: "a stale `landing_.dived` flag"; simulation
 * track, guarded: movement; reading, pending review), the room's half. `Room.kill` releases a move under way
 * (`releaseMove`: `Traversal.reset()` then `Walker.setAirborne(true)`). F-A (76fd72df56) leaves a prone body on the
 * floor whose last landing was a dive's where it lies -- meant for that dive's own slide; but the last landing lives
 * until the body next leaves the floor, so a body that dived off a ledge, came to rest, stood and dived again on the
 * flat took F-A's return when killed in the second dive's slide, where the same dive by a body whose last landing was
 * no dive's takes the ordinary release. The stale flag must not change the outcome (the dive ends down and at rest,
 * `Traversal.diveTick`, decomp 418158-418167).
 *
 * The room as `roomDiveFatal.test.ts` drives it: the Terrorist (player 1) on a ledge 40 units up, running toward -x.
 * Synthetic geometry.
 */

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };

function ledgeMap(height: number, edge: number): SimMap {
  const poly = (x0: number, x1: number, y: number, path: string): WorldPoly => ({
    modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x0, y, -1000, x1, y, -1000, x1, y, 1000, x0, y, 1000]),
  });
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2 }];
  const ground = packGround(PARAMS, [poly(edge, 1000, height, 'worldmodel/ledge'), poly(-1000, edge, 0, 'worldmodel/floor')], owners);
  const slot = (side: 0 | 1, index: number, x: number, y: number, z: number): SpawnSlot => ({
    side, index, position: [x, y, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, 0, -200 + i * 50), slot(1, i, 400, height, -200 + i * 50)]);
  return { stem: 'MP99', name: 'LEDGE', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
}

/** Two players seated, classic at once; `step` sends each a command (player 1's with `held`) and steps the room once. */
function setup(m: SimMap) {
  let now = 0, seed = 1;
  const room = new Room(m, null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0 });
  for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99' }, `10.0.0.${id}`);
  const step = (walking: number | null = null, held: Partial<Command> = {}): void => {
    for (const id of [1, 2]) {
      const p = room.player(id);
      if (!p) continue;
      room.binary(id, encodeCommands({ viewTick: room.tick, commands: [{ seq: p.sim.seq + 1, forward: id === walking ? 1 : 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...(id === 1 ? held : {}) }] }));
    }
    room.step();
    now += 1000 / 60;
  };
  for (let i = 0; i < 30; i++) step();
  const p = room.player(1)!;
  const w = p.sim.walker, t = p.sim.moves as Traversal;
  /** Runs 40 commands and dives (the prone press), then 3 commands into the dive. */
  const diveOnTheFlat = (): void => {
    for (let i = 0; i < 40; i++) step(1);
    step(1, { buttons: Button.Stance, stance: 2 });
    expect(t.inDive(), 'the dive taken').toBe(true);
    for (let i = 0; i < 3; i++) step(null, { stance: 2 });
    expect(t.inDive(), 'the dive under way').toBe(true);
    expect(w.airborne, 'on the floor').toBe(false);
  };
  /** `Room.kill`'s own lines, as `roomDiveFatal.test.ts`'s hang case calls them; then what the release left. */
  const kill = (): { airborne: boolean; action: string | null; landingKept: boolean } => {
    type Seat = NonNullable<ReturnType<Room['player']>>;
    (room as unknown as { kill(v: Seat, k: Seat | null, weapon: string | null, how: 'fall', cause: number): void }).kill(p, null, null, 'fall', 0xfd);
    expect(p.alive).toBe(false);
    return { airborne: w.airborne, action: w.action?.name ?? null, landingKept: w.landing !== null };
  };
  return { room, step, p, w, t, diveOnTheFlat, kill };
}

/**
 * N1 of the fresh review of 911d5902db (older than that delta: F-A's own case): the page's death (`WalkMode.setDead`,
 * viewer `walk.ts` L2469) runs `Traversal.reset(w)` -- `Walker.setAirborne(false)`: the slide stopped, the action and the
 * hold ended -- before its release, so F-A's return there leaves a body with no hold. The room's `releaseMove` resets
 * WITHOUT the walker, so F-A's return left the hold running. The original's death ends the overlay and pops the stack
 * (`FUN_005a2490`: `FUN_005a5da0` at D:L459781, `FUN_0058a4d0` at D:L459803). A kit hold can run during the dive's floor
 * slide in the port (`Walker.hold` refuses only in the air and a still clip over 20 a second; `Traversal.canDive`
 * refuses an action, not a hold). Two twins of one room: one killed by `Room.kill`, one released by the page's own lines.
 */
describe("LATER 1816 N1: a diver killed in its dive's post-landing slide is released alike by the room and the page", () => {
  /** Player 1 dives off the 40-unit edge, lands alive, slides 3 commands, and starts the prone reload's hold. */
  function sliding() {
    const r = setup(ledgeMap(40, 340));
    for (let i = 0; i < 40; i++) r.step(1);
    r.step(1, { buttons: Button.Stance, stance: 2 });
    let landed = false;
    for (let i = 0; i < 300 && !landed; i++) { const was = r.w.airborne; r.step(null, { stance: 2 }); landed = was && !r.w.airborne; }
    expect(landed, 'off the edge and landed').toBe(true);
    expect(r.p.alive).toBe(true);
    for (let i = 0; i < 3; i++) r.step(null, { stance: 2 });
    expect([r.t.inDive(), r.w.airborne, r.w.landing?.dived], "in the dive's slide after its landing").toEqual([true, false, true]);
    expect(r.w.hold('seal_prone_reload'), 'a hold during the slide').toBe(true);
    return r;
  }
  const after = (w: ReturnType<typeof sliding>['w']) => ({ airborne: w.airborne, action: w.action?.name ?? null, hold: w.holding?.clip ?? null });

  it("Room.kill ends the hold as the page's setDead does (Traversal.reset(w) then setAirborne(true)), and neither lifts the body", () => {
    const page = sliding();
    page.t.reset(page.w); page.w.setAirborne(true);              // viewer walk.ts L2469: the page's own death lines
    const expected = after(page.w);
    expect(expected, "the page's release: on the floor, no hold").toEqual({ airborne: false, action: null, hold: null });
    const room = sliding();
    expect(room.kill().airborne, 'F-A: the corpse is not lifted').toBe(false);
    expect(after(room.w), "the room's release, as the page's").toEqual(expected);
  });

  /**
   * N1-a of the fold's read: the page's `setAirborne(false)` also clears what the landing left -- the take-off's carry
   * (`carried`, the dive's velocity at the edge: the landing does not zero it), `jumpDelay`, `launchPopped_` and the
   * walked frame's height (`forgetFrameHeight`: `groundFrameDrop_`, `groundFrameUndone_`, `plantLiftedFrame_`). Both
   * twins are then dead in the room (the page's twin killed by `Room.kill` after its own lines, whose `releaseMove`
   * finds no move), and stepped 10 commands: the same place and velocity each tick.
   */
  it("N1-a: the room's release clears what the page's reset clears, its whole kept state, and the two corpses then move alike", () => {
    // The fields the page's reset clears that the landing did not (N1-a), each required in the kept state; then the WHOLE
    // kept state compared (the second reader of 5c8c5c8114), bar one field by name:
    // `placement` -- a module-wide serial (`placementSerial`, `Walker.reset`) each twin room's spawns take in turn, so the
    // second twin's is higher whatever its release; bookkeeping, not the body.
    // And every FUNCTION-valued field, by type: the room sets them per room as closures (`fallKills`, room.ts ~:6872; the
    // hold, hand, climb-lock, launcher, reload and turret callbacks, ~:10682-10729), so each twin room's are different
    // objects -- not the body's state.
    const FIELDS = ['carried', 'jumpDelay', 'launchPopped_', 'groundFrameDrop_', 'groundFrameUndone_', 'plantLiftedFrame_'];
    const EXCLUDED = ['placement'];
    const fields = (w: ReturnType<typeof sliding>['w']): Record<string, unknown> => {
      const all = { ...(w.saveState() as unknown as Record<string, unknown>) };
      for (const k of [...FIELDS, ...EXCLUDED]) expect(k in all, k).toBe(true);
      for (const k of EXCLUDED) delete all[k];
      for (const [k, v] of Object.entries(all)) if (typeof v === 'function') delete all[k];
      return all;
    };
    const page = sliding();
    page.t.reset(page.w); page.w.setAirborne(true);              // viewer walk.ts L2469: the page's own death lines
    page.kill();                                                 // dead in the room as the other twin is
    const room = sliding();
    const carriedAt = (room.w.saveState() as unknown as { carried: number[] }).carried;
    room.kill();
    expect(fields(room.w), `the room's release, as the page's (the carry before it: ${carriedAt.join(', ')})`).toEqual(fields(page.w));
    const at = (w: ReturnType<typeof sliding>['w']) => { const s = w.state; return [s.x, s.y, s.z, s.vx, s.vy, s.vz, w.airborne]; };
    for (let i = 0; i < 10; i++) {
      page.step(null, { stance: 2 }); room.step(null, { stance: 2 });
      expect(at(room.w), `tick ${i + 1} after the death`).toEqual(at(page.w));
    }
  });
});

describe("LATER 1816, F-A's stale landing in the room: a dive long ended does not keep its landing's release exception", () => {
  it("dived off a 40-unit edge, at rest, stood and dived again on the flat: Room.kill in that slide takes the same release as the same dive by a body whose last landing was no dive's", () => {
    // The twin: the edge out of reach (x -900): the dive on the upper floor by a body not landed since its spawn.
    const twin = setup(ledgeMap(40, -900));
    twin.diveOnTheFlat();
    expect(twin.w.landing, 'no landing since the spawn').toBeNull();
    const expected = twin.kill();

    const { step, p, w, t, diveOnTheFlat, kill } = setup(ledgeMap(40, 340));
    for (let i = 0; i < 40; i++) step(1);
    step(1, { buttons: Button.Stance, stance: 2 });
    expect(t.inDive(), 'the first dive').toBe(true);
    let landed = false;
    for (let i = 0; i < 300 && !landed; i++) { const was = w.airborne; step(null, { stance: 2 }); landed = was && !w.airborne; }
    expect(landed, 'off the edge and landed').toBe(true);
    expect(p.alive, 'a 40-unit dive landing does not kill').toBe(true);
    const first = w.landing;
    expect(first?.dived, "the dive's landing").toBe(true);
    for (let i = 0; i < 600 && t.inDive(); i++) step(null, { stance: 2 });
    expect(t.inDive(), 'the dive ended at rest').toBe(false);
    for (let i = 0; i < 10; i++) step(1, { stance: 2 });         // a crawl
    step(null, { buttons: Button.Stance, stance: 0 });           // up
    for (let i = 0; i < 300 && (w.stance !== 'stand' || w.action !== null); i++) step(null);
    expect([w.stance, w.action?.name ?? null], 'stood up').toEqual(['stand', null]);
    diveOnTheFlat();
    expect(w.landing, "still the first dive's landing: the body never left the floor").toBe(first);
    expect(kill(), "the ordinary release, as the twin's").toEqual(expected);
  });
});
