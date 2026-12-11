/**
 * LATER 1971 MOD-MUTE-COVERS-VOICE (product track, an operations adaptation -- no original; the main controller's R541,
 * seat-door's design): what a seat the staff muted is told when the room refuses its voice (match `room.ts` `voiceTalk`,
 * `voiceFrame`, `RoomOptions.voiceMuted`). Kept outside the room's module: an operations adaptation, not the game's.
 */

/**
 * LATER 1971 MOD-MUTE-COVERS-VOICE (product track, an operations adaptation -- no original; the main controller's R541):
 * the line a seat the staff muted is sent, privately and once a mute, at its first refused press or dropped frame
 * (`Room.voiceMutedTell`). The words a draft for the owner to change.
 */
export const VOICE_MUTED_WORDS_ADAPTATION = 'You have been muted by the staff: other players cannot hear you';
/**
 * LATER 1971: the line's severity -- 0x80, whose `systemMessageFlag` (ui `briefingRoomChat.ts`, `FUN_0030dce0`
 * D:L210380-210389) is 1, not 2: the screen's line in the game lobby and the HUD's in a round, never the dialog 2 opens.
 */
export const VOICE_MUTED_SEVERITY_ADAPTATION = 0x80;
