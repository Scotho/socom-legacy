# @s2u/match

The match server's game: this package seats players in a room, runs their commands through the shared simulation, decides
the round, and sends every page its snapshots and events. It also holds the bots, the hostages, the replay recorder and
the arithmetic of a round's stats. It keeps no accounts and no lobby list: its sources import nothing of `@s2u/central`.

The movement and weapon rules the page shares are in `@s2u/viewer`; the room here decides the hits, the rounds and the
bomb with them. `src/` imports the viewer's modules directly, by relative path (`../../viewer/src/...`): `sim.ts`, but
also `mover`, `net/`, `simMap`, `loadout`, `forge/` and dozens more. Before you change a viewer file, search
`match/src` for it.

## Where to start reading
There is no `src/index.ts`: other packages import the module they need. Follow a player from the socket to a snapshot:

1. `src/server.ts` -- `MatchServer`: the HTTP and WebSocket listener, the map loads and the rooms (`makeRoom`, `addRoom`).
2. `src/room.ts` -- `Room`: the authority for one match. Read `hello` (a join), then `step` (one tick). It is very long;
   search for a method instead of reading it through.
3. `src/game.ts` -- `MatchGame`: one placed game with its seats, and `src/gameLobby.ts` -- `PreMatch`: READY and the launch.
4. `src/matchProcess.ts` -- the process that runs one game; its header lists the environment variables. `src/pipe.ts` is
   the message pipe between that process and the host's supervisor.

## The files that matter most
- `src/bomb.ts`, `src/extraction.ts`, `src/worldDrops.ts` -- the bomb, the hostages in the room, the dropped weapons.
- `src/hostageAi.ts`, `src/hostageFollow.ts`, `src/hostagePath.ts` -- what a hostage decides, how it follows, its path.
- `src/roomBots.ts`, `src/bots/matchBots.ts`, `src/bots/navigation.ts` -- the room's bots. Their decisions are the
  project's own, not the original's; the header of `matchBots.ts` says so.
- `src/replay/format.ts`, `src/replay/recorder.ts` -- the `.s2r` replay file and what the room writes into it.
- `src/stats/roomResults.ts`, `src/stats/accountStats.ts`, `src/stats/rating.ts` -- a round's results, career record, rating.
- `src/standing.ts`, `src/forgeProcess.ts` -- the other two room processes: a standing room and a forge lobby.

## What depends on it

`@s2u/central` runs `MatchServer` in its own process, `@s2u/host` starts the processes above, and both import many
more of these modules directly; `@s2u/playtest` and `socomlegacy/tools` use it too. `@s2u/viewer` runs the same `Room`
inside the page for an offline match (`viewer/src/net/loopback.ts`), and also imports `replay/`, `extraction`,
`bots/`, `botGates`, `creator/rules` and others. Whatever the page reaches must work without a socket or Node, not
only `src/room.ts`.

## Tests

From `socomlegacy/`: `npx vitest run packages/match/`, or one file, `npx vitest run packages/match/test/joinState.test.ts`.
Tests that need game data read `socomlegacy/test-fixtures/` (or `S2U_TEST_FIXTURES`), `SOCOM_DISC` or `SOCOM_PC_ROOT`, and
skip without it: a skip is not a pass. Files share a module graph per worker (`vitest.config.ts`): keep no shared state.
The files listed in `vitest.alone.config.ts` are timed on the wall clock and run after the others: keep the host quiet.

## What not to touch
- Do not import a file that starts itself (such as `standing.ts` or `forgeProcess.ts`) from another source: a
  bundle would start that process. Shared constants go in `src/binds.ts`; `test/entryModules.test.ts` holds the rule.
- Values cite the original (`FUN_...`, `D:L...`, a research note). Do not tune one; a new `*_READING` or `*_PLACEHOLDER`
  must be listed in its research note, or `tools/test/placeholderLedger.test.ts` fails.
- What the room decides is the game itself (the simulation track), and what it sends is the wire: both are guarded
  classes, so a change to either needs two fresh reviews and the maintainer's word before it lands.
- A change to the bytes of a message is a change to the wire (`viewer/src/net/protocol.ts`) and to the replay file:
  raise `PROTOCOL_VERSION`, leave the frozen codecs alone (`viewer/src/net/codecV10.ts`, `codecV15.ts`,
  `codecV16.ts`), and keep old recordings readable (`decodeRecords` in `src/replay/format.ts`).
