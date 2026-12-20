import { BoxGeometry, Color, Group, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, type Camera } from 'three';
import { GAME_FRAME_DT, type EffectOp } from '@s2u/scene';
import type { SourceRequest } from '../discSource';
import type { EffectData } from '../effectData';
import { Effects, emitsOnlyByDistance, holdsLight } from '../effects';
import { GameAudio, WebAudioOut } from '../audio';
import type { SoundData } from '../soundData';
import { fixSoundName, type RenderedSound } from '@s2u/sound';
import type { ViewerRequest, ViewerResponse } from '../worker';

/**
 * The asset browser's previews of an ambient effect (the owner, 2026-11-10: "For audio allow me to play them in the
 * asset browser, I would like preview them. and do the same for particle effects"; a browser adaptation, FG.R2):
 *
 * - its **particles**, run by an `Effects` of its own over its map's effect data (`ambientPreview`): the program at the
 *   preview's origin (`Effects.playAt`), stepped as the preview draws it, and stepped ahead before a thumbnail is taken;
 * - its **sounds**, played by a `GameAudio` of its own over its map's sound data (`playAmbientSounds`): each sound the
 *   program plays, once, on the listener -- stopped by the returned handle (a loop plays until then).
 *
 * Each map's data is read once by a viewer worker kept for the page's life (`../worker`: the match's own requests), and
 * kept; the editor's own drawing and audio are not touched.
 */
let worker: Worker | null = null;
let ids = 0;
const waiting = new Map<number, (r: ViewerResponse | null) => void>();
const soundsOf = new Map<number, SoundData>();
const effectData = new Map<string, Promise<EffectData | null>>();
const soundData = new Map<string, Promise<{ data: SoundData; loops: { name: string; sound: unknown }[] } | null>>();

const ask = (make: (id: number) => ViewerRequest): Promise<ViewerResponse | null> => new Promise((resolve) => {
  if (!worker) {
    worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (e: MessageEvent<ViewerResponse>) => {
      const m = e.data;
      if (m.kind === 'progress' || m.kind === 'loading') return;
      if (m.kind === 'sound') { soundsOf.set(m.id, m.data); return; }
      const done = waiting.get(m.id);
      if (done) { waiting.delete(m.id); done(m.kind === 'error' ? null : m); }
    });
  }
  const id = ++ids;
  waiting.set(id, resolve);
  worker.postMessage(make(id));
});

/** Map `stem`'s effect data (its own sets and the common one), read once. */
export function previewEffects(source: SourceRequest, stem: string): Promise<EffectData | null> {
  let p = effectData.get(stem);
  if (!p) {
    p = ask((id) => ({ kind: 'effects', id, source, path: `RUN/${stem}.ZDB`, archive: stem })).then((r) => (r?.kind === 'effects' ? r.data : null), () => null);
    effectData.set(stem, p);
  }
  return p;
}

/** Map `stem`'s sound data and its rendered loops, read once. */
export function previewSounds(source: SourceRequest, stem: string): Promise<{ data: SoundData; loops: { name: string; sound: unknown }[] } | null> {
  let p = soundData.get(stem);
  if (!p) {
    p = ask((id) => ({ kind: 'sound', id, source, path: `RUN/${stem}.ZDB`, archive: stem })).then((r) => {
      if (r?.kind !== 'soundLoops') return null;
      const data = soundsOf.get(r.id);
      soundsOf.delete(r.id);
      return data ? { data, loops: r.loops } : null;
    }, () => null);
    soundData.set(stem, p);
  }
  return p;
}

/** The preview's own frame: 60 units across, so the preview frames the effect's place whatever its particles do. */
const PREVIEW_EXTENT = 60;
/** The seconds a thumbnail's effect is stepped ahead before it is taken (`ambientPreview`'s `settle`): its particles out. */
const PREVIEW_SETTLE_SECONDS = 2;
/** An effect still running after this long in its dry run (`ambientPreview`) runs for ever: no length, no replay. */
const PREVIEW_ENDLESS_SECONDS = 20;
/** The dry run's step (seconds). */
const PREVIEW_DRY_STEP = 0.1;
/**
 * FORGE_PREVIEW_TRAVEL_ADAPTATION (a browser adaptation, no game value; the Forge's owner (crispy, OT.R112), 2026-12-20:
 * "not all particle effects and emitters with particle effects work. please make them all work"): an effect whose
 * particles come only as its caller moves (`emitsOnlyByDistance`: a tracer's puffs, a rocket's trail, a muzzle's smoke)
 * is carried back and forth across the preview, `speed` units a second over `span` units, so its particles show. The
 * game moves their node itself (the round, the gun); its play is unchanged.
 */
export const FORGE_PREVIEW_TRAVEL_ADAPTATION = { speed: 40, span: PREVIEW_EXTENT * 0.8 } as const;
/** Where a carried preview effect is `t` seconds in (`FORGE_PREVIEW_TRAVEL_ADAPTATION`): along x, back and forth about the origin. */
export function previewTravelX(t: number): number {
  const { speed, span } = FORGE_PREVIEW_TRAVEL_ADAPTATION;
  const d = (speed * Math.max(0, t)) % (2 * span);
  return (d <= span ? d : 2 * span - d) - span / 2;
}

/**
 * FORGE_PREVIEW_LIGHT_FLOOR_ADAPTATION (a browser adaptation, no game value; the Forge's owner (crispy, OT.R112),
 * 2026-12-20: "please make all the previews work. there are a lot of previews for effects and emitters that don't
 * work"): an effect that holds a zAnim `LIGHT` (`holdsLight`: an explosion's flash, a chem light, a scoped muzzle's
 * `zoom_flash_fire`) gets a floor `size` units across, `drop` units under its place, `grey` (0-255), as its light's
 * receiver (`Effects.setLightReceivers`). The light draws only as a pass over the surfaces it reaches (`../effectLights`,
 * research 89 §10), and the preview had none. `drop` is 1: the pass's gate is `min(h, 1)` of the light's height over
 * the surface, so a floor level with it takes nothing, and every light on the disc's inner range (3 units for a muzzle,
 * 100 for a blast) is past 1, the spot at its full. The game's lights and receivers are unchanged.
 */
export const FORGE_PREVIEW_LIGHT_FLOOR_ADAPTATION = { drop: 1, size: PREVIEW_EXTENT * 2, grey: 56 } as const;

/** The preview's floor for a light (`FORGE_PREVIEW_LIGHT_FLOOR_ADAPTATION`): a holder with one opaque square, facing up. */
export function previewLightFloor(): Group {
  const { drop, size, grey } = FORGE_PREVIEW_LIGHT_FLOOR_ADAPTATION;
  const g = grey / 255;
  const floor = new Mesh(new PlaneGeometry(size, size), new MeshBasicMaterial({ color: new Color(g, g, g) }));
  floor.name = 'preview light floor';
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -drop;
  const holder = new Group();
  holder.name = 'preview light floor';
  holder.add(floor);
  return holder;
}

/**
 * The Asset Inspector's playback of an effect (a browser adaptation, no game value; the Forge's owner (crispy, OT.R112),
 * 2026-12-20: "just do 1 and 2 for now" -- play / pause, restart, a frame's step, speed and loop; a timeline with the
 * effect's steps marked). The game plays an effect once at its own pace; the preview's speed, pause and seek never
 * reach it. A step is the game's own frame (`GAME_FRAME_DT`, 525 / 15734 s: 29.97 Hz). A seek replays the run from its start with the
 * same seed (`PREVIEW_PLAYBACK_SEED`) and steps of a game frame, so the same time shows the same particles each time.
 */
export const PREVIEW_SPEEDS = [0.25, 0.5, 1, 2] as const;
/** The seed every replay of a preview's run starts from (`Effects.reseed`): a fixed one, any value. */
const PREVIEW_PLAYBACK_SEED = 0x5eed;

/** What a step of an effect does, as the timeline marks it; flow (waits, ifs, loops) is not marked. */
export type EffectMarkerKind = 'sound' | 'light' | 'particles' | 'call' | 'model';
export interface EffectMarker { kind: EffectMarkerKind; label: string; program: string }
/** One mark on the timeline: a kind's steps at one moment, their words together. */
export interface TimelineMarker { t: number; kind: EffectMarkerKind; labels: string[] }

/** The mark a command makes as a run begins it in `program`, or null (flow, a sound that only changes a playing one). */
export function effectMarker(op: EffectOp, program: string): EffectMarker | null {
  switch (op.op) {
    case 'sound': return op.newPlay === false ? null : { kind: 'sound', label: op.sound, program };
    case 'light': return { kind: 'light', label: 'light', program };
    case 'particles': {
      const s = op.source;
      return { kind: 'particles', label: s.setActive === null ? s.name : `${s.name} ${s.setActive ? 'on' : 'off'}`, program };
    }
    case 'call': return { kind: 'call', label: op.anim, program };
    case 'active': return { kind: 'model', label: op.on ? 'model shown' : 'model hidden', program };
    default: return null;
  }
}

/** Marks of one kind at one moment made one, in the order first met. */
export function mergeMarkers(marks: readonly (EffectMarker & { t: number })[]): TimelineMarker[] {
  const out: TimelineMarker[] = [];
  const at = new Map<string, TimelineMarker>();
  for (const m of marks) {
    const key = `${m.t}|${m.kind}`;
    const had = at.get(key);
    if (had) { if (!had.labels.includes(m.label)) had.labels.push(m.label); continue; }
    const one: TimelineMarker = { t: m.t, kind: m.kind, labels: [m.label] };
    at.set(key, one);
    out.push(one);
  }
  return out.sort((a, b) => a.t - b.t);
}

/** An effect's playback in a preview: its steps, its length, and its play controlled. */
export interface EffectPlayback {
  readonly markers: readonly TimelineMarker[];
  readonly speeds: readonly number[];
  /** Seconds to its end (its run done and its last particle gone), or null: it runs for ever. */
  length(): number | null;
  /** The seconds the timeline spans: its length, or the dry run's reach for one that runs for ever. */
  span(): number;
  time(): number;
  /** 0 to 1 along `span`. */
  progress(): number;
  playing(): boolean;
  setPlaying(on: boolean): void;
  speed(): number;
  setSpeed(speed: number): void;
  /** Played again at its end: the timeline's own switch once set, else its caller's (`EffectPlaybackOptions.loop`). */
  looping(): boolean;
  setLooping(on: boolean): void;
  /** One game frame on (`GAME_FRAME_DT`), paused. */
  step(): void;
  /** Replayed from its start to `seconds` (within its span); playing or paused as it was. */
  seek(seconds: number): void;
  /** Back to its start; played again if it had ended. */
  restart(): void;
  /** Its sounds silenced (`EffectPlaybackOptions.voice`). */
  muted(): boolean;
  setMuted(on: boolean): void;
  /** A drawn frame's `dt` seconds of real time: played at its speed, or only redrawn for `camera` while paused. */
  tick(dt: number, camera: Camera): void;
}

export interface EffectPlaybackOptions {
  /** Its place, held by reference by its run (the caller's node). */
  at: Matrix4;
  /** Carried across the preview as it plays (`FORGE_PREVIEW_TRAVEL_ADAPTATION`). */
  travels: boolean;
  /** Played again at its end. */
  loop(): boolean;
  /** The camera its dry run and replays step with (its particles' fade by distance). */
  camera: Camera;
  /** The dry run's step (seconds; its marks' resolution): a game frame by default. */
  dryStep?: number;
  /** Where its sounds play (`previewVoice`), or none: silent. */
  voice?: PreviewVoice;
}

/**
 * A preview's sound out (the Forge's owner (crispy, OT.R112), 2026-12-20: "can we control sound in the slider as well
 * for effects that have sound"): an effect's sounds played as its timeline reaches them, cut as it pauses or is
 * scrubbed, and played again from the playhead's place in each as it plays on (the owner, 2026-12-20: "when we adjust
 * the scrubber, the sound plays from that time"). `offset`: the seconds into the sound to start at -- a one-shot already
 * over by then stays silent; a loop (`loops`: the bank loops it, it sounds on until stopped) plays on.
 */
export interface PreviewVoice {
  play(name: string, volume: number, offset?: number): void;
  stop(): void;
  loops(name: string): boolean;
}

/**
 * Program `program` played on `effects` (its data set) for a preview: a dry run first, seeded, to its end or
 * `PREVIEW_ENDLESS_SECONDS` -- its marks taken as its runs begin them (`Effects.onBegin`) -- then played from its
 * start. Null where it will not play.
 */
export function effectPlayback(effects: Effects, program: string, options: EffectPlaybackOptions): EffectPlayback | null {
  const { at, travels, loop, voice } = options;
  // Its sounds: each heard as its run plays it (`Effects.onSound`), kept since its start; played only while it plays live.
  let live = false, muted = false, sounding = false;
  /** The loops sounding now: a loop sounds once, however often its run begins it again. */
  const loopsOn = new Set<string>();
  const voicePlay = (name: string, volume: number, offset = 0): void => {
    if (!voice) return;
    const key = name.toLowerCase();
    if (voice.loops(name)) { if (loopsOn.has(key)) return; loopsOn.add(key); }
    voice.play(name, volume, offset);
    sounding = true;
  };
  // Each sound its run has begun since its start, and when (the step's start, as its marks are timed); the latest kept.
  const heard: { name: string; volume: number; t: number }[] = [];
  const HEARD_KEPT = 64;
  let stepFrom = 0;
  // A sound at its very start begins as its run starts (`playAt`), before any tick: held for the first tick that plays.
  const atStart: { name: string; volume: number }[] = [];
  // A looping (`~`) sound begun: it sounds on past its run's end, as the map's emitter holds it for as long as it stands.
  let holdsLoop = false;
  const hear = (name: string, volume: number): void => {
    if (name.startsWith('~')) holdsLoop = true;
    heard.push({ name, volume, t: stepFrom });
    if (heard.length > HEARD_KEPT) heard.splice(0, heard.length - HEARD_KEPT);
    if (live) { if (!muted) voicePlay(name, volume); }
    else if (clock === 0) atStart.push({ name, volume });
  };
  effects.onSound = (name, _at, volume) => { hear(name, volume); };
  /**
   * An emitter's looping (`~`) sounds: the map's run leaves them to the audio's emitters (`Effects.playProgram`,
   * `ambient`), which a preview has none of -- so its timeline voices them from the steps themselves (`Effects.onBegin`),
   * as the game's emitter sounds them for as long as the emitter stands. The game's run is unchanged.
   */
  const hearLoop = (op: EffectOp): void => {
    if (op.op === 'sound' && op.newPlay !== false && op.sound.startsWith('~')) hear(fixSoundName(op.sound), op.volume);
  };
  const cut = (): void => { loopsOn.clear(); if (sounding) { voice?.stop(); sounding = false; } };
  /**
   * Sounding again from where it stands: cut, then each sound its run has begun, from the playhead's place in it (the
   * voice leaves a one-shot already over silent); a loop once, however often its run began it.
   */
  const resound = (): void => {
    if (!voice) return;
    cut();
    atStart.length = 0;                                          // its start's sounds are among those played here
    if (muted) return;
    for (const h of heard) voicePlay(h.name, h.volume, Math.max(0, clock - h.t));
  };
  let camera = options.camera;
  const dryStep = options.dryStep ?? GAME_FRAME_DT;
  let clock = 0;
  const place = (): void => { at.makeTranslation(travels ? previewTravelX(clock) : 0, 0, 0); };
  const advance = (seconds: number, draw = true): void => {
    if (!live && seconds > 1e-9) atStart.length = 0;           // a step past the start: its start's sounds had their moment
    let left = seconds;
    while (left > 1e-9) {
      const dt = Math.min(left, 0.1);
      left -= dt;
      stepFrom = clock;
      clock += dt;
      place();
      effects.update(dt, camera, draw && left <= 1e-9);
    }
  };
  const fromStart = (): boolean => {
    cut();
    heard.length = 0;
    stepFrom = 0;
    effects.reset();
    effects.reseed(PREVIEW_PLAYBACK_SEED);
    clock = 0;
    place();
    return effects.playAt(program, 'forge_preview', at) !== null;
  };
  const done = (): boolean => { const st = effects.stats(); return st.runs === 0 && st.particles === 0 && st.shells === 0; };
  // The dry run, its marks taken.
  const marks: (EffectMarker & { t: number })[] = [];
  effects.onBegin = (op, name) => { hearLoop(op); const m = effectMarker(op, name); if (m) marks.push({ ...m, t: Math.round(clock / dryStep) * dryStep }); };
  if (!fromStart()) { effects.onBegin = null; effects.onSound = null; return null; }
  let length: number | null = null;
  try {
    for (let i = 1; i * dryStep <= PREVIEW_ENDLESS_SECONDS + 1e-9; i++) {
      advance(dryStep, false);
      if (done()) { length = i * dryStep; break; }
    }
  } finally { effects.onBegin = hearLoop; }
  // One that starts a loop never ends (a bird's call: its run starts `~BIRD4_LOOP` and is done in a frame): replayed at
  // its run's end, it would cut and restart its loop each time; held, it sounds on as its emitter does.
  if (holdsLoop) length = null;
  const span = length ?? PREVIEW_ENDLESS_SECONDS;
  fromStart();
  let playing = true, speed = 1, ended = false, loopOn: boolean | null = null;
  const looping = (): boolean => loopOn ?? loop();
  const seekTo = (seconds: number): void => {
    const t = Math.max(0, Math.min(span, seconds));
    fromStart();
    ended = false;
    const whole = Math.floor(t / GAME_FRAME_DT + 1e-9);
    for (let i = 0; i < whole; i++) advance(GAME_FRAME_DT, false);
    advance(t - clock);
    if (t - clock <= 1e-9) effects.redraw(camera);
    clock = t;
    if (playing) resound();
  };
  const atEnd = (): void => {
    if (length === null || clock < length || !done()) return;
    if (looping()) { fromStart(); ended = false; }
    else { ended = true; playing = false; }
  };
  return {
    markers: mergeMarkers(marks),
    speeds: PREVIEW_SPEEDS,
    length: () => length,
    span: () => span,
    time: () => clock,
    progress: () => (ended ? 1 : Math.min(1, clock / span)),
    playing: () => playing,
    setPlaying: (on) => {
      if (on === playing && !(on && ended)) return;
      if (on && ended) { seekTo(0); }
      playing = on;
      if (on) resound(); else cut();
    },
    speed: () => speed,
    setSpeed: (v) => { if (Number.isFinite(v) && v > 0) speed = v; },
    looping,
    setLooping: (on) => { loopOn = on; },
    step: () => {
      if (playing) cut();
      playing = false;
      if (ended) return;
      advance(GAME_FRAME_DT);
      atEnd();
    },
    seek: (seconds) => { seekTo(seconds); },
    restart: () => { const wasEnded = ended; seekTo(0); if (wasEnded) playing = true; },
    muted: () => muted,
    setMuted: (on) => { if (on === muted) return; muted = on; if (on) cut(); else if (playing) resound(); },
    tick: (dt, cam) => {
      camera = cam;
      if (!playing) { effects.redraw(cam); return; }
      live = true;
      try {
        if (!muted) for (const h of atStart.splice(0)) voicePlay(h.name, h.volume);
        atStart.length = 0;
        advance(dt * speed);
      } finally { live = false; }
      // An endless one's clock runs on past its span: the timeline's playhead holds at the end.
      atEnd();
    },
  };
}

/**
 * An ambient effect's particles as a preview object: its map's effect data on an `Effects` of its own (the map's own
 * ambient effects left out), the program at the origin, stepped each time the preview draws it (a hook on an unseen
 * part), the preview framed on a box of `PREVIEW_EXTENT`. `settle` steps it ahead first (a thumbnail's still); `fine`
 * dry-runs it a game frame at a time (the Asset Inspector's timeline marks), else `PREVIEW_DRY_STEP`; `voice` sounds its
 * sounds as its timeline plays them (`effectPlayback`), else it is silent. Null where the map's effects will not read or
 * hold no such program.
 */
export async function ambientPreview(source: SourceRequest, stem: string, program: string, settle = false,
  loop: () => boolean = () => false, fine = false, voice?: PreviewVoice): Promise<{ object: Group; dispose(): void; progress(): number | null; playback: EffectPlayback } | null> {
  const data = await previewEffects(source, stem);
  if (!data) return null;
  const effects = new Effects(Math.random, () => {});
  effects.setData({ ...data, ambient: [] });
  // A light's floor (`FORGE_PREVIEW_LIGHT_FLOOR_ADAPTATION`), its receiver: made before the dry run, so its lights reach it.
  const floor = holdsLight(data.programs, program) ? previewLightFloor() : null;
  if (floor) effects.setLightReceivers(() => [floor]);
  // Its place, held by reference by the run (the caller's node): moved for an effect that shows only as it moves.
  // Its length (the Forge's owner (crispy, OT.R112), 2026-11-14: "a progress bar for effects and make them loop"; a browser adaptation, FG.R2):
  // a dry run stepped to its end -- its run done and its last particle gone -- before the shown one starts; one still
  // going at `PREVIEW_ENDLESS_SECONDS` runs for ever (a fire, a steam: no bar, no replay). Its play: `effectPlayback`.
  const dryCam = new PerspectiveCamera(50, 4 / 3, 1, 4000);
  dryCam.position.set(0, PREVIEW_EXTENT * 0.6, PREVIEW_EXTENT * 1.6);
  dryCam.lookAt(0, PREVIEW_EXTENT / 3, 0);
  dryCam.updateMatrixWorld();
  const playback = effectPlayback(effects, program, {
    at: new Matrix4(), travels: emitsOnlyByDistance(data.programs, program), loop, camera: dryCam,
    ...(fine ? {} : { dryStep: PREVIEW_DRY_STEP }),
    ...(voice ? { voice } : {}),
  });
  if (!playback) { effects.setData(null); return null; }
  const group = new Group();
  group.name = `ambient preview ${program}`;
  group.add(effects.object);
  // The frame: an unseen box the preview's bounds read; the step: a part drawn (fully transparent) whose draw steps it.
  const frameGeom = new BoxGeometry(PREVIEW_EXTENT, PREVIEW_EXTENT, PREVIEW_EXTENT);
  const frameMat = new MeshBasicMaterial({ visible: false });
  const frame = new Mesh(frameGeom, frameMat);
  frame.position.y = PREVIEW_EXTENT / 2;
  frame.userData['forgePreviewFrame'] = true;                  // the preview frames on it (`../assetPreview` `drawnBounds`)
  // Drawn as itself, never a copy (`../assetPreview` `privateView`): a copy's particles would stand still -- its own
  // buffers, and no `onBeforeRender` to step them (the owner, 2026-11-11: "animate the particle effects in the browser").
  group.userData['forgeLivePreview'] = true;
  const tickGeom = new BoxGeometry(0.01, 0.01, 0.01);
  const tickMat = new MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const tick = new Mesh(tickGeom, tickMat);
  let last = performance.now();
  tick.onBeforeRender = (_r, _s, camera: Camera) => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    playback.tick(dt, camera);
  };
  group.add(frame, tick);
  if (floor) group.add(floor);
  if (settle) {
    const cam = new PerspectiveCamera(50, 4 / 3, 1, 4000);
    cam.position.set(0, PREVIEW_EXTENT * 0.6, PREVIEW_EXTENT * 1.6);
    cam.lookAt(0, PREVIEW_EXTENT / 3, 0);
    cam.updateMatrixWorld();
    for (let t = 0; t < PREVIEW_SETTLE_SECONDS; t += 0.05) playback.tick(0.05, cam);
    last = performance.now();
  }
  return {
    object: group,
    dispose: () => {
      voice?.stop(); effects.setData(null); group.removeFromParent(); frameGeom.dispose(); frameMat.dispose(); tickGeom.dispose(); tickMat.dispose();
      floor?.traverse((o) => { if (o instanceof Mesh) { o.geometry.dispose(); (o.material as MeshBasicMaterial).dispose(); } });
    },
    /** Where it stands in its length, 0 to 1 (1 once done and not looping); null for one that runs for ever. */
    progress: () => (playback.length() === null ? null : playback.progress()),
    playback,
  };
}

/**
 * An ambient effect's sounds played (`names`, each the program's `SOUND`), once each on the listener, over map `stem`'s
 * sound data on an audio of its own; the handle stops them and lets that audio go. False-y `played`: none would play.
 */
/**
 * Where a preview's sounds stand (the owner, 2026-11-11: "a little slider ... of the sound timeline"): through its longest
 * sound, 0 to 1; a looping one's runs round again. Null when nothing plays.
 */
export interface SoundTimeline { fraction: number; loops: boolean }

/** The preview's audio out, its sounds' lengths noted as they start (each one's samples over its rate, seconds). */
class TimedAudioOut extends WebAudioOut {
  longest = 0;
  loops = false;
  startedAt = 0;
  private note(sound: RenderedSound, loop: boolean): void {
    const seconds = sound.sampleRate > 0 ? sound.left.length / sound.sampleRate : 0;
    if (seconds > this.longest) this.longest = seconds;
    if (loop) this.loops = true;
    if (!this.startedAt) this.startedAt = performance.now();
  }
  override play(sound: RenderedSound, group?: number): { stop(): void } | void {
    this.note(sound, false);
    return super.play(sound, group);
  }
  override loop(sound: RenderedSound, group?: number): ReturnType<WebAudioOut['loop']> {
    this.note(sound, true);
    return super.loop(sound, group);
  }
}

/**
 * How a preview's sounds play (the owner, 2026-11-11: "add a setting for looping sounds"; a browser adaptation, FG.R2):
 * `loop`, round again and again -- a one-shot played anew at its end, a looping one left to loop -- until stopped; off,
 * once -- a looping one stopped after one pass. `onEnd`: told when a single play has run out (not on `stop`).
 */
export interface AmbientPlayOptions {
  loop?: boolean;
  onEnd?(): void;
  /**
   * The preview's volume, 0 to 1 (the Forge's owner (crispy, OT.R112), 2026-11-14: "a slider to control the sound preview volume"; a browser
   * adaptation, FG.R2): a share of the viewer's own listening gain (`LISTENING_GAIN_PLACEHOLDER`); the game's mix untouched.
   */
  volume?: number;
  /** Phase 3: the sound data to play from (a project's own bank, `../forge/projectSound`) in place of `stem`'s read. */
  data?: { data: SoundData; loops: unknown[] };
}

/**
 * A preview's mix volume at the slider's `volume` (0 to 1): squared, so the slider's travel sounds even (a linear gain's
 * top half is barely heard). Given to `GameAudio.setVolume` -- its own gain, set at its making, would undo a gain laid
 * on the output before it.
 */
const previewVolume = (volume: number): number => { const v = Math.max(0, Math.min(1, volume)); return v * v; };

export async function playAmbientSounds(source: SourceRequest, stem: string, names: readonly string[], options: AmbientPlayOptions = {}): Promise<{ played: number; stop(): void; timeline(): SoundTimeline | null; setVolume(volume: number): void }> {
  const got = options.data ?? await previewSounds(source, stem);
  if (!got) return { played: 0, stop: () => {}, timeline: () => null, setVolume: () => {} };
  const out = new TimedAudioOut();
  const game = new GameAudio(out, undefined, { inline: false });
  game.setVolume(previewVolume(options.volume ?? 1));
  game.setData(got.data);
  game.setLoops(got.loops as never);
  out.unlock();                                              // a click is the gesture the browser asks for
  let played = 0;
  for (const n of names) if (game.play(n, null)) played++;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    if (timer !== null) { clearTimeout(timer); timer = null; }
    try { game.setData(null); } finally { out.dispose(); }
  };
  // At the end of each pass (its longest sound's length): again, or done.
  const pass = (): void => {
    if (stopped || out.longest <= 0) return;
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      if (options.loop) {
        if (!out.loops) { out.startedAt = performance.now(); for (const n of names) game.play(n, null); }
        pass();
      } else { stop(); options.onEnd?.(); }
    }, out.longest * 1000);
  };
  if (played) pass();
  const timeline = (): SoundTimeline | null => {
    if (stopped || !played || out.longest <= 0 || !out.startedAt) return null;
    const t = (performance.now() - out.startedAt) / 1000 / out.longest;
    // A loop's runs round; a one-shot's holds at its end.
    return { fraction: out.loops ? t % 1 : Math.min(1, t), loops: out.loops };
  };
  // Its volume moved while it sounds (the slider dragged).
  const setVolume = (volume: number): void => { if (!stopped) game.setVolume(previewVolume(volume)); };
  return { played, timeline, stop, setVolume };
}
/** The preview voice's out: every voice it starts kept, so a pause or a scrub cuts them all (`PreviewVoice.stop`). */
class HeldAudioOut extends WebAudioOut {
  private held = new Set<{ stop(): void }>();
  /** Seconds into the next one-shot to start at (`PreviewVoice.play`'s offset): its first samples cut off. */
  offset = 0;
  override play(sound: RenderedSound, group?: number, gain?: number): { stop(): void } | void {
    const offset = this.offset;
    this.offset = 0;
    if (offset > 0) {
      const at = Math.round(offset * sound.sampleRate);
      if (at >= sound.left.length) return;                   // over by then: silent
      sound = { ...sound, left: sound.left.subarray(at), right: sound.right.subarray(at),
        sendLeft: sound.sendLeft?.subarray(at) ?? null, sendRight: sound.sendRight?.subarray(at) ?? null };
    }
    const h = super.play(sound, group, gain);
    if (h) this.held.add(h);
    return h;
  }
  override loop(sound: RenderedSound, group?: number): ReturnType<WebAudioOut['loop']> {
    const h = super.loop(sound, group);
    if (h) this.held.add(h);
    return h;
  }
  stopHeld(): void {
    for (const h of this.held) { try { h.stop(); } catch { /* already over */ } }
    this.held.clear();
  }
}

/**
 * A preview's voice over map `stem`'s sounds (`PreviewVoice`): its own audio, at the asset browser's preview `volume`
 * (0 to 1, read at each play), let go by `dispose`. Null where the map's sounds will not read. A looping (`~`) sound
 * plays as the engine's looped scene sound does (`GameAudio.sceneSlot`, unplaced: at its level, centred) -- one seamless
 * loop, rendered here when the map's own loops lack it (`inline`) -- held until stopped; any other plays once from
 * `offset`.
 */
export async function previewVoice(source: SourceRequest, stem: string, volume: () => number): Promise<(PreviewVoice & { dispose(): void }) | null> {
  const got = await previewSounds(source, stem);
  if (!got) return null;
  const out = new HeldAudioOut();
  const game = new GameAudio(out, undefined, { inline: true });
  game.setData(got.data);
  game.setLoops(got.loops as never);
  out.unlock();                                              // opened by a click: the gesture the browser asks for
  const isLoop = (name: string): boolean => name.startsWith('~');
  const slots = new Set<string>();
  const stopSlots = (): void => { for (const key of slots) game.sceneSlot(key, 'stop', '', null); slots.clear(); };
  let gone = false;
  return {
    play: (name, v, offset = 0) => {
      if (gone) return;
      game.setVolume(previewVolume(volume()));
      if (isLoop(name)) {
        const key = `forge_preview:${name.toLowerCase()}`;
        slots.add(key);
        game.sceneSlot(key, 'start', name, null, v);
        return;
      }
      out.offset = offset;
      try { game.play(name, null, 'play', v); } finally { out.offset = 0; }
    },
    stop: () => { if (!gone) { stopSlots(); out.stopHeld(); } },
    loops: isLoop,
    dispose: () => {
      if (gone) return;
      gone = true;
      stopSlots();
      out.stopHeld();
      try { game.setData(null); } finally { out.dispose(); }
    },
  };
}
