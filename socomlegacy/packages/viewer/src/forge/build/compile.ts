import {
  behaviourCatalogue, canonicalJson, contentAssetKey, CONTENT_MAP_SCHEMA, CONTENT_MAP_VERSION, CONTENT_MAP_NAV_CELLS_MAX_ADAPTATION, CONTENT_MAP_SPAN_METRES_ADAPTATION,
  contentMapMemberPath, diagnostic, ENGINE_CONTRACT_VERSIONS, FORGE_BUNDLE_FILE, FORGE_BUNDLE_SCHEMA, FORGE_BUNDLE_VERSION, LAYOUT_NAME_MAX, layoutSlug,
  MAP_PACK_CONTRACT, PACK_FORMAT, PACK_FORMAT_VERSION, PACK_MANIFEST_FILE, PACK_TARGET_US, readContentMapDefinition, recordOfLayout, sha256Hex,
  FORGE_PROJECT_SOURCE, isProjectPackRef, validateForgeBundle, validatePack,
  type ContentMapDefinition, type ContentRef, type CreatorLayoutRecord, type Diagnostic, type DiagnosticInput, type MapVec3, type PackFileEntry, type PackRef, type Sha256,
} from '@s2u/creator-contracts';
import type { AiMaps, AiSubMap } from '@s2u/scene';
import type { LoadedMesh } from '../../loadMap';
import { groundPolygons, type GroundData } from '../../mover';
import { writeZip } from '../../../../playtest/src/zip';
import type { ForgeLayout } from '../rulesAuthoring';
import { assetMemberPath } from '../../packs/content/assets';
import type { ProjectAssets } from '../projectAssets';
import { PROJECT_SOUND_LIST } from '../projectSound';
import { worldGlb } from './glb';
import { discPatchMember } from '../geometry/geometryPatch';

/**
 * The Forge build (phase 2 of "Forge: custom map projects and builds", the plan's "The build: what ships"; a browser
 * adaptation with no original -- the game has no editor and no build): a blank-base project compiled into what the
 * engine already loads, as the plan rules (FX.R1: our format is native, the disc's ZDB is import only):
 *
 *   forge-bundle.json                  the bundle envelope (`@s2u/creator-contracts` `bundle.ts`): the layout and its pack
 *   packs/0/s2u-pack.json              a v2 content pack, every member `provenance: original`
 *   packs/0/maps/<mapId>.json          the authored map (`ContentMapDefinition`): regions, spawns, objectives, navigation
 *   packs/0/visual/<mapId>.glb         its world draws (`./glb`), textures by name only
 *   packs/0/assets/<id>.json, .glb     each of the project's own props the layout places (phase 3), copied from the
 *                                      project's `props/` -- the one place a project prop becomes a pack member
 *   packs/0/textures/<name>            each of the project's own images the world's faces wear (phase 3), by the name
 *                                      the faces give it; the page lends them to the map as it opens (`page.ts`)
 *   packs/0/sounds/<NAME>.wav, sounds.json   the project's own sounds, when the layout plays one: open-format WAVs (the
 *                                      pack contract's audio) and their list; the page converts them to a bank of the disc's
 *                                      layout as the built map opens (`../projectSound`), beside the map's own banks
 *
 * and the bundle's layout is the project's layout moved onto that map (`base.kind` `content`, its library kept), its
 * pieces, scripts, doors, NPCs and the rest as they were -- a project prop's piece now naming the built pack, never the
 * project's reserved reference (`PROJECT_PACK_REF`): the layout file stays the heart. The page installs the bundle
 * as a Custom Map (the registry's `importBundle`) and plays it through the content-map loader
 * (`../../packs/content/map` `loadContentMap`), the one provider the room's compile also uses -- so what plays is what
 * ships. Nothing of the disc enters it: a texture is a name the library map resolves, a disc prop a reference.
 *
 * What the content map's format cannot hold yet is said, never dropped silently (`BUILD_CODES`'s warnings): the hull's
 * surface materials (a region's polygons take the content map's one material), the AI grid's soils (the content grid
 * carries heights only), the layout's rules draft (a bundle's layout is a record; its rules need their own pack).
 *
 * Deterministic: the same inputs give the same bytes (canonical JSON, the zip writer's fixed time), and the pack's id
 * carries a digest of its members, so a rebuild with changes is a new pack, never a revision conflict with the last.
 */
export const FORGE_BUILD_ADAPTATION = 'the Forge build: a browser adaptation with no original; the game has no editor or build step' as const;

export const BUILD_CODES = Object.freeze({
  /** The base is not a blank floor on a disc map's library (a disc map's edits ship as operations: the plan's phase 3). */
  baseUnsupported: 'build.BASE_UNSUPPORTED',
  /** The hull has no up-facing ground polygon: nothing to stand on. */
  noGround: 'build.NO_GROUND',
  /** A team has no spawn (a content map needs one a side). */
  spawnsMissing: 'build.SPAWNS_MISSING',
  /** The map is wider than the wire's reach. */
  tooWide: 'build.TOO_WIDE',
  /** The AI grid over what is built is larger than a content map's grid may be. */
  navTooLarge: 'build.NAV_TOO_LARGE',
  /** The built map member, the pack or the bundle does not validate (their findings follow). */
  invalid: 'build.INVALID',
  /** Warning: the hull's surface materials are flattened to the content map's one. */
  surfacesFlattened: 'build.SURFACES_FLATTENED',
  /** Warning: the AI grid's soils are not carried (the content grid holds heights only). */
  soilsDropped: 'build.SOILS_DROPPED',
  /** Warning: the layout's rules draft is not carried. */
  rulesNotCarried: 'build.RULES_NOT_CARRIED',
  /** Warning: the AI grid is cropped to what is built. */
  navCropped: 'build.NAV_CROPPED',
  /** The layout places a project prop the open project does not define. */
  projectAssetMissing: 'build.PROJECT_ASSET_MISSING',
} as const);
export type BuildCode = (typeof BUILD_CODES)[keyof typeof BUILD_CODES];

/**
 * The margin, in game units, the AI grid keeps round what is built, spawned and planted (a browser adaptation, no
 * original): the blank floor's grid is 800 x 800 cells (`../floorAi` `floorAiMaps`), more than a content map's grid may
 * store (`CONTENT_MAP_NAV_CELLS_MAX_ADAPTATION`), so the build keeps the part the map uses. 32 m.
 */
export const BUILD_NAV_MARGIN_ADAPTATION = 320;
/**
 * How far past the span (`CONTENT_MAP_SPAN_METRES_ADAPTATION`), in metres, the hull may reach and be clamped back into it
 * rather than refused: single-precision dust of the editor's hull, never geometry (1 mm; the blank floor measured 0.012
 * mm over). A bound of this tool, not a game value.
 */
export const BUILD_SPAN_SLACK_METRES_ADAPTATION = 1e-3;
/** Height, in metres, the map's bounds keep above and below its highest and lowest point (min under max on y). */
export const BUILD_BOUNDS_PAD_Y_ADAPTATION = 1;
/** The pack's id prefix and the length of the members' digest it carries. */
export const BUILD_PACK_PREFIX = 'forge.' as const;
const DIGEST_CHARS = 12;
export const BUILD_PACK_VERSION = '1.0.0' as const;
/** The bundle's pack root. */
export const BUILD_PACK_ROOT = 'packs/0/' as const;

export interface ForgeBuildInput {
  /** The layout as Save sees it (the page's `layoutToSave()`), on a blank base. */
  readonly layout: ForgeLayout;
  /** The drawn world: the blank base's edited geometry's draws (`GeometryEditor.editedBlank`), else the floor's mesh. */
  readonly world: readonly LoadedMesh[];
  /** Its hull, as Play stands on it (the last Build's, else the floor's own). */
  readonly ground: GroundData;
  /** The AI map Play gives the blank floor (`withGroundHeights(painted ?? floorAiMaps(...), ground)`), or null. */
  readonly ai: AiMaps | null;
  /** The base's metres a game unit (`LoadedMap.metersPerUnit`). */
  readonly metresPerUnit: number;
  /** The open project's own props (`../projectAssets`), or null: those the layout places are copied into the pack. */
  readonly project?: ProjectAssets | null;
  /**
   * The project's sounds as the build ships them (`../projectSound` `shippedSoundFile`, `wavOf`): open-format WAVs a
   * built map converts to its bank as it opens. Given when the layout plays one.
   */
  readonly projectSounds?: readonly { file: string; bytes: Uint8Array }[] | null;
  /** Each project texture's PNG as its `.forgeasset` keeps it (`../projectTexture`), by its name lower-cased: a pack's texture is PNG. */
  readonly projectTexturePng?: ReadonlyMap<string, Uint8Array> | null;
  /**
   * Sections copied off disc maps (the owner, 2026-11-28): a patch of them alone against the blank base
   * (`../geometry/geometryPatch`, gzipped) and the disc maps they come from. The world and the hull given are built
   * without them; the pack carries the patch (`COPIES_MEMBER`) and the map names it (`discGeometry`), each player's own
   * disc rebuilding them -- never the disc's mesh in the pack.
   */
  readonly copies?: { readonly bytes: Uint8Array; readonly maps: readonly string[] } | null;
  readonly sha256?: Sha256;
}
/** A blank map build's copies of the disc's sections, as its pack names them. */
export const COPIES_MEMBER = 'geometry/copies.patch';

export interface ForgeBuildFile { readonly path: string; readonly bytes: Uint8Array }
export type ForgeBuildResult =
  | {
      readonly ok: true;
      /** The bundle's files, in the zip's order. */
      readonly files: readonly ForgeBuildFile[];
      readonly zip: Uint8Array;
      /** `<slug>.zip` (the owner, 2026-12-16: the MODS drop takes a .zip). */
      readonly name: string;
      readonly pack: PackRef;
      readonly map: ContentMapDefinition;
      readonly record: CreatorLayoutRecord;
      readonly diagnostics: readonly Diagnostic[];
    }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

type Extra = Pick<DiagnosticInput, 'file' | 'field' | 'expected' | 'actual' | 'hint'>;
const finding = (code: BuildCode, text: string, extra: Extra = {}, severity: 'error' | 'warning' = 'error'): Diagnostic =>
  diagnostic({ source: 'pack', severity, code, text, evidence: 'validation', ...extra });
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
/**
 * A metre coordinate as the build writes it: rounded to a nanometre (and -0 to 0), so a scale to metres leaves no
 * floating-point dust (4000 units x 0.1 is 400.00000000000006 m, past the 800 m span by that dust). A nanometre is far
 * inside the reader's planarity allowance (`CONTENT_MAP_PLANAR_TOLERANCE_ADAPTATION`, a millionth of a polygon's size).
 */
const nz = (v: number): number => Math.round(v * 1e9) / 1e9 + 0;

/** A region of the built map: an owner's polygons of one role, in metres. */
interface Region { id: string; role: 'walkable' | 'solid'; polygons: MapVec3[][]; label: string }

/**
 * The hull as content-map regions: each collision owner split in two, its up-facing ground polygons one walkable region
 * (`<i>-walk`: a body stands on them) and the rest one solid region (`<i>-wall`), as the content map's reader takes a
 * walkable polygon only facing up. `materials` counts the polygons whose material is not 0 (the content map has one).
 */
export function hullRegions(ground: GroundData, metresPerUnit: number): { regions: Region[]; materials: number } {
  const byOwner = new Map<string, { walk: MapVec3[][]; wall: MapVec3[][] }>();
  let materials = 0;
  for (const p of groundPolygons(ground)) {
    const n = p.points.length / 3;
    if (n < 3) continue;
    const pts: MapVec3[] = [];
    for (let k = 0; k < n; k++) pts.push([nz(p.points[k * 3]! * metresPerUnit), nz(p.points[k * 3 + 1]! * metresPerUnit), nz(p.points[k * 3 + 2]! * metresPerUnit)]);
    // Newell's normal (the reader's). The engine's ground tests read |n_y| (`@s2u/scene` `polygonNormal`: "the tests that
    // use it do not care" about the winding), so a ground polygon wound downward stands a body as one wound upward;
    // the content map's reader takes a walkable polygon facing up only, so such a polygon is wound up here. A vertical
    // ground polygon no vertical probe meets goes solid: the column probe reads both ditypes alike (bit 1).
    let nx = 0, ny = 0, nzz = 0;
    for (let k = 0; k < n; k++) {
      const a = pts[k]!, b = pts[(k + 1) % n]!;
      nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nzz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const len = Math.hypot(nx, ny, nzz);
    const key = p.path || p.modelName || 'hull';
    let o = byOwner.get(key);
    if (!o) { o = { walk: [], wall: [] }; byOwner.set(key, o); }
    if (p.material !== 0) materials++;
    const ground = (p.ditype & 1) === 1 && len > 0 && Math.abs(ny) / len > 1e-6;
    if (ground) o.walk.push(ny > 0 ? pts : pts.reverse());
    else o.wall.push(pts);
  }
  const regions: Region[] = [];
  let i = 0;
  for (const [owner, o] of byOwner) {
    const label = owner.slice(0, LAYOUT_NAME_MAX);
    if (o.walk.length) regions.push({ id: `r${i}-walk`, role: 'walkable', polygons: o.walk, label });
    if (o.wall.length) regions.push({ id: `r${i}-wall`, role: 'solid', polygons: o.wall, label });
    i++;
  }
  return { regions, materials };
}

/** A sub-map cell's height in game units: bits 9-18 of its word over the sub-map's y range (`aiCellY`, research 75 s4). */
const cellHeight = (sub: AiSubMap, word: number): number => sub.min[1] + (((word >>> 9) & 0x3ff) / 1024) * (sub.max[1] - sub.min[1]);

/**
 * The blank floor's AI grid as the content map's navigation (`ContentMapNavigation`, metres), cropped to the cells round
 * `box` (game units, `BUILD_NAV_MARGIN_ADAPTATION` about it). Null, with a reason, when it has none or is too large.
 */
export function navigationOf(ai: AiMaps | null, box: { min: [number, number]; max: [number, number] } | null, metresPerUnit: number):
  { nav: ContentMapDefinition['navigation'] & object; cropped: boolean; soils: boolean } | { nav: null; reason: 'none' | 'large'; cells?: number } {
  const sub = ai?.maps.find((m) => m.name === 'forge_floor') ?? ai?.maps[0];
  if (!sub || !box) return { nav: null, reason: 'none' };
  const [cx, cz] = sub.cellSize;
  const m = BUILD_NAV_MARGIN_ADAPTATION;
  const ix0 = Math.max(0, Math.floor((box.min[0] - m - sub.min[0]) / cx)), ix1 = Math.min(sub.cellsX, Math.ceil((box.max[0] + m - sub.min[0]) / cx));
  const iz0 = Math.max(0, Math.floor((box.min[1] - m - sub.min[2]) / cz)), iz1 = Math.min(sub.cellsZ, Math.ceil((box.max[1] + m - sub.min[2]) / cz));
  const w = ix1 - ix0, d = iz1 - iz0;
  if (w <= 0 || d <= 0) return { nav: null, reason: 'none' };
  if (w * d > CONTENT_MAP_NAV_CELLS_MAX_ADAPTATION) return { nav: null, reason: 'large', cells: w * d };
  const rows: [number, number][] = [];
  const heights: number[] = [];
  let soils = false;
  const soilOf = (word: number): number => word & 0x1f;
  const firstSoil = sub.cells.length ? soilOf(sub.cells[0]!) : 0;
  for (let z = iz0; z < iz1; z++) {
    const row = sub.rows[z];
    const x0 = row ? Math.max(ix0, row.x0) : ix0, x1 = row ? Math.min(ix1, row.x1) : ix0;
    if (!row || x1 <= x0) { rows.push([0, 0]); continue; }
    rows.push([x0 - ix0, x1 - ix0]);
    for (let x = x0; x < x1; x++) {
      const word = sub.cells[row.first + (x - row.x0)]!;
      if (soilOf(word) !== firstSoil) soils = true;
      heights.push(nz(cellHeight(sub, word) * metresPerUnit));
    }
  }
  if (!heights.length) return { nav: null, reason: 'none' };
  const cell = nz(cx * metresPerUnit);
  const nav = {
    kind: 'grid' as const,
    min: [nz((sub.min[0] + ix0 * cx) * metresPerUnit), nz(sub.min[1] * metresPerUnit), nz((sub.min[2] + iz0 * cz) * metresPerUnit)] as MapVec3,
    yMax: nz(sub.max[1] * metresPerUnit), cellSize: cell, cellsX: w, cellsZ: d, rows, heights,
  };
  return { nav, cropped: w !== sub.cellsX || d !== sub.cellsZ, soils };
}

/** The pack's id: `forge.<slug>-<digest>`, within the id rule's 64 characters. */
/** The longest export file name, its `.zip` included (a browser adaptation: a file name any system holds). */
export const EXPORT_NAME_MAX_ADAPTATION = 120;
/**
 * The export's final file name from what the player typed (the owner, 2026-12-16: "after that ask for the final .zip
 * name"): one `.zip` at its end, without the characters Windows refuses in a file name (`<>:"/\|?*`, control
 * characters) or trailing dots and spaces, at most `EXPORT_NAME_MAX_ADAPTATION` characters; `fallback` (the build's own
 * name) where nothing usable is left.
 */
export function exportZipName(typed: string, fallback: string): string {
  // eslint-disable-next-line no-control-regex
  let stem = typed.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim().replace(/\.zip$/i, '').replace(/[. ]+$/, '');
  stem = stem.slice(0, EXPORT_NAME_MAX_ADAPTATION - '.zip'.length).replace(/[. ]+$/, '');
  return stem ? `${stem}.zip` : fallback;
}
export const buildPackId = (name: string, digest: string): string =>
  `${BUILD_PACK_PREFIX}${layoutSlug(name).slice(0, 64 - BUILD_PACK_PREFIX.length - DIGEST_CHARS - 1).replace(/-+$/, '') || 'map'}-${digest.slice(0, DIGEST_CHARS)}`;

/**
 * Compiles a blank-base layout and its geometry into a forge-map bundle (`ForgeBuildResult`), or refuses it with every
 * reason. The order: the base, the regions from the hull, the spawns and objectives, the AI grid, the visual, the map
 * member (checked by `readContentMapDefinition`), the pack (`validatePack`), the layout moved onto the map
 * (`recordOfLayout`), and the bundle (`validateForgeBundle`) -- nothing is returned that the page's own install refuses.
 */
export async function buildForgeMap(input: ForgeBuildInput): Promise<ForgeBuildResult> {
  const out: Diagnostic[] = [];
  const refused = (): ForgeBuildResult => ({ ok: false, diagnostics: out });
  const { layout, metresPerUnit: mpu } = input;
  const base = layout.base;
  if (base.kind !== 'blank' || !/^[A-Z0-9_]+$/i.test(base.library) || base.library === 'floor') {
    out.push(finding(BUILD_CODES.baseUnsupported, base.kind === 'blank'
      ? 'A build needs the blank floor on a game map\'s props (its library): the Forge\'s own floor lends no characters or kits.'
      : 'Only a blank map builds yet: a game map\'s geometry edits ship as edits the server replays (a later phase).',
    { field: 'base', actual: base.kind === 'blank' ? `blank:${base.library}` : base.kind }));
    return refused();
  }
  const name = (layout.name?.trim() || 'Layout').slice(0, LAYOUT_NAME_MAX);

  // The regions.
  const { regions, materials } = hullRegions(input.ground, mpu);
  if (!regions.some((r) => r.role === 'walkable')) { out.push(finding(BUILD_CODES.noGround, 'The map has nothing to stand on: Build its collision first.', { field: 'regions' })); return refused(); }
  if (materials) out.push(finding(BUILD_CODES.surfacesFlattened, `${materials} collision polygons carry a surface material; an authored map has one material for now, so footsteps and impacts sound alike.`, { field: 'regions' }, 'warning'));

  // The spawns and objectives, in metres.
  const m3 = (p: readonly number[]): MapVec3 => [nz(p[0]! * mpu), nz(p[1]! * mpu), nz(p[2]! * mpu)];
  const spawns = layout.spawns.map((s) => ({ team: s.team, at: m3(s.p), yaw: nz(s.yaw) }));
  for (const team of ['A', 'B'] as const) {
    if (!spawns.some((s) => s.team === team)) out.push(finding(BUILD_CODES.spawnsMissing, `Team ${team === 'A' ? 'A (SEALs)' : 'B (Terrorists)'} has no spawn: place one.`, { field: 'spawns', actual: team }));
  }
  const o = layout.objectives;
  const objectives = o?.gameType !== undefined ? {
    gameType: o.gameType,
    ...(o.bomb ? { bomb: {
      ...(o.bomb.start ? { start: m3(o.bomb.start) } : {}),
      sites: o.bomb.sites.map((s) => ({ team: s.team, at: m3(s.at), yaw: nz(s.yaw), range: nz(s.range * mpu), elevation: s.elevation === -1 ? -1 : nz(s.elevation * mpu) })),
    } } : {}),
  } : undefined;

  // The AI grid, cropped to what is built off the floor, spawned and planted (game units).
  let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
  const take = (x: number, z: number): void => { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z); };
  const gp = input.ground.points;
  for (let i = 0; i + 2 < gp.length; i += 3) if (Math.abs(gp[i + 1]!) >= 1e-3) take(gp[i]!, gp[i + 2]!);
  for (const s of layout.spawns) take(s.p[0], s.p[2]);
  if (o?.bomb?.start) take(o.bomb.start[0], o.bomb.start[2]);
  for (const s of o?.bomb?.sites ?? []) take(s.at[0], s.at[2]);
  const box = Number.isFinite(bx0) ? { min: [bx0, bz0] as [number, number], max: [bx1, bz1] as [number, number] } : null;
  const navRead = navigationOf(input.ai, box, mpu);
  const navigation = navRead.nav;
  if (!navRead.nav && navRead.reason === 'large') {
    out.push(finding(BUILD_CODES.navTooLarge, `The AI grid round what is built is ${navRead.cells} cells; an authored map's grid holds at most ${CONTENT_MAP_NAV_CELLS_MAX_ADAPTATION}.`, { field: 'navigation', hint: 'Keep the built area within about 500 m square.' }));
  } else if (navRead.nav) {
    if (navRead.cropped) out.push(finding(BUILD_CODES.navCropped, `The AI grid is kept ${Math.round(BUILD_NAV_MARGIN_ADAPTATION * mpu)} m round what is built, spawned and planted; NPCs and hostages have no cells past it.`, { field: 'navigation' }, 'warning'));
    if (navRead.soils) out.push(finding(BUILD_CODES.soilsDropped, 'The painted AI soils are not carried: an authored map\'s grid holds heights only.', { field: 'navigation' }, 'warning'));
  }
  if ((layout as { rules?: unknown }).rules) out.push(finding(BUILD_CODES.rulesNotCarried, 'The layout\'s rules draft is not in the build yet: export it as a pack to share its rules.', { field: 'rules' }, 'warning'));

  // The bounds: every point of the regions, the spawns, the sites, the grid.
  const lo: [number, number, number] = [Infinity, Infinity, Infinity], hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const grow = (p: readonly number[]): void => { for (let k = 0; k < 3; k++) { const v = nz(p[k]!); lo[k] = Math.min(lo[k]!, v); hi[k] = Math.max(hi[k]!, v); } };
  for (const r of regions) for (const poly of r.polygons) for (const p of poly) grow(p);
  for (const s of spawns) grow(s.at);
  if (objectives?.bomb) { if (objectives.bomb.start) grow(objectives.bomb.start); for (const s of objectives.bomb.sites) grow(s.at); }
  if (navigation) { grow(navigation.min); grow([navigation.min[0] + navigation.cellsX * navigation.cellSize, navigation.yMax, navigation.min[2] + navigation.cellsZ * navigation.cellSize]); }
  lo[1] -= BUILD_BOUNDS_PAD_Y_ADAPTATION; hi[1] += BUILD_BOUNDS_PAD_Y_ADAPTATION;
  for (const [k, axis] of (['x', 'z'] as const).map((a, i) => [i * 2, a] as const)) {
    // Single-precision dust: the editor's f32 hull of the Forge's own 800 m floor lies a hundredth of a millimetre past
    // the span (800.00001192 m measured, the blank floor in the page). Within `BUILD_SPAN_SLACK_METRES_ADAPTATION` the
    // regions' points are clamped back into the span about its centre; a real overflow is still refused.
    const excess = hi[k]! - lo[k]! - CONTENT_MAP_SPAN_METRES_ADAPTATION;
    if (excess > 0 && excess <= BUILD_SPAN_SLACK_METRES_ADAPTATION) {
      const c = nz((hi[k]! + lo[k]!) / 2), half = CONTENT_MAP_SPAN_METRES_ADAPTATION / 2;
      const a = nz(c - half), b = nz(c + half) - (nz(c + half) - nz(c - half) > CONTENT_MAP_SPAN_METRES_ADAPTATION ? 1e-9 : 0);
      for (const r of regions) for (const poly of r.polygons) for (const p of poly) (p as unknown as number[])[k] = Math.min(b, Math.max(a, p[k]!));
      lo[k] = Math.max(lo[k]!, a); hi[k] = Math.min(hi[k]!, b);
    }
    if (hi[k]! - lo[k]! > CONTENT_MAP_SPAN_METRES_ADAPTATION) out.push(finding(BUILD_CODES.tooWide, `The map is ${+(hi[k]! - lo[k]!).toPrecision(12)} m wide on ${axis}; an authored map is at most ${CONTENT_MAP_SPAN_METRES_ADAPTATION} m (the wire's reach).`, { field: 'bounds' }));
    if (!(hi[k]! > lo[k]!)) { lo[k] = lo[k]! - 1; hi[k] = hi[k]! + 1; }
  }
  const worn = input.world.flatMap((d) => (d.textureName ? [d.textureName] : []));
  const { propFiles, textureFiles, soundFiles, soundList } = await ownMembers(input, worn, out);
  if (out.some((d) => d.severity === 'error')) return refused();

  // The visual and the map member.
  const mapId = layoutSlug(name).slice(0, 64) || 'map';
  const mapPath = contentMapMemberPath(mapId);
  const glbPath = `visual/${mapId}.glb`;
  const glb = worldGlb(input.world, mpu);
  const member = {
    schema: CONTENT_MAP_SCHEMA, version: CONTENT_MAP_VERSION, mapId, name, units: 'metre', up: '+Y',
    bounds: { min: lo.map(nz), max: hi.map(nz) },
    regions, spawns, ...(objectives ? { objectives } : {}), ...(navigation ? { navigation } : {}),
    visual: { member: glbPath }, dependencies: [],
    ...(input.copies ? { discGeometry: { member: COPIES_MEMBER, sha256: await sha256Hex(input.copies.bytes, input.sha256), maps: [...new Set(input.copies.maps)].sort() } } : {}),
  };
  const mapText = canonicalJson(member);
  const mapBytes = utf8(mapText);
  const digestOf: number[] = [...await digestBytes(mapBytes, input.sha256), ...await digestBytes(glb, input.sha256)];
  for (const f of propFiles) digestOf.push(...await digestBytes(f.def.bytes, input.sha256), ...await digestBytes(f.glb.bytes, input.sha256));
  for (const f of textureFiles) digestOf.push(...await digestBytes(f.bytes, input.sha256));
  if (input.copies) digestOf.push(...await digestBytes(input.copies.bytes, input.sha256));
  for (const f of [...soundFiles, ...(soundList ? [soundList] : [])]) digestOf.push(...await digestBytes(f.bytes, input.sha256));
  const digest = await sha256Hex(new Uint8Array(digestOf), input.sha256);
  const id = buildPackId(name, digest);
  const version = BUILD_PACK_VERSION;
  const read = readContentMapDefinition(mapText, { kind: 'pack', pack: { id, version, hash: '0'.repeat(64) }, assetId: mapId });
  if (Array.isArray(read)) { out.push(finding(BUILD_CODES.invalid, 'The built map does not read as an authored map.', { file: mapPath }), ...read); return refused(); }

  // The pack.
  const propRows = await ownRows({ propFiles, textureFiles, soundFiles, soundList }, input.sha256);
  const rows = ([
    { path: mapPath, sha256: await sha256Hex(mapBytes, input.sha256), size: mapBytes.length, role: 'gameplay', provenance: { kind: 'original' } },
    { path: glbPath, sha256: await sha256Hex(glb, input.sha256), size: glb.length, role: 'mesh', provenance: { kind: 'original' } },
    ...propRows,
    ...(input.copies ? [{ path: COPIES_MEMBER, sha256: await sha256Hex(input.copies.bytes, input.sha256), size: input.copies.bytes.length, role: 'data' as const, provenance: { kind: 'original' as const } }] : []),
  ] satisfies PackFileEntry[] as PackFileEntry[]).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = {
    format: PACK_FORMAT, formatVersion: PACK_FORMAT_VERSION, id, version, name,
    description: `A Forge map built on the blank floor with ${base.library}'s props.`.slice(0, 400),
    target: PACK_TARGET_US, contract: MAP_PACK_CONTRACT, kinds: ['content'], sides: 'both', dependencies: [],
    files: rows, intents: [
      { kind: 'gameplay-value', files: [mapPath, ...propFiles.map((f) => f.def.path), ...(input.copies ? [COPIES_MEMBER] : [])].sort() },
      { kind: 'cosmetic', files: [glbPath, ...propFiles.map((f) => f.glb.path), ...textureFiles.map((f) => f.path), ...soundFiles.map((f) => f.path), ...(soundList ? [soundList.path] : [])].sort() },
    ],
  };
  const packFiles: ForgeBuildFile[] = [
    { path: PACK_MANIFEST_FILE, bytes: utf8(canonicalJson(manifest)) },
    { path: mapPath, bytes: mapBytes },
    { path: glbPath, bytes: glb },
    ...propFiles.flatMap((f) => [f.def, f.glb]),
    ...textureFiles,
    ...soundFiles,
    ...(soundList ? [soundList] : []),
    ...(input.copies ? [{ path: COPIES_MEMBER, bytes: input.copies.bytes }] : []),
  ];
  const context = { target: PACK_TARGET_US, contract: ENGINE_CONTRACT_VERSIONS, packs: [], handlers: behaviourCatalogue(), ...(input.sha256 ? { sha256: input.sha256 } : {}) };
  const pack = await validatePack(packFiles, context);
  if (!pack.ok) { out.push(finding(BUILD_CODES.invalid, 'The built pack does not validate.', { actual: pack.report.status }), ...pack.report.diagnostics); return refused(); }
  const ref: PackRef = { id: pack.ref.id, version: pack.ref.version, hash: pack.ref.hash };

  // The layout on its built map: the same layout, its base the map (the library kept), its geometry the pack's.
  // A project prop's piece names the built pack now (its key with it), so the bundle needs nothing the project held.
  const { geometry: _geometry, rules: _rules, ...rest } = layout as ForgeLayout & { geometry?: string };
  const pieces = rest.pieces.map((p) => {
    if (!p.content || !isProjectPackRef(p.content.pack)) return p;
    const content: ContentRef = { kind: 'pack', pack: { ...ref }, assetId: p.content.assetId };
    return { ...p, asset: contentAssetKey(content), content };
  });
  // A project sound (`FORGE_PROJECT_SOURCE`) names the built map's own: an emitter's source its library, a step's `from`
  // gone (the base's own) -- the bank is the pack's (`sounds/PROJECT.bnk`), loaded beside the library's banks.
  const ownSoundsOut = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(ownSoundsOut);
    if (v === null || typeof v !== 'object') return v;
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === 'from' && x === FORGE_PROJECT_SOURCE) continue;
      o[k] = k === 'source' && x === FORGE_PROJECT_SOURCE ? base.library : ownSoundsOut(x);
    }
    return o;
  };
  const moved = { ...(ownSoundsOut(rest) as typeof rest), pieces, base: { kind: 'content' as const, ref, mapId, library: base.library } };
  let record: CreatorLayoutRecord;
  try { record = recordOfLayout(moved as ForgeLayout, name); } catch (e) {
    out.push(finding(BUILD_CODES.invalid, 'The layout does not move onto its built map.', { field: 'layout', actual: e instanceof Error ? e.message.slice(0, 400) : String(e) }));
    return refused();
  }

  // The bundle, checked as the page's install checks it.
  const files: ForgeBuildFile[] = [
    { path: FORGE_BUNDLE_FILE, bytes: utf8(canonicalJson({ schema: FORGE_BUNDLE_SCHEMA, version: FORGE_BUNDLE_VERSION, layout: record, packs: [{ ref, root: BUILD_PACK_ROOT }] })) },
    ...packFiles.map((f) => ({ path: `${BUILD_PACK_ROOT}${f.path}`, bytes: f.bytes })),
  ];
  const bundle = await validateForgeBundle(files, { ...(input.sha256 ? { sha256: input.sha256 } : {}) });
  if (!bundle.ok) { out.push(finding(BUILD_CODES.invalid, 'The built bundle does not validate.'), ...bundle.diagnostics); return refused(); }
  out.push(...pack.report.diagnostics, ...bundle.diagnostics.filter((d) => d.severity !== 'error'));
  const zip = writeZip(files.map((f) => ({ name: f.path, data: f.bytes })));
  return { ok: true, files, zip, name: `${mapId}.zip`, pack: ref, map: read as ContentMapDefinition, record, diagnostics: out };
}

/** The project's own members a build ships: its props the layout places, its images the world wears, its sounds. */
interface OwnMembers { propFiles: { def: ForgeBuildFile; glb: ForgeBuildFile }[]; textureFiles: ForgeBuildFile[]; soundFiles: ForgeBuildFile[]; soundList: ForgeBuildFile | null }
async function ownMembers(input: Pick<ForgeBuildInput, 'layout' | 'project' | 'projectSounds' | 'projectTexturePng' | 'sha256'>, worn: readonly string[], out: Diagnostic[]): Promise<OwnMembers> {
  const { layout } = input;
  // The project's own props the layout places (phase 3): each copied as a pack member, its definition's model path the
  // pack's. Ids in order, so the pack's bytes do not hang on the pieces' order.
  const placedIds = [...new Set(layout.pieces.flatMap((p) => (p.content && isProjectPackRef(p.content.pack) ? [p.content.assetId] : [])))].sort();
  const propFiles: OwnMembers['propFiles'] = [];
  for (const assetId of placedIds) {
    const def = input.project?.asset(assetId) ?? null;
    const model = def ? input.project!.member(def.visual.member) : null;
    const text = def ? input.project!.member(`props/${assetId}.json`) : null;
    if (!def || !model || !text) {
      out.push(finding(BUILD_CODES.projectAssetMissing, `The layout places the project's prop ${assetId}, and the open project has no props/${assetId}.json that reads.`, { field: 'pieces', actual: assetId }));
      continue;
    }
    const glbPath = `assets/${assetId}.glb`;
    const raw = JSON.parse(new TextDecoder().decode(text)) as Record<string, unknown>;
    const member = { ...raw, visual: { member: glbPath }, source: { member: glbPath, sha256: await sha256Hex(model, input.sha256) } };
    propFiles.push({ def: { path: assetMemberPath(assetId), bytes: utf8(canonicalJson(member)) }, glb: { path: glbPath, bytes: model } });
  }
  // The project's own images the world wears (phase 3): each by the name its faces give it (the texture table's, lower case).
  const ownTextures = new Map((input.project?.textures ?? []).map((f) => [f.toLowerCase(), f] as const));
  // Map Settings' loading picture (the Forge's owner (crispy, OT.R112), 2026-12-17: "add a custom loading image"; a browser adaptation):
  // an image no face need wear, shipped as the faces' are; the bundle's layout keeps its name.
  const picture = layout.settings?.loading?.picture;
  const wornOwn = [...new Set([...worn, ...(picture ? [picture] : [])].flatMap((t) => (ownTextures.has(t.toLowerCase()) ? [t.toLowerCase()] : [])))].sort();
  const textureFiles: ForgeBuildFile[] = [];
  for (const name of wornOwn) {
    // A pack's texture is a PNG (`packs.ts` `ROLE_TYPES`): the PNG its `.forgeasset` keeps (`../projectTexture`), at its
    // own name when that is a `.png`'s, else at `<name>.png` -- the pack's paths as before the project kept `.forgeasset`s.
    const png = /\.png$/i.test(name);
    const bytes = input.projectTexturePng?.get(name) ?? null;
    if (bytes) textureFiles.push({ path: png ? `textures/${name}` : `textures/${name}.png`, bytes });
  }
  const soundFiles: ForgeBuildFile[] = (input.projectSounds ?? []).map((f) => ({ path: `sounds/${f.file}`, bytes: f.bytes })).sort((a, b) => (a.path < b.path ? -1 : 1));
  const soundList: ForgeBuildFile | null = soundFiles.length ? { path: PROJECT_SOUND_LIST, bytes: utf8(canonicalJson({ files: soundFiles.map((f) => f.path.slice('sounds/'.length)) })) } : null;
  return { propFiles, textureFiles, soundFiles, soundList };
}

/** The pack rows of the project's own members: each `original` (the maker's). */
async function ownRows(m: OwnMembers, sha256?: Sha256): Promise<PackFileEntry[]> {
  const rows: PackFileEntry[] = [];
  for (const f of m.propFiles) {
    rows.push({ path: f.def.path, sha256: await sha256Hex(f.def.bytes, sha256), size: f.def.bytes.length, role: 'collision', provenance: { kind: 'original' } });
    rows.push({ path: f.glb.path, sha256: await sha256Hex(f.glb.bytes, sha256), size: f.glb.bytes.length, role: 'mesh', provenance: { kind: 'original' } });
  }
  for (const f of m.soundFiles) rows.push({ path: f.path, sha256: await sha256Hex(f.bytes, sha256), size: f.bytes.length, role: 'audio', provenance: { kind: 'original' } });
  if (m.soundList) rows.push({ path: m.soundList.path, sha256: await sha256Hex(m.soundList.bytes, sha256), size: m.soundList.bytes.length, role: 'data', provenance: { kind: 'original' } });
  for (const f of m.textureFiles) rows.push({ path: f.path, sha256: await sha256Hex(f.bytes, sha256), size: f.bytes.length, role: 'texture', provenance: { kind: 'original' } });
  return rows;
}

export { discPatchMember } from '../geometry/geometryPatch';

export interface ForgeDiscBuildInput extends Pick<ForgeBuildInput, 'layout' | 'project' | 'projectSounds' | 'projectTexturePng' | 'sha256'> {
  /** The layout's geometry edits, a patch against the disc's map (`../geometry/geometryPatch`, gzipped), or null: none. */
  readonly patch: Uint8Array | null;
  /** The textures the edited geometry's faces wear (the project's own among them are shipped). */
  readonly worn?: readonly string[];
}
export type ForgeDiscBuildResult =
  /** `pack` null: nothing of the maker's to ship (no edit, no asset of its own) -- the bundle is the layout alone. */
  | { readonly ok: true; readonly files: readonly ForgeBuildFile[]; readonly zip: Uint8Array; readonly name: string; readonly pack: PackRef | null; readonly record: CreatorLayoutRecord; readonly diagnostics: Diagnostic[] }
  | { readonly ok: false; readonly diagnostics: Diagnostic[] };

/**
 * A disc map's build (the owner, 2026-11-27: "work when we build the map"; a browser adaptation, no original): the
 * layout kept on its disc map -- each player's own disc gives the map, as a disc map's layout always is played -- and a
 * pack of what is the maker's own: the geometry edits as a patch (`discPatchMember`, never the disc's mesh), the
 * project's props, images and sounds. The layout names the patch by its hash (`geometry`) and requires the pack, so the
 * page reads the patch from the installed pack and lays it over the disc's map as it opens. Checked as the page's
 * install checks it (`validateForgeBundle`).
 */
export async function buildDiscMap(input: ForgeDiscBuildInput): Promise<ForgeDiscBuildResult> {
  const out: Diagnostic[] = [];
  const refused = (): ForgeDiscBuildResult => ({ ok: false, diagnostics: out });
  const { layout } = input;
  const base = layout.base;
  if (base.kind !== 'map') {
    out.push(finding(BUILD_CODES.baseUnsupported, 'A disc map build is a layout on one of the disc\'s maps.', { field: 'base', actual: base.kind }));
    return refused();
  }
  const name = (layout.name?.trim() || 'Layout').slice(0, LAYOUT_NAME_MAX);
  const own = await ownMembers(input, input.worn ?? [], out);
  if ((layout as { rules?: unknown }).rules) out.push(finding(BUILD_CODES.rulesNotCarried, 'The layout\'s rules draft is not in the build yet: export it as a pack to share its rules.', { field: 'rules' }, 'warning'));
  if (out.some((d) => d.severity === 'error')) return refused();
  const patchPath = discPatchMember(base.archive);
  const patchFile: ForgeBuildFile | null = input.patch ? { path: patchPath, bytes: input.patch } : null;
  const ownFiles = [...own.propFiles.flatMap((f) => [f.def, f.glb]), ...own.textureFiles, ...own.soundFiles, ...(own.soundList ? [own.soundList] : [])];
  const digestOf: number[] = [];
  for (const f of [...(patchFile ? [patchFile] : []), ...ownFiles]) digestOf.push(...await digestBytes(f.bytes, input.sha256));
  digestOf.push(...utf8(base.archive));
  const digest = await sha256Hex(new Uint8Array(digestOf), input.sha256);
  const id = buildPackId(name, digest);
  const version = BUILD_PACK_VERSION;
  const rows = ([
    ...(patchFile ? [{ path: patchFile.path, sha256: await sha256Hex(patchFile.bytes, input.sha256), size: patchFile.bytes.length, role: 'data', provenance: { kind: 'original' } }] : []),
    ...await ownRows(own, input.sha256),
  ] as PackFileEntry[]).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  // The patch changes what players stand on and bump into: a gameplay value, as a prop's collision is.
  const gameplay = [...(patchFile ? [patchFile.path] : []), ...own.propFiles.map((f) => f.def.path)].sort();
  const cosmetic = [...own.propFiles.map((f) => f.glb.path), ...own.textureFiles.map((f) => f.path), ...own.soundFiles.map((f) => f.path), ...(own.soundList ? [own.soundList.path] : [])].sort();
  const manifest = {
    format: PACK_FORMAT, formatVersion: PACK_FORMAT_VERSION, id, version, name,
    description: `A Forge map on ${base.archive}: its geometry edits and the maker's own assets, laid over each player's own disc.`.slice(0, 400),
    target: PACK_TARGET_US, contract: MAP_PACK_CONTRACT, kinds: ['content'], sides: 'both', dependencies: [],
    files: rows, intents: [...(gameplay.length ? [{ kind: 'gameplay-value', files: gameplay }] : []), ...(cosmetic.length ? [{ kind: 'cosmetic', files: cosmetic }] : [])],
  };
  const packFiles: ForgeBuildFile[] = [{ path: PACK_MANIFEST_FILE, bytes: utf8(canonicalJson(manifest)) }, ...(patchFile ? [patchFile] : []), ...ownFiles];
  // Nothing of the maker's to ship: no pack, the bundle is the layout alone (a pack holds at least one member).
  let ref: PackRef | null = null;
  const packNotes: Diagnostic[] = [];
  if (packFiles.length > 1) {
    const context = { target: PACK_TARGET_US, contract: ENGINE_CONTRACT_VERSIONS, packs: [], handlers: behaviourCatalogue(), ...(input.sha256 ? { sha256: input.sha256 } : {}) };
    const pack = await validatePack(packFiles, context);
    if (!pack.ok) { out.push(finding(BUILD_CODES.invalid, 'The built pack does not validate.', { actual: pack.report.status }), ...pack.report.diagnostics); return refused(); }
    ref = { id: pack.ref.id, version: pack.ref.version, hash: pack.ref.hash };
    packNotes.push(...pack.report.diagnostics);
  }

  // The layout on its disc map: its geometry the patch (by its hash), the pack required; a project prop's piece names
  // the built pack, a project sound the map's own (its bank the pack's).
  const { geometry: _geometry, rules: _rules, ...rest } = layout as ForgeLayout & { geometry?: string };
  const pieces = rest.pieces.map((p) => {
    if (!p.content || !isProjectPackRef(p.content.pack) || !ref) return p;
    const content: ContentRef = { kind: 'pack', pack: { ...ref }, assetId: p.content.assetId };
    return { ...p, asset: contentAssetKey(content), content };
  });
  const ownSoundsOut = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(ownSoundsOut);
    if (v === null || typeof v !== 'object') return v;
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === 'from' && x === FORGE_PROJECT_SOURCE) continue;
      o[k] = k === 'source' && x === FORGE_PROJECT_SOURCE ? base.archive : ownSoundsOut(x);
    }
    return o;
  };
  const requires = [...(rest.requires ?? []).filter((r) => !isProjectPackRef(r)), ...(ref ? [ref] : [])];
  const moved = {
    ...(ownSoundsOut(rest) as typeof rest), pieces, requires,
    ...(patchFile ? { geometry: `geometry:${await sha256Hex(patchFile.bytes, input.sha256)}` } : {}),
  };
  let record: CreatorLayoutRecord;
  try { record = recordOfLayout(moved as ForgeLayout, name); } catch (e) {
    out.push(finding(BUILD_CODES.invalid, 'The layout does not move onto its built pack.', { field: 'layout', actual: e instanceof Error ? e.message.slice(0, 400) : String(e) }));
    return refused();
  }
  const files: ForgeBuildFile[] = [
    { path: FORGE_BUNDLE_FILE, bytes: utf8(canonicalJson({ schema: FORGE_BUNDLE_SCHEMA, version: FORGE_BUNDLE_VERSION, layout: record, packs: ref ? [{ ref, root: BUILD_PACK_ROOT }] : [] })) },
    ...(ref ? packFiles.map((f) => ({ path: `${BUILD_PACK_ROOT}${f.path}`, bytes: f.bytes })) : []),
  ];
  const bundle = await validateForgeBundle(files, { ...(input.sha256 ? { sha256: input.sha256 } : {}) });
  if (!bundle.ok) { out.push(finding(BUILD_CODES.invalid, 'The built bundle does not validate.'), ...bundle.diagnostics); return refused(); }
  out.push(...packNotes, ...bundle.diagnostics.filter((d) => d.severity !== 'error'));
  const slug = layoutSlug(name).slice(0, 64) || 'map';
  return { ok: true, files, zip: writeZip(files.map((f) => ({ name: f.path, data: f.bytes }))), name: `${slug}.zip`, pack: ref, record, diagnostics: out };
}

/** A member's SHA-256 as bytes, for the pack id's digest over the members. */
async function digestBytes(bytes: Uint8Array, sha256?: Sha256): Promise<Uint8Array> {
  const hex = await sha256Hex(bytes, sha256);
  return Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)));
}
