# Run SOCOM Legacy locally

Start with the [client](#run-the-client): without a server you can walk any map alone and use the Forge. To work on multiplayer, use
[the full stack](#start-central-host-and-match) to run both players and all three server roles on one computer.
Local players register with a username and password. You don't need Discord, an official account or a hosting invite.

**Keep this setup on one computer.** Never put a tunnel, port forwarding or another web server in front
of the page. Those connections can appear to come from your computer and let a visitor create an account.
Use a password you don't use elsewhere. There is no password recovery for local accounts.
To let friends in from other computers, use [Play with friends](FRIENDS.md) instead.

## Install once

You need Git, Node.js with npm, an up-to-date browser with WebGPU or WebGL2, such as Chrome or Edge, and your own US copy of SOCOM II for PS2 (SCUS-97275).
Use Node 24 for the client, Central and its local database workers. On Windows, use Command Prompt or PowerShell. If
PowerShell says that running scripts is disabled, type `npm.cmd` instead of `npm`, or use Command Prompt.

```sh
git clone https://github.com/Scotho/socom-legacy.git
cd socom-legacy
node --version
npm ci
```

If you already cloned the repository, run `npm ci` from its root. One install covers all the packages.

## The short way

One command prepares the disc and starts the page and the servers, for online rounds on this computer. From the
repository root, with the path to your own image between the quotes, run

```sh
npm run play:all "path/to/your disc.iso"
```

The first start takes a while and needs about 7 GB of free space. Then your browser opens the game. From the second start on,
you can leave the path to an .iso out; give an extracted folder every time. Options go after `--`, for example `npm run play:all -- --no-open`. To stop, press **Ctrl+C**.
The rest of this guide does the same step by step.

## Run the client

From the repository root, run

```sh
npm run dev
```

Open the URL Vite prints, usually `http://localhost:5173/`. For another port, type for
example `npm run play -- --port 5310` instead: from the repository root, `npm run dev` doesn't take one. Click the disc icon at the bottom left and select **DISC ISO** for
an image or **RETAIL DISC** for a folder or mounted disc. Connect a controller and press a button or use a
touch screen to enable **Play SOCOM II**. The test room and the Forge work without Central or a Host.
You need a controller or a touch screen for online matches. The test room and the Forge also work with
keyboard and mouse.
There are no bots in the test room. For multiplayer, stop this command with **Ctrl+C** first.
The local stack starts its own client.

If you have your own copies of the three downloadable maps, drop all three `.CDB` files together on the
launcher's **Experiments > Mods** screen, switch them on, then choose one in the test room. On a Mac, drop the
three files or a zip of them, not the folder they're in.

## Check your release

From the repository root, enter the application workspace and list its scripts.

```sh
cd socomlegacy
npm run
```

| Script listed | What you can run |
|---|---|
| `dev` | The browser client |
| `local` | The client with Central and Match in one server process |
| `dev:stack` | The client, Central, a Host and separate Match processes |

**If both server scripts are missing, this is a client-only release.** You can still run the client.
Use a release listing the mode you want before continuing. Installing dependencies again won't add a missing script.

Run the remaining commands in this workspace (`socomlegacy/`), in the same terminal.

## Prepare the disc for multiplayer

We don't provide a disc or its maps. Whoever runs a server uses their own disc.

The browser's disc picker only gives the browser access. The server needs a directory containing `RUN/`
and the development client needs a local map index. Keep about 6 GB free for the prepared files, beside your ISO.
Choose **one** source below.

### I have an extracted folder or mounted disc

Set `SOCOM_DISC` to the directory **above** `RUN/`. Replace the example path with yours.

**Command Prompt**

```bat
set "SOCOM_DISC=D:\Games\SOCOM-II"
dir "%SOCOM_DISC%\RUN"
```

**PowerShell**

```powershell
$env:SOCOM_DISC = 'D:\Games\SOCOM-II'
Test-Path (Join-Path $env:SOCOM_DISC 'RUN')
```

**macOS or Linux**

```sh
export SOCOM_DISC="/path/to/SOCOM-II"
ls "$SOCOM_DISC/RUN"
```

### I have an ISO

Replace the example image path. This creates a local disc tree in the workspace's ignored `.disc/` directory.

**Command Prompt**

```bat
node --import tsx tools/materialize-iso.ts --iso "D:\Games\SOCOM-II.iso" --disc .disc --with-streams
set "SOCOM_DISC=%CD%\.disc"
```

**PowerShell**

```powershell
node --import tsx tools/materialize-iso.ts --iso 'D:\Games\SOCOM-II.iso' --disc .disc --with-streams
$env:SOCOM_DISC = (Resolve-Path .disc).Path
```

**macOS or Linux**

```sh
node --import tsx tools/materialize-iso.ts --iso "/path/to/SOCOM-II.iso" --disc .disc --with-streams
export SOCOM_DISC="$PWD/.disc"
```

### Build the client map index

For either source, run this once and repeat if you change disc data.

```sh
npm run extract-maps -- --public-only --with-streams
```

Check that `public/maps/index.json` exists. The command prepares the local web files, including movies and
audio, and leaves test fixtures alone. If you open a new terminal, set `SOCOM_DISC` again.

## Start Central, Host and Match

Start the client and separate servers with one command from the workspace.

```sh
npm run dev:stack
```

On first start, the launcher creates a local Host key and registers the Host with your local Central.
It starts the services in order. **You don't have to start a Match process by hand.**

A match server's key lets its owner act for your server: give one only to people you trust as you trust
yourself, and take it back with `host revoke`.

| Component | Default on this computer | What it does |
|---|---|---|
| Central | `127.0.0.1:5340` | Manages accounts, briefing rooms, game placement and results. Runs without the disc in this mode. |
| Host | `127.0.0.1:5343` | Supervises games, gives them access to the disc and routes player connections. |
| Match | An automatically assigned local port per game | Runs the room, rules and simulation. The client connects through the Host. |
| Client | `localhost:5342` | Serves the menus and game and forwards requests to Central. |

Wait for **The local stack is ready**. Open the full link printed below it, including `?devmode`.
With the default ports, use

```text
http://localhost:5342/?devmode
```

Both multiplayer modes use the page address for sign-in. If your browser can't reach `localhost`, replace
only that word with `127.0.0.1` in both windows. The servers listen on IPv4 loopback. To check them,
open `http://localhost:5340/health` for Central and `http://localhost:5343/health` for the Host.

### Run Central and Match together

For lobby or gameplay work without a separate Host, stop the full stack with **Ctrl+C** and run

```sh
npm run local
```

Central and Match share one process that reads the disc directly. This mode starts the client too.
Open the same page link after the ready message. There is no separate Host to check.

Both `npm run dev:stack` and `npm run local` respect `S2U_SIGN_UP=closed` and ignore every other value.
When registration is closed, use existing profiles: nobody plays without one, and the test room's
online rooms are off. To create new ones on this computer,
unset `S2U_SIGN_UP` and restart the launcher. On Linux and macOS, also remove any copy of the variable
spelled with other capitals. Other sign-up settings are for a server with friends: see
[Play with friends](FRIENDS.md).

### Community plugins

Community plugins are off by default. Turning them on **on a community host** (`S2U_COMMUNITY_PLUGINS=1`) runs the
plugin's code with the match server's own rights: only do it for code you trust, at your own risk.

## Play a local round

1. Open the printed link in **two browser windows**. Choose **ONLINE**, then **LOGIN**, and choose your own server in the list, **Private server**.
2. Enter a different **PLAYER NAME** and a local password in each window. Select **CONNECT** and answer the prompts to the end:
   among them **YES** to register the new name, and the user agreement. One account can only be signed in once. The two
   windows are for trying things out: both read the same controllers.
3. Enter the same **BRIEFING ROOM** in both windows. In the first, choose **CREATE GAME** and pick a map such as
   **FROSTFIRE**. In the second, choose **JOIN GAME** and select that game.
4. Pick opposite teams. When **READY** becomes available, select it in both windows. The match then
   loads: check that both players load into the same round.

What players read (the server's name and news, the user agreement and the privacy notice) is in `texts.json` in Central's
data folder, one of the two named below. To write your own, stop the servers, change the words between the quotes and start
again. The file is read at the start. If a quote or a comma is missing, Central doesn't start and says what it stumbled over.

Press **Ctrl+C** in the launching terminal to stop the processes together. Restart the same mode to reuse
the accounts. Full-stack accounts live in `.local-stack/public/split/central/` and combined-mode accounts in
`.local-stack/public/data/`. Each mode has its own accounts. The full stack also
records every match in `.local-stack/public/split/host/replays/`: up to 8 GB, for 30 days. Your local games and accounts are separate
from the official service.

### Earlier accounts and data folders

Leave `.local-stack/data/` and `.local-stack/split/` in place. The public server does not convert older
accounts or accounts from the hosted service. Let the launcher create its own folders and register new
local profiles. Keep old files out of the new folders and out of the web folder alongside the maps.

If you previously used `--data` inside the project or a folder served by a web server, stop the stack.
Changing the command alone can leave the old files accessible. Back up that entire custom folder and
move it outside the project and all served folders before starting the page again.

If Central reports “another kind of server”, stop the stack and keep the folder it names. Full-stack
setup may already have created a Host key, a host list and a registration marker. **Start with an empty
data folder** outside the project and all served folders. Choose a new path for `--data` and use it on
every subsequent launch. The launcher creates `public/` inside that folder.
Keep the data folder on a local drive. Network shares are unsupported.

Pass the full path in double quotes. A relative path starts in `socomlegacy/` even if you run the npm
command from the repository root. For the full stack on Windows use
`npm run dev:stack -- --data "D:/Game Data/Local"`. On Linux or macOS use
`npm run dev:stack -- --data "$HOME/Game Data/Local"`. For combined mode, replace `dev:stack` with `local`
and run the command inside `socomlegacy/`.

## Troubleshooting

| Symptom | What to check |
|---|---|
| Missing script | Run `npm run` inside `socomlegacy/` and [check your release](#check-your-release). |
| Missing `RUN/` | Check `SOCOM_DISC` in the terminal starting the server. An ISO filename or the `RUN/` directory itself won't work. |
| Missing map index | Run the [extraction command](#build-the-client-map-index) in the workspace. |
| Port in use | Stop your previous stack with **Ctrl+C** or use the alternate ports below. |
| No **Private server** in the list, or a login prompt for the hosted service | Reopen the complete link printed after the stack was ready. |
| Registration unavailable | Use an existing profile. To register locally, unset `S2U_SIGN_UP` and restart the launcher, then open its printed link on the same computer. |
| Central reports “another kind of server” | Keep the old files and [choose a new empty data folder](#earlier-accounts-and-data-folders). |
| The disk is full | A Host with a full disk doesn't tidy its replays by itself. Free some space and restart it. Leave `REPLAYS_BUDGET_MB` unset, or keep more space free than the number you give it. |
| A name that worked yesterday is unknown | Check which mode you started and which data directory the ready message lists. |

For example, inside `socomlegacy/`, to run the full stack on other free ports, choose a Host port from 5343 through 5349 and run

```sh
npm run local -- --split --port 5350 --dev-port 5352 --door-port 5344
```

Use the new printed link and adjust the health URLs to match. Keep your disc, extracted maps, local
accounts and host keys out of commits. See [Contributing](../../CONTRIBUTING.md) for checks before a pull request.
