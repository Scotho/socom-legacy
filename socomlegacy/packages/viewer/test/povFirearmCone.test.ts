// @vitest-environment jsdom
// test/povFirearmCone.test.ts -- LATER 1709 SPECTATE-POV-FIDELITY (product track: the player's view is a browser
// adaptation with no original, research 402 s1): the watched player's round, handed to the firearm with the room's
// `cone` (`NetPageDeps.roundEffects`' wire argument), sets the reticle the view draws to that size once the lens has run
// the round's command; handed with none (an older room, an older .s2r), the reticle is today's bloom. The rig is
// `matchFirearmSubject.test.ts`'s `rig` and `watcher`, cut to what these cases read. DOM unit tests.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scene, Vector3, type Vector2 } from 'three';
import { HELD_RIFLE } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { Hud } from '../src/hud';
import { BAKED_LOADOUT, PlayerLoadout } from '../src/loadout';
import { mountFirearm, type FirearmSound, type SubjectView } from '../src/matchFirearm';
import { BodyFlag, type BodyState } from '../src/net/protocol';
import { Play } from '../src/play';
import type { PovPose } from '../src/povCamera';
import { RemotePlayers } from '../src/remotePlayers';
import type { Reticle } from '../src/reticle';
import { WalkMode } from '../src/walk';
import { lensOf } from '../src/zoom';

afterEach(() => { vi.restoreAllMocks(); });

const DT = 1 / 60;
const PS2 = { autoClear: true, getDrawingBufferSize: (v: Vector2) => v.set(640, 448), render: () => {} };
const EYE: [number, number, number] = [0, 50, 0];

function bodyOf(view: number, trigger: boolean): BodyState {
  return {
    id: 7, feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BodyFlag.Alive | (trigger ? BodyFlag.Trigger : 0), stance: 0, landing: 0, jumps: 0,
    ground: 0, groundForward: 0, groundRight: 0, groundCls: 0, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
    overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0, trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0,
    travBlendWeight: 0, peek: 0, weapon: HELD_RIFLE.id, slot: 0, view,
  };
}

/** A spectator watching seat 7 in the view at state `view`, his bodies kept up to the command clock's command. */
function watcher(view: number) {
  const scene = new Scene();
  const fly = new FlyCamera(document.createElement('canvas'));
  const walk = new WalkMode(fly);
  const remote = new RemotePlayers(scene);
  const sound: FirearmSound = { fireEvent: () => {}, effect: () => {}, roundFired: () => {}, goggles: () => {} };
  const firearm = mountFirearm({
    scene, fly, walk, play: new Play(), remote, hud: new Hud(), loadouts: new PlayerLoadout(), view: () => null, map: () => null,
    body: () => null, net: () => null, blocked: () => false, refreshFog: () => {}, sound,
  });
  remote.setKit(7, BAKED_LOADOUT);
  const sizes: (number | null)[] = [];
  const ret: Reticle = firearm.reticle;
  const setSize = ret.setSize.bind(ret);
  vi.spyOn(ret, 'setSize').mockImplementation((...a: Parameters<Reticle['setSize']>) => { sizes.push(a[0] as number); return setSize(...a); });
  fly.setPose({ x: EYE[0], y: EYE[1], z: EYE[2], yaw: 0, pitch: 0 });
  fly.camera.updateMatrixWorld();
  const d = fly.camera.getWorldDirection(new Vector3());
  const target: [number, number, number] = [EYE[0] + d.x * 1000, EYE[1] + d.y * 1000, EYE[2] + d.z * 1000];
  const state = { cmd: 100 };
  const at = (k: number): BodyState | null => (k >= 0 && k <= state.cmd ? bodyOf(view, k >= 100) : null);
  const subject = (): SubjectView => {
    const head = lensOf(view);
    const pose: PovPose = { eye: EYE, target, yaw: 0, pitch: 0, near: head ? 2 : null, head, offset: [0, 0] };
    return { id: 7, cmd: state.cmd, epoch: 1, pose, at, spawns: () => 0 };
  };
  const frame = (): void => {
    firearm.beforeMove();
    firearm.gunFrame(DT, false);
    fly.placeView(EYE, target);
    firearm.setSubjectView(subject());
    firearm.aimReticle(DT);
    firearm.showReticle(PS2, false, false, false, true);
    firearm.feedHud(false);
    state.cmd += 1;
  };
  const round = { type: 'round', weapon: { name: 'M4A1', id: HELD_RIFLE.id }, from: [0, 50, -100], to: [0, 50, 100], hit: false, rounds: 0, normal: null, material: null } as never;
  return { firearm, frame, sizes, round };
}

describe('LATER 1709 (b2): the view\'s reticle per round from the room\'s cone', () => {
  it('first person: the frame that runs the round draws the room\'s cone; with none, the watcher\'s own bloom', () => {
    const sent = watcher(1), own = watcher(1);
    for (let i = 0; i < 20; i++) { sent.frame(); own.frame(); }
    sent.firearm.roundEffects(sent.round, 7, { cone: 30 });
    own.firearm.roundEffects(own.round, 7);
    sent.frame(); own.frame();
    expect(sent.sizes.at(-1)).toBe(30);
    expect(own.sizes.at(-1)).not.toBe(30);
    expect(own.sizes.at(-1)).toBeLessThan(30);
  });

  it('a wire argument with no cone (a scoped round, or an older room) draws today\'s', () => {
    const a = watcher(1), b = watcher(1);
    for (let i = 0; i < 20; i++) { a.frame(); b.frame(); }
    a.firearm.roundEffects(a.round, 7);
    b.firearm.roundEffects(b.round, 7, {});
    for (let i = 0; i < 3; i++) { a.frame(); b.frame(); }
    expect(b.sizes).toEqual(a.sizes);
  });
});
