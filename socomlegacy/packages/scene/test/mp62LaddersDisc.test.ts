// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { APP_LADDER, findLadders, identityLike, parseSceneGraph, worldCollision, type SceneNode } from '../src/index';

/**
 * A17 (research 86 section 2.10; reading, pending review), dev-disc: the read its "no build" rests on. r0004's ladder
 * table (`FUN_002aaa50` D4:L158821-158853) moves a class-2 polygon up to a parent named `g253` on MP62 alone, so each
 * `g253` is one record over a span and its cap. On the disc each of the four ladders has its OWN `g253`, both pieces at
 * the identity, and `findLadders` already joins a span with its cap: four records there, four ladders here. Were one
 * `g253` shared, or a child offset, r0004 and the port would differ. Skipped without `SOCOM_DISC`.
 */
const FILE = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC, 'RUN', 'MP62.ZDB') : '';
const have = FILE !== '' && existsSync(FILE);

function models(): SceneNode[] {
  const bytes = new Uint8Array(readFileSync(FILE));
  return parseSceneGraph(Zar.parse(zdbMember(bytes, parseZdb(bytes), 'MP62_GEO.ZED')));
}
const heights = (n: SceneNode): number[] => {
  const ys = n.collision.flatMap((p) => [...p.points].filter((_, i) => i % 3 === 1));
  return [Math.min(...ys), Math.max(...ys)];
};
const walk = (n: SceneNode, see: (n: SceneNode, parent: SceneNode | null) => void, parent: SceneNode | null = null): void => {
  see(n, parent);
  for (const c of n.children) walk(c, see, n);
};

describe.skipIf(!have)(`A17: MP62's ladders under g253${have ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  it('four g253 nodes under worldmodel, each with g220 (the cap) then climbme (the span) at the identity, one class-2 quad each, and no other class-2 polygon', () => {
    const all = models(), parents: SceneNode[] = [];
    let g253 = 0, ladderPolys = 0;
    for (const m of all) walk(m, (n, parent) => {
      if (n.name === 'g253') { g253++; if (parent?.name === 'worldmodel') parents.push(n); }
      ladderPolys += n.collision.filter((p) => p.appflags === APP_LADDER).length;
    });
    expect(g253).toBe(4);
    expect(parents).toHaveLength(4);
    expect(ladderPolys).toBe(8);
    for (const p of parents) {
      expect(p.collision).toEqual([]);
      expect(p.children.map((c) => c.name)).toEqual(['g220', 'climbme']);
      for (const c of p.children) {
        expect(identityLike(c.matrix), c.name).toBe(true);
        expect(c.children).toEqual([]);
        expect(c.collision.map((q) => [q.appflags, q.ptcount])).toEqual([[APP_LADDER, 4]]);
      }
      const [cap, span] = p.children.map(heights) as [number[], number[]];
      expect(span[0]).toBeCloseTo(0, 3);
      expect(cap[0]).toBeCloseTo(span[1]!, 3);          // the cap stands on the span
      expect(cap[1]! - cap[0]!).toBeCloseTo(9.95, 2);
    }
  });

  it('findLadders joins each span with its cap: four ladders, one a g253', () => {
    const ladders = findLadders(worldCollision(models()));
    expect(ladders).toHaveLength(4);
    for (const l of ladders) {
      expect(l.path).toContain('g253/climbme');
      expect(l.capTop - l.top).toBeCloseTo(9.95, 2);
    }
  });
});
