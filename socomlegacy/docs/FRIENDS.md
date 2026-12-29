# Play with friends on other computers

Your computer runs the game server and serves the page. Your friends open one secure address, make an account and join your
rooms. Each of them needs their own copy of the game disc: no disc file ever leaves your computer.

To play on one computer only, use the [setup guide](SETUP.md) instead. Its start commands stay on your computer and take no
friends.

## What you need

- This project, [installed as the setup guide says](SETUP.md#install-once), on Windows
  [inside your own user folder](#keep-the-file-to-yourself), and a folder that holds your disc's `RUN`
  ([how](SETUP.md#prepare-the-disc-for-multiplayer)). You can leave out its map index.
- [Caddy](https://caddyserver.com/docs/install) 2.8 or later, the web server that stands in front. You install it yourself.
- **Your own name**, such as `play.example.com`, that points to your internet address, with ports 80 and 443 of your router
  passed on to your computer. Caddy gets and renews the certificate by itself.

Without a name of your own, or without a public internet address from your provider, this version has no way to let friends in.

Open a new window and check that `caddy version` answers. If not, put Caddy's full path in quotes at the end of its command below.

All games on your server share one processor core. Computed from one full game, two full games of 16 players and 8 watchers
should fit, and three are too tight. A faster or slower processor shifts that.

A plain `http://` address doesn't work, also not at home: passwords would be readable on the way, so sign-up stays closed.

## Set it up once

All commands run from the `socomlegacy/` folder, in Command Prompt, PowerShell or a terminal. **In PowerShell, type `npm.cmd`
instead of `npm`,** in every command on this page. Take new windows: one in which you
followed the setup guide may still carry its settings.

1. Copy `friends/friends.env.example` to `friends/friends.env`. Both programs read this one file.
   [Keep it to yourself](#keep-the-file-to-yourself), below.
2. Make a secret word that only your game server and Caddy use. You never type it in the game and never send it to your friends.
   This prints it in the window. Copy it behind `S2U_PAGE_SERVER_WORD=`, then close that window, and don't show or paste the
   word anywhere else:

   ```
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

3. Fill in `SOCOM_DISC` (the folder that holds `RUN`) and `DATA_DIR` (a new, empty folder outside this project, on Windows
   inside your user folder). Write full
   paths without quotes, such as `SOCOM_DISC=D:/Games/SOCOM-II` and `DATA_DIR=C:/Users/<your name>/socom-friends-data`. If you made the folder
   from an ISO, it is `.disc` inside `socomlegacy/`.
4. Put your name behind `S2U_NAME=`, and the same name with `https://` behind `ALLOWED_ORIGINS=`. No slash at the end, all small
   letters.
5. Leave `S2U_SIGN_UP=open` for the first evening: anyone who has your address can make an account until you
   [close sign-up](#who-can-make-an-account).
6. Build the page: `npm run build`

### Keep the file to yourself

Whoever has the word in `friends.env` and can run programs on your computer can pretend to be any visitor.

- **Windows:** keep the whole project and your `DATA_DIR` inside your own user folder, `C:\Users\<your name>`. Other people's
  accounts on that computer can't open it there, unless they are administrators. Don't run a friends' server from
  anywhere else, such as directly on `C:`: there, other accounts may be able to change the program itself. If the project is
  somewhere else, clone it again inside your user folder and make a new word.
  If your `DATA_DIR` is outside it, stop the server, copy that folder inside your user folder, change the line and start the
  server. When your friends can sign in again, delete the old folder.
- **Mac and Linux:** type `chmod 600 friends/friends.env`.

## Start it

Your name must point to your internet address before Caddy starts for the first time. That is when Caddy asks for the certificate.

On Linux, a normal user can't open ports 80 and 443. Allow Caddy to once, and again after each update of Caddy (before Caddy 2.11.8,
write `=+ep` instead of `=+p`):

```
sudo setcap cap_net_bind_service=+p $(which caddy)
```

Then two windows, in this order:

```
node --import tsx tools/friends-start.ts
node --import tsx tools/friends-start.ts caddy domain
```

If your computer's firewall asks about Caddy, allow it. Then open `https://` and your name. Nothing else may stand in front of Caddy: a second web server, a content network or a filter that
adds its own headers gets everyone refused, because your server couldn't tell your friends apart.

## What your friends do

Send them the address and these steps. They install nothing.

1. Have ready: an up-to-date Chrome or Edge, a controller or a touch screen, and their own US copy of SOCOM II (SCUS-97275)
   as an ISO or an extracted folder.
2. Open the address, click the disc icon at the bottom left, choose **DISC ISO** or **RETAIL DISC** and point it at your copy.
3. Select **Play SOCOM II**, then **ONLINE** and **LOGIN**. Choose your friend's server in the list. Enter a new
   **PLAYER NAME** and a password you don't use elsewhere, select **CONNECT** and answer the prompts to the end:
   among them **YES** to register the new name, and the user agreement. This works while `S2U_SIGN_UP` is `open`.
4. Enter the same **BRIEFING ROOM**. One of you chooses **CREATE GAME**, the others **JOIN GAME**.

Without a disc you can open the page, but you can't play. An Xbox can't play on your server in this version: there is no way
yet to give it the game's files.

## Who can make an account

`S2U_SIGN_UP` in `friends.env`, read when the game server starts:

- `open`: everyone who opens your address. This is how the example comes.
- `closed`: nobody. Everyone who has an account can still sign in.

While it is open, whoever knows your address can also play in the test room's online rooms and in the Forge without an account.

Without this line, or with a typing mistake in it, sign-up is closed. The server says so when it starts and names the line.

On a closed server nobody plays without an account. The test room's online rooms are off there, for everybody: play in the
briefing rooms of the **ONLINE** menu or in the Forge. Whoever knows your address can still open the page itself.

Let your friends sign up on the first evening, then close it:

1. Stop the game server with **Ctrl+C**: it lets running rounds end first, for up to 21 minutes. A second **Ctrl+C** ends them
   at once.
2. Change the line in `friends.env` to `S2U_SIGN_UP=closed` and save.
3. Start the game server again and read its first lines. They must say `registration: closed`.

Neither program starts while your terminal carries another value for one of the file's settings. The line names the setting.

If you leave it open and post the address in public, strangers can sign up too. Know this first:

- This version has no tool to remove a player. In a game, a side can vote one of its own players out of that game. That takes
  at least three players on the side.
- There is no sure way to keep somebody out. The nearest is a fresh start: everybody loses their accounts, results and clans.
  Stop the server, choose a new, empty `DATA_DIR`, set sign-up to `open`, let only your friends in, then close it.
- There is no password recovery. Whoever forgets their password needs a new account, so open sign-up again for them.
- Each internet connection can try to make 10 accounts in 15 minutes, and all of them together 30. Friends in one home share that.

## If something looks wrong in a game

The server checks every shot, but it can't catch every changed client. Play with people you trust, and look at the replay
when something seems wrong.

Your server keeps no replays until you switch them on:

1. Stop the game server and add a line to `friends.env` with a folder of its own, such as
   `REPLAYS_DIR=C:/Users/<your name>/socom-friends-replays`.
2. Start the game server again. From then on it records every game on your server, except in the Forge.
3. Sign in, open **Profile** and choose **Replays**. You see the games you played in yourself, and so does each of your
   friends.

Replays are deleted after 30 days, and sooner if they take up more than about 8 GB.

## Your accounts and results

They lie in `DATA_DIR`. To keep a copy, stop the game server and copy the whole folder. Never put the folder of another server
there, and never delete `services.sqlite` on its own.

## What your friends read

The first start also writes `texts.json` into `DATA_DIR`: your server's name (change it: it comes as
"Private server"), its description, its news, and the user agreement and privacy notice your friends see. Write your own there:

1. Stop the game server and open `texts.json` in a text editor.
2. Change the words between the quotes and save.
3. Start the game server again: it reads the file at the start. If a quote or a comma is missing, it doesn't start and says what
   it stumbled over, mostly with the line.

## Stop, start again, update

- **Stop:** **Ctrl+C** in each window, the game server first.
- **Start again:** the same commands.
- **Update:** stop everything and copy the `DATA_DIR` folder. In the project's main folder run `git pull` and `npm ci`, then
  `npm run build` in `socomlegacy/`, and start again. Your friends reload the page. An older version may not open your
  `DATA_DIR` any more; that is what the copy is for.

Your server runs only while your computer is awake and the windows are open.

## If something is wrong

| You see | Do this |
|---|---|
| "another server stands between you and this one" | Something in front of Caddy adds headers. Let your name point straight to your computer. |
| "not this server's name" | `S2U_NAME` isn't the address you opened. Change both lines and start both programs again. |
| A setting "needs a line with a value" and nothing starts | Fill in that line of `friends.env`, as in [the setup](#set-it-up-once). `PORT` stays `8787`. |
| `S2U_SIGN_UP` "takes open or closed" and nothing starts | Write one of the two behind `S2U_SIGN_UP=`. |
| A setting "in this terminal" is named and nothing starts | A value was set there earlier and differs from `friends.env`. Open a new window. If it comes back, remove it from your computer's environment variables. If your shell sets `HOST` by itself (tcsh does), type `unsetenv HOST` first. |
| Sign-up is closed though you set `open` | Read the game server's first lines: they name what is missing. |
| No maps to choose from | `SOCOM_DISC` must be the folder **above** `RUN`. |
| The game server doesn't start and names `texts.json` | Mend what it names. Often a quote or a comma is missing. |
| The page opens, but nobody can sign in | Is the game server's window still running? |
| Caddy says `permission denied` for port 80 or 443 | On Linux, run the `setcap` command above. |
| Caddy says port 80 is already in use | Another program has it. On Debian and Ubuntu, installing Caddy can also start it as a service in the background: stop and disable that `caddy` service, and start Caddy only with the command above. |
| A warning that Frostroads is unavailable | Nothing is wrong: that seasonal map isn't part of your server. |
| Caddy gets no certificate | Your name must point to your internet address, and ports 80 and 443 must reach this computer. |

Not in this version: more than one host computer, and closing sign-up without a restart.
