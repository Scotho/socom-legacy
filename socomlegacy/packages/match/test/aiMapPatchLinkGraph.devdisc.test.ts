// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, zdbMember } from '@s2u/archive';
import { aiMapImageReady, aiMapPatchOf, parseAiMaps, readAiMaps, type AiLoc, type AiMaps } from '@s2u/scene';
import { HostagePathPlanner } from '../src/hostagePath';

/**
 * AI-MAP-R0004-LOAD-PATCH, the link graph's ground (LATER 2527; research 75 s12.11): r0004 builds the AI link graph
 * (`FUN_0052d140`) inside the AI-map set's read (`FUN_0052e1f0`, D4:L433902, force 0), and `CMission::Open` patches the
 * set only after that read (D4:L160687, then `FUN_005294b0` at D4:L160688); only mp52's branch rebuilds the graph on the
 * patched cells (D4:L431885). So on MP82 and MP11 the planner's link graph is the FILE's while its cells are the PATCHED
 * ones. Before the fix the port built the graph on the patched cells: on MP82 8 directed edges' weights differed from the
 * file's (sub-map 1's link pair, sub-map 3's link pair, and the two long sub-map-0 legs from the bridge's link ends to
 * (124, 63)), on MP11 4 (both legs to the link at (66, 37)) -- the legs cross-sub-map hostage routing chooses between.
 * On the dev disc (`SOCOM_DISC`; skipped without it -- a skip, never a pass).
 */
const disc = process.env['SOCOM_DISC'];
const zdbOf = (stem: string): Uint8Array | null => {
  const p = disc ? resolve(disc, 'RUN', `${stem}.ZDB`) : '';
  return p && existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
};
const mpsOf = (zdb: Uint8Array): Uint8Array => zdbMember(zdb, parseZdb(zdb), 'AIMAPS.MPS');

interface Graph { nodes: AiLoc[]; edges: { a: number; b: number; weight: number }[] }
/** The planner's link graph (its private field, read for the test). */
const graphOf = (ai: AiMaps): Graph => (new HostagePathPlanner(ai) as unknown as { graph: Graph }).graph;

/** Directed edges whose weight differs between two graphs over the same nodes. */
function differing(a: Graph, b: Graph): number {
  const w = new Map(b.edges.map((e) => [`${e.a}>${e.b}`, e.weight]));
  return a.edges.filter((e) => w.get(`${e.a}>${e.b}`) !== e.weight).length;
}

/** Stored cells whose word differs between two sets of the same shape's sub-map 0. */
function changedCells(a: AiMaps, b: AiMaps): number {
  let n = 0;
  b.maps.forEach((s, m) => { const t = a.maps[m]!; for (let i = 0; i < Math.min(s.cells.length, t.cells.length); i++) if (s.cells[i] !== t.cells[i]) n++; });
  return n;
}

describe('the port\'s link graph on r0004\'s patched maps is the file\'s, as r0004 builds it before the patch', () => {
  for (const [stem, edges, before] of [['MP82', 48, 8], ['MP11', 118, 4]] as const) {
    const zdb = zdbOf(stem);
    // AI-MAP-IMAGE-WITHHELD (research 75 s12.10): without the map's image tables (the public edition's are empty) the load
    // patches nothing and there is one ground only: SKIPPED, the name saying so -- a skip, never a pass.
    const tables = aiMapImageReady(aiMapPatchOf(stem)!);
    it.skipIf(!zdb || !tables)(`${stem}: the graph equals the file's (${edges} directed edges, 0 weights differing; ${before} on the patched cells), the cells stay patched${tables ? '' : ' (the r0004 image\'s tables absent, as in the public edition: skipped)'}`, () => {
      const mps = mpsOf(zdb!), file = parseAiMaps(mps), load = readAiMaps(mps, stem);
      const fromFile = graphOf(file), port = graphOf(load);
      expect(port.edges.length).toBe(edges);
      expect(differing(port, fromFile)).toBe(0);
      expect(port).toEqual(fromFile);
      // What the port built before the fix -- the graph on the patched cells -- differs on `before` directed edges.
      const { graphGround: _ground, ...cellsOnly } = load;
      expect(differing(graphOf(cellsOnly), fromFile)).toBe(before);
      // The cells themselves stay r0004's patched ones; the graph's ground is the file's set.
      expect(changedCells(file, load)).toBeGreaterThan(0);
      expect(load.graphGround).toEqual(file);
    });
  }

  const mp81 = zdbOf('MP81');
  it.skipIf(!mp81)('MP81: no sub-map has a link, so there is no graph, and the load carries no second ground', () => {
    const load = readAiMaps(mpsOf(mp81!), 'MP81');
    expect(load.maps.every((s) => s.links.length === 0)).toBe(true);
    expect(graphOf(load).nodes).toEqual([]);
    expect(load.graphGround).toBeUndefined();
  });
});
