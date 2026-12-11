// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scene, Vector2, Vector3 } from 'three';
import { EMPTY_ITEM, HELD_RIFLE, HELD_SIDEARM, ITEM } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { Effects } from '../src/effects';
import { Hud } from '../src/hud';
import { PlayerLoadout } from '../src/loadout';
import type { HudRenderer } from '../src/reticle';
import { LENS_ANIM_TRIGGER_PLACEHOLDER, lensAnimStart, mountFirearm, SUBJECT_LENS_ANIM_ADAPTATION, type SubjectView } from '../src/matchFirearm';
import { BodyFlag, type BodyState } from '../src/net/protocol';
import { Play } from '../src/play';
import type { PovPose } from '../src/povCamera';
import { RemotePlayers } from '../src/remotePlayers';
import { WalkMode, type PlaySnapshot } from '../src/walk';
import { lensOf } from '../src/zoom';

/**
 * MP62-LENS-FOG's carry, round 3 (Codex's review of 15a29778ff, P1): which view's state starts the lens animation.
 *
 * The original: the zoom tick (`FUN_001f0750`) reads ONE body, `DAT_00408c58` (r0004 `DAT_00435618`), bound only by
 * `CameraZoom::AttachSeal` (`FUN_001f1870` D:L53330-53335; D4:L58296-58301) to `ftsGetPlayer` (`FUN_002b3580`; r0004
 * `FUN_002b4f90`) -- the local player's body -- at the core state's load and its pop (D:L50915-50916, D:L51050-51051;
 * D4:L55731-55732, D4:L55866-55867), and unbound at its unload (D:L50612). Its lens block keys on that body's view-state
 * change flag `+0x202` (D:L52867-52873; D4:L57834-57839), set only by the state writer `FUN_005448a0` when the new state
 * differs (D:L410937-410941; r0004 `FUN_005492c0` D4:L451197-451201); the animation's name is chosen after the block is
 * entered and never keys it. A watched player's lens (PV-7b's player's view) has no original: the port's choice for it
 * is `SUBJECT_LENS_ANIM_ADAPTATION` -- within one view the original's key (a state change); at a change of view (own to
 * subject, one subject to another, back) a start only when the view's animation differs from the last started.
 */

afterEach(() => { vi.restoreAllMocks(); });

const DT = 1 / 60;
const PS2: HudRenderer = { autoClear: true, getDrawingBufferSize: (v: Vector2) => v.set(640, 448), render: () => {} };
const EYE: [number, number, number] = [0, 50, 0];
const STILL = { stance: 'stand', vx: 0, vy: 0, vz: 0, airborne: false } as unknown as PlaySnapshot;
const M40A1 = 102;   // a sniper (101-120): with ITEM.THERMAL in the kit, the scope's lens is the thermal (R4P-110)
const THERMAL_KIT = [M40A1, HELD_SIDEARM.id, ITEM.THERMAL, 121, EMPTY_ITEM];
const PLAIN_KIT = [M40A1, HELD_SIDEARM.id, 126, 121, EMPTY_ITEM];

function bodyOf(view: number, id: number): BodyState {
  return {
    id, feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BodyFlag.Alive, stance: 0, landing: 0, jumps: 0,
    ground: 0, groundForward: 0, groundRight: 0, groundCls: 0, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
    overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0, trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0,
    travBlendWeight: 0, peek: 0, weapon: M40A1, slot: 0, view,
  } as BodyState;
}

/** The firearm on a jsdom canvas (as `matchFirearmSubject.test.ts`'s rig), the lens animations started recorded. */
function rig() {
  const started: string[] = [];
  vi.spyOn(Effects.prototype, 'lensAnimation').mockImplementation((name: string) => { started.push(name); return false; });
  const fly = new FlyCamera(document.createElement('canvas'));
  const walk = new WalkMode(fly);
  const remote = new RemotePlayers(new Scene());
  const firearm = mountFirearm({
    scene: new Scene(), fly, walk, play: new Play(), remote, hud: new Hud(), loadouts: new PlayerLoadout(), view: () => null,
    map: () => null, body: () => null, net: () => null, blocked: () => false, refreshFog: () => {},
  });
  fly.setPose({ x: EYE[0], y: EYE[1], z: EYE[2], yaw: 0, pitch: 0 });
  fly.camera.updateMatrixWorld();
  const d = fly.camera.getWorldDirection(new Vector3());
  const target: [number, number, number] = [EYE[0] + d.x * 1000, EYE[1] + d.y * 1000, EYE[2] + d.z * 1000];
  return { fly, walk, remote, firearm, started, target };
}

/** A dead watcher, `main.ts`'s order: the gun's frame, then the net's frame handing the watched seat (`id`, `view`). */
function watcher() {
  const r = rig();
  vi.spyOn(r.walk, 'isDead').mockReturnValue(true);
  r.firearm.died();
  r.remote.setKit(7, THERMAL_KIT);
  r.remote.setKit(9, PLAIN_KIT);
  let cmd = 100;
  const frame = (seat: { id: number; view: number } | null): void => {
    r.firearm.beforeMove();
    r.firearm.gunFrame(DT, false);
    if (seat) {
      const pose: PovPose = { eye: EYE, target: r.target, yaw: 0, pitch: 0, near: lensOf(seat.view) ? 2 : null, head: lensOf(seat.view), offset: [0, 0] };
      const s: SubjectView = { id: seat.id, cmd, epoch: 1, pose, at: (k) => (k >= 0 ? bodyOf(seat.view, seat.id) : null), spawns: () => 0 };
      r.fly.placeView(EYE, r.target);
      r.firearm.setSubjectView(s);
    } else r.firearm.setSubjectView(null);
    r.firearm.aimReticle(DT);
    r.firearm.showReticle(PS2, false, false, false, true);
    r.firearm.feedHud(false);
    cmd += 1;
  };
  return { ...r, frame };
}

describe('the lens animation follows the view drawn (Codex P1; the original keys on its body\'s state change)', () => {
  it('a thermal-scoped watched player, then an ordinary-scoped one in the SAME state: the scope\'s animation starts (it calls mp62\'s script)', () => {
    const w = watcher();
    for (let f = 0; f < 3; f++) w.frame({ id: 7, view: 5 });
    expect(w.started.at(-1)).toBe('to_thermal_lens_fx');
    const before = w.started.length;
    for (let f = 0; f < 3; f++) w.frame({ id: 9, view: 5 });
    expect(w.started.slice(before)).toEqual(['to_scope_lens_fx']);
  });

  it('the reverse: ordinary-scoped, then thermal-scoped in the same state: the thermal\'s animation starts (it stops the script)', () => {
    const w = watcher();
    for (let f = 0; f < 3; f++) w.frame({ id: 9, view: 5 });
    expect(w.started.at(-1)).toBe('to_scope_lens_fx');
    const before = w.started.length;
    for (let f = 0; f < 3; f++) w.frame({ id: 7, view: 5 });
    expect(w.started.slice(before)).toEqual(['to_thermal_lens_fx']);
  });

  it('a change of watched player whose animation is the same starts nothing (the original starts nothing at a camera change)', () => {
    const w = watcher();
    w.remote.setKit(9, THERMAL_KIT);
    for (let f = 0; f < 3; f++) w.frame({ id: 7, view: 5 });
    const before = w.started.length;
    for (let f = 0; f < 3; f++) w.frame({ id: 9, view: 6 });
    expect(w.started.slice(before)).toEqual([]);
  });

  it('within one watched view the original\'s key: his state change starts the state\'s animation, the same state none', () => {
    const w = watcher();
    for (let f = 0; f < 3; f++) w.frame({ id: 9, view: 5 });
    const before = w.started.length;
    for (let f = 0; f < 3; f++) w.frame({ id: 9, view: 6 });
    expect(w.started.slice(before)).toEqual(['to_scope_lens_fx']);
    for (let f = 0; f < 3; f++) w.frame({ id: 9, view: 6 });
    expect(w.started.slice(before)).toEqual(['to_scope_lens_fx']);
  });

  it('the view let go: the page\'s own state\'s animation again when it differs from the watched one', () => {
    const w = watcher();
    for (let f = 0; f < 3; f++) w.frame({ id: 7, view: 5 });
    const before = w.started.length;
    for (let f = 0; f < 3; f++) w.frame(null);
    expect(w.started.slice(before)).toEqual(['to_third_person_lens_fx']);
  });
});

describe('the page\'s own view: the original\'s key, unchanged (a view-state change; the map\'s effects reset it)', () => {
  it('a walking owner: one start at the first frame, one at each state change, none while the state holds', () => {
    const r = rig();
    vi.spyOn(r.walk, 'mode').mockReturnValue('walk');
    vi.spyOn(r.walk, 'snapshot').mockReturnValue(STILL);
    vi.spyOn(r.walk, 'aim').mockReturnValue(r.target);
    const frame = (): void => { r.firearm.beforeMove(); r.firearm.gunFrame(DT, true); r.firearm.aimReticle(DT); r.firearm.showReticle(PS2, true, false, false, true); r.firearm.feedHud(true); };
    r.firearm.spawnKit('seal', [HELD_RIFLE.id, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM]);
    for (let f = 0; f < 3; f++) frame();
    expect(r.started).toEqual(['to_third_person_lens_fx']);
    r.firearm.stepZoom('in');
    for (let f = 0; f < 3; f++) frame();
    expect(r.started).toEqual(['to_third_person_lens_fx', 'to_first_person_lens_fx']);
  });
});

describe('lensAnimStart: the rule, by itself', () => {
  const last = { from: 'own' as const, state: 5, name: 'to_scope_lens_fx' };
  it('nothing started yet: start', () => { expect(lensAnimStart(null, 'own', 0, 'to_third_person_lens_fx')).toBe(true); });
  it('the same view: a state change starts, the same state does not (whatever the name)', () => {
    expect(lensAnimStart(last, 'own', 6, 'to_scope_lens_fx')).toBe(true);
    expect(lensAnimStart(last, 'own', 5, 'to_thermal_lens_fx')).toBe(false);
  });
  it('another view: a start only when its animation differs', () => {
    expect(lensAnimStart(last, 9, 5, 'to_thermal_lens_fx')).toBe(true);
    expect(lensAnimStart(last, 9, 6, 'to_scope_lens_fx')).toBe(false);
  });
  it('the adaptation is named', () => {
    expect(SUBJECT_LENS_ANIM_ADAPTATION).toBe('a change of view starts its animation only when it differs from the last started');
  });
  it('the triggers the port keeps are a placeholder (Codex P2): the original\'s other triggers are read, their effect is not', () => {
    expect(LENS_ANIM_TRIGGER_PLACEHOLDER).toBe("at a view-state change and at the map's effects");
  });
});
