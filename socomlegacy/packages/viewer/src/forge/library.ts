import type { LoadedMap } from '../loadMap';
import { assetId } from './layout';
import { isWorldFacadeProp } from '../worldFacadeProps';
import { CLUTTER_PATH_ROOT } from '@s2u/scene';


/**
 * FORGE (a browser adaptation, no original): the palette a loaded archive offers. Its props are the disc's own
 * prototypes (`MP<N>_MDL.ZED`, placed by `MP<N>_GEO.ZED`; socomlegacy/docs/research/72 §2), each already decoded once by
 * `loadMap` with a matrix per placement -- a piece is one of them drawn again where the builder puts it.
 */

export interface PaletteEntry {
  asset: string;
  model: string;
  /** How many times the archive's own map places it (every model-node of the name summed). */
  placed: number;
  /**
   * The map places it as clutter (`CLUTTER.ZAR`: an instance of the library's model filed in the grid's cells, no node of
   * its own; research 422 section 3) -- trees, rocks, ground cover. The asset browser's Hide clutter filters these out.
   */
  clutter?: boolean;
  /**
   * Its model owns collision polygons (`LoadedMap.clutterPrototypes`: the model's walk from its root, `@s2u/scene`
   * `clutterPrototype`) -- the asset browser's Collision filter.
   */
  solid?: boolean;
  /** Its model owns a ladder's polygons (`m_appflags` 2, as `./mapCensus` `ladderPropsOf` reads them): the Ladders filter. */
  ladder?: boolean;
}

/** A model's collision marks off its map's walks (`PaletteEntry.solid`, `ladder`). */
function marksOf(map: LoadedMap, model: string): { solid?: boolean; ladder?: boolean } {
  const proto = map.clutterPrototypes?.[model];
  if (!proto) return {};
  const ladder = proto.owners.some((o) => o.polys.some((p) => p.appflags === 2));
  return { solid: true, ...(ladder ? { ladder: true } : {}) };
}

/** Each prototype with geometry once, sorted by name. */
export function palette(map: LoadedMap): PaletteEntry[] {
  const placed = new Map<string, number>();
  const clutter = new Set<string>();
  for (const p of map.props) {
    if (p.parts.length === 0 || isWorldFacadeProp(p)) continue;   // FACADES-2: the world's own facade nodes are no prototype
    placed.set(p.modelName, (placed.get(p.modelName) ?? 0) + p.matrices.length / 16);
    if (p.paths?.some((path) => path.startsWith(CLUTTER_PATH_ROOT))) clutter.add(p.modelName);
  }
  return [...placed].sort(([a], [b]) => a.localeCompare(b))
    .map(([model, n]) => ({ asset: assetId(map.archive, model), model, placed: n, ...(clutter.has(model) ? { clutter: true } : {}), ...marksOf(map, model) }));
}

/**
 * A map's props each with the model library it is read from (`LoadedMap.modelLibraries`): `shared` when that library is
 * no one map's -- not the map's own (`<stem>`) nor its world (`WORL`): a prop the disc shares between maps (the Pave
 * Hawk's `PAVE`, the turrets' `TURR`). The forge's Shared and All lists (a browser adaptation, FG.R2).
 */
export interface LibraryProp { model: string; lib: string; shared: boolean; placed: number; clutter?: boolean; solid?: boolean; ladder?: boolean }
export function libraryProps(map: LoadedMap): LibraryProp[] {
  const own = map.archive.toUpperCase();
  return palette(map).map((p) => {
    const lib = map.modelLibraries?.[p.model] ?? map.archive;
    const L = lib.toUpperCase();
    return { model: p.model, lib, shared: L !== own && L !== 'WORL', placed: p.placed, ...(p.clutter ? { clutter: true } : {}),
      ...(p.solid ? { solid: true } : {}), ...(p.ladder ? { ladder: true } : {}) };
  });
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/**
 * `model` as a map of its own for `buildWorld`: no world, no line strips, its first model-node of the name placed
 * once at the identity in its opening state (`alternate` off: a destructible's debris is not part of the piece), with
 * none of the map's grid cells or node paths. Null when the archive has no such prototype with geometry.
 */
export function prototypeMap(map: LoadedMap, model: string): LoadedMap | null {
  const prop = map.props.find((p) => p.modelName === model && p.parts.length > 0 && !isWorldFacadeProp(p));   // FACADES-2
  if (!prop) return null;
  const { cells: _cells, paths: _paths, ...rest } = prop;
  return { ...map, world: [], lines: null, props: [{ ...rest, matrices: IDENTITY.slice(), order: 0, alternate: false }] };
}
