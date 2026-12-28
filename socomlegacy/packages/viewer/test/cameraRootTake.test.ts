// @vitest-environment jsdom
/**
 * CAMERA-ROOT (the delta review of cf762e8a1d, F2): a turret take the room refuses, over a flinch. The page's own take is
 * made at send time and its mount pose stands through the wait (`./turretPage` `ownPose`), so the page's camera root
 * clears its one-shot on each command of the wait (`WalkMode.stepCameraRoot`, as the room clears its own on a mounted
 * body); the room refuses the take (`FUN_005463c0` refuses before its take's steps, D:L412131-412166), never mounts, and
 * plays the flinch out. The refusal re-runs the walker on foot (`mountUntake`, `held: false`), and the camera root is
 * stepped again through that re-run (`rerunFrom`): on foot, nothing cleared -- the room's root from the refusal on.
 *
 * A real `WalkMode` on a flat synthetic floor, the fixture disc's SEAL skeleton and clips; the room's side a `MoverSim`
 * running every command the page sends on foot with its own `CameraRoot`, the flinch laid on both roots after the same
 * command (heard at once on the page).
 */
import { describe, expect, it } from 'vitest';
import { PROBE_LIFT, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { FlyCamera } from '../src/camera';
import { flinchPose } from '../src/motionPose';
import { Walker } from '../src/mover';
import { CameraRoot } from '../src/net/cameraRoot';
import { flinchCutWindow } from '../src/net/flinchReload';
import { MoverSim } from '../src/net/moverSim';
import type { Command } from '../src/net/protocol';
import { simSkeletonsFromBytes } from '../src/simMap';
import { Traversal } from '../src/traversal';
import { groundGrid, groundPolygons, packGround, WalkMode, type GroundData } from '../src/walk';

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

describe.skipIf(!MP2 || !PACK || !READERC)(`CAMERA-ROOT: a take the room refuses, over a flinch${MP2 && PACK && READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const seal = MP2 && PACK && READERC ? simSkeletonsFromBytes(MP2, READERC, PACK).seal[0] ?? null : null;
  const motion = seal?.motion ?? null;
  const make = (): CameraRoot => new CameraRoot(seal!.skeleton, motion!.clips, motion!.table);
  const CLIP = 'seal_flinch_rarm';

  it('the page\'s root clears nothing on foot after the refusal: the room\'s, command for command, through the flinch', () => {
    const ground = flat();
    const c = document.createElement('canvas');
    c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
    const fly = new FlyCamera(c), walk = new WalkMode(fly);
    fly.groundWish = () => ({ forward: 0, right: 0, boost: false });
    walk.setGround(ground, [0, 0, 0]);
    walk.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
    fly.setPose({ x: 5, y: 15.4, z: 6, yaw: 0, pitch: 0 });
    walk.setCameraRoot(() => make());
    walk.setMode('walk');
    const playClips = { clips: [...motion!.clips], table: motion!.table ? [...motion!.table.entries()] : null };
    let mounted = false;
    walk.setMountPose(() => (mounted ? flinchPose('seal_stand', 0, playClips) : null));   // the page's own take's pose, held in the wait
    // The room: its own mover on the page's commands, on foot throughout, its camera root stepped on each.
    const grid = groundGrid(ground);
    const pageWalker = (walk as unknown as { walker: Walker }).walker;
    const w = new Walker(grid), sim = new MoverSim(w, new Traversal(grid, groundPolygons(ground)));
    w.place(pageWalker.state.x, pageWalker.state.y + PROBE_LIFT, pageWalker.state.z);
    const roomCam = make(), roomAt = new Map<number, number>();
    let sent = 0, hitAfter = -1;
    walk.setNetTap((cmd) => {
      const full: Command = { ...cmd, seq: ++sent };
      sim.apply(full);
      roomCam.step(sim.body(), full.seq, w.animSetInUse());
      roomAt.set(full.seq, roomCam.rootY()!);
    });
    const pageAt = new Map<number, number>();
    const frame = (): void => { fly.update(1 / 60); walk.frame(1 / 60); pageAt.set(sent, walk.cameraState()!.rootY); };
    for (let i = 0; i < 90; i++) frame();
    // The hit after command H: the room's root takes the flinch from H + 1 (`Room.flinch`), the page hears it at once.
    hitAfter = sent;
    roomCam.startFlinch(CLIP);
    const told = flinchCutWindow({ from: hitAfter + 1, until: hitAfter + 40 }, CLIP, playClips);
    walk.setFlinchPose(() => flinchPose(CLIP, (sent - hitAfter) / 60, playClips), told, { clip: CLIP });
    walk.cameraFlinchHeard(CLIP);
    for (let i = 0; i < 3; i++) frame();
    // The page's own take at M, its mount pose standing through the wait; the room refuses it 6 commands on.
    const m = sent + 1;
    (walk as unknown as { mountTake(m?: number): void }).mountTake(m);
    mounted = true;
    for (let i = 0; i < 6; i++) frame();
    mounted = false;
    (walk as unknown as { mountUntake(r?: (after: number) => void): void }).mountUntake();
    const refusedAfter = sent;
    for (let i = 0; i < 60; i++) frame();
    let worst = 0, at = -1, before = 0, moved = 0, compared = 0;
    const idle = roomAt.get(hitAfter)!;
    for (const [k, page] of pageAt) {
      const room = roomAt.get(k);
      if (room === undefined) continue;
      const d = Math.abs(page - room);
      if (k <= hitAfter) before = Math.max(before, d);
      if (k > refusedAfter) { compared++; moved = Math.max(moved, Math.abs(room - idle)); if (d > worst) { worst = d; at = k; } }
    }
    console.log(`  Tests (camera-root take) the flinch after command ${hitAfter}, the take at ${m}, refused after ${refusedAfter}: page against room before ${before.toExponential(2)} u; after the refusal ${worst.toExponential(2)} u at most over ${compared} commands${at > 0 ? ` (command ${at})` : ''}; the room's root moves ${moved.toFixed(3)} u in the flinch after the refusal`);
    expect(before).toBeLessThan(1e-6);
    expect(moved, 'the flinch still plays on the room after the refusal').toBeGreaterThan(0.05);
    expect(compared).toBeGreaterThan(40);
    expect(worst, `after the refusal, at command ${at}`).toBeLessThan(1e-6);
  });
});
