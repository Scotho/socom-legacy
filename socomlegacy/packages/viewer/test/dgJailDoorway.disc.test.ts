// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DG_JAIL_DOORWAY_BOX_ADAPTATION, DG_JAIL_DOORWAY_OWNERS_ADAPTATION } from '../src/net/startLine';
import { simMapFromBytes, type SimMap } from '../src/simMap';

/**
 * DG-JAIL-DOORWAY (`../src/net/startLine`; an intentional divergence approved by the owner, OT.R170). A dev-disc test: it
 * skips without `SOCOM_DISC`. The rule reads its walls by `CollisionOwner.path`, with no map's name in hand, so the seven
 * listed owners must be Desert Glory's (MP6) and no other archive's -- every map archive on the disc, the campaign's
 * included, as `vigiCeiling.disc.test.ts` holds OT.R140's six -- and each must stand in the rule's box on MP6.
 * Archive paths are passed as `RUN/<file>` (`simMapFromBytes`' stem takes the text after the last '/').
 */

const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const RUN = DISC ? resolve(DISC, 'RUN') : '';
const HAVE_DISC = !!RUN && existsSync(RUN);
const archives = HAVE_DISC ? readdirSync(RUN).filter((f) => /^MP?\d+\.ZDB$/i.test(f)).sort() : [];
const readMap = (file: string): SimMap => simMapFromBytes(new Uint8Array(readFileSync(resolve(RUN, file))), `RUN/${file}`);
const LISTED = new Set<string>(DG_JAIL_DOORWAY_OWNERS_ADAPTATION);

describe.skipIf(!HAVE_DISC)("DG-JAIL-DOORWAY: the seven doorway owners are MP6's and no other map's, campaign included", () => {
  it('every listed owner is on MP6 with a face touching the box; no other archive holds any listed owner', () => {
    const elsewhere: string[] = [], unread: string[] = [], lines: string[] = [];
    const { min, max } = DG_JAIL_DOORWAY_BOX_ADAPTATION;
    let seenMp6 = false;
    for (const file of archives) {
      let map: SimMap;
      try { map = readMap(file); } catch (err) { unread.push(`${file} (${String(err).slice(0, 80)})`); continue; }
      const mp6 = /^MP6\.ZDB$/i.test(file);
      if (mp6) seenMp6 = true;
      const inBox = new Map<string, number>();
      for (const o of map.grid.objects) {
        if (o.kind !== 'collision' || !LISTED.has(o.owner.path)) continue;
        if (!mp6) { elsewhere.push(`${file}: ${o.owner.path}`); continue; }
        // A face touches the box when its own bounds overlap it (the rule reads the crossing point; this is the coarse sanity).
        let n = inBox.get(o.owner.path) ?? 0;
        for (const p of o.polys) {
          const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
          for (let i = 0; i < p.points.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a]!, p.points[i + a]!); hi[a] = Math.max(hi[a]!, p.points[i + a]!); }
          if ([0, 1, 2].every((a) => hi[a]! >= min[a]! && lo[a]! <= max[a]!)) n++;
        }
        inBox.set(o.owner.path, n);
      }
      if (mp6) for (const path of DG_JAIL_DOORWAY_OWNERS_ADAPTATION) {
        lines.push(`${path}: ${inBox.get(path) ?? 0} face(s) touching the box`);
        expect(inBox.get(path) ?? 0, `${path} on MP6, in the box`).toBeGreaterThan(0);
      }
    }
    console.log(['DG-JAIL-DOORWAY OWNERS (MP6)', ...lines,
      `archives read: ${archives.length - unread.length} of ${archives.length}${unread.length ? ` -- UNREAD: ${unread.join('; ')}` : ''}`,
      `other archives holding a listed owner: ${elsewhere.length ? elsewhere.join('; ') : 'none'}`].join('\n'));
    expect(archives.length, 'map archives found').toBeGreaterThan(1);
    expect(seenMp6, 'MP6 read').toBe(true);
    expect(unread, 'every archive read').toEqual([]);
    expect(elsewhere, 'a listed owner on another map').toEqual([]);
  }, 600_000);
});
