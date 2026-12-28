import { heldSlotNames, SOUND_PLACES } from './heldSlots';
import {
  launchMotion, MOTION, motionWritesRotation, NODE_CALLER, NODE_ROOT, siBeginState, siScriptTick, SOUND_NEW_PLAY, SOUND_STOP, SOUND_STOP_ON_EXIT, stepMotion, type CollisionOwner, type EffectCondition, type EffectOp, type EffectProgram, type Grid,
  type ObjectMotion, type ParticleSource, type SiPose, type SiQuat, type SiScript, type SiSubRun,
} from '@s2u/scene';
import { groundPolygons, type GroundData } from './mover';
import { AUTOSTART_INITIAL_READING, mapRootName, under, type MapMeta } from './mapMeta';
import { NodePathSet } from './nodePathIndex';
import { TICK_HZ, type EnvWire, type ScenePresentationWire } from './net/protocol';
import { EffectRun, isForgeScriptProgram, opacityTick, type EffectHost } from './effectRunner';
import { valveApply, valveTest } from './doors';
import { apply4 } from './doorMath';
import { boundedPresentation } from './sceneProjectile';
import { placeRefs, SceneHealth, SKIP_EFFECTS_VALVE, type SceneMeta, type SceneProgram, type SceneRunContext } from './sceneHealth';
import { NodeFrame, profileStrokeTick, runsProfileStroke, runsScroll, scrollTick, type Vec3 } from './sceneScroll';
import { CAMERA_EFFECTS_NODE, CameraEffects, eulerQuat, normalize as normalizeQuat, publishCameraEffects, quatMul } from './cameraEffects';
import { fromToHold, isGateLeverProgram, leverHold } from './gates';
import { CRANE_SWING_NODE_READING } from './cranes';
import { mul16, setRotation, siPoseDelta } from './siScriptPose';
import { boxHeight, eulerYXZ, motionWorldOf, quatYXZ } from './motionWorld';

/**
 * The world's mutable state (MAP-02; socomlegacy/docs/research/209-the-mutable-world.md s8-s10): one per room and one per
 * page, never shared -- which placed nodes are active, the action valves, the actions used this round -- applied to the
 * collision (each owner's `m_active`, `CollisionOwner.flags` bit 0, the bit `modelGate` reads) and, through the hooks,
 * to the drawing (`WorldView.setNodeActive`). Headless: the page and the match server run this same code (`./sim`).
 *
 * **What the game does** (research 171 s4, 173 s4, 174 s3; research 209 s4):
 *
 * - At initialisation every zAnim node reference with bit 31 makes its node inactive, and then a reference with bit 28
 *   saves the node's active state (`FUN_0026b5e0` D:L115740-115750): `applyInitial`, from `MapMeta.initial`.
 *   Crossroads' `healthy` and `destroyed` both carry an active scene flag before this (171 s4): the raw node flag alone
 *   is wrong, which is why the state starts from the references and not from the flags.
 * - A node's activity reaches its subtree: the engine's walks skip an inactive node and what hangs under it (the
 *   grid's ordered traversal, `grid_main.cpp:303`; the probe's model gate and its recursion into `+0x70`, research 23
 *   s1.1). Crossroads' rubble is 8 polygons at `/destroyed` and 162 at `/destroyed/dia` (171 s3): turning `destroyed`
 *   on must reach `dia`. Here each node keeps its own flag, and a node is active when it and every ancestor are
 *   (`isActive`): turning a parent on leaves a child that was turned off on its own off, as the engine's flags do.
 * - At the round's reset `FUN_002ac0e0` (D:L151976-151991) restores what the references saved (`FUN_0026b430`
 *   D:L115690-115721, `FUN_0026c4f0`) and calls `FUN_002b5510` (D:L157445-157456): the action valves to 0, the running
 *   animations stopped, the use bookkeeping cleared -- `reset`.
 *
 * **Port rules** (no original; research 209 s9): the revision (`Grid.revision`, one more at every change) is what
 * the readers that cache the grid compare against; an instance's id is its `flattenScene` index (ruling PF.R15,
 * `MapMeta.instances`), a library model's node's past `MapMeta.libraryFrom` (LATER 1805: the joined graph's parts
 * appended, so a program, the reset and the wire reach them by path as an own node); a node's own flag is kept by its path, so the few paths that repeat (research 209 s5) switch
 * together.
 */

/** One placed node's state, for MAP-03's wire: its own flag now and after `applyInitial`. */
export interface InstanceState { id: number; path: string; active: boolean; initial: boolean /* after applyInitial */ }

/**
 * What the page lends the world: a subtree drawn or hidden, and every change's revision; and (MAP-06) a scene program's
 * effects -- a sound, a particle source, a debris source -- at a placed node (null: none placed). The room lends none.
 */
export interface WorldHooks {
  /** Every placement at or under `path` (`under`) is to be drawn (`on`) or hidden. */
  visible?(path: string, on: boolean): void;
  /** The world changed: its revision now. */
  changed?(revision: number): void;
  /**
   * A program's `SOUND` (a new play only: `newPlay`) at the command's volume: `path` the node it names (the run's root
   * when it names none), `at` where it plays (`SCENE_SOUND_PLACE_READING`; null: without a place).
   */
  sound?(name: string, path: string | null, volume: number, at: [number, number, number] | null): void;
  /**
   * LATER 2025 (2): a program's held voice, one per run and sound name (`FUN_0026e7c0`'s slot; `heldSlotNames`): `start` a
   * new play at `at` (null: unplaced) at the command's volume, the slot's voice before it stopped first by a `stop`;
   * `place` the voice moved to `at`; `stop` it ended at once. `key` names the slot (the run and the name).
   */
  soundSlot?(key: string, verb: 'start' | 'place' | 'stop', name: string, at: [number, number, number] | null, volume: number): void;
  /** A program's `PARTICLE_SOURCE`, at its root. */
  particles?(source: ParticleSource, path: string | null): void;
  /**
   * A program's `DESTRUCTION_SOURCE`, at its node: the node alone (`GLASS_FRAGMENTS_PLACEHOLDER` -- the command's payload
   * is decoded, `op.debris`, research 210 s6.1, but no fragment is thrown from it yet).
   */
  destruction?(path: string | null): void;
  /**
   * XR-04: a program's `CALL_ANIMATION` of an animation the map's set lacks -- the common set's (`CZANIM`) effects,
   * Crossroads' `fire_explode_med` and `dust_explode_long` -- at the calling program's root (`COMMON_EFFECT_CALL_READING`);
   * a presentation run's only (ruling PF.R26). `at` (the rendered round's finding 1): the call's place, when the command
   * carries one (flag 8: its node's world origin, `CALL_PLACE_POSITION_READING`) -- where the effect stands then.
   */
  call?(name: string, path: string | null, at?: readonly [number, number, number]): void;
  /**
   * A Forge switch's script's `MESSAGE` (`EffectOp.forge`, `../forge/placedAccess` `scriptPrograms`; the owner,
   * 2026-11-08; a browser adaptation): the message window's post. A disc program's MESSAGE is not posted -- a raw-text one
   * has the same shape and only the marker tells them apart; a located one (`locId`) has its table unread here. A joiner's
   * replay (`silent`) posts none.
   */
  message?(text: string, colour?: number): void;
  /**
   * FORGE_SCRIPT_BLAST_ADAPTATION: a Forge script's `FIRE_WEAPON` (`EffectOp.forge`; a disc program's round is not handed
   * on, BRIDGE_FIRE_WEAPON_READING) at its node's place. `scriptRound` is its drawing (a page's run, never a joiner's
   * replay); `blast` its damage (a run that is no presentation: the room's world, PF.R26).
   */
  scriptRound?(op: Extract<EffectOp, { op: 'fireWeapon' }>, path: string | null): void;
  blast?(op: Extract<EffectOp, { op: 'fireWeapon' }>, path: string | null): void;
  /**
   * PB-9b (research 284 s3): a program's `OBJECT_OPACITY_FROM_TO` on a placed node -- its opacity now (`WorldView.setNodeOpacity`);
   * the bases' pulse outlines. Drawing only: the room lends none.
   */
  opacity?(path: string, opacity: number): void;
  /**
   * LATER 782 (`SCROLL_MOTION_PLACEHOLDER`): a program's `SCROLL_MOTION` on a placed node -- the texture offset now of
   * every visual at or under `path`, in texture repeats (`WorldView.setNodeUvOffset`): Fish Hook's washes and water.
   * Drawing only: the room lends none.
   */
  scroll?(path: string, u: number, v: number): void;
  /**
   * Research 386 §3.2 (LATER 63): a program's `FIRE_WEAPON` (`FUN_0025ccb0` D:L107153-107326) -- the round started at the
   * command's node (`path`; null for none, D:L107229-107244), its fuse and second timer the command's floats
   * (D:L107312-107316) -- on the room's run only (a page's run of a death the room decided is presentation, PF.R26): the
   * room fires it (`Room.sceneRound`). Was `BRIDGE_FIRE_WEAPON_READING` (PF.R32): the command fell through. LATER 1038:
   * `by` the run's presser (`WorldRunContext.by`, the context's type-9 entry, which `FUN_0025ccb0` makes the round's
   * owner, D:L107285-107300), null for a run with none. Lane SJ (`CALL_PLACE_POSITION_READING`): `context` the run's
   * type-5 position, given when the command's flag 2 asks for it (D:L107210-107228) and the run holds one, or for a round
   * at ROOT of a program with no root (`CALL_PLACE_ROOT_FIRE_READING`); added to the offset before the node's matrix, if
   * any, carries it. Null otherwise. Sandstorm piece 2 (research 174 section 11; `SCENE_FIRE_LIVE_NODE_READING`): `live`,
   * for a command decoded with its direction (`EffectOp` `fireWeapon`'s `direction`), the round's world point and
   * direction as the nodes stand at the command (`WorldState.fireTransform`); null when a named node gives no matrix or
   * the direction node (+9) names nothing placed, undefined for a hand-built command with no direction.
   */
  fire?(op: Extract<EffectOp, { op: 'fireWeapon' }>, path: string | null, by: number | null, context?: readonly [number, number, number] | null,
    live?: { point: [number, number, number]; direction: [number, number, number] } | null): void;
  /**
   * V13-3c (`SCENE_DEATH_ON_WIRE_READING` 'targetOffOrTold'): a destructible's death this world decided and ran -- its
   * health at 0 (`SceneHealth`'s hit or blast, `FUN_00273a50` D:L120980-120989) -- by its record's id; never a death
   * taken from the wire (`takeDeath`). The room tells every page (`Room`'s `sceneDeath`).
   */
  died?(id: number): void;
  /**
   * LATER 3178, the breach's point (research 174 section 10.15): a running program's `EXECUTE_ACTION` started action
   * `action` (its `MapMeta.actions` index) -- not a press, and not a destructible's own death (`WorldRunContext.death`),
   * whose points the room gives by `ACTION_POINTS_ACTOR_READING`.
   */
  executed?(action: number): void;
  /**
   * LATER 951 (research 436): a program's `OBJECT_TRANSLATE_STATE` set a placed node's translation -- every placement at
   * or under `path` moved by `delta`, a column-major 4x4 translation from the node's rest (`WorldView.moveNode`): a sky
   * held at the camera.
   */
  translate?(path: string, delta: readonly number[]): void;
}

/**
 * GLASS_FRAGMENTS_PLACEHOLDER (SUP-02; research 210 s6, 176 s4.2): what a `DESTRUCTION_SOURCE` throws -- Frostfire's
 * `breakapane` emits one at its root `pane1` -- is decoded (`@s2u/scene` `effects.ts`: `{ op: 'destruction', node,
 * debris }`, research 210 s6.1; LATER 850) but not thrown, and no capture shows a pane break: a broken pane plays its
 * `.GLS_BRK_VSMALL` and goes off, and nothing more is drawn. The page's `destruction` hook logs the node once.
 */
export const GLASS_FRAGMENTS_PLACEHOLDER = 'sound-and-pane-off' as const;

/**
 * SCENE_DEATH_ON_WIRE_READING (SUP-02; research 210 s6; V13-3c, research 386 §3.5): the room decides a destructible's
 * death and tells every page two ways. (1) Its id, at once (`sceneDeath`, protocol 13 additive; a joiner's welcome names
 * the round's dead, `sceneDead`): the page's world takes it (`takeDeath`) -- spent, and unless silent its death's
 * sequences run for presentation (PF.R26). The original's own path for a flagged death has this shape: `FUN_002734b0`
 * (D:L120782-120797) builds a type-8 record naming the animation and sends it through `DAT_00414bfc` (`FUN_002bb880`,
 * message 0x40 to every console online; research 376 §3) -- for the animations whose flag bit 4 is set; for one without
 * it (MP12's `ant_base1`, flags 0x23) every console kills its own copy from the replicated blast. The port's room is the
 * one authority (`SCENE_DEATH_AUTHORITY_READING`), so the told death stands in for both. (2) The geometry (MAP-03's
 * `EnvWire`: the instances off their opening state), not the health -- kept for a state with no told death (a `.s2r`
 * recorded before V13-3c). A page's world takes a live
 * destructible whose target the room's state turns off as dead -- one a distinct target (the first record bound to it,
 * as the room's `SceneHealth.at` picks), none for a record whose target is under another dead one's or whose animation
 * another's death runs as a program -- its record spent
 * (health at most 0: no C4 target) and, unless the state is a joiner's (`silent`, the game's `skip_effects`), its
 * death's sequences run for their effects -- `breakapane`'s `.GLS_BRK_VSMALL` and `DESTRUCTION_SOURCE` -- once, for
 * presentation only (ruling PF.R26, research 210 s7-s8): the run turns no node and sets no valve, at once or later
 * (`access_part_fly`'s caller off at 2 s), so the page's state stays the wire's. A death that does not turn its target off is never
 * heard on the page (MP6's bottles, tin cups, plates and lights): the wire carries no health. A spent destructible whose target the room's state gives back is whole again (the room's round
 * reset, followed without the page's own: the page's offline room, `./net/loopback`) [reading: the original's own
 * network path for a scene object's death (a damage message replayed on each console, or a valve) is not traced;
 * research 209 s11's valve replay is the nearest read].
 */
export const SCENE_DEATH_ON_WIRE_READING = 'targetOffOrTold' as const;

/**
 * SCENE_SOUND_PLACE_READING (research 210 s7; the v0.4.18 gulls, 2026-11-10): where a scene program's `SOUND` plays --
 * `FUN_002659c0`'s new play (D:L112411-112462): the place starts at 0; flag 4 adds the command's offset (+0x14,
 * `FUN_00309240`, D:L112423-112426); flag 8 the context's point (D:L112427-112445: a scene run's context holds none);
 * flag 2 resolves the node (+0x10, `FUN_0026f4e0`) and, when it resolves, carries the place through the node's matrices
 * up to the world (`FUN_00310980`, D:L112446-112450, D:L212139-212147): the node's world origin plus the offset in its
 * frame (`MapMeta.worlds`; a node under a moved one -- a door's leaf, `nodeMoved` -- where it stands now). Any of the
 * three places the sound, played through the bank's +0x14 play with that point (D:L112458-112462: `FUN_00342670`'s
 * RANGE and pan, D:L241907-241950); none plays it unplaced (+0x18, D:L112463-112475). Was `'polygonBoxCentre'`: the
 * centre of the node's polygons' box, unplaced for a node with none -- MP71's four gulls at full volume over the whole
 * map. [reading: transcribed, pending review; the moves of gates, cranes and turrets are not carried (only the doors'),
 * `SCENE_SOUND_MOVING_NODE_PLACEHOLDER`; a node held at the camera plays unplaced, `SCENE_SOUND_CAMERA_NODE_PLACEHOLDER`]
 */
export const SCENE_SOUND_PLACE_READING = 'nodeOrigin' as const;

/**
 * SCENE_SOUND_CAMERA_NODE_PLACEHOLDER: a placed `SOUND` (flag 2) at the camera, or at a node the camera carries, plays
 * as before the place was read -- without a place, at its volume:
 * (1) A node named `camera` that no placement of the map carries, rather than at its bare offset. Desert Glory's
 * `mp6_battlesounds` and Sandstorm's `mp73_battlesounds` place their near gunfire (`incoming`) at `camera` + (+-200,
 * 100, 0); whether `FUN_0026f4e0`'s lookup finds the game's own camera node by that name (then the sound plays 200 u
 * beside the listener, through its RANGE) or nothing (then at the bare offset by the map's corner, out of range) is not
 * read.
 * (2) A node a scene program holds at the camera -- the target (+6) of an `OBJECT_TRANSLATE_STATE` (18; tick
 * `FUN_00263890`, D:L111263ff) whose reference node (+7) is `camera`, or a node under one (`cameraFollowers`): every
 * offered map's sky (`translate_sky`, MP82's `move_sky`, MP52's `translate_dustfollow`; research 175 s5.1.1), looped
 * in an autostart, so the node stands at the camera each frame. `FUN_00310980` carries the place through the node's
 * matrix as it stands (D:L112446-112450, D:L212139-212147), so the original plays Sandstorm's `.EXP_DISTANT` (0x86) at
 * `skydome` + (300, 0, 1000), (-800, 0, -120), (-600, 0, -120) that far from the LISTENER; the port's node stands at its
 * rest (`SCENE_NODE_TRANSFORM_PLACEHOLDER`), where the place would be on the ground in the playable area ((640, 0, 1320)
 * and two more on MP73). Only MP73's and MP6's battle sounds sit at such a node (MP6's run by the effect runner, `./effects`).
 * [placeholder: (1) the node lookup's scope at run time; (2) the place at the listener plus the offset in the node's
 * frame, as the original's moving node gives it (LATER 894) -- settled by a closer reading of `FUN_00310980` with the
 * node's live matrix (the camera's frame or its position only, by `OBJECT_TRANSLATE_STATE`'s flags) and a capture of
 * Sandstorm's and Desert Glory's battle sounds.]
 */
export const SCENE_SOUND_CAMERA_NODE_PLACEHOLDER = 'unplaced' as const;

/**
 * SCENE_SOUND_MOVING_NODE_PLACEHOLDER: a placed `SOUND` (flag 2) at a node a scene program moves -- a gate's
 * `gate_moveN` (`~FENCE_GATE`, `.WOOD_DR_SLD_*` on MP11 and MP62; `./gates`) -- plays at the node's REST origin plus its
 * offset (`SCENE_SOUND_PLACE_READING`): only a door's move and (LATER 2025 (2), `./cranePage`) a crane hook's reach the
 * world (`nodeMoved`). `FUN_00310980` reads the node's matrix as it stands (D:L112446-112450), so the original's sound
 * follows the moving gate; until `agent/fh-seagulls` the port's followed the node's polygons as the hull moved them
 * (`placeOf`). [placeholder: the gates' translation handed to `nodeMoved` (LATER 895's gate half); a capture of an MP11
 * gate's slide, the sound's pan across the travel, settles it. MP81's hook was narrowed out 2026-12-04.]
 */
export const SCENE_SOUND_MOVING_NODE_PLACEHOLDER = 'restOrigin' as const;

/** `SOUND`'s flag 2: the command names its node at +0x10 (`FUN_002659c0` D:L112446). */
const SOUND_NODE = 0x2;
// LATER 2025 (2): the held-slot rule is `./heldSlots`' (the worker's loop list reads it too, the crane review's F1).
export { heldSlotNames } from './heldSlots';

/**
 * DEBRIS_NODE_READING (XR-04, ruling PF.R29; research 213 s2.1, s2.3, s4): a node whose zAnim reference saves its parent
 * (bit 29, `MapInitial.saveParent`) is flown debris -- Crossroads' `part_1..15` under each arch's `parts` (0xbc08xx00)
 * and the bases' crate parts, the nodes `FOR_CHILDREN` reparents to the world (`OBJECT_MAKE_WORLDCHILD`) and `flyparts`
 * flies -- and a silent run (the room's, `ROOM_SKIP_EFFECTS_READING`) never turns one on, so the wire never carries it.
 * The bridges' programs hold no `IF skip_effects` around their debris (research 213 s2.1), so the guard the access
 * barriers use does not separate it [reading: that every save-parent node is presentation is read on Crossroads' two
 * arches and two bases only; the original's joiner (owner session B item 12) is not captured].
 */
export const DEBRIS_NODE_READING = 'saveParent' as const;

/**
 * COMMON_EFFECT_CALL_READING (XR-04; research 213 s2.1, s4): a `CALL_ANIMATION` whose animation the map's set lacks --
 * `*_demo_site1`'s `fire_explode_med` (twice) and `dust_explode_long`, the common set's (`CZANIM`) -- goes to the page's
 * effects by the `call` hook, at the calling program's root (an arch's `worldmodel/seal_demo_1`), on a presentation run
 * only; the room ignores it [reading: the command's own node byte (ref 3 `damage_point` in its payload, research 213
 * s2.1; `SCENE_INSTANCE_SCOPE_READING`) is not decoded, and the +0x18 f32 (30 up) is not applied]. A call that carries a
 * place (flag 8, decoded since: `place`) hands the hook that place's world origin, where the page draws the effect
 * (`CALL_PLACE_POSITION_READING`; research 174 s10.13: the breach strikes' `law_impact`).
 */
export const COMMON_EFFECT_CALL_READING = 'callerRoot' as const;

/**
 * WORLD_RANDOM_FIXED_READING (research 174 s10.12, s10.13; the port's own, pending review): the unit draw a scene
 * program's `RANDOM_WEIGHT` takes on a run that is neither an autostart's (`autostartRandom`) nor a page's presentation
 * (`presentationRandom`) -- the room's world -- is 0.5, fixed, the draw the tests were written against. The original draws
 * `rand() / 2^31` there too (`FUN_0025dcf0` D:L107790-107791); a random draw on the room could steer a state the pages
 * cannot follow, and which of the disc's random branches steer state is not censused. Settled by that census (every
 * `RANDOM_WEIGHT` of the 22 maps' room-run programs, and what each branch writes).
 */
export const WORLD_RANDOM_FIXED_READING = 0.5;

/** `tag_NODE_PARAMS`' `m_active` (bit 0) and `m_hasDI` (bit 12; `@s2u/scene` `probe.ts` `modelGate`). */
const NODE_ACTIVE = 1, NODE_HAS_DI = 1 << 12;

/**
 * SHOT_GEOMETRY_LIVE_READING (research 91 §23, research 209 §10): a round walks the world as it stands when it is
 * resolved. `FUN_003c9b70` (D:L319922-320065) walks the round's hits of this frame -- the projectile's own hit list
 * (`+0x28`), nearest first by `FUN_00309200`'s distances -- and hands each to `FUN_003c8920`, whose first act reads the
 * struck polygon's material off that hit (`FUN_002dc1d0`, D:L319383); nothing there reads a past state of the world.
 * Online each console walks the shooter's round on its own copy (`FUN_005abbc0` D:L464698, research 91 §23). This
 * reading covers that walk alone: the resolving console meets its own live world, `'present'`, the query `roundPath`
 * makes. Where the round is resolved is not the original's: the original's resolving console is the shooter's, whose
 * copy lags the host, while our room resolves geometry at its present and rewinds actors only (`match/src/room.ts`,
 * `MAX_REWIND_MS`) -- a barrier opening inside the rewind window passes a round the original's shooter would hit. That
 * is PF.R12, the ruled departure the owner holds (H100), not this reading. [reading: filed by #441 from research 91 §23
 * without the ELF; re-read at the decompilation on the owner's host by the takeover, 2026-10-24, pending review.]
 */
export const SHOT_GEOMETRY_LIVE_READING = 'present' as const;

/**
 * WORLD_RESET_SAVED_READING: the round's reset restores the active state of the nodes a reference saved (bit 28,
 * `MapInitial.saveActive`) and only those; a node no reference saves keeps the state the round left it in
 * [reading: `FUN_0026b430` D:L115690-115721 restores per saved reference; that no other path of `FUN_002ac0e0`
 * (D:L151976-151991) restores a node is not traced. Research 209 s10]. Since LATER 1805 it governs a library model's
 * nodes too (`MapMeta.libraryFrom`: M71's lamps, the tanks' parts; research 436 s4).
 */
export const WORLD_RESET_SAVED_READING = true;

/**
 * ROOM_SKIP_EFFECTS_READING (SUP-03): the room's world runs every scene program with `skip_effects` reading 1, as a
 * joiner's replay does (`WorldState.skipEffects`). What a program guards with `IF skip_effects == 0` is presentation --
 * Vigilance's and Desert Glory's `destroy_accessN` put their debris there (`bad_parts` on, the parts flown, `.WOOD_DEBRIS`;
 * research 176 s7.1, 209 s13) -- and the game's own late join replays the state without it (`FUN_002b4440`
 * D:L156767, `JOIN_SILENT_READING`, research 209 s11), so the state the room holds and sends never carries the debris; the page plays it
 * [reading: that no guarded branch on the 22 maps changes what is authoritative is read on the five sprint maps'
 * guarded programs only; research 210 s8].
 */
export const ROOM_SKIP_EFFECTS_READING = true;

/**
 * CHOPPER_JOIN_STEP_ADAPTATION (seat-maps, the MAPS brief's item 4; the owner's "Yes, with late join", 2026-11-29): a
 * browser and network adaptation of the welcome, not an original behaviour. A page joining after SEALcheck's chopper call
 * runs `chopper_rescueN` and steps that run alone forward by the seconds since the call (`runDisplay`'s `elapsedS`; 0, the
 * default and every other caller, changes nothing), in `CHOPPER_JOIN_STEP_S` frames. Not advanced to the join's time, by
 * name: `chopper_blades` (CHOPPER_JOIN_BLADES_PLACEHOLDER: started by the parent at its first step, its rotor spin and
 * sound loops run from the join) and `chop_hover`'s 4 s wobble (CHOPPER_JOIN_HOVER_PHASE_PLACEHOLDER: called at the stepped
 * flight's end, its phase from there, not from the call's clock).
 */
export const CHOPPER_JOIN_STEP_ADAPTATION = 'the run alone stepped on by the seconds since the call' as const;
/** The step's frame, s (the flight's pose is closed form, so the frame only paces the steps). */
export const CHOPPER_JOIN_STEP_S = 1 / 30;
/** CHOPPER_JOIN_BLADES_PLACEHOLDER: a joiner's `chopper_blades` is not advanced to the join's time (its spin and loops start there). */
export const CHOPPER_JOIN_BLADES_PLACEHOLDER = 'blades from the join' as const;
/** CHOPPER_JOIN_HOVER_PHASE_PLACEHOLDER: a joiner's `chop_hover` wobble phase runs from the stepped flight's end, not the call's clock. */
export const CHOPPER_JOIN_HOVER_PHASE_PLACEHOLDER = 'hover phase from the stepped end' as const;

/**
 * SI_SCRIPT_MOTION_PLACEHOLDER (CMD26-MOTION, 2026-11-28; was 'returns at once', LATER 409; research 237 §0.2 and §6,
 * research 319 §4.2 U1): `OBJECT_MOTION_SI_SCRIPT` (command 26) runs. The world's host begins it with each sub-record at
 * its script's start (`@s2u/scene` `CMD26_BEGIN_BODY_READING`) and ticks it on the command's own clock -- zero at the
 * begin, advanced by the time each tick consumes (`CZAnimMain::CmdTick`, r0004 `FUN_0026b2b0` D4:L121723-121737 by the
 * decode) -- through `siScriptTick` (`FUN_0025f050` / `FUN_0025f1b0` / `FUN_0025f3c0`, D:L108529-108801; r0004
 * `FUN_0025fbc0` / `FUN_0025fd20` / `FUN_0025ff30`, D4:L114958-115230), each sub-record's node given its own translation
 * and rotation (`nodePose`; the drawing its move from the rest, `WorldHooks.translate`, `./siScriptPose`), the sequence
 * held until every script has run out. The registration is read: r0004 `FUN_0025c260`'s 26th (D4:L113225, the name
 * 0x418070 `OBJECT_MOTION_SI_SCRIPT`), r0001 `FUN_0025bc20`'s (D:L106890). Source: the decode `CMD26-chopper-decode.md`
 * (sha256 413c1547..., atlas-parity; reading, pending review), the r0001 lines re-read here.
 * Desert Glory: MP6's six `f18_*.zan` `Script_Data` are 0 bytes and no other file on the disc holds their frames (the
 * names appear once, in `MZANIM.ZAR`'s name table), so by the tick's own size test (`FUN_0025f1b0` D:L108613) command 26
 * ends in the tick it begins in the original too: `f181` / `f182` turn the jet on and off in one tick and no jet is drawn
 * while `.JET_FLYBY` plays [reading: not watched; a capture of Desert Glory's sky through a `.JET_FLYBY` settles it, and
 * the begin's body, read from both ELFs, loads nothing (`CMD26_BEGIN_BODY_READING`)]. Where command 26 runs on the disc's
 * multiplayer maps: MP52 / MP53 / MP82's chopper flies its `chop_path*` from the data (`chopper_rescueN`); MP62's and
 * MP82's `f18_plane` flies `f18_airstrike_*` (22.67 s / 13.33 s; the radio's action); MP73's `chopper1` flies
 * `airstrike`'s `follow_path1` / `2` (25.5 s) when `airstrike_1` / `_2` have set `setairstrike`; MP10's `chop_hover` and
 * MP11's `mp11copter` (autostarts) fly only `rot` (on the own-graph meta nothing moves; on the page's joined graph `rot`
 * turns, point 3 below); MP6's six are empty (above).
 * What this name still holds open: (1) END_WHILE's re-entry of the command -- the hover (`chop_hover`, WHILE forever /
 * command 26 / END_WHILE) begins command 26 again on each pass here, which the decode reads from SeqTick's restart path
 * (D4:L121402-121403) and not from END_WHILE's own tick. Points (2) and (3) are closed (reading, pending review): (2) the
 * rotor blades -- `chopper_blades`' spin is an `OBJECT_MOTION` (command 21), run since R364 by `OBJECT_MOTION_SPIN_READING`;
 * (3) since R365 step 0, the chopper's body node `rot` -- inside the pavehawk library model, it resolves on the page's
 * JOINED graph (LATER 1805) and is framed (LATER 1903), so its sub-record poses it and its turn reaches the drawing (the
 * decode gives 32-64 deg of pitch and bank along the paths and the hover's 1.2 deg wobble; the composition is held by
 * `test/chopperBodyCompose.test.ts`, the disc's angles by no test yet). The trap that resolution met -- `moveNode`
 * (`./world`) SETS a delta on every placement under a path, so a rest-relative `rot` pinned the body at its rest while
 * chopper1 flew away -- is cured by the composed pose (`poseDelta`, R365 step 0, `test/chopperBodyRidesDisc.test.ts`);
 * `siScriptMotionDisc.test.ts`' 'unresolved' pin reads the OWN-graph meta. The bank against a capture is still owed. Who runs it
 * online is `CMD26_NET_RUN_PLACEHOLDER`; the begin's body and the product's w are `@s2u/scene`'s `CMD26_BEGIN_BODY_READING`
 * and `CMD26_QUAT_W_READING` (readings since the review's settlement).
 */
export const SI_SCRIPT_MOTION_PLACEHOLDER = 'runsTheScript' as const;

/**
 * CMD26_NET_RUN_PLACEHOLDER (CMD26-MOTION; research 237 s6): who runs command 26 online. The room's world runs no disc
 * autostart (`runAutostartPrograms` unset; match `test/roomAutostart.test.ts`: none of MP6's), so Desert Glory's
 * `mp6_parent` -- its random flyover picks and its 50 +- 30 s wait -- runs on each page from its own draws
 * (`autostartRandom`), as every autostart has since AS-1; the room tells no flyover and the wire carries no node's pose
 * (no wire change). MP52 / MP53's `chopper_rescueN` is called by `objectives`' SEALcheck, which the room runs (its world is
 * silent and draws nothing). The original: each console runs its own sets (`FUN_0026c600`), whether a client's
 * `objectives` reaches SEALcheck itself or receives the CALL is not read (the decode's own online placeholder, its cell
 * K3). The airstrikes (MP62 / MP82's `f18_plane`, MP73's `chopper1`) are the radio's actions: the room runs the use on
 * its silent world (`Room.useAction`: the flight on the room's world, which draws nothing and sends no pose) and each page
 * plays the room's `action` event as a presentation run (`./actionPage`, PF.R26), so each page flies its own from the
 * event. MP62's and MP82's jet flies there. MP73's chopper did not: `airstrike`'s `control` flies `follow_path1` / `2`
 * only on the valve `setairstrike` 1 / 2, which `airstrike_1` / `_2` set before their CALL, and a presentation run sets
 * no valve. Since protocol 24 an aircraft action's presentation run keeps its valves in a private store seeded from the
 * room's journal (`SCENE_PRESENTATION_JOURNAL_ADAPTATION`, `hydratePresentation`; the world's own valves untouched, PF.R26
 * kept), so MP73's chopper flies on the page from the room's tick (`siScriptMotionDisc.test.ts`). That way of honouring a
 * program's own valve is the main controller's way A of 2026-12-19, filed as the default; it is the owner's to confirm.
 * [placeholder: a capture of host and client on MP6 and MP52 -- whether both draw the same flyover pick and the same
 * chopper track at the same time -- settles it, and one of a client on MP73 after another's radio call; a room-driven
 * pose would be a wire change, named to the owner first.]
 */
export const CMD26_NET_RUN_PLACEHOLDER = 'eachPageItsOwn' as const;

/** Sandstorm piece 2 (research 174 section 11): `WorldState.fireTransform`'s reading, its sources and what settles it there. */
export const SCENE_FIRE_LIVE_NODE_READING = 'the firing node and the direction node as they stand at the command (FUN_0025ccb0, FUN_00269170)' as const;

/**
 * SCENE_NODE_MOTION_PLACEHOLDER (V13-3c; research 386 §3.3, §3.5, §8; H99, PF.R29; LATER 1952 batch 5, R366 (a)): a
 * death's `OBJECT_MOTION` flight on a placed map node -- MP12's `ant_part_fly1` on each of `ant_parts`' five parts,
 * `spinner_hit`'s on `spinner_ant`, the Ruins tower's `tower_part_fly`, the 124 MP part-flies -- flies on a page's run
 * (a death off the wire, PF.R26, or the page's own in offline play) by the original's tick (`flightBegin`,
 * `@s2u/scene` `effectMotion.ts`; reading, pending review): it lands, bounces and rests where the hull stops it, and its
 * program's own off, wait and fade follow as written -- but without the hit's velocity (SCENE_HIT_VELOCITY_PLACEHOLDER)
 * and off the polygons' floor alone (MOTION_FLOOR_AI_MAP_PLACEHOLDER). What stays a placeholder: (1) the COLLISION -- the flown node's
 * polygons ride its flight in the original (the collider is the node's, research 281 §4.3, research 92 §2) and stay where
 * they stood in the port's hull, active (DF-6, research 175 §5.1.1: Desert Glory's 22 hp-1 props: an unseen cup or lamp
 * still stops a round where it stood); the part rests drawn with no collider of its own (the owner's known difference,
 * R366: 52 such rests); (2) the ROOM's runs and a display run do not fly it (an aircraft
 * tree's page run does: protocol 24 marks it `display` for its drawn flags only) -- the command ends at once there, as before,
 * so the room's world, its flags and the wire are untouched. Before batch 5 the page drew the node fading over the
 * motion's lifetime instead ('fadeOverLifetime'). Settled by the full flight with the room's collision (R366 (b)), after
 * its own collider read, and a capture of the Ruins' antenna blown (H421).
 */
export const SCENE_NODE_MOTION_PLACEHOLDER = 'pageFlightHullStands' as const;
/**
 * The killing hit's velocity, which a flight under 0x800 adds to its own (r0004 begin `FUN_00263200` D4:L117440-117460: the
 * run's type-6 entry times +0x18): `FUN_00274960` hands the death the round's velocity, or for a blast the push from its
 * centre, 1000 x (1 - distance / radius) (D4:L127650-127697). The page's flight adds none: a page learns of a death by its
 * id alone (`sceneDeath`), and pages that knew the hit would throw the piece unlike those that did not. So Desert Glory's 6
 * cups, 4 plates, 9 outdoor lights and 3 ashtrays, which have no launch of their own, fall straight down. Owed: the
 * velocity on the wire.
 */
export const SCENE_HIT_VELOCITY_PLACEHOLDER = 'none' as const;

/**
 * DEBRIS_WORLD_CHILD_READING (LATER 1952 batch 5, its review's F1 and the fresh read pilot/reads/debris-reparent-read-fable.md;
 * research 89 s2; reading, pending review): a part-fly makes its node a child of the WORLD ROOT before its flight -- its
 * own `OBJECT_DELETE_CHILD` (command 54, `FUN_0025fa30` D4:L114913-114917) and `OBJECT_ADD_CHILD` (53, `FUN_0025fab0`
 * D4:L114934-114951) to the reference named as the map (`mp12`, `mp6`: `FUN_00269e00` returns the root for its own name,
 * D4:L120906-120912), after a translate with flag 2 has set its translation to its world place (the call's type-5 entry,
 * D4:L114049-114073, L117745-117763); `destroy_*`'s part-flies go through `OBJECT_MAKE_WORLDCHILD`. So the tick's local
 * translation (D4:L116467-116469, L116742) is its world place: the page flies the WORLD place against the hull and writes
 * back the own translation that puts it there under its parent, which it keeps (`ownOf`). The save-parent bit only records
 * the parent (`FUN_0026c1b0` D4:L122285-122293) for the reset to restore (`FUN_0026c000` D4:L122224-122236). Commands 53 /
 * 54 run on a page's run since batch 5c (`setups`, DEBRIS_SETUP_ROTATION_READING), and MP12's `tower_part_fly` names `m17`, renamed
 * `mp12` at load (D4:L123538-123559; `./sceneHealth` `R0004_NAME_EDITS`). Pending the H421 capture (the root's runtime name).
 */
export const DEBRIS_WORLD_CHILD_READING = 'flownInTheWorld' as const;

/** The main gravity command 21's +0x10 scales (-98: `./effectRules` `ZANIM_GRAVITY`, not imported into the shared world). */
const FLIGHT_GRAVITY = -98;

/** A unit quaternion's inverse. */
function conj(q: readonly number[]): SiQuat { return [-q[0]!, -q[1]!, -q[2]!, q[3]!]; }

/** The own translation that places a node of frame `f` at world point `w` (the inverse of `NodeFrame.place`). */
function ownOf(f: NodeFrame): (w: Vec3) => Vec3 {
  const r = f.rest, o = f.place(r);
  const col = (k: number): Vec3 => { const e: Vec3 = [r[0], r[1], r[2]]; e[k] = e[k]! + 1; const q = f.place(e); return [q[0] - o[0], q[1] - o[1], q[2] - o[2]]; };
  const [a, b, c] = [col(0), col(1), col(2)];                         // rows: the world change of a unit own change
  const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  if (Math.abs(det) < 1e-12) return (w) => [r[0] + w[0] - o[0], r[1] + w[1] - o[1], r[2] + w[2] - o[2]];
  const k = 1 / det;
  const inv = [
    (b[1] * c[2] - b[2] * c[1]) * k, (a[2] * c[1] - a[1] * c[2]) * k, (a[1] * b[2] - a[2] * b[1]) * k,
    (b[2] * c[0] - b[0] * c[2]) * k, (a[0] * c[2] - a[2] * c[0]) * k, (a[2] * b[0] - a[0] * b[2]) * k,
    (b[0] * c[1] - b[1] * c[0]) * k, (a[1] * c[0] - a[0] * c[1]) * k, (a[0] * b[1] - a[1] * b[0]) * k,
  ];
  return (w) => {
    const d = [w[0] - o[0], w[1] - o[1], w[2] - o[2]];               // d = e * M (row vector): e = d * M^-1
    return [
      r[0] + d[0]! * inv[0]! + d[1]! * inv[3]! + d[2]! * inv[6]!,
      r[1] + d[0]! * inv[1]! + d[1]! * inv[4]! + d[2]! * inv[7]!,
      r[2] + d[0]! * inv[2]! + d[1]! * inv[5]! + d[2]! * inv[8]!,
    ];
  };
}

/**
 * DEBRIS_SETUP_ROTATION_READING (LATER 1952 batch 5c; pilot/reads/debris-reparent-read-fable.md; research 89 s2; reading,
 * pending review): the rotation a part flies with. A part-fly takes its node off its parent (54), may turn it onto a
 * reference (19, flags 0: the reference's world 3x3, `FUN_002642a0` D4:L117671-117677), and adds it to the map's root
 * (53), so its world 3x3 is its OWN 3x3 -- the reference's, else its own local one (`crate_part_fly`, `tower_part_fly`)
 * -- never the world 3x3 it had under its parent. The page keeps the part under its parent and draws parent^-1 x that
 * (`WorldState.setups`, `flightBegin`); the euler seed and the height take it too. A flight not made a world child is
 * drawn as before. The rotate's reference is framed by `./mapMeta` (its world 3x3). Every part-fly on MP12 / MP6 rolls
 * (0x200, the file's euler 0, no 0x100): from its first tick the roll writes the 3x3 from the euler (D4:L116813-116820),
 * so the set-up's 3x3 is read only by that tick's height (D4:L116423-116455); what a player sees is the euler drawn as
 * the WORLD rotation -- before 5c it was drawn as the own one under a turned parent (MP6's `beer1` parts ~95 degrees off).
 * `OBJECT_MAKE_WORLDCHILD` records its node a world child with the world 3x3 it had (its transform kept). Not run: a second
 * flight of the same world child in a round seeds from the rotation drawn under its parent, not its world 3x3 (the review
 * of 5c, F5; the tick-1 height and a 0x100 seed only; no disc program seen to do it).
 */
export const DEBRIS_SETUP_ROTATION_READING = 'theSetUpRotation' as const;

/**
 * DEBRIS_BOX_READING (LATER 1952 batch 5; research 89 s2): the box a flight's height is taken from is the node's own
 * (+0x40 min, +0x4c max: the disc's `tag_NODE_PARAMS` bbox, `meta.motion.frames`), unless the node's +0x5f bit 6 is set,
 * where r0004 takes another object's box (`FUN_002630c0` of the handle at +0x64, D4:L116425-116428): that branch is not
 * read and the page uses the node's own. A node with no box flies with height 0.
 */
export const DEBRIS_BOX_READING = 'theNodesOwn' as const;

/**
 * BOAT_ROCK_PLACEHOLDER (DF-9, research 387 §12): a scene program's `OBJECT_MOTION_FROM_TO` rotation (flag 0x40) on a
 * placed node is not run -- the node is drawn, and its polygons stand in the hull, where the disc places them. Fish
 * Hook's `boat_rocker1` / `boat_rocker2` (autostarts, flags 0x821) wait 1-2 s, then loop forever a 4 s slerp of the
 * rocker's rotation from one absolute quaternion to another and back (flags 0x60: the begin sets the start at +0x10,
 * `FUN_0025fe70` D:L109293-109297; the tick slerps by the elapsed time over +0x34 and sets the end, `FUN_0025f9b0`
 * D:L109016-109017, D:L108955) -- 1.36 and 1.31 degrees off no turn at all, a 2.67 degree swing. The setter writes the node's own rotation
 * whole (`FUN_00315790` -> `FUN_00307170` D:L206170ff), so the original replaces each rocker's disc yaw (26.9 and 147.0
 * degrees) with that rock at the first begin -- a reading, not watched. The hull: each rocker holds `boat_red`, 57
 * collision polygons; the original's collision is the node's (research 92 §2: the doors' leaves turn by the same
 * command and setter), so the deck would turn with it -- the transform the collision query reads is not traced. The
 * port draws and collides each boat still at its disc yaw, and its command ends at once (the loop spins to the effect
 * runner's guard each tick). Settled by a capture of both boats from the shore and a stand on one (H431's shape), and
 * the collision query's polygon transform read; then a fromTo case here and the hull's turned owners (`DoorSet`'s way).
 */
export const BOAT_ROCK_PLACEHOLDER = 'still' as const;

/**
 * SCROLL_MOTION_PLACEHOLDER (DF-9, research 387 §12; narrowed by LATER 782, §12.7): what of `SCROLL_MOTION` (command 24,
 * `@s2u/scene` op `scroll`) the port does not draw. Since LATER 782 the page's world runs the travel form (flag 8 clear;
 * `./sceneScroll` `scrollTick`: `FUN_00260fb0` D:L109681-109703, `FUN_00260b40` D:L109635-109674, the 1/4096 steps of
 * `FUN_003bfee0` D:L313770-313839) on the moving node's place (`WorldState.nodePlace`), and hands the offset to the
 * drawing (`WorldHooks.scroll`), which moves the texture of the scrolled node's world chunks (`MapMeta.motion.scrolled`,
 * `LoadedMesh.scrollPath`, `WorldView.setNodeUvOffset`): Fish Hook's six washes and its water, on MP71 and M71. Still
 * not drawn: (1) the projected form (flag 8, `FUN_00260b40` D:L109576-109631) -- MP52's `reflect_test`, whose mover is
 * its `camera`; (2) the scroll table's two other walks (flags 2 and 4, `FUN_003bfee0`'s `FUN_003bae40` / `FUN_003bada0`,
 * unread); (3) a scrolled node drawn as a prop rather than a world chunk: the common `bullet_advance` belt (no viewer
 * source runs it); M71's and M72's `tank_wheels` treads are wired since LATER 1903 (their prop draws take the node's
 * offset, research 436 s4), but the offset stays zero: the tread is its own mover and the travel below is the mover's own
 * translation in a static frame, so `tank1`'s motion gives none; (4) a world chunk's detail and
 * environment passes, which keep the unscrolled coordinates where the original's re-run the scrolled vertices; (5) the
 * coordinate's 16-bit wrap on the vertex (the offset is kept whole; the shore's stays within a repeat). Settled by a
 * read of the walks and the projected form, and a capture of the shore (H226).
 */
export const SCROLL_MOTION_PLACEHOLDER = 'travelOnWorldChunks' as const;

/**
 * SCENE_NODE_TRANSFORM_PLACEHOLDER (DF-6; research 237 §6, 175 §5.1.1; narrowed by LATER 951, research 436; narrowed by
 * LATER 1246, research 428 s8.6): a run's `OBJECT_ROTATE_STATE` (19) or `OBJECT_MOTION_FROM_TO` (22) on a placed map
 * node -- `bug1..8` / `bee1..5` (their looped flights) -- moves the node in the original; the port's world has no
 * per-node rotation or flight, so it draws nothing and the node stands where it was placed. Since LATER 1246 the page's
 * world runs `camera_jiggle`'s rotate and angular legs on `camera_effects` (`JIGGLE_PROGRAM`, `./cameraEffects`), the
 * node the camera turns its view by (`./playerCamera` `view()`); MP6's `artil_camshake` -- the one other program on the
 * disc that turns `camera_effects`, called by MP6's bombardment -- still turns nothing. Since LATER 951 the world runs `OBJECT_TRANSLATE_STATE` (18)
 * whose reference is the camera (`translateTick`): the 26 skies, rain and dust a program holds at the camera on 13
 * multiplayer and 8 campaign maps (research 436 s3) now stand there. Every other `OBJECT_TRANSLATE_STATE` on a placed
 * node still draws nothing -- M61's `reset_blinds` / `down_blinds` (no reference), M52's `m52obj5..8` (the
 * `savestate01..03` references), M61's `translate_sky` (reference `player`, unresolved): those props carry collision the
 * port would not move with them, and what `player` names is not read.
 * The callee's own -6 (a part-fly's reparenting before its `OBJECT_MOTION`) is `SCENE_NODE_MOTION_PLACEHOLDER`'s; the
 * jets (`f181` / `f182`) are `SI_SCRIPT_MOTION_PLACEHOLDER`'s. Settled by a page-side per-node transform (the same
 * build `SCENE_NODE_MOTION_PLACEHOLDER` owes, LATER 766's flight) from the decoded commands (research 106 §4's
 * motion, `FUN_0025f9b0` / `FUN_0025fe70`) and a capture of Desert Glory's sky and bees.
 */
export const SCENE_NODE_TRANSFORM_PLACEHOLDER = 'drawsNothing' as const;

/**
 * LATER 1246 (research 428 s8.6): the one program whose turn of `camera_effects` the page's world runs -- the autostart
 * on 19 multiplayer maps' sets (MP2, MP6-MP12, MP51-MP53, MP61, MP64, MP71-MP73, MP81-MP83), one shape on every one.
 * Not a reading: the brief's scope. MP6's `artil_camshake` (a 0.05 s shake, mostly roll) stays
 * `SCENE_NODE_TRANSFORM_PLACEHOLDER`'s.
 */
export const JIGGLE_PROGRAM = 'camera_jiggle';

/**
 * CAMERA_NODE_READING (LATER 951, research 436 s1, s6; reading, pending review): a program's node named `camera` -- the
 * reference (+7) of every sky's `OBJECT_TRANSLATE_STATE` -- is the game's own camera. The world makes its camera object
 * and names it `camera` (`FUN_0031fd20` D:L221099-221111: `FUN_00314ee0` writes the name at +0x90, the object kept at the
 * world's +0x128); the scene's name lookup searches the world by name (`FUN_00269230` D:L114366-114405: the world's own
 * name, then its find-by-name, then the other roots at +0x6ba0); the camera's +0x30 is read elsewhere as the eye's place
 * (D:L307417-307419). Not read: that the world's find-by-name (its vtable +0x24) reaches the object at +0x128. The port
 * takes the page's camera place (`WorldState.setCamera`) for it.
 */
export const CAMERA_NODE_READING = 'theGameCamera' as const;

/**
 * SCENE_TRANSLATE_TICK_ORDER_READING (LATER 951, research 436 s4; reading, pending review): where in the game's frame the
 * sky's tick runs against the camera's own update -- after it (the sky at this frame's eye) or before (a frame behind) --
 * is not read. The page sets the camera's place before the world's step each frame, so the sky stands at this frame's
 * eye. Settled by a read of the scene programs' tick against the camera's update in the frame loop, or a capture of a
 * sky's seam while the camera moves fast.
 */
export const SCENE_TRANSLATE_TICK_ORDER_READING = 'cameraOfThisFrame' as const;

/**
 * SCENE_TRANSLATE_OFFSET_FRAME_READING (LATER 1183, research 436 s1, s6, s8; reviewed, and MEASURED: PC 3's memory read of
 * the original on MP81 put the skyplane at eye - 220 x the camera's row 1 within 0.002 u at three pitches): `FUN_00310980`
 * carries the tick's vector through the reference's whole matrix (`FUN_00308640` D:L206996-207030, a 4x4 point
 * transform; parents up to the type-6 root), and the camera's 3x3 is the view's whole turn: `FUN_00294070` (run every
 * frame from D:L50817) builds the view matrix from it (row 0, -row 1, -row 2, the eye, inverted), local -Z ahead and +Y
 * up as a three.js camera's world matrix -- and PC 1's capture of the original (r0004) logged that matrix pitching with
 * the view. So a held sky stands at eye + R x vector: Chain Reaction's `skyplane` (MP81, (0, -220, 0)) and M72's
 * (0, 550, 0), the only two with a vector, slide along the view and rise or sink as it pitches; only the translation is
 * written, so they never tilt. Before LATER 1183 a placeholder, 'cameraPositionOnly' (the vector unturned).
 */
export const SCENE_TRANSLATE_OFFSET_FRAME_READING = 'cameraTurn' as const;

/**
 * INVALIDATE_ANIMATION_READING (DF-6; research 175 §5.1.1; reading, pending review): `INVALIDATE_ANIMATION` (49, tick
 * `FUN_0025d2b0` D:L107355-107373) sets bit 0 of the named animation's instance `+0x34` (its own on all ten of
 * Desert Glory's), which `FUN_00270ef0` reads first at every start and refuses it (D:L119142); only the set's start
 * clears it (`FUN_0026c600` D:L116340-116344, to the flags' disabled bit: clear on Desert Glory's), and the round's reset
 * starts the sets again (`AUTOSTART_RESET_READING`, `FUN_002232a0` D:L75850-75866). So in a round a start of an
 * invalidated animation -- a call, a death, an action -- starts nothing; after the reset it starts again.
 */
export const INVALIDATE_ANIMATION_READING = { refusesLaterStarts: true, untilSetRestart: true } as const;

/**
 * The motions `SCENE_NODE_MOTION_PLACEHOLDER` flies (`flightBegin`): a launch -- `MOTION.FIXED_LAUNCH` (0x8), `RANDOM_LAUNCH` (0x10) or
 * `CALLER_VELOCITY` (0x800), the flags under which `@s2u/scene` `effectMotion.ts`'s tick moves the node (`FUN_00262690`
 * D:L110463, research 89 §2). A motion without one (a spin, `ANGULAR` 0x100; a roll) turns its node where it stands.
 */
const FLIGHT_FLAGS = MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY;

/**
 * OBJECT-MOTION SPIN (R364, the owner's "Full rotors and object motion commands", 2026-12-01; reading, pending review:
 * pilot/reads/object-motion-read.md and its fresh Fable re-read): zAnim command 21 with flag 0x100 (`MOTION.ANGULAR`) and
 * no launch (`FLIGHT_FLAGS` clear) turns its node in the node's OWN frame on every tick -- r0004 `FUN_00261ee0`
 * D4:L116798-116812: d = wWork x step; q = normalize(q_node (x) (qY(d.y) (x) qX(d.x) (x) qZ(d.z))) (`FUN_00324700` called
 * (d.y, d.x, d.z), `FUN_00324460`: `./cameraEffects` `eulerQuat`, `quatMul`, `normalize`), the node's 3x3 rewritten from q
 * (a scale it held is dropped, `FUN_00324510`), its translation kept; then wWork += accel x step. The begin
 * (`FUN_00263200` D4:L117431-117435) seeds wWork with the command's w, per run. Flag 0x1: done at the lifetime, the last
 * step cut to it and the rest of the tick handed on (D4:L116403-116410), the rotation kept; without it the command is
 * never done (D4:L116411-116413): its sequence holds. A node not placed: done at once (D4:L116400-116402). Every map's
 * spins (the census, `test/objectMotionCensus.test.ts`: 489 with no launch on 33 maps -- the Pave Hawk's and the other
 * helicopters' rotors, alarm spinners, tree branches, tank parts, orbits) run through this one path. `camera_effects` is
 * the camera's (`./cameraEffects`, `jiggles`), never a drawn node's; MP81's cranes' `swingplate` is `./cranes`' own swing.
 */
export const OBJECT_MOTION_SPIN_READING = 'nodeOwnFrameEachTick' as const;

/**
 * SPIN_STEP_PLACEHOLDER (R364; step 1's fresh review, F1): the spin's turn is explicit Euler -- each step turns by the old
 * w, then w += accel x step (D4:L116808-116811) -- so a spin with an angular acceleration (336 of the census's launch-free spins) lands
 * where its STEPS put it: the original steps on the game's frame, the port on the page's frame (the room's 1/60, a joiner's
 * catch-up `CHOPPER_JOIN_STEP_S`). A 0x101 leg's kept rotation differs by about accel x T x (dt_port - dt_game) / 2, and a
 * node's legs add theirs (84 multi-leg groups). The constant-w spins (the rotors, the fans, the radars) are exact at any
 * step. [placeholder: the world's programs stepped on the game's frame (LATER 1888's return of the game-frame step); a
 * capture of a swaying tree or a spinning-up prop settles the size.]
 */
export const SPIN_STEP_PLACEHOLDER = 'pageFrameSteps' as const;

/**
 * SPIN_SILENT_RUN_PLACEHOLDER (R364): a silent run -- the room's world (`ROOM_SKIP_EFFECTS_READING`), a joiner's replay --
 * holds a spin's sequence for its time as the game does but turns no node: the room's collision stays at the rest
 * (whether the original's collider turns with a spun node -- DF-6 for flights -- is not read for a spin), and the page's
 * drawing is the page's own runs'. [placeholder: a read of whether a spun node's polygons ride its rotation in the
 * room (the collider's own matrix, research 281 s4.3), and a capture of a joiner arriving mid-spin.]
 */
export const SPIN_SILENT_RUN_PLACEHOLDER = 'holdsTurnsNothing' as const;

/**
 * SPIN_UNFRAMED_NODE_PLACEHOLDER (R364; corrected by step 1's fresh review, F2): a spin on a node the map's meta holds no
 * frame for (`MapMeta.motion.frames` names a program's references by name) holds its sequence but draws no turn: the turn
 * needs the node's own rest to turn about. The census: 36 spins on a ROOT with no name of its own -- `orbit_rig`,
 * `obj_item_spin`, `otc_placeobj` on the twelve campaign maps M51-M83 (the root is the run's, handed by the host); no
 * caller (-6) spin. [placeholder: the run's root frame from the run that starts it.]
 */
export const SPIN_UNFRAMED_NODE_PLACEHOLDER = 'holdsDrawsNoTurn' as const;

/**
 * WORLD_GEOMETRY_SPIN_PLACEHOLDER (R370; narrowed by step 1b, LATER 1954): what of a spun node with no drawn part of its
 * own still does not turn on screen. Since step 1b a spun node's world chunks are kept apart and movable (`./loadMap`
 * `movePath` over `MapMeta.motion.spun`, as LATER 951's camera-held skies'), so a merged spinner with world chunks turns:
 * MP73's radar `rad_top` and its falling tower `twr/towerparts/t1..t4`, the MP2 / MP81 / M81 fan blades, M83's
 * `radar_spin` -- each one's movable meshes pinned by `test/spinWorldGeometryDisc.test.ts` (box sw1b4-16634a6a7), the
 * radar's turn asserted; the draws the split costs: MP81 +1, M81 +2 (`lodDrawsDisc` SPIN_SPLIT), every other map's count
 * unmoved (box sw1b3-c25eaf529).
 * Still not drawn turning: the bases' `fire_effects` (MP1, MP7, MP9, MP12, MP61, MP62, MP72, MP83: empties with no
 * geometry -- nothing to draw), MP73's airstrike gazelle `tail_rotor` (no drawn geometry under it: 0 movable meshes) and
 * M62's AH-6 rotors (held out of the draw, `LIBRARY_JOIN_HELD_OUT_PLACEHOLDER`). MP2's
 * `fanblade1` is not this placeholder's: its program `fanblade1_start` plays its sound and then PAUSE_ANIMATION with no
 * name -- which pauses the running animation itself (r0004 `FUN_0025df40` D4:L113834ff: byte +4 = 0 ->
 * `FUN_00271af0(DAT_004415a8, 0)`, the current animation; twin of r0001 `FUN_0025d3d0` D:L107411-107412 ->
 * `FUN_00270be0(DAT_00414be8, 0)`, which sets the animation's byte +2 (D:L119048) when its state +3 is 2/3/4 or a sequence
 * is live (D:L119008-119048); the tick skips a paused animation whole and leaves its sequence loop once +2 is set, r0001
 * D:L118624-118641) -- so its spin sequence never turns in the original either (reading, pending review; a resume, r0001
 * `FUN_002709b0` and its callers, is unread), as the port draws it.
 * [placeholder: a capture of MP2's fan pair (one still, one turning, by this reading) settles the pause.]
 */
export const WORLD_GEOMETRY_SPIN_PLACEHOLDER = 'turnsInStateNotDrawn' as const;

/**
 * SPIN_LIGHT_AT_REST_PLACEHOLDER (step 1b's Codex review, finding 2): a spun world chunk (step 1b) or prop turns by its
 * matrix alone; vertex colours the page baked from its normals at load (`./world` lighting) are not re-baked as it turns,
 * so a lit spinner keeps the shading of its rest orientation. Whether the original's lighting of a spinning node follows
 * its turn, and whether the census's spinners carry dynamic lighting at all, is unread. [placeholder: a read of the
 * original's per-node lighting under a node matrix change, and a capture of MP73's radar or a fan in daylight.]
 */
export const SPIN_LIGHT_AT_REST_PLACEHOLDER = 'shadingAtRest' as const;

/** `FUN_003255b0` (D4:L227787-227805): the quaternion [x, y, z, w] of a node's 3x3 (three's `elements` layout). */
export function quatOfMatrix(m: readonly number[]): SiQuat {
  const t = m[10]! + m[0]! + m[5]!;
  if (t > 0) {
    const r = Math.sqrt(t + 1), f = 0.5 / r;
    return [f * (m[6]! - m[9]!), f * (m[8]! - m[2]!), f * (m[1]! - m[4]!), r * 0.5];
  }
  const next = [1, 2, 0];
  let i = m[0]! < m[5]! ? 1 : 0;
  if (m[i * 5]! < m[10]!) i = 2;
  const j = next[i]!, k = next[j]!;
  const r = Math.sqrt(m[i * 5]! + 1 - m[j * 5]! - m[k * 5]!), f = 0.5 / r;
  const q: SiQuat = [0, 0, 0, 0];
  q[i] = r * 0.5;
  q[j] = f * (m[j * 4 + i]! + m[i * 4 + j]!);
  q[k] = f * (m[k * 4 + i]! + m[i * 4 + k]!);
  q[3] = f * (m[j * 4 + k]! - m[k * 4 + j]!);
  return q;
}

/**
 * PB-9b: a scene program's context in the world (`SceneRunContext`), with `display` -- a run for the page's drawing alone
 * (`WorldState.runDisplay`): its active commands draw, the world's own flags untouched.
 */
type WorldRunContext = SceneRunContext & {
  /**
   * Protocol 24 (lane MAPS; research 174 section 11.7; `SCENE_PRESENTATION_JOURNAL_ADAPTATION`): a page's presentation run of
   * an action whose tree flies a node by command 26 (`actionHasFlight`; MP73's helicopter): its valves are read from and
   * written to the page's private presentation store, never the world's own (PF.R26 kept), and the drawing it changes
   * is noted so a reconstruction can put it back.
   */
  flightPresentation?: boolean;
  /** The run is a destructible's own death (`SceneHealth`), or a program it called: `WorldHooks.executed` is not told. */
  death?: true;
  display?: boolean;
  /** AS-1: an autostart program. Its `RANDOM_WEIGHT` draws `WorldState.autostartRandom`. */
  autostart?: boolean;
  /**
   * The autostart this run is (or is called from), by name: when the effect runner already plays it (`ambientOwned`),
   * its sounds, calls and particles stay there; this run still applies `OBJECT_ACTIVE_STATE` to the world nodes.
   */
  autostartName?: string;
  /** A Forge layout's own script (`isForgeOwnScript`): its Show and Hide turn the node's flag (FORGE_SCRIPT_ACTIVE_ADAPTATION). */
  forgeScript?: boolean;
  /**
   * P8 (`SWITCH_PREDICT_ADAPTATION`; the P8 review's F2): the predicted press this run belongs to -- the token
   * `executeAction` was given, carried to every run it starts (a `CALL_ANIMATION` of the map's set, an
   * `EXECUTE_ACTION`) -- so a refusal drops the whole tree (`dropTree`).
   */
  tree?: object;
  /**
   * LATER 1038 (research 213 §2.2; reading, pending review): the player whose press started this run -- the context's
   * type-9 entry. `FUN_002b44e0` builds a switch program's context with types 3, 4 and 1 in its eight register
   * arguments and, when the presser's id (`+4`) is not negative, 9 and that id on the stack before the terminator
   * (0x2b45a8-0x2b45bc: `bltz` on the id, then `sd` of 9, the id and 0 at 0(sp), 8(sp) and 16(sp); the decompiler shows
   * the register arguments only, D:L156826-156838); a peer's copy of the press passes the presser it names
   * (D:L160543). The run `executeAction` starts for a press carries it, and so does the callee of a `CALL_ANIMATION`
   * whose flag bit 0 copies the context (`FUN_0025d5c0` D:L107577-107593; `callAnimation`, LATER 3178); without the bit
   * the callee has none, and a program's `EXECUTE_ACTION` names no player.
   */
  by?: number;
  /**
   * Lane SJ (`CALL_PLACE_POSITION_READING`; reading, pending review): the context's type-5 entry, a world position -- the
   * place a `CALL_ANIMATION` with flag 8 hands its callee (`FUN_0025d5c0` D:L107620-107646). A `FIRE_WEAPON` with flag 2
   * reads it (D:L107210-107228), and so does one at ROOT in a program with no root (`CALL_PLACE_ROOT_FIRE_READING`).
   * Absent for every other run.
   */
  position?: readonly [number, number, number];
};

/**
 * CALL_PLACE_POSITION_READING (lane SJ cards R1, R4, R5; research 174 section 10.8; reading, pending review): a
 * `CALL_ANIMATION` with flag 8 resolves the node at +10 (`FUN_0026f4e0`) and walks it and its parents (`FUN_00310980`
 * D:L212141-212148: each node's own matrix applied to the point by `FUN_00308640`, up to a type-6 node) from the origin:
 * the node's world position, here its placement's world matrix (`MapMeta.worlds`) and the nearest moved node over it
 * (`nodeMoved`), as `soundPlace` reads a node. That point goes to the callee as a type-5 context entry (D:L107641-107646;
 * `WorldRunContext.position`); it is not the callee's root: a callee's -7 answers the run's `+0x3c`, else its own root
 * reference (`FUN_0026f4e0` D:L118163-118176), so a rootless callee's -7 names no node. A `FIRE_WEAPON` with flag 2
 * adds the type-5 position to its offset (D:L107210-107228, `FUN_00272720` finds the entry by its type) before its node,
 * if one resolves, carries it (D:L107229-107233). The callee's own callees get no position: the copy of the running
 * context a call's flag 1 makes (D:L107577-107593) is not decoded. Supersedes the closed #848's reading of the same
 * calls (the callee rooted at the place node). MP61 and MP62's air strikes do not take this path: their
 * `knockdown_everything` fires with no flag 2 (LANE SJ-CARRY round 3's diagnostic); their rounds are
 * `CALL_PLACE_ROOT_FIRE_READING`'s.
 */
export const CALL_PLACE_POSITION_READING = 'flag 8: the place node world position, a type-5 entry a flag-2 FIRE_WEAPON adds' as const;

/**
 * CALL_PLACE_ROOT_FIRE_READING (LANE SJ-CARRY round 4; research 174 section 10.8): a `FIRE_WEAPON` at ROOT (-7), with no
 * flag 2 and no offset, in a program with no root (`Anim_Params` root 0), run by a `CALL_ANIMATION` with a place, goes
 * off at that place's world position (the run's `position`). PROVEN FOR THE CAPTURED ROUNDS by the capture
 * SUJO-STRIKE-r0004 (the original running, r0004): MP61's `knockdown_everything`, so called from `destroy_strike_1/2`,
 * born at astrike1 (375.00 52.00 1413.79), astrike2_1, the pigeon coop and astrike2_2. HOW the original's code gets
 * there is not read: by the reading of research 174 section 10.8 the command's -7 names nothing in such a callee and its
 * flags add no position. Held to exactly that shape; every other FIRE_WEAPON is as before. What would settle the
 * mechanism: the weapon's fire as `FUN_0025ccb0` calls it, read for where a round with no position goes.
 */
export const CALL_PLACE_ROOT_FIRE_READING = 'a rootless callee called with a place fires at ROOT from the place (proven: SUJO-STRIKE-r0004; the code path not read)' as const;

// The call-place offset placeholder is retired (the final read's F1, research 174 s10.8, s10.13): a call's flag 0x10 vector
// (`EffectOp` `call` `from`) starts the place's point and its flag 0x20 vector (`plus`) is added after
// (`FUN_0025d5c0` D:L107622-107636): `callPoint`, `nodePoint`.

/**
 * CALL_START_FRAME_READING (LANE SJ-CARRY round 5; research 174 section 10.8; LATER 2447 on this branch, filed on
 * agent/next as LATER 2449): a `CALL_ANIMATION` starts its callee in the tick it is called -- `callAnimation` ->
 * `runProgram`, whose `run.update(0)` runs the callee's timeless head at once. A KNOWN DEPARTURE in timing, named and
 * not corrected: against the capture SUJO-STRIKE-r0004 (the original running) MP61's strike is 2 to 3 frames early in
 * the room (access2 at 18.02 s against +543 ticks, 18.10 s; the rounds about 20.03 s against +604, 20.13 s), the waits
 * agreeing (540 and 600 frames). The original's start rule is NOT READ: the reading that would fit is a start deferred
 * to the next frame's update (research 89), one frame a call, which explains three of the four frames at +543 and four
 * of +604, not the fourth at +543. The dev-disc test's windows (17.5, 19.5, 24 s) cannot see it. Confidence: the lead
 * is measured against the capture (the capture's ticks, the room's times as the box reported them, not re-run here);
 * its cause a reading not yet made. The correction stays LATER (it moves every map's calls; a census first).
 */
export const CALL_START_FRAME_READING = 'a called program starts in the tick it is called (2-3 frames early against SUJO-STRIKE-r0004; the start rule not read)' as const;

/**
 * CALL_FREE_INSTANCE_READING (LANE SJ-CARRY round 3, named in round 5; research 174 sections 10.3 and 10.8; LATER 2441):
 * a `CALL_ANIMATION` starts its callee only on a free instance (`instanceFree`): `CZAnim::GetAvailable` (`FUN_00270ef0`
 * D:L119142-119216) gives none while the animation runs unless its `Anim_Params` flags carry the copy bit 0x80, and
 * then under `(flags & 0x7ffff) >> 13` live copies (0: no limit). Confidence: PROVEN FOR THE CAPTURED STRIKES by
 * SUJO-STRIKE-r0004 (Whiskey re-picked at +5 s and +17 s: one round, one change of access2); the rule as it reaches
 * every other map's calls is a reading, pending review (EVERY MAP: `zzSujoCensus.devdisc.test.ts` prints each callee's
 * copy bit).
 */
export const CALL_FREE_INSTANCE_READING = 'a call starts its callee only on a free instance: no second start without the copy bit 0x80 (FUN_00270ef0)' as const;

/** LATER 782: a node's frame where the meta holds none (a map built by hand). */
const IDENTITY16: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A map with no metadata (a hull built by hand): no actions, no instances, nothing initially inactive. */
export function bareMeta(stem = ''): MapMeta {
  return { stem, actions: [], instances: [], instanceByPath: new Map(), initial: [], diagnostics: [] };
}

/**
 * A room's own copy of a hull (MAP-02; `match/src/server.ts` `forkSimMap`, `./net/loopback` `simMapOfLoaded`): its own
 * owners -- whose flags the room's world turns -- and its own points -- which the room's doors turn -- and the packed
 * fields copied too. Build the room's grid off the copy (`groundGrid`): the grid links the owner objects themselves.
 * The map's default soil rides the copy (FLE-2, as `packGround` carries it): a byte-0 floor stands a body at the floor +
 * that soil's `FOOT_STEP_OFFSET` (`FUN_0059b440` D:L456513-456523; byte 0 the map's default, `FUN_002ddc30` D:L181208).
 * Dropped, the room's bodies stood 0.8 over the page's on a GRASS / SNOW map's byte-0 floors, and the page's reconcile
 * and its own floor pick fought every tick (the owner's MP5 feet shake, 2026-11-24; `test/forkGroundSoil.test.ts`).
 */
export function forkGround(g: GroundData): GroundData {
  return {
    grid: { ...g.grid }, owners: g.owners.map((o) => ({ ...o })), points: Float32Array.from(g.points), fields: Uint32Array.from(g.fields),
    ...(g.defaultMaterial !== undefined ? { defaultMaterial: g.defaultMaterial } : {}),
  };
}

/**
 * A Forge layout's own self-starting script (`./forge/placedAccess`: the map script `forge_map_script`, an effect
 * object's `forge_object_<n>`). FORGE_SCRIPT_ACTIVE_ADAPTATION (the Forge's owner (crispy, OT.R112), 2026-11-13: "when I have a hide in a sequence
 * ... it doesn't work"; a browser adaptation, FG.R2): an autostart runs for the drawing (`display`, PF.R26), where a hide
 * only takes back what the run itself showed -- the disc's ambients never hide a node -- so a script's Hide of a prop
 * did nothing. A Forge script's Show and Hide turn the node's own flag instead, as `FORGE_SCRIPT_VALVE_ADAPTATION` keeps
 * its flags: every page runs the same script from the round's start (its random draws the autostarts' seeded ones). A
 * disc program's autostart is as before.
 */
// The program's own name is its main's (`scriptPrograms`: `<name>_run`) -- `forge_map_script_run`, `forge_object_<n>_run`.
export const isForgeOwnScript = (name: string): boolean => /^forge_(map_script|object_\d+)_run$/.test(name);

/** A Forge switch's own valve or a script's flag (`./forge/placedAccess`: `forge_switch_<n>_valve`, `forge_flag_<name>`). */
export const isForgeScriptValve = (name: string): boolean => /^forge_switch_\d+_valve$/.test(name) || name.startsWith('forge_flag_');

export class WorldState {
  /** Each node's own flag, by path; a path not here is active (every node carrying polygons is, research 23 s1.1). */
  private readonly own = new Map<string, boolean>();
  /** The own flags after `applyInitial` (`InstanceState.initial`); empty before it. */
  private readonly initialOwn = new Map<string, boolean>();
  /** What `save` kept: the saved references' own flags (bit 28). */
  private saved = new Map<string, boolean>();
  /** Each owner's flag word as the hull had it, for setting bit 0 back on it. */
  private readonly base: (number | undefined)[];
  private readonly valves = new Map<string, number>();
  private readonly used = new Set<number>();
  /** LATER 976: each action's completed runs this round (`+0x3e`, `LAB_002b46d0`), for a `one_shot` record's refusal. */
  private readonly completed = new Map<number, number>();
  private readonly hooks: WorldHooks[] = [];
  /** The moved nodes (`nodeMoved`): a path's move from its rest, row-major. */
  private readonly moves = new Map<string, number[]>();
  /** The nodes a program holds at the camera (`SCENE_SOUND_CAMERA_NODE_PLACEHOLDER` (2)); built at the first sound. */
  private followers: readonly string[] | null = null;
  /** MAP-06: the scene programs running (a death's sequence, an action's animation), with the action each runs for. */
  private runs: { run: EffectRun; action: number }[] = [];
  /** MAP-06: the map's destructibles and programs (`MapMeta.scene`; none on a map built by hand). */
  readonly scene: SceneMeta;
  /** MAP-06 (`./sceneHealth`): the scene objects' health, reset with the geometry. */
  readonly health: SceneHealth;
  /** XR-04 (`DEBRIS_NODE_READING`): the nodes a reference saves the parent of -- never turned on by a silent run. */
  private readonly debris: ReadonlySet<string>;
  /** PB-9b: the nodes a display run (`runDisplay`) has drawn on, which the world's own flags leave off. */
  private readonly displayed = new Set<string>();
  /** DF-6 (`INVALIDATE_ANIMATION_READING`): the animations invalidated this round, by name (case aside); none after the reset. */
  private readonly invalidated = new Set<string>();
  /** PB-9b: each node's last opacity a program wrote (the `opacity` hook's, `WorldView.setNodeOpacity`'s): `basePulse`. */
  private readonly opacities = new Map<string, number>();
  /**
   * LATER 782 (`SCENE_PROFILE_MOTION_READING`): each node's own translation as a program's stroke set it, by path; a path
   * not here stands at its own matrix's (`MapMeta.motion.frames`). Kept across the reset: no reference of the shore saves
   * a transform (research 387 §12.7).
   */
  private readonly translations = new Map<string, Vec3>();
  /** CMD26-MOTION (`SI_SCRIPT_MOTION_PLACEHOLDER`): each node's own rotation as a command 26 last wrote it, by path. */
  private readonly rotations = new Map<string, SiQuat>();
  /**
   * LATER 1952 batch 5c (DEBRIS_SETUP_ROTATION_READING): a page run's part-fly set-up per node -- the world rotation a
   * rotate (19, flags 0) gave it from its reference, and whether an `OBJECT_ADD_CHILD` (53) made it a child of the map's
   * root -- read by `flightBegin`; an `OBJECT_DELETE_CHILD` (54) starts it afresh; the round's reset clears it.
   */
  private readonly setups = new Map<string, { basis: SiQuat | null; rows: readonly number[] | null; worldChild: boolean }>();
  /** CMD26-MOTION: the nodes a command 26 has posed (their translation in `translations`, their rotation in `rotations`). */
  private readonly posed = new NodePathSet();
  /** CMD26-MOTION: each scene program's set's SoftImage scripts (`SceneProgram.scripts`), built at the first command 26. */
  private scriptsBy: WeakMap<EffectProgram, readonly (SiScript | null)[]> | null = null;
  /** LATER 951 (`CAMERA_NODE_READING`): the camera's world place as the page last set it (`setCamera`), or null (none). */
  private camera: Vec3 | null = null;
  /**
   * LATER 782 (`SCROLL_MOTION_PLACEHOLDER`): each scrolled node's texture offset, in 1/4096ths (the steps `FUN_003bfee0`
   * adds to its visuals' vertices). Kept across the reset: the round's reset (`FUN_002ac0e0` D:L151976-151991) restores a
   * node only through what a reference saved (`FUN_0026c4f0`, `FUN_0026b430` D:L115690-115721; research 209): its
   * active state, parent, translation and rotation, as `FUN_0026b5e0` D:L115740-115807 saves them -- never a visual's
   * vertices, so the stepped texture coordinates stand [reading, under research 209's `WORLD_RESET_SAVED_READING`: the
   * rest of `FUN_002ac0e0`'s calls are not read for a vertex rebuild; research 387 s12.7].
   */
  private readonly uvOffsets = new Map<string, [number, number]>();
  /** P8's review F2: per predicted press (`WorldRunContext.tree`), each node's opacity before its runs first wrote it. */
  private readonly treeOpacity = new WeakMap<object, Map<string, number | undefined>>();
  /**
   * Protocol 24 (`SCENE_PRESENTATION_JOURNAL_ADAPTATION`): the page's private valves of its aircraft presentation trees
   * (`presentationValves`), whether this world is a page's for them (`presentationPage`), the drawing those trees changed
   * before they first wrote it (`presentationPoses`, `presentationDisplay`), whether a reconstruction is running
   * (`hydratingPresentation`: no one-shot sound, no particle, no common effect), and the journal of running action trees
   * (`presentationActions`: an id, the action, its age, the valves it started from, its tree token).
   */
  private readonly presentationValves = new Map<string, number>();
  private readonly presentationPoses = new Map<string, { translation?: Vec3 | null; rotation?: SiQuat | null; posed: boolean }>();
  private readonly presentationDisplay = new Map<string, boolean>();
  private presentationPage = false;
  private hydratingPresentation = false;
  private presentationSerial = 0;
  private readonly presentationSeen = new Set<number>();
  /** Protocol 24: the round (the room's epoch) the journal held is of, or null before a room named one (`presentationRound`). */
  private presentationEpoch: number | null = null;
  /** `aircraftNodes`' answer, computed once: the programs are the map's. */
  private aircraft: ReadonlySet<string> | null = null;
  /** The aircraft the room's state last laid has on (`apply`): drawn only while a tree of this page shows them (`heldBack`). */
  private readonly roomAircraft = new Set<string>();
  private readonly presentationActions: { id: number; action: number; age: number; valves: [string, number][]; tree: object }[] = [];
  /**
   * SUP-03: the deaths run with `skip_effects` reading 1 (`SceneRunContext.silent`): the room's world
   * (`ROOM_SKIP_EFFECTS_READING`); a page's runs its effects (false).
   */
  skipEffects = false;
  /**
   * AS-1 (research 237 §0.2): the page runs each autostart program after the opening fold (`startAutostarts`) -- the
   * set's start, `FUN_0026c600` D:L116360-116372, starting each animation the gate passes (`AUTOSTART_INITIAL_READING`,
   * research 115 R115.6's reading). The room leaves this unset -- the wire stays the opening state.
   */
  runAutostartPrograms = false;
  /**
   * FORGE_SCRIPT_ROOM_ADAPTATION (the Forge's owner (crispy, OT.R112), 2026-11-13: a map script's Hide "still doesn't work"; a browser adaptation,
   * FG.R2): the room runs a Forge layout's own self-starting scripts (`isForgeOwnScript`), as it runs a switch's press,
   * so their Show, Hide and blasts are the round's -- a page's own Hide was laid over by the room's next state
   * (`apply`). The room runs no disc autostart (`runAutostartPrograms` stays false there).
   */
  runForgeScripts = false;
  /**
   * The unit draw those programs' `RANDOM_WEIGHT` and ranged `WAIT`s take (`FUN_0025dcf0` D:L107783-107792, `rand() /
   * 2^31`). A page's presentation run draws `presentationRandom`; any other run `WORLD_RANDOM_FIXED_READING`.
   */
  autostartRandom: () => number = Math.random;
  /** LATER 1952 batch 5: a page flight's own draws (each console draws its own: the flight is presentation). */
  flightRandom: () => number = Math.random;
  /**
   * The rendered round's finding 2 (research 174 s10.13): the unit draw a page's PRESENTATION run of a disc program (the
   * room's program played back on the page, PF.R26: it turns no node and sets no valve) takes for its `RANDOM_WEIGHT` --
   * each console draws its own (`FUN_0025dcf0` D:L107790-107791) -- so a strike's radio says any of its three lines. Any
   * other run keeps `WORLD_RANDOM_FIXED_READING`: the room's world, and (Codex C85 (e)) a Forge script's presentation,
   * which writes its own valves on the page.
   */
  presentationRandom: () => number = Math.random;
  /**
   * LATER 409 F1: the effect runner's ambient effects (`EffectData.ambient`, lower case) -- the autostarts it plays,
   * found by `effectData.ts` `draws` over the map's set and the effect library (a `CALL_ANIMATION` into the common set
   * that draws). Null until the page hands them over (`setAmbient`); meanwhile the map's own programs decide
   * (`drawsAmbient`), which cannot see a library call.
   */
  private ambient: ReadonlySet<string> | null = null;

  constructor(readonly meta: MapMeta, readonly ground: GroundData, readonly grid: Grid, hooks?: WorldHooks) {
    this.base = ground.owners.map((o) => o.flags);
    if (hooks) this.hooks.push(hooks);
    this.scene = meta.scene ?? { destructibles: [], programs: [] };
    this.health = new SceneHealth(this.scene.destructibles, this);
    this.debris = new Set(meta.initial.filter((e) => e.saveParent).map((e) => e.path));
  }

  private resets_ = 0;
  /**
   * LATER 1784: how many times `reset` has run -- so a page that flew a display (`./netPage`'s chopper) tells a world reset
   * under it (a replay seek, `./replay/replayClient` `seek`) from one kept. An instrument: no behaviour of its own.
   */
  get resets(): number {
    return this.resets_;
  }

  /** `Grid.revision`: what the cached readers compare against. */
  get revision(): number {
    return this.grid.revision;
  }

  /** Whether the node at `path` is active: its own flag and every ancestor's (`under`). */
  isActive(path: string): boolean {
    return activeIn(this.own, path);
  }

  /**
   * Sets the node at `path` active or not -- its own flag: every owner and placement under it follows (`under`: the
   * path, `path/`, `path=`), a descendant turned off on its own staying off. False when its flag already was `on`.
   */
  setActive(path: string, on: boolean): boolean {
    if ((this.own.get(path) ?? true) === on) return false;
    const was = new Map(this.own);
    this.own.set(path, on);
    this.sync(was, [path]);
    return true;
  }

  /**
   * zAnim's initial state (`FUN_0026b5e0` D:L115740-115750; `MapMeta.initial`): the bit-31 nodes made inactive, then the
   * bit-28 nodes' state saved (`save`). Called once, before the first spawn.
   */
  applyInitial(): void {
    const was = new Map(this.own);
    const changed: string[] = [];
    for (const e of this.meta.initial) {
      if (!e.deactivate || this.own.get(e.path) === false) continue;
      this.own.set(e.path, false);
      changed.push(e.path);
    }
    this.initialOwn.clear();
    for (const [path, on] of this.own) this.initialOwn.set(path, on);
    this.save();
    this.sync(was, changed, changed.length > 0);
    if (this.runAutostartPrograms || this.runForgeScripts) this.startAutostarts();
  }

  /** Saves the active state of every node a reference saves (bit 28; `FUN_0026b5e0`) -- a library part's too (LATER 1805). */
  save(): void {
    this.saved = new Map(this.meta.initial.filter((e) => e.saveActive).map((e) => [e.path, this.own.get(e.path) ?? true]));
  }

  /**
   * The round's reset (`FUN_002ac0e0` D:L151976-151991): the saved nodes back to their saved state (`FUN_0026b430`,
   * WORLD_RESET_SAVED_READING), the action valves to 0, the running animations stopped and the uses cleared
   * (`FUN_002b5510` D:L157445-157456), the health with them (MAP-06: `FUN_00273960`, `FUN_00273ee0`); the revision
   * moves whatever changed. Then, as the original starts the sets again after its restore, every autostart's opening
   * `OBJECT_ACTIVE_STATE` commands are re-applied in order (`MapMeta.autostart`, `./mapMeta` `AUTOSTART_RESET_READING`):
   * a node no reference saves (MP73's `radio_call`, `chopper1`) is set as the restarted animation sets it.
   */
  reset(): void {
    this.resets_++;                          // LATER 1784: counted (`resets`)
    const shown = [...this.displayed];       // what display and aircraft runs have drawn: put back below, once the flags are the opening's
    // PB-9b: the running animations stopped first, as `FUN_002232a0` stops the sets (`FUN_0026c2e0`, D:L75851-75866)
    // before the saved references come back -- each stop runs its cleanup (`EffectRun.stop`): a base's pulse turns its
    // outline off.
    for (const r of [...this.runs]) r.run.stop();
    // R617 (2), WORLD_RESET_DROPS_SLOTS_ADAPTATION: the voices the stopped runs released (no 0x200) are dropped before the
    // sets start again. The page's join runs the world twice (the welcome's, then the round's reset) where the original
    // opens the level once; and from a round's screens on, the original's stop-all has dropped them already. Without
    // this the restarted program's voice doubles the released one (MP10 / MP11 / MP73's choppers).
    for (const [key, name] of this.released) for (const h of [...this.hooks]) h.soundSlot?.(key, 'stop', name, null, 1);
    this.released.clear();
    this.deferredStarts = [];
    this.displayed.clear();
    this.setups.clear();
    this.roomAircraft.clear();
    this.unpose();
    const was = new Map(this.own);
    const changed: string[] = [];
    for (const [path, on] of this.saved) {
      if ((this.own.get(path) ?? true) === on) continue;
      this.own.set(path, on);
      changed.push(path);
    }
    // W0 (`./mapMeta` AUTOSTART_RESET_READING): the sets started again -- each autostart's opening commands, in order.
    for (const { path, on } of this.meta.autostart ?? []) {
      if ((this.own.get(path) ?? true) === on) continue;
      this.own.set(path, on);
      changed.push(path);
    }
    // GAME_VALVES_KEPT_ADAPTATION: the game's round valves told by the room stay; the rest cleared.
    const keep = [...this.kept].flatMap((n) => (this.valves.has(n) ? [[n, this.valves.get(n)!] as const] : []));
    this.valves.clear();
    this.presentationValves.clear(); this.presentationActions.length = 0;       // protocol 24: the journal is the round's
    this.presentationPoses.clear(); this.presentationDisplay.clear();
    this.presentationSeen.clear(); this.presentationSerial = 0; this.presentationPage = false;
    for (const [n, v] of keep) this.valves.set(n, v);
    this.used.clear();
    this.completed.clear();                  // LATER 976: `+0x3e` cleared at the round (D:L157454)
    this.invalidated.clear();                // DF-6: the sets' start clears +0x34 bit 0 (INVALIDATE_ANIMATION_READING)
    this.runs = [];
    this.health.reset();
    this.sync(was, changed, true);
    // `sync` tells the drawing only of flags that CHANGED: a node a run had drawn whose flag was off already (a page that
    // slept through a strike's end) would stay drawn with nothing left to move it.
    for (const path of shown) this.display(path, false);
    // AS-1: the sets started again (`FUN_0026c600`), the page's programs with them. The opening commands above are the
    // room's; the programs are not (`runAutostartPrograms`) -- but a Forge layout's own scripts are (`runForgeScripts`).
    if (this.runAutostartPrograms || this.runForgeScripts) this.startAutostarts();
  }

  /** An action valve's value (the short at `CValve+4`); 0 when never set. */
  valve(name: string): number {
    return this.valves.get(name) ?? 0;
  }

  /**
   * The game's own round valves (`./gameValves`: `mp_game_type`, `player_team`, `mp_bomb` ...), each written from the
   * room's facts and kept across the round's reset (`reset` clears the action valves): GAME_VALVES_KEPT_ADAPTATION (the
   * owner, 2026-11-13: "a lot of game valves values are wrong or not updating"; a browser adaptation, FG.R2) -- the
   * game's `objectives` writes them again at each round's start; here no script does, so a value told once (the game
   * type, at the welcome) was 0 from the first round's reset on.
   */
  setKeptValve(name: string, v: number): void {
    // PR #5 B2 (simulation track; the planner's default in the form of the owner's B1 ruling, "a Forge map loses nothing
    // by it"): only a world that runs a Forge layout's own program (`./effectRunner` `isForgeScriptProgram`) takes them.
    // On any other world a disc program testing one (`objectives`, research 192 s2) reads 0, as before the PR.
    // A damage trigger's program sits on its destructible, not among the programs (`./forge/placedAccess`; B2 review F1).
    const forge = this.scene.programs.some((p) => isForgeScriptProgram(p.program.name))
      || this.scene.destructibles.some((d) => isForgeScriptProgram(d.program.name));
    if (!forge) return;
    this.kept.add(name);
    this.setValve(name, v);
  }
  private readonly kept = new Set<string>();

  setValve(name: string, v: number): void {
    this.valves.set(name, v);
  }

  /**
   * Whether the action was used this round (`FUN_002b5510`'s round reset clears it): the room marks a switch's use, and it
   * means two things. (1) The record SCORED this round -- the original's `+0x3f` bit 1, which stops a second score only
   * (`FUN_002bb5b0` D:L160627-160646; research 174), never a second use. (2) A FORGE switch's once-a-round use
   * (USED_SWITCH_PROMPT_ADAPTATION, the owner's, FG.R2). A disc switch's second use is the original's to allow (LATER 976):
   * refused only while its program runs, or for a `one_shot` record after a completed run (`executeAction`); most end their
   * own use by turning their node off, so the pick finds nothing, but MP73's radios turn back on (35.5 s after the call, research 174 section 11.8) and are called again.
   */
  actionUsed(id: number): boolean {
    return this.used.has(id);
  }

  /**
   * LATER 976: why action `id` may not be used now, or null -- `FUN_002b46f0` (r0001, D:L156872-156887; r0004 0x2b6160, the same
   * rule on `+0x43` / `+0x42`: the 976 delta review's decode), the gate the press path
   * asks (`FUN_00592d50` D:L452009) and the door pick reads (`./doors`): 'busy' while its program runs (`+0x10`); 'used' for
   * a `one_shot` record once a run has completed (bit 3 with `+0x3e`; r0004 `+0x43` / `+0x42`), and for a used Forge switch
   * (USED_SWITCH_PROMPT_ADAPTATION). The valve's lock (99) is the pick's own test (`actionAtPick`).
   * RADIO_SAME_ROW_BUSY_READING (research 174 section 11.8): so MP73's row just called stays 'busy' past its radio's return.
   */
  actionRefusal(id: number): 'busy' | 'used' | null {
    const a = this.meta.actions[id];
    if (!a) return null;
    if (this.runs.some((r) => r.action === id && !r.run.finished)) return 'busy';
    if (a.oneShot && (this.completed.get(id) ?? 0) > 0) return 'used';
    if (isForgeScriptValve(a.valve) && this.used.has(id)) return 'used';
    return null;
  }

  /**
   * LATER 976: each action's run that ended -- of itself or stopped (`STOP_ANIMATION` -> `FUN_0026ff20(.., 5)`,
   * D:L118878, which runs the end callback, D:L118599-118601) -- counts once (`LAB_002b46d0` adds 1 to `+0x3e`; r0004 0x2b6100 adds 1 to
   * `+0x42`), for a `one_shot` record's refusal. r0004's end callback also re-runs a NETWORKED use refused while the
   * program ran (research 213 s4, the deferred use: not built). A run a page drops (`dropTree`, a browser adaptation) does not. Whether the original counts
   * a run ended by its FAIL command is unread; the port counts it (it is `finished`).
   */
  private countCompleted(): void {
    for (const r of this.runs) if (r.run.finished && r.action >= 0) this.completed.set(r.action, (this.completed.get(r.action) ?? 0) + 1);
  }

  markUsed(id: number): void {
    this.used.add(id);
  }

  /** MAP-03's wire: every placed node whose own flag differs from its flag after `applyInitial`, in id order. */
  states(): InstanceState[] {
    const paths = new Set([...this.own.keys(), ...this.initialOwn.keys()]);
    const out: InstanceState[] = [];
    for (const path of paths) {
      const active = this.own.get(path) ?? true, initial = this.initialOwn.get(path) ?? true;
      if (active === initial) continue;
      const id = this.meta.instanceByPath.get(path);
      if (id !== undefined) out.push({ id, path, active, initial });
    }
    return out.sort((a, b) => a.id - b.id);
  }

  /**
   * A server's states (MAP-03's `applyWire`; `states()`'s list): each listed instance's own flag as listed, every other
   * node's back at its flag after `applyInitial` -- the list is the whole of how the world differs from its opening.
   * A live destructible whose target this turns off died in the room (`SCENE_DEATH_ON_WIRE_READING`; one a target, none
   * under another dead one's target): spent here, its death's sequences run for their effects once -- unless `silent`,
   * the game's `skip_effects` (a joiner's state); a spent one whose target it turns back on is whole again.
   */
  apply(states: readonly { id: number; active: boolean }[], silent: boolean): void {
    const want = new Map(this.initialOwn);
    for (const s of states) {
      const path = this.meta.instances[s.id]?.path;
      if (path !== undefined) want.set(path, s.active);
    }
    // SUP-02 (SCENE_DEATH_ON_WIRE_READING): the live destructibles before the room's state is laid on.
    const live = this.scene.destructibles.filter((d) => !this.health.isSpent(d.id) && this.isActive(d.targetPath));
    const gone = this.scene.destructibles.filter((d) => this.health.isSpent(d.id) && !this.isActive(d.targetPath));
    // JOIN_SILENT_READING on an aircraft (research 174 s11.7): the room's flag is taken, its drawing is the page's own tree's.
    this.roomAircraft.clear();
    for (const path of this.aircraftNodes()) if (want.get(path) === true) this.roomAircraft.add(path);
    this.lay(want);
    for (const d of gone) if (this.isActive(d.targetPath)) this.health.revive(d.id);
    // The room ran one death where several records' targets went off: one a distinct target (the first record bound to
    // it, `SceneHealth.at`'s pick), none for a record whose target is under another's, and none for a record whose
    // animation another's death runs as a program (MP7's `ant_base1` calls `spinner_hit`; its record is not spent).
    const off = live.filter((d) => !this.isActive(d.targetPath));
    const called = new Map(off.map((d) => [d.id, this.runsOf(d.program)]));
    const died = off.filter((d, i) => off.findIndex((e) => e.targetPath === d.targetPath) === i
      && !off.some((e) => e.targetPath !== d.targetPath && under(d.targetPath, e.targetPath))
      && !off.some((e) => e !== d && called.get(e.id)!.has(d.anim.toLowerCase())));
    // PF.R26: the page's run is presentation only (`SceneRunContext.presentation`): nothing to lay back afterwards.
    for (const d of died) this.health.takeDeath(d.id, !silent);
  }

  /**
   * The caller gone, or under a new number (research 174 section 10.15; reading, pending review): every running program
   * that carries the presser `from` carries `to` from here, or nobody (null). A leaver's id finds no player at a later
   * launch (r0001 `FUN_005998b0` D:L455524, `FUN_0025ccb0` D:L107283-107300; r0004 `FUN_0059f3b0` D4:L496543,
   * D4:L113626-113642), so his programs run on as ones nobody pressed. The room's to call (match `room.ts`).
   */
  rebindPresser(from: number, to: number | null): void {
    for (const { run } of this.runs) {
      const ctx = run.context as WorldRunContext;
      if (ctx.by !== from) continue;
      if (to === null) delete ctx.by; else ctx.by = to;
    }
  }

  /**
   * The animations a program runs, at any depth, by lower-case name: its `CALL_ANIMATION`s and its `EXECUTE_ACTION`s'
   * (the action whose valve it names, its first animation: `executeAction`).
   */
  private runsOf(program: EffectProgram): Set<string> {
    const out = new Set<string>();
    const walk = (p: EffectProgram): void => {
      for (const seq of p.sequences) {
        for (const op of seq.ops) {
          let name: string | undefined;
          if (op.op === 'call') name = op.anim;
          else if (op.op === 'executeAction') name = this.meta.actions.find((a) => a.valve.toLowerCase() === op.anim.toLowerCase())?.anims[0];
          if (name === undefined || out.has(name.toLowerCase())) continue;
          out.add(name.toLowerCase());
          const lib = this.program(name);
          if (lib) walk(lib.program);
        }
      }
    };
    walk(program);
    return out;
  }

  /** The own flags made `want`'s (absent: on), the drawing and the revision told of what changed. */
  private lay(want: ReadonlyMap<string, boolean>): void {
    const was = new Map(this.own);
    const changed: string[] = [];
    for (const path of new Set([...this.own.keys(), ...want.keys()])) {
      const on = want.get(path) ?? true;
      if ((this.own.get(path) ?? true) === on) continue;
      this.own.set(path, on);
      changed.push(path);
    }
    if (changed.length) this.sync(was, changed);
  }

  /**
   * MAP-03's wire (protocol 10, `./net/protocol` `EnvWire`): the world for a welcome or a snapshot -- the revision, the
   * round epoch the room names (`Room.roundSerial`), and the WHOLE of `states()` (never a delta: `apply` takes its list
   * as the whole difference, research 209 s8).
   */
  wireAll(epoch = 0): EnvWire {
    return { revision: this.revision, epoch: epoch & 0xffff, states: this.states().map((s) => ({ id: s.id, active: s.active })) };
  }

  /** A room's `EnvWire` laid on this world (`apply`; `silent` the game's `skip_effects`). The epoch is the caller's to check. */
  applyWire(env: EnvWire, silent: boolean): void {
    this.apply(env.states, silent);
  }

  /** One step of the world's running programs (MAP-06: the deaths' sequences, the actions' animations). */
  step(dt: number): void {
    for (const a of this.presentationActions) a.age += dt;      // protocol 24: the journal's ages, on the world's clock
    // FORGE_SCRIPT_START_AFTER_HUD_ADAPTATION: the Forge programs the round's reset started, now the HUD's round has.
    if (this.deferredStarts.length) { const starts = this.deferredStarts; this.deferredStarts = []; for (const s of starts) s(); }
    for (const r of [...this.runs]) r.run.update(dt);
    this.countCompleted();
    this.runs = this.runs.filter((r) => !r.run.finished);
  }

  /**
   * V13-3c (`SCENE_DEATH_ON_WIRE_READING` 'targetOffOrTold'): a death the room told (`sceneDeath`; a joiner's welcome's
   * `sceneDead`, `silent`): the record spent and, unless silent, its sequences run for presentation
   * (`SceneHealth.takeDeath`, PF.R26). False when it was spent already -- the state's inference took it first, or the
   * room told it twice.
   */
  takeDeath(id: number, silent: boolean): boolean {
    return this.health.takeDeath(id, !silent);
  }

  /** `SceneHealth`'s: a death this world decided and ran (`WorldHooks.died`). */
  diedHere(id: number): void {
    for (const h of [...this.hooks]) h.died?.(id);
  }

  /**
   * Whether the node at `path` is drawn: active (`isActive`) at or above it (since LATER 1952 batch 5 a death's motion
   * flies the node rather than taking it from the drawing).
   */
  drawn(path: string): boolean {
    return this.isActive(path);
  }

  /** Whether a scene program is running (a death's sequence, an action's animation). */
  get busy(): boolean {
    return this.runs.some((r) => !r.run.finished);
  }

  /** The set's program by name (case aside): the first of the name (`MapMeta.scene`). */
  program(name: string): SceneProgram | undefined {
    const n = name.toLowerCase();
    return this.scene.programs.find((p) => p.program.name.toLowerCase() === n);
  }

  /**
   * Starts a scene program with its context (`FUN_00272bb0`): its timeless head runs now, as the game's first tick, the
   * rest at `step`. `action` is the `MapMeta.actions` index it runs for (`executeAction`), -1 for none. Null, and
   * nothing run, when the program was invalidated this round (`INVALIDATE_ANIMATION_READING`: `FUN_00270ef0` D:L119142).
   */
  runProgram(program: EffectProgram, ctx: WorldRunContext, action = -1): EffectRun | null {
    if (this.invalidated.has(program.name.toLowerCase())) return null;
    const run = new EffectRun(program, this.sceneHost, ctx);
    this.runs.push({ run, action });
    run.update(0);
    return run;
  }

  /**
   * PB-9b (research 284 s3, s8; ruling PB2.R5): a program of the set run for the page's drawing alone -- the bases'
   * `pulse_terrorist` / `pulse_seal`, which the map's `objectives` calls on the bomb's pickup (`./bombPage` `worldPulse`).
   * Its `OBJECT_ACTIVE_STATE` draws its node (`visible`) and leaves the world's own flags -- the wire's state, the
   * room's -- as they are; its `OBJECT_OPACITY_FROM_TO` reaches the `opacity` hook. Its references are placed over the
   * world (`placeRefs`, no scope). False when the set has no program of the name (a Breach map's `pulse_seal`: nothing
   * drawn, research 284 s5) or one of it still runs: a call of a running animation starts none (`FUN_002734b0`
   * D:L120717-120801, `FUN_00270ef0` D:L119201). Presentation only: the room runs none (`ROOM_SKIP_EFFECTS_READING`).
   * BASE_PULSE_MISSING_CALL_READING (research 284 s5, s7; a note, no constant): a Breach map's `bomb_owner == 2` pickup
   * calls the `pulse_seal` its set lacks; read as nothing drawn -- the false return here -- `FUN_0025d5c0`'s miss path
   * (D:L107485ff) not read.
   */
  runDisplay(name: string, elapsedS = 0, game?: ReadonlyMap<string, number>): boolean {
    const lib = this.program(name);
    if (!lib || this.running(name)) return false;
    const nodes = placeRefs(this.meta, lib.program.nodes, lib.search, lib.program.root, null, lib.parents);
    // DF-6 review F2: an animation invalidated this round starts nothing (INVALIDATE_ANIMATION_READING): false.
    // R77 (MAPSCHOPPER F1): `game` -- the room's round valves for this run alone (`SceneRunContext.game`): MP53's
    // `chopper_rescueN` branches on `mp_round_count` (r0004 `FUN_002a8e80` D4:L157921-157925, the game's zero-based count of
    // rounds played, written for every map), which a disc world's store never takes (`setKeptValve`). Absent: as before.
    const run = this.runProgram(lib.program, { root: nodes[lib.program.root] ?? null, nodes, caller: null, valve: null, silent: false, display: true, ...(game ? { game } : {}) });
    // CHOPPER_JOIN_STEP_ADAPTATION (seat-maps, item 4; `elapsedS` 0 -- every caller before it -- changes nothing): that run
    // alone stepped on by `elapsedS` in CHOPPER_JOIN_STEP_S frames, so a late joiner's chopper samples its flight at the
    // call's time (command 26's pose is closed form) and, past its end, has called `chop_hover`.
    for (let t = 0; run && t < elapsedS && !run.finished; t += CHOPPER_JOIN_STEP_S) run.update(Math.min(CHOPPER_JOIN_STEP_S, elapsedS - t));
    return run !== null;
  }

  /**
   * PB-9b's development read (`./hook` `ViewerHook.basePulse`; an instrument, no behaviour): the display runs going now
   * (`runDisplay`: the bases' pulse), by program name, and each node a display run draws now (`display`) at the last
   * opacity a program wrote it. Empty after a drop (the stop's cleanup turns the outline off) and after the reset.
   */
  basePulse(): { running: string[]; opacity: Record<string, number> } {
    const running = this.runs.filter((r) => !r.run.finished && (r.run.context as WorldRunContext).display === true).map((r) => r.run.program.name);
    const opacity: Record<string, number> = {};
    for (const path of this.displayed) { const f = this.opacities.get(path); if (f !== undefined) opacity[path] = f; }
    return { running, opacity };
  }

  /**
   * The forge's placed plant sites' outlines (`./forge/siteOutlines`; a browser adaptation, FG.R2): a node no program of
   * the set names, drawn on or off for the page alone (no world flag of its own: the map's scene does not hold it). What
   * `./bombPage` `worldPulse` drives where the map's `objectives` has no outline of its own to light.
   */
  displayNode(path: string, on: boolean): void {
    if (on) this.displayed.add(path); else this.displayed.delete(path);
    this.emit(path, on);
  }

  /** `displayNode`'s opacity: the node's opacity now, as a display run's `OBJECT_OPACITY_FROM_TO` writes it. */
  displayOpacity(path: string, opacity: number): void {
    this.opacities.set(path, opacity);
    for (const h of [...this.hooks]) h.opacity?.(path, opacity);
  }

  /** LATER 782: the node's own translation as a stroke last set it (`SCENE_PROFILE_MOTION_READING`), or null (none ran). */
  nodeTranslation(path: string): Vec3 | null {
    const t = this.translations.get(path);
    return t ? [...t] : null;
  }

  /**
   * LATER 951 (`CAMERA_NODE_READING`, `SCENE_TRANSLATE_TICK_ORDER_READING`): the camera's world place this frame, set by
   * the page before the world's step -- what a program's node named `camera` stands at. A world never given one (the
   * room's, a test) holds no node at the camera.
   */
  setCamera(eye: Vec3, turn: ArrayLike<number> | null = null): void {
    this.camera = [eye[0], eye[1], eye[2]];
    // LATER 1183: the camera's world matrix (column-major, as three's `matrixWorld.elements`), for its 3x3; null, none.
    this.cameraTurn = turn ? [turn[0]!, turn[1]!, turn[2]!, turn[4]!, turn[5]!, turn[6]!, turn[8]!, turn[9]!, turn[10]!] : null;
  }

  /**
   * LATER 1246 (`./cameraEffects`): this world's node `camera_effects`, which `camera_jiggle` turns and the page's camera
   * reads once this world starts its autostarts (`publishCameraEffects`; the room's world never does).
   */
  readonly cameraEffects = new CameraEffects();

  /** LATER 1246: a command of `JIGGLE_PROGRAM` on its `camera_effects`, in a run that is not silent (not the room's). */
  private jiggles(program: EffectProgram, node: number, ctx: WorldRunContext): boolean {
    // Protocol 24 (the fourth fresh review's F7): an aircraft rebuild shakes no camera for a past moment.
    return !ctx.silent && !this.hydratingPresentation && program.name === JIGGLE_PROGRAM && program.nodes[node]?.toLowerCase() === CAMERA_EFFECTS_NODE;
  }

  /** LATER 1183: the camera's 3x3 (its x, y and z axes, three numbers each), or null (the vector added unturned). */
  private cameraTurn: number[] | null = null;

  /** LATER 782: the scrolled node's texture offset, in texture repeats (`WorldHooks.scroll`), or null (no scroll moved it). */
  scrollOffset(path: string): [number, number] | null {
    const o = this.uvOffsets.get(path);
    return o ? [o[0] / 4096, o[1] / 4096] : null;
  }

  /** LATER 782: the node's frame (`MapMeta.motion.frames`), the identity at the origin for a node the meta has none of. */
  private frameOf(path: string): NodeFrame {
    const f = this.meta.motion?.frames.get(path);
    return f ? new NodeFrame(f.own, f.world) : new NodeFrame(IDENTITY16, IDENTITY16);
  }

  /** Whether a program of the name (case aside) is running. */
  running(name: string): boolean {
    const n = name.toLowerCase();
    return this.runs.some((r) => !r.run.finished && r.run.program.name.toLowerCase() === n);
  }

  /**
   * `STOP_ANIMATION` from the page (PB-9b: `bomb_drop`'s, research 284 s3): every running program of the name stopped,
   * its cleanup run (`EffectRun.stop`; `FUN_0025d490` D:L107435-107462 -> `FUN_002707c0` D:L118829ff).
   */
  stopProgram(name: string): void {
    const n = name.toLowerCase();
    for (const r of [...this.runs]) if (!r.run.finished && r.run.program.name.toLowerCase() === n) r.run.stop();
    this.countCompleted();
    this.runs = this.runs.filter((r) => !r.run.finished);
  }

  /**
   * `EXECUTE_ACTION` (174 s3): the action whose valve is `valve` (`FUN_002b4e80`, `MapMeta.actions`, case aside) runs its
   * animation with its node and its valve as the context (`FUN_002b44e0`, r0001; r0004 0x2b5ef0, which also KEEPS a networked use
   * refused while the program runs and re-runs it at the program's end -- research 213 s4, the deferred use: not built) --
   * refused while that action's animation still runs (D:L156787); a `one_shot` record once a run has completed (`+0x3e`, D:L156799-156800; LATER 976); and a Forge
   * switch once it was used this round (USED_SWITCH_PROMPT_ADAPTATION; a disc switch's second use is not refused here). `silent` is a joiner's replay (`skip_effects` reads 1), the room's own world's
   * by default (`skipEffects`, ROOM_SKIP_EFFECTS_READING); `presentation` a page's run of the room's (PF.R26). True when
   * it started. `by` the presser (LATER 1038, `WorldRunContext.by`): the room's press passes it; none else does.
   */
  executeAction(valve: string, silent = this.skipEffects, presentation = false, tree?: object, by?: number): boolean {
    // FORGE_SCRIPT_WRECK_ADAPTATION (`SceneHealth.wreck`): a Forge switch's wreck of a placed damage trigger is its death.
    const wrecked = this.health.wreck(valve, silent, presentation);
    if (wrecked !== null) return wrecked;
    const v = valve.toLowerCase();
    const i = this.meta.actions.findIndex((a) => a.valve.toLowerCase() === v);
    if (i < 0) return false;
    // Protocol 24: an aircraft action's page presentation follows the room's admission, which its snapshot may already
    // show running (busy) when its `action` event is played.
    const flight = this.actionHasFlight(i);
    if (!(presentation && flight) && this.actionRefusal(i) !== null) return false;    // FUN_002b44e0 D:L156797-156800
    const a = this.meta.actions[i]!;
    const lib = this.program(a.anims[0] ?? '');
    if (!lib) return false;
    const nodes = placeRefs(this.meta, lib.program.nodes, lib.search, lib.program.root, a.path, lib.parents);
    if (flight) {
      // Protocol 24 (`SCENE_PRESENTATION_JOURNAL_ADAPTATION`): the journal's entry -- the valves it starts from (the
      // world's own on the room, the page's private ones on a page).
      tree ??= {};
      this.presentationPage ||= presentation;
      this.presentationActions.push({ id: ++this.presentationSerial, action: i, age: 0,
        valves: [...(presentation ? this.presentationValves : this.valves)], tree });
    }
    // DF-6 review F2: an animation invalidated this round starts nothing (INVALIDATE_ANIMATION_READING): false.
    return this.runProgram(lib.program, { root: nodes[lib.program.root] ?? null, nodes, caller: a.path, valve: a.valve, silent, presentation,
      ...(flight && presentation ? { flightPresentation: true, display: true } : {}),
      ...(tree ? { tree } : {}), ...(by !== undefined ? { by } : {}) }, i) !== null;
  }

  /**
   * Protocol 24: whether the action's tree flies a node by command 26 (`OBJECT_MOTION_SI_SCRIPT`) -- its program or any
   * program it calls, by name, on the map's set. A static test of the decoded programs, no map named: on the disc,
   * MP73's radios (the helicopter), MP62's and MP82's (the jets).
   */
  actionHasFlight(action: number): boolean {
    const seen = new Set<string>();
    const visit = (name: string): boolean => {
      const key = name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      const p = this.program(name)?.program;
      return !!p && p.sequences.some((sq) => sq.ops.some((o) => o.op === 'siScript' || (o.op === 'call' && visit(o.anim))));
    };
    return visit(this.meta.actions[action]?.anims[0] ?? '');
  }

  /**
   * The nodes an aircraft action's own tree flies for its strike alone: flown by its command 26, off as the map opens, and
   * turned both on and off by the same tree -- on the disc MP73's `chopper1` and MP62's and MP82's `f18_plane`, and none of
   * what a strike leaves standing or felled (MP82's `whats_left`, MP62's `wall_strike`). Placed as the calls place them.
   */
  private aircraftNodes(): ReadonlySet<string> {
    if (this.aircraft) return this.aircraft;
    const out = new Set<string>();
    this.meta.actions.forEach((a, i) => {
      if (!this.actionHasFlight(i)) return;
      const flown = new Set<string>(), on = new Set<string>(), off = new Set<string>(), seen = new Set<string>();
      const visit = (name: string, scope: string | null): void => {
        const lib = this.program(name);
        if (!lib || seen.has(name.toLowerCase())) return;
        seen.add(name.toLowerCase());
        const nodes = placeRefs(this.meta, lib.program.nodes, lib.search, lib.program.root, scope, lib.parents);
        for (const sq of lib.program.sequences) for (const o of sq.ops) {
          if (o.op === 'siScript') for (const s of o.subs) { const p = nodes[s.node]; if (p) flown.add(p); }
          if (o.op === 'active') { const p = nodes[o.node]; if (p) (o.on ? on : off).add(p); }
          if (o.op === 'call') visit(o.anim, nodes[lib.program.root] ?? null);
        }
      };
      visit(a.anims[0] ?? '', a.path);
      for (const p of flown) if (on.has(p) && off.has(p) && this.initialOwn.get(p) === false) out.add(p);
    });
    return this.aircraft = out;
  }

  /**
   * Whether `path` is at or under an aircraft only the room's state has on: a joiner is sent no journal
   * (`JOIN_SILENT_READING`), so nothing on his page would move it and it would stand at its rest place for the strike's
   * length. It is left out of the drawing until a tree of this page shows it (`displayed`); its flag stays the room's.
   */
  private heldBack(path: string): boolean {
    for (const a of this.roomAircraft) if (under(path, a) && !this.displayed.has(a)) return true;
    return false;
  }

  /**
   * Protocol 24: the round (the room's epoch) this world is in, as the welcome or the round's start names it (`./net/client`).
   * The journal is the round's and its ids start at 1 in each, so one of another round is dropped: its trees (their held
   * voices stopped), the drawing they changed put back, the ids seen forgotten. The same round again changes nothing: a page
   * that reconnects within it keeps the flight it draws. `reset` has dropped the journal already where it ran.
   */
  presentationRound(epoch: number): void {
    const was = this.presentationEpoch;
    this.presentationEpoch = epoch;
    if (was === null || was === epoch) return;
    this.dropPresentation();
    this.presentationValves.clear();
    this.presentationSeen.clear(); this.presentationSerial = 0; this.presentationPage = false;
  }

  /** Protocol 24: the journal's trees dropped (their held voices stopped) and the drawing they changed put back. */
  private dropPresentation(): void {
    const trees = new Set(this.presentationActions.map((a) => a.tree));
    for (const r of this.runs) if (trees.has((r.run.context as WorldRunContext).tree!)) this.dropSlots(r.run);
    this.runs = this.runs.filter((r) => !trees.has((r.run.context as WorldRunContext).tree!));
    this.presentationActions.length = 0;
    this.restorePresentationDrawing();
  }

  /**
   * Protocol 24 (`SCENE_PRESENTATION_JOURNAL_ADAPTATION`; a browser transport adaptation): the journal -- the running
   * aircraft action trees, each its id, its action, its age in seconds and the valves it started from -- and the valves
   * now (the page's private ones on a page, the world's own on the room). Finished trees are pruned.
   */
  presentationState(): ScenePresentationWire {
    const alive = (tree: object): boolean => this.runs.some((r) => !r.run.finished && (r.run.context as WorldRunContext).tree === tree);
    for (let k = this.presentationActions.length - 1; k >= 0; k--) if (!alive(this.presentationActions[k]!.tree)) this.presentationActions.splice(k, 1);
    return {
      valves: [...(this.presentationPage ? this.presentationValves : this.valves)],
      actions: this.presentationActions.map(({ tree: _tree, ...a }) => ({ ...a, valves: a.valves.map(([k, val]) => [k, val] as [string, number]) })),
    };
  }

  /**
   * Protocol 24 (`SCENE_PRESENTATION_JOURNAL_ADAPTATION`): the room's journal laid on a page. With `liveAction` (the room's
   * `action` event): that action's newest tree started at once, its valves the journal's, the trees already running
   * kept with their clocks and their held voices. Without (a welcome, a seek, a reconnect): the page's trees brought to
   * the journal -- advanced when they are the same trees and behind it, else rebuilt: every tree started at its turn and
   * the whole stepped silently on the room's 1/TICK_HZ ticks to the journal's age (no one-shot sound, no particle, no
   * common effect), the held loops still running then resumed. A rebuild first puts back the drawing the old trees
   * changed. Never writes the world's own valves (PF.R26).
   */
  hydratePresentation(told: ScenePresentationWire, liveAction?: number): void {
    const state = boundedPresentation(told);                             // SCENE_WIRE_BOUNDS_ADAPTATION: before any work on it
    const newest = liveAction === undefined ? undefined : state.actions.filter((a) => a.action === liveAction).at(-1);
    if (newest && this.presentationSeen.has(newest.id)) return;
    const alive = this.presentationActions.filter((a) => this.runs.some((r) =>
      !r.run.finished && (r.run.context as WorldRunContext).tree === a.tree));
    const held = (id: number): typeof alive[number] | undefined => alive.find((a) => a.id === id);
    const gaps = state.actions.map((a) => a.age - (held(a.id)?.age ?? NaN));
    // The same live set, behind the room by one gap: advanced, nothing replayed.
    if (!newest && state.actions.length && alive.length === state.actions.length &&
        gaps.every((g) => Number.isFinite(g) && g >= -1e-9) && Math.max(...gaps) - Math.min(...gaps) < 1e-9) {
      const gap = Math.max(0, ...gaps);
      this.hydratingPresentation = true;
      try {
        for (let t = 0; t < gap - 1e-9; t += 1 / TICK_HZ) this.advancePresentation(Math.min(1 / TICK_HZ, gap - t));
      } finally { this.hydratingPresentation = false; }
      this.resumePresentationSlots();
      return;
    }
    const start = (a: ScenePresentationWire['actions'][number]): void => {
      const record = this.meta.actions[a.action];
      if (!record) return;
      const tree = {};
      if (this.executeAction(record.valve, false, true, tree)) {
        const entry = this.presentationActions.find((p) => p.tree === tree);
        if (entry) { entry.id = a.id; entry.valves = a.valves.map(([k, val]) => [k, val]); }
        this.presentationSerial = Math.max(this.presentationSerial, a.id);
      }
      this.presentationSeen.add(a.id);
    };
    // A live confirmation adds its new tree; the trees already running keep their clocks and held voices.
    if (newest && state.actions.every((a) => a.id === newest.id || held(a.id)) &&
        alive.every((a) => state.actions.some((x) => x.id === a.id))) {
      this.presentationPage = true;
      for (const [k, val] of newest.valves) this.presentationValves.set(k, val);
      start(newest);
      return;
    }
    // A rebuild: the old trees dropped (their held voices stopped), the drawing they changed put back.
    this.dropPresentation();
    this.presentationPage = true;
    const actions = [...state.actions].sort((a, b) => b.age - a.age || a.id - b.id);
    this.presentationValves.clear();
    for (const [k, val] of actions[0]?.valves ?? state.valves) this.presentationValves.set(k, val);
    const duration = actions[0]?.age ?? 0;
    let elapsed = 0, next = 0;
    this.hydratingPresentation = true;
    try {
      for (;;) {
        while (next < actions.length && duration - actions[next]!.age <= elapsed + 1e-9) {
          const a = actions[next++]!;
          // The wire reader's F3: each tree starts from the valves IT started from on the room, as a live start does (a
          // change the room made between two trees -- a program not an aircraft's -- reaches the later one).
          for (const [k, val] of a.valves) this.presentationValves.set(k, val);
          this.hydratingPresentation = a.id !== newest?.id;
          start(a);
          this.hydratingPresentation = true;
        }
        if (elapsed >= duration - 1e-9) break;
        // A seek long after the last action: once its trees ended, no clock work remains.
        if (next >= actions.length && !this.runs.some((r) => !r.run.finished &&
          this.presentationActions.some((a) => a.tree === (r.run.context as WorldRunContext).tree))) break;
        const untilNext = next < actions.length ? duration - actions[next]!.age - elapsed : Infinity;
        // The room's tree tick: a child a tick's update starts first advances on the next tick.
        const dt = Math.min(1 / TICK_HZ, duration - elapsed, untilNext);
        this.advancePresentation(dt);
        elapsed += dt;
      }
    } finally { this.hydratingPresentation = false; }
    this.resumePresentationSlots();
  }

  /** Protocol 24: a rebuild's first step -- each pose channel and drawn flag the old aircraft trees wrote, put back. */
  private restorePresentationDrawing(): void {
    const paths = [...this.presentationPoses.keys()];
    for (const [path, before] of this.presentationPoses) {
      if (before.translation !== undefined) {
        if (before.translation === null) this.translations.delete(path); else this.translations.set(path, before.translation);
      }
      if (before.rotation !== undefined) {
        if (before.rotation === null) this.rotations.delete(path); else this.rotations.set(path, before.rotation);
      }
      if (before.posed) this.posed.add(path); else this.posed.delete(path);
    }
    this.presentationPoses.clear();
    for (const path of paths) this.emitPose(path);
    for (const [path, before] of this.presentationDisplay) this.display(path, before);
    this.presentationDisplay.clear();
  }

  /** Protocol 24: the journal's trees alone stepped `dt` (a reconstruction's tick). */
  private advancePresentation(dt: number): void {
    for (const a of this.presentationActions) a.age += dt;
    const trees = new Set(this.presentationActions.map((a) => a.tree));
    for (const r of [...this.runs]) if (trees.has((r.run.context as WorldRunContext).tree!)) r.run.update(dt);
    this.countCompleted();
    this.runs = this.runs.filter((r) => !r.run.finished);
  }

  private resumePresentationSlots(): void {
    for (const r of this.runs) if ((r.run.context as WorldRunContext).flightPresentation) this.resumeSlots(r.run);
  }

  /**
   * P8 (`SWITCH_PREDICT_ADAPTATION`, `./actionPage`): every run of the predicted press `tree` (the token given to
   * `executeAction`) dropped where it stands -- its own, the programs of the set it called and the actions it executed
   * (the P8 review's F2) -- with no further command and no cleanup sequence, so nothing more is heard, when the room
   * refused the press. A presentation run changes no node or valve (PF.R26); the opacity it wrote is put back, each
   * node to its value before the tree first wrote it (1, the node's own, where none was written), and the drawing told.
   * A network adaptation with no original (the original has no refusal to run back).
   */
  dropTree(tree: object): void {
    this.runs = this.runs.filter((r) => r.run.finished || (r.run.context as WorldRunContext).tree !== tree);
    const before = this.treeOpacity.get(tree);
    if (!before) return;
    this.treeOpacity.delete(tree);
    for (const [path, was] of before) {
      if (was === undefined) this.opacities.delete(path); else this.opacities.set(path, was);
      for (const h of [...this.hooks]) h.opacity?.(path, was ?? 1);
    }
  }

  /**
   * AS-1: every animation that starts with its set (`AUTOSTART_INITIAL_READING`, `params.flags & 3 == 1`), except the
   * mode script `objectives`. The room already runs that script (round cues, the bomb, extraction; research 237 HX.R6,
   * research 174 LATER 149). A second copy would post its lines and music beside the room's. Browser adaptation: it
   * does not change the round. Each other program runs for the drawing (`display`, `presentation`: PF.R26 -- active
   * commands draw, valves are not written, the wire's own flags stay the opening fold). A program the effect runner
   * already plays (`ambientOwned`) keeps its sounds and calls there.
   */
  private startAutostarts(): void {
    // LATER 1246 (`CAMERA_EFFECTS_PHASE_READING`): the page's camera reads this world's `camera_effects`, from no turn --
    // the page's own world only. A room's world comes here too (`runForgeScripts`, its Forge layout's own scripts) and
    // must not take the page camera's node away from a room on the same page (PR #5 import, item A2).
    if (this.runAutostartPrograms) {
      this.cameraEffects.reset();
      publishCameraEffects(this.cameraEffects);
    }
    for (const lib of this.scene.programs) {
      if (!AUTOSTART_INITIAL_READING.startsWithSet(lib.program.flags)) continue;
      if (lib.program.name.toLowerCase() === 'objectives') continue;
      if (this.running(lib.program.name)) continue;
      const forge = isForgeOwnScript(lib.program.name);
      const nodes = placeRefs(this.meta, lib.program.nodes, lib.search, lib.program.root, null, lib.parents);
      if (!this.runAutostartPrograms) {
        // The room (FORGE_SCRIPT_ROOM_ADAPTATION): a Forge script alone, run as the round's own (no display, no presentation).
        if (!forge || !this.runForgeScripts) continue;
        this.runProgram(lib.program, {
          root: nodes[lib.program.root] ?? null, nodes, caller: null, valve: null, silent: this.skipEffects,
          autostart: true, autostartName: lib.program.name,
        });
        continue;
      }
      const start = (): void => { this.runProgram(lib.program, {
        root: nodes[lib.program.root] ?? null, nodes, caller: null, valve: null, silent: false,
        display: true, presentation: true, autostart: true,
        autostartName: lib.program.name,
        ...(forge ? { forgeScript: true } : {}),
      }); };
      // FORGE_SCRIPT_START_AFTER_HUD_ADAPTATION (the Forge's owner (crispy, OT.R112), 2026-11-14: a map program's first MESSAGE "doesn't run" unless
      // it waits a few seconds; a browser adaptation, FG.R2): the page resets its world as the round's start arrives, then
      // the HUD starts the round, which clears its message window (`Hud.startRound`) -- a Forge program's message posted
      // in between was gone at once. A Forge program starts on the page's next step instead, after the HUD's round start.
      // The room's own run (above) is untouched; a disc program's autostart starts at once, as before.
      if (forge) this.deferredStarts.push(start); else start();
    }
  }
  /** The page's Forge programs waiting for its next step (FORGE_SCRIPT_START_AFTER_HUD_ADAPTATION). */
  private deferredStarts: (() => void)[] = [];

  /**
   * LATER 409 F1: the effect runner's ambient effects (`EffectData.ambient`), or null (none landed). Read at each
   * command, so a run started before the effect data landed (`./main` asks for it once the map is shown) leaves its
   * sounds and calls to the effect runner from then on.
   */
  setAmbient(names: readonly string[] | null): void {
    this.ambient = names ? new Set(names.map((n) => n.toLowerCase())) : null;
  }

  /** Whether the effect runner already plays the autostart `ctx` runs for (`setAmbient`, else `drawsAmbient`). */
  private ambientOwned(ctx: WorldRunContext): boolean {
    const name = ctx.autostartName;
    if (name === undefined) return false;
    return this.ambient ? this.ambient.has(name.toLowerCase()) : drawsAmbient(this.scene.programs, name);
  }

  /**
   * The host the scene programs run on (`./effectRunner`; the `DoorSet` host is the model): `OBJECT_ACTIVE_STATE` on the
   * world's nodes, `VALVE` on its valves (the context's with flag bit 0), `EXECUTE_ACTION`, `CALL_ANIMATION` at the
   * caller's root (`SCENE_INSTANCE_SCOPE_READING`), the effects to the hooks.
   */
  private readonly sceneHost: EffectHost = {
    random: (run) => {
      const ctx = run.context as WorldRunContext;
      // Codex C85 (e): a page's own draw only where the outcome is presentation alone -- a disc program's presentation run
      // (PF.R26: no node, no valve; its random branches pick a sound, particles or a WAIT). A Forge script's run (its
      // programs are named `forge_*`: `./effectRunner` `isForgeScriptProgram`, `./forge/placedAccess`) writes its own
      // valves on the page (FORGE_SCRIPT_VALVE_ADAPTATION), so it takes the room's draw.
      if (ctx.autostart) return this.autostartRandom();
      return ctx.presentation && !run.program.name.startsWith('forge_') ? this.presentationRandom() : WORLD_RANDOM_FIXED_READING;
    },
    // LATER 2025 (2): the animation's end stops its stop-on-exit slots (`FUN_0026fd20`; `endSlots`).
    ended: (run) => this.endSlots(run),
    test: (c: EffectCondition, run: EffectRun): boolean => {
      if (c.kind !== 'valve') return false;
      const ctx = run.context as SceneRunContext, name = c.context ? ctx.valve : c.valve;
      return valveTest(name === null ? 0 : this.valveIn(ctx, name), c.operation, c.operand);
    },
    begin: (op: EffectOp, run: EffectRun) => {
      const ctx = run.context as WorldRunContext;
      const at = (node: number): string | null => (node === NODE_ROOT ? ctx.root : node === NODE_CALLER ? ctx.caller : ctx.nodes[node] ?? null);
      switch (op.op) {
        // PF.R26: a presentation run (a page's death off the wire) turns no node and sets no valve; an action it executes
        // runs as presentation too (Vigilance's sound lives in the action's destroy program).
        // XR-04 (DEBRIS_NODE_READING, PF.R29): a silent run never turns flown debris on.
        case 'active': {
          const p = at(op.node);
          if (p !== null && ctx.forgeScript) { this.setActive(p, op.on); return; }    // FORGE_SCRIPT_ACTIVE_ADAPTATION
          if (p !== null && ctx.display) {
            // Protocol 24: the drawn flag an aircraft tree changes, noted before its first write (a rebuild puts it back).
            if (ctx.flightPresentation && !this.presentationDisplay.has(p)) this.presentationDisplay.set(p, this.displayed.has(p));
            this.display(p, op.on); return;
          }
          if (p !== null && !ctx.presentation && !(ctx.silent && op.on && this.debris.has(p))) this.setActive(p, op.on);
          return;
        }
        // PB-9b: a node's opacity, to the drawing (`FUN_0025f960` / `FUN_0025f880`, `opacityTick`); a node not placed
        // ends the command at once, as `FUN_0025f880` does with no node (D:L108815-108817).
        case 'opacity': {
          const p = at(op.node);
          if (p === null) return;
          const tree = ctx.tree;
          if (tree) {
            // P8's review F2: what the drop of a refused press puts back.
            let before = this.treeOpacity.get(tree);
            if (!before) this.treeOpacity.set(tree, before = new Map());
            if (!before.has(p)) before.set(p, this.opacities.get(p));
          }
          return opacityTick(op, (f) => { this.opacities.set(p, f); for (const h of [...this.hooks]) h.opacity?.(p, f); });
        }
        case 'valve': {
          const name = op.context ? ctx.valve : op.valve;
          // FORGE_SCRIPT_VALVE_ADAPTATION (the owner, 2026-11-08; a browser adaptation, FG.R2): a page's presentation run
          // writes no valve (PF.R26) -- but a Forge switch's own valve and its scripts' flags are no room's wire: every
          // page plays every press of them in order (the room's `action` events), so it keeps them itself, and a toggle's
          // next pull, or an `if` on a flag, plays what the room's run does. A disc program's valves are as before.
          // Protocol 24 (`SCENE_PRESENTATION_JOURNAL_ADAPTATION`): an aircraft tree's page run writes its private store,
          // so its own branches (MP73's `setairstrike`, the route counters) follow the room's -- never the world's valves.
          if (ctx.presentation && ctx.flightPresentation && name !== null) {
            this.presentationValves.set(name, valveApply(this.valveIn(ctx, name), op.operation, op.operand));   // keyed as the world's (the fourth review's F6)
            return;
          }
          if (ctx.presentation && !(name !== null && isForgeScriptValve(name))) return;
          if (name !== null) this.setValve(name, valveApply(this.valveIn(ctx, name), op.operation, op.operand));
          return;
        }
        case 'executeAction':
          if (this.executeAction(op.anim, ctx.silent, ctx.presentation === true, ctx.tree) && ctx.death !== true) {
            const v = op.anim.toLowerCase(), action = this.meta.actions.findIndex((a) => a.valve.toLowerCase() === v);
            if (action >= 0) for (const h of [...this.hooks]) h.executed?.(action);
          }
          return;
        case 'call': {
          if (this.ambientOwned(ctx)) return;
          // Research 386 §3.3: flag 4 hands the callee the node at +9 as its NODE_CALLER (`FUN_0025d5c0` D:L107605-107613,
          // a type-3 context entry; `FUN_0026f4e0` D:L118164-118168) -- none when it names no placed node (no entry made);
          // without the flag the caller's own is passed on. Blizzard's `toilet_flypart1` fades and turns off its own part.
          // CALL_PLACE_POSITION_READING: flag 8's node (`place`) gives the callee its world position (a type-5 entry); a
          // node not placed gives none (`FUN_0026f4e0` returns 0, no entry made, D:L107620-107621).
          const place = op.place === undefined ? null : at(op.place);
          const callee = this.callAnimation(op.anim, ctx, op.caller === undefined ? ctx.caller : at(op.caller), this.callPoint(place, op.from, op.plus), op.inherits === true);
          // Flag 0x200 (research 174 section 11.8): the caller's sequence is held here while the callee it started lives
          // (`FUN_0025d5c0`'s tick `FUN_0025d550`, D:L107466-107480: the call slot's instance, `FUN_00270e40`); a call that
          // started nothing holds nothing, and the tick's time goes on untouched. MP73's radios: 3 s, the helicopter's whole program, 7 s, the radio back.
          return op.holds && callee ? (dt: number) => (callee.finished ? dt : false) : undefined;
        }
        case 'sound':
          if (this.ambientOwned(ctx)) return;
          // An autostart's `~` loop is the audio's emitter's (`@s2u/sound` `zanimEmitters`: placed, looped, with RANGE),
          // as the effect runner's ambient runs leave theirs (`./effects`); played here too, it sounded once, unplaced, at
          // the match's start (MP71's dogs, chimes and waves). The skip mirrors `zanimEmitters`: a program that starts with
          // its set (`AUTOSTART_INITIAL_READING`), however its run is reached -- its own, or another autostart's call. The
          // world does not suppress the `~` of a called program that is not one (MP81's `sound_hook_N`): no emitter holds it.
          if (ctx.autostart && AUTOSTART_INITIAL_READING.startsWithSet(run.program.flags) && op.sound.startsWith('~')) return;
          // LATER 2025 (2): a `~` loop the program also re-places or stops holds a slot (`soundSlot`, `heldSlotNames`);
          // every other SOUND keeps the one-shot path below (MP71's gulls, the doors' and gates' sounds).
          if (op.flags !== undefined && heldSlotNames(run.program).has(op.sound)) { this.slotSound(op, run, at, ctx.root); return; }
          if (this.hydratingPresentation) return;                     // protocol 24: a rebuild plays no past one-shot
          if (op.newPlay === false) return;
          {
            // Flag 2 names the node (a hand-built op, with no flags, names it when it names one).
            const node = op.flags === undefined || (op.flags & SOUND_NODE) !== 0 ? at(op.node) : null;
            const place = this.soundPlace(op, node, op.flags !== undefined && (op.flags & SOUND_NODE) !== 0 ? run.program.nodes[op.node] : undefined);
            for (const h of [...this.hooks]) h.sound?.(op.sound, at(op.node) ?? ctx.root, op.volume, place);
          }
          return;
        case 'particles':
          if (this.hydratingPresentation) return;                     // protocol 24: a rebuild throws no past particle
          if (this.ambientOwned(ctx)) return;
          for (const h of [...this.hooks]) h.particles?.(op.source, ctx.root);
          return;
        case 'destruction': for (const h of [...this.hooks]) h.destruction?.(at(op.node) ?? ctx.root); return;
        // Only a Forge script's own (`op.forge`); a disc program's MESSAGE is dropped here, as before the Forge's.
        case 'message':
          if (!op.forge || ctx.silent || op.text === null) return;
          for (const h of [...this.hooks]) h.message?.(op.text, op.colour);
          return;
        // A disc program's FIRE_WEAPON (research 386 §3.2, LATER 63): the room's round (`WorldHooks.fire`); a presentation or
        // a display run fires none. FORGE_SCRIPT_BLAST_ADAPTATION: a Forge script's own (`op.forge`) goes to the hooks'
        // drawing and blast instead (`WorldHooks.scriptRound`, `blast`), as before -- never also a round.
        case 'fireWeapon': {
          if (op.forge) {
            if (this.ambientOwned(ctx)) return;
            const p = at(op.node) ?? ctx.root;
            if (!ctx.silent) for (const h of [...this.hooks]) h.scriptRound?.(op, p);
            if (!ctx.presentation) for (const h of [...this.hooks]) h.blast?.(op, p);
            return;
          }
          if (ctx.presentation || ctx.display) return;
          const path = op.node === 0 ? null : at(op.node);
          // CALL_PLACE_POSITION_READING: flag 2 adds the run's type-5 position (D:L107210-107228); with it the round has a
          // place even when its node names nothing placed (a rootless callee's -7).
          // CALL_PLACE_ROOT_FIRE_READING (proven for the captured rounds, SUJO-STRIKE-r0004): a program with no root, called
          // with a place, fires at ROOT -- no flag 2, no offset -- from that place: MP61's strikes' `knockdown_everything`.
          const atPlace = !op.atContext && op.offset === undefined && op.node === NODE_ROOT && run.program.root === 0 && ctx.position !== undefined;
          const context = (op.atContext || atPlace) && ctx.position ? ctx.position : null;
          if (op.node !== 0 && path === null && context === null) return;   // a node no placement carries: no round
          // SCENE_FIRE_LIVE_NODE_READING: where the nodes stand NOW, and which way (a decoded command's alone). A direction
          // node that names nothing placed leaves the original's direction unwritten (D:L107272-107281): no live transform.
          const directionPath = op.directionNode ? at(op.directionNode) : null;
          const live = op.direction === undefined ? undefined
            : op.directionNode && directionPath === null ? null : this.fireTransform(op, path, directionPath, context);
          for (const h of [...this.hooks]) h.fire?.(op, path, ctx.by ?? null, context, live);   // LATER 1038: the run's presser
          return;
        }
        // DF-6 (INVALIDATE_ANIMATION_READING): the named animation, or this one, refuses its later starts this round.
        case 'invalidate': this.invalidated.add((op.anim ?? run.program.name).toLowerCase()); return;
        // DF-6 (SCENE_NODE_TRANSFORM_PLACEHOLDER): a placed node's rotate or from-to draws nothing -- but
        // (LATER 782, SCENE_PROFILE_MOTION_READING) a speed-profile stroke from a given start moves the node's own
        // translation here, which a SCROLL_MOTION reads (Fish Hook's `water_node*`). BOAT_ROCK_PLACEHOLDER: a rotation
        // is not run.
        // LATER 1246 (`JIGGLE_PROGRAM`): `camera_jiggle`'s own turn of `camera_effects` is run on this world's node, which the
        // page's camera reads (`./cameraEffects`); a room's run (`silent`) turns nothing.
        // LATER 1952 batch 5c (DEBRIS_SETUP_ROTATION_READING): a page run's rotate with flags 0 onto a placed reference sets
        // the node's 3x3 to the reference's world 3x3 (`FUN_002642a0` D4:L117671-117677, its translation kept, L117690),
        // recorded for its flight; the other flags (1 / 2 the euler, 4 the identity) are not run (BOAT_ROCK_PLACEHOLDER).
        case 'rotate': {
          if (this.jiggles(run.program, op.node, ctx)) { this.cameraEffects.rotate(op); return; }
          if (ctx.display || ctx.silent || op.flags !== 0) return;
          const p = at(op.node), ref = op.ref !== 0 ? at(op.ref) : null;
          if (p === null || ref === null) return;                     // no reference: the 3x3 untouched (D4:L117671)
          const set = this.setups.get(p) ?? { basis: null, rows: null, worldChild: false };
          const rw = this.frameOf(ref).world;
          set.basis = quatOfMatrix(rw); set.rows = rw;
          this.setups.set(p, set);
          return;
        }
        // LATER 1952 batch 5c: `OBJECT_DELETE_CHILD` (54, `FUN_0025fa30` D4:L114913-114917) starts a part-fly's set-up;
        // `OBJECT_ADD_CHILD` (53, `FUN_0025fab0` D4:L114934-114951) to the reference named as the map (`mapRootName`)
        // makes the node a world child for its flight. An add to any other parent is not run (the page keeps the tree).
        // `OBJECT_MAKE_WORLDCHILD` (6; r0001 `FUN_00263b30` D:L111373-111398, its world transform kept: research 213 s2.3;
        // its r0004 twin not looked up): the `destroy_*` path -- a world child whose world 3x3 is the one it had (the review
        // of 5c, F4). The page takes its REST world 3x3: a turn a script gave it or an ancestor first is not carried.
        case 'makeWorldChild': {
          const c = ctx.display || ctx.silent ? null : at(op.node);
          if (c !== null) { const cw = this.frameOf(c).world; this.setups.set(c, { basis: quatOfMatrix(cw), rows: cw, worldChild: true }); }
          return;
        }
        case 'deleteChild': {
          const c = ctx.display || ctx.silent ? null : at(op.child);
          if (c !== null) this.setups.set(c, { basis: null, rows: null, worldChild: false });
          return;
        }
        case 'addChild': {
          const c = ctx.display || ctx.silent ? null : at(op.child);
          if (c === null || !mapRootName(run.program.nodes[op.parent], this.meta.stem)) return;
          const set = this.setups.get(c) ?? { basis: null, rows: null, worldChild: false };
          set.worldChild = true;
          this.setups.set(c, set);
          return;
        }
        // LATER 951 (research 436): `FUN_00263890`, once a tick (a looped autostart runs it again each tick).
        case 'translate': this.translateTick(op, run.program, at); return;
        // LATER 1381 (`./gates` `leverHold`): a lever gate's program holds on its presser's command and its handle's timed
        // turn here as in the room's run, so the page's leaf sound comes with the room's slide; a node not placed is done
        // at once (D:L108905-108918). LATER 1382 (`./gates` `fromToHold`): every from-to of such a program on a placed node
        // holds for its seconds -- the handle's turn as before, and now the leaf's slide too (`FUN_0025f9b0` asks no
        // channel, D:L108910-108918, D:L109030), so the program's own stop of its loop (MP11's `~FENCE_GATE`, 0x102) comes
        // at the slide's end; the slide still moves nothing here. Every other program's from-to and `ai::ANIMATE` are as before.
        case 'aiAnimate': return isGateLeverProgram(run.program) ? leverHold(op, () => false) : undefined;
        case 'fromTo': {
          const p = at(op.node);
          if (p !== null && !runsProfileStroke(op) && isGateLeverProgram(run.program)) return fromToHold(op, () => true);
          if (p === null || !runsProfileStroke(op)) return;
          const rest = this.frameOf(p).rest;
          return profileStrokeTick(op, {
            get: () => [...(this.translations.get(p) ?? rest)],
            set: (t) => { this.translations.set(p, [...t]); },
          });
        }
        // SCENE_NODE_MOTION_PLACEHOLDER (V13-3c; LATER 1952 batch 5): a page's presentation run of a death flies the node
        // and holds the sequence until the flight is done (`flightBegin`); a spin with no launch holds (`spinBegin`, R364).
        case 'motion': {
          if (this.jiggles(run.program, op.motion.node, ctx)) return this.cameraEffects.motion(op);
          // OBJECT_MOTION_SPIN_READING (R364): a spin with no launch turns its node on the command's own clock, in every
          // run that draws (a display run's chopper included); a silent run holds it and turns nothing.
          if ((op.motion.flags & MOTION.ANGULAR) !== 0 && (op.motion.flags & FLIGHT_FLAGS) === 0 && op.motion.angular) {
            return this.spinBegin(op.motion, run.program, ctx, at);
          }
          // The review's F2: a page's own death (offline play, `SceneHealth.apply` on a world whose `skipEffects` is
          // false) flies too; the room's runs are silent (`ROOM_SKIP_EFFECTS_READING`) and a display run draws the room's:
          // neither flies (SCENE_NODE_MOTION_PLACEHOLDER), and the command ends at once there, as before.
          // Protocol 24 (its fourth fresh review's F4): an aircraft tree's page run is marked `display` for its drawn flags only;
          // its flights fly as every presentation run's do (MP82's `access_part_fly`, a 0x2d3 flight in its tree).
          if ((ctx.display && !ctx.flightPresentation) || ctx.silent) return;
          // A flight only -- a launch (`effectMotion.ts`'s tick moves the node only under these flags); a spin with no
          // launch went to `spinBegin` above (R364). LATER 1952 batch 5: the page flies it (`flightBegin`).
          if ((op.motion.flags & FLIGHT_FLAGS) === 0) return;
          return this.flightBegin(op.motion, at);
        }
        // LATER 782 (SCROLL_MOTION_PLACEHOLDER): the travel form, its node's visuals moved by its mover's travel -- a
        // node not placed ends it at once, as `FUN_00260b40` does (D:L109562-109570); the projected form ends at once.
        case 'scroll': {
          const node = at(op.node), mover = at(op.mover);
          if (node === null || mover === null || !runsScroll(op)) return;
          const frame = this.frameOf(mover);
          const axis = frame.direction(op.axis);
          return scrollTick(op, {
            place: () => frame.place(this.translations.get(mover) ?? frame.rest),
            axis: () => axis,
          }, (su, sv) => {
            const o: [number, number] = this.uvOffsets.get(node) ?? [0, 0];
            o[0] += su; o[1] += sv;
            this.uvOffsets.set(node, o);
            for (const h of [...this.hooks]) h.scroll?.(node, o[0] / 4096, o[1] / 4096);
          });
        }
        // CMD26-MOTION (SI_SCRIPT_MOTION_PLACEHOLDER): `OBJECT_MOTION_SI_SCRIPT` flies each sub-record's node on the
        // command's clock until every script has run out; a node not placed or a script not read is done at once
        // (`FUN_0025f1b0` D:L108595-108611) -- an empty one too (MP6's jets, D:L108613).
        case 'siScript': return this.siScriptBegin(op, run, at);
        default: return;
      }
    },
  };

  /**
   * LATER 951 (research 436 s1): `OBJECT_TRANSLATE_STATE`'s tick, `FUN_00263890` D:L111263-111350. The target (+6) and the
   * reference (+7) as the run placed them (D:L111288-111289; `FUN_0026f4e0` with no lookup: the run's slots). A vector: the
   * record's (+8) added to the target's own translation (flag 4, D:L111302-111307) or alone (flag 1, D:L111297-111300; the
   * add is `FUN_00309240` D:L207508-207515); flag 2 adds the place of the context's type-5 entry when there is one
   * (D:L111309-111328) and nothing when there is none (D:L111315) -- the port's world runs give none (whether an
   * autostart's run has one in the game is not read), and no disc command at the camera sets the flag (research 436 s3, s6). Then through the reference's world matrix (D:L111329-111332, `FUN_00310980`
   * D:L212139-212147): run here only when the reference is the camera (`CAMERA_NODE_READING`,
   * `SCENE_TRANSLATE_OFFSET_FRAME_READING`: the vector turned by the camera's 3x3); any other reference, or none, stays `SCENE_NODE_TRANSFORM_PLACEHOLDER`'s.
   * The target keeps its own X / Y / Z where flag 8 / 0x10 / 0x20 is set (D:L111333-111345) and takes the rest
   * (`FUN_003157d0`, D:L111346; D:L215063-215074). The drawing is handed the move from the node's rest (`WorldHooks.translate`).
   */
  private translateTick(op: Extract<EffectOp, { op: 'translate' }>, program: EffectProgram, at: (node: number) => string | null): void {
    if (!holdsAtCamera(op, program) || this.camera === null) return;
    const target = at(op.node);
    if (target === null) return;
    const frame = this.frameOf(target);
    const own = this.translations.get(target) ?? frame.rest;
    let v: Vec3 = [0, 0, 0];
    if ((op.flags & 4) !== 0) v = [own[0] + op.xyz[0], own[1] + op.xyz[1], own[2] + op.xyz[2]];
    else if ((op.flags & 1) !== 0) v = [op.xyz[0], op.xyz[1], op.xyz[2]];
    const r = this.cameraTurn;                                   // LATER 1183: eye + R x v (SCENE_TRANSLATE_OFFSET_FRAME_READING)
    if (r) v = [r[0]! * v[0] + r[3]! * v[1] + r[6]! * v[2], r[1]! * v[0] + r[4]! * v[1] + r[7]! * v[2], r[2]! * v[0] + r[5]! * v[1] + r[8]! * v[2]];
    v = [this.camera[0] + v[0], this.camera[1] + v[1], this.camera[2] + v[2]];
    const t: Vec3 = [
      (op.flags & 8) !== 0 ? own[0] : v[0],
      (op.flags & 0x10) !== 0 ? own[1] : v[1],
      (op.flags & 0x20) !== 0 ? own[2] : v[2],
    ];
    this.translations.set(target, t);
    const from = frame.place(frame.rest), to = frame.place(t);
    const delta = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, to[0] - from[0], to[1] - from[1], to[2] - from[2], 1];
    for (const h of [...this.hooks]) h.translate?.(target, delta);
  }

  /**
   * CMD26-MOTION (`SI_SCRIPT_MOTION_PLACEHOLDER`): `OBJECT_MOTION_SI_SCRIPT`'s begin -- each sub-record's node placed as the
   * run placed it (`FUN_0026f4e0` with no lookup, D:L108596: the run's slots; 0 none), its script the program's set's by
   * index (`FUN_0026c820` D:L108606), its state from the start (`CMD26_BEGIN_BODY_READING`) -- and its tick on the
   * command's own clock (zero here, advanced by what each tick consumes): false while any script runs, else the time left
   * over, which the sequence's next command takes in the same tick.
   */
  private siScriptBegin(op: Extract<EffectOp, { op: 'siScript' }>, run: EffectRun, at: (node: number) => string | null): (dt: number) => false | number {
    const scripts = this.scriptsOf(run.program);
    const runs: SiSubRun[] = op.subs.map((sub) => {
      const path = sub.node === 0 ? null : at(sub.node);
      return {
        sub, script: scripts?.[sub.script] ?? null, resolved: path !== null, state: siBeginState(),
        write: (pose: SiPose) => { if (path !== null) this.setPose(path, pose, run.context as WorldRunContext); },
      };
    });
    let clock = 0;
    return (dt) => {
      const r = siScriptTick(runs, clock, dt);
      clock += dt - r.left;
      return r.done ? r.left : false;
    };
  }

  /** CMD26-MOTION: the scripts of the program's set, or null (a program built by hand, a set with none). */
  private scriptsOf(program: EffectProgram): readonly (SiScript | null)[] | null {
    if (!this.scriptsBy) {
      this.scriptsBy = new WeakMap();
      for (const p of this.scene.programs) if (p.scripts) this.scriptsBy.set(p.program, p.scripts);
    }
    return this.scriptsBy.get(program) ?? this.program(program.name)?.scripts ?? null;
  }

  /**
   * CMD26-MOTION: a command 26's write of the node's own translation (`FUN_003157d0`) and rotation (`FUN_00315790`), kept
   * (`nodePose`), and the drawing told its move from the rest (`WorldHooks.translate`, `./siScriptPose` `siPoseDelta`).
   */
  private setPose(path: string, pose: SiPose, ctx?: WorldRunContext): void {
    if (ctx?.flightPresentation) {
      // Protocol 24: the pose channels an aircraft tree writes, noted before its first write (a rebuild puts them back).
      let before = this.presentationPoses.get(path);
      if (!before) { before = { posed: this.posed.has(path) }; this.presentationPoses.set(path, before); }
      if (pose.translation && before.translation === undefined) before.translation = (this.translations.get(path)?.slice() as Vec3 | undefined) ?? null;
      if (pose.rotation && before.rotation === undefined) before.rotation = (this.rotations.get(path)?.slice() as SiQuat | undefined) ?? null;
    }
    if (pose.translation) this.translations.set(path, [pose.translation[0], pose.translation[1], pose.translation[2]]);
    if (pose.rotation) this.rotations.set(path, [pose.rotation[0], pose.rotation[1], pose.rotation[2], pose.rotation[3]]);
    this.posed.add(path);
    this.emitPose(path);
  }

  /**
   * LATER 1952 batch 5 (research 89 s2; reading, pending review): command 21's FLIGHT of a placed node on a page's run --
   * r0004 begin `FUN_00263200` and tick `FUN_00261ee0` as `@s2u/scene` `effectMotion.ts` runs them. The tick reads the
   * node's LOCAL translation (+0x30, D4:L116467-116469), probes the world with it unconverted and writes it back
   * (`FUN_00332d70` D4:L116742): right for a world child, which a part-fly makes its node first (`OBJECT_MAKE_WORLDCHILD`,
   * DEBRIS_NODE_READING). The page does not reparent, so it flies the node's WORLD place (`NodeFrame.place`) against the
   * hull and writes back the own translation that puts it there; the rotation roll and tumble write is the node's own
   * (right where its parent does not turn: `DEBRIS_WORLD_CHILD_READING`). The +9 frame is that node's world 3x3; 0x100 seeds the euler from the
   * node's rotation; roll and tumble write the rotation (`motionWritesRotation`). The height is the node's box through
   * its 3x3, each tick (D4:L116423-116455; the box `meta.motion.frames`' from the disc's node, `DEBRIS_BOX_READING`).
   * A bounce plays its sound under 0x20 at the event's place; its sequence is not started (MOTION_BOUNCE_SEQUENCE_PLACEHOLDER).
   * Under 0x100 alone the node turns in its own frame as `spinBegin` turns it. Holds the sequence until the tick is done (rest or
   * lifetime), the time left over handed on. Its collision is SCENE_NODE_MOTION_PLACEHOLDER's.
   */
  private flightBegin(m: ObjectMotion, at: (node: number) => string | null): ((dt: number) => false | number) | undefined {
    const p = at(m.node);
    if (p === null) return undefined;                                // a node not placed: done at once (D4:L116400-116402)
    // A node `./mapMeta` holds no frame of (its rest unknown here) is not flown: done at once, as before batch 5.
    if (!this.meta.motion?.frames.has(p)) return undefined;
    const frame = this.frameOf(p);
    const fp = m.frame !== 0 ? at(m.frame) : null;
    const fw = fp !== null ? this.frameOf(fp).world : null;
    const rows: Vec3[] | null = fw ? [[fw[0]!, fw[1]!, fw[2]!], [fw[4]!, fw[5]!, fw[6]!], [fw[8]!, fw[9]!, fw[10]!]] : null;
    const q0 = this.rotations.get(p) ?? quatOfMatrix(frame.own);
    const box = this.meta.motion?.frames.get(p)?.box ?? null;
    const turns = motionWritesRotation(m.flags);
    // Batch 5c (DEBRIS_SETUP_ROTATION_READING): a world child flies with its own 3x3 as its WORLD rotation -- the rotate's
    // reference's where one ran -- drawn under the parent the page keeps: own = parent^-1 x world (`siPoseDelta`'s
    // world = parent x own). Not made one: as before (its own rotation drawn as its own).
    const set = this.setups.get(p);
    const child = set?.worldChild === true;
    const wq0: SiQuat = child ? (set!.basis ?? q0) : q0;
    const qp = normalizeQuat(quatMul(quatOfMatrix(frame.world), conj(quatOfMatrix(frame.own))));
    const drawn = (q: readonly number[]): SiQuat => {
      const r = child ? normalizeQuat(quatMul(conj(qp), q as SiQuat)) : q;
      return [r[0]!, r[1]!, r[2]!, r[3]!];
    };
    // The height reads the node's LOCAL 3x3 at the tick's start (D4:L116423-116455, L116432-116434), before the rotation
    // block writes it (D4:L116798-116833): the rotation last written, else the node's own (a world child's: the set-up's)
    // -- `written`, `wq0` (the review of 5c, F1). Only the 3x3 is read (`boxHeight`).
    let written: SiQuat | null = null;
    // Nothing written yet: the node's raw rows, any scale kept (the second review's F1) -- a world child's from its set-up
    // (the rotate's reference, `makeWorldChild`'s own world), else its own (posed: its pose's rotation); once the tick
    // writes the 3x3 its scale is dropped as the original's rewrite drops it (`FUN_00324510`).
    const rest3: readonly number[] = child && set!.rows ? set!.rows : this.rotations.has(p) ? setRotation([...frame.own], q0) : frame.own;
    const basis = (): readonly number[] => (written ? setRotation([...frame.world], written) : rest3);
    const back = ownOf(frame);
    const height = (): number => (box ? boxHeight(box, basis()) : 0);
    // The caller's velocity 0: SCENE_HIT_VELOCITY_PLACEHOLDER.
    const s = launchMotion(m, frame.place(this.translations.get(p) ?? frame.rest), rows, this.flightRandom, FLIGHT_GRAVITY, 0, [0, 0, 0], eulerYXZ(wq0));
    // The tick switches the node off around each probe (vtable +0x38, D4:L116490-116491, L116515, L116626-116630): its own
    // polygons (the hull's, which stay where it stood: SCENE_NODE_MOTION_PLACEHOLDER) are left out (the review's F2).
    // Another flown piece's stay where it stood too, where the original meets it where it is now (`FUN_002ef7a0` D4:L195280-195292):
    // the same placeholder. The Ruins' tower's three pieces have none; some of MP6's, MP7's and MP9's props do.
    const world = motionWorldOf(this.grid, 0, (poly) => !under(poly.path, p));
    // 0x100 turns the node in its own frame first (D4:L116798-116812, as `spinBegin`); roll / tumble then overwrite it
    // with the euler (D4:L116813-116833). The review's F3: `cig_fly1..6` (0x153).
    const spins = (m.flags & MOTION.ANGULAR) !== 0 && m.angular !== null && !turns;
    let q = wq0;
    const w: Vec3 = m.angular ? [m.angular.w[0], m.angular.w[1], m.angular.w[2]] : [0, 0, 0];
    return (dt) => {
      const h = height();
      s.halfHeight = 0.5 * h; s.tolerance = h * m.tolerance;
      const before = s.elapsed;
      for (const b of stepMotion(m, s, dt, world)) {
        if ((m.flags & MOTION.IMPACT_SOUND) === 0) continue;
        const sound = b.entry?.sound ?? m.sound;
        const ref = b.entry?.refSpeed ?? m.refSpeed;
        if (sound) for (const hk of [...this.hooks]) hk.sound?.(sound, p, ref > 0 ? Math.min(1, b.speed / ref) : 1, [...b.point]);
      }
      const t = back(s.position);
      if (spins) {
        const step = s.elapsed - before;
        q = normalizeQuat(quatMul(q, eulerQuat(w[0] * step, w[1] * step, w[2] * step)));
        const acc = m.angular!.accel;
        w[0] += acc[0] * step; w[1] += acc[1] * step; w[2] += acc[2] * step;
      }
      // Only roll / tumble / 0x100 write the 3x3 (D4:L116798-116833); a still world child is DRAWN with its set-up rotation
      // but its rows stand, scale and all, for the next tick's height (the third review's F1).
      written = turns ? quatYXZ(s.euler) : spins ? [q[0], q[1], q[2], q[3]] : null;
      const shown = written ?? (child ? wq0 : null);
      this.setPose(p, shown ? { translation: t, rotation: drawn(shown) } : { translation: t });
      return s.done ? Math.max(0, dt - (s.elapsed - before)) : false;
    };
  }

  /**
   * R364 (`OBJECT_MOTION_SPIN_READING`): command 21's spin -- the begin seeds wWork (D4:L117431-117435); each tick turns the
   * node by wWork x step in its own frame, then wWork += accel x step; flag 0x1 ends it at the lifetime with the rest of
   * the tick handed on, else it never ends. Undefined (done at once): `camera_effects` outside `jiggles`, or no node.
   */
  private spinBegin(m: ObjectMotion, program: EffectProgram, ctx: WorldRunContext, at: (node: number) => string | null): ((dt: number) => false | number) | undefined {
    // `camera_effects` is the camera's (`./cameraEffects`); a crane's `swingplate` is `./cranes`' (its swing, modelled there
    // from `swing_hook_N`, research 176 s9.2): neither is turned twice -- and their commands still end at once, as before
    // R364 (MP81's six 0x101 swing legs, MP6's two `artil_camshake` legs, every silent run's `camera_effects`): their
    // sequences are not held for the lifetime (step 1's fresh review, F3; the cranes' own timing is `./cranes`').
    const name = program.nodes[m.node]?.toLowerCase();
    if (name === CAMERA_EFFECTS_NODE || name === CRANE_SWING_NODE_READING) return undefined;
    const p = at(m.node);
    if (p === null || !m.angular) return undefined;
    const w: Vec3 = [m.angular.w[0], m.angular.w[1], m.angular.w[2]];
    const accel = m.angular.accel;
    const lifetime = (m.flags & MOTION.LIFETIME) !== 0 ? m.lifetime : null;
    const draws = !ctx.silent && (this.meta.motion?.frames.has(p) ?? false);   // SPIN_SILENT_RUN / SPIN_UNFRAMED_NODE
    let consumed = 0;
    return (dt) => {
      let step = dt, left: false | number = false;
      if (lifetime !== null && lifetime < dt + consumed) { step = Math.max(0, lifetime - consumed); left = dt - step; }
      consumed += step;
      if (draws) {                                               // a zero step still rewrites the 3x3 (D4:L116798-116807)
        const q0 = this.rotations.get(p) ?? quatOfMatrix(this.frameOf(p).own);
        const q = normalizeQuat(quatMul(q0, eulerQuat(w[0] * step, w[1] * step, w[2] * step)));
        this.setPose(p, { rotation: [q[0], q[1], q[2], q[3]] }, ctx);
      }
      w[0] += accel[0] * step; w[1] += accel[1] * step; w[2] += accel[2] * step;
      return left;
    };
  }

  /**
   * CHOPPER-BODY-RIDES (R365 step 0; the trap `SI_SCRIPT_MOTION_PLACEHOLDER` named: `moveNode` SETS a delta on every
   * placement under a path): a posed node's drawn move is its nearest posed ancestor's drawn move times its own move from
   * its rest (`siPoseDelta`), so the pavehawk's `rot` posed by chopper_rescueN on the joined graph (LATER 1805; framed by
   * LATER 1903) -- or any posed node under a posed node -- rides its parent instead of standing at its rest. The node is
   * told, then every posed node beneath it again (an ancestor's move overwrote theirs). A node moved WITHOUT a pose (a
   * camera-held sky, a door, a gate, a crane) above or below a posed one still overwrites rather than composes: LATER 1953.
   */
  private poseDelta(path: string): number[] {
    const frame = this.frameOf(path);
    const own = siPoseDelta(frame.own, frame.world, this.translations.get(path) ?? frame.rest, this.rotations.get(path) ?? null);
    const parent = this.posedAncestor(path);
    return parent === null ? own : mul16(this.poseDelta(parent), own);
  }

  private posedAncestor(path: string): string | null { return this.posed.above(path); }

  private emitPose(path: string, delta: readonly number[] = this.poseDelta(path)): void {
    for (const h of [...this.hooks]) h.translate?.(path, delta as number[]);
    for (const q of this.posed.below(path)) { const d = this.poseDelta(q); for (const h of [...this.hooks]) h.translate?.(q, d); }
  }


  /**
   * CMD26-MOTION: the node's own translation and rotation as a command 26 last wrote them (null where it wrote none of
   * that), or null for a node no command 26 has posed.
   */
  nodePose(path: string): { translation: Vec3 | null; rotation: SiQuat | null } | null {
    if (!this.posed.has(path)) return null;
    const t = this.translations.get(path), q = this.rotations.get(path);
    return { translation: t ? [...t] : null, rotation: q ? [...q] : null };
  }

  /**
   * CMD26-MOTION: the round's reset of the posed nodes -- each saved part back at its rest, the translation under bit 26
   * (`MapInitial.saveTranslation`) and the rotation under bit 27 (`saveRotation`), each by its own flag
   * (`FUN_0026b430` D:L115708-115721 restores what `FUN_0026b5e0` D:L115740-115807 saved: MP52 / MP53's `chopper1`,
   * through `chopper_blades`, its translation only), the drawing told; a part no reference saves keeps its pose, as the
   * shore's translations do (`translations`' doc). An initial built by hand without the two bits: `saveTransform` both.
   */
  private unpose(): void {
    const bits = new Map(this.meta.initial.filter((e) => e.saveTransform).map((e) => [e.path, {
      translation: e.saveTranslation ?? e.saveTransform, rotation: e.saveRotation ?? e.saveTransform,
    }]));
    for (const path of [...this.posed]) {
      const save = bits.get(path);
      if (!save || (!save.translation && !save.rotation)) continue;
      const t = save.translation && this.translations.delete(path), q = save.rotation && this.rotations.delete(path);
      const moved = t || q;
      if (!moved) continue;                                          // nothing it saves was posed: the pose stands
      if (!this.translations.has(path) && !this.rotations.has(path)) {
        this.posed.delete(path);
        const parent = this.posedAncestor(path);                       // at its rest under its parent's move
        this.emitPose(path, parent === null ? IDENTITY16 : this.poseDelta(parent));
        continue;
      }
      this.emitPose(path);
    }
  }

  /**
   * A `CALL_ANIMATION` of the set's animation `name` from a run of context `ctx` (`FUN_0025d5c0`), its callee's
   * NODE_CALLER `caller`: the one path a scene program's call and a door program's (`doorCall`) take. The callee's
   * references placed under the caller's root (`SCENE_INSTANCE_SCOPE_READING`), its run the caller's context otherwise.
   * The run it started; null when no instance is free, and when the set has no animation of the name -- the page's effect then (`COMMON_EFFECT_CALL_READING`), on a
   * presentation run, at the caller's root. `position`: the call's flag-8 place, the callee's type-5 entry
   * (`CALL_PLACE_POSITION_READING`); none without it, never the caller's. `inherits`: the call's flag bit 0, by which the
   * callee keeps the press's presser (LATER 3178). The original copies every entry of the context, the caller's type 3
   * and type 5 ahead of the call's own; the port copies the presser alone (research 174 s10.15, "Open").
   */
  private callAnimation(name: string, ctx: WorldRunContext, caller: string | null, position?: readonly [number, number, number], inherits = false): EffectRun | null {
    const lib = this.program(name);
    // The rendered round's finding 1 (research 174 s10.13): a common effect called with a place stands at the place
    // (`CALL_PLACE_POSITION_READING`) -- MP61's and MP62's strikes' `law_impact`, whose program's root may be an empty locator.
    if (!lib) { if (ctx.presentation && !this.hydratingPresentation) for (const h of [...this.hooks]) h.call?.(name, ctx.root, position); return null; }
    // LANE SJ-CARRY round 3 (reading, pending review): the call starts its callee through `CZAnim::GetAvailable` (`FUN_00270ef0`
    // D:L119142-119216, from D:L107764), which starts nothing when no instance is free (`instanceFree`): MP61's Whiskey
    // picked again while `f18_airstrike_1` (0x22) runs strikes once. No page effect stands in for it.
    // CALL_FREE_INSTANCE_READING (LATER 2441). CALL_START_FRAME_READING: the callee starts in this tick (`runProgram`'s
    // `update(0)`), 2-3 frames early against SUJO-STRIKE-r0004; the correction is LATER 2447 (agent/next's 2449).
    if (!this.instanceFree(lib.program)) return null;
    const nodes = placeRefs(this.meta, lib.program.nodes, lib.search, lib.program.root, ctx.root, lib.parents);
    // LATER 3178 (CALLED_ROUND_OWNER_READING, match `src/room.ts`): the callee is given the press's presser when the call's
    // flag bit 0 copies the context (`FUN_0025d5c0` D:L107577-107593), and none without it. Was: never (LATER 1038's F1).
    const { by: presser, position: _theirs, ...inherited } = ctx;
    return this.runProgram(lib.program, { ...inherited, ...(inherits && presser !== undefined ? { by: presser } : {}), root: nodes[lib.program.root] ?? null, nodes, caller, ...(position ? { position } : {}) });
  }

  /**
   * LANE SJ-CARRY round 3 (reading, pending review; research 174 section 10.3): whether a start of `program` finds an
   * instance -- `CZAnim::GetAvailable` (`FUN_00270ef0` D:L119142-119216; research 89 "The rule", research 106), the rule
   * the effect player already applies (`./effects` `effectInstanceLimit`, R4P-255 EFFECT-CAP): an instance not running,
   * else a copy only where the `Anim_Params` flags carry the copy bit 0x80 and the live chain is under
   * `(flags & 0x7ffff) >> 13` (0: no limit). Counted over this world's live runs of the name. Asked by `callAnimation`
   * (`FUN_0025d5c0`'s start); an action's own run keeps its own test (`actionRefusal`, the action's `+0x10`).
   * Named `CALL_FREE_INSTANCE_READING` (LANE SJ-CARRY round 5).
   */
  private instanceFree(program: EffectProgram): boolean {
    const limit = (program.flags & 0x80) === 0 ? 1 : (program.flags & 0x7ffff) >> 13;
    if (limit === 0) return true;
    const name = program.name.toLowerCase();
    let live = 0;
    for (const r of this.runs) if (!r.run.finished && r.run.program.name.toLowerCase() === name) live++;
    return live < limit;
  }

  /**
   * A placed node's world position (`CALL_PLACE_POSITION_READING`, `FUN_00310980`): its placement's world matrix
   * (`MapMeta.worlds`) applied to `from` (a call's flag-0x10 vector, else the origin), then the move of the nearest moved node at
   * or above it (`nodeMoved`), as `soundPlace` reads a node; undefined when the meta holds no matrix for it.
   */
  private nodePoint(path: string, from?: readonly number[]): readonly [number, number, number] | undefined {
    const world = this.meta.worlds?.get(path);
    if (!world) return undefined;
    let p = apply4(world as number[], from?.[0] ?? 0, from?.[1] ?? 0, from?.[2] ?? 0);
    let mover: string | null = null;
    for (const m of this.moves.keys()) if (under(path, m) && (mover === null || m.length > mover.length)) mover = m;
    if (mover !== null) p = apply4(this.moves.get(mover)!, p[0], p[1], p[2]);
    return [p[0], p[1], p[2]];
  }
  /**
   * The final read's F1 (research 174 s10.13): a `CALL_ANIMATION`'s type-5 point (`FUN_0025d5c0` D:L107620-107646): the
   * place node's chain carrying the flag-0x10 vector (`from`, else its origin: `FUN_00310980`, `nodePoint`), then the
   * flag-0x20 vector added (`plus`, `FUN_00309240`) -- from the origin of the world when no place resolves. Undefined
   * when the call gives none.
   */
  private callPoint(place: string | null, from?: readonly number[], plus?: readonly number[]): readonly [number, number, number] | undefined {
    let p = place === null ? undefined : this.nodePoint(place, from);
    if (plus) p = [(p?.[0] ?? 0) + plus[0]!, (p?.[1] ?? 0) + plus[1]!, (p?.[2] ?? 0) + plus[2]!];
    return p;
  }


  /**
   * DF-4 (`./doors` `DOOR_CALL_READING`): a door program's `CALL_ANIMATION` of `name` (`DoorHooks.call`) run on this
   * world as a scene program's is (`callAnimation`), with NO context: the door's program runs with its node and valve
   * (`FUN_00272bb0`, research 92 s2), but `FUN_0025d5c0` hands the callee an entry only per flag bit it finds (bit 1
   * copies the running context, D:L107577-107593; 2, 4, 8 a node each) and MP6's two calls carry flags 0, so the callee
   * starts with none (`FUN_002734b0(anim, 0)`, D:L107763-107765): no caller, no context valve, no root (`door` is kept
   * for the reader). `skip_effects` as this world reads it (`skipEffects`: the room's, ROOM_SKIP_EFFECTS_READING).
   * MP6's `okforhostages` / `not_okforhostages` turn the jail bars (research 175 s5.1). False when the set has no
   * animation of the name: nothing runs.
   */
  doorCall(_door: { path: string; valve: string }, name: string): boolean {
    this.callAnimation(name, { root: null, nodes: [], caller: null, valve: null, silent: this.skipEffects }, null);
    return this.program(name) !== undefined;
  }

  /**
   * PB-9b: a display run's `OBJECT_ACTIVE_STATE` (`runDisplay`): the node drawn on while every ancestor is active, or
   * drawn as the world's own flags have it when turned off.
   */
  private display(path: string, on: boolean): void {
    if (on) this.displayed.add(path); else this.displayed.delete(path);
    const ancestors = [...this.own].every(([root, own]) => own || root === path || !under(path, root));
    const shown = on ? ancestors : this.isActive(path) && !this.heldBack(path);
    this.emit(path, shown);
    if (shown) this.hideStillOff(path, this.ownOff());
  }

  /** The nodes whose own flag is off. */
  private ownOff(): string[] { return [...this.own].filter(([, on]) => !on).map(([path]) => path); }

  /** After `path` is drawn on, the view having drawn all beneath it (protocol 24, #1082's 3a12226448): the nodes still off under it hidden again. */
  private hideStillOff(path: string, off: readonly string[]): void {
    // PB-9b: a node a display run has on stays drawn (`display`).
    for (const r of off) if (r !== path && under(r, path) && !this.displayed.has(r)) this.emit(r, false);
    for (const r of this.roomAircraft) if (r !== path && under(r, path) && this.heldBack(r)) this.emit(r, false);
  }

  /** A valve as a program reads it: `skip_effects` is 1 in a joiner's replay (`SceneRunContext.silent`). */
  private valveIn(ctx: SceneRunContext, name: string): number {
    if ((ctx as WorldRunContext).flightPresentation) return this.presentationValves.get(name) ?? this.valve(name);   // protocol 24: keyed as the world's
    const game = ctx.game?.get(name) ?? ctx.game?.get(name.toLowerCase());   // R77: a display run's handed round valves
    if (game !== undefined) return game;
    return ctx.silent && name.toLowerCase() === SKIP_EFFECTS_VALVE ? 1 : this.valve(name);
  }

  /** LATER 2025 (2): each run's sound slots (`FUN_0026e7c0`), by name: its key, whether it holds a voice, its 0x200 mark. */
  private readonly slots = new WeakMap<EffectRun, Map<string, {
    key: string; voice: boolean; stopOnExit: boolean;
    /** Protocol 24: whether the audio was told the voice (a rebuild's are held silent, `resumeSlots` starts them); its last place, volume and node. */
    audible: boolean; place: [number, number, number] | null; volume: number; path: string | null;
  }>>();
  /** R617 (2): the voices an ended run released to play out (no 0x200), by key and name -- dropped at the reset. */
  private readonly released = new Map<string, string>();
  private slotSerial = 0;

  /**
   * LATER 2025 (2) (the crane-sound read s2, s4 item 2): a held slot's `SOUND`, as `FUN_002659c0` D:L112317-112511 (r0004
   * `FUN_00266530` D4:L118755-118949, the same text) acts on its name slot. 0x200 marks the slot (D:L112360-112362). 0x80
   * stops and releases the voice the slot holds (D:L112451-112455) and, without a priority-slot flag, plays a new one at the
   * place (D:L112458-112462; the place as a one-shot's, `soundPlace`; none: the unplaced +0x18 play, D:L112463-112475).
   * Without 0x80 the command re-places the voice -- only while the slot holds one, and only when a place resolves
   * (D:L112365-112409, `FUN_00347420`). 0x100 then stops it at once (D:L112489-112509: the slot's fade +4 is not above 0
   * -- a fade offset at +0x12 is not decoded; MP81's are 0). The volume, pan and pitch flags (0x10 / 0x20 / 0x40) on a
   * playing voice are not applied (no held-slot program on the disc this was read for carries them).
   * HELD_SLOT_ONE_SHOT_ADAPTATION (a wiring adaptation, no original): a hook that lends no `soundSlot` hears a slot's start
   * as the one-shot `sound` it heard before the slot (and no place or stop), so a page whose audio has no held slot wired
   * plays what it played before -- MP11's gates' `~FENCE_GATE`, the copters' and choppers' `~CHOP_*` (MP10, MP11, MP52,
   * MP53, MP73), MP81's `~CRANE` once -- the programs that hold a slot on the MP maps (the disc through the readers).
   */
  private slotSound(op: Extract<EffectOp, { op: 'sound' }>, run: EffectRun, at: (node: number) => string | null, root: string | null): void {
    const flags = op.flags ?? 0;
    let byName = this.slots.get(run);
    if (!byName) this.slots.set(run, byName = new Map());
    let slot = byName.get(op.sound);
    if (!slot) byName.set(op.sound, slot = { key: `${++this.slotSerial}:${op.sound}`, voice: false, stopOnExit: false, audible: false, place: null, volume: op.volume, path: at(op.node) ?? root });
    if ((flags & SOUND_STOP_ON_EXIT) !== 0) slot.stopOnExit = true;
    const tell = (verb: 'start' | 'place' | 'stop', where: [number, number, number] | null): void => {
      // Protocol 24: a rebuild keeps the slot's state and tells the audio nothing; only what the audio heard is stopped.
      if (verb !== 'stop') { slot!.place = where; slot!.volume = op.volume; }
      if (this.hydratingPresentation && verb !== 'stop') return;
      if (verb !== 'start' && !slot!.audible) return;
      slot!.audible = verb !== 'stop';
      for (const h of [...this.hooks]) {
        if (h.soundSlot) h.soundSlot(slot!.key, verb, op.sound, where, op.volume);
        else if (verb === 'start') h.sound?.(op.sound, at(op.node) ?? root, op.volume, where);   // HELD_SLOT_ONE_SHOT_ADAPTATION
      }
    };
    const node = (flags & SOUND_NODE) !== 0 ? at(op.node) : null;
    const placed = (flags & SOUND_PLACES) !== 0 ? this.soundPlace(op, node, (flags & SOUND_NODE) !== 0 ? run.program.nodes[op.node] : undefined) : null;
    if ((flags & 0x80) !== 0) {
      if (slot.voice) { slot.voice = false; tell('stop', null); }
      if (SOUND_NEW_PLAY(flags)) { slot.voice = true; tell('start', placed); }
    } else if (slot.voice && placed !== null) tell('place', placed);
    if ((flags & SOUND_STOP) !== 0 && slot.voice) { slot.voice = false; tell('stop', null); }
  }

  /**
   * LATER 2025 (2): the animation's end (`EffectHost.ended`): `FUN_0026fd20` D:L118430-118478 (r0004 `FUN_00270c20`
   * D4:L125047-125095) stops each slot whose +2 a 0x200 set; a slot without it is let go to play on (its voice stays the
   * audio's until the map's teardown, `GameAudio.stopTransient`).
   */
  private endSlots(run: EffectRun): void {
    const byName = this.slots.get(run);
    if (!byName) return;
    this.slots.delete(run);
    for (const [name, slot] of byName) {
      if (!slot.voice || !slot.audible) continue;
      if (!slot.stopOnExit) { this.released.set(slot.key, name); continue; }   // released to play out (census part 2)
      for (const h of [...this.hooks]) h.soundSlot?.(slot.key, 'stop', name, null, 1);
    }
  }

  /** Protocol 24: a rebuild drops an old tree's runs without their cleanup: each voice the audio heard stopped here. */
  private dropSlots(run: EffectRun): void {
    const byName = this.slots.get(run);
    this.slots.delete(run);
    if (byName) for (const [name, slot] of byName) if (slot.audible) for (const h of [...this.hooks]) h.soundSlot?.(slot.key, 'stop', name, null, 1);
  }

  /** Protocol 24: after a rebuild, each voice still held and not yet heard is started where it stands. */
  private resumeSlots(run: EffectRun): void {
    const byName = this.slots.get(run);
    if (byName) for (const [name, slot] of byName) if (slot.voice && !slot.audible) {
      slot.audible = true;
      for (const h of [...this.hooks]) {
        if (h.soundSlot) h.soundSlot(slot.key, 'start', name, slot.place, slot.volume);
        else h.sound?.(name, slot.path, slot.volume, slot.place);
      }
    }
  }

  /**
   * Where a program's `SOUND` plays (`SCENE_SOUND_PLACE_READING`): the command's offset (flag 4), through `path`'s world
   * matrix (`MapMeta.worlds`) and the move of the nearest moved node at or above it (`nodeMoved`) when `path` is placed;
   * the bare offset when it is not; null -- no place -- with neither. `name` is the node's name in the program when the
   * command names one by flag 2 (`SCENE_SOUND_CAMERA_NODE_PLACEHOLDER`). A node at or under one the camera carries
   * (`cameraFollowers`) has no place (the same placeholder).
   */
  private soundPlace(op: { offset?: readonly number[] }, path: string | null, name?: string): [number, number, number] | null {
    if (path !== null && this.cameraFollowers().some((f) => under(path, f))) return null; // SCENE_SOUND_CAMERA_NODE_PLACEHOLDER
    const world = path === null ? undefined : this.meta.worlds?.get(path);
    if (!world) {
      if (name?.toLowerCase() === 'camera') return null;                // SCENE_SOUND_CAMERA_NODE_PLACEHOLDER
      // FORGE_OBJECT_PLACE_ADAPTATION (as `placeOf`'s): a Forge object is no node of the disc's scene, its place is its
      // own (`MapMeta.forgePlaces`) -- a Forge program's SOUND at "The object" sounds there, not unplaced (the Forge's owner (crispy, OT.R112),
      // 2026-11-14: "it doesn't sound like it is coming from the object but feels global"). The disc's own never hit it.
      const forge = path === null ? undefined : this.meta.forgePlaces?.[path];
      if (forge) {
        const [x, y, z] = op.offset ?? [0, 0, 0];
        return [forge[0] + x!, forge[1] + y!, forge[2] + z!];
      }
      return op.offset ? [op.offset[0]!, op.offset[1]!, op.offset[2]!] : null;
    }
    const [x, y, z] = op.offset ?? [0, 0, 0];
    let p = apply4(world as number[], x!, y!, z!);
    let mover: string | null = null;
    for (const m of this.moves.keys()) if (under(path!, m) && (mover === null || m.length > mover.length)) mover = m;
    if (mover !== null) p = apply4(this.moves.get(mover)!, p[0], p[1], p[2]);
    return p;
  }

  /**
   * The placed nodes the map's scene programs hold at the camera: each `OBJECT_TRANSLATE_STATE` whose reference node
   * (+7) is `camera` (`FUN_00263890`: the node takes the reference's world position), its node (+6) placed as the
   * program's autostart run places it (`placeRefs`, no scope). Found from the data on every map: MP6/MP71/MP83's
   * `skydome`s, MP73's `skydome` and `flashes`, MP8's `skydome` and `stars`, MP9/MP12/MP82's `sky`, MP51's
   * `mp51_skydome`, MP52's `mp52_dustfollow`, MP53's `sky` and `thesun`, MP72's `mp72_sky` and `dust`, MP81's `skyplane`.
   */
  private cameraFollowers(): readonly string[] {
    if (this.followers) return this.followers;
    const out = new Set<string>();
    for (const lib of this.scene.programs) {
      const p = lib.program;
      const moves = p.sequences.flatMap((q) => q.ops).filter((o) => o.op === 'translate' && holdsAtCamera(o, p));
      if (!moves.length) continue;
      const nodes = placeRefs(this.meta, p.nodes, lib.search, p.root, null, lib.parents);
      for (const o of moves) if (o.op === 'translate' && nodes[o.node]) out.add(nodes[o.node]!);
    }
    return (this.followers = [...out]);
  }

  /**
   * A placed node's world matrix as it stands now (`FUN_00310980` D:L212141-212148 walks the node and its parents, each
   * matrix as it is): its placement's rest matrix (`MapMeta.worlds`, else `fireNodes`, else a framed node's) carried by
   * the move of the nearest posed node at or over it -- a command 26's, a spin's (`poseDelta`, which composes the posed
   * ancestors) -- else by the nearest moved node's (`nodeMoved`: a door's leaf, as `soundPlace` reads one). A pose and a
   * move over one node are not composed (LATER 1953, as `poseDelta`'s). Undefined when the meta holds no matrix for it.
   */
  private nodeMatrix(path: string): number[] | undefined {
    const world = this.meta.worlds?.get(path) ?? this.meta.fireNodes?.get(path) ?? this.meta.motion?.frames.get(path)?.world;
    if (!world) return undefined;
    const posed = this.posed.has(path) ? path : this.posedAncestor(path);
    if (posed !== null) return mul16(this.poseDelta(posed), world);
    let mover: string | null = null;
    for (const m of this.moves.keys()) if (under(path, m) && (mover === null || m.length > mover.length)) mover = m;
    return mover === null ? Array.from(world) : mul16(this.moves.get(mover)!, world);
  }

  /**
   * SCENE_FIRE_LIVE_NODE_READING (Sandstorm piece 2, research 174 section 11; reading, pending review): a `FIRE_WEAPON`'s
   * world point and direction at the command. The point: the command's offset (flag +4 bit 0) plus the context's
   * position (bit 1), carried through the world matrix of the node at +8 as it stands now (`FUN_0025ccb0`
   * D:L107206-107233: `FUN_00310980` on the resolved node); no node, the sum itself. The direction: with no direction
   * node (+9 zero) the vector at +0x20 as stored (D:L107266-107270); else `FUN_00269170` (D:L114345-114361) -- the
   * vector and the origin both carried through the direction node's world matrix as points, their difference (the
   * translation cancels: the matrix's 3x3 on the vector), then `FUN_00309110` (D:L207447-207456): times the reciprocal of
   * its length when that is not 0, no epsilon. Null when a named node has no matrix here. One case is the port's own
   * choice, not the original's: a direction node (+9) that names nothing placed. The original still launches the round
   * with the direction left unwritten (its stack word, D:L107186-107196 never set, D:L107272-107281); the port fires no
   * round (the caller hands null). No command on the disc reaches it: the direction nodes are 0, 4, 5 and the
   * campaign's -6 (`test/fireWeaponCensus.devdisc.test.ts`). The room reads it for a round
   * that flies (match `room.ts` `sceneRound`); MP73's helicopter firepoints move under `chopper1`'s command-26 pose.
   * [reading: transcribed and re-read; settled by the capture SANDSTORM-STRIKE-r0004 -- each rocket's birth point against
   * `firepoint_left` / `firepoint_right`'s world position that tick, and its velocity's direction.]
   */
  fireTransform(op: { offset?: readonly number[]; direction?: readonly number[] }, path: string | null,
    directionPath: string | null, context: readonly number[] | null): { point: [number, number, number]; direction: [number, number, number] } | null {
    const origin = path === null ? null : this.nodeMatrix(path);
    const frame = directionPath === null ? null : this.nodeMatrix(directionPath);
    if ((path !== null && !origin) || (directionPath !== null && !frame)) return null;
    const off = op.offset ?? [0, 0, 0];
    const p: [number, number, number] = [off[0]! + (context?.[0] ?? 0), off[1]! + (context?.[1] ?? 0), off[2]! + (context?.[2] ?? 0)];
    const d = op.direction ?? [0, 0, 0];
    const direction: [number, number, number] = frame
      ? [frame[0]! * d[0]! + frame[4]! * d[1]! + frame[8]! * d[2]!, frame[1]! * d[0]! + frame[5]! * d[1]! + frame[9]! * d[2]!, frame[2]! * d[0]! + frame[6]! * d[1]! + frame[10]! * d[2]!]
      : [d[0]!, d[1]!, d[2]!];
    if (frame) {
      const length = Math.hypot(direction[0], direction[1], direction[2]);
      if (length !== 0) { const k = 1 / length; direction[0] *= k; direction[1] *= k; direction[2] *= k; }
    }
    return { point: origin ? apply4(origin, p[0], p[1], p[2]) : p, direction };
  }

  /**
   * A node moved from its rest -- a door's leaf (`DoorPage`'s `move`, the `DoorSet`'s `inv(W0) W`, row-major): every
   * placement at or under `path` stands moved by `delta` (`soundPlace`; `FUN_00310980` reads each node's matrix as it is
   * now). The latest move a path, kept until the next.
   */
  nodeMoved(path: string, delta: ArrayLike<number>): void {
    this.moves.set(path, Array.from(delta));
  }

  /**
   * The centre of the box of the polygons at or under `path`, where they stand now in the hull; null when none are: a
   * common-set effect's place (the `call` hook, `COMMON_EFFECT_CALL_READING`). Was also the sound's place, until
   * `SCENE_SOUND_PLACE_READING` read the node's origin.
   */
  placeOf(path: string): [number, number, number] | null {
    // FORGE_OBJECT_PLACE_ADAPTATION: a Forge object's place (an empty's, an ambient effect's: `MapMeta.forgePlaces`).
    const forge = this.meta.forgePlaces?.[path];
    if (forge) return [forge[0], forge[1], forge[2]];
    const polys = groundPolygons(this.ground);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const o of this.ground.owners) {
      if (!under(o.path, path)) continue;
      for (const p of polys.slice(o.first, o.first + o.count)) {
        for (let k = 0; k < p.points.length; k += 3) {
          for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a]!, p.points[k + a]!); hi[a] = Math.max(hi[a]!, p.points[k + a]!); }
        }
      }
    }
    if (lo[0] === Infinity) return null;
    return [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2];
  }

  /** Hooks the world on; the returned function unhooks it. */
  on(hook: WorldHooks): () => void {
    this.hooks.push(hook);
    return () => {
      const i = this.hooks.indexOf(hook);
      if (i >= 0) this.hooks.splice(i, 1);
    };
  }

  /**
   * After own flags changed (`was` before): every owner's bit 0 set to its node's activity, the drawing told -- a path
   * turned on and active shown, then the nodes still off under it hidden again; a path turned off hidden -- and the
   * revision moved.
   */
  private sync(was: ReadonlyMap<string, boolean>, changed: readonly string[], bump = changed.length > 0): void {
    const owners = this.ground.owners;
    // R4B-09 (research 383): a node r0004 switched off at load stays off, whatever the zAnim references say.
    for (let i = 0; i < owners.length; i++) setOwnerActive(owners[i]!, this.base[i], !owners[i]!.switchedOff && activeIn(this.own, owners[i]!.path));
    const off = this.ownOff();
    for (const path of changed) {
      const on = this.own.get(path) ?? true;
      if ((was.get(path) ?? true) === on) continue;
      if (!on) { this.emit(path, false); continue; }
      if (!this.isActive(path)) continue;                     // an ancestor is still off: it stays hidden
      if (this.heldBack(path)) continue;                      // an aircraft only the room's state has on
      this.emit(path, true);
      this.hideStillOff(path, off);
    }
    if (!bump) return;
    this.grid.revision++;
    for (const h of [...this.hooks]) h.changed?.(this.grid.revision);
  }

  private emit(path: string, on: boolean): void {
    for (const h of [...this.hooks]) h.visible?.(path, on);
  }
}

/** LATER 951: an `OBJECT_TRANSLATE_STATE` whose reference (+7) is the program's node `camera` (`CAMERA_NODE_READING`). */
export function holdsAtCamera(op: Extract<EffectOp, { op: 'translate' }>, program: EffectProgram): boolean {
  return op.ref !== 0 && program.nodes[op.ref]?.toLowerCase() === 'camera';
}

/**
 * `effectData.ts` `draws` over the map's own programs only: an autostart the effect runner already starts, because it or
 * a program it calls (four deep) draws particles or a light. Research 89 §12. The fallback until `setAmbient`: a call
 * into the effect library is not seen here.
 */
function drawsAmbient(programs: readonly SceneProgram[], name: string, depth = 0): boolean {
  const p = programs.find((x) => x.program.name.toLowerCase() === name.toLowerCase());
  if (!p || depth > 4) return false;
  return p.program.sequences.some((s) => s.ops.some((o) =>
    o.op === 'particles' || o.op === 'light' || (o.op === 'call' && drawsAmbient(programs, o.anim, depth + 1))));
}

/** Whether `path` and every ancestor of it are on in `own` (a path absent is on). */
function activeIn(own: ReadonlyMap<string, boolean>, path: string): boolean {
  for (const [root, on] of own) if (!on && under(path, root)) return false;
  return true;
}

/**
 * An owner's flag word for its node's activity: the hull's word with bit 0 set when active -- every node that carries
 * polygons on the 22 maps is active on the disc (research 23 s1.1, counted 2026-09-28), so the set bit is the disc's,
 * whatever a hull copied from a turned one carries -- and cleared when not. An owner inferred without the graph (no word)
 * keeps none while active (the gate's pass) and takes `m_hasDI` alone while not.
 */
function setOwnerActive(owner: CollisionOwner, base: number | undefined, on: boolean): void {
  if (base === undefined && on) { delete owner.flags; return; }
  const word = base ?? NODE_HAS_DI;
  owner.flags = on ? word | NODE_ACTIVE : word & ~NODE_ACTIVE;
}
