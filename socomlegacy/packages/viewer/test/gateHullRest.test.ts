import { describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { GateSet, type GateSpec } from '../src/gates';
import { groundPolygons, type GroundData } from '../src/mover';
import { simMapFromBytes } from '../src/simMap';

/**
 * LATER 2001 / #1017, the gates' half (a port bug, product track, no original behaviour involved): the lever gates
 * (MAP-07) slide their leaf's polygons in the same kept hull the doors turn theirs in, and took their rest from that
 * hull as it stood, so a gate left open at a teardown stood open in collision for the next mount of the same map
 * while its drawing was rebuilt shut. Death Trap (MP11, the fixture) through `simMapFromBytes` -> `readGates`; a
 * second load of the same bytes is the reference.
 */

const MP11 = fixture('RUN/MP11.ZDB');

function leafOf(ground: GroundData, spec: GateSpec): number[][] {
  const polys = groundPolygons(ground);
  return spec.owners.flatMap((o) => {
    const owner = ground.owners[o]!;
    return polys.slice(owner.first, owner.first + owner.count).map((p) => Array.from(p.points));
  });
}

describe(`LATER 2001: a second mount on the kept map stands the gates shut (MP11${MP11 ? '' : `; ${FIXTURES_ABSENT}`})`, () => {
  it.skipIf(!MP11)("each gate opened and left open at a teardown: the next set's hull leaf is the load's, and it poses from there", () => {
    const kept = simMapFromBytes(MP11!, 'RUN/MP11.ZDB');
    const fresh = simMapFromBytes(MP11!, 'RUN/MP11.ZDB');
    const specs = kept.gates ?? [];
    expect(specs.length).toBeGreaterThan(0);
    const rest = specs.map((g) => leafOf(fresh.ground, g));

    const first = new GateSet(specs, kept.ground);
    specs.forEach((g, i) => {
      const lever = g.levers[0]!.action;                              // a lever's action: `use` and `busy` take it
      expect(first.use(lever)).toBe(true);
      for (let k = 0; k < 1200 && first.busy(lever); k++) first.step(1 / 60);
      expect(first.busy(lever)).toBe(false);
      expect(leafOf(kept.ground, g), `${g.node}: the first set slid it`).not.toEqual(rest[i]);
    });

    const second = new GateSet(specs, kept.ground);
    specs.forEach((g, i) => {
      expect(second.offset(i)).toEqual([0, 0, 0]);
      expect.soft(leafOf(kept.ground, g), `${g.node}: the load's rest`).toEqual(rest[i]);
    });
    // A round reset on the second set poses from its rest: still the load's.
    second.reset();
    specs.forEach((g, i) => expect.soft(leafOf(kept.ground, g), `${g.node}: after the reset`).toEqual(rest[i]));
  });
});
