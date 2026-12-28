# FAQ

**Do I need the game?**
Yes. SOCOM Legacy holds no disc files, with one exception: the picture data of two day maps, Abandoned (Day) and Rat's
Nest (Day). You need your own copy of SOCOM U.S. Navy SEALs II for the PS2, as a disc image (ISO) or an extracted folder.
The page reads it in your browser; the disc's files are never uploaded.

**Does it cost anything, or change my computer?**
The code is free and open source. On the website there is nothing to install. The page keeps a copy of your disc's files in
your browser, so that you don't have to choose the disc again. To remove it, open the launcher's
**Settings** and choose **Remove downloaded content**.

**How do I get an ISO?**
You need a DVD drive; a USB one will do. Use a disc imaging program you trust and choose **ISO** as the format: a raw
`.bin` or `.img` is refused. Keep about 4.4 GB free. Use your own disc: we don't supply the game or link to copies of it.

**Which version of the disc?**
The US retail release (SCUS-97275) is the reference. The page also opens the European, Australian,
Japanese and Korean releases, but we can't promise that everything works with them. It checks the disc when you load it
and tells you if it can't use it.

**Is it an emulator?**
No. No PS2 code runs. The engine is rewritten in TypeScript and three.js, and the game's data is read from your disc.

**Can I play online?**
The live game runs through the project's services and community hosts. For a local two-player game,
see [local setup](socomlegacy/docs/SETUP.md). To run a server for your own friends, see
[Play with friends](socomlegacy/docs/FRIENDS.md). Without a server you can walk any map alone in the test room and build in
the Forge. There are no bots in the test room; in the Forge you can place computer-controlled characters. The campaign isn't in yet.

**Can an Xbox play on my own server?**
Not in this version. There is no way yet to give an Xbox the game's files on a server of your own.

**Do I need Discord to test multiplayer locally?**
No. On releases with local servers, create a player name and password in the game's ONLINE menu.
Local accounts and results stay on your machine. The hosted account tools and anti-cheat remain private.

**Can I host games for the official service?**
Yes, as a validated community host. Easy setup through HyperNode is on the way; until then, reach out on
[Discord](https://discord.gg/RrtTEdvECV).

**Does it play like the original?**
That's the goal, one to one. We read the values from the original. What we haven't read yet is marked as a placeholder.
If something feels off, it probably is: [report it](https://github.com/Scotho/socom-legacy/issues/new/choose).

**What do I need to build it?**
We recommend Node 24 with npm and a browser with WebGPU or WebGL2. Follow the
[installation steps](socomlegacy/docs/SETUP.md#install-once) before starting the client or the local servers.

**Can I make mods or maps?**
Yes. The Forge, texture and model packs, and community content are all open lanes. Packs follow Thunderstore's format.

**How do I contribute?**
Start with [CONTRIBUTING.md](CONTRIBUTING.md), then claim a lane or pick an issue. Questions are welcome on Discord.

**Is this affiliated with Sony?**
No. SOCOM is a trademark of Sony Interactive Entertainment, and Zipper Interactive made the game. This is a fan
project, not affiliated with or endorsed by either.
