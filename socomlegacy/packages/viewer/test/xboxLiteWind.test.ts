import { describe, expect, it, vi } from 'vitest';
import { Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, type Object3D } from 'three';
import {
  applyWindCommand, createWorldWind, GAME_FRAME_DT, GameFrameAccumulator, NewlibRand, tickWind,
  type EffectProgram, type ParticleSource, type WindCommand,
} from '@s2u/scene';
import type { EffectData } from '../src/effectData';
import { Effects, windStreamForPage } from '../src/effects';
import { ParticleGeometry } from '../src/particleGeometry';
import { walkingEffects } from '../src/xboxPrototype/walkingEffects';

/**
 * LITE-PARTICLE-WIND (LATER 2718; research 89 s25.3-s25.4): the Xbox Lite page's own effect host
 * (`../src/xboxPrototype/walkingEffects`) hands its particles the world's wind as the full page's host (`../src/effects`)
 * does -- `WIND` (75) sets the world's goals, the particles step in the wind as it stands, then the wind ticks once each
 * whole game frame on its own stream (`WIND_RAND_PLACEHOLDER`). No value of its own: the same wind, the same order.
 */

/** A flat (type 2) source at the caller's node, one particle at its first emitting tick, still, friction 10, weight 1 (`particleWind.test.ts`'s). */
const puff: ParticleSource = {
  flagsA: 0x80000 | 0x40000 | 0x8000 | 0x80 | 0x3, flagsB: 0, name: 'puff', setActive: true, node: -6, follow: false, perEvent: 1,
  events: 1, interval: 0.001, perDistance: false, type: 2, streak: null, spin: null, offset: [0, 0, 0], baseVelocity: [0, 0, 0],
  worldVelocity: [0, 0, 0], baseFrom: 'fixed', worldFrom: 'fixed', baseScale: 0, worldScale: 0, baseUnit: false, worldUnit: false,
  atContext: false, atNode: false, positionBlock: null, randomVelocity: [[0, 0], [0, 0], [0, 0]], box: [[0, 0], [0, 0], [0, 0]],
  accel: [0, 0, 0], friction: 10, wind: 1, size: [1, 1], startAge: [0, 0], lifetime: [100, 100], nearFade: null, farFade: null,
  textures: [], textureMode: 'first', texture: null, colours: [], scales: [],
};

/** `particleWind.test.ts`'s WIND command (MP64's): the goals 50 degrees at 5 u/s, each over half a second; a non-zero goal. */
const windCommand: WindCommand = {
  flags: 0x1ff, azimuth: Math.fround(0.872665), azimuthTime: 0.5, zenith: 0, zenithTime: 0.5, speed: 5, speedTime: 0.5,
  azimuthOffset: [-90, 90], azimuthOffsetRate: 10, zenithOffset: [-10, 10], zenithOffsetRate: 100, speedOffset: [-2, 2], speedOffsetRate: 4,
};

/** WIND, then the puff, then a long wait: the run lives (its source with it) through every frame the test steps. */
const program: EffectProgram = {
  name: 'wind_puff', root: 0, flags: 1, nodes: ['NA'],
  sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'wind', wind: windCommand }, { op: 'particles', source: puff }, { op: 'wait', seconds: 1000, range: 0, frames: null }] }],
};

const data: EffectData = {
  archive: 'fixture', programs: [program], models: [], textures: [], absent: [], materials: [], defaultMaterial: 0, marks: [],
  footprints: [], ambient: [], sceneNodes: [], hitAnims: [], missing: [],
};

const SEED = 0x5eed1234;
const camera = (): PerspectiveCamera => {
  const c = new PerspectiveCamera(49, 640 / 448, 1, 5000); c.position.set(0, 50, 60); c.lookAt(0, 0, 0); c.updateMatrixWorld(); return c;
};

/** The drawn particles' corners: every visible batch's positions up to the last vertex its draw range reaches, in order. */
function drawn(group: Object3D): number[] {
  const out: number[] = [];
  for (const child of group.children) {
    if (!(child instanceof Mesh) || !child.visible) continue;
    const a = child.geometry.attributes.position!.array as Float32Array, index = child.geometry.index;
    const { start, count } = child.geometry.drawRange;
    let last = start + count;
    if (index) { last = 0; for (let i = start; i < start + count && i < index.count; i++) last = Math.max(last, index.getX(i) + 1); }
    out.push(...Array.from(a.slice(0, last * 3)));
  }
  return out;
}

/** The first particle's centre (a flat square's four corners averaged). */
const centre = (corners: number[]): [number, number, number] =>
  [0, 1, 2].map((i) => (corners[i]! + corners[3 + i]! + corners[6 + i]! + corners[9 + i]!) / 4) as [number, number, number];

/**
 * A Lite host on the fixture: its particle draws fixed (`random`; null, the page's own `Math.random`), its wind stream
 * `windRand` (undefined: the host's own default).
 */
function lite(windRand?: (() => number) | null, random: (() => number) | null = () => 0.5) {
  const host = walkingEffects({
    data, grid: () => null, hull: () => null, feet: () => null, sound: () => {}, projectionAspect: null,
    ...(random ? { random } : {}), ...(windRand === undefined ? {} : { windRand }),
  });
  host.play('wind_puff', { node: new Matrix4(), position: [0, 0, 0] });
  return host;
}

/** The full page's host on the same program and draws, rooted at the caller's identity matrix (`particleWind.test.ts`'s `playProgram`). */
function full(windRand: (() => number) | null): Effects {
  const fx = new Effects(() => 0.5, () => {}, windRand);
  fx.playProgram(program, 'wind_fixture', new Matrix4());
  return fx;
}
const pageDrawn = (fx: Effects): number[] => drawn(fx.object.getObjectByName('particles')!);

/**
 * The puff on a bare particle system and a bare wind, stepped `frames` game frames: in the full page's order (`../src/effects`
 * `update`: the particles step in the wind as it stands, then the wind ticks), or -- `tickFirst` -- the wind ticked first.
 */
function replica(frames: number, tickFirst: boolean): number[] {
  const view = camera(), rand = windStreamForPage(SEED), wind = createWorldWind(), clock = new GameFrameAccumulator();
  const particles = new ParticleGeometry(() => 0.5, () => new MeshBasicMaterial());
  particles.setTextures(new Map()); particles.setProjectionAspect(null);
  applyWindCommand(wind, windCommand);
  particles.emit(puff, new Matrix4(), { position: [0, 0, 0] }, 'wind_puff', () => true);
  for (let i = 0; i < frames; i++) {
    const ticks = clock.advance(GAME_FRAME_DT);
    if (tickFirst) for (let k = 0; k < ticks; k++) tickWind(wind, GAME_FRAME_DT, rand);
    particles.setWind(wind.vector);
    particles.update(GAME_FRAME_DT, view);
    if (!tickFirst) for (let k = 0; k < ticks; k++) tickWind(wind, GAME_FRAME_DT, rand);
  }
  return drawn(particles.object);
}

describe('the Lite\'s particles drift in the world\'s wind as the full page\'s do (LATER 2718)', () => {
  it('WIND (75) then a puff: after 90 game frames the Lite\'s particle stands where the full page\'s does, to the bit, moved', () => {
    const view = camera();
    const a = lite(windStreamForPage(SEED)), b = lite(windStreamForPage(SEED)), fx = full(windStreamForPage(SEED));
    for (let i = 0; i < 90; i++) { a.update(GAME_FRAME_DT, view); b.update(GAME_FRAME_DT, view); fx.update(GAME_FRAME_DT, view); }
    const page = pageDrawn(fx);
    expect(a.stats().particles).toBe(1);
    expect(page.length).toBe(12);
    // The full page's particle drifted: whichever way the seeded gusts turned it, units from where it was emitted.
    const [px, , pz] = centre(page);
    expect(Math.hypot(px, pz)).toBeGreaterThan(1);
    // Two Lite hosts on one seed agree, and both agree with the full page's own host: equal to the bit.
    expect(drawn(b.object)).toEqual(drawn(a.object));
    expect(drawn(a.object)).toEqual(page);
    expect(a.windVector()).toEqual(fx.windVector());
  });

  it('at a display rate not the game\'s (1/60 s), the wind still ticks once a game frame: the same drift as the full page', () => {
    const view = camera();
    const a = lite(windStreamForPage(SEED)), fx = full(windStreamForPage(SEED));
    for (let i = 0; i < 180; i++) { a.update(1 / 60, view); fx.update(1 / 60, view); }
    const page = pageDrawn(fx);
    expect(Math.hypot(centre(page)[0], centre(page)[2])).toBeGreaterThan(1);
    expect(drawn(a.object)).toEqual(page);
    expect(a.windVector()).toEqual(fx.windVector());
  });

  it('the still-air seam: windRand null, the particle stands in still air, as the full page\'s seam', () => {
    const view = camera();
    const a = lite(null), fx = full(null);
    for (let i = 0; i < 90; i++) { a.update(GAME_FRAME_DT, view); fx.update(GAME_FRAME_DT, view); }
    expect(a.stats().particles).toBe(1);
    expect(centre(drawn(a.object))).toEqual([0, 0, 0]);
    expect(drawn(a.object)).toEqual(pageDrawn(fx));
    expect(a.windVector()).toEqual([0, 0, 0]);
  });

  it('the order: the frame\'s step reads the wind the frame before wrote (research 89 s25.4, L1248-PC2\'s trace)', () => {
    const view = camera(), a = lite(windStreamForPage(SEED));
    expect(a.windVector()).toEqual([0, 0, 0]);                       // unwritten until the first tick
    a.update(GAME_FRAME_DT, view);
    expect(Math.hypot(...a.windVector())).toBeGreaterThan(1);         // the first whole game frame ticked it
    for (let i = 1; i < 30; i++) a.update(GAME_FRAME_DT, view);
    // The bare system stepped in the full page's order is the Lite's, to the bit; ticked first, it is not.
    const inOrder = replica(30, false);
    expect(drawn(a.object)).toEqual(inOrder);
    expect(replica(30, true)).not.toEqual(inOrder);
  });

  it('the Lite\'s own stream by default: two hosts draw their own winds; a stream by the same rule, by hand, is the full page\'s', () => {
    const view = camera();
    const a = lite(), b = lite();
    for (let i = 0; i < 90; i++) { a.update(1 / 30, view); b.update(1 / 30, view); }
    expect(Math.hypot(...a.windVector())).toBeGreaterThan(0);
    expect(a.windVector()).not.toEqual(b.windVector());
    const r = new NewlibRand(SEED), c = lite(() => r.next()), fx = full(windStreamForPage(SEED));
    for (let i = 0; i < 30; i++) { c.update(GAME_FRAME_DT, view); fx.update(GAME_FRAME_DT, view); }
    expect(c.windVector()).toEqual(fx.windVector());
  });

  it('the wind takes nothing from the page\'s Math.random: the default stream\'s host draws what the still-air seam\'s does', () => {
    /** The page's `Math.random` draws while a Lite host is made (its particle draws the page's own), then over 90 held frames. */
    const draws = (windRand: (() => number) | null | undefined): { made: number; held: number } => {
      const spy = vi.spyOn(Math, 'random');
      try {
        const host = lite(windRand, null), made = spy.mock.calls.length;
        for (let i = 0; i < 90; i++) host.update(0, null);
        return { made, held: spy.mock.calls.length - made };
      } finally { spy.mockRestore(); }
    };
    expect(draws(undefined)).toEqual(draws(null));
  });
});

describe('a streak\'s tail is the motion its last step made: the Lite\'s dt-0 redraw moves no tail, as the full page\'s (C115-2)', () => {
  /** `particleWind.test.ts`'s counted stand-in for the wind's `rand()` stream: the middle value, 2r - 1 = 0. */
  const middle = (): number => 2 ** 30;
  /** `particleWind.test.ts`'s spark: a weighted streak (type 3, friction 10, weight 1) sideways along +x, kept alive by a forever loop. */
  const spark: EffectProgram = {
    name: 'spark_fixture', root: 0, flags: 1, nodes: ['NA'],
    sequences: [{ name: 'NA', activation: 1, ops: [
      { op: 'particles', source: { ...puff, name: 'spark', type: 3, worldVelocity: [6, 0, 0] } },
      { op: 'while', forever: true }, { op: 'wait', seconds: 0, range: 0, frames: 0 }, { op: 'endWhile' },
    ] }],
  };
  /** The spark played through the Lite's own host (`lite`'s, on the spark's data), its wind on the counted stream. */
  function liteSpark() {
    const host = walkingEffects({
      data: { ...data, programs: [spark] }, grid: () => null, hull: () => null, feet: () => null, sound: () => {}, projectionAspect: null,
      random: () => 0.5, windRand: middle,
    });
    host.play('spark_fixture', { node: new Matrix4(), position: [0, 0, 0] });
    return host;
  }

  it('a held clock\'s redraw just after the first gust ticked leaves the streak drawn as its step left it; play resumes as never redrawn', () => {
    const view = camera();
    const a = liteSpark(), b = liteSpark(), fx = new Effects(() => 0.5, () => {}, middle);
    fx.playProgram(spark, 'spark_fixture', new Matrix4());
    // Under one game frame twice (no wind tick): the source records its place, then emits; the third update steps the
    // particle in still air and ends the first whole game frame -- the wind ticks to its first gust after that step.
    for (const h of [a, b]) { h.update(0.01, view); h.update(0.01, view); }
    fx.update(0.01, view); fx.update(0.01, view);
    expect(a.windVector()).toEqual([0, 0, 0]);
    a.update(GAME_FRAME_DT, view); b.update(GAME_FRAME_DT, view); fx.update(GAME_FRAME_DT, view);
    expect(a.windVector()[2]).toBeCloseTo(-11, 5);                     // the wind moved after the step that drew the tail
    const stepped = drawn(a.object);
    expect(stepped).toHaveLength(12);                                  // one streak, drawn as a band (not a square)
    // The moving step is the full page's own, to the bit. The full page is not redrawn at dt 0 here: its own gate is
    // cx-windtail's (6b52eb60cd), not in this tree; at that rule its dt-0 redraw draws this same stepped tail.
    expect(stepped).toEqual(pageDrawn(fx));
    a.update(0, view);                                                 // a held clock's redraw: dt 0, a redraw that moves nothing
    expect(drawn(a.object)).toEqual(stepped);
    a.update(0, view);                                                 // and a second
    expect(drawn(a.object)).toEqual(stepped);
    for (let i = 0; i < 30; i++) { a.update(GAME_FRAME_DT, view); b.update(GAME_FRAME_DT, view); fx.update(GAME_FRAME_DT, view); }
    expect(drawn(a.object)).toEqual(drawn(b.object));
    expect(drawn(a.object)).toEqual(pageDrawn(fx));
    // The Lite's wind reached the particle: a second of the -z gust has carried it downwind.
    const z = drawn(a.object).filter((_, i) => i % 3 === 2);
    expect(z.reduce((s, v) => s + v, 0) / z.length).toBeLessThan(-5);
  });
});
