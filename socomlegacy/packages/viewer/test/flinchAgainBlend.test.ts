// @vitest-environment jsdom
/**
 * HS-111 (research 91 section 21.2; reading, pending review): a one-shot pushed over itself cross-fades as any other push.
 * The original's push copies every node's drawn place and rotation as the pose to fade from, and starts the fade over
 * the pushed clip's BlendTime (`FUN_0028dc90` D:L135215-135220 -> `FUN_0028e3e0` D:L135389-135410; r0004 the same,
 * D4:L142985-142990 -> D4:L143159-143180) -- no test there of which clip was on top, nor of a fade still running.
 * `FUN_005a2690` pops the flinch playing and pushes the new one on each hit (D:L460018-460019).
 *
 * The port's cross-fade started only when the play's key, the clip's name, changed: the second hit with the clip playing
 * put it back to its first key in one frame. Held here on every body that plays one: the animator, the camera's root,
 * the room's hit pose, another player's body, the page's own. The fixture disc's MP2 SEAL; unit-test evidence only.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Scene } from 'three';
import { PROBE_LIFT, type CollisionOwner, type GridParams, Skeleton, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Animator, type MoverSnapshot, type TraversalPose } from '../src/animator';
import { FlyCamera } from '../src/camera';
import { flinchPose } from '../src/motionPose';
import type { GroundMotion, PlaySnapshot } from '../src/mover';
import { CameraRoot } from '../src/net/cameraRoot';
import { HitPoser, type HitPoseSnapshot } from '../src/net/hitPose';
import { BodyFlag, type BodyState } from '../src/net/protocol';
import type { PlayClips } from '../src/play';
import { RemotePlayers } from '../src/remotePlayers';
import { pushFlinch, pushOver, stepFlinch, type OneShotSlot } from '../src/remotePoseRules';
import { simSkeletonsFromBytes, type SimSkeleton } from '../src/simMap';
import { groundGrid, groundPolygons, packGround, WalkMode, type GroundData } from '../src/walk';
import { Traversal } from '../src/traversal';

const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const HAVE = !!(MP2 && PACK && READERC);
const TICK = 1 / 60;
const FLINCH = 'seal_flinch_rarm', OTHER = 'seal_flinch_lleg', DOOR = 'seal_open_door';
const IDLE: GroundMotion = { state: 'idle', forward: 0, right: 0, cls: -1 };
const REST: MoverSnapshot = { vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: false, landing: null, jumps: 0, stance: 'stand', ground: IDLE, action: null };
const AIR: MoverSnapshot = { ...REST, airborne: true, action: { name: 'fall', serial: 9, t: 0.1, seconds: null, reversed: false } };
const SET = { item: 'rifle' as const, launcher: false, raise: 0 };
/** The command after which the second hit lands: 0.25 s into the first, its own fade still running. */
const FIRST = 60, AGAIN = 75;
/** What a frame of the pose may move at the push: the pose on screen is what the fade starts from. */
const STILL = 1e-3;

function flat(): GroundData {
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-400, 0, 400, 400, 0, 400, 400, 0, -400, -400, 0, -400]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 4, cellsZ: 4, originX: -400, originZ: -400 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  return packGround(params, [floor], owners);
}

describe.skipIf(!HAVE)(`HS-111: a second hit with the same flinch clip cross-fades${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let seal: SimSkeleton, skeleton: Skeleton, played: PlayClips;
  beforeAll(() => {
    seal = simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!;
    skeleton = seal.skeleton;
    const m = seal.motion!;
    played = { clips: [...m.clips], table: m.table ? [...m.table.entries()] : null };
    for (const c of [FLINCH, OTHER]) expect(m.clips.some((k) => k.name === c), c).toBe(true);
  });

  /** Its own instance of the skeleton: what one run posed is not what the next starts from. */
  const body = (): Skeleton => new Skeleton(skeleton.model, skeleton.modelMatrix, skeleton.parts);
  const animator = (on = body()): Animator => new Animator(on, seal.motion!.clips, seal.motion!.table, { random: () => 0 });
  const world = (s: Skeleton): number[] => s.world.flatMap((m) => [...m]);
  const apart = (a: readonly number[], b: readonly number[]): number => a.reduce((w, x, i) => Math.max(w, Math.abs(x - b[i]!)), 0);
  /** `frames` steps of an animator on `poseAt`'s traversal (null: standing), each frame's pose and root. */
  const run = (frames: number, poseAt: (i: number) => TraversalPose | null) => {
    const on = body(), a = animator(on), poses: number[][] = [], roots: number[] = [], blends: number[] = [];
    for (let i = 0; i < frames; i++) {
      a.step(TICK, { ...REST, traversal: poseAt(i) });
      poses.push(world(on)); roots.push(a.rootY()!); blends.push(a.stats().blend);
    }
    return { poses, roots, blends };
  };
  const hit = (seconds: number, serial?: number, clip = FLINCH): TraversalPose =>
    ({ ...flinchPose(clip, seconds, played)!, ...(serial !== undefined ? { serial } : {}) } as TraversalPose);

  it('(a) the animator: the clip restarted by a new push holds the pose on screen, then fades into the clip over its BlendTime', () => {
    const blend = Math.ceil((animator() as unknown as { motion(n: string): { blendTime: number } }).motion(FLINCH).blendTime / TICK);
    expect(blend).toBeGreaterThan(1);
    const again = run(AGAIN + blend + 3, (i) => (i < FIRST ? null : i < AGAIN ? hit((i - FIRST + 1) * TICK, 1) : hit((i - AGAIN + 1) * TICK, 2)));
    const once = run(AGAIN + blend + 3, (i) => (i < FIRST ? null : hit((i < AGAIN ? i - FIRST + 1 : i - AGAIN + 1) * TICK)));   // no push named: as before
    expect(apart(once.poses[AGAIN]!, once.poses[AGAIN - 1]!), 'not vacuous: with no push named the pose jumps').toBeGreaterThan(0.3);
    expect(apart(again.poses[AGAIN]!, again.poses[AGAIN - 1]!), 'the pose on the restart frame').toBeLessThan(STILL);
    expect(Math.abs(again.roots[AGAIN]! - again.roots[AGAIN - 1]!), 'the root on the restart frame').toBeLessThan(STILL);
    expect(again.blends[AGAIN]).toBe(0);
    // past the fade: the clip alone, at its key
    const last = AGAIN + blend + 2, plain = run(FIRST + blend + 3, (i) => (i < FIRST ? null : hit((last - AGAIN + 1) * TICK)));
    expect(again.blends[last]).toBe(1);
    expect(apart(again.poses[last]!, plain.poses.at(-1)!), 'the clip reached').toBeLessThan(STILL);
  });

  it('(a) one push is one fade: its key running on starts none, and a push of another clip fades as it did', () => {
    const one = run(FIRST + 30, (i) => (i < FIRST ? null : hit((i - FIRST + 1) * TICK, 1))), bare = run(FIRST + 30, (i) => (i < FIRST ? null : hit((i - FIRST + 1) * TICK)));
    expect(one.poses).toEqual(bare.poses);
    const two = (named: boolean) => run(AGAIN + 20, (i) => (i < FIRST ? null : i < AGAIN ? hit((i - FIRST + 1) * TICK, named ? 1 : undefined) : hit((i - AGAIN + 1) * TICK, named ? 2 : undefined, OTHER)));
    expect(two(true).poses).toEqual(two(false).poses);
  });

  /** A camera root stood for `n` commands, a flinch laid after each command of `hits`; the height after each (index = command). */
  const root = (): CameraRoot => new CameraRoot(skeleton, seal.motion!.clips, seal.motion!.table);
  const stand = (cam: CameraRoot, from: number, to: number, hits: readonly number[], out: number[] = []): number[] => {
    for (let k = from; k <= to; k++) { cam.step(REST, k, SET); out[k] = cam.rootY()!; if (hits.includes(k)) cam.startFlinch(FLINCH); }
    return out;
  };

  it('(b) the camera root: a second flinch leaves the height where it stood on its first command', () => {
    const h = stand(root(), 1, 160, [FIRST, AGAIN]), first = stand(root(), 1, 160, [FIRST]);
    expect(Math.abs(first[AGAIN]! - first[FIRST]!), 'the first flinch has moved the root').toBeGreaterThan(0.1);
    expect(Math.abs(h[AGAIN + 1]! - h[AGAIN]!)).toBeLessThan(STILL);
  });

  it('(b) saved, laid back or forked after the second, and re-run from before it: the same heights, the fade once', () => {
    const cam = root(), h = stand(cam, 1, 65, [FIRST]);
    const before = cam.save();
    stand(cam, 66, 80, [AGAIN], h);
    const after = cam.save(), fork = cam.fork();
    stand(cam, 81, 150, [], h);
    const same = (got: number[], from: number): void => { for (let k = from; k <= 150; k++) expect(got[k], `command ${k}`).toBe(h[k]); };
    same(stand(fork, 81, 150, []), 81);
    expect(cam.restore(after)).toBe(true);
    same(stand(cam, 81, 150, []), 81);
    for (let n = 0; n < 2; n++) {                                  // a page's re-run lays the one-shot heard again (`WalkMode.rerunFrom`)
      expect(cam.restore(before)).toBe(true);
      same(stand(cam, 66, 150, [AGAIN]), 66);
    }
  });

  it("(b) a door's push over the same door's push fades too", () => {
    const door = { ...seal.motion!.clips.find((c) => c.name === OTHER)!, name: DOOR };
    const cam = new CameraRoot(skeleton, [...seal.motion!.clips, door], seal.motion!.table), h: number[] = [];
    for (let k = 1; k <= 90; k++) { cam.step(REST, k, SET); h[k] = cam.rootY()!; if (k === FIRST || k === AGAIN) cam.push(DOOR); }
    expect(Math.abs(h[AGAIN]! - h[FIRST]!)).toBeGreaterThan(0.05);
    expect(Math.abs(h[AGAIN + 1]! - h[AGAIN]!)).toBeLessThan(STILL);
  });

  it("(c) the room's hit pose: the judged boxes and root stay on the second flinch's first tick", () => {
    const poser = new HitPoser(skeleton, seal.motion!), boxes: number[][] = [], roots: number[] = [];
    for (let k = 1; k <= 90; k++) {
      poser.step(TICK, { ...REST, alive: true } as HitPoseSnapshot);
      boxes[k] = poser.boxes().flatMap((b) => Array.from(b.w)); roots[k] = poser.rootY()!;
      if (k === FIRST || k === AGAIN) poser.startFlinch(FLINCH);
    }
    expect(Math.abs(roots[AGAIN]! - roots[FIRST]!)).toBeGreaterThan(0.1);
    expect(apart(boxes[AGAIN + 1]!, boxes[AGAIN]!)).toBeLessThan(STILL);
    expect(Math.abs(roots[AGAIN + 1]! - roots[AGAIN]!)).toBeLessThan(STILL);
  });

  it("(d) another player's body: the second flinch heard, and a door's push over its own, each a new push", () => {
    const rp = new RemotePlayers(new Scene());
    rp.setClips(played);
    const on = body(), a = animator(on), poses: number[][] = [];
    const stub = {
      id: 2, team: 'seal', type: 0, weapon: null, sidearm: null, item: 'rifle', snap: null, kit: null, deadFor: 0, deathClip: null, flinch: null,
      points: { rifle: [], pistol: [] }, view: { group: { visible: true } }, binocs: { update: () => undefined },
      hands: { follow: () => undefined, step: () => [] },
      play: {
        setItem: () => undefined, setMounts: () => undefined, setClips: () => undefined,
        frame: (dt: number, src: { snapshot: () => PlaySnapshot }) => { a.step(dt, src.snapshot()); poses.push(world(on)); },
      },
    };
    (rp as unknown as { remotes: Map<number, unknown> }).remotes.set(2, stub);
    const state = {
      id: 2, feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BodyFlag.Alive, stance: 0, landing: 0, jumps: 0, ground: 0,
      groundForward: 0, groundRight: 0, groundCls: -1, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1, overlay: 0, overlayT: 0,
      overlaySeconds: 0, turnRate: 0, trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0, peek: 0, weapon: 255, slot: 0,
    } as BodyState;
    for (let k = 1; k <= 90; k++) {
      rp.frame(TICK, [state], {} as never);
      if (k === FIRST || k === AGAIN) rp.flinch(2, FLINCH);
    }
    expect(apart(poses[AGAIN - 1]!, poses[FIRST - 1]!), 'the first flinch has moved the body').toBeGreaterThan(0.1);
    expect(apart(poses[AGAIN]!, poses[AGAIN - 1]!)).toBeLessThan(STILL);
    const slot = stub as unknown as { flinch: { serial?: number } };
    rp.pushMotion(2, DOOR);
    const door = slot.flinch.serial;
    rp.pushMotion(2, DOOR);
    expect(door).toBeTypeOf('number');
    expect(slot.flinch.serial).not.toBe(door);
  });

  it("(d) the page's own body: each flinch heard its own push, the same one while it runs", () => {
    const c = document.createElement('canvas');
    c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
    const fly = new FlyCamera(c), walk = new WalkMode(fly);
    fly.groundWish = () => ({ forward: 0, right: 0, boost: false });
    const ground = flat();
    walk.setGround(ground, [0, 0, 0]);
    walk.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
    fly.setPose({ x: 5, y: PROBE_LIFT, z: 6, yaw: 0, pitch: 0 });
    walk.setMode('walk');
    const drawn = (): number | undefined => { fly.update(TICK); walk.frame(TICK); return walk.snapshot()!.traversal?.serial; };
    for (let i = 0; i < 30; i++) expect(drawn()).toBeUndefined();
    const heard = (): void => { let t = 0; walk.setFlinchPose(() => flinchPose(FLINCH, (t += 0.001), played), null, { clip: FLINCH }); };
    heard();
    const one = drawn();
    expect(one).toBeTypeOf('number');
    for (let i = 0; i < 5; i++) expect(drawn()).toBe(one);
    heard();
    const two = drawn();
    expect(two).toBeTypeOf('number');
    expect(two).not.toBe(one);
    // the same pose laid again (a refused mount's, a re-keyed one's: `mountUntake`, `mountRekey`) is the push it was
    let t = 0;
    const kept = (): TraversalPose | null => flinchPose(FLINCH, (t += 0.001), played);
    walk.setFlinchPose(kept, null, { clip: FLINCH });
    const three = drawn();
    heard();
    expect(drawn()).not.toBe(three);
    walk.setFlinchPose(kept, null, { clip: FLINCH });
    expect(drawn()).toBe(three);
    expect(groundGrid(ground)).toBeTruthy();
  });

  it('(e) a flinch the fall covers, and one a door push covers, are handed back the push they were', () => {
    const cam = root(), slot = (cam as unknown as { slot: { flinch: { serial?: number } | null } }).slot;
    stand(cam, 1, 40, [40]);
    cam.step(REST, 41, SET);
    const named = slot.flinch!.serial;
    expect(named).toBeTypeOf('number');
    for (let k = 42; k <= 50; k++) cam.step(AIR, k, SET);           // PAR-71: walked off under it
    cam.step({ ...REST, landing: 'soft' }, 51, SET);              // a landing with no clip
    expect(slot.flinch?.serial).toBe(named);

    const door = { ...seal.motion!.clips.find((c) => c.name === OTHER)!, name: DOOR };
    const at = new CameraRoot(skeleton, [...seal.motion!.clips, door], seal.motion!.table), own = (at as unknown as { slot: { flinch: { clip: string; serial?: number } | null } }).slot;
    stand(at, 1, 40, [40]);
    at.step(REST, 41, SET);
    const under = own.flinch!.serial;
    at.push(DOOR);
    expect(own.flinch!.serial).not.toBe(under);
    for (let k = 42; k <= 200 && own.flinch?.clip === DOOR; k++) at.step(REST, k, SET);
    expect(own.flinch?.clip).toBe(FLINCH);
    expect(own.flinch?.serial).toBe(under);
  });

  it("(e) another's flinch on the drawn clock, covered by a push: the pose handed back names the push it was, on that frame and after", () => {
    // `drawn`: the clock runs through the hand-back (the origin laid anew); not: no clock yet, the flinch waits for one (`anchor`)
    for (const drawn of [true, false]) {
      const slot: OneShotSlot = { flinch: null, under: null, coverLand: null };
      pushFlinch(slot, FLINCH, 0, 100);
      const named = slot.flinch!.serial;
      pushOver(slot, OTHER, null, drawn ? 110 : undefined);
      expect(slot.flinch!.serial).not.toBe(named);
      expect(slot.under!.serial).toBe(named);
      const step = (k: number): TraversalPose | null => {
        const snap: Parameters<typeof stepFlinch>[1] = { alive: true, action: null, traversal: null };
        stepFlinch(slot, snap, TICK, played, drawn ? k : null);
        return snap.traversal ?? null;
      };
      let k = 111, pose = step(k);
      while (k < 300 && slot.flinch?.clip === OTHER) pose = step(++k);
      expect(slot.flinch?.clip, 'handed back').toBe(FLINCH);
      if (drawn) expect(slot.flinch!.start).toBeTypeOf('number'); else expect(slot.flinch!.anchor).toBe(true);
      expect([pose?.clip, pose?.serial], 'the frame of the hand-back').toEqual([FLINCH, named]);
      for (let n = 0; n < 3; n++) expect(step(++k)?.serial, `${n + 1} after it`).toBe(named);
    }
  });
});
