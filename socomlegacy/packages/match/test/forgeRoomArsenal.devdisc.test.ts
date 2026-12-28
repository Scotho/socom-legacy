// @vitest-environment node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { IsoAssetSource, type AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { DISC_ARCHIVE_STEMS } from '@s2u/archive/discArchives';
import { VALVE_OF_ITEM } from '@s2u/scene';
import { fsBlob } from '../../../tools/fmv-spike';
import { armoryFromDisc } from '../../viewer/src/armoryData';
import { loadKitSource, simKitsFromBytes } from '../../viewer/src/loadout';
import { ARSENAL_PRESETS, EMPTY_ARSENAL, mapWithArsenal } from '../../viewer/src/forge/arsenalSetting';
import type { ArsenalSetting } from '../../viewer/src/forge/layout';
import { forgeRoomKits } from '../src/forgeSimMap';

/**
 * FN-1a (simulation track; research 424): the Forge room's kits over the disc's own tables. For each of the arsenal's
 * three presets (`ARSENAL_PRESETS`: C4 in ARMORY, launchers in ARMORY, spawn with C4) over each MP base map the disc
 * holds (`DISC_ARCHIVE_STEMS`' `MP<n>`), the room's kits step (`forgeRoomKits`, what `MatchServer.makeForgeRoom` lays over
 * `simKitsFromBytes`) is checked against the disc: every item id in every resulting kit and every selectable id is an item
 * the disc's arsenal table (`RUN/ZWEAPON.ZAR`) holds (or the kit's empty and full-slot marks, 255 and 254); every valve
 * name written is one the map's `mission.rdr` Valves or `VALVE_OF_ITEM` (`FUN_003cf1f0` D:L322760-322968) names; and the
 * room's step returns what the page's step (`mapWithArsenal`) returns for the same kits and layout.
 *
 * What that last check does NOT show (FN-1a's fresh review, finding 3): both sides here are handed the one `SimKits`
 * object, so their equality is the two functions' wiring (`forgeRoomKits` is `arsenalWith` with `forge: arsenal: ` notes),
 * not that the room's INPUT is the page's. That the inputs are equal is a reading, not this test: the room reads its base's
 * kits with `simKitsFromBytes` over the base archive's bytes (`MatchServer.makeForgeRoom`), and the page's map loader
 * builds `LoadedMap.arsenal` with the same `simKitsFromBytes` over the same archive's bytes (`viewer/src/loadMap.ts`), the
 * same `RUN/ZWEAPON.ZAR` and `RUN/READERC.ZAR` read once a source (`loadKitSource`). Loading every MP map whole through
 * `loadMap` for the page's side was left out: it is a whole-map load each, far past this file's budget.
 *
 * FN-1a fix round 2 (R2-2, research 424 section 7): the second case shows, on every MP map, that the lobby's ARMORY
 * window may take its type kits from the map's kits by the roster's index -- each `armoryFromDisc` roster character
 * (`armoryRoster`) is the map's `kits[side][index]` (`mapKits`), the same type, the same character and the same loadout,
 * so with no arsenal override the window's kits are unchanged.
 *
 * The kits step reads no game type (`arsenalWith` reads the valves and the kits only), so one comparison a map covers every
 * game type its base supports. Skips without the dev disc (SOCOM_DISC / SOCOM_ISO / SOCOM_PC_ROOT): a skip is said, never a
 * pass. Expected at the RED commit: red (no `forgeRoomKits`); at the head, green with the disc. The second case (fix round
 * 2) is a CONTROL: green before and after, as it reads only what exists.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP2.ZDB')));
const ISO = process.env.SOCOM_ISO;
const HAVE = !!DISC || (!!ISO && existsSync(ISO));
const MP_STEMS = DISC_ARCHIVE_STEMS.filter((s) => /^MP\d+$/.test(s));
const VALVE_NAMES = new Set(VALVE_OF_ITEM.values());
const MARKS = new Set([254, 255]);

describe.skipIf(!HAVE)(`FN-1a: the Forge room's arsenal over every MP map's disc tables${HAVE ? '' : ' (no dev disc: SOCOM_DISC / SOCOM_ISO / SOCOM_PC_ROOT -- skipped)'}`, () => {
  let image: ReturnType<typeof fsBlob> | null = null;
  afterAll(() => image?.close());

  it("every preset over every MP base: known items and valves only; the room's kits step returns the page's step's for one input", async () => {
    const source: AssetSource = DISC ? new FsAssetSource(DISC) : new IsoAssetSource(image = fsBlob(ISO!));
    const kitSource = await loadKitSource(source);
    expect(kitSource, 'RUN/ZWEAPON.ZAR and RUN/READERC.ZAR read').not.toBeNull();
    const items = kitSource!.table.arsenal.items;
    let maps = 0;
    for (const stem of MP_STEMS) {
      let bytes: Uint8Array;
      try { bytes = await source.read(`RUN/${stem}.ZDB`); } catch { continue; }     // a map this disc does not hold
      maps++;
      const own = simKitsFromBytes(kitSource!, bytes);
      expect(own.map, `${stem}: its arsenal read`).not.toBeNull();
      const baseValves = own.map!.valves;
      for (const preset of ARSENAL_PRESETS) {
        const setting: ArsenalSetting = preset.apply(EMPTY_ARSENAL, baseValves);
        const where = `${stem} / ${preset.id}`;
        for (const name of Object.keys(setting.valves)) expect(VALVE_NAMES.has(name), `${where}: valve ${name} written`).toBe(true);
        const room = forgeRoomKits(own, { settings: { arsenal: setting } });
        const page = mapWithArsenal({ arsenal: own }, setting);
        expect(room.kits, where).toEqual(page.map.arsenal);
        expect(room.notes, where).toEqual(page.refused.map((w) => `forge: arsenal: ${w}`));
        const m = room.kits!.map!;
        for (const name of m.valves.keys()) expect(baseValves.has(name) || VALVE_NAMES.has(name), `${where}: valve ${name}`).toBe(true);
        for (const side of ['seal', 'terrorist'] as const) {
          for (const id of m.selectable[side]) expect(items.has(id), `${where}: ${side} selectable ${id}`).toBe(true);
          for (const k of m.kits[side]) {
            for (const id of k.loadout) expect(items.has(id) || MARKS.has(id), `${where}: ${side} ${k.type} carries ${id}`).toBe(true);
          }
        }
      }
    }
    expect(maps, 'MP maps read off the disc').toBeGreaterThan(0);
  }, 300_000);

  it("CONTROL (fix round 2, R2-2 (b)): every MP map's ARMORY roster character is the map's kit of its side and index", async () => {
    const source: AssetSource = DISC ? new FsAssetSource(DISC) : new IsoAssetSource(image ??= fsBlob(ISO!));
    const kitSource = await loadKitSource(source);
    expect(kitSource, 'RUN/ZWEAPON.ZAR and RUN/READERC.ZAR read').not.toBeNull();
    let maps = 0;
    for (const stem of MP_STEMS) {
      let bytes: Uint8Array;
      try { bytes = await source.read(`RUN/${stem}.ZDB`); } catch { continue; }
      maps++;
      const own = simKitsFromBytes(kitSource!, bytes);
      const data = await armoryFromDisc(source, `RUN/${stem}.ZDB`, stem, { models: false, world: true });
      expect(data.roster?.characters.length ?? 0, `${stem}: its roster read`).toBeGreaterThan(0);
      for (const c of data.roster!.characters) {
        const k = own.map!.kits[c.side][c.index];
        expect(k, `${stem} ${c.column}: a map kit at ${c.side} ${c.index}`).toBeDefined();
        expect([k!.type, k!.character, [...k!.loadout]], `${stem} ${c.column}`).toEqual([c.type, c.character, [...c.loadout]]);
      }
    }
    expect(maps, 'MP maps read off the disc').toBeGreaterThan(0);
  }, 600_000);
});
