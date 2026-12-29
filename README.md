<p align="center">
  <a href="https://socomlegacy.com"><img src="shared/brand/socom-legacy-hero-play.jpg" alt="SOCOM Legacy: play now at socomlegacy.com" width="100%"></a>
</p>

<p align="center">
  <a href="https://discord.gg/RrtTEdvECV"><img alt="Join us on Discord" src="https://img.shields.io/badge/Discord-Join%20the%20squad-5865F2?logo=discord&logoColor=white"></a>
  <a href="LICENSE"><img alt="Licence: GPL-3.0" src="https://img.shields.io/badge/licence-GPL--3.0-1f6feb"></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white">
  <img alt="three.js" src="https://img.shields.io/badge/three.js-WebGPU%20%7C%20WebGL2-000000?logo=threedotjs&logoColor=white">
  <img alt="Node 24 recommended" src="https://img.shields.io/badge/node-24-3c873a?logo=nodedotjs&logoColor=white">
  <a href="CONTRIBUTING.md"><img alt="Contributions welcome" src="https://img.shields.io/badge/contributions-welcome-d4a017"></a>
</p>

**SOCOM II, rebuilt to play in your browser.** An open-source, faithful re-implementation of SOCOM II: U.S. Navy SEALs in
TypeScript and three.js, with online multiplayer on our own servers. It isn't an emulator: you bring your own disc.

<p align="center">
  <b><a href="https://socomlegacy.com">▶ Play now</a></b> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/STATUS.md">What works today</a> ·
  <a href="docs/HELP-WANTED.md">Help wanted</a> ·
  <a href="FAQ.md">FAQ</a> ·
  <a href="https://discord.gg/RrtTEdvECV">Discord</a>
</p>

<table>
  <tr>
    <td width="50%"><img src="socomlegacy/docs/media/launcher-menu.jpg" alt="The SOCOM Legacy launcher with its account menu open"><br>
      <sub><b>The launcher.</b> Pick up a controller and play.</sub></td>
    <td width="50%"><img src="socomlegacy/docs/media/main-menu.jpg" alt="The original title menu"><br>
      <sub><b>The original title menu</b>, drawn in your browser.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="socomlegacy/docs/media/respawn-list.jpg" alt="The game list with a 24/7 Respawn room"><br>
      <sub><b>24/7 Respawn:</b> a match with bots that is always open.</sub></td>
    <td width="50%"><img src="socomlegacy/docs/media/crossroads-match.jpg" alt="A round on Crossroads"><br>
      <sub><b>Crossroads</b>, a round under way.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="socomlegacy/docs/media/replay-viewer.jpg" alt="The replay viewer"><br>
      <sub><b>Replays:</b> watch any seat, or fly a free camera.</sub></td>
    <td width="50%"><img src="socomlegacy/docs/media/online-briefing-rooms.jpg" alt="A SOCOM II Online briefing room"><br>
      <sub><b>The briefing rooms</b>, as the original draws them.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="socomlegacy/docs/media/testroom.jpg" alt="The test room, ordinary and with wireframes"><br>
      <sub><b>The test room:</b> look at any map from the inside. Two shots of one place, side by side.</sub></td>
    <td width="50%"><img src="socomlegacy/docs/media/forge-editor.jpg" alt="The fan map Frostroads in the Forge"><br>
      <sub><b>The Forge:</b> edit a map and play it with friends. Shown: Frostroads, a fan map by smoop.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="socomlegacy/docs/media/clan-wars.jpg" alt="A draft of the clan ladder, with made-up clans"><br>
      <sub><b>Clan Wars, coming soon.</b> A draft with made-up clans and scores.</sub></td>
    <td width="50%"><img src="socomlegacy/docs/media/abandoned-day.jpg" alt="Abandoned by day"><br>
      <sub><b>Abandoned by day:</b> our own daylight version of the map.</sub></td>
  </tr>
</table>

## Quick start

**Just want to play?** Open [socomlegacy.com](https://socomlegacy.com) with your own US disc (an ISO or a folder) and a
controller or a touch screen. There is nothing to install.

**Run your own copy** with [Node.js 24](https://nodejs.org) and [Git](https://git-scm.com).
In PowerShell, type `npm.cmd` instead of `npm`, here and in every command below:

```sh
git clone https://github.com/Scotho/socom-legacy.git
cd socom-legacy
npm ci
```

Then choose one:

| Command | What it starts |
|---|---|
| `npm run play` | **The page alone.** For the test room and the Forge. |
| `npm run play:all "path/to/your disc.iso"` | **The page and the servers,** for online rounds on this computer. |

Each step in detail, and what to do next:
[Run your own copy](docs/RUNNING.md).

## How it fits together

<p align="center">
  <img src="socomlegacy/docs/media/how-it-fits-together.jpg" alt="How SOCOM Legacy fits together: the player's browser and disc, the central server with accounts, lobby, social, stats and directory, and hosts that each run match servers, one for each game" width="100%">
</p>

One computer can run all of it.

## Learn more

| Page | What you'll find there |
|---|---|
| [What works today](docs/STATUS.md) | maps, modes, the r0004 patch, the Forge, what we're working on |
| [How it works](docs/HOW-IT-WORKS.md) | the servers, how the original did it, the code's layout |
| [Play with friends](socomlegacy/docs/FRIENDS.md) | other computers, and the [full setup guide](socomlegacy/docs/SETUP.md) |
| [Modding wiki](shared/modding-wiki) | maps, packs and mods |
| [Community](docs/COMMUNITY.md) | forks and partners |

## Contributing

Code, maps, models or testing with your squad: pick something from [Help wanted](docs/HELP-WANTED.md), read
[`CONTRIBUTING.md`](CONTRIBUTING.md) and say hello on [Discord](https://discord.gg/RrtTEdvECV). One rule stands above the
rest: **the original is the specification.** Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

## Credits

SOCOM Legacy is a community project, built and supported by a growing team of passionate fans.

- **[@Scotho](https://github.com/Scotho)**: co-founder and technical lead.
- **[@msmitdev](https://github.com/msmitdev)** (Lightspeed): assistant technical lead, working on every part of the project.
- **[@crispycrispy888](https://github.com/crispycrispy888)** (Crispy): core contributor and owner of the Forge.
- **[@firehuge](https://github.com/firehuge)**: server funding, setup, maintenance, monitoring and networking.
- **Acidragon** and **Machete**: core moderators.
- **QuizTime**, **OverDose**, **iNSTASPECS** and **REDDOT**: Discord moderators.
- **GoE SouL**: for letting us use his HD texture pack.
- **[reCOM](https://github.com/Not-Enough-Photons/reCOM)**: the reverse-engineering project that inspired this one and was a
  valuable starting point.
- **[SOCOM Unzipped](https://socomunzipped.com)**: our sister project, SOCOM II recompiled for the desktop.
- And everyone who plays, tests and reads the original with us.

### Past contributors

- **[@imbennyhim](https://github.com/imbennyhim)**: co-founder, formerly outreach & moderation and core contributor.
- **[@devoptic88](https://github.com/devoptic88)** (Fuse): former core contributor and founder of HyperNode.
- **[@himynameisphil](https://github.com/himynameisphil)**: former core contributor, and the SOCOM Legacy brand and artwork.

## Licence

The code and documents are **GPL-3.0** ([`LICENSE`](LICENSE)); third-party components are in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). The project's artwork is its own and is not covered by the code's
licence. SOCOM, SOCOM II: U.S. Navy SEALs, PlayStation and PS2 are trademarks of Sony Interactive Entertainment;
Zipper Interactive made the game. This project is not affiliated with or endorsed by either, and holds no game
code and no disc files; the picture data of two day maps is the one exception. The game screenshots show this port running.
Security reports: [`SECURITY.md`](SECURITY.md).
