# 91 -- The round: damage, death, respawn, teams, score, names (web sprint 3, M1)

Written 2026-09-29 for web sprint 3 (spec `socomlegacy/docs/specs/2026-09-29-web-sprint-3-multiplayer-design.md`, ruling W3.R1: the server-authoritative respawn round, every value cited). Read-only research. Sources: the SOCOM II decompilation `analysis/socom2_game.elf.decomp.c` (cited `FUN_x Lnnn`, `Lnnn` = its line; strings by address, e.g. `0x65c480`), reCOM (`recom/`) where the decompilation is silent, the disc's `READERC.ZAR` tables (`character.rdr`, `damanim.rdr`, `dynamics.rdr`, `cheats.rdr`, `HudCLOC`/`UIMnLOC`, `global_valves.rdr`), `RUN/ZWEAPON.ZAR/zweapon.rdr`, each map's `READERM.ZAR/chartype.rdr`, `missionlist.rdr`, and the console frames `parity/s4_pcsx2/`. This merges two notes (91a: damage, health, death, respawn; 91b: teams, score, kill lines, scoreboard, names, kits). Handoff paths are given relative to the handoff root. `DAT_` values that live in `.data` could not be read (no ELF available to either note); each is a placeholder in §16. Units: 1 unit = 0.1 m (`DAT_003dfe10` = 10, research 85 §1). Not repeated here: research 87 §8 (round-start banner timing), §12 (scoreboard geometry), §14 (message window).

**Overridden in part (research 206 §1):** friendly fire is "game-info bit 0" -- true of the lobby's RulesSet only; in-game it is bit 0x20 of byte 0x19 (V3; research 179, 192).

Vocabulary. **Part** = the 6-slot hit location, 0 HEAD, 1 RARM, 2 LARM, 3 BODY, 4 RLEG, 5 LLEG (the order `FUN_005a4840` L460950 loads `HEAD/RARM/LARM/BODY/RLEG/LLEG_DEATH_ANIMATIONS` into). **Local/remote**: controller vtable `+0x34` true = the actor is driven from another console. `DAT_0045a0c1` != 0 = online; `DAT_0045a0c0` = host. **Game** = `DAT_00437ce8` (the MP game object, `FUN_002a76d0` L149485). **Player** = a character (`+0x14` name, `+200` team flags, `+0xe1` bit 4 alive, `+0xfc8` player slot 0..23). Actor part fields: `+0xffc..+0x1010` health[6], `+0x1014..+0x1028` max[6], `+0x102c..+0x1040` armour[6], `+0x1044` overall health 0..1, `+0xfb0` death cause, `+0xfb4` death time. **Round stats** = the block at character `+0x58c`; **match stats** = `+0x544` (the round block is added into it at round end, `FUN_00223970` L76010-76062). Team ids 0 = SEALs, 8 = Terrorists (`aiteam_00`/`aiteam_08`, `mp_score00`/`mp_score08`). `FUN_002c31d0(p)` = is a SEAL, `FUN_002c30b0(p)` = is a Terrorist, `FUN_002c2fd0(p)` = is a spectator.

## 0. The answers in one table

| rule | value | citation |
|---|---|---|
| health per part (MP) | head 8, body 50, each arm 30, each leg 30 (all MP kits inherit `mp_seal`/`mp_terror`) | `character.rdr`; `FUN_0053ddb0` L406804 |
| armour per part (MP) | head 0, body 25, each limb 25 | `character.rdr`; `FUN_0053ddb0` L406826-406833 |
| bullet damage | (ammo `ImpactDamage` + weapon `Damage_Modifier`) x 14, after falloff | `FUN_003c7600` L318738-318740, L318767; `FUN_003c5950`; loaders `FUN_003d45a0` L322675, `FUN_003d2060` L322476 |
| falloff | full to `Effective_Range` x10, linear to 0 at `Maximum_Range` x10; beyond it the round is ignored | L318752-318760 (`FUN_003d27e0`, `FUN_003d27f0`); `FUN_003c8920` L319410 |
| armour step | `eff = max(0, dmg - A x (10-P)/10)`; `A = max(0, A - (dmg-eff)/4)`; `H = max(0, H - eff)` | `FUN_003c7400` L318568-318590 |
| hit location | the skeleton node the round's collision hit (§1.3); hands, feet, scapulas: no damage; ~~one hit per actor per round~~ (amended 2026-11-10, research 398, research 217 §3.6b: one record a bone box the round enters, each limb record damaged, the first head or trunk hit remembering the round and sparing the rest of that body) | `FUN_005abbc0` L464672-464803; `FUN_005ab850` L464597; `FUN_003c8920` L319390-319405 (the effects' guard only) |
| headshot | head node hit: part 0, death cause 3 | L464739-464743 |
| limb rules | limbs never kill; a hit on a zeroed limb goes to BODY as `dmg x DAT_006508a8` (placeholder); a body hit caps each limb at `limb max x body/bodyMax` | `FUN_005a5830` L461469-461547 |
| explosion damage | `(Explosion_Damage + Dmg_Mod) x falloff x 14` per fragment, random part; M67 140 to 75 units, 0 at 150 | `FUN_005a0e70` L459235-459256; `FUN_005a18b0` L459394-459460; zweapon.rdr |
| fall damage | every part `-= max x f`, `f = clamp((v-170.7)/(237.5-170.7))`; 62-unit fall starts it, 120 kills | `FUN_005ac1f0` L464864-464960; `FUN_0059ba80` L456671-456682; dynamics.rdr |
| death condition | head <= 0 or body <= 0 (or not alive) | `FUN_005a54d0` L461376-461380 |
| respawn availability | SUPPRESSION (game type 5) and host option `mp_allow_respawn`; no respawn game type | `FUN_002a7560` L149405-149431, caller L55619-55620 |
| respawn delay | selected r0004: both help and accepted Action require elapsed strictly greater than 5.0 s and model alpha zero; the nominal full-alpha fade is 10 s; the fade runs from the alpha at death, so a body killed inside its 0.25 s spawn fade-in waits max(> 5 s, 10 x alpha) (LATER 1843, section 4.1) | research 352 sections 2-4, native `FUN_001f97b0` / `FUN_00597d90`; the earlier r0001 locations are retained in section 4.1 |
| respawn fade-in | alpha 0 -> 1 at 4/s (0.25 s); no banner or countdown | `FUN_00599b60` L455695 |
| respawn point choice | key 1/3 record in the slot's block whose nearest enemy is farthest (max-min squared distance) | `FUN_002b7ee0` L158655-158718; `FUN_002b8100` L158720 |
| round-start slots | key 0/2 record: non-respawn game = record `+0xfc8`; respawn game = random in the slot's block (`count/24` records) | `FUN_00598b90(a,0)` L75931; L158760-158787 |
| loadout on respawn | fresh full kit: the type's `default_weapons`, ammo `Ammo_Capacity` x `NumMags`; kit re-choosable while dead; stats kept | `FUN_00599f00` L455760-455800; `FUN_00599b60` L455604-455700; `FUN_00598b90` L455100-455230 |
| spawn protection | none | cheats.rdr; strings |
| friendly fire | host flag game-info bit 0 `mp_friendly_fire` -> `DAT_0044cdb8`; enforcement not found; create-game default "Friendly Fire is disabled." | L150754-150761, L163354-163369; frame `A_49_creategame` |
| team assignment | joiner: Terrorists if Terrorists < SEALs, or SEALs = 8, or both empty; else SEALs (ties to SEALs); host: SEALs | `FUN_002bc620` L161359-161395; `FUN_002c5450` L166238-166262; frame `A_55` |
| team size | 8 a team (slots 0-7); 16 players + 8 spectators (24 lobby records) | `FUN_002c4500` L165660; `FUN_002c4290` L165534, L165551; `FUN_002bc620` L161329-161334 |
| score, kills and penalties | enemy kill +2 (kills +1); suicide or fall -2 (suicides +1); team kill -2 (team kills +1); victim: deaths +1, 0 score; hostage/escortee kill -2 (in ESCORT a Terrorist +3) | `FUN_00545290` L411473-411512; `FUN_00545c90` L411872; `FUN_00545c10` L411850; `FUN_00545d10` L411894; `FUN_00545390` L411516-411547 |
| score, round bonuses | round win +5 to each player on the winning side; alive at round end +1 | `FUN_00545b10` L411806; `FUN_00223970` L76146-76160; `FUN_00545b90` L411828; L76162-76165 |
| defaults, players | 16 | frame `A_49_creategame`; `FUN_002bc620` L161328-161332 |
| defaults, rounds | 11 on the create-game screen (9 if the valve is 0 at load) | `A_49`; `FUN_001f5e70` L55628-55631 |
| defaults, round time | 6 minutes (choices 4-10; 300 s if 0 at load); seconds = menu x 60, clock ms x 1000 | `A_49`; UIMnLOC 273-279; L55621-55626; `FUN_002f83b0` L197274; `FUN_002a6c50` L149156 |
| defaults, FF / respawn | FF "disabled"; Respawn "disabled"; spectators YES, no password | `A_49`; UIMnLOC 249-250 |
| match win | first team to `mp_half_rounds` = (`mp_max_rounds` + 1) >> 1 (6 of 11); tiebreaker round past the last; no score or kill limit | `FUN_002a6c50` L149073-149082; `FUN_001fb420` L57633-57648 |
| kill lines | "%s fragged %s with %s" (enemy and team kills), "%s commits suicide with %s", "%s falls to their death"; weapon = ZWEAPON `DisplayName` | `FUN_00547860` L412879-412891; `FUN_003d19a0` L324284 |
| scoreboard sort | score (`+0x580` + `+0x5c8`) descending, ties keep join order; <= 8 rows a team | `FUN_00229d00` L78910-78941; `FUN_0022de60` L80575-80620 |
| scoreboard dimming | dead rows both colours x 0.6 (`0x3f19999a`) | `FUN_0022a290` L79022-79024 |
| name length | 30 characters kept in game; clan tag 15; lobby field 32 bytes | `FUN_005442c0` L410582-410590; L166266-166293 |
| name charset | printable ASCII plus an accented page on the on-screen keyboard | frame `A_37_namekbd` |
| name default | `"Player%d"` (network index), create path `"Player"` | L166268-166271; L410582-410585; L159304-159309 |
| name duplicates | resolved by the server ("already logged in" UIMnLOC 543, "questionable content" 544, game names "already in use" 294) | UIMnLOC |
| spectator modes | ~~0 follow a player, 1 free~~ 0 free, 1 follow a player (2026-10-08, research 244 §3), 2 the map's scenic views; jump to visible player | `FUN_00295260` L139448; `FUN_002964f0` D:L140442, `FUN_00297410` D:L140957-140960 |

> Superseded by research 244 §3 (2026-10-08): the spectator camera's state byte is the camera's +0xf4 (`FUN_0029b0c0` D:L142660) and reads **0 free** (`FUN_002964f0` D:L140442), **1 follow** (`FUN_00297410` D:L140957-140960), **2 scenic**; `FUN_002956e0` sets 0 for the local object and 1 for another actor (D:L139698-139704); X goes scenic -> free -> scenic and follow -> free -> follow, free the hub (`FUN_00295260` D:L139480-139530). The labels "0 follow, 1 free" here are kept as the record; the code is `packages/viewer/src/spectatorView.ts` (PT-19b). A reading (the decompilation, not measured running).

## 1. Damage and hit zones

### 1.1 Bullet damage (`FUN_003c7600` "GetDamage" L318650-318830, `FUN_003c7400` L318568)

| value | meaning | citation |
|---|---|---|
| `ammo+0xc` + `weapon+0x64` | base = `ImpactDamage` + `Damage_Modifier` (additive; absent = 0) | `FUN_003c7600` L318738-318740 (`FUN_003d4530`, `FUN_003d2050`) |
| `weapon+0x40` / `+0x3c` | `Effective_Range` / `Maximum_Range` x10: full to E, `x (1 - (d-E)/(M-E))` to M | L318752-318760 |
| beyond `Maximum_Range` | the round is ignored (projectile `+0x94`) | research 85 §1; `FUN_003c8920` L319410 |
| x 14 | every damage multiplied by 14 (`FUN_003c5950`) after falloff | L318767; inverse `FUN_003c5930` (/14) |
| `ammo+0x14` `Piercing` | armour bypass, 0..10 | `FUN_003c7400` L318568-318590 |
| `ammo+0x10` `Stun` | loaded, reader not traced | loader L322680-322684 |
| penetration | passing a material sets the round's remaining range to `(R + R x P x 0.1) x material+0x24` if smaller; damage not scaled | `FUN_003c8920` L319506-319516 |
| shotgun class (IDs 81-90) | pellets `FUN_005a1620` L459317: 8 if within `DAT_006508b8` (SP) / `DAT_006508c0` (MP) sq-distance, else 4 within `DAT_006508c8` (MP), plus 1/2/4/5/6/7 at 5/10/35/35/10/5 %, thinned by range; each pellet full `ImpactDamage x14` to a random part | `FUN_005abbc0` L464704-464737 (MP: the blast to BODY, L464735); `FUN_005a1b80` L459540-459570 |

Weapon class codes (`FUN_003d1a60` L324329): ID 4-30 pistol, 31-50 SMG, 51-80 rifle, 81-90 shotgun (`'Q'`), 91-100 MG, 101-120 sniper, 121-140 grenade (`'y'`), 151-170 placed explosives, 171-184 launcher rounds, 201-204 armour.

### 1.2 Per-weapon numbers (zweapon.rdr; x14 within `Effective_Range`; vs the MP character)

Shots columns assume full damage, each shot on the same part; "limb" = shots to zero one limb (not a kill).

| weapon (ID) | ammo | Impact | Dmg_Mod | Pierce | dmg/shot | head (8/0) | body (50/25) | limb (30/25) | E / M units |
|---|---|---|---|---|---|---|---|---|---|
| M4A1 (54) | 5.56x45 | 2.3 | +0.3 | 3 | 36.4 | 1 | 3 | 2 | 6000 / 10000 |
| M4A1 SD (62) | 5.56x45 | 2.3 | +0.15 | 3 | 34.3 | 1 | 3 | 2 | 5500 / 8000 |
| Mark 23 (15) | 45 ACP | 3 | 0 | 4 | 42.0 | 1 | 2 | 2 | 500 / 1250 |
| 226 / P228 / M9 / Model 18 | 9x19P | 1.5 | 0 | 2.1 | 21.0 | 1 | 6 | 5 | 450 / 950 |
| F57 (4) | 5.7x28 | 1.4 | 0 | 3.5 | 19.6 | 1 | 6 | 5 | 500 / 1250 |
| DE .50 (7) | 50 AE | 6.4 | 0 | 5 | 89.6 | 1 | 1 | 1 | 600 / 1750 |
| SR-1 Gyurza (13) | 9x21 | 2.2 | 0 | 8.5 | 30.8 | 1 | 2 | 2 | 500 / 1500 |
| HK5 (31) | 9x19P | 1.5 | 0 | 2.1 | 21.0 | 1 | 6 | 5 | 1500 / 3000 |
| MP5K (38) | 9x19P | 1.5 | 0 | 2.1 | 21.0 | 1 | 6 | 5 | 250 / 1000 |
| F90 (34) | 5.7x28 | 1.4 | 0 | 3.5 | 19.6 | 1 | 6 | 5 | 1500 / 3000 |
| Steyr Aug (68) | 5.56x45 | 2.3 | 0 | 3 | 32.2 | 1 | 3 | 2 | 1500 / 3000 |
| 552 (57) | 5.56x45 | 2.3 | 0 | 3 | 32.2 | 1 | 3 | 2 | 6000 / 10000 |
| 552SD (67) | 5.56x45 | 2.3 | -0.2 | 3 | 29.4 | 1 | 4 | 3 | 6000 / 10000 |
| AK-47 (58) | 7.62x39 | 2.3 | 0 | 6 | 32.2 | 1 | 3 | 2 | 6000 / 10000 |
| AK-105 (65) | 5.45x39 | 2.7 | 0 | 4 | 37.8 | 1 | 3 | 2 | 6000 / 10000 |
| SA-80 A2 (64) | 5.56x45 | 2.3 | 0 | 3 | 32.2 | 1 | 3 | 2 | 5000 / 12000 |
| Groza (66) | 7.62x39 | 2.3 | -0.3 | 6 | 28.0 | 1 | 3 | 2 | 6000 / 10000 |
| M63A (92) | 5.56x45 | 2.3 | -0.4 | 3 | 26.6 | 1 | 4 | 3 | 4000 / 8000 |
| SR-25 (106) | 7.62x51 | 2.3 | +0.4 | 8 | 37.8 | 1 | 2 | 1 | 12000 / 17000 |
| M82A1A (101) | .50 Cal | 9 | 0 | 7 | 126.0 | 1 | 1 | 1 | 18000 / 24000 |
| 870 (84) / Spas 12 (81) | 12 Gauge | 2.5 | 0 | 6 | 35.0 / pellet | 1 | 2 | 2 | 410/840, 400/850 |

The kits are in §14; no kit sets `ammo_count`/`mag_count`, so the weapon record's `Ammo_Capacity` x `NumMags` apply (§4.3).

### 1.3 Hit location (`FUN_005abbc0` L464672-464803, nodes bound in `FUN_00553ea0` L419606-419652)

| collision node (actor offset, bone) | part | citation |
|---|---|---|
| `+0x308`, `+0x30c` (bone names at 0x65c500, 0x65c508: short strings, [inferred] `head`, `neck`) | 0 HEAD (cause becomes 3 "headshot") | L464739-464743 |
| `+0x320` rbicep, `+0x324` rforearm | 1 RARM | L464749-464752 |
| `+0x328` lbicep, `+0x32c` lforearm | 2 LARM | L464744-464748 |
| `+0x310` spinehi, `+0x2fc` spinelo, `+0x304` (0x65c4f8, [inferred] `hips`) | 3 BODY | L464753-464757 |
| `+0x318` rthigh, `+0x31c` rcalf | 4 RLEG | L464763-464766 |
| `+0x314` lthigh, `+0x340` lcalf | 5 LLEG | L464759-464762 |
| hands, feet, scapulas, shoulder weights | none (no damage) | no branch |

The round's hit polygon must carry the flesh material (`DAT_003e14f8`); its owner is walked up to the actor, and `projectile+0x78` remembers it so a round hits an actor once (`FUN_003c8920` L319390-319405).

**Amended 2026-11-10 (BONE-BOXES; research 398, a reading re-read by a fresh reviewer; research 217 §3.6b, reading,
pending review).** `+0x78` gates only the impact's effects -- the same-body flag skips `FUN_003d0ba0`, the noise and the
scene programs -- never the handler or the range cut (research 398 s2, s12.1). The hit volumes are the bones' boxes,
one a bone (`FUN_0058b960` D:L447559-447593), a record for each box the round's line enters from outside; every record
cuts the range and reaches the victim's handler; the damage guard is the victim's memory of the round (`+0x1048`,
`FUN_005ab850` D:L464597), armed by a head or trunk hit only (`FUN_005abbc0` D:L464741-464757). So a limb then the
trunk is two hits, the trunk then a limb one, two bones of one limb two, the head then anything one. "A round hits an
actor once" above is that guard misread; the port builds research 398's rule (`match/src/bodyWalk.ts`).

**Each side its own body (2026-09-30, the owner's play test of e373be70).** The game hits the actor's own skeleton
nodes, so a Terrorist is hit on the Terrorist model's bones. The room had built one set of capsules from the SEAL's
skeleton for every player, and the page put the SEAL's body on its own player whatever its side. Now the server reads
both sides' index-0 characters (`simSkeletonFromBytes` with `navyseals` / `terrorists`, `chartype.rdr` through
`character.rdr`; MP2: `seal_A_scuba` and `al_gman01`, §14) and `Room` picks a player's capsules by `p.team` -- a side
whose skeleton did not read takes the SEAL's; the in-page loopback builds the same two from the page's bodies
(`teamBody.ts` `hitBodiesOfPage`); and the page's own body follows its side (`teamBody.ts` `bodyForTeam` /
`OwnBody`, rebuilt on the room's `welcome` / `promoted` and at each spawn). Web sprint 5 S2 takes the same by
character type: each side's four ARMORY types' skeletons (`simSkeletonsFromBytes`), a player hit on its body's type's
(`Room.volumesOf`); the types' parts' boxes differ, so their capsules do (research 95 §6). Without a choice a player is
SEAL 1 / TERRORIST 1 (research 95 R95.5, which answers `DEFAULT_CHARTYPE_PLACEHOLDER`).

**The nodes as posed: the lean (LEAN-HIT, 2026-11-08; reading, pending review).** The nodes `FUN_005abbc0` meets are
the actor's live skeleton's, so a SEAL holding a peek is hit on the lean clip `FUN_0057d810` (D:L440437-440510) holds
on its last key, not on his stance's idle. The room's and the page's capsules now pose the held peek's lean set
(`bodyVolumes`' `peek`, the room's rewind history carrying it); the clip's rise is judged at the held key
(`LEAN_HIT_POSE_READING`). Research 217 §3.6.

### 1.4 Part damage bookkeeping (`FUN_005a5830` L461469-461547)

| rule | citation |
|---|---|
| head/arm/leg with health > 0: armour step on that part | L461478-461486 |
| arm/leg already at 0: the hit goes to BODY as `dmg x DAT_006508a8` with piercing `DAT_006508b0` (placeholders); head at 0: nothing | L461487-461490 |
| BODY hit: armour step on body, then each limb's health capped at `limb max x body/bodyMax` (head not capped) | L461492-461526 |
| all parts clamp at 0 | L461528-461545 |

**2026-11-11: the BODY-hit limb cap is PROVEN** (shadow's capture of the original, PCSX2 r0004, PINE; the gate-runner
`shadow/out/2026-11-11/belly-shot/SPREAD-EVIDENCE.txt`). The rule of the third row -- after a BODY hit each limb's
health is capped at `limb max x body/bodyMax`, the head uncapped (`FUN_005a5830` L461492-461526; the port's viewer
`net/damage.ts` `applyHit`, its BODY branch) -- measured: A, a terrorist with its default rifle (SIG 552-style, a single
projectile, one press a round), fires at B, a standing SEAL with its default rifle in hand, 54.1-59.0 u away. Clean:
16 rounds on fresh lives with NO health write (files `seal-front-yawcol2-*`, `seal-front-belly-col-*`,
`seal-front-belly-p-3`/`-2.7`/`-3.3-*`, `seal-front-vscale-*`, about 10:50-11:00Z). The cleanest chain, one fresh life,
no writes (`seal-front-belly-col-*`), as head/rarm/larm/body/rleg/lleg: 8/30/30/50/30/30 -> r0 8/21.3/15.5/35.5/21.3/21.3
-> r1 8/5.0/0.0/8.3/5.0/5.0 -> r2 8/0/0/0/0/0. After each BODY hit the uninjured limbs sit at the body's fraction of
their maximum (35.5/50 = 21.3/30; 8.3/50 = 5.0/30): the cap. The other clean lives' pairs agree (body/limb 17.6/10.5,
the pitch -3.0 and -2.7 lives). Not counted as clean: 108 rounds whose health was RESTORED by a PINE write before the
round (`seal-front-fine-fp-*`, the left side, and `seal-FRONT-fine-fp-*`, the third-person front). Levels kept apart:
the cap is proven; the rest of this section stays a reading -- `larm` took its own damage in the same rounds (it was on
the line), consistent with research 398's limb-then-trunk but not measured here as a rule; the head never changed, as
the table's "head not capped" reads; the damage amounts themselves are not scored here.

## 2. Health and armour

| value | meaning | citation |
|---|---|---|
| head 8 / body 50 / larm 30 / rarm 30 / lleg 30 / rleg 30 | MP part health (`mp_seal`, `mp_terror`; all MP kits inherit) | `character.rdr`; `FUN_0053ddb0` L406804 |
| armour head 0 / body 25 / limbs 25 | MP part armour | `character.rdr`; `FUN_0053ddb0` L406826-406833 |
| (SP for contrast) `basic_seal` 25/140/20/20/25/25, armour 0/35/10 | single-player SEAL | `character.rdr` |
| item 201 `Kevlar Armor` body armour >= 30; item 202 `Kevlar Armor with inserts` >= 60 | kit armour; no MP kit carries either | `FUN_005a0cd0` L459014; `FUN_005a0da0` L459041; `FUN_005c7840` L480330-480381 |
| `+0x1044 = (3 head + rarm + larm + body + rleg + lleg) / (3 headMax + ...)` | overall health 0..1 (the HUD bar) | `FUN_005a56d0` L461416-461437; `FUN_00241cc0` L89955 |
| reset on (re)spawn: parts = character values, health 1.0 | | `FUN_00553ea0` L419759-419762 |
| wounded groans every 0-3 s when health < 1 | single player only (`DAT_0045a0c1 == 0`) | `FUN_005a33b0` L460231 |
| flinch clip on any non-lethal loss (by part x stance, random; MP skips three long clips) | `*_FLINCH_ANIMATIONS`, damanim.rdr | `FUN_005a0270` L458712; `FUN_005a54d0` L461395-461410 |
| limp / leg slow-down | none: no reader of leg health affects movement; no limp clip or string in S2 (reCOM `zseal.h:722` `m_limp` is SOCOM 1) | searched `0x100c`/`0x1010`, `limp` |
| healing, bleed-out | none found; only mission scripts set health | `FUN_005d4770` L488010 |
| `strength` 4, `recovery_factor` 2 | loaded into the character type (`+0x2f4`, `+0x2f8`), readers not traced | `FUN_0053ce00` L406404-406405 |

## 3. Death

| value | meaning | citation |
|---|---|---|
| head <= 0 or body <= 0 (or not alive) | death | `FUN_005a54d0` L461376-461380 |
| death -> health 0, cause at `+0xfb0`, vtable `+0x58` | `+0xfb4` = clock at death, alive bit cleared | `FUN_005477a0` L412821; `FUN_00547af0` L413049 |
| cause codes | 5 bullet (3 when part 0), 4 explosion, 7 fall, 6 ghost/cleanup, 2/0 scripts | `FUN_005a54d0`, `FUN_005a0e70` L459285, `FUN_005ac1f0` L464954 |
| death clip | `{HEAD,BODY}_DEATH_ANIMATIONS[STAND/CROUCH/PRONE]`, random in the list; limb parts have no list -> BODY STAND's first clip, `Die`, in every stance (corrected 2026-11-12, LIMB-DEATH: the tail `*DAT_0044cee4`, D:L458957-458959; was "the BODY list's first clip for the stance"; research 421 s11); pistol variants when holding a pistol | `FUN_005a0700` L458831, `FUN_005a0950` L458898; damanim.rdr |
| head lists | stand: Death stand head01-04; crouch: Death crouch head01, chest01; prone: Death prone chest01 | damanim.rdr |
| body lists | stand: Die, Death02, Death stand chest03, rarm01, larm01, larm02, Crawl death01/02; crouch: back01, chest01, chest02; prone: prone chest01 (corrected 2026-11-13, CROUCH-BODY-LIST: the crouched list is the disc's three, in that order, as this row says -- the port's `deaths.ts` had transcribed only back01 and chest02 until then; every list now pinned against the file, viewer `test/deathListsDisc.test.ts`; the original's crouch-running BODY kills drew 141 `death_crouch_chest01`, LATER 980) | damanim.rdr |
| no clip for causes 4 and 7 | fall and blast play their own landing/knock clips | `FUN_005a54d0` L461384 |
| death sound | cause 1/2/3 -> sound 0x3d, else 0x3c, cause 6 none | `FUN_005979a0` L454470-454478 |
| ragdoll | none (no string, no physics body) | strings |
| camera, round games (respawn off) | spectate: `FUN_005ef2f0(0x18)` message 0x22, "cycle through living teammates"; the dead spectate for the rest of the round | `FUN_005979a0` L454484-454489; `FUN_001f97b0` L57059 |
| camera, respawn game | no switch found; body fades 1 -> 0 at 0.1/s (10 s) | `FUN_005979a0` L454491; applier `FUN_00551ec0` L418494 |
| silenced-weapon kill flag | IDs 16, 33, 62, 67, 105 -> stealth kill stat | `FUN_003c5ac0`; `FUN_005a5a80` L461597 |
| death counted | deaths +1 whatever the cause, also with no killer found | `FUN_00545d10` L411894; L458147, L464655 |
| the death drops the move | the death state (8) replaces the ladder (5), the hang (4) and the peek (3): entering it calls the hang/ladder release `FUN_005a5da0`; the blast's death calls it before state 8. The room (`room.ts` `kill`) resets the moves, lets go the lean and action buttons, and a body released from a ladder or a ledge falls (M-4 of review 2) | `FUN_005af590` L466696-466699; `FUN_0057e770` L440992-440993; research 86 s8 |

## 4. Respawn (SUPPRESSION + RESPAWN only)

### 4.1 When

**2026-10-21 follow-up, selected r0004:** [research 352](352-r0004-respawn-code-check.md) independently re-reads
the loaded original instructions: both the help and accepted Action require elapsed strictly greater than five
seconds and model alpha zero; Action is a fresh press. The death fade starts without an Action press. These are
reviewed readings, with the priority/frame-delta qualifications and remaining partial-alpha substitution recorded
there and in [351](351-respawn-help-presentation.md). The older r0001 line references below retain their provenance.

**LATER 1843 (atlas LEADS L204; reading, pending review):** the death fade runs at 0.1/s from the alpha the body had
(r0004 `FUN_0059d4a0` D4:L495437-495447, `FUN_00557940` D4:L457424-457445), and a spawn fades alpha in from 0 at 4.0/s
(r0004 `FUN_0059f660` D4:L496718-496723; the r0001 row below). With the gate (`FUN_00597d90` D4:L492559-492588, strict
5.0 at D4:L492563, alpha test D4:L492587-492588) a body killed whole waits 10 s, and one killed `t` < 0.25 s after its
spawn waits max(> 5 s, 10 x 4t). The room applies it (`match/src/room.ts` `respawnReady`, `spawnAlpha`, `deathFadeS`;
`match/test/respawnPressGate.test.ts`), and the page's ready and own corpse follow it on the room's ticks as heard
(`viewer/src/net/client.ts` `deathAlpha`, `netPage.ts` `roomTakesPress`, `net/deaths.ts` `corpseShownS`;
`viewer/test/respawnPrompt.test.ts`; the Xbox Lite page's `xboxPrototype/walkingMatch.ts` and `walkingRuntime.ts`:
`viewer/test/xboxWalkingMatch.test.ts`, `viewer/test/xboxRespawnFade.test.ts`): the spawn and the kill carry no tick.
The room sends each inside its tick, before that tick's snapshot, so the page dates the spawn by the last snapshot
heard before it and the kill by the first heard after it, however many were lost between (the respawn gate's review,
2026-12-16, finding 1; until that snapshot comes, the last one before the kill and one snapshot interval more), and
the death at that snapshot's tick less one, since a press the page sends on a snapshot runs at the room's next tick at
the earliest: its alpha is never under the room's and its count never past the room's at the press. A `resume` the
room sends in a returning seat's spawn call to lay its kept kit (`room.ts` `spawn`, NET-RES.R11 (b): its `seq` the
spawn's `after`, no snapshot between) keeps that spawn's dating; any other resume counts the body whole (finding 2).
With no snapshot heard yet the page dates a spawn by the welcome's `tick`, the room's tick at the hello: the room's
hello spawns the seat at that same tick (`start`: a fresh joiner's first spawn, a returning seat's kit return) before
any snapshot, and every later spawn on that socket is at or after it (the cure's review, 2026-12-16). These hold on an
ordered stream, the real socket; the latency instrument (`?lag=` with jitter) times each inbound message alone, so a
snapshot sent before a kill can arrive after it and date the death early by a tick or a few. The spawn-kill timing is
inferred from these reads, not measured; owed: a PCSX2 capture of r0004 killing a player within 0.25 s of a respawn,
reading the model alpha (+0x9c) and the frame the press is first taken.

- **When a spawn fades in** (re-read at r0004 for the review of #1125, 2026-12-16; reading, pending review). The fade-in
  is not asked at every rebuild. The rebuild `FUN_0059f660` (the atlas's `CZSealBody::ReCreate`) zeroes the alpha and
  asks the fade only in the branch taken when the body's controller (+0xc0) answers its +0x2c query (D4:L496708-496712)
  -- the branch that makes this body the local player (D4:L496713; `FUN_002b4f90` returns that pointer,
  D4:L164797-164801) and gives it the camera (D4:L496729-496730) -- and there only online (the online byte 0x0045d481,
  D4:L496714; offline the branch neither zeroes the alpha nor asks a fade, D4:L496715). Then `FUN_002c4c40`
  (D4:L496720-496721; the atlas's proposed `IsActorSpectator`, r0001's `FUN_002c2fd0`) decides. D4:L496713 has just
  made this body the local player, so it takes its local branch (D4:L173382-173384): `FUN_00313f10`
  (D4:L216929-216942; the atlas's unchanged twin of r0001 `FUN_002f6d00`, `CZOnlineLobby::JoinAsSpectator`), true when
  this console joined as a spectator (the spectate-request valve, named at 0x004212f0, or the byte 0x0044ddf8, the
  atlas's `IsSpectator`). Its other branch, the seat record's team-word bit 0x10000 (D4:L173387-173398; a spectator's
  team word, research 205 §1.3), serves another seat and is not reached from here. True: `FUN_00548800`
  (D4:L496726; the atlas's proposed `EnterGhostState`, the body hidden in the death state) and no fade; false: the
  fade-in (D4:L496722-496723). So a playing seat's own body fades in at each online rebuild, and a spectator console's
  never does.
- **The round start** (the same re-read; reading, pending review). Online, the next round starts at the MP exit state's
  tick `FUN_00223680` (research 115 §8.2; the atlas's `CMPExitState::Tick`) on game state 3 or 5 (D4:L82036-82042). It
  rebuilds every type-2 body whose +0xfd1 is clear through `FUN_0059e690` with its kind 0 (D4:L82047-82053). A respawn
  after the press goes through the same `FUN_0059e690` with kind 1, from `FUN_0054beb0` online (D4:L452890-452895).
  `FUN_0059e690`'s whole body is under the online byte (D4:L496089); it calls the rebuild once (D4:L496177), before it
  reads its kind (D4:L496248, D4:L496283). `FUN_0059efa0`'s two calls of the rebuild (D4:L496388, D4:L496404) are
  offline only: its one caller is `FUN_0054beb0`'s offline branch (D4:L452877-452882). So the start of round 2 or a
  later round and a respawn take the same call and the same fade-in.
- **Open.** (a) What the controller's +0x2c query answers is not read: that it marks the local player's own controller
  is inferred from what its branch does. A read of the controller classes' +0x2c slots, or the capture in (b), settles
  it. (b) Round 1's bodies come from the level's init with no rebuild (the room's `startRound` reading: `FUN_002a7d40`
  D:L50946, LATER 274). Whether a body made there starts at alpha 0 and fades in is not read. A source read of the
  level init's writes of the node's alpha (+0x9c), or a capture on the two-console rig of a body's alpha (+0x9c) over
  the first second after round 1's start, after a later round's start and after a respawn, settles it.
- **The port assumes the fade-in at every spawn** (`SPAWN_FADE_IN_SPAWNS_PLACEHOLDER`, section 16; `match/src/room.ts`
  `spawn`, its `spawnedAt` and `deathAlpha`; the page's `viewer/src/net/client.ts` `spawned`). That covers every round's
  start, round 1 included, every respawn, the rule spawner's placements, a seat that comes back, and the waiting room's
  rebuild in place (`rebuildWaiting`, and the return to the waiting room). This reading does not cover the waiting
  room's rebuild. By this reading the assumption stands for a respawn and for the start of round 2 or later. For round 1
  and for the waiting room's rebuild it is assumed, not read. Only a kill inside the first 0.25 s after such a spawn
  could tell them apart.
- **The page's lag** (the review of #1125). The page is never early, but it is late. The room counts its tick before it
  runs the commands, and it sends a snapshot every second tick (`room.ts` `stepRoom`), so a spawn or a kill at tick T is
  sent before T's snapshot: the last snapshot the page has heard is 1 or 2 ticks old at the spawn, and the first it
  hears after the kill is 0 or 1 tick after it, so the page over-estimates the time from the spawn to the kill by 1 to 3
  ticks: 0.067 to 0.2 of alpha. Where the fade decides both waits (the room's and the page's both end past 5 s and short
  of 10 s), the player waits 0.7 to 2 s longer than the room allows, since the page holds the press until its own ready
  (`netPage.ts` `pressRespawn`); less where the 5 s floor or a whole body's 10 s cuts it. Those figures hold while no
  snapshot is dropped. A dropped one (`client.ts` drops a sealed frame it cannot open) only makes the page later: lost
  before the spawn or after the kill, they widen the span the page counts (until 2026-12-16 a loss before the kill dated
  it by an older tick and could put the page early: the respawn gate's review, finding 1). Without a loss the wait is
  never longer than the 10 s of a body killed whole, which the page waited before; snapshots lost right after the kill
  start the page's count late by the span lost, and the wait past 10 s by as much.
- **A replay** shows the own corpse for 10 s, whatever alpha the body died with: the replay client's `deathAlpha`
  returns 1 (`viewer/src/replay/replayClient.ts`).
- **Mixed builds: the room and the page ship together.** A new page with an old room shows the ready early after a
  spawn-kill. Its press lasts a single tick (`walk.ts` `queueRespawnAction`), and the old room's gate drops it
  (`room.ts`: the dead's Action is taken only when `respawnReady`), so the player presses again after 10 s. An old page
  with a new room waits its old 10 s: late, never refused.

Game types (every MP map has one fixed type, `missionlist.rdr` `TYPE`, game `+0x111`): 1 BREACH, 2 DEMOLITION, 3 ESCORT, 4 EXTRACTION, 5 SUPPRESSION (`FUN_002c9540` L168878-168906; names L184050-184060). There is no respawn game type; respawn is a create-game option (UIMnLOC 283 "Set respawn option for SUPPRESSION maps", 285). SUPPRESSION maps: Frostfire (2), Abandoned (5), Rat's Nest (8), Vigilance (51), Shadow Falls (64), Chain Reaction (81).

| value | meaning | citation |
|---|---|---|
| respawn on = `mp_allow_respawn` != 0 and game type == 5 | game `+0xdc` (the `Respawn` valve); game-info flags bit 0 FRIENDLY FIRE, bit 1 RESPAWN (L184080-184087, L191375-191383) | `FUN_002a7560` L149405-149431, caller L55619-55620 |
| strictly more than 5.0 s in selected r0004 (research 352) | minimum since death (`now - player+0xfb4`) for both help and accepted Action; zero alpha is required too | `FUN_00592560` L451680-451701; `FUN_001f97b0` L57080 |
| body alpha must be 0 (nominal fade 0.1/s from 1 -> 10 s) | both the help and accepted Action wait for zero alpha (selected r0004 re-read: research 352) | `FUN_00592560` L451724-451726; prompt `FUN_001f97b0` L57070-57080 |
| button: `FUN_002c64e0(0,pad) == 1`; pad result 0 = `Action` (X in Default config) | "Press the %c button to respawn." (0x3e3220; X 0x3e3310, alt 0x3e3330) | `FUN_00592560` L451675, L451656-451658; L57008-57030 |
| late joiner/ghost (`+0xd2`, bit 0x10000) never respawns | "You are a ghost..." | L451680; `FUN_002c2fd0` L164609 |
| `+0xfcf = 1` -> `FUN_00598b90(actor, 1)` | the respawn | `FUN_00547350` L412726 |
| fade in: alpha 0 -> 1 at 4/s (0.25 s) | new body | `FUN_00599b60` L455695 |
| `respawn_time`/`respawn_fade`/`respawn_range` | single-player mission AI (`ai_params`, reCOM defaults 5.0 / 0.75), not MP | `FUN_002aab20` L151333-151353; reCOM `src/gamez/zFTS/fts_mission.cpp:346-353` |
| respawn off | the dead spectate for the rest of the round; "select weapons for the next round" (HudCLOC 60488) | L454484-454487 |

### 4.2 Where (`FUN_002b8100` L158720, `FUN_002b7ee0` L158655, `FUN_0052fe60` L398400, `FUN_0052b5c0` L395740)

| value | meaning | citation |
|---|---|---|
| list key = record `flags >> 4`: 0 side-0 slot, 1 side-0 respawn ("twin"), 2 side-1 slot, 3 side-1 respawn | `AIMAPS.MPS` trailer list, grouped by key | `FUN_0052fe60` L398436 |
| side = 1 when `FUN_002c30b0(actor)` (team word 0x40000001, or 0x80000100 when `DAT_004412d8` is 0) | | `FUN_00598b90` L455229-455241; `FUN_002c30b0` L164662 |
| round start (`FUN_00598b90(a,0)`, L75931): key 0/2; non-respawn game: record = player slot `+0xfc8`; respawn game: random in the slot's block | block = `count/24` records from `slot x count/24` | L158760-158787 |
| respawn (`FUN_00598b90(a,1)`): key 1/3, in the slot's block, the record whose nearest enemy (team mask disjoint) is farthest | max-min squared distance over all actors | `FUN_002b7ee0` L158655-158718 |
| index >= count wraps (`index % count`) | | `FUN_0052b5c0` L395760 |
| facing = flags & 0xf: 0 (0,0,-1), 1 (.707,0,-.707), 2 (1,0,0) ... 7, then negated | 8 headings | L395768-395800 |
| y + 1.0 | lifted a unit above the cell | `FUN_002b8100` L158793 |
| the floor under it | the walking tick's own pick: the probe from the feet + 5.5 (`STEP_PROBE_LIFT_READING`, a reading: research 86 s6.5), the highest hit at or under that origin + 1, else the lowest (`FUN_005b0420` -> `FUN_005b5d40` L470230-470240; research 86 s6.3). The server (`room.ts` `spawn`) and the page (`walk.ts` `respawn`) place from the record's y + 1 + 5.5, so a top 6.25 over the record is stood on (until 2026-10-02 `PROBE_LIFT` 5 left it for the floor under); from the eye (+ 16.4) four Frostfire records stood the SEAL on an object 12 up (launch fix PL-2) | `room.test.ts`, `walk.test.ts`, `simMap.test.ts` |
| 96-record maps: 24 respawn records a side -> 1 per slot; Frostfire/Rat's Nest (hundreds of twins) -> ~10 per slot | from research 75 §5.5 counts | research 75 |

Where the notes overlap: 91b listed `RESPAWN_POINT_PLACEHOLDER` (the rebuild copies the body's own matrix, L455645; the placement not traced) as not found. 91a's is a cited function chain (`FUN_00598b90` -> `FUN_002b8100` -> `FUN_002b7ee0`), so it is the stronger evidence and resolves that placeholder. 91b's copy of the old matrix is the rebuild step, not the placement. Open: 91a's slot is the player slot `+0xfc8` (0..23); 91b found the lobby team slot `+0x3e` (0-7) with "no link to type found"; the link between the two slot numbers was not read.

### 4.3 What

| value | meaning | citation |
|---|---|---|
| actor rebuilt from the chosen character type (kit may be re-chosen while dead: "%c Select new weapons") | full part health, alive; stats (`+0x544..+0x5ce`) saved before and written back after | `FUN_00599b60` L455604-455700; `FUN_00598b90` L455100-455230, L454977-455170 |
| inventory = the type's `default_weapons`; `ammo_count x mag_count` when given, else the weapon's defaults (`FUN_005bde20`) | fresh full kit, grenades included; 91b's "two weapon-state values restored [inferred: the kit is kept]" is the same rebuild (`FUN_005c7840` L455675), and 91a's cited default-weapons path wins | `FUN_00599f00` L455760-455800 |
| spawn protection / invulnerability | none found (`NoDie` is a debug cheat; `MPRespawn` cheat also exists) | `cheats.rdr`; strings |
| `%s_valve_alive` = 1, camera effects node re-added | | L455330-455337 |
| a respawn's own start | none: no banner or countdown, only the 4/s fade-in | `FUN_00599b60` L455695 |

## 5. Explosives and falls

| value | meaning | citation |
|---|---|---|
| explosion reaches an actor only with LOS from the blast to the head node (or a penetrable blocker) | queued at `+0x104c` | `FUN_005ac070` L464806; `FUN_005a0e70` L459090-459150 |
| fragments: a base of 8 ONLY within 30 units (`d^2 < 900`; beyond 30 the base is 0) + 1/2/4/5/6/7 (5/10/35/35/10/5 %); -1 crouched, -3 prone (not a shotgun's round, category 0x51); clamped at 0; past 30 (`d^2 > 900`) and over 0: `x 900/d^2` truncated, + 1 if a second draw <= the fraction. *FRAG-COUNT, 2026-11-13: the port had carried the 8 past 30 (LATER 996)* | | `FUN_005a18b0` D:L459396-459474 (the base D:L459428-459431) |
| each fragment: `(Explosion_Damage + Dmg_Mod) x falloff x 14` at `Piercing`, random part (`DAT_006508d0/e0`) | falloff: full to r/2, linear to 0 at r (research 85 §7.1) | `FUN_005a0e70` L459235-459256; `FUN_003c7600` L318720-318735 |
| M67: 10 -> 140/fragment to 75 units, 0 at 150 (P 4) | one head or body fragment kills | zweapon.rdr; §1.1 |
| HE: 11 -> 154 to 50, 0 at 100 (P 1); Claymore 16 -> 224 to 125, 0 at 250, /32 outside its cone; C4 18 r 50; PMN 6.5 r 40; Satchel 20 r 280 | | zweapon.rdr; research 85 §9.7 |
| knock-down factor `1 - d^2/r^2`; push `FUN_0057ed10(dmg/14)`, applied by `FUN_0057e770`: up to `min(100, f (dmg/14) 120/90)` u/s from the blast, rising at least `50 f`, in `Fall forward` / `Fall backwards`; none prone | research 85 section 12 | L459178-459191, L459277; L440940-441092 |
| fall: speeds `m_landSpeed = g sqrt(2h/g)`, g 235, h 62/91/120 (`FALLING_DAMAGE_LIGHT/HEAVY/DEATH` 6.2/9.1/12 x10) = 170.7 / 206.8 / 237.5 | | `FUN_0059ba80` L456671-456682; dynamics.rdr |
| fall damage: `f = clamp((v-170.7)/(237.5-170.7))`, every part `-= max x f`; class 2 (>= 206.8) a hit clip, 3 death | victim-local | `FUN_005ac1f0` L464864-464960 |
| fall death posts "%s falls to their death" (cause 0xfd), counts a suicide (the killer is set to the local player) | -2 score | L464955-464959 |
| a blast knock's landing (`Fall forward` / `Fall backwards` on the ground) reaches the fall damage at its contact speed x 1.2 (2026-10-03, research 151 §2.6) | the room: `Landing.knocked`, `KNOCK_LANDING_SPEED_FACTOR` | `FUN_00580360` L441921-441929, from L466914 |
| the fall's reaction is `FUN_005a54d0(actor, 3, 7)`: part 3 BODY, cause 7, the health bar moves, no flinch; victim-local (`+0x34`). The room sends the victim's page `hurt` (part 3) and a combat report (2026-10-03, research 151 §3: before it the room lowered the health and told no one) | | L464928-464931, L464951; `FUN_005a54d0` L461394-461408 |

## 6. Hit feedback (victim)

| value | meaning | citation |
|---|---|---|
| health bar (488,396) 134x18, flashes on change | the only HUD damage cue | `CHealthBar` `FUN_00241cc0` L89935; research 87 §1.8 |
| damage-direction markers, red screen, blood on screen | none (no strings, no HUD element) | strings, `hud.rdr` |
| flinch clip by part and stance | | §2 |
| blast: `.RINGING_EARS` played from the banks and sound channels 0-3, 5 and 6 held at 0.35 volume for 5 s, then back to full over 5 s | local player, not shotguns | `FUN_005a0e70` gate L459194-459206, ring L459229-459235; `FUN_003412f0` L241197; fade `FUN_003410d0` L241137-241172 |
| landing jolt `FUN_00578150` +0.66 (class 2) / +0.33 (class 1) | | L464924-464929 |

## 7. Teams: assignment, balance, switching

SOCOM II has no in-round auto-balance: the host places each joiner once, on the lobby's rule, and a player may switch only to a team with a free slot.

| value | meaning | citation |
|---|---|---|
| 24 lobby records, `0x4c` bytes | `DAT_004414c4[i*2]`, i < 0x18; +0 team word, +0xe name, +0x2e clan tag, +0x3e team slot | `FUN_002c4500` L165621-165660; `FUN_002c5450` L166234 |
| team words `0x40000001` / `0x80000100` | SEALs / Terrorists while `DAT_004412d8` (sides swapped) is 0; swap when 1; `0x10000` bit = spectator | `FUN_002c4500` L165635-165655; lists `FUN_002c4b50` (first = `BSEALLISTVAR`) |
| 8 a team | "too big" at 9 or more (`mp_teams_too_big` = 1); switches and joins refuse at 8 | `FUN_002c4500` L165660; `FUN_002c4290` L165534, L165551 |
| team slot = lowest free 0..7 | `+0x3e` = first index with no teammate (`FUN_002c4810` terror / `FUN_002c4a20` SEAL, -1 when full) | L165718-165811, L165812-165900 |
| MaxPlayersValve default 16 | join refused ("Too many players", code 3) when SEALs + Terrorists >= it | `FUN_002bc620` L161329-161334; `FUN_002f83b0` L197194 |
| MaxSpectatorsValve default 8 | refused at it ("Too many spectators", code 2); 8, or 4 in a ladder game | L161397-161401; `FUN_002f83b0` L197370-197385; `FUN_002baf30` L160324 |
| host's own team | SEALs, unless the clan option is "Terrorist team" or the host spectates | `FUN_002c5450` L166238-166262; frame `A_55` (host socomp under SEALS) |
| joiner's team (no clan option) | Terrorists if Terrorists < SEALs, or SEALs = 8, or both empty; else SEALs (ties to SEALs); refused if the chosen side is full. The port departs on the tie by the owner's word: `JOIN_TIE_SIDE_ADAPTATION` (section 20.1; OT.R199) | `FUN_002bc620` L161359-161395; frame `A_55` (joiner socomq under TERRORISTS) |
| clan options | 1 "Terrorist team", 2 "SEAL team" (clan's members forced), 3 "Members only" (others refused, code 4 "Closed clan game"), 4 "Alternate teams" (swap each full game) | `FUN_002bc620` L161256-161299; UIMnLOC 264-272 |
| lobby SWITCH TEAMS | host toggles the record between teams if the other has < 8, re-slotting; no score or count condition | `FUN_002c4290` L165516-165570 (`FUN_002bae70` L160288) |
| "All Switch" | a registered network message whose handler (0x2badc0) returns 4 and does nothing, and which nothing sends -- not the swap (corrected 2026-10-14, research 309 R309.5); the swap's toggle of `DAT_004412d8` is `ClanGameSwapSides(FINISH)`'s, `FUN_002bada0` -> `FUN_002c0040`, reached only from that row | `FUN_0030cff0` L159141 (the registration); `FUN_002bada0` L160255 -> `FUN_002c0040` L162973; research 309 §4.2 |
| launch rule | "There must be players on both teams to launch": `mp_team_unbalance` = 1 while a team is empty (and neither too big) | `FUN_002c3cf0` L165325-165352; UIMnLOC 350, 356 |
| READY after 30 s | "The READY button will be available in 30 seconds" | UIMnLOC 350; `mp_prog_timer1` created at 30 (`FUN_002a76d0` L149587) [link inferred] |
| empty game | both teams empty mid-game with spectators left: `dlgNetAbandoned.rdr` | `FUN_002c4500` L165673-165676 |
| late joiner | "appear as a ghost ... wait until the next round" (game `+0xd2`); or spectate | UIMnLOC 352-353; `FUN_001f97b0` L57048 |

## 8. Scoring

Each client counts only its own local player's points (`param_2 == FUN_002b3580()` in every writer) and syncs them; deaths likewise. The scoreboard's SCORE = match `+0x580` + round `+0x5c8`; KILLS `+0x550` + `+0x598`; DEATHS `+0x556` + `+0x59e` (research 87 §12).

| event | stat | score | citation |
|---|---|---|---|
| kill of an enemy player | kills +1 (`+0x598`), `total_mp_kills` +1 | +2 (`+0x5c8`) | `FUN_00545290` L411473-411512, from `FUN_0059ee20` L458090 |
| suicide (killer == victim; a fall is one) | suicides (`+0x14`) +1 | -2 | `FUN_00545c90` L411872; L458084-458085; fall L464957-464959 |
| team kill (killer and victim share a `+200` team bit) | team kills (`+0x16` / `+0x5a2`) +1 | -2 | `FUN_00545c10` L411850; L458112-458113; via `FUN_0059ee20` L458059 |
| victim | deaths (`+0x12` / `+0x59e`) +1, whatever the cause | 0 | `FUN_00545d10` L411894; L458147, L464655 |
| kill of an escortee/hostage/VIP (victim `+200 & 0x20000`) | `+0x18` +1; `mp_hostages_by_seals`/`_turds` +1 | -2; in ESCORT a Terrorist +3 | `FUN_00545390` L411516-411547; L458117-458145 |
| team won the round (`mp_winner` = own team) | `+0x3e` +1 | +5 | `FUN_00545b10` L411806; `FUN_00223970` L76146-76160 |
| alive at the round's end | `+0x42` +1 | +1 | `FUN_00545b90` L411828; L76162-76165 |
| objective events (not suppression) | as listed | +3 (`FUN_00545480`, SEAL), +N (`FUN_00545530`), +2 (`FUN_005455d0`, `FUN_00545650`), +4/+2 (`FUN_00545750`, +4 in BREACH) | L411552-411700 |
| friendly hits counted | `stats+6` | -- | `FUN_005458a0` L411735 |
| no credit | a kill line and credit need the killer found as a player (`+0x10 == 2`); the victim's killer id `+0xfc4` is taken once | -- | `FUN_0059ee20` L458071-458076 |
| MP penalty | `mp_penalty` (0x3f1140) created and zeroed; script use not read | -- | L149589 |

Team score (`seals_team_score` / `terrs_team_score`, game `+0x74`/`+0x78`) = the sum of that team's players' round score `+0x5c8` plus game `+0x7c`/`+0x80`, which grow by 1 per live teammate of an objective scorer (`FUN_00544d60` L411238-411300; team pick L411264-411280); reset at mission start (L149718-149731) and at the MP exit (`FUN_002232a0` L75823-75834). It is not drawn on the scoreboard (the team line shows round wins).

## 9. Round and match

| setting | default / range | citation |
|---|---|---|
| create-game defaults | players 16; rounds 11 (9 if the valve is 0 at load); round time 6 minutes (choices 4-10, UIMnLOC 273-279; 300 s if 0 at load; seconds = menu x 60, clock ms x 1000); "Friendly Fire is disabled."; "Respawn is disabled." (UIMnLOC 249-250); spectators YES, no password | frame `A_49_creategame`; `FUN_002bc620` L161328-161332; `FUN_001f5e70` L55628-55631; L55621-55626; `FUN_002f83b0` L197274; `FUN_002a6c50` L149156 |
| score limit / kill limit | none exists: no valve in `global_valves.rdr`, no string ("limit", "frag", "kills to") | strings |
| match win | first team to `mp_half_rounds` = (`mp_max_rounds` + 1) >> 1 wins (6 of 11) [comparison itself not found] | `FUN_002a6c50` L149073-149082 |
| tie after the last round | "PLAYING TIEBREAKER ROUND" when (`mp_round_count` + 1) > `mp_max_rounds` | `FUN_001fb420` L57633-57648 |
| round result | valves `mp_score00`, `mp_score08` (round wins -> game `+0x120`/`+0x124`), `mp_winner` (0 SEALs, 8 Terrorists, 0x40 none -> `+0x128`); read 3.0 s after the round's end state; `mp_game_over` set -> state 6 else 4 (next round) | `FUN_002a9b30` L150629-150672; reset `FUN_002a72d0` L149250 |
| round-start banner | "STARTING ROUND %d OF %d" (%d = `mp_round_count` + 1, `mp_max_rounds`), scale 0.9 (`0x3f666666`, x 1.1429 in the window), centred, colour 0, the window's 7 s | `FUN_001fb420` L57633-57649 |
| help lines reset | the death/spectator lines' timer (`+0x1a0e8`) zeroed at round start | L57663 |
| lobby countdown | "GAME STARTS IN" n "SECONDS" (UIMnLOC 354-355); host may "Launch all players, ready or not" (359) | UIMnLOC |
| fade, second message | fade from black and "OBJECTIVE:" 5 s later | research 87 §8 (`A_ready021-034`) |

At match end (`FUN_00223970`, the MP exit state): stats folded into the match block, the three message windows cleared (L76084-76086); the stats upload `FUN_00225a00`/`FUN_00225070` runs only when respawn is off and not a ladder game (L76078-76082); in state 6 the timers reset and the lobby returns (L76134-76144). `A_rend050`'s "ROUND COMPLETE" screen (research 87 §12) is the round end, not in this capture. SUPPRESSION objective (mp51LOC 5100, research 87 §8): "ELIMINATE THE TERRORISTS" for the SEALs; what ends a SUPPRESSION round is a placeholder (§16).

## 10. Kill messages (the message window)

Posted by `FUN_00547860` (L412845, from `FUN_00547aa0` L412997) and `FUN_00547a90` (L412920, the cause set first), online only, into the main window `0x4366a0` at scale 0.9, colour 0 (128,128,128 a100), not centred (`FUN_002b6530(0,0x4366a0,text,0,0,0)` L412893, L412970). Victim `+0xfbc` = killer id (0xff: nothing posted), `+0xfc0` = cause (weapon id, or 0xfd = a fall; 0 or less: nothing posted).

| format (address) | when | arguments | citation |
|---|---|---|---|
| `"%s falls to their death"` (0x65c440) | cause 0xfd | the killer's name, i.e. the local player who fell | L412879-412880 |
| `"%s commits suicide with %s"` (0x65c460) | killer == victim, any weapon | victim name, weapon name | L412882-412885 |
| `"%s fragged %s with %s"` (0x65c480) | any other killer: enemy and team kills alike | killer, victim, weapon | L412887-412891 |
| (none) | escortee/VIP killed (`+200 & 0x20000`): auto comm 0x44 instead, which posts nothing either (PF-10: `KILL_AUTOCOMM_READING`) | -- | L412905-412913 |

- Weapon name = `FUN_003d19a0(id)` (L324284): 0xfd -> `"falling damage"` (0x3fd520); else the ZWEAPON record whose
  `+0x7c` id matches, its `DisplayName` (record `+8`, `FUN_003d2b30` in `FUN_003cda30` L322168); no match -> `"Unknown
  Weapon"` (0x3fc548, `FUN_003c4b90` L316452). DisplayName differs from the kit name for: Spas 12 "TA 12 GAUGE", 870
  "12 GAUGE PUMP", JACKHAMMER "M3 12 GAUGE", P228 "M11", SR-1 Gyurza "SP-10", F2000 "OICW", SA-80 A2 "IW-80 A2", KBP
  OTs-14 Groza "RA-14", Steyr Aug "STG 77", MP5K "HK5K", Dragunov "SASR", LAW "AT-4", Double Ammo Load "2X AMMO"; the
  rest print as named (M4A1, 552, M67, HE, AN-M8, Claymore, "PMN Mine", C4 ...).
- No headshot, grenade-specific or team-kill wording exists; no "killed" format string (research 87 §1.18).
- After the line, for a victim other than the local player: an automatic radio comm, 0x27 said by the killer when the
  victim is not on the local player's team, else 0x28 said by the victim (`FUN_005e7f20` L412898-412907). It posts
  nothing (web sprint 25 PF-10, a reading pending review): `FUN_005e7960` (D:L498028-498236) looks the comm up in the
  speaker's own character's `multiplayer` list, and no character of `character.rdr` lists 0x27, 0x28 or 0x44, so the
  line formats empty (0x662798) and neither a line nor a sound comes of it (`KILL_AUTOCOMM_READING`). The HudCLOC
  60555 "%s : Enemy Killed" / 60556 "%s : Man down" rows are `orders.rdr`'s table, which that lookup does not read.
- The dead player's own screen (offline only, `FUN_001f93c0` L56900-56976): "KILLED BY" (HudCLOC 60495) and the killer's
  name upper-cased, centred at y 25 and 25 + the line step. HudCLOC 60490-60494 ("YOU COMMITTED SUICIDE", "YOU WERE
  KILLED BY $1s WITH $2s" ...) have no reader by id (searched `0xec4a`-`0xec4e`).

## 11. Scoreboard (beyond research 87 §12)

| item | value | citation |
|---|---|---|
| rows per team | at most 8; excludes spectators, players with no name (`+0x14` = 0) and `+0xfd1` set [ghosts, inferred] | `FUN_0022de60` L80575-80620 |
| sort | score (`+0x580` + `+0x5c8`) descending, selection sort; ties keep list (join) order (strict `<`) | `FUN_00229d00` L78910-78941, L78929 |
| grouping | SEALs block on top (y0 104), TERRORISTS below (y0 267) | 87 §12; `FUN_0022cc10` L80018-80020 |
| dead rows | a player without `+0xe1` bit 4 has both colours x 0.6 (`0x3f19999a`), confirming 87's inference | `FUN_0022a290` L79022-79024 |
| spectator list | online: up to 8 spectator names, each cut with "-" to column width - 24 | `FUN_0022cc10` L80025-80062 |
| game details | type word by `+0x111`: 1 BREACH ... 5 SUPPRESSION (0x3e5828-0x3e5850) | L79741-79760 |
| rebuilt | every 1.0 s while SELECT is held (87 §12) | L79866 |
| console frame | none in the capture | -- |

## 12. Spectator and the help lines

**Selected r0004 supersession, 2026-10-21:** the ordinary own respawn-dead path uses the first widget for
Death/Inventory and the second for Action, with the other four blank. The second requires elapsed strictly more
than five seconds **and model alpha zero**; it reasserts alpha 100 every eligible frame after the shared help
update, so it survives the ordinary ten-second hold and half-second fade. This supersedes the general-lifetime
and respawn-on descriptions below for that selected path. The earlier r0001 citations are retained as provenance;
the fresh native branches and review are in [351](351-respawn-help-presentation.md) and
[352](352-r0004-respawn-code-check.md), sections 2 and 5. No original-runtime comparison is claimed.

The 6 help lines (x 324, baseline 380 + 18i, research 87 §1.18) are chosen by `FUN_001f7ff0` (L56515): local alive and viewing self: hidden; viewing someone else: `FUN_001f9f20`; dead offline: `FUN_001f93c0` (KILLED BY); dead online and not a spectator: viewing self `FUN_001f97b0`, else `FUN_001f9f20`; spectator: `FUN_001f9160` (L56563-56600). The earlier general lifetime reading is a 10.0 s hold, then a 0.5 s fade (L56544-56561); the selected r0004 respawn exception is above. `%c` is a pad glyph: 0xa6 = X (Default config), 0xb7 the Sure Shot alternative; 0xbd/0xbe the Inventory button (R2 in Default; HudCLOC 60488 says "R2"). Strings with a glyph inside are cut in the strings dump at the glyph; the leading text of those is unrecovered.

| state | lines (address) | citation |
|---|---|---|
| dead, respawn off | "You have died.  %c Select new weapons." (0x3e32e0); 0x3e3350 "...<glyph> directional buttons" + "to cycle through living teammates" (0x3e3380) | `FUN_001f97b0` L57000-57007 |
| dead, respawn on | selected r0004: line 1 Death/Inventory; line 2 after elapsed strictly greater than five seconds and zero model alpha, "Press the %c button to respawn.", reasserted alpha 100 beyond ordinary help fade | research 351/352 (native r0004); earlier r0001 string locations 0x3e3310 / 0x3e3330 and L57008-57030 retained as provenance |
| ghost (late joiner) | "You are a ghost.  You will play the next" / "round as a real player.  %c Select new" (0x3e31c0/0x3e31f0), then "weapons." or, respawn on and 5 s past, "Press the %c button to respawn." (0x3e3220; 0x3e3240 "weapons. Press the %c button to respawn." when the line fits) | L57047-57097 |
| viewing a teammate | "You have died.  Use the £ and ¯" (0x3e3430) / "directional buttons to cycle through" (0x3e3450) / "living teammates." (0x3e3410); ghost: 0x3e31c0 / "round as a real player.  Use the £ and" (0x3e33b0) / "¯ directional buttons to cycle through" (0x3e33e0) / 0x3e3410 (the leading texts read through `tools/elfImage.ts`, 2026-10-18, LATER 118: research 282 §8) | `FUN_001f9f20` L57146-57165 |
| spectator | "You are a spectator.  Use the directional" (0x3e30f0), "buttons to cycle through active players" (0x3e3120), 0x3e3150 "...<glyph> Use the Free-Motion", 0x3e3180 "...<glyph> Jump to visible players." | `FUN_001f9160` L56869-56872 |

> Superseded by research 244 §3 (2026-10-08): the spectator camera's state byte is the camera's +0xf4 (`FUN_0029b0c0` D:L142660) and reads **0 free** (`FUN_002964f0` D:L140442), **1 follow** (`FUN_00297410` D:L140957-140960), **2 scenic**; `FUN_002956e0` sets 0 for the local object and 1 for another actor (D:L139698-139704); X goes scenic -> free -> scenic and follow -> free -> follow, free the hub (`FUN_00295260` D:L139480-139530). The labels "0 follow, 1 free" here are kept as the record; the code is `packages/viewer/src/spectatorView.ts` (PT-19b). A reading (the decompilation, not measured running).

Spectator camera (`FUN_00295260` L139448): three modes in its byte 0: 0 follow a player, 1 free (the camera takes the local player, mode 6), 2 the map's scenic views (`FUN_002ab260` over `mission.rdr`'s `Scenic_Views`). Pad bytes +5 / +6 step the scenic view +1 / -1 (L139520, L139558); +10 toggles follow <-> free/scenic (L139477-139516); +7 "jump to visible player" = `FUN_00294f40` (L139348): the non-spectator nearest the view's centre line, preferring the nearer within 10 %. The dead (non-spectator) cycle only living teammates. Which physical buttons bytes +5/+6/+7/+10 are: `SPECTATOR_PAD_PLACEHOLDER`.

## 13. Player names

| value | meaning | citation |
|---|---|---|
| lobby name field | 32 bytes at record `+0xe` (`+0xe..+0x2d`) | `FUN_002c5450` L166266-166280 |
| in-game name | copied with a 0x1f limit into a 30-byte buffer, byte 30 zeroed: at most 30 characters kept | `FUN_005442c0` L410582-410590 |
| clan tag | 16 bytes at `+0x2e`, byte 15 zeroed: at most 15 characters; drawn "[clan]" on the scoreboard | L166284-166293; 87 §12 |
| blank / unset name | `PLAYERNAMEVAR` missing -> `"Player%d"` with the network index (0x3f2ab0, 0x65c310); the create path defaults to "Player" (0x3f25b8) | L166268-166271; L410582-410585; L159304-159309 |
| keyboard | on-screen: printable ASCII ``~!@#$%^&*()_+`1234567890-=[]\;',./qwerty..`` plus a TEAM key and an accented page (`äèî`) | frame `A_37_namekbd` |
| duplicates | resolved by the server: "already logged in" (UIMnLOC 543), "questionable content" (544), game names "already in use" (294) | UIMnLOC |
| entry-box length limit | not found (the screen's `.rdr` is in `READERX.ZAR`/`run/ui`, not in this disc subset); use 30 | `NAME_MAXLEN_PLACEHOLDER` |

*(Corrected 2026-10-01, PLAT-35, from the roadmap's "Corrections found on the way" 4: the 30 above is the **in-game
name** field, which redotcom's `net/lobby.ts` `NAME_MAX` cuts to; it is not the online persona's cap, which is **14**
characters -- the login keyboard's `MaxChars` for `_455_EnterPlayerName_MSG` (PC research 38, `kOskNameCap`). ONL-06
takes the 14.)*

## 14. Character types and default kits per map

Each map's `READERM.ZAR/chartype.rdr` lists four `navyseals` (Seal1-4), four `terrorists` (Terrorist1-4) and up to three `escortees`; `character.rdr` (READERC) resolves each through its base chain (`mpN_sealK : mp_sealK : mp_seal`, `mpN_terrorK : mp_terrorK_<region> : mp_terror`) to a `model_name` and `default_weapons` in slot order primary, secondary, then three equipment slots. Players pick SEAL 1-4 / TERRORIST 1-4 in the lobby ARMORY (UIMnLOC 6-14, 30-37) and may change the kit there; up to 8 players share 4 types. The type a player gets without choosing: SEAL 1 / TERRORIST 1 (research 95 R95.5, which answers `DEFAULT_CHARTYPE_PLACEHOLDER`; web sprint 5 S2 makes each type selectable, its own body, kit and hit volumes, research 95 §6). The name-to-type lookup is `FUN_0053b4b0` (L405168; `chartype.rdr` `navyseals`/`terrorists`/`escortees`). Weapons the map allows each side: `mission.rdr` `Valves` `Enable_<weapon>` 1 SEAL, 8 Terrorist, 9 both, 0 none. Kit patterns across maps: SEAL 1 M4A1 + Mark 23 + M67/HE/AN-M8 + Double Ammo Load or C4; SEAL 2 870 + Mark 23 (226 on MP7); SEAL 3 HK5 + Mark 23 (Groza + SR-1 on MP81-83); SEAL 4 SR-25 + Mark 23 + Claymore (MP5K/P228, M63A, SA-80/P228, AK-105/SR-1 on the 5x-8x maps). Terrorist 1 552 + M9 (M82A1A + Model 18 on MP62); 2 Spas 12 + DE .50 (F57/M9 variants) + PMN; 3 F90 + F57 (Model 18/DE .50); 4 M82A1A + Model 18 (Steyr Aug, AK-47 + DE .50, 552SD + DE .50 variants).

### MP1 Blizzard (DEMOLITION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp1_seal1 (`seal_A_arc`) | M4A1 / Mark 23 / M67, HE, Double Ammo Load | mp1_terror1 (`al_arctic02`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp1_seal2 (`seal_E_arctic`) | 870 / Mark 23 / M67, AN-M8, Double Ammo Load | mp1_terror2 (`al_gman01`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp1_seal3 (`seal_A_arc`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp1_terror3 (`al_kola`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp1_seal4 (`seal_A_arc`) | SR-25 / Mark 23 / M67, Claymore, AN-M8 | mp1_terror4 (`al_gman02`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP2 Frostfire (SUPPRESSION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp2_seal1 (`seal_A_scuba`) | M4A1 / Mark 23 / M67, HE, Double Ammo Load | mp2_terror1 (`al_gman01`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp2_seal2 (`seal_E_scuba`) | 870 / Mark 23 / M67, AN-M8, Double Ammo Load | mp2_terror2 (`al_gman02`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp2_seal3 (`seal_D_scuba`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp2_terror3 (`al_leader`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp2_seal4 (`seal_C_scuba`) | SR-25 / Mark 23 / M67, Claymore, Double Ammo Load | mp2_terror4 (`al_captain`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP5 Abandoned (SUPPRESSION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp5_seal1 (`seal_A`) | M4A1 / Mark 23 / M67, HE, Double Ammo Load | mp5_terror1 (`thai_terrorist02`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp5_seal2 (`seal_E_jungle_flak`) | 870 / Mark 23 / M67, AN-M8, Double Ammo Load | mp5_terror2 (`thai_terrorist01`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp5_seal3 (`seal_C`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp5_terror3 (`thai_adv02`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp5_seal4 (`seal_D`) | SR-25 / Mark 23 / M67, Claymore, Double Ammo Load | mp5_terror4 (`thai_leader`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP6 Desert Glory (EXTRACTION) -- escortees: mp_fem1 (`thai_biologist01`), mp_fem2 (`thai_biologist02`), mp_fem3 (`thai_wife`)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp6_seal1 (`seal_A_des`) | M4A1 / Mark 23 / M67, HE, C4 | mp6_terror1 (`afg_taliban03_mp`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp6_seal2 (`seal_E_desert_flak`) | 870 / Mark 23 / Double Ammo Load, AN-M8, C4 | mp6_terror2 (`afg_ter02_mp`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp6_seal3 (`seal_C_des_flak`) | HK5 / Mark 23 / M67, HE, C4 | mp6_terror3 (`afg_taliban04_mp`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp6_seal4 (`seal_D_des`) | SR-25 / 226 / M67, Claymore, C4 | mp6_terror4 (`afg_taliban05_mp`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP7 Night Stalker (DEMOLITION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp7_seal1 (`seal_A_des`) | M4A1 / Mark 23 / M67, HE, Double Ammo Load | mp7_terror1 (`afg_taliban03_mp`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp7_seal2 (`seal_E_desert_flak`) | 870 / 226 / M67, AN-M8, Double Ammo Load | mp7_terror2 (`afg_ter02_mp`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp7_seal3 (`seal_C_des_flak`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp7_terror3 (`afg_taliban04_mp`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp7_seal4 (`seal_D_des`) | SR-25 / Mark 23 / M67, Claymore, Double Ammo Load | mp7_terror4 (`afg_taliban05_mp`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP8 Rat'S Nest (SUPPRESSION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp8_seal1 (`seal_A_des`) | M4A1 / Mark 23 / M67, HE, Double Ammo Load | mp8_terror1 (`afg_taliban03_mp`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp8_seal2 (`seal_E_desert_flak`) | 870 / Mark 23 / M67, AN-M8, Double Ammo Load | mp8_terror2 (`afg_ter02_mp`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp8_seal3 (`seal_C_des_flak`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp8_terror3 (`afg_taliban04_mp`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp8_seal4 (`seal_D_des`) | SR-25 / Mark 23 / M67, Claymore, Double Ammo Load | mp8_terror4 (`afg_taliban05_mp`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP9 Bitter Jungle (DEMOLITION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp9_seal1 (`seal_A`) | M4A1 / Mark 23 / M67, HE, Double Ammo Load | mp9_terror1 (`con_merc03`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp9_seal2 (`seal_E_jungle_flak`) | 870 / Mark 23 / M67, AN-M8, Double Ammo Load | mp9_terror2 (`con_cook`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp9_seal3 (`seal_C`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp9_terror3 (`con_leader`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp9_seal4 (`seal_D`) | SR-25 / Mark 23 / M67, Claymore, Double Ammo Load | mp9_terror4 (`con_torturer_mp`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP10 Blood Lake (EXTRACTION) -- escortees: mp_pow1 (`con_pow01`), mp_pow2 (`con_pow02`), mp_pow3 (`con_pow01`)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp10_seal1 (`seal_A`) | M4A1 / Mark 23 / M67, HE, Double Ammo Load | mp10_terror1 (`con_merc03`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp10_seal2 (`seal_E_jungle_flak`) | 870 / Mark 23 / M67, AN-M8, Double Ammo Load | mp10_terror2 (`con_cook`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp10_seal3 (`seal_C`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp10_terror3 (`con_leader`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp10_seal4 (`seal_D`) | SR-25 / Mark 23 / M67, Claymore, Double Ammo Load | mp10_terror4 (`con_torturer_mp`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP11 Death Trap (EXTRACTION) -- escortees: mp_pow1 (`con_pow01`), mp_pow2 (`con_pow02`), mp_pow3 (`con_pow01`)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp11_seal1 (`seal_A`) | M4A1 / Mark 23 / M67, HE, C4 | mp11_terror1 (`con_merc03`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp11_seal2 (`seal_E_jungle_flak`) | 870 / Mark 23 / HE, Double Ammo Load, C4 | mp11_terror2 (`con_cook`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp11_seal3 (`seal_C`) | HK5 / Mark 23 / M67, HE, C4 | mp11_terror3 (`con_leader`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp11_seal4 (`seal_D`) | SR-25 / Mark 23 / M67, Claymore, C4 | mp11_terror4 (`con_torturer_mp`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP12 The Ruins (DEMOLITION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp12_seal1 (`seal_A`) | M4A1 / Mark 23 / M67, HE, Double Ammo Load | mp12_terror1 (`thai_terrorist02`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp12_seal2 (`seal_E_jungle_flak`) | 870 / Mark 23 / M67, AN-M8, Double Ammo Load | mp12_terror2 (`thai_terrorist01`) | Spas 12 / DE .50 / M67, AN-M8, PMN Mine |
| 3 | mp12_seal3 (`seal_C`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp12_terror3 (`thai_adv02`) | F90 / F57 / M67, HE, PMN Mine |
| 4 | mp12_seal4 (`seal_D`) | SR-25 / Mark 23 / M67, Claymore, Double Ammo Load | mp12_terror4 (`thai_leader`) | M82A1A / Model 18 / M67, PMN Mine, HE |
### MP51 Vigilance (SUPPRESSION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp51_seal1 (`seal_B_woodland`) | M4A1 / Mark 23 / AN-M8, Double Ammo Load, C4 | mp51_terror1 (`alban_Castrioti`) | 552 / M9 / M67, Double Ammo Load, C4 |
| 2 | mp51_seal2 (`seal_E_woodland`) | 870 / Mark 23 / M67, Double Ammo Load, C4 | mp51_terror2 (`alban_foreman`) | Spas 12 / F57 / HE, PMN Mine, C4 |
| 3 | mp51_seal3 (`seal_C_woodland`) | HK5 / Mark 23 / HE, Double Ammo Load, C4 | mp51_terror3 (`alban_Rugova`) | F90 / Model 18 / M67, PMN Mine, C4 |
| 4 | mp51_seal4 (`SAS_01`) | MP5K / P228 / M67, Claymore, C4 | mp51_terror4 (`alban_Pius`) | Steyr Aug / Model 18 / M67, PMN Mine, C4 |
### MP52 The Mixer (ESCORT) -- escortees: mp_algerian_h1 (`alg_UN01`), mp_algerian_h2 (`alg_UN02`), mp_algerian_h3 (`alg_UNworker`)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp52_seal1 (`seal_B_woodland`) | M4A1 / Mark 23 / AN-M8, M67, Double Ammo Load | mp52_terror1 (`alban_Castrioti`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp52_seal2 (`seal_E_woodland`) | 870 / Mark 23 / M67, HE, Double Ammo Load | mp52_terror2 (`alban_foreman`) | Spas 12 / F57 / HE, PMN Mine, Double Ammo Load |
| 3 | mp52_seal3 (`seal_C_woodland`) | HK5 / Mark 23 / AN-M8, HE, Double Ammo Load | mp52_terror3 (`alban_Rugova`) | F90 / Model 18 / M67, PMN Mine, Double Ammo Load |
| 4 | mp52_seal4 (`SAS_01`) | MP5K / P228 / M67, Claymore, Double Ammo Load | mp52_terror4 (`alban_Pius`) | Steyr Aug / Model 18 / M67, PMN Mine, Double Ammo Load |
### MP53 Foxhunt (ESCORT) -- escortees: mp_algerian_h1 (`alg_UN01`), mp_algerian_h2 (`alg_UN02`), mp_algerian_h3 (`alg_UNworker`)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp53_seal1 (`seal_B_woodland_LO`) | M4A1 / Mark 23 / M67, AN-M8, Double Ammo Load | mp53_terror1 (`alban_Castrioti`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp53_seal2 (`seal_E_woodland_LO`) | 870 / Mark 23 / M67, HE, Double Ammo Load | mp53_terror2 (`alban_foreman`) | Spas 12 / F57 / M67, HE, PMN Mine |
| 3 | mp53_seal3 (`seal_C_woodland_LO`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp53_terror3 (`alban_Rugova`) | F90 / Model 18 / M67, PMN Mine, HE |
| 4 | mp53_seal4 (`SAS_01`) | MP5K / P228 / M67, Claymore, Double Ammo Load | mp53_terror4 (`alban_Pius`) | Steyr Aug / Model 18 / M67, HE, PMN Mine |
### MP61 Sujo (BREACH)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp61_seal1 (`seal_A_tiger_jungle`) | M4A1 / Mark 23 / M67, AN-M8, C4 | mp61_terror1 (`braz_ter02`) | 552 / Model 18 / M67, PMN Mine, Double Ammo Load |
| 2 | mp61_seal2 (`seal_E_tiger_jungle`) | 870 / Mark 23 / M67, Double Ammo Load, C4 | mp61_terror2 (`braz_Lucimar`) | Spas 12 / M9 / M67, HE, Double Ammo Load |
| 3 | mp61_seal3 (`seal_C_tiger_jungle`) | HK5 / Mark 23 / M67, Double Ammo Load, C4 | mp61_terror3 (`braz_butcher`) | F90 / DE .50 / M67, HE, Double Ammo Load |
| 4 | mp61_seal4 (`seal_Marcela`) | M63A / Mark 23 / M67, HE, C4 | mp61_terror4 (`braz_leader`) | AK-47 / DE .50 / M67, PMN Mine, Double Ammo Load |
### MP62 Enowapi (BREACH)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp62_seal1 (`seal_A_tiger_jungle`) | M4A1 / Mark 23 / M67, AN-M8, C4 | mp62_terror1 (`braz_ter02`) | M82A1A / Model 18 / M67, PMN Mine, Double Ammo Load |
| 2 | mp62_seal2 (`seal_E_tiger_jungle`) | 870 / Mark 23 / M67, Double Ammo Load, C4 | mp62_terror2 (`braz_Lucimar`) | Spas 12 / M9 / M67, HE, Double Ammo Load |
| 3 | mp62_seal3 (`seal_C_tiger_jungle`) | HK5 / Mark 23 / M67, Double Ammo Load, C4 | mp62_terror3 (`braz_butcher`) | F90 / DE .50 / M67, HE, Double Ammo Load |
| 4 | mp62_seal4 (`seal_Marcela`) | M63A / Mark 23 / M67, Double Ammo Load, C4 | mp62_terror4 (`braz_leader`) | AK-47 / DE .50 / M67, PMN Mine, Double Ammo Load |
### MP64 Shadow Falls (SUPPRESSION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp64_seal1 (`seal_A_tiger_jungle`) | M4A1 / Mark 23 / M67, AN-M8, Double Ammo Load | mp64_terror1 (`braz_ter02`) | 552 / Model 18 / M67, PMN Mine, Double Ammo Load |
| 2 | mp64_seal2 (`seal_E_tiger_jungle`) | 870 / Mark 23 / M67, AN-M8, Double Ammo Load | mp64_terror2 (`braz_Lucimar`) | Spas 12 / M9 / M67, HE, Double Ammo Load |
| 3 | mp64_seal3 (`seal_C_tiger_jungle`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp64_terror3 (`braz_butcher`) | F90 / DE .50 / M67, HE, Double Ammo Load |
| 4 | mp64_seal4 (`seal_Marcela`) | M63A / Mark 23 / M67, HE, Double Ammo Load | mp64_terror4 (`braz_leader`) | AK-47 / DE .50 / M67, PMN Mine, Double Ammo Load |
### MP71 Fish Hook (EXTRACTION) -- escortees: mp_algerian_h1 (`alg_UN01`), mp_algerian_h2 (`alg_UN02`), mp_algerian_h3 (`alg_UNworker`)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp71_seal1 (`seal_A_des`) | M4A1 / Mark 23 / M67, AN-M8, C4 | mp71_terror1 (`alg_ter01`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp71_seal2 (`seal_E_desert_flak`) | 870 / Mark 23 / AN-M8, Double Ammo Load, C4 | mp71_terror2 (`alg_ter03`) | Spas 12 / DE .50 / M67, HE, Double Ammo Load |
| 3 | mp71_seal3 (`seal_D_des_flak`) | HK5 / Mark 23 / M67, HE, C4 | mp71_terror3 (`alg_ter02`) | F90 / F57 / M67, HE, Double Ammo Load |
| 4 | mp71_seal4 (`SAS_01`) | SA-80 A2 / P228 / M67, Claymore, C4 | mp71_terror4 (`alg_officer`) | 552SD / DE .50 / M67, PMN Mine, Double Ammo Load |
### MP72 Crossroads (DEMOLITION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp72_seal1 (`seal_A_des`) | M4A1 / Mark 23 / M67, AN-M8, Double Ammo Load | mp72_terror1 (`alg_ter01`) | 552 / M9 / M67, HE, PMN Mine |
| 2 | mp72_seal2 (`seal_E_desert_flak`) | 870 / Mark 23 / AN-M8, Double Ammo Load, HE | mp72_terror2 (`alg_ter03`) | Spas 12 / DE .50 / M67, HE, Double Ammo Load |
| 3 | mp72_seal3 (`seal_D_des_flak`) | HK5 / Mark 23 / M67, HE, Double Ammo Load | mp72_terror3 (`alg_ter02`) | F90 / F57 / M67, HE, Double Ammo Load |
| 4 | mp72_seal4 (`SAS_01`) | SA-80 A2 / P228 / M67, Claymore, HE | mp72_terror4 (`alg_officer`) | 552SD / DE .50 / M67, PMN Mine, Double Ammo Load |
### MP73 Sandstorm (BREACH)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp73_seal1 (`seal_A_des`) | M4A1 / Mark 23 / M67, AN-M8, C4 | mp73_terror1 (`alg_ter01`) | 552 / M9 / M67, PMN Mine, Double Ammo Load |
| 2 | mp73_seal2 (`seal_E_desert_flak`) | 870 / Mark 23 / AN-M8, Double Ammo Load, C4 | mp73_terror2 (`alg_ter03`) | Spas 12 / DE .50 / M67, HE, Double Ammo Load |
| 3 | mp73_seal3 (`seal_D_des_flak`) | HK5 / Mark 23 / M67, HE, C4 | mp73_terror3 (`alg_ter02`) | F90 / F57 / M67, HE, Double Ammo Load |
| 4 | mp73_seal4 (`SAS_01`) | SA-80 A2 / P228 / M67, Claymore, C4 | mp73_terror4 (`alg_officer`) | 552SD / DE .50 / M67, PMN Mine, Double Ammo Load |
### MP81 Chain Reaction (SUPPRESSION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp81_seal1 (`seal_A_scuba`) | M4A1 / Mark 23 / M67, AN-M8, Double Ammo Load | mp81_terror1 (`rus_snowter01`) | 552 / M9 / M67, HE, Double Ammo Load |
| 2 | mp81_seal2 (`seal_E_scuba`) | 870 / Mark 23 / M67, AN-M8, Double Ammo Load | mp81_terror2 (`rus_snowter03`) | Spas 12 / DE .50 / M67, HE, Double Ammo Load |
| 3 | mp81_seal3 (`Spetsnaz`) | KBP OTs-14 Groza / SR-1 Gyurza / M67, HE, Double Ammo Load | mp81_terror3 (`rus_ter01`) | F90 / F57 / M67, HE, Double Ammo Load |
| 4 | mp81_seal4 (`rus_specialist`) | AK-105 / SR-1 Gyurza / M67, Claymore, Double Ammo Load | mp81_terror4 (`rus_Valeska`) | Steyr Aug / Model 18 / M67, PMN Mine, Double Ammo Load |
### MP82 Guidance (ESCORT) -- escortees: mp_vip1 (`rus_escort01`), mp_vip2 (`rus_escort03`), mp_vip3 (`rus_escort03`)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp82_seal1 (`seal_A_arc`) | M4A1 / Mark 23 / M67, AN-M8, C4 | mp82_terror1 (`rus_snowter01`) | 552 / M9 / M67, PMN Mine, Double Ammo Load |
| 2 | mp82_seal2 (`seal_E_arctic`) | 870 / Mark 23 / M67, Double Ammo Load, C4 | mp82_terror2 (`rus_snowter03`) | Spas 12 / DE .50 / M67, HE, Double Ammo Load |
| 3 | mp82_seal3 (`Spetsnaz`) | KBP OTs-14 Groza / SR-1 Gyurza / M67, HE, C4 | mp82_terror3 (`rus_ter01`) | F90 / F57 / M67, HE, Double Ammo Load |
| 4 | mp82_seal4 (`rus_specialist`) | AK-105 / SR-1 Gyurza / M67, Claymore, C4 | mp82_terror4 (`rus_Valeska`) | Steyr Aug / Model 18 / M67, PMN Mine, Double Ammo Load |
### MP83 Requiem (DEMOLITION)
| slot | SEAL type (`model`) | SEAL kit: primary / secondary / equipment | Terrorist type (`model`) | Terrorist kit |
|---|---|---|---|---|
| 1 | mp83_seal1 (`seal_A_arc`) | M4A1 / Mark 23 / M67, AN-M8, C4 | mp83_terror1 (`rus_snowter01`) | 552 / M9 / M67, PMN Mine, C4 |
| 2 | mp83_seal2 (`seal_E_arctic`) | 870 / Mark 23 / M67, Double Ammo Load, C4 | mp83_terror2 (`rus_snowter03`) | Spas 12 / DE .50 / M67, Double Ammo Load, C4 |
| 3 | mp83_seal3 (`Spetsnaz`) | KBP OTs-14 Groza / SR-1 Gyurza / M67, HE, C4 | mp83_terror3 (`rus_ter01`) | F90 / F57 / M67, HE, C4 |
| 4 | mp83_seal4 (`rus_specialist`) | AK-105 / SR-1 Gyurza / M67, Claymore, C4 | mp83_terror4 (`rus_Valeska`) | Steyr Aug / Model 18 / M67, PMN Mine, C4 |

## 15. The original's network authority (who decided hits)

| function | role | mode |
|---|---|---|
| `FUN_005abbc0` | round hits actor -> part; in MP only for rounds flagged local (`proj+4` bit 2) | both; MP guard L464698 |
| `FUN_005a5a80` L461552 | MP: sends `FUN_005a1ff0` -> `FUN_002bbda0` msg 0x40 (dmg byte, piercing x20, shooter, victim, part 4 bits); applies locally only if victim is local | MP |
| `FUN_005a1b80` L459488 (from L160838) | receiver: applies the message's damage (pellets for shotguns) | MP |
| `FUN_002be150` L162326-162346 | receiver of part-health sync (6 bytes /255) | MP |
| `FUN_005ac070`, `FUN_005ac1f0` | explosion / fall damage, victim-local | both |
| `FUN_00592560`, `FUN_00598b90`, `FUN_00599b60`, `FUN_002b8100`, `FUN_002b7ee0`, `FUN_001f97b0` | MP death wait, respawn, spawn pick, prompt | MP respawn |
| `FUN_005994a0` L455401 | SP restart at a checkpoint | SP |
| `FUN_005a0950` TEAMMATE_* death lists, `FUN_005a33b0` groans | | SP |

Bullets are resolved on the shooter's console and sent as a damage message; explosions and falls on the victim's;
score and death counts on the local player's own console (§8). For the server: compute §1.1 once on the server, keep
`(part, damage, piercing)` as the message, apply §1.4 and §3 there, and broadcast part health; this replaces the
shooter/victim split above.

## 16. Placeholders

Neither note could read `.data` (no ELF). Deduplicated from both notes. A name marked *note only* is a gap in the
research that no code carries; the others are constants in the viewer or the server (`tools/test/placeholderLedger.test.ts`
holds the two lists in step).

| name | stands for / searched | status |
|---|---|---|
| `RESPAWN_POINT_PLACEHOLDER` (91b) | where a respawned player is placed; searched `FUN_00598b90`, `FUN_00599b60` (copies the old matrix), strings "respawn", "respawn_setup" (0x65b0e8, an AI script key), "on_respawn" (AI); `PlayerStart`/`spectator` readers not traced | resolved by 91a: `FUN_002b7ee0` farthest-from-nearest-enemy on flag-bit-4 `AIMAPS.MPS` records (§4.2) |
| `FRIENDLY_FIRE_DEFAULT_PLACEHOLDER` (91a) | host-menu default; searched writers of `0x3f2860`/`0x3f5940`/`0x3f6230`/`0x3f1220` (only copies from the settings struct, `FUN_002e34d0` L197221) | resolved by 91b: the create-game screen reads "Friendly Fire is disabled." (`A_49_creategame`) |
| `RESPAWN_OPTION_DEFAULT_PLACEHOLDER` (91a) | as above for respawn | resolved by 91b: "Respawn is disabled." (`A_49`, UIMnLOC 249-250) |
| `RESPAWN_WAIT_CAMERA_PLACEHOLDER` (91a) | camera during the respawn wait (no call in `FUN_005979a0`) | resolved 2026-09-29: the death camera, `FUN_00297a30` (141072-141290) set up by `FUN_002980d0` (141292-141376) when the player's actor reaches state 8 (`FUN_00297410` 140900-140913). Network game: mode 3 with a killer (`actor+0xfc4`), the orbit swinging the eye to the body's far side from the killer at `1.30875 x sin` rad/s (141213-141214), the eye eased to 20 up and pushed x 2.05 while under 56 across (141282-141286), the look blending to the killer over 1 s (141051-141066); mode 6 with none (suicide, fall), the orbit turning at 0.8725 rad/s (141217); the tilt clamped to [-1, -0.2] rad for the dead (141242-141252); reset by `FUN_00299150` (141652-141662). Viewer: `packages/viewer/src/deathCamera.ts` |
| `DEATH_ORBIT_EULER_READING` (2026-09-29) | `FUN_003083c0(m, (tilt, yaw, 0))`'s rotation order, not read | reading: the tilt about x, then the turn about y; with it the mode-3 formula's sign brings the eye to the killer's far side |
| `DEATH_STICK_TILT_READING` (2026-11-09, DEATHCAM-MANUAL) | what drives the death camera's state-7 tilt, controller `+0x14` (`FUN_00297a30` D:L141142, D:L141221; the takeover reads it too, `FUN_002980d0` D:L141611-141613): no writer found in the controller code (D:L449000-456000 searched; `FUN_005966a0` hands the pitch to `FUN_00594600` and keeps only the raw pitch axis at `+0x138`) | reading (DEATHCAM-MANUAL's review PASS WITH FINDINGS, high, per the merge 25899c6d0): `'pitch axis'` -- the look stick's pitch axis (`LookState.axis[1]`, up positive), tilting the orbit at 2 x the axis a second within the dead's clamp [-1, -0.2]; the other candidate is never written (the dead view only turns). Settled by a full cross-reference of the writes to controller `+0x14`; or a PCSX2 capture (one online game, the default controller config, 60 fps, the pad logged): dead at state 7, the right stick full up for 1 s, then full down for 1 s -- does the view tilt, which way, at what rate, stopping at the clamp (at most 0.8 rad, -0.2 to -1); a memory trace of `DAT_00416210` and controller `+0x14` across it settles it outright (viewer `deathCamera.ts`) |
| `DEATH_STICK_TURN_SIGN_READING` (2026-11-09, DEATHCAM-MANUAL) | the sense of the state-7 turn: `DAT_00416208 += +0x10 x 2 x dt` (D:L141220), `+0x10` the look's turn axis (`FUN_005966a0` D:L453858), the living turn `actor+0x48` (`FUN_00550ef0` D:L418340) | reading (DEATHCAM-MANUAL's review PASS WITH FINDINGS, high, per the merge 25899c6d0): `1` -- the port's left-positive look turn is `+0x10`'s sense, so a right push turns the view right as alive; full push 2 x 1.118 = 2.236 rad/s. Settled by a PCSX2 capture (as above): dead by one's own grenade, hands off (state 6 turns about 0.87 rad/s), then the right stick full right for exactly 1 s and released for 3 s -- expected about 2.24 rad (128 deg) in the stick's sense, then still, no spin resuming; record the direction; a memory trace of `DAT_00416208` and controller `+0x10` across it settles it outright (viewer `deathCamera.ts`) |
| `DEAD_LOOK_READING` (2026-09-29) | the dead's look: the dead's controller `FUN_00592560` (L451642-451730) reads the respawn press (and the cycle bytes) and runs no move or turn | reading: the dead body keeps its facing and the page's look does not turn it (`WalkMode.frame`); the room ticks the corpse with the stick at rest |
| `LIMB_SPILL_SCALE_PLACEHOLDER` / `LIMB_SPILL_PIERCING_PLACEHOLDER` (91a) | `DAT_006508a8` / `DAT_006508b0`, `.data`; read from `socom2_game.elf` at those addresses | resolved (section 20): 0.3 at piercing 10 |
| `FRAGMENT_PART_TABLE_PLACEHOLDER` (91a) | `DAT_006508e0` 6 thresholds, `DAT_006508d0` 6 parts; receiver's copy `DAT_00650900`/`DAT_006508f8`; `.data` | resolved (section 20): head 30 %, body 30 %, each limb 10 % |
| `SHOTGUN_PELLET_RANGE_SQ_PLACEHOLDER` (91a) | `DAT_006508b8` SP, `DAT_006508c0` MP 8 pellets, `DAT_006508c8` MP 4; `.data` | resolved (section 20): read, 2500, 6400, 22500; not used |
| `FRIENDLY_FIRE_ENFORCEMENT_PLACEHOLDER` (*note only*; 91a) | searched `DAT_0044cdb8`/`44cdb8`, team-mask tests (`+200 & +200`) in L455000-466000, `FUN_005abbc0`, `FUN_005a5a80`, `FUN_005a1b80`; reCOM has no friendly-fire code. Next: the net receive of msg 0x40 before `FUN_005a1b80` (L160800-160840) | open |
| `HEAD_NODE_NAMES_PLACEHOLDER` (*note only*; 91a) | strings at 0x65c4f8/0x65c500/0x65c508 under the strings dump's length cut; inferred `hips`, `head`, `neck` from research 78's skeleton | open (inferred) |
| `DEATH_SOUND_IDS_PLACEHOLDER` (*note only*; 91a) | 0x3c/0x3d not mapped to `CHRSND_*` names | resolved (research 179 §8.15; web sprint 25 PF-10, 2026-10-04, a reading pending review): 0x3c `CHRSND_DEATH`, 0x3d `CHRSND_DEATH_QUIET` (`FUN_0053c3a0` D:L405976-405979); the room's `kill` names the cause (`net/deaths.ts` `deathCause`), every page plays the victim character's slot at its body (`deathVoiceSlot`, `GameAudio.onDeath`). No multiplayer character names `CHRSND_DEATH_QUIET`, so a head shot is silent in a match (`FUN_0053b710`'s null slot, D:L405264-405266); and the six Algerian-cast maps' third terrorist (`mp_terror3_alg`, MP6/7/8/71/72/73) names `CHRSND_DEATH .DEATH`, which no bank holds and nothing in `sounds.rdr` files, nor its fallback `DEATH_SOUNDS`, so his death is silent too (`FUN_0053c200` D:L405734-405784; research 81 section 7, 2026-10-05, a reading). The voice gate (PF-10's fix round): every health drop that leaves a body alive plays its `CHRSND_DAMAGE` (`FUN_005a54d0` L461394-461396 -> `FUN_005477a0` L412828-412838 -> `FUN_00597b00`, 0x3b at 1.0), and 0x3b, 0x3c and 0x3d share `FUN_0053b710`'s gate (actor `+0x424` 3.0 s, D:L405268-405290, run down by `FUN_00551ec0` D:L418483-418487): the room keeps it per body (`VOICE_GATE_S`), tells every page the hurt voice (`hurtVoice`, the faller's own page too: the landing plays no voice, research 205 section 2.2) and withholds a death voice within 3 s of one (`voiced: false`). Owed, not traced: another console takes the death's cause from the replicated part, not the victim's -- `FUN_005a5790` passes 3 for the head, 5 for the body, 0 for any other part (D:L461453-461461) -- and arms its gate on those per-part updates; the per-field update order could give a remote page another slot or gate than the room's, which sends every page the victim's |
| `RESPAWN_BUTTON_PLACEHOLDER` (*note only*; 91a) | `FUN_002c64e0(0,pad)` state 1; glyphs 0xa6/0xb7 not decoded | partly: 91b maps pad result 0 to `Action` (X in Default config) |
| `NET_DAMAGE_CLAMP_PLACEHOLDER` (*note only*; 91a) | `FUN_002bd220` bounds `DAT_003de728..750` | open |
| `STUN_EFFECT_PLACEHOLDER`, `RECOVERY_FACTOR_PLACEHOLDER` (*note only*; 91a) | readers of ammo `+0x10` and char `+0x2f8` not traced | open |
| `DOUBLE_AMMO_LOAD_PLACEHOLDER` (*note only*; 91a) | item 194: effect on the kit's magazines not traced | open |
| `MP_PENALTY_PLACEHOLDER` (*note only*; 91a) | `mp_penalty` (0x3f1140) created and zeroed (L149589); game-script use not read | open |
| `SPECTATOR_PAD_PLACEHOLDER` (91b) | buttons behind pad bytes +5, +6, +7, +10; searched `FUN_00295260`, `controller.rdr` (no spectator mappings); help-string glyphs cut | retired 2026-10-06 (web sprint 29, PF-31): the slots read (research 232 s5, `SPECTATOR_RELEASE_READING`), the page's last use gone in wave 4 |
| `NAME_MAXLEN_PLACEHOLDER` (*note only*; 91b) | the name keyboard's own limit; searched UIMnLOC/`UIXLOC`/`UIMPXLOC`, "maxlength" (only `messages.rdr`'s); buffers give 30 (name) and 15 (clan) | open (use 30) |
| `DEFAULT_CHARTYPE_PLACEHOLDER` (91b) | the type a player gets without choosing; searched `FUN_0053b4b0`, `UiCharType` (registered from `mission.rdr` `UiVehicles` online by `FUN_002af8c0`, offline by `FUN_002afa10`: research 95 §6 -- "SP only" was wrong), team slot `+0x3e` (0-7, no link found) | resolved (research 95 R95.5: SEAL 1 / TERRORIST 1; retired in web sprint 5 S2 as `DEFAULT_ARMORY_TYPE`) |
| `MATCH_WIN_COMPARE_PLACEHOLDER` (91b) | the test "round wins >= `mp_half_rounds`" and who sets `mp_game_over`, `mp_score00/08`, `mp_winner`; searched refs of 0x3f0fd8/0x3f0fe8/0x3f0ff8/0x3f0f88 (only reads and resets), "= 8" valve writes, type-5 branches | resolved (section 18.2.2: the MP51 `objectives` script) |
| `SUPPRESSION_ROUND_END_PLACEHOLDER` (91b) | what ends a SUPPRESSION round (elimination, clock) and which side wins on time; `mp_45_sec_clock`, `mp_x_sec_clock` created only (L149578-149586) | resolved (section 18.2.2: the MP51 `objectives` script) |
| `AUTOCOMM_TEXT_PLACEHOLDER` (*note only*; 91b) | text of comms 0x27/0x28/0x44; searched `FUN_005e7f20`; HudCLOC 60555-60561 candidates | resolved (web sprint 25 PF-10, 2026-10-04, a reading pending review): `FUN_005e7960` (D:L498028-498236) takes the text and the sound from the speaker's own character's `multiplayer` list, and no character of `character.rdr` lists 0x27, 0x28 or 0x44 -- `orders.rdr`'s table (`_60555_EnemyKilled_MSG`, `SND_ENEMY_DEAD`) is not that list -- so nothing is posted or played: `KILL_AUTOCOMM_READING` |
| `KILL_AUTOCOMM_READING` (web sprint 25 PF-10: `netPage.ts`) | the auto-comm after a kill (section 10): 0x27 by the killer when the victim is not on the local team, else 0x28 by the victim (`FUN_00547860` D:L412893-412909), looked up in the speaker character's `multiplayer` list (`FUN_005e7960`; `FUN_0053bbd0`, the record's `+0x3a0`, copied from its base at D:L406773-406793); with no row the line is empty (0x662798) and its length 0 (`FUN_00199288`, D:L498217) posts nothing | open (a reading: no character lists 0x27 or 0x28, so the page posts the kill line alone; a console frame after a kill would prove it) |
| `GHOST_ROW_PLACEHOLDER` (*note only*; 91b) | that `+0xfd1` (rows hidden from the scoreboard) is the ghost flag; `FUN_0022de60` L80608; `FUN_00223970` L76148 copies `+0xfd1` to `+0xfd2` | open (91a's `+0xd2` bit 0x10000 ghost test is a related but different field) |
| `CONE_WINDOW_PLACEHOLDER` | (not published) | open (a server tolerance) |
| `CONE_SLACK_PX_PLACEHOLDER` | (not published) | open (a server tolerance) |
| `CONE_SWAY_BOX_ADAPTATION` | (not published) | open (a server tolerance) |
| `ROOT_POSE_SLACK_PLACEHOLDER` | (not published) | open (a server tolerance) |
| `RESPAWN_BLOCK_PLACEHOLDER` (`room.ts` `pick`) | **Narrowed by RSP-5, 2026-10-21:** original nonempty respawn lists use the client block, dead enemy bodies and first-record tie/no-enemy rules; all eligible original starts have width one and consume no RNG. Fresh r0004 code/data/implementation reading and review: [research 353](353-r0004-respawn-spawn-picker.md). | open only for missing respawn-data fallback, custom starts below 24 records and native RNG-stream equivalence for larger custom starts; original DME allocation/runtime comparison remains unmeasured |
| `VOTE_BAN_SCOPE_PLACEHOLDER` | how long a removed player is refused: the original refuses a rejoin to "that game" (section 17), with -972 (`FUN_002edba0` D:L190430) on its own ban request (`FUN_002f95f0` D:L197800-197804) | the port's side isn't published |
| `DEATH_NAME_PLACEHOLDER` (`net/deaths.ts`) | four `damanim.rdr` names with no clip of their own name -- "Die", "Death02", "Crawl death01", "Crawl death02"; searched `MOTION_P.ZAR`'s keys | retired 2026-10-05 (web sprint 28, PF-21): `animset.rdr`'s `GLOBAL` names them -- Die `death_stand_chest01`, Death02 `_chest02`, Crawl death01 `death_stand_groin02`, Crawl death02 `death_stand_groin01`: the order read here had the crawls swapped (research 179 §11.2, research 217 §4) |
| `HIT_VOLUMES_PLACEHOLDER` (`net/hitVolumes.ts` `placeholderVolumes`) | the hit volumes without a skeleton: the game hits the skeleton node the round meets (`FUN_005abbc0`, section 1.3) | fallback only: hand-laid capsules on the stances' heights, used when a map's skeleton did not load; `skeletonVolumes` poses the SEAL's own skeleton otherwise |
| `SPINELO_RADIUS_PLACEHOLDER` (`net/hitVolumes.ts`) | `spinelo`'s capsule radius: its `nparams` bbox is empty (it moves no vertex most; research 78 section 3), so none is measured | retired 2026-11-10 (BONE-BOXES, research 217 §3.6b): the hit volume is the bone's box, `spinelo`'s an empty one nothing enters; was open (2.0, between the hips' 1.65 and `spinehi`'s 2.1) |
| `QUEUE_TEXT_PLACEHOLDER` (`netPage.ts` `queueLine`) | the words for a spectator's place in line: the game has no queue (its 17th joiner is refused, section 7) | open (the viewer's words, in the game's message style) |
| `BODY_FADE_PLACEHOLDER` (`remotePlayers.ts`) | a dead body's fade (alpha 0.1 a second, `FUN_00552780`): the skinned material has no opacity yet | open (drawn whole, hidden at 10 s, when the fade would end) |
| `RADIO_MENU_PLACEHOLDER` (`netPage.ts`) | the radio menu's own look (TEAMMATES > a player > "VOTE RETAIN:REMOVE", section 17) | deferred (sprint 3): K opens the page's list in the message window, with the game's words |
| `CLAYMORE_PLACEHOLDER` (retired in web sprint 4 M7: the room sets the claymore down on a `throw` of it and off by its Detonator's, `room.ts` `placeCharge`/`detonate`) | the claymore in a match (placed, not thrown) | was deferred (sprint 3) |
| `KIT_PLACEHOLDER` (`room.ts` `THROWN`) | the throwables a SEAL carries in a match: the viewer's kit at each record's `capacity`; per-map kits are deferred | retired (web sprint 4, M3/M4): each player's kit is its character type's `default_weapons` (`viewer/src/loadout.ts`, research 94 R94.7), its firearms' records keyed by item id; the throwables' fixed pouch is `POUCH_PLACEHOLDER` (research 94) until M7 |
| `THROW_SLACK_READING` | (not published) | open (a server tolerance) |
| `STANCE_CHANGE_TICKS_PLACEHOLDER` (launch review, OWNER-3) | ticks after a posture change during which the posed root may be anywhere between the two stances' (60); the change clips' lengths are not read into the server | retired 2026-10-06 (web sprint 30, PF-37; research 236 s2, 179 L695-710): `stanceChangeTicks(from, to)`, the transition's clip in ticks -- 37 / 51 / 57 |
| `START_REACH_PLACEHOLDER` | (not published) | open (a server tolerance) |
| `CHARGE_HAND_HEIGHT_PLACEHOLDER` | (not published) | open (a server tolerance) |
| `SPAWN_FADE_IN_SPAWNS_PLACEHOLDER` (2026-12-16, the respawn gate's review, finding 3: `room.ts` `spawn`) | which spawns start the 0.25 s fade-in, so a kill inside it fades from under 1 (section 4.1, "When a spawn fades in", "The port assumes the fade-in at every spawn"): read, pending review, for a respawn after the press and the start of round 2 or later (`FUN_0059e690`'s one rebuild call D4:L496177; the rebuild's fade-in `FUN_0059f660` D4:L496708-496726); not read for round 1's bodies (the level's init, no rebuild: `FUN_002a7d40` D:L50946, LATER 274) nor for the waiting room's rebuild in place (`rebuildWaiting`, the return to the waiting room) | open ('every spawn': the port starts the fade-in at every `spawn`, those two included; no behaviour of its own). Settled by a source read of the level init's writes of the node's alpha (+0x9c), or a capture on the two-console rig of a body's alpha over the first second after round 1's start, a later round's start and a respawn (section 4.1, Open (b)) |

## 17. The kicks: the vote to remove, and no idle kick (research 91c, 2026-09-29)


Written 2026-09-29. Read-only research for the owner's request "a full team vote to kick option pairing the original". Sources: `analysis/socom2_game.elf.decomp.c` (cited `FUN_x Lnnn`, `Lnnn` = its line; strings by address, e.g. `0x3f26c0`), `.strings.txt`, the disc's `RUN/READERC.ZAR` (`UIMnLOC`/`HudCLOC` entries cited by their `_NNN_` index, as research 91 does), reCOM (`recom/`, SOCOM 1 code and SOCOM 1 disc data) where the decompilation is silent, and the console frames `parity/s4_pcsx2/`. Paths are relative to the handoff root ``.

Vocabulary. **Lobby record** = one of the 24 per-slot records at `DAT_004414c4[slot*2]` (slot = `+0xfc8`); `+0x0` team word (`0x40000001` / `0x80000100`, which is SEALs depends on `DAT_004412d8`; spectators have bit `0x10000`), `+0x4` account id, `+0x48` "this slot voted to remove ME", `+0x49` "I voted to remove this slot", `+0x4a` "this slot voted to eject the spectators". `DAT_00441448`/`DAT_00441450` = the two team head counts, recomputed by `FUN_002c4500` L165605. Host = `DAT_0045a0c0`, online = `DAT_0045a0c1`. **TCM** = the in-game tactical command (radio) menu, `TCM.tif` (research 87).

### Verdict in one paragraph

SOCOM II has a **per-player, team-only, strict-majority vote to remove** ("VOTE RETAIN:REMOVE") and a separate **vote to eject all spectators** ("VOTE ALL", > 60% of players). Neither is a "full team" (unanimous) vote. Any team member, living or dead (*2026-10-17, AD-10, research 227 §2.9: no life test on the vote's path; was "Any living team member"*), opens the in-game TCM, TEAMMATES > PLAYER n > toggles his vote on one teammate; the vote is a standing toggle (no timer, no cooldown, no "vote started" prompt, no yes/no poll). Each vote is sent only to the target's console, which keeps the tally itself, prints "Voting: You have %d votes against you." and tests `votes > teamSize/2`. The removal itself ("YOU HAVE BEEN KICKED FROM THIS GAME", then back to SOCOM II Online) and the rejoin ban ("You have been banned from that game") are in the disc's data and the Medius error path, but the round-end step that applies the kick is script-side and only visible in SOCOM 1's copy of the same script (believed, not shown for SOCOM II). No host-only kick was found. No idle/AFK kick exists.

### 1. Vote-kick (players voting a player out)

| rule | value | citation |
|---|---|---|
| exists | yes, in-game only (TCM), online player mode | `FUN_00232bc0` L83283 (mode 1 menu, L83575-83640); mode chosen at L57441-57448 (0 SP, 1 online player, 2 online spectator = RADIO only) |
| who may vote | any online player who is not a spectator (spectator TCM has only RADIO; mode 2 L83641-83644) | L57441-57446 (`FUN_002c2fa0` = local is spectator -> mode 2) |
| who can be voted on | only **teammates**: PLAYER 1..8 enumerates other actors of type 2 whose team flags `+200` overlap the voter's, not flag `0x20000`, not spectators | `FUN_0022f5b0` L81442-81473; label = teammate name `+0x14`, `FUN_0022f6e0` L81475-81509 |
| how a vote is cast | toggle: local `+0x49` flipped, "Voter" packet (slot, 1 byte on/off) sent **only to the target's console** | `FUN_0022f3c0` L81354-81373; `FUN_002ba140` L159785-159800 (msg `DAT_00440e80`, name "Voter" `0x3f2420`, registered L159131) |
| toggle label | "VOTE REMOVE" (`0x3e5ce0`) when not yet voted, "VOTE RETAIN" (`0x3e5cd0`) when voted | `FUN_0022f440` L81375-81396 |
| menu entry text | "VOTE RETAIN:REMOVE" `0x3e6370`, help "Vote to Retain or Remove the selected player" `0x3e6390`; sibling "MUTE ON:OFF" `0x3e63c0` | L83616-83631; handlers L83803 |
| TCM category (data) | "Vote" / "Vote people on and off your team"; command "OFF/Back ON" `CMD_MP_VOTE_OFF` "Vote a player out of the game" (MP_ONLY) | `READERC.ZAR` command table; SOCOM 1 same in `recom/data/s1/common/zrdr/orders.rdr` L40, L225-227; id 0x25 `FUN_0058ed60` L449779-449788 |
| HUD texts for it | HudCLOC 60536 "ON", 60537 "OFF", 60538 "RESCIND VOTE AGAINST THIS PLAYER", 60539 "VOTE THIS PLAYER OUT" | `READERC.ZAR` HudCLOC (no decomp reference found) |
| who counts | the **target's** console: sets `record[voter].+0x48`, counts all set flags | `FUN_002ba040` L159747-159781 (`FUN_002c3a20` L165161, `FUN_002c3920` L165087) |
| message to the target | "Voting: You have %d votes against you." `0x3f26c0` *(the leading space dropped 2026-10-10: the ELF string has none, research 263 §5.2)*, in the message window | L159765-159766 |
| threshold | **strict majority of the target's own team, target included**: `votes > sameTeamCount / 2.0` (8-man team: 5; 6: 4; 4: 3; 3: 2; 2: never, since the one teammate is 1 vote, not > 1) | `FUN_002c3550` L164913-165085 (both team branches identical) |
| "full team" / unanimous | **no** -- strict majority only | same |
| after each vote | target broadcasts "Alert" {1, votesBefore, votesAfter}; receivers, when before == after, store the target's account id + code 2 in `DAT_0044fb48`/`DAT_0044fb50` (the stats-report block, cleared by `FUN_002fab80` L198556) -- purpose not proven | L159770-159780 (`DAT_00440eb8`); `FUN_002b98b0` L159438; `FUN_002f9690` L197811 |
| duration / expiry | none: the vote is a standing flag until the voter toggles it or leaves (a joining slot's `+0x48`/`+0x49` are cleared) | `FUN_002c5830` L166356-166377 |
| cooldown | none found | -- |
| "a vote has started" prompt, yes/no poll | none: no broadcast of a vote to the team, only the target is told | strings search (§4) |
| when the kick applies | **believed**: at the round-end screen, script `HaveBeenBannedFromGame` -> `BanSelfFromGame` -> `dlgNetBanned.rdr` (the victim removes himself); the pass test `FUN_002c3550` is the only no-argument bool of this shape. Its one visible call (L159767) discards the result, so the script table (in `.data`) is the likely caller. *(2026-10-10: read since -- SOCOM II's own ROUND COMPLETE and GAME COMPLETE run the test at their start, FINAL ROUND none: research 179 §6.2; the room follows it, research 263 §5.2.)* | reCOM (SOCOM 1 disc data) `recom/data/s1/common/dialog/dlgMultiplayerRound.rdr` L2209-2250 (`ExitOnStart`), `dlgMultiplayerFinalReally.rdr` L3036-3043; strings "HaveBeenBannedFromGame" `0x3edcf0`, "BanSelfFromGame" `0x3edd50` |
| kicked player's screen | UIMnLOC 539 "YOU HAVE BEEN KICKED FROM THIS GAME", 541 "ABORTING MISSION", 540 "RETURNING TO SOCOM II ONLINE..."; disconnects, waits 4 s, back to the lobby (TRIANGLE skips) | `READERC.ZAR` UIMnLOC; layout and script: SOCOM 1 `recom/data/s1/common/dialog/dlgNetBanned.rdr` (DisconnectFromGameServer, WAIT 4, SWITCHMENU dlgWorldOfSOCOM) |
| rejoin | refused by the server: JoinGame error -972 (`MediusPlayerBanned`) -> event "MP_BANNED_FROM_GAME" -> UIMnLOC 443 "You have been banned from that game. Please choose another. CONTINUE." (444 "BANNED") | `FUN_002edba0` L190405-190433; error names L194432-194433 (`0x3f5320`); `0x3f4880`, `0x3e2410` dialog events L50400, L54576 |
| other teams see | nothing specific (no kill-feed style line found for a kick) | -- |
| host direct kick | **none found**: no kick/remove entry in the game lobby (host frame shows ARMORY / SWITCH TEAMS / READY only), no host-only UI, no kick string | frames `A_54_gamelobby2.png` (host), `B_44_joined.png`; strings search |

### 1.1 Spectator eject vote ("VOTE ALL")

| rule | value | citation |
|---|---|---|
| menu | TCM SPECTATORS (`0x3e63e0` "Spectator controls") > "VOTE ALL ON:OFF" `0x3e6410` "Vote to Retain or Remove all players"; shown only while a spectator is present; labels "VOTE ALL REMOVE" `0x3e5cc0` / "VOTE ALL RETAIN" `0x3e5cb0` | L83632-83633; `FUN_0022f210` L81282-81310; handlers L83805 |
| cast | toggle `DAT_00412ff8`; "Spec Vote" (`0x3f2428`, `DAT_00440e88`) broadcast to all and applied locally | `FUN_0022f0f0` L81252-81280; `FUN_002b9b60` L159557-159570; registered L159135 |
| texts | " %s voting against spectators: %d votes against." `0x3f25e0`; " %s voting for spectators: %d votes against." `0x3f2620` | `FUN_002b9bd0` L159575-159596 |
| threshold (host decides) | votes > 0.6 x (SEALs + Terrorists) | `FUN_002c2e30` L164516-164544 |
| effect | host broadcasts "Reject" (`0x3f23b8`, `DAT_00440e90`); all print "Spectators EJECTED from this game." `0x3f2650`; `MaxSpectatorsValve` (`0x3f2680`) set to 0 (no new spectators; join then fails "Too many spectators" `0x3f24b0`); each spectator gets `dlgNetBanned.rdr` (`0x3f26a0`) | L159598-159612; `FUN_002b9d80` L159617-159635 |

### 2. Idle / inactivity kick

| item | value | citation |
|---|---|---|
| AFK / no-input kick | **none found** | strings and READERC search (§4) |
| "CHRSND_PLAYER_IDLE" `0x65bd20` | an idle chatter sound id, not a timer | strings |
| "inactive" `0x65f9f0` | animation/object flag name, `FUN_0032f0d0` lookup L485174 | -- |
| lobby ready auto-start | when >= 80% of players are ready (both teams non-empty) "MP_EIGHTY_READY" `0x3f2a40` fires; valves `mp_45_sec_clock` `0x3f1110` / `mp_x_sec_clock` `0x3f1120` (game `+0x30`/`+0x34`, L149578-149586); frame: "The READY button will be available in 30 seconds" | `FUN_002c40c0` L165503-165507; frame `A_53_gamelobby.png` |
| abandoned game | a player leaving with < 3 left, or host with only spectators left: `dlgNetAbandoned.rdr` ("ABANDONED") | `FUN_002bc530` L161130-161140; `FUN_002c4500` L165673-165677 |
| between-round screen timeout | SOCOM 1: 90 s on the round/final screen -> `dlgNetError.rdr` (network stall guard, not idle) | reCOM `dlgMultiplayerRound.rdr` L2277-2285 |
| network timeouts | UIMnLOC 440 "Timeout Failure"; DNAS -617; "MediusErrorSessionInactive" `0x668268` (server session) | READERC; strings |

### 3. The UI

| item | value | citation |
|---|---|---|
| where | in-game TCM (tactical command / radio menu), not the pause menu or the game lobby | `FUN_00232bc0` L83575-83644; builder `FUN_002344e0` L83717-83806 |
| online-player TCM tree | TACTICAL ORDERS, TAUNTS, RADIO (ACTIVE CHANNEL, RADIO ONOFF), **TEAMMATES** (Teammate controls) > PLAYER 1..8 (named) > VOTE RETAIN:REMOVE, MUTE ON:OFF; **SPECTATORS** > VOTE ALL ON:OFF; MESSAGES (CUSTOM MSG 1-5) | strings `0x3e5dd0`-`0x3e6550`; L83575-83639 |
| spectator TCM | RADIO only | L83641-83644 |
| gate | the TCM opens online for any actor (`FUN_002359a0` D:L84284-84298); each root by its own enable: TAUNTS and RADIO for a living actor or an online spectator, TACTICAL ORDERS and MESSAGES for a living actor, TEAMMATES and SPECTATORS by their rows -- the vote and VOTE ALL have no life test *(2026-10-17, AD-10, research 227 §2.9)*. Was: "TCM items need the player alive (`+0xe1` bit 4) and not a spectator", which misread `FUN_0022f810` (its spectator half enables) as the TCM's gate | `FUN_0022f810` D:L81519-81527 (NODEACTION ROOT, TAUNTS, RADIO: D:L83757, D:L83774, D:L83787); `FUN_002301e0` D:L81879-81883; the vote `FUN_0022f440` D:L81384-81396, `FUN_0022f3c0` D:L81363-81370, `FUN_002ba040` D:L159762-159767; VOTE ALL `FUN_0022f0f0` D:L81263-81277, `FUN_0022f210` D:L81293-81313; the send `FUN_0030cef0` untraced |
| feedback | right-side value text of the entry ("VOTE REMOVE"/"VOTE RETAIN"), target's message-window line | L81375-81396; L159765 |

### 4. Placeholders (not found)

- **The SOCOM II round-end kick script.** The SOCOM II dialog `.rdr` scripts are not in the handoff (only `READERC.ZAR`); the kick-at-round-end flow is from SOCOM 1's `dlgMultiplayerRound.rdr`. The UI command table that binds "HaveBeenBannedFromGame"/"BanSelfFromGame" to code is in `.data` (no ELF); grep of `0x3edcf0`/`0x3edd50` in the decomp: no hits.
- **What `BanSelfFromGame` sends** (a Medius ban-list call is implied by error -972 on rejoin; the request itself not found). Whether the ban lasts for the game's life: assumed.
- **Purpose of the "Alert" {1, before, after} broadcast** and `DAT_0044fb48/50` (account id, code 2): not traced.
- **HudCLOC 60536-60539** users: no decomp reference (`0xec78`-`0xec7b` grep empty); likely the SOCOM 1-style TCM command text.
- **Threshold when a team shrinks mid-vote**: recomputed from the live team count each vote (`FUN_002c3550`), not re-checked on leave.
- Searched: strings `kick`, `vote`, `Vote`, `VOTE`, `boot`, `ban`, `banned`, `remove`, `eject`, `expel`, `reject`, `majority`, `idle`, `inactive`, `timeout`, `timed`, `afk`, `away`, `heartbeat`, `abandon`, `seconds`, `ready` in `.strings.txt` and `READERC.ZAR`; decomp references of every hit; reCOM `src/` (`zseal.h` L672-675 has `m_vote_tally`, `m_voted_against`, `m_local_voted_against`, unused) and `data/s1`; frames A_44-A_55, B_41-B_44 (no pause-menu frame exists in `s4_pcsx2`).

### 5. For the recreation (owner's "full team vote")

The original is a strict team majority, target included, with no poll and no timer. "Full team" would be a deviation: unanimous = every other teammate (`votes == sameTeamCount - 1`). Pairing the original means: teammates-only, standing toggle per voter, tally shown to the target, pass at `votes > teamSize/2`, applied at round end, kicked player sees UIMnLOC 539/541/540 and is refused on rejoin with UIMnLOC 443. The spectator eject (> 60% of players, MaxSpectators -> 0) is a separate feature.

## 18. The round's flow and its screens (research 91d, 2026-09-29)

*2026-11-22, L203 (proven; the port changed):* for the RESPAWN round the time-out is now the original MEASURED, not the
15 + 1 s reading of the scripts' waits below: ATLAS's capture of r0004 (`agent/spc-atlas` f177434599,
`socomlegacy/docs/atlas/captures/mp5-mp64-runs5-7-r0004.md` run 5, reviewed PASS WITH FINDINGS) shows `mp_timer` clearing at
the first update with under 1000 ms left (~0.995 s before the deadline, the HUD at 0:00 in that update) and `mp_winner`
14.963 s after the clear (453 updates; the deadline + ~13.97 s). The port: `packages/match/src/room.ts`
`RESPAWN_EXPIRY_LEFT_S`, `RESPAWN_WINNER_AFTER_EXPIRY_S`. Caveat (the record's review, F2): the mode logged, not asserted;
one player at 0-0, so a time-out with both sides scoring was not run. The classic round's time-out is unchanged. Units (the re-review's N3): the expiry is read on the timer's ms word, the hold on the clock word -- the same interval reads 14,982 timer ms, 14.963 clock s; the 19 ms between is one port tick, inside the test's tolerance. Research
350 and 223 still state the 15 + 1 s figure for this path: a follow-up to re-file them.


Read-only research, 2026-09-29. It builds on research 87 (§1 HUD, §8 round start, §12 scoreboard, §14 message window)
and 91 (§9 round and match) and does not repeat them.

**Sources**
- The decompilation `analysis/socom2_game.elf.decomp.c`, cited as `FUN_x Lnnn`.
- Strings, cited by address from `socom2_game.elf.strings.txt`.
- The disc's zAnim command archives:
  - `RUN/MPZANIM.ZAR`, the round-end and final screens' scripts. This file was not opened before (README l.490).
  - Each map's `MZANIM.ZAR` inside `MPxx.ZDB`, whose animation `objectives` is the round's game logic.
- The locale tables in `READERC.ZAR`: `UIMPXLOC.rdr`, `mp51LOC.rdr`.
- reCOM's SOCOM 1 dialog `.rdr` files, used only for layout, which the SOCOM II disc subset lacks.
- The console frames in `parity/s4_pcsx2/`.

**How the zAnim streams were read**
- The reader is `@s2u/scene` `parseAnimSets`, run with tsx from the scratchpad. The repo is unchanged.
- The command numbers follow `ZANIM_COMMAND_NAMES` (research 89): 2 IF, 3 ELSEIF, 4 ELSE, 5 ENDIF, 15 WAIT, 30 SOUND,
  39 WHILE, 40 END_WHILE, 43 EXPRESSION, 44 BREAK, 45 CALL_ANIMATION, 46 STOP_ANIMATION, 50 CALL_SEQUENCE,
  51 STOP_SEQUENCE, 55 MESSAGE, 61 VALVE.
- Set 1, command 1 is `ui::UI_COMMAND`. Its code `0xe9` sets a caption: node ref, name index, locale id.
- VALVE's operations: 1 `!=`, 2 `==`, 3 `>`, 4 `<`, 5 `>=`, 0xb set, 0xc add. The flag 0x200 marks a valve given by
  name, and 0x1a00 an operand that is itself a valve.
- A sequence word of 0x102 means it runs at start; 0x104 means it runs only when called.
- In the citations below, "MP51 `objectives`/`seq`" is the animation `objectives` in `MP51.ZDB:MZANIM.ZAR`. The same
  eleven sequences are in the `objectives` of MP2, MP5, MP8, MP64 and MP81, checked for `success2` and
  `mission_timer2`. Only their name indices and raw texts differ: MP2 says "TIME HAS EXPIRED" where MP51 uses locale
  5108.

---

### 1. The round clock

| item | value | citation |
|---|---|---|
| where | Info box, the timer line: pen (500, 433), scale 0.9, over the mirrored `newweapnbkrnd.tif` strip x 488-622, y 418-438 | research 87 §1.10-1.11; frame `A_ready259` / `B_ready259` ("02:07") |
| format | `"%02d:%02d"` (`0x3e3088`) = minutes, seconds: **MM:SS** with a leading zero ("05:59", "02:07") | `FUN_001f6b60` L56002; frames |
| font / colour | the HUD font `font_text_01` / `arialblack` (`0x3e3490`, `0x3e34b8`); the HUD text colour (128, 128, 128) at alpha 80 | research 87 §1, §3 |
| source | online: `FUN_002a6ad0(0x4364e0)` = net block `+0xec` (remaining ms) x 0.001, floored to whole seconds (L148973-148993); offline: the float `+0xe8` | L148980-148990 |
| when it counts | every tick, `FUN_002aa490` L151090-151109: elapsed = now - start (`+0xe4`), **remaining `+0xec` = round length `+0xe0` - elapsed**, floored at 0. *Disagreement (2026-10-11, research 270 §4): the desktop's runtime reads `+0xe0` (`DAT_004365c0`) as a counter from 0 at the round's start, not the length; a re-read of `FUN_002aa490` D:L151090-151109 settles it (ROUND_EPOCH_PLACEHOLDER, research 101 §5 L482).* The round length is `mp_max_round_time` x 60 x 1000 ms (research 91 §9). It counts from the round's start: on `A_ready021` the first in-round frame already reads 05:59 | L151100-151109; frames `A_ready021` (05:59), `A_ready259` (02:07) |
| redraw | only when the seconds change (`% 60` against `DAT_00408f88`) | L56000-56003 |
| visibility | shown or hidden through the box's vtable +0x18 / +0x1c by the local player's alive bit (`+0xe1` bit 4) and the online flag `DAT_0045a0c1` (L56004-56015); hidden while the scoreboard is up (research 87 §12). A negative clock offline draws string `0x3e3070` (under the dump's length cut) | L56004-56020 |
| at zero | the master zeroes the valve `mp_timer` (net `+0xf8`, created at 1: `FUN_002a6c50` L149063-149064). This is the event the map's script waits for (§2). **The clock stops at 00:00**, and the round goes on for the script's hold | L151110-151121 |
| warning (last 30/45 s) | **none.** `FUN_001f6b60` changes no colour and plays no sound; no string or sound id names a round-time warning. `mp_45_sec_clock` / `mp_x_sec_clock` are **lobby** clocks, not round clocks: the 45-second "force launch" wait and the 10-second launch countdown (SOCOM 1 `dlgGameLobby.rdr` `Watch45SecClock`, `CountDown`; SOCOM II `MPZANIM.ZAR` `return_to_gamelobby` sets `mp_x_sec_clock = 11`); created at `FUN_002a7560` L149578-149586 | this section |
| lobby countdown seen | the READY button turns to "NOT READY 5", then 4, then the screen fades to black | `A_ready006`, `A_ready007`, `A_ready008` |

### 2. The round's end in SUPPRESSION

### 2.1 What ends it: the map's `objectives` script (MP51 `MZANIM.ZAR`)

| case | trigger | what happens, in order | citation |
|---|---|---|---|
| RESPAWN on (`Respawn` == 1) | at start, the sequence `respawn` stops `start` and `mission_timer` and calls `start2` and `mission_timer2` | **Elimination does not end the round**: `start2` has no elimination loop | MP51 `objectives` seq `respawn` (offset 0) |
| respawn: time | `mission_timer2`: WAIT 5, then WHILE `mp_timer != 0` | 1. MESSAGE locale **5108 "TIME EXPIRED"** at scale 0.9 in the main message window, with the sound `MUS_MP_SEAL_WIN_ALB` (name 0x1e).<br>2. **WAIT 15 s** (the world keeps running).<br>3. CALL `success2` | seq `mission_timer2` (offset 2432) |
| respawn: result | `success2` | 1. `round_count` += 1.<br>2. **IF `seals_team_score` > `terrs_team_score`**: `mp_winner` = 0 and `mp_score00` = 1.<br>3. **ELSEIF <**: `mp_winner` = 8 and `mp_score08` = 1.<br>4. **ELSEIF ==**: `mp_winner` = 0x63 (99, draw).<br>5. Then **`mp_game_over` = 1 unconditionally**, WAIT 1 s, `mission_complete` = 1.<br>*[2026-10-15, sprint 40 AD-0 (the research reconciliation's C01 / C62): was "`mp_score00` += 1" and "`mp_score08` += 1". The two score steps at the sequence's offsets 2840 and 2896 are operation 11 with operand 1, an assignment, where `round_count`'s at 2784 is operation 12, the increment; the operations as `FUN_00353fd0` executes them, D:L252215-252238 (the reconciliation's chunk 01, re-read independently in its chunk 08)]* | seq `success2` (offset 2756) |
| respawn off: elimination | `start`, after WAIT 5 and WAIT 10: WHILE `mission_complete` == 0 AND `mission_failure` == 0, test `aiteam_08` == 0 (no living Terrorists) or `aiteam_00` == 0 (no living SEALs) | The side that eliminated the other: `mp_score00` or `mp_score08` += 1, `mp_winner` = 0 or 8.<br>Two messages: locale **5103 "ALL TERRORISTS ELIMINATED"** at 0.7 and **5104 "SEALS VICTORIOUS!"** at 0.9; or **5105 "ALL SEALS ELIMINATED"** at 0.7 and **5106 "TERRORISTS WIN!"** at 0.9.<br>Sound `^PH_0014` / `^PH_0002`, WAIT 2, music `MUS_MP_SEAL_WIN_ALB` / `MUS_MP_TERR_WIN_ALB`.<br>CALL `success` or `failure` by the local team: WAIT **20 s**, `round_count` += 1, CALL `game_over`, WAIT 1, `mission_complete` / `mission_failure` = 1 | seq `start` (offset 428), `success` (2664), `failure` (3004) |
| respawn off: time | `mission_timer`: WAIT 15, WHILE `mp_timer != 0`; then CALL `abort` | `round_count` += 1, `mp_winner` = 99, CALL `game_over`, `mission_timeout` = 1. **A draw: nobody scores.** No message is posted, and there is no hold | seq `mission_timer` (2344), `abort` (2580) |
| engine side | `mission_complete` / `failure` / `abort` / `timeout` valves (`0x3f18b0` / `0x3f18d0` / `0x3f18e0` / `0x3f18f0`, game `+0x1a4` .. `+0x1b0`) give states 2 / 3 / 4 / 5 | `FUN_002aa490` L151133-151158 (valves bound at L151844-151851). Online master (`FUN_002a9b30` L150612-150672): the state change arms a **3.0 s** timer (`+0xe4` = now + 3); then it copies `mp_score00` / `mp_score08` / `mp_winner` to net `+0x120` / `+0x124` / `+0x128`, increments `mp_round_count` (`+0x11c`), and sets net state `+0x113` = **6 if `mp_game_over`, else 4**. The scoreboard's team line prints that copy, not the valves, so a held board keeps the old tally until the copy (research 87 s12; the room's `boardWins`; reading, reviewed 2026-11-21, capture owed) | L150612-150672 |

Team score (`seals_team_score` / `terrs_team_score`) = the sum of that team's players' **round** score `+0x5c8` plus a
carried term (`FUN_00544d60` L411238-411306; research 91 §8). A player's score is +2 per enemy kill, -2 per suicide or
team kill (91 §8). **In SUPPRESSION with RESPAWN the team with more points after the 15-second hold that follows 00:00 wins; equal points is a DRAW.** *[2026-10-15, sprint 40 AD-0 (C01): was "at 00:00". `mission_timer2` WAITs 15 s after TIME EXPIRED before `success2` compares the scores (the table above); the winner is stored (`FUN_002a9b30` D:L150614-150672) before the survival bonuses are awarded (`FUN_00223970` D:L76149-76165) -- all six SUPPRESSION maps' `success2`, the reconciliation's chunk 08]*

### 2.2 The placeholders resolved

- **SUPPRESSION_ROUND_END_PLACEHOLDER: resolved.**
  - Respawn on: only the clock ends the round.
    - At 00:00 the post "TIME EXPIRED" appears and the round plays on for 15 s.
    - The winner is the side with the higher team score, compared strictly; equal scores are a draw (`mp_winner` 99).
    - The winner's round count is set to 1 (operation 11; the match ends after this round). *[2026-10-15, sprint 40 AD-0's review: was "goes up by 1".]*
  - Respawn off: elimination ends the round, and the side left alive wins it. A timeout is a draw.
  - Sources: MP51 `objectives` seqs `start2`, `mission_timer2`, `success2`, `start`, `abort`. The match-level
    consequences (a single round, at most one round won) are in §3.
- **MATCH_WIN_COMPARE_PLACEHOLDER: resolved.** MP51 `objectives` seq `game_over` (offset 100) and `game_over2`:
  1. `end_of_round_round_count` = `mp_round_count` + 1.
  2. **IF that count >= `mp_max_rounds`:**
     - IF `mp_score00 == mp_score08`: STOP this sequence. There is no game over, so a tiebreaker round is played.
     - ELSE `mp_game_over` = 1.
  3. **ELSEIF `mp_score00 >= mp_half_rounds` OR `mp_score08 >= mp_half_rounds`:** `mp_game_over` = 1.

  `game_over2` sets `mp_game_over` when `mp_round_count >= mp_max_rounds`. `mp_half_rounds` = (11 + 1) >> 1 = 6
  (`FUN_002a6c50` L149073). The final screen names the winner as **`mp_score00 > mp_score08`** → SEALs, the reverse
  → Terrorists, else nobody (MPZANIM `dlgMultiplayerFinalReally` `CallRoundATie`).
- **Consequence for the owner's mode (the finding that matters most):** with RESPAWN on, `success2` sets `mp_game_over`
  = 1 after the first round.
  - A SUPPRESSION + RESPAWN match on the original is **one timed round of 20 minutes**. Corrected 2026-10-21,
    research 348: CREATE GAME forces `mp_max_round_time = 1200` and `mp_max_rounds = 1` (disc reading); the old
    6-minute/4-10 choice belonged to respawn off.
  - "11 rounds, first to 6" applies only with respawn off.
  - The shared round-start banner formats `mp_max_rounds` (`FUN_001fb420`, research 87 §8, inherited executable
    reading pending fresh review), now supplied as 1 by the dormant port. Its original-runtime appearance still
    awaits a capture comparison; the former 11-round inference contradicted the disc setting.

### 2.3 The texts (exact) and their tables

| text | table / index | used by |
|---|---|---|
| "TIME EXPIRED" (MP2: "TIME HAS EXPIRED", raw) | `mp51LOC` 5108 | respawn time-out, main message window, scale 0.9 |
| "ALL TERRORISTS ELIMINATED" / "SEALS VICTORIOUS!" | `mp51LOC` 5103 / 5104 | respawn off, scales 0.7 / 0.9 |
| "ALL SEALS ELIMINATED" / "TERRORISTS WIN!" | `mp51LOC` 5105 / 5106 | respawn off, scales 0.7 / 0.9 |
| "FRAG AS MANY PEOPLE AS POSSIBLE" | `mp51LOC` 5107 | **unused** by MP51's script: `start2` posts "OBJECTIVE:" / "ELIMINATE THE TERRORISTS" or "ELIMINATE THE SEALS" as raw names 38-40 |
| "ROUND COMPLETE" | `UIMPXLOC` 2133 | round-end screen title |
| "NEXT ROUND" | `UIMPXLOC` 2132 | round-end screen, beside the countdown |
| "WINNER" / "LOSER" / "DRAW" | `UIMPXLOC` 2110 / 2109 / 2104 | the per-team result on the round screen (`DrawRoundS`, `DrawRoundT`) |
| "GO" | `UIMPXLOC` 2111 | end of the round screen's countdown |
| "SEALS" / "TERRORISTS" | `UIMPXLOC` 2101 / 2100 | team headers |
| "SCORE" / "KILLS" / "DEATHS" | `UIMPXLOC` 2106 / 2107 / 2108 | column headers [inferred: the round lists have 3 numeric columns, `FUN_00224210` L76333-76339; their stat offsets are `DAT_003dc7f0..` in `.data`] |
| "FINAL ROUND" / "FINAL TOTALS" / "GAME COMPLETE" | `UIMPXLOC` 2103 / 2102 / 2105 | final screens |
| "SEAL TOTALS" / "TERRORIST TOTALS" / "MVP" / "YOUR STATS" / "HIT %" / "HEAD SHOTS" / "FRIENDLY KILLS" / "SUICIDES" / "SEAL ROUNDS" / "TERRORIST ROUNDS" / "TIME PLAYED" / "PRIMARY OBJECTIVES" / "BONUS OBJECTIVES" | `UIMPXLOC` 2112-2124, 2118-2119 | `dlgMultiplayerFinalReally` |
| "RETURNING TO GAME LOBBY" (+ ". " steps) | `UIMPXLOC` 2125-2131 (SOCOM II shows 2128 "RETURNING TO GAME LOBBY. . .") | `ReturnFlash` (`RTGL` node) |

### 2.4 The round-end screen (`dlgMultiplayerRound.rdr`, scripts in `RUN/MPZANIM.ZAR`)

| item | value | citation |
|---|---|---|
| entered | the MP exit state `CMPExitState` (`FUN_00223970` L75961-76172). It adds each round stat (`+0x58c`..`+0x5ce`) into the match block (`+0x544`..`+0x586`) and scores round bonuses: **+5 to each player of `mp_winner`'s side, +1 to each living player** (L76146-76165). It empties both decal pools (L76084 `FUN_0031c880(DAT_0045c380)`, decomp 219040: `FUN_003bf050(0x4b5030)` temporary -- marks, footprints -- and `FUN_003bf050(0x4b5050)` permanent -- scorches, L219059-219060: at every round end, not only at teardown; the page clears on the next `roundStart` and on `abandoned`, `newRound`), clears the three message windows (L76085-76087), loads `readerx.zar` `run/ui` (`0x3e5270`/`0x3e5280`) and `run/mpzanim.zar` (`0x3e5340`), and sets menu `+0x920` = game over | L76060-76117 |
| automatic | **yes.** It is its own screen that replaces the game; it is not the SELECT scoreboard. Research 87 §12 names a console frame `A_rend050` "ROUND COMPLETE" that is not in this handoff | -- |
| content | per team, the round's players: a `LISTBOX` of rows "name" or "[clan] name" (`0x3e53b8`/`0x3e53c0`) and 3 numbers ("%d"). Players are sorted by `FUN_00226060` (`0x225f30`/`0x225e70`). The local player's row is coloured (91, 72, 36) (`0x42b60000`, `0x42900000`, `0x42100000`). Uivars `RoundStatLbContentsSeals` / `Terrs` (`0x3e5290`/`0x3e52b0`), `GameStatLbContents*`, `MvpName`/`MvpLbContents`, `PointsEarned`, `RoundsWonSeals`/`Terrs`/`RoundsWon`, `TimeInRound`/`TimeInGame` as `hh:mm:ss` from the net clock | `FUN_00223680` L75944-75950; `FUN_00224210` L76218-76357; `FUN_00224670` L76359-76466 |
| result caption | `CallRoundATie`. IF `mp_allow_respawn` == 1: `mp_winner` 0 → SEALs "WINNER", Terrorists "LOSER"; 8 → the reverse; 99 → both "DRAW". Then IF `mission_timeout` == 1 → both "DRAW"; ELSEIF winner 0 or 8 as above. (Ref 1 = `DrawRoundT`, ref 2 = `DrawRoundS`.) It also stops all sounds and turns VAG streaming OFF | MPZANIM set `dlgMultiplayerRound.rdr` anim `CallRoundATie` |
| hold | `CountDown`: "10", "9" .. "1" every 0.5 s, then "GO" = **5.0 s**. `ExitOnStart`: WAIT **5.0 s**, then `ReplayMission` (the next round). `TimeoutMonitor`: 90 s → `dlgNetError` | anims `CountDown`, `ExitOnStart`, `TimeoutMonitor` |
| intermission total (respawn off) | elimination → 20 s in the world (the messages and music play) → +1 s → +3 s (engine) → round screen 5 s → reload of the round (`FUN_00223680` state 3/5: every non-ghost player is put back at a round-start slot by `FUN_00598b90(p,0)`, and the team scores are reset by `FUN_002a7d40`). **About 29 s plus the load.** Time-out (draw): the script has no hold, so ~3 s + 5 s | scripts above; L75913-75929 |
| resets between rounds | positions (start slots; respawn games take a random slot in the block, 91 §4), a full default kit (91 §4.3), team scores, the clock (net `+0xe0..+0xf5` reset only at game over, L76135-76144; each round restarts the timer). **The held SELECT board's SCORE / KILLS / DEATHS are match totals**: match `+0x580` + round `+0x5c8` (87 §12); ROUND COMPLETE's lists are the round block alone, that round's three with its +5 / +1 bonuses, and GAME COMPLETE's the match block (research 216 §8, 2026-10-23). The team line shows rounds won (`+0x120`/`+0x124`) | L76060-76070, L75913-75929 |

### 3. The match's end

| step | what | citation |
|---|---|---|
| trigger | net state `+0x113` = 6 (`mp_game_over` set) → `CMPExitState` with `+0x920` = 1. When respawn is off and the game is not a ladder game, the stats are uploaded (`FUN_00225a00` / `FUN_00225070`) | `FUN_002a9b30` L150660-150664; L76078-76082 |
| screen 1: `dlgMultiplayerFinal.rdr` ("FINAL ROUND", the last round's per-team lists -- the round block, that round's kills, deaths and score with its bonuses; research 216 §8) | `CallRoundATie`: `mission_timeout` → both DRAW; else `mp_winner` 0 or 8 → WINNER / LOSER. `CountDown` "20" .. "1" every 0.5 s, "GO" = **10 s**, then `SWITCHMENU dlgMultiplayerFinalReally.rdr` | MPZANIM set `dlgMultiplayerFinal.rdr` |
| screen 2: `dlgMultiplayerFinalReally.rdr` ("GAME COMPLETE", "FINAL TOTALS": SEAL / TERRORIST TOTALS, MVP, YOUR STATS, SEAL / TERRORIST ROUNDS, TIME PLAYED) | `CallRoundATie`: `mp_score00 > mp_score08` → SEALs "WINNER", Terrorists " "; the reverse → the reverse; equal → both " ". `ReturnFlash` shows "RETURNING TO GAME LOBBY. . .". `ExitOnStart` runs `UpdateMpFinalStatsUiVars`, sets `IDFromBriefing` = 0 and **`ClanSwapSidesIndex` += 1**. Non-host players → `CloseAndSwitch dlgGameLobby.rdr` and watch the host; host → `call_gamelobby`: WAIT **10 s** → `return_to_gamelobby` (`player_ready_count` = 0, `mp_x_sec_clock` = 11, `CloseAndSwitch dlgGameLobby.rdr`). X (`MpFinalOnOk`) skips once `DoneCounting` is set (5 s), or finishes the counters. Timeout 90 s | MPZANIM set `dlgMultiplayerFinalReally.rdr` |
| after | back to the **game lobby** (the same room, everyone not ready, the 10-s launch clock idle at 11). The engine resets the net clock and the round block (L76134-76144). A dedicated server would relaunch the next map from here | L76134-76144 |

### 4. The round start as seen in frames (Vigilance, `parity/s4_pcsx2`, 1 frame/s)

| frame | shows |
|---|---|
| `A_ready000` | game lobby, READY (both players red) |
| `A_ready006` | both ready; the button reads **"NOT READY 5"**: the 5-second launch countdown. *(Corrected 2026-10-01, PLAT-35, the roadmap's correction 2: this said "both ready (green)"; the frame shows one green dot, beside the SEAL, and one red, beside the Terrorist (ONL-16).)* |
| `A_ready007` | "NOT READY 4", dimming |
| `A_ready008` | black (a 973-byte PNG) |
| `A_ready009` .. `A_ready020` | the **loading screen**, faded in over frame 9: the map name "VIGILANCE", the map picture with markers, "SUPPRESSION", the SEALs' and TERRORISTS' objective paragraphs, a spinning disc, and "(triangle) TO RETURN TO THE LOBBY." (`UILdLOC` 2000). About 12 s |
| `A_ready021` .. `A_ready034` | in the round, fading from black. The clock reads 05:59 on frame 21. "STARTING ROUND 1 OF 11" is posted, then "OBJECTIVE:" / "ELIMINATE THE TERRORISTS" 5 s later (research 87 §8). No countdown and no freeze: play starts at once |
| `s11_r0004_round1/A_19_ready` | the same banner on another map, clock 05:59 |
| `A_ready259`, `B_ready259` | clock 02:07 on both clients; **the capture ends before the round's end**. No round-end or final screen exists in the handoff |

The script side (MP51 seq `start` / `start2`): WAIT 5, then the objective pair by `player_team` (0 SEAL, 8 Terrorist,
0x10 spectator), with `MUS_MP_SEAL_INTRO_4` / `MUS_MP_TERR_INTRO_4`. The first message is the engine's (`FUN_001fb420`).

*(2026-10-02, INT-AUDIO-WIRE: the round's scripted audio is wired into the page -- the intro after the map's own WAIT
by the local side, the result line and the winner's music as the elimination branch plays them (MP51: WAIT 2 between),
`mission_timer2`'s SEAL music with no line; read off each map's script, not this section's MP51 alone. What is wired
and what is not: [research 124](124-the-round-streams.md) §12.)*

### 5. The tiebreaker round

- **When:** respawn off, all `mp_max_rounds` played, and `mp_score00 == mp_score08`. `game_over` then stops without
  setting `mp_game_over` (§2.2), so another round is played.
- **Presentation:**
  - The only difference is the start banner, "PLAYING TIEBREAKER ROUND" (`0x3e3540`), in place of
    "STARTING ROUND %d OF %d". It shows when `mp_round_count` + 1 > `mp_max_rounds` (`FUN_001fb420` L57633-57648;
    research 87 §8).
  - The round-end and final screens are the same.
- **After the tiebreaker:** `game_over2` / `game_over` end the match. The tiebreaker's winner leads by 1.
- **A drawn tiebreaker:** a timed-out tiebreaker leaves the scores tied, so the `IF ==` branch plays yet another one
  [inferred from the script].
- **Respawn on:** the match is a single round, so no tiebreaker exists. A draw ends the match with no "WINNER".

---

### UI assets

*(Corrected 2026-10-01, PLAT-35, the roadmap's correction 1: "not on the handoff disc" holds for the handoff's subset
only. On the full disc `dlgMultiplayerRound.rdr`, `dlgMultiplayerFinal.rdr` and `dlgMultiplayerFinalReally.rdr` are
members of `RUN/UI/READERX.ZAR` (and, in a longer form, of `RUN/UI/READERC.ZAR`: research 96 R96.2), and the splash
library is `RUN/COMMON/SPLA_TXR.ZED` / `SPLA_PAL.ZED` (ONL-20). The table is as it was written.)*

| screen | on the handoff disc | not on the handoff disc |
|---|---|---|
| HUD clock | the format string `0x3e3088` in the ELF; `newweapnbkrnd.tif` in `HUD2_TXR.ZED` (in every `MPxx.ZDB`); the font `font_text_01.tif` / `font_special_01.tif` in `FONT_TXR.ZED` (every ZDB) | -- |
| round messages ("TIME EXPIRED", "SEALS VICTORIOUS!" ...) | `READERC.ZAR` `mp51LOC.rdr` (and each map's `mpNNLOC`), also `RUN\LOCALE\STATES\MP51LOC.ZAR` in the ZDB; the scripts in `MPxx.ZDB:MZANIM.ZAR`; the window's layout in `READERC.ZAR/messages.rdr` | the sound banks behind `^PH_0014`, `^PH_0002`, `MUS_MP_*_WIN_*`, `MUS_MP_*_INTRO_4`: the music is streamed (VAG). `SOUNDS/BNKSTORE.ZAR` holds banks; the VAG store is not in the subset [check `@s2u/sound`'s catalog] |
| round-end screen | its scripts: `RUN/MPZANIM.ZAR` (set `dlgMultiplayerRound.rdr`); its texts: `READERC.ZAR/UIMPXLOC.rdr` 2100-2133 | **its layout `.rdr`** (`readerx.zar` `run/ui`, `0x3e5270`/`0x3e5280`: `READERX.ZAR`) and **its background / bitmaps**. SOCOM 1's used `MP_RoundComplete.tif` from `common/assetlib/spmp`; SOCOM II loads `common/assetlib/splash` (`0x3e5360`), whose `splash.rdr` (READERC) lists `winner.TIF` / `loser.TIF`. That texture library is not in any `MPxx.ZDB` (their UI members are only `WSMP`, `WSLC`, `EMnn`, `LPnn`, `OMnn`) |
| final screens | scripts: `MPZANIM.ZAR` sets `dlgMultiplayerFinal.rdr`, `dlgMultiplayerFinalReally.rdr`; texts: `UIMPXLOC` | layout `.rdr` (READERX) and background (SOCOM 1: `MP_Game_Complete.tif`) |
| loading screen | `LDZANIM.ZAR`, `UILDLOC.ZAR`, `LOAD_TXR.ZED` and the picture's bank `mission.rdr` `LoadingScreenAssets` names -- `OMnn_TXR.ZED` on MP1-MP12, `LPnn_TXR.ZED` on 51-83 (each ZDB; *corrected 2026-10-02, research 125 R125.2: it read "`LPnn_TXR.ZED`"*) | -- |
| game lobby (countdown) | texts in `UIMnLOC` | its `.rdr` (READERX / run/ui) |
| SOCOM 1 stand-ins for layout | `recom/data/s1/common/dialog/dlgMultiplayerRound.rdr`: panel "SEALS" at (27, 87) and "TERRORISTS" at (27, 270); "NEXT ROUND" at (380, 45) scale 0.8; the countdown +110 x at 1.2; the result words at (200, 90) / (200, 273), colour (255, 104, 51), scale 0.9; lists at x 129, y 112 / 295, row spacing 18, scale 0.75, colour 158 grey, rows appearing every 0.1 s after 0.15 s (`SEQUENCE_DELAY` / `INTERVAL`). A usable approximation, **not the SOCOM II layout** | -- |

### Placeholders

| name | what is missing | searched | next |
|---|---|---|---|
| `ROUND_SCREEN_LAYOUT_PLACEHOLDER` (*note only*) | SOCOM II positions, scales and background of `dlgMultiplayerRound` / `Final` / `FinalReally` | READERC, MPZANIM (scripts only), ZDB members, reCOM (SOCOM 1 only) | `READERX.ZAR` and the splash texture library from the full disc; or a console capture of the round's end |
| `ROUND_LIST_COLUMNS_PLACEHOLDER` (*note only*) | which 3 stats the round lists show (`DAT_003dc7f0`, `0x3dc800`, `0x3dc810`, `0x3dc820`; exit-time `0x3dc7b0..e0`) | `FUN_00224210` | read `.data` from the ELF; SCORE / KILLS / DEATHS are inferred from `UIMPXLOC` 2106-2108 |
| `CLOCK_NEG_STRING_PLACEHOLDER` (*note only*) | string `0x3e3070` drawn for a negative clock | strings dump (length cut) | the ELF |
| `CLOCK_VISIBILITY_PLACEHOLDER` (*note only*) | which of vtable +0x18 / +0x1c shows and which hides the timer box in `FUN_001f6b60` | L56004-56020 | the C2D vtable |
| `CLIENT_FINAL_EXIT_PLACEHOLDER` (*note only*) | whether non-host clients really leave `FinalReally` at once (`CloseAndSwitch` under `!IsSessionMaster`) or wait for the host | MPZANIM `ExitOnStart` | a two-client capture of a match end |
| `RESPAWN_BANNER_PLACEHOLDER` (*note only, retired 2026-10-21*) | the old 11-round respawn assumption is replaced by the disc's `mp_max_rounds = 1`; the shared banner consumes that setting (research 348) | CREATE GAME's `refresh_cg_screen`; inherited `FUN_001fb420` | reading for the setting; executable banner path awaits fresh re-read and a capture comparison |
| `MSG_COLOUR_WORD_PLACEHOLDER` (*note only*) | the MESSAGE command's second word `0x01c8c8c8` (read here as flag 1 + RGB 200, 200, 200) and its window (assumed the main one) | MZANIM streams | the MESSAGE tick in the decomp (command 55) |
| `TITLE_PLACEHOLDER` (`roundScreens.ts`) | the screens' title: SOCOM 1 had it in the background bitmap | `ROUND_SCREEN_LAYOUT_PLACEHOLDER`'s search | stands in at the team captions' x 27 (`dlgMultiplayerRound.rdr` L58), NEXT ROUND's baseline 45 (L96), scale 1 -- *retired 2026-10-04 (PF-26, research 216): READERX `dlgMultiplayerRound.rdr`* |
| `COLUMN_ORDER_PLACEHOLDER` (`roundScreens.ts`) | the round lists' three columns (`ROUND_LIST_COLUMNS_PLACEHOLDER`) | `FUN_00224210` L76333-76339 | KILLS, DEATHS, SCORE: the SELECT scoreboard's order (research 87 §12), SOCOM 1's first column KILLS -- *retired 2026-10-04 (PF-26, research 216): READERX `dlgMultiplayerRound.rdr`* |
| `PANEL_PLACEHOLDER` (`roundScreens.ts`) | the panel behind a screen | as the title's | the scoreboard's nine-slice stretched over the frame's margin (10..630, 20..432) -- *retired 2026-10-04 (PF-26, research 216): READERX `dlgMultiplayerRound.rdr`* |
| `TEAM_BAR_PLACEHOLDER` (`roundScreens.ts`) | the team bars under the captions | as the title's | the scoreboard's (25 high, 20 above the caption's baseline) -- *retired 2026-10-04 (PF-26, research 216): READERX `dlgMultiplayerRound.rdr`* |
| `STRIPE_PLACEHOLDER` (`roundScreens.ts`) | the odd rows' stripes | as the title's | the scoreboard's, across x 20..450 -- *retired 2026-10-04 (PF-26, research 216): READERX `dlgMultiplayerRound.rdr`* |
| `YOUR_STATS_PLACEHOLDER` (`roundScreens.ts`) | YOUR STATS (string 2115; SOCOM 1's final screen has none) | `dlgMultiplayerFinalReally.rdr` (SOCOM 1) | a fourth block in the bottom row, caption at y 327 (L768), numbers + 50 (L810), columns 60 apart (L1039) -- *retired 2026-10-04 (PF-26, research 216): READERX `dlgMultiplayerFinalReally.rdr`* |
| `BOTTOM_CAPTION_PLACEHOLDER` (`roundScreens.ts`) | the single-line SOCOM II captions SEAL ROUNDS / TERRORIST ROUNDS / TIME PLAYED | as YOUR STATS | on SOCOM 1's first caption line, y 327 -- *retired 2026-10-04 (PF-26, research 216): READERX `dlgMultiplayerFinalReally.rdr`* |

## 19. Classic mode as implemented (web sprint 3, 2026-09-29)

This section records what the match server and the page implement for respawn off, the create-game default ("Respawn
is disabled."). The owner's ruling of 2026-09-29 applies: every rule comes from the decompilation, the disc's scripts
or reCOM, and what cannot be sourced is a named placeholder.

The code is in these files:
- `packages/viewer/src/net/rules.ts`: the shared rules.
- `packages/match/src/room.ts`: the room. The `rules` option is `respawn` or `classic`.
- `packages/match/src/server.ts`: rooms keyed by map and rules (classic only while `RESPAWN_RULES_ENABLED` is off);
  `/rooms`.
- `packages/viewer/src/netPage.ts`: the page's side.
- `packages/viewer/src/rules.ts` and `shareUrl.ts`: the rules the page joins with -- classic while
  `RESPAWN_RULES_ENABLED` is off (the owner's ruling of 2026-09-29: "Remove the respawn option entirely for the time
  being. No mode selection."); the Rules setting is gone, and `rules=` is a retired link parameter, taken out of the
  address (`RETIRED_PARAMS`).

The wire is protocol 4:
- The hello carries `rules`.
- The welcome carries `rules`, `round`, `rounds` and `ghost`.
- The round start carries `rounds`.
- There is a new `eliminated` event.

Protocol 5 (the launch review, 2026-09-29): a `fire` carries `eye` and `aim`; `promoted` carries `ghost` (a promotion into a classic round in play); an idler moved out
is sent `demoted` with its place in the queue. The original's fire wait is `FUN_005c09f0`'s, by the fire mode.

SHOTGUN-PELLET-CONE (LATER 934, 2026-11-12; reading, pending review): a shotgun's pull is `NumProjectilesFired` rays at
one command, and the original blooms the kit between them. `FUN_005be9a0`'s pellet loop (D:L475580-475677; the count
`FUN_003d44e0`, D:L475580) draws each ray from the controller's cone (its `+0x74`, D:L475596 or D:L475601; research 94
section C2.1) and then calls `FUN_005c5340` (D:L475604), which ends in the bloom `FUN_005c3360` (D:L479542; its knock on
`kit+0x24`, D:L477757-477760), so pellet k leaves by the cone pellets 1..k-1 bloomed. The page does the same
(`fire.ts`'s pellet loop, each ray through `matchFirearm.ts`'s gun: `perturb` by `Accuracy.cone`, then
`Accuracy.round`).  **CORRECTED 2026-11-22 (SWAPFIRE-CONE-ORDER's review F4, `agent-mail/planning/mega-2026-11-21/pilot/kill/keyjob-cone-order-fold.md`; research 321 s3.1; reading, pending review): every pellet of a pull draws from the ONE cone cached as the frame began (body+0x5d4; r0004 0x597a90 / 0x5c3cb0) -- the bloom between pellets writes the kit's size, not the cache, and nothing rewrites the cache within the pull; so "pellet k leaves by the cone pellets 1..k-1 bloomed" above does not hold. The page changed with 387856a919 (and 33e45d0446): every pellet draws from roundCone, the frame's one sample.**

Protocol 6 (grenade harm, 2026-09-29; `PROTOCOL_VERSION` in `packages/viewer/src/net/protocol.ts`): the snapshot's
action codes gain the blast's four knock clips, `fallForward`, `fallBackwards`, `landBackwards` and `getUpBackwards`
(`net/blast.ts`, research 85 section 12), and the server sends the player a blast reached a `blast` event, `{ ring,
knock, after }`: `ring` the ringing ears (seconds at a volume, 5 s at 0.35) or null, `knock` the velocity and the fall
clip laid on its mover after command `after` -- the page lays the same on its prediction -- or null. 

Protocol 7 (review 2 m-13 and review 3 B2, 2026-09-30): the `kill` event's `how` takes `'orphan'` with `killerName`
(a grenade whose thrower left before it went off: no suicide's -2, the thrower's name kept; m-13), and the room sends
`abandoned` when a classic round is abandoned with a side left empty (section 17.2; the port's stand-in -- the
original's `FUN_002bc530` D:L161109-161146 abandons only a late joiner below three, D:L161137-161141, research 315
§3.3; was: "`FUN_002bc530` L161130-161140"),
before the score that carries `timeLeft: null`. The page ends the round on it: the decals go (the original leaves the
level, whose teardown empties both pools, `FUN_0031af70` 218218-218219), the timer and the round screens with them,
and it posts "ABANDONED" (`dlgNetAbandoned`).

Protocol 8 (the sprint 4 merge, 2026-09-30): the launch branch's 7 above and web sprint 4's own 7 (M9, the arsenal:
the `loadout` request and its answer, the held item's id on a body, `BodyState.weapon`, the kit on a `spawn` and on
the welcome's players, the item a `shot` names, the weapon's `DisplayName` on a `kill`, section 10) took the same number
for different frames; merged, they are one wire at 8, so a page of either 7 is refused at the hello by either room.

Protocol 9 (web sprint 5 S2, 2026-09-30; research 95 §6): the character types. A player is one of its side's ARMORY
columns (0-3 within the side; SEAL 1 / TERRORIST 1 by default, R95.5), each its own body, kit and hit volumes. The hello
names the page's type for each side (`types`), since the side is the room's to give; a type the map's side does not offer
seats the default (`ARMORY_TYPE_FALLBACK_READING`). A `loadout` request may name the type its picks replay from
(`char`), refused `type` when the side does not offer it; the answer names the type held. A `spawn` and the welcome's
players name the type the body was rebuilt as (`char`), which the others draw; the snapshot carries none, since a type
changes only at a spawn. A living player's request is refused `alive` only in a round: waiting for the sides and between
rounds it is the ARMORY's, for the next spawn (`ARMORY_OUTSIDE_ROUND_READING`). In a round a player that has spawned in it
is refused a new type as `round` (dead or alive: WEAPON EXCHANGE changes the kit, never the type), a ghost seated in it
not. A spectator's request carries `types`, its ARMORY choice per side, unanswered: the room seats its promotion as it.
A protocol-8 page is refused at the hello.

Protocol 10 (web sprint 26 MAP-03, 2026-10-05; research 209 §11): the world on the wire. Every snapshot ends, after the
doors, with the room's environment -- u32 revision, u16 round epoch (the round serial), u16 count, then u16 instance id
and u8 state for each placed instance off its opening state -- always present (count 0 on a static map), so a 9 frame is
too short for a 10 page and a 10 frame has trailing bytes for a 9 one. The welcome carries the same (`env`), the round
`epoch`, the tick the round began (`startTick`, absent while no round has) and the map's `gameType`; `roundStart` names
its `epoch` and `startTick`; the client may send `loaded` (no room behaviour yet). A protocol-9 page is refused at the
hello ("protocol 9, this server speaks 10").

Protocol 11 (NET-WIRE, 2026-10-07; the owner's OT.R38 / H118; research 224): a frame-type byte heads every binary frame
(the snapshot 0, the voice 1 -- reserved for sprint 20's relay -- the commands 2; a type a peer does not take is dropped
without a throw). The snapshot carries a sections byte and the feet's origin (the room's map's bounds' centre), a body's
feet i16 at 1/8 unit from it, its flags a u32 (the hold code and its parity kept at bits 11-15), and the own state's
`facing` (yaw, pitch), which the page reconciles as it does the position (the look's cover is zero); the environment
rides only a snapshot whose revision or epoch changed for that connection (the welcome still carries it whole);
spectators keep 30 Hz. A protocol 10 `.s2r` still plays through the frozen decoders; a protocol-10 page is refused at the
hello ("protocol 10, this server speaks 11").

Protocol 12 (SEP-POP, 2026-10-31; OT.R93; research 80 section 6f): the command's stance byte carries the page's stance
mode in bit 3 of its low nibble (`Command.separate`), which the room's mover reads every tick to cut the stance clips by
the stick as the page's does in SEPARATE. The snapshot is unchanged; a protocol 11 `.s2r` still plays (its commands never
set the bit); a protocol-11 page is refused at the hello ("protocol 11, this server speaks 12"), as SA-49's grace gives
no old host to a release that changes the page's wire.

Protocol 13 (PLANT-AIM, 2026-11-02; research 214 section 2 "The plant's pick", research 217 section 1.3): the page names its plant pick -- the tent polygon its reticle strikes -- in an additive `bombAction` 'aim' field when it changes while carrying, and the room re-picks that node along the newest command's look from the eye and holds it each tick of the hold (`PLANT_PICK_FIREPOINT_READING`: the reach is 15 u from the posed firepoint, `+0x14b0`, D:L463874-463881). An older page is refused at the hello; the replay decoders still read 12. The fold's resend rule is `PLANT_AIM_RESEND_ADAPTATION` (a browser adaptation: the pick is re-sent past 4 u and 6 ticks).

Protocol 14 (ENEMY-RAISE ER-2, 2026-11-09; research 326 section 7, 321 section 7.7; reading -- ER-2's re-review PASS WITH FINDINGS (high), `agent-mail/evidence/mega/REVIEW-ER2-AND-ER-BATCH.md` Review 1): the owner's
raise state on the wire, the original's one field -- the owner packs its body's `FUN_005e0010` (`body+0xf74 & 0xef`, 1 up
or 2 down, D:L494306-494309) into the player record's byte +0x7e every frame (`FUN_002bd640` D:L161978) and each receiver
replays it on the copy (`FUN_002be150` D:L162310-162312). The page sends its own `WeaponRaise` state as the command's
`raised`, bit 7 of the last byte (the weapon narrowed to bits 4-6, its codes 0 and 1); the room relays it on the body's
`BodyFlag.Raised`, bit 16 of the u32, a bot's from its controller (`Player.raise`), never for a dead body; the copy runs
its own envelope from it. A protocol-13 page is refused at the hello ("protocol 13, this server speaks 14"); a 13 `.s2r`
plays on the live decoders (no 13 command set bit 7, no 13 room set bit 16), its copies on the old inference
(`REMOTE_HAND_RAISE_READING`).

Protocol 15 (PROTO-15, 2026-11-11; V19.R10, the main controller under the owner's authority, from v0.4.19's
version-skew review): no frame, field or event changed; the mover's rules did, protocols 12 and 13's class. The room runs
each page's commands through the page's own mover, and three of v0.4.19's mover changes make a 14 side and a 15 side
take different steps from the same commands: LADDER-CLIMB LC-1 (the ladder offered as CLIMB at its contact, mounted
only on the Action press; research 86 s2.3, s2.5), AIR-PROBE (the airborne floor probe once a game frame at the move's
end; research 399) and STEEP-LAUNCH (the steep floor's push a displacement, not a velocity; research 217 s2.8, LATER
833). Reconciliation carries the feet and the facing only, so a ladder one side mounted and the other did not is never
healed: a protocol-14 page is refused at the hello ("protocol 14, this server speaks 15"), and SA-49's grace gives no
v0.4.18 host to a release that changes the page's wire. A 14 `.s2r` plays on the live decoders (the bytes are 15's).
This paragraph changes no reading of the original: it records the port's version (a product-track record of the
simulation-track changes it names, each at its own level in its own note).

Protocol 16 (WIRE-16, 2026-11-11; the player's view's lane, PV-1; PV.R4, the main controller, seat redotcom-2f; the
layout research 402 section 3): the player's view -- a watcher drawing the watched player's own picture, a browser
adaptation with no original (research 248 sections 1-2) -- carries that player's view state and scope sway. A command
grows 15 -> 18 bytes (`view` u8, the page's zoom state 0-12; `swayX`, `swayY` i8 at `VIEW_SWAY_STEP_ADAPTATION`, 0.5 PS2
pixels), a body 52 -> 55 (`view` u8, bits 0-3 the state and bits 4-7 the low four bits of the seat's last run command
number; `swayX`, `swayY`). The room simulates nothing from them; who gets a body's tail whole and who zeroed is the room's
(PV.R9): the room fills it from the seat's last live command and sends it zeroed only to a player on the body's other
side (PV-2). `BodyFlag` bit 17 stays reserved for the fog of war's lane,
defined by nothing. A protocol-15 page is refused at the hello ("protocol 15, this server speaks 16"), and a 16 page by a
15 room the same way. A `.s2r` of protocol 11 to 15 plays on frozen decoders (viewer `net/codecV15.ts`), the four fields
0, and the viewer offers no player's view on it (`VIEW_SINCE_PROTOCOL`). This paragraph changes no reading of the
original: it records the port's version (a product-track record).

Protocol 17 (WM-DATA-17, 2026-11-15; WM.R11, the controller seat redotcom-8f): the player's view also needs the watched
player's item in the hand when it is neither the firearm nor the launcher (a grenade, a charge, the gear), which a body's
`weapon` does not name (the kit's item, research 94 §A6, its meaning kept). A body grows 55 -> 56 by `hand`, one u8 after
the sway bytes (viewer `net/codec.ts`): the item the seat's ROOM-HAND word puts in the hand at its last run command, 0
while the launcher is up and for a dead body, zeroed for the other side with the view's tail (PV.R9; match `room.ts`
`recipientBodies`). A browser adaptation with no original (`HAND_WIRE_ADAPTATION`, viewer `net/protocol.ts`
`BodyState.hand`): the room simulates nothing from it. The command is unchanged. A protocol-16 page is refused at the
hello ("protocol 16, this server speaks 17"), and a 17 page by a 16 room the same way. A 16 `.s2r` plays on a frozen
decoder (viewer `net/codecV16.ts`), `hand` 0 (`HAND_SINCE_PROTOCOL`), its commands on the live decoder. This paragraph
changes no reading of the original: it records the port's version (a product-track record).

Protocol 18 (LATER 1147, 2026-11-17; research 443, the owner's order relayed by the main controller): the page reads
the fire button as the PS2 reads it -- through the pad layer once a kit step (`FUN_002d9ff0`), the gate answering only
at state 2 (`FUN_002c60c0`), so a press's first round leaves on the second step that reads it down and is named at that
step's command (viewer `fire.ts`, `padButton.ts`).
No frame changes: a 17 `.s2r` decodes on the live decoders (match `replay/format.ts`). Because the rule changes what a
page's rounds are, a protocol-17 page is refused at the hello ("protocol 17, this server speaks 18"), and an 18 page by a
17 room the same way; before any deploy the page and the match server ship together. The readings themselves are
research 443's; this paragraph records the port's version (a product-track record).

Protocol 19 (LATER 1141, 2026-11-18; research 441, the owner's approval relayed by the main controller): a muzzle round's
`fire.aim` is the bare look (the eye's ray, no displacement), and the event names `at`, the round's aim point P1 (the
point under the bare reticle), from which the page and the room work out the depth ratio f that scales the vertical knock
cap and the cone's offsets (`FUN_005c3360`, `FUN_005bd100`). No frame changes: an 18 `.s2r` decodes on the live
decoders (match `replay/format.ts`). Because the rule changes what a page's rounds are, a protocol-18 page is refused at
the hello ("protocol 18, this server speaks 19"), and a 19 page by an 18 room the same way; the page and the match server
ship together. The readings are research 441's; this paragraph records the port's version (a product-track record).

Protocol 20 (LATER 1805, 2026-11-30; research 436 s4, the owner's ruling of 2026-11-29T23:45:06Z, "Append + bump to 20"):
the world's instance ids (`EnvWire.states[].id`, PF.R15) extend past the own graph's walk -- a library model's nodes the
map's joined graph places are appended from `MapMeta.libraryFrom`, every own id unchanged -- so a run-time switch into a
library part reaches the wire, and a Forge piece's id moves up by the map's library count. No frame changes: a 19 `.s2r`
decodes on the live decoders (match `replay/format.ts`; its env ids are own ids, and a Forge room records nothing). A
protocol-19 page is refused at the hello ("protocol 19, this server speaks 20"), and a 20 page by a 19 room the same way;
the page and the match server ship together. This paragraph records the port's version (a product-track record).

Protocol 21 (GUARD-ANIM-SET, PR #1033, LATER 1024, 2026-12-05; research 460, the owner's ruling of 2026-12-05 ~23:31Z,
"forced reload call is made, bring it in"): a Terrorist's body walks, jogs, idles and dives on the Guard anim set, the
dive's clip `guard_dive2prone` appended to the traversal clips as code 25, and the room poses a Terrorist for hits on the
same set. No frame's layout changes: a 20 `.s2r` decodes on the live decoders (match `replay/format.ts`; a 20 room never
wrote code 25). Because a 20 page would draw code 25 as no move and a Terrorist on the Seal set while the room judges
hits on the Guard set, a protocol-20 page is refused at the hello ("protocol 20, this server speaks 21"), and a 21 page by a 20 room the
same way: the page shows the original's abort dialog, no reload words (LATER 1976); the page and the match server ship together. The readings are research
460's; this paragraph records the port's version (a product-track record).

Protocol 22 (lane SJ, MP61 Sujo's radio menu, 2026-12-09; research 174 section 10, the joint review's S3 of
5cd2d9ae87): the room reads a page's `action` naming a tcm record as a NODEACTION row picked at a radio. A 21 page
sends the record under its reticle at the press, which a 22 room would take as a picked row and so call a strike with no
menu; a protocol-21 page is therefore refused at the hello ("protocol 21, this server speaks 22") and shows the
original's abort dialog, with no reload words (LATER 1976), and a 22 page by a 21 room the same way; every open page
must be reloaded at the release. No frame's layout changes: a 21 `.s2r`
decodes on the live decoders (match `replay/format.ts`). The readings are research 174's; this paragraph records the
port's version (a product-track record).

Protocol 23 (the movement batch, 2026-12-15; the owner's "yes on protocol bump", said in the main controller's seat):
the batch's movement fixes change the mover's rules a page predicts and the room runs, so a 22 page would predict its
own body the old way against a 23 room with nothing to heal the difference -- as Protocol 15 (PROTO-15) moved for a
change of the mover's rules alone. A protocol-22 page is therefore refused at the hello ("protocol 22, this server
speaks 23") and shows the original's abort dialog, with no reload words (LATER 1976), and a 23 page by a 22 room the
same way; every open page must be reloaded at the release. No frame's layout changes: a 22 `.s2r` decodes on the live
decoders (match `replay/format.ts`), and a 23 recording opened on a 22 page is refused in words ("This replay is from
a newer version: reload the page.", viewer `replay/refusalKind.ts`). The readings are each movement row's own; this
paragraph records the port's version (a product-track record).

Protocol 24 (lane MAPS, MP73 Sandstorm's helicopter strike, 2026-12-19; the owner's "I am okay eithba protocol bump if
the real solution is doable", said in the main controller's seat): a scene program's round whose weapon has a muzzle
velocity now flies in the room (research 174 section 11: on the disc, MP73's two helicopter firepoints and no other
multiplayer map's command), and the pages are told its flight -- the `sceneProjectile` event (a phase at its launch,
after each room step in which it met something, and 'detonated' at its blast, which the existing `sceneRound` still
draws) and the join envelope's optional `sceneProjectiles`; and the helicopter itself is drawn from the room's journal
of the action trees that fly a node (`SCENE_PRESENTATION_JOURNAL_ADAPTATION`: the `action` event's optional
`presentation` and the envelope's optional `scenePresentation`; research 174 section 11.7). A 23 page in a 24 room would be hurt by rockets it never
draws, so a protocol-23 page is refused at the hello ("protocol 23, this server speaks 24") and shows the original's
abort dialog, with no reload words (LATER 1976), and a 24 page by a 23 room the same way; every open page must be
reloaded at the release. JSON only: no frame's layout changes, a 23 `.s2r` decodes on the live decoders (match
`replay/format.ts`), and the replay format stays 5 (the new event is an `event` record a format-5 reader decodes and
passes over). Defined at 24 and read by no room yet: the `hand` message's optional `back` (seat-r0004's, LATER 2563).
This paragraph records the port's version (a product-track record); the flight's readings are research 174's.

The owner's rulings of 2026-10-01 add, without a new version (both additive): the launch countdown's `countdown` event (`{ seconds }`, null when called off) and the welcome's and promotion's `countdown` (the seconds left); see the table's "launch countdown" row. 

The `objectives` script was read again for this section from `MP51.ZDB:MZANIM.ZAR`, with `parseAnimSets` and
`decodeEffectProgram`, for the `start`, `mission_timer`, `abort`, `success`, `failure` and `game_over` sequences.

| rule | implemented | source |
|---|---|---|
| rooms | one classic room per map: while `RESPAWN_RULES_ENABLED` is off (the owner's ruling of 2026-09-29) a hello asking for respawn, a hello naming none and a server `RULES=respawn` all join classic, and `/rooms` lists classic rooms only; with the switch on (the respawn tests), one per map and rules, a hello without `rules` taking the server's `RULES` | the owner's brief; W3.R11; the ruling |
| launch | a classic room starts round 1 once both sides have a player; until then its players walk and respawn as in a respawn room | "There must be players on both teams to launch" `FUN_002c3cf0` L165325-165352, UIMnLOC 350/356; the walking room: `CLASSIC_WAITING_PLACEHOLDER` |
| launch countdown | **the owner's ruling of 2026-10-01** (`OWNER_LAUNCH_COUNTDOWN_S` = 10, `net/rules.ts`): once both sides have a player, a 10-second countdown runs before round 1 starts -- every page is told (`countdown` with the seconds, and the welcome's or promotion's `countdown` for a seat during it), and shows it in the HUD's clock and the message window as the lobby's "GAME STARTS IN 10 SECONDS"; a side emptied during it puts the room back to waiting (`countdown` null, the waiting line again). It is still the waiting room: no ghosts, the ARMORY's requests taken for the round's spawn, and the ARMORY may stay open through it (research 95 §8). The solo room starts at once; a respawn room, which plays from its first seat, has none (`Room.launchWaitS`, the clock and the welcome alike). Each page is told once: the seat that completes the sides by its welcome or promotion, the rest by the event | the owner's ruling; its shape is the lobby's own 10-second launch clock `mp_x_sec_clock` (section 18, `FUN_002a7560` L149578-149586) and its words "GAME STARTS IN" n "SECONDS" (UIMnLOC 354-355) |
| rounds | `mp_max_rounds` 11 (`MAX_ROUNDS`); the match goes to `mp_half_rounds` = (11 + 1) >> 1 = 6 | `FUN_002a6c50` L149073-149082; frame `A_49`; `FUN_001f5e70` L55628-55631 |
| match end | after a round: if rounds played >= 11, over unless level (level plays a tiebreaker); else over at 6 wins | MP51 `objectives` seq `game_over` (read this round: `end_of_round_round_count` >= `mp_max_rounds` -> IF `mp_score00` == `mp_score08` stop, ELSE `mp_game_over` = 1; ELSEIF either >= `mp_half_rounds`) |
| tiebreaker | another round while level after the last, again after a drawn tiebreaker; banner "PLAYING TIEBREAKER ROUND" | `game_over` above; `FUN_001fb420` L57633-57648 (0x3e3540 when `mp_max_rounds` < `mp_round_count` + 1) |
| elimination | from 15 s into the round, a side with no living player loses the round: `aiteam_08` == 0 is tested first (the SEALs win; also when both fell together), then `aiteam_00` == 0 | seq `start`: WAIT 5, WAIT 10, then the WHILE loop's IF chain |
| elimination's result | the winner's round win counted at once; "ALL TERRORISTS ELIMINATED" (0.7) / "SEALS VICTORIOUS!" (0.9), or "ALL SEALS ELIMINATED" / "TERRORISTS WIN!"; the result 23 s later; then the engine's 3 s and ROUND COMPLETE's 5 s | seq `start` (`mp_score0x` += 1, `mp_winner`, two MESSAGEs, WAIT 2); `success` / `failure` (WAIT 20, `round_count` += 1, `game_over`, WAIT 1); `mp51LOC` 5103-5106; `FUN_002a9b30` L150612-150672 |
| time-out | at 00:00, and not before 15 s, the round is a draw: no message, no hold, nobody gets the win | seq `mission_timer` (WAIT 15, WHILE `mp_timer` != 0) -> `abort` (`round_count` += 1, `mp_winner` = 99, `game_over`, `mission_timeout` = 1) |
| no respawn | the Action press does nothing while a classic round is on | `FUN_002a7560` L149405-149431 (respawn needs the option) |
| the dead | "You have died.  R2 Select new weapons." and the "cycle through living teammates" lines -- since web sprint 4 (M8) WEAPON EXCHANGE's prompt, drawn on the HUD as research 94 §B4 S1 reads it (`weaponSelect.ts` `promptLines`), no longer posted to the message window; Space follows each living teammate in turn (the page's fly camera behind the body, as the spectator's) | `FUN_001f97b0` L57000-57007 (0x3e32e0, 0x3e3350, 0x3e3380); `FUN_005979a0` L454484-454489; key: `SPECTATOR_PAD_PLACEHOLDER` |
| late joiners | a player seated mid-round is a ghost: not alive, not counted, placed at the next round; the page posts the ghost lines | UIMnLOC 352-353; `FUN_001f97b0` L57047-57062 (0x3e31c0, 0x3e31f0, 0x3e3280, 0x3e32b0) |
| between rounds | everyone, the ghosts too, is placed at a round-start slot of the side with a full kit; the team scores reset | `FUN_00223680` L75913-75931 (`FUN_00598b90(p,0)` for every non-ghost player; `FUN_002a7d40`) |
| start slot | the player slot's own record, not a random one | L158760-158787; the player slot is the client index, `list[clientIndex % count]` (research 179 section 9.2; `START_SLOT_LINK_PLACEHOLDER` retired in web sprint 25, PF-11) |
| magazines per round | restored: every round start rebuilds the kit at `Ammo_Capacity` x `NumMags` | `FUN_00598b90` -> `FUN_00599b60` (L455604, called at L455158) -> `FUN_00599f00` (L455719, called at L455674) (section 4.3); the kit: the character type's `default_weapons` or its weapon-select picks (web sprint 4, R94.3/R94.7; `KIT_PLACEHOLDER` retired) |
| scoring | kills +2, suicides and team kills -2 (section 8), +1 each alive at the round's end, +5 each on `mp_winner`'s side (none on a draw), the same as the respawn match | `FUN_00223970` L76146-76165: the bonus loop has no respawn test |
| screens | ROUND COMPLETE between rounds; FINAL ROUND and GAME COMPLETE after the match; WINNER / LOSER / DRAW as the respawn match | section 18.2.4-3; `CallRoundATie` |
| idle kick | the dead and the ghosts do not age toward W3.R13's idle kick while a classic round is on (they can only watch) | the owner's addition (W3.R13); the original has none |
| the banner | "STARTING ROUND r OF n" from the server's round/count; classic's default n is 11, respawn's is 1. Corrected 2026-10-21 (research 348): the previous respawn 11-round assumption contradicted CREATE GAME's `mp_max_rounds = 1` | disc setting: reading, independently re-read; inherited `FUN_001fb420` L57633-57648 reads `mp_max_rounds` and `mp_round_count` with no respawn flag (pending fresh executable review); no capture comparison |
| objective | "OBJECTIVE:" / "ELIMINATE THE TERRORISTS" for the SEALs, "ELIMINATE THE SEALS" for the Terrorists, on every map | seq `start` / `start2` (raw names 38-40); other game types' objectives: `OBJECTIVE_BY_MAP_PLACEHOLDER` |

### 19.1 Placeholders (named in the code)

- `CLASSIC_WAITING_PLACEHOLDER`: the room before both sides are seated, and after a side empties. The original never
  plays that state: it stays in its lobby, or -- for a late joiner below three -- abandons the game (`FUN_002bc530`
  D:L161137-161141, research 315 §3.3; was: "or abandons the game (`FUN_002bc530` L161130-161140)"). An abandoned
  round's waiting room starts clean, as the original's lobby does: the room sends `abandoned` and the page empties the
  decal pools on it (protocol 7, now 8).
  Since 2026-09-30 the welcome (and a promotion) says `waiting` while it lasts.
- `WAITING_LINE_READING` (`netPage.ts`, 2026-09-30): the line the page posts in that waiting room, in place of the
  round's banner and again after ABANDONED -- the original's lobby line for the same state, "There must be players on
  both teams to launch" (`FUN_002c3cf0` L165325-165352, UIMnLOC 350 / 356; section 7). A reading: the original shows it
  in the lobby, whose launch it refuses; the page has this room where the lobby would be.
- `START_SLOT_LINK_PLACEHOLDER` was retired in web sprint 25 (PF-11): `+0xfc8` is the console's DME client index, and
  the room gives each seat a lowest-free client index and starts it on `list[clientIndex % count]` (research 179
  section 9.2, V1 #6; owed: a two-console capture of `+0xfc8` against the start position).
- `HELP_GLYPH_LEAD_PLACEHOLDER` was retired in web sprint 4 (M8): the lines are research 94 §B4's (`promptLines`, the
  d-pad glyphs 0xa3 / 0xaf in place, `GLYPH_READING` / `PAD_GLYPH_PLACEHOLDER`), no longer the page's own words.
  The d-pad glyph reading is settled in research 95 §5.4 (0xa3 right, 0xaf left; `DPAD_GLYPH_DIRECTION_READING`).
- `OBJECTIVE_BY_MAP_PLACEHOLDER` was retired in web sprint 26 (PF-12): the rooms run each map's game type's rules
  (`missionlist.rdr` TYPE, `modeRules`) and the page posts the map's own `start` lines -- research 192 s1-s3 and 210 s1-s2.
- `RESPAWN_BANNER_PLACEHOLDER` was retired from the dormant code by RSP-2 (2026-10-21, research 348): its count comes
  from the original CREATE GAME setting, 1. The executable banner reader and original-runtime display remain
  unverified at the limits stated there. `SPECTATOR_PAD_PLACEHOLDER` was retired in web sprint 29
  (PF-31: the spectator's pad read, research 232 s5; the page's last use gone in wave 4).
- `KIT_PLACEHOLDER` was retired in web sprint 4 (M3/M4): the kit is the character type's (section 16's row).

## 20. The single-player match and the blast on the player (2026-09-29)

The owner, 2026-09-29: "should grenades be doing damage? they do not appear to be to myself, nor are they knocking me"
and "let's make offline tick rounds etc too". Offline, the page had no match: no health, no deaths, no rounds.

**The design** (`packages/viewer/src/net/loopback.ts`): offline, in reCOM mode, the page runs the match server's own
`Room` (`packages/match/src/room.ts` -- no socket, no Node in it; imported as it is, not moved) inside the page, behind
a socket that never leaves it (`LoopbackMatch.socket`), and joins it with the same `NetClient` and `NetPage` a match uses.
One implementation, online and off: the round's clock and banner ("STARTING ROUND 1 OF 11"), the round and match
screens, the game's damage (bullets, falls, blasts), deaths and death clips, the classic round's end and the next
round's fresh SEAL (with the respawn ruleset switched on, respawns: the press after the fade, at the respawn records --
`LoadedMap.respawns` carries the slots' twins, placed as the server places them), the scores and the scoreboard. The room is stepped at 60 Hz. With no C4 live, a slow frame is caught up at most five ticks a wake. While a C4 is live, a kept gap is replayed whole, up to one second of ticks; only a stall longer than a second is dropped (research 209 §18). The dedicated match server still catches up at most five steps a wake (research 223). Its
frames cross on a microtask. The room gets its own copy of the hull (its doors turn their polygons; the page's hull
follows the snapshots, as online) and the page's clips (`simClipsOfPlay`; a match made before the worker sent them is
made again when they come). The match is off with `&nomatch` (the old free walk), or with `&fly` together with
`?devmode` (Play opened in the developer's fly camera; a bare `&fly` is ignored and dropped, `flyAccess.ts`
`soloMatchOn`); `soloMatch.spec.ts` plays it on purpose, and every other e2e spec opens with one of the two
(`test/flyAccess.test.ts` scans them). A build with multiplayer off (`VITE_S2U_MULTIPLAYER=off`, the site's) keeps it:
it is single player and needs no network.

The room runs `solo` (`RoomOptions.solo`, the only change to the room besides the blast):

| rule | implemented | source |
|---|---|---|
| the player's side | the host's: the SEALs | `FUN_002c5450` L166238-166262 (section 7: "host: SEALs"); `Lobby.join(..., host)` |
| the idle kick | none | the owner's W3.R13 kick is the server's guard; a page alone takes no seat from anyone |
| classic's launch | round 1 starts with the one player | `SOLO_ROUND_PLACEHOLDER`: the game launches only while CheckStateSwitch's unbalance valve (`+0x54`, `mp_team_unbalance`) reads 0, and with a side empty that valve is 0 only when the net game's `+0xa8` byte is set (its writer unread; a fresh lobby reads 0), the team-too-big valve `+0x60` is set, or a launch countdown already runs (r0001 `FUN_002c3cf0` D:L165327-165352, the launch gate D:L165373-165385; r0004 `FUN_002c5960` D4:L174088-174112, D4:L174150-174162; LAN and online alike), so an unmodified game has no one-player round (2026-11-29, R62: both lone-round captures in LATER 1793 were RIGGED -- a PINE poke of game `+0xa8`; an unmodified lone host never launches, r4 `FUN_002c5960` D4:L174157, so no network-room change is owed; reading, pending review) |
| classic's elimination | a side with nobody on it is never eliminated: the round runs to its clock (a draw at 00:00, `mission_timer` -> `abort`); the lone SEAL dead eliminates the SEALs, the Terrorists win the round | the `objectives` script's tests (section 18.2) with `SOLO_ROUND_PLACEHOLDER`'s empty side (the script's `aiteam_08 == 0` would give the SEALs every round at 15 s) |
| the rules | classic, as online (`RESPAWN_RULES_ENABLED` off): no respawn; the lone SEAL's death ends the round for the Terrorists and the next round stands a fresh SEAL at its start slot. With the switch on (the loopback's respawn tests) the respawn match: one timed round, the press after 10 s, the respawn records | sections 4, 18, 19 |

**The blast on the player** (research 85 section 12 has the whole table): the thrower is not spared (`FUN_005ac070`
asks no thrower); a wall between the blast and the head stops all of it; each fragment strikes the head 30 %, the body
30 %, each limb 10 % (`.data` `DAT_006508e0` / `DAT_006508d0`, below); the knock (`FUN_0057e770`) lifts a standing or
crouched SEAL at least `f x 50` u/s upward (the push along the line capped at 100; `FUN_0057e770` L441052-441063,
research 85 section 12) in `Fall forward` / `Fall backwards`, then `Land ...` and `Get up ...` (a dead SEAL stays down,
the death camera on it); the ears ring (the mix at 0.35 held 5 s, then faded back over 5 s, `FUN_003410d0`
L241137-241172). Offline and online, through `resolveBlast` in the room.

### 20.1 Placeholders: one added, three resolved from `.data`

- `SOLO_ROUND_PLACEHOLDER` (`net/rules.ts`, the room's `solo`): classic's round 1 starts with the one player, and a
  side with nobody on it is never eliminated (the table above); the game launches only while CheckStateSwitch's unbalance valve (`+0x54`, `mp_team_unbalance`) reads 0, and with a side empty that valve is 0 only when the net game's `+0xa8` byte is set (its writer unread; a fresh lobby reads 0), the team-too-big valve `+0x60` is set, or a launch countdown already runs (r0001 `FUN_002c3cf0` D:L165327-165352, the launch gate D:L165373-165385; r0004 `FUN_002c5960` D4:L174088-174112, D4:L174150-174162; LAN and online alike), so an unmodified game has no one-player round.
  *2026-11-29, R62 (reading, pending review; V0435-READS-2 later1793-one-player-round.md):* both lone-round captures (LATER 1793) were
  RIGGED, a PINE poke of game `+0xa8`; an unmodified lone host never launches (r4 `FUN_002c5960` D4:L174157), so no network-room
  change is owed.
  *2026-12-05:* the original's rule stands as read; the network rooms now depart from it for respawn games on the owner's
  order (`RESPAWN_LONE_START_ADAPTATION`, the next row), so for respawn game lobbies the "no network-room change" above no
  longer holds. Classic games, the Forge and the FF 24/7 lobby keep the original's rule.
- `RESPAWN_LONE_START_ADAPTATION` (match `respawnLoneStart.ts`, re-exported by `gameLobby.ts`; the room option `RoomOptions.loneStart`, match `room.ts`): the
  owner's DEPARTURE from the original on his word, not the original's behaviour -- 2026-12-05, "oh, and allow people to
  start respawn matches by themselves.no other players required in the lobby."; asked which games, "Every respawn game".
  A game lobby's game whose played rules are respawn (`playedRules`) launches with one player seated: the lobby's READY
  and START (`PreMatch`, its respawn predicate), the room's launch, waiting clock, call-off and welcome (`loneStart`, set
  by match `game.ts` for a game that is no FF lobby and by central `bridge.ts`), and the page's `mp_team_unbalance`
  (0 on the `gameLobby` view's `loneStart`). The rule it departs from is `SOLO_ROUND_PLACEHOLDER`'s launch gate above
  (r0001 `FUN_002c3cf0` D:L165327-165385; r4 `FUN_002c5960` D4:L174157). Not taken by classic games, the Forge's lobby
  and room, or the FF 24/7 lobby. False restores the original's rule. Tests: match `test/gameLobby.test.ts`,
  `test/respawnLoneStart.test.ts`; ui `test/screens/gameLobbyScreen.test.ts`.
- `JOIN_TIE_SIDE_ADAPTATION` (viewer `net/lobby.ts`, `placeJoiner`; match `roomBots.ts`): the owner's DEPARTURE from the
  original on his word, not the original's behaviour -- 2026-12-05, MISSION OT.R199 (his words there, verbatim; LATER 2140).
  The original sends a joiner into two even, non-empty teams to the SEALs (section 7's joiner row: `FUN_002bc620`
  L161359-161395, a reading; `assignTeam` keeps it, cited). Here an AUTOMATICALLY placed player on a tie (0/0 included)
  goes to the Terrorists: `Lobby.join`, the queue's promotion, the 24/7 lobby's human balance and a CPU yielding to a
  queued human. Nothing chosen moves: the host's side, a forced clan side, SWITCH TEAMS, the swap queue, a resume, a
  takeover, the rotation's retained side. No setting. Tests: viewer `test/netLobby.test.ts`; match
  `test/joinTieSide.test.ts`, `test/ffSeatSwap.test.ts`. Tests written for the original's seating force it
  (match `test/helpers/originalSeating.ts`).
- `SOLO_IS_NETWORK_READING` (`net/loopback.ts`, 2026-09-30): the single-player match runs the network branch of every
  `DAT_0045a0c1` rule. With the flag clear the game's death camera is mode 2 (`FUN_002980d0` 141363-141369: `+0x168`
  1.0, `+0x14c` 2.5 s, `DAT_004365dc |= 1`, no orbit turn in `FUN_00297a30` 141143-141221, then the campaign's failure
  path 141400-141412); the page takes the network modes 3/6 (141370-141375; `deathCamera.ts` `newDeathCamera`). Also on
  that branch: no wounded groans (`FUN_005a33b0` L460231, single player only) and SELECT holding the scoreboard
  (research 87 section 9). The flag-clear path is the campaign, which has no one-player MP round
  (`SOLO_ROUND_PLACEHOLDER`), so there is no single-player rule to port. Test: `test/deathCamera.test.ts`.

Resolved (read from `game/disc/socom2_game.elf`, file offset = va - 0x4c5380 + 0x2f7a80):

| name (section 16) | value | now |
|---|---|---|
| `LIMB_SPILL_SCALE_PLACEHOLDER` / `LIMB_SPILL_PIERCING_PLACEHOLDER` | `DAT_006508a8` = 0x3e99999a (0.3), `DAT_006508b0` = 0x41200000 (10) | resolved: `LIMB_SPILL`, `LIMB_SPILL_PIERCING` in `net/damage.ts`: a hit on a spent limb is 0.3 of it on the body, through the armour |
| `FRAGMENT_PART_TABLE_PLACEHOLDER` | thresholds 0.3, 0.6, 0.7, 0.8, 0.9, 1.0; parts 00 03 02 01 05 04 (the receiver's copy at 0x6508f8 the same) | resolved: `FRAGMENT_ROLLS`, `FRAGMENT_PARTS`, `fragmentPart` |
| `SHOTGUN_PELLET_RANGE_SQ_PLACEHOLDER` | `DAT_006508b8` 2500, `DAT_006508c0` 6400, `DAT_006508c8` 22500 (squared: 50, 80, 150 units) | resolved: read only; no shotgun in the kits |

Tests: `test/loopback.test.ts` (the join as the host's SEAL, the commands in the room, a grenade at the feet killing the
player through the client, the respawn at a respawn record, classic alone, the close), `match/test/roomBlast.test.ts`
(the solo rules), with research 85 section 12's; `test/localDeath.test.ts` plays the solo classic round through the
page's own `NetPage` (the owner's respawn-off ruling of 2026-09-29): the lone SEAL's death at its own grenade, no
respawn on the press, "ALL SEALS ELIMINATED" / "TERRORISTS WIN!" at 15 s (never a SEAL win for the empty side), the
result 23 s later (Terrorists 1, the SEAL's row -2: the suicide, no bonus), ROUND COMPLETE with the SEALs LOSER, then
round 2 ("STARTING ROUND 2 OF 11") standing a fresh SEAL at its start slot; its respawn-ruleset twin forces the switch
on. E2E owed (no browser this round): `e2e/soloMatch.spec.ts`.

## 21. The flinch, seen by every console (2026-10-02, the owner: "Other players do not see a hit animation on somebody. just the player being hit.")

| value | meaning | citation |
|---|---|---|
| a hit that leaves the victim alive with its overall health (`+0x1044`) lower plays a flinch, unless the cause is a fall (7) or a blast (4) and only where the victim's controller is local (`+0x34` false) | the reaction runs on the victim's own console | `FUN_005a54d0` L461394-461408 |
| the clip: `damanim.rdr` `<PART>_FLINCH_ANIMATIONS[stance]` (table 0x44d230, `part x 0x24 + stance x 0xc`), random in the list | stand: HEAD and RARM `Flinch right arm`; LARM `Flinch left arm`, `Hit shoulder`; BODY `Flinch right arm`, `Flinch left arm`, `Hit stomach01`, `Hit01`; RLEG / LLEG `Flinch right leg` / `left leg`. Crouch `Crouch flinch`, prone `Prone flinch` for every part. Through `animset.rdr`: `seal_flinch_rarm/larm/rleg/lleg`, `seal_crouch_rflinch`, `seal_prone_rflinch`, `guard_hit_shoulder`, `guard_hit_stomach01`, `guard_hit01` (all in `MOTION_P.ZAR`); the `Pistol ...` names have no anim-set entry | `FUN_005a0270` L458712-458827, table read L458783-458785; damanim.rdr, animset.rdr |
| online, a draw of one of the three long hits is drawn again among the list's other clips | the three: `Hit stomach01`, `Hit shoulder`, `Hit01` (`DAT_003dedf0/f8`, `DAT_003dee00` = the anim types of the strings at ELF 0x661d60/70/80); this names the three of §2's row "MP skips three long clips" | L458795-458825; L495301-495303 |
| the clip is started as the actor's motion and, online and local, sent to every console: message kind 0xf with the motion's id | the others play the victim's flinch on their copy of it | `FUN_005a2690` L460025, L460048 -> `FUN_00588ab0` L446015 -> `FUN_002bbaf0` L160773 (`FUN_0030cef0`, to all); anim-set entries flagged `network_log` |
| `FUN_005a2690`'s own refusals (ladder, states 9/10, the long hits playing, `FUN_005a7980`, a 0x40 motion) | not all on the wire: the viewer plays a received flinch over the body's ground play only | `FLINCH_GATE_READING` (`packages/viewer/src/remotePlayers.ts`) |

The viewer (2026-10-02): the room draws the clip (`net/deaths.ts` `flinchClip`) for a non-lethal round, the shotgun's
volley included, and sends `flinch` to every page but the victim's (additive to protocol 9); the page plays it on the
victim's body (`RemotePlayers.flinch`). Before it no page played a flinch: the victim's page showed the health bar's
change only (`hurt`), the others nothing. The victim's own body still plays none (its view unchanged, by the brief;
superseded the same day by MATCH-FIX-2, below).
A launched round's direct hit on a body that leaves it alive flinches it too (`room.ts` `directHit`): under
`IMPACT_HIT_READING` (research 94) that hit is a bullet's, and bullets reach `FUN_005a54d0` as cause 5 (`FUN_005abbc0`
L464731); only the blast's own handler passes cause 4 (`FUN_005a0e70` L459285), which the gate skips. A hit wholly taken
by the part's armour (`MP_ARMOUR`) lowers no health and plays nothing (L461397).

**The victim's own body (MATCH-FIX-2, 2026-10-02; the controller's ruling under the 1:1 mission, the owner told).** The
read, for the local actor (the victim's own console, `+0x34` false):

| value | meaning | citation |
|---|---|---|
| one clip: `FUN_005a54d0` picks it once (`FUN_005a0270`) and hands it to `FUN_005a2690`, which starts that motion on the actor and then sends the same id | the victim plays what the others are sent: the room's one draw must reach the victim's page too | L461401-461405; `FUN_00588bc0(actor, motion, state, 0, 0xd)` L460019, `FUN_00588ab0(actor, 0xf, motion)` L460025 (twin L460042/L460048) |
| before the start, `FUN_0058a4d0(actor, 0)` pops the actor's motion stack (`+0x1c0`, count `+0x1c8`) down while its top is not a motion of kind 1, 0x12 or 0x1a; `FUN_00588bc0` then pushes the flinch | one motion stack, the flinch pushed over the base play; a second hit pops the first flinch and starts its own (no double play) | L460018; `FUN_0058a4d0` D:L446751-446780 |
| the started motion's `+0x28` gets bits 4 and 2 | their readers unread: whether the flinch holds the legs, the stick, the aim or the trigger is not in `FUN_005a54d0` / `FUN_005a2690`, which touch no controller or input | L460021-460024; `FLINCH_LAYER_PLACEHOLDER` |
| refused: the playing motion's `+0x2b` 8 or state 8; states 9 and 10; state 5 (the existing note's ladder); the three long hits playing; `FUN_005a7980(actor, 1)`; a 0x40 motion outside kinds 1/0x12/0x1a; `piVar8[0x3ae]` set | none while dead; none over a ladder | L459896 (9), L459925 (10), L460005-460017 |
| refused too (the review of MATCH-FIX-2, 2026-10-02; corrected by its second review): the whole gate runs only while `FUN_00588030(actor)` is 0 (it tests the motion kinds `DAT_003deed0`/`d8`; when it is not 0 the else branch only sets the playing motion's `+0x2b` to 8, for a death call or with bit 4 of `+0xe1` clear: no flinch); with bit 4 of the actor's `+0xe1` clear a non-death call is not refused but made a kind-8 call (`param_3` 8, the clip `FUN_005a0700(actor, 3)`), and with that bit clear in state 8 nothing runs; a non-death call returns early while the actor plays a motion of kind `DAT_003dee08`, `20` or `48`; any call returns while one of kind `DAT_003dee40` plays (a death call first pops `piVar8[0x3ab]`'s stack) or one of kind `DAT_003dee18`, `30` or `38`; the start also needs `piVar8[0x14a]` not `DAT_0044d400`/`410` and that bit 4 set (L460013) | nine motion kinds (seven, and `FUN_00588030`'s two) and two conditions more, what they are unread: the list is what is read, not a proof that it is all. A flinch is a non-death call on a live actor; bit 4 clear turns it into the death branch's play, not a flinch | L459887-459895, `FUN_00588030` D:L445700, else L460064-460066; L459908-459911, L459939-459955; L459912-459923; L459928-459938; L460010, L460013; `FLINCH_GATE_READING` |
| a death on a later hit: `FUN_005a54d0`'s dead branch calls `FUN_005a2690(actor, clip, 8)`, whose kind-8 branch (`param_3` 8) plays the death clip | the death ends the flinch | L461389; the branch L459978-460003 |
| the first-person eye: `FUN_0029ae50` places it on the body's node `+0x2e8` (research 84 "Where the first-person eye sits") | if that node is posed, the original's first-person view moves with the flinch; which node it is is unread (PLAT-36) | research 84 L397-408 |

The viewer: the room sends the `flinch` event to every page, the victim's included (`room.ts` `flinch`, one draw),
rather than a clip on `hurt`: a `hurt` also goes out for a hit the armour wholly takes (no flinch), and a page from
before it already drops a `flinch` naming its own id, so old pages and old rooms (no `flinch` to the victim) keep
working. The victim's page plays the clip on its own body through the walk as its death clip is played
(`walk.ts` `setFlinchPose`, `netPage.ts`): over the ground play only, dropped when played through, over a traversal
clip or a mover action, and ended by `setDeathPose` (a death, a spawn, a close or a drop); none while dead. The mover
keeps the stick, the look and the trigger (`FLINCH_LAYER_PLACEHOLDER`). In first person the body is not drawn and the
page's eye is `scopeEyeHeight`, not a node (the original's may move; PLAT-36), but the hidden body is posed all the
same (corrected on review, 2026-10-02): the muzzle the local round's leg starts from (`fire.ts`, and the accuracy
pip's `blockedMuzzle` in third person) and the posed root the third-person camera stands on (`walk.setPosedRoot`,
`FUN_0029a950`) follow the clip while it plays (`play.test.ts`).  The
health-drop gate is pinned (`room.test.ts`: a round of 14 at piercing 0 on the body's armour 25, no flinch for anyone).

### 21.1 Placeholders (2026-10-02)

- `FLINCH_GATE_READING` (`remotePlayers.ts`): `FUN_005a2690`'s refusals on the victim's own actor are not all on the
  wire; the page plays a received flinch over the body's ground play only (no traversal clip, no mover action, alive).
  The page's own body takes the same gate (`walk.ts` `setFlinchPose`, MATCH-FIX-2), not the game's own refusals
  (section 21's two "refused" rows, the second added on review: `FUN_00588030`, seven motion kinds, `piVar8[0x14a]`,
  the `+0xe1` bit).
- `FLINCH_LAYER_PLACEHOLDER` (`remotePlayers.ts`): the game starts the flinch through `FUN_00588bc0(actor, motion,
  state, 0, 0xd)` (`FUN_005a2690` L460019, L460042), pushed on the actor's one motion stack after `FUN_0058a4d0` pops
  it to the base play (L460018), its layering over the body's other play unread; the page draws the
  clip whole-body through the traversal seam (a body hit on the run is drawn standing in the flinch, its feet sliding)
  and from the `flinch` event's arrival, about one interpolation delay before the body is drawn at the hit's tick.
  MATCH-FIX-2: on the victim's own page too, from the event's arrival (a round trip after the hit, where the game's is
  at the hit); and whether the flinch takes the victim's control while it plays (the motion's `+0x28` bits 4 and 2,
  L460021-460024, their readers unread) is not read: the page leaves the stick, the look and the trigger alone. The
  whole-body clip poses the page's own body in the scope too (hidden): the muzzle and the posed root follow it in both
  views -- what the game's posed actor gives if its flinch is whole-body, the unread layering.
- `ACTION_CLOCK_START_READING` (`animator.ts`; LATER 3071, 2026-12-19; reading, pending review): a play the animator
  makes for a mover action already under way starts at the action's own clock (`oneShotPhase` of `t / seconds`), not
  at the clip's first key. The original refuses or starts a flinch through `FUN_005a2690` (r0001 D:L460011-460035),
  which pops the stack to its base kind and pushes the flinch (`FLINCH_GATE_READING`): where it starts a flinch over a
  get-up the get-up is gone after it, and where it refuses one (the pop's branch also tests the actor's state against 8;
  states 8, 9 and 10 are unread by name) the get-up plays straight through -- never a second time either way. The port keeps the mover's get-up running under the flinch
  (`FLINCH_LAYER_PLACEHOLDER`), and the animator now shows that action at its own clock when the flinch ends -- the
  port's own second get-up (the body drawn back on the floor, the camera on its posed root dropping with it) removed.
  Whether the body should instead stand at once (the original's pop) is the mover's, named and not built. It also
  changes two other things drawn: a body killed during its get-up (or a dead landing the stick cut) cross-fades to the
  landing's last key where it replayed the landing, and a remote copy first seen mid-action starts at the action's clock
  where it replayed the action whole; a resumed play stands one step behind an unbroken one. **A smaller drop
  remains** (the second reader's run of 2026-12-19, not this seat's measure): the flinch is drawn whole-body and
  standing, so when it ends over a get-up still under way the root falls from the flinch's pose to the get-up's own
  pose at that clock -- from about 10.2 to 5.03 at tick 72 in its run, meeting the no-flinch control's root at tick 75
  -- where before it fell to the floor and rose again. What removes it is not the animator's: the original's pop of
  the get-up at the flinch's start (the body at its base stance after the flinch, `FUN_005a2690`), or the flinch laid
  as a layer over the get-up's body (`FLINCH_LAYER_PLACEHOLDER`'s unread layering). Settles: the
  mover's pop to the base at the flinch's start, read and built; held by `animatorActionClock.test.ts` (its cases 5
  and 6: a death in the get-up, a copy first seen mid-action) and match `hitPoseFlinchGetUp.test.ts` (the room's poser).
- `FLINCH_STANCE_READING` (`net/deaths.ts`): `FUN_005a0270` L458734-458780 picks the stance row from the actor's state
  (7/9/10 stand, 8 and the rest `FUN_0057dbb0`), a stance-change motion's phase (0x11/0x13/0x19) and the `+0x418`
  prone bit; the room reads the body's posture for all of it. HS-064 part 4: the row is the wanted stance after the hit
  too (research 179 §11.6).

### 21.2 The second hit with the same clip (HS-111, 2026-12-22; reading, pending review)

| value | meaning | citation |
|---|---|---|
| each push ends by copying every node's place and rotation as last drawn into the pose the cross-fade leaves from, then sets the fade's length and its time left to the pushed motion's `+0x20` (its `BlendTime`) | every push cross-fades from the pose on screen; the one condition is that the fade length held before it is over 0 | `FUN_0028dc90` D:L135215-135220 -> `FUN_0028e3e0` D:L135389-135410; r0004 `FUN_0028f020` D4:L142985-142990 -> `FUN_0028f770` D4:L143159-143180, unchanged |
| no test there of the motion that was on top, nor of a fade still running | the same clip again fades as another clip does, and a fade cut short fades from where it had got to | the same lines |
| a second flinch pops the first, then pushes its own; the pop takes the same copy | nothing is kept of the first flinch but the pose drawn | `FUN_005a2690` D:L460018-460019, D:L460041-460042; `FUN_0058a4d0` D:L446753-446781; `FUN_0028da00` D:L135042-135044; r0004 D4:L501055-501056, D4:L501078-501079, the same pair in `FUN_005a7f00` D4:L500787-500788; r0004's pop `FUN_0028ed90` takes the copy at D4:L142813 |

*Was:* the port's animator started a cross-fade when its play's key changed, and a one-shot's key was its clip's name:
a second hit drawn from the same clip put the clip back to its first key in one frame, on the drawn bodies, on the
victim's camera (its posed root) and in the pose the room judges rounds against. Now each push has a serial
(`motionPose.ts` `pushSerial`), kept in the slot (`remotePoseRules.ts` `OneShot`: `pushFlinch`, `pushOver`) or by the
own flinch's pose (`walk.ts` `flinchSerials`), carried by the pose (`animator.ts` `TraversalPose.serial`) into the key.
A flinch covered by the fall or by a door's push keeps its serial and is handed back as today. The serial is the port's
own device and goes on no wire. Not proven: the size of the original's step at a second hit, by a capture. Held by
`viewer/test/flinchAgainBlend.test.ts`. Not cured, named: a traversal move (a climb, a dive, a lean) pushed over the same
move is still keyed by its clip alone and would jump; whether a player can reach that is not settled.

## 22. Chris's round fixes, ported (INT-NET-1, 2026-10-02)

The round's small fixes from Chris's browser-beta-v5 (`chris/browser-beta-integration` d578f347, the triage's areas
remote-players, netcode-combat, explosives-equipment and audio), each re-implemented on protocol 9 with his test
adapted and seen failing first on our tree.

### 22.1 The others' death clip kept across older alive snapshots

A page draws the others `INTERP_DELAY_MS` (100 ms, `net/client.ts`) behind the room, but the reliable `kill` event
(no tick) is acted on when it arrives: `RemotePlayers.died` sets the victim's death clip while the body is still drawn
from alive snapshots, and `frame` cleared the clip on every alive snapshot, so the body was drawn dead without its
death clip. The same timing is `FLINCH_LAYER_PLACEHOLDER`'s (section 21.1). The fix is
his: the clip is cleared only on a dead-to-alive change (a respawn); a kill that arrives before the body's first
snapshot is kept (ours already held it in `pendingDeaths`, and the first alive snapshot then cleared it too); a death
still ends a playing flinch (`died`, `stepFlinch`). No value of the original's is changed: it is the page's event
order. `viewer/test/remoteDeath.test.ts` (his two cases and the flinch's). Not changed: a kill whose body is never drawn
dead (a reset racing the snapshot) keeps its clip until the next `died`, which every death calls; the clip still starts
when the dead snapshot is drawn, not at the kill's tick (the event carries none).

### 22.2 The others hear a reload

The original: `FUN_005c2a90` (477379-477560) takes the next magazine, starts the reload's motion (`FUN_005a82e0`) and in
the same step plays the weapon's `ReloadSound` (`+0x98`) at the actor (`+0x1c`), volume 1.0 (477479-477487; the
refill branches' 477508, 477536; research 81 §5). It runs in the kit's frame `FUN_005c0fd0` (476549-476561, when the
`kit+0x820` timer runs out), which the actor update `FUN_005506a0` calls with no test of the controller's locality
(L417907; its one gate, the actor's `+0xf40` byte at L417822, is unread) -- so whichever console runs a reload on its
copy of an actor plays the sound there, at that actor. What is not traced is how a remote actor's kit
comes to run it: the pad's request (`FUN_00594cf0` L453459-453463, `FUN_005c32b0`) reads the local pad
(`DAT_0044f108`); the automatic reload (`FUN_005c5340` L479316-479341) runs in the fire path; and the reload's motion is
not sent as the flinch's is (`FUN_005a82e0` L462786-462946 starts it with `FUN_00588bc0` and calls no `FUN_00588ab0`;
section 21 for the flinch's send). So the reading: a console hears another player's reload where its copy of the
actor reloads; the trigger on a peer is unread. The bolt's and pump's after-shot sound (`FUN_005c3000`, `+0xa0`,
L477643-477646) is played the same way and is not sent.

Ours had the sound for the page's own reload only (`walkSounds.ts`, `audio.onReload`): the page sends `reload` up
and the room told no one. Ported from Chris (his `room.ts` `reloadSound`, `netPage.ts` `deps.reloadSound`), on
protocol 9 as an additive event: once the room takes the magazine (`room.ts` `reload`, after its gates), every page
but the reloader's is sent `{ type: 'reloadSound', id, weapon, at }` -- **`weapon` the item's id** (his carried the
record's name; ours names items by id since protocol 7, as the shot does) and `at` the room's feet. The page plays
the record's sound at the body as it draws it (`RemotePlayers.feet`), the room's feet while none is drawn; an id it
has no record of plays nothing (the shot's fallback to the side's rifle would be another weapon's sound). Tests:
`central/test/room.test.ts` (his case: one to each peer, none to the reloader, none for a refused reload) and
`viewer/test/netPageRound.test.ts`. `REMOTE_RELOAD_SOUND_READING` (`netPage.ts`).

**The others see a reload (REMOTE-RELOAD, 2026-11-09; reading: its review PASS WITH FINDINGS, medium, the folds re-checked PASS, high, `agent-mail/evidence/mega/REVIEWS-RECORDED-IN-SESSION-99.md`).** A tester's report (Discord,
2026-11-09 ~20:06Z: a teammate's reload not drawn after a mid-game join) led to a scope by source inspection that found
the port drew no reload on any remote body at any time: the `reloadSound` above played only the sound. Two pieces of
evidence say the original draws it. (1) `FUN_005c2a90` starts the reload's motion (`FUN_005a82e0`, D:L477479) and plays
the `ReloadSound` (D:L477484) in the one step, so a console that hears a reload on its copy of an actor also starts the
clip there. (2) The owner's observation of the original running (Scotho, 2026-11-09 ~20:55Z, in the controller's seat,
verbatim: "the original does show reloads. confirm if needed for info." -- a playtest observation, not a capture),
which answers research 179's open question (`REMOTE_RELOAD_SOUND_READING`'s row: "a manual reload may have no sender")
in favour of a sender existing. **How** the original carries it is still unread: the copy's record replay
`FUN_002be150` (D:L162221-162480) calls none of the reload starters and the packed player record `FUN_002bd640`
(D:L161854ff) holds no field identified as reload state; the two-console capture (research 206, item 18: B's audio and
B's view of A's body through the reload, amended 2026-11-09) settles it.

The port: the room's `reloadSound` for the hand's reload now also carries the take its lock was set from (`room.ts`
`reload`: `posture`, `moving` = `reloadMoving` of the command's velocity, `family` = `reloadFamily`, `seconds` =
`reloadLockSeconds`), additive under protocol 14 (`net/protocol.ts`: an older page ignores the fields; an event
without them, an older room's, plays the sound alone). The page hands another body's to `RemotePlayers.reload`, which
starts that body's reload clip through `Play.remoteReload` (`WeaponPose.startReload`): the posture's still clip, or the
family's moving overlay (`seal_mv_reload` for the rifle) when the body moved at the take. The copy's play cuts a still
clip on its replicated stick as the page's own (`Play.frame`'s `reloadCut`, `FUN_00550ef0` D:L418182-418185: the
rifle's carried on as the overlay, the prone one ended), and the clip runs out on its own clock. A death on the copy
ends any clip (the body is gone); a flinch ends only a crouched or prone still clip (`Play.stopRemoteReload`,
`WeaponPose.stillHeld`), as the page's own: its flinch ends the still reload's hold (`fire.ts` `reloadEndOfBody`,
family 'reload'), which `walk.ts` `holdReload` makes crouched or prone only (`mover.ts` `reloadHold`), and the room
keeps the lock -- a standing still clip and the moving overlay play on (the review's F1, 2026-11-09; was: every flinch
ended it, under a cite of the knock's lines). A blast's knock is what clears the moving-reload overlay and pops the
stack (`FUN_0057e770` D:L440992-440998: `FUN_005a5da0` the overlay channel, `FUN_0058a4d0` the stack); the page's own
reload ends there (`reloadPopped`), another body's is not wired yet (LATER 811). A reload decided after a worded
turret take, whose clip the room cuts at the take (`mountKitLate`), is told with no take, the sound alone (the
review's F3). The page's own
id is unchanged (its reload drew itself). `REMOTE_RELOAD_MOTION_READING` (`netPage.ts`, 'room event at the take').
Tests: `viewer/test/remoteReload.test.ts` (the clip on the play), `viewer/test/remotePlayers.test.ts` (the entry),
`viewer/test/netPageRound.test.ts` (the routing), `central/test/roomRemoteReload.test.ts` (the room's fields equal
its lock's). Not built: a reload under way at a join or a replay seek is not caught up (the event is transient,
`replay/fold.ts`; the snapshot's still reload hold code is not read into a clip -- no catch-up built on a guess); a
turret's reload sends no take. The bolt's and pump's after-shot clip for another body was not drawn (LATER 810) until
§22.6.

### 22.3 The others' footfalls heard

The original: the footfall (`FUN_005a3570`, 460266-460378; research 81 §4) is called by the actor update
`FUN_005506a0` (L417909) with no test of the controller's locality, so a console sounds the others' steps as its own:
at the foot (`vtable+0x14`, `FUN_005a39b0` 460385-460434), the crawl prone (the left foot's call skipped), else the
step or the stealth step by the controller's stick. Two things are not read: the footfall's own gate on the actor's
`+0xe0` bit (460295), and what a remote actor's controller holds for the stick -- the page takes the replicated ground
motion's forward and right (`BodyState.groundForward/Right`), their larger magnitude as its own walk takes its stick
(`REMOTE_STEP_STICK_READING`).

Ours played the page's own body's footfalls only (`main.ts` `play.onEvent` -> `walkSounds.playEvent`); the others'
`Play`s had no listener. Ported from Chris (his `RemotePlayers` sound callback and `main.ts` call site): each
remote body's `Play` events are taken while it is alive, its footfalls turned into a step by `remoteFootfall`
(`remotePlayers.ts`, the rule in one place, not inline in `main.ts` as his was) and handed to the page, which plays
`GameAudio.onFootstep` with the floor's material under the body's feet. Clip callbacks (`jump_whoosh`) and landings of
the others are not played (as his): whether the original sounds them on another console is not read here.
`viewer/test/remoteFootsteps.test.ts` (new: the rule, a living body heard, a dead one not).

### 22.4 The claymore online: the ground under a charge, the Detonator's owner

Two of Chris's claymore fixes hold on our wire (web sprint 4 M7) and are ported; his own messages are not. The original places
a claymore with its ceiling at the hand (`FUN_005c2430`); the rest of that fix isn't published. The page's copy of another player's claymore goes off at its
owner's Detonator only (`CZKit_DetonateRemoteExplosives` +0xac). The cone's measuring point is left open
(`CLAYMORE_CONE_POINT_READING`). Research 85 §9.7.2 holds the read and its names.

### 22.5 A name that is no item (hardening)

Not the original's behaviour but the page's own robustness (Chris's `select()` refusal, the triage's challenge: port
it). `GrenadeThrower.select` looked the item up on plain objects, so `select('constructor')` found
`Object.prototype.constructor`, passed the slot gate, took it up as the item in the hand and threw from the hand
model's refresh, leaving the pouch broken. Records and counts are now read by own keys only (`gate`, `leftOf`, and
`launchRemote` for the wire's `grenade` kind): such a name is refused, the hand unchanged. His other half (C4 refused)
is not ours: C4 is a kit item here (research 94 §C5.1). `viewer/test/grenade.test.ts`.

### 22.6 The others' pump is heard, their pump and bolt seen (HS-012, LATER 810; 2026-12-22; reading, pending review)

Read in r0004's listing (`socom2_game_r0004.elf.decomp.c`, lines `D4:L`), by source inspection; nothing was measured
running.

**One timer, two endings.** A kit has one timer, `+0x820`. The kit's frame runs it down and, below 0, ends it in one of
two ways (D4:L518305-518324): with a reload owed, the reload (the next magazine, the motion and the `ReloadSound`); else the
after-shot (`FUN_005ca4d0`, D4:L519558-519652: the bolt's or pump's clip and the held weapon's `+0xa0` sound at the actor).
The fire step arms it: no round left, the automatic reload (D4:L521391); more than one left and the timer at 0, the
record's `ReloadDelayAfterShot` (D4:L521408-521414). The pad arms a reload by hand, on the pad's own console only.

**What runs on a peer.** Another player's shot runs the fire step on this console's copy of the kit: the
remote controller's PreTick `FUN_005edbd0` (D4:L539728-539742) -> `FUN_005cdc20` (D4:L521636-521643) -> `FUN_005cc9d0`.
(`FUN_002c3400` is the road of thrown and launched items alone; the first draft cited it.) That path takes no round off the
copy's count; the owner's own path does (from D4:L517318). Two things follow:
- **By this reading a hand's reload makes no sound on a peer; the port still plays it.** The copy does not read empty (one
  exception below), so the automatic reload does not arm there, and no pad arms one by hand. What a peer is sent is the
  reload's motion (D4:L487057-487065, sent by `FUN_002bd790`, received by `FUN_002bd720` D4:L169547-169561), which plays a
  clip and no sound, and no `seal_*reload*` clip has a callback (`viewer/test/golden/motion-rdr.json`, off the disc's
  `motion.rdr`). Nothing was changed for it here: the others' reloads stay audible (`REMOTE_RELOAD_SOUND_READING`, §22.2;
  the owner, 2026-12-22), and whether to follow the original is undecided.
- **The bolt and the pump run on the copy.** "More than one left" holds there, so each shot arms the after-shot
  when no timer runs -- after the owner's last round too. Among the records only the 870's names a sound (`.SHOTGUN_COCK`,
  delay 0.01 s, research 94 §C1.1); the bolt rifles' (0.5 s) is a clip without one.

- **The exception** (`REMOTE_COPY_EMPTY_PLACEHOLDER`, named and not built). A player swaps a weapon he never fired for one on the
  ground: the copy's rounds are cleared (D4:L498973-498977) and the picked-up ones poured into every magazine but the
  loaded one (D4:L514320-514322). His next shot then arms the automatic reload on the copy (D4:L521389-521391): one
  `ReloadSound`, and no pump for that shot. The port pumps.

**Before.** The page drew and played no other player's after-shot.

**The port, the page alone.** `viewer/src/remoteAfterShot.ts` keeps the copies' timers (`RemoteAfterShots`), armed as
`NetPage.drainShots` shows a pull and run once a game frame after it (a copy fires in PreTick, its kit's frame follows in the
same update, D4:L456596-456598); at its end the body starts the after-shot clip
(`RemotePlayers.afterShot`, `Play.remoteAfterShot`) and the record's sound plays at the drawn body (`afterShotSound`). A body
dead or not drawn does neither. A reload begun since the shot (a last round, then a reload inside the bolt's half second)
keeps its clip and the sound still plays: the after-shot plays its sound whatever the clip's answer (D4:L519646-519652), and
the clip is refused while a reload clip is on the body (D4:L510795). A moving shotgun-family reload, which a bolt rifle's
is, is not one that test counts (`IS_RELOADING_UNCOUNTED_CLIPS`), so by reading the after-shot replaces it there and here. An older reload's clip gives way: it runs on the drawn
clock, a little behind the shots. The Xbox Lite page does the same through its own sound and runtime. No room code and no
wire field changed.

**Not modelled, each named.** A second cock: the pump clips themselves carry a callback, `shotgun_pump` (0.35 of the clip;
crouched 0.45; `motion-rdr.json`), whose animation plays `.SHOTGUN_COCK`, so by reading the original sounds it again about
0.3 s after the first; the port's reload layer raises no callback, for the page's own 870 either. A hidden tab, or a held
frame, plays the others' shots and reloads but no pump. The hit pose (`REMOTE_AFTER_SHOT_HITPOSE_PLACEHOLDER`); the body states that refuse the clip on
the copy (a dive, a climb); a launcher's after-shot (the room tells its rounds as throws); the clip and
sound are the fired weapon's, where the original reads the weapon in hand when the timer ends (a change within a bolt's
half second).

**What would settle it.** Two consoles recorded together, one firing the 870 to its last round and a bolt rifle; the
other's audio and its view of that body (research 206, item 18).

Tests: `viewer/test/remoteAfterShotPage.test.ts`, `viewer/test/remoteReload.test.ts`, `viewer/test/remotePlayers.test.ts`, `viewer/test/xboxLiteKeptEvents.test.ts`,
`viewer/test/xboxRemoteRuntime.test.ts`, `tools/test/presentationAudit.test.ts`.

### 22.9 Placeholders and readings (2026-10-02)

| name | what stands in | what would settle it |
|---|---|---|
| `REMOTE_RELOAD_SOUND_READING` (`viewer/src/netPage.ts`) | the room sends `reloadSound` when it takes a magazine; the other pages play the item's `ReloadSound` at the drawn body. By §22.6's reading of r0004 a hand's reload makes no sound on a peer; kept audible, the owner's to decide | two consoles recorded, one reloading by hand and by emptying the magazine |
| `REMOTE_AFTER_SHOT_READING` (`viewer/src/remoteAfterShot.ts`; 2026-12-22, HS-012) | another player's bolt or pump: the copy's own `+0x820` timer, armed by each shot shown when none runs, the last round's included; at its end the clip and the record's sound (the 870's alone) at the drawn body (§22.6) | the same recording, one firing the 870 to its last round |
| `REMOTE_COPY_EMPTY_PLACEHOLDER` (`viewer/src/remoteAfterShot.ts`; 2026-12-22, HS-012) | a copy always has a round, so every shot of a bolt or pump works it: false for the first shot after a never-fired weapon is swapped for one on the ground (§22.6) | the copy's magazines kept on the page; a two-console recording of that swap |
| `REMOTE_AFTER_SHOT_HITPOSE_PLACEHOLDER` (`viewer/src/remoteAfterShot.ts`; 2026-12-22, HS-012) | the room's hit test lays no after-shot clip on the body it judges, so the arms drawn and the arms judged differ while a bolt or pump is worked | `room.ts` starting the poser's clip at its own after-shot pick |
| `REMOTE_RELOAD_MOTION_READING` (`viewer/src/netPage.ts`; 2026-11-09, REMOTE-RELOAD) | the room's `reloadSound` at the take carries the posture, moving, family and seconds its lock was set from; the other pages start that body's reload clip (the still clip of the posture, or the moving overlay) -- that the original draws it is `FUN_005c2a90`'s one step (D:L477479, D:L477484) and the owner's observation of the original (2026-11-09, not a capture) | what the original's wire carries for another player's reload, and when the peer's clip starts: the two-console capture (research 206 item 18: B's audio and B's view of A's body) |
| `REMOTE_STEP_STICK_READING` (`viewer/src/remotePlayers.ts`) | another player's step or stealth step by its replicated ground motion's larger axis; every drawn, living body's footfall heard | what a remote actor's controller holds for `FUN_005a39b0`'s stick floats; `FUN_005a3570`'s `+0xe0` gate |

## 23. The blood on a hit, seen by every page (INT-NET-2, 2026-10-02)

Chris's physical playtests saw blood on a hit on both consoles; his browser-beta-v5 (`chris/browser-beta-integration`
d578f347: `effects.ts` `confirmedBlood`, `netPage.ts`, `test/confirmedBlood.test.ts`) plays `bullet_hit_person` from a
new server combat event once per event on every page, the shooter's included. Ours played nothing on a body: the room's
`shot` went out with `normal` and `material` null when a body stopped the round. The read (INT.R6: the original's route
first):

| value | meaning | citation |
|---|---|---|
| a round's hits are walked nearest first (`FUN_003c9b70`), each through `FUN_003c8920`: the struck polygon's material (`FUN_002dc1d0`), the node's damage handler (`vtable+8`), the mark (`FUN_003d0ba0`), then the impact `FUN_003d22e0(weapon, material)` played by `FUN_00272bb0` at the hit with the normal and the round's velocity | the blood is the material route: the struck node's material names the impact (research 89 §5) | D:L319383, D:L319418, D:L319421, D:L319497-319500 |
| a body's material is `PERSON`: `DAT_003e14f8` is looked up by that name (the string at 0x3fd328) at the effects' load | a body hit plays `bullet_hit_person` (red flashes and streaks) and `.BUL_INTO_BODY` (research 89 §5's row 13) | `FUN_003d03d0` D:L323423; D:L319391 |
| a second hit of the same body by one round (`PERSON`, the node walked up to its root, the round's `+0x78`) plays no mark and no impact | one blood a body a round | D:L319391-319405 |
| the impact has **no test of the damage**: the handler runs, then the mark and the impact whatever it did; their one gate is the repeat body and `DAT_003e1540` (1 on the disc) | a round the armour wholly takes bleeds; a team-mate struck with friendly fire off bleeds | D:L319412-319504 |
| a miss (the range spent, return 4 before the handler) plays nothing | no blood for a miss | D:L319410-319411 |
| online, the damage is applied only from rounds flagged local (`projectile+4` bit 2); `FUN_003c8920` has no such gate | every console walks the shooter's round on its own copy of the victim, and plays the impact there: the blood is not sent, the round is | `FUN_005abbc0` D:L464698; the flag carried onto a projectile `FUN_003d2d70` spawns, D:L325637-325638 |

How a remote player's round reaches a console (the message that starts its projectile there) is not traced; that it
is walked there is read from the local-only damage gate above.

**Built** (protocol 9, additive as the `flinch` was): the room's `shot` is our replicated round. When a body stops it
(`room.ts` `fire`), the shot goes out with the body's point (`to`), the normal back along the round, the PERSON byte
(13: `materialTable`'s two built-ins and the SOILS order) and `body`, the struck player's id -- to every other page;
the shooter's is sent the same as an `impact` event (its own walk met no body: the page converges on the body and stops
there unmarked, research 84 §19). The `impact` is its own type, not the shooter's own `shot` (the INT-NET-2 review's
finding 1): a protocol-9 page built before it draws a `shot` of its own id as another player's round -- a second
muzzle, tracer and report -- and ignores an unknown type, so the change stays additive with the version kept.
The others' pages, the victim's included (third person), play it as any round (`Effects.onRound`: `<HitAnimName>_<material>`,
`bullet_hit_person`); the shooter's plays the impact alone (`NetPageDeps.roundImpact`: no second muzzle, tracer or
report); a `shot` of the page's own id plays nothing. Once a shot event; none for a miss; the armour's whole take and a team-mate bleed (the read above, against
his `damageApplied > 0` gate, which is not taken); the deaths' own effects and the muzzle flash are untouched. His
256-entry seen-set is not needed: a shot event is one round. His combat event is not introduced (the next task).
*Since P12* (2026-11-02, research 219 s3.2; reading, pending review): the page no longer stops its own round at the
body -- it walks past every body at PERSON's 0.97, as the room does, the body unmarked and its blood still the room's
`impact` -- and the `shot` carries `through`, every other world surface the round struck (additive), each page playing
an impact at each (`SHOT_EVENT_THROUGH_READING`): this section's last row, read as every console walking the round.
*Since P12b* (2026-11-02, research 219 s3.2; reading, pending review): a `shot` whose `to` is the first body carries the
round's end beside it (`end`, additive; the walk's stop, else its range spent -- where the shooter's page draws its own
tracer), and the others' tracer runs to it, as every console walking the round to its end would draw it; the impact,
the body hit and the report stay `to`'s (`SHOT_EVENT_BODIES_READING`).
Tests: `central/test/room.test.ts` (every other page's shot, the shooter's impact and no own shot, the armour's take,
no body no PERSON),
`viewer/test/confirmedBlood.test.ts` (his file re-expressed on the shot: the page's routing, and -- with `SOCOM_DISC` --
one `bullet_hit_person` and one `.BUL_INTO_BODY` a body hit, none for a hull hit or a miss).

**Found, not changed** (for the owner and the next task):
- the room stops a round at the first body (`room.ts` `fire`: penetration 0, "flesh is not in the materials' table",
  §1.3), while `PERSON` is 0.97 in `materials.rdr` (research 84 §13: 1.26 of the range kept at piercing 3) and
  `FUN_003c8920` lets the round on past a body (return 2 while within range, D:L319514-319517) -- the original's round
  goes through a body to what is behind it (`BODY_PENETRATION_READING`);
- the room walks every world polygon at `PENETRATION` 0.5 (`roundPath(..., () => 0.5, ...)` in `fire`), where the page
  walks the material table (research 84 §13): a wall the page stops a round at, the room lets 0.65 of the range through.
  **Closed 2026-11-02 (PEN-MATERIAL, reading, pending review):** the room takes each struck polygon's own material
  (`surfaceMaterial`, byte 0 the map's DefaultMaterial; `FUN_003c8920`: `FUN_002dc1d0` D:L319383, `DAT_0044f358`
  D:L319388, +0x24 D:L319473-319476, the cut D:L319510-319516), as the page and `sceneBlast` do
  (`match/test/roomPenetration.test.ts`).

### 23.1 Placeholders and readings (2026-10-02)

| name | what stands in | what would settle it |
|---|---|---|
| `OWN_BLOOD_READING` (`viewer/src/netPage.ts`) | the shooter's page plays its round's blood when the room's `impact` returns (its own `shot` plays nothing), a round trip after the round; the original's console walks its own round at once | none to read: the room's authority (a capture would measure the original's frame) |
| `BODY_BLOOD_MARK_PLACEHOLDER` (*note only*) | the page draws no blood mark: `FUN_003d0ba0` is called for a body hit too (D:L319421) with the PERSON row of `BULLET_MARK_SMALL` (blood 2-3, research 89 §5), but where it lands (the body's nodes, the surface behind, nowhere) is unread -- neither Chris's work nor ours establishes a lasting blood decal. *2026-12-14 (PR 1103's review):* section 23.2 draws no mark and reads none: the 2026-12-13 edit of this row ("the surface behind is read and drawn", the body's own mark "read as half size") belonged to a splat feature taken off that branch before review, and is withdrawn; the row stands as it stood before it | read `FUN_003d0ba0` on a character node; a capture of a hit SEAL and the wall behind |
| `BODY_PENETRATION_READING` (*note only*) | the room stops a round at the first body (penetration 0); `PERSON` is 0.97 and `FUN_003c8920` lets the round on | read the body's nodes' material in `FUN_003c9b70`'s walk (whether each bone's hit carries PERSON's 0.97) and the owner's call |

### 23.2 The blood a head-shot death squirts: a clip callback's drawing on its body (2026-12-13; reading, pending review)

The player's report (2026-12-13, with a clip of the original): a SEAL shot in the head spits blood as its death
animation plays; the page showed the hit's spots and never that. It is not the hit's animation (`bullet_hit_person`,
section 23): it is the death clip's own callback.

Read, r0001 (`FUN_<addr>`, `D:L<line>`) and the disc's data through the repository's readers:

| what | where |
|---|---|
| A clip's callbacks are tested each tick, four slots a clip at most; a slot's record is taken when the clip's phase crosses the record's | `FUN_0028c9e0` D:L134402-134445 (the slots D:L134406-134409, D:L134442; the crossing `FUN_0028c7c0`, D:L134419) |
| The record's zAnim animation is looked up by its name once and kept | D:L134420-134428 (`FUN_0026a250`, D:L134425) |
| It is started on the body: the body's root (its vtable `+0x10`), that object's node at `+0xc`, and the node's `+0x64` pointer in its place where it is set; then `FUN_00272bb0(anim, 1, 2, node, 0)` | D:L134429-134437 |
| Argument type 2 hands the node to `FUN_00270460` | `FUN_00272c30` D:L120442-120465 |
| which drops the animation's kept node pointers and its instance, writes the node into the animation's ROOT slot and resolves the table again | `FUN_00270460` D:L118700-118726 (the slot D:L118724) |
| A named node with no parent byte is found by name under the animation's root node. One the root does not hold is looked for in the world only where the reference allows it: its search mode (the record's bits 19-21, `(byte 2 & 0x3f) >> 3`) is not 1, or it is the root's own reference, or the animation has no root reference; else it has no node. One with a parent byte is found under that parent. A reference whose bit 22 is set and bit 30 clear is not looked for at all. The pointer is kept in the table | `FUN_0026f4e0` D:L118182-118229 (the gate D:L118188-118190; under the root D:L118191-118198; the world's condition D:L118199-118203, the world D:L118204-118217; the parent D:L118220-118227) |
| The byte 0xf9 is the animation's instance, and its root slot's node where it has none | D:L118170-118179 |
| `death_stand_head01`, `02`, `03` and `04` (2.1, 3.7, 2.7 and 3.9 s) each carry `zanim_callback (knife_blood_squirt, 0.1)`, beside `headshot_kill` at 0.05, `toss_radio` at 0.1 and `seal_thud`; `death_crouch_head01` carries no blood callback; `death_stand_chest01` (3.8 s) carries `vomit_blood` at 0; `guard_knife_death` carries `knife_blood_squirt` at 0.433 | `RUN/READERC.ZAR` `motion.rdr` (`viewer/src/motionTable.ts`; the golden `viewer/test/golden/motion-rdr.json`): 6 clips of its 398 |
| Both drawn programs' references on all 34 maps' archives: `NA`, `dummy_node`, `head`, every parent byte 0, bits 22 and 30 clear, the search modes 0, 0 and 1 -- so `head` is looked for under the body only, never in the world (PR 1103's review, 2026-12-14) | the maps' `CZANIM` / `MZANIM` chunks through `@s2u/scene` `readZAnim` (`ZAnimNodeRef.search`); `effectsFromDisc` carries the modes (`nodeSearch`), `clipCallbackBlood.test.ts` reads MP2's |
| `knife_blood_squirt`: nodes `NA`, `dummy_node`, `head`; root `dummy_node`; one sequence: the particle source `knife_blood_spurt_p` on `head`, followed, 2 particles every 0.05 s without end, placed (-1.256, 1.4, 0) in the head's frame, thrown (-10, 10, -4) with 1 of scatter, falling at 20, 0.6 to 0.7 across, living 0.4 to 0.5 s, `effect_spark02.tif` in dark red; a wait of 0.5 s; the source switched off | a map's `CZANIM` chunk (`effectsFromDisc`, MP2; `viewer/test/clipCallbackBlood.test.ts` reads it) |
| `vomit_blood`: the same three nodes; a coin of 0.3; then a wait of 0.08 s and the source `vbd_p5` on `head`, followed, 15 particles every 0.01 s, 38 times | the same |

So a standing SEAL killed by a head shot squirts blood from its head for half a second, a tenth of the way into its
death clip (0.21 to 0.39 s after the kill), and the squirt rides the head as the body falls. The player's clip agrees:
the kill at about 3.85 s, the forward fold (`death_stand_head02`), and a red streak under the head from 4.22 s that
follows it down.

What the page did: the animator emitted each callback (`AnimEvent` `callback`), and only the sound heard it
(`./walkSounds`). No callback's animation was drawn, on the page's own body or another's.

Built (`viewer/src/clipEffects.ts`; drawing only -- no clip, death, hit, damage or message changes):
- `EffectPlace.root` (`viewer/src/effects.ts`): the type-2 argument. A run with a root finds a named node under it
  (`Object3D.getObjectByName`; a body's bones carry its parts' names, `./bodyView`), the root slot and, with no instance,
  0xf9 are the root itself. The particle source's `follow` then reads the head bone's world matrix each tick. *Since
  PR 1103's review (2026-12-14):* a name the root does not hold is looked for in the world only where the original would
  (D:L118199-118203): `./effectData` carries each reference's search mode (`SearchedProgram.nodeSearch`), and mode 1
  under a root with a root reference gives no node. Not built, both named in `rootedNode` as a reading: a reference with a
  parent byte is looked for under the whole root (the original: under that parent only, D:L118220-118227), and the bit
  22 / bit 30 gate (D:L118188-118190); neither drawn program carries either. Nor is a program whose root byte is 0: the
  original stores the type-2 node nowhere then (`FUN_00270460` returns at D:L118700-118701), so its names are looked for
  in the world and 0xf9 has no node, where the port still looks under the root it was given; it cannot happen today --
  both drawn programs' root byte is 1 on all 34 maps (the read of record on 7fd128919f, L3). A run without a root keeps
  the port's lookup as it was, and so differs from the original before this change and still: it finds a mode-1 (LOCAL)
  name in the world, where the original gives a mode-1 reference that is not the root's own no node unless the
  animation has no root reference (D:L118188-118217) -- 6,625 of the 16,919 references on the 34 maps are mode 1 (the
  same read's census, L4; a LATER row, the coordinator's to file).
- The page's own body: `drawClipCallbacks` on `Play.onEvent`, rooted on `Play.bodyGroup()`.
- The others' bodies and the hostages': `RemotePlayers.setClipCallbacks`, each callback with its body's group. *Since
  PR 1103's review:* through the body's one `Play.onEvent` listener, the footfalls' (`listen`), made when either hook is
  set and never twice; none with neither (the map viewer's watcher).
- Both through the one effects engine (`./matchFirearm`), for the match page and `/testroom`. A hidden tab draws none.
  `/testroom` (`./main`) sets the others' hook itself, once: the firearm's own `setClipCallbacks?.` finds none on the
  closures that page lends it (its others are made after it); `./matchMount` lends the real one.
- *Since PR 1103's review:* a body that goes takes its runs. The original lets no animation run on a node that goes:
  `CMission::RecycleEntity` (`FUN_002b2310` D:L155553-155557) hands a recycled entity's node to `FUN_0026ada0`
  (D:L115429-115445), each set to `FUN_0026c240` (D:L116114-116139), each animation to `FUN_00270570`
  (D:L118735-118826): one running, or with a particle source still going (D:L118749-118772), that references the node
  or holds it as its node argument (D:L118774-118788) is stopped with the immediate flag -- its sources' live particles
  removed (`FUN_002707c0` D:L118879-118884, `FUN_00329aa0`) -- and its sources deleted (D:L118807-118817, `FUN_0032a6b0`
  D:L227179). *Codex C93 (2026-12-14):* which entities take that path is read now: `FUN_002b2310` hands the node on
  only when the entity's `+0xe1` bit 5 is set (D:L155553-155557; r0004 `FUN_002b3d20` D4:L164137-164141), and the one
  writer of that bit is CTCreate::Tick (`FUN_005dd990` D:L493188; r0004 D4:L535371), on the actors a zAnim create
  command makes -- never a player's body. `RecycleEntity`'s callers are that command and an AI corpse's post-mortem
  (`FUN_0056ee80` D:L432681). So a player's respawn stops nothing: the port's copy keeps its group and the run draws
  on (`setClipCallbacks`' `gone` is no longer called at a respawn). What the original does with an animation on a
  player's node when that body leaves is unread, and the port must destroy its object then: it stops what is rooted on
  a body object it destroys, `BODY_GONE_EFFECTS_PLACEHOLDER` (section 23.3) -- another's at `remove` (its player gone, a
  side, type or appearance rebuild, a room's clear: `Effects.stopUsingNode`, its sources and their particles by
  `ParticleGeometry.drop`), and since C93 the page's own at its replacement (`OwnBody`'s new `gone` op, wired in
  `./matchMount` and `./main` to `MatchFirearm.clipBodyGone`). `FUN_00270570`'s other branch -- an animation already
  in its cleanup only has its matching references cleared (D:L118789-118801) -- has no counterpart: the port runs a
  run's cleanup at once (`EffectRun.end`), so no run is ever caught in it. A round's end stops them all
  (`Effects.clearRound`, `ROUND_END_EFFECTS_READING`), a new map too (`reset`). Unread still: whether the node
  `FUN_002b2310` hands over -- the entity's `+0x28` (`FUN_0029ed20` D:L144922-144926) -- is the node the callback rooted
  its animation on -- the body object's `+0xc` node, or that node's `+0x64` (D:L134430-134434); it matters only for an
  entity with bit 5 (the read of record on 7fd128919f, L5).
- *Not drawn* on the Xbox lightweight renderer (`viewer/src/xboxPrototype/`; `XBOX_CALLBACK_DRAWN_PLACEHOLDER`, *note
  only*, section 23.3): its `remoteRuntime.ts` drives the others' bodies without `RemotePlayers` with a listener of its
  own, and `walkingRuntime.ts` hands the local play's events to the sound alone, so neither blood animation shows there,
  on its own body or the others'. That renderer has an effects engine (`walkingEffects.ts`): the gap can be closed.
- A body first seen already past the callback (a late joiner's, a kept death) crosses nothing, as the original's test
  is the crossing. *Codex C93 (2026-12-14):* a death the page heard happen crosses from its clip's START on its first
  key. The page poses a death by its clock, so that first key is already a step in -- another's `deadFor` is stepped
  before its pose (`RemotePlayers.frame`), the page's own reads the wall clock since its kill (`NetPage`) -- and the
  animator took a new move's first key as both ends of its crossing, so `death_stand_chest01`'s `vomit_blood` (at 0)
  was never rolled. The original crosses from the phase before the tick's advance: `FUN_0057a330` keeps it
  (D:L438871), advances the play (D:L438901), reads it after (D:L438995) and hands both to `FUN_0028c9e0` (D:L439009),
  inclusive (`FUN_0028c7c0` D:L134339-134343); a clip pushed at the kill starts at its start, and its first ADVANCING
  tick crosses from 0: the new play is held one advance (`FUN_0028dc90` sets flag 8, D:L135209-135212;
  `FUN_0028c4f0` consumes it without advancing, D:L134241 / D:L134257), then advances by that tick's dt, which has no
  upper clamp (RCNT0 times the scale, D:L304762-304764; the actor stores it as given, `FUN_00551ec0` D:L418488), so a
  long first frame fires every callback up to it, late, and drops none. Built: `TraversalPose.from` (0) and
  `forwardOnly`, set by `deathPose`'s `live` -- the page's own kill, and another's death heard through
  `RemotePlayers.died` (before its body is built too; *was* on its first posed key only; *since Codex C93b-1 and the
  whole-suite box's LATER 939 red, 2026-12-16:* its token rides every key and a copy rebuilt while dead keeps it, so the
  rebuilt copy poses as its twin and crosses the start only if no animator took it before); a joiner's corpse
  (`hydrateCorpse`) is not live, and still crosses nothing behind its first key. The animator reads `from` on a new play's first key alone. *The two paths differ in one
  thing (the delta review of fe2b66d431, 2026-12-15):* the page's own pose runs on the wall clock since its kill, so a
  stretch with no frame lands on its first key -- it crosses from 0 however late, unless the page drew nothing since the
  kill (`OWN_DEATH_HIDDEN_ADAPTATION`, below); another's runs on the page's clamped frame clock from the heard kill, so
  its first key is never more than one clamped step in (its token taken by the animator that steps it, C93b-1).
- The root handed is the body's group, the bones' parent. Whether the original's `+0x64` pointer is that node or the
  root part's own, `head` is found under either.

Tests (`viewer/test/clipCallbackBlood.test.ts`): the node found under the root and followed (unit); the hook's rule
and the page's wiring (unit); a remote body's callback reaching the hook (unit, the body and the play mocked); the four
head deaths, the chest death and two that carry none through the page's animator (the fixtures' `MOTION_P.ZAR`,
`READERC.ZAR`, `MP2.ZDB`); and with `SOCOM_DISC` the two programs run on a body. Not yet seen rendered in a browser
beside the clip. *PR 1103's review (2026-12-14):* the box's five reds in `remoteFootsteps.test.ts` were this change's --
both body builders added a second, unconditional `play.onEvent` listener to every body, where the footfall hook's
contract is one listener a body and none without a hook (no footfall was lost in play: the footfall listener stood
first and whole); one listener serves both hooks now. Added (unit): the one listener and a hook set later, the gone
hook at a respawn and a leaving, `stopUsingNode` (another body's and an unrooted run go on), and the search-mode rule;
(dev-disc) both programs' references read as above.

How the two drawn animations meet the ways a page comes to a death (Codex C93's questions, 2026-12-14). TEST: a test
holds it (`viewer/test/clipCallbackBlood.test.ts`, `clipCallbackTiming.test.ts`; unit, or the fixtures' data through
the page's animator, or `SOCOM_DISC`); READING: the code read, no test drives that path. *The hub review of
6bb85cf4fe and its delta (2026-12-15):* every TEST row below has run green on the hub at 05e2e8625f or later.

| event | `knife_blood_squirt` (the standing head deaths, phase 0.1) | `vomit_blood` (`death_stand_chest01`, phase 0, a 0.3 coin) |
|---|---|---|
| the page's own first frame late on a visible page (0.09, 0.11, 0.15, 0.25 s) | TEST: `clipCallbackTiming` "the own first frame late on a visible page": the squirt once | TEST: the same: `vomit_blood` rolled each time |
| a live death, its first key a step in (1/60, 1/30, 0.05 s) | TEST: the animator; another's body end to end (`RemotePlayers` frames to the animator) | TEST: the animator; another's body end to end; the page's own (`NetPage`'s kill, its first sample 40 ms in) |
| a late joiner (`hydrateCorpse`, 1.5 s dead) | TEST: crosses nothing | TEST: crosses nothing |
| a reconnect | READING: `NetPage.reopen` clears the copies (`remote.clear`: the gone hook stops a running squirt, BODY_GONE_EFFECTS_PLACEHOLDER), the welcome lays the corpses through `hydrateCorpse` (not live) | the same |
| a replay seek forward across a death | READING: the seek folds the events (none played) and its welcome lays the corpse at its age (`hydrateCorpse`): no blood; a step forward plays the kill (`died`): live | the same |
| a replay seek back across a death | TEST: the seek stops every rooted run (`clipCallbackWiring` "the seek calls the firearm's stopBodyEffects"; `clipCallbackBlood` "every rooted run stops and its particles go"), and the body drawn alive at an earlier tick hands its group on (`clipCallbackBlood` "alive drawn again at an earlier tick") | the same tests; READING for this program (the same engine path) |
| the player's view's lead switch (a body drawn alive again, `lead` ticks late) | TEST: `clipCallbackBlood` "alive drawn again at an earlier tick (the lead switch, a seek back)": handed to the gone hook, its blood stopped | the same test |
| a respawn inside the effect's life | TEST: a respawn at a later tick hands nothing on (`clipCallbackBlood` "a body the page destroys...", and "...a respawn at a later tick is not"). READING: a player's respawn never calls `RecycleEntity` -- its only direct callers are `FUN_0056ee80` D:L432681 and `FUN_005dd990` D:L493142 (r0004 D4:L473173, D4:L535325) -- and what the respawn's own rebuild (`FUN_00598b90` -> `FUN_00599b60` D:L455158 -> `FUN_00553ea0`) does to an animation on the node is unread; moot live: a respawn comes only past 5.0 s dead at zero alpha (research 91 s4.1, `FUN_00592560` D:L451680-451701; the room waits 10 s, `room.ts` RESPAWN_PRESS_S / RESPAWN_FADE_S), while the squirt's last particle is gone about 1.31 s after the kill (0.92 s after its start, 0.21-0.39 s in) and `vomit_blood`'s 0.58 s after it (dev-disc, MP2: the hub review's run). The case arises only through a page-made revival (the rows above) | the same |
| the body destroyed (a leave, a rebuild, a room's clear; the page's own replaced) | TEST: handed on (`remove`, `OwnBody`), stopped and its particles gone (`stopUsingNode`) -- BODY_GONE_EFFECTS_PLACEHOLDER | TEST: the same engine path (`stopUsingNode` on the squirt's shape); READING for this program |
| the body destroyed after the squirt's source switched off and its run ended (past 0.5 s) | TEST (*Codex C93b-2, 2026-12-16: not a parity fault*): `clipCallbackBlood` "the squirt switched off and ended before the body goes": its last sparks fall on; switched off but still running, they go. READING: the original's node stop takes a finished animation only while a source of it is active or draining (`FUN_00270570` D:L118749-118772; `FUN_002707c0` D:L118847-118866), the run's end drains only a source active then (D:L118555-118567; `FUN_00329ab0` D:L226749-226755), and a switch-off marks no drain and removes no particle (`FUN_00329ac0` D:L226758-226779) -- as `ParticleGeometry.holds` answers. A replay seek (`stopRooted`, a browser adaptation) keeps the same rule | READING: the same rule |
| a spectator switching target | READING: no body is made or destroyed; the run stays on its own body -- except under the player's view, where the body left goes `lead` ticks late (the lead switch's row) | the same |
| a round's restart | TEST: `Effects.clearRound` stops the run, every particle gone | READING: the same path |
| the first sample a positive phase on every callback touched | TEST (above) | TEST (above) |
| the last hop: drawn in the page's scene | TEST: a visible particle batch under `Effects.object`; READING: the page adds that object to its scene (`./matchFirearm` `scene.add(effects.object)`); SOCOM_DISC: the disc's program emits at the head | READING: the same object; SOCOM_DISC: the disc's program emits over 100 about the head on a passed coin |
| a hidden tab | TEST: draws none (`drawClipCallbacks`); the page's own kill heard while hidden, its first frame 20 s later on return, crosses no callback at all, blood or sound, the corpse settled (`clipCallbackTiming` "the own kill heard in a hidden tab"); the page hidden 0.3 s after a kill it saw, before the first frame: nothing behind that first key, a corpse 0.3 s into its clip, the squirt still ahead of it fired once (`clipCallbackTiming` "the page hidden 0.3 s after a kill it saw") -- OWN_DEATH_HIDDEN_ADAPTATION | the same tests: `vomit_blood` (at 0) not rolled |
| a replay seek back INSIDE a death (the corpse re-laid younger) | TEST: `clipCallbackBlood` "a replay seek back INSIDE a death": no squirt at the seek frame, one at its moment after it (forwardOnly) | READING: the same rule; `clipCallbackBlood` "a seek back across the kill" holds one roll a viewing |
| a replay seek forward inside a death | TEST: `clipCallbackBlood` "a seek forward inside a death": nothing fired again; *Codex C93b-3 (2026-12-16; a browser adaptation):* a seek's re-lay of a copy already drawn (`hydrateCorpse`) hands a fresh token with no `from` (`deathPose`'s `relaid`), so its first key crosses nothing behind it whichever way the playhead went -- "across the squirt's moment (0.17 s re-laid at 0.8 s)": no squirt (was: fired at the destination); "short of the squirt's moment (0.1 s at 0.25 s)": once, after the seek | READING: the same |
| another's death heard before the page's clips came, or before its body's animator was built | TEST (*Codex C93b-1, 2026-12-16*): `clipCallbackBlood` "another's head-shot death heard before the clips came...": the squirt once, on the first key posed after they came (was: none) | TEST: `clipCallbackBlood` "another's death heard before the page's clips came" and "...whose body's animator first steps at the fourth posed key": `vomit_blood` rolled once, on that first key (was: none) |
| the page's own animator rebuilt mid-death (`Play.rebuild`) | TEST: `clipCallbackTiming` "the own animator rebuilt mid-death at its second key": once across the two animators (the token alone holds it; without it, red) | the same test |

The gaps the matrix leaves: nothing rendered in a browser yet (the reviewer's owed check: a chest death under a 150 ms
stall); and the original's own reading for a leaving player's node (BODY_GONE_EFFECTS_PLACEHOLDER). *2026-12-15:* the
rows once marked "owed" have their runs: hub at 05e2e8625f and 1c8fc7f14a (clipCallbackBlood, clipCallbackTiming,
clipCallbackWiring green), and the RED at f8338e9674 run by the reviewer (6 failed for their reasons).

*The hub review of 6bb85cf4fe (2026-12-15), built at 3408f5e412 by reading:*
- **F1, the page's own first frame late.** The page's own death pose runs on the wall clock and a kill heard while the
  tab is hidden (no animation frame) was first sampled at the return: its first step crossed the whole clip -- the
  squirt on a corpse dead 20 s, `vomit_blood` rolled, the clip's `seal_thud`, `headshot_kill` and `toss_radio` heard at
  once; and an own animator rebuilt mid-death would roll again. *Was (3408f5e412-fe2b66d431):* a 0.1 s look-back,
  LIVE_CALLBACK_STEP_ADAPTATION, called "the pages' frame-step clamp" -- wrong twice (the delta review of fe2b66d431,
  D-F1): the own pose runs on the wall clock, not the clamped step, and it dropped `vomit_blood` on any visible page
  whose first frame came over 0.1 s after the kill, where the original never drops it. *Now (05e2e8625f, the
  coordinator's ruling):* the first step of a death the page saw begin crosses from phase 0 however late, as the
  original's first advancing tick does (above); the one exception is OWN_DEATH_HIDDEN_ADAPTATION (section 23.3): the page
  drew nothing (`NetPage.displayIdle`, its existing reader; its existing `visibilitychange` listener marks the death)
  between the kill and that first step -- then nothing behind the first key, a corpse drawn mid-clip, as a joiner's.
  The own kill's token (`TraversalPose.start`) is taken by the first animator that crosses it, so a rebuild rolls
  nothing again. *Was (to 790ac4c979):* the remote path's flag was cleared on the copy's first dead frame whether or not
  that frame posed a key. *Now (Codex C93b-1, 2026-12-16):* the remote copy holds its death's token too
  (`deathStart`), handed with every key and taken only by the animator that steps one, so a death heard before the
  page's clips came (the test room loads them late) or before the body's animator was built still crosses its start on
  the first key stepped, late -- as the own path's late first frame does.
- **D-F2, a seek back inside a death** (the delta review of fe2b66d431). The seek's welcome re-lays a kept corpse
  younger, and the kept animator fired the crossed range backwards at the seek frame, then again forward. A death's
  keys are `forwardOnly` now (the original only advances a death): a key that goes back fires nothing and re-arms the
  crossing from itself, so playing on fires each callback once, as a fresh viewing.
- **F2, a dead-to-alive change the page makes.** A replay's seek stops every rooted run (`Effects.stopRooted`,
  `MatchFirearm.stopBodyEffects`, the action part's seek listener), and a body whose drawn tick goes back while it goes
  from dead to alive (the player's view's lead, a seek back) hands its group to the gone hook. Both browser adaptations:
  the original moves no body back in time. A live respawn's tick goes on: nothing changes there.
- **L1.** The entity constructor `FUN_0029ee10` clears `+0xe1` bit 5 (D:L144981, the `& 0xffffdfff` on the `+0xe0`
  word; r0004 D4:L153071), so a pooled entity cannot inherit it.

The cap (the review's question, 2026-12-14): `vomit_blood` (15 particles every 0.01 s, 38 times: 570 a run) has no
instance cap -- its flags 0xa2 carry the copy bit with a limit of 0 (`effectInstanceLimit`, `viewer/src/effects.ts`;
`CZAnim::GetAvailable` `FUN_00270ef0` D:L119142-119214) -- so several chest deaths at once each run their own. What
bounds them is the live particle cap, `MAX_PARTICLES` = 5000 (`viewer/src/particleGeometry.ts`, the game's sort of up
to 5000, `FUN_00326c30`): past it a spawn is refused, about eight such runs at once. Whether the original's live list
refuses a spawn past 5000 the same way is LATER 725's question, open there: its first look points the other way -- the
original's spawn takes a record off a free list and makes a new one when the list is empty, the 5000 being the draw's
sort limit -- so past the cap the port may drop particles (every effect's, not only the blood's) the original draws.

### 23.3 Placeholders and readings (2026-12-13)

| name | what stands in | what would settle it |
|---|---|---|
| `CALLBACK_DRAWN_READING` (`viewer/src/clipEffects.ts`) | of the callbacks' animations the page draws two, `knife_blood_squirt` and `vomit_blood`; the original starts every callback's animation on the body. Not drawn: `show_radio`, `hide_radio`, `toss_radio` (24 death clips; the body's `h_radio`, `handheld` and `toggle` nodes, which the page's bodies do not hold), `show_cigarette`, `toss_cigarette`, `cigarette_flame`, `cigarette_smoke`, `cigarette_whisps`, `vomit` (the guards' idles) and `cold_breath` (its condition's command 70 unread, research 89) | each read and drawn in its own task: the radio's and the cigarette's nodes on the body first |
| `BODY_GONE_EFFECTS_PLACEHOLDER` (`viewer/src/clipEffects.ts`; added 2026-12-14, Codex C93) | the page stops what is rooted on a body object it destroys -- another's at `RemotePlayers.remove` (its player gone, a side, type or appearance rebuild, a room's clear), its own at `OwnBody`'s replacement -- each run stopped, its particles gone (`Effects.stopUsingNode`); not at a respawn. The original hands a recycled entity's node to its animations only with `+0xe1` bit 5 (`FUN_002b2310` D:L155553-155557), set by CTCreate::Tick alone (`FUN_005dd990` D:L493188), never on a player's body; what it draws for an animation on a player's node when that body leaves is unread | a read of the player-leave path's node deletion (whether the node is kept, pooled or freed with the animation on it); a capture of a player leaving during a head-shot squirt |
| `LIVE_CALLBACK_STEP_ADAPTATION` (*retired* 2026-12-15, replaced by OWN_DEATH_HIDDEN_ADAPTATION; was `viewer/src/motionPose.ts`, 3408f5e412-fe2b66d431) | was: a 0.1 s look-back on a heard death's first step, said to be "the pages' frame-step clamp"; removed by the delta review of fe2b66d431 (D-F1): it dropped `vomit_blood` on a visible page's late first frame, which the original never drops | -- |
| `OWN_DEATH_HIDDEN_ADAPTATION` (`viewer/src/netPage.ts`; added 2026-12-15, the delta review of fe2b66d431, D-F1; a browser adaptation) | the page's own death crosses its clip's callbacks from phase 0 on its first posed step however late it comes (the original's first advancing tick: `FUN_0028dc90` D:L135209-135212, `FUN_0028c4f0` D:L134241 / D:L134257, `FUN_0057a330` D:L438871-439009, dt unclamped D:L304762-304764) -- except when the page drew nothing (`NetPage.displayIdle`: hidden since the kill) before that first step: then nothing behind its first key, as a joiner's corpse; the original has no hidden page | an adaptation: kept while a page can be hidden |
| `XBOX_CALLBACK_DRAWN_PLACEHOLDER` (*note only*; added 2026-12-14, the read of record on 7fd128919f, L2) | the Xbox lightweight renderer (`viewer/src/xboxPrototype/`) draws no clip callback's animation: its `remoteRuntime.ts` listens to the others' plays itself and `walkingRuntime.ts` gives the local play's events to the sound only, so neither `knife_blood_squirt` nor `vomit_blood` shows there, on any body | built, not read: `CALLBACK_DRAWN_READING`'s two drawn on that renderer's effects engine (`walkingEffects.ts`), rooted on each body |
