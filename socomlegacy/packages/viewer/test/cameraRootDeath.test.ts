// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Skeleton, type CollisionOwner, type GridParams, type MotionClip, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Animator, type TraversalPose } from '../src/animator';
import { FlyCamera } from '../src/camera';
import { CameraRoot } from '../src/net/cameraRoot';
import { DEATH_CLIPS, deathClip } from '../src/net/deaths';
import { PART } from '../src/net/damage';
import { TURRET_HOLD_CLIP, TURRET_MOUNT_CLIPS } from '../src/net/emplacement';
import { oneShotSeconds } from '../src/locomotion';
import { deathPose } from '../src/motionPose';
import { clipsFromPack } from '../src/motionTable';
import type { PlayClips } from '../src/play';
import { simSkeletonsFromBytes } from '../src/simMap';
import { packGround, WalkMode, type GroundData } from '../src/walk';

/**
 * CAMERA-ROOT through a death and on a turret (release candidate 4ed629d0dc, reader A's findings 1 and 5; reading,
 * pending review). The original's camera reads the body's posed root every frame before it asks about the dead state:
 * the camera's update (`FUN_002998f0`, its calls at D:L141979 / D:L141999) runs `FUN_00296f10`, which takes the posed
 * root through `FUN_0029a950` (D:L140696) before the death camera's own test `FUN_00297410` (D:L140697; mode 1 at state
 * 8, D:L140900-140913), and `FUN_0029a950` reads the actor's root node as it is posed now (`FUN_002869d0` on
 * `actor+0x2e8`, D:L142453-142462) -- whatever play is on it: the death clip once dead, the turret anim set's pose once
 * mounted. Before the command-clocked root (b16d48870a) the page's camera stood on its drawn body's root (`../src/play`
 * `setPosedRoot`), which plays both; the command-clocked root is stepped only for a living body's commands and on the
 * mover's own snapshot, which carries neither the death clip nor the turret's pose.
 *
 * The model: the page's real `WalkMode` on a flat floor; `play.ts`' own feed beside it (an `Animator` stepped a drawn
 * frame on `walk.snapshot()`, its root handed to `setPosedRoot`, as `Play.frame` does), on the fixture disc's clips --
 * the death clips (`DEATH_CLIPS`) and the turret's hold (`TURRET_HOLD_CLIP`) read out of `RUN/MOTION_P.ZAR` by the
 * repository's reader (`clipsFromPack`). Unit-test evidence only: no room, no browser. Skipped without the fixtures.
 */
const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const HAVE = !!(MP2 && PACK && READERC);

function flat(): GroundData {
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-400, 0, 400, 400, 0, 400, 400, 0, -400, -400, 0, -400]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 4, cellsZ: 4, originX: -400, originZ: -400 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  return packGround(params, [floor], owners);
}

describe.skipIf(!HAVE)(`CAMERA-ROOT: the page's camera stands on the body's posed root dead or mounted${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const seal = MP2 && READERC && PACK ? simSkeletonsFromBytes(MP2, READERC, PACK).seal[0] ?? null : null;
  const motion = seal?.motion ?? null;
  const extra = HAVE && PACK ? clipsFromPack(PACK, [...DEATH_CLIPS, TURRET_HOLD_CLIP, TURRET_MOUNT_CLIPS.rifle]) : [];
  const names = new Set([...(motion?.clips ?? [])].map((c) => c.name));
  const clips: MotionClip[] = [...(motion?.clips ?? []), ...extra.filter((c) => !names.has(c.name))];
  const play: PlayClips = { clips, table: motion?.table ? [...motion.table] : null };
  const make = (): CameraRoot => new CameraRoot(seal!.skeleton, clips, motion!.table);

  /** The page, its drawn feed beside it (`Play.frame`'s), on a flat floor at 60 drawn frames a second. */
  function page(): { walk: WalkMode; frame: () => { handed: number | null; camera: number }; cameraRoot: () => number | null } {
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
    fly.groundWish = () => ({ forward: 0, right: 0, boost: false });
    walk.setNetTap(() => undefined);
    const sk = seal!.skeleton, drawn = new Animator(new Skeleton(sk.model, sk.modelMatrix, sk.parts), clips, motion!.table, { random: () => 0 });
    let handed: number | null = null;
    return {
      walk,
      // One drawn frame: the walk's ticks (their camera on the root handed after the frame before), then the drawn pose's root handed.
      frame: () => {
        const before = handed;
        walk.frame(1 / 60);
        // `Play.frame`'s snapshot: the walk's, else -- the view off the body (a teammate's) -- the own corpse's.
        const snap = walk.snapshot() ?? walk.corpseSnapshot();
        if (snap) { drawn.step(1 / 60, snap); handed = drawn.rootY(); } else handed = null;
        walk.setPosedRoot(handed);
        return { handed: before, camera: walk.cameraState()?.rootY ?? NaN };
      },
      cameraRoot: () => (walk as unknown as { cameraRoot: CameraRoot | null }).cameraRoot?.rootY() ?? null,
    };
  }

  it('the fixture pack holds the death clips and the turret\'s hold the test draws', () => {
    for (const n of [...DEATH_CLIPS, TURRET_HOLD_CLIP]) expect(clips.map((c) => c.name), n).toContain(n);
  });

  it('a dead body\'s camera rides its drawn death clip down to the floor, and stands on the command-clocked root again after the respawn', () => {
    const p = page();
    for (let f = 0; f < 60; f++) p.frame();                     // a second standing still: the living camera
    const living = p.frame();
    expect(living.camera).toBeCloseTo(p.cameraRoot()!, 9);      // alive: the command-clocked root (CAMERA_ROOT_CLOCK_READING)
    const standing = living.camera;
    // The death: as `./netPage` lays it -- the walk dead, its death clip in place of the mover's play, timed from the death.
    const clip = deathClip('bullet', PART.BODY, 'stand', () => 0)!;
    expect(clip).not.toBeNull();
    let t = 0;
    p.walk.setDead(true);
    p.walk.setDeathPose(() => deathPose(clip, t, play));
    let lowest = Infinity, compared = 0, worst = 0;
    for (let f = 0; f < 180; f++) {
      t += 1 / 60;
      const r = p.frame();
      if (r.handed === null) continue;
      worst = Math.max(worst, Math.abs(r.camera - r.handed));
      lowest = Math.min(lowest, r.camera);
      compared++;
    }
    console.log(`  Tests (camera-root death) ${clip}: standing ${standing.toFixed(3)}, the camera's lowest root through the death ${lowest.toFixed(3)}; ${compared} frames off the drawn body's root by ${worst.toExponential(2)} at most`);
    expect(compared).toBeGreaterThan(100);
    expect(worst).toBeLessThan(1e-9);                           // the camera on the drawn body's root (b16d48870a's)
    expect(lowest).toBeLessThan(standing - 3);                  // and that root goes down with the body
    // The respawn: alive again, a new life's command-clocked root (`respawn`).
    p.walk.setDead(false);
    p.walk.setDeathPose(null);
    expect(p.walk.respawn([5, 0, 6], 0)).toBe(true);
    let after = 0;
    for (let f = 0; f < 60; f++) { const r = p.frame(); expect(r.camera).toBeCloseTo(p.cameraRoot()!, 9); after++; }
    expect(after).toBe(60);
    p.walk.unbindKey();
  });

  it('a mounted body\'s camera stands on its drawn turret pose, as at b16d48870a, and on the command-clocked root once off', () => {
    const p = page();
    for (let f = 0; f < 30; f++) p.frame();
    let mounted = true;
    const pose: TraversalPose = { clip: TURRET_HOLD_CLIP, frame: 0, loop: false, rootY: null };
    p.walk.setMountPose(() => (mounted ? pose : null));
    let compared = 0, worst = 0, apart = 0;
    for (let f = 0; f < 90; f++) {
      const r = p.frame();
      if (r.handed === null) continue;
      worst = Math.max(worst, Math.abs(r.camera - r.handed));
      apart = Math.max(apart, Math.abs(r.handed - p.cameraRoot()!));
      compared++;
    }
    console.log(`  Tests (camera-root mount) ${TURRET_HOLD_CLIP}: the drawn turret pose's root against the command-clocked one ${apart.toFixed(3)} u apart at most; the camera off the drawn root by ${worst.toExponential(2)}`);
    expect(compared).toBeGreaterThan(80);
    expect(worst).toBeLessThan(1e-9);
    mounted = false;
    for (let f = 0; f < 3; f++) p.frame();                      // the drawn root handed before the release is read once
    for (let f = 0; f < 30; f++) { const r = p.frame(); expect(r.camera).toBeCloseTo(p.cameraRoot()!, 9); }
    p.walk.unbindKey();
  });

  /** A standing body killed by a chest round, its death clip laid as `./netPage` lays it, timed from the death; `t` its clock. */
  function die(p: ReturnType<typeof page>): { tick: () => void } {
    const clip = deathClip('bullet', PART.BODY, 'stand', () => 0)!;
    let t = 0;
    p.walk.setDead(true);
    p.walk.setDeathPose(() => deathPose(clip, t, play));
    return { tick: () => { t += 1 / 60; } };
  }

  it('a refused respawn (`NetClient.spawned`: `setDead(false, { keepDeath: true })`, the death pose still laid) keeps the camera on the drawn body until the own spawn, then on the new life\'s root', () => {
    const p = page();
    for (let f = 0; f < 30; f++) p.frame();
    const d = die(p);
    for (let f = 0; f < 120; f++) { d.tick(); p.frame(); }
    // The spawn heard, the walk's respawn refused: alive to the walk, no new life's root, the death pose laid till `ownSpawn`.
    p.walk.setDead(false, { keepDeath: true });
    let worst = 0, step = 0, last = NaN, compared = 0;
    for (let f = 0; f < 60; f++) {
      d.tick();
      const r = p.frame();
      if (r.handed === null) continue;
      worst = Math.max(worst, Math.abs(r.camera - r.handed));
      if (!Number.isNaN(last)) step = Math.max(step, Math.abs(r.camera - last));
      last = r.camera; compared++;
    }
    console.log(`  Tests (camera-root held respawn) ${compared} frames held: the camera off the drawn body by ${worst.toExponential(2)} at most, its largest step ${step.toFixed(3)} u`);
    expect(compared).toBe(60);
    expect(worst).toBeLessThan(1e-9);
    // `ownSpawn`: the death pose cleared and the walk's respawn holding -- the new life's command-clocked root.
    p.walk.setDeathPose(null);
    expect(p.walk.respawn([5, 0, 6], 0)).toBe(true);
    for (let f = 0; f < 30; f++) { const r = p.frame(); expect(r.camera).toBeCloseTo(p.cameraRoot()!, 9); }
    p.walk.unbindKey();
  });

  it('a death while mounted rides the death clip (the death pose over the turret\'s)', () => {
    const p = page();
    for (let f = 0; f < 30; f++) p.frame();
    const hold: TraversalPose = { clip: TURRET_HOLD_CLIP, frame: 0, loop: false, rootY: null };
    p.walk.setMountPose(() => hold);                            // the room releases first; the page may still hold the pose a frame
    for (let f = 0; f < 30; f++) p.frame();
    const d = die(p);
    let worst = 0, lowest = Infinity, compared = 0;
    for (let f = 0; f < 120; f++) {
      d.tick();
      const r = p.frame();
      if (r.handed === null) continue;
      worst = Math.max(worst, Math.abs(r.camera - r.handed));
      lowest = Math.min(lowest, r.camera); compared++;
    }
    console.log(`  Tests (camera-root mounted death) the camera's lowest root ${lowest.toFixed(3)}; off the drawn body by ${worst.toExponential(2)} at most`);
    expect(worst).toBeLessThan(1e-9);
    expect(lowest).toBeLessThan(5);
    p.walk.unbindKey();
  });

  it('back on the own body from a teammate\'s view (`resumeBody`), the camera stands on the corpse\'s drawn root', () => {
    const p = page();
    for (let f = 0; f < 30; f++) p.frame();
    const d = die(p);
    for (let f = 0; f < 60; f++) { d.tick(); p.frame(); }
    p.walk.setMode('fly');                                       // a teammate's view (`./netPage` `leaveSelf`): the corpse drawn on
    let corpse: number | null = null;
    for (let f = 0; f < 60; f++) { d.tick(); p.frame(); }
    for (let f = 0; f < 2; f++) { d.tick(); corpse = p.frame().handed; }
    expect(corpse).not.toBeNull();
    expect(p.walk.resumeBody()).toBe(true);
    // The first frame back (`leave` dropped the placed camera; the frame's `follow` lays it again): on the corpse's root.
    d.tick();
    const r = p.frame();
    console.log(`  Tests (camera-root teammate view) back on the own body: the camera ${r.camera.toFixed(3)}, the corpse's drawn root ${r.handed!.toFixed(3)}`);
    expect(r.handed).not.toBeNull();
    expect(r.camera).toBeCloseTo(r.handed!, 9);
    expect(r.camera).toBeLessThan(5);
    p.walk.unbindKey();
  });

  it('the turret\'s release: the reversed mount clip played to its end, then the camera\'s step on the frame the pose goes off (measured, not judged)', () => {
    const p = page();
    for (let f = 0; f < 30; f++) p.frame();
    const clip = clips.find((c) => c.name === TURRET_MOUNT_CLIPS.rifle)!;
    const playback = play.table?.find(([n]) => n === clip.name)?.[1].playback ?? clip.frameCount / 30;
    const seconds = oneShotSeconds(playback, clip.frameCount);
    let pose: TraversalPose | null = { clip: TURRET_HOLD_CLIP, frame: 0, loop: false, rootY: null };
    p.walk.setMountPose(() => pose);
    for (let f = 0; f < 60; f++) p.frame();
    // The release (`TurretPage.turretPose`'s `releases`): the mount clip reversed over its run, then none.
    let t = 0, worst = 0, releaseStep = 0, last = p.frame().camera, frames = 0, handBack = NaN;
    for (;;) {
      t += 1 / 60;
      pose = t >= seconds ? null : { clip: clip.name, frame: (1 - t / seconds) * (clip.frameCount - 1), loop: false, rootY: null };
      const r = p.frame();
      const step = Math.abs(r.camera - last); last = r.camera;
      if (pose === null) {
        handBack = step;
        // The frame the pose went off: its ticks read the command-clocked root (the drawn body's root handed after them).
        const living: number[] = [];
        let prev = last;
        for (let f = 0; f < 60; f++) { const q = p.frame(); living.push(Math.abs(q.camera - prev)); prev = q.camera; expect(q.camera).toBeCloseTo(p.cameraRoot()!, 9); }
        console.log(`  Tests (camera-root release) ${clip.name} reversed over ${seconds.toFixed(3)} s (${frames} frames): the camera off the drawn body by ${worst.toExponential(2)} at most through it, its largest step there ${releaseStep.toFixed(3)} u; the step on the frame the pose goes off ${step.toFixed(3)} u; the next second's largest step ${Math.max(...living).toFixed(3)} u`);
        break;
      }
      frames++;
      if (r.handed !== null && frames > 1) { worst = Math.max(worst, Math.abs(r.camera - r.handed)); releaseStep = Math.max(releaseStep, step); }
    }
    expect(frames).toBeGreaterThan(5);
    expect(worst).toBeLessThan(1e-9);
    // The stated known limit (an unpublished note; the release controller's word, 2026-12-20): the camera hands back
    // to the command-clocked root in one step, 0.617 u on the fixture disc's clips, not by the drawn animator's cross-fade
    // -- deferred until after the release. Held at 0.7 u (the limit and a little), so a larger step turns this red.
    expect(handBack).toBeLessThanOrEqual(0.7);
    p.walk.unbindKey();
  });
});
