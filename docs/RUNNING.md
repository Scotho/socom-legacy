# Run your own copy

[Back to the README](../README.md)

**Only want to play?** Go to [socomlegacy.com](https://socomlegacy.com). There is nothing to install. You need your own US
disc as an ISO or a folder ([how do I get an ISO?](../FAQ.md)) and a controller or a touch screen. To play online you make an
account there. The steps below run your own copy.

You need:

- two free programs: [Node.js](https://nodejs.org) (we recommend **Node 24**) and [Git](https://git-scm.com)
- an up-to-date browser with WebGPU or WebGL2, such as Chrome or Edge
- **your own copy of SOCOM II** (US, SCUS-97275) as an ISO or an extracted folder
- a controller or a touch screen for online matches. The test room and the Forge also work with keyboard and mouse
- about 7 GB of free space if you also run the servers, beside the disc image

## 1. Install

Install both programs with the answers they suggest. **Then** open a new Command Prompt (Windows) or Terminal (Mac, Linux);
a window that was already open doesn't know them yet. Enter these lines one at a time, and wait until each is done.
In PowerShell, type `npm.cmd` instead of `npm`, here and below, or use the Command Prompt.

```sh
git clone https://github.com/Scotho/socom-legacy.git
cd socom-legacy
npm ci
```

If `npm` reports vulnerabilities at the end, the game still starts.

## 2. Start it

Choose **one**, in the same window:

| Command | What runs |
|---|---|
| `npm run play` | **The page alone.** For the test room and the Forge. |
| `npm run play:all "path/to/your disc.iso"` | **The page and the servers,** for online rounds on this computer. |

**The page alone:** your browser opens it. With the mouse, click the disc icon at the bottom left, then **DISC ISO** for an
image or **RETAIL DISC** for a folder. The first time, the page copies the files into this browser's storage; wait until that
is done. Connect a controller and press a button or use a touch screen, then select **Play SOCOM II**. Going online
needs the servers: use `play:all` for that. With the page alone, **ONLINE** gives up after about a minute and a half with "Connect failure"; that's expected. For a round, open `http://localhost:5173/testroom?mode=play`:
choose a SEAL, go down to **DONE**, and you're alone on the map, with no bots. To change the map, select **SETTINGS** at the top left
once you're in, and pick one under **Map**. The settings you see before that don't have it.

To use another port than 5173 for the page alone, type for example `npm run play -- --port 5310`, and use that
port in the address above too. The page treats it as a new one and asks for your disc again.

**The page and the servers:** put the path to your own image between the quotes. On Windows you can right-click the image and
choose **Copy as path**; that path already has its quotes, so paste it in place of the whole quoted part. The first start
prepares the disc, which took about a minute and a half on our test PC. Wait until your browser opens the game, and don't start
it a second time meanwhile. If no browser opens, open the link the window printed. Later starts took about 25 seconds there.
With an .iso you can leave the path out from the second start on; with an extracted folder, give the folder every time.

1. Choose **ONLINE**, then **LOGIN**, and pick the only server in the list.
2. Make up a player name and a password and follow the prompts to the end, the user agreement included. The account exists on this computer only, and you don't need
   Discord.
3. If you want a second player, you can scroll up in the window where you started it to the link it printed when it was ready.
   Open that link in a second browser window and make another account there.

Two players can play a round, but it only counts for the stats with four or more.

To stop, press **Ctrl+C** in that window. If Windows asks "Terminate batch job (Y/N)?", enter `y`. Stop it before you
start it again. Next time, open a new window, go to the `socom-legacy` folder and start it the same way. For a newer version,
enter `git pull` there and install the packages again (the last line of step 1).

Updating from an older version and using an extracted disc folder instead of an .iso? Delete
`socomlegacy/public/maps/index.json` once; the next `npm run play:all` prepares everything again, music and voices included.

The page and the servers can only be reached from this computer, and your disc isn't uploaded. Don't put a
tunnel or port forwarding in front of them: that can let other people make accounts on your computer. To play with friends on
other computers, follow
[Play with friends](../socomlegacy/docs/FRIENDS.md). Other ports, separate servers and help when something fails are in the
[local setup guide](../socomlegacy/docs/SETUP.md).

## Development checks

Run these from the repository root.

| Command | Good to know |
|---|---|
| `npm run typecheck` | May use up to 6 GB of memory. |
| `npm test` | The disc-backed tests say SKIPPED without your disc; a skip is not a pass. |
| `npm run build` | Builds the client into `socomlegacy/dist/viewer/`. |

**The Forge with your agent:** `npm run forge:agent -w @s2u/socomlegacy` starts the Forge agent gateway and the dev
server on loopback and prints the MCP address to give your agent (Claude, Codex or any MCP client).

Disc-backed tests use `SOCOM_DISC` (the extracted folder) or `SOCOM_ISO` (the image).
Keep disc files and extracted maps out of commits.

Central's own tests aren't in this repository yet: see [the note](../NOTE.md).
