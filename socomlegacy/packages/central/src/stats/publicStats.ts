/**
 * MS-1 (the match stats plan, `plans/2026-11-07-match-stats-tracking.md`; web sprint 43's SL-01 and its section 3):
 * the public player view -- an account's career record served as the nine fields in the owner's order, then the parts
 * a reader needs to recompute the derived ones.
 *
 * Product track (OT.R53): a read-only adaptation over the record. Every served value is either the record's field as
 * the original keeps it (`RECORD_LAYOUT` of `match/src/stats/accountStats.ts`; research 261 §1, §4; PLAYER INFO's
 * captions as `statsRecord.ts`'s `playerInfoLines` prints them, readings reviewed 2026-10-10) or a number of ours
 * beside it, labelled by a `*_ADAPTATION` constant and named in `adaptations`. The record is never changed.
 * "Kills (Respawn)" is not the record's: it is a number handed in (MS.R5: SL-02 dropped; the tally is derived from
 * the match rows by the caller).
 *
 * Never served (sprint 43 section 3; H86's recommendation): the hometown, the description, the online minutes, any
 * online state, the clan's name, the raw record, the account id.
 *
 * A pure module: no store, no I/O.
 */

import type { AccountStatsRecord } from '../../../match/src/stats/accountStats';
import { medalOf, type BoardEntry } from '../ladder';
import { formatPlayingTime } from '../statsRecord';

/**
 * Adaptation, no original: the kill / death ratio. PLAYER INFO prints KILLS: and DEATHS: as two rows and no ratio
 * (the owner: KD, never KDA -- the original has no assists). `deaths === 0 ? kills : round(kills / deaths, 2)`.
 */
export const KD_RATIO_ADAPTATION = 'kd: kills / deaths rounded to 2 decimals; kills when deaths is 0 (the original shows no ratio)' as const;

/**
 * Adaptation, no original: the head-shot percentage. PLAYER INFO prints HEAD SHOTS: and KILLS: as two rows.
 * `kills <= 0 ? 0 : round(headShots x 100 / kills, 1)`, uncapped: over 100 is served as computed.
 */
export const HS_PCT_ADAPTATION = 'hsPct: headShots x 100 / kills rounded to 1 decimal, uncapped; 0 when kills <= 0 (the original shows no ratio)' as const;

/**
 * Adaptation, no original: the rescues. PLAYER INFO prints HOSTAGES RESCUED: and VIPs RESCUED: as two rows (the
 * record keeps them apart by game type, the fold's D:L76627-76633); the sum is ours, the parts are served beside it.
 */
export const RESCUES_SUM_ADAPTATION = 'rescues: hostagesRescued + vipsRescued (the original shows the two rows apart)' as const;

/**
 * Adaptation, no original: the respawn kills. The original uploads no respawn game, so PLAYER INFO has no row for
 * them; MS.R5 derives them from the match rows (the account's rows with `reason 'respawn'`, four or more humans at the
 * start, no CPU) and the caller hands the number in.
 */
export const RESPAWN_KILLS_ADAPTATION = 'respawnKills: derived from the match rows of respawn games with four or more humans at the start and no CPU (MS.R5); the original uploads no respawn game' as const;

/** The ladder as the view reads it: whose standing is asked, and `LadderService.board()`'s rows (the fields read). */
export interface LadderBoardLike {
  readonly accountId: number;
  readonly entries: readonly Pick<BoardEntry, 'accountId' | 'position' | 'rating'>[];
}

/** The account's place on the board: LADDER POSITION:, SCORE:, the medal column. */
export interface PublicLadder {
  /** LADDER POSITION: -- the board row's position (opened from the ladder, the original shows the row's position). */
  position: number;
  /** The board's length: the total `medalOf` takes. */
  total: number;
  /** SCORE: -- the rating (+0x04). */
  rating: number;
  /** The medal of merit 0-5, `medalOf(position, total)` (`FUN_002eaee0`; the ladder's medal column). */
  medal: number;
}

/** Sprint 43 section 3's per-player object, keys in `PUBLIC_PLAYER_ORDER`. */
export interface PublicPlayer {
  /** 1 Kills -- KILLS: (+0x1c int32), as stored. */
  kills: number;
  /** 2 Kills (Respawn) -- adaptation, no original (`RESPAWN_KILLS_ADAPTATION`): the number handed in (MS.R5). */
  respawnKills: number;
  /** 3 Plants -- BOMBS PLANTED: (+0x2e u16), as stored (wrapped at 65535 as the original's u16). */
  plants: number;
  /** 4 Defuses -- BOMBS DEFUSED: (+0x30 u16), as stored. */
  defuses: number;
  /** 5 Rescues -- adaptation, no original (`RESCUES_SUM_ADAPTATION`): HOSTAGES RESCUED: + VIPs RESCUED:. */
  rescues: number;
  /** 6 Time Played -- TOTAL PLAYING TIME: (+0x10 u32), the seconds as stored. */
  timePlayed: number;
  /** 7 Hit % -- HIT PERCENTAGE: (+0x01 bits 0-6), the 7-bit running mean as stored, never career hits over shots. */
  hitPct: number;
  /** 8 KD -- adaptation, no original (`KD_RATIO_ADAPTATION`): KILLS: over DEATHS:. */
  kd: number;
  /** 9 HS% -- adaptation, no original (`HS_PCT_ADAPTATION`): HEAD SHOTS: over KILLS:. */
  hsPct: number;
  /** TOTAL PLAYING TIME: as PLAYER INFO prints it, `H : MM` (`formatPlayingTime`). */
  timePlayedText: string;
  /** DEATHS: (+0x2a u16), as stored. */
  deaths: number;
  /** HEAD SHOTS: (+0x32 u16), as stored. */
  headShots: number;
  /** HOSTAGES RESCUED: (+0x24 u16), as stored. */
  hostagesRescued: number;
  /** VIPs RESCUED: (+0x26 u16), as stored. */
  vipsRescued: number;
  /** TOTAL # OF GAMES: (+0x20 bits 0-21), `games & 0x3fffff`. */
  games: number;
  /** SCORE: -- the rating (+0x04 int32) as the record holds it, for every player (on the board or off it). */
  rating: number;
  /** The clan tag (+0x34), the PODIUM's `[tag]`. */
  clanTag: string;
  /** The account's place on the board, or null off it. */
  ladder: PublicLadder | null;
  /** The names of the adaptation constants the served fields use, in the fields' order (constant names, not field names). */
  adaptations: string[];
}

/** The owner's order: the nine fields, then the parts beside them. */
export const PUBLIC_PLAYER_ORDER = [
  'kills', 'respawnKills', 'plants', 'defuses', 'rescues', 'timePlayed', 'hitPct', 'kd', 'hsPct',
  'timePlayedText', 'deaths', 'headShots', 'hostagesRescued', 'vipsRescued', 'games', 'rating', 'clanTag', 'ladder', 'adaptations',
] as const satisfies readonly (keyof PublicPlayer)[];

/** `KD_RATIO_ADAPTATION`. */
function kdOf(kills: number, deaths: number): number {
  return deaths === 0 ? kills : Math.round((kills * 100) / deaths) / 100;
}

/** `HS_PCT_ADAPTATION`. */
function hsPctOf(headShots: number, kills: number): number {
  return kills <= 0 ? 0 : Math.round((headShots * 1000) / kills) / 10;
}

function ladderOf(board: LadderBoardLike | null): PublicLadder | null {
  if (!board) return null;
  const mine = board.entries.find((e) => e.accountId === board.accountId);
  if (!mine) return null;
  const total = board.entries.length;
  return { position: mine.position, total, rating: mine.rating, medal: medalOf(mine.position, total) };
}

/**
 * The public player view of a decoded career record (`decodeAccountStats`), the respawn kills handed in, and the
 * board (null when the caller has none): sprint 43 section 3's object, keys in `PUBLIC_PLAYER_ORDER`.
 */
export function publicPlayer(record: AccountStatsRecord, respawnKills: number, board: LadderBoardLike | null): PublicPlayer {
  return {
    kills: record.kills,
    respawnKills,
    plants: record.bombsPlanted,
    defuses: record.bombsDefused,
    rescues: record.hostagesRescued + record.vipsRescued,
    timePlayed: record.secondsPlayed,
    hitPct: record.hitPercent & 0x7f,
    kd: kdOf(record.kills, record.deaths),
    hsPct: hsPctOf(record.headShots, record.kills),
    timePlayedText: formatPlayingTime(record.secondsPlayed),
    deaths: record.deaths,
    headShots: record.headShots,
    hostagesRescued: record.hostagesRescued,
    vipsRescued: record.vipsRescued,
    games: record.games & 0x3fffff,
    rating: record.rating,
    clanTag: record.clanTag,
    ladder: ladderOf(board),
    adaptations: ['RESPAWN_KILLS_ADAPTATION', 'RESCUES_SUM_ADAPTATION', 'KD_RATIO_ADAPTATION', 'HS_PCT_ADAPTATION'],
  };
}
