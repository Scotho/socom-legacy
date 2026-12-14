import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { edgeMap, facePoints, liveFaces, type Vec3 } from '../../src/forge/geometry/editMesh';
import { plane } from '../../src/forge/geometry/primitives';
import { itemsInRect } from '../../src/forge/geometry/selection';
import type { GeoObject } from '../../src/forge/geometry/world';
import { SELECT_SHAPE_DEFAULTS, clientOf, inScreenRect, ndcOfClient, screenRectOf, selectPartial, selectShape, setSelectPartial, setSelectShape } from '../../src/forge/selectShape';

// The Select tool's Rectangle shape (a browser adaptation, FG.R2; the Forge's owner 2026-12-13): a rectangle dragged on
// screen takes what lies inside it. Here the screen is the plane's own x-z (inside: x and z within the box).
const OPTS = { textureName: 'brick', size: () => [64, 64] as [number, number], scaleTexel: 0.5 };
const obj = (id: string, x: number): GeoObject => ({ id, name: id, kind: 'plane', mesh: plane([x, 0, 0], 40, 40, 4, OPTS) });
const box = (x0: number, x1: number, z0: number, z1: number) => (p: Vec3): boolean => p[0] >= x0 && p[0] <= x1 && p[2] >= z0 && p[2] <= z1;
const always = (): boolean => true;

describe('screen rectangles', () => {
  it('orders the corners whichever way it was dragged, and holds its own edges', () => {
    const r = screenRectOf(30, 40, 10, 5);
    expect(r).toEqual({ left: 10, top: 5, right: 30, bottom: 40 });
    expect(inScreenRect(r, 10, 40)).toBe(true);
    expect(inScreenRect(r, 9, 20)).toBe(false);
  });

  it('projects a world point onto the viewport, and nothing behind the camera', () => {
    const cam = new PerspectiveCamera(60, 2, 1, 1000);
    cam.position.set(0, 0, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const view = { left: 100, top: 50, width: 200, height: 100 };
    const c = clientOf(new Vector3(0, 0, 0), cam, view)!;
    expect(c.x).toBeCloseTo(200);
    expect(c.y).toBeCloseTo(100);
    expect(ndcOfClient(c.x, c.y, view)).toEqual([0, 0]);
    expect(clientOf([0, 0, 20], cam, view)).toBeNull();
  });
});

describe('itemsInRect', () => {
  const a = obj('a', 0), b = obj('b', 100);
  /** The test's "screen": the plane's x-z; everything seen unless `seen` says not; a segment's inside points sampled along it. */
  const test = (inside: (p: Vec3) => boolean, seen: (p: Vec3, o: GeoObject, f?: number) => boolean = always) => ({
    inside, seen,
    segmentIn: (p: Vec3, q: Vec3): Vec3[] => Array.from({ length: 33 }, (_, i) => i / 32)
      .map((t): Vec3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]).filter(inside),
  });

  it('takes the faces whose every corner is inside, with Partial select off', () => {
    const left = box(-20, 0, -20, 20);
    const got = itemsInRect([a], 'face', test(left), false).get(a)!;
    const want = liveFaces(a.mesh).filter((f) => { const ps = facePoints(a.mesh, f); return ps.reduce((s, p) => s + p[0], 0) / ps.length < 0; });
    expect([...got].sort()).toEqual(want.sort());
    expect(got.size).toBe(8);
  });

  it('takes every face it touches with Partial select on: a sliver over the middle line takes both columns beside it', () => {
    const sliver = box(-1, 1, -20, 20);
    expect(itemsInRect([a], 'face', test(sliver), false).get(a)).toBeUndefined();
    expect(itemsInRect([a], 'face', test(sliver), true).get(a)!.size).toBe(8);
  });

  it('takes points inside; edges wholly inside, or (partial) any edge it crosses', () => {
    const corner = box(-21, -9, -21, -9);
    expect(itemsInRect([a], 'point', test(corner), true).get(a)!.size).toBe(4);
    const whole = itemsInRect([a], 'edge', test(corner), false).get(a)!;
    for (const k of whole) expect(edgeMap(a.mesh).has(k as string)).toBe(true);
    expect(whole.size).toBe(4);
    // Partial: the 4 inside, and the 4 that start inside and run out of it.
    expect(itemsInRect([a], 'edge', test(corner), true).get(a)!.size).toBe(8);
  });

  it('takes an object it only touches with Partial select on, and only a whole one with it off', () => {
    const touch = box(15, 30, -5, 5);
    expect([...itemsInRect([a, b], 'object', test(touch), true).keys()]).toEqual([a]);
    expect(itemsInRect([a, b], 'object', test(touch), false).size).toBe(0);
    expect([...itemsInRect([a, b], 'object', test(box(-30, 30, -30, 30)), false).keys()]).toEqual([a]);
  });

  it('passes over what the camera does not see', () => {
    expect(itemsInRect([a], 'face', test(box(-30, 30, -30, 30), () => false), true).size).toBe(0);
    const seenFaces = itemsInRect([a], 'face', test(box(-30, 30, -30, 30), (_p, _o, f) => f === 0), true);
    expect([...seenFaces.get(a)!]).toEqual([0]);
  });
});

describe('selection settings per mode', () => {
  it('starts Object mode on Rectangle and Geometry and AI Navigation on Brush (the owner, 2026-12-13)', () => {
    expect(SELECT_SHAPE_DEFAULTS).toEqual({ object: 'rect', geometry: 'brush', ai: 'brush' });
  });

  it('keeps each mode its own shape and Partial select: one changed leaves the others as they were', () => {
    setSelectShape('object', 'rect');
    setSelectShape('geometry', 'brush');
    setSelectShape('ai', 'rect');
    setSelectPartial('object', false);
    expect([selectShape('object'), selectShape('geometry'), selectShape('ai')]).toEqual(['rect', 'brush', 'rect']);
    expect([selectPartial('object'), selectPartial('geometry'), selectPartial('ai')]).toEqual([false, true, true]);
    setSelectShape('geometry', 'rect');
    expect([selectShape('object'), selectShape('geometry'), selectShape('ai')]).toEqual(['rect', 'rect', 'rect']);
    setSelectPartial('object', true);
  });
});
