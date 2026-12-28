import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { effectsFromDisc } from '../src/effectData';

// A browser adaptation (FG.R2; the owner, 2026-12-19: "oh yeah do the snowflake too"): a Forge emitter lent from
// another map (smoop's MP72 layout's ambient.MP82:snow_falling) draws its particles with the donor map's own bitmaps.
const root = resolve(process.env.SOCOM_DISC ?? fileURLToPath(new URL('../../../test-fixtures', import.meta.url)));
const present = existsSync(resolve(root, 'RUN/MP72.ZDB')) && existsSync(resolve(root, 'RUN/MP82.ZDB'));
describe.skipIf(!present)('a lent effect draws its donor map\'s bitmaps (disc)', () => {
  it('MP72 borrowing MP82\'s snow_falling decodes every particle texture it names', async () => {
    const data = await effectsFromDisc(new FsAssetSource(root), 'RUN/MP72.ZDB', 'MP72', { path: 'RUN/MP82.ZDB', names: ['snow_falling'] });
    const snow = data.programs.find((p) => p.name.toLowerCase() === 'snow_falling');
    expect(snow).toBeDefined();
    const lent = new Set(['snow_falling']);
    for (const p of data.programs) for (const s of p.sequences) for (const o of s.ops) if (o.op === 'call') lent.add(o.anim.toLowerCase());
    const names = new Set<string>();
    for (const p of data.programs) {
      if (!lent.has(p.name.toLowerCase())) continue;
      for (const s of p.sequences) for (const o of s.ops) if (o.op === 'particles') for (const t of o.source.textures) names.add(t.name.toLowerCase());
    }
    expect(names.size).toBeGreaterThan(0);
    const decoded = new Set(data.textures.map(([n]) => n));
    expect({ absent: [...names].filter((n) => data.absent.includes(n) || !decoded.has(n)) }).toEqual({ absent: [] });
  });

  it('without a borrow, MP72 reads as before: no snow_falling and no MP82 bitmaps', async () => {
    const data = await effectsFromDisc(new FsAssetSource(root), 'RUN/MP72.ZDB', 'MP72');
    expect(data.programs.some((p) => p.name.toLowerCase() === 'snow_falling')).toBe(false);
  });
});
