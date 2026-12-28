/**
 * PSR-6 (R4P.R11; product track, **a browser adaptation** with no original): the profanity filter's word list
 * (`./profanityFilter`). Data only.
 *
 * "List of Dirty, Naughty, Obscene, and Otherwise Bad Words" (en), © 2012–2020 Shutterstock, Inc., licensed CC BY 4.0
 * (https://creativecommons.org/licenses/by/4.0/), from
 * github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words, file `en`, at commit
 * 5faf2ba42d7b1c0977169ec3611df25a3c08eb13 (that repository's `master`, its latest commit 2020-07-13;
 * fetched 2026-11-23).
 *
 * Changes, made by redotcom: each entry lowercased and trimmed; the non-ASCII entries removed (chat is printable ASCII;
 * 1 removed); the EXCLUDED entries below removed. The licence's text is `LICENSES/CC-BY-4.0.txt`; the credit is
 * in THIRD_PARTY_NOTICES.md ("The web port") and on the filter's Options row.
 */

/** The upstream commit the list was taken at (the LDNOOBW repository's `master`). */
export const PROFANITY_WORDS_COMMIT = '5faf2ba42d7b1c0977169ec3611df25a3c08eb13';

/**
 * The entries removed by redotcom. The rule: a word a player says in plain tactical or everyday talk ("escort the VIP",
 * "that sucks", a "boob" a blunder), which the filter would mask far more often than it spares anyone. `kill` and
 * `shoot` are not in the list; they are held here so a later update of the list cannot add them. "ass" stays listed:
 * as a whole word it is profanity, and the matcher never hits it inside "class" or "passage".
 */
export const EXCLUDED: readonly string[] = [
  'sex', 'sexy', 'nude', 'nsfw', 'butt', 'suck', 'sucks', 'boob', 'escort', 'kill', 'shoot',
  'snatch', 'tied up', 'hardcore', 'domination',   // PSR-6's review: tactical talk ("snatch and grab", a hostage "tied up")
];

/** The list's entries, lowercase printable ASCII, in the upstream order, without EXCLUDED. */
export const PROFANITY_WORDS: readonly string[] = [
  '2g1c', '2 girls 1 cup', 'acrotomophilia', 'alabama hot pocket', 'alaskan pipeline', 'anal', 'anilingus', 'anus',
  'apeshit', 'arsehole', 'ass', 'asshole', 'assmunch', 'auto erotic', 'autoerotic', 'babeland', 'baby batter',
  'baby juice', 'ball gag', 'ball gravy', 'ball kicking', 'ball licking', 'ball sack', 'ball sucking', 'bangbros',
  'bangbus', 'bareback', 'barely legal', 'barenaked', 'bastard', 'bastardo', 'bastinado', 'bbw', 'bdsm', 'beaner',
  'beaners', 'beaver cleaver', 'beaver lips', 'beastiality', 'bestiality', 'big black', 'big breasts', 'big knockers',
  'big tits', 'bimbos', 'birdlock', 'bitch', 'bitches', 'black cock', 'blonde action', 'blonde on blonde action',
  'blowjob', 'blow job', 'blow your load', 'blue waffle', 'blumpkin', 'bollocks', 'bondage', 'boner', 'boobs',
  'booty call', 'brown showers', 'brunette action', 'bukkake', 'bulldyke', 'bullet vibe', 'bullshit', 'bung hole',
  'bunghole', 'busty', 'buttcheeks', 'butthole', 'camel toe', 'camgirl', 'camslut', 'camwhore', 'carpet muncher',
  'carpetmuncher', 'chocolate rosebuds', 'cialis', 'circlejerk', 'cleveland steamer', 'clit', 'clitoris',
  'clover clamps', 'clusterfuck', 'cock', 'cocks', 'coprolagnia', 'coprophilia', 'cornhole', 'coon', 'coons',
  'creampie', 'cum', 'cumming', 'cumshot', 'cumshots', 'cunnilingus', 'cunt', 'darkie', 'date rape', 'daterape',
  'deep throat', 'deepthroat', 'dendrophilia', 'dick', 'dildo', 'dingleberry', 'dingleberries', 'dirty pillows',
  'dirty sanchez', 'doggie style', 'doggiestyle', 'doggy style', 'doggystyle', 'dog style', 'dolcett', 
  'dominatrix', 'dommes', 'donkey punch', 'double dong', 'double penetration', 'dp action', 'dry hump', 'dvda',
  'eat my ass', 'ecchi', 'ejaculation', 'erotic', 'erotism', 'eunuch', 'fag', 'faggot', 'fecal', 'felch', 'fellatio',
  'feltch', 'female squirting', 'femdom', 'figging', 'fingerbang', 'fingering', 'fisting', 'foot fetish', 'footjob',
  'frotting', 'fuck', 'fuck buttons', 'fuckin', 'fucking', 'fucktards', 'fudge packer', 'fudgepacker', 'futanari',
  'gangbang', 'gang bang', 'gay sex', 'genitals', 'giant cock', 'girl on', 'girl on top', 'girls gone wild', 'goatcx',
  'goatse', 'god damn', 'gokkun', 'golden shower', 'goodpoop', 'goo girl', 'goregasm', 'grope', 'group sex', 'g-spot',
  'guro', 'hand job', 'handjob', 'hard core', 'hentai', 'homoerotic', 'honkey', 'hooker', 'horny',
  'hot carl', 'hot chick', 'how to kill', 'how to murder', 'huge fat', 'humping', 'incest', 'intercourse', 'jack off',
  'jail bait', 'jailbait', 'jelly donut', 'jerk off', 'jigaboo', 'jiggaboo', 'jiggerboo', 'jizz', 'juggs', 'kike',
  'kinbaku', 'kinkster', 'kinky', 'knobbing', 'leather restraint', 'leather straight jacket', 'lemon party',
  'livesex', 'lolita', 'lovemaking', 'make me come', 'male squirting', 'masturbate', 'masturbating', 'masturbation',
  'menage a trois', 'milf', 'missionary position', 'mong', 'motherfucker', 'mound of venus', 'mr hands', 'muff diver',
  'muffdiving', 'nambla', 'nawashi', 'negro', 'neonazi', 'nigga', 'nigger', 'nig nog', 'nimphomania', 'nipple',
  'nipples', 'nsfw images', 'nudity', 'nutten', 'nympho', 'nymphomania', 'octopussy', 'omorashi', 'one cup two girls',
  'one guy one jar', 'orgasm', 'orgy', 'paedophile', 'paki', 'panties', 'panty', 'pedobear', 'pedophile', 'pegging',
  'penis', 'phone sex', 'piece of shit', 'pikey', 'pissing', 'piss pig', 'pisspig', 'playboy', 'pleasure chest',
  'pole smoker', 'ponyplay', 'poof', 'poon', 'poontang', 'punany', 'poop chute', 'poopchute', 'porn', 'porno',
  'pornography', 'prince albert piercing', 'pthc', 'pubes', 'pussy', 'queaf', 'queef', 'quim', 'raghead',
  'raging boner', 'rape', 'raping', 'rapist', 'rectum', 'reverse cowgirl', 'rimjob', 'rimming', 'rosy palm',
  'rosy palm and her 5 sisters', 'rusty trombone', 'sadism', 'santorum', 'scat', 'schlong', 'scissoring', 'semen',
  'sexcam', 'sexo', 'sexual', 'sexually', 'sexuality', 'shaved beaver', 'shaved pussy', 'shemale', 'shibari', 'shit',
  'shitblimp', 'shitty', 'shota', 'shrimping', 'skeet', 'slanteye', 'slut', 's&m', 'smut', 'snowballing',
  'sodomize', 'sodomy', 'spastic', 'spic', 'splooge', 'splooge moose', 'spooge', 'spread legs', 'spunk', 'strap on',
  'strapon', 'strappado', 'strip club', 'style doggy', 'suicide girls', 'sultry women', 'swastika', 'swinger',
  'tainted love', 'taste my', 'tea bagging', 'threesome', 'throating', 'thumbzilla', 'tight white', 'tit',
  'tits', 'titties', 'titty', 'tongue in a', 'topless', 'tosser', 'towelhead', 'tranny', 'tribadism', 'tub girl',
  'tubgirl', 'tushy', 'twat', 'twink', 'twinkie', 'two girls one cup', 'undressing', 'upskirt', 'urethra play',
  'urophilia', 'vagina', 'venus mound', 'viagra', 'vibrator', 'violet wand', 'vorarephilia', 'voyeur', 'voyeurweb',
  'voyuer', 'vulva', 'wank', 'wetback', 'wet dream', 'white power', 'whore', 'worldsex', 'wrapping men',
  'wrinkled starfish', 'xx', 'xxx', 'yaoi', 'yellow showers', 'yiffy', 'zoophilia',
];

/**
 * The slur list: the default's list (`./profanityFilter` `PROFANITY_FILTER_DEFAULT_ADAPTATION`, Slurs only). The owner,
 * Scotho, 2026-12-02T15:26:04Z: "Large priority for tonight. The ingame slur filter default on."; then, R416: "Slurs only
 * and make this a priority." The entries are the controller's, relayed with R416; each is an entry of `PROFANITY_WORDS`
 * (a test holds it), so the matcher's suffixes and `ALLOWED_FORMS` apply unchanged. Not "negro" (the Spanish word).
 * Which list the default masks is this one constant.
 */
export const PROFANITY_SLURS_OWNER: readonly string[] = [
  'beaner', 'beaners', 'coon', 'coons', 'darkie', 'fag', 'faggot', 'honkey', 'jigaboo', 'jiggaboo', 'jiggerboo', 'kike',
  'nigga', 'nigger', 'nig nog', 'paki', 'pikey', 'raghead', 'slanteye', 'spic', 'towelhead', 'tranny', 'shemale',
  'wetback', 'bulldyke', 'carpet muncher', 'carpetmuncher', 'fudge packer', 'fudgepacker', 'white power', 'neonazi',
  'swastika', 'mong', 'spastic',
];
