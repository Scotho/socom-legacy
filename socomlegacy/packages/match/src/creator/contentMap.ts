import { gameplayDigest, CONTENT_MAP_CODES, diagnostic, type ContentLayout, type ContentLayoutBase, type ContentMapDefinition, type Sha256 } from '@s2u/creator-contracts';
import type { SpawnSlot, WorldPoly } from '@s2u/scene';
import { simMapFromBytes, type SimMap } from '../../../viewer/src/simMap';
import type { KitSource } from '../../../viewer/src/loadout';
import type { VictoryData } from '../../../viewer/src/victoryData';
import type { LoadedMap } from '../../../viewer/src/loadMap';
import { groundGrid } from '../../../viewer/src/mover';
import { layoutGround, propHull, prototypeCut, standingSpot, type PieceHull } from '../../../viewer/src/forge/ground';
import { archiveStem, parseAssetId, settingsOf } from '../../../viewer/src/forge/layout';
import { slotsOfSpawns } from '../../../viewer/src/forge/matchMap';
import { applyForgeObjectives } from '../../../viewer/src/forge/objectives';
import { contentPieceHull, type ContentResolver } from '../../../viewer/src/packs/content/collision';
import { compileContentWorld, ContentMapLoadError } from '../../../viewer/src/packs/content/map';
import {
  archiveParts, FORGE_PIECE_POLYS_MAX, ForgeBaseUnread, ForgeLayoutTooLarge, forgeSideStarts, spreadSlots, type ArchiveParts, type ForgeSimMap,
} from '../forgeSimMap';

/**
 * FCW-10 (product track; a browser/server adaptation with no original): an authored map (`ContentMapDefinition`) as the
 * room's `SimMap`. The hull, the slots, the grid and the objectives come from the page's own provider
 * (`viewer/src/packs/content/map.ts` `compileContentWorld`), so the room plays what the page loads (`loadContentMap`),
 * and both carry the same `gameplayDigest`. A retail map never comes here: `simMapFromBytes` reads the disc's.
 *
 * H273/H274: an authored map is played offline only. A server that holds a layout refuses a content base before any
 * room is made (`onlineCreatorLayoutRefusal`: central's forge lobby create and its restart, the match host's forge
 * process), and the lobby's server never hands `composeForgeSimMap` a map resolver (`server.ts` `makeForgeRoom`), so a
 * content base that reached it would still be refused before anything is read (`ContentMapOffline`).
 *
 * S3b: what a disc map's `SimMap` carries off its own archive and an authored map has no data for -- the victory
 * variants (`victoryFromBytes`, the archive's `MOTION_S.ZAR` through `READERC.ZAR/animset.rdr`) and the world root's
 * `DefaultMaterial` (byte 0 of a hull polygon's material, `FUN_002dc1d0`) -- the authored map takes from its declared
 * library (`ContentLayoutBase.library`), read as `simMapFromBytes` reads it, exactly as a blank floor takes them from its
 * library's archive (`composeForgeSimMap`'s `rest`). No library read, no compile (`map.LIBRARY_UNAVAILABLE`): never an
 * invented value.
 */

/** What an authored map takes from its library archive (`contentLibraryOf`): `simMapFromBytes`'s own three fields. */
export interface ContentLibrary {
  /** `SimMap.victory` of the library (`victoryFromBytes`): the variants the round's end offers, and what was not read. */
  readonly victory?: VictoryData;
  /** `SimMap.defaultMaterial` of the library (`parseWorldRoot`'s `DefaultMaterial`; '' when its root does not say). */
  readonly defaultMaterial: string;
  /** S2U-285: `SimMap.chargeHulls` of the library -- its weapon models' collision polygons, a resting charge's for a round. */
  readonly chargeHulls?: SimMap['chargeHulls'];
}

const libraryRefusal = (actual: string | undefined, text: string): ContentMapLoadError => new ContentMapLoadError([diagnostic({
  source: 'pack', severity: 'error', code: CONTENT_MAP_CODES.libraryUnavailable, field: 'base.library', evidence: 'validation', text,
  ...(actual !== undefined ? { actual } : {}),
})]);

/**
 * The library's `ContentLibrary`, read off its archive's bytes by `simMapFromBytes` itself (one reader, so the values are
 * the blank floor's for the same archive). An archive that does not read refuses (`map.LIBRARY_UNAVAILABLE`).
 */
export function contentLibraryOf(bytes: Uint8Array, path: string, kits: KitSource | null = null): ContentLibrary {
  let lib: SimMap;
  try { lib = simMapFromBytes(bytes, path, kits); } catch (e) {
    throw libraryRefusal(path, `The authored map's library ${path} does not read (${e instanceof Error ? e.message : String(e)}).`);
  }
  return {
    ...(lib.victory ? { victory: lib.victory } : {}), defaultMaterial: lib.defaultMaterial ?? '',
    ...(lib.chargeHulls ? { chargeHulls: lib.chargeHulls } : {}),
  };
}

/**
 * The room's map of an authored map, synchronously, through the page's provider; a prop not available refuses it whole.
 * `library` is the declared library's (`contentLibraryOf`); with none the compile is refused (`map.LIBRARY_UNAVAILABLE`).
 */
export function compileContentSimMap(def: ContentMapDefinition, resolveContent: ContentResolver | null, library: ContentLibrary | null): SimMap {
  if (!library) throw libraryRefusal(undefined, "The authored map's library was not read: its victory data and default material are the library's, never invented.");
  const w = compileContentWorld(def, resolveContent);
  const o = w.objectives;
  return {
    stem: w.stem, name: def.name, ground: w.ground, grid: groundGrid(w.ground), spawns: null, slots: w.slots, respawns: w.slots,
    doors: [], gates: [], cranes: [], defaultMaterial: library.defaultMaterial, meta: o.meta,
    ...(library.victory ? { victory: library.victory } : {}),
    ...(library.chargeHulls ? { chargeHulls: library.chargeHulls } : {}),
    ...(o.gameType !== undefined ? { gameType: o.gameType as SimMap['gameType'] } : {}),
    ...(o.bombStart ? { bombStart: o.bombStart } : {}),
    ...(w.ai ? { ai: w.ai } : {}),
    notes: [],
  };
}

export interface CompiledContentSimMap { readonly map: SimMap; readonly digest: string }

/** `compileContentSimMap` with the map's `gameplayDigest` (the page's `LoadedContentMap.content.digest`); `expectDigest` pins it. */
export async function compiledContentSimMap(def: ContentMapDefinition,
  options: { resolveContent?: ContentResolver | null; expectDigest?: string; hash?: Sha256; library?: ContentLibrary | null } = {}): Promise<CompiledContentSimMap> {
  const digest = await gameplayDigest(def, options.hash);
  if (options.expectDigest !== undefined && options.expectDigest !== digest) {
    throw new ContentMapLoadError([diagnostic({
      source: 'pack', severity: 'error', code: CONTENT_MAP_CODES.digestMismatch, field: 'ref', expected: options.expectDigest, actual: digest, evidence: 'validation',
      text: 'The map plays differently from the one this layout was made on.',
    })]);
  }
  return { map: compileContentSimMap(def, options.resolveContent ?? null, options.library ?? null), digest };
}

/** The solo/offline caller's answer for a content base: the map's definition, or null when the device lacks it. */
export type ContentMapResolver = (base: ContentLayoutBase) => ContentMapDefinition | null;

/** A content base composed where no map was handed over (the lobby's server, H273/H274): refused before any read. */
export class ContentMapOffline extends Error {
  override readonly name = 'ContentMapOffline';
}

/**
 * A layout on an authored map, composed as `composeForgeSimMap` composes one on a disc map: the base is the authored map
 * (`compileContentSimMap`), the layout's pieces on it -- a disc piece's prototype polygons off its archive, a pack piece
 * through FCW-09's provider -- the layout's markers its slots (each side given the other's when it has none, the map's
 * own when none is placed), FG-37's spread above 16 seats, the layout's objectives over the map's. `library` lends the
 * kits and bodies (`archive`), as a blank floor's does, and its victory data and default material (`contentLibraryOf`,
 * with `kits` as `simMapFromBytes` takes them). With no `resolveMap` (the lobby's server), refused.
 */
export async function composeContentForgeSimMap(layout: ContentLayout, read: (stem: string) => Promise<Uint8Array>,
  resolveContent: ContentResolver | null, resolveMap: ContentMapResolver | null, kits: KitSource | null = null): Promise<ForgeSimMap> {
  if (!resolveMap) throw new ContentMapOffline('an authored map is played offline only: no map was handed to this compose');
  const def = resolveMap(layout.base);
  if (!def) {
    throw new ContentMapLoadError([diagnostic({
      source: 'pack', severity: 'error', code: CONTENT_MAP_CODES.mapUnavailable, field: 'base', evidence: 'validation',
      actual: `${layout.base.ref.id}@${layout.base.ref.version}/${layout.base.mapId}`, text: 'The authored map is not on this device.',
    })]);
  }
  const archive = archiveStem(layout.base.library).toUpperCase();
  const bytes = new Map<string, Promise<Uint8Array>>();
  const bytesOf = (stem: string): Promise<Uint8Array> => {
    const key = stem.toUpperCase();
    let have = bytes.get(key);
    if (!have) { have = read(key); bytes.set(key, have); }
    return have;
  };
  const libraryBytes = await bytesOf(archive).catch(() => { throw new ForgeBaseUnread(archive); });
  const parts = new Map<string, Promise<ArchiveParts | null>>();
  const partsOf = (stem: string): Promise<ArchiveParts | null> => {
    const key = stem.toUpperCase();
    let have = parts.get(key);
    if (!have) { have = bytesOf(key).then((b) => archiveParts(b, `RUN/${key}.ZDB`), () => null); parts.set(key, have); }
    return have;
  };
  const base = compileContentSimMap(def, resolveContent, contentLibraryOf(libraryBytes, `RUN/${archive}.ZDB`, kits));

  const protos = new Map<string, ReturnType<typeof prototypeCut> | 'missing'>();
  const hulls: PieceHull[] = [];
  let budget = FORGE_PIECE_POLYS_MAX;
  let missing = 0;
  let packMissing = 0;
  for (const [i, piece] of layout.pieces.entries()) {
    let polys: readonly WorldPoly[] | null;
    if (piece.content) {
      const got = contentPieceHull({ owner: `forge/piece_${i}`, content: piece.content, m: piece.m }, resolveContent);
      if ('missing' in got) { missing++; packMissing++; continue; }
      polys = got.hull?.polys ?? null;
    } else {
      if (!protos.has(piece.asset)) {
        const id = parseAssetId(piece.asset);
        const lib = id ? await partsOf(id.archive) : null;
        const held = !!lib && lib.props.some((p) => p.modelName === id!.model);
        protos.set(piece.asset, held ? prototypeCut(lib as unknown as LoadedMap, id!.model) : 'missing');
      }
      const got = protos.get(piece.asset);
      if (got === 'missing') { missing++; continue; }
      // LATER 3289: a clutter-only tree off any archive (an authored map holds none of its own): within `layoutGround`'s limits, never refused.
      const hull = got ? propHull(layout.base, piece.asset, got, { owner: `forge/piece_${i}`, m: piece.m }) : null;
      if (hull?.lentTree) { if (piece.collision !== false) hulls.push(hull); continue; }
      polys = got?.polys ?? null;
    }
    if (!polys || polys.length === 0) continue;
    budget -= polys.length;
    if (budget < 0) throw new ForgeLayoutTooLarge(`the pieces carry more than ${FORGE_PIECE_POLYS_MAX} collision polygons`);
    hulls.push({ owner: `forge/piece_${i}`, polys, m: piece.m });
  }
  const ground = layoutGround(base.ground, hulls);
  const grid = groundGrid(ground);

  let slots: SpawnSlot[] = slotsOfSpawns(layout.spawns, grid, ground);
  if (slots.length === 0) slots = base.slots;
  else {
    for (const side of [0, 1] as const) {
      if (!slots.some((s) => s.side === side)) slots = [...slots, ...slots.filter((s) => s.side !== side).map((s, i) => ({ ...s, side, index: i }))];
    }
  }
  const bare = ([0, 1] as const).filter((side) => !slots.some((s) => s.side === side));
  if (bare.length) {
    const spot = standingSpot(grid, ground, []);
    if (spot) slots = [...slots, ...bare.map((side) => ({ side, index: 0, position: spot, onFloor: true, step: 0, facing: [0, -1] as [number, number], loc: { map: 0, x: 0, z: 0 } }))];
  }
  const perSide = forgeSideStarts(settingsOf(layout).players);
  const shortNotes: string[] = [];
  if (perSide !== null) {
    const spread = spreadSlots(slots, perSide, grid);
    slots = spread.slots;
    for (const side of [0, 1] as const) if (spread.short[side]) shortNotes.push(`forge: side ${side === 0 ? 'A' : 'B'} short ${spread.short[side]} start point(s) of ${perSide}`);
  }
  const map: SimMap = applyForgeObjectives({
    ...base, ground, grid, slots, respawns: slots,
    notes: [
      ...(missing - packMissing ? [`forge: ${missing - packMissing} piece(s) not on this disc`] : []),
      ...(packMissing ? [`forge: ${packMissing} pack piece(s) not available`] : []), ...shortNotes,
    ],
  }, layout.objectives);
  return { map, missing, archive };
}
