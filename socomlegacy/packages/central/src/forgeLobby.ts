import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { ServerEvent } from '../../viewer/src/sim';
import { archiveStem, onlineCreatorLayoutRefusal, parseAssetId, parseLayout, settingsOf, type Layout, type LayoutSettings } from '../../viewer/src/forge/layout';
import type { Room, RoomOptions } from '../../match/src/room';
import type { GameSeat } from '../../match/src/server';
import { ForgeBaseUnread, ForgeDoorsPastWire, ForgePlacedTooLarge, forgeSideStarts, ForgeLayoutTooLarge, placedKindsPast } from '../../match/src/forgeSimMap';
import { FORGE_LOBBY_BARRED, FORGE_LOBBY_EMPTY_GRACE_MS, FORGE_LOBBY_IDLE_MS, FORGE_LOBBY_LOCKED, FORGE_NOT_THE_HOST, ForgeGame, forgeSuccessor, type ForgeGameHooks } from '../../match/src/forgeGame';
import type { ForgeHostLeftWire, ForgeLockWire } from '../../match/src/pipe';
import { RECORD_LIMITS } from '../../viewer/src/forge/record';
import { pieceMatrixError, PIECE_SCALE_MAX_ADAPTATION } from '../../creator-contracts/src/pieceMatrix';
import { layoutPackNeeds, type DeclaredPack } from '../../creator-contracts/src/declared';   // CMV-5: a lobby's needs, by relative path as the line above
import { RECORD_CODES } from '../../creator-contracts/src/layout';
import type { PackRef } from '../../creator-contracts/src/packs';
import { isDiscArchiveStem } from '@s2u/archive/discArchives';
import { VALVE_OF_ITEM } from '@s2u/scene';
import type { HostTierRead } from './directory';
import type { ForgeTokenSeat } from './tickets';
import type { GuestAnswer } from './accounts';
import { isGuestId } from './guestId';
import type { StoredForgeLobby } from './serviceStore';

/**
 * FG-25 (FG.R19-R21; the owner, 2026-10-14, in the forge seat: "A new create lobby button should be added that creates a
 * match with the current map. This will require lobbies to hold a copy of their map file on the server while the lobby
 * is active so those joining can receive it and play"): THE FORGE'S LOBBIES, a browser/server adaptation with no
 * original. Nothing of the game's behaviour is changed by them: the room is the match server's own `Room`, the pre-match
 * the game lobby's `PreMatch` (`gameLobby.ts`, imported as is), driven as the bridge drives a game's (`bridge.ts`
 * `request`, `act`, `tell`: READY, SWITCH SIDES, the host's launch, the `gameLobby` event to every seat) -- copied here,
 * not shared, so neither file is edited.
 *
 * SA-7i P1 (the server split, SA.R14): the lobby's `Room` and `PreMatch` driver -- its seats, the pre-match, the chat,
 * the star and its hand-on, the kick's and the close's sockets, the room's options -- is `match/src/forgeGame.ts`
 * (`ForgeGame`), moved there unchanged so a host's forge process can drive a lobby too; this module keeps the
 * **registry** (below: the lobby's record, its listing, password, admitted accounts, bars, guests, the one-lobby-per-host
 * index, its life) and drives each lobby through its `ForgeGame`.
 *
 * - A lobby holds its layout's JSON (FG.R19: the page's `Layout`, validated by `parseLayout`, at most
 *   `FORGE_LAYOUT_MAX_BYTES`), in memory, and for an account's placed lobby that keeps a row, there until it ends (SA-21b, `rowOf`).
 * - Its room is made at the create, composed from the server's own disc (`forgeSimMap.ts`, through
 *   `MatchServer.makeForgeRoom`): a base the disc does not hold refuses the create rather than a joiner later.
 * - A seat is an account's (the hello's ticket through the bridge's `mapSeat`, HARD-SEAT: its persona name, one seat an
 *   account). FG-38 (OT.R55; FG-28's account-backed guest): with the accounts given (`guests`, main.ts's services),
 *   every seat is an account's -- a guest's too: a guest host's create and a guest joiner's ask (`guest`) are each
 *   answered FG-28's guest (`AccountService.guest`: a ticket, a negative id, `Guest-<n>` unique while it lives), and
 *   its hello carries that ticket as any login's; a hello with no ticket is refused. The lobby ends every guest it gave
 *   at its close (`endGuest`); a guest whose seat left ends on its own, FG-28's idle bound. Without the accounts (local
 *   development, no DATA_DIR: no account exists to back one) a hello with no ticket is FG.R21's lobby seat (`Guest-<n>`,
 *   unique in the lobby, living for its socket). Guests exist in the forge's lobbies only; nothing of a guest is written
 *   anywhere -- the room is uncounted (no `handOver`: no result, no ladder, no stats; no `recorder`: no replay file), and
 *   no store, persona or loadout record is touched by a lobby.
 * - The host is whoever bears the host ticket the create answered (an account's or a guest's): its hello takes the
 *   SEALs and the star. Closing the lobby (`DELETE`) is the host's -- its account or its ticket.
 * - FG-48c (FG.R24; a product-track adaptation, no original -- the forge's lobby is no game's, and the game's own host
 *   hand-on, `bridge.ts`'s, is untouched): the host handed on. The host's LEAVE (`leaveHost`) and its seat freed for
 *   good (its socket's end, `left`) hand the lobby to its successor (`successor`): the seat the pre-match's star goes
 *   to, the next player seat by join order (`HOST_SUCCESSOR_READING`'s order), with an account (an FG-28 guest's
 *   counts; a ticketless seat, FG.R21, has no bearer to prove itself by) whose account hosts no other lobby -- a seat
 *   passed over is passed over for both, so the lobby's host and the pre-match's never differ, launched or not. The
 *   host role moves whole (`handOn`): the host account, the old host ticket dead (it proves nothing after), the
 *   one-lobby-per-host index, what `isHost` proves; the successor proves itself by its bearer. LEAVE with none to take
 *   it closes the lobby; a seat freed with none closes nothing (the lobby waits for its host, the star no one's, its
 *   empty grace and idle bound as before), and the host's account seated again takes the star back.
 * - Its life: closed when its last seat has been gone `FORGE_LOBBY_EMPTY_GRACE_MS` (a lobby never joined counts from its
 *   create), when its host closes it, or when it has sat unlaunched with nothing done for `FORGE_LOBBY_IDLE_MS`.
 * - FG-45 (FG.R24, the owner's seventh round; a product-track adaptation, no original): its visibility, `listed` -- off
 *   unless the create asks for it, changed later by its host alone (`setListed`). `list` answers the listed lobbies only
 *   (the modern UI's Custom matches read it); an unlisted lobby is joined by its link alone (`get` answers any by its id).
 *   The summary says whether its match is under way (`inMatch`, the pre-match's `launched`).
 * - FG-48a (FG.R24; a product-track adaptation, no original -- the game's lobby has no password): an optional password,
 *   asked at the create or set, changed or cleared later by the host (`setPassword`): 1..`FORGE_PASSWORD_MAX` printable
 *   ASCII, kept only as a salted scrypt hash (`FORGE_PASSWORD_SCRYPT`), compared in constant time, never logged, listed or
 *   answered, and gone with the lobby. The summary says `locked`. An account is admitted for the lobby's life by `enter`
 *   (the page's `POST .../enter` with the seat's bearer) -- the host at the create, the seats in at a change of it -- and
 *   the forge's `join` refuses an account a locked lobby has not admitted (`FORGE_LOBBY_LOCKED`); a ticketless seat
 *   (FG.R21) has no account to admit, so it cannot join a locked lobby (its host, by the host ticket, still can). No
 *   change to the game's wire: the hello is as before, and the refusal is the forge's own hello refusal (4003).
 * - FG-48b (FG.R24; a product-track adaptation, no original -- the room's own kick is the game's vote, not this): the
 *   host's kick of a seat (`kick`, by its room id): its socket closed with the forge's own code (`FORGE_LOBBY_KICKED`,
 *   4030) and its account barred at the join (`FORGE_LOBBY_BARRED`) and at `enter` for the lobby's life; a kicked
 *   FG-28 guest's pass ended at the kick; the host's own seat is never
 *   kicked. No change to the game's wire: the close is a socket close, the refusal the forge's own.
 *
 * The room's seats are the layout's `players` (2..32, FG.R18; FG.R20, the owner's "agreed on forge only cap"): above the
 * original's 16 the room is given a team size of half of them (FG-29's `RoomOptions.teamSize`, passed by the forge's
 * rooms only), and its map carries the start points a side for them (FG-37, `forgeSimMap.ts` `spreadSlots`); at 16 or
 * fewer no team size is passed and the room keeps the game's own shape, 8 a side.
 */

/** FG.R19: the most a lobby's layout JSON may weigh, in bytes (the page's file; a server policy, no original). */
export const FORGE_LAYOUT_MAX_BYTES = 512 * 1024;
/** The longest lobby name, in characters (the game list's name field is 32 bytes wide; here a policy of the forge's). */
export const FORGE_LOBBY_NAME_MAX = 32;
/**
 * How long a lobby with no seat stays, and how long one may sit unlaunched with nothing done: the driver's (SA-7i P3: a
 * host's forge process closes its lobby on them too), re-exported here unchanged.
 */
export { FORGE_LOBBY_EMPTY_GRACE_MS, FORGE_LOBBY_IDLE_MS } from '../../match/src/forgeGame';
/** The most forge lobbies one server holds at once (each a room in memory). A policy. */
export const FORGE_LOBBIES_MAX = 32;
/**
 * LATER 382 (OT.R26; SA-47's per-tier read F2): the most lobbies hosted by guests (FG-38: no account) the hosts run at
 * once, all hosts together, placed or being placed. Past it a guest's create is one no host takes (made
 * here under `FORGE_LOBBIES_MAX`, or 'full' with no local host), an account's placed as before. A policy.
 */
export const FORGE_GUEST_LOBBIES_PLACED_MAX = 8;
/**
 * The lobby's close (4007) and FG-48b's kick (4030): the driver's (`match/src/forgeGame.ts`, SA-7i P1), re-exported here
 * unchanged for the routes and the tests that read them from this module.
 */
export { FORGE_LOBBY_CLOSED, FORGE_LOBBY_KICKED } from '../../match/src/forgeGame';
/** FG-48b: the refusal of a hello by an account its lobby's host kicked (barred for the lobby's life). */
export { FORGE_LOBBY_BARRED } from '../../match/src/forgeGame';   // SA-7i P5: the driver's (a host's forge process refuses with it too)

/** FG-48b: `kick`'s answer -- done, no such lobby, no such seat in it, or the host's own seat (no self-kick). */
export type ForgeKickAnswer = 'ok' | 'lobby' | 'seat' | 'self' | 'unsent';

/** FG-48c: `leaveHost`'s answer -- handed to its successor, closed with none to take it, or no such lobby. */
export type ForgeLeaveAnswer = 'handed' | 'closed' | 'lobby' | 'unsent' | 'not the host';

/** FG-48a: the longest lobby password, in characters (printable ASCII, at least one). A forge policy, no original. */
export const FORGE_PASSWORD_MAX = 32;
/**
 * FG-48a: the password's hash -- Node's scrypt with its own default cost (N 2^14, r 8, p 1: some 16 MiB and tens of ms a
 * hash), a 16-byte random salt a lobby and a 32-byte key. A short-lived secret kept for one lobby's life, so
 * the account store's argon2id worker (`passwordHash.ts`, sized for stored passwords) is not taken. A server policy.
 */
export const FORGE_PASSWORD_SCRYPT = { N: 16_384, r: 8, p: 1, keyLength: 32, saltBytes: 16 } as const;
/** FG-48a: the refusal of a hello by an account a locked lobby has not admitted (the page asks the password first). */
export { FORGE_LOBBY_LOCKED } from '../../match/src/forgeGame';   // the last review F1: a placed lobby's driver refuses with it too

/** FG-48a: whether `v` is a lobby password the server takes (1..`FORGE_PASSWORD_MAX` printable ASCII). */
export function isForgePassword(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 1 && v.length <= FORGE_PASSWORD_MAX && /^[\x20-\x7e]+$/.test(v);
}

/** FG-48a: a password's salted hash, as the lobby keeps it. */
interface PasswordHash { salt: Buffer; hash: Buffer }

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  const { N, r, p, keyLength } = FORGE_PASSWORD_SCRYPT;
  return new Promise((ok, fail) => { scrypt(password, salt, keyLength, { N, r, p }, (e, key) => { if (e) fail(e); else ok(key); }); });
}

async function hashPassword(password: string): Promise<PasswordHash> {
  if (!isForgePassword(password)) throw new RangeError('not a lobby password');
  const salt = randomBytes(FORGE_PASSWORD_SCRYPT.saltBytes);
  return { salt, hash: await deriveKey(password, salt) };
}

/** Whether `password` is the one hashed, the keys compared in constant time. */
async function passwordMatches(password: string, kept: PasswordHash): Promise<boolean> {
  if (typeof password !== 'string') return false;
  const key = await deriveKey(password, kept.salt);
  return key.length === kept.hash.length && timingSafeEqual(key, kept.hash);
}

/**
 * FG-48a: `enter`'s answer -- admitted (or nothing to prove), a wrong password, no such lobby, another lobby's guest;
 * FG-48b `barred`, an account the lobby's host kicked.
 */
export type ForgeEnterAnswer = 'ok' | 'wrong' | 'lobby' | 'elsewhere' | 'barred' | typeof FORGE_TIMEOUT_REFUSED;

/** Who makes a lobby: a signed-in account (the request's bearer) or a guest (by its address: one lobby an address). */
export type ForgeHost = { kind: 'account'; accountId: number; name: string } | { kind: 'guest'; address: string };

/** A hello naming a forge lobby, as the match server hands it over (`MatchServer.joinForge`). */
export interface ForgeWho {
  /**
   * The account's seat (`mapSeat`'s name and room token; FG-38: a guest's ticket is an account's here), or null: a hello
   * with no ticket -- refused with the accounts given, FG.R21's lobby seat without them. FG-43: with the bridge's
   * `MapSeat.accountId` and `guest` (MAPSEAT-ACCOUNT), by which the lobby binds a guest to itself (a guest's account this
   * lobby did not give is refused) -- no second lookup of the hello's ticket.
   */
  account: { name: string; session: string; accountId: number; guest?: true } | null;
  /** The hello's `forge.ticket`: the lobby's host ticket, answered to its create; a wrong one is refused. */
  hostTicket?: string;
  watch: boolean;
}

/** What the room maker (`MatchServer`) does for the lobbies. */
export interface ForgeRoomMaker {
  /** NET-DRAIN (`MatchServer.draining`): a create while the server drains is refused before anything is composed. */
  readonly draining?: boolean;
  /** FP-1a fold F4: `notes`, what the room's composition left out (`MatchServer.makeForgeRoom`); absent, none. */
  makeForgeRoom(layout: Layout, opts: Partial<RoomOptions>, key: string): Promise<{ room: Room; missing: number; notes?: string[] }>;
  addRoom(room: Room): void;
  dropRoom(room: Room): void;
}

/**
 * FG-38 (OT.R55; the online lane's FG-28, `accounts.ts`, read-only here): what the lobbies ask of the accounts -- a guest
 * for an address, its end, and whether a ticket still lives (a guest gone on its own is let go from a lobby's list).
 * FG-43: no ticket is looked up here -- a seat's account id and guest mark come with it (`ForgeWho.account`).
 */
export interface ForgeGuests {
  guest(address: string): GuestAnswer;
  endGuest(ticket: string): boolean;
  isLive(ticket: string): boolean;
}

/** FG-38: the refusal of a guest's hello in a lobby that did not give it (its pass was another lobby's). */
export const FORGE_GUEST_ELSEWHERE = 'a guest pass from another lobby';

/** FG-38: a guest as a lobby gives it -- FG-28's ticket (the hello's own `ticket`) and name. Never listed, never logged. */
export interface ForgeGuestPass { ticket: string; name: string }

/** FG-38: why no guest was given -- no such lobby, no address to key FG-28's limit on (R2), or FG-28's own refusal. */
export type ForgeGuestRefusal = 'lobby' | 'address' | 'limited' | 'full' | 'names' | 'closed';

/**
 * SA-7i P3 (the server split, SA.R14): the registry's port to the hosts, with the split (`bridge.ts`'s
 * `SplitServices.forge`): a game id from the games' own allocator, a lobby's placement (its layout's JSON kept for its
 * host's signed fetch while it is placed: `forgeLayout.ts`), the forge token a seat is answered, a placed lobby's end
 * (`gameEnded` to its host), and the layout its host may fetch.
 */
export interface ForgeHosts {
  gameId(): number;
  /** SA-7i P5: what the registry hears of its placed lobbies (`Placement.listenForge`): their ends, reports and hosts gone. */
  listen(listener: ForgeHostListener): void;
  /** SA-7i P5: a placed lobby's game as its host last reported it (its `forge` detail: the pre-match and the seats), or null. */
  report(game: number): ForgeHostReport | null;
  /**
   * SA-7i P5, the last review's F2: central's kick pushed to the lobby's host (`forgeKick`: the seat, numbered `req`, with
   * the accounts central counts as the host's own), judged by its driver and answered `kicked`; false when unsent.
   */
  kick(game: number, seat: number, req: number, account: number | null, own: number[]): boolean;
  /** SA-7i P5: the host's LEAVE pushed to the lobby's host (`forgeLeave`; its seats come back, `hostLeft`); false when unsent. */
  leave(game: number): boolean;
  /** SA-7i's row review N2: activity central saw (a password changed) pushed to the lobby's host (`forgeActive`); false when unsent. */
  active(game: number): boolean;
  /**
   * LATER 1684 F7: a seat's chat gate pushed to the lobby's host (MODERATION-CORE's `muteChanged`, to a host whose hello said
   * `modMutes`); false when unsent (the next sweep pushes it again). Absent: no placed lobby is told.
   */
  mute?(game: number, account: number, muted: boolean): boolean;
  /**
   * SA-7i's last re-check: the lobby's lock, state pushed whole (`forgeLock`) on every change and at every welcome --
   * answered `locked` under its rev; false when unsent (the welcome pushes it again).
   */
  lock(game: number, state: ForgeLockWire): boolean;
  /**
   * SA-7i's re-check: central's answer to the lobby's hand-on `seq` pushed to its host (`forgeHandOn`: the chosen seat and
   * its account, or both null: none); false when unsent.
   */
  handOn(game: number, seq: number, seat: number | null, account: number | null): boolean;
  /**
   * Places the lobby `game` (its layout's JSON `text`, its base's stem, the archives it reads) on a host: where, or none and
   * why. CMV-5: `packs`, a pack lobby's needs (given only when non-empty), named on its record and asked of declaring hosts alone.
   */
  place(game: number, text: string, base: string, archives: readonly string[], packs?: readonly PackRef[]): Promise<{ placed: { hostId: string; door: string } | null; reasons: string[] }>;
  /**
   * CMV-5: the create's probe -- whether any host could take a lobby reading `archives` and needing `packs` now (the
   * placement's own queue, `Placement.forgeQueue`). Synchronous; logs, counts and sends nothing. Absent: no pack lobby is
   * taken (today's refusal).
   */
  canPlace?(archives: readonly string[], packs: readonly PackRef[]): boolean;
  /** CHT-3: the host record's tier. Absent (a test's hosts): the listing carries no community flag. CMV-1: the derived tier. */
  tierOf?(hostId: string): HostTierRead;
  /**
   * CMV-6 (the main controller's call 2, 2026-11-13; product track): the host record's `operator` (`directory.ts`
   * `HostRecord`, 1-64 printable characters), listed as a MODDED host's lobbies' provider alone; null with no record.
   * Absent: no provider.
   */
  operatorOf?(hostId: string): string | null;
  /**
   * CMV-6/7: the packs a live modded host declared (`controlLink.ts` `declaredPacksOf`: the HOST'S claim, sides and kinds
   * unchecked), or null when the host is not live. A modded lobby's detail carries them cut to its needs, for the page's
   * check (CMV.R14); central decides nothing by them here. Absent: no `declared` on a detail.
   */
  declaredOf?(hostId: string): readonly DeclaredPack[] | null;
  token(seat: ForgeTokenSeat): string;
  end(game: number): void;
  layoutFor(hostId: string, game: number): string | null;
  /**
   * SA-21b P1: a placed lobby's durable row (`ServiceStore.noteForgeLobby` on its split row) written whole, or (null)
   * deleted -- its end, or a host no row may name (a guest's). Absent: nothing kept (a central with no store).
   */
  keep?(game: number, lobby: StoredForgeLobby | null): void;
  /** SA-21b P2: the rows a restarted central found kept (`ServiceStore.openForgeLobbies`), for the registry's open. */
  kept?(): { game: number; lobby: StoredForgeLobby }[];
  /**
   * SA-21b P2: a kept lobby placed again as it was -- recorded on its host (its hello awaited, SA-21's grace), its layout
   * held for its host's fetch. False when it cannot be: its host unknown or revoked, or the game placed already.
   */
  restore?(game: number, placed: { hostId: string; door: string; stem: string }, text: string): boolean;
  /** SA-21b P2: an account's name as the store holds it (a kept row names its host by id only), or null. */
  nameOf?(accountId: number): string | null;
}

/** SA-7i P5: what a placed lobby's host tells its registry (`ForgeHosts.listen`). */
export interface ForgeHostListener {
  /** The lobby's game ended on its host (its empty or idle bound, its room failing, its host gone): the entry dropped. */
  closed(game: number): void;
  /** SA-7i's re-check: the lobby's host gone or leaving there, its seats in join order for central's choice. */
  hostLeft(game: number, left: ForgeHostLeftWire): void;
  /** The last review's F2: its kick `req` judged by its host's driver -- the answer, the seat's account (the bar's). */
  kicked(game: number, req: number, answer: 'ok' | 'seat' | 'self', account: number | null): void;
  /** The last re-check: its lock as its host holds it -- its rev, the accounts seated at its lock (admitted here, exactly those). */
  locked(game: number, rev: number, seated: number[]): void;
  /** SA-7i's review F2/F3: the lobby's host welcomed again, the lobby's game as its hello reported it. */
  welcomed(game: number, reported: ForgeHostReport): void;
  /** SA-7i's review F3: the lobby's game as its host reported it, kept through an outage (its seats are the kick's). */
  reported(game: number, reported: ForgeHostReport): void;
  /**
   * LATER 302: whether the lobby's reported seat `account` may be held on central (`Directory.syncForge`): one this registry
   * admitted to it (`admittedHere`) and has not barred.
   */
  admits?(game: number, account: number): boolean;
}

/** SA-7i P5: a placed lobby as its host reports it: its players and launch, and (once its process reported) its `forge` detail. */
export interface ForgeHostReport {
  players: number; spectators: number; launched: boolean;
  forge?: { state: ForgeLobbyDetail['state']; seats: { id: number; account: number | null; creator: boolean; hostSeat: boolean }[]; pending?: ForgeHostLeftWire | null; handed?: number };
}

/**
 * SA-7i P5: how long the host's LEAVE of a placed lobby waits for its host's seats (`hostLeft`) before closing it as a
 * LEAVE with none to take it -- a server policy (an adaptation, no original): a host that does not answer is no host.
 */
export const FORGE_LEAVE_WAIT_ADAPTATION = 5_000;

/**
 * SA-21b P1, an adaptation: how often a placed lobby's row is rewritten for its host's reports alone (`heard`, which the
 * orphan sweep at central's open reads against FG.R20's `FORGE_LOBBY_IDLE_MS`, 30 min) -- a minute, a thirtieth of it, so
 * a row with up to FG.R19's 512 KB layout is not rewritten at every five-second report. Only `heard` waits on it: every
 * change of the lobby's state (its host, password, admissions, bars, trust bound, lock, choice, kicks) is saved at once,
 * so a crash loses at most this much of `heard` alone -- the orphan sweep's clock at most this much early, never a state.
 */
export const FORGE_ROW_HEARD_EVERY_MS_ADAPTATION = 60_000;

/** SA-7i's re-check (F6): the answered kicks a placed lobby keeps (a retry answered from its request); older ones let go. A policy. */
export const FORGE_KICKS_KEPT = 32;

/** SA-7i P5: a forge token's refusal at the joiner's route -- no such lobby, a lobby run here, or central's join gates. */
export type ForgeTokenRefusal = 'lobby' | 'local' | 'barred' | 'elsewhere' | 'password' | 'not the host' | 'not yet' | typeof FORGE_TIMEOUT_REFUSED;

/**
 * LATER 1684 F7 (MODERATION-CORE's timeout, `MOD_TIMEOUT_EFFECT_ADAPTATION`; product track, an operations adaptation -- no
 * original): the refusal of an account in a timeout (`EntryRules.playRefused`) -- at the create, a local lobby's
 * hello and a placed lobby's token route, before anything moves, as a game's create and join answer Fail. HTTP 403.
 */
export const FORGE_TIMEOUT_REFUSED = 'timeout' as const;

export interface ForgeLobbiesOptions {
  rooms: () => ForgeRoomMaker;
  now?: () => number;
  log?: (entry: Record<string, unknown>) => void;
  /** The server's rule (`RegistrationRule.guests` false): nobody without an account hosts, joins or is seated. Absent: guests, as below. */
  noGuests?: true;
  /** FG-38: the accounts (`AccountService`), giving the guests; absent (no services), FG.R21's lobby seat. */
  guests?: ForgeGuests;
  /**
   * SA-7e CENTRAL-NO-LOCAL-HOST (SA.R2: central holds no disc; an adaptation): central has no local host, so no forge room
   * is made here -- every create that passes its own checks is refused `full` (the answer of a server that takes no
   * more lobbies, `FORGE_LOBBIES_MAX`'s; HTTP 503) before anything is composed. SA.R14's forge lobbies placed on hosts
   * are SA-7h's. Absent: today's.
   */
  noLocalHost?: true;
  /**
   * SA-7i P3: the hosts (the split's forge port). With them a lobby is placed on a host at its create; none placing it,
   * it is made here as today, or -- `noLocalHost` -- refused `full`; every host refusing its base, `{ refused: 'base', map }`.
   */
  hosts?: ForgeHosts;
  /**
   * LATER 1684 F7 (W10 phase 1's gates, MODERATION-CORE; product track, an operations adaptation -- no original): central's
   * moderation (`EntryRules`). `chatRefused`: a mute or a timeout in force -- the seat's line in a lobby run here goes
   * nowhere (the driver's `muted`), and a placed lobby's host is told it (`ForgeHosts.mute`, MODERATION-CORE's
   * `muteChanged`) by the sweep (`MOD_MUTE_COVERS_ADAPTATION`). `playRefused`: a timeout in force -- the create, a local
   * hello and the token route refuse it (`FORGE_TIMEOUT_REFUSED`, `MOD_TIMEOUT_EFFECT_ADAPTATION`). Absent (no services):
   * nobody's gate closed.
   */
  moderation?: { chatRefused(accountId: number): boolean; playRefused(accountId: number): boolean };
}

/** A lobby as `GET /lobby/forge/lobbies` lists it. */
export interface ForgeLobbySummary {
  id: string; name: string;
  /** The base: the map's stem (`MP72`), or `blank:<library>`. */
  base: string;
  /** The room's players and spectators now. */
  players: number;
  /** The layout's `players` (FG.R18): the room's seats (FG-29, FG-37). */
  max: number;
  settings: LayoutSettings;
  /** The create's time, ms since the epoch. */
  created: number;
  /** FG-45: whether `GET /lobby/forge/lobbies` names it (false unless its host asked, at the create or later). */
  listed: boolean;
  /** FG-45: whether its match is under way (the pre-match's `launched`; false again once the room abandons it). */
  inMatch: boolean;
  /**
   * CHT-3 (a browser adaptation): the placed host's record is community. The listing draws "unranked" and the
   * HyperNode label from this. Absent on a trusted host and on a lobby made here.
   */
  community?: true;
  /**
   * CMV-6 (CMV.R11; the main controller's call 3, 2026-11-13; product track): the placed host's derived tier is modded.
   * The listing reads "Community mods - unranked" from this, every lobby on that host (pack-free or not). Absent on any
   * other host and on a lobby made here; `community` stays beside it for older pages.
   */
  modded?: true;
  /** CMV-6 (call 2): a modded host's record's operator, at most `FORGE_PROVIDER_CHARS_MAX` characters. Absent on any other host. */
  provider?: string;
  /**
   * CMV-6: a modded host's lobby's needs (`layoutPackNeeds`, sorted), as full references -- id, version and hash, never a
   * declared side or kind. Absent for a pack-free lobby and on any other host.
   */
  packs?: PackRef[];
  /** FG-48a: whether it asks a password (never the password or its hash). */
  locked: boolean;
}

/**
 * CMV-6: the most characters of a provider the listing carries -- the record's own bound on `operator` (`directory.ts`
 * `Directory.add`: "the operator is 1-64 printable characters"), so a record read from a hand-edited file is cut, never longer.
 */
export const FORGE_PROVIDER_CHARS_MAX = 64;

/** A lobby as `GET /lobby/forge/lobby/<id>` answers it: the summary, the layout's JSON, the pieces the disc lacked, the pre-match. */
export interface ForgeLobbyDetail extends ForgeLobbySummary {
  /** The layout's JSON object, as the create parsed it. */
  layout: unknown;
  missing: number;
  /** FP-1a fold F4: what the room's composition left out (`makeForgeRoom`'s `notes`), when it left anything out. */
  notes?: string[];
  /**
   * CMV-6/7 (CMV.R14): a modded host's pack lobby's server declaration, cut to the lobby's needs by id -- the host's
   * claim, for the page to check against the manifests it holds (`checkDeclaredAgainstManifest`); central decides nothing
   * by it. Absent on any other lobby, and while its host is not live.
   */
  declared?: DeclaredPack[];
  state: { seats: { id: number; name: string; team: 'seal' | 'terrorist' | null; ready: boolean; host: boolean }[]; countdown: number | null; launched: boolean };
}

/**
 * FG-38: `guest:<why>` -- a guest host's create given no guest (`ForgeGuestRefusal`), so no lobby made. CMV-0 (LATER 963):
 * `archive` -- the layout names an archive that is not one of the disc's (`layoutArchiveRefusal`), carried with `map`;
 * never `base` (a base this server's disc lacks) nor a bare `layout`.
 */
export type ForgeCreateRefusal = 'name' | 'size' | 'layout' | 'password' | 'host' | 'full' | 'base' | 'draining' | 'archive' | typeof FORGE_TIMEOUT_REFUSED | `guest:${Exclude<ForgeGuestRefusal, 'lobby'>}`;

/**
 * The batch review of 2026-10-14 (OT.R26): what a create may ask of the server, checked before anything is composed --
 * the v2 record's own bounds for the pieces, the spawns and the coordinates (`viewer/src/forge/record.ts`
 * `RECORD_LIMITS`), and the forge's own for the rest (no original): the hidden placements, the NPC markers (a lobby
 * seats none; kept for the layout's round trip), and how far a piece's matrix may scale (the gizmo turns and moves;
 * a scale past this is no piece the page makes). FP-1a (Codex P1 on #745): each placed kind -- hostages, zones, points,
 * views, respawns, flares, turrets, doors, gates, barriers -- the record's marker bound too (`@s2u/creator-contracts`
 * `FORGE_PLACED_MAX_ADAPTATION`, `RECORD_LIMITS.spawns`, `placedKindsPast`), before any template is read. FX-2 (the
 * Forge export sprint; a browser adaptation, no original; the owner's default range is H442 (b)): each piece's matrix
 * a translation, a rotation and a positive scale an axis within 0.1..4 (`@s2u/creator-contracts` `pieceMatrixError`) --
 * nothing sheared, mirrored, projective or flattened, which the bound on a column's length alone let through.
 */
export const FORGE_HIDDEN_MAX = 512;
export const FORGE_NPCS_MAX = 32;
/** The greatest scale an axis: the shared one (`@s2u/creator-contracts` `PIECE_SCALE_MAX_ADAPTATION`), equal by construction. */
export const FORGE_PIECE_SCALE_MAX = PIECE_SCALE_MAX_ADAPTATION;

/** Whether `layout` is within what a create may ask (the bounds above). */
export function layoutWithinBounds(layout: Layout): boolean {
  if (layout.pieces.length > RECORD_LIMITS.pieces || layout.spawns.length > RECORD_LIMITS.spawns) return false;
  if ((layout.hidden?.length ?? 0) > FORGE_HIDDEN_MAX || (layout.npcs?.length ?? 0) > FORGE_NPCS_MAX) return false;
  if (placedKindsPast(layout).length > 0) return false;
  const inside = (v: number): boolean => Number.isFinite(v) && Math.abs(v) <= RECORD_LIMITS.coord;
  for (const s of layout.spawns) if (!s.p.every(inside)) return false;
  for (const n of layout.npcs ?? []) if (!n.p.every(inside)) return false;
  for (const { m } of layout.pieces) {
    if (!m.every(Number.isFinite) || !inside(m[12]!) || !inside(m[13]!) || !inside(m[14]!)) return false;
    if (pieceMatrixError(m, { scaleMax: FORGE_PIECE_SCALE_MAX }) !== null) return false;
  }
  return true;
}

interface Lobby {
  id: string; name: string; text: string;
  /** The layout as the create parsed it, answered by `get` as it is (the review: never parsed again per request). */
  doc: unknown;
  settings: LayoutSettings; base: string; host: ForgeHost; hostKey: string;
  /**
   * The create's host ticket's SHA-256 (hex; SA-21b: the ticket itself is the page's alone, so a kept row holds only
   * this); FG-48c null once the host is handed on (the old ticket proves nothing after).
   */
  hostTicketHash: string | null;
  created: number; missing: number;
  /**
   * CMV-5: a pack lobby's needs (`layoutPackNeeds`, sorted), present only when non-empty -- placed only on a modded host
   * declaring each, never made here, never kept (`rowOf`). Memory only.
   */
  packs?: PackRef[];
  /** FP-1a fold F4: what the room's composition left out (`makeForgeRoom`'s `notes`); absent, nothing. */
  notes?: string[];
  /** SA-7i P1: the lobby's driver -- its room, pre-match, seats and clocks (`match/src/forgeGame.ts`); null placed on a host. */
  game: ForgeGame | null;
  /** SA-7i P3: where the lobby runs when placed on a host -- the host, its door, its numeric game id there; else null. SA-21b: its base's stem. */
  placed: { hostId: string; door: string; game: number; stem: string } | null;
  /** SA-21b P1: when its row was last written (a report rewrites it at most once a `FORGE_ROW_HEARD_EVERY_MS_ADAPTATION`). */
  keptAt: number;
  /** SA-21b P2: made again at central's open and not yet confirmed by its host's hello (unlisted, its token 'not yet'). */
  awaiting: boolean;
  /** SA-21b's review F3: the highest kick number this lobby used (kept on its row; a restart's next is past it). */
  kickReqHigh: number;
  /**
   * FG-38: the guests this lobby gave (FG-28's), ticket -> account id (negative): each ended at its close, and a guest
   * account seated here only when its id is one of these. Memory only.
   */
  guestTickets: Map<string, number>;
  /** FG-45: whether the list names it (the host's to change). */
  listed: boolean;
  /** FG-48a: the password's salted hash, or null (an open lobby). Gone with the lobby. */
  password: PasswordHash | null;
  /** FG-48a: the accounts admitted to it for its life (the host at the create, `enter`, the seats in at a change). */
  admitted: Set<number>;
  /** FG-48b: the accounts its host kicked, refused at the join and at `enter` for its life. */
  barred: Set<number>;
  /**
   * SA-7i's re-check: the seat (its room id) central last chose for the lobby's hand-on, until its host's report says no
   * hand-on is pending -- told again, the same pick, when a welcome finds its answer lost. The redesign's review F3/F5:
   * keyed by the hand-on's number, kept until a report shows that number answered (`handed`).
   */
  decided: { seq: number; seat: number | null; account: number | null } | null;
  /**
   * SA-7i's row review B2: the accounts central signed a player's forge token for, for this lobby (its creator's at the
   * create; a joiner's at the token route, past its gates) -- with the lobby's own guests, the only accounts a placed
   * lobby's report is believed for: its successor, a password change's admissions, a kick's bar. `watching`: those it
   * signed a watcher's token for (admitted and barred as any, never a successor).
   */
  signed: Set<number>;
  watching: Set<number>;
  /**
   * The last re-check: the lock as state -- `lockRev` rises at every change (central's own: a password set or cleared, an
   * entrant admitted), `lockEpoch` at every lock, `lockConfirmed` the rev its host last answered (until it is the current
   * one, an account its host may have seated is told 'not yet').
   */
  lockRev: number;
  lockEpoch: number;
  lockConfirmed: number;
  /**
   * The last re-check: its kicks, by number -- kept until answered or the lobby's end (never on a timer); undelivered ones
   * pushed at the welcome; a retry for the same seat while one is pending or after its ok answered from it.
   */
  kicks: Map<number, { seat: number; account: number | null; own: number[]; answer: 'ok' | 'seat' | 'self' | null; waiters: ((a: ForgeKickAnswer) => void)[] }>;
  /** SA-7i's review F3: its host's last report, kept through an outage (its seats are the kick's). */
  lastReport: ForgeHostReport | null;
  /**
   * LATER 1684 F7: a placed lobby's chat gates as its host was last told them (`muteChanged`), by account -- each reported
   * seat's pushed again when it differs from `EntryRules.talkRefused` (the sweep); cleared at a welcome. Memory only.
   */
  muteTold?: Map<number, boolean>;
  /** The host was welcomed again since: what its process holds of an account not in `muteTold` isn't known (`toldMuted`). */
  mutesUnknown?: true;
}

/** A create's answer: the lobby, its host ticket, a guest host's pass; SA-7i P3: placed on a host, its door and the host seat's forge token. */
export interface ForgeCreateAnswer { lobby: ForgeLobbySummary; hostTicket: string; guest?: ForgeGuestPass; door?: string; token?: string }

/** CMV-0: the archive a refusal names -- its stem upper case when it is of an archive stem's shape, else `'?'` (never echoed). */
const ARCHIVE_NAME = /^[A-Z0-9_]{1,16}$/i;

/**
 * CMV-0 (LATER 963; product track, an admission rule of ours, OT.R27): the first archive a layout names that is not one of
 * SOCOM II's own disc's (`@s2u/archive` `isDiscArchiveStem`), or null when every one is -- its base (a map's archive, a
 * blank floor's library: `FLOOR` among the refused, answered without any read), and every placed thing's source: doors,
 * gates, barriers, turrets, flares, a hostage's `source` when present, `settings.skyFrom` when a string -- and (FN-1b,
 * research 425) each roster column's map (`settings.characters`, read by the room for its kit and hit skeleton). Named as
 * its stem upper case when it is of an archive stem's shape, else `'?'`, so nothing of a layout is echoed. A piece is not
 * looked at here: an unknown piece's archive is left out of `layoutArchives`, never refused.
 */
export function layoutArchiveRefusal(layout: Layout): string | null {
  const names = [layout.base.kind === 'map' ? layout.base.archive : layout.base.library, ...layoutSources(layout)];
  for (const name of names) {
    const stem = archiveStem(name);
    if (!isDiscArchiveStem(stem)) return ARCHIVE_NAME.test(stem) ? stem.toUpperCase() : '?';
  }
  return null;
}

/**
 * FN-1a (simulation track; research 424; the main controller's safety rule, 2026-11-15): a layout's arsenal naming a valve
 * or an item the engine does not know is refused here, with words naming it -- never silently dropped by the room, never
 * crashing it. Read on the static table the engine itself reads (`@s2u/scene` `VALVE_OF_ITEM`, the transcription of
 * `FUN_003cf1f0` D:L322760-322968; central holds no disc): every valve NAME the arsenal writes is one of its values, and
 * every pick's item id is one of its keys -- a pick is the menu's, and the menu offers an item only when its valve carries
 * the side's bit (`selectable` -> `valveAllows`, `FUN_0023c390` D:L87468-87478: no valve, not selectable), so an item
 * with no valve is no pick the menu could make. Null when the layout passes (no arsenal, or every name known). Central
 * composes nothing: the room applies what passes (`match/src/forgeSimMap.ts` `forgeRoomKits`), noting what its menu rules
 * refuse. The words carry a valve name (`parseLayout` has held it to `Enable[A-Za-z0-9_-]{1,40}`) or an item id, never
 * more of the layout.
 */
export function arsenalNameRefusal(layout: Pick<Layout, 'settings'>): string | null {
  const a = layout.settings?.arsenal;
  if (!a) return null;
  const valves = new Set(VALVE_OF_ITEM.values());
  for (const name of Object.keys(a.valves)) {
    if (!valves.has(name)) return `the layout's arsenal sets the valve ${name}, which enables no item`;
  }
  for (const side of ['seal', 'terrorist'] as const) {
    for (const p of a.kits[side]) {
      if (!VALVE_OF_ITEM.has(p.id)) return `the layout's arsenal picks item ${p.id} for the ${side === 'seal' ? 'SEALs' : 'Terrorists'}, which no valve enables: the menu never offers it`;
    }
  }
  return null;
}

/**
 * The archives a layout names beyond its base and its pieces, each a source the room reads (`layoutArchiveRefusal` refuses
 * one off the disc's list; `layoutArchives` asks a host for each): the placed doors', gates', barriers', turrets' and
 * flares' sources, a hostage's `source` when present, `settings.skyFrom` when a string, and (FN-1b) each roster column's
 * map (`settings.characters`). As written, in that order.
 */
function layoutSources(layout: Layout): string[] {
  const names: string[] = [];
  for (const list of [layout.doors, layout.gates, layout.barriers, layout.turrets, layout.flares]) for (const t of list ?? []) names.push(t.source);
  for (const h of layout.hostages ?? []) if (typeof h.source === 'string') names.push(h.source);
  const sky = layout.settings?.skyFrom;
  if (typeof sky === 'string') names.push(sky);
  const roster = layout.settings?.characters;
  if (roster) for (const p of [...roster.seal, ...roster.terrorist]) names.push(p.map);
  return names;
}

/**
 * SA-7i P3: the archives a layout's composition reads (`forgeSimMap.ts`: the base's, and each piece's by its asset's
 * archive), upper case, once each, sorted -- a host must hold every one to be placed on. CMV-0 (LATER 963): a piece whose
 * asset's archive is not one of the disc's (`isDiscArchiveStem`) is left out, so no host is asked for it and nothing reads
 * it (a match host forms no path for it, `match/src/server.ts` `forgeArchivePath`: the piece is counted missing); the
 * base is the create's to refuse (`layoutArchiveRefusal`), so it is always here. LATER 1060 (FN-1b): and every other
 * source the room reads (`layoutSources`: the placed things' sources, a hostage's, the sky's, the roster's maps), each
 * of the disc's -- one that is not is the create's to refuse (`layoutArchiveRefusal`), left out here as a piece's is --
 * so a host lacking one is not eligible (`Directory.eligibleArchives`).
 */
export function layoutArchives(layout: Layout): string[] {
  const out = new Set<string>([archiveStem(layout.base.kind === 'map' ? layout.base.archive : layout.base.library).toUpperCase()]);
  for (const piece of layout.pieces) {
    const a = parseAssetId(piece.asset);
    const stem = a ? archiveStem(a.archive).toUpperCase() : null;
    if (stem !== null && isDiscArchiveStem(stem)) out.add(stem);
  }
  for (const name of layoutSources(layout)) {
    const stem = archiveStem(name).toUpperCase();
    if (isDiscArchiveStem(stem)) out.add(stem);
  }
  return [...out].sort();
}

export class ForgeLobbies {
  /** The bound of a forge request's body (the layout and its envelope): `MatchServer`'s door lets `/lobby/forge/` past its own. */
  readonly bodyBytes = FORGE_LAYOUT_MAX_BYTES + 4096;
  private readonly lobbies = new Map<string, Lobby>();
  /** One lobby a host (`a:<account>`, `g:<address>`), held from the create's start (a create in flight counts). */
  private readonly byHost = new Set<string>();
  private pending = 0;
  private readonly now: () => number;
  private readonly log: (entry: Record<string, unknown>) => void;
  /** SA-7i P5: the placed lobbies by their game on their host, and the LEAVEs waiting on their host's answer. */
  private readonly byGame = new Map<number, Lobby>();
  /** `resent`: the row's N3 -- a late LEAVE told again once its host's earlier hand-on (none to take it) is answered. */
  private readonly leaving = new Map<number, { done: (a: ForgeLeaveAnswer) => void; timer: ReturnType<typeof setTimeout>; resent?: true }>();
  /** The last re-check: the kicks' numbers (one sequence for every lobby: a host's driver keys its judgments by it). */
  private kickReq = 0;
  /** SA-21b's review F2 (a): the rows whose delete failed, deleted again at each sweep. */
  private readonly undeleted = new Set<number>();
  /** The review's F4: the creates in flight on the local path (`FORGE_LOBBIES_MAX`'s count). */
  private pendingLocal = 0;
  /** LATER 382: the guests' creates in flight on the placing path (`FORGE_GUEST_LOBBIES_PLACED_MAX`'s count). */
  private placingGuests = 0;

  constructor(private readonly opts: ForgeLobbiesOptions) {
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => undefined);
    opts.hosts?.listen({
      closed: (game) => { const l = this.byGame.get(game); if (l) this.drop(l, 'on its host', false); },
      hostLeft: (game, left) => { const l = this.byGame.get(game); if (l) this.choose(l, game, left, 'on its host'); },
      kicked: (game, req, answer, account) => this.kicked(game, req, answer, account),
      locked: (game, rev, seated) => this.lockedOnHost(game, rev, seated),
      welcomed: (game, reported) => this.welcomed(game, reported),
      reported: (game, reported) => {
        const l = this.byGame.get(game);
        if (!l || !reported.forge) return;
        l.lastReport = reported;
        // F3: let a choice go only once a report shows its number answered -- a status older than it says nothing of it
        const answered = l.decided !== null && (reported.forge.handed ?? 0) >= l.decided.seq;
        if (answered) l.decided = null;
        // SA-21b P1: kept again when its choice was let go, and heard at most once a FORGE_ROW_HEARD_EVERY_MS_ADAPTATION
        if (answered || this.now() - l.keptAt >= FORGE_ROW_HEARD_EVERY_MS_ADAPTATION) this.keep(l);
      },
      // LATER 302: a placed lobby's seat held on central (its sessions live while seated) only for an account central
      // admitted to it -- a token it signed for this lobby, a watcher's, or its own guest -- and has not barred
      admits: (game, account) => { const l = this.byGame.get(game); return !!l && !l.barred.has(account) && this.admittedHere(l, account); },
    });
    this.reopen();
  }

  /**
   * SA-21b P2 (the owner's word on H260): central's open -- each kept row (`ForgeHosts.kept`) made again as its placed
   * lobby, awaiting its host's hello (`awaiting`: unlisted, its token 'not yet'; the hello confirms it, `welcomed`; none
   * inside SA-21's grace, its host gone, it ends and its row goes), its host's one lobby held. Not made again, and its row
   * dropped and logged: one not heard for FG.R20's idle bound (`FORGE_LOBBY_IDLE_MS`: the forge seat's orphan sweep -- a
   * central that died between a lobby's end and its row's delete), one whose layout no longer passes a POST's checks (the
   * forge seat's: `FORGE_LAYOUT_MAX_BYTES`, `parseLayout`, its bounds), one whose host's account the store no longer names
   * or who hosts another, one its host cannot be placed on again. `kickReq` seeded from the clock (a host's driver answers
   * an old number from its judgments, so a new kick must be past every number the last run used), and each lobby's
   * `lockRev` bumped and kept before anything is pushed (its host holds none newer, so the welcome's push is answered).
   */
  private reopen(): void {
    const hosts = this.opts.hosts;
    if (!hosts?.kept || !hosts.restore) return;
    let rows: { game: number; lobby: StoredForgeLobby }[];
    try { rows = hosts.kept(); } catch (e) {
      this.log({ level: 'error', msg: 'forge lobby rows not read at the open', error: e instanceof Error ? e.message : String(e) });
      return;
    }
    const now = this.now();
    let made = 0;
    // the review's F2 (b): the row heard last first, so of two rows naming one host (an orphan a central left when it died
    // between a lobby's end and its row's delete) the live one is made again and the older dropped ('host')
    rows = [...rows].sort((a, b) => b.lobby.heard - a.lobby.heard || a.game - b.game);
    let high = 0;
    for (const { game, lobby: r } of rows) {
      const drop = (why: string, more: Record<string, unknown> = {}): void => {
        this.forget(game);
        this.log({ level: 'info', msg: 'forge lobby not made again at the open', game, id: r.id, why, ...more });
      };
      if (now - r.heard > FORGE_LOBBY_IDLE_MS) { drop('idle'); continue; }
      if (Buffer.byteLength(r.layout, 'utf8') > FORGE_LAYOUT_MAX_BYTES) { drop('layout'); continue; }
      let layout: Layout;
      try { layout = parseLayout(r.layout); } catch { drop('layout'); continue; }
      if (!layoutWithinBounds(layout)) { drop('layout'); continue; }
      const unknown = arsenalNameRefusal(layout);                       // FN-1a: an arsenal name the engine does not know, as a POST's
      if (unknown !== null) { drop('layout', { code: 'forge.ARSENAL_UNKNOWN', words: unknown }); continue; }
      // FCW-07a, FCW-10: creator content and authored maps are offline-only (H273, H274); FC2.R8: a held Map Setting
      // (the four world settings; FN-1a lifted the arsenal, EQlimit and RESPAWN, FN-1b the character roster)
      if (onlineCreatorLayoutRefusal(layout).length > 0) { drop('layout'); continue; }
      const offList = layoutArchiveRefusal(layout);                    // CMV-0: an archive not of the disc's, as a POST of it is refused
      if (offList !== null) { drop('archive', { map: offList }); continue; }
      const name = hosts.nameOf?.(r.host) ?? null;
      const host: ForgeHost | null = name === null ? null : { kind: 'account', accountId: r.host, name };
      if (!host || this.byHost.has(ForgeLobbies.hostKeyOf(host)) || this.lobbies.has(r.id)) { drop('host'); continue; }
      if (!hosts.restore(game, { hostId: r.hostId, door: r.door, stem: r.stem }, r.layout)) { drop('placement'); continue; }
      const lobby = {
        id: r.id, name: r.name, text: JSON.stringify(layout), doc: JSON.parse(JSON.stringify(layout)) as unknown, settings: settingsOf(layout),
        base: layout.base.kind === 'map' ? archiveStem(layout.base.archive).toUpperCase() : `blank:${archiveStem(layout.base.library).toUpperCase()}`,
        host, hostKey: ForgeLobbies.hostKeyOf(host), hostTicketHash: r.ticket, keptAt: now, awaiting: true,
        created: r.created, missing: 0, game: null, placed: { hostId: r.hostId, door: r.door, game, stem: r.stem },
        guestTickets: new Map(), listed: r.listed,
        password: r.password ? { salt: Buffer.from(r.password.salt, 'hex'), hash: Buffer.from(r.password.hash, 'hex') } : null,
        admitted: new Set(r.admitted), barred: new Set(r.barred), signed: new Set(r.signed), watching: new Set(r.watching),
        decided: r.decided ? { ...r.decided } : null,
        lockRev: r.lockRev + 1, lockEpoch: r.lockEpoch, lockConfirmed: 0, lastReport: null, kickReqHigh: r.kickReqHigh,
        // the review's F1: its kicks in flight, pushed again at its host's welcome (`welcomed`), a late answer still judged
        kicks: new Map(r.kicks.map((k) => [k.req, { seat: k.seat, account: k.account, own: [...k.own], answer: null, waiters: [] }])),
      } as Lobby;
      this.lobbies.set(lobby.id, lobby);
      this.byGame.set(game, lobby);
      this.byHost.add(lobby.hostKey);
      this.keep(lobby);                                                // the bumped rev kept before its welcome's push
      made++;
      high = Math.max(high, r.kickReqHigh);
      this.log({ level: 'info', msg: 'forge lobby made again at the open, awaiting its host\'s hello', id: lobby.id, game, hostId: r.hostId });
    }
    // F3: past the clock and past every number a kept lobby used (a clock stepped back reuses none its host has judged)
    if (made > 0) this.kickReq = Math.max(this.kickReq, now, high);
  }

  private static hostKeyOf(host: ForgeHost): string {
    return host.kind === 'account' ? `a:${host.accountId}` : `g:${host.address}`;
  }

  /** Whether the host already has a lobby (or one being made). */
  hosts(host: ForgeHost): boolean {
    return this.byHost.has(ForgeLobbies.hostKeyOf(host));
  }

  /**
   * A lobby from a layout's JSON: its id and the host ticket, or the refusal -- a name out of 1..`FORGE_LOBBY_NAME_MAX`
   * printable characters, a layout past `FORGE_LAYOUT_MAX_BYTES` or not one (`parseLayout`) or one naming creator content
   * (`onlineLayoutRefusal`, FCW-07a: `layout`), a host with one already,
   * the server full (`FORGE_LOBBIES_MAX`), or a base the disc does not hold (the room's composition threw).
   *
   * FG-38: a guest host with the accounts given is answered its guest too (`guest`: FG-28's ticket and name, the seat's;
   * the host ticket still proves the host) -- asked once the room is composed, so its ticket's idle bound (FG-28's 60 s
   * with no socket holding it) runs from as near the reply as can be; refused it (`guest:<why>`), no lobby is made.
   *
   * FG-45: `listed`, whether the list names it -- false unless the create asks.
   *
   * The owner's refusal of 2026-10-15 (a campaign map's lobby on the nightly, whose server's `RUN/` lacked the campaign
   * archives the page's tree held): a base whose archive was not read (`ForgeBaseUnread`) names it (`map`, a stem only),
   * so the page says which map this server lacks; any other failure of the composition names none.
   * FG-48a: `password`, absent for an open lobby, else 1..`FORGE_PASSWORD_MAX` printable ASCII (`isForgePassword`;
   * anything else refused `password` before anything is composed), hashed once the create holds its host's place. The
   * host is admitted: its account, or its guest (FG-28's); a ticketless host (FG.R21) enters by its host ticket.
   * FN-1a: `words`, a `layout` refusal's reason in words where it has one (`arsenalNameRefusal`: the valve or the item id
   * named), logged beside it.
   */
  async create(
    host: ForgeHost, name: unknown, text: string, listed = false, password?: string,
  ): Promise<ForgeCreateAnswer | { refused: ForgeCreateRefusal; map?: string; words?: string }> {
    if (this.opts.noGuests && host.kind === 'guest') return { refused: 'guest:closed' };
    if (host.kind === 'account' && this.playRefused(host.accountId)) return { refused: FORGE_TIMEOUT_REFUSED };   // LATER 1684 F7
    if (typeof name !== 'string' || name.length < 1 || name.length > FORGE_LOBBY_NAME_MAX || !/^[\x20-\x7e]+$/.test(name) || name.trim() === '') return { refused: 'name' };
    if (password !== undefined && !isForgePassword(password)) return { refused: 'password' };
    if (Buffer.byteLength(text, 'utf8') > FORGE_LAYOUT_MAX_BYTES) return { refused: 'size' };
    let layout: Layout;
    try { layout = parseLayout(text); } catch { return { refused: 'layout' }; }
    const placedPast = placedKindsPast(layout);   // FP-1a (Codex P1 on #745): the kinds past their bound, logged
    if (placedPast.length > 0) {
      this.log({ level: 'info', msg: 'forge lobby refused', reason: 'layout', code: 'forge.PLACED_MAX', kinds: placedPast });
      return { refused: 'layout' };
    }
    if (!layoutWithinBounds(layout)) return { refused: 'layout' };
    // FN-1a (the safety rule): an arsenal naming a valve or an item the engine's table does not know, refused in words
    // naming it (`arsenalNameRefusal`), before anything is placed or composed. The words are the answer's and the log's;
    // since FN-1a's fix round 1 the HTTP reply carries them (`forgeLobbyHttp.ts`: 400 `{ refused: 'layout', words }`), and
    // the page says them, bounded (`../../viewer/src/forge/lobbyClient.ts` `FORGE_LAYOUT_REFUSED_WORDS`).
    const unknown = arsenalNameRefusal(layout);
    if (unknown !== null) {
      this.log({ level: 'info', msg: 'forge lobby refused', reason: 'layout', code: 'forge.ARSENAL_UNKNOWN', words: unknown });
      return { refused: 'layout', words: unknown };
    }
    // FCW-07a, FCW-10 (H273, H274; product track): an online lobby plays the disc's own content -- a layout that stands on
    // an authored map, names a creator pack (a piece's `content`, its `requires`) or a creator `mode` is refused as any
    // layout this server will not take; FC2.R8: so is one carrying a held Map Setting (`ONLINE_HELD_SETTINGS_ADAPTATION`:
    // the four world settings -- FN-1a lifted the arsenal, EQlimit and RESPAWN, FN-1b the roster, which the room applies)
    const online = onlineCreatorLayoutRefusal(layout);
    // CMV-5 (CMV.R9, CMV.R14): past that refusal only a layout whose every code is its packs' or its mode's (never a content
    // base; a mode with no pack stays refused), from an account (never a guest), that a live modded host declaring every
    // pack could take now (the probe: the placement's own queue). Else today's lines, unchanged: the page learns nothing
    const needs = online.length > 0 ? layoutPackNeeds(layout) : [];
    const packLobby = needs.length > 0 && online.every((d) => d.code === RECORD_CODES.onlinePacks || d.code === RECORD_CODES.onlineMode)
      && host.kind === 'account' && host.accountId >= 1 && !isGuestId(host.accountId)
      && this.opts.hosts?.canPlace?.(layoutArchives(layout), needs) === true;
    if (online.length > 0 && !packLobby) {
      this.log({ level: 'info', msg: 'forge lobby refused', reason: 'layout', codes: online.map((d) => d.code) });
      return { refused: 'layout' };
    }
    // CMV-0 (LATER 963): an online lobby plays the disc's own archives -- a base, a library or a source off the list is
    // refused here, before anything is placed or composed, naming the archive (`'?'` for one not of a stem's shape)
    const offList = layoutArchiveRefusal(layout);
    if (offList !== null) {
      this.log({ level: 'info', msg: 'forge lobby refused', reason: 'archive', map: offList });
      return { refused: 'archive', map: offList };
    }
    if (this.opts.rooms().draining) return { refused: 'draining' };
    if (host.kind === 'guest' && this.opts.guests && host.address === '') return { refused: 'guest:address' };   // FG-38 R2, before any composition
    const hostKey = ForgeLobbies.hostKeyOf(host);
    if (this.byHost.has(hostKey)) return { refused: 'host' };
    // SA-7e: no local host and no hosts to place on, full; SA-7i P3: with the hosts, full only once none places it
    // SA-7i's review F4: FORGE_LOBBIES_MAX bounds the lobbies run here (this server's memory) -- with the hosts, a placed
    // one is its host's cap's, so the count waits for the local path below
    // the whole row's N4: a create no host can take (no hosts; or a guest host with no guests to give) is a local one, both bounds its own
    // LATER 382: a guest's past FORGE_GUEST_LOBBIES_PLACED_MAX is one no host takes, too
    const placeable = this.opts.hosts !== undefined
      && (host.kind === 'account' || (this.opts.guests !== undefined && this.placedGuests() + this.placingGuests < FORGE_GUEST_LOBBIES_PLACED_MAX));
    if ((this.opts.noLocalHost && !placeable) || (!placeable && this.localCount() + this.pending >= FORGE_LOBBIES_MAX)) return { refused: 'full' };
    if (packLobby && !placeable) return { refused: 'full' };           // CMV-5: a pack lobby is never made here
    this.byHost.add(hostKey);
    this.pending++;
    const id = randomBytes(12).toString('base64url');
    const settings = settingsOf(layout);
    const now = this.now();
    // The record first, its room after: the room's callbacks close over it.
    const hostTicket = randomBytes(18).toString('base64url');
    const lobby = {
      id, name, text: JSON.stringify(layout), doc: JSON.parse(JSON.stringify(layout)) as unknown, settings, host, hostKey, hostTicketHash: ticketHash(hostTicket), keptAt: now, awaiting: false,
      base: layout.base.kind === 'map' ? archiveStem(layout.base.archive).toUpperCase() : `blank:${archiveStem(layout.base.library).toUpperCase()}`,
      created: now, missing: 0,
      guestTickets: new Map(), listed: listed === true, password: null, admitted: new Set(host.kind === 'account' ? [host.accountId] : []),
      barred: new Set(), placed: null, decided: null, lockRev: 0, lockEpoch: 0, lockConfirmed: 0, kicks: new Map(), lastReport: null, signed: new Set(), watching: new Set(), kickReqHigh: 0,
      ...(packLobby ? { packs: needs } : {}),                          // CMV-5: memory only, a pack-free lobby's record unchanged
    } as Omit<Lobby, 'game'> as Lobby;
    // SA-7i P3: placed on a host first, with the hosts (the split); none placing it, made here as below
    if (placeable) {
      const guest = host.kind === 'guest';
      if (guest) this.placingGuests++;
      let out: Awaited<ReturnType<ForgeLobbies['createOnHost']>>;
      try { out = await this.createOnHost(lobby, layout, password, hostTicket); } finally { if (guest) this.placingGuests--; }
      if (out !== null) return out;
      if (this.localCount() + this.pendingLocal >= FORGE_LOBBIES_MAX) {    // the review's F4: here, at the bound
        this.byHost.delete(hostKey);
        this.pending--;
        return { refused: 'full' };
      }
    }
    this.pendingLocal++;
    const game = new ForgeGame(this.hooksOf(lobby), settings, now);   // SA-7i P1: its driver
    lobby.game = game;
    let pass: ForgeGuestPass | undefined;
    try {
      if (password !== undefined) lobby.password = await hashPassword(password);
      const made = await this.opts.rooms().makeForgeRoom(layout, game.roomOptions(), `forge/${id}`);
      game.attach(made.room);
      lobby.missing = made.missing;
      if (made.notes?.length) lobby.notes = [...made.notes];   // FP-1a fold F4
      if (host.kind === 'account' && this.playRefused(host.accountId)) {   // LATER 1684: asked again, a timeout may have come meanwhile
        this.byHost.delete(hostKey);
        this.log({ level: 'info', msg: 'forge lobby refused', reason: FORGE_TIMEOUT_REFUSED, base: lobby.base });
        return { refused: FORGE_TIMEOUT_REFUSED };
      }
      // FG-38: a guest host's guest, once its room is made (the room, never added, is let go with a refusal).
      if (host.kind === 'guest' && this.opts.guests) {
        const given = this.askGuest(host.address);
        if ('refused' in given) {
          this.byHost.delete(hostKey);
          this.log({ level: 'info', msg: 'forge lobby refused', reason: `guest:${given.refused}`, base: lobby.base });
          return { refused: `guest:${given.refused}` as const };
        }
        pass = { ticket: given.ticket, name: given.name };
        lobby.guestTickets.set(given.ticket, given.accountId);
        lobby.admitted.add(given.accountId);                     // FG-48a: the guest host's own seat
      }
    } catch (e) {
      this.byHost.delete(hostKey);
      const reason = e instanceof ForgeLayoutTooLarge ? 'layout' : 'base';
      // FP-1a (Codex on #745): the doors-and-gates bound's code, count and bound beside its `layout` (`ForgeDoorsPastWire`).
      const bound = e instanceof ForgeDoorsPastWire ? { code: e.code, count: e.count, bound: e.bound }
        : e instanceof ForgePlacedTooLarge ? { code: e.code, kind: e.kind, count: e.count } : {};   // Codex P1 on #745
      this.log({ level: 'info', msg: 'forge lobby refused', reason, base: lobby.base, error: e instanceof Error ? e.constructor.name : typeof e, ...bound });
      return e instanceof ForgeBaseUnread && e.map !== null ? { refused: 'base', map: e.map } : { refused: reason };
    } finally {
      this.pending--;
      this.pendingLocal--;
    }
    this.lobbies.set(id, lobby);
    this.opts.rooms().addRoom(game.room);
    // FG-37: the start points a side the room's map holds, and what a side lacks of the seats' need (never stacked silently).
    const starts = ([0, 1] as const).map((side) => game.room.map.slots.filter((s) => s.side === side).length) as [number, number];
    const want = forgeSideStarts(settings.players);
    const short = want === null ? null : starts.map((n) => Math.max(0, want - n));
    this.log({
      level: 'info', msg: 'forge lobby', id, base: lobby.base, pieces: layout.pieces.length, missing: lobby.missing, ...(lobby.notes?.length ? { notes: lobby.notes } : {}), host: host.kind, starts,
      ...(short && short.some((n) => n > 0) ? { startsShort: short } : {}),
    });
    return { lobby: this.summary(lobby), hostTicket, ...(pass ? { guest: pass } : {}) };
  }

  /**
   * SA-7i P3 (SA.R14): the lobby placed on a host (`ForgeHosts.place`) -- its answer with the host's door and a forge
   * token for its host's seat (the host's account, or a guest host's OT.R55 guest, asked as the local path asks it), or
   * a refusal: every host refusing its base, `{ refused: 'base', map }`; none placing it with the local host off,
   * `'full'`. Null: none placed it, so the local host makes it (the caller's path below). The create's hold on its host's
   * place and its count are released here on every way out but the local one.
   */
  private async createOnHost(lobby: Lobby, layout: Layout, password: string | undefined, hostTicket: string): Promise<ForgeCreateAnswer | { refused: ForgeCreateRefusal; map?: string } | null> {
    const hosts = this.opts.hosts!;
    const release = (): void => { this.byHost.delete(lobby.hostKey); this.pending--; };
    const game = hosts.gameId();
    const archives = layoutArchives(layout);
    const base = archiveStem(layout.base.kind === 'map' ? layout.base.archive : layout.base.library).toUpperCase();
    let out: Awaited<ReturnType<ForgeHosts['place']>>;
    try {
      out = lobby.packs ? await hosts.place(game, lobby.text, base, archives, lobby.packs) : await hosts.place(game, lobby.text, base, archives);
    } catch (e) {
      this.log({ level: 'error', msg: 'forge lobby placement threw', error: e instanceof Error ? e.constructor.name : typeof e });
      out = { placed: null, reasons: [] };
    }
    if (!out.placed && lobby.packs) {
      // CMV-5: a pack lobby no declaring host took (each refused -- its base, `pack:<id>`, full -- or none left) is never
      // made here and never answered otherwise: `full`, an existing answer
      release();
      this.log({ level: 'info', msg: 'forge lobby refused', reason: 'full', base: lobby.base, packs: lobby.packs.length, hosts: out.reasons.length });
      return { refused: 'full' };
    }
    if (!out.placed) {
      const bases = out.reasons.filter((r) => r === 'base' || r.startsWith('base:'));
      if (out.reasons.length > 0 && bases.length === out.reasons.length) {
        release();
        const map = bases[0]!.startsWith('base:') ? bases[0]!.slice('base:'.length) : '';
        this.log({ level: 'info', msg: 'forge lobby refused', reason: 'base', base: lobby.base, hosts: out.reasons.length });
        return /^[A-Z0-9_]{1,16}$/i.test(map) ? { refused: 'base', map: map.toUpperCase() } : { refused: 'base' };
      }
      if (this.opts.noLocalHost) { release(); return { refused: 'full' }; }
      return null;
    }
    const where = out.placed;
    // the last review F3: placed, the lobby is its game's before any await -- its host may close the game meanwhile
    lobby.placed = { hostId: where.hostId, door: where.door, game, stem: base };
    lobby.game = null;
    this.byGame.set(game, lobby);
    let pass: (ForgeGuestPass & { accountId: number }) | undefined;
    try {
      if (password !== undefined) lobby.password = await hashPassword(password);
      if (this.byGame.get(game) !== lobby) {                           // its game closed on its host while the hash ran
        this.log({ level: 'info', msg: 'forge lobby refused', reason: 'closed on its host', base: lobby.base });
        return { refused: 'full' };                                     // a failed placement's answer
      }
      if (lobby.host.kind === 'account' && this.playRefused(lobby.host.accountId)) {   // LATER 1684: asked again, a timeout may have come meanwhile
        this.byGame.delete(game);
        hosts.end(game);
        this.log({ level: 'info', msg: 'forge lobby refused', reason: FORGE_TIMEOUT_REFUSED, base: lobby.base });
        return { refused: FORGE_TIMEOUT_REFUSED };
      }
      if (lobby.host.kind === 'guest') {
        const given = this.askGuest(lobby.host.address);
        if ('refused' in given) {
          this.byGame.delete(game);
          hosts.end(game);
          this.log({ level: 'info', msg: 'forge lobby refused', reason: `guest:${given.refused}`, base: lobby.base });
          return { refused: `guest:${given.refused}` as const };
        }
        pass = given;
        lobby.guestTickets.set(given.ticket, given.accountId);
        lobby.admitted.add(given.accountId);
      }
    } finally {
      release();
    }
    this.byHost.add(lobby.hostKey);   // the host's one lobby, held again once made
    this.lobbies.set(lobby.id, lobby);
    if (lobby.password) { lobby.lockRev = 1; lobby.lockEpoch = 1; }
    const seat0 = lobby.host.kind === 'account' ? lobby.host.accountId : pass!.accountId;
    lobby.signed.add(seat0);                                             // the row review B2 (below): kept with the rest
    this.keep(lobby);                                                    // SA-21b P1: its row, before anything is pushed
    if (lobby.password) this.pushLock(lobby);                            // the last re-check: locked there at once
    this.log({ level: 'info', msg: 'forge lobby placed', id: lobby.id, base: lobby.base, game, hostId: where.hostId, pieces: layout.pieces.length, host: lobby.host.kind });
    const seat = lobby.host.kind === 'account'
      ? { acct: lobby.host.accountId, name: lobby.host.name }
      : { acct: pass!.accountId, name: pass!.name };
    this.muteAtToken(lobby, seat0);                                      // LATER 1684: a muted creator's too
    // SA-7i P5: the creator's seat -- proved by the host ticket (the SEALs and the star), the lobby's host, hosting this one
    const token = hosts.token({ host: where.hostId, game, ...seat, watch: 0, lobbyHost: true, hostTicket: true, canHost: false, lockEpoch: lobby.password ? lobby.lockEpoch : 0, admitted: true });
    // the row review's B2: central signed it a player's token (added above, before its row was kept)
    return { lobby: this.summary(lobby), hostTicket, ...(pass ? { guest: { ticket: pass.ticket, name: pass.name } } : {}), door: where.door, token };
  }

  /**
   * FG-38: a joiner's guest for the lobby `id` (`POST /lobby/forge/lobby/<id>/guest`): FG-28's ticket and name, asked by
   * the request's address (R2: never an empty one), kept to be ended at the lobby's close; or why none was given. Null
   * without the accounts (FG.R21's lobby seat: the hello needs no ticket).
   */
  guest(id: string, address: string): ForgeGuestPass | { refused: ForgeGuestRefusal } | null {
    const l = this.lobbies.get(id);
    if (!l) return { refused: 'lobby' };
    if (this.opts.noGuests) return { refused: 'closed' };
    if (!this.opts.guests) return null;
    const given = this.askGuest(address);
    if ('refused' in given) return given;
    // The guests that ended on their own (FG-28's idle bound) let go, so the list holds the live ones and this one.
    for (const t of l.guestTickets.keys()) if (!this.opts.guests.isLive(t)) l.guestTickets.delete(t);
    l.guestTickets.set(given.ticket, given.accountId);
    return { ticket: given.ticket, name: given.name };
  }

  /**
   * FG-38 R1 (FG-28's fresh review): the stored lobby's own id for a hello's, or null when there is none -- looked up
   * before the bridge is asked for a seat, so its room key (`forge/<id>`) is built from the server's id, never the page's.
   */
  idOf(id: string): string | null {
    return this.lobbies.get(id)?.id ?? null;
  }

  /** FG-45: the listed lobbies only (an unlisted one is joined by its link: `get`). */
  list(): ForgeLobbySummary[] {
    return [...this.lobbies.values()].filter((l) => l.listed && !l.awaiting).map((l) => this.summary(l));   // SA-21b: confirmed only
  }

  /** A lobby's summary (as the list names it), listed or not, or null when there is none. */
  summaryOf(id: string): ForgeLobbySummary | null {
    const l = this.lobbies.get(id);
    return l ? this.summary(l) : null;
  }

  /**
   * FG-45: the lobby listed (true) or unlisted (false) -- its summary after, or null when there is none. Who may ask is
   * the caller's to prove (`isHost`, as the close's).
   */
  setListed(id: string, listed: boolean): ForgeLobbySummary | null {
    const l = this.lobbies.get(id);
    if (!l) return null;
    l.listed = listed;
    this.keep(l);                                                        // SA-21b P1
    return this.summary(l);
  }

  /**
   * FG-48a: the lobby's password set or changed (a string the caller has checked with `isForgePassword`; any other
   * rejects) or cleared (null) -- its summary after, or null when there is none (or it closed while the hash ran). The
   * accounts seated at the change are admitted, so a seat already in is never shut out by its host's lock. Who may ask
   * is the caller's to prove (`isHost`).
   */
  async setPassword(id: string, password: string | null): Promise<ForgeLobbySummary | null> {
    if (!this.lobbies.has(id)) return null;
    const kept = password === null ? null : await hashPassword(password);
    const l = this.lobbies.get(id);
    if (!l) return null;
    l.password = kept;
    if (kept && l.game) for (const a of l.game.seatedAccounts()) l.admitted.add(a);
    // the last re-check: a placed lobby's lock is state -- a new rev (and, locked, a new epoch: FG-48a admits the seats at
    // every change) pushed whole; its host answers the accounts seated at it, admitted then (`lockedOnHost`); none admitted
    // from a report meanwhile. The row review N2: activity on its host's idle clock
    if (l.placed) {
      l.lockRev++;
      if (kept) l.lockEpoch++;
      this.keep(l);                                                      // SA-21b P1: the new lock kept before its push
      this.opts.hosts?.active(l.placed.game);
      this.pushLock(l);
    }
    l.game?.markActive();
    return this.summary(l);
  }

  /** The last re-check: a placed lobby's lock pushed whole -- unsent, its host's welcome pushes it again. */
  private pushLock(l: Lobby): void {
    if (!l.placed) return;
    this.opts.hosts?.lock(l.placed.game, { rev: l.lockRev, locked: l.password !== null, epoch: l.lockEpoch });
  }

  /**
   * The last re-check: its host's lock now -- the answer for the current rev confirms it and admits the accounts seated
   * at its lock (the row review B2: those central admitted); an answer for an older rev is not the current lock's.
   */
  private lockedOnHost(game: number, rev: number, seated: readonly number[]): void {
    const l = this.byGame.get(game);
    if (!l || rev !== l.lockRev) return;
    l.lockConfirmed = rev;
    if (l.password) for (const a of seated) if (this.admittedHere(l, a)) l.admitted.add(a);
    this.keep(l);                                                        // SA-21b P1: its admissions
  }


  /**
   * FG-48a: `POST /lobby/forge/lobby/<id>/enter` -- the account (the request's bearer: an account's or FG-28's guest's)
   * admitted to the lobby for its life when `password` is its password (`ok`; an open lobby asks nothing, `ok` too);
   * `wrong` else; `lobby` no such lobby; `elsewhere` a guest this lobby did not give (as `join` refuses it).
   *
   * The FG-48 batch review's F4: an account already admitted (the host at the create, a seat by an earlier entry or a
   * change of the password) answers `ok` at once, whatever it sends, with no hash run -- so with the HTTP's refund of a
   * try that was no wrong password (`forgeLobbyHttp.ts` `refundTry`), a known password cannot keep scrypt jobs running.
   */
  async enter(id: string, accountId: number, password: string): Promise<ForgeEnterAnswer> {
    const l = this.lobbies.get(id);
    if (!l) return 'lobby';
    if (l.barred.has(accountId)) return 'barred';                     // FG-48b: kicked, for the lobby's life
    if (isGuestId(accountId) && ![...l.guestTickets.values()].includes(accountId)) return 'elsewhere';
    if (this.playRefused(accountId)) return FORGE_TIMEOUT_REFUSED;    // LATER 1684: as the create, the hello and the token
    if (!l.password || l.admitted.has(accountId)) return 'ok';        // F4: nothing to prove, no hash
    const kept = l.password;
    const right = await passwordMatches(password, kept);
    if (this.lobbies.get(id) !== l) return 'lobby';
    if (!right || l.password !== kept) return 'wrong';           // a change while the hash ran asks the new one
    l.admitted.add(accountId);                                    // its next token says so (the re-check's F4): no push
    this.keep(l);                                                 // SA-21b P1
    return 'ok';
  }

  get(id: string): ForgeLobbyDetail | null {
    const l = this.lobbies.get(id);
    if (!l) return null;
    // SA-7i P5: a placed lobby's pre-match is its host's report (none yet: empty)
    const state = l.game ? l.game.state() : this.reportOf(l)?.forge?.state ?? { seats: [], countdown: null, launched: false };
    const declared = this.declaredOf(l);                                // CMV-6/7: a modded pack lobby's alone
    return { ...this.summary(l), layout: l.doc, missing: l.missing, ...(l.notes?.length ? { notes: l.notes } : {}), ...(declared ? { declared } : {}), state };
  }

  /**
   * Whether the request is the lobby's host's: its account (the creator's, or FG-48c a successor's -- an FG-28 guest's
   * too), or the host ticket the create answered (until a hand-on: after it the old ticket proves nothing).
   */
  isHost(id: string, who: { accountId?: number; hostTicket?: string }): boolean {
    const l = this.lobbies.get(id);
    if (!l) return false;
    if (who.hostTicket !== undefined && sameTicket(who.hostTicket, l.hostTicketHash)) return true;
    return who.accountId !== undefined && l.host.kind === 'account' && l.host.accountId === who.accountId;
  }

  /**
   * FG-48c: the host's LEAVE (`POST /lobby/forge/lobby/<id>/leave`) -- the lobby handed to its successor (`handed`), or,
   * with none to take it, closed for everyone as the host's close closes it (`closed`); `lobby` no such lobby. The
   * host's own seat, if still seated, is a seat like the others after; its socket's end then hands nothing on. Who may
   * ask is the caller's to prove (`isHost`, as the close's).
   *
   * SA-7i P5, as the review's re-check left it: a placed lobby's LEAVE is pushed (`forgeLeave`) and answered once its
   * host's seats come back and central has chosen (`choose`, a promise): `handed`, or with none to take it (or no answer
   * within `FORGE_LEAVE_WAIT_ADAPTATION`) the lobby closed (`closed`).
   */
  leaveHost(id: string): ForgeLeaveAnswer | Promise<ForgeLeaveAnswer> {
    const l = this.lobbies.get(id);
    if (!l) return 'lobby';
    if (l.placed) return this.leavePlaced(l, l.placed.game);
    // the driver hands it on and tells the seats
    if (!l.game || !l.game.leaveHost()) { this.close(id, 'host'); return 'closed'; }
    return 'handed';
  }

  private leavePlaced(l: Lobby, game: number): Promise<ForgeLeaveAnswer> {
    const waiting = this.leaving.get(game);
    if (waiting) return new Promise((done) => { const before = waiting.done; waiting.done = (a) => { before(a); done(a); }; });
    // the whole row's B1: a LEAVE its host cannot be told is unsent (HTTP 503), nothing done -- the page tries again
    if (!this.opts.hosts?.leave(game)) return Promise.resolve('unsent');
    return new Promise((done) => {
      // its seats unanswered within the wait: the LEAVE told once more (its host re-reports a pending hand-on, N3); still
      // none, the LEAVE is answered unsent -- the lobby is never closed for a lost report: its host's welcome reports the
      // hand-on pending and central chooses then
      let tries = 1;
      const arm = (): ReturnType<typeof setTimeout> => {
        const timer = setTimeout(() => {
          const waiting = this.leaving.get(game);
          if (!waiting) return;
          if (tries < 2 && this.byGame.get(game) === l && this.opts.hosts?.leave(game)) { tries++; waiting.timer = arm(); return; }
          this.log({ level: 'warn', msg: 'forge lobby LEAVE unanswered by its host: answered unsent, the lobby kept', id: l.id });
          this.answerLeave(game, 'unsent');
        }, FORGE_LEAVE_WAIT_ADAPTATION);
        (timer as { unref?: () => void }).unref?.();
        return timer;
      };
      this.leaving.set(game, { done, timer: arm() });
    });
  }

  /** SA-7i P5: a placed lobby's LEAVE in flight answered (`handed`, or `closed`). */
  private answerLeave(game: number, answer: ForgeLeaveAnswer): void {
    const waiting = this.leaving.get(game);
    if (!waiting) return;
    this.leaving.delete(game);
    clearTimeout(waiting.timer);
    waiting.done(answer);
  }

  /**
   * The SA-7i review's re-check (the seat's call: central decides every placed lobby's hand-on): the lobby's host left
   * (its LEAVE) or gone (its socket) on its host, which reported its seats in join order -- central chooses by the local
   * driver's own rule (`forgeSuccessor`: the leaving seat, the creator's, a ticketless seat and a watcher skipped; this
   * registry's bars; the one-lobby-a-host rule as of now), its registry's half applied at the choice (so no account can
   * come to host two lobbies in the round trip), and the choice pushed (`forgeHandOn`). None to take it: a LEAVE closes
   * the lobby, as the local LEAVE does; a socket gone leaves it hostless, as the local lobby is (`forgeHandOn` null). A
   * choice whose seat has gone by the time it lands comes back as a fresh report under a new number (its host's driver
   * handed to it, then that seat's leave). The redesign's review F1/F3/F5: each hand-on is numbered (`seq`); a report of a
   * number already chosen (its answer lost with the link: the welcome's pending) is told the same answer again, whose host
   * then takes the same handed-then-left step if its pick has gone meanwhile, so the outage ends as the local lobby would.
   */
  private choose(l: Lobby, game: number, left: ForgeHostLeftWire, why: string): void {
    const decided = l.decided;
    if (decided !== null && decided.seq === left.seq) {
      this.opts.hosts?.handOn(game, decided.seq, decided.seat, decided.account);
      this.lateLeave(game, left, decided.seat);
      return;
    }
    // the row review B2: an account central never admitted to this lobby is no successor, whatever its host reports
    const pick = forgeSuccessor(left.seats, left.except, (a) => l.barred.has(a), (a) => this.mayHostNow(l, a) && this.believed(l, a));
    if (pick && pick.account !== null) {
      this.handOn(l, pick.account, pick.name);
      l.decided = { seq: left.seq, seat: pick.id, account: pick.account };
      this.keep(l);                                                      // SA-21b P1: the host and the choice, before the push
      this.log({ level: 'info', msg: 'forge lobby handed on', id: l.id, why: left.why, at: why, guest: isGuestId(pick.account) });
      this.opts.hosts?.handOn(game, left.seq, pick.id, pick.account);   // unsent: its welcome's report says it pending, told then
      if (left.why === 'leave') this.answerLeave(game, 'handed');
      else this.lateLeave(game, left, pick.id);
      return;
    }
    if (left.why === 'leave') { this.close(l.id, 'host'); return; }   // the LEAVE with none to take it: closed (its answer too)
    l.decided = { seq: left.seq, seat: null, account: null };
    this.keep(l);                                                        // SA-21b P1
    this.log({ level: 'info', msg: 'forge lobby host gone, none to take it: hostless', id: l.id, at: why });
    this.opts.hosts?.handOn(game, left.seq, null, null);
    this.lateLeave(game, left, null);
  }

  /**
   * The whole row's N3: a LEAVE waiting while the hand-on its host reports was made by its socket's close (`why: 'left'`)
   * -- the LEAVE came late, after the host had gone, as the local lobby would have read it: handed on already, the LEAVE
   * is no host's (`not the host`, the route's 403); none to take it, the lobby hostless, the LEAVE closes it as the local
   * LEAVE of a hostless lobby does -- told to the host again once that hand-on is answered (its driver reports a LEAVE
   * of its own then), or unsent if it cannot be told.
   */
  private lateLeave(game: number, left: ForgeHostLeftWire, seat: number | null): void {
    const waiting = this.leaving.get(game);
    if (!waiting || left.why !== 'left') return;
    if (seat !== null) { this.answerLeave(game, 'not the host'); return; }
    if (waiting.resent) return;
    waiting.resent = true;
    if (!this.opts.hosts?.leave(game)) this.answerLeave(game, 'unsent');
  }

  /**
   * SA-7i's review F3 and the re-check's F2: the lobby's host welcomed again -- what its link lost: a hand-on its report
   * says pending is chosen now (or its lost answer told again); and (the last re-check) its lock pushed whole again, and
   * every kick still unanswered pushed again under its number.
   */
  private welcomed(game: number, reported: ForgeHostReport): void {
    const l = this.byGame.get(game);
    if (!l) return;
    // SA-21b P3: made again at central's open, its host's hello reporting it confirms it -- listed, its tokens signed. What
    // the report says of its seats is believed only within the trust bound kept on its row (`signed`, `watching`: the
    // successor, the lock's admissions, a kick's bar), as before the restart; its host and its lock are the row's own.
    if (l.awaiting) {
      l.awaiting = false;
      this.log({ level: 'info', msg: 'forge lobby confirmed by its host after central\'s restart', id: l.id, game });
    }
    if (reported.forge) l.lastReport = reported;
    // LATER 1684 F7: the same process may still hold a mute lifted while its link was down, a fresh one holds none: the next
    // sweep tells each reported seat's gate whole, false as well as true, as a game's does (`placement.ts` `resync`).
    l.muteTold?.clear();
    l.mutesUnknown = true;
    const pending = reported.forge?.pending;
    if (pending) this.choose(l, game, pending, "at its host's welcome");
    if (this.byGame.get(game) !== l) return;
    if (l.lockRev > 0) this.pushLock(l);                          // the last re-check: the lock as state, at every welcome
    for (const [req, k] of l.kicks) if (k.answer === null) this.opts.hosts?.kick(game, k.seat, req, k.account, k.own);
  }

  /** The row review B2: whether central signed `account` a player's token for this lobby, or it is this lobby's own guest. */
  private believed(l: Lobby, account: number): boolean {
    return l.signed.has(account) || [...l.guestTickets.values()].includes(account);
  }

  /** The row review B2: whether central admitted `account` to this lobby at all (a player's or a watcher's token, or its guest). */
  private admittedHere(l: Lobby, account: number): boolean {
    return this.believed(l, account) || l.watching.has(account);
  }

  /**
   * Whether `account` may take `l` on now -- not its host's own account, hosting no lobby, in no timeout (`hooksOf`'s `mayHost` asks the
   * same of a lobby central runs). With nobody else to take it, a LEAVE closes the lobby and a socket gone leaves it hostless.
   */
  private mayHostNow(l: Lobby, account: number): boolean {
    return !(l.host.kind === 'account' && l.host.accountId === account) && !this.playRefused(account)
      && !this.byHost.has(ForgeLobbies.hostKeyOf({ kind: 'account', accountId: account, name: '' }));
  }

  /** LATER 382: the guests' lobbies placed on the hosts (`FORGE_GUEST_LOBBIES_PLACED_MAX`'s count). */
  private placedGuests(): number {
    let n = 0;
    for (const l of this.lobbies.values()) if (l.placed && l.host.kind === 'guest') n++;
    return n;
  }

  /** SA-7i's review F4: the lobbies run here (a placed one is its host's). */
  private localCount(): number {
    let n = 0;
    for (const l of this.lobbies.values()) if (l.game) n++;
    return n;
  }

  /**
   * The lobby closed: every seat told (`FORGE_LOBBY_CLOSED`), its room dropped. False when there is none. FG-38 R3: then
   * every guest it gave ended (`endGuest`), whatever the reason -- after the seats are told, so a page reads the lobby's
   * close and not its seat's (FG-28's end frees a seat with 4008).
   */
  close(id: string, reason: 'host' | 'empty' | 'idle' | 'stop' | 'room failed'): boolean {
    const l = this.lobbies.get(id);
    if (!l) return false;
    this.drop(l, reason, true);
    return true;
  }

  /**
   * The lobby gone from the registry -- its seats closed here, or (SA-7i P3) its host told `gameEnded` unless (SA-7i P5)
   * it ended there (`tellHost` false: its host's `gameClosed`); its guests ended, its password, admissions and bars gone.
   */
  private drop(l: Lobby, reason: string, tellHost: boolean): void {
    const id = l.id;
    this.lobbies.delete(id);
    this.byHost.delete(l.hostKey);
    if (l.game) {
      l.game.closeSeats();
      this.opts.rooms().dropRoom(l.game.room);
    } else if (l.placed) {
      this.byGame.delete(l.placed.game);
      this.forget(l.placed.game);                                   // SA-21b P1: its row deleted, its layout and hashes with it
      if (tellHost) this.opts.hosts?.end(l.placed.game);            // SA-7i P3: its host told gameEnded, its layout let go
      this.answerLeave(l.placed.game, 'closed');                    // SA-7i P5: a LEAVE in flight answered closed
      for (const k of l.kicks.values()) for (const w of k.waiters.splice(0)) w('lobby');   // the last re-check: its kicks end with it
      l.kicks.clear();
    }
    let ended = 0;
    for (const t of l.guestTickets.keys()) {
      try { if (this.opts.guests?.endGuest(t)) ended++; } catch (e) { this.log({ level: 'error', msg: 'forge guest not ended', id, error: e instanceof Error ? e.constructor.name : typeof e }); }
    }
    l.guestTickets.clear();
    l.password = null;                                             // FG-48a: nothing of it kept past the lobby
    l.admitted.clear();
    l.barred.clear();
    this.log({ level: 'info', msg: 'forge lobby closed', id, reason, ...(ended > 0 ? { guestsEnded: ended } : {}) });
  }

  /**
   * FG-48b: the host's kick (`POST /lobby/forge/lobby/<id>/kick { seat }`) of the seat the room names `seat` (its room id,
   * as the lobby event names it): its socket closed with `FORGE_LOBBY_KICKED` (the room's leave and the seat's `left`
   * follow from the server's socket close, as any seat's), and its account barred at the join and at `enter` for the
   * lobby's life (its admission to a locked lobby taken back). A ticketless seat (FG.R21) has no account to bar: its
   * socket is closed all the same. The host's own seat -- seated by the host ticket, or the host's account, or the
   * asker's own (`by`) -- is `self`, never kicked. Who may ask is the caller's to prove (`isHost`, as the close's).
   *
   * FG-48b's question 1 (the seat's ruling, 2026-10-16): a kicked FG-28 guest's pass is ended at the kick (`endGuest`),
   * as the lobby's close ends its guests -- after its socket is told, so its page reads the kick and not its seat's end
   * -- so the pass cannot be kept.
   *
   * The last review's F2: a placed lobby's kick is its host driver's to judge, as the local driver's is here -- pushed by
   * its seat (`forgeKick`, numbered, with the accounts counted as the host's own), answered from the host's judgment
   * (`kicked`): `ok` bars the seat's account here (the row review B2: one central admitted), `seat`, `self`; undeliverable
   * or unanswered within `FORGE_LEAVE_WAIT_ADAPTATION`, `unsent` (HTTP 503) with nothing done.
   */
  kick(id: string, seat: number, by: { accountId?: number } = {}): ForgeKickAnswer | Promise<ForgeKickAnswer> {
    const l = this.lobbies.get(id);
    if (!l) return 'lobby';
    if (l.placed) return this.kickPlaced(l, l.placed.game, seat, by);
    const entry = l.game ? l.game.findSeat(seat) : null;
    if (!entry) return 'seat';
    const own = entry.creator || entry.hostSeat
      || (entry.accountId !== null && l.host.kind === 'account' && entry.accountId === l.host.accountId)
      || (entry.accountId !== null && by.accountId !== undefined && entry.accountId === by.accountId);
    if (own) return 'self';
    if (entry.accountId !== null) {
      l.barred.add(entry.accountId);
      l.admitted.delete(entry.accountId);
    }
    l.game!.kick(seat);                                            // its idle clock, then its socket closed 4030
    const passEnded = entry.accountId !== null && isGuestId(entry.accountId) && this.endGuestOf(l, entry.accountId);
    this.log({ level: 'info', msg: 'forge seat kicked', id, barred: entry.accountId !== null, ...(passEnded ? { guestEnded: true } : {}) });
    return 'ok';
  }

  /** The account stays signed in. A guest's id is never in a timeout. */
  timeoutUnseat(accountId: number): void {
    if (isGuestId(accountId)) return;
    for (const l of [...this.lobbies.values()]) {
      const hosting = l.host.kind === 'account' && l.host.accountId === accountId;
      if (hosting) {
        const left = this.leaveHost(l.id);
        if (left instanceof Promise) {
          void left.then((answer) => {
            if (answer === 'unsent') this.log({ level: 'warn', msg: 'forge lobby not given up: a timeout, its host not reached', id: l.id });
          }, () => undefined);
        }
        if (left === 'closed') continue;
      }
      if (!l.game && l.lastReport?.forge?.seats.some((s) => s.account === accountId)) {
        this.log({ level: 'warn', msg: 'forge seat not freed: a timeout, the seat is its host\'s', id: l.id });
      }
      if (!l.game || this.lobbies.get(l.id) !== l || !l.game.seatedAccounts().includes(accountId)) continue;
      l.game.freeAccount(accountId);
      this.log({ level: 'info', msg: 'forge seat freed: a timeout', id: l.id, host: hosting });
    }
  }

  /**
   * The last re-check: a placed lobby's kick as state. A retry for the same seat while its request is pending, or after its
   * ok, is answered from that request; else a new request, numbered, kept until its host's answer or the lobby's end (never
   * on a timer). Undeliverable now (the link down): `unsent` (503) at once, the request kept and pushed at the welcome.
   * Delivered: the page's answer waits up to `FORGE_LEAVE_WAIT_ADAPTATION`, then `unsent` (503) -- the request stays
   * alive, and a late ok still bars and ends a guest's pass.
   */
  private kickPlaced(l: Lobby, game: number, seat: number, by: { accountId?: number }): ForgeKickAnswer | Promise<ForgeKickAnswer> {
    // the re-check's F1/F2: the target is the account its host last reported in that seat (none known: the seat's holder);
    // a request is keyed by seat and account, so a seat id freed and taken since is a new target
    const account = this.reportOf(l)?.forge?.seats.find((x) => x.id === seat)?.account ?? null;
    // the re-check's B1: answered from an earlier request only where it can be its target's -- the report showing an account
    // in that seat, only a request still in flight for that account (an ok while the report still shows it may have been
    // another's: inside the report's lag the seat may be someone else's now); the report showing the seat empty, that seat's
    // last request naming an account (in flight, or its ok), or one in flight with none named. Else asked afresh: the host's
    // judge answers ('seat', the named residual, or kicks the account still there)
    const here = [...l.kicks].filter(([, k]) => k.seat === seat).reverse();   // the latest first
    let req = account !== null
      ? here.find(([, k]) => k.account === account && k.answer === null)?.[0]   // its report shows the account there: in flight only
      : here.find(([, k]) => (k.account !== null && (k.answer === null || k.answer === 'ok')) || (k.account === null && k.answer === null))?.[0];
    let k = req === undefined ? undefined : l.kicks.get(req);
    if (k?.answer === 'ok') return 'ok';
    if (!k) {
      const own = [...(l.host.kind === 'account' ? [l.host.accountId] : []), ...(by.accountId !== undefined ? [by.accountId] : [])];
      req = ++this.kickReq;
      k = { seat, account, own, answer: null, waiters: [] };
      l.kicks.set(req, k);
      l.kickReqHigh = Math.max(l.kickReqHigh, req);
      this.keep(l);                                                      // SA-21b's review F1: kept before its push
      if (!this.opts.hosts?.kick(game, seat, req, account, own)) {
        // N1: queued for the welcome only when its target is named; with no account known it would meet the seat's next
        // holder there -- answered 503 and let go, the page asks again with a fresh report
        if (account === null) { l.kicks.delete(req); this.keep(l); }
        return 'unsent';
      }
    }
    const kick = k;
    return new Promise((done) => {
      const answer = (a: ForgeKickAnswer): void => { clearTimeout(timer); done(a); };
      const timer = setTimeout(() => {
        const i = kick.waiters.indexOf(answer);
        if (i >= 0) kick.waiters.splice(i, 1);
        done('unsent');
      }, FORGE_LEAVE_WAIT_ADAPTATION);
      (timer as { unref?: () => void }).unref?.();
      kick.waiters.push(answer);
    });
  }

  /** The last re-check: a kick judged by its host -- its request answered (once); `ok` bars its seat's account here (B2). */
  private kicked(game: number, req: number, answer: 'ok' | 'seat' | 'self', account: number | null): void {
    const l = this.byGame.get(game);
    const k = l?.kicks.get(req);
    if (!l || !k || k.answer !== null) return;
    k.answer = answer;
    if (answer === 'ok') {
      const bar = account !== null && this.admittedHere(l, account);
      if (bar) {
        l.barred.add(account);
        l.admitted.delete(account);
        this.keep(l);                                                    // SA-21b P1: its bar
      }
      const passEnded = bar && isGuestId(account) && this.endGuestOf(l, account);
      this.log({ level: 'info', msg: 'forge seat kicked', id: l.id, barred: bar, on: 'its host', ...(passEnded ? { guestEnded: true } : {}) });
    }
    this.keep(l);                                                        // SA-21b's review F1: answered, off the row
    for (const w of k.waiters.splice(0)) w(answer);
    // the re-check's F6: answered requests kept up to FORGE_KICKS_KEPT (a retry answered from them); the oldest let go
    const answered = [...l.kicks].filter(([, x]) => x.answer !== null && x.waiters.length === 0);
    for (const [r] of answered.slice(0, Math.max(0, answered.length - FORGE_KICKS_KEPT))) l.kicks.delete(r);
  }

  /** SA-7i P5: a placed lobby's host's last report, or null (a local lobby, or none yet). */
  private reportOf(l: Lobby): ForgeHostReport | null {
    if (!l.placed) return null;
    const r = this.opts.hosts?.report(l.placed.game) ?? null;
    if (r?.forge) l.lastReport = r;
    return r ?? l.lastReport;                                       // the review's F3: the last one through an outage
  }

  /**
   * SA-7i P5: `POST /lobby/forge/lobby/<id>/token` -- a forge token for the lobby's host's door, signed past central's
   * join gates as `join` reads them for a local lobby: the account barred (`barred`), a guest this lobby did not give
   * (`elsewhere`), a host ticket that is not the lobby's (`not the host`), a locked lobby the account has not entered
   * (`password`); `lobby` none, `local` a lobby run here (its hello needs no token). Its claims: `hostTicket` the host
   * ticket proved; `lobbyHost` that, or the host's account (the star and the hand-on, never a side); `canHost` central's
   * one-lobby-a-host rule now (the driver's `mayHost` reads it). The creator's re-token after a reload, and a joiner's.
   */
  token(id: string, who: { accountId: number; name: string }, o: { watch: boolean; hostTicket?: string }): { door: string; token: string } | { refused: ForgeTokenRefusal } {
    const l = this.lobbies.get(id);
    if (!l) return { refused: 'lobby' };
    if (!l.placed || !this.opts.hosts) return { refused: 'local' };
    if (l.awaiting) return { refused: 'not yet' };                   // SA-21b P2: made again at the open, its host's hello first
    if (l.barred.has(who.accountId)) return { refused: 'barred' };
    if (this.playRefused(who.accountId)) return { refused: FORGE_TIMEOUT_REFUSED };   // LATER 1684 F7: a timeout joins no lobby
    if (isGuestId(who.accountId) && ![...l.guestTickets.values()].includes(who.accountId)) return { refused: 'elsewhere' };
    const byTicket = o.hostTicket !== undefined && sameTicket(o.hostTicket, l.hostTicketHash);
    if (o.hostTicket !== undefined && !byTicket) return { refused: 'not the host' };
    // the last re-check: until its host answers the current lock, an account it may have seated there is 'not yet' (503)
    // the re-check's F3: 'not yet' only for an account central signed (its host may have seated it at the lock); F7(b): after
    // a clear its host has not confirmed, 'not yet' for one not admitted (a hello there would still meet the lock)
    const unconfirmed = l.lockConfirmed !== l.lockRev;
    if (l.password && !byTicket && !l.admitted.has(who.accountId)) return { refused: unconfirmed && this.admittedHere(l, who.accountId) ? 'not yet' : 'password' };
    if (!l.password && unconfirmed && !byTicket && !l.admitted.has(who.accountId)) return { refused: 'not yet' };
    const hostAccount = l.host.kind === 'account' && l.host.accountId === who.accountId;
    const canHost = !hostAccount && !this.byHost.has(ForgeLobbies.hostKeyOf({ kind: 'account', accountId: who.accountId, name: who.name }));
    const token = this.opts.hosts.token({
      host: l.placed.hostId, game: l.placed.game, acct: who.accountId, name: who.name, watch: o.watch ? 1 : 0,
      lobbyHost: byTicket || hostAccount, hostTicket: byTicket, canHost, lockEpoch: l.password ? l.lockEpoch : 0, admitted: l.admitted.has(who.accountId),
    });
    const set = o.watch ? l.watching : l.signed;
    if (!set.has(who.accountId)) {
      set.add(who.accountId);                                        // the row review B2: what central admitted, by its signing
      this.keep(l);                                                  // SA-21b P1: the trust bound kept (a guest's id never: `rowOf`)
    }
    this.muteAtToken(l, who.accountId);                              // LATER 1684 review F6: told before its first line
    return { door: l.placed.door, token };
  }

  /** FG-48b's question 1: the FG-28 guest pass this lobby gave `accountId` ended and let go; false when it held none. */
  private endGuestOf(l: Lobby, accountId: number): boolean {
    let ended = false;
    for (const [t, a] of [...l.guestTickets]) {
      if (a !== accountId) continue;
      l.guestTickets.delete(t);
      try { if (this.opts.guests?.endGuest(t)) ended = true; } catch (e) { this.log({ level: 'error', msg: 'forge guest not ended', id: l.id, error: e instanceof Error ? e.constructor.name : typeof e }); }
    }
    return ended;
  }

  /** The lobby's room (tests and the server's own bookkeeping), or null when there is no such lobby. */
  roomOf(id: string): Room | null {
    return this.lobbies.get(id)?.game?.room ?? null;
  }

  /**
   * The server dropped a room that threw in its step (`MatchServer.stepRoom`): its lobby, if it is a forge lobby's, is
   * closed and every seat told, so no lobby is left holding a room nobody steps. False when the room is no lobby's.
   */
  roomFailed(room: Room): boolean {
    for (const l of this.lobbies.values()) if (l.game?.room === room) return this.close(l.id, 'room failed');
    return false;
  }

  /** Once a second (`main.ts`): the lobbies empty past their grace and the idle ones closed; LATER 1684 F7: a placed one's mutes pushed. */
  sweep(): void {
    for (const game of [...this.undeleted]) this.forget(game);          // SA-21b's review F2 (a): a failed delete, again
    const now = this.now();
    for (const l of [...this.lobbies.values()]) {
      if (!l.game) { this.pushMutes(l); continue; }                 // SA-7i P3: a placed lobby's bounds are its host's (P5: its gameClosed)
      if (l.game.emptyPast(now, FORGE_LOBBY_EMPTY_GRACE_MS)) this.close(l.id, 'empty');
      else if (l.game.idlePast(now, FORGE_LOBBY_IDLE_MS)) this.close(l.id, 'idle');
    }
  }

  /** LATER 1684 F7: whether the account is in a timeout now (`EntryRules.playRefused`); a guest's id never is. */
  private playRefused(accountId: number): boolean {
    return !isGuestId(accountId) && this.opts.moderation?.playRefused(accountId) === true;
  }

  /**
   * LATER 1684 review F6: a muted account (`EntryRules.talkRefused`) signed a placed lobby's token is pushed
   * `muteChanged` true at once, as a game lobby's admission pushes it (`placement.ts`), and recorded in `muteTold`, so its
   * seat is muted before its first line rather than at the next report and sweep. One no longer muted whose host was last
   * told true is pushed false the same way; an account never told and not muted pushes nothing.
   */
  private muteAtToken(l: Lobby, accountId: number): void {
    const mod = this.opts.moderation, hosts = this.opts.hosts;
    if (!mod || !hosts?.mute || !l.placed || isGuestId(accountId)) return;
    const want = mod.chatRefused(accountId);
    if (this.toldMuted(l, accountId) === want) return;
    if (hosts.mute(l.placed.game, accountId, want)) (l.muteTold ??= new Map()).set(accountId, want);
  }

  /** The gate a placed lobby's host was last told for the account: unmuted when never told, null when that isn't known. */
  private toldMuted(l: Lobby, accountId: number): boolean | null {
    return l.muteTold?.get(accountId) ?? (l.mutesUnknown ? null : false);
  }

  /**
   * LATER 1684 F7: a placed lobby's reported seats' chat gates pushed to its host (`ForgeHosts.mute`), each one whose gate
   * (`EntryRules.talkRefused`) differs from what its host was last told -- unmuted the default, so a seat never told
   * and not muted is pushed nothing. One unsent is pushed again at the next sweep. A timed act's end is seen within
   * `MOD_SILENCED_READ_EVERY_MS_ADAPTATION`, as a game's.
   */
  private pushMutes(l: Lobby): void {
    const mod = this.opts.moderation, hosts = this.opts.hosts;
    if (!mod || !hosts?.mute || !l.placed) return;
    for (const s of l.lastReport?.forge?.seats ?? []) {
      if (s.account === null || isGuestId(s.account)) continue;
      const want = mod.chatRefused(s.account);
      if (this.toldMuted(l, s.account) === want) continue;
      if (hosts.mute(l.placed.game, s.account, want)) (l.muteTold ??= new Map()).set(s.account, want);
    }
  }

  /**
   * A hello naming the lobby (`MatchServer.joinForge`, FG.R20): the seat the room is to give -- an account's under its
   * name and room token (FG-38: a guest's ticket is an account's), a hello with no ticket under the lobby's next
   * `Guest-<n>` without the accounts (FG.R21) and refused with them (every seat an account's) -- or the refusal.
   */
  join(id: string, who: ForgeWho): GameSeat | { refused: string } {
    const l = this.lobbies.get(id);
    if (!l || !l.game) return { refused: 'no such lobby' };                // SA-7i P3: a placed lobby is joined at its host's door
    if (!who.account && (this.opts.guests || this.opts.noGuests)) return { refused: 'not logged in' };
    // FG-38: a guest is this lobby's or none of it -- a guest's account (FG-28's negative id) this lobby did not give is
    // refused before any seat, so no lobby's close can end a guest playing in another. FG-43: by the seat's own account
    // id and mark (`MapSeat`'s, MAPSEAT-ACCOUNT); without the accounts no lobby gave one, so any guest is refused.
    const a = who.account;
    // FG-48b: an account its host kicked is refused for the lobby's life, its password or not -- read before the guest's
    // binding, since a kicked guest's pass is let go at the kick (its words stay the kick's).
    if (a && l.barred.has(a.accountId)) return { refused: FORGE_LOBBY_BARRED };
    if (a && this.playRefused(a.accountId)) return { refused: FORGE_TIMEOUT_REFUSED };   // LATER 1684 F7: a timeout joins no lobby
    if (a && (a.guest === true || isGuestId(a.accountId)) && ![...l.guestTickets.values()].includes(a.accountId)) return { refused: FORGE_GUEST_ELSEWHERE };
    const host = who.hostTicket !== undefined && sameTicket(who.hostTicket, l.hostTicketHash);
    if (who.hostTicket !== undefined && !host) return { refused: FORGE_NOT_THE_HOST };   // a placed lobby's driver closes with the same
    // FG-48a: a locked lobby seats its host and the accounts it admitted; a ticketless seat (FG.R21) is none of them.
    if (l.password && !host && !(a && l.admitted.has(a.accountId))) return { refused: FORGE_LOBBY_LOCKED };
    // FG-48c: the host's account seated again (a successor's reload, the creator back without its ticket) takes the star
    // back when no seat holds it -- the room's own seating is the ticket's alone (`GameSeat.host`, the SEALs).
    const hostAccount = a !== null && l.host.kind === 'account' && l.host.accountId === a.accountId;
    // SA-7i P1: the seat itself is the driver's -- its key and room token, or the lobby's next Guest-<n>
    return l.game.seat({ account: a ? { name: a.name, session: a.session, accountId: a.accountId } : null, host, hostAccount, watch: who.watch });
  }

  // ---- inside ----

  private summary(l: Lobby): ForgeLobbySummary {
    // SA-7i P5: a placed lobby's players and match are its host's report (none yet: 0, not in a match)
    const r = l.game ? null : this.reportOf(l);
    const s = l.game ? l.game.room.stats() : r ?? { players: 0, spectators: 0 };
    // CMV-1: the flag for any host not trusted (a modded one too; the page's words are CMV-6's); a test's hosts with no tierOf, none
    const tier = l.placed !== null ? this.opts.hosts?.tierOf?.(l.placed.hostId) : undefined;
    const community = tier !== undefined && tier !== 'trusted';
    return {
      id: l.id, name: l.name, base: l.base, players: s.players + s.spectators, max: l.settings.players, settings: { ...l.settings }, created: l.created,
      listed: l.listed, inMatch: l.game ? l.game.launched : r?.launched ?? false, locked: l.password !== null,
      ...(community ? { community: true as const } : {}),
      ...(tier === 'modded' && l.placed !== null ? this.moddedMembers(l, l.placed.hostId) : {}),   // CMV-6: a modded host's alone
    };
  }

  /**
   * CMV-6 (CMV.R11; the main controller's calls 2 and 3, 2026-11-13; product track): a MODDED host's lobby's listing
   * members -- `modded`, the record's operator as its `provider` (cut to `FORGE_PROVIDER_CHARS_MAX`; none with no record or
   * an empty one), and a pack lobby's `packs` as full references (fresh copies; never a side or a kind).
   */
  /**
   * CMV-6's follow-up (the main controller, 2026-11-13): a provider as players see it -- the record's operator with every
   * Unicode bidirectional control (U+202A-202E, U+2066-2069) taken out, then cut to `FORGE_PROVIDER_CHARS_MAX`. The
   * directory refuses them at `add`; this holds a record kept from before, or edited by hand, to the same.
   */
  static providerText(op: string): string {
    return op.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').slice(0, FORGE_PROVIDER_CHARS_MAX);
  }

  private moddedMembers(l: Lobby, hostId: string): { modded: true; provider?: string; packs?: PackRef[] } {
    const op = this.opts.hosts?.operatorOf?.(hostId);
    const text = typeof op === 'string' ? ForgeLobbies.providerText(op) : '';
    const provider = text.length > 0 ? text : null;
    return {
      modded: true,
      ...(provider !== null ? { provider } : {}),
      ...(l.packs && l.packs.length > 0 ? { packs: l.packs.map((p) => ({ id: p.id, version: p.version, hash: p.hash })) } : {}),
    };
  }

  /**
   * CMV-6/7 (CMV.R14): a modded host's pack lobby's live declaration cut to its needs by id, fresh copies (the host's claim:
   * the page checks it); null for a lobby with no packs, one not placed, a host not modded or not live, or no reader.
   */
  private declaredOf(l: Lobby): DeclaredPack[] | null {
    if (l.placed === null || !l.packs || l.packs.length === 0) return null;
    const hosts = this.opts.hosts;
    if (!hosts || hosts.tierOf?.(l.placed.hostId) !== 'modded') return null;
    const all = hosts.declaredOf?.(l.placed.hostId);
    if (!all) return null;
    const ids = new Set(l.packs.map((p) => p.id));
    return all.filter((d) => ids.has(d.id)).map((d) => ({ id: d.id, version: d.version, hash: d.hash, sides: d.sides, kinds: [...d.kinds] }));
  }

  /**
   * SA-7i P1: what a lobby's driver asks of this registry -- whether the lobby lives, its bars, who may take it on, and
   * the registry's half of a hand-on (FG-48c: the host role moves whole -- the host account, its bearer proving it
   * (`isHost`); the old host ticket dead; the one-lobby-per-host index moved; the account admitted).
   */
  private hooksOf(l: Lobby): ForgeGameHooks {
    return {
      id: l.id, now: this.now, log: this.log,
      live: () => this.lobbies.get(l.id) === l,
      barred: (accountId) => l.barred.has(accountId),
      mayHost: (accountId, name) => !(l.host.kind === 'account' && accountId === l.host.accountId) && !this.playRefused(accountId)
        && !this.byHost.has(ForgeLobbies.hostKeyOf({ kind: 'account', accountId, name })),
      handedOn: (accountId, name) => this.handOn(l, accountId, name),
      // LATER 1684 F7: MODERATION-CORE's chat gate (`EntryRules.talkRefused`: a mute or a timeout in force)
      ...(this.opts.moderation ? { muted: (accountId: number) => this.opts.moderation!.chatRefused(accountId) } : {}),
    };
  }

  /** FG-48c: the registry's half of a hand-on -- the local driver's (`hooksOf`), or SA-7i P5 a placed lobby's host's. */
  private handOn(l: Lobby, accountId: number, name: string): void {
    this.byHost.delete(l.hostKey);
    l.host = { kind: 'account', accountId, name };
    l.hostKey = ForgeLobbies.hostKeyOf(l.host);
    this.byHost.add(l.hostKey);
    l.hostTicketHash = null;
    l.admitted.add(accountId);
  }

  /**
   * SA-21b P1: a placed lobby's row written whole (`ForgeHosts.keep`) -- at its placement and each change of what it
   * holds, before any push of it. A lobby whose host is a guest is never kept (OT.R55: nothing of a guest is written; its
   * row, if any, deleted): it ends at a restart, the named residual. A store that refuses is logged, the lobby unchanged.
   */
  private keep(l: Lobby): void {
    if (!l.placed || !this.opts.hosts?.keep) return;
    l.keptAt = this.now();
    const row = rowOf(l, l.keptAt);
    try { this.opts.hosts.keep(l.placed.game, row); } catch (e) {
      this.log({ level: 'error', msg: 'forge lobby row not kept', id: l.id, error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** SA-21b P1: a placed lobby's row deleted (its end). */
  private forget(game: number): void {
    try { this.opts.hosts?.keep?.(game, null); this.undeleted.delete(game); } catch (e) {
      // the review's F2 (a): tried again at each sweep, so its layout and its hash leave the store while central runs
      this.undeleted.add(game);
      this.log({ level: 'error', msg: 'forge lobby row not deleted', game, error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** FG-38: FG-28's guest for `address` (R2: an empty address is one bucket for everyone, so none is asked), or why not. */
  private askGuest(address: string): (ForgeGuestPass & { accountId: number }) | { refused: Exclude<ForgeGuestRefusal, 'lobby'> } {
    if (!this.opts.guests || address === '') return { refused: 'address' };
    const a = this.opts.guests.guest(address);
    return a.ok ? { ticket: a.ticket, name: a.name, accountId: a.accountId } : { refused: a.refused };
  }
}

/** SA-21b: a host ticket's SHA-256, hex -- what the registry and its row hold of it. */
function ticketHash(ticket: string): string {
  return createHash('sha256').update(ticket, 'utf8').digest('hex');
}

/** A host ticket compared with the hash kept, in constant time; FG-48c none kept (a lobby handed on) matches nothing. */
function sameTicket(a: string, hash: string | null): boolean {
  if (hash === null || typeof a !== 'string') return false;
  const x = Buffer.from(ticketHash(a)), y = Buffer.from(hash);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * SA-21b P1 (the forge seat's FG.R21 condition): the row a placed lobby keeps -- accounts' ids only, every guest's left
 * out (no negative id, no `Guest-<n>` name, no seat's name: the host's name is the store's); a choice naming a guest is
 * kept as none (its host's report asks again). Null for a guest-hosted lobby (OT.R55: nothing of a guest is written).
 */
function rowOf(l: Lobby, now: number): StoredForgeLobby | null {
  // CMV-5: nor for a pack lobby -- its needs are memory only, so a central restart ends it (the plan's residual)
  if (!l.placed || l.packs || l.host.kind !== 'account' || isGuestId(l.host.accountId) || l.host.accountId < 1) return null;
  const ids = (s: ReadonlySet<number>): number[] => [...s].filter((a) => a >= 1 && !isGuestId(a)).sort((a, b) => a - b);
  const d = l.decided;
  return {
    id: l.id, name: l.name, listed: l.listed, created: l.created, layout: l.text,
    hostId: l.placed.hostId, door: l.placed.door, stem: l.placed.stem, host: l.host.accountId, ticket: l.hostTicketHash,
    password: l.password ? { salt: l.password.salt.toString('hex'), hash: l.password.hash.toString('hex') } : null,
    admitted: ids(l.admitted), barred: ids(l.barred), signed: ids(l.signed), watching: ids(l.watching),
    lockRev: l.lockRev, lockEpoch: l.lockEpoch,
    decided: d && (d.account === null || (d.account >= 1 && !isGuestId(d.account))) ? { seq: d.seq, seat: d.seat, account: d.account } : null,
    heard: now,
    // the review's F1: the kicks in flight -- one naming a guest is not kept (OT.R55; its pass ends at a restart anyway)
    kicks: [...l.kicks].filter(([, k]) => k.answer === null && (k.account === null || (k.account >= 1 && !isGuestId(k.account))))
      .map(([req, k]) => ({ req, seat: k.seat, account: k.account, own: k.own.filter((a) => a >= 1 && !isGuestId(a)) })),
    kickReqHigh: l.kickReqHigh,
  };
}
