// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Settings } from '@s2u/card';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import {
  PROFANITY_FILTER_ADAPTATION, PROFANITY_FILTER_DEFAULT_ADAPTATION, PROFANITY_FILTER_KEY, PROFANITY_FILTER_VALUES, PROFANITY_FILTER_WORDS,
  PROFANITY_LIST_ATTRIBUTION, censor, censorIfOn, readProfanityFilter, saveProfanityFilter,
} from '../src/profanityFilter';
import { EXCLUDED, PROFANITY_SLURS_OWNER, PROFANITY_WORDS, PROFANITY_WORDS_COMMIT } from '../src/profanityWords';

/**
 * PSR-6 (R4P.R11; product track, **a browser adaptation** with no original): a client-side profanity filter over other
 * players' chat, kept in this browser (the owner, Scotho, 2026-11-23: "Include but add a profanity filter setting in the
 * logical places to disable it"; then "Open list, default OFF"). Since 2026-12-02 Slurs only by default (the owner: "Large
 * priority for tonight. The ingame slur filter default on.", then "Slurs only and make this a priority."). The list is
 * LDNOOBW's `en` (CC BY 4.0), trimmed by redotcom, and the slur list a subset of it; the matcher is whole words,
 * case-blind, with the suffixes s / es / ed / ing.
 */
function memory(): { settings: Settings; data: Map<string, string> } {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  return { settings: new Settings(() => storage as unknown as Storage, { report: () => {} } as never), data };
}
const stars = (n: number): string => '*'.repeat(n);

describe('PSR-6: the matcher (`censor`), whole words of the trimmed list', () => {
  it('masks a listed word with stars of the same length', () => {
    expect(censor('shit')).toBe('****');
    expect(censor('oh shit here they come')).toBe('oh **** here they come');
    expect(censor('fuck this')).toBe('**** this');
  });

  it('is case-blind', () => {
    expect(censor('SHIT')).toBe('****');
    expect(censor('ShIt happens')).toBe('**** happens');
  });

  it('masks a listed single word with the suffixes s / es / ed / ing, still whole', () => {
    expect(censor('shits')).toBe(stars(5));
    expect(censor('fucked up')).toBe(`${stars(6)} up`);
    expect(censor('fucking hell')).toBe(`${stars(7)} hell`);
    expect(censor('bitches')).toBe(stars(7));
    expect(censor('shitty')).toBe(stars(6));             // its own entry
    expect(censor('spices')).toBe('spices');             // -es only after s, x, z, ch, sh: a plural, never another word
  });

  // The controller's yes (2026-11-23) to PSR-6 review finding 2: -d after a final e, -er(s), and the doubled final consonant
  // before -ing / -ed / -er -- whole words still. A silent e also drops before -ing ("raping"), the same gap as -d.
  it('the extended suffixes: -d after a final e, -er / -ers, a doubled final consonant, a silent e dropped before -ing', () => {
    expect(censor('raped')).toBe(stars(5));               // RED before: -d after a final e
    expect(censor('raping')).toBe(stars(6));              // the silent e dropped
    expect(censor('fucker')).toBe(stars(6));              // -er
    expect(censor('fuckers')).toBe(stars(7));             // -ers
    expect(censor('shitting')).toBe(stars(8));            // the doubled final consonant before -ing
    expect(censor('shitted')).toBe(stars(7));             // ... before -ed
    expect(censor('shitter')).toBe(stars(7));             // ... before -er
    expect(censor('cummer')).toBe(stars(6));
  });

  it('the extended suffixes make no new false positive: near-misses, real words that look derived, substrings', () => {
    // the controller's list: near-misses and words that hold a listed word inside, or look like a derived form
    for (const w of ['grapes', 'graped', 'grape', 'assessed', 'classes', 'therapist', 'shitake', 'Dickens', 'cocktail', 'scrapped',
      // real English words that the -er / doubling rules would otherwise build from a listed word (ALLOWED_FORMS)
      'cocker', 'cockers', 'dicker', 'dickers', 'dickered', 'dickering', 'titter', 'titters', 'tittered', 'tittering', 'titer', 'titers',
      'assess',
      // the extended-suffix delta check: ordinary words the rules (or the earlier -ed) would build -- RED at 5874f83fba
      'scatter', 'scatters', 'Monger', 'mongers', 'Spicer', 'spicers', 'spiced', 'skeeter', 'cocked']) {
      expect(censor(w), w).toBe(w);
      expect(censor(`the ${w} line`), w).toBe(`the ${w} line`);
    }
    expect(censor('asses')).toBe(stars(5));               // a plural of a listed word, masked
    // the controller's correction (2026-11-23): the exemptions are for words the suffix rules BUILD; a listed entry stands,
    // so "cumming" (listed) is masked, the rare surname included, in an opt-in filter -- RED at e15ce70da3
    expect(censor('Cumming')).toBe(stars(7));
  });

  it('never masks a substring: class, assess, Essex, Scunthorpe, cockpit, passage, analysis, therapist, titanic, cumulative', () => {
    for (const w of ['class', 'assess', 'Essex', 'Scunthorpe', 'cockpit', 'passage', 'analysis', 'therapist', 'Titanic', 'cumulative']) {
      expect(censor(w), w).toBe(w);
      expect(censor(`the ${w} line`), w).toBe(`the ${w} line`);
    }
  });

  it('ASCII punctuation is a boundary; an apostrophe inside a word belongs to the word', () => {
    expect(censor('shit!')).toBe('****!');
    expect(censor('(shit),fuck.')).toBe('(****),****.');
    expect(censor('"shit"')).toBe('"****"');
    expect(censor('\'shit\'')).toBe('\'****\'');          // quotes, not inside a word
    expect(censor('shit\'s')).toBe('shit\'s');            // the apostrophe joins: "shit's" is not a listed word
    expect(censor('shit_shit')).toBe('****_****');        // only letters and digits are word characters
    expect(censor('shit2')).toBe('shit2');                // a digit is a word character
  });

  it('masks a multi-word entry across any run of whitespace, the whitespace kept', () => {
    expect(censor('ball gag')).toBe('**** ***');
    expect(censor('a BALL   gag here')).toBe('a ****   *** here');
    expect(censor('ball gags')).toBe('ball gags');        // suffixes are single words' only
    expect(censor('football gag')).toBe('football gag');
  });

  it('the empty line; a 63-character line keeps its length', () => {
    expect(censor('')).toBe('');
    const line = 'shit '.repeat(12) + 'fuc';
    expect(line).toHaveLength(63);
    const out = censor(line);
    expect(out).toHaveLength(63);
    expect(out).toBe('**** '.repeat(12) + 'fuc');
  });

  it('EXCLUDED: ordinary SEAL words pass, and none is in the list', () => {
    expect(EXCLUDED).toEqual(expect.arrayContaining(['sex', 'sexy', 'nude', 'nsfw', 'butt', 'suck', 'sucks', 'boob', 'escort', 'kill', 'shoot']));
    expect(EXCLUDED).not.toContain('ass');                // "ass" whole is kept (decided: profanity as a whole word)
    // PSR-6's review: entries that mask ordinary tactical talk ("snatch and grab", a hostage "tied up", "hardcore",
    // a team's "domination") are removed too
    for (const w of ['snatch', 'tied up', 'hardcore', 'domination']) {
      expect(EXCLUDED, w).toContain(w);
      expect(PROFANITY_WORDS, w).not.toContain(w);
    }
    for (const w of EXCLUDED) {
      expect(PROFANITY_WORDS, w).not.toContain(w);
      expect(censor(w), w).toBe(w);
      expect(censor(`${w.toUpperCase()} now`), w).toBe(`${w.toUpperCase()} now`);
    }
    expect(censor('escort the VIP, kill the tango, shoot')).toBe('escort the VIP, kill the tango, shoot');
    expect(censor('cover my ass')).toBe('cover my ***');
  });

  it('every entry is lowercase printable ASCII, trimmed, and listed once', () => {
    expect(PROFANITY_WORDS.length).toBeGreaterThan(300);
    for (const w of PROFANITY_WORDS) {
      expect(w, JSON.stringify(w)).toMatch(/^[ -~]+$/);
      expect(w).toBe(w.toLowerCase());
      expect(w).toBe(w.trim());
    }
    expect(new Set(PROFANITY_WORDS).size).toBe(PROFANITY_WORDS.length);
    for (const w of PROFANITY_WORDS) if (!/[^a-z0-9 ]/.test(w)) expect(censor(w), w).toBe(w.replace(/[^ ]/g, '*'));
  });

  it('the word list carries its credit header: the title, Shutterstock, CC BY 4.0, the licence URL, the commit, the changes', () => {
    const src = readFileSync(resolve(import.meta.dirname, '..', 'src', 'profanityWords.ts'), 'utf8');
    const head = src.slice(0, src.indexOf('export'));
    expect(head).toContain('List of Dirty, Naughty, Obscene, and Otherwise Bad Words');
    expect(head).toContain('© 2012–2020 Shutterstock, Inc.');
    expect(head).toContain('CC BY 4.0');
    expect(head).toContain('https://creativecommons.org/licenses/by/4.0/');
    expect(head).toContain('github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words');
    expect(PROFANITY_WORDS_COMMIT).toMatch(/^[0-9a-f]{40}$/);
    expect(head).toContain(PROFANITY_WORDS_COMMIT);
    // CC BY 4.0 asks that changes be indicated: the header names them (PROFANITY-PC3's red: this pinned an older phrase)
    expect(head).toContain('Changes, made by redotcom:');
    expect(head).toMatch(/EXCLUDED entries below removed/);
  });

  it('PROFANITY_LIST_ATTRIBUTION names the list, Shutterstock, CC BY 4.0 and the licence URL', () => {
    expect(PROFANITY_LIST_ATTRIBUTION).toContain('List of Dirty, Naughty, Obscene, and Otherwise Bad Words');
    expect(PROFANITY_LIST_ATTRIBUTION).toContain('Shutterstock');
    expect(PROFANITY_LIST_ATTRIBUTION).toContain('CC BY 4.0');
    expect(PROFANITY_LIST_ATTRIBUTION).toContain('creativecommons.org/licenses/by/4.0');
    expect(PROFANITY_LIST_ATTRIBUTION).toMatch(/entries removed/);
  });
});

describe('PSR-6: the setting (s2u.viewer.profanityFilter), Slurs only by default (the owner, 2026-12-02)', () => {
  it('the key is one of the page\'s keys; Off / Slurs only / All listed words, Slurs only by default; a browser adaptation naming R4P.R11', () => {
    expect(PROFANITY_FILTER_KEY).toBe('s2u.viewer.profanityFilter');
    expect(PAGE_SETTING_KEYS).toContain(PROFANITY_FILTER_KEY);
    expect(PROFANITY_FILTER_VALUES).toEqual(['off', 'slurs', 'all']);
    expect(PROFANITY_FILTER_VALUES.map((v) => PROFANITY_FILTER_WORDS[v])).toEqual(['Off', 'Slurs only', 'All listed words']);
    expect(PROFANITY_FILTER_DEFAULT_ADAPTATION).toBe('slurs');
    expect(PROFANITY_FILTER_ADAPTATION).toMatch(/R4P\.R11/);
    expect(PROFANITY_FILTER_ADAPTATION).toMatch(/browser adaptation/);
  });

  it('the default\'s record carries the owner\'s words of 2026-12-02 beside the 2026-11-23 words they reverse', () => {
    expect(PROFANITY_FILTER_ADAPTATION).toContain('Large priority for tonight. The ingame slur filter default on.');
    expect(PROFANITY_FILTER_ADAPTATION).toContain('Slurs only and make this a priority.');
    expect(PROFANITY_FILTER_ADAPTATION).toContain('Open list, default OFF');
  });

  it('reads Slurs only with an empty store or an unknown value; a stored \'off\' Off; the old stored \'on\' the whole list', () => {
    const { settings, data } = memory();
    expect(readProfanityFilter(settings)).toBe('slurs');
    data.set(PROFANITY_FILTER_KEY, 'bogus');
    expect(readProfanityFilter(settings)).toBe('slurs');
    data.set(PROFANITY_FILTER_KEY, 'off');
    expect(readProfanityFilter(settings)).toBe('off');
    data.set(PROFANITY_FILTER_KEY, 'on');
    expect(readProfanityFilter(settings)).toBe('all');
    expect(data.get(PROFANITY_FILTER_KEY)).toBe('on');   // mapped on read only, never rewritten
  });

  it('saves All listed words as the old \'on\' (one stored word for the whole list), Slurs only as \'slurs\', Off as \'off\'', () => {
    const { settings, data } = memory();
    saveProfanityFilter('all', settings);
    expect([data.get(PROFANITY_FILTER_KEY), readProfanityFilter(settings)]).toEqual(['on', 'all']);
    saveProfanityFilter('slurs', settings);
    expect([data.get(PROFANITY_FILTER_KEY), readProfanityFilter(settings)]).toEqual(['slurs', 'slurs']);
    saveProfanityFilter('off', settings);
    expect([data.get(PROFANITY_FILTER_KEY), readProfanityFilter(settings)]).toEqual(['off', 'off']);
  });

  it('nothing stored: a slur is masked, a word only on the whole list is not, and the store is left empty', () => {
    const { settings, data } = memory();
    expect(censorIfOn('you kike', settings)).toBe('you ****');
    expect(censorIfOn('white power now', settings)).toBe('***** ***** now');
    expect(censorIfOn('oh shit', settings)).toBe('oh shit');
    expect(data.size).toBe(0);
  });

  it('a stored \'on\' (the old value) masks the whole list; a stored \'off\' masks nothing; neither is rewritten', () => {
    const { settings, data } = memory();
    data.set(PROFANITY_FILTER_KEY, 'on');
    expect(censorIfOn('oh shit', settings)).toBe('oh ****');
    expect(censorIfOn('you kike', settings)).toBe('you ****');
    expect([...data.entries()]).toEqual([[PROFANITY_FILTER_KEY, 'on']]);
    data.set(PROFANITY_FILTER_KEY, 'off');
    expect(censorIfOn('oh shit', settings)).toBe('oh shit');
    expect(censorIfOn('you kike', settings)).toBe('you kike');
    expect([...data.entries()]).toEqual([[PROFANITY_FILTER_KEY, 'off']]);
  });

  it('censorIfOn reads the key at each call: the switch applies at once', () => {
    const { settings } = memory();
    expect(censorIfOn('oh shit', settings)).toBe('oh shit');
    saveProfanityFilter('all', settings);
    expect(censorIfOn('oh shit', settings)).toBe('oh ****');
    saveProfanityFilter('off', settings);
    expect(censorIfOn('oh shit', settings)).toBe('oh shit');
  });
});

describe('PSR-6: the slur list (`PROFANITY_SLURS_OWNER`, the owner\'s "Slurs only", 2026-12-02)', () => {
  const OWNER_LIST = [
    'beaner', 'beaners', 'coon', 'coons', 'darkie', 'fag', 'faggot', 'honkey', 'jigaboo', 'jiggaboo', 'jiggerboo', 'kike',
    'nigga', 'nigger', 'nig nog', 'paki', 'pikey', 'raghead', 'slanteye', 'spic', 'towelhead', 'tranny', 'shemale',
    'wetback', 'bulldyke', 'carpet muncher', 'carpetmuncher', 'fudge packer', 'fudgepacker', 'white power', 'neonazi',
    'swastika', 'mong', 'spastic',
  ];
  it('is exactly the list the controller relayed, and every entry is an entry of the whole list (the same matcher)', () => {
    expect([...PROFANITY_SLURS_OWNER]).toEqual(OWNER_LIST);
    for (const w of PROFANITY_SLURS_OWNER) expect(PROFANITY_WORDS, w).toContain(w);
    expect(PROFANITY_SLURS_OWNER).not.toContain('negro');   // the Spanish word: never on the default list
  });
  it('every entry is masked by the slur list and by the whole list', () => {
    for (const w of PROFANITY_SLURS_OWNER) {
      expect(censor(`x ${w} y`, 'slurs'), w).toBe(`x ${w.replace(/\S/g, '*')} y`);
      expect(censor(`x ${w} y`, 'all'), w).toBe(`x ${w.replace(/\S/g, '*')} y`);
    }
  });
  it('whole words only: spices, cocoon, raccoon, tycoon, Pakistan, mongoose are never masked; coon and coons are', () => {
    for (const t of ['spices', 'cocoon', 'cocoons', 'raccoon', 'raccoons', 'tycoon', 'tycoons', 'Pakistan', 'mongoose', 'monger', 'spiced']) {
      expect(censor(t, 'slurs'), t).toBe(t);
      expect(censor(t, 'all'), t).toBe(t);
    }
    expect(censor('coon coons COON', 'slurs')).toBe('**** ***** ****');
  });
  it('the slur list leaves a word only on the whole list; `censor` with no list is the whole list', () => {
    expect(censor('oh shit', 'slurs')).toBe('oh shit');
    expect(censor('oh shit', 'all')).toBe('oh ****');
    expect(censor('oh shit')).toBe('oh ****');
  });
});
