// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Box3, Mesh } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import {
  groupLodPool, LOD_POOL_RULES, lodPoolCount, setLodPool, type LodPoolCandidate, type LodPoolRule, type LodPoolStats,
} from '../src/lodPool';
import { buildWorld } from '../src/world';

/**
 * XBOX-PERF piece 2, T1 (the pool's enablement plan, section 3; a product-track instrument: the pool's switch stays off and
 * nothing a match draws changes): the census of the level-of-detail pool's candidates, every map on the disc. For each map
 * it PRINTS, each line starting `POOL-CENSUS <map> `: every per-placement banded draw `./world` builds once (`DRAW`: its
 * part's walk order, its material, its placement of the part's placements, whether a detail or environment pass hangs under
 * it, mirrored, pathed, the largest coordinate its box reaches in the group's frame); per grouping rule the pools it would
 * make (`RULE`, `POOL`): the pool as built (by material), one part a pool, one part a pool with pass-bearing members
 * refused; and a `TOTAL` line with each rule's draws before and after, at rest with every candidate in view. It asserts the
 * plan's invariants only: every such draw named once, a part's placements together, no pool of one part spanning two
 * orders. The figures are for the plan's Log.
 *
 * Reads `SOCOM_DISC` (else `<SOCOM_PC_ROOT>/game/disc`) and SKIPS without it -- a skip is said, never a pass. The last
 * title is pure (candidates made here) and runs everywhere.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = [process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '', PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '']
  .find((d) => d !== '' && existsSync(join(d, 'RUN/MP2.ZDB'))) ?? '';
const SKIP = DISC ? '' : ' -- SKIPPED: SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP2.ZDB absent (no fixtures)';

/** One draw of the census, plain data (the map's objects are let go once it is read). */
interface Row {
  model: string; placement: number; placements: number; part: number; order: number; material: string; texture: string;
  shape: string | null; detail: boolean; env: boolean; pass: boolean; mirrored: boolean; pathed: boolean; reach: number;
}
interface MapCensus {
  stem: string;
  rows: Row[];
  /** The world's per-placement banded meshes (`./world` names them `<model> (lod)`), counted from `propObjects`. */
  lodMeshes: number;
  /** Draws of the census that are no such mesh, and such meshes the census does not name; a mesh named twice. */
  extra: number; missing: number; twice: number;
  pools: number; pooled: number;
  rules: LodPoolStats['rules'];
  /** The fourth rule's own counters (`groupLodPoolGapless`), where the world reports them. */
  gapless: LodPoolStats['gapless'] | undefined;
}

const reachOf = (mesh: Mesh): number => {
  const g = mesh.geometry;
  if (!g.boundingBox) g.computeBoundingBox();     // `./world` `later` computed it already (`Box3.setFromObject`)
  const box = new Box3().copy(g.boundingBox!).applyMatrix4(mesh.matrix);
  return Math.max(Math.abs(box.min.x), Math.abs(box.min.y), Math.abs(box.min.z), Math.abs(box.max.x), Math.abs(box.max.y), Math.abs(box.max.z));
};

const bit = (b: boolean): string => (b ? '1' : '0');

async function census(stem: string): Promise<MapCensus> {
  setLodPool(false);                              // the switch as a match has it: off
  const view = buildWorld(await loadMap(new FsAssetSource(DISC), `RUN/${stem}.ZDB`));
  expect(typeof view.lodPoolStats, 'WorldView.lodPoolStats').toBe('function');
  const stats = view.lodPoolStats!();
  const lod = new Set(view.propObjects.filter((o): o is Mesh => o instanceof Mesh && o.name.endsWith(' (lod)')));
  const seen = new Set<Mesh>();
  let twice = 0, extra = 0;
  const parts = new Map<object, number>();
  const rows = stats.draws.map((d): Row => {
    if (seen.has(d.mesh)) twice++;
    seen.add(d.mesh);
    if (!lod.has(d.mesh)) extra++;
    let part = parts.get(d.mesh.geometry);        // a part's placements share its one geometry (`./world`)
    if (part === undefined) parts.set(d.mesh.geometry, part = parts.size);
    return {
      model: d.model, placement: d.placement, placements: d.placements, part, order: d.order,
      material: d.material.name || '-', texture: d.texture ?? '-', shape: d.shape, detail: d.detail, env: d.env, pass: d.pass,
      mirrored: d.mirrored, pathed: d.pathed, reach: reachOf(d.mesh),
    };
  });
  const missing = [...lod].filter((m) => !seen.has(m)).length;
  return {
    stem, rows, lodMeshes: lod.size, extra, missing, twice, pools: stats.pools, pooled: stats.pooled, rules: stats.rules,
    gapless: (stats as Partial<LodPoolStats>).gapless,
  };
}

function print(c: MapCensus): void {
  const at = `POOL-CENSUS ${c.stem} `;
  const lines: string[] = [];
  for (const r of c.rows) {
    lines.push(`${at}DRAW ${r.model} #${r.placement + 1}/${r.placements} part=${r.part} order=${r.order} material=${r.material} `
      + `texture=${r.texture} shape=${r.shape ?? '-'} detail=${bit(r.detail)} env=${bit(r.env)} mirrored=${bit(r.mirrored)} `
      + `pathed=${bit(r.pathed)} reach=${r.reach.toFixed(1)}`);
  }
  for (const rule of LOD_POOL_RULES) {
    const { pools, count } = c.rules[rule];
    lines.push(`${at}RULE ${rule} pools=${count.pools} members=${count.members} draws=${count.before}->${count.after}`);
    pools.forEach((members, k) => {
      const orders = [...new Set(members.map((i) => c.rows[i]!.order))].sort((a, b) => a - b);
      const parts = new Set(members.map((i) => c.rows[i]!.part)).size;
      const first = c.rows[members[0]!]!;
      lines.push(`${at}POOL ${rule} #${k} members=${members.length} parts=${parts} orders=${orders.join(',')} `
        + `material=${first.material} texture=${first.texture} pass=${members.filter((i) => c.rows[i]!.pass).length}`);
    });
  }
  const count = (f: (r: Row) => boolean): number => c.rows.filter(f).length;
  const reach = c.rows.reduce((m, r) => Math.max(m, r.reach), 0);
  const perRule = LOD_POOL_RULES.map((rule) => `${rule}=${c.rules[rule].count.before}->${c.rules[rule].count.after}`).join(' ');
  // The fourth rule (`gapless`): pools across parts with no other draw between their members. Printed, not asserted beside
  // the three: its pools span orders by design.
  const g = (c.rules as Partial<LodPoolStats['rules']>).gapless;
  const gaplessTotal = g ? `gapless=${g.count.before}->${g.count.after}` : 'gapless=absent';
  lines.push(`${at}TOTAL draws=${c.rows.length} parts=${new Set(c.rows.map((r) => r.part)).size} pass=${count((r) => r.pass)} `
    + `detail=${count((r) => r.detail)} env=${count((r) => r.env)} mirrored=${count((r) => r.mirrored)} `
    + `pathed=${count((r) => r.pathed)} unshaped=${count((r) => r.shape === null)} reach=${reach.toFixed(1)} ${perRule} ${gaplessTotal}`);
  if (g && c.gapless) {
    lines.push(`${at}GAPLESS pools=${g.count.pools} pooled=${g.count.members} largest=${c.gapless.largest} `
      + `cutsByOtherDraw=${c.gapless.cutsByOtherDraw} cutsByTie=${c.gapless.cutsByTie}`);
  } else lines.push(`${at}GAPLESS absent`);
  console.log(lines.join('\n'));
}

/** Frostfire first, then every other map of the disc; each built once, read, printed and let go. */
let all: Promise<MapCensus[]> | null = null;
const everyMap = (): Promise<MapCensus[]> => all ??= (async () => {
  const stems = readdirSync(join(DISC, 'RUN')).filter((f) => /^M(P)?\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '').toUpperCase())
    .sort((a, b) => (a === 'MP2' ? -1 : b === 'MP2' ? 1 : a.localeCompare(b)));
  const out: MapCensus[] = [];
  for (const stem of stems) {
    const c = await census(stem);
    print(c);
    out.push(c);
  }
  return out;
})();

describe.skipIf(!DISC)(`XBOX-PERF piece 2 T1: the LOD pool's census, every map on the disc${SKIP}`, () => {
  afterEach(() => setLodPool(false));

  it("the census names every per-placement banded draw of a map once: its part's order, material, placements, whether a pass hangs under it", async () => {
    const maps = await everyMap();
    expect(maps.map((c) => c.stem)).toContain('MP2');
    for (const c of maps) {
      expect({ stem: c.stem, extra: c.extra, missing: c.missing, twice: c.twice, named: c.rows.length })
        .toEqual({ stem: c.stem, extra: 0, missing: 0, twice: 0, named: c.lodMeshes });
      // A part's placements together: as many draws as it has placements, each once, at one order and one material.
      const byPart = new Map<number, Row[]>();
      for (const r of c.rows) { const l = byPart.get(r.part); if (l) l.push(r); else byPart.set(r.part, [r]); }
      for (const [part, rows] of byPart) {
        const where = `${c.stem} part ${part} (${rows[0]!.model})`;
        expect(rows.map((r) => r.placement).sort((a, b) => a - b), where).toEqual(rows.map((_, i) => i));
        expect(new Set(rows.map((r) => r.placements)), where).toEqual(new Set([rows.length]));
        expect(new Set(rows.map((r) => r.order)).size, where).toBe(1);
        expect(new Set(rows.map((r) => `${r.material}|${r.texture}`)).size, where).toBe(1);
      }
      for (const r of c.rows) {
        expect(Number.isFinite(r.order), `${c.stem} ${r.model}`).toBe(true);
        expect(r.pass, `${c.stem} ${r.model}`).toBe(r.detail || r.env);
      }
      for (const rule of LOD_POOL_RULES) expect(c.rules[rule].count.before, `${c.stem} ${rule}`).toBe(c.rows.length);
      // The switch stays off: nothing is pooled.
      expect({ stem: c.stem, pools: c.pools, pooled: c.pooled }).toEqual({ stem: c.stem, pools: 0, pooled: 0 });
    }
    expect(maps.find((c) => c.stem === 'MP2')!.rows.length, 'Frostfire has per-placement banded draws (#980: the railings)').toBeGreaterThan(0);
  }, 900_000);

  it('grouped by one part no pool spans two orders', async () => {
    const maps = await everyMap();
    for (const c of maps) {
      for (const rule of LOD_POOL_RULES) {
        const { pools, count } = c.rules[rule];
        const used = pools.flat();
        expect(new Set(used).size, `${c.stem} ${rule}: a member in two pools`).toBe(used.length);
        expect(count, `${c.stem} ${rule}`).toEqual({
          pools: pools.length, members: used.length, before: c.rows.length, after: c.rows.length - used.length + pools.length,
        });
        for (const members of pools) {
          expect(members.length, `${c.stem} ${rule}`).toBeGreaterThan(1);
          const rows = members.map((i) => c.rows[i]!);
          expect(rows.every((r) => r.shape !== null), `${c.stem} ${rule}: an unshaped member`).toBe(true);
          expect(new Set(rows.map((r) => `${r.material}|${r.texture}|${r.shape}`)).size, `${c.stem} ${rule}`).toBe(1);
          if (rule !== 'material') expect(new Set(rows.map((r) => r.order)).size, `${c.stem} ${rule}: two orders`).toBe(1);
          if (rule === 'partBare') expect(rows.filter((r) => r.pass), `${c.stem} ${rule}: a pass-bearing member`).toEqual([]);
        }
      }
      // One part a pool refines the pool as built: each of its pools lies inside one pool by material.
      const home = new Map<number, number>();
      c.rules.material.pools.forEach((members, k) => { for (const i of members) home.set(i, k); });
      for (const members of c.rules.part.pools) {
        expect(new Set(members.map((i) => home.get(i))).size, `${c.stem}: a part's pool across two material pools`).toBe(1);
        expect(home.has(members[0]!), `${c.stem}: a part's pool outside every material pool`).toBe(true);
      }
    }
  }, 900_000);

  // T4 restated: the world builds by `partBare` (one part a pool, no pass-bearing member); was the material rule.
  it("with the switch on, Frostfire's world builds exactly the pools the one-part, bare rule makes", async () => {
    setLodPool(true);
    const view = buildWorld(await loadMap(new FsAssetSource(DISC), 'RUN/MP2.ZDB'));
    expect(typeof view.lodPoolStats, 'WorldView.lodPoolStats').toBe('function');
    const stats = view.lodPoolStats!();
    expect(stats.pools).toBe(stats.rules.partBare.pools.length);
    expect(stats.pools).toBeGreaterThan(0);
    expect(stats.pooled).toBe(0);                 // nothing is pooled before the world's first frame
  }, 300_000);
});

/** A candidate made here: a material by its name, a shape, an order, a pass or not. */
const made = (id: string, material: object, shape: string | null, order: number, pass = false): LodPoolCandidate & { id: string } =>
  ({ id, material, shape, order, pass });

describe('XBOX-PERF piece 2 T1: the grouping rule (pure, no disc)', () => {
  it('by material one pool spans two orders; by one part none does; a pass-bearing member refused breaks its pair', () => {
    const a = {}, b = {};
    const list = [
      made('a', a, 'c4', 1), made('b', a, 'c4', 2), made('c', a, 'c4', 1, true), made('d', a, 'c4', 2),
      made('e', b, 'c4', 1), made('f', a, 'c3', 1), made('g', a, null, 1), made('h', a, null, 1),
    ];
    const ids = (rule: LodPoolRule): string[][] => groupLodPool(list, rule).map((g) => g.map((m) => m.id));
    expect(ids('material')).toEqual([['a', 'b', 'c', 'd']]);
    expect(ids('part')).toEqual([['a', 'c'], ['b', 'd']]);
    expect(ids('partBare')).toEqual([['b', 'd']]);
    expect(lodPoolCount(list.length, groupLodPool(list, 'material'))).toEqual({ pools: 1, members: 4, before: 8, after: 5 });
    expect(lodPoolCount(list.length, groupLodPool(list, 'part'))).toEqual({ pools: 2, members: 4, before: 8, after: 6 });
    expect(lodPoolCount(list.length, groupLodPool(list, 'partBare'))).toEqual({ pools: 1, members: 2, before: 8, after: 7 });
  });
});
