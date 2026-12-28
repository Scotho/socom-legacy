// @vitest-environment jsdom
/**
 * CAMERA-ROOT: the root's state saved and laid back (`CameraRoot.save`, `restore`) -- what a re-run of the page's walker
 * (`WalkMode.rerunFrom`) re-steps the root from (the main controller's second reader of agent/look-root, F1). A state
 * laid back and stepped again through the same bodies poses the same skeleton, bit for bit, as the run that made it:
 * through a crouch and its idle, the Fire pose's raise and fall, a flinch over the body and a throw's hold clip.
 */
import { describe, expect, it } from 'vitest';
import { PROBE_LIFT, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Walker } from '../src/mover';
import { CameraRoot, type CameraRootState } from '../src/net/cameraRoot';
import { MoverSim } from '../src/net/moverSim';
import { Button, COMMAND_STANCE_CODES, type Command } from '../src/net/protocol';
import { simSkeletonsFromBytes } from '../src/simMap';
import { Traversal } from '../src/traversal';
import { groundGrid, groundPolygons, packGround, type GroundData } from '../src/walk';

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

describe.skipIf(!MP2 || !PACK || !READERC)(`CAMERA-ROOT: a saved state laid back and stepped again poses the same skeleton${MP2 && PACK && READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const seal = MP2 && PACK && READERC ? simSkeletonsFromBytes(MP2, READERC, PACK).seal[0] ?? null : null;
  const motion = seal?.motion ?? null;
  const make = (): CameraRoot => new CameraRoot(seal!.skeleton, motion!.clips, motion!.table);

  type Step = { body: ReturnType<MoverSim['body']> & { holdSerial?: number }; seq: number; set: ReturnType<Walker['animSetInUse']>; flinch: boolean };
  /** 6 s of commands on a flat floor: walk, crouch at 1 s, raised 2-3 s, stand at 3.5 s, a flinch at 4 s, a throw's hold 4.5-5.2 s. */
  function steps(): Step[] {
    const ground = flat(), grid = groundGrid(ground);
    const w = new Walker(grid), sim = new MoverSim(w, new Traversal(grid, groundPolygons(ground)));
    w.place(5, PROBE_LIFT, 6);
    const out: Step[] = [];
    for (let seq = 1; seq <= 360; seq++) {
      const t = seq / 60;
      const stance = seq === 60 ? 'crouch' : seq === 210 ? 'stand' : null;
      const cmd: Command = {
        seq, forward: t > 0.3 && t < 0.8 ? 1 : 0, right: 0, yaw: 0, pitch: 0, turn: 0, weapon: 0,
        buttons: stance ? Button.Stance : 0, stance: stance ? COMMAND_STANCE_CODES.indexOf(stance) : 0,
        ...(t >= 2 && t < 3 ? { raised: true } : {}),
      } as Command;
      sim.apply(cmd);
      const body = structuredClone(sim.body()) as Step['body'];
      if (t >= 4.5 && t < 5.2) { body.hold = 'seal_throwgrenade' as never; body.holdSerial = 1; }
      out.push({ body, seq, set: { ...w.animSetInUse() }, flinch: seq === 240 });
    }
    return out;
  }

  const stepOn = (cam: CameraRoot, s: Step): void => {
    cam.step(s.body, s.seq, s.set);
    if (s.flinch) cam.startFlinch('seal_flinch_rarm', 0);
  };
  it('does not report a bind pose or a future height before a command or after restoring an earlier command', () => {
    const cam = make(), fresh = cam.save();
    expect(cam.rootY()).toBeNull();
    const all = steps();
    stepOn(cam, all[0]!);
    const first = cam.save(), height = cam.rootY();
    expect(height).not.toBeNull();
    for (const s of all.slice(1, 100)) stepOn(cam, s);
    expect(cam.rootY()).not.toBe(height);
    expect(cam.restore(first)).toBe(true);
    expect(cam.rootY()).toBe(height);
    expect(cam.restore(fresh)).toBe(true);
    expect(cam.rootY()).toBeNull();
  });

  const pose = (cam: CameraRoot): number[] => {
    const out: number[] = [];
    for (const m of cam.skeleton().world) out.push(...m);
    return out;
  };

  it('from a state saved at any of nine commands, the re-stepped root and skeleton are the first run\'s at every command after', () => {
    const all = steps();
    const cam = make(), roots: number[] = [], poses: number[][] = [], saved: CameraRootState[] = [];
    for (const s of all) { stepOn(cam, s); roots.push(cam.rootY()!); poses.push(pose(cam)); saved.push(cam.save()); }
    // the script reaches every piece: the crouch, the Fire pose, the flinch, the hold
    expect(Math.min(...roots.slice(60, 200))).toBeLessThan(roots[30]! - 3);
    const restoredFrom: number[] = [];
    for (const k of [0, 59, 61, 125, 179, 211, 239, 241, 275]) {
      expect(cam.restore(saved[k]!)).toBe(true);
      expect(cam.rootY(), `the root laid back at command ${k + 1}`).toBe(roots[k]);
      let worst = 0, at = -1;
      for (let j = k + 1; j < all.length; j++) {
        stepOn(cam, all[j]!);
        const d = Math.abs(cam.rootY()! - roots[j]!), p = pose(cam), q = poses[j]!;
        let dp = 0;
        for (let n = 0; n < p.length; n++) dp = Math.max(dp, Math.abs(p[n]! - q[n]!));
        if (Math.max(d, dp) > worst) { worst = Math.max(d, dp); at = j + 1; }
      }
      console.log(`  Tests (camera-root restore) from command ${k + 1}: re-stepped against the first run ${worst.toExponential(2)} at most${at > 0 ? ` (command ${at})` : ''}`);
      expect(worst, `from command ${k + 1}, at command ${at}`).toBe(0);
      restoredFrom.push(k);
    }
    expect(restoredFrom).toHaveLength(9);
  });

  it('a saved state is a copy: the steps after it leave it as saved, and another root refuses it', () => {
    const all = steps(), cam = make();
    for (const s of all.slice(0, 120)) stepOn(cam, s);
    const at = cam.save(), root = cam.rootY();
    for (const s of all.slice(120, 300)) stepOn(cam, s);
    expect(cam.rootY()).not.toBe(root);
    expect(cam.restore(at)).toBe(true);
    expect(cam.rootY()).toBe(root);
    for (const s of all.slice(120, 200)) stepOn(cam, s);
    expect(cam.restore(at)).toBe(true);                       // laid back twice: the first restore did not hand the state out
    expect(cam.rootY()).toBe(root);
    expect(make().restore(at)).toBe(false);
  });

  // `fork` (JUMP-POP's hearing window, `match/src/room.ts` `Room.keepUnpopped`): the room keeps a second root of one body going.
  it('a fork steps on as the root it was taken from, bit for bit, and neither moves the other', () => {
    const all = steps();
    for (const k of [30, 62, 125, 211, 241, 275]) {
      const whole = make(), cam = make();
      for (const s of all.slice(0, k)) { stepOn(whole, s); stepOn(cam, s); }
      const fork = cam.fork(), root = cam.rootY(), at = pose(cam);
      expect(fork.rootY(), `forked after command ${k}`).toBe(root);
      for (const s of all.slice(k)) stepOn(fork, s);             // its skeleton is posed from its first step, as after `restore`
      expect(cam.rootY(), 'the first left where it stood').toBe(root);
      expect(pose(cam)).toEqual(at);
      const ran = fork.rootY(), ranPose = pose(fork);
      for (const s of all.slice(k)) { stepOn(whole, s); stepOn(cam, s); }
      expect([fork.rootY(), cam.rootY()], 'both as the run that was never forked').toEqual([whole.rootY(), whole.rootY()]);
      expect(pose(cam)).toEqual(pose(whole));
      expect(pose(fork), 'the fork left where it stood').toEqual(ranPose);
      expect(ranPose).toEqual(pose(whole));
      expect(fork.rootY()).toBe(ran);
    }
  });

  it('a flinch laid on a fork is the fork\'s alone', () => {
    const all = steps(), cam = make(), plain = make();
    for (const s of all.slice(0, 40)) { stepOn(cam, s); stepOn(plain, s); }
    const fork = cam.fork();
    fork.startFlinch('seal_flinch_rarm', 0);
    let apart = 0;
    for (const s of all.slice(40, 58)) { stepOn(cam, s); stepOn(plain, s); stepOn(fork, s); apart = Math.max(apart, Math.abs(fork.rootY()! - cam.rootY()!)); expect(cam.rootY()).toBe(plain.rootY()); }
    expect(apart).toBeGreaterThan(0.01);
  });

  it('what a save costs: the time and the numbers held (the walk keeps one every 30 commands, 20 over its 600 kept)', () => {
    const all = steps(), cam = make();
    for (const s of all.slice(0, 100)) stepOn(cam, s);
    const count = (v: unknown, seen = new Set<unknown>()): number => {
      if (v === null || typeof v !== 'object' || seen.has(v)) return 0;
      seen.add(v);
      if (ArrayBuffer.isView(v)) return (v as unknown as { length: number }).length;
      if (v instanceof Map) { let n = 0; for (const x of v.values()) n += count(x, seen); return n; }
      if (v instanceof Set) return v.size;
      let n = 0;
      for (const x of Object.values(v as object)) n += typeof x === 'number' ? 1 : count(x, seen);
      return n;
    };
    const s = cam.save();
    const numbers = count({ ...s, owner: null });
    const t0 = performance.now();
    for (let i = 0; i < 600; i++) cam.save();
    const each = (performance.now() - t0) / 600;
    console.log(`  Tests (camera-root restore) a save holds ${numbers} numbers (${(numbers * 8 / 1024).toFixed(1)} KiB as doubles; ${(numbers * 8 * 600 / 1024 / 1024).toFixed(2)} MiB if every one of the 600 kept commands held one) and takes ${(each * 1000).toFixed(1)} us`);
    expect(numbers).toBeGreaterThan(0);
  });
});
