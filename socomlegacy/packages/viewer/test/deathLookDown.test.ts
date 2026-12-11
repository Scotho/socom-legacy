// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { CameraEffects, publishCameraEffects } from '../src/cameraEffects';
import { CAM_BACK, CAM_MARGIN } from '../src/cameraRig';
import {
  DEATH_LOOK_DOWN_ADAPTATION, DEATH_LOOK_DOWN_PAN_S_ADAPTATION, deathEye, lockDeathCamera, newDeathCamera, startLookDown,
  takeDeathControl, unlockDeathCamera, type DeathCamera,
} from '../src/deathCamera';
import { FULL_AXIS, MAX_YAW_RATE, type LookState } from '../src/look';
import { packGround, PRONE_ROOT, type GroundData } from '../src/mover';
import { PlayerCamera } from '../src/playerCamera';
import { DEATH_TO_TEAMMATE_ADAPTATION } from '../src/spectatorView';
import { WalkMode } from '../src/walk';

/**
 * DEATHCAM-LOOK-DOWN (an intentional departure from the original, proposed for the owner's ruling; `./deathCamera`
 * DEATH_LOOK_DOWN_ADAPTATION): the page's own death in a classic room keeps the death camera still on the body (no
 * stick, no orbit) while the death animation plays, then pans up over the body to look straight down at it, and stays
 * there -- the view coming back from a teammate's lands there at once. The original orbits the body, by itself and
 * then by the stick (`FUN_00297a30` D:L141143-141221, `FUN_002980d0` D:L141595-141627).
 */

const FEET = [40, 5, -20] as const, YAW = 30, ROOT = 3, DT = 1 / 30;
/** The look-down's centre: the body lying at its feet, at the prone stance's root height (`./mover` PRONE_ROOT). */
const CENTER = [FEET[0], FEET[1] + PRONE_ROOT, FEET[2]] as const;
const sub = (a: readonly number[], b: readonly number[]): number[] => a.map((x, i) => x - b[i]!);
const len = (v: readonly number[]): number => Math.hypot(...v);
const flat = (v: readonly number[]): number => Math.hypot(v[0]!, v[2]!);

/** A third-person camera on a dead body, its death camera locked as the page's own classic death has it. */
/** `tick(n, root, feet)`: n game ticks, the body's posed root height by tick (a number, or one per tick) and its feet. */
function deadCam(locked = true): { cam: PlayerCamera; death: DeathCamera; tick: (n?: number, root?: number | ((i: number) => number), feet?: readonly number[]) => void } {
  const cam = new PlayerCamera(null);
  const death = newDeathCamera();
  if (locked) lockDeathCamera(death);
  cam.death = death;
  const tick = (n = 1, root: number | ((i: number) => number) = ROOT, feet: readonly number[] = FEET): void => {
    for (let i = 0; i < n; i++) cam.tick(feet, YAW, 0, typeof root === 'number' ? root : root(i), DT, true);
  };
  return { cam, death, tick };
}

describe('DEATHCAM-LOOK-DOWN: the switches', () => {
  it('the look-down is on beside OT.R183\'s move to a teammate (the two are separate switches)', () => {
    expect(DEATH_LOOK_DOWN_ADAPTATION).toBe(true);
    expect(DEATH_TO_TEAMMATE_ADAPTATION).toBe(true);
    expect(DEATH_LOOK_DOWN_PAN_S_ADAPTATION).toBe(1);
  });
});

describe('DEATHCAM-LOOK-DOWN: a locked death camera', () => {
  it('the stick never takes it: no state 7, no turn, no tilt past the clamp', () => {
    const d = newDeathCamera();
    lockDeathCamera(d);
    for (let i = 0; i < 60; i++) deathEye(d, [0, 10, 28], FEET, YAW, DT, { turn: 1, tilt: 1 });
    expect(d.manual).toBe(false);
    expect(d.yaw).toBe(0);
    expect(d.tilt).toBe(-0.2);                                    // the dead clamp's top, as with no stick
  });

  it('a cycle back to the own body (`takeDeathControl`) leaves it locked, the killer still dropped', () => {
    const d = newDeathCamera(() => [0, 0, 0]);
    lockDeathCamera(d);
    takeDeathControl(d);
    expect(d.manual).toBe(false);
    expect(d.killer).toBeNull();
  });

  it('an unlocked camera is unchanged: the stick takes it (state 7, OT.R116)', () => {
    const d = newDeathCamera();
    deathEye(d, [0, 10, 28], FEET, YAW, DT, { turn: 1, tilt: 0 });
    expect(d.manual).toBe(true);
  });

  it('before the look-down the view is the death camera the page already draws', () => {
    const a = deadCam(true), b = deadCam(false);
    a.cam.deathStick = { turn: 1, tilt: 1 };                    // locked: ignored
    a.tick(45); b.tick(45);
    a.cam.view(1).eye.forEach((x, k) => expect(x).toBeCloseTo(b.cam.view(1).eye[k]!, 9));
    a.cam.view(1).target.forEach((x, k) => expect(x).toBeCloseTo(b.cam.view(1).target[k]!, 9));
  });
});

describe('DEATHCAM-LOOK-DOWN: the pan to straight down', () => {
  it('pans from the death camera up over the body to look straight down from CAM_BACK above it, in DEATH_LOOK_DOWN_PAN_S_ADAPTATION', () => {
    const { cam, death, tick } = deadCam();
    tick(30);
    const e0 = cam.view(1).eye, r0 = len(sub(e0, CENTER));
    const side0 = sub(e0, CENTER);
    startLookDown(death);
    expect(death.down).toBe(0);
    const steps = Math.round(DEATH_LOOK_DOWN_PAN_S_ADAPTATION / DT);
    let lastRise = (e0[1] - CENTER[1]) / r0;
    for (let i = 0; i < steps; i++) {
      tick();
      const e = cam.view(1).eye, rise = (e[1] - CENTER[1]) / len(sub(e, CENTER));
      expect(rise).toBeGreaterThanOrEqual(lastRise - 1e-12);    // the eye only climbs
      // Round the body, its distance going from the death camera's to CAM_BACK -- within the pass's stand-off
      // (CAM_MARGIN: the drawn eye stands that far back along the look, which turns as the pan goes).
      const r = len(sub(e, CENTER));
      expect(r).toBeGreaterThanOrEqual(Math.min(r0, CAM_BACK) - CAM_MARGIN);
      expect(r).toBeLessThanOrEqual(Math.max(r0, CAM_BACK) + CAM_MARGIN);
      if (i === Math.floor(steps / 2)) { expect(rise).toBeGreaterThan((e0[1] - CENTER[1]) / r0 + 0.1); expect(rise).toBeLessThan(0.99); }
      lastRise = rise;
    }
    const v = cam.view(1);
    expect(flat(sub(v.eye, CENTER))).toBeLessThan(r0 * 2e-3);    // over the body
    expect(Math.abs(v.eye[1] - CENTER[1] - CAM_BACK)).toBeLessThanOrEqual(CAM_MARGIN);
    const look = sub(v.target, v.eye), l = len(look);
    expect(look[1]! / l).toBeLessThan(-0.9999);                  // straight down
    // The screen's up stays the view's forward: the eye leans off the vertical toward the side it came from.
    const side = sub(v.eye, CENTER);
    expect(side[0]! * side0[0]! + side[2]! * side0[2]!).toBeGreaterThan(0);
  });

  it('stays there: more time and the stick move nothing', () => {
    const { cam, death, tick } = deadCam();
    tick(30);
    startLookDown(death);
    tick(Math.round(DEATH_LOOK_DOWN_PAN_S_ADAPTATION / DT));
    const held = cam.view(1);
    cam.deathStick = { turn: 1, tilt: -1 };
    tick(90);
    cam.view(1).eye.forEach((x, k) => expect(x).toBeCloseTo(held.eye[k]!, 9));
    cam.view(1).target.forEach((x, k) => expect(x).toBeCloseTo(held.target[k]!, 9));
    expect(death.manual).toBe(false);
  });

  it('once straight down, the body\'s posed height changing (an idle\'s bob, a pose swap on the cycle back) moves nothing', () => {
    const { cam, death, tick } = deadCam();
    tick(30);
    startLookDown(death);
    tick(Math.round(DEATH_LOOK_DOWN_PAN_S_ADAPTATION / DT));
    const held = cam.view(1);
    tick(90, (i) => [ROOT, 11.484, PRONE_ROOT, 5.504][i % 4]!);
    cam.view(1).eye.forEach((x, k) => expect(x).toBeCloseTo(held.eye[k]!, 9));
    cam.view(1).target.forEach((x, k) => expect(x).toBeCloseTo(held.target[k]!, 9));
  });

  it('during the pan, a bobbing height does not shake its path: it is taken once, on its first tick', () => {
    const a = deadCam(), b = deadCam();
    a.tick(30); b.tick(30);
    startLookDown(a.death); startLookDown(b.death);
    a.tick(); b.tick();
    for (let i = 0; i < Math.round(DEATH_LOOK_DOWN_PAN_S_ADAPTATION / DT); i++) {
      a.tick(); b.tick(1, i % 2 ? ROOT + 6 : ROOT - 1);
      b.cam.view(1).eye.forEach((x, k) => expect(x).toBeCloseTo(a.cam.view(1).eye[k]!, 9));
    }
  });

  it('the body moving (its feet) carries the view with it, unturned', () => {
    const { cam, death, tick } = deadCam();
    startLookDown(death, true);
    tick(3);
    const held = cam.view(1), moved = [FEET[0] + 10, FEET[1] - 2, FEET[2] + 4];
    tick(3, ROOT, moved);
    cam.view(1).eye.forEach((x, k) => expect(x).toBeCloseTo(held.eye[k]! + moved[k]! - FEET[k]!, 9));
  });

  it('made at once (`startLookDown(cam, true)`, the view off the body): the first tick is already straight down', () => {
    const { cam, death, tick } = deadCam();
    startLookDown(death, true);
    expect(death.down).toBe(DEATH_LOOK_DOWN_PAN_S_ADAPTATION);
    tick();
    const v = cam.view(1), look = sub(v.target, v.eye);
    expect(look[1]! / len(look)).toBeLessThan(-0.9999);
    expect(flat(sub(v.eye, CENTER))).toBeLessThan(0.1);
  });

  it('a second start mid-pan does not restart it; a start made at once finishes it', () => {
    const d = newDeathCamera();
    startLookDown(d);
    d.down = 0.4;
    startLookDown(d);
    expect(d.down).toBe(0.4);
    startLookDown(d, true);
    expect(d.down).toBe(DEATH_LOOK_DOWN_PAN_S_ADAPTATION);
    expect(d.locked).toBe(true);
  });
});

const floor = (minX: number, minZ: number, maxX: number, maxZ: number, y: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]),
});
const GROUND: GroundData = packGround(
  { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
  [floor(-200, -200, 200, 200, 0)],
  [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }],
);
const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};

/** A walk on a floor, spawned at (150, 0, 150) facing 20, with the look's state under the test's hand. */
function rig() {
  const fly = new FlyCamera(canvas());
  let look: Pick<LookState, 'turnRate' | 'axis'> = { turnRate: 0, axis: [0, 0] };
  const real = fly.lookState.bind(fly);
  fly.lookState = (): LookState => ({ ...real(), ...look });
  const mode = new WalkMode(fly, () => undefined);
  mode.setGround(GROUND, null);
  expect(mode.respawn([150, 0, 150], 20)).toBe(true);
  return {
    mode, fly,
    setLook: (l: Pick<LookState, 'turnRate' | 'axis'>) => { look = l; },
    death: (): DeathCamera | null => (mode as unknown as { player: { death: DeathCamera | null } | null }).player?.death ?? null,
  };
}

/** A `camera_effects` node turned by `k` rad about its local y: the map's sway at one instant (`camera_jiggle`, LATER 1246). */
function swayNode(k: number): CameraEffects {
  const node = new CameraEffects();
  node.rotate({ op: 'rotate', node: 1, flags: 1, xyz: [0, 0, 0] } as never);
  const leg = node.motion({ op: 'motion', motion: { node: 1, flags: 0x101, lifetime: 1, angular: { w: [0, k, 0], accel: [0, 0, 0] } } } as never);
  for (let i = 0; i < 60; i++) leg(1 / 60);
  return node;
}

describe('DEATHCAM-LOOK-DOWN: the picture does not spin', () => {
  afterEach(() => publishCameraEffects(null));

  // The developer, in a local room on Frostfire (2026-12-05): "its still spinning". The map's camera sway
  // (`camera_jiggle`: +-0.00045 rad, a 4 s loop) turns the look about the eye; a look along the world's up has no level
  // right, so that hair's turn swung the drawn picture round its own axis by tens of degrees. The view carries its own
  // up (`CameraView.up`), so the sway moves the picture by the sway's own size and no more.
  it('the map\'s camera sway turns the straight-down picture by no more than the sway itself', () => {
    const r = rig();
    r.mode.setDead(true);
    r.mode.deathLookDown(true);
    const shot = (k: number | null): { x: number; y: number; z: number; w: number } => {
      publishCameraEffects(k === null ? null : swayNode(k));
      for (let i = 0; i < 4; i++) r.mode.frame(1 / 60);
      const q = r.fly.camera.quaternion;
      return { x: q.x, y: q.y, z: q.z, w: q.w };
    };
    const angle = (a: ReturnType<typeof shot>, b: ReturnType<typeof shot>): number =>
      2 * Math.acos(Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w)));
    const still = shot(null), left = shot(4.5e-4), right = shot(-4.5e-4);
    expect(angle(still, left)).toBeLessThan(2e-3);
    expect(angle(still, right)).toBeLessThan(2e-3);
    expect(angle(left, right)).toBeLessThan(2e-3);
    // And it is looking down: the camera's forward (-z) is the world's down.
    const fwd = r.fly.camera.getWorldDirection(r.fly.camera.position.clone());
    expect(fwd.y).toBeLessThan(-0.9999);
  });

  it('the view carries its up: the world\'s before the pan, the death camera\'s level forward once straight down', () => {
    const { cam, death, tick } = deadCam();
    tick(30);
    expect(cam.view(1).up).toBeUndefined();
    const e0 = cam.view(1).eye;
    startLookDown(death);
    tick(Math.round(DEATH_LOOK_DOWN_PAN_S_ADAPTATION / DT));
    const up = cam.view(1).up!;
    expect(Math.abs(up[1])).toBeLessThan(1e-9);
    expect(len(up)).toBeCloseTo(1, 9);
    const back = sub(e0, CENTER), fl = flat(back);                 // the eye stood behind: forward is the other way
    expect(up[0]).toBeCloseTo(-back[0]! / fl, 6);
    expect(up[2]).toBeCloseTo(-back[2]! / fl, 6);
  });
});

describe('DEATHCAM-LOOK-DOWN through the walk (`WalkMode`)', () => {
  it('`lockDeathCamera`: a full stick while dead turns nothing', () => {
    const r = rig();
    r.mode.setDead(true);
    expect(r.mode.lockDeathCamera()).toBe(true);
    r.setLook({ turnRate: -MAX_YAW_RATE, axis: [FULL_AXIS, FULL_AXIS] });
    for (let i = 0; i < 30; i++) r.mode.frame(1 / 60);
    expect(r.death()!.manual).toBe(false);
    expect(r.death()!.yaw).toBe(0);
  });

  it('`deathLookDown` on the own body starts the pan, which runs with the frames', () => {
    const r = rig();
    r.mode.setDead(true);
    r.mode.lockDeathCamera();
    expect(r.mode.deathLookDown()).toBe(true);
    expect(r.death()!.down).toBe(0);
    for (let i = 0; i < 30; i++) r.mode.frame(1 / 60);
    expect(r.death()!.down).toBeGreaterThan(0);
  });

  it('`deathLookDown` with the view on a teammate makes it at once; the cycle back lands straight down, still locked', () => {
    const r = rig();
    r.mode.setDead(true);
    r.mode.lockDeathCamera();
    r.mode.setMode('fly');                                          // the page's `leaveSelf`: a teammate's view
    expect(r.mode.deathLookDown()).toBe(true);
    expect(r.death()!.down).toBe(DEATH_LOOK_DOWN_PAN_S_ADAPTATION);
    expect(r.mode.resumeBody()).toBe(true);                         // the page's `returnSelf`
    expect(r.death()!.manual).toBe(false);
    expect(r.death()!.down).toBe(DEATH_LOOK_DOWN_PAN_S_ADAPTATION);
  });

  it('`deathLookDown(true)` (a ghost\'s seat) makes it at once on the own body too', () => {
    const r = rig();
    r.mode.setDead(true);
    expect(r.mode.deathLookDown(true)).toBe(true);
    expect(r.death()!.down).toBe(DEATH_LOOK_DOWN_PAN_S_ADAPTATION);
    expect(r.death()!.locked).toBe(true);
  });

  it('a cycle away mid-pan and back finishes it at once', () => {
    const r = rig();
    r.mode.setDead(true);
    r.mode.lockDeathCamera();
    r.mode.deathLookDown();
    for (let i = 0; i < 10; i++) r.mode.frame(1 / 60);
    expect(r.death()!.down).toBeLessThan(DEATH_LOOK_DOWN_PAN_S_ADAPTATION);
    r.mode.setMode('fly');
    r.mode.resumeBody();
    expect(r.death()!.down).toBe(DEATH_LOOK_DOWN_PAN_S_ADAPTATION);
  });

  it('alive (no death camera): neither does anything', () => {
    const r = rig();
    expect(r.mode.lockDeathCamera()).toBe(false);
    expect(r.mode.deathLookDown()).toBe(false);
  });

  it('a new death after a respawn is a fresh, unlocked camera', () => {
    const r = rig();
    r.mode.setDead(true);
    r.mode.lockDeathCamera();
    r.mode.deathLookDown();
    r.mode.setDead(false);
    expect(r.mode.respawn([150, 0, 150], 90)).toBe(true);
    r.mode.setDead(true);
    expect(r.death()!.locked ?? false).toBe(false);
    expect(r.death()!.down ?? null).toBeNull();
  });
});

/**
 * LAST-DEATH-CAMERA (the owner, 2026-12-09, in the main controller's seat; amends OT.R202): the death that is its side's
 * last and so ends the round is not forced straight down -- the page releases the lock it set at the kill, before the
 * look-down falls due (`unlockDeathCamera`). The original's network death camera never forces a look and reads no round
 * state (`FUN_00297410` D:L140893-140954, `FUN_002980d0` D:L141342-141387; the round's end online writes no camera,
 * `FUN_002a9b30` D:L150613-150668): released, the camera is the one OT.R116 / OT.R183 left, the stick free (state 7).
 */
describe('LAST-DEATH-CAMERA: the lock released before the look-down', () => {
  it('a released camera is taken by the stick again (state 7, OT.R116)', () => {
    const d = newDeathCamera();
    lockDeathCamera(d);
    expect(unlockDeathCamera(d)).toBe(true);
    expect(d.locked).toBe(false);
    deathEye(d, [0, 10, 28], FEET, YAW, DT, { turn: 1, tilt: 0 });
    expect(d.manual).toBe(true);
  });

  it('a released camera draws the view of a camera never locked', () => {
    const a = deadCam(true), b = deadCam(false);
    unlockDeathCamera(a.death);
    a.tick(45); b.tick(45);
    a.cam.view(1).eye.forEach((x, k) => expect(x).toBeCloseTo(b.cam.view(1).eye[k]!, 9));
    a.cam.view(1).target.forEach((x, k) => expect(x).toBeCloseTo(b.cam.view(1).target[k]!, 9));
    expect(a.cam.view(1).up).toBeUndefined();
  });

  it('once the look-down has begun it is not released: no jump back off the pan', () => {
    const d = newDeathCamera();
    startLookDown(d);
    expect(unlockDeathCamera(d)).toBe(false);
    expect(d.locked).toBe(true);
    expect(d.down).toBe(0);
  });

  it('through the walk: released while dead, the full stick turns the camera again; alive, nothing', () => {
    const r = rig();
    expect(r.mode.unlockDeathCamera()).toBe(false);
    r.mode.setDead(true);
    r.mode.lockDeathCamera();
    expect(r.mode.unlockDeathCamera()).toBe(true);
    r.setLook({ turnRate: -MAX_YAW_RATE, axis: [FULL_AXIS, FULL_AXIS] });
    for (let i = 0; i < 30; i++) r.mode.frame(1 / 60);
    expect(r.death()!.manual).toBe(true);
    expect(r.death()!.yaw).not.toBe(0);
    expect(r.death()!.down ?? null).toBeNull();
  });
});
