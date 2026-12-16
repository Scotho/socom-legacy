import { BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Points, PointsMaterial, Raycaster, Vector2, Vector3, type Camera, type Object3D, type Scene } from 'three';
import { axisLockForKey, LOCK_COLOURS, SNAP_LABELS, type AxisLock, type SnapKind } from './measureTool';
import type { PathFit } from './pathFill';
import { knotHandles, sampleSpline, type PathLine } from './pathSpline';
import { setHidden } from './domWrite';
import { scrubNumber } from './scrub';

/**
 * The Path tool (the Forge's owner (crispy, OT.R112), 2026-12-12: "lets say I want to create a whole fence around a
 * perimiter, how would I do that nicely, without copy/pasting seperate objects?"; "ok go ahead and build a path tool").
 * A browser adaptation (FG.R2): the game has no editor; what it lays are ordinary placements.
 *
 * Object mode's tool beside Select and Scatter. Click points around the ground (snapping as the Measure tool does, its
 * keys too: X / Y / Z held lock an axis, Shift the nearest one); Enter or a double-click ends the path, a click on its
 * first point closes it; Backspace takes the last point back, Esc drops it. The pieces chosen are laid, alternated, along
 * each run (`./pathFill`), in a folder of the path's own. A path clicked is selected: its points handles to drag,
 * A double-click on its line adds a point there, Alt+click on a point takes it away; its settings in the Tool panel. Each
 * change lays its pieces again. A piece edited by hand is put back (2026-12-13: "make it hard for the user to break the
 * path", `tampered`); Bake as Objects lets the path go, its pieces ordinary placements (`bake`).
 */

/** Three numbers, X / Y / Z in the path's own frame: X along the run, Y up, Z to the run's right. */
export type PathXyz = [number, number, number];

/** A path as the tool keeps it: its line, its folder, how it is filled. */
export interface PathRecord {
  name: string;
  /** Its pieces' folder in the Outliner. */
  folder: Object3D;
  points: Vector3[];
  closed: boolean;
  /** The pieces laid, 1 to `PATH_PIECES_MAX`, alternated slot by slot along the whole path (`pieceAt`). */
  assets: string[];
  fit: PathFit;
  /** A Count fit's number of pieces, evened out along the whole path (`countSlots`); kept with any fit. */
  count: number;
  /**
   * Spline: the line curves smoothly through its points (`./pathSpline`); Line: straight from point to point
   * (2026-12-12: "what I really want is 2 modes, spline and line mode").
   */
  mode: PathMode;
  /** Each point's out handle set by hand (its in handle mirrored), or null: its handles from its neighbours. */
  tangents: (Vector3 | null)[];
  tilt: boolean;
  /**
   * Follow slope (2026-12-13: "what should it be called?"): each piece tilted to the slope of what it stands on -- the
   * ground's under its footprint where it is snapped to the surface (not `tilt`, `groundNormal`), the line's where it
   * sits on the line (`tilt`). Off, upright on either.
   */
  slope: boolean;
  /** The gap between one piece and the next, game units (negative overlaps them; `fillRun`); with Random spacing, its least. */
  spacing: number;
  /**
   * Random spacing (the Forge's owner (crispy), 2026-12-16: "I don't want the spacing between items to be the same,
   * sometimes I want some random amount of spacing"): the most a gap is, game units, each gap drawn between `spacing`
   * and this from the seed (`SpacingDraw`); never below `spacing` -- the same, every gap alike.
   */
  spacingMax: number;
  /**
   * Its pieces placed as props (nodes) or as clutter (`Piece.clutter`: instances of their models, no node), where they
   * can be (`pieceAsClutter`) (2026-12-13: "spawn the object as either props or clutter").
   */
  placeAs: PathPlaceAs;
  /** The pieces alternated in their order, or picked at random (seeded: `pathRandom`). */
  order: PathOrder;
  /** The random variety's seed: the same seed, the same pieces. */
  seed: number;
  /**
   * Offset, Rotate and Scale are each a Min and a Max, the whole of it (the Forge's owner (crispy), 2026-12-16: "Remove the
   * offset/rotate/scale params. Instead we will use the min/max row"): each piece's drawn between the two from the seed,
   * Min = Max (locked) every piece alike. A path kept before had a fixed value with a range added (offset, rotate) or
   * multiplied (scale) on top: read back folded into the range (`pathVarietyOf`), so it lays as it did.
   * Offset: game units, X along the run, Y up from where it would stand, Z to the run's right (the line itself moved
   * by Min's Z, `offsetPoints`; the rest a nudge, `slotNudge`).
   */
  randomOffset: PathRangeXyz;
  /** Rotate: degrees about the path's X / Y / Z (`slotVariety`, `pieceTurn`). */
  randomRotate: PathRangeXyz;
  /** Scale: along the path's X (the side along the run; the slots measured at the middle of its range), Y up, Z the other side. */
  randomScale: PathRangeXyz;
  /** An open path's line shortened at [its start, its end], game units (`trimPoints`). */
  trim: [number, number];
  /**
   * Turn with path off (2026-12-13: "ok do 4 - 8"): every piece keeps one heading (the world's X, then Rotate) instead
   * of facing along its run -- trees, rocks, lamps along a road. A Stretch piece is then laid at its own length.
   */
  fixed: boolean;
  /** Max slope: on the ground (Snap to surface), no piece where it is steeper than this, degrees from flat; 90, none. */
  maxSlope: number;
  /** Gaps: [laid, left empty] slots, over again along the path (`slotSkipped`); empty 0, none. */
  gaps: [number, number];
  /** Rows: [how many lines, game units between them], centred on the path (`rowOffsets`). */
  rows: [number, number];
  /** Skip: [first, last] pieces of each row left out, the rest where they were laid (`slotAtEnds`). */
  skip: [number, number];
  /**
   * Spacing's lock (the Forge's owner (crispy), 2026-12-16: "add a toggle to lock the min/max to a single value.
   * Sometimes a user only wants one spacing. It should be on by default"; then "actually only have the lock for the
   * spacing"): on, the panel shows one value and writes it to `spacing` and `spacingMax` alike (no spread); off, a Min and
   * a Max. Kept unset in a save, on exactly where the two are the same.
   */
  spacingLock: boolean;
  /**
   * Offset's, Rotate's and Scale's locks (2026-12-16: "Add a lock on the min rows at the end. When on, the min/max rows
   * are locked to each other. like the spacing control"): on, Max follows Min -- one value, every piece alike. Kept unset
   * in a save, on exactly where the two are the same.
   */
  offsetLock: boolean;
  rotateLock: boolean;
  scaleLock: boolean;
}

/** A random range: [least X / Y / Z, most X / Y / Z], each axis drawn between its two (`PathRange`). */
export type PathRangeXyz = [PathXyz, PathXyz];

/** How a path's pieces follow each other: in their order, or at random. */
export type PathOrder = 'alternate' | 'random';
/** The variety and trim fields of a path, kept as the rest. */
type PathVariety = Pick<PathRecord, 'order' | 'seed' | 'randomOffset' | 'randomRotate' | 'randomScale' | 'trim' | 'fixed' | 'maxSlope' | 'gaps' | 'rows' | 'skip' | 'spacingLock' | 'offsetLock' | 'rotateLock' | 'scaleLock'>;
/** Gaps' most of either kind, Rows' most lines (`LayoutPath.gaps` and `rows`' bounds). */
export const PATH_GAPS_MAX = 1000;
export const PATH_ROWS_MAX = 20;
/**
 * A new Rows' gap between lines, game units: the editor's grid step four times over (`DEFAULT_GRID_STEP`). A browser
 * adaptation (FG.R2): the game has no path tool.
 */
export const PATH_ROW_SPACING = 100;
/** The largest random turn either way, degrees; the random scale's bounds; the largest seed. */
export const PATH_RANDOM_ROTATE_MAX = 180;
export const PATH_RANDOM_SCALE: readonly [number, number] = [0.05, 20];
export const PATH_SEED_MAX = 2147483647;

/** How the next path is filled (the panel with no path selected), kept in this browser. */
export type PathMode = 'spline' | 'line';
/** What a path's pieces are placed as (`PathRecord.placeAs`). */
export type PathPlaceAs = 'prop' | 'clutter';
/** A path's points as the spline reads them: each a corner in Line mode, none in Spline. */
export function pathCorners(mode: PathMode, n: number): boolean[] { return Array.from({ length: n }, () => mode === 'line'); }
export interface PathSettings extends PathVariety { assets: string[]; mode: PathMode; placeAs: PathPlaceAs; fit: PathFit; count: number; tilt: boolean; slope: boolean; spacing: number; spacingMax: number }
export const PATH_DEFAULTS: PathSettings = {
  // Repeat by default (2026-12-16: "can we make the repeat the default mode"): pieces at their own size, Spacing apart.
  assets: [], mode: 'spline', placeAs: 'prop', fit: 'repeat', count: 10, tilt: true, slope: true, spacing: 0, spacingMax: 0,
  order: 'alternate', seed: 1, randomOffset: [[0, 0, 0], [0, 0, 0]], randomRotate: [[0, 0, 0], [0, 0, 0]], randomScale: [[1, 1, 1], [1, 1, 1]], trim: [0, 0],
  fixed: false, maxSlope: 90, gaps: [1, 0], rows: [1, PATH_ROW_SPACING], skip: [0, 0],
  spacingLock: true, offsetLock: true, rotateLock: true, scaleLock: true,
};
/** The largest Rotate angle either way, degrees (`LayoutPath.rotate`'s bound). */
export const PATH_ROTATE_MAX = 360;
/** The most pieces a path alternates (`LayoutPath.assets`' bound). */
export const PATH_PIECES_MAX = 16;
/** A Count fit's most pieces (`LayoutPath.count`'s bound, `PATH_COUNT_MAX`). */
export const PATH_COUNT_MAX = 1000;
/** The largest spacing either way, game units (`LayoutPath.spacing`'s bound). */
export const PATH_SPACING_MAX = 100000;
/** A spacing as kept: a finite number within the bound, 0 for anything else. */
export const pathSpacingOf = (v: unknown): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(PATH_SPACING_MAX, Math.max(-PATH_SPACING_MAX, v)) : 0);
/** Random spacing's most as kept: a number within the bound and not below `min` (the Spacing); else `min` itself (no spread). */
export const pathSpacingMaxOf = (v: unknown, min: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, pathSpacingOf(v)) : min);
export const PATH_SETTINGS_KEY = 'forge.path.settings';
/** A path's default name: this and the next number (`nextPathNumber`). */
export const PATH_NAME = 'Path';
/** How near its first point, on screen (pixels), a click closes the path. A browser adaptation (FG.R2). */
export const PATH_CLOSE_PX = 10;
/**
 * A double-click while drawing, read by the tool itself (2026-12-13: "make both enter and double click finish the path"):
 * a second click within this long (ms) and this near the first (pixels) -- a pointer event's own click count is not
 * filled in by every browser. A browser adaptation (FG.R2).
 */
export const PATH_DOUBLE_MS = 400;
export const PATH_DOUBLE_PX = 6;
/** How near a path's line, on screen (pixels), a click picks it. */
export const PATH_PICK_PX = 6;

/** An angle as kept: a finite number within `PATH_ROTATE_MAX` either way, 0 for anything else. */
export const pathRotateOf = (v: unknown): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(PATH_ROTATE_MAX, Math.max(-PATH_ROTATE_MAX, v)) : 0);
/** Three numbers as kept (each within `most` either way, 0 where not a number); none at all where not three. */
const xyzOf = (v: readonly unknown[], most: number): PathXyz =>
  (v.length === 3 ? v.map((c) => (typeof c === 'number' && Number.isFinite(c) ? Math.min(most, Math.max(-most, c)) : 0)) as PathXyz : [0, 0, 0]);

/** Numbers as kept: `n` of them, each within [lo, hi] (a bad one `fallback`'s); `fallback` where not `n`. */
const numbersOf = <T extends number[]>(v: unknown, n: number, lo: number, hi: number, fallback: T): T =>
  (Array.isArray(v) && v.length === n
    ? v.map((c, k) => (typeof c === 'number' && Number.isFinite(c) ? Math.min(hi, Math.max(lo, c)) : fallback[k]!)) as T
    : [...fallback] as T);

/**
 * A random range as kept (`v`): [least X / Y / Z, most X / Y / Z] within [lo, hi], each axis's two put in order (`none`
 * for a bad number; none at all where not that shape). Kept before the min and max, one list: `either` (offset, rotate)
 * three ranges either way (R: -R to R), else (scale) one [least, most] for all three axes -- the same draws as then.
 */
function rangeOf(v: unknown, lo: number, hi: number, none: number, either: boolean): PathRangeXyz {
  const flat: PathXyz = [none, none, none];
  const pair = (a: PathXyz, b: PathXyz): PathRangeXyz =>
    [a.map((c, k) => Math.min(c, b[k]!)) as PathXyz, a.map((c, k) => Math.max(c, b[k]!)) as PathXyz];
  if (Array.isArray(v) && v.length === 2 && Array.isArray(v[0]) && Array.isArray(v[1])) {
    if (v[0].length !== 3 || v[1].length !== 3) return [[...flat], [...flat]];
    return pair(numbersOf(v[0], 3, lo, hi, [...flat] as PathXyz), numbersOf(v[1], 3, lo, hi, [...flat] as PathXyz));
  }
  if (either && Array.isArray(v) && v.length === 3) {
    const r = numbersOf(v, 3, 0, hi, [0, 0, 0] as PathXyz);
    return [r.map((c) => (c === 0 ? 0 : -c)) as PathXyz, r];   // no -0 kept
  }
  if (!either && Array.isArray(v) && v.length === 2) {
    const [a, b] = numbersOf(v, 2, lo, hi, [none, none] as [number, number]);
    return pair([a, a, a], [b, b, b]);
  }
  return [[...flat], [...flat]];
}

/** Gaps as kept: whole numbers, at least one laid, none to `PATH_GAPS_MAX` empty; [1, 0] where not two numbers. */
export function pathGapsOf(v: unknown): [number, number] {
  const [on, off] = numbersOf(v, 2, 0, PATH_GAPS_MAX, [1, 0] as [number, number]).map(Math.round) as [number, number];
  return [Math.max(1, on), off];
}
/** Skip as kept: two whole numbers, 0 to `PATH_GAPS_MAX`; [0, 0] where not two numbers. */
export function pathSkipOf(v: unknown): [number, number] {
  return numbersOf(v, 2, 0, PATH_GAPS_MAX, [0, 0] as [number, number]).map(Math.round) as [number, number];
}
/** Rows as kept: 1 to `PATH_ROWS_MAX` lines (whole), their gap within `PATH_SPACING_MAX` either way. */
export function pathRowsOf(v: unknown): [number, number] {
  const [n, gap] = numbersOf(v, 2, -PATH_SPACING_MAX, PATH_SPACING_MAX, [1, PATH_ROW_SPACING] as [number, number]);
  return [Math.min(PATH_ROWS_MAX, Math.max(1, Math.round(n))), gap];
}

/** The variety and trim fields as kept (`raw`, settings or a record): each checked, its default for the rest. */
export function pathVarietyOf(raw: Record<string, unknown>): PathVariety {
  const seed = raw['seed'];
  const spacing = pathSpacingOf(raw['spacing']);
  // A path kept with a fixed Offset, Rotate or Scale (before 2026-12-16): folded into its range -- added to both ends
  // (offset, rotate), or multiplying them (scale) -- as the pieces were laid; kept before X / Y / Z, the one turn its Y
  // and the side and height offsets.
  const offset: PathXyz = Array.isArray(raw['offset']) ? xyzOf(raw['offset'], PATH_SPACING_MAX) : [0, pathSpacingOf(raw['height']), pathSpacingOf(raw['side'])];
  const rotate: PathXyz = Array.isArray(raw['rotate']) ? xyzOf(raw['rotate'], PATH_ROTATE_MAX) : [0, pathRotateOf(raw['turn']), 0];
  const scale = numbersOf(raw['scale'], 3, PATH_RANDOM_SCALE[0], PATH_RANDOM_SCALE[1], [1, 1, 1] as PathXyz);
  const fold = (r: PathRangeXyz, by: PathXyz, times: boolean, lo: number, hi: number): PathRangeXyz =>
    r.map((end) => end.map((c, k) => Math.min(hi, Math.max(lo, times ? c * by[k]! : c + by[k]!)))) as PathRangeXyz;
  const randomOffset = fold(rangeOf(raw['randomOffset'], -PATH_SPACING_MAX, PATH_SPACING_MAX, 0, true), offset, false, -PATH_SPACING_MAX, PATH_SPACING_MAX);
  const randomRotate = fold(rangeOf(raw['randomRotate'], -PATH_ROTATE_MAX, PATH_ROTATE_MAX, 0, true), rotate, false, -PATH_ROTATE_MAX, PATH_ROTATE_MAX);
  const randomScale = fold(rangeOf(raw['randomScale'], PATH_RANDOM_SCALE[0], PATH_RANDOM_SCALE[1], 1, false), scale, true, PATH_RANDOM_SCALE[0], PATH_RANDOM_SCALE[1]);
  // Each lock as kept, else on exactly where its Min and Max are the same; locked, its Max its Min.
  const lockOf = (key: string, r: PathRangeXyz): boolean => {
    const on = typeof raw[key] === 'boolean' ? raw[key] === true : r[0].every((c, k) => c === r[1][k]);
    if (on) r[1] = [...r[0]];
    return on;
  };
  return {
    order: raw['order'] === 'random' ? 'random' : 'alternate',
    seed: typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= PATH_SEED_MAX ? seed : 1,
    randomOffset, randomRotate, randomScale,
    offsetLock: lockOf('offsetLock', randomOffset),
    rotateLock: lockOf('rotateLock', randomRotate),
    scaleLock: lockOf('scaleLock', randomScale),
    // Spacing's lock as kept, else on exactly where its Min and Max are the same (a save from before it: nothing laid moves).
    spacingLock: typeof raw['spacingLock'] === 'boolean' ? raw['spacingLock'] : pathSpacingMaxOf(raw['spacingMax'], spacing) === spacing,
    trim: numbersOf(raw['trim'], 2, 0, PATH_SPACING_MAX, [0, 0] as [number, number]),
    fixed: raw['fixed'] === true,
    maxSlope: typeof raw['maxSlope'] === 'number' && Number.isFinite(raw['maxSlope']) ? Math.min(90, Math.max(0, raw['maxSlope'])) : 90,
    gaps: pathGapsOf(raw['gaps']),
    rows: pathRowsOf(raw['rows']),
    skip: pathSkipOf(raw['skip']),
  };
}

/** A Count fit's number held to 1 to `PATH_COUNT_MAX`; not a whole number, the default. */
export function pathCountOf(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) ? Math.min(PATH_COUNT_MAX, Math.max(1, v)) : 10;
}

/** Kept settings read back (`text`): each field checked, the defaults for the rest. */
export function pathSettingsOf(text: string | null): PathSettings {
  let raw: Record<string, unknown> = {};
  try { const v = JSON.parse(text ?? '{}') as unknown; if (v && typeof v === 'object' && !Array.isArray(v)) raw = v as Record<string, unknown>; } catch { return { ...PATH_DEFAULTS }; }
  const word = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 160 ? v : null);
  return {
    // A list of pieces; kept before there were several, the one `asset` (its `post` let go: no posts now).
    assets: (Array.isArray(raw['assets']) ? raw['assets'] : [raw['asset']]).flatMap((a) => { const w = word(a); return w ? [w] : []; }).slice(0, PATH_PIECES_MAX),
    fit: raw['fit'] === 'stretch' || raw['fit'] === 'repeat' || raw['fit'] === 'spaced' || raw['fit'] === 'count' ? raw['fit'] : PATH_DEFAULTS.fit,
    count: pathCountOf(raw['count']),
    // A new path's mode (kept before the two modes: all corners, its Line).
    mode: raw['mode'] === 'line' || (raw['mode'] !== 'spline' && raw['corners'] === true) ? 'line' : 'spline',
    placeAs: raw['placeAs'] === 'clutter' ? 'clutter' : 'prop',
    // Snap to surface (2026-12-13: "off by default"): `tilt` unless a kept setting turned it off.
    tilt: raw['tilt'] !== false,
    // Follow slope: kept, else as it stood before it was a setting -- tilted on the line, upright on the ground.
    slope: typeof raw['slope'] === 'boolean' ? raw['slope'] : raw['tilt'] !== false,
    spacing: pathSpacingOf(raw['spacing']),
    // Locked (kept so, or unset with Min and Max the same), the one value.
    spacingMax: raw['spacingLock'] === true ? pathSpacingOf(raw['spacing']) : pathSpacingMaxOf(raw['spacingMax'], pathSpacingOf(raw['spacing'])),
    ...pathVarietyOf(raw),
  };
}

/**
 * The next path's settings (2026-12-13: "when creating a new path using the tool, always default all the values"): the
 * defaults (`PATH_DEFAULTS`), its pieces and its mode kept from `s` -- what is drawn with, not how it is laid.
 */
export function pathNextSettings(s: PathSettings): PathSettings {
  const { assets: _assets, mode: _mode, ...defaults } = PATH_DEFAULTS;
  return { ...(JSON.parse(JSON.stringify(defaults)) as Omit<PathSettings, 'assets' | 'mode'>), assets: [...s.assets], mode: s.mode };
}

/** A random range copied. */
const rangeCopy = (r: PathRangeXyz): PathRangeXyz => [[...r[0]], [...r[1]]];
/** The variety and trim fields copied (no list shared). */
const varietyCopy = (v: PathVariety): PathVariety => ({
  order: v.order, seed: v.seed, randomOffset: rangeCopy(v.randomOffset), randomRotate: rangeCopy(v.randomRotate), randomScale: rangeCopy(v.randomScale), trim: [...v.trim],
  fixed: v.fixed, maxSlope: v.maxSlope, gaps: [...v.gaps], rows: [...v.rows], skip: [...v.skip],
  spacingLock: v.spacingLock, offsetLock: v.offsetLock, rotateLock: v.rotateLock, scaleLock: v.scaleLock,
});

/** The next number after every "Path N" among `names` (1 with none). */
export function nextPathNumber(names: readonly string[]): number {
  let n = 0;
  for (const w of names) { const m = /^Path (\d+)$/.exec(w); if (m) n = Math.max(n, Number(m[1])); }
  return n + 1;
}

export interface PathToolDeps {
  doc: Document;
  /** The Transform rows' reset icon (SVG markup, the page's icon set), for a row's own Reset; none, "↺". */
  resetIcon?: string;
  viewport: HTMLElement;
  input: HTMLElement;
  scene: Scene;
  camera(): Camera;
  say(text: string, warn?: boolean): void;
  /** The tool usable now (Object mode, no match nor Play, edits allowed). */
  active(): boolean;
  /** Busy (a load, Play): no point placed. */
  held(): boolean;
  /**
   * Where a point placed from `last` lands under the pointer: the Measure tool's snapping and keys (`MeasureTool.snapPoint`).
   * `past`: a path's folder whose pieces are looked past, never snapped onto (2026-12-13: "when I move points in the path
   * tool, it moves up the camera perspective" -- a point dragged over its own pieces landed on them, they were laid
   * higher under it, and the next move climbed again).
   */
  snapPoint(e: PointerEvent | MouseEvent, last: Vector3 | null, held: AxisLock, shift: boolean, was: AxisLock, past?: Object3D | null): { at: Vector3; kind: SnapKind; lock: AxisLock } | null;
  /** A new folder of `name` in the Outliner (the path's pieces go in it). */
  newFolder(name: string): Object3D;
  /** The Outliner's folders' names now (a new path's number counts past theirs). */
  folderNames(): string[];
  /**
   * The path's pieces laid again: every placement in its folder replaced with the path's fill; how many placed. `live`:
   * mid-drag, laid again at each move -- its pieces only, the hull and the Outliner left for the last one.
   */
  fill(rec: PathRecord, live?: boolean): Promise<number>;
  /** The folder's placements as they stand, in words (a hand edit changes them); null where the folder is gone. */
  signature(folder: Object3D): string | null;
  /** The path's folder and its pieces taken out (Delete). */
  erase(rec: PathRecord): void;
  /**
   * The path's folder made an ordinary folder named `name`, its pieces in it as they stand (Bake as Objects, 2026-12-13:
   * "it should create a new folder called Baked Path #, and place the objects in there").
   */
  bakeInto(folder: Object3D, name: string): void;
  /** A change made: one undo step. */
  onEdit(words: string): void;
  /** Turned on or off. */
  onToggle?(on: boolean): void;
  /** The Tool panel: where its settings go. */
  panelHost(): HTMLElement;
  /** The asset browser's props opened at `anchor`, a pick handed to `take`. */
  browse?(anchor: HTMLElement, take: (asset: string) => void): void;
  /** A prop's picture (a URL), or null. */
  thumbnail?(asset: string): Promise<string | null>;
  /** The prop an asset browser tile's drag carries now, or null. */
  dragAsset?(): string | null;
  read(key: string): string | null;
  write(key: string, value: string): void;
}

interface Kept extends PathRecord {
  line: LineSegments;
  /** Its line sampled as last drawn (`sampleSpline`): what a click on it finds. */
  sampled: PathLine;
  /** Its folder's placements as the tool last laid them (`signature`): another, a hand edit (detached). */
  base: string | null;
}

/**
 * A point's drag (or, with `side`, one of its tangent handles'): the path as it was, where the pointer went down, and
 * whether it has moved yet (a press let go where it began is a click: the point picked, nothing changed).
 */
interface Drag { k: number; from: Vector3; was: Vector3[]; wasTangents: (Vector3 | null)[]; side?: 'in' | 'out'; down: Vector2; moved: boolean;
  /** The points moved with it (the selected ones, `k` among them); a plain click on one of several narrows to `k` alone. */
  group: number[]; narrow: boolean }
/** How far (pixels) a press moves before it is a drag. */
const PATH_DRAG_PX = 3;

const LINE_COLOUR = 0xe0b44c;
const PICKED_COLOUR = 0xffffff;

export class PathTool {
  readonly button: HTMLButtonElement;
  private on = false;
  private settings: PathSettings;
  private readonly kept: Kept[] = [];
  private picked: Kept | null = null;
  /** The selected path's picked point (a click on its handle): its tangent handles shown, its own panel row. */
  private knot: number | null = null;
  /**
   * The selected path's selected points (2026-12-13: "the same selection controls but on the path tools"): a click picks
   * one, Shift+click adds, Ctrl+click toggles, Ctrl+A takes all; a drag moves them together, Delete takes them. `knot`
   * (the last pressed) among them.
   */
  private readonly knots = new Set<number>();
  /** The last drawing click, when and where (pixels): the first of a double-click (`PATH_DOUBLE_MS`). */
  private lastDown: { t: number; x: number; y: number } | null = null;
  private readonly tangentHandles: HTMLElement[] = [];
  /** The path under way's points, and the point under the pointer. */
  private pts: Vector3[] = [];
  private hover: { at: Vector3; kind: SnapKind; lock: AxisLock } | null = null;
  private lastPointer: PointerEvent | MouseEvent | null = null;
  private lockNow: AxisLock = 'free';
  private autoLock: AxisLock = 'free';
  private shiftHeld = false;
  private drag: Drag | null = null;
  /** Paths whose pieces are being laid (not checked for a hand edit meanwhile). */
  private readonly filling = new Set<Kept>();
  /** The live lay under way mid-drag (one at a time), and whether the path moved again meanwhile (lay it once more). */
  private liveRun: Promise<void> | null = null;
  private livePending = false;
  /**
   * A panel number scrubbed or typed on the selected path, not yet let go of (2026-12-13: "update in realtime when I
   * change properties in the tool panel"): the path and its fill as they were, put back if it is let go unreleased.
   */
  private previewWas: { k: Kept; fill: Partial<PathRecord> } | null = null;
  private readonly group = new Group();
  private readonly material = new LineBasicMaterial({ color: LINE_COLOUR, depthTest: false, transparent: true });
  private readonly pickedMaterial = new LineBasicMaterial({ color: PICKED_COLOUR, depthTest: false, transparent: true });
  private readonly lockMaterials = new Map<number, LineBasicMaterial>();
  private readonly live = new LineSegments(new BufferGeometry(), this.material);
  private readonly dots = new Points(new BufferGeometry(), new PointsMaterial({ color: LINE_COLOUR, size: 6, sizeAttenuation: false, depthTest: false, transparent: true }));
  private readonly layer: HTMLDivElement;
  /**
   * The picked point's tangent lines on screen, under its handles (2026-12-16: "spline handles are not being drawn"):
   * drawn where the handles are, as they are (a line in the scene there never showed).
   */
  private readonly tangentSvg: SVGSVGElement;
  private readonly tangentStems: SVGLineElement[];
  private readonly marker: HTMLDivElement;
  private readonly handles: HTMLElement[] = [];
  private layerAt = '';
  /** The viewport's and the input's boxes as last read; dropped when either is resized (`ResizeObserver`), or the window. */
  private boxesNow: { input: DOMRect; view: DOMRect } | null = null;
  private panel: HTMLElement | null = null;
  private readonly listening = new AbortController();

  constructor(private readonly deps: PathToolDeps) {
    const { doc, viewport } = deps;
    this.settings = pathNextSettings(pathSettingsOf(deps.read(PATH_SETTINGS_KEY)));   // a session's first path from the defaults
    this.group.name = 'forge-path';
    this.group.renderOrder = 999;
    this.live.renderOrder = 999;
    this.dots.renderOrder = 999;
    this.group.add(this.live, this.dots);
    this.group.visible = false;
    deps.scene.add(this.group);
    this.layer = doc.createElement('div');
    this.layer.className = 'fx-measure-layer fx-path-layer';
    const SVG = 'http://www.w3.org/2000/svg';
    this.tangentSvg = doc.createElementNS(SVG, 'svg');
    this.tangentSvg.setAttribute('class', 'fx-path-tangent-lines');
    this.tangentSvg.setAttribute('aria-hidden', 'true');
    this.tangentStems = [0, 1].map(() => { const l = doc.createElementNS(SVG, 'line'); this.tangentSvg.append(l); return l; });
    this.layer.append(this.tangentSvg);
    this.marker = doc.createElement('div');
    this.marker.className = 'fx-measure-snap';
    this.marker.hidden = true;
    this.layer.append(this.marker);
    this.layer.hidden = true;
    viewport.append(this.layer);
    this.button = doc.createElement('button');
    this.button.type = 'button';
    this.button.className = 'fx-tool';
    this.button.textContent = 'Path';
    this.button.title = 'Path: click points to lay a fence, a wall or a row of anything along them (the piece chosen in the Tool panel). '
      + 'Enter or double-click ends it; click its first point to close it; X / Y / Z held lock an axis, Shift the nearest; '
      + 'click a path to edit it (drag its points, click one for its tangent handles, double-click its line to add one, Alt+click a point to take it away); Esc ends';
    this.button.setAttribute('aria-pressed', 'false');
    this.button.addEventListener('click', () => { this.setOn(!this.on); this.button.blur(); });
    const signal = this.listening.signal;
    // On the viewport, on the way down: the tool holds the viewport while on (`./viewportClaim`), which keeps the
    // pointer from everything past the viewport's own capture.
    viewport.addEventListener('pointerdown', (e) => this.onDown(e), { capture: true, signal });
    viewport.addEventListener('dblclick', (e) => { this.onDouble(e); }, { capture: true, signal });
    viewport.addEventListener('pointermove', (e) => this.onMove(e), { capture: true, signal });
    viewport.addEventListener('pointerleave', () => { this.hover = null; this.placeMarker(); this.drawLive(); }, { signal });
    const win = doc.defaultView ?? globalThis;
    win.addEventListener('keydown', (e) => this.onKey(e as KeyboardEvent), { capture: true, signal });
    win.addEventListener('keyup', (e) => this.onKeyUp(e as KeyboardEvent), { capture: true, signal });
    win.addEventListener('blur', () => { this.lockNow = 'free'; this.shiftHeld = false; }, { signal });
    // The boxes read once and kept (a read each frame, after the page's own DOM writes, forces the browser's layout every
    // frame: 2026-12-12, measured with Chrome's long-animation-frame entries); a resize drops them.
    win.addEventListener('resize', () => { this.boxesNow = null; }, { signal });
    const Observer = (win as typeof globalThis).ResizeObserver;
    if (Observer) {
      const seen = new Observer(() => { this.boxesNow = null; });
      seen.observe(viewport);
      seen.observe(deps.input);
      signal.addEventListener('abort', () => seen.disconnect());
    }
    // A drag's moves on the window on the way down, before anything under it (the camera's own handling of a held
    // button) can stop them: listened for on the way up, 20 of a two-second drag's moves arrived and its pieces trailed
    // the line (2026-12-12, counted in the page).
    win.addEventListener('pointermove', (e) => { if (this.drag) this.dragMove(e as PointerEvent); }, { capture: true, signal });
    win.addEventListener('pointerup', (e) => { if (this.drag) this.endDrag(e as PointerEvent); }, { capture: true, signal });
  }

  /** Its listeners taken off (the page's teardown). */
  dispose(): void { this.listening.abort(); this.layer.remove(); this.deps.scene.remove(this.group); }

  isOn(): boolean { return this.on; }

  /** On or off (its tab, Esc, another tool or mode): its lines, handles and panel with it. */
  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    if (!on) { this.cancel(); this.endDragQuietly(); this.endPreview(); this.picked = null; }
    this.group.visible = on;
    this.layer.hidden = !on;
    this.button.classList.toggle('is-on', on);
    this.button.setAttribute('aria-pressed', String(on));
    if (on) this.drawPanel(); else if (this.panel) this.panel.hidden = true;
    this.refresh();
    this.deps.onToggle?.(on);
    if (on) this.deps.say(this.settings.assets.length ? 'Path: click points along the ground; Enter or double-click ends it, its first point closes it' : 'Path: choose a piece in the Tool panel, then click points along the ground');
  }

  /* ---------- the paths kept ---------- */

  /** The paths as they stand (the layout's `paths`). */
  records(): PathRecord[] {
    return this.kept.map((k) => this.recordOf(k));
  }

  /** The layout's paths (`folder` resolved to the Outliner's): each one's pieces as they are now its base. */
  load(recs: readonly PathRecord[]): void {
    const was = this.picked ? this.kept.indexOf(this.picked) : -1;
    this.endDragQuietly();
    this.cancel();
    for (const k of this.kept.splice(0)) this.dropLine(k);
    this.picked = null;
    for (const r of recs) {
      const k = this.keep(r);
      k.base = this.deps.signature(k.folder);
    }
    if (was >= 0 && this.kept[was]) this.picked = this.kept[was]!;
    this.refresh();
  }

  /** Every path let go (a new map). */
  reset(): void { this.load([]); }

  count(): number { return this.kept.length; }

  /** The next path's settings, a copy (what the Tool panel shows with no path selected; an agent's `path.draw` starts from them). */
  nextSettings(): PathSettings { return JSON.parse(JSON.stringify(this.settings)) as PathSettings; }

  /** The selected path's place, or null. */
  selected(): number | null {
    const i = this.picked ? this.kept.indexOf(this.picked) : -1;
    return i < 0 ? null : i;
  }

  /** The `i`th path selected (null: none). */
  select(i: number | null): void {
    const k = i === null ? null : this.kept[i] ?? null;
    if (k === this.picked) return;
    this.endDragQuietly();
    this.endPreview();
    this.picked = k;
    this.knot = null;
    this.knots.clear();
    this.refresh();
    if (this.on) this.drawPanel();
  }

  /** Whether `folder` is a path's (its pieces laid by the tool). */
  hasFolder(folder: Object3D): boolean { return this.kept.some((k) => k.folder === folder); }

  /**
   * The path whose folder is `folder` opened for editing (2026-12-13: "in the inspector for the path folder, add a edit
   * path"; its double-click stays the folder's rename): the tool on, that path selected, its points to drag. False when
   * no path has that folder.
   */
  editFolder(folder: Object3D): boolean {
    const i = this.kept.findIndex((k) => k.folder === folder);
    if (i < 0) return false;
    this.setOn(true);
    this.select(i);
    this.deps.say(`Path: editing ${this.kept[i]!.name} -- drag its points, double-click its line to add one, Alt+click one to remove it; Esc lets go`);
    return true;
  }

  /**
   * The paths a hand edit has changed (their folder's placements not as the tool laid them), by name: never let go by it
   * (2026-12-13: "it must go through the button") -- the editor puts the edit back (`page` `edit`). Bake as Objects is
   * how a path's pieces become ordinary objects (`bake`). A path being laid, or whose folder is gone, is not named.
   */
  tampered(): string[] {
    return this.kept.filter((k) => {
      if (this.filling.has(k)) return false;
      const now = this.deps.signature(k.folder);
      return now !== null && now !== k.base;
    }).map((k) => k.name);
  }

  /** The paths whose folder is gone (deleted with its pieces) dropped with it; their names. A path being laid is left. */
  dropGone(): string[] {
    const gone: string[] = [];
    for (const k of [...this.kept]) {
      if (this.filling.has(k) || this.deps.signature(k.folder) !== null) continue;
      this.kept.splice(this.kept.indexOf(k), 1);
      if (this.picked === k) { this.picked = null; this.endDragQuietly(); }
      this.dropLine(k);
      gone.push(k.name);
    }
    if (gone.length) { this.refresh(); if (this.on) this.drawPanel(); }
    return gone;
  }

  /** The name of the path whose folder is `folder`, or null. */
  pathOfFolder(folder: Object3D): string | null { return this.kept.find((k) => k.folder === folder)?.name ?? null; }

  /**
   * Bake as Objects (2026-12-13: "once this button is pressed the path/spline is no longer preserved"): the `i`th path
   * let go, its pieces left as ordinary objects to edit by hand in a folder "Baked Path N" (`bakeInto`); one edit. The only way a path is let go
   * but deleting it.
   */
  bake(i: number): boolean {
    const k = this.kept[i];
    if (!k) return false;
    this.endPreview();
    this.kept.splice(i, 1);
    if (this.picked === k) { this.picked = null; this.knot = null; this.knots.clear(); this.endDragQuietly(); }
    this.dropLine(k);
    // Its pieces in a folder of their own, "Baked Path N": the path's folder no more.
    const baked = `Baked ${k.name}`;
    this.deps.bakeInto(k.folder, baked);
    this.refresh();
    if (this.on) this.drawPanel();
    this.deps.onEdit(`Bake ${k.name} as objects`);
    this.deps.say(`${k.name} baked: its pieces are ordinary objects in ${baked} now`);
    return true;
  }

  /** Bake as Objects by the path's folder (the Inspector's); false where no path has it. */
  bakeFolder(folder: Object3D): boolean {
    const i = this.kept.findIndex((k) => k.folder === folder);
    return i >= 0 && this.bake(i);
  }

  /** The `i`th path's points set (an agent's, the Inspector's): its pieces laid again, one edit. */
  async setPoints(i: number, points: readonly (readonly number[])[], closed?: boolean): Promise<boolean> {
    const k = this.kept[i];
    if (!k || points.length < 2 || points.some((p) => p.length !== 3 || !p.every(Number.isFinite))) return false;
    k.points = points.map((p) => new Vector3(p[0], p[1], p[2]));
    // New points: no handle set by hand.
    k.tangents = k.points.map(() => null);
    if (this.picked === k) { this.knot = null; this.knots.clear(); }
    if (closed !== undefined) k.closed = closed;
    await this.relay(k, 'Edit path');
    return true;
  }

  /** The `i`th path's fill changed: its pieces laid again, one edit. */
  async setFill(i: number, change: Partial<Pick<PathRecord, 'assets' | 'placeAs' | 'fit' | 'count' | 'tilt' | 'slope' | 'spacing' | 'spacingMax' | keyof PathVariety>>): Promise<boolean> {
    const k = this.kept[i];
    if (!k) return false;
    if (this.previewWas?.k === k) this.previewWas = null;     // the preview's value let go of: kept, one edit
    Object.assign(k, change);
    await this.relay(k, 'Edit path');
    if (this.on) this.drawPanel();
    return true;
  }

  /**
   * The `i`th path changed at once (an agent's `path.set`, `./agent/paths`): its points (no handle set by hand on new
   * ones), Closed, its mode and any fill setting, its pieces laid again -- one edit, as one of the panel's changes is.
   * Closed needs three points (the panel's Closed row).
   */
  async change(i: number, c: Partial<Pick<PathRecord, 'points' | 'closed' | 'mode' | 'assets' | 'placeAs' | 'fit' | 'count' | 'tilt' | 'slope' | 'spacing' | 'spacingMax' | keyof PathVariety>>): Promise<boolean> {
    const k = this.kept[i];
    if (!k) return false;
    if (this.previewWas?.k === k) this.previewWas = null;
    const { points, ...rest } = c;
    if (points) {
      k.points = points.map((p) => p.clone());
      k.tangents = k.points.map(() => null);
      if (this.picked === k) { this.knot = null; this.knots.clear(); }
    }
    Object.assign(k, rest);
    if (k.closed && k.points.length < 3) k.closed = false;
    await this.relay(k, 'Edit path');
    if (this.on) this.drawPanel();
    return true;
  }

  /** The `i`th path reversed (the panel's Reverse; an agent's `path.reverse`): one edit. */
  async reverseAt(i: number): Promise<boolean> {
    const k = this.kept[i];
    if (!k) return false;
    await this.reverse(k);
    return true;
  }

  /** Reverse: `k`'s points the other way round, each set tangent with its point, turned about (`sampleSpline`'s handles). */
  private async reverse(k: Kept): Promise<void> {
    this.endPreview();
    k.points.reverse();
    k.tangents = k.tangents.reverse().map((t) => t?.clone().negate() ?? null);
    this.knot = null;
    this.knots.clear();
    this.placeHandles();
    await this.relay(k, 'Reverse path');
    if (this.on) this.drawPanel();
  }

  /** Every fill setting back to its default (`PATH_DEFAULTS`), the pieces kept: the selected path's, else the next path's. */
  private async resetFill(): Promise<void> {
    const { assets: _assets, ...defaults } = PATH_DEFAULTS;
    const fresh = (): Omit<PathSettings, 'assets'> => JSON.parse(JSON.stringify(defaults)) as Omit<PathSettings, 'assets'>;   // its own arrays
    const k = this.picked;
    if (!k) {
      this.settings = { ...fresh(), assets: [...this.settings.assets] };
      this.deps.write(PATH_SETTINGS_KEY, JSON.stringify(this.settings));
      this.drawPanel();
      return;
    }
    this.endPreview();
    Object.assign(k, fresh());
    this.placeHandles();
    await this.relay(k, 'Reset path settings');
    if (this.on) this.drawPanel();
  }

  /** A new path along `points` laid with the settings as they stand (`over` some of them); its place, or null with no piece. */
  async add(points: readonly Vector3[], closed: boolean, over: Partial<PathSettings> = {}): Promise<number | null> {
    const s = { ...this.settings, ...over };
    if (!s.assets.length || points.length < 2) return null;
    const name = `${PATH_NAME} ${nextPathNumber([...this.deps.folderNames(), ...this.kept.map((k) => k.name)])}`;
    const k = this.keep({ name, folder: this.deps.newFolder(name), points: points.map((p) => p.clone()), closed, mode: s.mode, placeAs: s.placeAs, tangents: points.map(() => null), assets: [...s.assets], fit: s.fit, count: s.count, tilt: s.tilt, slope: s.slope, spacing: s.spacing, spacingMax: s.spacingMax, ...varietyCopy(s) });
    this.picked = k;
    // What was set for this path is its own: the next starts from the defaults (`pathNextSettings`).
    this.settings = pathNextSettings(this.settings);
    this.deps.write(PATH_SETTINGS_KEY, JSON.stringify(this.settings));
    await this.relay(k, 'Draw path');
    if (this.on) this.drawPanel();
    return this.kept.indexOf(k);
  }

  /** The `i`th path deleted, its folder and pieces with it; one edit. */
  remove(i: number): boolean {
    const k = this.kept[i];
    if (!k) return false;
    this.kept.splice(i, 1);
    if (this.picked === k) { this.picked = null; this.endDragQuietly(); }
    this.dropLine(k);
    this.deps.erase(k);
    this.refresh();
    if (this.on) this.drawPanel();
    this.deps.onEdit(`Delete ${k.name}`);
    return true;
  }

  private recordOf(k: Kept): PathRecord {
    return { name: k.name, folder: k.folder, points: k.points.map((p) => p.clone()), closed: k.closed, mode: k.mode, placeAs: k.placeAs, tangents: k.tangents.map((h) => h?.clone() ?? null), assets: [...k.assets], fit: k.fit, count: k.count, tilt: k.tilt, slope: k.slope, spacing: k.spacing, spacingMax: k.spacingMax, ...varietyCopy(k) };
  }

  private keep(r: PathRecord): Kept {
    const line = new LineSegments(new BufferGeometry(), this.material);
    line.renderOrder = 999;
    this.group.add(line);
    const n = r.points.length;
    const k: Kept = {
      ...r, points: r.points.map((p) => p.clone()), line, base: null, sampled: { pts: [], breaks: [], seg: [] },
      // One of each per point (a record short of them: smooth, no handle set).
      mode: r.mode === 'line' ? 'line' : 'spline',
      placeAs: r.placeAs === 'clutter' ? 'clutter' : 'prop',
      tangents: Array.from({ length: n }, (_, i) => r.tangents?.[i]?.clone() ?? null),
    };
    this.kept.push(k);
    this.drawLine(k);
    return k;
  }

  private dropLine(k: Kept): void {
    this.group.remove(k.line);
    k.line.geometry.dispose();
  }

  /** Its pieces laid again (`fill`), their base taken, then one edit. */
  private async relay(k: Kept, words: string): Promise<void> {
    this.livePending = false;
    if (this.liveRun) await this.liveRun;                      // never two lays of one folder at once
    this.drawLine(k);
    this.placeHandles();
    this.filling.add(k);
    try { await this.deps.fill(this.recordOf(k)); } finally { this.filling.delete(k); }
    if (!this.kept.includes(k)) return;                        // let go meanwhile
    k.base = this.deps.signature(k.folder);
    this.deps.onEdit(words);
  }

  /* ---------- drawing ---------- */

  private segmentsOf(points: readonly Vector3[], closed: boolean): number[] {
    const out: number[] = [];
    for (let i = 0; i + 1 < points.length; i++) out.push(...points[i]!.toArray(), ...points[i + 1]!.toArray());
    if (closed && points.length > 2) out.push(...points[points.length - 1]!.toArray(), ...points[0]!.toArray());
    return out;
  }

  private drawLine(k: Kept): void {
    k.sampled = sampleSpline(k.points, k.closed, pathCorners(k.mode, k.points.length), k.tangents);
    k.line.geometry.setAttribute('position', new Float32BufferAttribute(this.segmentsOf(k.sampled.pts, k.closed), 3));
    k.line.geometry.computeBoundingSphere();
    k.line.material = k === this.picked ? this.pickedMaterial : this.material;
  }

  /** The path under way, to the pointer's point, in its lock's colour. */
  private drawLive(): void {
    const shown = this.hover && this.pts.length ? [...this.pts, this.hover.at] : [...this.pts];
    // As it will be laid: in the next path's mode.
    const line = sampleSpline(shown, false, pathCorners(this.settings.mode, shown.length), shown.map(() => null)).pts;
    this.live.geometry.setAttribute('position', new Float32BufferAttribute(this.segmentsOf(line, false), 3));
    this.live.geometry.computeBoundingSphere();
    this.dots.geometry.setAttribute('position', new Float32BufferAttribute(this.pts.flatMap((p) => p.toArray()), 3));
    this.dots.geometry.computeBoundingSphere();
    const c = this.hover ? LOCK_COLOURS[this.hover.lock] : undefined;
    let m = this.material;
    if (c !== undefined) { m = this.lockMaterials.get(c) ?? new LineBasicMaterial({ color: c, depthTest: false, transparent: true }); this.lockMaterials.set(c, m); }
    this.live.material = m;
  }

  private refresh(): void {
    for (const k of this.kept) this.drawLine(k);
    this.drawLive();
    this.placeHandles();
    this.placeMarker();
  }

  /** Once a frame: the handles and the snap mark where this frame draws the lines. */
  frame(): void {
    if (!this.on) return;
    // Nothing of its own on screen (no path picked, none under way, no snap mark): no box read, no write.
    if (!this.picked && !this.pts.length && !this.hover && !this.drag && !this.handles.length) {
      setHidden(this.marker, true);
      return;
    }
    this.deps.camera().updateMatrixWorld();
    this.placeHandles();
    this.placeMarker();
  }

  private boxes(): { input: DOMRect; view: DOMRect } {
    if (this.boxesNow) return this.boxesNow;
    const b = { input: this.deps.input.getBoundingClientRect(), view: this.deps.viewport.getBoundingClientRect() };
    this.boxesNow = b;
    const at = `${b.input.left - b.view.left},${b.input.top - b.view.top},${b.input.width},${b.input.height}`;
    if (at !== this.layerAt) {
      this.layerAt = at;
      Object.assign(this.layer.style, { left: `${b.input.left - b.view.left}px`, top: `${b.input.top - b.view.top}px`, width: `${b.input.width}px`, height: `${b.input.height}px` });
    }
    return b;
  }

  private toScreen(p: Vector3, r: DOMRect): Vector2 {
    const v = p.clone().project(this.deps.camera());
    return new Vector2((v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height);
  }

  private inFront(p: Vector3): boolean { const z = p.clone().project(this.deps.camera()).z; return z >= -1 && z <= 1; }

  private placeMarker(boxes?: { input: DOMRect; view: DOMRect }): void {
    const h = this.hover;
    setHidden(this.marker, !this.on || !h || !this.inFront(h.at));
    if (!h || this.marker.hidden) return;
    const s = this.toScreen(h.at, (boxes ?? this.boxes()).input);
    placeAt(this.marker, s);
    const cls = `fx-measure-snap is-${h.kind}`;
    if (this.marker.className !== cls) { this.marker.className = cls; this.marker.title = SNAP_LABELS[h.kind]; }
  }

  private placeHandles(boxes = this.boxes()): void {
    const k = this.on ? this.picked : null;
    const n = k ? k.points.length : 0;
    while (this.handles.length > n) this.handles.pop()!.remove();
    while (this.handles.length < n) {
      const h = this.deps.doc.createElement('div');
      h.className = 'fx-measure-handle';
      const index = this.handles.length;
      h.addEventListener('pointerdown', (e) => this.startDrag(e, index));
      this.layer.append(h);
      this.handles.push(h);
    }
    // No tooltip on a path's dots (2026-12-16: "don't show tooltips when hovering over path dots"): the Tool's own words
    // (the status bar's, `say`) tell what a point takes.
    this.handles.forEach((h, i) => {
      const p = k!.points[i]!;
      setHidden(h, !this.inFront(p));
      h.classList.toggle('is-dragging', this.drag?.k === i && !this.drag.side);
      h.classList.toggle('is-picked', this.knots.has(i));
      if (h.hidden) return;
      placeAt(h, this.toScreen(p, boxes.input));
    });
    this.placeTangents(boxes);
  }

  /** The picked point's two tangent handles (a smooth point's; none where a side has no neighbour) and their lines. */
  private placeTangents(boxes = this.boxes()): void {
    const k = this.on ? this.picked : null;
    const i = this.knot;
    const shown = !!k && i !== null && !!k.points[i] && k.mode === 'spline';
    const ends: { side: 'in' | 'out'; at: Vector3 }[] = [];
    if (shown) {
      const h = knotHandles(k.points, k.closed, pathCorners(k.mode, k.points.length), k.tangents);
      const p = k.points[i]!;
      for (const side of ['in', 'out'] as const) {
        const off = h[side][i]!;
        if (off.lengthSq() > 1e-18) ends.push({ side, at: p.clone().add(off) });
      }
    }
    // The stems: from the point to each handle shown, on screen as the handles are.
    const p = shown ? k.points[i]! : null;
    const from = p && this.inFront(p) ? this.toScreen(p, boxes.input) : null;
    this.tangentStems.forEach((l, n) => {
      const side = n === 0 ? 'in' : 'out';
      const end = ends.find((e) => e.side === side);
      const on = !!from && !!end && this.inFront(end.at);
      l.style.display = on ? '' : 'none';
      if (!on) return;
      const to = this.toScreen(end.at, boxes.input);
      l.setAttribute('x1', String(from.x)); l.setAttribute('y1', String(from.y));
      l.setAttribute('x2', String(to.x)); l.setAttribute('y2', String(to.y));
    });
    while (this.tangentHandles.length < 2) {
      const side = this.tangentHandles.length === 0 ? 'in' : 'out';
      const h = this.deps.doc.createElement('div');
      h.className = 'fx-path-tangent';
      h.dataset['side'] = side;
      h.setAttribute('aria-label', 'Tangent handle: drag to shape the curve through this point');
      h.addEventListener('pointerdown', (e) => this.startTangentDrag(e, side));
      this.layer.append(h);
      this.tangentHandles.push(h);
    }
    for (const h of this.tangentHandles) {
      const end = ends.find((e) => e.side === h.dataset['side']);
      setHidden(h, !end || !this.inFront(end.at));
      h.classList.toggle('is-dragging', !!this.drag && this.drag.side === h.dataset['side']);
      if (h.hidden || !end) continue;
      placeAt(h, this.toScreen(end.at, boxes.input));
    }
  }

  /* ---------- the pointer ---------- */

  private mine(e: Event): boolean {
    const t = e.target as Node | null;
    return !!t && (t === this.deps.input || this.deps.input.contains(t));
  }

  private pixels(e: PointerEvent | MouseEvent): Vector2 {
    const r = this.deps.input.getBoundingClientRect();
    return new Vector2(e.clientX - r.left, e.clientY - r.top);
  }

  private usable(): boolean { return this.on && this.deps.active(); }

  private pointAt(e: PointerEvent | MouseEvent, last: Vector3 | null): { at: Vector3; kind: SnapKind; lock: AxisLock } | null {
    // A point of a laid path dragged: its own pieces looked past (`PathToolDeps.snapPoint`).
    const got = this.deps.snapPoint(e, last, this.lockNow, this.shiftHeld, this.autoLock, this.drag ? this.picked?.folder ?? null : null);
    this.autoLock = this.lockNow === 'free' && got ? got.lock : 'free';
    return got;
  }

  private onMove(e: PointerEvent): void {
    if (!this.usable() || this.drag) return;
    if (!this.mine(e)) { this.hover = null; this.placeMarker(); this.drawLive(); return; }
    this.lastPointer = e;
    this.shiftHeld = e.shiftKey;
    this.hover = e.buttons & ~1 ? null : this.pointAt(e, this.pts[this.pts.length - 1] ?? null);
    this.placeMarker();
    this.drawLive();
  }

  /** The kept path whose line passes within `PATH_PICK_PX` of `px` on screen, and the run and point on it nearest; or null. */
  private lineAt(px: Vector2, only?: Kept): { k: Kept; run: number; at: Vector3 } | null {
    const r = this.deps.input.getBoundingClientRect();
    let best: { k: Kept; a: Vector3; b: Vector3; run: number } | null = null, bestD = PATH_PICK_PX;
    for (const k of only ? [only] : this.kept) {
      // Its line as drawn (the curve's samples), each piece of it on the run (point to point) it belongs to.
      const { pts, seg } = k.sampled;
      const n = pts.length, pieces = k.closed && k.points.length > 2 ? n : n - 1;
      for (let i = 0; i < pieces; i++) {
        const a = pts[i]!, b = pts[(i + 1) % n]!;
        if (!this.inFront(a) || !this.inFront(b)) continue;
        const sa = this.toScreen(a, r), sb = this.toScreen(b, r);
        const ab = sb.clone().sub(sa);
        const t = ab.lengthSq() > 0 ? Math.min(1, Math.max(0, px.clone().sub(sa).dot(ab) / ab.lengthSq())) : 0;
        const d = sa.clone().addScaledVector(ab, t).distanceTo(px);
        if (d <= bestD) { bestD = d; best = { k, a, b, run: seg[i] ?? 0 }; }
      }
    }
    if (!best) return null;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((px.x / r.width) * 2 - 1, 1 - (px.y / r.height) * 2), this.deps.camera());
    const at = new Vector3();
    ray.ray.distanceSqToSegment(best.a, best.b, undefined, at);
    return { k: best.k, run: best.run, at };
  }

  /**
   * A double-click on the selected path's line (2026-12-16: "make double clicking on a spline path, add a new point.
   * basically it should replace the alt+click"): a smooth point there, with no handle of its own; the picked point keeps
   * its place among them. One edit; true where it was.
   */
  private onDouble(e: MouseEvent): boolean {
    if (!this.usable() || !this.mine(e) || e.button !== 0 || e.altKey || this.deps.held()) return false;
    const hit = this.picked && !this.pts.length ? this.lineAt(this.pixels(e), this.picked) : null;
    if (!hit) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    hit.k.points.splice(hit.run + 1, 0, hit.at);
    hit.k.tangents.splice(hit.run + 1, 0, null);
    if (this.knot !== null && this.knot > hit.run) this.knot++;
    this.shiftKnots(hit.run + 1, 1);
    void this.relay(hit.k, 'Add path point');
    return true;
  }

  private onDown(e: PointerEvent): void {
    if (!this.usable() || !this.mine(e) || e.button !== 0) return;
    // Alt with the left button off a path's line is the camera's orbit.
    const px = this.pixels(e);
    if (e.altKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (this.deps.held()) return;
    this.shiftHeld = e.shiftKey;
    if (!this.pts.length) {
      // A path's line clicked: that path selected; anywhere else with one selected, let go.
      const hit = this.lineAt(px);
      if (hit) { this.select(this.kept.indexOf(hit.k)); return; }
      if (this.picked) { this.select(null); return; }
      if (!this.settings.assets.length) { this.deps.say('Path: choose a piece in the Tool panel first', true); return; }
    }
    // A double-click ends the path (its first click placed the point): the browser's count, or two quick clicks on one
    // spot (`PATH_DOUBLE_MS`, `PATH_DOUBLE_PX`).
    const now = performance.now();
    const was = this.lastDown;
    const twice = e.detail >= 2 || (!!was && now - was.t <= PATH_DOUBLE_MS && Math.hypot(px.x - was.x, px.y - was.y) <= PATH_DOUBLE_PX);
    this.lastDown = twice ? null : { t: now, x: px.x, y: px.y };
    if (twice && this.pts.length >= 2) { this.lastDown = null; this.finish(false); return; }
    // Its first point clicked again: closed.
    const r = this.deps.input.getBoundingClientRect();
    const first = this.pts[0];
    if (first && this.pts.length >= 3 && this.inFront(first) && this.toScreen(first, r).distanceTo(px) <= PATH_CLOSE_PX) { this.finish(true); return; }
    const p = this.pointAt(e, this.pts[this.pts.length - 1] ?? null)?.at;
    if (!p) return;
    const last = this.pts[this.pts.length - 1];
    if (last && last.distanceTo(p) < 1e-6) return;
    this.pts.push(p.clone());
    this.drawLive();
  }

  /** The path under way kept (two points at least) and laid; else let go. */
  private finish(closed: boolean): void {
    const pts = this.pts;
    this.cancel();
    if (pts.length >= 2) void this.add(pts, closed);
  }

  private cancel(): void {
    this.pts = [];
    this.hover = null;
    this.drawLive();
    this.placeMarker();
  }

  /* ---------- a selected path's handles ---------- */

  /** Selected points' places moved by `by` from `from` on (a point added or taken before them). */
  private shiftKnots(from: number, by: number): void {
    const moved = [...this.knots].map((j) => (j >= from ? j + by : j));
    this.knots.clear();
    for (const j of moved) this.knots.add(j);
  }

  /** The selected points taken from `k` (Delete), two kept at least; one edit. */
  private removeKnots(k: Kept): void {
    const gone = new Set(this.knots);
    if (k.points.length - gone.size < 2) {
      this.deps.say(`Path: a path keeps two points at least -- ${k.points.length - 2 > 0 ? `take ${k.points.length - 2} at most` : 'delete the path instead (select none, then Delete)'}`, true);
      return;
    }
    k.points = k.points.filter((_, i) => !gone.has(i));
    k.tangents = k.tangents.filter((_, i) => !gone.has(i));
    if (k.closed && k.points.length < 3) k.closed = false;
    this.knots.clear();
    this.knot = null;
    void this.relay(k, gone.size > 1 ? 'Remove path points' : 'Remove path point');
    if (this.on) this.drawPanel();
  }

  private startDrag(e: PointerEvent, i: number): void {
    const k = this.picked;
    if (e.button !== 0 || !k || !k.points[i] || this.deps.held() || !this.deps.active()) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.altKey) {
      if (k.points.length > 2) {
        k.points.splice(i, 1);
        k.tangents.splice(i, 1);
        if (this.knot === i) this.knot = null; else if (this.knot !== null && this.knot > i) this.knot--;
        this.knots.delete(i);
        this.shiftKnots(i + 1, -1);
        void this.relay(k, 'Remove path point');
        if (this.on) this.drawPanel();
      }
      return;
    }
    // Pressed, as an object is picked: Ctrl toggles this point (taken out, no drag), Shift adds it, a plain press picks it
    // alone -- unless it is one of several, which a drag moves together (a click without moving then narrows to it).
    const was = this.knot;
    let narrow = false;
    if (e.ctrlKey || e.metaKey) {
      if (this.knots.has(i)) {
        this.knots.delete(i);
        if (this.knot === i) this.knot = this.knots.size ? [...this.knots].at(-1)! : null;
        this.placeHandles();
        if (this.on) this.drawPanel();
        return;
      }
      this.knots.add(i);
    } else if (e.shiftKey) this.knots.add(i);
    else if (this.knots.has(i) && this.knots.size > 1) narrow = true;
    else { this.knots.clear(); this.knots.add(i); }
    this.knot = i;
    this.drag = { k: i, from: k.points[i]!.clone(), was: k.points.map((p) => p.clone()), wasTangents: k.tangents.map((h) => h?.clone() ?? null),
      down: new Vector2(e.clientX, e.clientY), moved: false, group: [...this.knots].sort((a, b) => a - b), narrow };
    this.placeHandles();
    if (was !== i && this.on) this.drawPanel();
  }

  /** A tangent handle pressed: a drag of the picked point's handle on that side. */
  private startTangentDrag(e: PointerEvent, side: 'in' | 'out'): void {
    const k = this.picked, i = this.knot;
    if (e.button !== 0 || !k || i === null || !k.points[i] || this.deps.held() || !this.deps.active()) return;
    e.preventDefault();
    e.stopPropagation();
    this.drag = { k: i, side, from: k.points[i]!.clone(), was: k.points.map((p) => p.clone()), wasTangents: k.tangents.map((h) => h?.clone() ?? null),
      down: new Vector2(e.clientX, e.clientY), moved: false, group: [i], narrow: false };
    this.placeHandles();
  }

  private dragMove(e: PointerEvent | MouseEvent): void {
    const g = this.drag, k = this.picked;
    if (!g || !k) return;
    this.lastPointer = e;
    this.shiftHeld = e.shiftKey;
    if (!g.moved && new Vector2(e.clientX, e.clientY).distanceTo(g.down) <= PATH_DRAG_PX) return;   // a click so far
    g.moved = true;
    const got = this.pointAt(e, g.from);
    if (!got) return;
    if (g.side) {
      // The handle where the pointer is (snapping as a point does): the out handle that, the in handle mirrored.
      const off = got.at.clone().sub(k.points[g.k]!);
      k.tangents[g.k] = g.side === 'out' ? off : off.negate();
      this.hover = got;
      this.drawLine(k);
      this.placeHandles();
      this.placeMarker();
      this.layLive(k);
      return;
    }
    // The pressed point where the pointer is (snapped); the others selected moved by as much (their tangents with them).
    const step = got.at.clone().sub(g.was[g.k]!);
    for (const j of g.group) k.points[j] = j === g.k ? got.at : g.was[j]!.clone().add(step);
    this.hover = got;
    this.drawLine(k);
    this.placeHandles();
    this.placeMarker();
    this.layLive(k);
  }

  /**
   * Mid-drag, its pieces laid again as it moves (2026-12-12: "I expect the objects to move in real time"): one lay at a
   * time, the latest place laid once the one under way is done (a move meanwhile is not queued move by move).
   */
  private layLive(k: Kept): void {
    if (this.liveRun) { this.livePending = true; return; }
    this.liveRun = (async () => {
      do {
        this.livePending = false;
        try { await this.deps.fill(this.recordOf(k), true); } catch { /* the last lay, on letting go, says what failed */ }
      } while (this.livePending && (this.drag || this.previewWas?.k === k) && this.kept.includes(k));
    })().finally(() => { this.liveRun = null; });
  }

  /**
   * A panel number's value laid live on the selected path as it is scrubbed or typed (2026-12-13: "update in realtime
   * when I change properties in the tool panel. so for example the spacing, offset, etc."), as a point's drag is
   * (`layLive`); its release (`change`) the one edit (`setFill`). No path selected: nothing laid (the next path's
   * settings are kept on the release).
   */
  private previewFill(change: Partial<PathSettings>): void {
    const k = this.picked;
    if (!k || this.drag) return;
    if (change.assets && !change.assets.length) return;
    if (this.previewWas?.k !== k) {
      this.endPreview();
      const { name: _n, folder: _f, points: _p, closed: _c, mode: _m, tangents: _t, ...fill } = this.recordOf(k);
      this.previewWas = { k, fill };
    }
    Object.assign(k, change);
    this.layLive(k);
  }

  /** A preview let go unreleased (the tool off, another path picked): the path's fill put back, laid as it was. */
  private endPreview(): void {
    const was = this.previewWas;
    if (!was) return;
    this.previewWas = null;
    this.livePending = false;
    if (!this.kept.includes(was.k)) return;
    Object.assign(was.k, was.fill);
    const k = was.k;
    void (this.liveRun ?? Promise.resolve()).then(() => this.deps.fill(this.recordOf(k))).catch(() => undefined);
  }

  private endDrag(e: PointerEvent | MouseEvent): void {
    const g = this.drag, k = this.picked;
    if (!g || !k) return;
    this.dragMove(e);
    this.drag = null;
    this.hover = null;
    this.placeMarker();
    if (!g.moved) {                                            // a click: the point picked, nothing changed
      if (g.narrow) { this.knots.clear(); this.knots.add(g.k); }  // one of several, clicked: it alone (as objects)
      this.placeHandles();
      return;
    }
    if (g.side) {
      const same = k.tangents.every((h, i) => (h === null ? g.wasTangents[i] === null : !!g.wasTangents[i] && h.equals(g.wasTangents[i]!)));
      if (same) { this.placeHandles(); return; }
      void this.relay(k, 'Edit path tangent').then(() => { if (this.on) this.drawPanel(); });
      return;
    }
    if (k.points.every((p, i) => p.equals(g.was[i]!))) { this.placeHandles(); return; }
    void this.relay(k, g.group.length > 1 ? 'Move path points' : 'Move path point');
  }

  /** A drag let go with no change (the tool off, the path let go). */
  private endDragQuietly(): void {
    const g = this.drag, k = this.picked;
    if (!g) return;
    this.drag = null;
    if (k) { k.points = g.was; k.tangents = g.wasTangents; this.drawLine(k); }
    this.placeHandles();
    // Laid live as it moved: its pieces back where they were (after the lay under way), no edit.
    if (k && g.moved) {
      this.livePending = false;
      void (this.liveRun ?? Promise.resolve()).then(() => this.deps.fill(this.recordOf(k))).catch(() => undefined);
    }
  }

  /* ---------- keys ---------- */

  private onKey(e: KeyboardEvent): void {
    if (!this.on && !this.drag) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const stop = (): void => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === 'Shift') { this.shiftHeld = true; this.again(); return; }
    if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
      const axis = axisLockForKey(e.code);
      if (axis && (this.pts.length || this.drag)) { stop(); if (axis !== this.lockNow) { this.lockNow = axis; this.again(); } return; }
    }
    if (!this.deps.active()) return;
    if (e.key === 'Escape') {
      stop();
      if (this.drag) this.endDragQuietly();
      else if (this.pts.length) this.cancel();
      else if (this.picked && this.knots.size) { this.knots.clear(); this.knot = null; this.placeHandles(); if (this.on) this.drawPanel(); }   // the points first, as objects
      else if (this.picked) this.select(null);
      else this.setOn(false);
    } else if (e.key === 'Enter' && this.pts.length) {
      stop();
      this.finish(false);
    } else if (e.key === 'Backspace' && this.pts.length) {
      stop();
      this.pts.pop();
      this.drawLive();
    } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA' && this.picked && !this.pts.length && !this.drag) {
      // All the selected path's points (2026-12-13), as Ctrl+A selects every object.
      stop();
      this.knots.clear();
      this.picked.points.forEach((_, i) => this.knots.add(i));
      if (this.knot === null) this.knot = 0;
      this.placeHandles();
      if (this.on) this.drawPanel();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.picked && !this.pts.length && !this.drag && this.knots.size) {
      // Points selected: those taken, two kept at least (a path is two points); the path itself stays.
      stop();
      this.removeKnots(this.picked);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.picked && !this.pts.length && !this.drag) {
      stop();
      this.remove(this.kept.indexOf(this.picked));
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    if (e.key === 'Shift') { this.shiftHeld = false; this.again(); }
    const axis = axisLockForKey(e.code);
    if (axis && axis === this.lockNow) { this.lockNow = 'free'; this.again(); }
  }

  /** A key changed the lock: the point under the pointer found again. */
  private again(): void {
    const e = this.lastPointer;
    if (!e) return;
    if (this.drag) { this.dragMove(e); return; }
    if (!this.pts.length) return;
    this.hover = this.pointAt(e, this.pts[this.pts.length - 1]!);
    this.placeMarker();
    this.drawLive();
  }

  /* ---------- the Tool panel ---------- */

  /** The fill the panel shows: the selected path's, or the next path's. */
  private fillNow(): PathSettings {
    const k = this.picked;
    return k ? { assets: k.assets, mode: k.mode, placeAs: k.placeAs, fit: k.fit, count: k.count, tilt: k.tilt, slope: k.slope, spacing: k.spacing, spacingMax: k.spacingMax, ...varietyCopy(k) } : this.settings;
  }

  /** A change from the panel: the selected path laid again, or the next path's settings kept. */
  private setFillFromPanel(change: Partial<PathSettings>): void {
    const k = this.picked;
    if (k) {
      if (change.assets && !change.assets.length) return;     // a path always has a piece
      void this.setFill(this.kept.indexOf(k), change as Partial<PathRecord>);
      return;
    }
    this.settings = { ...this.settings, ...change };
    this.deps.write(PATH_SETTINGS_KEY, JSON.stringify(this.settings));
    this.drawPanel();
  }

  private drawPanel(): void {
    const doc = this.deps.doc;
    let panel = this.panel;
    if (!panel) {
      panel = doc.createElement('div');
      panel.className = 'fx-ai-legend fx-create-panel fx-tool-panel fx-path-panel fx-brush-panel';
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', 'Path settings');
      panel.dataset['toolName'] = 'Path';
      this.panel = panel;
    }
    const host = this.deps.panelHost();
    if (panel.parentElement !== host) host.append(panel);
    panel.hidden = !this.on;
    panel.replaceChildren();
    const s = this.fillNow();
    const head = doc.createElement('div');
    head.className = 'fx-shape-settings-head';
    const title = doc.createElement('span');
    title.className = 'fx-create-panel-shape fx-tool-panel-title';
    title.textContent = this.picked ? this.picked.name : 'Path';
    head.append(title);
    // Reset (2026-12-13: "add a reset button to reset all the values to the default values in the path tool"): every
    // setting back to its default, the pieces chosen kept -- the selected path's (laid again, one edit), else the next path's.
    const reset = doc.createElement('button');
    reset.type = 'button';
    reset.className = 'fx-shape-reset';
    reset.textContent = 'Reset';
    reset.title = this.picked ? `Every setting of ${this.picked.name} back to its default (its pieces kept)` : 'Every path setting back to its default (the pieces kept)';
    reset.setAttribute('aria-label', 'Reset path settings');
    reset.addEventListener('click', () => { void this.resetFill(); });
    head.append(reset);
    panel.append(head);
    panel.append(this.piecesSlot(s.assets));
    const row = (label: string, note: string, input: HTMLElement): void => {
      const r = doc.createElement('label');
      r.className = 'fx-tool-popup-row fx-shape-setting';
      r.title = note;
      const w = doc.createElement('span');
      w.textContent = label;
      r.append(w, input);
      panel!.append(r);
    };
    const select = <T extends string | number>(label: string, value: T, options: readonly (readonly [T, string])[], set: (v: T) => void): HTMLSelectElement => {
      const sel = doc.createElement('select');
      sel.className = 'fx-select';
      sel.setAttribute('aria-label', label);
      for (const [v, w] of options) { const o = doc.createElement('option'); o.value = String(v); o.textContent = w; sel.append(o); }
      sel.value = String(value);
      sel.addEventListener('change', () => { const hit = options.find(([v]) => String(v) === sel.value); if (hit) set(hit[0]); sel.blur(); });
      return sel;
    };
    // Two modes (2026-12-12: "what I really want is 2 modes, spline and line mode ... keep it simple"): the selected
    // path's, or the next path's. Spline's picked point, its tangent set by hand: Reset beside it.
    const k = this.picked;
    const modeSel = select('Mode', k ? k.mode : s.mode, [['spline', 'Spline'], ['line', 'Line']] as const, (v) => {
      if (k) { k.mode = v; this.placeHandles(); void this.relay(k, 'Edit path').then(() => { if (this.on) this.drawPanel(); }); return; }
      this.settings = { ...this.settings, mode: v };
      this.deps.write(PATH_SETTINGS_KEY, JSON.stringify(this.settings));
      this.drawPanel();
    });
    const modeBox = doc.createElement('span');
    modeBox.className = 'fx-path-seed';
    modeBox.append(modeSel);
    const i = this.knot;
    if (k && k.mode === 'spline' && i !== null && k.tangents[i]) {
      const reset = doc.createElement('button');
      reset.type = 'button';
      reset.className = 'fx-shape-reset';
      reset.textContent = 'Reset';
      reset.title = `Point ${i + 1}\u2019s tangent back to the one its neighbours give`;
      reset.setAttribute('aria-label', 'Reset tangent');
      reset.addEventListener('click', () => {
        k.tangents[i] = null;
        this.placeHandles();
        void this.relay(k, 'Edit path tangent').then(() => { if (this.on) this.drawPanel(); });
      });
      modeBox.append(reset);
    }
    row('Mode', 'Spline: the line curves smoothly through its points (click a point for its tangent handles). Line: straight from point to point', modeBox);
    // Place as (2026-12-13: "spawn the object as either props or clutter"), as the scatter brush's: where a piece cannot
    // be clutter (not a disc prop, or stretched unevenly), a prop.
    row('Place as', 'Prop: a node of its own, which scripts, switches and triggers can reach. Clutter: the game clutter -- an instance of its model with no node, colliding as its model does, out of reach of scripts (as the trees and ground cover on the disc). Clutter holds one scale, so a piece Stretch or an uneven Scale squashes stays a prop, as does a pack piece or a block',
      select('Place as', s.placeAs, [['prop', 'Prop'], ['clutter', 'Clutter']] as const, (v) => this.setFillFromPanel({ placeAs: v })));
    // Fit: every mode in its tooltip, a line each, and each choice its own (2026-12-13: "right most of the info is clipped
    // off. Make sure the tooltip shows all the modes and what they are used for"; a list, drawn whole by `./tooltip`).
    const fits = {
      stretch: 'Stretch: whole pieces end to end, each stretched a little so every run ends exactly on its point. A closed, gap-free line -- fences, walls, sandbags, kerbs, pipes',
      repeat: 'Repeat: pieces at their own size, one after another from each run\u2019s start; a gap is left at the end. Modular pieces that must not stretch -- barriers, crates',
      spaced: 'Spaced: pieces at their own size, spread evenly with one on every point (Spacing near the gap). Separate objects -- lamps, posts, bollards, trees',
      count: 'Count: exactly that many, spread evenly along the whole path, ends included. A set number -- six lamps, ten cones',
    } as const;
    const fitSel = select('Fit', s.fit, [['stretch', 'Stretch'], ['repeat', 'Repeat'], ['spaced', 'Spaced'], ['count', 'Count']] as const, (v) => this.setFillFromPanel({ fit: v }));
    for (const o of fitSel.options) o.title = fits[o.value as keyof typeof fits].replace(/^\w+: /, '');
    row('Fit', ['How the pieces are spread along the path:', fits.stretch, fits.repeat, fits.spaced, fits.count].join('\n'), fitSel);
    if (s.fit === 'count') {
      // Count (2026-12-13: "we basically specify how many items we want"): how many, in place of Spacing (it sets the gaps).
      const c = doc.createElement('input');
      c.type = 'number';
      c.className = 'fx-num fx-setting-num fx-stepper';
      c.step = '1';
      c.min = '1';
      c.max = String(PATH_COUNT_MAX);
      c.value = String(s.count);
      c.setAttribute('aria-label', 'Count');
      const countOf = (): number | null => { const v = Number(c.value); return c.value.trim() !== '' && Number.isFinite(v) ? pathCountOf(Math.round(v)) : null; };
      c.addEventListener('change', () => { const v = countOf(); if (v === null) { c.value = String(s.count); return; } this.setFillFromPanel({ count: v }); });
      c.addEventListener('input', () => { const v = countOf(); if (v !== null) this.previewFill({ count: v }); });
      row('Count', `How many pieces, evened out along the whole path at their own length: an open path's first and last on its ends (1 to ${PATH_COUNT_MAX})`, c);
    }
    // A row of number fields (2026-12-12: "as x/y/z widget"): the Transform's axis fields, scrubbed as they are
    // (`scrubNumber`); each step laid live on the selected path, the release one edit (2026-12-13: "update in realtime").
    // `take` turns the row's numbers into the change, or null to refuse it (each field put back).
    const fields = <T extends number[]>(label: string, names: readonly string[], was: readonly number[], lo: number, hi: number, note: string,
      take: (next: T) => Partial<PathSettings> | null, disabled = false): void => {
      const r = doc.createElement('div');
      r.className = 'fx-tool-popup-row fx-shape-setting';
      r.title = note;
      const w = doc.createElement('span');
      w.textContent = label;
      const box = doc.createElement('div');
      box.className = `fx-inspect-xyz fx-path-xyz${names.length === 2 ? ' is-pair' : ''}`;
      const axes = names.join('') === 'XYZ';
      for (const [k, name] of names.entries()) {
        const f = doc.createElement('input');
        f.type = 'number';
        f.className = 'fx-num fx-stepper';
        f.step = lo >= 0 && hi <= 20 ? '0.05' : '1';
        f.value = String(was[k]);
        f.disabled = disabled;
        f.setAttribute('aria-label', `${label} ${name}`);
        f.title = `${note} \u00b7 drag to change, click to type`;
        scrubNumber(f, { rate: hi <= 20 ? 0.01 : 1, digits: 2 });
        f.addEventListener('change', () => {
          const v = f.value.trim() === '' ? NaN : Number(f.value);
          const next = [...was] as T;
          next[k] = Math.min(hi, Math.max(lo, v));
          const change = Number.isFinite(v) ? take(next) : null;
          if (!change) { f.value = String(was[k]); return; }       // not a number, or refused: as it was
          this.setFillFromPanel(change);
        });
        // Scrubbed or typed: laid live (`previewFill`); a refused value previews nothing.
        f.addEventListener('input', () => {
          const v = f.value.trim() === '' ? NaN : Number(f.value);
          if (!Number.isFinite(v)) return;
          const next = [...was] as T;
          next[k] = Math.min(hi, Math.max(lo, v));
          const change = take(next);
          if (change) this.previewFill(change);
        });
        const chipBox = doc.createElement('label');
        chipBox.className = axes ? `fx-field fx-field--${name.toLowerCase()}` : 'fx-field';
        const chip = doc.createElement('span');
        chip.textContent = axes ? name : name.slice(0, 3);
        chipBox.append(chip, f);
        box.append(chipBox);
      }
      r.append(w, box);
      panel!.append(r);
    };
    // Snap to surface (2026-12-13: "reverse the follow slope toggle and call it, Snap to surface and it should be off by
    // default"): on, each piece stands on the ground under it; off (`tilt`), on the line as drawn, tilted to its slope.
    const snap = doc.createElement('input');
    snap.type = 'checkbox';
    snap.checked = !s.tilt;
    snap.setAttribute('aria-label', 'Snap to surface');
    snap.addEventListener('change', () => this.setFillFromPanel({ tilt: !snap.checked }));
    row('Snap to surface', 'Each piece stands on the ground under it; off, each sits on the line as drawn', snap);
    // Follow slope, beside it (2026-12-13: "what should it be called?"): the slope of what the pieces stand on.
    const slope = doc.createElement('input');
    slope.type = 'checkbox';
    slope.checked = s.slope;
    slope.setAttribute('aria-label', 'Follow slope');
    slope.addEventListener('change', () => this.setFillFromPanel({ slope: slope.checked }));
    row('Follow slope', s.tilt
      ? 'Each piece tilted to the line\u2019s slope; off, each stands upright on the line'
      : 'Each piece tilted to the ground\u2019s slope under it; off, each stands upright on the ground', slope);
    // Turn with path (2026-12-13: "ok do 4 - 8"): off, every piece keeps one heading.
    const turn = doc.createElement('input');
    turn.type = 'checkbox';
    turn.checked = !s.fixed;
    turn.setAttribute('aria-label', 'Turn with path');
    turn.addEventListener('change', () => this.setFillFromPanel({ fixed: !turn.checked }));
    row('Turn with path', 'Each piece faces along the path; off, every piece keeps one heading (Rotate Y turns them all) -- trees, rocks, lamps along a road. A Stretch piece is then laid at its own length', turn);
    // No Max slope row (2026-12-16: "remove max slope row"): a path keeps the one it has (`maxSlope`), still laid by it
    // and set by an agent's `path.set`; a new path's the default, 90 -- none.
    if (this.picked) {
      const closed = doc.createElement('input');
      closed.type = 'checkbox';
      closed.checked = this.picked.closed;
      closed.disabled = this.picked.points.length < 3;
      closed.setAttribute('aria-label', 'Closed');
      const k = this.picked;
      closed.addEventListener('change', () => { k.closed = closed.checked; void this.relay(k, 'Edit path'); });
      row('Closed', 'The last point joined back to the first (three points at least)', closed);
    }
    // Random variety (2026-12-12): the pieces picked at random, each turned and scaled a little; seeded, so the same
    // seed lays the same pieces again (a point moved, the map reloaded).
    // One piece, nothing to order (2026-12-16: "make the order row disabled if we only have 1 piece").
    const orderSelect = select('Order', s.order, [['alternate', 'Alternate'], ['random', 'Random']] as const, (v) => this.setFillFromPanel({ order: v }));
    orderSelect.disabled = s.assets.length < 2;
    row('Order', s.assets.length < 2
      ? 'Order: with two pieces or more, alternated in their order or picked at random (by the seed)'
      : 'Alternate: the pieces in their order, the first again after the last. Random: each piece picked at random (by the seed)', orderSelect);
    const seed = doc.createElement('input');
    seed.type = 'number';
    seed.className = 'fx-num fx-setting-num fx-stepper';
    seed.step = '1';
    seed.min = '0';
    seed.value = String(s.seed);
    seed.setAttribute('aria-label', 'Seed');
    seed.addEventListener('change', () => {
      const v = Number(seed.value);
      if (seed.value.trim() === '' || !Number.isInteger(v) || v < 0 || v > PATH_SEED_MAX) { seed.value = String(s.seed); return; }
      this.setFillFromPanel({ seed: v });
    });
    seed.addEventListener('input', () => {                    // scrubbed or typed: laid live
      const v = Number(seed.value);
      if (seed.value.trim() !== '' && Number.isInteger(v) && v >= 0 && v <= PATH_SEED_MAX) this.previewFill({ seed: v });
    });
    const reseed = doc.createElement('button');
    reseed.type = 'button';
    reseed.className = 'fx-shape-reset';
    reseed.textContent = 'New';
    reseed.title = 'A new seed: the pieces picked, turned and scaled afresh';
    reseed.setAttribute('aria-label', 'New seed');
    reseed.addEventListener('click', () => {
      let next = s.seed;
      while (next === s.seed) next = 1 + Math.floor(Math.random() * (PATH_SEED_MAX - 1));
      this.setFillFromPanel({ seed: next });
    });
    const seedBox = doc.createElement('span');
    seedBox.className = 'fx-path-seed';
    seedBox.append(seed, reseed);
    const seedRow = doc.createElement('div');
    seedRow.className = 'fx-tool-popup-row fx-shape-setting';
    seedRow.title = 'The random variety\u2019s seed: the same seed lays the same pieces again';
    const seedWords = doc.createElement('span');
    seedWords.textContent = 'Seed';
    seedRow.append(seedWords, seedBox);
    panel.append(seedRow);
    // Spacing by the seed it draws from (2026-12-16: "for the spacing since it now depends on the seed, move the row right
    // under the seed"), with its lock ("add a toggle to lock the min/max to a single value ... on by default"; "only have
    // the lock for the spacing"): on, one value written to its Min and Max alike; off, a Min and a Max. Turned on, the Max
    // takes the Min's value.
    const spacingNote = s.fit === 'count'
      ? 'The gap between one piece and the next, game units. With Count the pieces still fill the whole path: unlocked, Min and Max apart make the gaps uneven (by the seed)'
      : 'The gap between one piece and the next, game units; negative overlaps them (with Spaced, evened out near it). Unlocked, each gap a random amount between Min and Max (by the seed) -- an uneven fence, scattered barrels';
    // A row's own Reset at its end, the Transform rows' (2026-12-16: "add reset buttons to all the rows from trim to rows";
    // "use the same reset icon we use for transforms"): its icon, unseen where there is nothing to reset (its room kept,
    // so the rows line up); a click one edit.
    const endReset = (what: string, title: string, idle: boolean, change: () => Partial<PathSettings>): void => {
      const r = panel!.lastElementChild as HTMLElement;
      const box = r.lastElementChild as HTMLElement;
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-field-reset fx-path-row-reset';
      if (this.deps.resetIcon) b.innerHTML = this.deps.resetIcon; else b.textContent = '\u21ba';
      b.setAttribute('aria-label', `Reset ${what}`);
      b.title = title;
      b.disabled = idle;
      b.hidden = idle;
      b.addEventListener('click', () => this.setFillFromPanel(change()));
      const line = doc.createElement('span');
      line.className = 'fx-path-seed fx-path-spacing';
      r.replaceChild(line, box);
      line.append(box, b);
    };
    const same = (a: readonly number[], b: readonly number[]): boolean => a.every((c, k) => c === b[k]);
    // Spacing as Offset, Rotate and Scale are (2026-12-16: "do the same thing for spacing"): its lock its own row, then a
    // Min row and a Max row, each with its Reset. Locked, Max disabled and following Min; unlocked, a Min raised past the
    // Max takes the Max with it, a Max lowered past the Min the Min.
    const spacingLocked = s.spacingLock;
    const lockBox = doc.createElement('input');
    lockBox.type = 'checkbox';
    lockBox.checked = spacingLocked;
    lockBox.setAttribute('aria-label', 'Lock spacing');
    lockBox.addEventListener('change', () => this.setFillFromPanel(lockBox.checked ? { spacingLock: true, spacingMax: s.spacing } : { spacingLock: false }));
    row('Spacing lock', 'Lock: one spacing for every gap (Max follows Min); off, each gap a random amount between Min and Max (by the seed)', lockBox);
    // Min and Max on one row (2026-12-16: "make spacing min/max a single row"), its Reset both back to the default.
    fields<[number, number]>('Spacing', ['Min', 'Max'], [s.spacing, s.spacingMax], -PATH_SPACING_MAX, PATH_SPACING_MAX, spacingNote,
      ([min, max]) => (spacingLocked ? { spacing: min, spacingMax: min }
        : min !== s.spacing ? { spacing: min, spacingMax: Math.max(max, min) } : { spacing: Math.min(min, max), spacingMax: max }));
    const spacingRow = panel.lastElementChild as HTMLElement;
    const minField = spacingRow.querySelector<HTMLInputElement>('input[aria-label="Spacing Min"]')!;
    const maxField = spacingRow.querySelector<HTMLInputElement>('input[aria-label="Spacing Max"]')!;
    maxField.disabled = spacingLocked;
    endReset('spacing', `Reset spacing (${PATH_DEFAULTS.spacing}, ${PATH_DEFAULTS.spacingMax})`,
      s.spacing === PATH_DEFAULTS.spacing && s.spacingMax === PATH_DEFAULTS.spacingMax,
      () => ({ spacing: PATH_DEFAULTS.spacing, spacingMax: PATH_DEFAULTS.spacingMax }));
    if (spacingLocked) {
      // Following Min as it is scrubbed or typed, as Offset's, Rotate's and Scale's Max rows do.
      minField.addEventListener('input', () => { maxField.value = minField.value; });
      maxField.title = 'Locked to Min: turn the lock off for a Max, each gap then a random amount between them (by the seed)';
    }
    // Offset, Rotate and Scale, each a Min row and a Max row, the whole of it (2026-12-16: "Remove the offset/rotate/scale
    // params. Instead we will use the min/max row"; "Remove the \"Random\" text on the rows"), each axis drawn between its
    // two by the seed. Its lock ("When on, the min/max rows are locked to each other. like the spacing control"), its own
    // row above the Min ("add the locks as their own rows above the min"): on, the Max row disabled and following Min --
    // one value, every piece alike. Unlocked, a min raised past its max takes the max with it, and a max lowered past its
    // min the min: never a min above a max. Each Min and Max row its Reset ("Also add the reset buttons for the min/max rows").
    const range = (label: string, key: 'randomOffset' | 'randomRotate' | 'randomScale', lockKey: 'offsetLock' | 'rotateLock' | 'scaleLock', lo: number, hi: number, note: string): void => {
      const [min, max] = s[key];
      const [minWas, maxWas] = PATH_DEFAULTS[key];
      const locked = s[lockKey];
      const what = label.toLowerCase();
      const lock = doc.createElement('input');
      lock.type = 'checkbox';
      lock.checked = locked;
      lock.setAttribute('aria-label', `Lock ${what}`);
      lock.addEventListener('change', () => this.setFillFromPanel(lock.checked ? { [lockKey]: true, [key]: [[...min], [...min]] } : { [lockKey]: false }));
      row(`${label} lock`, `Lock: one ${what} for every piece (Max follows Min); off, each piece a random amount between Min and Max (by the seed)`, lock);
      fields<PathXyz>(`${label} min`, ['X', 'Y', 'Z'], min, lo, hi, locked ? note : `${note} (the least)`,
        (next) => ({ [key]: [next, locked ? [...next] : max.map((c, k) => Math.max(c, next[k]!)) as PathXyz] }));
      const minRow = panel!.lastElementChild as HTMLElement;
      // Min back to its default (Max with it, locked; else raised to it where below).
      endReset(`${what} min`, `Reset ${what} min (${minWas.join(', ')})`, same(min, minWas),
        () => ({ [key]: [[...minWas], locked ? [...minWas] : max.map((c, k) => Math.max(c, minWas[k]!)) as PathXyz] }));
      fields<PathXyz>(`${label} max`, ['X', 'Y', 'Z'], max, lo, hi, `${note} (the most)`,
        (next) => ({ [key]: [min.map((c, k) => Math.min(c, next[k]!)) as PathXyz, next] }), locked);
      const maxRow = panel!.lastElementChild as HTMLElement;
      // Max back to its default, never below Min; locked, nothing to reset here (Min's row does it).
      const maxTo = maxWas.map((c, k) => Math.max(c, min[k]!)) as PathXyz;
      endReset(`${what} max`, `Reset ${what} max (${maxWas.join(', ')})`, locked || same(max, maxTo), () => ({ [key]: [[...min], maxTo] }));
      // Locked, each Max field shows its Min's value as it is scrubbed or typed, not only on the release (2026-12-16:
      // "I expect the corresponding max value to update in real time").
      if (locked) {
        for (const a of ['X', 'Y', 'Z']) {
          const from = minRow.querySelector<HTMLInputElement>(`input[aria-label="${label} min ${a}"]`);
          const to = maxRow.querySelector<HTMLInputElement>(`input[aria-label="${label} max ${a}"]`);
          if (from && to) {
            from.addEventListener('input', () => { to.value = from.value; });
            to.title = 'Locked to Min: turn the lock off for a Max, each piece then a random amount between them (by the seed)';
          }
        }
      }
    };
    range('Offset', 'randomOffset', 'offsetLock', -PATH_SPACING_MAX, PATH_SPACING_MAX,
      'The pieces moved, game units: X along the path, Y up from where they would stand (negative sinks them), Z across the ground to the right of the line as drawn (negative: its left). Unlocked, each piece a random amount between Min and Max (trees, rocks, bollards with Spaced; along a fence it opens gaps)');
    range('Rotate', 'randomRotate', 'rotateLock', -PATH_ROTATE_MAX, PATH_ROTATE_MAX,
      'The pieces turned, degrees: X about the path (a lean to its side), Y about up (180 faces them the other way, 90 lays their other side along), Z about the path\u2019s side. Unlocked, each piece a random turn between Min and Max (Y -180 to 180: any facing)');
    range('Scale', 'randomScale', 'scaleLock', PATH_RANDOM_SCALE[0], PATH_RANDOM_SCALE[1],
      'The pieces scaled (1: as made): X their side along the path (longer, fewer fit), Y up, Z their other side. Unlocked, each piece a random scale between Min and Max, its three axes drawn together so the same Min and Max on each keeps its proportions; with Stretch, a piece scaled past its slot overlaps the next');
    const resetRow = (label: string, key: 'trim' | 'skip' | 'gaps' | 'rows', disabled = false): void => {
      const was = PATH_DEFAULTS[key];
      endReset(label.toLowerCase(), `Reset ${label.toLowerCase()} (${was.join(', ')})`, disabled || same(s[key], was), () => ({ [key]: [...was] }));
    };
    // Trim (2026-12-12; Inset from 2026-12-13, Trim again 2026-12-16: "I find it very confusing" ... "Use trim"): an open
    // path's line shortened at its ends, game units, the pieces fitted to what is left. Skip, below it, leaves pieces out
    // where they were laid.
    fields<[number, number]>('Trim', ['Start', 'End'], s.trim, 0, PATH_SPACING_MAX,
      'The line shortened at its ends, game units: the path starts Start in from its first point and ends End before its last, its pieces fitted to what is left (a closed path has no ends). To leave pieces out where they are, use Skip',
      (trim) => ({ trim }), !!this.picked?.closed);
    resetRow('Trim', 'trim', !!this.picked?.closed);
    fields<[number, number]>('Skip', ['First', 'Last'], s.skip, 0, PATH_GAPS_MAX,
      'Pieces left out at the ends, a count: the First pieces and the Last ones of each row are not laid, the rest stay exactly where they were',
      (skip) => ({ skip: pathSkipOf(skip) }));
    resetRow('Skip', 'skip');
    // Gaps and Rows (2026-12-13: "ok do 4 - 8").
    fields<[number, number]>('Gaps', ['On', 'Off'], s.gaps, 0, PATH_GAPS_MAX,
      'A pattern along the path: On pieces laid, then Off slots left empty, over again (gates, openings, a broken fence); Off 0: none left out',
      (gaps) => ({ gaps: pathGapsOf(gaps) }));
    resetRow('Gaps', 'gaps');
    fields<[number, number]>('Rows', ['Count', 'Spacing'], s.rows, -PATH_SPACING_MAX, PATH_SPACING_MAX,
      `Lines of pieces side by side along the path, Spacing game units apart, centred on it (1 to ${PATH_ROWS_MAX}): a double fence, trees each side of a road`,
      (rows) => ({ rows: pathRowsOf(rows) }));
    resetRow('Rows', 'rows');
    // Bake as Objects, the last row (2026-12-13: "move it to the last row, but make the button a bit more visible"):
    // the only way a path's pieces become ordinary objects; no hand edit lets it go.
    const baking = this.picked;
    if (baking) {
      // Reverse (2026-12-13: "ok do 4 - 8"): the path drawn the other way -- where its pieces start, which way they face.
      // Above Bake, with it at the foot (the owner, 2026-12-16: "move the direction/reverse button at the bottom row, above bake").
      const rev = doc.createElement('button');
      rev.type = 'button';
      rev.className = 'fx-shape-reset';
      rev.textContent = 'Reverse';
      rev.setAttribute('aria-label', 'Reverse path');
      rev.title = 'The path the other way round: its pieces start from its other end and face the other way (Offset Z and Rows on its other side)';
      rev.addEventListener('click', () => { void this.reverse(baking); });
      row('Direction', 'The way the path runs, from its first point to its last', rev);
      const bakeBtn = doc.createElement('button');
      bakeBtn.type = 'button';
      bakeBtn.className = 'fx-shape-reset';
      bakeBtn.textContent = 'Bake as Objects';
      bakeBtn.setAttribute('aria-label', 'Bake as Objects');
      bakeBtn.title = 'The path let go: its pieces stay as ordinary objects in a folder "Baked \u2026", to move, delete and edit by hand. The path cannot be edited after (Undo brings it back)';
      bakeBtn.addEventListener('click', () => { const i = this.kept.indexOf(baking); if (i >= 0) this.bake(i); });
      const bakeRow = doc.createElement('div');
      bakeRow.className = 'fx-tool-popup-row fx-shape-setting';
      bakeRow.title = 'Its pieces made ordinary objects, the path gone';
      const bakeWords = doc.createElement('span');
      bakeWords.textContent = 'Bake';
      bakeRow.append(bakeWords, bakeBtn);
      panel.append(bakeRow);
    }
  }

  /**
   * The pieces' list: each one's picture and name with its ✕ (a selected path keeps its last), + to add one from the
   * asset browser, a tile dropped on it added too; laid in its order, alternated (`pieceAt`).
   */
  private piecesSlot(assets: readonly string[]): HTMLElement {
    const doc = this.deps.doc;
    const box = doc.createElement('div');
    box.className = 'fx-scatter-props fx-path-slot';
    box.title = 'The pieces laid along each run (fence panels, walls, sandbags), alternated in this order: drag one here from the asset browser, or click + to add one';
    const head = doc.createElement('div');
    head.className = 'fx-scatter-props-head';
    const w = doc.createElement('span');
    w.className = 'fx-scatter-props-label';
    w.textContent = 'Pieces';
    head.append(w);
    box.append(head);
    const well = doc.createElement('div');
    well.className = `fx-scatter-well${assets.length ? '' : ' is-empty'}`;
    box.append(well);
    const full = assets.length >= PATH_PIECES_MAX;
    const add = (a: string): void => { if (!full) this.setFillFromPanel({ assets: [...assets, a] }); };
    const mark = (on: boolean): void => { box.classList.toggle('is-drop', on && !full); };
    box.addEventListener('pointermove', () => mark(!!this.deps.dragAsset?.()));
    box.addEventListener('pointerleave', () => mark(false));
    box.addEventListener('pointerup', () => { mark(false); const a = this.deps.dragAsset?.(); if (a) add(a); });
    if (this.deps.browse) {
      const more = doc.createElement('button');
      more.type = 'button';
      more.className = 'fx-scatter-chip fx-scatter-more';
      more.textContent = '+';
      more.disabled = full;
      more.title = full ? `${PATH_PIECES_MAX} pieces at most` : 'Add a piece (or drag one here from the asset browser)';
      more.setAttribute('aria-label', 'Add a piece');
      more.addEventListener('click', () => { this.deps.browse?.(more, add); more.blur(); });
      well.append(more);
    }
    if (assets.length) {
      const tiles = doc.createElement('div');
      tiles.className = 'fx-scatter-tiles';
      const keepsLast = !!this.picked && assets.length === 1;
      for (const [i, asset] of assets.entries()) {
        const chip = doc.createElement('span');
        chip.className = 'fx-scatter-chip';
        chip.title = asset;
        const pic = doc.createElement('span');
        pic.className = 'fx-scatter-pic';
        const img = doc.createElement('img');
        img.alt = '';
        img.setAttribute('aria-hidden', 'true');
        img.draggable = false;
        img.hidden = true;
        pic.append(img);
        void this.deps.thumbnail?.(asset).then((url) => { if (url) { img.src = url; img.hidden = false; } }, () => undefined);
        const name = doc.createElement('span');
        name.className = 'fx-scatter-name';
        name.textContent = asset.split('/').pop() ?? asset;
        chip.append(pic, name);
        if (!keepsLast) {
          const x = doc.createElement('button');
          x.type = 'button';
          x.className = 'fx-scatter-chip-x';
          x.textContent = '✕';
          x.setAttribute('aria-label', `Remove ${name.textContent}`);
          x.addEventListener('click', () => this.setFillFromPanel({ assets: assets.filter((_, j) => j !== i) }));
          chip.append(x);
        }
        tiles.append(chip);
      }
      well.append(tiles);
    } else {
      const hint = doc.createElement('span');
      hint.className = 'fx-scatter-hint';
      hint.textContent = 'No piece yet. Drag one here from the asset browser';
      well.append(hint);
    }
    return box;
  }
}

/** `el` put at `s` (pixels), written only where it moved a pixel's tenth or more: a still frame writes nothing. */
function placeAt(el: HTMLElement, s: { x: number; y: number }): void {
  const left = `${Math.round(s.x * 10) / 10}px`, top = `${Math.round(s.y * 10) / 10}px`;
  if (el.style.left !== left) el.style.left = left;
  if (el.style.top !== top) el.style.top = top;
}
