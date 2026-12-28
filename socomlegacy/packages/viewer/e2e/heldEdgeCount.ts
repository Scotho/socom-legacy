/**
 * XBOX-PERF, the held-light edge instrument's COUNTING (product track: a test instrument with no original). The rules
 * `heldMergeScene.ts` `compareHeldEdge` counts a step's pixels and reads a scenario's control by, kept apart from the
 * scene so a unit test can hold them (`test/heldEdgeCount.test.ts`): numbers and typed arrays in, counts out; nothing
 * of three and nothing of the DOM is imported here.
 *
 * The three frames of a step: OFF (merge off), OFF AGAIN (merge off, drawn again: the noise control) and ON (merge on),
 * and each arm's own UNLIT frame at the same pose. For a pixel: `d` is OFF against ON, `c` is OFF against OFF AGAIN,
 * `offLevel` is OFF against its unlit frame and `onLevel` is ON against its unlit frame.
 */

/** The largest of the three colour channels' absolute differences between two frames at the pixel whose first byte is `o`. */
export function edgeLevel(x: Uint8Array, y: Uint8Array, o: number): number {
  return Math.max(Math.abs(x[o]! - y[o]!), Math.abs(x[o + 1]! - y[o + 1]!), Math.abs(x[o + 2]! - y[o + 2]!));
}

/** A step's pixel counts. `control` and `differing` are the raw figures (`c > 0`, `d > 0`); `beyond` lists the counted pixels. */
export interface EdgePixelCounts { differing: number; control: number; largest: number; onOnly: number; offOnly: number; beyond: number[] }

export function edgePixelCounts(): EdgePixelCounts {
  return { differing: 0, control: 0, largest: 0, onOnly: 0, offOnly: 0, beyond: [] };
}

/**
 * Counts one pixel into `n`. THE RULE: a pixel is BEYOND THE CONTROL when `d > c` -- ON differs from OFF by strictly more
 * than OFF differs from itself at that pixel -- and `largest` is the largest `d` among those; a pixel is lit in an arm
 * when that arm's lit frame differs from its own unlit one by more than `c`, and `onOnly` / `offOnly` count the pixels
 * lit in one arm and not the other. No count asks for the noise to be exactly zero: an OFF-twice difference of 1 does
 * not hide an OFF/ON difference of 200.
 */
export function countEdgePixel(n: EdgePixelCounts, px: number, d: number, c: number, offLevel: number, onLevel: number): void {
  const changedB = offLevel > c, changedC = onLevel > c;
  if (c) n.control++;
  if (d) n.differing++;
  if (d > c) { n.beyond.push(px); if (d > n.largest) n.largest = d; }
  if (changedC && !changedB) n.onOnly++;
  if (changedB && !changedC) n.offOnly++;
}

/**
 * One step of a scenario, as the control reads it: the weapon's pixels, the pixels the light changed in each arm, and per
 * carried target (in the scenario's `targets` order) the pixels whose front-most piece is that target and that the light
 * changed in each arm.
 */
export interface EdgeStepCounts { weaponPixels: number; litOff: number; litOn: number; frontOff: readonly number[]; frontOn: readonly number[] }

/** A step's verdict, and the targets seen lit in each arm AT THIS STEP. */
export interface EdgeStepControl { controlled: boolean; controlledPooled: boolean; lost: boolean; gained: boolean; seenOff: number[]; seenOn: number[] }

/** A scenario's control: a verdict for each step, and what was pooled over all of its steps. */
export interface EdgeScenarioControl { steps: EdgeStepControl[]; seenOff: number[]; seenOn: number[]; seen: boolean; lightedAny: boolean }

/**
 * THE CONTROL over one scenario's steps. THE RULE: a step is `controlled` only if AT THAT STEP the SAME target piece is
 * seen lit in BOTH arms (`frontOff[j] > 0 && frontOn[j] > 0` for one `j`) and the weapon has pixels at the step. `lost`:
 * OFF lit a target at the step and ON did not; `gained`: the reverse.
 *
 * `controlledPooled` is the EARLIER rule, kept beside the new one so one rendered run reads both: `seenOff` / `seenOn`
 * collect, over ALL steps, the targets whose front-most pixels the light changed in each arm; `seen` is one target in
 * both; every step with weapon pixels is pooled-controlled if `seen` (and the light changed any pixel at all) -- so a
 * target lit in OFF at one step and in ON at another marked every step. Nothing gates on it.
 */
export function controlEdgeSteps(targets: readonly number[], steps: readonly EdgeStepCounts[]): EdgeScenarioControl {
  const seenOff = new Set<number>(), seenOn = new Set<number>();
  let lightedAny = false;
  const made = steps.map((s) => {
    if (s.litOff || s.litOn) lightedAny = true;
    targets.forEach((t, j) => { if (s.frontOff[j]) seenOff.add(t); if (s.frontOn[j]) seenOn.add(t); });
    const lost = targets.some((_, j) => s.frontOff[j]! > 0 && s.frontOn[j]! === 0);
    const gained = targets.some((_, j) => s.frontOn[j]! > 0 && s.frontOff[j]! === 0);
    return { s, lost, gained };
  });
  const seen = targets.some((t) => seenOff.has(t) && seenOn.has(t));
  return {
    steps: made.map(({ s, lost, gained }) => {
      let controlledPooled = s.weaponPixels > 0;
      if (!seen || !lightedAny) controlledPooled = false;
      const controlled = s.weaponPixels > 0 && targets.some((_, j) => s.frontOff[j]! > 0 && s.frontOn[j]! > 0);
      return { controlled, controlledPooled, lost, gained,
        seenOff: targets.filter((_, j) => s.frontOff[j]! > 0), seenOn: targets.filter((_, j) => s.frontOn[j]! > 0) };
    }),
    seenOff: [...seenOff], seenOn: [...seenOn], seen, lightedAny,
  };
}

/** What the red check reads of a row: its kind and blend, the pixels beyond the control, and the step's verdict. */
export interface RedEdgeRow { kind: string; blend: string; beyondControl: number; controlled: boolean; lost: boolean; gained: boolean }

/** The red check's two bounds: `S2U_HELD_EDGE_RED_MIN` and `S2U_HELD_EDGE_RED_GAINED_MIN`. Each may RAISE its floor, never lower it. */
export interface RedEdgeBounds { differingMin: number; gainedMin: number }

/**
 * THE FLOORS, ruled before any run of the instrument (the main controller's R2372): 100 rows with a difference, 20 gained
 * rows. A bound given may raise either; a lower one, or one that is not a number, leaves the floor in force.
 */
export const RED_EDGE_DIFFERING_FLOOR = 100;
export const RED_EDGE_GAINED_FLOOR = 20;
export const RED_EDGE_BOUNDS: RedEdgeBounds = { differingMin: RED_EDGE_DIFFERING_FLOOR, gainedMin: RED_EDGE_GAINED_FLOOR };

/** The bounds IN FORCE for the bounds given: the larger of each and its floor. What the verdict gates on and the spec prints. */
export function redEdgeFloors(bounds: RedEdgeBounds): RedEdgeBounds {
  const atLeast = (given: number, floor: number): number => (Number.isNaN(given) ? floor : Math.max(given, floor));
  return { differingMin: atLeast(bounds.differingMin, RED_EDGE_DIFFERING_FLOOR), gainedMin: atLeast(bounds.gainedMin, RED_EDGE_GAINED_FLOOR) };
}

/**
 * The fixture's own schedule, as the scene that ran gives it (`heldMergeScene.ts` `EDGE_SCHEDULE`, returned in its result):
 * the scenario kinds that move, and every blend each scenario is scheduled in (named as a row names its blend). The red
 * check's REQUIRED cells are these crossed -- never the kinds and blends of whatever rows came back.
 */
export interface EdgeSchedule { movingKinds: readonly string[]; blends: readonly string[] }

/** The scenario kind the red check prints without counting. */
export const EDGE_STATIC_KIND = 'static-edge';

/** Why a static cell is printed and not counted; the cell's line carries it. */
export const EDGE_STATIC_NOTE = 'not counted: a light that does not move puts its extra receivers beyond its own reach, so the static kind cannot show this fault (the landed code showed none under a static light)';

/** One kind and blend of the red pass. `faultSeen`: the rows that are controlled and differ, or are `gained`. `counted`: a required cell. */
export interface RedEdgeCell {
  kind: string; blend: string; rows: number; controlled: number; controlledDiffering: number; gained: number; lost: number;
  faultSeen: number; counted: boolean; note: string;
}

/** The red check's verdict: its three figures over ALL rows, the bounds in force, a cell for each kind and blend, and each failure in words. */
export interface RedEdgeVerdict { rows: number; differingRows: number; gained: number; lost: number; floors: RedEdgeBounds; cells: RedEdgeCell[]; failures: string[] }

/**
 * THE RED CHECK's BAR over the rows of a pass with the landed fault injected in the merged arm. Ruled before any run so
 * no figure is chosen after it is seen, and anchored on the landed fault as an earlier probe measured it on the landed
 * code (109 rows with a difference, every differing pixel lit in ON only, none under a static light):
 *  (a) rows with a difference over ALL rows, controlled or not: at least the larger of `bounds.differingMin` and 100;
 *  (b) the sign is the fault's: `gained` rows at least the larger of `bounds.gainedMin` and 20, and strictly more
 *      `gained` rows than `lost` rows;
 *  (c) in EACH REQUIRED CELL -- every moving kind of `schedule` crossed with every blend of `schedule`, an INPUT from the
 *      fixture and never read off `rows` -- at least one row where the fault is SEEN: a row controlled at its own step
 *      that differs, or a `gained` row (the landed fault seen at a target piece). A required cell with no row at all
 *      fails like one with none where the fault is seen. A row that differs and is neither does not fill a cell; neither
 *      does a `lost` row, a controlled row that does not differ, or a row of a kind or blend the schedule does not have.
 *      A schedule with no moving kind or no blend requires nothing and so shows nothing: it fails (c) itself.
 * The static kind is PRINTED, NOT COUNTED (`EDGE_STATIC_NOTE`): no figure of it is ever a failure of (c).
 * `cells`: the static kind in each scheduled blend, then every required cell (a missing one with rows 0), then any other
 * kind and blend the rows have (not counted). `failures` is empty when the bar holds; each entry begins with its clause
 * and, for (c), names the kind and blend.
 */
export function redEdgeVerdict(rows: readonly RedEdgeRow[], bounds: RedEdgeBounds, schedule: EdgeSchedule): RedEdgeVerdict {
  const floors = redEdgeFloors(bounds);
  const differingRows = rows.filter((r) => r.beyondControl > 0).length;
  const gained = rows.filter((r) => r.gained).length, lost = rows.filter((r) => r.lost).length;
  const blends = [...new Set(schedule.blends)].sort();
  const moving = [...new Set(schedule.movingKinds)];
  const cells: RedEdgeCell[] = [];
  const cell = (kind: string, blend: string): void => {
    if (cells.some((c) => c.kind === kind && c.blend === blend)) return;
    const counted = moving.includes(kind) && blends.includes(blend);
    const rs = rows.filter((r) => r.kind === kind && r.blend === blend);
    const faultSeen = rs.filter((r) => (r.controlled && r.beyondControl > 0) || r.gained).length;
    cells.push({
      kind, blend, rows: rs.length, controlled: rs.filter((r) => r.controlled).length,
      controlledDiffering: rs.filter((r) => r.controlled && r.beyondControl > 0).length,
      gained: rs.filter((r) => r.gained).length, lost: rs.filter((r) => r.lost).length, faultSeen, counted,
      note: counted ? (faultSeen > 0 ? 'counted: the fault is seen' : rs.length === 0 ? 'counted: MISSING, a scheduled kind and blend with no row at all' : 'counted: EMPTY, no row where the fault is seen')
        : kind === EDGE_STATIC_KIND ? EDGE_STATIC_NOTE : 'not counted: not a moving kind and blend of the schedule',
    });
  };
  if (!moving.includes(EDGE_STATIC_KIND)) for (const blend of blends) cell(EDGE_STATIC_KIND, blend);
  for (const kind of moving) for (const blend of blends) cell(kind, blend);
  for (const r of [...rows].sort((x, y) => (x.kind < y.kind ? -1 : x.kind > y.kind ? 1 : x.blend < y.blend ? -1 : x.blend > y.blend ? 1 : 0))) cell(r.kind, r.blend);
  const failures: string[] = [];
  if (differingRows < floors.differingMin) {
    failures.push(`(a) rows with a difference over ALL rows, controlled or not: ${differingRows}, at least ${floors.differingMin} (the larger of S2U_HELD_EDGE_RED_MIN and the floor ${RED_EDGE_DIFFERING_FLOOR})`);
  }
  if (gained < floors.gainedMin) failures.push(`(b) gained rows (ON lit a target piece and OFF did not): ${gained}, at least ${floors.gainedMin} (the larger of S2U_HELD_EDGE_RED_GAINED_MIN and the floor ${RED_EDGE_GAINED_FLOOR})`);
  if (!(gained > lost)) failures.push(`(b) the sign is not the fault's: gained ${gained} is not greater than lost ${lost}`);
  if (moving.length === 0) failures.push('(c) the schedule names no moving kind: no cell is required, so the fault is shown nowhere');
  if (blends.length === 0) failures.push('(c) the schedule names no blend: no cell is required, so the fault is shown nowhere');
  for (const c of cells) {
    if (!c.counted || c.faultSeen > 0) continue;
    failures.push(`(c) ${c.kind} ${c.blend}: ${c.rows === 0 ? 'a scheduled kind and blend with no row at all' : 'no row where the fault is seen'} (rows ${c.rows}, controlled ${c.controlled}, controlled that differ ${c.controlledDiffering}, gained ${c.gained})`);
  }
  return { rows: rows.length, differingRows, gained, lost, floors, cells, failures };
}
