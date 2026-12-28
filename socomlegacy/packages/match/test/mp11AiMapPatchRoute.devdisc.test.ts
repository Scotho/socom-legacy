import { describe, expect, it } from 'vitest';
import { aiCellIndex, aiMapImageReady, parseAiMaps, parseEscortees, placeEscortees, readAiMaps, zonesOfKind, type AiLoc, type AiMaps } from '@s2u/scene';
import { parseRdr, parseZdb, Zar, zdbMember } from '@s2u/archive';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { HostagePathPlanner, type HostagePath } from '../src/hostagePath';

/**
 * AI-MAP-R0004-LOAD-PATCH, mp11 (LATER 2527; research 75 s12.9): hostage routes on MP11 (DEATH TRAP) over the ground r0004
 * patches at load (`readAiMaps`, scene `aiMapPatch.ts`) against the file's (`parseAiMaps`), with the port's planner
 * (`HostagePathPlanner`) on the committed fixture `RUN/MP11.ZDB`.
 * - The authored routes (each escortee to the extraction zone) are the same route at the same cost on both grounds: they
 *   never reach the patched cells (sub-map 0, x 56-73, z 39-61), which is why every hostage test kept passing with the
 *   patch applied (the AI-map lane's probe, 2026-12-14). Those tests were written on r0001's ground and cannot see it.
 *   What is compared is asserted first (the outside review C72's finding: two absent routes compare equal, and no zone
 *   compares nothing): one extraction zone and three placed escortees on both grounds, a route FOUND on each ground for
 *   each of the three, from the start's cell to the zone's centre cell; then the points, then the COSTS, and that no leg on
 *   sub-map 0 passes a cell the patch changes; three comparisons counted.
 * - A route that DOES cross them: from sub-map 0's cell (70, 30) to (64, 42), on the file's ground the planner runs
 *   through cells the patch closes (soil 1 or 11 to 0), on r0004's it rounds them through cells the patch opens (soil 0 to
 *   1), at a higher cost.
 * Evidence kind: the port's planner on the two grounds (computed), not the original's route; a capture of a hostage led
 * that way on r0004 would prove it.
 */

const MP11 = fixture('RUN/MP11.ZDB');
/**
 * AI-MAP-IMAGE-WITHHELD (research 75 s12.10): mp11's rectangles are in the private repository only. Where they are absent
 * (the public edition's empty tables) the load holds MP11 unapplied, there is no patched ground to compare, and both
 * tests are SKIPPED, saying so -- a skip, never a pass.
 */
const TABLES = aiMapImageReady('mp11');
const blocked = (soil: number): boolean => soil < 0 || [0, 8, 9, 10].includes(soil);

/** A sub-map-0 cell's soil, or -1 where the grid stores none. */
function soilAt(ai: AiMaps, x: number, z: number): number {
  const s = ai.maps[0]!, i = aiCellIndex(s, x, z);
  return i < 0 ? -1 : s.cells[i]! & 0x1f;
}

/** The cells a route's straight legs on one sub-map pass (both ends on it), sampled at an eighth of a cell, `x:z`. */
function cellsOf(path: HostagePath, map = 0): Set<string> {
  const out = new Set<string>();
  for (let k = 0; k + 1 < path.points.length; k++) {
    const a = path.points[k]!, b = path.points[k + 1]!;
    if (a.map !== map || b.map !== map) continue;
    const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.z - a.z)) * 8 + 1;
    for (let t = 0; t <= n; t++) out.add(`${Math.round(a.x + ((b.x - a.x) * t) / n)}:${Math.round(a.z + ((b.z - a.z) * t) / n)}`);
  }
  return out;
}

const trace = (p: HostagePath | null): string => (p ? p.points.map((q) => `${q.map}:${q.x}:${q.z}`).join(' ') : 'none');

describe.skipIf(!MP11 || !TABLES)(`mp11's patched ground and MP11's hostage routes (AI-MAP-R0004-LOAD-PATCH)${MP11 ? '' : ` (${FIXTURES_ABSENT})`}${TABLES ? '' : ' (the r0004 image\'s tables absent, as in the public edition: skipped)'}`, () => {
  const mps = MP11 ? zdbMember(MP11, parseZdb(MP11), 'AIMAPS.MPS') : null;
  const file = mps ? parseAiMaps(mps) : null, load = mps ? readAiMaps(mps, 'MP11') : null;

  it('the authored routes: one extraction zone and three escortees on both grounds; each of the three routes found on both, the same points at the same cost, through no patched cell', () => {
    const zar = Zar.parse(zdbMember(MP11!, parseZdb(MP11!), 'READERM.ZAR'));
    const entry = zar.root.children.find((e) => e.name.toLowerCase() === 'vehicles.rdr')!;
    const records = parseEscortees(parseRdr(zar.data(entry)));
    // What there is to compare, on both grounds (the patch writes no zone and no named point): the one extraction zone
    // (kind 1), `Safety` on sub-map 0, and the three escortees placed on sub-map 2.
    const zones = zonesOfKind(file!, 1);
    expect(zones.map(({ sub, zone }) => [sub.index, zone.name, zone.kind])).toEqual([[0, 'Safety', 1]]);
    expect(zonesOfKind(load!, 1).map(({ zone }) => zone)).toEqual(zones.map(({ zone }) => zone));
    const starts = placeEscortees(records, file!);
    expect(starts.map((s) => [s.name, s.loc.map])).toEqual([['Hostage', 2], ['Hostage2', 2], ['Hostage3', 2]]);
    expect(placeEscortees(records, load!).map((s) => s.loc)).toEqual(starts.map((s) => s.loc));
    // The cells the patch changes: 194, every one on sub-map 0 (scene `aiMapPatchDisc.test.ts`).
    const changed = new Set<string>();
    load!.maps.forEach((sub, m) => sub.rows.forEach((r, z) => {
      for (let x = r.x0; x < r.x1; x++) if (sub.cells[r.first + x - r.x0] !== file!.maps[m]!.cells[r.first + x - r.x0]) changed.add(`${m}:${x}:${z}`);
    }));
    expect(changed.size).toBe(194);
    expect([...changed].every((k) => k.startsWith('0:'))).toBe(true);

    const before = new HostagePathPlanner(file!), after = new HostagePathPlanner(load!);
    const at = (p: AiLoc): AiLoc => ({ map: p.map, x: p.x, z: p.z });
    let compared = 0;
    for (const start of starts) for (const { zone } of zones) {
      const goal: AiLoc = { map: zone.corner.map, x: zone.corner.x + (zone.width >> 1), z: zone.corner.z + (zone.height >> 1) };
      const a = before.plan(start.loc, goal), b = after.plan(start.loc, goal);
      // The outcomes: a route on each ground, from the escortee's cell to the zone's centre cell, across the sub-maps.
      expect(a, `${start.name}: a route on the file's ground`).not.toBeNull();
      expect(b, `${start.name}: a route on r0004's ground`).not.toBeNull();
      for (const [ground, path] of [['the file\'s', a!], ['r0004\'s', b!]] as const) {
        expect(path.points.length, `${start.name} on ${ground} ground: more than its two ends`).toBeGreaterThan(2);
        expect(at(path.points[0]!), `${start.name} on ${ground} ground: from its start`).toEqual(start.loc);
        expect(at(path.points.at(-1)!), `${start.name} on ${ground} ground: to the zone's centre`).toEqual(goal);
        expect(new Set(path.points.map((q) => q.map)), `${start.name} on ${ground} ground: sub-maps 2, 1, 0`).toEqual(new Set([0, 1, 2]));
        expect(Number.isFinite(path.cost) && path.cost > 0, `${start.name} on ${ground} ground: a cost`).toBe(true);
        const ground0 = cellsOf(path, 0);
        expect(ground0.size, `${start.name} on ${ground} ground: legs on sub-map 0`).toBeGreaterThan(0);
        expect([...ground0].filter((k) => changed.has(`0:${k}`)), `${start.name} on ${ground} ground: through no patched cell`).toEqual([]);
      }
      // Then the routes against each other: the same points (each one's link, action and width too), the same cost.
      expect(trace(b), start.name).toBe(trace(a));
      expect(b!.points, start.name).toEqual(a!.points);
      expect(b!.cost, `${start.name}: the cost`).toBe(a!.cost);
      compared++;
    }
    expect(compared).toBe(3);   // three escortees x one zone: none skipped, none compared as two absent routes
  });

  it('from (70, 30) to (64, 42) on sub-map 0: the file\'s route crosses cells the patch closes; r0004\'s rounds them through cells it opens, dearer', () => {
    const from: AiLoc = { map: 0, x: 70, z: 30 }, to: AiLoc = { map: 0, x: 64, z: 42 };
    const before = new HostagePathPlanner(file!).plan(from, to)!, after = new HostagePathPlanner(load!).plan(from, to)!;
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    expect(trace(after)).not.toBe(trace(before));
    const closes = (k: string): boolean => {
      const [x, z] = k.split(':').map(Number) as [number, number];
      return soilAt(file!, x, z) !== soilAt(load!, x, z) && blocked(soilAt(load!, x, z));
    };
    const opens = (k: string): boolean => {
      const [x, z] = k.split(':').map(Number) as [number, number];
      return soilAt(file!, x, z) !== soilAt(load!, x, z) && !blocked(soilAt(load!, x, z));
    };
    expect([...cellsOf(before)].filter(closes).length, 'the file\'s route through cells r0004 closes').toBeGreaterThan(0);
    expect([...cellsOf(after)].filter(closes), 'r0004\'s route through none of them').toEqual([]);
    expect([...cellsOf(after)].filter(opens).length, 'r0004\'s route through cells it opens').toBeGreaterThan(0);
    expect(after.cost).toBeGreaterThan(before.cost);
  });
});
