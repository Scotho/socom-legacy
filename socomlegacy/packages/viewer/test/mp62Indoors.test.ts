import { describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import type { EffectCondition, EffectProgram, Grid, ParticleSource } from '@s2u/scene';
import type { EffectData } from '../src/effectData';
import type { FogSettings } from '../src/fog';
import type { LoadedMap } from '../src/loadMap';

/**
 * LATER 1669's CAMERA_INDOORS part (atlas lead L96; research 456 s4; reading, pending review): r0004's tick for the
 * script command `CAMERA_INDOORS` (r0004 0x00294b10, r0004 only, D4:L146402-146433, registered D4:L146509; it replaces
 * r0001's `CmdTickIndoorsTest` 0x002936b0, which answers the camera's +0x2b8) answers indoors on mp62 under the four
 * terms RestoreParams and the lens test (`mp62FogZero`), and the camera's +0x2b8 otherwise, as r0001 does (atlas-parity's
 * v0.4.35 read, l96-nightvision-1535.md, reading pending review). The disc's mp62 asks it: `MZANIM.ZAR`'s autostart
 * `fog_color_indoors_mp62` (every 0.03 s, IF set 0 cmd 66) and `lightning_flash_bright`'s `inside_check` (66 OR 72).
 *
 * The ground probe is stubbed as `effectsIndoors.test.ts` stubs it: one floor at y 0, "inside" where x < 0.
 */
vi.mock('@s2u/scene', async (original) => {
  const real = await original<typeof import('@s2u/scene')>();
  const column = (x: number) => (Number.isNaN(x) ? [] : [{ y: 0, poly: { inside: x < 0 ? 1 : 0 } }]);
  return {
    ...real,
    probeGround: (_grid: Grid, x: number) => column(x),
    probeFloor: (_grid: Grid, x: number, y: number) =>
      real.selectFloor(column(x) as unknown as Parameters<typeof real.selectFloor>[0], y + real.PROBE_LIFT, y),
  };
});

const { Effects } = await import('../src/effects');
const { DEFAULT_LIGHTING } = await import('../src/lighting');
const core = await import('../src/matchCore');
const { CameraFog, liftFog, MP62_FOG_ZERO_BELOW, mp62FogZero, mp62LensFog } = core;

const GRID = {} as Grid;

function source(name: string, on: boolean): ParticleSource {
  return {
    flagsA: on ? 0x3 : 0x1, flagsB: 0, name, setActive: on, node: -6, follow: false, perEvent: 1, events: -1, interval: null,
    perDistance: false, type: 4, streak: null, spin: null, offset: [0, 0, 0], baseVelocity: [0, 0, 0],
    worldVelocity: [0, -45, 0], baseFrom: 'fixed', worldFrom: 'fixed', baseScale: 0, worldScale: 0, baseUnit: false, worldUnit: false,
    atContext: false, atNode: false, positionBlock: null, randomVelocity: [[0, 0], [0, 0], [0, 0]], box: [[0, 0], [0, 0], [0, 0]],
    accel: [0, 0, 0], friction: 0, size: [1, 1], startAge: [0, 0], lifetime: [1, 1], nearFade: null, farFade: null, textures: [],
    textureMode: 'first', texture: null, colours: [], scales: [],
  };
}

/** A WHILE testing one operand each frame: indoors `inside` on, else `outside` on. */
function check(test: EffectCondition): EffectProgram {
  const p = (name: string, on: boolean) => ({ op: 'particles' as const, source: source(name, on) });
  return {
    name: 'fog_color_indoors_mp62', root: 0, flags: 0, nodes: ['NA'],
    sequences: [
      { name: 'NA', activation: 1, ops: [p('inside', false), p('outside', false)] },
      { name: 'NA', activation: 1, ops: [
        { op: 'while', forever: true },
        { op: 'if', conditions: [test] }, p('inside', true), p('outside', false),
        { op: 'else' }, p('inside', false), p('outside', true), { op: 'endif' },
        { op: 'wait', seconds: 0, range: 0, frames: 0 },
        { op: 'endWhile' },
      ] },
    ],
  };
}

/**
 * The night vision's lens animation as mp62's set holds it (research 456 s5; `mp62FogScriptDisc.devdisc.test.ts` pins the
 * disc's): its activation-1 `NA` sequence stops `fog_color_indoors_mp62` (STOP_ANIMATION 46).
 */
const NVG: EffectProgram = {
  name: 'to_nvg_lens_fx', root: 0, flags: 162, nodes: ['NA'],
  sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'stopAnimation', anim: 'lightning_flash_bright' }, { op: 'stopAnimation', anim: 'fog_color_indoors_mp62' }] }],
};

const data = (program: EffectProgram): EffectData => ({
  archive: 'T', models: [], textures: [], absent: [], materials: ['UNKNOWN'], defaultMaterial: 0, marks: [], footprints: [],
  ambient: [program.name], sceneNodes: [], hitAnims: [], missing: [], programs: [program, NVG],
});

function on(fx: InstanceType<typeof Effects>): string[] {
  const ps = (fx as unknown as { particles: { sources: Map<string, { config: ParticleSource; active: boolean }> } }).particles;
  return [...ps.sources.values()].filter((s) => s.active).map((s) => s.config.name).sort();
}

/** The camera over an outdoor floor (x 5): the floor alone answers outdoors. */
const outdoorCamera = (): PerspectiveCamera => {
  const c = new PerspectiveCamera();
  c.position.set(5, 10, 0);
  c.updateMatrixWorld();
  return c;
};

/** mp62's region-bit-2 floors are the drug lab (x 1595-1890, z 1092-1587, floor y 174.9; atlas-parity's read). */
const lab = (z: number): [number, number, number] => [1700, 174.9, z];
const LAB = 4, OUTSIDE = 1;

function run(mission: string, feet: [number, number, number], region: number, cmd = 66): string[] {
  const fx = new Effects(() => 0.5);
  fx.setWorld(() => GRID);
  fx.setPlayer(() => [5, 0, 0]);
  fx.setCameraIndoors(() => mp62FogZero(mission, feet, region));
  fx.setData(data(check({ kind: 'other', set: 0, cmd })));
  fx.update(1 / 30, outdoorCamera());
  return on(fx);
}

describe('CAMERA_INDOORS on mp62 (r0004 0x00294b10, D4:L146402-146433)', () => {
  it('in the lab at +0x24 1534 the camera answers indoors over an outdoor floor', () => {
    expect(run('MP62', lab(MP62_FOG_ZERO_BELOW - 1), LAB)).toEqual(['inside']);
  });

  it('in the lab at 1536 the floor answers, as today', () => {
    expect(run('MP62', lab(MP62_FOG_ZERO_BELOW + 1), LAB)).toEqual(['outside']);
  });

  it('outside the lab (a floor without region bit 2) the floor answers', () => {
    expect(run('MP62', lab(MP62_FOG_ZERO_BELOW - 1), OUTSIDE)).toEqual(['outside']);
  });

  it('another map is unchanged', () => {
    for (const m of ['MP64', 'MP5', 'MP6']) expect(run(m, lab(MP62_FOG_ZERO_BELOW - 1), LAB), m).toEqual(['outside']);
  });

  it('PLAYER_INDOORS (72) is not the override\'s: the floor under the feet answers', () => {
    expect(run('MP62', lab(MP62_FOG_ZERO_BELOW - 1), LAB, 72)).toEqual(['outside']);
  });
});

/**
 * The colour command 66 writes (r4 0x00294b10, D4:L146402-146433; the Codex review's finding 1): on mp62 only, after the
 * camera's +0x2b8 is read (D4:L146402) and forced true under the four terms (D4:L146405-146414), the FINAL answer picks
 * the write -- the base colour r4 0x004b82f0 (the map's camera colour, written by the load, D4:L238271-238277) when it is
 * false (D4:L146415-146423), 0,0,0,0 when it is true (D4:L146425-146430) -- into the camera's +0xd0..+0xdc, the one
 * store the goggles' lens also writes (MP62-LENS-FOG fold 3, the design read's (B)). Modelled as the two pages store it:
 * the load (`CameraFog.load`), the goggles' write (`mp62LensFog`, `CameraFog.lens`), and the write the page takes at the
 * command's execution (`mp62IndoorsFog` through `setCameraIndoors`'s second argument, `CameraFog.indoors`).
 */
const fogCamera = { fogEnabled: true, fogNear: 100, fogFar: 900, fogColor: [40, 50, 60], fogAltitude: false, fogTop: 0, fogBottom: 0 };
const fogMap = (archive: string): LoadedMap => ({ name: archive, archive, camera: fogCamera } as unknown as LoadedMap);
const nightLens = [0.2, 1.4, 0.3, 1] as const;
/** The clear colour `liftFog` puts behind the scene, the brighten's gain divided out (as `mp62LensFog.test.ts`). */
const shown = (fog: FogSettings): number[] => {
  const clears: number[][] = [];
  liftFog(new Scene(), fog, DEFAULT_LIGHTING, (rgb) => clears.push(rgb));
  const plain: number[][] = [];
  liftFog(new Scene(), { ...fog, color: [1, 1, 1] }, DEFAULT_LIGHTING, (rgb) => plain.push(rgb));
  const gain = plain[0]![0]!;
  return clears[0]!.map((c) => Math.round((c / gain) * 1000) / 1000);
};
/** The camera over an indoor floor (x -5): the floor alone answers indoors. */
const indoorCamera = (): PerspectiveCamera => {
  const c = new PerspectiveCamera();
  c.position.set(-5, 10, 0);
  c.updateMatrixWorld();
  return c;
};

/**
 * One page: the map's load, set 0's 66 run by `fog_color_indoors_mp62` from the map's start, then the goggles (null: off):
 * their lens write and the night vision's lens animation, which stops the script (research 456 s5) -- then the cameras.
 */
function page(mission: string, feet: [number, number, number], region: number, lens: readonly number[] | null, cameras: PerspectiveCamera[]): number[][] {
  const fog: FogSettings = { enabled: false, near: 0, far: 0, color: [0, 0, 0], altitude: null };
  const store = new CameraFog(fog.color);
  store.load(fog, fogMap(mission));
  const fx = new Effects(() => 0.5);
  fx.setWorld(() => GRID);
  fx.setPlayer(() => [5, 0, 0]);
  fx.setCameraIndoors(() => mp62FogZero(mission, feet, region), (indoors: boolean) => { store.indoors(core.mp62IndoorsFog(mission, indoors)); });
  fx.setData(data(check({ kind: 'other', set: 0, cmd: 66 })));
  if (lens) {
    store.lens(mp62LensFog(lens, mission, feet, region));
    fx.lensAnimation('to_nvg_lens_fx');
  }
  // Two frames per camera: the WHILE's first IF runs at `setData`, before a camera, and each later one after its WAIT.
  return cameras.map((c) => { fx.update(1 / 30, c); fx.update(1 / 30, c); return shown(store.on(fog)); });
}

describe('the colour CAMERA_INDOORS writes on mp62 (r0004 0x00294b10, D4:L146415-146430)', () => {
  it('(a) the terms false but the camera floor indoors: black, not the map colour; back outdoors, the base colour', () => {
    expect(page('MP62', lab(MP62_FOG_ZERO_BELOW + 1), LAB, null, [indoorCamera(), outdoorCamera()])).toEqual([[0, 0, 0], [40, 50, 60]]);
    expect(page('MP62', lab(MP62_FOG_ZERO_BELOW - 1), OUTSIDE, null, [indoorCamera()])).toEqual([[0, 0, 0]]);
  });

  // INVERTED by MP62-LENS-FOG's carry (research 456 s5): the night vision's animation stops the script, so no 66 writes
  // under the goggles -- outdoors the tint stays (before: the base overwrote it at the script's next tick).
  it('(b) outdoors with the goggles tint on: the script stopped, the tint stays (to_nvg_lens_fx\'s STOP_ANIMATION)', () => {
    expect(page('MP62', lab(MP62_FOG_ZERO_BELOW + 1), LAB, nightLens, [outdoorCamera(), outdoorCamera()])).toEqual([[8, 70, 18], [8, 70, 18]]);
  });

  it('the terms true: black (the camera forced indoors); the goggles then write nothing and stop the script: black kept', () => {
    expect(page('MP62', lab(MP62_FOG_ZERO_BELOW - 1), LAB, null, [outdoorCamera()])).toEqual([[0, 0, 0]]);
    expect(page('MP62', lab(MP62_FOG_ZERO_BELOW - 1), LAB, nightLens, [outdoorCamera()])).toEqual([[0, 0, 0]]);
  });

  it('another map: no write -- the map colour indoors, the tint kept outdoors', () => {
    for (const m of ['MP64', 'MP5', 'MP6']) {
      expect(page(m, lab(MP62_FOG_ZERO_BELOW + 1), LAB, null, [indoorCamera()]), m).toEqual([[40, 50, 60]]);
      expect(page(m, lab(MP62_FOG_ZERO_BELOW + 1), LAB, nightLens, [outdoorCamera()]), m).toEqual([[8, 70, 18]]);
    }
  });

  it('mp62IndoorsFog answers the write: 0,0,0 indoors, the base outdoors, none off mp62 or with no camera key', () => {
    expect(core.mp62IndoorsFog('MP62', true)).toEqual({ zero: true });
    expect(core.mp62IndoorsFog('MP62', false)).toEqual({ zero: false });
    expect(core.mp62IndoorsFog('MP5', true)).toBeNull();
    expect(core.mp62IndoorsFog('MP62', true, false)).toBeNull();
  });
});

/**
 * The Fable delta's F1 and the Codex review's finding 1 (cx-lens-fog-fix2): no write outlives its map. The original's
 * load rewrites the camera block, +0xd0..+0xdc included, from the new map's camera record (r0004 D4:L238271-238277: the
 * read into the camera's +0xc0, the block's +0x10..+0x1c to +0xd0..+0xdc), so neither mp62's black nor a goggles tint
 * carries to the next map: the new map shows its own colour until a writer runs (the design read's O1, O3).
 */
describe('the store across a map change (r0004 D4:L238271-238277)', () => {
  /**
   * One page over two maps: `first`'s load, its `fog_color_indoors_mp62` run by `Effects` (set 0's 66 writing through
   * `setCameraIndoors` at each execution; `indoors` picks the camera's floor), then the goggles -- their write and the
   * night vision's lens animation (`Effects.lensAnimation`) -- then two more frames, then the load of `second`. With the
   * goggles on the script is stopped (research 456 s5): no 66 writes after their write. Without the stop the script's
   * next 66 would overwrite the tint (the fresh review's N5: the case is driven through `Effects`, not by an order of
   * store calls).
   */
  function across(first: string, second: string, indoors: boolean, lens: readonly number[] | null): { before: number[]; after: number[] } {
    const fog: FogSettings = { enabled: false, near: 0, far: 0, color: [0, 0, 0], altitude: null };
    const store = new CameraFog(fog.color);
    store.load(fog, fogMap(first));
    const fx = new Effects(() => 0.5);
    fx.setWorld(() => GRID);
    fx.setPlayer(() => [5, 0, 0]);
    fx.setCameraIndoors(() => false, (inside: boolean) => { store.indoors(core.mp62IndoorsFog(first, inside)); });
    fx.setData(data(check({ kind: 'other', set: 0, cmd: 66 })));
    const camera = indoors ? indoorCamera() : outdoorCamera();
    fx.update(1 / 30, camera);
    fx.update(1 / 30, camera);
    if (lens) {
      store.lens({ lens });
      fx.lensAnimation('to_nvg_lens_fx');
    }
    fx.update(1 / 30, camera);
    fx.update(1 / 30, camera);
    const before = shown(store.on(fog));
    const other = { ...fogMap(second), camera: { ...fogCamera, fogColor: [90, 20, 70] } } as unknown as LoadedMap;
    store.load(fog, other);
    return { before, after: shown(store.on(fog)) };
  }

  it('mp62 indoors (black), then another map: that map\'s own colour', () => {
    for (const m of ['MP64', 'MP5', 'MP6']) expect(across('MP62', m, true, null), m).toEqual({ before: [0, 0, 0], after: [90, 20, 70] });
  });

  it('mp62 outdoors (the base colour), then another map: that map\'s own colour', () => {
    expect(across('MP62', 'MP5', false, null)).toEqual({ before: [40, 50, 60], after: [90, 20, 70] });
  });

  // CHANGED by MP62-LENS-FOG's carry (research 456 s5): the goggles stop the script, so their tint stands on mp62 too (before:
  // 66 overwrote it with black); the point held is the load's -- the next map shows its own colour, NOT the tint. Driven
  // through `Effects` (the fresh review's N5): it fails if `to_nvg_lens_fx`'s STOP_ANIMATION does not stop the script.
  it('the goggles on: their tint stands on mp62 (the script stopped); the next map\'s load writes its own colour, NOT a tint (Codex 1)', () => {
    expect(across('MP62', 'MP5', true, nightLens)).toEqual({ before: [8, 70, 18], after: [90, 20, 70] });
  });

  it('off mp62 66 writes nothing: the tint stands; the next map\'s load writes its own colour, untinted', () => {
    expect(across('MP5', 'MP6', true, nightLens)).toEqual({ before: [8, 70, 18], after: [90, 20, 70] });
  });

  it('a 66 write after the goggles\' write wins; a goggles write after it wins (the one +0xd0)', () => {
    const fog: FogSettings = { enabled: false, near: 0, far: 0, color: [0, 0, 0], altitude: null };
    const store = new CameraFog(fog.color);
    store.load(fog, fogMap('MP62'));
    store.lens({ lens: nightLens });
    expect(store.indoors(core.mp62IndoorsFog('MP62', true))).toBe(true);
    expect([...store.colour()]).toEqual([0, 0, 0]);
    expect(store.indoors(core.mp62IndoorsFog('MP62', true))).toBe(false);   // the same write: no refresh owed
    store.lens({ lens: nightLens });
    expect(shown(store.on(fog))).toEqual([8, 70, 18]);
    expect(store.indoors(core.mp62IndoorsFog('MP5', true))).toBe(false);    // off mp62: no write
    expect(shown(store.on(fog))).toEqual([8, 70, 18]);
  });
});
