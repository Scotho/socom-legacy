// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { launchGrenade, M67, type EffectOp, type EffectProgram, type ThrowableRecord } from '@s2u/scene';
import { GrenadeCore } from '../src/grenadeCore';
import { TICK_HZ, type ScenePresentationWire, type SceneProjectileWire } from '../src/net/protocol';
import { groundGrid, packGround } from '../src/mover';
import { emptyFold, foldedJoin, foldEvent } from '../src/replay/fold';
import { advanceSceneProjectile, boundedPresentation, SCENE_WIRE_BOUNDS_ADAPTATION as B, sceneProjectileWire } from '../src/sceneProjectile';
import { bareMeta, WorldState } from '../src/worldState';

/**
 * SCENE_WIRE_BOUNDS_ADAPTATION: a host's -- or a recording's -- journal and rocket phases bounded before a page does any
 * work on them. `1e999` is legal JSON and reads as Infinity, so an age, a timer or a tick can ask for a loop with no end.
 */
const ROCKET: ThrowableRecord = { ...M67, id: 186, name: 'SYN_RPG', ammo: 'SYN_RPG Ammo', muzzleVelocity: 400, acceleration: 980, impact: true, armingDistance: 100, fuse: 20, removal: 20.1 };
const phase = (pid: number, tick = 10): SceneProjectileWire => sceneProjectileWire(pid, 0, launchGrenade([10, 100, 20], [0, 0, -1], ROCKET), ROCKET.name, ROCKET.ammo, tick, 0);
const core = () => { const c = new GrenadeCore({ grid: () => null, snapshot: () => null, view: () => 'third', online: () => true }); c.setRounds([ROCKET]); return c; };
const program = (name: string, ops: EffectOp[], loop = false): EffectProgram => ({ name, root: 1, flags: 0xa2, nodes: ['NA', 'aircraft'], sequences: [{ name: 'main', activation: loop ? 0 : 1, ops }] });
/** A world whose one radio's flight never ends (a long wait), counting the ticks a rebuild steps it. */
function setup() {
  const wait: EffectOp = { op: 'wait', seconds: 1e9, range: 0, frames: null };
  const programs = [program('radio', [{ op: 'call', anim: 'flight' }]), program('flight', [{ op: 'siScript', subs: [] }, wait])];
  const meta = { ...bareMeta('SYN'), actions: [{ node: 'radio', type: 'SWITCH' as const, typeCode: 2, valve: 'radio', anims: ['radio'], team: null, range: 30, elevation: -1, points: 0, bitmap: '', path: 'worldmodel/a', at: [0, 0, 0] as [number, number, number] }],
    scene: { destructibles: [], programs: programs.map((p) => ({ program: p, search: [0, 0] })) } };
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
  const world = new WorldState(meta, ground, groundGrid(ground)); world.applyInitial();
  let ticks = 0; const inner = world as unknown as { advancePresentation(dt: number): void };
  const own = inner.advancePresentation.bind(world);
  inner.advancePresentation = (dt) => { if (++ticks > 200_000) throw new Error('a rebuild with no end'); own(dt); };
  return { world, ticks: () => ticks };
}
const wire = (text: string): ScenePresentationWire => JSON.parse(text) as ScenePresentationWire;
const tree = (id: number, age: string): string => `{"id":${id},"action":0,"age":${age},"valves":[]}`;

describe('the journal', () => {
  it.each(['1e999', '-1e999', '1e12', '-1', '"5"', 'null'])('an age of %s is no aircraft in flight: its tree is not laid, and the rebuild ends', (age) => {
    const { world, ticks } = setup();
    world.hydratePresentation(wire(`{"valves":[],"actions":[${tree(1, age)}]}`));
    expect(world.running('flight')).toBe(false);
    expect(ticks()).toBe(0);
    world.hydratePresentation(wire(`{"valves":[],"actions":[${tree(1, age)}]}`), 0);
    expect(world.running('flight')).toBe(false);
  });

  it('a gap of 1e999 on a tree already running is not stepped either; a sound age is laid as it was', () => {
    const { world, ticks } = setup();
    world.hydratePresentation(wire(`{"valves":[],"actions":[${tree(1, '1')}]}`));
    expect(world.running('flight')).toBe(true);
    const held = ticks();
    expect(held).toBeGreaterThanOrEqual(TICK_HZ); expect(held).toBeLessThanOrEqual(TICK_HZ + 1);
    world.hydratePresentation(wire(`{"valves":[],"actions":[${tree(1, '1e999')}]}`));
    expect(ticks()).toBe(held);
  });

  it('counts: at most `trees` trees (the newest) and `valves` valves, each a name and a finite number', () => {
    const many = { valves: Array.from({ length: B.valves + 50 }, (_, i) => [`v${i}`, i]), actions: Array.from({ length: 500 }, (_, i) => ({ id: i + 1, action: 0, age: 1, valves: [['a', 1], ['b', Infinity], [3, 4], null] })) } as unknown as ScenePresentationWire;
    const kept = boundedPresentation(many);
    expect(kept.actions).toHaveLength(B.trees);
    expect(kept.actions.at(-1)!.id).toBe(500);
    expect(kept.valves).toHaveLength(B.valves);
    expect(kept.actions[0]!.valves).toEqual([['a', 1]]);
    for (const bad of [null, undefined, 7, {}, { valves: 3, actions: 'x' }, { valves: [], actions: [null, { id: 'x' }] }]) expect(boundedPresentation(bad as never)).toEqual({ valves: [], actions: [] });
  });
});

describe('the rounds in the air', () => {
  it('a gap past the bound, or no number, leaves the round out without stepping it', () => {
    for (const tick of [1e15, Infinity]) expect(advanceSceneProjectile({ ...phase(1), fuse: 1e300, removal: 1e300 }, ROCKET, tick).g.state).toBe('removed');
    expect(advanceSceneProjectile({ ...phase(1), tick: -Infinity, fuse: 1e300, removal: 1e300 }, ROCKET, 10).g.state).toBe('removed');
    expect(advanceSceneProjectile(phase(1), ROCKET, 40).frame).toBeGreaterThan(10);       // the ordinary one is stepped as before
  });

  it('a phase with a number that is none, live or in a join, is not drawn; the counts are bounded', () => {
    const c = core();
    const bad: Partial<SceneProjectileWire>[] = [{ fuse: Infinity }, { removal: NaN }, { age: Infinity }, { frame: Infinity }, { tick: Infinity }, { carry: Infinity }, { pos: [0, Infinity, 0] }, { vel: [1, 2] as never }, { launch: null as never }, { state: 'gone' as never }, { pid: 1.5 }];
    for (const b of bad) c.sceneProjectile({ ...phase(1), ...b });
    c.hydrateSceneProjectiles(bad.map((b, i) => ({ ...phase(i + 2), ...b })), 12);
    expect(c.stats().live).toEqual([]);
    c.hydrateSceneProjectiles(Array.from({ length: 1000 }, (_, i) => phase(i + 1)), 12);
    expect(c.stats().live).toHaveLength(B.rounds);
    c.sceneProjectile(phase(5000));
    expect(c.stats().live).toHaveLength(B.rounds);
  });
});

it('a recording with a bad journal or phase folds and seeks: nothing of it is laid, nothing throws', () => {
  const s = emptyFold();
  foldEvent(s, { type: 'action', action: 0, by: 2, presentation: { valves: 1, actions: null } } as never, 10, TICK_HZ);
  foldEvent(s, { type: 'sceneProjectile', projectile: { ...phase(1), fuse: Infinity } } as never, 10, TICK_HZ);
  foldEvent(s, { type: 'sceneProjectile', projectile: phase(2) } as never, 10, TICK_HZ);
  const join = foldedJoin(s, 20, TICK_HZ, []).welcome.join!;
  expect(join.scenePresentation ?? { actions: [] }).toMatchObject({ actions: [] });
  expect(join.sceneProjectiles?.map((p) => p.pid)).toEqual([2]);
});
