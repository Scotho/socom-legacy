// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HELD_RIFLE, SEAL_TUNING, type TurretPlacement } from '@s2u/scene';
import { Scene } from 'three';
import { Accuracy, type AccuracyInput } from '../src/accuracy';
import { FlyCamera } from '../src/camera';
import { Hud } from '../src/hud';
import { PlayerLoadout } from '../src/loadout';
import { MAX_PITCH_RATE, MAX_YAW_RATE, pitchStickOf, turnStickOf } from '../src/look';
import type { LoadedMap } from '../src/loadMap';
import { mountFirearm } from '../src/matchFirearm';
import type { Button, Command } from '../src/net/protocol';
import { TICK_HZ } from '../src/net/protocol';
import { ShotCone, type AimMover } from '../src/net/shotCone';
import { Play } from '../src/play';
import { RemotePlayers } from '../src/remotePlayers';
import { WalkMode } from '../src/walk';
import { packGround } from '../src/mover';

/**
 * A gunner's cone (research 215 section 4; research 84 section 17): the exertion reads the turn and pitch STICK, which the
 * port takes back from the look's speed. A gun turns at its own rates (`../src/look` `MountRates`), so both sides divide by
 * those while mounted; by the walking rates the same push would read 0.75 of the turn and, before its clamp, 1.5 of the
 * pitch, and the page's cone and the room's would each be wrong.
 */
const GUN = { yaw: 1.5, pitch: 1.5 }, DEG = 180 / Math.PI;

describe('the stick a gunner\'s cone reads', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const watch = (): AccuracyInput[] => {
    const seen: AccuracyInput[] = [], update = Accuracy.prototype.update;
    vi.spyOn(Accuracy.prototype, 'update').mockImplementation(function (this: Accuracy, dt, input) { seen.push(input); return update.call(this, dt, input); });
    return seen;
  };
  it('is the same push on a gun as on foot, though the gun turns at another speed', () => {
    expect(turnStickOf(MAX_YAW_RATE)).toBeCloseTo(1.118, 9);
    expect(turnStickOf(1.677, GUN)).toBeCloseTo(1.118, 9);
    expect(pitchStickOf(1.42545, 1, GUN)).toBeCloseTo(pitchStickOf(MAX_PITCH_RATE), 6);
    expect(turnStickOf(SEAL_TUNING.turnMaxRate)).toBe(1);
  });
  it('the room: a mounted command\'s push at the gun\'s speed', () => {
    const seen = watch();
    const mover = { feet: [0, 0, 0], velocity: [0, 0, 0], airborne: false, posture: 'stand', peek: 0, turret: 1, coneStance: 'stand', mountRates: GUN } as unknown as AimMover;
    const cone = new ShotCone(HELD_RIFLE);
    const d = 1 / TICK_HZ * DEG;
    const cmd = (seq: number, yaw: number, pitch: number): Command => ({ seq, forward: 0, right: 0, yaw, pitch, turn: 0, buttons: 0 as Button, stance: 0, weapon: 0 });
    cone.tick(cmd(1, 0, 0), mover, 1); cone.tick(cmd(2, 1.677 * d, 1.42545 * d), mover, 2);
    expect(Math.abs(seen[1]!.sticks!.turn)).toBeCloseTo(1.118, 6);
    expect(seen[1]!.sticks!.pitch).toBeCloseTo(0.65, 5);
  });
  it('the page: a frame turned at the gun\'s speed while it holds one, and on foot at the walking speed', () => {
    const stick = (held: boolean, yawRate: number, pitchRate: number): { turn: number; pitch: number } => {
      const seen = watch();
      const fly = new FlyCamera(document.createElement('canvas')), walk = new WalkMode(fly);
      const place = { id: 1, def: { rates: GUN }, parts: { turret: 'a', gun: 'b', firepoint: 'c' } } as unknown as TurretPlacement;
      const firearm = mountFirearm({
        scene: new Scene(), fly, walk, play: new Play(), remote: new RemotePlayers(new Scene()), hud: new Hud(), loadouts: new PlayerLoadout(),
        view: () => null, map: () => ({ turrets: [place] }) as unknown as LoadedMap, body: () => null, net: () => null, blocked: () => false, refreshFog: () => {},
        // the hands' other questions answer nothing
        hands: new Proxy({ turret: () => (held ? 1 : null), mounted: () => held }, { get: (t, k) => (t as Record<string | symbol, unknown>)[k] ?? (() => null) }) as never,
      });
      const floor = { modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from([-150, 0, 150, 150, 0, 150, 150, 0, -150, -150, 0, -150]) };
      walk.setGround(packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, [floor], [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }]), [0, 0, 0]);
      fly.setPose({ x: 0, y: 15.4, z: 0, yaw: 0, pitch: 0 });
      expect(walk.setMode('walk')).toBe(true);
      const dt = 1 / 60;
      firearm.gunFrame(dt, true);
      const p = fly.pose();
      fly.setPose({ ...p, yaw: p.yaw + yawRate * dt * DEG, pitch: p.pitch + pitchRate * dt * DEG });
      firearm.gunFrame(dt, true);
      vi.restoreAllMocks();
      const s = seen[seen.length - 1]!.sticks!;
      return { turn: Math.abs(s.turn), pitch: s.pitch };
    };
    const gun = stick(true, 1.677, 1.42545), foot = stick(false, MAX_YAW_RATE, MAX_PITCH_RATE);
    expect(foot.turn).toBeCloseTo(1.118, 5);
    expect(foot.pitch).toBeCloseTo(0.65, 5);
    expect(gun.turn, 'the same push').toBeCloseTo(foot.turn, 5);
    expect(gun.pitch, 'the same push').toBeCloseTo(foot.pitch, 5);
  });
});
