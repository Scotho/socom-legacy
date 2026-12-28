import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import {
  CROUCH_GATE_CACHE_READING, HAND_BACK_KEEPS_ADAPTATION, HEAD_LINE_RAISED_ARM_READING, throttleFrameEnds, Walker, WALL_HEAD_LINE_OWNER, WEAPON_CACHE_READING,
  WEAPON_LINE_PUSH_GRENADE_READING, WEAPON_LINE_PUSH_READING, WEAPON_LINE_PUSH_TICKS_READING, type WalkInput,
} from '../src/mover';
import { easeF32 } from '../src/weaponRaise';

/**
 * LATER 1578 (research 391 section 11; simulation track, guarded: movement; reading, pending review): THE WEAPON LINE'S
 * WALL PUSH IN THE MOVER -- the law (`../src/weaponLinePush`) wired into `Walker.slideOrMove` after the obstacle slot's
 * push, as the displacement builder has it (`r0004:0x00552790`, D4:L455211-455284), once a game frame and shared over
 * its 60 Hz ticks, on the weapon points the walker caches a frame late (`../src/weaponCache`: the pose table, the gait,
 * the aim twist and its target).
 *
 * THE PUSH IS HELD (`WEAPON_LINE_PUSH_READING` 'held'). The first block holds that the held build moves nobody and
 * keeps nothing. The second runs the wiring through the walker's seams (`Walker.wallPushHold`,
 * `Walker.crouchReachHold`, which nothing in the sources sets) on a synthetic wall TALLER than the look, and holds it
 * to the law on the walker's own cached points, with no number of the test's own. The third puts it beside the
 * captures of the original at a tall wall (PC 2, 2026-11-25, the plain M4A1; readings, unscored, one machine). The
 * captured wall that is LOWER than the look is the disc's own: `weaponLinePushGuardwall.devdisc.test.ts`. No disc
 * and no capture file is read here.
 */
const STILL: WalkInput = { forward: 0, right: 0, boost: false };

function floor(minX: number, minZ: number, maxX: number, maxZ: number, y: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]),
  };
}
/** A vertical face on the plane x = `x`, its front toward -x. */
function wallX(x: number, z0: number, z1: number, y0: number, y1: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/wall', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x, y0, z0, x, y0, z1, x, y1, z1, x, y1, z0]),
  };
}
/** A face rising from the line x = `x` at the floor, leaning away, whose unit normal's y is `ny`. */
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
const TALL = [PLAIN, wallX(WALL_X, -150, 150, 0, 60)];   // over the look's line at every pitch used here
const M4A1 = 'm4Acarbine', M4A1_SD = 'm4Acarbine_sd';
const FACING_WALL = -90;                                           // the facing is (-sin, 0, -cos): +x

/** A SEAL `d` in front of the wall x = 50, square to it, the rifle down, holding `model`. */
function body(d: number, model = M4A1, polys: WorldPoly[] = TALL): Walker {
  const w = new Walker(world(polys));
  expect(w.place(WALL_X - d, 2, 0)).toBe(true);
  w.state.yaw = FACING_WALL;
  w.heldModels = { rifle: model, pistol: 'a_mark23' };
  return w;
}
const off = (w: Walker): number => WALL_X - w.state.x;
/** Runs whole game frames: ticks until the next tick would start one. */
function frames(w: Walker, n: number, input: WalkInput = STILL): number[] {
  const rows: number[] = [];
  for (let i = 0; i < n; i++) {
    do w.tick(input); while (!w.startsGameFrame());
    rows.push(off(w));
  }
  return rows;
}
/** The law's fixed point on the walker's own cached points, square to the wall: the firepoint 0.3 x c in front of the plane. */
function fixedPoint(w: Walker): number {
  const c = w.weaponCacheState()!;
  const u = [c.fire[0] - c.aim[0], c.fire[1] - c.aim[1], c.fire[2] - c.aim[2]];
  return c.fire[0] + (0.3 * u[0]!) / Math.hypot(u[0]!, u[1]!, u[2]!);
}
/** A body standing `d` out with the rifle fully up and the push held, then the hold's seam opened. */
function raisedThenApplied(d: number, model = M4A1, polys: WorldPoly[] = TALL): Walker {
  const w = body(d, model, polys);
  w.raised = true;
  frames(w, 12);                                                  // the raise's 0.1 s in, and then some
  expect(w.footPlant.raiseWeight()).toBe(1);
  expect(off(w)).toBeCloseTo(d, 9);                                // held: nobody moved
  w.wallPushHold = 'applied';
  return w;
}

describe('the weapon line\'s wall push is HELD: the build moves nobody (WEAPON_LINE_PUSH_READING)', () => {
  it('the holds as they stand, and the bridges named', () => {
    expect(WEAPON_LINE_PUSH_READING).toBe('held');
    expect(CROUCH_GATE_CACHE_READING).toBe('cached');              // ON since 2026-12-15: right against PC 1's L1 by itself
    expect(WEAPON_CACHE_READING).toBe('frame-end');
    expect(WEAPON_LINE_PUSH_TICKS_READING).toBe('frame-share');
    expect(WEAPON_LINE_PUSH_GRENADE_READING).toBe('no-push');
  });

  it('a still body with the rifle up 6, 9 and 11 u from a wall stays where it is and makes no push', () => {
    for (const d of [6, 9, 11]) {
      const w = body(d);
      w.raised = true;
      for (const r of frames(w, 60)) expect(r).toBeCloseTo(d, 9);
      expect(w.weaponLinePushFrame()).toBeNull();
    }
  });

  it('the cache is kept only while a reader wants it: with the rifle up (the crouch gate reads it), never with it down, never for a body that casts no line', () => {
    const w = body(9);
    frames(w, 10);
    expect(w.weaponCacheState()).toBeNull();                       // the rifle down: nothing cast, nothing kept
    w.raised = true;
    frames(w, 10);
    expect(w.weaponCacheState()).not.toBeNull();
    w.raised = false;
    frames(w, 40);                                                 // fully lowered again
    expect(w.weaponCacheState()).toBeNull();
    const ai = body(9);
    ai.weaponLineCast = false; ai.raised = true;
    frames(ai, 10);
    expect(ai.weaponCacheState()).toBeNull();
  });

  it('a query of the stance gate keeps nothing: asked on the raise\'s first tick, before any frame has ended, the walker is as it was', () => {
    const w = body(14, M4A1_SD);
    w.raised = true;
    w.tick(STILL);                                                 // the envelope over 0, no frame ended yet
    const before = JSON.stringify(w.saveState());
    w.stanceGate('crouch');
    expect(JSON.stringify(w.saveState())).toBe(before);
  });

  it('nothing in the sources opens a seam: Walker.wallPushHold and Walker.crouchReachHold are named in mover.ts alone, and never assigned', () => {
    const packages = resolve(import.meta.dirname, '../..');
    for (const seam of ['wallPushHold', 'crouchReachHold']) {
      const holders: string[] = [];
      const walk = (dir: string): void => {
        for (const name of readdirSync(dir)) {
          const path = join(dir, name);
          if (statSync(path).isDirectory()) { if (name !== 'node_modules' && name !== 'dist') walk(path); }
          else if (/\.tsx?$/.test(name) && new RegExp(`\\b${seam}\\b`).test(readFileSync(path, 'utf8'))) holders.push(path.replace(/\\/g, '/'));
        }
      };
      for (const pkg of readdirSync(packages)) {
        const src = join(packages, pkg, 'src');
        try { if (statSync(src).isDirectory()) walk(src); } catch { /* a package with no src */ }
      }
      expect(holders.map((h) => h.slice(h.indexOf('/packages/'))), seam).toEqual(['/packages/viewer/src/mover.ts']);
      const text = readFileSync(join(packages, 'viewer', 'src', 'mover.ts'), 'utf8');
      expect(text.match(new RegExp(`\\b${seam}\\s*=[^=]`, 'g')) ?? [], seam).toEqual([]);
    }
  });
});

describe('the wiring, through the seam (a synthetic wall taller than the look; the law on the walker\'s own cached points)', () => {
  it('a still, rifle-up body is pushed out along the wall\'s normal, never back, and comes to rest at the law\'s fixed point on its cache', () => {
    for (const d of [6, 9, 11]) {
      const w = raisedThenApplied(d);
      const rows = frames(w, 60);
      for (let i = 1; i < rows.length; i++) expect(rows[i]!).toBeGreaterThanOrEqual(rows[i - 1]! - 1e-9);
      expect(rows[59]! - rows[49]!).toBeLessThan(1e-3);            // at rest
      // The push only pushes out: the body rests at the furthest fixed point its cache passed through, never short of the last.
      expect(rows[59]!).toBeGreaterThan(fixedPoint(w) - 1e-3);
      expect(rows[59]! - fixedPoint(w)).toBeLessThan(0.5);
      expect(w.state.z).toBeCloseTo(0, 9);                         // along the normal only
    }
  });

  it('the 60 Hz bridge: the frame\'s push is made on its first tick and each tick of the frame takes its share', () => {
    const w = raisedThenApplied(6);
    expect(w.startsGameFrame()).toBe(true);
    w.tick(STILL);
    const made = w.weaponLinePushFrame()!;
    expect(made.z).toBeCloseTo(0, 9);
    let ticks = 1;
    const first = off(w) - 6;
    while (!w.startsGameFrame()) { w.tick(STILL); ticks++; }
    expect(first).toBeCloseTo(-made.x / ticks, 9);                 // the push is toward -x: out of the wall
    expect(off(w) - 6).toBeCloseTo(-made.x, 9);                    // the frame's ticks sum to the one push
  });

  it('the cache is one FRAME late and follows the raise: a rifle raised at the wall first pushes on a pose short of the full raise (r0004 caches the points after the resolve, D4:L456595)', () => {
    const w = body(6.18, M4A1_SD);
    w.wallPushHold = 'applied';
    w.raised = true;
    let moved = -1, weightThen = 0;
    for (let i = 0; i < 12 && moved < 0; i++) {
      const before = w.footPlant.raiseWeight();
      const d = frames(w, 1)[0]!;
      if (d > 6.18 + 1e-9) { moved = d; weightThen = before; }
    }
    expect(moved).toBeGreaterThan(6.18);
    expect(weightThen).toBeLessThan(1);
    const rest = frames(w, 60).pop()!;
    expect(moved).toBeLessThan(rest - 0.5);                        // the first push lands short of where the full raise rests
  });

  it('nothing under half the raise: a lowered rifle takes no push, nor one fully lowered again (D4:L454534-454538, D4:L454387-454389)', () => {
    const down = body(6);
    down.wallPushHold = 'applied';
    for (const r of frames(down, 30)) expect(r).toBeCloseTo(6, 9);
    const w = raisedThenApplied(6);
    w.raised = false;
    frames(w, 40);                                                 // the lower's 0.5 s out, and then some
    expect(w.footPlant.raiseWeight()).toBe(0);
    w.state.x = WALL_X - 6;                                        // set back at the wall, the rifle down
    for (const r of frames(w, 30)) expect(r).toBeCloseTo(6, 9);
  });

  it('a hand grenade up: no push at all, the rifle\'s state whatever the command says (LATER 1578\'s caution; PC 2\'s L1578-PROBE-WEAPONS)', () => {
    const w = raisedThenApplied(6);
    w.handGrenadeUp = () => true;
    for (const r of frames(w, 30)) expect(r).toBeCloseTo(6, 9);
    expect(w.weaponLinePushFrame()).toBeNull();
    w.handGrenadeUp = () => false;                                 // the grenade away: the push returns
    expect(frames(w, 60).pop()!).toBeGreaterThan(12);
  });

  it('a body that casts no weapon line (an AI seat) is not pushed and keeps no cache (the controller\'s vtable +0x2c, D4:L455226-455228)', () => {
    const w = raisedThenApplied(6);
    w.weaponLineCast = false;
    for (const r of frames(w, 30)) expect(r).toBeCloseTo(6, 9);
    expect(w.weaponCacheState()).toBeNull();
  });

  it('a face flatter than max_slope is no wall: nothing is pushed (D4:L454539-454543, D4:L454409-454411)', () => {
    const w = raisedThenApplied(8, M4A1, [PLAIN, bankX(WALL_X, -150, 150, 0.8, 60)]);
    const at = off(w);
    for (const r of frames(w, 30)) expect(r).toBeCloseTo(at, 9);
  });

  it('a kept state replays the push: the cache and the frame\'s share are kept with the walker (row 1\'s second reader\'s F7)', () => {
    const w = raisedThenApplied(6);
    w.tick(STILL);                                                 // mid-frame: the frame's push made, one share taken
    const kept = w.saveState();
    const a = frames(w, 20);
    w.restoreState(kept);
    expect(frames(w, 20)).toEqual(a);
  });

  it('a placing starts afresh: no cache and no share are carried to the new place', () => {
    const w = raisedThenApplied(6);
    w.tick(STILL);
    expect(w.weaponLinePushFrame()).not.toBeNull();
    expect(w.place(WALL_X - 40, 2, 0)).toBe(true);
    expect(w.weaponLinePushFrame()).toBeNull();
    expect(w.weaponCacheState()).toBeNull();
  });

  it('the crouch gate\'s cached reach: rifle up 14 u from the wall a crouch is refused and kept (the rifle-down reach would grant it), and taken as the rifle comes down', () => {
    const w = body(14, M4A1_SD);
    w.raised = true;
    frames(w, 12);
    w.changeStance('crouch');
    frames(w, 60);
    expect(w.stance).toBe('stand');                                // refused, the request kept (row 4)
    const control = body(14, M4A1_SD);
    control.crouchReachHold = 'held';                              // the seam back to the rifle-down reach at every weight
    control.raised = true;
    frames(control, 12);
    control.changeStance('crouch');
    frames(control, 60);
    expect(control.stance).toBe('crouch');                         // as before 2026-12-15: the rifle-down 10.84 misses the wall 14 u out
    w.raised = false;
    frames(w, 20);
    expect(w.stance).toBe('crouch');                               // the reach shrinks with the lowering firepoint until it misses
  });

  it('PRONE to crouch with the rifle up is NOT as before: the reach is the cached prone firepoint + 0.5 (D4:L457704-457707) -- 16.84 for the M4A1 SD and 14.58 for the plain M4A1, where the rifle-down measure gave 15.09 for both', () => {
    // The hub review's finding 2. A prone body set `d` from the wall, the rifle up, asks for a crouch.
    const proneAsksCrouch = (d: number, model: string, hold: 'held' | null): string => {
      const w = body(40, model);
      w.crouchReachHold = hold;
      w.changeStance('prone');
      frames(w, 90);
      expect(w.stance).toBe('prone');
      w.state.x = WALL_X - d;
      w.raised = true;
      frames(w, 15);
      const c = w.weaponCacheState();
      if (hold === null) expect(Math.hypot(c!.fire[0], c!.fire[2]) + 0.5).toBeCloseTo(model === M4A1_SD ? 16.84 : 14.58, 1);
      w.changeStance('crouch');
      frames(w, 30);
      return w.stance;
    };
    // The M4A1 SD, 16 u out: inside its 16.84 -- refused and kept, prone; under the old 15.09 it was taken.
    expect(proneAsksCrouch(16, M4A1_SD, null)).toBe('prone');
    expect(proneAsksCrouch(16, M4A1_SD, 'held')).toBe('crouch');
    // The plain M4A1, 14.8 u out: past its 14.58 -- taken; under the old 15.09 it was refused.
    expect(proneAsksCrouch(14.8, M4A1, null)).toBe('crouch');
    expect(proneAsksCrouch(14.8, M4A1, 'held')).toBe('prone');
  });

  it('the crouch gate rifle DOWN is the rifle-down measure under either hold: 12 u out a crouch is granted at once', () => {
    for (const hold of [null, 'held'] as const) {
      const w = body(12, M4A1_SD);
      w.crouchReachHold = hold;
      w.changeStance('crouch');
      frames(w, 30);
      expect(w.stance, String(hold)).toBe('crouch');
    }
  });
});

describe('the head line\'s raise arm (WALL_HEAD_LINE_OWNER \'raised\', switched off; through H110\'s seam, the push held; a synthetic wall taller than the head)', () => {
  /** A rifle-up body walked at the wall from 45 u at full stick for 5 s; where it stands, and its cached firepoint's forward part. */
  const walkIn = (set: (w: Walker) => void): { d: number; forward: number | null } => {
    const w = body(45, M4A1_SD);
    set(w);
    w.raised = true;
    frames(w, 2);
    const d = frames(w, 150, { forward: 1, right: 0, boost: false }).pop()!;
    const c = w.weaponCacheState();
    return { d, forward: c ? c.fire[0] : null };
  };

  it('the switch ships \'cast\': a rifle-up body walks on to the centre line\'s stop; under \'raised\' it is held in the game frame\'s window above 1.1 x its cached firepoint\'s forward part (r0001 FUN_0054aa30 D:L415472)', () => {
    expect(WALL_HEAD_LINE_OWNER).toBe('cast');
    expect(HEAD_LINE_RAISED_ARM_READING.gain).toBe(1.1);
    const shipped = walkIn(() => undefined);
    expect(shipped.d).toBeLessThan(5.39 + 65 / 30 + 0.1);          // not held
    const raised = walkIn((w) => { w.headLineHold = 'raised'; });
    expect(raised.forward).not.toBeNull();
    expect(raised.d).toBeGreaterThan(1.1 * raised.forward! - 0.05);
    expect(raised.d).toBeLessThan(1.1 * raised.forward! + 65 / 30 + 0.05);
    expect(raised.d - shipped.d).toBeGreaterThan(5);
  });

  it('NAMED, pinned: an AI\'s body (it casts no weapon line and keeps no cache) is NOT held under \'raised\' -- it stands exactly where \'cast\' leaves it; the original\'s head line reads the cache of every body (HEAD_LINE_RAISED_ARM_READING aiBodies)', () => {
    expect(HEAD_LINE_RAISED_ARM_READING.aiBodies).toBe('as-cast');
    const cast = walkIn((w) => { w.weaponLineCast = false; });      // as match `room.ts` makes an AI seat's walker
    const raised = walkIn((w) => { w.weaponLineCast = false; w.headLineHold = 'raised'; });
    expect(raised.d).toBe(cast.d);
    expect(raised.forward).toBeNull();
  });

  it('a hand grenade up, or the rifle down: no raise arm (the envelope\'s weight, D:L415476-415477; and Walker.handGrenadeUp beside it)', () => {
    const cast = walkIn(() => undefined);
    expect(walkIn((w) => { w.headLineHold = 'raised'; w.handGrenadeUp = () => true; }).d).toBe(cast.d);
    const down = body(45, M4A1_SD);
    down.headLineHold = 'raised';
    expect(frames(down, 150, { forward: 1, right: 0, boost: false }).pop()!).toBeLessThan(5.39 + 65 / 30 + 0.1);
  });

  it('the arm READS its named reading (the review of fe6af4e364, F3): `Walker.bodySegments` takes the gain and the AI\'s case from HEAD_LINE_RAISED_ARM_READING, not from another constant that happens to hold the same number', () => {
    expect(HEAD_LINE_RAISED_ARM_READING).toEqual({ gain: 1.1, aiBodies: 'as-cast' });
    const text = readFileSync(join(resolve(import.meta.dirname, '../..'), 'viewer', 'src', 'mover.ts'), 'utf8');
    const from = text.indexOf('private bodySegments('), to = text.indexOf('\n  }\n', from);
    const body = text.slice(from, to);
    expect(from).toBeGreaterThan(0);
    expect(body).toMatch(/const A = HEAD_LINE_RAISED_ARM_READING;/);
    expect(body, 'the cached arm\'s length is the reading\'s gain').toMatch(/cache !== null \? A\.gain \* \(cache\.fire\[0\] \* Fx \+ cache\.fire\[2\] \* Fz\)/);
    expect(body, 'which bodies take it is the reading\'s `aiBodies`').toMatch(/A\.aiBodies === 'as-cast' \? this\.weaponLineCast : true/);
  });

  it('under \'raised\' the rifle coming down lets the hold go: the body walks on to the rifle-down stop', () => {
    const w = body(45, M4A1_SD);
    w.headLineHold = 'raised';
    w.raised = true;
    frames(w, 2);
    expect(frames(w, 150, { forward: 1, right: 0, boost: false }).pop()!).toBeGreaterThan(12);
    w.raised = false;
    expect(frames(w, 120, { forward: 1, right: 0, boost: false }).pop()!).toBeLessThan(5.39 + 65 / 30 + 0.1);
  });
});

/**
 * The second reader's findings on C112 (Codex, 2026-12-16, at `673de53696`), each through the walker's own tick.
 */
describe('the second reader\'s findings on the cache (2026-12-16)', () => {
  it('(2) THE GAIT IS THE GROUND STATE\'s, NOT THE STICK\'s LENGTH: a body the mover holds IDLE with both axes inside the dead band (0.025, 0.025) caches the STILL pose\'s points -- the ones a stick at rest gives -- and so reads the same crouch reach (r0001 FUN_00586570, D:L444861-444869: inside the band nothing of the gait is started)', () => {
    const rest = body(40, M4A1_SD), band = body(40, M4A1_SD);
    rest.raised = true; band.raised = true;
    frames(rest, 30);
    frames(band, 30, { forward: 0.025, right: 0.025, boost: false });
    expect(band.ground.state).toBe('idle');                        // the mover's own decision: at rest
    expect(off(band)).toBeCloseTo(off(rest), 9);                   // and it has not moved
    const a = rest.weaponCacheState()!, b = band.weaponCacheState()!;
    for (let i = 0; i < 3; i++) {
      expect(b.fire[i]!, `the firepoint, axis ${i}`).toBeCloseTo(a.fire[i]!, 9);
      expect(b.aim[i]!, `the aimpoint, axis ${i}`).toBeCloseTo(a.aim[i]!, 9);
    }
  });

  it('(3) THE TWIST\'S WALL TEST READS THE SLOPE THE GAME RUNS WITH (cos 50 degrees, 0.6427876), not the table\'s start-up word (0.6427800): a face whose normal\'s y lies between the two is a WALL to the target\'s rules, as it is to the mover (r0004 0x005b2790, D4:L506377-506379: the word at r4 0x44f5f8, the dynamics table\'s, research 391 section 8.1)', () => {
    const START_UP = Math.fround(0.64278), RUNNING = Math.cos((50 * Math.PI) / 180);
    /** A rifle-up body 8 u from the foot of a bank whose normal's y is `ny`: the rule its cache's twist took, and the normal it read. */
    const at = (ny: number): { rule: string; ny: number } => {
      const w = body(8, M4A1_SD, [PLAIN, bankX(WALL_X, -150, 150, ny, 60)]);
      w.raised = true;
      frames(w, 20);
      const c = w.weaponCacheState()!;
      return { rule: c.rule, ny: c.normal ? c.normal[1] : NaN };
    };
    expect(at(0.6420).rule, 'the control, plainly steeper: a wall').toMatch(/^wall-/);
    expect(at(0.6436).rule, 'the control, plainly flatter: a floor').toMatch(/^floor-/);
    const between = at((START_UP + RUNNING) / 2);
    expect(between.ny).toBeGreaterThan(START_UP); expect(between.ny).toBeLessThan(RUNNING);   // the face is what it is meant to be
    expect(between.rule, 'between the two words: steeper than the slope the game runs with').toMatch(/^wall-/);
  });

  it('the reader\'s LATER, taken: the raise weight the cache and the push read is eased by the envelope\'s OWN float32 function (r0004 0x00287f10, D4:L138564-138570; `../src/weaponRaise`), with no second copy in double precision beside it', () => {
    const src = join(resolve(import.meta.dirname, '..'), 'src');
    expect(readFileSync(join(src, 'weaponLinePush.ts'), 'utf8')).not.toMatch(/function raiseEase/);
    // Three readers of the one float32 function: the push's weight, the cache's, and since efdd4363f0 (PR 1145, the camera
    // root lays the Fire versions at the raise's weight) `animSetInUse`'s `raise` -- each the same `easeF32` call, none a copy.
    expect(readFileSync(join(src, 'mover.ts'), 'utf8').match(/easeF32\(this\.footPlant\.raiseWeight\(\)\)/g) ?? []).toHaveLength(3);
    // The envelope's function, whatever its float32 steps round to (`../src/weaponRaise` holds them to the original's):
    // twice the square to a half, one less twice the square of what is left above it -- within a float32's last place.
    const third = Math.fround(1 / 3), high = Math.fround(0.8);
    expect(Math.abs(easeF32(third) - 2 * third * third)).toBeLessThan(2e-7);
    expect(Math.abs(easeF32(high) - (1 - 2 * (1 - high) * (1 - high)))).toBeLessThan(2e-7);
    expect(easeF32(third)).toBe(Math.fround(easeF32(third)));      // a float32, not a double
    expect(easeF32(0.5)).toBe(0.5); expect(easeF32(0)).toBe(0); expect(easeF32(1)).toBe(1);
  });
});

describe('the raise\'s frame is the command\'s (research 391 section 11.13): the envelope a mover reads steps on the mover\'s own frame end, by the tick\'s number', () => {
  /**
   * A still body in the open: `early` un-numbered ticks (a seed frame\'s three; a tick the other side never ran), then
   * `n` commands numbered from `first`, the rifle raised from the `raiseAt`-th and lowered from the `lowerAt`-th. The
   * raise weight after each command.
   */
  const weights = (early: number, first: number, n: number, raiseAt = 6, lowerAt = 40): number[] => {
    const w = new Walker(world([PLAIN]));
    expect(w.place(0, 2, 0)).toBe(true);
    for (let i = 0; i < early; i++) w.tick(STILL);
    const out: number[] = [];
    for (let k = 0; k < n; k++) {
      w.commandSeq = first + k;
      w.raised = k >= raiseAt && k < lowerAt;
      w.tick(STILL);
      out.push(w.footPlant.raiseWeight());
    }
    return out;
  };

  it('two movers that number a command alike step the raise weight on the same commands, whatever each ran before it: nothing, one tick, two, a seed frame\'s three', () => {
    for (const first of [1, 2, 500, 501]) {
      const none = weights(0, first, 90);
      expect(none[5], 'down before the raise').toBe(0);
      expect(Math.max(...none), 'fully up').toBe(1);
      expect(none[89], 'down again').toBe(0);
      for (const early of [1, 2, 3]) expect(weights(early, first, 90), `${early} ticks before, numbered from ${first}`).toEqual(none);
    }
  });

  it('it steps on the tick that ends the mover\'s game frame and on no other (the tick the cache is taken on: WEAPON_CACHE_READING)', () => {
    for (const [early, first] of [[0, 1], [3, 1], [3, 500], [1, 501]] as const) {
      const got = weights(early, first, 90);
      for (let k = 1; k < got.length; k++) {
        if (got[k] !== got[k - 1]) expect(throttleFrameEnds(first + k), `command ${first + k} (${early} ticks before)`).toBe(true);
      }
    }
  });

  it('a mover ticked from its placing with no numbers steps it on the frames counted from the placing, as it always did: ticks 3, 5 and 7 of a raise begun on tick 1', () => {
    const w = new Walker(world([PLAIN]));
    expect(w.place(0, 2, 0)).toBe(true);
    w.raised = true;
    const got: number[] = [];
    for (let k = 1; k <= 8; k++) { w.tick(STILL); got.push(w.footPlant.raiseWeight()); }
    const steps = got.map((v, i) => (v !== (i ? got[i - 1]! : 0) ? i + 1 : 0)).filter((k) => k > 0);
    expect(steps).toEqual([3, 5, 7]);
    expect(got[7]).toBe(1);
  });
});

/**
 * RECONNECT-GHOST's hand-back (research 391 section 11.13; the delta review of ad25dab8c8): a seat handed back starts
 * afresh, on the room's mover, what its page's placing starts afresh on the page's -- by ONE list (`Walker.startAfresh`,
 * which `Walker.reset` and `Walker.handBack` both run) -- and keeps the body itself (`HAND_BACK_KEEPS_ADAPTATION`).
 * These hold the two together: the source's two lists, and the two movers' whole kept states.
 */
describe('a seat handed back (Walker.handBack): the placing\'s own list, bar what the room\'s body keeps', () => {
  const SRC = readFileSync(join(resolve(import.meta.dirname, '../..'), 'viewer', 'src', 'mover.ts'), 'utf8');
  /** A private method's body, by its signature's start. */
  const bodyOf = (signature: string): string => {
    const from = SRC.indexOf(signature), to = SRC.indexOf('\n  }\n', from);
    expect(from, signature).toBeGreaterThan(0);
    return SRC.slice(SRC.indexOf('{', from + signature.length - 1) + 1, to);
  };
  /**
   * The names a method body writes or calls on the mover, read off its source: a plain or a COMPOUND assignment
   * (`this.x = `, `this.x += `), an increment either side (`this.x++`, `--this.x`), an INDEXED write (`this.x[0] = `), a
   * path however deep (`this.x.y.z = `, `this.x.y(...)`), a call (`this.x(...)`) and `Object.assign(this.x, ...)`.
   * WHAT IT CANNOT SEE: what a method it calls writes (the three `reset` calls are named in the keeps, their fields in
   * `BEHIND`), and a write through anything but `this` -- so `bare` below refuses `this` handed to a helper, and the
   * WHOLE-STATE compare in the next case is the guard that cannot miss a field, however it is written.
   */
  const written = (body: string): string[] => {
    const names = new Set<string>();
    for (const m of body.matchAll(/this\.([A-Za-z_]+)(?:\.[A-Za-z_]+|\[[^\]]*\])*\s*(?:=(?!=)|[-+*/%&|^]=|\*\*=|<<=|>>=|\?\?=|\|\|=|&&=|\+\+|--|\()/g)) names.add(m[1]!);
    for (const m of body.matchAll(/(?:\+\+|--)\s*this\.([A-Za-z_]+)/g)) names.add(m[1]!);
    for (const m of body.matchAll(/Object\.assign\(this\.([A-Za-z_]+)[,.[]/g)) names.add(m[1]!);
    return [...names].sort();
  };
  /** `this` used bare -- handed to a helper, aliased, spread: a write the pattern above could not follow. */
  const bare = (body: string): string[] => [...body.matchAll(/\bthis\b(?!\s*\.)/g)].map((m) => body.slice(Math.max(0, m.index! - 20), m.index! + 8));

  it('THE TWO LISTS CANNOT PART: what `reset` writes itself is exactly what HAND_BACK_KEEPS_ADAPTATION names (each with its reason); everything else a placing writes is `startAfresh`, which the hand-back runs -- and nothing else', () => {
    const reset = bodyOf('private reset(x: number, y: number, z: number, normal: readonly number[]): void {');
    const afresh = bodyOf('private startAfresh(): void {');
    const hand = bodyOf('  handBack(): void {');
    expect(written(reset).filter((n) => n !== 'startAfresh')).toEqual(Object.keys(HAND_BACK_KEEPS_ADAPTATION).sort());
    for (const why of Object.values(HAND_BACK_KEEPS_ADAPTATION)) expect(why.length).toBeGreaterThan(20);
    expect(reset.match(/this\.startAfresh\(\);/g) ?? []).toHaveLength(1);
    expect(hand.trim()).toBe('this.startAfresh();');
    expect(bare(reset), '`reset` hands `this` to nothing').toEqual([]);
    expect(bare(afresh), '`startAfresh` hands `this` to nothing').toEqual([]);
    // The reader itself, on the forms a line could take (each must be seen, and a read must not be).
    expect(written('this.a = 1; this.b += 2; this.c++; --this.d; this.e[0] = 3; this.f.g.h = 4; this.i.j(); this.k(); Object.assign(this.l, {}); this.m ??= 5; if (this.n === 6 && this.o.p) x = this.q;'))
      .toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'i', 'k', 'l', 'm']);
    // What both start afresh. `state` is in both lists by design: the place and the fall's speed kept, the ground speed
    // and the stick's ramp started afresh. No other name is in both.
    const both = written(afresh).filter((n) => n in HAND_BACK_KEEPS_ADAPTATION);
    expect(both).toEqual(['state']);
    // With `lookPitch` (WEAPON_CACHE_LOOK_ADAPTATION, the controller's ruling on C112's finding (5)): the cache's own look,
    // which the commands step again and no message carries.
    // With r4-prone's three (merged 2026-12-15): the walked frame's height (`forgetFrameHeight`), the floor contact and
    // its frame's push (`setFloorContact`, `floorFrame_`) and the correction's hold (`heldForCorrection`) -- each what the
    // walk's own ticks write again and no message carries, so a hand-back starts them afresh as a placing does.
    expect(written(afresh)).toEqual([
      'bodyVelocity_', 'contact_', 'cutStick_', 'floorFrame_', 'floorRegion_', 'footPlant', 'forgetFrameHeight', 'ground_', 'heldForCorrection', 'idleHeld',
      'lookPitch', 'obstacleFrame_', 'obstacleResolved_', 'obstacle_', 'pending_', 'pickRegion_', 'plantStep_', 'plantTicked_', 'plantYaw_', 'setFloorContact',
      'snapCounted', 'snapFollow', 'snapRef_', 'state', 'throttleTick', 'tiltClock', 'weaponCache_', 'weaponCacheNodeless_', 'weaponPushFrame_',
    ].sort());
  });

  /** The fields behind the three calls `reset` makes itself (`restDrawn`, `setFloorNormal`, `stopSlide`), by the kept state's keys. */
  const BEHIND: Record<string, string[]> = {
    restDrawn: ['airFrom', 'airTo', 'drawPrevY', 'drawCurY', 'tickEndY', 'airDrawPrev', 'airDrawCur', 'drawOffset', 'drawOffsetPrev'],
    setFloorNormal: ['floorNormal_'],
    stopSlide: ['slideSpeed_', 'slideClip_'],
  };
  // `state` is kept only in part: the place and the fall's speed. Its other fields -- the ground speed, the stick's ramp,
  // the facing -- are compared one by one, so a line dropped from `startAfresh` shows (the delta review of 6dbfaf6e69, L2).
  BEHIND['state'] = ['state.x', 'state.y', 'state.z', 'state.vy'];
  const KEPT_FIELDS = new Set(Object.keys(HAND_BACK_KEEPS_ADAPTATION).flatMap((k) => BEHIND[k] ?? [k]));
  /**
   * From ONE state of a mover: handed back (the room's half), and placed where it stands in its posture (the page's
   * half, `WalkMode.resume`). The kept-state keys on which the two then differ -- `state` field by field.
   */
  const parted = (w: Walker, polys: WorldPoly[]): string[] => {
    const kept = w.saveState(), grid = world(polys);
    const room = new Walker(grid), page = new Walker(grid);
    room.restoreState(kept); page.restoreState(kept);
    room.handBack();
    const s = page.state, yaw = s.yaw, posture = page.posture;
    expect(page.place(s.x, s.y + 2, s.z)).toBe(true);
    page.state.yaw = yaw;
    page.stance = posture;
    const flat = (m: Walker): Record<string, unknown> => {
      const all = m.saveState() as unknown as Record<string, unknown>, out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(all)) {
        if (k === 'state') for (const [f, x] of Object.entries(v as Record<string, unknown>)) out[`state.${f}`] = x;
        else out[k] = v;
      }
      return out;
    };
    const a = flat(room), b = flat(page);
    const plain = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x instanceof Map ? [...x] : x instanceof Set ? [...x] : ArrayBuffer.isView(x) ? [...(x as unknown as number[])] : x));
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => plain(a[k]) !== plain(b[k])).sort();
  };

  it('a body on the ground, whatever its commands had written -- the rifle up at a wall with a crouch WAITING, a run in the open, a turn in place, a crawl: handed back it is the placed body, field for field, bar the kept names', () => {
    const waiting = body(14, M4A1_SD);
    waiting.raised = true;
    frames(waiting, 12);
    waiting.changeStance('crouch');
    frames(waiting, 6);
    expect(waiting.stance).toBe('stand');                          // refused and kept: the request waits
    expect(waiting.weaponCacheState()).not.toBeNull();
    const running = body(120, M4A1_SD, [PLAIN]);
    running.raised = true;
    frames(running, 20, { forward: 1, right: 0.3, boost: false });
    expect(Math.hypot(running.state.vx, running.state.vz)).toBeGreaterThan(30);
    const turning = body(120, M4A1, [PLAIN]);
    turning.turn = 1.2;
    for (let i = 0; i < 25; i++) { turning.state.yaw += 1.1; turning.tick(STILL); }
    const crawling = body(120, M4A1_SD, [PLAIN]);
    crawling.stance = 'prone';
    frames(crawling, 20, { forward: 1, right: 0, boost: false });
    // r4-prone's records (merged 2026-12-15): a prone body crawling off a 5 u top, taken while the step-down's floor
    // contact stands -- the walked frame's height, the contact and its frame's push are the walk's own and start afresh.
    const STEP = [PLAIN, floor(-200, -200, 40, 200, 5), { ...wallX(40, -150, 150, 0, 5), points: Float32Array.from([40, 0, 150, 40, 0, -150, 40, 5, -150, 40, 5, 150]) }];
    const stepping = new Walker(world(STEP));
    expect(stepping.place(25, 7, 0)).toBe(true);
    stepping.state.yaw = FACING_WALL;
    stepping.heldModels = { rifle: M4A1_SD, pistol: 'a_mark23' };
    stepping.stance = 'prone';
    for (let i = 0; i < 400 && stepping.floorContact() === null; i++) stepping.tick({ forward: 1, right: 0, boost: false });
    expect(stepping.floorContact(), 'the step-down\'s floor contact stands').not.toBeNull();
    expect(stepping.airborne).toBe(false);
    const bodies: [string, Walker, WorldPoly[]][] = [['waiting', waiting, TALL], ['running', running, [PLAIN]], ['turning', turning, [PLAIN]], ['crawling', crawling, [PLAIN]], ['stepping down', stepping, STEP]];
    for (const [name, w, polys] of bodies) {
      const differ = parted(w, polys);
      expect(differ.filter((k) => !KEPT_FIELDS.has(k)), `${name}: differs on ${differ.join(', ')}`).toEqual([]);
    }
    // The compare sees the fields of `state` that start afresh: the runner before any hand-back, against himself placed,
    // differs on his ground speed and his stick's ramp by name -- what a line lost from `startAfresh` would leave.
    {
      const kept = running.saveState(), grid = world([PLAIN]);
      const untouched = new Walker(grid), placed = new Walker(grid);
      untouched.restoreState(kept); placed.restoreState(kept);
      expect(placed.place(placed.state.x, placed.state.y + 2, placed.state.z)).toBe(true);
      const a = untouched.state as unknown as Record<string, number>, b = placed.state as unknown as Record<string, number>;
      const differs = Object.keys(a).filter((k) => a[k] !== b[k]).sort();
      expect(differs).toEqual(expect.arrayContaining(['stickForward', 'stickRight', 'vx', 'vz']));
      for (const k of ['stickForward', 'stickRight', 'vx', 'vz']) expect(KEPT_FIELDS.has(`state.${k}`), `state.${k} is no kept name`).toBe(false);
    }
    stepping.handBack();
    expect(stepping.floorContact(), 'a hand-back starts the floor contact afresh, as a placing does').toBeNull();
    // And the hand-back itself: the request, the envelope and the cache gone; the place, the facing and the stance kept.
    const at = [waiting.state.x, waiting.state.y, waiting.state.z, waiting.state.yaw];
    waiting.handBack();
    expect(waiting.footPlant.raiseWeight()).toBe(0);
    expect(waiting.weaponCacheState()).toBeNull();
    expect([waiting.state.x, waiting.state.y, waiting.state.z, waiting.state.yaw]).toEqual(at);
    frames(waiting, 12);
    expect(waiting.footPlant.raiseWeight()).toBe(1);               // the rifle comes up again on the commands' raise
    waiting.raised = false;
    frames(waiting, 30);
    expect(waiting.stance, 'the press that waited is forgotten: no crouch when the rifle is down').toBe('stand');
  });

  it('NAMED, kept and not cured here: a body under a CLIP at the hand-back (a stance transition) keeps its clip and its stance word in the room, where the page\'s placed body has neither -- the two differ on exactly those names until the clip ends', () => {
    const w = body(120, M4A1_SD, [PLAIN]);
    w.changeStance('crouch');
    w.tick(STILL); w.tick(STILL);
    expect(w.stance).toBe('crouch');                               // the word is taken at the press; the clip runs
    const differ = parted(w, [PLAIN]);
    expect(differ).toContain('action_');
    // The stance word and the posture under the clip: the page is told the posture alone (`resume`), so these two are
    // the named gap -- every other name that differs is a kept one.
    expect(differ.filter((k) => !KEPT_FIELDS.has(k) && k !== 'stance_' && k !== 'posture_'), differ.join(', ')).toEqual([]);
  });
});
