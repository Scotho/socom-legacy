import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { packSurfaceWord } from '@s2u/scene';
import { groundPolygons, packGround } from '../../src/mover';
import { SLIDE_DISC_SURFACE_KIND, slideFlagsOf, slideKindOfFlags, steepGroundFrame } from '../../src/steepSlide';
import { surfaceFieldsOf, withSurfaceChange } from '../../src/forge/geometry/hullGeometry';
import { hullKeyOf, slideValueOf } from '../../src/forge/hull';
import type { Surface } from '../../src/forge/geometry/collision';

/**
 * The slide kind (the Forge's owner (OT.R112), 2026-12-01: "tweak whether they want a face to slide or not"), as it
 * stands after R994 (2026-12-06; LATER 2191): public PR #6's chain is set back game-side. The scene reader does not
 * decode the disc's bits 28-30, the packed ground carries no kind, the r0004 patch's word and guard are agent/next
 * aa447c605d's, and the walker passes `SLIDE_DISC_SURFACE_KIND`. The kind lives only in the Forge's own surface words,
 * set by the Surface/Collision layer's Slide and shown by its view; in play it is inert.
 */
describe('the slide kind', () => {
  it('a flags word written before the kind was kept (0 there) reads as the disc\'s 4; every kind round-trips', () => {
    expect(slideKindOfFlags(0)).toBe(SLIDE_DISC_SURFACE_KIND);
    expect(slideKindOfFlags(0b11111)).toBe(SLIDE_DISC_SURFACE_KIND);          // app flags, inside, reverb: no kind
    for (let k = 0; k < 8; k++) expect(slideKindOfFlags(slideFlagsOf(k) | 0b11111), String(k)).toBe(k);
  });

  it('R994: the r0004 patch\'s surface word keeps only the bits it kept before (no slide kind in bits 28-30)', () => {
    const base = { ditype: 3, ptcount: 4, material: 0, cameratype: 0, appflags: 0, inside: 0, shadow: 0, reverbZone: 0 };
    expect(packSurfaceWord({ ...base, slideKind: 1 } as never) >>> 28).toBe(0);
    expect(packSurfaceWord(base as never) >>> 28).toBe(0);
  });

  it('R994: the walker passes the constant kind, never the floor polygon\'s own', () => {
    const mover = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/mover.ts'), 'utf8');
    const at = mover.indexOf('private slideOrMove(');
    expect(at).toBeGreaterThan(-1);
    const start = mover.indexOf('steepGroundFrame({', at), end = mover.indexOf('}) : null;', start);
    expect(start).toBeGreaterThan(at);
    expect(end).toBeGreaterThan(start);
    const kindLines = mover.slice(start, end).split('\n').filter((l) => /^\s*kind:/.test(l));
    expect(kindLines).toHaveLength(1);
    expect(kindLines[0]).toMatch(/^\s*kind: SLIDE_DISC_SURFACE_KIND,/);
    expect(mover).not.toMatch(/poly\??\.slideKind/);
  });

  it('R994: the packed ground carries no kind -- a polygon\'s kind is dropped and its flags word is the old word', () => {
    const poly = (slideKind?: number) => ({
      modelName: 'm', path: 'p', region: 0, ditype: 3, material: 0, ptcount: 3, cameratype: 0, points: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
      ...(slideKind !== undefined ? { slideKind } : {}),
    });
    const g = packGround({ minX: 0, minZ: 0, cellSize: 64, cols: 1, rows: 1, cells: [] } as never, [poly(0), poly(1), poly()], []);
    expect(groundPolygons(g).map((p) => p.slideKind)).toEqual([undefined, undefined, undefined]);
    expect([0, 1, 2].map((i) => g.fields[i * 6 + 5])).toEqual([0, 0, 0]);
  });

  it('R994: no game-side source decodes bits 28-30 or calls the Forge\'s flag helpers', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const src = (rel: string): string => readFileSync(resolve(here, rel), 'utf8');
    expect(src('../../../scene/src/sceneGraph.ts')).not.toMatch(/slideKind|>>> 28\b/);
    expect(src('../../../scene/src/clutterCollision.ts')).not.toMatch(/slideKind/);
    expect(src('../../../scene/src/r0004MapPatch.ts')).not.toMatch(/slideKind|0x7bffffff/);
    expect(src('../../src/mover.ts')).not.toMatch(/slideKind|slideFlagsOf|slideKindOfFlags/);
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

  it('steepGroundFrame given a kind (the walker gives it 4 only, R994): kind 1 never slides however steep; kind 0 slides on walkable ground; 4 only past max_slope', () => {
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
