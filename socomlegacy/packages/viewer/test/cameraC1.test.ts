// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Mesh, Scene, type Vector2 } from 'three';
import type { Rgba } from '@s2u/gs';
import { buildGrid, GAME_FRAME_DT, segmentHit, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture } from '../../archive/test/fixtures';
import { FALL_POSE_ROOT_READING, groundGrid, RUNNING_JUMP_ROOT } from '../src/mover';
import { simMapFromBytes } from '../src/simMap';
import { FlyCamera } from '../src/camera';
import { lockDeathCamera, newDeathCamera, startLookDown } from '../src/deathCamera';
import { Hud } from '../src/hud';
import { PlayerLoadout } from '../src/loadout';
import { mountFirearm } from '../src/matchFirearm';
import { PRONE_ROOT, STANCE } from '../src/mover';
import { Play } from '../src/play';
import { canSeeMask } from '../src/cameraRig';
import * as playerCamera from '../src/playerCamera';
import {
  cameraPass, GAME_ASPECT, INIT_AIM_PITCH, isPeekCameraSurface, localCamera, newPassState, PlayerCamera, toWorld,
  type CameraView, type Vec3,
} from '../src/playerCamera';
import { RemotePlayers } from '../src/remotePlayers';
import { hudAim, PIP_RENDER_ORDER, type Reticle } from '../src/reticle';
import { packGround, WalkMode } from '../src/walk';

/**
 * CAMERA C1 (LATER 2248; OT.R212 (13), the owner's ruling of 2026-12-07 that the original's camera returns whole; H519
 * decided 2026-12-13 "fixed through C1"): at a wall the DRAWN camera is the game's eye. The original has one camera: the
 * pass `FUN_0029bf70` (D:L143197-143658) places the eye, `FUN_0029bc90` (D:L143105-143140) looks from it at the target,
 * the picture is drawn from that node (CAM-SEETHROUGH-r0004, a capture, unreviewed: the camera's +0xd8 equals the drawn
 * node's position in all 1663 rows), and the reticle is the frame's centre plus the kit's offsets and the knock
 * (`FUN_00216770` D:L70421-70424). The port moved the drawn camera off walls by H309's ruling (the near clearance, the
 * body-side pull-backs, the peek's drawn target pulled back: research 90 s10, research 382 s1), which put the picture's
 * centre off the aim line and the reticle off the frame's centre (RETICLE_DISPLACED_CAMERA_AIM_ADAPTATION's displaced
 * branch). C1 removes those three; the head view's near plane (`HEAD_VIEW_NEAR_ADAPTATION`, the projection only) stays.
 * The jump's overhead cap (`JUMP_OVERHEAD_CAMERA_ADAPTATION`, 2026-11-22) stayed with C1 and was removed on the owner's
 * answer of 2026-12-15 (research 90 §10.3; B-20, below).
 *
 * (i) at a wall, standing, crouched and prone and in a held peek, the drawn eye and target ARE the pass's, `slid` false;
 * (ii) the reticle is then the exact centre path (the page's real per-frame path: `WalkMode`, `matchFirearm`'s
 * `aimReticle`, the `Reticle`'s render), never the displaced projection; (iii) the pass itself is unchanged (its eye is
 * `cameraPass`'s own), and the jump's cap still moves the drawn camera under a roof. Synthetic faces, not a disc mesh.
 */

function quad(points: number[], ditype: number, path: string): WorldPoly {
  return { modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(points) };
}
/** The same face wound the other way (LATER 1057: the pass counts a hull face only entered from its front). */
const rewound = (p: WorldPoly): WorldPoly => {
  const q = p.points, out: number[] = [];
  for (let i = q.length / 3 - 1; i >= 0; i--) out.push(q[i * 3]!, q[i * 3 + 1]!, q[i * 3 + 2]!);
  return { ...p, points: Float32Array.from(out) };
};
const floor = quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 3, 'worldmodel/floor');
/** A vertical wall across z at `x`, z0..z1, y 0..top (faces -x as wound here). */
const wallX = (x: number, z0: number, z1: number, top = 60): WorldPoly => quad([x, 0, z0, x, 0, z1, x, top, z1, x, top, z0], 2, 'worldmodel/wallx');
/** A vertical wall across x at `z`, x0..x1, y 0..60 (faces +z as wound here). */
const wallZ = (z: number, x0: number, x1: number): WorldPoly => quad([x0, 0, z, x1, 0, z, x1, 60, z, x0, 60, z], 2, 'worldmodel/wallz');
/** A ceiling at `y` over z0..z1, wound facing down (`playerCamera.test.ts`'s). */
const ceiling = (y: number, z0: number, z1: number): WorldPoly => quad([-50, y, z0, 50, y, z0, 50, y, z1, -50, y, z1], 3, 'worldmodel/ceiling');
/** A post 4.7 wide and 1.3 thick (a Crossroads arcade jamb's size), its faces facing out (`cameraThinPost.test.ts`). */
function post(): WorldPoly[] {
  const x0 = 0, x1 = 4.7, z0 = 0, z1 = 1.3, y0 = 0, y1 = 80;
  const f = (pts: number[], name: string) => rewound(quad(pts, 2, name));
  return [
    f([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0], 'post-z0'),
    f([x0, y0, z1, x0, y1, z1, x1, y1, z1, x1, y0, z1], 'post-z1'),
    f([x0, y0, z0, x0, y1, z0, x0, y1, z1, x0, y0, z1], 'post-x0'),
    f([x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0], 'post-x1'),
  ];
}
function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

const STAND = STANCE.stand.rootY, CROUCH = STANCE.crouch.rootY, PRONE = STANCE.prone.rootY;
const ROOTS = { stand: STAND, crouch: CROUCH, prone: PRONE } as const;

/** The poses where the drawn guards C1 removes moved the drawn camera off the pass's (each was displaced before C1). */
interface Pose { label: string; polys: WorldPoly[]; feet: Vec3; yaw: number; pitch: number; peek?: number }
const POSES: Pose[] = [
  // a wall along the boom 0.5 beside the eye (the pass's four 0.75 feelers leave a near corner in it: research 90 s10)
  { label: 'a wall along the boom beside the eye', polys: [floor, wallX(0.5, 8, 60)], feet: [0, 0, 0], yaw: 0, pitch: 0 },
  // a ceiling over the eye (the pass stops 0.75 short of it; the near rectangle's top corners were in it)
  { label: 'a ceiling over the eye', polys: [floor, ceiling(22, 20, 40)], feet: [0, 0, 0], yaw: 0, pitch: 0 },
  // a thin post beside the boom (cameraThinPost's first case)
  { label: 'a thin post beside the boom', polys: [floor, ...post()], feet: [-2, 0, -3.6], yaw: 60, pitch: INIT_AIM_PITCH },
  // a corner the boom swings up to (cameraThinPost's second case)
  {
    label: 'a corner the boom swings up to',
    polys: [floor, rewound(quad([0, 0, 0, 0, 80, 0, 0, 80, 40, 0, 0, 40], 2, 'wall-x')), rewound(quad([0, 0, 0, 40, 0, 0, 40, 80, 0, 0, 80, 0], 2, 'wall-z'))],
    feet: [-3.6, 0, -3.6], yaw: 15, pitch: INIT_AIM_PITCH,
  },
  // a wall across the boom facing the body, which the one-sided pass passes from behind (the body-side pull-back held the
  // drawn eye in on the body's side; the pass's eye is behind it, as the original's front-only pass leaves it: LATER 1057)
  { label: 'a wall across the boom the pass passes from behind', polys: [floor, quad([-40, 0, 10, 40, 0, 10, 40, 60, 10, -40, 60, 10], 2, 'away')], feet: [0, 0, 0], yaw: 0, pitch: 0 },
  // a steep downward look 5.4 off a wall ahead (the original's rest 5.39), the target beyond it (research 382 s1)
  { label: 'a steep downward look at a wall ahead', polys: [floor, wallZ(0, -80, 80)], feet: [0, 0, 5.4], yaw: 0, pitch: -70 },
  // a held peek right and left beside a wall (the peek's drawn target pulled back and the near clearance)
  { label: 'a held right peek beside a wall', polys: [floor, wallX(1, -40, 80)], feet: [0, 0, 0], yaw: 0, pitch: 0, peek: 1 },
  { label: 'a held left peek beside a wall', polys: [floor, rewound(wallX(-1, -40, 80))], feet: [0, 0, 0], yaw: 0, pitch: 0, peek: -1 },
  // a full right peek whose target is inside a post (cameraThinPost's third case)
  { label: 'a full right peek with its target in a post', polys: [floor, ...post()], feet: [-3.6, 0, -3.6], yaw: 300, pitch: INIT_AIM_PITCH, peek: 1 },
];

function settled(p: Pose, root: number, aspect: number): PlayerCamera {
  const cam = new PlayerCamera(world(p.polys));
  cam.peek = p.peek ?? 0;
  cam.nearAspect = aspect;
  for (let i = 0; i < 8; i++) cam.tick(p.feet, p.yaw, p.pitch, root);
  return cam;
}

/** The drawn camera is the game's: the eye and the look target are the pass's own, and the view says it is not displaced. */
function expectGame(v: CameraView, label: string): void {
  expect(v.eye, `${label}: the drawn eye is the pass's`).toEqual(v.aim.eye);
  expect(v.target, `${label}: the drawn target is the pass's`).toEqual(v.aim.target);
  expect(v.slid === true, `${label}: not displaced`).toBe(false);
}

describe('CAMERA C1 (i): at a wall the drawn camera is the game\'s eye (LATER 2248, OT.R212 (13))', () => {
  for (const p of POSES) {
    it(`${p.label}: standing, crouched and prone, at the game's frame, 16:9 and 21:9, the drawn eye and target are the pass's`, () => {
      for (const [stance, root] of Object.entries(ROOTS)) {
        if (p.peek && stance === 'prone') continue;                       // no peek prone (the original's: research 86)
        const pitch = stance === 'prone' ? Math.max(-20, Math.min(25, p.pitch)) : p.pitch;
        for (const aspect of [GAME_ASPECT, 16 / 9, 21 / 9]) {
          const cam = settled({ ...p, pitch }, root, aspect);
          for (const alpha of [0, 0.5, 1]) expectGame(cam.view(alpha), `${stance} aspect ${aspect.toFixed(3)} alpha ${alpha}`);
        }
      }
    });
  }

  it('walking up beside a wall and turning into it, every tick and every part-tick: the drawn camera is the pass\'s', () => {
    const cam = new PlayerCamera(world([floor, wallX(0.5, -40, 80)]));
    cam.nearAspect = 16 / 9;
    for (let x = -8; x <= 0; x += 0.25) {
      cam.tick([x, 0, 0], 20 * (x + 8) / 8, 0, STAND);
      for (const alpha of [0.25, 0.75, 1]) expectGame(cam.view(alpha), `feet x ${x} alpha ${alpha}`);
    }
  });

  it('a held peek turned into the wall, every tick: the drawn camera is the pass\'s', () => {
    for (const peek of [1, -1] as const) {
      const cam = new PlayerCamera(world([floor, wallX(1, -40, 80), rewound(wallX(-1, -40, 80))]));
      cam.peek = peek;
      for (const yaw of [180, 135, 90, 45, 15, 0, 345, 330]) {
        cam.tick([0, 0, 0], yaw, INIT_AIM_PITCH, STAND);
        expectGame(cam.view(1), `peek ${peek} yaw ${yaw}`);
      }
    }
  });

  it('the drawn camera no longer depends on the window\'s aspect: the game\'s frame, 4:3, 16:9, 21:9 and 32:9 draw one camera', () => {
    for (const p of POSES) {
      const at = (aspect: number): CameraView => settled(p, STAND, aspect).view(1);
      const game = at(GAME_ASPECT);
      for (const aspect of [4 / 3, 16 / 9, 21 / 9, 32 / 9]) {
        expect(at(aspect).eye, `${p.label} aspect ${aspect}`).toEqual(game.eye);
        expect(at(aspect).target, `${p.label} aspect ${aspect}`).toEqual(game.target);
      }
    }
  });

  it('the near clearance is gone from the module: no NEAR_CLEARANCE_ADAPTATION, and since 2026-12-15 no jump cap (the head view\'s near plane stays)', () => {
    expect('NEAR_CLEARANCE_ADAPTATION' in playerCamera).toBe(false);
    expect('JUMP_OVERHEAD_CAMERA_ADAPTATION' in playerCamera).toBe(false);
    expect(playerCamera.HEAD_VIEW_NEAR_ADAPTATION).toBe('the head view, the projection near plane only');
  });
});

describe('CAMERA C1 (iii): the pass is unchanged, and in a jump the drawn camera is the pass\'s too (the cap removed)', () => {
  it('at every pose the game\'s eye is FUN_0029bf70\'s own (cameraPass from the same target and goal, one tick)', () => {
    for (const p of POSES) {
      for (const root of [STAND, CROUCH]) {
        const grid = world(p.polys);
        const cam = new PlayerCamera(grid);
        cam.peek = p.peek ?? 0;
        cam.tick(p.feet, p.yaw, p.pitch, root);
        const v = cam.view(1);
        // the target and the goal eye as `PlayerCamera.tick` builds them (no lead probe at these pitches but the steep one,
        // whose target the camera's own aim carries: the pass is checked from that target)
        const local = localCamera(root, p.pitch, p.peek ?? 0);
        if (local.probe) continue;                                       // the lead probe moves the goal: checked elsewhere
        const eyeL: Vec3 = [local.target[0] + local.back[0] * local.dist, local.target[1] + local.back[1] * local.dist, local.target[2] + local.back[2] * local.dist];
        const eye0 = toWorld(p.feet, p.yaw, eyeL);
        const accept = p.peek ? isPeekCameraSurface : undefined;
        const passed = cameraPass(grid, v.aim.target, eye0, newPassState(), 1 / 60, accept, canSeeMask(0xffffffff));
        for (let k = 0; k < 3; k++) expect(v.aim.eye[k], `${p.label} root ${root} axis ${k}`).toBeCloseTo(passed[k]!, 9);
      }
    }
  });

  it('a jump under a roof: the drawn camera is the pass\'s, the look point over the roof as B-20\'s (was: the cap lowered it)', () => {
    const roof = quad([-200, 24, 200, 200, 24, 200, 200, 24, -200, -200, 24, -200], 3, 'worldmodel/roof');
    const cam = new PlayerCamera(world([floor, roof]));
    for (let i = 0; i < 4; i++) cam.tick([0, 0, 0], 0, 0, 15.08, undefined, true);    // the standing jump's posed root
    const v = cam.view(1);
    expectGame(v, 'in the jump');
    expect(v.target[1]).toBeGreaterThan(24);
    for (let i = 0; i < 4; i++) cam.tick([0, 0, 0], 0, 0, STAND, undefined, true);
    expectGame(cam.view(1), 'landed');
  });
});

// (ii): the page's real per-frame path (`reticleAimAtRest.test.ts`'s harness).
const ink = (w: number, h = w): Rgba => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) });
const HD = { width: 1920, height: 1080 }, PS2 = { width: 640, height: 448 };
const PIP_AT: [number, number] = [40, 30];
interface Rig { fly: FlyCamera; walk: WalkMode; reticle: Reticle; aimReticle: (dt: number) => void }

function rig(polys: WorldPoly[], stance?: 'crouch' | 'prone'): Rig {
  const ground = packGround(
    { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    polys, polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })),
  );
  const fly = new FlyCamera(document.createElement('canvas'));
  const walk = new WalkMode(fly);
  const firearm = mountFirearm({
    scene: new Scene(), fly, walk, play: new Play(), remote: new RemotePlayers(new Scene()), hud: new Hud(), loadouts: new PlayerLoadout(),
    view: () => null, map: () => null, body: () => null, net: () => null, blocked: () => false, refreshFog: () => {},
  });
  walk.setGround(ground, [0, 0, 0]);
  fly.setPose({ x: 0, y: 15.4, z: 0, yaw: 0, pitch: 0 });
  expect(walk.setMode('walk')).toBe(true);
  walk.setCamera({ x: 0, y: 15.4, z: 0, yaw: 0, pitch: 0 });
  if (stance) expect(walk.setStance(stance)).toBe(true);
  firearm.reticle.setBitmaps({ fixed: ink(65), floating: ink(32), accuracy: ink(16), sets: {} });
  firearm.reticle.setVisible(true);
  return { fly, walk, reticle: firearm.reticle, aimReticle: firearm.aimReticle };
}

function drawnMarks(reticle: Reticle, frame: typeof HD): { ring: [number, number]; pip: [number, number] } {
  let scene: Scene | null = null;
  reticle.render({ autoClear: true, getDrawingBufferSize: (v: Vector2) => v.set(frame.width, frame.height), render: (sc: Scene) => { scene = sc; } } as never);
  const meshes: Mesh[] = [];
  (scene as Scene | null)?.traverse((o) => { if (o instanceof Mesh && o.visible) meshes.push(o); });
  const ring = meshes.find((m) => m.renderOrder === 0)!, pip = meshes.find((m) => m.renderOrder === PIP_RENDER_ORDER)!;
  return { ring: [ring.position.x, ring.position.y], pip: [pip.position.x, pip.position.y] };
}

/** `n` frames on a breathing posed root; every frame the reticle must be the exact centre path. */
function expectCentreEveryFrame(r: Rig, n: number, base: number, label: string): void {
  const s = HD.height / 448;
  for (let k = 0; k < n; k++) {
    const dt = 1 / 60 + 0.002 * Math.sin(k * 1.7);
    r.walk.setPosedRoot(base + 0.05 * Math.sin(k * 0.05));
    r.fly.update(dt); r.walk.frame(dt);
    r.aimReticle(dt);
    r.reticle.setPip(PIP_AT, false);
    if (k < 30) continue;                                                  // the stance's change and the pass's pull settled
    expect(r.walk.aimCentred(), `${label}: frame ${k} centred`).toBe(true);
    expect(r.reticle.state().aim, `${label}: frame ${k} the aim handed the reticle`).toEqual([0.5, 0.5]);
    // the original's centre, (320 + offset, 224 + offset) with the corners truncated (`reticleAimAtRest.test.ts` (a))
    expect(drawnMarks(r.reticle, PS2).pip, `${label}: frame ${k} the PS2 pip`).toEqual([360, 254]);
    expect(drawnMarks(r.reticle, PS2).ring, `${label}: frame ${k} the PS2 ring`).toEqual([319.5, 223.5]);
    expect(drawnMarks(r.reticle, HD).pip, `${label}: frame ${k} the 1080p pip`).toEqual([960 + 40 * s, 540 + 30 * s]);
  }
}

describe('CAMERA C1 (ii): at a wall the reticle is the exact centre path, never the displaced projection', () => {
  it('hudAim hands the frame\'s exact centre whenever the drawn camera is the game\'s', () => {
    for (const p of POSES) {
      const v = settled(p, STAND, 16 / 9).view(1);
      expect(hudAim(v.slid !== true, [0.37, 0.61]), p.label).toEqual([0.5, 0.5]);
    }
  });

  const roof = (y: number): WorldPoly => quad([-200, y, 200, 200, y, 200, 200, y, -200, -200, y, -200], 3, 'worldmodel/roof');
  const leaning = (x0: number, k: number): WorldPoly => {
    const xa = x0 + k * (0 - 24.5), xb = x0 + k * (60 - 24.5);
    return quad([xa, 0, -40, xa, 0, 80, xb, 60, 80, xb, 60, -40], 2, 'worldmodel/leaning');
  };
  const cases: [string, WorldPoly[], number | null][] = [
    ['a roof inside the near rectangle (26.3)', [floor, roof(26.3)], null],
    ['a wall leaning in over the body', [floor, leaning(0.7, 4)], null],
    ['a wall between the body and its eye (the pass passes it from behind)', [floor, quad([-40, 0, 10, 40, 0, 10, 40, 60, 10, -40, 60, 10], 2, 'away')], null],
    ['a parapet whose edge the breath crosses', [floor, wallX(1, -40, 80, 23.5)], null],
    ['a pinned right peek beside a wall', [floor, wallX(1, -40, 80)], 1],
    ['a pinned left peek beside a wall', [floor, rewound(wallX(-1, -40, 80))], -1],
  ];
  for (const [label, polys, peek] of cases) {
    it(`${label}: 120 frames on the breathing root, centred every frame, the marks at the original's centre`, () => {
      const r = rig(polys);
      if (peek !== null) r.walk.peekPin = peek;
      expectCentreEveryFrame(r, 150, 14.5, label);
    });
  }

  // crouched (the look point ~15.4 over the feet) and prone (~7.7): a roof inside each one's near rectangle, a wall leaning in
  for (const [stance, base, over] of [['crouch', 5.5, 17], ['prone', 2.2, 9.3]] as const) {
    it(`${stance}, a roof inside the near rectangle (${over}) and a wall leaning in: centred every frame`, () => {
      const r = rig([floor, leaning(0.7, 4), roof(over)], stance);
      expectCentreEveryFrame(r, 150, base, stance);
    });
  }
});

/**
 * CAMERA C1, the review's F1 (the controller's ruling, 2026-12-14): the dead player's look-down (DEATH_LOOK_DOWN_ADAPTATION,
 * `./deathCamera`: the port's own view of a classic room, which the original never draws -- its death camera orbits,
 * `FUN_00297a30`) stands the eye about 28 over the body and casts the one-sided pass upward, so an up-facing roof does not
 * stop it. OT.R212 (13) lifts the guard only where the original itself shows through; here there is no original view, so
 * the look-down keeps a two-sided guard of its own. A living player's camera at the same spot is the game's eye.
 */
describe('CAMERA C1 F1: the look-down keeps its own two-sided guard (DEATH_LOOK_DOWN_ADAPTATION)', () => {
  /** A roof at `y` wound facing UP (its top modelled, as Frostfire's refinery's): the one-sided pass passes it from below. */
  const upRoof = (y: number): WorldPoly => quad([-200, y, 200, 200, y, 200, 200, y, -200, -200, y, -200], 3, 'worldmodel/uproof');
  const ROOF = 23.6;

  it('the look-down under an up-facing roof: the drawn eye ends under it, still looking down the pass\'s line at the body', () => {
    const cam = new PlayerCamera(world([floor, upRoof(ROOF)]));
    const death = newDeathCamera();
    lockDeathCamera(death);
    startLookDown(death, true);
    cam.death = death;
    for (let i = 0; i < 8; i++) cam.tick([0, 0, 0], 0, 0, PRONE_ROOT, 1 / 30, true);
    const v = cam.view(1);
    expect(v.aim.eye[1], 'the pass passes the up-facing roof: the game\'s eye over it').toBeGreaterThan(ROOF);
    expect(v.eye[1], 'the look-down\'s drawn eye under the roof').toBeLessThan(ROOF);
    const u = (a: Vec3, b: Vec3): Vec3 => { const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const l = Math.hypot(...d); return [d[0] / l, d[1] / l, d[2] / l]; };
    const drawnLook = u(v.eye, v.target), gameLook = u(v.aim.eye, v.aim.target);
    for (let k = 0; k < 3; k++) expect(drawnLook[k]).toBeCloseTo(gameLook[k]!, 9);
  });

  it('a living camera at the same spot is the game\'s eye, unchanged by that guard, over the roof as the pass leaves it', () => {
    const cam = new PlayerCamera(world([floor, upRoof(ROOF)]));
    for (let i = 0; i < 8; i++) cam.tick([0, 0, 0], 0, INIT_AIM_PITCH, STAND);
    const v = cam.view(1);
    expectGame(v, 'living');
    expect(v.eye[1]).toBeGreaterThan(ROOF);
  });

  /**
   * C110-1 (the third reader's finding on playerCamera.ts `draw`): the guard is bounded by the face it found, so the drawn
   * eye is never on or past it -- a face nearer the target than the pass's 0.75 floor, and a face in the line's last
   * 0.1 % (the old cut-off `t < 0.999` dropped it), both leave the eye on the body's side, still looking down at it.
   */
  const lookDown = (polys: WorldPoly[]): CameraView => {
    const cam = new PlayerCamera(world(polys));
    const death = newDeathCamera();
    lockDeathCamera(death);
    startLookDown(death, true);
    cam.death = death;
    for (let i = 0; i < 8; i++) cam.tick([0, 0, 0], 0, 0, PRONE_ROOT, 1 / 30, true);
    return cam.view(1);
  };
  const look = (a: Vec3, b: Vec3): Vec3 => { const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const l = Math.hypot(...d); return [d[0] / l, d[1] / l, d[2] / l]; };
  const open = lookDown([floor]);

  it('C110-1: a roof 0.5 over the look target (inside the 0.75 floor): the drawn eye stays under it, over the body, looking down', () => {
    const roof = open.aim.target[1] + 0.5;
    const v = lookDown([floor, upRoof(roof)]);
    expect(v.aim.eye[1], 'the pass passes the up-facing roof: the game\'s eye over it').toBeGreaterThan(roof);
    expect(v.eye[1], 'the drawn eye on the body\'s side of the roof (was: 0.75 from the target, 0.25 through it)').toBeLessThan(roof);
    expect(v.eye[1], 'the drawn eye over the look target').toBeGreaterThan(v.target[1]);
    const drawnLook = look(v.eye, v.target), gameLook = look(v.aim.eye, v.aim.target);
    for (let k = 0; k < 3; k++) expect(drawnLook[k]).toBeCloseTo(gameLook[k]!, 9);
  });

  it('C110-1: a roof in the line\'s last 0.1 % (just under the pass\'s eye): the drawn eye is moved under it (was: left over it)', () => {
    const at = 0.9995;
    const roof = open.aim.target[1] + at * (open.aim.eye[1] - open.aim.target[1]);
    const v = lookDown([floor, upRoof(roof)]);
    expect(v.aim.eye, 'the pass is the same with the roof (it passes it from below)').toEqual(open.aim.eye);
    expect(v.aim.eye[1] - roof, 'the roof just under the game\'s eye').toBeGreaterThan(0);
    expect(v.eye[1], 'the drawn eye under the roof').toBeLessThan(roof);
    const drawnLook = look(v.eye, v.target), gameLook = look(v.aim.eye, v.aim.target);
    for (let k = 0; k < 3; k++) expect(drawnLook[k]).toBeCloseTo(gameLook[k]!, 9);
  });
});

/**
 * THE JUMP CAP REMOVED (the owner's answer, 2026-12-15, in the main controller's seat, read back to him as "agreed: remove
 * the jump cap"; OT.R212 (13)'s camera made whole for the jump): B-20, a capture of the original running (r0004 under PCSX2,
 * MP2 Frostfire, a two-console online game; PC 1, 2026-11-21; unreviewed, not harness-scored; its record
 * `D:/s2u-records/B20-PC1/B20-summary.md` and `B20-PC1.zip`, trial `B-run-t1`): a RUNNING jump into tunnel mouth B (yaw -90,
 * the feet from (964.61, 100.00, 684.00) at the press, the mouth's edge x 966, the roof at y 130 -- the port's height, +30
 * over the floor) peaks with the feet at (981.95, 111.219, 684) at +12 ticks, the camera's TARGET at y 131.794 (+31.794) and
 * its EYE at y 132.745 (+32.745): the target over the roof for 8 rows (+8..+15 ticks, 0.26 s), the eye for 10 (+5..+15);
 * the video shows the view above the roof. The camera object's eye `+0xd8` is the drawn camera's (CAM-SEETHROUGH-r0004).
 * So at that peak the drawn camera is the game's, over the roof as the original's -- which the cap
 * (`JUMP_OVERHEAD_CAMERA_ADAPTATION`, removed) held under it.
 */
const MP2 = fixture('RUN/MP2.ZDB');
/**
 * B-20's own frames, `B-run-t1.csv` rows 33-47 (the run-up from two rows before the press to the peak; 30 Hz game frames):
 * the feet and the top play's type (2, the run; 8, the jump's launch), then the original's camera eye `+0xd8` and target
 * `+0x38`. Every row's z is 684.0000 (the camera's 683.9999), the yaw -90.000. Capture data, cited, not decompiled text.
 */
const B20_ROWS: { feet: Vec3; top: 2 | 8; eye: Vec3; target: Vec3 }[] = [
  { feet: [960.2743, 100.0039, 684], top: 2, eye: [935.3680, 124.2256, 683.9999], target: [961.5488, 120.0008, 683.9999] },
  { feet: [962.4458, 100.0039, 684], top: 2, eye: [937.5396, 124.4574, 683.9999], target: [963.7203, 120.2326, 683.9999] },
  { feet: [964.6129, 100.0039, 684], top: 2, eye: [939.7067, 124.5335, 683.9999], target: [965.8874, 120.3086, 683.9999] },
  { feet: [966.7800, 99.4727, 684], top: 8, eye: [941.8738, 124.0173, 683.9999], target: [968.0545, 119.7924, 683.9999] },
  { feet: [968.9471, 98.9494, 684], top: 8, eye: [944.0409, 123.5390, 683.9999], target: [970.2216, 119.3141, 683.9999] },
  { feet: [971.1143, 101.3538, 684], top: 8, eye: [946.2080, 126.0184, 683.9999], target: [972.3887, 121.7936, 683.9999] },
  { feet: [973.2814, 103.4966, 684], top: 8, eye: [948.3751, 128.2360, 683.9999], target: [974.5558, 124.0112, 683.9999] },
  { feet: [975.4485, 105.3777, 684], top: 8, eye: [950.6356, 130.7404, 683.9999], target: [976.7230, 125.9371, 683.9999] },
  { feet: [977.6156, 106.9972, 684], top: 8, eye: [952.7094, 131.7963, 683.9999], target: [978.8901, 127.5714, 683.9999] },
  { feet: [979.7827, 108.3550, 684], top: 8, eye: [975.0619, 129.2596, 683.9999], target: [981.0572, 128.9292, 683.9999] },
  { feet: [979.7827, 109.4512, 684], top: 8, eye: [975.1621, 130.9767, 683.9999], target: [981.0572, 130.0254, 683.9999] },
  { feet: [979.7827, 110.2857, 684], top: 8, eye: [975.1621, 131.8112, 683.9999], target: [981.0572, 130.8599, 683.9999] },
  { feet: [979.7827, 110.8586, 684], top: 8, eye: [975.1621, 132.3841, 683.9999], target: [981.0572, 131.4328, 683.9999] },
  { feet: [979.7827, 111.1699, 684], top: 8, eye: [975.1621, 132.6954, 683.9999], target: [981.0572, 131.7441, 683.9999] },
  { feet: [981.9498, 111.2195, 684], top: 8, eye: [977.3292, 132.7450, 683.9999], target: [983.2243, 131.7937, 683.9999] },
];
/**
 * The tolerance of B-20's parity pin, units on each axis. What differs between the port's pose and the rig's at these
 * frames: the posed root -- the port's walk hands its loaded clips' roots, `seal_run` 10.3047 on the run rows
 * (`FALL_POSE_ROOT_READING.run`) and the launch's constant 10.57 on the jump's rows (`RUNNING_JUMP_ROOT`), where the
 * rig's target over its feet implies 10.305 and 10.574 once the blend is done (rows 41-47), 0.004 apart; the capture's
 * numbers rounded to 1e-4; and the roof, the port's own reading of the same face at 130 (B-20: "the roof heights are the
 * port's"). The blend from the run into the launch (rows 36-40, the rig's root rising 10.305 -> 10.574) is the animator's
 * cross-fade, not modelled here: those rows are not compared.
 */
const B20_TOLERANCE = 0.05;

describe.skipIf(!MP2)('B-20: a running jump into Frostfire\'s tunnel mouth B (a capture of r0004; the jump cap removed)', () => {
  /** The port's camera driven along the rig's own frames: its feet, yaw -90, the rest pitch, the walk's clip roots, one game frame a row. */
  const replay = (): { rows: CameraView[]; grid: Grid } => {
    const map = simMapFromBytes(MP2!, 'RUN/MP2.ZDB');
    const grid = groundGrid(map.ground!);
    const cam = new PlayerCamera(grid);
    const rows: CameraView[] = [];
    for (const r of B20_ROWS) {
      cam.tick(r.feet, -90, INIT_AIM_PITCH, r.top === 2 ? FALL_POSE_ROOT_READING.run : RUNNING_JUMP_ROOT, GAME_FRAME_DT, true);
      rows.push(cam.view(1));
    }
    return { rows, grid };
  };

  it('the rig\'s pitch is the rest pitch: before the press its boom is the port\'s rest boom (26.52 long, 4.22 up), so the replay takes INIT_AIM_PITCH', () => {
    // B-20 reads no look quaternion; its rows 33-35 put the eye 26.18 behind and 4.22 over the target, the port's boom at
    // init_aim_pitch with the pass's 0.75 (26.52 x 0.1593 up). Checked here so the replay's pitch is the rig's, not a guess.
    for (const r of B20_ROWS.slice(0, 3)) {
      expect(r.target[0] - r.eye[0]).toBeCloseTo(26.18, 1);
      expect(r.eye[1] - r.target[1]).toBeCloseTo(4.22, 1);
    }
  });

  it('PARITY: at the peak (row 47) and the held rows (41-47) the drawn target and eye are the original\'s, within B20_TOLERANCE', () => {
    const { rows } = replay();
    const lines: string[] = [];
    for (let k = 8; k < B20_ROWS.length; k++) {                          // rows 41-47: the launch's root, the blend done
      const v = rows[k]!, r = B20_ROWS[k]!;
      lines.push(`row ${33 + k}: target ${v.target.map((n) => n.toFixed(3)).join(',')} (rig ${r.target.join(',')}); eye ${v.eye.map((n) => n.toFixed(3)).join(',')} (rig ${r.eye.join(',')})`);
    }
    console.log(`B20-PARITY\n${lines.join('\n')}`);
    for (let k = 8; k < B20_ROWS.length; k++) {
      const v = rows[k]!, r = B20_ROWS[k]!;
      for (let a = 0; a < 3; a++) {
        expect(Math.abs(v.target[a]! - r.target[a]!), `row ${33 + k} target axis ${a}: ${v.target[a]} against ${r.target[a]}`).toBeLessThanOrEqual(B20_TOLERANCE);
        expect(Math.abs(v.eye[a]! - r.eye[a]!), `row ${33 + k} eye axis ${a}: ${v.eye[a]} against ${r.eye[a]}`).toBeLessThanOrEqual(B20_TOLERANCE);
      }
    }
  });

  it('at every replayed row the drawn camera is the game\'s (no cap), and at the peak its target and eye stand over the roof at 130', () => {
    const { rows, grid } = replay();
    const roof = segmentHit(grid, [981.95, 112, 684], [981.95, 160, 684]);
    expect(roof, 'a face over the axis inside mouth B').not.toBeNull();
    expect(roof!.point[1]).toBeCloseTo(130, 1);
    rows.forEach((v, k) => expectGame(v, `row ${33 + k}`));
    const peak = rows[rows.length - 1]!;
    expect(peak.target[1], 'the drawn target over the roof, as B-20\'s (+8..+15 ticks)').toBeGreaterThan(130);
    expect(peak.eye[1], 'the drawn eye over the roof, as B-20\'s (+5..+15 ticks)').toBeGreaterThan(130);
  });
});
