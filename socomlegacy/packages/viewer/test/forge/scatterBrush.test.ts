import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { SCATTER_DEFAULTS, scatterPose, scatterRng, scatterInDisk, slopeOk, piecesRoom, settingsOf } from '../../src/forge/scatterBrush';

/**
 * The scatter brush (the Forge's owner (OT.R112), 2026-12-01: "add a paint clutter brush ... scatter props/clutter ... radius, spacing,
 * density ... random yaw, random scale, align to surface"; a browser adaptation, FG.R2 -- the game has no editor): where
 * a dab scatters its props, and how each one stands.
 */
describe('scatterInDisk: where a dab puts its props', () => {
  it('puts at most `count` points, every one inside the radius', () => {
    const pts = scatterInDisk(scatterRng(1), 12, 10, 0, []);
    expect(pts.length).toBeLessThanOrEqual(12);
    expect(pts.length).toBeGreaterThan(0);
    for (const [x, z] of pts) expect(Math.hypot(x, z)).toBeLessThanOrEqual(10 + 1e-9);
  });

  it('keeps the spacing between its own points and from props already there', () => {
    const taken: [number, number][] = [[0, 0], [3, 3]];
    const pts = scatterInDisk(scatterRng(7), 30, 10, 2.5, taken);
    const all = [...taken, ...pts];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      expect(Math.hypot(all[i]![0] - all[j]![0], all[i]![1] - all[j]![1])).toBeGreaterThanOrEqual(2.5 - 1e-9);
    }
  });

  it('is the same for the same seed, so a test or a replay can count on it', () => {
    expect(scatterInDisk(scatterRng(3), 5, 8, 1, [])).toEqual(scatterInDisk(scatterRng(3), 5, 8, 1, []));
  });

  it('a full disc takes nothing more', () => {
    const taken: [number, number][] = [];
    for (let x = -10; x <= 10; x += 1) for (let z = -10; z <= 10; z += 1) taken.push([x, z]);
    expect(scatterInDisk(scatterRng(9), 10, 10, 3, taken)).toEqual([]);
  });
});

describe('scatterPose: how each prop stands', () => {
  const up = new Vector3(0, 1, 0);
  it('no random yaw, no random scale, no align: upright, unturned, its own size', () => {
    const s = { ...SCATTER_DEFAULTS, randomYaw: false, randomScale: false, alignToSurface: false };
    const p = scatterPose(s, new Vector3(0.3, 0.9, 0).normalize(), scatterRng(1));
    expect(p.scale).toBe(1);
    expect(p.q.angleTo(new Quaternion())).toBeCloseTo(0);
  });

  it('a random yaw turns it about the vertical; a random scale stays within its bounds', () => {
    const s = { ...SCATTER_DEFAULTS, randomYaw: true, randomScale: true, scaleMin: 0.5, scaleMax: 1.5, alignToSurface: false };
    const rng = scatterRng(4);
    for (let i = 0; i < 20; i++) {
      const p = scatterPose(s, up, rng);
      expect(p.scale).toBeGreaterThanOrEqual(0.5);
      expect(p.scale).toBeLessThanOrEqual(1.5);
      // Still upright: its up is the world's.
      expect(up.clone().applyQuaternion(p.q).y).toBeCloseTo(1);
    }
  });

  it('aligned to the surface, its up is the surface normal', () => {
    const n = new Vector3(0.4, 0.8, -0.2).normalize();
    const s = { ...SCATTER_DEFAULTS, randomYaw: true, alignToSurface: true };
    const p = scatterPose(s, n, scatterRng(2));
    const got = up.clone().applyQuaternion(p.q);
    expect(got.x).toBeCloseTo(n.x); expect(got.y).toBeCloseTo(n.y); expect(got.z).toBeCloseTo(n.z);
  });
});

describe('piecesRoom: the layout record holds at most so many pieces (`RECORD_LIMITS.pieces`)', () => {
  it('leaves what the limit has left after the pieces placed and those on their way', () => {
    expect(piecesRoom(2000, 1990, 0)).toBe(10);
    expect(piecesRoom(2000, 1990, 4)).toBe(6);
  });
  it('never below none: a layout at or past its limit takes no more', () => {
    expect(piecesRoom(2000, 2000, 0)).toBe(0);
    expect(piecesRoom(2000, 2005, 3)).toBe(0);
  });
});

describe('slopeOk and settingsOf', () => {
  it('a surface steeper than the brush allows takes no prop', () => {
    expect(slopeOk(new Vector3(0, 1, 0), 30)).toBe(true);
    expect(slopeOk(new Vector3(1, 1, 0).normalize(), 30)).toBe(false);    // 45 degrees
    expect(slopeOk(new Vector3(1, 1, 0).normalize(), 50)).toBe(true);
  });

  it('kept settings read back held to their bounds, a broken one the defaults', () => {
    expect(settingsOf('not json')).toEqual(SCATTER_DEFAULTS);
    const s = settingsOf(JSON.stringify({ radius: -5, density: 999, scaleMin: 2, scaleMax: 1, randomYaw: false }));
    expect(s.radius).toBeGreaterThan(0);
    expect(s.density).toBeLessThanOrEqual(50);
    expect(s.scaleMin).toBeLessThanOrEqual(s.scaleMax);
    expect(s.randomYaw).toBe(false);
  });

  it('places as clutter by default; Prop kept when chosen, anything else read as clutter (the owner, 2026-12-01)', () => {
    expect(SCATTER_DEFAULTS.placeAs).toBe('clutter');
    expect(settingsOf(JSON.stringify({ placeAs: 'prop' })).placeAs).toBe('prop');
    expect(settingsOf(JSON.stringify({ placeAs: 'tree' })).placeAs).toBe('clutter');
  });
});
