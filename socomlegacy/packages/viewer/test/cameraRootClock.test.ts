// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PROBE_LIFT, Skeleton, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Animator } from '../src/animator';
import { FlyCamera } from '../src/camera';
import { rootY, Walker } from '../src/mover';
import { heldSkeleton, restHolds } from '../src/heldItem';
import { CAMERA_ROOT_CLOCK_READING, CameraRoot } from '../src/net/cameraRoot';
import { MoverSim } from '../src/net/moverSim';
import type { Command } from '../src/net/protocol';
import { simSkeletonsFromBytes } from '../src/simMap';
import { Traversal } from '../src/traversal';
import { groundGrid, groundPolygons, packGround, WalkMode, type GroundData } from '../src/walk';

/**
 * CAMERA-ROOT (`../src/net/cameraRoot` `CAMERA_ROOT_CLOCK_READING` 'command'; reading, pending review): the root the
 * page's camera stands on is the body's pose once a COMMAND, the same number the room's side computes from the same
 * commands, whatever the page's frame rate. Was the pose of the page's last DRAWN frame (`play.ts` `setPosedRoot`):
 * through a blend (a start, a stop, a strafe into a run) that root is a different number at 20, 30, 60 and 144 frames a
 * second, and none of them the room's, where the room's rebuild of the page's eye beside a shallow surface needs it
 * right to about 0.01 u (an unpublished note: live rooms' refused rounds, v0.4.44).
 *
 * The model: the page's real `WalkMode` on a flat floor, its look still, its stick scripted by time; `play.ts`' own
 * feed beside it (an `Animator` stepped a drawn frame on `walk.snapshot()`, its root handed to `setPosedRoot`, as
 * `Play.frame` does); the room's side as another test models it -- a `MoverSim` running the page's commands --
 * with a `CameraRoot` stepped once a command on that mover's own body. Unit-test evidence only (the fixture disc's
 * clips): no room, no hull, no browser.
 */
const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');

function flat(): GroundData {
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-400, 0, 400, 400, 0, 400, 400, 0, -400, -400, 0, -400]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 4, cellsZ: 4, originX: -400, originZ: -400 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  return packGround(params, [floor], owners);
}

/** The stick by time (seconds): still, a run, a stop, a strafe, the strafe into a run, back, a half-stick walk, a stop, two taps. */
const STICK: readonly [number, number, number][] = [
  [0.5, 1, 0], [1.7, 0, 0], [2.4, 0, 1], [3.3, 1, 0], [4.1, -1, 0], [4.9, 0.5, 0], [5.8, 0, 0], [6.4, 1, 0], [6.55, 0, 0], [6.7, 1, 0], [6.85, 0, 0],
];
const stickAt = (t: number): { forward: number; right: number; boost: boolean } => {
  let s = { forward: 0, right: 0, boost: false };
  for (const [at, forward, right] of STICK) if (t >= at) s = { forward, right, boost: false };
  return s;
};
const SECONDS = 7.6;

describe.skipIf(!MP2 || !PACK || !READERC)(`CAMERA-ROOT: the camera's root is posed once a command, the room's number at any frame rate${MP2 && PACK && READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const seal = MP2 && PACK && READERC ? simSkeletonsFromBytes(MP2, READERC, PACK).seal[0] ?? null : null;
  const motion = seal?.motion ?? null;                          // the fixture pack's clips and table (present with the fixtures)
  const make = (): CameraRoot => new CameraRoot(seal!.skeleton, motion!.clips, motion!.table);

  /** The page at `hz` drawn frames a second; returns, for each command a frame ended on, the camera's root and the room side's. */
  function run(hz: number): { seq: number; page: number; room: number }[] {
    const ground = flat();
    const c = document.createElement('canvas');
    c.setPointerCapture = () => undefined;
    c.releasePointerCapture = () => undefined;
    c.hasPointerCapture = () => false;
    const fly = new FlyCamera(c);
    const walk = new WalkMode(fly);
    walk.setGround(ground, [0, 0, 0]);
    fly.setPose({ x: 5, y: 15.4, z: 6, yaw: 0, pitch: 0 });
    walk.setCameraRoot(make);
    walk.setMode('walk');
    let now = 0;
    fly.groundWish = () => stickAt(now);
    // The room's side: its own mover on the page's commands, and the command-clocked root on that mover's body.
    const grid = groundGrid(ground);
    const pageWalker = (walk as unknown as { walker: Walker }).walker;
    const w = new Walker(grid);
    const sim = new MoverSim(w, new Traversal(grid, groundPolygons(ground)));
    w.place(pageWalker.state.x, pageWalker.state.y + PROBE_LIFT, pageWalker.state.z);
    const roomRoot = make(), roomAt = new Map<number, number>();
    let seq = 0;
    walk.setNetTap((cmd) => {
      const full: Command = { ...cmd, seq: ++seq };
      sim.apply(full);
      roomRoot.step(sim.body(), seq, w.animSetInUse());
      roomAt.set(seq, roomRoot.rootY()!);
    });
    // `play.ts`' feed, as `Play.frame` lays it: the drawn frame's pose of the walk's snapshot, its root to `setPosedRoot`.
    const sk = seal!.skeleton, drawn = new Animator(new Skeleton(sk.model, sk.modelMatrix, sk.parts), motion!.clips, motion!.table, { random: () => 0 });
    const out: { seq: number; page: number; room: number }[] = [];
    const dt = 1 / hz;
    for (let f = 0; f * dt < SECONDS; f++) {
      now = f * dt;
      const before = seq;
      walk.frame(dt);
      drawn.step(dt, walk.snapshot()!);
      walk.setPosedRoot(drawn.rootY());
      if (seq > before) out.push({ seq, page: walk.cameraState()!.rootY, room: roomAt.get(seq)! });
    }
    walk.unbindKey();
    return out;
  }

  it('the posed skeleton handed out (`skeleton()`) is one pose from the room\'s 26-bone body and from the page\'s held skeleton: the firearms\' nodes too', () => {
    // The room's body skeleton has the model's 26 bones; the page's drawn one has the held nodes after them, at the
    // stand clips' rest (`heldSkeleton`, `restHolds`). A camera root made from either poses the same parts.
    const room = make();
    const held = heldSkeleton(seal!.skeleton);
    restHolds(held, [...motion!.clips]);
    const page = new CameraRoot(held, motion!.clips, motion!.table);
    expect(seal!.skeleton.indexOf('rifle')).toBe(-1);                          // the room's body: no item node of its own
    const names = page.skeleton().parts.map((p) => p.name);
    expect(room.skeleton().parts.map((p) => p.name)).toEqual(names);
    for (const n of ['rifle', 'pistol', 'launcher']) expect(names, n).toContain(n);
    const ground = flat(), grid = groundGrid(ground);
    const w = new Walker(grid), sim = new MoverSim(w, new Traversal(grid, groundPolygons(ground)));
    w.place(0, PROBE_LIFT, 0);
    let worst = 0, moved = 0;
    const rest = Float32Array.from(room.skeleton().world[room.skeleton().indexOf('rifle')]!);
    for (let seq = 1; seq <= 240; seq++) {
      const t = seq / 60;
      sim.apply({ seq, forward: t > 0.5 && t < 2 ? 1 : 0, right: t > 2.5 && t < 3.2 ? 1 : 0, yaw: 0, pitch: t > 1 ? 12 : 0, turn: 0, buttons: 0, stance: 0, weapon: 0 });
      room.step(sim.body(), seq, w.animSetInUse());
      page.step(sim.body(), seq, w.animSetInUse());
      expect(room.rootY()).toBe(page.rootY());
      names.forEach((n, i) => {
        const a = room.skeleton().world[i]!, b = page.skeleton().world[i]!;
        for (let k = 0; k < 16; k++) worst = Math.max(worst, Math.abs(a[k]! - b[k]!));
      });
      const r = room.skeleton().world[room.skeleton().indexOf('rifle')]!;
      moved = Math.max(moved, Math.hypot(r[12]! - rest[12]!, r[13]! - rest[13]!, r[14]! - rest[14]!));
    }
    console.log(`  Tests (camera-root pose) ${names.length} parts over 240 commands: the room-made pose against the page-made one ${worst.toExponential(2)} at most in any matrix cell; the rifle's node moved ${moved.toFixed(2)} u through the run`);
    expect(worst).toBeLessThan(1e-9);
    expect(moved).toBeGreaterThan(0.5);                                        // the clips' own `rifle` track poses it
  });

  it('the reading is the command clock', () => {
    expect(CAMERA_ROOT_CLOCK_READING).toBe('command');
  });

  it('the room\'s side moves its root through the script: a run, a strafe, a walk, each steady at its own height', () => {
    const rows = run(60);
    const roots = rows.map((r) => r.room - rootY('stand'));
    expect(Math.min(...roots)).toBeLessThan(-1.4);                             // the strafe: -1.46 under the stance's root
    expect(Math.max(...roots)).toBeCloseTo(0, 2);                              // at rest: the stance's root (the clip's 11.4844 against the measured 11.484)
    expect(rows.length).toBeGreaterThan(400);
  });

  it('what is drawn eases between the last two command poses: at 144 frames a second no drawn frame steps the eye a whole tick\'s root change', () => {
    // The camera is ticked once a command on that command's root and DRAWN between its last two ticks, as the body is
    // (`PlayerCamera.view(alpha)`, `walk.ts` `follow`): a root that moves 0.16 u in a tick moves the drawn eye by at most
    // a drawn frame's share of it (60 / 144 of a tick), never the whole step at once.
    const ground = flat();
    const c = document.createElement('canvas');
    c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
    const fly = new FlyCamera(c), walk = new WalkMode(fly);
    walk.setGround(ground, [0, 0, 0]);
    fly.setPose({ x: 5, y: 15.4, z: 6, yaw: 0, pitch: 0 });
    walk.setCameraRoot(make);
    walk.setMode('walk');
    let now = 0;
    fly.groundWish = () => ({ ...stickAt(now), forward: 0, right: stickAt(now).right });   // strafes only: the feet keep their height and their z
    let ticks = 0;
    walk.setNetTap(() => { ticks++; });
    const dt = 1 / 144;
    let lastEye: number | null = null, lastRoot: number | null = null, seen = 0, widestFrame = 0, widestTick = 0;
    for (let f = 0; f * dt < 4; f++) {
      now = f * dt;
      const before = ticks;
      walk.frame(dt);
      const cam = walk.cameraState()!;
      if (lastEye !== null && now > 0.4) widestFrame = Math.max(widestFrame, Math.abs(cam.drawnEye[1] - lastEye));   // past the new camera's own settling
      if (ticks > before) { if (lastRoot !== null) widestTick = Math.max(widestTick, Math.abs(cam.rootY - lastRoot)); lastRoot = cam.rootY; seen++; }
      lastEye = cam.drawnEye[1];
    }
    walk.unbindKey();
    expect(seen).toBeGreaterThan(200);
    expect(widestTick, 'the root does move a tick').toBeGreaterThan(0.08);
    expect(widestFrame, 'a drawn frame\'s step of the eye against a tick\'s step of the root').toBeLessThan(widestTick * 0.5);   // 60 / 144 of a tick: 0.42
  });

  for (const hz of [20, 30, 60, 144]) {
    it(`at ${hz} frames a second the camera stands on the room side's root at every command a frame ends on`, () => {
      const rows = run(hz);
      expect(rows.length).toBeGreaterThan(hz === 20 ? 140 : 200);
      let worst = 0, at = 0;
      for (const r of rows) { const d = Math.abs(r.page - r.room); if (d > worst) { worst = d; at = r.seq; } }
      expect(worst, `the widest gap, at command ${at}`).toBeLessThan(1e-9);
    });
  }
});
