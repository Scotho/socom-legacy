/**
 * SVC-12b (web sprint 10; research 261 §4, research 155 §1.1): the career stats record's 256 bytes -- the form the
 * client sends in `AccountUpdateStats` and `PlayerReport` and the server stores -- at SVC-12a's offsets and widths
 * (`RECORD_LAYOUT`, `accountStats.ts`). Pure: bytes in, a record out, and back; no store (SVC-12c's), no socket.
 *
 * Sources: the retail decompilation `socom2_game.elf.decomp.c` (`D:L<n>`), cited, never pasted.
 *
 * - **The writer of the bytes**: `FUN_002fab80` (D:L198446-198559) builds the 256-byte form from the session's record at
 *   0x66a750: the version, +0x01 and +0x02 byte by byte (D:L198465-198467), +0x03 and the rating (D:L198468-198469),
 *   the six 32-bit words +0x08..+0x20 (D:L198470-198476), the eight shorts +0x24..+0x32 (D:L198477-198484), then the four
 *   strings, the clan tag (+0x34, 12 bytes, D:L198463-198492), the clan's name (+0x40, 32, D:L198493-198503), the
 *   hometown (+0x60, 63, D:L198504-198512) and the description (+0x9f, 66, D:L198513-198523). It writes +0x00..+0xe0
 *   and nothing past (`BUILD_BYTES`); the session's fields at each build: +0x01 bit 7 (D:L198524), the minutes
 *   (D:L198525-198532), the clan's name and tag (D:L198533-198541), the leader bit (D:L198542-198547), the hometown
 *   (D:L198548-198554), the position (D:L198555).
 * - **The bits**: the hit percentage, +0x01 bits 0-6 with bit 7 kept (the fold `FUN_00225070` D:L76637-76641); the
 *   games count, +0x20 bits 0-21, and the bonus objectives, bits 22-31, one word (D:L76635-76636, D:L76652-76654);
 *   the team, +0x02 bits 5-6 (`FUN_002ef7f0` D:L191440-191452); the leader, +0x02 bit 7 (D:L198542-198547); the gender,
 *   +0x03 bits 0-1 (D:L198213-198214).
 * - **The reader**: PLAYER INFO (`FUN_002f0020`) prints each field from a copy of the record, by its offset: the rating
 *   D:L191978, the position D:L191973, the minutes D:L192022, the seconds D:L192130, the rounds D:L191988, D:L191993,
 *   the games D:L191983 (`& 0x3fffff`), the kills D:L192071, the eight shorts D:L192076-192121 (loaded `lhu`, ELF
 *   0x2f0aa4-0x2f0d14: unsigned, research 261 §1), the bonus objectives D:L192111 (`>> 6` of the word's high half), the
 *   hit percentage D:L192116 (`& 0x7f`), the tag D:L191933, the clan's name D:L191968, the leader D:L191962, the hometown
 *   D:L192010, the description D:L192063.
 * - **The parser**: `FUN_002f9ac0` copies an `'E'` record whole, 0xe4 bytes (D:L198088-198092); any first byte it does
 *   not know -- a new account's 256 zero bytes -- becomes the default record, `'E'`, rating 1000, the gender bit
 *   (D:L198207-198222; `defaultAccountStats`). `'D'`..`'A'`, `'N'` and `'Q'` it upgrades (D:L198093-198206); here they
 *   too decode as the default: `STATS_OLDER_VERSION_PLACEHOLDER`. The rule that a stored blob whose first byte is not
 *   `'E'` is served as the default is SVC-12c's, tested there (roadmap 06, SVC-12c's OT.R18 note).
 *
 * **The one decoder** (SVC-12e, W18.R2; research 261 §11): every reader of the record decodes it here -- the store, the
 * results queue, the void, the ladder, the owner-fields path and the modern UI's account route (`modernHttp.ts`, whose
 * PLAYER INFO rows are `statsRecord.ts`'s layer over this record). The modern UI tree's own decoder is retired; its five
 * differences were decided at the source: (a) the older letters decode as the default (the parser has no failure
 * branch), (b) one name for the default's gender bit (`STATS_DEFAULT_GENDER_PLACEHOLDER`), (c) +0x0c and +0x10 are `u32`
 * words, (d) a blob of any length but 256 is refused, and (e) the stored against the live position is SVC-15a's.
 *
 * The integers are little-endian (the EE; the s4 slice's `E8-03-00-00` is the rating 1000). A field's value past its
 * width is cut to it, as the original's field stores it (the games' 2^22 wraps to 0, research 261 §1). The strings are
 * the record's bytes, one character a byte (code units 0x00-0xff; `STATS_TEXT_ENCODING_READING`), copied as
 * `FUN_00199800` copies them: up to the field's size, the rest zero, no NUL when the string fills the field; read back
 * up to the first NUL or the field's end.
 */
import {
  defaultAccountStats, RECORD_LAYOUT, RECORD_VERSION_E, STATS_DEFAULT_GENDER_PLACEHOLDER, type AccountStatsRecord,
  type FieldPlace,
} from '../../../match/src/stats/accountStats';

/** The message's record field: `ACCOUNTSTATS_MAXLEN` 256 (`Constants.cs:12`; research 155 §1.1, §1.3). */
export const ACCOUNT_STATS_BYTES = 256;

/** The bytes `FUN_002fab80` writes: +0x00..+0xe0, the description's 66 bytes ending at +0xe0 (D:L198513-198523). */
export const BUILD_BYTES = 0xe1;

/**
 * STATS_WIRE_TAIL_PLACEHOLDER (research 261 §4, §6): the byte this codec writes at +0xe1..+0xff. The original's build
 * never writes them (`FUN_002fab80` D:L198446-198559 stops at +0xe0): they are whatever the caller's buffer held -- the
 * s4 slice's four records carry addresses there (lines 114, 176, 262, 270) -- and no reader of the record reads them
 * (PLAYER INFO's last field is the description at +0x9f). Zero here; the decoder ignores them.
 */
export const STATS_WIRE_TAIL_PLACEHOLDER = 0;

/**
 * STATS_OLDER_VERSION_PLACEHOLDER (research 261 §4, §6): what a record whose first byte is `'D'`, `'C'`, `'B'`, `'A'`,
 * `'N'` or `'Q'` decodes to here -- the default record, as any other byte but `'E'` does. The original upgrades those
 * forms step by step (`FUN_002f9ac0` D:L198093-198206); none is transcribed, because our server writes `'E'` only and
 * holds no record of an earlier client.
 */
export const STATS_OLDER_VERSION_PLACEHOLDER = 'default' as const;

/**
 * The first bytes `FUN_002f9ac0` upgrades, in its order (SVC-12e (a), research 261 §11): `'D'` (D:L198093, to `'E'` by
 * D:L198123), `'C'` (D:L198125, to `'D'`), `'B'` (D:L198155), `'A'` (D:L198165) and `'N'` / `'Q'` (D:L198195, to `'A'`
 * by D:L198205), each building the next form and parsing it again. The decoder gives each the default
 * (`STATS_OLDER_VERSION_PLACEHOLDER`); the set lets a reader say that the rows are the stand-in's, not the record's.
 */
export const STATS_OLDER_VERSIONS: ReadonlySet<number> = new Set([0x44, 0x43, 0x42, 0x41, 0x4e, 0x51]);

/**
 * STATS_TEXT_ENCODING_READING (research 261 §6, §11; research 155 §8): the strings' character set past ASCII is not
 * read (the software keyboard's set, research 119): a byte is carried as the character of the same code (0x00-0xff,
 * latin1), so every record round-trips, and the encoder refuses a character above 0xff. (MU-12a named it in
 * `statsRecord.ts`; folded into the one codec by SVC-12e.)
 */
export const STATS_TEXT_ENCODING_READING = 'latin1' as const;

/**
 * STATS_BYTE1_BIT7_PLACEHOLDER (research 261 §4, §6; research 155 §1.1, §8): +0x01 bit 7, the byte `DAT_0045a0c3` the
 * build copies in (D:L198524), whose meaning and writer are not read; set on both players of the s4 slice. Carried
 * as the record holds it (`byte01Bit7`); 0 in the default record (D:L198212).
 */
export const STATS_BYTE1_BIT7_PLACEHOLDER = 'carried' as const;

/**
 * STATS_BYTE2_LOW_BITS_PLACEHOLDER (research 261 §4, §6; research 155 §1.1, §8): +0x02 bits 0-4, no writer or reader
 * read. Carried as the record holds them (`byte02Low5`); 0 in the default record.
 */
export const STATS_BYTE2_LOW_BITS_PLACEHOLDER = 'carried' as const;

/**
 * STATS_BYTE3_HIGH_BITS_PLACEHOLDER (research 261 §4, §6; research 155 §1.1, §8): +0x03 bits 2-7, no writer or reader
 * read. Carried as the record holds them (`byte03High6`); 0 in the default record.
 */
export const STATS_BYTE3_HIGH_BITS_PLACEHOLDER = 'carried' as const;

const FIELDS = Object.entries(RECORD_LAYOUT) as [keyof AccountStatsRecord, FieldPlace][];

/** A field's bit mask at its width: bits within the byte at `offset` (+0x01..+0x03) or the word at +0x20. */
const bitMask = (bits: number): number => (bits >= 32 ? 0xffffffff : (2 ** bits) - 1);

/** The record's 256 bytes, as `FUN_002fab80` lays them (the tail +0xe1..+0xff `STATS_WIRE_TAIL_PLACEHOLDER`). */
export function encodeAccountStats(record: AccountStatsRecord): Uint8Array {
  const out = new Uint8Array(ACCOUNT_STATS_BYTES).fill(STATS_WIRE_TAIL_PLACEHOLDER, BUILD_BYTES);
  const view = new DataView(out.buffer);
  for (const [key, place] of FIELDS) {
    const value = record[key];
    switch (place.kind) {
      case 'u8': out[place.offset] = (value as number) & 0xff; break;
      case 'int32': view.setInt32(place.offset, (value as number) | 0, true); break;
      case 'u32': view.setUint32(place.offset, (value as number) >>> 0, true); break;
      case 'u16': view.setUint16(place.offset, (value as number) & 0xffff, true); break;
      case 'bits': {
        const word = place.offset === 0x20;   // the games and the bonus objectives share +0x20's word; the rest a byte
        const old = word ? view.getUint32(place.offset, true) : out[place.offset]!;
        const mask = bitMask(place.bits) * 2 ** place.bit;
        const next = (old & ~mask) | (((value as number) & bitMask(place.bits)) * 2 ** place.bit);
        if (word) view.setUint32(place.offset, next >>> 0, true); else out[place.offset] = next & 0xff;
        break;
      }
      case 'text': {
        const s = value as string;
        for (let i = 0; i < Math.min(s.length, place.size); i++) {
          const c = s.charCodeAt(i);
          if (c > 0xff) throw new RangeError(`${key}: the record's strings are bytes (${STATS_TEXT_ENCODING_READING}); U+${c.toString(16)} is not one`);
          out[place.offset + i] = c;
        }
        break;
      }
    }
  }
  return out;
}

/**
 * The record a stored blob holds. A first byte other than `'E'` decodes as the default (`FUN_002f9ac0`
 * D:L198207-198222; `STATS_OLDER_VERSION_PLACEHOLDER`), its gender bit from `genderValve` (the client's valve
 * `PLAYERGENDER`, D:L198213-198214; absent, `STATS_DEFAULT_GENDER_PLACEHOLDER`). +0xe1..+0xff are not read.
 *
 * A blob of any length but 256 is refused with a `RangeError` (SVC-12e (d), research 261 §11): the record is the
 * message's fixed 256-byte field (`ACCOUNTSTATS_MAXLEN`), the build fills a 256-byte buffer and the parser reads it
 * with no length, so no shorter or longer record exists to read; zero-filling one would invent bytes. The store holds
 * 256 always (its write, its load and its schema each refuse another width), so only a caller's slip reaches this.
 */
export function decodeAccountStats(bytes: Uint8Array, genderValve: boolean = STATS_DEFAULT_GENDER_PLACEHOLDER): AccountStatsRecord {
  if (bytes.length !== ACCOUNT_STATS_BYTES) {
    throw new RangeError(`the stats record is ${ACCOUNT_STATS_BYTES} bytes (ACCOUNTSTATS_MAXLEN); this one holds ${bytes.length}`);
  }
  const b = new Uint8Array(bytes);   // a copy at offset 0 (a Node Buffer's `slice` would be a view into its pool)
  if (b[0] !== RECORD_VERSION_E) return defaultAccountStats(genderValve);
  const view = new DataView(b.buffer);
  const r = defaultAccountStats() as unknown as Record<keyof AccountStatsRecord, number | string>;
  for (const [key, place] of FIELDS) {
    switch (place.kind) {
      case 'u8': r[key] = b[place.offset]!; break;
      case 'int32': r[key] = view.getInt32(place.offset, true); break;
      case 'u32': r[key] = view.getUint32(place.offset, true); break;
      case 'u16': r[key] = view.getUint16(place.offset, true); break;
      case 'bits': {
        const raw = place.offset === 0x20 ? view.getUint32(place.offset, true) : b[place.offset]!;
        r[key] = Math.floor(raw / 2 ** place.bit) & bitMask(place.bits);
        break;
      }
      case 'text': {
        let s = '';
        for (let i = 0; i < place.size && b[place.offset + i] !== 0; i++) s += String.fromCharCode(b[place.offset + i]!);
        r[key] = s;
        break;
      }
    }
  }
  return r as unknown as AccountStatsRecord;
}
