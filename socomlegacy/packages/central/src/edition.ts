import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SeasonalMap } from '../../match/src/edition';
import type { RoundOverReport } from '../../match/src/room';
import type { SeatExtension } from '../../match/src/seatExtension';
import type { RoomMatchResult, RoomRoundResult, SeatSignals } from '../../match/src/stats/roomResults';
import type { CreateResult, LoginRequest, LoginResult } from './accounts';
import type { Services, SplitServices } from './bridge';
import type { Directory } from './directory';
import type { RememberToken, ServiceStore, StoreOptions } from './serviceStore';
import type { ResultGame, ResultsStore } from './stats/results';

/**
 * PSYNC-2 (product track, a service adaptation with no original): what an edition of central answers for the shared code.
 * There are two: the hosted service (`main.ts`) and the one people run themselves (`publicEdition.ts`, started by `publicMain.ts`).
 * The shared code asks; what stands behind an answer is the edition's own.
 *
 * **Every member is required, and the shared code reads each one plainly** -- no `?`, no `?.`, no `??` on a part of an
 * edition. A part left out would otherwise mean "let everybody in", so leaving one out has to be a type error here and a
 * refused start at the hosted entry. Defaults are written in one place, `publicEdition.ts`. A spread of a part's defaults
 * compiles, so the hosted entry compares every member with them as it starts; of a part made by a function (`store`, `registration`,
 * `rounds`, `entry`, `marks`, `links`) it compares the function alone.
 *
 * Every answer is given at once: none is a promise but `seasonalMap`'s. An edition opens its own store (`Edition.store`);
 * its commands are its entry's.
 */

/** An account or an address not let in: the end (null: none), and a reason only where the player is to read it. */
export interface Refused { until: number | null; reason?: string }

/** A message to one player, as a sign-in's answer and the lobby's poll carry it, once. */
export interface PlayerNotice { id: number; kind: string; at: number; until: number | null; reason?: string }

/** What the lobby does for `EntryRules.askAgain` where a later answer is a refusal. */
export interface SeatHands {
  gameOf: (accountId: number) => number | null;
  signedInAt: (accountId: number) => number | null;
  /** The account's session ended. */
  end: (accountId: number) => unknown;
  leaveGame: (accountId: number) => void;
}

/**
 * Who comes in, plays and talks. `account`, `accountSeated`, `address`, `offLadder` and `noticesShown` may throw where the
 * store cannot be read, and what the caller does then is said at each: "shut" (the request fails, nobody comes in) or
 * "open" (let through, one line logged). Every other member never throws. Unread, `playRefused` and `talkRefused` keep
 * their last known answer (before any: not refused), the notices are none, and `seatRefused` lets in and asks again.
 */
export interface EntryRules {
  /** Asked once, before any host is heard. */
  start: () => void;
  /**
   * Whether the account is refused at `now`. Unread: shut -- a sign-in of any kind, once its secret is right; a session
   * kept over a restart (central does not start); a remembered name; a handover to online. Asked again of a session already
   * live, it goes on until the answer is read.
   */
  account: (accountId: number, now: number) => Refused | null;
  /**
   * The same of a player already signed in, at a game's own gates; the clock read only where the answer hangs on it.
   * Unread: open -- a join, a seat pass, a token -- and a host's hello, where it is asked again each second until
   * read. The operator's own reset and unlink ask it too, and fail.
   */
  accountSeated: (accountId: number, clock: () => number) => boolean;
  /**
   * Whether a request from `address` is refused at `now`; a player reads its end, never its reason. Unread: shut at a
   * sign-in, a registration, a password claimed and a handover to online; open at a game's gates (a join, a token, a report).
   */
  address: (address: string, now: number) => Refused | null;
  /**
   * A sign-in whose account and address are let in, from `address`: told before the refusal of an account in use, and not
   * told of a refusal because another profile of the same person is in use. A failure to note it is the
   * edition's own to count and log, and never touches the sign-in.
   */
  signedIn: (accountId: number, address: string, now: number) => void;
  /** Whether the account may not make or join a game now; asked before its address at a join. */
  playRefused: (accountId: number) => boolean;
  /** Whether nobody hears the account now, in chat or voice. */
  talkRefused: (accountId: number) => boolean;
  /** Whether the account is kept out of the seat a host's hello reports for it, in `game` placed at `placedAt`; an answer may be left for later (`askAgain`). */
  seatRefused: (accountId: number, game: number, placedAt: number, signedInAt: number | null) => boolean;
  /** Each second: the answers `seatRefused` left for later. */
  askAgain: (hands: SeatHands) => void;
  /** Each second: each account whose `talkRefused` changed since the last. */
  sweep: (changed: (accountId: number, refused: boolean) => void) => void;
  /** The account's notices not told yet, told now; `waiting`: the ids its sign-in showed and the page has not confirmed, left out. */
  notices: (accountId: number, waiting: readonly number[]) => readonly PlayerNotice[];
  /** Its notices at a sign-in; `defer`: shown, and told only by `noticesShown`. */
  signInNotices: (accountId: number, now: number, defer: boolean) => readonly PlayerNotice[];
  /** The page has shown these of its sign-in's notices: they are told. Unread: shut, and the page may say it again. */
  noticesShown: (accountId: number, ids: readonly number[], now: number) => void;
  /** A player set the password of the account `name`, whose old one was cleared: told after it is written. A failure is logged by the caller, and the password stands. */
  passwordSet: (name: string, at: number) => void;
  /** The accounts off the ladder and out of its total at `now`. Unread: the ladder keeps the last set it had. */
  offLadder: (now: number) => ReadonlySet<number>;
}

/** One a start of the services, made over their store before anything asks it. */
export type Entry = (at: { store: ServiceStore; now: () => number; log: (entry: Record<string, unknown>) => void }) => EntryRules;

/**
 * The accounts that belong to an identity elsewhere: another service vouches for the player, beside or instead of a password.
 * Every question may throw where the store cannot be read, and a missing answer is never a no: the request that asked fails,
 * and at the start central does not start. `sweep` logs its own faults and never throws.
 */
export interface Links {
  /** Once, before a saved session comes back: what is due of the linked accounts is done. */
  start: (now: number) => void;
  /** Each second: what is due since, before the accounts' own sweep. */
  sweep: (now: number) => void;
  /** Whether the account's link has come to its end and could not be ended yet: its saved session does not come back. */
  leaving: (accountId: number, now: number) => boolean;
  /** Before a handover to online of a ticket signed in by password: what is due of this account's link is done, or it throws and the ticket is refused. */
  settle: (accountId: number, now: number) => void;
  /** Whether the account belongs to an identity elsewhere: its password is not the staff's to reset. */
  linked: (accountId: number) => boolean;
  /** Whether another account of the same identity is in use. */
  elsewhere: (accountId: number) => boolean;
  /** The account is refused from `now`: an end its link was to come to is called off. */
  stays: (accountId: number, now: number) => void;
}

/** An account made for an identity, on the road every new account takes. */
export interface MadeBy {
  /** The fault for a password of no fitting length. */
  unfit: () => Error;
  /** Writes it, after every check of the road. */
  write: (name: string, hash: string) => Promise<unknown>;
}

/** A sign-in an identity has a part in, on the road every sign-in takes. */
export type VouchedBy =
  /** The identity's word instead of a password: asked beside the session, whether it is still this account's. */
  | { instead: (accountId: number) => boolean; issuer: symbol | undefined; ends: null;
    /** When the player last proved themself to that service, ms, asked right before the ticket; it throws where its word has ended meanwhile. null: now. */
    proved: (() => number) | null }
  /** The password asked as ever, and at its end this done in place of a session. */
  | { instead: null; ends: (accountId: number, hash: string, now: number) => void };

/** The handover to online of a ticket an identity signed in: what is due first, and whether the account is still its own. */
export interface HandedBy {
  issuer: symbol;
  settle: (accountId: number, now: number) => void;
  holds: (accountId: number) => boolean;
}

/** What an account had before staff took its link away: its remember chains, the hash now in place, and its own old one, if it had a password. */
export interface Unlinked { tokens: readonly RememberToken[]; mark: string; old: string | null; at: number; mono: number }

/** What the accounts do for their links. */
export interface AccountHands {
  mono: () => number;
  hash: (password: string) => Promise<string>;
  signedInAt: (accountId: number) => number | null;
  /** Signed in here, or in a game on a host. */
  inUse: (accountId: number) => boolean;
  banned: (accountId: number) => boolean;
  refused: (accountId: number, now: number) => Refused | null;
  endSession: (accountId: number) => number;
  /** Whether the account's live session was begun by the browser whose `cookies` these are; false without one. */
  renewedBy: (accountId: number, cookies: Readonly<Record<string, string>>) => boolean;
  /** Its live session keeps its hours and is renewed no more. */
  renewNoMore: (accountId: number, now: number) => void;
  /** The sessions ended so far, written now. */
  flushSessions: () => void;
  loggedOff: (accountId: number) => void;
  /** Carried out now; false: tried again, and `line` logged. */
  enforceBan: (accountId: number, now: number, line: string) => boolean;
  unlinked: (accountId: number, was: Unlinked) => void;
  create: (name: string, password: string, address: string, by: MadeBy) => Promise<CreateResult>;
  signIn: (req: LoginRequest, by: VouchedBy) => Promise<LoginResult>;
  handOff: (ticket: string, name: string, address: string, by: HandedBy | null) => boolean;
}

/** One a start of the accounts, made before their first session. */
export type LinksOf = (at: { store: ServiceStore; now: () => number; log: (entry: Record<string, unknown>) => void; accounts: AccountHands }) => Links;

/** A line for the results ledger beside a result's own, as JSON writes it. */
export type LedgerLine = object;

/** What is kept of a round beside its result. Nothing here changes a rating, a record or a seat. */
export interface RoundRecorder {
  /** What a room's report says of its seats beyond the result, by account, for the result's journal line; undefined: nothing. */
  ofReport: (report: Pick<RoundOverReport, 'signals'>, accountOf: (seat: number) => number | null) => Record<string, SeatSignals> | undefined;
  /** The ledger lines written with a round's own IN ITS TRANSACTION; it may be called again for the same round. */
  lines: (seq: number, round: RoomRoundResult, game: ResultGame, at: number) => readonly LedgerLine[];
  /**
   * Told once after the commit, never before, of a round or a match that was applied -- `lines` as written, `entries` the
   * accounts' own -- and of a round left out by a later ruling on its match, where it had lines (`entries` then empty). Of no
   * other result left out, refused or put aside. A stop between the commit and this means never. It never throws.
   */
  written: (seq: number, result: RoomRoundResult | RoomMatchResult, lines: readonly LedgerLine[], entries: readonly LedgerLine[], at: number, hostId: string | undefined) => void;
  /** At the open: each line of the ledger, then the lines the accounts still owe it, then `seeded`, where an edition reads what it keeps beside. */
  seed: (line: LedgerLine, now: number) => void;
  seeded: (now: number) => void;
}

/** One recorder a results worker, made as it opens over its data directory and store. */
export type Rounds = (at: { dir: string; store: Pick<ResultsStore, 'resultsRows' | 'changeResults'>; log: (entry: Record<string, unknown>) => void }) => RoundRecorder;

/**
 * The extra members an edition adds to a seat between servers (`SeatExtension`), or null: none, and no message is sent for
 * its sake. The shared code spreads them before the seat's own members, so none of those is ever replaced (their order in
 * the message means nothing). A throw is taken as none: a seat is never lost for one.
 */
export interface HostMarks {
  /** For an admission sent to the host `hostId`; with null the message is byte for byte as it is without. */
  admitted: (accountId: number, hostId: string) => SeatExtension | null;
  /** For a seat in a game this process plays itself. */
  seated: (accountId: number) => SeatExtension | null;
}
/** An edition's marks as central's start reads them: once, from its environment. */
export interface Marks {
  /** The edition's own lines of a start that places games on hosts. */
  readonly said: readonly Readonly<Record<string, unknown>>[];
  /** Made once with the services; `hosts` null where no game is placed on one. */
  of: (at: { store: ServiceStore; hosts: Pick<Directory, 'tierOf' | 'get' | 'list'> | null }) => HostMarks;
}

/**
 * Who may make an account by name and password: ONE rule, made once at the start, that the create, the page's question
 * (`GET /account/options`) and the start's own line all read, so that they cannot disagree.
 */
export interface RegistrationRule {
  /**
   * Whether this very request may make an account. What it cannot tell, it refuses. `ask`: the create itself, or the page's
   * question, a hint -- a page's own GET carries no Origin, so there a missing one is not held against it; a create's is.
   */
  allows: (req: Pick<IncomingMessage, 'headers' | 'socket'>, ask: 'create' | 'options') => boolean;
  /** Whether a sign-in provider signs in and registers here beside names and passwords. */
  readonly provider: boolean;
  /**
   * Whether somebody without an account may play here at all: a maps' hello with a typed name, a standing room's pass, a
   * Forge lobby made or joined. False refuses every one of them, whatever its page sends. An account plays its games and the
   * Forge as before; the maps' and the standing rooms are off for it too, since the page asks for them without its account.
   */
  readonly guests: boolean;
  /** The refusal's members beside its status. */
  readonly refusal: Readonly<Record<string, unknown>>;
  /** The refusal in central's own line. */
  readonly why: string;
  /** The rule in the start's lines. */
  readonly said: readonly { level: 'info' | 'warn'; msg: string }[];
}
/** Asked once, before anything central starts could be handed its environment. */
export type Registration = (env: NodeJS.ProcessEnv, allowedOrigins: readonly string[]) => RegistrationRule;

export type HttpHandler = (req: IncomingMessage, res: ServerResponse) => boolean;

/** What central's start (`central.ts`) hands each mount. */
export interface MountsAt {
  env: NodeJS.ProcessEnv;
  log: (entry: Record<string, unknown>) => void;
  allowedOrigins: readonly string[];
  trustProxy: boolean;
  startedAt: number;
  draining: () => boolean;
}

/** What an edition adds to central's start, in the order it is asked. The handlers are asked in the order they are given. */
export interface Mounts {
  /** The edition's own settings read, before the disc, the store or a port; a string: what is wrong, and central does not start. */
  settings: (env: NodeJS.ProcessEnv) => string | null;
  /** The handlers before every other, with or without a data directory. */
  first: (at: MountsAt) => readonly HttpHandler[];
  storeOpened: (at: MountsAt, store: ServiceStore) => void;
  /** A game joined or made, from `address`. */
  entered: (accountId: number, address: string) => void;
  /** The seasonal map for the rooms central makes itself: `ready` rejects, and no game of it is made here. */
  seasonalMap: SeasonalMap;
  /** Other ways to sign in, before the services' own routes. */
  identity: (at: MountsAt, services: Services) => readonly HttpHandler[];
  reports: (at: MountsAt, store: ServiceStore) => readonly HttpHandler[];
  /** With the split, after the FF lobbies: other lobbies central keeps open. */
  lobbies: (at: MountsAt, o: { dataDir: string; lobby: Services['lobby']; split: SplitServices; ffNames: () => string[] }) => void;
  /** The last of the services' handlers. */
  last: (at: MountsAt, store: ServiceStore, services: Services, forge: { timeoutUnseat(accountId: number): void }) => readonly HttpHandler[];
  /** After the forge's lobbies, on every central, with or without the services. */
  always: (at: MountsAt) => readonly HttpHandler[];
  /** Lines for `/metrics`, after the hosts'. */
  metrics: () => readonly string[];
  /** The longest body each of its paths takes. */
  bodyBounds: (withServices: boolean) => Readonly<Record<string, number>>;
  everySecond: () => void;
  /** After the listening line. */
  started: (at: MountsAt) => void;
  /** At the stop, before anything else is closed. */
  close: () => void;
}

export interface Edition {
  readonly name: 'hosted' | 'public';
  /** Opens the store in a data directory; a central opens no other. */
  readonly store: (dir: string, options?: StoreOptions) => ServiceStore;
  readonly entry: Entry;
  readonly links: LinksOf;
  readonly rounds: Rounds;
  readonly marks: (env: NodeJS.ProcessEnv) => Marks;
  readonly registration: Registration;
  readonly mounts: Mounts;
}
