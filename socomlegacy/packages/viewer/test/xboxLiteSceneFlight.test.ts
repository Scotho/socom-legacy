// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Group, Matrix4, Vector3 } from 'three';
import { GAME_FRAME_DT, launchGrenade, M67, stepGrenade, type ThrowableRecord } from '@s2u/scene';
import { GrenadeThrower } from '../src/grenade';
import { JOIN_STATE_VERSION, type JoinWire, type SceneProjectileWire } from '../src/net/protocol';
import { sceneProjectileWire } from '../src/sceneProjectile';
import { walkingGrenades } from '../src/xboxPrototype/walkingGrenades';

/**
 * Protocol 24 on the Xbox lightweight page (SANDSTORM-NEXT; `SCENE_FLIGHT_WIRE_ADAPTATION`, research 174 section 11.6): the
 * page draws a scene round the ROOM flies -- MP73's helicopter rockets -- as the full page does. Without it a Lite seat is
 * hurt by a rocket it never saw. Each step is held to the full page's own copy (`GrenadeThrower`) on the same phases.
 */
const ROCKET: ThrowableRecord = { ...M67, id: 186, name: 'SYN_RPG', ammo: 'SYN_RPG Ammo', model: 'synthetic', muzzleVelocity: 400, acceleration: 980,
  impact: true, armingDistance: 100, fuse: 20, removal: 20.1 };
const phase = (pid: number, frame: number, tick: number, carry = 0): SceneProjectileWire => {
  const g = launchGrenade([10, 100, 20], [0.3, -0.1, -0.9], ROCKET);
  for (let i = 0; i < frame; i++) stepGrenade(g, GAME_FRAME_DT, () => []);
  return sceneProjectileWire(pid, frame, g, ROCKET.name, ROCKET.ammo, tick, carry);
};
const lite = () => walkingGrenades({ table: { throwables: new Map(), rounds: new Map([[ROCKET.name, ROCKET]]), arsenal: { byName: new Map(), items: new Map() } } as never,
  models: ['synthetic'], grid: () => null, hull: () => null, snapshot: () => null, view: () => 'third' as never,
  feet: () => [0, 0, 0], dead: () => false, fly: { shakeScreen() {} }, effects: null, sound() {}, ownId: () => 1 });
const full = () => {
  const t = new GrenadeThrower({ grid: () => null, snapshot: () => null, view: () => 'third', online: () => true });
  const template = new Group(); template.name = 'scene-rocket-model';
  t.setMap({ synthetic: template }, null);
  t.setRounds([ROCKET]);
  return t;
};
const join = (sceneProjectiles?: SceneProjectileWire[]): JoinWire => ({ v: JOIN_STATE_VERSION, projectiles: [], corpses: [], ghosts: [], drops: [],
  ...(sceneProjectiles ? { sceneProjectiles } : {}) }) as unknown as JoinWire;
/** The Lite's placement and the full page's drawn model, part for part. */
function same(l: ReturnType<typeof lite>, f: GrenadeThrower): void {
  const model = f.object.getObjectByName('scene-rocket-model')!;
  model.updateMatrix();
  const got = new Matrix4().fromArray(l.objects[0]!.matrix);
  for (let i = 0; i < 16; i++) expect(got.elements[i]!).toBeCloseTo(model.matrix.elements[i]!, 3);
}

describe('the Lite page draws a flying scene round (protocol 24)', () => {
  it('its launch phase laid, flown and turned along its flight as on the full page; a newer phase replaces it; gone at its blast', () => {
    const l = lite(), f = full();
    const launch = phase(17, 0, 10, 0.01);
    l.event({ type: 'sceneProjectile', projectile: launch }); f.sceneProjectile(launch);
    for (const dt of [1 / 60, 1 / 60, 1 / 60, 1 / 144, 1 / 30]) {
      l.frame(dt, dt); f.update(dt);
      expect(l.objects).toHaveLength(1);
      expect(l.objects[0]!.model).toBe('synthetic');
      same(l, f);
    }
    const axis = new Vector3(1, 0, 0).transformDirection(new Matrix4().fromArray(l.objects[0]!.matrix));
    expect(axis.distanceTo(new Vector3(0.3, -0.1, -0.9).normalize())).toBeLessThan(1e-3);   // FUN_003cabe0: +X along the segment
    const later = phase(17, 20, 50);
    l.event({ type: 'sceneProjectile', projectile: later }); f.sceneProjectile(later);
    l.frame(1 / 60, 1 / 60); f.update(1 / 60);
    same(l, f);
    l.event({ type: 'sceneProjectile', projectile: { ...phase(17, 24, 58), state: 'detonated' } });
    l.frame(1 / 60, 1 / 60);
    expect(l.objects).toHaveLength(0);
    expect(l.report().explosions).toBe(0);                               // the blast is the room's `sceneRound`, a message of its own
    l.dispose();
  });

  it("a joiner's welcome lays the rounds in the air at the welcome's tick; one with none, and a round's start, clear them", () => {
    const l = lite(), f = full();
    const p = phase(3, 4, 44, 0.002);
    l.event({ type: 'welcome', tick: 50, join: join([p]) } as never); f.hydrateSceneProjectiles([p], 50);
    l.frame(1 / 60, 1 / 60); f.update(1 / 60);
    expect(l.objects).toHaveLength(1);
    same(l, f);
    l.event({ type: 'welcome', tick: 60, join: join() } as never);
    l.frame(1 / 60, 1 / 60);
    expect(l.objects).toHaveLength(0);
    l.event({ type: 'sceneProjectile', projectile: phase(4, 0, 61) });
    l.event({ type: 'roundStart', round: 2 } as never);
    l.frame(1 / 60, 1 / 60);
    expect(l.objects).toHaveLength(0);
    l.dispose();
  });
});
