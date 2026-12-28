import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import type { EffectCondition, EffectOp, EffectProgram } from '@s2u/scene';
import type { EffectData } from '../src/effectData';
import { Effects, LENS_ANIM_CALL_ONCE_PLACEHOLDER, LENS_ANIM_COMMANDS_READING } from '../src/effects';
import type { FogSettings } from '../src/fog';
import type { LoadedMap } from '../src/loadMap';
import { CameraFog, MP62_SCRIPT_UNDER_LENS_READING, mp62IndoorsFog, mp62LensFog } from '../src/matchCore';
import { lensAnimationOf, NO_LENS_ANIM } from '../src/sights';

/**
 * MP62-LENS-FOG's carry (research 456 s5; reading, pending review): the lens animation a view state starts carries
 * STOP_ANIMATION (46) and CALL_ANIMATION (45) commands for mp62's self-starting `fog_color_indoors_mp62`. As read off
 * `RUN\MP\MP62\MZANIM.ZAR` (r0001 and r0004 discs alike; pinned by `mp62FogScriptDisc.devdisc.test.ts`):
 * `to_nvg_lens_fx` and `to_thermal_lens_fx` stop it (their activation-1 `NA` sequence); `to_no_lens_fx`
 * (`reset_transition_animations`), `to_first_person_lens_fx`, `to_third_person_lens_fx`, `to_binocs_lens_fx`,
 * `to_scope_lens_fx` and `to_starlight_scope_lens_fx` (`turnoniris`) call it. Which animation a view state starts is the
 * zoom tick's switch (r0001 `FUN_001f0750` D:L52941-53172; r0004 D4:L57907-58138): 0 third person, 1 first person,
 * 2 the thermal, 3 the night vision (D:L53022-53041; D4:L57988-58010), 4 the binoculars, 5-12 the scope's own, any other
 * `to_no_lens_fx` -- and `to_no_lens_fx` too when the state's own is not in the set (`DAT_00408ca4`, D:L52952 and each
 * case's first assignment). The synthetic programs here carry those commands in those sequences; the store is the page's
 * (`CameraFog`), command 66's write the page's (`mp62IndoorsFog`).
 */

const op = {
  stop: (anim: string): EffectOp => ({ op: 'stopAnimation', anim }),
  call: (anim: string): EffectOp => ({ op: 'call', anim }),
  other: (cmd: number): EffectOp => ({ op: 'other', cmd, name: `cmd${cmd}` }),
};
const cmd66: EffectCondition = { kind: 'other', set: 0, cmd: 66 };
const program = (name: string, flags: number, sequences: { name: string; activation: number; ops: EffectOp[] }[]): EffectProgram =>
  ({ name, root: 0, flags, nodes: ['NA'], sequences } as unknown as EffectProgram);

/** mp62's script, as on the disc: a forever WHILE, a WAIT, `IF set 0 cmd 66` with a 69 in both branches. */
const SCRIPT = program('fog_color_indoors_mp62', 0x21, [{ name: 'NA', activation: 1, ops: [
  { op: 'while', forever: true }, { op: 'wait', seconds: 0.03, range: 0, frames: null },
  { op: 'if', conditions: [cmd66] }, op.other(69), { op: 'else' }, op.other(69), { op: 'endif' }, { op: 'endWhile' },
] }]);
const STOPS = (name: string): EffectProgram => program(name, 162, [
  { name: 'reset_transition_animations', activation: 1, ops: [op.stop('reset_iris_effect_dark'), op.stop('reset_iris_effect_light')] },
  { name: 'NA', activation: 1, ops: [op.stop('lightning_flash_bright'), op.stop('fog_color_indoors_mp62'), op.other(35)] },
]);
const NO_LENS = program('to_no_lens_fx', 34, [
  { name: 'reset_transition_animations', activation: 1, ops: [op.stop('reset_iris_effect_dark'), op.call('fog_color_indoors_mp62')] },
]);
const TURN_ON = (name: string): EffectProgram => program(name, 162, [
  { name: 'always', activation: 1, ops: [op.other(36)] },
  { name: 'turnoniris', activation: 1, ops: [{ op: 'if', conditions: [cmd66] }, op.other(34), { op: 'else' }, op.other(34), { op: 'endif' }, op.call('fog_color_indoors_mp62')] },
]);
/** Not run: a call inside an IF, and one in an activation-2 sequence (`LENS_ANIM_COMMANDS_READING`). */
const GUARDED = program('to_binocs_lens_fx', 162, [
  { name: 'check', activation: 1, ops: [{ op: 'if', conditions: [cmd66] }, op.call('fog_color_indoors_mp62'), { op: 'endif' }] },
  { name: 'later', activation: 2, ops: [op.call('fog_color_indoors_mp62')] },
]);

const PROGRAMS = [SCRIPT, STOPS('to_nvg_lens_fx'), STOPS('to_thermal_lens_fx'), NO_LENS, TURN_ON('to_first_person_lens_fx'), TURN_ON('to_scope_lens_fx')];
const data = (programs: EffectProgram[]): EffectData => ({
  archive: 'MP62', models: [], textures: [], absent: [], materials: ['UNKNOWN'], defaultMaterial: 0, marks: [], footprints: [],
  ambient: ['fog_color_indoors_mp62'], sceneNodes: [], hitAnims: [], missing: [], programs,
});

const fogCamera = { fogEnabled: true, fogNear: 100, fogFar: 900, fogColor: [40, 50, 60], fogAltitude: false, fogTop: 0, fogBottom: 0 };
const nightLens = [0.2, 1.4, 0.3, 1] as const;
const camera = new PerspectiveCamera();
const FRAME = 525 / 15734;

/**
 * One mp62 page: the load, then the script's 66 writing the store per execution (`indoors`: the camera's final answer --
 * the lab's forced indoors, or outdoors), the goggles' lens write (`lab`: under the four terms, no write) and the lens
 * animation of the view state (`lensAnimation`).
 */
function mp62Page(indoors: boolean, lab = false) {
  const fog: FogSettings = { enabled: false, near: 0, far: 0, color: [0, 0, 0], altitude: null };
  const store = new CameraFog(fog.color);
  store.load(fog, { name: 'MP62', archive: 'MP62', camera: fogCamera } as unknown as LoadedMap);
  const fx = new Effects(() => 0.5);
  let writes = 0;
  fx.setCameraIndoors(() => indoors, (inside) => { writes++; store.indoors(mp62IndoorsFog('MP62', inside)); });
  fx.setData(data(PROGRAMS));
  const ticks = (n: number): number => { const before = writes; for (let i = 0; i < n; i++) fx.update(FRAME, camera); return writes - before; };
  const goggles = (on: boolean): void => {
    store.lens(lab ? null : mp62LensFog(on ? nightLens : null, 'MP62', null, 0));
    fx.lensAnimation(lensAnimationOf(on ? 3 : 1, false, true));
  };
  return { store, fx, ticks, goggles, colour: () => [...store.colour()].map((c) => Math.round(c * 1000) / 1000) };
}

describe('the view state\'s lens animation (FUN_001f0750 D:L52941-53172; r0004 D4:L57907-58138)', () => {
  it('3 the night vision, 2 the thermal, 0 / 1 / 4 the third person, first person, binoculars; 5-12 the scope\'s; else to_no_lens_fx', () => {
    expect(lensAnimationOf(3, false, false)).toBe('to_nvg_lens_fx');
    expect(lensAnimationOf(2, false, false)).toBe('to_thermal_lens_fx');
    expect(lensAnimationOf(0, false, false)).toBe('to_third_person_lens_fx');
    expect(lensAnimationOf(1, false, false)).toBe('to_first_person_lens_fx');
    expect(lensAnimationOf(4, false, false)).toBe('to_binocs_lens_fx');
    expect(lensAnimationOf(5, false, false)).toBe('to_scope_lens_fx');
    expect(lensAnimationOf(12, false, true)).toBe('to_starlight_scope_lens_fx');
    expect(lensAnimationOf(7, true, true)).toBe('to_thermal_lens_fx');
    expect(lensAnimationOf(13, false, false)).toBe(NO_LENS_ANIM);
    expect(NO_LENS_ANIM).toBe('to_no_lens_fx');
  });
});

describe('the goggles stop mp62\'s fog script and the other lens animations restart it (research 456 s5)', () => {
  it('outdoors on mp62 with the goggles on: the tint stays over the ticks where 66 would have written the base', () => {
    const p = mp62Page(false);
    expect(p.ticks(10)).toBeGreaterThan(0);
    expect(p.colour()).toEqual([40, 50, 60]);
    p.goggles(true);
    expect(p.colour()).toEqual([8, 70, 18]);
    expect(p.ticks(30)).toBe(0);
    expect(p.colour()).toEqual([8, 70, 18]);
  });

  it('in the lab (the four terms) with the goggles on: no black written -- the store keeps the last write', () => {
    const p = mp62Page(true, true);
    p.ticks(5);
    expect(p.colour()).toEqual([0, 0, 0]);   // the script's black before the goggles
    p.store.roundEnd();                       // a base write (W9), so a later black is the script's
    expect(p.colour()).toEqual([40, 50, 60]);
    p.goggles(true);                          // the lens write skipped under the terms; the script stopped
    expect(p.ticks(30)).toBe(0);
    expect(p.colour()).toEqual([40, 50, 60]);
  });

  it('the goggles off: the first person\'s animation calls the script again and 66\'s writes resume (the base outdoors)', () => {
    const p = mp62Page(false);
    p.goggles(true);
    p.ticks(10);
    p.goggles(false);
    expect(p.ticks(30)).toBeGreaterThanOrEqual(30);
    expect(p.colour()).toEqual([40, 50, 60]);
  });

  it('the thermal stops it as the night vision does; to_no_lens_fx and the scope\'s animation restart it', () => {
    const p = mp62Page(false);
    for (const [stop, start] of [['to_thermal_lens_fx', 'to_no_lens_fx'], ['to_nvg_lens_fx', 'to_scope_lens_fx']] as const) {
      expect(p.fx.lensAnimation(stop)).toBe(true);
      expect(p.ticks(10)).toBe(0);
      expect(p.fx.lensAnimation(start)).toBe(true);
      expect(p.ticks(10)).toBeGreaterThanOrEqual(10);
    }
  });

  it('a call while the script runs starts no second run (LENS_ANIM_CALL_ONCE_PLACEHOLDER, unread in the original): one write a WAIT', () => {
    const p = mp62Page(false);
    const one = p.ticks(30);
    expect(p.fx.lensAnimation('to_first_person_lens_fx')).toBe(false);
    expect(p.fx.lensAnimation('to_no_lens_fx')).toBe(false);
    expect(p.ticks(30)).toBe(one);
    expect(p.fx.stats().ambient).toEqual(['fog_color_indoors_mp62']);
  });

  it('a state\'s animation not in the set falls back to to_no_lens_fx (the zoom tick\'s DAT_00408ca4)', () => {
    const p = mp62Page(false);
    p.fx.lensAnimation('to_nvg_lens_fx');
    expect(p.ticks(10)).toBe(0);
    expect(p.fx.lensAnimation('to_third_person_lens_fx')).toBe(true);   // absent here: to_no_lens_fx's call
    expect(p.ticks(10)).toBeGreaterThanOrEqual(10);
  });

  it('a call inside an IF or in an activation-2 sequence is not run (LENS_ANIM_COMMANDS_READING)', () => {
    const fx = new Effects(() => 0.5);
    fx.setCameraIndoors(() => false, () => {});
    fx.setData(data([SCRIPT, STOPS('to_nvg_lens_fx'), NO_LENS, GUARDED]));
    fx.lensAnimation('to_nvg_lens_fx');
    expect(fx.lensAnimation('to_binocs_lens_fx')).toBe(false);
    expect(fx.stats().ambient).toEqual([]);
  });

  it('only the map\'s self-starting animations are called; off mp62 (no script in the set) nothing changes', () => {
    const fx = new Effects(() => 0.5);
    fx.setData({ ...data([STOPS('to_nvg_lens_fx'), NO_LENS]), ambient: [] });
    expect(fx.lensAnimation('to_nvg_lens_fx')).toBe(false);
    expect(fx.lensAnimation('to_no_lens_fx')).toBe(false);
    expect(fx.stats().ambient).toEqual([]);
    expect(new Effects(() => 0.5).lensAnimation('to_nvg_lens_fx')).toBe(false);   // no map
  });

  it('the readings', () => {
    expect(MP62_SCRIPT_UNDER_LENS_READING).toBe('the lens animations stop and restart it');
    expect(LENS_ANIM_COMMANDS_READING).toBe('the start sequences\' unconditional stops, calls of the map\'s self-starting animations, and the camera\'s fog colour');
    expect(LENS_ANIM_CALL_ONCE_PLACEHOLDER).toBe('none while a run of it is live');
  });
});

describe('the page starts the view state\'s lens animation at a view-state change (matchFirearm.ts viewFrame)', () => {
  const lines = readFileSync(new URL('../src/matchFirearm.ts', import.meta.url), 'utf8').split(/\r?\n/);
  it('one call, from the state, the thermal and the night, keyed by lensAnimStart (the view and its state); reset with the map\'s effects', () => {
    const calls = lines.filter((l) => /effects\.lensAnimation\(/.test(l));
    expect(calls).toHaveLength(1);
    const at = lines.indexOf(calls[0]!);   // the base write first, then the animation (r0004 parity A11, D4:L57905)
    expect(lines[at - 2]).toMatch(/if \(lensAnimStart\(lensAnim, lensFrom, state, name\)\) \{/);
    expect(lines[at - 1]).toMatch(/d\.refreshFog\(null\);/);
    expect(lines.filter((l) => /const name = lensAnimationOf\(state, /.test(l))).toHaveLength(1);
    expect(lines.filter((l) => /lensAnim = null;/.test(l)).length).toBeGreaterThanOrEqual(1);
  });
});
