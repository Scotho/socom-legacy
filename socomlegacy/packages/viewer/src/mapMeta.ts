import { parseRdr, rdrGet, Zar, zdbMember, type RdrNode, type ZdbEntry } from '@s2u/archive';
import { decodeEffectProgram, flattenScene, missionNameOf, MOTION, NODE_CALLER, NODE_ROOT, parseAnimSets, type EffectProgram, type SceneNode, type ZAnimArchive, type ZAnimNodeRef } from '@s2u/scene';
import { readMapActions, type MapAction } from './mapActions';
import { r0004NameEdits, sceneOf, type SceneMeta } from './sceneHealth';
import type { ScriptSequence, ScriptStep } from '@s2u/creator-contracts';
import { runsProfileStroke, runsScroll } from './sceneScroll';
import { nodeZone, nodeZoneGated } from './regionCull';

export { actionAtPick } from './mapActions';

/**
 * A map's typed metadata (socomlegacy/docs/research/209-the-mutable-world.md; the map-parity plan's MAP-01): one reading,
 * for the page (`./loadMap`) and the room (`./simMap`), of what the world's mutable state is built on --
 *
 * - its actions (`./mapActions`: every `actions.rdr` record on its placed node, typed, the loader's defaults applied);
 * - every placed node's **instance id**: its index in `flattenScene(models, 'worldmodel')`, the engine's render walk,
 *   then (LATER 1805) the library parts' -- every node of the joined graph's walk (`hullModels`: the asset libraries'
 *   models joined by name, as the original copies a resolved library model into its world, `FUN_00317d90`) whose path
 *   the own walk does not hold, APPENDED in the joined walk's order from `libraryFrom` on. This is a protocol id, a port
 *   rule (ruling PF.R15; the append is the owner's ruling, 2026-11-29T23:45:06Z, "Append + bump to 20", pilot
 *   FROM-CONTROLLER-Q-to-2026-11-29.md:2244), not a reading of the game: the original addresses nodes by pointer. It is
 *   deterministic from the archive; reordering it is a protocol bump (protocol 20: the append);
 * - the zAnim node references' **initial state** (`MZANIM.ZAR`, `@s2u/scene` `nodeRefInit`): the nodes the animation
 *   sets deactivate at initialisation (bit 31) and what each saves for the round's reset (research 171 s4) -- MAP-02
 *   applies them; nothing is mutable here.
 */

/** One node `flattenScene` emits under the world model. */
export interface MapInstance {
  /** Its index in `flattenScene(models, 'worldmodel')` order (PF.R15), a library part's past `MapMeta.libraryFrom` (LATER 1805). */
  id: number;
  path: string;
  /** The node's name (`destroyed`). */
  node: string;
  /** The model it belongs to (`arch` for a node of the realised arch, `worldmodel` for the world's own). */
  modelName: string;
  /**
   * The outermost realised prototype it lies in -- its path up to the end of the first `=` segment
   * (`worldmodel/seal_demo_1/arch=arch`) -- or its own path for a node of the world model's own tree.
   */
  root: string;
}

/** A node the animation sets set up (research 209 s4): its path and the init bits of the reference that names it. */
export interface MapInitial {
  path: string;
  /** Bit 31: made inactive at initialisation. */
  deactivate: boolean;
  /** Bit 28: its active state is saved and restored at the round's reset. */
  saveActive: boolean;
  /** Bits 26 or 27: its translation or its rotation is saved (`ZAnimNodeRef.init` keeps them apart). */
  saveTransform: boolean;
  /**
   * CMD26-MOTION (the review's C3): bit 26 alone, its translation saved (`FUN_0026b5e0` D:L115768-115778 sets the saved
   * record's flag 8, which `FUN_0026b430` D:L115708-115714 restores through `FUN_003157d0`). Absent (an initial built by
   * hand), `saveTransform` stands for both.
   */
  saveTranslation?: boolean;
  /** CMD26-MOTION: bit 27 alone, its rotation saved (flag 0x10, D:L115779-115797; restored D:L115715-115721, `FUN_00315820`). */
  saveRotation?: boolean;
  /** Bit 29: its parent is saved. */
  saveParent: boolean;
}

/** A Forge ambient effect placed (`./forge/forgeObjects`): its program of map `source`, at its path's place, turned `yaw`. */
/**
 * A placed ambient effect (`./forge/forgeObjects` `withForgeObjects`): `source` its map, `name` its program; `script` its
 * steps (the one script, `ScriptStep`), standing in for its program's own sounds -- made a self-starting program at its
 * place (`./forge/placedAccess` `withPlacedAccess`).
 */
export interface ForgeAmbient {
  path: string; source: string; name: string; at: [number, number, number]; yaw: number; script?: ScriptStep[];
  /** Its script's named sequences (`ScriptSteps.sequences`): each one called by a step. */
  sequences?: ScriptSequence[];
}

export interface MapMeta {
  stem: string;
  /**
   * The Forge objects' places by path (`./forge/forgeObjects` `withForgeObjects`; a browser adaptation, FG.R2): an empty's,
   * an ambient effect's -- what `WorldState.placeOf` answers for a path with no collision. Absent on a disc map.
   */
  forgePlaces?: Record<string, [number, number, number]>;
  /** The Forge ambient effects to play from the map's start (`./forge/forgeObjects` `playForgeAmbients`). Absent: none. */
  forgeAmbients?: ForgeAmbient[];
  /** The layout's map script's steps (`Layout.mapScript`; `./forge/forgeObjects` `withMapScript`): run from the round's start. */
  forgeMapScript?: ScriptStep[];
  /** The map script's named sequences (`ScriptSteps.sequences`). */
  forgeMapSequences?: ScriptSequence[];
  /** Every placed record, typed: `typeCode` 8 for a type-less one. */
  actions: MapAction[];
  /** `flattenScene` order; `id` is the index. The own graph's first, then the library parts' (`libraryFrom`). */
  instances: MapInstance[];
  /**
   * LATER 1805 (PF.R15, the owner's append): the first library part's id -- the own graph's walk's length; every instance
   * from it on is a node of a library model the joined graph places (`readMapMeta`'s `joined`). Absent (a map built by
   * hand, a read without the join): every instance is the own graph's, `instances.length`.
   */
  libraryFrom?: number;
  /** A path's first instance (a path repeats where a parent holds two children of one name). */
  instanceByPath: Map<string, number>;
  /** The paths zAnim deactivates at initialisation (node-ref bit 31), with their save bits: MAP-02 applies them. */
  initial: MapInitial[];
  /** Unplaced action nodes, unresolved references, animations whose root is a template no placement carries. */
  diagnostics: string[];
  /**
   * MAP-06 (`./sceneHealth`, research 209 s13): the map's destructibles -- each kind-3 damage block on each placement of
   * its root -- and its set's programs by name, for the world's host. Absent on a map built by hand (none).
   */
  scene?: SceneMeta;
  /**
   * W0 (`AUTOSTART_RESET_READING`): the autostarting animations' opening `OBJECT_ACTIVE_STATE` commands on their
   * placements, in file order -- what the original's restart of the sets replays at every round (`WorldState.reset`
   * re-applies them after the restore). Absent on a map built by hand (none).
   */
  autostart?: { path: string; on: boolean }[];
  /**
   * Research 386 §3.2 (LATER 63): the world matrix (row-major, `flattenScene`'s `world`) of every placement whose node a
   * `FIRE_WEAPON` command names, or whose node is the root of a program firing at -7 (DF-5, `fireNodeNames`) -- the round
   * starts at its node's world position (`FUN_0025ccb0` D:L107229-107244 through `FUN_00310980`), plus the command's
   * offset through it. Absent where no program fires one.
   */
  fireNodes?: Map<string, readonly number[]>;
  /**
   * Lane SJ R9 (carried from the closed #848's 69af599de6): `mission.rdr`'s `Tcm` `NODEACTION_ROOTNAME` (`tcmNameOf`) --
   * a `tcm` action's caption and the command menu's NODEACTION root's label (`./mapActions`
   * `MAP_ACTION_TCM_CAPTION_READING`). Absent: the file names none.
   */
  tcmName?: string;
  /**
   * Every placement's world matrix (row-major, row vectors: `flattenScene`'s `world`), by path -- a path's first
   * placement, as `instanceByPath`: where a scene program's `SOUND` at a node plays (`WorldState`'s
   * `SCENE_SOUND_PLACE_READING`: `FUN_002659c0` carries the place through the node's matrices to the world,
   * `FUN_00310980` D:L112446-112450, D:L212139-212147) -- MP71's gulls, whose nodes hold no polygon. Absent on a map built
   * by hand: its sounds play unplaced.
   */
  worlds?: Map<string, readonly number[]>;
  /**
   * LATER 782 (`./sceneScroll`, research 387 §12.7): what the world's shore motions need of the scene. `scrolled`: every
   * placement of a node a program's `SCROLL_MOTION` scrolls (+6) in the travel form the world runs (`runsScroll`) --
   * the loader draws its world chunks apart (`LoadedMesh.scrollPath`) so each takes its own texture offset. `frames`:
   * every placement of a node such a scroll measures (+7) or a speed-profile stroke moves (`runsProfileStroke`), with
   * its own matrix and its world matrix (row-major, `flattenScene`'s `node.matrix` and `world`) -- where its translation
   * puts it in the world, and how the scroll's axis turns with it (`FUN_00310980`, D:L109635-109641). Absent where no
   * program has either. LATER 951 (research 436): `translated`, every placement of a node a program's
   * `OBJECT_TRANSLATE_STATE` holds at the camera (+6, its reference +7 `camera`) -- the skies -- framed too; the loader draws its world chunks
   * apart (`LoadedMesh.movePath`) so `WorldView.moveNode` can carry them. LATER 1903: the joined walk's, the own entries
   * first and as without the join, then the library parts' (past `libraryFrom`): M71's and M72's tank treads scrolled
   * (their prop draws take the offset, `./world`), MP53's and MP72's skies' library roots translated, the pavehawk's `rot`.
   */
  motion?: {
    /**
     * Each framed node's own and world matrices, and (LATER 1952 batch 5) its disc box (`tag_NODE_PARAMS`: min xyz, max
     * xyz) -- the height a flight's tick takes (`./worldState` `DEBRIS_BOX_READING`).
     */
    scrolled: string[]; translated?: string[]; frames: Map<string, { own: readonly number[]; world: readonly number[]; box?: readonly number[] }>;
    /** STEP 1b (LATER 1954): every path a launch-free command-21 spin names -- its world chunks kept apart and movable (`./loadMap` `movePath`). */
    spun?: string[];
    /**
     * SCENE-REGION-GATE (`./regionCull` `sceneChainDrawn`, `SCENE_REGION_GATE_SCOPE_READING`; research 436 s10): each
     * `translated` path the scene walk's region gate can refuse -- one whose way down from the world's root holds a node
     * with the zone test enabled and a zone other than 0 -- with the flag words (`SceneNode.flags`) of the nodes on that
     * way, the root's first and its own last. On the disc: MP81's `skyplane` alone, under the instance node `sky_follow`
     * of zone 2. Absent where there is none, so the view gates nothing there (`WorldView.setRegionMask`).
     */
    regionGated?: { path: string; flags: number[] }[];
    /**
     * LATER 1952 batch 5: every path a command-21 FLIGHT moves (its node, a part-fly's caller). Not read by `./loadMap`'s
     * `movePath`: a flown world-geometry node's chunks are already apart and movable by their switch path (a destructible's
     * parts are switched), measured on MP1 / MP6 / MP7 / MP9 / MP12 / MP61 / MP73 (no mesh more with it read) and held by
     * `worldFlightDisc.test.ts` (MP12's `spinner_ant` drawn moving).
     */
    flown?: string[];
  };
}

/** Whether `path` is `root` or lies under it: a child after `/`, the realised prototype after `=`. The one subtree test. */
export function under(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`) || path.startsWith(`${root}=`);
}

/** `MapInstance.root`: the path up to the end of its first `=` segment, else the path. */
function rootOf(path: string): string {
  const eq = path.indexOf('=');
  if (eq < 0) return path;
  const end = path.indexOf('/', eq);
  return end < 0 ? path : path.slice(0, end);
}

/**
 * NODE_REF_SCOPE_READING: where a node reference's name is looked up (`ZAnimNodeRef.search`, reCOM's `node_search`,
 * zanim.h:421, its values not named there) -- 0 over the whole placed world: beneath each placement of the animation's
 * root first, else the first placement of the name in `flattenScene` order (SUP-02, `SCENE_INSTANCE_SCOPE_READING`);
 * 1 beneath the animation's root reference (`Anim_Params.rootNodeIndex`), the first placement beneath each placement
 * of the root [reading: the engine's lookup is not traced. On the three fixtures every reference with an init bit is
 * search 0 or 1 with parent index 0. Frostfire's `door_slab` root is placed three times and names its `pane1` with
 * search 0: each placement's own pane is saved; research 209 s4, research 210 s6].
 */
export const NODE_REF_SCOPE_READING = { world: 0, underRoot: 1 } as const;

/**
 * NODE_REF_SEARCH_3_READING (lane SJ card R8, research 174 section 10.8; reading, pending review): a reference of search 3
 * -- the air-strike radios' `radio_call_1/2` on MP61 and MP62, saved active -- is placed for the load's saved state as
 * search 0's world lookup places it (`worldPaths`: beneath the root, else the world's first placement). The resolver
 * (`FUN_0026f4e0` D:L118188-118222; the search is the reference's byte +2 bits 3-5) looks a parent-0 reference up beneath
 * the run's root first, and on a miss, for any search but 1, asks `FUN_00269230` with the search (D:L118199-118218);
 * there search 3 walks the world's tree and its other roots by name -- search 0's first stage -- and stops, where search
 * 0 goes on to the global name table (`FUN_0031fd10`) and `DAT_0045c298` (D:L114368-114412: search 3 at D:L114379, the
 * rest D:L114402-114411). For a node of the scene the two answer alike. The save reads the reference's resolved slot (`FUN_0026b5e0` D:L115740-115750; the slot +4 the
 * resolver fills, D:L118230). Before this the load placed no search-3 reference, so a strike's `radio_call_N` off stayed
 * off at the round's reset. Searches 2 and 4 stay unplaced (not read for a saved reference).
 */
export const NODE_REF_SEARCH_3_READING = { search: 3 } as const;

/**
 * ZANIM_PARENT_SCOPE_READING (PAR-92, research 319 §1.2-§1.3, §4.1 B2): a node reference whose parent is not 0
 * (`ZAnimNodeRef.parent`, `ZANIM_PARENT_SENTINEL_READING`) is placed beneath its parent's placement only, never over the
 * world, and its search mode is not read -- `FUN_0026f4e0` resolves the parent first (recursively) and looks the name
 * up beneath that node with no world fallback (D:L118221-118228); a parent of 0xf9 (`root`) beneath the root's placement
 * (the animation's instance, else its root reference's node, D:L118170-118179: one per placement of the root here, as
 * `SCENE_INSTANCE_SCOPE_READING` takes them); `caller` (0xfa) beneath the caller's node, which a placement at the map's
 * load has not, so nothing; a parent past the table nothing (`ZANIM_PARENT_OUT_OF_TABLE_PLACEHOLDER`). Parent 0 is
 * unchanged (`NODE_REF_SCOPE_READING`) [reading: the resolver is read, not traced running; the node's find-by-name
 * looks deep (its argument 1 to the node's +0x24 method; research 319 §4.2 U6: the direct children first, then each
 * child's subtree); "beneath" is the port's whole subtree, its search order LATER 1532's open lead. On the disc (research 319 §4.2, U3/U4): 22 in-range parents on MP10, MP11 and MP62, 27 on the
 * campaign maps, 636 parents 0xf9 on the four `otc_` character animations of the twelve].
 */
export const ZANIM_PARENT_SCOPE_READING = { beneathParentOnly: true, rootBeneathRoot: true } as const;

/**
 * AUTOSTART_INITIAL_READING (MAP-02 fix round): an animation whose `Anim_Params` flags read 1 in their low two bits
 * starts with its set at the map's load -- `FUN_0026c600` (D:L116312-116387) starts the set's animations whose runtime
 * bit is set, and research 115 R115.6 reads that bit as `params.flags & 3 == 1` (its menu fader's autostart reading) --
 * and the `OBJECT_ACTIVE_STATE` commands that open its start sequences (activation 1, before any other command) take
 * effect at once: they are part of the opening state, and the round's reset gives that state back (the port saves after
 * them; the original restores and starts the set again, `AUTOSTART_RESET_READING`) [reading: research 209 s9-s10,
 * research 237 §0]. Desert Glory's nine `beerN` (flags 0x21) open with `OBJECT_ACTIVE_STATE beer_parts off` and nothing
 * else.
 */
// LATER 486: the original's gate is `flags & 7 == 1` (research 106 §158-159; FUN_002713f0 D:L119327-119333); the two agree
// unless `flags & 7 == 5`, and no map animation on the disc has it (research 237 §6, `startsWithSetDisc.test.ts`).
export const AUTOSTART_INITIAL_READING = { startsWithSet: (flags: number): boolean => (flags & 3) === 1 } as const;

/**
 * AUTOSTART_RESET_READING (W0, research 237 §0): the round's reset re-runs the animations that start with their set, so
 * an autostart's opening commands hold at round 2 as at round 1. The original restores the references' saved init (saved
 * at the reference's init, before the set starts: `FUN_0026b5e0` D:L115740-115750, a `beer_parts` saved on) and then
 * starts the sets again: online the round's end state's UnInit `FUN_002232a0` (D:L75850-75866) runs, on `common` and
 * `mission` (0x3e5260, 0x3e5268), `FUN_0026c2e0` (D:L116142-116181: every animation stopped, the set's started byte +1
 * cleared), `FUN_0026c4f0` (D:L116270-116309: `FUN_0026b430` per saved reference) and `FUN_0026c600` (D:L116312-116387:
 * runs only while +1 is 0, so again); the offline reopen `FUN_002ac0e0` (D:L151966-151983: the same stop and restore on
 * 0x3f12f8/0x3f1300, `common`/`mission`) is followed by the round's start `FUN_002a7d40` (D:L149735-149742), which starts
 * both sets. Every start of a 0x21 animation is `FUN_002713f0` (flags bit 11 clear: never `FUN_00271250`/`FUN_00271390`,
 * whose later-start branch skips kind 3, D:L116360-116366; `beerN` and `set_apache` are kind 1). The port: `reset`
 * restores the saved references, then re-applies every autostart's opening `OBJECT_ACTIVE_STATE` commands in file order
 * (`MapMeta.autostart`; `openingCommands`, VALVE ops passed over) -- MP6's `beer_parts` off again, MP73's `chopper1` off
 * and `radio_call` on (neither saved). The room runs no autostart program (its world leaves `runAutostartPrograms`
 * unset). The page runs them after this opening (`WorldState.startAutostarts`, AS-1): the waits, loops, sounds and
 * calls. An opening VALVE op's value is not kept (the reset's own clear to 0 is what the disc's opening valve ops set).
 * `OBJECT_MOTION_SI_SCRIPT` flies its node from its script (`./worldState` `SI_SCRIPT_MOTION_PLACEHOLDER`) [reading: the
 * restore-then-start order is read, not watched; so is the runtime test `FUN_0026c600` makes (byte +5 bit 3 of the
 * animation) being `Anim_Params` flags bit 11 (research 106) -- a reading, not a trace; one look at a Desert Glory bottle
 * and Sandstorm's (MP73) radio in round 2 settles it].
 */
export const AUTOSTART_RESET_READING = 're-run' as const;

/**
 * The node references an autostarting animation turns off or on at its start, in order (`AUTOSTART_INITIAL_READING`):
 * each activation-1 sequence's `OBJECT_ACTIVE_STATE` commands up to its first command that is neither that nor a
 * `VALVE` -- a valve op takes no time, so MP73's `set_apache` (`chopper1` off, three valves set to 0, `radio_call` on)
 * reaches its last command in the same frame. The valves themselves are not kept: the round's reset clears every
 * valve to 0 (`FUN_002b5510`), which is what the disc's opening valve ops set (`AUTOSTART_RESET_READING`).
 */
function openingCommands(anim: ZAnimArchive['sets'][number]['anims'][number]): { ref: ZAnimNodeRef; on: boolean }[] {
  let program: ReturnType<typeof decodeEffectProgram>;
  try { program = decodeEffectProgram(anim); } catch { return []; }
  const out: { ref: ZAnimNodeRef; on: boolean }[] = [];
  for (const seq of program.sequences) {
    if (seq.activation !== 1) continue;
    for (const op of seq.ops) {
      if (op.op === 'valve') continue;
      if (op.op !== 'active') break;
      const ref = op.node >= 0 ? anim.nodeRefs[op.node] : undefined;
      if (ref) out.push({ ref, on: op.on });
    }
  }
  return out;
}

const isInit = (r: ZAnimNodeRef): boolean =>
  r.init.deactivate || r.init.saveActive || r.init.saveTranslation || r.init.saveRotation || r.init.saveParent;

/**
 * LATER 1952 batch 5c: whether a node reference names the map's world root -- `FUN_00269e00` returns the root for its own
 * name (D4:L120906-120912), the root named with the map it is loaded by (`FUN_00336340` D4:L238196, `FUN_0033d920`
 * D4:L242415). MP12's `tower_part_fly` names it once r0004's load has renamed its `m17` (`./sceneHealth`
 * `R0004_NAME_EDITS`). Reading, pending review.
 */
export function mapRootName(name: string | undefined, stem: string): boolean {
  return !!name && !!stem && name.toLowerCase() === stem.toLowerCase();
}

/**
 * Reads a map's metadata. `models` is the archive's scene graph (the caller has it); `anims` its `MZANIM.ZAR`, read
 * here when not given. `joined` (LATER 1805): the graph with its asset libraries joined (`hullModels`) -- its nodes the
 * own walk does not hold are appended as instances past `libraryFrom`, so a reference, a program and the world's state
 * reach a library model's node as the original's do (`LIBRARY_REGISTRY_READING`); every own id, own path's opening and
 * own destructible is as without it. Without it, the own graph's alone. Never throws: what does not read is a diagnostic.
 */
export function readMapMeta(bytes: Uint8Array, toc: ZdbEntry[], stem: string, models: SceneNode[], anims?: ZAnimArchive, joined?: SceneNode[]): MapMeta {
  const diagnostics: string[] = [];
  const { actions, diagnostics: actionLines } = readMapActions(bytes, toc, stem, models);
  diagnostics.push(...actionLines);

  let flat: ReturnType<typeof flattenScene> = [];
  try {
    flat = flattenScene(models, 'worldmodel');
  } catch (e) {
    diagnostics.push(`meta: ${e instanceof Error ? e.message : String(e)}`);
  }
  const libraryFrom = flat.length;
  // LATER 1805: the library parts, appended in the joined walk's order (own ids unchanged; PF.R15, the owner's append).
  if (joined && joined !== models) {
    try {
      const ownPaths = new Set(flat.map((f) => f.path));
      flat = [...flat, ...flattenScene(joined, 'worldmodel').filter((f) => !ownPaths.has(f.path))];
    } catch (e) {
      diagnostics.push(`meta: joined: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const instances = flat.map((f, id): MapInstance => ({ id, path: f.path, node: f.node.name, modelName: f.modelName, root: rootOf(f.path) }));
  const instanceByPath = new Map<string, number>();
  for (const i of instances) if (!instanceByPath.has(i.path)) instanceByPath.set(i.path, i.id);
  const worlds = new Map<string, readonly number[]>();
  for (const f of flat) if (!worlds.has(f.path)) worlds.set(f.path, Array.from(f.world));

  let archive = anims;
  if (!archive) {
    try {
      archive = parseAnimSets(Zar.parse(zdbMember(bytes, toc, 'MZANIM.ZAR')));
    } catch (e) {
      diagnostics.push(`meta: MZANIM.ZAR: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // r0004 parity A18 (research 376 §4): the archive as r0004's load leaves it, for every reader below.
  if (archive) archive = r0004NameEdits(missionNameOf(stem), archive);
  // PAR-92: a parent past its table is kept unresolved by the reader (`ZANIM_PARENT_OUT_OF_TABLE_PLACEHOLDER`): said here.
  for (const anim of archive?.sets.flatMap((s) => s.anims) ?? []) for (const r of anim.nodeRefs) if (r.unresolved) diagnostics.push(`meta: ${r.unresolved}`);
  const byPath = new Map<string, MapInitial>();
  const autostart: { path: string; on: boolean }[] = [];
  const find = (name: string, scope: string | null): string | null => {
    const n = name.toLowerCase();
    return instances.find((i) => i.node.toLowerCase() === n && (scope === null || (i.path !== scope && under(i.path, scope))))?.path ?? null;
  };
  const placements = (name: string): string[] => {
    const n = name.toLowerCase();
    return instances.filter((i) => i.node.toLowerCase() === n).map((i) => i.path);
  };
  const keep = (path: string, r: ZAnimNodeRef): void => {
    const was = byPath.get(path);
    const saveTransform = r.init.saveTranslation || r.init.saveRotation;
    byPath.set(path, {
      path, deactivate: (was?.deactivate ?? false) || r.init.deactivate, saveActive: (was?.saveActive ?? false) || r.init.saveActive,
      saveTransform: (was?.saveTransform ?? false) || saveTransform, saveParent: (was?.saveParent ?? false) || r.init.saveParent,
      ...(saveTransform || was?.saveTransform ? {
        saveTranslation: (was?.saveTranslation ?? false) || r.init.saveTranslation, saveRotation: (was?.saveRotation ?? false) || r.init.saveRotation,
      } : {}),
    });
  };
  for (const anim of archive?.sets.flatMap((s) => s.anims) ?? []) {
    const refs = anim.nodeRefs.filter(isInit);
    const opening = AUTOSTART_INITIAL_READING.startsWithSet(anim.params.flags) ? openingCommands(anim) : [];
    if (refs.length === 0 && opening.length === 0) continue;
    const rootRef = anim.nodeRefs[anim.params.rootNodeIndex];
    const rootName = rootRef && rootRef.name !== 'NA' ? rootRef.name : null;
    const roots = rootName === null ? [] : placements(rootName);
    // SUP-02 (SCENE_INSTANCE_SCOPE_READING, research 210 s6): a search-0 reference is looked up beneath each placement
    // of the root first, the world's first placement only where a placement holds none -- as `./sceneHealth`'s
    // `placeRefs` places a program's references -- so each of Frostfire's three slabs saves its own pane1.
    const worldPaths = (name: string): string[] => {
      if (roots.length === 0) return placements(name).slice(0, 1);
      const first = placements(name)[0];
      return [...new Set(roots.map((root) => find(name, root) ?? first).filter((p): p is string => p !== undefined))];
    };
    const beneath = (name: string, parents: readonly string[]): string[] =>
      [...new Set(parents.map((p) => find(name, p)).filter((p): p is string => p !== null))];
    // PAR-92 (ZANIM_PARENT_SCOPE_READING): a non-zero parent places the reference beneath the parent's placements only.
    // `seen` guards a parent chain that loops back (none on the disc).
    const pathsOf = (r: ZAnimNodeRef, seen: ReadonlySet<ZAnimNodeRef> = new Set<ZAnimNodeRef>()): string[] => {
      if (r === rootRef) return roots;
      if (r.parent === 'root') return beneath(r.name, roots);
      if (typeof r.parent !== 'number') return [];                   // `caller`, or a parent past the table: none at the load
      if (r.parent !== 0) {
        const parent = anim.nodeRefs[r.parent];
        return parent && !seen.has(parent) ? beneath(r.name, pathsOf(parent, new Set([...seen, r]))) : [];
      }
      // NODE_REF_SEARCH_3_READING: search 3 is search 0's world lookup without its global fallbacks.
      return r.search === NODE_REF_SCOPE_READING.world || r.search === NODE_REF_SEARCH_3_READING.search ? worldPaths(r.name)
        : r.search === NODE_REF_SCOPE_READING.underRoot ? roots.map((root) => find(r.name, root)).filter((p): p is string => p !== null) : [];
    };
    const scopeOf = (r: ZAnimNodeRef): string => (r.parent === 0 ? `search ${r.search}` : `search ${r.search}, parent ${r.parent}`);
    const missing: string[] = [];
    for (const r of refs) {
      const paths = pathsOf(r);
      // The map's own name is its root (`FUN_00269e00` D4:L120906-120912): placed, though no instance carries it.
      if (paths.length === 0 && !mapRootName(r.name, stem)) missing.push(`${r.name} (${scopeOf(r)})`);
      for (const path of paths) keep(path, r);
    }
    // MAP-02 fix round (AUTOSTART_INITIAL_READING): an animation started with its set turns its nodes off at once.
    // W0: a reference of another scope (MP73's `radio_call`, search 3) is placed as the program runner places it
    // (`./sceneHealth` `placeRefs`: beneath the root, else the world's first placement), so the replay reaches it.
    // PAR-92: a reference with a parent is placed beneath it, whatever its search (ZANIM_PARENT_SCOPE_READING).
    const openingPaths = (r: ZAnimNodeRef): string[] => (r === rootRef || r.parent !== 0 || r.search === NODE_REF_SCOPE_READING.world
      || r.search === NODE_REF_SCOPE_READING.underRoot ? pathsOf(r) : worldPaths(r.name));
    for (const { ref, on } of opening) {
      for (const path of openingPaths(ref)) {
        autostart.push({ path, on });
        const was = byPath.get(path);
        if (on && !was?.deactivate) continue;                      // on, and nothing turned it off: nothing to say
        byPath.set(path, { ...was, path, deactivate: !on, saveActive: was?.saveActive ?? false, saveTransform: was?.saveTransform ?? false, saveParent: was?.saveParent ?? false });
      }
    }
    if (missing.length === 0) continue;
    if (rootName === null) diagnostics.push(`meta: zAnim ${anim.name} has no root reference: ${missing.join(', ')} not placed`);
    else if (roots.length === 0) diagnostics.push(`meta: zAnim ${anim.name}: its root ${rootName} is not placed (a template): ${missing.length} references unresolved`);
    else diagnostics.push(`meta: zAnim ${anim.name}: ${missing.join(', ')} not placed under ${rootName}`);
  }
  const initial = [...byPath.values()].sort((a, b) => instanceByPath.get(a.path)! - instanceByPath.get(b.path)!);
  // MAP-06: the destructibles on their placements, and the programs their deaths and the actions run. R4B-05: with the
  // mission's name, r0004's shield edits (`./sceneHealth` `R0004_SHIELD_EDITS`).
  const scene = archive ? ownFirst(sceneOf({ instances }, archive, missionNameOf(stem)), libraryFrom) : undefined;
  // SUP-03: a damage block whose root is placed nowhere (Vigilance's access6, plankaccess1..3) is stored, never a target.
  for (const name of scene?.unplaced ?? []) diagnostics.push(`meta: zAnim ${name}: a destructible whose root is not placed: no target`);
  // Research 386 §3.2: where the programs' FIRE_WEAPON rounds start -- each placement of a node one names (DF-5: the
  // program's own root for a round at -7, `fireNodeNames`).
  const fired = new Set<string>();
  // LATER 782: the names the shore's motions scroll, and measure or move (`MapMeta.motion`).
  const scrolledNames = new Set<string>(), framedNames = new Set<string>(), translatedNames = new Set<string>(), spunNames = new Set<string>();
  // LATER 1952 batch 5 (`./worldState` `flightBegin`): a command 21 FLIGHT's node and its +9 frame node are framed. A
  // part-fly names its node as the caller (-6), so the programs whose flight does are kept by name, and the node each
  // call of one passes as its caller (`CALL_ANIMATION` +9) is framed after the walk.
  // Batch 5c (`./worldState` DEBRIS_SETUP_ROTATION_READING): a flying program's rotate (19, flags 0) reference is framed
  // too, its world 3x3 the rotation the part flies with (`FUN_002642a0` D4:L117671-117677).
  const callerFlown = new Set<string>(), calls: { anim: string; caller: string | null }[] = [], flownNames = new Set<string>();
  for (const anim of archive?.sets.flatMap((s) => s.anims) ?? []) {
    let program: EffectProgram;
    try { program = decodeEffectProgram(anim); } catch { continue; }
    for (const name of fireNodeNames(program)) fired.add(name);
    const named = (node: number): string | null => {
      const n = program.nodes[node === NODE_ROOT ? program.root : node > 0 ? node : -1];
      return n && n !== 'NA' ? n.toLowerCase() : null;
    };
    const rotateRefs: string[] = [];
    let flies = false;
    for (const seq of program.sequences) for (const op of seq.ops) {
      if (op.op === 'rotate' && op.flags === 0 && op.ref > 0) {
        const ref = named(op.ref);
        if (ref && ref !== 'camera') rotateRefs.push(ref);
      }
      if (op.op === 'motion' && (op.motion.flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY)) !== 0) flies = true;
      if (op.op === 'scroll' && runsScroll(op)) {
        const scrolled = named(op.node), mover = named(op.mover);
        if (scrolled) scrolledNames.add(scrolled);
        if (mover) framedNames.add(mover);
      } else if (op.op === 'fromTo' && runsProfileStroke(op)) {
        const moved = named(op.node);
        if (moved) framedNames.add(moved);
      } else if (op.op === 'motion' && (op.motion.flags & MOTION.ANGULAR) !== 0
        && (op.motion.flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY)) === 0) {
        // R364 (`./worldState` `OBJECT_MOTION_SPIN_READING`): a spun node (command 21, flag 0x100, no launch) -- its frame
        // is the rest the turn is about; `camera_effects` is the camera's (`./cameraEffects`).
        const moved = named(op.motion.node);
        // `swingplate`: `./cranes` `CRANE_SWING_NODE_READING` (a literal: cranes imports this module).
        if (moved && moved !== 'camera_effects' && moved !== 'swingplate') { framedNames.add(moved); spunNames.add(moved); }
      } else if (op.op === 'motion' && (op.motion.flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY)) !== 0) {
        for (const node of [op.motion.node, op.motion.frame]) {
          if (node === NODE_CALLER) { callerFlown.add(program.name.toLowerCase()); continue; }
          const moved = node !== 0 ? named(node) : null;
          if (moved && moved !== 'camera_effects') { framedNames.add(moved); if (node === op.motion.node) flownNames.add(moved); }
        }
      } else if (op.op === 'call' && op.caller !== undefined) {
        calls.push({ anim: op.anim.toLowerCase(), caller: named(op.caller) });
      } else if (op.op === 'siScript') {
        // CMD26-MOTION (`./worldState` `SI_SCRIPT_MOTION_PLACEHOLDER`): each sub-record's node, whose own translation and
        // rotation the script writes -- its frames carry the move to the drawing (`WorldHooks.translate`).
        for (const sub of op.subs) { const moved = named(sub.node); if (moved) framedNames.add(moved); }
      } else if (op.op === 'translate' && op.ref > 0 && program.nodes[op.ref]?.toLowerCase() === 'camera') {
        // LATER 951: `FUN_00263890`'s target (+6), held at the camera (`./worldState` `holdsAtCamera`).
        const moved = named(op.node);
        if (moved) { framedNames.add(moved); translatedNames.add(moved); }
      }
    }
    if (flies) for (const ref of rotateRefs) framedNames.add(ref);
  }
  for (const c of calls) if (c.caller && callerFlown.has(c.anim)) { framedNames.add(c.caller); flownNames.add(c.caller); }
  const fireNodes = new Map<string, readonly number[]>();
  for (const f of flat) if (fired.has(f.node.name.toLowerCase()) && !fireNodes.has(f.path)) fireNodes.set(f.path, Array.from(f.world));
  const scrolled: string[] = [], translated: string[] = [], spun: string[] = [], flown: string[] = [];
  const frames = new Map<string, { own: readonly number[]; world: readonly number[]; box?: readonly number[] }>();
  // LATER 1903 (research 436 s4; reading, pending review): over the joined walk, own entries first and as before, then the
  // library parts' -- a program's motion command finds its node by name over the live world the library models are copied
  // into (r0004 `FUN_00261b20` D4:L116121-116123, `FUN_00264400` D4:L117724-117725 through `CZAnim::GetNode` `FUN_002703f0`,
  // the references resolved at the start by `FUN_00270120` D4:L124718-124729; `FUN_002703f0` finds a name beneath the root
  // D4:L124815, else over the world D4:L124833; `FUN_00335330` copies the model and names the copy): M71's and M72's tank
  // treads, MP53's and MP72's skies' library roots, the pavehawk's `rot`, M62's library `ah6` (no draw: held out).
  for (const f of flat) {
    const name = f.node.name.toLowerCase();
    if (scrolledNames.has(name) && !scrolled.includes(f.path)) scrolled.push(f.path);
    if (translatedNames.has(name) && !translated.includes(f.path)) translated.push(f.path);
    if (framedNames.has(name) && !frames.has(f.path)) frames.set(f.path, { own: Array.from(f.node.matrix), world: Array.from(f.world), box: Array.from(f.node.bbox) });
    if (spunNames.has(name) && !spun.includes(f.path)) spun.push(f.path);
    if (flownNames.has(name) && !flown.includes(f.path)) flown.push(f.path);
  }
  // SCENE-REGION-GATE: the held nodes the region gate can refuse, each with its chain (`MapMeta.motion.regionGated`).
  const flagsAt = new Map<string, number>();
  for (const f of flat) if (!flagsAt.has(f.path)) flagsAt.set(f.path, f.node.flags >>> 0);
  const regionGated = translated.map((path) => ({ path, flags: chainFlags(path, flagsAt) }))
    .filter((g) => g.flags.some((flags) => nodeZoneGated(flags) && nodeZone(flags) !== 0));
  const tcmName = tcmNameOf(bytes, toc);   // lane SJ R9: MAP_ACTION_TCM_CAPTION_READING
  return {
    stem, actions, instances, instanceByPath, libraryFrom, initial, diagnostics, ...(scene ? { scene } : {}), ...(autostart.length ? { autostart } : {}),
    ...(fireNodes.size ? { fireNodes } : {}), ...(tcmName !== null ? { tcmName } : {}), ...(worlds.size ? { worlds } : {}), ...(scrolled.length || frames.size ? { motion: { scrolled, ...(translated.length ? { translated } : {}), frames, ...(spun.length ? { spun } : {}), ...(flown.length ? { flown } : {}), ...(regionGated.length ? { regionGated } : {}) } } : {}),
  };
}

/**
 * SCENE-REGION-GATE: the flag words of the nodes on the way down to `path`, the topmost first and its own last -- each
 * prefix of the path that ends at a `/` (a child) or a `=` (the realised prototype) and is a node of the walk. Two nodes
 * of one path (the scene names both the same) give the first's word.
 */
export function chainFlags(path: string, flagsAt: ReadonlyMap<string, number>): number[] {
  const out: number[] = [];
  for (let end = 1; end <= path.length; end++) {
    if (end < path.length && path[end] !== '/' && path[end] !== '=') continue;
    const flags = flagsAt.get(path.slice(0, end));
    if (flags !== undefined) out.push(flags);
  }
  return out;
}

/**
 * LATER 1805 (PF.R15: a destructible's id is its index in `destructiblesOf` order, a protocol id): the destructibles placed
 * on an own instance first, in their order -- each keeps the id it has without the join -- then any placed on a library
 * part (`instance >= libraryFrom`), renumbered after them.
 */
function ownFirst(scene: SceneMeta, libraryFrom: number): SceneMeta {
  const own = scene.destructibles.filter((d) => d.instance < libraryFrom);
  if (own.length === scene.destructibles.length) return scene;
  const library = scene.destructibles.filter((d) => d.instance >= libraryFrom);
  return { ...scene, destructibles: [...own, ...library].map((d, id) => (d.id === id ? d : { ...d, id })) };
}

/**
 * Research 386 §3.2, DF-5: the node names (lower case) a program's `FIRE_WEAPON` rounds start at, for `MapMeta.fireNodes`.
 * `FUN_0025ccb0` resolves the command's i8 +8 through `FUN_0026f4e0` (D:L107229-107230) and starts the round at that
 * node's world position (`FUN_00310980`, D:L107232). A positive index is the program's node reference; -7 (`NODE_ROOT`,
 * 0xf9) is answered with the context's instance (+0x3c), else the reference at the animation's root index (byte +1;
 * D:L118170-118180) -- the program's own root, the placement its run is on (`WorldState`'s `at(NODE_ROOT)`, the run's
 * `root`): Desert Glory's `destroy_fuel1/2` fire at their barrels so. 0 is no node (the offset alone); -6 (`NODE_CALLER`,
 * 0xfa, D:L118164-118169) is the context's caller, not a node of the program, and names none here.
 */
export function fireNodeNames(program: EffectProgram): string[] {
  const out = new Set<string>();
  for (const seq of program.sequences) for (const op of seq.ops) {
    if (op.op !== 'fireWeapon') continue;
    const index = op.node === NODE_ROOT ? program.root : op.node > 0 ? op.node : -1;
    const name = index < 0 ? undefined : program.nodes[index];
    if (name && name !== 'NA') out.add(name.toLowerCase());
  }
  return [...out];
}

/**
 * Where the renderer's name rule for alternate states (`./loadMap` `ALTERNATE_STATE`, hidden by name) and zAnim's
 * initial state (`MapMeta.initial`, a placement under a deactivated path) disagree, over the placements under a path
 * the map's zAnim references name (the lamps' `nolight` and what only the common set names are not zAnim's to judge
 * here): one line, or null when they agree. MAP-02 switches the renderer to `initial`; until then the line says where.
 */
export function alternateDisagreement(paths: readonly string[], hiddenByName: (path: string) => boolean, initial: readonly MapInitial[]): string | null {
  const off = initial.filter((e) => e.deactivate).map((e) => e.path);
  const named = initial.map((e) => e.path);
  const hiddenOnly: string[] = [], offOnly: string[] = [];
  for (const p of paths) {
    if (!named.some((root) => under(p, root))) continue;
    const byName = hiddenByName(p), byZAnim = off.some((root) => under(p, root));
    if (byName && !byZAnim) hiddenOnly.push(p);
    else if (byZAnim && !byName) offOnly.push(p);
  }
  if (hiddenOnly.length === 0 && offOnly.length === 0) return null;
  const first = (list: string[]): string => (list.length ? `, first ${list[0]}` : '');
  return `alternate: the name rule and zAnim's initial state disagree -- ${hiddenOnly.length} placements hidden by name that zAnim leaves active${first(hiddenOnly)}; ${offOnly.length} shown that zAnim deactivates${first(offOnly)} (MAP-02 replaces the rule)`;
}

/**
 * PF-31 (ruling PF.R51): one of the map's fixed spectator views, `READERM.ZAR/mission.rdr`'s `Scenic_Views` -- the
 * places the spectator camera's mode 2 steps through (`FUN_002ab260` over the list, `FUN_00295260` D:L139531-139585;
 * research 91 §12, 190 §2: camera views, not rules). `at` in world units, `pitch` / `yaw` / `roll` in degrees.
 */
export interface ScenicView { name: string; at: [number, number, number]; pitch: number; yaw: number; roll: number }

/**
 * SCENIC_VIEWS_READING: the `Scenic_Views` layout, as transcribed from the fixtures' `mission.rdr` (MP2's six, MP6's
 * nine, MP72's eleven; research 232 §5): a list of records `Pos (x y z) Rot (a b c) Desc (name)`; `FUN_002ab260`
 * (D:L151453) copies a record's first three floats to the camera's position and the next three (`+0xc..+0x14`) to its
 * angles, its name at `+0x18`. `Rot` read as pitch (down negative; MP72 writes it 0-360, 337 for -23, folded to
 * (-180, 180]), yaw (the port's yaw convention: MP6's Hostage Room and Hostage Building views face the cell door at
 * 243 and 333 by the port's `atan2(-dx, -dz)`, against 238 and 328 written) and roll (0 on every view read). Not
 * measured running: whether the engine applies `Rot` in this order is owed a capture (a scenic view's picture).
 */
export const SCENIC_VIEWS_READING = { fields: ['Pos', 'Rot', 'Desc'], rot: ['pitch', 'yaw', 'roll'] } as const;

/** A degree angle folded to (-180, 180]: MP72's 337 is -23. */
function signedDegrees(v: number): number {
  const a = ((v % 360) + 360) % 360;
  return a > 180 ? a - 360 : a;
}

/** The `Scenic_Views` of a decoded `mission.rdr` (SCENIC_VIEWS_READING), in file order; a record that does not read is left out. */
export function scenicViewsFromRdr(mission: RdrNode): ScenicView[] {
  const list = rdrGet(mission, 'Scenic_Views');
  if (!Array.isArray(list)) return [];
  // One record is unwrapped by `rdrGet` (a one-element list): the record itself then, not a list of them.
  const records = list.length > 0 && typeof list[0] === 'string' ? [list] : list;
  const out: ScenicView[] = [];
  for (const record of records) {
    if (!Array.isArray(record)) continue;
    const pos = rdrGet(record, 'Pos'), rot = rdrGet(record, 'Rot'), desc = rdrGet(record, 'Desc');
    if (!Array.isArray(pos) || pos.length !== 3 || !Array.isArray(rot) || rot.length !== 3) continue;
    const p = pos.map(Number), r = rot.map(Number);
    if (![...p, ...r].every(Number.isFinite)) continue;
    out.push({ name: typeof desc === 'string' ? desc : '', at: [p[0]!, p[1]!, p[2]!], pitch: signedDegrees(r[0]!), yaw: r[1]!, roll: signedDegrees(r[2]!) });
  }
  return out;
}

/**
 * A decoded `mission.rdr`'s `Tcm` `NODEACTION_ROOTNAME` (CALL AIRSTRIKE on the four radio maps), or null when the file
 * names none or it is empty (`./mapActions` `MAP_ACTION_TCM_CAPTION_READING`; carried from the closed #848).
 */
export function tcmNameFromRdr(script: RdrNode): string | null {
  const mission = Array.isArray(script) && Array.isArray(script[0]) && typeof script[0][0] === 'string' ? script[0] : script;
  const tcm = rdrGet(mission as RdrNode[], 'Tcm');
  if (!Array.isArray(tcm)) return null;
  const name = rdrGet(tcm as RdrNode[], 'NODEACTION_ROOTNAME');
  const text = typeof name === 'string' ? name : Array.isArray(name) && typeof name[0] === 'string' ? name[0] : '';
  return text !== '' ? text : null;
}

/** The map archive's `tcm` root name (`tcmNameFromRdr`); null without the file or the key. Never throws. */
export function tcmNameOf(bytes: Uint8Array, toc: ZdbEntry[]): string | null {
  try {
    const readerm = Zar.parse(zdbMember(bytes, toc, 'READERM.ZAR'));
    const mission = readerm.root.children.find((k) => k.name.toLowerCase() === 'mission.rdr');
    return mission ? tcmNameFromRdr(parseRdr(readerm.data(mission))) : null;
  } catch { return null; }
}

/** The map's scenic views off its archive's `READERM.ZAR/mission.rdr` (read as `./loadMap`'s `missionName` reads `description`); none without the file. */
export function scenicViewsOf(bytes: Uint8Array, toc: ZdbEntry[]): ScenicView[] {
  const readerm = Zar.parse(zdbMember(bytes, toc, 'READERM.ZAR'));
  const mission = readerm.root.children.find((k) => k.name.toLowerCase() === 'mission.rdr');
  return mission ? scenicViewsFromRdr(parseRdr(readerm.data(mission))) : [];
}
