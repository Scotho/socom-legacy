/**
 * What a text of JSON holds, counted before it is read in (product track, a browser adaptation: a geometry file's header and
 * a layout file, `./geometryFile`, `../layoutFile`). What reading a text in costs goes by what it holds and how, not by its
 * length alone, so the two readers count first and refuse in words. One pass over the text's bytes or characters that
 * builds nothing, about two seconds a gigabyte (2026-12-24); it judges no spelling: a text that is no JSON is the parser's to refuse.
 */
export interface TextBounds {
  /** How many lists and objects may stand one in another. */
  deep: number;
  /** The entries of every list and object together, an empty one counted as one entry. A name is none. */
  values: number;
  /** Lists and objects in all. */
  lists: number;
  /** Entries of any one list or object. */
  entries: number;
  /** Characters of any one string or name, as they are written (bytes, where the text is bytes). */
  string: number;
}

/** The words for each bound passed, one set for the reader (`pastTextBounds`) and the writer (`countedText`). */
const PAST = {
  deep: (it: string, most: number) => `${it} nests more than ${most} deep`,
  values: (it: string, most: number) => `${it} holds more than ${most} values`,
  lists: (it: string, most: number) => `${it} holds more than ${most} lists and objects`,
  entries: (it: string, most: number) => `a list or an object of ${it} holds more than ${most} entries`,
  string: (it: string, most: number) => `a string of ${it} is longer than ${most} characters`,
} as const;

/**
 * The same count taken while a text is written: asked for every value `JSON.stringify`'s replacer hands on, it answers which
 * of `bounds` the text is past by then, or null. A list and an object are counted whole when they are met, so it costs next
 * to nothing beside the writing. How deep the text nests it does not ask: that is the writer's own form, not the map's.
 */
export function countedText(bounds: Omit<TextBounds, 'deep'>, it: string): (v: unknown) => string | null {
  let values = 0, lists = 0;
  /** `x` as it is written, in bytes, when it can be past the bound at all (a character is six at the most). */
  const long = (x: string): boolean => x.length * 6 > bounds.string && new TextEncoder().encode(JSON.stringify(x)).length - 2 > bounds.string;
  return (v) => {
    if (typeof v === 'string') return long(v) ? PAST.string(it, bounds.string) : null;
    if (typeof v !== 'object' || v === null) return null;
    let n = 0;
    if (Array.isArray(v)) n = v.length;
    else for (const k in v) {
      if ((v as Record<string, unknown>)[k] === undefined) continue;   // not written
      if (long(k)) return PAST.string(it, bounds.string);
      n++;
    }
    lists++;
    values += Math.max(1, n);
    if (n > bounds.entries) return PAST.entries(it, bounds.entries);
    if (values > bounds.values) return PAST.values(it, bounds.values);
    return lists > bounds.lists ? PAST.lists(it, bounds.lists) : null;
  };
}

const QUOTE = 0x22, COMMA = 0x2c, BACKSLASH = 0x5c;
/** Characters looked at in one go where the text is a string. */
const PIECE = 65_536;

/**
 * Which of `bounds` the text is past, as the words after "its text" or "the file" (`it`), or null. It stops at the first.
 */
export function pastTextBounds(text: Uint8Array | string, bounds: TextBounds, it: string): string | null {
  /** The entries of each list and object still open, by its depth. */
  const entries = new Float64Array(bounds.deep + 1);
  // Where one piece of the text left off for the next: the numbers are the loop's own while it runs, which is half its cost.
  let depthAt = 0, valuesAt = 0, listsAt = 0, inString = false, escapedAt = false, lengthAt = 0;
  const past = (codes: Uint8Array | Uint16Array, n: number): string | null => {
    const deepest = bounds.deep, mostValues = bounds.values, mostLists = bounds.lists, mostEntries = bounds.entries;
    let depth = depthAt, values = valuesAt, lists = listsAt, i = 0;
    for (;;) {
      if (inString) {
        // To the string's end, or this piece's: an escaped character is none that ends it.
        const from = i;
        let escaped = escapedAt, c = 0;
        for (; i < n; i++) {
          c = codes[i]!;
          if (escaped) { escaped = false; c = 0; } else if (c === BACKSLASH) escaped = true;
          else if (c === QUOTE) break;
        }
        lengthAt += i - from;
        escapedAt = escaped;
        if (lengthAt > bounds.string) return PAST.string(it, bounds.string);
        if (i === n) break;
        inString = false;
        i++;
      }
      for (; i < n; i++) {
        const c = codes[i]!;
        // A digit, a sign, a colon, a letter: nothing to count.
        if (c > COMMA && c < 0x5b) continue;
        if (c === QUOTE) { inString = true; lengthAt = 0; i++; break; }
        if (c === COMMA) {
          if (++values > mostValues) return PAST.values(it, mostValues);
          if (++entries[depth]! > mostEntries) return PAST.entries(it, mostEntries);
        } else if (c === 0x5b || c === 0x7b) {                       // [ {
          if (++depth > deepest) return PAST.deep(it, deepest);
          entries[depth] = 1;
          if (++values > mostValues) return PAST.values(it, mostValues);
          if (++lists > mostLists) return PAST.lists(it, mostLists);
        } else if ((c === 0x5d || c === 0x7d) && depth > 0) depth--; // ] }
      }
      if (i >= n && !inString) break;
    }
    depthAt = depth; valuesAt = values; listsAt = lists;
    return null;
  };
  if (typeof text !== 'string') return past(text, text.length);
  const piece = new Uint16Array(PIECE);
  for (let at = 0; at < text.length; at += PIECE) {
    const n = Math.min(PIECE, text.length - at);
    for (let i = 0; i < n; i++) piece[i] = text.charCodeAt(at + i);
    const why = past(piece, n);
    if (why) return why;
  }
  return null;
}
