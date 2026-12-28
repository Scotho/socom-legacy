# 440 -- C4 takes the aim's opaque record: a pane, a fence or a net is looked through (LATER 276)

- Date: 2026-11-16. Branch `agent/wm-swap-c4glass`, base `origin/agent/next` e727e644b2. The bugs intake's item 1
  after v0.4.23 (the owner: "fish hook you can c4 windows (we noticed this before but could not identify what
  prevented them from being placable on them ...)"); answers LATER 276.
- Track: simulation. Status: **reading, pending review** -- source inspection of the r0001 decompilation
  (`socom2_game.elf.decomp.c`, cited `FUN_<addr>` and `D:L<line>`) and of the disc through the repository's readers.
  A fresh reviewer's re-read at the source is owed. **Nothing here is measured on the original running.**
- Evidence kinds, kept apart: **(D)** source inspection of the decompilation; **(S)** the disc read through the
  repository's readers (`materials.rdr` SOILS: `scene/src/projectile.ts` `SOILS`, checked against the file by its
  test; the maps through `loadSimMap`); **(P)** source inspection of the port; **(O)** the original running -- one
  manual check relayed by the owner on 2026-10-22 (LATER 276: planting on the tested window was not possible), not a
  capture and not scored.
- New names (section 5): `c4AimPick` and `actionLine` (`viewer/src/equipment.ts`), functions, and one reading,
  `C4_THROUGH_REACH_READING` (section 7; retired by section 8). Section 8 (LATER 1139) adds `C4_HIP_REACH_SQ` (proven),
  `hipPoint` and the reading `C4_HIP_POINT_READING`, and retires `C4_REACH_READING` with it. No `*_PLACEHOLDER` is added
  or changed.

## 0. The answers

1. **The original's C4 target is the aim ray's opaque record** (D; section 1). `FUN_005aa6e0` keeps two records
   per frame: the opaque record (`body+0x3c0`..`+0x3dc`: point, surface, normal, node), which is the nearest hit the
   material rule keeps, and the action record (`+0x3e0`..`+0x3fc`). The C4 settle, the plant's start and the plant's
   callback read only the opaque record. So C4 never reads the action record.
2. **A pane is never C4's target** (D, S; section 2). The material rule passes over a hit whose material is
   VOLUMETRIC, LIQUID or of `PENETRATION` >= 0.98 without PICKUP. GLASS (0.99), GLASS_MEDIUM (0.985),
   METAL_GRATE_THIN (0.985), CAMO_NET (0.98) and CHAINLINK_FENCE (0.98) are all looked through. A surface the aim
   looks through is never the aimed object, so it is never asked whether it accepts a charge.
3. **What lies behind one can be** (D; section 3). Neither the plant's start nor its callback tests a line from the
   head or the body to the point. The only tests are: the opaque record's node accepts the charge, the point within
   the hip's reach (`body+0x208 < 396`), the settle run down, and the callback's own material checks. So a
   destructible seen through a pane, a fence or a net, nearer than anything kept on the ray and within reach, is
   planted on, at the opaque record's point. The charge goes on the surface behind and nothing sits on the glass.
   No glass needs to break first. **Whether a real map offers such a place** within reach is section 4's sweep.
4. **The port differs on both sides** (P; section 3). The page picks C4's surface with `aimPick`: the first face
   that the movement does not skip, with no material rule. So a pane that takes the charge (Frostfire's `pane1`,
   shield 0, research 210 section 6) is planted on. 
5. **The change** (section 5, ruled by the main controller): the page picks on the opaque record (`c4AimPick`), and a plant reached through a looked-through face is taken only inside the original's read reach,
   `C4_THROUGH_REACH_READING` (19.9 u). Of the C4 targets on the disc, 21 panes and bottles are no
   longer plantable; the 10 mixed keep a kept face (section 4).

## 1. The two records and who reads them (D)

- `FUN_005aa6e0` (the camera's aim ray; research 84 section 19, 179 section 11) walks the query's hits
  (D:L464126-464199). For each one, D:L464145-464160 decide whether it is kept: an empty material slot is not kept;
  a surface whose `m_cameratype` nibble is 1 is not kept; otherwise it is kept unless its material's flags
  (`+0x3c`) have bit 0 (VOLUMETRIC) or bit 1 (LIQUID), or its `PENETRATION` (`+0x24`) is >= 0.98 with bit 4 (PICKUP)
  clear (D:L464149-464151). The nearest kept hit by squared distance is the opaque record
  (D:L464162-464170). A hit that is not kept is tested for an action node (D:L464171-464195).
- The opaque record is written at D:L464272-464290 (`+0x3c0`..`+0x3dc`; `pfVar14[7]`, the hit's node, at `+0x3dc`),
  or cleared to none at D:L464259-464271. The action record is written at D:L464291-464314.
- **The settle**, `FUN_005be6f0`, reads the opaque record's node from `body+0x3dc` (D:L475130-475138). It restarts
  the 0.2 s clock whenever that node is none, another node, not plantable (its `+0x94` interface's vtable `+0x10`) or
  moved since the last frame (D:L475139-475197; research 210 section 9).
- **The plant's start**, `FUN_005be9a0` (the C4 branch, `cVar4 == -0x69`), reads the node again from `+0x3dc`
  (D:L475380). It asks that node's `+0x94` interface whether it takes the charge (D:L475387-475388; `FUN_002739b0`,
  research 210 section 9) and takes the point from `FUN_005aa6d0` (`return body + 0x3c0`; D:L475399). It
  requires `body+0x208 < 396` and the settle at 0 (`body+0xe84`) (D:L475400-475405), then saves the record whole
  (`DAT_0066b680`..`DAT_0066b69c`, the node at `DAT_0066b6a0`; D:L475406-475419) and starts action 0x3e.
- **The callback**, `FUN_005c1970` (item 0x97), works on the saved record (D:L476905-476985). It asks the saved node
  again whether it takes the charge and whether it has stayed where it was (D:L476905-476940). It refuses material
  index 1, `PARTICLE_SYSTEM` (D:L476966-476974), and the name at 0x65f8c8, `INVISIBLE_DI` (D:L476975-476977; research
  210 section 9). It sets the charge down only when the material's bits 0 and 1 are both clear (D:L476979-476985).
- No line from the head, the hip or the camera to the point is tested anywhere in that path (D:L475379-475453,
  D:L476905-476985: read through; the only geometric tests are the reach and the settle's "moved").

## 2. The materials the aim looks through (S)

From `materials.rdr`'s SOILS (`scene/src/projectile.ts` `SOILS`), applying section 1's rule. A material is looked
through if it is VOLUMETRIC, LIQUID, or has `PENETRATION` >= 0.98 without PICKUP:

| looked through | why |
|---|---|
| `ACTION` (1), `INVISIBLE_DI` (1) | `PENETRATION` >= 0.98, no PICKUP |
| `GLASS` (0.99), `GLASS_MEDIUM` (0.985), `METAL_GRATE_THIN` (0.985), `CAMO_NET` (0.98), `CHAINLINK_FENCE` (0.98) | the same |
| `WATER` | LIQUID |
| `LEAFY_TREE`, `GRASS_VOL`, `BUSH_VOL`, `SNOWY_GRASS_VOL`; built-in `PARTICLE_SYSTEM` | VOLUMETRIC |

Kept: everything else, including `ITEM` (1, PICKUP), `PERSON` (0.97), `METAL_RAILING` (0.95), `GLASS_THICK` (0),
`GLASS_OPAQUE` (0) and `BROKEN GLASS` (0).

A consequence the port has not drawn: `INVISIBLE_DI` is itself looked through by the aim. So the callback's name test
(section 1) can match only a saved record whose material reads `INVISIBLE_DI` at the callback and did not at the aim.
On an unchanged surface that is never.

## 3. What the port does today (P)

- **Page** (`viewer/src/grenade.ts` `c4Pick`, `c4Now`, `c4Tick`): `aimPick(grid, eye, far, defaultMaterial)`
  (`viewer/src/equipment.ts`), the first surface along the view whose surface word lacks `SURFACE_SKIP`, with no
  material rule, no front-face rule and no `m_cameratype` rule. Its comment calls this "C4's opaque aim point
  (`+0x3dc`)", but it does not apply the opaque record's rule.
- **The port's opaque record already exists**: `actionRayDetail` (`viewer/src/equipment.ts`) applies the eye query's
  admission (`aimQueryAdmits(p, 'eye')`), the front-face and first-face-per-owner rules of `FUN_002d2890`, and
  `aimHitKept` (`viewer/src/net/aimQuery.ts`; `aimPickBlocks`, `scene/src/projectile.ts`). It keeps the opaque hit,
  but returns it only as the fallback of `.pick` (an action hit nearer than it wins). Its `opaquePath` names the node
  but not the point or the polygon.
- This part isn't published.

## 4. The disc: which C4 targets carry looked-through surfaces (S)

The sweep: a throwaway dev-disc test on `agent/wm-swap-c4sweep` efc31c29ae (never merged), run on a box with the disc
(record `box/wm-swap-c4sweep-efc31c29a/keep/c4-sweep.txt`, sha256 c5656d1a04b7..., exit 0). For every MP map, every
destructible that takes C4's `Explosion_Damage` 18 (`SceneHealth.c4TargetAt`), its bound polygons split by section 1's
rule (`aimPickBlocks`, and `m_cameratype` 1 not kept). **Totals: 85 targets only kept faces, 10 mixed, 21 only
looked-through faces.** The looked-through materials on C4 targets: `GLASS` on 21, `INVISIBLE_DI` on 8, `SNOW`
(`m_cameratype` 1) on 2.

**The 21 no longer plantable (the original's aim looks through them)** -- every one a pane or a bottle, all `GLASS`,
none an access barrier or a bomb target:

| map | object (target path) | faces |
|---|---|---|
| MP2 | `door_slab` on `worldmodel/bdoor_4/door1=door1/door_slab/pane1`, `wdoor_1`, `wdoor_2` (3) | GLASS x2 each |
| MP6 | `beer1`..`beer7` (`worldmodel/beerN`) (7) | GLASS x12 each |
| MP6 | `beer8`, `beer9` (`worldmodel/beerN`, the `mp6_bottle` model) (2) | GLASS x8 each |
| MP71 | `wframe` on `worldmodel/h8wc1`, `h7wc2`, `h7wc3`, `h7wc4` `/window01=window01/wframe/wglass` (4) | GLASS x2 each |
| MP73 | `wglass` on `worldmodel/comm_hi/window02` (x2), `comm_low/window02` (x4), `b_hut61/window01` (x80), `special_windows/window04` (x4), `mywc20/window01` (x16) (5) | GLASS |

How each kind breaks in the original otherwise: MP2's panes take a rifle round (`door_slab`'s health block: health 1,
armour 0, shield 0, research 210 section 6 -- a reading of the disc, and the port's `fire` and `blast` break them). The
bottles' and MP71's and MP73's windows' health blocks are **unread here**: the sweep says only that each takes a charge
of 18 (health above 0, shield at most 18); whether a round or a blast breaks each is not read in this note.

**The 10 mixed keep a kept face** by material -- MP1 `outhouse1`,
`outhouse2` (WOOD_THIN, SNOW; SNOW `m_cameratype` 1 looked through); MP12 `tower_hitme`, MP6 `hit_crate07`, MP7
`sealtable1`, `sealtable2`, MP71 `access2`, MP73 `access1`, MP82 `access1`, `access2` (INVISIBLE_DI looked through).
**Not established** (the reviewer's finding 3): that the kept face is the face the page's pick meets from every side.
`c4AimPick` takes each owner's first front face in surface order (`FUN_002d2890`, section 3); an owner whose first
such face from one side is INVISIBLE_DI or SNOW (`m_cameratype` 1) offers no opaque hit from that side. The sweep counted
faces by material only; a geometric re-sweep would settle it.

**Places a charge may go on a target through a looked-through surface** (research 440 (a); candidates by geometry: a
visible looked-through face -- GLASS, GLASS_MEDIUM, METAL_GRATE_THIN, CAMO_NET, CHAINLINK_FENCE -- of another node whose
box comes within 32 u along the ground of the target's kept faces' box, heights overlapping; `gap` the ground gap):

| map | target | in front | gap (u) |
|---|---|---|---|
| MP11 | `access1`, `access2` (the top gates) | the gate's own chain (`.../gate/di_chain`, CHAINLINK_FENCE) | 0.0 |
| MP11 | `access1` / `access2` | the static fences (`stat_fence1`, `stat_fence2`, `statf_2`, CHAINLINK_FENCE) | 1.4 |
| MP6 | the table things: `ashtray`, `ashtray2`, `ashtray3`, `tincup1`..`6`, `plate1`..`4` | the bottles (`beerN`, GLASS) | 0.8 -- 12.3 |
| MP6 | `access1` | `beer8` (GLASS) | 16.5 |
| MP6 | `access1` | `beer3`, `beer4` (GLASS) | **20.2, 19.9: wider reach only** |
| MP73 | `kill_radio` | `special_windows/window04` (GLASS) | **25.6: wider reach only** |
| MP83 | `access1`, `access2` | `wc15`, `wc13` (CHAINLINK_FENCE) | **25.4, 26.4: wider reach only** |

(b) The original's reach is the hip's, `body+0x208 < 396` (19.9 u; section 1); the port's is `C4_REACH_READING`, 32 u
from the feet along the ground (research 202 s2.1, 210 s9.1). The five rows marked "wider reach only" would be planted
on through a pane or a fence only because the port's reach is wider. **Refused** by the main controller's ruling: a through-face plant is held to `C4_THROUGH_REACH_READING`. The gap is a lower bound on the
feet-to-point distance of any such plant (the head's line crosses the pane between the feet and the point), so each of
the five is refused from every stand point; `c4GlassPick.test.ts` names each with its gap, and the within-reach rows as
taken at their gap (a stand point that near may not exist on the map).

## 5. The change (ruled by the main controller, 2026-11-16)

1. **The page** (`viewer/src/grenade.ts` `c4Pick`, which `c4Now` and `c4Tick` read): `c4AimPick`, the opaque hit of
   `actionRayDetail` with the map's material table (`surfaceMaterial`, byte 0 the map's `defaultMaterial`) -- the eye
   query's admission, front faces only, the first face per owner, `aimHitKept`. `ActionRayDetail` gains `opaque`, the
   opaque record itself whether or not an action hit wins `.pick`. Was `aimPick`.
2. This part isn't published.

**The reach everywhere** (the hip gate, `body+0x208 < 396` from `skel_root`, for every plant) is LATER 1139, gated on
research 394's owed watch.

## 6. What would make it proven

A PCSX2 look at a Fish Hook pane through the parity harness: the C4 prompt absent with the reticle on the glass, and
present with it on a plantable surface seen through a pane, a fence or a net within reach, if section 4 finds one.

## 7. Readings

| name | value | what it stands in for | what would settle it |
|---|---|---|---|
| `C4_HIP_POINT_READING` (`viewer/src/equipment.ts`; `net/shotCone.ts` `hipPoint`, `grenade.ts` `c4Pick`, `match/src/room.ts` `placeCharge`) | the hip C4's gate measures from: straight over the feet at the move's root, else the stance's (11.484 / 5.504 / 2.168) (section 8.3) | the original's `skel_root` as `FUN_00215c10` reads it (stand and prone matched on r0004 to four decimals; crouch one of two idles; the moving heights, the posed x/z, the peek, the tilt left out) | a read of which crouch idle plays (5.5039 or 4.7070) and of the root through the plant's own clip |
| `C4_THROUGH_REACH_READING` (retired 2026-11-18, LATER 1139: section 8) | was sqrt 396 = 19.9 u, the feet to the struck point along the ground, strict, for a plant reached through a face the aim looks through | the original's `body+0x208 < 396`: the squared 3-D distance from `skel_root` to the aimed point (`FUN_005be9a0` D:L475400-475405; research 202 s2.1, STRONG; its writer caught running, research 394) | research 394's owed watch with C4 held at a target 19.8 / 20.0 u; then the hip gate (LATER 1139) |

## 8. One hip gate (LATER 1139)

- Date: 2026-11-18. Branch `agent/c4-hip` (from `agent/next` 9bff2d4357, with `agent/wm-swap-c4glass` 46c7ec26e9 merged
  in). The main controller's GO, 2026-11-18. Track: simulation. Status: the value 396 and its measure are **proven**
  (8.2); the hip's stand-in is a **reading, pending review** (8.3).

### 8.1 The measure

The original's C4 plant takes its target only while `body+0x208 < 396` (`FUN_005be9a0` D:L475400-475405, beside the
settle `body+0xe84` at 0; section 1). `body+0x208` is written each frame by `FUN_00215c10` (research 394 caught the
writer running; research 202 s2.1 read its two stores: 100000.0 when the aim holds nothing, else `|v|^2` with `v` the
aimed point minus `skel_root`, the node the body's vtable `+0x88` slot returns). So the gate is a squared 3-D distance
from the hip (`skel_root`) to the aim's point, strict, with no reach along the ground and no height exemption.

The port now has ONE gate, the same on the page and in the room: `c4InReach(hip, point)`, `|point - hip|^2 <
C4_HIP_REACH_SQ` (396), in `viewer/src/equipment.ts`, read by `c4TargetOf` on the page and by `placeCharge` in the
room. It retires `C4_REACH_READING` (32 u, the action's default reach, from the feet along the ground) and
`C4_THROUGH_REACH_READING` (sqrt 396 from the feet along the ground, for a through-face plant only),
and with them the `through` plumbing that existed only to choose between the two (`AimPick.through`,
`SurfaceLine.through`, `throughBefore`). 

### 8.2 The capture (proven)

Shadow PC #3, 2026-11-18 19:56-20:16Z, SOCOM II r0004 under PCSX2 2.8.2, per-frame PINE memory reads of `body+0x208`
beside window shots of the HUD's "PLACE C4 CHARGE" prompt (scored on the icon box and looked at): 19 holds in 7 rounds
across 3 games, MP73 (Sandstorm) `access2`'s breach, the body placed by position writes (record
`agent-mail/evidence/later1139-c4reach/unpacked/RECORD.md`, `TABLE.txt`, `trials.csv`; the evidence kind: a capture
of the original running, not harness-scored, nothing compared with the port).

- The prompt shows at every hold with `+0x208` <= 395.68 and at none with `+0x208` >= 396.23. The bracket holds 396.0
  (sqrt 19.900 u).
- 19.8 u (391.1-391.9) shows the prompt; 20.0 u (399.1-399.6) does not, in both orders.
- `+0x208` is the live squared distance past 396 too (397-410 in the holds, a smooth rise in the coarse sweep), not
  clamped: 100000 only when the aim holds nothing that takes the item.

So `C4_HIP_REACH_SQ = 396` is **proven**. The reach record itself does not read `skel_root`'s position (its first pass
followed `body+0x2e8` to another node) nor the aim's hit point; the hip capture beside it (8.3) does.

**The 19.8 / 20.0 u trials were crouched** (the hip capture's finding, below: the body's root there is 4.7070 over the
feet). At the same feet, standing reads `+0x208` 405.8 and crouched 391.6: the word moves with the root's height, so the
gate is on the 3-D distance from the hip, not along the ground (the hip capture's check (c): solving along the camera
ray puts the hit on one face for both stances at the same feet, consistent with `+0x208` = |hit - skel_root|^2 and
`skel_root` = the feet plus the posture's root).

### 8.3 The hip's stand-in (`C4_HIP_POINT_READING`)

The port poses no `skel_root` in the room. Its stand-in is `hipPoint(body)` (`viewer/src/net/shotCone.ts`, beside
`headPoint`): `toWorld(feet, yaw, [0, moveRoot ?? rootY(posture), 0])` -- straight over the feet at the move's root,
else the stance's root height (`viewer/src/mover.ts` `STANCE`: stand 11.484 and crouch 5.504, `skel_root` read off the
console dump `spawn_pcsx2.rdram`; prone `PRONE_ROOT` 2.168, `seal_prone`'s `skel_root` at key 0; `net/blast.ts`
`ROOT_HEIGHT` holds the same three as the idle clips' key 0). The page and the room call the same `hipPoint` with the
same body (`WalkMode.startBody`, `Room.startBody`: feet, yaw, posture, `aimRoot`'s move root); a page with no body uses
the feet plus `rootY(snapshot.stance)`.

What the stand-in leaves out, named as one reading, `C4_HIP_POINT_READING` (`viewer/src/equipment.ts`): the posed
root's x/z offset from the feet, the peek's shift across, the root's tilt (prone on a slope, `rootTilt`), and a posed
root outside `aimRoot`'s cases (the plant's own clip, `seal_put_onwall`, which the original keeps posing through the
gate's frame). **The hip capture** (Shadow PC #3, r0004, 2026-11-18, per-frame PINE memory reads of the original, not harness-scored;
`agent-mail/evidence/later1139-c4reach/unpacked-hip`, from `l1139-hip.zip`, sha256 16a5a6497a7f...a61b96): `skel_root`
is `*(body+0x2e8)` (the node with no parent and an identity rotation; `hips`, `+0x304`, is its child); its world place is
the model block `*(body+0x28)` applied to its local translation, which upright is the feet (`body+0x1c`..`+0x24`) plus
(0, t.y, 0) -- on a ramp `body+0x2e4` differs from the feet's y by up to 0.61.
- **Still, over the feet**: stand 11.4844 and prone 2.1680 -- the port's 11.484 and 2.168, **confirmed to four
  decimals**. Crouch has **two** constant idles: 5.5039 (1 trial; the port's 5.504) and 4.7070 (3 trials) -- the port's
  crouch is **confirmed for one of the two**; which idle plays when is unread (the trials had the shotgun in hand).
- **Moving, steady**: the full run 10.3047; the walk at stick 0.376 11.0176; a crouch at full stick goes to the run
  (upright, 10.3047, the posture word staying 1); the crouch walk 9.3281; the crawl 2.2891.

The controller's ruling (2026-11-18): the stand-in stays one per-posture constant, `hipPoint` = feet + (0, moveRoot ??
rootY(posture), 0), named as a reading with its source. Its departures, all under `C4_HIP_POINT_READING`: the second
crouch idle (4.7070: a crouched plant there is judged from 0.80 too high), the moving heights (no rule for a moving hip
is modelled), the posed x/z, the peek, the tilt, the ramp's 0.61, and a posed root outside `aimRoot`'s cases. No rule
for which crouch idle plays is invented here.
**2026-12-19 (STAND-AIM-ROOT; the main controller's ruling on its second reader's finding, for the owner in the plan's
Log).** The camera's frame of a standing body now stands on the posed root (research 80 s7, `STAND_AIM_ROOT_READING`);
the hip does NOT move with it. The ruling above stands for a standing body: `Room.startBody` and `WalkMode.startBody`
keep the stance's root (`START_BODY_STAND_ROOT_READING` 'stance'), so the run's 10.3047 and the walk's 11.0176 stay left
out. This is a controller's choice between readings, not a new reading of the original.

### 8.4 When the gate is judged: the plant's start

The gate is judged when the plant is pressed, as the original reads `+0x208` at the plant's start (`FUN_005be9a0`).
The plant clip `seal_put_onwall` carries the root 1.8 u along the body's z (`motion.rdr`).

### 8.5 One case table, both sides

`viewer/test/helpers/c4HipReach.ts` holds the cases; `viewer/test/c4HipReach.test.ts` drives the page (`c4TargetOf`, and
`GrenadeThrower` with a `startBody`), `match/test/roomC4HipReach.test.ts` the room (`placeCharge`): standing at hip
height 19 taken / 21 refused; 19.8 taken / 20.0 refused; through a GLASS pane 19 / 21; crouched with the point 12 up and
19 along refused (20.08); prone, 12 up, 17 taken / 18 refused; a ledge 10 over the hip 17 / 18; a point at floor level,
standing, 16 / 17; section 4's five places (MP6 `access1` behind `beer3` / `beer4`, MP73 `kill_radio`, MP83 `access1` /
`access2`) refused through or plain, and its four taken rows (gaps 0.0, 1.4, 12.3, 16.5) taken -- on synthetic geometry
at each gap (the gap along the ground at hip height; not the maps' own stand points).

### 8.6 What changes for a player (the risks)

- **Every plant from 19.9 to 32 u is now refused.** The original refuses it too.
- **A crouched or prone plant on a chest-high target refuses sooner**: the hip is lower (5.504, 2.168), so the height
  to a target at 12-20 u up counts. Crouched at 19 u along with the point 12 over the feet is 20.08 u from the hip.
- **Height now counts**: a ledge or a high barrier face, or a floor-level item on a table or the ground, is farther from
  the hip than along the ground (standing, a point on the floor is out past about 16.25 u along: 396 - 11.484^2 = 16.25^2).
- **The stand-in's departures near the boundary** (8.3): the second crouch idle (0.80 lower), a moving hip, the posed
  root's x/z, the peek, the tilt and the plant's own pose can each move the original's distance where the port's does
  not; a plant within that of 19.9 may be judged otherwise than the original. The capture's own 19.8 / 20.0 pair was
  crouched on the 4.7070 idle: the port, crouched, stands that hip 0.80 higher.
- **MP6 `beer4`'s gap is 19.9** (19.9^2 = 396.01): refused by a 0.01 margin, on the gap, which is a lower bound.

## 9. No wall refusal (LATER 2063, R611)

**The original plants C4 through a wall. Captured on r0004 (proven for these two cases).** Both captures ran r0004 on
MP6: rig pcsx2_l2, PINE reads of guest memory, pad input. The records are `C4-THROUGH-WALL-r0004` (IQ-261) and
`C4-THROUGH-WALL-OTHER-r0004`. In each, the charge was placed (action 62, C4 4 -> 3) while the line from the head to
the struck point was blocked:

- **IQ-261 W2.** Standing, feet (1257.54, 0, 1625.11). The opaque record was crate05's inner floor at
  (1249.30, 1.60, 1611.68), behind the target's **own** 13 u wall. The control, on the rim top with a clear line, planted
  too.
- **OTHER W2.** Crouched, feet (1432.455, 0, 1667.710). The opaque record was crate_small's low west face at
  (1443.310, 6.020, 1670.624), behind a **different** object's solid wall: crate07's west wall, WOOD_THICK, 0 to 10.5.
  The head line is blocked for every eye height from 6 to 30 over the feet. The control, above the rim, planted too.

**So a line of sight from the head does not bound a plant.**

**The change (simulation track; reading, pending review).**
- This part isn't published.
- The tests that encoded the invented rule are re-pointed, each named in the commit.
- The captured cases are `central/test/c4ThroughWall.devdisc.test.ts`, on MP6's own faces.

**Limits, said.**
- The head height is from geometry, not a read bone: the head bone was not readable in either capture, so the test
  covers eye heights 6 to 30 over the feet.
- The charge's landing point in W2 is unread.
- Whether r0004's own line test counts `INVISIBLE_DI` is untested. It bears only on calling the control "clear".

**What a player notices:** C4 can be set through a thin wall, as in the original; the port refused it until now.

**Its level, said exactly (2026-12-05T00:56:45Z; the main controller's R654 and R662).** Both captures behind this section were made
OFFLINE with one player (ATLAS's one-console rig, the one-player byte written; the C4 placed by Cross held and d-pad
Right). It is not captured online. The two-console rig's online attempt stood on open ground; ACTIONLIST-ONLINE-r0004
(reading, pending review) reads that C4 is offered only on a node carrying a destructible's object, online or offline,
so that attempt was not a valid case and is no evidence either way. No online, host or one-player term on C4 was read.
