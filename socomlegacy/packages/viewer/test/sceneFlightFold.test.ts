// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GAME_FRAME_DT, launchGrenade, M67, stepGrenade, type ThrowableRecord } from '@s2u/scene';
import { emptyFold, foldedJoin, foldEvent } from '../src/replay/fold';
import { TICK_HZ, type ServerEvent } from '../src/net/protocol';
import { sceneProjectileWire } from '../src/sceneProjectile';

/**
 * Protocol 24 (lane MAPS, Sandstorm piece 4; `SCENE_FLIGHT_WIRE_ADAPTATION`): a replay's seek lays the flying scene rounds
 * as a live join does. The fold keeps each round's latest phase by pid (an older one changes nothing; nothing follows a
 * terminal one); the folded welcome carries those still in the air or at rest, as told (the page brings each to the
 * seek's tick); a round's start and an abandon clear them, as the room's `clearAir`.
 */
const ROCKET: ThrowableRecord = { ...M67, id: 186, name: 'SYN_RPG', ammo: 'SYN_RPG Ammo', muzzleVelocity: 400, acceleration: 980, impact: true, fuse: 20, removal: 20.1 };
const phase = (pid: number, frame: number, tick: number, state: 'flight' | 'rest' | 'detonated' = 'flight'): ServerEvent => {
  const g = launchGrenade([0, 100, 0], [0, 0, -1], ROCKET);
  for (let i = 0; i < frame; i++) stepGrenade(g, GAME_FRAME_DT, () => []);
  return { type: 'sceneProjectile', projectile: { ...sceneProjectileWire(pid, frame, g, ROCKET.name, ROCKET.ammo, tick, 0), state } };
};
const roundStart = (tick: number): ServerEvent => ({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 1, startTick: tick } as ServerEvent);

describe("a replay's seek and the flying scene rounds", () => {
  it('the welcome carries each round still flying at its latest phase, deep-copied; none gone off', () => {
    const s = emptyFold();
    foldEvent(s, phase(1, 0, 100), 100, TICK_HZ);
    foldEvent(s, phase(2, 0, 100), 100, TICK_HZ);
    foldEvent(s, phase(1, 12, 124), 124, TICK_HZ);
    foldEvent(s, phase(1, 3, 106), 106, TICK_HZ);                       // older: changes nothing
    foldEvent(s, phase(2, 9, 118, 'detonated'), 118, TICK_HZ);
    const join = foldedJoin(s, 130, TICK_HZ, []).welcome.join!;
    expect(join.sceneProjectiles).toEqual([(phase(1, 12, 124) as Extract<ServerEvent, { type: 'sceneProjectile' }>).projectile]);
    join.sceneProjectiles![0]!.pos[0] = 999;
    expect(s.sceneProjectiles.get(1)!.pos[0]).toBe(0);
    foldEvent(s, phase(2, 20, 140), 140, TICK_HZ);                       // nothing follows a terminal phase
    expect(foldedJoin(s, 150, TICK_HZ, []).welcome.join!.sceneProjectiles!.map((p) => p.pid)).toEqual([1]);
  });

  it("a round's start and an abandon clear them", () => {
    const s = emptyFold();
    foldEvent(s, phase(1, 0, 100), 100, TICK_HZ);
    foldEvent(s, roundStart(200), 200, TICK_HZ);
    expect(foldedJoin(s, 210, TICK_HZ, []).welcome.join!.sceneProjectiles).toBeUndefined();
    foldEvent(s, phase(1, 0, 220), 220, TICK_HZ);
    foldEvent(s, { type: 'abandoned' } as ServerEvent, 230, TICK_HZ);
    expect(foldedJoin(s, 240, TICK_HZ, []).welcome.join!.sceneProjectiles).toBeUndefined();
  });
});
