import { describe, expect, it } from 'vitest';
import { HULL_FAINT_OPACITY, hullFaceMaterial, hullLineMaterial } from '../../src/forge/hull';
import { EYE_PULL_SHARE } from '../../src/forge/eyePull';

/**
 * The collision view over the world's faces at every range and angle (the Forge's owner, 2026-12-08: "the red/green
 * surfaces seem to clip depending on the angle and distance of the camera"): its fills and lines pulled toward the eye
 * by a share of their distance (`../../src/forge/eyePull`), still in the world's depth and unfogged.
 */
describe('collision view depth', () => {
  it('pulls the hull fills and lines toward the eye', () => {
    for (const m of [hullFaceMaterial(), hullFaceMaterial(HULL_FAINT_OPACITY), hullLineMaterial()]) {
      expect(m.vertexNode).not.toBeNull();
      expect(m.depthTest).toBe(true);
      expect(m.depthWrite).toBe(false);
      expect(m.fog).toBe(false);
    }
  });

  it('pulls by a small share of the distance', () => {
    expect(EYE_PULL_SHARE).toBeGreaterThan(0);
    expect(EYE_PULL_SHARE).toBeLessThan(0.01);
  });
});
