# 463. ROOM-BANS: a host's weapon bans and grenade limit for a CUSTOM game (an adaptation, PR #1112)

*Simulation track (what a body spawns with, picks, re-chooses and takes from a body, and a CPU's kit), the wire (an
additive `bans` field) and stored data (`GameRecord.bans`). Written 2026-12-16 by the fixes seat of pull request #1112
(branch `agent/weapon-bans-fixes`, cut from the authoring branch's head c31a853ceb on `origin/main` 0d13ef0792), from
the review of #1112 at c31a853ceb and its four fix-before-landing findings. The feature has NO ORIGINAL: everything it
adds is an adaptation, labelled `*_ADAPTATION` (§9); what the original has (§1) is at research 362's and 163's level.
The decompilation is `socom2_game.elf.decomp.c`, cited `FUN_<addr>` / `D:L<line>`, nothing pasted.*

## 1. What the original has (reading; research 362, 163, 203)

- **CREATE GAME's EQUIPMENT row has five stops.** Its CROSS runs `SetEQ_limit_valve`, which steps `EQlimit`
  0 -> 1 -> 2 -> 3 -> 4 -> 0: No limitations, Pistols only, Shotguns only, Snipers only, No Bombs (research 163 §1, its
  row table; research 203 §1). Nothing in the original bans a single item, caps the grenades a kit carries, or offers a
  sixth stop.
- **The limit rides the game's stats.** GameStats byte 5 is `EQlimit` (`FUN_002f7c40`, D:L196715-196735; research 362
  §1). Each preset rewrites named valves and every character's kit (`SetMPWeaponValves`, `SetMPCharWeaponValves`, read
  off the original's `RUN/UIZANIM.ZAR` through the repository's readers; research 362 §2), and the room applies it (research 362 §3; the port's `viewer/src/equipmentLimit.ts`).
- **Re-read for this note (2026-12-16, by a seat that did not write 362):** `FUN_002f7c40` opens at D:L196715 of the
  decompilation (source inspection); the scripts' transcription re-run through its own test,
  `packages/viewer/test/equipmentLimit.test.ts`, with the disc present (10 passed, none skipped: a dev-disc run). No
  capture of the original was compared.
- **9 lethal grenades is the original's own most.** The M67 (121) and the HE (126) each hold `Ammo_Capacity` 3 with
  `NumMags` 1 (the port's transcriptions, proven equal to `RUN/ZWEAPON.ZAR` by `scene/test/projectile.test.ts`; pinned
  again by `viewer/test/roomBans.test.ts`), and a kit has three equipment slots (research 94), so 3 x 3 = 9.

## 2. What the adaptation adds (each part labelled; no original)

- **A sixth stop, CUSTOM** (`CREATE_GAME_CUSTOM_ADAPTATION`, `ui/src/screens/createGameCustom.ts`): after No Bombs the
  row turns to CUSTOM, which opens the page's panel (`CUSTOM_PANEL_ADAPTATION`, `viewer/src/createGameCustomPanel.ts`).
  CUSTOM sends `EQlimit` 0 (no preset) with the bans beside CreateGame1's fields, never inside them. The panel answering
  nothing banned at the DEFAULT limit ends CUSTOM, as RESTORE DEFAULTS does.
- **The ban list** (`ROOM_BANS_ADAPTATION`, `viewer/src/roomBans.ts`: one module, read by the page's ARMORY, WEAPON
  EXCHANGE, the room and the bots): ascending distinct item ids, each `bannable` -- an item with a valve that is no
  pistol, no C4, no launcher's round, has a record on the disc, and is offered by some multiplayer map: **42 items at
  most** (`BANNABLE_ITEMS`); the F2000 (63), the red smoke (127) and the satchel (152) are offered by none of the disc's 22
  MP maps (`OFFLINE_ONLY_ITEMS`, pinned by the module's dev-disc test).
- **The lethal-grenade limit, 9 / 6 / 3** (`GRENADE_LIMITS`; 9 the DEFAULT, the original's own most, §1): counted by the
  SLOT for a kit and a pick (one slot holds `LETHAL_GRENADE_SLOT` 3, so 6 and 3 are two slots and one: `lethalOver`,
  `grenadeCapAllows`), and by the GRENADE for a walk-over (`takeEquipment`'s `lethalLimit`). It holds per life: the kit
  is rebuilt at each spawn.
- **The floor** (`SIDE_SLOT_CORE`, `closedSlot`, `bansLeaveEverySlot`): every side keeps one of its core primaries (the
  primaries its ARMORY scroll admits on every MP map) and enough core equipment to fill three equipment slots under the
  limit, read off the disc's 22 MP maps' `mission.rdr` valves and pinned by the module's dev-disc test. Checked by the panel (it refuses the press and says why).
- **A banned item in a type's own kit is swapped, not removed** (`bansKit`): a gun for the next allowed one of its kind
  in the ARMORY's own scroll order, a primary with none of its kind left for the next allowed primary; what it brought
  kept only when the replacement takes it; a primary put in takes what a pick of it installs (`@s2u/scene`
  `launcherFill`: an M203 rifle's M203 and FRAG in slots 2 and 3, `FUN_0023fef0` D:L89307-89313, r0004 `FUN_00240010`
  D4:L95703-95709; a single-slot launcher its round in slot 2; the review of 2db545d0df, `roomBans.test.ts`, red before
  its cure, with the dev-disc MP1 case and the scenario check); an emptied equipment slot filled in `FILL_ORDER` (a
  lethal grenade while the limit has room, the 2X AMMO, the smoke, then the scroll order, the flashbang last -- the
  ORDER is open, §8).
- **The game list and the details popup** (`GAME_LIST_BANS_ADAPTATION`, `central/src/lobby.ts`): a listed CUSTOM game
  carries its bans, so the briefing room's details popup says `EQUIPMENT CUSTOM`, `GRENADES 6 MAX` and the banned items.

## 3. The owner's rulings (decided)

- **Ruled in, ON FOR EVERYONE:** the owner's decision of 2026-12-16 in the main controller's seat (the controller's
  R2933; MISSION's ruling number comes with the landing): the feature is a labelled adaptation, and CREATE GAME's
  EQUIPMENT row gains the sixth CUSTOM stop for all players. Its rules as built (the swap, the floor, the walk-over cap,
  the items offered) are ruled in with it; the code cites R2933 where it cited the authoring seat's requests.
- **Ranked counts in a banned room:** the owner's decision of 2026-12-16 in the main controller's seat (the controller's
  R2934), "Yes: they count" to "Should a game with custom bans count for ranked?": the code is unchanged
  (`viewer/src/roomBans.ts:30-31`, "Ranked play is unchanged in such a room").

## 4. A room with no bans is the original's

The review of #1112 (F4) found one change in a room with NO bans: the room handed the walk-over the limit's DEFAULT 9,
so of two granted lethal entries the second was un-granted and left lying where the original clears a granted entry
whole whatever fitted (`FUN_003cfc40` D:L323024-323047, `bundleEquipment.test.ts`'s header; reading, pending review).
The cure (`match/src/room.ts:10532`): at the limit's DEFAULT 9 the room hands no limit (Infinity) -- with no bans, and
(the readers' LATER (a), taken 2026-12-16) in a room that bans items but leaves the limit at 9, as 9 means no limit
everywhere else; only a lowered limit (6, 3) caps a walk-over. Held by `match/test/roomPickups.test.ts:1157` (a real
Room, the real walk-over, both cases, each red before its cure). Every other use of the bans or the limit, read for a
room with none (`NO_BANS`, `hasBans` false):

| Use | Unchanged with no bans because |
|---|---|
| The welcome's and the staging push's `bans` (`match/src/room.ts:4404`, `match/src/game.ts:1428`, `central/src/bridge.ts:1563`) | each is `hasBans(...) ? { bans } : {}`: no field |
| A type's kit (`Room.typeKit`, `match/src/room.ts:7229-7235`) | `bansKit` returns the kit untouched when `!hasBans(b)` (`viewer/src/roomBans.ts:261`) |
| The pick valves (`Room.armoryValves`, `:7244`) | `bansValves` returns the same map when no item is banned (`roomBans.ts:190`) |
| The `loadout` request's limit (`:7378`) | `lethalOver` with 9 allows three lethal slots, every equipment slot: `roomLoadout.test.ts:483` |
| The walk-over (`:10532`) | Infinity: `takeEquipment`'s own default, as on `main` (`roomPickups.test.ts:1157`) |
| A stored ARMORY record (`Room.storedProfile`, `:12841`) | `bansValves` and `bansKit` return their input; `grenadeCapAllows` and the finished kit's `lethalOver` (`:12854`) with 9 allow a third lethal slot: `roomLoadout.test.ts:470`, `:490` |
| A CPU's kit (`bots/armory.ts` `botLoadout`; `bots/matchBots.ts:667`, `:779`) | the valves and kits as above; `lethalOver` never past 0: `botRoomBans.test.ts:73` |
| The page's ARMORY and WEAPON EXCHANGE (`armoryState.ts:307`, `:410`; `matchExchange.ts` `context`) | the same functions under `NO_BANS` |
| The pipe and the store (`match/src/pipe.ts:470`, `:481`; `central/src/serviceStore.ts:563-566`) | an absent key passes and stays absent |

## 5. Where the room enforces, and the test that holds each

This part isn't published.


- **ROOM-BANS-REFILL (2026-12-22, a player's report of 2026-12-17, B355; an adaptation, pending review):** a sniper with
  the thermal scope could not be changed for another gun. A sniper leaving refills the scope's slot with the next item of
  the file's order, the M67 (r0001 `FUN_0023eca0` D:L88823-88840 with `FUN_0023b9b0` D:L87106-87180; r0004
  `FUN_002d25e0` D4:L182411-182433 with `FUN_002d3fc0` D4:L182817 on; the port's `pick`, `autoFill`). The original has no
  limit, so nothing there refuses it; under a lowered one that grenade could pass it, and WEAPON EXCHANGE went back to the sniper; the ARMORY passed over every such gun. Now each slot the PICK filled with a
  lethal grenade past the limit takes `FILL_ORDER`'s next item (the 2X AMMO, the smoke, then the scroll order), as a pick
  added to the list (`viewer/src/roomBans.ts` `pickWithinLimit`, used by `matchExchange.ts` `confirm` and
  `armoryState.ts` `stepItem` / `stepArmory`); a launcher's put-back the same. At the limit's DEFAULT 9 the M67 stands, as the original's.
  Held by `matchExchange.test.ts` and `armoryState.test.ts` (each red before the cure), `roomLoadout.test.ts`  and the dev-disc sweep in `roomBans.test.ts` (every sniper, scope
  slot and primary on the 22 MP maps). Not known: whether the reporter's room had a lowered limit.

## 6. The wire, and a replay

- **Additive `bans`, absent for none,** on the welcome and `gameLobby` (`viewer/src/net/protocol.ts`), the create's body
  and the game list (central `lobbyHttp`, `lobby.ts`), and the record central -> host -> pipe (`controlLink.ts:788-792`,
  `host/src/link.ts:427-428`, `match/src/pipe.ts:170-186`). `PROTOCOL_VERSION` and `PIPE_VERSION` are unchanged by this
  change (22 and 4 at its base); the release's own protocol change is another lane's.
- **A replay answers `bans` as it answers `eqLimit`** (`viewer/src/replay/replayClient.ts` `bansAt`; REPLAY_ADAPTATION):
  from a recorded welcome or staging push alone, else none. The server's recorder keeps the room's broadcast stream,
  not the per-recipient welcome or staging push (`match/src/replay/recorder.ts`), so **a replay of a banned room answers
  no bans**: its armory, were one opened, would be unrestricted -- a spectator's replay opens none. Held by
  `viewer/test/replayClient.test.ts:78`.

## 7. Stored data, rollback and mixed builds

- **Stored:** `GameRecord.bans` is a key of the split row's descriptor (`central/src/serviceStore.ts:563-566`), no
  migration; an old record has no key and reads as no bans. 
- **Rollback hazard (the review's L1):** an OLDER central reading a descriptor that carries `bans` rejects it as corrupt;
  `openPlacements` (`serviceStore.ts:4770`) throws inside one session write and `Placement.rebuild` runs under
  `history()` (`placement.ts:524-528`, `:582-588`), which catches and logs it -- so NO open game is rebuilt, not only the
  banned one. The same shape as DAY-5a's `variants`. A rollback past this change with a banned game open loses every
  open game's rebuild.
- This part isn't published.

## 8. Open questions for the owner

- **The fill order** of an emptied equipment slot (`FILL_FIRST`, `FILL_ORDER`, `viewer/src/roomBans.ts:237-242`; its use
  `:288-295`): a matter of taste, not a reading; as the authoring seat asked it.
- **The CUSTOM panel's colours** (`viewer/src/createGameCustomPanel.ts`, its styles; the popup's ban colour
  `GAME_DETAILS_POPUP_COLORS.ban`, `ui/src/screens/gameDetailsPopup.ts`): matched to CREATE GAME by eye, not read from
  a record.

(Ranked play in a banned room was the third; decided, §3.)

## 9. Adaptations

- `ROOM_BANS_ADAPTATION` (`packages/viewer/src/roomBans.ts`): the host's bans (both sides) and the lethal-grenade limit
  over the type kits, the picks, a stored record, a CPU's kit and a walk-over; ruled in, R2933 (§3). Inside the shared
  sim's closure.
- `CREATE_GAME_CUSTOM_ADAPTATION` (`packages/ui/src/screens/createGameCustom.ts`): EQUIPMENT's sixth stop, CUSTOM.
- `CUSTOM_PANEL_ADAPTATION` (`packages/viewer/src/createGameCustomPanel.ts`): the panel over CREATE GAME.
- `GAME_LIST_BANS_ADAPTATION` (`packages/central/src/lobby.ts`): a listed CUSTOM game's bans on the game list.

## 10. Evidence, kinds apart

- **Unit tests:** the module, the panel, central's create and list, the room's kits, picks, stored records, CPUs and walk-overs, the Lite's exchange, the replay.
- **Dev-disc tests:** `viewer/test/roomBans.test.ts` (each side's core items on the 22 MP maps; every bannable item
  offered on some map; 446 ban sets x every type's kit on every MP map, 78,496 kits: no banned item, never past the
  limit, never a slot left empty); `viewer/test/equipmentLimit.test.ts` (§1's re-read).
- **Source inspection:** §1's `FUN_002f7c40`; §4's table.
- **Capture comparison:** none -- there is no original to compare.
