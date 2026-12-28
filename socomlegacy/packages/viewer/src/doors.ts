import { Zar, zdbMember, type ZdbEntry } from '@s2u/archive';
import {
  aiCellIndex, decodeEffectProgram, flattenScene, GAME_FRAME_DT, NODE_CALLER, NODE_ROOT, readAiMaps, parseAnimSets,
  surfaceMaterial, THROW_POWER_FALL, THROW_POWER_RISE, type SurfaceMaterial,
  type AiGrid, type AiLoc, type AiMaps, type CollisionOwner, type EffectCondition, type EffectOp, type EffectProgram, type Footprint, type Grid, type SceneNode,
} from '@s2u/scene';
import { EffectRun, type EffectHost, type OpTick } from './effectRunner';
import { apply4, invertAffine, matrixOfQuat, mul4, quatMul, quatOfMatrix, quatSlerp, type Quat } from './doorMath';
import { groundPolygons, type GroundData } from './mover';
import { aiCellPoint, bindDoorMarkers } from './doorMarkers';
import { locateAiCell } from '@s2u/scene';
import { ACTION_TYPE_CODES, readActionRecords, VALVE_LOCKED, type MapAction } from './mapActions';
import { actionRayDetail } from './equipment';
import { under } from './mapMeta';
import type { DoorWire } from './net/protocol';

/**
 * The map's doors (socomlegacy/docs/research/92-doors.md): what the action button does to one, headless -- the page and the
 * multiplayer server run this same code (`./sim`).
 *
 * **The game's door** is a `DOOR` record of `READERM.ZAR/actions.rdr` (`node`, `valve`, `anim`, `range`, `elevation`;
 * the loader is `FUN_002b4230`, registered as `EXECUTE_ACTION`): the scene node that swings, the `CValve` that holds
 * its state (the short at `+4`: 0 shut, 1 open, 99 locked -- `FUN_002b46f0`), the `MZANIM.ZAR` animations that swing
 * it, and the reach. The action button (`FUN_00592d50`'s `0x2000` branch, decomp 452002-452022) takes the action on
 * the node under the reticle (`FUN_005aa240`, 463830: that node or one of its parents names an action, and the SEAL is
 * within `range` of the reticle's point on the ground plane and inside `elevation` in height); `FUN_002b44e0` (156787)
 * refuses it while the door's last animation still runs, else starts the animation `FUN_005ec4e0` picks (the second
 * of two only under its side test) with the node and the valve as its context (`FUN_00272bb0(anim, 1, 3, node, 4,
 * valve, ...)`) and logs the use to the net (`FUN_002bb5b0`). The animation does the rest: reads the valve, orders the
 * presser toward the door (`ai::MOVE`, `DoorHooks.move`: waited for on an AI presser only, LATER 1206), pushes `Open door` on the presser's
 * body (`ai::ANIMATE` 63, `DoorHooks.animate`; `OPEN_DOOR_TYPE`) and holds 0.25 s, swings the node's rotation to the
 * other stop (`OBJECT_MOTION_FROM_TO` with its rotation flag, a quaternion slerp: `FUN_0025fe70` / `FUN_0025f9b0`),
 * plays the door's sound and sets the valve (its `ai::EVENT` is an AI noise no round has an AI to hear). Nothing shuts
 * a door by itself within a round; the round's start shuts them all (`DoorSet.reset`, ruling PF.R10).
 *
 * **Here** a door is its node's matrices, the collision owners under the node -- the leaf's polygons, turned in place
 * in the hull (`CollisionOwner.sweep` readies the grid and the mover for that) -- and its animations decoded
 * (`decodeEffectProgram`), run by the effects' sequencer (`./effectRunner`) with a host that knows the door's node and
 * valves. The page draws the leaf where the hooks say (`WorldView.moveNode`); the server sends `wire` in its snapshots.
 */

/** One door of a map, as the worker hands it to the page and the server reads it: plain data. */
export interface DoorSpec {
  /** Its place among the map's doors (the `DOOR` records of `actions.rdr`, in order): its number on the wire. */
  index: number;
  /** The scene node that swings (`bdoor_4`), and its path in the scene walk (`WorldView.moveNode`). */
  node: string;
  path: string;
  /** The `CValve` that holds its state. */
  valve: string;
  /** `range`: how far from the reticle's point on the leaf the SEAL may stand, on the ground plane; `elevation` in height, -1 for any. */
  range: number;
  elevation: number;
  /** The animations `anim` names that the map holds, decoded, in its order: the first is the swing, a second the kick. */
  programs: EffectProgram[];
  /** The node's own matrix as the disc holds it (row-major, row vectors), and its parent's world matrix. */
  local: number[];
  parent: number[];
  /** Indices into the hull's owners (`GroundData.owners`): the polygons that swing with it. */
  owners: number[];
  /** The ground-plane box the leaf can reach: the square round the hinge through the leaf's farthest point. */
  sweep: Footprint;
  /**
   * H345 / LATER 362c: the first AI-map marker the load binds to this door's action (`./doorMarkers` `bindDoorMarkers`,
   * the lookup `FUN_0052daa0` D:L397139 makes for the kick): its cell, its word +4 and +8 as the disc holds them (the id in
   * bits 4-19 still the disc's 0xffff; the action's load index the binding gave it is `action`), and its
   * sub-map's grid (its record; the presser's cell is its +0xe8, `kickPresserCell`, the x and z alone compared: the review
   * F3). Absent: none binds it -- never kicked.
   */
  marker?: DoorKickMarker;
  /**
   * LATER 2001 (#1017; a port fix, no original behaviour): the leaf's polygons as the load placed them (`ownersAtRest`),
   * the rest a door set poses from and stands in the hull (`restInHull`). Kept here, not taken from the hull, because the
   * front end hands the same decoded map to every mount of a mission and a last match's door set leaves its leaves
   * posed in that hull. Absent (a spec built without the load): the hull's points as they stand, as before.
   */
  rest?: OwnerRest[];
}

/**
 * LATER 2001: one hull owner's polygons as the load placed them: its path (to find it again in a hull repacked or
 * remapped, `forge/hide.ts` `ownersAfter`) and each polygon's points, world space, plain numbers (the float32 values).
 */
export interface OwnerRest { path: string; points: number[][] }

/** LATER 2001: the owners `mine` (indices into `owners`, polygons in `polys`) as they stand at the load. */
export function ownersAtRest(
  owners: readonly { path: string; first: number; count: number }[], polys: readonly { points: Float32Array }[], mine: readonly number[],
): OwnerRest[] {
  return mine.map((i) => {
    const o = owners[i]!;
    return { path: o.path, points: polys.slice(o.first, o.first + o.count).map((p) => Array.from(p.points)) };
  });
}

/**
 * LATER 2001: a moving leaf's rest for a door set (a door's, a gate's, a hook's): each polygon of the owners `ownerIndices`
 * in `ground` with its offset in the hull's points, at the load's points when `kept` holds its owner (same path, same
 * polygon and point counts) -- and the hull written back to them, so the new set's collision stands where the drawing is
 * rebuilt -- else at the hull's points as they stand. `polys` is `groundPolygons(ground)`.
 */
export function restInHull(
  ground: GroundData | null, polys: readonly { points: Float32Array }[], ownerIndices: readonly number[], kept: readonly OwnerRest[] | undefined,
): { offset: number; points: Float32Array }[] {
  const out: { offset: number; points: Float32Array }[] = [];
  if (!ground) return out;
  const base = ground.points.byteOffset;
  const used = new Set<number>();
  for (const o of ownerIndices) {
    const owner = ground.owners[o];
    if (!owner) continue;
    const mine = polys.slice(owner.first, owner.first + owner.count);
    const k = kept?.findIndex((r, j) => !used.has(j) && r.path === owner.path && r.points.length === mine.length
      && r.points.every((pts, n) => pts.length === mine[n]!.points.length)) ?? -1;
    if (k >= 0) used.add(k);
    mine.forEach((p, n) => {
      const points = Float32Array.from(k >= 0 ? kept![k]!.points[n]! : p.points);
      if (k >= 0) p.points.set(points);
      out.push({ offset: (p.points.byteOffset - base) / 4, points });
    });
  }
  return out;
}

/** A door's bound marker as the kick reads it (`DoorSpec.marker`): plain data. */
export interface DoorKickMarker { loc: AiLoc; word: number; flags: number; grid: AiGrid; action: number }

/** The valve value that locks a door (`FUN_002b46f0`, `FUN_005aa240`: `*(short *)(valve + 4) != 99`): `./mapActions`'. */
export { VALVE_LOCKED };

/**
 * The `DOOR` actions of a map archive, each on its scene node with its polygons and animations; none on a map without
 * `actions.rdr`. `owners` are the hull's (`mapCollision`'s, indexing `polys`: the worldmodel's, then the clutter's, research 422; a door's
 * path never meets a `clutter/...` owner); the doors mark theirs with
 * `sweep` as they are found, so pack the ground after this. Never throws: what does not read is a diagnostic. `stem` names
 * the map, whose AI maps the kick markers bind on as r0004 holds them after load (`readAiMaps`, research 75 section 12).
 */
export function readDoors(
  bytes: Uint8Array, toc: ZdbEntry[], stem: string, models: SceneNode[], owners: CollisionOwner[], polys: readonly { points: Float32Array }[],
): { doors: DoorSpec[]; diagnostics: string[] } {
  const diagnostics: string[] = [];
  // The records through the one parser (`./mapActions`): the page's actions, the room's and the doors' agree.
  const { records, error } = readActionRecords(bytes, toc);
  if (error !== undefined) return { doors: [], diagnostics: [`doors: actions.rdr: ${error}`] };
  const doorRecords = records.filter((r) => r.typeCode === ACTION_TYPE_CODES.DOOR);
  if (doorRecords.length === 0) return { doors: [], diagnostics };
  let programs = new Map<string, EffectProgram>();
  try {
    const archive = parseAnimSets(Zar.parse(zdbMember(bytes, toc, 'MZANIM.ZAR')));
    programs = new Map(archive.sets.flatMap((s) => s.anims).map((a) => [a.name.toLowerCase(), decodeEffectProgram(a)]));
  } catch (e) {
    diagnostics.push(`doors: MZANIM.ZAR: ${e instanceof Error ? e.message : String(e)}`);
  }
  const flat = flattenScene(models, 'worldmodel');
  const markers = kickMarkers(bytes, toc, stem, records, flat, diagnostics);
  const doors: DoorSpec[] = [];
  for (const r of doorRecords) {
    const node = r.node;
    const at = flat.find((f) => f.node.name.toLowerCase() === node.toLowerCase());
    if (!at) { diagnostics.push(`doors: node ${node} is not placed`); continue; }
    const names = r.anims;
    const anims = names.map((a) => programs.get(a.toLowerCase()));
    // The first swings it; a second is the kick (`kick_door`, `FUN_005ec4e0`; LATER 362b, `doorPick`).
    if (!anims[0]) { diagnostics.push(`doors: ${node}: animation ${names[0] ?? '(none)'} not in MZANIM.ZAR`); continue; }
    // A missing second one is left out, as the game's loader leaves it (it appends an animation only when `FUN_0026a250`
    // finds it, D:L157381-157400; the first, D:L157053-157056): the record holds one, `FUN_005ec4e0` answers 0 (+8 < 2),
    // so the door is opened however the button is held -- Chain Reaction's (LATER 362b's review F1).
    names.forEach((a, k) => {
      if (k > 0 && !anims[k]) {
        diagnostics.push(`doors: ${node}: kick animation ${a} not in MZANIM.ZAR; the swing ${names[0]} is read (the record holds one animation, as the game loads it: research 92 section 6)`);
      }
    });
    const mine = owners.map((o, i) => (under(o.path, at.path) ? i : -1)).filter((i) => i >= 0);
    if (mine.length === 0) diagnostics.push(`doors: ${node} has no collision under it`);
    const hinge = apply4(at.world, 0, 0, 0);
    let reach = 0;
    for (const i of mine) {
      const o = owners[i]!;
      for (const p of polys.slice(o.first, o.first + o.count)) {
        for (let k = 0; k < p.points.length; k += 3) reach = Math.max(reach, Math.hypot(p.points[k]! - hinge[0], p.points[k + 2]! - hinge[2]));
      }
    }
    const sweep: Footprint = { minX: hinge[0] - reach, maxX: hinge[0] + reach, minZ: hinge[2] - reach, maxZ: hinge[2] + reach };
    // LATER 142: a door's owner carries no frame (`CollisionOwner.frame`): the original builds the collider's frame live
    // each call (`FUN_003109f0` D:L212151 walks the current matrices), and the port turns the door's points in place in
    // the world, so the world frame is the live one for the walk and the climb; a frame kept from the load would go stale
    // as the door moves. LATER 146: it is kept as `restFrame` for the forge's pieces of a door prototype, which stand
    // still (`forge/ground.ts` `modelFrame`), and never reaches the walk (`groundPolygons` copies `frame` alone).
    for (const i of mine) { const o = owners[i]!; o.sweep = sweep; if (o.frame) o.restFrame = o.frame; delete o.frame; }
    doors.push({
      index: doors.length, node: at.node.name, path: at.path, valve: r.valve,
      range: r.range, elevation: r.elevation,
      programs: anims.filter((p): p is EffectProgram => p !== undefined),
      local: Array.from(at.node.matrix), parent: Array.from(mul4(invertAffine(at.node.matrix), at.world)),
      owners: mine, sweep, rest: ownersAtRest(owners, polys, mine),   // LATER 2001: the leaf as the load placed it
      ...(markers.has(records.indexOf(r)) ? { marker: markers.get(records.indexOf(r))! } : {}),
    });
  }
  return { doors, diagnostics };
}

/**
 * H345 / LATER 362c: each action's first bound marker, by the action's load index (its place in `records`, D:L157310) --
 * the markers bound at load (`bindDoorMarkers`, every record in load order at its node's first placement,
 * `MARKER_BIND_POSITION_READING`) and the first in the file's order taken for each action, as `FUN_0052daa0`'s lookup
 * (D:L397139) walks them. A map with no `AIMAPS.MPS`, or one that will not read or bind, binds none: a diagnostic.
 */
function kickMarkers(
  bytes: Uint8Array, toc: ZdbEntry[], stem: string, records: readonly { node: string }[], flat: ReturnType<typeof flattenScene>, diagnostics: string[],
): Map<number, DoorKickMarker> {
  const out = new Map<number, DoorKickMarker>();
  if (!toc.some((e) => e.name.toLowerCase().endsWith('aimaps.mps'))) return out;   // `zdbMember`'s own match
  try {
    const ai = readAiMaps(zdbMember(bytes, toc, 'AIMAPS.MPS'), stem);
    const where = new Map<string, [number, number, number]>();
    for (const f of flat) {
      const name = f.node.name.toLowerCase();
      if (!where.has(name)) { const p = apply4(f.world, 0, 0, 0); where.set(name, [p[0]!, p[1]!, p[2]!]); }
    }
    const bound = bindDoorMarkers(ai, records.map((r) => ({ node: r.node, at: where.get(r.node.toLowerCase()) ?? null })), (l) => aiCellPoint(ai, l));
    for (const m of bound.values()) {
      if (out.has(m.action)) continue;
      const sub = ai.maps[m.loc.map]!;
      out.set(m.action, {
        loc: { ...m.loc }, word: m.word ?? 0, flags: m.flags ?? 0, action: m.action,
        grid: { index: sub.index, min: [...sub.min], cellsX: sub.cellsX, cellsZ: sub.cellsZ, cellSize: [...sub.cellSize] },
      });
    }
  } catch (e) {
    diagnostics.push(`doors: AIMAPS.MPS: ${e instanceof Error ? e.message : String(e)} -- no door is bound to a marker, none kicks`);
    out.clear();
  }
  return out;
}

/** `FUN_00353fd0`'s tests (the `VALVE` condition). */
export function valveTest(value: number, operation: number, operand: number): boolean {
  switch (operation) {
    case 0: return true;
    case 1: return value !== operand;
    case 2: return value === operand;
    case 3: return value > operand;
    case 4: return value < operand;
    case 5: return value >= operand;
    case 6: return value <= operand;
    default: return false;
  }
}

/** `FUN_00353fd0`'s operations: 0x0b set, 0x0c add, 0x0d subtract (not below 0), 0x0e multiply; the tests leave it. */
export function valveApply(value: number, operation: number, operand: number): number {
  switch (operation) {
    case 0x0b: return operand;
    case 0x0c: return value + operand;
    case 0x0d: return Math.max(0, value - operand);
    case 0x0e: return value * operand;
    default: return value;
  }
}

/**
 * What the page lends the doors: a sound at a place and its volume, and the leaf drawn where it is now (a column-major
 * delta). The volume is the SOUND command's own (flag 0x10's f32 at +8, else 1.0: `FUN_002659c0` 112363-112416).
 */
/**
 * Who pressed a door (`DoorSet.use`): a player's id on the server; `'self'` the page's own press with no room (the page
 * plays the pushed clip on its own body); `'wire'` a swing the page follows off the server's snapshot (`applyWire`: the
 * room's `motion` event carries the clip, so the page plays none for it).
 */
export type DoorActor = number | 'self' | 'wire';

export interface DoorHooks {
  sound?(name: string, at: [number, number, number], volume: number): void;
  /** The door's leaf moved: `delta` (16 floats, three's column-major order) after the disc's placement. */
  moved?(door: DoorSpec, delta: Float32Array): void;
  /**
   * The door program's `ai::ANIMATE` pushed anim type `type` on the actor who pressed (`FUN_005d2f30` phase 1 ->
   * `FUN_00588bc0(actor, type, stance, 0, 0)`, D:L487256-487260; research 92 section 2): the doors' is 63, `Open door`
   * (`OPEN_DOOR_TYPE`, the clip `openDoorClip`). Once a use, one tick after it (the ANIMATE's pre-wait tick).
   */
  animate?(door: DoorSpec, type: number, actor: DoorActor): void;
  /**
   * DF-4 (`DOOR_CALL_READING`): the door program's `CALL_ANIMATION` of `anim` -- MP6's `singleDoor_right` calls
   * `okforhostages` after the open's swing under `IF cdoor1 == 1` and `not_okforhostages` after the close's (Seq_Data
   * +404 / +724, research 175 s5.1). The door runs nothing of it: the holder of the map's world runs it there
   * (`WorldState.doorCall`; the room's `Room` construction). Heard on a quiet run-out too: what it changes is state.
   */
  call?(door: DoorSpec, anim: string): void;
  /**
   * LATER 1206 (research 428 s8.4-s8.5; reading, pending review): the door program's `ai::MOVE` gave the presser's
   * controller a goal -- `point` (world), and `facing` (a flat unit vector toward the node's point) -- as its begin
   * `FUN_005d5d00` does (`FUN_0056daa0(3.0, ctrl, 3, point)`, `FUN_0056d920(ctrl, 3, dir, 0)`, D:L488964-488977). Answer
   * null where the MOVE does not block -- a player (`CSealCtrl`, `CRemoteCtrl`: their vtable +0x38 answers 0,
   * D:L488983-488989), the page's own press, a swing followed off the wire -- else the presser's "done?": arrived (within
   * `DOOR_MOVE_ARRIVE_READING`) AND facing (within `DOOR_MOVE_FACE_READING`) -- the tick's bit 0 or bit 1 (the review's F1);
   * the program waits on it, at most `DOOR_MOVE_TIMEOUT_READING` (`FUN_005d5b40`).
   */
  move?(door: DoorSpec, point: readonly [number, number, number], facing: readonly [number, number, number], actor: DoorActor): (() => boolean) | null;
}

interface Door {
  spec: DoorSpec;
  /** The node's rotation now. */
  q: Quat;
  /** The node's world matrix at rest (as on the disc) and its inverse. */
  world0: Float32Array;
  inv0: Float32Array;
  /** The leaf's polygons at rest, world space, and where they live in the hull's points. */
  rest: { offset: number; points: Float32Array }[];
  run: EffectRun | null;
  /** The rotation now running: its seconds and how far it is. */
  swing: { seconds: number; t: number } | null;
  /** Muted: a swing replayed to catch up with the server makes no sound. */
  quiet: boolean;
  /** The server's last word on it (`applyWire`), for telling a new swing from one already followed. */
  seen: DoorWire | null;
  /** LATER 362: the room's pick for the next swing followed off the wire (`followPick`), or undefined: the first. */
  pick?: 0 | 1;
  /**
   * BOT-DOOR: a swing the server began while this side still ran the last one (`applyWire`), held for that run's end;
   * dropped once the server is at rest (the run-out at rest follows it then).
   */
  queued?: boolean;
  /** Who pressed it last (`use`): the ANIMATE's actor (`DoorHooks.animate`). */
  actor: DoorActor;
  /** LATER 1206: the presser's feet at the use (`use`'s `from`), for the `ai::MOVE`'s direction; null when not given. */
  from?: readonly number[] | null;
  /** P7 (`DOOR_PREDICT_ADAPTATION`): the page's own press run ahead of the room's word, until the room's snapshot settles it. */
  predicted?: DoorPrediction;
}

/** P7: what a predicted press (`DoorSet.predict`) needs to be settled by the room's snapshot, or run back. */
interface DoorPrediction {
  /** The command the press named (the `door` event's `seq`): the room has decided it once its snapshot acks a later one. */
  seq: number;
  /** The door's valve, and its node's rotation, before the press. */
  valve: number;
  q: Quat;
  /** The animation the press picked (`doorPick`): the room's swing is this press's only on the same pick (F2). */
  pick: 0 | 1;
  /** Each valve the predicted run set, at its value before the press (for the run back). */
  valves: Map<string, number>;
}

/**
 * DOOR_PREDICT_ADAPTATION (P7, the online-parity sweep's DMA-2; research 92 sections 6 and 7; a network adaptation): the
 * original runs a door's use on the pressing console -- the button (`FUN_00592d50`'s 0x2000 branch, D:L452002-452022)
 * calls `FUN_002b44e0` (D:L156787-156865), which starts the animation there and only logs the use to the net
 * (`FUN_002bb5b0`) -- so its presser's door swings at the press. The port's room is the authority, a round trip away, so
 * the page predicts its own press (`DoorSet.predict`, from `DoorPage.action`): the program runs here at once -- the
 * valve, the sound, the leaf drawn and its polygons turned in the page's hull -- in the order the room runs it (the use
 * between the press's command and the next, the door's step after the walker's tick: `main.ts`'s frame, `Room.step`).
 * The room's snapshot settles it (`DoorSet.applyWire`): a swing begun there (or its valve changed at rest) is this run,
 * never run again; a snapshot acking a command past the press's with the door at rest on its old valve is a refusal,
 * and the door is put back silently -- the valves the run set and the leaf's rotation as before the press, no sound.
 * No original: the original has no refusal to run back. Its cost: a refused press was heard opening. Not predicted:
 * the presser's clip (`Open door`), still played from the room's `motion` event a round trip late (the swing's actor is
 * `'wire'`) until the room sends the presser's own as an echo (the online lane's half of P7).
 */
export const DOOR_PREDICT_ADAPTATION = 'predicted' as const;

/** The wire's phase of a door at rest (`DoorWire.phase`). */
export const PHASE_REST = 255;

/**
 * DOOR_ROUND_RESET_READING (ruling PF.R10, 2026-10-04): at the round's start every door is shut and at rest -- its valve
 * 0 and its leaf at the disc's rotation, set at once, silently (`DoorSet.reset`). The round's reset `FUN_002ac0e0`
 * (D:L151976-151991) calls `FUN_002b5510` (D:L157445-157456), which zeroes the action valves and stops the running
 * animations, and the zAnim restore (`FUN_0026b430` D:L115690-115721) puts back what the node references saved:
 * Frostfire's `action_reset` names `bdoor_4`, `wdoor_1` and `wdoor_2` with save-rotation (bit 27) and Desert Glory's the
 * same for `cdoor1` (research 209 s4), so on those maps the restored rotation is sourced. The swing is relative to the
 * rotation it starts from (research 92 s2), so a valve zeroed without the rotation restored would open a door the wrong
 * way [reading: that every map's doors are named by such a reference, and the order of the two restores, are not
 * traced; research 209 s10].
 */
export const DOOR_ROUND_RESET_READING = true;

/**
 * The anim type the doors' programs push on the presser (`ai::ANIMATE` +0x30 on every `singleDoor_*` `open` and `close`
 * of Frostfire's `MZANIM.ZAR`, research 92 section 2): 63, `Open door` in the ELF's static anim-type table at 0x661060
 * (`FUN_005e3ff0`; 1 is `Stand`, 132 `Pistol open door`).
 */
export const OPEN_DOOR_TYPE = 63;

/**
 * LATER 362 (research 92 section 6, "Read 2026-10-27"; reading, pending review): the anim type the kick's programs push
 * (`ai::ANIMATE` +0x30 of every `kick_door` / `kick_Door*` on Sandstorm, Guidance and Requiem): 284, `Kick open door`
 * (-> `seal_kickopendoor`). Past the ELF's 137 static names (0x661060) the types are `animset.rdr`'s `type_name`s numbered
 * from 137 in first appearance -- read off the data's consistency (284 exact, `Pistol kick open door` 285), the
 * registration in `FUN_005e3ff0` (D:L495984) not traced. Settles it: that lookup's numbering, read.
 */
export const KICK_DOOR_TYPE_READING = 284;

/**
 * LATER 362: the action button's chased pressure at its release at or past which a two-animation door is kicked
 * (`FUN_005ec4e0` D:L500537: `DAT_00650ae8`, 0.5 off the ELF's data).
 */
export const KICK_PRESS = 0.5;

// H345 / LATER 362c (2026-11-28): the kick's side placeholder ('allow': a kick from any side, in any state, on a door no
// marker binds) is retired by the side rule below (`doorPick`), read in r0004 and matched by the capture
// DOOR-KICK-SIDE-r0004 (research 92 section 6, "The kick's side, settled"; its row in section 7).

/**
 * H345 / LATER 362c (reading, pending review; the capture DOOR-KICK-SIDE-r0004 agrees, measured on one console): the kick's
 * marker gate. r0004 `FUN_005f3cb0` (D4:L542792-542819; r0001 `FUN_005ec4e0` D:L500537-500560) takes the first marker
 * bound to the action (`DoorSpec.marker`) and goes on only when its +8 bit 0x10 is clear (else its type reads 0), its type
 * -- the short at +6's bits 7-11, the word's 23-27 -- is `type` (1), and its state -- the byte at +6's bits 4-6, the word's
 * 20-22 -- is `state` (0: the door shut). The state is the door's valve's low three bits, `valve`: r0004 `FUN_002b71d0`
 * (D4:L166230-166246) REPLACES the marker's state bits with `valve & 7` -- nothing of the disc's bits survives (the review
 * F2; the capture's R7, 0x00800072 shut -> 0x00900072 open on four MP73 doors, is that write at valve 1).
 */
export const KICK_MARKER_GATE = { mask: 0x10, type: 1, state: 0, valve: 7 } as const;

// H345 review F2 (2026-11-28): KICK_MARKER_STATE_READING ('bit 20 of the marker word set while the door valve is non-zero',
// ORed into the disc's bits) is retired by the writer read, `FUN_002b71d0` D4:L166230-166246 (`KICK_MARKER_GATE.valve`).

/**
 * KICK_PRESSER_CELL_READING (H345; the review F3): the presser's AI cell is its body's +0xe8, which `FUN_00518da0` (r0001
 * `FUN_00518ae0` D:L386202-386214) reads x and z of, its sub-map bits ignored -- the last located cell `CAiMap::IsTraversable`
 * (r0004 `FUN_0052c910`, r0001 `FUN_0052a090` D:L394982-395013) accepts, written by `CZSealBody::UpdateAiMapLoc` (r0004
 * `FUN_005be100` D4:L512716-512763; r0001 `FUN_005b7ba0` D:L471278-471318): `kickPresserCell`. Not carried: the original
 * runs it every body frame, the room once a tick after the tick's commands (match `room.ts` `Player.kickCell`) and the page
 * once a frame (`./doorPage`); and its forced rewrite on +0x1061 bit 6 (D:L471309). The capture's thirteen cited presser
 * cells on MP73 are the cell located there (`doorKickSide.devdisc.test.ts`). Settles: a capture of a press made the
 * frame the presser steps off a blocked cell.
 */
export const KICK_PRESSER_CELL_READING = 'the last traversable located cell, updated once a room tick' as const;

/**
 * The presser's +0xe8 after one `UpdateAiMapLoc` (`KICK_PRESSER_CELL_READING`) from `prev`: the cell under `feet` located
 * as the planner locates it (`@s2u/scene` `aiLocate.ts` `locateAiCell`, `FUN_0052dc70` D:L397225-397428) and taken when its
 * soil is traversable (`FUN_0052a090`: not 0, 8, 9 or 10) and its x or z differs from `prev`'s (D:L471284-471286; the
 * sub-map bits not compared); else `prev` held -- a failed locate (D:L471279-471281) or a blocked cell (D:L471288-471306)
 * writes none. No AI maps, no cell.
 */
export function kickPresserCell(ai: AiMaps | undefined, feet: readonly number[] | null, prev: AiLoc | null): AiLoc | null {
  if (!ai || !feet) return ai ? prev : null;
  const loc = locateAiCell(ai, [feet[0]!, feet[1]!, feet[2]!]);
  if (!loc) return prev;
  const sub = ai.maps[loc.map], index = sub ? aiCellIndex(sub, loc.x, loc.z) : -1;
  const word = sub && index >= 0 ? sub.cells[index] : undefined;
  if (word === undefined || [0, 8, 9, 10].includes(word & 31)) return prev;
  return prev && prev.x === loc.x && prev.z === loc.z ? prev : loc;
}

/** `FUN_00519130`'s diagonal per axis, `DAT_0065ab38` (captured; match `hostagePath.ts` `DIAGONAL_AXIS`). */
const KICK_DIAGONAL = 0.7071067690849304;
/** The octants' steps (`FUN_00519130` D:L386473-386531: 0 -z, 1 +x-z, 2 +x, ... 7 -x-z). */
const KICK_DIR = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;

/**
 * The octant from AI cell `from` to cell `to` -- r0004 `FUN_00518da0` (r0001 `FUN_00518ae0` D:L386202-386214): the cells'
 * x and z differences as a flat vector, normalized (`FUN_00309110`: a zero vector stays zero), then `FUN_00518b60`
 * (D:L386241-386308): the hemisphere scan -- 6, 7, 0, 1, 2 when the vector's dot with octant 0 is not negative, else
 * 2..6 -- each candidate `1 - dot` replacing the best only when strictly lower, the best starting at 1 on the scan's
 * first (the same transcription as match `hostagePath.ts` `octantOf`).
 */
export function kickOctant(from: { x: number; z: number }, to: { x: number; z: number }): number {
  let dx = to.x - from.x, dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  if (len !== 0) { dx /= len; dz /= len; }
  const first = -dz >= 0 ? 6 : 2;
  let selected = first, score = 1;
  for (let i = first; i < first + 5; i++) {
    const n = i & 7, d = KICK_DIR[n]!, axis = n & 1 ? KICK_DIAGONAL : 1;
    const candidate = 1 - (dx * d[0] * axis + dz * d[1] * axis);
    if (candidate < score) { score = candidate; selected = n; }
  }
  return selected;
}

/**
 * r0004 `FUN_00519340` (r0001 `FUN_00519080` D:L386449-386470): an octant scored against a direction by their difference
 * (the low bytes, no wrap): 0 -> 1, +-1 -> `DAT_0065ab38`, +-2 -> 0, +-3 -> -`DAT_0065ab38`, else -1.
 */
export function kickScore(octant: number, direction: number): number {
  const d = (octant & 0xff) - (direction & 0xff);
  if (d === 0) return 1;
  if (d === 1 || d === -1) return KICK_DIAGONAL;
  if (d === 2 || d === -2) return 0;
  if (d === 3 || d === -3) return -KICK_DIAGONAL;
  return -1;
}

/**
 * LATER 362 (research 92 section 6; the original's rule, its input an adaptation): the action button's pressure chased
 * one frame of `dt` -- `FUN_00594cf0` (D:L453194-453203) moves the controller's `+0x120` toward the pad's pressure at
 * `THROW_POWER_RISE` (3) a second rising and `THROW_POWER_FALL` (1.5) falling (`DAT_006505e0`, `DAT_006505d8`: the
 * grenade power's rates, research 85 section 2). A browser's button is on or off: `held` stands in for the full press
 * (pressure 1), as Triangle's hold does (`./gamepad` 'stance'). `dt` is one game frame (`GAME_FRAME_DT`: the
 * update runs once a game frame; ACT.R8, a timed hold takes the original's real time, never less) --
 * `./traversalPage` `chaseAction` steps it so: 8 frames held (0.267 s) and the release's frame kick, 7 do not.
 */
export function chaseActionPress(v: number, held: boolean, dt: number): number {
  const p = held ? 1 : 0;
  const f = dt * (p <= v ? THROW_POWER_FALL : THROW_POWER_RISE);
  return v * (1 - f) + p * f;
}

/**
 * LATER 362, H345 / LATER 362c: the animation `FUN_002b44e0` runs for a use with the chased `press` -- r0004 `FUN_005f3cb0`
 * (D4:L542792-542819; r0001 `FUN_005ec4e0` D:L500521-500567): 1, the record's second (the kick), when it holds two (+8 >=
 * 2), it is a door (+0x24 == 0: every `DoorSpec`), the press is at least `KICK_PRESS`, the presser is a player (its
 * controller's `vtbl+0x2c` answers: every presser this is asked for -- the hostage's use picks 0 without asking,
 * `HOSTAGE_DOOR_ACTION_READING`), the bound marker passes `KICK_MARKER_GATE` with the door's `valve & 7` as its state
 * (`FUN_002b71d0`), and the octant from the presser's accepted cell (`cell`, its +0xe8: `kickPresserCell`,
 * `KICK_PRESSER_CELL_READING`) to the
 * marker's scores above 0 against the marker's direction (word bits 0-3; `kickOctant`, `kickScore`): within one octant
 * of it. Else 0, the first. The side is the presser's place, not its facing.
 */
// (LATER 362b's review F1: `spec.programs` is the record's +8 -- the loader appends only the animations the map's
// `MZANIM.ZAR` holds, D:L157381-157400 -- so Chain Reaction's doors, whose kicks are missing, count one.)
export function doorPick(spec: DoorSpec, press: number, cell: { x: number; z: number } | null, valve: number): 0 | 1 {
  if (spec.programs.length < 2 || !(press >= KICK_PRESS)) return 0;
  const m = spec.marker;
  if (!m || (m.flags & KICK_MARKER_GATE.mask) !== 0) return 0;
  if (((m.word >>> 23) & 0x1f) !== KICK_MARKER_GATE.type) return 0;
  if ((valve & KICK_MARKER_GATE.valve) !== KICK_MARKER_GATE.state || !cell) return 0;   // review F2: the state replaced
  return kickScore(kickOctant(cell, m.loc), m.word & 0xf) > 0 ? 1 : 0;
}

/**
 * The clip a pushed door type plays, or null for a type that is not a door's. `animset.rdr` maps `Open door` to
 * `seal_open_door` in `GLOBAL`, which the Seal anim set includes (`READERC.ZAR`; `motion.rdr` playback 0.8 s,
 * `NoInterrupt` 0.5; 14 keys in `MOTION_P.ZAR`), and no set names a `Pistol open door`, so the pistol in the hand plays
 * the same clip (`FUN_0058c820`'s pair swap finds no pistol type in the set, as the crouched throws' do: research 85
 * section 8.1); the type is no registered pair anyway (`FUN_005e1cf0`).
 */
export function openDoorClip(type: number, pistol: boolean): string | null {
  if (type === OPEN_DOOR_TYPE) return 'seal_open_door';
  // LATER 362: the kick -- `Kick open door` -> `seal_kickopendoor`; the set holds `Pistol kick open door`
  // (-> `seal_p_kickopendoor`), so with the pistol in the hand the pair swap plays it (`FUN_0058c820`, research 85 s8.1).
  if (type === KICK_DOOR_TYPE_READING) return pistol ? 'seal_p_kickopendoor' : 'seal_kickopendoor';
  return null;
}

/**
 * The door's clips, for the clip lists that load them where they play (#485's browser check, 2026-10-24: without them the
 * own body drew nothing and no window was sized): the room's (`./simMap` `SIM_CLIPS`: the window from the clip's keys and
 * `motion.rdr` row, `Room.doorMotion`) and both pages' (`./main`'s and `./matchMount`'s asks of the worker: the pose's keys,
 * `./remotePlayers` `flinchPose`).
 */
export const DOOR_CLIPS: readonly string[] = [
  openDoorClip(OPEN_DOOR_TYPE, false)!, openDoorClip(KICK_DOOR_TYPE_READING, false)!, openDoorClip(KICK_DOOR_TYPE_READING, true)!,
];

/**
 * DOOR_MOVE_ORDER_READING -- RETIRED 2026-11-19 by LATER 1206 (research 428 s8.4-s8.5), kept in place with its note: the
 * MOVE is run (`DoorHooks.move`, the `aiMove` case of the door host), its blocking settled by the controller's vtable +0x38
 * (an AI's answers, a player's does not: research 377 s6) and its end read (`DOOR_MOVE_ARRIVE_READING`,
 * `DOOR_MOVE_TIMEOUT_READING`). Still open, for a player: whether a pad-controlled SEAL's controller follows the goal it is
 * given (LATER 1206's player half, the rig's L1206 capture); the port moves no player for it. The text as it stood:
 *
 * DOOR_MOVE_ORDER_READING (research 92 section 7): the door program's `ai::MOVE` (set 2 command 16; research 214 section
 * 9's handler read) orders the presser to the point 18 units from the door's node toward it, facing the node, through the
 * actor's navigation goal (`FUN_0056daa0` / `FUN_0056d920` on the object at actor `+0xc0`, D:L488972-488977). Whether a
 * pad-controlled SEAL obeys that goal -- or only an AI's controller reads it -- is not read; the port moves no body for it.
 * Nor its timing: the MOVE's begin sets its `blocking` bit from whether that `+0xc0` object answers (D:L488983-488989),
 * and a blocking MOVE's tick waits while the object's `+0x3f4` is 5 (D:L488702-488714) -- so where a pad-controlled SEAL
 * has such an object, the MOVE holds the ANIMATE and the swing until it has walked there; the port's MOVE takes no time.
 * Settles both: a capture of the original's SEAL pressed at a door from off its axis.
 */
export const DOOR_MOVE_ORDER_READING = 'not run' as const;

/**
 * DOOR_MOVE_TIMEOUT_READING (LATER 1206; research 428 s8.4; reading, pending review): the seconds a blocking `ai::MOVE`
 * holds the door program at most. The begin sets the controller's goal timer `+0x1c0` (and `+0x1b8`) to `DAT_00650ac0`
 * (D:L488978-488982), 0.4 (0x3ecccccd, the disc's ELF through `tools/elfImage.ts`); the goal driver `FUN_00566dc0` counts
 * it down by the frame's dt and drops the goal at or under 0 (D:L429080-429098), and the MOVE's tick (`FUN_005d5b40`
 * D:L488660-488722) is done once the goal is gone. Counted in game frames (`GAME_FRAME_DT`), as `aiAnimate` counts its
 * waits: 0.4 s is 11.99 frames, 12 counted.
 */
export const DOOR_MOVE_TIMEOUT_READING = 0.4;

/**
 * DOOR_MOVE_ARRIVE_READING (LATER 1206; research 428 s8.4; reading, pending review): the distance at or under which the
 * MOVE's goal is reached. `FUN_0056daa0` stores 3.0 at the controller's `+0x1b4` and the MOVE's begin overwrites it with
 * 1.0 (0x3f800000, D:L488981); `FUN_00566dc0` clears the goal's bit 0 -- arrived -- once the flat distance from the body to
 * the point is at or under `+0x1b4` (D:L429158-429161).
 */
export const DOOR_MOVE_ARRIVE_READING = 1.0;

/**
 * DOOR_MOVE_FACE_READING (LATER 1206's review F1; research 428 s8.5; reading, pending review): the MOVE also holds the
 * program until the body FACES the goal. The begin sets the facing goal (`FUN_0056d920`, its `+0x170` bit 1, D:L432062;
 * called at D:L488975-488977) beside the position's bit 0; the tick blocks while bit 0 OR bit 1 is set
 * (`FUN_005d5b40` D:L488700-488714); the goal driver clears bit 1 only once the turn's residual (vt `+0x9c`) is within
 * `FUN_0052eb60(turn, 0.0, 0.05)` (D:L429178-429185; (E) `DAT_006501e0` 0.0, `DAT_006501e8` 0x3d4ccccd = 0.05, the disc's
 * ELF), the turn running once arrived. The residual's unit is taken as radians of yaw (not read). The timeout clears both.
 */
export const DOOR_MOVE_FACE_READING = 0.05;

/**
 * A use's run on `spec`'s door, in seconds, from its own program (research 92 section 2): the `ai::ANIMATE` head -- its
 * pre-wait, the push's game frame and its post-wait, each counted in whole game frames (`GAME_FRAME_DT`, as `DoorSet`'s
 * runner steps it) -- then the swing (`OBJECT_MOTION_FROM_TO`'s seconds). Frostfire's: 9 frames (0.300 s) and 0.7 s. A
 * close's sound follows its swing on the next step. Null for a program with no swing; a program with no ANIMATE (one
 * read before #485) is its swing alone. A player's use: the `ai::MOVE` takes no time for one (LATER 1206); an AI presser's
 * MOVE holds the program up to `DOOR_MOVE_TIMEOUT_READING` more, which this does not count.
 */
export function useSeconds(spec: DoorSpec): number | null {
  const ops = spec.programs[0]?.sequences.flatMap((s) => s.ops) ?? [];
  const swing = ops.find((o) => o.op === 'fromTo'), head = ops.find((o) => o.op === 'aiAnimate');
  if (swing?.op !== 'fromTo') return null;
  const frames = (s: number): number => Math.ceil(s / GAME_FRAME_DT - 1e-9);
  const lead = head?.op === 'aiAnimate' ? (frames(head.prewait) + 1 + frames(head.postwait)) * GAME_FRAME_DT : 0;
  return lead + swing.seconds;
}

export class DoorSet {
  private readonly doors: Door[];
  private readonly valves = new Map<string, number>();

  /**
   * `ground` is the hull the doors' polygons live in (the one the movers' grids read: its `points` are rewritten in
   * place), or null for a set that only draws (a page following a server keeps its own hull, so it passes it too).
   */
  constructor(readonly specs: readonly DoorSpec[], ground: GroundData | null, private readonly hooks: DoorHooks = {}) {
    // Each polygon's points are a view on the packed hull (`groundPolygons`): where it starts is its offset there.
    // LATER 2001: the rest is the load's (`DoorSpec.rest`), written back into the hull -- a kept map's hull may hold
    // a last mount's door poses -- not the hull's points as they stand.
    const polys = ground ? groundPolygons(ground) : [];
    this.doors = specs.map((spec) => {
      const world0 = mul4(spec.local, spec.parent);
      const rest: Door['rest'] = restInHull(ground, polys, spec.owners, spec.rest);
      return { spec, q: quatOfMatrix(spec.local), world0, inv0: invertAffine(world0), rest, run: null, swing: null, quiet: false, seen: null, actor: 'self' };
    });
    this.hull = ground?.points ?? null;
  }

  private readonly hull: Float32Array | null;

  get count(): number {
    return this.doors.length;
  }

  /** A door's valve now. */
  valve(i: number): number {
    const d = this.doors[i];
    return d ? this.valves.get(d.spec.valve) ?? 0 : 0;
  }

  /** Open (its valve set and not locked), and whether an animation of it is still running. */
  state(i: number): { open: boolean; busy: boolean; valve: number } {
    const v = this.valve(i), d = this.doors[i];
    return { open: v !== 0 && v !== VALVE_LOCKED, busy: !!d?.run && !d.run.finished, valve: v };
  }

  /**
   * The action on door `i` (`FUN_002b44e0`): refused while its last animation runs, or when locked; else the animation
   * `pick` names starts -- 0 the first, 1 the second, the kick (`doorPick`, `FUN_005ec4e0`; LATER 362), the first when
   * the record holds no second. True when it started. `from` (the SEAL's feet) is kept for the kick's side (LATER 362c).
   * `actor` is who pressed (`DoorActor`): the program's `ai::ANIMATE` names it to `DoorHooks.animate`.
   */
  use(i: number, from: readonly number[] | null = null, actor: DoorActor = 'self', pick: 0 | 1 = 0): boolean {
    void from;
    const d = this.doors[i];
    if (!d || this.state(i).busy || this.valve(i) === VALVE_LOCKED) return false;
    const program = d.spec.programs[pick] ?? d.spec.programs[0];
    if (!program) return false;
    d.actor = actor;
    d.from = from;
    d.run = new EffectRun(program, this.host(d), d);
    d.run.update(0);                                              // the timeless head runs now, as the game's first tick
    return true;
  }

  /**
   * LATER 362: the room's pick for door `i`'s use (`doorUse`, the network's bookkeeping: the snapshot's door carries no
   * pick), for the swing this page next follows off the wire (`applyWire`).
   */
  followPick(i: number, pick: 0 | 1): void {
    const d = this.doors[i];
    if (d) d.pick = pick;
  }

  /**
   * P7 (`DOOR_PREDICT_ADAPTATION`): the page's own press on door `i`, sent to the room as a `door` event naming command
   * `seq`, run here at once as `use` runs it -- its actor `'wire'`, the room's `motion` event carrying the presser's clip
   * -- and held until the room's snapshot settles it (`applyWire`). False when `use` refuses it, or a press of this door
   * is still waiting for the room's word (that one is sent and followed off the wire, unpredicted).
   */
  predict(i: number, from: readonly number[] | null, pick: 0 | 1, seq: number): boolean {
    const d = this.doors[i];
    if (!d || d.predicted) return false;
    d.predicted = { seq, valve: this.valve(i), q: d.q, pick, valves: new Map() };
    if (this.use(i, from, 'wire', pick)) return true;
    d.predicted = undefined;
    return false;
  }

  /** Whether door `i` holds a press of the page's own the room has not settled yet (`predict`). */
  pending(i: number): boolean {
    return !!this.doors[i]?.predicted;
  }

  /** P7: a predicted press the room refused, put back as it stood before it -- at once and silently. */
  private unpredict(d: Door): void {
    const p = d.predicted;
    if (!p) return;
    d.predicted = undefined;
    d.run = null; d.swing = null; d.quiet = false;
    for (const [name, v] of p.valves) this.valves.set(name, v);
    this.pose(d, p.q);
  }

  /** One step of every running door animation, `dt` seconds. */
  step(dt: number): void {
    for (const d of this.doors) {
      if (!d.run || d.run.finished) { d.run = null; continue; }
      d.run.update(dt);
      if (d.run.finished) { d.run = null; d.swing = null; d.quiet = false; }
    }
  }

  /**
   * The round's start (ruling PF.R10; DOOR_ROUND_RESET_READING): every valve 0, every running animation cut off, each
   * leaf back at its disc rotation and at rest -- at once and silently (no swing, no sound), the leaf's polygons and its
   * drawing with it (`moved`) -- and the server's last word forgotten (`seen`).
   */
  reset(): void {
    this.valves.clear();
    for (const d of this.doors) {
      d.run = null; d.swing = null; d.quiet = false; d.seen = null; d.queued = false; d.predicted = undefined;
      this.pose(d, quatOfMatrix(d.spec.local));
    }
  }

  /** Every door for the snapshot (`DoorWire`): its valve and its swing's phase. */
  wire(): DoorWire[] {
    return this.doors.map((d, i) => {
      const s = d.swing;
      // Running, before its swing (a wait, a sound first) it reads 0; at rest, `PHASE_REST`.
      const phase = !d.run ? PHASE_REST : s ? Math.min(PHASE_REST - 1, Math.floor((s.t / Math.max(s.seconds, 1e-6)) * PHASE_REST)) : 0;
      return { valve: Math.min(255, Math.max(0, this.valve(i))), phase };
    });
  }

  /**
   * A server's doors (`Snapshot.doors`): a door whose valve the server has changed swings here too -- its animation run
   * from this side's state, caught up to the server's phase (silently when the server's swing is already over).
   * `acked` is the last command of this page's the room had run as of that snapshot (`NetClient.acked`), null when the
   * snapshot holds no own body (a dead seat's), undefined when not known: with it, a press predicted here (`predict`) is
   * settled -- the room's swing taken as this run, or a refusal put back.
   */
  applyWire(wire: readonly DoorWire[] | undefined, acked?: number | null): void {
    if (!wire) return;
    wire.forEach((w, i) => {
      const d = this.doors[i];
      if (!d) return;
      const seen = d.seen;
      d.seen = { ...w };
      // A swing the server began since the last snapshot (its phase left rest, or started over): run it here too,
      // caught up to the server's phase, heard.
      const began = w.phase < PHASE_REST && (!seen || seen.phase === PHASE_REST || w.phase < seen.phase);
      const p = d.predicted;
      if (p) {
        // P7 (`DOOR_PREDICT_ADAPTATION`): the room took the press -- its swing begun, or already over on another valve:
        // that swing is the one running here (or run), never run again; its pick (`doorUse`) is this run's.
        // The review's F2: a swing the room told with another pick than this press's is another's press (this one
        // refused busy): run back, and that swing followed below with the room's pick -- an open and a kick turn a
        // leaf different ways (MP83's hq_door1, research 92 section 6).
        const taken = began || (w.phase === PHASE_REST && w.valve !== p.valve);
        if (taken && d.pick !== undefined && d.pick !== p.pick) {
          this.unpredict(d);
        } else if (taken) {
          d.predicted = undefined; d.pick = undefined; d.queued = false;
          if (d.run || w.phase < PHASE_REST) return;
          // Over on both sides: a valve still unlike the room's is run out at rest below, as any.
        } else if (w.phase === PHASE_REST && (acked === null || (acked !== undefined && acked > p.seq))) {
          // The room has run a command past the press's -- it had the `door` event, sent after that command and before
          // the next -- and the door is at rest on its old valve: refused (out of reach, mid-swing there, an action
          // gate). Or (the review's F1) the snapshot holds no own body: the seat is dead in the room, which refuses a
          // dead presser's door (`Room.useDoor`) and acks nothing until the next life. Put back silently.
          this.unpredict(d);
          return;
        } else {
          return;                                                  // not decided yet: the prediction stands
        }
      }
      if (w.phase === PHASE_REST) d.queued = false;
      if (d.run) {
        // BOT-DOOR (game 2755): one begun while this side still runs the last -- a CPU's press the tick a player's close
        // ended, this side a few ticks behind -- waits for that run's end. Taken as followed, it was lost until the
        // server's rest: the page's leaf shut where the room's had swung open (`doorWireFollow.test.ts`).
        if (began) d.queued = true;
        return;
      }
      if (began || (d.queued && w.phase < PHASE_REST)) {
        d.queued = false;
        const pick = d.pick ?? 0;                                  // LATER 362: the room's pick, when told (`followPick`)
        d.pick = undefined;
        if (!this.use(i, null, 'wire', pick)) return;
        if (w.phase > 0) {
          // The server's swing is under way: through the program's head -- the ANIMATE's push and 0.25 s wait, the
          // valve, the open's sound -- to the swing, heard, then to the server's phase.
          const run = this.doors[i]!.run;                         // the run `use` just made (`d.run` reads as null above)
          for (let k = 0; k < 600 && run && !run.finished && !d.swing; k++) run.update(1 / 60);
          const seconds = d.swing?.seconds ?? 0;
          if (seconds > 0) { const s = d.swing!; s.t += (w.phase / PHASE_REST) * seconds - 1 / 60; }
        }
        return;
      }
      // At rest on the server with another valve (a join mid-round, a lost swing): run it out now, silently.
      if (w.phase === PHASE_REST && this.valve(i) !== w.valve) {
        d.quiet = true;                                            // before the use: its head plays the sound at once
        const pick = d.pick ?? 0;                                  // P7's F2: the room's pick, when told (`followPick`)
        d.pick = undefined;
        if (!this.use(i, null, 'wire', pick)) { d.quiet = false; return; }
        for (let k = 0; k < 1200 && d.run; k++) this.step(1 / 60);
        d.quiet = false;
      }
    });
  }

  /** The door whose polygons `owner` is among, or -1 (`pickDoor`). */
  doorOf(ownerPath: string): number {
    return this.doors.findIndex((d) => under(ownerPath, d.spec.path));
  }

  /** The leaf's polygons as they stand now, world space (for a reach test with no grid). */
  leaf(i: number): Float32Array[] {
    const d = this.doors[i];
    if (!d) return [];
    const m = this.delta(d);
    return d.rest.map((r) => {
      const out = new Float32Array(r.points.length);
      for (let k = 0; k < r.points.length; k += 3) out.set(apply4(m, r.points[k]!, r.points[k + 1]!, r.points[k + 2]!), k);
      return out;
    });
  }

  /** `inv(W0) W`: the leaf's move from rest to now, row-major. */
  private delta(d: Door): Float32Array {
    return mul4(d.inv0, mul4(matrixOfQuat(d.q, d.spec.local), d.spec.parent));
  }

  /** The node at rotation `q`: its polygons rewritten in the hull, and the page told. */
  private pose(d: Door, q: Quat): void {
    d.q = q;
    const m = this.delta(d);
    if (this.hull) {
      for (const r of d.rest) {
        for (let k = 0; k < r.points.length; k += 3) this.hull.set(apply4(m, r.points[k]!, r.points[k + 1]!, r.points[k + 2]!), r.offset + k);
      }
    }
    // A row-major row-vector matrix is, float for float, three's column-major column-vector one (`toColumnMajor`).
    this.hooks.moved?.(d.spec, m);
  }

  private host(d: Door): EffectHost {
    const nodeIs = (run: EffectRun, node: number): boolean => {
      if (node === NODE_CALLER || node === NODE_ROOT) return true;
      const name = run.program.nodes[node];
      return name !== undefined && name.toLowerCase() === d.spec.node.toLowerCase();
    };
    /** A `VALVE` command's valve: the context's (flag bit 0: the door's own, `FUN_00272bb0`'s type 4), or the one named. */
    const valveName = (v: { valve: string; context?: true }): string => (v.context ? d.spec.valve : v.valve);
    const where = (): [number, number, number] => apply4(mul4(matrixOfQuat(d.q, d.spec.local), d.spec.parent), 0, 0, 0);
    return {
      random: () => 0.5,
      test: (c: EffectCondition): boolean => (c.kind === 'valve' ? valveTest(this.valves.get(valveName(c)) ?? 0, c.operation, c.operand) : false),
      begin: (op: EffectOp, run: EffectRun): OpTick | void => {
        switch (op.op) {
          case 'valve': {
            const name = valveName(op);
            if (d.predicted && !d.predicted.valves.has(name)) d.predicted.valves.set(name, this.valves.get(name) ?? 0);   // P7: for the run back
            this.valves.set(name, valveApply(this.valves.get(name) ?? 0, op.operation, op.operand));
            return;
          }
          case 'sound':
            // Only a new play starts a voice (flag 0x80, no 0x400/0x800: FUN_002659c0 112365, 112460-112486).
            if (!d.quiet && op.newPlay !== false) this.hooks.sound?.(op.sound, where(), op.volume);
            return;
          case 'rotate': {
            if (!nodeIs(run, op.node)) return;
            // `FUN_00263730`: the euler angles (radians, applied y, x, z) set (flag 1) or added (flag 2) [reading].
            const e = eulerQuat(op.xyz);
            if (op.flags & 1) this.pose(d, e);
            else if (op.flags & 2) this.pose(d, quatMul(d.q, e));
            return;
          }
          case 'fromTo': {
            const rot = op.rotation;
            if (!rot || !nodeIs(run, op.node)) return;
            // `FUN_0025fe70`: from the node's rotation now (the command's own with 0x20, unless flag 1); to the command's
            // or, with flag 1, the command's turn after the start (`FUN_003070c0(+0x20, +0x10)`); `FUN_0025f9b0`: slerp
            // by the time over +0x34, the end set exactly. Frostfire's doors: flags 0x61, 100 degrees about y in 0.7 s.
            const from: Quat = (op.flags & 1) === 0 && (op.flags & 0x20) !== 0 ? rot.from : d.q;
            const to: Quat = op.flags & 1 ? quatMul(rot.to, from) : rot.to;
            const seconds = op.seconds;
            d.swing = { seconds, t: 0 };
            this.pose(d, from);
            return (dt: number): boolean => {
              const s = d.swing ?? { seconds, t: 0 };
              s.t += dt;
              const done = seconds <= 0 || s.t >= seconds;
              this.pose(d, done ? to : quatSlerp(from, to, s.t / seconds));
              return done;                                        // `d.swing` stays, at its end, until the run is over
            };
          }
          case 'aiAnimate': {
            // `FUN_005d2f30` (D:L487009-487284): phase 0 counts the pre-wait, phase 1 pushes the type on the actor
            // (`FUN_00588bc0`, D:L487256-487260) -- unless the actor's top motion is already it, which a door's presser
            // never has (the use is refused mid-swing) -- then phase 3 counts the post-wait; each phase takes the whole
            // game frame (`*dt = 0`, D:L487280), and the command ends when the post-wait is at or under 0 (not blocking:
            // the clip's length is not waited for). The sequence's VALVE, SOUND and swing follow. `blocking` (phase 4,
            // the clip's end) is on no disc program read (research 214 section 9, research 92 section 2) and is taken
            // as the post-wait's end here. The frame is the game's (`GAME_FRAME_DT`, ruling PF.R8: a per-frame
            // discretisation steps at the game frame), whatever `dt` the page or the room steps the door with: the
            // head's timeless tick spends phase 0 on a 0 pre-wait (the game's first tick, `use`), the push comes at
            // the first whole frame after it and the valve at the ninth (0.25 s is 7.5 frames: 8 counted), 0.300 s.
            let phase = 0, left = op.prewait, acc = 0;
            const EPS = 1e-9;                                        // a frame count's slack (not the runner's WAIT, LATER 1426)
            return (dt: number): boolean => {
              if (phase === 0 && left <= EPS) { phase = 1; return false; }
              acc += dt;
              while (acc >= GAME_FRAME_DT - EPS) {
                acc -= GAME_FRAME_DT;
                if (phase === 0) { left -= GAME_FRAME_DT; if (left <= EPS) phase = 1; continue; }
                if (phase === 1) { this.hooks.animate?.(d.spec, op.type, d.actor); left = op.postwait; phase = 3; continue; }
                left -= GAME_FRAME_DT;
                if (left <= EPS) return true;
              }
              return false;
            };
          }
          case 'aiMove': {
            // LATER 1206 (research 428 s8.4-s8.5; `FUN_005d5d00` D:L488725-488994): mode 1, the door programs' -- the
            // node by the reference's low byte, signed, as the other commands' node bytes (0xfa: `NODE_CALLER`, the first
            // tag-3 context, the door's node; `FUN_0026f4e0`). Its matrices as they stand now (`FUN_003109f0` walks the
            // current ones): P = that matrix on `pos` (`FUN_003085c0`, a point); d = the flat unit vector from P to the
            // presser's feet at the use (`FUN_003091d0`, x and z, y 0; left zero when they coincide); the point P + dist x d
            // (`FUN_00309180`, `FUN_00309240`: P's height) and the facing -d (its y -0, 0x80000000). The goal is given
            // whoever pressed (D:L488972-488977); the program waits only on a presser whose hook answers (an AI's
            // controller, D:L488983-488989), each game frame until it answers arrived or `DOOR_MOVE_TIMEOUT_READING` has
            // passed (`FUN_005d5b40` D:L488660-488722; the timer `FUN_00566dc0` D:L429080-429098). Other modes (2, 3, 4)
            // are on no door program read, nor a use with no feet: no goal, no time.
            const from = d.from;
            if (op.mode !== 1 || !from || !this.hooks.move || !nodeIs(run, (op.node << 24) >> 24)) return;
            const m = mul4(matrixOfQuat(d.q, d.spec.local), d.spec.parent);
            const P = apply4(m, op.pos[0], op.pos[1], op.pos[2]);
            let dx = from[0]! - P[0], dz = from[2]! - P[2];
            const l = Math.hypot(dx, dz);
            if (l !== 0) { dx /= l; dz /= l; }
            const arrived = this.hooks.move(d.spec, [P[0] + op.dist * dx, P[1], P[2] + op.dist * dz], [-dx, -0, -dz], d.actor);
            if (!arrived) return;
            const EPS = 1e-9, limit = Math.ceil(DOOR_MOVE_TIMEOUT_READING / GAME_FRAME_DT - EPS);
            let frames = 0, acc = 0;
            return (dt: number): boolean => {
              acc += dt;
              while (acc >= GAME_FRAME_DT - EPS) {
                acc -= GAME_FRAME_DT;
                frames++;
                if (arrived() || frames >= limit) return true;
              }
              return false;
            };
          }
          // DF-4 (`DOOR_CALL_READING`): the call into the map set, handed to the world's holder.
          case 'call': this.hooks.call?.(d.spec, op.anim); return;
          default: return;
        }
      },
    };
  }
}

/**
 * DOOR_CALL_READING (DF-4; research 175 s5.1, 239 s1.2; research 92): a door program's `CALL_ANIMATION` runs the map
 * set's animation of the name on the map's world, as any program's call does -- the original has one handler for command
 * 45 whoever runs it (`FUN_0025bc20` D:L106909 registers `FUN_0025d5c0` in the one table, 0x414bb0), and the door's
 * program is an animation of the map set started with the door's node and valve as its context (`FUN_002b44e0` ->
 * `FUN_00272bb0`, research 92 s2). The handler names the callee in the running animation's own names (`FUN_0026e650`,
 * D:L107575) and, with no context flag set (MP6's two calls carry flags 0: Seq_Data +404 / +724 bytes 4-5), starts it
 * with no context (`FUN_002734b0(anim, 0)`, D:L107763-107765), so its references resolve on their own (search 3:
 * `nohostagerescue` / `okhostagerescue`). The port's door host hands the call to its `call` hook and the holder of the
 * world runs it (`WorldState.doorCall`): the room's world, authoritative, its flags on the `EnvWire`; the page's world
 * follows the wire. MP6's opening state is both bar sets active: neither reference carries bit 31 and `cdoor1`'s
 * autostart (flags 0x21) sets only its valve -- read off MP6's `MZANIM.ZAR`. [reading: the original's own network path
 * for the called animation (each console running the door's program from the logged use, `FUN_002bb5b0`) is not traced;
 * the room's state on the wire stands in for it, as for every world node (MAP-03).]
 */
export const DOOR_CALL_READING = 'mapSetOnWorld' as const;

/** Euler angles (radians) as the engine's node rotation takes them, y then x then z [reading, as `./effects` reads it]. */
function eulerQuat([x, y, z]: readonly [number, number, number]): Quat {
  const cx = Math.cos(x / 2), sx = Math.sin(x / 2), cy = Math.cos(y / 2), sy = Math.sin(y / 2), cz = Math.cos(z / 2), sz = Math.sin(z / 2);
  // YXZ: q = qy qx qz (three's `Euler` order 'YXZ').
  return quatMul(quatMul([0, sy, 0, cy], [sx, 0, 0, cx]), [0, 0, sz, cz]);
}

/**
 * The door the reticle is on (`FUN_005aa240`, and `FUN_002b46f0`'s gate: none while it swings or when locked): the
 * node of the eye query's action record, else of its ordinary record (`FUN_005aa6e0`), when that node is a door's --
 * and `feet` within the door's `range` of that record's point on the ground plane (`dx^2 + dz^2 < range^2`) and, when
 * the door has one, inside its `elevation` in height. The door's index, or null.
 *
 * LATER 2002 (research 92 section 4 "Pick"; reading, pending review): the two records are the action ray's,
 * `./equipment` `actionRayDetail`, with the doors' paths counted among the map's actions (`actions`, `MapAction` paths;
 * a door is an action record of the map, `FUN_001821d0` / `FUN_005aa470`). That function walks the eye query's list as
 * `FUN_002d2890` makes it (r0004 `FUN_002ef7a0`): the side bit, bit 19 clear, no VOLUMETRIC surface
 * (D:L174845-174862; D4:L195336-195353), a face met from the front only, and a model's first such face in surface order
 * (D:L174831-174837, D:L174890; D4:L195322-195328, D4:L195381). A hit is kept unless its material is VOLUMETRIC, LIQUID
 * or of PENETRATION >= 0.98 without PICKUP, or its surface is `m_cameratype` 1 (D:L464145-464160; D4:L505208-505223;
 * `aimHitKept`, byte 0 the map's default soil). The list is walked once, in its order: a kept hit first or strictly
 * nearer than the ordinary record replaces it, and clears the action record only when strictly nearer than the nearest
 * record so far (D:L464162-464169; D4:L505225-505232); a hit not kept on an action's node strictly nearer than that is
 * the action record (D:L464171-464194; D4:L505234-505258). `FUN_005aa240` takes the action record's node before the ordinary one's and
 * measures the reach from that record's point (D:L463856-463859, D:L463884-463887; D4:L504917-504919,
 * D4:L504945-504947); a record on no door's node gives none, with no fallback. So a kept wall any distance in front of a
 * kept leaf takes the pick (no tie allowance), a leaf met only from behind is not in the list, and a looked-through
 * switch in front of a door takes the pick from it. An exact tie between an action hit and a kept one goes by the
 * list's order -- a looked-through leaf met before an equal kept wall is the pick, one met after it is refused
 * (`actionRayDetail`'s `tied`) -- and that order, the original's node walk, is unread: the port walks
 * `ACTION_RAY_LIST_ORDER_READING`'s stand-in (research 92 section 4 (a)).
 */
export function pickDoor(
  doors: DoorSet, grid: Grid, eye: readonly number[], far: readonly number[], feet: readonly number[],
  actions: readonly Pick<MapAction, 'path'>[] = [],
): number | null {
  if (doors.count === 0) return null;
  // No door's swing within its range of the feet: no record on a leaf can be in reach, and the view is not cast.
  const near = doors.specs.some((d) => {
    const s = d.sweep, r = d.range;
    return feet[0]! >= s.minX - r && feet[0]! <= s.maxX + r && feet[2]! >= s.minZ - r && feet[2]! <= s.maxZ + r;
  });
  if (!near) return null;
  const soil = grid.defaultMaterial ?? 0;
  const materialOf = (m: number): SurfaceMaterial => surfaceMaterial(m === 0 ? soil : m);
  const hit = actionRayDetail(grid, eye, far, [...actions, ...doors.specs.map((d) => ({ path: d.path }))], materialOf).pick;
  if (!hit) return null;
  const i = doors.doorOf(hit.path);
  if (i < 0) return null;
  // `FUN_002b46f0`: offered only with no animation of it running and the valve not locked.
  if (doors.state(i).busy || doors.valve(i) === VALVE_LOCKED) return null;
  const spec = doors.specs[i]!;
  const dx = hit.point[0] - feet[0]!, dy = hit.point[1] - feet[1]!, dz = hit.point[2] - feet[2]!;
  if (dx * dx + dz * dz >= spec.range * spec.range) return null;
  if (spec.elevation !== -1 && spec.elevation * spec.elevation <= dy * dy) return null;
  return i;
}

/**
 * The server's reach check on a client's `door` event: the player's feet within the door's range (and elevation) of
 * the nearest point of its leaf as it stands, with a `slack` of the port's own.
 */
export function doorInReach(doors: DoorSet, i: number, feet: readonly number[], slack = 8): boolean {
  const spec = doors.specs[i];
  if (!spec) return false;
  let best = Infinity, bestDy = Infinity;
  for (const pts of doors.leaf(i)) {
    for (let k = 0; k < pts.length; k += 3) {
      const d = Math.hypot(pts[k]! - feet[0]!, pts[k + 2]! - feet[2]!);
      if (d < best) { best = d; bestDy = Math.abs(pts[k + 1]! - feet[1]!); }
    }
  }
  if (!Number.isFinite(best)) {                                   // no hull on this side: the node's origin
    const o = apply4(mul4(spec.local, spec.parent), 0, 0, 0);
    best = Math.hypot(o[0] - feet[0]!, o[2] - feet[2]!);
    bestDy = Math.abs(o[1] - feet[1]!);
  }
  return best <= spec.range + slack && (spec.elevation === -1 || bestDy <= spec.elevation + slack);
}
