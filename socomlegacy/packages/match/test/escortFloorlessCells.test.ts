import { describe, expect, it } from 'vitest';
import { aiCellCentre, aiCellIndex, aiCellY, GAME_FRAME_DT, probeFloor, zoneContains, type AiLoc, type AiSubMap } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { simMapFromBytes } from '../../viewer/src/simMap';
import { ExtractionAuthority, escortScriptOf } from '../src/extraction';
import { HostageFollow } from '../src/hostageFollow';
import type { HostagePathPlanner } from '../src/hostagePath';

/**
 * LATER 1011 (the MAPS brief's item 5, 2026-11-28: "a VIP must not strand"): MP53 Foxhunt holds AI-walkable cells with
 * no hull floor within 8 units of the AI map's height -- a 711-cell strip along its south edge (sub-map 0, z 360-368,
 * x 96-142: no ground at any height, the cells' height field 0) and a few patches -- and The Mixer a few. A VIP is a
 * hull body (`HostageFollow`'s walker) steered over the AI cells, so a floorless cell its route enters is where it could
 * fall and stay. This holds the port's behaviour at every such edge on the two ESCORT maps. An edge is a floored walkable
 * cell and EVERY cardinal direction from it toward a floorless neighbour (`edgeDirections`; escort3's second reader:
 * picking the first such direction let a safe one hide a drop in another): a hostage body on the cell, run that way at the
 * floorless cells beyond it for four seconds (`run`, the planner's route moved as a follow moves), either stays on its
 * floor -- its feet never more than 15 u (`DROP`) below where they started; the hull's edge holds it -- or, where it
 * drops, ends on a walkable cell inside one of the map's extraction zones (`escortScriptOf(stem).extract`) -- where a
 * stuck VIP still stages and extracts. On the disc as read 2026-11-29, every direction checked: MP53 153 edges, 2 drops,
 * both Safety2's river bank at (190, 123) and (190, 124), west, into the water at about y -40 and -36; MP52 36 edges,
 * none. A port-side check, not the original's behaviour: what an
 * actor does on these cells in the original is not read (LATER 1011's evidence column).
 */

/** The AI map's walkable test (`HostagePathPlanner.traversable`). */
const walkable = (w: number): boolean => ![0, 8, 9, 10].includes(w & 31);
const RUN_FRAMES = 120;
const DROP = 15;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
type Dir = (typeof DIRS)[number];
/** The cardinal directions from a floored cell toward a floorless walkable neighbour (`floorlessAt(dx, dz)`). */
function edgeDirections(floorlessAt: (dx: number, dz: number) => boolean): Dir[] {
  return DIRS.filter(([dx, dz]) => floorlessAt(dx, dz));
}

describe('edgeDirections: every floorless direction, not the first (escort3 finding 1)', () => {
  it('a cell with a safe first direction and a second floorless one yields both', () => {
    const open = new Set(['-1,0', '0,1']);
    expect(edgeDirections((dx, dz) => open.has(`${dx},${dz}`))).toEqual([[-1, 0], [0, 1]]);
  });
  it('all four, and none', () => {
    expect(edgeDirections(() => true)).toEqual([...DIRS]);
    expect(edgeDirections(() => false)).toEqual([]);
  });
});

for (const stem of ['MP53', 'MP52'] as const) {
  const bytes = fixture(`RUN/${stem}.ZDB`);
  describe.skipIf(!bytes)(`${stem}: a VIP at a floorless AI cell's edge${bytes ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
    it('stays on its floor, or drops only into an extraction zone', () => {
      const map = { ...simMapFromBytes(bytes!, `RUN/${stem}.ZDB`), gameType: 3 as const };
      const ext = ExtractionAuthority.of(map, { tick: () => 0, live: () => true, random: () => 0.5, bodies: () => [], send: () => {} })!;
      const planner = (ext as unknown as { planner: HostagePathPlanner }).planner;
      const extract = new Set(escortScriptOf(stem).extract.map((n) => n.toLowerCase()));
      const zones = map.ai!.maps.flatMap((s) => s.zones).filter((z) => extract.has(z.name.toLowerCase()));
      /** Null: no cell or not walkable; true: walkable with no hull floor within 8 of its height. */
      const floorless = (sub: AiSubMap, x: number, z: number): boolean | null => {
        const i = aiCellIndex(sub, x, z);
        if (i < 0 || !walkable(sub.cells[i]!)) return null;
        const [cx, cz] = aiCellCentre(sub, x, z), y = aiCellY(sub, sub.cells[i]!);
        const f = probeFloor(map.grid, cx, y, cz);
        return !f || Math.abs(f.y - y) > 8;
      };
      let edges = 0;
      const drops: string[] = [], strands: string[] = [];
      for (const sub of map.ai!.maps) for (let z = 0; z < sub.cellsZ; z++) for (let x = 0; x < sub.cellsX; x++) {
        if (floorless(sub, x, z) !== false) continue;
        for (const [dx, dz] of edgeDirections((ddx, ddz) => floorless(sub, x + ddx, z + ddz) === true)) {
          edges++;
          const goal: AiLoc = floorless(sub, x + 3 * dx, z + 3 * dz) === true ? { map: sub.index, x: x + 3 * dx, z: z + 3 * dz } : { map: sub.index, x: x + dx, z: z + dz };
          const [cx, cz] = aiCellCentre(sub, x, z);
          const y0 = probeFloor(map.grid, cx, aiCellY(sub, sub.cells[aiCellIndex(sub, x, z)]!), cz)!.y;
          const body = new HostageFollow(planner, map.grid, [cx, y0, cz], 0, map.defaultMaterial);
          let low = y0;
          for (let k = 0; k < RUN_FRAMES; k++) { body.run(GAME_FRAME_DT, goal); low = Math.min(low, body.feet[1]); }
          if (low >= y0 - DROP) continue;
          const at = planner.locate(body.feet);
          const where = `sub ${sub.index} (${x}, ${z}) dir (${dx}, ${dz}) -> ${at ? `(${at.x}, ${at.z})` : 'no cell'} y ${body.feet[1].toFixed(1)}`;
          drops.push(where);
          if (!at || !planner.traversable(at) || !zones.some((zone) => zoneContains(zone, at))) strands.push(where);
        }
      }
      expect(edges, 'floored walkable cells next to a floorless one').toBeGreaterThan(0);
      expect(strands, `drops outside an extraction zone (all drops: ${drops.join('; ')})`).toEqual([]);
    }, 300_000);
  });
}
