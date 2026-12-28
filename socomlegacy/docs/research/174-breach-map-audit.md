# 174 — Breach: Sujo, Enowapi and Sandstorm

Filed 2026-10-04 from the old-layout checkout (`$WT`, the clone's pre-restructure web project), where it was the uncommitted note 99 (WT-99 in the research wave of 2026-10-04, [178](178-the-research-wave-of-2026-10-04.md)); renumbered 174, the cross-references to its sibling notes 171-177 and its plans renumbered with it. Status: reading, pending review.

Audit date: 2026-10-04. Scope: the three retail online Breach maps, their objective, environmental actions, destructibles, initialization/reset, collision consequences and missing web support. This is a feasibility and implementation audit; no gameplay was changed.

All three maps can reuse the shared bomb state machine, but their environmental mechanics are substantially different. Sujo has six breach barriers and two distinct SEAL airstrikes. Enowapi has two barriers that are also moving gates, three gate levers, a wire-cut lighting action and two SEAL airstrikes. Sandstorm adds a destructible radio/transformer/tower chain, repeated Terrorist helicopter attacks, three breach barriers, a separate breakable plank, an AA gun, glass and the communication-building destruction. Treating every untyped action as a C4 target loses these distinctions.

## 1. Evidence and reproduction

**Measured** below means parsed local retail bytes or an explicitly described geometry query. **Read** means executable/script control flow reconstructed statically. **Proposed** means web implementation work. A line-segment opening is not a capsule traversal test, and static script timing is not an original-console timing capture.

Local sources are `public/maps/RUN/MP61.ZDB`, `MP62.ZDB`, `MP73.ZDB` and `RUN/ZWEAPON.ZAR`. The durable probe accepts another legally supplied local RUN directory:

```powershell
cd socomlegacy
npx tsx tools/probe-breach-maps.ts
npx tsx tools/probe-breach-maps.ts C:/local/RUN MP62
npx tsc --noEmit -p tools
```

[The probe](../../tools/probe-breach-maps.ts) prints derived action records, health fields and member-relative offsets, resolved target paths, initial state flags, selected state/effect metadata and full-map segment intersections. It does not extract assets or scripts. It suppresses alignment commands before matching decoded commands with byte offsets. Its reference resolution is deliberately limited to literal placed names and ancestry; unresolved references remain visible. Repeated prototype paths are not globally unique instance IDs.

Executable citations use **D** = local `C:/projects/socom_pc/game/analysis/socom2_game.elf.decomp.c`. **R** = local generated recomp source `C:/projects/socom_pc/recomp/output/`. Neither source is copied into this repository. Function addresses are durable anchors even if local decomp line numbering changes. reCOM headers corroborate field names, but retail executable behavior takes precedence.

Existing corpus anchors: [171: shared bomb and map-state machinery](171-crossroads-demolition-and-bridges.md), [94: C4/projectiles](94-the-arsenal.md), [91: multiplayer room behavior](91-the-round.md), [89: effects](89-effects.md), [86: traversal](86-traversal.md), [77: zAnim format](77-motion-format.md). Some older format comments describe the reCOM two-bit activation field; retail dispatch tests **three low bits** (`FUN_002713f0`, D119324–119335).

## 2. Shared Breach objective

**Read:** the retail mode value is **BREACH = 1**, DEMOLITION = 2. `FUN_002c9540` parses these values; game initialization only constructs the shared bomb for modes 1 and 2 (`InitBomb`, D149166–149173). `FUN_0059def0` rejects non-SEAL bomb pickup specifically when the mode byte is 1 (D457629). Do not infer equal pickup permissions from the shared class.

All three maps contain exactly one `MPBOMB` action:

| Map | Plant action / valve / animation | World origin | Reach |
|---|---|---|---|
| MP61 Sujo | `terrorist_tent` / `mp_bombCC` / `BombPlace` | `(602, -12.418, 2432.892)` | horizontal 15, elevation 15 |
| MP62 Enowapi | same | `(1645.831, 174.939, 1365.420)` | same |
| MP73 Sandstorm | same | `(926.25, 105, 1166.25)` | same |

The action prompt uses `action_MP_bomb.tif`. These are map world units; 10 units = 1 metre. The `terrorist_tent` name is a shared internal action name, not proof that each objective is a tent.

Initialization starts with a **ground bomb at the named `StartBomb` marker**, not a preassigned carrier. `FUN_002c1a80` finds that AI point through `FUN_0052db70`, converts its cell through `FUN_0052d480`, clears the carrier ID and requests state 1 (D163839–163885). State-1 application with no carrier invokes ground-bomb creation `FUN_0059dab0` (D163956–163964). Measured marker cells and their XZ centres are:

| Map | Authored marker spelling | AI cell `(map,x,z)` | Cell centre `(x,z)` |
|---|---|---|---|
| MP61 | `startBomb` | `(0,82,72)` | `(806.037,523.462)` |
| MP62 | `startbomb` | `(0,86,179)` | `(689.762,1616.111)` |
| MP73 | `StartBomb` | `(0,211,214)` | `(2074.579,2091.809)` |

These are derived cell centres, not a measured final bomb height. Preserve floor placement and runtime pickup checks; do not infer Y from the plant-action origin.

The shared `CZBombState` has ground/carried/planted/defused/detonated states 1–5. It carries actor IDs and position separately from `bomb_owner` team values. [171](171-crossroads-demolition-and-bridges.md) traces pickup/drop, hold progress, team/range checks, networking and reset. The relevant timing reading is a 5-second plant hold followed by a 2.25-second equipment placement, approximately 7.25 seconds to commit; the 3-second equipment cooldown is separate. Defuse uses the same 5-second hold but commits state 4 directly, without the placement delay (`FUN_005920c0`, D451507–451522). Its offer checks opposing `bomb_owner`, not a Breach-mode prohibition (D452436–452454); its horizontal/elevation limits are 15/20 (D452589–452598). Fuse is 30 seconds. Breach detonation awards the actor 4 points, versus 2 in Demolition (`FUN_00545750`, D411655). These values must be captured on original runtime before calling them timing parity.

**Measured/read per map script:** the `objectives` animation independently monitors elimination, `mp_bomb`, `bomb_owner`, `mp_timer` and `mp_winner`. A planted bomb (`mp_bomb == 3`) stops the ordinary `start`/`mission_timer` sequences and starts bomb timer/defuse handling. Timeout selects `mp_winner = 8`, the Terrorist defender win. The sequence called **`breach_success` is the Terrorist win handler**, not the SEAL objective-explosion trigger. It waits until `mp_winner == 8`, awards `mp_score08`, and chooses the local team's success/failure presentation.

| Script anchor, offsets within `objectives/Seq_Data` | MP61 | MP62 | MP73 |
|---|---:|---:|---:|
| `mission_timer` sequence start | 6416 | 5828 | 5828 |
| initial WAIT, 5 seconds | 6444 | 5856 | 5856 |
| embedded WHILE condition, timer != 0 | 6456 | 5868 | 5868 |
| timeout writes winner 8 | 6488 | 5900 | 5900 |
| `breach_success` sequence start | 6504 | 5916 | 5916 |
| embedded WHILE condition, winner != 8 | 6532 | 5944 | 5944 |
| defender team score increment | 6696 | 6084 | 6092 |

The present effects decoder does not preserve conditional WHILE expressions; inspect the embedded VALVE command at WHILE payload +8. Its name index, operand and operation are at embedded-command +4/+8/+12. A decoded `while` alone is insufficient evidence for a condition. Stock scripts also retain owner-2 and two-team bomb-result branches despite Breach's pickup restriction. Do not expose an impossible Terrorist plant solely because those branches exist. `BombPlace` handles defuse by setting bomb state 4 after the actor commands, not by destroying a breach barrier.

The three `start` sequences wait **5 + 10 seconds before elimination checks** (WAIT at Seq_Data +264/+516), a 15-second grace distinct from Demolition's 13 seconds. They test empty Terrorists before empty SEALs. SEAL elimination victory calls the terminal sequence directly; a defender victory sets winner 8 and is presented through `breach_success`. The latter adds a 2-second wait before defender score/presentation. The normal SEAL detonation branch likewise has one 2-second presentation wait. Every `success`/`failure` sequence then waits 20 seconds, advances/checks the round count, waits 1 second and sets the mission result. Some losing-side branches also call `failure` before the defender handler calls it again; establish whether that restarts the sequence before assigning a single post-result delay.

| Objective timing/branch anchor in Seq_Data | MP61 | MP62 | MP73 |
|---|---:|---:|---:|
| SEAL detonation WAIT 2 | 4192 | 4120 | 4120 |
| Defender handler WAIT 2 | 6684 | 6072 | 6080 |
| `success` / `failure` sequence starts | 6872 / 6964 | 6260 / 6352 | 6268 / 6360 |
| Spectator call after all Terrorists are eliminated | success at 1088 | success at 1040 | **failure at 1040** |

The last row is a presentation discrepancy, not a different winning team: every such branch still sets `mp_winner = 0`. Sandstorm also explicitly stops `switch_timer` in the defender handler at +5976. Normal Terrorist-defuse branches wait 3 seconds before setting winner 8, after which that defender handler runs. These are script scheduling observations; do not add all waits unconditionally to a generic web intermission.

**Remaining objective captures:** initial ground-marker floor placement, full Breach defuse availability/hold timing, exact plant/timeout/elimination ordering and the interaction between post-result animation delays and the room's intermission. Preserve the original bomb rules as a separate state domain from all environmental valves below.

### 2a. The breach's end-of-round lines, as the page plays them (LATER 130, 2026-10-19)

Read off the disc's MP61, MP62 and MP73 `objectives` through `tools/probe-npc-maps.ts --section commands` (offsets within
`Seq_Data`; MP62 and MP73 share their offsets; MP73's `start` and `defuse` lines by loc id, 7305 and 7307, its
`breach_success` lines as text, its music `_ALG`):

- `breach_success` (MP61 @6504, MP62 / MP73 @5916) waits for `mp_winner == 8`, so it runs on **every** Terrorist win: it
  stops the music and `start` (MP61 `music1`..`music6`; MP62 `music1`..`music3`; MP73 `switch_timer`, `music1`..`music3`),
  then `^*PT_0021`, "THE SEALS FAILED TO BREACH AND DESTROY THE ENEMY BASE." 0.7,
  "TERRORISTS WIN!" 0.9, WAIT 2, `mp_score08 += 1`, `MUS_MP_TERR_WIN_BRA` (MP73 `_ALG`), then `failure` for a local SEAL
  and `success` for 8 and 16.
- Who sets `mp_winner = 8`:
  - `start`'s SEALs-eliminated branches (MP61 @1368, @1504, @1640; MP62 and MP73 @1296, @1432, @1568 -- teams 8, 16, 0): "ALL SEALS ELIMINATED" 0.7 (MP73: loc id 7305) and
    the Terrorist win music, then the valve -- for a local SEAL a `CALL_SEQUENCE failure` before it. The valve comes
    after the branch's steps, so `breach_success`'s follow them.
  - `defuse`'s Terrorist branches (MP61 @2632, @2836, @3040; MP62 and MP73 @2560, @2764, @2968 -- teams 8, 16, 0): `^PH_0003`, "BOMB DEFUSED" 0.7, WAIT 3, the music, then the
    valve (a local SEAL's calls `failure` first). The same: `breach_success`'s follow.
  - `mission_timer` at 00:00 (MP61 @6488; 5900 on the others): the time-out.
  - `bomb_timer`'s Terrorist detonation (`bomb_owner == 2`, MP61 @4932, the others @4788) -- unreachable here: the three
    maps have no `seal_tent` (research 284 §5), so no Terrorist plants. Were it reachable, `breach_success` would run
    beside its lines, not after them, since that branch sets the valve before its steps.
- The music is cued twice (the branch's, then `breach_success`'s 2 s on). The original's music cue checks no name
  (`FUN_00348dc0` D:L245383-245446: with a stream playing it starts the fade and holds the new cue pending by priority),
  so the second hands over to the same stream again -- as the port's music slot does with any cue (`audio.ts`
  `playMusic`).

**As built** (the page, `packages/viewer/src/roundCues.ts`; `BREACH_LINES_READING`): on a script with `breach_success`,
`decided.terroristElimination` is `start`'s SEALs-eliminated branch's own steps then `breach_success`'s, per local team,
which the page plays for an `eliminated` won by the Terrorists (`netPage.ts`); the Terrorists' `bomb.defused` cue is
`defuse`'s branch then `breach_success`'s. Every other map keeps elimination's two lines.

**The time-out and the holds (LATER 138, 2026-10-19; reading, pending review).** `breach_success` (MP61 @6564-@6864, MP62
@5976-@6252, MP73 @5976-@6260) stops the music and `start`, posts ^*PT_0021 and its two lines, WAIT 2, the music, then
by `player_team`: 0 -> `CALL_SEQUENCE failure`, 8 and 16 -> `success`. `CALL_SEQUENCE` (`FUN_00269b00`
D:L114714-114760) starts the first sequence of the name **not running** -- one whose state (+5) is 2, 3 or 4 is skipped --
so on a SEAL host, whose `start` branch or `defuse` branch already called `failure`, `breach_success`'s second call leaves
it running: the elimination's hold stays 21 s and the defuse's 24 s (the room's; research 106 §5; research 89's
"restarts" corrected). The time-out (`mission_timer` sets `mp_winner = 8`, MP61 @6488, MP62 / MP73 @5900) has no earlier
`failure`: `breach_success`'s 2 s, then `failure` 20 + 1 -- 23 s (`BREACH_TIMEOUT_HOLD_READING`; a Terrorist host's
`success`, the same), which the room now holds, sending `timedOut`; the page plays `decided.timeout`, `breach_success`'s
steps on every console. A Terrorist or spectator host's elimination and defuse holds (23 and 26 s) are not the room's
perspective (`ELIMINATION_PERSPECTIVE_READING`). MP73's `breach_success` also stops `switch_timer` (@5976). The original's bomb is live through a decided hold
(`DECIDED_HOLD_BOMB_READING`, research 214 §6; LATER 143, 145); the room's BREACH bomb is LATER 149's (§2b; §8 item 7).

**The time-out's hold keeps the plant live on MP61 and MP62 (LATER 150, 2026-10-19; reading, pending review).** The
time-out's path -- `mission_timer`'s `mp_winner = 8`, then `breach_success` -- stops only the music and `start` on MP61
(@6564-@6612) and MP62 (@5976-@6000), never `switch_timer`; MP73's `breach_success` stops it first (@5976), and every
elimination branch of `start` stops it and `bomb_timer` on all three (MP61 @624/@640 ... @1688/@1704). So in MP61's and MP62's
23 s hold a plant runs `switch_timer`'s branch (@3304-@3564: its lines, WAIT 2, the music, then `CALL_SEQUENCE`
`bomb_timer` and `defuse`), and a defuse `defuse`'s own branch (MP61 @2632-@2828: ^PH_0003, "BOMB DEFUSED", WAIT 3, the
music); `breach_success` ran to its end at the time-out, so its tail does not play again, and the branch's
`mp_winner = 8` changes nothing. A detonation cannot come inside the hold: the fuse is 30 s, and a plant before the
time-out stops `mission_timer` (@3336) -- the room agrees, no time-out and no elimination while planted. DEMOLITION has no
such hold: its `mission_timer` calls `abort`, which sets `mission_timeout` at once (MP72 @3828, @6556).
**As built** (`TIMEOUT_PLANT_LIVE_READING`): `roundCues.ts` derives `decided.timeoutPlantLive` from each script (neither
`mission_timer`'s nor `breach_success`'s ops past their `WHILE` stop `switch_timer`: MP61, MP62), carrying the `defuse`
branches' own steps; `RoundAudio` keeps what decided the round, and after the time-out there plays a plant's cue and that
defuse; `BombPage` silences the plant only after an elimination or a welcome whose `decided` names no time-out (LATER
155: the welcome names the deciding reason, and a joiner's round audio is marked decided by it; an older room's welcome
names none, an elimination's taken). Found on the way: the page's strings fill (`withObjectiveTexts`) dropped
`decided.timeout` (LATER 138, B87; on main, in no nightly), so MP73's time-out posted no lines; it keeps every field now.
LATER 160 (2026-10-19; reading, pending review): a replay's seek resets the round
audio before its folded welcome marks the target's hold (`matchActions.ts`'s seek listener, as a reconnect's close resets
it before the welcome), so the hold's reason is the target's, never the old playhead's, and a seek into play leaves it
undecided -- a joiner's page (a REPLAY_ADAPTATION seam; `replayRoundAudio.test.ts`), except in a hold a bomb's result decided, which the fold does not record (LATER 158): a seek there leaves it undecided where a joiner's page is marked ('other') -- nothing audible, the room telling nothing more in that hold. LATER 161 (2026-10-19; reading, pending review): the replay page's round audio runs on the replay's clock (`matchSound.ts` `roundAudioClock`, read off the client's `pageClock`, RE-3) -- a pause holds what is queued, the speed scales the script's waits, a voice already sounding plays on to its end; a line queued past the recording's end never plays (the clock stops there), a step forward plays what fell due in it at once, and while paused the unlock retry and its 5 s window wait (replay seconds: 20 s of wall at 0.25x); the live page's stays `performance.now` (a REPLAY_ADAPTATION seam; `replayRoundAudioClock.test.ts`).

### 2b. Readings (LATER 130)

| name | in code | what | level |
|---|---|---|---|
| `BREACH_PICKUP_READING` | match `bomb.ts` (`BombAuthority`'s `pickupTeam`) | LATER 149: only a SEAL picks the bomb up on BREACH -- `FUN_0059def0` (D:L457619) requests the pickup, with game `+0x111 == 1`, only when `FUN_002c31d0` (D:L164725-164762) finds the player's team word the SEALs'; `roomBreachBomb.test.ts` | reading, pending review |
| `BREACH_DETONATION_HOLD_READING` | viewer `net/objective.ts` (`resultHoldS`, read by match `room.ts`) | LATER 149: 23 s on a SEAL host -- `bomb_timer`'s SEAL-console branch, WAIT 2 (MP61 @4192, MP62 / MP73 @4120) then `success` (MP61 @4284), 20 + 1; the Terrorist defuse is DEMOLITION's 24 (`defuse` @3040: WAIT 3, `failure`); `roomBreachBomb.test.ts` | reading, pending review |
| `BREACH_TIMEOUT_HOLD_READING` | viewer `net/rules.ts` (`timeoutHoldS`, read by match `room.ts`, the play arm's time-out) | §2a: `23` s, the time-out's Terrorist win -- `mission_timer` sets `mp_winner = 8` (MP61 @6488, MP62 / MP73 @5900), `breach_success` WAIT 2 (MP61 @6684), a SEAL host's `failure` (@6768) 20 + 1; `room.test.ts`; owed: a capture | reading, pending review (LATER 138) |
| `TIMEOUT_PLANT_LIVE_READING` | viewer `roundCues.ts` (`timeoutStopsPlant`, `decided.timeoutPlantLive`; `roundAudio.ts` `bomb`, `bombPage.ts` `decidedRound`) | §2a: the breach time-out's path leaves `switch_timer` running on MP61 and MP62 (MP73's `breach_success` stops it, @5976) -- in that hold a plant plays its cue and a defuse its own branch (MP61 @3304-@3564, @2632-@2828); derived at run time; `roundCues.parity.test.ts` (the pin, re-derived from the disc), `bombPage.test.ts` | reading, pending review |
| `BREACH_LINES_READING` | viewer `roundCues.ts` (`breachTail`, `breachDecided`, `withBreachDefuse`) | §2a: `breach_success` on every Terrorist win, after `start`'s SEALs-eliminated branch and `defuse`'s Terrorist branch -- read at run time off the disc's MP61, MP62, MP73; `roundCues.parity.test.ts` (the pin, re-derived from the disc) | reading (re-read at the source by LATER 130's fresh review, 2026-10-19) |

## 3. Destructible damage interfaces, now decoded

`MZANIM.ZAR/Anim_Sets/mission/Animation_List/<name>/Anim_Health` is 24 bytes:

| Offset | Field | Retail anchor |
|---|---|---|
| +0 | u8 target Node_Ref index; observed +1..+3 padding | `FUN_002740e0`, D121150–121151 |
| +4 / +8 | f32 current / reset health | `FUN_00273960`, D120884–120888; clone `FUN_0026d940`, D117290–117300 |
| +0xc / +0x10 | f32 current / reset armor | same |
| +0x14 | f32 shield, a damage eligibility threshold | `FUN_002740e0`, D121195–121208 |

Initialization resolves the target reference, falls back to a created/root node if unresolved, and installs an interface at node +0x94 only when the slot is empty (`FUN_002740e0`, D121148–121216). Runtime interface layout is animation +4, target node +8, root +0xc, shield +0x10, armor/current-max +0x14/+0x18, health/current-max +0x1c/+0x20. reCOM `zAnim/zanim.h:625–638` corroborates the member names. Activation kind 3 creates this interface (`FUN_002713f0`, D119314–119335).

**C4 planting eligibility is not the damage trigger.** `FUN_002739b0` (R `FUN_002739b0_0x2739b0.cpp`, checked against local ELF words at 0x2739b0–0x2739f0) accepts C4 only if current health > 0 and shield <= the charge's `Explosion_Damage`. The ordinary action interface answers false. The existing web heuristic based on untyped `actions.rdr` entries is therefore incomplete.

General hit handling is `FUN_003c7490`, D318596–318640: compare shield with the projectile's impact or explosion rating plus weapon modifier; if it qualifies, calculate distance/occlusion damage, armor loss, then health loss. `FUN_00273a50`, D120978–121059, runs damage/death sequences as appropriate. Its post-hit health <= 0 check has no general requirement that old health was positive. Thus a zero-health placed glass/plank record can be a hit trigger even though it cannot offer C4 planting.

There is an authority guard: animation flag bit 3 combined with projectile +4 bit 2 absent suppresses the death transition and can preserve 0.01 HP. Projectile bit 2 is derived from `!controller virtual +0x34` in both normal fire and placed explosives (D479365–479374; D474038–474046) and gates online fuse/state transmission elsewhere. This is a network/ownership concern, **not an explosive-only flag**. The precise host/remote replay contract remains a runtime gate.

`EXECUTE_ACTION` is command 87, 8 bytes, animation-name-table index at +4. Its tick at 0x2b41c0 resolves the name, finds the action by valve (`FUN_002b4e80`) and invokes `FUN_002b44e0`. This proves the common chain:

`projectile damage -> health animation -> EXECUTE_ACTION(set_accessN) -> actions.rdr -> destroy_accessN(context valve/node) -> persistent geometry state`

Reset is both health and geometry: `FUN_00273960` restores record health/armor; `FUN_00273ee0` (D121071–121085) restores live interfaces. Node-ref bit 31 deactivates before bit 28 saves active state (`FUN_0026b5e0`, D115740–115750); bits 26/27/29 save position/rotation/parent. `FUN_0026b430` restores these, and round reset `FUN_002ac0e0` invokes saved-node restoration plus `FUN_002b5510` to reset action valves, running animation and use/points bookkeeping (D151976–151991; D157445–157456). Do not reset health while leaving rubble or disabled actions behind.

### Weapon thresholds

Measured `RUN/ZWEAPON.ZAR/zweapon.rdr` values:

| Ammo | Explosion rating | Radius, metres | Consequence before distance/occlusion |
|---|---:|---:|---|
| M67 Ammo | 10 | 15 | fails shield-17 barriers; can qualify against shield-9 AA gun |
| C4 Ammo | 18 | 5 | qualifies for shield-17 barriers; fails shield-21 objectives |
| RPG Ammo | 20 | 15 | qualifies for shield-17 barriers; fails shield-21 objectives |
| MPBOMB Ammo | 50 | 30 | qualifies for shield-21 objective destruction |
| explosive_stuff | 8 | 15 | Sujo/Enowapi strike damage; fails shield-17 barriers |

RPG impact rating is also 20. A normal M4A1 impact rating plus modifier is 2.3 + 0.3, below shield 17. C4 is a six-second timed charge, distinct from the shared objective bomb and from the claymore detonator. These comparisons establish eligibility, not guaranteed damage at every distance. The Breach access barriers must not be hardcoded to accept only C4.

All three mission readers set `Enable_c4 = 16`. This means **the SEAL's default C4 slot is locked**, not C4 absent or selectable by both teams. [94, A3](94-the-arsenal.md) traces the default kits and lock/select masks: all four SEAL types carry C4, bit 16 prevents replacing it, and neither team's selection bit is set. The probe emits this valve alongside the relevant weapon availability valves. Weapon-threshold compatibility and a player's authored loadout availability are separate checks; a qualifying RPG damage record does not prove every map lets that player select an RPG.

## 4. MP61 — Sujo

### Primary objective and six breaches

The objective is the placed `worldmodel/terrorist_base/terr_mpbase=terr_mpbase`, not a second neutral bomb. `destroy_terrorist_base` binds `healthy/basedi`, 11 polygons, health 2/shield 21. Its healthy subtree has 17 polygons and persistent `whats_left` 11. The matching SEAL-base animation is unbound. The plant origin is in the shared-objective table above.

Six untyped actions `access_action1..6` map `set_access1..6` to `destroy_access1..6`, each with points 2 and default action range 32. Each has a placed health animation `accessN`, HP 1/armor 0/shield 17, target `di_good`, command 87 at Seq_Data +28. Their root nodes are `worldmodel/accessN`; the realised prototype is `accessN=accessN` below that root.

| Barrier | Root world origin | `di_good` polys | whole `good_parts` polys | persistent `whats_left` polys |
|---|---|---:|---:|---:|
| access1 | `(674.042,40.7,1032.576)` | 3 | 3 | 0 |
| access2 | `(345.1,32,1085.4)` | 38 | 40 | 22 |
| access3 | `(449.6,20.5,1386.6)` | 24 | 26 | 6 |
| access4 | `(990.133,0,1519)` | 3 | 3 | 0 |
| access5 | `(625.1,-0.7,1427.9)` | 42 | 44 | 30 |
| access6 | `(881.7,21.6,1480.2)` | 20 | 22 | 6 |

Origins in this table are orientation aids rounded from authored transforms, not interaction points; access5's nested prototype has a further vertical offset. The probe prints exact target paths and measured segment coordinates.

`destroy_accessN/access_destroy` disables `good_parts` and `di_good`, enables `whats_left`, then conditionally creates debris under `skip_effects == 0`. The persistent changes occur before that effect guard. `bad_parts` has no collision polygons in all six cases. Typical ref words are `good_parts 0x10080400`, `di_good 0x10080500`, `whats_left 0x90080600`, `bad_parts 0x90080800`: intact geometry saved active, destroyed geometry initially inactive and saved inactive. Debris references save transforms/parent for reset. Unplaced `plankaccess1..3` are templates, not three more playable barriers.

### Whiskey and Foxtrot airstrikes

Both `radio_call_1/2` are under `worldmodel/radio_strike/radio_portable=radio_portable/radio_call` at `(611.528,113.568,452.058)`. They are SWITCH actions, range 30, team **0 (SEAL)**, with `action_helo.tif` and distinct `AIRSTRIKE ON WHISKEY` / `AIRSTRIKE ON FOXTROT` descriptors. Their valves are `airstrike_v1/v2`; animations are `airstrike_anim_1/2`. Each disables its own action node and sets its context valve once. No SoftImage flight path is present in Sujo, despite the helper names `f18_airstrike_1/2`; do not invent an aircraft flight solely from those names.

| Airstrike | Authored event chain, offsets within named Seq_Data | Persistent map consequence |
|---|---|---|
| Whiskey | `destroy_strike_1`: WAIT 18 at +28; impact at +40; command 87 at +60; `destroy_access2` call +68. Parallel roof sequence WAIT 20 at +116, explosion helper +128, impact +148, completion after another 2 s. | Opens access2 through its normal state machinery. The direct action and animation call are both authored; web replay must be idempotent. |
| Foxtrot | `destroy_strike_2`: first impact at 18 s, ladder off +80; parallel coop impact at 18 s and `coop_blast` +168; gun-site blast at 20 s, completion at 22 s. | Removes `worldmodel/ladder_astrike2` (4 polygons). `coop_blast` disables `pigeon_coop_healthy` (54 polys), enables `pigeon_coop_destroyed` (79 polys), and starts three debris motions. |

`knockdown_everything` translates a context root then uses FIRE_WEAPON `exploding_fuel` at Seq_Data +48, node -7 (context). Airstrikes therefore require both damage effects and map geometry changes; a sound/particle-only implementation is incomplete. The named gun target needs damage attribution/capture; no explicit turret-destruction state is inferred solely from the sequence name.

### Traversal and implementation work

Measured: three AI submaps; 24 start and 24 twin/respawn records per side; five ladder surfaces. Three turret geometry candidates are at `(646.612,1.643,2210.346)`, `(594.960,1.643,2193.924)`, `(984.806,62.363,1734.289)`. Definition binding and mounted-weapon behavior are audited in [177](177-emplaced-weapons-audit.md). No DOOR action is listed. Weather includes mission rain animations; tactical work should preserve their indoor/range conditions rather than treating them as objective state.

**Proposed:** implement six independent barrier states with partial remnants, two team-gated strike actions, Whiskey's access2 linkage, Foxtrot's removable ladder and coop replacement, strike damage/attribution, and complete reset. Tests must cover RPG as well as C4, duplicate strike/destruction delivery, striking an already destroyed access2, crossing each opening, loss of the destroyed ladder, and a new round restoring all six barriers and both strike actions.

## 5. MP62 — Enowapi

### Objective and gates

The objective root is `worldmodel/terrorist_base/crates_weapons=crates_weapons`, healthy/basedi 55 collision polygons, HP 2/shield 21; its persistent `whats_left` has no collision. `destroy_seal_base` is unbound. Two active health barriers `access1/2` each have HP 1/shield 17 and 14 collision polygons. Their geometry lives below `worldmodel/access1/gate_move1/access_point=access_point` and the corresponding `access2/gate_move2`. Access3..6 and all three plank health records are unbound templates.

The gates can move **or** be destroyed:

| Action trigger | Valve / animation | Target and behavior |
|---|---|---|
| `epanel_di1` | `fusebox2` / `gate_openclose1` | `lever_1/gatehand`; moves `access1/gate_move1` |
| `epanel_di2` | `woodgate` / `gate_openclose2` | `lever_2/gatehand`; moves `access2/gate_move2` |
| `epanel_di3` | `woodgate2` / same animation | second physical lever `lever_3/gatehand`, controlling the **same gate2** |

All use type SWITCH, range 20, `action_pull_lever.tif`, descriptor `GATE SWITCH`. `gate_openclose1` updates its context valve, waits 0.24 s, rotates the lever over 0.5 s and calls gateopen/gateclose only while `set_access1 == 0`. `gate_openclose2` writes **both** woodgate valves together and moves both lever handles. Gateopen/gateclose use translation flags 9 and relative `(0,+35,0)` / `(0,-35,0)` over 3 s: the gate rises and lowers.

**Decoder correction:** gate1's motion commands are at Seq_Data +576/+736. The command's u16 +0xc points to a translation block at +0x38: flags word +0, start vector +4, target vector +0x10, rate vector +0x1c. The open target is `(0,35,0)`, rate `(0,11.6667,0)`. The generic effects decoder instead reads +0x38/+0x44 as vectors and falsely reports Z +35. The probe decodes the explicit block. Retail begin `FUN_0025fe70` (D109101–109115) takes the current node translation, and relative flag 0x1 handling (D109234–109244) adds the target delta; tick `FUN_0025f9b0` (D108966–108999) applies translation/rate. The gate needs moving collision, not the rotation-only door runtime.

The raw `action_reset` animation saves gate/lever transform references. Once C4/RPG destroys a gate, `set_accessN` prevents movement from resurrecting it, while a lever can still perform its handle/valve behavior. Both destroyed `whats_left` subtrees have zero collision. Reset must restore gate position, both gate2 levers, action valves, health and intact collision together.

### Wire cut and shootable laboratory lights

`epanel_light_di` is a SWITCH using valve `lightbox`, animation `lightbox_onoff`, range 30, descriptor `CUT WIRE`, `action_defuse.tif`, points 2. When its context valve is0, it calls `off_lablights`, sets the valve to 1 and disables the trigger node. The else branch does not turn lights back on. An `on_lablights` animation exists but is not evidence of a second usable restore action.

Four placed damage programs, `hit_drug_bulb01/04/05/06`, each have HP 0.1/shield 0. Each placed bulb root contains five collision polygons. On destruction the script disables light source, bulb variants, flare and `dilite`, calls `destroy_aklite`, and invalidates associated animation references. `off_lablights` names seven off-light helpers, but only helpers/placed roots 01,04,05,06 occur in this mission set. Avoid manufacturing three nonexistent lights from the call names.

### Delta and Echo airstrikes

Radio action origins are `(697.799,-7.836,1644.990)`, range 30, **SEAL team 0**, descriptors `AIRSTRIKE ON DELTA/ECHO`, separate `airstrike_v1/v2` valves. Unlike Sujo, both F-18 SoftImage paths are present: `data/mp62/zanim/f18_path1/2.anm`, object `f18_plane`, 34 records, frame-time field 1/15, 5,984-byte data each. Their authored segment timestamps cover **0–22.666668 seconds**, not 34 times the frame-time field. Script_Data starts at MZANIM offsets 27520/33536. Each record is16 bytes plus80 bytes per flagged channel; all 34 have translation+rotation flags 3. `FUN_0025f1b0` (D108613–108635) advances by these sizes, and `FUN_0025f3c0` (D108678–108718) compares elapsed time directly with record start/end f32 fields at +4/+8. The probe validates tiling and emits start/end times.

`setup_f18plane` zeros both airstrike valves and hides the plane. Each airstrike disables its own action, runs a plane path and impact schedule. Delta's `destroy_strike_1` waits 16 s, invokes `knockdown_everything`/`law_impact`, and gives completion2 s later. It contains **no direct destroy_access call**. Its `exploding_fuel` uses `explosive_stuff`, explosion rating 8/radius15 m, which fails the gate's shield 17; do not implement a gate opening from the misleading `hitgate` sequence name. Its authored `astrike1` position `(1329.552,278.581,1394.741)` is near the third turret placement. Echo hits at 18 s and 20 s; at Seq_Data +160 in `destroy_strike_2` it disables `worldmodel/wall_strike`, removing 3 collision polygons, then announces completion after 2 s. Original capture still needs to establish occupant damage, attribution and any mounted-weapon consequence.

### Traversal and implementation work

Measured: three AI submaps, 24 starts and 24 twin/respawn records per side, four ladder surfaces. Turret geometry candidates: MGL at `(2590.015,296.124,1392.342)` (`mp62MGLturret ` has a trailing space), MG at `(1650.528,291.303,1889.615)` and `(1307.152,292.142,1392.921)`. Definition binding and mounted-weapon behavior are audited in [177](177-emplaced-weapons-audit.md). No DOOR record: the two gates are SWITCH-driven translating geometry.

**Proposed:** moving collision groups for the two gates; one shared state for the two gate2 levers; damage and movement state arbitration; one-way wire cut; four independently breakable lights; two SEAL strikes with different impact timing and Echo wall removal. Tests must prove gate2 synchronization from both sides, no gate resurrection after destruction, transform/health reset, shoot-light versus cut-wire interactions, post-reset light restoration, and Delta blast attribution before claiming that it opens a specific gate.

### 5.1 MAP-07 as built: Death Trap's and Enowapi's lever gates (2026-10-22, PR #427)

Fuse's PR #427, finished by seat redotcom-eb. `packages/viewer/src/gates.ts` (`GateSet`, `readGates`) and the room's
use of it; Death Trap's two gates are research 175 §5.3's and share this section. Each claim at its level:

- **The slide** (reading). The room runs the lever's own program (the valve flip, the 0.24 s wait, `gateopen` or
  `gateclose` only while `set_accessN` is 0) and moves `gate_moveN`'s collision with the flags-9 position block
  decoded above. The command begins from the node's translation now (`FUN_0025fe70` D:L109101-109115), and flag 1 adds
  the target onto it (D:L109234-109244). Offsets are kept from the rest translation, with no clamp to the travel.
- **A pull while the lever's program runs is refused** (reading, pending review). That covers the lead-in and the
  3 s slide the program calls. Every action is refused while its animation runs (`FUN_002b44e0` D:L156787, the doors'
  and the world's rule), and the runner keeps a called sequence inside its run (research 89 §12). The room drops it
  as `busy`. Fuse's first cut reversed the leaf from its pose mid-slide, and the original has no such path.
- **The other lever on Enowapi's shared leaf** while one runs: `GATE_SHARED_LEAF_OVERLAP_PLACEHOLDER` (§5.1.1).
- **A lever scores nothing** (reading, pending review). Every gate lever's record carries `points` 0: MP11
  `epanel_di1/2`, MP62 `epanel_di1/2/3`, all SWITCH (`gatesDisc.test.ts`, the readers' `MapAction.points`; the
  loader's `+0x38`, `FUN_002b4f40` D:L157330). The original scores a use on the host: `FUN_002b44e0` calls
  `FUN_002bb5b0` once the animation starts (D:L156852), and that calls `FUN_00545530` (D:L160645) and sets the record's
  `+0x3f` bit 1 (D:L160646) only while the bit is clear and `+0x38` is non-zero (D:L160627-160629). The message's
  receivers test the same (`FUN_002bb310` D:L160549-160567; `FUN_002bb770` D:L160668 is reached only from it). A
  lever press takes that path and stops at its zero points: no score, and the bit is never set. The bit is read
  nowhere else (D:L160549, D:L160628), and `FUN_002b44e0`'s own refusal reads bit 3 and `+0x3e`, so the bit never
  stops a lever whether or not it is set. `FUN_002b5510` clears it at the round (D:L157455). The room's gate branch
  therefore keeps no scored set (as #337's crane, whose records score, does).
- This part isn't published.
- **Read off the disc** (`viewer/test/gatesDisc.test.ts`, the readers over `RUN/MP11.ZDB` and `RUN/MP62.ZDB`). MP11:
  `gate_move1/2`, (-20, 0, 0) in the parent over 3 s, world travel (-0.04, 0, -20) and (0, 0, -20); `epanel_di1/2`,
  valves `gate1`/`gate2`, range 15. MP62: `gate_move1/2`, (0, 35, 0) over 3 s, world +35; `epanel_di1` (`fusebox2`),
  `epanel_di2` (`woodgate`) and `epanel_di3` (`woodgate2`) on gate 2, range 20. `gate_openclose2` opens on
  `woodgate == 0 OR woodgate2 == 0` (EXPRESSION operator 3) and writes both, so di2 opens and di3 then closes
  (`gatesDisc.test.ts`: +35, then 0). That rests on LATER 310, merged here ahead of its landing: the runner folds the
  operators as `FUN_0025e960` does (research 89 §18, 106 §3). Before it, the runner read the operator as a false
  operand, the OR never held, and every pull on gate 2 ran `gateclose`, -35 from wherever the leaf was, into the
  ground. Gate 1 (`gate_openclose1`, one context-valve test) and Death Trap's two never depended on it. No `lever_N`
  holds collision. The gate sounds:
  MP11 `~FENCE_GATE` at the slide's start and end, MP62 `.WOOD_DR_SLD_OP` / `.WOOD_DR_SLD_CL`, each lever
  `.SWITCH_SMALL`.
- **`look_di`** (the review's A10). Enowapi's `worldmodel/look_di` is a model of its own, a root child: 18 polygons of
  WOOD_THICK, cameratype 0, the side bit set, admitted by the eye's query and kept as an opaque hit. A wall of it stands
  about 0.2 behind `epanel_di3`'s face, so a steep ray passing under the panel's bottom edge meets it. That is a miss
  for the lever by the original's rules as transcribed, not a skip the port lacks. No special case.
- **`destroy_access1/2`** (A12) swap the good parts for the remains and fly the parts. They never name
  `gate_openclose` or `gate_move`, so a destruction mid-slide does not stop the slide; the remains ride the leaf, with
  no collision (above).
- **The round's reset** (reading, as the doors' `DOOR_ROUND_RESET_READING`). The leaf is shut and the lever valves are
  cleared: `FUN_002ac0e0` D:L151976-151991 calls `FUN_002b5510` D:L157445-157456, and `action_reset` saves the gate
  and lever transforms (above). `set_accessN` is the world's.
- **The page** follows the room's pose on the snapshot's door tail and does not run the program (it holds no
  `set_accessN`). Once a slide is showing it chases at the slide's speed: `GATE_WIRE_FOLLOW_ADAPTATION`, a network
  adaptation with no original, as the doors' catch-up. *P8 (2026-11-02):* a lever is a SWITCH, which the original runs
  on the pressing console (`FUN_00592d50`'s 0x2000 branch -> `FUN_002b44e0`; research 213 s4, "The press, predicted"),
  so the page predicts its own pull as a pose -- `GATE_PREDICT_ADAPTATION` (s5.1.1).
- **What is a gate** (reading, scope). A SWITCH program whose translation moves a node named `gate_move\d*`, the slide
  taken from the sequence named like `open`. **The census** (the review's A11 and its finding 1;
  `viewer/test/gateCensusDisc.test.ts`, dev disc, 2026-10-23) read every `RUN/*.ZDB`: the 34 archives, both the
  multiplayer and the campaign maps, in about 2 s. The name rule misses nothing on this disc; it is still a rule of
  the port, a reading, now pinned by the census. It found:
  - **Translating SWITCHes:** the only action records whose programs slide a node by a position block (flags 9) are
    MP11's `epanel_di1/2` and MP62's `epanel_di1/2/3`, on `gate_move1/2`. These are exactly the levers the name rule
    finds, and the rule finds gates on no other archive.
  - **No other path to a gate leaf:** no record but a SWITCH reaches a `gate_move*` program, and no program anywhere
    slides a gate leaf except the levers' own.
  - **Chain Reaction's crane is not a translating SWITCH.** Its `crane_onoff_N` only pause and resume; the hook's slide
    is `translate_hook_N`, called by the auto-start `swing_hook_N` and by no record (research 176 §9). The plan
    expected the crane in this list, and that was wrong.
  - **Other slides on the multiplayer maps:** MP6's bees and bugs, MP71's water and MP81's hooks. Every one is an
    auto-start's, reached from no record.
  - **Instant translates reached from a record:** only the airstrike radios' (MP61 and MP62 `radio_call_N`:
    `knockdown_everything` on its context root, and Sujo's `coop_part_fly`). These are MAP-09's, not gates.
- **Presented on the page** (LATER 307, 2026-11-22; reading, pending review; `GATE_LEVER_PRESENT_ADAPTATION`, §5.1.1). The room
  broadcasts a taken pull as every switch's `action` (PF.R26; a busy or refused pull broadcasts nothing), and the page runs
  the lever's program as presentation: `.SWITCH_SMALL` at the pulled lever's `gatehand` and the leaf's sound (MP11
  `~FENCE_GATE`, MP62 `.WOOD_DR_SLD_OP` / `.WOOD_DR_SLD_CL`) through the world's run; the handle's 0.5 s turn (flags 0x60,
  -100 degrees about its X, the rotation as the doors' and research 387 §12.3's) through `GatePage.present`, Enowapi's
  gate 2 turning both `lever_2`'s and `lever_3`'s handles (`relatedopen` / `relatedclose`; node 6 placed under `lever_3`,
  its reference's parent, PAR-92) from either lever; no `gate_move` translation. The branch reads the page world's copy of
  the lever valves and `set_accessN` from the access destructible's death the page took (`destroy_accessN` writes its
  context valve 1 at its start, on both maps). Each `gatehand` rests with no rotation, so the command's absolute
  quaternions and a turn from rest coincide. Pinned by `viewer/test/gatePage.test.ts` (synthetic) and
  `viewer/test/gateLever.devdisc.test.ts` (dev disc). **Wired (LATER 307, fb098f7749):** `ActionPage`'s `gateLever` reaches `GatePage.present` in
  `main.ts`, `matchMount.ts` and `matchActions.ts`, so the handles turn on the lever's action (presentation), and on the
  Xbox mount (`xboxPrototype/walkingObjectives.ts`, Codex C107 (4)), whose handles go back to rest at each round start
  (`GatePage.roundReset`, 2026-12-16). **Owed:** the full page's gates hear no round, so there the handle is not put
  back at the round's reset. MP11's `~FENCE_GATE` stop at the slide's end (flags 0x100, no new play), owed here at first,
  is heard since LATER 1382 ("The leaf's loop stops at the slide's end", below).
- **The slide after the handle's turn** (LATER 1381, 2026-11-23; reading, pending review). Every lever branch on the disc
  (MP11 `gate_openclose1/2`, MP62 `gate_openclose1/2`, both branches) runs the presser's `ai::ANIMATE` (type 281, waits
  0 / 0), the valve write(s), `WAIT` 0.24, `.SWITCH_SMALL`, `gatehand`'s `OBJECT_MOTION_FROM_TO` (flags 96, 0.5 s), then
  `IF set_accessN == 0` / `CALL_SEQUENCE gateopen` or `gateclose`. The stepper holds a sequence on a timed command until
  its tick answers done: the `OBJECT_MOTION_FROM_TO` tick (r0004 0x260520; r0001 `FUN_0025f9b0`) answers 0 while dt plus
  the elapsed time is at or under +0x34 and then 1 with the rest of the tick carried on; the dispatcher (r0004 0x26b2b0)
  and the stepper (0x26a970) do not advance past 0 (D:L114896-114903, D:L115199-115211); done at once only when the node
  is not found (D:L108905-108918), and `gatehand` resolves beneath `lever_N` (the 307 F1 second read,
  `pilot/kill/keyjob-307-f1-reread.md`; MP62 `on_lablights`' `gatehand` does not, so its sound stays at 0.17 s). The
  presser's command is held as the doors read it (`FUN_005d2f30` D:L487009-487284: each phase a whole game frame, D:L487280;
  `GATE_LEVER_PRESSER_HOLD_READING`, §5.1.1). One rule, `viewer/src/gates.ts` `leverHold`, in the three runners: the
  room's run (`GateSet.host`: the slide and the busy window, which now ends at the program's true end), P8's dry run
  (`leadIns`, so `GATE_PREDICT_ADAPTATION`'s lead-in follows) and the page's presentation runs (`GateSet.present` and the
  world's run, `worldState.ts`, for a gate lever's program only). The capture (LEVER-1381-PC3b, r0004, 3 pulls on Death
  Trap gate 2, read by a fresh reader): the handle's turn from 0.24 s plus one frame after the program's first row, its
  end at 0.773 s; the leaf's first step 0.817-0.834 s after the release (the first tick at or after ~0.807 s); the lever
  free ~3.77 s after the program's start (0.773 s + the 3.00 s slide). The port at 60 Hz: the slide's first moving tick
  0.8333 s (room tick 50) after the use on every MP11 and MP62 lever (open and close), inside the capture's window -- one
  room tick past the first at or after ~0.807 s (0.817 s): `leverHold`'s own presser arm, which counts game frames of
  525/15734 s against the 1/60 s tick (two frames end ~67 us after tick 4, so it ends on tick 5: the doors' counting,
  PF.R8; `GATE_LEVER_PRESSER_HOLD_READING`). *LATER 1426 (2026-11-23; reading, pending review; research 89 s1.1):* the
  second tick it stood at before (0.850 s, tick 51; the lever free one tick later) was the shared runner's `WAIT`, which
  accrued from the tick after its begin and dropped its rest; it now takes the original's form. Pinned by `match/test/roomLeverTiming.test.ts`,
  `viewer/test/gatePage.test.ts` (synthetic) and `viewer/test/gateLever.devdisc.test.ts` (dev disc).
- **The leaf's loop stops at the slide's end** (LATER 1382, 2026-12-08; reading, pending review). MP11's `gateopen` and
  `gateclose` are `~FENCE_GATE` (flags 0x82: a new play at the leaf), the leaf's slide (flags 9, 3 s), `~FENCE_GATE`
  (0x102: the stop, no new play) -- the disc through the readers, pinned in `gateLever.devdisc.test.ts`. The program
  carries no `WAIT` after the slide: the slide's own command holds the sequence. `FUN_0025f9b0` answers done at once only
  when its node is not found (D:L108905-108908); with the node found it answers not done while dt plus the elapsed time
  is at or under +0x34 and then done with the tick's rest written back (D:L108910-108918), and it returns that answer
  (D:L109030) whatever the command moves -- rotation, translation or both. The world's presentation run of a gate lever's
  program held on the handle's turn only (`leverHold` answers a translation at once), so the stop ran in the tick of the
  start (with a held-slot hook) or, through a one-shot hook, the loop played to `MAX_RENDER_SECONDS_PLACEHOLDER`. Now
  the world holds every from-to of a gate lever's program on a placed node for its seconds (`viewer/src/gates.ts`
  `fromToHold`; `leverHold` keeps to the lever's own turn; the room's run already held its slide in `GateSet`'s host),
  moving nothing, so the loop's slot stops 3 s after it starts and the page world's run ends within a tick of the room's.
  Enowapi's leaf sounds (`.WOOD_DR_SLD_OP` / `_CL`) are one-shots: no lever program there holds a slot, and for a LONE
  pull its sounds are unchanged. On both maps a second pull whose event reaches the page while the page's run of the
  first still holds (about 3.85 s now; 0.83 s before this fix) is refused there as busy and its sounds are not played,
  though the room's valve advances: a network-jitter cost, not a parity claim (LATER 2320). What cuts the loop, pinned as it stands: the access destructible's death mid-slide does not (the
  destroy programs never name the lever's program, above); the round's reset does, at once (WORLD_RESET_DROPS_SLOTS_ADAPTATION).
  Every other UNSUPPORTED, non-profile program's from-to in the world still ends at once
  (SCENE_NODE_TRANSFORM_PLACEHOLDER; profile strokes already hold), though the source's tick holds any whose node is
  found. Pinned by `viewer/test/gateSlideHold.test.ts` (synthetic) and
  `viewer/test/gateLever.devdisc.test.ts` (dev disc).
- **The dev instruments** (browser adaptations, no original; they change nothing the game does). `Room.devKill`,
  behind the page's `__viewer.kill` (`?devmode` only), ends the local seat so the round's reset can be checked.  The others are `__viewer.gates()`
  (`gatePage` `stats`), the room's `[gate]` close line and the page's action-pick log.
- **The use ray** at the levers (the action pick: the use volume before the opaque hit, each model's first front face,
  the drawn eye along its look axis) is filed at research 230 §3.4 and 84 §19, reading, pending review. The camera's
  lead probe is LATER 308: the steep-aim lever press at di3 and MP11's gate1 can alternate until LATER 308 lands.
- **The rendered run's stand at `epanel_di2`** (dev-disc test `viewer/test/enowapiStandDisc.test.ts`; the page's own
  `loadMap`, `buildPageWorld`, `WalkMode` and `lookAim`, off the browser). Fuse measured his stand
  (1491.2, 172.2, 1892.25) with his camera lead probe, which is now LATER 308. Under main's camera that stand gives no
  lever prompt: the rendered run at b7e29e69b (SwiftShader) showed none at pitch -30..+30, and the dev-disc test shows
  why. The hull settles the walker 0.89 east, at x 1492.09. The panel's one polygon (x 1490.2, facing +x) is met
  edge-on from the south, and the spec faced it from the nominal stand (yaw 176.77), so the ray passes east of the
  panel's plane. Its first face is `worldmodel/g4440`, the wall at z 1917.76 behind the panel, at every pitch up to +24,
  with no face above that. From the feet the walker reaches, (1492.1, 172.4, 1892.25), facing the panel from them
  (yaw 173.87), pitch -15..-30 names `epanel_di2`'s SWITCH within its range of 20. The spec now stands there at pitch -21, the stand taken from that test, which also pins it to
  the spec's constants. That is a unit test on the dev disc. The rendered run at the new stand ran at c3d5a969f on
  2026-10-23, in the merge controller's slot (SwiftShader): `enowapiGate.spec.ts` 1 passed (24.8 s). One press raised
  `gate_move2` by 35 over the slide, and it never sank.

#### 5.1.1 Placeholders and readings (MAP-07)

| name | what it stands for | settled by |
|---|---|---|
| `GATE_PREDICT_ADAPTATION` (`viewer/src/gates.ts` `GateSet.predict` / `applyWire`, `gatePage.ts` `press`; P8, 2026-11-02; a network adaptation beside `GATE_WIRE_FOLLOW_ADAPTATION`, reading, pending review) | No original value: the original's presser runs the lever's program at the pull (research 213 s4). The page runs no program; from a leaf at rest at an end it chases the other end at the slide's own speed once the lever's lead-in has passed, that lead-in read off the lever's own program by a dry run from the round's start (the open's, then the close's: `gate_openclose`'s 0.24 s wait, then -- since LATER 1381 -- the 0.5 s gatehand turn the stepper holds, so the lead-in follows the room's slide, ~0.85 s; the WAIT's departure is LATER 1426). The room's word settles it: its slide toward that end is this pull's (never pulled back to the room's later pose); its rest at that end ends it; a slide the other way is another's, followed; at rest on the old end once the room's own tick (the snapshot's, `NetClient.heardTick`) is more than the lead-in in ticks past the tick of the first snapshot whose ack passed the press's command, or with no own body, a refusal -- the leaf put back at once and silently. On the room's ticks, not its acks (the P8 review's F1). The lead-in is pinned on the dev disc (`gatePredictDisc.test.ts`: every MP11 and MP62 lever 0.74-0.857 s since LATER 1381 (was 0.24 s), open and close; the predicted pose within a frame's travel of the room's run of the same pull). Costs: a pull the room takes on a destroyed gate (`set_accessN` set, no slide) is shown sliding until that word; a leaf mid-slide is not predicted; and (the P8 review's F3) the predicted leaf moves its polygons in the page's own walk hull ahead of the room's, so on a refusal the hull snaps shut where the leaf stood, onto a body that walked into the opening meanwhile -- DOOR-PIN's mechanism (research 92 s7) -- for as long as the misprediction lasted | no original to settle; retired if the page gets `set_accessN` and runs the program |
| `GATE_LEVER_PRESENT_ADAPTATION` (`viewer/src/gates.ts`, `actionPage.ts` `leverEvent`, `gatePage.ts` `present`; LATER 307, 2026-11-22; a network adaptation, reading, pending review) | No original: each console runs the lever's program itself. The room broadcasts the taken pull as every switch's `action`; the page presents it -- the sounds in the world's run, the handles' turns -- and never slides the leaf. The lever valves live on the room's `GateSet`, on no wire, so the page's world keeps a copy: each `action` event writes what the program's run writes (`leverValveWrites`, a dry run) after the presentation read them; `set_accessN` is read as the access destructible's death taken (`SceneHealth.forAction`, spent). Costs: a page that joined after a pull starts its copy at the round's zeros, so until the next round it presents the other branch for a lever pulled an odd number of times before it joined; the player's own pull is presented at the room's echo, a round trip after the press, while its leaf is predicted at the press (`GATE_PREDICT_ADAPTATION`) | no original to settle; retired if the lever valves reach the wire or the page runs the program at the press |
| `GATE_LEVER_PRESSER_HOLD_READING` (`viewer/src/gates.ts` `leverHold`; LATER 1381, 2026-11-23; reading, pending review) | The presser's `ai::ANIMATE` (type 281, waits 0 / 0) that opens each lever branch, held as the doors' host reads it (`FUN_005d2f30` D:L487009-487284: the pre-wait, the push and the post-wait each a whole game frame, D:L487280): with the port's program starting at the release, the command ends on the second game frame. The capture times the program's first observed row one frame after the release and the turn 0.24 s plus one frame after it -- the two frames if that row is the push. Unread: the command's no-actor arm for a lever, and whether the frame is the command's or the program's first tick accruing no time (the capture cannot tell them apart) | r0004's twin of `FUN_005d2f30` read for a lever's presser, or a capture with the presser's clip watched |
| `GATE_SHARED_LEAF_OVERLAP_PLACEHOLDER` | Enowapi's `epanel_di2` and `epanel_di3` drive one leaf, each its own action and animation, so the original's busy test does not stop the second while the first's slide runs; `gate_openclose2` writes both valves, so the second would run `gateclose`, -35 from wherever the leaf is. What a second translation does to a node already carrying one (replace, add, queue) is unread. The port keeps one run per leaf and refuses the other lever while it runs (`true`) | `FUN_0025fe70` / `FUN_0025f9b0` read for a node with a motion already on it, or a capture of MP62 with di2 and di3 pulled about a second apart |

## 6. MP73 — Sandstorm

### Objective and communication building

The plant action is at the communication center `(926.25,105,1166.25)`. The generic `terrorist_base` health animation exists and its root is placed, but its `basedi/healthy/whats_left/parts` references do not resolve to the usual tent/crate model. The retail interface builder's fallback to root matters here; do not instantiate imaginary generic base geometry.

The substantial authored destruction is `destroy_comm_wall`, root `worldmodel/wall_breaker`, target `good/basedi_fake`, HP 0.1/shield 21. Its `good` subtree has 124 collision polygons, `bad`53, `stay`12; `bad` is initially hidden by Node_Ref word `0x90081600`. `change_comm_wall` swaps good off / bad on / stay on, while `destroy_comm_wall` starts fire, window/radar and eight building-part effects. `radio_disappear` hides the radio. The target-based explosion's exact delivery to `basedi_fake`, geometry transition timing and persistent burning damage need runtime verification, but the alternate building meshes and collision are already present.

### Three breach barriers and a different plank

| Program / action | Target path below worldmodel | HP / shield | Intact / persistent remaining polygons |
|---|---|---:|---:|
| `access1` / `access_action1` | `access1/gate=gate/good_parts/di_good` | 1 /17 | 15 /15 |
| `access2` / `access_action2` | `access2/access_point=access_point/good_parts/di_good` | 1 /17 | 2 /0 |
| `access3` / `access_action3` | `access3/access_point3=access_point3/good_parts/di_good` | 1 /17 | 5 /0 |
| `plankaccess1` / `plank_action1` | `plankaccess1/good_parts/di_good` | **0 /0** | 4 /0 |

Access actions use `set_accessN -> destroy_accessN`, points 2, `action_place_c4.tif`. They accept C4 placement and sufficient RPG damage. The plank uses `set_plank1 -> destroy_plank1`, no points or bitmap, and starts with zero HP. It does **not** pass the C4 planting predicate, while locally delivered damage can invoke its death action. This is a concrete failure of the current page's “every untyped action is a C4 target” assumption. Access4..6 and plank2/3 have no placed roots.

### Radio, transformer and collapsing tower

`kill_radio` targets `worldmodel/radio_control=radio_control/radio_good` (10 polygons), HP 1/shield 0, and executes `set_radio`. `radio_action` maps that valve to `radio_dead`. The latter sets `set_radio=1`, disables radio_call_1, radio_call_2 and radio_on, and stops the tower/radio blinking animation. It disables the strike controls without needing the main objective bomb.

`kill_rtower` instead targets `worldmodel/transformer/transformerdi` (5 polygons), HP 1/shield 17, and executes `set_rtower`. `rtower_action` has the place-C4 bitmap and points 2. `destroy_rtower` turns off healthy_box/transformerdi, enables `broken` (9 polygons) and debris, invokes `radio_dead`, and calls `tower_fall`. Tower_fall removes `twr/invdi` (3 polygons), tower visuals and lights; enables articulated towerparts t1..t4; then runs staggered motions and opacity fades. All tower-part subtrees have zero collision in the parsed map. This does **not** establish that a falling tower creates a new persistent street blockade; it establishes tower collision removal, transformer rubble and radio denial.

### Terrorist helicopter attacks

Radio actions `radio_call_1/2` at `(942.603,116.926,1175.790)` are SWITCH, range 30, **team 8 (Terrorist)**, descriptors `AIRSTRIKE AT CLIFFS/DUNES`, valves `airstrike1/2`, animations `airstrike_1/2`. Their team is opposite Sujo/Enowapi.

The actions set shared `setairstrike` to 1 or 2, disable the common `radio_call` parent, announce inbound, wait 3 s and call `airstrike` -- and wait for it to end (its call flag 0x200; corrected 2026-12-22, 11.8) --; after another 7 s they clear setairstrike and reenable that parent, 35.5 s after the call, then wait 20 s before completion speech. The generic action machinery also rejects a still-running action animation. The exact ability to alternate the two action entries during these overlapping timings, and whether a radio/tower destroyed during an active strike can ever reenable a child control, require capture. Preserve separate permanent child-disable state and temporary parent-busy state.

`airstrike` increments `strikecliffs` or `strikedunes`, selects one of three attack timing sequences, and resets that route counter after the third. Both routes have three patterns rather than one fixed volley. The helicopter has two SoftImage tracks (`chop_path1/2.anm`, object chopper1, 102 records, frame-time field 1/40, 16,192 bytes each). Their authored segment timestamps cover **0–25.5 seconds**; Script_Data starts at MZANIM offsets 32320/48544. Records include flags 0 time intervals and flags 3 translation/rotation intervals; they are not 102 uniform transforms with duration 102/40. Its fire loop issues RPG from firepoint_left at Seq_Data +2048 and firepoint_right at +2124, separated by 0.3/0.6 s waits. Authored attack windows begin at 5,5.5 or 6 s after the helicopter call, depending on the route counter, and repeatedly start/stop this loop. The program animates rotors and engine/chopper sound, then hides the helicopter at path end. These are projectile attacks and repeated stateful calls, unlike Sujo's static strike placements.

### Other destructibles, doors and traversal

`destroy_aagun`, root `aagun/aagun_zpu4=aagun_zpu4`, HP 1/shield 9, binds 28-poly di_good. Intact good_parts has 46 polys; destroyed whats_left/di_left 28. Death removes the intact collision, enables wreck collision, rotates the wreck and flies nine debris pieces. M67's rating 10 can qualify here. Do not label the AA gun a usable turret merely from its mesh names; usable mounted weapon placements are separate.

One placed `wglass` program at `worldmodel/comm_hi/window02=window02/wglass` has HP 1/shield 0 and 2 collision polygons. It requires delivered-hit destruction and reset. Seven DOOR actions `door_ft1..7` each use `singleDoor_left` plus `kick_door`, range 30; their rotation state is saved by `action_reset`. The existing web door subsystem provides a useful base, but the exact seven placements, kick choice and mutable-map reset must be exercised.

Measured navigation: four AI submaps; 24 initial starts per side; raw twin/respawn records are **25 side 0 /23 side 1**, so do not assume symmetric twin counts. Four ladder surfaces. Usable-turret placement candidates are an MGL at `(870.179,143.561,1490.162)`, MG/ledge at `(585.595,90.451,1680.024)`, and MG at `(1152.504,143.442,1020.327)`; sandbag_turret and AA wreck `turret` nodes are additional geometry names, not additional mount actions.

**Proposed:** separate barrier/plank/radio/tower/AA/window state, three strike patterns for each of two routes, projectile authority and score attribution, permanent versus temporary radio-disable reasons, communication-building alternate geometry and damage-driven trigger binding. Tests need radio shot, tower demolition, each while a strike is in progress, both directions of concurrent action calls, all six route/pattern combinations, third-call wraparound, plank hit with C4 prompt absent, AA grenade damage, seven doors, and fresh-round restoration of every component.

## 7. Measured collision feasibility

The probe applies resolved initial-off Node_Ref flags, then toggles only one barrier's persistent good_parts/di_good/whats_left state. It excludes flying debris. For each eligible wall polygon it tests a 30-unit segment normal to the polygon through its vertex-average center and reports the first blocked-to-clear candidate. This explicitly measures a local opening in the full parsed map, not an unobstructed character route or an alternate-route graph.

| Map / barrier | Candidate wall normals | Blocked-to-clear candidates | Selected hits before -> after |
|---|---:|---:|---:|
| MP61 access1 | 2 | 2 | 2 -> 0 |
| MP61 access2 | 38 | 14 | 2 -> 0 |
| MP61 access3 | 24 | 18 | 6 -> 0 |
| MP61 access4 | 2 | 2 | 2 -> 0 |
| MP61 access5 | 42 | 12 | 4 -> 0 |
| MP61 access6 | 20 | 14 | 6 -> 0 |
| MP62 access1 | 12 | 10 | 2 -> 0 |
| MP62 access2 | 12 | 10 | 2 -> 0 |
| MP73 access1 | 15 | 15 | 2 -> 0 |
| MP73 access2 | 2 | 2 | 2 -> 0 |
| MP73 access3 | 5 | 3 | 2 -> 0 |
| MP73 plank1 | 2 | 2 | 1 -> 0 |

Examples: MP61 access1 `(674.042,55.665,1018.576)` -> `(674.042,55.665,1048.576)`; MP62 access1 `(2161.646,234.141,1439.405)` -> `(2191.646,234.141,1439.405)`; MP73 access1 `(1270.577,86.984,994.434)` -> `(1300.577,86.984,994.434)`. The probe emits the full selected hit paths and coordinates. Some other candidates remain blocked by authored remnants or neighboring geometry, which is why merely deleting a whole barrier subtree would be incorrect.

All geometry above is from the map GEO archive; external asset-library turret rendering is a separate loading concern. The three embedded CZANIM archives were independently checked: 288 common animations each, **zero Anim_Health records**. The mission health inventory therefore covers the health blocks in these loaded common/mission animation sets; contextual effects and external scripts can still need specific runtime binding checks.

## 8. Current web gaps and implementation sequence

**Read in current source:**

1. `packages/viewer/src/mapActions.ts:11–18,54` retains node/type/range/bitmap/origin but drops action valve, animation list, team, elevation, descriptor and points. `actionInReach` at 65 measures 3D distance to origin; retail `FUN_005aa240` (D463856–463901) selects the hit node/ancestor and checks horizontal hit distance plus optional elevation. Preserve both target identity and authored reach.
2. `packages/viewer/src/equipment.ts:124–138` makes every untyped action a C4 target. Replace it with bound health-interface eligibility, including positive health and shield comparison. A separate breakable object can exist without any C4 prompt.
3. `packages/scene/src/zanim.ts` only retains the 24-byte health block's length. It needs the decoded health fields and live-interface binding, while the action interpreter needs EXECUTE_ACTION 87, context valves, damage callback and authority handling.
4. `packages/viewer/src/loadMap.ts:1006` hides alternate visuals using names (`whats_left`, parts, etc.), not the authored Node_Ref initialization/reset contract. It misses such states as Sujo's pigeon_coop_destroyed and Sandstorm good/bad/di_left. Node/ancestor activation must drive visuals, collision, hit selection, ladders and interaction offers together.
5. The door reader at `packages/viewer/src/doors.ts:90` selects only DOOR actions. It will not create Enowapi's SWITCH gates, linked levers or translation-based collision. Existing door networking is a useful model, not a complete environmental state implementation.
6. `packages/viewer/src/effects.ts` has a local effects-valve map and visual-object active/fromTo hooks. It is not a round-authoritative map action interpreter; FIRE_WEAPON, conditional WHILE, SoftImage motion, context-rich CALL_ANIMATION, invalidation and dynamic collision need explicit support or targeted equivalents. `FOR_CHILDREN`/world-reparent debris also require correct bindings.
7. The room runs BREACH's shared bomb since LATER 149 (2026-10-19: `BombAuthority` on game type 1, `terrorist_tent` alone, the SEALs' pickup, BREACH's 23 s detonation hold, the +4 detonation). A forge layout (FG-51, PR #351, 2026-10-22; reading, pending review) names BREACH only where that room would build the bomb: `forge/objectives.ts` `forgeTypeUnplayable` asks `BombAuthority.of`'s own test (StartBomb and `plantSite('seal')`), else the base's own type plays (`central/test/forgeBomb.test.ts` holds the two agreeing); a blank floor keeps its library's MPBOMB records and StartBomb, so that test passes over an empty floor on a bomb library (LATER 281). The room still has no authoritative persistent environmental state. Turret models/weapons/UI assets are present, but no complete mounted-weapon action system was found in viewer source. Do not mark a visible turret functional. [177: emplaced weapons](177-emplaced-weapons-audit.md) owns the full definition-to-placement/authority audit; the placement lists here are geometry observations.

**Proposed order:**

1. Add metadata parsing and validation first: full actions, health, initial/saved references, sequence offsets and stable placed-instance identity. Mark unbound templates and root fallbacks explicitly. Keep source archives local.
2. Build one room-owned environmental state registry with a per-round generation and semantic events. Snapshot persistent state and moving-gate phase for late join; avoid replaying old explosions as if new. Include health and score-once bookkeeping.
3. Apply visual/collision/interaction/ladder changes atomically for each event. Static grid broadphase can retain all alternate polygons, but every collision path—including cached walker walls—must honor effective ancestor activity. Moving gates need transformed collision and swept movement, not just active-bit toggles.
4. ~~Add Breach mode to the shared bomb implementation, then wire each map's one plant action~~ (done 2026-10-19, LATER 149) and specific destruction presentation. Keep ordinary C4 inventory, objective bomb ownership and environmental action valves independent.
5. Implement Sujo's six barriers and strike-linked ladder/coop; Enowapi's linked gates and lights; Sandstorm's radio/tower/plank/AA/window/building and recurring helicopter attacks. Reuse behavior only where measured records support the same contract.
6. Validate original-runtime captures for unresolved timing/authority/path issues, then run capsule route tests, two-client interaction races, late join, disconnect/drop, round reset and map reload. Test damage thresholds around each boundary and verify that effects quality/skip_effects never removes gameplay collision transitions.

## 9. Exact follow-up gates

- **Bomb:** capture initial ground-bomb floor placement, real hold/defuse timings, planted-bomb elimination, timeout and simultaneous result ordering. Do not resolve stock unreachable script branches by guesswork.
- **Damage authority:** confirm remote projectiles do not independently duplicate death/action/points; document host/owner event replay and missing health-reference fallback. Sandstorm's zero-HP plank is a useful delivered-hit test.
- **Enowapi gate transforms:** implement the decoded relative Y +35 translation and saved gate_move1/2 transforms; bind two gate2 levers to one busy/movement state. Capture C4 during movement.
- **Enowapi Delta:** establish occupant damage, attribution and any mounted-weapon consequence. Its rating 8 does not qualify against shield 17 gates; Echo wall removal is explicit.
- **Lighting reset:** distinguish permanent shot-out bulb state from wire-cut state and prove both restore on a new round, including invalidated helper animations.
- **Airstrike paths:** command 26 record tiling and 22.667/25.5-second track spans are decoded; complete spline/quaternion evaluation and coordinate/binding parity remain. Sujo has no paths; Enowapi and Sandstorm do. Sandstorm also requires precise launcher aim/binding and route-pattern rollover.
- **Radio races:** prove behavior when radio or transformer is destroyed during temporary strike lockout, and when both named strike actions overlap. Do not allow a temporary-parent reenable to revive permanently disabled children.
- **Objective geometry:** verify Sandstorm's bomb blast reaches basedi_fake and the communication-wall callback, including fire damage and radio hide; do not fake the generic base references that are absent.
- **Traversal:** segment evidence is now reproducible for 12 barriers/plank, but capsule radius/height, grenade LOS, moving-gate crush/push behavior, removable ladders and navigable alternate routes still require full movement tests.

Health-key offsets within each MZANIM member are emitted by the probe. Useful fixed anchors: MP61 access1=24672, access6=25712, terrorist base=30992; MP62 access1=39568, access2=39776, terrorist base=43904, four bulb records=78928/79248/79568/79888; MP73 radio=83312, communication wall=87808, AA gun=94896, transformer=95824, glass=99152, access1/2/3=99344/99552/99760, plank1=100592. These are metadata offsets, not game assets.

## 10. MP61 Sujo: the radio menu and its prompt (lane SJ cards R3 and R9, 2026-12-08)

Status: reading, pending review. The decompilation was read at the lines cited (source inspection only; nothing run in the
author's seat). Where the capture **SUJO-RADIO-r0004** (the emulator rig's record, *as reported*, its reviewer's read
still owed) shows a step, the row says "captured, as reported". The plan of record is the lane's
(`agent-mail/planning/mega-2026-11-21/pilot/reads/PLAN-v0441-LANE-SJ-sujo.md`, sections 1 and 3). This section supersedes
the closed #848's section 10 (commit `69af599de6` on `origin/agent/map-fixes`, never on `next`) for what it covers; what
of that commit is carried is in 10.4.

### 10.1 A tcm press, end to end

| step | what the original does | where | level |
|---|---|---|---|
| 1 | The loader sets the action's `+0x3f` bit 2 when the record has the `tcm` key, and folds every `team` entry into the `+0x30` mask, one bit per value (a value outside 0..31 returned as the mask itself); with no `team`, the mask stays every bit. Online with the side-swap flag set, bits 0 and 8 swap. | `FUN_002b4f40` D:L157405-157422; `FUN_00533c10` D:L400723-400762; default `FUN_002b49f0` D:L157059 | reading |
| 2 | The press (the 0x2000 switch context) takes the action the reticle names in reach and runs nothing unless the actor is alive and the type test passes (`FUN_00594350`), the mask shares a bit with the actor's team word at `+200` (SEAL 0x40000001, Terrorist 0x80000100), and the action is available (`FUN_002b46f0`: no program running, not a spent one_shot, valve not 99). | `FUN_00592d50` D:L452003-452012; `FUN_002c32c0` / `FUN_002c32e0` D:L164779-164800 | reading |
| 3 | For a tcm action the press runs nothing: it sets bit 2 of `DAT_004365dc`. | D:L452013-452014 | reading; captured, as reported ("a press runs NO strike") |
| 4 | The command menu's tick, once its close timer is out, sees the flag: it opens the menu, puts the cursor on the root whose text is the string at 0x436500, enters that root, and clears the flag (cleared also when the actor test fails). | `FUN_002359a0` D:L84222-84265; enter `FUN_002303e0` D:L81925-81963 | reading; captured, as reported (the menu opens on CALL AIRSTRIKE, entered, the cursor on the first row) |
| 5 | That root is NODEACTION ROOT (S:0x3e5e10), the player tree's first root, with eight child rows NODEACTION 01..08; its enable is `FUN_0022f810` (the living actor); its text is overwritten by 0x436500 when that is not empty. | `FUN_00232bc0` D:L83577-83585, D:L83648-83663; `FUN_002344e0` D:L83757-83765 | reading |
| 6 | The rows are filled from the tcm actions of the action list, in load order: row i holds the i-th (`node+0x744`), both its texts the action's descriptor (`+0x2c`); rows past the list stay empty (disabled). | `FUN_00236260` D:L84483-84512; `FUN_002b4cd0` D:L157147-157162; the list D:L157311-157312 | reading; captured, as reported (AIRSTRIKE ON WHISKEY, AIRSTRIKE ON FOXTROT) |
| 7 | A row is enabled (the callback returns 0) when the player's current action is a tcm record, the row's action is tcm, passes the type test, shares a bit with the team word, and passes `FUN_002b46f0`. A parent whose rows are all disabled is disabled, so the root is drawn only while the reticle names a radio, at any distance (12.2). | `FUN_0022ef10` D:L81181-81211; `FUN_002b46f0` D:L156872-156888; `FUN_00231a30` D:L82546-82585 | reading; captured, as reported (both rows enabled) |
| 8 | The type test is not a reach test: one radio offers every row. | `FUN_00594350` D:L452696-452734 | reading; captured, as reported ("ONE radio offers BOTH strikes") |
| 9 | Picking a row runs THAT row's action for the player, anim 0 (`FUN_002b44e0(action, player, 0)`, logged to the net online), never a type-4 action; the menu closes. | `FUN_0022f000` D:L81226-81238; `FUN_002b44e0` D:L156826-156855 | reading; captured, as reported (the row flashes, the menu closes, the strike follows) |
| 10 | A disabled row chosen (by name) plays a sound through `FUN_005ead70` instead. | `FUN_0022f000` D:L81241-81245, from D:L83847-83853 | reading (the sound: `TCM_DISABLED_ROW_SOUND_PLACEHOLDER`) |
| 11 | The prompt: a map action's record takes its action's icon (`action_helo.tif` on the radios) and, for a tcm action, the text at 0x436500 (else PLEASE ADD TO MISSION.RDR), never the descriptor; when the mask shares no bit with the team word, the prompt takes colour row 3 (grey) and the caption UNAVAILABLE. | `FUN_002209c0` D:L74562-74581; `FUN_00220350` D:L74401-74416; `FUN_0021f210` D:L73955-73959 | reading; captured, as reported (a green helicopter icon and CALL AIRSTRIKE) |

### 10.2 The capture SUJO-RADIO-r0004 (as reported)

- At a radio, the prompt is a green helicopter icon and CALL AIRSTRIKE; the caption string in memory reads CALL AIRSTRIKE.
- A press runs no strike; it opens the command menu on CALL AIRSTRIKE with AIRSTRIKE ON WHISKEY and AIRSTRIKE ON
  FOXTROT, both enabled, the cursor on the first. One radio offers both strikes.
- Picking a row flashes it and closes the menu. The strike's effects come about 18 s later: Whiskey opens access2 533-550
  ticks after the pick (four runs); Foxtrot turns the ladder's top node off at 525-548 ticks and swaps the coop at
  541-550. At 30 ticks a second that is 17.5-18.3 s, the WAIT 18 of `destroy_strike_1/2` (section 4).
- A re-press reopens the menu with both rows still enabled; picking Whiskey again changes nothing seen.
- Not reached: a Terrorist at the radio. The memory read of each strike's team mask showed every bit set on both sides,
  unverified.

### 10.3 Where the reading and the capture meet, and where they do not

- **Both rows enabled on a re-press after a strike.** The reading greys a row only while its action's program runs (the
  program pointer `+0x10`, cleared by its end callback `LAB_002b46d0`), for a spent one_shot, or for valve 99. MP61's two
  records carry no `one_shot` (the dev-disc census of LATER 976 (3), `actionOnceDisc.devdisc.test.ts`, and this lane's
  pin), and the capture shows their valves are not 99 after a strike. The capture's record does not say when the
  re-press was made. **Corrected 2026-12-11 (LANE SJ-CARRY round 3; reading, pending review; no capture): the row is
  not greyed during the 18 s wait either.** The program `+0x10` holds is the action's OWN instance: `FUN_002b44e0`
  starts the record's animation (D:L156826-156838), hangs `LAB_002b46d0` on that instance (D:L156843-156844), and
  refuses a run only while that instance lives (D:L156798; `FUN_002b46f0` D:L156879-156881); a program it calls is
  started by `FUN_0025d5c0` into its call slot (D:L107763-107769), not into the action. On the disc `airstrike_anim_1/2`
  hold no wait -- a context-valve test and set, their node off, one `CALL_ANIMATION f18_airstrike_N` (the box's
  diagnostic of fb6d274842, 2026-12-11, decoded through the repository's readers) -- and end at once, while the 18 s
  wait is `destroy_strike_N`'s. So a pick during the wait is taken and `airstrike_anim_N` runs again. It strikes no
  second time: its call of `f18_airstrike_N` (`Anim_Params` flags 0x22: no copy bit 0x80) starts nothing while the
  first runs (`FUN_00270ef0` D:L119142-119216, research 89 "The rule"), and 5 s after its start `f18_airstrike_N`
  invalidates itself (`INVALIDATE_ANIMATION_READING`), so no later pick this round starts it. A double call is
  therefore what the code gives for the pick (two `action` events), one strike for its effect. The port follows both
  (`viewer/src/worldState.ts` `instanceFree`; `match/test/airstrikeRadios.devdisc.test.ts`, the Whiskey case). Before
  this the port's world started a second strike (the diagnostic: every program of the chain twice). **Proven since
  LANE SJ-CARRY round 4 by the capture SUJO-STRIKE-r0004** (the original running, r0004; 7 Whiskey and 2 Foxtrot runs):
  a re-pick at +5 s and at +17 s is offered (both rows white), Whiskey is taken, and no second strike runs (one round,
  one change of access2). At +0.2 s no row is offered: the first menu is still closing (the page's menu, its close hold,
  not the room's rule).
- **The team mask.** The disc's records carry `team 0` (section 4; pinned off the disc by
  `viewer/test/sujoRadioMenu.devdisc.test.ts`), so the loader's mask is 1, and the original's test refuses a Terrorist
  (0x80000100 shares no bit with 1). The capture's memory read showed every bit set, the loader's no-team default; that
  read is unverified and disagrees with the disc. The port follows the record as the disc gives it (`actionTeamMask`) and
  assumes no side; if the reviewed capture holds every bit, the record the r0004 build loads differs from the disc's
  `actions.rdr` or the read was of another word, and this row is re-filed.
- **Whiskey picked again changes nothing seen.** The reading runs the row's program again; after the first strike's
  start its call starts nothing (above), and access2 is already open (section 4: "web replay must be idempotent"). No
  disagreement; the capture's re-press was on an access2 already open, so it does not settle when a pick is taken.
- **Which node a re-press strikes.** Whiskey's program turns `radio_call_1` off (LATER 976 (3)); the re-press then finds
  the radio through `radio_call_2`'s node, still a tcm record, so the menu opens. After both strikes neither node is on and
  no prompt shows until the round's reset (card R8: `NODE_REF_SEARCH_3_READING`, 10.5).

### 10.4 What the port builds (viewer side), and what of #848 it carries

- `viewer/src/tauntMenu.ts`: `NODEACTION_ROOT` (6), the player tree `PLAYER_TREE_ORDER` (NODEACTION first, then
  `ROOT_ORDER`), its enable 'actor', drawn while one of its rows is enabled; the rows from `TauntMenuDeps.nodeAction`
  (enabled ones drawn, each its descriptor); the ask (`takeNodeActionAsk`) taken once the close hold and the talk
  input's shared timer are out, no talk runs (`commandReady`) and the menu is closed (idle; 10.6), opening the menu on
  the root and entering it, the first row selected; a row's pick runs its own action.
- `viewer/src/mapActions.ts`: `ActionRecord.teams` (every `team` entry), `actionTeamMask`, `ACTION_TEAM_WORDS`,
  `actionTeamAllows`, `tcmRows` (load order, at most `NODEACTION_ROWS`, the enables of step 7), and the tcm caption
  (`mapActionCaption`'s root name).
- `viewer/src/actionPage.ts`: the mask refuses a press (taken, nothing sent); a tcm press sets the ask and sends nothing;
  `nodeAction()` gives the root name and the rows; a row's pick is sent and presented as any switch press (P8). `shownAllowed()` greys the prompt.
- `viewer/src/hudLayout.ts`, `hudAssets.ts`: the `helo` prompt (`action_helo.tif`, green, a map action's record the mask
  greys); the icon read when the map's HUD library holds it (`HUD_OPTIONAL_ICONS`; its golden pin in
  `test/golden/hudBitmaps.json` is owed to a run with the fixtures).
- `viewer/src/mapMeta.ts`: `MapMeta.tcmName`, `tcmNameFromRdr`, `tcmNameOf`.
- Carried by hand from `69af599de6`: `MAP_ACTION_TCM_CAPTION_READING` (now with the help literal S:0x3e5e20 and the
  atlas's read of 0x436500 as the mission object's `+0x20` beside it), `tcmNameFromRdr` / `tcmNameOf` / `MapMeta.tcmName`,
  the `helo` prompt, `shownAllowed` and the team dependency, the switch entry's `allowed`. Reworded:
  `ACTION_TEAM_GATE_READING` (the refusal is the original's, and the mask is every entry, not the first value against 0
  or 8). Not carried in the viewer half: `CALL_PLACE_INSTANCE_READING` and `NODE_REF_OTHER_SEARCH_READING` (cards R1 and
  R8; the plan finds the first's mechanism in conflict), the `room.ts` gate line, `worldState.ts`, `sim.ts`, the match
  dev-disc test, the pick-by-reticle press (the original is the menu). The room's half (10.5) carries by hand the team gate line, the dev-disc test's harness and its blast points and node states, and replaces the
  two readings: the call's place is a world position, not the callee's root (`CALL_PLACE_POSITION_READING`), and only
  search 3 is placed, read at the resolver (`NODE_REF_SEARCH_3_READING`).

### 10.5 The room's half (built 2026-12-09, lane SJ cards R1, R2, R4, R5, R8; reading, pending review)

`match/src/room.ts` `useAction`, after agent/next's watch move (`agent/sujo-menu` with agent/next 1ab1c54af2 merged):

- This part isn't published.
- No once-a-round limit of the port's own: MP61's records carry no `one_shot`, so a strike is taken again once its
  program has ended (the capture's re-press).
- The strike's effects (`viewer/src/worldState.ts`): a `CALL_ANIMATION` with flag 8 hands its callee a world position,
  its place node's (`CALL_PLACE_POSITION_READING`). `knockdown_everything`'s `exploding_fuel` (no root, at -7, no flag 2)
  goes off at that place: LANE SJ-CARRY round 4's `CALL_PLACE_ROOT_FIRE_READING`, proven for the captured rounds by
  SUJO-STRIKE-r0004 (10.8), the mechanism in the code not read. Whiskey's access2 opens through the program's own WAIT
  18, impact and `EXECUTE_ACTION`. The blast's numbers are the disc's ammo record through the kit table
  (`exploding_fuel`: damage 8, radius 150 u; the capture's read agrees). Its owner: `CALLED_ROUND_OWNER_READING`
  (10.15). What it does to a body at the point is captured since (J2-SUJO-1: dead in one tick, 10.15); off it, a reading.
- The next round (`viewer/src/mapMeta.ts`): the saved references of search 3 are placed (`NODE_REF_SEARCH_3_READING`),
  so the world's existing round reset (`WorldState.reset`: the saved nodes back, the valves cleared, the runs stopped)
  restores both radios with access2 and the coop.
- Not built here: the ladder out of traversal after Foxtrot (card R6: the room's world turns `ladder_astrike2` off, the
  traversal does not re-find on it), a late joiner's view (R7), the PERIMETER BREACHED lines (plan section 6).
- Tests: `match/test/airstrikeRadios.devdisc.test.ts` (dev disc, MP61) and `match/test/actionTeamGate.test.ts` (the
  fixture's MP72); not run in the author's seat.

### 10.6 What is not settled

- The team gate on MP61 (10.3): a Terrorist at a SEAL radio, and the capture's mask read reviewed.
- Who is credited for a strike's kills (card R4): settled for Whiskey's enemy by J2-SUJO-1, the caller; what stays
  open is 10.15's list.
- The disabled row's sound (`TCM_DISABLED_ROW_SOUND_PLACEHOLDER`); which text the help bar draws
  (`NODEACTION_HELP_PLACEHOLDER`).
- A side swap: who holds the radios after one (`ACTION_TEAM_SWAP_PLACEHOLDER`).
- A re-press inside the 18 s wait (10.3): settled by SUJO-STRIKE-r0004 -- offered at +5 s and +17 s, Whiskey taken, one
  strike (was: greyed, then read as taken in LANE SJ-CARRY round 3).
- Where a strike's round goes (10.8): settled for the captured rounds by SUJO-STRIKE-r0004 (born at the calls' places);
  how the original's code puts it there is not read (`CALL_PLACE_ROOT_FIRE_READING`).
- What a strike's round does to a body there: the room's reading (the ammo record's damage and radius); not captured.
- The ask and the shared TeamCommand timer: settled in LANE SJ-CARRY round 5 (was: the talk input's lock not consulted,
  the second reader's r4 item 1). `FUN_002360d0` runs `FUN_002359a0` only in the menu's idle state 4 (D:L84415-84416;
  route A's talk is state 5, D:L84418-84436), after counting the timer +0xdb4 down (D:L84399-84401), and `FUN_002359a0`
  reads the ask only with that timer out (D:L84222-84223); the flag is cleared only inside that branch (D:L84265), so an
  ask made inside the timer or during a talk is kept and taken on the first idle frame with the timer out. The port: the
  menu reads the ask once its own close hold is out AND `TauntMenuDeps.commandReady` holds -- given by the talk input
  (`viewer/src/voice/talkInput.ts`: its `lockUntil`, set by a menu's close (0.3 s) and a talk's end (1.3 s), and route A
  not talking); `viewer/test/nodeActionMenu.test.ts` holds both (a press the frame after a talk, kept 1.3 s; a press
  during a talk, not read). The gate's second term `DAT_004130b0` (D:L84222) is set on a frame with TeamCommand up and
  the timer out (D:L84212-84217) and cleared only on the offline hold-open branch (D:L84275), so online it holds from
  the round's first such frame; the port does not model it (a radio press before TeamCommand was ever seen up in the
  round is the one case it would change). LANE SJ-CARRY round 6 (the second reader's r5 item 1): the reader runs in
  the idle state 4 ALONE -- `FUN_002360d0`'s switch on the menu's state (D:L84402-84443) calls `FUN_002359a0` in case 4
  only (D:L84415-84417); an open menu is case 1 (`FUN_00235d40`, D:L84403-84405), a closing one cases 2-3. The ask's bit
  0x4 of `DAT_004365dc` is set only by the press (`FUN_00592d50` D:L452014) and cleared only by that reader
  (D:L84265; no other writer of the bit in the decompilation), so an ask made while another submenu is open leaves that
  menu as it is and stays set -- also when the radio is let go meanwhile -- and is taken on the first idle frame with the
  timers out (the menu then opens; with no row enabled its NODEACTION root is not drawn and the cursor stays on the
  opening's root). The port: the menu takes the ask only while closed (`viewer/src/tauntMenu.ts`, `frame`), held by
  `viewer/test/nodeActionMenu.test.ts`. LANE SJ-CARRY round 7 (the second reader's r6 item 1; `RADIO_ASK_KEPT_READING`):
  the port's refused gate no longer drops the ask. Every frame that does not run the reader keeps it, as the bit has no
  other clear (D:L84265): another screen over the menu (`otherMenu`: the inventory, the ARMORY, WEAPON EXCHANGE, the
  loading hold), the round's screens and a frame without the map's sound data (the menu refused while the talk is not:
  the talk input's `commandReady` holds the ask off there), a dropped connection; it is taken on the first allowed idle
  frame with the timers out. At the match's end -- its taunts part disposed, or its map's data dropped -- the page clears
  it (`viewer/src/matchTaunts.ts`): the port's own housekeeping, labelled, since a match's teardown has no original. One
  known gap stays, NOT exact parity: the arming term `DAT_004130b0` above. Reading, pending review; not captured.

### 10.7 Placeholders and readings (lane SJ R3, R9)

| name | what it stands for | settled by |
|---|---|---|
| `MAP_ACTION_TCM_CAPTION_READING` (`viewer/src/mapActions.ts`; reading, pending review) | A tcm action's caption, and the NODEACTION root's label, is the map's `mission.rdr` `Tcm` `NODEACTION_ROOTNAME` (0x436500 taken to be it); none without it. Supersedes the "none" of research 87's row | the writer of 0x436500 read, or SUJO-RADIO-r0004's reviewed read |
| `ACTION_TEAM_GATE_READING` (`viewer/src/mapActions.ts`; reading, pending review) | The press runs nothing, the prompt greys and reads UNAVAILABLE, and a NODEACTION row is disabled, when the record's mask and the player's team word share no bit (`FUN_00592d50` D:L452008, `FUN_0021f210` D:L73955-73959, `FUN_00220350` D:L74401-74403, `FUN_0022ef10` D:L81201) | a capture of a Terrorist at a SEAL radio, and the room's half (10.5) |
| `ACTION_TEAM_SWAP_PLACEHOLDER` (`viewer/src/mapActions.ts`) | The mask is folded unswapped: the side-swap flag `DAT_004412d8` that swaps bits 0 and 8 online (D:L157409-157417) is not read for a port match | the flag's writers read, or a capture after a side swap at a radio |
| `TCM_ROW_TYPE_PLACEHOLDER` (`viewer/src/mapActions.ts`) | A tcm row of type 4 (MPBOMB) or 6 (SATCHEL) is refused: `FUN_00594350`'s branches for them (D:L452707-452733) are not read; no disc tcm record is of either type | `FUN_00594480` and the satchel branch read, should one appear |
| `NODEACTION_HELP_PLACEHOLDER` (`viewer/src/tauntMenu.ts`, `tauntLayout.ts`) | The NODEACTION root's and rows' help line is drawn as their label: the fill writes the label into both texts (D:L83662-83663, D:L84501-84504) and which one the help bar draws is not traced | the widget at `+0x69c` traced, or a capture of the menu's help line at a radio |
| `RADIO_ASK_KEPT_READING` (`viewer/src/tauntMenu.ts`; reading, pending review) | The tcm press's ask is kept through every frame its reader does not run -- the menu open, a close hold or the shared timer, another screen over the menu, the round's screens, a dropped connection -- since its bit (`DAT_004365dc` 0x4) is set only by the press (`FUN_00592d50` D:L452014) and cleared only by the reader (`FUN_002359a0` D:L84265), which runs only idle with the timers out (`FUN_002360d0` D:L84402-84417). Cleared besides at the match's end (the part disposed, the map's data dropped): the port's own housekeeping, no original. The arming term `DAT_004130b0` (D:L84212-84222) is not modelled (10.6) | a capture of a radio pressed with a screen over the menu (or at a round's end), the menu's opening read after it |
| `TCM_DISABLED_ROW_SOUND_PLACEHOLDER` (`viewer/src/tauntMenu.ts`) | Silent: a disabled row chosen plays `FUN_005ead70` on the object `DAT_00413008` names (D:L81241-81245); the port draws no disabled row, so nothing reaches it | the object read, or a capture of a disabled row chosen by name |

### 10.8 Placeholders and readings (lane SJ room half: R1, R2, R4, R5, R8)

| name | what it stands for | settled by |
|---|---|---|
| `CALL_PLACE_POSITION_READING` (`viewer/src/worldState.ts`; reading, pending review) | A `CALL_ANIMATION` with flag 8 walks its place node's parent chain into a world position (`FUN_00310980` D:L212141-212148, `FUN_00308640`) and hands it as a type-5 context entry (`FUN_0025d5c0` D:L107620-107646); a `FIRE_WEAPON` with flag 2 adds it to its offset (`FUN_0025ccb0` D:L107210-107228) before a node, if one resolves, carries it (D:L107229-107233). A callee's -7 is the run's `+0x3c`, else its own root (`FUN_0026f4e0` D:L118163-118176): the place is never the callee's root. Replaces the closed #848's root-at-the-place reading of the same calls. The disc's air strikes do not take this path: their `FIRE_WEAPON` carries no flag 2 (`CALL_PLACE_ROOT_FIRE_READING` holds their rounds) | a disc `FIRE_WEAPON` with flag 2 called with a place, measured running |
| `CALL_PLACE_OFFSET_PLACEHOLDER` (was `viewer/src/worldState.ts`) | The walk started at the place node's origin: a call's flag 0x10 start vector (D:L107622-107627) and flag 0x20 added vector (D:L107631-107636) were not decoded | resolved 2026-12-14 (the final read's F1, 10.13): the vector at the command offset the u16 at +0xc names is decoded (`@s2u/scene` `EffectOp` `call` `from` with flag 8 and 0x10, `plus` with 0x20) and applied (`WorldState.callPoint`: the place's world matrix carries `from`, then `plus` is added), for the world's calls only -- the page's own effect player still ignores a nested call's place and vector (LATER 2614). The strikes carry flag 8 alone; every base's `fire_explode_med` carries 0x18 with (0,10,0), (0,12,0) or (0,15,0), and one of Crossroads' demo-site fires (0,30,0) |
| `NODE_REF_SEARCH_3_READING` (`viewer/src/mapMeta.ts`; reading, pending review) | A saved reference of search 3 (the radios' `radio_call_1/2`) is placed as search 0's world lookup: the resolver tries beneath the run's root, then `FUN_00269230` with the search, whose search 3 is search 0's world-tree stage without its global fallbacks (`FUN_0026f4e0` D:L118188-118230; `FUN_00269230` D:L114368-114412); the save reads the resolved slot (`FUN_0026b5e0` D:L115740-115750). Searches 2 and 4 stay unplaced | a box run of the next-round test, and a capture of the radios after a round's reset |
| `CALL_PLACE_ROOT_FIRE_READING` (`viewer/src/worldState.ts`; proven for the captured rounds, the mechanism in the code not read) | A `FIRE_WEAPON` at ROOT (-7) with no flag 2 and no offset, in a program with no root (`Anim_Params` root 0), run by a `CALL_ANIMATION` with a place (flag 8), goes off at the place's world position (the run's type-5 `position`). Proven by the capture SUJO-STRIKE-r0004 (the original running, r0004; PCSX2, PINE, 0 missed ticks; 7 Whiskey and 2 Foxtrot runs, the ticks from the pick the same in each): MP61's `knockdown_everything`, called from `destroy_strike_1/2`, born at astrike1 (375.00, 52.00, 1413.79) at +604 ticks; at astrike2_1 (906.22, 42.35, 1901.11) and the pigeon coop (914.56, 67.24, 1807.51) at +543; at astrike2_2 (984.74, 63.16, 1739.07) at +604 -- weapon `exploding_fuel`, ammo `explosive_stuff`, each going off on the spot (its pool slot freed 5 ticks later); nothing in the scene changes at a +604 round. Held to that shape in the port; every other `FIRE_WEAPON` is as it was. Not captured: a body's health near a round | the weapon's fire as `FUN_0025ccb0` calls it (D:L107310) read for where a round with no position goes |
| `CALL_START_FRAME_READING` (`viewer/src/worldState.ts`; the lead measured against the capture, its cause not read) | A `CALL_ANIMATION` starts its callee in the tick it is called (`runProgram`'s `update(0)`: the timeless head at once). Against SUJO-STRIKE-r0004 the room's MP61 strike is 2 to 3 frames early: access2 at 18.02 s against +543 ticks (18.10 s), the rounds about 20.03 s against +604 (20.13 s), the waits agreeing (540, 600 frames). A start deferred to the next frame's update (research 89), one frame a call, would explain three frames of +543 and four of +604, not the fourth of +543; the original's start rule, read since (10.10), gives no such delay: a callee starts and takes its first step in its caller's frame, and a fixed three-frame delay from the Cross on the row to the row's program fits both numbers. `airstrikeRadios.devdisc.test.ts`'s windows (17.5, 19.5, 24 s) cannot see the lead: exact timing parity is NOT established. The correction stays LATER (LATER 2447 on this branch; agent/next's LATER 2449): it moves every map's calls | the call's start, read (10.10); then `FUN_002360d0`'s pick path read for the frames between the Cross and `FUN_0022f000`, or SUJO-STRIKE-r0004 read to the tick (10.10), and the room against the capture's +543/+604 to the frame, with a census of the calls it moves |
| `CALL_FREE_INSTANCE_READING` (`viewer/src/worldState.ts` `instanceFree`; proven for the captured strikes, every other map a reading, pending review) | A `CALL_ANIMATION` starts its callee only on a free instance: none while it runs unless its `Anim_Params` flags carry the copy bit 0x80, then under `(flags & 0x7ffff) >> 13` live copies, 0 no limit (`FUN_00270ef0` D:L119142-119216; research 89, 106; 10.3). SUJO-STRIKE-r0004: Whiskey re-picked at +5 s and +17 s, one round, one change of access2. It reaches every map's calls (LATER 2441); `viewer/test/zzSujoCensus.devdisc.test.ts` prints each callee's copy bit on every map | a capture of a second call of a running callee on another map (a door's or a debris program's), read against the census |
| `STRIKE_POINT_PLACEHOLDER` (no constant) | was: MP61's strike blast points, not pinned | resolved 2026-12-11 by SUJO-STRIKE-r0004: the four points above, held by `airstrikeRadios.devdisc.test.ts` within 0.01 u |
| `BREACH_POINT_HOST_ADAPTATION` (`match/src/room.ts` `breachPoint`; `game.ts` `hostSeat`; an adaptation, no original for its last part) | The breach's point (an action a called program executes: MP61's and MP82's Whiskey) goes to the lobby's host, as the original gives it to its host's own player (10.15); a host not in the match on a side gives it to nobody | the first part: a second capture with a joined caller, the host's score read at the breach |
| `CALLED_ROUND_OWNER_READING` (`match/src/room.ts`; was `STRIKE_ROUND_OWNER_PLACEHOLDER`, "no one's", until 2026-12-22) | Whose a round is when a called program fires it: the caller's when every `CALL_ANIMATION` from his press to the round has flag bit 0 (the context copied, its type 9 too: `FUN_0025d5c0` D:L107577-107593), else each victim's own (10.15). Proven for MP61's Whiskey and an enemy by J2-SUJO-1 (n = 1); the rest a reading, pending review | a capture of Foxtrot at astrike2_1 (own) and at astrike2_2 (the caller's); a team-mate's and the caller's own death on Whiskey are measured (10.15) |

How the strike's round was read before the capture (history; LANE SJ-CARRY rounds 2-3). The lane's position reading
expected a flag 2 on the round; the disc's command has none (byte +4 = 0), so it gave no point. The closed #848 took
the place for the callee's instance; by the code that slot is filled only from the callee's own root. A translate of
-7 (flags 2) moving a root there needs a node -7 to name, which a rootless callee lacks. By its own reading the code
handed such a round a zero position (`FUN_0025ccb0` D:L107191-107193, D:L107235-107245), but the capture shows it born
at the place: the code's path to the place stays unread, and the rule stands at the level the capture gives it.

### 10.9 Enowapi's strikes, the page's explosion, a late joiner, #848's remains (lane SUJO-FINISH, 2026-12-14)

A reading, pending review, by an author who wrote the tests below and changed no game code. Dev-disc tests of the room
and of the page's records; nothing rendered, nothing captured.

- **MP62 Enowapi in the room** (`match/test/airstrikeRadios.devdisc.test.ts`, its MP62 block): one radio, two tcm
  SWITCH rows with team 0 (AIRSTRIKE ON DELTA, AIRSTRIKE ON ECHO), no `one_shot`. At agent/next 752917403e a Terrorist
  is refused ('team'); the SEAL's Delta fires one round at (1329.6, 278.6, 1394.7) and turns `radio_call_1` off; Echo
  fires two, at (1667.8, 277.7, 1890.5) and (1920.0, 225.5, 1779.7), and turns `radio_call_2` and `wall_strike` off;
  the next round gives all back and both rows are taken again. The points come out of the decoded calls
  (`strikePoints`, `CALL_PLACE_ROOT_FIRE_READING`) and equal the closed #848's own room's numbers (69af599de6's table)
  to a decimal: two derivations, one of them by #848's superseded mechanism, agree; none is a capture. A body on the
  floor under Delta's point is hurt (the ammo record's 8 and 150 u, as on MP61); the presser was credited nothing
  then; since 2026-12-22 the kill is his (`CALLED_ROUND_OWNER_READING`, 10.15). It held before the tests were written: no code changed.
- **The page draws the strike's explosion**: the room names its round by the arsenal's spelling of `exploding_fuel`
  (`Room.sceneWeapon`) in its `sceneRound`; the page's `netPage` hands that to `matchThrow`'s `grenade.fireScene`,
  which finds the round among `KitTable.rounds` (by item name) and explodes it with the record's own effect at the
  point (`viewer/test/strikeRoundPage.test.ts`, on the disc's kit table). v0.4.42's known issue ('the air strike's
  explosions do not go off yet') is false at agent/next and at the tag v0.4.42 by these tests and the source
  (`worldState.ts` and `room.ts` are the same at both); no browser run has looked at it.
- **#848's three commits, read against the original** (LATER 1861). 19cba3467e (Bitter Jungle's bomb) is on agent/next
  as 7a706f9d90, the same file. 4b665c478d (`GATE_VOICE_ADAPTATION`, a sound-only rerun of the lever program) is
  superseded: LATER 307 was built as the original (gate-lever e0b174ac41). 69af599de6 is carried by lane SJ where it
  is the original's -- the team gate (`ACTION_TEAM_GATE_READING`, `FUN_00592d50` D:L452003-452011; H530's capture
  agrees), the radios placed back each round (as `NODE_REF_SEARCH_3_READING`), the `helo` prompt and the CALL
  AIRSTRIKE caption (`MAP_ACTION_TCM_CAPTION_READING`) -- and not carried where it is not: (1) the pick by the node
  under the reticle (its PR body's 'the page offers whichever node is under the reticle'): the original opens the
  command menu on a CALL AIRSTRIKE root with a row per strike (`FUN_002359a0` D:L84223-84265, `FUN_00236260`
  D:L84483-84512; SUJO-RADIO-r0004), as `viewer/src/tauntMenu.ts` `openNodeAction` does; (2)
  `CALL_PLACE_INSTANCE_READING` (69af599de6's `worldState.ts` `callAnimation`, the place made the rootless callee's
  root): by the code the place is never a callee's root (`FUN_0026f4e0` D:L118163-118176; 10.8's history paragraph),
  replaced by `CALL_PLACE_ROOT_FIRE_READING`; (3) its test's once-a-round refusal of a second press (69af599de6's
  `airstrikeRadios.devdisc.test.ts` line 187, 'once a round: used'): the radio records carry no `one_shot`, so a row
  is taken again once its program has ended (`FUN_002b46f0` D:L156872-156888), as SUJO-STRIKE-r0004 saw. Nothing else
  of #848 is owed to the tree.
- **A late joiner after a strike** (lane SJ card R7; `airstrikeRadios.devdisc.test.ts`, its late-joiner case): after
  Whiskey and Foxtrot have run, a third seat's welcome (`env`, the room's world whole: `WorldState.wireAll`;
  `sceneDead`) laid silently on a page world built as `viewer/src/matchWorld.ts` builds it (autostarts on,
  `applyInitial`) through `applySnapshotWorld` and `applySceneDeath` gives the room's node states exactly: access2
  open (`whats_left` on, `good_parts` off), the coop wrecked, `ladder_astrike2` and both radios off. The joiner sees
  the strike's end state, not its flight or its rounds, as the original's join replays only its non-zero valves
  (`JOIN_SILENT_READING`, `FUN_002b4440` D:L156767, research 92 s1). It held before the test was written: no code
  changed. Not covered: a joiner during the strike's 18-20 s wait (whether the page then runs the rest of the program,
  or only takes its end state from later snapshots) -- the room's snapshots carry the state, the page runs no world
  program it did not start.
- **What would settle Enowapi**: a capture of MP62's Delta and Echo on the original, as SUJO-STRIKE-r0004 for Sujo --
  each round's birth point and tick from the pick, what `wall_strike` does and when, and a second player's health on a
  round's point (that last settles the body for both maps).

### 10.10 Where the strike's 2-3 frame lead comes from: two readings that fit (lane SUJO-FINISH, 2026-12-14; LATER 2449)

A reading, pending review; no code changed, nothing measured. `CALL_START_FRAME_READING` (10.8) records the room's
MP61 strike 2 to 3 frames ahead of SUJO-STRIKE-r0004 (access2 at 18.02 s against +543 ticks, the rounds about 20.03 s
against +604, the WAITs agreeing at 540 and 600 frames) and LATER 2449 proposed one frame of delay at each called
program's start (three starts before access2, four before the rounds). The start rule, now read, does not give that
delay:

- `CZAnim::Activate` (`FUN_002734b0` D:L120715-120801) takes a free instance (`FUN_00270ef0`), sets its state 2, runs
  its activation sequence as one step when it has one (`FUN_0026d870` D:L117101-117127), and joins the instance's tick
  to the scheduler (`FUN_0034e6b0`, its insertion D:L248823-248846: before the first task of a greater priority, after
  every equal one).
- Every world animation carries priority 3 (research 106 section 2), so a callee started inside a running program's
  tick joins the end of the list, and the scheduler's walk (`FUN_0034e070` D:L248531-248567), following the links,
  reaches it in the same frame.
- The instance's tick (`FUN_00270220` D:L118623-118662) starts a state-2 instance's sequences (`FUN_0026ae20`,
  D:L118636-118637) and in that same call steps each with the frame's delta (D:L118639-118648): the callee's first
  WAIT has one frame's time in the frame of its call.

So by the code a chain of calls costs no frame per start, and the port's start in the tick of the call (`runProgram`'s
`update(0)`, its delta from the next tick) would if anything be a frame LATE per call, not early. The lead must come
from elsewhere. A reading that fits both numbers: a fixed delay of three frames between the Cross on the row and the
row's own program starting (the command menu's pick, its flash and close, then the stored action run by `FUN_0022f000`
through `FUN_002b44e0`; the menu's states in `FUN_002360d0` are NOT read for it) -- 3 + 540 = 543 -- and the round
born a frame after its `FIRE_WEAPON` -- 3 + 600 + 1 = 604. LATER 2449's per-start reading fits the numbers too but not
the code read above. Neither is settled; nothing is mended (it would move every map's calls or every radio's pick, and
a golden could move).

What settles it: SUJO-STRIKE-r0004's own frames, or a new run of Whiskey, read to the tick for the Cross on the row,
the first frame `radio_call_1` is off (the row's own program, `airstrike_anim_1`, turns it off at its start),
access2's change, and the round's birth: the first gap is the pick-to-start delay, the rest the programs' own time.
And `FUN_002360d0`'s pick path read for the frames between the Cross and `FUN_0022f000`.

### 10.11 The PERIMETER BREACHED watchers (lane SUJO-FINISH, 2026-12-14; LATER 2303)

A reading off the disc, pending review (decoded data through the repository's readers; nothing captured). Each breach
map's `objectives` (MZANIM.ZAR, `parseAnimSets` and `decodeEffectProgram`) holds one watcher a barrier: MP61
`music1`..`music6` on `set_access1`..`set_access6`, MP62 and MP73 `music1`..`music3` on `set_access1`..`set_access3`;
no other of the 22 maps has a sequence of the shape. Each is started with the animation (activation 1), loops while
its valve is 0 (a WHILE with the one condition `valve == 0`, operation 2, and an empty body), then plays a voice
(`^PH_0031`, `^PH_0032`, `^PH_0033`; MP61's `music4`..`music6` reuse `^PH_0033`), a music cue in the slot
(`MUS_MP_BREACH_1`..`3`, flags 0x880; MP61's 4..6 reuse 1..3) and the line PERIMETER BREACHED at scale 0.7, and stops
itself: once a round, on every console. `start`, `bomb_timer` and `breach_success` stop all of them, each only inside a
branch that decides the round -- but not always at the decision (corrected 2026-12-14 by the lane's second builder after
the review of record's (1); *was*: "every path that decides a breach round ... so none sounds once the round is
decided"). Read off the disc through the same readers (offsets within `Seq_Data`, op indices within the decoded
sequence, QUAD_ALIGN aside; MP62 and MP73 share their offsets), all three sequences started with the animation
(activation 1). How the offsets were had: `parseAnimSets` keeps each command's byte offset in `Seq_Data`
(`ZAnimCommand.offset`, `packages/scene/src/zanim.ts`); a throwaway probe (never committed) walked each sequence's
commands, QUAD_ALIGN aside, beside `decodeEffectOp` of each, so an offset and an op index name the same command. The
committed tests pin the ops and the delays, not the offsets.

- `start`: WAIT 5, the intro, WAIT 10, then its loop's elimination branches. The three Terrorists-eliminated branches
  (MP61 @576, @840, @1104) write `mp_winner = 0` (@664, @928, @1192) and stop the watchers with no WAIT between
  (@776-@816, @1040-@1080, @1304-@1344): at the decision. The SEALs-eliminated branches (MP61 @1368, @1504, @1640) stop
  none; they end on `mp_winner = 8` (@1488, @1624, @1768), with no WAIT before it.
- `breach_success`: a gate, `WHILE mp_winner != 8` and an empty body (MP61 @6532-@6556, MP62/MP73 @5944-@5968), then
  the watchers' stops at its head (MP61 @6564-@6604, ops 2-7; MP62 @5976-@5992; MP73 @5984-@6000, after its stop of
  `switch_timer`), before its WAIT 2. `mp_winner = 8` comes from the SEALs-eliminated branches, `mission_timer` at 00:00
  (MP61 @6488, right after its gate) and `defuse`'s Terrorist branches -- each of these at once but the defuse.
- `bomb_timer`: a forever loop whose every branch waits on `mp_bomb == 5` (the detonation; `switch_timer`'s
  `CALL_SEQUENCE bomb_timer` at the plant, MP61 @3556, starts nothing new while it runs, `FUN_00269b00` D:L114714-114760).
  Its SEAL-bomb branches (MP61 @4024, @4300, @4576) write `mp_winner = 0` (@4120, op 4) then post their lines, **WAIT 2**
  (@4192, op 8), cue the win music, and only then stop the watchers (@4236-@4276, ops 10-15; MP62/MP73 @4048, @4120,
  @4164-@4180, ops 4, 8, 10-12). Its Terrorist-bomb branches (MP61 @4852, @5072, @5292; unreachable here, no Terrorist
  plant) stop none and write `mp_winner = 8` at their head (@4932), so `breach_success` stops the watchers at once.
- `defuse` (activation 2, called at the plant): its defenders' branches (`bomb_owner == 2`, MP61 @2632, @2836, @3040)
  post ^PH_0003 and BOMB DEFUSED, **WAIT 3** (@2768, op 45), cue the music, then write `mp_winner = 8` (@2812, op 47),
  which releases `breach_success`: the watchers stop 3 s after the defuse. Its SEAL branches (a Terrorist bomb,
  unreachable) stop none and never write 8.
- `switch_timer` (the plant) stops none.

So the watchers are never stopped before the round is decided, and every decision but two stops them at once; a SEAL
detonation stops them 2 s on and the defenders' defuse 3 s on, and a valve that turns non-zero inside that interval
plays its watcher on the original. A `STOP_SEQUENCE` stops the named sequence in its own step (`FUN_0025d230`
D:L107336-107338; r0004 `FUN_0025f1a0` D4:L114567-114571, the review of record's cite), and each tick steps the
sequences in the program's file order (`FUN_00270220` D:L118639-118647; research 106). Codex's (1), 2026-12-14:
that order decides which side of the stop's own tick a watcher falls. On all three maps it is `game_over`, `start`,
`defuse`, `switch_timer`, `bomb_drop`, `bomb_pickup`, `bomb_timer`, the watchers, `mission_timer`, `breach_success`,
`success`, `failure`. So `start`'s stops (a SEAL elimination) and `bomb_timer`'s (2 s after a SEAL detonation) act
before the watchers' turn on their tick, and a valve turned on that tick does not play. `breach_success` steps after
the watchers. On the tick its gate opens (a Terrorist elimination; the time-out; the defenders' defuse, 3 s on; the
unreachable Terrorist detonation), the watchers have had their turn and a valve turned on that tick still plays. The
port carries each stop as `{ after, turn }` (`PerimeterStop`: `afterBomb`, `afterDecision`; `stopOf`), and the round
audio compares `>=` for a stop before the watchers' turn and `>` for one after. Codex C85 (1): the comparison is made
on the room's simulation tick when both are in hand, not the render's clock. A breach carries the tick of the snapshot
that laid it (the world's `changed` hook, `NetClient.heardTick`). A decision carries the tick of the snapshot after the
newest in hand: the room broadcasts a tick's events before its snapshot (`Room.stepRoom`), one snapshot every
`TICK_HZ / SNAPSHOT_HZ` ticks. Both are therefore quantised to the snapshot that first reflects them
(`PERIMETER_TICK_QUANTUM_READING`): a decision on an odd tick and a breach in the same two-tick interval past the stop
can be misjudged by one tick, either way. On the page clock alone, the old fallback, a breach on the stop's own tick was
lost once the frame came after the deadline. The replay page (the delta review's F1): `ReplayClient.heardTick` names no
snapshot, so the replay dates both off its recording instead (`ReplayClient.perimeterTick`: the first recorded snapshot
at or after the record being told, or at a folded welcome's `decidedTick`), by the same rule; `heardTick` stays null
for its other readers.

- Built (`viewer/src/perimeterCues.ts`, `viewer/src/roundAudio.ts` `setPerimeter`, `perimeter` and `perimeterStopped`;
  `viewer/test/perimeterCues.test.ts`): the watchers derived by that shape from any map's `objectives`, each with its
  `afterBomb` -- the seconds from a bomb result to its stop, by the result, the side and the local team, as the stoppers
  run (`stopAfter`: the branch the valves take, its WAITs, a `STOP_SEQUENCE` of the watcher, a write that releases a
  gated stopper, a `CALL_SEQUENCE` of a stopper) -- and the round audio playing a watcher's steps once a round, none once
  its stoppers have stopped it: not before the decision; `afterBomb` on after a bomb result; at once at any other
  decision. The round's closure and its breached valves are the round's own: the screens' stop-all (`RoundAudio.reset`,
  `matchSound.ts`'s first screen frame) keeps them until the next `roundStart` (the review's (4)). Pinned on the dev disc
  (`viewer/test/perimeterCues.devdisc.test.ts`): every watcher's `afterBomb` on the three maps (detonated by the SEALs 2,
  by the Terrorists 0; defused by the Terrorists 3, by the SEALs never) and `stopAfter` 0 for `start`'s eliminations and
  `mission_timer`, never for `switch_timer`.
- Loaded (the review's (2), 2026-12-14): `viewer/src/soundData.ts` reads the round's streams by `cueNames(roundCues)`
  alone and `GameAudio` plays no stream it was not handed (`audio.ts` `streamFor`: 'unknown'); `cueNames` now takes the
  watchers' steps, so the six streams (`^PH_0031`..`^PH_0033`, `MUS_MP_BREACH_1`..`3`) are decoded with the map (the
  dev-disc file loads each map through `soundFromDisc`, the worker's call). Nothing else gates them: the blocks the map
  loads hold them (`missionSoundBlocks`; nothing named in `missing`), and the load reads every wanted name, with no cap.
- Wired into the page (the controller's claim R2544 (6); rebuilt for the review's (3), 2026-12-14): the watchers follow
  their valves, not a death. The page holds no action valve (its runs of the room's programs are presentation, PF.R26),
  so `viewer/src/perimeterCues.ts` `PerimeterValves` reads each off the nodes the room's world lays on the page's
  (`PERIMETER_VALVE_NODES_READING`, 10.12): whatever sets a `set_accessN` runs the action of that valve, whose
  `destroy_accessN` does, in one step, `IF` its context valve `== 0`: `CALL_SEQUENCE access_destroy` (its head turns
  `good_parts` and `di_good` off and `whats_left` on), then the context valve `= 1` (decoded on MP61, MP62 and MP73
  alike). No other program on the three maps turns those nodes (`perimeterCues.devdisc.test.ts`, every program's
  `active` commands placed: only each action's own `destroy_accessN`, however it is reached -- a death's
  `EXECUTE_ACTION`, Whiskey's, or `destroy_strike_1`'s plain `CALL_ANIMATION` of it in the same step), so the nodes stand
  for the valve alone. `viewer/src/netPage.ts` polls it once a frame and hands each valve made non-zero to the round
  audio; a welcome takes the world as it stands, silently, at the welcome itself (Codex's (3): the client lays the
  welcome's environment before its listeners hear it, so a breach heard after it and before the next frame is a change),
  -- against the welcome's own environment when it names one. A LOBBY ADOPTION IS THE JOIN (Codex C85b, the hub
  reviewer's third delta (B); the coordinator's ruling, a choice between readings logged for the owner, which reverses
  the adoption half of C85 (3)'s fix 224b79e55c). The front end's match page takes over its lobby's client
  (`viewer/src/matchMount.ts` `join`), which heard the room through the page's whole map load: empty at a match's launch
  (the room holds round 1 for the loads), the round in play for a late joiner. Built: what stood when the page took the
  client over is the joiner's and silent (`PERIMETER_JOINER_PLACEHOLDER`): the valve view's baseline is the world as
  adopted; a decision the kept events replay is dated by its own tick where the wire gives one (a detonation's
  `detonateTick`; a defuse's from the held score, as a rejoin's), else as before the adoption (its watchers' window
  judged from when it happened). Not built, the other reading (C85 (3)'s): the welcome is the join, and a breach the
  lobby heard after it plays at the adoption. It announced every barrier that fell during a late joiner's load at its
  first frame, however long before (50 s in the reviewer's case), and dated the load's decisions at the adoption, so a
  barrier past a defuse's 3 s window was announced too: a cue wrongly played. Played right it would need each kept
  snapshot's environment with its tick, and the not-late rule would then drop what had passed by the adoption. What
  settles which: a capture of a console joining MP61 late, during a round in which a barrier falls while it loads
  (whether it posts the line and plays the music on arrival). The coordinator's R2749 completes it: THE ADOPTION IS THE
  WELCOME (`JOINER_KEPT_PRESENTATION_READING`, `viewer/src/net/keptEvents.ts`): every kept event folds into state and
  presents nothing, not only the watchers -- a kept action's presentation run (MP61's Whiskey or Foxtrot radio: its
  voices, `.JET_FLYBY`, `law_impact`) is not started, its use folded; a kept result's, plant's or intro's cue is not
  scheduled. Three doors: the mount's deferred replay, NetPage's constructor replay, the Xbox lite page's runtime
  (H539). The other reading (each kept cue from its own tick) and what settles it (a console joining during a radio
  strike, during a bomb's result hold, during a plant's fuse, after a pickup): research 101's row; a valve heard before the map's
  sound data is held and taken from its moment once the cues come, as a late intro is (`LATE_STREAM_DATA_READING`):
  its watcher spent for the round, a step still to come played at its moment, a step whose moment has passed not played
  (the delta review's item 2: it had been played up to `UNLOCK_RETRY_PLACEHOLDER`'s 5 s late, the audio unlock's
  retry window, which is not this reading); and reopens the watchers for the round it names
  (`RoundAudio.perimeterWelcome`, the fresh reviewer's F1: a rejoin after a dropped connection and a replay seek reset the
  round audio and then hear only a welcome, never a `roundStart`; a welcome into a decided hold closes them again through
  `markDecided`). The results screen's stop-all, with no welcome, keeps them closed. Only an accepted snapshot changes the page's world (`./net/client` `takeEnv`
  drops an older round's), so a stale `sceneDeath` -- which the client refuses but still hands its listeners -- plays
  nothing, and neither does any told death by itself. MP61's Whiskey strike (`destroy_strike_1` / `hitgate`, after its
  WAIT 18) executes `set_access2` with no death of access2: on the original it plays `music2`, and now on the page (on
  MP61's own `WorldState` the view names `set_access2` in the step the room's valve turns, 18.0 s after the program's
  start). `viewer/test/netPagePerimeter.test.ts` holds the page's path on a fake room and world.
- The death-to-watcher link on the disc (the review's F2): every watcher's valve is executed, spelled exactly as the
  watcher spells it, by a placed destructible's death and carried by an action of the map, except MP62's `music3`:
  MP62 places access1 and access2 only (access3..6 are unplaced `Anim_Health` records) and its actions carry
  `set_access1` and `set_access2` alone, so `music3` waits on a valve nothing on the map can set -- dead data, on the
  original too. No placed death executes a `set_accessN` no watcher waits on. The original matches both hops by name
  byte for byte (`FUN_002b4e80` D:L157219-157226, the action by its valve; `FUN_00351ef0` D:L251006-251014, the valve by
  name; both through `FUN_00198f18`, research 104 R104.4), so the port keys the watchers by the exact spelling; no
  spelling on the three maps differs in case. Other executors of a watcher's valve: MP61's `destroy_strike_1` /
  `hitgate` (`set_access2`, above) and MP62's unplaced `access3` (never dies).
- Not settled: a late joiner (`PERIMETER_JOINER_PLACEHOLDER`, 10.12). The original replays a joiner's
  non-zero valves (`FUN_002b4440` D:L156767, research 92 s1); whether its watcher then plays the breach of a perimeter
  that fell before the join is not traced. The port's welcome lays the round's world silently (`JOIN_SILENT_READING`)
  and the valve view takes it as its baseline, so the joiner hears none. A lobby adoption is such a join (Codex C85b, the
  coordinator's ruling): its baseline is the world as adopted. Not built: the alternate (lightweight) page's
  own event dispatch (`walkingMatch.ts`) plays no watcher (a LATER row).
- What settles the timing and the join: a capture on two consoles of a barrier falling (MP61 access1 by C4): the frame
  of the barrier's death, the voice, the music and the line, on both consoles; a barrier falling within 2 s of a SEAL
  detonation and within 3 s of a defuse; Whiskey's strike with access2 standing; then a third console joining after it.

### 10.13 The rendered round's strike findings (lane SUJO-FINISH's second builder, 2026-12-14)

A reading off the disc (decoded through the repository's readers; MP61 unless said), pending review; dev-disc tests in
`viewer/test/sujoStrikes.devdisc.test.ts`; nothing captured. A rendered round on a real GPU (the test room and a
two-page room on MP61, at de16134248) reported three things.

**(1) Whiskey's strike drew and sounded no effect.** The disc authors one for it. `airstrike_anim_1` turns its own call
node off and calls `f18_airstrike_1`; that calls `destroy_strike_1` at once, then WAITs 5, calls `radio_inbound` and
invalidates itself; its `jetsound` sequence plays `.JET_FLYBY` at 14 s. `destroy_strike_1` has two sequences:
- `hitgate`: WAIT 18, `law_impact` called with place 2 (`access2`), `EXECUTE_ACTION set_access2`, `destroy_access2`
  called;
- `hitroof`: WAIT 20, `knockdown_everything` (one `FIRE_WEAPON exploding_fuel` / `explosive_stuff` at ROOT) and
  `law_impact` both called with place 1 (`astrike1`), WAIT 2, `radio_completion`.

Foxtrot's `destroy_strike_2` has the same shape at `astrike2_1` and `pigeon_coop` (18 s) and `astrike2_2` (20 s).
MP62's Delta calls `law_impact` at `astrike1` (16 s), Echo at `astrike2_1` (18 s) and `astrike2_2` (20 s). The room's
world fires every one of the rounds at its place (pinned: Whiskey's at `astrike1`, 375.00, 52.00, 1413.79, at 20 s,
SUJO-STRIKE-r0004's point). The page drew the common effect a program calls (`law_impact` is not in the mission set) at
the CALLING program's root's polygons (`matchWorld.ts` / `main.ts` `call` hook -> `WorldState.placeOf(root)`,
`COMMON_EFFECT_CALL_READING`). The call's place was ignored. Whiskey's and Delta's root, `astrike1`, is an empty locator
with no polygons, so nothing was drawn; Foxtrot's and Echo's roots (`ladder_astrike2`, `wall_strike`) have polygons, so
theirs were drawn at that model, not at their places. Mended at the root for every map: a call that carries a place
(flag 8) hands the hook the point the original's call computes (`CALL_PLACE_POSITION_READING`), and both pages draw the
effect there. That point is the place's world matrix applied to the call's flag-0x10 vector (else its origin), plus
its flag-0x20 vector (`FUN_0025d5c0` D:L107620-107646, `FUN_00310980`, `FUN_00309240`). The vector is the one at the
command offset the u16 at +0xc names, decoded since the final read's F1 (`EffectOp` `call` `from`, `plus`;
`WorldState.callPoint`). The retirement covers only the WORLD's calls (`WorldState`'s scene programs). The page's own
effect player (the effect runner's nested calls inside an effect, `viewer/src/effects.ts`) still ignores a nested
call's place and vector; MP2's pinned programs hold one with (0,5,0) (LATER 2614). Before that the page drew them at the
place's origin, 10 to 30 units low, and MP72's 30-up
demo fire was worse than under the old root rule. The final read measured the census on the 22 maps: 45 hook calls on
10 maps moved, every one onto a placed node.
- The strikes' effect calls carry flag 8 alone (MP61, MP62, and MP82's ladder strike at `airstrike1` and `access2`):
  their place's origin. (Their calls of the round's program carry 8 or 9: 10.15.)
- The bases' `fire_explode_med` (MP1, MP7, MP9, MP12, MP61, MP62, MP72, MP83) carry 0x18: 10, 12 or 15 units above
  `effect_point1` / `2` (MP61's terrorist base, pinned: five fires, 10, 10, 10, 12 and 15 up).
- Crossroads' demo sites (MP72) stand at `damage_point`, one of their two fires 30 above it (pinned).
- Desert Glory's truck (MP6) is at `gastank` (flag 8).
- Sandstorm (MP73): the page draws NO helicopter flash, before or after. Its `airstrike` program flies and fires only on
  the valve `setairstrike`, which a presentation run never sets (`worldState.ts`, the autostart note). MP73's base
  `effect_point`s are not placed, so its base fire falls back to the root, which has no polygons, and nothing is drawn,
  before or after. Curing either is a separate question, not folded in here.

The page's
missing Whiskey ROUND at 20 s is not reproduced here: the room fires it, and the page explodes a told round
(`viewer/test/strikeRoundPage.test.ts`). Its point is about 330 units from `access2`, where the rendered round was
watched. Whiskey picked first in a round, after a reset, plays the same (pinned); the two later Whiskey picks that started
nothing are not reproduced in the world (the room's dropped-action line for them is owed). In the same round, after a
Whiskey strike, a Whiskey re-pick strikes no second time: the original's rule, captured (10.3).

**(2) Two voice lines dropped as unknown at the strike calls.** `^PO_0270` and `^PO_0276` are the last of two
three-way picks: `radio_inbound` (5 s after `f18_airstrike_N` starts) plays `^PO_0268`, `^PO_0269` or `^PO_0270`, and
`radio_completion` (2 s after the last impact: 22 s; MP62 Delta's 18 s) plays `^PO_0274`, `^PO_0275` or `^PO_0276`,
each a SOUND on `radio_static` under `RANDOM_WEIGHT` 0.33 IFs. MP73's radio plays its own six from `^PO_0241`. The load
read streams only for the round cues, the taunts and the escortees, and `GameAudio` plays no stream it was not handed.
`viewer/src/soundData.ts` now also reads every stream (a `^` name) the map's own mission programs play, from the map's
own blocks, beside the taunts'. A name the round cues already read is not read twice. All six radio voices decode on
the three maps (pinned). Codex C85: loading was not enough. Both full pages (the test room's and the front end's match,
`./main` and `./matchMount`) hand a world program's SOUND to `mountSound`'s `sceneSound`, which searched the banks alone
and streamed only a Forge-lent name, so on an ordinary map the chosen voice was dropped. A name the map's stream table
holds streams (R124.3, `FUN_00342240` D:L241797-241904): `sceneSound` now sends it to `playStream`
(`GameAudio.hasStream`), on every map, on both full pages (`sceneStreamDispatch.test.ts`; end to end on MP61's disc data,
the world's SOUND at `radio_static` to the output's one stream start, `sceneRadio.devdisc.test.ts`). The Xbox
lightweight page too, since XP-LITE-KEPT (2026-12-15; the delta review's item 3): its own `sceneSound`
(`viewer/src/xboxPrototype/sound.ts`) streams such a name, the one-line mirror of `matchSound.ts`'s
(`xboxLiteSceneRadio.test.ts`, the same stream start as the full page's; reading, pending review). Unread
beside it: the radio SOUND's 0x200 slot mark, which `FUN_0026fd20` (D:L118430-118478) stops at the animation's end, for a
stream voice (the port plays the voice to its end), and the SOUND's volume flag, which `playStream` ignores (the radios
carry none). The world runs a non-autostart program's `RANDOM_WEIGHT` against a fixed 0.5
(`WorldState.sceneHost.random`), so the page always took the third line (`^PO_0270`, `^PO_0276`). The original draws
`rand() * 2^-31 <= p` per condition, each console its own (`FUN_0025dcf0` D:L107790-107791, `FUN_00197740` its rand).
Mended for a page's presentation run, which turns no node and sets no valve (PF.R26): it draws its own
(`WorldState.presentationRandom`), so the radio says any of its three lines. The room's runs keep the fixed 0.5,
named `WORLD_RANDOM_FIXED_READING` (10.12). Codex C85 (e): only a disc program's presentation draws its own. A Forge
script's run (`forge_*`) writes its own valves on the page (FORGE_SCRIPT_VALVE_ADAPTATION), so it takes the room's
draw. Independent draws remain only where the outcome is presentation alone: the radio lines, the MP1 and MP9
flying-part particles, and the smoulder's WAIT. Autostart draws (`autostartRandom`) are as before this lane.

**(3) A second strike in the same round is not offered.** The port matches the disc. Each strike's
`airstrike_anim_N` turns off only its own call node (`radio_call_N`, sequences `roff` and `control`) and sets only its
own context valve (`airstrike_vN`). Neither strike touches the other's node or valve. A row is enabled while the
player's current action is a tcm record and the row's own action is available (10.1 step 7; `FUN_0022ef10`
D:L81181-81211, `FUN_002b46f0` D:L156872-156888). The two call nodes each carry one polygon: adjacent quads of the
radio's panel (MP61 `radio_call_1` x 611.4-614.4, `radio_call_2` x 608.4-611.4, z about 451-452; MP62 the same shape).
The reticle names the action of the polygon it meets (the eye query skips an inactive node's polygons, `FUN_002d2890`
D:L174789-174792). So after Whiskey, aiming at `radio_call_2`'s half offers CALL AIRSTRIKE with both rows enabled, and
aiming at `radio_call_1`'s half meets nothing that is an action: no prompt, no root. After both strikes neither half
is on (10.3). The rendered round's six tries saw the second. Pinned (`sujoStrikes.devdisc.test.ts`).

### 10.12 Placeholders and readings (lane SUJO-FINISH: the PERIMETER BREACHED watchers)

**A late joiner's state, two ways in** (the coordinator's R2749 and his word on its limit of the fold;
`JOINER_KEPT_PRESENTATION_READING`, `viewer/src/net/keptEvents.ts`). A page welcomed directly takes the room's join state;
a page that adopts its lobby's connection folds the events the lobby kept. The fold runs from the lobby's welcome through the player's whole stay in the game's lobby (the lobby's host keeps
every event from its welcome to the launch, `GameLobbyHandOff.heard`, bounded by `LOBBY_HOST_EVENTS_ADAPTATION`: F3 (b)
of the review of 150cf52954). What each has that the other lacks:

| the welcome has, the fold lacks | the fold has, the welcome lacks |
|---|---|
| -- (the join envelope's `projectiles`, a live smoke or charge at its burst point and true age: the fold lays a kept throw by the room's own kept reports of it -- at the room's burst point when its burst was reported, else corrected at each kept owner update's frame and stepped on to the adoption -- F4 of the review of 150cf52954; only the frames after the last kept report of a hand grenade are the page's own stepping, and NO TIME bounds them (the second reader's (4) on row C85c, 2026-12-16; *was*: "at most 50 ms of flight", which the room's rule does not give): the room tells a hand grenade's position only when it has moved more than 5.0 since the last told position AND more than 50 ms have passed since that report, and its velocity only when it has changed by more than 0.1 since the last told velocity AND more than 50 ms have passed since that report (`room.ts` `ownerUpdates`, `GRENADE_SEND_POLICY_READING` {5, 0.1, 50 ms}), each of the two on its OWN clock and its own threshold -- the position's last told tick and the velocity's (`Flying.told`'s `posTick`, `velTick`), so one can be told without the other -- and each interval strict on the room's CREDITED clock (`serverClock`, `stepRoom`: a tick a step, or the wall time's when the loop fell behind; `now - posTick > 3` ticks), not on its step count. In a room keeping time (a tick credited a step) a report comes at the 4th step after the last at the earliest (66.7 ms at TICK_HZ 60); when a step credits more than a tick (the loop behind, or a stall's wall time: `server.ts` `loop` drops a stall past five periods and the room credits it at its next step), the first step whose credited clock stands more than 3 ticks past the last report tells it -- after a stall, the very next step: more than 50 ms of credited time after it, but possibly one step (line 10535's (3); *was*: "the 4th tick at the earliest ... later across a stall's credited wall time"). In free flight gravity changes the velocity by more than 0.1 within one interval, so a flying grenade's velocity is told at about every 4th step of a room keeping time (its position when it has also moved more than 5.0); one at rest is told its come-to-rest (the velocity's zero, under the same test) and then nothing, and one rolling or sliding slowly (under 0.1 of change and 5.0 of travel since the last report) is told nothing for as long as that lasts. What the rule bounds is the room's copy against its last report -- within 5.0 of its told position and 0.1 of its told velocity, but for the interval after a report -- not the page's stepping from it; the page steps the same shared code over the world as adopted. A LAUNCHED round (a grenade launcher's smoke or other round, a rocket) is not reported by the room (`ownerUpdates`: hand grenades only), so a kept one still takes the page's own stepping over the world as adopted to its true age -- the residual, bounded by the launcher's range (M6 of the third read). A PLACED charge (C4, the PMN, the claymore) is not reported either and needs none: it lies at rest where its event placed it; its kept age now runs its `Timer1` on, as the welcome's copy carries the room's fuse (the second reader's (4), 2026-12-16: *was* a fresh `Timer1` at the adoption, so a kept C4's page fallback behind the room's `detonate`, `C4_SERVER_DETONATE_GRACE_S_ADAPTATION`, went off its age late when the room's word was lost; the room's own word set it off on time either way; `test/keptThrows.test.ts`). Its kept age is the PAGE'S, not the room's (line 10535's (1), COST, named; the coordinator's (C), 2026-12-16: nothing on the wire): the page ages a kept event -- a plant heard during the load, and a kept welcome's charge from that welcome (`since`) -- by the ROOM'S STEP COUNT -- the ticks its snapshots and welcome carry (`Room.tick`; the receipt stamp `NetClient.heardTick`, the adoption's `NetPage.keptAt`; the stamps every `TICK_HZ / SNAPSHOT_HZ`th tick, so the count sits within that interval less one tick of the true steps), in whole game frames (`GrenadeCore.ageKept`) -- while the room runs the charge's `Timer1` on its CREDITED clock (`stepRoom`'s `serverClock`; `flyGrenades`' `flight.advance(creditStep / TICK_HZ)`). In a room keeping time the two agree within 1.5 game frames (the page's rounding to whole frames and the room accumulator's carry); across a stall of the room's loop they part by the stall's EXCESS -- its wall time less the at most five steps the loop runs in the callback after it (`server.ts` `loop`: `steps < 5`, then the rest dropped), which the credited clock counts and the step count never catches -- the page's kept fuse that much long. What a player meets: with the room's `detonate` lost, a kept C4 goes off by the page's own fallback late by about the stall; the room's own word sets it off on time. The same step count ages every kept welcome's projectile (`since`) and a kept launched round. Owed, not built: (A) the snapshot carries the credited clock beside its tick, the kept ages counted on it; (B) the 'joinState' request at the adoption (LATER 2664). Held as a cost from the real room's numbers by match `test/keptChargeStallCost.test.ts`. At BOTH kept doors -- a charge whose plant was heard during the load (`launchRemote`'s placed branch) and a charge at rest in a kept welcome (`hydrateLive`) -- the charge is brought its whole kept age on as a page that was there stepped its copy (`GrenadeCore.ageKept`: each game frame `holdOnlineC4`'s wait for the room's word, counted in game frames as an online page counts it, then `stepGrenade`'s timers at rest): one that went off on the way by itself -- its `Timer1`, then for an online C4 that wait -- is laid as nothing, as a direct welcome lays nothing of a charge the room removed; one adopted inside the wait keeps the wait it has spent, so its fallback goes off on the frame a page that was there showed it (with `Timer1` 6 s, the 209th frame, about 6.97 s); the live copy's blast frame itself is spent (line 10535's (2) and the re-read of f06fa23d72; `test/keptChargeExpired.test.ts`, with the disc's C4 `Timer2` 0.1 s, research 94). *Was*: a kept plant laid at rest and judged spent in seconds, its wait begun again at the first live step, its blast presented after the adoption; and a kept welcome's charge stepped at most `ceil(Timer2 / frame) + 1` frames past that welcome -- four for C4's 0.1 s -- so it kept nearly that welcome's fuse and blew after the adoption. *Was* before F4: stepped over the world as adopted, the room's burst point discarded) | the switches the room used this round (`WorldState.markUsed`; USED_SWITCH_PROMPT_ADAPTATION), and by reading a gate lever's turned handle |
| -- (each corpse at its age with its clip rule, the standing result: the fold lays a kept death at its age by the receipt stamp, the same rule, and a kept welcome's envelope -- its corpses, dead hostages, result clock and projectiles -- at the adoption's ages, F3 (a) of the review of 150cf52954) | -- |

The lasting cut is not built: an additive request on the same connection answered with the welcome's state
(`joinState`), a wire and room change for the owner (a LATER row); it would replace the fold and close the used switches
from the room's side.

**The returned room's welcome, field by field** (N1 of the fourth read of bbc1a44985; `viewer/src/gameLobbyHost.ts`
`returnedWelcome`). A player who sits in the game's lobby through a whole match keeps the welcome his lobby connection had;
at the room's return to its lobby (`match/src/room.ts` `returnToLobby`, in its order: `resetMatch`, the recorder's
match reset, `clearAir`, `resetTurrets` -- whose broadcasts of each held turret's release are the ONLY sends before the
bridge's view -- then `onMatchReturn`, the bridge's gameLobby view with `launched` false, then each seat's start spawn,
the voice ask, the score, the parks' leaves) the lobby host makes it the returned room's: the kept events folded in
first (the turrets' releases), then the keep reset. A field the return resets is set to its reset; one the room resets
only at the next round 1's start (`startRound`), which every launch's replay reaches before its adoption, is set to what
that start lays, or left for it to tell whole -- nothing of the finished match laid only to be undone in the same replay.

| welcome field | the room right after the return | the returned welcome |
|---|---|---|
| `turrets` | every occupant released (`resetTurrets`, before the view), rounds refilled, each gun where it was left | each turret named (the old welcome's and every kept `turret` event's) free, its last told gun yaw and pitch |
| `join` (projectiles, drops, result, corpses, ghosts) | nothing flying, no drops (`clearAir`), no result (`lastResult` null), every seat spawned at a start slot | the empty envelope |
| `phase`, `startTick`, `decided`, `ghost`, `ghostPlace` | 'waiting' (`state`), none outside 'waiting', no ghost (`seatsGhosts` false while waiting) | 'waiting', none, none, false, none |
| `round` | 1 (`round = 1`) | 1 (`roundWelcome`: `roundNow` 1 at the view) |
| `countdown`, `waiting`, `resumed` | no launch counting down; the waiting line the lobby's; no resume (a return is no rejoin) | none |
| `objective` (the bomb) | as the match left it until round 1's `bomb.reset()`, which tells every page | none: round 1's tell lays it |
| `hostages` | as the match left them until round 1's `extraction.reset` (at their starts) and `tellAll` | as the welcome named them (bodies, characters), alive, followed by no one, rescued by no one, shown |
| `chopper`, `timerBar` | the extraction's, reset at round 1 (`extraction.reset`); the page resets both at a round start | none |
| `sceneDead`, `env` (the world, its valves and switches) | as the match left them until round 1's `world.reset()` (doors, gates, cranes); the used switches the round's | `sceneDead` none; `env` the old welcome's, superseded by the connection's newest snapshot and reset at round 1's start; no used switch (the keep's actions reset with it) |
| `players`, `team`, `char`, kits | the bridge's view and the seats' start spawns | `seatWelcome` from the view; the start spawns kept after the view |
| `id`, `name`, `role`, `queue`, `rules`, `rounds`, `eqLimit`, `armory`, `server`, `seal`, `variant`, `gameType`, `epoch`, `tick`, `map`, `version` | unchanged by the return | kept |

**Each thing with a life that began before the adoption**, and how the adopted page comes to hold it. "Held by" names
the case that holds it; the differential's cases (`test/adoptionIsWelcome.test.ts`) keep the objects the lobby's
connection HEARD, each with its receipt stamp, and hand the welcomed side the join envelope in ticks
(`JOIN_CLOCK_UNIT`) from a room-shaped copy of the same throw. Until the review of 150cf52954 (its F5) they kept the
objects the room SENT, unstamped: the aged cases then dropped what they should have aged, three passed vacuously, and
none held a lifetime; the cases as corrected hold each row only once run (each run is named in the lane's record):

| thing | how the adopted page holds it | held by |
|---|---|---|
| a thrown frag or flash | the kept throw brought to its true age (event age + receipt stamp to the adoption), silently (`GrenadeCore.emit`, `presenting`), by the room's kept reports of it (`settleKept`); past its fuse, gone | `test/keptThrows.test.ts`, `test/adoptionIsWelcome.test.ts` (10 s, 1 s) |
| a smoke | the same: with the room's kept burst report, its canister and cloud laid at the room's burst point, not stepped; its cloud laid by the welcome's own call (`laySmoke`) at its true age, ending at its removal | `test/keptThrows.test.ts`, `test/adoptionIsWelcome.test.ts` (12 s) |
| a planted charge | laid at rest where the event placed it; a kept `detonate` removes it silently | `test/adoptionIsWelcome.test.ts` (claymores) |
| a chopper call | dated by its own room tick (`chopper.at`, R77) | by reading |
| a door or gate mid-swing, the bomb's fuse | from the newest snapshot and the wire (`detonateTick`) | by reading |
| a victory dance | aged by the receipt stamp; one over by the adoption not started (its one-shot length) | `test/adoptionIsWelcome.test.ts` (mid-way, over) |
| a corpse | laid at its age by the receipt stamp, the clip rule as a welcome's | `test/adoptionIsWelcome.test.ts` (kills) |
| fires, flash blindness | none on either (the world laid silently; the white-out is the own player's) | by reading |
| a kept timed event with no receipt stamp (a keeper's copy) | dropped, as before the adoption (R2737) | `test/adoptionIsWelcome.test.ts` (copied) |

| name | what it stands for | settled by |
|---|---|---|
| `PERIMETER_JOINER_PLACEHOLDER` (`viewer/src/perimeterCues.ts`) | 'silent': a page that joins after a barrier fell hears no PERIMETER BREACHED for it (its welcome's world is laid silently and the valve view takes it as its baseline, `PerimeterValves.rebaseline`); a lobby adoption is the join (Codex C85b, the coordinator's ruling; the other reading, the welcome as the join, recorded in 10.11): the world as adopted is the baseline, and a decision replayed from the kept events is dated by its own tick (a detonation's `detonateTick`, a defuse's from the held score) or as before the adoption; the original's watcher on a joiner whose replayed `set_accessN` is already non-zero is not traced (`FUN_002b4440` D:L156767, research 92 s1) | a capture of a console joining MP61 after access1 fell: whether it posts the line and plays the music at its start; for the adoption's reading, one joining late while a barrier falls during its load |
| `PERIMETER_TICK_QUANTUM_READING` (`viewer/src/perimeterCues.ts`; used by `viewer/src/netPage.ts` `perimeterTick`, `viewer/src/replay/replayClient.ts` `perimeterTick`) | 'first-snapshot': a breach and a decision are each dated by the first snapshot that reflects it. Live, that is the newest snapshot for a change and the one after it for an event; on a replay, the first recorded snapshot at or after the record. Neither the environment's change nor an event carries its own tick, and a snapshot comes every `TICK_HZ / SNAPSHOT_HZ` ticks (even ticks, `match/src/room.ts`), so the stop can be misjudged by one tick either way. That bound holds for ordered, gap-free snapshots only: a missing snapshot (none dropped in production; the injector's `simulate.loss` can) dates a change later by the gap, which it does not cover (Codex C85b (5)). A live rejoin's `detonateTick` is exact (Codex C85 (1), (4)) | the room naming the tick of each environment change and each event (a wire change), or a snapshot every tick |
| `REJOIN_DEFUSE_MOMENT_PLACEHOLDER` (`viewer/src/perimeterCues.ts`; `viewer/src/perimeterWatch.ts` `hold`, `score`, moved from `netPage.ts`'s `perimeterHold`, `perimeterScore`, 10.14) | 'past', NARROWED (Codex C85b (6)): a page welcomed into a defenders' defuse hold takes the defuse's tick off the wire, the welcome's `objective.detonateTick` (the fuse's end, kept through state 4) less the joiner score's held clock (`clockHeld`; `timeLeft` x TICK_HZ, which `Room.holdClock` takes in the defuse's own step while the round's end is the detonate tick, `Room.plantedClock`; only EXTRACTION's penalty minute moves that end, and no BREACH map has one). A detonation's tick is its `detonateTick`; a replay's fold names its own (`decidedTick`). Only when a datum is missing (no `detonateTick`, or no held score after the welcome) is the watchers' 3 s window left taken as past | the welcome naming the decision's room tick (a wire change); today only a room that sends no held score |
| `PERIMETER_VALVE_NODES_READING` (`viewer/src/perimeterCues.ts`; reading, pending review) | the page reads a watcher's valve (`set_accessN`) off the nodes the room's world lays on its own: met when the nodes its action's `destroy_accessN` turns in the step that writes the valve (`IF` context valve `== 0`: `CALL_SEQUENCE access_destroy`'s head, then the valve `= 1`) stand as that step left them; the round's reset puts both back. The cue sounds at the page's snapshot, not the room's tick (the gap not measured) | the room's own valve beside the page's view on a run of each breach map's barriers and MP61's Whiskey strike (`perimeterCues.devdisc.test.ts` holds MP61's on the room's `WorldState`); the capture above for the frame |
| `WORLD_RANDOM_FIXED_READING` (`viewer/src/worldState.ts`; the port's own, pending review) | 0.5: the unit draw a scene program's `RANDOM_WEIGHT` takes on a run that is neither an autostart's nor a page's presentation (the room's world). The original draws `rand() / 2^31` (`FUN_0025dcf0` D:L107790-107791). The census, measured by the final read (2026-12-14, the disc's readers): 639 `RANDOM_WEIGHT` IFs on the 22 mission sets. 39 are autostarts' (already drawn). 418 are bullet and shotgun hit effects, 110 `lightning_flash_bright` (an autostart's callee where it runs), 30 in MP6's never-started `random_bombs`, and 20 in the AI scripts of MP64 and MP82: none of these runs as a scene program. 16 are newly drawn on a page: 8 radio lines and 8 flying-part particle choices (MP1, MP9). The one ranged WAIT newly drawn is `burn_and_smolder`'s 5 + 20 s smoulder (5 to 25 s on a page, 15 before). None of the 16 holds ACTIVE, VALVE, EXECUTE_ACTION, INVALIDATE or FIRE_WEAPON, or calls a program that does: no random branch the room runs writes state | the census above answers the question it was filed on; held as the port's own (the room's draw stays fixed) until a capture shows the original's room-side branches |

### 10.14 The Lite page's breach tools (LITE-BREACH, 2026-12-18; LATER 3007, LATER 2790)

A reading, pending review: unit tests in the author's seat; no capture, no browser run, no box. The Lite page
(`viewer/src/xboxPrototype/`, a browser adaptation for the Xbox class) mounts the full page's own breach rules; no rule in
this section is new.

- **C4 (LATER 3007 (a)).** *Was*: the Lite refused C4 in the picker and on the press (`walkingObjectives.ts`
  `c4: () => false`) and never gave the throwables' core its world, so `plantC4` and `c4Target` always refused. Now as the
  full page: the core is handed the page's `WorldState` (`walkingGrenades.ts` `world`; `matchThrow.ts` `setMap`'s
  `grenade.setWorld`, SUP-03) and the walk's `startBody` (`matchThrow.ts`'s source line, C4-GLASS cure B); the picker's
  `c4` is the core's `c4Target() !== null` and the context's fire the core's `plantC4` (`actionWiring.ts` `pageSources`,
  `fireTable`); a launcher in the hand refuses the offer (`CHARGE_OFFER_LAUNCHER_READING`, D4:L493267). The core's own
  gates apply where the Lite lends their inputs: the shield against the charge's `Explosion_Damage` and the hip's reach
  (`equipment.ts` `c4TargetOf`; `FUN_002739b0` through `SceneHealth.c4TargetAt`, section 3), the 0.2 s settle
  (`c4PlantAllowed`; `FUN_005be6f0` D:L475130-475197), and the picker's order, the climb and the ladder's slide ahead of
  C4 (`ACTION_CONTEXT_ORDER`). *Corrected by the readers' fold (F1, both readers)*: "the gates are the core's,
  unchanged" was wrong at part 1 -- the hit-cancel gate (R4P-248, D4:L453015) reads a `hurts` count the Lite did not
  lend, so a Lite SEAL hit (non-lethal) during Put on wall still planted while the full page cancels; folded below. The
  room hears the `throw` the full page sends (the core's `place` through
  `ThrowWire.throwEvent`) and the same `hand`. Held by `viewer/test/xboxLiteBreachC4.test.ts` on a stand-in for MP61's
  `access1` (health 1, shield 17; section 4): the Lite's plant equals the full page's `GrenadeThrower`'s on the same
  world, message for message; at shield 21 (MP61's base) neither offers it nor plants. Not on the Lite: the own C4's fuse
  bar (`matchFirearm.ts` `setC4FuseBar`; the Lite's HUD draws none), listed in `walkingGrenades.ts`
  `report().unsupported`. Not shown: MP61's own barriers off the disc through the Lite (a dev-disc run), a rendered round.
- **The radio's air-strike menu (LATER 3007 (b)).** *Was*: the Lite's Chat menu (`walkingTalk.ts`) mounted
  `mountTaunts` with no `nodeAction` and no `takeNodeActionAsk`, so a press at Sujo's radio set the action page's ask
  (`actionPage.ts` `action`, a tcm record) and nothing took it: no CALL AIRSTRIKE root, though the helo prompt showed. The
  Lite's action page knew no team either, so every side passed its gate. Now as the full page (`matchMount.ts`'s
  `mountTaunts` call, lane SJ R3; `matchActions.ts`'s `team`, R2/R9): the action page's `nodeAction` and
  `takeNodeActionAsk` reach the taunts through `walkingRuntime.ts`, and its `team` is the seat's (a spectator none). The
  rules are the shared ones, unchanged (10.1 steps 2-9: `tauntMenu.ts`, `mapActions.ts` `tcmRows`,
  `ACTION_TEAM_GATE_READING`). Held by `viewer/test/xboxLiteBreachRadio.test.ts` on the fixture stand-in
  `actionPage.test.ts` uses (MP72's two levers given Sujo's radio fields and CALL AIRSTRIKE): a SEAL's press sends
  nothing and the Chat menu opens on the NODEACTION root, entered on AIRSTRIKE ON WHISKEY and FOXTROT; the pick's `action`
  request equals the full page's `ActionPage`'s; a Terrorist's press asks nothing and his menu holds no NODEACTION root.
  Still not on the Lite, as before this lane: the prompt's caption (CALL AIRSTRIKE: `matchActions.ts`'s G1 latch,
  `ActionPage.shownCaption`) and its grey UNAVAILABLE for a refused team (`shownAllowed`, `ActionEntry.allowed`); the
  Lite's switch entry carries the bitmap alone (`walkingObjectives.ts` `frame`). Not shown: MP61's own radios through
  the Lite (a dev-disc run), a rendered round.
- **The breach announcement (LATER 2790).** *Was*: the Lite built no PERIMETER BREACHED watcher, so a barrier's fall
  played no `^PH_0031`..`33`, no `MUS_MP_BREACH_n` and no PERIMETER BREACHED line there. The full page's watcher
  (10.11) lived in `netPage.ts`'s private members; it is MOVED UNCHANGED into `viewer/src/perimeterWatch.ts`
  (`PerimeterWatch`): the valve view, the tick dating (`PERIMETER_TICK_QUANTUM_READING`; `netPage.ts`'s `perimeterTick`
  is now `tick`), the decision clock, a welcome's decided hold (`perimeterHold` now `hold`), the held score
  (`perimeterScore` now `score`), the adoption (`perimeterAdoptBomb` now `adoptBomb`) and the frame's poll
  (`perimeterFrame` now `frame`); 10.11 and 10.12 still name the old members. `NetPage` keeps one call at each site; no
  test was edited for the move, and every test that touches the watcher passes unchanged. The Lite mounts the same
  helper (`walkingRuntime.ts`), fed what `NetPage` feeds it: the bind when the client is heard, every event's start, the
  welcome and its decided bomb hold (after the round audio is marked decided), the round's start, the score, the bomb,
  the adoption's replay, the world the client's snapshots lay (`walkingWorld`'s) and the frame; its line goes to the
  Lite's message window. One adaptation of the Lite's mounting, not of the watcher: the full page's round audio exists
  before its watcher binds, while the Lite's may be lent after the bind (`setSound`), so the Lite keeps the decision
  clock and hands it to each sound it lends. Held by `viewer/test/xboxLiteBreachPerimeter.test.ts`: the real Lite
  runtime and a real `NetPage` take the same socket messages over a real `WorldState` of the same stand-in map
  (`netPagePerimeter.test.ts`'s two MP61 barriers) and a real round audio each, and their `perimeter(valve, tick)` calls
  are equal: once a round, none for a joiner's first world (`PERIMETER_JOINER_PLACEHOLDER`), the same hold for a
  welcome into a SEAL detonation, a sound lent late included; and by `viewer/test/perimeterWatch.test.ts` (the helper
  alone). Not shown: MP61's own disc data through the Lite, a capture, a rendered round.
- **The readers' fold of parts 1-2 (2026-12-18).** F1 (both readers): the Lite now counts its own non-lethal hurts as
  `netPage.ts` counts `ownHurts` -- whole at the start and at its own spawn (held or not), the resume's health at its
  resume, each `hurt` that drops the health and leaves the body alive (`isDead` false) counted (`walkingRuntime.ts`) --
  and lends the count to the core as `matchThrow.ts` lends it (`walkingGrenades.ts` `hurts`), so `GrenadeCore.update`'s
  `hitCancel` runs on the Lite: a hit during Put on wall cancels the plant, as on the full page. The same gate now also
  holds the Lite's claymore, PMN and hand-throw releases, which lacked it too. Held by `xboxLiteBreachC4.test.ts` (a hurt
  mid-plant: no throw on either page) and `xboxLiteBreachRuntime.test.ts` (the Lite's count against a real `NetPage`'s,
  event for event). F2: the runtime-level test (`xboxLiteBreachRuntime.test.ts`, the real runtime over a stub socket)
  holds the runtime's threading of the world, the throwables' C4 and the rocket's own `up()`, and the radio's hooks; a
  dropped line goes red. An item up brings a scope (zoom state 5 or more) down to 1 on the Lite as on the full page
  (`matchThrow.ts`'s equip; `walkingGrenades.ts`'s equip, through the Lite's `viewState` and `zoomOne`). Lending
  `startBody` (part 1) also turns on the jail-doorway check for every Lite hand throw (`grenadeCore.ts`
  `throwStartWalled`, DG-JAIL-DOORWAY, OT.R170, the owner's approved divergence), as on the full page: toward parity.
  Named, not changed: on the Lite's instrument page with no server (`xboxPrototype/main.ts`, mounted with no connection),
  C4 is planted but its blast breaks nothing, since the page's core answers `online: () => true` and the room applies
  blasts; with no room no player is hurt either. And an older Lite-wide gap: the Lite shakes its camera at a blast
  whatever the body's state (`walkingGrenades.ts`'s `explode` handler), where the full page shakes only a living page's
  (`matchThrow.ts` `blastShakeFor(..., !walk.isDead())`, R4P-220). The PERIMETER BREACHED watcher is no longer missing on
  the Lite: built in part 3 above.
- **The readers' second fold (N1, N2; 2026-12-18).** N1: `xboxLiteBreachPerimeter.test.ts` compares an ADOPTED client (the Lite's real
  launch adopts, `xboxPrototype/matchLoader.ts`): a kept welcome into a defenders' defuse hold, its held score, a kept bomb
  and a breach heard during the load, then a live held score and breach -- the same holds and calls on both pages. N2:
  the placeholder row of `REJOIN_DEFUSE_MOMENT_PLACEHOLDER` (10.12) now points at `perimeterWatch.ts`, and so do the
  comments of `roundAudio.ts` (`perimeterHold`'s), `replay/replayClient.ts` (`perimeterTick`'s) and
  `adoptedKeptFolds.test.ts`, and research 101's two ledger rows (`REJOIN_DEFUSE_MOMENT_PLACEHOLDER`,
  `PERIMETER_VALVE_NODES_READING`); the row of `PERIMETER_TICK_QUANTUM_READING` (10.12) and 10.11's prose still name
  `netPage.ts`'s old members (`perimeterTick`, `perimeterHold`, `perimeterScore`, `perimeterFrame`), outside this claim.

### 10.15 Whose a strike's round is: the call's flag bit 0 (LATER 3178, 2026-12-22)

**The mechanism (a reading, pending review).** `FUN_0025d5c0` begins a `CALL_ANIMATION`. When bit 0 of its flag word (the
u16 at +4) is set and a context is running, it copies each entry of that context into the list it hands the called program
(D:L107577-107593), before it adds the command's own (flag 2 a type 2, 4 a type 3, 8 / 0x10 / 0x20 a type 5). So the
press's type-9 entry, the presser's id, goes along. The launch looks for a type 9 in the running context
(`FUN_0025ccb0` D:L107284-107300; the lookup `FUN_00272640` D:L120049) and makes that player the round's owner, else the
console's own (`FUN_002b3580`). LATER 1038's F1 read only the end of the list (D:L107755-107768) and so said a callee
never has a presser: superseded.

**The disc** (the flag word of every call from a radio's program to a round):

| map | the radio's program, and the strike it starts | the calls of `knockdown_everything` |
|---|---|---|
| MP61 Whiskey | 1, 1 | 9 at astrike1: the caller's |
| MP61 Foxtrot | 1, 1 | 8 at astrike2_1 and 8 at the pigeon coop: each victim's own; 9 at astrike2_2: the caller's |
| MP62 Delta | 1, 1 | 9 at astrike1: the caller's |
| MP62 Echo | 1, 1 | 9 at astrike2_1 and 9 at astrike2_2: the caller's |
| MP73 Cliffs and Dunes | 0x201 (bit 0, and 0x200, the wait: 11.8) | none: `airstrike` fires its rockets itself: the caller's |
| MP82 Whiskey | 1, 1 (`destroy_ladderhit`) | 1, its four rounds at the program's own nodes: the caller's |

The rule is one for every map; only the flags differ. Foxtrot's split is what the disc says, not what a player would
expect, and has no capture.

**Proven for one case: J2-SUJO-1** (the original running, r0004, two consoles on a LAN game, SUJO BREACH, friendly fire off,
2026-12-22, n = 1; `J2-SUJO-1.tar`, sha256 0d2b82dd5e21e0a8e689f4b7e85bc92924f17a9b4acdf2629fd56662f1eac3c2, under the
shadow lane's records, 2026-12-22-PC3). The joined SEAL (id 0x66) picked AIRSTRIKE ON WHISKEY; the Terrorist host (id
0x3) stood at (376.0, 50.8, 1413.5), put there by one logged position write, at full health until the round.

- One round, of `exploding_fuel`'s weapon, born 589 frames after the pick at (375.0, 52.0, 1413.8), velocity 0, its owner
  word (+0xac) 0x66 on both consoles: the caller's id. (On Sandstorm, with the other player calling, 0x3, as reported.)
- Both feeds, in this order: "PERIMETER BREACHED" (seen at +18.2 s), "2 fragged 1 with Explosion" (the death at +593
  frames, +19.65 s), "ALL TERRORISTS ELIMINATED", "SEALS VICTORIOUS!".
- The counters, the same on both consoles: the caller 1 kill, 0 suicides, 0 team kills; the victim 1 death, 0 suicides.
  The scores, 8 and 1: see "The breach's point" below.
- The earlier SUJO-STRIKE-r0004 read the round at +604 frames of the pick; here +589. The pick here is known only loosely:
  on Sandstorm the same kind of stamp read half a second short, and a pick stamped to one frame then agreed with the
  programs' waits. No wait is changed.

Sandstorm's strike shows the same (its captures are on its own branch): the feed there names RPG ROUND, not Explosion, for
the round is another weapon's. The name is the kit table's `DisplayName`, by the round's own record.

**The port.** `decodeEffectOp` reads bit 0 as `inherits`; `WorldState.callAnimation` then keeps `by` for the callee, and
drops it without the bit; the room does the rest as it did for Crossroads (`SCENE_ROUND_PRESSER_READING`). The room alone
decides the kill: a page's `fire` hook ignores the presser, and it prints the `kill` it is told. No wire field changes.
Held by `match/test/strikeOwner.devdisc.test.ts` (MP61, MP62, MP82), `sceneRoundPresser.test.ts` (both flags) and
`scene/test/effects.test.ts` (the bit).

**A team-mate of the caller (measured on MP61's Whiskey, below; the steps a reading, pending review).** The owner's word, 2026-12-22: "An airstrike that
hits the caller's own team: yes, do whatever the original game does." What the code does, step by step:

| step | the original | friendly fire off / on |
|---|---|---|
| the gate | r0004's hit handler (0x5b2360, the twin of `FUN_005ac670`; both absent from the decompilation, read by disassembly) does not take its friendly-fire return for a round whose flag byte has bit 4 (r4 0x5b243c-0x5b2448). A round a program fires online has it (`FUN_0025ccb0` D:L107320-107322, `FUN_003c6ac0` D:L318232-318235). r0001 has no such exception (0x5ac74c) | he is hit / he is hit |
| the damage | the blast handler `FUN_005a0e70` reads no side: the distance, the line, the fragments, each part's damage (D:L459192-459258) are an enemy's | the same |
| who killed him | the round's owner word (+0xac), D:L459286-459300 | the caller |
| the team test | `FUN_0059ee20` D:L458087: the two bodies share a team bit, so `FUN_00545c10` (D:L458112-458113), not the enemy's `FUN_00545290` | the same |
| the caller | team kills +1, points -2, no kill (D:L411864-411865), booked online by his own console alone (D:L411858-411866) | the same |
| the victim | a death, no suicide (`FUN_00545d10`, D:L458147) | the same |
| the feed | `FUN_00547860` tests only whether killer and victim are one body (D:L412882); a team-mate gets the enemy's line, "%s fragged %s with %s" (D:L412887-412891) | the same |
| a punishment | none found. The count (body +0x5a2) is read in three more places of the decompilation: the match's totals (`FUN_00223970` D:L76041), a running tally (`FUN_001f1fb0` D:L53635), and a save and restore round a body's set-up (`FUN_00598b90` D:L455098, D:L455170). A function the decompilation omits is not covered | none |

Crossroads' switch, the same kind of round, was measured on that course: friendly fire off (Q18 (b), n = 1) and on (Q18-b2,
n = 2; research 213 s2.2). The room's rule for a presser's round gives all of it (`SCENE_ROUND_PRESSER_READING`,
`SCENE_ROUND_TEAM_KILL_SCORE_READING`), so nothing more was built.

**Measured (r0004 on three consoles, MP61, Breach, respawn off, 2026-12-22; `agent/spc-teammate-strike` at 16242f4452,
`docs/records/spc-teammate-strike`; its table checked here against its logs, its review pending).** Six Whiskey strikes,
three with friendly fire off and three on; the caller hosted; the team-mate and a Terrorist stood 10.07 units from the burst.

- Both died in all six, every part 0. Friendly fire changed no counter. The caller: kill +1, team kill +1; each victim one
  death, no suicide. The feed: "caller fragged victim with Explosion" for each.
- In the two strikes he stood under as well, the caller died: one death, one suicide, "commits suicide with Explosion", and
  the kill and the team kill were still his, booked in the read AFTER his death.
- His points: +1 at the breach, +2, -2, and -2 for his own death. The round's end then gave +6 to a caller alive on the
  winning side, +5 to a dead winner, 0 to a loser: the room's own awards (5 for the win, 1 alive), which the record could not split.
- The breach to the deaths 2.05 to 2.31 s, the pick to the deaths 19.7 to 20.3 s (reads 0.25 s apart).
- Limits: one distance only, so nothing on the blast's reach; one map and one strike; the caller was the host every time.
  With all three dead the SEALs won once and the Terrorists once: that rule is not read here.

The room gives every line of it. Held by `match/test/strikeOwner.devdisc.test.ts` and `match/test/breachPoint.devdisc.test.ts`.

**The breach's point is the HOST's own player's, not the caller's (measured once with the two apart; built 2026-12-22, a reading, pending review).**
Whiskey's program runs `EXECUTE_ACTION set_access2` at 18 s, an action worth points. The command's tick (r0001 0x2b41c0,
r0004 0x2b5bd0; in neither decompilation, read by disassembly here) starts the action with `FUN_002b3580()`, the console's
own player, and does not look at the context, so the press's type 9 plays no part. The start then reports it
(`FUN_002b44e0` D:L156845-156854 to `FUN_002bb5b0`): on the host it scores the host's own player at once and marks the
record used (D:L160627-160646); another console's report scores only while the mark is clear (D:L160549-160566). J2-SUJO-1
shows it: the joined SEAL called, and the Terrorist host, who called nothing, killed nobody, died and lost, ended the round
on 1; the caller on 8, which is 2 + 5 + 1 with no breach point. In the six strikes above the caller was the host, so they
cannot tell the two apart. (A joined caller's report could reach the host before the host's own run does; it did not, n = 1.)
The room gives the point to the lobby's host: the player who holds the host role when the wall falls, dead or alive, on either
side, once a round (`Room.breachPoint`). `BREACH_POINT_HOST_ADAPTATION`: when that player is not in the match on a side, or the
lobby has no player for a host, nobody has it; the original has no such case, its host being always in its own game. The same
applies to MP82's `set_access2`, by the disc. MP62's and Sandstorm's strikes run no such action, nor does MP61's Foxtrot.
The same tick runs in a barrier's own death, so `ACTION_POINTS_ACTOR_READING` (the charge's owner; research 214) is in
doubt by the same reading: not measured, not changed.

**A strike does not outlive its level (LEVEL-LEFT; the rules reader's F6, 2026-12-22; a reading, pending review).** *Was*: a
match abandoned, or returned to its lobby, cleared the air and left the scene's programs running, so a strike called just
before fired at the players of the waiting room. The original's unload of the mission stops every program of both
animation sets and frees them (`FUN_002ab3f0` D:L151580-151590, `FUN_0026c2e0`).
The room now lays the round start's own reset there (`Room.leaveLevel`: the world, the doors, the gates, the cranes, as
`FUN_002ac0e0` D:L151976-151991) under a serial of its own, so the pages and the replays, which reset at a later epoch,
reset theirs. The bomb and the hostages keep their own rules, unchanged. Held by `match/test/levelLeft.devdisc.test.ts`.

**The caller gone (2026-12-22; a reading of both executables, pending review; not captured).** A strike outlasts its
caller by up to half a minute, and the room had looked him up again by seat number at each launch: whoever joined into the
number got the kills. What the original does, read in r0001 and again in r0004:

- **The rounds in the air go with him.** The deletion of a player's object (`FUN_002bef60` D:L162512-162542; r0004
  `FUN_002c0bc0` D4:L171313-171317) runs `FUN_005998b0` (D:L455500-455536; r0004 `FUN_0059f3b0` D4:L496519-496555) for a
  body another console owns. Its first act is `FUN_003cceb0` (D:L321649; r0004 `FUN_003ef050` D4:L347459-347537) with his id
  and "every kind": each round of the level's list whose owner word (+0xac) is his id is marked, freed and its slot cleared
  (D4:L347500-347512). No explosion is run on that path. A program's rounds are in that list (`FUN_0025ccb0` takes them
  from it, `FUN_003cbdf0`), with the caller's id for their owner word (J2-SUJO-1).
- **A round launched afterwards is not his.** The same function then sets his body's id to none (D:L455524;
  D4:L496543). The program runs on with the id it was given; at the launch the lookup (`FUN_0029e4e0` D:L144690) finds no
  player, and the owner is the console's own, `FUN_002b3580` (`FUN_0025ccb0` D:L107283-107300; r0004 D4:L113626-113642):
  each victim's own death.

What a player sees, in the port as by that reading:

| | rockets in the air when the caller leaves | rockets launched after he left |
|---|---|---|
| the rocket | gone at once, no blast, nobody hurt | falls and hurts as before |
| the kill | none | nobody's: the leaver, his side and a newcomer in his seat number get nothing |
| the victim | -- | a death and a suicide, 2 points lost |
| the kill line | -- | "the victim commits suicide with RPG ROUND" (Sujo's round: Explosion) |

- **"Each victim's own" in one room.** In the original each console runs the program for its own player, so "the console's
  own" is whoever that console hurts. The room is one judge for all, so it makes each victim the owner of his own hurt
  (`SCENE_ROUND_OWNER_READING`), as for any scene round nobody pressed. A CPU has no console, and neither has a player whose
  connection is lost while his seat is held: the room gives both the same rule. That part is the port's, with no original.
- **What "left" is here.** The player's departure from the room: he quits, is removed, or his lost connection is not back
  when the seat's hold ends. The idle kick to the spectators counts too, for his body is gone. A lost connection whose seat
  is still held (OT.R59, NET-RES.R5) is not a departure: he stays the caller and the kills are his, back or not. The
  original has no held seat: there a lost connection is a departure as soon as the others drop it.
- **Coming back.** Resumed under his own number, or taking his seat over under a new one (`takeOver`: the programs and the
  rounds follow him, as his thrown ones do), he is still the caller. One who left and joins again is a newcomer.

The port: `SCENE_ROUND_PRESSER_READING.departed` `'freed'`, `Room.presserGone`, `WorldState.rebindPresser`; a flying round
taken away is told as the existing phase `'removed'`, so the wire is unchanged. *Was* `'orphan'`: the round went off, no one's,
his name kept. One rule for every map with a pressed or called round. Held by `match/test/sceneFlightHurts.test.ts` and
`match/test/sceneRoundPresser.test.ts`. What would settle it: two consoles, the caller leaving once before the first rocket
and once with one in the air. Not read: whether the original gives a leaver's id to a later joiner.

The same path frees EVERY round of a leaver, his grenades and mines too, which the port leaves lying
(`DEPARTED_CHARGES_READING`; research 179's "no departure path clears" missed it). Not changed here.

**Open, each on its own:**

- The caller's own death: his suicide in the room, which is what his own console would count. On Sandstorm the host's
  copy of the caller counted no suicide; the room keeps one count.
- A caller dead at the launch: the room still credits him. Whether `FUN_0029e4e0` finds a dead player is not read.
- A strike that hurts and does not kill: the room names the caller as the one who hurt (the damage records, assists).
  Not captured.
- Bit 0 copies EVERY entry; the port carries the presser alone. A copied type 3 or type 5 comes first in the list, and
  the lookups take the first (`FUN_00272640`, `FUN_00272720` D:L120078), so it would win over the call's own.

## 11. Sandstorm's helicopter rockets: the scene round that flies (lane MAPS, 2026-12-19; reading, pending review)

A reading from the original's code and the disc's data through the repository's readers, held by unit and dev-disc
tests of the port. What the original running has shown since, 2026-12-22, is in 11.5; all else here is a reading.
It is built after pull request #1082's own work on the same commands (its research note's section 11, its commits
c075addf53 and 3a12226448); where this section and that note differ, 11.3 says where and why.

### 11.1 The command, read whole

`FUN_0025ccb0` (D:L107186-107326), the FIRE_WEAPON command's begin, re-read for this section:

- The weapon's name index is the byte at +6 and the ammunition's the byte at +5, looked up apart in two tables
  (D:L107197-107200); a round is taken from the pool only when both resolve (D:L107201-107203).
- The point: flag +4 bit 0 adds the vector at +0x14 (D:L107206-107209); bit 1 adds the context's type-5 position when the
  run holds one (D:L107210-107228); the node at +8, when it resolves, carries the sum through its world matrix as the
  node stands then (`FUN_00310980`, D:L107229-107233: each node's own matrix up the parent chain, D:L212139-212148).
- The direction: with the byte at +9 zero, the vector at +0x20 as stored (D:L107266-107270); else the node at +9 is
  resolved and `FUN_00269170` turns the vector (D:L107271-107281) -- the vector and the origin both carried through that
  node's world matrix as points and subtracted, then `FUN_00309110` (D:L114345-114361; D:L207447-207456: times the
  reciprocal of its length when that is not 0). A node at +9 that does not resolve leaves the direction unwritten:
  the original still launches the round. The port fires none there (its own choice, listed under
  `SCENE_FIRE_LIVE_NODE_READING`); no command on the disc has such a node (the census: 0, 4, 5 and the campaign's -6).
- The inherited velocity handed to the launch is zero (D:L107194-107196, D:L107310-107311): a moving helicopter gives
  its rocket its firing frame, not its own speed.
- The two floats at +0xc and +0x10 overwrite the round's +0x8c and +0x90 unless they are -1 (D:L107312-107317); +10
  bit 0 forces `IgnoreExplosionDI` (D:L107318-107320, `FUN_003c82f0`).
- Online (`DAT_0045a0c1` set) the round's +4 bit 2 is cleared (D:L107302-107304) and `FUN_003c6ac0` is called on it
  before the launch (D:L107307-107308) and again after it with 1 (D:L107321-107323). `FUN_003c6ac0` writes its second
  argument's low bit into +4 bit 4. The export prints the first call with one argument; the r0001 image's instruction
  words settle it: `addiu a1,zero,1` at 0x25d118, the same register stored to +10 at 0x25d12c, the `jal` at 0x25d13c.
- r0004's twin `FUN_0025d2f0` (D4:L113490-113723) reads the same members at the same offsets (seat-r0004's reading of
  2026-12-19, a line diff of the two bodies); what it adds is MP72's second round, not this section's.

The launch, `FUN_003cb1a0`: the round's current, proposed and launch positions are the point (D:L320697-320721); a
category-0xb9 round with an actor whose +4 bits 2 and 4 are both clear starts at rest, `0 x direction` (the test
D:L320723-320724, D:L320725), every other at `Muzzle_Velocity x direction` (D:L320728-320729), plus the inherited
velocity (D:L320731). With bit 4 set before the launch the helicopter's rocket takes the second branch.

The decoded command (`@s2u/scene` `EffectOp` `fireWeapon`): `directionNode` (the i8 at +9), `direction` (the three f32s
at +0x20, as stored), `ignoreExplosionDI` (+10 bit 0), beside the fields it had. `sceneRoundOf(table, weapon,
ammunition)` gives the round of the two names looked up apart.

### 11.2 What the disc holds

`viewer/test/fireWeaponCensus.devdisc.test.ts` reads every FIRE_WEAPON of every `RUN/*.ZDB` (`MZANIM.ZAR`,
`CZANIM.ZAR`): 52 commands in 32 groups, six weapons. Two have a `Muzzle_Velocity`: ARTILLERY SHELL (1500;
`tank_morter` on the campaign's M71 and M72) and RPG (400; MP73's `airstrike`). Every command names its weapon's own
first `AMMO_TYPES` round. MP73's two commands, in `airstrike`'s `fire_weapons`: `RPG` / `RPG Ammo`, node 4
(`firepoint_left`) and node 5 (`firepoint_right`), each its own direction node, f1 = f2 = -1, no offset, no context
flag, no +10 flag; the stored vectors (0.008047805, -0.077777781, -0.922187090) and the same with x negated, length
0.9254961799689413 (the direction node's turn normalises it). `zweapon.rdr`: RPG `Muzzle_Velocity` 400, Timer1 20,
Timer2 20.1, ArmingDistance 100 u; RPG Ammo `AccelerationFactor` 980 u/s2.

### 11.3 What the port does, and where it parts from #1082

- **The world** (`viewer/src/worldState.ts` `fireTransform`, `nodeMatrix`): a command decoded with its direction hands
  the room its world point and direction as the nodes stand at the command -- a placement's rest matrix carried by the
  nearest posed node's move (a command 26's, composing its posed ancestors) or the nearest moved node's.
  `SCENE_FIRE_LIVE_NODE_READING`.
- **The room** (`match/src/room.ts` `sceneFlightRound`, `flySceneRounds`, `flySceneFrame`): such a command whose round
  has a `Muzzle_Velocity` is launched there at that speed (`SCENE_ROCKET_LAUNCH_SPEED_READING`) and flown by the shared
  projectile kernel -- the rocket's acceleration, the arming distance from the launch point, Timer1 the detonation,
  Timer2 the removal, all the kernel's own readings -- on its own game-frame clock. It meets the map, a body or a
  hostage as a launched round does. Its explosion is a scene round's: the caller's (`CALLED_ROUND_OWNER_READING`, 10.15;
  measured: 11.5), no one's
  kill of a destructible.
- **One rocket for every page** (`SCENE_FLIGHT_ROOM_AUTHORITY_ADAPTATION`): the original's round is console-local
  online (11.1's last bullet: each console runs the program and flies its own). The room is the one authority on a
  body's health, so it flies the one rocket; the owner rule is unchanged. A network adaptation, labelled.
- **No Backblast** (`SCENE_BACKBLAST_ACTOR_PLACEHOLDER`): the original's fire makes weapon 159 at the muzzle with the
  ACTOR's rotation (`FUN_003d2d70` D:L325589-325643, `FUN_003cb1a0` D:L320709-320714; carried from #1082's reading, not
  re-read here), and a scene command's actor is the console's own player unless the run carries a presser
  (D:L107283-107301). The room has no console's own player; none is made.
- **The stationary rounds are untouched.** #1082 re-routes every scene round through the projectile kernel and names a
  tick adaptation for the stationary ones. Here `sceneRound`, `fireSceneRounds` and their queue stand as they were:
  Crossroads' bridges, Blizzard's outhouses, the bases, Sujo's and Enowapi's strikes, whose timing was measured against
  SUJO-STRIKE-r0004 on that path. By 11.2 the flying branch reaches MP73's two firepoints and no other multiplayer map.
  One older gap of that path is now visible and NOT mended here: it does not read the command's +10 flag. The census
  finds the flag on two commands, MP82 Guidance's `knockdown_everything` at nodes 2 and 3, whose weapon's own record
  (`exploding_fuel`) lacks `IgnoreExplosionDI`: those two blasts are stopped by cover in the port where the original's
  pass it (`FUN_003c82f0`). MP82 is not on the release list. LATER 3175 holds it.
- **Not taken from #1082**: its owned empty roots and translated strike origin (its section 10.9): beside
  `CALL_PLACE_ROOT_FIRE_READING` the position would be applied twice (LATER 2518, 2562 (j)); LATER 3174 holds the
  reconciliation.
- **The pages** are told each rocket's explosion by the existing `sceneRound` event at the point it went off; the
  flight on the wire, the helicopter on the page and a joiner's view are the lane's protocol-24 head, not this section.

Measured on the port (dev disc, the actual `Room` on MP73, `match/test/sandstormRocketFlight.devdisc.test.ts`):
`airstrike_1` launches twelve rockets, the first from (2640, 252, 726) at 400.0 u/s, each going off on the map 46 to
60 ticks after its launch. These impact ticks and places are DERIVED from the readings above and from the port's
command-26 evaluator (`SI_SCRIPT_MOTION_PLACEHOLDER`), not measured on the original. Before this section the room sent
twelve blasts at the firepoints' rest placement, 1200 ticks after each command.

### 11.4 Placeholders, readings and adaptations (lane MAPS: the scene round that flies)

| name | what it stands for | settled by |
|---|---|---|
| `SCENE_FIRE_LIVE_NODE_READING` (`viewer/src/worldState.ts`; reading, pending review) | A FIRE_WEAPON's point is its offset (and the context position under flag 2) through the node at +8's world matrix as it stands at the command; its direction the vector at +0x20, as stored with no direction node, else turned by the node at +9's matrix and normalised (`FUN_0025ccb0` D:L107206-107233, D:L107266-107281; `FUN_00269170` D:L114345-114361; `FUN_00309110` D:L207447-207456) | SANDSTORM-STRIKE-r0004: each rocket's launch point against the firepoint's world position that tick, and its velocity's direction. One case is the port's own: a direction node that names nothing placed fires no round, where the original launches with the direction unwritten; no disc command reaches it |
| `SCENE_ROCKET_LAUNCH_SPEED_READING` (`match/src/room.ts`; reading, pending review) | A scene command's rocket leaves at `Muzzle_Velocity` along that direction: online the round's +4 bit 4 is set before the launch (`FUN_0025ccb0` D:L107307-107308, the image's 0x25d118 and 0x25d13c; `FUN_003c6ac0`), so `FUN_003cb1a0`'s rest branch (D:L320723-320725) is not taken | SANDSTORM-STRIKE-r0004: each rocket's velocity at its birth (400 u/s for RPG) |
| `SCENE_BACKBLAST_ACTOR_PLACEHOLDER` (`match/src/room.ts`) | 'none': a flying scene round makes no Backblast; the original's takes the firing actor's rotation, which a called program in one room does not have | SANDSTORM-STRIKE-r0004's pool read: whether a weapon-159 slot is born with each rocket, where and how turned. 2026-12-22: a second slot IS born with each, at the rocket's own point, for 0.1 s (11.5); its weapon record and its turn are still to read |
| `SCENE_FLIGHT_ROOM_AUTHORITY_ADAPTATION` (`match/src/room.ts`; a network adaptation, no original) | One flying scene round, flown and judged by the room for every page; the original's is console-local online, one a console (`FUN_0025ccb0` D:L107302-107309, D:L107321-107323). A second difference: the original's cast passes over every hit under the round's own actor (`FUN_003c9b70` D:L319998-320007), so if the round's actor on the victim's console is his own body the rocket flies through him and only its blast hurts him; the room's meets his body and goes off there. Not confirmed: in the capture of 11.5 the actor word named neither console's body, so whose body is passed over is open. Whose hurt and kill it is: the caller's (`CALLED_ROUND_OWNER_READING`, 10.15; measured, 11.5); each victim's own only for a run with no presser (`SCENE_ROUND_OWNER_READING`) | a two-console capture of the strike (the second console's rockets and both healths); not obtainable on a one-console rig |
| `SCENE_PRESENTATION_JOURNAL_ADAPTATION` (`viewer/src/net/protocol.ts`; a browser transport adaptation, no original; protocol 24) | How a page draws the room's aircraft action: the room's journal of each running tree that flies a node by command 26 (its id, action, age and the valves it started from) rides the `action` event to the pages present; the page runs the tree on private valves seeded from it; a room's welcome carries none (a joiner draws no aircraft until the next strike, `JOIN_SILENT_READING`), and only a replay's seek rebuilds the trees silently at their ages, from the fold's newest journal (11.7). The main controller's way A, the default, the owner's to confirm | not settled by a capture: the original has no such wire (each console runs the action's programs itself, `CMD26_NET_RUN_PLACEHOLDER`); a design of the port's, reviewed as one |
| `SCENE_FLIGHT_WIRE_ADAPTATION` (`viewer/src/net/protocol.ts`; a network adaptation, no original; protocol 24) | How the pages are told a round the room flies: a phase (the kernel's state, the weapon's and ammunition's names, its frame, its room tick and carry) at the launch, after a step with a contact and 'detonated' at the blast; the page predicts between phases and never sets its copy off; a joiner and a seek bring the latest phase to their tick with no collision (11.6) | not settled by a capture: the original has no such wire (each console flies its own round); a design of the port's, reviewed as one |
| `PROMPT_WHILE_RUNNING_READING` (`viewer/src/actionPage.ts`) | A disc switch's prompt stays while its own program runs; the press does nothing (11.8). Where it shows by the disc: MP73's two radios, 35.5 to 55.5 s after the call; the five gate levers of MP11 (`epanel_di1/2`) and MP62 (`epanel_di1/2/3`), for their 3.8 s; no other (`viewer/test/promptWhileRunning.devdisc.test.ts`) | r0004's `FUN_005937c0` read for the same rule; recorded 2026-12-22 at MP73's radio (n = 1, 11.8): the prompt on the screen and no menu after CLIFFS, the menu with CLIFFS alone after DUNES. The levers' 3.8 s are not measured |
| `RADIO_SAME_ROW_BUSY_READING` (`viewer/src/worldState.ts` `actionRefusal`; the times measured, n = 1; the rule a reading, pending review) | MP73: the row just called is refused until its own program ends, 55.5 s after the call by the disc, though the prompt is back at 35.5 s; the other row is taken from 35.5 s (11.8) | recorded 2026-12-22 (11.8): after CLIFFS shut at 51.5 s and open at 56.6 s, which brackets the 55.5 s and does not measure it. The same from `radio_call_2`'s plate since (11.8, n = 1): shut at 54.25 s, open at 56.52 s after DUNES. Still open: a press nearer 55.5 s |

### 11.5 What the capture owes, and what came back on 2026-12-22

**What came back (r0004, MP73 BREACH, two consoles on a LAN, friendly fire off, respawn off; UNREVIEWED).** Files
`2026-12-22-PC3/J2-C2A` (tar sha256 c8793349a364a862cd9eb9a51ab90d18175de93031c9737d09dc79cedc33e511): `cliffs-1`, a
CLIFFS call that hit nobody, and `c2a-1`, one that killed the other player. Read here from their per-tick rows:

- **Whose the kill is (n = 1): the CALLER's.** "1 fragged 2 with RPG ROUND" on both consoles; afterwards the caller's
  kills 1, deaths 0, the victim's kills 0, deaths 1, no suicide and no team kill on either. The caller was also the host.
  The port's rule since (`CALLED_ROUND_OWNER_READING`, 10.15): the radio's call of `airstrike` (0x201) has bit 0.
- **Case 2, the JOINED player calling (n = 1): the caller's again.** Files `2026-12-22-PC3/J2-C2B` (tar sha256
  7ed54ccebd9103de2e77c8c40a87d480d2972cc95558f716cea7b4009fd292b6). "2 fragged 1 with RPG ROUND" on both consoles; every
  counter 0 before; after, the caller's kills 1, deaths 0, the host's deaths 1, no suicide and no team kill. So the
  credit follows the caller, not the host. Built (LATER 3178, 10.15; `match/test/sandstormStrikeOwner.devdisc.test.ts`).
  Open here: a teammate's death (measured on MP61, 10.15), a caller who has left, damage that does not kill. The slots' actor (+0x24) named neither console's body or actor record.
- **The caller's own death (n = 1): a suicide.** File `2026-12-22-PC3/J2-C2-CASE2-CASE3.tar` (sha256
  daade8454a6d82864f5fe47db79fd180daf37e6df1cd3bc36e7830d4a2f0e8bf). "2 commits suicide with RPG ROUND" on both consoles;
  deaths +1, no kill, 2 points lost (as reported by the finished page). The two consoles differ: his own counts 1
  suicide, the host's copy of him 0; the port's room keeps one count, his own console's. He called on foot and
  was then placed under the strike by ONE logged position write, 2.1 s after the pick: the death was arranged.
- **The owner word (READING)**: the round's +0xac read 0x66 on both consoles in both strikes one player called, and the
  players' ids (the word at body +4) read 0x3 and 0x66, his being 0x66: the rocket names its caller. Settled the same day
  by the frame-stamped strikes below, called by the other player: every rocket 0x3 on both consoles (as reported).
- **The prompt**: shown from feet (928.69, 105.30, 1160.84), yaw -144.27 (match `radioMeasuredPose.devdisc.test.ts`).
- **CLIFFS**: twelve rockets on both consoles in `cliffs-1`, five and then seven, the last born 7.70 s after the first;
  the first from (2642, 252, 726) at 400 u/s along (-0.973, -0.228, -0.035), timers 20.0 and 20.1. In `c2a-1` the caller's
  console flew twelve and the victim's THIRTEEN (one more at +7.94 s), so the two consoles' counts can differ. From
  the pick to the first rocket: 7.44 and 7.50 s, but that pick was known only loosely: superseded by the next line.
- **CLIFFS with the pick stamped to one frame, the helicopter logged on every tick (three strikes, A calling; reported by
  the shadow lane, files not checked here: `J2-A-CALLED.tar` sha256
  a6ce7f96d251e8687d0f8587aef147a5b84e66fcc21d9bf8518b712adee3fcd4, `J2-A-CALLED-2.tar` sha256
  b87c51ecb52a00e6af0b15c9a222860af43668487d2ff906e6d11c093070f39e).** Strike 3: the pick to the helicopter's first move
  92 frames on A and 93 on B (3.04 s), to the first rocket 243 and 244 (8.03 s, at 30.25 frames a second): the programs'
  3 s and 5 s waits. Strike 1: the two consoles' helicopters first moved within 4 ms of each other.
- **Each console runs its own strike (measured, strikes 2 and 4; `J2-A-CALLED-2` and `J2-A-CALLED-3.tar`, sha256
  c0c219c24553aeba884bde972010996461a421c22a9399348e31dedb360ce259).** A, the caller, was frozen 2.0 s with the helicopter
  in flight. B's flew on and its rockets left on time; A's rockets then came 1.90 to 1.97 s behind B's to the end of the
  strike, its helicopter parked 1.92 and 1.96 s behind, and nothing pulled the two together. Not tested: DUNES.
- **How many rockets (counted here, 2026-12-22, from the rows of nine CLIFFS strikes on two consoles, 18 logs): 13 in
  nine logs, 12 in the other nine; bursts of 5, then of 8 or 7.** The thirteenth was NOT FIRED where it is missing, not
  missed by the logger: in all nine such logs every game frame is there from 84 to 125 frames after the second burst's
  first rocket, the thirteenth is due at 86 to 90, and no other rocket is seen in fewer than 30 rows. Two consoles of
  one strike can differ (strikes 1 to 4, `c2a-1`, `c2b-1`, `case2-2`). Why (a reading): the disc closes the second window
  3 s after it opens (`timingcliff1`: `fire_weapons`, WAIT 3, stop), and the eighth launch falls at 3.0 s too (four times
  0.3 s and three times 0.6 s), so the frames' lengths decide. **Why it
  differs, SETTLED (2026-12-22; the rule a reading, its result measured on all 18 logs):** the thirteenth is the second
  burst's eighth, from the RIGHT fire point (`firepoint_right`; the odd ones leave from the left). A WAIT hands what a frame
  overshoots to the next command, END_WHILE ends its frame and drops the rest (research 89 s1.1), and the window's sequence
  is stepped before `fire_weapons`. The console's frame is two video fields, about one frame in sixty a single field, and
  three under load; where those fall in the window decides whether the eighth launch comes before the stop. The port's own
  world, stepped by each console's logged frames, fires the logged number in 18 of 18 and every rocket in its very frame in
  13 (three more are out by 2 frames in all or less; `cliffs-1`'s two by 8 and 9 over their twelve); one whole number was
  fitted to each log, the press's frame (`sandstormStrikeLogged.devdisc.test.ts` holds four of them). The room's
  ticks are all one length, a turn there is 0.917 s, and it fires 12 every time, as nine of the 18 logs do. It is the
  original console's frame timing, so 12 stands as the reading and nothing is tuned.
- **The helicopter's path against the port (same test):** at the same field of its flight ten logs agree with one another to
  0.011 units (three fields of 1,291 aside, where a log is one field off), and the port's `chopper1` is within 0.06 units
  of them from the first field to the parking place. The original's first logged position has a frame flown already; the
  port's first is the path's start. Not covered: its rotation, DUNES, what a browser draws.
- **The other patterns' counts.** The other two patterns (`strikecliffs` counts the calls) have no such tie. By the disc's numbers: the second call, first rocket 8.5 s after the pick, bursts of 6 and 5, 11
  rockets; the third, 9.0 s, bursts of 5, 5 and 3, 13 rockets.
- **The caller's kill again, with its owner word (strike 5, n = 1, as reported):** A, a Terrorist, called; B, a SEAL, died to
  the first rocket, owner word 0x3, A's; A's copy of B died 78 ms later. Both consoles: "1 fragged 2 with RPG ROUND", "ALL
  SEALS ELIMINATED", "TERRORISTS WIN!"; A's kills 0 to 1, B's deaths 0 to 1. The points read 27 s later (A 24 to 32) may
  hold the round's win and are not used.
- **DUNES (reported, files not checked here; the pick known only loosely)**: twelve rockets, the first born 7.47 s after
  the pick, the last at 15.17 s, landing at 16.0 s; landings from (676, 77, 1903) to (2062, 80, 937).
- **The port beside it** (the room at 2ddee1cccb on the disc's MP73, each radio's action run whole; nothing tuned):

  | | original | port |
  |---|---|---|
  | rockets a strike | CLIFFS: 13 in nine logs, 12 in nine; DUNES (reported): 12 | 12, both strikes |
  | CLIFFS, each launch after the first, in frames (`cliffs-1` B) | 7, 27, 36, 55; 151, 159, 178, 186, 206, 214, 233 | 9, 28, 37, 55; 151, 160, 179, 188, 207, 216, 234 |
  | CLIFFS, first birth after the pick | 243 and 244 frames, 8.03 s (the pick stamped to one frame) | 8.03 s |
  | DUNES, first and last birth (reported) | 7.47 and 15.17 s | 8.03 and 15.78 s |
  | first birth to last | 7.70 s | 7.75 s |
  | CLIFFS, first and last launch | (2642, 252, 726), (1326, 299, 637) | (2640, 252, 726), (1323, 299, 637) |
  | CLIFFS, first and last landing | (2056, 115, 706), (764, 164, 567) | (2056, 115, 706), (763, 164, 567) |
  | the first rocket, launch to landing | 0.78-0.81 s | 0.77 s |
  | DUNES, first and last landing (reported) | (676, 77, 1903), (2062, 80, 937), the last at 16.0 s | (676, 77, 1903), (2063, 80, 937), the last at 16.5 s |

  Every CLIFFS landing agrees within 8 u, every launch within 9 u, and the spacing within 0.1 s. The start agrees too.
  *Was: a half second late, against a pick known only loosely.* DUNES' two times still rest on such a pick.
- **A second slot with every rocket** (12 of 12, 13 of 13): born in the same tick at the same point, velocity 0, timers 0
  and 0.1 s, another weapon record (0xc73300 beside the rocket's 0xc73070; which weapon is not read). It is what
  `SCENE_BACKBLAST_ACTOR_PLACEHOLDER` asked whether the pool would show; what it hurts is not measured.


SANDSTORM-STRIKE-r0004 (r0004, MP73 BREACH, the radio's rows picked by a Terrorist; its spec is the lane's plan,
`SANDSTORM-PLAN.md` sections 4A to 4A.3, in the agents' mail): from the pick of AIRSTRIKE AT CLIFFS and of AIRSTRIKE
AT DUNES, four times each, every tick: `chopper1`'s translation; every projectile-pool slot born (its launch point,
velocity, flags, timers, each tick's position, the tick it goes off and where); the player's health. It would settle
the helicopter's path against the port's evaluator, the fire windows and the count a pattern, the launch speed and
direction, the impact ticks, a Backblast slot or none, and the pick-to-start delay (settled 2026-12-22: 8.03 s to the first rocket, the port's own).

**Before 2026-12-22 nothing here was measured on the original.** A one-console
LAN game cannot reach the strike: with one console an empty side counts as eliminated and the round ends within about
20 s, BREACH offers no respawn (only the six SUPPRESSION maps do), and the radio is 35 to 45 s of running from a spawn
while a strike runs 45 s (Shadow PC 4's attempt of 2026-12-19, the main controller's relay; that session's records are
labelled with its LOGIN incident by the owner's ruling). What the capture above does not answer, the helicopter's path
between launches (`SI_SCRIPT_MOTION_PLACEHOLDER`) and a joiner's first frame, still rests on reading alone.

### 11.6 The flight on the wire (protocol 24; lane MAPS piece 4; a network adaptation)

The room tells the pages each flying scene round's flight (`SCENE_FLIGHT_WIRE_ADAPTATION`, viewer `net/protocol.ts`):
a `sceneProjectile` phase -- the shared kernel's whole state, the weapon's arsenal name and the ammunition's (not the
record: a page holds the same records by name, `KitTable.rounds`), its frame count, the room tick it is the end of and
the game-frame carry -- at its launch, after each room step in which it met anything (a bounce, a pass, a rest, a dud),
and 'detonated' at its blast, told before that blast's `sceneRound`, which still draws the blast as for every scene
round. The page flies its copy between phases on the same kernel and its own clock (prediction: it never sets it off;
`GrenadeCore.sceneProjectile`); the join envelope's `sceneProjectiles` carries the rounds still flying or at rest, and a
joiner -- or a replay's seek, whose fold keeps each round's latest phase -- brings each to its tick on the kernel with
NO collision (`advanceSceneProjectile`): every contact being a phase of its own, between the latest phase and the target
there is none to find again. A scene rocket's model is turned each frame along the segment it flew (`FUN_003cabe0`
D:L320483-320536 with `FUN_00309200` D:L207498-207503: +X to the normalised proposed-minus-current position, category
0xb9; carried from #1082's reading, not re-read here). The original sends none of this: each console flies its own round
(`FUN_0025ccb0` D:L107302-107309, 11.1). Protocol 24 is the bump that carries it (research 91's paragraph).

One approximation of the port's own, named by the fourth fresh review (F3; drawing only, not before landing): a joiner's
or a seek's copy advances 1/TICK_HZ a room tick from the phase's tick (`advanceSceneProjectile`), where the room flies
`creditStep / TICK_HZ` a step -- more than one tick's time after a server stall, none while it runs ahead. A copy laid
between such a stall and the round's next phase stands short of (or past) the room's round until that phase, which
replaces it; the round's hurt and its blast are the room's alone and unaffected.

The Lite page (`viewer/src/xboxPrototype/walkingGrenades.ts`, a browser adaptation for the Xbox class; SANDSTORM-NEXT,
2026-12-22). *Was*: it heard no `sceneProjectile`, so a Lite seat was hurt by a rocket it never drew. Now it hands each
phase and a welcome's `sceneProjectiles` to the same `GrenadeCore`, on the copy's own clock, the rocket turned along its
flight as above. Held by `viewer/test/xboxLiteSceneFlight.test.ts`, its placement against the full page's drawn model.
Not shown: a rendered Lite page, whether its renderer draws the helicopter's nodes (their moves reach `worldFrame.ts`).

### 11.7 The helicopter on the page (protocol 24; lane MAPS piece 6; a browser transport adaptation)

MP73's helicopter is drawn by the radio's program tree: `airstrike_1` / `_2` sets its valve and calls the shared
`airstrike` (flags 0x22: no copy, one instance), whose `setairstrike` branch and route counters (`strikecliffs`,
`strikedunes`) pick the flight (`follow_path1` / `2`, command 26, `SI_SCRIPT_MOTION_PLACEHOLDER`) and the fire windows
(the disc's WAITs; `sandstormSceneFlight.devdisc`). A page's presentation run writes no valve (PF.R26), so on next the
page's tree took the wrong branch from its second use on. After #1082's c075addf53 and 3a12226448 (their tests taken
with their author kept), rebuilt on next's world:

- **Which actions.** `WorldState.actionHasFlight`: the action's program or any it calls, by name, holds a command 26 --
  a static test of the decoded programs, no map named (on the disc: MP73's radios, MP62's and MP82's jets).
- **The journal.** Each use of such an action enters a tree in the world's journal (`presentationState`): an id, the
  action, its age on the world's clock, and the valves it started from (the room's own; a page's private ones). Finished
  trees are pruned when it is read.
- **The room** sends it with the action's `action` event (`presentation`) to the pages present; a replay's fold keeps the
  newest and ages it to a seek's target. **A joiner is sent none** (the wire reader's F2, 2026-12-19; reading, pending
  review): the original's joiner is replayed, as the press's own message (`FUN_002bb5b0` D:L160626), only the actions
  flagged +0x3f bit 0 whose valve is non-zero (`FUN_002b4440` D:L156776-156778); its handler `FUN_002bb310` runs each
  one's use, `FUN_002b44e0`, at once (D:L160543) or, before its game is ready, from sixteen parked slots (D:L160582)
  when `FUN_002bb0c0` marks it ready (D:L160398-160401) -- the program from its start. On the port's runner of the disc's
  programs MP73's radio valves (`airstrike1` / `airstrike2`) stay 0 through a strike, so its mid-strike joiner is
  replayed nothing and draws no helicopter: the room's welcome carries no journal (`JOIN_SILENT_READING`). MP62's and
  MP82's radio valves go to 1 at the use and stay there, so the original's joiner re-runs THEIR strike from its start,
  time-shifted; the port's joiner, as before protocol 24, runs none (`JOIN_SILENT_READING`'s silence kept: right only
  where the valves stay 0; the cure is LATER 3100, the main controller's choice in favour of the trace, after this head). The rockets a joiner sees are the room's (`SCENE_FLIGHT_ROOM_AUTHORITY_ADAPTATION`).
- **The page** (`hydratePresentation`) runs the action's tree on a private valve store seeded from the journal (the
  world's valves untouched); an aircraft press is never predicted (`ActionPage.predict`), so a refused press steps no
  counter. A live use adds its tree, the trees already running keep their clocks and held voices; a seek, or a live
  `action` that reached the page before its world (`NetPage`'s owed journal), rebuilds -- each tree seeded with the
  valves IT started from (the wire reader's F3) -- the old trees' drawing put back (each pose channel and drawn flag they wrote, noted before
  their first write), every tree started at its turn and the whole stepped on the room's 1/TICK_HZ ticks to the
  journal's age with no one-shot sound, particle or common effect, then the held loops still running resumed. The same
  set a gap behind is advanced instead of rebuilt.
- **The drawing's flag** now runs down a shown node's subtree as the world's `sync` does (after 3a12226448): a node shown
  by a display run re-hides a descendant the world holds off (`chopper1`'s disabled parts) and a flown one.
- **The instance rule** for the shared `airstrike` is next's own (`CALL_FREE_INSTANCE_READING`): #1082's `flightAction`
  admission (02d3eb531f, the owned roots, not taken: LATER 3174) is not needed.
- **Which maps it reaches** (the dev disc through `actionHasFlight`, 2026-12-19, every MP archive): MP62's two radios
  (`airstrike_anim_1` / `_2`, the f18 and its strike), MP73's two (`airstrike_1` / `_2`, `airstrike`) and MP82's one
  (`airstrike_anim_1`, the f18, and `destroy_access2`'s `access_part_fly`, a 0x2d3 flight). No other action. None of the
  five trees calls `camera_jiggle` (the rebuild's silence covers it anyway, the fourth fresh review's F7).
- **What changes on MP62 and MP82 too** (the fourth fresh review's F4 and F5; none of them is offered): their radios' page
  runs take the journal's private valves and are marked `display` -- a shown or hidden node is drawn at once (the world's
  flags untouched), and the flights in the tree draw as before (the motion case skips only a non-aircraft display run; on
  the dev disc a 60 s page run of MP82's tree from the map's start reached no fade of `access_part_fly` either way: a
  test written to hold it, 2026-12-19, could not tell the two apart and was not kept);
  the presser's own page no longer predicts the press (`SWITCH_PREDICT_ADAPTATION` is skipped for an aircraft action), so
  the jet starts on the room's echo, one round trip later. The drawing's flag running down a shown node's subtree
  applies to every display run on every map (the bases' pulse, the escort chopper's run): it is what the world's `sync`
  does.

Way A is the main controller's default of 2026-12-19, the owner's to confirm (HUMAN_TASKS H574). Way B (the room sends the aircraft's pose) is not foreclosed: the journal is the page's only input, and a pose wire
would replace `hydratePresentation`'s caller without touching the world's own state. Not measured on the original: the
original sends neither (11.5's two-console capture would show what a second console draws).

### 11.8 The radio between two strikes (2026-12-22; the wait and the prompt a reading, pending review; the times measured)

**Measured on the original** (r0004, two consoles, Shadow PC 3, 2026-12-22 07:37-07:45Z; the hub recounted every rocket
from the raw logs). After one DUNES call the prompt was back 35.4 to 36.4 s later, watched about once a second by a
caller who stood at the radio. After each of three CLIFFS calls it was absent at 31 to 33 s and present at 42 s. The
three CLIFFS calls of one round fired their first rocket 241 / 243, 258 / 258 and 273 / 273 frames later (console A / B)
and 12, 11 and 13 rockets. DUNES after the three CLIFFS, and DUNES as the first call of the next round, both took the
first pattern (242 to 243 frames, 12 rockets). One round each: n = 1 for the times to the second.

**The wait.** The note and the port had the radio back 10 s after the call. The disc's `airstrike_1` and `airstrike_2`
call `airstrike` with flags 0x201, and bit 0x200 holds the calling sequence until the animation it started has ended: the
command's tick, `FUN_0025d550` (D:L107466-107480), answers not-done while the call slot's instance lives
(`FUN_00270e40`). The menus' runtime (`@s2u/ui` `zanimRuntime`) already did this; the effects' decoder dropped the bit. So
the program is 3 s, the helicopter's whole program (its path is 25.5 s), 7 s, the radio's node on, 20 s, the last voice
line's call: the radio back at 35.5 s and the program over at 55.5 s. Nothing was fitted. The bit is now `EffectOp` `call`
`holds`, and `WorldState` holds the caller on it. A count over the multiplayer maps' `CZANIM` and `MZANIM`: MP73's two
calls, and on every map the same scope-iris programs (`reset_iris_effect_*`), which no `EffectRun` runs.

**The prompt.** `PROMPT_WHILE_RUNNING_READING`: the original offers an action by its type and reach alone (`FUN_005937c0`:
`FUN_005aa240`, `FUN_00594350`, then `FUN_00544ca0(.., 0xd, ..)`), never by whether its program runs. That test,
`FUN_002b46f0`, stands at the press (`FUN_00592d50` D:L452009) and at a menu row (`FUN_0022ef10` D:L81202). The
measurement agrees: from the stand used, the crosshair is on `radio_call_1`'s plate, whose program runs until 55.5 s after
a CLIFFS call, and the prompt was back by 42 s. The port hid the prompt while the program ran (LATER 976's reading). Now a
disc switch's prompt follows its node, and a press in that time is taken and does nothing. A Forge switch is as before
(`USED_SWITCH_PROMPT_ADAPTATION`).

**The menu, measured** (r0004, MP73, Shadow PC 3, 2026-12-22 about 10Z, the crosshair on `radio_call_1`'s plate, times
from the pick key, good to about 0.5 s; read off its press logs and pictures). Two CLIFFS calls: after the first the menu
stayed shut at 40.97, 51.95 and 54.22 s and opened at 56.49 s; after the second it stayed shut at six presses from 40.97
to 53.02 s and opened at 55.29 s, both times listing CLIFFS and DUNES. So it opens between 54.2 and 55.3 s, and 55.5 s
holds within the timing's error. After a DUNES call it was open at 40.97 s and listed CLIFFS alone.

**The other plate, measured** (the same day and PC, about 10:50Z, the crosshair on `radio_call_2`'s plate, one recording
each, n = 1; as reported by the capture's seat; times from the pick key's send, which landed up to 1.1 s before them). The two
change places: after DUNES the menu was shut at 40.97, 51.95 and 54.25 s and open at 56.52 s with both listed; after CLIFFS it
was open at 40.97 s and listed DUNES alone. So a plate stays shut until its own strike's program has ended.

**CLIFFS against DUNES (re-read 2026-12-22).** The two radio programs are the same but for `setairstrike` 1 or 2, and both
wait on the one helicopter program `airstrike`, whose two paths last 25.5 s each. So the disc brings the prompt back at
35.5 s after either call. The CLIFFS looks were 9 to 11 s apart: "absent at 33 s, there at 42 s" holds 35.5 s and does not
measure it. No separate end at 34 to 35 s is needed, and none is on the disc.

**Measured: a press between the return and 67 s** (r0004, MP73, Shadow PC 3, 2026-12-22, as reported; one call each, n = 1;
the pictures still to come). *Was "not captured".* The crosshair on `radio_call_1`'s plate, which is CLIFFS' own record:

| the call | seconds after it | the prompt | Cross |
|---|---|---|---|
| CLIFFS | 41.2, 46.4, 51.5 | on the screen | no menu |
| CLIFFS | 56.6 | not reported | the menu, both targets |
| DUNES | 41.0 | not reported | the menu, CLIFFS alone |

The rule behind it is a reading, `RADIO_SAME_ROW_BUSY_READING`: one test, "this record's program is not running"
(`FUN_002b46f0`; r0004 `FUN_002b6160` D4:L165559-165575), asked at two places of two records. The PRESS asks it of the
plate's own record (`FUN_00592d50` D:L452004-452014; r0004 `FUN_00598580` D4:L492867-492878); each ROW asks it of its own
target (`FUN_0022ef10` D:L81199-81204; r0004 D4:L87531-87540). By the disc the program called ends at 55.5 s; the recording
brackets that (shut at 51.5, open at 56.6) and does not measure it. From `radio_call_2`'s plate the two should change places
(after DUNES no menu, after CLIFFS the menu with DUNES alone): recorded since, and they do (above).

**A row picked with the plate busy (a reading, pending review).** The command menu has a button of its own, which asks
nothing of the plate. 41 s after CLIFFS it lists DUNES, and the original runs the pick: `FUN_0022f000` starts the row's
action after its type test alone (D:L81226-81238; r0004 D4:L87557-87572), and the start refuses only a program running on
that same record (`FUN_002b44e0`; r0004 `FUN_002b5ef0` D4:L165466-165533). The port does the same.
Not measured.

**The crosshair on the radio without a prompt.** `radio_call_1` and `radio_call_2` are two thin plates before the radio's
body (`radio_good`), with a gap between them. Two units to the side of the measured stand, at the same look, the ray
meets the body and no action. The original showed no prompt at two such stands either ((931, 1158) and (933, 1163), one
console). That is what stopped the browser spec's DUNES case; the page was right.

Held by `viewer/test/sandstormRadioReturn.devdisc.test.ts` (both targets from 1 s to the return; the recorded presses and
menus on the page, the 55.5 s, the other plate; the refusals; the three patterns, each target's own count, a new round), `match/test/roomSwitchAgain.devdisc.test.ts` (the room's answer to
either row at 11 and 33 s, and the second call at 67 s) and `match/test/radioMeasuredPose.devdisc.test.ts` (the gap).

## 12. The radio's press admitted by the action pick (lane MAPS piece 7, 2026-12-19; reading, pending review)

This part isn't published.

**The original** (`FUN_005aa6e0`, D:L464096-464193, re-read for this section and again by the piece's second fresh
review): the query's length is the larger of 600 and the held weapon's `FUN_003d27f0`, clamped by the scene's camera
field `+0xec` (D:L464097-464109). The walk runs over every hit (D:L464133-464194). A hit with no material slot is not
opaque (D:L464145-464147), nor is one whose node is of the excepted kind (D:L464148), nor one whose material's flag byte
has bit 0 or bit 1 set, or whose penetration is 0.98 or more with bit 4 clear (D:L464149-464156); every other hit is
opaque. One bound serves both records, starting at the query's length plus one, squared: the nearest opaque hit is the
opaque record, and when it is also nearer than the bound it tightens the bound and drops any action record beyond it
(D:L464162-464170); a hit that is not opaque and whose node holds an action (after a door-class test,
D:L464171-464180) becomes the action record when it is nearer than the bound, and tightens it (D:L464181-464193). `FUN_005aa240`
(D:L463856-463899; re-read by the second review) takes the action record, else the opaque one, and judges range
(strictly inside) and elevation (unless -1) on that record's own intersection, the player's current action being the
record at or over the hit node (`FUN_005aa470`). Two calls ask it, at two times (re-read by the third fresh review and
by me, 2026-12-19): the action button opens the command menu (`FUN_00592d50` D:L452004-452013) on the record picked
WITH reach (the second argument 1), only when it passes the type test (`FUN_00594350`), its mask shares a bit with the
seat's team word (D:L452008) and `FUN_002b46f0` finds it available (D:L452009: not running, not a spent one_shot); and
`FUN_0022ef10` (D:L81181-81211) enables each NODEACTION row while the current record, picked WITHOUT reach (D:L81192:
the second argument 0 skips the range and elevation block, D:L463872-463900), is a tcm record, then holds the ROW to
the type test, its mask and its availability. Nothing on that path casts a second, every-face line.

This part isn't published.

**Measured on the port against itself** (`match/test/radioStandSweep.devdisc.test.ts`, the dev disc, 2026-12-19; not
the original): the real page -- a `WalkMode` on MP73's hull, its own third-person camera pass, its commands the actual
`Room`'s -- at every settled stand within the radio's range and 8 u past it, every 4 u, over a fan of yaws and pitches;
wherever the page's own action query shows the CALL AIRSTRIKE prompt the row is pressed. 475 stands, 429 settled, 116 with the prompt shown: all 116
admitted (57 taken, 59 refused `busy` with the strike already running), none refused by the pick. Where the ORIGINAL
offers and takes the press as a second console's host is not measured (the lane's C5); on one console: 12.2.

### 12.2 A menu row asks no distance (2026-12-23; reading, pending review; the original's calls measured)

**The rule, read** (`RADIO_ROW_NO_REACH_READING`): `FUN_0022ef10` (D:L81181-81211) enables a NODEACTION row while the
current record is a tcm record, and asks for that record with `FUN_005aa240`'s second argument 0 (D:L81192), which skips
the range and the elevation (D:L463872-463900). The row then runs without another look at the plate (`FUN_0022f000`
D:L81226-81238). The command menu has a button of its own (11.8). Only the action button's open asks the reach
(`FUN_00592d50` D:L452004), as the prompt does. A face counts from its front alone (`FUN_002d2890`; research 281 s4.3)
unless its node's `+0x80` bit 1 is set; at `radio_call_1` the running game holds 0x1 there, bit 1 clear.

**Measured on the original** (r0004, MP73, a LAN game on one console, a Terrorist standing, no memory written; the menu
opened by its own button, the action button's flag 0 throughout; the feet and look at the pick's own frame):

| try | feet | yaw, look pitch | distance | row | strike |
|---|---|---|---|---|---|
| control, twice | -- | -- | 20.2, 18.9 | offered | called |
| T2, T2b | (902.465, 105.0, 1142.745), (901.024, 105.0, 1143.088) | -131.84, -6.85; -130.30, -6.90 | 52.0, 52.9 | offered, no prompt | called |
| T3, T3b | (875.560, 105.004, 1115.516), (875.653, 105.004, 1115.138) | -133.07, -3.91; -132.35, -3.91 | 90.2, 90.3 | offered, no prompt | called |
| T4, T4b | (802.984, 105.0, 1173.686), (802.668, 105.0, 1173.007) | -90.83, -2.50; -91.17, -2.45 | 139.6, 140.0 | offered, no prompt | called |
| the room's wall between, once | (915.130, 105.004, 1200.180) | -44.01, -8.62 | 36.7 | not offered | -- |

In each call the action record named `radio_call_1`; the first rocket was first seen 243 to 274 frames after the pick. With
the reticle beside the radio the row was not offered. From the plate's east side it was never named, at 346 units and more.

This part isn't published.

**Not measured**: a player's body between the reticle and the plate (the original's read as
blocking, research 84; the port's pick passes it); a far plate the camera sees over cover the head does not; any call past 140 units with the plate under the
reticle (no such place was reached); the inbound call's
sound (nobody has listened); the camera's own matrix; a second console's admission. The ray's length stays
`ACTION_PICK_EXTENT_PLACEHOLDER`: past the original's 600 units or the weapon's range the port still offers the row.

**The port**: `ActionPage` names the current record for the rows without its reach (`namedWithoutReach`) and keeps the
reach for the prompt and the action button; the room's re-pick (section 12) asks none either. The rule is every radio's (MP61,
MP62 and MP73 have them), not MP73's alone; the original was watched at MP73 only. At the six far stands, with the original's
yaw and look pitch, the port's own reticle meets the plate 0.06 to 0.27 units from the original's hit point (dev disc,
2026-12-23). Held there by `match/test/radioRowFar.devdisc.test.ts`, and by `radioMaterialAdmission.devdisc` and `viewer/test/actionPage.test.ts`.

### 12.1 Placeholders and readings (lane MAPS piece 7)

This part isn't published.
