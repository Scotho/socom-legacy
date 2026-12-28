// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Matrix4, PerspectiveCamera, Scene } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import { cutRelease, GRAIN, loopCycleTicks, loopNextTone, renderLoopCycle, renderSound, SampleCache, type RenderedSound, type SoundBank } from '@s2u/sound';
import { Accuracy } from '../src/accuracy';
import { GameAudio, WebAudioOut, type AudioOut, type LoopHandle } from '../src/audio';
import { FlyCamera } from '../src/camera';
import { Hud } from '../src/hud';
import { PlayerLoadout } from '../src/loadout';
import { mountFirearm, type MatchFirearmDeps } from '../src/matchFirearm';
import { mountSound, silentOut } from '../src/matchSound';
import { Play } from '../src/play';
import { RemotePlayers } from '../src/remotePlayers';
import { ambienceLoops, HEARTBEAT_SOUNDS, heartbeatBand, renderAmbienceLoops, soundFromDisc, type SoundData } from '../src/soundData';
import { TacMap } from '../src/tacMap';
import { packGround, WalkMode } from '../src/walk';
import type { BodyRig } from '../src/xboxPrototype/runtimeAssets';
import { walkingSound, type WalkingSound } from '../src/xboxPrototype/sound';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';
import { Zoom } from '../src/zoom';
import { bareMeta } from '../src/worldState';

/**
 * HS-074 (research 81 s18; reading, pending review): the scope's heartbeat. While the local body's view state is over 4
 * (`FUN_005b9990`) and its kit's +0x5e1 bit 7 stands, `FUN_005437d0` (D:L410215-410255; r0004 `FUN_00548280`) holds one
 * unplaced loop chosen by the exertion -- under 0.33 `~HEART_SLOW`, under 0.66 `~HEART_MED`, else `~HEART_MED_FAST` -- and
 * the caller stops it on any other frame (D:L418390-418452; D4:L457094-457154).
 */
const [SLOW, MED, FAST] = ['~HEART_SLOW', '~HEART_MED', '~HEART_MED_FAST'];
const IDENTITY = new Matrix4().elements;

const clean: (() => void)[] = [];
afterEach(() => { for (const f of clean.splice(0).reverse()) f(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the band (FUN_005437d0 D:L410229-410233)', () => {
  it('0.33 and 0.66 exactly go to the higher band, in single precision as the original compares', () => {
    expect(HEARTBEAT_SOUNDS).toEqual([SLOW, MED, FAST]);
    const f = Math.fround;
    expect([0, 0.2, 0.3299, 0.33, f(0.33), 0.5, 0.6599, 0.66, f(0.66), 1].map((v) => heartbeatBand(v))).toEqual([0, 0, 0, 1, 1, 1, 1, 2, 2, 2]);
  });
});

/** A `GameAudio` whose loops are recorded by name, its banks stood in for (no disc): the held loop's life alone. */
function rec() {
  const audio = new GameAudio(silentOut(), () => 0.5, { inline: false });
  const loops: { name: string; gains: [number, number][]; stopped: boolean }[] = [];
  let missing: string | null = null;
  const inside = audio as unknown as { find(name: string): object | undefined; loopLevel(name: string): number };
  const find = vi.spyOn(inside, 'find').mockImplementation((name) => (name === missing ? undefined : {}));
  vi.spyOn(inside, 'loopLevel').mockReturnValue(1);
  vi.spyOn(audio as unknown as { startLoop(name: string): LoopHandle | null }, 'startLoop').mockImplementation((name) => {
    const l = { name, gains: [] as [number, number][], stopped: false };
    loops.push(l);
    return { setGains: (a, b) => { l.gains.push([a, b]); }, stop: () => { l.stopped = true; } };
  });
  return { audio, loops, find, lack: (name: string | null) => { missing = name; }, live: () => loops.filter((l) => !l.stopped).map((l) => l.name) };
}

describe('GameAudio.setHeartbeat: one shared instance', () => {
  it('the same band keeps the one running, at one centred level; a changed band stops it and starts the other at once', () => {
    const { audio, loops, live } = rec();
    for (const v of [0.1, 0.2, 0.3]) audio.setHeartbeat(v);
    expect(loops.map((l) => l.name)).toEqual([SLOW]);
    expect(loops[0]!.gains[0]![0]).toBeGreaterThan(0);
    expect(loops[0]!.gains[0]![0]).toBe(loops[0]!.gains[0]![1]);
    audio.setListener(null);                                    // unplaced: no listener needed, none silences it
    expect(loops[0]!.gains.every(([l, r]) => l > 0 && l === r)).toBe(true);
    audio.setHeartbeat(0.33);
    expect(live()).toEqual([MED]);
    audio.setHeartbeat(1);
    expect(live()).toEqual([FAST]);
    expect(audio.stats().heartbeat).toBe(FAST);
    audio.setHeartbeat(0.1);
    expect(live()).toEqual([SLOW]);
    expect(loops).toHaveLength(4);
  });

  it('null, a teardown (stopTransient) and the data gone each stop it', () => {
    for (const stop of [(a: GameAudio) => { a.setHeartbeat(null); }, (a: GameAudio) => { a.stopTransient(); }, (a: GameAudio) => { a.setData(null); }]) {
      const { audio, live } = rec();
      audio.setHeartbeat(1);
      expect(live()).toEqual([FAST]);
      stop(audio);
      expect(live()).toEqual([]);
      expect(audio.stats().heartbeat).toBeNull();
    }
  });

  it('a map whose banks lack a band\'s sound plays nothing in it: the old band stopped, no stand-in', () => {
    const { audio, live, lack } = rec();
    lack(MED);
    audio.setHeartbeat(0.1);
    audio.setHeartbeat(0.5);
    audio.setHeartbeat(0.5);
    expect(live()).toEqual([]);
    expect(audio.stats().heartbeat).toBeNull();
    audio.setHeartbeat(1);
    expect(live()).toEqual([FAST]);
  });

  it('an absent sound is looked for once, not every frame', () => {
    const { audio, loops, find, lack } = rec();
    lack(SLOW);
    for (let i = 0; i < 100; i++) audio.setHeartbeat(0.1);
    expect(find.mock.calls).toEqual([[SLOW]]);
    expect(loops).toEqual([]);
  });

  it('a map with no bank at all (MP54, MP74 have no _AM): silent in every band, no throw, nothing in its place, no warning', () => {
    const out = silentOut(), loop = vi.fn(() => null), play = vi.fn();
    const audio = new GameAudio({ ...out, unlocked: true, state: 'running', loop, play });
    const none: SoundData = { archive: 'MP54', banks: [], missing: ['no bank'], params: [], materials: [], defaultMaterial: 0, weapons: [], callbacks: [],
      beds: { outside: [], inside: [] }, emitters: [], reverb: { indoor: [], outdoor: [] } } as never;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined), error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(renderAmbienceLoops(none, 1, 0.02)).toEqual([]);
    audio.setData(none);
    const warned = warn.mock.calls.length;                       // the map's own one line, at its load
    for (const v of [0.1, 0.5, 1, null]) for (let i = 0; i < 30; i++) { audio.setHeartbeat(v); audio.setListener(IDENTITY); }
    expect(audio.stats().heartbeat).toBeNull();
    expect([loop.mock.calls.length, play.mock.calls.length, audio.stats().played]).toEqual([0, 0, 0]);
    expect([warn.mock.calls.length, error.mock.calls.length]).toEqual([warned, 0]);
  });
});

describe('the round screens hold it off', () => {
  it('both sounds: heard in the round, let go under a screen, heard after it', () => {
    let up = false;
    const full = rec(), set = vi.spyOn(full.audio, 'setHeartbeat');
    const sound = mountSound({
      audio: full.audio, walk: { mode: () => 'walk', drawnFeet: () => [1, 2, 3], posture: () => 'stand', stance: () => 'stand', grid: () => null },
      fly: { groundWish: () => ({ forward: 0, right: 0, boost: false }) }, loadouts: { type: () => 1 }, side: () => 'seal', screenUp: () => up,
    });
    sound.firearm.heartbeat?.(1); expect(full.live()).toEqual([FAST]);
    up = true; sound.frame(new PerspectiveCamera()); expect(full.live()).toEqual([]);   // the screen's first frame: every sound stopped
    sound.firearm.heartbeat?.(1); expect(full.live()).toEqual([]); expect(set).toHaveBeenLastCalledWith(null);
    up = false; sound.firearm.heartbeat?.(1); expect(full.live()).toEqual([FAST]);

    const lite = rec();
    const walk = { mode: () => 'walk', drawnFeet: () => [1, 2, 3], posture: () => 'stand', grid: () => null, gridOfGround: () => null };
    const ws = walkingSound(lite.audio, walk as unknown as WalkMode, {} as FlyCamera, null);
    ws.heartbeat(1); expect(lite.live()).toEqual([FAST]);
    ws.screen(true); expect(lite.live()).toEqual([]);
    ws.heartbeat(1); expect(lite.live()).toEqual([]);
    ws.screen(false); ws.heartbeat(1); expect(lite.live()).toEqual([FAST]);
    ws.dispose(); expect(lite.live()).toEqual([]);
  });
});

describe('the pages\' firearm (./matchFirearm gunFrame, both full pages)', () => {
  function rig(extra: Partial<MatchFirearmDeps> = {}) {
    const scene = new Scene(), fly = new FlyCamera(document.createElement('canvas')), walk = new WalkMode(fly);
    const heard: (number | null)[] = [];
    const none = () => undefined;
    const firearm = mountFirearm({
      scene, fly, walk, play: new Play(), remote: new RemotePlayers(scene), hud: new Hud(), loadouts: new PlayerLoadout(),
      view: () => null, map: () => null, body: () => null, net: () => null, blocked: () => false, refreshFog: none,
      sound: { fireEvent: none, effect: none, goggles: none, roundFired: none, heartbeat: (v: number | null) => { heard.push(v); } }, ...extra,
    });
    const at = { state: 5, dead: false, exertion: 0.5 };
    vi.spyOn(firearm.zoom, 'state').mockImplementation(() => at.state);
    vi.spyOn(walk, 'snapshot').mockReturnValue({ stance: 'stand', vx: 0, vy: 0, vz: 0, airborne: false } as never);
    vi.spyOn(walk, 'isDead').mockImplementation(() => at.dead);
    const real = firearm.accuracy.state.bind(firearm.accuracy);
    vi.spyOn(firearm.accuracy, 'state').mockImplementation(() => ({ ...real(), exertion: at.exertion }));
    const frame = (walking = true): number | null | undefined => { heard.length = 0; firearm.gunFrame(1 / 30, walking); expect(heard).toHaveLength(1); return heard[0]; };
    return { firearm, at, frame };
  }

  it('view states 0-4 silent (4 the binoculars: FUN_005b9990 is strictly over 4), 5 and up at the exertion of the frame', () => {
    const { at, frame } = rig();
    for (const s of [0, 1, 2, 3, 4]) { at.state = s; expect(frame(), `state ${s}`).toBeNull(); }
    for (const s of [5, 6, 12]) { at.state = s; expect(frame(), `state ${s}`).toBe(0.5); }
    at.exertion = 0.9; expect(frame()).toBe(0.9);
    at.state = 1; expect(frame()).toBeNull();                      // the scope left
  });

  it('the START menu open, a death and the walk left (a watcher, a spectator) stop it', () => {
    let open = false;
    const { at, frame } = rig({ menuOpen: () => open });
    expect(frame()).toBe(0.5);
    open = true; expect(frame()).toBeNull();
    open = false; expect(frame()).toBe(0.5);
    at.dead = true; expect(frame()).toBeNull();
    at.dead = false; expect(frame(false)).toBeNull();
  });

  it('the tactical map over a scope: silent while it is open, the view kept, and a fresh loop from its first beat once closed', () => {
    const { audio, loops, live } = rec();
    const map = new TacMap(() => true), none = () => undefined;
    const { firearm, at } = rig({ menuOpen: () => map.isOpen(),
      sound: { fireEvent: none, effect: none, goggles: none, roundFired: none, heartbeat: (v: number | null) => { audio.setHeartbeat(v); } } as never });
    const frame = (): void => { firearm.gunFrame(1 / 30, true); };
    frame(); expect(live()).toEqual([MED]);
    map.setOpen(true); frame(); frame();
    expect(live()).toEqual([]);
    expect(at.state).toBe(5);
    map.setOpen(false); frame();
    expect(live()).toEqual([MED]);
    expect(loops).toHaveLength(2);                                 // another loop, not the first taken up again
  });

  it('/testroom (no module to mount here: its source read): the open map is in the firearm\'s gate, and the page hidden stops the beat', () => {
    const main = readFileSync(resolve(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).toMatch(/\n {2}menuOpen: \(\) => startMenu\.isOpen\(\) \|\| tacMap\.isOpen\(\),/);
    expect(main).toMatch(/\ndocument\.addEventListener\('visibilitychange', \(\) => \{ if \(document\.hidden\) sound\.audio\.setHeartbeat\(null\); \}\);/);
  });

  it('a watched subject\'s scope sounds none: only the page\'s own body is asked', () => {
    const { firearm, at, frame } = rig();
    firearm.setSubjectView({ id: 7, cmd: 1, epoch: 0, at: () => null, spawns: () => 0 } as never);
    at.state = 5;
    expect(frame()).toBeNull();
  });
});

describe('the lightweight page (xboxPrototype/walkingRuntime)', () => {
  function rig() {
    const zooms = new Set<Zoom>(), update = Zoom.prototype.update;
    vi.spyOn(Zoom.prototype, 'update').mockImplementation(function (this: Zoom, dt: number) { zooms.add(this); update.call(this, dt); });
    const state = Accuracy.prototype.state;
    vi.spyOn(Accuracy.prototype, 'state').mockImplementation(function (this: Accuracy) { return { ...state.call(this), exertion: 0.5 }; });
    const canvas = document.createElement('canvas'); document.body.append(canvas); clean.push(() => canvas.remove());
    const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
      [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
        points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) }],
      [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }]);
    const identity = () => new Float32Array(new Matrix4().elements);
    const body = (model: string): BodyRig => ({ model, height: 20, at: null, fittings: [],
      parts: ['skel_root', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1, bindLocal: identity(), bindWorld: identity(), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) });
    const heard: (number | null)[] = [], none = () => undefined;
    const sound = { audio: { pump: none, play: none }, roundAudio: { reset: none, frame: none }, screen: none, frame: none, playEvent: none, remoteStep: none, setData: none,
      setLoops: none, dispose: none, sceneSound: none, ladderSlide: none, ladderLand: none, fireEvent: none, roundFired: none, roundPast: none, reloadSound: none,
      animCallback: none, effect: none, heartbeat: (v: number | null) => { heard.push(v); } } as unknown as WalkingSound;
    const runtime = walkingRuntime(canvas, { ground, meta: bareMeta(), doors: [], camera: null, origin: [0, 0, 0], metersPerUnit: 0.1,
      typeModels: { seal: [0, 2], terrorist: [1, 3] } } as never, { clips: [], table: null }, [body('seal'), body('terrorist'), body('seal2'), body('terrorist2')],
    undefined, undefined, null, { sound: () => sound });
    clean.push(() => runtime.dispose());
    const step = () => { heard.length = 0; runtime.step(1 / 60, performance.now()); expect(heard).toHaveLength(1); return heard[0]; };
    return { runtime, heard, step, zoom: () => [...zooms][0]! };
  }

  it('its own scope sounds it by its own exertion; the binoculars, the death and the walk left do not', () => {
    const { runtime, step, zoom: made } = rig();
    expect(step()).toBeNull();
    const zoom = made();
    zoom.set(4); expect(step()).toBeNull();
    zoom.set(5); expect(step()).toBe(0.5);
    const dead = vi.spyOn(runtime.walk, 'isDead').mockReturnValue(true);
    zoom.set(5); expect(step()).toBeNull();
    dead.mockRestore();
    zoom.set(5); expect(step()).toBe(0.5);
    vi.spyOn(runtime.walk, 'mode').mockReturnValue('fly');
    expect(step()).toBeNull();
  });

  it('the page hidden (a browser adaptation: no frame runs to stop it): stopped at once, sounded again by the next frame; let go with the match', () => {
    const { runtime, heard, step, zoom } = rig();
    step(); zoom().set(5);
    expect(step()).toBe(0.5);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    heard.length = 0; document.dispatchEvent(new Event('visibilitychange'));
    expect(heard).toEqual([null]);
    hidden.mockReturnValue(false);
    heard.length = 0; document.dispatchEvent(new Event('visibilitychange'));
    expect(heard).toEqual([]);                                     // shown: the frame's to start, not the event's
    expect(step()).toBe(0.5);
    runtime.dispose();
    hidden.mockReturnValue(true);
    heard.length = 0; document.dispatchEvent(new Event('visibilitychange'));
    expect(heard).toEqual([]);
  });

  it('its START menu stops it (source pin: the menus need the HUD\'s art, which this rig has not)', () => {
    const src = readFileSync(resolve(import.meta.dirname, '../src/xboxPrototype/walkingRuntime.ts'), 'utf8');
    expect(src).toContain('sound?.heartbeat(menus?.startMenu.isOpen() ? null : combat.heartbeat());');
  });
});

/** Two tones a cycle, the second ringing into the next: 10 + 14 ticks round, as the three heartbeats are built. */
function beats(tail: { type: number; arg: number; delay: number } = { type: GRAIN.RAND_DELAY, arg: 0, delay: 14 }): SoundBank {
  const grainData = new Uint8Array(24), v = new DataView(grainData.buffer);
  v.setInt8(1, 117); v.setInt8(2, -60); v.setUint16(10, 0x00ff, true); v.setUint16(12, 0x1f0a, true);
  const vag = new Uint8Array(16 * 120).fill(0x12);
  for (let b = 0; b < 120; b++) { vag[16 * b] = 0; vag[16 * b + 1] = b === 119 ? 1 : 0; }
  return { name: 'beats', blockId: 'TEST', flags: 0, grainData, names: new Map(), vag, sounds: [{ vol: 127, volGroup: 14, pan: 0, instanceLimit: 0, flags: 0,
    grains: [{ type: GRAIN.LOOP_START, arg: 0, delay: 0 }, { type: GRAIN.TONE, arg: 0, delay: 0 }, { type: GRAIN.TONE, arg: 0, delay: 10 }, tail, { type: GRAIN.LOOP_END, arg: 0, delay: 0 }] }] };
}

describe('the loop is one whole turn of its grains (renderLoopCycle)', () => {
  it('the turn in ticks; null for a sound whose turn is not fixed', () => {
    expect(loopCycleTicks(beats().sounds[0]!)).toBe(24);
    expect(loopCycleTicks(beats({ type: GRAIN.RAND_DELAY, arg: 5, delay: 14 }).sounds[0]!)).toBeNull();
    expect(loopCycleTicks({ ...beats().sounds[0]!, grains: [{ type: GRAIN.TONE, arg: 0, delay: 0 }] })).toBeNull();
  });
  it('repeats sample for sample as the grains run on, the last beat\'s ring carried over the seam', () => {
    const b = beats(), one = renderLoopCycle(b, 0, new SampleCache(b.vag))!;
    const long = renderSound(b, 0, new SampleCache(b.vag), { vol: 0x400, pan: 0, loop: true, maxSeconds: 24 * 6 / 240 });
    expect(one.left).toHaveLength(24 * 200);
    expect(one.peak).toBeGreaterThan(0);
    const from = 4 * 24 * 200;
    expect(one.left).toEqual(long.left.slice(from, from + 24 * 200));
    expect(one.right).toEqual(long.right.slice(from, from + 24 * 200));
    expect(one.left.buffer.byteLength).toBe(one.left.byteLength);
  });
});

/**
 * The driver's StopSound (`FUN_0000bab8` -> `FUN_0000dc14(h, 1, 0)`, IRX D:L7303-7315, D:L8629-8666): the voices keyed off
 * (`FUN_000184e0`), the handler taken off the active list (`FUN_0000d4a4`), so no later grain keys a tone.
 */
describe('a stopped heartbeat begins no new beat', () => {
  const TICK_S = 1 / 240;
  /** `beats()` with the heartbeats' own envelope (0x80ff, 0x9feb: a release a second long); beats at ticks 0 and 10 of 24. */
  const slow = (): SoundBank => { const b = beats(); const v = new DataView(b.grainData.buffer); v.setUint16(10, 0x80ff, true); v.setUint16(12, 0x9feb, true); return b; };

  it('the next tone from any time into the loop; a cut release is silent at its end, a shorter one unchanged', () => {
    const sound = slow().sounds[0]!;
    for (const [at, left] of [[0, 10], [5, 5], [9.9, 0.1], [10, 14], [17, 7], [23.9, 0.1], [24, 10], [24 * 50 + 5, 5]] as const) {
      expect(loopNextTone(sound, at * TICK_S)! / TICK_S, `tick ${at}`).toBeCloseTo(left, 5);
    }
    expect(loopNextTone({ ...sound, grains: [] }, 0)).toBeNull();
    const release = { seconds: 1, curve: Float32Array.of(1, 0.5, 0.25, 0.125, 0) };
    const cut = cutRelease(release, 0.5);
    expect(cut.seconds).toBe(0.5);
    expect(cut.curve[0]).toBe(1);
    expect(cut.curve[60]).toBeCloseTo(0.5, 6);                      // half of the half second: the old curve's quarter
    expect(cut.curve.at(-1)).toBe(0);
    expect(cutRelease(release, 2)).toBe(release);
  });

  /** A `GameAudio` over the stand-in bank, its loops' releases recorded; `clock` the output's own, or the page's alone. */
  function stoppable(own: boolean) {
    let t = 100;
    const audio = new GameAudio(silentOut(), () => 0.5, { inline: false, now: () => t });
    const loops: { name: string; released: { curve: Float32Array; seconds: number } | null; stopped: boolean }[] = [];
    const inside = audio as unknown as { find(name: string): object; startLoop(name: string): LoopHandle | null };
    const found = { loaded: { bank: slow() }, index: 0 };
    vi.spyOn(inside, 'find').mockReturnValue(found);
    vi.spyOn(inside, 'startLoop').mockImplementation((name) => {
      const l: (typeof loops)[number] = { name, released: null, stopped: false }, from = t;
      loops.push(l);
      return { setGains: () => undefined, release: (curve, seconds) => { l.released = { curve, seconds }; }, stop: () => { l.stopped = true; },
        ...(own ? { elapsed: () => t - from } : {}) };
    });
    return { audio, loops, pass: (ticks: number) => { t += ticks * TICK_S; } };
  }

  it.each([
    ['the middle of a beat', 5, 5], ['just before the second beat', 9.9, 0.1], ['the middle of the second', 17, 7],
    ['just before the next turn', 23.9, 0.1], ['the same, fifty turns on', 24 * 50 + 23.9, 0.1],
  ])('stopped in %s: silent by the next one, at a stop and at a band\'s change', (_, at, left) => {
    for (const own of [true, false]) for (const to of [null, 1]) {
      const { audio, loops, pass } = stoppable(own);
      audio.setHeartbeat(0.1);
      pass(at);
      audio.setHeartbeat(to);
      const { curve, seconds } = loops[0]!.released!;
      expect(seconds / TICK_S).toBeCloseTo(left, 4);
      expect(curve[0]).toBeCloseTo(1, 5);                           // the sounding beat rings on by its release
      expect(curve.at(-1)).toBe(0);
      expect(loops[0]!.stopped).toBe(false);
      expect(loops.map((l) => l.name)).toEqual(to === null ? [SLOW] : [SLOW, FAST]);
      pass(left + 0.01); audio.setListener(null);
      expect(loops[0]!.stopped).toBe(true);                         // freed once silent
    }
  });

  it('the page\'s output tells a loop\'s time by the audio clock', () => {
    let clock = 7;
    const param = () => ({ value: 1, setTargetAtTime() {}, setValueAtTime() {}, cancelScheduledValues() {}, setValueCurveAtTime() {} });
    const node = () => ({ gain: param(), connect() {}, disconnect() {}, start() {}, stop() {}, buffer: null, onended: null, loop: false });
    vi.stubGlobal('AudioContext', class {
      state = 'running'; sampleRate = 48000; destination = {};
      get currentTime() { return clock; }
      createGain() { return node(); } createChannelSplitter() { return node(); } createChannelMerger() { return node(); } createBufferSource() { return node(); }
      createBuffer(numberOfChannels: number, length: number, sampleRate: number) {
        const c = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
        return { numberOfChannels, length, sampleRate, getChannelData: (i: number) => c[i], copyToChannel: (x: Float32Array, i: number, from = 0) => { c[i]!.set(x, from); } };
      }
    });
    const out = new WebAudioOut(); out.prepare();
    const b = slow(), loop = out.loop(renderLoopCycle(b, 0, new SampleCache(b.vag))!)!;
    clock = 9.5;
    expect(loop.elapsed!()).toBe(2.5);
  });
});

/** The disc's own files where present (the fixtures' copy, else `SOCOM_DISC`); skipped without them, and said. */
const roots = [process.env.S2U_TEST_FIXTURES, resolve(import.meta.dirname, '../../../test-fixtures'), process.env.SOCOM_DISC].filter((r): r is string => !!r);
const disc = roots.find((r) => existsSync(resolve(r, 'RUN/SOUNDS/BNKSTORE.ZAR')) && existsSync(resolve(r, 'RUN/MP2.ZDB')));

describe.skipIf(!disc)('MP2\'s own three', () => {
  class Recorder implements AudioOut {
    unlocked = false; state = 'running';
    loops: { sound: RenderedSound; gains: [number, number]; released: number; stopped: boolean }[] = [];
    unlock(): void { this.unlocked = true; }
    setGain(): void {} play(): void {} setReverb(): void {} rampReverb(): void {}
    loop(sound: RenderedSound): LoopHandle {
      const l = { sound, gains: [0, 0] as [number, number], released: 0, stopped: false };
      this.loops.push(l);
      return { setGains: (a, b) => { l.gains = [a, b]; }, release: (_c, s) => { l.released = s; }, stop: () => { l.stopped = true; } };
    }
  }
  let data: SoundData | undefined;
  const mp2 = async (): Promise<SoundData> => (data ??= (await soundFromDisc(new FsAssetSource(disc!), 'RUN/MP2.ZDB', 'MP2'))!);

  it('the worker renders each as one turn: 245, 170 and 147 ticks, 899,200 bytes in all', async () => {
    const full = await mp2(), bare: SoundData = { ...full, beds: { outside: [], inside: [] }, layers: { outside: [], inside: [] }, emitters: [] };
    expect(ambienceLoops(bare).map((l) => l.name)).toEqual(expect.arrayContaining([SLOW, MED, FAST]));
    const hearts = renderAmbienceLoops(bare, 12, 1).filter((l) => l.name.startsWith('~HEART'));
    expect(hearts.map((l) => [l.name, l.sound.left.length / 200])).toEqual([[SLOW, 245], [MED, 170], [FAST, 147]]);
    expect(hearts.every((l) => l.sound.sendLeft === null && l.sound.peak > 0)).toBe(true);
    expect(hearts.reduce((n, l) => n + l.sound.left.byteLength + l.sound.right.byteLength, 0)).toBe(899_200);
  });

  it('without its _am bank (the one that holds them) it plays none, in any band, and nothing else', async () => {
    const full = await mp2(), out = new Recorder(), audio = new GameAudio(out, () => 0.5);
    audio.setData({ ...full, banks: full.banks.filter((b) => !/_am\.bnk$/i.test(b.file)) }); out.unlock(); audio.setListener(IDENTITY);
    for (const v of [0.1, 0.5, 1]) audio.setHeartbeat(v);
    expect(out.loops).toEqual([]);
    expect([audio.stats().heartbeat, audio.stats().played]).toEqual([null, 0]);
  });

  it('plays the worker\'s render only; stopped, it is keyed off through its tone\'s release and then freed', async () => {
    const full = await mp2(), out = new Recorder();
    let t = 100;
    const audio = new GameAudio(out, () => 0.5, { inline: false, now: () => t });
    audio.setData(full); out.unlock(); audio.setListener(IDENTITY);
    audio.setHeartbeat(1);
    expect(audio.stats().heartbeat).toBeNull();                    // no render in yet: nothing on the page's thread
    audio.setLoops(renderAmbienceLoops({ ...full, beds: { outside: [], inside: [] }, layers: { outside: [], inside: [] }, emitters: [] }, 1, 0.02));
    audio.setHeartbeat(1);
    expect(audio.stats().heartbeat).toBe(FAST);
    const l = out.loops.at(-1)!;
    expect(l.gains[0]).toBeGreaterThan(0);
    audio.setHeartbeat(null);
    expect(l.released).toBeGreaterThan(0);
    expect(l.stopped).toBe(false);
    t += l.released; audio.setListener(IDENTITY);
    expect(l.stopped).toBe(true);
  });
});
