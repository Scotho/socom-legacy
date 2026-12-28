# @s2u/viewer

The browser page: this package reads a player's own disc image, draws the maps and menus with three.js, takes the input,
plays the sound, and joins a match. It also holds the shared simulation -- movement, weapons, doors, the wire -- which the
match server imports from here, and the launcher, the forge (a map editor) and the project's web pages.

## Where to start reading
`vite.config.ts` lists every HTML page the build makes. The two that lead to the game are `index.html`, the launcher
(`src/console/main.ts`), and `setup/index.html` (`src/entry.ts`). Follow the page from its address to a match:

1. `src/pageEntry.ts` -- the address decides: the menus alone (`src/frontEnd.ts`), or for
   `/testroom` the map viewer (`src/main.ts`).
2. `src/worker.ts` and `src/loadMap.ts` -- a map decoded off the page's thread; `src/world.ts` turns it into three.js.
3. `src/mover.ts` -- `Walker`, the movement itself; `src/walk.ts` -- `WalkMode`, the page's use of it.
4. `src/net/client.ts` -- `NetClient`: commands up, snapshots down, prediction; `src/netPage.ts` -- `NetPage`, a match drawn.
5. `src/matchMount.ts` -- a match opened from the lobby, built from the pieces above.

## The files that matter most
- `src/sim.ts` -- the shared simulation's main parts, listed in its header; not every shared module is in it.
  `src/simMap.ts` -- a map read for it, with no textures or meshes.
- `src/net/protocol.ts`, `src/net/codec.ts`, `src/net/moverSim.ts` -- the messages, their bytes, one command applied.
- `src/net/loopback.ts` -- `LoopbackMatch`: the match server's own `Room` run inside the page for an offline match.
- `src/play.ts`, `src/animator.ts`, `src/remotePlayers.ts` -- the player's body, its clips, the other players.
- `src/traversal.ts`, `src/fireCore.ts`, `src/loadout.ts`, `src/worldState.ts` -- ladders and climbs, firing, kits, and
  what has moved or been used on the map.
- `src/renderer.ts`, `src/audio.ts`, `src/source.ts` -- the renderer, the sound, and where the page reads the game from.
- `src/console/`, `src/modern/`, `src/forge/`, `src/projectSite/` -- the launcher, its overlay, the forge, the web pages
  (`src/projectSite/README.md` says how to add content).

## What depends on it

`@s2u/match` imports many of these modules directly, by relative path, not only `src/sim.ts` and `src/net/`: `mover`,
`simMap`, `loadout`, `cameraRig`, `forge/` and dozens more. Search `match/src` before you change one: the change moves
the page and the server together. `@s2u/central` and `@s2u/playtest` import a few, and `socomlegacy/tools` many.

It goes the other way too: the page imports `match/src` (the room for offline play, the replay format, the bots), and
`vite.config.ts` imports `central/src/lobbyData.ts`. `package.json` declares neither package.

## Tests

From `socomlegacy/`: `npx vitest run packages/viewer/`, or one file, `npx vitest run packages/viewer/test/simBoundary.test.ts`.
Tests that need game data read `socomlegacy/test-fixtures/` (or `S2U_TEST_FIXTURES`), `SOCOM_DISC`, `SOCOM_ISO` or
`SOCOM_PC_ROOT`, and skip without it: a skip is not a pass. Tests run in Node; one that needs a document asks for `jsdom`
on its first line. The browser specs in `e2e/` are apart: `npm run e2e`, with extracted maps.

## What not to touch
- `src/sim.ts` and whatever `@s2u/match` imports decide the game (the simulation track), and `src/net/` is the wire:
  both are guarded classes, so a change to either needs two fresh reviews and the maintainer's word before it lands.
- Nothing `src/sim.ts` imports may reach three.js, the DOM or Web Audio: `test/simBoundary.test.ts` refuses it.
- `src/net/codecV10.ts`, `codecV15.ts` and `codecV16.ts` are frozen: old replays are read with them. Never edit one.
- Generated, never edited by hand: `src/voice/talkCueTable.generated.ts`, `src/forge/mapStills.ts`
  (`tools/forge-map-stills.ts`), `src/site/siteData.json` (`tools/sitePages.ts`), and the tables in
  `src/weaponPoints.ts` and `src/weaponPointsGait.ts`.
- `test/golden/*.json` are pinned data, each naming its source; `test/frozen/` holds old code kept as an oracle.
- Values cite the original (`FUN_...`, `D:L...`, a research note). Do not tune one; a new `*_READING` or `*_PLACEHOLDER`
  must be listed in its research note, or `tools/test/placeholderLedger.test.ts` fails.
