import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap, type LoadedMap, type LoadedMesh } from '../src/loadMap';
import { makeTexture } from '../src/world';
import { materialSpec } from '../src/materialSpec';
import { heldBandDrawn } from '../src/heldBand';
import { SCOPE_NODE, THERMAL_SCOPE_NODE } from '../src/sights';
import {
  HELD_MERGE_SLOTS, heldMergeKey, heldMergeRefusal, heldRuns,
  type HeldKeyFacts, type HeldRefusal, type HeldRun, type HeldSampler,
} from '../src/heldMerge';

/**
 * XBOX-PERF piece 1, the census (product track: a CPU-side browser adaptation; nothing the game computes changes): for
 * every held weapon of the map, how many draws it is today (one a packet, column (a)), how many runs of consecutive
 * same-key packets the merge would make (column (b)), and how many with the side left out of the key (column (c), the
 * census's own question: what double-sided pieces cost). The same three for the pieces drawn in hand with the plain kit.
 * It asserts only invariants and prints a `HELD-CENSUS ` line a weapon and a `HELD-CENSUS TOTAL ` line, for a box's log.
 *
 * A disc test: the served tree's Frostfire (WEAP_GEO is identical on every map, R610); skipped, and said, without it.
 */
const here = dirname(fileURLToPath(import.meta.url));
const SERVED = resolve(here, '../../../public/maps');
const present = existsSync(resolve(SERVED, 'RUN/MP2.ZDB'));

const REFUSALS: readonly HeldRefusal[] = ['untextured', 'shadow', 'kit', 'blend', 'mipped', 'filters', 'lanes'];
/** The range of the in-hand test: the eye this far from the node's origin (as `weaponLodBand.test.ts`'s in-hand case). */
const IN_HAND = 2;

const bandOf = (p: LoadedMesh): string => (p.lod && p.lodAt ? `${JSON.stringify(p.lod)}@${p.lodAt.join(',')}/${p.lodLast ?? false}` : '');
const kitOf = (p: LoadedMesh): string => (p.node === SCOPE_NODE ? SCOPE_NODE : '');
/** Drawn in hand with the plain kit: not the thermal scope, and unbanded or its band drawn at `IN_HAND` from its origin. */
const inHand = (p: LoadedMesh): boolean => {
  if (p.node === THERMAL_SCOPE_NODE) return false;
  if (!(p.lod && p.lodAt)) return true;
  const [x, y, z] = p.lodAt;
  return heldBandDrawn({ band: p.lod, at: p.lodAt, last: p.lodLast ?? false }, { x, y, z }, { x: x + IN_HAND, y, z, magnification: 1 });
};

interface Row {
  pieces: number; runs: number; runsSideIgnored: number;
  handPieces: number; handRuns: number; handRunsSideIgnored: number;
  maxTextures: number; refused: Record<HeldRefusal, number>;
}

describe.skipIf(!present)(`XBOX-PERF piece 1: the held weapons' merge census${present ? '' : ' (no served tree: skipped)'}`, () => {
  it('every weapon: runs <= pieces, side-ignored runs <= runs, every run within the slots and uniform in side, band and kit', async () => {
    const map: LoadedMap = await loadMap(new FsAssetSource(SERVED), 'RUN/MP2.ZDB');
    const weapons = Object.entries(map.weapons ?? {});
    expect(weapons.length).toBeGreaterThan(0);

    // The page's own texture build (`./world` `makeTexture`), one a texture name; its sampler read off the texture.
    const samplers = new Map<string, HeldSampler | null>();
    const samplerOf = (p: LoadedMesh): HeldSampler | null => {
      const name = p.textureName;
      if (name === null) return null;
      if (samplers.has(name)) return samplers.get(name)!;
      const rgba = map.textures[name];
      let s: HeldSampler | null = null;
      if (rgba) {
        const t = makeTexture(rgba, materialSpec(map.textureFlags[name], p.fog, true, p.cull), map.textureMips?.[name]);
        s = { minFilter: t.minFilter, magFilter: t.magFilter, wrapS: t.wrapS, wrapT: t.wrapT, colorSpace: t.colorSpace, flipY: t.flipY };
      }
      samplers.set(name, s);
      return s;
    };
    const factsOf = (p: LoadedMesh, ignoreSide = false): HeldKeyFacts => ({
      flags: p.textureName === null ? undefined : map.textureFlags[p.textureName], sampler: samplerOf(p), ...(ignoreSide ? { ignoreSide } : {}),
    });

    const total: Row = { pieces: 0, runs: 0, runsSideIgnored: 0, handPieces: 0, handRuns: 0, handRunsSideIgnored: 0, maxTextures: 0,
      refused: Object.fromEntries(REFUSALS.map((r) => [r, 0])) as Record<HeldRefusal, number> };
    const handRunCount = (runs: HeldRun<LoadedMesh>[]): number => runs.filter((r) => inHand(r.members[0]!)).length;

    for (const [model, weapon] of weapons) {
      const parts = weapon.parts;
      const runs = heldRuns(parts, (p) => heldMergeKey(p, factsOf(p)));
      const sideIgnored = heldRuns(parts, (p) => heldMergeKey(p, factsOf(p, true)));
      const refused = Object.fromEntries(REFUSALS.map((r) => [r, 0])) as Record<HeldRefusal, number>;
      for (const p of parts) { const r = heldMergeRefusal(p, factsOf(p)); if (r) refused[r]++; }
      const row: Row = {
        pieces: parts.length, runs: runs.length, runsSideIgnored: sideIgnored.length,
        handPieces: parts.filter(inHand).length, handRuns: handRunCount(runs), handRunsSideIgnored: handRunCount(sideIgnored),
        maxTextures: Math.max(0, ...runs.map((r) => r.textures.length)), refused,
      };

      expect(row.runs, model).toBeLessThanOrEqual(row.pieces);
      expect(row.runsSideIgnored, model).toBeLessThanOrEqual(row.runs);
      for (const run of [...runs, ...sideIgnored]) expect(run.textures.length, model).toBeLessThanOrEqual(HELD_MERGE_SLOTS);
      for (const run of runs) {
        if (run.key === null) continue;
        const first = run.members[0]!;
        for (const m of run.members) {
          expect(m.cull, `${model} cull`).toBe(first.cull);
          expect(bandOf(m), `${model} band`).toBe(bandOf(first));
          expect(kitOf(m), `${model} kit`).toBe(kitOf(first));
        }
      }
      for (const run of sideIgnored) {
        if (run.key === null) continue;
        const first = run.members[0]!;
        for (const m of run.members) {
          expect(bandOf(m), `${model} band (side ignored)`).toBe(bandOf(first));
          expect(kitOf(m), `${model} kit (side ignored)`).toBe(kitOf(first));
        }
      }

      const reasons = REFUSALS.map((r) => `${r}=${refused[r]}`).join(' ');
      console.log(`HELD-CENSUS ${model} pieces=${row.pieces} runs=${row.runs} runsSideIgnored=${row.runsSideIgnored} `
        + `handPieces=${row.handPieces} handRuns=${row.handRuns} handRunsSideIgnored=${row.handRunsSideIgnored} `
        + `maxTextures=${row.maxTextures} ${reasons}`);
      total.pieces += row.pieces; total.runs += row.runs; total.runsSideIgnored += row.runsSideIgnored;
      total.handPieces += row.handPieces; total.handRuns += row.handRuns; total.handRunsSideIgnored += row.handRunsSideIgnored;
      total.maxTextures = Math.max(total.maxTextures, row.maxTextures);
      for (const r of REFUSALS) total.refused[r] += refused[r];
    }

    console.log(`HELD-CENSUS TOTAL weapons=${weapons.length} pieces=${total.pieces} runs=${total.runs} runsSideIgnored=${total.runsSideIgnored} `
      + `handPieces=${total.handPieces} handRuns=${total.handRuns} handRunsSideIgnored=${total.handRunsSideIgnored} `
      + `maxTextures=${total.maxTextures} ${REFUSALS.map((r) => `${r}=${total.refused[r]}`).join(' ')}`);
  }, 120_000);
});
