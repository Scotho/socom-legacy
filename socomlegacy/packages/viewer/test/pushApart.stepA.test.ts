// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type WalkInput } from '../src/mover';
import { R4_TRAVERSAL_NOFIRE_READING } from '../src/net/fireCapability';
import { PUSH_APART_CLIMB_GATE_READING, PUSH_APART_DEAD_CARRIED_READING, type OtherBody } from '../src/pushApart';

/**
 * R0004-GATES row 3, step A (the main controller's word, 2026-12-14: "onTop only"; research 426 s11; reading, pending
 * review): `Walker.pushApart` passes the action on top to `contactSlide` (`OwnBody.onTop`), so r0004's entry floor
 * (D4:L456049-456052), climb gate (D4:L456055-456058) and the flag's two transitions with the stance-only upright test
 * (D4:L456059-456064, D4:L456107-456132) act on every walker. The muzzle push (step B) is not passed. The rig's legs S2,
 * L2, S3 and W3 are expected to stay red (they need step B); S1, S11, S12, L1 and L7 must not move. Unit tier: a flat
 * synthetic floor, no game data.
 */

const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 2000, cellsX: 4, cellsZ: 4, originX: -4000, originZ: -4000 };
const floor: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-4000, 0, 4000, 4000, 0, 4000, 4000, 0, -4000, -4000, 0, -4000]),
};
const owners: CollisionOwner[] = [{ modelName: floor.modelName, path: floor.path, first: 0, count: 1 }];
const GRID = buildGrid(params, [], [], [floor], owners);
const STILL: WalkInput = { forward: 0, right: 0, boost: false };

/** A walker on the floor at the origin facing +x... and a standing body `at` u along +x. */
function walkerBeside(at: number, stance: OtherBody['stance'] = 'stand'): Walker {
  const w = new Walker(GRID);
  w.place(0, 20, 0);
  for (let i = 0; i < 30; i++) w.tick(STILL);                       // settled on the floor
  w.bodies = () => [{ x: w.state.x + at, y: w.state.y, z: w.state.z, stance }];
  return w;
}

describe('R0004-GATES row 3, step A: the action on top through Walker.pushApart (reading, pending review)', () => {
  it('item (4): the climb gate is fireCapability\'s climb list (R4_TRAVERSAL_NOFIRE_READING) less Step up, with Hang -> Climb (rifle and pistol) -- one mapping, held equal here', () => {
    const want = new Set([...R4_TRAVERSAL_NOFIRE_READING.filter((c) => c !== 'seal_step_up'), 'seal_hang2climbup', 'seal_p_hang2climbup']);
    expect([...PUSH_APART_CLIMB_GATE_READING].sort()).toEqual([...want].sort());
  });

  it('item (3): the original\'s dead, dying and carried terms (stance words 8 and 10, a play pushed at posture 8) are named: the port\'s dead mover (Walker.dead) slides against no body (C89-2, held by pushApart.c89.test.ts)', () => {
    expect(PUSH_APART_DEAD_CARRIED_READING).toBe('no dead (Walker.dead) or carried mover slides, and no dead body is offered');
  });

  it('the floor through the walker: a 0.005 u glide (0.3 u/s, under the floor scaled to the tick) 11 u from a standing body keeps its whole move (D4:L456049-456052); 0.5 u is slid as before', () => {
    const w = walkerBeside(11);
    const x0 = w.state.x;
    w.glide(0.005, 0);
    expect(w.state.x - x0, 'under the floor: no site runs').toBeCloseTo(0.005, 6);
    const v = walkerBeside(11);
    const v0 = v.state.x;
    v.glide(0.5, 0);
    expect(v.state.x - v0, 'over it: the inward part removed').toBeCloseTo(0, 6);
  });

  it('Walker.pushApart passes the action on top (C89-1: the door\'s push while it moves the body) and the move\'s span (G1), and no muzzle (step B not passed)', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/mover.ts'), 'utf8');
    const body = src.slice(src.indexOf('private pushApart(d: [number, number, number])'));
    const fn = body.slice(0, body.indexOf('\n  }\n'));
    expect(fn).toMatch(/const onTop = this\.pushedMove_ \?\? this\.action_\?\.name \?\? null;/);
    expect(fn).toMatch(/contactSlide\(s\.x, s\.y, s\.z, this\.stance, d, others, this\.bodyAi, carried, \{ onTop, span: this\.moveSpan \?\? \(this\.clocked \|\| TICK\) \}\)/);
  });
});

/**
 * The review of record of f5954203dc (F1, fix before landing; F2): the move floor is the original's test of a FRAME's
 * displacement (`FUN_00554730` D4:L456049-456052; r0001 `FUN_0054f7e0` D:L417418-417421), so on the port's 60 Hz tick it is
 * scaled to the tick (`PUSH_APART_FLOOR_TICK_BRIDGE_READING`): a prone crawl over the original's 0.424 u/s is held at
 * contact, one under it creeps, as the original's under-floor move does. And a body rising from prone (the reversed
 * transition on top, the stance word already the target, D4:L456059-456064, D4:L456107-456132) passes every body while it
 * plays: r0004's reading, pinned here through the walker.
 */
describe("the review of record: the floor at the frame's cadence, and the get-up, through the walker", () => {
  const prone = (): Walker => { const w = new Walker(GRID); w.place(0, 20, 0); w.stance = 'prone'; for (let i = 0; i < 30; i++) w.tick(STILL); return w; };
  /** The crawl's direction and its speed at stick `f` (u/s), from a free run. */
  const crawlOf = (f: number) => {
    const w = prone(), x0 = w.state.x, z0 = w.state.z;
    for (let i = 0; i < 120; i++) w.tick({ forward: f, right: 0, boost: false });
    const dx = w.state.x - x0, dz = w.state.z - z0, d = Math.hypot(dx, dz);
    let px = w.state.x, pz = w.state.z; w.tick({ forward: f, right: 0, boost: false });
    return { ux: dx / d, uz: dz / d, speed: Math.hypot(w.state.x - px, w.state.z - pz) / (1 / 60) };
  };
  /** A prone crawl at stick `f` for 3 s toward a prone teammate 15.9 u ahead (8 + 8 = 16 is contact): the end distance. */
  const crawlInto = (f: number): number => {
    const { ux, uz } = crawlOf(1);
    const w = prone();
    const mate: OtherBody = { x: w.state.x + ux * 15.9, y: w.state.y, z: w.state.z + uz * 15.9, stance: 'prone' };
    w.bodies = () => [mate];
    for (let i = 0; i < 180; i++) w.tick({ forward: f, right: 0, boost: false });
    return Math.hypot(w.state.x - mate.x, w.state.z - mate.z);
  };

  it('F1: a prone crawl at stick 0.05 (over the original\'s 0.424 u/s a frame) is held at contact, not crept into the teammate', () => {
    expect(crawlOf(0.05).speed, 'the crawl over the original\'s floor speed').toBeGreaterThan(0.424);
    expect(crawlInto(0.05)).toBeGreaterThan(15.9);
  });

  it('F1: a crawl under the original\'s 0.424 u/s creeps into him, as the original\'s under-floor move does', () => {
    const f = [0.03, 0.031, 0.032, 0.033].find((s) => { const v = crawlOf(s).speed; return v > 0.05 && v < 0.42; });
    expect(f, 'a stick whose crawl is under the floor').toBeDefined();
    expect(crawlInto(f!)).toBeLessThan(15.8);
  });

  it('F2: a prone SEAL rising to crouch passes into a standing teammate behind his carry while the reversed transition plays (the flag by action, the stance-only upright test)', () => {
    const free = prone(), f0x = free.state.x, f0z = free.state.z;
    free.changeStance('crouch');
    for (let i = 0; i < 120; i++) free.tick(STILL);
    const dx = free.state.x - f0x, dz = free.state.z - f0z, carry = Math.hypot(dx, dz);
    expect(carry, 'the get-up carries the body').toBeGreaterThan(0.5);
    const w = prone();
    const mate: OtherBody = { x: w.state.x + (dx / carry) * 12.9, y: w.state.y, z: w.state.z + (dz / carry) * 12.9, stance: 'stand' };
    w.bodies = () => [mate];
    w.changeStance('crouch');
    w.tick(STILL);
    expect(w.action?.name, 'the reversed transition on top').toBe('crouchToProne');
    expect(w.stance, 'the stance word already the target').toBe('crouch');
    for (let i = 0; i < 120; i++) w.tick(STILL);
    expect(Math.hypot(w.state.x - mate.x, w.state.z - mate.z), 'ends inside 7 + 6 = 13: no body taken while rising').toBeLessThan(12.5);
  });
});

/**
 * The delta review's G1, promoted by the main controller to a root fix: the floor test takes the MOVE's own duration
 * (`Walker.moveSpan`, else the tick's `dt`), the floor scaled by (span / GAME_FRAME_DT)^2 -- the hostages' walkers move a
 * whole game frame at a time (match `extraction.ts`, `hostageFollow.ts`), so judging their frame's move against the tick's
 * floor stopped a 0.3 u/s creep the original lets through (D4:L456049-456052).
 */
describe("G1: the floor scaled to the move's own duration", () => {
  const FRAME = 525 / 15734;                                          // `GAME_FRAME_DT`

  it("a frame's move of 0.3 u/s (a hostage's step) into a standing body 11 u off creeps, as the original's under-floor move", () => {
    const w = walkerBeside(11);
    (w as unknown as { moveSpan: number | null }).moveSpan = FRAME;
    const x0 = w.state.x;
    w.glideAi(0.3 * FRAME, 0);
    expect(w.state.x - x0).toBeCloseTo(0.3 * FRAME, 6);
  });

  it("a frame's move of 0.5 u/s is slid (over the floor), as before", () => {
    const w = walkerBeside(11);
    (w as unknown as { moveSpan: number | null }).moveSpan = FRAME;
    const x0 = w.state.x;
    w.glideAi(0.5 * FRAME, 0);
    expect(w.state.x - x0).toBeCloseTo(0, 6);
  });

  it("a walker's tick is unchanged: 0.6 u/s over a tick slid, 0.3 u/s kept", () => {
    const v = walkerBeside(11), v0 = v.state.x;
    v.glide(0.6 / 60, 0);
    expect(v.state.x - v0).toBeCloseTo(0, 6);
    const k = walkerBeside(11), k0 = k.state.x;
    k.glide(0.3 / 60, 0);
    expect(k.state.x - k0).toBeCloseTo(0.3 / 60, 6);
  });
});
