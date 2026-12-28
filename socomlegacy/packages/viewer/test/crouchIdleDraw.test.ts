// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PROBE_LIFT, Skeleton, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Animator } from '../src/animator';
import { FlyCamera } from '../src/camera';
import { CROUCH_IDLE_DRAW_ADAPTATION, CROUCH_IDLES, idleDraw, idleOf } from '../src/locomotion';
import { Walker } from '../src/mover';
import { CameraRoot } from '../src/net/cameraRoot';
import { MoverSim } from '../src/net/moverSim';
import { Button, COMMAND_STANCE_CODES, type Command } from '../src/net/protocol';
import { simSkeletonsFromBytes } from '../src/simMap';
import { Traversal } from '../src/traversal';
import { groundGrid, groundPolygons, packGround, WalkMode, type GroundData } from '../src/walk';

/**
 * CROUCH-IDLE-DRAW (`../src/locomotion` `CROUCH_IDLE_DRAW_ADAPTATION` 'command'; the main controller's ruling,
 * 2026-12-19; a network adaptation): the crouch's idle is drawn from the command number at which it starts, so the three
 * poses of one body name one idle -- the page's drawn body (`../src/play`'s animator, once a drawn frame), the page's
 * camera root and the room's aim frame root (`../src/net/cameraRoot`, once a command). The clips and their chances are
 * the game's (`CROUCH_IDLES`: 0.3, 0.3, 0.4), and so is the rule that picks by them (`idleOf`, `FUN_005e5970`
 * D:L497005-497050); only the draw's source is the port's. With a fixed draw for the camera roots and `Math.random` for
 * the drawn body (the first cut of CAMERA-ROOT) the camera stood 0.47 u or 0.80 u over the drawn body's root in two of
 * the three idles.
 *
 * Unit-test evidence only (the fixture disc's MP2 skeleton and `MOTION_P.ZAR`, a flat floor); the room's side here is a
 * `MoverSim` on the page's commands with a `CameraRoot` on its body -- the paired test with a real `Room` is match
 * another test.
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

/** A crouch held from 0.4 s, with four short moves in it (the stick by time): five idle starts in one crouch. */
const STICK: readonly [number, number, number][] = [[2.0, 1, 0], [2.4, 0, 0], [3.9, 0, 1], [4.3, 0, 0], [5.6, 0.5, 0], [6.0, 0, 0], [7.5, -1, 0], [7.8, 0, 0]];
const stickAt = (t: number): { forward: number; right: number; boost: boolean } => {
  let s = { forward: 0, right: 0, boost: false };
  for (const [at, forward, right] of STICK) if (t >= at) s = { forward, right, boost: false };
  return s;
};
const CROUCH_AT = 0.4, SECONDS = 9.6;
const NAMES = CROUCH_IDLES.map((c) => c.clip);

describe('CROUCH-IDLE-DRAW: the draw and the rule', () => {
  it('the adaptation is the command\'s draw', () => {
    expect(CROUCH_IDLE_DRAW_ADAPTATION).toBe('command');
  });

  it('the distribution is the game\'s, unchanged: the three clips and their chances as read', () => {
    expect(CROUCH_IDLES).toEqual([
      { clip: 'seal_crouch', chance: 0.3 }, { clip: 'seal_crouch_alert01', chance: 0.3 }, { clip: 'seal_crouch_alert02', chance: 0.4 },
    ]);
  });

  it('the rule picks by the running chances (the first whose running sum passes the draw, the last when none does)', () => {
    const pick = (d: number): string => idleOf(CROUCH_IDLES, d)!.clip;
    expect([0, 0.2999, 0.3, 0.5999, 0.6, 0.9999].map(pick)).toEqual(
      ['seal_crouch', 'seal_crouch', 'seal_crouch_alert01', 'seal_crouch_alert01', 'seal_crouch_alert02', 'seal_crouch_alert02']);
    expect(idleOf([{ clip: 'only', chance: 1 }], 0.7)!.clip).toBe('only');
    expect(idleOf([] as { clip: string; chance: number }[], 0.7)).toBeUndefined();
  });

  it('over many idle starts the three idles appear in the read proportions -- at every command, and at strides a player\'s rhythm could give', () => {
    const share = (seqs: number[]): number[] => {
      const n = [0, 0, 0];
      let lo = Infinity, hi = -Infinity;
      for (const s of seqs) {
        const d = idleDraw(s);
        lo = Math.min(lo, d); hi = Math.max(hi, d);
        n[NAMES.indexOf(idleOf(CROUCH_IDLES, d)!.clip)]!++;
      }
      expect(lo).toBeGreaterThanOrEqual(0);                                    // a draw is in [0, 1)
      expect(hi).toBeLessThan(1);
      return n.map((k) => k / seqs.length);
    };
    const runs: [string, number[]][] = [['every command', Array.from({ length: 200_000 }, (_, i) => i + 1)]];
    for (const stride of [7, 37, 60, 61, 97, 600, 3600]) runs.push([`every ${stride}th`, Array.from({ length: 50_000 }, (_, i) => 11 + i * stride)]);
    for (const [label, seqs] of runs) {
      const got = share(seqs);
      console.log(`  Tests (crouch-idle draw) ${label}: ${got.map((g) => g.toFixed(4)).join(' ')} (read 0.3 0.3 0.4)`);
      CROUCH_IDLES.forEach((c, i) => expect(Math.abs(got[i]! - c.chance), `${label}: ${c.clip}`).toBeLessThan(0.01));
    }
  });

  it('the draw is the command number\'s alone: the same number, the same idle, on any machine and at any time', () => {
    expect(idleDraw(51832)).toBe(idleDraw(51832));
    expect(new Set(Array.from({ length: 64 }, (_, i) => idleDraw(1000 + i))).size).toBe(64);
  });
});

describe.skipIf(!MP2 || !PACK || !READERC)(`CROUCH-IDLE-DRAW: one idle for the drawn body, the page's camera and the room${MP2 && PACK && READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const seal = MP2 && PACK && READERC ? simSkeletonsFromBytes(MP2, READERC, PACK).seal[0] ?? null : null;
  const motion = seal?.motion ?? null;
  const make = (): CameraRoot => new CameraRoot(seal!.skeleton, motion!.clips, motion!.table);

  type Row = { seq: number; t: number; cam: string | null; camSeq: number | null; drawn: string | null; room: string | null; camRoot: number; drawnRoot: number; roomRoot: number };

  /** The page at `hz` drawn frames a second through the held crouch; a row for each command a drawn frame ended on. */
  function run(hz: number): Row[] {
    const ground = flat();
    const c = document.createElement('canvas');
    c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
    const fly = new FlyCamera(c), walk = new WalkMode(fly);
    walk.setGround(ground, [0, 0, 0]);
    fly.setPose({ x: 5, y: 15.4, z: 6, yaw: 0, pitch: 0 });
    let pageCam: CameraRoot | null = null;
    walk.setCameraRoot(() => (pageCam = make()));
    walk.setMode('walk');
    let now = 0;
    fly.groundWish = () => stickAt(now);
    // The room's side: its own mover on the page's commands, its camera root on that mover's body, command for command.
    const grid = groundGrid(ground);
    const pageWalker = (walk as unknown as { walker: Walker }).walker;
    const w = new Walker(grid);
    const sim = new MoverSim(w, new Traversal(grid, groundPolygons(ground)));
    w.place(pageWalker.state.x, pageWalker.state.y + PROBE_LIFT, pageWalker.state.z);
    const roomCam = make(), roomAt = new Map<number, { idle: string | null; root: number }>();
    let seq = 0;
    walk.setNetTap((cmd) => {
      const full: Command = { ...cmd, seq: ++seq };
      sim.apply(full);
      roomCam.step(sim.body(), full.seq, w.animSetInUse());
      roomAt.set(seq, { idle: roomCam.idle(), root: roomCam.rootY()! });
    });
    // `play.ts`' drawn body: its own animator, once a drawn frame, on the walk's snapshot, drawing as a page does.
    let seed = 20261219;
    const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const sk = seal!.skeleton, drawn = new Animator(new Skeleton(sk.model, sk.modelMatrix, sk.parts), motion!.clips, motion!.table, { random });
    const out: Row[] = [];
    const dt = 1 / hz;
    let crouched = false;
    for (let f = 0; f * dt < SECONDS; f++) {
      now = f * dt;
      if (!crouched && now >= CROUCH_AT) { crouched = true; expect(walk.setStance('crouch')).toBe(true); }
      const before = seq;
      walk.frame(dt);
      drawn.step(dt, walk.snapshot()!);
      walk.setPosedRoot(drawn.rootY());
      if (seq > before) {
        const r = roomAt.get(seq)!;
        out.push({ seq, t: now, cam: pageCam!.idle(), camSeq: pageCam!.idleSeq(), drawn: drawn.idleClip(), room: r.idle, camRoot: pageCam!.rootY()!, drawnRoot: drawn.rootY()!, roomRoot: r.root });
      }
    }
    walk.unbindKey();
    return out;
  }

  for (const hz of [20, 30, 60, 144]) {
    it(`${hz} frames a second: through a crouch held over five idle starts the drawn body, the page's camera and the room name one idle, the command's`, () => {
      const rows = run(hz);
      const idle = rows.filter((r) => r.cam !== null);
      const starts = [...new Set(idle.map((r) => r.camSeq))];
      console.log(`  Tests (crouch-idle draw) ${hz} Hz: ${idle.length} of ${rows.length} commands in an idle; starts at commands ${starts.join(', ')}: ${starts.map((s) => idleOf(CROUCH_IDLES, idleDraw(s!))!.clip.replace('seal_', '')).join(', ')}`);
      expect(starts.length, 'idle starts in the one crouch').toBeGreaterThanOrEqual(5);
      expect(starts.every((s) => s !== null), 'every idle is drawn from a command').toBe(true);
      for (const r of idle) {
        expect(r.cam, `command ${r.seq}: the command's idle`).toBe(idleOf(CROUCH_IDLES, idleDraw(r.camSeq!))!.clip);
        expect(r.room, `command ${r.seq}: the room's`).toBe(r.cam);
        expect(r.drawn, `command ${r.seq}: the drawn body's`).toBe(r.cam);
        expect(Math.abs(r.roomRoot - r.camRoot), `command ${r.seq}: the room's root`).toBeLessThan(1e-9);
      }
      // More than one of the three is named in this one crouch (the test would say nothing on a single clip).
      expect(new Set(idle.map((r) => r.cam)).size).toBeGreaterThanOrEqual(2);
      // Settled in an idle (half a second after its start), the camera stands on the drawn body's root: not 0.47 or 0.80 u over it.
      const settled = idle.filter((r) => r.seq - r.camSeq! > 30);
      const worst = Math.max(...settled.map((r) => Math.abs(r.drawnRoot - r.camRoot)));
      console.log(`  Tests (crouch-idle draw) ${hz} Hz: settled in an idle, the camera's root against the drawn body's: ${worst.toFixed(4)} u at most over ${settled.length} commands`);
      expect(settled.length).toBeGreaterThan(100 * (hz >= 60 ? 1 : hz / 60));
      expect(worst).toBeLessThan(0.02);
    });
  }

  it('over many idle starts on a real body the camera root names the three idles in the read proportions, each the command\'s own', () => {
    const ground = flat(), grid = groundGrid(ground);
    const w = new Walker(grid), sim = new MoverSim(w, new Traversal(grid, groundPolygons(ground)));
    w.place(0, PROBE_LIFT, 0);
    const cam = make();
    const base = { yaw: 0, pitch: 0, turn: 0, weapon: 0 };
    let seq = 0;
    const step = (forward: number, buttons = 0, stance = 0): void => {
      sim.apply({ ...base, seq: ++seq, forward, right: 0, buttons, stance });
      cam.step(sim.body(), seq, w.animSetInUse());
    };
    step(0, Button.Stance, COMMAND_STANCE_CODES.indexOf('crouch'));
    const counts = new Map<string, number>(), seen = new Set<number>();
    for (let k = 0; seen.size < 400 && k < 2000; k++) {
      for (let i = 0; i < 26 + (k * 7) % 23; i++) {
        step(0);
        const s = cam.idleSeq();
        if (s === null || seen.has(s)) continue;
        seen.add(s);
        expect(cam.idle(), `the idle that started at command ${s}`).toBe(idleOf(CROUCH_IDLES, idleDraw(s))!.clip);
        counts.set(cam.idle()!, (counts.get(cam.idle()!) ?? 0) + 1);
      }
      for (let i = 0; i < 10; i++) step(1);
    }
    const got = NAMES.map((n) => (counts.get(n) ?? 0) / seen.size);
    console.log(`  Tests (crouch-idle draw) ${seen.size} idle starts on a real body over ${seq} commands: ${got.map((g) => g.toFixed(3)).join(' ')} (read 0.3 0.3 0.4)`);
    expect(seen.size).toBe(400);
    CROUCH_IDLES.forEach((c, i) => expect(Math.abs(got[i]! - c.chance), c.clip).toBeLessThan(0.08));
  }, 60_000);

  it('a pose that was not there when the body left the idle and came back starts anew on the new command\'s idle; one with no command keeps its own draw', () => {
    const sk = seal!.skeleton;
    const body = { vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: true, landing: null, jumps: 0, stance: 'crouch' as const };
    // Two commands whose idles differ, found by the rule itself.
    const a = 100, b = Array.from({ length: 200 }, (_, i) => 101 + i).find((s) => idleOf(CROUCH_IDLES, idleDraw(s))!.clip !== idleOf(CROUCH_IDLES, idleDraw(a))!.clip)!;
    const an = new Animator(new Skeleton(sk.model, sk.modelMatrix, sk.parts), motion!.clips, motion!.table, { random: () => 0.99 });
    an.step(1 / 60, { ...body, idleSeq: a });
    expect(an.idleClip()).toBe(idleOf(CROUCH_IDLES, idleDraw(a))!.clip);
    for (let i = 0; i < 30; i++) an.step(1 / 60, { ...body, idleSeq: a });
    expect(an.idleSeq()).toBe(a);
    an.step(1 / 60, { ...body, idleSeq: b });                                // the camera root's idle is another command's now
    expect(an.idleClip()).toBe(idleOf(CROUCH_IDLES, idleDraw(b))!.clip);
    expect(an.idleSeq()).toBe(b);
    // No command named (another player's copy, the room's hit pose): the animator's own draw, kept while the idle lasts.
    const own = new Animator(new Skeleton(sk.model, sk.modelMatrix, sk.parts), motion!.clips, motion!.table, { random: () => 0.99 });
    for (let i = 0; i < 5; i++) own.step(1 / 60, body);
    expect(own.idleClip()).toBe('seal_crouch_alert02');
    expect(own.idleSeq()).toBeNull();
  });
});

describe.skipIf(!MP2 || !PACK || !READERC)(`PISTOL-CROUCH: with the pistol in the hand the crouch idle is the pistol's own crouch${MP2 && PACK && READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  /**
   * With the pistol in the hand the original's Crouch action is the pistol's pair (`FUN_0058c820` D:L448155-448195: with
   * `m_item` 2 the action's type through the anim set's pair table, `+0x5c`; `FUN_00588bc0` D:L446076-446091 picks the
   * clip from that type's record), whose mode holds the pistol's crouch alone -- no alert idle. A capture of the original
   * (seat-shadow's crouch-idle leg E, 2026-12-19, PC 4, r0004 M51: memory reads, free-run, unscored): with the pistol up,
   * 9 of 9 valid crouched rests were the pistol's plain crouch, root 5.625 -- under a 0.3 / 0.3 / 0.4 draw among three, 9
   * of 9 on one would happen once in 60,000. The port drew the alert idles with the pistol too, which have no pistol
   * version, so they played the rifle's clips (5.031, 4.707). Unit-test evidence on the fixture disc's clips.
   */
  const seal = MP2 && PACK && READERC ? simSkeletonsFromBytes(MP2, READERC, PACK).seal[0] ?? null : null;
  const body = { vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: true, landing: null, jumps: 0, stance: 'crouch' as const };
  const idleWith = (weapon: 'rifle' | 'pistol', seq: number): { clip: string | null; root: number } => {
    const sk = seal!.skeleton;
    const an = new Animator(new Skeleton(sk.model, sk.modelMatrix, sk.parts), seal!.motion!.clips, seal!.motion!.table);
    an.setWeapon(weapon);
    for (let i = 0; i < 90; i++) an.step(1 / 60, { ...body, idleSeq: seq });
    return { clip: an.idleClip(), root: an.rootY()! };
  };

  it('the pistol: every idle start the plain crouch, laid with its pistol version (root 5.625); the rifle: all three as drawn', () => {
    const pistol = new Map<string, number>(), rifle = new Map<string, number>(), roots = new Set<string>();
    for (let seq = 1; seq <= 120; seq++) {
      const p = idleWith('pistol', seq), r = idleWith('rifle', seq);
      pistol.set(p.clip ?? 'none', (pistol.get(p.clip ?? 'none') ?? 0) + 1);
      rifle.set(r.clip ?? 'none', (rifle.get(r.clip ?? 'none') ?? 0) + 1);
      roots.add(p.root.toFixed(3));
      expect(r.clip, `command ${seq}, the rifle`).toBe(idleOf(CROUCH_IDLES, idleDraw(seq))!.clip);
    }
    console.log(`  Tests (pistol crouch) 120 idle starts -- the pistol: ${[...pistol].map(([k, n]) => `${k} ${n}`).join(', ')} (roots ${[...roots].join(' ')}); the rifle: ${[...rifle].map(([k, n]) => `${k} ${n}`).join(', ')}`);
    expect([...pistol.keys()]).toEqual(['seal_crouch']);
    expect([...roots]).toEqual(['5.625']);
    expect(rifle.size).toBe(3);
  });
});
