import { Group, PerspectiveCamera, Scene } from 'three';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { fixture } from '../../../archive/test/fixtures';
import { PLAY_CLIPS } from '../../src/animator';
import { FlyCamera } from '../../src/camera';
import type { GrenadeItem, GrenadeSource, ThrowInfo } from '../../src/grenade';
import { PlayerLoadout } from '../../src/loadout';
import { animSetOf } from '../../src/locomotion';
import { mountThrowables, type MatchThrowDeps } from '../../src/matchThrow';
import { clipsFromPack, motionTableFromArchive } from '../../src/motionTable';
import type { Stance } from '../../src/mover';
import { Play, type PlayBody, type PlayBodyView } from '../../src/play';
import { simSkeletonsFromBytes } from '../../src/simMap';
import { THROW_CLIPS } from '../../src/throwPose';
import { releasePowerClears } from '../../src/throwCommit';
import { leanClip } from '../../src/traversal';
import { packGround, WalkMode, type GroundData, type PlaySnapshot } from '../../src/walk';

/**
 * A page that throws, whole: the throwables' part (`./matchThrow`) on the real walk and the real `Play` with the fixture
 * disc's SEAL and clips, in the page's frame order (`main.ts`: the walk, the throw's pose, the body, the throws), at
 * whatever picture times it is given. jsdom's document is asked for (`FlyCamera`'s canvas).
 */
/** The two kinds of body the game has: Desert Glory's first SEAL, and Frostfire's (research 85 §4.5). */
export type Soldier = 'MP6' | 'MP2';
const ZDB: Record<Soldier, Uint8Array | null> = { MP6: fixture('RUN/MP6.ZDB'), MP2: fixture('RUN/MP2.ZDB') };
const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
export const HAVE_BODY = !!(ZDB.MP6 && ZDB.MP2 && PACK && READERC);

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
const OWNERS: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
/** The page's ground, for a room under the same feet. */
export const GROUND: GroundData = packGround(PARAMS, [FLOOR], OWNERS);

const bodies: Partial<Record<Soldier, Body>> = {};
interface Body { skeleton: NonNullable<ReturnType<typeof simSkeletonsFromBytes>['seal'][number]>; clips: ReturnType<typeof clipsFromPack>; table: NonNullable<ReturnType<typeof motionTableFromArchive>> }
const bodyData = (who: Soldier): Body => bodies[who] ??= {
  skeleton: simSkeletonsFromBytes(ZDB[who]!, READERC!, PACK!).seal[0]!,
  clips: clipsFromPack(PACK!, [...new Set([...PLAY_CLIPS, ...THROW_CLIPS, leanClip('stand', -1), leanClip('stand', 1)])]),
  table: motionTableFromArchive(READERC!)!,
};

export interface PageThrow {
  /** The clock (s, the sum of the picture times) at the end of the picture the release was asked in, and of the one the hand opened in. */
  asked: number; opened: number;
  /** The walk's ticks then: its commands. */
  tick: number;
  /** The hand in the actor's frame: right, up, back. */
  hand: [number, number, number];
  info: ThrowInfo; feet: [number, number, number]; yaw: number;
}

/** A wall across the whole ground, `ahead` of a body at the origin that faces -z, `top` high; `material` 3 lets rounds pass, as a fence. */
export interface PageWall { ahead: number; top: number; material?: number }
export function walledGround(w: PageWall): GroundData {
  const z = -w.ahead, wall: WorldPoly = { ...FLOOR, path: 'worldmodel/wall', ditype: 2, material: w.material ?? 25, points: Float32Array.from([-200, 0, z, 200, 0, z, 200, w.top, z, -200, w.top, z]) };
  return packGround(PARAMS, [FLOOR, wall], [...OWNERS, { modelName: 'worldmodel', path: 'worldmodel/wall0', first: 1, count: 1 }]);
}

/** What the page tells its room of a throw (`NetPage`): the request, whose number the throw echoes, and the throw. */
export interface PageNet {
  client: { id: number; bodies(): readonly never[] };
  throwStartEvent(kind: string, slot?: number): number | null;
  throwEvent(kind: string, from: readonly number[], velocity: readonly number[], c4?: undefined, start?: number, slot?: number): void;
}

/** `soldier`: whose body, Desert Glory's by itself. `lite`: the hand as the Lightweight page has it, on its own pictures (no `GrenadeSource.openedHand`). `net`: a room listens. `walking`: called once the walk stands, before its first picture. */
export function throwingPage(o: { stance?: Stance; lean?: -1 | 0 | 1; item?: GrenadeItem; pitch?: number; net?: PageNet; lite?: true; soldier?: Soldier; wall?: PageWall; walking?: (walk: WalkMode) => void } = {}) {
  const { skeleton, clips, table } = bodyData(o.soldier ?? 'MP6'), sk = skeleton.skeleton;
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
  const fly = new FlyCamera(c), walk = new WalkMode(fly);
  walk.setGround(o.wall ? walledGround(o.wall) : GROUND, [0, 0, 0]);
  fly.setPose({ x: 0, y: 20, z: 0, yaw: 0, pitch: 0 });
  walk.setMode('walk');
  o.walking?.(walk);
  const wish = { forward: 0, right: 0, boost: false };
  fly.groundWish = () => wish;
  const play = new Play();
  play.setBody({
    group: new Group(), setVisible: () => {}, setPose: () => {}, place: () => {}, addProp: () => new Group(), setGearVisible: () => false,
  } as unknown as PlayBodyView, {
    model: skeleton.model, carries: [], fittings: [],
    parts: sk.parts.map((p) => ({ name: p.name, parent: p.parent, bindLocal: Array.from(p.bindLocal), bbox: Array.from(p.bbox) })),
  } as unknown as PlayBody);
  play.setAnimSet(animSetOf('seal'));
  play.setClips({ clips, table: [...table] });
  const lean = o.lean ? clips.find((k) => k.name === leanClip('stand', o.lean as -1 | 1))! : null;
  if (lean) {
    // A lean held at its last key, as `./traversal` holds one (no wall stands here to lean at).
    const plain = walk.snapshot.bind(walk);
    walk.snapshot = () => {
      const s = plain();
      return s ? { ...s, peek: o.lean, leanClip: lean.name, traversal: { clip: lean.name, frame: lean.frameCount - 1, loop: false, rootY: null } } as unknown as PlaySnapshot : s;
    };
  }
  const firearm = {
    shotRumble: () => {}, fire: { release: () => {}, magazineOf: () => ({ rounds: 0, capacity: 0, spare: 0, reloading: false }) },
    zoom: { state: () => 0 }, kit: { swapping: () => false, item: () => 'rifle', state: () => ({ swap: null }) },
    setZoom: () => {}, showFireMode: () => {}, item: () => 'rifle', record: () => ({ name: 'M4A1' }), records: () => [{}, {}],
    icon: () => 'm4.tif', selectFirearm: () => true, shoulderGate: () => true, kitFree: () => true, effects: { play: () => false, run: () => null },
  };
  const part = mountThrowables({
    scene: new Scene(), walk, fly: { shakeScreen: () => {} }, play, loadouts: new PlayerLoadout(),
    view: () => null, map: () => null, net: () => (o.net ?? null) as never, firearm: () => firearm as never,
    audio: { onAnimCallback: () => null, onFire: () => null, play: () => {} } as never,
  } satisfies MatchThrowDeps);
  if (o.lite) delete (part.grenade as unknown as { source: GrenadeSource }).source.openedHand;
  const item = o.item ?? 'M67', camera = new PerspectiveCamera(), hands = part.hands();
  part.grenade.setKit([item, item, item]);
  let clock = 0, asked = -1;
  const starts: { clock: number; tick: number }[] = [], throws: PageThrow[] = [];
  part.grenade.on('throwStart', () => { asked = clock; starts.push({ clock, tick: walk.ticks() }); });
  part.grenade.on('throw', (info) => {
    const s = walk.snapshot()!, r = (s.yaw * Math.PI) / 180, d = [info.from[0] - s.feet[0], info.from[1] - s.feet[1], info.from[2] - s.feet[2]];
    throws.push({
      asked, opened: clock, tick: walk.ticks(), info, feet: [...s.feet] as [number, number, number], yaw: s.yaw,
      hand: [d[0]! * Math.cos(r) - d[2]! * Math.sin(r), d[1]!, d[0]! * Math.sin(r) + d[2]! * Math.cos(r)],
    });
  });
  /** One picture of `dt` seconds, in the page's order. */
  const picture = (dt: number): void => {
    clock += dt;
    walk.frame(dt); part.poseFrame(dt); play.frame(dt, walk, camera); part.frame(dt);
  };
  for (let i = 0; i < 60; i++) picture(1 / 60);
  if (o.pitch !== undefined) { fly.setPose({ ...fly.pose(), pitch: o.pitch }); for (let i = 0; i < 60; i++) picture(1 / 60); }   // the walk began at the rest look
  if (o.stance && o.stance !== 'stand') { walk.setStance(o.stance); for (let i = 0; i < 180; i++) picture(1 / 60); }
  part.takeSlot(2);
  for (let i = 0; i < 90; i++) picture(1 / 60);
  return {
    part, walk, fly, wish, play, hands, picture, starts, throws, clock: () => clock,
    /** A throw held `hold` seconds and let go, at the picture times `next` gives: the throw, or null when none left. */
    toss(hold: number, next: () => number): PageThrow | null {
      const n = throws.length;
      hands.trigger(true);
      for (const t0 = clock; clock - t0 < hold;) picture(next());
      hands.trigger(false);
      for (const t0 = clock; throws.length === n && clock - t0 < 3;) picture(next());
      return throws[n] ?? null;
    },
    /**
     * Pressed again the picture after the hand opened and held under the clip, the stick pushed to cut it, let go at the
     * least power that throws: the soonest a hand throws again.
     */
    again(next: () => number): PageThrow | null {
      const n = throws.length, s0 = starts.length;
      hands.trigger(true);
      wish.forward = 1;
      for (const t0 = clock; part.grenade.phase() !== 'holding' && clock - t0 < 3;) picture(next());
      wish.forward = 0;
      while (part.grenade.phase() === 'holding' && !releasePowerClears(part.grenade.stats().power)) picture(next());
      hands.trigger(false);
      for (const t0 = clock; starts.length === s0 && clock - t0 < 3;) picture(next());
      for (const t0 = clock; throws.length === n && clock - t0 < 3;) picture(next());
      return throws[n] ?? null;
    },
    dispose(): void { part.dispose(); walk.unbindKey(); },
  };
}

/** Picture times: a steady rate, or an uneven one (`seed`) of 7 to 50 ms, most of them near 16. */
export const steady = (rate: number) => (): number => 1 / rate;
export function uneven(seed: number): () => number {
  let s = seed;
  const random = (): number => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return () => { const r = random(); return r < 0.15 ? 0.025 + 0.025 * random() : 0.007 + 0.016 * random(); };
}
