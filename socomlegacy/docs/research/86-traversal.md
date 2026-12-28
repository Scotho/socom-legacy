# 86 — Traversal: the ladder, the climb, the peek, the water

**Date:** 2026-09-28. **Scope:** the moves the walk lacked -- ladders, climbing onto and over obstacles (with the
climb icon and the jump-grab), the lean/peek, and wading -- read from the game and built into the viewer's walk
(`packages/viewer/src/traversal.ts`, `climb.ts`, `clipPath.ts`, `traversalPage.ts`, `actionIcon.ts`;
`packages/scene/src/ladder.ts`; the water in `packages/scene/src/probe.ts` / `collision.ts`).

**Sources.** "decomp NNN" is a line of `game/analysis/socom2_game.elf.decomp.c`; `FUN_`/`DAT_` are its Ghidra names.
The clips are the disc's `RUN/MOTION_P.ZAR`, the table `RUN/READERC.ZAR/motion.rdr` and `dynamics.rdr`, read with
the viewer's own readers (research 77) on 2026-09-28. reCOM (`research/recom`) names the states and the fields; it has
no ladder, climb or peek logic (declarations only). Markings: **[read]** off the decompilation, **[data]** measured on
the disc's files, **[derived]** computed from read values, **[viewer]** a choice of the viewer's, named.

## 0. The short of it

- **Everything is the polygon's `m_appflags`.** `DI_PARAMS`' three bits after `m_cameratype` (reCOM
  `zIntersect/zintersect.h:26`; surface word bits 20-22), tested as `((byte)poly[+0xA] & 0x7f) >> 4`
  [read: `FUN_002a9260` decomp 150357, `FUN_005b2620` 468399, `FUN_005b3ce0` 469133, `FUN_005b4b40` 469640,
  `FUN_005b0eb0`, `FUN_005b3890`]: **2 is a ladder, 1 and 3 climb by height, 4 is a crate (climbed only between 5 and
  32), 5 is always climbed over, 0 is never climbed.** Census of all 197,993 placed polygons of the 22 maps [data]:
  94 carry 2 (38 ladders on 14 maps, and nothing that is not a ladder), 4 is on crates, containers, pallets and low
  walls of 20 maps, 5 on MP1's and MP6's fences and boxes and three of MP81's polygons, and **1 and 3 occur on no
  multiplayer map**.
- **`dynamics.rdr`'s `low/med/high_climb_height` (13 / 21.5 / 26.5) and `min_stand_height` have no reader.** The
  loader `FUN_0059ba80` stores them at `0x44c250 +0x178..+0x188` (decomp 456970-456979) and nothing reads them; the
  climb's table is literal constants (`FUN_00580b70`, section 3.3). 13 and 21.5 are the heights the crate and medium
  clips were authored for (`refPt.y` + the root's 11.52).
- **`cam_peekl` / `cam_peekr` (side -/+70, aim (-/+30 0 0)) are dead data.** The peek camera is a literal shift of
  2.5 / 2.8 units (section 4.2).
- **The buttons** [read, `controller.rdr` Default]: **Cross is Action** (climb, the ladder's slide), **Square is Jump**,
  **the d-pad's left / right held is the peek**. The viewer's `PAD_LAYOUT` (W2.7) has Cross on jump and the lean on
  L2 / R2 -- both are the viewer's assumptions, and both differ from the game (section 7).

## 1. The clips

All from `motion.rdr` and `MOTION_P.ZAR` [data]. "Rise" and "ahead" are the skeleton root's travel from key 0 to the
last real key (the closing key is key 0 again, research 77 section 5); "seconds" is the loaded clip's `+0x10`
(section 1.1). Every climb and ladder clip carries `UseVelY` (the actor's vertical velocity is the root's) and `NoFire`.

| clip | keys | seconds | root y at key 0 | rise | ahead | `refPt` | NoInterrupt | callbacks |
|---|---|---|---|---|---|---|---|---|
| `seal_stand2ladder` | 27 | 0.9 | 11.78 | +3.52 | 6.73 | (-0.07, -11.78, -12.22) | (bare) | |
| `seal_climbladder` (loop) | 16 | 0.178 | 15.58 | +10.0 a cycle | 0 | | | `ladder_rung` at 0.01, 0.5 |
| `seal_climboffladder` | 37 | 1.4 | 17.02 | +18.91 (to 36.5 in the clip) | 8.38 | (0.265, 8.824, -5.565) | (bare) | |
| `seal_ladder2slide` | 13 | 0.5 | 20.39 | | | (0.265, 8.824, -5.565) | (bare) | |
| `seal_ladderslide` (loop) | 7 | 0.2 | 18.26 | | | same | (bare) | |
| `seal_ladderslide_land` | 37 | 1.3 | 11.44 | | -4.7 (back off) | same | 0.5 | |
| `seal_step_up` | 13 | 0.75 | 11.5 | +8.17 | 10.46 | (0, -3.48, -8) | 0.8 | |
| `seal_climbcrate` | 30 | 1.25 | 11.52 | +12.88 | 11.34 | (0, 1.48, -8.92) | 0.9 | `climb_up` at 0.1 |
| `seal_climb_medium` | 32 | 1.5 | 11.52 | +21.48 | 11.44 | (0, 9.98, -8.92) | 0.9 | `climb_up` at 0.1 |
| `seal_climb_over` | 19 | 1.0 | 10.96 | -0.96 | 16.28 | (0, -0.96, -10.28) | 0.8 | `climb_up` at 0.1 |
| `seal_stand2hang` | 25 | 1.4 | 11.52 | +6.81 | 3.49 | (0, 18.51, -5.65) | 0.85 | `jump_whoosh` at 0.5 |
| `seal_hang` (loop) | | 2.2 | 18.14 (the port's `FALLBACK`; 18.285 on the disc's clips, key 0, every key equal) | | | | | |
| `seal_hang2climbup` | 63 | 2.8 | 18.14 | +22.59 | 5.24 | | 0.9 | `pull_up` at 0.01 |
| `seal_stand2llean` / `rlean` | 23 / 18 | 0.4 | 9.9 | | | | (bare) | |
| `seal_crouch2llean` / `rlean` | 15 / 21 | 0.5 | 5.1 | | | | (bare) | |
| `seal_prone2llean` / `rlean` | 12 / 10 | 0.8 / 0.65 | 2.2 | | | | (bare) | |

Also on hand, not played here: `seal_hang_jumpdown` (1.5 s), `seal_ledge2hang_bw`, `seal_hopdown_fw/bw` (0.4 s,
single-key poses), `seal_llean_rstep` / `seal_p_rlean_rstep` (a step while leaning), `seal_toss_llean/rlean`
(a grenade from a peek), `seal_dive2prone` (1.6 s, `dive_prone` at 0.45), `seal_slide` (6 s, the steep-ground slide
`FUN_0054edf0`, decomp 417196), the pistol's `seal_p_*` copies of all of the above.

### 1.1 `playback` and the loaded clip's length

`FUN_00287620` (decomp 131281-131320) [read]: a one-shot, or a loop whose `max_velocity` is negative, takes `playback`
as its length in seconds; a loop with a positive `max_velocity` (a locomotion cycle, the ladder's climb) takes its
own duration **divided by** `playback` -- `seal_climbladder`, 16 keys (0.533 s) over `playback` 3, loops in 0.178 s.
The same routine sets the clip's rate factor `+0x1c` to `max_velocity x 10 / 100` for a loop (0.135 for the ladder),
1 for a one-shot. A one-shot then runs from key 0 to its last key n - 1 in `playback x ((n - 1) / n)^2` seconds
(`FUN_0028c4f0`, the motion workstream's `oneShotSeconds`, research 80): `seal_climbcrate` 1.168 s. `ClipShape.seconds`
follows both.

### 1.2 `refPt` and the root's travel

`refPt.y` is the ledge's height less the root's start height: 13 - 11.52 = 1.48 (crate), 21.5 - 11.52 = 9.98
(medium) [derived; the fit is exact]. `refPt.z` is how far ahead of the root the edge is at the start: 8.92 for both
climbs. `FUN_005b1a10` (decomp 467859) records the clip's `refPt` (from clip `+0x4c`, `FUN_0058c2f0`), the target on
the edge and the facing; `FUN_005b2d20` (439017) then steers the actor until `R x refPt` lands on the target (section
3.5). At a clip's end `FUN_00589aa0` (446538) sets the actor on the ground under it (`FUN_003157d0`) and the root's y
to 11.4 (crate), 11.5 (medium), 10.73 (hang to climb), 10.45 (step up) [read]; gravity is suspended through these
clips (`FUN_005af930`, 466760).

**The viewer** (`clipPath.ts`) carries the feet from the move's start to its end in step with the clip's own running
rise and travel, and gives the animator the root's height over those feet that keeps the drawn body where the clip
puts it, stretched evenly over the move when the obstacle and the clip disagree (a 9-unit crate climbed with the
crate clip's 12.9), so the body ends on the top in the standing root with no pop [viewer].

## 2. Ladders

### 2.1 How a ladder is marked [read, data]

- `FUN_002a9260` (decomp ~150310-150357) builds the ladder list at load, at `DAT_00437ce4`: every node with at least
  one `di` polygon of `appflags` 2 gets a 0x28-byte entry (bbox min `+0`, max `+0xc`, node `+0x18`, occupancy `+0x1c`
  -- one SEAL a ladder --, owner `+0x20`, id `+0x24`). Lookups: `FUN_002a90f0` by node, `FUN_002a9210` by id; the
  SEAL's ladder id is `seal+0x1062` (0xFFFF none). `FUN_002a8f50` finds the nearest by the box's middle for the AI.
- Not by name: the ELF has no lowercase "ladder" string, and the nodes are `ladderdown`, `di_ladder`, `ladder35`,
  `ladders`, `climbme`, `climb01` ... The `LadderPressUp/Down`, `LadderUp/Down` and `GetLadderInfo` strings are the
  online rankings' UI, not climbing.
- **Each ladder is two quads in one vertical plane, both `m_ditype` 2 (side only):** the span, from the bottom floor to
  the top floor, and over it a short quad (9.4 to 10.0 tall; the game splits them at 15) wound the other way.
  The exporter repeats a prototype's `di` on its instancing node, so a ladder can come twice (MP61); `findLadders`
  merges the copies and sides each ladder: the climbing side is the one the top deck is not on (the probe's floor
  within 2.5 of the top, 6 either side of the plane).

### 2.2 Every ladder of the 22 maps [data, `findLadders` on the served tree, 2026-09-28]

The climbing side is the normal's; all 38 were sided by their deck.

| map | node | x | z | bottom | top | climbed from (n) |
|---|---|---|---|---|---|---|
| MP2 | `worldmodel/ladsnipe/ladderdown` | 547.5 | 854.4 | 100.0 | 160.0 | (0, 1) |
| MP2 | `worldmodel/lad1/ladderdown_1` | 783.3 | 363.7 | 99.9 | 155.2 | (0.87, -0.50) |
| MP2 | `worldmodel/lad2/ladderdown` | 496.7 | 596.3 | 99.9 | 155.2 | (-0.87, 0.50) |
| MP2 | `worldmodel/ldr/ladderdown` | 989.0 | 617.1 | 102.5 | 152.6 | (0, 1) |
| MP2 | `worldmodel/laddrilltower/ladddown` | 158.5 | 913.0 | 100.0 | 156.8 | (-1, 0) |
| MP6 | `worldmodel/g40` | 2065.8 | 1983.3 | 0.0 | 61.0 | (0, 1) |
| MP72 | `worldmodel/tower/di_ladder` | 1557.4 | 1330.7 | 119.3 | 219.3 | (0, 1) |
| MP10 | `worldmodel/myladder` | 676.4 | 1682.3 | 28.4 | 128.4 | (-1, 0) |
| MP10 | `worldmodel/myladder` | 2083.7 | 1691.2 | 30.8 | 90.8 | (-1, 0) |
| MP10 | `worldmodel/myladder_1` | 1352.2 | 1211.0 | 28.4 | 128.4 | (-1, 0) |
| MP5 | `worldmodel/myladder` | 990.6 | 1565.7 | 20.5 | 86.2 | (-1, 0) |
| MP53 | `worldmodel/ladder` | 3009.5 | 3246.5 | 80.8 | 165.8 | (0, -1) |
| MP61 | `worldmodel/ladder_astrike2/ladder` | 905.6 | 1891.1 | -3.7 | 48.8 | (0, 1) |
| MP61 | `worldmodel/ladder` | 937.4 | 986.0 | 39.4 | 91.9 | (0, -1) |
| MP61 | `worldmodel/ladder` | 1012.2 | 1770.2 | -3.7 | 48.8 | (1, 0) |
| MP61 | `worldmodel/ladder` | 434.2 | 1448.8 | -1.7 | 50.8 | (1, 0) |
| MP61 | `worldmodel/g1902/di_ladder01` | 813.0 | 1471.9 | -0.1 | 50.0 | (0, 1) |
| MP62 | `worldmodel/g253/climbme` | 1692.2 | 1901.9 | 200.4 | 275.7 | (1, 0) |
| MP62 | `worldmodel/g253/climbme` | 1349.0 | 1395.6 | 201.3 | 276.6 | (1, 0) |
| MP62 | `worldmodel/g253/climbme` | 2629.0 | 1394.0 | 205.3 | 280.6 | (1, 0) |
| MP62 | `worldmodel/g253/climbme` | 1854.8 | 1103.7 | 174.9 | 255.2 | (0, 1) |
| MP64 | `worldmodel/towerladder_di` | 563.7 | 2628.6 | 48.9 | 98.9 | (-0.42, 0.91) |
| MP64 | `worldmodel/towerladder_di` | 1810.5 | 1757.6 | 93.4 | 143.4 | (1, 0) |
| MP71 | `worldmodel/ladder01/di_ladder1` | 1952.1 | 1092.7 | 139.2 | 179.2 | (-1, 0) |
| MP71 | `worldmodel/ladder02/di_ladder1_1` | 2329.4 | 809.8 | 182.0 | 222.0 | (0, -1) |
| MP73 | `worldmodel/g5213/ladder35` | 810.0 | 1196.0 | 110.0 | 145.0 | (0, 1) |
| MP73 | `worldmodel/g5213_1/ladder42` | 782.0 | 923.1 | 66.0 | 108.0 | (1, 0) |
| MP73 | `worldmodel/ladder_tower/ladder50` | 1109.0 | 1020.2 | 60.0 | 130.0 | (-1, 0) |
| MP73 | `worldmodel/ladder_tower/ladder50` | 838.9 | 1459.5 | 60.0 | 130.0 | (-0.72, -0.69) |
| MP8 | `worldmodel/climb01` (19 wide) | 1330.0 | 616.2 | 91.7 | 149.2 | (0.59, -0.81) |
| MP8 | `worldmodel/climb05` (19 wide) | 868.6 | 1411.5 | 104.3 | 161.8 | (1, -0.04) |
| MP81 | `worldmodel/ladders` | 1288.2 | 1557.2 | 22.9 | 120.4 | (0.42, 0.91) |
| MP81 | `worldmodel/di_ladder` | 1183.9 | 984.4 | 5.0 | 57.5 | (0, -1) |
| MP81 | `worldmodel/di_ladder` | 1279.9 | 984.4 | 5.0 | 57.5 | (0, -1) |
| MP81 | `worldmodel/di_ladder` | 1380.9 | 984.4 | 5.0 | 57.5 | (0, -1) |
| MP81 | `worldmodel/di_ladder` | 1141.9 | 1069.7 | 120.0 | 247.5 | (0, 1) |
| MP81 | `worldmodel/di_ladder_2` | 1418.1 | 1069.7 | 120.0 | 247.5 | (0, 1) |
| MP82 | `.../ladder_hit/ladder_guardtower1=.../down` | 650.1 | 425.4 | -40.0 | 10.5 | (-1, 0) |
| MP82 | `.../ladder_static/ladder_guardtower1=.../down` | 2168.2 | 2098.6 | 47.6 | 98.0 | (1, 0) |

The tests climb MP2's first (the sniper ladder, 100 to 160) with the disc's clips, and pin all five of MP2's.

### 2.3 The state machine [read]

The state is `seal+0x174` == 5 (reCOM `SEAL_STATE::stateClimbLadder`, `zSeal/zseal.h:64`); "is on a ladder" is
`FUN_0054f6e0` (decomp 417318). Anim types (the name table at `0x661060`, `FUN_005e30f0`): 0x2c "Stand -> Ladder",
0x2d "Climb ladder", 0x2e "Climb off ladder"; by name (`FUN_005e1df0`, decomp 495177-495348): `DAT_003def40` "Ladder
-> slide", `DAT_003def50` "Ladderslide", `DAT_003def60` "Ladderslide land".

- **The contact.** *Corrected 2026-11-11 (LC-1, section 2.6): this bullet's "no button" -- "Walking into the ladder
  mounts it" -- is a misreading: it read `FUN_005b4b40` but not the gate around its call. `FUN_00550ef0` calls it only
  under the controller's one-frame bit `+0x170` 0x4 (D:L418120-418155), which `FUN_00592d50` sets on the Action release
  with CLIMB selected (D:L452181-452183). The contact OFFERS the ladder; the press mounts it.* `FUN_005b4b40` (decomp 469562) runs each tick (not in states 4, 5) on the wall contact
  the move solver records at `seal+0x1090` (point, polygon `+0xc`, normal `+0x10`, node `+0x1c`): in front
  (`dot(normalize(seal - contact).xz, n) >= 0.3`) and facing it (`dot(seal matrix row 2, n) >= 0.02`, row 2 the back
  axis: facing into the quad); for the short quad `|dot|`, either facing. `FUN_005b3890` (decomp 469000) drops the
  contact past 24 across the ground (576 = 24^2), behind the plane, or with the feet more than 10 under the short
  quad's bottom. Walking into the ladder mounts it, through a reservation (`FUN_005b2620` -> `FUN_005b1130` /
  `FUN_005b1570`; online `FUN_002b9f60`), executed in `FUN_005b1c80`.
- **At the foot** (the tall quad, `seal+0x1331` = 0), `FUN_005b1c80` (decomp 468183) -> `FUN_0057f880`: "Climb ladder"
  at time 0 and "Stand -> Ladder" over it on layer 5; the SEAL aligned on the midpoint of the quad's horizontal edge
  (consecutive vertices within 0.01 in y), facing -normal, the root's target at feet + 15.6 (`0x4179999a`) -- the
  climb's key-0 root, 15.58 [data]; the mount's end then sets the root at the standing height + 15.3 (section 2.11).
- **At the head** (the short quad, `0x1331` = 1), `FUN_0057f690`: "Climb off ladder" played backwards (the reverse
  flag: `FUN_0028c160` negates the rate and starts at the end), after "180" (decomp 468243) when facing away.
- **Climbing**, `FUN_00584240` (decomp 443742; the state-5 case of `FUN_005870e0`, 445180): the clip's rate is the
  stick's forward `seal+0x240` times clip `+0x1c` (0.135), times the loop's K (`FUN_0028d570`; `FUN_0028aa20` gives
  1.7778 on this `VerticalMotion` clip, its stride the root's y, 10 a cycle), backwards for a stick back; the rise is
  the root's. **At a full stick: 0.135 x 1.7778 x 16 keys / 0.178 s = 21.6 keys a second, 0.625 units a key: 13.5
  units a second** [corrected by research 206 section 2.4 (V6): a reading, pending review -- the rate an exact source
  read, the rise one interpretive step further (206's PROVEN and STRONG, under its line-9 mapping); the PINE read of
  `actor+0x20` on a climb is owed. This section's earlier 7.59 left K out]. A rung is 5 units (two `ladder_rung`
  callbacks a 10-unit cycle). No turning
  (`NoTurn`, `FUN_0054f7e0` decomp 417605), the lateral stick zeroed (`FUN_00550ef0`, 418157 and 418343).
- **The head** [corrected by section 2.11]. Each frame in state 5 (decomp 418140, `FUN_005b10b0`) with the stick at 0.03 or
  more (`DAT_003f3428`), `FUN_005b0eb0` casts a one-sided ray 11 along the facing from the root raised by the climb-off's
  `refPt` y (8.824) less 1; its nearest hit no `appflags` 2 polygon, "Climb off ladder" plays forward and at its end (`FUN_00588bc0`, decomp 446544)
  the SEAL is set on the top and the ladder released (`FUN_0059d750`). A climb off that would collide (radius 15 or
  19.1, `FUN_0054f7e0`) is reversed back onto the ladder (`FUN_0057f5b0`) -- not modelled. *Was:* asked "at each
  cycle's end", and "the offset" read as the climb-off's rise (18.91), the ray at root + 17.91 clearing the short quad's
  top: neither is the original's (section 2.11).
- **The foot.** A stick back with the original's body (`+0x20`, over the port's feet by section 2.11's frame) under the ground
  + 1.0 plays "Stand -> Ladder" backwards. *Was:* "the feet".
- **The slide.** The action button's context action 0x10 (bit `1 << 16` of `seal+0xed4`), labelled "LADDER SLIDE"
  (0x3e4de8) beside ACTION and CLIMB (`FUN_0021ded0`, decomp 73601): `FUN_00592d50` (452108) -> `FUN_0057f530` (only
  while "Climb ladder" plays) -> `FUN_0057f3e0`: "Ladder -> slide" then "Ladderslide", falling at **gravity x 0.8**
  (`FUN_0059b440`, decomp 456492), the root held at 11.44 (`FUN_0059b870`), "Ladderslide land" on the ground
  (`FUN_005af930` 466864, `FUN_0057f310`). A slide from the head (holding input slot 0 in the reversed climb-off's last
  0.2, `FUN_00582540` decomp 442920) is not modelled.
- **The camera** has no ladder mode; `FUN_0029a950` only skips its upward test on a ladder (decomp 142503).
- **Network codes** (`FUN_005880e0` decomp 445738): 1 jump, 5 mount at the foot, 6 at the head, 7 ladder to slide, 8
  slide from the head, 0x14 a reverted climb-off.

**The viewer's stand-off** from the rungs is `refPt.z`'s 5.565 [viewer: the rungs 5.565 ahead of the root, as the
climb-off and slide clips' `refPt` says; the hands land on the rungs in the browser, `ladder-mid.png`].

### 2.4 The head, as the game plays it (round 3) [read]

- **The "180".** A top mount by a SEAL facing more than 90 degrees from the climb-off's facing (`FUN_00306fd0`'s cosine
  under 0, decomp 468210-468256) plays "180" -- `animset.rdr` maps it to `seal_180` (`motion.rdr`: one-shot, playback
  0.95, BlendTime 0.2, NoInterrupt; 28 keys, the root turning 0 to 180 degrees and 5.7 back) -- with the actor's yaw
  turned **by code**: `+0x44..0x4c = (0, -angle / (0.95 x (n - 1) / n), 0)`, the exact angle needed; the clip runs
  0.95 x (27/28)^2 = 0.883 s. Its end (446650-446651), like the no-turn path, runs `FUN_005b1890` (467818): the steer
  record on the reversed climb-off -- refPt (0.347, (edgeY - y) - 12.899 + 0.5, 3.2), facing -normal, target (edge x,
  edgeY - 1.412, edge z) -- and `FUN_005b2d20` backs the SEAL onto it. **The viewer** turns the yaw over the clip and
  holds the clip's own root turn at its key 0 (`TraversalPose.holdRootTurn`: whether the game shows it was not found;
  shown with the code's turn it would be a 360).
- **The slide from the head.** `FUN_00582540` (decomp 442907-442978), each tick of a one-shot not yet interrupted: with
  "Climb off ladder" (0x2e) playing **reversed** and its phase `+0x1c` under **0.2** (the reversed run's last fifth,
  the SEAL at the rungs), input slot 0 -- "Action" (`PTR_s_Action_003f2be0`, Cross) -- **held** (state 2) drops the
  clip stack and plays **"Ladderslide" directly** (`FUN_00588bc0(a, 0x3def50, 5, 0, 0xd)`, no "Ladder -> slide"), the
  slide's height `+0x2e4` the actor's y; network code 8. The pad's context action fires on the button's **release**
  (state 3, `FUN_00594cf0` 453194-453225) and the jump on its press: the viewer takes the action on release and reads it
  held.
- **The climb-off's reversal** (`FUN_0057f5b0`, decomp 441417) is **character against character**: `FUN_0054f7e0`
  (417353) tests every other character (stance radii 6 / 7 / 8, x1.75 moving; cylinders 19.1 / 15 / 6 tall) each tick
  of a forward climb-off, and meeting one reverses the clip from where it is (rate -1, network code 0x14); a reversed
  finish sets "Climb ladder" at time 1.0 (446544-446559). The viewer has no other characters: **not applicable**.

### 2.5 The mount takes the wall contact, not nearness (LDR-1, 2026-10-30) [reading, pending review]

- **The original.** `FUN_005b4b40` (D:L469562-469676; called D:L418132, D:L418155) works on the move solver's stored
  steep-wall contact (`seal+0x1090`, held while `+0x10ac`), recorded from the move's own hit by `FUN_005483d0` through
  `FUN_005b0d30` (D:L413866, section 3.1). A ladder contact is one whose polygon's `(poly[+0xA] & 0x7f) >> 4 == 2`
  (`APP_LADDER`). On it: in front, `dot(normalize(seal - contact).xz, n) >= 0.3`; facing, `dot(back axis, n) >= 0.02`
  (`|.|` for the short quad, at most 15 tall by `FUN_002dbfb0`). No stick test, no radius. *Was:* "No button" -- a
  misreading, corrected by section 2.6: the call to `FUN_005b4b40` is gated on the Action press.
- **The drop** (`FUN_005b3890`, D:L468957-469012): past 24 horizontally (576 = 24^2), behind the face, faced away
  from, and on a ladder polygon the short quad with the feet more than 10 under its bottom (D:L469001-469002), or bit 1
  of `seal+0x1061` (`<< 0x3e`, D:L469004-469005; `LADDER_DROP_FLAG_READING`: what sets it is unread; taken as never
  set). It runs before the move stores its hit (D:L413860, D:L413866), so a hit made this tick reaches the mount test.
- **The port** (`Traversal.touchLadder`): the contact from the walk's own hits (`contactFromHits`, as the climb's,
  PB-3b), the drop first and then the store; the ladder found by the contact's plane. *Was:* any ladder whose plane lay
  within the body's radius + 0.25 (`TOUCH`, uncited), in front by the ratio out / hypot(out, off-edge) -- a SEAL walking
  into the wall beside a flush ladder mounted it up to ~10 past its edge. *Was (to LC-1, 2026-11-11):* a stick-into test
  (`(wish . n) <= -0.02`, `LADDER_STICK_INTO_READING`, retired) kept so a contact held up to 24 would not snap a SEAL on;
  with the press gate (section 2.6) nothing mounts without the press, and the test went. The port matches the contact
  to its ladder record within 1 of the plane and half-width + 1 across (`LADDER_MATCH_READING`, no source).
- **A still body's contact.** The port's walk casts nothing still (research 217 s2.3); the original casts a still
  body's segments along the facing (`FUN_0054aa30`, velocity under 0.0005 a component, D:L415135-415149; research 217
  s2.1). For the ladder alone the port casts the centre one -- `step_height` 6.5 up, 1.1 x 1.4 x r = 5.39 ahead -- when
  the walk met nothing and the body is still, so a SEAL at rest at a ladder's foot mounts on the command that pushes him
  in, as before (`roomStillReloadJump.test.ts` PAR-28 end 2). The cast's local-player-only rule (research 217 s2.1's
  note, D:L415036-415055: the controller vtable +0x30, bit 0 of +0x268 under the 0x44d4d0 flag) is not modelled: every
  actor casts, room bots and remotes included (`LADDER_STILL_CAST_ACTORS_READING`).
- **Tests moved with it.** `doorClip.test.ts` LATER 560's rig put its ladder in the moves' list only, not the hull: it
  now packs it into the hull (a ladder is mounted on a contact). `botLadder.test.ts` LF3's "at least one mount" pinned
  two nearness mounts 8 and 6.4 past the quad's edge with no wall hit; the lower bound is dropped (the bot lane owes a
  leg that meets the rungs).
- Pinned by `traversal.test.ts` "LDR-1" (5 past the edge: no mount; over the quad: mounts -- on the press since LC-1).

### 2.6 The ladder is offered as CLIMB and mounted on the press (LC-1, 2026-11-11) [reading, pending review; U7 a capture]

The owner's playtest of 2026-11-11 (~04:08Z, the original r0004 on PCSX2, FROSTFIRE / MP2 online on our local Medius,
the shadow seat's rig): "Our client automatically grabs the ladder ... the player does NOT automatically grab the ladder
in the reference. they are provided a CLIMB icon on both sides"; then "our ladder slide looks great, just the attachment
issue automatically and no climb icon". Two reads, independent of each other and of the Fable seat's
`DEEP-LADDER-RULE-SHEET.md` (`agent/fable-findings` 9ac55e9c8; reading, pending review), agree:

- **The mount needs the Action press.** `FUN_00550ef0` calls the mount `FUN_005b4b40` only under the controller's
  one-frame bit `+0x170` 0x4 (D:L418120-418133; and D:L418152-418155 through `FUN_0057f2a0` D:L441293-441310, which for one
  controller kind reads that controller's `+0x172` bit 0x2 instead, D:L441303-441308: `LADDER_OFFER_CONTROLLER_READING`); `FUN_00592d50`
  sets it on the Action release when action 2 (CLIMB, bit 4 of `+0xed4`) is selected, with the climb request
  `FUN_005469e0` (D:L452181-452183, D:L452216-452217), reached from `FUN_00594cf0` through the controller's `+0x78`
  (D:L453221-453243). Walking into a ladder never sets the bit. Research 313 section 2.1 reads the same gate for the
  crate; the ladder goes through the same function. Sections 2.3 and 2.5's "no button" missed it (corrected above).
- **The offer is CLIMB.** `FUN_00593500` asks `FUN_0059da60` -> `FUN_005b3ce0(actor, 2)` each frame (D:L452294-452301,
  D:L457438-457441) and raises action 2 (`FUN_00544ca0(actor, 2, 1)`, D:L411193-411203): `action_climb.tif` / "CLIMB"
  (`FUN_0021ded0` D:L73549, D:L73614-73621). `FUN_005b3ce0`'s ladder tests: the stored contact a ladder's polygon, in
  front, facing `>= 0.02` (`|.|` at the short quad, so the head offers from either facing), no reservation pending
  (`+0x1062`, D:L469166), nobody on the ladder (D:L469167-469173), and the same `FUN_005b4340(actor, 2)` common gates the
  crate's offer asks (D:L469160). Both ends are class-2 contacts, so CLIMB shows at the foot and at the head.
- **LADDER SLIDE** (action 0x10, `action_slide.tif`, offered every frame of state 5, D:L452304-452306; acting only while
  "Climb ladder" plays, `FUN_0057f530` D:L441384-441410) is unchanged: the owner confirmed the port's slide.

**The port (LC-1).** `Traversal.offerLadder` (was `touchLadder`) keeps the contact's geometry -- the drop, the store,
facing `>= 0.02` (`|.|` at the short quad) -- with the offer's own "in front", `(pos - point) . n > 0` (`FUN_005b3ce0`
D:L469233-469240), the mount's stricter `>= 0.3` of the normalised offset (`FUN_005b4b40`) asked at the press
(`mountOffered`: a SEAL offered CLIMB at a steep angle presses and nothing mounts; review F2) -- adds the crate's common gates (`climbOffered`,
`CLIMB_OFFER_GATE_READING`) and none prone, and no longer mounts: `climbPrompt()` reports `{ kind: 'ladder', automatic:
false }`, so the HUD's action list draws CLIMB through the traversal's existing entry, and the mount (`mountOffered`) runs
only on the action press that reaches `step` (the crate's own `pressed`; the room by the command's Action bit,
`MoverSim.apply`). The step-up climb's automatic path is untouched (its own plan; `traversal.test.ts` NU-1c B12).
Not modelled and named (review F3): `LADDER_OFFER_CONTROLLER_READING` (for one controller kind the offer also asks
D:L469174-469189 and the mount reads `+0x172` 0x2), `LADDER_OFFER_MOTION_READING` (six motions refuse the offer,
`FUN_00577e40` D:L469197-469210, beyond `climbOffered`'s), `LADDER_AIRBORNE_OFFER_READING` (`'ground only'`: the original
offers CLIMB in a jump or landing, D:L452279-452290). Note: a walk toward the foot is offered CLIMB from ~19 out in the
port (the segment records store the face's hit early; dropped past 24) -- U1 measures the original's reach.
Retired: `LADDER_STICK_INTO_READING`. New: `LADDER_OCCUPANCY_READING` (`'not modelled'`: no per-ladder occupant, no
ladder claim on the wire -- LC-3, a wire field for the main controller to approve). Bots (LC-2, a bot adaptation, OT.R81):
`BotLadderDrive` and the navigation's mount probe press Action while the ladder offers CLIMB. Under a still reload clip
the ladder, like the crate (NU-1b B1), is not offered: `roomStillReloadJump.test.ts`'s PAR-28 end 2 (a ladder mounted
under the clip by the touch) is now "LC-1 (was PAR-28 end 2, ladder)".

**U7 -- the capture (a capture comparison of frames, unscored).** The owner's own session on the original, r0004 on
PCSX2 2.8.2 (the rig's patched PINE build), FROSTFIRE online on our local Medius, client A, 2026-11-11
04:08:43Z: standing at the foot of a FROSTFIRE ladder, not grabbed, the HUD's action slot showing the ladder icon and
"CLIMB" (`ladder-climb-prompt/desk-040843Z-3.png`, sha256 3d1aa676ab9e45a06803c668064b73d8da514674e178c67ea1b5c3f94c96b7c4);
then one frame a second for 240 s of client A's window (`clientA-001.png` .. `clientA-240.png`; the sha256 of
`sha256sum clientA-*.png`'s output: 4e482a207a5d39d1474cdd16e45622ee65ee89ffbff231f2c6c69005b3bafa66): CLIMB stays offered
at the foot for ~70 s (round clock 01:12 to 00:00) with no mount. Whether the stick pushed into the rungs in that time is
not recorded (no pad log), so this shows "offered and not grabbed", consistent with the press gate, not "pushed and
refused". The frames are on the second PC (`evidence/ladder-climb-prompt/`), uploaded with the rest once the owner's AWS
login is back.

**Owed (captures the owner can play on the rig).**
- **U1** (the offer's reach): walk slowly toward the foot head-on and at about 45 degrees, frame by frame: the frame
  CLIMB first shows; the same backing away (the contact's drop, 24 across, `FUN_005b3890`); then at the head.
- **U2** (the head facing away): at the top, facing the ladder and then facing away from the drop, Cross each time:
  whether CLIMB shows facing away (the short quad's `|dot|`) and whether "180" plays first.
- **U7 proper**: the stick held into the rungs 3 s with no Cross (expect no mount), with a pad log beside the frames.
- **`LADDER_OCCUPANCY_READING`**: two consoles, one SEAL on the ladder: whether CLIMB shows for the second at its foot.

**R4P-R1 (AS-01): r0004's pending-climb word -- met by construction (2026-11-24) [reading, pending review]; BUILT
2026-12-15 (R4-LADDER head 2, research 391 s2.9): a page in a room is the room's guest -- its press asks, the word
counts down, and the mount waits for the room's grant (`Command.climbTake`); offline, a bot and the solo room's player
still mount on the press (the grant within the ask), which `ladderWord.test.ts` keeps pinned.** r0004 adds
a word r0001 lacks: `CZSealBody +0x1334` (`ladder_request_timeout`; r0004's own offset, not the shifted band's). A ladder
request writes 150 to it (`FUN_005b8920`, D4:L509829 on the offline path, D4:L509838 on the online one); state 1 of
`FUN_005b76d0` counts it down each tick and at 0 drops the request (D4:L509088-509097); the grant re-checks the mount
before it lands (D4:L509027-509043). It is also cleared by the request's reset (`FUN_005b7640`, D4:L509006), the knock
off a ladder (`FUN_005a7d20`, D4:L500748), `FUN_005a8000` (D4:L500838) and `FUN_005b52b0` (D4:L507909) (atlas
`data/r0004/field-names/readings-1.jsonl` row 11, second-read UPHELD). While it runs, the online gate refuses four acts:
the jump (`0x583490`, D4:L481365), the moving dive (`0x58a100`, D4:L484650-484651), the type-0 use (`0x599b40`,
D4:L493575-493578) and the bomb drop (`0x599cd0`, D4:L493637). So in the original the window between the ask and the
answer is real and guarded. **The port has no such window.** It asks no one. The page's LIVE path is `WalkMode.action`
(viewer `src/walk.ts` :717-724: the press laid on the command and handed straight to `Traversal.action`); its re-run path
and the room's are `MoverSim` (`walk.ts` :413 and :1945 build one; `src/net/moverSim.ts` `prepare` lays the Action at
:198 and `apply` steps the walker in the same call, :256). On either, the press reaches `Traversal.step`'s `pressed` in
that tick and mounts there (`src/traversal.ts` :1591 -> `mountOffered` :2563-2568 -> `mountBottom`'s `ladderMount` event
:2619); the room hears that event inside the same command's run (match `src/room.ts` `watchMoves` :8976, the
`ladderMount` branch :9026). The ladder keeps no claim and the wire no ClimbAsk / ClimbOK (`LADDER_OCCUPANCY_READING`,
`traversal.ts` :211-219, `'not modelled'` until LC-3). So "asked, not yet answered" never holds on any command. This note
rules the grant's re-check and the timeout met by construction as well as the four refusals -- wider than the r0004 plan's
wording (R4B-14, "G5 the ClimbAsk timeout", `plans/r0004-option-b.md`), on the main controller's ruling. Two edges, one
sentence each. Jump and Action on one command: `MoverSim.prepare` lays the jump first (`moverSim.ts` :197-198, the player
update's order D:L453208 then D:L453218), so a running jump leaves the ground and the airborne body drops the offer,
while a standing jump is counted but still mounts on that tick. A mispredicted mount: the page's refused jump bit still
rides the command (`walk.ts` :2504-2505), so a room that did not mount takes the jump -- the prediction model's
reconciliation, not a pending state. **Held by** viewer `test/ladderWord.test.ts`, a pin of the port's current behaviour
on `MoverSim` -> `Traversal` only (not `WalkMode.action`): the mount lands on the press's own seq with the offer
consumed, a Jump on the next command is refused on the mount (`MoverSim.jump` -> `Traversal.jump`, which takes only the
hang), and the two Jump + Action cases above. Its two movers run the same code, so their agreement is by construction,
not a proof that the page and the room agree. A scratch edit that deferred the press by one tick turned the first case
red; the edit was reverted. The main controller ruled it a reading, pending review; atlas-s2d's non-author re-read
agrees. **Reopens** if LC-3 makes the mount wait on the room's answer (the tripwire comment at
`LADDER_OCCUPANCY_READING`): the word then becomes a size-M task (the countdown, the re-check, the clears, the four
refusals). **Proven by** the capture Q-R1 (IQ-068; the original, r0004 online, two consoles): ask for a ladder, then
press jump / moving prone / drop bomb / use before the grant lands, with `+0x1334` read each frame from the request to
the clear.

### 2.7 The foot and the slide's end compare against the floor RECORD (B-50, 2026-11-22) [reading, pending review]

The player report B-50 (Fish Hook, "sliding to infinity"): the port's foot test and the slide's landing asked a fresh
"highest floor under the feet" (`groundUnder`) and skipped both when it answered nothing, so the body went down for
ever. Read at **r0004** (seat-kill's key job for seat-movement, its report outside the repository;
r0004 ELF decoded from its bytes, r0001's decompilation for structure; reading, reviewed PASS WITH FINDINGS):
- **The foot** (r0004 0x589840 = r0001 `FUN_00584240` D:L443742-443777, 81 of 81 words): stick back (strict) and the
  body's y under `+0x2e4` + 1.0; in the climb `+0x2e4` is rewritten each frame from the floor record's y `+0x404`
  (r0004 0x5b56b8-0x5b5790; r0001 D:L466756-466786). So "the ground" is the actor's cached floor RECORD
  (`+0x400..+0x41c`), the last floor the probe answered, not a fresh pick.
- **The probe** (r0004 0x5b6620 issues, 0x2f0c00/0x2eff40 query, 0x5bc180 picks; r0001 `FUN_005b0840`, `FUN_002d3cf0`,
  `FUN_005b5d40` D:L470199-470274): one vertical line, y +50000 to -50000 (r0004 0x2f05a8-0x2f05c8), through the
  BODY's column (plus the root node's local offset in the playing clip), not the rung line; the pick is the walk's:
  the highest floor at or under the origin + 1.0, else the lowest in the column, refused more than 20 over the body
  (the port's `selectFloor`).
- **A miss** (r0004 0x5b63d0-0x5b6480; r0001 `FUN_005b0420` D:L467091-467103): the record is KEPT and the body's node is
  put back on the record's point (0x5b6458-0x5b6468) -- the walk's own miss branch, which the port already carries
  (`mover.ts`, "back at the last hit").
- **The slide** ends when its altitude `+0x2e4` meets the record's y (r0004 0x5a11e8-0x5a11f4, the fall law 0x5a0f60 =
  r0001 `FUN_0059b440`). No timeout, no maximum distance, no ladder-length clamp.
- **No function on the path reads the ladder record** (its bottom or top): 0x589840, 0x584830, 0x584900, 0x584a50,
  0x5a0f60, 0x5a1390, 0x5b5660, 0x5b6200, 0x5b6620, 0x5bc180.

**Built** (viewer `traversal.ts`, `ladderFloorAt` / `seedLadderFloor`): the record seeded at either mount from the walk's
pick under the feet, refreshed each ladder tick by `selectFloor` at the body's column, kept on a miss with the body put
back on its point; the foot test and the slide's landing compare against it and are never skipped. Held by viewer
`test/ladderFoot.test.ts` (no game data: a column with no floor at all; a body left 0.8 under its floor) and the
22-map census `test/ladderFoot.devdisc.test.ts` (every ladder `findLadders` finds, mounted from the deck or the foot:
the climb down, the slide, and a foot mount pulled straight back; before the fix 10 ladders of 7 maps fell for ever on
the last, the foot mount leaving the body up to 0.8 under its column's floor; after it the 36 mounted ladders hold on
all three legs (none with a leg not run), and the 3 the census cannot mount -- MP10 `myladder_1` (1352.16, 1211.01),
MP62 `g253/climbme` (1692.23, 1901.92) and (1348.99, 1395.63) -- are named and NOT measured; the counts are pinned
(39 ladders on 14 maps, 36 mounted, 3 unmounted). Before the fix's last step the census's climb target (the span's
middle) lay over Fish Hook's head, so its two ladders' climb down and slide had not run: the target is now 0.4 of
the span).

**Named** (placeholders): `LADDER_PROBE_COLUMN_PLACEHOLDER` -- the probe column's offset (`ahead`) and the origin's lift
(`lift`) on the ladder clips, both 0: the original adds the root node's local translation in the playing clip
(r0004 0x5b6718-0x5b67f4) and its inserted raise is 0 for state 5 (0x5b67f8-0x5b6844); those clips' root translation is
unread. Settled by the clips' root keys on the disc or one rig read of the query's origin during a climb.

**The foot mount's end** [reading; the capture re-read by a reviewer; built by HS-077, section 2.11]: the port's mount ended at
the y of the press -- the walk's height, its soil offset included. Two reads of r0004 by seat-kill's key jobs (outside the repository; their substance
here): "Stand -> Ladder" (r0004 0x584de0 = r0001 `FUN_0057f880`) writes no height through the walk-in; the grounded
floor law runs through it (clip 0x2c is not exempt at 0x5b5660) and lands on the record's y PLUS the floor material's
soil offset (0x5a1264-0x5a1278), which is the walk's own height; and at the mount's END the pop (0x58f040, r0004
0x58f2a8-0x58f350; r0001 `FUN_00589aa0` D:L446564-446575) sets the body's y from `+0x2e4` + 15.3 - 11.487. A built
attempt to end the mount on the column's BARE floor failed its review (the soil offset left out: 0.8 high on -0.8 soils)
and was taken out. **The capture** -- record `LADDER-PC3` (`RESULT.md`, the driver, the scorer, 9 MP64 and 9 MP71 trial
files `runs/*.csv`; zip sha256 `5e50f8256649eda9a33d74a726549e37e1a236ce8b11852937c71eadd8f4e13b`, on the hub's records
drive), Shadow PC 3, r0004 from fresh boots, LAN, hand-scored; its heights are the body's `+0x20`; re-read by the row 7
re-review, which verified the hash and every MP64 row:
- **MP64 `towerladder_di`**, climbed from +z, 9 trials: the body stands at the foot at y **48.056** (the floor polygon is
  48.855; 48.056 is the standing height with the floor's soil). The first frame on the rungs is the press height
  **+ 3.8129** in 9 of 9 -- the pop read above (15.3 - 11.487, r0004 0x58f2d0-0x58f318) -- after the body rises through
  the mount's last 6-7 frames (to 51.59-52.36). From the first rung frame on, no trial goes under the standing height
  48.056 and none falls; the step-off passes 48.855 and stands at 48.056; the slide lands at 48.056.
- **MP71 Fish Hook `ladder01/di_ladder1`**, climbed from -x (its +x side is inside geometry, where a placed body freezes),
  9 counted trials (6 void top-outs kept apart): standing 139.164; none falls; at most 0.012 under the standing height
  at the step-off. The PS2 has a floor in that column.
- The port's press height 48.05 at MP64's foot is the PORT's number (the census, `ladderFoot.devdisc.test.ts`, this
  branch), not the capture's; it equals the PS2's standing height there.
The port builds the pop since HS-077 (section 2.11): its feet end 0.28 under the standing height, the original's body 3.813
over it. *Was:* "The port does NOT build the pop or the rise before it: its body starts on the rungs at the press height".

The census's ten ladders that fell before the fix (a foot mount pulled straight back): MP2 `ldr/ladderdown`, MP8
`climb05`, MP10 `myladder` (676.44, 1682.32) and (2083.73, 1691.17), MP53 `ladder`, MP61 `ladder` (434.17, 1448.78)
and `g1902/di_ladder01`, MP62 `g253/climbme` (2628.99, 1393.95), MP64 `towerladder_di` (563.71, 2628.64) and
(1810.45, 1757.59); MP73 `ladder_tower/ladder50` (1109, 1020.2) fell on the climb down's first census.

**Open** (unbuilt or unread; the row 7 reviews' F4): (1) the probe and its miss are run only on the rungs and in the
slide (`climbLadder`, `slide`): not through "Stand -> Ladder", "Ladder -> slide" or the dismounts, where the original's
floor law keeps running (clip 0x2c is not exempt at 0x5b5660); in particular, after a landing or a step-off on a miss
frame the port's clip carries the body away from the record's point with no probe, where in the original every later
missing frame re-runs the put-back, so the body would stay on the record's point through the clip [inference, the row 7
fold delta F3]. On the miss frame itself the original lands or steps off first (its move task, r0004 0x2a0930: the fall
law 0x5b5874, the climb 0x58c9c8) and the read task's put-back (0x2a06a0) comes last; the port puts back first so its
clip starts where the original's frame ends; (1b) the mount's end pop is READ (0x58f2a8-0x58f350, +3.8129, matched 9/9 by
`LADDER-PC3`) and BUILT with the foot test's height (HS-077, section 2.11; closed), while
U2's `+0x2e4` / `+0x404` per frame through a foot mount stay owed (`+0x20` is in the record); (1c) the miss also zeroes
`+0x1344` (0x5b6454): READ since (L253 / R4P-240, atlas-parity's second read c2d5527c8e and seat-kill's review): it is the slope slide's speed in r0004 (r0001 `+0x1340`, the shifted band; written by r0004 0x553be0; zeroed by ProcessDownProbe's miss, r0004 `FUN_005b6200` D4:L508319, for every state), zeroed with `+0x111c` (0x5b6480) by the probe's miss for every state, and the port's ladder put-back now stops the slide (`Walker.stopSlopeSlide`), unconditionally as the walk's: the gate byte 0x40a390 reads 1 in the image with no writer and 1 running (IQ-120, Q108-PC2). *Was:* "what it holds is unread, and the port touches no speed on a miss"; (2) the addendum's U1 / U2 (its own list of what it
did not settle); (3) what a top mount over a floorless column looks like running (the port: each miss puts the body
back on the deck point where it pressed, pinned by `ladderFoot.test.ts`; an inference from the code, not seen);
(4) whether the byte at 0x40a390 is rewritten at run time (it reads 1 in the image and has no writer or other reference anywhere, r0001's 0x3df1c8 the same; IQ-120's capture read it 1 running, Q108-PC2); (5) B-50's own spot: the PS2 has a floor in Fish Hook
L1's column from -x (`LADDER-PC3`) and the port's two Fish Hook ladders hold before and after the fix; the player's
report is not reproduced on either side (its +x side, inside geometry, is a lead not chased); (6) a deck ladder's foot
mount is never measured by the census, and the ten ladders' soils are not listed (the re-review's carried items).
### 2.8 No reload begins on a ladder (LATER 562, 2026-11-22) [reading, pending review]

Read at **r0004** by a seat-kill key job for seat-movement (its report outside the repository; the substance here):
the action gate (r0004 0x5ba680 = r0001 `FUN_005b4340`; it DIFFERS at r0004, 511 -> 573 words, and was read directly)
refuses every code in the ladder's state 5 or with a posture-5 record on top (0x5ba710-0x5ba73c; r0001 D:L469329-469330),
the reload's code 3 among them -- the kit's timer runs out into 0x5c9f60 (= `FUN_005c2a90`, D:L476550-476560), which asks
the gate with 3 (D:L477404); a refusal spends the press with no clip and no magazine moved (as NU-1b B5's). The state
`+0x174` has one writer (0x58fcb0, through `+0x90`): under a looped top, every frame, the top's posture; under a
one-shot, the ended record's when it ends. By phase:
- the foot's mount (0x584de0 = `FUN_0057f880`, D:L441547-441561): 0x2d and 0x2c pushed with posture 5: **refused**;
- the head's mount (0x584bb0, D:L441478-441480): 0x2d and 0x2e reversed, posture 5: **refused**;
- the rungs: looped 0x2d, state 5 and posture 5: **refused**;
- the slide (0x584900, D:L441368-441370): state 5 on its push: **refused**;
- the climb-off at the head (0x2e, posture 0): state 5 until it ends: **refused**;
- the step-off at the foot (0x2c reversed, posture 0): refused while state 5 lasts through it, the clip a one-shot
  (`seal_stand2ladder` `looped` 0); r0004 also adds a refusal under clip 0x2c to the mount's permission test
  (0x584fd0-0x584fe8);
- the slide's landing: its push read (`FUN_0057f310`, r0004 0x584830: the landing clip at posture 0, no state written)
  and the clip a one-shot (`motion.rdr` `looped` 0 for `seal_ladderslide_land`, the disc through `motionTableFromArchive`):
  state 5 holds while it plays: **refused**.
A mount pressed under a running or pending reload is refused by the offer's gate (0x5ad790 = `FUN_005a7ab0`), which the
port's `climbOffered` already asks: not a departure.

**The port** refused a reload's start only under `CLIMB_BODY_CLIPS` (the obstacle climbs and the hang), so the page and
the room took it on a ladder. **Built** (viewer `traversal.ts`): `LADDER_RELOAD_CLIPS` (`toLadder`, `ladder`, `offLadder`,
`toSlide`, `slide`, `slideLand` -- every ladder clip in both directions of play, so the foot's step-off rides on
`toLadder`; `LADDER_RELOAD_FOOT_READING`, `LADDER_RELOAD_SLIDE_LAND_READING` and `LADDER_RELOAD_TURN_READING` bound to it) and
`reloadRefusedBy` (a climb or a ladder clip), asked by the page's `WalkMode.climbHolds`; the room's reload by its frame's
clip is the same law (its hunk handed to the room's owner), and the room tells the page (`stale`, request `reload`). The original tests a state or a posture; the port's clip set is the
same law where only the clip is at hand. Held by viewer `test/ladderReload.test.ts` (no game data: both mounts, the rungs,
the slide, its landing, the climb-off and the step-off refused; the ground not; the readings bound to the set) and match
`test/roomLadderReload.test.ts` (the room's drop, the magazine unchanged, the page's `stale`). The word at 0x409cb0 is "180" (its writer 0x5e97a8 stores the name lookup of
the string at 0x661528): the 180 before a head mount is refused too; the word at 0x40a0d8 is "dive_to_prone" (the
gate's test 6 is the dive's).

### 2.9 A disabled ladder and a cached contact (MAPS, 2026-12-10) [reading, pending review; port regression]

Sujo's `RUN/MP61.ZDB` `destroy_strike_2` turns off `worldmodel/ladder_astrike2` (research 174 section 4).
Guidance's `RUN/MP82.ZDB` `destroy_ladderhit` turns off `worldmodel/ladder_hit` (research 175 section 5.7). The
dev-disc regression derives each target from the decoded program's inactive operation and its placed references,
then runs that program against the map's own collision geometry. No radio/menu or damage delivery is involved.

**The source gate.** `FUN_002d3030` D:L175073-175074 tests `m_active` and `m_hasDI` before a node's polygons and its
children (D:L175383-175389); `FUN_002d2890` D:L174789-174792 has the same gate (research 422 section 2.3; re-read
2026-12-10). The port already applies it through `modelGate`: fresh rays and the mover's refreshed wall cache find
no disabled collision. `WorldState` writes effective ancestor activity into each owner's flags. This is the existing
collision reading, not evidence of another activity test inside the original ladder offer or contact-drop function.
The inspected retained-contact paths (`FUN_005b3890` D:L468975-469005, `FUN_005b3ce0` D:L469121-469240,
`FUN_005b4b40` D:L469598-469665) do not establish how a scripted removal clears an original actor's old contact;
that remains untraced and uncaptured.

**The port defect and repair.** `Traversal` retained both its ladder contact and the previous move's hits after an
owner was disabled. Distance/facing alone could keep that contact valid, so a new CLIMB offer and Action press
mounted the cached span even though fresh collision queries rejected it. The cached span list alone was not enough
to reproduce this: a fresh arrival after removal already found no ladder. `traversal.ts` now checks the held ladder
contact and the previous hits used for a ladder offer against their live owner's `modelGate`. Its shared per-grid
index keeps polygon-to-owner associations, never active flags. The stable span geometry stays cached, and a restored
owner can offer the same ladder again. Two halves, of two confidences (corrected 2026-12-14, the fresh reader's F4;
*was*: "cache coherence in the port with its existing collision rule", and the carried commit's "not a new rule of the
original's"): the filter on the previous move's hits is the original's gate in the original's order -- a disabled
node's polygons are never hit, so the move the original makes after a removal has no such hit; dropping a ladder
contact the mover ALREADY HOLDS is the port's own reading, `LADDER_CONTACT_REMOVAL_READING` (`traversal.ts`, section
7.2): the original's handling of a contact stored before a scripted removal is untraced (above), and it may keep it and
offer a ghost mount. What settles it is in the Unread list below.

**Replay review correction.** The first repair (`4bc5abef5f`) resolved polygon identity alone. `Walker.saveState` /
`restoreState` deep-copy the hit polygons, and `WalkMode.rerunFrom` resets the traversal before restoring that walker:
an active ladder's replayed press then failed to mount. The index now also resolves the copied polygon's stable node
path to its live collision owner (`groundPolygons` writes the owner's path). Both lookup paths read the current
flags, so a replay mounts an active ladder, refuses an owner or ancestor disabled since the snapshot, and mounts
after a world reset. No snapshot or replay machinery was changed.

**A rewind with no wall hit on the last move (the review of record's (5), 2026-12-14; reading, pending review).** A
body backing off the rungs still facing them keeps the walker's stored contact (`FUN_005b3890` D:L468975-469005) with
no wall hit on its last move and a velocity that skips the still ray; the live offer stands, since `keepContact` copies
the stored contact into `Traversal` at each tick's end. A rewind resets the traversal, then restores the walker, and
the first replayed press checked the offer before `keepContact` ran: no copy, no offer, the press lost. The original's
offer reads the actor's one contact (`+0x1090`, `FUN_005b3ce0` D:L469121-469132), so `offerLadder` now reads the
walker's stored contact first whenever `Traversal` holds none (`WALL_BODY_READING` 'segments'), then the live owner
gate. `ladderActivity.test.ts`'s rewind case failed before (the active ladder) and passes; its removed-ladder twin held
before and holds. No `walk.ts` change. Codex's (5), the same day: the rewind resets the traversal only when it is busy
or posed (`walk.ts` `rerunFrom`), so an idle traversal keeps a later live tick's copy (a plain wall's, in the test) and
bypassed the restored contact. `offerLadder` now reads the walker's stored contact on every tick, not only with no
copy. This is the original's single `+0x1090`; the copy `keepContact` makes stays for the plan. The test drives the
rewind's own rule on the traversal's predicates. Every `WalkMode` rewind lays something on the body (a knock, a dance,
a door hold), so none leaves it bare.

**Verification.** `viewer/test/ladderActivity.test.ts` reproduces direct-owner and ancestor removal with a retained
offer, a press before previous wall hits are replaced, the unaffected neighbouring ladder, restoration, and a fresh
arrival. Before the repair, the retained offers stayed visible and the next press mounted. The dev-disc pair
(`viewer/test/ladderActivity.devdisc.test.ts`) also reproduced both stale offers and mounts on MP61 and MP82 before
the repair; afterward both refuse the new mounts and the same traversals mount after `WorldState.reset`. These are
port regression tests and disc transcriptions, not measurements of the original running. The standalone program
runs have no damage hooks, so a blast knock cannot hide the stale-contact failure.
The unit file also holds the replay review's reset/restore seam with copied contact polygons: the active and
restored-world mount cases failed before the path lookup, while the disabled-owner and disabled-ancestor refusals
passed; all pass with it. A lateral input prevents a fresh still-body ray from masking the copied-contact case.

**Occupied ladders are unchanged.** The new gate is asked only before a new offer/mount. No fall, dismount, cancellation,
or occupied-ladder state was added for removal. The existing blast-knock release (`net/blast.ts`,
`KNOCK_LADDER_STATE_READING`) is separate evidence: it does not settle removal without a delivered knock. Research
175's occupied-ladder question remains open.

**Unread** (what the original does, not traced; each a capture of the original running):
1. A held contact across a scripted removal (`LADDER_CONTACT_REMOVAL_READING`, the port: 'dropped'). Capture: stand
   offered CLIMB at Foxtrot's ladder (MP61 `worldmodel/ladder_astrike2`) when its strike lands (`destroy_strike_2`),
   then press Action: is the mount still offered, and taken?
2. A body already on a ladder, or mounting it, when the ladder is removed (LATER-graded, the fresh reader's F5; research
   175's open "ladder occupancy" and "mid-ladder interruption", its section 9 table). The port: it stays on and climbs the
   removed span, or finishes the mount -- those states advance before the new-offer gate (`Traversal.step`) and no
   removal ends them; only a delivered blast knock does (`KNOCK_LADDER_STATE_READING`). Capture: climb Foxtrot's ladder
   (MP61) and hold mid-span when `destroy_strike_2` lands, and again pressing Action into the mount at that tick: does
   the body fall, dismount or keep climbing?

### 2.10 MP62's ladders under `g253` in r0004 (A17, atlas LEADS L115, 2026-12-19) [reading, pending review; the disc read 2026-12-19; a capture owed]

"D" is r0001's export (`game/analysis/socom2_game.elf.decomp.c`), "D4" r0004's (`socom2_game_r0004.elf.decomp.c`).
r0004 is the specification; r0001's behaviour is r0001, superseded by r0004 (OT.R97). Read only; nothing built.

**What r0004 adds** to the ladder table's builder (r0001 `FUN_002a9260` D:L150355-150394, section 2.1; r0004
`FUN_002aaa50`). Before the table pass, and only when the mission's name (`+0x1c`) is `mp62` without case
(`FUN_00198b80` against the string at 0x41c710, D4:L158821-158823), it walks every node: at the node's first class-2
(ladder) polygon (D4:L158829-158830) it takes the node's parent (`+0x64`) and, when the parent's name (`+0x90`) is
exactly `g253` (`FUN_00198f18` against 0x41c718, D4:L158832-158833), appends every polygon pointer of the node's list
(`+0x74`: count `+0x78`, data `+0x7c`) at the end of the parent's list (`FUN_001fe340`, D4:L158834-158841), then
empties the node's list (D4:L158842-158845) with four r0004-only helpers: `FUN_002ab240` a zeroed temporary list
(D4:L159083), `FUN_002ab230` the node's count to 0 (D4:L159073), `FUN_002ab1f0` the node's list swapped with the
temporary (D4:L159047), `FUN_002ab180` the temporary's buffer freed (D4:L159030). The entries are pointers: the same
polygon objects change lists; no vertex is copied or transformed. The table pass after it (D4:L158854-158893) is
r0001's: one 0x28-byte record a node with a class-2 polygon, found by node (`FUN_002aa8e0`, D4:L158724, `+0x18`), its
box the node's OWN bound (`+0x40`, or an ancestor's when `+0x5f`'s bit says so, `FUN_002630c0` D4:L116851; its eight
corners `FUN_002ab070`, carried by the world matrix composed up to the root `FUN_0032df90` D4:L233197 with
`FUN_002ab040`, boxed by `FUN_002aaf10`, D4:L158865-158870), occupancy `+0x1c` 0, holder `+0x20` empty, id `+0x24` its
index (D4:L158872-158884). So after the move `g253` is registered and its children are not.

**What reads the moved pieces.** Two things beside the table read a node's polygon list:
- **The collision walk** tests a node's list in that node's own frame and names that node the contact's owner: r0001
  `FUN_002d2890` (the query carried into the node's frame D:L174799-174800, the node's bound tested D:L174801, its
  polygons D:L174839-174888, the owner written D:L174888, the children D:L174899-174903); r0004 `FUN_002ef7a0` the
  same (D4:L195289-195292, D4:L195330-195379, D4:L195394). After the move a `climbme` piece is tested in `g253`'s
  frame, behind `g253`'s bound, and its contact's owner is `g253`. Two gates of the walk hold for `g253`: a node is
  walked only with flag `+0x5c` bit 0 and `+0x5d` bit 4 set (D4:L195280-195281), and `0x80001051` has both; and the
  moved quads are tested under the parent list's own byte `+0x80` (its back-face bit 1, D4:L195323-195328; its
  stop-at-first bit 0, D4:L195381), which the four helpers do not copy. `g253`'s `+0x80` was not read; the span and its
  cap meet only at an edge, so no effect is expected of it.
- **The ladder paths** look the record up by the contact's owner node at depth 1 (the offer `FUN_005b3ce0`
  D:L469165-469173, occupancy under 1; the deep ladder sheet's R4 and O4, `docs/plans/reviews/2026-11-10-fable-seat/
  second-reader/DEEP-LADDER-RULE-SHEET.md`, which lists r0004's six sites), and the mount walks the record's node's
  polygons in list order and takes the FIRST whose height extent fits (at most 15 for a head mount, over 15 for a foot
  mount), its plane and normal from that polygon (`FUN_005b1c80` D:L468088-468183; the sheet's M2, M3; r0004
  `FUN_005b7f80` D4:L509311 on, the same, read by the landing's reader 2026-12-22).

**The answers.**
1. **Four nodes named `g253`, one ladder each** (the disc's data through the readers, a reading: `RUN/MP62.ZDB`'s
   `MP62_GEO.ZED` read by `parseZdb`/`zdbMember`/`Zar.parse` and `parseSceneGraph`, every node of its 36 models walked,
   placed by `flattenScene`/`placeCollision` and found by `findLadders`; held by the dev-disc test `packages/scene/test/mp62LaddersDisc.test.ts`,
   2026-12-22). Exactly four nodes are named `g253`, all direct children of `worldmodel`, type 1 (generic), flags
   `0x80001051`, no polygon of their own. Each has two children in this order, both type 1 with no children, each
   holding ONE class-2 (`appflags` 2, `m_ditype` 2) quad, each at the IDENTITY local matrix:
   `g220` (the cap: local y 75.2952 to 85.2453, 9.95 tall) and `climbme` (the span: local y 0 to 75.2952). The planes
   are local x 3.4957 to 3.5187, z -6.0021 to 1.9978 (8 wide).

   | `g253` | its matrix (rows 0-2; row 3 the translation) | its bound (`bbox`, model space, min / max) | the ladder (2.2's row) |
   |---|---|---|---|
   | 1st | identity; (1688.7277, 200.4467, 1903.9259) | (3.4957, 0, -6.0021) / (3.5187, 85.2453, 1.9978) | x 1692.2 z 1901.9, 200.4 to 275.7 |
   | 2nd | identity; (1345.4843, 201.2859, 1397.6328) | the same | x 1349.0 z 1395.6, 201.3 to 276.6 |
   | 3rd | identity; (2625.4841, 205.2673, 1395.9561) | the same | x 2629.0 z 1394.0, 205.3 to 280.6 |
   | 4th | a quarter turn about y (rows `0 0 -1`, `0 1 0`, `1 0 0`); (1856.806, 174.8894, 1100.1571) | (-3.5187, 0, -6.0021) / (-3.4957, 90.2453, 1.9978) | x 1854.8 z 1103.7, 174.9 to 255.2 |

   On the 4th the cap is local y 80.2952 to 90.2453 and the span 0 to 80.2952, at local x -3.4957 to -3.5187. The
   children's own bounds are their quad's. The reader's `bbox` is `tag_NODE_PARAMS`' box at file offset 64, after the
   64-byte matrix (`scene/src/sceneGraph.ts:15`); that it is the bound the CNode holds at `+0x40` is the natural layout,
   not re-read in the constructor. No other node of MP62 holds a class-2 polygon (eight quads in all, all eight under
   the four `g253`), and r0004's MP62 node edits (`scene/src/r0004MapPatchTable.ts`, `mp62`) add no class-2 polygon
   and touch no `g253`, `g220` or `climbme`.
2. **The case: neither (a) nor (b) across ladders; per ladder, the cap joined to its span** (the effect: reading,
   pending review). For all four `g253` alike:
   - not (a): both children sit at the identity, so the moved quads are the same quads in the same place, tested in
     `g253`'s frame, behind `g253`'s bound, which is the union of the two children's;
   - not (b) as asked: each `g253` holds one ladder's pieces, so no two of the four ladders share a record;
   - the parenthetical of (b), within one ladder: r0001 registers TWO records per MP62 ladder, the cap's `g220` and the
     span's `climbme` (eight on the map, `FUN_002a9260` D:L150355-150394), and r0004's pre-pass (`FUN_002aaa50`
     D4:L158821-158853) joins them into ONE, `g253`'s (four on the map): one occupancy and one holder over the span and
     its cap, the contact's owner `g253` whichever quad is touched, and a mount that finds the cap for a head mount and
     the span for a foot mount in the one list (one polygon of each height, so the list's order -- the node
     registry's, `DAT_0045f668`, D4:L158823-158851, not read -- does not change which is taken). Under r0001 a contact
     with the cap answered the cap's record, whose list has no span, and a contact with the span the span's, whose list
     has no cap; a second SEAL could take the other record of the same ladder. Why MP62 alone is not known: the code
     tests only the two names, and the other maps' cap nodes were not read.
   **What a player sees differ from the port today: nothing.** `findLadders` already groups each `g253`'s cap and
   span into one ladder (same plane, within `SAME` + the half width; its path the span's, `worldmodel/g253/climbme`),
   so the port has four MP62 ladders, each the span with its cap, one SEAL each through `ladderHostHandles` -- r0004's
   four records. The record's box (`g253`'s bound against r0001's two) is read only by the AI: its nearest-ladder pick
   (`FUN_002a8f50`, section 2.1) and its ladder climb, which takes the box's two points as the ladder's ends (r0001
   `CSealCtrlAi::LadderClimbTick`, `docs/atlas/decomp/tree/src/gamez/zseal/seal_ai.cpp:7230-7250`; the r0004 twin not
   opened). The port's records keep no box.
3. **What the port does.** `findLadders` (`scene/src/ladder.ts:85-104`) groups the hull's `APP_LADDER` polygons by
   plane and place in world space, each polygon placed by its own node's world matrix (`placeCollision`,
   `scene/src/buildScene.ts:365-376`), with no owner node, no record id and no mp62 or `g253` test: MP62 gives four
   ladders, each with its own plane, mount and occupancy. Its consumers key a ladder by its index in that list: the
   traversal (viewer `traversal.ts`: its `findLadders` call; its climb offer refuses a ladder whose console count is 1
   or more, so occupancy is kept per ladder, and `LADDER_OCCUPANCY_READING`'s `'not modelled'` there is a stale leftover
   to retire on its own), the ladder request and its host records (viewer `ladderRequest.ts` `LadderHostRecords`,
   `ladderHostHandles`), the room's host (match `room.ts` `ladderHost`), the sight (viewer `ladderSight.ts`), the wire's
   `climbOk` (viewer `net/protocol.ts`) and the forge (viewer `forge/mapCensus.ts`, `forge/page.ts`). Under (b) the port's four records would have to
   answer as one in the room's host and on the page (`match/src/room.ts` is the merge seat's); under (a) the port's
   MP62 planes would move. The Xbox prototype (`viewer/src/xboxPrototype/`) keeps no ladder table or finder of its
   own: it asks the traversal's `onLadder` (`walkingObjectives.ts`) and plays its ladder sounds
   (`sound.ts`, `keptSilent.ts`).

**No build.** The disc's read settles it (2026-12-19): the port's `findLadders` already holds MP62 as r0004 does, one
record a ladder over its span and cap, so nothing is changed and no constant is named; r0001's eight records are
r0001, superseded by r0004 (OT.R97), and the port never had them. **What a capture would prove** (the lead's, r0004 on
MP62): one SEAL on a ladder's span and a second offered the same ladder at its cap's height -- refused CLIMB under
r0004 (one record), offered under r0001 (two); and two SEALs on two different MP62 ladders at once, both offered (four
records, not one).

### 2.11 The ladder's head test and the heights its mounts end at (HS-077, LATER 2424, 2026-12-22) [reading, pending review; the head and the mounts' ends held to two captures]

The player report: the climb off at a ladder's head comes late, at one phase of the climb whatever the ladder. Read at
r0004 (reader r1, then re-opened at each line by the builder), the captures LADDER-PC3 (s2.7) and BLAST-LADDER-EXIT-r0004
(MP5, one console; zip sha256 `0d945469fb506727338d58b4c162d590a9fdbdb8b07f399838fd989f9ef953f2`, external).

**The frame, once.** On the rungs both games hang the same root (15.58, "Climb ladder" at key 0). The original's body
(`+0x20`) is 11.487 under it (`FUN_005a0af0`, D4:L497477-497485; the cap `HANG_ROOT_CAP_READING` holds), the port's feet
(`state.y`) 15.58 under it: **the original's body = the port's feet + 4.093** (viewer `ladderBodyUp`). The controller's
ruling keeps the port's feet where they are, since the camera, the hull, the hit volumes and the wire read them; every
height below is the original's less 4.093. The slide is in the original's frame (its root 11.44).

- **The head.** Each frame in state 5 with the climb clip playing, before the floor law and the climb (`FUN_00556050`
  D4:L456832-456837, the floor law D4:L456861), a stick at 0.03 or more (`FUN_005b6f60` D4:L508789-508813) casts a level
  ray 11 along the facing from the root raised by the climb off's **`refPt` y less 1**: 8.824 - 1 = 7.824
  (`FUN_005b6d60` D4:L508693-508783; r0001 `FUN_005b0eb0` D:L467450). That is 19.311 over the original's body, 23.404
  over the port's feet. Blocked only if the **nearest** hit is an `appflags` 2 polygon; a hit on anything else, or none,
  is clear -- but only a surface a movement query takes is hit at all: bit 1 set, bit 18 (`m_cameratype` bit 0) clear
  (`FUN_002ef7a0` D4:L195336-195340, the mode word 0 here; viewer `isMoveSurface`), so a pass-through face before the rungs
  clears nothing. The query is **one-sided** (`FUN_002ef7a0` D4:L195322-195328, side word 0x20; research 281 s4.3): the cap is
  wound the other way (s2.1), so a climber's ray meets the span alone and clears at the span's top (`Ladder.top`), not
  at the cap's. Clear, "Climb off ladder" starts that tick from the height the body has: no snap, no end of a cycle,
  no clamp. The original asks once a 1/30 s frame, the port each 60 Hz tick (MISSION R8), so the port's overshoot is at
  most 0.225 where the original's is at most 0.45.
- **The foot mount's end.** The pop writes y = `+0x2e4` + 15.3 - 11.487 (`FUN_0058f040` D4:L487212-487222): the standing
  height (the floor law `FUN_005a0f60`'s, the record and its soil) under the body where the mount ends, plus 3.813. The
  port's feet: that standing height + 15.3 - 15.58 = **- 0.28**, at phase 0. The port asks the floor at the rungs, at
  the start for the path and again as the clip ends.
- **The step off.** Stick back and the original's body under the record's bare y + 1.0, asked of the height the last
  frame left (`FUN_00589840` D4:L484404-484440, the test D4:L484424; the bare record for this clip, `FUN_005b5660`
  D4:L507920-507984): the port's feet under the floor - 3.093. The body then stands on the floor from the step off's
  first tick. After a foot mount straight back down that is 14 ticks, not the first.
- **A miss under the rungs** (s2.7) puts the original's BODY on the record's point (`FUN_005b6200` D4:L508319-508322), so
  the port's feet go 4.093 under it. The probe's origin is that body too (`ladderFloorAt`): from the feet, 3.1 under the
  floor at the last, the pick could take a floor lying lower.
- **The mount from the top.** No height is written at its end (D4:L487207-487209 set the climb's phase to 1.0) and the
  steer's y is zeroed (D4:L510292-510300): it ends at the press's deck height less the reversed clip's own travel.
  `LADDER_TOP_MOUNT_DROP_READING` = **18.82**: measured on MP5, three runs (86.2233 to 67.401, 67.408, 67.406: 18.822,
  18.815, 18.817), and taken over the 18.91 between the clip's end keys because it is what the original ran. The 0.09 is
  not explained (one console, one map; the frame sampling of the one-shot is a guess). The port's feet: deck - 22.913.
  A stick up straight after it is clear on the first climb tick (67.401 + 19.311 = 86.71 over the span's 86.2)
  [computed from the rule, not seen].

**The item's text, corrected** (two places):
1. **After the foot mount the port's hips were 0.28 too HIGH, not 3.8 too low.** The 3.8 (3.8129, s2.7) is the height of the
   ORIGINAL's body over the standing height. The port has another body point, 4.093 lower, whose root hung at the standing
   height + 15.58 where the original's hangs at + 15.3 (`FUN_0058f040` D4:L487212-487222; LADDER-PC3, 9 of 9).
2. **The head test's height and its one-sidedness change together.** The port cast 17.91 (the clip's rise less 1) over the root
   against both faces, so it cleared at the cap's top; the original casts 7.824 over it against front faces and clears at the
   span's top, about 10 lower. The two errors nearly cancelled (MP71 159.70 against 159.89, MP5 66.80 against 66.89, in the
   original's body). The height alone corrected, a climber goes about 10 too far up; the side alone, he leaves about 10
   too low. What a player saw late was neither, but the test's place at a cycle's end.

**What the captures bracket** (the original's body `+0x20`; the ray at + 19.311 against the span's top):

| ladder | span top | last frame not clear | first frame clear |
|---|---|---|---|
| MP71 `ladder01/di_ladder1`, 6 runs | 179.2 | 159.885-159.889 | 160.106-160.34 |
| MP5, BLAST-LADDER-EXIT-r0004 | 86.2 | 66.886 | 67.336 |

**Held by** viewer `ladderHead.test.ts` (synthetic), `ladderHead.devdisc.test.ts` (the `refPt` read off `motion.rdr`; the two
brackets; every ladder of the 22 maps from the foot to the deck and off its head, each cap's winding; it prints each
head's press and every pass-through face a head ray met), match `roomLadderHead.test.ts` (page and room tick for tick), and
viewer `ladderExit.test.ts`, `ladderKnockReplay.test.ts`, match `roomLadderExit.test.ts`, `roomLadderBomb.test.ts` (the ways
off). Three of the 39 ladders have no foot mount in that census, MP10 `myladder_1` (1352.2, 1211.0) and MP62
`g253/climbme` (1692.2, 1901.9) and (1349.0, 1395.6): they had none before HS-077 either (its red run's census, at
`057b1b5ffa`; section 2.7's three), so they are tried from the head alone. One ladder of the 39 clears lower from the foot:
MP53's, whose last 10 stand behind an eave (`basillica_model/g122`, 155.82-165.82, `appflags` 0, 0.99 before the rungs, its
face to the climber). The nearest hit there is no ladder, so by the rule above the climb off starts with the ray at the
eave's foot, 10 under the span's top; from the head the ray is over both. [data and the rule; not seen running] Where he then ends is open: the port's climb off sets
him on the deck from any height (`climbOffTop`), here about 10 more of a rise than elsewhere; the original may not carry him
that far. Owed: a capture of MP53's ladder climbed from its foot. Turned with it: `ladderFoot`, `ladderFoot.devdisc`, `ladderPutBack`, and `walk.test.ts`'s death on
the rungs.

**Left as it is, named:** (1) the original brings the body down to the floor through the step off by its floor law; the
port stands it there on the first tick; (2) the climb off's end: the original sets the bare floor record under the body
(D4:L487195-487205), the port the ladder's `top`; (3) over a floorless column the put-back holds the climber at the record's
point each tick, so he leaves at the head only if the ray is clear from there, as the original's code reads; not seen
running; (4), (5): the slide and a body let go on the rungs started 4.093 under the original's -- cured the same day,
next section; (6) the side test itself runs in
microcode nobody has read: it rests on the side word, research 281 s4.3 and the two captures; (7) a bot holds the stick and
reads no ladder height (match `bots/ladderDrive.ts`), so it follows these rules as a player does.

**The ways off the rungs** (HS-077, 2026-12-22) [reading, pending review; the knock's height one capture round]. On the
rungs the port's feet are up to 3.318 under the foot's floor just before the step off, 0.28 under it at the foot mount's
end. The body leaves at the original's height, `feet + (drawn root - 11.487)` (viewer `Traversal.rungsUp`, `leaveRungs`),
so the drawn hips do not jump; at the lowest that is 0.775 over the floor.

| exit | the original's height | the port |
|---|---|---|
| death | its own body: `+0x2e4` = `+0x20` (`FUN_005a7d20` D4:L500765) | the same: `reset(w)` (page), `releaseMove` (room) |
| knock | not settled (below) | the death's height |
| slide | its own body, as "Ladder -> slide" ends (`FUN_0058f040` D4:L487227-487230) and from the head (D4:L483631) | the same: the clip ends 4.093 over the rungs' feet, the hips 11.44 over that |
| step off | the floor record (D4:L484424) | the floor, from the first tick |
| climb off | from the live body to the bare record (D4:L487195-487205) | from the feet to the ladder's `top`; a death or a knock inside it at the body's height, the 4.093 running out with the clip |

The page hears a knock late and lays it on the command the room did, with the commands since run again (viewer `walk.ts`
`replayKnock`); the move is dropped by then, so the lift is kept with each command (`KeptCommand.rungs`) and laid before
the knock, once. A re-run that lays no knock keeps the feet.

*Was:* the feet's height for the first three. No fall lost the floor (the air's pick starts 11.48 over the feet, 9.16
over the floor at the lowest; the slide's 1.77), but the body was JUDGED under it: a dead climber's bomb is looked for
from 1 over his feet (match `bomb.ts` `BOMB_FLOOR_LIFT`) and his weapons lie at his feet when the floor is over them
(`worldDrops.ts`), so near the foot both lay under the floor or on one below it.

**The knock** (`KNOCK_LADDER_HEIGHT_READING`, a living climber's). By the code a body whose fall bit is down keeps `+0x2e4`, the floor record on the rungs (`FUN_00583ad0`
D4:L481570-481574), so it would go on from the record. BLAST-LADDER-EXIT-r0004's one round knocked on the rungs (BX120-3,
dead on the blast's row) does not show that, nor his own height: `+0x20` 21.615 on that row, the record 20.955, then
44.392 a frame later, a step of 22.8 at a speed near 20. Rounds knocked off the floor (BX50-1, BX50-2, BX120-4) step 4.3
to 6.1 in the same frame. What makes the step is not read. The port takes the body's own height, continuous with the
drawn body; a read of that frame, or a living climber knocked on the rungs, settles it.

**What reads the feet on the rungs.** The hit boxes hang on the feet plus the posed root (15.58), so they are where the
body is drawn, at the original's height. The blast's distance is from the feet, 4.093 under the original's `+0x20`; that
was so before HS-077. Its lines end 11.3 and 15.884 over the feet, 8.0 and 12.6 over the floor at the lowest, so the
floor does not shelter the climber. The rung sound is called at the feet's height, the camera follows the posed root.

**The bomb.** Its rules are given the climber's body, the feet + `rungsUp()` (match `room.ts` `bombActor`), so a carrier who
drops it by hand, leaves, or is taken out of the world on the rungs drops it from over the floor; a death has lifted the
body already and adds nothing. *Was:* the feet, up to 3.318 under the floor, the search starting 1 over them. The same
point is what the three reaches are measured from, and in the original it is the body for each (2026-12-22; both builds;
reading, pending review; source inspection, no capture), so on the rungs they stand 4.093 over the port's feet:
- *The pickup*: the position `+0x1c` plus the firepoint's offset `+0x14b0`, 3D under 20 (`FUN_005aa110` D:L463807-463821;
  r0004 `FUN_005afda0` D4:L504869-504883). The offset is still left out here (`PICKUP_POINT_OFFSET_PLACEHOLDER`). A climber
  **may** take it: the poll (`FUN_00593da0` D:L452602-452610; r0004 `FUN_00599590` D4:L493467-493475) asks no posture for
  the bomb and both ends of the controller's tick run it (D:L453705, D:L453912).
- *The plant*: the same `+0x1c` plus `+0x14b0` to the struck point (`FUN_005aa240` D:L463874-463898; r0004 `FUN_005afed0`
  D4:L504935-504959).
- *The defuse*: `+0x1c` bare across and `+0x20` in height (D:L452589-452598; r0004 D4:L493454-493458).

None reads the floor record (`+0x2e4`, `+0x404`); only the placement's end does, for the least height of its ground
(D:L477005; r0004 D4:L518848). `+0x404` is the bare floor record there too, the floor under the climber and not his body
(`FUN_005b5660` copies it each frame, D4:L507977-507980), while the port's `plant()` compares with the point it is given, so
since the raise a plant held with the feet 5.9 to 10 over the floor ends with nothing planted; the original never offers it.
*The plant, the defuse and the hand drop are refused to a
climber*: their offers are built behind the prompts' common gate (`FUN_00593500` D:L452277; r0004 `FUN_00598d30`), which
passes postures 0, 1, 2, 3 and 6 and not the ladder's 5 (`FUN_005a7de0` D:L462612; r0004 `FUN_005adae0`), and a hold counts
only while its offer heads the list (D:L453256, D:L74303-74307). The port's gate asks no posture yet, so the room still
takes all three on the rungs: `ACTION_GATE_POSTURE_READING` (research 389 s8, LATER 2707), not built here. *Was:* "which
point the original's pickup measures from is still `PICKUP_POINT_OFFSET_PLACEHOLDER`'s question": the offset is, the body is
not. Off a ladder nothing changes. Held by match `roomLadderBomb.test.ts`, on each reach's boundary.

## 3. The climb

### 3.1 The contact and what is climbable [read]

The move solver `FUN_005483d0` records at `actor+0x1090` via `FUN_005b0d30` the best steep hit of its segment records
whether or not it climbs (D:L413866), and clears a climbable one at an inside corner (D:L413867-413901; research 281
s4.1, PAR-21a, reading, pending review). The rule "replaced when the new one is climbable, the old is not, or the old
is more than 24 away" is the branch with no steep hit (D:L413618-413671), and its candidate is not a wall the move met
but the weapon line's slot `actor+0x1140` (`FUN_005b0c70` D:L467345-467365; cleared and filled by `FUN_0054d9a0`
D:L416434, D:L416630-416687, its segment `FUN_0054e8f0` D:L416858-416910) -- **built 2026-11-04** on the segment arm
(SEGMENT-BODY part 2, `agent/segment-body`; reading, pending review; s3.8 "The oblique climb"): `Walker.weaponLine` casts
it, `Walker.storeContact` takes it by the three replace rules (D:L413627-413668), and the offer reads the Walker's one
stored contact (`Traversal.keepContact`). *Was:* "not built in the port (research 281 s4.1)". `FUN_005b3890(actor, 0)` (decomp 468959) drops
it past 24, behind the face, or facing away (dot <= 0). *Was:* "The move solver `FUN_005483d0` (decomp 413610-413670)
records the wall it hits at `actor+0x1090` via `FUN_005b0d30`, replacing a stored contact when the new one is climbable
or the actor is more than 24 from it". **No forward rays**: the only ray is
`FUN_0054e430`'s, when the polygon's top + 0.5 is under actor y + 21.1: from the actor toward the contact x 1.1 at the
top + 0.5; its nearest hit, steep, not VOLUMETRIC or LIQUID and on another collider, replaces the stored contact
(`FUN_005b0d30` at D:L416793, the gate D:L416775-416792). The port casts it (`obstacleRay`) for the offer only and does
not store its hit -- a named departure (research 281 s4.1, PAR-21a F1). *Was:* "when the polygon's bottom is under actor
y + 21.1: from the actor toward the contact x 1.1 at the bottom + 0.5, a steep hit there replacing the contact (not
modelled)" -- the height is `FUN_002dbfb0`'s first point (D:L416734, D:L416745), the one the offer takes as the top
(D:L469252-469262).

| `appflags` | the climb (`FUN_005b2620` 468288, `FUN_005b3ce0` 469088, `FUN_0059d9f0` 457413) |
|---|---|
| 1, 3 | by the height, `FUN_00580b70` |
| 2 | the ladder: `FUN_0057f7d0` for a quad <= 15 tall, else `FUN_0057f9c0` |
| 4 | by the height only for 5 < h <= 32; for 5 < h <= 10 it steps up with no press (decomp 469259-469276) |
| 5 | always "Climb over" (`FUN_00580a80`) |
| 0 | never |

### 3.2 The facing and the height [read]

The facing (from `*(actor+0x28)`'s rows, horizontal, normalised) against the wall's normal >= 0.3 (about 72.5
degrees; decomp 469208, again in `FUN_005b4b40`), and the direction from the contact to the actor within 0.3 of the
normal (`FUN_005b2620`). The height `h` = the polygon's top (`FUN_002dbfb0`) + a material term
(`DAT_0044f358[mat] + 0x38`, read as `FOOT_STEP_OFFSET`, unverified; left out) - the actor's y, measured wherever the
actor is -- in the air too.

### 3.3 The height's table (`FUN_00580b70`, decomp 442174; all literals) [read]

| h | the clip (standing or crouched; prone does not climb) |
|---|---|
| <= 5 | nothing |
| 5 .. 10 | "Step up" |
| 10 .. 12 | 0x2a "Climb crate" |
| 12 .. 26.5 | `FUN_00581110`: crate at weight 1 - (h - 12) / 14.5, medium the rest |
| 26.5 .. 28 | "Climb medium" |
| 28 .. 32 | 0x21 "Stand -> Hang", 0x22 "Hang" |
| > 32 | nothing |

From the hang (state 4, `FUN_00581c10` decomp 442605): 0x23 "Hang -> Climb" or 0x24 "Hang jump down". **The viewer**
plays the heavier of the crate/medium blend (the animator plays one clip), its path stretched to `h` [viewer]; pulls up
on the stick ahead and lets go on any other push or Jump, a stance button or Action doing neither (HS-093, section 3.7).

**Round 3: the blend and the height, as the game weighs them** [read]. `FUN_00581110` (decomp 442306-442340) starts a
"Climb medium" play (`FUN_0028dc90`), then swaps in two nodes without a blend (`FUN_0028bef0` 133999; weights normalised
by `FUN_0028bdf0`): the crate at `w = 1 - (h - 12) / 14.5`, the medium at `1 - w`, each at speed 1. The phase runs at
`w / (1.25 x 29/30) + (1 - w) / (1.5 x 31/32)` a second (`FUN_0028c4f0` 134225) to the medium's end 31/32 (the play
was made for it: `FUN_0028cc10` 134485-134493): 1.171 s at w = 1, 1.278 at 0.5, 1.408 at 0 [derived]; each node samples
`phase x n`, the crate held at key 29 (`FUN_0028d670` 134881-134899). refPt: x and z the crate's, y `w x 1.48 + (1 - w)
x 9.98` (`FUN_005b1a10` 467893-467898). The vertical motion is the weighted root velocity (`FUN_0028c250`
134149-134183), UseVelY from the first node (`FUN_0057b510` 439215-439223). **The viewer plays both** (a two-node
`trav:` play in the animator, `TraversalPose.blend`) and carries the feet on the blended root (`blendShapes`).
The height adds the contact polygon's material's `FOOT_STEP_OFFSET` (`+0x38`, the parser 181399-181401; default 0,
`FUN_002deb30`): -0.8 on GRASS, BROKEN GLASS, LEAVES, ICE, SNOW, GRAVEL (the hull's 4, 14-18), 0 elsewhere.
`FUN_005b3a60` (469016-469080; the scale from the disassembly at 0x5b3bb0 / 0x5b3c10) pulls the target to 3 from an end
it is within 3 of, takes the midpoint when both are, and always the midpoint for appflags 1.

**The obstacle ray** (`FUN_0054e430`, decomp 416696-416790), called only by the climb offer `FUN_005b3ce0` (469246)
each frame: at Y = the contact polygon's **top** + 0.5 (`FUN_002dd4d0`'s highest point; cast only when Y < the feet +
19.1 + 2.0), a level segment from over the feet to 1.1 of the way past the contact, against all collision (the actor's
own collider off); its hit replaces the contact (`FUN_005b0d30`) when steep (`n_y <= 0.6428`, `max_slope`'s cosine,
`DAT_0044c268`), of no VOLUMETRIC or LIQUID material, and on another object (D:L416775-416793; only the nearest hit
is asked, D:L416772). When the contact polygon gives no top (`FUN_002dbfb0` returns 0) the ray is cast at the head's
height instead -- the head node's y over the feet -- if the stored hit point's y is under it less 0.1
(D:L416735-416743). Implemented (`obstacleRay`, its filter `moveHit`'s since PAR-21a's re-review: the normal's y signed
against `max_slope`, VOLUMETRIC and LIQUID asked; was `|n_y|` and water only) for the offer only: the port does not
store the hit, passes over a hit on the contact's own owner or a rejected one to the next (a downward face steeper than
about 44 degrees, normal y under -0.714, among them: it passes the original's filter and is stored there, but the port's
`contactOf` refuses it as no wall), and does not model the head-height branch -- named departures (research 281 s4.1).

### 3.4 The button, the icon, the jump-grab [read]

- **Action = Cross.** `controller.rdr` Default: X -> Action, Square -> Jump; the logical Action is 0 and Jump 5 (the name
  table at 0x3f2be0). In `FUN_00594cf0` (decomp 453187-453243) Action state 3 calls the controller's `vtbl[0x78]` =
  `FUN_00592d50`, whose bit 4 (decomp 452182) sets `m_action_climb` (0x105e bit 1; reCOM `zseal.h:729`) and a latch the
  next tick's `FUN_00550ef0` (418120-418155) turns into `FUN_005b4b40` (469562), which re-checks the facing, calls
  `FUN_005b2620` and zeroes the velocity. With Jump and Action on one button (the "Goldeneye" config, `FUN_002c63d0`) a
  press jumps only if the stick moves or no action is offered.
- **The icon.** `FUN_00593500` (decomp 452227, every frame through the HUD, 73390) sets bit 2 of the action mask
  `+0xed0` (`FUN_00544ca0(actor, 2, 1)`) when `FUN_0059d980` finds a climb of type 3, 4, 1 or 5 -- **also while
  airborne** (0x105e bit 5, `FUN_00587f50` / `f10`): that is the jump-grab's icon. The bitmap is `action_climb.tif`,
  entry 2 "CLIMB" (0x3e4e00) of the texture set `0x45c3c0` (`FUN_0021ded0`, decomp 73549, 73614-73621); on a ladder
  entry 0x10 "LADDER SLIDE" is `action_slide.tif`. Both are in `RUN\COMMON\HUD_TXR.ZED` with `HUD_PAL.ZED` [data].
  The panel is centred at x 306 of 640, half-width 25, y 365-415 of 448 (`DAT_003dc628/630/640`, `DAT_0040c160`
  decomp 327763), its tint pulsing base + t x delta at rate 5 (`FUN_0021f120`, 73840).
- **The jump-grab.** `h` is from the airborne y, so a jump brings a ledge up to 36 into the table's 32 while the
  contact holds; the press can come any time the icon shows. No exact window figure exists: it is the table and the
  contact.

### 3.5 The steer and the move [read]

`FUN_005b2d20` (decomp 439017, from `FUN_0057a330`) steers the actor until `R x refPt` lands on the target (the contact
on the top edge kept 3 from its ends, or the edge's midpoint, `FUN_005b3a60`): at most 30 a second on each axis and
4.712 radians a second of turn, stopping at facing > 0.993 and inside 1, or after 46 ticks, abandoning past 30. Extra
offsets: "Stand -> Hang" (0, 11.78, -2.42), "Climb over" (0, -0.29, -2.42), "Step up" `refPt.y` + 1.

**Round 4 (2026-09-29, the owner's "reached far above the ledge"): the steer is vertical too** [read]. `FUN_005b2d20`
(decomp 468517-468748, called from `FUN_0057a330` while the steer record lives, i.e. as the clip plays) sets a velocity
on **all three** axes, each clamped to +-30 a second: the target (`+0x8c`, whose y `FUN_005b1a10` copies from the
contact polygon's top point, 467887) less the actor's position, its root (`vtbl+0x88`) and the turned `refPt`. Under a
`UseVelY` clip `FUN_0059afd0` holds the root at most 11.487 over the actor (456455-456460), so the body is lifted or
lowered by `top - (feet + 11.487 + refPt.y)` -- the clip's hands meet the ledge whatever the height, the clip is never
stretched to it. The viewer had only the horizontal steer and spread the height mismatch over the rise, so at the pull
the hands were +2.2 over a 10.5 ledge, -2.4 under Frostfire's 18.96 crates, -6.7 under a 27.5 ledge, and **+5.9 over
Frostfire's 30 containers while hanging** (the hang drawn on "Hang -> Climb"'s 18.14 root, not the held one). Now
`ClipPath`'s `lift` applies that shift from the clip's start at 30 a second and the hang holds the body where "Stand ->
Hang" left it: at the pull 0 to -0.1 for the crate, to -1.7 for the medium (the clips' own grab), -0.88 hanging at
28.5-31.5 (`test/traversalBody.test.ts`). A crate under 13 lowers the body: at 10.5 the soles go ~1 under the floor for
the steer's first ticks (gravity is suspended through these clips, `FUN_005af930` 466760; whether the game's collider
stops the actor there is not read).

### 3.6 Climbables for the tests [data]

`appflags` 4 is on 20 maps (MP2 359 polygons, MP12 151, MP6 89, MP1 68, MP81 62, MP61 57 ...), 5 on MP1 (100), MP6
(8), MP81 (3). Frostfire's, pinned by the tests: the crate `worldmodel/crates1/prop02` at x 922.8-940.6, z 761-778.1,
top 111.85 (h 11.9: "Climb crate", approached from z 790 at x 938, clear of the 19-tall `prop01` beside it); the
container `container_blue01` at x 680-720, z 640-680, top 130 (h 30: the hang). MP6's `crate05/mp6_justbox1` (13 tall,
`appflags` 5) is a climb-over; `wall_low3` / `wall_high2` (`appflags` 4, 29.5-30) are hangs.

### 3.7 The hang, as the game plays it (round 3) [read]

The state-4 handler is `FUN_00584390` (decomp 443780; `FUN_00581c10` 442607 only picks the exit clip): the stick at
rest (0.03) holds the hang with no timer; ahead climbs ("Hang -> Climb", 443810); any other push -- back or aside --
lets go ("Hang jump down", 443830). The jump latch lets go (`FUN_00581dc0(a, -1)`, 418136-418138). A stance button and the
Action do nothing to the hang: the stance is a request, asked once the climb is over or he has landed (HS-093, 2026-12-22,
research 313 section 8.25; reading, pending review; *was*: "as does an action with nothing offered (451991-451994); a stance
button climbs on stand and lets go on crouch or prone (`FUN_00581ed0` 442695-442732, 418877-418906)" -- the first is not
live for a living local player and the gate refuses the second in state 4). "Hang jump down" (0x24, `seal_hang_jumpdown`, 1.5 s) is **not** gravity-suspended
(466760-466790): `FUN_0059afd0` (456390-456395) takes the height from the clip's root only for its first 0.2 -- the push,
the root 18.82 up to 21.30 by key 7 and back from the wall -- and from the fall after; the clip plays on through it.
The viewer runs that (`hangDown`, `hangDropFall`). *HANG-DROP-RISE (2026-11-24; reading, pending review):* its drawn root keeps the hang's height over the feet through the push and the fall (`HANG_DROP_ROOT_READING`, section 7.2) -- it stood 12 over where the body hung before, the port's own arithmetic. "Ledge -> Hang backwards", "Hop down forward / backwards": **nothing
in this ELF plays them** (0x25 only on a branch no caller takes, 442360; 0x26 never; 0x2b only tested, 418310); no
climb down is offered at a ledge.

### 3.8 The climb's facing, and the owner's "turned around and climbed the wrong way" (round 6, 2026-09-29) [read, viewer]

**The game's rule** [read]. The facing is the body's, never the stick's or the camera's apart from it (in SOCOM II the
look's yaw is the body's): the offer `FUN_005b3ce0` takes the actor matrix's third row, horizontal
(`*(actor+0x28) + 0x20`, `+0x28`, decomp 469213-469218), dots it with the contact's normal and wants >= 0.3
(section 3.2); no forward probe picks the wall (section 3.1: the contact is the move solver's). So **walking backwards
or strafing into a box offers nothing** (the facing is 180 or 90 degrees off), and neither does a look more than 72.5
degrees away. On the press, `FUN_005b2620` hands the contact's normal (`pfVar13 + 4`, 468504) to `FUN_005b1a10`, which
stores it **negated** at the steer record's `+0x7c` (467938-467946): the facing to reach is into the wall, the
polygon's, not the probe's or the stick's. `FUN_005b2d20` (468637-468680) turns to it by vectors: the target facing
brought into the actor's frame by the rotation's conjugate (`FUN_00306fd0` with `-q.xyz`), `acos` of its dot with the
frame's forward (`DAT_003f6500`) over the tick's time, clamped to 4.712 a second, its sign from the cross product's y
(`FUN_001bfc78`; `fStack_ec < 0` negates it). **The turn is always the short way** -- there is no angle to wrap.

**The viewer's fault** [viewer, measured]. `align` and the ladder head's `mountTop` took the turn as
`((want - yaw + 540) % 360) - 180`. JavaScript's `%` keeps the dividend's sign, so for a yaw more than 540 over `want`
the result is -180 or under: the SEAL spun the long way. The page's camera yaw is never wrapped (`camera.ts` adds the
mouse's turn to it; only the net command quantises it to 0..360, so an online mover never saw it), so two turns to the
left were enough. At 4.5 degrees a tick, `FUN_005b2d20`'s 46 ticks ran out mid-spin and the clip played with the body
off the ledge while the feet went onto it. Frostfire's crate `crates1/prop02`, its west face (x 922.8; the plan's yaw
-90), approached head on at yaw 630 (-90 two turns round): **153.0 degrees off the clip's travel as it started, the
body's facing against the feet's travel -0.89 at worst, the feet 0.92 short of the head-on end**; at yaw 700 on a
synthetic 12 crate 133 degrees off. Every other approach was already right: head on 0 degrees; 30 and 60 degrees
either side turned the short way and climbed (0 off); backwards, strafing either way and 85 degrees off offered
nothing (the facing test); the south face's inside corner with `prop01` (x 916.6-934.4, z 778.1-795.2, 18.96 tall) and
the north-west outside corner climbed whichever face the contact held, facing it; standing against it then pressing,
the same. The ladder head at yaw 720 played a needless full-circle "180" before a mount that wanted no turn.

**The oblique climb: settled against a capture of the original** (2026-11-04; SEGMENT-BODY part 2, `agent/segment-body`;
the weapon line built, reading, pending review) [capture; read; viewer, measured]. *Was:* "two readings, unsettled
(parity clause 7)".
- **The capture** (proven: a capture of the original running; ac, PCSX2 r0004 alone, offline, 2026-11-04 08:31-08:43Z,
  `agent-mail/evidence/eph-hunt-2026-11-01/segment-body/climb-angle/RESULTS.md`, two trials a case): M51
  `worldmodel/guardwall/g19733`'s south face (plane 0.983 x - 0.184 z = 3162.3, 14 over the floor), from slot 18 at
  (3826.5, -182.91, 3175.3), walked in at stick 0.5. The original offers CLIMB at 0, +-15, +-30 and +-60 degrees and on
  the crouch walk at 30, and every press climbed. Standing still 15 out it offers at 0 to +-30 before any walk; at +-60
  the offer comes on during the walk-in, the contact word set with the feet 10.4-11.0 from the plane and the offer a
  frame later; the offer drops while the body slides along the face and returns once it stands; facing away clears the
  contact word `+0x10ac`.
- **What forms the contact: the weapon line** (s3.1). `FUN_0054d9a0` clears the slot `actor+0x1140..+0x115c` as the
  tick begins (D:L416434) and fills it from one level segment (D:L416630-416687): from the feet raised by the skeleton
  root's height (`FUN_0054e8f0` D:L416877-416880), along the facing (the matrix row +0x20 negated, D:L416886-416891),
  2 x the held weapon model's x extent long (D:L416892-416902) plus the tick's displacement (D:L416904), level
  (D:L416905); the nearest polygon crossed that is not VOLUMETRIC or LIQUID, at any slope (D:L416644-416672); only with
  no slide speed (D:L416634), a weapon held (D:L416869-416870) whose model's `aimpoint` (`+0x14ac`, D:L416874) and
  `firepoint` (`+0x14bc`, D:L416882) nodes were found at the mount (the body's slot +100, research 202 s3.10; both on
  every firearm's model, `weaponLine.test.ts`), outside the turret set (D:L416635) and for a body whose controller's
  vtable +0x2c answers (D:L416630-416633). `FUN_005483d0` copies the slot into the contact when none of the
  segment records hits (D:L413618-413671): when no contact is held, or the slot climbs or is a ladder
  (D:L413627-413645); else when the held one does not climb (D:L413646-413657); else when the feet are more than 24 from
  it (D:L413658-413668); such a tick runs no drop check.
- **The slot is the contact** (proven: a memory read of the original running; ac, r0004, 2026-11-04 09:16Z,
  `climb-angle/WEAPON-LINE.md` section 4): in the still frame facing square, CLIMB on, `+0x1140..+0x115c` and
  `+0x1090..+0x10ac` hold the same eight words -- the point (3811.99, -171.464, 3178.99) on the face's plane, the
  polygon, the normal (0.983, 0, -0.184), the set word.
- **The kit held** (fresh review 1's F1, part 4): the length is the held weapon's -- the kit entry the hand byte `+0xf79`
  picks (D:L416869-416870). The room's body takes its kit's two firearm models at each spawn and at a pickup
  (`./loadout` `heldWeaponModels`, by `slotModel`, into `Walker.heldModels`; match `room.ts` `spawn`, `worldDrops.ts`
  `take`), the page's at its `spawnKit` and `takeKit` (`WalkMode.setHeldModels`, carried to every mover the walk makes).
  An MP5 casts 16.0, a Barrett 28.5052 (match `weaponLineKit.test.ts`). With an item up the port keeps the firearm's
  model (`WEAPON_LINE_ITEM_MODEL_READING`: by the body's mount). A pickup's kit reaches the page when the room's `kit` event does, a
  few ticks after the room's body took it.
- **The length** (`./weaponLine` `WEAPON_LINE_LENGTH_READING`, s7.2): `|b[3] - b[0]|` of the held model's +0x40 bounds
  through `FUN_001b3620` (D:L416901), twice (D:L416902). `FUN_0054e8f0` takes `FUN_00541510(+100)`'s bounds instead
  only when bit 6 (0x40) of the model's byte +0x5f is set -- the byte shifted left 57 and tested for sign (D:L416894) --
  not bit 7 as ac's note and the investigator's read first had it (6d's correction, ibid.): the M4A1 SD's byte is 0x80,
  so its own bounds, x -3.679799 to 7.785366: **22.930, proven** (the RDRAM read), inside the capture's 22.5-23.4
  bracket for the reach. The runtime model is the weapon's `WEAP_GEO` root (its `nparams` bbox at +0x40 and flag word at
  +0x5c read the same off the disc, the word 0x80800055 against RDRAM's 0x80800855); every one of the 59 models'
  lengths is a reading of the disc's bounds, and none sets bit 6 (`weaponLine.test.ts`).
- **The height**: `*(+0x2e8)` is the `skel_root` part (research 180 s1.3) and its `+4` the root's height -- a field's
  offset, not 4 added: the capture's stored point sat 11.486 over the feet (-171.464 against -182.95), the port's
  standing root is 11.484 (`STANCE.stand.rootY`, the console dump's). The port casts from the stance's root
  (`rootY(posture)`), not the posed root of a clip in play [reading: the stance's idle root].
- **Built**: `Walker.weaponLine` (cast before `resolveSegments`' records, on the unresolved displacement),
  `Walker.storeContact` (the slot branch; and the corner drop over the records' own hits, D:L413864-413901, moved there
  from the climb's `cornerDrop`), `Walker.storedContact`, and `Traversal.keepContact` reading that one contact on the
  segment arm (the original's one `+0x1090`; *was:* a second contact of the port's from the walk's centre and head-line
  hits). The climb still asks `FUN_005b3890`'s drop every tick (`Walker.holdContact`; the named departure of research 281
  s4.1). Held by `weaponLine.test.ts`: the capture-scored dev-disc spec on M51 g19733 -- (i) still 15 out, offered square
  and at +-30, not at +-60; (ii) walked in at +-60, the offer comes on with the feet 11.05 from the plane (the band 9.5 to
  11.5); (iii) the closest approach at +-30 and +-60 within the capture's range (6.41; 6.19-6.20) -- and a synthetic twin
  with no disc; and by `climbFacing.test.ts` (d) and (f), staged as the capture (walk, stop, press).
- **Owed, LATER 681**: walked in square the port's segment body stops a whole step short of the crossing, 5.66 from the
  plane at stick 0.5, where the original closes to 5.34-5.40 (`weaponLine.test.ts`'s `it.fails`); the weapon line plays
  no part.
- **Owed, LATER 682**: the line keeps any slope, so run straight up Frostfire's 26.6-degree rail ramp it stores the
  ramp's own floor 23 ahead and the running jump is refused (`walk.test.ts`'s rail-ramp case held as `it.fails`);
  `FUN_0031e160` queries floors too (`WEAPON_LINE_POLYGON_SET_READING`: the movement set exactly, read 2026-11-23).
- **The rejected reading** (kept with its evidence): "only hits on the first two segment records -- the centre and the
  head line -- can become the stored contact (`FUN_005483d0`, D:L413823-413848) ... for a walk-in at an angle theta the
  leading side line reaches the face first once tan(theta) > 0.49/4.2, about 6.7 degrees: the centre never meets it,
  nothing becomes the contact, and no climb is offered. A still body keeps a contact it already holds (the moving test
  D:L413459-413461; only a moving body with no hit re-checks it, `FUN_005b3890`, D:L468975-469012)". Its record geometry
  stands -- the side lines do take the move, and the stop distances they give (6.4 at 30, 6.2 at 60) are the capture's
  -- but the contact has the second source it left out, so "no offer past about 6.7 degrees" is contradicted by the
  capture. "A still body keeps a contact it already holds" is re-filed: a still body forms one through the weapon line,
  and turning away clears it in the original; which code clears it on a still turn is unread (perhaps the turn's root
  motion makes it a moving tick, D:L413459-413461; low confidence).
- **Open: the offer's direction test** (a named departure, reading, pending review). The offer `FUN_005b3ce0` tests the
  facing only (>= 0.3, D:L469243) -- no direction from the contact. The press `FUN_005b2620` tests the direction between
  the contact and `actor+0x2bc` (D:L468360-468366, the 0.3 at D:L468416), and `+0x2bc` is the feet where the slot was
  stored (D:L413637-413639) or the record branch's `iStack_38` (D:L413904-413906), unread. The port's `planClimb` takes
  the press's test against the feet as they are, for the offer and the press alike; left as it is until that point is
  read -- with contacts up to 23 out it can end a 60-degree slide's offer before the original's 24.
- **Consequences, the reading's** (pending review): ~~the running jump wants no stored contact (`FUN_0057e1b0`
  D:L440815-440819), so a running jump pressed within the line's reach of a face ahead is the standing jump~~ --
  **rejected 2026-11-04 by ac's r0004 jump-near-wall capture** (the running jump launched 17.43 out with `+0x10ac` set
  and CLIMB offered, carrying 64.5 u at 62.3 u/s; `JUMP_CONTACT_PROVEN` 'none', research 217 s2.9; the r0001 branch kept
  there as the rejected reading): the running jump reads only the speed, so the jump-grab is pressed 16 out again
  (`traversal.test.ts`), the 40-tall app-4 crate climbs again (`botClimbNavigation.test.ts`, LATER 683 closed) and
  Frostfire's rail ramp lands (LATER 682 closed); in an inside corner where
  only the side records meet the faces, the contact the line stored on the way in holds and the climb is offered
  (`traversal.test.ts` C2 at 30 and 90); at an outside corner walked in on its edge the moving side record's crossing of
  the end face clears the contact (no `'span'` question for a crossing; `CORNER_HITS_READING` stays the disc arm's);
  Frostfire's box from x 938 (LATER 680) stays without an offer -- the -x side record meets `prop01` on every moving
  tick from z 801.1, where the body is held, and still there the line's 22.93 ends 0.1 short of `prop02`'s face.
- **Readings and placeholders** (s7.2): `WEAPON_LINE_ONE_SIDED_READING` (the line's query is one-sided for the hull; no
  hull node two-sided: read 2026-11-23 at r0004 0x2ef7a0, r0001 `FUN_002d2890` D:L174831-174837 / D:L174845-174862), `WEAPON_LINE_POLYGON_SET_READING` (the movement set exactly, floors in: LATER 682),
  `WEAPON_LINE_BODIES_PLACEHOLDER` (whether the line meets other actors' bone boxes; the port walks the hull only),
  `WEAPON_LINE_ITEM_MODEL_READING` (the line's model by the body's mount: firearm with any item up, the launcher's with a
  launcher up -- none without a firepoint node, `WEAPON_LINE_NO_FIREPOINT` -- none after a launcher then an item; read
  2026-11-23); the reading `WEAPON_LINE_BOTS_READING` (the bots
  cast none: the AI controller's +0x2c answers 0).

**The fix**: `shortTurn(from, to)` (`traversal.ts`), the signed short turn in [-180, 180) for any winding, in `align`
and `mountTop`. After it every approach above starts the clip within the steer's 6.8 degrees (0 measured), the feet end
where the head-on climb's do, and the ladder head at any winding mounts straight. The mover stays deterministic (plain
arithmetic on the same yaw; the server's is the quantised command's). Pinned in `test/climbFacing.test.ts` (Frostfire,
and a synthetic box and ladder that run without the disc).

**The yaw's one arithmetic** (round 6, `yaw.ts`) [read, viewer]. The game's facing is the actor's rotation (the
quaternion `piVar10[0x14..0x17]`, 468642-468645), so it has no winding; the viewer's degrees are kept equivalent by two
functions and nothing else: `shortTurn` (above, moved from `traversal.ts`) for every difference of two yaws -- the look
rate (`main.ts` `gunFrame`, the server's `ShotCone`), the turn rate (`walk.ts`), the snapshot interpolation
(`net/client.ts`), the room's idle test (`room.ts`, which read 0.1 -> 359.9 as a 359.8 turn) -- and `wrapYaw`, the
canonical [0, 360) the wire already reads a yaw back in (`net/codec` u16 a turn), for every stored yaw: the page camera
(`camera.ts`, radians [0, 2 pi) at each write), the mover's look (`walk.ts`), the play snapshot (`moverSnapshot`), the
spawn's facing and the bots. Spun two turns either way the walk gives the same look, aim, round, command bytes and climb
as never turned (`test/yawWinding.test.ts`).

## 4. The peek

### 4.1 Input and conditions [read]

`FUN_00594cf0` (decomp 453431-453457) resets the peek byte `seal+0x375` to 2 (none) each frame; it is 1 (right) while
pad button 5 is held past 0.03 of its pressure 0x14, 0xFF (left) for button 7 / pressure 0x15 -- libpad2's **d-pad
right and left** (the game's packer pairs them, decomp 179819-179861; 0xc Triangle, 10 L1, 0xb R1, 8 L2, 9 R2).
Held, not toggled; on or off, not analogue. Blocked while Triangle is held, dead (state 8), or when the side ray
`FUN_00596d60` hits (9.5 right, `0x41180000`; 7.8375 left, `0x40facccd`; at `min(8, ...)`), or when
`FUN_005b4340(seal, 1)` fails (state 0-3, grounded, not carrying, not in a jump or a landing clip: ids 8/9
`FUN_00587f50`, 10/11 `FUN_00587f10`, 469348-469349, and "Jump", 469353). `FUN_0057d810` (decomp 440451-440530) plays "Peek left/right" (0x1d/0x1e), "Crouch peek left/right" (0x1f/0x20) or "Prone peek left/right"
and sets state 3; the release goes through `FUN_0057dc80` (440560). **No locomotion in state 3**
(`FUN_005870e0`: `case 3: case 8: break`, decomp 445166-445175). *Was:* "the start wants a still SEAL (`FUN_00587c20`,
read as such)" -- a misreading, re-filed by LEAN-WHILE-MOVING below. The web (review 2, M-1): `FUN_005b4340(seal, 1)` (469321-469346) takes the peek only in states 0-3
and, outside state 3, only while `FUN_00587c20` says the action on top gives way -- `Walker.actionInterruptible`, never
a knock's fall or a death landing -- and the hold (the kit's one-shot) refuses it; the dead never peek (453432,
418606-418611). A peek started over an action that gives way ends it (`PEEK_CUTS_ACTION_READING`, section 7.2).
Review 3 (A1): `FUN_00587f10` is not a reload test. It is `FUN_00577e40` (437396-437411, the top clip's id at
`actor+0x534`) on ids 10 and 11, `Jump land` and `Jump land hard` (research 80 section 1), which `FUN_005af590` pushes
(466663-466694). `FUN_00587f50` is the same test on ids 8 and 9. The peek is refused for the whole of a landing clip,
whatever its `NoInterrupt` (`Walker.leanRefused`). The gate runs every frame the button is held (453938). For a SEAL
already in state 3 it skips `FUN_00587c20` (`state == 3 ||`, 469345), so a hold taken from the peek (the lean's toss,
section 4.4) leaves the peek held, and the toss's clock runs under it (`Walker.runHold`). A still reload taken mid-peek
is left the same way: the original pops nothing for it in state 3 (research 217 §3.2, PF-20's review).
Review 4: only `FUN_00587c20` is skipped in state 3; the ground, jump and landing tests (469347-469353) follow the
short-circuit and run for a SEAL already peeking, every frame (`Walker.leanRefused`). A jump press while peeking is
refused: the lean clip is the stack's top, held on its last key and not looped (section 1's table), and `FUN_0057e1b0`
(440776-440867) jumps only over a looped top (`FUN_005551a0(top+0x28, 0x40)`; `TickDriver.topOneShot`). A stance press
pops the stack, the lean with it (442452-442467, 442559-442575, 442582-442598), so the SEAL leaves state 3; until PF-20
the web then played the stance's transition; since 2026-10-05 the press ends the peek with no transition and the
stance kept, the held lean peeking again the next tick (research 217 §3.1; `PEEK_STANCE_ENDS_PEEK_READING`).

LEAN-WHILE-MOVING (LATER 1617; v0.4.33, 2026-11-27; a player's report relayed by the owner). **The start
has no stick or velocity test.** *Measured on the original* (the behaviour; capture LEAN-MOVE-r0004, record 5cabfa5a,
PC 3, 24 of 24 trials: walk, run, crouch-walk and a standing control; not yet capture-scored, so not proven) starts the lean on the press frame with the stick still held --
`+0x174` to 3, action 29 left / 30 right (31 / 32 crouched) -- the speed falls below 0.5 within 0-7 frames and stays 0
until the release, and the feet make the standing control's small lean shift. *Reading* (the code, re-read at the
source by the fresh review of 6f9e2f996b): r0001 `FUN_00594cf0` (D:L453431-453458) reads the d-pad lean and asks the
side ray `FUN_00596d60` (D:L453922-453975) and `FUN_005b4340` (D:L469321-469400), whose `FUN_00587c20`
(D:L445514-445576) tests whether the action on top gives way -- no velocity or stick; `FUN_0057d810`
(D:L440437-440530) pushes the lean clip and sets state 3. *Reading* (r0004, ATLAS atlas-waves; RE-READ at the source by a
non-author, atlas-parity, 2026-11-27, which CONFIRMS: no stick or velocity test, posture 3 picks no movement clip, prone may start
the peek while crawling -- atlas-local/scratch/lean-move-2nd/review.md):
CSealCtrl::PreTick `FUN_0059a6e0` (D4:L494368-494398) runs the side test `FUN_0059c800` and
CanStartAction `FUN_005ba680` (D4:L510703-510750) -- neither reads the stick or the body's velocity; UpdatePeek
`FUN_005829f0` (D4:L480999-481031) plays the peek clip and sets posture 3; SealAnim `FUN_0058c710` (D4:L485835-485837)
picks no movement clip in posture 3. The web's `Traversal.leanTick` refused a press unless the stick sat in the dead
zone (an uncited "a peek starts from a SEAL standing still", older than the 2026-10-02 layout move); since this task a
stick-held press peeks and cuts the walk on its tick, as the held peek already did (`peekWhileMoving.test.ts`). The
room runs the same `Traversal` (match `room.ts` imports it), so the page and the room agree. The stop's timing is named:
the original falls below 0.5 within 0-7 frames (its blend out of the walk, unread) and the web zeroes the velocity on
the press tick, `LEAN_START_STOP_TICKS_READING` = 0 (section 7.2).
*r0004 (L50, 2026-11-28):* PreTick `FUN_0059a6e0` writes the lean request `+0x375` only while IsReloading (r0004 0x5ad790,
the twin of r0001 `FUN_005a7ab0`) answers 0 (D4:L494382-494385, D4:L494396-494399), where r0001 writes it whatever the
reload (D:L453445, D:L453456): no peek starts during a reload, still or moving (`LEAN_RELOAD_GATE_READING`, section 7.2;
reading + measured on one console (a PC run, capture LEAN-RELOAD-r0004), pending review; not capture-scored).
*L50 fold (the fable review, 2026-11-28):* IsReloading is narrower than the reload lock (F1): the kit's timer
(`FUN_005c2400`, `kit+0x820 > 0`, D:L477156-477159), thirteen stack-top reload ids and two overlays only, `Moving rifle
reload` / `Moving pistol reload` (`DAT_003deb70` / `DAT_003deb68`, D:L462548-462553) -- so a moving shotgun reload or pump
(`DAT_003df0b0` / `DAT_003df0d0`) past the timer refuses no peek (`./reloadClip` `isReloadingClip`, page and room). A peek
already held when IsReloading begins to answer was kept until 2026-12-22 (the re-review's R1-R3: a choice between readings
not ruled, so PLAN-2 s.8's default stood); *superseded by HS-059 part 1, below.*
*Open after HS-059's two reviews (2026-12-23; for after the 29 December release, none of them built):* (1) with NO spare magazine,
R or the last shell on the 870, the Spas 12 and the JACKHAMMER drops the lean in the original, for the timer is armed
whatever is left; the port arms none and keeps it (LATER 3535). (2) Page and room can differ briefly around a bolt's or a
pump's shot with the lean held: a round the room refuses drops the lean on the page alone; the room's lean comes back about
two commands before the page's; with the stick held too, a small correction of the position may follow. How many corrections
such a player gets is not measured. (3) `Fire.kitTimer` keeps the newest timer's window alone, so a re-run of commands older
than it could lean otherwise (not settled).
*The held peek under the kit's timer (HS-059 part 1, 2026-12-22; r0004, reading, pending review; the owner's word is H506:
"a bolt or pump shot, or a shotgun reload, drops the player out of a held lean and back in").* Reading (c) is now the
port's. PreTick `FUN_0059a6e0` resets the request `+0x375` to 2 each frame and writes a side only while IsReloading
(`FUN_005ad790` D4:L503576-503631) answers 0 (D4:L494367-494399); the peek's update `FUN_005829f0` (called D4:L457314) pops
the stack in state 3 at request 2 while a lean id is on top (D4:L480974-480991). So a held peek ends on a frame that starts
with the kit's timer (`FUN_005c98d0` D4:L519157-519163) above 0 and no reload's or pump's clip pushed, and the held key leans
again once timer and clip are over. WHEN the timer is seen: the countdown (`FUN_005c7ce0` D4:L518305-518325) runs before the
fire (D4:L518390, D4:L518405), so a shot's timer (`FUN_005ca780` D4:L521393-521414) always lives to the next PreTick, the
870's 0.01 s among them (a reading of its own: no recording); R is read after the lean in PreTick (D4:L494403-494407) and
before that frame's countdown, so a 0.01 s `ReloadDelay` is spent unseen and the lean is kept -- on the code's order, not on
a recording. Drops: a shot of the M40A1 (0.5 s), the M87ELR (0.5 s) or the 870 (0.01 s); R on the 870 (1 s), the Spas 12 or
the JACKHAMMER (0.5 s). r0001 keeps the lean (no gate, D:L453445, D:L453456). In the port: `Walker.kitTimer`, asked by
`peekHeld` for the page (`Fire.kitTimer`, dated by the walk's commands) and the room (`shotTimerUntil`, at least one
command; the press's window).
A shotgun's LAST shell arms its `ReloadDelay` through its later pellets (the shell spent on the first, D4:L517311-517328;
the count then 0, D4:L521367-521371, D4:L521389-521391): a shotgun reload, so the lean drops while the port's timer runs. A
DIFFERENCE KEPT for now: the port arms that last-shell timer only with a spare magazine to take (`fireCore.ts`
`reloadable`); the original has no such condition. An ordinary gun's last round arms NO timer: the count is asked at the
call (D4:L517307), before the spend (D4:L517325), and reads 1; the automatic reload is the dry branch's, its clip at once
(D4:L518332-518403) -- kept, as built. UNKNOWN: what is drawn when an empty gun's automatic reload starts during a held
lean; an r0004 recording settles it.
NOT built, a reading (one reader, 2026-12-22): a launched round's timer would drop the lean too -- the M203's, the F2000's
and the M79's 0.5 s with two or more rounds in the magazine before the shot, the RPG-7's 1 s at every round
(D4:L521393-521415); none on the MGL (D4:L521394) or the LAW. Kept as before by a condition each: the page's `launch` opens
no window (`Fire.kitTimer`), the room's launch leaves `shotTimerUntil` unset.
UNREAD: where the top entry's flag 0x10, which the pop asks beside a clear 0x20, is set on the lean's play; if it means the
lean-in has played out, a peek still leaning in would not drop. Settles it all: a recording on r0004 of a held lean through
a shot of the 870, of the M40A1 and an M203 round, an M4A1 emptied on auto, and R on the Spas 12 and the M4A1, `+0x174` and
`+0x375` each frame.
Both readings, for the owner: (a) kept (the default until HS-059 part 1; the port is now at (c)) -- `FUN_005a82e0` pushes a still reload over the lean and pops
nothing (D:L462925-462928); (c) per case -- r0001 `FUN_0057d810` D:L440457-440465 ends a state-3 peek on the request's 2
only while a lean id (0x1d-0x20, `DAT_003deb00` / `DAT_003deb08`) is the top, and pops nothing once a still reload clip
is: the drop happens only under the kit's timer with the lean still on top -- a long reload delay (the Spas 12, the
JACKHAMMER, the 870) or a bolt's / pump's after-shot timer (a shot from the peek; its still pump then keeps a new start
refused) -- and the default 0.01 s `ReloadDelay` puts the reload on top at once. Owed: a capture on r0004 of R pressed
mid-peek (standing, crouched), a long-delay shotgun, and a bolt's and a pump's shot from a peek. The held key peeks again on the tick that reads the reload over; the capture's
one-row lag after the reload's end (+0.0334 s, LEAN-RELOAD-r0004) is NOT pinned by a test -- the port peeks on the first
tick that reads it over, and the lag is owed to the capture's scoring (F5).
*LATER 1801 (2026-11-29; reading, pending review):* a reload the room learns late (the lean key on R's own command or within `FIRE_ARRIVAL_JITTER_TICKS` of it, the reload's text arriving after) now ends the peek the room started at or after R's command (`Room.reload`, `Traversal.endPeek`; r0004 writes no lean request under IsReloading, D4:L494382-494385, the atlas's read), as the page, which knew its R, refused it; a peek begun before R's command stays the kept one. Only a reload the page's gate counts ends it (`reloadCounted`: a moving shotgun reload is not IsReloading, L50 fold F1, so the page keeps that peek and the room does too; the review's P1). What the end cannot undo (the review's P3): the 1-4 commands the room ran under the wrongly started peek -- the stick zeroed while the page walked on, and `yieldAction` under `PEEK_CUTS_ACTION_READING` (a get-up it stood) -- so a moving player is still corrected, by a few ticks of position rather than a reload's lean.
*W13 G3 (the atlas G3-control-zanim read, a fresh non-author read, reading pending review; 2026-11-28):* G3-2 bears
on the kept-peek default above: at r0004 the side is set only when IsReloading answers NO, with no ClearPeek then
(D4:L494382 / D4:L494396, not re-read here) -- a reload under a held peek writes no ClearPeek from this read, only the
request's 2. G3-4: the d-pad's LEFT (info 7) is read first and decides alone -- its pressure (info 21) over 0.03 and the
7.8375 ray give 0xff, else ClearPeek (`FUN_0057dc80`); the RIGHT (info 5, pressure 20, reach 9.5) is read only while
the left is up (r0001 `FUN_00594cf0` D:L453435-453456; r0004 D4:L494372-494400, not re-read here): both down is the
left peek, in both builds. The page asked no peek with both down (`TraversalPage.padLanes`, the keys' Q / E the
same) -- wrong in both builds; since G3-4 the page reads the left first (`TraversalPage.input`; the keys and the pad as
one d-pad, a browser adaptation), and the room already did (`MoverSim.prepare`: `LeanLeft` before `LeanRight`). G3-3:
no side is read while the body is dead, while info 12 (Triangle, inferred from the profile's order) is down (r0001 `FUN_001bda78(.., 0xc)`, the pad's
info-down test, D:L453433), or while
Action's slot 0 is held past its press frame (state 2) (r0001 D:L453432-453434, `bVar3` D:L453188-453199; r0004
D4:L494369-494371, not re-read here) -- the port wrong in both builds; since G3-3 the page reads no side then
(`PEEK_TRIANGLE_ACTION_GATE_READING`, section 7.2), so a held peek ends while the stance button is down or Action held,
and a stance press from the stance button peeks again only after the button's release (`PEEK_REPUSH_KEY_READING`'s
re-peek, research 217 s3.1, now waits for it). The room takes the lean from the command's bits, the page's gated side.
Owed (the read's capture cells): a held peek with Triangle pressed lightly (pressure under 0.3, then let go) and with
Action held; both d-pad sides beside an open wall; `+0x375` per frame.
*The stance-tap knock-on (the fable review's G2, 2026-11-28; reading, pending review):* the stance block
(`FUN_00594cf0` D:L453331-453430) runs before the lean block in the same update, and a LIGHT press is decided only on
the first frame the pressure falls below its peak (D:L453343-453344; the peak under 0.3, D:L453351) -- for every frame
before it raw Triangle is down and the G3-3 gate reads no side (D:L453432-453434), so the peek is asked to end at least
one frame before the tap's stance request. On the page a light tap, the keyboard's C (or Ctrl), the touch C or the
digital pad's timed hold under a held peek now ends the peek at the press and then plays a NORMAL stance change; 'no
transition, the stance kept' (`PEEK_STANCE_ENDS_PEEK_READING`, above) holds only for a press decided while the peek is
still on (a pressure pad's full press on its press frame). NOT settled: r0001 `FUN_0057d810` (D:L440451-440468) ends a
state-3 peek on the request's 2 only once the top's flags allow (`FUN_005551a0` on the top's `+0x28`: 0x10 set, 0x20
clear), where the port ends it on the first tick that reads no side (`Traversal.leanTick`); the read's G3-3 capture
cell (Triangle pressed lightly, then released, `+0x375` per frame) settles it. Ruling PF.R39
(`socomlegacy/docs/plans/2026-10-04-three-maps-and-feel.md`, '## Rulings', line 153) is contradicted in part: its re-peek
the next tick from the held key no longer holds for a stance-button press, and its 'no transition, stance kept' only
for a press decided with the peek on. The controller's ruling on PF.R39 is pending; the ruling is not edited here.

LATER 1802, the kit-step frame (2026-11-30; reading, pending capture L1802-PEEK-UNDER-SHOT, pilot/CAPTURE-SPEC-1802-peek-under-shot.md; filed on next as docs only while 1802 stays unmerged, v0.4.35, the main controller's R108): two readings stand. ORDER, read at r0004: within one game frame the lean is asked in the body pre-tick (scheduler priority 1.0, D4:L55738-55745; FUN_00557080 -> CSealCtrl::PreTick FUN_0059a6e0 at D4:L457228, which resets the request +0x375 to 2 at D4:L494367 and writes 1 / -1 only when IsReloading FUN_005ad790 = 0, D4:L494382-494399; the peek update FUN_005829f0 at D4:L457314), before the round and its after-shot lock in PrePostTick (6.0; FUN_00555800 -> the kit tick FUN_005c7ce0 D4:L456598 -> HandleFireWeapon FUN_005c5550 D4:L518390 / :518405 -> CZKit::Fire FUN_005cc9d0 D4:L517307 -> the timer FUN_005ca780 D4:L521413); r0001 the same order (D:L418526, D:L418610, D:L417907). So a lean first pressed in the frame a round fires STARTS the peek, and the room's `peekAskedAt > frame.count` (room.ts ~:7550 on 1802) would end it (Codex cx-after-shot-peek's finding). OUTCOME, unsettled: from the next frame the timer makes IsReloading answer 1 (FUN_005c98d0 D4:L519159-519162), PreTick leaves the request at 2 (a release), and the peek update's held arm (D4:L480974-480991) pops a lean-topped peek whose top +0x28 flags have 0x10 set and 0x20 clear -- reading (c) of LEAN_RELOAD_GATE_READING; under (c) the original drops that peek about one frame later and the room's end is right in outcome; under (a) it is a divergence and the fix is on the page (a wire field naming the page's last run command at the round), not `>`. Open: the top entry's flags and whether a fire clip blocks the pop (FUN_0058e160 not read through), the vtable identities, the scheduler's direction, the 30 Hz / 60 Hz mapping. If the capture shows (c), PEEK_HOLD_CONTINUES_READING (L50 / LATER 1801) re-opens (R108). Two side facts: the reload press lays its lock at D4:L494401-494406, AFTER the lean block in the same PreTick (a lean and R first seen on one game frame start the peek: LATER 1801's `>=`, room.ts ~:11525); and r0001 has no IsReloading gate on the lean request at all (D:L453445, D:L453456). Source inspection only (a Fable read, pilot/reads/1802-lean-vs-shot-order.md).

*The Action from a held peek* (HS-153, 2026-12-22; reading, pending review; research 313 section 8.26): a ladder and a climb
over work and end the peek; a step up, a crate, a medium climb and a hang are refused and the press is spent, though CLIMB is
shown (r0004 `FUN_00586110` D4:L482841, D4:L482885-482951). *Was:* every press in a peek was lost.

*r0004's kind 1 of the action gate* (the ledger's CanStartAction row, r0001 `FUN_005b4340` / r0004 0x005ba680; 2026-12-14,
lane-action; reading, pending review). Kind 1 has one caller in each build, the side test (r0004 0x59c800 D4:L494882;
r0001 `FUN_00596d60` D:L453938): it is the peek's gate, asked every frame the lean is held. Both bodies read whole (r0001
D:L469305-469559, r0004 D4:L510671-510956) and compared term by term with the names levelled: the state, carrying,
gives-way, ground, landing, "Jump" and posture tests of kind 1 are r0001's, their helpers the same bodies (r4 0x58d250,
0x58d580, 0x58d540, 0x583180 against `FUN_00587c20`, `FUN_00587f50`, `FUN_00587f10`, `FUN_0057df10`). r0004 adds two
refusals. (a) r4 0x554630(actor, 1, 1, 1) before the state test (D4:L510704; the function D4:L455944-455974): the
ladder's state 5, a posture-5 top, or the current blend 0x2e `Climb off ladder`, `Ladderslide`, `Ladderslide land` or
`Ladder -> slide` (r4 0x40a120 / 0x40a130 / 0x40a110, registered at D4:L537526-537530). (b) The six climb blends after
r4 0x583180 (D4:L510728-510741): 0x2a `Climb crate`, r4 0x409e60 `Climb medium`, 0x21 `Stand -> Hang`, r4 0x409e70
`Climb over`, r4 0x409e50 `Step up` (registered at D4:L537438-537442, the names off the ELF's strings at 0x661988,
0x6619a0, 0x6619c8; the fixed ids research 313 s1.2) and 0x2c `Stand -> Ladder` -- the six CanFire refuses (LATER
1742) -- each tested on the current blend `actor+0x534` (r4 0x57d220 D4:L478052-478068: the id, or the anim set's mapping
of it). r0001's inline throw list (D:L469355-469368: `Throw grenade`, `Crouch throw grenade` twice, `Prone throw
grenade`, `Toss grenade`, `Pistol toss grenade`, `Prone toss grenade`, `Pistol prone toss grenade`) is r4
0x5ad9f0(actor, 1) (D4:L510723; the function D4:L503634-503657), the same eight, its 1 skipping the four peek tosses:
moved, not changed. What (b) adds: a one-shot climb leaves `+0x174` at the state it found until it ends (section 2.8's
writer), and r0004 refuses the peek for the whole clip whatever its phase; r0001 asked no blend there (whether its other
terms -- the ground bit, the posture the climb is pushed with -- already refused mid-climb is not read here). (a) adds
little: every ladder phase holds state 5 (section 2.8), which the prelude refuses in both builds; it refuses more only
if `+0x534` outlives state 5 (not read). *The port* already refused the peek through all of them: each is a `Traversal`
move that takes the tick whole -- `step` runs `advance` for a move under way, and returns for the ladder's kinds and the
hang, before it asks `leanTick` -- so r0004's refusal is carried by the order of `step`, not by a test of the blend.
Pinned by `viewer/test/peekClimbBlends.test.ts` (the real `Walker` and `Traversal` on synthetic geometry, and the room's
`MoverSim` from the command's lean bit): the lean held through each clip with the stick at rest, past its `NoInterrupt`,
peeks on no tick, the camera's peek stays 0, and the held lean peeks once the move is over; and on the dev disc by
`viewer/test/peekClimbBlends.devdisc.test.ts` (the disc's clips and their `motion.rdr` rows; on Frostfire, MP2, 267 climbs
from 400 approaches to its climbable faces -- 232 `Climb crate`, 17 `Step up`, 18 `Stand -> Hang` -- peeking on none of
18,774 climb-clip ticks, 1,810 of them past the clip's `NoInterrupt`, and 229 peeking after; its five ladders mounted at
the foot and climbed off at the head, none of 1,496 ladder-clip ticks peeking); and through the room by
`match/test/roomPeekClimbBlends.test.ts` (a `Room` with the committed fixtures' clips loaded, the commands sent as bytes,
beside the page's `MoverSim` over its own `Walker` and `Traversal` on the same quantised commands: a lean held from the
crate's push, a lean first pressed past its `NoInterrupt`, and the ladder's foot mount and rungs peek on no command of
the clip on either side, the two agreeing on the peek, the clip, the move and the feet on every command, and the held
lean is taken on the same command on both once the clip ends). *A press mid-blend is not dropped* (r0004, read): PreTick
resets the request `+0x375` to 2 every frame (D4:L494368) and, while the d-pad side is held, asks the side test and so
kind 1 (D4:L494378, D4:L494392); refused, it calls r4 0x582e60 (D4:L494379, D4:L494393; the function D4:L481084-481096),
which ends a peek only in state 3 and otherwise changes nothing, so the climb runs on and the first frame the gate
passes the request is written and the peek starts. *Which* frame that is stays a reading: the peek is taken on the
first frame after the clip only if the current blend `+0x534` leaves the climb's id when the clip ends (its write at the
clip's end is not read here); the port takes the held lean on the first command after the move ends, and the capture
owed below would settle the frame. Green when
written (no RED: nothing to change); asking `leanTick` before `advance` turns all eleven synthetic, all six dev-disc and
all three room cases red (run 2026-12-15 on the merge of `agent/next` ccfd3af369). Bots and hostages set no lean bit
(no bot or hostage driver in `match/src` writes one), so nothing changes for them; no state is added, so nothing new
rides a rewind, a reconnect or a round's reset; a death ends the lean and the move (`room.ts` `kill`: `moves.lean(0)`,
the release; `central/test/room.test.ts` 'M-4'). The water test of the same side ray (L107, D4:L494887-494897) is
`PEEK_WATER_DEPTH_READING` (R4P-108), built before this read. Two more r0004 additions of the gate, outside kind 1
(traced to the port 2026-12-15, lane-action; source inspection, reading, pending review): kinds 2, 6, 7, 8 and 11 refuse
a body holding a turret (`actor+0xeb8 != 0`, D4:L510855-510857), where r0001 refused only the turret's anim set
(D:L469473); kind 4, the swap's (asked by r4 0x5ae9d0, D4:L504237), refuses that set (`+0x528` = r4 0x4507a0, the
loader's `turret anim set`, ELF string 0x6626f0, D4:L538273; r0001 `DAT_0044d410`; the test D4:L510875-510877). The
body holds the turret from the mount (`+0xeb8`, r0001 D:L412315) and wears the set from the same function's put-on
(D:L462190-462198) except with a launcher in hand, which puts none on (research 215 s8.7): the `+0xeb8` term adds over
r0001 only that mount, which the port refuses at the grant (`mount: launcher`, LATER 205). Kinds 6, 7 and 8 (the
knife, the restraint, the CQB attack): a player is offered them only offline (r4 0x599050 under the network byte 0,
D4:L493216, the offers D4:L493233-493243; research 194 A05), but kind 7's asker r4 0x5af190 has two more callers, an
AI's attack task (D4:L525276 in r4 0x5d31f0, D4:L545897 in r4 0x5f9140), so it is not offline-only; nothing changes for
the port because it has none of the three actions, for players or bots (`viewer/src/net/actionGate.ts`:14-15, LATER
494). Kinds 2 (the ladder's offer) and 11 (the jump) on
a turret: the room's mounted command carries no Action and no jump (`room.ts` `onTurret`, PF.R31; pinned in
another test) and the page's locked walk sends none. Kind 4: the swap is refused mounted by r4
0x5ae9d0's own `+0xeb8` test (D4:L504247) and through the mount's and the release's clips by IsChangingWeapons (r4
0x5ad660, D4:L503537-503573: `Stand -> Turret` and `Pistol stand -> Turret`, 0x662590 / 0x6625a0, among its blends);
the port refuses it by `onTurret` and the release's strict span (`TURRET_RELEASE_ACTIONS_PLACEHOLDER`). The set's term
refuses more where the set outlives the reversed release clip, and WHEN r0004 gives the set back is not read: r0001
gives it back from `+0x52c` at the reversed clip's end (`FUN_00582540` D:L443144, D:L443149; research 215 s7.9's
`TURRET_RELEASE_TRAVEL_READING`, "the 17th the set's return") and in `FUN_005807d0`
(from D:L442057; the give-back D:L442073-442087); r0004's release plays the clip through r4 0x5aca70 (called at
D4:L452188 in r4 0x54a900) and its give-back is unread. If r0004 keeps the set past the span, a swap pressed on the
first command after it is TAKEN by the port and REFUSED by r0004: an open question, filed on
`TURRET_RELEASE_ACTIONS_PLACEHOLDER`'s rows (research 215 s4's ledger, research 101), which already govern the span's
end. So the `+0xeb8` term and kinds 6-8 change nothing the port accepts; kind 4's set term may, at that one command.
Kind 4 also reads its float one word further on (`+0x1340`, D:L469490, against `+0x1344`, D4:L510872: the same test
of a field r0004's actor moved by a word -- the fresh review's read, the slide's speed -- not a behaviour change). Owed:
a capture on r0004 of the d-pad held through a climb crate and a step-up, the stick at rest, `+0x375`, `+0x174` and
`+0x534` per frame, and the first frame the peek is taken after the clip; and of a turret's release, the frame `+0x528`
leaves r4 0x4507a0 against the reversed clip's end.

### 4.2 The camera [read]

> **CONTRADICTED BY A CAPTURE (2026-12-04; LATER 2081), not yet rewritten.** This section's last claim -- that the root's x and z being zeroed means "nothing else shifts the camera" -- does not hold for the BODY: a capture of r0004 running (record `BATCH-C-r0004`, PRONEPEEK-PARITY6; re-read by a second reader) shows the feet sliding ~2.4-3.4 u to the lean's side during a peek and back, and a prone peek cut against a rock leaving the body moved. `FUN_0057a330` zeroes the skeleton's root and also turns root movement into body velocity for some actions (D:L439125-439146); whether the peek takes that path is not traced. The section is rewritten only with that trace; until then read it as the camera's own shift only.

`FUN_002998f0` (decomp 141962-141976): the target is -1 for 0xFF, +1 for 1, else 0 (and 0 for state 2 prone-not-peeking
or 8); `DAT_004161c0 = target + (DAT_004161c0 - target) x exp(-cam_peek_decay_rate x dt)`, the rate `DAT_0044c3bc`
= 6 (`dynamics.rdr`; the static default at decomp 328433 is 6 too): a time constant of 1/6 s, 95 % in 0.5 s.
`FUN_0029a950` (decomp 142478-142484): the actor-space x of the target and of the eye's (0, 0, 28) is `peek x 2.5`
left and `peek x 2.8` right, before the look quaternion (`FUN_0029a660`'s far camera the same, 142365). First person
(`FUN_0029ae50`, 142613-142617): the eye node + `peek x 3.3` left, `x 4.35` right. While the peek is not 0 the pass
`FUN_0029bf70` sets `FUN_002d4fd0(DAT_004161c0 == 0)` (143369-143373): the movement's surface mode (bit 18 skipped,
not bit 19). The `cam_peekl/peekr` side, height and dist go into a throwaway local in the loader `FUN_0059ba80`
(456637); the aim triples into a vector indexed by `cam+0xe4`, whose view-cycle `FUN_0029b0c0` (142653-142657) skips
indices 1-4: dead data. `camera_roll` has no reader.

**Round 4 (2026-09-29, the owner's "not enough peek, it recentres"): the aim does not take the shift** [read].
`FUN_00297410` (decomp 140987-141028) makes the far point `targetL + rotate(actor+0x1070, (0, 0, -1000))`: the look
quaternion turns a straight-ahead vector, not `v`, so the peek moves the eye (about 2 x the shift out: 5.6 right, 5.0
left at a level pitch) and the target across and leaves the aim parallel to the facing (0.16 degrees in). The viewer
aimed along `-n`, which carries the shift, so the view swung 5.8 degrees back toward the body as the peek eased to its
hold -- the recentre -- and the rounds went there too; fixed in `playerCamera.ts` (`LocalCamera.ahead`). The lean clips
hold their last key with no return (head 4.0 across standing right, 2.6 left); the skeleton root's x and z are 0 in the
game as in the viewer (`FUN_0057a330` zeroes them, 439147-439148), so nothing else shifts the camera.

### 4.3 The body [read]

Full-body clips, held on their last key (section 1). No hitbox shift in code (hit regions are per bone,
`damanim.rdr`, and follow the skeleton [inference]). `FUN_0057fa70` (441667-441672) holds per-stance points
(peek right (7.55, 9.78, -2.54), left (-0.24, 8.87, 5.11)) the AI reads (424337); meaning unconfirmed.
LATER 1758 (2026-11-30, seat-movement; reading, pending review -- a Fable read, agent-mail pilot/movement/
READ-1747-1758-fable.md): the lean's clip is picked by the RAW stance word, actor +0x174 read directly (r0004
`FUN_005829f0` D4:L481004-481030: 1 the crouch clips, 2 the prone, else the standing), not the posture: a lean pressed in
a full-stick crouch run (the word crouch, the posture 'stand') plays `seal_crouch2llean` / `rlean`. The port's
`Traversal.leanTick` takes `w.stance` (was `w.posture`); viewer `leanClipRawStance.test.ts`. The r0001 twin
`FUN_0057d810` picks the same way (D:L440476-440502). REACHABLE on dry ground (the Fable review, seat-build, 2026-11-30;
pilot/review-lean-raw-stance-fable.md): `FUN_0058d250` reads neither +0x174, +0x21c nor the record type, and the crouch run
pushes its clip with a 0 threshold, so it is cuttable but at phase exactly 0 or on its completing step; nothing on the
crouch run's path rewrites +0x174 (`FUN_0059c800`'s crouch branch only reads it). The exception: water over 4.5, where
r0004 refuses the lean by the stance word (`CanPeekToSide`, LATER 1757 -- the port's `peekHeld` `drowned` line tests
the posture until 1757's `agent/rawstance` lands). Not measured running: a capture of a lean pressed mid crouch run.
*2026-12-05T18:29:31Z, LATER 1863 (PR #1026, round 23; reading, pending capture):* the crouched BODY is kept through such a lean (viewer `mover.ts`, `traversal.ts`; `test/leanCrouchRunBody.test.ts`). A CAPTURE OF THE ORIGINAL IS OWED (r0004; named L1863-LEAN-CROUCH-RUN-BODY): PR #1026 makes OTHER seats see the crouched body and moves the hit volumes during a lean begun in a crouch run on a READING alone (r0004 `FUN_005829f0` D4:L481004-481030; r0001 `FUN_0058a720` D:L446828-446871); a second seat's view of the leaning body, or the shot volume, in a capture of the original settles it. OPEN, named: whether the peek clears bit 2 (the port's `+0x21c` bit 2, the standing blend) -- seat-door's read of PR #1026, PASS WITH FINDINGS, the main controller's line of 2026-12-05T18:29:31Z.

### 4.4 The throw from a peek (round 3) [read]

`GetThrowAnim` (`FUN_0057fce0`, decomp 441707-441880), state 3: by the lean clip playing (`FUN_00577e40`), "Peek right
toss" (`seal_toss_rlean`, release at 0.55, 0.668 s) for the standing or crouched right lean, "Peek left toss"
(`seal_toss_llean`, release 0.87, 1.007 s) for the left -- whatever the power or the aim; the grenade leaves the left
hand for the left toss (decomp 477060-477065). **A prone peek has no throw**: its lean types are not tested, the
function returns 0 and the caller clears the throw (475499-475510). The throw leaves the peek as it is (the toss is
pushed over the held lean). The viewer: `PlaySnapshot.peek` (the lean held), which `grenade.ts`'s stance maps to the
peek stances, refusing the throw prone.

## 5. The water

### 5.1 How water is marked [read, data]

`materials.rdr`'s `LIQUID` flag sets material `+0x3c` bit 1 (parser decomp 181411-181414; `VOLUMETRIC` bit 0,
`UNDERWATER` bit 2, `PICKUP` bit 4). **The hull's `m_material` is the SOILS index two past the reader's order**
[data, census]: 11 is `WATER` (flat surfaces, `|n_y|` 1.00, on 14 maps: MP64 212 polygons, MP53 34, MP62 22, MP12 20,
MP52 9 ...), 12 `UNDERWATER` (the beds under them), 9 `GLASS` (Frostfire's window panes, MP6's bottles), 25
`METAL_THICK` (Frostfire's `DefaultMaterial`, 1,357 of its 3,318). No fixture map (MP2, MP6, MP72) has water.

### 5.2 The wade [read]

- In the ground probe `FUN_005b5d40` (decomp 470160-470243) a LIQUID hit is no floor candidate; it goes to
  `FUN_005b52b0` (469852): the depth `+0xf88` = the water's y - (pos.y + bbox.minY), the water over the feet, the
  in-water flag `0x105e` bit 7. The SEAL walks on the bed.
- `FUN_005b56c0` (decomp 469966-469975, 470153): `f = clamp(1 - depth x water_factor_slope, min_water_factor, 1)`, with
  `dynamics.rdr`'s **0.05** and **0.75** (the ELF's static 0.066 / 0.6, decomp 328407/328410, are overwritten): 0.75
  from 5 deep. It multiplies both stick axes (after an uphill factor, `sqrt(1 - d^2)` squared of the ground normal
  `+0x410` against the move axis -- not modelled), not in the air, standing (`FUN_00586570` 444865) and crouched
  (`FUN_00584c60` 444163/444173), not prone.
- Stances: prone only to 2 deep (`FUN_00581660` 442448, `FUN_00584c10` 444028; deeper, crouch `FUN_005845c0` 443864),
  crouched only to 8.5 (`FUN_00581990` 442553, `FUN_005857e0` 444354; deeper, stand 444080), the crawl moving only to
  1.5 (`FUN_00583500` 443387). No swim state, no drowning, no depth limit.
- Effects (decomp 460997-461004, `FUN_0026a250`): `big_ripple_anim` / `_walk` / `_run` by `FUN_0058a820` (speed^2 < 0.25,
  < 400, else), `small_ripple_*` for a water line 0-10 over the box top, `seal_fall_in_water` on landing from the air
  (469892-469896); the steps are the material's `STEPSOUND` / `CRAWLSOUND` (`.STEP_WATER`, `.STEALTH_WATER`, `.WATER_JUMP`).

### 5.3 The slope on the stick (round 3) [read]

`FUN_005b56c0` (decomp 469966-470138), grounded, in water or not: each stick axis pushed past 0.03 is multiplied by
`1 - d^2` where `d` is the floor's normal `+0x410` against the axis's way (the negative axis for a negative push) and
`d < 0` -- uphill; 1 downhill or across; 0 at `d <= -1`. Then, in water, the water's factor. The viewer applies both
(`Traversal.stickScale`, the walk's `stickScale` seam), so a 30-degree ramp is climbed at 0.75 of the stick.

**Crouch ordering (2026-10-29, reading, independently source-reviewed).** `FUN_00584c60` preserves the input axes
at D:L444137-444138. Direction classification (`FUN_005858a0`, L444139), the idle gate (L444142) and the crouch/run
threshold (L444144-444145) use those axes before slope/water scaling. The classifier's axis writes require its fourth
argument to be nonzero (`FUN_005858a0`, D:L444365-444500); this caller passes zero. Crouch walking normalizes the
saved axes first (L444160-444162), then calls `FUN_005b56c0` (L444163), then throttle (L444164). The run branch calls
the same scaling function after its choice (L444173-444174), retaining the headroom gate at L444146-444148.
Applying slope scaling before this choice incorrectly makes a full uphill push select crouch walk and cancels the
uphill reduction on a partial push. `mover.ts` now preserves the raw crouch axes for these decisions and scales the
normalized crouch walk. The slope factor, threshold and headroom rule are unchanged. `crouchSlope.test.ts` covers
inclines, a low ceiling, diagonal classification, the deadzone, downhill/across-slope travel and shallow water.
This is a source reading and a movement regression, not a comparison with the original running.

### 5.4 The ripples and the splash (round 3) [read]

`FUN_005b52b0` (469810-469920), on each liquid hit of the ground probe: F the feet, T the body box's top, W the water:
F < W < T the **big** ripple, T < W < T + 10 the **small**, by the speed class (`FUN_0058a820` 446876: speed^2 under 0.25
`_anim`, under 400 `_walk`, else `_run`): `big_ripple_anim` / `_walk` / `_run`, `small_ripple_anim...` (`FUN_0026a250`,
460997-461003), at the water's point over the feet and following it (a tag-3 pointer). A new one only when there is
none or the last has ended; a switch of size stops the other. `seal_fall_in_water` once on a fall into water
(F < W < T, airborne, not in water the frame before; 469892-469896). The viewer runs them through the map's effects
(`TraversalPage.effectsFrame`, `Effects.spawn`). The condition bit `actor+0xe1` bit 4 was not identified (taken as set).

**The wake's place and its pace (the water wading trail fix, 2026-11-06; reading, pending review).** The "tag-3
pointer" is a node: `FUN_005b52b0` first moves the actor's own node `actor+0x1380` to the water point under the feet
(`FUN_003157d0` D:L469859, which writes the node's translation at +0x30..+0x38, then calls its own virtual slot +0x10
(vtable at +0x60) and sets bit 2 of +0xa1, D:L215065-215074), then starts the ripple on it (`FUN_00272bb0(anim,
1, 3, actor+0x1380, 0)`, type 3 a node, D:L469881 and D:L469895). Every ripple program on the disc (MP2, MP12, MP62
read through `effectsFromDisc`: `big_ripple_anim*`, `small_ripple_anim*`) holds three sources, all `NODE_CALLER` (-6)
with FOLLOW (flag A 0x10) set and AT_CONTEXT (0x8) clear, each offset straight up in the node's frame (0x4):
`rain_ripple1` 0.8 up every 0.5 s (0x8000; `waterspray.tif` in the still `big_ripple_anim`, `wake01.tif` in the rest),
`rain_ripple2` 0.8 up every 3.5 units moved and `rain_ripple3` 0.2 up every 0.4 units moved (0x4000 without 0x8000:
`FUN_00266830` D:L113156-113167 sets the manager's `+0x1b`, the later flag winning; `wake01.tif` and
`waterspray.tif`). The particle tick places a followed source through its node's matrix (`FUN_00329b40`
D:L226869-226878) and, for a per-distance source, adds the distance that place moved since the last tick -- a move
under 200 only (squared under 40000) -- instead of the time (D:L226896-226904), both times `DAT_004884c8`, 1.0
(`FUN_00324b20` D:L223720); the tick's end records the place (D:L227152-227156). So standing in the water lays only
`rain_ripple1`'s rings, and walking lays a trail of wake and spray behind the SEAL.

The port did neither until this fix: `TraversalPage.effectsFrame` handed a place with a position and no node, so the
ripples' FOLLOW sources found no node and `particles.ts` put their offsets in world space -- every wake particle at the
map's origin -- and `ParticleSystem.update` counted time for every source. Now the keeper holds one `Matrix4` a running
ripple, hands it as `place.node` and sets its translation to the water point each frame (`RIPPLE_NODE_BASIS_READING`:
the identity basis, world-rooted -- the node's construction is not in the decomp, s7.2), and `particles.ts` counts a
per-distance source's move (`PER_DISTANCE_MOVE_LIMIT` 200, `PARTICLE_RATE_SCALE` 1). Held by
`test/particlesPerDistance.test.ts` (unit) and `test/traversalPage.test.ts`'s node case (unit) and its MP12 case
(dev disc). Not ported: the engine spreads a tick's several particles along the source's move within the frame
(D:L226987-226990, D:L227094-227099); the port spreads them in time at the frame's end place (research 89 s3). The
splash (`seal_fall_in_water`, type 5 at the water point, D:L469892-469896) is unchanged.

**The others' bodies (the remote wake, 2026-11-06; reading, pending review).** `FUN_005b52b0` has no locality test
(D:L469810-469913): it reads the body it is handed and its speed class (`FUN_0058a820`), and nothing asks whether the
body is the console's own. It is reached from every SEAL body's ground probe: `FUN_00550570` calls `FUN_005b0420`
(D:L417771), which calls `FUN_005b5d40` while the body's `+0x1061` bit 3 is clear and its probe index `+0x2cc` is set
(D:L467052-467055), which calls `FUN_005b52b0` on a liquid hit (D:L470243). Seat b6's read-only investigation names the
slots that run these per entity (the `CZSealBody` table 0x6691a0, +0x20 / +0x24 / +0x28: `FUN_005506a0`, which runs
`FUN_005b0840` under `+0xf40`, D:L417822-417826, and `FUN_00550570`), the remote controller's `+0xc` answer
(`FUN_005e6400`, whose return is 1, D:L497496) and `+0xe1` bit 0 written every frame by
`FUN_0054aa30` (D:L415069, D:L415240) -- the decomp lines re-read here; the table's words are the ELF's data, not
re-read. So a console draws the others' ripples and splashes as its own, players and CPU players alike (both arrive
on a page as remote bodies).

The port (`remotePlayers.ts` `wade`): each other body's copy keeps a `RippleKeeper` (`traversalPage.ts`, the local
keeper's own logic lifted out) fed by `rippleOf` (`traversal.ts`, lifted out of `Traversal.water`: the local walker's
rule unchanged) over the water on this page's floor at its replicated feet; dead in the water both stopped and
forgotten (D:L469904-469913), a death out of the water stopping nothing, as the local keeper; its ripples stopped when
the body goes, the map changes, the effects are handed over or the copy is rebuilt at a respawn
(`REMOTE_RESPAWN_REBUILD_READING`); and `seal_fall_in_water` on the local `waterLand`'s edge (in the air this frame or
the last, no water over the feet the frame before). Wired on both pages to the effects the local keeper takes (`main.ts`,
`matchMount.ts`). Two readings: `REMOTE_WAKE_PACE_READING` (the pace from the snapshot's velocity) and
`REMOTE_WAKE_HOSTAGE_READING` (no hostage's wake) (s7.2). A round's clear stops every body's ripples beside the page's
own (`RemotePlayers.clearWakes`, RIPPLES_AT_ROUND_CLEAR_READING). Held by `test/remoteWake.test.ts` (unit; and MP12's
ripples, dev disc). Owed: the particle budget of many wading bodies in the one pool (LATER 725).

## 6. Crawling and headroom [read]

The headroom ray `FUN_0057efe0` (decomp 441190-441240) goes up from pos + (0, hips.y + 2, 0) to pos.y + 12 (to crouch)
or + 19 (to stand), passing when clear or when the hit's `(byte10 & 0xf) >> 2 == 1`. `FUN_00552ec0` (418916-419015)
refuses a stance change it blocks (prone to crouch needs the 12, anything to stand the 19), so a SEAL stays down under
a table; going prone probes the body's axis (`FUN_0054d620`, 11.2 and 8.0 at step_height x 0.5 = 3.25) and water <= 2.
The prone crawl has no ceiling test. The walk's crouch-run already runs the 19 ray (`walk.ts`); the stance change's
refusal is not modelled here (it is the stance's, the MOTION workstream's).

### 6.1 The dive (round 3) [read]

`dive_to_prone` (`DAT_003def08`, 495336; `seal_dive2prone`, 1.6 s, BlendTime 0.2, NoInterrupt, `dive_prone` at 0.45).
**Its button is the stance button's full press**: Triangle's pressure past 0.3 (`FUN_00594cf0` 453331-453390) from a
stand or a crouch dives when `FUN_00584b00` (443977-444010) passes -- not already diving, in water no deeper than 2, no
weapon swap, the body moving at **30 a second or more** (root speed^2 >= 900), the play interruptible -- else it goes
prone (a light press toggles crouch on release). `FUN_0057e540` (440870-440920): the world velocity kept (`+0x1350`),
a 0.2 s hold, airborne; the clip's own root travel zeroed (416510-416514); the position by the kept velocity, bled at
**150 a second each second** on the ground (416527-416545); a virtual root falling at 235 to the prone's 2.2
(`FUN_0059b870` 456585-456600); the play ends grounded at rest (418158-418167) -- about 0.9 s and 45 units from a full
run [derived]. The viewer's stance buttons reach it through `WalkMode.setStance('prone')` (C from a crouch, the pad's
Triangle held -- the viewer's stand-in for the full press).

**DIVE-ROOT (B201, 2026-11-03; reading, pending review).** Two corrections to the paragraph above, against r0004's
DIVE-CHECK capture (seat ac, 2026-11-03, 24 runs: `agent-mail/evidence/eph-hunt-2026-11-01/dive-check/RESULTS.md`), where
the port's body sat about 4 u low from 600 to 1000 ms, dived 1-4 u short and came to rest 30-100 ms early:

- **The "virtual root" is a hidden timer, not the drawn root.** `+0xfac` is seeded from the stance's root
  (`FUN_0057e540` D:L440911) and lowered by `+0x133c` x dt to a clamp at 2.2, where bit 0x20 of `+0x105e` clears and the
  bleed starts (`FUN_0059b870` D:L456585-456603). Nothing in the dive writes the root node (`FUN_0059afd0`
  D:L456346-456352; `FUN_0057a330` D:L439149), so the body draws `seal_dive2prone`'s own root: 16 keys, a one-shot of
  1.6 x (15/16)^2 = 1.406 s, its root y off `MOTION_P.ZAR` 9.76, 9.22, 8.50, 7.83, 7.00, 6.51, 6.14, 6.08, 5.20, 4.44,
  3.67, 2.44, 2.19, 2.11, 2.10, 2.13. *Was:* the port forced the drawn root to the timer (`pose().rootY`), at 2.2 by
  600 ms. Built: `Traversal.pose` hands the root to the clip (null) and `Traversal.rootY` -- the camera's and the shot's
  seam -- is the clip's root at the drawn key, cross-faded as the animator draws it (F2, below).
- **The timer falls at 98.1 on the ground, not 235.** At the hold's end `FUN_005af930` resets `+0x133c` to `+0x1364`
  (0 from the dive's start, D:L440907; the reset D:L466797-466802), and `FUN_0059b440` adds one airborne frame of the
  table's 235 (D:L456496), the dive still airborne (`+0x1061` bit 0x2, D:L440909): `DIVE_ROOT_SEED_READING`, 235 x
  525/15734 = 7.84. Once `FUN_0059ad30` lands it (D:L456314-456322), `FUN_0059b440`'s dive branch sets `+0x133c` to the
  frame's start value plus dt x **98.100006**, a literal (D:L456552-456557; the table's 235 added at D:L456496 is thrown
  away): `DIVE_ROOT_FALL_READING`. **Superseded reading:** "falling at 235" (the paragraph above; `SEAL_TUNING.gravity`,
  `dynamics.rdr`'s gravity, `DAT_0044c250`) holds only for the one airborne frame. From the standing root 11.484 the
  timer is down at 0.2 + 0.362 = **0.562 s** (*was* 0.48 s); at rest at 0.562 + v0 / 150, after v0 x 0.562 + v0^2 / 300.
  At the original's press speeds on DIVE-CHECK's runs (its feet over the first 150 ms: about 40 forward, about 34
  backward) that is 27.8 u at 833 ms and 23.0 u at 800 ms, inside the capture's 24.7-28.8 u / 20.0-24.4 u and 754-840 ms.
- **The bleed** (150 a second, once bit 0x20 is clear, `FUN_0054d9a0` D:L416524-416547) is unchanged. The original moves
  the body by `+0x1350` before it bleeds it (D:L416529, then D:L416541-416547), a half step's travel more than the
  continuous total at 30 Hz; the page integrates each phase of a step exactly (R8: the dive is no trajectory; the
  per-second totals), so 30, 60 and 144 Hz steps travel the same.
- **The crouch dive is the standing dive**: a full-stick crouch runs on the standing body (`Walker.posture` stand), so
  the timer starts at the standing root; DIVE-CHECK found the same on the original.
- **r0004.** The twins of `FUN_0059b440` (0x5a0f60), `FUN_0059b870` (0x5a1390), `FUN_0057e540` (0x5838a0) and the
  hold's lines of `FUN_005af930` (0x5b5660) differ from r0001 only by the actor's fields moved 4 bytes (98.100006, 2.2,
  0.2 and the order kept); `FUN_0059ad30`'s one constant change (5.0 to 3.5) is its step margin, not the dive's
  landing (the r0004 investigation's `fundiff.py`, 2026-11-03).
- **The seam follows the drawn body** (the review's F2, 2026-11-03). `Traversal.rootY` feeds the room's hit volumes
  and shot cone and the bots' aim (`moveRoot`), so it is the root the animator draws, not the clip's key alone: the
  clip's root cross-faded in over its `BlendTime` (0.2) with the animator's weight (`blendWeight`, its first frame at
  0), and at rest faded out into the prone base's root over `seal_prone`'s (none in `motion.rdr`: 0.4) from the root
  drawn last -- one frame late, as the animator plays the press's ground word for a frame before the prone base
  (`diveEnd`). *Was* (6db987bba): the clip's key from the press, 0.81 u off the drawn body in the blend-in, and the
  stance's 2.17 at rest while the body was drawn at 4.66, a 2.49 u gap closing by 1250 ms. The one difference left is
  where the blend-in starts: the animator from the run's posed root (10.30 on the fixture's run), the seam from the
  stance's 11.484, which is what the seam has always held for a runner (the room has no posed root); it fades out by
  200 ms. From 200 to 1300 ms the seam is the drawn root within 0.02 (`traversal.test.ts`).
  **The second review (c2f569ce0):** the play the animator draws at rest is not always the prone base. With the stick
  held through the rest it is the crawl's (`loco:prone:<cls>`; the crawl's and the strafes' `BlendTime`, none: 0.4),
  turning it is the turn's (`turn:prone`, `seal_prone_turn`'s 0.9). The end blend now reads that play each tick as
  `Animator.wanted` picks it for a prone body with no action (`diveEndPlay`): a new play restarts the fade from the root
  drawn at the last tick's end over its clip's `BlendTime`, a stick snap over `STICK_SNAP_BLEND`, and it ends when the
  body leaves the prone ground plays. *Was* (c2f569ce0): `seal_prone`'s 0.4 always, so a turn's 0.9 fade ran ahead
  of the drawn body. The seam fades to the stance's prone root 2.168; the drawn body to the play's own (the crawl's
  2.289, the turn's 2.266, the strafes' 1.602 and 1.863), the difference every prone body crawling or turning has with
  or without a dive (LATER 661).
  **The third review (ebd0a74c7):** the turn is the walker's turn rate (`Walker.turn` not 0), the value the animator
  chooses `turn:prone` on (`MoverSnapshot.turnRate`, `Animator.wanted`). The room has it: `MoverSim` sets
  `w.turn = looked.turn` before the tick, the look gate's 4-tick average it also sends the others; the page sets it
  from the look before the tick (`WalkMode`). *Was* (ebd0a74c7): the yaw's change, which in the room left the turn 3-4
  ticks before the drawn body did (0.62-0.74 u) and on the page took a raw-angle mouse turn (turn rate 0) for a turn
  (1.53 u). And the play is settled at one fixed point, the next tick's start, a read of `rootY` changing nothing: *was*
  the first read after the tick, so a read after a stance change between ticks gave another value than reads every
  tick (`traversal.test.ts`: the seam on the animator's clock to 1e-4 for the idle, a crawl, a turn, the room's turn
  tail and a turn with no rate; the same values read every tick or now and then).
- **The carried speed is the speed at the press** (the review's F1, read 2026-11-03; reading, pending review).
  `FUN_0057e540` copies the velocity as it is (`+0x38`..`+0x40` to `+0x1350`, D:L440899-440901), with no cut and no
  wait for a slowdown: `FUN_00594cf0` runs it on the frame the pressure's peak passes 0.3 (D:L453336-453341,
  D:L453380-453390). DIVE-CHECK's forward runs did reach the full run's 65; their speed fell to about 40 a frame or two
  before the dive (`pcsx2.csv`'s `velX`/`velZ`, then `diveVel`) because the run had reached the strip's rise at x
  992-997, floor normal y 0.75-0.80, where the ground driver's `FUN_005b56c0` (from `FUN_00586570` D:L444865) scaled
  the stick to 0.59-0.64 (`stickForward`): the slope's, not the dive's -- the page did the same (its stick scale).
  The one run that dived before the rise (move stand-fwd t3, at x 990.4) carried 65.1 and slid 49.95 u, but it crossed
  the 0.754 slope during the dive (y -148.3 to -135.5, peaking at 97.7 u/s), so its agreement with this model's flat
  50.6 at 65 is a coincidence, not a flat-ground match (the second review). F1 stands on `FUN_0057e540`'s copy and the
  slope's stick scale; `FUN_0057e540`'s r0004 twin moves only the fields (above).
- **Open** (named in the code, section 7.2): `DIVE_ROOT_SEED_READING`'s frame -- the order of `FUN_005af930`
  (D:L466809), `FUN_005b0420`'s landing (D:L467105) and `FUN_0057a330`'s timer (D:L439149) inside one frame, and whether
  the hold runs 6 or 7 frames -- and `DIVE_END_BLEND_READING`, the blend from the dive's play to the prone base after
  the pop at rest (D:L418158-418163), left to the animator's own end, which the seam follows. Against the capture
  (the review's F3): the drawn root at 800 ms is 4.79 against 4.92-5.35, inside only through the test's 0.3 margin,
  and the test holds 1000 ms loosely at 2.6-4.6 (drawn 3.96 against 3.22-3.97); the seam is the same at both since F2.
  LATER 661: the seam's prone root (the stance's 2.168) against the prone plays' own roots, for every prone body --
  RESOLVED 2026-11-18 for the hit body (HIT-POSE poses it on the play) and the eye (`aimRoot`'s prone branch: `FUN_0029a950`
  stands the camera on the posed root, research 80 s7). Left: `aimRoot` takes a traversal move's root BEFORE the posed
  root, so DIVE-ROOT's end blend (the seam fading to 2.168) wins in the aim frame where the page's camera takes the posed
  root first (`walk.ts`); older than LATER 661's fix, recorded on its row.

**The dive's aim pair and eye (LATER 597, 2026-11-22) [reading, pending review].** Read at r0004 by a seat-kill key job
for seat-movement (its report outside the repository): unchanged from r0001 (three twins instruction for instruction).
The dive sets the posture word `+0x174` to 6 (r0001 `FUN_0057e540` D:L440898, through the actor's `+0x90`); the aim pair
(`FUN_00594600`) takes the standing and crouched -70..60 with no lean whenever the word is not 2 (D:L452817,
D:L452837-452838), and the eye (`FUN_0029ae50`) the standing eye (D:L142591: the root + 4.4, 2.5 ahead or 0). The word is
NOT on the original's wire: its setter's only side effect is a controller hook (vtable `+0x64`) empty in every class
found; the wire carries the dive itself (an 8-byte action event, action code 4), each receiver replaying the dive on its
copy. So the port derives the word from its own dive and its snapshot carries no posture field. **Built** (viewer
`net/lookGate.ts`): `aimPostureOf` (prone only when `Walker.aimProne`, the word 2: prone and not in the dive) feeds
`aimPitchLimitsOf`, the one call the room's gate, the page's gate and camera and the bots make; held by viewer
`test/diveAim.test.ts`. The eye's callers -- the page's (`walk.ts`), the room's body posture into `net/shotCone.ts`
(`match` room.ts) -- take `aimPostureOf` by their owners' hunks. **Open:** whether a WATCHING page can tell a remote body
is diving from the port's current wire (the pov camera's `scopeEye`, `povCamera.ts`, keeps the body's stance).

**The dive off a ledge (LATER 1816; PR #1110 and its fix-forward, 2026-12-18) [reading, pending review].** A dive
carried off an edge stays the dive through the fall and lands as the dive. Read: the body's tick (`FUN_00550ef0`) pops
the dive only while it is the current action, the body is not airborne and the kept velocity `+0x1350` is zero
(D:L418158-418167); the airborne branch of `FUN_005af930` pushes no `Jump fall` while the dive is current
(D:L466957-466958); in the air `FUN_0054d9a0` moves the body at the kept `+0x1350` and bleeds it at 150 a second only
off the airborne bit (D:L416524-416556); at the contact a body with the dive current goes to the dive's landing
(`FUN_00580360`, the test D:L466887, the call D:L466914) and not to the ordinary one (`FUN_005af590`, D:L466910) -- WHEN
it is charged is two readings (below, "When a fatal dive landing deals its damage"). The
dive's landing takes the fall's damage at x 1.2 (D:L441929); alive it pushes nothing and writes no stance (D:L441948),
dead it pops the stack and pushes its death clip (D:L441930-441946). **Built** (viewer `traversal.ts` `diveTick`,
`mover.ts` `fall` / `airPushRefused` / `groundEndpoint` / `land` / `retryStance`): the dive stays current in the air with
its clip drawn, the walker's fall carries the body at the take-off's velocity unbled, no `fall` action and no fall flag
over it, and a living body lands with no clip, prone, then bleeds and ends at rest on the floor
(`DIVE_PRONE_TAKE_READING`). **A death in that fall** (the review of record's F1): the death writes neither the kept
velocity nor the fall speed (`FUN_005a2490` D:L459768-459817, with its pop `FUN_0058a4d0` D:L446751-446781 and the
overlay completion `FUN_005a5da0` D:L461651-461758), and `FUN_0059b440` runs for a corpse as for a living body (called
at D:L466809, before the living guard at D:L466816): the corpse falls on. The pop takes the dive off the top
(`FUN_00577e40` tests the current action, D:L437396-437411; the loop D:L446762-446767), so the contact finds no dive
and the landing is not the dive's. Built: `Walker.setAirborne(true)` on a body already in its own flight keeps the
flight (viewer `test/diveEdgeLanding.test.ts`, F1), and `Traversal.reset(w)` leaves a body in its own flight to it,
where it put it on the floor in mid-air (F1's twins, the main controller's R3180: the dying page's own death,
`WalkMode.setDead`; and a blast's `Prone cover` on a living diver, `releaseMove(..., false)`; viewer
`test/diveFallTwins.test.ts`). **A blast on a living diver** (`DIVE_KNOCK_READING`, section 7.2): the original's knock
`FUN_0057e770` pops the stack first (D:L440997, the dive with it) and lays `Prone cover` only for the posture word 2
(D:L441003; the push D:L441017-441020, which writes no flight). The dive's press sets that word to 6 (D:L440898), so by
the reading a diver takes the knock's fall instead: `FUN_005807d0` by the push's side (D:L441046-441051), the knock's
velocity laid as the kept `+0x1350` and the fall speed (D:L441064-441069). The port's `blastKnock` lays `Prone cover` on
a diver (its posture prone): a departure older than LATER 1816, named and owed to `blastKnock`, not cured here. **Open**
(named in the code, section 7.2): `DIVE_AIR_END_READING`
-- whether the body tick's general end of the action on top (D:L418172-418203: skipped when the top entry's `+0x28`
word has 0x40, D:L418174; else the clip's end, `FUN_00582540` D:L418193, popped by `FUN_005870e0` D:L418203) ends the
dive in the air when the fall outlasts `seal_dive2prone`'s 1.406 s. Not read: the dive entry's `+0x28` word (not the
push's argument: `FUN_0057e540` D:L440896-440897 through `FUN_00588bc0` D:L446053) and what `FUN_00582540` answers for
the dive's clip. Reachable alive (the review of record: a dive landing is survivable to about 83 u, 0.84 s of air,
after up to about 1 s of slide). Also open, not built: the original's contact guard skips the ordinary landing for a
body whose stance word or top entry is 8 (D:L466890-466891), which a death writes (the death's push at 8,
D:L459804); the port lands every corpse that dies in the air -- the dive's, a ladder's, a jump's -- by the ordinary
landing (`Land forward` over the hard rate).

**A fatal dive landing (the second reader on 462267b676, F-A; 2026-12-18) [reading, pending review].** Since #1110 the
dive goes on after its landing (it slides and ends at rest), so the room's fall kill of a dive landing that kills
(`fallDamage` -> `kill` -> `releaseMove`), and the dying page's `WalkMode.setDead` (the page lands the dive alive; the
room's kill comes during the slide), found the dive under way and released it: `Walker.setAirborne(true)` took the body
off the floor afresh and it landed again a tick later in `land`, standing (match `test/roomDiveFatal.test.ts`, viewer
`test/diveFallTwins.test.ts`: red on 462267b676, the room's corpse `land`/`land`/`stand` where `landDeath`/`landDeath`/
`prone` was asked). The original never lifts that body: the death writes neither the airborne bit nor the fall speed
(`FUN_005a2490` D:L459768-459817, its pop taking the dive off the top, D:L446762-446767), and the dive's own landing for
a dead body pops the stack and pushes its death clip in place (`FUN_00580360` D:L441930-441946). Built: a release of a
body lying where its dive's landing put it -- prone, not in the air, its last landing the dive's, the floor at its feet
as the walk's take-off test reads it -- puts nothing in the air (`Walker.setAirborne`; what it ends, N1 below); every other
release goes into the air as before. Not cured, older than #1110 and outside the claim: a death during an ORDINARY
dive's slide (the dive never left the floor, so no dive landing marks the body) is still released into the air by
`releaseMove` (viewer `net/blast.ts`) and `WalkMode.setDead` (viewer `walk.ts`), and the dying page's own corpse of a
fatal dive landing is not laid in `Land forward` (`Walker.diedOfFall` lays only a hard landing down; the page's dive
landing pushed no clip), where the room's corpse lies in it.
**When F-A applies (the stale-landing finding on #1110's forward 62127889ef, BATCH row 8; 2026-12-19) [reading,
pending review].** As first built the exception keyed on the last landing alone (`Landing.dived`), which lives until the
body next leaves the floor or is placed; so a body whose dive had ended long ago -- at rest, crawling, stood and dived
again on the flat -- was still marked, and a death in that second dive's slide (the traversal busy again:
`WalkMode.setDead`, `Room.kill` -> `releaseMove`) took F-A's return, skipping the slide stop, the action's end and the
hold's end that the original's death makes (its pop `FUN_0058a4d0` D:L446762-446767, the overlay completion
`FUN_005a5da0` called at D:L459781), where the same dive by a body never landed from a dive takes the ordinary release.
Built: F-A holds only while the dive its landing came from is still under way -- `Walker.diveLanding_`, raised at a dive
landing with the dive current, dropped on the first walker tick after the driver's tick finds no dive current (its end
down and at rest, decomp 418158-418167; `cancelDive`; `Traversal.reset`). The traversal's own `inDive()` cannot be asked
at the release: both callers reset the moves before `setAirborne(true)` (viewer `net/blast.ts` `releaseMove`, `walk.ts`
`WalkMode.setDead`). Not a new reading: the scope is the port's own exception narrowed to the case F-A's cites cover.
Tests: viewer `test/diveStaleLanding.test.ts`, match `test/roomDiveStale.test.ts` (the stale body against a twin whose
last landing was no dive's).
**The page and the room release a killed diver alike (N1 of the fresh review of 911d5902db; 2026-12-19) [reading,
pending review].** The page's death runs `Traversal.reset(w)` -- `Walker.setAirborne(false)`: the slide stopped, the
action and the hold ended -- before its release; the room's `releaseMove` (viewer `net/blast.ts`) resets without the
walker, so F-A's return there left the hold (and any action) running. Built: F-A's return itself stops the slide and
ends the hold and the action, as the page's reset does, bar the landing's own clip (on a fatal dive
landing the room's corpse lies in the port's stand-in for `FUN_005a0950`'s pick (`DIVE_LAND_DEATH_CLIP_READING`), where
the dive's dead landing pushes its clip after the death's pops, `FUN_00580360` D:L441930-441946; the page lands that dive
alive with no clip). *Corrects* the commit messages of 0b06ec34ca and 5c8c5c8114, which called that clip the original's. With N1-a (the fold's read of 0b06ec34ca) the release matches the page's reset field for field: it also zeroes the
take-off's carry, `jumpDelay` and `launchPopped_` and forgets the walked frame's height, as `setAirborne(false)` does. The original's death ends the overlay and pops the stack
(`FUN_005a2490`: `FUN_005a5da0` at D:L459781, `FUN_0058a4d0` at D:L459803). A kit hold can run in the dive's floor slide
in the port (`Walker.hold` refuses only in the air and a still clip over 20 a second; `Traversal.canDive` refuses an
action, not a hold); in the original the dive's push pops the stack first (`FUN_0057e540` D:L440882-440885), and whether
a kit push can land over the dive afterwards is unread. Test: match `test/roomDiveStale.test.ts` (N1: two twins of one
room, one released by `Room.kill`, one by the page's own lines).
Not covered by these tests: a respawn during the dive's slide (the placing clears `landing_`, and `diveLanding_` heals on
the next walker tick, but no test drives it), and a restore across the kill (a rewind whose kept state straddles the
death: `diveLanding_` is kept with the rest of the walker, untested there).
- LATER 3095 (DIVE-FATAL-LANDING-CLIP): on a FATAL dive landing the room keeps `landDeath` on the corpse
  (`Walker.setAirborne`, F-A's clip exception), but the page lands that dive ALIVE with no clip and `Walker.diedOfFall`
  lays down only a hard landing: the dying player sees his own corpse without the clip the others see.
- LATER 3096 (DIVE-SLIDE-CORPSE-LIFT): a body killed in a FLAT dive's slide (no dive landing under way, so not F-A)
  takes `releaseMove` (viewer `net/blast.ts`) into the air, lands a tick later and is stood by `landingStand`, where the
  original's death writes neither the airborne bit nor the fall speed.

**When a fatal dive landing deals its damage: two readings (LATER 1816; parity clause 7; the main controller's R3183,
2026-12-18).** Not settled here; the port's timing is unchanged.
- **At the contact** (the review of record of #1110, the first reader on 462267b676, R4P-104 and the port): the
  contact's dispatch sends a body with the dive current to the dive's landing (the test D:L466887, the call D:L466914),
  which charges the fall at x 1.2 (D:L441929) and, for a body that charge kills, takes its dead branch
  (D:L441930-441946). The port's walker does this at the contact (`Walker.land`'s dive branch,
  `DIVE_LANDING_SPEED_FACTOR`), kept as a reading pending the capture below.
- **At the dive's pop** (the second reader on 462267b676, L1): while the dive is current the contact's call is never
  reached -- `FUN_0059b440`'s dive branch writes the airborne bit back as it was (D:L456558), the bit is cleared only by
  `FUN_0059b870` (D:L456599-456603) inside `Tick_0` (D:L418454), which runs after `PostCheckDIDown` (D:L418169) -- so
  the x 1.2 damage and a fatal landing's death come at the dive's pop on the floor (`FUN_00580360` called at D:L418166),
  with the contact speed kept in `+0x1364` (D:L456550-456553; the port's `DIVE_KEPT_SPEED_READING`, viewer
  `net/damage.ts`). The difference is when: at the contact, or at rest after the slide.

**Capture owed (spec, for the emulator parity harness; the LATER row is seat-merge-2's).** It settles the two readings
above, and with them `DIVE_KEPT_SPEED_READING`. r0004 (`--build r0004`, its own saved state; `tools/eph/probe.ts` alone
is enough, no page): a SEAL runs at a flat floor's edge with a drop of about 83 units onto flat floor (the dive's x 1.2
landing near the deadly speed; a second case a few units higher, where it kills), presses the full Triangle (the dive)
so the carry takes it off the edge, and lets go of the stick. Per guest frame from the press to 2 s after the body comes
to rest: the airborne bit (`+0x105e` 0x20), the current and top action ids (the dive's clip word), the posture word
`+0x174`, the health parts, `+0x1364`, the feet's height and the speed. Report: the frame the feet reach the lower
floor, the frame the health drops (and by how much against the contact speed x 1.2), the frame the dive is popped, and
on the killing case the frame the death clip starts. Health at the contact frame settles "at the contact"; health at the
pop settles "at the dive's pop". Three trials a case; the place on the map (a drop of that height onto flat floor near
the state's start) is the running seat's to find, none being read near M51's slot 5.

### 6.2 What else the game has [read]

The steep-ground **slide** (`DAT_003dead8` "Slide", `FUN_0054edf0` 417032-417205, surface test `FUN_0054f330`): a
3-bit field of the ground polygon's surface word bits 28-30 (inside reCOM's `m_reserved`, not decoded by the viewer's
reader) and the slope -- steeper than 50 degrees slides; speed along the fall line gaining `(1 - n_y) x 235` a second;
the clip past 58.75 a second. The entry speed is `n_y · (v_h · ĥ)` (`FUN_0054edf0` D:L417112-417153). A downhill slide a wall
pins, so the resolved y stays in [0, 0.01), clears that speed (`FUN_005483d0` D:L413912-413917). **Built from research
201 §3** (reading, pending review) in `steepSlide.ts`, run by `Walker` on every body tick except `Climb over`, so the
room and the page share one step. The exit landing is `FUN_005af590` and does not write the 0.4 s jump lock. The disc census there is kind 4 on every collision polygon, so the
walker passes kind 4 and does not decode bits 28-30. How `FUN_002dbfb0`'s two points are measured is
`SLIDE_SPAN_MEASURE_READING` (section 7.2). `seal_slide` is flagged, not pushed onto the action stack. A capture is
still owed (research 201 §3). The place to see it is M71 `hallway_blocked` / `di_good` (research 313: about 54°,
normal y 0.589). No prone roll, no mantle beyond the climbs, no rappel, zipline or swim exist.

### 6.3 The jump up a slope: the floor in the air (round 4, 2026-09-29) [read, data]

**Superseded for the airborne tick on the segment path (2026-11-10, AIR-PROBE): [research 399](399-the-airborne-floor-probe.md).**
The per-sub-step refusal below (`airStep`: each sub-step of at most `MAX_SUBSTEP` whose column has no floor not taken)
is not the original's cadence: it probes once a game frame at the end of the frame's whole move, and a miss puts x/z
back at the last hit while the height goes on (`AIR_FLOOR_PROBE_READING` 'frame-end'; the refusal kept as its
`'sub-step'` arm). The floor pick itself, the rise onto a slope and the landing below stand as written.

**The owner's report** (2026-09-29, after playing): a jump while running up terrain went through the ground most of the
time. **Reproduced** (`test/walk.test.ts`, "a running jump up a slope"): ramps of 15, 26.6, 40 and 48 degrees over a
floor running on under them, a take-off on the flat just short of a ramp's foot, Frostfire's rail ramp `rmp1` (x
680-705, z 891 -> 975, y 100 -> 142, 26.6 degrees, the 100 floor under it) and MP6's hillside `g157` at z 1700 (x 1010
-> 1040, y 36 -> 59, about 39 degrees). Before the fix every one ended with the feet under the slope's top -- by 0.8 to
46 units; on `rmp1` the SEAL landed on the 100 floor *under* the ramp, 27.6 under its top.

**The cause** [viewer]: the airborne tick (`Walker.fall`) looked for its landing only among the floors **at or under
the feet as they were the tick before** (`h.y <= from`), and only while falling (`vy <= 0`). A running jump's feet sink
0.98 through the 0.1 s wind-up (research 80 section 2.2) while the run carries them 6.5 units up the slope, so at the
impulse they are already under the slope; from then on the slope was never a candidate: rising, nothing was tested;
falling, the only floors "under the feet" were a floor beneath the ramp (Frostfire: landed there) or none (the fall
went on under the map). The flat-ground tests never saw it: there the floor stays under the feet. `airStep` added a
second fault: a column whose floor was over the feet was refused, stalling the flight against a rising slope.

**What the game does** [read]:

- `FUN_005b0420` (decomp 467037-467110) probes the ground every tick, airborne or not, and takes the floor with
  `FUN_005b5d40` (470163-470290): the highest hit at or under the probe's origin + 1, else the lowest, refused only
  when it is more than 20 over the feet -- the walk's own `selectFloor` (research 23 section 1.1, research 24 section 2).
  The origin is the actor's record `+0xf54` plus a node's world position, written by `FUN_005b0840` (467165-467300);
  the viewer keeps research 23's reading of it, the feet + 5.5 since 2026-10-02 (`STEP_PROBE_LIFT_READING`, section 6.5;
  the feet + 5, `PROBE_LIFT`, before) -- one origin per tick, so the grounded and the airborne picks share it.
- `FUN_0059ad30` (456263-456327) with that floor: with the jump's bit (`actor+0x1061` bit 1) set and bit 2 clear, the
  feet (`actor+0x2e4`) **under the floor** and the wind-up spent (`actor+0x1360 <= 0`), the feet are **put on the
  floor**, bit 1 cleared and bit 2 set. **The fall speed is not touched**: no test of its sign.
- `FUN_0059b440` (456467-456570), the walk-off branch the jump is now in: with the feet at or under the floor, the fall
  speed `actor+0x133c` is recorded and zeroed **only when it is a fall** (`0 <= +0x133c`), and the feet put on the floor
  (plus the material's offset); the airborne bit 5 is cleared -- the landing, `FUN_005af930` -> `FUN_005af590` -- only
  when the feet are within 3 (`DAT_0044c264`) of the floor **and falling**.

So in the game a slope rising over a jump's feet lifts them onto it and the rise goes on; the landing is on the way
down. **The fix** (`walk.ts` `fall`, `airStep`): the airborne floor is `selectFloor(probeGround(x, z), from + 5.5, y)`,
the ground's own pick; feet at or under it are put on it; a fall (`vy <= 0`) is the landing, a rise goes on. A column is
entered in the air when that same pick finds a floor there -- `selectFloor(probeGround(x, z), y + STEP_PROBE_LIFT_READING, y)`, up to
20 over the feet (`FUN_005b5d40` 470163-470290) -- and the tick's floor then puts the feet on it (`FUN_0059ad30`
456313-456322, `FUN_0059b440`). No floor (the map's edge, a hole, a top more than 20 over the feet) is the probe's miss:
`FUN_005b0420` (467057, 467098) with `DAT_003df1c8` set (1 in the ELF) puts the actor back at its last hit
(`FUN_003157d0`), so the sub-step is not taken (`mover.ts` `airStep`). This replaced, 2026-09-29 (OWNER-5, launch fix
B10), the viewer's former allowance -- a column entered only with a floor within `step_height` (6.5) over the feet, a
rule no function gave -- which stopped a jump dead at a wall-less ledge 7-20 high. Pinned by `test/walk.test.ts`: a
12-high wall-less ledge is entered, its cut far side taken at 12 and refused at 25, and the map's edge pins the jump.
The flat jump, the walk-off and every landing test are unchanged (the flat floor is never over the feet in flight).

**Bounds** [derived]: with `FUN_005b56c0`'s uphill factor on the stick (section 5.3) the run up a slope of angle a is
`65 cos^2 a`, so the feet end the wind-up at most `0.98 + 65 cos^2 a x 7/60 x tan a <= 0.98 + 3.79` = 4.8 under the
slope's top -- inside the pick's 6, so the slope is always the floor chosen, even over a floor beneath. Without the
factor (a bare `Walker`) a ramp over 33.5 degrees over another floor can sink the feet past 6, and the game's pick then
takes the floor beneath as well; the tests of the steep ramps run with the traversal's driver, as the page does.
Terrain without a floor beneath takes the slope as "the lowest" up to 20 under it. **Not modelled**: the game's two-tick
landing (`FUN_0059ad30` puts the feet on the floor, the next `FUN_0059b440` zeroes the fall and clears bit 5) and the
3-unit landing window -- the viewer lands on the tick of contact, as before.

### 6.4 The prone press in water: issue #22 (round 5, 2026-09-29) [read, data]

**The report** (research 90 section 9.4, #22): at spawn A of Enowapi (MP62), Shadow Falls (MP64) and Fish Hook (MP71),
holding `C` gave crouch, not prone; `setStance('prone')` would not take; the SEAL crept ~15 units over the 6 s of
the tap-hold-tap-tap run with no stick.

**Not the slope** [data, `test/traversal.test.ts`, the served tree's maps]: the three spawns stand on the bed of water
5.3, 3.8 and 4.3 deep (Enowapi's water at y -14.17 over the feet at -19.49), on ground 3.5, 20 and 1 degrees off
flat. Nothing in the game refuses prone by slope: the stance functions below read the water, and the only slope gate
on the SEAL's actions is the jump's (`FUN_0057e1b0`, decomp 440799, `actor+0x1348` against `max_slope`). The walk
does not slide on a slope either; at rest the mover at each spawn holds its feet bit for bit.

**What the game does** [read]: the stance request `actor+0x374` goes through `FUN_00552d60` (decomp 418866-418900):
prone to the dive test (`FUN_00584b00`) and else `FUN_00581660`; crouch to `FUN_00581990`. `FUN_00581660` (442436)
with the in-water bit (`+0x105e` bit 7) and the depth `+0xf88` over **2.0** does not go prone: it **rewrites the
request to crouch** (`+0x374 = 1`) and calls `FUN_00581990` instead; that one, over **8.5**, rewrites it to stand
(`+0x374 = 0`) and calls `FUN_00581c10`. So the game **substitutes** -- a prone press 2-8.5 deep is a crouch press
(from stand the stand-to-crouch clip; already crouched, nothing), and deeper a stand. The viewer's crouch at those
spawns is the game's answer; tap-hold-tap-tap there is crouch > crouch > stand > crouch, and a prone reading needs
water no deeper than 2.

**The viewer's defect, and the creep** [viewer]: `Walker.changeStance` took the prone request as asked -- the stance
prone and the `Crouch -> Prone` (or `Stand -> Prone`) clip started, its root motion (`FUN_0028c250`, round 3) carrying
the body ~8 units -- and only the next tick's water rule (`Traversal.water`, `FUN_005b56c0`'s stand-up) put the stance
back to crouch, the clip still playing out. That clip's travel is the "creep"; the stand/crouch clips of the taps move
the feet ~1.7 out and back. **The fix**: the seam `TickDriver.stanceFor` (`Traversal.stanceFor`, the water over the
feet where they stand) rewrites the press as `FUN_00581660` / `FUN_00581990` do before `changeStance` starts any clip,
for the page and the server's `MoverSim` alike (both call `changeStance`); `WalkMode.setStance` reads the stance back.
The pad's Triangle and `C` need nothing of their own. `tools/release-sweep.ts`'s want of crouch > prone > crouch >
stand holds only at a spawn in water 2 deep or less.

### 6.5 The kerb over a lower floor: the grounded step's probe origin (2026-10-02) [read, reading]

**The gap** (research 101 A7): the grounded step took `selectFloor` from the feet + `PROBE_LIFT` 5, so its window
(+ `SELECT_ABOVE` 1) ended at the feet + 6; a kerb 6 to 6.5 over the feet, with a lower floor also under the line, was
walked under for the floor below though `step_height` is 6.5. Chris's browser-beta-v5 (`chris/browser-beta-integration`
d578f347, `mover.ts` `step()`) lifted the step's origin to `step_height - SELECT_ABOVE` = 5.5 and called it a browser
consistency correction.

**What the game has** [read]: `FUN_005b5d40` keeps the highest candidate at or under the origin + 1 (socom_pc research
23 section 1.1 item 9); the origin's y is the actor's plus a bone's translation rotated by the actor matrix (research 23
section 1.2), so it moves with the pose: +5.5 in the PCSX2 spawn image, +4.7 in the recomp's, +11.2 at the skeleton
root. The game compares no floor rise with `step_height` in the walk: `step_height` (`DAT_0044c26c`, `dynamics.rdr`
+0x1c) lifts both ends of a segment query the move solver makes in its contact branch, from the actor's position
ahead along the velocity by its length plus the speed along it (at least 5.25, 10.5 standing, or 11.46;
D:L413686-413711; corrected 2026-10-09 by #111's review: this note said it ended at the moved position) (`FUN_005483d0` D:L413711-413731; the query `FUN_0031e1d0` D:L220125, the world record `+0x14c`), and a polygon that line meets steeper than `max_slope` (`+0x14 <= DAT_0044c268`, D:L413736) and not
VOLUMETRIC or LIQUID stops the move -- a face under 6.5 is not met. The face a body meets first is the wall
probes' at `step_height` (`FUN_0054aa30` D:L415167; research 217 section 2.1), the port's low probe line.

**The reading**: the grounded step's origin is the feet + 5.5 (`STEP_PROBE_LIFT_READING`, `mover.ts`), the console's
spawn measurement, which is also where his derivation landed. The origin is one per tick -- `FUN_005b0840` computes it
once and `FUN_005b5d40` selects with it, airborne or not (socom_pc research 23 sections 1.1-1.2) -- so the spawn
(`Walker.place` from `walk.ts` `respawn` and the room's spawn, PL-2), the fall and the airborne column (section 6.3)
take it too (a review finding of 2026-10-02: with the step alone at 5.5, a spawn or a landing in the 6-6.5 band picked
the lower floor and the first walking tick lifted the feet 6 to 6.5). `probeFloor` (a material or normal lookup) and
the AI maps keep `PROBE_LIFT` 5. Held by `walk.test.ts` (6, 6.25 and 6.5 kerbs over a lower floor at bases 0 and 40
stepped onto; a 7 surface walked under; a respawn and a rise under a 6.25 kerb stand on it) and `room.test.ts` (PL-2: a
top 6.25 over the record lifted a unit is the spawn's floor). Not settled: the origin while running (the bone's translation in the run's
pose), and the crouched and prone origins. W2.2c settles it: on PCSX2, walk a SEAL at a 6.25 kerb over a lower floor.

## 7. What the viewer does, the seams, the bindings, the events

### 7.1 Modelled

The ladder (contact mount at the foot and the head, the climb at 13.5 (research 206 section 2.4), the rungs, the head ray (each tick, s2.11), the foot, the slide at
0.8 g and its landing), the climb (appflags, contact, table, facing, action press, the automatic step up, the steer,
the clip's path, the hang and pull-up, the jump-grab), the peek (d-pad/Q/E held, side ray, stance clips,
camera ease, third- and first-person shifts, the pass's surface mode, no locomotion), the wade (water no floor,
depth, the factor, the stances). Tests: `test/traversal.test.ts` (18, synthetic hulls and Frostfire's), `clipPath.test.ts`
(2), `e2e/traversal.spec.ts` (Frostfire's ladder, crate and peek, with pictures).

### 7.2 Placeholders and simplifications (named in the code)

Closed in round 3: the crate/medium blend (both nodes, the game's weights), the "180" (by code, 0.883 s), "Hang jump
down" (the push, then the fall), the slide from the head, `FUN_0054e430`'s ray, the material's foot offset, the uphill
factor, the ripples and the splash, the lean's toss, the dive. Left: the climb-off's reversal on meeting another
character (the viewer has none); the ripples' `actor+0xe1` bit 4 (taken as set);
the Triangle's pressure (a hold stands in for the full press); the ladder's 13.5 is derived (research 206 section 2.4; the PINE capture owed); the
fallback clip shapes (a smoothstep with each clip's seconds, rise and travel) stand in only before the pack arrives.

Named in the code:

| name | value | stands for | status |
|---|---|---|---|
| `HANG_DROP_ROOT_READING` | `"the push's rise to the feet; the root no higher over them than the hang held it"` | "Hang jump down"'s drawn root (s3.7; HANG-DROP-RISE, 2026-11-24, a player report: letting go of a hang lifted the body over the ledge before it dropped). The PUSH's height rule, READING (re-read at the source, Fable, the main controller's, 2026-11-27): the height is the clip root's for the first 0.2 (`FUN_0059afd0` D:L456390-456395), the actor taking the rise below 0.2 (D:L456402-456406), the root written or capped at 11.487 over the feet (D:L456438-456461). As built: the push's rise (2.43, the clip root 18.82 to 21.24 at the 0.2 s key) goes to the feet and the drawn root keeps the hang's height over them (`Traversal.hangRootY`: 11.487 since LATER 1631; was 11.35 at a 30 u ledge) through the push and, as a cap on the clip's own root, through the fall. Was: the push moved the drawn root to the clip's 21.30 over the raised feet and the fall drew the clip's own root -- 12.32 over where the body hung, measured with the disc's clips (`traversal.test.ts`, the hang's RED) | placeholder level as a whole: the push's rule a reading (above); the hang's root is the original's cap since LATER 1631, and the fall's cap is not the original's (past 0.2 `FUN_0059afd0` returns without writing the root) -- the merge seat's follow-up LATER row, with the +0x105f bit 0x20, the +0x30 writer and the clip flag 0x20 |
| `HANG_ROOT_CAP_READING` | `11.48699951171875` | the root's upper cap over the feet on a forward play whose motion carries UseVelY, every frame of a hang among them (s3.7; HANG-ROOT-11487, LATER 1631): `FUN_0059afd0` caps it at 11.487 (0x4137cac0; D:L456455-456456), a reversed play (flag 0x20, `FUN_0028f190` D:L134298) writing it (D:L456460); its exits 0x24 past 0.2 (D:L456390-456391), 0x2c reversed (D:L456396-456400), the dive lookup (D:L456345-456352), `+0x1061` bit 0x02 (D:L456353-456355); "Hang" meets none and `seal_hang`'s root is 18.285 (the disc's clips), so the hang draws 11.487 (the port's feet moved to it, the world's root kept: it held 10.58 / 11.35 / 12.12 / 12.88 at 29 / 30 / 31 / 32 u). r0004 `FUN_005a0af0` the same line for line (D4 = D + 41024; the cap's split D4:L497462-497485, the UseVelY twin `FUN_005806f0` D4:L479739-479748). UseVelY on the disc: `motion.rdr` (`RUN/READERC.ZAR`), set on `seal_hang`, `seal_stand2hang`, `seal_hang_jumpdown`, `seal_hang2climbup`, their `seal_p_` twins and every climb or ladder clip, clear on `seal_ledge2hang_bw` / `seal_p_ledge2hang_bw` | reading, pending review (the r0001 read Fable's; the r0004 re-read an Opus read, Fable re-read owed after the cut -- a difference reverts or holds it). Open, named: the capped float is `+4` of the object the vtable slot `+0x88` returns (D:L456403; D4:L497427), not `this+0xfac` (D:L456368) -- whether it is `this+0xfa8` unchecked, the port naming no field; "Stand -> Hang" and "Hang -> Climb", the crate / medium / over / step-up climbs, the ladder clips (the port's `ladderRoot` 15.58) and the slide are capped the same in the original -- the port caps only the hang |
| `LADDER_PROBE_COLUMN_PLACEHOLDER` | `{ ahead: 0, lift: 0 }` | the ladder floor probe's column offset and origin lift: whether the issuer's node (r0004 0x5b6718-0x5b674c, the `+0x88` virtual's node) carries the ladder clips' root -- the port holds 15.6 on the rungs (`ladderRoot`) and 11.44 in the slide (`SLIDE_ROOT`) -- or a node at the feet (0); two readings, the smaller change kept (s2.7) | open (B-50): which node the issuer reads, by a rig read of the query's origin during a climb (r0004 0x5b6938-0x5b694c) |
| `LADDER_TOP_MOUNT_DROP_READING` | `18.82` | how far the original's body goes down through the mount from the top (the climb off reversed), its end written by nothing (s2.11): measured on MP5 (18.815-18.822, three runs, one console), taken over the 18.91 between the clip's end keys | open (HS-077): the 0.09 between them; a second map's top mount, `+0x20` each frame |
| `KNOCK_LADDER_HEIGHT_READING` | `'body'` | the height a living climber's knock starts at (viewer `net/blast.ts`; s2.11 "The knock"): the original's own body, as its death's (D4:L500765); by the code it may be the floor record (`FUN_00583ad0` D4:L481570-481574) | open (HS-077): a living climber knocked on the rungs, `+0x20` and the record each frame |
| `LADDER_RELOAD_SLIDE_LAND_PLACEHOLDER` | `'taken'` | the slide's landing's reload (s2.8) | replaced (2026-11-22) by `LADDER_RELOAD_SLIDE_LAND_READING`: the clip's `looped` read off the disc |
| `LADDER_RELOAD_SLIDE_LAND_READING` | `'refused'` | a reload's start is refused through the ladder slide's landing: its push (`FUN_0057f310`, r0004 0x584830) writes no state and `seal_ladderslide_land` is a one-shot (`motion.rdr` `looped` 0, through `motionTableFromArchive`), so state 5 holds while it plays (s2.8) | open (LATER 562): a capture (R through a slide's landing, the magazine after) |
| `LADDER_RELOAD_FOOT_READING` | `'refused'` | the foot's step-off (clip 0x2c reversed) refuses a reload while it plays: `seal_stand2ladder` is a one-shot (`motion.rdr` `looped` 0), so state 5 holds through it (s2.8) | open (LATER 562): a capture, R held at the last rung going down |
| `LADDER_RELOAD_TURN_READING` | `'refused'` | a reload's start is refused under the "180" (`seal_180`): the gate's test 4 (r0004 0x5ba6f0-0x5ba70c) refuses every code under the clip whose id is the word at 0x409cb0, which its one writer (0x5e97a8) fills with the name lookup (0x5ec760 at 0x5e9798) of the string "180" at 0x661528 (s2.8) | open (LATER 562): a capture (R during a head mount's 180) |
| `PEEK_WATER_DEPTH_READING` | `4.5` | R4P-108 (R4-MOV-PEEKWATER, L107): a crouched body in water deeper than this refuses the peek and a held one ends (`Traversal.peekHeld`; r0004's side ray 0x59c800 / r0001 `FUN_00596d60`). Read at r0004's bytes (seat-kill's review): the side ray tests crouched only (0x59c840-0x59c848), the depth `+0xf88` against the immediate 4.5f, refused iff deeper (strict, 0x59c840-0x59c88c), every frame (0x59a6e0); a standing peek in any depth is taken; r0001 has no water test. Q108-PC2 (unscored) agrees, 4.406 taken / 4.606 refused -- a reading, a capture (Q108-PC2) agreeing (a ruling cannot make a value proven); captures at 4.45 / 4.5 / 4.55 and standing are owed as confirmation. The same capture's mount / climb, airborne and claymore refusals the port already had (`peekRefusals.test.ts` pins all four) | reading, reviewed (bytes); proven by ruling |
| `DEATH_LANDING_GETUP_PLACEHOLDER` (`mover.ts`) | true | a deadly fall's `Land forward` getting up (`Get up forward`) in the free walk (`&nomatch`, `&fly`), where nothing kills; the game dies in that landing (`FUN_005af590` 466641-466728, state 8, vtable +0x90) and never gets up (`FUN_005979a0` 454470-454495 spectates or fades the body; research 80 section 6c) | open, the free walk alone: in a match -- online, or the offline match run in the page (research 91 section 20) -- the net client's `kill` sets `Walker.dead`, which holds `Land forward` (or a knock's `Land backwards`) at its last key. A blast knock's landing always gets up, as the game's own (`knockLanding_`, L446653-446700) |
| `LANDING_HIT_DRAW_READING` (`mover.ts`) | `landingHitDraw(seq)`: Knuth's multiplicative hash of the command's `seq` over 2^32 | the heavy landing's coin between `Hit stomach` (at or under 0.5) and `Hit` (`FUN_005af590` 466667-466669, `FUN_00197740`): the game draws from its own generator on one machine; the page's prediction and the match server must land one clip (a 23-unit root-travel apart otherwise, review 2 M-2), so the draw comes from the command both hold (`Walker.commandSeq`, set by `MoverSim.prepare` and by the page's walk, which numbers its ticks as the net client does, pinned by `walk.test.ts`); the coin is for a live mover: a corpse (`Walker.dead`) lands `Hit` on both ends, since its ticks carry no command (`Room.corpse`, the page's locked walk) and no seq is shared (review 3, A2) | open, a reading of the draw's source; the rule (a fair coin, the two clips) is the game's |
| `PEEK_CUTS_ACTION_READING` (`traversal.ts`) | true | a peek started over an action that gives way (`FUN_00587c20`) ends that action as the stick's cut does (a get-up standing the SEAL): `FUN_0057d810` (440451-440530) pushes the lean over it, and whether the action is popped or left beneath is not read; the mover has one action slot | open (section 4.1) |
| `LEAN_START_STOP_TICKS_READING` (`traversal.ts`) | 0 | the ticks a SEAL moving when the lean is pressed takes to stop: the web zeroes the walk on the press tick; the original falls below 0.5 within 0-7 frames (measured on the original, capture LEAN-MOVE-r0004 5cabfa5a, not yet capture-scored; its blend out of the walk unread; section 4.1, LEAN-WHILE-MOVING) | open, a reading: settled by scoring the capture's speed per frame after the press |
| `LEAN_RELOAD_GATE_READING` (`traversal.ts`) | `'start refused'` | L50 (atlas ledger row 102): no peek starts while the kit's IsReloading (r0004 0x5ad790, r0001 `FUN_005a7ab0` D:L462512-462565) answers. r0004's `CSealCtrl::PreTick` FUN_0059a6e0 writes the lean request `+0x375` only while it answers 0 (D4:L494382-494385, D4:L494396-494399; r0001's D:L453445 / D:L453456 has no gate). IsReloading (the fable review's F1): the kit's timer (`kit+0x820 > 0`, `FUN_005c2400` D:L477156-477159), thirteen stack-top reload ids, and the moving rifle / pistol overlays only (D:L462548-462553): not the moving shotgun reload or pump (`reloadClip.ts` `isReloadingClip`; the page's `Fire.isReloading`, the room's `reloadCounted`). The start: reading + measured on one console (a PC run, capture LEAN-RELOAD-r0004), pending review; not capture-scored: no lean in 19 of 19 reload rounds (still, stick 0.40, stick full), the lean one clock step (+0.0334 s) after the reload's end with the key held (the lag not pinned: owed to the capture's scoring), the moving body stopping then. The held peek is `PEEK_HOLD_CONTINUES_READING`'s (HS-059 part 1: the old reading (c), taken). *Was:* `'start refused, held dropped'` (the L50 fold, retired by the re-review) | open: the capture scored; R pressed mid-peek (standing, crouched), a long-delay shotgun, a bolt's and a pump's shot from a peek, r0004 |
| `PEEK_TRIANGLE_ACTION_GATE_READING` (`traversal.ts`) | `'info 12 (Triangle) down or Action held: no side read'` | W13 G3-3 (the atlas G3-control-zanim read, reading pending review): the controller update reads no peek side while the body is dead, the pad's info 12 is down, or Action's slot 0 is in state 2 (r0001 `FUN_00594cf0` D:L453432-453434, `bVar3` D:L453188-453199; r0004 D4:L494369-494371, not re-read here); the request stays 2 and a held peek ends. The page: `TraversalPage.input` (Triangle the pad's `stance` lane, the keyboard's C / Ctrl and the touch C by `WalkMode.stanceButtonDown`; Action the pad's Cross and the X key, state 2 down at two reads running); the room follows by the command's lean bits. Info 12 = Triangle is INFERRED from the profile's order, not read (section 4.1). Named, not fixed (the fable review's G4 / G5): Action's state 2 is counted in page frames (two `input()` reads), not the original's 30 Hz game frames -- an Action tap of ~20-40 ms at 60 Hz or more may end the peek for a frame the original never gates; and the original forces `bVar3` false with the R2 inventory open (D:L453192), the port's `actionHeld` has no such exception (the menu's pass-through of Cross / X not traced). For ATLAS: the read's wording 'the fire slot 0' is the ACTION slot 0 (its release calls the context action, D:L453221-453222) | open: info 12 read off the pad profile; a capture of a held peek with Triangle pressed lightly and with Action held, `+0x375` per frame |
| `PEEK_HOLD_CONTINUES_READING` (`traversal.ts`) | `'until the kit timer'` | HS-059 part 1 (H506; r0004, reading, pending review): a held peek goes on through the lean's own toss (section 4.4) and a reload's clip once pushed, and ENDS on a tick that starts with the kit's timer above 0 and no such clip on top (`FUN_0059a6e0` D4:L494367-494399, `FUN_005829f0` D4:L480974-480991, `FUN_005c98d0` D4:L519157-519163); the held key leans again once timer and clip are over. A shot of the M40A1, M87ELR, 870 (its 0.01 s pump timer is seen by the next frame's PreTick, D4:L521393-521414: at least one command); R on the 870, Spas 12, JACKHAMMER, and their last shell (each with a spare magazine: section 4.1, open). Kept: R at the 0.01 s `ReloadDelay` (spent in R's own frame) and an ordinary gun's last round (no timer). Not built, a reading: a launched round's timer (section 4.1). Unread: where the lean's play gets flag 0x10. *Was:* true, kept through every reload and shot | open: a recording on r0004 of a held lean through a shot of the 870 and the M40A1, an M203 round, an M4A1 emptied on auto, and R on the Spas 12 and the M4A1 |
| `LEAN_PRESS_SLACK_ADAPTATION` (match `room.ts`) | 6 | HS-059 part 1, the port's netcode, not the original's: the commands past a reload's press window (the 870's, the Spas 12's, the JACKHAMMER's) through which the room still keeps the lean down while the page's reload is on its way -- the page's timer runs in whole game frames and ends below 0, so its reload is named after the window. Ended by the reload | an adaptation; nothing to settle |
| `PEEK_STANCE_ENDS_PEEK_READING` (`traversal.ts`) | true | a stance press while peeking ends the peek and its transition plays as for a SEAL not peeking: the presses pop the stack, the lean with it (prone 442452-442467, crouch 442559-442575, stand 442582-442598), and each pop writes `actor+0x174` from the entry left on top (135104), so `state == 3 ||` (469345) no longer holds -- read; the stance functions are handed the state taken before the pop (3), for which `FUN_005817d0`, `FUN_00581c10` and `FUN_00581540` have no case, so whether the game plays a transition clip and which stance it leaves is not read; the web takes any action on the mover under a held peek as leaving state 3 (review 4). Since W13 G3-3 a press the page decides only on its fall (a light tap, the keyboard's C, the touch C, the digital pad's timed hold) ends the peek at the press through `PEEK_TRIANGLE_ACTION_GATE_READING` and plays a normal stance change; 'no transition' holds only for a press decided with the peek on (section 4.1's knock-on; PF.R39 contradicted in part, the controller's ruling pending) | open (section 4.1): the G3-3 capture cell, Triangle pressed lightly then released, `+0x375` per frame |
| `CROUCH_TOP_READING` (`mover.ts`, `STANCE.crouch.bodyHigh`) | 14 | the crouched body's column top: the standing top 20 x 0.7, the height a crouch keeps, over `min_stand_height` 10 (`dynamics.rdr`, x10; `char_dyn.cpp:421-422` names it, nothing reads it) | retired 2026-10-05 (web sprint 28, PF-16): no column -- the walls meet the size class's probe at the feet + 6.5, r 3.5, and the head line at the idle head + 2 (`WALL_PROBE_READING`, `wallProbeHeights`; `FUN_0054aa30`, research 217 §2) |
| `PRONE_ROOT_READING` (`mover.ts`, `STANCE.prone.rootY`) | 1.8 | the prone skeleton root over the feet: under the ramp's floor 2.169155 (where the camera stops lowering -- the lowest stance is the one the floor was cut for) and about a body's half-thickness, 0.18 m | retired 2026-10-05 (web sprint 28, PF-21): `seal_prone`'s `skel_root`, 2.1680 = 555/256 (`PRONE_ROOT`; research 180 §1.2, research 217 §4) |
| `PRONE_TOP_READING` (`mover.ts`, `STANCE.prone.bodyHigh`) | 9 | the prone body's column top: a body lying down is about 0.9 m high with the head and rifle up; the foot stays at 6, the step's band. The original has no column: its prone probe is a fan of segments along the travel (`FUN_0054aa30`, D:L415150-415240; research 180 §1.6), owed to PF-16. PF-05's first fix round read class 2 as a radius-8 disc at the feet + 3 -- a misreading (it froze a prone SEAL in any gap under 16), taken out in its third | retired 2026-10-05 (web sprint 28, PF-16): no column -- prone the probe at the feet + 3.0, 8.0 ahead along the travel and 3.12 across (`WALL_PROBE_READING`, `PRONE_FAN_READING`; `FUN_0054aa30` D:L415582-415621, research 217 §2) |
| `PRONE_PROBE_HEIGHT_READING` (`mover.ts`) | 3 | PF-05's first fix round: one prone probe at the feet + 3 with a radius-8 disc (`PRONE_BODY_RADIUS`), read from `FUN_0054aa30` class 2 | removed 2026-10-04 (PF-05's third round): a misreading -- class 2's 8.0 sizes a fan of segments along the travel (D:L415150-415240), not a disc; the fan is PF-16's |
| `PRONE_GATE_READING` (`mover.ts`, `Walker.proneRefused`) | 11.2 ahead, 8.0 behind, at the feet + 0.5 x step_height (3.25) | `FUN_00552ec0`'s prone gate (D:L418935-418940) through `FUN_0054d620` (D:L416194-416363): two segments, an obstacle on either refuses prone from stand or crouch; brought forward from PF-15 by PF-05's second fix round (research 180 §4.2) | **8.0 behind: proven** (2026-11-03) by ac's capture at M51's fence `worldmodel/noreg_343344/g15582` (PCSX2 r0004, 3 trials each, all identical, 2026-11-03T02:56-03:03Z; `agent-mail/evidence/eph-hunt-2026-11-01/segment-body/results/SEGMENT-BODY.md`, "02:56-03:03Z" (a)): standing facing away, the press refused at 7.00 / 7.50 / 7.75 u from the plane and taken at 8.00 / 8.25 / 8.50 u, the limit between 7.75 and 8.00; held by `segmentBody.test.ts` "M51's fence g15582" (a), a dev-disc test (no harness spec or golden trace yet); a capture of one thin fence, level ground. **11.2 ahead and the 3.25 height: a reading** (neither varied by the capture): the segments' turn by the rotation from up to `actor+0x410` (`FUN_00306d40`) taken as none, level; `FUN_005ab590`'s material filter not transcribed (the mover's walls); research 217 §2.9 |
| `STEP_PROBE_LIFT_READING` (`mover.ts`) | 5.5 | the mover's probe origin over the feet, every tick and the spawn: research 23 section 1.2's PCSX2 spawn image (+5.5; the origin is pose-dependent, +4.7 / +11.2 elsewhere), so the pick's window reaches `step_height` 6.5 (section 6.5; ported from Chris's browser-beta-v5) | retired 2026-11-09 (PROBE-ORIGIN, LATER 785): replaced by r0004's floored root per posture (`PROBE_LIFT_FLOOR_R0004`, `probeLiftOf`, `Walker.probeLift`; 11.48 standing, 5.504 crouched; the r0004 origin trace, research 80 s7) -- the PCSX2 spawn image's +5.5 was the crouched player's root |
| `SLIDE_SPAN_MEASURE_READING` (`steepSlide.ts`) | `'column'` | how `FUN_0054f330` reads the polygon's top − bottom. Research 201 §3 leaves `FUN_002dbfb0`'s two points interpretive and reads them as top and bottom the way `climb.ts` `columnTop` does: the highest and lowest edge point whose xz-projection contains the feet, or null when none does (a failed extent read slides). On a planar quad under the feet that span is the polygon's full height, so a 3-tall face does not slide a standing body and does slide a prone one (the note's test). `'vertices'` is max y − min y of the polygon, ignoring where the feet are | open, a reading; the capture owed in research 201 §3 |
| `HEADROOM_FROM_READING` (`mover.ts`) | 14 | the foot of `FUN_0057efe0(actor, 0)`'s headroom ray: the game casts from a skeleton node (`actor+0x304`) + 2 (decomp 441218) to the feet + 19 (441214); the node's height is not in hand, so the ray starts at the crouch column's top | retired 2026-10-05 (web sprint 28, PF-15): the node is the hips (`actor+0x304`, D:L419618-419619), the foot the stance's idle hips + 2 on both ends (`HEADROOM_HIPS_READING`, research 217 §1.2) |
| ~~`LADDER_STICK_INTO_READING`~~ (`traversal.ts`) -- retired 2026-11-11 (LC-1, section 2.6: the mount is the press's) | `'pushing into the face'` | the ladder mount's stick test (a wish pushing into the contact's face, `(wish . n) <= -0.02`), which `FUN_005b4b40` (D:L469562-469676) does not have; kept so a contact held up to 24 (`FUN_005b3890`) does not snap on a SEAL who brushed the rungs and backed off facing them (section 2.5) | retired 2026-11-11 (LC-1): the mount is the Action press's; nothing mounts on a touch |
| `LADDER_STILL_CAST_ACTORS_READING` (`traversal.ts`) | `'every actor'` | `ladderHits`' still cast along the facing runs for every actor, room bots and remotes included; the original casts for the local player only (D:L415036-415055: vtable +0x30, bit 0 of +0x268 under the 0x44d4d0 flag) (section 2.5) | open, a reading |
| `LADDER_MATCH_READING` (`traversal.ts`) | 1 | `ladderOf`'s match of a contact to its ladder record: within 1 of the plane, half-width + 1 across; no source (the original reads the contact's polygon, no ladder list); 1 is `findLadders`' `SAME` (section 2.5) | open, the port's own |
| `LADDER_OCCUPANCY_READING` (`traversal.ts`) | `'not modelled'` | `FUN_005b3ce0(a, 2)`'s refusal of a ladder another SEAL is on (D:L469167-469173) or whose reservation is pending (`+0x1062`, D:L469166), and online the host's ClimbAsk / ClimbOK (`FUN_002b9f60` D:L468438-468481): the port keeps no occupant and its wire no claim, so two SEALs may take one ladder (section 2.6) | open, a reading; LC-3 (a wire field, the main controller's); a two-console capture settles it |
| `LADDER_OFFER_CONTROLLER_READING` (`traversal.ts`) | `'not modelled'` | for one controller kind (vtable +0x30 true) `FUN_005b3ce0` also asks +0x38's +0x3f4 == 7 and (+0x448 & 7) != 0 (D:L469174-469189), and `FUN_0057f2a0` reads +0x172 0x2 for the mount (D:L441303-441308); which controllers is unread (section 2.6) | open, a reading; read the vtables |
| `LADDER_OFFER_MOTION_READING` (`traversal.ts`) | `'not modelled'` | `FUN_005b3ce0` refuses the offer while six motions play (`FUN_00577e40` on 0x2a, 0x21, 0x2c, `DAT_003dec80/90/a0`, D:L469197-469210), beyond `climbOffered`'s gates (section 2.6) | open, a reading; name the six, a capture of CLIMB during each |
| `LADDER_AIRBORNE_OFFER_READING` (`traversal.ts`) | `'ground only'` | the port offers a ladder on the ground only; `FUN_00593500` offers CLIMB in a jump or landing (D:L452279-452290) and `FUN_00550ef0` has a mount path under the motion flag 0x40 (section 2.6) | open, a reading; a capture: a jump into the rungs, Cross in the air |
| `LADDER_DROP_FLAG_READING` (`traversal.ts`) | `'never set'` | `FUN_005b3890`'s drop of a ladder contact on bit 1 of `seal+0x1061` (D:L469004-469005): what sets the bit is unread (section 2.5) | open, a reading; read the writers of `+0x1061` |
| `LADDER_CONTACT_REMOVAL_READING` (`traversal.ts`) | `'dropped'` | a ladder contact the mover already holds (`Traversal`'s copy, or the walker's restored one) is dropped before a new offer when its collision owner or an ancestor was removed since -- the port's own reading: the node gate of `FUN_002d3030` D:L175073-175074 / `FUN_002d2890` D:L174789-174792 covers fresh rays only (the previous move's hits, filtered in `ladderHits`, are that half); the original's held `+0x1090` across a scripted removal is untraced (`FUN_005b3890`, `FUN_005b3ce0`, `FUN_005b4b40` inspected, section 2.9) | open, a reading: the capture of section 2.9's Unread item 1 (Foxtrot's ladder offered when its strike lands, then Action) |
| `WEAPON_LINE_LENGTH_READING` (`weaponLine.ts`) | 59 lengths by `WEAP_GEO` name; the M4A1 SD 22.9303 | the weapon line's length, `FUN_0054e8f0` D:L416892-416902: 2 x the held model's `|bbox x max - x min|` (its `nparams` +0x40 bounds), unless the model's byte +0x5f has bit 6 (0x40) set (D:L416894), when `FUN_00541510` walks the +100 chain (D:L408768 on) -- no weapon model on the disc sets it (the byte is 0x80 or 0xa0; `weaponLine.test.ts` over `WEAP_GEO`'s 59) (s3.8) | open, a reading (the disc's bounds through the repository's readers, Frostfire's and M51's archives alike); **the M4A1 SD's 22.930 proven** (`WEAPON_LINE_M4A1_SD_PROVEN`: ac's RDRAM read on r0004, 2026-11-04 09:16Z, its bounds x -3.679799 to 7.785366, the flag byte 0x80, bit 6 clear), inside the capture's 22.5-23.4 reach |
| `WEAPON_LINE_ONE_SIDED_READING` (`weaponLine.ts`) | true | READING (2026-11-23; seat-kill's key-job read pilot/kill/keyjob-weapon-line.md, pending review): the face test's side mask is per collision node (r0004 0x2ef7a0): 0x30, both directions, only where the node's `+0x80` bit 1 is set, else 0x20, one; the bit is set on no map node (stores 0x1ff8f4, 0x348708, 0x559c4c) and clear on the bone boxes, so front-only is the original's for the hull (no hull node two-sided; the particle DI node, two-sided, is dropped by the line's consumer; bone boxes take their own test); r0001's twin: `FUN_002d2890` D:L174831-174837 | a capture with the line starting behind a face (it does not meet it) |
| `WEAPON_LINE_POLYGON_SET_READING` (`weaponLine.ts`) | `'movement'` | READING (2026-11-23; the same read): the surface word's bit 1 set and, with r0004 0x450b20 at 0 (by brackets around its writer's calls, not a trace), bit 18 (`m_cameratype` bit 0) clear; the ground bit untested (the filter's r0001 twin: `FUN_002d2890` D:L174845-174862), so floors are in -- the port's movement set exactly (22 r0004 maps, 202,305 faces, 0 disagree) | -- (LATER 682 done) |
| `WEAPON_LINE_BODIES_PLACEHOLDER` (`weaponLine.ts`) | `'hull-only'` | PLACEHOLDER (2026-11-23; the same read's F7): the original's cast walks each cell's object list and switches only its own model's collision off (r0004 0x552fd0-0x552ffc / 0x553110-0x553128; 0x33b770 excludes no node), so a bone box (ditype 3, PERSON kept) may stop the line at another player pressed within its length; not traced running; the port walks the hull only | a capture of a body pressed against another within the line's length (does the stored contact form), then a read of the contact's use |
| `WEAPON_LINE_ITEM_MODEL_READING` (`weaponLine.ts`) | `'by-mount'` | READING (2026-11-23; seat-kill's key-job read pilot/kill/keyjob-weapon-line-item.md, pending review): `+0xf79` picks the BODY's mount at actor+0x388 (1 rifle, 2 pistol, 3 grenade never built, 4 launcher), not a kit entry, and no item rewrites it: the firearm's model with any item up; the launcher's with a launcher up (the LAW: AT4 21.3236), none where the model has no firepoint node (`WEAPON_LINE_NO_FIREPOINT`: RPG7); none after a launcher then an item (`Walker.weaponLineMountNone`) | G1 the launcher mounts' models (`WEAPON_LINE_MOUNT_MODEL_READING`); G2 an item-path aim-point refresh; G3 actor+0x388's writer; G4 the line when dead |
| `WEAPON_LINE_MOUNT_CASES_READING` (`weaponLine.ts`) | `'dismount-abandon-handover unported'` | READING (2026-11-23, the part 2 review's F3): three read cases the port does not carry -- a dismount into a kept item slot writes the empty mount (r0004 0x54abdc: no line); a launcher abandoned by moving goes to the kit hand's mount (r0004 0x5569d8); the rifle/pistol flip comes at the swap's hand-over, the port's at its start (G5) | captures of each with the line's slot logged |
| `WEAPON_LINE_MOUNT_MODEL_READING` (`weaponLine.ts`) | `'kit-model'` | READING held by a capture (WEAPONLINE-LAUNCHER-r0004, Shadow PC 2, LAN Sandstorm, 2026-11-23; unreviewed): the launcher mount's model is the kit launcher item's own -- the LAW up (`+0xf79` 4) formed the contact at 21.3 u, not at 21.4 (the AT4's 21.3236 held); the RPG-7 up (`+0xf79` 4) formed no line at 8-21 u; the M4A1 SD control 22.3-22.8 / not 23.0; actor+0x388's writer (G3) unread | the capture's second reader |
| `WEAPON_LINE_MOUNT_NONE_PLACEHOLDER` (`weaponLine.ts`) | `'unwired'` | PLACEHOLDER (2026-11-23): the 'none' mount (a launcher then an item: no line until a firearm is raised) is not wired -- neither room nor page keeps the body's last raised mount, so `Walker.weaponLineMountNone` is unset and the port keeps the firearm's line there; coupled to G2 (an item-path aim-point refresh) | a read of G2 and G3, then the last-mount state on room and page |
| `WEAPON_LINE_BOTS_PLACEHOLDER` (`weaponLine.ts`) | `'cast'` | whether the port's bots cast the weapon line | replaced 2026-11-04 by `WEAPON_LINE_BOTS_READING` (below), the controller's ruling between readings (6d) |
| `WEAPON_LINE_BOTS_READING` (`weaponLine.ts`, read by `matchBots.ts` `adopt` / `release` / `dispose`, match `room.ts` `newSim` for an AI seat, `climbDiscovery.ts`, `navigation.ts`'s ladder probe, `hostageFollow.ts` and the zombies' `mode.ts` / `obstacle.ts` into `Walker.weaponLineCast`) | `'none'` | the port's bots cast no weapon line: the original casts it only when the body's controller (`actor+0xc0`) answers its vtable +0x2c (D:L416630-416633); `CSealCtrlAi`'s table 0x6693f0 holds `FUN_00575c30` there (the ELF's word at 0x66941c), whose two instructions return 0 (`jr ra`, `v0` = 0 in the delay slot) -- re-read on the disc's `socom2_game.elf` 2026-11-04, as research 334 s9 and 199 s12.5 read it -- where the local player's `CSealCtrl` (0x6694b0) holds 0x5431f0, returning 1; the port's bots are the AI's model (`MoverSim.ai`, `IsAi`). The same on r0004 (OT.R97): the r0004 investigation's function-diff table (`scratch/code-diff/classify.json`) pairs the cast `FUN_0054d9a0` with r0004's 0x552790, 'changed' (raw_diff 97 of 674 words), whose recompiled output (`FUN_00552790_0x552790.cpp`) still loads the controller's vtable +0x2c, calls it and branches on the answer (0x552f74-0x552f8c) before its `+0x1344` read; `FUN_00575c30`'s twin 0x57b010 is 'same' (raw_diff 0; `FUN_0057b010_0x57b010.cpp`: `jr ra`, `v0` = 0). The r0004 `CSealCtrlAi` vtable slot itself is not re-read. The controller's ruling between readings (6d, 2026-11-04, for the owner to see; plan Log). With or without it the bots' 40-tall app-4 climb passes (`botClimbNavigation.test.ts`, the jump reading no contact) (s3.8) | reading, pending review (the vtable word re-read by the implementer; a reviewer's re-read owed); `CRemoteCtrl` (0x5e6250) answers 0 too -- the room's simulation of a remote human casts, as that human's own console does |
| `DIVE_ROOT_FALL_READING` (`traversal.ts`) | 98.100006 | the dive's hidden timer's speed gained a second on the ground: `FUN_0059b440`'s literal (D:L456552-456557), not the table's 235 (section 6.1, DIVE-ROOT) | open, a reading, pending review; a memory trace of `+0x133c` and `+0xfac` through a dive settles it |
| `DIVE_ROOT_SEED_READING` (`traversal.ts`) | 235 x 525/15734 (7.84) | the timer's speed at the hold's end: one airborne frame of gravity (D:L456496, after the reset D:L466797-466802) (section 6.1) | open, a reading, pending review; settled by the frame's order (`FUN_005af930` D:L466809, `FUN_005b0420` D:L467105, `FUN_0057a330` D:L439149) and the hold's 6 or 7 frames, or a memory trace |
| `DIVE_END_BLEND_READING` (`traversal.ts`) | `"the animator's own end"` | the blend from the dive's play to the prone base after the pop at rest (`FUN_00589aa0`, D:L418158-418163), unread (section 6.1); the port's animator cross-fades into its next play -- the prone base's (0.4), a crawl's (0.4) or a turn's (`seal_prone_turn`, 0.9) -- and the seam (`Traversal.rootY`: the room's hit volumes and shot cone, the bots' aim) follows that play's clock (`diveEnd`, `diveEndPlay`; review F2 and the second review) | open, a placeholder; the pop's blend read, or a capture of the root from rest to prone |
| `DIVE_AIR_END_READING` (`traversal.ts`, read by `Traversal.diveTick`) | `'on the floor'` | where a dive carried off an edge ends (LATER 1816, the review of record of #1110's F2): the port keeps it current through the whole fall, the clip held at its last key once it runs out, the landing the dive's (no clip alive, prone kept) and the end at rest on the floor; whether the body tick's general end of the action on top (D:L418172-418203; the `+0x28` 0x40 skip D:L418174, `FUN_00582540` D:L418193) ends it in the air when the fall outlasts the clip's 1.406 s -- `Jump fall` then pushed (D:L466956-466969) and the landing the ordinary one (D:L466910) -- is unread (section 6.1) | open, a reading, pending review; the dive entry's `+0x28` word and `FUN_00582540` read for the dive's clip, or a capture of a dive off a ledge whose fall outlasts the clip |
| `DIVE_LAND_DEATH_CLIP_READING` (`mover.ts`, read by `Walker.land`'s dive branch) | `'landDeath'` (`Land forward`) | the clip a fatal dive landing lays on the corpse (LATER 1816): the original's dive landing pushes on its dead branch the clip `FUN_005a0950(actor, 3, 2)` picks (`FUN_00580360` D:L441944). `FUN_005a0950` has two branches, chosen by the actor's controller callback (`+0xc0`, slot `+0x2c`) and a mask test on `+200` (D:L458906-458920): a count at 0x44d054 (D:L458922) and a list at 0x44d058 (D:L458931), falling back to `DAT_0044d0c4` (D:L458933, D:L458936); or a count at `DAT_0044ce74` (D:L458943) and a list at 0x44ce78 (D:L458952), falling back to `DAT_0044cee4` (D:L458954, D:L458959). Both pick AT RANDOM among the entries (`FUN_00197740()` modulo the count, D:L458928-458929, D:L458949-458950). The entries are unread: `Land forward` is the port's stand-in, and with a count over 1 the port's one fixed clip differs from the original's random choice in kind, not only in value | open, a placeholder (named `*_READING` by the main controller); the two lists' entries for (3, 2) read at their data, which branch a dying SEAL's actor takes, and the count -- or a capture of fatal dive landings reading the clip id pushed, over several trials |
| `DIVE_KNOCK_READING` (`traversal.ts`; the knock's choice in `net/blast.ts` `blastKnock`) | `'prone cover'` | what a blast's knock lays on a living diver (LATER 1816, F1's second twin): the port's `blastKnock` sees the dive's prone posture and lays `Prone cover`, the flight going on under it in the air (`Traversal.reset`); by the reading the original's diver carries the posture word 6 (`FUN_0057e540` D:L440898), the `Prone cover` branch asks for 2 (`FUN_0057e770` D:L441003), so it takes the knock's fall with the knock's velocity (D:L441040-441078) -- a departure of `blastKnock`'s posture test, older than LATER 1816, owed there (section 6.1) | open, a reading, pending review; a read that nothing between the dive's press and the knock writes the word 2, or a capture of a blast on a diver |
| `RIPPLE_NODE_BASIS_READING` (`traversalPage.ts`) | `'identity, world-rooted'` | the wading ripples' node `actor+0x1380`: `FUN_005b52b0` writes only its translation, the water point (`FUN_003157d0` D:L469859); the basis it is made with and whether it hangs under another node are not read (no other `+0x1380` reference in the decomp), and the port holds it at the identity in the world's frame, so the ripples' 0.8 and 0.2 offsets go straight up (s5.4) | open, a reading, pending review; the actor's constructor read, or a memory read of `+0x1380`'s matrix while wading |
| `REMOTE_WAKE_PACE_READING` (`remotePlayers.ts`) | `"the snapshot's velocity"` | the pace class (still, walk, run) of another body's ripple: `FUN_005b52b0` takes it from the body's own velocity (`FUN_0058a820`, speed^2 at 0.25 and 400); whether the remote controller (`CRemoteCtrl`) writes that velocity on another console's copy, and from what, is not read; the page takes the room's replicated `vx` / `vy` / `vz` (s5.4) | open, a reading, pending review; a read of `CRemoteCtrl`'s writes to the body's velocity, or a capture of another player wading on a second console |
| `REMOTE_WAKE_HOSTAGE_READING` (`remotePlayers.ts`) | `'none'` | whether a hostage's body wakes: the probe chain to `FUN_005b52b0` is read for the SEAL bodies; whether the hostages' bodies run it is not, and the page keeps no hostage's wake (s5.4) | open, a reading, pending review; the hostage body's table read for the probe slots |
| `STANCE_HOLD_S_PLACEHOLDER` (`stanceButton.ts`) | 0.4 s | how long Triangle (the pad) or `C` (the PC) is held before it means prone: the game reads the button's pressure, not a time (a light press toggles crouch at release, a full press goes prone at once; `host_crouch_shortcut.h`, KNOWN R139), and a browser's button is only on or off, so the owner's rule (2026-09-28: tap crouches, hold goes prone) needs a length | open, the owner's to set (handoff section 6) |

Retired: the airborne column's `step_height` allowance (section 6.3; the ground's pick replaced it, OWNER-5).

### 7.3 The seams (re-applied over the MOTION rewrite at the merge of `claude/web-viewer-playtest-fixes`, 3e673174)

- `walk.ts`: `GROUND_FIELDS` 6 (`appflags` packed; `WorldPoly.appflags`); `TickDriver` / `TraversalHooks`
  interfaces; `Walker.driver`, whose `tick` runs first in `Walker.tick` (before the jump lock and the actions),
  returning true when it moved the mover; `Walker.setAirborne(on, vy)`, which also ends the action, the jump and the
  carried velocity (a jump-grab ends the running jump; a hang's let-go starts `Jump fall`); the water's
  `stickFactor` before the air / ground split; `WalkMode.useTraversal`, `traversal()`, `action()`, `lean()`,
  `attachMoves` (where `stand()` makes the `Walker`), the move's yaw held in `look()`, `moves?.reset(w)` in
  `setCamera`, the peek on the camera and the move's root under the posed one in `cameraTick()`, the peek's shift and
  the move's root in `follow()`'s first person, `PlaySnapshot.traversal`; the jump and a stance change refused while
  `busy()`; `stance_` kept with the mover's after the ticks. Every line is marked `TRAVERSAL SEAM`.
- `animator.ts`: `MoverSnapshot.traversal` (`TraversalPose`: clip, frame, loop, rootY); `step` hands it to
  `traversalStep`, a one-node play keyed `trav:<clip>` at the move's key, its `zanim_callback`s fired through `onEvent`
  as the phase passes them, `rootOverride` setting the root's height in `pose()` -- so `rootY()`, and through
  `WalkMode.setPosedRoot` the camera, carry the move's root.
- `playerCamera.ts`: `peekShift`, `localCamera(rootY, pitch, peek = 0)`, `PlayerCamera.peek`,
  `firstPersonPeekShift`, `isPeekCameraSurface` and `cameraPass`'s `accept`.
- Round 3: `TickDriver.stickScale` (the slope and the water per axis) and `Walker.glide(dx, dz)` (the dive's carry);
  `TraversalHooks.jump`, `stanceButton`, `dive`, `peeking`; `WalkMode.setStance('prone')` asks the dive first;
  `PlaySnapshot.peek`; `TraversalPose.holdRootTurn` / `blend` in the animator; `Effects.spawn` (a run's handle);
  `grenade.ts`'s stance takes the peek.
- `gamepad.ts`: the `action` lane on Cross (standard button 0), `leanLeft` / `leanRight` on the d-pad's Left / Right
  (14 / 15), walk-only (`ACTION_WORDS`); `ui.ts`'s walk hint names X, Q / E, Cross and the d-pad.
- `main.ts`: `TraversalPage` (with the audio's `play` / `onLand`), `TRAVERSAL_CLIPS` in the play request, `setClips`
  on the play data, `padLanes(before, after)` in `padFrame`, `input()` before `walk.frame`, `hudFrame(hud)` and
  `hud.feed({ climb: traversal.hudClimb() })`; the hook's `traversal()`, `action()`, `setLean()` (`hook.ts`).

### 7.4 Bindings

| control | the game's | the viewer |
|---|---|---|
| Cross (button 0) | Action (climb, the ladder slide) | the `action` lane, on its press, walking |
| Square | Jump | jump (the owner's layout) |
| d-pad Left / Right (14 / 15), held | peek left / right | the `leanLeft` / `leanRight` lanes, walking |
| keyboard X | (the pad's Cross) | the action, on its press, walking |
| keyboard Q / E, held | (the d-pad) | the peek left / right, walking (the fly camera's down / up) |

### 7.5 The sounds and the events

The traversal's clips play in the animator, so their `motion.rdr` callbacks sound through `Play.onEvent` ->
`WalkSounds` -> `GameAudio.onAnimCallback` like any clip's: `ladder_rung` (CZANIM `ladder_rung`, `.STEP_LADDER` at the
hips; reCOM's SOCOM 1 `sounds.rdr` `SND_STEP_LADDER ONESHOT RANGE(30,200)`), `climb_up` (`.CLIMB_UP`), `pull_up`
(`.PULL_UP`), `jump_whoosh` (`.JUMP_WHOOSH`). The wade's steps and a fall into water are the bed's `UNDERWATER`
material's (`.STEP_WATER`, `.FALL_WATER`) through the footfalls and the landing. `TraversalPage` sends only what no clip
carries: the slide's `~LADDER_SLIDE` (0x65f558, `FUN_00344f30` decomp 461031; the audio plays one pass of the loop)
[corrected 2026-10-14, PAR-89, history kept: `FUN_00344f30` at D:L461031 is the handle's lookup at the map's load, not a
play; the loop is held for the "Ladderslide" action's whole life (`FUN_00550ef0` D:L418407-418422), research 305
section 6] and
the slide's landing (`onLand` at its contact speed). Every `TraversalEvent` also goes out on `window` as
`s2u:traversal`: `ladderMount {from}`, `ladderRung {y}`, `ladderDismount {at}`, `ladderSlide {on}`, `ladderSlideLand
{speed}`, `climbStart {kind}`, `climbUp`, `pullUp`, `jumpWhoosh`, `climbEnd {kind}`, `waterEnter {depth}`, `waterLand
{depth}`, `waterLeave`.

**The HUD** (`./hud`, research 87): the climb prompt as `Hud.feed`'s `climb` (the step up and the vault as `low`: one
bitmap for all), the ladder's `action_slide.tif` through `Hud.setAction('ladder_slide')` while on a ladder.

**The jump** is the walk's (research 80): the standing jump stays on the floor (its rise is the clip's), so a ledge is
climbed from it as from the floor; the running jump's 79.9 up lifts the feet 13.6, bringing a 36 ledge into the table's
32 while the contact holds -- the jump-grab, pinned in `traversal.test.ts` on the walk's own `Walker.jump`.

## 8. The states [read]

`seal+0x174`: 0 stand, 1 crouch, 2 prone, 3 peek, 4 hang, 5 ladder, 6 in air, 7 idle, 8 dead, 9/10 carrying/carried
(the dispatcher decomp 445166-445230; reCOM `zseal.h:58-72`). Entering 8 drops a hang or a ladder: `FUN_005af590`
calls `FUN_005a5da0` on state 8 (466696-466699), the blast's death before it (440992-440993) -- the web's corpse leaves
the move and falls (`walk.ts` `setDead`, the room's `kill`; review 2, M-4). `DAT_003deae8` "Jump" (0x661510) is an anim type, not a
state. The traversal anim types: Jump launch/fall/land/land hard, Step up, Stand -> Hang, Hang, Hang -> Climb, Hang jump
down, Ledge -> Hang backwards, Hop down forward/backwards, Climb crate/medium/over, Stand -> Ladder, Climb ladder, Climb
off ladder, Ladder -> slide, Ladderslide, Ladderslide land, Falling, Land soft/hanging, Fall forward, Get up forward,
Slide, Prone crawl/turn/strafes/cover, the peeks, 180. No roll, mantle beyond the climbs, rappel, zipline or swim.
