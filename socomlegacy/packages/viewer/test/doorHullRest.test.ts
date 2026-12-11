import { describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { DoorPage } from '../src/doorPage';
import type { DoorSpec } from '../src/doors';
import { apply4, mul4 } from '../src/doorMath';
import { groundGrid, groundPolygons, type GroundData } from '../src/mover';
import { simMapFromBytes } from '../src/simMap';

/**
 * LATER 2001 / #1017 (DOOR-HULL-STALE-ACROSS-MOUNTS; a port bug, product track, no original behaviour involved): the
 * front end keeps one loader and its `load` hands the same decoded map to every mount of the same mission
 * (`./matchMount` `load`), so a second mount's `DoorPage.setMap` gets the SAME `ground` the last mount's doors posed. A
 * door left open at the last teardown must not leave its collision leaf turned for the next match: the new door set
 * stands every leaf where the load placed it, and the reticle's pick finds the shut leaf across its width, not only
 * where the stale leaf crosses the drawn one at the hinge (the owner's Frostfire report). Frostfire (MP2) through the
 * page's own reader (`simMapFromBytes` -> `readDoors`), the fixture; a second load of the same bytes is the reference.
 */

const MP2 = fixture('RUN/MP2.ZDB');
const TICK = 1 / 60;
type V3 = [number, number, number];

/** Door `spec`'s leaf points in `ground`, one array per polygon, in the owners' order. */
function leafOf(ground: GroundData, spec: DoorSpec): number[][] {
  const polys = groundPolygons(ground);
  return spec.owners.flatMap((o) => {
    const owner = ground.owners[o]!;
    return polys.slice(owner.first, owner.first + owner.count).map((p) => Array.from(p.points));
  });
}

/** A page's doors on `ground` with a reticle the test aims (`aim`) and feet it places; no room. */
function page(ground: () => GroundData) {
  const view: { eye: V3; far: V3; feet: V3 } = { eye: [0, 0, 0], far: [0, 0, 0], feet: [0, 0, 0] };
  let grid: ReturnType<typeof groundGrid> | null = null;
  const doors = new DoorPage({
    grid: () => (grid ??= groundGrid(ground())), feet: () => view.feet, aim: () => ({ eye: view.eye, far: view.far }),
    sound: () => undefined, move: () => undefined, net: () => null,
  });
  return { doors, view, regrid: () => { grid = null; } };
}

describe(`LATER 2001: a second mount on the kept map stands the doors shut (MP2${MP2 ? '' : `; ${FIXTURES_ABSENT}`})`, () => {
  it.skipIf(!MP2)("each door opened and left open at a teardown: the next mount's hull leaf is the load's, and the pick finds the shut leaf away from the hinge", () => {
    const kept = simMapFromBytes(MP2!, 'RUN/MP2.ZDB');
    const fresh = simMapFromBytes(MP2!, 'RUN/MP2.ZDB');
    const specs = kept.doors ?? [];
    expect(specs.map((d) => d.node)).toEqual(['bdoor_4', 'wdoor_1', 'wdoor_2']);
    const rest = specs.map((d) => leafOf(fresh.ground, d));

    // The first mount: every door opened and run to rest (left open at the teardown).
    const first = page(() => kept.ground);
    first.doors.setMap(specs, kept.ground);
    const openLeaf: number[][][] = [];
    specs.forEach((_d, i) => {
      expect(first.doors.use(i)).toBe(true);
      for (let k = 0; k < 10 / TICK && first.doors.stats().doors[i]!.busy; k++) first.doors.frame(TICK);
      expect(first.doors.stats().doors[i]).toMatchObject({ open: true, busy: false });
      openLeaf.push(leafOf(kept.ground, specs[i]!));
      expect(openLeaf[i]).not.toEqual(rest[i]);                       // the hull's leaf did swing
    });

    // The second mount: the same map object handed out again (`./matchMount` `load`), a new page's doors on its ground.
    const second = page(() => kept.ground);
    second.doors.setMap(specs, kept.ground);
    specs.forEach((d, i) => {
      expect(second.doors.stats().doors[i]).toMatchObject({ open: false, busy: false, valve: 0 });
      expect.soft(leafOf(kept.ground, d)).toEqual(rest[i]);                // the load's rest, not the last match's open leaf

      // The reticle on the shut leaf at 80% of its width from the hinge, from the side the leaf swings to, 20 u off.
      const flat = rest[i]!.flat();
      const c: V3 = [0, 0, 0];
      for (let k = 0; k < flat.length; k += 3) for (let a = 0; a < 3; a++) c[a]! += flat[k + a]! / (flat.length / 3);
      const h = apply4(mul4(d.local, d.parent), 0, 0, 0);
      const out: V3 = [c[0] - h[0]!, 0, c[2] - h[2]!];                 // from the hinge along the leaf, on the ground plane
      const wide = Math.hypot(out[0], out[2]);
      const along: V3 = [out[0] / wide, 0, out[2] / wide];
      const n: V3 = [-along[2], 0, along[0]];                          // the leaf's normal on the ground plane
      const o = openLeaf[i]!.flat();
      let side = 0;
      for (let k = 0; k < o.length; k += 3) side += (o[k]! - h[0]!) * n[0] + (o[k + 2]! - h[2]!) * n[2];
      const s = Math.sign(side) || 1;
      const t: V3 = [h[0]! + along[0] * wide * 1.6, c[1], h[2]! + along[2] * wide * 1.6];   // 1.6 x the centroid: 80% of the width
      second.view.eye = [t[0] + s * n[0] * 20, t[1], t[2] + s * n[2] * 20];
      second.view.far = [t[0] - s * n[0] * 20, t[1], t[2] - s * n[2] * 20];
      second.view.feet = [second.view.eye[0], t[1] - 10, second.view.eye[2]];
      second.regrid();
      expect.soft(second.doors.target(), `${d.node}: the pick on the shut leaf away from the hinge`).toBe(i);
    });
  });
});
