import { describe, expect, it, vi } from 'vitest';
import { Matrix4, MeshBasicMaterial, PerspectiveCamera, type Mesh } from 'three';
import { GAME_FRAME_DT, frictionFactor, type EffectProgram, type ParticleSource, type WindCommand } from '@s2u/scene';
import { ParticleGeometry } from '../src/particleGeometry';
import { Effects } from '../src/effects';

/**
 * PARTICLE-WIND (LATER 2517; research 89 s25): the page's particles pulled toward the world's wind in their friction
 * stage (r0004 `FUN_003458c0` D4:L246993-247021), one wind a world on the page, ticked once a game frame. A particle
 * system built alone is in still air: what every existing particle test builds.
 */

/** A flat (type 2) source that emits one particle at its first tick at the origin, its velocity `v`, friction `k`, weight `wind`. */
function source(v: [number, number, number], k: number, wind: number): ParticleSource {
  return {
    flagsA: 0x80000 | 0x40000 | 0x8000 | 0x80 | 0x3, flagsB: 0, name: 'puff', setActive: true, node: -6, follow: false, perEvent: 1,
    events: 1, interval: 0.001, perDistance: false, type: 2, streak: null, spin: null, offset: [0, 0, 0], baseVelocity: [0, 0, 0],
    worldVelocity: v, baseFrom: 'fixed', worldFrom: 'fixed', baseScale: 0, worldScale: 0, baseUnit: false, worldUnit: false,
    atContext: false, atNode: false, positionBlock: null, randomVelocity: [[0, 0], [0, 0], [0, 0]], box: [[0, 0], [0, 0], [0, 0]],
    accel: [0, 0, 0], friction: k, wind, size: [1, 1], startAge: [0, 0], lifetime: [100, 100], nearFade: null, farFade: null,
    textures: [], textureMode: 'first', texture: null, colours: [], scales: [],
  };
}

const camera = new PerspectiveCamera();
camera.position.set(0, 50, 60); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();

/** The first drawn particle's centre (a flat square's four corners averaged). */
function centre(particles: ParticleGeometry<MeshBasicMaterial>): [number, number, number] {
  const mesh = particles.object.children.find((c) => c.visible) as Mesh;
  const a = mesh.geometry.attributes.position!.array;
  return [0, 1, 2].map((i) => (a[i]! + a[3 + i]! + a[6 + i]! + a[9 + i]!) / 4) as [number, number, number];
}

/** One particle emitted from `s` and stepped `n` times at `dt`; its centre after. `wind`: handed in before each step, or none. */
function flown(s: ParticleSource, n: number, dt: number, wind?: [number, number, number]): [number, number, number] {
  const particles = new ParticleGeometry(() => 0.5, () => new MeshBasicMaterial());
  particles.emit(s, new Matrix4(), {}, 'fixture', () => true);
  particles.update(dt, camera);                                      // the first tick records the place, emits nothing
  for (let i = 0; i < n; i++) { if (wind) particles.setWind(wind); particles.update(dt, camera); }
  expect(particles.count()).toBe(1);
  return centre(particles);
}

describe('a particle system built alone is in still air (the existing particle tests unmoved)', () => {
  it('a weight-1 source with a friction decays to rest along its own line, as before the wind: the friction alone', () => {
    const dt = 1 / 60, k = 3, n = 120;
    const [x, y, z] = flown(source([12, 0, -6], k, 1), n, dt);
    // The step before the wind, by hand: a second of `pos += v dt; v *= d` after the emitting tick's sub-step.
    let px = 0, pz = 0, vx = 12, vz = -6;
    const d = frictionFactor(k, dt);
    for (let i = 0; i < n; i++) { px += vx * dt; pz += vz * dt; vx *= d; vz *= d; }
    // The drawn corners are a Float32Array's: the centre to the f32's own grain at this size (2^-20 at 7.6).
    expect(x).toBeCloseTo(px, 5); expect(y).toBe(0); expect(z).toBeCloseTo(pz, 5);
  });
});

describe('the friction stage pulls toward the wind times the source\'s weight (r0004 FUN_003458c0 D4:L246993-247021)', () => {
  const wind: [number, number, number] = [-3.5, 0, -13.6];

  it('weight 1 reaches the wind: after 4 s at friction 10 the particle moves at the wind\'s speed, downwind', () => {
    const dt = GAME_FRAME_DT;
    const a = flown(source([0, 0, 0], 10, 1), 120, dt, wind);
    const b = flown(source([0, 0, 0], 10, 1), 121, dt, wind);
    expect((b[0] - a[0]) / dt).toBeCloseTo(-3.5, 2);
    expect((b[2] - a[2]) / dt).toBeCloseTo(-13.6, 2);
    expect(a[2]).toBeLessThan(-45);                                   // about 13.6 x (4 - 0.17) u downwind
  });

  it('weight 0 is not moved by the wind; friction 0 never reaches it', () => {
    expect(flown(source([0, 0, 0], 3, 0), 120, GAME_FRAME_DT, wind)).toEqual([0, 0, 0]);
    expect(flown(source([0, 0, 0], 0, 1), 120, GAME_FRAME_DT, wind)).toEqual([0, 0, 0]);
  });

  it('weight 0.5 drifts at half the wind', () => {
    const dt = GAME_FRAME_DT;
    const a = flown(source([0, 0, 0], 10, 0.5), 60, dt, wind), b = flown(source([0, 0, 0], 10, 0.5), 61, dt, wind);
    expect((b[2] - a[2]) / dt).toBeCloseTo(-6.8, 3);
  });
});

/** A counted stand-in for the wind's `rand()` stream: the middle value, 2r - 1 = 0. */
function counted(): { next: () => number; drawn: () => number } {
  let n = 0;
  return { next: () => { n++; return 2 ** 30; }, drawn: () => n };
}

describe('one wind a world on the page, ticked once a game frame (research 89 s25.4)', () => {
  it('three draws a game frame whatever the display rate: one second at 144 Hz and at 30 Hz both tick 29 frames', () => {
    for (const hz of [144, 30, 60]) {
      const r = counted();
      const fx = new Effects(() => 0.5, () => {}, r.next);
      for (let i = 0; i < hz; i++) fx.update(1 / hz, null);
      expect(r.drawn(), `${hz} Hz`).toBe(3 * Math.floor(1 / GAME_FRAME_DT));
    }
  });

  it('the default wind: toward -z at 8 + 3 = 11 u/s after its first tick, the middle draw moving no offset', () => {
    const r = counted();
    const fx = new Effects(() => 0.5, () => {}, r.next);
    expect(fx.windVector()).toEqual([0, 0, 0]);                       // unwritten until the first tick
    fx.update(GAME_FRAME_DT + 1e-6, null);
    const [x, y, z] = fx.windVector();
    expect(Math.abs(x)).toBeLessThan(1e-6); expect(y).toBe(0); expect(z).toBeCloseTo(-11, 5);
  });

  it('the still-air seam: no stream, no wind -- every particle as before', () => {
    const fx = new Effects(() => 0.5, () => {}, null);
    for (let i = 0; i < 60; i++) fx.update(1 / 30, null);
    expect(fx.windVector()).toEqual([0, 0, 0]);
  });

  it('a page\'s own stream by default: two pages draw their own winds', () => {
    const a = new Effects(() => 0.5, () => {}), b = new Effects(() => 0.5, () => {});
    for (let i = 0; i < 90; i++) { a.update(1 / 30, null); b.update(1 / 30, null); }
    expect(a.windVector()).not.toEqual(b.windVector());
  });

  it('reseed (the devmode instrument) restarts the wind from its reset on a stream seeded from the seed: the same drift each run', () => {
    const a = new Effects(() => 0.5, () => {}), b = new Effects(() => 0.5, () => {});
    a.update(0.5, null);
    a.reseed(7); b.reseed(7);
    for (let i = 0; i < 90; i++) { a.update(1 / 30, null); b.update(1 / 30, null); }
    expect(a.windVector()).toEqual(b.windVector());
  });

  it('a WIND command (set 0 command 75) run by a program sets the world\'s goals: MP64\'s turns the wind to 50 degrees at 5 u/s', () => {
    const r = counted();
    const fx = new Effects(() => 0.5, () => {}, r.next);
    const wind: WindCommand = {
      flags: 0x1ff, azimuth: Math.fround(0.872665), azimuthTime: 0.5, zenith: 0, zenithTime: 0.5, speed: 5, speedTime: 0.5,
      azimuthOffset: [-90, 90], azimuthOffsetRate: 10, zenithOffset: [-10, 10], zenithOffsetRate: 100, speedOffset: [-2, 2], speedOffsetRate: 4,
    };
    const program: EffectProgram = { name: 'bugs_flying', root: 0, flags: 1, nodes: ['NA'], sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'wind', wind }] }] };
    fx.playProgram(program, 'wind_fixture', new Matrix4());
    for (let i = 0; i < 30; i++) fx.update(GAME_FRAME_DT, null);
    const [x, , z] = fx.windVector();
    // Speed 5 + its offset (3 clamped to the command's +-2: 2) = 7, at 50 degrees: (-sin, -cos) x 7.
    expect(Math.hypot(x, z)).toBeCloseTo(7, 4);
    expect(Math.atan2(-x, -z)).toBeCloseTo(0.872665, 4);
  });
});

describe('the wind takes nothing from the page\'s Math.random (the review\'s finding 6)', () => {
  /** The page's `Math.random` draws while `make` runs, then over 90 held frames (dt 0) of what it made. */
  function draws(make: () => Effects): { made: number; held: number } {
    const spy = vi.spyOn(Math, 'random');
    try {
      const fx = make();
      const made = spy.mock.calls.length;
      for (let i = 0; i < 90; i++) fx.update(0, null);
      return { made, held: spy.mock.calls.length - made };
    } finally { spy.mockRestore(); }
  }

  it('the page\'s effects draw from Math.random as at the base: the same draws at their making, none over held frames', () => {
    // The base (ccfd3af369), measured 2026-12-15 with its own viewer sources: 24 draws at the making (three's object ids,
    // `MathUtils.generateUUID`), 0 over 90 held frames. The still-air seam's making is the base's (no wind stream is made);
    // the page's default must draw no more -- one draw more shifts every later draw a seeded spec sees
    // (`e2e/zz-frame-identity.spec.ts` seeds `Math.random` by `addInitScript`).
    const base = draws(() => new Effects(Math.random, () => {}, null));
    const page = draws(() => new Effects(Math.random, () => {}));
    expect(page).toEqual(base);
    expect(page.held).toBe(0);
  });
});

describe('a streak\'s tail is the motion its last step made: a redraw that moves nothing moves no tail (C115-2)', () => {
  /** A weighted streak (type 3, friction 10, weight 1) sideways along +x, kept alive by a forever loop, played through Effects. */
  function spark(r: () => number): Effects {
    const fx = new Effects(() => 0.5, () => {}, r);
    const s: ParticleSource = { ...source([6, 0, 0], 10, 1), name: 'spark', type: 3 };
    const program: EffectProgram = {
      name: 'spark_fixture', root: 0, flags: 1, nodes: ['NA'],
      sequences: [{ name: 'NA', activation: 1, ops: [
        { op: 'particles', source: s },
        { op: 'while', forever: true }, { op: 'wait', seconds: 0, range: 0, frames: 0 }, { op: 'endWhile' },
      ] }],
    };
    fx.playProgram(program, 'spark_fixture', new Matrix4());
    return fx;
  }

  /** The drawn particles' corners (one quad a particle), as numbers. */
  function drawn(fx: Effects): number[] {
    const mesh = fx.object.getObjectByName('particles')!.children.find((c) => c.visible) as Mesh;
    const n = mesh.geometry.drawRange.count === Infinity ? 6 : mesh.geometry.drawRange.count;
    return Array.from(mesh.geometry.attributes.position!.array.slice(0, (n / 6) * 12));
  }

  it('a paused redraw just after the first gust ticked leaves the streak drawn as its step left it; play resumes as never paused', () => {
    const ra = counted(), rb = counted();
    const a = spark(ra.next), b = spark(rb.next);
    // Under one game frame twice (no wind tick): the source records its place, then emits; the third update steps the
    // particle in still air and ends the first whole game frame -- the wind ticks to its first gust after that step.
    for (const fx of [a, b]) { fx.update(0.01, camera); fx.update(0.01, camera); }
    expect(a.windVector()).toEqual([0, 0, 0]);
    a.update(GAME_FRAME_DT, camera); b.update(GAME_FRAME_DT, camera);
    expect(a.windVector()[2]).toBeCloseTo(-11, 5);                     // the wind moved after the step that drew the tail
    const stepped = drawn(a);
    expect(stepped).toHaveLength(12);                                  // one streak, drawn as a band (not a square)
    a.paused = true;
    a.update(GAME_FRAME_DT, camera);                                   // paused: dt 0, a redraw that moves nothing
    expect(drawn(a)).toEqual(stepped);
    a.update(0, camera);                                               // and a held clock's redraw
    expect(drawn(a)).toEqual(stepped);
    a.paused = false;
    for (let i = 0; i < 30; i++) { a.update(GAME_FRAME_DT, camera); b.update(GAME_FRAME_DT, camera); }
    expect(drawn(a)).toEqual(drawn(b));
    // The page's wind reached the particle: a second of the -z gust has carried it downwind.
    const z = drawn(a).filter((_, i) => i % 3 === 2);
    expect(z.reduce((s, v) => s + v, 0) / z.length).toBeLessThan(-5);
  });
});
