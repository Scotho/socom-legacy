// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Group, Vector3 } from 'three';
import { GAME_FRAME_DT, launchGrenade, M67, stepGrenade, type ThrowableRecord } from '@s2u/scene';
import { GrenadeCore } from '../src/grenadeCore';
import { GrenadeThrower } from '../src/grenade';
import { TICK_HZ, type SceneProjectileWire } from '../src/net/protocol';
import { advanceSceneProjectile, newerScenePhase, sceneGrenadeOf, sceneProjectileWire } from '../src/sceneProjectile';

/**
 * Protocol 24 (lane MAPS, Sandstorm piece 5; research 174 section 11.6; `SCENE_FLIGHT_WIRE_ADAPTATION`): the page's copy
 * of a scene round the room flies. Laid at a phase, replaced by a newer one, flown on its own clock between phases, taken
 * away at 'detonated' with NO blast of its own (the room's `sceneRound` draws the blast); a join's set laid silently,
 * each brought to the welcome's tick. A synthetic rocket record (the page holds it by name, as `KitTable.rounds`).
 */
const ROCKET: ThrowableRecord = { ...M67, id: 186, name: 'SYN_RPG', ammo: 'SYN_RPG Ammo', muzzleVelocity: 400, acceleration: 980,
  impact: true, armingDistance: 100, fuse: 20, removal: 20.1 };
const core = (): GrenadeCore => {
  const c = new GrenadeCore({ grid: () => null, snapshot: () => null, view: () => 'third', online: () => true });
  c.setRounds([ROCKET]);
  return c;
};
const phase = (pid: number, frame: number, tick: number, carry = 0, dir: [number, number, number] = [0, 0, -1]): SceneProjectileWire => {
  const g = launchGrenade([10, 100, 20], dir, ROCKET);
  for (let i = 0; i < frame; i++) stepGrenade(g, GAME_FRAME_DT, () => []);
  return sceneProjectileWire(pid, frame, g, ROCKET.name, ROCKET.ammo, tick, carry);
};

describe('the phase helpers', () => {
  it('a phase is the kernel state again, deep-copied; advancing it is the kernel on the room clock', () => {
    const g = launchGrenade([10, 100, 20], [0, 0, -1], ROCKET);
    for (let i = 0; i < 7; i++) stepGrenade(g, GAME_FRAME_DT, () => []);
    const p = sceneProjectileWire(3, 7, g, ROCKET.name, ROCKET.ammo, 40, 0);
    expect(sceneGrenadeOf(p, ROCKET)).toEqual(g);
    p.pos[0] = 999;
    expect(g.pos[0]).toBe(10);                                          // no shared vector
    // Two room ticks (1/60 s each) are 1/30 s, just short of a 1/29.97 s game frame: no frame yet, all of it carried.
    const twoTicks = advanceSceneProjectile(sceneProjectileWire(3, 7, g, ROCKET.name, ROCKET.ammo, 40, 0), ROCKET, 42);
    expect(twoTicks.frame).toBe(7);
    expect(twoTicks.carry).toBeCloseTo(2 / TICK_HZ, 12);
    // Three: one whole frame, the rest carried.
    const threeTicks = advanceSceneProjectile(sceneProjectileWire(3, 7, g, ROCKET.name, ROCKET.ammo, 40, 0), ROCKET, 43);
    expect(threeTicks.frame).toBe(8);
    expect(threeTicks.carry).toBeCloseTo(3 / TICK_HZ - GAME_FRAME_DT, 12);
    stepGrenade(g, GAME_FRAME_DT, () => []);
    expect(threeTicks.g.pos).toEqual(g.pos);
    expect(advanceSceneProjectile(sceneProjectileWire(3, 7, g, ROCKET.name, ROCKET.ammo, 40, 0), ROCKET, 30).frame).toBe(7);   // a target before it: as it is
  });

  it('a newer phase is a later frame, or the same frame with a later state; nothing follows a terminal one', () => {
    expect(newerScenePhase({ frame: 5, state: 'flight' }, { frame: 4, state: 'flight' })).toBe(true);
    expect(newerScenePhase({ frame: 4, state: 'flight' }, { frame: 4, state: 'flight' })).toBe(false);
    expect(newerScenePhase({ frame: 4, state: 'detonated' }, { frame: 4, state: 'flight' })).toBe(true);
    expect(newerScenePhase({ frame: 9, state: 'flight' }, { frame: 4, state: 'detonated' })).toBe(false);
  });
});

describe("the page's copy of a flying scene round", () => {
  it('laid once at its launch, flown between phases on its own clock, replaced by a newer phase, never doubled', () => {
    const c = core();
    const launch = phase(17, 0, 10);
    c.sceneProjectile(launch);
    c.sceneProjectile(launch);
    expect(c.stats().live).toHaveLength(1);
    c.update(1 / 60);
    expect(c.stats().live[0]!.pos[2]).toBe(20);                           // less than one game frame: not moved yet
    c.update(GAME_FRAME_DT);
    expect(c.stats().live[0]!.pos[2]).toBeLessThan(20);
    const later = { ...phase(17, 20, 30), pos: [10, 100, -200] as [number, number, number] };
    c.sceneProjectile(later);
    expect(c.stats().live).toHaveLength(1);
    expect(c.stats().live[0]!.pos).toEqual(later.pos);
    c.sceneProjectile(launch);                                           // an older phase changes nothing
    expect(c.stats().live[0]!.pos).toEqual(later.pos);
  });

  it("taken away at 'detonated' with no blast of its own; its local prediction never explodes it", () => {
    const c = core();
    c.sceneProjectile(phase(5, 0, 10));
    // Its timer run out on the page's own clock (no hull): the kernel would burst it; the copy is dropped silently.
    for (let i = 0; i < 25 * 30; i++) c.update(GAME_FRAME_DT);
    expect(c.stats().explosions).toEqual([]);
    c.sceneProjectile(phase(6, 0, 10));
    c.sceneProjectile({ ...phase(6, 12, 20), state: 'detonated' });
    c.sceneProjectile({ ...phase(6, 12, 20), state: 'detonated' });
    expect(c.stats().live).toEqual([]);
    expect(c.stats().explosions).toEqual([]);                            // the blast is the room's sceneRound, drawn by fireScene
    c.sceneProjectile(phase(6, 13, 21));                                 // nothing revives a pid gone off
    expect(c.stats().live).toEqual([]);
  });

  it("a join's set: laid silently, each brought to the welcome's tick, the page's copies replaced; clearAir forgets the pids", () => {
    const c = core();
    c.sceneProjectile(phase(1, 0, 10));
    const a = phase(2, 0, 40), b = phase(3, 4, 44, 0.002);
    c.hydrateSceneProjectiles([a, b, a], 46);
    const live = c.stats().live;
    expect(live.map((l) => l.pid)).toEqual([2, 3]);
    expect(live[0]!.pos).toEqual(advanceSceneProjectile(a, ROCKET, 46).g.pos);
    expect(live[1]!.pos).toEqual(advanceSceneProjectile(b, ROCKET, 46).g.pos);
    expect(c.stats().explosions).toEqual([]);
    c.clearAir();
    expect(c.stats().live).toEqual([]);
    c.sceneProjectile(phase(2, 0, 50));                                  // a new round's pid 2 is a new round
    expect(c.stats().live).toHaveLength(1);
  });

  it('a round the page holds no record of, or whose ammunition differs, is not drawn', () => {
    const c = core();
    c.sceneProjectile({ ...phase(1, 0, 10), kind: 'NOT_HELD' });
    c.sceneProjectile({ ...phase(2, 0, 10), ammo: 'OTHER Ammo' });
    expect(c.stats().live).toEqual([]);
  });

  it('draws a scene rocket with its positive-X axis along the segment it flew (FUN_003cabe0)', () => {
    const t = new GrenadeThrower({ grid: () => null, snapshot: () => null, view: () => 'third', online: () => true });
    const template = new Group(); template.name = 'scene-rocket-model';
    t.setMap({ synthetic: template }, null);
    const record = { ...ROCKET, model: 'synthetic' };
    t.setRounds([record]);
    const g = launchGrenade([10, 100, 20], [0, -0.1, -0.9], record);
    t.sceneProjectile(sceneProjectileWire(1, 0, g, record.name, record.ammo, 10, 0));
    t.update(GAME_FRAME_DT);
    const model = t.object.getObjectByName(template.name)!;
    const axis = new Vector3(1, 0, 0).applyQuaternion(model.quaternion);
    expect(axis.distanceTo(new Vector3(0, -0.1, -0.9).normalize())).toBeLessThan(1e-6);
  });
});
