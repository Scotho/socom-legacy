import { probeGround, selectFloor, SELECT_ABOVE, type Grid, type Hit } from '@s2u/scene';
import { columnTop, footStepOffset } from './climb';
import { SEAL_TUNING_DEFAULTS } from './physics';

/**
 * The steep-ground slide (`FUN_0054edf0`, `FUN_0054f330`; research 201 §3 and §27.3, the gap research 101 A6).
 * One step, called from `Walker`, so the room's sim and the page's prediction cannot drift.
 *
 * Reading, pending review. A capture is still owed (research 201 §3). The port does not model the column overrun
 * that can fault the original on M71's rubble ramp (research 313).
 */

/** Polygon top − bottom at least this slides a standing or crouched body (`lui 0x4080` at 0x54f3c8; research 201 §3, §27.3). */
export const SLIDE_SPAN_MIN = 4;

/**
 * Surface kind the walker passes. Research 201 §3's disc census: every collision polygon of every map is kind 4
 * (304,126 polygons, bits 28–30). `WorldPoly` does not store those bits, so the walker does not decode them.
 */
export const SLIDE_DISC_SURFACE_KIND = 4;

/**
 * R994 (2026-12-06; LATER 2191): survivors of public PR #6's refused slide-kind chain, kept only for the Forge's own
 * surface words (`./forge/geometry/collision` `Surface`'s fifth word, bits 5-7, stored XOR 4; read and written by
 * `./forge/geometry/hullGeometry` ~:321/:333, `./forge/geometry/collision` ~:65 and `./forge/geometry/editor` ~:2714).
 * A browser adaptation of the Forge's own word. No game-side code calls them: the scene reader does not decode the
 * disc's bits 28-30, `../mover` `packGround` packs no kind into the ground's flags and `groundPolygons` reads none, and
 * the walker passes `SLIDE_DISC_SURFACE_KIND`.
 */
export const SLIDE_FLAGS_SHIFT = 5;
export const SLIDE_FLAGS_MASK = 7 << SLIDE_FLAGS_SHIFT;
/** A flags word's slide kind (0-7). */
export const slideKindOfFlags = (flags: number): number => ((flags >>> SLIDE_FLAGS_SHIFT) & 7) ^ SLIDE_DISC_SURFACE_KIND;
/** A slide kind's bits in a flags word. */
export const slideFlagsOf = (kind: number): number => (((kind & 7) ^ SLIDE_DISC_SURFACE_KIND) << SLIDE_FLAGS_SHIFT) >>> 0;

/**
 * [reading] How `FUN_0054f330` reads the polygon's top − bottom. Research 201 §3 leaves `FUN_002dbfb0`'s two
 * points as the remaining interpretive step, and reads them as top and bottom the way `climb.ts` `columnTop` does.
 * `'column'` (this value): the highest and lowest edge point whose xz-projection contains the feet, or null when
 * none does — a failed extent read slides. On a planar quad under the feet that span is the polygon's full height,
 * so a 3-tall face does not slide a standing body and does slide a prone one (the note's test).
 * `'vertices'`: max y − min y of the polygon, wherever the feet are.
 */
export const SLIDE_SPAN_MEASURE_READING: 'vertices' | 'column' = 'column';

/** The polygon's vertical extent, or null when the read fails ("no extent" slides; research 201 §3). */
export function slideSpanOf(
  points: ArrayLike<number>, x: number, z: number,
  measure: typeof SLIDE_SPAN_MEASURE_READING = SLIDE_SPAN_MEASURE_READING,
): number | null {
  if (measure === 'column') {
    const col = columnTop(points, x, z);
    return col ? col.top[1] - col.bottom[1] : null;
  }
  const n = points.length / 3;
  if (n < 3) return null;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const y = points[i * 3 + 1]!;
    if (y < lo) lo = y;
    if (y > hi) hi = y;
  }
  return hi - lo;
}

/**
 * `FUN_0054f330` (research 201 §3, §27.3). Kind 1 never slides. Under `maxSlope` (the walk's cos 50°): prone, or
 * the extent missing, or the span at least `SLIDE_SPAN_MIN`. Walkable ground slides only for kind 0, which the
 * disc census does not use.
 */
export function slideEligible(
  normalY: number, span: number | null, prone: boolean,
  kind = SLIDE_DISC_SURFACE_KIND, maxSlope = SEAL_TUNING_DEFAULTS.max_slope,
): boolean {
  if (kind === 1) return false;
  if (normalY < maxSlope) return prone || span === null || span >= SLIDE_SPAN_MIN;
  return kind === 0;
}

export interface SlideStep { speed: number; dx: number; dz: number; clip: boolean }

/**
 * One frame of `FUN_0054edf0` (research 201 §3, §27.3). While the speed is 0 it starts as the horizontal
 * velocity's projection on the fall line (`FUN_0054edf0` D:L417112-417153, `FUN_00309110`). That line is the unit
 * vector down the slope, and its horizontal part has length n_y, so the entry is `n_y · (v_h · ĥ)`. A later frame
 * does not project again. Then `speed += (1 − n_y) · g · dt` (`g` = `DAT_0044c250` = 235). The frame's displacement,
 * written where the stick's move is written (`+0xf44`, `+0xf4c`), is `speed · dt · n_y · (n_x, n_z)` — the whole
 * move, not an extra term. `clip` is the `Slide` push: speed strictly over `g / 4` (58.75 when g is 235; r0004
 * `0x00553be0` D4:L455797, Codex C117 (2) / C118 (3); *was* `>=`, at or over).
 */
export function slideStep(
  speed: number, n: readonly [number, number, number], dt: number, vx: number, vz: number,
  g = SEAL_TUNING_DEFAULTS.gravity,
): SlideStep {
  const hx = n[0], hz = n[2], h = Math.hypot(hx, hz);
  if (speed === 0 && h > 0) speed = n[1] * (vx * hx + vz * hz) / h;
  speed += (1 - n[1]) * g * dt;
  const scale = speed * dt * n[1];
  return { speed, dx: scale * hx, dz: scale * hz, clip: speed > g / 4 };
}

/**
 * R0004-MOVER, HandleSliding (`r0004:0x00553be0`; research 391 s16; reading, pending review): the two inputs of the
 * slide's floor search (`slideFloorSearch`) the port has no value of its own for.
 *
 * - `rise`: `'plant'` -- the foot plant's y where the plant wrote the tick's vector (below), else 0. Units a frame: the y
 *   of the displacement the search steps along (`+0xf48`, read at D4:L455763). The driver writes only its x and z
 *   (D4:L455757-455758); its y is what the caller left there: the
 *   velocity `+0x64..+0x6c` times dt (`FUN_00326520`, D4:L455115), the velocity being the clip's root velocity turned by
 *   the body's orientation plus a carry (D4:L455110-455111) -- or, when the foot plant runs between them, the plant's
 *   (below). The port's ground velocity has no y (its root motion is
 *   flat: `Walker.bodyVelocity_` holds x and z), so 0: the probe point is the feet's height less the frame's distance.
 *   Unread: whether a clip played on steep ground carries a root y velocity (LATER 676's slide case reads the slide
 *   clip's root channel as unread too), and the carry `+0x1a4`'s y. **Where the original's y is NOT 0** (D4:L455096-455109;
 *   r0001 D:L416501-416514, research 217): with `Jump launch` / `Jump fall` (8, 9), the knock's falls (`0x0058d660`, r0001
 *   `FUN_00588030`) or `dive_to_prone` (0x40a0d8) on top, the velocity is (0, -the fall speed `+0x1340`, 0), so the rise is
 *   -fall x dt. Of these only the knock's fall held on the ground (LATER 1691, `KNOCK_LAND_GATE_READING`) reaches the
 *   port's slide driver; there the original's point and window sit k x fall x dt lower: a floor between that and the
 *   feet's height drops out of the pick's window (a single floor in the column is still taken, as the lowest), and a
 *   walkable floor up to that much deeper still stops the slide. The port keeps no running fall speed under that hold
 *   (the feet held on the floor; `KNOCK_LAND_GATE_READING`'s named limit), so 0 there too -- named, not built. Not
 *   reached: the dive (a glide in the port, never the slide driver); `Jump launch` / `Jump fall` (the landing ends them
 *   before a grounded tick, `land`); a slide over a lip (the step down is the ground's, its velocity the clip's: 0) or off
 *   one (airborne: the driver's air branch runs no search); a slide begun from a fall (the landing frame's driver runs
 *   airborne; the frame after, the landing clip's root, above). **The foot plant** (a review lens on 43be8fe26c): the
 *   builder calls `0x00553870` after the velocity's write and before the driver (D4:L455116-455118, D4:L455155), and it
 *   writes the WHOLE vector, `+0xf44..+0xf4c` = the anchor less the turned foot point less the feet (D4:L455545-455547,
 *   D4:L455556-455558), when its gate holds: a looped play on top (D4:L455526; the play's bit is the clip's loop bit,
 *   D4:L142957-142959), `+0x105e` bit 4, the stance word 0, `+0x133a` 0 and the raise weight 0 (D4:L455524-455531). On a
 *   slide its y is then about the drop since the anchor was latched, so the original's point and window sit that much
 *   HIGHER: once the drop reaches the frame's distance no floor at or under the feet stops the slide, and an exit over
 *   `land_fall_rate` lands where the port stops. It applies to a standing, rifle-down body turning in place while it
 *   slides below g/4: above it `Slide` is pushed (D4:L455797-455801), a one-shot (`seal_slide`, research 201 s3), and the
 *   plant's gate fails. BUILT (LATER 2725, SLIDE-TURN-PLANT; research 391 s16.10; reading, pending review): the port's
 *   plant keeps its anchor's height (`./footPlant` `FOOT_PLANT_HEIGHT_READING`) and `Walker.slideOrMove` passes its y
 *   (`FootPlant.rise`) when the plant wrote the tick's step and no `Slide` has been pushed since the slide began (the
 *   walker's latch: r0004's `Slide` stays on top until the exit pops it, D4:L455693-455698, where the port's drawn clip is
 *   recomputed each tick). The rise is a position offset, the anchor's height less the feet's, so the port's per-tick
 *   search takes it WHOLE while its distance is the tick's: an arrival whose point lies within half a frame's distance of
 *   a walkable floor can go either way against the original (SLIDE3-PC1: two of 23). The search's alone: the driver
 *   rewrites `+0xf48` from its hit before the move (D4:L455785), so the slide's move never takes it.
 * - `step`: `'tick'` -- the search runs on each of the port's 60 Hz slide steps, with that step's displacement and its
 *   distance (speed x the tick's dt); the original runs it once a 30 Hz game frame (`GAME_FRAME_DT`) on the frame's (the
 *   displacement written once a frame, `0x00552790` D4:L455105-455115; the driver's distance, columns and window,
 *   `0x00553be0` D4:L455756-455777). The port's slide itself steps each tick (`steepGroundFrame`), so the search keeps its
 *   cadence (MISSION R8's 60 Hz tick). It differs in two ways, both named here (Codex C84 (3)): VERTICALLY, the window and
 *   the point's drop are half a frame's, so a walkable floor between half a frame's and a frame's distance under the feet
 *   stops the original's slide and not the port's; HORIZONTALLY, the columns are k x half a frame's step, the frame's
 *   columns and the midpoints between them, so a walkable floor narrower than a frame's horizontal slide step (on 60
 *   degrees 0.578 u at `land_fall_rate`, 0.849 u at g/4: `slideWalkableStop.test.ts`) can lie under the port's midpoint and
 *   between the original's columns -- the port stops where the original passes over it; and a steep face narrower than
 *   a frame's horizontal step at a slope's foot can be reached past by the original's probe, which then stops on the
 *   walkable floor beyond and lands nothing, where every port probe meets the face and the exit lands (a review lens on
 *   43be8fe26c: a 3-tall 55-degree step, 2.10 u wide, met at about 160 u/s, a frame's step about 2.5 u, in about one
 *   phase in six); an empty column is stepped past in half a frame's increments. `'tick'` is the one built arm, a label:
 *   no code switches on it (the port's slide steps each tick).
 */
export const SLIDE_SEARCH_READING = { rise: 'plant', step: 'tick' } as const;

/** The search's k: from 1 by 0.1, in single precision, while under 10 and nothing is found (D4:L455762): 90 steps. */
const SEARCH_K_STEP = Math.fround(0.1), SEARCH_K_END = 10;

export interface SlideSearch {
  /** The floor `FUN_005bb370` answered at the last step taken, or null when no step found one. */
  hit: Hit | null;
  /** The k of that step. */
  k: number;
  /** The probe point's y at that step (D4:L455774): the feet's y + k x `rise` - the frame's distance. */
  bottom: number;
  /** The floor's y: the hit's y (`+4`) plus its soil's `FOOT_STEP_OFFSET` (the material entry's `+0x38`, D4:L455784). */
  floorY: number;
  /** The stop: a hit, its floor above the probe point, its normal's y over 0 and over `max_slope` (D4:L455792-455795). */
  stops: boolean;
}

/**
 * HandleSliding's floor search (`r0004:0x00553be0`, D4:L455753-455795; r0001 `FUN_0054edf0` D:L417155-417194 without the
 * stop; research 391 s2.5, s16; reading, pending review). For k = 1, 1.1, ... under 10, until a floor is found: the
 * point is the feet (`+0x1c..+0x24`, D4:L455759-455761) plus k times the frame's displacement (`dx`, `rise`, `dz`;
 * `FUN_00326520`, `FUN_003265e0`, D4:L455763-455766), lowered by the frame's distance (speed x dt, D4:L455756, D4:L455774),
 * and `FUN_005bb370` (r0001 `FUN_005b4f30`) answers the column under it with the window `|distance|` (`FUN_001b3620`, a
 * fabs, D4:L455776-455777): the pick `FUN_005bc180` (r0001 `FUN_005b5d40`) takes the highest candidate at or under the
 * point's y + the window, else the lowest, and none over the feet + 20 (D4:L511631-511674) -- `selectFloor` with its
 * origin put a window under the point. r0004 then zeroes the slide speed when that floor (its y + its soil's offset,
 * D4:L455784) is above the point and the hit's normal y (`+0x14`, the slot's normal: research 23 s1.3) is over 0 and
 * over `max_slope` (`DAT_0044f5f8`, the dynamics table's +0x18), D4:L455792-455795. The port's ground hits carry the
 * normal turned up (`upNormal`), so the `> 0` half holds of every hit; which faces the column answers at all is the
 * probe's (`probeGround`). Not taken: the ground record the original writes from the same hit when it is within the
 * distance of the feet (`+0x2e4`, `+0xe1` bit 0, D4:L455785-455791) -- the port's `move` snap places the feet.
 */
export function slideFloorSearch(args: {
  grid: Grid; layers: number; defaultMaterial: number;
  x: number; y: number; z: number; dx: number; dz: number;
  /** The frame's distance, the new speed x dt (D4:L455756), signed. */
  distance: number;
  rise: number; maxSlope: number;
}): SlideSearch {
  const { grid, layers, x, y, z, dx, dz, distance, rise } = args;
  const pickWindow = Math.abs(distance);
  let hit: Hit | null = null, k = 1, bottom = y + rise - distance;
  for (let at = 1; hit === null && at < SEARCH_K_END; at = Math.fround(at + SEARCH_K_STEP)) {
    k = at;
    bottom = y + k * rise - distance;
    hit = selectFloor(probeGround(grid, x + k * dx, z + k * dz, layers), bottom + pickWindow - SELECT_ABOVE, y);
  }
  if (hit === null) return { hit, k, bottom, floorY: NaN, stops: false };
  const floorY = hit.y + footStepOffset(hit.poly.material, args.defaultMaterial);
  const ny = hit.normal[1];
  return { hit, k, bottom, floorY, stops: bottom < floorY && ny > 0 && ny > args.maxSlope };
}

export interface SlideFrame { sliding: boolean; speed: number; dx: number; dz: number; clip: boolean }

/** The surface test, then one frame. Not eligible: speed 0 and no displacement (the caller keeps the stick move). */
export function steepGroundFrame(args: {
  normalY: number;
  normal: readonly [number, number, number];
  span: number | null;
  prone: boolean;
  speed: number;
  dt: number;
  vx: number;
  vz: number;
  kind?: number;
  g?: number;
  maxSlope?: number;
}): SlideFrame {
  const kind = args.kind ?? SLIDE_DISC_SURFACE_KIND;
  const maxSlope = args.maxSlope ?? SEAL_TUNING_DEFAULTS.max_slope;
  if (!slideEligible(args.normalY, args.span, args.prone, kind, maxSlope)) {
    return { sliding: false, speed: 0, dx: 0, dz: 0, clip: false };
  }
  const step = slideStep(args.speed, args.normal, args.dt, args.vx, args.vz, args.g ?? SEAL_TUNING_DEFAULTS.gravity);
  return { sliding: true, ...step };
}
