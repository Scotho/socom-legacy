import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { LOOPBACK_BINDS } from '../../match/src/binds';
import { PUBLIC_EDITION as PUBLIC_MATCH } from '../../match/src/publicEdition';
import { bindScope } from '../../match/src/trustedFronts';
import type { Edition, Entry, EntryRules, HostMarks, Links, LinksOf, Marks, Mounts, Registration, RegistrationRule, RoundRecorder, Rounds } from './edition';
import { ServiceStore } from './serviceStore';

/**
 * PSYNC-2 (product track, a service adaptation with no original): the edition of central people run themselves, and the
 * only place a default is written. Everyone may come in, play and talk; no notice, no line beside a result, nothing added to a
 * seat. What stays on for every edition is not here: passwords, the request and sign-in limits, sessions, a game's own
 * bans by vote, the checks of a host's results.
 *
 * So whoever runs one has no way to keep a person out or quiet beyond a game's own vote.
 */

/** The empty set, that nothing can be put into. */
const NOBODY: ReadonlySet<number> = Object.freeze(Object.assign(new Set<number>(), { add: () => { throw new TypeError('nobody is in this set'); } }));
const NONE: readonly never[] = Object.freeze([]);

const everyone: EntryRules = Object.freeze({
  start: () => undefined,
  account: () => null,
  accountSeated: () => false,
  address: () => null,
  signedIn: () => undefined,
  playRefused: () => false,
  talkRefused: () => false,
  seatRefused: () => false,
  askAgain: () => undefined,
  sweep: () => undefined,
  notices: () => NONE,
  signInNotices: () => NONE,
  noticesShown: () => undefined,
  passwordSet: () => undefined,
  offLadder: () => NOBODY,
});
export const PUBLIC_ENTRY: Entry = () => everyone;

const unlinked: Links = Object.freeze({
  start: () => undefined,
  sweep: () => undefined,
  leaving: () => false,
  settle: () => undefined,
  linked: () => false,
  elsewhere: () => false,
  stays: () => undefined,
});
export const PUBLIC_LINKS: LinksOf = () => unlinked;

const recorder: RoundRecorder = Object.freeze({
  ofReport: () => undefined,
  lines: () => NONE,
  written: () => undefined,
  seed: () => undefined,
  seeded: () => undefined,
});
export const PUBLIC_ROUNDS: Rounds = () => recorder;

const NO_MARKS: HostMarks = Object.freeze({ admitted: () => null, seated: () => null });
const UNMARKED: Marks = Object.freeze({ said: Object.freeze([]), of: () => NO_MARKS });
export const PUBLIC_MARKS: Edition['marks'] = () => UNMARKED;

/** The setting that holds the page's server's word for this start, and the header it sets with it on all it passes on. */
export const PAGE_SERVER_WORD = 'S2U_PAGE_SERVER_WORD';
export const PAGE_SERVER_WORD_HEADER = 'x-s2u-page-server';
/** The start command's word is 64 characters; a shorter one than this is no secret, and counts as none. */
const WORD_LENGTH_MIN = 32;

/** Who may make an account: `open`, `this-computer` or `closed`, spelt exactly so. Nothing, and any other word, is closed. */
export const SIGN_UP = 'S2U_SIGN_UP';

const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
/** Headers proxies and tunnels put on what they pass on: a second look behind the word and the one address, never the guard. */
const PASSED_ON = /^(?:forwarded|via|x-forwarded(?:-.+)?|x-real-ip|x-client-ip|x-cluster-client-ip|x-original-.+|true-client-ip|fastly-client-ip|cf-.+|cdn-loop|ngrok-.+|tailscale-.+)$/;
/**
 * The ones the page's server itself passes on (`xfwd`): it adds the address, the port and the protocol it saw after what the
 * visitor sent, so two of one are a second front or a forgery. A host the visitor sent it keeps.
 */
const PAGE_SERVER: Readonly<Record<string, (value: string) => boolean>> = {
  'x-forwarded-for': (v) => bindScope(v) === 'loopback',
  'x-forwarded-port': (v) => /^\d+$/.test(v),
  'x-forwarded-proto': (v) => /^\w+$/.test(v),
  'x-forwarded-host': (v) => LOCAL_HOST.test(v),
};
const digest = (v: string): Buffer => createHash('sha256').update(v).digest();

/** A page address others may sign up from: HTTPS, or this computer's own; whole, and as a browser writes it. */
const signUpOrigin = (origin: string): boolean => {
  if (LOCAL_ORIGIN.test(origin)) return true;
  try { return new URL(origin).origin === origin && origin.startsWith('https://'); } catch { return false; }
};

/**
 * `S2U_SIGN_UP` decides, read once. Whatever a setting still needs and the start does not have closes sign-up and is said in
 * the start's line; it never stops the server. Nothing set is closed (OT.R276: a condition that is missing opens nothing),
 * and the start says which line opens it, and in a second line whether anybody plays without an account.
 *
 * `open`: anyone who reaches the page may make an account, from any address. All of these hold, or it is refused:
 * - central was started for a page's server: `TRUST_PROXY=1` and its word, no proxy's network named (the page's server is
 *   the one front, on this computer), and every address in ALLOWED_ORIGINS is one of HTTPS or this computer's;
 * - the request carries that word and exactly one visitor's address, which the create's limits count by;
 * - the page asking (its Origin) is one of ALLOWED_ORIGINS and the Host asked for is that of one of them.
 *
 * `this-computer`:
 * Accounts are made at this computer alone, through the page's server the start command runs beside central. A proxy or a
 * tunnel on this computer connects from the loopback as that server does, so neither the connection nor an address
 * anyone could have written decides by itself. All of these hold, or it is refused:
 * - central was started for a page's server: `TRUST_PROXY=1` and its word (`PAGE_SERVER_WORD`), no proxy's network and
 *   no domain named, no production start;
 * - the request carries that word, which the page's server sets over whatever a visitor sent: so it came
 *   through that server, which is started to add the address it saw (`xfwd`), and not through a front of another kind;
 * - the address it saw is this computer's, one and no more;
 * - the Host asked for and the page asking (its Origin) are this computer's.
 *
 * What no request can show: something on this computer in front of the page's server that passes visitors on and adds
 * nothing (a TCP tunnel, a port forwarded over SSH, a proxy set to say nothing). Whoever opens one to others opens this
 * to them.
 *
 * The word is taken out of `env` as it is read: pass `process.env` itself, once, before any worker or child is started,
 * and none is handed it.
 */
export const PUBLIC_REGISTRATION: Registration = (env, allowedOrigins) => {
  const word = env[PAGE_SERVER_WORD] ?? '';
  delete env[PAGE_SERVER_WORD];
  const setting = env[SIGN_UP] ?? '';
  const local = setting === 'this-computer' && env['TRUST_PROXY'] === '1' && word.length >= WORD_LENGTH_MIN && !env['TRUSTED_PROXIES'] && !env['MP_DOMAIN'] && env['NODE_ENV'] !== 'production';
  // Read before the list: a spread that opens with the environment object is, in the bundle, a settings file's name (LATER 1615)
  const fronted = env['TRUST_PROXY'] === '1', networks = env['TRUSTED_PROXIES'];
  const lacking = [
    ...(fronted ? [] : ['TRUST_PROXY=1']),
    ...(word.length >= WORD_LENGTH_MIN ? [] : [`${PAGE_SERVER_WORD}, ${WORD_LENGTH_MIN} letters or more`]),
    ...(networks ? ['no TRUSTED_PROXIES'] : []),
    ...(allowedOrigins.length > 0 ? [] : ['the page\'s address in ALLOWED_ORIGINS']),
    ...(allowedOrigins.every(signUpOrigin) ? [] : ['only https:// addresses, or this computer\'s own, in ALLOWED_ORIGINS']),
  ];
  const toAll = setting === 'open' && lacking.length === 0;
  const pages = new Set(toAll ? allowedOrigins : []), hosts = new Set([...pages].map((o) => new URL(o).host));
  const guests = toAll || local;
  const expected = digest(word);
  const passedOn = (name: string, value: string | string[] | undefined): boolean =>
    PASSED_ON.test(name) && !(Object.hasOwn(PAGE_SERVER, name) && typeof value === 'string' && PAGE_SERVER[name]!(value));
  const alone = ', and nobody plays without an account', opens = ` To let people sign up, write ${SIGN_UP}=open in the settings and start again.`;
  const line = (): { level: 'info' | 'warn'; msg: string } => {
    if (setting === '') return { level: 'warn', msg: `Nobody can sign up yet${alone}.${opens}` };
    if (setting === 'closed') return { level: 'info', msg: `registration: closed${alone}` };
    if (setting === 'this-computer') {
      return { level: 'info', msg: local ? 'registration: from this computer only' : 'registration: closed (it is open, to this computer only, where the start command runs the page\'s server beside central)' + alone };
    }
    if (setting !== 'open') return { level: 'warn', msg: `registration: closed (${SIGN_UP} is neither open nor closed)${alone}.${opens}` };
    return toAll ? { level: 'info', msg: 'registration: open to everyone who can reach the page' }
      : { level: 'warn', msg: `registration: closed (${SIGN_UP}=open needs ${lacking.join('; ')})${alone}` };
  };
  const rule: RegistrationRule = {
    allows: (req, ask) => {
      const h = req.headers, said = h[PAGE_SERVER_WORD_HEADER], origin = h.origin, from = h['x-forwarded-for'];
      if (bindScope(req.socket.remoteAddress) !== 'loopback' || typeof said !== 'string' || !timingSafeEqual(digest(said), expected)) return false;
      if (toAll) {
        return typeof from === 'string' && isIP(from) !== 0 && hosts.has((h.host ?? '').toLowerCase())
          && (origin === undefined ? ask === 'options' : pages.has(origin));
      }
      return local && h['x-forwarded-for'] !== undefined && !Object.entries(h).some(([name, value]) => passedOn(name.toLowerCase(), value))
        && LOCAL_HOST.test(h.host ?? '')
        && (origin === undefined ? ask === 'options' : LOCAL_ORIGIN.test(origin));
    },
    provider: false,
    guests,
    refusal: Object.freeze({ registrationClosed: true }),
    why: 'registration closed',
    said: Object.freeze([line(), { level: 'info' as const, msg: guests ? 'Everyone who can reach the page can play in the test room\'s online rooms and in the Forge without an account.'
      : 'The test room\'s online rooms are off on this server; games and the Forge need an account.' }]),
  };
  return Object.freeze(rule);
};

const mounts: Mounts = {
  // `PUBLIC_REGISTRATION` believes a loopback peer's word on where a visitor came from, so nobody else may reach the port
  settings: (env) => (env['TRUST_PROXY'] === '1' && !LOOPBACK_BINDS.includes(env['HOST'] ?? '')
    ? 'TRUST_PROXY=1 needs HOST=127.0.0.1 (or ::1) on this server, whatever else is set: the page\'s server on this computer passes visitors on, and nobody reaches this port past it'
    : null),
  first: () => NONE,
  storeOpened: () => undefined,
  entered: () => undefined,
  seasonalMap: PUBLIC_MATCH.seasonalMap,
  identity: () => NONE,
  reports: () => NONE,
  lobbies: () => undefined,
  last: () => NONE,
  always: () => NONE,
  metrics: () => NONE,
  bodyBounds: () => ({}),
  everySecond: () => undefined,
  started: () => undefined,
  close: () => undefined,
};
export const PUBLIC_MOUNTS: Mounts = Object.freeze(mounts);

export const PUBLIC_STORE: Edition['store'] = (dir, options) => ServiceStore.open(dir, options);

export const PUBLIC_EDITION: Edition = Object.freeze({ name: 'public', store: PUBLIC_STORE, entry: PUBLIC_ENTRY, links: PUBLIC_LINKS, rounds: PUBLIC_ROUNDS, marks: PUBLIC_MARKS, registration: PUBLIC_REGISTRATION, mounts: PUBLIC_MOUNTS });
