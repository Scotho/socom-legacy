# How SOCOM Legacy works

[Back to the README](../README.md)

## How it fits together

<p align="center">
  <img src="../socomlegacy/docs/media/how-it-fits-together.jpg" alt="How SOCOM Legacy fits together: the player's browser and disc, the central server with accounts, lobby, social, stats and directory, and hosts that each run match servers, one for each game" width="100%">
</p>

- The **client** reads your disc and runs offline on its own.
- **Central** signs players in, lists briefing rooms, places games and records results.
- A **Host** runs the Match processes and routes players to their game.
- **Match** runs the simulation, game rules and scoring for one room.

The [local setup guide](../socomlegacy/docs/SETUP.md) covers both server modes and client-only releases.
The project's hosted account management and anti-cheat remain private.

### How the original did it

<p align="center">
  <img src="../socomlegacy/docs/media/original-network.svg" alt="How SOCOM II connected on the PlayStation 2: consoles logged in and browsed through the Medius online service, and a relay passed messages between them during a match. No server ran the match: one player's console was the host, the shooter's console decided a bullet's hit, and the console of the player who was hit took the damage" width="100%">
</p>

- **Then:** no server ran the match. One player's console was the host and ran the round. **Here:** a match server runs
  every game.
- **Then:** the shooter's console decided whether a bullet hit. **Here:** the match server decides, for all players alike.
- **Then:** when the host left, another player's console took over. **Here:** the match doesn't depend on any player's
  machine.

This is how we read the game's code; we haven't measured it on the original servers.

## How it is built

| path | what |
|---|---|
| `socomlegacy/packages/viewer` | the page: launcher, front end, match client, test room, Forge |
| `socomlegacy/packages/{archive,gs,mesh,scene,sound,fmv,card,ui}` | the disc's readers and the engine's pieces: archives, GS textures, meshes, scenes, sound banks, movies, the memory card, the original's UI |
| `socomlegacy/packages/match` | shared room, bots, hostages and replay format, plus the match server on multiplayer releases |
| `socomlegacy/packages/central` | lobby data and, on multiplayer releases, accounts, social features and results |
| `socomlegacy/packages/host` | local supervisor and game routing on releases with separate Match processes |
| `socomlegacy/tools` | disc tools, the capture harness's pieces, glTF export |
| `socomlegacy/docs` | [the mission](../socomlegacy/docs/MISSION.md), [the process](../socomlegacy/docs/PROCESS.md), [the data sources](../socomlegacy/docs/DATA_SOURCES.md), about 340 research notes, specs, the roadmap |
| `shared/` | the design system, the fonts, the brand |
