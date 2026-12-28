/**
 * SA-7a (the server split): the game half's closes, readings and placeholders, moved here from central's bridge
 * (`packages/central/src/bridge.ts`), which re-exports every name unchanged, so the game's match process (`./game.ts`)
 * and central's in-process bridge read one source. Nothing in them changed with the move: each keeps its citation and its
 * level as the bridge carried it (SVC-07a/b, NU-17, PF-27, ONL-18b, ONL-17, CLAN-SWAP).
 */

/** The close of a socket whose game ended (its last player gone, abandoned, or ended by the room service). */
export const GAME_ENDED_CLOSE = { code: 4007, reason: 'game ended' } as const;
/** The close of a socket whose seat the room service freed (BACK posted, the account moved or logged off). */
export const SEAT_FREED_CLOSE = { code: 4008, reason: 'seat freed' } as const;

/**
 * STORED_LOADOUT_AT_LAUNCH_ADAPTATION (ONL-17 / SVC-24, OT.R36; web research 167 §4): on the console the kit is the
 * console's own -- the lobby's `FromBriefing` and `switch_teams_anim` load the stored record (`CharacterProfile` 0) and
 * re-choose its items (`EquipCharacterProfileSeal/Merc`), and the ARMORY's choices are made on the console -- and the
 * peers learn it in the game. Here the match server is the room's authority: the lobby's ARMORY sends each choice as the
 * seat's `loadout` request on the game socket (ARMORY-SAVE), and at the launch -- the countdown's start, or the
 * all-READY launch, when SWITCH TEAMS and the ARMORY are closed (`CountDown`, `UiBackToLobby`) -- the bridge reads each
 * seat's stored record for the game's map and side from the account and hands it to the room (`Room.storedProfile`),
 * which applies it only to a seat with no lobby choice of its own since its seat (`Player.lobbyChoice`, the original's
 * `IDFromBriefing`: P:L7561), only in a game of no weapon restriction (EQlimit 0, as `FromBriefing` loads the record
 * only then). A browser adaptation of where the kit comes from; the record and its revalidation are the original's.
 */
export const STORED_LOADOUT_AT_LAUNCH_ADAPTATION = 'the server reads the stored record at the launch' as const;

/**
 * CLAN_SWAP_CLIENT_KIT_READING (CLAN-SWAP; research 309 §6, R309.7): the kits after "Alternate teams"' swap. The original
 * re-arms only the session master by script for its new side (`SwapClanSides`, P:L7170-7192: the restriction's valves,
 * or its stored profile `EquipCharacterProfileSeal/Merc` by `player_team`, or the default type `MpCharSet` 1 / 5); a
 * client's `FromBriefing` armed it at the lobby's entry for the side it held then, the flag's update runs no script, and
 * whether the spawn re-validates the type against the side is not read. Here the room's sides are swapped before the next
 * launch, and the launch reads each seat's stored record by its side then (`storedLoadouts`) and seats the side's
 * default type without one (`ARMORY_TYPE_FALLBACK_READING`): every seat armed for its new side -- the master's behaviour
 * applied to every seat. Settles: ONL-32's capture of a non-host member's kit in the game after a swap; or a read of the
 * spawn's type revalidation. [reading]
 */
export const CLAN_SWAP_CLIENT_KIT_READING = 'every seat armed for its new side at the next launch' as const;

/**
 * SVC-07b: whom an unstarted game's host role passes to when its host leaves -- the next player seated, by join order
 * (`RoomService.hostGone`; watchers never). The original hands it on with no message (`dlgGameLobby.rdr`'s
 * `Session_master_migration`; the research wave's C7 card §1.4, C8 Q4); a console becomes the session master when its
 * own client index equals the session's master index (`FUN_002bc080` D:L160972-160977, `FUN_0030d560` against
 * `FUN_0030d5a0`), an index the network library (DME) chooses and nobody has decoded: join order is the reading.
 * Refined on review (2026-10-04): a player whose page is seated in the match room is preferred, the lobby's join order
 * taken only when none is (a member whose page never said hello could neither show the star nor launch); and the
 * successor's other games are handed on in their turn (one game a host). [reading]
 */
export const HOST_SUCCESSOR_READING = 'the next player by join order' as const;

/**
 * The count of the below-three abandon: a player's leave of a launched game that leaves fewer than this many players
 * abandons the late seats not yet loaded -- each closed 4007, its page on #528 -- not the game (NU-17,
 * `ABANDON_LATE_JOINER_READING`: `FUN_002bc530` runs the count only under +0xcc, D:L161137-161141); the seated play on.
 * The same count ends a launched game whose match room abandoned its round with a side emptied (`onAbandon`,
 * `ABANDON_TRIGGER_READING`'s first trigger) -- the port's rule there, the original's for that case unread (web research
 * 315 §3.3, §12). Was (to NU-17): a player's leave below the count ended the game for every seat (web research 91
 * §17.2's table). The test at D:L161139 subtracts a count of occupied slots from `FUN_0030d510`'s value, which a
 * network-library routine fills and nobody has decoded: "players left" is research 91's interpretation (research 159
 * §8). The count (`zNetGetValidGameClientCount`, `FUN_00615160`: DME entries with +0x28 = 1) takes in the console's own
 * entry -- the one that stays, running the callback -- and the spectators (BELIEVED, research 193 §6, §12.7); whether
 * the LEAVER is still counted is the unsettled part: "fewer than 3 consoles" against "fewer than 2 besides the leaver"
 * is unsettled until capture B's 2v1 (web research 231 §5). [reading]
 */
export const ABANDON_BELOW_PLAYERS_READING = 3;

/**
 * NU-17 (web research 315 §3.3, §12; the owner's 2026-10-15 playtest): the scope of the below-three abandon. In
 * `FUN_002bc530` (D:L161109-161146) the leave's count switches to `dlgNetAbandoned.rdr` (#528, "All players left the game
 * before you were able to join") only on a console whose game object's +0xcc is set (D:L161137-161141); with it clear the
 * console only refreshes the game's record (`FUN_002c00f0`, D:L161134-161135) and plays on. +0xcc is the late flag:
 * set by the host's join answer for a launched game (`FUN_002b9150` D:L159282, through `FUN_002a7340` D:L149273-149290,
 * the `late_joiner` valve's setter) and cleared by the load state once the load is done (D:L55715-55716 under D:L55678)
 * or, for a late console never READY, at the host's return to its lobby (network message 4, `FUN_002bbfa0` D:L160946);
 * eight writers in all, web research 315 §12.1. So the
 * bridge's below three closes (4007) only the seats that joined the launched game and have not yet sent `loaded`; the
 * seated play on (`GameBridge.leave`). The count itself is `ABANDON_BELOW_PLAYERS_READING`'s; what a round does with two
 * players or a side emptied (the room's side-empty abandon, `ABANDONED_TO_LOBBY_PLACEHOLDER`, the bridge's `onAbandon`)
 * is unread and unchanged. Settles: ONL-32's capture B (owner list 5: a 2v1 with one leaving; a late joiner in the
 * lobby when the count drops). [reading]
 */
export const ABANDON_LATE_JOINER_READING = "the below-three #528 is a late joiner's (+0xcc, late_joiner); a seated console refreshes the record" as const;

/**
 * PF-27 (ruling PF.R48; web research 231 §5): the port's two abandon triggers against the original's two (research 193
 * §12.7). (1) The match room's side left empty (`Room.abandonIfSideEmpty`, a classic round with a team at 0): the
 * bridge's `onAbandon` ends the game below `ABANDON_BELOW_PLAYERS_READING` players, else sends it back to its lobby
 * (`ABANDONED_TO_LOBBY_PLACEHOLDER`). The original's leave handler has no side test (`FUN_002bc530` D:L161109-161146
 * counts occupied slots only), so a round's own outcome with a side emptied is unread (web research 315 §3.3); its one
 * empty-sides switch is the session master's, with both team counts 0, spectators remaining and the told state 2 to 5
 * (`FUN_002c4500` D:L165674-165676, `dlgNetAbandoned.rdr` S:0x3f2a50) -- what the spectators then see is unread.
 * (2) This bridge's below three on a player's leave (`ABANDON_BELOW_PLAYERS_READING`): since NU-17 it closes only the
 * late seats not yet loaded, each on #528 (`dlgNetAbandoned.rdr`), as `FUN_002bc530` switches only a console whose
 * +0xcc is set (D:L161137-161141, `ABANDON_LATE_JOINER_READING`); the seated play on. Was (to NU-17): either trigger
 * ended the game on #528 for every seat. Note-only until capture B (owner list 5: a 2v1 with one leaving, and a game
 * whose players all leave while spectators watch). [reading]
 */
export const ABANDON_TRIGGER_READING = 'side-empty | below-3' as const;

/**
 * DECIDED_SIDE_EMPTIED_READING (LATER 3320; web research 315 §19; reading, pending review): a side that empties once the
 * round is decided changes nothing. The map's `objectives` script stops its own elimination loop at the branch that wins
 * (MP51 `start`: the win, the lines, WAIT 2, `success` / `failure`, then STOP_SEQUENCE), the master then reads the script's
 * valves alone (`FUN_002ab5d0` D4:L159196-159237) and no step asks whether a side has a player: the result stands, its
 * screens come and the match's end is counted (`Room.abandonIfSideEmpty` leaves the phase `decided` out). A side emptied
 * while the round is still played is `ABANDON_TRIGGER_READING`'s, unchanged.
 */
export const DECIDED_SIDE_EMPTIED_READING = 'the result stands' as const;

/**
 * A launched game whose match room abandons its round (a side left empty) with three or more players left: the
 * original plays on (its abandon needs fewer than three, `ABANDON_BELOW_PLAYERS_READING`), while the match room's
 * classic round cannot run with a side empty (`CLASSIC_WAITING_PLACEHOLDER`); the game goes back to its lobby --
 * staging, READY again -- for a new launch. [placeholder]
 */
export const ABANDONED_TO_LOBBY_PLACEHOLDER = 'the game lobby again' as const;

/**
 * ONL-18b (web research 221): the most a launched game's round 1 is held for its pages' `loaded` (`RoomOptions.loadBarrierS`),
 * seconds; past it the round starts and a seat still loading joins it late. A **server adaptation**: the original's load
 * state has no timer -- the host waits on its barrier (`FUN_002c4020` D:L165414-165441) until every launched player is
 * loaded, and a client leaves only on its net layer's failure (`dlgNetError`, `FUN_001f5e70` D:L55710-55745; research
 * 179 §6.23). The value is the original's own stall guard elsewhere in the match, the round screens' `TimeoutMonitor`
 * (`WAIT 90` then `dlgNetError.rdr`, research 179 §6.18), borrowed, not read for the load. Settles: none in the original;
 * the owner's ruling, or a capture of the original with a page that never loads. [placeholder]
 */
export const LOAD_BARRIER_TIMEOUT_PLACEHOLDER = 90;
