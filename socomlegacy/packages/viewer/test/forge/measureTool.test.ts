import { describe, expect, it } from 'vitest';
import { Box3, Vector2, Vector3 } from 'three';
import { angleOf, axisLockForKey, boxCandidates, chooseSnap, DEFAULT_MEASURE_SETTINGS, faceCandidates, heightAbove, lockToAxis, measureOf, measureSettingsOf, measureWords, pathOf } from '../../src/forge/measureTool';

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

  it('locks by key while measuring: X / Y / Z an axis, again lets go', () => {
    expect(axisLockForKey('KeyX', 'free')).toBe('x');
    expect(axisLockForKey('KeyZ', 'x')).toBe('z');
    expect(axisLockForKey('KeyX', 'x')).toBe('free');
    expect(axisLockForKey('KeyY', 'free')).toBe('y');
    expect(axisLockForKey('KeyQ', 'free')).toBeNull();
  });

  it('reads stored settings back, the wrong kinds replaced by the defaults', () => {
    const s = measureSettingsOf({ snap: { pivot: true, edge: 'yes' }, radiusPx: 999, units: 'both' });
    expect(s.snap.pivot).toBe(true);
    expect(s.snap.edge).toBe(DEFAULT_MEASURE_SETTINGS.snap.edge);
    expect(s.radiusPx).toBe(40);
    expect(s.units).toBe('both');
    expect(s.mode).toBe('line');
    expect(measureSettingsOf({ mode: 'path' }).mode).toBe('path');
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
