import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InstancedMesh, LineSegments, Mesh, type Object3D } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import type { LodBand } from '@s2u/scene';
import { loadMap, type LoadedMap, type LoadedMesh } from '../src/loadMap';
import { buildWorld } from '../src/world';
import { materialSpec } from '../src/materialSpec';
import { under } from '../src/mapMeta';
import {
  drawPlaces, placementsApart, PLACEMENTS_APART_MARGIN, PROP_SHADOW_TEXTURE, propMergeRefusal, propRunKey, propRuns,
  setWorldMerge, type PropRefusal, type PropRun,
} from '../src/worldMerge';

/**
 * XBOX-PERF piece 5 task 1, the census (product track: a CPU-side browser adaptation; nothing the game computes changes).
 * For each map of the fixture tier (MP2, MP6, MP71, MP72), the draws `buildWorld` makes today and what each merge rule of
 * the plan would leave:
 *
 * (a) today, by class -- COUNTED off the built view (`worldObjects`, `propObjects` and the passes hung under them): chunk
 *     (`userData.worldDraw`), flare (`(flare)`), banded copy (`(lod)`), instanced (`InstancedMesh`), line
 *     (`LineSegments`), the detail and environment passes (`(detail)`, `(env)`), and a prop's plain mesh. COMPUTED from
 *     `map.props` by `buildWorld`'s branch rule (`world.ts:1685-1751`): the plain meshes split into single placements and
 *     scrolled copies (the two carry the same name), and every base draw's list (opaque, blended, alpha pass: the material
 *     `materialFor` makes, `world.ts:1074`, with `setBlendGraded` at its default, on). The counted classes are checked
 *     against the branch rule, entry by entry, so each part's passes are read off its own meshes.
 * (b) task 2's rule: a single-placement entry's runs (`propRuns`, both cuts) each one draw, with one detail and one
 *     environment pass where its members each had one.
 * (c) task 4's rule on top: an instanced entry's runs too, when its placements stand apart (`placementsApart`; the
 *     entries it refuses counted) -- never a blended part (under either state of `setBlendGraded`), a detail-bound run
 *     only where its members share one centre (`world.ts:1361`).
 * (d) the entries of (b) and (c), one draw a key whatever lies between (what a reorder inside a model would add).
 * (e) one draw a material over the single, unbanded, not alternate placements (the reference's ceiling; stillness is
 *     not readable from the loaded map, so every such placement is counted still: an upper bound on what it merges).
 * (f) the alpha pass's items by material; (g) the flares by material.
 *
 * It asserts only invariants (each rule's count at most the one before it; no run mixes two keys; a run's members are
 * consecutive; the counted classes are the branch rule's) and prints a `WORLD-CENSUS <map> ` line a row and a
 * `WORLD-CENSUS <map> TOTAL ` line, for a box's log. A disc test: the served tree; each map skipped, and said, without it.
 */
const here = dirname(fileURLToPath(import.meta.url));
const SERVED = resolve(here, '../../../public/maps');
const MAPS = ['MP2', 'MP6', 'MP71', 'MP72'] as const;
/**
 * Task 2's draws with the arm on. Was a box's measurement (box-xpworld3v1 at bad86ee384; the review's F5): 564, 718, 743,
 * 622. Since the review of 2127787cab's F1 (a double-sided packet refused, `propMergeRefusal`'s 'doubleSided'), each map
 * draws its double-sided runs' packets apart again: +7, +19, +54, +1. These four were DERIVED FROM THE DISC on the hub
 * (this test's own code run over `SOCOM_DISC` in place of the served tree; the same `on` read from the disc gave 564, 718,
 * 743, 622 at 2127787cab), not measured on served maps: they wait for a box with `public/maps` to confirm them.
 */
const ON_DRAWS: Readonly<Record<(typeof MAPS)[number], number>> = { MP2: 571, MP6: 737, MP71: 797, MP72: 623 };
const REFUSALS: readonly PropRefusal[] = ['facade', 'untextured', 'kit', 'alphaPass', 'shadow', 'doubleSided', 'lanes'];

type Prop = LoadedMap['props'][number];
type Branch = 'scrolled' | 'lod' | 'single' | 'instanced';
type List = 'opaque' | 'blended' | 'alpha';
interface Passes { detail: number; env: number }

/** `world.ts:792`, restated: a band whose fades are ramps, drawn a mesh a placement. */
const lodRamped = (band: LodBand): boolean => band.nearFade[0] !== band.nearFade[1] || band.farFade[0] !== band.farFade[1];
const placementsOf = (prop: Prop): number => prop.matrices.length / 16;
/** The deepest scrolled path over `path` (`world.ts:1685-1691`), or null. */
const scrollPathOf = (map: LoadedMap, path: string | undefined): string | null => {
  let best: string | null = null;
  if (path) for (const e of map.meta?.motion?.scrolled ?? []) if (under(path, e) && (best === null || e.length > best.length)) best = e;
  return best;
};
const scrolledEntry = (map: LoadedMap, prop: Prop): boolean =>
  Array.from({ length: placementsOf(prop) }, (_, i) => scrollPathOf(map, prop.paths?.[i])).some((s) => s !== null);
/** Which of `buildWorld`'s branches draws a part of a non-facade entry (`world.ts:1692, 1718, 1740, 1751`). */
const branchOf = (prop: Prop, part: LoadedMesh, scrolled: boolean): Branch => {
  const band = part.lod ?? prop.lod;
  if (scrolled) return 'scrolled';
  if (band && (placementsOf(prop) === 1 || lodRamped(band))) return 'lod';
  return placementsOf(prop) === 1 ? 'single' : 'instanced';
};
const copiesOf = (prop: Prop, branch: Branch): number => (branch === 'instanced' ? 1 : placementsOf(prop));
/** The list a base draw of `part` is in (`engineOrder.ts:77-79`; `materialSpec`, blendGraded on). */
const listOf = (map: LoadedMap, part: LoadedMesh): List => {
  if (part.alphaPass === true || (part.textureName !== null && PROP_SHADOW_TEXTURE.test(part.textureName))) return 'alpha';
  const flags = part.textureName === null ? undefined : map.textureFlags[part.textureName];
  return materialSpec(flags, part.fog, true, part.cull, undefined, part.vertexAlpha === true).blend !== 'none' ? 'blended' : 'opaque';
};
/** Blended under either state of `setBlendGraded`: never merged across placements (plan B2). */
const blendedEither = (map: LoadedMap, part: LoadedMesh): boolean => {
  const flags = part.textureName === null ? undefined : map.textureFlags[part.textureName];
  return [true, false].some((honour) => materialSpec(flags, part.fog, honour, part.cull, undefined, part.vertexAlpha === true).blend !== 'none');
};
/** A material as `materialFor` caches it (`world.ts:1069`), less the placement's scroll path. */
const materialOf = (part: LoadedMesh): string =>
  `${part.textureName ?? ''}|${part.fog ? 1 : 0}|${part.cull ? 1 : 0}|${part.scroll ? part.scroll.join(',') : ''}|${part.vertexAlpha ? 'v' : ''}|${part.alphaPass ? 'a' : ''}`;
const passesOf = (o: Object3D): Passes => ({
  detail: o.children.filter((c) => c.name.endsWith(' (detail)')).length,
  env: o.children.filter((c) => c.name.endsWith(' (env)')).length,
});
const top = (counts: Map<string, number>, n = 8): string =>
  [...counts].sort((x, y) => y[1] - x[1]).slice(0, n).map(([k, v]) => `${k.split('|')[0] || 'untextured'}:${v}`).join(',');
const tally = (counts: Map<string, number>, k: string, n = 1): void => { counts.set(k, (counts.get(k) ?? 0) + n); };

/**
 * What merging saves against one draw a member: base draws and the passes hung under them. A group is its size and the
 * index of its first part (whose passes every member shares: the key holds what decides them).
 */
const groupSaving = (groups: readonly { size: number; at: number }[], pass: (i: number) => Passes): { base: number; detail: number; env: number; merged: number } => {
  const out = { base: 0, detail: 0, env: 0, merged: 0 };
  for (const g of groups) {
    if (g.size < 2) continue;
    const p = pass(g.at);
    out.base += g.size - 1;
    out.detail += (g.size - 1) * p.detail;
    out.env += (g.size - 1) * p.env;
    out.merged++;
  }
  return out;
};
const runGroups = <T>(runs: readonly PropRun<T>[]): { size: number; at: number }[] => runs.map((r) => ({ size: r.members.length, at: r.first }));

for (const name of MAPS) {
  const file = `RUN/${name}.ZDB`;
  const present = existsSync(resolve(SERVED, file));
  describe.skipIf(!present)(`XBOX-PERF piece 5: the world merge census, ${name}${present ? '' : ` (no served ${file}: skipped)`}`, () => {
    it('b <= a, c <= b, d <= c, e <= a; every run one key and consecutive; the counted classes are the branch rule\'s', async () => {
      const map = await loadMap(new FsAssetSource(SERVED), file);
      // (a) is today's draws: the world merge's arm (task 2) off for this build; built again with it on below.
      setWorldMerge(false);
      const world = ((): ReturnType<typeof buildWorld> => { try { return buildWorld(map); } finally { setWorldMerge(true); } })();
      const say = (row: string): void => console.log(`WORLD-CENSUS ${name} ${row}`);

      // (a), counted off the built view.
      const counted = { chunk: 0, flare: 0, lod: 0, instanced: 0, plain: 0, line: 0, other: 0, detail: 0, env: 0 };
      const byProp = new Map<number, Object3D[]>();
      for (const o of [...world.worldObjects, ...world.propObjects]) {
        if (o instanceof LineSegments) counted.line++;
        else if (o.userData['worldDraw'] === true) counted.chunk++;
        else if (o.name.endsWith(' (flare)')) counted.flare++;
        else if (o instanceof InstancedMesh) counted.instanced++;
        else if (o.name.endsWith(' (lod)')) counted.lod++;
        else if (o instanceof Mesh && o.userData['forgeBaseProp']) counted.plain++;
        else counted.other++;
        const p = passesOf(o);
        counted.detail += p.detail;
        counted.env += p.env;
        const base = o.userData['forgeBaseProp'] as { prop: number } | undefined;
        if (base) byProp.set(base.prop, [...(byProp.get(base.prop) ?? []), o]);
      }
      expect(counted.detail).toBe(world.detailDraws);

      // (a), computed by the branch rule; each non-facade part's passes read off its own first mesh.
      const computed = { chunk: map.world.length, flare: 0, lod: 0, instanced: 0, single: 0, scrolled: 0 };
      const lists: Record<List, number> = { opaque: 0, blended: 0, alpha: 0 };
      const alphaByMaterial = new Map<string, number>(), flareByMaterial = new Map<string, number>();
      for (const part of map.world) {
        const list = listOf(map, part);
        lists[list]++;
        if (list === 'alpha') tally(alphaByMaterial, materialOf(part));
      }
      /** Per entry (by index), per part: its branch and the passes of one of its draws. */
      const partFacts = new Map<number, { branch: Branch; passes: Passes }[]>();
      map.props.forEach((prop, index) => {
        const n = placementsOf(prop);
        if (prop.facade !== 0) {
          for (const part of prop.parts) {
            computed.flare += n;
            lists[listOf(map, part)] += n;
            tally(flareByMaterial, materialOf(part), n);
            if (listOf(map, part) === 'alpha') tally(alphaByMaterial, materialOf(part), n);
          }
          return;
        }
        const scrolled = scrolledEntry(map, prop);
        const meshes = byProp.get(index) ?? [];
        const facts: { branch: Branch; passes: Passes }[] = [];
        let at = 0;
        for (const part of prop.parts) {
          const branch = branchOf(prop, part, scrolled);
          const copies = copiesOf(prop, branch);
          computed[branch] += copies;
          lists[listOf(map, part)] += copies;
          if (listOf(map, part) === 'alpha') tally(alphaByMaterial, materialOf(part), copies);
          const first = meshes[at];
          facts.push({ branch, passes: first ? passesOf(first) : { detail: 0, env: 0 } });
          at += copies;
        }
        expect(meshes.length, `${prop.modelName} #${index}: its meshes are the branch rule's`).toBe(at);
        partFacts.set(index, facts);
      });
      expect(counted.chunk).toBe(computed.chunk);
      expect(counted.flare).toBe(computed.flare);
      expect(counted.lod).toBe(computed.lod);
      expect(counted.instanced).toBe(computed.instanced);
      expect(counted.plain).toBe(computed.single + computed.scrolled);
      const baseDraws = counted.chunk + counted.flare + counted.lod + counted.instanced + counted.plain + counted.other;
      expect(lists.opaque + lists.blended + lists.alpha).toBe(baseDraws - counted.other);
      const a = baseDraws + counted.line + counted.detail + counted.env;
      say(`a chunk=${counted.chunk} single=${computed.single} instanced=${counted.instanced} lodCopy=${counted.lod} `
        + `scrolledCopy=${computed.scrolled} flare=${counted.flare} line=${counted.line} other=${counted.other} `
        + `opaque=${lists.opaque} blended=${lists.blended} alphaPass=${lists.alpha} detail=${counted.detail} env=${counted.env} draws=${a}`);

      // (b), (c) and (d): the run rule over the entries each admits.
      const places = drawPlaces(map);
      const refused = Object.fromEntries(REFUSALS.map((r) => [r, 0])) as Record<PropRefusal, number>;
      const saved = { b: { base: 0, detail: 0, env: 0, merged: 0 }, c: { base: 0, detail: 0, env: 0, merged: 0 }, d: { base: 0, detail: 0, env: 0, merged: 0 } };
      let bEntries = 0, cEntries = 0, refusedApart = 0, ties = 0, bParts = 0, cParts = 0;
      map.props.forEach((prop, index) => {
        if (prop.facade !== 0) return;
        const facts = partFacts.get(index)!;
        const single = placementsOf(prop) === 1;
        const instanced = !single && facts.some((f) => f.branch === 'instanced');
        if (!single && !instanced) return;
        if (instanced && !placementsApart(prop.parts, prop.matrices, PLACEMENTS_APART_MARGIN)) { refusedApart++; return; }
        // The key each rule merges by; an instanced entry's parts drawn a mesh a placement, or blended, stay apart.
        const keyAt = (i: number): string | null => {
          const part = prop.parts[i]!;
          const key = propRunKey(part, prop, map.detail);
          if (single || key === null) return key;
          if (facts[i]!.branch !== 'instanced' || blendedEither(map, part)) return null;
          return facts[i]!.passes.detail > 0 ? `${key}|c${(part.centre ?? []).join(',')}` : key;
        };
        const runs = propRuns(prop.parts, (_, i) => keyAt(i), places);
        // Invariants: the runs cover the parts in order, a run's members are consecutive, no run mixes two keys, and
        // its members carry the same passes.
        expect(runs.flatMap((r) => r.members), `${prop.modelName} #${index} covered in order`).toEqual(prop.parts);
        for (const run of runs) {
          run.members.forEach((m, j) => expect(m, `${prop.modelName} #${index} consecutive`).toBe(prop.parts[run.first + j]));
          if (run.key === null) { if (run.tie) ties++; continue; }
          for (let j = 0; j < run.members.length; j++) {
            expect(keyAt(run.first + j), `${prop.modelName} #${index} one key`).toBe(run.key);
            expect(facts[run.first + j]!.passes, `${prop.modelName} #${index} one pass set`).toEqual(facts[run.first]!.passes);
          }
        }
        for (const part of prop.parts) { const r = propMergeRefusal(part, prop); if (r) refused[r]++; }
        const s = groupSaving(runGroups(runs), (i) => facts[i]!.passes);
        const into = single ? saved.b : saved.c;
        into.base += s.base; into.detail += s.detail; into.env += s.env; into.merged += s.merged;
        if (single) { bEntries++; bParts += prop.parts.length; } else { cEntries++; cParts += prop.parts.length; }
        // (d): one draw a key, whatever lies between, no cut for a tie.
        const byKey = new Map<string, number[]>();
        prop.parts.forEach((_, i) => { const k = keyAt(i); if (k !== null) byKey.set(k, [...(byKey.get(k) ?? []), i]); });
        const d = groupSaving([...byKey.values()].map((members) => ({ size: members.length, at: members[0]! })), (i) => facts[i]!.passes);
        saved.d.base += d.base; saved.d.detail += d.detail; saved.d.env += d.env; saved.d.merged += d.merged;
      });
      const sum = (s: { base: number; detail: number; env: number }): number => s.base + s.detail + s.env;
      const b = a - sum(saved.b);
      const c = b - sum(saved.c);
      const d = a - sum(saved.d);
      say(`b entries=${bEntries} parts=${bParts} runsMerged=${saved.b.merged} savedBase=${saved.b.base} savedDetail=${saved.b.detail} `
        + `savedEnv=${saved.b.env} ties=${ties} ${REFUSALS.map((r) => `${r}=${refused[r]}`).join(' ')} draws=${b}`);
      say(`c entries=${cEntries} parts=${cParts} refusedApart=${refusedApart} margin=${PLACEMENTS_APART_MARGIN} runsMerged=${saved.c.merged} `
        + `savedBase=${saved.c.base} savedDetail=${saved.c.detail} savedEnv=${saved.c.env} draws=${c}`);
      say(`d keysMerged=${saved.d.merged} savedBase=${saved.d.base} savedDetail=${saved.d.detail} savedEnv=${saved.d.env} draws=${d}`);

      // (e): one draw a material over the single, unbanded, not alternate placements.
      let eMembers = 0;
      const eMaterials = new Set<string>();
      for (const prop of map.props) {
        if (prop.facade !== 0 || placementsOf(prop) !== 1 || prop.alternate) continue;
        const path = scrollPathOf(map, prop.paths?.[0]);
        for (const part of prop.parts) {
          if (part.lod ?? prop.lod) continue;
          eMembers++;
          eMaterials.add(`${materialOf(part)}|${path ?? ''}`);
        }
      }
      const e = a - eMembers + eMaterials.size;
      say(`e members=${eMembers} materials=${eMaterials.size} draws=${e}`);

      // (f) and (g).
      const items = (m: Map<string, number>): number => [...m.values()].reduce((x, y) => x + y, 0);
      say(`f items=${items(alphaByMaterial)} materials=${alphaByMaterial.size} top=${top(alphaByMaterial)}`);
      say(`g flares=${items(flareByMaterial)} materials=${flareByMaterial.size} top=${top(flareByMaterial)}`);
      expect(items(alphaByMaterial)).toBe(lists.alpha);
      expect(items(flareByMaterial)).toBe(counted.flare);

      // Task 2 as built (the arm on): every packet still drawn once (a merged run counts its `propPieces`), and the draws
      // between (b) and (a) -- (b) merges the detail and environment passes too, which the arm refuses (`propBindsPass`).
      const built = buildWorld(map);
      const pieces = built.propObjects.reduce((n, o) => n + ((o.userData['propPieces'] as number | undefined) ?? 1), 0);
      expect(pieces, 'the arm on: each packet drawn once').toBe(world.propObjects.length);
      const builtObjects = [...built.worldObjects, ...built.propObjects];
      const on = builtObjects.length + builtObjects.reduce((n, o) => { const p = passesOf(o); return n + p.detail + p.env; }, 0);
      // Codex's finding on a006c208b7: the map's extent (far plane, fallback fog: `matchMount.ts:1390-1392`) is the
      // unmerged build's to the float -- a run grows it by its members' own boxes, never its combined one.
      say(`EXTENT off=${JSON.stringify([world.box.min.toArray(), world.box.max.toArray()])} on=${JSON.stringify([built.box.min.toArray(), built.box.max.toArray()])}`);
      expect(built.box.min.toArray(), 'the extent min, arm on against off').toEqual(world.box.min.toArray());
      expect(built.box.max.toArray(), 'the extent max, arm on against off').toEqual(world.box.max.toArray());
      const runs = built.propObjects.filter((o) => o.userData['propPieces'] !== undefined).length;
      say(`on runs=${runs} draws=${on}`);
      expect(on).toBeLessThanOrEqual(a);
      expect(on).toBeGreaterThanOrEqual(b);
      // The review's F5: the arm merges on every census map, and its draws are `ON_DRAWS` (derived from the disc since the
      // 'doubleSided' refusal; a box to confirm). A run's members (`PROP_RUN_MEMBER`) are children of its draw, never in
      // `propObjects`: not counted.
      expect(runs).toBeGreaterThan(0);
      expect(on).toBe(ON_DRAWS[name]);
      built.dispose();
      world.dispose();

      say(`TOTAL a=${a} b=${b} c=${c} d=${d} e=${e} on=${on} alphaItems=${lists.alpha} flares=${counted.flare} refusedApart=${refusedApart}`);
      expect(b).toBeLessThanOrEqual(a);
      expect(c).toBeLessThanOrEqual(b);
      expect(d).toBeLessThanOrEqual(c);
      expect(e).toBeLessThanOrEqual(a);
    }, 300_000);
  });
}
