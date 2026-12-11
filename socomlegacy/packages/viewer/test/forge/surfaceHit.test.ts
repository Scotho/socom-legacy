import { describe, expect, it } from 'vitest';
import { BufferGeometry, Float32BufferAttribute, LineSegments, Mesh, MeshBasicMaterial, Raycaster, Vector3, DoubleSide } from 'three';
import { isSurfaceHit } from '../../src/forge/surfaceHit';

/** A pick lands on a surface, never on a wireframe line the ray passes near (2026-12-08: the Measure tool's point in the air). */
describe('surface picking', () => {
  it('takes the floor under a wireframe line, not the line', () => {
    // The floor at y = 0; a line across the view 50 units nearer, on the ray's way down to it.
    const floor = new Mesh(new BufferGeometry().setAttribute('position', new Float32BufferAttribute([-100, 0, -100, 100, 0, -100, 0, 0, 100], 3)), new MeshBasicMaterial({ side: DoubleSide }));
    const line = new LineSegments(new BufferGeometry().setAttribute('position', new Float32BufferAttribute([-100, 50, 0, 100, 50, 0], 3)));
    floor.updateMatrixWorld();
    line.updateMatrixWorld();
    const ray = new Raycaster(new Vector3(0, 100, 0), new Vector3(0, -1, 0));
    const hits = ray.intersectObjects([floor, line], true);
    // three.js takes the line first, in the air ...
    expect(hits[0]!.object).toBe(line);
    expect(hits[0]!.point.y).toBeCloseTo(50);
    // ... the surface pick passes it for the floor.
    const surface = hits.find(isSurfaceHit)!;
    expect(surface.object).toBe(floor);
    expect(surface.point.y).toBeCloseTo(0);
  });
});
