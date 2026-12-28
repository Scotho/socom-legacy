// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseSceneGraph, placeInstances, type WorldPoly } from '@s2u/scene';
import { groundPolygons } from '../../src/mover';
import { simMapFromBytes, stemOf } from '../../src/simMap';
import type { LoadedMap } from '../../src/loadMap';
import { groundWithout, placementsOf } from '../../src/forge/hide';

/**
 * A browser adaptation (FG.R2): the Forge's hide on Crossroads (RUN/MP72.ZDB). The hull files a palm tree's trunk twice
 * -- under its instance node (`worldmodel/palmtree1`) and under the model realised beneath it
 * (`worldmodel/palmtree1=palmtree1`); hiding `palmtree1@1321,44,1579` left the instance node's 48 polygons standing,
 * invisible (the owner, in Play: "look into what is causing collision issues here"). The props are read as the room's
 * forge reads an archive (`match/src/forgeSimMap.ts` `archiveParts`: `placeInstances`, one entry a model), the hull as
 * the page's (`simMapFromBytes`). Off the dev disc (`SOCOM_DISC`; skipped -- and said so -- without it).
 */

const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const PATH = 'RUN/MP72.ZDB';
const HAVE_DISC = DISC !== '' && existsSync(join(DISC, PATH));

function crossroads(): LoadedMap {
  const bytes = new Uint8Array(readFileSync(join(DISC, PATH)));
  const models = parseSceneGraph(Zar.parse(zdbMember(bytes, parseZdb(bytes), `${stemOf(PATH)}_GEO.ZED`)));
  const byModel = new Map<string, { matrices: number[]; paths: string[] }>();
  for (const p of placeInstances(models, 'worldmodel')) {
    if (p.modelName === 'worldmodel') continue;
    const e = byModel.get(p.modelName) ?? { matrices: [], paths: [] };
    e.matrices.push(...p.world);
    e.paths.push(p.path);
    byModel.set(p.modelName, e);
  }
  const props = [...byModel].map(([modelName, e]) => ({ modelName, matrices: Float32Array.from(e.matrices), paths: e.paths }));
  return { props, ground: simMapFromBytes(bytes, PATH).ground } as unknown as LoadedMap;
}

/**
 * The measured palm's box (x 1319.6..1325.0, z 1576.9..1581.8): a polygon with every point inside it in x and z that
 * reaches above y 44 (the trunk's foot sits at 43.5).
 */
const inBox = (p: WorldPoly): boolean => {
  let top = -Infinity;
  for (let i = 0; i < p.points.length; i += 3) {
    const x = p.points[i]!, z = p.points[i + 2]!;
    if (x < 1319.5 || x > 1325.1 || z < 1576.8 || z > 1581.9) return false;
    top = Math.max(top, p.points[i + 1]!);
  }
  return top > 44;
};
/** A palm tree's polygon by its owner: the instance node or the model realised beneath it, wherever in the walk. */
const palm = (p: WorldPoly): boolean => /(^|\/)palmtree1(=palmtree1)?(\/|$)/.test(p.path);
const sig = (p: WorldPoly): string => `${p.path}|${Array.from(p.points, (v) => v.toFixed(3)).join(',')}`;

describe.skipIf(!HAVE_DISC)("Crossroads: a hidden palm tree's trunk, filed twice, goes from the hull whole (dev disc)", () => {
  it('hiding palmtree1@1321,44,1579 leaves no polygon in its box, and every other palm keeps all it had', () => {
    const map = crossroads();
    const hidden = placementsOf(map, ['palmtree1@1321,44,1579']);
    expect(hidden.size).toBe(1);
    const before = groundPolygons(map.ground!);
    const mine = before.filter(inBox);
    expect(new Set(mine.map((p) => p.path))).toEqual(new Set(['worldmodel/palmtree1', 'worldmodel/palmtree1=palmtree1']));
    // Two copies of one point data: the instance node's polygons are its model root's, point for point.
    const pts = (path: string) => mine.filter((p) => p.path === path).map((p) => Array.from(p.points, (v) => v.toFixed(3)).join(',')).sort();
    expect(pts('worldmodel/palmtree1')).toHaveLength(48);
    expect(pts('worldmodel/palmtree1')).toEqual(pts('worldmodel/palmtree1=palmtree1'));
    const after = groundPolygons(groundWithout(map, map.ground!, hidden));
    expect(after.filter(inBox).map((p) => p.path)).toEqual([]);
    const othersBefore = before.filter((p) => palm(p) && !inBox(p)).map(sig).sort();
    const palmsAfter = after.filter(palm).map(sig).sort();
    expect(othersBefore.length).toBeGreaterThan(0);
    expect(palmsAfter).toEqual(othersBefore);
    expect(after.length).toBe(before.length - mine.length);
  }, 120_000);
});
