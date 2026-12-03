import { describe, expect, it } from 'vitest';
import { packSurfaceWord } from '@s2u/scene';
import { groundPolygons, packGround } from '../../src/mover';
import { SLIDE_DISC_SURFACE_KIND, slideFlagsOf, slideKindOfFlags, steepGroundFrame } from '../../src/steepSlide';
import { surfaceFieldsOf, withSurfaceChange } from '../../src/forge/geometry/hullGeometry';
import { hullKeyOf, slideValueOf } from '../../src/forge/hull';
import type { Surface } from '../../src/forge/geometry/collision';

/**
 * The slide kind (surface word bits 28-30; `FUN_0054f330`, research 201 s3; the Forge's owner (crispy, OT.R112),
 * 2026-12-01: "tweak whether they want a face to slide or not"): read off the disc, carried through the packed ground
 * and the Forge's surface words, set by the Surface/Collision layer's Slide, and read by the walker per floor.
 */
describe('the slide kind', () => {
  it('a flags word written before the kind was kept (0 there) reads as the disc\'s 4; every kind round-trips', () => {
    expect(slideKindOfFlags(0)).toBe(SLIDE_DISC_SURFACE_KIND);
    expect(slideKindOfFlags(0b11111)).toBe(SLIDE_DISC_SURFACE_KIND);          // app flags, inside, reverb: no kind
    for (let k = 0; k < 8; k++) expect(slideKindOfFlags(slideFlagsOf(k) | 0b11111), String(k)).toBe(k);
  });

  it('the disc\'s surface word carries it in bits 28-30', () => {
    const base = { ditype: 3, ptcount: 4, material: 0, cameratype: 0, appflags: 0, inside: 0, shadow: 0, reverbZone: 0 };
    expect(packSurfaceWord({ ...base, slideKind: 1 } as never) >>> 28).toBe(1);
    expect(packSurfaceWord(base as never) >>> 28).toBe(4);                   // absent: the disc's
  });

  it('the packed ground keeps each polygon\'s kind', () => {
    const poly = (slideKind?: number) => ({
      modelName: 'm', path: 'p', region: 0, ditype: 3, material: 0, ptcount: 3, cameratype: 0, points: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
      ...(slideKind !== undefined ? { slideKind } : {}),
    });
    const g = packGround({ minX: 0, minZ: 0, cellSize: 64, cols: 1, rows: 1, cells: [] } as never, [poly(0), poly(1), poly()], []);
    expect(groundPolygons(g).map((p) => p.slideKind)).toEqual([0, 1, 4]);
  });

  it('the Surface/Collision layer\'s Slide sets the kind alone, every other bit kept', () => {
    const s: Surface = [3, 7, 0, 5, 0b11010];
    const slip = withSurfaceChange(s, { slide: 0 });
    expect(surfaceFieldsOf(slip).slide).toBe(0);
    expect(slip.slice(0, 4)).toEqual([3, 7, 0, 5]);
    expect(slip[4] & 0b11111).toBe(0b11010);
    expect(surfaceFieldsOf(withSurfaceChange(slip, { slide: 4 })).slide).toBe(4);
    expect(withSurfaceChange(slip, { slide: 4 })[4]).toBe(0b11010);         // Default back: the word as it was
  });

  it('the view: Default, Slippery, No slide on floors; a wall is never read', () => {
    expect([4, 0, 1, 2, 5].map((k) => slideValueOf(k).label)).toEqual(['Default', 'Slippery', 'No slide', 'Default', 'Default']);
    expect(hullKeyOf({ ditype: 3, cameratype: 0, slideKind: 0 }, 'slide').key).toBe('slide-slip');
    expect(hullKeyOf({ ditype: 2, cameratype: 0, slideKind: 0 }, 'slide').key).toBe('unread');
  });

  it('the walker: kind 1 never slides however steep; kind 0 slides on walkable ground; 4 only past max_slope', () => {
    const at = (kind: number, normalY: number) => steepGroundFrame({
      normalY, normal: [Math.sqrt(1 - normalY * normalY), normalY, 0], span: 10, prone: false, speed: 0, dt: 1 / 30, vx: 0, vz: 0,
      kind, g: 235, maxSlope: Math.cos((50 * Math.PI) / 180),
    }).sliding;
    expect(at(1, 0.3)).toBe(false);
    expect(at(4, 0.3)).toBe(true);
    expect(at(0, 0.9)).toBe(true);
    expect(at(4, 0.9)).toBe(false);
  });
});
