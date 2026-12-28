/**
 * SA-7a (the server split): the medal a seat publishes, moved here from central's ladder (`packages/central/src/ladder.ts`,
 * SVC-07c), which re-exports every name unchanged, so the game's match process (`./game.ts`) and central's bridge tell a
 * seat's medal by one rule. Nothing changed with the move (research 155 §2.3, research 264 §6).
 */

/**
 * The name whose published medal the original forces (`FUN_002c5360` D:L166202-166205): after the ladder's medal is
 * written into the player state's +0x42 (D:L166200-166201), the state's name (+0xe) is compared with the string at
 * S:0x3f2a88 -- `oop9` (the disc's `socom2_game.elf`, the bytes at that address: `oop9` and its terminator; research
 * 155 §2.3) -- by `FUN_00198f18`, a strcmp (D:L15847-15859: byte by byte, signed chars, case kept, equal only when both
 * end together), and on equality +0x42 is set to `OOP9_MEDAL`. Which name fills +0xe is `OOP9_MEDAL_NAME_READING`'s.
 */
export const OOP9_MEDAL_NAME = 'oop9';
/** The medal the `oop9` name publishes (D:L166204): 4, CAPTAIN's `Medal_Gold` (research 155 §2.3's table). */
export const OOP9_MEDAL = 4;

/**
 * OOP9_MEDAL_NAME_READING (research 264 §6): the name the original compares (the player state's +0xe, its source not
 * re-traced here; research 155 §2.3 reads it as the player's name) is our account's name as the game room seats it
 * (`fixedNames`, the bridge's `SeatEntry.name`), compared whole and case-sensitive as the strcmp does. Settled by a
 * read of +0xe's writer or ONL-32's transcript of a player state. [reading]
 */
export const OOP9_MEDAL_NAME_READING = 'the account name, whole and case-sensitive' as const;

/** The medal a seat publishes: the ladder's (`medalOf`), or `OOP9_MEDAL` for the `oop9` name (D:L166202-166205). */
export function publishedMedal(name: string | undefined, medal: number): number {
  return name === OOP9_MEDAL_NAME ? OOP9_MEDAL : medal;
}
