# 367 -- SocomMapBuilder (FatalityDevelopment), surveyed against redotcom's readers and the forge

Written 2026-10-25 in the owner's seat, at his ask ("check out how this project is doing forge and how it compares to
ours"). **Confidence: source inspection of a third-party tool, plus our own readers' notes it is compared with. Nothing
in the original survey is a reading of the original; nothing is cited from the tool as evidence of the game.**
R4B-00's original-source correction in §3 (2026-11-04) is separately **reading, pending review**. What was read: the
repository https://github.com/FatalityDevelopment/SocomMapBuilder at `master` 2a90555f (one squashed commit dated
2026-10-25, 164 files, no licence file), its `docs/formats/` (545 lines) and its server and page sources.
[Corrected 2026-11-11, C1: `master` is now bb53b753ad, 216 commits, with a GPL-3.0 `LICENSE.txt`.]

**Superseded in part (the corrections of 2026-11-11, below):** the survey of 2026-10-25 describes the repository at
2a90555f; where its `master` has moved on (C1-C4), the corrections win. §3's AIMAPS verdict still holds (C5); the
rest of §3 and §4-§6 were not re-read against it.

## Corrections of 2026-11-11 (its `master` at bb53b753ad)

Written 2026-11-11 in the Forge lane's seat (redotcom-19). Evidence: **source inspection of the public repository
through GitHub's API on 2026-11-11, nothing cloned, built or run; every layout below is a lead until re-read on a
disc's bytes.** Nothing here is a reading of the original. The survey's text stays where it stands, with a bracketed
correction at each place a point is superseded, so the survey of 2026-10-25 can still be read.

- **C1, the commit and the licence.** The survey read `master` 2a90555f (2026-10-25, 164 files, "no licence file").
  `master` is now bb53b753ad (pushed 2026-11-08): 216 commits by one contributor, and a GPL-3.0 `LICENSE.txt` (no
  per-file notices).
- **C2, what it reads now.** A .NET 8 server with one format library (`server/CodeDesigner.Ps2.FileFormats`) and a
  `docs/formats/` page per format. Beyond SOCOM II (read and write) it now reads: SOCOM (SCUS-97134) loose map folders
  (world, props, clutter; not AIMAPS); Combined Assault (SCUS-97545) location archives, worlds, missions, points,
  tables; Fireteam Bravo and Fireteam Bravo 2 (the ZDB with version word 7; worlds, textures, characters, missions);
  Fireteam Bravo 3 (`.ssg` containers). SOCOM 3 is claimed only (no SOCOM 3 check or code found; its retail checks
  are against the Combined Assault disc). Tactical Strike and the SOCOM demo's older ZAR heads are not covered.
- **C3, no collision and no navigation beyond SOCOM II.** For every title but SOCOM II it has no collision reader and
  no navigation cells (its own docs say so).
- **C4, its retail checks are its author's.** Its retail-disc checks run only on its author's machine (CI uses
  synthetic fixtures), so each count and layout is a claim.
- **C5, still true.** Its AIMAPS point layout disagrees with ours by one word (`MapPoints.cs`, §3), so its point
  writes are not evidence.
- **C6, cautions for a clone.** `cds/` holds patch payloads for the r0004 build (never copied or run);
  `Zipper/ZDB/ZdbChecksum.cs` reads as a transliteration of the game's own routine (not to be ported: a standard
  CRC-32 is the fact to prove on disc entries); a checked-in `.mcp.json` means no agent session is opened inside a
  clone.
- **C7, the owner's word on its code.** The owner, 2026-11-11 (the Forge lane's seat): its code may be built, run or
  ported as an EXPERIMENT on the multi-SOCOM test machine, attributed; what ships stays our own readers re-read on the
  disc's bytes.

## 1. What it is

A local editor for the game's own package files, not a port. A .NET 8 server owns an opened `.ZDB` in memory, every
edit is an `ASSET_*` command with undo, and a React plus three.js page previews and sends commands. Save writes a new
`.ZDB`, or a `.CDB` pack (the original r0004 also has a native memory-card path, §3). Its Map Builder page edits GEO
instances (move, duplicate, delete; `worldmodel` refused), `CLUTTER.ZAR` placements (move, add, delete) and the AIMAPS
named points (move, §3); it imports a prop, vehicle, weapon or character from another package with its textures and
palettes. Beyond the map: a model editor, an animation editor for `MOTION_S.ZAR`, an asset browser, and SOCOM 3,
Combined Assault and GTA San Andreas converters. The README credits "Code Designer AI" for the research and the build.
[Corrected 2026-11-11, C2-C4: it now reads SOCOM, Combined Assault and the three Fireteam Bravos beside SOCOM II;
SOCOM 3 is claimed only; no collision or navigation beyond SOCOM II.]

## 2. Against the forge

Different questions. Theirs changes the disc's files so the original game draws them; ours keeps the disc untouched
and composes a layout (a recipe, FG.R3) for our own engine and match server. Theirs writes every format we only read;
ours has everything after placement (Play as the offline match, lobbies on central, NPCs, objectives, settings, saves,
share links, the pad, the map check), which theirs lacks. Neither edits world nodes (their refusal; our FG.R5, FG-3,
FG-6 open). Theirs edits clutter; §4 says how much of that the forge already has.

## 3. Their format claims against our readers

| Their claim | Ours | Verdict |
|---|---|---|
| `nparams` word 22: 7 on a model root, 1 elsewhere | `sceneGraph.ts` `NODE_MODEL` = 7, `NODE_GENERIC` = 1 (reCOM `znode.h`) | agrees |
| `nparams` word 23 flags `0x80800051`, `+0x40000` on visual owners; zeros leave the model unbound in game | we name bits 1-3, 5, 6 and 8-9 (facade); bits 0, 4, 18, 23, 31 unnamed | a histogram over the archives would name nothing we act on; the "unbound" claim is loader behaviour, a `derive-from-desktop` candidate only if GEO is ever written. Not pursued (the owner, 2026-10-25). |
| texture header `+0x08` = TEX0.TBP0 | `loadMap.ts` keys a library's textures by `gsaddr`, the TBP0 and MIPTBP1 space | agrees; already ours |
| `vparams` flag `0x20000` selects int16/32768 (weapons) over /16 | `mesh/interpret.ts` reads the VIF command (`0x70` ITOF15, `0x68` ITOF4; research 15 §0) | the microcode's command is authoritative; the GEO bit can only confirm it. Not pursued. |
| clutter `params`: a matrix layout and a quaternion layout | `scene/clutter.ts` reads both | agrees |
| a `.CDB` pack is mounted natively from `mc0:/BASCUS-97275<NAME>/<NAME>.CDB` | the survey checked retail's strings only; r0004 `FUN_003c8c80` builds `BASCUS-97275<NAME>/<NAME>.CDB` at `0x3c8ec0-0x3c8f0c`, then tries card port 0 followed by port 1 (`0x3c8f80-0x3c90e8`) | **native in the inspected r0004; absent from the inspected retail path** (`FUN_0039c440`, D:L292959-292976). The native card API supplies the port; a literal `mc0:` string is not required. R4B-00 correction, reading, pending review; this does not establish that the tool's output meets every native format/check or that r0004 was the first build with support. |
| AIMAPS named points: `count`, "one more u32", then 24-byte records `{name[16], team u8, kind u8, 2 pad, packed cell u32}`; a move rewrites the cell | research 75 §5.1 and `scene/aimaps.ts`: `count`, then 24-byte records `{u32 loc; char name[16]; u32 word}`, parsed to the last byte on all 22 files; Frostfire's bytes at 0x159d0 read count 6, loc, `PlayerStart`, word, the next loc | **their layout is shifted one word** (`MPS/MapPoints.cs:31-45`): their "one more u32" is the first point's `loc`, their "packed cell" at `+0x14` is the *next* point's `loc`, their team and kind bytes are our `word`'s bytes 0-1 (kind in byte 1 agrees with 75 §5.1). Their move rewrites the following point's cell and the last point reads past the table. Their own doc says the move is unconfirmed in game. The owner passes it on. |
| facade trees turned by the name pattern `*_facade*` | `facadeOf(flags)`, bits 8-9 of the node flags (reCOM) | ours is the engine's rule; nothing to take |

The corrected `.CDB` reading comes from the original instructions, re-read at those r0004 addresses in both
`game/overlays_r0004/socom2_game_r0004.elf` and pristine `game/r0004/served/ftscore.bin`; the path pieces are
strings `0x428018` (`.CDB`), `0x428020` (`BASCUS-97275`) and `0x428030` (`/`). This bounds the old retail-only
negative. No native package-load or tool-export comparison was run; the third-party claim itself is not evidence
of the game's behaviour.

## 4. Clutter in the forge: what is already there, what is not

By source inspection (a browser check on MP2 is owed before any of this is relied on): `loadMap.ts` joins
`CLUTTER.ZAR`'s placements into `LoadedMap.props` (lines 1340-1396, grid cells of kind `clutter`); `forge/library.ts`
`palette()` offers every prototype with geometry bar the world facade model, so bushes and clutter trees are already
placeable pieces; `hidden` keys a placement by model and place, so a disc bush can already be hidden; facade turning is
the view's (`world.ts` `turnFacade` on `facadeOf`), so a placed facade tree turns; clutter has no `di`, so a placed bush
is not solid, as the walk never reaches clutter. *(2026-11-13: wrong of the original and of the disc -- five maps' clutter
holds polygons and the original's walk reaches every cell's clutter list, research 422; the port's walk reached none
until LATER 997.)*

What they have that the forge lacks, filed as LATER 462-464 under the scope ruling of 2026-10-25 (S1-S3 nailed, S4
cut): a uniform scale per piece (the v2 row is yaw-only, FG.R10, while the disc scales clutter per placement through
`scale_inverse`); a scatter tool (N copies on the surface under a brush, random yaw, a scale range, one undo step);
a clutter filter in the assets dock (`clutterPlaced` tells the disc's clutter apart).

## 5. For the MC plan's command layer

A modest help, folded into `plans/2026-10-22-forge-agent-workflow.md` "Research and recommendations" (pass 3): four
plumbing details of their `POST /api/command` worth MC-3's brief. The command vocabulary stays MC-3's.

## 6. Deferred by the owner (2026-10-25)

A layout-to-package bridge (their `moveInstance` / `duplicateInstance` ops describe the same thing as a v2 piece) and
the reverse check (their edited package opened by our loader); their cheat-code loader (`lib_models`, `place_lib`,
`free_guard`) as prior art on what the retail client can load at runtime, beside the extensibility plan.

## 7. The original's `.CDB` map package, as r0004 reads it (2026-12-22, R4B-21)

**Reading, pending review.** From a disassembly of r0004's image and the bytes of the three downloadable packages;
nothing was measured running. Our reader is `packages/archive/src/cdb.ts`.

- **Opening** (r0004 `FUN_003c8c80`): `RUN/<name>.ZDB` first, refused when its word 0 is 0x110; then `RUN/<name>.CDB`,
  a 0x110-byte read, then the table to 0x110 + (count - 1) * 0x70. The disc's own form has word 0 = 0xFC and 0x5C-byte
  entries.
- **Header**: word 0 = 0x110; the member count at +0x98; the entry size, 0x70, at +0x9C; the table at +0xA0. The
  mission record is the 0x27 bytes at +0x14: the map's number at +0x16, multiplayer at +0x19, type at +0x1A
  (1 Breach, 3 Escort, 5 Suppression) and title from +0x1B.
- **Entry**: +0x00 its own size, +0x04 the path (64 bytes), +0x44 offset, +0x48 size, +0x4C packed size, +0x54 flags
  (bit 0: zlib), +0x58 the SHA-1 of the packed bytes.
- **Reading a member** (r0004 `FUN_003c7aa0`): inflated 0x4000 bytes at a time, then the packed bytes' SHA-1 compared
  with the entry's; a mismatch opens the network-error dialog.
- **The signature** (r0004 `FUN_002ca4c0`): the last 64 bytes, RSA-512 with exponent 17, over the SHA-1 of the header
  and table. The hard disk's lister checks it and leaves a failing file out; opening a package does not check it.
- **Measured on the three packages**: 70, 56 and 62 members, all compressed, packed one after another with no gap and
  the signature straight after the last. Every member's SHA-1 agrees.

**What our reader does with the signature: nothing.** It counts the 64 bytes in the package's length and does not check
them. They were checked once, offline, on the copy the pins were measured from (2026-11-01). The page compares the whole
package, those bytes included, with the pinned SHA-256 (`packages/archive/src/dlcMaps.ts`), which only that copy passes.
The length is compared with the pin before a package is read, and no member is inflated before the hash agrees.

## 8. The three packages' modes and round-end waits (2026-12-22, R4B-22's first step)

**Reading, pending review.** Read off the owner's packages with the repository's readers; nothing measured running.

- **The mode.** The hard disk's lister hands the header's 0x27-byte record (section 7) to the mission list, r0001's
  `FUN_002c91a0` (D:L168716-168789): a mission already listed under that number is kept; otherwise one is added with the
  number at +2, multiplayer at +5 and the type at +6. The packages give 63 and type 5 (Suppression), 74 and 3 (Escort),
  54 and 1 (Breach), the same as `packages/archive/src/mapNames.ts`. None of the disc's 22 map archives has the record.
- **The waits.** `MZANIM.ZAR`, animation `objectives`, sequence `start`: after the 10 s guard, MP63 waits 2 in each of
  its six elimination branches (@920, @1132, @1344, @1556, @1768, @1980); MP74 (@716 to @2688) and MP54 (@516 to @1712)
  have no wait there. `success` and `failure` are WAIT 20, WAIT 1 on all three. So the hold is 23 s on MP63 and 21 s on
  MP54 and MP74, with two exceptions. **MP74, the Terrorists eliminated:** `start` calls no `success`; it goes through
  `escort_success` (WAIT 2, WAIT 5), so 28 s, as on every ESCORT map (`ESCORT_ELIMINATION_HOLD_READING`; the room takes it
  by the mode). **MP54, the Terrorists' win:** 21 s is a SEAL host's; a Terrorist's or a spectator's console passes
  `breach_success` (WAIT 2) as well. The port plays the SEAL host's, as on MP61.
- **r0004, read 2026-12-22.** Its twin of `FUN_002c91a0` is `FUN_002cb100` (D4:L177629-177712). It was rewritten: the list
  holds its 0x20-byte rows themselves, not pointers to them. The rule is the same: it looks for the number at +2 and
  multiplayer at +5, keeps a listed mission, and otherwise adds one with the type at +6 (D4:L177650-177674). Its one
  caller is the hard disk's lister (`FUN_00279950`, D4:L130426-130437), which reads each package's 0x27-byte record and
  then sets the row's byte +0x1C.
- **Not read here:** the maps' objectives, which are the audits' (MAP-12).

## 9. The three packages' sounds (2026-12-22, R4B-22)

**Reading, pending review.** Read off the decompilation, the packages and the disc; nothing measured running.

- **The line.** Each package's `READERM.ZAR/mission.rdr` has `LoadSoundsForMission`: MP63 names `mp52`, MP74 `mp72`,
  MP54 `mp53`. No other map has it: all 34 map archives on the disc, campaign and multiplayer, were read.
- **The order: the line is read before the banks load.** Choosing a map opens its archive and reads the mission script
  (r0001 `FUN_002acc10`), which hands it to `FUN_003418d0` (call at D:L152526; body D:L241422-241435): the name is
  copied to 0x48DEB8 and the flag 0x48DEC8 set, or cleared without the line. The world opens later (`FUN_001ea720`
  D:L49730, `FUN_002ac410`) and loads the banks with `FUN_00344450` (D:L152105) and the sound groups with
  `FUN_00344910` (D:L152106). Both take the stored name over the map's own while the flag is set (D:L242792,
  D:L242946).
- **r0004**: `FUN_003418d0`, `FUN_00344450` and `FUN_00344910` have unchanged twins at 0x35ee60, 0x361a20 and 0x361ee0
  (`docs/atlas/data/r0004/labels/`). The order was read there too, 2026-12-22, and is the same. Choosing a map
  (`FUN_0027fe60` D4:L133921-133922, `FUN_0027a480` D4:L130817) runs `FUN_002ae5e0`, which stores the line (D4:L161080;
  `FUN_0035ee60` D4:L262623-262634). The world opens later (`FUN_002d4c20`, D4:L183402) through `FUN_002addd0`, which
  loads the banks and then the groups (D4:L160654-160655). Only those two read the stored name (D4:L264029, D4:L264183).
- **The page**: `packages/viewer/src/soundData.ts` `soundMapOf`. The banks, the sound script's blocks and the streams
  come from the named map; the round's lines, the strings and the emitters stay the map's own.
- **Still missing** over the owner's packages and the disc: `.SG_SHELL_GRAVL` in no bank (MP63, MP74), and one stream
  each that the named map's blocks do not hold, `^PT_0242` (MP63) and `^M72_091` (MP74). The page names them and plays
  nothing. A surface sound the named map's banks lack is borrowed from another map's, the page's existing rule.
