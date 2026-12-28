/**
 * PLAYER INFO's layer over the account's stats record (modern UI MU-12a; one decoder since SVC-12e, web sprint 18,
 * W18.R2, research 261 §11): the rows the original's PLAYER INFO page prints of a record, and the formats of its
 * numbers. The record is the one codec's (`stats/accountStatsCodec.ts`'s `decodeAccountStats`, the type
 * `AccountStatsRecord` of `stats/accountStats.ts`); this module decodes nothing. The medal and the gate's tier are the
 * ladder's (`ladder.ts`'s `medalOf` / `tierOf`), the fold's hit percentage `stats/accountStats.ts`'s (`applyMatch`).
 *
 * A pure module: no store, no I/O, no Node import, so the viewer can import it (or it can move to a shared package)
 * without change.
 *
 * Sources (the retail decompilation, cited, never pasted): `FUN_002f0020` PLAYER INFO (D:L191932-192135, captions
 * S:0x3f4ca0-0x3f4ec0), its TOTAL PLAYING TIME's division read in the ELF (0x2f0db0-0x2f0ddc). Every format here is a
 * reading (reviewed 2026-10-10, MU-12's re-review at the source and the instructions): transcribed from the code, held
 * by `test/statsRecord.test.ts`, not measured running.
 */

import type { AccountStatsRecord } from '../../match/src/stats/accountStats';

/** `%d`: a 32-bit value printed signed. */
function d(n: number): string {
  return String(n | 0);
}

/** HIT PERCENTAGE: `%d %%` (S:0x3f4e88) of the 7-bit field (D:L192116). */
export function formatHitPercent(hitPercent: number): string {
  return `${d(hitPercent & 0x7f)} %`;
}

/**
 * ONLINE: `%d min.` (S:0x3f4d38, D:L192022). The field (+0x0c) is an unsigned word (its writer's conversion,
 * D:L198525-198532); `%d` prints its bits signed, so 0x80000000 minutes read -2147483648 and 0xffffffff read -1.
 */
export function formatOnlineMinutes(minutes: number): string {
  return `${d(minutes)} min.`;
}

/**
 * TOTAL PLAYING TIME: `%d : %.2d` (S:0x3f4eb0) of `seconds / 3600` and `(seconds % 3600) / 60` (D:L192130), hours
 * and minutes, both unsigned: the quotients are `multu` reciprocals and the remainder is `divu`'s (ELF 0x2f0db0-0x2f0ddc,
 * the `divu` at 0x2f0dc0), whatever the decompiler's `(int)` cast says.
 */
export function formatPlayingTime(seconds: number): string {
  const s = seconds >>> 0;
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  return `${d(hours)} : ${d(minutes).padStart(2, '0')}`;
}

export type PlayerInfoCells = [string, string][];

/**
 * PLAYER INFO's rows made of the record (`FUN_002f0020` D:L191932-192135), each as the original's two cells, in the
 * order its calls run. Left out, as not the record's: the spacer rows (`" "`, S:0x3f4bf8), the medal (an image:
 * `ladder.ts`'s `medalOf`), and the BRIEFING ROOM / GAME rows that follow ONLINE (from the list the page was opened
 * from, research 155 §3). Opened from the ladder, the original shows the row's position in place of +0x08: the caller
 * passes it in `r.ladderPosition` (SVC-15a's, research 261 §11 (e)).
 */
export function playerInfoLines(
  r: AccountStatsRecord,
  opts: { online: boolean },
): { list1: PlayerInfoCells; description: PlayerInfoCells; list2: PlayerInfoCells } {
  const n = (x: number): string => d(x);
  const list1: PlayerInfoCells = [
    // `%s %s` (S:0x3f4ca0) of the clan's name and "(Leader)" (S:0x3f4ca8) or "" (S:0x3f4cb8), then a spacer cell.
    [`${r.clanName} ${r.clanLeader ? '(Leader)' : ''}`, ' '],
    ['LADDER POSITION:', n(r.ladderPosition)],
    ['SCORE:', n(r.rating)],
    ['TOTAL # OF GAMES:', n(r.games & 0x3fffff)],
    ['ROUNDS WON:', n(r.roundsWon)],
    ['ROUNDS LOST:', n(r.roundsLost)],
    ['HOMETOWN:', r.hometown],
    opts.online ? ['ONLINE:', formatOnlineMinutes(r.minutesOnline)] : ['NOT CURRENTLY LOGGED IN\n', ' '],
  ];
  const list2: PlayerInfoCells = [
    ['KILLS:', n(r.kills)],
    ['DEATHS:', n(r.deaths)],
    ['SUICIDES:', n(r.suicides)],
    ['BOMBS PLANTED:', n(r.bombsPlanted)],
    ['BOMBS DEFUSED:', n(r.bombsDefused)],
    ['HOSTAGES RESCUED:', n(r.hostagesRescued)],
    ['VIPs RESCUED:', n(r.vipsRescued)],
    ['VIPs KILLED:', n(r.vipsKilled)],
    ['BONUS OBJECTIVES:', n(r.bonusObjectives)],
    ['HIT PERCENTAGE:', formatHitPercent(r.hitPercent)],
    ['HEAD SHOTS:', n(r.headShots)],
    ['TOTAL PLAYING TIME:', formatPlayingTime(r.secondsPlayed)],
  ];
  // DESCRIPTION: (S:0x3f4de0, its own list; the caption ends on a newline in the ELF).
  return { list1, description: [['DESCRIPTION:\n', r.description]], list2 };
}
