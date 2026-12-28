import { describe, expect, it } from 'vitest';
import { CONTENT_MAP_CODES, contentAssetKey, gameplayDigest, readContentMapDefinition, type ContentLayout, type ContentMapDefinition, type ContentRef } from '@s2u/creator-contracts';
import { MAP_PACK, MAP_REF, minimalMapJson, PROP_PACK } from '../../creator-contracts/test/contentMapFixtures';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { readAssetDefinition, type AssetDefinition } from '../../viewer/src/packs/content/assets';
import { propMatrix } from '../../viewer/src/packs/content/collision';
import { ContentMapLoadError, loadContentMap } from '../../viewer/src/packs/content/map';
import { simMapFromBytes } from '../../viewer/src/simMap';
import type { VictoryData } from '../../viewer/src/victoryData';
import { solidJson } from '../../viewer/test/packs/contentFixtures';
import { compileContentSimMap, compiledContentSimMap, ContentMapOffline, type ContentLibrary } from '../src/creator/contentMap';
import { composeForgeSimMap } from '../src/forgeSimMap';

/**
 * FCW-10 (product track; a browser/server adaptation with no original): the room's map of an authored map
 * (`compileContentSimMap`) is the page's (`loadContentMap`) -- one provider, one digest -- and the forge's room compose
 * routes a content base there only when it is handed the map (the solo and offline paths); the lobby's server never is.
 */

const defOf = (json: Record<string, unknown> = minimalMapJson()): ContentMapDefinition => {
  const got = readContentMapDefinition(json, MAP_REF);
  if (Array.isArray(got)) throw new Error(got.map((d) => d.code).join(', '));
  return got;
};
const CRATE = readAssetDefinition(solidJson(), { kind: 'pack', pack: PROP_PACK, assetId: 'crate' }) as AssetDefinition;
const resolve = (ref: ContentRef): AssetDefinition | null => (ref.assetId === 'crate' ? CRATE : null);
/** A library as `contentLibraryOf` gives one, by hand: invented values, only to be carried through (S3b item 3). */
const VICTORY: VictoryData = { variants: [], missing: ['stub: no victory dance read'] };
const LIBRARY: ContentLibrary = { victory: VICTORY, defaultMaterial: 'STUB_MATERIAL' };
const withProp = minimalMapJson({ props: [{ content: { kind: 'pack', pack: PROP_PACK, assetId: 'crate' }, at: [5, 0, 5], yaw: 0.5 }], dependencies: [PROP_PACK] });

describe('FCW-10 compileContentSimMap', () => {
  it('compiles the same polygon set, owners, slots, objectives and grid as the page loads (canonical compiled equality)', async () => {
    for (const json of [minimalMapJson(), withProp]) {
      const def = defOf(json);
      const sim = compileContentSimMap(def, resolve, LIBRARY);
      const page = await loadContentMap(def, { resolveAsset: resolve });
      expect(Array.from(sim.ground.points)).toEqual(Array.from(page.ground!.points));
      expect(Array.from(sim.ground.fields)).toEqual(Array.from(page.ground!.fields));
      expect(sim.ground.owners).toEqual(page.ground!.owners);
      expect(sim.ground.grid).toEqual(page.ground!.grid);
      expect(sim.slots).toEqual(page.slots);
      expect(sim.respawns).toEqual(page.respawns);
      expect([sim.gameType, sim.bombStart]).toEqual([page.gameType, page.bombStart]);
      expect(sim.meta?.actions).toEqual(page.actions);
      expect(sim.ai).toEqual(page.ai);
      const compiled = await compiledContentSimMap(def, { resolveContent: resolve, library: LIBRARY });
      expect(compiled.digest).toBe(page.content.digest);
      expect(compiled.digest).toBe(await gameplayDigest(def));
    }
  });

  it('a prop not resolved refuses the compile whole', () => {
    expect(() => compileContentSimMap(defOf(withProp), null, LIBRARY)).toThrow(/not available/);
  });

  it('S3b item 3: carries the declared library\'s victory data and default material; with no library it is refused, never invented', async () => {
    const sim = compileContentSimMap(defOf(), resolve, LIBRARY);
    expect(sim.victory).toBe(VICTORY);
    expect(sim.defaultMaterial).toBe('STUB_MATERIAL');
    const refused = (() => { try { compileContentSimMap(defOf(), resolve, null); return null; } catch (e) { return e; } })();
    expect(refused).toBeInstanceOf(ContentMapLoadError);
    expect((refused as ContentMapLoadError).diagnostics.map((d) => d.code)).toEqual([CONTENT_MAP_CODES.libraryUnavailable]);
    expect(CONTENT_MAP_CODES.libraryUnavailable).toBe('map.LIBRARY_UNAVAILABLE');
    await expect(compiledContentSimMap(defOf(), { resolveContent: resolve })).rejects.toBeInstanceOf(ContentMapLoadError);
  });
});

const MP72 = fixture('RUN/MP72.ZDB');
const read = async (stem: string): Promise<Uint8Array> => {
  const bytes = fixture(`RUN/${stem}.ZDB`);
  if (!bytes) throw new Error(`no ${stem}`);
  return bytes;
};
const contentLayout = (): ContentLayout => {
  const content: ContentRef = { kind: 'pack', pack: PROP_PACK, assetId: 'crate' };
  return {
    forge: 1, base: { kind: 'content', ref: MAP_PACK, mapId: 'yard', library: 'MP72' },
    pieces: [{ asset: contentAssetKey(content), m: propMatrix([-100, 0, 100], 0), content }],
    spawns: [], requires: [PROP_PACK],
  };
};

describe('FCW-10 composeForgeSimMap routes a content base (H273/H274: offline only)', () => {
  it('with no map handed to it (the lobby\'s server) a content base is refused before anything is read', async () => {
    let reads = 0;
    await expect(composeForgeSimMap(contentLayout(), async (s) => { reads++; return read(s); })).rejects.toBeInstanceOf(ContentMapOffline);
    expect(reads).toBe(0);
  });

  it.skipIf(!MP72)(`solo: the content map is the base, the layout's pieces on it, the library lends kits and bodies${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, async () => {
    const def = defOf();
    const { map, missing, archive } = await composeForgeSimMap(contentLayout(), read, null, resolve, (base) => (base.mapId === 'yard' ? def : null));
    expect(archive).toBe('MP72');
    expect(missing).toBe(0);
    expect(map.ground.owners.map((o) => o.path)).toEqual(['content/floor', 'content/divider', 'forge/piece_0']);
    expect(map.slots).toEqual(compileContentSimMap(def, resolve, LIBRARY).slots);
    expect(map.gameType).toBe(1);
    // S3b item 3: the library's own victory data and default material, as simMapFromBytes reads them off its archive
    const library = simMapFromBytes(MP72!, 'RUN/MP72.ZDB');
    expect(map.victory).toEqual(library.victory);
    expect(map.defaultMaterial).toBe(library.defaultMaterial);
  });

  it.skipIf(!MP72)(`solo: a library that is not on the disc refuses the compose before any map is composed${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, async () => {
    const def = defOf();
    const gone = { ...contentLayout(), base: { ...contentLayout().base, library: 'MP99' } };
    await expect(composeForgeSimMap(gone, read, null, resolve, () => def)).rejects.toThrow(/MP99/);
  });
});
