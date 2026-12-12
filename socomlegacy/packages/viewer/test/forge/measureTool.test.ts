import { describe, expect, it } from 'vitest';
import { Box3, Vector2, Vector3 } from 'three';
import { angleOf, areaWords, axisLockForKey, boxCandidates, chooseSnap, closestOnAxis, DEFAULT_MEASURE_SETTINGS, faceCandidates, heightAbove, pointSeen, lockToAxis, MEASURE_RADIUS_MAX, measureOf, measureSettingsOf, measureWords, pathOf, rectangleOf, surfaceAxis } from '../../src/forge/measureTool';

/**
 * The Measure tool (the Forge's owner, 2026-12-08: "lets add a measure tool"; "measure tool need a bunch of settings"): its numbers at the
 * map's own scale, its snaps in their order, its axis lock and its settings read back.
 */
describe('measure tool', () => {
  it('measures straight, height and flat distance in metres at the map scale', () => {
    // 30 units across x, 40 across z, 10 up, at 10 units a metre: 5 m flat, 1 m up.
    const m = measureOf([0, 0, 0], [30, 10, 40], 0.1);
    expect(m).toEqual({ distance: Math.round(Math.hypot(3, 1, 4) * 100) / 100, height: 1, flat: 5 });
    expect(measureOf([0, 10, 0], [0, 0, 0], 0.1).height).toBe(-1);
  });

  it('says its numbers in metres, game units or both, the height signed', () => {
    const m = { distance: 5.1, height: 1, flat: 5 };
    expect(measureWords(m)).toBe('5.10 m  \u2195 +1.00 m  \u2194 5.00 m');
    expect(measureWords(m, 'units', 0.1)).toBe('51.0 u  \u2195 +10.0 u  \u2194 50.0 u');
    expect(measureWords(m, 'both', 0.1)).toContain('5.10 m (51.0 u)');
    expect(measureWords({ distance: 1, height: -1, flat: 0 })).toContain('-1.00 m');
  });

  // A flat screen: a world point's pixels are its x and y.
  const screen = (p: Vector3): Vector2 => new Vector2(p.x, p.y);
  const tri = [new Vector3(0, 0, 0), new Vector3(100, 0, 0), new Vector3(0, 100, 0)];
  const on = DEFAULT_MEASURE_SETTINGS.snap;
  const snap = (x: number, y: number, kinds = on) => chooseSnap(new Vector3(x, y, 0), faceCandidates(tri), tri, kinds, 12, screen);

  it('snaps to a vertex, then an edge midpoint, then an edge, else the surface', () => {
    expect(snap(5, 5)).toMatchObject({ kind: 'vertex', at: { x: 0, y: 0 } });
    expect(snap(48, 4)).toMatchObject({ kind: 'midpoint', at: { x: 50, y: 0 } });
    expect(snap(30, 4)).toMatchObject({ kind: 'edge', at: { x: 30, y: 0 } });
    expect(snap(30, 30)).toMatchObject({ kind: 'surface', at: { x: 30, y: 30 } });
  });

  it('passes over the kinds switched off', () => {
    expect(snap(5, 5, { ...on, vertex: false })).toMatchObject({ kind: 'edge' });
    expect(snap(30, 30, { ...on, surface: false })).toBeNull();
  });

  it('snaps to an object box corner when Object Bounds is on', () => {
    const box = boxCandidates(new Box3(new Vector3(200, 200, 0), new Vector3(300, 300, 0)));
    const got = chooseSnap(new Vector3(203, 198, 0), box, [], on, 12, screen);
    expect(got).toMatchObject({ kind: 'bounds', at: { x: 200, y: 200 } });
  });

  it('locks the next point to an axis through the last', () => {
    const a = new Vector3(1, 2, 3), p = new Vector3(10, 20, 30);
    expect(lockToAxis(a, p, 'x').toArray()).toEqual([10, 2, 3]);
    expect(lockToAxis(a, p, 'free').toArray()).toEqual([10, 20, 30]);
  });

  it('finds the point of a locked axis nearest a ray, none where the ray runs along it or it lies behind', () => {
    const a = new Vector3(0, 0, 0);
    // A ray across the Y axis at height 5: the axis's point at height 5.
    expect(closestOnAxis(a, 'y', new Vector3(10, 5, 0), new Vector3(-1, 0, 0))!.toArray()).toEqual([0, 5, 0]);
    expect(closestOnAxis(new Vector3(1, 2, 3), 'x', new Vector3(7, 9, 3), new Vector3(0, -1, 0))!.toArray()).toEqual([7, 2, 3]);
    expect(closestOnAxis(a, 'y', new Vector3(0, 10, 0), new Vector3(0, -1, 0))).toBeNull();     // along the axis
    expect(closestOnAxis(a, 'y', new Vector3(10, 5, 0), new Vector3(1, 0, 0))).toBeNull();      // the axis behind the ray
    expect(closestOnAxis(a, 'free', new Vector3(10, 5, 0), new Vector3(-1, 0, 0))).toBeNull();
  });

  it('keeps the exact numbers when asked, so game units are not converted from rounded metres', () => {
    // 1.234 units at 0.1 m a unit: 0.1234 m, 0.12 m rounded -- 1.2 u from the rounded, 1.234 u exact.
    expect(measureOf([0, 0, 0], [1.234, 0, 0], 0.1).distance).toBe(0.12);
    expect(measureOf([0, 0, 0], [1.234, 0, 0], 0.1, false).distance).toBeCloseTo(0.1234, 6);
    expect(pathOf([[0, 0, 0], [1.234, 0, 0]], 0.1, false).total).toBeCloseTo(0.1234, 6);
    expect(heightAbove([0, 1.234, 0], [0, 0, 0], 0.1, false)).toBeCloseTo(0.1234, 6);
  });

  it('names the axis a held key locks to: X / Y / Z, none for any other', () => {
    expect(axisLockForKey('KeyX')).toBe('x');
    expect(axisLockForKey('KeyY')).toBe('y');
    expect(axisLockForKey('KeyZ')).toBe('z');
    expect(axisLockForKey('KeyQ')).toBeNull();
  });

  it('reads stored settings back, the wrong kinds replaced by the defaults', () => {
    const s = measureSettingsOf({ snap: { faceCentre: true, edge: 'yes' }, radiusPx: 999, units: 'both' });
    expect(s.snap.faceCentre).toBe(true);
    expect(s.snap.edge).toBe(DEFAULT_MEASURE_SETTINGS.snap.edge);
    expect(s.radiusPx).toBe(MEASURE_RADIUS_MAX);
    expect(s.units).toBe('both');
    expect(s.mode).toBe('line');
    expect(measureSettingsOf({ mode: 'path' }).mode).toBe('path');
  });

  it('has no Object Pivot snap any more; an old stored pivot switch is passed over', () => {
    expect(Object.keys(DEFAULT_MEASURE_SETTINGS.snap)).not.toContain('pivot');
    expect(Object.keys(measureSettingsOf({ snap: { pivot: true } }).snap)).not.toContain('pivot');
  });

  it('snaps from further away by default, the old untouched default read as the new one', () => {
    expect(DEFAULT_MEASURE_SETTINGS.radiusPx).toBeGreaterThanOrEqual(24);
    expect(measureSettingsOf({ radiusPx: 12 }).radiusPx).toBe(DEFAULT_MEASURE_SETTINGS.radiusPx);
    expect(measureSettingsOf({ radiusPx: 30 }).radiusPx).toBe(30);
  });

  it('measures a rectangle on the floor: its two sides, area and perimeter', () => {
    // 10 units a metre: 3 m along x, 4 m along z; the second corner's height dropped to the first's.
    const r = rectangleOf([0, 0, 0], [30, 5, 40], 'y', 0.1);
    expect(r.sides).toEqual([3, 4]);
    expect(r.area).toBe(12);
    expect(r.perimeter).toBe(14);
    expect(r.corners).toEqual([[0, 0, 0], [30, 0, 0], [30, 0, 40], [0, 0, 40]]);
  });

  it('measures a rectangle on a wall in the wall\'s own plane', () => {
    // A wall facing z: across x and up y; the second corner's depth dropped to the first's.
    const r = rectangleOf([0, 0, 0], [20, 10, 7], 'z', 0.1);
    expect(r.sides).toEqual([2, 1]);
    expect(r.area).toBe(2);
    expect(r.corners[2]).toEqual([20, 10, 0]);
  });

  it('names the plane a surface faces and says an area in its units', () => {
    expect(surfaceAxis(new Vector3(0.1, 0.9, 0.2))).toBe('y');
    expect(surfaceAxis(new Vector3(-0.8, 0.1, 0.3))).toBe('x');
    expect(surfaceAxis(new Vector3(0, 0, -1))).toBe('z');
    expect(areaWords(12)).toBe('12.00 m\u00b2');
    // 0.1 m a unit: a square metre is 100 square units.
    expect(areaWords(12, 'units', 0.1)).toBe('1200.0 u\u00b2');
    expect(areaWords(12, 'both', 0.1)).toBe('12.00 m\u00b2 (1200.0 u\u00b2)');
  });

  it('sees a point no surface stands before, the box\'s own surfaces aside', () => {
    const box = new Box3(new Vector3(0, 0, 0), new Vector3(2, 2, 2));
    const p = new Vector3(2, 2, 2);
    // Nothing before it; a hit at the point itself (the floor it stands on); a hit inside its box (its own object).
    expect(pointSeen(p, box, 10, [])).toBe(true);
    expect(pointSeen(p, box, 10, [{ point: p.clone(), distance: 10 }])).toBe(true);
    expect(pointSeen(p, box, 10, [{ point: new Vector3(1, 1, 1), distance: 9 }])).toBe(true);
    // A wall before it, outside its box.
    expect(pointSeen(p, box, 10, [{ point: new Vector3(5, 5, 5), distance: 4 }])).toBe(false);
  });

  it('measures a path leg by leg and whole', () => {
    // 10 units a metre: 3 m along x, then 4 m along z.
    expect(pathOf([[0, 0, 0], [30, 0, 0], [30, 0, 40]], 0.1)).toEqual({ total: 7, legs: [3, 4] });
    expect(pathOf([[0, 0, 0]], 0.1)).toEqual({ total: 0, legs: [] });
  });

  it('measures the angle at the middle point', () => {
    expect(angleOf([10, 0, 0], [0, 0, 0], [0, 0, 10])).toBe(90);
    expect(angleOf([10, 0, 0], [0, 0, 0], [10, 0, 10])).toBe(45);
    expect(angleOf([10, 0, 0], [0, 0, 0], [-10, 0, 0])).toBe(180);
    expect(angleOf([0, 0, 0], [0, 0, 0], [1, 0, 0])).toBeNull();
  });

  it('measures the height above the surface below, none without one', () => {
    expect(heightAbove([5, 32, 5], [5, 2, 5], 0.1)).toBe(3);
    expect(heightAbove([5, 32, 5], null, 0.1)).toBeNull();
  });
});

/**
 * The overlay layer passes clicks through to the viewport (`pointer-events: none`, inherited by what it holds), so what
 * takes the pointer says so itself (2026-12-12: "I can't seem to move the points around to edit anymore").
 */
describe('the Measure overlay sheet', () => {
  it('lets the handles and the saved labels take the pointer inside the clipping layer', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/forge/forge.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const body = (sel: string): string => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(',').map((s) => s.trim()).includes(sel)).map((m) => m[2]).join(';');
    expect(body('.fx-measure-layer')).toMatch(/pointer-events:\s*none/);
    expect(body('.fx-measure-handle')).toMatch(/pointer-events:\s*auto/);
    expect(body('.fx-measure-label.is-saved')).toMatch(/pointer-events:\s*auto/);
  });
});
