// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { archiveParts } from '../../match/src/forgeSimMap';
import { groundWithout } from '../src/forge/hide';
import { loadMap } from '../src/loadMap';
import { simMapFromBytes } from '../src/simMap';
import type { GroundData } from '../src/mover';

/**
 * R4B-09 (research 383; Codex's finding on PR #683): r0004's MP72 crate cap hangs under its crate, as the original
 * attaches it (the cap node `AddChild`ed to the crate, node vtable +0x18 on the crate at r4 0x2d719c; G1b §4), so the
 * Forge's hide (`forge/hide.ts` `groundWithout`: the owners at or under the hidden placement's path, and, for a placement drawn
 * as an instance's model (`crate=crate`), those under the instance node's own path) takes the cap with
 * the crate -- on the page's hull (`loadMap`) and the room's (`simMapFromBytes`, the props the forge room reads off
 * `archiveParts`).
 */
const MP72 = fixture('RUN/MP72.ZDB');
const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const CAP = /\/r0004@0x2d7180$/;
const caps = (g: GroundData): string[] => g.owners.filter((o) => CAP.test(o.path)).map((o) => o.path);

describe.skipIf(!MP72)(`R4B-09: hiding a crate_bananas_stacked4 in the Forge takes its r0004 cap${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('the room: the cap sits under the crate, and groundWithout drops it with the crate', () => {
    const map = simMapFromBytes(MP72!, 'RUN/MP72.ZDB');
    const props = archiveParts(MP72!, 'RUN/MP72.ZDB', map.ground).props;
    expect(caps(map.ground)).toEqual(['worldmodel/crate_bananas_stacked4/r0004@0x2d7180', 'worldmodel/crate_bananas_stacked4/r0004@0x2d7180']);
    const prop = props.findIndex((p) => p.modelName === 'crate_bananas_stacked4');
    const index = props[prop]!.paths!.indexOf('worldmodel/crate_bananas_stacked4=crate_bananas_stacked4');
    expect(index).toBeGreaterThanOrEqual(0);
    const left = groundWithout({ props } as never, map.ground, new Set([`${prop}:${index}`]));
    expect(caps(left)).toHaveLength(1);
  });

  it('the page: the same, on the loaded map\'s hull and props', async () => {
    const map = await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP72.ZDB');
    const ground = map.ground!;
    expect(caps(ground)).toHaveLength(2);
    const prop = map.props.findIndex((p) => p.modelName === 'crate_bananas_stacked4');
    const index = map.props[prop]!.paths!.indexOf('worldmodel/crate_bananas_stacked4=crate_bananas_stacked4');
    expect(index).toBeGreaterThanOrEqual(0);
    expect(caps(groundWithout(map, ground, new Set([`${prop}:${index}`])))).toHaveLength(1);
  });
});

/**
 * LATER 707's review 1 (F1): the draw's `m_active` gate drops r0004's switched-off placements from the props, so their
 * owners -- which the room keeps off (`CollisionOwner.switchedOff`) -- belong to no forge placement. Hiding one placement
 * of a model r0004 switches some of off (MP71's barrels, MP72's baskets, MP73's chairs) takes that placement's own share
 * of the owners still on, never a switched-off one, and on MP72 exactly one basket's owners (the gate leaves two baskets
 * drawn over three; `3 % 2` used to hand each the whole path's owners, both baskets' collision) -- since the twin fix,
 * its root's owner and the instance node's twin of it, two.
 */
const DISC_RUN = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC, 'RUN') : '';
const archive = (stem: string): Uint8Array | null => fixture(`RUN/${stem}.ZDB`) ?? (DISC_RUN && existsSync(resolve(DISC_RUN, `${stem}.ZDB`)) ? new Uint8Array(readFileSync(resolve(DISC_RUN, `${stem}.ZDB`))) : null);
const SWITCHED: [string, RegExp][] = [['MP71', /^barrel_green_closed$/], ['MP72', /^basket_open_up$/], ['MP73', /^room_chair01$/]];

for (const [stem, model] of SWITCHED) {
  const bytes = archive(stem);
  describe.skipIf(!bytes)(`LATER 707: the Forge's hide on ${stem}'s r0004-switched model${bytes ? '' : ' (fixture and SOCOM_DISC absent: skipped)'}`, () => {
    it('hiding one drawn placement drops its own share of the owners still on, none switched off', () => {
      const map = simMapFromBytes(bytes!, `RUN/${stem}.ZDB`);
      const props = archiveParts(bytes!, `RUN/${stem}.ZDB`, map.ground).props;
      const wrong: string[] = [];
      let seen = 0;
      props.forEach((p, prop) => {
        if (!model.test(p.modelName)) return;
        p.paths!.forEach((path, index) => {
          seen++;
          const eq = path.lastIndexOf('=');
          const at = (o: { path: string }): boolean => o.path === path || o.path.startsWith(`${path}/`) || (eq > path.lastIndexOf('/') && o.path.startsWith(`${path.slice(0, eq)}/`));
          const on = map.ground.owners.filter((o) => o.count > 0 && !o.switchedOff && at(o)).length;
          // Each realised root's twin, the instance node's copy of its polygons (`forge/hide.ts` `ownersOfPlacement`):
          // the owners still on at the path without its `=model`, shared out as the root's are.
          const twins = eq > path.lastIndexOf('/') ? map.ground.owners.filter((o) => o.count > 0 && !o.switchedOff && o.path === path.slice(0, eq)).length : 0;
          const n = p.paths!.filter((q) => q === path).length;
          const left = groundWithout({ props } as never, map.ground, new Set([`${prop}:${index}`]));
          const dropped = map.ground.owners.length - left.owners.length;
          const want = (on % n === 0 ? on / n : on) + (twins % n === 0 ? twins / n : twins);
          if (dropped !== want) wrong.push(`${path}#${index}: dropped ${dropped}, want ${want}`);
          if (left.owners.filter((o) => o.switchedOff).length !== map.ground.owners.filter((o) => o.switchedOff).length) wrong.push(`${path}#${index}: a switched-off owner dropped`);
          // One basket's own pair: its root's owner and the instance node's twin of it.
          if (stem === 'MP72' && dropped !== 2) wrong.push(`${path}#${index}: MP72 basket drops ${dropped}, want 2`);
        });
      });
      expect(seen).toBeGreaterThan(0);
      expect(wrong).toEqual([]);
    });
  });
}
