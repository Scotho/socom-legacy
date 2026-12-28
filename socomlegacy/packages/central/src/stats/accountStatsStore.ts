/**
 * SVC-12c (web sprint 10, W10.R1; research 261 §5): the career stats record in the service store -- the account's
 * 256-byte blob (`WIDTHS.accountStats`, Horizon's `ACCOUNTSTATS_MAXLEN`, `Constants.cs:12`) read and written through
 * SVC-12b's codec (`accountStatsCodec.ts`). Only the match server writes it -- since SVC-07 (W22.R2) through the results
 * queue's consumer alone (`results.ts`, `ServiceStore.applyResult`; SVC-12c's writer at the game over retired into it),
 * the description alone through OPT-15's owner-fields operation (`ownerFields.ts`), and the three clan fields alone
 * through the clan services, from the clan store (`withRecordClan`; CLAN-RECORD-POST, `clans.ts`); no endpoint takes a
 * record, a counter or a rating from a page (roadmap 06 SVC-12c's OT.R18 note). `writeAccountStats` is the tests' seeding now.
 *
 * Sources: the retail decompilation `socom2_game.elf.decomp.c` (`D:L<n>`), cited, never pasted.
 *
 * - **The read**: the stored blob decoded; a first byte other than `'E'` is the default record (rating 1000), as the
 *   client's parser turns any record it does not know into it (`FUN_002f9ac0` D:L198207-198222) -- a new account's
 *   zero blob (`ServiceStore.createAccount`) among them, and the older forms `'D'`..`'A'`, `'N'`, `'Q'` the original
 *   upgrades (D:L198093-198206; `STATS_OLDER_VERSION_PLACEHOLDER`, SVC-12b's). The gender bit of a default record is the
 *   client's valve `PLAYERGENDER` (D:L198213-198214), which the server does not hold: 0.
 * - **The write**: the record encoded at the width; the store refuses any other width.
 * - **Served**: the ladder position (+0x08) and the minutes online (+0x0c) are not the stored record's -- the client
 *   fills both from its session at each build of the 256 bytes (`FUN_002fab80` D:L198555, D:L198525-198532) -- so they
 *   are filled where a record is served (`serveAccountStats`): the position from SVC-13's ladder, the minutes from the
 *   session's login (`STATS_SERVED_FIELDS_PLACEHOLDER`).
 */
import type { ServiceStore } from '../serviceStore';
import { defaultAccountStats, RECORD_LAYOUT, RECORD_VERSION_E, type AccountStatsRecord } from '../../../match/src/stats/accountStats';
import { ACCOUNT_STATS_BYTES, decodeAccountStats, encodeAccountStats } from './accountStatsCodec';

/** What the record's read and write need of the store (`ServiceStore`): the account's blob and its setter. */
export type AccountStatsStore = Pick<ServiceStore, 'accountStats' | 'setAccountStats'>;

/** The account's record: its blob decoded, the default record for a first byte that is not `'E'`. The store's not-found for an unknown account. */
export function readAccountStats(store: AccountStatsStore, accountId: number): AccountStatsRecord {
  return decodeAccountStats(store.accountStats(accountId));
}

/** The account's record stored: encoded at the width (256 bytes, the tail `STATS_WIRE_TAIL_PLACEHOLDER`). */
export function writeAccountStats(store: AccountStatsStore, accountId: number, record: AccountStatsRecord): void {
  store.setAccountStats(accountId, encodeAccountStats(record));
}

/**
 * STATS_SERVED_FIELDS_PLACEHOLDER (research 261 §5, §6): what a served record carries at +0x08 (the ladder position) and
 * +0x0c (the minutes online) while nothing fills them -- the stored record's own values ('as stored': 0 for a record
 * this server wrote, the fold never touching them). The client fills both at each build from its session
 * (`FUN_002fab80` D:L198555, D:L198525-198532); a server that serves the record fills them instead (the OT.R18 note).
 * Settled by SVC-13's ladder (the position) and the session's login time (the minutes), passed to `serveAccountStats`
 * by the path that serves the record (SVC-07's PLAYER INFO, SVC-13's opcodes). Since SVC-15a (research 268 §1.2)
 * PLAYER INFO's lookup (`playerInfo.ts`) fills both; the ladder list's rows fill the position, their minutes as stored.
 */
export const STATS_SERVED_FIELDS_PLACEHOLDER = 'as stored' as const;

/** The two fields a served record is filled with; absent, `STATS_SERVED_FIELDS_PLACEHOLDER`. */
export interface ServedFields { ladderPosition?: number; minutesOnline?: number }

/** The seam where a record is served: the stored record with the position and the minutes the caller has filled in. */
export function serveAccountStats(record: AccountStatsRecord, fill: ServedFields = {}): AccountStatsRecord {
  return {
    ...record,
    ...(fill.ladderPosition !== undefined ? { ladderPosition: fill.ladderPosition } : {}),
    ...(fill.minutesOnline !== undefined ? { minutesOnline: fill.minutesOnline } : {}),
  };
}

/**
 * CLAN-RECORD-POST (research 272 §8 item 4): the record's three clan fields as the original's build writes them from the
 * client's clan (`FUN_002fab80`): the tag, `Clan_Description`'s text (S:0x3f5c00; "" when it holds none, 0x3f5ba8),
 * copied 12 bytes into +0x34 (D:L198534-198541); the clan's name, 0x44f5a4, copied 32 bytes into +0x40 (D:L198533); the
 * leader bit, +0x02 bit 7, set when the session's own account `DAT_0066a4f0` is the clan's leader `DAT_0044f5c4`
 * (D:L198542-198547). Who fills them, and when, is the services' (`clans.ts`, `RECORD_CLAN_FIELDS_READING`).
 */
export interface RecordClanFields { tag: string; name: string; leader: boolean }

/**
 * No clan: what a quit's Success and a no-clan reply leave in the client's clan before the post -- the ids -1, the name
 * zeroed, Clan_Description "" (`FUN_002e8f70` D:L187883-187888; `FUN_002e8bd0` D:L187789-187794) -- so the build writes
 * both fields empty and the bit 0 (the own id is no -1).
 */
export const NO_RECORD_CLAN: RecordClanFields = Object.freeze({ tag: '', name: '', leader: false });

/** The 12 bytes of +0x34 and the 32 of +0x40 (`RECORD_LAYOUT`), and +0x02's bit 7. */
const TAG_PLACE = RECORD_LAYOUT.clanTag as { offset: number; size: number };
const NAME_PLACE = RECORD_LAYOUT.clanName as { offset: number; size: number };
const LEADER_BYTE = 0x02;
const LEADER_BIT = 0x80;

/**
 * A string into a record's text field as `FUN_00199800` copies it (the codec's rule): up to the field's size, no NUL
 * when it fills it, the rest zero. The record's strings are bytes (`STATS_TEXT_ENCODING_READING`): a character past 0xff
 * is no byte of it, so the field ends there -- the services write the fields at a clan change they never refuse for it
 * (a name of the console's keyboard holds none, research 119 §5).
 */
function putText(out: Uint8Array, place: { offset: number; size: number }, text: string): void {
  out.fill(0, place.offset, place.offset + place.size);
  for (let i = 0; i < Math.min(text.length, place.size); i++) {
    const c = text.charCodeAt(i);
    if (c > 0xff) break;
    out[place.offset + i] = c;
  }
}

/**
 * The stored blob with its clan fields set as `FUN_002fab80` sets them (`RecordClanFields`), every other byte as stored;
 * null when the record holds them already (nothing to write). A blob that is no `'E'` record is the default record when
 * read (`FUN_002f9ac0` D:L198207-198222), so the write starts from that default -- the record the original's login
 * posts for such an account (`FUN_002fa8f0` D:L198403-198405), as the owner-fields write does (`ownerFields.ts`).
 */
export function withRecordClan(stored: Uint8Array, clan: RecordClanFields): Uint8Array | null {
  const isE = stored.length === ACCOUNT_STATS_BYTES && stored[0] === RECORD_VERSION_E;
  const out = isE ? Uint8Array.from(stored) : encodeAccountStats(defaultAccountStats());
  putText(out, TAG_PLACE, clan.tag);
  putText(out, NAME_PLACE, clan.name);
  out[LEADER_BYTE] = clan.leader ? out[LEADER_BYTE]! | LEADER_BIT : out[LEADER_BYTE]! & ~LEADER_BIT & 0xff;
  const before = decodeAccountStats(stored);
  const after = decodeAccountStats(out);
  const same = before.clanTag === after.clanTag && before.clanName === after.clanName && before.clanLeader === after.clanLeader;
  return same ? null : out;
}
