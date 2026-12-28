// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRdr, parseZdb, Zar, zdbMember } from '@s2u/archive';
import {
  aiCellCentre, aiCellIndex, aiCellY, aiMapImageReady, locateAiCell, parseAiMaps, parseEscortees, placeEscortees, readAiMaps, type AiLoc,
  type AiMaps,
} from '@s2u/scene';
import { ESCORT_ZONES_READING } from '../src/extraction';
import { HostagePathPlanner, type HostagePath } from '../src/hostagePath';

/**
 * AI-MAP-R0004-LOAD-PATCH, mp82 (LATER 2527; research 75 s12.7; the review's F1): what r0004's MP82 ground changes for the
 * escort map GUIDANCE's bodies and routes, the port's planner and locator on the file's ground (`parseAiMaps`) against the
 * patched one (`readAiMaps`), on the dev disc (`SOCOM_DISC`; skipped without it -- a skip, never a pass).
 * - For the authored escort routes (each VIP to the staging zone, `ESCORT_ZONES_READING`) the port's planner finds no route
 *   on either ground: the patch leaves that as it was (a gap of the port's planner -- "Guidance terrain unresolved", why
 *   the VIP traversal audit is opt-in -- not a fact about the map).
 * - Between cells walkable on both grounds, no route on sub-map 1 or sub-map 3 changes its cost (only equal-cost waypoints
 *   differ).
 * - What it does change is the bridge (sub-map 3): 33 cells walkable only on r0004's grid; standing on 32 of them a body
 *   locates ON the bridge on r0004's ground and UNDER it (sub-map 0) on the file's -- bit 21 and the new rows at work --
 *   and a route from the bridge's link cell to one of them exists only on r0004's ground.
 * Evidence kind: the port's planner and locator on the two grounds (computed); the ground itself is held against ATLAS's
 * record of r0004 running (`scene/test/aiMapPatchDisc.test.ts`), the routes and locations are not captured.
 */
const disc = process.env['SOCOM_DISC'];
const path = disc ? resolve(disc, 'RUN', 'MP82.ZDB') : '';
const MP82 = path && existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
/**
 * AI-MAP-IMAGE-WITHHELD (research 75 s12.10): mp82's blocks and rectangles are in the private repository only. Where they
 * are absent (the public edition's empty tables) the load holds MP82 unapplied and the bridge is the file's: the two
 * bridge tests are SKIPPED, saying so -- a skip, never a pass. The other two compare the two grounds and hold on one.
 */
const TABLES = aiMapImageReady('mp82');
const ABSENT = TABLES ? '' : ' (the r0004 image\'s tables absent, as in the public edition: skipped)';

const walkable = (soil: number): boolean => soil >= 0 && ![0, 8, 9, 10].includes(soil);
const trace = (p: HostagePath | null): string => (p ? p.points.map((q) => `${q.map}:${q.x}:${q.z}`).join(' ') : 'none');

/** The cells of sub-map `m` walkable on a ground, `x:z`. */
function walkCells(ai: AiMaps, m: number): string[] {
  const s = ai.maps[m]!, out: string[] = [];
  s.rows.forEach((r, z) => { for (let x = r.x0; x < r.x1; x++) if (walkable(s.cells[r.first + x - r.x0]! & 0x1f)) out.push(`${x}:${z}`); });
  return out;
}
const locOf = (m: number, k: string): AiLoc => { const [x, z] = k.split(':').map(Number) as [number, number]; return { map: m, x, z }; };

describe(`mp82's patched ground and MP82's bodies and routes${MP82 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  const mps = MP82 ? zdbMember(MP82, parseZdb(MP82), 'AIMAPS.MPS') : null;
  const file = mps ? parseAiMaps(mps) : null, load = mps ? readAiMaps(mps, 'MP82') : null;

  it.skipIf(!MP82)('the port\'s planner finds no route for the authored escort routes (each VIP to the staging zone) on either ground', () => {
    const zar = Zar.parse(zdbMember(MP82!, parseZdb(MP82!), 'READERM.ZAR'));
    const entry = zar.root.children.find((e) => e.name.toLowerCase() === 'vehicles.rdr')!;
    const vips = placeEscortees(parseEscortees(parseRdr(zar.data(entry))), file!);
    const stage = ESCORT_ZONES_READING['MP82']!.stage;
    const zones = file!.maps.flatMap((s) => s.zones).filter((z) => stage.includes(z.name));
    expect([vips.length, zones.length]).toEqual([3, 1]);
    const before = new HostagePathPlanner(file!), after = new HostagePathPlanner(load!);
    for (const vip of vips) for (const zone of zones) {
      const goal: AiLoc = { map: zone.corner.map, x: zone.corner.x + (zone.width >> 1), z: zone.corner.z + (zone.height >> 1) };
      expect([trace(before.plan(vip.loc, goal)), trace(after.plan(vip.loc, goal))], vip.name).toEqual(['none', 'none']);
    }
  });

  it.skipIf(!MP82)('between cells walkable on both grounds, no route on sub-map 1 or 3 changes its cost', () => {
    const before = new HostagePathPlanner(file!), after = new HostagePathPlanner(load!);
    for (const [m, both] of [[1, 33], [3, 45]] as const) {
      const was = new Set(walkCells(file!, m)), cells = walkCells(load!, m).filter((k) => was.has(k));
      expect(cells.length, `sub-map ${m}`).toBe(both);
      for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
        const a = before.plan(locOf(m, cells[i]!), locOf(m, cells[j]!)), b = after.plan(locOf(m, cells[i]!), locOf(m, cells[j]!));
        expect(b?.cost, `${m}: ${cells[i]} -> ${cells[j]}`).toBe(a?.cost);
      }
    }
  });

  it.skipIf(!MP82 || !TABLES)('the bridge, sub-map 3: 33 cells walkable only on r0004\'s grid; on 32 a body locates on the bridge on r0004\'s ground, under it on the file\'s' + ABSENT, () => {
    const was = new Set(walkCells(file!, 3)), fresh = walkCells(load!, 3).filter((k) => !was.has(k));
    expect(fresh.length).toBe(33);
    const s3 = load!.maps[3]!;
    const moved = fresh.filter((k) => {
      const { x, z } = locOf(3, k), [wx, wz] = aiCellCentre(s3, x, z), feet: [number, number, number] = [wx, aiCellY(s3, s3.cells[aiCellIndex(s3, x, z)]!), wz];
      const a = locateAiCell(file!, feet), b = locateAiCell(load!, feet);
      return a?.map === 0 && b?.map === 3 && b.x === x && b.z === z;
    });
    expect(moved.length).toBe(32);
    expect(moved).toContain('11:2');
  });

  it.skipIf(!MP82 || !TABLES)('from the bridge\'s link cell (14, 2) to its new cell (11, 2): no route on the file\'s ground, one on r0004\'s' + ABSENT, () => {
    expect(file!.maps[3]!.links.map((l) => [l.from.x, l.from.z])).toContainEqual([14, 2]);
    const from: AiLoc = { map: 3, x: 14, z: 2 }, to: AiLoc = { map: 3, x: 11, z: 2 };
    expect(new HostagePathPlanner(file!).plan(from, to)).toBeNull();
    const after = new HostagePathPlanner(load!).plan(from, to);
    expect(after).not.toBeNull();
    expect(after!.points.every((p) => p.map === 3)).toBe(true);
  });
});
