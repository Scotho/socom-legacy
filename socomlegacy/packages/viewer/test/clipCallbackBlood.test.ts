import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Bone, Group, PerspectiveCamera, Scene, type Object3D } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import type { EffectProgram } from '@s2u/scene';
import { Effects, type SearchedProgram } from '../src/effects';
import { effectsFromDisc, type EffectData } from '../src/effectData';
import { CALLBACK_DRAWN_READING, clipCallbackEffect, drawClipCallbacks } from '../src/clipEffects';
import { RemotePlayers } from '../src/remotePlayers';
import { OwnBody, type OwnBodyOps } from '../src/teamBody';
import type { LoadedMap } from '../src/loadMap';
import { BodyFlag, type BodyState } from '../src/net/protocol';
import { DEFAULT_LIGHTING } from '../src/lighting';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { clipsFromPack, motionTableFromArchive } from '../src/motionTable';
import { simSkeletonsFromBytes } from '../src/simMap';
import { Animator, type AnimEvent, type MoverSnapshot } from '../src/animator';
import { deathPose } from '../src/motionPose';

/**
 * The blood a head-shot death squirts (research 91 section 23.2; reading, pending review). `motion.rdr`'s standing head
 * deaths (`death_stand_head01`-`04`) each carry `zanim_callback (knife_blood_squirt, 0.1)` (the golden,
 * `test/golden/motion-rdr.json`); `FUN_0028c9e0` (D:L134377-134447) starts the named zAnim on the body as its root node
 * (`FUN_00272bb0(anim, 1, 2, node, 0)`, D:L134436), and a zAnim's named node is found under its root first
 * (`FUN_0026f4e0`, D:L118193-118197): the program's `head` is that body's head, which its particle source follows.
 */

vi.mock('../src/bodyView', () => ({
  buildBody: () => ({ group: new Group(), dispose: () => {}, stats: { fittingNames: [] }, setGearVisible: () => false }),
}));
type Listener = (e: { kind: string; clip?: string; name?: string; phase?: number }) => void;
const plays: { listeners: Listener[]; traversals: unknown[]; respawnAt: number[] }[] = [];
vi.mock('../src/play', async () => { const { Group: G } = await import('three'); return { Play: class {
  launcher = new G(); hand = new G(); listeners: Listener[] = [];
  constructor() { plays.push(this); }
  launcherNode() { return this.launcher; }
  heldNode() { return this.hand; }
  setRifleStowed() {} stopVictory() {}
  setBody() {} setShadeMap() {} setFlyToggle() {} setAnimSet() {} setClips() {} setWeaponInput() {} setItem() {} setMounts() {}
  setWeapon() {} setSidearm() {} addPoseLayer() {} motionSource() { return null; }
  onEvent(l: Listener) { this.listeners.push(l); return () => {}; }
  /** The frames at which the copy was rebuilt alive (`Play.respawn` -> `rebuild`: a new animator). */
  respawnAt: number[] = [];
  respawn() { this.respawnAt.push(this.traversals.length); } remoteReload() {} stopRemoteReload() {}
  /** Each frame's traversal as the play reads it off its walk (the death clip's key: `RemotePlayers.frame`). */
  traversals: unknown[] = [];
  frame(_dt: number, walk?: { snapshot(): { traversal?: unknown } | null }) { this.traversals.push(walk?.snapshot()?.traversal ?? null); }
  animStats() { return null; }
} }; });

type V3 = [number, number, number];
type Inside = { particles: { particles: { position: V3; source: { name: string } }[] } };
const live = (fx: Effects): V3[] => (fx as unknown as Inside).particles.particles.map((p) => [...p.position] as V3);

/** The disc's `knife_blood_squirt` in shape -- root `dummy_node`, its source on `head`, followed, at an offset in the head's frame -- its particles left still so their places can be read. */
const SQUIRT = {
  name: 'knife_blood_squirt', root: 1, flags: 162, nodes: ['NA', 'dummy_node', 'head'],
  sequences: [{ name: 'NA', activation: 1, ops: [
    { op: 'particles', source: {
      flagsA: 922730327, flagsB: 1048576, name: 'knife_blood_spurt_p', setActive: true, node: 2, follow: true, perEvent: 2, events: -1, interval: 0.05,
      perDistance: false, type: 4, streak: null, spin: null, offset: [-1.256, 1.4, 0], baseVelocity: [0, 0, 0], worldVelocity: [0, 0, 0],
      baseFrom: 'fixed', worldFrom: 'fixed', baseScale: 0, worldScale: 0, baseUnit: false, worldUnit: false, atContext: false, atNode: false,
      positionBlock: null, randomVelocity: [[0, 0], [0, 0], [0, 0]], box: [[0, 0], [0, 0], [0, 0]], accel: [0, 0, 0], friction: 1,
      size: [0.6, 0.7], startAge: [0, 0], lifetime: [30, 30], nearFade: null, farFade: null, textures: [], textureMode: 'first', texture: null,
      colours: [], scales: [],
    } },
    { op: 'wait', seconds: 60, range: 0, frames: null },
  ] }],
} as unknown as EffectProgram;

const dataWith = (...programs: EffectProgram[]): EffectData => ({
  archive: 'T', textures: [], absent: [], materials: ['UNKNOWN'], defaultMaterial: 0, marks: [], footprints: [],
  ambient: [], sceneNodes: [], hitAnims: [], missing: [], models: [], programs,
} as EffectData);

/** A body as `buildBody` makes it: a group placed in the world, its bones under it by the parts' names. */
function body(at: V3, headAt: V3): { group: Group; head: Bone } {
  const group = new Group();
  group.position.set(...at);
  const hips = new Bone(); hips.name = 'hips';
  const head = new Bone(); head.name = 'head'; head.position.set(...headAt);
  group.add(hips); hips.add(head);
  return { group, head };
}
const near = (p: V3, want: V3, msg = ''): void => p.forEach((v, i) => expect(v, `${msg} axis ${i}`).toBeCloseTo(want[i]!, 4));

describe('an effect rooted on a body (the engine\'s type-2 argument, FUN_00270460)', () => {
  it('a named node is found under the root: the source sits at the body\'s head, at its offset in the head\'s frame, and follows it', () => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(dataWith(SQUIRT));
    const camera = new PerspectiveCamera();
    const b = body([100, 0, 50], [0, 16, 0]);
    expect(fx.run('knife_blood_squirt', { root: b.group })).not.toBeNull();
    fx.update(1 / 30, camera);                                     // a source's first tick records its place and emits nothing
    fx.update(0.05, camera);                                       // one event
    const first = live(fx);
    expect(first).toHaveLength(2);
    for (const p of first) near(p, [100 - 1.256, 16 + 1.4, 50], 'standing');
    b.head.position.set(0, 9, 6);                                  // the head as the body folds forward
    fx.update(0.05, camera);
    const later = live(fx).slice(first.length);
    expect(later).toHaveLength(2);
    for (const p of later) near(p, [100 - 1.256, 9 + 1.4, 56], 'folded');
  });

  it('without a root the name is no body\'s: nothing is placed at the head', () => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(dataWith(SQUIRT));
    fx.run('knife_blood_squirt', {});
    const camera = new PerspectiveCamera();
    fx.update(1 / 30, camera);
    fx.update(0.05, camera);
    expect(live(fx)).toHaveLength(2);
    for (const p of live(fx)) near(p, [-1.256, 1.4, 0], 'unplaced');
  });
});

describe('a clip callback\'s drawing on its body (CALLBACK_DRAWN_READING)', () => {
  it('the two blood animations are drawn, rooted on the body; a sound callback, the radio\'s and an unknown name are not', () => {
    expect([...CALLBACK_DRAWN_READING].sort()).toEqual(['knife_blood_squirt', 'vomit_blood']);
    const asked: [string, Object3D | null | undefined][] = [];
    const fx = { run: (name: string, place: { root?: Object3D | null }) => { asked.push([name, place.root]); return {} as never; } };
    const b = body([0, 0, 0], [0, 16, 0]);
    expect(clipCallbackEffect(fx, b.group, 'knife_blood_squirt')).toBe(true);
    expect(clipCallbackEffect(fx, b.group, 'vomit_blood')).toBe(true);
    for (const name of ['headshot_kill', 'seal_thud', 'toss_radio', 'cold_breath', 'nothing']) expect(clipCallbackEffect(fx, b.group, name), name).toBe(false);
    expect(clipCallbackEffect(fx, null, 'knife_blood_squirt')).toBe(false);
    expect(asked).toEqual([['knife_blood_squirt', b.group], ['vomit_blood', b.group]]);
  });

  it('the page\'s own body: a callback its play crosses is drawn on its group; another kind of event, a hidden tab and no body draw nothing', () => {
    const listeners: Listener[] = [];
    const b = body([0, 0, 0], [0, 16, 0]);
    let group: Group | null = b.group, hidden = false;
    const asked: string[] = [];
    drawClipCallbacks(
      { onEvent: (l) => { listeners.push(l as unknown as Listener); return () => {}; }, bodyGroup: () => group },
      () => ({ run: (name: string) => { asked.push(name); return {} as never; } }), () => hidden,
    );
    const cross = (name: string): void => { for (const l of listeners) l({ kind: 'callback', clip: 'death_stand_head02', name, phase: 0.1 }); };
    cross('knife_blood_squirt');
    for (const l of listeners) l({ kind: 'play', clip: 'death_stand_head02' });
    hidden = true; cross('knife_blood_squirt'); hidden = false;
    group = null; cross('knife_blood_squirt');
    expect(asked).toEqual(['knife_blood_squirt']);
  });
});

const ID = 3;
const state = (alive = true): BodyState => ({
  id: ID, feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0,
  flags: alive ? BodyFlag.Alive : 0, stance: 0, landing: 0, jumps: 0,
  ground: 0, groundForward: 0, groundRight: 0, groundCls: -1, stickSnaps: 0,
  action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
  overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
  trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0, peek: 0, weapon: 255, slot: 0,
});

describe('another player\'s body (RemotePlayers)', () => {
  it('a callback its clip crosses reaches the page\'s hook with that body\'s group and its id; a footfall does not', () => {
    plays.length = 0;
    const remote = new RemotePlayers(new Scene());
    const got: [Object3D, string, number][] = [];
    remote.setClipCallbacks((group, name, id) => { got.push([group, name, id]); });
    remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
    (remote as unknown as { frame(dt: number, bodies: readonly BodyState[], camera: PerspectiveCamera): void }).frame(1 / 30, [state()], new PerspectiveCamera());
    expect(plays).toHaveLength(1);
    const group = (remote as unknown as { remotes: Map<number, { view: { group: Group } }> }).remotes.get(ID)!.view.group;
    for (const l of plays[0]!.listeners) l({ kind: 'callback', clip: 'death_stand_head02', name: 'knife_blood_squirt', phase: 0.1 });
    for (const l of plays[0]!.listeners) l({ kind: 'footfall' });
    expect(got).toEqual([[group, 'knife_blood_squirt', ID]]);
  });
});

/**
 * PR 1103's review (2026-12-14). The box's five reds in `remoteFootsteps.test.ts`: the body builders added a second
 * `play.onEvent` listener to every body, hook or none, where the footfall hook's contract is one listener a body and
 * none without a hook. One listener a body serves both hooks now, and a clip hook set after a body is made reaches it.
 */
describe('another player\'s body: one listener serves the footfall hook and the clip hook (PR 1103 review)', () => {
  const frame = (remote: RemotePlayers, bodies: BodyState[]): void =>
    (remote as unknown as { frame(dt: number, bodies: readonly BodyState[], camera: PerspectiveCamera): void }).frame(1 / 30, bodies, new PerspectiveCamera());
  const groupOf = (remote: RemotePlayers): Group => (remote as unknown as { remotes: Map<number, { view: { group: Group } }> }).remotes.get(ID)!.view.group;

  it('with both hooks a body has one listener: a callback reaches the clip hook, a footfall the footfall hook', () => {
    plays.length = 0;
    const steps: number[] = [], calls: string[] = [];
    const remote = new RemotePlayers(new Scene(), (id) => { steps.push(id); });
    remote.setClipCallbacks((_group, name) => { calls.push(name); });
    remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
    frame(remote, [state()]);
    expect(plays).toHaveLength(1);
    expect(plays[0]!.listeners).toHaveLength(1);
    for (const l of plays[0]!.listeners) l({ kind: 'callback', clip: 'death_stand_head02', name: 'knife_blood_squirt', phase: 0.1 });
    for (const l of plays[0]!.listeners) (l as (e: unknown) => void)({ kind: 'footfall', foot: 'right', position: [0, 0, 0] });
    expect(calls).toEqual(['knife_blood_squirt']);
    expect(steps).toEqual([ID]);
  });

  it('with neither hook nothing listens; a clip hook set after the body is made reaches it, once however often it is set', () => {
    plays.length = 0;
    const remote = new RemotePlayers(new Scene());
    remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
    frame(remote, [state()]);
    expect(plays[0]!.listeners).toHaveLength(0);
    const first: string[] = [], second: [Object3D, string, number][] = [];
    remote.setClipCallbacks((_group, name) => { first.push(name); });
    remote.setClipCallbacks((group, name, id) => { second.push([group, name, id]); });
    expect(plays[0]!.listeners).toHaveLength(1);
    for (const l of plays[0]!.listeners) l({ kind: 'callback', clip: 'death_stand_chest01', name: 'vomit_blood', phase: 0 });
    expect(first).toEqual([]);
    expect(second).toEqual([[groupOf(remote), 'vomit_blood', ID]]);
    remote.setClipCallbacks(null);
    for (const l of plays[0]!.listeners) l({ kind: 'callback', clip: 'death_stand_chest01', name: 'vomit_blood', phase: 0 });
    expect(second).toHaveLength(1);
  });

  // Codex C93 (2026-12-14): the original hands a recycled entity's node to its animations only with the entity's +0xe1
  // bit 5 (FUN_002b2310 D:L155553-155557; r0004 FUN_002b3d20 D4:L164137-164141), which CTCreate::Tick alone sets
  // (FUN_005dd990 D:L493188; r0004 D4:L535371) on the actors a zAnim create command makes: a player's body never has it,
  // so its respawn stops nothing. Only the port's destruction of the body object hands it on (BODY_GONE_EFFECTS_PLACEHOLDER).
  it('a body the page destroys -- its player gone -- is handed to the gone hook; its respawn and its death are not (FUN_002b2310: +0xe1 bit 5, D:L493188)', () => {
    plays.length = 0;
    const gone: Object3D[] = [];
    const remote = new RemotePlayers(new Scene());
    remote.setClipCallbacks(() => {}, (group) => { gone.push(group); });
    remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
    frame(remote, [state()]);
    const group = groupOf(remote);
    frame(remote, [state(false)]);
    expect(gone).toEqual([]);
    frame(remote, [state(true)]);                                  // dead to alive: a respawn, the same group drawn on
    expect(gone).toEqual([]);
    frame(remote, []);                                             // the player gone from the room
    expect(gone).toEqual([group]);
  });
});

/**
 * The hub review of 6bb85cf4fe, F2: a dead-to-alive change the PAGE makes -- the player's view's lead taking a body
 * back in time as the view switches away from it (`NetPage.povBodies`), a replay's seek back -- is no respawn: no time
 * passed, and a squirt under way would ride the living body. The body's drawn tick going back marks it (a live match's
 * ticks only go on): the body's rooted effects stop there (the gone hook). A browser adaptation (the original moves no
 * body back in time). A live respawn, its tick going on, stops nothing (C93's reading).
 */
describe('a body the page itself moves back from dead to alive: its blood stops (the drawn tick going back)', () => {
  const frameAt = (remote: RemotePlayers, alive: boolean, tick: number): void =>
    (remote as unknown as { frame(dt: number, bodies: readonly BodyState[], camera: PerspectiveCamera, real: number, drawnTick: number | null): void })
      .frame(1 / 30, [state(alive)], new PerspectiveCamera(), 1 / 30, tick);
  const groupOf = (remote: RemotePlayers): Group => (remote as unknown as { remotes: Map<number, { view: { group: Group } }> }).remotes.get(ID)!.view.group;

  it('alive drawn again at an earlier tick (the lead switch, a seek back): handed to the gone hook; a respawn at a later tick is not', () => {
    for (const [what, back, want] of [['moved back', 95, 1], ['a respawn', 400, 0]] as const) {
      plays.length = 0;
      const gone: Object3D[] = [];
      const remote = new RemotePlayers(new Scene());
      remote.setClipCallbacks(() => {}, (group) => { gone.push(group); });
      remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
      frameAt(remote, true, 100);
      remote.died(ID, 'death_stand_head02');
      for (let t = 102; t < 120; t += 2) frameAt(remote, false, t);
      expect(gone, `${what}: none while dead`).toEqual([]);
      frameAt(remote, true, back);
      expect(gone, what).toEqual(want ? [groupOf(remote)] : []);
    }
  });
});

describe('a replay seek stops the effects rooted on the bodies (Effects.stopRooted)', () => {
  it('every rooted run stops and its particles go; an unrooted run goes on', () => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(dataWith(SQUIRT));
    const camera = new PerspectiveCamera();
    const a = fx.run('knife_blood_squirt', { root: body([100, 0, 50], [0, 16, 0]).group })!;
    const b = fx.run('knife_blood_squirt', { root: body([-100, 0, 50], [0, 16, 0]).group })!;
    const c = fx.run('knife_blood_squirt', {})!;
    fx.update(1 / 30, camera);
    fx.update(0.05, camera);
    expect(live(fx)).toHaveLength(6);
    fx.stopRooted();
    expect([a.alive(), b.alive(), c.alive()]).toEqual([false, false, true]);
    expect(live(fx)).toHaveLength(2);
  });
});

/**
 * Codex C93 (2026-12-14): the page's own body is replaced too -- a side or type rebuild (`OwnBody.follow`), a new map
 * (`reset`) -- its group disposed; what is rooted on it is handed on before the dispose, as another's body's removal is
 * (BODY_GONE_EFFECTS_PLACEHOLDER: the port's object goes, so its effects go with it).
 */
describe('the page\'s own body replaced: its old view handed to the gone op before its dispose (OwnBody)', () => {
  it('a rebuild and a new map hand the old view on, then dispose it; a first body and an unchanged side hand nothing', () => {
    const log: string[] = [];
    const ops = {
      build: (b: unknown) => ({ of: b }), dispose: () => { log.push('dispose'); }, attach: () => undefined, hang: () => undefined,
      gone: (v: { of: unknown }) => { log.push(`gone ${String((v.of as { name: string }).name)}`); },
    } as unknown as OwnBodyOps<{ of: unknown }>;
    const own = new OwnBody(ops);
    const seal = { name: 'seal' } as never, terrorist = { name: 'terrorist' } as never;
    own.reset(seal);
    expect(log).toEqual([]);
    own.follow(seal);
    expect(log).toEqual([]);
    own.follow(terrorist);
    expect(log).toEqual(['gone seal', 'dispose']);
    own.reset(seal);
    expect(log).toEqual(['gone seal', 'dispose', 'gone terrorist', 'dispose']);
  });
});

/**
 * PR 1103's review: a body removed during its squirt left the run going against a disposed group. The original lets no
 * animation run on a node that goes: `CMission::RecycleEntity` (`FUN_002b2310` D:L155553-155557) hands the entity's node
 * to `FUN_0026ada0` (D:L115429-115445) -> `FUN_0026c240` (D:L116114-116139) -> `FUN_00270570` (D:L118735-118826), which
 * stops each animation using it that runs or still has a source going (D:L118749-118788) and removes its sources'
 * particles at once (`FUN_002707c0(anim, 1)` D:L118879-118884; the sources deleted D:L118807-118817, `FUN_0032a6b0`
 * D:L227179).
 */
describe('a body that goes takes the effects rooted on it (Effects.stopUsingNode; FUN_00270570)', () => {
  it('its squirt stops and its particles go at once; another body\'s and an unrooted run go on', () => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(dataWith(SQUIRT));
    const camera = new PerspectiveCamera();
    const a = body([100, 0, 50], [0, 16, 0]), b = body([-100, 0, 50], [0, 16, 0]);
    const ha = fx.run('knife_blood_squirt', { root: a.group })!, hb = fx.run('knife_blood_squirt', { root: b.group })!;
    const hc = fx.run('knife_blood_squirt', {})!;
    fx.update(1 / 30, camera);
    fx.update(0.05, camera);
    expect(live(fx)).toHaveLength(6);
    fx.stopUsingNode(a.group);
    expect(ha.alive()).toBe(false);
    expect(hb.alive()).toBe(true);
    expect(hc.alive()).toBe(true);
    expect(live(fx)).toHaveLength(4);
    for (const p of live(fx)) expect(Math.abs(p[0] - (100 - 1.256)), 'none of the gone body\'s left').toBeGreaterThan(1);
    fx.update(0.05, camera);
    expect(live(fx)).toHaveLength(8);                              // the other two emit on; the gone one's source is gone
    fx.stopUsingNode(new Group());                                 // a node nothing uses: nothing changes
    expect(live(fx)).toHaveLength(8);
  });

  it('a run started on the body again after it went is drawn there afresh (the bones looked up again)', () => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(dataWith(SQUIRT));
    const camera = new PerspectiveCamera();
    const a = body([100, 0, 50], [0, 16, 0]);
    fx.run('knife_blood_squirt', { root: a.group });
    fx.update(1 / 30, camera);
    fx.stopUsingNode(a.group);
    const head = new Bone(); head.name = 'head'; head.position.set(0, 9, 0);
    a.group.remove(a.group.children[0]!);                          // the copy rebuilt: new bones under the same group
    a.group.add(head);
    fx.run('knife_blood_squirt', { root: a.group });
    fx.update(1 / 30, camera);
    fx.update(0.05, camera);
    expect(live(fx)).toHaveLength(2);
    for (const p of live(fx)) near(p, [100 - 1.256, 9 + 1.4, 50], 'the new head');
  });

  it('the last hop: the squirt\'s particles are drawn by a visible batch under the effects\' object, the one the page adds to its scene (matchFirearm `scene.add(effects.object)`)', () => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(dataWith(SQUIRT));
    const camera = new PerspectiveCamera();
    camera.position.set(100, 16, 120);
    camera.updateMatrixWorld();
    fx.run('knife_blood_squirt', { root: body([100, 0, 50], [0, 16, 0]).group });
    fx.update(1 / 30, camera);
    fx.update(0.05, camera);
    expect(live(fx)).toHaveLength(2);
    const drawn: number[] = [];
    fx.object.traverse((o) => {
      const m = o as unknown as { isMesh?: boolean; visible: boolean; geometry?: { drawRange: { count: number } } };
      if (m.isMesh && m.visible && o.parent?.name === 'particles' && m.geometry) drawn.push(m.geometry.drawRange.count);
    });
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(2 * 6);   // two quads' six indices each
  });

  /**
   * Codex C93b-2 (the third read of 790ac4c979), NOT a parity fault: the disc's squirt switches its source off after its
   * 0.5 s wait and ends there, its last sparks falling on. The original's node stop takes a finished animation only
   * while one of its sources is active or draining (`FUN_00270570` D:L118749-118772; `FUN_002707c0` the same test,
   * D:L118847-118866), and the run's end drains only a source active then (D:L118555-118567, the drain mark
   * `FUN_00329ab0` D:L226749-226755); switching a source off marks no drain and removes none of its particles
   * (`FUN_00329ac0` D:L226758-226779). So a body that goes after the switch-off leaves those sparks to fall out their
   * lives -- as `ParticleGeometry.holds` answers for an emitter switched off -- while a run still going (switched off,
   * not ended) takes them with it (`FUN_002707c0` D:L118879-118884).
   */
  it('the squirt switched off and ended before the body goes: its last sparks fall on, as the original\'s node stop leaves them; switched off but still running: they go', () => {
    const emitOp = (SQUIRT as unknown as { sequences: { ops: { op: string; source?: object }[] }[] }).sequences[0]!.ops[0]!;
    const switched = (runsOn: boolean): EffectProgram => ({ ...SQUIRT, sequences: [{ name: 'NA', activation: 1, ops: [
      emitOp,
      { op: 'wait', seconds: 0.5, range: 0, frames: null },
      { op: 'particles', source: { ...emitOp.source, setActive: false } },
      ...(runsOn ? [{ op: 'wait', seconds: 60, range: 0, frames: null }] : []),
    ] }] } as unknown as EffectProgram);
    for (const runsOn of [false, true]) {
      const fx = new Effects(() => 0.5, () => {});
      fx.setData(dataWith(switched(runsOn)));
      const camera = new PerspectiveCamera();
      const a = body([100, 0, 50], [0, 16, 0]);
      const h = fx.run('knife_blood_squirt', { root: a.group })!;
      fx.update(1 / 30, camera);
      for (let k = 0; k < 14; k++) fx.update(0.05, camera);            // past the 0.5 s wait: the source switched off
      expect(h.alive(), `runs on: ${runsOn}`).toBe(runsOn);
      const sparks = live(fx).length;
      expect(sparks, 'its sparks still falling').toBeGreaterThan(0);
      fx.update(0.05, camera);
      expect(live(fx).length, 'switched off: no more emitted').toBe(sparks);
      fx.stopUsingNode(a.group);
      expect(live(fx).length, runsOn ? 'a run still going: its sparks go' : 'ended switched off: its sparks fall on').toBe(runsOn ? 0 : sparks);
    }
  });

  it('a round\'s end stops the squirt and every live particle (Effects.clearRound; ROUND_END_EFFECTS_READING)', () => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(dataWith(SQUIRT));
    const camera = new PerspectiveCamera();
    const h = fx.run('knife_blood_squirt', { root: body([100, 0, 50], [0, 16, 0]).group })!;
    fx.update(1 / 30, camera);
    fx.update(0.05, camera);
    expect(live(fx)).toHaveLength(2);
    fx.clearRound();
    expect(h.alive()).toBe(false);
    fx.update(0.05, camera);
    expect(live(fx)).toHaveLength(0);
  });
});

/**
 * PR 1103's review: with a root that holds no node of a reference's name the port always looked in the world; the
 * original does so only where the reference's search mode allows (`FUN_0026f4e0` D:L118199-118203): its bits 19-21
 * (`ZAnimNodeRef.search`) other than 1, the reference being the root's, or the program having no root reference.
 * `./effectData` carries each reference's mode (`SearchedProgram.nodeSearch`).
 */
describe('a reference the root does not hold: the world only where its search allows (FUN_0026f4e0 D:L118199-118203)', () => {
  /** SQUIRT with its source's node named `camera` -- a node the world holds and no body does. */
  const atCamera = (search: number[] | undefined): SearchedProgram => ({ ...SQUIRT, nodes: ['NA', 'dummy_node', 'camera'], ...(search ? { nodeSearch: search } : {}) });
  const placed = (program: SearchedProgram, rooted: boolean): V3[] => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(dataWith(program));
    const camera = new PerspectiveCamera();
    camera.position.set(500, 0, 0);
    camera.updateMatrixWorld();
    fx.update(0, camera);
    fx.run('knife_blood_squirt', rooted ? { root: body([100, 0, 50], [0, 16, 0]).group } : {});
    fx.update(1 / 30, camera);
    fx.update(0.05, camera);
    return live(fx);
  };
  const AT_CAMERA: V3 = [500 - 1.256, 1.4, 0], UNPLACED: V3 = [-1.256, 1.4, 0];

  it('search 1 under a root: no node -- not the world\'s -- so the source sits at its offset alone', () => {
    const got = placed(atCamera([0, 0, 1]), true);
    expect(got).toHaveLength(2);
    for (const p of got) near(p, UNPLACED, 'search 1');
  });

  it('another search mode, a program read by hand (no modes) and a run with no root look in the world as before', () => {
    for (const [what, program, rooted] of [['search 0', atCamera([0, 0, 0]), true], ['search 3', atCamera([0, 0, 3]), true], ['no modes', atCamera(undefined), true], ['no root', atCamera([0, 0, 1]), false]] as const) {
      const got = placed(program, rooted);
      expect(got, what).toHaveLength(2);
      for (const p of got) near(p, AT_CAMERA, what);
    }
  });

  it('a program with no root reference (root 0) looks in the world even at search 1', () => {
    const got = placed({ ...atCamera([0, 0, 1]), root: 0 }, true);
    for (const p of got) near(p, AT_CAMERA, 'root 0');
  });
});

const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const HAVE = !!(MP2 && PACK && READERC);
const REST: MoverSnapshot = {
  vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: false, landing: null, jumps: 0, stance: 'stand',
  ground: { state: 'idle', forward: 0, right: 0, cls: -1 }, action: null,
};

describe.skipIf(!HAVE)(`a death clip played as the page plays it (deathPose on the animator)${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const HEADS = ['death_stand_head01', 'death_stand_head02', 'death_stand_head03', 'death_stand_head04'];
  const names = [...HEADS, 'death_crouch_head01', 'death_stand_chest01', 'death_stand_stomach01'];
  // BL-7 (`tools/test/skipIfFactories.test.ts`): read at a case's first call, never at collection.
  let clipsRead: ReturnType<typeof clipsFromPack> | null = null, tableRead: ReturnType<typeof motionTableFromArchive> = null;
  const clips = (): ReturnType<typeof clipsFromPack> => (clipsRead ??= clipsFromPack(PACK!, names));
  const table = (): ReturnType<typeof motionTableFromArchive> => (tableRead ??= motionTableFromArchive(READERC!));
  /** The blood callbacks a clip's death crosses, each with the seconds into the death it was crossed at. */
  const blood = (name: string, from = 0): { name: string; at: number }[] => {
    const sk = simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!.skeleton;
    const anim = new Animator(sk, clips(), table());
    const got: { name: string; at: number }[] = [];
    let t = from;
    anim.onEvent((e: AnimEvent) => { if (e.kind === 'callback' && CALLBACK_DRAWN_READING.has(e.name)) got.push({ name: e.name, at: t }); });
    const playClips = { clips: clips(), table: [...table()!] };
    for (; t <= from + 6; t += 1 / 60) anim.step(1 / 60, { ...REST, traversal: deathPose(name, t, playClips) });
    return got;
  };

  it('each standing head-shot death crosses knife_blood_squirt once, a tenth of the way into its clip', () => {
    for (const name of HEADS) {
      const row = table()!.get(name)!;
      expect(row.callbacks.find((c) => c.name === 'knife_blood_squirt')?.time, name).toBeCloseTo(0.1, 6);   // a phase: at most 1 (research 77 section 7)
      const got = blood(name);
      expect(got.map((g) => g.name), name).toEqual(['knife_blood_squirt']);
      expect(row.playback, name).not.toBeNull();                       // a death clip's row carries its length
      const seconds = row.playback!;
      expect(got[0]!.at, name).toBeGreaterThan(0.08 * seconds);
      expect(got[0]!.at, name).toBeLessThan(0.13 * seconds);
    }
  });

  it('the chest death crosses vomit_blood at its start; a crouched head shot and a stomach death cross neither', () => {
    expect(blood('death_stand_chest01').map((g) => g.name)).toEqual(['vomit_blood']);
    expect(blood('death_crouch_head01')).toEqual([]);
    expect(blood('death_stand_stomach01')).toEqual([]);
  });

  it('a body first seen already a second dead (a late joiner\'s, a kept death) crosses none: the squirt is the moment\'s', () => {
    expect(blood('death_stand_head02', 1)).toEqual([]);
  });

  /**
   * Codex C93 (2026-12-14): the page poses a death by its clock, so its first key is already past 0 -- the remote copy's
   * `deadFor` is stepped before it is posed (`RemotePlayers.frame`), the page's own reads the wall clock since the kill
   * (`NetPage`) -- and the animator took a new move's first key as both ends of its crossing, so `vomit_blood` at phase 0
   * was never crossed. The original crosses from the phase before the tick's advance (`FUN_0057a330` D:L438871, the
   * advance D:L438901, the phase after D:L438995, `FUN_0028c9e0(before, after)` D:L439009; `FUN_0028c7c0` inclusive,
   * D:L134339-134343), a fresh death clip's from its start. Here the remote path end to end: the copy's own frames, their
   * keys fed to the page's animator at the frames' step.
   */
  const remoteDeath = (clip: string, how: 'heard' | 'joined', dt = 1 / 30): { name: string; at: number }[] => {
    plays.length = 0;
    const remote = new RemotePlayers(new Scene());
    remote.setClips({ clips: clips(), table: [...table()!] });
    remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
    const step = (alive: boolean): void =>
      (remote as unknown as { frame(dt: number, bodies: readonly BodyState[], camera: PerspectiveCamera): void }).frame(dt, [state(alive)], new PerspectiveCamera());
    if (how === 'heard') { step(true); remote.died(ID, clip); } else remote.hydrateCorpse(ID, clip, 1.5);
    for (let i = 0; i < 45; i++) step(false);
    const sk = simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!.skeleton;
    const anim = new Animator(sk, clips(), table());
    const got: { name: string; at: number }[] = [];
    let i = 0;
    anim.onEvent((e: AnimEvent) => { if (e.kind === 'callback' && CALLBACK_DRAWN_READING.has(e.name)) got.push({ name: e.name, at: i }); });
    const keys = plays[0]!.traversals.filter((t): t is NonNullable<MoverSnapshot['traversal']> => t !== null);
    expect(keys.length, `${clip} ${how}: the death posed`).toBeGreaterThan(30);
    for (; i < keys.length; i++) anim.step(dt, { ...REST, traversal: keys[i]! });
    return got;
  };

  it('another\'s live death: its first key a step in (deadFor 1/30), vomit_blood crossed once at it; the head death\'s squirt once (the remote path)', () => {
    expect(remoteDeath('death_stand_chest01', 'heard')).toEqual([{ name: 'vomit_blood', at: 0 }]);
    expect(remoteDeath('death_stand_head02', 'heard').map((g) => g.name)).toEqual(['knife_blood_squirt']);
  });

  /**
   * The delta review of fe2b66d431, D-F2: a replay's seek re-lays each corpse at its age at the target (`hydrateCorpse` on
   * a copy kept), so a seek back INSIDE a death took the kept animator's key back: it fired the squirt backwards at the
   * seek frame, then again forward. A death clip's callbacks cross forward only (the original plays a death forward): a
   * key that goes back fires nothing and re-arms the crossing from the new key, so playing on fires each callback once,
   * as a fresh viewing. Steps: `alive`, a heard `kill`, `dead` frames, a seek's re-lay `at` an age.
   */
  // C93b-1: `clips` delivers the page's clips then (`late.clips`: none until it), as the test room's late load does.
  // LATER 939 with C93b-1: `away` frames draw no body (the copy removed, its death kept), the next frame rebuilds it.
  type Op = { alive: number } | { kill: string } | { dead: number } | { at: [string, number] } | { clips: true } | { away: number };
  /** `late.clips`: no clips until a `clips` op; `late.animFrom`: the body's animator first steps at that frame (built late). */
  const remoteRun = (ops: readonly Op[], dt = 1 / 30, late: { clips?: boolean; animFrom?: number } = {}): { name: string; at: number }[] & { seekAt: number[] } => {
    plays.length = 0;
    const remote = new RemotePlayers(new Scene());
    if (!late.clips) remote.setClips({ clips: clips(), table: [...table()!] });
    remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
    const step = (alive: boolean | null): void =>
      (remote as unknown as { frame(dt: number, bodies: readonly BodyState[], camera: PerspectiveCamera): void }).frame(dt, alive === null ? [] : [state(alive)], new PerspectiveCamera());
    let frames = 0;
    const seekAt: number[] = [];
    for (const op of ops) {
      if ('alive' in op) for (let i = 0; i < op.alive; i++, frames++) step(true);
      else if ('kill' in op) remote.died(ID, op.kill);
      else if ('dead' in op) for (let i = 0; i < op.dead; i++, frames++) step(false);
      else if ('clips' in op) remote.setClips({ clips: clips(), table: [...table()!] });
      else if ('away' in op) for (let i = 0; i < op.away; i++) step(null);
      else { seekAt.push(frames); remote.hydrateCorpse(ID, op.at[0], op.at[1]); }
    }
    const sk = simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!.skeleton;
    const got = [] as unknown as { name: string; at: number }[] & { seekAt: number[] };
    got.seekAt = seekAt;
    let i = 0;
    const fresh = (): Animator => {
      const a = new Animator(sk, clips(), table());
      a.onEvent((e: AnimEvent) => { if (e.kind === 'callback' && CALLBACK_DRAWN_READING.has(e.name)) got.push({ name: e.name, at: i }); });
      return a;
    };
    let anim = fresh();
    // Every frame's key as the play read it: a living frame's none (the mover's own play); a respawn's frame a new
    // animator, as `Play.respawn` rebuilds it; a copy rebuilt (LATER 939: a new Play) its own new animator, its keys after.
    for (const [n, play] of plays.entries()) {
      if (n > 0) anim = fresh();
      for (let k = 0; k < play.traversals.length; k++, i++) {
        if (i < (late.animFrom ?? 0)) continue;
        if (play.respawnAt.includes(k)) anim = fresh();
        const key = play.traversals[k] as NonNullable<MoverSnapshot['traversal']> | null;
        anim.step(dt, { ...REST, ...(key ? { traversal: key } : {}) });
      }
    }
    return got;
  };

  it('a replay seek back INSIDE a death (the corpse re-laid at 0.15 s from 0.83 s): no squirt at the seek frame; one at its moment after it', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_head02' }, { dead: 25 }, { at: ['death_stand_head02', 0.15] }, { dead: 30 }]);
    const seek = 2 + 25;
    expect(got.map((g) => g.name)).toEqual(['knife_blood_squirt', 'knife_blood_squirt']);   // the first viewing's, the second's
    expect(got[0]!.at).toBeLessThan(seek);
    expect(got[1]!.at, 'not at the seek frame').toBeGreaterThan(seek);
    expect(got[1]!.at - seek, 'at its moment: 0.37 s less the 0.15 s re-laid, in 1/30 s frames').toBeGreaterThanOrEqual(5);
  });

  it('a seek back across the kill, then played on: one roll before, one after, no double', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_chest01' }, { dead: 10 }, { alive: 3 }, { kill: 'death_stand_chest01' }, { dead: 10 }]);
    expect(got.map((g) => g.name)).toEqual(['vomit_blood', 'vomit_blood']);
  });

  it('a seek forward inside a death (0.6 s to 1.5 s): nothing fired again', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_head02' }, { dead: 18 }, { at: ['death_stand_head02', 1.5] }, { dead: 20 }]);
    expect(got.map((g) => g.name)).toEqual(['knife_blood_squirt']);
  });

  it('a late joiner\'s corpse (hydrateCorpse, 1.5 s dead) crosses neither: the death happened before he came', () => {
    expect(remoteDeath('death_stand_chest01', 'joined')).toEqual([]);
    expect(remoteDeath('death_stand_head02', 'joined')).toEqual([]);
  });

  /**
   * Codex C93b-1 (the third read of 790ac4c979): a heard death's start was cleared on the copy's first dead frame whether
   * or not that frame posed a key (`RemotePlayers.frame`), so a death heard before the page's clips came (the test room
   * loads them late) -- or before the body's animator was built -- lost its phase-0 crossing: `vomit_blood` never rolled.
   * The original's pushed death clip crosses from 0 on its first advancing tick however late (research 91 s23.2;
   * `FUN_0028c7c0` D:L134311-134372, `FUN_0028c9e0` D:L134402-134445). The start is spent only when an animator takes it.
   */
  it('another\'s death heard before the page\'s clips came: vomit_blood rolled once, on the first key posed after they came', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_chest01' }, { dead: 6 }, { clips: true }, { dead: 30 }], 1 / 30, { clips: true });
    expect([...got]).toEqual([{ name: 'vomit_blood', at: 2 + 6 }]);
  });

  it('another\'s head-shot death heard before the clips came, which come past the squirt\'s moment: the squirt once, on that first key', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_head02' }, { dead: 15 }, { clips: true }, { dead: 30 }], 1 / 30, { clips: true });
    expect([...got]).toEqual([{ name: 'knife_blood_squirt', at: 2 + 15 }]);
  });

  it('another\'s death whose body\'s animator first steps at the fourth posed key (built late): vomit_blood rolled once, there', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_chest01' }, { dead: 30 }], 1 / 30, { animFrom: 2 + 3 });
    expect([...got]).toEqual([{ name: 'vomit_blood', at: 2 + 3 }]);
  });

  /**
   * LATER 939 with C93b-1 (the whole-suite box's red at 376f6ee0dd, remoteDeath's root-travel twin): a copy rebuilt while
   * dead keeps its death's token (`keptDeaths`), so it draws as the twin never rebuilt. A token an animator took crosses
   * nothing again on the rebuilt copy's new animator; one never taken -- no key posed before the rebuild -- is crossed by
   * the first key the rebuilt copy's animator steps.
   */
  it('a copy rebuilt while dead (its seat\'s body away and back) after its first key was stepped: vomit_blood once, none again on the rebuilt copy', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_chest01' }, { dead: 3 }, { away: 5 }, { dead: 30 }]);
    expect(plays.length, 'the copy rebuilt: a second Play').toBe(2);
    expect([...got]).toEqual([{ name: 'vomit_blood', at: 2 }]);
  });

  it('a death heard before the clips came, its copy rebuilt before any key was posed: vomit_blood once, on the rebuilt copy\'s first key', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_chest01' }, { dead: 3 }, { away: 5 }, { clips: true }, { dead: 30 }], 1 / 30, { clips: true });
    expect(plays.length, 'the copy rebuilt: a second Play').toBe(2);
    expect([...got]).toEqual([{ name: 'vomit_blood', at: 2 + 3 }]);
  });

  /**
   * Codex C93b-3 (the third read of 790ac4c979): a replay seek FORWARD inside a death, from before the squirt's moment
   * to past it (0.17 s re-laid at 0.8 s), kept the animator's old phase, so the seek's first key crossed the skipped
   * squirt at the destination. A seek's re-lay is a fresh viewing (a browser adaptation, as the seek back, D-F2): its
   * first key crosses nothing behind it, whichever way the playhead went.
   */
  it('a replay seek forward inside a death across the squirt\'s moment (0.17 s re-laid at 0.8 s): no squirt, at the seek frame or after', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_head02' }, { dead: 5 }, { at: ['death_stand_head02', 0.8] }, { dead: 20 }]);
    expect(got.map((g) => g.name)).toEqual([]);
  });

  it('a replay seek forward inside a death short of the squirt\'s moment (0.1 s re-laid at 0.25 s): the squirt once, at its moment after the seek', () => {
    const got = remoteRun([{ alive: 2 }, { kill: 'death_stand_head02' }, { dead: 3 }, { at: ['death_stand_head02', 0.25] }, { dead: 20 }]);
    expect(got.map((g) => g.name)).toEqual(['knife_blood_squirt']);
    expect(got[0]!.at, 'not at the seek frame').toBeGreaterThan(got.seekAt[0]!);
  });
});

const DISC = process.env.SOCOM_DISC;
const HAVE_MP2 = !!DISC && existsSync(resolve(DISC, 'RUN/MP2.ZDB'));

describe.skipIf(!HAVE_MP2)(`the head shot's squirt on the game's data${HAVE_MP2 ? '' : ' (SOCOM_DISC with RUN/MP2.ZDB absent)'}`, () => {
  let loaded: Promise<EffectData> | null = null;
  const disc = (): Promise<EffectData> => loaded ??= effectsFromDisc(new FsAssetSource(DISC as string), 'RUN/MP2.ZDB', 'MP2');

  it('vomit_blood: the chest death\'s, three times in ten (its coin), from the head', async () => {
    const d = await disc();
    const emitted = (coin: number): number => {
      const fx = new Effects(() => coin, () => {});
      fx.setData({ ...d, ambient: [] });
      const camera = new PerspectiveCamera();
      camera.position.set(100, 16, 120);
      camera.updateMatrixWorld();
      fx.update(0, camera);
      const b = body([100, 0, 50], [0, 16, 0]), before = fx.stats().emitted;
      expect(clipCallbackEffect(fx, b.group, 'vomit_blood')).toBe(true);
      for (let i = 0; i < 30; i++) fx.update(1 / 60, camera);
      for (const p of live(fx)) expect(Math.hypot(p[0] - 100, p[2] - 50)).toBeLessThan(8);   // about the head, not the world's origin
      return fx.stats().emitted - before;
    };
    expect(emitted(0.1)).toBeGreaterThan(100);                     // the coin under 0.3: 15 every 0.01 s
    expect(emitted(0.5)).toBe(0);                                  // over it: nothing
  }, 60_000);

  it('knife_blood_squirt: on `head`, two particles every 0.05 s for half a second, each born at the head; its bitmap loaded', async () => {
    const d = await disc();
    const program = d.programs.find((p) => p.name === 'knife_blood_squirt')!;
    expect(program.nodes).toEqual(['NA', 'dummy_node', 'head']);
    expect(program.nodes[program.root]).toBe('dummy_node');
    const source = program.sequences[0]!.ops.find((o) => o.op === 'particles') as { source: { node: number; follow: boolean; perEvent: number; interval: number; offset: number[]; texture: string } };
    expect(source.source).toMatchObject({ node: 2, follow: true, perEvent: 2 });
    expect(source.source.interval).toBeCloseTo(0.05, 6);
    source.source.offset.forEach((v, i) => expect(v).toBeCloseTo([-1.256, 1.4, 0][i]!, 3));
    expect(new Set(d.textures.map(([name]) => name)).has(source.source.texture.toLowerCase())).toBe(true);
    expect(d.programs.some((p) => p.name === 'vomit_blood' && p.nodes.includes('head'))).toBe(true);
    // PR 1103's review: each program's `head` is searched under the root only (mode 1), parent byte 0 (FUN_0026f4e0
    // D:L118191, D:L118199-118203): no world fallback for either drawn program.
    for (const name of CALLBACK_DRAWN_READING) {
      const p = d.programs.find((x) => x.name === name) as SearchedProgram;
      expect(p.nodeSearch, name).toEqual([0, 0, 1]);
      expect(p.root, name).toBe(1);
    }

    const fx = new Effects(() => 0.5, () => {});
    fx.setData({ ...d, ambient: [] });
    const camera = new PerspectiveCamera();
    camera.position.set(100, 16, 120);
    camera.updateMatrixWorld();
    fx.update(0, camera);
    const b = body([100, 0, 50], [0, 16, 0]);
    const before = fx.stats().emitted;
    expect(clipCallbackEffect(fx, b.group, 'knife_blood_squirt')).toBe(true);
    expect(fx.stats().played['knife_blood_squirt']).toBe(1);
    fx.update(1 / 600, camera);                                    // the source's first tick: its place recorded, nothing yet
    fx.update(0.06, camera);                                       // the first event's two (the interval is float32's 0.05), just born
    const born = live(fx);
    expect(born).toHaveLength(2);
    for (const p of born) expect(Math.hypot(p[0] - (100 - 1.256), p[1] - 17.4, p[2] - 50)).toBeLessThan(1.5);
    for (let i = 0; i < 26; i++) fx.update(1 / 60, camera);        // to just under the half second
    const half = fx.stats().emitted - before;
    expect(half).toBeGreaterThanOrEqual(16);                       // two every 0.05 s
    expect(half).toBeLessThanOrEqual(20);
    for (let i = 0; i < 60; i++) fx.update(1 / 60, camera);        // switched off at 0.5 s: no more, and the last have died
    expect(fx.stats().emitted - before).toBeLessThanOrEqual(half + 2);
    expect(live(fx)).toHaveLength(0);
  }, 60_000);
});
