import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import {
  CROUCH_GATE_READING, CROUCH_GATE_REACH_READING, OBSTACLE_PUSH_READING, OBSTACLE_SLOT_LIMIT_R0001, OBSTACLE_SLOT_READING, obstacleKept,
  obstacleMerge, obstaclePush, PRONE_GATE_READING, Walker, type WalkInput,
} from '../src/mover';

/**
 * R0004-MOVER row 1 (research 391 section 8; simulation track, reading, pending review): THE OBSTACLE SLOT and its wall
 * push, as r0004 has them -- SetObstacleHit `r0004:0x005b69e0` (D4:L508526-508548) and ResolveWallContact
 * `r0004:0x0054f0a0` (D4:L454584-454675), with the slot's life in the stance gate `r0004:0x00558080`
 * (D4:L457634-457636, D4:L457674-457677, D4:L457707-457714) and the push's place in the displacement builder
 * `r0004:0x00552790` (D4:L455211-455224).
 *
 * Kinds of evidence, apart: the first block is a transcription unit test (the two functions' arithmetic, value for
 * value); the second runs the port's mover on a synthetic wall and holds the transcription's outcome there; the third
 * holds the mover against the capture R4P-203 of the original (r0004 on PCSX2, PC 1, 3 trials a case, unscored: a
 * reading, not a proof) where that capture binds this row. No disc, no capture file is read here.
 *
 * THE PUSH IS HELD (`OBSTACLE_PUSH_READING` 'held'; research 391 section 8.10; the main controller's ruling R2548 (4),
 * 2026-12-14): the rig's capture (a) shows a rifle-up body at a tall face is already held about 16 u out by the weapon
 * line's wall push (LATER 1578, not built), where this row's push shoved it 6.2 -> 11.07 and crouched it. So the second
 * block now pins that the slot is STORED AND CLEARED as r0004's gate has it and that it MOVES NOBODY; the first block
 * still holds the push's arithmetic, value for value. The mover cases of the push itself (the frames 9.68 and 11.072 u,
 * the grant) are in this file's history at 7723d692c6 and return when the push is rebuilt behind LATER 1578.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };

function floor(minX: number, minZ: number, maxX: number, maxZ: number, y: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]),
  };
}
/** A vertical face on the plane x = `x`. */
function wallX(x: number, z0: number, z1: number, y0: number, y1: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/wall', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x, y0, z0, x, y0, z1, x, y1, z1, x, y1, z0]),
  };
}
/** A face rising from the line x = `x` at the floor, leaning away, whose unit normal's y is `ny` (0 < ny < 1). */
function bankX(x: number, z0: number, z1: number, ny: number, length: number): WorldPoly {
  const run = ny * length, rise = Math.sqrt(1 - ny * ny) * length;
  return {
    modelName: 'worldmodel', path: 'worldmodel/bank', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x, 0, z0, x, 0, z1, x + run, rise, z1, x + run, rise, z0]),
  };
}
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const ownersOf = (polys: WorldPoly[]): CollisionOwner[] => polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
const world = (polys: WorldPoly[]): Grid => buildGrid(PARAMS, [], [], polys, ownersOf(polys));
const PLAIN = floor(-200, -200, 200, 200, 0);
const WALL_X = 50;

/** A SEAL `d` in front of the wall x = 50, turned `off` degrees from square on (the camera looks down its own -z). */
function atWall(d: number, off = 0, raised = false, polys: WorldPoly[] = [PLAIN, wallX(WALL_X, -150, 150, 0, 30)]): Walker {
  const w = new Walker(world(polys));
  expect(w.place(WALL_X - d, 2, 0)).toBe(true);
  const a = (off * Math.PI) / 180;
  w.state.yaw = (Math.atan2(-Math.cos(a), -Math.sin(a)) * 180) / Math.PI;
  w.raised = raised;
  for (let i = 0; i < 12; i++) w.tick(STILL);                    // the raise's 0.1 s in
  expect(w.footPlant.raiseWeight() > 0, 'the rifle is up').toBe(raised);
  expect(WALL_X - w.state.x).toBeCloseTo(d, 9);
  return w;
}
const off = (w: Walker): number => WALL_X - w.state.x;
/** `atWall` with the rifle up and a crouch pressed. */
function atWallPressed(d: number, a: number): Walker {
  const w = atWall(d, a, true);
  w.changeStance('crouch');
  return w;
}
/** The slot's stored normal, to 9 places (a signed zero is a zero). */
function expectNormal(w: Walker, nx: number, ny: number, nz: number): void {
  const o = w.obstacleSlot();
  expect(o, 'a face is stored').not.toBeNull();
  expect(o!.nx).toBeCloseTo(nx, 9); expect(o!.ny).toBeCloseTo(ny, 9); expect(o!.nz).toBeCloseTo(nz, 9);
}

describe('the obstacle slot, transcribed (r0004 FUN_005b69e0, FUN_0054f0a0)', () => {
  it('holds r0004\'s numbers: the segment 5 over the moved feet and 10 into the face, the limit 1.2, the gain 0.6, spent under 0.01', () => {
    expect(OBSTACLE_SLOT_READING).toEqual({ lift: 5, reach: 10, limit: 1.2, gain: 0.6, spent: 0.01 });   // D4:L454611, D4:L454617, D4:L454622, D4:L454626, D4:L454665
    expect(OBSTACLE_SLOT_LIMIT_R0001).toBe(1.3);                                                            // D:L414352, D:L414356: superseded (OT.R97)
  });

  it('SetObstacleHit keeps a face only when its normal\'s y is not over cos(max_slope) (D4:L508535); r0001 kept every hit', () => {
    const cos50 = Math.cos((50 * Math.PI) / 180);
    expect(obstacleKept(0)).toBe(true);                          // a vertical face
    expect(obstacleKept(0.64)).toBe(true);                       // steeper than 50 degrees
    expect(obstacleKept(cos50)).toBe(true);                      // the test is "cos < n_y": equal is kept
    expect(obstacleKept(0.65)).toBe(false);                      // flatter than 50 degrees: the slot is cleared
    expect(obstacleKept(1)).toBe(false);
  });

  it('ResolveWallContact pushes (1.2 - t) x 10 x 0.6 along the stored normal, t the plane\'s place on the level 10 u segment', () => {
    const slot = { x: 0, y: 3, z: 7, nx: 1, ny: 0, nz: 0 };      // a vertical face on x = 0, met 3 over the floor
    const at = (d: number): ReturnType<typeof obstaclePush> => obstaclePush(slot, [d, 0, 0]);
    expect(at(6.2).push![0]).toBeCloseTo((1.2 - 0.62) * 10 * 0.6, 12);   // 3.48 a game frame
    expect(at(6.2).push![2]).toBe(0);
    expect(at(6.2).clear).toBe(false);
    expect(at(0).push![0]).toBeCloseTo(7.2, 12);                 // on the plane: the whole 12 x 0.6
    expect(at(-2).push![0]).toBeCloseTo(8.4, 12);                // behind it: t under 0, more still
  });

  it('a push under 0.1 long is the last: applied, then the slot is cleared (D4:L454665-454667); at t 1.2 or more nothing, cleared (D4:L454670)', () => {
    const slot = { x: 0, y: 0, z: 0, nx: 1, ny: 0, nz: 0 };
    const near = obstaclePush(slot, [11.9, 0, 0]);               // t 1.19: 0.06 long, its square 0.0036
    expect(near.push![0]).toBeCloseTo(0.06, 12);
    expect(near.clear).toBe(true);
    const still = obstaclePush(slot, [11.8, 0, 0]);              // t 1.18: 0.12 long, its square 0.0144: kept
    expect(still.clear).toBe(false);
    const far = obstaclePush(slot, [12, 0, 0]);
    expect(far).toEqual({ push: null, clear: true });
  });

  it('the limit is r0004\'s 1.2, not r0001\'s 1.3: 12.5 u out r0004 lets go where r0001 pushed 0.3 more', () => {
    const slot = { x: 0, y: 0, z: 0, nx: 1, ny: 0, nz: 0 };
    expect(obstaclePush(slot, [12.5, 0, 0])).toEqual({ push: null, clear: true });
    const r1 = obstaclePush(slot, [12.5, 0, 0], OBSTACLE_SLOT_LIMIT_R0001);
    expect(r1.push![0]).toBeCloseTo(0.3, 12);
    expect(r1.clear).toBe(false);
  });

  it('a leaning kept face: the segment stays level 5 over the feet, so t is the plane\'s distance over 10 x the normal\'s level part squared', () => {
    const ny = 0.6, nx = 0.8;                                    // steeper than max_slope: kept
    const slot = { x: 0, y: 0, z: 0, nx, ny, nz: 0 };
    const feet: [number, number, number] = [4, 1, 0];
    const t = (nx * 4 + ny * (1 + 5)) / (10 * nx * nx);          // r0004:0x00288140 over r0004:0x002881b0's plane (D4:L454620-454621)
    const r = obstaclePush(slot, feet);
    expect(r.push![0]).toBeCloseTo(nx * (1.2 - t) * 6, 12);
    expect(r.push![1]).toBeCloseTo(ny * (1.2 - t) * 6, 12);      // the y part is made, counted in the spent test, never applied
    expect(r.push![2]).toBeCloseTo(0, 12);
  });

  it('the merge raises each axis to the push by its sign, and a zero push zeroes a negative axis (D4:L454628-454648)', () => {
    expect(obstacleMerge(-2, 3.48)).toEqual([3.48, true]);       // walking into the face: the push replaces it
    expect(obstacleMerge(5, 3.48)).toEqual([5, false]);          // leaving faster than the push: kept
    expect(obstacleMerge(2, -3.48)).toEqual([-3.48, true]);
    expect(obstacleMerge(-5, -3.48)).toEqual([-5, false]);
    expect(obstacleMerge(-1, 0)).toEqual([0, true]);             // "0 <= push": a negative axis is raised to 0
    expect(obstacleMerge(1, 0)).toEqual([1, false]);
  });
});

describe('the obstacle slot on the mover (r0004 FUN_00558080, FUN_00552790)', () => {
  it('the push is held: a crouch refused with the rifle up stores the face and keeps the request, and nobody moves (R2548; research 391 s8.10)', () => {
    expect(OBSTACLE_PUSH_READING).toBe('held');
    const w = atWall(6.2, 0, true);
    w.changeStance('crouch');
    expect(w.stance).toBe('stand');
    // the face as stored at the press: the ahead segment's hit on the plane, its normal facing the body
    expectNormal(w, -1, 0, 0);
    expect(w.obstacleSlot()!.x).toBeCloseTo(WALL_X, 9);
    expect(w.obstacleSlot()!.y).toBeCloseTo(CROUCH_GATE_READING.lift * 6.5, 9);   // the gate's lift, step_height x 1.2
    const x0 = w.state.x, z0 = w.state.z;
    for (let i = 0; i < 144; i++) {                              // 2.4 s, the capture (a)'s tail after the request
      w.tick(STILL);
      expect(w.state.x, `tick ${i}: no displacement from the slot`).toBe(x0);
      expect(w.state.z).toBe(z0);
      expect(w.state.vx).toBe(0);
    }
    expect(w.stance, 'not taken while the rifle is up and the caster meets the face').toBe('stand');
    expect(w.pendingStance).toBe('crouch');
    expect(w.obstacleSlot(), 'the slot stands with the request (D4:L457714)').not.toBeNull();
    expect(6.2).toBeLessThan(CROUCH_GATE_REACH_READING.stand * CROUCH_GATE_READING.scale);
  });

  it('the stored normal is the face\'s whatever the facing: 30 degrees off square it is still square to the wall, and nobody moves', () => {
    const w = atWallPressed(6.2, 30);
    expectNormal(w, -1, 0, 0);
    const x0 = w.state.x, z0 = w.state.z;
    for (let i = 0; i < 30; i++) w.tick(STILL);
    expect([w.state.x, w.state.z]).toEqual([x0, z0]);
  });

  it('a prone refused clears the slot, rifle up or down: nothing pushes (D4:L457674-457677)', () => {
    for (const raised of [true, false]) {
      const w = atWall(6.2, 0, raised);
      w.changeStance('prone');
      expect(w.obstacleSlot()).toBeNull();
      for (let i = 0; i < 60; i++) w.tick(STILL);
      expect(w.stance).toBe('stand');
      expect(off(w)).toBeCloseTo(6.2, 9);
      expect(w.obstacleSlot()).toBeNull();
    }
  });

  it('the stored face is the first FRONT face: a reverse-wound face 3 u ahead is passed over, the wall 6.2 u out stored with its own normal (Codex C59 (1))', () => {
    // The caster's hit is the hull's one-sided crossing (`r0004:0x002eff40` sets the side word 0x20 on a hull collider,
    // D4:L195766-195774; research 281 s4.3): a face whose own normal points away from the segment's start is no hit, so
    // the AHEAD segment's hit handed to SetObstacleHit (D4:L454944-454945) is the wall behind it.
    const w = atWall(6.2, 0, true, [PLAIN, wallX(WALL_X, -150, 150, 0, 30), wallX(WALL_X - 3, 150, -150, 0, 30)]);
    w.changeStance('crouch');
    expect([w.stance, w.pendingStance]).toEqual(['stand', 'crouch']);
    expect(w.obstacleSlot()!.x, 'the front face, not the nearer back face at x = 47').toBeCloseTo(WALL_X, 9);
    expectNormal(w, -1, 0, 0);
  });

  it('a back face alone stores nothing: the rifle-up crouch 6.2 u from a reverse-wound wall is taken, the slot clear (D4:L454945)', () => {
    const w = atWall(6.2, 0, true, [PLAIN, wallX(WALL_X, 150, -150, 0, 30)]);
    w.changeStance('crouch');
    expect(w.stance).toBe('crouch');
    expect(w.pendingStance).toBeNull();
    expect(w.obstacleSlot()).toBeNull();
  });

  it('a face flatter than max_slope refuses the crouch but is not kept: no push, where r0001 stored it (D4:L508535)', () => {
    // n_y 0.66: 48.7 degrees, inside the port's wall band (|n_y| < 0.7) and under max_slope's 50 degrees.
    const w = atWall(2, 0, true, [PLAIN, bankX(WALL_X, -150, 150, 0.66, 40)]);
    expect(w.stanceGate('crouch')).toBe('kept');                 // the ahead segment meets the bank 7.8 up
    w.changeStance('crouch');
    expect(w.obstacleSlot()).toBeNull();
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(w.stance).toBe('stand');
    expect(off(w)).toBeCloseTo(2, 9);
    // the same press at a bank just steeper than max_slope is kept (and, the push held, moves nobody)
    const kept = atWall(2, 0, true, [PLAIN, bankX(WALL_X, -150, 150, 0.6, 40)]);
    kept.changeStance('crouch');
    expectNormal(kept, -0.8, 0.6, 0);
    for (let i = 0; i < 30; i++) kept.tick(STILL);
    expect(off(kept)).toBeCloseTo(2, 9);
  });

  it('the push held, ResolveWallContact still clears the slot where r0004 does: a face stored 12.5 u out (t 1.25) or 11.9 u out (a spent push) is cleared by each frame\'s resolve and stays clear to the frame\'s end (Codex C59 (3), C67)', () => {
    // A prone body asking to crouch with the rifle up reaches 14.59 + 0.5 = 15.09 ahead: the caster stores a face 12.5 u
    // out and keeps the request (D4:L457714). The builder calls ResolveWallContact once a game frame while the slot is set
    // (D4:L455211-455224), which clears it at t >= 1.2 (D4:L454669-454671) and after a push whose square is under 0.01
    // (D4:L454665-454667) -- whether or not the displacement is kept. The applier's caster, which stores it, runs once a
    // frame in the SEAL's PreTick, before the Tick that runs the builder (r0001's task list: every +0x14 at priority 1.0,
    // D:L50922, D:L145122-145124, before every +0x18 at 4.6, D:L50925, D:L145103-145105; PreTick `FUN_00551ec0` calls the
    // applier, D:L418609; Tick's +0x28 is the builder, D:L418458). So a face the resolve clears stays clear until the next
    // frame's PreTick: the port's later ticks of the frame, which ask the gate again, store nothing -- at the closing tick
    // of a multi-tick frame the slot is still clear.
    expect(CROUCH_GATE_REACH_READING.prone + CROUCH_GATE_READING.pronePad).toBeGreaterThan(12.5);
    for (const [d, clears] of [[12.5, true], [11.9, true], [11, false]] as const) {
      const w = atWall(d, 0, true);
      w.stance = 'prone';
      w.changeStance('crouch');
      expect([w.stance, w.pendingStance], `${d} u`).toEqual(['prone', 'crouch']);
      expect(w.obstacleSlot(), `${d} u: stored at the press`).not.toBeNull();
      let frameTicks = 0, closings = 0, resolved = false;          // the press stored it mid-frame: no resolve until a frame starts
      for (let i = 0; i < 60; i++) {
        if (w.startsGameFrame()) { frameTicks = 0; resolved = true; }
        frameTicks++;
        w.tick(STILL);
        const closing = w.startsGameFrame();                     // the next tick starts a frame: this one closed it
        if (closing && frameTicks >= 2) {
          closings++;
          expect(w.obstacleSlot() === null, `${d} u, tick ${i}: the closing tick of a ${frameTicks}-tick frame`).toBe(clears);
        }
        if (resolved) expect(w.obstacleSlot() === null, `${d} u, tick ${i}`).toBe(clears);
      }
      expect(closings, 'multi-tick frames closed').toBeGreaterThan(10);
      expect([w.stance, w.pendingStance], `${d} u: still kept`).toEqual(['prone', 'crouch']);
      expect(off(w), `${d} u: nobody moved (the push held)`).toBeCloseTo(d, 9);
    }
  });

  it('the clear lasts its frame only: the same body moved to 11 u mid-frame gets the face back on the next frame\'s opening tick, not before (Codex C75)', () => {
    const w = atWall(12.5, 0, true);
    w.stance = 'prone';
    w.changeStance('crouch');
    let i = 0;
    for (; i < 60; i++) {                                        // to a frame's opening tick with more ticks in its frame
      const first = w.startsGameFrame();
      w.tick(STILL);
      if (first && !w.startsGameFrame()) break;
    }
    expect(i).toBeLessThan(60);
    expect(w.obstacleSlot(), 'cleared by this frame\'s resolve (t 1.25)').toBeNull();
    w.state.x = WALL_X - 11;                                     // inside the limit now (t 1.1), mid-frame
    let rest = 0;
    while (!w.startsGameFrame()) {
      w.tick(STILL);
      rest++;
      expect(w.obstacleSlot(), `the frame's later tick ${rest}: nothing stores in a frame whose resolve cleared it`).toBeNull();
    }
    expect(rest).toBeGreaterThan(0);
    w.tick(STILL);                                               // the next frame's opening tick: the applier stores, the resolve keeps it
    expect(w.obstacleSlot(), 'back on the next frame\'s opening tick').not.toBeNull();
    expect(w.obstacleSlot()!.x).toBeCloseTo(WALL_X, 9);
    expect([w.stance, w.pendingStance]).toEqual(['prone', 'crouch']);
  });

  it('a one-shot owning the body clears the slot each frame: the outer gate\'s refusal (D4:L457634-457636)', () => {
    const w = atWall(6.2, 0, true);
    w.changeStance('crouch');
    expect(w.obstacleSlot()).not.toBeNull();
    expect(w.hold('seal_throwgrenade')).toBe(true);
    w.tick(STILL);
    expect(w.obstacleSlot()).toBeNull();
    expect(w.pendingStance).toBe('crouch');                      // the request waits under the one-shot, as before
  });

  it('a placing starts the body with no slot (the body\'s making, D4:L458549)', () => {
    const w = atWall(6.2, 0, true);
    w.changeStance('crouch');
    expect(w.obstacleSlot()).not.toBeNull();
    expect(w.place(0, 2, 0)).toBe(true);
    expect(w.obstacleSlot()).toBeNull();
  });

  it('a query of the gate stores nothing: only the applier writes the slot', () => {
    const w = atWall(6.2, 0, true);
    expect(w.stanceGate('crouch')).toBe('kept');
    expect(w.crouchRefused()).toBe(true);
    expect(w.proneRefused()).toBe(true);
    expect(w.stanceRefused('stand', 'crouch')).toBe(true);
    expect(w.obstacleSlot()).toBeNull();
  });

  it('a kept state carries the slot: cleared after the save, it is back as kept on the restore, before any tick', () => {
    // Codex C59 F7: this checks the slot's own round trip only. It cannot check nonzero travel while the push is held --
    // nothing moves the body off the slot -- so the replay of a pushed body is owed with the push's rebuild (research 391
    // s8.10's owed list).
    // The second reader's F7: the slot is read back BEFORE another tick (the pending request would store it again), and
    // from a state that differs from the saved one (a one-shot on top has cleared it).
    const w = atWall(6.2, 0, true);
    w.changeStance('crouch');
    w.tick(STILL);
    const slot = { ...w.obstacleSlot()! };
    const kept = w.saveState();
    expect(w.hold('seal_throwgrenade')).toBe(true);
    w.tick(STILL);
    expect(w.obstacleSlot()).toBeNull();
    w.restoreState(kept);
    expect(w.obstacleSlot()).toEqual(slot);
    expect(w.holding).toBeNull();
  });
});

describe('the mover against the capture R4P-203 (r0004 on PCSX2, the guardwall, rifle down; 3 trials a case; a reading)', () => {
  it('square on and 30 degrees off, a crouch or a prone pressed at the face is refused and nothing moves', () => {
    // The capture's rest distances: 6.18 u square on, 6.47 / 6.72 u at 30 degrees.
    for (const [d, a] of [[6.18, 0], [6.47, 30], [6.72, -30]] as const) {
      for (const stance of ['crouch', 'prone'] as const) {
        const w = atWall(d, a, false);
        const x0 = w.state.x, z0 = w.state.z;
        w.changeStance(stance);
        for (let i = 0; i < 60; i++) w.tick(STILL);
        expect(w.stance, `${stance} at ${d} u, ${a} degrees`).toBe('stand');
        expect(w.state.x).toBe(x0);
        expect(w.state.z).toBe(z0);
        expect(w.obstacleSlot()).toBeNull();
      }
    }
  });

  it('60 degrees off, both are granted: the ahead segment passes the face (the gate\'s reaches, 11.2 and 9.03 x 1.2)', () => {
    // Codex C59 F7: the case ends at the press. The capture's travel after these grants (prone 5.9 -> 8.0 u and so on,
    // research 391 s8.7) is not this row's -- the slot is clear there -- and is not measured here.
    // The capture's distances at the press: prone 5.9 and 6.26 u, crouch 6.15 and 6.20 u.
    for (const [d, a, stance] of [[5.9, 60, 'prone'], [6.26, -60, 'prone'], [6.15, 60, 'crouch'], [6.2, -60, 'crouch']] as const) {
      const w = atWall(d, a, false);
      expect(d / Math.cos(Math.PI / 3)).toBeGreaterThan(stance === 'prone' ? PRONE_GATE_READING.ahead : CROUCH_GATE_REACH_READING.stand * CROUCH_GATE_READING.scale);
      w.changeStance(stance);
      expect(w.stance, `${stance} at ${d} u, ${a} degrees`).toBe(stance);
      expect(w.obstacleSlot()).toBeNull();                       // a granted gate's null hit clears the slot (D4:L454945)
    }
  });
});
