import { describe, expect, it } from 'vitest';
import { buildGrid, polygonNormal, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import {
  CROUCH_GATE_READING, CROUCH_GATE_REACH_READING, OBSTACLE_SLOT_CROUCH_KEEP_READING, PRONE_GATE_READING,
  STANCE_REFUSED_REQUEST_READING, STANCE_REFUSED_REQUEST_R0001, STANCE_WATER_REFUSAL_ONLINE_READING, TICK, Walker, type WalkInput,
} from '../src/mover';
import { MoverSim } from '../src/net/moverSim';
import { Button, STANCE_CODES, type Command } from '../src/net/protocol';

/**
 * R0004-MOVER row 4 (research 391 section 10; simulation track, reading, pending review): A REFUSED STANCE REQUEST IS
 * DROPPED, as r0004's stance gate CanChangeStance `r0004:0x00558080` (D4:L457618-457770) has it beside r0001's
 * `FUN_00552ec0` (D:L418914-419016):
 * - a PRONE the obstacle caster refuses is written back to the stance (D4:L457673-457677; r0001 left the request,
 *   D:L418936-418940);
 * - a CROUCH the caster refuses is written back when the raise envelope's weight is exactly 0, the rifle fully down
 *   (D4:L457707-457713), and left standing otherwise (D4:L457714) -- with the obstacle slot, so the wall push runs and
 *   the gate is asked again (research 391 section 8.3; `test/obstacleSlot.test.ts`); r0001 left it always
 *   (D:L418964-418967);
 * - the outer refusal (a one-shot on top) and a transition's own refusal return 0 with the request untouched in both
 *   builds (D4:L457635-457664, D4:L457669-457672, D4:L457696-457699).
 *
 * Kinds of evidence, apart: the first block is a transcription unit test (the gate's answers); the second runs the
 * port's mover on a synthetic wall; the third holds the mover against the capture R4P-201 of the original (r0004 on
 * PCSX2, PC 4, M51 slot 5's rock face, rifle down, 2 trials a case and a control of 3; unscored: a reading, not a
 * proof). No disc, no capture file is read here.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const BACK: WalkInput = { forward: -1, right: 0, boost: false };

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
const WALLED: WorldPoly[] = [PLAIN, wallX(WALL_X, -150, 150, 0, 30)];
/** The yaw, in degrees, facing from (x, z) toward (tx, tz) (the camera looks down its own -z). */
const facing = (x: number, z: number, tx: number, tz: number): number => (Math.atan2(-(tx - x), -(tz - z)) * 180) / Math.PI;

/** A SEAL `d` in front of the wall x = 50, square on, the rifle up or down and its envelope settled. */
function atWall(d: number, raised = false, polys: WorldPoly[] = WALLED): Walker {
  const w = new Walker(world(polys));
  expect(w.place(WALL_X - d, 2, 0)).toBe(true);
  w.state.yaw = facing(WALL_X - d, 0, WALL_X, 0);
  w.raised = raised;
  for (let i = 0; i < 12; i++) w.tick(STILL);                    // the raise's 0.1 s in
  expect(w.footPlant.raiseWeight() > 0, 'the rifle is up').toBe(raised);
  expect(WALL_X - w.state.x).toBeCloseTo(d, 9);
  return w;
}
const off = (w: Walker): number => WALL_X - w.state.x;
const seconds = (s: number): number => Math.round(s / TICK);

describe('the stance gate\'s refusals, transcribed (r0004 0x00558080 beside r0001 FUN_00552ec0)', () => {
  it('names r0004\'s rule and r0001\'s: a refused prone dropped, a refused crouch dropped with the rifle fully down and kept with it up', () => {
    expect(STANCE_REFUSED_REQUEST_READING).toEqual({ prone: 'dropped', crouchRifleDown: 'dropped', crouchRifleUp: 'kept' });   // D4:L457675, D4:L457711, D4:L457714
    expect(STANCE_REFUSED_REQUEST_R0001).toBe('kept');                                                                        // D:L418936-418940, D:L418964-418967: superseded (OT.R97)
    expect(OBSTACLE_SLOT_CROUCH_KEEP_READING).toBe('rifle-up');  // the slot stands exactly where the request does (D4:L457711-457712: one branch)
    expect(STANCE_WATER_REFUSAL_ONLINE_READING).toBe('not-built');
  });

  it('the gate answers `reset` -- the request written back -- for a prone at a face, rifle up or down (D4:L457673-457677)', () => {
    for (const raised of [false, true]) {
      const w = atWall(6.2, raised);
      expect(6.2).toBeLessThan(PRONE_GATE_READING.ahead);
      expect(w.stanceGate('prone'), `rifle ${raised ? 'up' : 'down'}`).toBe('reset');
    }
  });

  it('the gate answers `reset` for a crouch at a face with the rifle fully down, `kept` with it up (D4:L457707-457714)', () => {
    expect(6.2).toBeLessThan(CROUCH_GATE_REACH_READING.stand * CROUCH_GATE_READING.scale);
    expect(atWall(6.2, false).stanceGate('crouch')).toBe('reset');
    expect(atWall(6.2, true).stanceGate('crouch')).toBe('kept');
  });

  it('from prone the crouch gate reaches the firepoint + 0.5 and answers the same two ways (D4:L457704-457714)', () => {
    const reach = CROUCH_GATE_REACH_READING.prone + CROUCH_GATE_READING.pronePad;   // 15.09
    for (const [raised, answer] of [[false, 'reset'], [true, 'kept']] as const) {
      const w = atWall(12, raised);
      expect(12).toBeLessThan(reach);
      w.stance = 'prone';
      expect(w.stanceGate('crouch'), `rifle ${raised ? 'up' : 'down'}`).toBe(answer);
    }
  });

  it('a query of the gate writes nothing: only the applier drops a request', () => {
    const w = atWall(6.2, false);
    expect(w.hold('seal_throwgrenade')).toBe(true);
    w.changeStance('prone');                                     // kept under the one-shot: the outer refusal (D4:L457635)
    expect(w.pendingStance).toBe('prone');
    expect(w.stanceGate('prone')).toBe('owned');
    expect(w.proneRefused()).toBe(true);
    expect(w.pendingStance).toBe('prone');
  });
});

describe('a refused stance request on the mover (r0004 0x00557f20 asks 0x00558080 each frame)', () => {
  it('a prone refused at a face is dropped at the press: turning along the wall later takes nothing (r0001 took it there)', () => {
    const w = atWall(11, false);
    w.changeStance('prone');
    expect(w.stance).toBe('stand');
    expect(w.pendingStance, 'actor+0x374 written back to the stance').toBeNull();
    expect(w.effectiveAction().pendingStance).toBeNull();
    for (let i = 0; i < 30; i++) w.tick(STILL);
    w.state.yaw = facing(w.state.x, 0, w.state.x, -100);         // along the wall: both segments clear
    expect(w.stanceGate('prone')).toBe('open');
    for (let i = 0; i < 30; i++) w.tick(STILL);
    expect(w.stance).toBe('stand');
    expect(w.pendingStance).toBeNull();
    w.changeStance('prone');                                     // the control: a new press there is taken
    expect(w.stance).toBe('prone');
  });

  it('a crouch refused at a face with the rifle down is dropped at the press and not taken once the body is clear', () => {
    const w = atWall(6.2, false);
    w.changeStance('crouch');
    expect(w.stance).toBe('stand');
    expect(w.pendingStance).toBeNull();
    expect(w.obstacleSlot(), 'the slot cleared with it (D4:L457712)').toBeNull();
    for (let i = 0; i < seconds(2); i++) w.tick(BACK);
    expect(off(w)).toBeGreaterThan(CROUCH_GATE_REACH_READING.stand * CROUCH_GATE_READING.scale + 5);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(w.stanceGate('crouch')).toBe('open');
    expect(w.stance).toBe('stand');
    expect(w.pendingStance).toBeNull();
  });

  it('a crouch refused with the rifle up keeps the request while the caster meets the face, and is taken once it misses (D4:L457714, D4:L457729-457731)', () => {
    // The rig's capture (a) (r0004, M51 slot 18, rifle up; research 391 s8.10): the request reads 1 and the posture 0
    // from the press to the case's end, 2.4 s on. The obstacle slot's push is held (`OBSTACLE_PUSH_READING`), so the
    // body does not move here; the original's is held out by the weapon line's push (LATER 1578).
    const w = atWall(6.2, true);
    w.changeStance('crouch');
    expect(w.obstacleSlot()).not.toBeNull();
    for (let i = 0; i < seconds(2.4); i++) {
      expect(w.pendingStance, `tick ${i}: kept`).toBe('crouch');
      expect(w.stance, `tick ${i}`).toBe('stand');
      w.tick(STILL);
    }
    expect(off(w), 'nobody moved').toBeCloseTo(6.2, 9);
    w.state.yaw = facing(w.state.x, 0, w.state.x, -100);         // along the wall: the caster misses
    w.tick(STILL);
    expect(w.stance, 'the applier\'s next ask takes it').toBe('crouch');
    expect(w.pendingStance).toBeNull();
    expect(w.obstacleSlot(), 'a granted gate\'s null hit clears the slot (D4:L454945)').toBeNull();
  });

  it('a crouch kept with the rifle up is dropped once the envelope reaches exactly 0, and not before (D4:L457709-457713)', () => {
    // A face flatter than max_slope refuses the crouch and is not stored (research 391 section 8.1): no push moves the
    // body, so the request's life is the envelope's alone.
    const w = atWall(2, true, [PLAIN, bankX(WALL_X, -150, 150, 0.66, 40)]);
    w.changeStance('crouch');
    expect(w.pendingStance).toBe('crouch');
    expect(w.obstacleSlot()).toBeNull();
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(w.pendingStance, 'kept for as long as the rifle is up').toBe('crouch');
    w.raised = false;
    let down = -1;
    for (let i = 0; i < 120 && down < 0; i++) {
      w.tick(STILL);
      if (w.footPlant.raiseWeight() === 0) down = i;
      else expect(w.pendingStance, `tick ${i}: the envelope still over 0`).toBe('crouch');
    }
    expect(down, 'the rifle came down').toBeGreaterThan(0);
    w.tick(STILL);                                               // the applier's next ask reads the weight 0
    expect(w.pendingStance).toBeNull();
    expect(w.stance).toBe('stand');
    expect(off(w)).toBeCloseTo(2, 9);
  });

  it('from prone a crouch refused by the face ahead, rifle down, is dropped: the body stays prone with no request', () => {
    const w = atWall(12, false);
    w.stance = 'prone';
    w.changeStance('crouch');
    expect(w.stance).toBe('prone');
    expect(w.pendingStance).toBeNull();
    for (let i = 0; i < 30; i++) w.tick(STILL);
    expect(w.stance).toBe('prone');
  });

  it('a request kept under a one-shot is asked when it ends and dropped there: the refusal is the gate\'s, at its own turn', () => {
    const w = atWall(6.2, false);
    expect(w.hold('seal_throwgrenade')).toBe(true);
    w.changeStance('prone');
    let ticks = 0;
    while (w.holding !== null && ticks < 600) {
      expect(w.pendingStance, 'kept under the hold (D4:L457635: 0 returned, the request untouched)').toBe('prone');
      w.tick(STILL);
      ticks++;
    }
    expect(w.holding).toBeNull();
    expect(w.stance).toBe('stand');
    expect(w.pendingStance, 'asked at the hold\'s end: refused by the face, written back').toBeNull();
  });

  it('through the command path: a crouch refused rifle down, then the rifle raised on later commands, is neither pushed nor taken (the second reader\'s F2)', () => {
    // Row 1's second reader (Codex C55, F2): with the refused request left pending, a later raise stored the face and
    // pushed the body off it with no second press. The room's and the page's one rule (`MoverSim.apply`) is the path.
    const w = atWall(6.2, false);
    const sim = new MoverSim(w, null);
    const yaw = w.state.yaw, crouch = STANCE_CODES.indexOf('crouch');
    let seq = 0;
    const cmd = (over: Partial<Command> = {}): Command => ({ seq: ++seq, forward: 0, right: 0, yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...over });
    sim.apply(cmd({ buttons: Button.Stance, stance: crouch }));
    expect([w.stance, w.pendingStance, w.obstacleSlot()]).toEqual(['stand', null, null]);
    for (let i = 0; i < 90; i++) {
      sim.apply(cmd({ raised: true }));
      expect([w.stance, w.pendingStance, w.obstacleSlot()], `command ${seq}`).toEqual(['stand', null, null]);
    }
    expect(w.footPlant.raiseWeight(), 'the rifle came up').toBeGreaterThan(0);
    expect(off(w), 'nothing pushed').toBeCloseTo(6.2, 9);
    // the control: a second press, now with the rifle up, is kept with the face stored -- and moves nobody (the push held)
    sim.apply(cmd({ raised: true, buttons: Button.Stance, stance: crouch }));
    expect(w.pendingStance).toBe('crouch');
    expect(w.obstacleSlot()).not.toBeNull();
    for (let i = 0; i < 40; i++) sim.apply(cmd({ raised: true }));
    expect([w.stance, w.pendingStance]).toEqual(['stand', 'crouch']);
    expect(off(w)).toBeCloseTo(6.2, 9);
  });

  it('through the command path: a prone refused at a face is gone from the next command on, rifle up or down', () => {
    const w = atWall(6.2, false);
    const sim = new MoverSim(w, null);
    const yaw = w.state.yaw;
    let seq = 0;
    const cmd = (over: Partial<Command> = {}): Command => ({ seq: ++seq, forward: 0, right: 0, yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...over });
    sim.apply(cmd({ buttons: Button.Stance, stance: STANCE_CODES.indexOf('prone') }));
    for (let i = 0; i < 90; i++) {
      sim.apply(cmd({ raised: i >= 30 }));
      expect([w.stance, w.pendingStance, w.obstacleSlot()], `command ${seq}`).toEqual(['stand', null, null]);
    }
    expect(off(w)).toBeCloseTo(6.2, 9);
  });

  it('a kept state carries nothing new: a replay from it drops the request on the same tick', () => {
    const w = atWall(2, true, [PLAIN, bankX(WALL_X, -150, 150, 0.66, 40)]);
    w.changeStance('crouch');
    w.raised = false;
    w.tick(STILL);
    const kept = w.saveState();
    const run = (): (string | null)[] => { const out: (string | null)[] = []; for (let i = 0; i < 60; i++) { w.tick(STILL); out.push(w.pendingStance); } return out; };
    const first = run();
    expect(first[0]).toBe('crouch');
    expect(first[first.length - 1]).toBeNull();
    w.restoreState(kept);
    w.raised = false;
    expect(run()).toEqual(first);
  });
});

describe('the gate\'s two segments meet a face only from its front: the hull\'s one-sided test (Codex C59 (1), C55 F4)', () => {
  // The caster `r0004:0x00552410` (D4:L454789-454957) casts its two segments together through `r0004:0x005b1220`
  // (D4:L505538-505628), whose batched query `r0004:0x002f0c00` tests each collider through `r0004:0x002eff40`: for a
  // segment record (type 2, D4:L195737) the side word is set to 0x20 for a collider whose `+0x80` bit 1 is clear -- every
  // hull's -- before the polygon test (D4:L195766-195774), as the single query does (`r0004:0x002ef7a0`
  // D4:L195322-195327). Under 0x20 only a segment that starts in front of the polygon's own normal and ends behind it
  // hits (research 281 s4.3, micro 288-333). So a face met from behind refuses nothing, ahead or behind, and cannot
  // consume a request a front face would not.
  /** `wallX`'s plane wound the other way: its own normal +x, away from a body at x < `x`. */
  const wallBackX = (x: number, z0: number, z1: number, y0: number, y1: number): WorldPoly => wallX(x, z1, z0, y0, y1);
  /** A SEAL 4 u past the plane x = 50, facing away from it (+x): only the behind segment (8.0 prone, 7.0 crouch) can reach it. */
  function backTo(poly: WorldPoly): Walker {
    const w = new Walker(world([PLAIN, poly]));
    expect(w.place(WALL_X + 4, 2, 0)).toBe(true);
    w.state.yaw = facing(WALL_X + 4, 0, WALL_X + 100, 0);
    for (let i = 0; i < 12; i++) w.tick(STILL);
    return w;
  }

  it('the windings: `wallX` faces -x, toward a body in front of it; `wallBackX` faces +x (the polygon test\'s own normal)', () => {
    expect(Math.sign(polygonNormal(wallX(WALL_X, -150, 150, 0, 30).points)![0])).toBe(-1);
    expect(Math.sign(polygonNormal(wallBackX(WALL_X, -150, 150, 0, 30).points)![0])).toBe(1);
  });

  it('a back face alone ahead refuses nothing: a rifle-down prone or crouch 6.2 u from a reverse-wound wall is taken, not dropped', () => {
    for (const stance of ['prone', 'crouch'] as const) {
      const w = atWall(6.2, false, [PLAIN, wallBackX(WALL_X, -150, 150, 0, 30)]);
      expect(w.proneRefused(), stance).toBe(false);
      expect(w.crouchRefused('stand'), stance).toBe(false);
      expect(w.stanceGate(stance)).toBe('open');
      w.changeStance(stance);
      expect(w.stance, `${stance}: taken at the press`).toBe(stance);
      expect(w.pendingStance).toBeNull();
      expect(w.obstacleSlot(), 'a granted gate\'s null hit clears the slot (D4:L454945)').toBeNull();
    }
  });

  it('a back face alone behind refuses nothing; the same plane wound to face the body refuses both (the control)', () => {
    const back = backTo(wallX(WALL_X, -150, 150, 0, 30));        // its own normal -x: the behind segment from x = 54 starts behind it
    expect(back.proneRefused()).toBe(false);
    expect(back.crouchRefused('stand')).toBe(false);
    back.changeStance('prone');
    expect(back.stance).toBe('prone');
    const front = backTo(wallBackX(WALL_X, -150, 150, 0, 30));   // its own normal +x: met from in front
    expect(front.proneRefused()).toBe(true);
    expect(front.crouchRefused('stand')).toBe(true);
    front.changeStance('prone');
    expect([front.stance, front.pendingStance]).toEqual(['stand', null]);
  });

  it('a nearer back face hides nothing: the front face 6.2 u ahead still refuses, a reverse-wound face 3 u ahead between them', () => {
    for (const stance of ['prone', 'crouch'] as const) {
      const w = atWall(6.2, false, [PLAIN, wallX(WALL_X, -150, 150, 0, 30), wallBackX(WALL_X - 3, -150, 150, 0, 30)]);
      expect(w.stanceGate(stance), stance).toBe('reset');
      w.changeStance(stance);
      expect([w.stance, w.pendingStance], stance).toEqual(['stand', null]);
    }
  });
});

describe('the mover against the capture R4P-201 (r0004 on PCSX2, M51 slot 5\'s rock face, rifle down; a reading)', () => {
  // The capture read actor+0x374 (the request) and actor+0x174 (the posture) per sample. The body's distance from the
  // face is not in the record: R4P-203's walk-into rest, 6.18 u square on, stands for it.
  const REST = 6.18;

  it('a blocked prone: the request and the posture stay standing in every sample to the end, about 7 s after the press', () => {
    const w = atWall(REST, false);
    w.changeStance('prone');
    for (let i = 0; i < seconds(7); i++) {
      expect(w.pendingStance, `tick ${i}`).toBeNull();
      expect(w.stance, `tick ${i}`).toBe('stand');
      w.tick(STILL);
    }
    expect(off(w)).toBeCloseTo(REST, 9);
  });

  it('a blocked prone, then the stick back off the face for 0.8 s: still standing, no request, to 12.3 s', () => {
    const w = atWall(REST, false);
    w.changeStance('prone');
    for (let i = 0; i < seconds(1.25); i++) w.tick(STILL);        // the press at 3300 ms, the stick back from 4553 ms
    for (let i = 0; i < seconds(0.784); i++) w.tick(BACK);        // to 5337 ms
    expect(off(w), 'clear of the prone gate\'s reach').toBeGreaterThan(PRONE_GATE_READING.ahead);
    expect(w.stanceGate('prone')).toBe('open');
    for (let i = 0; i < seconds(12.3 - 5.337); i++) {
      w.tick(STILL);
      expect(w.pendingStance).toBeNull();
      expect(w.stance).toBe('stand');
    }
  });

  it('a blocked crouch (the light press): the request and the posture stay standing to the end', () => {
    const w = atWall(REST, false);
    w.changeStance('crouch');
    for (let i = 0; i < seconds(7); i++) {
      expect(w.pendingStance, `tick ${i}`).toBeNull();
      expect(w.stance, `tick ${i}`).toBe('stand');
      w.tick(STILL);
    }
    expect(off(w)).toBeCloseTo(REST, 9);
  });

  it('the control: the same light press on open ground is taken (the capture: request 1 and posture 1, 3 of 3)', () => {
    const w = new Walker(world([PLAIN]));
    expect(w.place(0, 2, 0)).toBe(true);
    for (let i = 0; i < 12; i++) w.tick(STILL);
    w.changeStance('crouch');
    expect(w.stance).toBe('crouch');
    expect(w.pendingStance).toBeNull();
  });
});
