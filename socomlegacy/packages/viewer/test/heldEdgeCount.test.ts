import { describe, expect, it } from 'vitest';
import { controlEdgeSteps, countEdgePixel, edgeLevel, edgePixelCounts, redEdgeFloors, redEdgeVerdict, RED_EDGE_BOUNDS, RED_EDGE_DIFFERING_FLOOR, RED_EDGE_GAINED_FLOOR, type EdgePixelCounts, type EdgeSchedule, type EdgeStepCounts, type RedEdgeBounds, type RedEdgeRow } from '../e2e/heldEdgeCount';

// XBOX-PERF, the held-light edge instrument's counting (product track: a test instrument with no original). Two rules:
// a pixel is BEYOND THE CONTROL when merge ON differs from merge OFF by strictly more than OFF differs from OFF drawn
// again at that pixel (`d > c`), never only where that noise is exactly zero; and a step is CONTROLLED only if AT THAT
// STEP one target piece is seen lit in both arms, never by a target pooled over the scenario's other steps.

/** Counts the pixels given as [d, c, offLevel, onLevel], the pixel's index its place in the list. */
function count(pixels: readonly (readonly [number, number, number, number])[]): EdgePixelCounts {
  const n = edgePixelCounts();
  pixels.forEach(([d, c, offLevel, onLevel], px) => countEdgePixel(n, px, d, c, offLevel, onLevel));
  return n;
}
/** A step with weapon pixels where the light changed `frontOff[j]` / `frontOn[j]` front-most pixels of target j. */
function step(frontOff: number[], frontOn: number[], weaponPixels = 100): EdgeStepCounts {
  const lit = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
  return { weaponPixels, litOff: lit(frontOff), litOn: lit(frontOn), frontOff, frontOn };
}
const DARK = (): EdgeStepCounts => step([0, 0], [0, 0]);

describe('the edge instrument: the level between two frames at a pixel', () => {
  it('is the largest channel difference, the fourth byte left out', () => {
    const x = new Uint8Array([0, 0, 0, 0, 10, 250, 30, 255]), y = new Uint8Array([0, 0, 0, 0, 12, 50, 29, 0]);
    expect(edgeLevel(x, y, 0)).toBe(0);
    expect(edgeLevel(x, y, 4)).toBe(200);
    expect(edgeLevel(y, x, 4)).toBe(200);
  });
});

describe('the edge instrument: a pixel beyond the control', () => {
  it('counts a pixel where ON differs by 200 and OFF-twice by 1', () => {
    const n = count([[200, 1, 0, 0]]);
    expect(n.beyond).toEqual([0]);
    expect(n.largest).toBe(200);
  });
  it('does not count a difference equal to the noise', () => {
    const n = count([[1, 1, 0, 0]]);
    expect(n.beyond).toEqual([]);
    expect(n.largest).toBe(0);
  });
  it('counts a difference one level over the noise', () => {
    expect(count([[2, 1, 0, 0]]).beyond).toEqual([0]);
  });
  it('never counts a pixel ON does not differ at', () => {
    expect(count([[0, 0, 0, 0], [0, 1, 0, 0], [0, 200, 0, 0]]).beyond).toEqual([]);
  });
  it('counts a difference over no noise, as before', () => {
    const n = count([[5, 0, 0, 0]]);
    expect(n.beyond).toEqual([0]);
    expect(n.largest).toBe(5);
  });
  it('largest is the largest d among the counted pixels only', () => {
    const n = count([[5, 0, 0, 0], [200, 1, 0, 0], [3, 2, 0, 0], [250, 250, 0, 0], [40, 90, 0, 0]]);
    expect(n.beyond).toEqual([0, 1, 2]);
    expect(n.largest).toBe(200);
  });
  it('keeps the raw figures: every pixel with noise, every pixel that differs', () => {
    const n = count([[5, 0, 0, 0], [200, 1, 0, 0], [1, 1, 0, 0], [0, 3, 0, 0], [0, 0, 0, 0]]);
    expect(n.control).toBe(3);
    expect(n.differing).toBe(3);
  });
});

describe('the edge instrument: lit in one arm only, under noise', () => {
  it('counts a pixel ON lit beyond the noise and OFF did not', () => {
    const n = count([[60, 1, 0, 60]]);
    expect(n.onOnly).toBe(1);
    expect(n.offOnly).toBe(0);
  });
  it('counts a pixel OFF lit beyond the noise and ON did not', () => {
    const n = count([[60, 1, 60, 0]]);
    expect(n.offOnly).toBe(1);
    expect(n.onOnly).toBe(0);
  });
  it('a change no larger than the noise is not lit: OFF within the noise, ON beyond it, is ON only', () => {
    const n = count([[59, 1, 1, 60]]);
    expect(n.onOnly).toBe(1);
    expect(n.offOnly).toBe(0);
  });
  it('counts neither where both arms are lit beyond the noise, or neither is', () => {
    const n = count([[0, 1, 60, 60], [0, 1, 1, 1], [0, 1, 0, 0]]);
    expect(n.onOnly).toBe(0);
    expect(n.offOnly).toBe(0);
  });
  it('with no noise, counts as before', () => {
    const n = count([[60, 0, 0, 60], [60, 0, 60, 0], [0, 0, 60, 60]]);
    expect(n.onOnly).toBe(1);
    expect(n.offOnly).toBe(1);
  });
});

describe('the edge instrument: the control, step by step', () => {
  const targets = [3, 4];
  it('a target seen in OFF at one step and in ON at another controls no step', () => {
    const steps = [DARK(), DARK(), step([7, 0], [0, 0]), DARK(), step([0, 0], [9, 0]), DARK()];
    const r = controlEdgeSteps(targets, steps);
    expect(r.steps.map((s) => s.controlled)).toEqual([false, false, false, false, false, false]);
    // What today's pooled rule gives: every step, the target having been seen in each arm somewhere in the scenario.
    expect(r.steps.map((s) => s.controlledPooled)).toEqual([true, true, true, true, true, true]);
    expect(r.steps.map((s) => s.lost)).toEqual([false, false, true, false, false, false]);
    expect(r.steps.map((s) => s.gained)).toEqual([false, false, false, false, true, false]);
  });
  it('the same target in both arms at step k controls step k and no other', () => {
    const steps = [DARK(), step([0, 5], [0, 6]), DARK(), DARK()];
    const r = controlEdgeSteps(targets, steps);
    expect(r.steps.map((s) => s.controlled)).toEqual([false, true, false, false]);
    expect(r.steps.map((s) => s.controlledPooled)).toEqual([true, true, true, true]);
    expect(r.steps[1]!.seenOff).toEqual([4]);
    expect(r.steps[1]!.seenOn).toEqual([4]);
    expect(r.steps[0]!.seenOff).toEqual([]);
    expect(r.steps[0]!.seenOn).toEqual([]);
  });
  it('two targets, one seen in each arm at the same step, do not control it', () => {
    const r = controlEdgeSteps(targets, [step([5, 0], [0, 6])]);
    expect(r.steps[0]!.controlled).toBe(false);
    expect(r.steps[0]!.controlledPooled).toBe(false);
    expect(r.steps[0]!.lost).toBe(true);
    expect(r.steps[0]!.gained).toBe(true);
    expect(r.steps[0]!.seenOff).toEqual([3]);
    expect(r.steps[0]!.seenOn).toEqual([4]);
  });
  it('a step with no weapon pixels is never controlled', () => {
    const r = controlEdgeSteps(targets, [step([5, 0], [6, 0], 0), step([5, 0], [6, 0])]);
    expect(r.steps.map((s) => s.controlled)).toEqual([false, true]);
    expect(r.steps.map((s) => s.controlledPooled)).toEqual([false, true]);
  });
  it('lost and gained are read at the step, a controlled step included', () => {
    const r = controlEdgeSteps(targets, [step([5, 2], [6, 0]), step([5, 0], [6, 1]), step([5, 2], [6, 1])]);
    expect(r.steps.map((s) => s.controlled)).toEqual([true, true, true]);
    expect(r.steps.map((s) => s.lost)).toEqual([true, false, false]);
    expect(r.steps.map((s) => s.gained)).toEqual([false, true, false]);
  });
  it('a scenario the light changed nothing in controls nothing, under either rule', () => {
    const r = controlEdgeSteps(targets, [DARK(), DARK()]);
    expect(r.steps.map((s) => s.controlled)).toEqual([false, false]);
    expect(r.steps.map((s) => s.controlledPooled)).toEqual([false, false]);
    expect(r.steps.map((s) => s.lost || s.gained)).toEqual([false, false]);
  });
});

// THE RED CHECK's BAR (R2372, its (c) as amended by R2373; ruled before any run, anchored on the landed fault as an
// earlier probe measured it: 109 rows with a difference, every pixel lit in ON only, none under a static light). With
// the fault injected: (a) at least 100 rows with a difference over ALL rows; (b) `gained` at least 20 and greater than
// `lost`; (c) in each moving kind and each blend one row where the fault is SEEN -- controlled and differing, or gained.
// The static kind is printed, never counted.
const row = (kind: string, blend: string, o: Partial<RedEdgeRow> = {}): RedEdgeRow => ({ kind, blend, beyondControl: 0, controlled: false, lost: false, gained: false, ...o });
const many = (n: number, kind: string, blend: string, o: Partial<RedEdgeRow> = {}): RedEdgeRow[] => Array.from({ length: n }, () => row(kind, blend, o));
const MOVING_CELLS: [string, string][] = [['moving-light', '0x44'], ['moving-light', '0x48'], ['moving-weapon', '0x44'], ['moving-weapon', '0x48']];
/** The fixture's schedule as the scene gives it (`heldMergeScene.ts` `EDGE_BLENDS` in its own order, its moving kinds). */
const SCHEDULE: EdgeSchedule = { movingKinds: ['moving-light', 'moving-weapon'], blends: ['0x48', '0x44'] };
const verdictOf = (rows: readonly RedEdgeRow[], bounds: RedEdgeBounds = RED_EDGE_BOUNDS, schedule: EdgeSchedule = SCHEDULE) => redEdgeVerdict(rows, bounds, schedule);
/**
 * A red pass: one controlled differing row in each of `cells`; `gained` differing gained rows in `gainedIn`; `lost`
 * differing lost rows in moving-weapon 0x44; `plain` rows that differ and are neither controlled nor gained in
 * moving-light 0x44; and the static kind with rows that do not differ. The defaults: 4 + 33 + 6 + 76 = 119 differing.
 */
function redPass(o: { plain?: number; gained?: number; lost?: number; cells?: [string, string][]; gainedIn?: [string, string] } = {}): RedEdgeRow[] {
  const [gk, gb] = o.gainedIn ?? ['moving-light', '0x48'];
  return [
    ...(o.cells ?? MOVING_CELLS).map(([kind, blend]) => row(kind, blend, { beyondControl: 12, controlled: true })),
    ...many(o.gained ?? 33, gk, gb, { beyondControl: 9, gained: true }),
    ...many(o.lost ?? 6, 'moving-weapon', '0x44', { beyondControl: 9, lost: true }),
    ...many(o.plain ?? 76, 'moving-light', '0x44', { beyondControl: 3 }),
    ...many(8, 'static-edge', '0x44'), ...many(8, 'static-edge', '0x48', { controlled: true }),
  ];
}
const cellOf = (v: ReturnType<typeof redEdgeVerdict>, kind: string, blend: string) => v.cells.find((c) => c.kind === kind && c.blend === blend)!;

describe('the edge instrument: the red check\'s verdict', () => {
  it('the bounds\' defaults are the ruled ones: 100 differing rows, 20 gained', () => {
    expect(RED_EDGE_BOUNDS).toEqual({ differingMin: 100, gainedMin: 20 });
  });
  it('passes 119 differing rows, gained 33, lost 6, a controlled differing row in each moving kind and blend, none in the static kind', () => {
    const v = verdictOf(redPass());
    expect(v.failures).toEqual([]);
    expect({ rows: v.rows, differingRows: v.differingRows, gained: v.gained, lost: v.lost }).toEqual({ rows: 135, differingRows: 119, gained: 33, lost: 6 });
    expect(v.cells.filter((c) => c.counted).map((c) => [c.kind, c.blend])).toEqual(MOVING_CELLS);
    expect(v.cells.filter((c) => c.counted).every((c) => c.faultSeen > 0)).toBe(true);
  });
  it('(a) fails 99 differing rows over all rows, and passes 100', () => {
    const v = verdictOf(redPass({ plain: 56 }));
    expect(v.differingRows).toBe(99);
    expect(v.failures).toHaveLength(1);
    expect(v.failures[0]).toMatch(/^\(a\).*\b99\b.*at least 100/);
    expect(verdictOf(redPass({ plain: 57 })).failures).toEqual([]);
  });
  it('(a) counts a differing row whether controlled or not, and never a row that does not differ', () => {
    const v = verdictOf([...many(60, 'moving-light', '0x48', { beyondControl: 1 }), ...many(40, 'static-edge', '0x48', { beyondControl: 1, controlled: true }), ...many(50, 'moving-light', '0x48', { controlled: true, gained: true })]);
    expect(v.differingRows).toBe(100);
    expect(v.failures.some((f) => f.startsWith('(a)'))).toBe(false);
  });
  it('(b) fails gained 19, and passes gained 20', () => {
    const v = verdictOf(redPass({ gained: 19, plain: 90 }));
    expect(v.differingRows).toBe(119);
    expect(v.failures).toHaveLength(1);
    expect(v.failures[0]).toMatch(/^\(b\).*gained.*\b19\b.*at least 20/);
    expect(verdictOf(redPass({ gained: 20, plain: 89 })).failures).toEqual([]);
  });
  it('(b) fails gained 20 and lost 25: the sign is not the fault\'s; and gained equal to lost', () => {
    const v = verdictOf(redPass({ gained: 20, lost: 25, plain: 70 }));
    expect(v.failures).toHaveLength(1);
    expect(v.failures[0]).toMatch(/^\(b\).*gained 20.*not greater than.*lost 25/);
    const even = verdictOf(redPass({ gained: 20, lost: 20, plain: 75 }));
    expect(even.failures).toHaveLength(1);
    expect(even.failures[0]).toMatch(/^\(b\).*gained 20.*not greater than.*lost 20/);
  });
  it('(c) fails a moving kind and blend with neither a controlled differing row nor a gained row, and names the cell', () => {
    const v = verdictOf([...redPass({ cells: MOVING_CELLS.filter(([k, b]) => !(k === 'moving-weapon' && b === '0x48')) }), ...many(3, 'moving-weapon', '0x48')]);
    expect(v.failures).toHaveLength(1);
    expect(v.failures[0]).toMatch(/^\(c\).*moving-weapon.*0x48/);
    expect(cellOf(v, 'moving-weapon', '0x48')).toMatchObject({ rows: 3, controlled: 0, controlledDiffering: 0, gained: 0, faultSeen: 0, counted: true });
  });
  it('(c) fails a moving kind with no row at all in a blend the run has', () => {
    const v = verdictOf(redPass({ cells: MOVING_CELLS.filter(([k, b]) => !(k === 'moving-weapon' && b === '0x48')) }));
    expect(v.failures).toHaveLength(1);
    expect(v.failures[0]).toMatch(/^\(c\).*moving-weapon.*0x48/);
    expect(cellOf(v, 'moving-weapon', '0x48')).toMatchObject({ rows: 0, faultSeen: 0, counted: true });
  });
  it('(c) passes a moving cell with no controlled differing row but one gained row', () => {
    const v = verdictOf([...redPass({ cells: MOVING_CELLS.filter(([k, b]) => !(k === 'moving-weapon' && b === '0x48')) }), row('moving-weapon', '0x48', { gained: true })]);
    expect(v.failures).toEqual([]);
    expect(cellOf(v, 'moving-weapon', '0x48')).toMatchObject({ controlledDiffering: 0, gained: 1, faultSeen: 1 });
  });
  it('(c) passes a moving cell with a controlled differing row and no gained row', () => {
    const v = verdictOf(redPass());
    expect(v.failures).toEqual([]);
    expect(cellOf(v, 'moving-weapon', '0x44')).toMatchObject({ controlledDiffering: 1, gained: 0, lost: 6, faultSeen: 1 });
  });
  it('(c) a row that differs but is neither controlled nor gained does not fill a cell; nor a controlled row that does not differ; nor a lost row', () => {
    const v = verdictOf([
      ...redPass({ cells: MOVING_CELLS.filter(([k, b]) => !(k === 'moving-weapon' && b === '0x48')) }),
      ...many(5, 'moving-weapon', '0x48', { beyondControl: 200 }), ...many(5, 'moving-weapon', '0x48', { controlled: true }),
      ...many(2, 'moving-weapon', '0x48', { beyondControl: 7, lost: true }),
    ]);
    expect(v.failures.filter((f) => f.startsWith('(c)'))).toHaveLength(1);
    expect(v.failures.find((f) => f.startsWith('(c)'))).toMatch(/moving-weapon.*0x48/);
    expect(cellOf(v, 'moving-weapon', '0x48')).toMatchObject({ rows: 12, controlled: 5, controlledDiffering: 0, gained: 0, lost: 2, faultSeen: 0 });
  });
  it('(c) a row that is both controlled, differing and gained is one row where the fault is seen', () => {
    const v = verdictOf([...redPass(), row('moving-light', '0x44', { beyondControl: 4, controlled: true, gained: true })]);
    expect(cellOf(v, 'moving-light', '0x44')).toMatchObject({ controlledDiffering: 2, gained: 1, faultSeen: 2 });
  });
  it('the static kind with none is never a failure: printed, not counted, and its line says why', () => {
    const v = verdictOf(redPass());
    const statics = v.cells.filter((c) => c.kind === 'static-edge');
    expect(statics.map((c) => c.blend)).toEqual(['0x44', '0x48']);
    expect(statics.every((c) => !c.counted && c.faultSeen === 0)).toBe(true);
    expect(statics.every((c) => /not counted/.test(c.note) && /does not move/.test(c.note))).toBe(true);
    expect(v.failures).toEqual([]);
    // With no static row at all, and with static rows where the fault IS seen: still no failure, still not counted.
    expect(verdictOf(redPass().filter((r) => r.kind !== 'static-edge')).failures).toEqual([]);
    const seen = verdictOf([...redPass(), row('static-edge', '0x44', { beyondControl: 2, controlled: true })]);
    expect(seen.failures).toEqual([]);
    expect(cellOf(seen, 'static-edge', '0x44')).toMatchObject({ controlledDiffering: 1, faultSeen: 1, counted: false });
  });
  it('a static row where the fault is seen fills no moving cell', () => {
    const v = verdictOf([...redPass({ cells: MOVING_CELLS.filter(([k, b]) => !(k === 'moving-light' && b === '0x44')) }), ...many(4, 'static-edge', '0x44', { beyondControl: 2, controlled: true, gained: true })]);
    expect(v.failures.filter((f) => f.startsWith('(c)'))).toHaveLength(1);
    expect(v.failures.find((f) => f.startsWith('(c)'))).toMatch(/moving-light.*0x44/);
  });
  it('a pass with no rows fails all three, a failure for EVERY required cell of the schedule', () => {
    const v = verdictOf([]);
    expect(v.failures.filter((f) => f.startsWith('(a)'))).toHaveLength(1);
    expect(v.failures.filter((f) => f.startsWith('(b)'))).toHaveLength(2);
    expect(v.failures.filter((f) => f.startsWith('(c)')).map((f) => /^\(c\) (\S+) (\S+):/.exec(f)!.slice(1, 3))).toEqual(MOVING_CELLS);
    expect(v.cells.filter((c) => c.counted).map((c) => [c.kind, c.blend, c.rows])).toEqual(MOVING_CELLS.map(([k, b]) => [k, b, 0]));
  });
});

// FAULT A (C35): the REQUIRED cells are an input, the fixture's own schedule -- every moving kind the scene schedules
// crossed with every scheduled blend -- never read off the rows the verdict is given.
describe('the edge instrument: the red check\'s required cells are the schedule\'s, not the rows\'', () => {
  const cFailures = (v: ReturnType<typeof redEdgeVerdict>): string[][] => v.failures.filter((f) => f.startsWith('(c)')).map((f) => /^\(c\) (\S+) (\S+):/.exec(f)!.slice(1, 3));
  it('one blend\'s rows removed entirely: fails (c) naming that blend\'s cell in each moving kind, printed with rows 0', () => {
    const rows = redPass({ gainedIn: ['moving-light', '0x44'] }).filter((r) => r.blend !== '0x48');
    const v = verdictOf(rows);
    expect({ differingRows: v.differingRows, gained: v.gained, lost: v.lost }).toEqual({ differingRows: 117, gained: 33, lost: 6 });
    expect(v.failures.filter((f) => !f.startsWith('(c)'))).toEqual([]);
    expect(cFailures(v)).toEqual([['moving-light', '0x48'], ['moving-weapon', '0x48']]);
    expect(cellOf(v, 'moving-light', '0x48')).toMatchObject({ rows: 0, faultSeen: 0, counted: true });
    expect(cellOf(v, 'moving-weapon', '0x48')).toMatchObject({ rows: 0, faultSeen: 0, counted: true });
    expect(cellOf(v, 'static-edge', '0x48')).toMatchObject({ rows: 0, counted: false });
  });
  it('one moving kind removed entirely: fails (c) naming both of its cells', () => {
    const v = verdictOf(redPass().filter((r) => r.kind !== 'moving-weapon'));
    expect(v.failures.filter((f) => !f.startsWith('(c)'))).toEqual([]);
    expect(cFailures(v)).toEqual([['moving-weapon', '0x44'], ['moving-weapon', '0x48']]);
    expect(cellOf(v, 'moving-weapon', '0x44')).toMatchObject({ rows: 0, counted: true });
  });
  it('a row of an UNSCHEDULED blend does not fill a required cell: printed, not counted', () => {
    const rows = [...redPass({ gainedIn: ['moving-light', '0x44'] }).filter((r) => r.blend !== '0x48'),
      row('moving-light', '0x4c', { beyondControl: 12, controlled: true }), row('moving-weapon', '0x4c', { gained: true })];
    const v = verdictOf(rows);
    expect(cFailures(v)).toEqual([['moving-light', '0x48'], ['moving-weapon', '0x48']]);
    expect(cellOf(v, 'moving-light', '0x4c')).toMatchObject({ rows: 1, faultSeen: 1, counted: false });
    expect(cellOf(v, 'moving-weapon', '0x4c').note).toMatch(/not counted/);
  });
  it('a row of an UNSCHEDULED kind does not fill a required cell', () => {
    const v = verdictOf([...redPass().filter((r) => r.kind !== 'moving-weapon'), ...many(4, 'moving-other', '0x44', { gained: true }), ...many(4, 'moving-other', '0x48', { gained: true })]);
    expect(cFailures(v)).toEqual([['moving-weapon', '0x44'], ['moving-weapon', '0x48']]);
    expect(cellOf(v, 'moving-other', '0x44')).toMatchObject({ rows: 4, counted: false });
  });
  it('the required cells follow the schedule given: a third scheduled moving kind or blend is required too', () => {
    expect(cFailures(verdictOf(redPass(), RED_EDGE_BOUNDS, { movingKinds: ['moving-light', 'moving-weapon', 'moving-both'], blends: ['0x48', '0x44'] })))
      .toEqual([['moving-both', '0x44'], ['moving-both', '0x48']]);
    expect(cFailures(verdictOf(redPass(), RED_EDGE_BOUNDS, { movingKinds: ['moving-light', 'moving-weapon'], blends: ['0x48', '0x44', '0x4c'] })))
      .toEqual([['moving-light', '0x4c'], ['moving-weapon', '0x4c']]);
  });
  it('a schedule with no moving kind, or with no blend, fails (c): nothing required is nothing shown', () => {
    expect(verdictOf(redPass(), RED_EDGE_BOUNDS, { movingKinds: [], blends: ['0x48', '0x44'] }).failures).toEqual([expect.stringMatching(/^\(c\).*schedule.*no moving kind/)]);
    expect(verdictOf(redPass(), RED_EDGE_BOUNDS, { movingKinds: ['moving-light', 'moving-weapon'], blends: [] }).failures).toEqual([expect.stringMatching(/^\(c\).*schedule.*no blend/)]);
  });
});

// FAULT B (C35): 100 and 20 are FLOORS, ruled (R2372): a bound given may RAISE either, never lower it.
describe('the edge instrument: the red check\'s floors', () => {
  it('the floors are the ruled ones, and the default bounds are the floors', () => {
    expect([RED_EDGE_DIFFERING_FLOOR, RED_EDGE_GAINED_FLOOR]).toEqual([100, 20]);
    expect(RED_EDGE_BOUNDS).toEqual({ differingMin: RED_EDGE_DIFFERING_FLOOR, gainedMin: RED_EDGE_GAINED_FLOOR });
  });
  it('bounds 52 and 12 on a pass of 52 differing rows and 12 gained: FAILS (a) and (b) at the floors', () => {
    const rows = redPass({ gained: 12, plain: 30 });
    const v = verdictOf(rows, { differingMin: 52, gainedMin: 12 });
    expect({ differingRows: v.differingRows, gained: v.gained }).toEqual({ differingRows: 52, gained: 12 });
    expect(v.failures).toHaveLength(2);
    expect(v.failures[0]).toMatch(/^\(a\).*\b52\b.*at least 100/);
    expect(v.failures[1]).toMatch(/^\(b\).*gained.*\b12\b.*at least 20/);
    expect(verdictOf(rows, { differingMin: 0, gainedMin: 0 }).failures).toEqual(v.failures);
    expect(verdictOf(rows, { differingMin: -5, gainedMin: Number.NaN }).failures).toEqual(v.failures);
    expect(verdictOf(rows).failures).toEqual(v.failures);
  });
  it('bounds 150 and 30 on a pass of 119 and 33: FAILS (a), the raised floor bites; 150 and 40 fail (b) too; the defaults pass it', () => {
    const v = verdictOf(redPass(), { differingMin: 150, gainedMin: 30 });
    expect(v.failures).toHaveLength(1);
    expect(v.failures[0]).toMatch(/^\(a\).*\b119\b.*at least 150/);
    expect(v.floors).toEqual({ differingMin: 150, gainedMin: 30 });
    const both = verdictOf(redPass(), { differingMin: 150, gainedMin: 40 });
    expect(both.failures).toHaveLength(2);
    expect(both.failures[1]).toMatch(/^\(b\).*gained.*\b33\b.*at least 40/);
    expect(verdictOf(redPass(), { differingMin: 119, gainedMin: 33 }).failures).toEqual([]);
    expect(verdictOf(redPass(), { differingMin: 120, gainedMin: 33 }).failures).toHaveLength(1);
    expect(verdictOf(redPass()).failures).toEqual([]);
  });
  it('the floors in force: the larger of the bound given and the floor', () => {
    expect(redEdgeFloors({ differingMin: 52, gainedMin: 12 })).toEqual({ differingMin: 100, gainedMin: 20 });
    expect(redEdgeFloors({ differingMin: 150, gainedMin: 12 })).toEqual({ differingMin: 150, gainedMin: 20 });
    expect(redEdgeFloors({ differingMin: Number.NaN, gainedMin: 30 })).toEqual({ differingMin: 100, gainedMin: 30 });
  });
});
