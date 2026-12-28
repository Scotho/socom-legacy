// @vitest-environment jsdom
/**
 * LITE-ROUND-DEPTH: the two pages' guns and the room's cone, round by round. A round leaves by the cone's offset x 1 / f and
 * its climb is capped at `ReticuleKnockMax` x f, f the round's depth ratio (LATER 1141, research 441; r0001 `FUN_005bd100`
 * D:L474226-474258, `FUN_005c3360` D:L477762-477789; r0004 `FUN_005c3cb0` D4:L515880-515960, `FUN_005ca830`
 * D4:L519765-519800; reading). The shared fire core hands f to the page's gun (`../src/fireCore` `FireGun.round`), the
 * room works the same f out of the claim (`../src/net/shotCone` `claimDepth`), and both pages must use it: the Lightweight
 * page's gun took the direction alone, so the room refused its rounds where the aim's distance jumped inside a burst.
 *
 * One stand for each page: the page's own mount (`mountFirearm`, `prototypeCombat`), its own frame's tick, then
 * `gun.round` as the fire core calls it after that tick. The room: a `ShotCone` run a command a frame, its round bloomed
 * with the same f. The body stands still, the look is still.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scene } from 'three';
import type { Accuracy } from '../src/accuracy';
import { FlyCamera } from '../src/camera';
import type { FireGun } from '../src/fireCore';
import { Hud } from '../src/hud';
import { BAKED_LOADOUT, PlayerLoadout } from '../src/loadout';
import { mountFirearm } from '../src/matchFirearm';
import { Button, type Command } from '../src/net/protocol';
import { coneCoords, ShotCone } from '../src/net/shotCone';
import { Play } from '../src/play';
import { RemotePlayers } from '../src/remotePlayers';
import { packGround, WalkMode, type GroundData } from '../src/walk';
import { prototypeCombat } from '../src/xboxPrototype/combatRuntime';
import type { WalkingMap } from '../src/xboxPrototype/runtimeAssets';

const DT = 1 / 60;                 // a page frame a command, so the page's ticks are the room's
const EVERY = 8;                   // commands between two rounds, the live rhythm

const disposers: (() => void)[] = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); vi.restoreAllMocks(); });

const FLOOR: GroundData = packGround(
  { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
  [{
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200]),
  }],
  [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1 }],
);

interface Stand { name: string; accuracy: Accuracy; gun: FireGun; walk: WalkMode; frame(): void }
const gunOf = (fire: unknown): FireGun => (fire as { gun: FireGun }).gun;

/** The standard page's firearm on a walking body (`swapFireConeOrder.test.ts`'s stand). */
function standard(): Stand {
  const scene = new Scene(), fly = new FlyCamera(document.createElement('canvas')), walk = new WalkMode(fly);
  const firearm = mountFirearm({
    scene, fly, walk, play: new Play(), remote: new RemotePlayers(scene), hud: new Hud(), loadouts: new PlayerLoadout(),
    view: () => null, map: () => null, body: () => null, net: () => null, blocked: () => false, refreshFog: () => {},
  });
  walk.setGround(FLOOR, [0, 0, 0]);
  fly.setPose({ x: 5, y: 40, z: 6, yaw: 0, pitch: 0 });
  walk.setMode('walk');
  return { name: 'standard', accuracy: firearm.accuracy, gun: gunOf(firearm.fire), walk, frame: () => { walk.frame(DT); firearm.gunFrame(DT, true); } };
}

/** The Lightweight page's (`xboxBloomSwap.test.ts`'s stand); `row`, the snapshot's stance and stance in use. */
function lightweight(row: { stance: 'stand' | 'crouch'; stanceInUse?: 'stand' } = { stance: 'stand' }): Stand {
  const fly = new FlyCamera(document.createElement('canvas')), walk = new WalkMode(fly), play = new Play();
  const map = { origin: [0, 0, 0], metersPerUnit: 0.1, camera: { hfov: 0.5, vfov: 0.4, mid: 640 } } as unknown as WalkingMap;
  vi.spyOn(walk, 'mode').mockReturnValue('walk');
  vi.spyOn(walk, 'snapshot').mockImplementation(() => ({ ...row, vx: 0, vy: 0, vz: 0, airborne: false }) as ReturnType<WalkMode['snapshot']>);
  vi.spyOn(walk, 'posture').mockReturnValue(row.stance);
  vi.spyOn(walk, 'stanceInUse').mockReturnValue(row.stanceInUse ?? row.stance);
  const combat = prototypeCombat({ map, fly, walk, play, loadout: () => BAKED_LOADOUT, client: () => null, enabled: () => true, online: false, event() {} });
  disposers.push(() => { combat.dispose(); fly.dispose(); });
  return { name: 'Lightweight', accuracy: combat.accuracy, gun: gunOf(combat.fire), walk, frame: () => combat.poseFrame(DT) };
}

/** Far walls, then the aim's jumps: near behind the muzzle, nearly on it, back out, and an aim point nearer than the muzzle. */
const F = [0.94, 0.94, 0.94, 0.94, 0.94, 0.94, 0.36, 0.94, 0.05, 0.94, 0.65, 0.89, 0.36, 0.36, 0.77, -61.5, 0.94, 0.94];

describe("LITE-ROUND-DEPTH: a burst whose aim distance jumps, through both pages' guns and the room's cone", () => {
  for (const page of [standard, lightweight]) {
    it(`${page.name}: each round lies in the room's cone, and the climb and the size agree with the room's at every step`, () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.5);                     // the cone's own middle: the offset alone
      const p = page(), record = new PlayerLoadout().records()[0], room = new ShotCone(record);
      let seq = 0;
      const step = (trigger: boolean): void => {
        p.frame();
        seq++;
        room.tick({ seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: trigger ? Button.Trigger : 0, stance: 0, weapon: 0 } as Command,
          { feet: [0, 0, 0], velocity: [0, 0, 0], airborne: false, posture: 'stand', moveRoot: null, peek: 0 } as Parameters<ShotCone['tick']>[1], seq);
      };
      for (let i = 0; i < 90; i++) step(false);                          // down on the floor, the reticle at rest on both
      const outside: string[] = [], apart: string[] = [];
      let climbed = 0;
      p.gun.trigger(true);
      F.forEach((f, n) => {
        for (let i = 0; i < EVERY; i++) step(true);
        const out = p.gun.round([0, 0, 1], f);
        const cur = room.frame(seq)!;
        const box = (room as unknown as { coneBox(c: typeof cur, u: boolean, l: boolean, k: number): { loX: number; hiX: number; loY: number; hiY: number; slack: number } }).coneBox(cur, false, false, 1 / f);
        const [x, y] = coneCoords([0, 0, 1], out)!;
        if (x < box.loX - box.slack || x > box.hiX + box.slack || y < box.loY - box.slack || y > box.hiY + box.slack) outside.push(`round ${n + 1}, f ${f}`);
        room.round(seq, f);
        const a = p.accuracy.state(), b = room.state();
        climbed = Math.max(climbed, Math.abs(a.offset[1]));
        if (Math.abs(a.offset[1] - b.offset[1]) > 1e-6 || Math.abs(a.size - b.size) > 1e-6 || a.burst !== b.burst) {
          apart.push(`round ${n + 1}, f ${f}: page ${a.offset[1].toFixed(2)} / ${a.size.toFixed(2)}, room ${b.offset[1].toFixed(2)} / ${b.size.toFixed(2)}`);
        }
      });
      expect(climbed).toBeGreaterThan(10);                               // the burst climbs: the comparison is of something
      expect(outside).toEqual([]);
      expect(apart).toEqual([]);
    });
  }

  it('the Lightweight page: a round goes by the cone the frame began with, not the one after its tick (SWAPFIRE-CONE-ORDER)', () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);                         // the cone's edge
    const p = lightweight();
    for (let i = 0; i < 60; i++) p.frame();
    p.accuracy.load({ ...p.accuracy.save(), size: 20, offX: 0, offY: 0, swayX: 0, swayY: 0 });
    p.frame();
    const began = p.accuracy.cone(0, 1, null).radius;
    p.frame();
    expect(p.accuracy.cone(0, 1, null).radius).toBeLessThan(began);      // settling
    expect(p.gun.round([0, 0, 1], null)[1]).toBeCloseTo(began, 12);
  });

  it('the Lightweight page: a crouched body whose row in use is stand ticks and climbs by the stand row (SWAPFIRE-CROUCH)', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const burst = (p: Stand): string[] => {
      for (let i = 0; i < 60; i++) p.frame();
      p.gun.trigger(true);
      return Array.from({ length: 6 }, () => {
        for (let i = 0; i < EVERY; i++) p.frame();
        p.gun.round([0, 0, 1], 0.94);
        const s = p.accuracy.state();
        return `${s.offset[1].toFixed(6)} / ${s.size.toFixed(6)}`;
      });
    };
    const stand = burst(lightweight()), crouch = burst(lightweight({ stance: 'crouch' }));
    expect(crouch).not.toEqual(stand);                                   // the rows differ: the case can fail
    expect(burst(lightweight({ stance: 'crouch', stanceInUse: 'stand' }))).toEqual(stand);
  });
});
