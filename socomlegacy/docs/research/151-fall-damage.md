# 151 -- Fall damage: the landing's speed, its sound and its damage from one rule (FALL-DAMAGE)

Written 2026-10-03 for the owner's defect on the playable page, the match: "fall damage makes the fall damage sound but
deals no damage" (the owner, 2026-10-03), and his rule for it: "something we must try our utmost to derive from the
original, if not we place a placeholder and note loudly as such based on inferences". Sources: the retail
decompilation `C:/Projects/socom_pc/game/analysis/socom2_game.elf.decomp.c` (`D:L<n>` = its line; `FUN_<addr>` its
functions; cited, never pasted); the seal tuning table (`RUN/READERC.ZAR` `dynamics.rdr`, research 17 §8 of the desktop
project as [research 80](80-the-jump.md) and `packages/viewer/src/physics.ts` carry it: `FALLING_DAMAGE_LIGHT/HEAVY/DEATH`
6.2 / 9.1 / 12 metres, the world's x 10, at gravity 235); reCOM for the names (`research/recom/src/gamez/zCharacter/
char_dyn.cpp:21-35`, `zSeal/zseal.h:448-452`). It stands on [research 80](80-the-jump.md) (the landing, `FUN_005af590`),
[81 §6 and §9](81-sounds.md) (the landing's sounds), [85 §12](85-grenades.md) (the blast knock), [91 §5, §6, §21](91-the-round.md)
(the round's damage). **Confidence: reading, pending review** -- every
value below is transcribed from the decompilation and the table and held by unit tests; none is measured against the
original running (§7 says what would).

Amended 2026-11-11 (FALL-DEATH-LAND, §3.6) for the owner's v0.4.18 report: "when players fall to their death their
character just crouches where they fell instead of being a dead body on the ground". **Confidence: reading, pending
review.**

Amended 2026-11-24 (R4P-104; seat-kill's re-read at r0004): **the x 1.2 is the dive's landing's, not the knock's**, in
both builds (§2.6, §3.4). `FUN_00580360` (r0004 0x585900) is reached only with `dive_to_prone` in play; a knock's landing
calls `FUN_005ac1f0` at the plain contact speed. The port read the knock at x 1.2 and the dive at its plain speed: both
corrected; an escortee's landing online plays class 0's clip (§3.4). **Confidence: reading, pending review**; capture
Q-104 / IQ-073 (§6) makes it proven.

Amended 2026-11-24 (R4P-104's fold of the non-author second read, `r4p104-fall.second-read.md`; reading, pending
review): (C1) the dive's landing pops and pushes on its DEAD branch only, a living body returning 1 with nothing pushed --
the wording R4P-104 had replaced was right (§2.6, §6); (C2) body `+0x105c` bit 3 has more than one setter, so "a
player's dive never carries it" is not established (§2.6, §5, §7); the online AI spare covers any AI-controlled body, the
port's flag standing for "is an escortee" (§3.4). No behaviour of the port changes with this fold.

## 0. Answers

- **What the original measures**: the landing's **contact speed** (units a second, downward) -- the value `FUN_005af590`
  / `FUN_005af930` hand `FUN_005ac1f0` (D:L466656, D:L466836-466844) -- against three speeds the table's loader computes
  from the three `FALLING_DAMAGE_*` heights (§2.1). Not the apex's height, not the airborne time.
- **One threshold for the sound and the damage**: the light speed `DAT_0044c280` = 170.70 a second (a 62-unit fall).
  Over it the landing is class 1 and up, hurts, and the hurt SEAL's `CHRSND_DAMAGE` voice plays (research 81 §9); at or
  under it the landing is soft, free, and only the material's `LANDSOUND` plays (§2.2-2.3).
- **The damage**: every one of the six parts, the head too, loses `max x f`, `f = (v - 170.70) / (237.49 - 170.70)`
  clamped to [0, 1] -- linear, no table, no armour step, lethal at 237.49 (120 units) where every part is 0 (§2.3).
- **The hit's effect**: the health bar (the reaction `FUN_005a54d0(actor, 3, 7)`: part 3 BODY, cause 7 a fall), **no
  flinch** (cause 7 is excluded), the hit clips come from the landing itself (class 2: `Hit` / `Hit stomach`; class 3
  `Land forward` and the death), the exertion meter +0.33 / +0.66 (§2.4).
- **Who runs it**: the victim's own console only (the controller's `+0x34` false), as a blast's damage is (§2.5). In
  the port the room runs every player's mover, so the room is every victim's console: it reads the landing it measured.
- **The defect's cause** (§1): the room already applied the damage (`applyFall`) but told no one -- the page's health bar
  learns its health from the `hurt` event alone -- so the owner heard the voice (the page's own landing, the same
  speed) and saw a full bar. Fixed: the room sends `hurt` (part 3) and reports it (§3). (The 2026-10-03 fix also read
  a blast knock's landing at x 1.2; R4P-104 moved the factor to the dive's landing, §2.6, §3.4.)
- **Placeholders added**: none. One gate not read (§5), registered as `owed`. FALL-DEATH-LAND (§3.6) adds one reading,
  `REMOTE_FALL_DEATH_POSE_READING` (§5).
- **The landing that kills** (FALL-DEATH-LAND, §3.6): `FUN_005af590` runs the damage BEFORE it picks the clip
  (D:L466656), so a body the fall kills -- a wounded one from a light or heavy drop as well as anyone from a deadly one --
  is class 3: `Land forward` in the death state 8, no coin, held (D:L466658-466664).

## 1. The defect and its cause

The page sounds its own landing from its own mover (`main.ts` `play.onEvent` -> `walkSounds.playEvent` ->
`GameAudio.onLand(speed, material)`, `audio.ts`): `@s2u/sound`'s `landingClass(speed, landSpeeds(g, h))` picks the
class, `landingSounds` the material's `LANDSOUND` / `.BONE_BRK_1`, and `landingHurts(cls)` (class 1 and up) adds the
character's `CHRSND_DAMAGE` (`.SEAL_DAMAGE`) -- the "fall damage sound" the owner heard. The room (`packages/match/src/
room.ts`, `run`) read the same mover's landing on the same commands and called `applyFall(p.health, landing.speed)`
(the health lowered, a death killed) -- and that was all: no `hurt` to the victim's page, whose HUD bar moves only on
`hurt` (`netPage.ts`: `case 'hurt': hud.setHealth(...)`), no combat report. So the bar stayed full until the next bullet, which then showed a health already lowered.

Two smaller faults found on the way: `damage.ts` held the two speeds as rounded literals (170.7 and 237.5) while the
sound used the exact `g x sqrt(2h / g)` (170.7044..., 237.4868...), so a landing between 170.7000 and 170.7044 took a
hair of health with no hurt voice; and the x 1.2 of §2.6, which the 2026-10-03 task put on the blast knock's landing
(corrected by R4P-104: it is the dive's).

## 2. The rule in the original

### 2.1 The three speeds (`FUN_0059ba80`, D:L456671-456682)

The seal table's loader reads `FALLING_DAMAGE_LIGHT`, `FALLING_DAMAGE_HEAVY`, `FALLING_DAMAGE_DEATH` into the table's
`+0x24..0x2c` over static defaults `0x3fa66666` / `0x40266666` / `0x41000000` (1.3, 2.6, 8.0 -- reCOM's own defaults,
`char_dyn.cpp:21-23`), multiplies each by the world scale `DAT_003dfe10` (10: metres to units), then writes
`+0x30..0x38` = `g x sqrt(2h / g)` with `g` the table's `+0x00` (`DAT_0044c250`, 235). reCOM names them `m_fallDist[3]`
and `m_landSpeed[3]` (`char_dyn.cpp:24-35`, the same formula). The retail disc's heights are 6.2 / 9.1 / 12 metres
(research 91 §5's row; `physics.ts` reads them by name): **62, 91, 120 units**, so the speeds are:

| | height (units) | speed (units/s) | `DAT_` |
|---|---|---|---|
| light | 62 | sqrt(2 x 235 x 62) = **170.704** | `0044c280` |
| heavy | 91 | sqrt(42770) = **206.809** | `0044c284` |
| deadly | 120 | sqrt(56400) = **237.487** | `0044c288` |

(`g x sqrt(2h / g)` = `sqrt(2gh)`; the loader's form is kept in `damage.ts` `fallSpeeds`.) The port computes them from
`SEAL_TUNING.gravity` and `SEAL_TUNING.fallingDamage` (`@s2u/scene`, research 17 §8's values) in three places --
`@s2u/sound` `landSpeeds`, `mover.ts` `landingClass`, `net/damage.ts` `fallSpeeds` -- and `packages/viewer/test/
fallDamage.test.ts` pins the three equal.

### 2.2 The class and the sounds (`FUN_005ac1f0`, D:L464866-464927)

`FUN_005ac1f0(speed, actor)`: the material under the actor (`FUN_002dc1d0(actor+0x400)`, clamped to the soils count
`DAT_0044f354`) gives its `LANDSOUND` handle (the soils table `DAT_0044f358`, `+0x14`; research 81 §4). With the actor
in state 8 (dead) or 10, the fraction and the class are 0 (D:L464887-464888, D:L464898-464899). Else the class
(D:L464900-464907): 0 at or under the light speed; 1 over it; 2 over the heavy; **3 at or over the deadly** (`<=`). The
sounds (D:L464908-464927): class 0 and 1 the `LANDSOUND`; class 2 `.BONE_BRK_1` alone (`DAT_0044d580`); class 3 both --
as research 81 §9 has it and `@s2u/sound` `landingSounds` plays it. No damage voice is in this function: the hurt voice
is the reaction's (research 81 §9, `landingHurts`; the call inside the reaction is not traced -- traced since: research 205
§2.2, `FUN_005477a0` -> `FUN_00597b00` for a body left alive; `landingHurts` removed 2026-10-04).

### 2.3 The fraction and the loop (D:L464889-464897, D:L464941-464950)

`f` = 0 at or under the light speed; 1 at or over the deadly; `(speed - light) / (deadly - light)` between. The heavy
speed is not in `f`: it only picks the class (the clip, the sound, the meter). Then, for each of the six parts
(`actor+0xffc + 4i`, i = 0..5; the order of research 91's vocabulary: head, rarm, larm, body, rleg, lleg), `health -=
max x f` with `max` at `+0x1014 + 4i` (the part's maximum, `character.rdr`'s MP rows: 8 / 30 / 30 / 50 / 30 / 30), and a
result under 0 is written 0. **No armour step** (the bullet's `FUN_003c7400` is not called), **the head included**, and
the subtraction is from the maximum, not the health left: two landings of the same speed take the same amount twice.
Dead when the head or the body reaches 0 (`FUN_005a54d0`'s test, D:L461376-461380) -- at the deadly speed every part is 0.

### 2.4 The reaction (D:L464951; `FUN_005a54d0` D:L461370-461411)

`FUN_005a54d0(actor, 3, 7)`: part 3 (BODY), cause 7 (a fall; research 91 §3's cause codes). Alive: `FUN_005477a0(overall,
actor, 0)` -- the health bar (research 91 §6: the only HUD damage cue) -- and, with the overall health (`+0x1044`) lower,
a flinch **unless the cause is 7 or 4** (D:L461402): a fall plays no flinch; its clips are the landing's own
(`FUN_005af590` by the class: 2 `Hit` / `Hit stomach` on a fair coin, 3 `Land forward` and state 8, research 80 §2.4 and
§6c, `mover.ts` `LANDING_HIT_DRAW_READING`). Dead: `FUN_005477a0(0, actor, cause)`, no flinch either. Before the loop
(D:L464933-464940) class 2 raises the exertion meter by 0.66 and class 1 by 0.33 (`FUN_00578150`; research 84 §8 --
the raise is read there, the landing's call is not ported: §6).

### 2.5 Who runs it, and the death (D:L464928-464931, D:L464952-464957)

Before any of the meter, the loop or the reaction, the function asks the actor's controller (`actor+0xc0`, vtable
`+0x34`): true, and it returns class 0 having played the sound only -- **the damage runs on the victim's own console**
(research 91 §21 reads the same `+0x34` as "the controller is remote"; §15 lists falls and blasts as victim-local,
bullets as shooter-resolved). A death the fall caused (alive before, dead after, `f` > 0) sets the actor's killer to the
local player (`FUN_00547aa0(actor, localId, 0)`) and the cause to 0xfd (`FUN_00547a90`): "%s falls to their death",
the weapon name "falling damage", a suicide's -2 (research 91 §5, §8, §10).

### 2.6 The callers

- `FUN_005af590(speed, actor)` D:L466656 -- the landing on the floor (research 80 §2.4): the class back decides the clip.
- `FUN_005af930` D:L466836 / D:L466844 -- the fall's own tick on contact, with the contact speed (`uStack_4`) or the
  stored `+0x1364`.
- **The blast knock's landing** (`Fall forward` / `Fall backwards` in play at the contact, research 85 §12; r0004
  0x5b5a64-0x5b5a88 and 0x5b5e64-0x5b5e88): `FUN_005ac1f0` directly, at the **plain** contact speed (r0004
  0x5b5aa8-0x5b5aac) or the kept `+0x1368` (0x5b5b60-0x5b5b64) -- r0001 D:L466836, D:L466844, D:L466929, D:L466937. No
  factor (R4P-104).
- **`FUN_00580360(speed, actor)` D:L441912-441950 (r0004 0x585900) -- the dive's landing.** Its two callers are both
  under `dive_to_prone` (the clip word r0001 `DAT_003def08` / r0004 0x40a0d8, matched by each build's registration:
  r0001 D:L495336, r0004 the store at 0x5ea248): the landing dispatcher with that clip in play at the contact
  (D:L466908-466914; r0004 0x5b5ce4-0x5b5cfc), and the body's tick with the dive's clip on top and the velocity zero
  (D:L418158-418166; r0004 0x556490-0x55649c), with the kept speed `+0x1364` (r0004 `+0x1368`), then zeroed. With body
  `+0x105c` bit 3 clear (D:L441923; r0004 0x585938-0x585948) and the controller local, **`FUN_005ac1f0(speed x 1.2,
  actor)`** (D:L441929; r0004 0x585980-0x585994, the literal 0x3f99999a). After the call the pop of the stack, the
  `+0x375 = 2` write and the push (`FUN_005a0950(actor, 3, 2)`, then `FUN_00588bc0`) are the **dead** branch -- under the
  alive bit `+0xe1` bit 4 clear, returning 0 (D:L441930-441946) -- while a **living** body returns 1 with nothing pushed
  (D:L441948; r0004 0x585998-0x5859a4 -> 0x585a20-0x585a4c). The dispatcher's call (D:L466914) is the `else` of the
  ordinary landing `FUN_005af590` (D:L466910), so a living dive's landing plays no landing clip at all. (R4P-104 had
  written this as the alive branch; the non-author second read corrected it, C1: the wording before R4P-104 was right.)
  So a dive carried off an edge hurts from a lower drop than a walk-off's: 142.3 a second (a 43-unit fall) instead of
  170.7. Until R4P-104 this note (and `damage.ts`) read the function as the knock's (LEADS L16); seat-kill's r0004
  re-read (2026-11-24) matched the clip words by each build's registration. **Bit 3 of `+0x105c` has more than one
  setter** (the second read's C2; reading, pending review): `FUN_005594b0` (r0004 0x55e7d0, its store at
  0x55e870-0x55e884), `CAiSRescued`'s event 0 online, on an AI state's body (research 179 s8.13, research 180 U13);
  r0001 `CMission::LoadVehicle` (`FUN_002b28d0`, the store at 0x2b2c94; D:L155873-155876), on a non-AI body (its
  controller's vtable +0x38 answering 0) loaded as the first `vehicles.rdr` entry when the mission flags `+0x140` hold
  0x1000 -- in r0004 the same (0x2b46b4) -- and in r0004 a third, `CRemoteCtrl::SetAiNetState` (0x5749e4), a once-only
  latch when a remote AI copy is rescued. That first entry looks like the local player's SEAL (inferred, not traced): if
  so, a player's dive takes no damage in any mission with that flag. Which missions set 0x1000, and whether an online
  player loads through that path, are not traced, so "a player's dive never carries it" is **not established** (§5,
  `DIVE_LANDING_BIT3_READING`).

## 3. The port

### 3.1 The measurement

Unchanged: the room runs every player's `Walker` on the commands the page sends (`MoverSim`), and the walker's `land`
(`mover.ts`) records the landing -- `speed = max(0, -vy)` at contact, the class by `landingClass`, the clip -- the
same tick the page's own mover does on the same commands (research 91 §15, `netcode.test.ts`'s heavy landing: one clip
on both ends).  The room reads each landing once (`Player.lastLanding`, typed `Landing | null` now).

### 3.2 The damage and the `hurt` (`room.ts` `fallDamage`)

On a new landing: the speed (a dive's x 1.2, §3.4); `fallDamageFraction` (`damage.ts`); none, nothing more. Else
`applyFall` (every part `max x f`, no armour), then **`hurt` to the victim's page** -- `{ health, from: the feet, part: 3 }`,
the reaction's part and the message a round's hit sends (research 91a §7) -- the page's `netPage.ts` moves the bar on
it as it always has; **no `flinch`** (cause 7); the combat report (§3.3); a death `kill(p, null, null, 'fall')` as
before ("%s falls to their death", -2, the body held in `Land forward`: `Walker.dead`). The protocol is unchanged
(`hurt` existed, every field as before; `CombatReport.request` is a string): no bump, nothing additive. An older page
receives a `hurt` it already understood.

### 3.3 The combat report

When the room's `combatReport` option is on: one `applied` report to the faller alone, `request: 'fall'`, `part: 3`,
`attacker` = `target` = the player (`selfDamage: true`; the game sets a fall's killer to the player, §2.5),
`rawDamage` the loop's take before the clamp (`sum(max x f)`; no armour, so it equals `damageApplied` while every part
stays over 0), `point` the feet, `distance` null, `weapon` null. 

### 3.4 The dive's x 1.2 (R4P-104, 2026-11-24; was "the knock's x 1.2")

`Landing.dived` (`mover.ts`): true for the landing of a dive carried off an edge -- the traversal's dive goes on in the
air (LATER 1816: current to the floor, research 86 s6.1, `DIVE_AIR_END_READING`) and marks the walker's fall
(`Walker.markDiveFall`); the walker's next landing, if not a knock's, is the dive's, the mark cleared at every landing,
placing and knock, and at a death in the fall (the death pops the dive: `Walker.setAirborne`, research 86 s6.1).
`DIVE_LANDING_SPEED_FACTOR` = 1.2 (`damage.ts`): the room reads a dived landing at `speed x 1.2` (`room.ts`
`fallDamage`), and the walker asks its `fallKills` at the same scaled speed (the room's closure unchanged). A knock's
landing (`Landing.knocked`) is read at its plain speed. The class, the clip and the sound stay the mover's own at the
contact speed (the game's `FUN_005ac1f0` call with x 1.2 would also pick the sound by the scaled speed, which the page
does not do: §6). The port's dive landing is the dive's own since LATER 1816 (2026-12-18, reading, pending review):
alive, no clip and the stance kept prone (0x585900 / `FUN_00580360` pushes nothing, D:L441948); dead, `Land forward`
(its dead branch, D:L441930-441946). *Was:* the walker's ordinary landing, its clip by class, then the stand (§6).
`KNOCK_LANDING_SPEED_FACTOR` is removed. (The second read's C1, checked against the code at this fold: R4P-104 adds no
clip to a living body's dive landing -- `Landing.dived` changes only the speed the room's damage and the walker's
`fallKills` ask read; a body that ask kills is the dead branch's.)

**Online AI bodies (R4P-104; research 391 §2.11).** r0004's `FUN_005ac1f0` twin (0x5b1e80) returns class 0 after the
landing's sounds for an AI-controlled body in a network game (0x5b2168-0x5b21a4): no damage, and the ordinary landing
picks class 0's clip, `Jump land hard` (D:L466676-466678). The rule covers **any** AI-controlled body (its controller
`CSealCtrlAi`) on the console that runs it, in a network game -- not a named set of bodies. The port's flag
(`Walker.onlineAi`, set by match `hostageFollow.ts` alone) stands for "is an escortee" (Extraction's hostages; Escort's
VIPs are the same followers): that the original's online AI bodies are exactly those is an inference (the `vehicles.rdr`
NPCs, research 175 / 193; no other online AI spawn was checked; the second read's "PARTLY"). Their damage half was
already r0004's -- the room's `fallDamage` runs over players' landings alone -- and is held since this fold by match
`hostageFall.test.ts`'s room case (a hostage dropped 130 units in a running room: alive, health unchanged); their
living landing over the hard rate plays `landHard` (`AI_ONLINE_LANDING_CLASS`), the landing's `cls` (the sound's)
kept. The CPU seats keep fall damage (`MATCH_BOT_FALL_ADAPTATION`, §5): the spare
keys on the controller's class, never on `sim.ai`. r0004's online landing has no 10-second grace (0x5b52d8-0x5b5300;
research 391 §6.1) and the room has none.

### 3.5 The sound (unchanged) and the one-quantity test

`GameAudio.onLand` is untouched. `packages/viewer/test/fallDamage.test.ts` holds that the damage's speeds are the
sound's (`landSpeeds`) and the mover's (`landingClass`) exactly, and that over a sweep of speeds a landing is classed
hurt (`landingClass(v) >= 1`; until 2026-10-04 `landingHurts`, voiced hurt, removed with the voice moved to the damage
reaction, research 205 §2.2) exactly when `applyFall` takes health.

### 3.6 The landing that kills (FALL-DEATH-LAND, 2026-11-11)

**The defect.** The owner, v0.4.18: "when players fall to their death their character just crouches where they fell
instead of being a dead body on the ground". The mover's `land` picked the clip from the speed alone; the room's
`fallDamage` ran after the command's step and killed. A wounded player killed by a light drop (62-91 units) landed
`Jump land hard` (`seal_land_hard`, a crouch), by a heavy one (91-120) `Hit` or `Hit stomach`; the `dead` setter turned
only a get-up into the held `Land forward`, so when the clip ran out the corpse went back to the ground state. The kill
names no clip for a fall (`deaths.ts` `deathClip`), so every viewer drew that pose: the page's own body (its own mover),
the others (the room's mover through the snapshots) and the replays (`replay/fold.ts` holds only `Land forward` /
`Land backwards`).

**The original's order.** `FUN_005af590` calls `FUN_005ac1f0(speed, actor)` first (D:L466656); on the victim's console
it lays the damage and runs the reaction `FUN_005a54d0(actor, 3, 7)` (D:L464954), which kills a body left at 0. Back in
`FUN_005af590` a body whose alive bit (`+0xe1` bit 4) is clear is forced to class 3 (D:L466658-466660), and over the
hard rate class 3 pushes `Land forward` (`DAT_003deee8`) in state 8 (D:L466663-466664) -- the coin of class 2
(D:L466667-466669) is never drawn. Cause 7 plays no death clip of its own (D:L461387).

**The port.** The order is kept on the console that applies the damage: the mover asks `Walker.fallKills(speed)` before
its pick, and a yes is a corpse's class 3 (`Land forward`, no coin); the room answers it on every living player's mover
(`p.sim.walker.fallKills ??=`, beside `lookContext`) with `damage.ts` `fallKills` -- `applyFall` on a copy of the same
health, the deathless seat never -- and `fallDamage` then lays the damage and the kill as before, on the same command.
The landing's `cls` stays the speed's class: it is `FUN_005ac1f0`'s, the one the sound is picked by (D:L464896-464925);
only the clip follows the forced class. The kill sets `Walker.dead` on that command, so `Land forward` holds its last key
and the stick never cuts it (`runClocks`, `interrupted`). The page has no `fallKills` (its health is the room's word,
heard after the landing): its own mover lands as the living do, and the `kill` (how 'fall') reaches it through
`WalkMode.setDead(true, { fall: true })` -> `Walker.diedOfFall`, which turns a `Jump land hard`, `Hit` or `Hit stomach`
still playing into `Land forward` at the phase reached (both started on the same command) and holds it. A kill heard
once that clip is off -- run out (`Jump land hard` 0.9025 s, the hits 2.8-3.5 s) or cut by the stick past its
NoInterrupt (`Jump land hard` from 0.3325 s; the review's F1) -- finds the ground state: while that hard landing is
still the mover's latest (on the floor since, no landing after it) the body lies in `Land forward` at its last key, as
the room's has by then (`Land forward` runs 0.33 s). The others' copies and the replays follow the room's mover
unchanged (`bodyOf`'s action; `heldLanding`).

**Why the hook and not the `dead` setter alone.** Turning the clip in the setter when the room's kill arrives would draw
the same pose, but after the pick: the room's landing record would name the living's clip, and the class-2 coin would be
drawn for a body the original never draws it for. The hook keeps `FUN_005af590`'s order -- the damage's answer, then the
pick -- on the console that applies the damage; the page's `diedOfFall` is the round trip's correction, not a second
rule.

## 4. Tests and the registry

| test | holds | data |
|---|---|---|
| `packages/viewer/test/fallDamage.test.ts` | the three speeds from the table, equal in the sound, the mover and the damage; the landing's class and the damage share the light speed; `f`'s shape; the six parts, no armour, the clamp; the dive factor, no knock factor (R4P-104) | none |
| `packages/match/test/roomFall.test.ts` | the room: a landing over the light speed takes `max x f` and sends `hurt` (part 3, no flinch) to the victim alone; one under sends nothing; the deadly one kills as a fall (-2); one `hurt` a landing; a knock's landing at its plain speed, and a dive carried off a 50-unit edge at x 1.2 beside a walk-off that takes 0 (R4P-104); a match bot (`sim.ai`) keeps fall damage; no grace at the round's first tick; the combat report | none |
| `packages/match/test/hostageFall.test.ts` (R4P-104) | the landing clip: an escortee's walker (`onlineAi`) dropped 130 / 100 lands `landHard` alive, its `cls` 3 / 2 kept for the sound; a player's walker still lands `landDeath` from 130; and (the second read's fold) the damage: a hostage dropped 130 units in a running Extraction room lands alive, its health unchanged | none |
| `packages/match/test/roomFall.test.ts`, "a fall on Frostfire" | on the MP2 fixture's own ground: a SEAL stood at (531, 202, 905) on the 202 level and walked west leaves its edge at the 15th tick and lands on the 100 floor 102 lower (219-223 a second, class 2, `Hit stomach`): the room takes `max x f` (f 0.72-0.79) and sends one `hurt`. The ledge comes from a scan of the fixture's collision for walkable edges over a 62-unit drop (2026-10-03; the probe was not kept): the 202 level's west edge at x ~525 over z 885-1065, and its east edge at x ~675 (z 885-1115) over the 142 deck or the 100 floor; the 230 level at x 771-945, z 805-989 falls 130 to the floor (deadly) | fixture |
| `packages/match/test/roomFall.test.ts`, "a wounded player killed by a light (class 1) / heavy (class 2) drop" (FALL-DEATH-LAND) | a wounded player (30 % / 50 % of every part) dropped 85 / 100 units: the speed's class 1 / 2, killed as a fall with no clip, the landing's clip `Land forward`, held on its last key, still held after 120 commands with the stick forward | none |
| `packages/viewer/test/walk.test.ts`, "a landing whose fall damage kills" and "told of its fall's death" (FALL-DEATH-LAND) | `fallKills` answering yes lands `Land forward` from a light and a heavy drop with no coin drawn, no as before; `diedOfFall` turns `Jump land hard`, `Hit` and `Hit stomach` into `Land forward` at the phase reached, held, the feet still | none |
| `packages/viewer/test/netClient.test.ts`, "its own fall's kill tells the walk it was a fall" (FALL-DEATH-LAND) | the own body's `kill` how 'fall' passes `fall: true` to the walk; a weapon's does not | none |
| `packages/viewer/test/roundDamage.parity.test.ts`, `netDamage.test.ts` (existing) | `applyFall`'s formula and speeds (loosened to 0.1 of the rounded values) | none |

Registry: [`../parity/registry/round.json`](../parity/registry/round.json) `round.fall.speeds`, `round.fall.damage-fraction`,
`round.fall.sound-and-damage-one-threshold`, `round.fall.reaction`, `round.fall.death`, `round.fall.knock-landing` (the
last's claim corrected by R4P-104 to the dive's x 1.2 and the knock's plain speed -- reading, pending review -- with an
`owed`: §5), all **reading**.

## 5. Placeholders and readings

None added by the 2026-10-03 task, one reading by FALL-DEATH-LAND (2026-11-11), one by LATER 1176 (2026-11-18), two readings and one browser adaptation by R4P-104 (2026-11-24); the dive's x 1.2 is applied without its gate read:

| name | value | why | what settles it |
|---|---|---|---|
| `REMOTE_FALL_DEATH_POSE_READING` (`packages/viewer/src/net/deaths.ts`; FALL-DEATH-LAND) | every viewer's copy of a body that fell to its death is drawn from the room's mover, the victim's console's: `Land forward`, held (§3.6) | on another console `FUN_005ac1f0` lays no damage (D:L464929-464933) and returns class 0, so unless the death has already cleared the alive bit there the landing pushes clip 0xb, `Jump land hard` (D:L466674); how the death's state 8 then reaches that copy (whether it lies down, in what) is not read | **capture spec**: two consoles in one LAN game (PCSX2 x 2 or the recomp, PLAT-36) on Frostfire (MP2); the victim wounded first (one 85-unit drop, about 38 % off), then walked west off the 202 level at (531, 202, 905) onto the 100 floor (102 units, class 2, lethal at that health); record the OBSERVER's screen from the landing to 3 s after, and read the victim's actor on the observer's RDRAM at the landing and each frame after: the animation stack's top clip (the `FUN_00588bc0` push), the state word `+0x174` and `+0xe1` bit 4. Settled by the observer's clip sequence and when (if) state 8 lands; a `Jump land hard` that stands back up would retire this reading for a remote-copy rule |
| `KNOCK_LANDING_GATE_READING` (*note only*; retired 2026-11-24 by R4P-104: `FUN_00580360` is the dive's landing, not the knock's) | -- | -- | replaced by `DIVE_LANDING_BIT3_READING` |
| `DIVE_LANDING_BIT3_READING` (`packages/viewer/src/net/damage.ts`; R4P-104, reading, pending review) | `'ignored'`: every dive's landing the walker marks (`Landing.dived`) is read at x 1.2 | body `+0x105c` bit 3 set skips the dive's landing whole (r0004 0x585938-0x585948; D:L441923). It has more than one setter (the second read's C2; §2.6): `FUN_005594b0` (r0004 0x55e7d0, its store at 0x55e870-0x55e884), `CAiSRescued`'s event 0 in a network game, on an AI state's body (D:L422305-422314; research 179 s8.13, 180 U13); `CMission::LoadVehicle` (r0001 `FUN_002b28d0`, the store at 0x2b2c94, D:L155873-155876; r0004 0x2b46b4) on a non-AI body loaded as the first `vehicles.rdr` entry under mission flags `+0x140` & 0x1000; and in r0004 `CRemoteCtrl::SetAiNetState` (0x5749e4), a once-only latch when a remote AI copy is rescued. "A player's dive never carries it" is **not established**: the first entry looks like the local player's SEAL (inferred), and which missions set 0x1000 is untraced. `'ignored'` reads every marked dive at x 1.2, which holds for a player's dive only where no setter reaches it (research 84 §8 reads bit 2 of the same byte as the aim-point flag) | which missions' flags `+0x140` hold 0x1000 and whether an online player loads through `LoadVehicle`'s first entry; the setters re-read at r0004 (the register-masked writers of `+0x105c` included); a trace of `+0x105c` on a player's body in such a mission |
| `DIVE_KEPT_SPEED_READING` (`packages/viewer/src/net/damage.ts`; R4P-104, reading, pending review) | `'contact'`: the dive's landing reads the walker's contact speed | the dive's landing has a second caller, the body's tick with the dive's clip on top and the velocity zero, reading the kept `+0x1368` (r0004 0x556490-0x55649c; r0001 `+0x1364`, D:L418158-418166); the walker keeps no separate speed | a trace of `+0x1368` beside the contact speed on a dive off an edge (r0004), or capture Q-104 / IQ-073 (d), §6 |
| `MATCH_BOT_FALL_ADAPTATION` (`packages/viewer/src/net/damage.ts`; R4P-104, a browser adaptation: switches nothing) | the port's CPU seats take fall damage as players do | the original has no match bots online; r0004's online spare (0x5b2168-0x5b21a4) keys on the controller's class (`CSealCtrlAi`), which the port gives the escortees alone (`Walker.onlineAi`); the owner's AS-09 note keeps the bots' fall damage | the owner's word, if he rules the CPU seats r0004's AI for this rule |
| `LANDING_FRAME_READING` (`packages/viewer/src/mover.ts`; LATER 1176) | `'next-frame'`: a fall under the flag (`FALL_FLAG_READING`, a walk-off) that reaches the floor on a game frame -- its store strictly under it -- has its feet put there, still airborne; the next frame adds g dt and lands (section 8.6; FLE-1) -- falling: a body lifted while RISING is not landed, that frame's strict test needing a fall speed of 0 or more after its g dt (D:L456513-456514, D:L456524-456528): it rides on and lands on its later contact (C3, 2026-12-15, s10.6) | `FUN_0057e050`'s bit 0x02 (D:L440727-440728) keeps `FUN_0059b440` off its strict landing until `FUN_0059ad30`'s clamp clears it (D:L456314-456323, D:L456496, D:L456515-456528); the capture and the r0004 trace fit it exactly (sections 8.1, 8.4, 8.5) | a fresh review re-reading the source; the r0004 twins of the two routines re-read; a capture of a jump whose launch has popped |
| `FALL_FLAG_READING` (`packages/viewer/src/mover.ts`; FLE-1) | `'walk-off'`: the walk-off's fall under +0x1061 bit 1, set on the tick ending its first air frame after that tick's floor test; under it the floor test, the lift and the hand-off only on frame-end ticks; a frame-end probe miss clears it (lands at K) | `FUN_0057e050` D:L440726-440728 from `FUN_005af930` D:L466967-466969; `FUN_0059b440` D:L456505-456510; `FUN_0059ad30` D:L456314-456321; `FUN_005b0420` D:L467096-467097 (section 9.4; the plan's item 2-4) | a reading, pending review; the write-watch measured the order (section 9.5) |
| `FALL_POSE_ROOT_READING` (`packages/viewer/src/mover.ts`; FLE-1) | `seal_run` 10.3047, `seal_crouchwalk` 9.3281, the fall clip 10.5977: air frame 1's pose step -0.2930 (the crouched full-stick run) and -1.2695 (the crouched settled walk) | `FUN_0059b870` D:L439111-439116, D:L456611-456612; the disc's `MOTION_P.ZAR` (every key: `fallRootsDisc.test.ts`) | a reading; the rig measured -0.2929 and -1.2695 (section 9.5) |
| `FALL_ROOT_BLENDED_GAITS_READING` (`packages/viewer/src/mover.ts`; FLE-1) | `'no step'`: every other gait at the edge takes no pose step (the standing walk measured +0.4200) | the page animator's `bandPick`, unread for the room | FLE-1B: `bandPick` read against `motion.rdr`, the combination rule, the writer of `+0x14c4` |
| `FALL_FLAG_PLACED_READING` (`packages/viewer/src/mover.ts`; FLE-1, LATER 1240 / 2652) | `'flagged'` (2026-12-15, [c]): a body put in the air by `setAirborne` -- a climb popped by a flinch, the death's release (unflagged by C2), a test's placing -- falls under the flag and lands a game frame after contact | MEASURED for a placed standing body (PC 1, r0004, MP8, 2026-12-15, s10.9): the flag from the first fall frame to contact; the steady 54/56/58 u drops land a frame after contact (156.826 -> 0, 164.667 -> 0.0270), as the port does from rest (`fallFlagEntries.test.ts`, `fallDrop.test.ts`); the hang's jump-down excluded (`FALL_FLAG_HANG_DROP_READING`; HANGDROP-PC1) | open: the steady 60 u drop's +0.625 u first-frame rise (`FALL_PLACED_HOP_READING`, 0; its `it.fails`) |
| `FALL_PLACED_HOP_READING` (`packages/viewer/src/mover.ts`, the arm of `setAirborne`; a constant since 2026-12-16 on C113's stricter reader, s10.10; before it, prose only and the arm's literal 0) | `0`: [c]'s first-frame height step -- the port's placed body falls from rest; the flinch's pop in the jump-down's PUSH arms through it too (bounded in `FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER`'s row) | PC 1's steady placed drops (s10.9) rise +0.625 u on the first air frame (0x9 at f2), taking 60 u to frame 22 (172.508 -> 0.1444) where the port gives 164.67 -> 0.02702 (`fallFlagEntries.test.ts`, an `it.fails`); not the standing pose step (0.887); source unread | SETTLED BY: the fall push's pose step for a standing body at rest read (D:L456611-456612) and a placement logged per vsync with the stack's phase |
| `FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER` (`packages/viewer/src/mover.ts`, `Walker.flagFall`, called by `Traversal.flinchPop`; the blind reader of 970419aec1, F1-F3, 2026-12-16) | `0`: the flagged push after a flinch pops the hang's jump-down (0x24) in its FALL adds no pose step | under the flag `FUN_0059b870` adds the last frame's posed root less this frame's on the push's own frame (D:L456611-456612): the jump-down's root at the pop less the fall clip's 10.5977. Once the jump-down's play PHASE (the play's `+0x1c`) is past 0.2 -- the original compares the phase with 0.2, not seconds (`FUN_0059afd0` D:L456390-456394; r0004 `FUN_005a0af0` D4:L497414-497418; corrected 2026-12-16 on the stricter reader of 51e748f689, s10.11; *was* "the first 0.2 s") -- `FUN_0059afd0` writes no root (`HANG_DROP_ROOT_READING`), so the posed root is the clip's own: the disc's `seal_hang_jumpdown` (`MOTION_P.ZAR` through `clipsFromPack`, 37 keys over 1.233 s) 21.297 at its key time 0.24 s, down to 6.793 at 0.72 s, 11.398 on its held last key (the clip's own key times: when they fall in play depends on its playback) -- the step between -3.80 and +10.70 u, largest for a pop just after the hand-off (a body raised by it lands later and faster than the port charges). The PUSH-phase pop (`setAirborne`, `FALL_PLACED_HOP_READING`'s 0) is bounded by the 11.487 cap the root takes there (D:L456438-456461): at most +0.889 (the clip's own root 18.82-20.68 in that window, capped). UNREAD too: which frame the flag rises on -- the port raises it at the current air frame's end, right only if the hit's pop runs before the victim's driver in the frame. `traversal.test.ts` pins the raising frame's step to the name; `flagFall` is gated by `FALL_FLAG_PLACED_READING` with the push phase's arm | SETTLED BY: an r0004 capture of a seat shot during the hang drop's fall (and one during its push) logging `+0x14c4`, `+0x2e4`, the `+0x1061` byte and the stack's top per frame around the hit; or the top after the pop, the posed root and the hit's order against the driver read at the source |
| `FALL_FLAG_HANG_DROP_READING` (`packages/viewer/src/mover.ts`, read by `Traversal.hangDown`; C4) | `'not flagged'`: the hang's jump-down (0x24) falls without the flag, as on the base | reading, pending review, supported by a capture: HANGDROP-PC1 (PC 1, r0004, MP8 `climb08`, 2026-12-16; a capture of the original, one machine, three trials, not scored by the harness): the `+0x1061` byte 0x04 on every frame f0-f40 (bit 1 never set), the fall speed growing 7.841 a frame f10-f19; `viewer/test/hangDropPc1.devdisc.test.ts` compares the port's flag (no frame-K lift) and per-frame step with those values within the capture's spread (0.001) -- the level that comparison gives under PROCESS's confidence rule is the reviewer's to decide. The two readings first weighed are withdrawn (s10.8): (i)'s mechanism false by the capture, (ii) true for the speed, not the flag | open, NOT this constant's: the drop's own motion (HANG-DROP-FALL) and the entry (HANG-ENTRY), s10.8 |
| `FALL_FLAG_AIR_PUSH_READING` (`packages/viewer/src/mover.ts`; LATER 2652) | `'flagged'`: the air tick's push of `Jump fall` -- a body in the air with neither the launch nor the fall on top, i.e. a flight outlasting the launch's 2.21 s -- carries the flag and lands a game frame after its contact (s10) | reading, pending review: the airborne branch's push (D:L466956-466970, D:L440726-440728; r0004 D4:L508175-508188, D4:L481281), whose flag the r0004 trace shows on a walk-off (s8.4); no measurement of such a flight. Player-visible (s10.6, s10.10 (5); corrected 2026-12-16 on the stricter reader of 51e748f689, s10.11; *was* "only flights longer than 2.21 s"): on the page, only flights longer than 2.21 s -- about 350 u under the take-off, lethal anyway -- land a frame later; in the ROOM also an ordinary running jump whose seat's commands were dropped mid-flight -- the dropped stretch runs the launch's clock with the body held (`Walker.elapse`), so its 2.21 s can run out mid-flight, even mid-rise, and the next movement ticks push the flagged fall -- lands a frame after contact, 7.84 u/s faster: on flat ground under the light speed (no damage), off a ledge or a drop able to cross it or move the loss (`roomFall.test.ts` (5)) | SETTLED BY: a capture of a running jump off a drop longer than the launch, the flag and the fall speed logged per frame |
| `FALL_AIR_PUSH_POSE_STEP_PLACEHOLDER` (`packages/viewer/src/mover.ts`; the second reader's (3) on C105, 2026-12-16, s10.10) | `0`: [b]'s flagged air push adds no pose step (the port before, now named) | under the flag `FUN_0059b870` adds the last frame's posed root height less this frame's (D:L456611-456612; saved at D:L439111-439116 by `FUN_0057a330`, run by the driver at D:L418454 after the push at D:L418169), so the push's own frame takes a step; the frame before it is the launch's pop frame (D:L418193; the push waits a frame, s10.10 (1)), whose posed root -- what tops the stack once the launch pops in the air -- is unread. The disc's roots bound it: the launch's 10.5742 (`seal_runningjump_launch`; `RUNNING_JUMP_ROOT` rounds it to 10.57) gives -0.0234 against the fall clip's 10.5977 (both through the repository's reader, `parseMotionZar` on `RUN/MOTION_P.ZAR`, pinned by `fallRootsDisc.test.ts`; *was* -0.028 from the rounded constant, s10.11), the standing idle's 11.4844 +0.887, the crouched run's 10.3047 -0.293; the fall clip's root is constant on its keys, so later frames add nothing (`fallFlagEntries.test.ts` pins the push frame's step to the name). The ticks between the launch's pop and the push (two or three: the rest of the pop's frame and the next frame's until its end, s10.11 (1)) draw the bare ground play mid-air (`ground:idle`; the room's snapshot carries no action for it): what the original draws there is unread | SETTLED BY: the stack's top after `FUN_00582540` pops the launch in the air, read with its play's root at that phase; or an r0004 capture of a running jump off a drop longer than the launch logging `+0x14c4`, `+0x2e4` and the stack's top per frame around the pop and the push |
| `FALL_ROOT_CROUCH_BAND_READING` (`packages/viewer/src/mover.ts`; FLE-1) | the crouch walk's step on the forward, settled case, level or downhill, dry | `FUN_00584c60` D:L444159-444169 | FLE-1B; a rig walk-off on a slope |
| `FALL_FLAG_OTHER_PATHS_READING` (`packages/viewer/src/mover.ts`; FLE-1; the plan's two names for the peek states and the other writers, as one constant) | `'not followed'`: the peek states' walk-off (`FUN_0057df20`) and the two other clears of bit 1 keep today's behaviour | D:L440678-440679, D:L418164-418165, D:L419830-419831 | reading those functions and r4 0x5a0954 (the plan's open row 5) |
| `FALL_FLAG_GLIDE_READING` (`packages/viewer/src/mover.ts`; FLE-1, the fresh review's F1) | `'not armed'`: a glided move's walk-off (the dive's carry; the navigation probe; the hostage follower) does not arm the flag | the push skipped while the dive (`DAT_003def08`, "dive_to_prone", research 80) is current, D:L466957; the other glides not read | the hostage: two readings (parity clause 7) -- the source predicts its walk-off flagged (`FUN_00550ef0` -> `FUN_005af930` D:L418169; research 334, 433), the AI controller's terms of `FUN_0057e130` / `FUN_00589900` unread; kept unchanged. Settles it: that read, or a rig walk-off of a hostage |
| `LANDING_FOOT_STEP_OFFSET_READING` (`packages/viewer/src/mover.ts` `soilY`; FLE-2, 2026-11-19, reading, pending review) | a standing, placed or landing body held at the floor's y plus its soil's `FOOT_STEP_OFFSET` (-0.8 on GRASS, BROKEN GLASS, LEAVES, ICE, SNOW, GRAVEL; byte 0 by the map's `DefaultMaterial`), s9.1; the falling floor test against the bare floor; a glided move (the dive) on the bare floor. Only the dive's carry stands bare (D:L456503; bare at D:L456544-456559); the hostage's and the probe's glides take the offset. The flagged fall's K lift takes it too: D:L456314-456321 writes the bare floor and sets bit 2 (D:L456320) and bit 0 (D:L456321), and the bit-0 lift path D:L467105-467118 writes floor + offset the same frame; the rig's frame tables (q29, MP12) agree, reaching 42.575 on frame K | a rig row standing on each of the other five soils |

Named stand-ins this rule touches, owned elsewhere: `LANDING_HIT_DRAW_READING` and `DEATH_LANDING_GETUP_PLACEHOLDER`
(`mover.ts`; research 86 §7.2, research 80 §6c and §7) -- the class-2 coin and the offline death landing; unchanged here.

## 6. Not done, and owed

- **FALL-DEATH-LAND: which class the reporter saw** is not known. The report says "crouches", which reads most like
  `Jump land hard`'s pose (class 1, a 62-91 unit drop from a wounded body), but a heavy drop (91-120) ended the same way
  once its hit ran out; the fix covers both, and the owner's run is its acceptance. The report names no map or ledge.
- **FALL-DEATH-LAND: the page's own body after a slow kill.** A `kill` heard after the hard landing's clip is off
  (`Jump land hard` 0.9025 s, or 0.3325 s with the stick held) lays the page's mover in `Land forward` at its last key
  where it stands: a stick held through the round trip has walked the page's body on from the landing point the
  room's corpse lies at (the review's F1; the place is the own-body correction's, not this task's). Recordings made
  before the fix keep the old pose (their snapshots carry the room's mover as it was).

- **A browser spec** (a fall from a known ledge lowering the bar): not written this task. The ledge is now known (§4:
  Frostfire's 202 level at (531, 202, 905), west; the deck `walk.test.ts` uses is 42 over the floor and free), but in
  the match the room's spawn stands the SEAL at its slot and the page has no developer switch to stand it elsewhere
  (`setMode('walk')` from the fly camera places the page's mover, which the room's authority corrects back), so a spec
  would first need the route from a slot to the 202 level or a developer placement the room honours. The headless
  fixture test above holds the same fall on the same ground; the owner's run on the playable page is the acceptance of
  the fix.
- **The others' landings are not heard** by a page (as the footfalls were not before research 91 §22.3): `walkSounds`
  plays the page's own landing only. Not a damage matter; owed to the sound lane.
- **The dive's sound at x 1.2** (R4P-104; was "the knock's"): the game's scaled call picks the landing's sound and class
  by the scaled speed too (§2.6); the page plays the dive's landing at its contact speed (the room sends no landing). A
  difference only when the scaling crosses a class boundary: scaled, 142.3-172.3 a second plain is class 1 (class 0 under
  170.7 plain), 172.3-197.9 class 2 (plain class 1) and over 197.9 class 3 (plain class 1 or 2).
- **The dive's landing clip** -- RESOLVED by LATER 1816 (2026-12-18; reading, pending review; §3.4, research 86 s6.1):
  a living body's dive landing now pushes no clip and keeps the stance prone; a dive whose fall outlasts its clip is
  `DIVE_AIR_END_READING`. *Was* (R4P-104; corrected at the second read's fold, C1): the original's 0x585900 pops the stack
  and pushes its clip (`FUN_005a0950(actor, 3, 2)`) on its **dead** branch alone (D:L441930-441946); a living body
  returns 1 with nothing pushed (D:L441948), and the dispatcher does not then run the ordinary landing (D:L466910 /
  D:L466914). The port's dive carried off an edge lands through the walker's ordinary landing (its clip by class: `land`,
  `landHard`, `hit`, `hitStomach`), as it did before R4P-104: a living body's dive landing plays a clip the original's
  does not. A departure older than R4P-104, which adds none (§3.4); owed to the dive's stance work (the R4P-104 review's
  F4), not this row.
- **Capture Q-104 / IQ-073** (R4P-104; owed; makes §3.4 proven): r0004 online, Extraction or Escort, the host's view, the
  drop's height read: (a) a hostage or VIP led off a drop over 120 units: health unchanged, alive, `Jump land hard`, the
  landing sound; (b) a player dropped over 62 units in the round's first 10 s: damage taken (no grace online); (c) a
  player's fatal fall: `<name> falls to their death`, deaths +1, score -2, no kill to anyone; (d) a dive off a 45-55
  unit edge beside a walk-off from the same edge: only the dive hurts; (e) a knock-down from the same height: no damage.
- **The dive case's 157 a second is the port's** (the R4P-104 review's F5): the test's contact speed is the PORT's fall
  after a dive leaves an edge (`roomFall.test.ts`), not a read of the original's contact speed after a dive's own
  descent; Q-104 (d)'s "only the dive hurts" is a prediction from the port's fall, which the capture settles.
- **The exertion meter's landing raise** (+0.33 / +0.66, §2.4) is not ported (research 84 §8 reads the meter).
- **States 8 and 10** take no damage in the game (§2.2); the room applies the fall to living players only (state 8 is
  covered); state 10 is not modelled by the mover.
- **Proof**: a capture of the original -- a PCSX2 or recomp run with the RDRAM's `+0xffc..0x1010` read before and after
  a measured fall -- would raise §2.3 to proven. None exists.

- **The owner's eye, 2026-10-04** (HUMAN_TASKS H77): on his own run on the preview a fall deals its damage --
  "appear correct". The acceptance by the eye is met; the dive's gate bit (`DIVE_LANDING_BIT3_READING`, §5; was "the
  knock's") and a capture of the original stay owed as above.

## 7. Settled, not settled

- Settled at the reading level: the quantity (the contact speed), the three speeds and their formula, the one
  threshold, the fraction, the six-part loop with no armour, the reaction's part and cause, the victim-local run, the
  suicide, the dive's x 1.2 (R4P-104: was "the knock's"; reading, pending review).
- Not settled: `+0x105c` bit 3 (§5, `DIVE_LANDING_BIT3_READING`): it has more than one setter, one of them
  `CMission::LoadVehicle`'s on the first `vehicles.rdr` entry under mission flag 0x1000, so whether a player's dive can
  carry it is open (the second read's C2); the damage voice's call site inside the reaction (research 81 §9's reading);
  whether `+0x1364`'s stored speed (D:L466844) ever differs from the contact speed the port measures.

## 8. Measured on the original, 2026-11-15, and the landing's frame (LATER 1176, folded into FLE-1 2026-11-18)

Added 2026-11-15 (R145). **Level: measured on the original running, one match, by placement -- a body set at rest in
the air by a set-up write and left to fall -- pending review, and a placement can itself add a frame or a height
offset (the frame the body is released on, its first step), so the thresholds of §2.1 are NOT re-filed from it.** Every
claim above keeps its level and its text. The record: `evidence/weekend-mega-2026-11-14/rig/RELAY1-mp12-B3-fall-damage-B1-closed-1302Z.md`
on the sprint's hub (MP12, the emulator rig; the placement logged, the six healths read every row, the armour never
changed; the 56 u and 75 u rows added by the main controller's relay of the same session).

The loss is one fraction of each part's maximum, the same on all six -- the shape of §2.3 (`max x f` on every part, the
head included, no armour step). Beside it, the port's own drop from rest over a flat synthetic floor
(`packages/viewer/test/fallDrop.test.ts`, the real `Walker`; unit test, synthetic geometry):

| drop (units) | measured loss (original) | port's contact speed (units/s) | port's game frames in the air (speed / g dt) | port's loss | test |
|---|---|---|---|---|---|
| 50 | 0 | 156.83 | 20 | 0 | passes |
| 56 | 0 | 164.67 | 21 | 0 | passes (the open one, below) |
| 62 | 0.143 (every health x 0.857) | 172.51 | 22 | 0.027 | fails, off 0.116 |
| 75 | 0.381 (x 0.619) | 188.19 | 24 | 0.262 | fails, off 0.119 |
| 90 | 0.614 (x 0.386) | 203.87 | 26 | 0.497 | fails, off 0.117 |
| 120 | dead (all six 0) | 235.24 | 30 | 0.966, alive | fails |

The test is a red kept on the branch (R145): no cure is opened from it.

**The order, read (source inspection, 2026-11-15; reading, pending review):** the port's order is the original's. Each
game frame `FUN_0059b440` adds g dt to the fall speed (D:L456496-456497), moves the altitude by the new speed
(D:L456498), tests the floor (D:L456513) and, landing, writes that speed -- this frame's g dt in it -- to the caller's
local before zeroing the stored one (D:L456514-456516); `FUN_005af930` hands the local to `FUN_005af590` (D:L466910)
and so to `FUN_005ac1f0` (D:L466656). The port's air step and `land` do the same (`packages/viewer/src/mover.ts`). So a
body at rest h over a floor lands on the first frame k with h <= g dt^2 k (k + 1) / 2 carrying k g dt, in both: the
port's 20 / 21 / 22 / 24 / 26 / 30 frames above. Exceptions read in the original and not compared here: inside the
step-down tolerance the speed is not zeroed and keeps accumulating (D:L456499-456502, D:L456526-456528); a landing
onto a slide keeps the speed from before the step (D:L456525); the knock and the dive use the stored `+0x1364`.

**What the capture then says (two readings, neither established):** its losses are the curve of §2.3 at ONE FRAME MORE
than that -- k + 1 = 23 / 25 / 27 / 31 frames at 62 / 75 / 90 / 120 units give 0.144, 0.379, 0.614 and dead, each within
0.01 of the measured. (a) The placed body's true drop was more than the stated height by 4.196 to 4.439 units (the 62 u
row needs more than 4.196, the 56 u row at most 4.439): this fits all six rows, the 56 u row too. What would make it
so is not read. The snap offset the original adds to the floor's height on landing (a runtime table's `+0x38`,
D:L456518-456523; the port snaps to the bare floor) is NOT a good candidate: the floor test is against the bare floor
(D:L456513) and after the snap the airborne bit clears only at or below it (D:L456525-456527), so the offset is zero
or negative wherever a landing works, and a height measured from the standing body would make the drop shorter, not
longer (the fresh review, 2026-11-15). What the placement wrote, and from which datum the height was stated, are. (b) The original's fall starts with one g dt
already on: this fits 62 to 120 units and MISSES 56 u (a loss of about 0.03 where none was measured). Under (a) the
red of `fallDrop.test.ts` is the placement's and the port is right; under (b) the port's fall start is one frame
short. Nothing is changed on either.

**What would settle it:** the read of where the original detects the landing and which speed it hands `FUN_005ac1f0`
(`FUN_0059b440`'s fall step, `FUN_005af930`'s contact test and its stored `+0x1364`, `FUN_005af590`; §7's open
question on `+0x1364` is the same one); and on the rig either a walk-off drop from a real ledge (no placement), or the
58 u and 61 u placements with the release frame logged.

The walk-offs from real ledges have since been logged, and reading (b) as stated does not fit all three of them: §9.3.

**The landing's frame: why the stair cap hurts in the original and not in the port (LATER 1176, X8; coreB, 2026-11-18).** *(Was its own section 8 on `agent/later-1176`; merged here on the main controller's ruling (A), 2026-11-18: LATER 1176's late landing is FLE-1's first half, FLE.R4.)*

Level: **reading, pending review** (source inspection; a fresh review owed), backed by a **capture comparison** of the
original (relay-3, PC 3, r0004, MP51 Vigilance, a LAN room, placed by a position write, then the original's own walk:
`agent-mail/evidence/later1176-sweep/`) and a dev-disc replay of the port (unit tier, `agent/next` bb4a86da62). The
threshold and the fraction of section 2 are NOT in question: they hold exactly once the speed handed over is the one
below.

### 8.1 What the original does (C)
- On MP51's stair wall cap (x 634-640, y ~117) the original is unhurt for last full free-fall steps of 139.0-152.9 u/s
  and hurt from 156.83 (every part x 0.9730), 164.67 (x 0.8556), and the parapet controls at 168.60 (x 0.7968). The step
  is the last whole 30 Hz frame's fall (`(y[k-1] - y[k]) / dt`, the y word; the velocity words read 0 on r0004), each
  frame's increment 235 dt^2 = 0.2616 with dt = 525/15734 (`GAME_FRAME_DT`).
- Every drop's frame that reaches the street leaves the body ON the street with the airborne bit (`+0x105e` bit 0x20)
  still set; the landing (the bit clear, action 11) is the NEXT frame, which adds g dt once more, so the speed the damage
  reads is the last full step + 2 g dt (g dt = 7.841): 156.83 -> 172.51 -> 0.9730 (run-z526, run-z540, walk-z540),
  164.67 -> 180.35 -> 0.8556 (run45-z536), 168.60 -> 184.28 -> 0.7967 (the parapet), all against the measured fractions
  to 1e-4; 152.9 -> 168.6, under 170.70, unhurt (walk-z510, walk-z534). Only + 2 g dt fits (+ 1 leaves every hurt drop
  unhurt, + 3 hurts walk-z510). The three drops that seemed to land on the contact frame (walk-z510, walk-z534,
  run45-z536) have a two-frame gap before the first grounded row, the row inside it a torn read: their contact frame was
  not recorded (the review's finding 3).

### 8.2 Why, at the source (D)
- `FUN_005af930` takes the frame's starting fall speed (`+0x133c`, r0001's offset) into its local (D:L466790) and hands
  its address to `FUN_0059b440` (D:L466809). A walk-off's damage takes that local through `FUN_005af590` (D:L466910),
  which calls `FUN_005ac1f0` (D:L466656). (D:L466833-466836 is the blast knock's own branch -- the fall forward /
  backwards states -- not a walk-off's.)
- What decides the landing's frame is a bit of `+0x1061`, not the floor record. `FUN_0057e050`, which pushes the fall
  action (9), sets `+0x1061` bit 0x02 and clears 0x04 (D:L440727-440728). While 0x02 is set, `FUN_0059b440` takes the
  branch at D:L456506-456511, which does nothing with 0x04 clear, and its strict landing (D:L456513-456516) is not
  reached. `FUN_0059ad30`'s last block (D:L456314-456323) fires only with 0x02 set and 0x04 clear: it clamps the
  altitude `+0x2e4` to the frame-end probe's floor (the floor `FUN_005b0420` hands it, D:L467105), clears 0x02 and sets
  0x04 | 0x01 -- and leaves the fall speed and the airborne bit alone (`FUN_005b0c10` touches neither). On the next frame
  `FUN_0059b440`'s other branch adds g dt (D:L456496), takes the speed into the local and zeroes it (D:L456515-456516)
  and clears the airborne bit (D:L456528). So a walk-off always lands ONE FRAME AFTER the frame that reaches the floor.
- The reading is r0001's code against an r0004 capture; r0004 inserts a field at `+0x1334`, so r0001's `+0x133c`,
  `+0x1340`, `+0x1360`, `+0x1364` are r0004's `+0x1340`, `+0x1344`, `+0x1364`, `+0x1368` (DEEP-LADDER-RULE-SHEET, the
  `FUN_005a21b0` row). The r0004 twins of `FUN_0059b440` / `FUN_0059ad30` / `FUN_005af930` were not checked; the exact
  fit of 8.1 is strong indirect evidence they behave the same.

### 8.3 What the port does (U; a dev-disc replay of the sweep's step-offs)
The port's drops match the original's within ~0.5 u (48.6-57.4 against 48.95-57.95), but the port ends the fall on the
frame-end floor test itself (`Walker`'s air step: one g dt and the step, then `land` as soon as `s.y <= floor.y`, taking
`-vy`): it hands the last full step + 1 g dt (164.67 at z 526-540 where the original hands 172.51) -- class 0, no damage.
The bug is the landing's FRAME, not the speed's formula nor the threshold. (The air step's comment reading
D:L456502-456512 as the branch that zeroes the fall speed misreads it; the fix corrects it.)

### 8.4 The r0004 trace (C; a memory trace of the original, relay-2, PC 2, MP51 LAN, 5 trials, every frame; 2026-11-18)
The internal words on r0004 (the fall speed at `+0x1340`, r0001's `+0x133c` moved by the field at `+0x1334`) confirm
8.2 on the build the capture and the spec are: the word grows 7.841 every falling frame (a walk-off's first step 3.928);
on the frame that reaches the floor it is still non-zero (168.595 at run-z540, 156.826 crouched / 164.667 STANDING at
walk-z534) with the airborne bit set (`+0x105e` 0x29); the next frame it reads 0 (the bit clear, 0x09; action 9 -> 11):
g dt added, handed and zeroed within that frame. The damage is the word + g dt: run-z540 0.0859 predicted / 0.0858
measured (twice); walk-z534 crouched none (164.67 < 170.70); walk-z534 STANDING 0.0271 / 0.0270. No trial landed on the
contact frame. `+0x2e4` equals y on every frame. One detail differs from the r0001 reading: on the clamp `+0x1061` goes
0x02 -> 0x04 with 0x01 CLEAR (8.2 read 0x04 | 0x01); it does not move the frame.
So the player's report holds STANDING: a standing walk-off from the cap at z 534 hurts in the original (x 0.973).

### 8.5 The standing rerun (C; relay-3, PC 3, r0004 MP51, posture 0 at the step-off row, 2026-11-18)
The fall speed (`+0x1340`) on the last airborne frame + g dt against the measured fraction: run-z510 156.83 -> 164.67,
unhurt (unhurt); run-z526 and run-z540 164.67 -> 172.51, 0.9730 (0.9730); run45-z536 172.51 -> 180.35, 0.8556 (0.8556).
Standing hurts exactly as crouched (the same fractions); the two walk drops were invalid (the body slid off while standing
up). `+0x2e4` = y at the step-off and the landing.

### 8.6 Built (LATER 1176, folded into FLE-1, coreB, 2026-11-18; reading, pending review)
- On the main controller's ruling (A) (2026-11-18) LATER 1176's late landing is FLE-1's first half (FLE.R4: the walk-off's
  pose step and late landing one task), built to the fall-leave-edge plan (`docs/plans/2026-11-15-fall-leave-edge.md`,
  "FLE-1, what is built"): the walk-off alone falls under the flag (`FALL_FLAG_READING`); frame K -- the first store
  strictly under the floor -- lifts the body, airborne, the speed kept; K+1 adds g dt and lands; a frame-end probe miss
  clears the flag (lands at K); the pose step (`FALL_POSE_ROOT_READING`) on air frame 1 for the two single-clip crouched
  gaits. *Was* (FLE-1): a placed body and a let-go NOT flagged (`FALL_FLAG_PLACED_READING`), landing at K (agent/later-1176's
  first build delayed every `Jump fall`; reverted). Since 2026-12-15 ([c], s10.8-s10.9): 'flagged', measured by PC 1's
  placed drops; the hang's jump-down excepted (`FALL_FLAG_HANG_DROP_READING`; HANGDROP-PC1, s10.8).
- Held by `viewer/test/fallPoseStep.test.ts` (the plan's tests 1-6, the strict lift and the glide pin), `match/test/fallLedgeRoom.test.ts` (test 7, the room: 63.48 / 69.64 u green, 99.61 u red until FLE-2), `fallRootsDisc.test.ts` (test 0, every key),
  `landingFrame.test.ts` (MP51's run-z540 172.51 class 1, run-z510 164.67 class 0, dev disc), `fallLedge.test.ts`'s 63.48 u
  and 69.64 u rows (green with FLE-1), and the re-pinned walk-offs of `jump.parity.test.ts` / `walk.test.ts`.
- Red until FLE-2 (the soil offset, LATER 1095), named: `fallLedge.test.ts`'s two 99.61 u rows (K 28 on a floor at the rest
  height against the original's 27) -- their green before FLE-1 was an accident of two errors that cancel (the missing late
  landing and the test floor 0.8 under the bare floor). `fallDrop.test.ts`'s 62 / 75 / 90 / 120 u rows stay red, unchanged
  (the plan's open row 1, placed drops).

### 8.7 Owed
- FLE-2 (the soil's `FOOT_STEP_OFFSET`, LATER 1095): its step 0 (the box diff of a scratch standing offset) and its rig row
  (`l-fle2-soil`, MP12's soils, PC 3) are queued; FLE-1 and FLE-2 go to the merge seat together (the plan's gate).
- FLE-1J (the running jump under the flag) and FLE-1B (the blended gaits): their own reads first.
- *Was* not modelled, built 2026-12-15 (C3, s10.6): a flagged body that rises into ground (the clamp clears the bit
  there in the original). Still owed: the r0004 twins of `FUN_0059b440` / `FUN_0059ad30` re-read.
- Reviews: reviews/later1176-landing-review.md (the reading); the fix's first review (PASS WITH FINDINGS) on
  agent/later-1176n, its findings carried; FLE-1's own fresh review owed.

## 9. Found, not fixed: the ground offset, the bar's loss trail, the ledge series (R145 follow-ups, 2026-11-15)

Added 2026-11-15 (R145). Three findings beside §8. **Each is found, not fixed: no constant yet, and the build waits for
a claim** (the controller's ruling: this section is text only, so the two names below are proposed, not added, and each
is `*note only*` until a claim builds it). Every claim above keeps its level and its text.

### 9.1 The ground offset (LATER 1095)

**Level: reading, reviewed PASS WITH FINDINGS (source inspection, then a fresh review of it); the six values by the
port's golden.**

**Built (FLE-2, 2026-11-19, reading, pending review):** `packages/viewer/src/mover.ts` `soilY` -- the port no longer stands
every body on the bare floor (the paragraph below is the state before it); `LANDING_FOOT_STEP_OFFSET_READING` in the list above. The read and its review, on the sprint's hub: `evidence/bug-reports-review-2026-11-15/R145-offset-and-bar-read-2026-11-15.md`
and `.../R145-offset-and-bar-read-review-2026-11-15.md`; where they differ, the review's reading is the one kept.

The `+0x38` that §8 calls "a runtime table's" is the soil record's `FOOT_STEP_OFFSET`: `FUN_002dde40` fills the soils
table from `materials.rdr`'s `SOILS` list and stores that key's float at `+0x38` (D:L181399-181401), the record made
with 0 there first (`FUN_002deb30` D:L181788), so a soil without the key has no offset; entry 0 takes the map's default
material's record, offset included (`FUN_002ddc30` D:L181208). The index is the floor polygon's material byte
(`FUN_002dc1d0` D:L180305-180320). The altitude is up-positive, so a negative offset holds the body under the floor's
height.

Where the original applies it: the every-frame hold on the ground is `FUN_0059b440` D:L456513-456523 -- with the
altitude at or under the bare floor it writes floor y plus the offset, and with a negative offset the result is still
under the floor, so the next pass writes it again. (`FUN_005b0420` D:L467105-467118 writes the same sum once, at a
lift transition, not every frame: the review's finding 1.) The same function leaves the body on the BARE floor in three
cases: both bits 1 and 2 of `+0x1061` set (D:L456509); a dive (`FUN_00577e40` with `DAT_003def08`, ending at
D:L456559; the name "dive" is a port note's, research 92); and the whole floor block skipped when its two checks are both
true (D:L456491, else D:L456563). So "the original stands 0.8 low on those soils" holds on the ordinary walking path
only. The port stands every body on the bare floor (`packages/viewer/src/mover.ts` `s.y = floor.y`, about :5261); the
offset is applied only to the climb's height (`packages/viewer/src/climb.ts` `footStepOffset`; research 281).

The values: -0.8 on GRASS, BROKEN GLASS, LEAVES, ICE, SNOW and GRAVEL, and no offset on every other soil -- by the port's
golden (`packages/sound/test/golden/materials.json`, pinned against a `READERC.ZAR` fixture by
`packages/sound/test/walkTables.parity.test.ts` where the fixture is present), not by a decode in this read or its
review. The re-read off the real disc is the dev-disc test `packages/sound/test/soilsFootStepOffset.devdisc.test.ts`
(every soil logged, the six asserted at -0.8 and every other at 0 or absent), **run 2026-11-15 on the sprint's hub
against the disc tree** (a dev-disc test, 1 passed, not skipped): 46 materials, those six soils each -0.8, and no other
soil carries the key (it reads `null`, not 0) -- the values are a reading of the disc, pending review. The rig's walk-offs (§9.3) are consistent with it -- `+0x404` reads 43.375 under the falling
body and the body rests at 42.575, 0.8 below -- but which soil MP12's lower floor is was not read, so that is not
taken as the value's proof.

Not the cause of §8's extra frame: the offset is zero or negative and the landing's floor test is against the bare floor
(§8). The proposed name, **not added**: `LANDING_FOOT_STEP_OFFSET_READING` (*note only*; no constant yet) -- the height
a standing or landing body is held at, floor y plus the floor soil's `FOOT_STEP_OFFSET`, with the three bare-floor
cases above. What settles and builds it: the dev-disc test's run; the term applied through the climb's soil lookup
(with LATER 959's default for byte 0) on the ordinary path only; a unit test on a grass floor and one on a dive; and a
rig row of `+0x2e4` against the floor y standing on a known soil.

### 9.2 The health bar's loss trail (LATER 1096)

**Built 2026-12-22 (reading, pending review; `packages/viewer/src/healthBarLoss.ts`, the info box's bar).** What was open
here is settled:
- *The code and its data are r0004's too*: `FUN_00241cc0`, `FUN_00242050` and the constructor `FUN_002423d0` have no
  changed word (atlas twins, `OVL1-0x001e7040.jsonl`), and the served r0004 image holds 0.6 at `0x408078`, 0.5405405
  (1 / 1.85) at `0x408080`, 128 (the lost part's alpha) at `0x408068`, 78.6 (the other two's) at `0x408058`/`0x408060`.
- *The units are seconds*: the r0004 capture L392-PC4 (unreviewed) shows 19 full frames and the shrink on the 20th, a
  later hit not starting the hold again; the rule in single precision at 1/30 s a step gives the same.
- *The colours* are the initialiser `FUN_0042c1c0`'s (D4:L362787): the lost part (128, 128, 64), a yellow, over the
  remainder's (128, 64, 64), a red -- the reporter's "yellow to red".
- *A browser adaptation*: a delay of exactly 0 counts as run out. The original's tests (`< 0` shrinks, `> 0` counts) would
  hold the part for good there; its own frame does not land on 0, a browser's coarse clock can.
- *Not built*: the teammate's bar under the reticle (`packages/viewer/src/reticle.ts`), the same class, placed anew each
  frame, which needs its own reading.

The text as first filed, its placeholder name retired: **Level: reading, reviewed PASS WITH FINDINGS (the same read and review as §9.1, part B); the units inferred.** In the
original the bar's fill steps to the new health at once (`FUN_00241cc0` D:L89996-90008); on a drop a third quad is laid
over the span just lost (D:L90009-90015; a further drop widens it, D:L90016-90026), held 0.6, then drained toward the
new edge at 0.54054 bar widths per unit of the step it is ticked with until it is gone (`FUN_00242050`
D:L90085-90117; the 0.6 and 0.54054 are the ELF's initialised data words the read and the review each read). The units
"seconds" and "per second" are INFERRED -- consistent with the colour fade beside it -- not traced to a clock: the
ticking callers have no direct caller in the decompilation (the review's finding 3). The quads' colours are unread
(uninitialised data, no writer found), so the reporter's "yellow to red" is not confirmed. The port draws two quads, the
health and the lost share, and no trail (`packages/viewer/src/hud.ts` about :1655-1660; the room's `hurt` sets the bar at
once, `packages/viewer/src/netPage.ts` about :2339-2345). The proposed name, **not added**:
`HEALTH_BAR_LOSS_TRAIL_PLACEHOLDER` (*note only*; no constant yet). What settles it: the clock the bar's tick is
handed, the colours' initialiser, or one captured frame sequence of a hit on the original.

### 9.3 The ledge series

**Level: captures of the original by walk-off, pending review** (one match, q29 on MP12, two rounds; the records, on the
sprint's hub: `evidence/weekend-mega-2026-11-14/rig/RELAY1-q29-R145-real-ledges-first-1520Z.md` and
`.../rig/RELAY1-q29-R145-half-frames-six-falls-1526Z.md`, the second superseding the first's counts). Bodies placed on
a ledge's top 25 u back from the edge walked off it crouched by their own stick, the fall speed and the root read every
row. At true drops of 63.4758 / 69.6398 / 99.6125 u (the top's root y on the frame the body leaves the edge down to the
rest root) the original's whole-step runs land after 23 / 24 / 28 steps, every health x 0.856 / 0.738 / 0.268. Its own
clock occasionally takes a half frame, and those runs lose differently off the same ledge (63.48 u: 21 whole and one
half, x 0.914; 69.64 u: 22 whole and one half, x 0.797); the port steps whole frames only, so it is compared with the
whole-step runs.

The port's crouched walk-off over synthetic ledges of those heights (unit test `packages/viewer/test/fallLedge.test.ts`;
the hub's run, 2026-11-15 15:31Z: 2 failed, 2 passed) gives 22 / 23 / 28 -- one step short on the two low ledges, right at
99.61 u. A plain "one step of speed before the height moves" (reading (b) of §8) would give 23 / 24 / 29, so it does not
fit all three. No cure is opened and the mover is not changed; both reds, `fallDrop.test.ts` and `fallLedge.test.ts`, are
kept on the branch.

### 9.4 The leave-the-edge path, read in both builds (found, not fixed)

Level: **reading**, re-read by a fresh reviewer (source inspection of the r0001 decompilation and of the r0004 image
at its native addresses, OT.R97; the clips' root heights from the disc's `RUN/MOTION_P.ZAR`, byte-identical in both
trees, read outside the repository's test readers). Nothing in THIS section is proven. (A pointer, this section's level
unchanged, 2026-11-15: a write-watch measurement of three walk-offs exists and its per-hit files have been read --
section 9.5, with its own level; the files hold no registers. This section is not re-filed on it: it stays the
reading, and section 9.5 says what of it the measurement confirms. The cure's plan is
`../plans/2026-11-15-fall-leave-edge.md`.) No constant
is added and no source file changes; the cure is its own task after the release (the controller's ruling, 2026-11-15).

**The frame tables.** The rig's two whole-step tables (99.61 u and 63.48 u; a capture of the original, pending review)
beside the port's own (`packages/viewer/test/fallLedge.test.ts`; the hub's run 2026-11-15T15:55:59Z, 4 failed, 2
passed): the port's fall speed equals the capture's on every air frame; its root is 0.2930 high from AIR FRAME 1 on
(the original's first air frame drops 0.5546, the port's 0.2617); at 99.61 u the port takes 28 air frames against 27,
at 63.48 u both take 22 and the original's loss is for 23 steps.

**Two rules explain it, and they share one flag** (actor `+0x1061` bit 1):
- *The pose step.* On the first air frame `FUN_005af930`'s airborne branch pushes Jump fall (action 9) through
  `FUN_0057e050` (D:L440726; r4 0x5832c0), which sets the bit (D:L440727; r4 0x583348-0x58336c; bit 2's clear,
  D:L440728, is the next store, r4 0x58337c), before the animation
  pass (`FUN_0057a330`, D:L418454 after D:L418169; r4 0x556ff4 after 0x5564ac). Under the bit, `FUN_0059b870` adds
  last frame's skeleton-root y minus this frame's to the altitude (D:L456584, D:L456612; r4 0x5a14e4-0x5a14f8; the
  root passed from `+0x14c0`, D:L439111-439116; r4 0x580200-0x580220). The root sits 10.3047 over the feet in
  `seal_run` and 10.5977 in `seal_runningjump_in_air`: 75/256 = 0.29297, and 0.2617 + 0.2930 = 0.5546. The rig's body
  left the edge at 65 u/s, the run's speed.
- *The late landing.* While the bit is set `FUN_0059b440` skips its floor test (D:L456505-456510; r4
  0x5a1198-0x5a11e0): frame K goes under the floor; `FUN_0059ad30` lifts the body to it and clears the bit
  (D:L456314-456321; r4 0x5a0a38-0x5a0ab8, the last store setting bit 0); `FUN_005b0420` snaps it to the floor plus
  the soil's offset
  (D:L467105-467118; r4 0x5b62c8-0x5b6320; §9.1) with the speed still K steps; frame K+1 adds one more g dt, finds the
  body at or under the floor (a plain `<=`, r4 0x5a11e8-0x5a11f4) and hands K+1 steps to the loss (D:L456513-456523;
  r4 0x5a120c-0x5a1278). K = 22 / 23 / 27 on the three ledges gives the captured 23 / 24 / 28. The K+1 step, GIVEN K,
  does not depend on the soil's offset; K ITSELF DOES, through the drop's datum (corrected 2026-11-15, the plan's fourth
  and fifth reviews): the drops of section 9.3 are stated to the REST root, the fall is tested against the BARE
  floor, and on the 63.48 u ledge the lower floor's word reads 0.8 over the rest height while the top's equals the
  altitude (section 9.5; "no offset on the top" is an inference from that). The 99.61 u ledge ends on a
  lower floor at the same heights (rest 42.575, the floor word 43.375) and its top's floor word also equals its root, 142.1875 (section
  9.3's relays, `RELAY1-q29-R145-two-frame-tables-R142-sample1-1537Z.md`). So there the body goes under the bare
  floor on frame 27; against a floor placed at the rest height it would on frame 28. As section 9.1 says, which soil
  these floors are is not read, so none of this is the offset's proof.

**Their scope.** The bit is set by more than a walk-off -- the running jump among them (`FUN_0057e1b0`, D:L440824;
`FUN_0057df20`, D:L440678) -- so both rules hold for every fall begun under it; a cure for walk-offs alone would not
be the transcription. On the three ledges the frame counts are the same with or without the pose step: the losses rest
on the late landing, the pose step on the heights (the tables; the 39.56 below-floor write).

**Not settled.** The placed 56 u row of §8 (the late landing alone gives a loss of 0.027 there, 0 was measured; every
placed row fits only with a drop 1.06 to 1.56 u shorter than stated); the run's posed root (research 80 records an
r0004 trace of a crouch run's root moving 10.02-10.79, below `seal_run`'s constant); the fall clip's `+0x4a` flag; a
new r0004 refusal of the push in `FUN_0057e130`'s twin (r4 0x583450-0x583470, two terms unread). The rig's write-watch
(the program counter of every write to `+0x2e4`, the fall speed r4 `+0x1340` and the byte `+0x1061`; the root's y; a
standing walk-off, predicted to RISE 0.4141 on air frame 1, and a slow crouch walk-off, predicted 1.2695) settles them.

**What a cure would be** (a proposal; nothing built): the pose step on every game frame while the flag is set -- the
mover carries no posed root today, and the room computes the damage, so the root's height must reach both; the landing
handed on the next game frame with one more step, which also moves the landing's clip, sound class, still test and
jump lock; the soil's offset at the snap (LATER 1095). A constant 0.293, an unconditional extra step or a walk-off
switch would be fitted to the capture, not transcribed.

### 9.5 The write-watch of three walk-offs (measured on the original, 2026-11-15; re-read twice at the files)

**Level: a memory trace of the original running, compared value for value with section 9.4's reading and re-read at
the files by two fresh reviewers (2026-11-15; the second, of this text as it stands, PASS WITH FINDINGS). NOT YET
PROVEN: that the traced image is the original at the cited addresses rests on the rig's own comparison, unread here
(the LEVELS paragraph at this section's end, by the main controller's ruling of 2026-11-15). Until it is read the
level is "reading, measured, the image comparison unread", and nothing may lean on this section as proven.**
Tolerance: the files' four decimals
(0.0001); a value is "equal" below only when it agrees to that. Nothing is built on it and no constant is added.

**The source.** The rig's record and its per-hit files, on the sprint's hub:
`evidence/weekend-mega-2026-11-14/rig/q30-r145-r141/RECORD.md` (section 2) and `cases/X1run-`, `X2run-`, `X3walk-`,
`X4crouch-wwatch.csv` (r0004 on the rig's emulator; by the rig's record the running image compared equal, in a 128-word
window round every address cited here, with the r0004 PINE dump this project's r4 reads use (section 9.6: sha256
08be8ce7...ae9bd; a dump of
r0004 running, `plans/r0004-option-b.md` R4B.R4; r0004 is the online revision and is not on the disc, which holds
r0001); write watchpoints on the altitude `+0x2e4`, the fall speed r4
`+0x1340` and the byte `+0x1061`, armed round the edge and round the landing only; each hit's program counter and the
state before and after its one stepped instruction). The ledge: MP12, top 106.0508, the floor below 43.375, the rest
height 42.575 -- the 63.48 u ledge of section 9.3. Three gaits: a crouched full-stick run (X1run, X2run), a standing
light-stick walk (X3walk), a crouched light-stick walk (X4crouch).

**Read by this note's author from the four files** (a script over every hit row; not the record's tables copied) **and
compared one for one with RECORD.md's tables: no value differs.** What the files add or qualify:
- The files hold 18 columns a row (the program counter, the return address, the clock, the state and the state after
  the step); they do NOT hold the 32 registers the record's method names.
- X1run is partial: its watch was armed a frame late and stopped before the landing (27 hits; air frame 1 from the
  altitude store on, no frame K). Its byte read 0x80 on the top and 0x80 -> 0x82 at the push, where the other three
  read 0x84 and 0x84 -> 0x86 -> 0x82: on that walk-off bit 2 was CLEAR on the ground before the edge. Why is not read
  (X1run was the first walk-off after the body was placed).
- On the top the floor word `+0x404` EQUALS the altitude (106.0508) on every row of all four files before the
  edge frame (on the edge frame the word already reads the floor below, 43.375, the altitude still the top's). Read as
  the
  bare floor's height under the body (an INFERENCE: the lift at r4 0x5a0a64 writes exactly this word's value, the
  floor record's y, D:L456319), that says the top's soil carries no offset. Below, the
  floor reads 43.375 and the body rests at 42.575 (section 9.1's 0.8).

**Air frame 1, the same order in X2run, X3walk and X4crouch** (r4 program counters; X1run from the second line on):
1. r4 0x5a1068: the fall speed 0 -> 7.8413 (g dt).
2. r4 0x5a107c: the altitude 106.0508 -> 105.7891 (-0.2617, g dt squared).
3. r4 0x58336c: the byte `+0x1061` 0x84 -> 0x86 (bit 1 set); r4 0x58337c: 0x86 -> 0x82 (bit 2 cleared).
4. r4 0x5a14f8, the bit-1 add: the altitude changes by the root's copy `+0x14c4` before the frame minus 10.5977.

| walk-off | `+0x14c4` before | the altitude at the add | the step | section 9.4's reading | equal |
|---|---|---|---|---|---|
| crouched full-stick run (X1run, X2run) | 10.3047 | 105.7891 -> 105.4962 | -0.2929 | -0.2930 (`seal_run` 10.3047) | yes |
| crouched light-stick walk (X4crouch) | 9.3281 | 105.7891 -> 104.5196 | -1.2695 | -1.2695 (`seal_crouchwalk` 9.3281) | yes |
| standing light-stick walk (X3walk) | 11.0176 | 105.7891 -> 106.2091 | +0.4200 | +0.4141 (`seal_walk_alert` 11.0117) | NO: 0.0059 |

The gated add (r4 0x5a1574) appears in none of the four files. On every later watched air frame the bit-1 add leaves
the altitude unchanged (`+0x14c4` 10.5977 against 10.5977) -- write-watched on air frames 2 and 3 (X1run: 2 to 4) and on
frame K. Between them the plain row samples, at least one a clock value, read `+0x14c4` at 10.5977 on every air frame
and each
altitude step as gravity alone (within 0.0002): so "10.5977 through the fall" is supported by the samples on this
ledge, beside the clip's reading.

**The landing, the same in X2run, X3walk and X4crouch.** Frame K: r4 0x5a107c takes the altitude under the floor
(48.1259 -> 42.5003 the run; 48.8387 -> 43.2132 the standing walk; 47.1493 -> 41.5237 the crouch walk); 0x5a14f8 no
change; 0x5a0a64 lifts it to 43.375; 0x5a0a98, 0x5a0aa8, 0x5a0ab8 take the byte 0x82 -> 0x80 -> 0x84 -> 0x85;
0x5b62b8 -> 0x84; 0x5b6320 snaps the altitude to 42.575 -- the fall speed 168.5953 on every one of those hits. Frame
K+1 (the next clock value): 0x5a1068 168.5953 -> 176.4366 (one whole g dt more); 0x5a107c 42.575 -> 36.6878;
0x5a1228 the speed -> 0; 0x5a1278 the altitude -> 42.575; and the health cell read beside them changes between K+1's
hits (45.71 -> 41.42, 41.42 -> 37.12, 37.12 -> 32.83: a loss of 4.29, 4.30 and 4.29 -- the same at the file's two
decimals, which is all that cell
holds).

**What it confirms of section 9.4, and what it does not.**
- CONFIRMED, measured: the flag set on air frame 1 by the fall's push, after that frame's altitude store; the bit-1
  add as the root's change, exact for the two crouched gaits; the gated add not run; the lift, the flag's clear and
  the snap on frame K with the speed kept; one more whole g dt and the speed's hand-off on frame K+1; the health
  changing in K+1.
- THE FRAME COUNT IS SHOWN; THE SPEED IS NOT A WHOLE-STEP ONE. In X2run, X3walk and X4crouch frame K is the 22nd
  clock value counting air frame 1 as the first -- K = 22, section 9.4's K for this ledge -- 21 game frames after
  it, ONE OF THEM SHORT (0.0167 s against 0.0334 s; ending at clock 90.9738, 144.0187 and 178.1088, a different air
  frame in each). So the speed at K, 168.5953, is 21 whole steps and one short step (3.928; a half step is 3.921),
  and the loss is a short-frame run's (section 9.3's x 0.914 kind), not the whole-step x 0.856. The short frame is
  the game clock's own pattern -- one about every 1.9 s on the ground too, with no watch armed -- not the watch's.
  (Corrected on this section's review: it first said "20.5 game frames", dividing the clock difference by a whole
  frame's length.)
- NOT CONFIRMED: the standing walk's root. It read 11.0176, not `seal_walk_alert`'s 11.0117; whether that is a blend
  with the jog's clip is not read (the cure's plan names it and leaves that gait unbuilt).
- The three gaits land on the SAME frame with the same speed though their altitudes at frame K differ by 1.69 (the
  pose step's whole range): on this ledge the pose step does not move K.
- Not write-watched: `+0x105e` (the airborne bit); the frames between air frame 3 and frame K (the row samples
  cover them, above); any placed drop; a running jump. Section 9.4's "Not settled" rows all stand.
- LEVELS, after two fresh reviews at the files (2026-11-15; the first withheld its PASS on two wordings, corrected
  here; the second, of the corrected text, PASS WITH FINDINGS, notes only; their records are on the sprint's hub,
  `evidence/bug-reports-review-2026-11-15/R145-research151-s95-review-c466d19a8d.md` and
  `FLE-plan-review7-and-s95-rereview-249b6cc19a.md`).
  MEASURED VALUE FOR VALUE on this one ledge (tolerance 0.0001; the health cell 0.01): the order of the writes at
  their program counters; the bit-1 add equal to the change of `+0x14c4` for the two crouched gaits; the gated add
  not run; the lift, the flag's clear and the snap on frame K with the speed kept; one more whole g dt and the
  hand-off on frame K+1; the health changing in K+1; the same K and speed for the three gaits; and K = 22 here, on a
  run with one short frame.
  THEIR LEVEL (the main controller's ruling, 2026-11-15): **reading, measured, the image comparison unread.**
  "Proven" is a trace of THE ORIGINAL, and that the traced image IS r0004 at the cited addresses rests on the rig's
  statement (its record's section 1 and `RELAY1-elf-compare-and-fault2-1947Z.md`), whose comparison files
  (`citedcmp-B.txt`, `elfcmp-B.txt`) have since been read (section 9.6): they compare CONSOLE B's image, not the
  traced console C's. They are PROVEN ONCE BOTH LINKS of section 9.6 are read
  by a reviewer (the running image equal to the dump; the dump equal to the served image); not before. A fresh reviewer
  of the record alone (2026-11-15; `evidence/bug-reports-review-2026-11-15/R145-s95-image-compare-review.md`) found
  it supports the coverage (all 14 program counters lie in a segment whose only differing words are 455 KB above
  them) but that the reference file is itself a dump of r0004 running, not the served image R4B.R4 calls pristine --
  so the rig's comparison is one dump against another. The controller then ruled the reference (section 9.6), and
  what closes the chain is there: the running image equal to the dump (the rig's raw file, owed) and the dump equal
  to the served image (ours, made). (Two of the cited program counters, 0x5a107c (a branch) and 0x5a0ab8 (a
  jump-and-link), are transfers whose
  delay slots hold the
  stores; the rig's emulator reports such a store at the branch's address.)
  A READING or an inference still: `+0x404` as the bare floor (so "no offset on the top"), the 99.61 u extension,
  and the push being `FUN_0057e050` (taken from the program counter's range). Measured with no source: the standing
  walk's 11.0176. Section 9.4 keeps its own level: what is proven here is these writes, not the functions' reading.

### 9.6 The r0004 reference image, and the two comparisons section 9.5's level waits on

**The ruling** (the main controller, 2026-11-15, by session message; a choice between readings, logged in the cure's
plan for the owner, his to overturn): the reference for "the original" at r0004 is THE SERVED DECRYPT -- "the image
as served, with no emulator and no pnach in it"; the PINE dump "is a running image OF it and is evidence only as far
as it is shown equal". (r0004 is the online revision, OT.R97; the disc holds r0001. Section 9.5 first called the
dump "the disc's r0004 image": wrong, corrected.)

**The two files, pinned** (read-only, under the desktop tree `SOCOM_PC_ROOT` on the sprint's hub; neither is in git;
no note pinned either before this one):

| file | bytes | sha256 | what it is |
|---|---|---|---|
| `game/r0004/served/socom2_game_served.elf` | 5,016,064 | `ce5e7717444dfffb4abb5ef2695d9af7d7ef0f814aa744bbe1ae182ee3d200ec` | THE REFERENCE: the ELF assembled by the desktop project's tools from the served r0004 decrypts (see below; its `.repair.json` lists no repair) |
| `game/disc_r0004/socom2_game.elf` (the same bytes as `game/overlays_r0004/socom2_game_r0004.elf`) | 5,016,016 | `08be8ce7940a976690d5f6593ec643b177a3d4f9b569e4e466aa45d86b7ae9bd` | the PINE dump: r0004 as it ran on an emulator (R4B.R4); it differs from the served image in 124 words of the ranges both files hold, none near a cited address (below); the file the rig compared its running image with |

**The chain, and where it stands.** Section 9.5's listed claims are PROVEN -- on its one ledge -- when both links are
read by a reviewer:
1. *The running image equals the dump at every cited program counter.* The rig's own comparison. Its raw output is
   on the sprint's hub and was READ by a fresh reviewer (2026-11-16; PASS WITH FINDINGS;
   `evidence/bug-reports-review-2026-11-15/R145-link1-and-kept-runs-review-e8a4a12ffd.md`, which also read the
   `r4seg` and `r4prov` runs and this section's provenance: PASS, PASS, PASS WITH FINDINGS). WHAT THE FILES SHOW:
   `elfcmp-B.txt` (console B, port 28012, against the dump of the sha above, 2026-11-15T19:42:48Z to 19:45:39Z, in
   match-q30) lists every differing range of the segment 0x4c5380-0x6699b8 -- 710 words in 31 ranges, the first at
   0x627f68 -- and all 14 program counters lie in that segment, the nearest differing word 465,992 bytes above the
   highest: EVERY ONE EQUAL. (`citedcmp-B.txt` has no header and gives each of its 59 windows only as a label and
   "128 words, 0 differ": by it alone 13 of the 14 are covered however the windows are anchored, 0x5b62b8 only if
   they are centred.) WHAT THEY DO NOT SHOW: THE COMPARED CONSOLE IS NOT THE TRACED ONE. The write-watch ran on
   console C in match-q30b (launched 19:47Z); no file compares console C's image in any match. That C's image was
   r0004 at the cited program counters is a good INFERENCE (the same rig, emulator build and package; C's hits at the
   predicted program counters with the predicted effects) and not a measurement.
   **STILL OWED, and the one thing between section 9.5 and "proven"** (the main controller's ruling, 2026-11-16):
   the same comparison run ON THE CONSOLE THAT IS TRACED, in the SAME session as a write-watch, its output kept with
   a header (port, console, match, the dump's sha256, stamps). It rides with the cure's open rows (the placed
   drop's watch); the ask is in the rig's ask file for this lane.
2. *The dump equals the served image at every cited program counter.* OURS, MADE 2026-11-15T23:09:56Z by a script
   (`r4cmp.py`, kept with its output on the sprint's hub:
   `evidence/bug-reports-review-2026-11-15/tools/r4cmp.py` and `.../R145-s95-r4cmp-dump-vs-served.txt`): the 14
   program counters of section 9.5 (every `0x5.....` token of its text), 256 bytes either side of each, compared as
   32-bit words through each file's own program headers -- 1,806 words, NONE differs. READ by a fresh reviewer
   (2026-11-15, PASS WITH FINDINGS, notes only: it re-ran the script, got the same output line for line, and checked
   the 14 words and four windows with its own code;
   `evidence/bug-reports-review-2026-11-15/R145-s96-r4cmp-review-e9554e0c5f.md`). THIS LINK IS CLOSED.
   Beyond the windows (the reviewer's point: they leave out the rest of each function, the callees and section 9.4's
   other ranges), a second kept run, `tools/r4seg.py` -> `.../R145-s95-r4seg-dump-vs-served.txt`
   (2026-11-15T23:19:56Z; not yet read by a reviewer), compares every range both files hold: 0x100000-0x1d5600, 0
   words differ; 0x1e7000-0x434d88, 77 of 604,002 differ (0x1e70cc to 0x4282b4); 0x4c5380-0x669980, 47 of 430,464
   differ (0x659638 to 0x65f130). Every r4 address sections 9.4 and 9.5 cite (30, range ends included) and the
   lift's call target 0x5b6a60 holds an EQUAL word, the nearest differing word 666,584 bytes away.
Until both links are read, section 9.5 stays "reading, measured, the image comparison unread".

**What the reference is, exactly -- its own provenance** (derived from the desktop project at its pinned commit;
`desktop@be5578311f` is the `ref/desktop` submodule's pin, an ancestor of the desktop's pushed `main`; a reading,
pending review; the byte checks by a kept script, `evidence/bug-reports-review-2026-11-15/tools/r4prov.py` ->
`.../R145-s96-r4prov-served-elf.txt`, 2026-11-15T23:26:27Z, on the sprint's hub, not yet read by a reviewer).
- **The served package.** `game/r0004/served/APACHE00.ZDB` (1,605,944 bytes, sha256
  `d9f67b53a984d15ace0650e2ab26bac2d53885d05760a7f25a43b484e6e696a0`) -- the code package as served. WHERE it was
  fetched from and when is cited by no note here: A GAP, LATER 1109 (a).
- **The decrypt.** `desktop@be5578311f:tools_py/decrypt_apache.py:1-18`: the game's decryption routines (the boot ELF's
  loader and its DNAS overlay) are run under an emulator HARNESS to decrypt the package, the result inflated and
  written out as the plain overlays. Said exactly (the link-1 review's finding): the harness is not the bare game --
  3,172 R5900-only instructions of the boot ELF and 324 of the DNAS overlay are replaced by traps and emulated by the
  tool (`decrypt.log`); the DNAS overlay is loaded ALREADY DECRYPTED and its self-decryptors stubbed
  (`desktop@be5578311f:tools_py/decrypt_apache.py:116-123`); the kernel, the start-up and the IOP calls are the
  tool's stand-ins (`:163-166`, `:287`). What backs the output: both entries inflated without error (the zlib
  stream's own checksum held) and the log's "data reads hitting patched words: 0". Its two outputs: `ftscore.bin`
  (2,416,128 bytes, sha256
  `b04fdb31368d407be884748bc502212d5d6a4f96e13f7dd1bd080e099f22a6c5`) and `zsealetc.bin` (1,721,856 bytes, sha256
  `c125f2465fb9f2ee714621cb5b66c4bc6efdd3a83d395db4acc1a18e392bfa53`) -- R4B.R4's "pristine served decrypt". The
  `decrypt.log` beside them is that run's; it names no commit, so THE RUN ITSELF IS NOT PINNED (the tool's bytes in
  the desktop tree today equal the pin's): a gap, LATER 1109 (b).
- **The assembly.** `desktop@be5578311f:tools_py/make_overlay_elf.py:1-17`: the decrypted overlays and the boot
  ELF's own segment are wrapped into one ELF, each overlay one loadable segment at its header's load address, and
  nothing is rewritten unless the repair is asked for. The ELF's sidecar (`.repair.json`) lists NO repair and names
  three tools by sha256 -- `tools_py/make_overlay_elf.py` 3e468dca..., `tools_py/overlay_repair.py` 5b92631a...,
  `tools_py/r0004/capsule.py` 4318a549... -- each equal, byte for byte, to that file at `desktop@be5578311f`.
- **WHICH BYTES ARE WHOSE** (the script's output): the first 4,096 bytes are the ASSEMBLER's (the ELF header and
  program headers); segment 0 (0x100000-0x1d5600, 873,984 bytes) is THE BOOT ELF's own segment, equal in every one
  of its 218,496 words to the disc's image (r0001's: the boot code is not what r0004 changes); segment 1
  (0x1e7000-0x434e00) is `ftscore.bin` WHOLE, byte for byte; segment 2 (0x4c5380-0x669980) is `zsealetc.bin` WHOLE,
  byte for byte; nothing follows. So every program counter sections 9.4 and 9.5 cite -- all in 0x4c5380-0x669980 --
  is a byte of the served `zsealetc.bin` itself, untouched by the assembler.
- **What that makes it.** The best image this project holds of r0004 as served: the served package, decrypted by
  the game's own decryption routines under that harness, then wrapped with no rewrite. Not a file a server sent as it
  stands,
  and not a disc image. Its standing as "the original" is the controller's ruling above, with the two gaps in LATER 1109
  (the package's source; the decrypt run's commit).
- The dump's 124 differing words are NOT all the "pnach contamination" R4B.R4 lists (its 0x2cc670 / 0x2cc674 do not
  differ here; 0x1e70cc does): most look like run-time data of a running image. Not read further.

## 10. FALL-DAMAGE-LANDING-FRAME (LATER 2652; 2026-12-15; reading, pending review; [b], B3 and C3 built on `agent/fall-air-push`, [c] built on `agent/fall-landing-frame` (C4: the hang's jump-down unflagged), [a] built and reverted; the second reader's five findings on C105 cured on `agent/fall-cure`, s10.10)

The row was opened on the MP8 capture of research 391 s13.5 (PC 1, r0004, three trials; that section is not in this
tree's research 391, which ends at s12.4: it is at `92deef25e6`, on the pushed branch `agent/r4-slide`,
`socomlegacy/docs/research/391-r0004-movement-and-stance.md:1451-1454`, the speed and the health below): a fall charged at 215.64
u/s (health 1.0 -> 0.327) where the last logged fall speed was 207.8, one g dt more. LATER 2652 as filed ("the port
charges a fall's damage on the speed before the landing frame's gravity") is WRONG: the port already charges the
landing frame's speed wherever the fall is flagged (since LATER 1176), and the MP8 capture agrees with it there
(10.3). What is open is WHICH entries carry the flag.

### 10.1 The damage's speed, and the frame's order
The damage reads ONE word in both builds, and so does the landing's clip: `FUN_005af930` takes the frame's starting
fall speed (`+0x133c`; r0004 `+0x1340`) into a local (D:L466790), hands its address to `FUN_0059b440` (D:L466809), then
to `FUN_005af590` (D:L466910), which classes the landing on it against `land_hard_fall_rate` (`DAT_0044c260`,
D:L466661) and calls `FUN_005ac1f0` with it (D:L466656), whose fraction is section 2's. Per game frame:
1. `FUN_0059b440` adds g dt to the fall speed and moves the altitude by it (D:L456496-456498);
2. unless `+0x1061` bit 1 (the flag) is set it tests the floor strictly and -- on or under it with a fall speed of 0 or
   more -- lands: writes the speed into the local, zeroes the stored one (D:L456513-456516) and clears the airborne bit
   (D:L456528);
3. `FUN_005af930`'s airborne branch: a LIVING (health `+0x1044` > 0, D:L466816; r0004 D4:L508011) airborne body with
   none of the listed actions on top (the launch 8, the fall 9, the knock's falls, the landings, D:L466816-466828) gets
   the fall pushed by `FUN_0057e050` WITH the flag (D:L466956-466970, D:L440726-440728); r0004 the same (`FUN_005b5660`
   D4:L508175-508188 -> `FUN_005832c0`, the flag D4:L481281);
4. under the flag, with the jump delay `+0x1360` <= 0, `FUN_0059ad30` lifts the feet to the frame-end floor if they are
   under it -- falling OR RISING, no sign test -- and clears the bit, leaving the speed and the airborne bit
   (D:L456314-456323; r0004 D4:L497338-497345);
5. the next frame adds g dt and, falling, lands: the damage reads the contact frame's speed + g dt (section 8); rising,
   step 2's sign test refuses the landing and the body rides on, landing on a later contact.

### 10.2 Who writes the flag (corrected 2026-12-15 on the fresh review; *was* "r0001 the airborne push only, r0004 adds three")
The flag is set the same way (bit 1 set, bit 2 cleared) by THIRTEEN functions in EACH build -- re-read at the lines:
- the airborne branch's two pushes: `FUN_0057e050` (D:L440727-440728) and the flag-only `FUN_0057df20` (D:L440678-440679)
  for the peek states 9/10/3 (D:L466960-466964);
- the RUNNING JUMP: `FUN_0057e1b0`, its speed >= 15 branch (D:L440824-440825); the standing branch does not set it;
- the DIVE: `FUN_0057e540` (D:L440909-440910), and `FUN_0059ad30` (D:L456276-456278) and `FUN_0059b440` (D:L456547);
- the BLAST KNOCK and the knock falls: `FUN_0057e770` (D:L441065-441066), `FUN_005807d0` (D:L442131-442132),
  `FUN_0057ee00` (D:L441179-441180), `FUN_005a21b0` (D:L459724-459725);
- the LADDER SLIDE: `FUN_00582540` (D:L442967-442968), `FUN_00589aa0` (D:L446578-446579);
- the network replay of these: `FUN_005880e0` (D:L445779-445880).
r0004 has the same thirteen (D4:L481222, 481281, 481401, 481470, 481694, 481810, 482788, 483629, 486443/486515/486529,
487228, 497301, 497571, 500760; the fresh review's list, the jump's, the dive's and the knock's re-read). So the running
jump, the dive and the knock are flagged in BOTH builds; the port's have been unflagged against r0001's code too.
Clearers: r0001 D:L418164, D:L419830, the clamp D:L456319, the probe miss D:L467096; r0004 the same four plus two with
no r0001 counterpart found, both UNREAD: `FUN_005acbb0` (D4:L503253) and `FUN_005b7cc0` (D4:L509296).
The port flags the walk-off (`FALL_FLAG_READING` 'walk-off') and, here, the air tick's push ([b], 10.6).

### 10.3 What the MP8 capture says, and what it does not
The MP8 fall began at a slide's take-off, the fall action (0x9) pushed two frames after (the airborne branch). In the
port that take-off is a walk-off and is ALREADY flagged: its landing there is 180.3 u/s = 23 x 7.841, the flagged
k + 1 for a 63.9 u drop (unflagged, 172.5). So the capture shows the original's late landing where the port already
has it (a capture comparison at one height, the values transcribed from the rig's summary; the damage curve holds at
215.64, section 2). It says nothing of a PLACED body. Pinned since 2026-12-15 by `fallFlagEntries.test.ts` (unit tests
over synthetic geometry, not the capture's trajectory, which the port does not follow -- research 391 s13.5 at
`92deef25e6`, above): a flagged
walk-off from rest down 63.9 u lands on frame 23 at 23 g dt = 180.35 u/s, about 0.856 left; the capture's charge is
its last logged fall speed + one g dt (207.8 + 7.841 = 215.64) and the curve there leaves 0.327.

### 10.4 The placed body (LATER 1240, `FALL_FLAG_PLACED_READING`): two readings, settled by PC 1's drops (10.9)
By step 3 a placed living airborne body is flagged. R145 (relay-1, MP12, 2026-11-14) placed bodies "in the air at rest
over flat ground" by a set-up write, logged the placement and read the six healths from memory each row, printed to a
tenth: 50 u and 56 u no loss (56 u in the second batch, no numbers printed), 62 u x 0.857, 75 u x 0.619, 90 u x 0.386,
120 u dead. Flagged, the 62-120 u rows fit exactly (k + 1 frames); unflagged they miss by 0.117 of every maximum (9 to
58 print steps). But the stated height's DATUM is given nowhere: with all six rows the unflagged port fits if each drop
was 4.196-4.439 u longer than stated, and the flagged one if 1.06-1.56 u shorter (the fresh review of 2026-12-15) -- so
the rows need one more g dt from SOME cause, and the 56 u row contradicts the flag at its stated height. Held:
SETTLED BY placed standing bodies dropped 54, 56, 58 and 60 u at rest onto MP8's flat `land01` (floor y 139.956 at
(1755.90, 1049.94), nothing within 70 u overhead), logging THE FEET'S HEIGHT AT RELEASE and per frame the feet, the
altitude `+0x2e4`, the fall speed, the flag, the airborne bit, the stack top and the healths, and which words the
placement writes. From rest, 54 u reaches the floor on frame 20 (no loss either way); 56, 58 and 60 u on frame 21
(164.66 u/s): unflagged no loss, flagged 172.5 u/s and x 0.973. Built on `agent/fall-landing-frame` ([c]); PC 1's captures of 2026-12-15 settle it flagged (10.9).

### 10.5 An ordinary jump, with the extra frame
Both builds flag the running jump (10.2), so by the code it lands a frame late. Its launch writes 0.85 x 235 x 0.4 =
79.9 u/s up (`+0x1368`, D4:L481400); on flat ground it comes down at most one g dt past that at contact and one more at
the late landing: 95.6 u/s at most, under the damage's light speed 170.70 (`FUN_005ac1f0` D:L464890-464897; the table's
FALLING_DAMAGE_LIGHT, `FUN_0059ba80` D:L456671-456682) and under `land_hard_fall_rate` 115. No health and no class
change; the landing comes 525/15734 s later.

### 10.6 What is built, and what waits (2026-12-15, the controller's word)
- **[b] the air tick's push** (`FALL_FLAG_AIR_PUSH_READING` 'flagged'; `agent/fall-air-push`, re-cut onto next
  ccfd3af369 without [c]): the port's air tick pushes `Jump fall` for a body in the air with neither the launch nor the
  fall on top -- its one live entry a running jump whose launch's 2.21 s runs out in the air -- and now raises the flag
  with it (step 3). Player-visible: on the PAGE, only flights longer than 2.21 s -- about 350 u under the take-off, landing
  near 416 u/s, far past the deadly speed 237.49, lethal flagged or not -- land a game frame later; in the ROOM also the
  ordinary jump below (s5's row and `FALL_FLAG_AIR_PUSH_READING`'s comment say the same, s10.11). It moves no measured row.
  *Qualified 2026-12-16 (s10.10 (5)):* in the ROOM a second entry is live -- a dropped stretch of a seat's commands runs
  the launch's clock with the body held (`Walker.elapse`), so an ORDINARY running jump can have its launch run out
  mid-flight, even mid-rise, and take the flagged push on its next movement ticks: it lands a frame after contact,
  +7.84 u/s, under the light speed on the flat (s10.5's 95.6 at most): no damage, no class change.
  **B3**: the flag only for a living body (D:L466816; D4:L508011): a SEAL killed in such a flight falls unflagged. The
  push's predicate is otherwise narrower than D:L466816-466828 (no exclusion of Land forward, Climb over, the ladder
  slides, the m203 reload or the dive; no `FUN_0057e130` / `FUN_00589900` test; the corpse's push itself) -- none
  reachable found; a LATER text for seat-merge.
- **C3 the rising guard** (built here): a flagged body lifted while rising is not landed on the next frame; it rides
  on and lands on its later contact (step 5; *was* LATER 1176's named F2). Its test is the original's exactly: the
  fall speed after its g dt, 0 or more, non-strict (D:L456496, D:L456513-456514, D:L456524-456528). NO live fall reaches
  it at this head, because nothing gives a FLAGGED body upward speed: `setAirborne` and the knock clear the flag before
  they write a speed, a walk-off starts at vy 0 and only loses speed, and [b] arms past the apex (*qualified 2026-12-16,
  s10.10 (5): on the page; in the room a dropped stretch mid-jump can run the launch out before the apex, and [b] then
  arms a RISING body -- `roomFall.test.ts` holds it; C3 is live on that path*) (every write of the
  vertical speed in the `Walker` audited by the fresh review of d194aa7625). The same review's dev-disc sweep (MP51, MP2
  and MP8; 24 starts a map from the AIMAPS slots and respawns, 8 headings, 8 s with and without a running jump; 1,152
  runs, ccfd3af369's mover against d194aa7625's): 568 landings identical in tick, speed, class and clip, every end
  position identical, C3's branch fired 0 times, no lift with vy > 0. It is the flagged path's missing guard for any
  future upward hand-off and for [a].
- **[c] the placed body**: built on `agent/fall-landing-frame`, settled by PC 1's drops (10.8, 10.9); the hang's jump-down left unflagged (C4, 10.8; HANGDROP-PC1).
- **[a] the running jump, the dive and the blast knock** (built 4e4c4a113a, reverted a879c17901 on
  `agent/fall-landing-frame`; here three `it.todo`): both builds flag their pushes (10.2), yet the two MEASURED running
  jumps -- both flights INTO A FACE (ac, 2026-11-04) -- pass without the flag and failed with it. With C3's guards (a
  scratch run, not committed: [a]'s running-jump arm on top of this branch; hub unit and dev-disc runs): the M51
  guardwall 17.43 case now PASSES with the flag (its failure was the missing guards); the M51 ditch jump still lands at
  z 829.51 (the capture 830.15; unflagged 830.057) -- a real disagreement for that flight; walk.test's running jumps up
  a slope dip under the slope by 0.50-1.08 u (cause not traced; the flagged path tests the floor on frame-end ticks
  only); the flat jump lands on tick 47 (was 45); gameFrameHybrid's drawn height and bridgeWedge's MP2 hash move;
  weaponLine's walking sweep (iii) timed out at 5 s (not an assertion). The captures say nothing of a FLAT running jump:
  [a] may be right there and wrong only as built. UNRESOLVED, named, not built: r0004's two unread clearers (10.2).
  Settled by the ditch record (ditch-capture-2's per-frame rows) or PC 1's flat running jump with the flag logged.
  What [a] would move (the port's sweep, flagged against unflagged): a running jump off a 10/20/30/40/50/60 u ledge
  lands at 108.3/131.8/147.5/163.2/178.9/194.6 u/s (each 7.84 more), the damage at 50 u 0.005 -> 0.122 and at 60 u
  0.240 -> 0.357, no class change.

### 10.7 Page and room
One implementation: the flag lives on the `Walker` (`fleArm_` raised into `fleFlag_` at an air frame's end), which the
page and the room both run through `MoverSim`, so the same fall is flagged on the same tick in both. The entry paths: a
correction or a rewind across the flagged frame -- `saveState` / `restoreState` copy every own field but `KEPT_SHARED`'s
(the grid and its caches, the listeners, the driver, the clips' roots, the accumulator), the flag's fields with them,
so the replay flags it again; a respawn -- `place` / `seed` reset the body, clearing the flag, the landing pending and
the miss; a knock on a remote body -- the room's `Walker` of that player takes it, the page draws a remote body from
the room's snapshots (`remotePlayers.ts`, `snapshotOf`), not flown; a bot's fall -- a CPU seat is a room player with
`sim.ai`, the same `Walker`; a hostage's -- its own `Walker` (`hostageFollow.ts`). The page predicts no damage (the room
charges it, `diedOfFall`). One window (B3; the fresh review's R5): the page learns a death only when the room's kill
arrives, so in that window the living guard can arm on the page and not in the room -- only in a flight past the
launch's 2.21 s; the page predicts no damage there and is corrected by the room.

### 10.8 [c] the placed body, as built (`agent/fall-landing-frame`, on top of 10.6)
`FALL_FLAG_PLACED_READING` 'flagged' (red `a9c62d39ca`, green `7cd94422a5`; the room tests `ecf1fdd01d`): `setAirborne(true)`
arms the flag at its push. PC 1's placed drops settle it (10.9); it lands for the placed body and the flinch pops of a climb, and the hang's jump-down stays unflagged, as HANGDROP-PC1 shows (C4 below).
- **What it moves**: a placed drop lands a game frame late, +7.841 u/s -- the smallest damaging drop from rest 61 -> 55 u,
  the lethal one 122 -> 114 u (the port's sweep, 1-400 u; the 60 Hz and the 30 Hz grain identical: the fall steps per
  game frame). No spawn on any map: the room places a respawn with `Walker.place` / `seed`, which stand the body on its
  floor and clear the flag. Its live entries: a climb popped by a flinch (`traversal.ts` `flinchPop`): flagged, +1 frame,
  +7.84 u/s, the clip, the 40-115 band and the damage class unchanged; the hang's jump-down: NOT flagged (C4 below,
  HANGDROP-PC1), landing on its contact frame at 69.42 u/s off a 30 u wall as on the base (flagged it was 77.26 a frame
  later); a blast on a body mid-traversal (`net/blast.ts`): the knock clears it in the same call, none.
- **The moved tests, by the source of their numbers**: `fallDrop.test.ts`'s rows are R145's measurements (62/75/90/120 u
  green), its 56 u row PC 1's steady drop (164.667 -> 0.0270, green; R145's 56 u kept in its MEASURED table, s10.9);
  `round.parity.test.ts`'s "under 62 units hurts nothing" (2026-10-02, before R145) took its 62 from the disc's light
  height through the continuous fall and pinned the port's 55 u output -- retired for PC 1's measured 54 u (no loss,
  three of three), its 91 u half its own case; `roomFall.test.ts`'s two 85 u drops pinned the port's own output and are
  re-pinned, 196.03 -> 203.87 u/s, f 0.379 -> 0.497.
- **C2, the corpse (built)**: `Room.kill` and the page's `setDead` release a held move (`releaseMove` -> `setAirborne`)
  and mark the body dead on the same tick; the original's airborne branch runs only for health > 0 (D:L466816; r0004
  D4:L508011) and no flag writer is in the release path. The arm is raised only for a body alive at the frame's end: a
  SEAL killed on a ladder or a hang falls unflagged and lands on its contact frame (`fallFlagEntries.test.ts`).
- **C4, the hang's jump-down (read 2026-12-15; CAPTURED 2026-12-16)**. The let-go pushes "Hang jump down" (0x24, a
  one-shot, `seal_hang_jumpdown` 1.5 s) from the hang's state 4 (`FUN_00581c10` D:L442618-442623). Two readings were
  weighed at the source: (i) the state word stays 4 through the one-shot (research 86's rule for its one writer), so
  `FUN_005af930` skips the whole airborne step (D:L466782; r0004 D4:L507977) -- no gravity step, no push, no flag, the
  altitude the floor record's; (ii) the state leaves 4, the airborne step runs and its push, past the gate `FUN_0057e130`
  -> `FUN_00589900` (D:L440745-440770, D:L446423-446473; r0004 `FUN_00583400` -> `FUN_0058eea0` D4:L487073-487127),
  carries the flag. The controller chose (i) on 2026-12-15 (each step a read line; (ii) needing a state write no line
  shows) and C113 was built on it: `FALL_FLAG_HANG_DROP_READING` 'not flagged' (`Traversal.hangDown` hands off with
  `setAirborne`'s `flagged` false).
  **HANGDROP-PC1** (PC 1, r0004 on the online pair, MP8's `climb08` face, h 28.94, 2026-12-16; a capture of the original,
  one machine, three trials, not scored by the harness; per game frame from the let-go, f0 the last "Hang" frame): 0x24
  on top from f1 to f35, the state word `+0x174` 0 FROM f1 (not 4), the `+0x1061` byte 0x04 on EVERY frame f0-f40 (the
  fall flag never set), `+0x105e` bit 5 clear throughout; the feet rise f1-f8 (the clip's root), snap to the altitude at
  f9, and the fall speed `+0x1340` grows exactly 7.841 a frame f10-f19 (f11-f19 in t3) to 78.413 (70.572), reading 0 at
  f20, the landing; `+0x2e4` and `+0x404` part from f1. So READING (i)'s MECHANISM IS FALSE (the state is not 4, the
  airborne step runs, the altitude is not the floor record's), and READING (ii) holds for the speed but NOT for the flag
  (the push that would carry it never sets it). C113's src is right on this path -- no flag, and the landing on its
  contact frame (its late-landing rule does not fire) -- and is unmoved; the two readings are withdrawn. Held by
  `viewer/test/hangDropPc1.devdisc.test.ts` (the port at `climb08` on the disc's MP8 with the disc's clips: no frame-K lift,
  every falling frame's step 7.841 within the capture's 0.001 spread, the landing at the last falling frame's speed plus
  one g dt), with `traversal.test.ts` and `roomFall.test.ts` (the synthetic 30 u wall, through the traversal and the room).
  **What differs and is NOT cured here** (the base's too, not C113's): the drop's own motion (HANG-DROP-FALL) -- the port
  hands off to its fall at its frame 8 and lands at frame 14 at 53.74 u/s; the original's speed grows only from f10,
  after its altitude snaps at f9, and lands at f20 at 78.41: six frames later and 24.7 u/s faster; no damage either way
  (both under 170.70), the landing's class the same; and the entry (HANG-ENTRY) -- the original offered the hang 12 u
  out with no wall contact (`+0xed4` 4 from the sixth vsync) on Cross's release; the port offers it on the wall's
  contact (research 86's entry is r0001's reading).
- **Stale records**: research 101's row and `fallDrop.test.ts`'s header are brought up to date here; LATER 1240's row and
  LATER 2652's (which has no row) are seat-merge's.

### 10.9 PC 1's captures of 2026-12-15 (r0004 PINE PCSX2, lockstep every vsync, MP8 `land01`, standing; captures of the original, relayed whole by seat-shadow-plopp, unscored by the rig; the record FALL-PC1.zip, sha256 5c0307d0..., not yet on this host)
- **The placed drops (10 valid at h = 54/56/58/60 u, idle)**: A PLACED BODY'S FALL IS FLAGGED -- `+0x1061` bit 1 from the
  first 0x9 frame to the frame before contact; contact keeps the fall speed; the next frame puts 0xb on top and applies
  the loss, subtracted from the health: contact 156.8 and 160.75 -> 0; 164.67 -> 0.0270; 168.60 -> 0.0858; 172.51 ->
  0.1444 -- the curve at the contact speed + one g dt, every row (`fallFlagEntries.test.ts`, the five pairs, 0.0005).
  So **[c] STANDS in its rule** (the flag and the K + 1 charge are measured). It **CHANGES** at the fall's start: the
  capture shows two start paths and the port has neither -- 0x9 at f2 with a +0.625 u hop (6 drops), or 0xa at f2 then
  0x9 at f3 (4 drops; the relay said 7 and 3, FALL-PC1's rows say 6 and 4) -- and the same h gives different contact speeds (the half-g-dt contacts 160.75 and 168.60
  are unreachable from rest in the port, whose contacts are whole multiples of g dt). The hop is not the standing pose
  step (the disc's `seal_stand` root 11.4844 over the fall clip's 10.5977: 0.887): unread. R145's 56 u row (no loss) is
  what a slower start or a one-vsync frame gives -- settled from FALL-PC1's own rows below.
- **The running jump (flat, 4 identical, 65 u/s)**: Square at f20; 0x8 (the launch) at f21 with the flag and the airborne
  bit SET; the impulse at f23 (fall speed -72.06 = -(79.9 - g dt)); apex 151.17; contact f41 (69.08), 0xa on top at f42,
  no loss. The FLAT running jump is flagged at its own push and lands one frame after its contact: [a]'s settler for a
  flat jump is met, and [a] holds there (10.6); the face-contact ditch flight still disagrees, and r0004's two unread
  clearers stay named.
- **The dive (3 identical)**: Triangle held while running; 0x140 over 0x1a over 0x1 at f21, `+0x174` = 6; the flag SET
  f21-f25 while y stays on the floor; bit 2 at f26; the fall speed reset to 7.84, then +3.27 a frame to f35; a ground
  slide decelerating 5 u/s a frame; prone at f49. Not scored here (the port's dive is [a]'s, held).
- **FALL-PC1's rows, read as data (2026-12-15, the record on the hub)**: the start path is set by the set-up WRITE's
  phase in the game frame, not the height -- 0xa at f2 then 0x9 at f3 (y -0.118) in all four drops whose f0 lasted ONE
  vsync, 0x9 at f2 with a +0.625 u hop in all six whose f0 lasted two (h58 took both: t1 the hop, t3 0xa); and the
  half-g-dt contacts (160.754, 168.595) fall exactly where a game frame mid-fall took one vsync (half its dt: a 3.92 step
  of the fall speed). Both are the rig's pacing. The steady drops (no one-vsync frame between the first air frame and
  contact): h54 t2/t3 156.826 -> 0; h56 t3 164.667 -> 0.0270; h58 t1/t3 164.667 -> 0.0270; h60 t1 172.508 -> 0.1444
  (each loss from the drop's own health before and after). The port's placed drop from rest, flagged, matches h54, h56
  and h58 exactly (`fallFlagEntries.test.ts`). **R145's "56 u: no loss" is best read as PC 1's h56-t1 shows it**: a
  one-vsync frame (f14) put that contact at 160.754 and the loss at 0 (R145's own pacing is unrecorded, and an error in its
  stated height is not ruled out): the 56 u row comes GREEN on the steady drop (`fallDrop.test.ts`, no src
  change), and round.parity's held 55 u row is retired for PC 1's measured 54 u (no loss, three of three). h60: the
  steady drop's first air frame rises +0.625 u, which takes 60 u past frame 21's reach (60.44) to frame 22 (172.51,
  0.1444); the port starts from rest (164.67, 0.02702) -- held (`it.fails`) and NAMED `FALL_PLACED_HOP_READING` (a
  constant, 0, since s10.10): not the standing pose step (the disc's `seal_stand` root 11.4844 over the fall clip's 10.5977 is 0.887), its
  source unread; settled by the fall push's pose step for a standing body at rest (`FUN_0059b870`, D:L456611-456612)
  read with the stand play's root at that phase, and a placement logged per vsync with the stack's phase. Whether a
  placed body in play (a let-go, a corpse; never a set-up write) meets the hop at all is part of that read.
- **Owed**: the blast knock (no blast source on the rig). The hang drop's rig leg (C4, asked of PC 1 2026-12-15) is IN: HANGDROP-PC1, s10.8; what it leaves open is the drop's entry (HANG-ENTRY) and its fall motion (HANG-DROP-FALL), not the flag (corrected 2026-12-16 on C113's stricter reader; *was* listed as owed here).

### 10.10 The second reader's five findings on C105, cured (`agent/fall-cure` from C113 a54292a876, 2026-12-16; reading, pending review)
The second reader of C105 (6a606ee91f; source inspection only) failed it on five findings. C113 cured none of them (its
[c] arm, `setAirborne`, takes (2) and (4) the same way). Each re-read at the lines here; each RED through the real tick
(the room's too where it charges the landing); synthetic geometry, the port's mover, no measurement.
- **(1) The push waits a frame past the launch's pop.** The frame's driver `FUN_00550ef0` calls `FUN_005af930` -- the
  airborne branch's floor test (D:L466809) and then its push of `Jump fall` with the flag (D:L466956-466970 ->
  D:L440726-440728) -- at D:L418169, before the action's end `FUN_00582540` (D:L418193) pops a one-shot whose clip ran
  out. On the pop's frame the launch is still on top at the push's test; the push and its flag come on the next frame,
  after that frame's own floor test. The port pushed and armed on the pop's tick (its comment said so: "here the same
  tick"). Built: `runClocks` marks a launch popped in the air (`launchPopped_`), `fall()` makes no push until that frame
  has ended (cleared at an air frame's end and at every flight's start). Tests: `fallFlagEntries.test.ts` and
  `roomFall.test.ts` (a running jump lifted so its contact falls on the frame after the pop: landed on that frame at its
  contact speed, never lifted). Moves: only a flight outlasting the launch whose contact falls on the frame right after
  the pop -- deadly either way (about 430 u/s) -- lands and is killed a frame (33 ms) earlier at 7.84 u/s less; no damage
  number moves. Drawn: the pop's tick shows the bare ground play (the mover has no action between the pop and the push:
  one tick when the pop ends a frame, as at 2.21 s from a take-off; `walk.test.ts` re-pinned: launch, ground:idle, fall);
  what the original poses on that frame is what tops its stack under the launch, unread ((3)). In the room a pop inside a dropped stretch ((5)) holds the push to the first movement tick after the next
  air frame's end (the drop runs no air frame). *Moved by s10.11 (1):* the push now comes on the tick that ENDS the
  next frame, after its floor test -- the bare ground play shows two ticks at 2.21 s (`walk.test.ts`: ground:idle at the
  pop's tick and the next), and in the room the push waits for the movement tick ending the second air frame after the drop.
- **(2) A probe miss on the push's own frame clears that push's flag.** The frame runs the driver pass (`FUN_0029f430`,
  priority 4.6: every body's slot +0x18, `FUN_00550ef0`, D:L145103-145105) before the actor pass (`FUN_0029f1a0`, priority
  6.0: slot +0x20 `FUN_005506a0`, then +0x24 `FUN_00550570`, D:L145064-145071; the order of registration D:L50925-50929),
  whose `FUN_005b0420` (D:L417771) reads the frame's probe and on a miss clears bit 1 (D:L467096-467097; r0004
  D4:L508317-508318). The port cleared only a flag already up, so a pending arm survived a miss on its own frame. Built:
  the miss takes a pending arm too, and the frame's end applies the miss after the arm's raise and pose add (the pose add
  is the driver's, `FUN_0057a330` D:L418454 -> `FUN_0059b870`, before the probe read). Tests: a placed body with 60 u/s
  carried whose first air frame's probe (three port ticks: x 3) falls in a 1 u seam, later frames' on the floor (x 2, 4,
  ...): walker 26 u, landing on K = 14 at 14 g dt; room 85 u, 196.03 u/s, f 0.379. Moves: a fall whose FIRST air frame's
  probe misses (a seam or hole under that frame's end column: a walk-off, a placed or flinch-popped body, the air push)
  lands on its contact frame, 7.84 u/s slower than it did: an 85 u drop 203.87 -> 196.03 u/s, each part's loss 0.497 ->
  0.379; from rest such a drop's smallest damaging height is 61 u and its lethal 122 u (the unflagged numbers). A fall
  with no first-frame miss is unchanged.
- **(3) The air push's pose step: named, not established.** Under the flag `FUN_0059b870` adds the last frame's posed
  root height less this frame's (D:L456611-456612; saved at D:L439111-439116), on the push's own frame too; the frame
  before the push is the launch's pop frame ((1)), and what tops the stack once the launch pops in the air is unread.
  Zero stays, NAMED `FALL_AIR_PUSH_POSE_STEP_PLACEHOLDER` (s5's row: the disc's bounds -0.0234 (*was* -0.028, s10.11) / +0.887 / -0.293 and the
  read or capture that settles it); `fallFlagEntries.test.ts` pins the push frame's step to the name. Moves nothing.
- **(4) The K + 1 landing steps the height and tests the floor first.** `FUN_0059b440` adds g dt, moves the altitude by
  it (D:L456496-456498) and only then, unflagged, tests it against the bare floor and hands the speed over on or under it
  (D:L456513-456516; r0004 `FUN_005a0f60` D4:L497520-497540). The port landed frame K + 1 from the vertical speed alone
  and put the feet back at K's height. Built: frame K + 1 is an unflagged frame -- g dt, the height step from where the
  feet are, then the ordinary floor test lands it (one path with C3's rising case; `landNow` and `landY_` gone; `land()`
  unchanged). Test: `fallLandingCorrection.test.ts`, through a real `WalkMode` and `NetClient`: a snapped server
  correction raises the page's feet 30 u after the K lift; K + 1 does not land and the body lands on its later contact.
  Moves: an unmoved K + 1 lands as before (same frame, same speed; the feet at that frame's column's floor + soil, K's on
  flat ground); a page correction between K and K + 1 no longer snaps the feet back down and lands them (the page's own
  landing frame, clip and sound; the room charges its own walker, which no correction moves: no damage number for this
  case); a K + 1 whose floor falls away under a carried move (a steep slope; a flagged body carried past a ledge's lip on
  K + 1) no longer lands at K's height at K + 1's speed: it falls on and lands on its later contact, lower and faster --
  in the ROOM too, so there the charged damage moves by that extra fall (corrected 2026-12-16 on the blind reader of
  970419aec1, F5; *was* stated as no damage number anywhere).
- **(5) The room's reachability (this note's claim).** s10.6's "[b] arms past the apex" and "ONLY flights longer than
  2.21 s" held for the page only: the room lays a dropped stretch of a seat's commands as clock ticks with the body held
  (`Walker.elapse` -> `runClocks`; `room.ts` `dropStretch`), so a stall just after a running jump's
  take-off can run the launch's 2.21 s out mid-rise; the next movement ticks push the flagged fall while the body rises
  and it lands a frame after contact, +7.84 u/s: on flat ground under the light speed, so no damage and no class change;
  a jump that comes down off a ledge or a drop lands 7.84 u/s faster there, which can cross the light speed or move the
  loss as any flagged landing does (corrected 2026-12-16, F5; *was* "no damage" without the flat ground's limit). Qualified
  in s10.6; held by `roomFall.test.ts` (5). The
  port's netcode, not the original's (no dropped commands there); the rule applied to the state the drop leaves is the
  original's. The page ran those ticks and lands the same jump in the launch, on contact; the snapshots correct the frame.
- **The thresholds after the cures** (the port's sweep, a placed body from rest over flat ground, 1-400 u, the 60 Hz
  tick): the smallest damaging drop 55 u (172.51 u/s, f 0.0270) and the lethal 114 u (243.08 u/s), as s10.8 -- unmoved;
  with a first-frame probe miss ((2)) 61 u and 122 u. The pinned rows (`fallDrop.test.ts`, `fallFlagEntries.test.ts`,
  `roomFall.test.ts`'s 85 u at 203.87, round.parity's 54 u and 91 u) are unmoved.
- **The reader's later item, done here**: s10's citation of research 391 s13.5 is pinned to `92deef25e6` (above).
- **C113's second reader's later item (the flinch in the hang drop's fall), cured here**: `flinchPop` flagged the pop of
  the jump-down in its push (`setAirborne`, [c]) and not in its fall. 0x24 stays on top through the drop (HANGDROP-PC1:
  f1-f35), so a hit popping it in either phase leaves nothing listed on top of a living body in the air, and the airborne
  branch pushes `Jump fall` with the flag (D:L466816-466828, D:L466956-466970 -> D:L440726-440728). Built: the fall's pop
  arms the flag too (`Walker.flagFall`: raised at the air frame's end, no pose step, nothing for a corpse or a flag up,
  queued or spent); `traversal.test.ts` holds both phases. Moves: a SEAL flinched during the drop's fall lands a frame
  after contact, +7.84 u/s (off the 30 u wall with the disc's clips 69.42 -> about 77.3): no damage, no class change. The
  unpopped jump-down stays unflagged (C4).

### 10.11 The stricter reader's three findings on the fall cure, cured (`agent/cx-fall` from `agent/mover-cures` 6ec47cb140, 2026-12-16; reading, pending review)
The stricter reader of `agent/fall-cure` 51e748f689 (source and disc-data inspection only) closed C105/1-4 and C113/1-2
and left three fix-before-landing. Each re-read at the lines here; (1) and (2) RED through the real tick
(`fallFlagEntries.test.ts`, `walk.test.ts`); synthetic geometry, the port's mover, no measurement.
- **(1) The air push is decided after its frame's floor test.** `FUN_005af930`'s airborne branch tests the floor
  (`FUN_0059b440`, D:L466809) before it decides to push `Jump fall` (the living body and the airborne bit,
  D:L466816-466817; the push, D:L466956-466969): a frame whose floor test lands the body pushes nothing. The port pushed
  at the top of the first tick after the last frame's end, before the frame clock and the floor test, so with a contact
  on the frame after the launch's pop the page's pose and the room's snapshot met one 60 Hz tick of `Jump fall` (the fall
  clip, `seal_runningjump_in_air`) before the landing. Built: `Walker.airPush`, run on the tick that ENDS an air frame,
  after its floor test, for a body still in the air; the launch's pop still holds it a frame (`launchPopped_`, (1) of
  s10.10); a probe miss on that frame still clears the flag the push raises ((2) of s10.10). Moves (page, room, bots and
  hostages alike: every body the `Walker` ticks in the air): the push and its clip come one tick later, on the frame's
  last tick; the flag rises on the same frame as before, so no landing frame, speed or damage moves; a contact on the
  frame after the pop shows the bare ground play (the state the pop's frame left) up to the landing, never the fall clip.
  The room's `jumpBlend` (FISHHOOK-TRAIL) and the step-up's refusal (R4P-243, `traversal.ts`) read the action, so they now
  read none on ONE MORE tick than before -- the first tick of the push's frame, on every flight outlasting the launch
  (corrected on the cure's reader of 60a7739c28; *was* "that tick") -- as they already did on the ticks after the pop.
  *Corrected on the cure's reader of 60a7739c28 (2026-12-16): "only the push's tick moves" was not so.* The walls of the
  push's frame run BEFORE its floor test, so moving the push after the test left them reading no action and the standing
  idle head (19.394 over the feet) where they had read the fall clip's (17.83): 1.56 u higher, for that frame, on the
  frame after a long flight's launch pops (a lintel or overhang whose underside sits 17.9 to 19.3 over the feet -- MP72's
  warehouse lintel at 18.23 -- would hold or slide the body there, page and room alike). The original pushes in its
  driver pass (`FUN_0029f430`, registered at D:L50925; slot +0x18, D:L145103-145105; the push in `FUN_00550ef0` at
  D:L418169), before the actor pass (`FUN_0029f1a0`, D:L50929; slots +0x20 then +0x24, D:L145064-145071) runs
  `FUN_005506a0`'s walls (`FUN_005483d0`, D:L417825) and then its floor probe (D:L417826). Built: on every tick of a frame
  whose push is owed (`airPushRefused` clear: no launch, fall or knock's fall on top, not the turret set, not the pop's
  frame) the walls' head line reads the fall at its first key (`airHeadPush_`, the fall row's key 0: 15.830 + 2); the push
  itself stays after the floor test. The fall's keys are 0.332 s apart, so its first key is what the old push's walls read
  on both ticks (t 0 and 1/60). As the push, the prediction serves a corpse too (the port's push, not the original's living
  branch, D:L466816: B3's LATER). A walk-off is not this path: it pushes the fall itself on its leaving tick, so its first
  air frame's walls read the fall as before. `fallFlagEntries.test.ts` (1b) samples the head the walls read on both. Not
  built: a lintel case (the head sample stands for it).
- **(2) A tick of two game frames or more runs one frame at a time.** The K + 1 frame's early stop ((4) of s10.10's
  reader) tested the floor at the column the tick STARTED on, before the tick's horizontal move: a body carried off a lip
  broke out on the old floor and met no floor at its resolved column, the clock having consumed both frames and gravity
  run once. Built: `Walker.fall` splits a tick that ends two frames or more into one air tick a frame, each moving the
  body and testing its floor at its own column (the original's one tick a frame); the last carries the part-frame, a
  backlog the frame clock drops is not run, a landing ends the tick; the early stop is gone. No live caller: the page and
  the room tick at 1/60, the hostage follower at one game frame -- their path is unchanged.
- **(3) The record.** s5's `FALL_FLAG_AIR_PUSH_READING` row and the constant's comment said only flights longer than the
  launch meet the push; s10.6 had qualified it for the room. All three now say the same: on the page only such flights;
  in the room also an ordinary running jump after dropped commands (s10.10 (5), `roomFall.test.ts` (5)).
- **The reader's precision items.** The hang drop's root cutoff compares the jump-down's play PHASE (`+0x1c`) with 0.2,
  not 0.2 s (`FUN_0059afd0` D:L456390-456394; r0004 `FUN_005a0af0` D4:L497414-497418): s5's
  `FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER` row and its comment say so; the clip's root extrema stand, at its own key times.
  The launch's root through the repository's reader is 10.5742 (`seal_runningjump_launch`, its one key), the fall clip's
  10.5977: -0.0234 (was -0.028 from the rounded `RUNNING_JUMP_ROOT` 10.57); `fallRootsDisc.test.ts` pins both. The two
  runtime steps stay the named zero placeholders.
