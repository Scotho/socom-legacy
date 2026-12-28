# Frostroads

This is smoop's MP72 fan map under OT.R251, named Frostroads by the owner on 2026-12-20, smoop's consent given (first "Frostroads (by smoop)"; the credit left the name because it outran GAME DETAILS, and stays on the spawn-room posters). In code it keeps its first identity: `MP72-xmas`, the variant `xmas`, the `CROSSROADS_XMAS*` constants and these file names, on which recordings and the pinned revision depend. It uses the regular game, recording and match history paths. Its playlist key is `MP72-xmas`. The disc archive stays MP72. A zero-based alternate position distinguishes the event from ordinary Crossroads, including consecutive entries. No geometry diff or public asset export is required.

## What the patch enables

- Ranking: no map rule (the owner, 2026-12-20: "Dont changed ranked for any live maps. And include this in the set of ranked ones."). Every map, Frostroads included, is ranked under the ordinary rules: population, CPUs, privacy, respawn's own board.
- The event supports classic play and the owner's respawn option. Respawn uses the existing Suppression route. Stock MP72 keeps its original rules. The event uses human players only. The owner limited the event to player-created games on 2026-12-19. Keep 24/7 respawn on the existing bot maps. The event has no tested navigation graph.
- The live client and host require a matching pinned revision. The map loader checks the complete layout and referenced geometry. It rejects missing data or unsupported edits. Never substitute stock MP72 for a failed event load.
- The event writes replay format 6 with the variant and exact revision. Ordinary recordings still use format 5. Playback reads the archived package independently of live availability. Keep the original package and digest after retirement. Before a new revision replaces one that has been live, the old one is retained ("Retained revisions" below).

## Character models and hitboxes

The packaged map uses the Forge save's `settings.characters` as an appearance selection. For each team, leave the list empty to keep the base map or fill every ARMORY column with a disc multiplayer map and a zero-based type index. Repeated selections are valid. For example, four copies of `{ "map": "MP83", "index": 0 }` on each side give every SEAL and every Terrorist their own side's first Requiem model. The character choices are covered by the signed-off layout revision.

This is a browser adaptation for bundled maps. It borrows the character models, textures and matching hit skeletons through the Forge readers (research 95 and 425). The base map keeps its kits, weapon choices, menu portraits and saved loadouts. In particular, Requiem's default C4 stays out of the Crossroads kits. Ordinary Forge games retain their existing rules. Missing characters, mismatched hit bodies and incomplete stance or lean sets fail disc staging. Check both teams in all four slots, including after respawning and seeking a replay.

## Prepare the final package

Use a named save's `record` or the raw Forge layout, together with the exact bytes returned by `getGeometry(record.geometry)` in the authoring browser. Keep both files. The layout alone cannot restore the mesh. A rules draft is outside this package.

From `socomlegacy/`, set `SOCOM_DISC` to the disc root containing `RUN/` or append the root as a fourth argument. Use a new destination directory. The command verifies the exact layout and geometry with the shared game loader before writing either file. A release candidate needs `runtimeChecked: true`. The synthetic test helper also accepts a disc-free call for ungrouped layouts without character overrides or scripted sounds. This checks layout compatibility without validating donor archives.

Run the staging command in a private worktree.

```sh
npx tsx tools/variants/stageCrossroadsXmas.ts <layout.json> <stored.slge> packages/viewer/src/variants/data/MP72-xmas
```

Only `layout.json`, `geometry.slge`, the poster `frostroads.png` and the `revisions/` folder belong there (the stager wants a new directory: stage elsewhere and copy the two files in). The revision is the SHA-256 of the staged layout bytes including the final LF. The layout commits to the stored geometry by its reference. A prop change gives a new revision. Keep both files private, outside the public export, and present on the match host beside the viewer source as well as in the built client. The player supplies the base and donor archives.

## What a build carries

`CROSSROADS_XMAS_BUNDLED` in `archive/src/mapNames.ts` decides whether page and host builds carry the pair; `CROSSROADS_XMAS_OPEN` decides whether new games may be made on it. Open implies bundled (`tools/test/crossroadsXmasBundle.test.ts`). Bundled without open still plays recordings.

- One check serves both builds: `match/src/crossroadsXmasBundle.ts`. With the constant false, nothing is carried: a built page holds neither file and no reference to them (`packages/viewer/crossroadsXmasBuild.ts` loads an empty table in place of `src/variants/crossroadsXmasFiles.ts`), and the host image stages nothing.
- With it true, the layout must hash to `CROSSROADS_XMAS_REVISION` and the geometry to the layout's reference, or the page build (`npm run build`) and the host image (`deploy/host/Dockerfile`) fail. A partial pair fails too.
- Where the whole directory is absent (the public source export), the build succeeds without the map and prints one line saying so. That build never offers the map: the page defines `__S2U_XMAS_FILES__` false, and a host offers it only with its files beside its bundles (`match/src/crossroadsXmasFiles.ts`; the supervisor refuses the placement, and central asks another host).
- The host image stages the pair under `/app/variants/MP72-xmas/`, byte for byte.
- Whatever the constant, the files are never in the service worker's precache list (`pwaPlugin.ts`). They are fetched only when the map is loaded.
- Keep the package out of the public export.

## Retained revisions: recordings outlive a pair

A recording names the exact revision it was made on, and plays only on that pair. So a revision that has been LIVE is kept when a new one replaces it. A pair that was pinned on the way and never released needs nothing.

- **Kept:** `de0d804f6d84...` (geometry `b8d726c0dc22...`), v0.4.45's pair, live from 2026-12-21. It is the only one: v0.4.45 is the first tag that carries the map, and its tree pins this revision; the pairs pinned before it (`117ac1d84251...`, `f192aba72c04...`) are in that tag's history and were no release's pair.
- **Where:** the two files, byte for byte, under `packages/viewer/src/variants/data/MP72-xmas/revisions/<revision>/`, and the revision in `CROSSROADS_XMAS_RETAINED` (`packages/viewer/src/variants/crossroadsXmasRetained.ts`).
- **What reads it:** playback alone. The decode worker takes the current revision or a retained one; `loadCrossroadsXmas` then reads that revision's own files under the same digest checks. Any other revision is refused in words, never drawn on stock Crossroads.
- **What must not:** live play. Rooms, hosts, central and the page's join know `CROSSROADS_XMAS_REVISION` only; a page on a retained revision is refused at the hello. `packages/match/test/crossroadsXmasRetained.test.ts` holds this, and that no live source names the list.
- **What a build carries:** the page build emits a retained pair beside the current one, as assets fetched only when such a recording is opened, never precached. A listed pair that is missing, partial or changed fails the build. The host image carries the current pair alone. The public export carries none.
- **The posters** are drawn on the current revision only. A recording on a retained one shows the bare wall behind each print; they have no collision.

To retire the current revision for a new pair:

1. Copy the released files, from the release's tag: `git show <tag>:<path> > <path>/revisions/<revision>/...` for `layout.json` and `geometry.slge`. Never re-stage or edit them.
2. Add the revision to `CROSSROADS_XMAS_RETAINED`, and in `SHIPPED` of `packages/match/test/crossroadsXmasRetained.test.ts` name the release its row shipped in and add the new pair's row after it. That test fails on a pin its table does not end with.
3. Stage and pin the new pair as below. A change to the map loader now has every retained pair to answer for: `packages/viewer/test/crossroadsXmasRetained.disc.test.ts` loads them through the worker (`S2U_XMAS_RECORDING=<file.s2r>` asks it with a real recording).

Each retained pair adds about 2.6 MB to the page build's files and nothing to a page load.

## Open, close, roll back

- **Open:** set `CROSSROADS_XMAS_BUNDLED` and `CROSSROADS_XMAS_OPEN` to true, and change nothing else, then build the page and every host image from that commit. Check each build's line names the pinned revision. A host without the pair never takes the map.
- **Close the event, keep its replays:** set `CROSSROADS_XMAS_OPEN` false and leave `CROSSROADS_XMAS_BUNDLED` true. New games stop, and recordings still load.
- **Close entirely:** set both false, or revert the opening commit. The builds then carry no file of the map, a retained pair included, and its recordings refuse with the map missing.
- **Roll back central:** see the server-side work on `agent/xmas-servers`. Once event recordings exist, central must not be rolled back past this release: v0.4.44's central serves their stored rules as an object, and its page's replay list fails to parse it (`central/src/serviceStore.ts`).

## Servers, a release under way, and a rollback

- **Who runs the rooms.** Production central makes none (`SPLIT=1`, `SPLIT_LOCAL_HOST=0`), so its staged release carries neither file. Its hosts do. A central with the local host on (the single-process image, the local stack, a test box) verifies the pair beside it at its start and, without it, refuses a game naming the event (`central/src/localEvent.ts`). The maker sees "Create Game Failed!", as for a map not offered. From a source checkout the pair is found and the room is made.
- **A host without the files.** It refuses the placement, also when the event comes later in the play list, and central asks the next host. With none left the create fails in the same words.
- **Central first, hosts after.** An event game goes only to a host at central's own release, never to one in the release grace. Until the first host has updated, creating the event fails cleanly. An old page lists every game, and the event room refuses it in words.
- **The stored recording.** The event's row in `replays` has `map` = `MP72-xmas` and plain `rules_json`, with no schema step. A release from before the event lists it under that word and refuses to play it. A page rolled back to v0.4.45 knows that release's pair alone (`de0d804f6d84...`): it plays the recordings made on it and refuses those made on a later pair in words, never drawing them on stock Crossroads. While central is rolled back, a connected host's inventory can rewrite the row as plain MP72. The host's next inventory under a release that knows the event restores it.

## Release checks still open

1. Review `checkCollisionFor`, `otherForgeLobbyRefusals`, donor availability, custom settings and authored objectives. The local MP72 extract lacked collision owner tags. If an edit needs them the loader refuses the map. Check the saved geometry with the author, then compare drawing and collision on the host and client at the cuts, ramps and boundaries.
2. Set `CROSSROADS_XMAS_REVISION` to the reported digest in `archive/src/mapNames.ts`. Keep `CROSSROADS_XMAS_OPEN` false until the package is ready for testing. In an isolated build with the switch on, exercise mixed MP72 slots, reconnects and a replay seek. Verify the picker, credited title, loading art and ordinary classic and respawn score reporting. Confirm the release offer tests against the expanded roster when opening.
3. Finish the bomb and spawn pass on the authored map. In respawn check both teams, death and respawn, site interactions, HUD, audio and a full round. Check stock Crossroads and the Christmas classic mode separately. Baseline MP72 has 24 starts and 24 respawn points per team. This does not verify clearance through the edited geometry.
4. If borrowing Blizzard snow, verify all five snow textures and actual rendering. The MP1 program was readable in a local disc probe, but the MP72 effect lookup reported `effect_snow.tif` and `effect_snow02.tif` through `effect_snow05.tif` absent. No snow placement or rendering fix is included.
5. Confirm creator clearance, review, gate and the event assets on all participating builds before release. Keep the existing 24/7 configuration unchanged.
6. On retirement drain the event rooms and close the switch. Retain the revision and bundled files to watch saved recordings. Verify playback with the switch off and refusal with mismatched data.

## Verification

Focused tests include `packages/archive/test/mapNames.test.ts`, `packages/central/test/{ffXmasRotation,crossroadsXmasRespawn,hostResultsFacts,matchRecords}.test.ts`, `packages/match/test/{matchGame,ffRotation,replayDayVariant,bundledRoster,crossroadsXmasMap.disc,crossroadsXmasTable.disc,crossroadsXmasRetained}.test.ts`, `packages/viewer/test/crossroadsXmasReplayWorker.test.ts`, `packages/viewer/test/variants/crossroadsXmas*` and `tools/test/stageCrossroadsXmas.test.ts`. The disc-backed tests use `SOCOM_DISC` and an in-memory save. No fan package is embedded in the tests.
