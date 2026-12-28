// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scene, Vector3, type Vector2 } from 'three';
import { EMPTY_ITEM, HELD_SIDEARM, ITEM, type CameraFogCommand, type EffectCondition, type EffectOp, type EffectProgram } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import type { EffectData } from '../src/effectData';
import { Effects, LENS_FOG_NO_SET_ADAPTATION } from '../src/effects';
import type { FogSettings } from '../src/fog';
import { Hud } from '../src/hud';
import type { LoadedMap } from '../src/loadMap';
import { PlayerLoadout } from '../src/loadout';
import { CameraFog, mp62FogZero, mp62IndoorsFog, mp62LensFog } from '../src/matchCore';
import { mountFirearm, type SubjectView } from '../src/matchFirearm';
import { BodyFlag, type BodyState } from '../src/net/protocol';
import { Play } from '../src/play';
import type { PovPose } from '../src/povCamera';
import { RemotePlayers } from '../src/remotePlayers';
import { WalkMode } from '../src/walk';
import { lensOf } from '../src/zoom';

/**
 * LENS-FOG-COMMANDS (r0004 parity A11, 0x00292980; research 456 s5; reading, pending review; the goggles' colour in
 * one forced capture, Q-234): the camera's fog colour at a view-state change. The zoom tick first puts the base back (`FUN_002d2060(0,0)`,
 * D4:L57905, D4:L181894-181909; skipped on mp62 under the four terms), then starts the state's lens animation, whose own
 * commands write the colour: a 69 restores the saved colour (0,0,0 under the four terms), and the goggles' and the
 * thermal's 28 write (0, 0.02, 0) and (0, 0, 0.01). The binoculars' and the scopes' animations have neither. The real
 * `viewFrame` runs here (`mountFirearm`), on a watched body's view states, the store wired as both pages wire it.
 */

afterEach(() => { vi.restoreAllMocks(); });

const DT = 1 / 60;
const PS2 = { autoClear: true, getDrawingBufferSize: (v: Vector2) => v.set(640, 448), render: () => {} };
const EYE: [number, number, number] = [0, 50, 0];
const M40A1 = 102;   // a sniper: with ITEM.THERMAL in the kit its scope's lens is the thermal (R4P-110)
const THERMAL_KIT = [M40A1, HELD_SIDEARM.id, ITEM.THERMAL, 121, EMPTY_ITEM];
const PLAIN_KIT = [M40A1, HELD_SIDEARM.id, 126, 121, EMPTY_ITEM];

const restore: EffectOp = { op: 'other', cmd: 69, name: 'cmd 69', cameraFog: { restore: true } };
const colour = (rgb: [number, number, number]): EffectOp => ({ op: 'other', cmd: 28, name: 'CAMERA', cameraFog: { rgb, seconds: 0.001 } });
const program = (name: string, sequences: { activation: number; ops: EffectOp[] }[]): EffectProgram =>
  ({ name, root: 0, flags: 162, nodes: ['NA'], sequences: sequences.map((s, i) => ({ name: `s${i}`, ...s })) } as unknown as EffectProgram);
const SCRIPT = 'fog_color_indoors_mp62';
const cmd66: EffectCondition = { kind: 'other', set: 0, cmd: 66 };
const script = { ...program(SCRIPT, [{ activation: 1, ops: [
  { op: 'while', forever: true }, { op: 'wait', seconds: 0.03, range: 0, frames: null }, { op: 'if', conditions: [cmd66] },
  { op: 'other', cmd: 69, name: 'cmd 69' }, { op: 'else' }, { op: 'other', cmd: 69, name: 'cmd 69' }, { op: 'endif' }, { op: 'endWhile' },
] as EffectOp[] }]), flags: 0x21 } as EffectProgram;
/** The set's animations with their fog commands, as the 22 multiplayer maps hold them (`lensFogCommandsDisc.devdisc.test.ts`). */
const LENS_SET = [
  program('to_third_person_lens_fx', [{ activation: 1, ops: [restore] }]),
  program('to_first_person_lens_fx', [{ activation: 1, ops: [restore] }]),
  program('to_no_lens_fx', [{ activation: 1, ops: [restore] }]),
  program('to_nvg_lens_fx', [{ activation: 1, ops: [restore, colour([0, 0.02, 0])] }, { activation: 1, ops: [{ op: 'stopAnimation', anim: SCRIPT }] }]),
  program('to_thermal_lens_fx', [{ activation: 1, ops: [restore] }, { activation: 1, ops: [{ op: 'stopAnimation', anim: SCRIPT }, colour([0, 0, 0.01])] }]),
  program('to_binocs_lens_fx', [{ activation: 1, ops: [] }]),
  program('to_scope_lens_fx', [{ activation: 1, ops: [] }]),
  program('to_starlight_scope_lens_fx', [{ activation: 1, ops: [] }]),
];
const data = (programs: EffectProgram[], ambient: string[]): EffectData => ({
  archive: 'X', models: [], textures: [], absent: [], materials: ['UNKNOWN'], defaultMaterial: 0, marks: [], footprints: [],
  ambient, sceneNodes: [], hitAnims: [], missing: [], programs,
});

const BASE = [74, 74, 72];
const bodyOf = (view: number, id: number): BodyState => ({
  id, feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BodyFlag.Alive, stance: 0, landing: 0, jumps: 0,
  ground: 0, groundForward: 0, groundRight: 0, groundCls: 0, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
  overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0, trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0,
  travBlendWeight: 0, peek: 0, weapon: M40A1, slot: 0, view,
} as BodyState);

/** A dead watcher on `archive`, the watched seat 7 (`kit`); `lab`: the local body and the floor under mp62's four terms. */
function page(archive: string, o: { kit?: readonly number[]; lab?: boolean; programs?: EffectProgram[] } = {}) {
  const map = {
    name: archive, archive, night: { mission: true, lens: [0.2, 0.898, 0.2, 0.24] },
    camera: { fogEnabled: true, fogNear: 100, fogFar: 900, fogColor: BASE, fogAltitude: false, fogTop: 0, fogBottom: 0, hfov: 0.61, vfov: 0.4276 },
  } as unknown as LoadedMap;
  const feet: [number, number, number] = o.lab ? [1700, 174.9, 1534] : [0, 0, 9000];
  const region = o.lab ? 4 : 1;
  const fog: FogSettings = { enabled: false, near: 0, far: 0, color: [1, 2, 3], altitude: null };
  const store = new CameraFog(fog.color);
  const fly = new FlyCamera(document.createElement('canvas'));
  const walk = new WalkMode(fly);
  const remote = new RemotePlayers(new Scene());
  const zero = (): boolean => mp62FogZero(archive, feet, region, undefined, true);
  const firearm = mountFirearm({
    scene: new Scene(), fly, walk, play: new Play(), remote, hud: new Hud(), loadouts: new PlayerLoadout(), view: () => null,
    map: () => map, body: () => null, net: () => null, blocked: () => false,
    refreshFog: (lens) => { store.lens(mp62LensFog(lens, archive, feet, region, undefined, true)); },
    fogTint: (lens) => { store.setTint(lens); },
    fogRoundEnd: () => { store.roundEnd(); },
  });
  firearm.effects.setCameraIndoors(zero, (indoors) => { store.indoors(mp62IndoorsFog(archive, indoors, true)); });
  firearm.effects.setCameraFog((c) => { if ('restore' in c) store.restoreParams(zero()); else store.command(c.rgb); });
  store.load(fog, map);
  firearm.setView(map);
  firearm.setEffects(data(o.programs ?? [script, ...LENS_SET], archive === 'MP62' ? [SCRIPT] : []));
  fly.setPose({ x: EYE[0], y: EYE[1], z: EYE[2], yaw: 0, pitch: 0 });
  fly.camera.updateMatrixWorld();
  const d = fly.camera.getWorldDirection(new Vector3());
  const target: [number, number, number] = [EYE[0] + d.x * 1000, EYE[1] + d.y * 1000, EYE[2] + d.z * 1000];
  vi.spyOn(walk, 'isDead').mockReturnValue(true);
  firearm.died();
  remote.setKit(7, o.kit ?? PLAIN_KIT);
  let cmd = 100;
  const colourNow = (): number[] => [...store.colour()].map((c) => Math.round(c * 1000) / 1000);
  /** Two frames in the watched view state, `main.ts`'s order; the effects are not ticked (`script` ticks them). */
  const view = (state: number): number[] => {
    for (let f = 0; f < 2; f++) {
      firearm.beforeMove();
      firearm.gunFrame(DT, false);
      const pose: PovPose = { eye: EYE, target, yaw: 0, pitch: 0, near: lensOf(state) ? 2 : null, head: lensOf(state), offset: [0, 0] };
      const s: SubjectView = { id: 7, cmd, epoch: 1, pose, at: (k) => (k >= 0 ? bodyOf(state, 7) : null), spawns: () => 0 };
      fly.placeView(EYE, target);
      firearm.setSubjectView(s);
      firearm.aimReticle(DT);
      firearm.showReticle(PS2, false, false, false, true);
      firearm.feedHud(false);
      cmd += 1;
    }
    return colourNow();
  };
  const tick = (n: number): number[] => { for (let i = 0; i < n; i++) firearm.effects.update(DT, fly.camera); return colourNow(); };
  return { store, fog, firearm, view, tick, colourNow };
}

describe('the fog colour at a view-state change (r0004 FUN_001f0750, D4:L57905 on)', () => {
  it('the goggles: (0, 0.02, 0) x 255 whatever the map\'s colour, never the lens times it (Q-234, one forced capture, 3 of 3 trials)', () => {
    const p = page('MP5');
    p.view(0); p.view(1);
    expect(p.view(3)).toEqual([0, 5.1, 0]);
  });

  it('the goggles off, by the first person\'s 69 or by a plain scope that has no command: the base', () => {
    const p = page('MP5');
    p.view(3);
    expect(p.view(1)).toEqual(BASE);
    p.view(3);
    expect(p.view(5)).toEqual(BASE);   // the zoom tick's own write (D4:L181901-181909) is all that clears it here
  });

  it('the thermal scope: (0, 0, 0.01) x 255, at each of its view states', () => {
    const p = page('MP5', { kit: THERMAL_KIT });
    p.view(1);
    expect(p.view(5)).toEqual([0, 0, 2.55]);
    expect(p.view(6)).toEqual([0, 0, 2.55]);
  });

  it('the round\'s end puts the base back and it stays until the next view-state change', () => {
    const p = page('MP5');
    p.view(3);
    p.firearm.roundEndFog();
    expect(p.colourNow()).toEqual(BASE);
    expect(p.view(3)).toEqual(BASE);
    p.view(1);
    expect(p.view(3)).toEqual([0, 5.1, 0]);
  });
});

describe('mp62\'s drug lab (the four terms, D4:L181894-181900, D4:L145337-145353)', () => {
  it('the goggles over the script\'s black: command 28 has no map test', () => {
    const p = page('MP62', { lab: true });
    p.view(1);
    expect(p.tick(6)).toEqual([0, 0, 0]);
    expect(p.view(3)).toEqual([0, 5.1, 0]);
    expect(p.tick(6)).toEqual([0, 5.1, 0]);   // the script stopped
  });

  it('the goggles off to the first person: RestoreParams\' 0,0,0, before the script ticks', () => {
    const p = page('MP62', { lab: true });
    p.view(1); p.tick(6); p.view(3);
    expect(p.view(1)).toEqual([0, 0, 0]);
  });

  it('the goggles to a plain scope: the base write skipped and no command: the goggles\' colour stays until the script ticks', () => {
    const p = page('MP62', { lab: true });
    p.view(1); p.tick(6); p.view(3);
    expect(p.view(5)).toEqual([0, 5.1, 0]);
  });
});

describe('what the lens animation hands the page (Effects.lensAnimation)', () => {
  const handed = (programs: EffectProgram[], name: string): CameraFogCommand[] => {
    const fx = new Effects(() => 0.5), out: CameraFogCommand[] = [];
    fx.setCameraFog((c) => { out.push(c); });
    fx.setData(data(programs, []));
    fx.lensAnimation(name);
    return out;
  };
  it('the 69 then the 28, in the file\'s order', () => {
    expect(handed(LENS_SET, 'to_nvg_lens_fx')).toEqual([{ restore: true }, { rgb: [0, 0.02, 0], seconds: 0.001 }]);
    expect(handed(LENS_SET, 'to_thermal_lens_fx')).toEqual([{ restore: true }, { rgb: [0, 0, 0.01], seconds: 0.001 }]);
  });
  it('none inside an IF or in a sequence that does not start with the animation; to_no_lens_fx\'s for a missing one', () => {
    const guarded = program('to_nvg_lens_fx', [
      { activation: 1, ops: [{ op: 'if', conditions: [cmd66] }, colour([1, 1, 1]), { op: 'endif' }, restore] },
      { activation: 2, ops: [colour([1, 1, 1])] },
    ]);
    expect(handed([guarded], 'to_nvg_lens_fx')).toEqual([{ restore: true }]);
    expect(handed([LENS_SET[2]!], 'to_nvg_lens_fx')).toEqual([{ restore: true }]);
  });
  it('an authored map with no lens set: the goggles\' and the thermal\'s same colours (a labelled adaptation), nothing for the rest', () => {
    expect(handed([], 'to_nvg_lens_fx')).toEqual([{ rgb: [0, 0.02, 0], seconds: 0 }]);
    expect(handed([], 'to_thermal_lens_fx')).toEqual([{ rgb: [0, 0, 0.01], seconds: 0 }]);
    expect(handed([], 'to_first_person_lens_fx')).toEqual([]);
    expect(Object.keys(LENS_FOG_NO_SET_ADAPTATION)).toEqual(['to_nvg_lens_fx', 'to_thermal_lens_fx']);
  });
});

describe('the store (CameraFog)', () => {
  const map = { name: 'MP5', archive: 'MP5', camera: { fogEnabled: true, fogNear: 100, fogFar: 900, fogColor: BASE, fogAltitude: false, fogTop: 0, fogBottom: 0 } } as unknown as LoadedMap;
  const made = () => {
    const fog: FogSettings = { enabled: false, near: 0, far: 0, color: [1, 2, 3], altitude: null };
    const f = new CameraFog(fog.color);
    f.load(fog, map);
    return { f, fog };
  };
  it('the load fills the saved colour with the base (init_lens_fx\'s save at the map\'s start)', () => {
    const { f } = made();
    expect([...f.saved()]).toEqual(BASE);
    f.command([0, 0.02, 0]);
    expect(f.restoreParams(false)).toBe(true);
    expect([...f.colour()]).toEqual(BASE);
  });
  it('the fog slider under the goggles moves the base and the saved colour and leaves the command\'s colour (an adaptation)', () => {
    const { f, fog } = made();
    f.command([0, 0.02, 0]);
    expect(f.setBase(fog, [7, 8, 9])).toBe(false);
    expect(f.colour().map((c) => Math.round(c * 1000) / 1000)).toEqual([0, 5.1, 0]);
    f.restoreParams(false);
    expect([...f.colour()]).toEqual([7, 8, 9]);
  });
  it('setTint moves the rooms\' fog-off tint alone, never the colour (an adaptation)', () => {
    const { f, fog } = made();
    f.command([0, 0.02, 0]);
    expect(f.setTint([0.2, 0.898, 0.2, 0.24])).toBe(true);
    expect(f.setTint([0.2, 0.898, 0.2, 0.24])).toBe(false);
    expect(f.on(fog).tint).toEqual([0.2, 0.898, 0.2, 0.24]);
    expect(f.colour().map((c) => Math.round(c * 1000) / 1000)).toEqual([0, 5.1, 0]);
    expect(f.setTint(null)).toBe(true);
    expect(f.on(fog).tint).toBeUndefined();
  });
});
