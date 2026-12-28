import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { surfaceShade } from '../src/surfaceShade';

/**
 * XBOX-PERF piece 2, T2 (product track; the level-of-detail pool, `./lodPool`, stays switched off): the pool's draw is
 * a stand-in, never a surface. The pool takes a member off the camera's layers (`layers.mask = 0`) and draws a copy
 * of its colours that is a sync behind a re-light; three's raycaster tests layers (`Raycaster.js` `intersect`), so the
 * mark's colour must read the member itself -- through its own `raycast` -- and never the copy. The flags are set by
 * the pool (T4); here they are set by hand, by the names the readers honour (`userData.lodPoolDraw` on the pool's own
 * mesh, `userData.lodPooled` on a member it holds).
 */

const POOL_DRAW = 'lodPoolDraw';
const POOLED = 'lodPooled';

/** A wall facing +z, 20 x 20 about its origin, one colour at every corner (rgba, 1.0 = 0x80). */
function wallGeometry(colour: number, z = 0, x = 0): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from([
    x - 10, 0, z, x + 10, 0, z, x + 10, 20, z, x - 10, 20, z,
  ]), 3));
  g.setAttribute('color', new BufferAttribute(Float32Array.from([0, 1, 2, 3].flatMap(() => [colour, colour, colour, 1])), 4));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** A placement at x = 5, z = -30 (its own matrix) and the pool's copy of it in the group's space, as `makeLodPool` builds it. */
function pooledScene(colour: number): { root: Group; member: Mesh; pool: Mesh } {
  const root = new Group();
  const material = new MeshBasicMaterial();
  const member = new Mesh(wallGeometry(colour), material);
  member.position.set(5, 0, -30);
  const pool = new Mesh(wallGeometry(colour, -30, 5), material);
  root.add(member, pool);
  root.updateMatrixWorld(true);
  return { root, member, pool };
}

/** Pooled as the pool pools it: the member off the camera's layers, both flagged. */
function pool(member: Mesh, poolDraw: Mesh): void {
  member.layers.mask = 0;
  member.userData[POOLED] = true;
  poolDraw.userData[POOL_DRAW] = true;
}

/** The member re-lit (`./world` `applyLighting` writes its colour lane): the pool's copy is a sync behind. */
function relight(member: Mesh, colour: number): void {
  const c = member.geometry.getAttribute('color') as BufferAttribute;
  for (let k = 0; k < c.count; k++) c.setXYZ(k, colour, colour, colour);
  c.needsUpdate = true;
}

describe('the mark colour and the level-of-detail pool (XBOX-PERF piece 2, T2)', () => {
  it('a mark\'s colour on a pooled placement is the placement\'s own, re-lit or not', () => {
    const { root, member, pool: poolDraw } = pooledScene(0.3);
    pool(member, poolDraw);
    const shade = surfaceShade(root);
    expect(shade([5, 10, -30], [0, 0, 1])![0]).toBeCloseTo(0.3, 6);
    relight(member, 0.6);
    expect(shade([5, 10, -30], [0, 0, 1])![0]).toBeCloseTo(0.6, 6);   // the member's, not the copy's stale 0.3
    // The pool's draw alone (its member gone from the group) is never read: nothing drawn is under the point.
    member.removeFromParent();
    root.updateMatrixWorld(true);
    expect(shade([5, 10, -30], [0, 0, 1])).toBeNull();
  });

  it('with no flag the shade reads as before: the layer test holds, an unflagged copy answers', () => {
    // The same scene, nothing flagged: the member off the layers is not hit (three's layer test, as at HEAD) and the
    // copy answers with its own colours.
    const { root, member } = pooledScene(0.3);
    member.layers.mask = 0;
    relight(member, 0.6);
    const shade = surfaceShade(root);
    expect(shade([5, 10, -30], [0, 0, 1])![0]).toBeCloseTo(0.3, 6);
    // Back on the layers, the member is read again; nearest the point along the probe, the two tie, the first kept.
    member.layers.mask = 1;
    const both = shade([5, 10, -30], [0, 0, 1])!;
    expect([0.3, 0.6].some((v) => Math.abs(both[0] - v) < 1e-6)).toBe(true);
    // A member flagged pooled but not off the layers answers as it did (its own raycast is the raycaster's).
    member.userData[POOLED] = true;
    const flagged = shade([5, 10, -30], [0, 0, 1])!;
    expect(flagged[0]).toBeCloseTo(both[0], 6);
  });
});
