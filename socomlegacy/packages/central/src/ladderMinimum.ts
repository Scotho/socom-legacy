/**
 * OT.R33's minimum, by the match's start (product track: the owner's rule, not the original's -- the original counts
 * every online game with respawn off, research 155 §6 call 3). A leaf module, imported by `ladder.ts` (which re-exports
 * the minimum) and by `serviceStore.ts`'s SQL (which cannot import `ladder.ts`: an import cycle).
 *
 * Four humans at the start from the owner's B4 (2026-11-21, OWNER-DECISIONS B4, Discord Q-07: "A match counts with 4
 * HUMANS (amends OT.R85)"); five before it (OT.R33 as first read). Not retroactive: a reader that decides at query time
 * over stored rows -- MS.R5's respawn kills (`serviceStore.ts` `accountRespawnKills`) and the boards' respawn scan
 * (`stats/boards.ts`) -- applies four only to matches started from the cutoff (the batch review's Q-07 finding 1).
 *
 * The cutoff is the owner's answer to OWNER-QUEUE 25 (2026-11-21): the first start of central with the release
 * carrying it, on its database -- recorded once in the store's meta table (`serviceStore.ts` `LADDER_FOUR_FROM_META`,
 * written with INSERT OR IGNORE by central's server start only, `StoreOptions.recordLadderFourFrom`) and kept for good: a
 * restart, a redeploy, a rollback and a redeploy never move it. A database without the key (a restore into a fresh
 * file) reads `LADDER_FOUR_UNRECORDED` -- five everywhere -- until central's next start records its own. Every reader
 * takes it from the store (`ServiceStore.ladderFourFromMs`) and passes it here.
 *
 * A match whose `startedAt` is a placeholder 0 (LATER 1317) reads as before the cutoff, so it needs five: deliberate, the
 * conservative reading, until LATER 1317 is settled.
 */

/** OT.R33 as amended by B4: four humans at the match's start. */
export const LADDER_MIN_PLAYERS_AT_START = 4;

/** OT.R33 as first read: five humans, for a match started before the recorded cutoff. */
export const LADDER_MIN_PLAYERS_BEFORE_FOUR = 5;

/**
 * The minimum for a match started at `startedAtMs`, against the store's recorded cutoff `fourFromMs` (epoch ms;
 * `ServiceStore.ladderFourFromMs`): four from it on, five before (a placeholder start of 0 is before it, LATER 1317).
 */
export function ladderMinimumAt(startedAtMs: number, fourFromMs: number): number {
  return startedAtMs >= fourFromMs ? LADDER_MIN_PLAYERS_AT_START : LADDER_MIN_PLAYERS_BEFORE_FOUR;
}
