# @s2u/archive

Where the disc's bytes come from and how its containers open. An `AssetSource` hands out files by disc path
(`RUN/MP2.ZDB`, forward slashes); the readers here open the three container formats on top of it -- a ZDB archive, a
ZAR/ZED key tree, a compiled `.rdr` script -- and list the maps a disc holds. It decodes no model, sound or picture:
those are `@s2u/mesh`, `@s2u/sound` and `@s2u/scene`. It imports no other package.

## Where to start reading
`src/index.ts` is the main export. Follow a map's name from a disc to a string:

1. `src/assetSource.ts` -- `AssetSource` (`list`, `read`), `RangedAssetSource` (`readRange`, `size`), and `streamFile`
   for a file too large to hold whole.
2. `src/isoAssetSource.ts` -- `IsoAssetSource`: a disc image as a `Blob`, read as ISO9660 one range at a time. The
   header says which images it refuses by name.
3. `src/zdb.ts` -- `parseZdb`, `zdbEntry`, `zdbMember`: a map archive's table of contents and one member of it.
4. `src/zar.ts` -- `Zar.parse` and `Zar.find`: a ZAR or ZED archive's key tree.
5. `src/rdr.ts` -- `parseRdr` and `rdrGet`: a compiled script as nested lists of tokens.
6. `src/mapIndex.ts` -- `listMaps` and `mapName` put the five together; `ServedIndex` is a served tree's `index.json`.

## The files that matter most
- `src/httpAssetSource.ts`, `src/directoryAssetSource.ts`, `src/fsAssetSource.ts` -- the other sources: a served tree,
  a picked folder, a directory on disk. The last touches `node:fs`, so it is exported only from `@s2u/archive/node`.
- `src/zarMembers.ts` -- `readZarMembers`: named members of a large archive without reading the rest.
- `src/bytes.ts` -- `Reader`, the little-endian reads every reader here goes through.
- `src/frontEndFiles.ts`, `src/readSet.ts` -- the disc files the menus read, and the set the page keeps in storage.
- `src/mapNames.ts`, `src/discArchives.ts`, `src/respawnMaps.ts` -- the map-name table, the disc's archive stems, the
  respawn maps. Each has its own entry (`@s2u/archive/mapNames`, ...), so a caller can load it without the readers;
  `src/index.ts` exports `mapNames` as well; of the other two it passes on only `CAMPAIGN_STEMS`.
- `src/discIdentity.ts` -- which releases of the game a disc may be, by the executable its `SYSTEM.CNF` boots.
- `src/texManifest.ts` -- a map's texture manifest. `src/memberOverride.ts` -- the test room's member overrides.

## What depends on it

Every other package that reads game data: `@s2u/viewer` most, then `@s2u/scene`, `@s2u/central`, `@s2u/match` and
`@s2u/ui`; `@s2u/sound`, `@s2u/gs`, `@s2u/mesh`, `@s2u/playtest`, `@s2u/fmv` and `@s2u/host` too, and `socomlegacy/tools`.
A change to a reader here moves the page, the match server and the tools together.

## Tests

From `socomlegacy/`: `npx vitest run packages/archive/`, or one file, `npx vitest run packages/archive/test/zdb.test.ts`.
Most tests build their own bytes; `test/isoImage.ts` writes a small ISO9660 image in memory for them. Tests that need
game data read `socomlegacy/test-fixtures/` (or `S2U_TEST_FIXTURES`, `test/fixtures.ts`), `SOCOM_DISC` or `SOCOM_ISO`, and
skip without it: a skip is not a pass. Files share a module graph per worker (`vitest.config.ts`): keep no shared state.

## What not to touch
- `test/golden/*.json` are pinned data, each naming its source. Do not edit one to make a test pass.
- `src/respawnMaps.ts` imports nothing, on purpose: Node loads it natively. Keep it free of imports.
- `src/discArchives.ts` imports no reader (only `mapNames.ts`), so its users load nothing heavy. Keep it so.
- `src/readChunk.ts` is a leaf so that `assetSource.ts` and `isoAssetSource.ts` do not import each other.
- `src/memberOverride.ts` is a browser adaptation: with nothing installed a read returns the disc's own bytes.
- Offsets and sizes cite a research note (`36 §1`, ...). Do not change one without re-reading it at its source.
