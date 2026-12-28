# @s2u/central

The online services behind the game: accounts and login, briefing rooms and the game list, clans, friends, the ladder and
stats, and the HTTP routes that serve them. It is also the server process: `src/publicMain.ts` starts these services and the
`MatchServer` of `@s2u/match` on one port. What happens inside a match is `@s2u/match`'s, not this package's.

## Where to start reading
There is no `src/index.ts`; the process starts at `src/publicMain.ts`. Follow a player from login to a game:

1. `src/publicMain.ts` -- the header lists the main environment variables; the body builds the services and mounts the
   routes. Without `DATA_DIR` no account or lobby service is mounted; without `SOCOM_DISC` it exits, unless it hosts
   no match itself.
2. `src/accountHttp.ts` and `src/accounts.ts` -- `/account/create`, `/account/login`, `/account/logout`; `AccountService`.
3. `src/lobbyHttp.ts` and `src/lobby.ts` -- the `/lobby/*` requests; `RoomService` holds the rooms and the games.
4. `src/bridge.ts` -- `createServices` wires the services together; `GameBridge` joins a listed game to its match room.
5. `src/serviceStore.ts` -- `ServiceStore`: accounts, clans, friends, records and the results' journal, in
   `services.sqlite` under `DATA_DIR`. It is not all that must last: beside it are the hosts list, the lobbies' and
   notices' files, the operator's texts and the game tokens' private keys (`token-keys.json`), and replays go to
   `REPLAYS_DIR`.

## The files that matter most
- `src/storeWriter.ts`, `src/hashWorker.ts`, `src/renderWorker.ts` -- worker threads: store writes, password hashes, cards.
- `src/clans.ts`, `src/friends.ts`, `src/ladder.ts`, `src/loadoutStore.ts` -- one service each, over the store.
- `src/stats/results.ts` -- `ResultsWorker`, which applies a match's results to the accounts; `src/stats/boards.ts` -- the
  leaderboard's data, served by `src/leaderboardHttp.ts`; `src/statsApiHttp.ts` -- the public stats routes.
- `src/splitEnv.ts`, `src/directory.ts`, `src/placement.ts`, `src/controlLink.ts` -- with `SPLIT=1`, games run on other
  hosts: the list of hosts, the choice of one, and the socket each host keeps open to central.
- `src/tickets.ts`, `src/gameToken.ts` -- the signed token a player takes to a match server; `src/hostResults.ts` -- the
  intake of a host's signed results.
- `src/forgeLobby.ts`, `src/replay/http.ts`, `src/serverTexts.ts` -- forge lobbies, the replay list, the server's texts.
- `src/cli/` -- the operator's commands; `main.ts` runs them for the first arguments `host`, `notice`, `ff`, `op` and `ops`.

## What depends on it

No other package's `src/` imports it, but the page's build does: `viewer/vite.config.ts` imports `src/lobbyData.ts`,
so a change there can break the page. `@s2u/playtest` starts `main.ts` as a process. The page reaches it over HTTP
(`viewer/src/connectHost.ts`), and `@s2u/host` over the control link, whose constants are written on both sides
(`host/src/link.ts`). Tests in `@s2u/match`,
`@s2u/host` and `@s2u/viewer`, and some of `socomlegacy/tools`, import its files.

## Tests

From `socomlegacy/`: `npx vitest run packages/central/`, or one file, `npx vitest run packages/central/test/accounts.test.ts`.
Tests that need game data read `socomlegacy/test-fixtures/` (or `S2U_TEST_FIXTURES`), `SOCOM_DISC` or `SOCOM_PC_ROOT`, and
skip without it: a skip is not a pass. Files share a module graph per worker (`vitest.config.ts`): keep no shared state.
The files listed in `vitest.alone.config.ts` are timed on the wall clock and run after the others: keep the host quiet.

## What not to touch
- Sign-in, bans and stored data are guarded classes (AGENTS.md, "How to work", 8): a change to them needs both readers
  and the main controller's word before it lands. The HTTP services are this project's own (the product track,
  OT.R27), even where a reply carries the original's words.
- The store's schema only moves forward: an older database is migrated, a newer one is refused. Add a step; do not edit an
  old one. `test/serviceStoreMigration.test.ts` holds this, with `test/fixtures/schema1.sql` as an old database.
- `src/discDigests.json` is written by `tools/hostDigests.ts` from a disc. Never edit it by hand.
- Never log or store a password or a remember token as given: the header of `src/accounts.ts` states what is kept.
- The `/account/*` and `/lobby/*` replies carry the original's fields or status codes, cited in the files. Do not change
  one to suit the page.
