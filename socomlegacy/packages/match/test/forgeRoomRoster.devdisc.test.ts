// @vitest-environment node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { IsoAssetSource, type AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { DISC_ARCHIVE_STEMS } from '@s2u/archive/discArchives';
import { fsBlob } from '../../../tools/fmv-spike';
import { loadKitSource, simKitsFromBytes, type SimKits } from '../../viewer/src/loadout';
import { loadSimSkeletons, type TypeSkeletons } from '../../viewer/src/simMap';
import { withRoster, type RosterMap } from '../../viewer/src/forge/rosterSetting';
import type { CharacterRoster, RosterPick } from '../../viewer/src/forge/layout';
import { forgeRoomRoster } from '../src/forgeSimMap';

/**
 * FN-1b (simulation track; research 425): the Forge room's character roster over the disc's own tables. Every MP map the
 * disc holds (`DISC_ARCHIVE_STEMS`' `MP<n>`) is a donor once: each of its types on both sides (its `chartype.rdr`
 * `navyseals` and `terrorists`, at most four) is lent, as one roster, to one base -- the next MP map in the list, so every
 * map is a base once too. For each: the room's step (`forgeRoomRoster`, what `MatchServer.makeForgeRoom` calls over the
 * donor's `simKitsFromBytes` and `loadSimSkeletons`) keeps every column and notes nothing; each lent column's kit and
 * skeleton exist and are the donor type's (the skeleton's `character` the kit's); every item id in a lent kit is one the
 * disc's `RUN/ZWEAPON.ZAR` table holds (or the empty and full-slot marks, 255 and 254); and the room's kits equal the
 * page's step's (`withRoster`) for one input.
 *
 * What that last check does NOT show (as research 424's dev-disc file says of its own): both sides are handed one
 * `SimKits` per map, so their equality is the shared column rule's wiring (`rosterLending`); that the room's donor kits
 * are the page's `LoadedMap.arsenal` is a reading -- both are `simKitsFromBytes` over the same archive's bytes.
 *
 * Skips without the dev disc (SOCOM_DISC / SOCOM_ISO / SOCOM_PC_ROOT): a skip is said, never a pass.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP2.ZDB')));
const ISO = process.env.SOCOM_ISO;
const HAVE = !!DISC || (!!ISO && existsSync(ISO));
const MP_STEMS = DISC_ARCHIVE_STEMS.filter((s) => /^MP\d+$/.test(s));
const MARKS = new Set([254, 255]);

describe.skipIf(!HAVE)(`FN-1b: the Forge room's roster over every MP map as a donor${HAVE ? '' : ' (no dev disc: SOCOM_DISC / SOCOM_ISO / SOCOM_PC_ROOT -- skipped)'}`, () => {
  let image: ReturnType<typeof fsBlob> | null = null;
  afterAll(() => image?.close());

  it('every MP map lends all its types to the next: each column kept, its kit and skeleton the donor type, known items only, the page kits', async () => {
    const source: AssetSource = DISC ? new FsAssetSource(DISC) : new IsoAssetSource(image = fsBlob(ISO!));
    const kitSource = await loadKitSource(source);
    expect(kitSource, 'RUN/ZWEAPON.ZAR and RUN/READERC.ZAR read').not.toBeNull();
    const items = kitSource!.table.arsenal.items;
    const maps: { stem: string; kits: SimKits; skeletons: TypeSkeletons }[] = [];
    for (const stem of MP_STEMS) {
      let bytes: Uint8Array;
      try { bytes = await source.read(`RUN/${stem}.ZDB`); } catch { continue; }     // a map this disc does not hold
      maps.push({ stem, kits: simKitsFromBytes(kitSource!, bytes), skeletons: await loadSimSkeletons(source, `RUN/${stem}.ZDB`) });
    }
    expect(maps.length, 'MP maps read off the disc').toBeGreaterThan(1);
    maps.forEach((donor, i) => {
      const base = maps[(i + 1) % maps.length]!;
      const where = `${donor.stem} -> ${base.stem}`;
      expect(donor.kits.map, `${donor.stem}: its arsenal read`).not.toBeNull();
      const picks = (side: 'seal' | 'terrorist'): RosterPick[] => donor.kits.map!.kits[side].slice(0, 4).map((_, index) => ({ map: donor.stem, index }));
      const roster: CharacterRoster = { seal: picks('seal'), terrorist: picks('terrorist') };
      const layout = { base: { kind: 'map' as const, archive: base.stem }, settings: { characters: roster } };
      const room = forgeRoomRoster(base.kits, layout, (s) => (s === donor.stem ? { kits: donor.kits, skeletons: donor.skeletons } : null), base.skeletons);
      expect(room.notes, where).toEqual([]);
      for (const side of ['seal', 'terrorist'] as const) {
        const kits = room.kits!.map!.kits[side];
        expect(kits.length, `${where} ${side}: every column kept`).toBe(roster[side].length);
        kits.forEach((k, c) => {
          const at = `${where} ${side} ${c + 1}`;
          expect(k, at).toBe(donor.kits.map!.kits[side][c]);
          for (const id of k.loadout) expect(items.has(id) || MARKS.has(id), `${at}: carries ${id}`).toBe(true);
          const skel = room.skeleton![side][c];
          expect(skel, `${at}: its skeleton read`).not.toBeNull();
          expect(skel, at).toBe(donor.skeletons[side][c]);
          expect(skel!.character, `${at}: the skeleton is the kit's type`).toBe(k.character);
        });
      }
      const pageMap = (archive: string, kits: SimKits): RosterMap => ({ archive, textures: {}, textureFlags: {}, arsenal: kits });
      const page = withRoster(pageMap(base.stem, base.kits), roster, (s) => (s === donor.stem ? pageMap(s, donor.kits) : null));
      expect(page.refused, where).toEqual([]);
      expect(room.kits!.map!.kits, where).toEqual(page.map.arsenal!.map!.kits);
    });
  }, 600_000);
});
