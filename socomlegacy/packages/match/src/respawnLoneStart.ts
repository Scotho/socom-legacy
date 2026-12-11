/**
 * RESPAWN-LONE-START's rule, in a file of its own so the room (`room.ts`, published by the public export) does not import
 * the match server's lobby (`gameLobby.ts`, kept out of the export: `workflow/public-export.json`). `gameLobby.ts`
 * re-exports both names, so every other importer reads them where it did. Moved 2026-12-05, nothing changed.
 */

/**
 * RESPAWN-LONE-START (the owner's order, 2026-12-05; a DEPARTURE from the original on his word, not the original's
 * behaviour). His words: "oh, and allow people to start respawn matches by themselves.no other players required in the
 * lobby." Asked which games a lone player may start, his answer: "Every respawn game". So a game lobby's game whose played
 * rules are respawn launches with one player seated, on both layers: the lobby's READY and START (`PreMatch.sidesSeated`,
 * by its `respawn` predicate) and the room's launch, its waiting clock, its welcome's `waiting` and its call-off
 * (`Room.sidesSeated`, `Room.waitingWith`, by the room option `RoomOptions.loneStart`) take one seat for both sides
 * seated, and the page is told (`loneStart` on the `gameLobby` view) so its "There must be players on both teams to
 * launch" valve (`mp_team_unbalance`, UIMnLOC 356) reads 0. Both are set by the game lobbies alone: match `game.ts` (a
 * game that is no FF lobby, the operator's lobby included) and central `bridge.ts`.
 * The original it departs from (research 91 §20, `SOLO_ROUND_PLACEHOLDER`; reading, pending review): the host launches only
 * while CheckStateSwitch's unbalance valve reads 0, and with a side empty it does not -- an unmodified lone host never
 * launches, in any mode (r0001 `FUN_002c3cf0` D:L165327-165352, the launch gate D:L165373-165385; r0004 `FUN_002c5960`
 * D4:L174157). Classic games keep that rule (a lone READY refused `sides`), as do the Forge (its lobby `new PreMatch(-1)`
 * has no respawn predicate, its room no `loneStart`) and the FF 24/7 lobby (match `game.ts` gives neither its PreMatch
 * the predicate nor its room the option). Research 91 §20.1 lists it. Nothing else changes: the host's READY gate, the
 * ladder minimum (central `ladderMinimum.ts`: under four humans unranked) and a respawn round's end on its clock alone.
 * False restores the original's rule for respawn games too.
 */
export const RESPAWN_LONE_START_ADAPTATION = true;

/**
 * RESPAWN-LONE-START: whether a game with `seated` players (any side, CPUs on a side included) counts as both sides seated
 * under the owner's departure -- `enabled` (`RESPAWN_LONE_START_ADAPTATION`) and its played rules respawn and someone
 * seated. False keeps the original's both-sides rule (the caller's own test).
 */
export function respawnLoneStart(respawn: boolean, seated: number, enabled: boolean = RESPAWN_LONE_START_ADAPTATION): boolean {
  return enabled && respawn && seated > 0;
}
