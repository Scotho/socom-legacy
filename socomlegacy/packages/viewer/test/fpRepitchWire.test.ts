// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { segmentHit, type CollisionOwner, type Grid, type WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { toWorld, scopeEye, type Vec3 } from '../src/cameraRig';
import { rootY } from '../src/mover';
import { decodeCommands, encodeCommands, quantiseCommand } from '../src/net/codec';
import { LookGate, REPITCH_MIN_TICKS_ADAPTATION, type LookContext } from '../src/net/lookGate';
import type { Command } from '../src/net/protocol';
import { MoverSim } from '../src/net/moverSim';
import { groundGrid, packGround, TICK, Walker, WalkMode, type GroundData } from '../src/walk';

/**
 * D23 / LATER 1582 (FP-REPITCH's wire field; the owner, 2026-11-25, tracker D23: "yes on the first person throw"; the
 * controller's BUILD GO 2026-11-27 16:55Z; research 458 s3 item 3): the view switch's re-pitch reaches the body at once,
 * as the original writes it straight into the controller and the head on the switch's pass (r0001 `FUN_0029a3f0`
 * D:L142317-142320; r0004 D4:L150203-150206; REPITCH-BACK-PC2 -9.17 -> +4.28 -> -8.70). Until now the page laid it on its
 * camera and the body -- the page's mover and the room's -- took it through the look gate at ~1.87 degrees a tick
 * (FP_REPITCH_ROOM_LAG_DEPARTURE_PLACEHOLDER, retired here), so a throw inside ~1-5 ticks of a switch left on the pitch reached so far.
 *
 * The field: bit 7 of the command's WIRE-16 view byte (`Command.repitch`), set on the one command whose pitch is the
 * switch's re-pitch. The gate lays that command's pitch as given, bounded by the stance's pitch limits, only when the
 * command's view crosses between third person (0) and a view from the head (1-12) against the last command's; any other
 * command with the bit, and every command without it, takes the law as before. Additive: an older page never sets it.
 */

const cmd = (over: Partial<Command>): Command => ({ seq: 1, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...over });

describe('D23: the wire carries the switch\'s word (bit 7 of the view byte)', () => {
  it('a command with repitch round-trips it, its view intact; one without carries no key', () => {
    const out = decodeCommands(encodeCommands({ viewTick: 0, commands: [cmd({ seq: 7, view: 1, repitch: true }), cmd({ seq: 8, view: 1 })] })).commands;
    expect(out[0]!.view).toBe(1);
    expect(out[0]!.repitch).toBe(true);
    expect(out[1]!.view).toBe(1);
    expect('repitch' in out[1]!).toBe(false);
  });

  it('the bit rides the byte itself: view 0 with repitch is byte 0x80 (third person, the switch back)', () => {
    const bytes = encodeCommands({ viewTick: 0, commands: [cmd({ view: 0, repitch: true })] });
    expect(bytes[bytes.length - 3]).toBe(0x80);
    const [c] = decodeCommands(bytes).commands;
    expect(c!.view).toBe(0);
    expect(c!.repitch).toBe(true);
  });

  it('`quantiseCommand` keeps it (the page predicts on what the room reads)', () => {
    expect(quantiseCommand(cmd({ view: 1, repitch: true })).repitch).toBe(true);
    expect('repitch' in quantiseCommand(cmd({ view: 1 }))).toBe(false);
  });
});

describe('D23: the look gate lays a switch\'s re-pitch as given, only on a switch', () => {
  const LIMITS: [number, number] = [-60, 60];
  /** No kick (CTX's infinite kick rate opens the pitch): the stick's law alone. */
  const CTX: LookContext = { scopeScale: 1, kickRate: 0 };
  /** A gate past its grace, the mover still at pitch -9.17 facing yaw 0 (the bank full). */
  const settled = (view = 0): LookGate => {
    const g = new LookGate('law');
    g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: -9.17, buttons: 0, view }, CTX, false, LIMITS);   // the grace's snap
    for (let i = 0; i < 6; i++) g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: -9.17, buttons: 0, view }, CTX, false, LIMITS);
    return g;
  };

  it('third -> first with the word: the command\'s pitch at once (16.3 degrees, C7-OFFCLAMP-PC2\'s largest)', () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 7.13, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(looked.pitch).toBeCloseTo(7.13, 9);
    expect(looked.clampedPitch).toBe(false);
  });

  it('without the word the same step is held to the law (the departure as it stood)', () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 7.13, buttons: 0, view: 1 }, CTX, false, LIMITS);
    expect(looked.clampedPitch).toBe(true);
    expect(looked.pitch).toBeLessThan(7.13 - 5);
  });

  it('the word with no switch (the view unchanged, first to first) is held to the law: no free look', () => {
    const g = settled(1);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 7.13, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(looked.clampedPitch).toBe(true);
    expect(looked.pitch).toBeLessThan(7.13 - 5);
  });

  it('first -> third with the word: laid at once too; bounded by the stance\'s limits', () => {
    const g = settled(1);
    // LATER 1632: within the 17 deg size bound (55 -> 70), so the stance's limit (60) is what bounds it here.
    const looked = g.step({ yaw: 0, pitch: 55 }, { yaw: 0, pitch: 70, buttons: 0, view: 0, repitch: true }, CTX, false, LIMITS);
    expect(looked.pitch).toBe(60);
  });

  it('the yaw still goes by the law on the switch\'s command (the original\'s switch moves no stick)', () => {
    const g = settled(0);
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 90, pitch: 7.13, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(looked.clampedYaw).toBe(true);
    expect(looked.pitch).toBeCloseTo(7.13, 9);
  });

  it('a clone carries the last view (a facing\'s replay steps the same switch)', () => {
    const g = settled(1).clone();
    const looked = g.step({ yaw: 0, pitch: -9.17 }, { yaw: 0, pitch: 7.13, buttons: 0, view: 1, repitch: true }, CTX, false, LIMITS);
    expect(looked.clampedPitch).toBe(true);
  });
});

// ---- the page: the switch's command carries the word, and the page's own body takes the re-pitch at once ------------

const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};
const poly = (path: string, ditype: number, pts: number[]): WorldPoly =>
  ({ modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts) });
function ground(polys: WorldPoly[]): GroundData {
  return packGround(
    { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    polys, polys.map((p, i): CollisionOwner => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })),
  );
}
const pointOn = (grid: Grid) => (ray: { eye: Vec3; far: Vec3 }): Vec3 => {
  const d = [ray.far[0] - ray.eye[0], ray.far[1] - ray.eye[1], ray.far[2] - ray.eye[2]];
  const n = Math.hypot(d[0]!, d[1]!, d[2]!);
  const end: Vec3 = [ray.eye[0] + (d[0]! / n) * 600, ray.eye[1] + (d[1]! / n) * 600, ray.eye[2] + (d[2]! / n) * 600];
  const h = segmentHit(grid, ray.eye, end);
  return h ? [h.point[0], h.point[1], h.point[2]] : end;
};

const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); });

describe('D23: the page sends the word on the switch\'s command and its body takes the re-pitch at once', () => {
  it('third -> first facing a wall 21 ahead: one command carries repitch, at the new pitch; the facing reaches it on that tick', () => {
    const d = 21;
    const g = ground([poly('worldmodel/floor', 3, [-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200]),
      poly('worldmodel/wallz', 2, [-150, 0, -d, 150, 0, -d, 150, 80, -d, -150, 80, -d])]);
    const fly = new FlyCamera(canvas());
    fly.setScale(0.1);
    fly.setAspect(16 / 9);
    const mode = new WalkMode(fly, () => undefined);
    made.push(mode);
    mode.setGround(g, [0, 0, 0], null);
    fly.setPose({ x: 0, y: 30, z: 0, yaw: 0, pitch: 0 });
    expect(mode.setMode('walk')).toBe(true);
    let view = 0;
    mode.setViewSource(() => ({ view, swayX: 0, swayY: 0 }));
    const sent: { cmd: Omit<Command, 'seq'>; facing?: readonly [number, number] }[] = [];
    mode.setNetTap((c, _feet, facing) => { sent.push({ cmd: c, ...(facing ? { facing } : {}) }); });
    for (let t = 0; t < 2; t += TICK) mode.frame(TICK);
    mode.aimPointAt = pointOn(mode.grid()!);
    const T = pointOn(mode.grid()!)(mode.fireAim()!);
    const head = toWorld(mode.feet()!, 0, scopeEye('stand', rootY('stand')));
    const want = (Math.atan2(T[1] - head[1], -(T[2] - head[2])) * 180) / Math.PI;
    sent.length = 0;
    view = 1;
    mode.setScoped(true);
    mode.frame(TICK);
    mode.frame(TICK);
    mode.frame(TICK);
    const marked = sent.filter((s) => s.cmd.repitch === true);
    expect(marked.length).toBe(1);
    expect(marked[0]!.cmd.view).toBe(1);
    expect(marked[0]!.cmd.pitch).toBeCloseTo(want, 1);
    expect(marked[0]!.facing![1]).toBeCloseTo(marked[0]!.cmd.pitch, 6);   // the page's own gate laid it as the room's will
    expect(sent.indexOf(marked[0]!)).toBe(0);                             // the first command after the switch
  });

  it("the room's mover, fed the page's commands through the wire, takes the switch's pitch on the same command as the page", () => {
    const d = 21;
    const g = ground([poly('worldmodel/floor', 3, [-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200]),
      poly('worldmodel/wallz', 2, [-150, 0, -d, 150, 0, -d, 150, 80, -d, -150, 80, -d])]);
    const fly = new FlyCamera(canvas());
    fly.setScale(0.1);
    fly.setAspect(16 / 9);
    const mode = new WalkMode(fly, () => undefined);
    made.push(mode);
    mode.setGround(g, [0, 0, 0], null);
    fly.setPose({ x: 0, y: 30, z: 0, yaw: 0, pitch: 0 });
    expect(mode.setMode('walk')).toBe(true);
    let view = 0, seq = 0;
    mode.setViewSource(() => ({ view, swayX: 0, swayY: 0 }));
    const room = new MoverSim(new Walker(groundGrid(g)), null);
    room.walker.place(0, 0, 0);
    // A kit's context on both gates (the open context's infinite kick rate opens the pitch): the stick's law alone.
    const law = (): LookContext => ({ scopeScale: 1, kickRate: 0 });
    mode.setLookContext(law);
    room.lookContext = law;
    const pitches: [number, number][] = [];   // [page facing, room mover] per command
    mode.setNetTap((c, _feet, facing) => {
      const [wired] = decodeCommands(encodeCommands({ viewTick: 0, commands: [{ ...c, seq: ++seq }] })).commands;
      room.apply(wired!);
      pitches.push([facing![1], room.walker.state.pitch]);
    });
    for (let t = 0; t < 2; t += TICK) mode.frame(TICK);
    mode.aimPointAt = pointOn(mode.grid()!);
    const T = pointOn(mode.grid()!)(mode.fireAim()!);
    const head = toWorld(mode.feet()!, 0, scopeEye('stand', rootY('stand')));
    const want = (Math.atan2(T[1] - head[1], -(T[2] - head[2])) * 180) / Math.PI;
    expect(want - -9.17).toBeGreaterThan(5 * 1.875 + 1);  // past a still body's banked law (5 ticks of ~1.874): the old lag
    pitches.length = 0;
    view = 1;
    mode.setScoped(true);
    mode.frame(TICK);
    const [page, roomPitch] = pitches[0]!;
    expect(page).toBeCloseTo(want, 1);                    // the page's body took it whole
    expect(roomPitch).toBeCloseTo(page, 1);               // the room took it whole, on the same command
  });
});

// ---- the review's F1 / F2: real frame timings (a frame of leftover time, several ticks a frame, a hitch) ----------------

describe('D23 at real frame timings: the switch\'s first command carries the word and the whole re-pitch', () => {
  const timings: [string, number[]][] = [
    ['144 Hz frames (leftover time every frame)', [1 / 144]],
    ['16.9 ms frames (just over a tick)', [0.0169]],
    ['30 fps (two ticks a frame)', [2 * TICK]],
    ['a 2.5-tick frame, then 60 Hz', [2.5 * TICK, TICK]],
  ];
  for (const [name, frames] of timings) {
    it(`${name}: the first command after the switch is marked, at the new pitch; the room's mover takes it whole`, () => {
      const d = 21;
      const g = ground([poly('worldmodel/floor', 3, [-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200]),
        poly('worldmodel/wallz', 2, [-150, 0, -d, 150, 0, -d, 150, 80, -d, -150, 80, -d])]);
      const fly = new FlyCamera(canvas());
      fly.setScale(0.1);
      fly.setAspect(16 / 9);
      const mode = new WalkMode(fly, () => undefined);
      made.push(mode);
      mode.setGround(g, [0, 0, 0], null);
      fly.setPose({ x: 0, y: 30, z: 0, yaw: 0, pitch: 0 });
      expect(mode.setMode('walk')).toBe(true);
      let view = 0, seq = 0;
      mode.setViewSource(() => ({ view, swayX: 0, swayY: 0 }));
      const room = new MoverSim(new Walker(groundGrid(g)), null);
      room.walker.place(0, 0, 0);
      const law = (): LookContext => ({ scopeScale: 1, kickRate: 0 });
      mode.setLookContext(law);
      room.lookContext = law;
      const sent: { repitch: boolean; pitch: number; room: number }[] = [];
      mode.setNetTap((c) => {
        const [wired] = decodeCommands(encodeCommands({ viewTick: 0, commands: [{ ...c, seq: ++seq }] })).commands;
        room.apply(wired!);
        sent.push({ repitch: wired!.repitch === true, pitch: wired!.pitch, room: room.walker.state.pitch });
      });
      for (let t = 0; t < 2; t += frames[0]!) mode.frame(frames[0]!);
      mode.aimPointAt = pointOn(mode.grid()!);
      const T = pointOn(mode.grid()!)(mode.fireAim()!);
      const head = toWorld(mode.feet()!, 0, scopeEye('stand', rootY('stand')));
      const want = (Math.atan2(T[1] - head[1], -(T[2] - head[2])) * 180) / Math.PI;
      sent.length = 0;
      view = 1;
      mode.setScoped(true);
      for (let i = 0; sent.length < 4 && i < 20; i++) mode.frame(frames[Math.min(i, frames.length - 1)]!);
      expect(sent.filter((s) => s.repitch).length).toBe(1);
      expect(sent[0]!.repitch).toBe(true);                  // the switch's first command
      expect(sent[0]!.pitch).toBeCloseTo(want, 1);          // with the whole re-pitch, not the look's spread share
      expect(sent[0]!.room).toBeCloseTo(want, 1);           // the room's body takes it on that command
    });
  }
});

// ---- the controller's ruling on review F3 (2026-11-27): the re-pitch bounded -- a real change (0 <-> 1-12, review 2's ruling (1); first 1-2), at most once
// per REPITCH_MIN_TICKS_ADAPTATION ticks; a repeat inside it keeps the law (nothing refused) -------------------------------

describe('D23 F3: the re-pitch is bounded (REPITCH_MIN_TICKS_ADAPTATION; the controller\'s ruling (b))', () => {
  const LIMITS: [number, number] = [-60, 60];
  const CTX: LookContext = { scopeScale: 1, kickRate: 0 };
  /** Commands of `views` (one a tick), each with the word, the pitch alternating -9.17 / 7.13: which were laid as given. */
  const run = (views: number[]): boolean[] => {
    const g = new LookGate('law');
    let ref = { yaw: 0, pitch: -9.17 };
    for (let i = 0; i < 8; i++) ref = { yaw: 0, pitch: g.step(ref, { yaw: 0, pitch: -9.17, buttons: 0, view: 0 }, CTX, false, LIMITS).pitch };
    return views.map((view, i) => {
      const want = i % 2 === 0 ? 7.13 : -9.17;
      const looked = g.step(ref, { yaw: 0, pitch: want, buttons: 0, view, repitch: true }, CTX, false, LIMITS);
      ref = { yaw: 0, pitch: looked.pitch };
      return Math.abs(looked.pitch - want) < 1e-9 && Math.abs(want - ref.pitch) < 1e-9 && !looked.clampedPitch;
    });
  };

  it("the bound is a named adaptation of 6 ticks (100 ms; the controller's ruling (i), 2026-11-27)", () => {
    expect(REPITCH_MIN_TICKS_ADAPTATION).toBe(6);
  });

  it('the first switch after a still spell is laid as given at once', () => {
    expect(run([1])).toEqual([true]);
  });

  it("an honest toggle at the original's fastest (a switch every 30 Hz game frame) is never refused: every command steps toward its pitch by the law, and once the view holds the body converges within 5 ticks", () => {
    const g = new LookGate('law');
    let ref = { yaw: 0, pitch: -9.17 };
    for (let i = 0; i < 8; i++) ref = { yaw: 0, pitch: g.step(ref, { yaw: 0, pitch: -9.17, buttons: 0, view: 0 }, CTX, false, LIMITS).pitch };
    let want = -9.17, view = 0;
    for (let k = 0; k < 6; k++) {
      view = k % 2 === 0 ? 1 : 0;
      want = k % 2 === 0 ? 7.13 : -9.17;
      for (let t = 0; t < 2; t++) {
        const before = ref.pitch;
        const looked = g.step(ref, { yaw: 0, pitch: want, buttons: 0, view, ...(t === 0 ? { repitch: true as const } : {}) }, CTX, false, LIMITS);
        // no command dropped: each moves the body toward its pitch (or is on it)
        expect(Math.abs(want - looked.pitch)).toBeLessThanOrEqual(Math.abs(want - before) + 1e-9);
        if (want !== before) expect(looked.pitch).not.toBe(before);
        ref = { yaw: 0, pitch: looked.pitch };
      }
    }
    let reached = -1;
    for (let t = 0; t < 8; t++) {
      ref = { yaw: 0, pitch: g.step(ref, { yaw: 0, pitch: want, buttons: 0, view }, CTX, false, LIMITS).pitch };
      if (reached < 0 && Math.abs(ref.pitch - want) < 1e-9) reached = t + 1;
    }
    expect(reached).toBeGreaterThan(0);
    expect(reached).toBeLessThanOrEqual(5);
  });

  it('a crafted every-tick toggle (0 / 1 with the word on every command) gets at most one re-pitch per bound', () => {
    const laid = run([1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
    let last = -Infinity;
    laid.forEach((ok, i) => { if (ok) { expect(i - last).toBeGreaterThanOrEqual(REPITCH_MIN_TICKS_ADAPTATION); last = i; } });
    expect(laid.filter(Boolean).length).toBeLessThanOrEqual(Math.ceil(10 / REPITCH_MIN_TICKS_ADAPTATION));
    expect(laid.filter(Boolean).length).toBeLessThan(10);
  });

  it("the controller's ruling on review 2 (1): a wrap from a scope straight to third (5 -> 0, the mouse cycle) with the word is laid as given, as the original re-pitches on any entry to third (r0001 FUN_00299ed0, D:L141991-141998)", () => {
    const g = new LookGate('law');
    let ref = { yaw: 0, pitch: 7.13 };
    for (let i = 0; i < 8; i++) ref = { yaw: 0, pitch: g.step(ref, { yaw: 0, pitch: 7.13, buttons: 0, view: 5 }, CTX, false, LIMITS).pitch };
    const looked = g.step(ref, { yaw: 0, pitch: -9.17, buttons: 0, view: 0, repitch: true }, CTX, false, LIMITS);
    expect(looked.clampedPitch).toBe(false);
    expect(looked.pitch).toBeCloseTo(-9.17, 9);
  });

  it('third to the binoculars (4) with the word: laid as given (any head view, 1-12)', () => {
    const g = new LookGate('law');
    let ref = { yaw: 0, pitch: -9.17 };
    for (let i = 0; i < 8; i++) ref = { yaw: 0, pitch: g.step(ref, { yaw: 0, pitch: -9.17, buttons: 0, view: 0 }, CTX, false, LIMITS).pitch };
    const looked = g.step(ref, { yaw: 0, pitch: 7.13, buttons: 0, view: 4, repitch: true }, CTX, false, LIMITS);
    expect(looked.pitch).toBeCloseTo(7.13, 9);
  });

  it('a head view to another (1 -> 5, first person to a scope) with the word is no crossing: the law', () => {
    const g = new LookGate('law');
    let ref = { yaw: 0, pitch: -9.17 };
    for (let i = 0; i < 8; i++) ref = { yaw: 0, pitch: g.step(ref, { yaw: 0, pitch: -9.17, buttons: 0, view: 1 }, CTX, false, LIMITS).pitch };
    const looked = g.step(ref, { yaw: 0, pitch: 7.13, buttons: 0, view: 5, repitch: true }, CTX, false, LIMITS);
    expect(looked.clampedPitch).toBe(true);
  });
});
