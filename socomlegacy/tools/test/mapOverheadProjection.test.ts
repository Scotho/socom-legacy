import { OrthographicCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  fitOverhead, hullOf, OVERHEAD_FORMAT, OVERHEAD_LONG_SIDE_ADAPTATION, OVERHEAD_MARGIN_PX_ADAPTATION, OVERHEAD_VERSION,
  overheadCamera, overheadRecord, pixelCentre, pixelOf, pixelToWorld, readOverheadRecord, worldToPixel,
  type OverheadHull, type OverheadProjection,
} from '../mapOverheadProjection';

/**
 * LUI-21 (LUI.R8; product track, a tool for the launcher match report): the overhead picture projection, world x/z to
 * a picture pixel and back. The acceptance: a world point projected through a map JSON lands on the picture pixel and
 * back within one pixel, both ways -- at the corners, the centre and off-centre points, on a map that is not square.
 * Synthetic bounds only: no disc is read here.
 */

/** A wide map: 3800 units on x, 1500 on z, its floor from -30 to 250. */
const WIDE: OverheadHull = { minX: -1200, maxX: 2600, minY: -30, maxY: 250, minZ: 400, maxZ: 1900 };
/** A tall one: the long side on z. */
const TALL: OverheadHull = { minX: 100, maxX: 700.5, minY: 0, maxY: 40, minZ: -2000.25, maxZ: 1333 };
/** A square one. */
const SQUARE: OverheadHull = { minX: -512, maxX: 512, minY: -5, maxY: 5, minZ: -512, maxZ: 512 };

const corners = (h: OverheadHull): [number, number][] =>
  [[h.minX, h.minZ], [h.maxX, h.minZ], [h.minX, h.maxZ], [h.maxX, h.maxZ]];
const centre = (h: OverheadHull): [number, number] => [(h.minX + h.maxX) / 2, (h.minZ + h.maxZ) / 2];
/** Off-centre points at awkward fractions of the hull, none on a pixel edge by construction. */
const offCentre = (h: OverheadHull): [number, number][] => [0.013, 0.271, 0.5003, 0.618, 0.9871].flatMap((a) =>
  [0.07, 0.333, 0.91].map((b) => [h.minX + a * (h.maxX - h.minX), h.minZ + b * (h.maxZ - h.minZ)] as [number, number]));

/** Every check of the acceptance for one world point: onto a pixel, back to the world, and onto the same pixel again. */
function roundTrip(p: OverheadProjection, x: number, z: number): void {
  const px = pixelOf(p, x, z);
  expect(px, `world ${x}, ${z} lands on no pixel`).not.toBeNull();
  const back = pixelCentre(p, px!.i, px!.j);
  // back in the world within one pixel: half a pixel each way, at most, from the pixel centre
  expect(Math.abs(back.x - x)).toBeLessThanOrEqual(p.unitsPerPixel / 2 + 1e-9);
  expect(Math.abs(back.z - z)).toBeLessThanOrEqual(p.unitsPerPixel / 2 + 1e-9);
  // and the returned world point lands on the same pixel, and within one pixel of where the first one fell
  expect(pixelOf(p, back.x, back.z)).toEqual(px);
  const a = worldToPixel(p, x, z), b = worldToPixel(p, back.x, back.z);
  expect(Math.abs(a.u - b.u)).toBeLessThanOrEqual(1);
  expect(Math.abs(a.v - b.v)).toBeLessThanOrEqual(1);
}

describe('the overhead projection (LUI-21): fitted to a map hull', () => {
  it('a wide map: the long side is the stated size, the short side keeps the aspect, one scale on both axes', () => {
    const p = fitOverhead(WIDE);
    expect(p.width).toBe(OVERHEAD_LONG_SIDE_ADAPTATION);
    expect(p.height).toBeLessThan(p.width);
    expect(p.height).toBe(Math.ceil(1500 / p.unitsPerPixel - 1e-9) + 2 * OVERHEAD_MARGIN_PX_ADAPTATION);
    expect(p.unitsPerPixel).toBeCloseTo(3800 / (OVERHEAD_LONG_SIDE_ADAPTATION - 2 * OVERHEAD_MARGIN_PX_ADAPTATION), 12);
    // the picture covers its bounds edge to edge at that one scale
    expect((p.bounds.maxX - p.bounds.minX) / p.unitsPerPixel).toBeCloseTo(p.width, 9);
    expect((p.bounds.maxZ - p.bounds.minZ) / p.unitsPerPixel).toBeCloseTo(p.height, 9);
  });

  it('a tall map puts its long side on the height; a square one is square', () => {
    const t = fitOverhead(TALL);
    expect(t.height).toBe(OVERHEAD_LONG_SIDE_ADAPTATION);
    expect(t.width).toBeLessThan(t.height);
    const s = fitOverhead(SQUARE);
    expect([s.width, s.height]).toEqual([OVERHEAD_LONG_SIDE_ADAPTATION, OVERHEAD_LONG_SIDE_ADAPTATION]);
  });

  it('the hull sits inside the bounds with the margin round it, centred', () => {
    for (const h of [WIDE, TALL, SQUARE]) {
      const p = fitOverhead(h);
      const m = OVERHEAD_MARGIN_PX_ADAPTATION * p.unitsPerPixel;
      expect(p.bounds.minX).toBeLessThanOrEqual(h.minX - m + 1e-9);
      expect(p.bounds.maxX).toBeGreaterThanOrEqual(h.maxX + m - 1e-9);
      expect(p.bounds.minZ).toBeLessThanOrEqual(h.minZ - m + 1e-9);
      expect(p.bounds.maxZ).toBeGreaterThanOrEqual(h.maxZ + m - 1e-9);
      expect((p.bounds.minX + p.bounds.maxX) / 2).toBeCloseTo((h.minX + h.maxX) / 2, 9);
      expect((p.bounds.minZ + p.bounds.maxZ) / 2).toBeCloseTo((h.minZ + h.maxZ) / 2, 9);
    }
  });

  it('the clip planes hold the hull height with the clearance above and below', () => {
    const p = fitOverhead(WIDE);
    expect(p.clip.top).toBeGreaterThan(WIDE.maxY);
    expect(p.clip.bottom).toBeLessThan(WIDE.minY);
  });

  it('a hull with no extent, or a size too small for its margin, is refused', () => {
    expect(() => fitOverhead({ ...SQUARE, maxX: SQUARE.minX, maxZ: SQUARE.minZ })).toThrow();
    expect(() => fitOverhead(SQUARE, { longSide: 2 * OVERHEAD_MARGIN_PX_ADAPTATION })).toThrow();
    expect(() => fitOverhead({ ...SQUARE, maxX: Number.NaN })).toThrow();
  });
});

describe('the overhead projection (LUI-21): world to pixel and back, within one pixel', () => {
  for (const [name, h] of [['wide', WIDE], ['tall', TALL], ['square', SQUARE]] as const) {
    it(`the ${name} map: the hull corners`, () => {
      const p = fitOverhead(h);
      for (const [x, z] of corners(h)) roundTrip(p, x, z);
    });
    it(`the ${name} map: the hull centre`, () => {
      const p = fitOverhead(h);
      const [x, z] = centre(h);
      roundTrip(p, x, z);
    });
    it(`the ${name} map: off-centre points`, () => {
      const p = fitOverhead(h);
      for (const [x, z] of offCentre(h)) roundTrip(p, x, z);
    });
    it(`the ${name} map: the picture corners and points on its edges land on their own pixels`, () => {
      const p = fitOverhead(h);
      const b = p.bounds;
      expect(pixelOf(p, b.minX, b.minZ)).toEqual({ i: 0, j: 0 });
      expect(pixelOf(p, b.maxX, b.minZ)).toEqual({ i: p.width - 1, j: 0 });
      expect(pixelOf(p, b.minX, b.maxZ)).toEqual({ i: 0, j: p.height - 1 });
      expect(pixelOf(p, b.maxX, b.maxZ)).toEqual({ i: p.width - 1, j: p.height - 1 });
      for (const [x, z] of [[b.minX, b.minZ], [b.maxX, b.maxZ], [b.minX, (b.minZ + b.maxZ) / 2]] as const) roundTrip(p, x, z);
    });
    it(`the ${name} map: pixel to world to pixel gives the same pixel`, () => {
      const p = fitOverhead(h);
      const pixels = [[0, 0], [p.width - 1, 0], [0, p.height - 1], [p.width - 1, p.height - 1],
        [Math.floor(p.width / 2), Math.floor(p.height / 2)], [17, 301 % p.height], [p.width - 33, 5]];
      for (const [i, j] of pixels) {
        const w = pixelCentre(p, i!, j!);
        expect(pixelOf(p, w.x, w.z)).toEqual({ i, j });
        const uv = worldToPixel(p, w.x, w.z);
        expect(uv.u).toBeCloseTo(i! + 0.5, 9);
        expect(uv.v).toBeCloseTo(j! + 0.5, 9);
      }
    });
  }

  it('pixelToWorld is the exact inverse of worldToPixel', () => {
    const p = fitOverhead(TALL);
    for (const [x, z] of [...corners(TALL), centre(TALL), ...offCentre(TALL)]) {
      const { u, v } = worldToPixel(p, x, z);
      const w = pixelToWorld(p, u, v);
      expect(w.x).toBeCloseTo(x, 9);
      expect(w.z).toBeCloseTo(z, 9);
    }
  });

  it('world +x runs right and world +z runs down the picture', () => {
    const p = fitOverhead(WIDE);
    const [x, z] = centre(WIDE);
    const c = worldToPixel(p, x, z);
    expect(worldToPixel(p, x + 100, z).u).toBeGreaterThan(c.u);
    expect(worldToPixel(p, x + 100, z).v).toBeCloseTo(c.v, 12);
    expect(worldToPixel(p, x, z + 100).v).toBeGreaterThan(c.v);
    expect(worldToPixel(p, x, z + 100).u).toBeCloseTo(c.u, 12);
  });

  it('a point outside the picture lands on no pixel', () => {
    const p = fitOverhead(WIDE);
    expect(pixelOf(p, p.bounds.minX - 1, WIDE.minZ)).toBeNull();
    expect(pixelOf(p, WIDE.minX, p.bounds.maxZ + 1)).toBeNull();
    expect(pixelOf(p, Number.NaN, WIDE.minZ)).toBeNull();
  });
});

describe('the overhead camera (LUI-21): what the render draws through is the projection', () => {
  /** A world point through the camera, as three draws it, to the picture pixel (top-left origin, v down). */
  const drawn = (p: OverheadProjection, x: number, y: number, z: number) => {
    const c = overheadCamera(p);
    const cam = new OrthographicCamera(c.left, c.right, c.top, c.bottom, c.near, c.far);
    cam.position.set(c.position[0], c.position[1], c.position[2]);
    cam.rotation.set(c.rotation[0], c.rotation[1], c.rotation[2]);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    const ndc = new Vector3(x, y, z).project(cam);
    return { u: (ndc.x + 1) / 2 * p.width, v: (1 - ndc.y) / 2 * p.height, depth: ndc.z };
  };

  for (const [name, h] of [['wide', WIDE], ['tall', TALL], ['square', SQUARE]] as const) {
    it(`the ${name} map: the camera puts every point on the pixel the projection names, at any height in the hull`, () => {
      const p = fitOverhead(h);
      for (const [x, z] of [...corners(h), centre(h), ...offCentre(h)]) {
        for (const y of [h.minY, (h.minY + h.maxY) / 2, h.maxY]) {
          const d = drawn(p, x, y, z), w = worldToPixel(p, x, z);
          expect(d.u).toBeCloseTo(w.u, 6);
          expect(d.v).toBeCloseTo(w.v, 6);
          expect(d.depth).toBeGreaterThanOrEqual(-1);
          expect(d.depth).toBeLessThanOrEqual(1);
        }
      }
    });
  }

  it('what is above the top clip or below the bottom clip is outside the depth range, so not drawn', () => {
    const p = fitOverhead(WIDE);
    const [x, z] = centre(WIDE);
    expect(drawn(p, x, p.clip.top + 1, z).depth).toBeLessThan(-1);
    expect(drawn(p, x, p.clip.bottom - 1, z).depth).toBeGreaterThan(1);
  });
});

describe('the overhead record (LUI-21): the JSON beside each picture', () => {
  const record = () => overheadRecord({ map: 'MP99', mapName: 'Synthetic', build: 'abcdef012', sourceModified: false, hull: WIDE, projection: fitOverhead(WIDE) });

  it('names its projection: format, version, picture, size, scale, bounds, clip, hull, axes, camera, build', () => {
    const r = record();
    expect(r.format).toBe(OVERHEAD_FORMAT);
    expect(r.version).toBe(OVERHEAD_VERSION);
    expect(r.map).toBe('MP99');
    expect(r.image).toBe('MP99.png');
    expect(r.build).toBe('abcdef012');
    expect(r.axes).toEqual({ right: '+x', down: '+z' });
    expect(r.camera.kind).toBe('orthographic');
    expect(typeof r.adaptation).toBe('string');
  });

  it('written as JSON text and read back, it gives the same projection, and a world point the same pixel', () => {
    const r = record();
    const back = readOverheadRecord(JSON.parse(JSON.stringify(r, null, 2)));
    const p = fitOverhead(WIDE);
    expect(back.projection).toEqual(p);
    for (const [x, z] of [...corners(WIDE), centre(WIDE), ...offCentre(WIDE)]) {
      expect(pixelOf(back.projection, x, z)).toEqual(pixelOf(p, x, z));
      roundTrip(back.projection, x, z);
    }
  });

  it('a record of another format, or whose size disagrees with its bounds and scale, is refused', () => {
    const r = record();
    expect(() => readOverheadRecord({ ...r, format: 'something-else' })).toThrow();
    expect(() => readOverheadRecord({ ...r, version: 2 })).toThrow();
    expect(() => readOverheadRecord({ ...r, width: r.width + 3 })).toThrow();
    expect(() => readOverheadRecord({ ...r, unitsPerPixel: Number.NaN })).toThrow();
    expect(() => readOverheadRecord(null)).toThrow();
  });
});

describe('hullOf (LUI-21): the box of the collision hull points', () => {
  it('reads x, y, z triples and skips a point that is not finite', () => {
    expect(hullOf([1, 2, 3, -4, 5, 60, Number.NaN, 0, 0, 7, -8, 9])).toEqual({ minX: -4, maxX: 7, minY: -8, maxY: 5, minZ: 3, maxZ: 60 });
  });
  it('is null with no point', () => {
    expect(hullOf([])).toBeNull();
    expect(hullOf([Number.NaN, 1, 1])).toBeNull();
  });
});
