import type { Settings } from '@s2u/card';
import { pageSettings } from './pageStore';
import { PROFANITY_SLURS_OWNER, PROFANITY_WORDS } from './profanityWords';

/**
 * PSR-6 (R4P.R11; product track, **a browser adaptation** with no original): a profanity filter over other players'
 * chat, kept in this browser, Slurs only by default (since 2026-12-02; Off before). The original's only filter is the server's mandatory one on published
 * text (`NetCensorText`, `NET_CENSOR_TEXT_PLACEHOLDER`; the chat's `CHAT_FILTER_PLACEHOLDER`), which stays as it is;
 * this one is the viewer's own, on the lines it receives, and changes nothing sent or drawn for anyone else.
 *
 * What it masks: another player's chat text (the round's lines, the lobby queue's lines in a round, a teammate's custom
 * message, the briefing room's history at each draw, the game lobby's chat). Never a name or a clan tag, never the
 * page's own line, never a system line (the controller's c and d, 2026-11-23).
 */
export const PROFANITY_FILTER_ADAPTATION =
  'a browser adaptation (R4P.R11; the owner, Scotho, 2026-11-23: "Include but add a profanity filter setting in the logical places to disable it", then "Open list, default OFF"; reversed by the owner, 2026-12-02T15:26:04Z: "Large priority for tonight. The ingame slur filter default on.", then (R416) "Slurs only and make this a priority."): other players\' chat text masked word for word, names never; Slurs only by default' as const;

export const PROFANITY_FILTER_KEY = 's2u.viewer.profanityFilter';
/** Which list masks: none, the slur list (`PROFANITY_SLURS_OWNER`), or the whole list (`PROFANITY_WORDS`). */
export type ProfanityFilterValue = 'off' | 'slurs' | 'all';
/** The values in the Options row's order (Communication > This browser > Profanity filter). */
export const PROFANITY_FILTER_VALUES: readonly ProfanityFilterValue[] = ['off', 'slurs', 'all'];
export const PROFANITY_FILTER_WORDS: Readonly<Record<ProfanityFilterValue, string>> = { off: 'Off', slurs: 'Slurs only', all: 'All listed words' };
/**
 * Unset: Slurs only. The owner, Scotho, 2026-12-02T15:26:04Z: "Large priority for tonight. The ingame slur filter default
 * on."; asked whether that is the whole list or slurs only, R416: "Slurs only and make this a priority." This reverses his
 * words of 2026-11-23, "Open list, default OFF" (the default was Off until 2026-12-02). A browser adaptation. The name
 * keeps its `_ADAPTATION` suffix: the options row, the tests and the record read it by this name.
 */
export const PROFANITY_FILTER_DEFAULT_ADAPTATION: ProfanityFilterValue = 'slurs';
/**
 * What the key holds for each value. The whole list is stored as `'on'`, the one value the filter had before 2026-12-02
 * (Off / On, where On was the whole list), so a browser that chose On keeps the whole list and nothing stored is
 * rewritten; `'slurs'` is new. Read back by `readProfanityFilter`; unset or unknown, the default.
 */
const STORED: Readonly<Record<ProfanityFilterValue, string>> = { off: 'off', slurs: 'slurs', all: 'on' };

/** The word list's credit, as the page shows it (the Options row's about; `./profanityWords`' header). */
export const PROFANITY_LIST_ATTRIBUTION =
  'Word list: List of Dirty, Naughty, Obscene, and Otherwise Bad Words, © 2012–2020 Shutterstock, Inc., CC BY 4.0 (creativecommons.org/licenses/by/4.0), entries removed.';

/**
 * What a string the key holds means (`STORED`, mapped on read only: nothing is written); unset or unknown, the default.
 * C108-2: also read off a storage event's own `newValue`, so another tab's changes are judged one by one.
 */
export function profanityFilterOf(stored: string | null | undefined): ProfanityFilterValue {
  return PROFANITY_FILTER_VALUES.find((k) => STORED[k] === stored) ?? PROFANITY_FILTER_DEFAULT_ADAPTATION;
}

/** The value this browser keeps (`profanityFilterOf`); unset or unknown, the default. */
export function readProfanityFilter(settings: Settings = pageSettings): ProfanityFilterValue {
  return profanityFilterOf(settings.get(PROFANITY_FILTER_KEY));
}

/** A match can forget previously allowed rows when the player tightens the filter in the same tab. */
const listeners = new Set<() => void>();
export function onProfanityFilterChange(f: () => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

export function saveProfanityFilter(value: ProfanityFilterValue, settings: Settings = pageSettings): void {
  settings.set(PROFANITY_FILTER_KEY, STORED[value]);
  if (settings === pageSettings) for (const listener of listeners) listener();
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * One entry's pattern. A multi-word entry matches across any run of whitespace, with no suffix. A single word takes:
 * - s, ed, ing, er, ers (the controller's b, 2026-11-23; -er/-ers by his yes to the review's finding 2);
 * - es after a word ending s, x, z, ch or sh only (an English plural, never another word: "spic" never hits "spices");
 * - after a final e: d, r, rs, and ing with the e dropped ("raped", "raping");
 * - after a final consonant: that consonant doubled before ing, ed, er, ers ("shitting", "shitter").
 * Every form stays a whole word; a derived form that is an ordinary English word is spared by `ALLOWED_FORMS`.
 */
const entry = (w: string): string => {
  if (/\s/.test(w)) return w.split(/\s+/).map(escape).join('\\s+');
  const forms = [escape(w) + (/(?:s|x|z|ch|sh)$/.test(w) ? '(?:es|s|ed|ing|er|ers)?' : '(?:s|ed|ing|er|ers)?')];
  if (/e$/.test(w)) forms.push(`${escape(w)}(?:d|r|rs)`, `${escape(w.slice(0, -1))}ing`);
  const last = w.slice(-1);
  if (/[b-df-hj-np-tv-z]/i.test(last)) forms.push(`${escape(w)}${escape(last)}(?:ing|ed|er|ers)`);
  return forms.length === 1 ? forms[0]! : `(?:${forms.join('|')})`;
};
/**
 * Ordinary English words the filter leaves alone, lowercase, whole words: ONLY forms the suffixes would build from a
 * listed word -- a spaniel, to haggle, to giggle, a lab's measure, to scatter (plain tactical talk), a monger, a Spicer, a
 * skeeter, spiced, and a cocked weapon (PSR-6's suffix delta check). A listed entry itself is never excepted (the
 * controller, 2026-11-23): "cumming" is listed, so it is masked, the surname included, in this opt-in filter.
 */
export const ALLOWED_FORMS: ReadonlySet<string> = new Set([
  'cocker', 'cockers', 'dicker', 'dickers', 'dickered', 'dickering', 'titter', 'titters', 'tittered', 'tittering',
  'titer', 'titers', 'scatter', 'scatters', 'monger', 'mongers', 'spicer', 'spicers', 'spiced', 'skeeter', 'cocked',
]);
/**
 * Whole words, case-blind: a match neither starts nor ends inside a word -- a word character is an ASCII letter or
 * digit, and an apostrophe between word characters belongs to the word ("shit's" is one word, not listed). The longest
 * entries first, so a phrase wins over a word inside it. One pattern per list, built by the same rule: the slur list is
 * a subset of the whole list, so its suffixes and `ALLOWED_FORMS` are the same.
 */
const pattern = (words: readonly string[]): RegExp => new RegExp(
  `(?<![A-Za-z0-9])(?<![A-Za-z0-9]')(?:${[...words].sort((a, b) => b.length - a.length).map(entry).join('|')})(?![A-Za-z0-9])(?!'[A-Za-z0-9])`,
  'gi',
);
const PATTERNS: Readonly<Record<'slurs' | 'all', RegExp>> = { slurs: pattern(PROFANITY_SLURS_OWNER), all: pattern(PROFANITY_WORDS) };

/**
 * `text` with each word of `list` masked (the whole list unless told): every character but whitespace a `*`, so the line
 * keeps its length.
 */
export function censor(text: string, list: 'slurs' | 'all' = 'all'): string {
  return text.replace(PATTERNS[list], (m) => (ALLOWED_FORMS.has(m.toLowerCase()) ? m : m.replace(/\S/g, '*')));
}

/** `censor` by this browser's choice (read at each call, so the switch applies at once); Off, `text`. */
export function censorIfOn(text: string, settings: Settings = pageSettings): string {
  const v = readProfanityFilter(settings);
  return v === 'off' ? text : censor(text, v);
}
