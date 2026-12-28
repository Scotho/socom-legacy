/**
 * OPT-15 (web sprint 22, W22.R1; web research 265 §1): the owner-fields operation -- the one write of the career stats
 * record a page may make, and only of what a player owns in it (research 155 §4.1: "a separate operation that can
 * write those fields only"). ONLINE OPTIONS edits one such field, the description; the record's rating, counters,
 * position, clan fields, gender and hometown are never written here.
 *
 * Sources: the retail decompilation `socom2_game.elf.decomp.c` (`D:L<n>`), cited, never pasted; the ELF by address.
 *
 * - **What the original writes.** `SetPlayerDescription` (`FUN_00277640` D:L122933-122945) sends the UI variable
 *   `PlayerDescription` through the lobby server's TextFilter (`FUN_002fa7f0` D:L198336-198343, `FUN_002f4df0`
 *   D:L194740-194762, at most 0x40 bytes); the reply's callback (ELF 0x2fa800-0x2fa860) prints the text into the session's
 *   record at +0x9f and posts the whole record (`FUN_002faa80`). Each build copies +0x9f..+0xe0 as 0x21 byte pairs, 66
 *   bytes (`FUN_002fab80` D:L198513-198523; research 261 §4).
 * - **What the dialog edits** (`dlgOnlineOptions.rdr`, read through `tools/dump-online-dialogs.ts`): the description
 *   only. The hometown (`PLAYERHOMETOWN`, +0x60) and the gender (`PLAYERGENDER`, +0x03 bit 0) are `dlgNetPlayerName`'s
 *   rows; the record's build copies them from the session (D:L198548-198554, D:L198468). They are not owned here:
 *   `OWNER_FIELDS` names the description alone, and a body naming any other field is refused.
 * - **The write.** The stored blob, its bytes +0x9f..+0xe0 replaced by the text cut at the 0x40 bytes the original's
 *   send copies (`DESCRIPTION_SENT_MAX`, `FUN_002f4df0` D:L194755) -- so the 66-byte field holds a NUL after the
 *   text, as a 0x40-byte send leaves room for -- zero-filled past its end (the codec's string rule, `FUN_00199800`'s; the original's `"%s"` leaves an older text's bytes after the
 *   NUL, which no reader reads -- the port clears them); every other byte, the tail +0xe1..+0xff among them, as stored.
 *   A blob that is not an `'E'` record is served as the default record (`readAccountStats`, `FUN_002f9ac0`
 *   D:L198207-198222), so the write starts from that default -- the record the original's login posts for such an
 *   account (`FUN_002fa8f0` D:L198403-198405) -- and sets the text on it. A character past 0xff is no byte of the record
 *   (the codec's rule): the write is refused.
 * - **No text filter** stands between: the TextFilter's words were Sony's server's and are unread
 *   (`CHAT_FILTER_PLACEHOLDER`'s default, `chat.ts`, H-next d).
 */
import { RECORD_LAYOUT, RECORD_VERSION_E, defaultAccountStats } from '../../match/src/stats/accountStats';
import { ACCOUNT_STATS_BYTES, encodeAccountStats } from './stats/accountStatsCodec';
import type { AccountStatsStore } from './stats/accountStatsStore';

/** The record's fields a page may write: the description, the one ONLINE OPTIONS edits. */
export const OWNER_FIELDS = ['description'] as const;

/** The description's place: +0x9f, 66 bytes (`RECORD_LAYOUT.description`; `FUN_002fab80` D:L198513-198523). */
export const DESCRIPTION_FIELD = { offset: RECORD_LAYOUT.description.offset, size: (RECORD_LAYOUT.description as { size: number }).size } as const;

/**
 * The most of the description the original ever sends: `FUN_002f4df0` copies at most 0x40 bytes of the text into the
 * TextFilter request (D:L194755), and the callback prints the reply's text into the field (ELF 0x2fa800-0x2fa860); the
 * keyboard's 63 characters / 65 bytes come under it (research 119 §5). A longer body -- one no page of ours sends -- is cut here.
 */
export const DESCRIPTION_SENT_MAX = 0x40;

/** What a page sends: the owned fields, each optional. */
export interface OwnerFieldsRequest { description?: string }

/** The operation over the store: the bearer's own account, the owned fields only. */
export class OwnerFieldsService {
  constructor(private readonly store: AccountStatsStore) {}

  /** The account's description written as the field holds it; answers the stored text, or null (nothing written) for a character past 0xff. */
  write(accountId: number, request: OwnerFieldsRequest): { description: string } | null {
    const text = request.description ?? '';
    const cut = text.slice(0, DESCRIPTION_SENT_MAX);
    for (let i = 0; i < cut.length; i++) if (cut.charCodeAt(i) > 0xff) return null;
    const stored = this.store.accountStats(accountId);
    const out = stored.length >= ACCOUNT_STATS_BYTES && stored[0] === RECORD_VERSION_E
      ? Uint8Array.from(stored.subarray(0, ACCOUNT_STATS_BYTES))
      : encodeAccountStats(defaultAccountStats());
    out.fill(0, DESCRIPTION_FIELD.offset, DESCRIPTION_FIELD.offset + DESCRIPTION_FIELD.size);
    for (let i = 0; i < cut.length; i++) out[DESCRIPTION_FIELD.offset + i] = cut.charCodeAt(i);
    this.store.setAccountStats(accountId, out);
    return { description: cut };
  }
}
