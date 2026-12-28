import { parseRdr, parseZdb, Zar, zdbMember } from '@s2u/archive';
import {
  applyR0004MapPatch, castRay, clutterPrototype, clutterUndersidePatch, type ClutterPrototype, parseClutter, placeClutter, r0004DropsClutter, type ClutterInstance, hullModels, teamCharacter, type CharacterKit, DEFAULT_GRID_PARAMS, isWallSurface, mapCollision, readAiMaps, parseSceneGraph, placeInstances, probeFloor, SEAL_TUNING, type EscorteeStart, type Grid, type SpawnSlot,
} from '@s2u/scene';
import { mapEscortees, simMapFromBytes, stemOf, type SimMap } from '../../viewer/src/simMap';
import { BODY_RADIUS, groundGrid, packGround, type GroundData } from '../../viewer/src/mover';
import { MAX_PLAYERS } from '../../viewer/src/net/protocol';
import { DOOR_GATE_WIRE_SLOTS } from '../../viewer/src/net/codec';
import type { DoorSpec } from '../../viewer/src/doors';
import type { GateSpec } from '../../viewer/src/gates';
import type { KitSource, SimKits } from '../../viewer/src/loadout';
import { arsenalWith } from '../../viewer/src/forge/arsenalSetting';
import { rosterIsEmpty, rosterLending, rosterStems } from '../../viewer/src/forge/rosterSetting';
import type { LoadedMap } from '../../viewer/src/loadMap';
import { clutterPieceOwner, floorGround, layoutGround, propHull, prototypeCut, standingSpot, type ClutterPieceHull, type PieceHull } from '../../viewer/src/forge/ground';
import { contentPieceHull, type ContentResolver } from '../../viewer/src/packs/content/collision';
import { doorsAfter, gatesAfter, groundWithout, placementsOf } from '../../viewer/src/forge/hide';
import { placedRespawns, slotsOfSpawns } from '../../viewer/src/forge/matchMap';
import { archiveStem, parseAssetId, settingsOf, type Layout } from '../../viewer/src/forge/layout';
import { floorAiMaps } from '../../viewer/src/forge/floorAi';
import { blankFloorOf } from '../../viewer/src/forge/objectives';
import { drawableHostages, hostagesLeftNotes, hostagesPlayIn } from '../../viewer/src/forge/hostages';
import { playObjectives } from '../../viewer/src/forge/playObjectives';
import { doorTemplates, withPlacedDoors, type DoorTemplate } from '../../viewer/src/forge/placedDoors';
import { accessTemplates, withPlacedAccess, type AccessTemplate } from '../../viewer/src/forge/placedAccess';
import { turretTemplates, withPlacedTurrets, type TurretTemplate } from '../../viewer/src/forge/turrets';
import { FORGE_PLACED_MAX_ADAPTATION, isContentLayout, PLACED_KINDS, placedKindsPast, type ContentLayout } from '@s2u/creator-contracts';

/** FP-1a (Codex P1 on #745): the placed kinds' bound, re-exported for central (`forgeLobby.ts` `layoutWithinBounds`). */
export { FORGE_PLACED_MAX_ADAPTATION, PLACED_KINDS, placedKindsPast };
import { composeContentForgeSimMap, type ContentMapResolver } from './creator/contentMap';

/**
 * FG-25 (FG.R20; the owner, 2026-10-14, FG.R17: "lobbies hold a copy of their map file on the server while the lobby is
 * active so those joining can receive it and play"): a FORGE LOBBY'S MAP, a browser/server adaptation with no original.
 * The lobby holds the page's layout JSON (FG.R19), never the disc's bytes; the server composes the room's `SimMap` from
 * its own disc, as the page composes its Play map from the player's (`viewer/src/forge/page.ts` `composeGround`,
 * `matchMap.ts` `composeMatchMap`):
 *
 * - the base: a map's hull (`simMapFromBytes`, the server's own reader), its hidden placements' owners dropped
 *   (`hide.ts` `groundWithout`, the page's module); or the forge's blank floor (`ground.ts` `floorGround`) over its
 *   library's archive, with none of that map's doors, turrets or hostages (as the page's blank Play keeps none);
 * - each piece: its prototype's polygons lifted from its first placement in its archive (`ground.ts`
 *   `prototypePolygons`) and carried to the piece's matrix, one owner a piece (`layoutGround`); none for a piece with its
 *   collision off (`Piece.collision`); a piece placed as clutter (`Piece.clutter`) its model's clutter walk (`clutterPieceHull`);
 * - the spawn markers as the slots (`matchMap.ts` `slotsOfSpawns`, each side given the other's when it has none, the
 *   base's own when none is placed); the respawns the layout's placed respawn points, a side with none its slots
 *   (`matchMap.ts` `placedRespawns`, the page's Play's own, FP-1a);
 * - FP-1a: a placed flare is a light the page draws (`viewer/src/forge/placedFlares.ts`): nothing the room holds;
 * - FP-1a: the objectives as the page's Play puts them on (`playObjectives`, its own function): the placed hostages
 *   (`withPlacedHostages`, bounded by the room's `HOSTAGE_SLOTS`) and extraction zones (`withPlacedZones`) on the map,
 *   then the game type and its bomb (`applyForgeObjectives`); the blank floor's AI map is the page's (`floorAiMaps`), and
 *   the hostages' character and team are lent as the page lends them (`lentEscortee`).
 *
 * The page's modules run here on the server's own view of an archive (`archiveParts`: the scene graph's placements
 * and the hull, no textures, no meshes), so the two compose the same ground by construction; `test/forgeSimMap.test.ts`
 * holds them equal on MP72 against the page's own loader. The page's `LoadedMap.props` group a model's placements by
 * draw state (lit, alternate, shade), `archiveParts` one entry a model in the scene walk's order -- the order the hull's
 * owners follow; FG-31: the page's entries carry each placement's place in the walk (`LoadedMap.props[].walk`) and
 * `hide.ts` `walkOrder` orders by it, so a path several placements share is shared out by the walk on both.
 * The base's doors are remapped onto the hull with its hidden owners dropped by `hide.ts` `doorsAfter`, the page's Play's
 * own (`matchMap.ts` `composeMatchMap`).
 * The NPC markers (FG-21) are the offline match's; a lobby's room seats none.
 * FG-37: above the original's 16 seats each side's start points are spread to the room's players (`spreadSlots`).
 */

/**
 * The blank floor's side, in game units: the page's `FLOOR_SIZE` (`viewer/src/forge/page.ts` L72, a private constant
 * there), the square `floorGround` makes. `test/forgeSimMap.test.ts` holds the two equal.
 */
export const FORGE_FLOOR_SIZE = 8000;

/**
 * FG-37 (FG.R20, the owner's "agreed on forge only cap"; a forge adaptation, no original -- the original's rooms hold 16):
 * the start points a forge lobby's room above 16 seats needs. A classic round stands each player on its side's start
 * point `clientIndex % count`, the side's points ordered by index (`room.ts` `pick` L2668-2673, the original's wrap
 * `FUN_0052b5c0`, unchanged). The client index is room-wide, the lowest free from 0 (`room.ts` `freeClientIndex`), and
 * the team rule alternates the joiners (`net/lobby.ts` `assignTeam`), so a side's 16 players hold every other index of
 * 0..31: with fewer points a side than the room's players two of them wrap onto one point (with 16, index i and i + 16).
 * So a side wants the room's players: `players` above `MAX_PLAYERS`, and nothing at or under it -- a forge room of 16
 * or fewer keeps the game's own shape, the wrap included. (A watcher holding an index below a player's can still push
 * that player's past the count; the room's wrap is not the forge's to change.)
 */
export function forgeSideStarts(players: number): number | null {
  return players > MAX_PLAYERS ? players : null;
}

/** FG-37: the first ring's radius around a side's own start point, in game units (a forge choice, no original). */
export const FORGE_SPREAD_RADIUS = 60;
/**
 * FG-37: the spots on the first ring, at even angles from the slot's +x (a forge choice: 22.5 degrees apart, some 23
 * units on the first ring, three bodies' widths); ring k holds k times as many, so the spots stay about as far apart on
 * every ring.
 */
export const FORGE_SPREAD_ANGLES = 16;
/** FG-37: the rings tried, each `FORGE_SPREAD_RADIUS` wider than the last, before a side is given up as short (a forge choice). */
export const FORGE_SPREAD_RINGS = 8;
/** FG-37: no start point nearer another than a body's width: twice the body's radius (`mover.ts` `BODY_RADIUS`, 3.5). */
export const FORGE_SPREAD_GAP = 2 * BODY_RADIUS;
/**
 * FG-37: a spot stands a player when the room's own floor pick (`probeFloor`, `FUN_005b5d40`'s) finds a floor at every
 * pace of the straight line from its slot to it, each no further above or below the last than a step
 * (`SEAL_TUNING.stepHeight`, 6.5), with no wall across that line at the body's heights (`FORGE_SPREAD_HEIGHTS`) and
 * none within the body's radius of the spot (the checkpoint 2 review, 2026-10-14: a floor walk alone put bodies in
 * walls and behind them): ground a body walks to from the slot, and stands on clear.
 */
export const FORGE_SPREAD_RISE = SEAL_TUNING.stepHeight;
/** FG-37: the pace of that line, a body's width (`FORGE_SPREAD_GAP`): a rise of a step a pace is under the 50 degrees a body climbs. */
export const FORGE_SPREAD_PACE = FORGE_SPREAD_GAP;
/** FG-37: the heights over the floor a wall is looked for at -- a knee, a chest, a head (a forge choice, under the standing body's 20). */
export const FORGE_SPREAD_HEIGHTS: readonly number[] = [3, 10, 18];
/** FG-37: the bearings a spot's clearance is looked along, on each of those heights. */
export const FORGE_SPREAD_BEARINGS = 16;

/**
 * FG-37: the slots with each side spread to `perSide` start points (`forgeSideStarts`). A side holding fewer keeps its
 * own (first, in their order) and is given the rest after them, indexed on from its own. The k-th extra rings the side's
 * own slot `k % n`, so a side's players spread over all its markers: each slot has its own sequence of candidates --
 * ring by ring (`FORGE_SPREAD_RADIUS` x 1..`FORGE_SPREAD_RINGS`), angle by angle (`FORGE_SPREAD_ANGLES` x the ring) --
 * and takes its next spot walked to and clear (`walkedTo`, `clearAt`) where no other slot of either side is within
 * `FORGE_SPREAD_GAP`; it keeps its slot's facing. A slot whose rings run out is passed over (the order holds while
 * every slot still has room). `short` is what each side still lacks when every slot's rings ran out: said by the
 * caller, never stacked silently. Pure.
 */
export function spreadSlots(slots: readonly SpawnSlot[], perSide: number, grid: Grid): { slots: SpawnSlot[]; short: [number, number] } {
  const out = [...slots];
  const short: [number, number] = [0, 0];
  const apart = (x: number, z: number): boolean => out.every((s) => Math.hypot(s.position[0] - x, s.position[2] - z) >= FORGE_SPREAD_GAP);
  for (const side of [0, 1] as const) {
    const own = slots.filter((s) => s.side === side);
    let need = perSide - own.length;
    if (need <= 0 || own.length === 0) { short[side] = Math.max(0, need); continue; }
    let index = Math.max(...own.map((s) => s.index)) + 1;
    const cursors = own.map(() => ({ ring: 1, a: 0, done: false }));
    let k = 0;
    while (need > 0 && cursors.some((c) => !c.done)) {
      const at = k % own.length;
      k++;
      const c = cursors[at]!, base = own[at]!;
      if (c.done) continue;
      let placed = false;
      while (!placed && !c.done) {
        const angles = FORGE_SPREAD_ANGLES * c.ring;
        const r = FORGE_SPREAD_RADIUS * c.ring;
        const angle = (2 * Math.PI * c.a) / angles;
        if (++c.a >= angles) { c.a = 0; if (++c.ring > FORGE_SPREAD_RINGS) c.done = true; }
        const x = base.position[0] + r * Math.cos(angle), z = base.position[2] + r * Math.sin(angle);
        if (!apart(x, z)) continue;
        const y = walkedTo(grid, base.position, x, z);
        if (y === null || !clearAt(grid, x, y, z)) continue;
        // L208 (LATER 1419): a copy at a new place is over no AIMAPS cell of its own: it drops the source's cellY and the
        // room seeds it at its own y + 1.
        out.push({ ...base, index: index++, position: [x, y, z], onFloor: true, cellY: undefined });
        need--;
        placed = true;
      }
    }
    short[side] = need;
  }
  return { slots: out, short };
}

/**
 * FG-37: the floor's y at (x, z) walked to from `from` in `FORGE_SPREAD_PACE`s, each within `FORGE_SPREAD_RISE` of the
 * last and with no wall across the pace at the body's heights; and no wall across the whole straight line at the
 * heights over the higher end. Null where it is not walked to.
 */
function walkedTo(grid: Grid, from: readonly [number, number, number], x: number, z: number): number | null {
  const dx = x - from[0], dz = z - from[2];
  const length = Math.hypot(dx, dz);
  const paces = Math.max(1, Math.ceil(length / FORGE_SPREAD_PACE));
  let y = from[1], px = from[0], pz = from[2];
  for (let i = 1; i <= paces; i++) {
    const t = i / paces;
    const nx = from[0] + dx * t, nz = from[2] + dz * t;
    const floor = probeFloor(grid, nx, y, nz);
    if (!floor || Math.abs(floor.y - y) > FORGE_SPREAD_RISE) return null;
    const step = Math.hypot(nx - px, nz - pz);
    for (const h of FORGE_SPREAD_HEIGHTS) if (castRay(grid, [px, y + h, pz], [nx - px, 0, nz - pz], step, isWallSurface)) return null;
    y = floor.y; px = nx; pz = nz;
  }
  const top = Math.max(from[1], y);
  for (const h of FORGE_SPREAD_HEIGHTS) if (castRay(grid, [from[0], top + h, from[2]], [dx, 0, dz], length, isWallSurface)) return null;
  return y;
}

/** FG-37: no wall within the body's radius (`BODY_RADIUS`) of (x, y, z), on `FORGE_SPREAD_BEARINGS` at each height. */
function clearAt(grid: Grid, x: number, y: number, z: number): boolean {
  for (const h of FORGE_SPREAD_HEIGHTS) {
    for (let b = 0; b < FORGE_SPREAD_BEARINGS; b++) {
      const a = (2 * Math.PI * b) / FORGE_SPREAD_BEARINGS;
      if (castRay(grid, [x, y + h, z], [Math.cos(a), 0, Math.sin(a)], BODY_RADIUS, isWallSurface)) return false;
    }
  }
  return true;
}

const WORLD_MODEL = 'worldmodel';

/** A prop entry as the page's forge modules read one (`LoadedMap.props`): the model, a matrix and a path per placement. */
export type ArchiveProp = Pick<LoadedMap['props'][number], 'modelName' | 'matrices' | 'paths'>;

/** What the forge's modules read of an archive: its props' placements and its hull. */
export interface ArchiveParts {
  props: ArchiveProp[];
  ground: GroundData;
  /**
   * A prop model's clutter walk over the hull's own models (`@s2u/scene` `clutterPrototype`, as the page's loader reads
   * it: `loadMap.ts` `clutterWalks`), read when asked; null when the model owns no polygons.
   */
  clutterWalk: (model: string) => ClutterPrototype | null;
}

/** A piece placed as clutter (`Piece.clutter`) as the page composes it (`viewer/src/forge/page.ts` `composeGround`), and its polygons' number. */
export function clutterPieceHull(lib: ArchiveParts, model: string, i: number, m: readonly number[]): { hull: ClutterPieceHull; polys: number } {
  const clutter = lib.clutterWalk(model);
  return { hull: { owner: clutterPieceOwner(model, i), clutter, modelName: model, m }, polys: clutter?.owners.reduce((n, o) => n + o.polys.length, 0) ?? 0 };
}

/**
 * An archive's placements and hull off its scene graph (`placeInstances`, `mapCollision` -- the
 * readers the page's loader uses): one prop entry a model, in the order the walk first places it, a column-major matrix
 * (`PlacedModel.world`) and the node path per placement. `ground`, when given, is the hull the caller already packed off
 * the same archive (the base's `SimMap.ground`); else the hull is packed here on the engine's default grid (only its
 * polygons and owners are read: `prototypePolygons`), the owner's CROSSROADS-ARCH-UNDERSIDE twins in it as
 * `mapCollision` puts them in the page's and the room's (`archUndersidePatch`; MISSION OT.R236 (1)).
 */
export function archiveParts(bytes: Uint8Array, path: string, ground?: GroundData): ArchiveParts {
  const toc = parseZdb(bytes);
  const stem = stemOf(path);
  const models = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`)));
  applyR0004MapPatch(models, stem);   // R4B-09 (research 383): the graph the page and the room's hull read
  const byModel = new Map<string, { matrices: number[]; paths: string[] }>();
  for (const p of placeInstances(models, WORLD_MODEL)) {
    if (p.modelName === WORLD_MODEL) continue;
    const entry = byModel.get(p.modelName) ?? { matrices: [], paths: [] };
    entry.matrices.push(...p.world);
    entry.paths.push(p.path);
    byModel.set(p.modelName, entry);
  }
  // LATER 999: the archive's clutter placements, as the page's loader places them (`loadMap.ts` `clutter`: `placeClutter`,
  // r0004's Sujo barrel dropped), so a layout's hidden clutter key is found here as on the page. An archive with no
  // readable CLUTTER.ZAR places none (the hull then holds none either: `mapCollision`).
  let clutterInstances: ClutterInstance[] = [];
  try { clutterInstances = parseClutter(Zar.parse(zdbMember(bytes, toc, 'CLUTTER.ZAR'))); } catch { clutterInstances = []; }
  for (const p of placeClutter(models, clutterInstances, (c) => !r0004DropsClutter(stem, c.modelName, c.matrix)).placed) {
    const entry = byModel.get(p.modelName) ?? { matrices: [], paths: [] };
    entry.matrices.push(...p.world);
    entry.paths.push(p.path);
    byModel.set(p.modelName, entry);
  }
  const props: ArchiveProp[] = [...byModel].map(([modelName, e]) => ({ modelName, matrices: Float32Array.from(e.matrices), paths: e.paths }));
  // LATER 1003: the hull's models with the archive's libraries joined (`hullModels`), as the room's and the page's.
  const hull = hullModels(bytes, toc, stem, models);
  const walks = new Map<string, ClutterPrototype | null>();
  const clutterWalk = (model: string): ClutterPrototype | null => {
    let have = walks.get(model);
    if (have === undefined) {
      const walk = clutterUndersidePatch(clutterPrototype(hull, model), stem);
      have = walk && walk.owners.some((o) => o.polys.length > 0) ? walk : null;
      walks.set(model, have);
    }
    return have;
  };
  if (ground) return { props, ground, clutterWalk };
  // CROSSROADS-ARCH-UNDERSIDE (the owner's departure, MISSION OT.R236 (1), R1690: "sure on the arch";
  // `CROSSROADS_ARCH_UNDERSIDE_OWNER`): the downward twins `mapCollision` gives the page's hull and the room's, so a Forge
  // copy of an MP72 arch placed on another map's layout carries them in the room as on the page (the SEAL flat is a node of
  // the world, no model: it has no copy).
  // RUINS-TERRACE-WEDGE (the owner's departure, HUMAN_TASKS H543; `RUINS_TERRACE_WEDGE_OWNER`): the one face `mapCollision`
  // gives MP12's terrace, so a Forge copy of that piece is the same in the room as on the page, whose pieces are cut from
  // the page's hull. (His word was on the map's hole; that a copy carries it follows from the page's cut, not from a word
  // of his on copies.)
  // LATER 3289: `mapCollision` itself, so the archive's clutter is in this hull as it is in the page's: a model its own map
  // places only as clutter (Blizzard's trees) is solid there in the original (CLT.R2, research 422), and its copy placed
  // as a prop is cut from it in both.
  const own = mapCollision(hull, stem, () => clutterInstances, WORLD_MODEL);
  return { props, ground: packGround(DEFAULT_GRID_PARAMS, own.polys, own.owners), clutterWalk };
}

/**
 * The composed map, the pieces left out (an archive or a prototype the disc does not hold, or a creator pack's piece not
 * resolved), and the archive the kits and bodies come from.
 */
export interface ForgeSimMap { map: SimMap; missing: number; archive: string }

/**
 * A layout composed into the room's map. `read` answers an archive's bytes by its stem (`MP72`), and throws when the
 * disc does not hold it: the base's throw refuses the composition (no hull, no room); a piece's costs that piece
 * (`missing`, as `composeMatchMap` counts it). Each archive is read and parsed once a call. `kits`: the server's kit
 * source, for the base's turrets (`simMapFromBytes`).
 */
/**
 * The batch review of 2026-10-14 (OT.R26: harden now): the most collision polygons a layout's pieces may carry in all.
 * Each piece's prototype polygons are copied and filed in the grid on the server's one loop, so an unbounded layout
 * stalls every room. A forge bound of its own (no original); a disc map's own hull is in the low tens of thousands.
 */
export const FORGE_PIECE_POLYS_MAX = 20_000;

/** A layout refused for what it would cost to compose (`FORGE_PIECE_POLYS_MAX`): the create answers it as a layout refused. */
export class ForgeLayoutTooLarge extends Error {
  override readonly name: string = 'ForgeLayoutTooLarge';
}

/**
 * FP-1a, Codex P1 on #745 (a browser/server adaptation, FG.R2; OT.R26): the most collision polygons the placed doors',
 * gates' and barriers' copies may carry in all -- the pieces' own budget (`FORGE_PIECE_POLYS_MAX`, counted in
 * `composeForgeSimMap`'s piece loop), a sibling of it: each copy duplicates its template's polygons into the hull on the
 * server's one loop as a piece's prototype is. Counted off the templates before any copy is made (`placedPolysPast`).
 * A turret's copy carries no collision of its own (`withPlacedTurrets`) and counts none.
 */
export const FORGE_PLACED_POLYS_MAX_ADAPTATION = FORGE_PIECE_POLYS_MAX;

/**
 * FP-1a, Codex P1 on #745: a layout refused for its placed kinds before anything is copied -- a kind past the record's
 * marker bound (`code` `forge.PLACED_MAX`, `count` its markers; `FORGE_PLACED_MAX_ADAPTATION`), or the copies' collision
 * past `FORGE_PLACED_POLYS_MAX_ADAPTATION` (`forge.PLACED_POLYS`, `count` the polygons, `kind` the kind that passed it).
 * A `ForgeLayoutTooLarge`: central's create answers it `layout`, a host's forge process fails its boot `layout`.
 */
export class ForgePlacedTooLarge extends ForgeLayoutTooLarge {
  override readonly name = 'ForgePlacedTooLarge';
  constructor(readonly code: 'forge.PLACED_MAX' | 'forge.PLACED_POLYS', readonly kind: string, readonly count: number) {
    super(code === 'forge.PLACED_MAX' ? `${count} ${kind} pass the ${FORGE_PLACED_MAX_ADAPTATION} a layout may place`
      : `the placed copies carry ${count} collision polygons (past ${FORGE_PLACED_POLYS_MAX_ADAPTATION}, at ${kind})`);
  }
}

/**
 * The placed copies' collision against `budget` (`FORGE_PLACED_POLYS_MAX_ADAPTATION`), in the order they would be copied:
 * the refusal naming the kind whose copy passed it and the running count, or null. Pure.
 */
export function placedPolysPast(copies: readonly { kind: string; polys: number }[], budget = FORGE_PLACED_POLYS_MAX_ADAPTATION): ForgePlacedTooLarge | null {
  let count = 0;
  for (const c of copies) {
    count += c.polys;
    if (count > budget) return new ForgePlacedTooLarge('forge.PLACED_POLYS', c.kind, count);
  }
  return null;
}

/**
 * FP-1a (Codex on #745; a browser/server adaptation, FG.R2): a layout whose doors and gates -- the base's own and the
 * placed ones the room found -- pass the snapshot's u8-counted tail (`viewer/src/net/codec.ts` `DOOR_GATE_WIRE_SLOTS`,
 * 255). Refused, never truncated on the wire (a door past it would get no state from the room). A `ForgeLayoutTooLarge`,
 * so central's create answers it `layout` and a host's forge process fails its boot `layout`; `code`, `bound` and
 * `count` go to their logs.
 */
export class ForgeDoorsPastWire extends ForgeLayoutTooLarge {
  override readonly name = 'ForgeDoorsPastWire';
  readonly code = 'forge.DOOR_GATE_WIRE_SLOTS';
  readonly bound = DOOR_GATE_WIRE_SLOTS;
  constructor(readonly count: number) {
    super(`the layout's ${count} doors and gates pass the snapshot's ${DOOR_GATE_WIRE_SLOTS}`);
  }
}

/**
 * The base's archive would not be read (the owner's refusal of 2026-10-15: the nightly's server `RUN/` lacked the
 * campaign missions' archives): the create answers it naming the map (`map`, only an archive stem, else none) -- a
 * failure past the read (a parse, the room) names none, so the page never blames a map the server holds.
 */
export class ForgeBaseUnread extends Error {
  override readonly name = 'ForgeBaseUnread';
  readonly map: string | null;
  constructor(archive: string) {
    super(`the base archive ${archive} was not read`);
    this.map = /^[A-Z0-9_]{1,16}$/i.test(archive) ? archive.toUpperCase() : null;
  }
}

/**
 * FN-1a (simulation track; research 424): the Forge room's kits -- the layout's arsenal (`settings.arsenal`) laid over the
 * base's own (`simKitsFromBytes`, what `MatchServer.makeForgeRoom` reads) by the page's own function
 * (`viewer/src/forge/arsenalSetting.ts` `arsenalWith`, the step its Play composes with, `composeLayoutFinish`): the
 * `Enable_<item>` valves over the map's `mission.rdr` Valves, each side's selectable items recomputed (`FUN_0023c390`
 * D:L87468-87478), each side's picks replayed on every type's kit through the menu's rules (`applyPicks`, `FUN_0023fef0`
 * D:L89138-89323), a valve no item reads refused (`VALVE_OF_ITEM`, `FUN_003cf1f0` D:L322760-322968). Same code, same disc
 * tables, so the room's valves, selectable items and kits are the page's. What it refuses -- a pick the menu's rules
 * refuse on a type's kit (that type keeps its own), a valve no item reads, an arsenal over a base with none -- is a
 * `forge: arsenal: ` note, as the composition's other left-outs are; it never throws. No arsenal: the kits themselves.
 * A pure step of its own (not in `composeForgeSimMap`, which reads no kits table): `makeForgeRoom` calls it, and a unit
 * test reaches it without a disc.
 */
export function forgeRoomKits(kits: SimKits | null, layout: Pick<Layout, 'settings'>): { kits: SimKits | null; notes: string[] } {
  const out = arsenalWith(kits, settingsOf(layout).arsenal);
  return { kits: out.kits, notes: out.refused.map((r) => `forge: arsenal: ${r}`) };
}

/** FN-1b: a map's type skeletons by side, as `loadSimSkeletons` reads them (`chartype.rdr` order; research 95 section 6). */
export interface RosterSkeletons<B> { seal: readonly (B | null)[]; terrorist: readonly (B | null)[] }

/**
 * FN-1b (simulation track; research 425): what the room reads of a roster's donor map (`MatchServer.makeForgeRoom`, off
 * its archive on this disc): its kits (`simKitsFromBytes`, the function the page's map loader reads `LoadedMap.arsenal`
 * with) and its type skeletons (`loadSimSkeletons`; null when they did not read). A donor the room could not read at all
 * is no donor (null), the page's "would not load".
 */
export interface RoomRosterDonor<B = unknown> { kits: SimKits | null; skeletons?: RosterSkeletons<B> | null }

/** FN-1b: the disc maps a layout's roster lends from, each once (the page's `rosterStems`), for `makeForgeRoom` to read. */
export function forgeRosterStems(layout: Pick<Layout, 'settings'>): string[] {
  return rosterStems(settingsOf(layout).characters);
}

/**
 * FN-1b (simulation track; research 425): the Forge room's kits with the layout's character roster (`settings.characters`,
 * a browser adaptation, FG.R2) -- each side's columns, in order, each its disc map's own type (its `character.rdr` kit,
 * research 94 section A4; the type list `chartype.rdr`'s, research 95 section 6), by the page's own column rule
 * (`viewer/src/forge/rosterSetting.ts` `rosterLending`, which the page's `withRoster` calls): a column naming the base is
 * the base's own type; a donor the room could not read (`donorOf` null, or a read that throws) is left out, "would not
 * load"; a type the donor does not list, "has no ... type"; a side with no column kept keeps the base's; a kept side whose
 * columns do not all have a kit keeps the base's kits. Each refusal a `forge: roster: ` note, in the page's words. The
 * valves, the selectable items and the table stay the base's (the page's too). Called BEFORE `forgeRoomKits`, as the
 * page's `composeLayoutFinish` lays the roster before the arsenal, so an arsenal pick reaches a lent type's kit. No
 * roster, or an empty one: the kits themselves. Never throws.
 *
 * R2, the hit skeletons (`skeleton`, the base's `loadSimSkeletons`): each kept column's skeleton is its donor's type at its
 * index (the base's own for a column naming the base), so the room's `skeleton[side][type]` -- its hit volumes and hit
 * bodies (`Room.volumesOf`, `hitBodyOf`) -- is the column's own body, index for index with its kit. In the column rule the
 * skeleton stands where the page's body stands (`withRoster`: a type kept when it has a body or a kit). A column kept for
 * its kit whose skeleton did not read is null there, and the room's own fallback takes it (its side's first, then the
 * SEAL's first, then the capsules: `room.ts` `volumesOf`), as the page draws a type with no body as its side's first
 * (`viewer/src/teamBody.ts`). The hostages' skeletons (`escortees`) and the bots' appearance catalogue stay the base's.
 * Without `skeleton` none is answered.
 */
export function forgeRoomRoster<B, S extends RosterSkeletons<B>>(kits: SimKits | null, layout: Pick<Layout, 'base' | 'settings'>,
  donorOf: (stem: string) => RoomRosterDonor<B> | null, skeleton?: S | null): { kits: SimKits | null; skeleton?: S; notes: string[] } {
  const roster = settingsOf(layout).characters;
  const same = { kits, ...(skeleton ? { skeleton } : {}) };
  if (rosterIsEmpty(roster)) return { ...same, notes: [] };
  const home = archiveStem(layout.base.kind === 'map' ? layout.base.archive : layout.base.library).toUpperCase();
  const own: RoomRosterDonor<B> = { kits, skeletons: skeleton ?? null };
  const safe = (stem: string): RoomRosterDonor<B> | null => { try { return donorOf(stem); } catch { return null; } };
  const ownKits = kits?.map?.kits ?? null;
  const { sides, refused } = rosterLending<RoomRosterDonor<B>, B, CharacterKit>(roster!, home, own, safe, {
    body: (lib, side, index) => lib.skeletons?.[side][index] ?? null,
    kit: (lib, side, index) => lib.kits?.map?.kits[side][index] ?? null,
  }, ownKits !== null);
  const notes = refused.map((r) => `forge: roster: ${r}`);
  if (sides.length === 0) return { ...same, notes };
  let outKits = kits;
  const kitted = sides.filter((s) => s.kits !== null);
  if (kits?.map && kitted.length > 0) {
    const out = { seal: kits.map.kits.seal, terrorist: kits.map.kits.terrorist };
    for (const s of kitted) out[s.side] = s.kits!;
    outKits = { ...kits, map: { ...kits.map, kits: out } };
  }
  let outSkeleton = skeleton;
  if (skeleton) {
    const out: S = { ...skeleton };
    for (const s of sides) (out as { [k in 'seal' | 'terrorist']: (B | null)[] })[s.side] = s.columns.map((c) => c.body);
    outSkeleton = out;
  }
  return { kits: outKits, ...(outSkeleton ? { skeleton: outSkeleton } : {}), notes };
}

/**
 * FCW-09 (product track; a browser/server adaptation): `resolveContent` answers a creator pack's piece (`Piece.content`)
 * with its definition; its hull comes from the page's own provider (`viewer/src/packs/content/collision.ts`
 * `contentPieceHull`), so the room's hull for it is the page's. With none (an online room: H273/H274 refuse a pack before
 * a room is made, `onlineLayoutRefusal`) every pack piece is left out and counted. A pack piece is never read as a disc
 * archive. A layout with no pack piece composes exactly as before.
 *
 * FCW-10 (product track; a browser/server adaptation): a layout on an authored map (`ContentLayout`, a content base) is
 * routed to `./creator/contentMap.ts` `composeContentForgeSimMap`, which composes it only when `resolveMap` hands it the
 * map (the solo and offline paths); with none -- the lobby's server, H273/H274 -- it is refused before any read. A
 * retail layout never takes that branch: everything below it is unchanged.
 */
export async function composeForgeSimMap(layout: Layout | ContentLayout, read: (stem: string) => Promise<Uint8Array>, kits: KitSource | null = null,
  resolveContent: ContentResolver | null = null, resolveMap: ContentMapResolver | null = null): Promise<ForgeSimMap> {
  if (isContentLayout(layout)) return composeContentForgeSimMap(layout, read, resolveContent, resolveMap, kits);
  // FP-1a (Codex P1 on #745): each placed kind within the record's marker bound before any archive is read.
  const past = placedKindsPast(layout)[0];
  if (past) throw new ForgePlacedTooLarge('forge.PLACED_MAX', past.kind, past.count);
  const bytes = new Map<string, Promise<Uint8Array>>();
  const bytesOf = (stem: string): Promise<Uint8Array> => {
    const key = stem.toUpperCase();
    let have = bytes.get(key);
    if (!have) { have = read(key); bytes.set(key, have); }
    return have;
  };
  const archive = archiveStem(layout.base.kind === 'map' ? layout.base.archive : layout.base.library).toUpperCase();
  const baseBytes = await bytesOf(archive).catch(() => { throw new ForgeBaseUnread(archive); });
  const base = simMapFromBytes(baseBytes, `RUN/${archive}.ZDB`, kits);
  const parts = new Map<string, Promise<ArchiveParts | null>>();
  const partsOf = (stem: string): Promise<ArchiveParts | null> => {
    const key = stem.toUpperCase();
    let have = parts.get(key);
    if (!have) {
      have = bytesOf(key).then((b) => archiveParts(b, `RUN/${key}.ZDB`, key === archive ? base.ground : undefined), () => null);
      parts.set(key, have);
    }
    return have;
  };

  let ground: GroundData;
  let doors: DoorSpec[];
  let gates: GateSpec[];
  if (layout.base.kind === 'map') {
    const own = (await partsOf(archive))!;
    // `hide.ts`: the props' placements are the page's `LoadedMap` view; `ground` the server's own hull of the same archive.
    ground = groundWithout(own as unknown as LoadedMap, base.ground, placementsOf(own as unknown as LoadedMap, layout.hidden ?? []));
    doors = doorsAfter(base.ground, ground, base.doors ?? []);
    // FP-1a fold F1: the base's gates remapped onto this hull as the doors are (`gatesAfter`), as the page's Play carries
    // them (`composeMatchMap`): the wire tells the gates by position, so a placed gate comes after the base's on both.
    gates = gatesAfter(base.ground, ground, base.gates ?? []);
  } else {
    ground = floorGround(FORGE_FLOOR_SIZE);
    doors = [];
    gates = [];
  }

  // Each piece: its prototype's polygons once an asset (`prototypePolygons`), carried to its matrix (`layoutGround`).
  const protos = new Map<string, ReturnType<typeof prototypeCut> | 'missing'>();
  const hulls: (PieceHull | ClutterPieceHull)[] = [];
  let budget = FORGE_PIECE_POLYS_MAX;
  let missing = 0;
  let packMissing = 0;
  for (const [i, piece] of layout.pieces.entries()) {
    if (piece.content) {
      const got = contentPieceHull({ owner: `forge/piece_${i}`, content: piece.content, m: piece.m }, resolveContent);
      if ('missing' in got) { missing++; packMissing++; continue; }
      if (got.hull) {
        budget -= got.hull.polys.length;
        if (budget < 0) throw new ForgeLayoutTooLarge(`the pieces carry more than ${FORGE_PIECE_POLYS_MAX} collision polygons`);
        hulls.push(got.hull);
      }
      continue;
    }
    if (!protos.has(piece.asset)) {
      const id = parseAssetId(piece.asset);
      const lib = id ? await partsOf(id.archive) : null;
      const held = !!lib && lib.props.some((p) => p.modelName === id!.model);
      protos.set(piece.asset, held ? prototypeCut(lib as unknown as LoadedMap, id!.model) : 'missing');
    }
    const cut = protos.get(piece.asset);
    if (cut === 'missing') { missing++; continue; }
    if (piece.collision === false) continue;                   // drawn, with nothing to meet, as on the page (`PieceHull.noCollision`)
    if (piece.clutter) {
      const id = parseAssetId(piece.asset)!;
      const placed = clutterPieceHull((await partsOf(id.archive))!, id.model, i, piece.m);
      budget -= placed.polys;
      if (budget < 0) throw new ForgeLayoutTooLarge(`the pieces carry more than ${FORGE_PIECE_POLYS_MAX} collision polygons`);
      hulls.push(placed.hull);
      continue;
    }
    // A prop with no collision of its own (no `di`) is placed but stands in nothing: no owner, as on the page.
    if (cut) {
      const hull = propHull(layout.base, piece.asset, cut, { owner: `forge/piece_${i}`, m: piece.m });
      // LATER 3289: another map's clutter-only tree is never what refuses a layout: `layoutGround` leaves it open past its limits.
      if (!hull.lentTree) budget -= cut.polys.length;
      if (budget < 0) throw new ForgeLayoutTooLarge(`the pieces carry more than ${FORGE_PIECE_POLYS_MAX} collision polygons`);
      hulls.push(hull);
    }
  }
  ground = layoutGround(ground, hulls);
  const grid = groundGrid(ground);

  // The slots (`composeMatchMap`): the markers', `onFloor` probed on this hull (`spawnOnFloor`); each side given the
  // other's when it has none; none placed, the base's.
  let slots: SpawnSlot[] = slotsOfSpawns(layout.spawns, grid, ground);
  if (slots.length === 0) slots = layout.base.kind === 'map' ? base.slots : [];
  else {
    for (const side of [0, 1] as const) {
      if (!slots.some((s) => s.side === side)) slots = [...slots, ...slots.filter((s) => s.side !== side).map((s, i) => ({ ...s, side, index: i }))];
    }
  }
  // A side still with no slot (the blank floor or a campaign mission with no marker): the page stands it on the floor
  // under its camera (`standingSpot`); the server has no camera, so the hull's first ground polygon's centre stands in.
  const bare = ([0, 1] as const).filter((side) => !slots.some((s) => s.side === side));
  if (bare.length) {
    const spot = standingSpot(grid, ground, []);
    if (spot) slots = [...slots, ...bare.map((side) => ({ side, index: 0, position: spot, onFloor: true, step: 0, facing: [0, -1] as [number, number], loc: { map: 0, x: 0, z: 0 } }))];
  }
  // FG-37: above 16 seats each side spread to the room's players (`spreadSlots`); a side the rings cannot fill is noted.
  const perSide = forgeSideStarts(settingsOf(layout).players);
  const shortNotes: string[] = [];
  if (perSide !== null) {
    const spread = spreadSlots(slots, perSide, grid);
    slots = spread.slots;
    for (const side of [0, 1] as const) if (spread.short[side]) shortNotes.push(`forge: side ${side === 0 ? 'A' : 'B'} short ${spread.short[side]} start point(s) of ${perSide}`);
  }

  const { turrets: _turrets, escortees: _escortees, ...rest } = base;
  // FP-1a: the hostages' character and team, as the page's Play lends them (`viewer/src/forge/page.ts` `composeForMatch`):
  // the base's first escortee (a blank floor's: its library's), else the first a placed hostage's own map holds. Read only
  // when the type plays hostages and the layout places some.
  const playsHostages = hostagesPlayIn(layout.objectives?.gameType) && !!layout.hostages?.length;
  const lent = playsHostages ? await lentEscortee(base.escortees?.[0], layout.hostages!, bytesOf) : undefined;
  // FP-1a fold F5: the characters the pages' composed map holds a body for -- the base's escortees' (`chartype.rdr`), and
  // each one a placed hostage lends from its own map that lists it (`withLentHostageBodies`) -- so a hostage naming one
  // no page can draw wears the lent default (`drawableHostages`, the page's rule).
  const worn = playsHostages ? await wornCharacters(baseBytes, layout.hostages!, bytesOf) : null;
  const played = playObjectives<SimMap>({
    // FP-1a: the blank floor's own open AI map, the page's (`floorAiMaps`; `FORGE_FLOOR_SIZE` is its `FLOOR_SIZE`).
    // FP-1a fold F2: a blank floor is the page's (`blankFloorOf`: none of the library map's data -- its actions, bomb,
    // escortees, gates, cranes, turrets -- so every action index the wire names is the page's).
    ...(layout.base.kind === 'map' ? base : { ...blankFloorOf(rest), ai: floorAiMaps(FORGE_FLOOR_SIZE) }),
    ground, grid, doors, gates, slots, respawns: placedRespawns(slots, layout.respawns, grid, ground),
    notes: [],
  }, { ...layout, ...(worn ? { hostages: drawableHostages(layout.hostages, worn) } : {}) }, lent);
  // FP-1a kinds 4-5: the placed turrets, doors, gates and C4 barriers, each the page's copy of the disc's object
  // (`withPlacedTurrets`, `withPlacedDoors`, `withPlacedAccess`) of the template the page's catalogue finds
  // (`turretTemplates`, `doorTemplates`, `accessTemplates`) -- here over the room's own reading of that archive (`libraryOf`).
  const libraries = new Map<string, Promise<LoadedMap | null>>();
  const libraryOf = (stem: string): Promise<LoadedMap | null> => {
    const key = stem.toUpperCase();
    let have = libraries.get(key);
    if (!have) {
      have = key === archive
        ? partsOf(key).then((own) => (own ? libraryView(base, own, key) : null))
        : bytesOf(key).then((b) => {
          const sim = simMapFromBytes(b, `RUN/${key}.ZDB`, kits);
          return libraryView(sim, archiveParts(b, `RUN/${key}.ZDB`, sim.ground), key);
        }, () => null);
      libraries.set(key, have);
    }
    return have;
  };
  const objects = await withPlacedObjects(played.map, layout, archive, libraryOf);
  const map: SimMap = {
    ...objects.map,
    notes: [
      ...base.notes, ...(missing - packMissing ? [`forge: ${missing - packMissing} piece(s) not on this disc`] : []),
      ...(packMissing ? [`forge: ${packMissing} pack piece(s) not available`] : []), ...shortNotes,
      ...hostagesLeftNotes(played.hostagesOffGrid, played.hostagesPastBound).map((n) => `forge: ${n}`),
      ...(played.zonesLeft ? [`forge: ${played.zonesLeft} extraction zone(s) off the AI grid, left out`] : []),
      ...objects.notes,
    ],
  };
  return { map, missing, archive };
}

/**
 * FP-1a: the escortee the placed hostages copy (`withPlacedHostages`' `lent`), as the page's Play picks it: `own` (the
 * base's first, a blank floor's library's), else the first escortee of the first placed hostage's own map (`source`) that
 * holds one -- read off that archive's `AIMAPS.MPS` and `READERM.ZAR/vehicles.rdr` (`mapEscortees`, the room's own
 * reader). An archive not read, or with none, is passed over; none at all leaves the hostages unplaced (counted).
 */
async function lentEscortee(own: EscorteeStart | undefined, hostages: readonly { source?: string }[],
  bytesOf: (stem: string) => Promise<Uint8Array>): Promise<EscorteeStart | undefined> {
  if (own) return own;
  const tried = new Set<string>();
  for (const h of hostages) {
    const stem = h.source?.toUpperCase();
    if (!stem || tried.has(stem)) continue;
    tried.add(stem);
    const found = await bytesOf(stem).then((b) => {
      const toc = parseZdb(b);
      return mapEscortees(b, toc, readAiMaps(zdbMember(b, toc, 'AIMAPS.MPS'), stem), () => {})?.[0];
    }).catch(() => undefined);
    if (found) return found;
  }
  return undefined;
}

/**
 * FP-1a: an archive as the page's placed-object templates read a library map (`LoadedMap`: `doorTemplates`,
 * `accessTemplates`, `turretTemplates`) -- the room's own reading of it (`sim`: the hull, doors, gates, turrets and
 * `meta`, `simMapFromBytes`) with its placements (`parts`: each prop's matrices and node paths, `archiveParts`) and its
 * actions the meta's. No drawn part, no texture: the room draws nothing, and every copy's props are dropped below.
 */
function libraryView(sim: SimMap, parts: ArchiveParts, archive: string): LoadedMap {
  return {
    ...sim, archive, path: `RUN/${archive}.ZDB`, actions: sim.meta?.actions ?? [], textures: {}, textureFlags: {},
    props: parts.props.map((p) => ({ ...p, parts: [], order: 0, alternate: false, facade: false, lod: null })),
  } as unknown as LoadedMap;
}

/**
 * FP-1a kinds 4 and 5: `map` with the layout's placed turrets, doors, gates and C4 barriers -- the page's own
 * `withPlacedTurrets` (the turret's definition, parts and limits the disc's, `readTurrets`, research 215), `withPlacedDoors` and
 * `withPlacedAccess` (the order its Play composes them in, `viewer/src/forge/page.ts` `composeForMatch`) over the room's
 * map as a `LoadedMap` (its actions the meta's), each marker's template found as the page's catalogue finds it (by its
 * archive and its name; a gate or barrier by its kind too). The placed copy runs the room's own door and gate code
 * (`DoorSet`, `GateSet`) as the disc's object does, so its readings are those of the disc's object (research 92 doors;
 * research 174 s3, s5 and 175 s5.3 access). What comes back: the hull with the copies' owners after the map's, its grid,
 * the doors and gates after the map's, the meta's actions, nodes, initial state and destructibles after the map's. One
 * whose template is not found is left out and said. A found door or gate past the snapshot's `DOOR_GATE_WIRE_SLOTS`
 * (the shared compose's `pastBound`) refuses the layout (`ForgeDoorsPastWire`): the room never truncates the wire.
 */
async function withPlacedObjects(map: SimMap, layout: Layout, archive: string,
  libraryOf: (stem: string) => Promise<LoadedMap | null>): Promise<{ map: SimMap; notes: string[] }> {
  const access = [
    ...(layout.gates ?? []).map((t) => ({ kind: 'gate' as const, ...t })), ...(layout.barriers ?? []).map((t) => ({ kind: 'barrier' as const, ...t })),
  ];
  if (!layout.turrets?.length && !layout.doors?.length && !access.length) return { map, notes: [] };
  const turretsBy = new Map<string, TurretTemplate[]>();
  for (const t of layout.turrets ?? []) {
    const key = t.source.toUpperCase();
    if (!turretsBy.has(key)) { const lib = await libraryOf(key); turretsBy.set(key, lib ? turretTemplates(lib, t.source) : []); }
  }
  const doorsBy = new Map<string, DoorTemplate[]>();
  for (const d of layout.doors ?? []) {
    const key = d.source.toUpperCase();
    if (!doorsBy.has(key)) { const lib = await libraryOf(key); doorsBy.set(key, lib ? doorTemplates(lib, d.source) : []); }
  }
  const accessBy = new Map<string, AccessTemplate[]>();
  for (const a of access) {
    const key = a.source.toUpperCase();
    if (!accessBy.has(key)) { const lib = await libraryOf(key); accessBy.set(key, lib ? accessTemplates(lib, a.source) : []); }
  }
  // FP-1a (Codex P1 on #745): the copies' collision counted off their templates before any is copied, in the order
  // they are copied (doors, then gates and barriers); a turret's copy carries none.
  const polysOf = (t: { owners: readonly { polys: readonly unknown[] }[] } | null | undefined): number => (t ? t.owners.reduce((n, o) => n + o.polys.length, 0) : 0);
  const tooMany = placedPolysPast([
    ...(layout.doors ?? []).map((d) => ({ kind: 'doors', polys: polysOf(doorsBy.get(d.source.toUpperCase())?.find((t) => t.name === d.name)) })),
    ...access.map((a) => ({ kind: `${a.kind}s`, polys: polysOf(accessBy.get(a.source.toUpperCase())?.find((t) => t.kind === a.kind && t.name === a.name)) })),
  ]);
  if (tooMany) throw tooMany;
  const view = { ...map, archive, props: [], actions: map.meta?.actions ?? [], textures: {}, textureFlags: {} } as unknown as LoadedMap;
  // FP-1a kind 5: the turrets first, as the page's Play composes them (its copy stands on the hull as the page's does:
  // `withPlacedTurrets` copies no collision of the turret's own -- FP-1b's to add there, and then the room's by this call).
  const turreted = withPlacedTurrets(view, layout.turrets, (s, n) => turretsBy.get(s.toUpperCase())?.find((t) => t.name === n) ?? null);
  const doored = withPlacedDoors(turreted.map, layout.doors, (s, n) => doorsBy.get(s.toUpperCase())?.find((t) => t.name === n) ?? null);
  const accessed = withPlacedAccess(doored.map, access, (m) => accessBy.get(m.source.toUpperCase())?.find((t) => t.kind === m.kind && t.name === m.name) ?? null);
  const past = doored.pastBound + accessed.pastBound;
  const out = accessed.map;
  if (past > 0) throw new ForgeDoorsPastWire((out.doors?.length ?? 0) + (out.gates?.length ?? 0) + past);
  const ground = out.ground!;
  return {
    map: {
      ...map, ground, grid: groundGrid(ground), doors: out.doors ?? [], gates: out.gates ?? [], ...(out.meta ? { meta: out.meta } : {}),
      ...(map.turrets || out.turrets?.length ? { turrets: out.turrets ?? [] } : {}),
    },
    notes: [
      ...(turreted.unplaced ? [`forge: ${turreted.unplaced} placed turret(s) not on this disc`] : []),
      ...(doored.unplaced ? [`forge: ${doored.unplaced} placed door(s) not on this disc`] : []),
      ...(accessed.unplaced ? [`forge: ${accessed.unplaced} placed gate(s) or barrier(s) not on this disc`] : []),
    ],
  };
}

/** FP-1a fold F5: an archive's escortee characters, `READERM.ZAR/chartype.rdr`'s `escortees` list (`teamCharacter`). */
function escorteeCharacters(bytes: Uint8Array): string[] {
  try {
    const toc = parseZdb(bytes);
    const readerm = Zar.parse(zdbMember(bytes, toc, 'READERM.ZAR'));
    const entry = readerm.root.children.find((k) => k.name.toLowerCase() === 'chartype.rdr');
    if (!entry) return [];
    const chartype = parseRdr(readerm.data(entry));
    const out: string[] = [];
    for (let i = 0; ; i++) { const c = teamCharacter(chartype, 'escortees', i); if (!c) break; out.push(c); }
    return out;
  } catch {
    return [];
  }
}

/**
 * FP-1a fold F5: what the page's composed map wears (`hostageCharactersOf` after `withLentHostageBodies`): the base's
 * escortee characters, and each placed hostage's named character its own map (`source`) lists. A map not read lends none.
 */
async function wornCharacters(baseBytes: Uint8Array, hostages: readonly { source?: string; character?: string }[],
  bytesOf: (stem: string) => Promise<Uint8Array>): Promise<Set<string>> {
  const worn = new Set(escorteeCharacters(baseBytes));
  const of = new Map<string, string[]>();
  for (const h of hostages) {
    if (!h.source || !h.character || worn.has(h.character)) continue;
    const stem = h.source.toUpperCase();
    if (!of.has(stem)) of.set(stem, await bytesOf(stem).then(escorteeCharacters, () => []));
    if (of.get(stem)!.includes(h.character)) worn.add(h.character);
  }
  return worn;
}

/**
 * PR #745's P2 (FP-1a): the escortee skeletons a forge room needs beside its base's (`bodies`): for each escortee start
 * whose character none of them wears, that character's own off the archive a placed hostage names it from
 * (`HostageMarker.source`, the page's lending, `viewer/src/forge/hostages.ts` `withLentHostageBodies`), read by `load`
 * (the room's skeleton reader, `viewer/src/simMap.ts` `loadSimSkeletons`: `chartype.rdr`'s escortee types, research 238
 * s1). A start whose character still has no skeleton (its archive's model not read) wears the first character that has
 * one, so the room's wire (`HostageWire.character`) and its hit volumes (`Room.volumesOf`) always name one body. Pure but
 * for `load`, each archive read once.
 */
export async function borrowedEscortees<B extends { character: string | null } | null>(layout: Pick<Layout, 'hostages'>,
  starts: readonly EscorteeStart[], bodies: readonly B[], load: (stem: string) => Promise<readonly B[]>):
  Promise<{ starts: EscorteeStart[]; bodies: B[] }> {
  const out = [...bodies];
  const has = new Set(out.flatMap((b) => (b?.character ? [b.character] : [])));
  const read = new Map<string, Promise<readonly B[]>>();
  for (const s of starts) {
    if (has.has(s.character)) continue;
    const from = (layout.hostages ?? []).find((h) => h.character === s.character && h.source)?.source?.toUpperCase();
    if (!from) continue;
    if (!read.has(from)) read.set(from, load(from));
    const body = (await read.get(from)!).find((b) => b?.character === s.character);
    if (body) { out.push(body); has.add(s.character); }
  }
  const worn = starts.find((s) => has.has(s.character))?.character ?? out.find((b) => b?.character)?.character ?? null;
  return { starts: starts.map((s) => (has.has(s.character) || worn === null ? s : { ...s, character: worn })), bodies: out };
}
