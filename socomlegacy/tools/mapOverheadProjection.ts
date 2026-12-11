/**
 * LUI-21 (LUI.R8; the owner's exception of 2026-12-09, "Grant the exception and build it"; PRODUCT track, a browser
 * adaptation with no original -- the original has no overhead picture of a map): the projection of a map's overhead
 * picture, world x/z to a picture pixel and back, and the JSON record beside each picture (`shared/map-overheads/`).
 * Pure: no disc, no DOM, no three -- the render tool (`./map-overheads.ts`) and its page side (`./mapOverheadScene.ts`)
 * build on it. A reader in a package (the launcher's kill map, LUI-19) may not import it from here -- no package imports
 * from `tools/` (ruling R7, `test/packageBoundaries.test.ts` (c)) -- so the module, which imports nothing, moves into the
 * package that reads it (with these tests) and this tool imports it from there; until then the JSON's fields and the
 * formulas in `shared/map-overheads/README.md` are the contract.
 *
 * The picture: looked at from straight above (down the world's -y), world +x to the right and world +z down, one
 * scale on both axes (`unitsPerPixel`). Pixel coordinates are continuous with the origin at the picture's top-left
 * corner: pixel (i, j) covers [i, i + 1) x [j, j + 1) and its centre is (i + 0.5, j + 0.5). The picture covers
 * `bounds` edge to edge: `bounds.minX` is u = 0 and `bounds.maxX` is u = width.
 *
 * What it is fitted to: the map's collision hull (`hullOf`, the walk's own `GroundData.points`), so every place a body
 * can stand -- where a kill or a death is recorded -- is on the picture, with a margin round it.
 */

/** The box of a map's collision hull, world units. */
export interface OverheadHull { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }

/** The world rectangle a picture covers, edge to edge, world units. */
export interface OverheadBounds { minX: number; maxX: number; minZ: number; maxZ: number }

/** A picture's projection: everything a reader needs to put a world point on it. */
export interface OverheadProjection {
  /** The picture's size, pixels. */
  width: number;
  height: number;
  /** World units one pixel spans, on both axes. */
  unitsPerPixel: number;
  bounds: OverheadBounds;
  /** World heights of the camera's two clip planes: nothing above `top` or below `bottom` is drawn. */
  clip: { top: number; bottom: number };
}

/**
 * OVERHEAD_LONG_SIDE_ADAPTATION: the picture's long side, pixels (an adaptation: a size for the launcher's match report
 * card at TV sizes and a PNG small enough to keep in git beside the map stills; nothing of the original).
 */
export const OVERHEAD_LONG_SIDE_ADAPTATION = 1024;
/** OVERHEAD_MARGIN_PX_ADAPTATION: the empty band round the hull, pixels, so a mark at the hull's edge is not cut. */
export const OVERHEAD_MARGIN_PX_ADAPTATION = 16;
/**
 * OVERHEAD_CLIP_CLEARANCE_ADAPTATION: world units above the hull's top and below its bottom that are still drawn. The
 * camera's clip planes sit there, so the sky dome above the map and anything under its floor are cut away (the README,
 * "What straight above shows").
 */
export const OVERHEAD_CLIP_CLEARANCE_ADAPTATION = 16;

/** The record's format name and version (`overheadRecord`, `readOverheadRecord`). */
export const OVERHEAD_FORMAT = 's2u-map-overhead';
export const OVERHEAD_VERSION = 1;

/**
 * Where the page side reads the disc (`./mapOverheadScene.ts`): a path on the render's own dev server that the tool
 * answers from the disc it was given (`./map-overheads.ts`), so the page loads a map through the repository's own
 * `HttpAssetSource` and `loadMap`. Never a route of any served page.
 */
export const OVERHEAD_DISC_ROUTE = '/__map-overheads-disc';

/** The box of the finite x, y, z triples among `points`; null with none. */
export function hullOf(points: ArrayLike<number>): OverheadHull | null {
  let h: OverheadHull | null = null;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const x = points[i]!, y = points[i + 1]!, z = points[i + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (!h) { h = { minX: x, maxX: x, minY: y, maxY: y, minZ: z, maxZ: z }; continue; }
    if (x < h.minX) h.minX = x; if (x > h.maxX) h.maxX = x;
    if (y < h.minY) h.minY = y; if (y > h.maxY) h.maxY = y;
    if (z < h.minZ) h.minZ = z; if (z > h.maxZ) h.maxZ = z;
  }
  return h;
}

export interface FitOptions { longSide?: number; margin?: number; clearance?: number }

/**
 * The projection fitted to `hull`: the hull's longer side across `longSide - 2 * margin` pixels, the shorter one at the
 * same scale (rounded up to whole pixels), the margin all round, the hull centred. Refuses a hull that is not finite or
 * has no extent on x or z, and a size with no room inside its margin.
 */
export function fitOverhead(hull: OverheadHull, options: FitOptions = {}): OverheadProjection {
  const longSide = options.longSide ?? OVERHEAD_LONG_SIDE_ADAPTATION;
  const margin = options.margin ?? OVERHEAD_MARGIN_PX_ADAPTATION;
  const clearance = options.clearance ?? OVERHEAD_CLIP_CLEARANCE_ADAPTATION;
  for (const v of [hull.minX, hull.maxX, hull.minY, hull.maxY, hull.minZ, hull.maxZ]) {
    if (!Number.isFinite(v)) throw new Error('fitOverhead: the hull is not finite');
  }
  const spanX = hull.maxX - hull.minX, spanZ = hull.maxZ - hull.minZ;
  if (!(spanX > 0) || !(spanZ > 0)) throw new Error('fitOverhead: the hull has no extent on x or z');
  if (!Number.isInteger(longSide) || !Number.isInteger(margin) || margin < 0) throw new Error('fitOverhead: the size and margin are whole pixels');
  const inner = longSide - 2 * margin;
  if (inner < 1) throw new Error(`fitOverhead: a long side of ${longSide} leaves no room inside a margin of ${margin}`);
  const unitsPerPixel = Math.max(spanX, spanZ) / inner;
  // the 1e-9 keeps the long side at `inner` when the division lands a hair over it
  const width = Math.ceil(spanX / unitsPerPixel - 1e-9) + 2 * margin;
  const height = Math.ceil(spanZ / unitsPerPixel - 1e-9) + 2 * margin;
  const cx = (hull.minX + hull.maxX) / 2, cz = (hull.minZ + hull.maxZ) / 2;
  const halfW = width * unitsPerPixel / 2, halfH = height * unitsPerPixel / 2;
  return {
    width, height, unitsPerPixel,
    bounds: { minX: cx - halfW, maxX: cx + halfW, minZ: cz - halfH, maxZ: cz + halfH },
    clip: { top: hull.maxY + clearance, bottom: hull.minY - clearance },
  };
}

/** A world point to continuous picture coordinates (u right, v down, pixels from the top-left corner). */
export function worldToPixel(p: OverheadProjection, x: number, z: number): { u: number; v: number } {
  return { u: (x - p.bounds.minX) / p.unitsPerPixel, v: (z - p.bounds.minZ) / p.unitsPerPixel };
}

/** Continuous picture coordinates back to the world's x and z: the exact inverse of `worldToPixel`. */
export function pixelToWorld(p: OverheadProjection, u: number, v: number): { x: number; z: number } {
  return { x: p.bounds.minX + u * p.unitsPerPixel, z: p.bounds.minZ + v * p.unitsPerPixel };
}

/**
 * The pixel a world point lands on, or null when it is off the picture. The picture's far edges (u = width,
 * v = height) belong to the last column and row, so every point of `bounds` lands on a pixel.
 */
export function pixelOf(p: OverheadProjection, x: number, z: number): { i: number; j: number } | null {
  const { u, v } = worldToPixel(p, x, z);
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  // EDGE_PX: a point on an edge, a rounding hair outside it (bounds.maxX - bounds.minX is width * scale only to the float), is on it
  const EDGE_PX = 1e-6;
  if (u < -EDGE_PX || v < -EDGE_PX || u > p.width + EDGE_PX || v > p.height + EDGE_PX) return null;
  const clamp = (n: number, top: number): number => Math.min(Math.max(Math.floor(n), 0), top);
  return { i: clamp(u, p.width - 1), j: clamp(v, p.height - 1) };
}

/** The world point at a pixel's centre. */
export function pixelCentre(p: OverheadProjection, i: number, j: number): { x: number; z: number } {
  return pixelToWorld(p, i + 0.5, j + 0.5);
}

/** The orthographic camera that draws `p`: plain numbers, for three's `OrthographicCamera` (Euler order XYZ). */
export interface OverheadCamera {
  position: [number, number, number];
  /** Looking down -y: a quarter turn down about x; the camera's up is then -z, so +z runs down the picture. */
  rotation: [number, number, number];
  left: number; right: number; top: number; bottom: number; near: number; far: number;
}

export function overheadCamera(p: OverheadProjection): OverheadCamera {
  const halfW = p.width * p.unitsPerPixel / 2, halfH = p.height * p.unitsPerPixel / 2;
  return {
    position: [(p.bounds.minX + p.bounds.maxX) / 2, p.clip.top, (p.bounds.minZ + p.bounds.maxZ) / 2],
    rotation: [-Math.PI / 2, 0, 0],
    left: -halfW, right: halfW, top: halfH, bottom: -halfH,
    near: 0, far: p.clip.top - p.clip.bottom,
  };
}

/** The JSON beside each picture (`shared/map-overheads/<map>.json`). */
export interface OverheadRecord {
  format: typeof OVERHEAD_FORMAT;
  version: typeof OVERHEAD_VERSION;
  /** The map's stem (`MP2`) and its name as the disc's mission record gives it. */
  map: string;
  mapName: string;
  image: string;
  width: number;
  height: number;
  unitsPerPixel: number;
  bounds: OverheadBounds;
  clip: { top: number; bottom: number };
  /** The collision hull the picture was fitted to. */
  hull: OverheadHull;
  axes: { right: '+x'; down: '+z' };
  camera: OverheadCamera & { kind: 'orthographic' };
  /** The repository commit the picture was drawn at, and whether its sources differed from that commit. */
  build: string;
  sourceModified: boolean;
  adaptation: string;
  /** Filled when the picture is written: its PNG's bytes, sha256, and when. */
  bytes?: number;
  sha256?: string;
  renderedAt?: string;
}

const ADAPTATION = 'LUI-21 (LUI.R8): our own render of the map from straight above, an orthographic camera fitted to its '
  + 'collision hull, every world and prop draw the map builds at its disc pose, no fog, the clip planes at the hull top and '
  + 'bottom with the stated clearance; a browser adaptation with no original. Rendered from the disc: game data, kept '
  + 'under the owner exception (OT.R34, RS.R8; 2026-12-09).';

export function overheadRecord(a: {
  map: string; mapName: string; build: string; sourceModified: boolean; hull: OverheadHull; projection: OverheadProjection;
}): OverheadRecord {
  const p = a.projection;
  return {
    format: OVERHEAD_FORMAT, version: OVERHEAD_VERSION,
    map: a.map, mapName: a.mapName, image: `${a.map}.png`,
    width: p.width, height: p.height, unitsPerPixel: p.unitsPerPixel,
    bounds: { ...p.bounds }, clip: { ...p.clip }, hull: { ...a.hull },
    axes: { right: '+x', down: '+z' },
    camera: { kind: 'orthographic', ...overheadCamera(p) },
    build: a.build, sourceModified: a.sourceModified,
    adaptation: ADAPTATION,
  };
}

const finite = (v: unknown, name: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`readOverheadRecord: ${name} is not a finite number`);
  return v;
};

/**
 * A parsed JSON record checked and its projection taken out. Refuses another format or version, a field that is not a
 * finite number, and a record whose size disagrees with its bounds and scale (each side within a thousandth of a pixel).
 */
export function readOverheadRecord(json: unknown): { record: OverheadRecord; projection: OverheadProjection } {
  if (!json || typeof json !== 'object') throw new Error('readOverheadRecord: not an object');
  const r = json as Partial<OverheadRecord>;
  if (r.format !== OVERHEAD_FORMAT) throw new Error(`readOverheadRecord: format ${String(r.format)}, not ${OVERHEAD_FORMAT}`);
  if (r.version !== OVERHEAD_VERSION) throw new Error(`readOverheadRecord: version ${String(r.version)}, not ${OVERHEAD_VERSION}`);
  const width = finite(r.width, 'width'), height = finite(r.height, 'height'), s = finite(r.unitsPerPixel, 'unitsPerPixel');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error('readOverheadRecord: the size is not whole pixels');
  if (!(s > 0)) throw new Error('readOverheadRecord: unitsPerPixel is not positive');
  const b = r.bounds ?? ({} as Partial<OverheadBounds>), c = r.clip ?? ({} as Partial<OverheadProjection['clip']>);
  const bounds: OverheadBounds = {
    minX: finite(b.minX, 'bounds.minX'), maxX: finite(b.maxX, 'bounds.maxX'),
    minZ: finite(b.minZ, 'bounds.minZ'), maxZ: finite(b.maxZ, 'bounds.maxZ'),
  };
  const clip = { top: finite(c.top, 'clip.top'), bottom: finite(c.bottom, 'clip.bottom') };
  if (Math.abs((bounds.maxX - bounds.minX) / s - width) > 1e-3 || Math.abs((bounds.maxZ - bounds.minZ) / s - height) > 1e-3) {
    throw new Error('readOverheadRecord: the size disagrees with the bounds and the scale');
  }
  if (typeof r.map !== 'string' || typeof r.image !== 'string') throw new Error('readOverheadRecord: no map or image named');
  return { record: r as OverheadRecord, projection: { width, height, unitsPerPixel: s, bounds, clip } };
}
