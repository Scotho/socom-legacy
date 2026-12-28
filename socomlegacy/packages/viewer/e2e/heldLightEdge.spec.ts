import { test, expect } from '@playwright/test';
import type { EdgeKind, EdgeOptions, EdgeResult, EdgeRow } from './heldMergeScene';
import { RED_EDGE_DIFFERING_FLOOR, RED_EDGE_GAINED_FLOOR, redEdgeFloors, redEdgeVerdict } from './heldEdgeCount';

/**
 * XBOX-PERF, the held-light edge instrument (product track: a test instrument; it GATES the cure's light behaviour).
 * The cure keeps each piece of a held run a member mesh on the run's own list, in no scene graph, and so an effect-light receiver
 * of its own (`src/runMembers.ts`); the
 * landed code drew a run as ONE receiver (`src/effectLights.ts` `begin()` keeps the meshes whose OWN bounds meet the
 * light's widest sphere). This counts, by place, the pixels where merge ON draws differently from merge OFF by strictly more
 * than drawing OFF twice already differs AT THAT PIXEL (`heldEdgeCount.ts`: `d > c`, never only where that noise is zero), for a light at the edge of reach (static), a moving light and a moving weapon --
 * `heldMergeScene.ts` `compareHeldEdge`.
 *
 * Prints: `HELD-EDGE` (the first row carries the renderer; then one row a weapon, run, scenario, blend and step),
 * `HELD-EDGE-GEOM`, `HELD-EDGE-AT` (each row's located pixels), `HELD-EDGE-UNTESTED`, `HELD-EDGE-TOTAL`; then the RED pass:
 * `HELD-EDGE-RED` {rows, controlledRows, controlledRowsPooled, rowsWithADifference, pixels, worstRow, controlledDifferingRows,
 * controlledDifferingRowsPooled, differingRowsAny, lost, gained}, `HELD-EDGE-RED-KIND` (one line a kind and blend) and
 * `HELD-EDGE-RED-FAIL` (one line a failure of the red check's bar). The `...Pooled` figures are the EARLIER control's (below),
 * printed beside the new rule's so one run reads both; no gate uses them.
 *
 * GATES (the normal pass, over ALL rows, controlled or not): `rowsWithADifference` at most `S2U_HELD_EDGE_ROWS_MAX` (default 0) and
 * `pixels` at most `S2U_HELD_EDGE_MAX` (default 0); the rows where OFF lit a target piece and ON did not (`lost`) or the reverse
 * (`gained`) at most `S2U_HELD_EDGE_LOST_MAX` (default 0) -- printed `HELD-EDGE-LOST` / `HELD-EDGE-GAINED`; and CONTROLLED
 * COVERAGE: at least one controlled row for each kind (static edge, moving light, moving weapon), printed `HELD-EDGE-COVER` per kind
 * and blend, a kind with none `HELD-EDGE-KIND-UNTESTED`, at most `S2U_HELD_EDGE_KIND_UNTESTED_MAX` (default 0) such kinds. The
 * all-rows and the controlled-rows figures are both printed.
 *
 * THE RED CHECK: a second pass with the landed fault injected in arm C (`injectRunFault`: the lights' refusal of every run
 * switched off -- the run offered as a receiver again -- and its member list emptied). ITS BAR IS HELD HERE, not read by eye
 * (`heldEdgeCount.ts` `redEdgeVerdict`, whose list of failures must be empty), and was ruled before any run so that no figure is
 * chosen after it is seen, anchored on the landed fault as an earlier probe measured it on the landed code (109 rows with a
 * difference, every differing pixel lit in ON only, none under a static light):
 *  (a) rows with a difference over ALL rows, controlled or not (`differingRowsAny`): at least 100, or `S2U_HELD_EDGE_RED_MIN` if larger;
 *  (b) the sign is the fault's: `gained` at least 20, or `S2U_HELD_EDGE_RED_GAINED_MIN` if larger, and greater than `lost`;
 *  (c) in each REQUIRED cell -- every MOVING kind the scene schedules (`moving-light`, `moving-weapon`) crossed with every blend it
 *      schedules, read from the run's own result (`EdgeResult.schedule`, the scene's `EDGE_SCHEDULE`), never from the rows that
 *      came back -- at least one row where the fault is seen: a row controlled at its own step that differs, or a `gained` row
 *      (the landed fault seen at a target piece). No cell empty; a scheduled cell with no row at all fails and prints with rows 0.
 * 100 AND 20 ARE FLOORS, ruled (the main controller's R2372): the environment may RAISE either, never lower it; a lower value
 * leaves the floor in force, here and in the verdict, and `HELD-EDGE-RED` prints the floors in force (`redMin`, `redGainedMin`).
 * THE STATIC KIND IS PRINTED, NOT COUNTED: a light that does not move puts its extra receivers beyond its own reach, so that kind
 * cannot show this fault (the landed code itself showed none under a static light); its `HELD-EDGE-RED-KIND` line says so.
 * The earlier floor (a count of CONTROLLED rows that differ) is withdrawn: it measured how loose the control was, not whether
 * the instrument sees the fault. `HELD-EDGE-RED-COVER` still prints the figures per kind; a weapon the fault cannot be applied to
 * prints as untested and counts for nothing.
 *
 * THE CONTROL (attributable to the TARGET piece, AT THE ROW'S OWN STEP): a row is controlled only if, at that step, in BOTH arms,
 * a pixel whose FRONT-MOST piece is a carried target (the piece the light begins on; for a moving scenario also the piece it moves
 * to; the same piece in both arms) differs between that arm's lit frame and its own unlit frame at the same pose by more than
 * OFF-twice's noise at that pixel, and the weapon has pixels at the step. Front-most is read by a ray through the pixel centre
 * against the weapon's drawn pieces (the scene has no id or depth readback). An overlapping piece cannot supply the lighting
 * change, and neither can another step: the earlier rule pooled the targets seen in each arm over ALL of a scenario's steps and
 * marked every step with weapon pixels (`controlledPooled` on each row; `controlledRowsPooled` in the totals).
 *
 * Env: `S2U_HELD_EDGE_WEAPONS=<n>` bounds the weapons (default all); `S2U_HELD_EDGE_PAIRS=<n>` the pairs a run (default 3).
 */
const num = (name: string, dflt: string): number => Number(process.env[name] ?? dflt);
const WEAPONS = num('S2U_HELD_EDGE_WEAPONS', '0');
const PAIRS = num('S2U_HELD_EDGE_PAIRS', '3');
const ROWS_MAX = num('S2U_HELD_EDGE_ROWS_MAX', '0');
const PIXELS_MAX = num('S2U_HELD_EDGE_MAX', '0');
// The red check's two floors: the environment may raise either, never lower it (`redEdgeFloors`: the larger of each and its floor).
const RED_GIVEN = { differingMin: num('S2U_HELD_EDGE_RED_MIN', String(RED_EDGE_DIFFERING_FLOOR)), gainedMin: num('S2U_HELD_EDGE_RED_GAINED_MIN', String(RED_EDGE_GAINED_FLOOR)) };
const RED_FLOORS = redEdgeFloors(RED_GIVEN);
const RED_MIN = Math.max(RED_GIVEN.differingMin, RED_EDGE_DIFFERING_FLOOR);
const RED_GAINED_MIN = Math.max(RED_GIVEN.gainedMin, RED_EDGE_GAINED_FLOOR);
const LOST_MAX = num('S2U_HELD_EDGE_LOST_MAX', '0');
const KIND_UNTESTED_MAX = num('S2U_HELD_EDGE_KIND_UNTESTED_MAX', '0');
const KINDS: EdgeKind[] = ['static-edge', 'moving-light', 'moving-weapon'];

test('held light edge: merged (ON) against unmerged (OFF) under a light at the edge of reach, moving, and a moving weapon', async ({ page }) => {
  test.setTimeout(180 * 60_000);
  expect([WEAPONS, PAIRS, ROWS_MAX, PIXELS_MAX, RED_MIN, RED_GAINED_MIN, LOST_MAX, KIND_UNTESTED_MAX].every(Number.isFinite) && WEAPONS >= 0 && PAIRS >= 1 && ROWS_MAX >= 0 && PIXELS_MAX >= 0 && RED_MIN >= RED_EDGE_DIFFERING_FLOOR && RED_GAINED_MIN >= RED_EDGE_GAINED_FLOOR && RED_FLOORS.differingMin === RED_MIN && RED_FLOORS.gainedMin === RED_GAINED_MIN && LOST_MAX >= 0 && KIND_UNTESTED_MAX >= 0,
    'S2U_HELD_EDGE_WEAPONS, _PAIRS, _ROWS_MAX, _MAX, _RED_MIN, _RED_GAINED_MIN, _LOST_MAX and _KIND_UNTESTED_MAX are numbers, and the red floors in force are at least 100 and 20').toBe(true);
  await page.route(/\/__held-light-edge(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('/__held-light-edge?renderer=xbox');
  const run = (fault: boolean): Promise<EdgeResult> => page.evaluate(async (o) => {
    const path = '/e2e/heldMergeScene.ts';
    const fixture = await import(/* @vite-ignore */ path) as { compareHeldEdge: (o: EdgeOptions) => Promise<EdgeResult> };
    return fixture.compareHeldEdge(o);
  }, { weapons: WEAPONS, pairs: PAIRS, fault } satisfies EdgeOptions);
  const summary = (result: EdgeResult): { all: EdgeRow[]; allWithDiff: EdgeRow[]; allPixels: number; controlled: EdgeRow[]; withDiff: EdgeRow[]; pixels: number; pooled: EdgeRow[]; pooledWithDiff: EdgeRow[]; worstRow: unknown; lost: EdgeRow[]; gained: EdgeRow[] } => {
    const all = result.rows;
    const allWithDiff = all.filter((r) => r.beyondControl > 0);
    const controlled = all.filter((r: EdgeRow) => r.controlled);
    const withDiff = controlled.filter((r) => r.beyondControl > 0);
    // The earlier, pooled control: printed beside the new rule's figures, never gated on.
    const pooled = all.filter((r: EdgeRow) => r.controlledPooled);
    const pooledWithDiff = pooled.filter((r) => r.beyondControl > 0);
    const worst = withDiff.reduce<EdgeRow | null>((w, r) => (!w || r.beyondControl > w.beyondControl ? r : w), null);
    return { all, allWithDiff, allPixels: all.reduce((n, r) => n + r.beyondControl, 0), controlled, withDiff, pixels: controlled.reduce((n, r) => n + r.beyondControl, 0), pooled, pooledWithDiff,
      worstRow: worst && { weapon: worst.weapon, run: worst.run, scenario: worst.scenario, blend: worst.blend, step: worst.step, beyondControl: worst.beyondControl, largestLevel: worst.largestLevel },
      lost: all.filter((r) => r.lost), gained: all.filter((r) => r.gained) };
  };
  /** Per kind and blend: the rows, the controlled rows and the controlled rows that differ. */
  const coverage = (result: EdgeResult): { kind: EdgeKind; blend: string; controlled: number; rows: number; controlledDiffering: number }[] => {
    const out: { kind: EdgeKind; blend: string; controlled: number; rows: number; controlledDiffering: number }[] = [];
    for (const kind of KINDS) {
      for (const blend of [...new Set(result.rows.filter((r) => r.kind === kind).map((r) => r.blend))].sort()) {
        const rs = result.rows.filter((r) => r.kind === kind && r.blend === blend);
        out.push({ kind, blend, rows: rs.length, controlled: rs.filter((r) => r.controlled).length, controlledDiffering: rs.filter((r) => r.controlled && r.beyondControl > 0).length });
      }
    }
    return out;
  };
  const kindsUntested = (cover: ReturnType<typeof coverage>): EdgeKind[] => KINDS.filter((k) => !cover.some((c) => c.kind === k && c.controlled > 0));

  const result = await run(false);
  console.log('HELD-EDGE', JSON.stringify(result.header));
  for (const g of result.geoms) console.log('HELD-EDGE-GEOM', JSON.stringify(g));
  for (const r of result.rows) console.log('HELD-EDGE', JSON.stringify(r));
  for (const a of result.ats) console.log('HELD-EDGE-AT', JSON.stringify(a));
  for (const u of result.untested) console.log('HELD-EDGE-UNTESTED', JSON.stringify(u));
  const real = summary(result);
  const cover = coverage(result);
  for (const c of cover) console.log('HELD-EDGE-COVER', JSON.stringify(c));
  const untestedKinds = kindsUntested(cover);
  for (const kind of untestedKinds) console.log('HELD-EDGE-KIND-UNTESTED', JSON.stringify({ kind, rows: result.rows.filter((r) => r.kind === kind).length }));
  const brief = (r: EdgeRow): unknown => ({ weapon: r.weapon, run: r.run, scenario: r.scenario, blend: r.blend, step: r.step, targets: r.targets, targetFrontOff: r.targetFrontOff, targetFrontOn: r.targetFrontOn });
  for (const r of real.lost) console.log('HELD-EDGE-LOST', JSON.stringify(brief(r)));
  for (const r of real.gained) console.log('HELD-EDGE-GAINED', JSON.stringify(brief(r)));
  console.log('HELD-EDGE-TOTAL', JSON.stringify({
    rows: result.rows.length, controlledRows: real.controlled.length, controlledRowsPooled: real.pooled.length,
    rowsWithADifference: real.allWithDiff.length, pixels: real.allPixels,
    controlledRowsWithADifference: real.withDiff.length, controlledRowsWithADifferencePooled: real.pooledWithDiff.length, controlledPixels: real.pixels,
    lost: real.lost.length, gained: real.gained.length, kindsUntested: untestedKinds,
    worstRow: real.worstRow, weaponsWithARun: result.weaponsWithARun, untested: result.untested.length,
  }));

  // THE RED CHECK: the landed fault injected in arm C; the instrument must see it. Its bar is `redEdgeVerdict`'s (a), (b)
  // and (c), over ALL rows. The static kind is printed and NOT counted: a light that does not move puts its extra receivers
  // beyond its own reach, so that kind cannot show this fault (the landed code itself showed none under a static light).
  const red = await run(true);
  for (const u of red.untested) console.log('HELD-EDGE-RED-UNTESTED', JSON.stringify(u));
  const r = summary(red);
  const redCover = coverage(red);
  for (const c of redCover) console.log('HELD-EDGE-RED-COVER', JSON.stringify(c));
  console.log('HELD-EDGE-RED', JSON.stringify({
    rows: red.rows.length, controlledRows: r.controlled.length, controlledRowsPooled: r.pooled.length, rowsWithADifference: r.withDiff.length, pixels: r.pixels,
    worstRow: r.worstRow, controlledDifferingRows: r.withDiff.length, controlledDifferingRowsPooled: r.pooledWithDiff.length, differingRowsAny: r.allWithDiff.length,
    lost: r.lost.length, gained: r.gained.length, weaponsWithARun: red.weaponsWithARun, untested: red.untested.length,
    redMin: RED_MIN, redGainedMin: RED_GAINED_MIN, redMinFloor: RED_EDGE_DIFFERING_FLOOR, redGainedMinFloor: RED_EDGE_GAINED_FLOOR,
    redMinGiven: RED_GIVEN.differingMin, redGainedMinGiven: RED_GIVEN.gainedMin, schedule: red.schedule,
  }));
  // The required cells are the schedule the scene that just ran returns (its own constants), not the rows' kinds and blends.
  const verdict = redEdgeVerdict(red.rows, { differingMin: RED_MIN, gainedMin: RED_GAINED_MIN }, red.schedule);
  for (const c of verdict.cells) {
    console.log('HELD-EDGE-RED-KIND', JSON.stringify({ kind: c.kind, blend: c.blend, rows: c.rows, controlledRows: c.controlled, controlledDifferingRows: c.controlledDiffering,
      gained: c.gained, lost: c.lost, rowsWhereTheFaultIsSeen: c.faultSeen, counted: c.counted, note: c.note }));
  }
  for (const f of verdict.failures) console.log('HELD-EDGE-RED-FAIL', JSON.stringify(f));

  expect(result.rows.length, 'rows that ran').toBeGreaterThan(0);
  expect(real.allWithDiff.length, 'ALL rows where ON differs from OFF by more than OFF-twice differs at the pixel, at most S2U_HELD_EDGE_ROWS_MAX').toBeLessThanOrEqual(ROWS_MAX);
  expect(real.allPixels, 'pixels (all rows) where ON differs from OFF by more than OFF-twice differs at the pixel, at most S2U_HELD_EDGE_MAX').toBeLessThanOrEqual(PIXELS_MAX);
  expect(real.lost.length + real.gained.length, 'rows where OFF lit a target piece and ON did not (lost) or the reverse (gained), at most S2U_HELD_EDGE_LOST_MAX').toBeLessThanOrEqual(LOST_MAX);
  expect(untestedKinds.length, `scenario kinds with no row controlled at its own step (${untestedKinds.join(', ') || 'none'}), at most S2U_HELD_EDGE_KIND_UNTESTED_MAX`).toBeLessThanOrEqual(KIND_UNTESTED_MAX);
  expect(verdict.failures, 'RED CHECK, the landed fault injected: (a) rows with a difference over ALL rows at least 100 (S2U_HELD_EDGE_RED_MIN may raise it); (b) gained at least 20 (S2U_HELD_EDGE_RED_GAINED_MIN may raise it) and greater than lost; (c) a row where the fault is seen in each scheduled moving kind and blend').toEqual([]);
});
