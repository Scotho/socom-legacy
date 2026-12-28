import { Euler, Group, LineSegments, Matrix4, Mesh, PlaneGeometry, Quaternion, Vector3, type Camera, type Material, type Object3D } from 'three';
import type { LineBasicNodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import {
  gridCast, launchGrenade, stepGrenade, materialAnim, launchMotion, launchTracer, motionWritesRotation, NODE_CALLER, NODE_ROOT, probeFloor, stepMotion, stepTracer, tracerHead,
  GAME_FRAME_DT, TRACER_ANIM, TRACER_POOL, applyWindCommand, createWorldWind, GameFrameAccumulator, NewlibRand, STILL_AIR, tickWind,
  type WorldWind, type DecalEntry, type CameraFogCommand, type EffectCondition, type EffectContext, type EffectOp, type EffectProgram, type Grenade, type Grid, type MotionState,
  type MotionWorld, type ObjectMotion, type TracerFlight, type TracerKind,
} from '@s2u/scene';
import type { Rgba } from '@s2u/gs';
import { EffectRun, indoorsOperand, type EffectHost, type OpTick } from './effectRunner';
import { motionWorldOf } from './motionWorld';
import { buildEffectModel, effectBrighten, markMaterial } from './effectMaterials';
import { ParticleSystem, seededRandom } from './particles';
import type { AlphaPassSource } from './alphaInterleave';
import { EffectLights } from './effectLights';
import type { EffectData, EffectTexture } from './effectData';
import { markGeometry, paintMark, WALK_DECAL_RENDER_ORDER, type FireEvent, type MarkTable } from './fire';
import type { SurfaceShade } from './surfaceShade';
import { markClipGeometry, squareInto, type MarkClipper, type MarkFrame } from './markClip';
import { fixSoundName } from '@s2u/sound';
import { cameraFloor } from './floorPick';
import { NO_LENS_ANIM } from './sights';
import { worldColumn } from './net/placing';
import { impactAnimation, muzzleAnimation, rangeTestHolds, valveApply, valveTest, ZANIM_GRAVITY, MAX_EFFECT_RUNS_ADAPTATION, TRACER_OBJECT_SCALE, CAMERA_BLAST_EXEMPT_ITEMS } from './effectRules';

export { impactAnimation, muzzleAnimation, rangeTestHolds, valveApply, valveTest, ZANIM_GRAVITY, MAX_EFFECT_RUNS_ADAPTATION, TRACER_OBJECT_SCALE, CAMERA_BLAST_EXEMPT_ITEMS } from './effectRules';

/**
 * Full PreTick -> PostTick on the first visual round frame [placeholder: the initial scheduling is not yet read]: reuse
 * the existing projectile step, whose integration and timer arithmetic are readings (research 332 section 7).
 * FIRE_WEAPON's phase relative to the original pool is untraced; research 332 section 6 names what settles it.
 */
const SCRIPT_ROUND_INITIAL_PHASE_READING = stepGrenade;


/**
 * The gunplay's effects (socomlegacy/docs/research/89), drawn in walk mode: the game's own zAnim effect animations out of the
 * map's `CZANIM.ZAR` and `MZANIM.ZAR`, run by the zAnim sequencer (`./effectRunner`) over the game's own models
 * (`EFFE_GEO`/`EFFE_MDL`) and particle textures (`ALPH_TXR`), in the world's GS arithmetic (`./effectMaterials`).
 *
 * - **A round** (`onRound`, from `Fire.subscribe`; the game's `FUN_005c5340`): the weapon's `FireAnimName` -- the M4A1
 *   SD's `muzzle_m4SD`, which calls `shell_eject` and `shell_smoke_med`; the M4A1's `muzzle_m4` adds `flash_fire_hider`;
 *   in the aim view the `_zoom` variant -- with the weapon's node, the `firepoint`'s place in it and the fire direction.
 * - **The flash follows the gun** (research 149): the muzzle animation is handed the weapon's node itself (`EffectPlace.node`
 *   an `Object3D`, the engine's type-3 pointer: `FUN_00272c30` D:L120469-120478), and every command that places something
 *   at the caller -- `fire_fix`'s rotate and translate once a tick (`FUN_00263890` D:L111288-111346), the `LIGHT`'s tick
 *   (`FUN_00264cb0` D:L111995-112031), a following particle source -- reads its matrix as it is that frame, so the flash
 *   and its light ride the muzzle while the SEAL runs and jumps; the position (type 5) is a value, the `firepoint`'s
 *   place in the weapon, carried through that matrix.
 * - **The casing** (`OBJECT_MOTION`, `@s2u/scene`'s `effectMotion`): thrown from the weapon's node to its right, tumbling,
 *   bouncing on the hull by its material's coefficient with its material's sound, gone at rest or at 1.2 s; at most
 *   four at once with the bounces (the `bullet_ejecting` valve), the rest a 0.7 s flight through everything.
 * - **The smoke** (`PARTICLE_SOURCE`, `./particles`): `shell_smoke_med`'s source is switched off in the retail data, so
 *   the rifles draw none; the particle manager runs every other source (the impacts, the grenades').
 * - **The impact** (`FUN_003c8920`): `bullet_hit_<material>` of the map's `MZANIM` at the hit, with the round's velocity
 *   and the surface normal -- sparks on metal, dust and chunks on stone and dirt, the splash and ring on water.
 * - **The marks** (`marks()`, for `Fire.setMarks`): `decals.rdr`'s row for the hit polygon's material.
 * - **`play(name, place)`**: any animation of the map's zAnim archives at a place -- the API the grenades take their
 *   impacts and explosions through (`frag_grenade_stone`, `he_grenade`, `grenade_hit_snow` ...).
 * - **A tracer** (`launchTracer`, research 89 §19): the kind's zAnim (`TRACER_ANIM`: `tracer_ally_anim` or
 *   `tracer_enemy_anim`) on an object the flight carries from the round's start toward its end, a game frame at a
 *   time (`FUN_003d5030`, `FUN_003d4bf0`); the original draws no model for it (`DAT_003e1568`). At most `TRACER_POOL`
 *   live; a full pool launches none. Without the zAnim the firearm keeps its one-frame line. `holdTracers` (a dev
 *   instrument) leaves a tracer at its end.
 */

export type Vec3 = [number, number, number];

/** TRAVERSAL SEAM: a running effect as `spawn` hands it back. */
/**
 * Where an effect plays: what the engine hands `FUN_00272bb0` (research 89 §1) -- the caller's node (type 3, the
 * commands' `NODE_CALLER`), a position (5), a velocity (6) and a direction (7). A round's muzzle animation gets the
 * weapon's node, the `firepoint`'s place in it and the fire direction (`FUN_005c5340`); a bullet's hit the hit point,
 * the round's direction and the surface normal (`FUN_003c8920`).
 */
export interface EffectPlace extends EffectContext {
  /**
   * The caller's node: the live node itself (its world matrix read afresh on every tick that places something at it,
   * as the engine resolves 0xfa through `FUN_00272390` to the context's node pointer each tick: `FUN_0026f4e0`
   * D:L118164-118168, D:L119952-119970), or a world matrix the caller moves in place (the ripples' node), or none.
   */
  node?: CallerNode | null;
  /**
   * The animation's root node (the engine's type-2 argument; research 91 section 23.2): `FUN_00272c30` hands it to
   * `FUN_00270460` (D:L120442-120465), which puts it in the animation's root slot (D:L118724), and `FUN_0026f4e0` then
   * finds a named node of the animation under the root first (D:L118191-118197), the world after only where the
   * reference's search allows (D:L118199-118217; `SearchedProgram`) -- a body's clip callback starts its zAnim so
   * (`./clipEffects`), and the program's `head` is that body's head. A root that goes takes its runs (`stopUsingNode`).
   */
  root?: Object3D | null;
}

/**
 * A program as `./effectData` reads it off the disc (research 91 section 23.2, PR 1103's review): the scene's decode with
 * each node reference's search mode by index -- `ZAnimNodeRef.search`, the record's bits 19-21, what `FUN_0026f4e0` reads
 * as `(byte 2 & 0x3f) >> 3` (D:L118201, D:L118216) -- so a run with a root (`EffectPlace.root`) looks for a reference the
 * root does not hold in the world only where the original does. Absent on a program built by hand (a test's): unread,
 * the world after as before.
 */
export type SearchedProgram = EffectProgram & { readonly nodeSearch?: readonly number[] };

/** A caller's node (the engine's type-3 parameter): the `Object3D` itself, or a `Matrix4` its owner moves in place. */
export type CallerNode = Object3D | Matrix4;



/**
 * The mark table the hit polygon's material resolves through (research 89 §5): the SOILS name, then the set's row --
 * none for a material without one (`FUN_003d0ba0`: no default).
 */
export function markTable(
  materials: readonly string[], rows: readonly DecalEntry[], bitmaps: ReadonlyMap<string, Rgba>, defaultMaterial = 0,
  material?: (texture: string) => Material | null,
): MarkTable {
  const byName = new Map(rows.map((r) => [r.material, r]));
  return {
    row: (m) => byName.get(materials[m === 0 ? defaultMaterial : m] ?? '') ?? null,
    bitmap: (texture) => bitmaps.get(texture.toLowerCase()) ?? null,
    ...(material ? { material } : {}),
  };
}


/** A running animation the caller keeps (the ripples' endless loops): its place can move, and it can be stopped. */
export interface EffectHandle {
  readonly name: string;
  /** Its place: move `place.node` (a `Matrix4`) in place to carry what follows it. */
  readonly place: EffectPlace;
  alive(): boolean;
  /** Ended (`!alive()`): the traversal's ripple keeper reads it. */
  readonly finished: boolean;
  /** The emission ends; the puffs in the air run out. */
  stop(): void;
  /** Ended as a node's going ends it (`stopUsingNode`): the run and all it called stopped, their sources and puffs gone at once. */
  cut?(): void;
}

/** `FUN_0058a820`'s speed class, 0-based: still (|v|² < 0.25), moving, running (|v|² >= 400). */
export function speedClass(v: readonly number[]): 0 | 1 | 2 {
  const s = v[0]! * v[0]! + v[1]! * v[1]! + v[2]! * v[2]!;
  return s < 0.25 ? 0 : s < 400 ? 1 : 2;
}

/** The wading ripples by speed class (`FUN_005b52b0`, decomp 469808-469920): the body in the water, and under it. */
export const RIPPLES = {
  big: ['big_ripple_anim', 'big_ripple_anim_walk', 'big_ripple_anim_run'],
  small: ['small_ripple_anim', 'small_ripple_anim_walk', 'small_ripple_anim_run'],
} as const;

/** Every ripple loop's name, for the stats' `water.ripples` (the runs alive, whoever keeps them). */
const RIPPLE_NAMES: ReadonlySet<string> = new Set([...RIPPLES.big, ...RIPPLES.small]);
/** `seal_fall_in_water` (decomp 469892-469896): the fall's splash; its runs are the stats' `water.splashes`. */
const FALL_IN_WATER_ANIM = 'seal_fall_in_water';

/** A footprint's side (`FUN_005a3280`'s 3.5, decomp 460186) and the pool it shares with the marks' kind (150). */
export const FOOTPRINT_SIZE = 3.5;
export const MAX_FOOTPRINTS = 150;


/**
 * PLAYER_INDOORS_FEET_READING (INV-RAIN F3; research 89 §21, research 81 §10): `PLAYER_INDOORS` (set 0 command 72)'s
 * tick (0x2b3880) answers bit 2 of the player's byte `+0x1060`, 0 with no player; what sets that bit is not traced, and
 * the `m_inside` of the floor the ground probe picks under the player's feet stands in for it (`Effects.indoors`), the
 * same floor byte the camera's probe writes for `CAMERA_INDOORS` (66, `FUN_002dc180`). They differ in the original
 * only if the bit is set from something other than the feet's floor. Settled by tracing the writes of `+0x1060` bit 2.
 */
export const PLAYER_INDOORS_FEET_READING = 'feetFloorInside' as const;

/**
 * The camera's floor pick and its constant (INV-RAIN's review F1, research 89 §21): `./floorPick`'s, the one transcription
 * of `FUN_00295b00` -> `FUN_002d4c20` the sound (`./walkSounds`) and the eye's region (`./regionCull`) read too.
 */
export { CAMERA_FLOOR_ABOVE, cameraFloor } from './floorPick';

/**
 * EFFECT_INSTANCE_POOL_ADAPTATION (LATER 870; a browser adaptation, the renderer's -- the original's zAnim instances are
 * its own pools', nothing here reads them): the most spare copies of one effect model kept for the next run. three r186
 * holds a render object -- its node build, its pipeline's use and its own uniform buffers -- until its object or material
 * is disposed (a geometry's dispose only drops its attributes); a copy only taken out of the scene was held for the session (shadow's census, 2026-11-11:
 * ~27 uniform buffers a second in a 16-seat match, none destroyed, the muzzle flashes' copies). A finished run's copy
 * goes back to its model's pool, put back as the model left it, and the next run takes it with its render objects
 * built. A copy past the room is disposed, its objects only (`Object3D.dispose`): the material and the geometry are
 * the model's, shared with every copy. Not one dispose a run: the last render object of a kind takes its node build
 * and its pipeline with it, and the next flash would build both again in the frame (research 90's first-use cost).
 * 64 is over the most flashes of one model a 16-seat match draws at once by far (a flash lives about 0.05 s).
 */
export const EFFECT_INSTANCE_POOL_ADAPTATION = 64;

/**
 * R4P-255 EFFECT-CAP (reading, pending review): how many instances of an animation may run at once, from its
 * `Anim_Params` flags -- `CZAnim::GetAvailable` (r0001 `FUN_00270ef0` D:L119142-119214; r0004's twin 0x00271e00 the
 * same, its calls mapped). With every instance busy it copies one only when the copy bit 0x80 is set and the chain is
 * under the head's limit `(flags & 0x7ffff) >> 13`, 0 for none. So: null (no limit) with the copy bit and a 0 limit;
 * the limit with the copy bit; 1 (the head alone) without it. On the disc `bullet_hit_person` 0xa0a2 gives 5, `c4`
 * 0x20a2 gives 1, the muzzle flashes' 0xa2 none.
 */
export const effectInstanceLimit = (flags: number): number | null => {
  if ((flags & 0x80) === 0) return 1;
  const limit = (flags & 0x7ffff) >> 13;
  return limit === 0 ? null : limit;
};

/**
 * R4P-255 EFFECT-CAP: when a drained instance is free again. The original's finished instance hands its particle
 * sources (`PARTICLE_SOURCE`'s slots, +0x38 count / +0x4c array) to `FUN_00329ab0` to drain (D:L118555-118567) and is
 * busy while any of them points at a live source. Only a source active at the end is drained (D:L118559-118566); a
 * drained source emits nothing and resets once its live count +0x130 reaches 0 (D:L226850-226862, 227390, 225624,
 * 227145; read by the fresh review). The port holds the instance until the last particle such a source emitted has
 * died (`ParticleGeometry.holds`), the lifetimes the disc's: a reading until capture Q-255 (the instance's state +3
 * and its slot count +0x38 per frame under sustained fire into one body) measures it.
 */
export const EFFECT_PARTICLE_DRAIN_READING = 'lastParticle' as const;

/** One live instance of an effect model (a casing, a flash), made for a run and pooled after it (`release`). */
interface Instance { object: Object3D; model: string; rest?: NodeRest[] }

/** A copy's node as the model left it: what a run moves (`active`, `translate`, `rotate`, `fromTo`, a motion, a tracer's pose). */
interface NodeRest { node: Object3D; position: Vector3; quaternion: Quaternion; scale: Vector3; visible: boolean; matrixAutoUpdate: boolean; matrix: Matrix4 }

const restOf = (root: Object3D): NodeRest[] => {
  const out: NodeRest[] = [];
  root.traverse((node) => out.push({
    node, position: node.position.clone(), quaternion: node.quaternion.clone(), scale: node.scale.clone(),
    visible: node.visible, matrixAutoUpdate: node.matrixAutoUpdate, matrix: node.matrix.clone(),
  }));
  return out;
};


/**
 * TRACER_ORIENTATION_READING: the object's rotation takes its +x to the shot's direction (`FUN_00306d40` from (1, 0, 0)
 * to the direction, then `FUN_00307170`, `FUN_003cabe0` D:L320508-320514); its roll about the shot -- `FUN_00306d40`'s
 * exact construction -- is unread, and the port rolls it to the world's up. The scale is `TRACER_OBJECT_SCALE`; the place
 * the flight's (`FUN_003157d0`). Was (#425's takeover, first cut): "the launch writes the object's place only". [reading]
 */
export const TRACER_ORIENTATION_READING = 'x along the shot, rolled to the world up' as const;

/**
 * TRACER_RETIRED_ANIM_READING: a retired tracer's zAnim runs out on its own. The launch keeps the anim's handle in the
 * pool slot's `+4` (D:L327210) and then writes 0 there (D:L327224), so the slot's free never stops it
 * (`FUN_003d4ed0` D:L327136-327137 stops a non-zero `+4` only): the anim plays its `redpuffs` and its 0.3 s wait to the
 * end. Whether a follow source on the freed, unlinked object still emits is unread; the port keeps the object where the
 * flight left it until the run ends. [reading]
 */
export const TRACER_RETIRED_ANIM_READING = 'runs out' as const;

/**
 * LENS_ANIM_COMMANDS_READING (MP62-LENS-FOG's carry, research 456 s5 and s3; reading, pending review): what of a view
 * state's lens animation the port runs (`Effects.lensAnimation`). Run: the STOP_ANIMATION (46) and CALL_ANIMATION (45)
 * outside any IF or WHILE in its sequences of activation 1 (the ones its start runs; the code tests `activation === 1`)
 * -- every lens animation's 46 / 45 of mp62's script sits there (`test/mp62FogScriptDisc.devdisc.test.ts`); a stop stops
 * every run of the name, as the runner's own 46 does; a call starts only one of the map's self-starting animations
 * (`EffectData.ambient`). Whether a call starts one while a run of it is live is `LENS_ANIM_CALL_ONCE_PLACEHOLDER`, not
 * this reading. Run too (r0004 parity A11, 2026-12-22): the camera's fog colour, CAMERA_PARAMS (69) with its restore bit and
 * CAMERA (28) with its end colour (`@s2u/scene` `CameraFogCommand`), handed to the page's store in the file's order
 * (`setCameraFog`). The goggles' 69 and 28 sit in one sequence; the thermal's sit in two, which tick in file order
 * (r0004 `FUN_00271130`). Both real 28s take 0.001 s, so the end colour is handed at once: a
 * longer one has no case in the set and its ramp is not built. Not run: the rest of the animation (its colour rows are `./lensFx`'s, the goggles' the page's), a 46 / 45
 * under a condition or in another sequence, a call of anything else. Unread: whether a 66 already waiting in the script's
 * WAIT writes once more before the stop lands (the zanim tick's place in the frame: research 456 s3, the design read's
 * D6, a note-only row). Settles it: a trace of the zanim list across a goggles toggle on mp62, and a capture of
 * +0xd0 outdoors on mp62 with the goggles on.
 */
export const LENS_ANIM_COMMANDS_READING = "the start sequences' unconditional stops, calls of the map's self-starting animations, and the camera's fog colour" as const;

/**
 * LENS_FOG_NO_SET_ADAPTATION (a PRODUCT-TRACK ADAPTATION, no original: an authored map whose data holds no lens
 * animation): the goggles and the thermal put the same fog colours on it as the 22 multiplayer maps' own animations do
 * (0..1; `to_nvg_lens_fx`'s and `to_thermal_lens_fx`'s CAMERA end colours, `test/lensFogCommandsDisc.devdisc.test.ts`).
 * Never used where the set holds the animation or its `to_no_lens_fx`.
 */
export const LENS_FOG_NO_SET_ADAPTATION: Readonly<Record<string, readonly [number, number, number]>> = {
  to_nvg_lens_fx: [0, 0.02, 0], to_thermal_lens_fx: [0, 0, 0.01],
};

/**
 * LENS_ANIM_CALL_ONCE_PLACEHOLDER (MP62-LENS-FOG's carry, split out by the fresh review's S1; research 456 s3, s5;
 * placeholder: not read): a lens animation's CALL_ANIMATION (45) of a self-starting animation starts none while a run of
 * it is live (`Effects.lensAnimation`'s call branch). The original's is unread: its CALL_ANIMATION (`FUN_0025d5c0`
 * D:L107487) starts the animation through `FUN_002734b0` (D:L120717), which takes its instance from `FUN_00270ef0`, and
 * that lookup walks past busy instances (D:L119126-119175) -- the lead reads more like "another instance when one is
 * free", so on MP62 a 1 -> 5 -> 1 scope cycle may hold two or three copies of `fog_color_indoors_mp62`. Settles it: a
 * trace of r0004's zanim instance list over a 1 -> 5 -> 1 scope cycle on MP62.
 */
export const LENS_ANIM_CALL_ONCE_PLACEHOLDER = 'none while a run of it is live' as const;

/** One tracer in the pool: its flight and the zAnim run on its object. */
interface LiveTracer {
  kind: TracerKind;
  flight: TracerFlight;
  place: EffectPlace;
  pose: Matrix4;
  run: EffectRun;
}

interface RunContext {
  place: EffectPlace;
  instance: Instance | null;
  /** A map's ambient effect: its looping (`~`) sounds are the audio's emitters', not played here. */
  ambient?: boolean;
  /**
   * PAR-45 (research 283): the run whose `CALL_ANIMATION` started this one (`begin`'s `call`), so a handle's `stop()`
   * reaches it -- `smoke_grenade`'s `smoke_stream`. Held on the child, not as a list on the caller: an endless caller
   * (MP2's ambient `firey_flames` calling its lights on and off) keeps no growing list.
   */
  parent?: EffectRun;
  /** A round's run (`onRound`, and what its runs call): `retireRounds` lets it go at a hidden tab's return. */
  round?: boolean;
  /**
   * A placed ambient effect whose sounds its own audio script stands in for (`./forge/forgeObjects` `audioProgram`, the
   * game's own commands) -- it and what it calls play no sound (its particles and light as ever).
   */
  silent?: boolean;
}

export interface EffectStats {
  loaded: boolean;
  programs: number;
  models: string[];
  textures: number;
  missing: string[];
  runs: number;
  played: Record<string, number>;
  /** R4P-255: the starts `GetAvailable` refused (every instance busy, no copy allowed), by animation. */
  refused: Record<string, number>;
  shells: number;
  particles: number;
  sources: number;
  emitted: number;
  lastShell: { position: Vec3; velocity: Vec3 } | null;
  /** The `LIGHT` passes live now, begun so far, their overlays, and their ranges now. */
  lights: ReturnType<EffectLights['stats']>;
  /** The mission's ambient effects running now. */
  ambient: string[];
  /**
   * The SEAL's splashes (`seal_fall_in_water` runs started), the ripple loops running (`RIPPLES`' runs alive, whoever
   * keeps them: since PAR-10 the traversal's keeper, research 257 s3), the footprints placed.
   */
  water: { splashes: number; ripples: string; footprints: number };
  /** The effect models drawn now, by name. */
  shown: string[];
  /** Where the muzzle flash drawn now sits (its instance's origin: the muzzle), or null -- the browser spec's reading. */
  flashAt: Vec3 | null;
  /** Travelling tracers in the pool now (research 89 §19): each one's place and speed. */
  tracers: { kind: TracerKind; head: Vec3; speed: number }[];
  bounces: number;
  /** Bounce events that named a sequence the page did not start (LATER 1952: `MOTION_BOUNCE_SEQUENCE_PLACEHOLDER`). */
  unstartedSequences: number;
  sounds: string[];
}


const unit = (v: Vec3): Vec3 => { const l = Math.hypot(v[0], v[1], v[2]); return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0]; };

/**
 * PARTICLE-WIND (`@s2u/scene` `WIND_RAND_PLACEHOLDER`): a page's own stream for its wind's draws -- newlib's `rand()`
 * (`NewlibRand`, the game's own generator) seeded from `seed`, by default `pageWindSeed`'s, so each page's gusts are its
 * own, as each console's were.
 */
export function windStreamForPage(seed: number = pageWindSeed()): () => number {
  const r = new NewlibRand(seed);
  return () => r.next();
}

/**
 * A page's wind seed: one word of `crypto.getRandomValues` -- the page's own (a wind a page), and NOT a draw of the
 * page's `Math.random`, so the page's other draws keep their count and order (the review's finding 6: a spec that seeds
 * `Math.random`, `e2e/zz-frame-identity.spec.ts`, sees the base's draws). A held clock (dt 0) never ticks the wind, so
 * such a spec's frames stand in still air whatever this seed; `reseed` (devmode) seeds the wind from its own seed.
 */
function pageWindSeed(): number {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0]!;
}

export class Effects {
  readonly object = new Group();
  private programs = new Map<string, EffectProgram>();
  private readonly models = new Map<string, Group>();
  /** Clones share immutable model geometry; motion needs its untransformed height, once per data load. */
  private readonly modelHeights = new Map<string, number>();
  /** EFFECT_INSTANCE_POOL_ADAPTATION: the finished runs' copies by model, for the next run (`instanceOf`, `release`). */
  private readonly spare = new Map<string, Instance[]>();
  private textures = new Map<string, EffectTexture>();
  private readonly materials = new Map<string, MeshBasicNodeMaterial | LineBasicNodeMaterial>();
  private runs: EffectRun[] = [];
  /**
   * R4P-255: each capped animation's instances (`effectInstanceLimit` not null), by its lower-case name -- the run
   * that last held each, busy while it runs or its particles drain (`busy`). Not a map's ambient runs.
   */
  private instances = new Map<string, EffectRun[]>();
  /**
   * R4P-255 (the review's F1): the runs started since the last `update` -- busy whatever their state, as the original's
   * Activate sets state 2 (D:L120741) and only queues the update (D:L120754; `FUN_0034e6b0` D:L248823-248846) that
   * starts its sequences (D:L118636-118637). A run stopped meanwhile leaves it (`stopCalled`, `makeRoom`).
   */
  private readonly fresh = new Set<EffectRun>();
  private refused: Record<string, number> = {};
  private readonly particles: ParticleSystem;
  /** The map's scene nodes the ambient effects sit at (`EffectData.sceneNodes`). */
  private sceneNodes = new Map<string, Matrix4>();
  /** The ambient effects running (`EffectData.ambient`). */
  private ambientRuns: EffectRun[] = [];
  /** The `LIGHT` commands' passes over the world (`./effectLights`). */
  readonly lights = new EffectLights();
  private readonly valves = new Map<string, number>();
  private readonly played: Record<string, number> = {};
  private grid: () => Grid | null = () => null;
  private bounces = 0;
  /** Bounce events whose sequence the page did not start (`MOTION_BOUNCE_SEQUENCE_PLACEHOLDER`). */
  private unstartedSequences = 0;
  private lastShell: EffectStats['lastShell'] = null;
  private readonly sounds: string[] = [];
  private camera: Camera | null = null;
  private data: EffectData | null = null;
  /** Travelling tracers (`FUN_003d5030`'s pool). */
  private tracers: LiveTracer[] = [];
  /** The page's time not yet stepped into the tracers' game frames (`FUN_003d4bf0` runs once a game frame). */
  private tracerTime = 0;
  /** Research 332 section 7: local visual rounds outlive the one-command parent animation. */
  private scriptRounds: { round: Grenade; ready: boolean }[] = [];
  private scriptTime = 0;
  /**
   * A dev instrument, not the original's (`tracerhold`, with `devmode`; `./source` `tracerHold`): a tracer is put at
   * its end and not retired, so a freeze can look at it. Off unless that URL flag is set.
   */
  private tracerHold = false;
  /** Inside `onRound`: the runs started are a round's (`RunContext.round`). */
  private inRound = 0;
  /** Inside `update`'s stepping: a retired run leaves the list at the frame's sweep, not mid-step. */
  private stepping = false;
  /** Retiring (`makeRoom`, `retireRounds`): a stopped run's cleanup sounds nothing (MAX_EFFECT_RUNS_ADAPTATION). */
  private hush = 0;
  /**
   * PARTICLE-WIND (LATER 2517; research 89 s25.4): the world's wind (`@s2u/scene` `./wind`), one a world on the page --
   * made with the effects and again at a new map (`reset`), ticked once a game frame (`windFrames`), handed to the
   * particles before each of their steps (`update`).
   */
  private wind: WorldWind = createWorldWind();
  /** The wind's own game-frame clock: its offsets wander once a game frame, never at the display's rate. */
  private readonly windFrames = new GameFrameAccumulator();

  /**
   * `windRand`: the wind's `rand()` stream (`WIND_RAND_PLACEHOLDER`) -- by default the page's own (`windStreamForPage`);
   * null, the still-air seam: the wind never ticks and every particle is in still air, as before the wind (a test's, or
   * a spec's that pictures smoke and wants it to stand).
   */
  constructor(
    private random: () => number = Math.random,
    private readonly sound: (name: string, at: Vec3, volume: number) => void = () => {},
    private windRand: (() => number) | null = windStreamForPage(),
  ) {
    this.object.name = 'effects';
    this.particles = new ParticleSystem(random);
    this.object.add(this.particles.object);
    this.object.add(this.lights.object);
  }

  /** What the lights re-draw (the world's group, the held weapon): `EffectLights.setReceivers`. */
  setLightReceivers(roots: () => Object3D[]): void {
    this.lights.setReceivers(roots);
  }

  /**
   * The camera's pending blast point (`HandleDetonateExplosion` `FUN_003c8330` D:L319186-319195: `DAT_004b51c8` and its
   * flag `DAT_004b51d8`, set for an item not on its list, `CAMERA_BLAST_EXEMPT_ITEMS`), for a script round's explosion
   * (research 332 section 7): the page shakes the camera by the distance (`./matchThrow` `blastPointShake`, the
   * grenades' rule: research 83, `FUN_00550ef0`). Null (the default): none.
   */
  setBlastPoint(listener: ((at: Vec3) => void) | null): void {
    this.blastPoint = listener;
  }

  private blastPoint: ((at: Vec3) => void) | null = null;

  /** The hull the casings bounce on (the walk's grid). */
  setWorld(grid: () => Grid | null): void {
    this.grid = grid;
  }

  /**
   * INV-RAIN F3: the local player's feet (`Walk.feet`: the mover's while walking, else null -- the last answer kept), for
   * `PLAYER_INDOORS` (72). Null (the default): no player, false.
   */
  setPlayer(feet: (() => Vec3 | null) | null): void {
    this.playerFeet = feet;
  }

  /**
   * INV-RAIN F3: the map's hull the indoors tests probe (`indoors`) -- the walk's grid while walking, else the map's own
   * (`Walk.gridOfGround`): a page off the walk (a spectator, the free camera) still has a camera whose floor the
   * original probes every frame (`FUN_00295b00`). Null (the default): `setWorld`'s grid.
   */
  setHull(grid: (() => Grid | null) | null): void {
    this.hull = grid;
  }

  /**
   * LATER 1669's CAMERA_INDOORS part (atlas lead L96; research 456 s4; reading, pending review): r0004's tick for set 0's
   * 66 (r0004 0x00294b10, r0004 only, D4:L146402-146433; it replaces r0001's `CmdTickIndoorsTest` 0x002936b0) reads the
   * camera's +0x2b8 (D4:L146402) and, on mp62, forces it true under RestoreParams' four terms (D4:L146403-146414) --
   * `gate`, the page's `./matchCore` `mp62FogZero`, the one shared predicate -- else the camera's floor answer
   * (`indoors`). On mp62 it then writes the camera's fog colour from that FINAL answer: 0,0,0,0 when indoors
   * (D4:L146425-146430), the base colour r4 0x004b82f0 otherwise (D4:L146415-146423); `write` is handed the final answer
   * at every execution and the page makes the write (`./matchCore` `mp62IndoorsFog`, which answers no write off mp62).
   * Null (the default): the floor alone, no write.
   */
  setCameraIndoors(gate: (() => boolean) | null, write: ((indoors: boolean) => void) | null = null): void {
    this.cameraIndoorsGate = gate;
    this.cameraIndoorsWrite = write;
  }
  /**
   * The page's camera fog store, handed what a lens animation's CAMERA (28) and CAMERA_PARAMS (69) write to it
   * (`lensAnimation`; `@s2u/scene` `CameraFogCommand`; research 456 s5; reading, pending review). Null: no store.
   */
  setCameraFog(hook: ((c: CameraFogCommand) => void) | null): void { this.cameraFogHook = hook; }
  private cameraFogHook: ((c: CameraFogCommand) => void) | null = null;
  private cameraIndoorsWrite: ((indoors: boolean) => void) | null = null;
  private cameraIndoorsGate: (() => boolean) | null = null;

  private playerFeet: (() => Vec3 | null) | null = null;
  private hull: (() => Grid | null) | null = null;
  /** The camera's and the player's last indoors answers (`indoors`): kept where no floor is found. */
  private cameraInside = false;
  private playerInside = false;

  /**
   * INV-RAIN F3 (research 89 §21; research 81 §10): set 0's `CAMERA_INDOORS` (66) and `PLAYER_INDOORS` (72) answered from
   * the floor's `m_inside`, as `WalkSounds.frame` feeds `GameAudio.setEnvironment`.
   *
   * - **66**: the tick (0x2936b0, research 81) answers the byte the camera's floor probe writes at its `+0x2b8` from the
   *   polygon's `m_inside` (`FUN_002dc180`); `FUN_00295b00` probes under the camera node's world origin (`FUN_00310980`,
   *   D:L140037-140038) and writes the byte only when a floor is found (D:L140039, D:L140053-140055) -- so here the
   *   camera's own pick (`cameraFloor`: the highest floor at or below the camera), the last answer kept where none is.
   * - **72**: the tick (0x2b3880) answers bit 2 of the player's byte `+0x1060`, 0 with no player (research 81); what sets
   *   that bit is not traced, and the floor under the player's feet stands in for it (`PLAYER_INDOORS_FEET_READING`). No
   *   player (`setPlayer(null)`) answers false, the tick's 0. A player whose feet the walk does not give (`Walk.feet`
   *   null: fly mode, a dead page watching) or whose feet find no floor keeps the last answer: the bit keeps its value
   *   while the player object lives (the review's F4); `reset` (a new map) answers false again.
   *
   * Both probe `setHull`'s grid (the map's own off the walk), else `setWorld`'s.
   */
  private indoors(who: 'camera' | 'player'): boolean {
    const grid = this.hull?.() ?? this.grid();
    if (who === 'camera') {
      const inside = this.cameraIndoorsGate?.() || this.cameraFloorInside(grid);   // LATER 1669: r0004 0x00294b10 on mp62
      this.cameraIndoorsWrite?.(inside);   // its fog colour write from the final answer (`setCameraIndoors`)
      return inside;
    }
    if (!this.playerFeet) return (this.playerInside = false);
    const feet = this.playerFeet();
    if (!feet || !grid) return this.playerInside;
    const floor = probeFloor(grid, feet[0], feet[1], feet[2])?.poly;
    if (floor) this.playerInside = (floor.inside ?? 0) !== 0;
    return this.playerInside;
  }

  /** The camera's floor answer (`indoors`' 66): the last one kept where no floor is found. */
  private cameraFloorInside(grid: Grid | null): boolean {
    const cam = this.camera;
    if (!cam || !grid) return this.cameraInside;
    const at = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    const floor = cameraFloor(grid, at.x, at.y, at.z)?.poly;
    if (floor) this.cameraInside = (floor.inside ?? 0) !== 0;
    return this.cameraInside;
  }

  /** LATER 593: the world's alpha pass the particles are drawn between by range (`WorldView.alphaPass`); null, none. */
  setAlphaPass(source: AlphaPassSource | null): void {
    this.particles.setAlphaPass(source);
  }

  /**
   * LATER 1198 (a browser adaptation: a devmode instrument, reached only through `__viewer.reseedEffects`): the runner's
   * random and its particles' seeded from `seed` (the particles from a derived seed), the live particles dropped and the
   * sources' part-intervals and event counts reset (`ParticleSystem.reseed`) -- a stepped harness then renders the same
   * drops each run. NOT reset: the runs' own state (a run's place in its program, a wait's time left), so a program
   * whose waits draw a random range keeps its phase from before; the looped sky programs (rain, snow) re-command their
   * sources every tick and are unaffected (review F2).
   */
  reseed(seed: number): void {
    this.random = seededRandom(seed);
    this.particles.reseed((seed ^ 0x9e3779b9) | 0);
    // PARTICLE-WIND: the wind from its making, on a stream seeded from the seed (the still-air seam kept): the same drift.
    this.wind = createWorldWind();
    this.windFrames.reset();
    if (this.windRand) this.windRand = windStreamForPage((seed ^ 0x2545f491) >>> 0);
  }

  /** PARTICLE-WIND: the world's wind now (`@s2u/scene` `WorldWind.vector`), still air on the seam; a copy. */
  windVector(): [number, number, number] {
    const v = this.windRand ? this.wind.vector : STILL_AIR;
    return [v[0], v[1], v[2]];
  }

  /** LATER 1190 (a browser adaptation): the map's projection aspect, tan(hfov) / tan(vfov); null, the default. */
  setProjectionAspect(aspect: number | null): void {
    this.particles.setProjectionAspect(aspect);
  }

  /** The frame's brighten, `1 + FIX/128` (`./lighting`'s `brightenOf`). */
  setBrighten(value: number): void {
    effectBrighten.value = value;
  }

  /** A map's effect data (`./effectData`), or null: the effects stop and their objects go. */
  setData(data: EffectData | null): void {
    this.reset();
    // The models' packet geometries are the map's own (`buildEffectModel`: one per packet); the runs' clones share them.
    for (const model of this.models.values()) model.traverse((o) => { if (o instanceof Mesh || o instanceof LineSegments) o.geometry.dispose(); });
    this.models.clear();
    this.modelHeights.clear();
    // The pooled copies share those geometries and the materials below: the materials' disposes free the copies' render
    // objects (a geometry's only drops its attributes).
    this.spare.clear();
    for (const m of this.materials.values()) { m.map?.dispose(); m.dispose(); }
    this.materials.clear();
    this.data = data;
    this.programs = new Map();
    for (const p of data?.programs ?? []) if (!this.programs.has(p.name.toLowerCase())) this.programs.set(p.name.toLowerCase(), p);
    this.textures = new Map(data?.textures ?? []);
    this.particles.setTextures(this.textures);
    this.sceneNodes = new Map((data?.sceneNodes ?? []).map(([n, m]) => [n, new Matrix4().fromArray(m)]));
    this.lights.setTexture(this.textures.get('light_map.tif') ?? null);
    for (const model of data?.models ?? []) {
      const built = buildEffectModel(model, this.textures, this.materials);
      this.models.set(model.name, built);
      this.modelHeights.set(model.name, heightOf(built));
    }
    // The mission's ambient effects start with the map, as the game starts its activation-1 animations.
    for (const name of data?.ambient ?? []) {
      const program = this.programs.get(name.toLowerCase());
      if (program) this.ambientRuns.push(this.start(program, { node: null }, true));
    }
  }

  /**
   * MP62-LENS-FOG's carry (research 456 s5; reading, pending review): the lens animation a view state starts
   * (`./sights` `lensAnimationOf`; the zoom tick r0001 `FUN_001f0750` D:L52941-53172, r0004 D4:L57907-58138), or the
   * set's `to_no_lens_fx` when it lacks `name` (`NO_LENS_ANIM`): each case sets the handle to `to_no_lens_fx`'s, puts the
   * state's own over it when the set holds it, and starts the one handle -- a pointer fallback and ONE start a case
   * (D:L52952-52960; D4:L57918-57926), not two starts -- of it only what `LENS_ANIM_COMMANDS_READING` names: its
   * STOP_ANIMATION (46) and CALL_ANIMATION (45) on the map's self-starting animations, a call none while a run of it is
   * live (`LENS_ANIM_CALL_ONCE_PLACEHOLDER`). On mp62 that is `fog_color_indoors_mp62`: `to_nvg_lens_fx` and `to_thermal_lens_fx` stop it, the others
   * call it (`MZANIM.ZAR`; `test/mp62FogScriptDisc.devdisc.test.ts`). Any lens animation's CAMERA (28) and CAMERA_PARAMS (69) go to
   * the page's fog store (`setCameraFog`). The lens's colour rows are `./lensFx`'s and the
   * goggles' the page's; the rest of the animation is not run. Answers whether a run stopped or started.
   */
  lensAnimation(name: string): boolean {
    const program = this.programs.get(name.toLowerCase()) ?? this.programs.get(NO_LENS_ANIM);
    if (!program) {
      const rgb = LENS_FOG_NO_SET_ADAPTATION[name.toLowerCase()];   // an authored map, or a map whose effect data has not arrived yet: every multiplayer map holds the set
      if (rgb) this.cameraFogHook?.({ rgb: [...rgb], seconds: 0 });
      return false;
    }
    const selfStart = new Set((this.data?.ambient ?? []).map((n) => n.toLowerCase()));
    let changed = false;
    for (const s of program.sequences) {
      if (s.activation !== 1) continue;
      let depth = 0;
      for (const o of s.ops) {
        if (o.op === 'if' || o.op === 'while') depth++;
        else if (o.op === 'endif' || o.op === 'endWhile') depth--;
        else if (depth > 0) continue;
        else if (o.op === 'stopAnimation') {
          const target = o.anim.toLowerCase();
          for (const r of this.runs) if (!r.finished && r.program.name.toLowerCase() === target) { r.stop(); changed = true; }
        } else if (o.op === 'call') {
          const target = o.anim.toLowerCase();
          const callee = this.programs.get(target);
          if (!callee || !selfStart.has(target)) continue;
          this.ambientRuns = this.ambientRuns.filter((r) => !r.finished);   // a stopped one is let go
          if (this.ambientRuns.some((r) => r.program.name.toLowerCase() === target)) continue;   // LENS_ANIM_CALL_ONCE_PLACEHOLDER
          this.ambientRuns.push(this.start(callee, { node: null }, true));
          changed = true;
        } else if (o.op === 'other' && o.cameraFog) this.cameraFogHook?.(o.cameraFog);   // 28 and 69, in the file's order
      }
    }
    return changed;
  }

  /**
   * Everything the map's effects draw with, in one group for the renderer to compile before the first shot (research
   * 90 item 16: the first explosion's frames up to 417 ms were first use -- programs built, bitmaps uploaded): the
   * effect models, a particle group per particle texture, the marks' and the footprints' materials; and the light
   * passes' overlays over every receiver, beside it (`EffectLights.warmMeshes`). `warmStarted` takes them out of the
   * drawn scene once the compile call has its list, `warmDone` after.
   */
  warmUp(): Group {
    const g = new Group();
    g.name = 'effects warm-up';
    g.position.set(0, -1e6, 0);
    const d = this.data;
    if (!d) return g;
    for (const model of this.models.values()) g.add(model.clone(true));
    const particleTextures = new Set<string>();
    for (const p of d.programs) for (const s of p.sequences) for (const o of s.ops) if (o.op === 'particles') for (const t of o.source.textures) particleTextures.add(t.name.toLowerCase());
    for (const m of this.particles.warm(particleTextures)) { m.visible = true; }
    // With the marks' own `color` lane (`markGeometry`): a quad without one linked another program, and the first mark
    // drawn linked its own (research 90 §9).
    // One material a bitmap, kept in `materials` (a footprint's the one `footfall` draws with) so the next `setData`
    // disposes it; one quad for the effects' life -- a material and a bitmap a row a map were never freed before.
    const rows: [string, string][] = [...d.marks.map((r): [string, string] => ['mark', r.texture]), ...d.footprints.map(([, t]): [string, string] => ['footprint', t])];
    for (const [kind, tex] of rows) {
      const t = this.textures.get(tex.toLowerCase());
      if (!t) continue;
      const key = kind === 'footprint' ? `footprint|${tex}` : `mark|${tex.toLowerCase()}`;
      let material = this.materials.get(key);
      if (!material) { material = markMaterial(t); this.materials.set(key, material); }
      g.add(new Mesh(this.warmQuad, material));
    }
    // The light passes' overlays, beside what they re-draw: the page compiles them with the scene.
    this.lights.warmMeshes();
    g.traverse((o) => { o.frustumCulled = false; });
    this.object.add(g);
    return g;
  }

  /**
   * The compile call has taken its list of what to build (synchronously): the warm-up's objects leave the drawn scene,
   * so the frames drawn while the programs build do not build them in the frame (research 90 item 19).
   */
  warmStarted(g: Group): void {
    this.object.remove(g);
    this.lights.warmHide();
  }

  /** The pre-warm is done: its group goes (the particle groups stay, hidden until they draw). */
  warmDone(g: Group): void {
    this.object.remove(g);
    this.lights.warmDone();
  }

  /** The per-material marks for `Fire.setMarks`, or null without the tables. */
  marks(): MarkTable | null {
    const d = this.data;
    if (!d || d.materials.length === 0 || d.marks.length === 0) return null;
    const bitmaps = new Map<string, Rgba>();
    for (const [name, t] of d.textures) bitmaps.set(name, t.rgba);
    return markTable(d.materials, d.marks, bitmaps, d.defaultMaterial, (texture) => {
      const t = this.textures.get(texture.toLowerCase());
      return t ? markMaterial(t) : null;
    });
  }

  /** Whether the map has an animation of that name (looked up without regard to case, as `FUN_0026a250` does). */
  has(name: string): boolean {
    return this.programs.has(name.toLowerCase());
  }

  /** Runs the animation `name` of the map's zAnim archives at `place`; false when the map has none of that name. */
  play(name: string, place: EffectPlace): boolean {
    const program = this.programs.get(name.toLowerCase());
    if (program) this.start(program, place);
    return program !== undefined;
  }

  /**
   * FORGE_OBJECT_PLACE_ADAPTATION (`./forge/forgeObjects` `playForgeAmbients`): a program played at a node of the caller's
   * own -- `node`, a name no map holds, at `matrix` -- its root renamed to it (a copy of the program: the map's own is
   * unchanged), so an ambient effect of another map's, rooted at that map's node, plays here. Null without the program.
   */
  playAt(name: string, node: string, matrix: Matrix4, opts: { silent?: boolean } = {}): EffectHandle | null {
    const program = this.programs.get(name.toLowerCase());
    if (!program) return null;
    return this.playProgram(program, node, matrix, opts);
  }

  /**
   * As `playAt`, for a program in hand (an ambient's audio script: `./forge/forgeObjects` `audioProgram`, the game's own
   * commands) -- rooted at `node`, at `matrix`, an ambient run. `silent`: it and what it calls play no sound.
   */
  playProgram(program: EffectProgram, node: string, matrix: Matrix4, opts: { silent?: boolean } = {}): EffectHandle {
    const nodes = program.nodes.slice();
    nodes[program.root] = node;
    this.sceneNodes.set(node, matrix);
    const place: EffectPlace = { node: matrix, position: [matrix.elements[12]!, matrix.elements[13]!, matrix.elements[14]!] };
    // An ambient effect's run, as the map's own (`ambient`): its looping (`~`) sounds are the audio's emitters
    // (`./forge/forgeObjects` `forgeAmbientEmitters`), never a one-off play here; its other sounds play as they come.
    // FC2/FN-6 (ours; LATER 1041): `silent` goes into the run's context before its first update -- `start` runs every
    // command up to the first WAIT at once, and the runs it CALLs then read it up their `parent` chain (the sound gate).
    const r = this.start({ ...program, nodes }, place, true, null, opts.silent === true);
    return { name: program.name, place, alive: () => !r.finished, get finished() { return r.finished; }, stop: () => this.stopCalled(r) };
  }

  /**
   * As `play`, with a handle on the run (to move and stop an endless one); null when the map has none of that name. Its
   * `stop()` stops the runs the run called too, all the way down (PAR-45, research 283: `smoke_grenade` calls
   * `smoke_stream` as a run of its own); `alive()` and `finished` are the run's own.
   */
  run(name: string, place: EffectPlace): EffectHandle | null {
    const program = this.programs.get(name.toLowerCase());
    if (!program) return null;
    const held = this.held.get(place) ?? [];
    this.held.set(place, held);
    const r = this.start(program, place);
    return { name: program.name, place, alive: () => !r.finished, get finished() { return r.finished; }, stop: () => this.stopCalled(r), cut: () => this.cutRuns(held) };
  }

  /**
   * The runs of a place `run` handed a handle on, and what they called (they share it), for its `cut`: a finished run leaves
   * `runs` while its puffs live, and the original's walk takes it still (a source going, D4:L125370-125393).
   */
  private readonly held = new WeakMap<EffectPlace, EffectRun[]>();

  /**
   * A node going away (PR 1103's review; research 91 section 23.2): every run that uses it -- rooted on it
   * (`EffectPlace.root`) or given it as its caller's node, and what such a run called (they share its place) -- that runs
   * or still has a source draining (`EFFECT_PARTICLE_DRAIN_READING`) stopped, its particle sources and every particle
   * they emitted gone at once. The original's `CleanupAnimsForNode` (`FUN_0026ada0` D:L115429-115445, through each set
   * `FUN_0026c240` D:L116114-116139) hands the node to `FUN_00270570` (D:L118735-118826), which for an animation running
   * or with a source still going (D:L118749-118772) that references the node or holds it as its node argument
   * (D:L118774-118788) stops it with the immediate flag -- its sources' live particles removed (`FUN_002707c0`
   * D:L118879-118884) -- and deletes its sources (D:L118807-118817; `FUN_0032a6b0` D:L227179). A recycled entity's node
   * is handed so (`FUN_002b2310` D:L155553-155557): the others' bodies' (`./remotePlayers` `setClipCallbacks`' `gone`).
   */
  stopUsingNode(node: Object3D): void {
    this.stopWhere((place) => place.root === node || place.node === node);
    this.rootedRuns = this.rootedRuns.filter((run) => (run.context as RunContext).place.root !== node);
    this.rootNodes.delete(node);
  }

  /**
   * The hub review of 6bb85cf4fe, F2 (a browser adaptation: the original has no replay): every run rooted on a body
   * (`EffectPlace.root` -- a clip callback's, `./clipEffects`) stopped as `stopUsingNode` stops one, its particles gone
   * at once. A replay's seek calls it (`MatchFirearm.stopBodyEffects`, `./matchActions`' seek listener): the seek lays
   * the target's state, and a squirt from the old playhead must not ride a body drawn alive there.
   */
  stopRooted(): void {
    this.stopWhere((place) => !!place.root);
    this.rootedRuns = [];
  }

  /** The runs whose place `which` names, and what they called (they share it), stopped if running or draining; their particles dropped. */
  private stopWhere(which: (place: EffectPlace) => boolean): void {
    this.cutRuns([...new Set([...this.runs, ...this.rootedRuns])].filter((run) => which((run.context as RunContext).place)));
  }

  /** Each of `runs` stopped if running or draining, its particles dropped. */
  private cutRuns(runs: readonly EffectRun[]): void {
    for (const run of runs) {
      if (run.finished && !this.particles.holds(run)) continue;    // neither running nor a source going (D:L118749-118772)
      if (!run.finished) run.stop();
      this.fresh.delete(run);
      this.particles.drop(run);
    }
    if (!this.stepping) this.sweepRuns();
  }
  /**
   * The runs started with a root (`EffectPlace.root`) whose particles may outlive their place in `runs` (a finished run
   * leaves the list at the sweep while its drained sources' particles live): what `stopUsingNode` walks beside `runs`.
   * Each start of one drops those done (finished, nothing drained).
   */
  private rootedRuns: EffectRun[] = [];

  /** `root` stopped, and every run it called, or a run it called called, still in the list (PAR-45). */
  private stopCalled(root: EffectRun): void {
    root.stop();
    this.fresh.delete(root);
    for (const run of this.runs) {
      for (let up = (run.context as RunContext).parent; up; up = (up.context as RunContext).parent) {
        if (up === root) { run.stop(); this.fresh.delete(run); break; }
      }
    }
  }

  // ---- the SEAL in water (FUN_005b52b0) and on sand and snow (FUN_005a3280) --------------------------------------

  private readonly footprints: Mesh[] = [];
  private nextFootprint = 0;
  private readonly footprintGeometry = new PlaneGeometry(1, 1);
  /** The warm-up's mark quad, with the marks' own `color` lane (`markGeometry`), made once. */
  private readonly warmQuad = markGeometry(new PlaneGeometry(1, 1));
  private water = { splashes: 0, footprints: 0 };
  /** The world's drawn colour under a footprint (`./surfaceShade`), or null: unity (research 89 §5, the mark's colour). */
  private shade: SurfaceShade | null = null;
  /** EFFECTS: the clip to the drawn world (`./markClip`), or null: the flat square with one shade. */
  private clipper: MarkClipper | null = null;
  private readonly footFrame: MarkFrame = { origin: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], forward: [0, 0, 0], side: 0 };

  /** The world's drawn colour under a point, for the footprints (`./surfaceShade`); null: unity. */
  setShade(shade: SurfaceShade | null): void {
    this.shade = shade;
  }

  /** EFFECTS (research 89 §13): clip each footprint to the drawn ground under it, shaded per vertex (`./markClip`). */
  setClip(clipper: MarkClipper | null): void {
    this.clipper = clipper;
  }

  /** The footprints placed so far, oldest first until the pool wraps (tests). */
  footprintMeshes(): readonly Mesh[] {
    return this.footprints;
  }

  /**
   * A footfall (`FUN_005a3570`): the footprint of `decals.rdr`'s `FOOTSTEP_DECALS` for the ground's material -- SAND's
   * and SNOW's, none on the rest -- `FOOTPRINT_SIZE` across, flat on the ground, its length along the SEAL's forward
   * (`FUN_005a3280`, decomp 460186-460214). None prone. The game's `seal_footfall_<material>` zAnims are looked up and
   * exist on no map, so a footfall draws nothing else.
   */
  footfall(at: Vec3, material: number, normal: Vec3, forward: Vec3, prone: boolean): boolean {
    if (prone || !this.data) return false;
    const name = this.materialName(material);
    const texture = this.data.footprints.find(([m]) => m === name)?.[1];
    const t = texture ? this.textures.get(texture) : undefined;
    if (!t) return false;
    let mesh = this.footprints.length < MAX_FOOTPRINTS ? undefined : this.footprints[this.nextFootprint];
    const key = `footprint|${texture}`;
    let material3 = this.materials.get(key);
    if (!material3) { material3 = markMaterial(t); this.materials.set(key, material3); }
    if (!mesh) {
      mesh = new Mesh(this.clipper ? markClipGeometry() : markGeometry(this.footprintGeometry), material3);
      mesh.renderOrder = WALK_DECAL_RENDER_ORDER;        // OBF-32: a walk decal, after its ground's passes, under the particles (`./fire`)
      this.footprints.push(mesh);
      this.object.add(mesh);
    }
    this.nextFootprint = (this.nextFootprint + 1) % MAX_FOOTPRINTS;
    mesh.material = material3;
    const n = new Vector3(...normal).normalize();
    // Up the print: the SEAL's forward laid on the ground (`cross(cross(orient, n), n)`, the sign a reading).
    const f = new Vector3(...forward);
    const up = f.clone().addScaledVector(n, -f.dot(n));
    if (up.lengthSq() < 1e-9) up.set(1, 0, 0).addScaledVector(n, -n.x);
    up.normalize();
    const right = new Vector3().crossVectors(up, n).normalize();
    if (this.clipper) {
      // A `FUN_003139e0` decal (research 89 §13): clipped to the ground's drawn triangles, projected straight down on
      // them, each vertex the ground's colour there; the bare square at unity where nothing is drawn under it.
      if (!mesh.geometry.userData.markClip) { mesh.geometry.dispose(); mesh.geometry = markClipGeometry(); }
      const f = this.footFrame;
      f.origin[0] = at[0]; f.origin[1] = at[1]; f.origin[2] = at[2];
      f.right[0] = right.x; f.right[1] = right.y; f.right[2] = right.z;
      f.up[0] = up.x; f.up[1] = up.y; f.up[2] = up.z;
      f.forward[0] = -n.x; f.forward[1] = -n.y; f.forward[2] = -n.z;
      f.side = FOOTPRINT_SIZE;
      if (this.clipper.clip(f, mesh.geometry, 0.05) === 0) squareInto(f, mesh.geometry, 0.05, null);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.identity();
      mesh.visible = true;
      mesh.updateMatrixWorld(true);
      this.water.footprints++;
      return true;
    }
    if (mesh.geometry.userData.markClip) { mesh.geometry.dispose(); mesh.geometry = markGeometry(this.footprintGeometry); }
    // A footprint is a `FUN_003139e0` decal too: modulated by the ground's own drawn colour (research 89 §5).
    paintMark(mesh.geometry, this.shade?.(at, normal) ?? null);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.makeBasis(right.multiplyScalar(FOOTPRINT_SIZE), up.multiplyScalar(FOOTPRINT_SIZE), n)
      .setPosition(new Vector3(...at).addScaledVector(n, 0.05));
    mesh.visible = true;
    mesh.updateMatrixWorld(true);
    this.water.footprints++;
    return true;
  }

  /**
   * TRAVERSAL SEAM (web research 86 section 5.4): `play`, handing back the run -- whether it has finished, and a stop --
   * for an effect its caller keeps alive and replaces (`FUN_005b52b0`'s ripples: a new one only when the last ended).
   * The place is held, not copied: moving `place.position` moves the effect (the engine's tag-3 pointer).
   */
  spawn(name: string, place: EffectPlace): EffectHandle | null {
    return this.run(name, place);
  }

  /** `silent` (FC2/FN-6, ours; LATER 1041): in the run's context before its first update, so that update plays no sound. */
  private start(program: EffectProgram, place: EffectPlace, ambient = false, parent: EffectRun | null = null, silent = false): EffectRun {
    const round = this.inRound > 0 || (parent ? (parent.context as RunContext).round === true : false);
    const run = new EffectRun(program, this.host, { place, instance: null, ambient, ...(parent ? { parent } : {}), ...(round ? { round } : {}), ...(silent ? { silent } : {}) } satisfies RunContext);
    // R4P-255: `GetAvailable` -- a free instance of the animation, else a copy where its flags allow one, else nothing:
    // the refused start's run is handed back ended, never stepped (no command of it runs, nothing draws or sounds).
    // A map's ambient runs are its animations' own heads, started once with the map (Activate, D:L119328-119330): not
    // refused, but entered, so a later start finds the head busy while it runs (the review's F3).
    const limit = effectInstanceLimit(program.flags);
    if (limit !== null) {
      const key = program.name.toLowerCase();
      const chain = this.instances.get(key) ?? [];
      const free = chain.findIndex((r) => !this.busy(r));
      if (!ambient && free < 0 && chain.length >= limit) {
        this.refused[program.name] = (this.refused[program.name] ?? 0) + 1;
        run.stop();
        return run;
      }
      if (free < 0) chain.push(run); else chain[free] = run;
      this.instances.set(key, chain);
      this.fresh.add(run);
    }
    this.played[program.name] = (this.played[program.name] ?? 0) + 1;
    if (place.root) {                                              // PR 1103's review: what `stopUsingNode` walks
      this.rootedRuns = this.rootedRuns.filter((r) => !r.finished || this.particles.holds(r));
      this.rootedRuns.push(run);
    }
    const held = this.held.get(place);
    if (held) {                                                    // an endless run's calls: those done go
      if (held.length >= 16) held.splice(0, held.length, ...held.filter((r) => !r.finished || this.particles.holds(r)));
      held.push(run);
    }
    if (program.name.toLowerCase() === FALL_IN_WATER_ANIM) this.water.splashes++;
    if (this.runs.length >= MAX_EFFECT_RUNS_ADAPTATION) this.makeRoom();
    this.runs.push(run);
    run.update(0);
    return run;
  }

  /**
   * A round from `Fire` (research 89 §4, `FUN_005c5340`): the weapon's `FireAnimName` -- its `_zoom` variant in the aim
   * view -- with the weapon's node (the object itself: x along the barrel, y up, z to its right), the `firepoint`'s place
   * in it and the fire direction; then, where the round met the hull, `<HitAnimName>_<material>` (`FUN_003c8920`: the
   * map's `bullet_hit_metal_thick` ...) at the hit with the round's direction and the surface normal.
   */
  /** Whether this map can draw `kind`'s tracer: its zAnim is in the map's archives. False: the firearm keeps its one-frame line. */
  willDrawTracer(kind: TracerKind): boolean {
    return this.programs.has(TRACER_ANIM[kind].toLowerCase());
  }

  /** The dev instrument (`./source` `tracerHold`): leave a tracer at its end instead of retiring it. */
  holdTracers(on: boolean): void {
    this.tracerHold = on;
  }

  /**
   * `FUN_003d5030`: a tracer for the round from `from` to `to` -- the kind's zAnim on an object the flight carries
   * (research 89 §19). `range` the weapon's (`FireWeapon.range`), else the original's 300. False when the map holds no
   * zAnim for the kind, the pool is full (the original launches none), or the shot is under `TRACER_MIN_SHOT`.
   */
  launchTracer(from: readonly number[], to: readonly number[], kind: TracerKind, range?: number): boolean {
    const program = this.programs.get(TRACER_ANIM[kind].toLowerCase());
    if (!program || this.tracers.length >= TRACER_POOL) return false;
    const flight = launchTracer(from, to, this.random, range);
    if (!flight) return false;
    if (this.tracerHold) { const p = flight.pos; p[0] = flight.end[0]; p[1] = flight.end[1]; p[2] = flight.end[2]; }
    const pose = new Matrix4();
    this.aimTracer(pose, flight);
    const head = tracerHead(flight);
    const place: EffectPlace = { node: pose, position: [head[0], head[1], head[2]], velocity: [0, 0, 0] };
    const run = this.start(program, place);
    this.tracers.push({ kind, flight, place, pose, run });
    return true;
  }

  /** The run on a tracer's object outlives its program until the flight retires (`tracerHolds`). */
  private tracerHolds(run: EffectRun): boolean {
    return this.tracers.some((t) => t.run === run);
  }

  /**
   * The page's `dt` in whole game frames: each frame first frees the tracers that retired on the frame before
   * (`FUN_003d4ed0`, D:L327043), then steps the rest (`FUN_003d4bf0`) -- so a tracer is drawn at its end for one frame.
   */
  private stepTracers(dt: number): void {
    if (this.tracerHold) {
      for (const t of this.tracers) { t.flight.done = false; this.placeTracer(t); }
      return;
    }
    this.tracerTime += dt;
    const frames = Math.floor((this.tracerTime + 1e-9) / GAME_FRAME_DT);
    this.tracerTime = Math.max(0, this.tracerTime - frames * GAME_FRAME_DT);
    for (let k = 0; k < frames; k++) {
      for (const t of this.tracers.filter((x) => x.flight.done)) this.retireTracer(t);
      for (const t of this.tracers) stepTracer(t.flight, GAME_FRAME_DT);
    }
    for (const t of this.tracers) this.placeTracer(t);
  }

  /**
   * FIRE_WEAPON's pool round: the shared projectile step moves it and counts the fuse; the next frame emits
   * (FUN_003c9fb0 D:L320104-320129, FUN_003ca5a0 D:L320411-320420). Research 332 section 7.
   * Pure presentation: no player/scene damage and no network message. The room already owns those.
   */
  private stepScriptRounds(dt: number): void {
    if (this.scriptRounds.length === 0) { this.scriptTime = 0; return; }
    this.scriptTime += dt;
    while (this.scriptTime + 1e-9 >= GAME_FRAME_DT) {
      this.scriptTime = Math.max(0, this.scriptTime - GAME_FRAME_DT);
      const held: typeof this.scriptRounds = [];
      for (const r of this.scriptRounds) {
        const grid = this.grid();
        const cast = grid ? gridCast(grid, this.materialName(0)) : () => [];
        if (!r.ready) {
          // Zero muzzle speed still falls (FUN_003ca5a0 D:L320297-320379). The existing projectile step owns
          // gravity, collision and both timers; its events are presentation only, never applied as damage.
          r.ready = SCRIPT_ROUND_INITIAL_PHASE_READING(r.round, GAME_FRAME_DT, cast).some(e => e.kind === 'explode');
          if (r.ready || r.round.state !== 'removed') held.push(r);
          continue;
        }
        const { pos: position, record } = r.round;
        // FUN_003c8330 D:L319216-319246: highest column hit <= y + 0.5, within 10 below;
        // its material's animation when present, otherwise the weapon's default (both from ZWEAPON).
        const hit = grid ? worldColumn(cast, position).find(h => h.point[1] <= position[1] + 0.5) : undefined;
        const variant = hit && hit.point[1] > position[1] - 10 && record.materialAnim
          ? materialAnim(record.materialAnim, hit.material.name) : null;
        this.play(variant && this.has(variant) ? variant : record.explosionAnim, { position });
        // FUN_003c8330 D:L319186-319195: an item not on the list sets the camera's pending blast point, read by the
        // camera's shake by the distance (research 83, FUN_00550ef0) -- the page's (`setBlastPoint`).
        if (!CAMERA_BLAST_EXEMPT_ITEMS.includes(record.id)) this.blastPoint?.([position[0], position[1], position[2]]);
      }
      this.scriptRounds = held;
    }
  }

  private placeTracer(t: LiveTracer): void {
    const head = tracerHead(t.flight);
    const p = t.place.position ?? (t.place.position = [0, 0, 0]);
    p[0] = head[0]; p[1] = head[1]; p[2] = head[2];
    this.aimTracer(t.pose, t.flight);
  }

  /** The flight's place wins over the animation's own motion (`FUN_003157d0` each frame). */
  private poseTracers(): void {
    for (const t of this.tracers) {
      const inst = (t.run.context as RunContext).instance;
      if (inst) this.applyPose(inst.object, t.pose);
    }
  }

  /**
   * The slot freed (`FUN_003d4ed0`): the tracer leaves the pool; its zAnim is not stopped -- it runs out where the flight
   * left it, and the update drops its object when the run ends (`TRACER_RETIRED_ANIM_READING`).
   */
  private retireTracer(t: LiveTracer): void {
    const i = this.tracers.indexOf(t);
    if (i >= 0) this.tracers.splice(i, 1);
    // LATER 870: a run that ended while the flight held it has left the list (`sweepRuns`) with its node still in the
    // scene; the flight was its last hold. A run still listed is the sweep's, when it ends.
    const ctx = t.run.context as RunContext;
    if (t.run.finished && ctx.instance && !this.runs.includes(t.run)) { this.release(ctx.instance); ctx.instance = null; }
  }

  /** The object at the flight's place, turned along the shot and scaled (`TRACER_ORIENTATION_READING`, `TRACER_OBJECT_SCALE`). */
  private aimTracer(m: Matrix4, flight: TracerFlight): void {
    const at = flight.pos, e = flight.end;
    const x = new Vector3(e[0] - at[0], e[1] - at[1], e[2] - at[2]);
    if (x.lengthSq() < 1e-12) x.setFromMatrixColumn(m, 0);   // at its end: the frame's turn kept
    if (x.lengthSq() < 1e-12) x.set(1, 0, 0);
    x.normalize();
    const up = Math.abs(x.y) > 0.99 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const z = new Vector3().crossVectors(x, up).normalize();
    const y = new Vector3().crossVectors(z, x).normalize();
    const s = TRACER_OBJECT_SCALE;
    m.makeBasis(x.multiplyScalar(s), y.multiplyScalar(s), z.multiplyScalar(s));
    m.setPosition(at[0], at[1], at[2]);
  }

  private applyPose(object: Object3D, m: Matrix4): void {
    object.matrix.copy(m);
    object.matrixAutoUpdate = false;
    object.matrixWorldNeedsUpdate = true;
    object.visible = true;
  }

  onRound(e: FireEvent, weapon: { node: CallerNode; muzzle: Vec3 | null } | null, zoomed: boolean): void {
    if (e.type !== 'round') return;
    this.inRound++;
    try { this.playRound(e, weapon, zoomed); } finally { this.inRound--; }
  }

  private playRound(e: Extract<FireEvent, { type: 'round' }>, weapon: { node: CallerNode; muzzle: Vec3 | null } | null, zoomed: boolean): void {
    // LATER 366 (OT.R80): a round sent from the head because a wall stood before the muzzle keeps its tracer at the
    // muzzle (`tracerFrom`), the original's tracer origin (research 89 §4 and §19, `FUN_003d5030`). P12b: another's round
    // that struck a body runs its tracer to the round's end past it (`tracerTo`, the room's `shot.end`), not the body.
    if (e.tracer) this.launchTracer(e.tracerFrom ?? e.from, e.tracerTo ?? e.to, e.tracerKind ?? 'ally', e.weapon.range);
    const hitAnim = this.data?.hitAnims.find(([w]) => w === e.weapon.name)?.[1] ?? 'bullet_hit';
    const dir = unit([e.to[0] - e.from[0], e.to[1] - e.from[1], e.to[2] - e.from[2]]);
    const name = muzzleAnimation(e.weapon.fireAnim, zoomed);
    // The weapon's node itself (`FUN_005c5340` D:L479478: type 3 the node, type 5 the `firepoint`'s +0x30 translation,
    // type 6 the velocity), never a copy of its matrix: the flash is re-placed at it each tick it lives (research 149).
    if (name && weapon) this.play(name, { node: weapon.node, position: weapon.muzzle ?? [0, 0, 0], velocity: dir });
    if (e.hit && typeof e.material === 'number' && e.normal) {
      const anim = impactAnimation(hitAnim, this.materialName(e.material));
      if (anim) this.play(anim, { position: [...e.to], velocity: dir, normal: [...e.normal] });
    }
  }

  /** A polygon's material byte to its SOILS name, 0 taking the map's `DefaultMaterial` (`FUN_002dc1d0`). */
  materialName(byte: number): string | undefined {
    const d = this.data;
    if (!d) return undefined;
    return d.materials[byte === 0 ? d.defaultMaterial : byte];
  }

  /** Holds every effect where it is (the hook's, for a picture of a flash that lives three frames). */
  paused = false;

  /** Every run and particle still ticks; only particle drawing preparation may wait for the next displayed frame. */
  update(dt: number, camera: Camera | null, drawFrame = true): void {
    this.camera = camera;
    if (this.paused) dt = 0;
    this.stepScriptRounds(dt);
    this.stepTracers(dt);
    this.stepping = true;
    try {
      for (let i = 0; i < this.runs.length; i++) this.runs[i]!.update(dt);   // calls append runs, which start this tick
    } finally { this.stepping = false; }
    this.poseTracers();
    this.sweepRuns();
    this.fresh.clear();                                                     // R4P-255: the frame's update has run
    // PARTICLE-WIND (research 89 s25.4): the particles step in the wind as it stands, then the wind ticks once each
    // whole game frame -- L1248-PC2's trace: a particle's step reads the wind the frame before wrote. Handed only to a
    // step that moves them (C115-2): a redraw that moves nothing (paused, a held clock) keeps the wind their last step
    // read, which a streak's tail is rebuilt with (`tickBack`) -- the original saves a streak's place before its move
    // (r0004 `FUN_003458c0` D4:L246972-246976), so its tail is the last step's motion and no later wind moves it.
    if (dt > 0) this.particles.setWind(this.windRand ? this.wind.vector : STILL_AIR);
    this.particles.update(dt, camera, drawFrame);
    const frames = this.windFrames.advance(dt);
    if (this.windRand) for (let i = 0; i < frames; i++) tickWind(this.wind, GAME_FRAME_DT, this.windRand);
    this.lights.update(dt);
  }

  /** R4P-255: an instance is busy while its run runs, or while its particle sources drain (`EFFECT_PARTICLE_DRAIN_READING`). */
  private busy(run: EffectRun): boolean {
    return this.fresh.has(run) || !run.finished || this.particles.holds(run);
  }

  /** The runs that ended leave the list, and their objects the scene. */
  private sweepRuns(): void {
    const alive: EffectRun[] = [];
    for (const run of this.runs) {
      if (!run.finished) { alive.push(run); continue; }
      const ctx = run.context as RunContext;
      // A tracer that draws the run's own model keeps it until the flight retires (`tracerHolds`).
      if (ctx.instance && !this.tracerHolds(run)) this.release(ctx.instance);
    }
    this.runs = alive;
  }

  /** Whether the run is a map's ambient effect or one it called (never retired by the cap). */
  private ambientRooted(run: EffectRun): boolean {
    for (let r: EffectRun | undefined = run; r; r = (r.context as RunContext).parent) if ((r.context as RunContext).ambient) return true;
    return false;
  }

  /**
   * MAX_EFFECT_RUNS_ADAPTATION (a browser adaptation): room for one more run -- the live ones over the cap retired,
   * silently: the rounds' runs first, oldest first (a second or two each), and only when none is left the other runs,
   * oldest first (the review's F1: a smoke grenade's long screen, likely the oldest run, is not the first to go). Never a
   * map's ambient run or one it called, nor a travelling tracer's (its pool is the original's `TRACER_POOL`). Mid-step
   * they leave the list at the frame's sweep; else at once.
   */
  private makeRoom(): void {
    if (!this.stepping) this.sweepRuns();
    let live = 0;
    for (const run of this.runs) if (!run.finished) live++;
    let left = live - MAX_EFFECT_RUNS_ADAPTATION + 1;
    if (left <= 0) return;
    this.hush++;
    try {
      for (const rounds of [true, false]) {
        for (const run of this.runs) {
          if (left <= 0) break;
          if (run.finished || ((run.context as RunContext).round === true) !== rounds) continue;
          if (this.ambientRooted(run) || this.tracerHolds(run)) continue;
          run.stop();
          this.fresh.delete(run);
          left--;
        }
      }
    } finally { this.hush--; }
    if (!this.stepping) this.sweepRuns();
  }

  /**
   * A browser adaptation (MAX_EFFECT_RUNS_ADAPTATION's report): every round's run -- its muzzle, casing, impact and
   * tracer, and what they called -- let go at once, silently, with the tracers' flights. A hidden tab's return calls it
   * (`./matchFirearm`): a round's effects outlive it by a second or two, so nothing seen is lost, and none of a frozen
   * backlog steps or sounds. The map's ambient effects, the grenades' and the scripts' runs stay.
   */
  retireRounds(): void {
    for (const t of [...this.tracers]) this.retireTracer(t);
    this.tracerTime = 0;
    this.hush++;
    try {
      for (const run of this.runs) if ((run.context as RunContext).round && !run.finished) run.stop();
    } finally { this.hush--; }
    if (!this.stepping) this.sweepRuns();
  }

  /**
   * ROUND_END_EFFECTS_READING (research 283 §9): a round's end -- every run stopped, silently, but the map's ambient ones
   * and what they called; the tracers' flights and the script rounds' copies gone; every live particle gone. The
   * original's online round end (`FUN_002a9b30`: the host D:L150668, a page on game state 4 D:L150626) runs
   * `FUN_002aa910`, which stops every animation of the `common` and `mission` zAnim sets and frees their sources
   * (D:L151211-151218, `FUN_0026c2e0` D:L116144-116180 -> `FUN_0026fe90`) and ages every live particle past its life
   * (D:L151219, `FUN_00326fb0`). The page runs it at the next `roundStart` (`./matchThrow`), as it clears the decal
   * pools. Kept: the map's ambient runs (whether the original's ambient animations stop there and start again is unread:
   * the reading), the footprints (the decals' clear, `clearFootprints`) and the lights' pool.
   */
  clearRound(): void {
    for (const t of [...this.tracers]) this.retireTracer(t);
    this.tracerTime = 0;
    this.scriptRounds = [];
    this.scriptTime = 0;
    this.hush++;
    try {
      for (const run of this.runs) if (!run.finished && !this.ambientRooted(run)) run.stop();
    } finally { this.hush--; }
    if (!this.stepping) this.sweepRuns();
    this.particles.expire();
  }

  /** Everything playing stops (a new map). */
  reset(): void {
    this.wind = createWorldWind();                 // PARTICLE-WIND: a new map's world makes its wind afresh
    this.windFrames.reset();
    for (const t of [...this.tracers]) this.retireTracer(t);
    this.tracerTime = 0;
    this.scriptRounds = [];
    this.scriptTime = 0;
    for (const run of this.runs) {
      run.stop();
      const ctx = run.context as RunContext;
      if (ctx.instance) this.release(ctx.instance);
    }
    this.runs = [];
    this.rootedRuns = [];
    this.ambientRuns = [];
    this.instances.clear();
    this.fresh.clear();
    this.refused = {};
    this.valves.clear();
    this.particles.clear();
    this.lights.clear();
    this.clearFootprints();
    this.lastShell = null;
    this.cameraInside = false;
    this.playerInside = false;
  }

  /**
   * The footprints go (they are the temporary decal pool's, with the marks): a round's end (CMPExitState
   * `FUN_00223970` L76084 -> `FUN_0031c880` -> `FUN_003bf050(0x4b5030)` L219059) and a new map (`reset`).
   */
  clearFootprints(): void {
    for (const m of this.footprints) { this.object.remove(m); m.geometry.dispose(); }
    this.footprints.length = 0;
    this.nextFootprint = 0;
  }

  stats(): EffectStats {
    return {
      loaded: this.data !== null, programs: this.programs.size, models: [...this.models.keys()], textures: this.textures.size,
      missing: this.data?.missing.slice(0, 16) ?? [],
      runs: this.runs.length, played: { ...this.played }, refused: { ...this.refused }, shells: this.shellsLive(), particles: this.particles.count(),
      sources: this.particles.activeSources(), emitted: this.particles.emitted,
      lastShell: this.lastShell, bounces: this.bounces, unstartedSequences: this.unstartedSequences, sounds: this.sounds.slice(-16), lights: this.lights.stats(),
      ambient: this.ambientRuns.filter((r) => !r.finished).map((r) => r.program.name),
      water: { ...this.water, ripples: this.runs.filter((r) => !r.finished && RIPPLE_NAMES.has(r.program.name.toLowerCase())).map((r) => r.program.name).join(',') },
      shown: [
        ...this.runs.map((r) => (r.context as RunContext).instance).filter((i): i is Instance => !!i && i.model !== '' && i.object.visible).map((i) => i.model),
      ],
      flashAt: this.flashAt(),
      tracers: this.tracers.map((t) => ({ kind: t.kind, head: tracerHead(t.flight), speed: t.flight.speed })),
    };
  }

  /** The drawn muzzle flash's place in the world (a `muzzle_flash_*` instance's origin), or null. */
  private flashAt(): Vec3 | null {
    for (const run of this.runs) {
      const inst = (run.context as RunContext).instance;
      if (!inst || !inst.object.visible || !inst.model.startsWith('muzzle_flash')) continue;
      const p = inst.object.getWorldPosition(new Vector3());
      return [p.x, p.y, p.z];
    }
    return null;
  }

  private shellsLive(): number {
    let n = 0;
    for (const run of this.runs) {
      const inst = (run.context as RunContext).instance;
      if (inst && inst.model.startsWith('bullet_shell') && inst.object.visible) n++;
    }
    return n;
  }

  /**
   * The run's own node (`NODE_ROOT`, anim+0x3c): a copy of its root model (`create_instance`: a casing a round), or,
   * for an animation rooted at no model (`FRAG_sparks` moves its bare root and hangs its sparks on it), an empty node.
   * Made on first use.
   */
  private instanceOf(run: EffectRun): Instance | null {
    const ctx = run.context as RunContext;
    if (ctx.instance) return ctx.instance;
    const name = run.program.nodes[run.program.root] ?? '';
    const model = run.program.root > 0 ? this.models.get(name) : undefined;
    const pooled = model ? this.spare.get(name)?.pop() : undefined;   // LATER 870: a finished run's copy, put back
    if (pooled) {
      this.object.add(pooled.object);
      ctx.instance = pooled;
      return pooled;
    }
    const object = model ? model.clone(true) : new Group();
    if (!model) object.name = run.program.name;      // a bare node carries its animation's name (the tests find it so)
    object.visible = false;
    this.object.add(object);
    ctx.instance = { object, model: model ? name : '', ...(model ? { rest: restOf(object) } : {}) };
    return ctx.instance;
  }

  /**
   * A run's copy leaves the scene (EFFECT_INSTANCE_POOL_ADAPTATION): back to its model's pool as the model left it, or,
   * past the pool's room, disposed -- its objects, which frees their render objects, never the shared material or
   * geometry. A bare node (no model) is an empty group: nothing drawn, nothing held.
   */
  private release(inst: Instance): void {
    this.object.remove(inst.object);
    if (!inst.rest || !this.models.has(inst.model)) return;
    let pool = this.spare.get(inst.model);
    if (!pool) this.spare.set(inst.model, (pool = []));
    if (pool.length >= EFFECT_INSTANCE_POOL_ADAPTATION) {
      inst.object.traverse((o) => o.dispose());
      return;
    }
    for (const r of inst.rest) {
      r.node.position.copy(r.position);
      r.node.quaternion.copy(r.quaternion);
      r.node.scale.copy(r.scale);
      r.node.visible = r.visible;
      r.node.matrixAutoUpdate = r.matrixAutoUpdate;
      r.node.matrix.copy(r.matrix);
      r.node.matrixWorldNeedsUpdate = true;
    }
    pool.push(inst);
  }

  /** A node of a run: its instance's root (`NODE_ROOT`, or the root's own name), a named sub-node of it, or null. */
  private nodeOf(run: EffectRun, node: number): Object3D | null {
    const inst = this.instanceOf(run);
    if (!inst) return null;
    if (node === NODE_ROOT) return inst.object;
    const name = run.program.nodes[node];
    if (!name) return null;
    return inst.model === name ? inst.object : inst.object.getObjectByName(name) ?? null;
  }

  /**
   * The caller's node for a run (`NODE_CALLER`) as a world matrix now, or null: an `Object3D`'s world matrix is brought
   * up to date and read on every call -- the engine resolves the context's node pointer afresh on each tick that uses
   * it (`FUN_0026f4e0` 0xfa -> `FUN_00272390`, D:L118164-118168), so a flash held at the caller rides the moving gun.
   */
  private callerMatrix(run: EffectRun): Matrix4 | null {
    const n = (run.context as RunContext).place.node;
    if (!n) return null;
    if (!(n as Object3D).isObject3D) return n as Matrix4;
    const o = n as Object3D;
    o.updateWorldMatrix(true, false);
    return o.matrixWorld;
  }

  /**
   * A command's node under the run's root (`EffectPlace.root`, the engine's type 2): the root itself for the program's
   * root slot, and for the instance byte while the run has no instance of its own (`FUN_0026f4e0` D:L118170-118179);
   * else the node of that name under the root (D:L118191-118197), kept by name as the engine keeps the pointer in its
   * node table. Where the root holds none of that name the world is looked in only when the original would
   * (D:L118199-118203): the reference's search mode is not 1 (`SearchedProgram.nodeSearch`), or the program has no root
   * reference -- else null, no node at all. Undefined: no root, or the world next.
   * [reading, pending review: a reference with a parent byte is looked for under the whole root, where the original
   * looks under that parent's node (D:L118220-118227), and a reference whose bit 22 is set and bit 30 clear is looked
   * for at all (the original looks for none, D:L118188-118190); neither drawn program carries either; and a program whose
   * root byte is 0 is looked for under the root given, where the original stores no type-2 node then (`FUN_00270460`
   * D:L118700-118701) and looks in the world -- both drawn programs' root byte is 1 (research 91 s23.2)]
   */
  private rootedNode(run: EffectRun, node: number, name: string | undefined): Object3D | null | undefined {
    const context = run.context as RunContext, root = context.place.root;
    if (!root) return undefined;
    if (node === NODE_ROOT) return context.instance ? undefined : root;
    if (node === run.program.root) return root;
    if (!name) return undefined;
    let known = this.rootNodes.get(root);
    if (!known) this.rootNodes.set(root, known = new Map());
    let found = known.get(name);
    if (!found) { found = root.getObjectByName(name); if (found) known.set(name, found); }
    if (found) return found;
    return run.program.root !== 0 && (run.program as SearchedProgram).nodeSearch?.[node] === 1 ? null : undefined;
  }
  /** `rootedNode`'s names found, by root: a body's bones are made once (`./bodyView` `buildBody`); forgotten as it goes. */
  private readonly rootNodes = new WeakMap<Object3D, Map<string, Object3D>>();

  /** A command's node as a world matrix: the caller's, one under the run's root, the run's instance's, a named one, or null. */
  private nodeMatrix(run: EffectRun, node: number): Matrix4 | null {
    if (node === NODE_CALLER) return this.callerMatrix(run);
    if (node === 0) return null;
    const rooted = this.rootedNode(run, node, node === NODE_ROOT ? undefined : run.program.nodes[node]);
    if (rooted === null) return null;                             // search 1: under the root only (D:L118199-118203)
    if (rooted) { rooted.updateWorldMatrix(true, false); return rooted.matrixWorld; }
    // A node the map's scene holds (a mission's flame at `r_tower_flames`), and the camera (the snow and the rain
    // fall about it): the engine's node search finds them in the world (`_zanim_node_ref`'s search scope).
    const name = node === NODE_ROOT ? run.program.nodes[run.program.root] : run.program.nodes[node];
    if (name === 'camera' && this.camera) { this.camera.updateMatrixWorld(); return this.camera.matrixWorld; }
    const scene = name && !this.models.has(name) ? this.sceneNodes.get(name) : undefined;
    if (scene) return scene;
    const o = this.nodeOf(run, node);
    if (!o) return null;
    o.updateWorldMatrix(true, false);
    return o.matrixWorld;
  }

  /** Where a run is, for its sounds: the caller's origin, else the context's position. */
  private runPosition(run: EffectRun): Vec3 {
    const m = this.callerMatrix(run);
    if (m) return [m.elements[12]!, m.elements[13]!, m.elements[14]!];
    return (run.context as RunContext).place.position ?? [0, 0, 0];
  }

  /**
   * One `RANGE_TEST` point (`FUN_0025de90` D:L107850-107908): the origin, plus the context's position when `context`
   * (`FUN_00272720(ctx, 5)`), carried to the world through `node`'s matrix when it names one the page holds
   * (`FUN_00310980`: the point in the node's frame) -- a node the page does not hold (`camera_shake`'s `player`) leaves
   * the point as it is, as the original does with a null node (D:L107880, D:L107906). The fixed offsets the flags 0x02
   * and 0x10 add (+0x0c, +0x18) are set by no retail program (research 238 §8) and are not decoded.
   */
  private rangePoint(run: EffectRun, context: number, node: number | null): Vector3 {
    const p = new Vector3();
    const at = (run.context as RunContext).place.position;
    if (context && at) p.set(at[0], at[1], at[2]);
    const m = node === null ? null : this.nodeMatrix(run, node);
    return m ? p.applyMatrix4(m) : p;
  }

  private world(): MotionWorld | null {
    const grid = this.grid();
    return grid ? motionWorldOf(grid, this.data?.defaultMaterial ?? 0) : null;
  }

  private readonly host: EffectHost = {
    random: () => this.random(),
    test: (c: EffectCondition, run: EffectRun): boolean => {
      if (c.kind === 'valve') return valveTest(this.valves.get(c.valve) ?? 0, c.operation, c.operand);
      if (c.kind === 'range') {
        // `RANGE_TEST` (`FUN_0025de90` D:L107850-107942; research 238 §8): two points the flags pick -- the first the
        // context's position (0x04) carried through the node at +8 (0x01), the second the context's position (0x20)
        // through the node at +9 (0x08) -- compared by `rangeTestHolds`. `shell_eject`'s 0x109 is the camera against
        // the caller; `bullet_hit_person`'s 0x61 the camera against the hit. Before the camera is known nothing holds.
        if (!this.camera) return false;
        const a = this.rangePoint(run, c.flags & 0x04, c.flags & 0x01 ? c.node : null);
        const b = this.rangePoint(run, c.flags & 0x20, c.flags & 0x08 ? c.other : null);
        return rangeTestHolds(c.flags, a.distanceToSquared(b), c.rangeSquared);
      }
      // INV-RAIN F3: set 0's CAMERA_INDOORS (66) and PLAYER_INDOORS (72) from the floor's `m_inside` (`indoors`).
      const who = indoorsOperand(c);
      if (who) return this.indoors(who);
      return false;
    },
    begin: (op: EffectOp, run: EffectRun): OpTick | void => this.begin(op, run),
    answersIndoors: true,   // INV-RAIN F3: `test` answers set 0's 66 and 72 (`indoors`); other hosts fold them as unread
  };

  /**
   * FORGE_SCRIPT_BLAST_ADAPTATION: a Forge script's `FIRE_WEAPON` handed on by the world runner (`../worldState`
   * `WorldHooks.scriptRound`), its round launched at `at` as `begin`'s is at a node -- the record's look (MPBOMB's
   * `satchel`), its damage none here (the room's). False when the record is not in (`EffectData.scriptWeapons`).
   */
  scriptRound(op: Extract<EffectOp, { op: 'fireWeapon' }>, at: readonly [number, number, number]): boolean {
    const record = this.data?.scriptWeapons?.find(w => w.name === op.weapon && w.ammo === op.ammo);
    if (!record || record.muzzleVelocity !== 0 || record.model !== 'NONE') return false;
    const fuse = op.f1 === -1 ? record.fuse : op.f1;
    if (!Number.isFinite(fuse) || fuse < 0) return false;
    const round = launchGrenade([at[0], at[1], at[2]], [0, 0, 0], record);
    round.fuse = fuse;
    round.removal = op.f2 === -1 ? record.removal : op.f2;
    this.scriptRounds.push({ round, ready: false });
    return true;
  }

  private begin(op: EffectOp, run: EffectRun): OpTick | void {
    const ctx = run.context as RunContext;
    switch (op.op) {
      case 'wind':
        // PARTICLE-WIND (research 89 s25.3): `WIND` (75) sets the world's goals, ranges and rates; done at once.
        applyWindCommand(this.wind, op.wind);
        return;
      case 'fireWeapon': {
        const record = this.data?.scriptWeapons?.find(w => w.name === op.weapon && w.ammo === op.ammo);
        if (!record || record.muzzleVelocity !== 0 || record.model !== 'NONE') return;
        const node = this.nodeMatrix(run, op.node);
        if (op.node !== 0 && !node) return;
        const position = new Vector3(...(op.offset ?? [0, 0, 0]));
        if (op.atContext && ctx.place.position) position.add(new Vector3(...ctx.place.position));
        if (node) position.applyMatrix4(node);
        const fuse = op.f1 === -1 ? record.fuse : op.f1;
        if (!Number.isFinite(fuse) || fuse < 0) return;
        const round = launchGrenade([position.x, position.y, position.z], [0, 0, 0], record);
        round.fuse = fuse;
        round.removal = op.f2 === -1 ? record.removal : op.f2;
        this.scriptRounds.push({ round, ready: false });
        return;
      }
      case 'call': {
        const program = this.programs.get(op.anim.toLowerCase());
        if (program) this.start(program, ctx.place, false, run);   // PAR-45: the caller recorded, for its handle's stop
        return;
      }
      case 'valve': {
        this.valves.set(op.valve, valveApply(this.valves.get(op.valve) ?? 0, op.operation, op.operand));
        return;
      }
      case 'active': {
        const node = this.nodeOf(run, op.node);
        if (node) node.visible = op.on;
        return;
      }
      case 'translate': {
        const node = this.nodeOf(run, op.node);
        if (!node) return;
        // `FUN_00263890`: the offset (flag 1), or the node's own place plus it (flag 4), plus the context's position
        // (flag 2); through the reference node's matrix when there is one (the muzzle: the `firepoint`'s place in the
        // weapon), else as it is (a hit: the world point).
        const ref = op.ref === 0 ? null : this.nodeMatrix(run, op.ref);
        const v = new Vector3();
        let set = false;
        if (op.flags & 4) { v.copy(node.position).add(new Vector3(...op.xyz)); set = true; } else if (op.flags & 1) { v.set(...op.xyz); set = true; }
        if ((op.flags & 2) && ctx.place.position) { v.add(new Vector3(...ctx.place.position)); set = true; }
        if (ref) node.position.copy(v.applyMatrix4(ref));
        else if (set) node.position.copy(v);
        return;
      }
      case 'rotate': {
        const node = this.nodeOf(run, op.node);
        if (!node) return;
        // `FUN_00263730`: the reference node's world rotation (unless flag 4), then the euler angles set (1) or added (2).
        const ref = op.ref === 0 ? null : this.nodeMatrix(run, op.ref);
        if (ref && (op.flags & 4) === 0) node.quaternion.setFromRotationMatrix(new Matrix4().extractRotation(ref));
        const e = new Quaternion().setFromEuler(new Euler(op.xyz[0], op.xyz[1], op.xyz[2], 'YXZ'));
        if (op.flags & 1) node.quaternion.copy(e);
        if (op.flags & 2) node.quaternion.multiply(e);
        return;
      }
      case 'fromTo': {
        const node = this.nodeOf(run, op.node);
        if (!node) return;
        let t = 0;
        const apply = (): void => {
          const k = op.seconds > 0 ? Math.min(1, t / op.seconds) : 1;
          node.scale.set(op.from[0] + (op.to[0] - op.from[0]) * k, op.from[1] + (op.to[1] - op.from[1]) * k, op.from[2] + (op.to[2] - op.from[2]) * k);
        };
        apply();
        return (dt) => { t += dt; apply(); return t >= op.seconds; };
      }
      case 'motion': return this.motion(op.motion, run);
      case 'particles': {
        const node = this.nodeMatrix(run, op.source.node);
        // Flag A 0x10: the source follows its node while it lives (`FUN_00329b40` reads the node's matrix each tick).
        const follow = op.source.follow ? () => this.nodeMatrix(run, op.source.node) : null;
        // LATER 1190 (a browser adaptation): a source held about the camera (the rain, the snow) is widened for a wide view.
        const n = op.source.node, name = n === NODE_ROOT ? run.program.nodes[run.program.root] : run.program.nodes[n];
        // The name alone: the ambient runs start in `setData`, before a frame hands the effects a camera (review F1); the
        // follow closure finds the camera each tick.
        const aboutCamera = !!follow && name === 'camera';
        this.particles.emit(op.source, node, ctx.place, run.program.name, () => !run.finished, run, follow, aboutCamera);
        return;
      }
      case 'light': {
        // Where it is, computed by the tick every frame (`FUN_00264cb0` D:L111995-112031): the context's point (flag 0x8,
        // the `firepoint` in the weapon's frame), plus its offset (0x4), carried through its node's matrix as it is now
        // (0x2: the caller's, `FUN_00310980`) -- `light_at_muzzle` (0x4ea) lights the moving muzzle, `zoom_flash_fire`
        // (0x4e2) the weapon node's origin. With none of the three, the run's place.
        const l = op.light;
        const where = (): Vec3 => {
          const v = new Vector3();
          let placed = false;
          if (l.atContext && ctx.place.position) { v.set(...ctx.place.position); placed = true; }
          if (l.offset[0] !== 0 || l.offset[1] !== 0 || l.offset[2] !== 0) { v.add(new Vector3(...l.offset)); placed = true; }
          const m = l.node !== null ? this.nodeMatrix(run, l.node) : null;
          if (m) { v.applyMatrix4(m); placed = true; }
          return placed ? [v.x, v.y, v.z] : this.runPosition(run);
        };
        this.lights.begin(l, where(), () => !run.finished, where);
        // The command runs its length (+0x3c) before its sequence goes on [reading: the tick keys the ranges by the
        // command's own time]; the light itself lasts until the animation ends.
        let t = 0;
        return l.duration > 0 ? (dt) => (t += dt) >= l.duration : undefined;
      }
      case 'pauseAnimation': {
        const name = op.anim.toLowerCase();
        for (const r of this.runs) if (r !== run && r.program.name.toLowerCase() === name) r.paused = true;
        return;
      }
      case 'stopAnimation': {
        const name = op.anim.toLowerCase();
        for (const r of this.runs) if (r !== run && r.program.name.toLowerCase() === name) r.stop();
        return;
      }
      case 'sound': {
        // A retune starts no voice (FUN_002659c0 112365-112390); a priority-slot play (0x400 / 0x800) the game sounds
        // unplaced in FUN_00348dc0's one-voice slot (245376-245420), which the viewer drops (SOUND_PRIORITY_SLOT_READING).
        if (op.newPlay === false) return;
        for (let r: EffectRun | undefined = run; r; r = (r.context as RunContext).parent) if ((r.context as RunContext).silent) return;
        if (ctx.ambient && op.sound.startsWith('~')) return;
        const at = op.node > 0 ? this.nodeMatrix(run, op.node) : null;
        // The command's own volume (flag 0x10's f32 at +8, else 1.0: `FUN_002659c0` 112363-112461), as the zAnim path.
        this.playSound(op.sound, at ? [at.elements[12]!, at.elements[13]!, at.elements[14]!] : this.runPosition(run), op.volume);
        return;
      }
      default: return;
    }
  }

  private playSound(raw: string, at: Vec3, volume: number): void {
    if (this.hush > 0) return;                       // MAX_EFFECT_RUNS_ADAPTATION: a retired run's cleanup is silent
    const name = fixSoundName(raw);   // the one name table (`@s2u/sound`)
    this.sounds.push(name);
    if (this.sounds.length > 64) this.sounds.splice(0, this.sounds.length - 64);
    this.sound(name, at, volume);
  }

  /** `OBJECT_MOTION` on a run's node: the launch now, the flight in its tick. */
  private motion(m: ObjectMotion, run: EffectRun): OpTick | void {
    const node = this.nodeOf(run, m.node);
    if (!node) return;
    const frame = m.frame === 0 ? null : this.nodeMatrix(run, m.frame);
    const inst = (run.context as RunContext).instance;
    const height = inst ? this.modelHeights.get(inst.model) ?? heightOf(inst.object) : 0.14;
    const place = (run.context as RunContext).place;
    const state: MotionState = launchMotion(m, node.position.toArray() as Vec3, frame ? rowsOf(frame) : null, this.random, ZANIM_GRAVITY, height,
      place.velocity ?? [0, 0, 0], nodeEulerOf(node.quaternion));
    const isShell = inst?.model.startsWith('bullet_shell') ?? false;
    const world = this.world();
    const apply = (): void => {
      node.position.set(state.position[0], state.position[1], state.position[2]);
      const q = motionQuaternion(m, state);
      if (q) node.quaternion.copy(q);
      if (isShell) this.lastShell = { position: [...state.position], velocity: [...state.velocity] };
    };
    apply();
    return (dt: number): boolean => {
      const bounces = stepMotion(m, state, dt, world);
      for (const b of bounces) {
        this.bounces++;
        // `b.sequence` (the entry's, else +0x0a) is started by the original whether or not 0x20 is set (D4:L116747-116756);
        // the page does not start it yet: MOTION_BOUNCE_SEQUENCE_PLACEHOLDER (LATER 1952 batch 5).
        if (b.sequence !== null && MOTION_BOUNCE_SEQUENCE_PLACEHOLDER === 'not started') this.unstartedSequences++;
        if ((m.flags & 0x20) === 0) continue;
        const sound = b.entry?.sound ?? m.sound;
        const ref = b.entry?.refSpeed ?? m.refSpeed;
        if (sound) this.playSound(sound, b.point, ref > 0 ? Math.min(1, b.speed / ref) : 1);
      }
      apply();
      return state.done;
    };
  }
}

/**
 * 0x100's seed of command 21's euler: the node's rotation as YXZ angles (`FUN_00332c40` -> `FUN_003253c0`, D4:L227664,
 * three's YXZ inverse; LATER 1952 M9). The original reads the node's raw 3x3, the page its unit quaternion: on a scaled
 * node the two may differ (batch 4's review, finding 4; low).
 */
export function nodeEulerOf(q: Quaternion): Vec3 {
  const e = new Euler().setFromQuaternion(q, 'YXZ');
  return [e.x, e.y, e.z];
}

/**
 * The rotation command 21's tick writes to its node: only under roll or tumble (`FUN_00332d00` -> `FUN_00325760`,
 * D4:L116819, L116831, L227825-227857, three's YXZ); null for a plain flight, which keeps the node's rotation (LATER 1952 M9).
 * Its 0x100 spin is not turned on an effect run: EFFECT_RUN_SPIN_PLACEHOLDER.
 */
export function motionQuaternion(m: ObjectMotion, s: MotionState): Quaternion | null {
  if (!motionWritesRotation(m.flags)) return null;
  return new Quaternion().setFromEuler(new Euler(s.euler[0], s.euler[1], s.euler[2], 'YXZ'));
}

/**
 * LATER 1952 batch 4's review, finding 2 (pre-existing): command 21's 0x100 spin (D4:L116798-116812: the node's 3x3
 * times the step's turn, then w += accel*dt) is not run inside an effect run's flight (`Effects.motion`); the world's
 * runs turn it (`worldState` `spinBegin`, R364). Under 0x200 / 0x400 the original's euler write overwrites the spin each
 * tick, so the page agrees there; a spin alone on an effect run does not turn. No pinned motion carries 0x100
 * (effectsFrostfire.json). Settled by running the spin in `Effects.motion` as `spinBegin` does.
 */
export const EFFECT_RUN_SPIN_PLACEHOLDER = 'notTurned' as const;

/**
 * LATER 1952 batch 3's review B1 (research 89 s2, s16; research 101 DEBRIS-2A): a command 21 bounce event names a
 * sequence (its material entry's, else the command's +0x0a), which r0004 `FUN_00261ee0` starts with or without 0x20
 * (D4:L116747-116756); the page does not start it yet and counts it (`stats().unstartedSequences`). No pinned casing
 * names one (effectsFrostfire.json). Settled by batch 5, which starts it as the program's sequence by name.
 */
export const MOTION_BOUNCE_SEQUENCE_PLACEHOLDER = 'not started' as const;

/** A matrix's rotation rows, row-vector convention (`v * M`), scale kept: the frame node's 3x3 as it stands, scale and all: `FUN_00269d40` turns by the scaled world matrix and then normalises
 * (D4:L120877-120889; `launchMotion` normalises, LATER 1952 M2). */
function rowsOf(m: Matrix4): Vec3[] {
  const e = m.elements;
  return [[e[0]!, e[1]!, e[2]!], [e[4]!, e[5]!, e[6]!], [e[8]!, e[9]!, e[10]!]];
}

/** An object's height in its own frame (the casing's box: 0.14). */
function heightOf(object: Object3D): number {
  let min = Infinity, max = -Infinity;
  object.traverse((o) => {
    const p = (o as { geometry?: { attributes?: { position?: { array: ArrayLike<number> } } } }).geometry?.attributes?.position?.array;
    if (!p) return;
    for (let i = 1; i < p.length; i += 3) { min = Math.min(min, p[i]!); max = Math.max(max, p[i]!); }
  });
  return Number.isFinite(max - min) ? max - min : 0;
}


