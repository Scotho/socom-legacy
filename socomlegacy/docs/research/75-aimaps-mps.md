# 75 — `AIMAPS.MPS`: the AI map file read to its last byte, and the spawn slots in it (2026-09-28)

Web sprint 1, task W1.5 (spec `../specs/2026-09-28-web-sprint-1-the-engines-world-design.md` §4, ruling W1.R4).
Research 72 §6 left `AIMAPS.MPS` as "the one format gap for a viewer that wants to draw spawns": a `version 2`
head, sub-map records, a table at 0x159D8 on Frostfire naming `PlayerStart`, `spectator`, `Charlie`...`Foxtrot`,
and some strings it took for a 2D briefing overlay. This note is the whole file. No game run; the bytes are the
owner's extraction under `socomlegacy/public/maps/RUN` (all 22 `MP*.ZDB`); nothing of them is in the tree beyond the
short hex excerpts quoted here.

## 0. The answer, for W1.R4

- **There is no `PlayerStart` region.** `PlayerStart` (`startPlayer` on 20 maps, `StartPlayer` on Requiem) is a
  *named cell*: one 10 x 10 cell, with no extent field anywhere in its record (§5.1). It holds neither measured
  spawn on any of the 22 maps: **0 of 44** positions fall inside it (§7). The file does have rectangles with
  extents -- the `Safety` zones of seven maps (§5.4) -- but none is a start region.
- **The spawns are a list.** Each file ends with a list of 12-byte spawn records (§5.5, §6); those with bit 4
  clear are **24 slots a side** (25 for side 0 on Blood Lake and Vigilance), each a cell with a side bit and one
  of eight facings. **All 44 measured positions are explained by a slot of their own side**: the 4 positions
  of `KNOWN.md` §1 (Frostfire, Vigilance) sit at a slot's centre, 0.26-0.51 units off; the 40 of the 2026-09-17
  sweep sit 20.1-28.0 units *behind* a slot along its facing and 1.0-3.2 units to one side of that line, the
  same side every time -- they are the orbit camera behind an actor on the slot, not the actor (corrected
  2026-09-28: this said *ahead*, with the facing turned 180 degrees; §11). The other side's nearest slot is
  824.6 units away or more for the 40 sweep positions, and 586.7 or more for all 44 (Frostfire's two centre
  rows, §7; corrected 2026-10-02: this said 824.6 for every position). A is side 0 and B side 1 on all 22 maps.
- **So W1.R4's condition, as written, is not met, and `spawns.ts` stays the source** (§9 says what a ruling would
  need to change that). What stopped the check is the premise, not the decode: the regions the ruling names
  are cells, and the list that does match says where a side *may* start, not which slot a player *got*.

## 1. Method, and the standard every claim here meets

- `socomlegacy/tools/dump-aimaps.ts` prints every field below per sub-map, a hex window around each named record
  (`--hex`), and every printable run of six bytes or more with the section of the file it lies in
  (`--strings`); `--all` prints one line per archive. `socomlegacy/tools/aimaps-spawns.ts` prints §7's table.
  The reader is `socomlegacy/packages/scene/src/aimaps.ts`; its tests are `socomlegacy/packages/scene/test/aimaps.test.ts`
  (a hand-built file for CI, and Frostfire, Desert Glory and Crossroads).
- **Coverage:** 22 files, 83 sub-maps, 946,155 stored cells, 206 named points, 4,591 spawn records.
- **The proof of the layout** is that the reader consumes each of the 22 files to its last byte and refuses a
  file when a count, a size or the length disagrees; it does so on all 22 (`dump-aimaps.ts --all`: "parsed to
  the last byte" 22 times). Every field asserted below is shown by the dump on more than one map; a field seen
  on one map only, or whose meaning is inferred, says so.
- **What reCOM gives:** `research/recom/src/gamez/zAI/zai.h:297-307` -- `CAiMap` (an empty class) and
  `CAiMapLoc { u32 m_mapid:6; u32 m_x:13; u32 m_y:13; }`. Its `ai_map.cpp`, `ai_mapio.cpp` and `ai_maps.cpp`
  are empty files in the checkout, so the format itself comes from the bytes, not from reCOM. SOCOM 1's DWARF
  sizes `CAiMap` at 0x12C bytes (`docs/research/50` §2); that image is not in the tree and was not used.

## 2. The file

| offset | size | field | over the 22 |
|---|---|---|---|
| 0x00 | 4 | u32 version | 2 on all 22 |
| 0x04 | 4 | u32 sub-map count | 1-10; equals the number of `map_list` entries in the map's own `aimaps.rdr`, and sub-map *i* is entry *i* (Frostfire: `aimap.map`, `Ramps.map`, `Tunnels.map` -> `BaseMap`, `Ramps`, `Tunnels`) |
| 0x08 | 32 | zero | all 22 |
| 0x28 | ... | the sub-maps, each: header (§3), cells and rows (§4), eight tables (§5), second cell words (§4) | |
| ... | ... | the trailer: the link block and the spawn list (§6) | |

Sub-map counts: 1 (Bitter Jungle, Shadow Falls), 2 (3 maps), 3 (10), 4 (Sandstorm), 5 (3), 7 (Death Trap),
9 (Desert Glory), 10 (The Mixer).

## 3. The sub-map header (0xA8 bytes)

| +off | type | field | over the 83 sub-maps |
|---|---|---|---|
| 0x00 | u32 | flags | 0x17 on all 83; not decoded |
| 0x04 | f32 x 3 | bounding box minimum (x, y, z) | the grid's origin in x and z (§4) |
| 0x10 | f32 x 3 | bounding box maximum | |
| 0x1C | u32 | cells in x | 12-729 |
| 0x20 | u32 | cells in z | 9-627 |
| 0x24 | f32 x 2 | cell size x, z | 10, 10 on all 83 |
| 0x2C | f32 x 2 | 1 / cell size | 0.1, 0.1 on all 83 |
| 0x34 | i32 | id | 0-46, or -1 (Chain Reaction's first); **not** the index a loc carries (Frostfire's Ramps is 3 and Tunnels 7; their records say 1 and 2, §4) |
| 0x38 | char[32] | name, NUL-padded | `BaseMap`, `Ramps`, `Jail House - Basement`, ...; `Unknown` on 17 |
| 0x58 | f32 | not decoded | 0.5 on 76, 0.75 on 3, 1.0 on 2, 1.1 on 2 |
| 0x5C | u32 | | 2 on all 83 |
| 0x60 | f32 | | pi/4 (0.785398) on all 83 |
| 0x64 | u32 | | 4 on all 83 |
| 0x68 | u32 x 2 | not decoded | zero on most; differs between sub-maps |
| 0x70 | u32 | | 1 on all 83 |
| 0x74 | u32 | stored cell count N | 45-105,152 |
| 0x78 | u32 | unread | varies; text bytes on some (Frostfire's Ramps: `20 09 28 20`) |
| 0x7C | u32 | an MS-DOS date-time | decodes to a plausible time on all 83: 2002-05-17 12:29:48 to 2003-10-09 20:20:02; a file's sub-maps are seconds apart (Frostfire: 16:41:46, :48, :52 on 2003-09-13) |
| 0x80 | u32 | a second date-time | equal to +0x7C on 77 of 83; different on 6 (on two of Abandoned's it is text) |
| 0x84 | u32 | | 0 on all 83 |
| 0x88 | 32 bytes | **unread: uninitialised memory** | `80 80 ...` fill on Frostfire's BaseMap, `78 78 ...` on Blizzard's, text on 13 sub-maps (§8) |

Frostfire's first header, from `dump-aimaps.ts MP2 --hex`:

```
000020  00000000 00000000 00000017 424aebc0   flags 0x17; min x 50.73
000030  42c80000 43954924 44b0b57c 43655600   min y 100, z 298.57; max x 1413.67, y 229.34
000040  44a19b6e 00000089 00000064 41200000   max z 1292.86; 137 x 100 cells; 10.0
000050  41200000 3dcccccd 3dcccccd 00000000   10.0; 0.1, 0.1; id 0
000060  65736142 0070614d 00000000 00000000   "BaseMap"
0000a0  8080809f 2f2d8537 2f2d8537 00000000   +0x78 unread; 2003-09-13 16:41:46 twice; 0
```

## 4. The grid

- **Cells.** N records of 8 bytes, `{u32 word; u32 -1}`: the second word is 0xFFFFFFFF on all 946,155.
- **Rows.** Then one 12-byte record per grid row: `{u16 x0; u16 x1; u32 first; u32 unread}`. The row's stored
  cells are columns `[x0, x1)`, at cell indices `first ...`. On all 7,807 non-empty rows `first` is the running
  total and `x1 <= cells in x`; the 5,599 empty rows have `x0 = x1 = cells in x`; the rows' cells sum to N on all
  83. The unread word is pointer-like (Frostfire BaseMap: 0x00AAC9E8, then +0x1B8 per row) -- the writer's memory.
  So a sub-map stores only the cells inside its walkable outline: Frostfire's BaseMap is 137 x 100 = 13,700
  cells of box and 10,890 stored, columns 7-116, rows 0-98.
- **A cell's address is a `CAiMapLoc`** (reCOM `zai.h:302-307`): the sub-map's index in the file in bits 0-5,
  x in bits 6-18, the second axis (reCOM's `y`, world z) in bits 19-31. Shown by: every one of the 206 named
  points, the 216 link ends and the 4,591 spawn records of the trailer names a *stored* cell of the sub-map its
  index names; Frostfire's Tunnels records carry 2, its BaseMap's 0.
- **World position:** a cell's centre is `min + (cell + 0.5) x size` in x and z. Shown by the four `KNOWN.md` §1
  spawns (Frostfire, Vigilance), each 0.26-0.51 units from a slot's centre computed that way (§7), and by the 40
  sweep positions' consistent offsets from their slots. **Height (corrected 2026-10-04):** the cell word carries it --
  y = min y + bits 9-18 x (max y - min y)/1024 (`FUN_00516940`, `FUN_0051afe0`; research 179 section 9.14, 190 G3,
  V1 #6: the four measured feet within 1.1 units). This note first read the header's y range as the only height.
- **The cell word** has bit 31 set on all 946,155. Bits 5-7 are a **marker**: 2 under 164 named points, 3 under
  42 (the 21 `hostage*Start` points and 21 of the 22 start points), 4 under all 35 markers of §5.2; one cell
  (Chain Reaction's first sub-map) carries 1 with no record over it. Bits 9-18 are the cell's height (above; research 179
  section 9.14). The other bits (0-3, 21-27 vary) are not decoded.
- **Second cell words.** After the tables, one u32 per stored cell, in the same order; not decoded (Frostfire's
  BaseMap has 18 distinct values, 10,344 of them 0x197FFF7F or 0x007FFF7F).

## 5. The eight tables of a sub-map

Each is `{u32 count; count records}`, in this order.

### 5.1 Named points (24 bytes): `{u32 loc; char name[16]; u32 word}`

206 over the 22 maps: one start point per map (`startPlayer` 20, `PlayerStart` Frostfire, `StartPlayer`
Requiem), one `spectator` per map, `StartBomb`/`startbomb` on 9, `hostageStart`/`hostage2Start`/`hostage3Start`
on 7, and NATO letters (`Charlie`, `Delta`, `Echo`, `Foxtrot`, `Juliet`, `Romeo`, `Whiskey`). Byte 1 of `word`
is a kind: 2 on all 21 hostage starts and 21 of the 22 start points (Abandoned's reads 0), 1 on every letter, 0
on every `spectator` and `StartBomb`; the other bytes vary between maps and are not decoded. **A named point is
one cell**: the record has nothing else to hold an extent, and the cell under it carries the §4 marker. Frostfire:

```
0159d0  00000006 01180b00 79616c50 74537265   count 6; loc (0, 44, 35); "PlayerSt
0159e0  00747261 00000000 00990208 01c80ac0   art"; word 0x00990208 (kind 2); next loc
0159f0  63657073 6f746174 00000072 00000000   "spectator"
```

### 5.2 Markers (40 bytes): `{u32 loc; u32 word; 32 bytes unread}`

35 over 8 maps; the cell under each carries marker 4. Bits 4-19 of `word` are 0xFFFF on all 35, the low
nibble is 0, 2, 3, 4, 6 or 7; the 32 unread bytes hold pointer-like values and short text (`(sat`, `HL t`) that
differ between maps -- the writer's memory again. What a marker is, is not known.

### 5.3 Links (12 bytes): `{u32 from; u32 to; u32 word}`

108 over the 8 maps with more than one walkable level joined (Desert Glory 16, The Mixer 36, ...). `from` is a
cell of this sub-map, `to` a cell of another; every link is stored at both ends (Desert Glory:
`0:(66,98) -> 7:(13,15)` in `Base Map`, `7:(13,15) -> 0:(66,98)` in `SEAL sanctuary`). `word` is 8 on 82 and
pointer-like on 26. Links between floors, by every appearance; not otherwise decoded.

### 5.4 Zones (28 bytes): `{u32 corner; u16 width; u16 height; u32 kind; char name[16]}`

15 over 7 maps (Desert Glory, Blood Lake, Death Trap, The Mixer, Foxhunt, Fish Hook, Guidance), all named
`Safety`...`Safety4`; `kind` 1 on 10, 5 on 5. Read as a rectangle of cells `[x, x + width) x [z, z + height)`
from the corner cell, 14 of the 15 fall 97-100 % on stored cells (Desert Glory's 68 %, its corner off the
outline) -- which is what the rectangle reading predicts; a rectangle centred on the loc falls below 60 % on
five of them. The only records in the file with an extent. The seven maps are exactly the seven with hostage
starts (§5.1); what the game does with a `Safety` zone is not in this file.

### 5.5 Spawn records (12 bytes): `{u32 loc; u32 flags; u32 word}`

`flags` <= 0x37 on all 4,591: **bits 0-2 a facing** (§7), **bit 4 a twin**, **bit 5 the side**. `word` is not
decoded (0x0012F97C-like on some maps, float-like on others: the writer's memory). The records with bit 4 clear
are the **slots**: 24 per side on 20 maps, 25 on side 0 of Blood Lake and Vigilance. 1,036 of the 1,058 slots
have a record with bit 4 set -- a twin -- in a neighbouring cell, 1,020 of them with the same facing (Frostfire:
A's slot `0:(74,31)` flags 0x04, its twin `0:(75,31)` 0x14); the other 22 have one two or three cells away, or in
the same cell. Sixteen maps have 96 records (48 slots and 48 twins; Blood Lake 49 and 47); six have hundreds of
twin-flagged records more (Frostfire 572 in all, Rat's Nest 722), spread over each side's half of the map. The side bit is
reliable on slots only: on The Mixer all 48 twins carry side 1.

### 5.6 Polylines: `{u32 n; u32 loc[n]; u32 value}`

553 over three maps only: Blizzard 79, Frostfire 253, Bitter Jungle 56 (all in the first sub-map); `value` 0 on
534, 1-3 on 19. §8 is what they might be.

### 5.7 Two more counts

Zero in all 83 sub-maps, so their record size is unknown; the reader refuses a file where either is not zero.

## 6. The trailer

```
{u32 1; u32 size; u32 words; u32 records; words x 4 bytes; records x 16 bytes}   the link block
{u32 count; count x 12 bytes}                                                   the spawn list
```

`size = 16 + 4 x words + 16 x records` on all 22; `words` is the number of §5.3 links in the file on all 22 (0
on 14, 2-36 on 8), so the block belongs to the links; neither its words nor its records are decoded. The
spawn list is every sub-map's §5.5 records again, in another order: the same set on 21 maps; on Rat's Nest 62
of `Floor1`'s records carry sub-map 0 where the trailer's copy says 1 (its `Base Map` and `Floor1` share an
origin, so the cells are the same places). The reader takes the trailer's list as the file's.

## 7. The 44 measured spawns against the file (W1.R4)

`tools/aimaps-spawns.ts`, all 22 maps. *PlayerStart*: the start point's cell and whether the position is in it.
*Slot*: of the position's side's slots with `along` in [-30, 1], the one with the least `|perp|`, where `along`
and `perp` are the position's offset from the slot's centre along and across its facing
(`perp = dz * ux - dx * uz`); *other* is the nearest slot of the other side. (Corrected 2026-09-28, §11: the
window was [-1, 30] and every `along` and `perp` below had the other sign, under the facing turned 180 degrees;
the slot each row fits is the same.)

| map | side | measured (x, y, z) | PlayerStart cell | in? | slot | flags | along | perp | dist | other |
|---|---|---|---|---|---|---|---|---|---|---|
| MP1 BLIZZARD | A 0 | 2562, 272, 3113 | 0:(145,150) | no | 0:(215,217) | 0x00 | -24.2 | 1.1 | 24.2 | 1815.5 |
| | B 1 | 1789, 75, 1385 | | no | 0:(138,49) | 0x24 | -23.8 | 1.9 | 23.9 | 1819.8 |
| MP2 FROSTFIRE | A 0 | 796, 100, 614 | 0:(44,35) | no | 0:(74,31) | 0x04 | 0.4 | -0.3 | **0.5** | 586.7 |
| | B 1 | 536, 143, 1254 | | no | 0:(48,95) | 0x22 | 0.3 | 0.4 | **0.5** | 589.0 |
| MP5 ABANDONED | A 0 | 1172, 82, 2260 | 0:(44,98) | no | 0:(84,191) | 0x00 | -23.9 | 2.2 | 24.0 | 1435.7 |
| | B 1 | 927, 168, 622 | | no | 0:(60,32) | 0x24 | -24.1 | 2.8 | 24.3 | 1331.2 |
| MP6 DESERT GLORY | A 0 | 837, -5, 1901 | 0:(69,75) | no | 0:(15,77) | 0x02 | -23.3 | 1.3 | 23.3 | 952.0 |
| | B 1 | 1865, 66, 1221 | | no | 0:(114,11) | 0x25 | -23.7 | 2.8 | 23.8 | 917.7 |
| MP7 NIGHT STALKER | A 0 | 648, 124, 1675 | 0:(186,61) | no | 0:(13,57) | 0x03 | -23.3 | 2.2 | 23.4 | 1543.1 |
| | B 1 | 2310, 163, 1458 | | no | 0:(175,34) | 0x26 | -24.0 | 2.0 | 24.1 | 1304.3 |
| MP8 RAT'S NEST | A 0 | 1601, 166, 905 | 1:(48,123) | no | 1:(158,86) | 0x05 | -24.3 | 2.9 | 24.5 | 1262.6 |
| | B 1 | 188, 165, 948 | | no | 1:(18,86) | 0x20 | -23.8 | 2.2 | 23.9 | 1392.5 |
| MP9 BITTER JUNGLE | A 0 | 1065, 30, 1253 | 0:(62,75) | no | 0:(39,69) | 0x00 | -23.3 | 1.3 | 23.4 | 1533.5 |
| | B 1 | 2749, 31, 911 | | no | 0:(206,39) | 0x25 | -24.0 | 2.4 | 24.2 | 1491.3 |
| MP10 BLOOD LAKE | A 0 | 1098, 35, 626 | 0:(109,121) | no | 0:(113,68) | 0x04 | -24.0 | 3.2 | 24.2 | 1218.7 |
| | B 1 | 884, 52, 2004 | | no | 0:(91,201) | 0x20 | -24.0 | 2.8 | 24.1 | 1220.0 |
| MP11 DEATH TRAP | A 0 | 1170, 163, 1572 | 0:(143,86) | no | 0:(118,149) | 0x01 | -23.8 | 1.4 | 23.8 | 824.6 |
| | B 1 | 1628, 1, 247 | | no | 1:(58,18) | 0x22 | -27.8 | 2.8 | 28.0 | 1358.3 |
| MP12 THE RUINS | A 0 | 2063, 68, 1114 | 0:(172,82) | no | 0:(185,88) | 0x06 | -23.2 | 2.1 | 23.3 | 1424.2 |
| | B 1 | 486, 69, 1309 | | no | 0:(32,107) | 0x22 | -23.8 | 2.9 | 23.9 | 1412.4 |
| MP51 VIGILANCE | A 0 | 540, 160, 1456 | 0:(109,103) | no | 0:(71,163) | 0x00 | 0.1 | 0.2 | **0.3** | 1283.7 |
| | B 1 | 1130, 65, 96 | | no | 0:(130,27) | 0x25 | -0.2 | -0.1 | **0.3** | 1358.5 |
| MP52 THE MIXER | A 0 | 2254, 40, 2688 | 0:(305,205) | no | 0:(227,269) | 0x01 | -23.7 | 1.3 | 23.7 | 1478.8 |
| | B 1 | 3802, 101, 2044 | | no | 8:(43,59) | 0x20 | -23.7 | 2.2 | 23.8 | 1280.0 |
| MP53 FOXHUNT | A 0 | 3407, 144, 4904 | 0:(324,472) | no | 0:(342,495) | 0x00 | -23.9 | 3.0 | 24.1 | 3070.0 |
| | B 1 | 3212, 212, 1817 | | no | 0:(323,191) | 0x24 | -23.1 | 2.0 | 23.2 | 2923.8 |
| MP61 SUJO | A 0 | 873, 143, 279 | 0:(83,54) | no | 0:(89,50) | 0x04 | -24.5 | 3.0 | 24.6 | 1367.9 |
| | B 1 | 658, -25, 2245 | | no | 0:(69,242) | 0x21 | -28.0 | 2.5 | 28.1 | 1681.8 |
| MP62 ENOWAPI | A 0 | 802, 4, 340 | 0:(154,55) | no | 0:(99,53) | 0x03 | -24.0 | 1.2 | 24.0 | 1119.7 |
| | B 1 | 1442, 277, 1231 | | no | 0:(163,142) | 0x23 | -23.2 | 1.9 | 23.3 | 942.8 |
| MP64 SHADOW FALLS | A 0 | 1607, 36, 2160 | 0:(120,96) | no | 0:(162,223) | 0x00 | -25.0 | 1.0 | 25.0 | 1655.4 |
| | B 1 | 445, 38, 811 | | no | 0:(46,93) | 0x24 | -24.0 | 1.0 | 24.0 | 1701.9 |
| MP71 FISH HOOK | A 0 | 1199, 73, 1450 | 0:(196,93) | no | 0:(125,148) | 0x01 | -23.9 | 1.8 | 24.0 | 941.6 |
| | B 1 | 1892, 175, 758 | | no | 0:(193,83) | 0x24 | -23.8 | 2.6 | 23.9 | 883.8 |
| MP72 CROSSROADS | A 0 | 1972, 68, 2150 | 0:(87,107) | no | 0:(164,180) | 0x00 | -23.9 | 2.2 | 24.0 | 1793.4 |
| | B 1 | 748, 93, 766 | | no | 0:(42,46) | 0x24 | -20.1 | 1.8 | 20.2 | 1734.4 |
| MP73 SANDSTORM | A 0 | 2303, 201, 2017 | 0:(111,94) | no | 0:(232,205) | 0x07 | -23.8 | 2.3 | 23.9 | 1400.7 |
| | B 1 | 857, 85, 1306 | | no | 0:(91,137) | 0x23 | -23.6 | 1.3 | 23.6 | 1383.9 |
| MP81 CHAIN REACTION | A 0 | 1256, 272, 1254 | 4:(30,12) | no | 4:(28,30) | 0x00 | -23.8 | 1.4 | 23.8 | 956.7 |
| | B 1 | 1457, 26, 2374 | | no | 1:(46,140) | 0x20 | -23.8 | 2.4 | 23.9 | 1153.9 |
| MP82 GUIDANCE | A 0 | 900, 55, 2803 | 0:(122,172) | no | 0:(93,288) | 0x01 | -24.1 | 1.4 | 24.1 | 1238.5 |
| | B 1 | 2011, 21, 1377 | | no | 0:(201,149) | 0x25 | -23.3 | 2.1 | 23.4 | 1637.0 |
| MP83 REQUIEM | A 0 | 1928, 224, 2591 | 0:(120,70) | no | 0:(188,245) | 0x07 | -23.4 | 2.4 | 23.5 | 2181.5 |
| | B 1 | 676, 187, 789 | | no | 0:(67,66) | 0x22 | -23.8 | 2.9 | 23.9 | 2171.6 |

**Counts:** 0 of 44 inside their map's start-point cell. 44 of 44 fitted by a slot of their own side: 4 at the
centre (<= 0.51 units, the `KNOWN.md` §1 rows), 40 behind it along its facing (`along` -28.0 to -20.1, median
-23.8; `perp` 1.0 to 3.2, positive on all 40). 44 of 44 nearer their own side's slots than the other side's (the
other side's nearest slot 824.6 units away at the least for the 40, 586.7 for all 44: Frostfire's centre rows;
corrected 2026-10-02, this said 824.6 for all 44).

**The facing.** Facing *k* points along `(sin 45k°, -cos 45k°)` in (x, z): 0 is -z, 2 is +x, 4 is +z, 6 is -x.
That is not assumed; with the 40 sweep rows known to be the orbit camera behind the actor (§11), it is the
one convention under which all 40 lie behind a slot of their own side, over all eight facings on side 0 and
facings 0-6 on side 1. A wrong convention scatters them. (Corrected 2026-09-28, §11: this said
`(-sin 45k°, cos 45k°)`, 0 is +z -- the negation, derived by taking the 40 rows for the actor ahead of its slot.)

**The 20-28 units.** The 40 sweep rows are the third-person orbit camera, which sits behind the actor along its
facing (§11), and the two `KNOWN.md` rows the actor's feet; about 24 units back and 1-3 across is the camera's
offset from an actor standing on the slot. (Corrected 2026-09-28, §11: this read them as the actor after each side
had been moved -- research 33 "Method": the controllability holds, then alternating strafes -- "this one, then
moved forward". The rows are read from the camera record, not the actor, and are not a movement.)

## 8. The 2D briefing overlay

Research 72 §6 read `Opacity( 0.5 )`, `Color( 87 112 176 )` and `blue - water rivers and sea` as the briefing
map's overlay. **They are not records.** `dump-aimaps.ts MP2 --strings` places them in the header pad at +0x88
of Frostfire's `Ramps` and `Tunnels`, each cut at the field's edge (`lor( 87 112 176 )\tOpacity( 0.5 )`,
`) ); blue - water rivers and sea`) -- the field that holds `80 80 ...` on the same file's `BaseMap`. Over the
22 files the same 32 bytes hold stale text on 13 sub-maps (`loadable "resource".  It will`,
`( Type( 6 ) Color( 176 60`, `the little arrows filled w/outli`, `rcs_MSG`, `LeftMargin`,
`_ANIM_SHOTGUN_MSG`): the uninitialised buffers of the tool that wrote the file, which also left the pointer-like
words of §4 and §5.2. Every other printable run of six bytes or more in the 22 files is a name field, but
three: Vigilance's two date-time pairs, which happen to spell `je(/je(/`, and one spawn record's third word on
Bitter Jungle.

The only line data in the file is §5.6's polylines -- on 3 of the 22 maps, in cell coordinates. They are the one
candidate the file offers for a drawn briefing map; they are **not** the overlay of the other 19, which have
none. Located, described, not drawn; whether they outline the map's buildings (their shapes are rectangles and
walls in an ASCII plot of Frostfire's) is for the viewer to show by drawing them over the world. The other
candidate is outside this file: the loading-screen assets research 72 §0 lists (`ui/assetlib/ld/om02` ...).

## 9. Not decoded, and the next step

- **Not decoded:** the cell word beyond bit 31 and the marker (bits 0-3, 9-18, 21-27); the second cell words;
  the header's +0x58 and +0x68; a marker's word and its 32 bytes; a link's word; the link block's entries; a
  zone's kind; a spawn record's third word; the polylines' `value`. None is needed for spawns.
- **The next step for W1.R4 is a ruling, not a decode.** The file is read; what it says about spawns is the
  slot list. Two readings for the controller and the owner: (a) the table stays the source, as now; (b) the bar
  becomes "all 44 fitted by a slot of their own side" -- met, 44 of 44 -- and the viewer draws each side's
  slots from the disc (`spawnSlots`), a map never measured gets them too, and `spawns.ts` becomes the test
  oracle it already is in `aimaps.test.ts`. A single "the spawn" per side needs the game's slot choice, which
  is not in the file: the next research step is the recomp's reader of the trailer's list (a loop over 12-byte
  records testing flags bits 4 and 5).
- **Heights:** no record has a y; a slot's floor comes from W1.4's ground probe.

## 10. The trailer's order, and the slots as drawn (2026-09-28, W1.5b)

- **A stood on side 0's first slot and B on side 1's second, on all 22 maps.** Numbering each side's slots from 0
  in the trailer's order (§6; `placeSpawnSlots`' `index`), the one slot that accounts for the measured A (the spec's
  W1.R9: at its centre, or up to 30 units behind it along its facing within 5 across -- *ahead* until §11
  corrected the facing; the same slot either way) is side 0's **#0**, and for B side
  1's **#1** -- 44 of 44, `tools/spawn-slots.ts`. On every map exactly one slot of the side qualifies, #0 and #1 of
  a side are 22-851 units apart, and in the sub-maps' own lists (§5.5) the same slots sit at scattered positions
  (0-23), so the order that carries it is the trailer's alone. In the 2026-09-17 sweep and `KNOWN.md` §1's rows A is
  the host and B the joiner; that the game hands the n-th player slot n of their side's list fits all 44 and is not
  shown here -- the recomp's reader of the list (§9) is where it would be. The viewer does not act on it: the
  opening stand stays `spawns.ts`'s A (W1.R9).
- **The slots as drawn.** `LoadedMap.slots` (`placeSpawnSlots`, read in the worker by `spawnSlotsOf`): 1,058 slots
  over the 22 maps. No record holds a height (§4), so the y is the side's measured y held inside the slot's
  sub-map's y range (§3) -- held on 101 of the 1,058: Death Trap's B, measured at y 1, has 11 slots on sub-map 1
  (y -100 to -20) and 9 on sub-map 2 (-140 to -100.5), drawn at -20 and -100.5; Rat's Nest's 48 on `Floor1` come
  down 11-12 units to 154.5, Chain Reaction's A 24 on `floor4` 6 to 266.1, The Mixer's B 9 on `terrw` 20 to 81.2 --
  and the range's floor on a map with no measured spawn. A rough check against the collision hull (every hull
  polygon whose footprint holds the point, the plane height nearest the estimate) puts that estimate within 3
  units of a floor at 67 of the 1,058 slots, 48 of them Frostfire's: the y is a placeholder for W1.4's probe, and
  the overlay draws the slots without a depth test so that a wrong one cannot hide a slot *(superseded 2026-09-28,
  later, W1.4b: every slot's y is now the probe's floor under its centre -- candidates inside the sub-map's height
  range where any is, the pick from the estimate + 5 without the actor's 20-unit reject -- and all 1,058 have one;
  the lines stay without a depth test because a slot's flat outline sits off a sloping floor at 362 of them)*. The same check puts
  the 40 sweep rows of `spawns.ts` 12.7-38.1 units above the only floor under their own (x, z) (median 25.0; 3
  have a surface 12-25 units above them instead), and the 4 `KNOWN.md` §1 rows 0.0-1.1: the sweep's y is not the
  feet, as its (x, z) is not the slot (§7) -- §11 says what it is.

## 11. Correction: the 40 sweep rows are the orbit camera, and the facing turns the other way (2026-09-28, later)

**What changed.** §7 derived the facing as `(-sin 45k°, cos 45k°)` by reading the 40 rows of the 2026-09-17 sweep
as the actor, standing 20-28 units *ahead* of its slot. They are not the actor. The sweep's spawn column is the
`PS2X_PEEK=0x416054:3` record, which `tools_py/parity/online_match_ours.py:42-45` names "the local player's
ORBITING CAMERA record ... the camera sits CAMERA_ORBIT_RADIUS units behind the player along its facing"; research
18's calibration measured that orbit radius at 23.09 (three fits, 22.16-24.91). W1.4's ground probe settled it
from the other side: the recorded y is a median 25.000 above the floor under the row (exactly 25.000 on flat
ground), and 36 of the 40 rows have a floor at y - 25 on the 23.1-unit orbit ring behind the actor. The rough
hull check of §10 agrees (37 of the 40 rows 12.7-38.1 above their floor, median 25.0). The 4 `KNOWN.md` §1 rows
(Frostfire, Vigilance) are the actor's feet, 0.0-1.1 above the floor, and sit at a slot's centre.

**The facing, derived again.** With the camera behind the actor, an actor on a slot faces from the camera toward
the slot. Of the sixteen conventions "step 0 along one of eight axes, 45 degrees a step either way", exactly one
puts all 40 camera rows behind a slot of their own side (`along` in [-30, 1], `|perp|` <= 5): step k points along
**`(sin 45k°, -cos 45k°)`** -- 0 is -z, 2 is +x, 4 is +z, 6 is -x -- with the camera 20.1-28.0 units back
(median 23.8) and the bearing from camera to slot 2.2-7.6 degrees off the facing, to the same side on all 40
(mean 5.0; research 18's calibration read the camera's bearing a few degrees off the walk heading too, -3.56 on
average). The next best convention places 22 of the 40. It is the exact negation of §7's, so every row fits the
same slot as before and only the signs of `along` and `perp` change.

**Where it was corrected** (each place says so): `facingVector`, `fitSpawn`, `fitSlot` and `accountsFor` in
`socomlegacy/packages/scene/src/aimaps.ts` (the W1.R9 oracle: an actor row at a slot's centre, a camera row up to 30 units
*behind* one along its facing); the viewer's slot arrows, which follow `facingVector`; `tools/aimaps-spawns.ts` and
`tools/spawn-slots.ts`; §0, §7 (the window, the table's `along` and `perp` columns negated -- checked row by row
against the re-run tool -- the counts, "The facing" and "The 20-28 units") and §10 here; and
`socomlegacy/packages/scene/src/spawns.ts`, whose comment called the 40 rows "the actor block of both players" at "the
players' feet". Nothing in §2-§6 depended on the facing's direction; §10's slot order (A on side 0's #0, B on side
1's #1) is unchanged, the fitted slots being the same.

## 12. r0004 edits the AI maps after it reads them: the load-time patch (AI-MAP-R0004-LOAD-PATCH, 2026-12-13)

**The answer.** The file as stored (§2-§6) is not what the online game plays on seven maps. r0004's `CMission::Open`
(`FUN_002addd0`) reads the AI map set (`FUN_0052e1f0`, D4:L160687) and straight after passes the set and the
mission's name to `FUN_005294b0` (D4:L160688; the function D4:L431523-432365). That function compares the name,
whole and without case (`FUN_00198b80`, D4:L16109), against seven literals -- mp10, mp11, mp52, mp71, mp73, mp82,
mp81, tested in that order -- and edits the set in place for the one that matches. On MP81 the edit decides where a
body is located on the west stair: without it the port's located sub-map flips between 0 and 4 on the ramp, and a
body's shade flickers with it (research 200 §9); the original holds sub-map 4. The port now reads every played map's
AI maps through `readAiMaps` (`packages/scene/src/aiMapPatch.ts`): `parseAiMaps`, then `applyAiMapLoadPatch` -- which
applies three of the seven branches: mp81's (the scope ruling below) and, on the AI-map lane's head (LATER 2527,
2026-12-14, one map at a time on the main controller's word), mp82's (§12.7) and mp11's (§12.9).

**Which revision.** The online game is r0004 (OT.R97). The port's other AI-map code is an r0001 transcription; as far as
the reading goes this function has no r0001 twin (per the atlas's revision pairing, not re-read here). It is r0004 only.

**Level.** The code is a **reading, pending review**: the author transcribed it from the r0004 decompilation, and no
reviewer has re-read it yet. The rectangle tables (r0004 image 0x64df10, 0x64df70, 0x64dfc0, 0x64e050) and the seven
four-byte name literals (0x65afd8-0x65b030) are image data the author's host does not hold: they are **decoded by the
Shadow machine from the r0004 image, not re-read by the author** (AI-MAP-PATCH-r0004, the atlas seat, 2026-12-13; its
record counts agree with the copy lengths and terminators in the code: 9, 6 + 1, 12 + 1, 16 + 1; v4 of that record,
after the author's disputes, agrees with all four of them at the source, §12.4). The evidence of the original running
is kept apart in §12.5: the author's own comparison on MP81, and the Shadow machine's runtime checks as it reports them
(mp81, mp11, mp71, mp52, mp82); mp10 and mp73 are checked by nobody. mp82's overlay and its closing bit-21 pass were
transcribed later by the AI-map lane, and the image data they need (the two blocks, the rows' floors, the nudge's length)
read by that lane from the served r0004 image through `tools/elfImage.ts` (§12.7): also a **reading, pending review**.

**Scope tonight (the main controller's ruling R2375, 2026-12-13, for the release held for this branch; it narrows his
earlier R2357, which applied mp81, mp11, mp71 and mp52).** The load APPLIES mp81 ONLY. mp10, mp11, mp52, mp71, mp73 and
mp82 are NOT applied (`AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER`): their transcriptions stay in `aiMapPatch.ts` with their
unit tests, and mp11's, mp52's and mp71's are held on the disc by applying the branch directly to a fresh parse
(`packages/scene/test/aiMapPatchDisc.test.ts`), but the dispatcher does not run them, so those maps read as the file
stores them (that file holds `readAiMaps` equal to `parseAiMaps` on MP11, MP52 and MP71). Why, by group:
- **mp82** was held because its closing pass `FUN_0052d950` (cell bit 21, which the locator reads) and its overlay of
  image blocks on sub-maps 1 and 3 were not transcribed. Both are now (§12.7), and the AI-map lane's head APPLIES mp82;
  it lands on both readers and the main controller's word, one map at a time (LATER 2527). **Why an escort map is
  released while mp52 is held** (the review's F1): on MP82 the port's planner finds no route for the authored escort
  routes (each VIP to the staging zone) on either ground -- a gap of the port's planner ("Guidance terrain unresolved"),
  not a fact about the map -- and between cells walkable on both grounds no route on sub-maps 1 or 3 changes its
  cost (sub-map 0's pairs across the closed region are not checked); what the patch changes is the ground itself -- the bridge's 33 new cells, and where a body standing on them
  locates (on the bridge, not under it) -- and that ground is held against ATLAS's record of r0004 running cell for cell
  (`packages/match/test/mp82AiMapPatchBridge.devdisc.test.ts`; §12.7). mp52 is held for its unread rebuild passes, not
  for its routes.
- **mp10, mp73**: the sort of the spawn list (comparator 0x5346f0) is not read and the slot goldens are not re-measured.
  (2026-12-22: read, measured and applied, both: §12.8.)
- **mp11** is applied on the AI-map lane's head on the main controller's word (§12.9): pure cell edits, nothing in it
  unread, and the hostage suites green on its ground.
- **mp52, mp71**: mp52 is held for its unread rebuild passes (`AI_MAP_REBUILD_PLACEHOLDER`) and an added record's
  unwritten half; mp71 is a hostage map whose AI ground the branch changes; the port's hostage routing must be re-read and
  captured against r0004's ground first. mp71's is shown to change it: applied at 8f26c39a1c, seven hostage tests went
  red on a box (match `extractionWalkway.test.ts` five, `fishHookFrontWindow.devdisc.test.ts` two), the gate cells the
  port's Fish Hook routes were read and built around -- (231, 89) among them -- being soil 0 under r0004's patch.
The lane (LATER 2527) applies them one map at a time.

### 12.1 The tiler, and the flag it is called with

`CAiMap::Tile` (r0004 `FUN_0053ac80`, D4:L441990-442265) visits every stored cell of a region (a corner cell, a width,
a height) on layer 0 -- the cells' first words, the port's `cells` -- and runs one callback, chosen by the flag word in
this order (D4:L442066-442069):

| flag | callback | what it writes |
|---|---|---|
| 4 | `FUN_0053b630` (D4:L442318-442339) | the soil, bits 0-4. Only where it differs, and **only on a soil-1 cell unless flag bit 1 is set** (or, with flag bit 2, on a soil-11 cell): flag 5 writes every cell, flag 4 only soil-1 cells. |
| 8 | `FUN_0053b590` (D4:L442286-442296) | bits 19-20 |
| 0x10 | `FUN_0053b5e0` (D4:L442302-442312) | the shade, bits 22-23 (the shade the body's term samples, research 200 §9) |
| 0x20 | `FUN_0053b540` (D4:L442270-442280) | the occupancy bit, bit 5 |

The rows run from the corner's z for the height, clamped by `FUN_00519550` (D4:L423614) between a floor in the image
(0x64e150, 0x64e158; mp82's walks 0x64ded0, 0x64ded8: all four read 0, `AI_TILE_ROW_FLOOR_READING`, §12.7) and the row
count; in each row the columns run from the larger of the
row's first stored x and the corner's to the smaller of the row's end and the corner's x + the width. The table
records are five shorts (sub-map, x, z, x, z): the two corners, inclusive, turned into a region by `FUN_0052b750`
(D4:L432370-432450) and by the same lines inline in the mp82 and mp81 loops.

The tiler's helpers, as the port's `aiMapTile` cites them: layer 0 is `FUN_00517840(map, 0)` (the cells' first words);
a row's walk runs from the larger of the row's first x and the corner to the smaller of the row's end and the corner's x
+ `w` (`FUN_00519510` / `FUN_00519530`, D4:L442241-442248); a single cell is found by its row's span, else there is no
cell (`FUN_00512140` with `FUN_005120c0`, D4:L419941 and D4:L419902). The spawn list's sort comparator at 0x5346f0 is
not a function of its own in the export: it begins exactly at the exclusive end of `FUN_00534680`, which the export gives
112 bytes (so it is NOT inside that function's range; the source file's comment, which said it was, is re-filed at the
AI-map lane's edit of 2026-12-14); the caller hands it to the sort at `FUN_00533060` (D4:L436725). Its eight instruction
words are read since (§12.8): the key is the flags' low half shifted down by 4.

**One name, two functions: `FUN_0052d950`.** The export of each revision names a function by its own address, and this
address holds a different function in each (the atlas's revision picture, counted from both images): in r0001 it is
`CAiMaps::GetRegion` (148 bytes; its r0004 twin is at 0x00530a70), the region finder that `match/src/extraction.ts` cites
for `INREGION` (`FUN_0052d950` D:L397080: the actor's cell's sub-map and the rectangle; that file's reading, not re-read
here). In r0004 the same address is a function r0001 does not have (1,896 bytes, r0004-only): mp82's closing pass over
cell bit 21 (D4:L433583-433797), transcribed since as `aiMapsRebuildOverlapFlags` (§12.7). A
citation of that name is r0001's with `D:L` and r0004's with `D4:L`; the citation index cannot tell them apart, so it
is taken off that test's list of known gaps with this paragraph as the filing of both.

### 12.2 The seven branches

| map | lines | what it does | port |
|---|---|---|---|
| mp10 | D4:L431703-431718 | In the set's spawn list (the trailer's, §6: `FUN_0051bc60` reads it into the set's +0x30, D4:L433898), the FIRST record whose x and z are (164, 67) -- its sub-map bits not compared -- has its flags' low half set to its low 4 bits \| 0x10 (a twin of side 0). Then `FUN_00533060` sorts the list. | the flag write and the sort transcribed (`aiMapSortSpawns`); APPLIED 2026-12-22, from `AI_MAP_SORT_COUNTER_READING` (§12.8) |
| mp11 | D4:L431720-431772 | Nine records (0x64df10) tiled with flag 5: four soil 0, five soil 1 (D4:L431744-431752: nine calls). Then sub-map 0's cells (64, 47) and (65, 46) set to the height -16.0 by `FUN_005182f0` (D4:L422842-422884: 1023 at or over the top y, 0 at or under the bottom, else (y - bottom) / ((top - bottom) x the float 0x3a800004) truncated: the image's word, NOT exactly 1/1024: `AI_HEIGHT_SCALE_READING`, section 12.6; the two differ at a step edge: with bounds -40 and 30 a height of -5 gives 511 by the image's word and 512 by 1/1024). | APPLIED on the AI-map lane's head (§12.9); its rectangles in the image module; the divide's constant `AI_HEIGHT_SCALE_READING`; the setter's dirty bit `AI_MAP_DIRTY_BIT_PLACEHOLDER` |
| mp52 | D4:L431775-431886 | Five named cells of sub-map 0 through the cell-name setter `FUN_00534160` (D4:L437409-437459): the record at the cell found by x and z alone (`FUN_00534370`, D4:L437444) or ADDED at the list's end (D4:L437446-437449), its name written (15 characters, D4:L437452-437453), the cell word's bit 6 set (D4:L437454), the sub-map's dirty bit set; the branch then sets the returned record's byte +0x15 (the port's `kind`) to 1 (D4:L431787 and on), and rebuilds the per-kind name tables (`FUN_0052e940`, D4:L431809). With seven sub-maps or more, sub-map 6's (30, 32) 37 x 1 tiled soil 0 with flag 5, then the planner reset `FUN_00510740`; sub-map 6's (9, 22) soil 0; sub-map 0's (374, 158) soil 1; then a forced graph rebuild `FUN_0052d140(set, 1)`. | transcribed, NOT APPLIED tonight (a hostage map, R2375): the named cells (`aiMapSetCellName` into `AiSubMap.points`; an added record's unwritten high half `AI_MAP_MP52_ADDED_RECORD_PLACEHOLDER`) and the three cell edits; the tables and resets `AI_MAP_REBUILD_PLACEHOLDER` (the port derives the tables at use from `kind`) |
| mp71 | D4:L431889-431921 | Six cells of sub-map 0 -- (231, 89), (232, 89), (197, 122), (198, 122), (174, 87), (175, 87) -- soil 0. | transcribed, NOT APPLIED tonight (a hostage map, R2375; seven hostage tests red when applied) |
| mp73 | D4:L431924-431938 | As mp10 at (105, 115) with 0x30 (a twin of side 1); then the sort. | as mp10; APPLIED 2026-12-22 (§12.8) |
| mp82 | D4:L431941-432233 | `FUN_00515750` on sub-map 1 with the image's block at 0x659ad0 and on sub-map 3 with the block at 0x65aba0; then on sub-map 0 the region (105, 75) 36 x 9, every soil-11 cell to soil 0 (`FUN_0052ba30`, D4:L432455-432465); then six records (0x64df70) tiled soil 11 and twelve (0x64dfc0) soil 9, both with **flag 4** (soil-1 cells only); then `FUN_0052d950(set)` (D4:L433583-433797): cell bit 21 cleared on every sub-map (`FUN_0052e1c0`, called D4:L433686) and set again over sub-map 0 where another sub-map's stored cells cover it (`FUN_0052e0d0`, called D4:L433782). | APPLIED on the AI-map lane's head (§12.7): the overlay `aiMapApplyCellDataPatch` with `MP82_CELL_DATA_BLOCKS_READING`, the soil edits, the bit-21 pass `aiMapsRebuildOverlapFlags` |
| mp81 | D4:L432236-432355 | Sub-map 0's whole grid (`FUN_00517520`, D4:L422423: the corner 0, the x and z counts) tiled soil 10 with flag 5; then sixteen records (0x64e050) tiled shade 1 with flag 0x10, on sub-maps 1-4. | APPLIED (the only branch applied tonight) |

The set's sub-maps are found by their place in the list (a record's sub-map short, checked against the count); a cell
is written only where the grid stores it (`FUN_00512140`, D4:L419941: its row's span).

### 12.3 The tables (decoded by the Shadow machine from the r0004 image, not re-read by the author)

Since 2026-12-14 all four tables are also re-read from the served r0004 image by `tools/aiMapPatchImageGen.ts` into the
one generated module, scene `aiMapPatchImage.ts`, and equal this decode: each table's sha256 is pinned in scene
`test/aiMapPatch.test.ts` (`IMAGE_TABLE_DIGESTS`, taken from this list's records). The list below is the one place
outside that module where the records are written; it is in the private repository only -- the public export replaces
it by a sentence (the manifest's `ai-map-image-tables` scrub rule; §12.10).

*Withheld from the public edition:* the records of the image's four tables -- mp11's nine (0x64df10, `MP11_SOIL_RECTS_READING`), mp82's six and twelve (0x64df70 and 0x64dfc0, `MP82_SOIL11_RECTS_READING` and `MP82_SOIL9_RECTS_READING`) and mp81's sixteen (0x64e050, `MP81_SHADE_RECTS_READING`), each a `[sub-map, x, z, x, z]` with both corners inclusive -- are in the private repository only (AI-MAP-IMAGE-WITHHELD, section 12.10). The public edition binds the four names to empty tables.

The cells and words written inline (the loc words in the code, decoded by §4's layout): mp10 0x2182900 (0, 164, 67);
mp11 0x1781000 (0, 64, 47), 0x1701040 (0, 65, 46), the height 0xc1800000 (-16.0); mp52 0x6783e80 (0, 250, 207)
Charlie, 0x6505a80 (0, 362, 202) Delta, 0x9185a00 (0, 360, 291) Echo, 0x30056c0 (0, 347, 96) Juliet, 0x9a06840
(0, 417, 308) Romeo, 0x1000786 (6, 30, 32) with 37 x 1, 0xb00246 (6, 9, 22), 0x4f05d80 (0, 374, 158); mp71 0x2c839c0,
0x2c83a00, 0x3d03140, 0x3d03180, 0x2b82b80, 0x2b82bc0; mp73 0x3981a40 (0, 105, 115); mp82 0x2581a40 (0, 105, 75) with
36 x 9. The name strings Charlie, Delta, Juliet and Romeo are in the image's string list at 0x65aff0, 0x65aff8,
0x65b008, 0x65b010; Echo's (0x65b000) and the seven map names are four bytes, below the list's minimum: as decoded.

### 12.4 Where the author's reading differs from the decoded summary

AI-MAP-PATCH-r0004 (the Shadow machine's summary) was the guide; the decompilation decides, and differs in five places:
1. **Flag 4 is not flag 5.** The summary has "flags 4 or 5 select soil". `FUN_0053b630` writes a soil-1 cell only,
   unless flag bit 1 is set: mp82's soil-11 and soil-9 passes (flag 4) change only soil-1 cells of their rectangles.
2. **mp52's named cells are a set, not a find.** `FUN_00534160` finds the record at the cell by x and z
   (`FUN_00534370`, D4:L437498), ADDS one when none is there, copies the name in, sets the cell's bit 6 and the
   sub-map's dirty bit; the branch then sets byte +0x15 of what it returns.
3. **The spawn match ignores the sub-map bits**, and **`FUN_00533060` is a sort** of the whole spawn list
   (`FUN_00535580`, comparator 0x5346f0), not a recount of ranges.
4. **mp82 ends with `FUN_0052d950(set)`**, which the summary does not name.
5. **mp11 makes nine tiler calls** (D4:L431744-431752), as the summary's nine records say (the brief said six).

### 12.5 The evidence of the original running, kept apart

**The author's own comparison (dev-disc test, capture comparison).** SHADE-RAMP-FIXTURE
(`packages/scene/test/golden/mp81-shade-ramp.json`: 49 consecutive ticks of the original, r0004 under PCSX2, on MP81's
west stair and roof; the Shadow machine's read, its numbers only) is held by `packages/scene/test/aiMapPatchDisc.test.ts`:
at row n-1's feet (the fixture's one-tick lag) the patched set locates row n's sub-map and cell and gives its shade byte,
on the 46 rows that have a row before them (the first row of each of the three sets is not comparable). Its first set
is the stretch where the unpatched file puts the body on sub-map 0. The same file's MP52, MP11 and MP71 cases hold the
rules on the disc's own files (the rule, not the original running), and MP2 (unlisted) reads exactly as the file. Not
run on the author's host: the result is owed to a box.

**The Shadow machine's runtime checks, as THEY report them** (AI-MAP-PATCH-r0004 v4's status lines; one state each; not
re-run by the author):
- **mp81** (MP81-AI-LAYER-READ-r0004): the rule on the file equals the dump on 11,073 of sub-map 0's 11,074 cells, all
  of sub-maps 1-3, and 1,254 of sub-map 4's 1,255 -- the two that differ only by bit 0x20, the live occupancy bit.
- **mp11** (AI-OTHERS-r0004): the rules explain all 195 cells of sub-map 0 that differ from the file (soil 155 + 37,
  heights 2: 120 on both cells); the rest only 0x20 marks.
- **mp71** (AI-OTHERS-r0004): the six soil cells match; the other four differing cells are 0x20 marks.
- **mp52** (AI-OTHERS-r0004): sub-map 6 exact (38 of 38: the 37-cell strip and the one cell); sub-map 0's soil cell
  matches; the five named cells carry bit 0x40 at runtime, not in the file (written by `FUN_00534160`).
- **mp82** (AI-OTHERS-r0004): sub-maps 1 and 3 equal the image blocks byte for byte; sub-map 0's soil exact under the
  flag-4 condition; bit 21 exact cell for cell (2,410 of 2,410) under `FUN_0052d950`'s recompute. Both are now
  transcribed and applied (§12.7); the port's own patched set gives the same 2,410, 61 of them gained (dev-disc test).
- **mp10, mp73**: not checked by anyone (they edit spawn records, not cells). (2026-12-22: both lists equal the original's: §12.8.)

**MP10, not applied.** MP10's record at (164, 67) is one of the file's slots (bit 4 clear;
`packages/scene/test/golden/aimaps-slots.json` holds it as a slot): the 25th of side 0 that §0 counts on Blood Lake.
mp10's branch would make it a twin. It is NOT applied tonight, so the page's and the room's slots on MP10 stay the
file's 25 for side 0 and every all-map slot expectation stands as on the base.

### 12.6 Readings and placeholders of the patch

| name | where | level | what, and what would settle it |
|---|---|---|---|
| `AI_TILE_ROW_FLOOR_READING` (was AI_TILE_ROW_FLOOR_PLACEHOLDER, replaced 2026-12-14; before that AI_TILE_ROW_FLOOR_READING) | scene `aiMapPatch.ts` | reading, pending review | The floors `CAiMap::Tile` holds its start and end rows above (image words 0x64e150, 0x64e158; mp82's walk and `FUN_0052d950`'s two walks 0x64ded0, 0x64ded8): all four **read 0** in the served r0004 image through `tools/elfImage.ts` (the AI-map lane, 2026-12-14; `tools/test/aiMapPatchImage.test.ts`); the export hands them to `FUN_00519550` only and writes none of them. The Shadow machine's MP81 dump agreed (row 0 of sub-map 0 takes soil 10). |
| `AI_HEIGHT_SCALE_READING` | scene `aiMapPatch.ts` | reading | The height setter's divide constant as the decompilation prints it (0.000976563, D4:L422871). **Read from the r0004 image 2026-12-13 (the main controller, R2362; the served image the export was made from): `FUN_005182f0` loads 0x3a80 into the high half at 0x005183b8, ors 0x0004 at 0x005183c0 and moves the word to the FPU at 0x005183cc: 0x3a800004, the single nearest the printed digits and the port's constant; it is not 2^-10 (0x3a800000).** The source file's comment, which said the word was not re-read, is re-filed (the AI-map lane, 2026-12-14). |
| `MP11_SOIL_RECTS_READING` | scene `aiMapPatchImage.ts` (generated, re-exported by `aiMapPatch.ts`) | reading, pending review (re-read from the image through `tools/elfImage.ts` by the AI-map lane's generator, 2026-12-14: equal to the Shadow machine's decode) | mp11's nine records at 0x64df10 (a fixed count, the 90 bytes the branch copies), the first four soil 0. Checked running through ATLAS's counts of MP11 (§12.9). |
| `MP82_SOIL11_RECTS_READING` | scene `aiMapPatchImage.ts` (generated, re-exported by `aiMapPatch.ts`) | reading, pending review (re-read from the image through `tools/elfImage.ts` by the AI-map lane's generator, 2026-12-14: equal to the Shadow machine's decode) | mp82's six records at 0x64df70. On MP82's file they hold no soil-1 cell, so the flag-4 pass changes no word (§12.7). |
| `MP82_SOIL9_RECTS_READING` | scene `aiMapPatchImage.ts` (generated, re-exported by `aiMapPatch.ts`) | reading, pending review (re-read from the image as above) | mp82's twelve records at 0x64dfc0. As above. |
| `MP81_SHADE_RECTS_READING` | scene `aiMapPatchImage.ts` (generated, re-exported by `aiMapPatch.ts`; it stood inline in `aiMapPatch.ts` until LATER 2575, 2026-12-14) | reading (decoded by the Shadow machine; re-read from the image through `tools/elfImage.ts` by the AI-map lane's generator, 2026-12-14: equal, by digest; checked against the original running, §12.5) | mp81's sixteen records at 0x64e050, to the -1 terminator (D4:L432252). |
| `AI_MAP_SPAWN_RESORT_PLACEHOLDER` (replaced 2026-12-14) | scene `aiMapPatch.ts` (removed) | was a placeholder | mp10's and mp73's sort of the spawn list after their flag write. Replaced: the comparator's instruction words read and the sort transcribed (`aiSpawnKeyLess`, `aiMapSortSpawns`, §12.8); what is left unknown is the sort counter's state at a load, `AI_MAP_SORT_COUNTER_PLACEHOLDER`. |
| `AI_MAP_SORT_COUNTER_READING` (was AI_MAP_SORT_COUNTER_PLACEHOLDER, settled 2026-12-22 by the capture in §12.8) | scene `aiMapPatch.ts` | reading, pending review | -4: the first load after a boot, used for every load; the original's counter runs on between games (the difference, §12.8). What the row said until then: the sort counter (r0004 0x64e120) a load starts from. -4 is its power-on value in the image (read through `tools/elfImage.ts`); `FUN_00535580` steps it twice a partition, 4 wrapping to -4 (D4:L438956-438968), and nothing else in the export touches it, so a later MP10 or MP73 load in the same boot starts elsewhere, on each console. The order of equal-key records hangs on it (4 orders on MP10, 6 on MP73). **Two readings, both recorded, neither applied** (parity clause 7; the main controller's decision of 2026-12-14): (a) a load sorts from -4, a fresh boot's first MP10 or MP73 load; (b) a load sorts from wherever that console's earlier MP10/MP73 loads in the boot left the counter. mp10 and mp73 stay held (`AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER`). **Settled by** the capture the main controller queued on the rig: the word at r0004 0x64e120 before and after each of the first three map loads from a fresh boot, and after a second match on one map, with MP10's and MP73's slot order read after each, compared entry for entry with `aiMapSortSpawns` from the counter read. |
| `AI_MAP_MP52_ADDED_RECORD_PLACEHOLDER` (was AI_MAP_MP52_NAMED_CELLS_PLACEHOLDER, retired 2026-12-13: the named cells are applied) | scene `aiMapPatch.ts` | placeholder | The high half (bytes +0x16, +0x17) of a named record the setter ADDS: built on the stack by `FUN_00534350` (D4:L437483: byte +0x14 8, +0x15 0) with the loc (`FUN_005324e0`, D4:L436276) and appended (`FUN_00534320`, D4:L437473); those two bytes are never written. The port takes 0. Settled by a dump of MP52's sub-map 0 named records after load. |
| `AI_MAP_UNSTORED_NAMED_CELL_PLACEHOLDER` | scene `aiMapPatch.ts` | placeholder | The setter on a cell the grid does not store: the original keeps the record and writes bit 6 through a null cell pointer (D4:L437454); the port keeps the record and writes no word. Not reached by mp52 (its five cells are stored: the MP52 dev-disc case). Settled only if a branch ever names an unstored cell. |
| `AI_MAP_REBUILD_PLACEHOLDER` | scene `aiMapPatch.ts` | placeholder | What is left unread of mp52's passes (all read 2026-12-14, §12.11): the planner reset `FUN_00510740` (D4:L419051-419072; a request held in state 2 released and restarted) -- nothing in the port, whose planners hold no request at load; whether r0004 can hold one at mission open is not read. The per-kind name tables (`FUN_0052e940`, sorted by name) the port derives at use (on MP52 its kind-1 list equals the sorted table); the forced graph rebuild is `AI_MAP_GRAPH_REBUILT_BY`'s exception. Settled by reading who fills the planner's queue (0x669b00) before `CMission::Open`. |
| `AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER` | scene `aiMapPatch.ts` | placeholder | The branches the load does not run: mp52, mp71 (mp10 and mp73 applied 2026-12-22, §12.8) -- every branch but mp81 (the main controller's scope ruling R2375 above), mp82 (applied on the AI-map lane's head since its overlay and bit-21 pass were transcribed, §12.7) and mp11 (applied on the main controller's word, §12.9); their transcriptions kept, unit-tested and held on the disc. mp52: its rebuild passes and an added record's half unread; mp71: a hostage map whose routing must be re-read and captured against r0004's ground first (mp71 red on seven hostage tests when applied at 8f26c39a1c). Settled per map (LATER 2527): those transcriptions, re-measures and captures, and the main controller's word to apply each. |
| `AI_MAP_MP82_OVERLAY_PLACEHOLDER` (retired 2026-12-14) | scene `aiMapPatch.ts` (removed) | was a placeholder | mp82's `FUN_00515750` (D4:L421452-421491) on sub-maps 1 and 3. Retired: the two blocks decoded from the r0004 image (`MP82_CELL_DATA_BLOCKS_READING`) and +0xd0 read as the cells' array (the first layer at +0xa8, its array pointer at +0x28), the overlay transcribed and applied (`aiMapApplyCellDataPatch`, §12.7). |
| `AI_MAP_DIRTY_BIT_PLACEHOLDER` | scene `aiMapPatch.ts` | placeholder | The sub-map's +0x58 bit 1, set by the height setter (D4:L422881), the cell-name setter (via `FUN_00518470`, D4:L422889) and, on sub-map 0, mp82's bit-21 pass (`FUN_00518470`, D4:L433793): no port field; its reader not read. Settled by `FUN_00518470`'s callers. |
| `MP82_CELL_DATA_BLOCKS_READING` | scene `aiMapPatchImage.ts` (generated by `tools/aiMapPatchImageGen.ts`) | reading, pending review | mp82's two blocks at r0004 0x659ad0 (sub-map 1: 309 rows, 72 cells) and 0x65aba0 (sub-map 3: 18 rows, 106 cells), decoded from the served r0004 image through `tools/elfImage.ts` by the AI-map lane; the committed table is the generator's output byte for byte where the image is present (`tools/test/aiMapPatchImage.test.ts`). The Shadow machine reports MP82's runtime sub-maps 1 and 3 equal to these blocks byte for byte (§12.5). §12.7. |
| `AI_CELL_CONSTRUCTED_WORD_READING` | scene `aiMapPatch.ts` | reading, pending review | 0x80000001, a cell as `FUN_00515580` (D4:L421415-421440) builds one when the overlay makes the array anew: soil 1, bit 31, the rest cleared but bit 21, which it does not write (0 taken). Never left in a set on the disc: MP82's sub-map 3 block covers all 106 cells of its new array, and the bit-21 pass clears bit 21 on every stored cell after. |
| `AI_MARKER_NUDGE_SCALE_READING` | scene `aiMapPatch.ts` | reading, pending review | 0.75 (the image's word 0x3f400000 at 0x65b090, `DAT_0065b090`; no write to it in the export): how far `FUN_00517190` moves a centre under a marker (D4:L422369). Applied to no cell on MP82: its walk meets a cell under a marker on 18 of its 133,978 visits (nine cells), and every one's marker has offset code 8, which the code tests for and does not move (D4:L422366; §12.7). |
| `AI_MARKER_DIAGONAL_READING` | scene `aiMapPatch.ts` | reading, pending review | 0x3f3504f3 (the single nearest the square root of a half), written to 0x659638 at start-up by `FUN_00667fb0` (D4:L606128, the write D4:L606134); the image holds 0 there. The diagonal of `FUN_005193f0`'s codes 1, 3, 5, 7 (D4:L423529-423588). |
| `AI_MAP_OVERLAY_COUNT_PLACEHOLDER` | scene `aiMapPatch.ts` | placeholder | When the overlay makes the cell array anew it sets the in-memory +0x6c (sparse: the new count is not cellsX x cellsZ, D4:L421481) and leaves +0x70, the cell count, at the file's (MP82 sub-map 3: 45 against an array of 106). The port keeps neither word (its count is the array's length) and none of its readers walks a sub-map by a count; the original's readers of the two after load are not read. Settled by reading them. |
| `AI_MAP_OVERLAP_STALE_LOC_PLACEHOLDER` | scene `aiMapPatch.ts` | placeholder | A cell the bit-21 pass walks whose centre falls off the later sub-map's box: `FUN_00517190` writes no loc and `FUN_0052e0d0` tests its own unset local all the same (D4:L433809-433810: whatever the stack held). The port marks nothing. Not reached on MP82 (0 of 133,978 walked cells; the dev-disc test counts it), the one map whose load runs the pass. Settled only if a branch ever walks such a cell. |
| `AI_MAP_OVERLAP_NO_MARKER_PLACEHOLDER` | scene `aiMapPatch.ts` | placeholder | A walked cell under a marker (bit 7) where the sub-map holds no marker: `FUN_00517190` reads the offset code through `FUN_00533e80`'s null (D4:L422364-422365). The port moves nothing. Not reached on MP82: each of the nine walked cells under a marker holds its marker record (one each, offset code 8; §12.7, each asserted by the dev-disc test, apart from the nudge count). Settled only if a branch ever walks such a cell. |
| `AI_MAP_STORED_GRAPH_PLACEHOLDER` | scene `aiMapPatch.ts` (the planner: match `hostagePath.ts`) | placeholder | The planner's link graph where the file stores one: r0004 LOADS each map's stored graph from the trailer (D4:L433896-433897; force-0 builds only where none, D4:L433355), the port's planner BUILDS its own on every map (older than this patch). Decoded against the port's build on the file's cells: MP11 26 nodes / 59 records, all pairs present, 26 of 59 weights equal; MP82 12 / 24, all present, 6 of 24 equal; MP52 36 / 125, 11 pairs missing, 20 of 125 equal; MP81 none stored. A placeholder, not a reading: the rule is read, the port's graph is a stand-in that disagrees. Settled by the stored graph read through the repository's reader and taken by the planner on every map (LATER HOSTAGE-LINK-GRAPH-STORED, §12.11); the main controller's ruling (c) for the MP82 + MP11 landing. |

**Owed.** A review that re-reads every line above at the source; the rectangle tables re-read from the r0004 image
through the repository's ELF reader (mp82's blocks, floors and nudge length are, §12.7); a one-state runtime dump of
MP10, MP11, MP52, MP71 and MP73 after load against the file plus these rules, before any of those branches is relied on
(MP82's is ATLAS's v4 record, §12.7).

### 12.7 mp82's overlay and closing pass, transcribed and applied (the AI-map lane, 2026-12-14; reading, pending review)

**The answer.** mp82's branch is applied at load: sub-maps 1 and 3 are overlaid with two blocks from the r0004 image
(`FUN_00515750`), sub-map 0's soil is edited as §12.2 says, and cell bit 21 is cleared everywhere and set again over
sub-map 0 where a later sub-map stores the ground under a cell's centre (`FUN_0052d950`). On MP82's own file the port's
patched set carries bit 21 on **2,410** cells of sub-map 0, **61** gained against the file's 2,349 and none lost --
the counts ATLAS read off the original running (AI-MAP-PATCH-r0004 v4, ATLAS, private; sha256 5c089ae9...2a56; its
reading, pending review, relayed by the main controller; the lane did not re-run it).

**The in-memory sub-map** (what the two functions address), from its reader `FUN_0051a750` (D4:L424313: the header's
0xa4 bytes read in at +0, so every header field sits 4 bytes below its file offset) and the row lookup `FUN_00512140`
(D4:L419939): +0x18 / +0x1c the cell counts x and z, +0x28 / +0x2c the scale (file +0x2C, §3: `AiSubMap.scale`, now
read), +0x6c whether the grid is sparse, +0x70 the cell count, +0xa8 the first layer, whose +0x28 -- the sub-map's
+0xd0 -- is the cell array (`FUN_0053f340(sub + 0xa8, count)` fills it from the file's 8-byte cells; `FUN_00517840(sub,
0)` returns it), +0x154 the row table (12 bytes a row, as the file's), +0xe4 the sub-map's index.

**The overlay** (`FUN_00515750`, D4:L421450-421491; `aiMapApplyCellDataPatch`): a block applies when its +4 word is 0
and its row count (+0xc) is the sub-map's; when the sub-map holds fewer cells than the block's count (+0xe), the array
is made anew at that count, each cell built by `FUN_00515580` (`AI_CELL_CONSTRUCTED_WORD_READING`), the old freed; the
block's row table (+0x10, its length the u16 at +8) is copied over the rows and its cells (their length the u16 at +0xa)
over the array's start. mp82 hands sub-map 1 the block at 0x659ad0 when the set holds two sub-maps or more and sub-map 3
the block at 0x65aba0 when it holds four or more (D4:L431943-431977). **The blocks, as read** (`MP82_CELL_DATA_BLOCKS_READING`;
each block's +0 word is its whole length, every cell's second word 0xffffffff, each row's third word 0x100 on sub-map
1's, 0 on sub-map 3's -- the port reads that word from no file, §4): sub-map 1's 309 rows equal the file's; its 72
words all differ from the file's (soil 9 on 22, soil 1 on 50, against the file's 39 and 33). Sub-map 3's 18 rows differ
from the file's on 16 and hold 106 cells (soil 1 on 78, soil 9 on 28) against the file's 45 (all soil 1): its array is
made anew. The second per-cell array the file stores after the tables (`cellsB`, which no port code reads) is not
touched: 45 words on sub-map 3 still. The overlay leaves +0x70 at 45 (`AI_MAP_OVERLAY_COUNT_PLACEHOLDER`).

**The closing pass** (`FUN_0052d950`, D4:L433581-433797; `aiMapsRebuildOverlapFlags`): nothing on an empty set
(D4:L433647); on every sub-map every stored cell of its whole grid has bit 21 cleared (`FUN_0052e1c0`,
D4:L433654-433686, its body D4:L433828-433835); then for each later sub-map whose minimum corner lies in sub-map 0's
box, edges in (D4:L433709-433714): the sub-map-0 cell the corner falls in by sub-map 0's scale (D4:L433722-433723), when
inside its grid (D4:L433735); from there the later sub-map's own cell counts of sub-map 0's stored cells, walked as
`Tile` walks (D4:L433745-433782), each taking bit 21 where the later sub-map stores the cell under its centre
(`FUN_0052e0d0`, D4:L433799-433826). Last, sub-map 0's dirty bit (D4:L433793, `AI_MAP_DIRTY_BIT_PLACEHOLDER`).

**The centre and the marker nudge** (`FUN_00517190`, D4:L422317-422419; `aiMapCellAcross`): the cell's centre is
`min + size x 0.5 + index x size` in single precision (D4:L422352-422357); a cell under a marker (its word's bit 7,
`FUN_00516a60`) whose first marker at the cell by x and z (`FUN_00533e80`) has an offset code (byte +8 & 0xf,
`FUN_00516a50`) other than 8 is first moved 0.75 (`AI_MARKER_NUDGE_SCALE_READING`) along `FUN_005193f0`'s direction (0
-z, 2 +x, 4 +z, 6 -x, the odd codes between at `AI_MARKER_DIAGONAL_READING`, any other code code 0's;
D4:L422362-422370); a centre in the later sub-map's box (edges in) maps to `trunc(scale x (centre - min))`
(D4:L422379-422393). Off the box nothing is written, and `FUN_0052e0d0` tests its own unset local
(`AI_MAP_OVERLAP_STALE_LOC_PLACEHOLDER`).

**What MP82 reaches.** The pass makes 133,978 visits to cells of sub-map 0 on MP82 (its four later sub-maps' corners all
inside sub-map 0's box: 66,744 under floor3, 66,220 under floor10, 324 under bridge, 690 under bridge2 -- visits, not
cells: a cell under two sub-maps' regions is walked once for each). None has its centre off the later sub-map's box, so
the stale local decides no cell on the disc. **Eighteen of the visits are of a cell under a marker** (the word's bit 7):
sub-map 0's nine such cells -- (54, 32), (212, 146), (90, 153), (202, 158), (134, 164), (87, 170), (229, 265),
(77, 301), (93, 304), every cell of the sub-map that carries the bit -- each walked twice, under floor3 and under
floor10, none under the two bridges. Each of the nine holds exactly one marker record (sub-map 0's nine markers; the
four later sub-maps hold none), and every one's offset code (the +8 word's low 4 bits: the word is 0x80808088 on eight
and 0x00000008 on the one at (87, 170)) is **8**, the one code `FUN_00517190` tests for and does not move
(D4:L422366). So the pass nudges no centre on MP82 **because every marker's code is 8**, not because no walked cell is
under a marker, and `AI_MAP_OVERLAP_NO_MARKER_PLACEHOLDER` (the bit with no record) is not reached either. (This
paragraph first said "none is under a marker": wrong, found by the outside review C72's independent read -- 18
encounters over nine cells in the 133,978 visits, each first marker code 8 -- and corrected 2026-12-14 from the
second seat's own count, lane-aimap-2: the disc's `MP82.ZDB` through `parseZdb`, `zdbMember`, `parseAiMaps`, the walk
written a second time from the rule above in `packages/scene/test/aiMapPatchDisc.test.ts`'s `overlapWalk`, not through
`aiMapsRebuildOverlapFlags`; the same 133,978 / 18 / nine on the file and on the loaded set. A reading from the disc's
data, pending review.) mp82's two flag-4 tables find no
soil-1 cell on MP82's file (147 and 46 stored cells, soils 0, 9, 10 and 11), so they change no word there -- as ATLAS's
record has it ("sub-map 0's soil exact under the flag-4 condition"); the (105, 75) region turns 55 soil-11 cells to 0.

**The evidence, its kinds apart.** (1) Source reading (the transcription; pending review). (2) The image read: the two
blocks, the four floors, the nudge's length, through `tools/elfImage.ts` from the served r0004 image whose sha256 is the
export's input (`tools/test/aiMapPatchImage.test.ts`, skipped without the image). (3) Dev-disc test
(`packages/scene/test/aiMapPatchDisc.test.ts`): on MP82's file through the port's code, 2,410 / 61 / 0 lost, sub-maps 1
and 3 equal to the blocks, nothing off-box or nudged; the nine cells under a marker, each one's marker record present
and its code 8, asserted by themselves (a count of 0 nudges cannot tell a code of 8 from a marker the lookup missed:
the port reads a missing one as no nudge too), and the pass's own lookup held by a port-side counterfactual -- the nine
codes rewritten to 2 on a copy, not the disc's data, nudge all 18 visits. (4) The original running: only through
ATLAS's v4 counts (2,410,
61), relayed, not seen by the lane. **What would prove it** (a capture, for the Shadow rig): a one-state read of MP82
GUIDANCE's AI maps after load on r0004 (sub-maps 0, 1 and 3: rows and cell words) compared cell for cell with the port's
`readAiMaps(MP82)`; and, for behaviour, an escortee walked on MP82 across a stacked cell (where bit 21 makes the locator
choose between sub-maps 0 and 1) beside the port's located cell.

### 12.8 mp10's and mp73's sort of the spawn list (the AI-map lane, 2026-12-14; reading, pending review; mp10 and mp73 applied 2026-12-22)

**2026-12-22: mp10 and mp73 are applied, against the original running.** This replaces what the rest of the section says of them being
held and of the counter being unknown; that text stays as the record of 2026-12-14.
- **The capture** (r0004 under PCSX2, one console, one cold boot, read only; the Shadow machine's J2 C7; private on the
  rig): the counter and the whole list were read after three loads, each list twice and the same both times.

  | load | counter before -> after | loc digest of the 96 records |
  |---|---|---|
  | MP73, first match | -4 -> -1 | cccbf5ab674cd336 |
  | MP73, second match | -1 -> 2 | d067da899e60b749 |
  | MP10 | 2 -> -2 | 746e021615fc567d |

  `aiMapSortSpawns` from the same counters gives the same lists, 96 of 96 records each. Dev-disc tests hold every
  record's loc, flags and third word by one digest a load, all three loads (`packages/scene/test/aiMapPatchDisc.test.ts`);
  the list the port's load leaves on MP73 is the capture's first match, whole.
- **The counter a load starts from**: -4, the first load after a boot (`AI_MAP_SORT_COUNTER_READING`), on every load. **The
  difference from the original**: its counter runs on from game to game until the console is turned off, so a console that
  has played MP10 or MP73 before can hold another of MP10's 4 orders or MP73's 6. Records of one side and kind change places among
  themselves; none is added, lost or given to the other side. A fixed start makes the page, the room and a replay
  agree with nothing recorded, which answers condition 3 below. The main controller's decision of 2026-12-22.
- **Known departure: a later match in one boot** (the main controller's ruling, 2026-12-22: each of our matches gets the list of the
  first match after a boot). A round's player takes the place at their client number (the lowest free from 0 at the join). No SEAL place
  differs between the orders, and of the Terrorists' only number 0's and some of 20 to 23. A spectator and a queued member hold a
  number too, so a player has one of 20 to 23 only in a game with more than 20 people in it. How far number 0 starts from where our rooms put that player, the same
  map played again and again in one boot (cells' centres, flat):

  | map | second match | third match | the other numbers that differ, second; third |
  |---|---|---|---|
  | MP73 | 747 units (counter -1; the captured list) | 763 units (counter 2; computed with `aiMapSortSpawns`, not captured) | 21; 21 and 23 |
  | MP10 | 67 units (counter -1; computed) | 1,082 units (counter 4; computed) | 21 and 23; 20 and 21 |

  The captured MP10 list, from counter 2 after two MP73 matches, puts number 0 67 units from ours (21 and 23 differ too). No other map is sorted.
- **What moves on MP10**: the record at (164, 67) leaves side 0's round-start list for its respawn list, so side 0 has 24 and
  24 where the file has 25 and 23 (side 1 keeps 24 and 24), and round-start places within a side change order. No cell of any sub-map
  changes, so walking, bots' routes and hostages' routes read the same ground.
- **What moves on MP73**: the record at (105, 115) leaves side 0's respawn list for side 1's, so each side has 24 and 24 where
  the file has 24 and 25 on side 0, 24 and 23 on side 1. The sort then changes the order within a side: side 0's round-start list swaps its first
  and last records ((232, 205) and (212, 227)); side 1's takes its record at (88, 158) first and moves most others
  by one place. Both round-start lists keep the same 24 places. No cell changes. MP73 is a classic BREACH map: a round's
  player takes the place at their client number, and the respawn lists are not read there.

**The answer.** After its one-record flag write, each branch sorts the whole spawn list (`FUN_00533060`,
D4:L436722-436726: `FUN_00535580` over the list's 12-byte records with the comparator at 0x5346f0). The port transcribes
the sort (`aiSpawnKeyLess`, `aiMapSortSpawns`, scene `aiMapPatch.ts`), and the two held branches now run it, but the
load still does not run them: the order of records with equal keys hangs on a counter whose state at a load the port
cannot know (`AI_MAP_SORT_COUNTER_PLACEHOLDER`).

**The comparator** (0x5346f0, eight instruction words to 0x53470c, read from the served r0004 image through
`tools/elfImage.ts`; the export gives it no function): each record's u16 at +4 (the flags' low half), shifted down by 4,
compared signed; "less" when the first's is below the second's. The low 4 bits (the facing and bit 3) and the high half
do not count. The key is the list's own grouping: 0 side-0 slots, 1 side-0 twins, 2 side-1 slots, 3 side-1 twins. On
the disc the file's lists are already in key order on both maps (96 records each: MP10 25 / 23 / 24 / 24, MP73
24 / 25 / 24 / 23), so the sort's whole effect is the order WITHIN a key group, plus the one record each branch re-keys.

**The sort** (`FUN_00535580`, D4:L438918-439100): under 2 records nothing; under 21 a selection sort (`FUN_005371c0`,
D4:L439671-439715); else two pivot samples at a quarter and three quarters of the range, each moved by the counter at
r0004 0x64e120 (its value, -4..4, read and then stepped, 4 wrapping to -4; D4:L438956-438968), ordered with the last
record (`FUN_00536bd0`, D4:L439563-439638) so the middle one is the pivot at the end; the partition, a special case when
no record is below the pivot (D4:L439025-439087), and recursion on the smaller side (D4:L439088-439094). **The swap**: the
export prints its 12-byte exchange as if the record moved into the left place took its z bits from the record it
displaced; the instruction words of all ten swap sites (five in `FUN_00535580`, four in `FUN_00536bd0`, one in
`FUN_005371c0`) build the temporary wholly from one record -- its map and x bits, then its z from its own +2 half, then
+4 and +8 -- before anything overwrites it (e.g. 0x537304-0x53733c, then the stores from 0x53737c): a true swap, the
export's order of statements its own. The port exchanges the records whole.

**The counter.** The word at 0x64e120 is -4 in the image (power-on); `FUN_00535580` alone reads and writes it in the
export, and `FUN_00533060` (its only caller beside itself) is reached only from mp10's and mp73's branches. So the first
MP10 or MP73 load after a boot sorts from -4, and each later one in the same boot from wherever the last left it -- on
each console its own. Over the counter's nine values the port's sort gives **4 orders on MP10 and 6 on MP73**; from -4,
MP10's key-0 entry 7 moves from the cell at (1611, 640) to (1261, 690). Both are the figures ATLAS's emulation of the
original's instructions over the disc's records gives (lead L174, `docs/atlas/LEADS.md`; [emu], not the game running) --
an independent cross-check of the transcription, held by `packages/scene/test/aiMapPatchDisc.test.ts`.

**Why held, and what settles it.** Which counter state a player meets is a choice the evidence does not make: a fresh
boot's first load (-4, `AI_MAP_SORT_COUNTER_PLACEHOLDER`), or a boot's history (which each console of a match has its
own of); and applying either moves MP10's and MP73's slots on the page and in the room (the slot goldens are not
re-measured). The main controller's decision (2026-12-14, parity clause 7): both readings recorded, nothing applied, the
capture decides. The capture he queued on the rig: the counter at 0x64e120 before and after each of the first three
map loads from a fresh boot and after a second match on one map, with MP10's and MP73's slot order read after each (the
list's count at the AI set's +0x34, 0x669b64, and its pointer at +0x38, 0x669b68 -- as the mp73 branch walks it,
D4:L431924-431938, and as the live set reads: count 0x60), compared entry for entry with `aiMapSortSpawns` from the
counter read.

**A partial capture of the original** (r0004, PC 1, both consoles, one session from a saved login state; seat-shadow's
SPAWN-SORT-PC1, relayed by the main controller 2026-12-14; a reading from a capture, partial). The counter carries across
loads within a boot, never reset: load 1 MP11 (an unpatched map, also a 96-entry list) leaves it at -4 on both consoles;
load 2 MP10 at -1; the lobby between loads at -1; load 3 MP73 at 2 -- each MP10 or MP73 load adds 3 in its cycle of nine,
an unpatched map leaves it. **The transcription gives exactly that**: from -4 the MP10 sort ends at -1, from -1 the MP73
sort ends at 2 (six partitions each: twelve steps, three in the cycle), and both lists come out as four key groups of 24,
as captured (MP10's record at (164, 67) moves from key 0 to key 1, MP73's at (105, 115) from key 1 to key 3). The two
consoles' lists were byte-identical. Owed: the entry-for-entry compare of the captured lists (private on the rig) with
`aiMapSortSpawns` -- the transcription's loc-word sequences after the sort hash (sha256 of the comma-joined 8-digit hex
loc words, first 16 digits) c9bb64f6249bde14 for MP10 from -4 and d067da899e60b749 for MP73 from -1; a second match on
one map; a true cold boot (the saved state's own counter).

**Before the sort is applied** (the main controller's ruling, 2026-12-14: MP10 and MP73 held; the proposal "one counter
per game session" the leading candidate). Four conditions must hold: (1) the two captures still owed -- a second match on
one map in the same boot, and a true cold boot (the counter's value before the first load); (2) the entry-for-entry
compare of the rig's two dumped lists with `aiMapSortSpawns` (MP10 from -4, MP73 from -1; the digests above, which the
rig computes the same way over its dumps); (3) a replay reproduces the order: the room's counter value at each map load
would be recorded with that load in the replay's record (beside the map's name), so a replay re-sorts from the recorded
value rather than from its own history; (4) the slot goldens that move with the new order re-measured by their owner.

**Per boot, or per game?** A reading, plainly: the original's counter is per CONSOLE BOOT. Nothing in the export resets
it between games (only the sort reads or writes it, and the image's -4 is its power-on value), so a console that plays
two games in one boot carries it from one into the other. "One counter per game session" is therefore NOT the original's
rule; it is the port's nearest stand-in for the original's host as the port has one -- a room created for a game and
gone after it -- under which every load of a session sorts as a console that booted for that session and loaded the same
rotation would. Where the original's consoles in one session started from different histories, their lists would differ
(not captured); the port's room, the one authority on spawns, cannot hold more than one list.

### 12.9 mp11 applied (the AI-map lane, 2026-12-14, on the main controller's word; reading, pending review)

**The answer.** mp11's branch (§12.2: nine `Tile` rectangles, four to soil 0 and five to soil 1, flag 5; then sub-map 0's
cells (64, 47) and (65, 46) to the height -16.0) is applied at load on the main controller's word of 2026-12-14. It has
no sort, no counter and no closing pass (no `FUN_0052d950` in its branch, D4:L431720-431772), so the load's result does
not hang on a console's history; everything it does is transcribed (`MP11_SOIL_RECTS_READING` -- moved into the one
image module `aiMapPatchImage.ts` and re-read from the image through `tools/elfImage.ts`, equal to the Shadow
machine's decode (the review's F4 rule; mp11 is held if it is absent) --, `aiMapTile`,
`aiMapSetCellHeight` with `AI_HEIGHT_SCALE_READING`, the word 0x3a800004), nothing in it is a placeholder but the
setter's dirty bit (`AI_MAP_DIRTY_BIT_PLACEHOLDER`, no reader in the port).

**Against the original's counts** (dev-disc, `packages/scene/test/aiMapPatchDisc.test.ts`): on MP11's file the port's
load changes 194 cells, all on sub-map 0: 155 between soils 0 and 1 (108 opened, 47 closed), 37 from soil 11 to 0, and
the two heights from 0 to 120, no other bit. ATLAS's record of r0004 running on MP11 (AI-OTHERS-r0004, in
AI-MAP-PATCH-r0004 v4, ATLAS, private; relayed in §12.5, not re-run by the lane) reports the cells of sub-map 0 that
differ from the file as soil 155 + 37 and heights 2, 120 on both, the rest only 0x20 occupancy marks: the port's counts
are those parts. The record's headline says 195 cells while its parts sum to 194; the one-cell difference is asked of
the Shadow machine through the main controller (it may be a cell carrying both a rule change and a 0x20 mark).

**What the hostage tests see.** The authored routes (each of the three escortees to Safety) are the same route at the
same cost on both grounds: they never reach the patched cells (sub-map 0, x 56-73, z 39-61), so the hostage tests --
written on r0001's ground -- passed with the patch applied (the lane's probe: match `hostageGatesIntactMp11` 8,
`hostagePath` 42, `hostageTraversal`; central `hostageMapCoverage`, `escort`, `hostageFollow`, `hostagePathSlice`,
`hostageVehicleAudit`, `escortChopper`, `escortTimerBar` 157, all green, with the disc as fixtures) and cannot show it.
`packages/match/test/mp11AiMapPatchRoute.devdisc.test.ts` holds the authored routes by OUTCOME first (the outside review
C72's finding: it compared waypoint strings only, so two absent routes compared equal and an empty zone list compared
nothing): the one extraction zone (`Safety`, kind 1, sub-map 0) and the three escortees' starts (sub-map 2) found on
both grounds; a route found on each ground for each of the three, from the start's cell to the zone's centre cell
(100, 156) across sub-maps 2, 1 and 0; then the same points and the same COST on both (6,000, 5,925 and 6,000 in the
port's costs at that head: no difference found), no leg on sub-map 0 through one of the 194 patched cells, and three
comparisons counted. It also holds a route that does cross them: from sub-map 0's (70, 30)
to (64, 42) the planner on the file's ground runs through cells the patch closes ((63, 45)-(63, 50) among them), on
r0004's ground it rounds them through cells the patch opens (x 66-73, z 39-58), dearer (1,732 to 1,882 in the port's
costs) -- the port's planner, computed, not the original's route.

**What would prove it** (a capture, for the rig): on MP11 DEATH TRAP under r0004, a one-state read of sub-map 0's cells
after load over x 56-79, z 39-63 (the nine rectangles) and the cells (64, 47) and (65, 46) -- ATLAS's record already
holds it, as relayed -- and, for behaviour, a hostage led from near sub-map 0's (70, 30) (world about (x 700, z 300) from
the sub-map's corner) toward (64, 42), its path recorded beside the port's.

### 12.10 mp82's escort ground, and the image's tables in one module (the review of 22626ad6f1, F1 and F4)

**What the escort map's bodies and routes see** (the review's F1; `packages/match/test/mp82AiMapPatchBridge.devdisc.test.ts`,
the port's planner and locator on the file's ground and on r0004's, computed, not captured). MP82 GUIDANCE is an escort map.
(1) For its authored escort routes, each of the three VIPs to the staging zone (`ESCORT_ZONES_READING`), the port's
planner finds no route on either ground (its register refuses when an end cell is not traversable or no link route is
found: a gap of the port's planner, "Guidance terrain unresolved", not a fact about the map): the patch leaves them as they were, and they are why the VIP traversal audit
(`hostageTraversal.test.ts`) is opt-in, not the patch's doing. (2) Between cells walkable on both grounds, no route on
sub-map 1 (33 cells) or sub-map 3 (45) changes its cost; only equal-cost waypoints differ. (3) What changes is the
bridge, sub-map 3: 33 cells walkable only on r0004's grid; standing on 32 of them a body locates on the bridge on
r0004's ground and under it (sub-map 0) on the file's; a route from the bridge's link cell (14, 2) to its new cell
(11, 2) exists only on r0004's. Withholding the patch turns that test's two bridge cases red (a mutation run). The
dev-disc escort and hostage suites (central `escort`, `hostageMapCoverage` with the disc as fixtures) passed on the
patched ground (96 of 96 at 22626ad6f1); match `botLaddersDisc`'s MP82 case needs a navigation fixture this host does
not hold (skipped). The ground is measured (ATLAS's record); the routes and locations are not captured: a capture of a
body walked onto the bridge on r0004 (sub-map 3's new cells, world about x 1316-1336, z 2255) with its located cell
read would prove (3).

**The image's tables in one module** (the review's F4). Every table the patch decodes from the r0004 executable's image
for an applied map lives in one generated module, `packages/scene/src/aiMapPatchImage.ts` (`tools/aiMapPatchImageGen.ts`,
byte for byte from the served image): mp82's two blocks and two rectangle tables and mp11's nine records, the rectangles re-read from the
image through `tools/elfImage.ts` and equal to the Shadow machine's decode. Whether the repository may hold them is the
owner's question (RS.R8 speaks of the disc; the nearest precedent, OT.R146's talk-cue table, needed his named
exception); the main controller's default until he answers: they stay in the private repository and must be excludable
from the public export. The export would replace that one file with the same names bound to empty tables; the load then
holds every branch whose tables are absent exactly as an unapplied one (`aiMapImageReady`: no throw, nothing partly
applied). MP81's sixteen shade rectangles stayed inline in `aiMapPatch.ts` until LATER 2575 moved them into the module
(below).

**The withholding, whole** (AI-MAP-IMAGE-WITHHELD; H537's default (b), since ANSWERED (a) by the owner: see this section's last item; lane-aimap-2 on the main controller's word,
2026-12-14, in two rounds; product track, and a guarded class: the public export). What the patch decodes from the
image -- 43 rectangle records (mp11's nine, mp82's eighteen, mp81's sixteen) and mp82's two blocks (178 cell words and
their rows) -- has never been public: the public repository's last release is v0.4.41, which holds no AI-map patch file
and no §12.3 (the release seat's read of that repository, relayed by the main controller; not seen by the lane). Every
copy leaves the export, each by the mechanism the exporter has for it (`workflow/tools/public_export.py`):
- *The module* by the export's OVERLAY: `workflow/public-overlay/socomlegacy/packages/scene/src/aiMapPatchImage.ts` binds
  the module's five names, at their declared types, to empty tables (MP11's as its two empty groups: a bare `[]` there
  throws at the first load of any map). No `exclude` line, and there cannot be one: `aiMapPatch.ts` imports the module
  statically and is published, so the exporter's import check refuses the whole export as broken (`export`: `broken` is
  computed before the overlay is copied over the kept tree). "An exclude entry and a stub" (LATER 2577's words) does not
  survive that rule; the talk-cue table can be excluded only because nothing imports it.
- *mp81's records* by moving them INTO the module (LATER 2575): they stood inline in `aiMapPatch.ts`, as the Shadow
  machine decoded them; the generator now re-reads the image's table at 0x64e050 (sixteen records to the -1 terminator,
  D4:L432252), `aiMapImageReady('mp81')` asks for them, and without them the load holds mp81 whole -- no soil 10
  either, nothing partly applied. No behaviour changes on the private tree: the digest of the sixteen records and the
  digests of MP81's, MP82's and MP11's loaded sets on the dev disc, pinned before the move, hold after it.
- *The tests' copies* by reading the module's tables instead: scene `test/aiMapPatch.test.ts` and
  `test/aiMapPatchDisc.test.ts` write no record; each table is pinned by its sha256 (`IMAGE_TABLE_DIGESTS`) and each
  applied map's loaded set by one digest (`LOADED_SET_DIGESTS`) -- a digest holds every number and spells none. The
  tools test's sample record is made up. No test was excluded.
- *This note's list* (§12.3) by the manifest's `ai-map-image-tables` scrub rule, which puts a sentence in its place,
  with a forbid rule of the same name behind it (the list's own opening, no numbers): if the scrub ever stops
  matching, the export is refused.

`workflow/tests/test_public_export_ai_map_image.py` holds it: the private module whole (43 records); the overlay's
names and types the module's and every table empty; an exclude line refused; the exporter's output on the two real
files the empty module; the scrub and its forbid rule on this note; and -- the proof -- the tip's whole exported set,
read in the exporter's own check mode with nothing written (6,343 files, 102 MB of text at the lane's head), scanned
for every record as numbers in any spelling (its five shorts, its four corners, two ranges; decimal or hex; across
punctuation, line breaks or a joining word) and for the blocks' cell words: none anywhere. The numbers it looks for are
read from the private module when it runs. The tests that need a table skip on `aiMapImageReady`, each name saying so:
with the overlay's module copied over the private one by hand (an emulation, not an export), the eight AI-map test
files give 76 passed and 30 skipped with the disc, the fixtures and the image present, and 52 passed and 54 skipped
with no game data, none failed; the private tree runs all 106, none skipped. What stays public is what the port
transcribes from the original's CODE, as everywhere else in it: the branches, the cells and words written in the code
(the list after §12.3's), the tables' addresses and counts, and what the patch does in prose (§12.9's ranges).

**What the public edition does, and what a player on it meets** (AI-MAP-IMAGE-WITHHELD, an adaptation of the public
edition: it has no original -- the original always holds its own tables -- and it changes nothing in the private tree).
The evidence kinds: source inspection of the page's readers of the AI maps (a search of viewer `src`), and the port's
own readers and locator computed on both grounds over the disc's MP82, MP11 and MP81 (the lane's scratch probes,
2026-12-14, not committed tests; the locator sampled with the feet at each stored cell's centre and that cell's own
height). Nothing here is a capture or a browser run.
- *The load.* On the empty tables `readAiMaps` gives MP82's, MP11's and MP81's sets as the file stores them, with no
  second ground for the link graph: the public edition runs the three maps as its last release (v0.4.41) does, which
  has no load patch at all.
- *Offline.* The page's single-player match runs the room inside the page on the page's own AI maps (viewer
  `net/loopback.ts`), so on a public build MP82's escortees and MP11's hostages plan and locate on the file's ground.
  By traversable cells: MP82's bridge (sub-map 3) has 33 fewer and sub-map 1 17 fewer, sub-map 0 55 more; on MP11 the
  108 cells the patch opens stay closed and the 84 it closes stay open; on MP81 sub-map 0 keeps 7,983 cells open that
  the patch closes (soil 10). MP11's authored routes are the same route at the same cost on both grounds (§12.9); a
  route across the patched rectangle is not.
- *Online, against a room built from the private tree.* The room alone moves bots, hostages and escortees, on the
  patched ground, and the page draws them where the room says. The page's mover names no AI map, so the player's own
  movement and its prediction are the same. Named points, markers, links, zones, polylines and the spawn list are equal
  on both grounds on the three maps, and so are the zones' centres (MP82's `Safety` and `Safety2`, MP11's `Safety`;
  MP81 has no zone): the tactical map, the spawn slots, StartBomb and the HUD's zone and extraction marks do not
  differ. What the page works out from its own cells, and can differ:
  1. *The cell located under a body* (`locateAiCell`), which the hostage-order offer takes (`orderCellOf`, viewer
     `net/hostageOrder.ts`; the room checks with its own). On MP82, 61 of the patched set's 74,856 stored cells locate
     differently on the file's ground: 60 on the bridge, sub-map 3 (32 of them its new walkable cells, where a body
     locates on the bridge for the room and under it, on sub-map 0, for the page: match
     `mp82AiMapPatchBridge.devdisc.test.ts`) and 1 on sub-map 0. On MP11, 1 of 41,732 (sub-map 0). There the page can
     offer an order the room refuses, or not offer one it would take; the room decides. On MP81, 13,883 of 31,910
     locate differently (every sub-map: with sub-map 0 all soil 10 the patched ground sends a body to the floors above
     it) -- no order hangs on it there (MP81 has no extraction zone), but the shade does (3).
  2. *The door-kick presser's cell* (`kickPresserCell`, viewer `doors.ts`; the room keeps its own), which holds its
     last cell while the body stands on a blocked one: it can differ from the room's on the cells traversable on one
     ground only (MP82 105, MP11 192, MP81 7,983). The door markers' points take their cell's height
     (`doorMarkers.ts`), which differs on four stored cells in all (MP11's two, two of the bridge's). Whether a door
     or a marker stands on or beside such a cell on any of the three is not measured.
  3. *The body's shade* (BODY-SHADE, `Play.setShadeMap`): a body is shaded by the shade bits of its located cell. mp11
     writes no shade bit. On MP82 the file's words differ from the patched ones in the shade bits on 71 of sub-map 1's
     72 cells and on all 45 of the bridge's cells both grounds store, and the bridge's 61 new cells are not stored on
     the file's ground at all. **On MP81 the shade is what the patch is for**: 566 cells of sub-maps 1-3 take shade 1
     (339 + 137 + 90), and the located cell differs on 13,883 of 31,910 -- the original's 46 captured frames of the
     ramp hold only on the patched ground (`test/aiMapPatchDisc.test.ts`, skipped where the table is absent). Where the
     body shade is drawn, a body on MP81 in the public edition is shaded otherwise than the original's, and than a
     private-built page's. A picture only, and the largest thing a player would see of the withholding.
  The Forge's AI-map overlay draws the file's cells.
- *SETTLED* (added 2026-12-17 on the close review R1 F2, R3028): the owner ANSWERED H537 on 2026-12-16 in the main controller's seat (R2935 (2)), his answer verbatim 'Export them with the client': (a), the tables go out with the public client at the next public release. The withholding above (the overlay's empty tables) STAYS until that lift is built with its export, which is the export reviewer's; until then a public export ships the tables empty (a notes line, seat-release-2). Before the answer this line read: 'What would settle it: the owner's answer to H537 (the tables public, or not).' A browser run of a public-built page
  against a private-built room on MP82's bridge and on MP81's ramp would show 1 and 3; none was made.

### 12.11 The link graph's ground, and mp52's passes read (the AI-map lane, 2026-12-14; reading, pending review)

**The link graph is built before the patch.** r0004 builds the AI link graph (`FUN_0052d140`: a node at each end of every
link record, an edge across each link oriented by its direction nibble and the cell beyond it, and an edge between every
two link ends of one sub-map weighted by a path query over the cells, `FUN_00510390`) inside the AI-map set's read
(`FUN_0052e1f0`, D4:L433902, force 0). `CMission::Open` reads the set at D4:L160687 and only then patches it
(`FUN_005294b0`, D4:L160688). The graph is rebuilt on the patched cells by one branch alone, mp52's
(`FUN_0052d140(set, 1)`, D4:L431885). So on every applied map but mp52 the planner's graph is the FILE's while its cells
are the PATCHED ones. The port built its planner's graph (match `hostagePath.ts`, `buildGraph`) on whatever set it was
given, the patched one. Now `readAiMaps` hands a patched set with links its file set as `graphGround`
(`aiMapGraphFromFile`, `AI_MAP_GRAPH_REBUILT_BY`), and the planner builds its graph there with the same runtime (the
cells it routes over stay the patched ones). Held by `packages/match/test/aiMapPatchLinkGraph.devdisc.test.ts`.

**What it changed, the blast radius.** Measured with the port's planner, the file's graph against the patched one: MP81
has no links (no graph; unaffected). MP82: 48 directed edges, 8 weights differed -- sub-map 1's link pair (1:123:80 to
1:116:71: 11.63 on the file, 11.40 patched), sub-map 3's (3:14:2 to 3:4:15: 16.43 / 16.40), and the two sub-map-0 legs
from the bridge's link ends to (0:124:63) (220.23 / 219.01 and 224.31 / 223.09). MP11: 118 directed edges, 4 differed --
the legs from (0:111:39) and (0:168:21) to the link at (0:66:37) (45.46 / 45.46 at the last digits, 163.82 / 163.37).
These weights are what cross-sub-map hostage (and escortee) routing chooses link chains by; a route between sub-maps
could take a different chain only where two chains' costs lie within those margins (0.03-1.22 on MP82, under 0.5 on
MP11). Routes inside one sub-map do not use the graph. MP52, held: its patched graph has 22 more edges than the file's,
and there r0004's own rebuild makes the patched graph the right one -- the rule's exception, recorded though mp52 is not
applied.

**mp52's passes, read whole** (for `AI_MAP_REBUILD_PLACEHOLDER`; the main controller's order, 2026-12-14). (1) The
per-kind name tables (`FUN_0052e940`, D4:L434110-434197): for kinds 1 to 5, a table at the set's +0x48 (0xc apart) of
every sub-map's named records of that kind -- the loc's map bits the sub-map's place in the list, the name, bytes +0x14
and +0x15 -- then sorted by name (`FUN_00534030` D4:L437359 -> `FUN_00534850` D4:L438125-438517 with the routine at
0x534710: a case-insensitive compare of the first 15 characters, `FUN_001993c0` D4:L16586). That sort is another
counter-jittered quicksort with its own counter at 0x64e128 (shared with one more sort, D4:L437804), so only records of
equal names land by history. The port keeps no tables; its one reader of named points by kind is the tactical map
(viewer `tacMap.ts`: a navigation marker for each kind-1 point), in file order. On MP52 the file holds no kind-1 point;
the branch adds Charlie, Delta, Echo, Juliet and Romeo, all on sub-map 0, in that order -- the name order the table's sort
gives -- so the port's kind-1 list equals r0004's table there. (2) The planner reset (`FUN_00510740`,
D4:L419051-419072): when the path planner holds a request whose state byte (+0x80) is 2, its path released and the
request restarted (`FUN_00512560`, `FUN_00527bc0`). The port's planners hold no request at load, so in the port it does
nothing; whether r0004 can hold one at mission open is not read (who fills the queue at 0x669b00 before the open).
(3) The forced graph rebuild: above -- the port's graph on a patched mp52 would be the patched set's, as r0004's.
(4) The added record's other half (`AI_MAP_MP52_ADDED_RECORD_PLACEHOLDER`): `FUN_00534350` (D4:L437481) writes bytes +4,
+0x14 and +0x15 of a stack buffer, `FUN_005324e0` the loc, `FUN_00534320` pushes 24 bytes, and the name is copied in
after (D4:L437452-437453): bytes +0x16 and +0x17 are whatever the stack held -- not readable from the code; the kind
tables do not copy them, and no port reader reads them (the port's `kind` is byte +0x15). On MP52 all five records are
added (the file has none at those cells). What is left of `AI_MAP_REBUILD_PLACEHOLDER` is (2) alone; mp52 stays held on
the main controller's word.

**Correction, the review of 089e48ed89 (D): r0004 LOADS a stored graph where the file has one.** The set's read loads a
graph stored in the trailer (the link block, §6: a 16-byte header -- a tag, the size, a node count, an edge count -- then
4 bytes a node, the link's cell packed as sub-map bits 26-31, x bits 13-25, z bits 0-12, and 16 bytes an edge: from and to
node indices, the weight, and a link cell packed the same way or 0; `FUN_002eddf0` -> `FUN_002edba0` D4:L193799-193880,
the readers `FUN_0052e580` / `FUN_0052e400` D4:L433911-434007) into the set's +0xd8 (D4:L433896-433897), and the
force-0 call builds only when nothing was stored (D4:L433355). Re-read by the lane: matches. MP11 (26 nodes, 59 records),
MP82 (12, 24) and MP52 (36, 125) store one; MP81 stores none (no links: its graph is empty either way). Decoded against the
port's graph built on the file's cells: the node lists are the stored ones, in order, and every stored record is one of
the port's node pairs (both directions) on MP11 and MP82 -- but the WEIGHTS agree (as singles) on only 26 of MP11's 59 and
6 of MP82's 24 (e.g. MP82 0:143:77 to 0:150:86, 66.43 stored, 63.75 built), and on MP52 20 of 125, 11 stored records being
pairs the port's graph lacks. So the port's planner, which builds its graph (an r0001 `CreateGraph` transcription) and
never reads the stored one, differs from r0004's graph on EVERY map that stores one, patched or not -- a planner-wide gap,
older than this patch, reported to the main controller for a ruling. What this lane's change does is narrower and still
right: the patch no longer moves the port's graph (it is built on the file's cells, as r0004's graph -- stored or built
-- never sees the patch on maps but mp52).
